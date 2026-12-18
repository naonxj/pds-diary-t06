async function readTable(table, filters = {}) {
  const url = new URL(`/rest/v1/${table}`, process.env.SUPABASE_URL);

  url.search = new URLSearchParams({
    select: '*',
    order: 'id.asc',
    limit: '100',
    ...filters
  });

  const rows = [];

  while (true) {
    url.searchParams.set('offset', String(rows.length));

    const response = await fetch(url, {
      headers: { apikey: process.env.SUPABASE_SECRET_KEY },
      signal: AbortSignal.timeout(10000)
    });

    if (!response.ok) throw new Error('Export lookup failed');

    const page = await response.json();

    if (!page.length) return rows;

    rows.push(...page);
  }
}

async function readChildren(table, foreignKey, parents) {
  const rows = [];

  for (const parent of parents) {
    rows.push(...await readTable(table, {
      [foreignKey]: `eq.${parent.id}`
    }));
  }

  return rows;
}

export async function handleExport(req, res, userId) {
  if (req.method !== 'GET') {
    res.writeHead(405, { Allow: 'GET' });
    return res.end();
  }

  try {
    const plans = await readTable('pds7_plans', {
      owner_id: `eq.${userId}`
    });

    const [plan_revisions, tasks, reviews] = await Promise.all([
      readChildren('pds7_plan_revisions', 'plan_id', plans),
      readChildren('pds7_tasks', 'plan_id', plans),
      readChildren('pds7_reviews', 'plan_id', plans)
    ]);

    const [execution_logs, completion_events] = await Promise.all([
      readChildren('pds7_execution_logs', 'task_id', tasks),
      readChildren('pds7_completion_events', 'task_id', tasks)
    ]);

    const output = {
      schema_version: 'pds-v2',
      exported_at: new Date().toISOString(),
      display_timezone: 'Asia/Seoul',
      duration_unit: 'minutes',
      plans,
      plan_revisions,
      tasks,
      execution_logs,
      completion_events,
      reviews
    };

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="pds-diary-export.json"',
      'Cache-Control': 'no-store'
    });

    res.end(JSON.stringify(output, null, 2));

  } catch {
    res.writeHead(502, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });

    res.end(JSON.stringify({ error: 'Export failed' }));
  }
}
