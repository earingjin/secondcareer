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

-- 2. 권한·RLS — 권한은 하나씩 검사한다(has_*_privilege에 'SELECT,INSERT'처럼 묶으면 하나라도 있으면 true). 아래 세 조회는
--    모두 "기대와 다른 행"만 반환하므로 결과가 0행이어야 통과다.
select relrowsecurity as rls_on_expect_true from pg_class where oid='public.counselor_details'::regclass;
-- 2-1 counselor_details 표 권한 매트릭스. 기대: service_role의 SELECT·INSERT만 true, 나머지 전부 false
select r.rolname, p.priv, has_table_privilege(r.rolname,'public.counselor_details',p.priv) as actual
  from pg_roles r cross join (values('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
 where r.rolname in ('anon','authenticated','service_role')
   and has_table_privilege(r.rolname,'public.counselor_details',p.priv) is distinct from (r.rolname='service_role' and p.priv in ('SELECT','INSERT'));
-- 2-2 열 권한 매트릭스(개인정보 열 포함). 기대: service_role의 phone·contact_email UPDATE와 표 권한으로 얻는 SELECT·INSERT만 true
select r.rolname, c.col, p.priv, has_column_privilege(r.rolname,'public.counselor_details',c.col,p.priv) as actual
  from pg_roles r cross join (values('user_id'),('organization_id'),('role'),('phone'),('contact_email'),('source_request_id'),('created_at'),('updated_at')) c(col)
  cross join (values('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(priv)
 where r.rolname in ('anon','authenticated','service_role')
   and has_column_privilege(r.rolname,'public.counselor_details',c.col,p.priv) is distinct from
       (r.rolname='service_role' and (p.priv in ('SELECT','INSERT') or (p.priv='UPDATE' and c.col in ('phone','contact_email'))));
-- 2-3 요청 표의 새 개인정보 열: anon·authenticated는 어떤 권한도 없어야 한다(기대: 0행)
select r.rolname, c.col, p.priv from pg_roles r
  cross join (values('contact_phone'),('contact_email'),('contact_provided')) c(col)
  cross join (values('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(priv)
 where r.rolname in ('anon','authenticated') and has_column_privilege(r.rolname,'public.counselor_registration_requests',c.col,p.priv);
-- 2-4 PUBLIC 권한은 ACL로 확인한다(grantee=0). 표·열·함수 모두 기대: 0행
select 'table' as kind, c.oid::regclass::text as obj, a.privilege_type
  from pg_class c, aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 where c.oid in ('public.counselor_details'::regclass,'public.counselor_registration_requests'::regclass) and a.grantee=0
union all
select 'column', t.attrelid::regclass::text||'.'||t.attname, a.privilege_type
  from pg_attribute t, aclexplode(t.attacl) a
 where t.attrelid in ('public.counselor_details'::regclass,'public.counselor_registration_requests'::regclass) and t.attacl is not null and a.grantee=0
union all
select 'function', p.oid::regprocedure::text, a.privilege_type
  from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where p.oid in (to_regprocedure('public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)'),to_regprocedure('public.secondcareer_counselor_details_guard()'))
   and a.grantee=0 and a.privilege_type='EXECUTE';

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

-- 5. 부정 시험(모두 예외가 나야 통과, 마지막에 ROLLBACK). 형식 오류는 CHECK 제약 이름까지 확인하므로 외래키 오류로는 통과하지 않는다.
--    CHECK는 행 구성 시점에 FK(사후 트리거)보다 먼저 평가되며, 정상 형식의 값은 반대로 FK 위반(counselor_details_profile_fk)까지 도달해야 한다.
do $neg$
declare
  admin_id uuid; org_id uuid; ok boolean; got text; ctx text;
begin
  select user_id,organization_id into admin_id,org_id from public.user_profiles where role='admin' limit 1;
  if admin_id is null then raise exception 'NEG_FAIL: no admin profile to build negative tests (run in an environment with an admin account)'; end if;

  -- 5-1 CHECK: 연락처 형식 오류 -> counselor_details_phone_check 여야 한다
  ok:=false; got:=null;
  begin insert into public.counselor_details(user_id,organization_id,phone) values(gen_random_uuid(),org_id,'12-ab');
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_details_phone_check' then raise exception 'NEG_FAIL: bad phone not rejected by phone check (got %)',got; end if;
  -- 5-2 CHECK: 이메일 형식·대문자 -> counselor_details_contact_email_check
  ok:=false; got:=null;
  begin insert into public.counselor_details(user_id,organization_id,contact_email) values(gen_random_uuid(),org_id,'Not An Email');
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_details_contact_email_check' then raise exception 'NEG_FAIL: bad email not rejected by email check (got %)',got; end if;
  ok:=false; got:=null;
  begin insert into public.counselor_details(user_id,organization_id,contact_email) values(gen_random_uuid(),org_id,'USER@Example.com');
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_details_contact_email_check' then raise exception 'NEG_FAIL: uppercase email not rejected (got %)',got; end if;
  -- 5-3 FK: 형식이 올바른 값은 CHECK를 통과해 FK에서만 막혀야 한다(없는 계정, 그리고 counselor가 아닌 admin 계정)
  ok:=false; got:=null;
  begin insert into public.counselor_details(user_id,organization_id,phone,contact_email) values(gen_random_uuid(),org_id,'01012345678','valid@example.com');
  exception when foreign_key_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_details_profile_fk' then raise exception 'NEG_FAIL: valid values were not stopped by the profile FK (got %)',got; end if;
  ok:=false; got:=null;
  begin insert into public.counselor_details(user_id,organization_id,phone) values(admin_id,org_id,'01012345678');
  exception when foreign_key_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_details_profile_fk' then raise exception 'NEG_FAIL: non-counselor profile accepted (got %)',got; end if;

  -- 5-4 요청 표 CHECK(합성 요청, 롤백됨): 형식 오류, 완료 행의 개인정보 잔존, 미완료 행의 플래그 불일치
  ok:=false; got:=null;
  begin insert into public.counselor_registration_requests(id,actor_user_id,organization_id,login_id,display_name,contact_phone,contact_provided)
        values(gen_random_uuid(),admin_id,org_id,'zz-verify-neg-0','검증','12-ab',true);
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_registration_requests_contact_phone_check' then raise exception 'NEG_FAIL: request phone format (got %)',got; end if;
  ok:=false; got:=null;
  begin insert into public.counselor_registration_requests(id,actor_user_id,organization_id,login_id,display_name,contact_email,contact_provided)
        values(gen_random_uuid(),admin_id,org_id,'zz-verify-neg-0b','검증','Bad Mail',true);
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_registration_requests_contact_email_check' then raise exception 'NEG_FAIL: request email format (got %)',got; end if;
  ok:=false; got:=null;
  begin insert into public.counselor_registration_requests(id,actor_user_id,organization_id,login_id,display_name,status,auth_user_id,contact_phone,contact_provided)
        values(gen_random_uuid(),admin_id,org_id,'zz-verify-neg-1','검증','complete',admin_id,'01012345678',true);
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_registration_requests_contact_state_check' then raise exception 'NEG_FAIL: complete request kept personal data (got %)',got; end if;
  ok:=false; got:=null;
  begin insert into public.counselor_registration_requests(id,actor_user_id,organization_id,login_id,display_name,contact_phone,contact_provided)
        values(gen_random_uuid(),admin_id,org_id,'zz-verify-neg-2','검증','01012345678',false);
  exception when check_violation then get stacked diagnostics got=constraint_name; ok:=true; end;
  if not ok or got is distinct from 'counselor_registration_requests_contact_state_check' then raise exception 'NEG_FAIL: pending flag mismatch (got %)',got; end if;

  -- 5-5 anon·authenticated 직접 접근 거부(연락처·이메일 열 포함), service_role의 DELETE·식별 열 수정 거부
  ok:=false; begin set local role anon; perform phone,contact_email from public.counselor_details limit 1; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: anon can read counselor_details'; end if;
  ok:=false; begin set local role authenticated; perform phone,contact_email from public.counselor_details limit 1; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: authenticated can read counselor_details'; end if;
  ok:=false; begin set local role anon; perform contact_phone from public.counselor_registration_requests limit 1; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: anon can read request contact_phone'; end if;
  ok:=false; begin set local role authenticated; perform contact_email from public.counselor_registration_requests limit 1; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: authenticated can read request contact_email'; end if;
  ok:=false; begin set local role service_role; delete from public.counselor_details; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: service_role can delete counselor_details'; end if;
  ok:=false; begin set local role service_role; update public.counselor_details set organization_id=organization_id; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: service_role can update identifying columns'; end if;
  ok:=false; begin set local role anon; perform public.secondcareer_complete_counselor_registration_v2(gen_random_uuid(),gen_random_uuid(),'x'); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: anon can execute v2'; end if;
  ok:=false; begin set local role authenticated; perform public.secondcareer_complete_counselor_registration_v2(gen_random_uuid(),gen_random_uuid(),'x'); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'NEG_FAIL: authenticated can execute v2'; end if;
  raise notice 'NEGATIVE TESTS PASSED';
end
$neg$;
rollback;
