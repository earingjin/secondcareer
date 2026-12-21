-- 프로젝트 중심 관리: 프로젝트를 고객사 미지정 상태로 먼저 등록하고, 이후 고객사 한 곳에 한 번만 배정한다.
-- 신규 테이블 없음. 기존 프로젝트 ID·데이터·권한은 그대로다(기존 행은 모두 company_id가 채워져 있다).
-- 적용 전 확인: select count(*) from public.client_projects where company_id is null;  -- 0이어야 한다.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local search_path = pg_catalog;

do $preflight$
begin
  if to_regclass('public.client_projects') is null
     or to_regprocedure('public.prepare_client_project()') is null then
    raise exception 'PROJECT_FIRST_REVIEW_REQUIRED: client_projects or prepare_client_project() is missing';
  end if;
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.client_projects'::regclass and tgname = 'client_projects_prepare' and not tgisinternal
  ) then
    raise exception 'PROJECT_FIRST_REVIEW_REQUIRED: trigger client_projects_prepare is missing';
  end if;
end;
$preflight$;

-- 1) 고객사 미지정 허용. 복합 FK(organization_id, company_id)는 NULL이면 검사하지 않으므로 그대로 둔다.
--    participants·public_intake_links의 (organization_id, company_id, project_id) FK는 company_id가 NULL인
--    프로젝트와 일치할 수 없어, 미배정 프로젝트는 참여자·진단 링크에 연결되지 않는다.
alter table public.client_projects alter column company_id drop not null;

-- 2) 최초 고객사 배정만 허용: NULL -> 값은 한 번 가능, 이미 배정된 값의 변경·해제는 거부한다.
create or replace function public.prepare_client_project() returns trigger
language plpgsql security invoker set search_path = '' as $body$
begin
  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.organization_id is distinct from old.organization_id
       or new.created_at is distinct from old.created_at then
      raise exception 'IMMUTABLE_CLIENT_PROJECT_SCOPE';
    end if;
    if new.company_id is distinct from old.company_id and old.company_id is not null then
      raise exception 'IMMUTABLE_CLIENT_PROJECT_SCOPE';
    end if;
  end if;
  new.updated_at := pg_catalog.clock_timestamp();
  return new;
end;
$body$;
revoke all on function public.prepare_client_project() from public, anon, authenticated, service_role;

-- 3) 서버(service_role)가 최초 배정 시에만 company_id를 쓸 수 있게 한다(트리거가 재배정을 막는다).
grant update (company_id) on table public.client_projects to service_role;

commit;

-- 되돌리기(미배정 프로젝트가 없을 때만 가능):
--   alter table public.client_projects alter column company_id set not null;
--   revoke update (company_id) on table public.client_projects from service_role;
--   (함수는 supabase/proposals/a01-client-projects.sql의 원본으로 복원)
