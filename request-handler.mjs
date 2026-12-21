import { handleAuth, getSession } from './auth-api.mjs';
import { ownsPlan, taskBelongsToPlan } from './ownership.mjs';
import { handleExport } from './export-api.mjs';
import { handleReview } from './review-api.mjs';
import { handleExecutionLogs } from './execution-api.mjs';
import { handleTasks } from './tasks-api.mjs';

import { readFile } from 'node:fs/promises';

const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  throw new Error('.env.local에 Supabase URL과 Secret key를 설정해 주세요.');
}

const files = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/diary.html', ['public/diary.html', 'text/html; charset=utf-8']],
  ['/account.js', ['public/account.js', 'text/javascript; charset=utf-8']],
  ['/observation.js', ['public/observation.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/tasks.js', ['public/tasks.js', 'text/javascript; charset=utf-8']],
  ['/execution.js', ['public/execution.js', 'text/javascript; charset=utf-8']],
  ['/review.js', ['public/review.js', 'text/javascript; charset=utf-8']],
]);

function json(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function parsePlan(input) {
  const text = (value) => typeof value === 'string' ? value.trim() : '';
  const plan = {
    title: text(input?.title),
    start_date: text(input?.start_date),
    end_date: text(input?.end_date),
    priority: text(input?.priority),
    success_criteria: text(input?.success_criteria),
    estimated_minutes: input?.estimated_minutes,
  };

  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const minutes = plan.estimated_minutes;
  const valid = plan.title.length > 0 && plan.title.length <= 120
    && plan.success_criteria.length > 0 && plan.success_criteria.length <= 1000
    && datePattern.test(plan.start_date) && datePattern.test(plan.end_date)
    && plan.start_date <= plan.end_date
    && ['high', 'medium', 'low'].includes(plan.priority)
    && Number.isInteger(minutes) && minutes > 0 && minutes <= 2147483647;
  return valid ? plan : null;
}

export async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/auth') {
      return await handleAuth(req, res, url);
    }

    let user = null;

    if (url.pathname.startsWith('/api/')) {
      user = await getSession(req);

      if (!user) {
        return json(res, 401, { error: 'Authentication required' });
      }

      const origin = req.headers.origin;

      if (req.method !== 'GET' && (
        req.headers['sec-fetch-site'] === 'cross-site' ||
        (origin && new URL(origin).host !== req.headers.host)
      )) {
        return json(res, 403, { error: 'Forbidden origin' });
      }
    }

    if (['/api/tasks', '/api/execution-logs', '/api/review'].includes(url.pathname)) {
      const planId = url.searchParams.get('planId');

      if (!await ownsPlan(user.id, planId)) {
        return json(res, 404, { error: 'Resource not found' });
      }

      if (url.pathname === '/api/tasks' &&
          (url.searchParams.has('id') || ['PATCH', 'DELETE'].includes(req.method))) {
        if (!await taskBelongsToPlan(planId, url.searchParams.get('id'))) {
          return json(res, 404, { error: 'Resource not found' });
        }
      }
    }
    if (url.pathname === '/api/tasks') return await handleTasks(req, res, url);
    if (url.pathname === '/api/execution-logs') return await handleExecutionLogs(req, res, url);
    if (url.pathname === '/api/review') return await handleReview(req, res, url, user.id);
    if (url.pathname === '/api/export') return await handleExport(req, res, user.id);
    const file = files.get(url.pathname);
    if (req.method === 'GET' && file) {
      const [path, type] = file;
      const content = await readFile(new URL(path, import.meta.url));
      res.writeHead(200, { 'Content-Type': type });
      return res.end(content);
    }
    if (url.pathname !== '/api/plans') {
      return json(res, 404, { error: '페이지를 찾을 수 없습니다.' });
    }
    if (!['GET', 'POST', 'PATCH'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST, PATCH');
      return json(res, 405, { error: '지원하지 않는 요청입니다.' });
    }

    const endpoint = new URL('/rest/v1/pds7_plans', SUPABASE_URL);
    endpoint.searchParams.set('owner_id', `eq.${user.id}`);
    const options = {
      method: req.method,
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      signal: AbortSignal.timeout(10000),
    };

    if (req.method === 'GET') {
      endpoint.searchParams.set('select', '*,pds_plan_revisions:pds7_plan_revisions(*)');

      const requestedId = url.searchParams.get('id');

      if (requestedId) {
        if (!await ownsPlan(user.id, requestedId)) {
          return json(res, 404, { error: 'Resource not found' });
        }

        endpoint.searchParams.set('id', `eq.${requestedId}`);
      }
      endpoint.searchParams.set('order', 'created_at.desc,id.desc');
      endpoint.searchParams.set('pds7_plan_revisions.order', 'id.asc');
    } else {
      req.setEncoding('utf8');
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 16000) {
          return json(res, 413, { error: '입력 내용이 너무 깁니다.' });
        }
      }

      let input;
      try {
        input = JSON.parse(body);
      } catch {
        return json(res, 400, { error: '요청 형식을 확인해 주세요.' });
      }

      const plan = parsePlan(input);
      if (!plan) return json(res, 400, { error: '계획 항목과 입력값을 확인해 주세요.' });

      if (req.method === 'PATCH') {
        const id = url.searchParams.get('id');
        const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
        if (!uuid.test(id ?? '')) {
          return json(res, 400, { error: '계획 ID를 확인해 주세요.' });
        }
        endpoint.searchParams.set('id', `eq.${id}`);
      }
      if (req.method === 'POST') {
        endpoint.searchParams.delete('owner_id');
        plan.owner_id = user.id;
      }

      options.body = JSON.stringify(plan);
    }

    const result = await fetch(endpoint, options);
    if (result.status === 400 && req.method !== 'GET') {
      return json(res, 400, { error: '날짜와 입력값을 확인해 주세요.' });
    }
    if (!result.ok) {
      return json(res, 502, { error: 'DB 요청에 실패했습니다. Supabase 연결과 테이블을 확인해 주세요.' });
    }

    const records = await result.json();
    if (req.method === 'PATCH' && records.length === 0) {
      return json(res, 404, { error: '수정할 계획을 찾을 수 없습니다.' });
    }
    return json(res, result.status, records);
  } catch {
    return json(res, 500, { error: '서버 요청을 처리하지 못했습니다.' });
  }
}
