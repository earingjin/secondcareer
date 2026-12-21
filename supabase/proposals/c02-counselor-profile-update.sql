-- 6-C 보완: 상담사 기본정보(이름·연락처·실제 이메일) 수정을 한 트랜잭션으로 처리하는 RPC.
-- 상태: 작성만 했다. 실제 DB(테스트·운영)에는 적용하지 않았고 승인 전 실행하지 않는다. DB 적용·검증은 사용자(또는 검수 쪽)가 수행한다.
-- 선행 조건: c01-counselor-details.sql 적용 완료(counselor_details 표). 이 파일은 함수 하나만 추가한다.
-- 정책 기준: docs/step6-workflow.md D6-04~06, docs/database-design.md C-01.
--
-- 무엇을 막는가
--   * 이름(user_profiles)과 연락처·이메일(counselor_details)이 따로 저장되어 한쪽만 바뀌는 부분 저장.
--   * 상태 변경 RPC(삭제 포함)와 수정이 동시에 실행될 때의 경쟁: 두 RPC 모두 같은 상담사 프로필 행을 FOR UPDATE로 잠근다.
--   * 다른 조직·역할이 다른 계정·삭제된 계정의 수정, 화면에 보인 값(expected)과 달라진 뒤의 덮어쓰기.
--
-- 호환성(추가만 한다): 기존 secondcareer_complete_counselor_registration(_v2)·상태 변경·재발급 RPC와 모든 권한은 변경하지 않는다.
-- 보안: SECURITY DEFINER + 빈 search_path. service_role만 실행(anon·authenticated·PUBLIC 없음). 조직·역할은 인자와 표를 대조해 검증한다.
-- 오류 코드(SQLSTATE): 42501 권한/대상 없음, 22023 입력 오류, 40001 기존 값 불일치(동시 변경), 55000 수정 불가 상태(삭제됨).
-- 복구: supabase/proposals/c02-counselor-profile-update.rollback.sql (함수만 삭제, 데이터는 건드리지 않는다).
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

do $check$
begin
  if pg_catalog.to_regclass('public.counselor_details') is null or pg_catalog.to_regclass('public.user_profiles') is null then
    raise exception 'C02_REVIEW_REQUIRED: c01-counselor-details.sql must be applied first';
  end if;
  if pg_catalog.to_regprocedure('public.secondcareer_change_counselor_status_v1(uuid,uuid,uuid,text,timestamptz,uuid)') is null then
    raise exception 'C02_REVIEW_REQUIRED: the lifecycle status RPC is required (same row-lock order)';
  end if;
  if pg_catalog.to_regprocedure('public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text)') is not null then
    raise exception 'C02_REVIEW_REQUIRED: function already exists';
  end if;
  if (select count(*) from pg_catalog.pg_attribute where attrelid='public.user_profiles'::regclass and not attisdropped
        and attname in ('user_id','organization_id','role','display_name','counselor_status'))<>5 then
    raise exception 'C02_REVIEW_REQUIRED: user_profiles columns differ from the reviewed definition';
  end if;
end
$check$;

create function public.secondcareer_update_counselor_profile_v1(
  p_actor uuid,p_org uuid,p_counselor uuid,
  p_name text,p_phone text,p_email text,
  p_expected_name text,p_expected_phone text,p_expected_email text
) returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  target public.user_profiles%rowtype;
  det public.counselor_details%rowtype;
  have_details boolean;
begin
  -- 입력 검증: 형식은 counselor_details의 CHECK와 같다. 연락처·이메일은 NULL이면 "없음".
  if p_actor is null or p_org is null or p_counselor is null or p_name is null or p_expected_name is null
     or char_length(p_name)=0 or char_length(p_name)>100 or p_name<>pg_catalog.btrim(p_name) or p_name ~ '[[:cntrl:]]'
     or (p_phone is not null and p_phone !~ '^\+?[0-9]{8,15}$')
     or (p_email is not null and (char_length(p_email)>254 or p_email<>pg_catalog.lower(p_email)
         or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')) then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  -- 상태 변경 RPC와 같은 순서로 잠근다: 관리자(공유) -> 상담사 프로필(배타). 삭제와 수정은 이 행에서 직렬화된다.
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into target from public.user_profiles where user_id=p_counselor and organization_id=p_org and role='counselor' for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if target.counselor_status is distinct from 'active' and target.counselor_status is distinct from 'suspended' then
    raise exception 'COUNSELOR_NOT_EDITABLE' using errcode='55000';
  end if;
  select * into det from public.counselor_details where user_id=p_counselor and organization_id=p_org for update;
  have_details:=found;

  -- 이미 같은 값이면 쓰지 않고 성공을 돌려준다(응답을 받지 못한 재시도가 무해하다).
  if target.display_name=p_name and det.phone is not distinct from p_phone and det.contact_email is not distinct from p_email then
    return pg_catalog.jsonb_build_object('counselorId',p_counselor,'name',target.display_name,'phone',det.phone,'email',det.contact_email,'changed',false);
  end if;
  -- 화면에 보인 값과 지금 값이 다르면 누가 먼저 바꾼 것이다.
  if target.display_name is distinct from p_expected_name or det.phone is distinct from p_expected_phone
     or det.contact_email is distinct from p_expected_email then
    raise exception 'UPDATE_CONFLICT' using errcode='40001';
  end if;

  if target.display_name<>p_name then
    update public.user_profiles set display_name=p_name where user_id=p_counselor and organization_id=p_org and role='counselor';
  end if;
  if have_details then
    if det.phone is distinct from p_phone or det.contact_email is distinct from p_email then
      update public.counselor_details set phone=p_phone,contact_email=p_email where user_id=p_counselor and organization_id=p_org;
    end if;
  elsif p_phone is not null or p_email is not null then
    insert into public.counselor_details(user_id,organization_id,phone,contact_email) values(p_counselor,p_org,p_phone,p_email);
  end if;
  return pg_catalog.jsonb_build_object('counselorId',p_counselor,'name',p_name,'phone',p_phone,'email',p_email,'changed',true);
end;
$body$;
revoke all on function public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text) to service_role;

-- 적용 직후 자체 점검(실패하면 전체 롤백). PUBLIC은 ACL로, anon·authenticated는 개별로 확인한다.
do $post$
declare fn regprocedure:='public.secondcareer_update_counselor_profile_v1(uuid,uuid,uuid,text,text,text,text,text,text)'::regprocedure;
begin
  if exists(select 1 from pg_catalog.pg_proc p,pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
            where p.oid=fn and a.grantee=0 and a.privilege_type='EXECUTE')
     or pg_catalog.has_function_privilege('anon',fn,'EXECUTE') or pg_catalog.has_function_privilege('authenticated',fn,'EXECUTE') then
    raise exception 'C02_POST_CHECK_FAILED: client roles or PUBLIC can execute the function';
  end if;
  if not pg_catalog.has_function_privilege('service_role',fn,'EXECUTE') then
    raise exception 'C02_POST_CHECK_FAILED: service_role cannot execute the function';
  end if;
  if not (select prosecdef from pg_catalog.pg_proc where oid=fn)
     or (select proconfig from pg_catalog.pg_proc where oid=fn) is distinct from array['search_path=""'] then
    raise exception 'C02_POST_CHECK_FAILED: function must be SECURITY DEFINER with an empty search_path';
  end if;
end
$post$;
commit;
