begin;

create table public.pds_reviews (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.pds_plans (id),
  next_plan_id uuid not null references public.pds_plans (id),
  improvement text not null check (
    char_length(btrim(improvement)) between 1 and 500
  ),
  created_at timestamptz not null default now(),
  check (plan_id <> next_plan_id),
  unique (plan_id)
);

alter table public.pds_reviews enable row level security;
revoke all on public.pds_reviews from public, anon, authenticated, service_role;
grant select, insert, update on public.pds_reviews to service_role;

create function public.pds_review_summary(p_plan_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with selected_plan as (
    select id, title, start_date, end_date
    from public.pds_plans
    where id = p_plan_id
  ),
  active_tasks as (
    select t.id, t.title, t.due_date, t.estimated_minutes, t.completed_at,
      t.completed_at is null
        and t.due_date < (statement_timestamp() at time zone 'Asia/Seoul')::date
        as is_overdue
    from public.pds_tasks t
    join selected_plan p on p.id = t.plan_id
    where t.deleted_at is null
  ),
  task_evidence as (
    select t.*,
      coalesce(l.actual_minutes, 0) as actual_minutes,
      coalesce(l.is_blocked, false) as is_blocked,
      coalesce(l.logs, '[]'::jsonb) as logs
    from active_tasks t
    left join lateral (
      select
        sum(e.actual_minutes) as actual_minutes,
        bool_or(btrim(e.blocker_reason) <> '') as is_blocked,
        jsonb_agg(
          jsonb_build_object(
            'id', e.id,
            'started_at', e.started_at,
            'ended_at', e.ended_at,
            'actual_minutes', e.actual_minutes,
            'blocker_reason', e.blocker_reason
          ) order by e.started_at, e.id
        ) as logs
      from public.pds_execution_logs e
      where e.task_id = t.id
    ) l on true
  ),
  summary as (
    select
      count(*) as planned,
      count(*) filter (where completed_at is not null) as completed,
      count(*) filter (where is_overdue) as overdue,
      count(*) filter (where is_blocked) as blocked,
      coalesce(sum(estimated_minutes), 0) as estimated_minutes,
      coalesce(sum(actual_minutes), 0) as actual_minutes,
      coalesce(sum(actual_minutes), 0) - coalesce(sum(estimated_minutes), 0)
        as difference_minutes,
      coalesce(
        jsonb_agg(to_jsonb(task_evidence) order by due_date, id),
        '[]'::jsonb
      ) as evidence
    from task_evidence
  )
  select jsonb_build_object(
    'plan', to_jsonb(p),
    'totals', to_jsonb(s) - 'evidence',
    'evidence', s.evidence,
    'improvement', (
      select jsonb_build_object(
        'text', r.improvement,
        'next_plan_id', r.next_plan_id,
        'next_plan_title', next_plan.title
      )
      from public.pds_reviews r
      join public.pds_plans next_plan on next_plan.id = r.next_plan_id
      where r.plan_id = p.id
    )
  )
  from selected_plan p
  cross join summary s;
$$;

revoke execute on function public.pds_review_summary(uuid)
  from public, anon, authenticated;
grant execute on function public.pds_review_summary(uuid) to service_role;

commit;