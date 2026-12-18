const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function seoulTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const time = new Date(`${value}:00+09:00`);
  if (!Number.isFinite(time.getTime())) return null;
  const roundTrip = new Date(time.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 16);
  return roundTrip === value ? time : null;
}

async function readJson(req) {
  req.setEncoding('utf8');
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 8000) return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function db(path, options = {}) {
  return fetch(path, {
    ...options,
    headers: {
      apikey: process.env.SUPABASE_SECRET_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    signal: AbortSignal.timeout(10000),
  });
}

export async function handleExecutionLogs(req, res, url) {
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: '지원하지 않는 요청입니다.' });
  }

  const planId = url.searchParams.get('planId');
  const taskId = url.searchParams.get('taskId');
  if (!uuid.test(planId ?? '') || !uuid.test(taskId ?? '')) {
    return json(res, 400, { error: '계획과 할 일 ID를 확인해 주세요.' });
  }

  const task = new URL('/rest/v1/pds7_tasks', process.env.SUPABASE_URL);
  task.search = new URLSearchParams({
    select: 'id', id: `eq.${taskId}`, plan_id: `eq.${planId}`, deleted_at: 'is.null',
  });
  const taskResult = await db(task);
  if (!taskResult.ok) return json(res, 502, { error: '할 일을 조회하지 못했습니다.' });
  if ((await taskResult.json()).length === 0) {
    return json(res, 404, { error: '해당 계획에서 할 일을 찾을 수 없습니다.' });
  }

  const endpoint = new URL('/rest/v1/pds7_execution_logs', process.env.SUPABASE_URL);
  const options = { method: req.method };
  if (req.method === 'GET') {
    endpoint.search = new URLSearchParams({ task_id: `eq.${taskId}`, order: 'started_at.desc,id.desc' });
  } else {
    const input = await readJson(req);
    const start = seoulTime(input?.started_at);
    const end = seoulTime(input?.ended_at);
    const blocker = input?.blocker_reason ?? '';
    if (!start || !end || end - start < 60000 || typeof blocker !== 'string' || blocker.length > 1000) {
      return json(res, 400, { error: '시작·종료 시각을 확인해 주세요. 실행 시간은 1분 이상이어야 합니다.' });
    }
    options.body = JSON.stringify({
      task_id: taskId,
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      blocker_reason: blocker.trim(),
    });
  }

  const result = await db(endpoint, options);
  if (!result.ok) return json(res, 502, { error: '실행 기록을 처리하지 못했습니다.' });
  return json(res, result.status, await result.json());
}