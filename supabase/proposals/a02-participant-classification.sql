-- STEP 2-7-3 / A-02. Apply only after A-01 and approval.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local search_path = pg_catalog;

do $preflight$
declare
  events oid := to_regclass('public.participant_assignment_events');
  participants oid := to_regclass('public.participants');
  projects oid := to_regclass('public.client_projects');
  companies oid := to_regclass('public.client_companies');
  profiles oid := to_regclass('public.user_profiles');
  accounts oid := to_regclass('auth.users');
  assignment oid := to_regprocedure(
    'public.secondcareer_assign_participant_v1(uuid,uuid,uuid,text,uuid,uuid,uuid)'
  );
  required record;
  role_name name;
begin
  for required in
    select * from (values
      (events, 'public.participant_assignment_events'),
      (participants, 'public.participants'),
      (projects, 'public.client_projects'),
      (companies, 'public.client_companies'),
      (profiles, 'public.user_profiles'),
      (accounts, 'auth.users')
    ) as tables(relation_id, table_name)
  loop
    if not exists (select 1 from pg_class where oid = required.relation_id and relkind = 'r') then
      raise exception 'A02_SCHEMA_REVIEW_REQUIRED: % must be an ordinary table', required.table_name;
    end if;
  end loop;

  -- Match the RPC's lock order before changing the event table contract.
  lock table public.participants, public.participant_assignment_events in access exclusive mode;

  if exists (
    select 1 from pg_attribute
    where attrelid = events and attname in ('before_project_id', 'after_project_id')
      and not attisdropped
  ) or exists (
    select 1 from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'secondcareer_classify_participant_v1'
  ) then
    raise exception 'A02_SCHEMA_REVIEW_REQUIRED: an A-02 object already exists';
  end if;

  for required in
    select * from (values
      (events, 'request_id', 'uuid'::regtype),
      (events, 'organization_id', 'uuid'::regtype),
      (events, 'participant_id', 'uuid'::regtype),
      (events, 'actor_id', 'uuid'::regtype),
      (events, 'kind', 'text'::regtype),
      (events, 'before_company_id', 'uuid'::regtype),
      (events, 'after_company_id', 'uuid'::regtype),
      (events, 'before_counselor_id', 'uuid'::regtype),
      (events, 'after_counselor_id', 'uuid'::regtype),
      (events, 'created_at', 'timestamptz'::regtype),
      (participants, 'id', 'uuid'::regtype),
      (participants, 'organization_id', 'uuid'::regtype),
      (participants, 'company_id', 'uuid'::regtype),
      (participants, 'project_id', 'uuid'::regtype),
      (participants, 'counselor_user_id', 'uuid'::regtype),
      (projects, 'id', 'uuid'::regtype),
      (projects, 'organization_id', 'uuid'::regtype),
      (projects, 'company_id', 'uuid'::regtype),
      (projects, 'status', 'text'::regtype),
      (companies, 'id', 'uuid'::regtype),
      (companies, 'organization_id', 'uuid'::regtype),
      (companies, 'status', 'text'::regtype),
      (profiles, 'user_id', 'uuid'::regtype),
      (profiles, 'organization_id', 'uuid'::regtype),
      (profiles, 'role', null::regtype),
      (accounts, 'id', 'uuid'::regtype),
      (accounts, 'deleted_at', 'timestamptz'::regtype),
      (accounts, 'banned_until', 'timestamptz'::regtype)
    ) as columns(relation_id, column_name, type_id)
  loop
    if not exists (
      select 1 from pg_attribute
      where attrelid = required.relation_id and attname = required.column_name
        and attnum > 0 and not attisdropped
        and (required.type_id is null or atttypid = required.type_id)
    ) then
      raise exception 'A02_SCHEMA_REVIEW_REQUIRED: unexpected column contract for %.%',
        required.relation_id::regclass, required.column_name;
    end if;
  end loop;

  if not exists (
    select 1 from pg_attribute
    where attrelid = participants and attname = 'project_id' and not attisdropped
      and not attnotnull
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = participants and conname = 'participants_project_scope_fkey'
      and contype = 'f' and confrelid = projects and convalidated
      and pg_get_constraintdef(oid) =
        'FOREIGN KEY (organization_id, company_id, project_id) REFERENCES public.client_projects(organization_id, company_id, id) ON DELETE RESTRICT'
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = participants and conname = 'participants_project_requires_company'
      and contype = 'c' and convalidated
      and regexp_replace(pg_get_expr(conbin, conrelid), '[[:space:]()]', '', 'g') =
        'project_idISNULLORcompany_idISNOTNULL'
  ) then
    raise exception 'A02_SCHEMA_REVIEW_REQUIRED: A-01 participant constraints are required';
  end if;

  if not exists (
    select 1 from pg_constraint as c
    join pg_index as i on i.indexrelid = c.conindid
    where c.conrelid = events and c.contype = 'p' and c.convalidated
      and not c.condeferrable and i.indisvalid
      and pg_get_constraintdef(c.oid) = 'PRIMARY KEY (request_id)'
  ) or not exists (
    select 1 from pg_constraint
    where conrelid = events and conname = 'participant_assignment_events_kind_check'
      and contype = 'c' and convalidated
      and regexp_replace(pg_get_expr(conbin, conrelid), '[[:space:]()]', '', 'g') =
        'kind=ANYARRAY[''company''::text,''counselor''::text]'
  ) then
    raise exception 'A02_SCHEMA_REVIEW_REQUIRED: unexpected assignment event primary key or kind check';
  end if;

  if not exists (select 1 from pg_class where oid = events and relrowsecurity) then
    raise exception 'A02_SCHEMA_REVIEW_REQUIRED: assignment event RLS is required';
  end if;
  foreach role_name in array array['public', 'anon', 'authenticated', 'service_role']::name[]
  loop
    if has_table_privilege(role_name, events, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       or has_any_column_privilege(role_name, events, 'SELECT, INSERT, UPDATE, REFERENCES') then
      raise exception 'A02_SCHEMA_REVIEW_REQUIRED: assignment event privileges differ for %', role_name;
    end if;
  end loop;

  -- Compare the checked-in baseline body, ignoring line endings and outer newlines.
  -- Run as the original owner so the new definer has the same ownership boundary.
  if not exists (
    select 1 from pg_proc as p join pg_language as l on l.oid = p.prolang
    where p.oid = assignment and p.prokind = 'f' and l.lanname = 'plpgsql'
      and p.proargnames = array['p_actor', 'p_org', 'p_participant', 'p_kind', 'p_target', 'p_expected', 'p_request']
      and p.proargmodes is null and p.pronargdefaults = 0
      and p.prorettype = 'jsonb'::regtype and not p.proretset
      and p.prosecdef and not p.proisstrict and p.provolatile = 'v'
      and not p.proleakproof and p.proparallel = 'u'
      and p.proconfig = array['search_path=""']
      and pg_get_userbyid(p.proowner) = current_user
      and md5(btrim(replace(p.prosrc, E'\r\n', E'\n'), E'\n')) = '8bb0c90b67c64588b036f3338ee1a26c'
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
        where acl.grantee not in (p.proowner, 'service_role'::regrole)
      )
  ) or not has_function_privilege('service_role', assignment, 'EXECUTE')
     or has_function_privilege('service_role', assignment, 'EXECUTE WITH GRANT OPTION')
     or has_function_privilege('public', assignment, 'EXECUTE')
     or has_function_privilege('anon', assignment, 'EXECUTE')
     or has_function_privilege('authenticated', assignment, 'EXECUTE') then
    raise exception 'A02_SCHEMA_REVIEW_REQUIRED: existing assignment RPC differs from the reviewed contract';
  end if;
end;
$preflight$;

alter table public.participant_assignment_events
  add column before_project_id uuid,
  add column after_project_id uuid,
  drop constraint participant_assignment_events_kind_check,
  add constraint participant_assignment_events_kind_check
    check (kind in ('company', 'counselor', 'classification'));

-- CREATE OR REPLACE preserves the existing function owner and grants.
create or replace function public.secondcareer_assign_participant_v1(
  p_actor uuid, p_org uuid, p_participant uuid, p_kind text, p_target uuid,
  p_expected uuid, p_request uuid
) returns jsonb language plpgsql security definer set search_path = '' as $assignment$
declare
  participant public.participants%rowtype;
  receipt public.participant_assignment_events%rowtype;
begin
  if p_kind is null or p_kind not in ('company','counselor') or p_request is null then
    raise exception 'Invalid operation' using errcode='22023';
  end if;
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'Forbidden' using errcode='42501'; end if;
  select * into participant from public.participants where id=p_participant and organization_id=p_org for update;
  if not found then raise exception 'Forbidden' using errcode='42501'; end if;

  select * into receipt from public.participant_assignment_events where request_id=p_request;
  if found then
    if receipt.organization_id=p_org and receipt.actor_id=p_actor and receipt.participant_id=p_participant
      and receipt.kind=p_kind
      and (case when p_kind='company' then receipt.before_company_id else receipt.before_counselor_id end) is not distinct from p_expected
      and (case when p_kind='company' then receipt.after_company_id else receipt.after_counselor_id end) is not distinct from p_target then
      return jsonb_build_object('requestId',p_request);
    end if;
    raise exception 'Request conflict' using errcode='40001';
  end if;

  if p_kind='company' then
    if participant.company_id is distinct from p_expected then raise exception 'Stale company' using errcode='40001'; end if;
    if participant.project_id is not null and participant.company_id is distinct from p_target then
      raise exception 'Use project classification to change the company' using errcode='22023';
    end if;
    if p_target is not null then
      perform 1 from public.client_companies where id=p_target and organization_id=p_org and status='active' for share;
      if not found then raise exception 'Company unavailable' using errcode='22023'; end if;
    end if;
    update public.participants set company_id=p_target where id=p_participant and company_id is distinct from p_target;
  else
    if participant.counselor_user_id is distinct from p_expected then raise exception 'Stale counselor' using errcode='40001'; end if;
    if p_target is not null then
      perform 1 from public.user_profiles profile join auth.users account on account.id=profile.user_id
        where profile.user_id=p_target and profile.organization_id=p_org and profile.role='counselor'
          and account.deleted_at is null and (account.banned_until is null or account.banned_until<=clock_timestamp())
        for share of profile,account;
      if not found then raise exception 'Counselor unavailable' using errcode='22023'; end if;
    end if;
    update public.participants set counselor_user_id=p_target where id=p_participant and counselor_user_id is distinct from p_target;
  end if;
  insert into public.participant_assignment_events (
    request_id, organization_id, participant_id, actor_id, kind,
    before_company_id, after_company_id, before_counselor_id, after_counselor_id,
    before_project_id, after_project_id, created_at
  ) values (
    p_request,p_org,p_participant,p_actor,p_kind,participant.company_id,
    case when p_kind='company' then p_target else participant.company_id end,
    participant.counselor_user_id,case when p_kind='counselor' then p_target else participant.counselor_user_id end,
    participant.project_id,participant.project_id,clock_timestamp()
  );
  return jsonb_build_object('requestId',p_request);
end;
$assignment$;

-- Only a trusted server may construct p_actor and p_org from authenticated identity.
create function public.secondcareer_classify_participant_v1(
  p_actor uuid, p_org uuid, p_participant uuid, p_company uuid,
  p_project uuid, p_expected_company uuid, p_expected_project uuid, p_request uuid
) returns jsonb language plpgsql security definer set search_path = '' as $classification$
declare
  participant public.participants%rowtype;
  receipt public.participant_assignment_events%rowtype;
begin
  if p_request is null or p_actor is null or p_org is null or p_participant is null
     or (p_project is not null and p_company is null) then
    raise exception 'Invalid classification request' using errcode = '22023';
  end if;

  perform 1 from public.user_profiles
  where user_id = p_actor and organization_id = p_org and role = 'admin' for share;
  if not found then raise exception 'Forbidden' using errcode = '42501'; end if;

  select * into participant from public.participants
  where id = p_participant and organization_id = p_org for update;
  if not found then raise exception 'Forbidden' using errcode = '42501'; end if;

  select * into receipt from public.participant_assignment_events where request_id = p_request;
  if found then
    if receipt.organization_id = p_org and receipt.actor_id = p_actor
       and receipt.participant_id = p_participant and receipt.kind = 'classification'
       and receipt.before_company_id is not distinct from p_expected_company
       and receipt.before_project_id is not distinct from p_expected_project
       and receipt.after_company_id is not distinct from p_company
       and receipt.after_project_id is not distinct from p_project then
      return pg_catalog.jsonb_build_object('requestId', p_request);
    end if;
    raise exception 'Request conflict' using errcode = '40001';
  end if;

  if participant.company_id is distinct from p_expected_company
     or participant.project_id is distinct from p_expected_project then
    raise exception 'Stale classification' using errcode = '40001';
  end if;

  if p_company is not null then
    perform 1 from public.client_companies
    where id = p_company and organization_id = p_org and status = 'active' for share;
    if not found then raise exception 'Company unavailable' using errcode = '22023'; end if;
  end if;

  if p_project is not null then
    perform 1 from public.client_projects
    where id = p_project and organization_id = p_org and company_id = p_company
      and status = 'active' for share;
    if not found then raise exception 'Project unavailable' using errcode = '22023'; end if;
  end if;

  update public.participants
  set company_id = p_company, project_id = p_project
  where id = p_participant and organization_id = p_org
    and (company_id is distinct from p_company or project_id is distinct from p_project);

  -- A concurrent use of the same request ID on a different row raises 23505.
  -- That error rolls back the update together with the receipt insert.
  insert into public.participant_assignment_events (
    request_id, organization_id, participant_id, actor_id, kind,
    before_company_id, after_company_id, before_counselor_id, after_counselor_id,
    before_project_id, after_project_id, created_at
  ) values (
    p_request, p_org, p_participant, p_actor, 'classification',
    participant.company_id, p_company, participant.counselor_user_id, participant.counselor_user_id,
    participant.project_id, p_project, pg_catalog.clock_timestamp()
  );
  return pg_catalog.jsonb_build_object('requestId', p_request);
end;
$classification$;

revoke all on function public.secondcareer_classify_participant_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.secondcareer_classify_participant_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)
  to service_role;

do $verify_grants$
declare
  classification oid := 'public.secondcareer_classify_participant_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure;
begin
  if has_function_privilege('anon', classification, 'EXECUTE')
     or has_function_privilege('authenticated', classification, 'EXECUTE')
     or not has_function_privilege('service_role', classification, 'EXECUTE')
     or exists (
       select 1 from pg_proc as p
       cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
       where p.oid = classification and acl.grantee not in (p.proowner, 'service_role'::regrole)
     ) then
    raise exception 'A02_SCHEMA_REVIEW_REQUIRED: unexpected classification RPC privileges';
  end if;
end;
$verify_grants$;

commit;
