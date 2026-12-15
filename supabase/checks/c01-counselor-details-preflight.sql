-- 6-C2-1 적용 전 읽기 전용 점검 (supabase/proposals/c01-counselor-details.sql 적용 전)
-- 성격: 시스템 카탈로그와 행 개수만 조회한다. 개인정보·응답 행은 읽지 않는다(login_id·이름·연락처 열을 SELECT하지 않는다).
-- 실행: 사람이 Supabase SQL Editor·psql에서 직접 실행. 읽기 전용 트랜잭션이며 ROLLBACK으로 끝난다.
-- 결과 취급: 정책·함수 정의 정보가 있으므로 공개 저장소·채팅에 붙이지 않는다. 기대값과 다르면 적용하지 않는다.
begin transaction read only;

-- 0. 접속 대상 확인(프로젝트가 의도한 환경인지 사람이 대조)
select current_database() db, current_user login_role, current_setting('transaction_read_only') read_only;

-- 1. 새 이름 충돌 없음 — 기대값: 모두 0
select (to_regclass('public.counselor_details') is not null)::int as counselor_details_exists,
       (to_regprocedure('public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)') is not null)::int as v2_rpc_exists,
       (to_regprocedure('public.secondcareer_counselor_details_guard()') is not null)::int as guard_fn_exists;

-- 2. 기존 요청 표 열·제약 — 기대: id, actor_user_id, organization_id, login_id, display_name, status, auth_user_id, created_at 존재,
--    contact_* 열 없음. 제약 정의(login_id UNIQUE, status CHECK, pending/complete 일관성 CHECK)를 사람이 확인한다.
select a.attnum, a.attname, format_type(a.atttypid,a.atttypmod) as type, a.attnotnull
  from pg_attribute a where a.attrelid='public.counselor_registration_requests'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum;
select conname, contype, pg_get_constraintdef(oid) as definition
  from pg_constraint where conrelid='public.counselor_registration_requests'::regclass order by conname;
select tgname, pg_get_triggerdef(oid) from pg_trigger where tgrelid='public.counselor_registration_requests'::regclass and not tgisinternal;

-- 3. 요청 표 권한·RLS — 기대: relrowsecurity=true, anon/authenticated/public 권한 없음, service_role은 select/insert/update(삭제 없음)
select relrowsecurity, relforcerowsecurity from pg_class where oid='public.counselor_registration_requests'::regclass;
select r.rolname,
       has_table_privilege(r.rolname,'public.counselor_registration_requests','SELECT') sel,
       has_table_privilege(r.rolname,'public.counselor_registration_requests','INSERT') ins,
       has_table_privilege(r.rolname,'public.counselor_registration_requests','UPDATE') upd,
       has_table_privilege(r.rolname,'public.counselor_registration_requests','DELETE') del
  from pg_roles r where r.rolname in ('anon','authenticated','service_role');

-- 4. user_profiles — 복합 유일 제약(organization_id,user_id,role) 존재 여부. 없으면 적용 SQL이 같은 이름으로 추가한다(데이터 변경 없음).
select conname, contype, pg_get_constraintdef(oid) from pg_constraint
 where conrelid='public.user_profiles'::regclass and contype in ('p','u','f','c') order by conname;
select a.attname, format_type(a.atttypid,a.atttypmod) from pg_attribute a
 where a.attrelid='public.user_profiles'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum;
select relrowsecurity from pg_class where oid='public.user_profiles'::regclass;

-- 5. server_login_lookup — 열·제약(login_id·internal_email 유일, user_id 연결). 행은 읽지 않는다.
select a.attname, format_type(a.atttypid,a.atttypmod), a.attnotnull from pg_attribute a
 where a.attrelid='public.server_login_lookup'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum;
select conname, contype, pg_get_constraintdef(oid) from pg_constraint where conrelid='public.server_login_lookup'::regclass order by conname;

-- 6. 기존 완료 RPC — 설치 여부, 보안 모드(INVOKER), search_path, 소유자, 권한, 본문 해시(원문은 출력하지 않음).
--    해시를 기록해 두었다가 적용 후 verify의 값과 같은지(= 기존 RPC 무변경) 대조한다.
select p.oid::regprocedure as fn, p.prosecdef as security_definer, p.proconfig, pg_get_userbyid(p.proowner) as owner,
       md5(pg_get_functiondef(p.oid)) as def_md5,
       has_function_privilege('anon',p.oid,'EXECUTE') anon_x, has_function_privilege('authenticated',p.oid,'EXECUTE') auth_x,
       has_function_privilege('service_role',p.oid,'EXECUTE') svc_x
  from pg_proc p where p.oid in (
    to_regprocedure('public.secondcareer_complete_counselor_registration(uuid,uuid,text)'),
    to_regprocedure('secondcareer_company_private.auth_matches(uuid,text,uuid,boolean)'));

-- 7. Realtime 게시에 없는지(새 표를 게시에 추가하지 않는다). 기대: 0행
select pubname from pg_publication where puballtables;
select p.pubname, c.relname from pg_publication_tables p join pg_class c on c.relname=p.tablename
 where p.schemaname='public' and p.tablename in ('counselor_registration_requests','user_profiles','server_login_lookup');

-- 8. 행 개수만(식별 정보 없음): 미완료(pending) 예약이 남아 있으면 적용 전에 사람이 원인을 확인한다.
select status, count(*) from public.counselor_registration_requests group by status;
select role, count(*) from public.user_profiles group by role;

-- 9. 기능 플래그(SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED)는 SQL로 확인할 수 없다. 사용자가 admin-counselors GET의
--    registrationAvailable로 확인하고, 적용 중에는 발급 중이 아님을 보장한다(적용 SQL은 짧은 잠금만 사용).
rollback;
