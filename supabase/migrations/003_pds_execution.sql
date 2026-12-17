begin;

create table public.pds_execution_logs (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.pds_tasks (id),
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

create index pds_execution_logs_task_idx
  on public.pds_execution_logs (task_id, started_at, id);

create table public.pds_completion_events (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.pds_tasks (id),
  completed_at timestamptz not null,
  reopened_at timestamptz
);

create unique index pds_one_active_completion_per_task
  on public.pds_completion_events (task_id)
  where reopened_at is null;

alter table public.pds_execution_logs enable row level security;
alter table public.pds_completion_events enable row level security;

revoke all on public.pds_execution_logs, public.pds_completion_events
  from public, anon, authenticated, service_role;

grant select, insert on public.pds_execution_logs to service_role;
grant select, insert, update on public.pds_completion_events to service_role;

-- 카드 2에서 이미 완료한 할 일도 이력에 반영합니다.
insert into public.pds_completion_events (task_id, completed_at)
select id, completed_at
from public.pds_tasks
where completed_at is not null and deleted_at is null;

create function public.pds_track_task_completion()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.completed_at is null and new.completed_at is not null then
    insert into public.pds_completion_events (task_id, completed_at)
    values (new.id, new.completed_at)
    on conflict (task_id) where reopened_at is null do nothing;
  elsif old.completed_at is not null and new.completed_at is null then
    update public.pds_completion_events
    set reopened_at = clock_timestamp()
    where task_id = new.id and reopened_at is null;
  end if;

  return new;
end;
$$;

revoke execute on function public.pds_track_task_completion()
  from public, anon, authenticated;

create trigger pds_track_task_completion_after_update
after update of completed_at on public.pds_tasks
for each row
when (old.completed_at is distinct from new.completed_at)
execute function public.pds_track_task_completion();

commit;