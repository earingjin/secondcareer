-- 6-C 보완 복구 SQL (c02-counselor-profile-update.sql을 되돌린다). 실행 전 승인 필요. 아직 실행하지 않았다.
-- 함수 하나만 삭제하며 표·데이터·다른 함수와 권한은 건드리지 않는다. 먼저 이 RPC를 쓰는 Edge를 이전 버전으로 되돌리거나
-- SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED를 끈다(끄지 않으면 기본정보 수정이 COUNSELOR_NOT_CONFIGURED로 거부된다).
begin;
set local lock_timeout='5s';
drop function if exists public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text);
commit;
