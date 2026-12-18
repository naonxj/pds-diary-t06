const priorities = ['high', 'medium', 'low'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function taskFields(input) {
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  const { due_date, priority, tags, estimated_minutes } = input ?? {};
  const valid = title.length > 0 && title.length <= 120
    && typeof due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due_date)
    && priorities.includes(priority)
    && Array.isArray(tags) && tags.length <= 20
    && tags.every((tag) => typeof tag === 'string' && tag.trim().length > 0)
    && tags.join(',').length <= 200
    && Number.isInteger(estimated_minutes) && estimated_minutes > 0
    && estimated_minutes <= 2147483647;

  if (!valid) return null;
  return {
    title, due_date, priority, estimated_minutes,
    tags: [...new Set(tags.map((tag) => tag.trim()))],
  };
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

export async function handleTasks(req, res, url) {
  const method = req.method;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method)) {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return json(res, 405, { error: '지원하지 않는 요청입니다.' });
  }

  const planId = url.searchParams.get('planId');
  const taskId = url.searchParams.get('id');
  if (!uuid.test(planId ?? '') || (['PATCH', 'DELETE'].includes(method) && !uuid.test(taskId ?? ''))) {
    return json(res, 400, { error: '계획 또는 할 일 ID를 확인해 주세요.' });
  }

  const endpoint = new URL('/rest/v1/pds7_tasks', process.env.SUPABASE_URL);
  const options = {
    method: method === 'DELETE' ? 'PATCH' : method,
    headers: {
      apikey: process.env.SUPABASE_SECRET_KEY,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    signal: AbortSignal.timeout(10000),
  };

  if (method !== 'POST') {
    endpoint.searchParams.set('plan_id', `eq.${planId}`);
    endpoint.searchParams.set('deleted_at', 'is.null');
  }
  if (taskId && ['GET', 'PATCH', 'DELETE'].includes(method)) {
    endpoint.searchParams.set('id', `eq.${taskId}`);
  }

  const action = url.searchParams.get('action');
  if (method === 'POST' || (method === 'PATCH' && action === null)) {
    const fields = taskFields(await readJson(req));
    if (!fields) return json(res, 400, { error: '제목, 마감일, 우선순위, 태그와 예상 시간을 확인해 주세요.' });
    options.body = JSON.stringify(method === 'POST' ? { ...fields, plan_id: planId } : fields);
  } else if (method === 'PATCH') {
    if (!['complete', 'reopen'].includes(action)) {
      return json(res, 400, { error: '완료 또는 완료 취소 작업을 확인해 주세요.' });
    }
    const completing = action === 'complete';
    endpoint.searchParams.set('completed_at', completing ? 'is.null' : 'not.is.null');
    options.body = JSON.stringify({ completed_at: completing ? new Date().toISOString() : null });
  } else if (method === 'DELETE') {
    options.body = JSON.stringify({ deleted_at: new Date().toISOString() });
  }

  const result = await fetch(endpoint, options);
  if ([400, 409].includes(result.status)) {
    return json(res, 400, { error: '마감일이나 연결할 계획을 확인해 주세요.' });
  }
  if (!result.ok) return json(res, 502, { error: '할 일 DB 요청에 실패했습니다.' });

  const rows = await result.json();
  if ((method === 'PATCH' || method === 'DELETE') && rows.length === 0) {
    if (method === 'PATCH' && action) {
      return json(res, 200, { message: '대상 할 일의 상태가 이미 변경됐거나 항목을 찾을 수 없습니다.' });
    }
    return json(res, 404, { error: '해당 계획에서 할 일을 찾을 수 없습니다.' });
  }
  return json(res, result.status, rows);
}