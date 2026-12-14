-- STEP 3-A / A-04. Apply after A-01 and separate approval.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local search_path = pg_catalog;

do $preflight$
declare
  required record;
  field_name text;
begin
  if to_regclass('public.client_companies') is null
     or to_regclass('public.client_projects') is null
     or to_regclass('public.user_profiles') is null then
    raise exception 'A04_SCHEMA_REVIEW_REQUIRED: required tables are missing';
  end if;
  if exists (
    select 1 from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'secondcareer_create_company_first_project_v1'
  ) then
    raise exception 'A04_SCHEMA_REVIEW_REQUIRED: a company/project RPC already exists';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.client_projects'::regclass
      and conname = 'client_projects_company_scope_fkey' and contype = 'f' and convalidated
      and pg_get_constraintdef(oid) =
        'FOREIGN KEY (organization_id, company_id) REFERENCES public.client_companies(organization_id, id) ON DELETE RESTRICT'
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = 'public.client_companies'::regclass and contype = 'u'
      and convalidated and not condeferrable
      and pg_get_constraintdef(oid) = 'UNIQUE (organization_id, name_key)'
  ) or not exists (
    select 1 from pg_roles where rolname = 'service_role' and rolbypassrls
  ) then
    raise exception 'A04_SCHEMA_REVIEW_REQUIRED: required scope, uniqueness or role contract is missing';
  end if;

  for required in
    select * from (values
      ('public.client_companies', array['id', 'name', 'start_date', 'end_date', 'pm_name',
        'pm_email', 'pm_phone', 'status', 'created_at', 'updated_at']),
      ('public.user_profiles', array['user_id', 'organization_id', 'role'])
    ) as reads(table_name, fields)
  loop
    foreach field_name in array required.fields loop
      if not has_column_privilege('service_role', required.table_name, field_name, 'SELECT') then
        raise exception 'A04_SCHEMA_REVIEW_REQUIRED: missing service SELECT on %.%', required.table_name, field_name;
      end if;
    end loop;
  end loop;

  for required in
    select * from (values
      ('public.client_companies', array['organization_id', 'name', 'start_date', 'end_date',
        'pm_name', 'pm_email', 'pm_phone']),
      ('public.client_projects', array['organization_id', 'company_id', 'name', 'project_type',
        'start_date', 'end_date', 'pm_name', 'pm_email', 'pm_phone'])
    ) as inserts(table_name, fields)
  loop
    if not exists (
      select 1 from pg_attribute
      where attrelid = to_regclass(required.table_name)
        and attname = 'id' and atttypid = 'uuid'::regtype and atthasdef and not attisdropped
    ) then
      raise exception 'A04_SCHEMA_REVIEW_REQUIRED: missing generated UUID on %', required.table_name;
    end if;
    foreach field_name in array required.fields loop
      if not has_column_privilege('service_role', required.table_name, field_name, 'INSERT') then
        raise exception 'A04_SCHEMA_REVIEW_REQUIRED: missing service INSERT on %.%', required.table_name, field_name;
      end if;
    end loop;
  end loop;
end;
$preflight$;

-- The Edge handler supplies actor and organization from the authenticated server profile.
create function public.secondcareer_create_company_first_project_v1(
  p_actor uuid, p_org uuid, p_company_name text, p_project_name text, p_project_type text,
  p_start_date date, p_end_date date, p_pm_name text, p_pm_email text, p_pm_phone text
) returns jsonb
language plpgsql security invoker set search_path = '' as $register$
declare
  company record;
begin
  if not exists (
    select 1 from public.user_profiles
    where user_id = p_actor and organization_id = p_org and role = 'admin'
  ) then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  insert into public.client_companies (
    organization_id, name, start_date, end_date, pm_name, pm_email, pm_phone
  ) values (
    p_org, p_company_name, p_start_date, p_end_date, p_pm_name, p_pm_email, p_pm_phone
  )
  returning id, name, start_date, end_date, pm_name, pm_email, pm_phone,
    status, created_at, updated_at into company;

  insert into public.client_projects (
    organization_id, company_id, name, project_type, start_date, end_date, pm_name, pm_email, pm_phone
  ) values (
    p_org, company.id, p_project_name, p_project_type, p_start_date, p_end_date, p_pm_name, p_pm_email, p_pm_phone
  );
  -- An insert error propagates so both writes roll back in the caller's transaction.
  return pg_catalog.to_jsonb(company);
end;
$register$;

revoke all on function public.secondcareer_create_company_first_project_v1(uuid,uuid,text,text,text,date,date,text,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.secondcareer_create_company_first_project_v1(uuid,uuid,text,text,text,date,date,text,text,text)
  to service_role;

do $verify$
declare
  rpc oid := 'public.secondcareer_create_company_first_project_v1(uuid,uuid,text,text,text,date,date,text,text,text)'::regprocedure;
begin
  if has_function_privilege('anon', rpc, 'EXECUTE')
     or has_function_privilege('authenticated', rpc, 'EXECUTE')
     or not has_function_privilege('service_role', rpc, 'EXECUTE')
     or has_function_privilege('service_role', rpc, 'EXECUTE WITH GRANT OPTION')
     or exists (
       select 1 from pg_proc as p
       cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
       where p.oid = rpc and acl.grantee not in (p.proowner, 'service_role'::regrole)
     ) then
    raise exception 'A04_SCHEMA_REVIEW_REQUIRED: unexpected RPC grants';
  end if;
end;
$verify$;

commit;
