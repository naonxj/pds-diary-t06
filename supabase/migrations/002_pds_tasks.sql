begin;

create table public.pds_tasks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.pds_plans (id),
  title text not null check (btrim(title) <> ''),
  due_date date not null,
  priority text not null check (priority in ('high', 'medium', 'low')),
  tags text[] not null default '{}',
  estimated_minutes integer not null check (estimated_minutes > 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  deleted_at timestamptz
);

create index pds_tasks_active_plan_idx
  on public.pds_tasks (plan_id, due_date, id)
  where deleted_at is null;

alter table public.pds_tasks enable row level security;

revoke all on public.pds_tasks
  from public, anon, authenticated, service_role;

grant select, insert, update on public.pds_tasks to service_role;

commit;