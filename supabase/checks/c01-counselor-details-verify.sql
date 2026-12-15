-- 6-C2-1 적용 후 검증 (supabase/proposals/c01-counselor-details.sql 적용 뒤, 같은 환경에서)
-- 1~4번은 읽기 전용 카탈로그 점검, 5번은 롤백되는 부정 시험(트랜잭션 끝에 ROLLBACK, 행이 남지 않음).
-- 5번은 합성 값만 쓰며 기존 행을 수정하지 않는다. 실제 계정 생성·Auth 호출은 하지 않는다.
-- 정상 경로(완료 RPC의 한 트랜잭션 처리·멱등성·동시 호출)는 Auth 사용자가 필요하므로 6-C2-2에서 격리 환경에 Edge와 함께 시험한다.
begin;

-- 1. 구조: counselor_details 열·제약·FK·트리거 / 요청 표 새 열·제약
select a.attname, format_type(a.atttypid,a.atttypmod), a.attnotnull from pg_attribute a
 where a.attrelid='public.counselor_details'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum;
select conname, contype, pg_get_constraintdef(oid) from pg_constraint where conrelid='public.counselor_details'::regclass order by conname;
select tgname from pg_trigger where tgrelid='public.counselor_details'::regclass and not tgisinternal;
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conrelid='public.counselor_registration_requests'::regclass and conname='counselor_registration_requests_contact_state_check';
select attname from pg_attribute where attrelid='public.counselor_registration_requests'::regclass and attname in ('contact_phone','contact_email','contact_provided') and not attisdropped order by 1;

-- 2. 권한·RLS — 기대: counselor_details RLS true; anon/authenticated 모든 권한 false; service_role select/insert true, delete false.
select relrowsecurity from pg_class where oid='public.counselor_details'::regclass;
select r.rolname,
       has_table_privilege(r.rolname,'public.counselor_details','SELECT') sel, has_table_privilege(r.rolname,'public.counselor_details','INSERT') ins,
       has_table_privilege(r.rolname,'public.counselor_details','UPDATE') upd_table, has_table_privilege(r.rolname,'public.counselor_details','DELETE') del,
       has_column_privilege(r.rolname,'public.counselor_details','phone','UPDATE') upd_phone,
       has_column_privilege(r.rolname,'public.counselor_details','user_id','UPDATE') upd_user_id,
       has_column_privilege(r.rolname,'public.counselor_details','organization_id','UPDATE') upd_org
  from pg_roles r where r.rolname in ('anon','authenticated','service_role');
-- 기대: service_role의 upd_table=false(열 단위만), upd_phone=true, upd_user_id=false, upd_org=false
select r.rolname, has_column_privilege(r.rolname,'public.counselor_registration_requests','contact_phone','SELECT') p_sel,
       has_column_privilege(r.rolname,'public.counselor_registration_requests','contact_email','SELECT') e_sel
  from pg_roles r where r.rolname in ('anon','authenticated','service_role');   -- 기대: anon·authenticated false

-- 3. 함수 — v2 존재·INVOKER·빈 search_path·권한, 기존 RPC 본문 해시가 preflight 기록과 같은지
select p.oid::regprocedure as fn, p.prosecdef, p.proconfig, md5(pg_get_functiondef(p.oid)) as def_md5,
       has_function_privilege('anon',p.oid,'EXECUTE') anon_x, has_function_privilege('authenticated',p.oid,'EXECUTE') auth_x,
       has_function_privilege('service_role',p.oid,'EXECUTE') svc_x
  from pg_proc p where p.oid in (
    to_regprocedure('public.secondcareer_complete_counselor_registration(uuid,uuid,text)'),
    to_regprocedure('public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)'),
    to_regprocedure('public.secondcareer_counselor_details_guard()'));

-- 4. 기존 데이터 무변경: 행 개수(식별 정보 없음). preflight 8번과 같아야 한다.
select status, count(*), count(*) filter (where contact_provided) as with_contact from public.counselor_registration_requests group by status;
select count(*) as details_rows from public.counselor_details;   -- 기대: 0 (Edge 배포 전)

-- 5. 부정 시험(모두 예외가 나야 통과, 마지막에 ROLLBACK)
do $neg$
declare
  admin_id uuid; org_id uuid; counselor_id uuid; ok boolean;
begin
  select user_id,organization_id into admin_id,org_id from public.user_profiles where role='admin' limit 1;
  if admin_id is null then raise notice 'SKIP: no admin profile to build negative tests'; return; end if;

  -- 5-1 counselor가 아닌 계정(admin)에 상세 연결 금지(복합 FK)
  ok:=false;
  begin insert into public.counselor_details(user_id,organization_id,phone) values(admin_id,org_id,'01012345678');
  exception when foreign_key_violation then ok:=true; end;
  if not ok then raise exception 'NEG_FAIL: counselor_details accepted a non-counselor profile'; end if;

  -- 5-2 형식 위반 거부(합성 값)
  ok:=false; begin insert into public.counselor_details(user_id,organization_id,phone) values(gen_random_uuid(),org_id,'12-ab'); exception when check_violation then ok:=true; when foreign_key_violation then ok:=true; end;
  if not ok then raise exception 'NEG_FAIL: bad phone accepted'; end if;
  ok:=false; begin insert into public.counselor_details(user_id,organization_id,contact_email) values(gen_random_uuid(),org_id,'Not An Email'); exception when check_violation then ok:=true; when foreign_key_violation then ok:=true; end;
  if not ok then raise exception 'NEG_FAIL: bad email accepted'; end if;

  -- 5-3 완료 행에 개인정보 잔존 금지, 미완료 행은 provided 플래그와 일치해야 함(합성 요청, 롤백됨)
  ok:=false;
  begin insert into public.counselor_registration_requests(id,actor_user_id,organization_id,login_id,display_name,status,auth_user_id,contact_phone,contact_provided)
        values(gen_random_uuid(),admin_id,org_id,'zz-verify-neg-1','검증','complete',admin_id,'01012345678',true);
  exception when check_violation then ok:=true; end;
  if not ok then raise exception 'NEG_FAIL: complete request kept personal data'; end if;
  ok:=false;
  begin insert into public.counselor_registration_requests(id,actor_user_id,organization_id,login_id,display_name,contact_phone,contact_provided)
        values(gen_random_uuid(),admin_id,org_id,'zz-verify-neg-2','검증','01012345678',false);
  exception when check_violation then ok:=true; end;
  if not ok then raise exception 'NEG_FAIL: pending request flag mismatch accepted'; end if;

  -- 5-4 anon·authenticated 직접 접근 거부
  ok:=false; begin set local role anon; perform 1 from public.counselor_details limit 1; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: anon can read counselor_details'; end if;
  ok:=false; begin set local role authenticated; perform 1 from public.counselor_details limit 1; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: authenticated can read counselor_details'; end if;
  ok:=false; begin set local role service_role; delete from public.counselor_details; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: service_role can delete counselor_details'; end if;
  ok:=false; begin set local role anon; perform public.secondcareer_complete_counselor_registration_v2(gen_random_uuid(),gen_random_uuid(),'x'); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: anon can execute v2'; end if;
  raise notice 'NEGATIVE TESTS PASSED';
end
$neg$;
rollback;
