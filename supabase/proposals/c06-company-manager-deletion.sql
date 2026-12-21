-- 6-C6 / D6-09: company-manager account deletion (= permanent access revocation, requirements 10.4).
-- REVIEW ONLY / NOT APPLIED. Apply only after approval, after company-manager-accounts.sql (STEP 14-C) is applied,
-- in an approved environment first. Rollback: c06-company-manager-deletion.rollback.sql.
-- Nothing is deleted: accounts, Auth users, login mappings, company access rows, registration requests stay.
-- Adds: 'deleted' status value, an append-only event table, guards that stop a deleted account from ever being
-- reactivated or granted access again, and one service-role RPC that performs the deletion.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

do $check$
declare def text;
begin
  if to_regclass('public.company_manager_accounts') is null or to_regclass('public.company_manager_access') is null then
    raise exception 'C06_SCHEMA_REVIEW_REQUIRED: company manager tables are missing (apply STEP 14-C first)';
  end if;
  if to_regclass('public.company_manager_access_events') is not null
     or to_regprocedure('public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid)') is not null
     or to_regprocedure('public.secondcareer_company_manager_status_guard()') is not null
     or to_regprocedure('public.secondcareer_company_manager_access_guard()') is not null then
    raise exception 'C06_SCHEMA_REVIEW_REQUIRED: a C-06 object already exists';
  end if;
  select pg_get_constraintdef(c.oid) into def from pg_constraint c
   where c.conrelid='public.company_manager_accounts'::regclass and c.conname='company_manager_accounts_status_check';
  if def is distinct from $$CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text])))$$ then
    raise exception 'C06_SCHEMA_REVIEW_REQUIRED: reviewed status CHECK differs: %',def;
  end if;
  if not exists(select 1 from pg_roles where rolname=current_user and (rolsuper or rolbypassrls)) then
    raise exception 'C06_SCHEMA_REVIEW_REQUIRED: review function ownership';
  end if;
end;
$check$;

lock table public.company_manager_accounts, public.company_manager_access in share row exclusive mode;

alter table public.company_manager_accounts drop constraint company_manager_accounts_status_check;
alter table public.company_manager_accounts add constraint company_manager_accounts_status_check
  check (status in ('active','suspended','deleted'));

-- Append-only history (no update/delete grant). No name, e-mail, phone, password or token.
create table public.company_manager_access_events (
  request_id uuid primary key,
  organization_id uuid not null,
  manager_user_id uuid not null,
  actor_id uuid not null,
  before_status text not null check (before_status in ('active','suspended')),
  after_status text not null check (after_status='deleted'),
  changed_at timestamptz not null,
  foreign key (organization_id,manager_user_id) references public.company_manager_accounts(organization_id,user_id) on delete restrict
);
create index company_manager_access_events_history_idx on public.company_manager_access_events
  (organization_id,manager_user_id,changed_at desc,request_id desc);
alter table public.company_manager_access_events enable row level security;
revoke all on table public.company_manager_access_events from public,anon,authenticated,service_role;
grant select on table public.company_manager_access_events to service_role;

-- Guard 1: a deleted account keeps status 'deleted' (no reactivation through the existing status PATCH).
create function public.secondcareer_company_manager_status_guard() returns trigger
language plpgsql security invoker set search_path='' as $body$
begin
  if old.status='deleted' and new.status is distinct from 'deleted' then
    raise exception 'MANAGER_DELETED' using errcode='22023';
  end if;
  return new;
end;
$body$;
create trigger company_manager_accounts_status_guard before update of status on public.company_manager_accounts
  for each row execute function public.secondcareer_company_manager_status_guard();

-- Guard 2: no new company access for a deleted account. FOR SHARE serializes with the deletion's FOR UPDATE.
create function public.secondcareer_company_manager_access_guard() returns trigger
language plpgsql security invoker set search_path='' as $body$
begin
  perform 1 from public.company_manager_accounts
    where organization_id=new.organization_id and user_id=new.manager_user_id and status<>'deleted' for share;
  if not found then raise exception 'MANAGER_DELETED' using errcode='22023'; end if;
  return new;
end;
$body$;
create trigger company_manager_access_insert_guard before insert on public.company_manager_access
  for each row execute function public.secondcareer_company_manager_access_guard();

-- Deletion. Same order of checks as the counselor status RPC (A-05): arguments, actor, locked target, request replay,
-- transition, expected state. A null argument (the Edge availability probe) is refused before any read.
create function public.secondcareer_delete_company_manager_v1(
  p_actor uuid,p_org uuid,p_manager uuid,p_expected_status text,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  target public.company_manager_accounts%rowtype;
  prior public.company_manager_access_events%rowtype;
  changed timestamptz;
begin
  if p_actor is null or p_org is null or p_manager is null or p_request is null
     or p_expected_status is null or p_expected_status not in ('active','suspended') then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into target from public.company_manager_accounts where organization_id=p_org and user_id=p_manager for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;

  select * into prior from public.company_manager_access_events where request_id=p_request;
  if found then
    if prior.organization_id=p_org and prior.actor_id=p_actor and prior.manager_user_id=p_manager
       and prior.before_status=p_expected_status then
      return pg_catalog.jsonb_build_object('requestId',p_request,'managerId',p_manager,'status','deleted','changedAt',prior.changed_at);
    end if;
    raise exception 'REQUEST_CONFLICT' using errcode='40001';
  end if;
  if target.status='deleted' then raise exception 'STATUS_TRANSITION_DENIED' using errcode='22023'; end if;
  if target.status<>p_expected_status then raise exception 'STATUS_CONFLICT' using errcode='40001'; end if;

  changed:=pg_catalog.clock_timestamp();
  update public.company_manager_accounts set status='deleted' where organization_id=p_org and user_id=p_manager;
  insert into public.company_manager_access_events
    (request_id,organization_id,manager_user_id,actor_id,before_status,after_status,changed_at)
  values(p_request,p_org,p_manager,p_actor,target.status,'deleted',changed);
  return pg_catalog.jsonb_build_object('requestId',p_request,'managerId',p_manager,'status','deleted','changedAt',changed);
end;
$body$;

revoke all on function public.secondcareer_company_manager_status_guard(),public.secondcareer_company_manager_access_guard(),
  public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid) to service_role;

commit;
