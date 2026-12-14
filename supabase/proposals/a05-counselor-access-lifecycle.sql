-- A-05 is pending review. Preserve the previous definitions and ACLs before applying.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

do $check$
declare t text;
begin
  if to_regnamespace('secondcareer_counselor_private') is not null
     or to_regclass('public.counselor_access_events') is not null
     or exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='public' and p.proname in (
         'secondcareer_counselor_session_v1','secondcareer_change_counselor_status_v1','secondcareer_counselor_operation_v1'
       )) then raise exception 'A05_SCHEMA_REVIEW_REQUIRED: object already exists'; end if;
  foreach t in array array['participants','assessments','assessment_history','user_profiles',
    'server_login_lookup','organizations','participant_registration_requests','post_approvals']
  loop
    if not exists(select 1 from pg_class where oid=to_regclass('public.'||t) and relrowsecurity) then
      raise exception 'A05_SCHEMA_REVIEW_REQUIRED: review existing RLS on %',t;
    end if;
  end loop;
  if not exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls))
     or (select count(*) from pg_attribute where attrelid=to_regclass('auth.sessions') and not attisdropped
         and ((attname in ('id','user_id') and atttypid='uuid'::regtype)
           or (attname in ('created_at','not_after') and atttypid='timestamptz'::regtype)))<>4
     or (select count(*) from pg_attribute where attrelid=to_regclass('auth.users') and not attisdropped
         and attname in ('id','deleted_at','banned_until') and atttypid in ('uuid'::regtype,'timestamptz'::regtype))<>3 then
    raise exception 'A05_SCHEMA_REVIEW_REQUIRED: review function ownership and Auth session/user schema';
  end if;
end;
$check$;

alter table public.user_profiles
  add column counselor_status text not null default 'active'
    check (counselor_status in ('active','suspended','deleted')),
  add column counselor_status_updated_at timestamptz not null default now(),
  add column counselor_sessions_revoked_at timestamptz;

do $check_profile_acl$
declare r name; c text;
begin
  foreach r in array array['public','anon','authenticated']::name[] loop
    foreach c in array array['counselor_status','counselor_status_updated_at','counselor_sessions_revoked_at'] loop
      if has_column_privilege(r,'public.user_profiles',c,'INSERT,UPDATE') then
        raise exception 'A05_SCHEMA_REVIEW_REQUIRED: client can write counselor lifecycle columns';
      end if;
    end loop;
  end loop;
end;
$check_profile_acl$;

create table public.counselor_access_events (
  request_id uuid primary key,
  organization_id uuid not null,
  counselor_id uuid not null,
  actor_id uuid not null,
  before_status text not null check (before_status in ('active','suspended','deleted')),
  after_status text not null check (after_status in ('active','suspended','deleted')),
  before_updated_at timestamptz not null,
  changed_at timestamptz not null
);
create index counselor_access_events_history_idx on public.counselor_access_events
  (organization_id,counselor_id,changed_at desc,request_id desc);
alter table public.counselor_access_events enable row level security;
revoke all on table public.counselor_access_events from public,anon,authenticated,service_role;
grant select on table public.counselor_access_events to service_role;

create schema secondcareer_counselor_private;
revoke all on schema secondcareer_counselor_private from public,anon,authenticated,service_role;
grant usage on schema secondcareer_counselor_private to authenticated,service_role;

-- Only Auth's stored session creation time is compared to the revocation boundary.
create function secondcareer_counselor_private.session_valid(p_user uuid,p_session uuid,p_revoked_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $body$
  -- Session must exist, be unexpired (not_after) and postdate the revocation boundary,
  -- and the Auth account must be neither deleted nor banned.
  select exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=p_session and s.user_id=p_user
      and s.created_at is not null and (p_revoked_at is null or s.created_at>p_revoked_at)
      and (s.not_after is null or s.not_after>pg_catalog.clock_timestamp())
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=pg_catalog.clock_timestamp()));
$body$;

create function public.secondcareer_counselor_session_v1(p_user uuid,p_session uuid)
returns boolean language sql stable security definer set search_path='' as $body$
  select exists(select 1 from public.user_profiles p where p.user_id=p_user and p.role='counselor'
    and p.counselor_status='active'
    and secondcareer_counselor_private.session_valid(p_user,p_session,p.counselor_sessions_revoked_at));
$body$;

create function secondcareer_counselor_private.direct_access_allowed()
returns boolean language sql stable security definer set search_path='' as $body$
  select not exists(
    select 1 from public.user_profiles p where p.user_id=(select auth.uid()) and p.role='counselor'
      and (p.counselor_status<>'active' or not secondcareer_counselor_private.session_valid(
        p.user_id,
        case when auth.jwt()->>'session_id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
          then (auth.jwt()->>'session_id')::uuid else null end,
        p.counselor_sessions_revoked_at))
  );
$body$;

do $policies$
declare t text;
begin
  foreach t in array array['participants','assessments','assessment_history','user_profiles',
    'server_login_lookup','organizations','participant_registration_requests','post_approvals']
  loop
    execute format('create policy counselor_access_gate on public.%I as restrictive for all to authenticated using ((select secondcareer_counselor_private.direct_access_allowed())) with check ((select secondcareer_counselor_private.direct_access_allowed()))',t);
  end loop;
end;
$policies$;

create function public.secondcareer_change_counselor_status_v1(
  p_actor uuid,p_org uuid,p_counselor uuid,p_status text,p_expected timestamptz,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  target public.user_profiles%rowtype;
  prior public.counselor_access_events%rowtype;
  changed timestamptz;
begin
  if p_actor is null or p_org is null or p_counselor is null or p_request is null or p_expected is null
     or p_status is null or p_status not in ('active','suspended','deleted') then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into target from public.user_profiles where user_id=p_counselor and organization_id=p_org and role='counselor' for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;

  select * into prior from public.counselor_access_events where request_id=p_request;
  if found then
    if prior.organization_id=p_org and prior.actor_id=p_actor and prior.counselor_id=p_counselor
       and prior.after_status=p_status and prior.before_updated_at=p_expected then
      return pg_catalog.jsonb_build_object('requestId',p_request,'counselorId',p_counselor,'status',prior.after_status,'updatedAt',prior.changed_at);
    end if;
    raise exception 'REQUEST_CONFLICT' using errcode='40001';
  end if;

  if target.counselor_status_updated_at is distinct from p_expected then
    raise exception 'STATUS_CONFLICT' using errcode='40001';
  end if;
  if target.counselor_status='deleted' or target.counselor_status=p_status then
    raise exception 'STATUS_TRANSITION_DENIED' using errcode='22023';
  end if;

  changed:=greatest(pg_catalog.clock_timestamp(),target.counselor_status_updated_at+interval '1 microsecond');
  update public.user_profiles set counselor_status=p_status,counselor_status_updated_at=changed,
    counselor_sessions_revoked_at=changed where user_id=p_counselor;
  insert into public.counselor_access_events
    (request_id,organization_id,counselor_id,actor_id,before_status,after_status,before_updated_at,changed_at)
  values(p_request,p_org,p_counselor,p_actor,target.counselor_status,p_status,p_expected,changed);
  return pg_catalog.jsonb_build_object('requestId',p_request,'counselorId',p_counselor,'status',p_status,'updatedAt',changed);
end;
$body$;

-- Hold a share lock on the profile through the existing business RPC transaction.
-- Without a session context, old service callers can only operate before any revocation.
create function secondcareer_counselor_private.check_write_actor(p_actor uuid)
returns void language plpgsql security definer set search_path='' as $body$
declare
  p public.user_profiles%rowtype;
  sid text:=pg_catalog.current_setting('secondcareer.counselor_session',true);
begin
  select * into p from public.user_profiles where user_id=p_actor and role='counselor' for share;
  if not found then return; end if;
  if p.counselor_status<>'active' or
     (case when sid ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       then not secondcareer_counselor_private.session_valid(p_actor,sid::uuid,p.counselor_sessions_revoked_at)
       else p.counselor_sessions_revoked_at is not null end) then
    raise exception 'COUNSELOR_ACCESS_REVOKED' using errcode='42501';
  end if;
end;
$body$;

-- Keep original signatures, grants, ownership and all original business logic.
-- Review the deployed bodies against the approved hashes before applying.
do $guard$
declare
  routine regprocedure;
  body text;
  definition text;
  patched text;
  expected_args text[];
  expected_md5 text;
  signature text;
begin
  foreach signature in array array[
    'public.secondcareer_write_v1(uuid,uuid,text,jsonb,jsonb,timestamptz)',
    'public.secondcareer_post_approve_v1(uuid,uuid)',
    'public.secondcareer_assign_participant_v1(uuid,uuid,uuid,text,uuid,uuid,uuid)'
  ] loop
    routine:=to_regprocedure(signature);
    expected_args:=case
      when signature like 'public.secondcareer_write_v1%' then array['actor','target','operation','payload','calculated','expected_updated_at']
      when signature like 'public.secondcareer_post_approve_v1%' then array['actor','target']
      else array['p_actor','p_org','p_participant','p_kind','p_target','p_expected','p_request'] end;
    expected_md5:=case
      when signature like 'public.secondcareer_write_v1%' then '1726f1aeecfac131a637ccc4c72a8df6'
      when signature like 'public.secondcareer_post_approve_v1%' then 'a2a9e6db8b8cdf988310bcf4a4e73704'
      else '559fb1e739eee7397a11b9ccc21f1a1e' end;
    select p.prosrc,pg_get_functiondef(p.oid) into body,definition
    from pg_proc p join pg_language l on l.oid=p.prolang
    where p.oid=routine and l.lanname='plpgsql' and p.prokind='f' and not p.proretset
      and p.proargnames=expected_args and p.prorettype='jsonb'::regtype
      and p.prosecdef=(signature like 'public.secondcareer_assign_participant_v1%')
      and cardinality(p.proconfig)=1 and replace(p.proconfig[1],'"','')='search_path=';
    if not found or has_function_privilege('public',routine,'EXECUTE')
       or has_function_privilege('anon',routine,'EXECUTE')
       or has_function_privilege('authenticated',routine,'EXECUTE')
       or not has_function_privilege('service_role',routine,'EXECUTE') then
      raise exception 'A05_SCHEMA_REVIEW_REQUIRED: unexpected RPC contract: %',signature;
    end if;
    -- The deployed body must be exactly the reviewed one before any patching.
    if pg_catalog.md5(body)<>expected_md5 then
      raise exception 'A05_SCHEMA_REVIEW_REQUIRED: deployed body differs from reviewed md5 for %',signature;
    end if;
    if signature like 'public.secondcareer_assign_participant_v1%' then
      if (length(body)-length(replace(body,'and profile.role=''counselor''','')))/length('and profile.role=''counselor''')<>1 then
        raise exception 'A05_SCHEMA_REVIEW_REQUIRED: expected A-02 counselor gate';
      end if;
      patched:=replace(body,'and profile.role=''counselor''','and profile.role=''counselor'' and profile.counselor_status=''active''');
    else
      patched:=regexp_replace(body,E'(?in)^([ \\t]*begin)[ \\t]*\\r?$',E'\\1\n  perform secondcareer_counselor_private.check_write_actor(actor);');
    end if;
    if patched=body or position(body in definition)=0 then raise exception 'A05_SCHEMA_REVIEW_REQUIRED: missing guard anchor'; end if;
    execute replace(definition,body,patched);
  end loop;
end;
$guard$;

create function public.secondcareer_counselor_operation_v1(
  p_actor uuid,p_session uuid,p_target uuid,p_operation text,
  p_payload jsonb,p_calculated jsonb,p_expected timestamptz
) returns jsonb language plpgsql security invoker set search_path='' as $body$
begin
  if p_session is null or not public.secondcareer_counselor_session_v1(p_actor,p_session) then
    raise exception 'COUNSELOR_ACCESS_REVOKED' using errcode='42501';
  end if;
  perform pg_catalog.set_config('secondcareer.counselor_session',p_session::text,true);
  if p_operation='post-approve' then return public.secondcareer_post_approve_v1(p_actor,p_target); end if;
  if p_operation='edit' then return public.secondcareer_write_v1(p_actor,p_target,p_operation,p_payload,p_calculated,p_expected); end if;
  raise exception 'INVALID_REQUEST' using errcode='22023';
end;
$body$;

revoke all on function secondcareer_counselor_private.session_valid(uuid,uuid,timestamptz),
 secondcareer_counselor_private.direct_access_allowed(),secondcareer_counselor_private.check_write_actor(uuid),
 public.secondcareer_counselor_session_v1(uuid,uuid),
 public.secondcareer_change_counselor_status_v1(uuid,uuid,uuid,text,timestamptz,uuid),
 public.secondcareer_counselor_operation_v1(uuid,uuid,uuid,text,jsonb,jsonb,timestamptz)
 from public,anon,authenticated,service_role;
grant execute on function secondcareer_counselor_private.direct_access_allowed() to authenticated;
grant execute on function secondcareer_counselor_private.check_write_actor(uuid),
 public.secondcareer_counselor_session_v1(uuid,uuid),
 public.secondcareer_change_counselor_status_v1(uuid,uuid,uuid,text,timestamptz,uuid),
 public.secondcareer_counselor_operation_v1(uuid,uuid,uuid,text,jsonb,jsonb,timestamptz) to service_role;

commit;
