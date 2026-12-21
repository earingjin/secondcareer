-- 6-C2-1 복구 SQL (c01-counselor-details.sql을 되돌린다). 실행 전 승인 필요. 아직 실행하지 않았다.
-- 원칙: 기존 데이터를 삭제하지 않는다. 개인정보가 저장된 행이 있으면 해당 객체를 지우지 않고 중단한다.
-- 순서: Edge(승인된 후속 구현)를 먼저 이전 버전으로 되돌리거나 SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED를 끈 뒤 실행한다.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

-- 먼저 잠금을 확보한 뒤에 데이터 존재 여부를 검사한다. 잠금 전에 검사하면 검사와 DROP 사이에 들어온 동시 등록의 개인정보가 삭제될 수 있다.
-- 잠금 순서는 등록 RPC(요청 행 -> counselor_details)와 같게 요청 표 -> counselor_details 순서다. ACCESS EXCLUSIVE는 진행 중인
-- 등록 트랜잭션이 끝날 때까지 기다리며, lock_timeout(5초) 안에 잡지 못하면 실패하고 아무것도 변경하지 않는다(재시도).
lock table public.counselor_registration_requests in access exclusive mode;
do $lock$
begin
  if pg_catalog.to_regclass('public.counselor_details') is not null then
    lock table public.counselor_details in access exclusive mode;
  end if;
end
$lock$;

do $guard$
begin
  if pg_catalog.to_regclass('public.counselor_details') is not null and exists(select 1 from public.counselor_details) then
    raise exception 'ROLLBACK_BLOCKED: counselor_details holds personal data. Export/retain it under an approved procedure first; this script never deletes it';
  end if;
  if exists(select 1 from public.counselor_registration_requests where contact_provided or contact_phone is not null or contact_email is not null) then
    raise exception 'ROLLBACK_BLOCKED: request rows still reference contact data (pending or completed with contact). Resolve them first';
  end if;
end
$guard$;

drop function if exists public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text);
drop table if exists public.counselor_details;                  -- 위 보호로 비어 있을 때만 도달
drop function if exists public.secondcareer_counselor_details_guard();
alter table public.counselor_registration_requests
  drop constraint if exists counselor_registration_requests_contact_state_check,
  drop column if exists contact_phone,
  drop column if exists contact_email,
  drop column if exists contact_provided;
-- user_profiles_org_user_role_unique는 다른 제안 SQL도 쓸 수 있고 데이터 위험이 없어 남긴다(필요하면 별도 승인으로 제거).
-- 기존 secondcareer_complete_counselor_registration(uuid,uuid,text)와 그 권한은 변경한 적이 없으므로 복구 대상이 아니다.
commit;
