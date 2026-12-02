-- STEP 2-7-4 / A-03. Apply only after A-01 and A-02, approval and a compatible client release.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local search_path = pg_catalog;

-- The existing RPC acquires its link lock before its intake lock.
lock table public.public_intake_links, public.public_intakes in access exclusive mode;

do $preflight$
declare
  links oid := to_regclass('public.public_intake_links');
  intakes oid := to_regclass('public.public_intakes');
  intake_rpc oid := to_regprocedure(
    'public.secondcareer_public_intake_v1(text,uuid,uuid,text,uuid,text,bigint,jsonb,jsonb)'
  );
  required record;
  role_name name;
  column_name text;
begin
  -- Require the previously reviewed 11/24 RPC body and its ownership/ACL contract.
  if not exists (
    select 1 from pg_proc as p join pg_language as l on l.oid = p.prolang
    where p.oid = intake_rpc and p.prokind = 'f' and l.lanname = 'plpgsql'
      and p.proargnames = array['p_action','p_link','p_id','p_hash','p_request',
        'p_fingerprint','p_version','p_answers','p_result']
      and p.proargmodes is null and p.pronargdefaults = 0
      and p.prorettype = 'jsonb'::regtype and not p.proretset
      and not p.prosecdef and not p.proisstrict and not p.proleakproof
      and p.provolatile = 'v' and p.proparallel = 'u'
      and cardinality(p.proconfig) = 1 and replace(p.proconfig[1], '"', '') = 'search_path='
      and md5(btrim(replace(p.prosrc, E'\r\n', E'\n'), E'\n')) = '2e8113ab0a4f54b29f64f1736ec30693'
      and pg_get_userbyid(p.proowner) = current_user
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
        where acl.grantee not in (p.proowner, 'service_role'::regrole)
      )
  ) or not has_function_privilege('service_role', intake_rpc, 'EXECUTE')
     or has_function_privilege('service_role', intake_rpc, 'EXECUTE WITH GRANT OPTION')
     or has_function_privilege('public', intake_rpc, 'EXECUTE')
     or has_function_privilege('anon', intake_rpc, 'EXECUTE')
     or has_function_privilege('authenticated', intake_rpc, 'EXECUTE') then
    raise exception 'A03_SCHEMA_REVIEW_REQUIRED: unexpected intake RPC definition, owner or permissions';
  end if;

  for required in
    select * from (values
      (links, 'id', 'uuid'::regtype, true),
      (links, 'organization_id', 'uuid'::regtype, true),
      (links, 'enabled', 'bool'::regtype, true),
      (links, 'expires_at', 'timestamptz'::regtype, false),
      (links, 'created_at', 'timestamptz'::regtype, true),
      (intakes, 'id', 'uuid'::regtype, true),
      (intakes, 'link_id', 'uuid'::regtype, true),
      (intakes, 'token_hash', 'text'::regtype, true),
      (intakes, 'expires_at', 'timestamptz'::regtype, true),
      (intakes, 'status', 'text'::regtype, true),
      (intakes, 'version', 'bigint'::regtype, true),
      (intakes, 'answers', 'jsonb'::regtype, false),
      (intakes, 'participant_id', 'uuid'::regtype, false),
      (intakes, 'submitted_at', 'timestamptz'::regtype, false),
      (to_regclass('public.participants')::oid, 'project_id', 'uuid'::regtype, false)
    ) as columns(relation_id, field_name, type_id, required_not_null)
  loop
    if not exists (
      select 1 from pg_attribute
      where attrelid = required.relation_id and attname = required.field_name
        and atttypid = required.type_id and attnotnull = required.required_not_null
        and attnum > 0 and not attisdropped
    ) then
      raise exception 'A03_SCHEMA_REVIEW_REQUIRED: unexpected column %.%',
        required.relation_id::regclass, required.field_name;
    end if;
  end loop;

  if to_regprocedure('public.secondcareer_classify_participant_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)') is null
     or not exists (
       select 1 from pg_constraint
       where conrelid = to_regclass('public.participants') and conname = 'participants_project_scope_fkey'
         and contype = 'f' and convalidated
         and pg_get_constraintdef(oid) =
           'FOREIGN KEY (organization_id, company_id, project_id) REFERENCES public.client_projects(organization_id, company_id, id) ON DELETE RESTRICT'
     ) then
    raise exception 'A03_SCHEMA_REVIEW_REQUIRED: A-01 and A-02 are required';
  end if;

  for required in
    select * from (values
      ('public.client_companies', 'UNIQUE (organization_id, id)', 'u'),
      ('public.client_projects', 'UNIQUE (organization_id, company_id, id)', 'u'),
      ('public.public_intake_links', 'PRIMARY KEY (id)', 'p'),
      ('public.public_intakes', 'PRIMARY KEY (id)', 'p'),
      ('public.public_intakes', 'UNIQUE (participant_id)', 'u'),
      ('public.public_intake_requests', 'PRIMARY KEY (intake_id, request_id)', 'p'),
      ('public.public_intake_limits', 'PRIMARY KEY (link_id, bucket, kind)', 'p')
    ) as keys(table_name, definition, kind)
  loop
    if not exists (
      select 1 from pg_constraint as c join pg_index as i on i.indexrelid = c.conindid
      where c.conrelid = to_regclass(required.table_name) and c.contype::text = required.kind
        and c.convalidated and not c.condeferrable and i.indisvalid
        and pg_get_constraintdef(c.oid) = required.definition
    ) then
      raise exception 'A03_SCHEMA_REVIEW_REQUIRED: % lacks %', required.table_name, required.definition;
    end if;
  end loop;

  if exists (
    select 1 from pg_attribute
    where attrelid = links and attname in ('name','phase','company_id','project_id','updated_at')
      and not attisdropped
  ) or exists (
    select 1 from pg_constraint where conrelid = links and conname in (
      'public_intake_links_phase_valid','public_intake_links_name_nonblank',
      'public_intake_links_project_requires_company','public_intake_links_company_scope_fkey',
      'public_intake_links_project_scope_fkey','public_intake_links_post_disabled'
    )
  ) or exists (
    select 1 from pg_trigger where tgrelid = links and tgname = 'public_intake_links_prepare'
  ) or to_regprocedure('public.prepare_public_intake_link()') is not null then
    raise exception 'A03_SCHEMA_REVIEW_REQUIRED: an A-03 object already exists';
  end if;

  for required in
    select * from (values
      ('public.public_intake_links'), ('public.public_intakes'),
      ('public.public_intake_requests'), ('public.public_intake_limits')
    ) as tables(table_name)
  loop
    if not exists (
      select 1 from pg_class where oid = to_regclass(required.table_name)
        and relkind = 'r' and relrowsecurity
    ) then
      raise exception 'A03_SCHEMA_REVIEW_REQUIRED: existing intake RLS required on %', required.table_name;
    end if;
    foreach role_name in array array['public','anon','authenticated']::name[] loop
      if has_table_privilege(role_name, required.table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or has_any_column_privilege(role_name, required.table_name, 'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception 'A03_SCHEMA_REVIEW_REQUIRED: unexpected direct access to % for %',
          required.table_name, role_name;
      end if;
    end loop;
    if not has_table_privilege('service_role', required.table_name, 'SELECT')
       or not has_table_privilege('service_role', required.table_name, 'INSERT')
       or not has_table_privilege('service_role', required.table_name, 'UPDATE') then
      raise exception 'A03_SCHEMA_REVIEW_REQUIRED: existing service grants required on %', required.table_name;
    end if;
  end loop;

  -- FOR SHARE needs read access to the predicates and UPDATE privilege on at least one column.
  for required in
    select * from (values
      ('public.client_companies', array['organization_id','id','status']),
      ('public.client_projects', array['organization_id','company_id','id','status'])
    ) as tables(table_name, fields)
  loop
    if not has_any_column_privilege('service_role', required.table_name, 'UPDATE') then
      raise exception 'A03_SCHEMA_REVIEW_REQUIRED: service row locking grant required on %', required.table_name;
    end if;
    foreach column_name in array required.fields loop
      if not has_column_privilege('service_role', required.table_name, column_name, 'SELECT') then
        raise exception 'A03_SCHEMA_REVIEW_REQUIRED: service SELECT required on %.%', required.table_name, column_name;
      end if;
    end loop;
  end loop;

  for required in
    select * from (values
      ('public.participants', array['id','organization_id','auth_user_id','counselor_user_id',
        'company_id','project_id','display_name','phone','company_name']),
      ('public.assessments', array['participant_id','phase','status','answers','result',
        'updated_at','submitted_at','schema_version'])
    ) as tables(table_name, fields)
  loop
    foreach column_name in array required.fields loop
      if not has_column_privilege('service_role', required.table_name, column_name, 'INSERT') then
        raise exception 'A03_SCHEMA_REVIEW_REQUIRED: service INSERT required on %.%', required.table_name, column_name;
      end if;
    end loop;
  end loop;

  if not exists (select 1 from pg_roles where rolname = 'service_role' and rolbypassrls) then
    raise exception 'A03_SCHEMA_REVIEW_REQUIRED: existing service RLS bypass required';
  end if;
end;
$preflight$;

alter table public.public_intake_links
  add column name text not null default '사전진단 링크',
  add column phase text not null default 'pre',
  add column company_id uuid,
  add column project_id uuid,
  add column updated_at timestamptz not null default now(),
  add constraint public_intake_links_phase_valid check (phase in ('pre', 'post')),
  add constraint public_intake_links_name_nonblank check (name ~ '[^[:space:]]'),
  add constraint public_intake_links_project_requires_company check (project_id is null or company_id is not null),
  add constraint public_intake_links_company_scope_fkey foreign key (organization_id, company_id)
    references public.client_companies (organization_id, id) on delete restrict,
  add constraint public_intake_links_project_scope_fkey foreign key (organization_id, company_id, project_id)
    references public.client_projects (organization_id, company_id, id) on delete restrict,
  add constraint public_intake_links_post_disabled check (phase = 'pre' or enabled = false);

-- Existing URLs, status, organization and expiry are untouched.
update public.public_intake_links set name = '사전진단 링크 ' || id::text;

create function public.prepare_public_intake_link() returns trigger
language plpgsql security invoker set search_path = '' as $link$
begin
  if new.id is distinct from old.id
     or new.organization_id is distinct from old.organization_id
     or new.phase is distinct from old.phase
     or new.company_id is distinct from old.company_id
     or new.project_id is distinct from old.project_id
     or new.created_at is distinct from old.created_at then
    raise exception 'IMMUTABLE_PUBLIC_INTAKE_LINK_SCOPE';
  end if;
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$link$;

create trigger public_intake_links_prepare before update on public.public_intake_links
  for each row execute function public.prepare_public_intake_link();
revoke all on function public.prepare_public_intake_link() from public, anon, authenticated, service_role;

alter table public.public_intakes alter column expires_at drop not null;

-- CREATE OR REPLACE preserves the original owner and privileges.
create or replace function public.secondcareer_public_intake_v1(
 p_action text,p_link uuid,p_id uuid,p_hash text,p_request uuid,p_fingerprint text,
 p_version bigint,p_answers jsonb,p_result jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $intake$
declare
 l public.public_intake_links%rowtype;
 r public.public_intakes%rowtype;
 old_fingerprint text;
 hits_now integer;
 ts timestamptz:=clock_timestamp();
 new_part uuid;
begin
 if p_action not in ('start','read','draft','submit','status') or p_action is null or
 p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_id is null then
  return jsonb_build_object('error','NOT_FOUND');
 end if;
 select * into l from public.public_intake_links where id=p_link and phase='pre' and enabled and (expires_at is null or expires_at>ts) for share;
 if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
 -- Shared, durable quota across Edge instances. No spoofable client IP/header is trusted.
 insert into public.public_intake_limits values(p_link,date_trunc('minute',ts),'all',1)
 on conflict(link_id,bucket,kind) do update set hits=public.public_intake_limits.hits+1 returning hits into hits_now;
 if hits_now>600 then return jsonb_build_object('error','RATE_LIMITED'); end if;
 if p_action='start' then
  insert into public.public_intake_limits values(p_link,date_trunc('hour',ts),'start',1)
  on conflict(link_id,bucket,kind) do update set hits=public.public_intake_limits.hits+1 returning hits into hits_now;
  if hits_now>30 then return jsonb_build_object('error','RATE_LIMITED'); end if;
 end if;
 -- Preserve quota even if the data operation fails; inner block rolls back all data mutations.
 begin
  if p_action in ('start','draft','submit') and (p_request is null or p_fingerprint is null) then
   return jsonb_build_object('error','CONFLICT');
  end if;
  if p_action='start' and not exists (select 1 from public.public_intakes where id=p_id) then
   -- Lock active classification rows through creation, without blocking existing intake retries.
   if l.company_id is not null then
    perform 1 from public.client_companies
     where organization_id=l.organization_id and id=l.company_id and status='active' for share;
    if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
   end if;
   if l.project_id is not null then
    perform 1 from public.client_projects
     where organization_id=l.organization_id and company_id=l.company_id and id=l.project_id
       and status='active' for share;
    if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
   end if;
   insert into public.public_intakes(id,link_id,token_hash,expires_at)
    values(p_id,p_link,p_hash,null) on conflict(id) do nothing;
  end if;
  select * into r from public.public_intakes where id=p_id and link_id=p_link and token_hash=p_hash
   and (expires_at is null or expires_at>ts) for update;
  if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
  if p_action in ('start','draft','submit') then
   select fingerprint into old_fingerprint from public.public_intake_requests where intake_id=p_id and request_id=p_request;
   if found then
    if old_fingerprint<>p_fingerprint then return jsonb_build_object('error','REQUEST_REUSED'); end if;
    -- Exact retry returns current state without recomputing or replacing the saved result.
   else
    if p_action in ('draft','submit') then
     if r.status='submitted' then return jsonb_build_object('error','LOCKED'); end if;
     if p_version is null or p_version<>r.version then return jsonb_build_object('error','CONFLICT'); end if;
     if p_answers is null or jsonb_typeof(p_answers)<>'object' then raise exception 'invalid answers'; end if;
     if p_action='submit' then
      -- A successful retry already returned to the receipt path above.
      if l.company_id is not null then
       perform 1 from public.client_companies
        where organization_id=l.organization_id and id=l.company_id and status='active' for share;
       if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
      end if;
      if l.project_id is not null then
       perform 1 from public.client_projects
        where organization_id=l.organization_id and company_id=l.company_id and id=l.project_id
          and status='active' for share;
       if not found then return jsonb_build_object('error','NOT_FOUND'); end if;
      end if;
      if p_result is null or jsonb_typeof(p_result)<>'object' then raise exception 'missing server calculation'; end if;
      new_part:=gen_random_uuid();
      insert into public.participants(id,organization_id,auth_user_id,counselor_user_id,company_id,project_id,display_name,phone,company_name)
       values(new_part,l.organization_id,null,null,l.company_id,l.project_id,p_answers#>>'{reg,name}',p_answers#>>'{reg,phone}',p_answers#>>'{reg,careers,0,co}');
      insert into public.assessments(participant_id,phase,status,answers,result,updated_at,submitted_at,schema_version)
       values(new_part,'pre','submitted',p_answers,p_result,ts,ts,'sp-assessment-1');
     end if;
     update public.public_intakes set answers=case when p_action='submit' then null else p_answers end,
      status=case when p_action='submit' then 'submitted' else 'draft' end,
      version=version+1,participant_id=new_part,submitted_at=case when p_action='submit' then ts else null end
      where id=p_id returning * into r;
    end if;
    insert into public.public_intake_requests values(p_id,p_request,p_fingerprint);
   end if;
  end if;
  return jsonb_build_object('status',r.status,'version',r.version,'expiresAt',r.expires_at,'submittedAt',r.submitted_at,
   'answers',case when p_action='read' and r.status='draft' then r.answers else null end);
 exception when others then
  -- Never return SQL details or PII. PostgreSQL rolls back participant+assessment+receipt together.
  return jsonb_build_object('error','STORAGE_UNAVAILABLE');
 end;
end;
$intake$;

commit;
