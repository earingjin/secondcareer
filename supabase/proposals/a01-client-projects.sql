-- STEP 2-7-2 / A-01. Pending PostgreSQL execution review in STEP 2-8.
-- This foundation does not connect existing participants to projects.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local search_path = pg_catalog;

do $preflight$
declare
  companies oid := to_regclass('public.client_companies');
  participants oid := to_regclass('public.participants');
  assessments oid := to_regclass('public.assessments');
  required record;
begin
  for required in
    select * from (values
      (companies, 'client_companies'),
      (participants, 'participants'),
      (assessments, 'assessments')
    ) as tables(relation_id, table_name)
  loop
    if not exists (
      select 1 from pg_class
      where oid = required.relation_id and relkind = 'r'
    ) then
      raise exception 'A01_SCHEMA_REVIEW_REQUIRED: public.% must be an ordinary table',
        required.table_name;
    end if;
  end loop;

  lock table public.client_companies, public.assessments in access share mode;
  lock table public.participants in access exclusive mode;

  if to_regclass('public.client_projects') is not null
     or to_regtype('public.client_projects') is not null
     or to_regclass('public.client_projects_pkey') is not null
     or to_regclass('public.client_projects_org_company_id_key') is not null
     or to_regprocedure('public.prepare_client_project()') is not null
     or exists (
       select 1 from pg_attribute
       where attrelid = participants and attname = 'project_id' and not attisdropped
     )
     or exists (
       select 1 from pg_constraint
       where conrelid = participants
         and conname in ('participants_project_scope_fkey', 'participants_project_requires_company')
     ) then
    raise exception 'A01_SCHEMA_REVIEW_REQUIRED: an A-01 object already exists';
  end if;

  for required in
    select * from (values
      (companies, 'id', true),
      (companies, 'organization_id', true),
      (participants, 'id', true),
      (participants, 'organization_id', true),
      (participants, 'company_id', false),
      (participants, 'auth_user_id', false),
      (assessments, 'participant_id', true)
    ) as columns(relation_id, column_name, required_not_null)
  loop
    if not exists (
      select 1 from pg_attribute
      where attrelid = required.relation_id and attname = required.column_name
        and atttypid = 'uuid'::regtype and attnum > 0 and not attisdropped
        and attnotnull = required.required_not_null
    ) then
      raise exception 'A01_SCHEMA_REVIEW_REQUIRED: %.% has an unexpected UUID/nullability contract',
        required.relation_id::regclass, required.column_name;
    end if;
  end loop;

  if not exists (
    select 1 from pg_attribute
    where attrelid = assessments and attname = 'phase'
      and attnum > 0 and not attisdropped and attnotnull
  ) then
    raise exception 'A01_SCHEMA_REVIEW_REQUIRED: assessments.phase must be NOT NULL';
  end if;

  for required in
    select * from (values
      (companies, 'u', array['organization_id', 'id']),
      (participants, 'p', array['id']),
      (participants, 'u', array['auth_user_id']),
      (assessments, 'u', array['participant_id', 'phase'])
    ) as keys(relation_id, constraint_kind, column_names)
  loop
    if not exists (
      select 1
      from pg_constraint as c
      join pg_index as i on i.indexrelid = c.conindid
      where c.conrelid = required.relation_id
        and c.contype::text = required.constraint_kind
        and c.convalidated and i.indisvalid
        and (required.relation_id <> companies or not c.condeferrable)
        and array(
          select a.attname::text
          from unnest(c.conkey) with ordinality as k(attnum, position)
          join pg_attribute as a on a.attrelid = c.conrelid and a.attnum = k.attnum
          order by k.position
        ) = required.column_names
    ) then
      raise exception 'A01_SCHEMA_REVIEW_REQUIRED: % lacks the required constraint on %',
        required.relation_id::regclass, required.column_names;
    end if;
  end loop;
end;
$preflight$;

create table public.client_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  company_id uuid not null,
  name text not null,
  project_type text not null,
  start_date date not null,
  end_date date not null,
  pm_name text not null,
  pm_email text not null,
  pm_phone text not null,
  status text not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_projects_org_company_id_key unique (organization_id, company_id, id),
  constraint client_projects_company_scope_fkey
    foreign key (organization_id, company_id)
    references public.client_companies (organization_id, id) on delete restrict,
  constraint client_projects_dates_valid check (start_date <= end_date),
  constraint client_projects_name_nonblank check (name ~ '[^[:space:]]'),
  constraint client_projects_type_nonblank check (project_type ~ '[^[:space:]]'),
  constraint client_projects_status_valid check (status in ('active', 'inactive'))
);

create function public.prepare_client_project() returns trigger
language plpgsql security invoker set search_path = '' as $body$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.organization_id is distinct from old.organization_id
       or new.company_id is distinct from old.company_id
       or new.created_at is distinct from old.created_at then
      raise exception 'IMMUTABLE_CLIENT_PROJECT_SCOPE';
    end if;
  end if;
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$body$;

create trigger client_projects_prepare
  before insert or update on public.client_projects
  for each row execute function public.prepare_client_project();
revoke all on function public.prepare_client_project() from public, anon, authenticated, service_role;

alter table public.client_projects enable row level security;
revoke all on table public.client_projects from public, anon, authenticated, service_role;
-- Server callers must still enforce organization and role scope.
grant select on table public.client_projects to service_role;
grant insert (organization_id, company_id, name, project_type, start_date, end_date,
              pm_name, pm_email, pm_phone)
  on table public.client_projects to service_role;
grant update (name, project_type, start_date, end_date, pm_name, pm_email, pm_phone, status)
  on table public.client_projects to service_role;

alter table public.participants
  add column project_id uuid,
  add constraint participants_project_scope_fkey
    foreign key (organization_id, company_id, project_id)
    references public.client_projects (organization_id, company_id, id) on delete restrict,
  add constraint participants_project_requires_company
    check (project_id is null or company_id is not null);

commit;
