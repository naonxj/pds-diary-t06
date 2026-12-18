const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function exists(table, filters) {
  const url = new URL(`/rest/v1/${table}`, process.env.SUPABASE_URL);

  url.search = new URLSearchParams({
    select: 'id',
    limit: '1',
    ...filters
  });

  const response = await fetch(url, {
    headers: { apikey: process.env.SUPABASE_SECRET_KEY },
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error('Ownership lookup failed');
  }

  return (await response.json()).length > 0;
}

export async function ownsPlan(userId, planId) {
  if (!uuid.test(planId ?? '')) return false;

  return exists('pds7_plans', {
    id: `eq.${planId}`,
    owner_id: `eq.${userId}`
  });
}

export async function taskBelongsToPlan(planId, taskId) {
  if (!uuid.test(taskId ?? '')) return false;

  return exists('pds7_tasks', {
    id: `eq.${taskId}`,
    plan_id: `eq.${planId}`,
    deleted_at: 'is.null'
  });
}
