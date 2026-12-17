const tables = {
  plans: 'pds_plans',
  plan_revisions: 'pds_plan_revisions',
  tasks: 'pds_tasks',
  execution_logs: 'pds_execution_logs',
  completion_events: 'pds_completion_events',
  reviews: 'pds_reviews',
};

async function readTable(table) {
  const endpoint = new URL(`/rest/v1/${table}`, process.env.SUPABASE_URL);
  endpoint.searchParams.set('select', '*');
  endpoint.searchParams.set('order', 'id.asc');

  const rows = [];
  const pageSize = 100;
  let offset = 0;

  while (true) {
    endpoint.searchParams.set('offset', String(offset));
    endpoint.searchParams.set('limit', String(pageSize));
    const result = await fetch(endpoint, {
      headers: { apikey: process.env.SUPABASE_SECRET_KEY },
      signal: AbortSignal.timeout(10000),
    });
    if (!result.ok) throw new Error(`DB export failed: ${table}`);

    const page = await result.json();
    if (!page.length) return rows;
    rows.push(...page);
    offset += page.length;
  }
}

export async function handleExport(req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405, { Allow: 'GET' });
    res.end();
    return;
  }

  try {
    const entries = await Promise.all(
      Object.entries(tables).map(async ([key, table]) => [key, await readTable(table)]),
    );
    const output = {
      schema_version: 'pds-v2',
      exported_at: new Date().toISOString(),
      display_timezone: 'Asia/Seoul',
      duration_unit: 'minutes',
      ...Object.fromEntries(entries),
    };

    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="pds-diary-export.json"',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(output, null, 2));
  } catch {
    res.writeHead(502, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('내보내기에 실패했습니다. 잠시 후 다시 시도해 주세요.');
  }
}