-- 6-C 보완 적용 후 검증 (supabase/proposals/c02-counselor-profile-update.sql 적용 뒤, 같은 환경에서)
-- 1은 읽기 전용 카탈로그 점검, 2는 마지막에 ROLLBACK되는 시험이다. 아직 실행하지 않았다(미검증).
-- 2의 정상 경로는 기존 상담사 한 명의 행을 트랜잭션 안에서만 바꾸었다가 되돌린다. 상담사가 없으면 그 부분은 건너뛴다고 알린다.
begin;

-- 1. 함수 정의: SECURITY DEFINER, 빈 search_path, 실행 권한(service_role만). 기대: anon_x=false, auth_x=false, svc_x=true, 다른 RPC 해시 무변경
select p.oid::regprocedure as fn, p.prosecdef, p.proconfig,
       has_function_privilege('anon',p.oid,'EXECUTE') anon_x, has_function_privilege('authenticated',p.oid,'EXECUTE') auth_x,
       has_function_privilege('service_role',p.oid,'EXECUTE') svc_x
  from pg_proc p where p.oid=to_regprocedure('public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text)');
select 'public' as grantee_public, a.privilege_type from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where p.oid=to_regprocedure('public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text)') and a.grantee=0;   -- 기대: 0행
select p.oid::regprocedure as fn, md5(pg_get_functiondef(p.oid)) as def_md5 from pg_proc p where p.oid in (
  to_regprocedure('public.secondcareer_complete_counselor_registration(uuid,uuid,text)'),
  to_regprocedure('public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)'),
  to_regprocedure('public.secondcareer_change_counselor_status_v1(uuid,uuid,uuid,text,timestamptz,uuid)'));   -- 적용 전 기록과 같아야 한다

-- 2. 시험(합성 값, ROLLBACK됨)
do $t$
declare
  fn text:='public.secondcareer_update_counselor_profile_v1';
  admin_id uuid; org_id uuid; c public.user_profiles%rowtype; d public.counselor_details%rowtype; r jsonb; ok boolean; got text;
begin
  select user_id,organization_id into admin_id,org_id from public.user_profiles where role='admin' limit 1;
  if admin_id is null then raise exception 'TEST_FAIL: no admin profile (run in an environment with an admin account)'; end if;

  -- 2-1 anon·authenticated 실행 거부
  ok:=false; begin set local role anon; perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,gen_random_uuid(),'검증',null,null,'검증',null,null); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: anon can execute'; end if;
  ok:=false; begin set local role authenticated; perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,gen_random_uuid(),'검증',null,null,'검증',null,null); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: authenticated can execute'; end if;

  -- 2-2 service_role: 없는 상담사·관리자가 아닌 호출자·다른 조직 -> 42501, 형식 오류 -> 22023
  set local role service_role;
  ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,gen_random_uuid(),'검증',null,null,'검증',null,null); exception when sqlstate '42501' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: unknown counselor was not refused'; end if;
  ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(gen_random_uuid(),org_id,gen_random_uuid(),'검증',null,null,'검증',null,null); exception when sqlstate '42501' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: non-admin actor was not refused'; end if;
  ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,gen_random_uuid(),'',null,null,'검증',null,null); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: empty name accepted'; end if;
  ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,gen_random_uuid(),'검증','12-ab',null,'검증',null,null); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: bad phone accepted'; end if;
  ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,gen_random_uuid(),'검증',null,'Bad Mail','검증',null,null); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: bad email accepted'; end if;
  reset role;

  -- 2-3 정상 경로(기존 상담사 1명, 롤백됨): 같은 값 -> changed=false, 이름 변경 -> true, 어긋난 expected -> 40001, 삭제 상태 -> 55000
  select * into c from public.user_profiles where role='counselor' and organization_id=org_id and counselor_status in ('active','suspended') limit 1;
  if c.user_id is null then
    raise notice 'NO COUNSELOR TO TEST THE NORMAL PATH: run it in the isolated environment after creating a synthetic counselor';
  else
    select * into d from public.counselor_details where user_id=c.user_id;
    set local role service_role;
    r:=public.secondcareer_update_counselor_profile_v1(admin_id,org_id,c.user_id,c.display_name,d.phone,d.contact_email,c.display_name,d.phone,d.contact_email);
    if (r->>'changed')::boolean is distinct from false then reset role; raise exception 'TEST_FAIL: same values should not change (%)',r; end if;
    r:=public.secondcareer_update_counselor_profile_v1(admin_id,org_id,c.user_id,c.display_name||'x','01099990000','verify@example.com',c.display_name,d.phone,d.contact_email);
    if (r->>'changed')::boolean is distinct from true or r->>'phone' is distinct from '01099990000' then reset role; raise exception 'TEST_FAIL: change not applied (%)',r; end if;
    reset role;
    if (select display_name from public.user_profiles where user_id=c.user_id) is distinct from c.display_name||'x'
       or (select phone from public.counselor_details where user_id=c.user_id) is distinct from '01099990000' then
      raise exception 'TEST_FAIL: stored values differ after the change';
    end if;
    set local role service_role;
    ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,c.user_id,'다른이름',null,null,c.display_name,d.phone,d.contact_email); exception when sqlstate '40001' then ok:=true; end;
    if not ok then reset role; raise exception 'TEST_FAIL: stale expected values were not refused'; end if;
    reset role;
    update public.user_profiles set counselor_status='deleted' where user_id=c.user_id;
    set local role service_role;
    ok:=false; begin perform public.secondcareer_update_counselor_profile_v1(admin_id,org_id,c.user_id,'삭제후',null,null,c.display_name||'x','01099990000','verify@example.com'); exception when sqlstate '55000' then ok:=true; end;
    reset role;
    if not ok then raise exception 'TEST_FAIL: a deleted counselor was editable'; end if;
  end if;
  raise notice 'C02 TESTS PASSED';
end
$t$;
rollback;
