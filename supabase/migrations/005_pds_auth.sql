begin;

create table public.pds7_plans (
  id uuid primary key default gen_random_uuid(),
  title text not null check (btrim(title) <> ''),
  start_date date not null,
  end_date date not null,
  priority text not null check (priority in ('high', 'medium', 'low')),
  success_criteria text not null check (btrim(success_criteria) <> ''),
  estimated_minutes integer not null check (estimated_minutes > 0),
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.pds7_plan_revisions (
  id bigint generated always as identity primary key,
  plan_id uuid not null references public.pds7_plans (id) on delete cascade,
  title text not null,
  start_date date not null,
  end_date date not null,
  priority text not null,
  success_criteria text not null,
  estimated_minutes integer not null,
  saved_at timestamptz not null default now()
);

create index pds7_plan_revisions_plan_id_idx
  on public.pds7_plan_revisions (plan_id, id);

alter table public.pds7_plans enable row level security;
alter table public.pds7_plan_revisions enable row level security;

revoke all on public.pds7_plans, public.pds7_plan_revisions
  from public, anon, authenticated, service_role;

grant select, insert, update on public.pds7_plans to service_role;
grant select, insert on public.pds7_plan_revisions to service_role;

create function public.pds7_save_plan_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.pds7_plan_revisions (
    plan_id, title, start_date, end_date, priority,
    success_criteria, estimated_minutes
  )
  values (
    new.id, new.title, new.start_date, new.end_date, new.priority,
    new.success_criteria, new.estimated_minutes
  );

  return new;
end;
$$;

revoke execute on function public.pds7_save_plan_revision()
  from public, anon, authenticated;

create trigger pds7_save_plan_revision_after_write
after insert or update of title, start_date, end_date, priority,
  success_criteria, estimated_minutes
on public.pds7_plans
for each row
execute function public.pds7_save_plan_revision();


create table public.pds7_tasks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.pds7_plans (id) on delete cascade,
  title text not null check (btrim(title) <> ''),
  due_date date not null,
  priority text not null check (priority in ('high', 'medium', 'low')),
  tags text[] not null default '{}',
  estimated_minutes integer not null check (estimated_minutes > 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  deleted_at timestamptz
);

create index pds7_tasks_active_plan_idx
  on public.pds7_tasks (plan_id, due_date, id)
  where deleted_at is null;

alter table public.pds7_tasks enable row level security;

revoke all on public.pds7_tasks
  from public, anon, authenticated, service_role;

grant select, insert, update on public.pds7_tasks to service_role;


create table public.pds7_execution_logs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.pds7_tasks (id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  actual_minutes integer generated always as (
    floor(extract(epoch from (ended_at - started_at)) / 60)::integer
  ) stored,
  blocker_reason text not null default '',
  created_at timestamptz not null default now(),
  check (ended_at >= started_at + interval '1 minute'),
  check (char_length(blocker_reason) <= 1000)
);

create index pds7_execution_logs_task_idx
  on public.pds7_execution_logs (task_id, started_at, id);

create table public.pds7_completion_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.pds7_tasks (id) on delete cascade,
  completed_at timestamptz not null,
  reopened_at timestamptz
);

create unique index pds7_one_active_completion_per_task
  on public.pds7_completion_events (task_id)
  where reopened_at is null;

alter table public.pds7_execution_logs enable row level security;
alter table public.pds7_completion_events enable row level security;

revoke all on public.pds7_execution_logs, public.pds7_completion_events
  from public, anon, authenticated, service_role;

grant select, insert on public.pds7_execution_logs to service_role;
grant select, insert, update on public.pds7_completion_events to service_role;

-- 카드 2에서 이미 완료한 할 일도 이력에 반영합니다.
insert into public.pds7_completion_events (task_id, completed_at)
select id, completed_at
from public.pds7_tasks
where completed_at is not null and deleted_at is null;

create function public.pds7_track_task_completion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.completed_at is null and new.completed_at is not null then
    insert into public.pds7_completion_events (task_id, completed_at)
    values (new.id, new.completed_at)
    on conflict (task_id) where reopened_at is null do nothing;
  elsif old.completed_at is not null and new.completed_at is null then
    update public.pds7_completion_events
    set reopened_at = clock_timestamp()
    where task_id = new.id and reopened_at is null;
  end if;

  return new;
end;
$$;

revoke execute on function public.pds7_track_task_completion()
  from public, anon, authenticated;

create trigger pds7_track_task_completion_after_update
after update of completed_at on public.pds7_tasks
for each row
when (old.completed_at is distinct from new.completed_at)
execute function public.pds7_track_task_completion();


create table public.pds7_reviews (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.pds7_plans (id) on delete cascade,
  next_plan_id uuid not null references public.pds7_plans (id) on delete cascade,
  improvement text not null check (
    char_length(btrim(improvement)) between 1 and 500
  ),
  created_at timestamptz not null default now(),
  check (plan_id <> next_plan_id),
  unique (plan_id)
);

alter table public.pds7_reviews enable row level security;
revoke all on public.pds7_reviews from public, anon, authenticated, service_role;
grant select, insert, update on public.pds7_reviews to service_role;

create function public.pds7_review_summary(p_plan_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with selected_plan as (
    select id, title, start_date, end_date
    from public.pds7_plans
    where id = p_plan_id
  ),
  active_tasks as (
    select t.id, t.title, t.due_date, t.estimated_minutes, t.completed_at,
      t.completed_at is null
        and t.due_date < (statement_timestamp() at time zone 'Asia/Seoul')::date
        as is_overdue
    from public.pds7_tasks t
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
      from public.pds7_execution_logs e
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
      from public.pds7_reviews r
      join public.pds7_plans next_plan on next_plan.id = r.next_plan_id
      where r.plan_id = p.id
    )
  )
  from selected_plan p
  cross join summary s;
$$;

revoke execute on function public.pds7_review_summary(uuid)
  from public, anon, authenticated;
grant execute on function public.pds7_review_summary(uuid) to service_role;

create table public.pds7_accounts (
    id uuid primary key default gen_random_uuid(),
    email text not null unique,
    password_hash text not null,
    session_version integer not null default 0,
    created_at timestamptz not null default now()
);

create table public.pds7_sessions (
    token_hash text primary key,
    user_id uuid not null
        references public.pds7_accounts(id) on delete cascade,
    session_version integer not null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    check (expires_at > created_at)
);

create index pds7_sessions_user_idx
    on public.pds7_sessions(user_id);

alter table public.pds7_accounts enable row level security;
alter table public.pds7_sessions enable row level security;

revoke all on public.pds7_accounts, public.pds7_sessions
    from public, anon, authenticated, service_role;

grant select, insert, update, delete
    on public.pds7_accounts to service_role;

grant select, insert, delete
    on public.pds7_sessions to service_role;

alter table public.pds7_plans
    add column owner_id uuid not null
    references public.pds7_accounts(id) on delete cascade;

create index pds7_plans_owner_idx
    on public.pds7_plans(owner_id);
commit;
