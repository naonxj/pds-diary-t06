begin;

create table public.pds_plans (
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

create table public.pds_plan_revisions (
  id bigint generated always as identity primary key,
  plan_id uuid not null references public.pds_plans (id),
  title text not null,
  start_date date not null,
  end_date date not null,
  priority text not null,
  success_criteria text not null,
  estimated_minutes integer not null,
  saved_at timestamptz not null default now()
);

create index pds_plan_revisions_plan_id_idx
  on public.pds_plan_revisions (plan_id, id);

alter table public.pds_plans enable row level security;
alter table public.pds_plan_revisions enable row level security;

revoke all on public.pds_plans, public.pds_plan_revisions
  from public, anon, authenticated, service_role;

grant select, insert, update on public.pds_plans to service_role;
grant select, insert on public.pds_plan_revisions to service_role;

create function public.pds_save_plan_revision()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  insert into public.pds_plan_revisions (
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

revoke execute on function public.pds_save_plan_revision()
  from public, anon, authenticated;

create trigger pds_save_plan_revision_after_write
after insert or update of title, start_date, end_date, priority,
  success_criteria, estimated_minutes
on public.pds_plans
for each row
execute function public.pds_save_plan_revision();

commit;