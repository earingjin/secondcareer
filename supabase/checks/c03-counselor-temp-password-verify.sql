-- D6-06 적용 후 검증 (supabase/proposals/c03-counselor-temp-password.sql 적용 뒤, 같은 환경에서)
-- 1은 읽기 전용 카탈로그 점검, 2는 마지막에 ROLLBACK되는 시험이다. 아직 실행하지 않았다(미검증).
-- 2의 시험은 합성 암호문 문자열을 쓴다(실제 비밀번호·키 없음). 기존 상담사 한 명의 행을 트랜잭션 안에서만 쓰고 되돌린다.
begin;

-- 1. 객체·권한. 기대: 함수 4종 prosecdef=true, proconfig={search_path=""}, anon_x=false, auth_x=false, svc_x=true; PUBLIC 행 0건;
--    표 2개 RLS 활성·정책 0건; anon·authenticated 권한 없음; service_role은 암호문 열(cipher·nonce·key_version) SELECT 불가
select p.oid::regprocedure as fn, p.prosecdef, p.proconfig,
       has_function_privilege('anon',p.oid,'EXECUTE') anon_x, has_function_privilege('authenticated',p.oid,'EXECUTE') auth_x,
       has_function_privilege('service_role',p.oid,'EXECUTE') svc_x
  from pg_proc p where p.oid in (
    to_regprocedure('public.secondcareer_store_counselor_temp_password_v1(uuid,uuid,uuid,uuid,timestamptz,text,text,text)'),
    to_regprocedure('public.secondcareer_read_counselor_temp_password_v1(uuid,uuid,uuid)'),
    to_regprocedure('public.secondcareer_record_temp_password_view_v1(uuid,uuid,uuid,uuid,text)'),
    to_regprocedure('public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid)'));
select p.oid::regprocedure as public_exec from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where a.grantee=0 and a.privilege_type='EXECUTE' and p.proname like 'secondcareer\_%temp\_password%';   -- 기대: 0행
select c.relname, c.relrowsecurity, (select count(*) from pg_policy where polrelid=c.oid) as policies
  from pg_class c where c.oid in ('public.counselor_temp_passwords'::regclass,'public.counselor_temp_password_events'::regclass);
select has_table_privilege('anon','public.counselor_temp_passwords','SELECT') anon_sel, has_table_privilege('authenticated','public.counselor_temp_passwords','SELECT') auth_sel,
       has_column_privilege('service_role','public.counselor_temp_passwords','cipher','SELECT') svc_cipher,
       has_table_privilege('service_role','public.counselor_temp_passwords','INSERT,UPDATE,DELETE') svc_write,
       has_table_privilege('service_role','public.counselor_temp_password_events','INSERT,UPDATE,DELETE') svc_event_write;   -- 기대: 모두 false
select p.oid::regprocedure as fn, md5(pg_get_functiondef(p.oid)) as def_md5 from pg_proc p where p.oid in (
  to_regprocedure('public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)'),
  to_regprocedure('public.secondcareer_change_counselor_status_v1(uuid,uuid,uuid,text,timestamptz,uuid)'),
  to_regprocedure('public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text)'));   -- 적용 전 기록과 같아야 한다
select tgname, tgenabled from pg_trigger where tgrelid='public.user_profiles'::regclass and tgname='secondcareer_temp_password_on_delete';   -- 기대: 1행, 'O'

-- 2. 시험(합성 값, ROLLBACK됨)
do $t$
declare
  admin_id uuid; org_id uuid; c public.user_profiles%rowtype; r jsonb; ok boolean;
  i1 uuid:=gen_random_uuid(); i2 uuid:=gen_random_uuid();
  ct text:='QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=';  -- 합성 문자열(복호화 불가)
  nc text:='QUJDREVGR0hJSks=';
begin
  select user_id,organization_id into admin_id,org_id from public.user_profiles where role='admin' limit 1;
  if admin_id is null then raise exception 'TEST_FAIL: no admin profile'; end if;
  select * into c from public.user_profiles where role='counselor' and organization_id=org_id and counselor_status='active' limit 1;
  if c.user_id is null then raise exception 'TEST_FAIL: needs one active synthetic counselor (create it in the isolated environment first)'; end if;

  -- 2-1 anon·authenticated 실행 거부, 표 직접 접근 거부
  ok:=false; begin set local role anon; perform public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: anon can execute read'; end if;
  ok:=false; begin set local role authenticated; perform public.secondcareer_record_temp_password_view_v1(admin_id,org_id,c.user_id,null,'failed'); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: authenticated can execute record'; end if;
  ok:=false; begin set local role authenticated; perform 1 from public.counselor_temp_passwords; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: authenticated can read the table'; end if;
  ok:=false; begin set local role service_role; perform cipher from public.counselor_temp_passwords; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: service_role can read the cipher column directly'; end if;

  set local role service_role;
  -- 2-2 권한: 관리자가 아닌 호출자·다른 조직·없는 상담사 -> 42501, 형식 오류 -> 22023
  ok:=false; begin perform public.secondcareer_read_counselor_temp_password_v1(gen_random_uuid(),org_id,c.user_id); exception when sqlstate '42501' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: non-admin read accepted'; end if;
  ok:=false; begin perform public.secondcareer_read_counselor_temp_password_v1(admin_id,gen_random_uuid(),c.user_id); exception when sqlstate '42501' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: other organization accepted'; end if;
  ok:=false; begin perform public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i1,now(),'not base64!',nc,'v1'); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: bad cipher accepted'; end if;

  -- 2-3 저장·읽기·조회 기록
  r:=public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id);
  if r->>'state' is distinct from 'none' and r->>'state' is distinct from 'active' and r->>'state' is distinct from 'changed' then reset role; raise exception 'TEST_FAIL: read shape (%)',r; end if;
  reset role;
  delete from public.counselor_temp_passwords where counselor_id=c.user_id;   -- 시험 트랜잭션 안에서만(소유자 권한), 롤백됨
  set local role service_role;
  r:=public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i1,now(),ct,nc,'v1');
  if (r->>'stored')::boolean is distinct from true then reset role; raise exception 'TEST_FAIL: store (%)',r; end if;
  r:=public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i1,now(),ct,nc,'v1');   -- 같은 발급 재시도는 무해
  if (r->>'changed')::boolean is distinct from false then reset role; raise exception 'TEST_FAIL: idempotent store (%)',r; end if;
  ok:=false; begin perform public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i2,now()-interval '1 hour',ct,nc,'v1'); exception when sqlstate '40001' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: an older issue replaced the newer one'; end if;
  r:=public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id);
  if r->>'issueId' is distinct from i1::text or r->>'cipher' is distinct from ct then reset role; raise exception 'TEST_FAIL: read after store (%)',r; end if;
  r:=public.secondcareer_record_temp_password_view_v1(admin_id,org_id,c.user_id,i1,'revealed');
  if (r->>'allowed')::boolean is distinct from true then reset role; raise exception 'TEST_FAIL: revealed not allowed (%)',r; end if;
  r:=public.secondcareer_record_temp_password_view_v1(admin_id,org_id,c.user_id,i2,'revealed');   -- 다른 발급 식별자 -> stale, allowed=false
  if (r->>'allowed')::boolean is distinct from false or r->>'result' is distinct from 'stale' then reset role; raise exception 'TEST_FAIL: stale reveal (%)',r; end if;

  -- 2-4 변경 완료 -> 암호문 폐기·조회 차단, 이후 새 발급은 다시 가능
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',null);
  r:=public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id);
  if r->>'state' is distinct from 'changed' or r->>'cipher' is not null then reset role; raise exception 'TEST_FAIL: changed state still exposes cipher (%)',r; end if;
  r:=public.secondcareer_record_temp_password_view_v1(admin_id,org_id,c.user_id,i1,'revealed');
  if (r->>'allowed')::boolean is distinct from false or r->>'result' is distinct from 'changed' then reset role; raise exception 'TEST_FAIL: reveal after change (%)',r; end if;
  r:=public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i2,now()+interval '1 second',ct,nc,'v1');
  if (r->>'stored')::boolean is distinct from true then reset role; raise exception 'TEST_FAIL: reissue after change (%)',r; end if;
  -- 오래된 발급 정리: 다른 발급 식별자는 지우지 않고, 같은 발급이면 지운다
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'stale',i1);
  if (r->>'deleted')::int<>0 then reset role; raise exception 'TEST_FAIL: stale cleanup removed another issue'; end if;
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'stale',i2);
  if (r->>'deleted')::int<>1 then reset role; raise exception 'TEST_FAIL: stale cleanup missed the issue'; end if;
  reset role;

  -- 2-5 이력에 비밀번호·암호문 열이 없고 결과가 남았다
  if (select count(*) from public.counselor_temp_password_events where counselor_id=c.user_id and result in ('revealed','stale','changed'))<3 then
    raise exception 'TEST_FAIL: events missing';
  end if;
  if exists(select 1 from information_schema.columns where table_schema='public' and table_name='counselor_temp_password_events' and column_name ~ '(pass|cipher|nonce|secret)') then
    raise exception 'TEST_FAIL: events table has a secret-like column';
  end if;

  -- 2-6 삭제 트리거: 상담사를 삭제 상태로 바꾸면 같은 트랜잭션에서 암호문 행이 사라진다
  set local role service_role;
  perform public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i1,now()+interval '1 minute',ct,nc,'v1');
  reset role;
  update public.user_profiles set counselor_status='deleted' where user_id=c.user_id;
  if exists(select 1 from public.counselor_temp_passwords where counselor_id=c.user_id) then raise exception 'TEST_FAIL: deletion did not discard the ciphertext'; end if;
  raise notice 'C03 TESTS PASSED';
end
$t$;
rollback;
