-- D6-06 적용 후 검증 (supabase/proposals/c03-counselor-temp-password.sql 적용 뒤, 같은 환경에서)
-- 1은 읽기 전용 카탈로그 점검, 2는 마지막에 ROLLBACK되는 시험이다. 아직 실행하지 않았다(미검증).
-- 2의 시험은 합성 암호문 문자열을 쓴다(실제 비밀번호·키 없음). 기존 상담사 한 명의 행을 트랜잭션 안에서만 쓰고 되돌린다.
-- 합성 nonce는 실제 CHECK(^[A-Za-z0-9+/]{16}$, 12바이트 base64, 패딩 없음)를 통과하는 값이다. 권한은 역할·권한·열마다 하나씩 확인한다.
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
    to_regprocedure('public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz)'));
select p.oid::regprocedure as public_exec from pg_proc p, aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where a.grantee=0 and a.privilege_type='EXECUTE' and p.proname like 'secondcareer\_%temp\_password%';   -- 기대: 0행
select c.relname, c.relrowsecurity, (select count(*) from pg_policy where polrelid=c.oid) as policies
  from pg_class c where c.oid in ('public.counselor_temp_passwords'::regclass,'public.counselor_temp_password_events'::regclass);
-- 부여된 표 권한을 역할·권한별로 나열한다. 기대: 정확히 1행(service_role, counselor_temp_password_events, SELECT)
select r.rl as grantee, tb.tbl, p.priv from (values('anon'),('authenticated'),('service_role')) r(rl),
  (values('public.counselor_temp_passwords'),('public.counselor_temp_password_events')) tb(tbl),
  (values('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
 where has_table_privilege(r.rl,tb.tbl,p.priv);
-- 부여된 열 권한(암호문 표). 기대: service_role의 SELECT가 counselor_id, organization_id, state, issue_id, issued_at, changed_at 6개 열뿐
-- (cipher·nonce·key_version은 어떤 역할·권한으로도 나오지 않는다)
select r.rl as grantee, a.attname as col, p.priv from (values('anon'),('authenticated'),('service_role')) r(rl),
  (values('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(priv), pg_attribute a
 where a.attrelid='public.counselor_temp_passwords'::regclass and a.attnum>0 and not a.attisdropped
   and has_column_privilege(r.rl,'public.counselor_temp_passwords',a.attnum,p.priv) order by 1,2,3;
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
  nc text:='QUJDREVGR0hJSktM';   -- 12바이트 'ABCDEFGHIJKL'의 base64(16자, 패딩 없음) = 실제 nonce 형태
  rl text; stmt text; col text; bad text;
begin
  select user_id,organization_id into admin_id,org_id from public.user_profiles where role='admin' limit 1;
  if admin_id is null then raise exception 'TEST_FAIL: no admin profile'; end if;
  select * into c from public.user_profiles where role='counselor' and organization_id=org_id and counselor_status='active' limit 1;
  if c.user_id is null then raise exception 'TEST_FAIL: needs one active synthetic counselor (create it in the isolated environment first)'; end if;

  -- 2-0 합성 값이 실제 제약을 지킨다: 올바른 nonce는 통과, 패딩이 붙은 12바이트 미만 값·길이 오류는 CHECK(23514)로 거부된다
  --     (소유자 권한으로 시험하고 각 시도는 하위 트랜잭션으로 되돌린다)
  if nc !~ '^[A-Za-z0-9+/]{16}$' then raise exception 'TEST_FAIL: synthetic nonce does not match the table CHECK'; end if;
  delete from public.counselor_temp_passwords where counselor_id=c.user_id;
  begin
    insert into public.counselor_temp_passwords(counselor_id,organization_id,state,issue_id,issued_at,cipher,nonce,key_version)
    values(c.user_id,org_id,'active',i1,now(),ct,nc,'v1');
    delete from public.counselor_temp_passwords where counselor_id=c.user_id;
  exception when others then raise exception 'TEST_FAIL: a valid nonce was rejected by the table (%)',sqlerrm; end;
  foreach col in array array['QUJDREVGR0hJSks=','QUJDREVGR0hJ','QUJDREVGR0hJSktMTQ==','QUJD REVGR0hJSktM'] loop
    ok:=false;
    begin
      insert into public.counselor_temp_passwords(counselor_id,organization_id,state,issue_id,issued_at,cipher,nonce,key_version)
      values(c.user_id,org_id,'active',i1,now(),ct,col,'v1');
    exception when check_violation then ok:=true; end;
    if not ok then raise exception 'TEST_FAIL: nonce % was accepted by the table CHECK',col; end if;
  end loop;

  -- 2-1 anon·authenticated 실행 거부, 표 직접 접근 거부
  ok:=false; begin set local role anon; perform public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: anon can execute read'; end if;
  ok:=false; begin set local role authenticated; perform public.secondcareer_record_temp_password_view_v1(admin_id,org_id,c.user_id,null,'failed'); exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: authenticated can execute record'; end if;
  ok:=false; begin set local role authenticated; perform 1 from public.counselor_temp_passwords; exception when insufficient_privilege then ok:=true; end; reset role;
  if not ok then raise exception 'TEST_FAIL: authenticated can read the table'; end if;
  -- 2-1b 역할·표·명령마다 개별 확인: anon·authenticated는 두 표의 어떤 명령도 거부, service_role은 이력 표 SELECT만 허용
  foreach rl in array array['anon','authenticated','service_role'] loop
    foreach stmt in array array[
      'select 1 from public.counselor_temp_passwords',
      'insert into public.counselor_temp_passwords(counselor_id,organization_id,state) values (gen_random_uuid(),gen_random_uuid(),''changed'')',
      'update public.counselor_temp_passwords set state=state',
      'delete from public.counselor_temp_passwords',
      'truncate public.counselor_temp_passwords',
      'insert into public.counselor_temp_password_events(organization_id,counselor_id,actor_id,result) values (gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),''failed'')',
      'update public.counselor_temp_password_events set result=result',
      'delete from public.counselor_temp_password_events',
      'truncate public.counselor_temp_password_events',
      'select 1 from public.counselor_temp_password_events'] loop
      if rl='service_role' and stmt='select 1 from public.counselor_temp_password_events' then continue; end if;
      ok:=false;
      begin execute 'set local role '||rl; execute stmt; exception when insufficient_privilege then ok:=true; end;
      reset role;
      if not ok then raise exception 'TEST_FAIL: % was allowed to run: %',rl,stmt; end if;
    end loop;
  end loop;
  foreach col in array array['cipher','nonce','key_version'] loop   -- 암호문 열은 service_role도 하나씩 직접 읽을 수 없다
    ok:=false;
    begin set local role service_role; execute 'select '||col||' from public.counselor_temp_passwords'; exception when insufficient_privilege then ok:=true; end;
    reset role;
    if not ok then raise exception 'TEST_FAIL: service_role can read column % directly',col; end if;
  end loop;
  begin set local role service_role; perform counselor_id,organization_id,state,issue_id,issued_at,changed_at from public.counselor_temp_passwords; perform 1 from public.counselor_temp_password_events;
  exception when others then reset role; raise exception 'TEST_FAIL: service_role lost the reviewed read access (%)',sqlerrm; end;
  reset role;
  select string_agg(rr.rl||' '||p.priv||' on '||a.attname,'; ') into bad
    from (values('anon'),('authenticated'),('service_role')) rr(rl),(values('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(priv),pg_attribute a
   where a.attrelid='public.counselor_temp_passwords'::regclass and a.attnum>0 and not a.attisdropped
     and has_column_privilege(rr.rl,'public.counselor_temp_passwords',a.attnum,p.priv)
     and not (rr.rl='service_role' and p.priv='SELECT' and a.attname in ('counselor_id','organization_id','state','issue_id','issued_at','changed_at'));
  if bad is not null then raise exception 'TEST_FAIL: unexpected column privileges: %',bad; end if;
  select string_agg(rr.rl||' '||p.priv||' on '||tb.tbl,'; ') into bad
    from (values('anon'),('authenticated'),('service_role')) rr(rl),(values('public.counselor_temp_passwords'),('public.counselor_temp_password_events')) tb(tbl),
         (values('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(priv)
   where has_table_privilege(rr.rl,tb.tbl,p.priv)
     and not (rr.rl='service_role' and tb.tbl='public.counselor_temp_password_events' and p.priv='SELECT');
  if bad is not null then raise exception 'TEST_FAIL: unexpected table privileges: %',bad; end if;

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

  -- 2-4 변경 완료 -> 암호문 폐기·조회 차단, 이후 새 발급은 다시 가능. 폐기·변경 완료는 발급 식별자(p_issue)가 현재 행과 같을 때만 적용된다.
  ok:=false; begin perform public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',null,now()); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: changed without an issue id accepted'; end if;
  ok:=false; begin perform public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i1,null); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: changed without a time accepted'; end if;
  ok:=false; begin perform public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i1,now()+interval '10 minutes'); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: a far-future change time accepted'; end if;
  ok:=false; begin perform public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'stale',null,null); exception when sqlstate '22023' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: stale without an issue id accepted'; end if;
  ok:=false; begin perform public.secondcareer_discard_counselor_temp_password_v1(org_id,gen_random_uuid(),'changed',i1,now()); exception when sqlstate '42501' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: discard for an unknown counselor accepted'; end if;
  -- 지연된 "변경 완료"(다른 발급 식별자)는 현재 암호문을 건드리지 않는다
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i2,now());
  if (r->>'applied')::boolean is distinct from false then reset role; raise exception 'TEST_FAIL: a late change of another issue was applied (%)',r; end if;
  r:=public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id);
  if r->>'state' is distinct from 'active' or r->>'issueId' is distinct from i1::text or r->>'cipher' is distinct from ct then reset role; raise exception 'TEST_FAIL: a late change of another issue touched the row (%)',r; end if;
  -- 같은 발급의 변경 완료는 암호문을 비우고 조회를 막는다(두 번 호출해도 같다)
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i1,now());
  if (r->>'applied')::boolean is distinct from true then reset role; raise exception 'TEST_FAIL: change of the current issue not applied (%)',r; end if;
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i1,now());
  r:=public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id);
  if r->>'state' is distinct from 'changed' or r->>'cipher' is not null then reset role; raise exception 'TEST_FAIL: changed state still exposes cipher (%)',r; end if;
  r:=public.secondcareer_record_temp_password_view_v1(admin_id,org_id,c.user_id,i1,'revealed');
  if (r->>'allowed')::boolean is distinct from false or r->>'result' is distinct from 'changed' then reset role; raise exception 'TEST_FAIL: reveal after change (%)',r; end if;
  -- 변경 시각보다 앞서 시작한 발급은 저장되지 않고, 이후 시작한 새 발급은 저장된다
  ok:=false; begin perform public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i2,now()-interval '1 hour',ct,nc,'v1'); exception when sqlstate '40001' then ok:=true; end;
  if not ok then reset role; raise exception 'TEST_FAIL: an issue older than the change was stored'; end if;
  r:=public.secondcareer_store_counselor_temp_password_v1(admin_id,org_id,c.user_id,i2,now()+interval '1 second',ct,nc,'v1');
  if (r->>'stored')::boolean is distinct from true then reset role; raise exception 'TEST_FAIL: reissue after change (%)',r; end if;
  -- 재발급 뒤에 늦게 도착한 이전 발급(i1)의 "변경 완료"·정리는 새 암호문(i2)을 지우지 않는다
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i1,now());
  if (r->>'applied')::boolean is distinct from false then reset role; raise exception 'TEST_FAIL: a late change deleted the reissued ciphertext (%)',r; end if;
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'stale',i1,null);
  if (r->>'deleted')::int<>0 then reset role; raise exception 'TEST_FAIL: stale cleanup removed another issue'; end if;
  r:=public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id);
  if r->>'state' is distinct from 'active' or r->>'issueId' is distinct from i2::text or r->>'cipher' is distinct from ct then reset role; raise exception 'TEST_FAIL: the reissued ciphertext was lost (%)',r; end if;
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'stale',i2,null);
  if (r->>'deleted')::int<>1 then reset role; raise exception 'TEST_FAIL: stale cleanup missed the issue'; end if;
  -- 행이 없는 기존 계정도 자기 발급 식별자로 변경 완료가 된다
  r:=public.secondcareer_discard_counselor_temp_password_v1(org_id,c.user_id,'changed',i1,now());
  if (r->>'applied')::boolean is distinct from true or public.secondcareer_read_counselor_temp_password_v1(admin_id,org_id,c.user_id)->>'state' is distinct from 'changed' then reset role; raise exception 'TEST_FAIL: change without a row (%)',r; end if;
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
