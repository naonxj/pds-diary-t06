const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function db(path, { query, method = 'GET', body, prefer } = {}) {
  const endpoint = new URL(`/rest/v1/${path}`, process.env.SUPABASE_URL);
  if (query) endpoint.search = new URLSearchParams(query);
  const headers = {
    apikey: process.env.SUPABASE_SECRET_KEY,
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;
  return fetch(endpoint, {
    method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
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

export async function handleReview(req, res, url, userId) {
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: '지원하지 않는 요청입니다.' });
  }

  const planId = url.searchParams.get('planId');
  if (!uuid.test(planId ?? '')) {
    return json(res, 400, { error: '회고할 계획을 선택해 주세요.' });
  }

  if (req.method === 'GET') {
    const response = await db('rpc/pds7_review_summary', {
      method: 'POST', body: { p_plan_id: planId },
    });
    if (!response.ok) return json(res, 502, { error: '회고 집계를 불러오지 못했습니다.' });
    const summary = await response.json();
    if (!summary) return json(res, 404, { error: '회고할 계획을 찾을 수 없습니다.' });
    return json(res, 200, summary);
  }

  const input = await readJson(req);
  const nextId = input?.next_plan_id;
  const improvement = typeof input?.improvement === 'string' ? input.improvement.trim() : '';

  if (!uuid.test(nextId ?? '') || nextId === planId || !improvement || improvement.length > 500) {
    return json(res, 400, { error: '다른 계획을 선택하고 개선점을 입력해 주세요.' });
  }

  const nextPlan = await db('pds7_plans', {
    query: { id: `eq.${nextId}`, owner_id: `eq.${userId}`, select: 'id,success_criteria' },
  });
  if (!nextPlan.ok) return json(res, 502, { error: '다음 계획을 확인하지 못했습니다.' });
  const [target] = await nextPlan.json();
  if (!target) return json(res, 404, { error: '다음 계획을 찾을 수 없습니다.' });
  if (!target.success_criteria.includes(improvement)) {
    return json(res, 400, {
      error: '먼저 다음 계획의 성공 기준에 같은 개선점 문장을 넣어 저장해 주세요.',
    });
  }

  const saved = await db('pds7_reviews', {
    method: 'POST',
    query: { on_conflict: 'plan_id' },
    prefer: 'resolution=merge-duplicates,return=representation',
    body: { plan_id: planId, next_plan_id: nextId, improvement },
  });
  if (!saved.ok) return json(res, 502, { error: '개선점 연결을 저장하지 못했습니다.' });
  return json(res, 200, { message: '다음 계획에 반영한 개선점을 저장했습니다.' });
}