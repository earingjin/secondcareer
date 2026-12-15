-- D6-06 복구 SQL (c03-counselor-temp-password.sql을 되돌린다). 실행 전 승인 필요. 아직 실행하지 않았다.
-- 먼저 이 RPC·표를 쓰는 Edge(상담사 관리, 계정)를 이전 버전으로 되돌린다. 되돌리지 않으면 발급·재발급이 TEMP_PASSWORD_NOT_CONFIGURED로 거부된다.
-- 보관 중인 암호문이 있으면(state='active') 중단한다: 임시 비밀번호가 담긴 행을 조용히 지우지 않는다. 폐기가 승인되면 먼저
--   update public.counselor_temp_passwords set ... 가 아니라 승인된 절차로 행을 지운 뒤(권한 상 DB 소유자만 가능) 다시 실행한다.
-- 조회 이력(counselor_temp_password_events)은 감사 기록이므로 행이 있으면 중단한다. 보존·반출 방침 확정(STEP 7) 뒤에 삭제한다.
begin;
set local lock_timeout='5s';
do $guard$
begin
  if pg_catalog.to_regclass('public.counselor_temp_passwords') is not null
     and exists(select 1 from public.counselor_temp_passwords where state='active') then
    raise exception 'C03_ROLLBACK_BLOCKED: active temporary-password ciphertext exists; discard it through the approved procedure first';
  end if;
  if pg_catalog.to_regclass('public.counselor_temp_password_events') is not null
     and exists(select 1 from public.counselor_temp_password_events) then
    raise exception 'C03_ROLLBACK_BLOCKED: view-event rows exist; export or retire them through the approved procedure first';
  end if;
end
$guard$;
drop trigger if exists secondcareer_temp_password_on_delete on public.user_profiles;
drop function if exists public.secondcareer_temp_password_on_delete();
drop function if exists public.secondcareer_store_counselor_temp_password_v1(uuid,uuid,uuid,uuid,timestamptz,text,text,text);
drop function if exists public.secondcareer_read_counselor_temp_password_v1(uuid,uuid,uuid);
drop function if exists public.secondcareer_record_temp_password_view_v1(uuid,uuid,uuid,uuid,text);
drop function if exists public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz);
drop table if exists public.counselor_temp_password_events;
drop table if exists public.counselor_temp_passwords;
commit;
