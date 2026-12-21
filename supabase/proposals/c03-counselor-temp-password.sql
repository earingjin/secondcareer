-- D6-06 임시 비밀번호 정책(상담사가 직접 변경하기 전까지 같은 조직 관리자가 재조회) 지원: 암호문 보관 표, 조회 이력 표, RPC 4개.
-- 상태: 작성만 했다. 실제 DB(테스트·운영)에는 적용하지 않았고 승인 전 실행하지 않는다. DB 적용·검증은 사용자(또는 검수 쪽)가 수행한다.
-- 선행 조건: c01-counselor-details.sql 적용 완료(user_profiles_org_user_role_unique 제약, counselor_status 열은 a05). 이 파일은 객체만 추가한다.
-- 정책 기준: docs/step6-workflow.md D6-06, docs/database-design.md C-03.
--
-- 무엇을 보관하는가
--   * counselor_temp_passwords: 상담사 1명당 "현재" 임시 비밀번호의 암호문(AES-256-GCM은 Edge에서 수행, DB는 암호문·nonce·키 버전만 보관).
--     평문·키는 DB에 없다. state='changed'는 상담사가 직접 변경했음을 뜻하며 암호문은 비워진다. 행이 없으면 암호문이 없는 기존 계정(재발급 필요).
--   * counselor_temp_password_events: 조회 이력(관리자·대상·시각·결과). 비밀번호·암호문은 기록하지 않는다. 수정·삭제 권한 없음.
-- 동시성: 모든 RPC는 상태 변경·기본정보 수정 RPC와 같은 순서로 잠근다(관리자 FOR SHARE -> 상담사 프로필). 저장·폐기는 FOR UPDATE,
--   조회 기록은 FOR SHARE이므로 "조회 기록"과 "저장·폐기·삭제"는 직렬화된다. 상담사 삭제(deleted)는 트리거가 같은 트랜잭션에서 암호문을 지운다.
-- 호환성(추가만 한다): 기존 RPC·표·권한은 바꾸지 않는다. 유일한 기존 객체 변경은 user_profiles에 AFTER UPDATE OF counselor_status 트리거 1개 추가다.
-- 폐기·변경 완료 표시는 "발급 식별자"로 범위를 제한한다: 지연되거나 중복된 요청이 이후에 재발급된 새 암호문을 지우거나 변경 완료로 바꾸지 않는다.
-- 오류 코드(SQLSTATE): 42501 권한/대상 없음, 22023 입력 오류, 40001 오래된 발급(더 최신 발급이 있음), 55000 활성 상태가 아님.
-- 복구: supabase/proposals/c03-counselor-temp-password.rollback.sql (표에 행이 있으면 중단 — 임시 비밀번호 암호문 폐기 절차 선행).
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

do $check$
begin
  if pg_catalog.to_regclass('public.user_profiles') is null or pg_catalog.to_regclass('public.counselor_details') is null then
    raise exception 'C03_REVIEW_REQUIRED: c01-counselor-details.sql must be applied first';
  end if;
  if pg_catalog.to_regprocedure('public.secondcareer_change_counselor_status_v1(uuid,uuid,uuid,text,timestamptz,uuid)') is null then
    raise exception 'C03_REVIEW_REQUIRED: the lifecycle status RPC is required (same row-lock order)';
  end if;
  if pg_catalog.to_regclass('public.counselor_temp_passwords') is not null
     or pg_catalog.to_regclass('public.counselor_temp_password_events') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_store_counselor_temp_password_v1(uuid,uuid,uuid,uuid,timestamptz,text,text,text)') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_read_counselor_temp_password_v1(uuid,uuid,uuid)') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_record_temp_password_view_v1(uuid,uuid,uuid,uuid,text)') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz)') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_temp_password_on_delete()') is not null then
    raise exception 'C03_REVIEW_REQUIRED: object already exists';
  end if;
  if not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.user_profiles'::regclass and conname='user_profiles_org_user_role_unique') then
    raise exception 'C03_REVIEW_REQUIRED: user_profiles_org_user_role_unique is required (c01)';
  end if;
  if (select count(*) from pg_catalog.pg_attribute where attrelid='public.user_profiles'::regclass and not attisdropped
        and attname in ('user_id','organization_id','role','counselor_status'))<>4 then
    raise exception 'C03_REVIEW_REQUIRED: user_profiles columns differ from the reviewed definition';
  end if;
end
$check$;

-- ---------------------------------------------------------------- 1. 현재 임시 비밀번호 암호문
create table public.counselor_temp_passwords(
  counselor_id uuid primary key,
  organization_id uuid not null,
  role text not null default 'counselor' constraint counselor_temp_passwords_role_check check(role='counselor'),
  state text not null constraint counselor_temp_passwords_state_check check(state in ('active','changed')),
  issue_id uuid,                       -- 발급 식별자: 최초 발급은 등록 요청 ID, 재발급은 재발급 요청 ID(Auth app_metadata와 같은 값)
  issued_at timestamptz,
  cipher text constraint counselor_temp_passwords_cipher_check check(cipher ~ '^[A-Za-z0-9+/]+={0,2}$' and char_length(cipher) between 24 and 400),
  nonce text constraint counselor_temp_passwords_nonce_check check(nonce ~ '^[A-Za-z0-9+/]{16}$'),
  key_version text constraint counselor_temp_passwords_key_version_check check(key_version ~ '^v[0-9]{1,3}$'),
  changed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint counselor_temp_passwords_profile_fk foreign key(organization_id,counselor_id,role)
    references public.user_profiles(organization_id,user_id,role) on update restrict on delete restrict,
  constraint counselor_temp_passwords_state_shape_check check(
    (state='active' and issue_id is not null and issued_at is not null and cipher is not null and nonce is not null and key_version is not null and changed_at is null)
    or (state='changed' and cipher is null and nonce is null and key_version is null and changed_at is not null))
);
comment on table public.counselor_temp_passwords is '상담사 현재 임시 비밀번호 암호문(AES-256-GCM, 키는 서버 Secret). service_role 전용. 평문·키 없음. 변경·삭제 시 암호문 폐기.';

alter table public.counselor_temp_passwords enable row level security;
-- 정책을 만들지 않는다: anon·authenticated는 RLS로 전부 거부. service_role은 RLS를 우회하므로 조직·역할 검증은 RPC가 맡는다.
revoke all on table public.counselor_temp_passwords from public,anon,authenticated,service_role;
grant select(counselor_id,organization_id,state,issue_id,issued_at,changed_at) on table public.counselor_temp_passwords to service_role;   -- 암호문 열은 RPC만 읽는다

-- ---------------------------------------------------------------- 2. 조회 이력(비밀번호 없음)
create table public.counselor_temp_password_events(
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  counselor_id uuid not null,
  counselor_role text not null default 'counselor' constraint counselor_temp_password_events_crole_check check(counselor_role='counselor'),
  actor_id uuid not null,
  actor_role text not null default 'admin' constraint counselor_temp_password_events_arole_check check(actor_role='admin'),
  issue_id uuid,
  result text not null constraint counselor_temp_password_events_result_check
    check(result in ('revealed','not_issued','changed','stale','inactive','failed')),
  viewed_at timestamptz not null default pg_catalog.now(),
  constraint counselor_temp_password_events_counselor_fk foreign key(organization_id,counselor_id,counselor_role)
    references public.user_profiles(organization_id,user_id,role) on update restrict on delete restrict,
  constraint counselor_temp_password_events_actor_fk foreign key(organization_id,actor_id,actor_role)
    references public.user_profiles(organization_id,user_id,role) on update restrict on delete restrict
);
comment on table public.counselor_temp_password_events is '임시 비밀번호 조회 이력(관리자·대상·시각·결과). 비밀번호·암호문은 기록하지 않는다. 추가 전용.';
create index counselor_temp_password_events_counselor_idx on public.counselor_temp_password_events(organization_id,counselor_id,viewed_at desc);
alter table public.counselor_temp_password_events enable row level security;
revoke all on table public.counselor_temp_password_events from public,anon,authenticated,service_role;
grant select on table public.counselor_temp_password_events to service_role;   -- 쓰기는 RPC만(INSERT 권한 없음)

-- ---------------------------------------------------------------- 3. 암호문 저장(발급·재발급 확정 뒤 호출)
create function public.secondcareer_store_counselor_temp_password_v1(
  p_actor uuid,p_org uuid,p_counselor uuid,p_issue uuid,p_issued_at timestamptz,p_cipher text,p_nonce text,p_key_version text
) returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  target public.user_profiles%rowtype;
  cur public.counselor_temp_passwords%rowtype;
begin
  if p_actor is null or p_org is null or p_counselor is null or p_issue is null or p_issued_at is null
     or p_cipher is null or p_cipher !~ '^[A-Za-z0-9+/]+={0,2}$' or char_length(p_cipher) not between 24 and 400
     or p_nonce is null or p_nonce !~ '^[A-Za-z0-9+/]{16}$' or p_key_version is null or p_key_version !~ '^v[0-9]{1,3}$' then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into target from public.user_profiles where user_id=p_counselor and organization_id=p_org and role='counselor' for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if target.counselor_status is distinct from 'active' then raise exception 'COUNSELOR_NOT_ACTIVE' using errcode='55000'; end if;
  select * into cur from public.counselor_temp_passwords where counselor_id=p_counselor for update;
  if found then
    -- 같은 발급을 다시 저장하는 재시도는 무해하다. p_issued_at은 Edge가 Auth를 바꾸기 직전에 정한 발급 시작 시각이며, 더 늦게 시작한 발급이 이미 저장됐거나
    -- 변경 뒤 늦게 도착한 오래된 발급은 받지 않는다(어긋나도 조회 때 Auth의 현재 발급과 비교하므로 오래된 비밀번호가 보이지는 않는다).
    if cur.state='active' and cur.issue_id=p_issue then
      return pg_catalog.jsonb_build_object('counselorId',p_counselor,'issueId',p_issue,'stored',true,'changed',false);
    end if;
    if (cur.state='active' and cur.issued_at is not null and p_issued_at<cur.issued_at)
       or (cur.state='changed' and p_issued_at<cur.changed_at) then
      raise exception 'STALE_ISSUE' using errcode='40001';
    end if;
    update public.counselor_temp_passwords set state='active',issue_id=p_issue,issued_at=p_issued_at,cipher=p_cipher,nonce=p_nonce,
      key_version=p_key_version,changed_at=null,updated_at=pg_catalog.now() where counselor_id=p_counselor;
  else
    insert into public.counselor_temp_passwords(counselor_id,organization_id,state,issue_id,issued_at,cipher,nonce,key_version)
    values(p_counselor,p_org,'active',p_issue,p_issued_at,p_cipher,p_nonce,p_key_version);
  end if;
  return pg_catalog.jsonb_build_object('counselorId',p_counselor,'issueId',p_issue,'stored',true,'changed',true);
end;
$body$;

-- ---------------------------------------------------------------- 4. 조회용 읽기(암호문은 활성 계정의 유효 행에만 반환)
create function public.secondcareer_read_counselor_temp_password_v1(p_actor uuid,p_org uuid,p_counselor uuid)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  target public.user_profiles%rowtype;
  cur public.counselor_temp_passwords%rowtype;
  have boolean;
begin
  if p_actor is null or p_org is null or p_counselor is null then raise exception 'INVALID_REQUEST' using errcode='22023'; end if;
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into target from public.user_profiles where user_id=p_counselor and organization_id=p_org and role='counselor' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into cur from public.counselor_temp_passwords where counselor_id=p_counselor;
  have:=found;
  return pg_catalog.jsonb_build_object('counselorId',p_counselor,'status',target.counselor_status,
    'state',case when not have then 'none' else cur.state end,
    'issueId',case when have and cur.state='active' then cur.issue_id end,
    'issuedAt',case when have and cur.state='active' then cur.issued_at end,
    'cipher',case when have and cur.state='active' and target.counselor_status='active' then cur.cipher end,
    'nonce',case when have and cur.state='active' and target.counselor_status='active' then cur.nonce end,
    'keyVersion',case when have and cur.state='active' and target.counselor_status='active' then cur.key_version end);
end;
$body$;

-- ---------------------------------------------------------------- 5. 조회 결과 기록(비밀번호를 돌려주기 전에 반드시 성공해야 한다)
-- result='revealed'는 같은 트랜잭션에서 상담사 활성·행 상태·발급 식별자를 다시 확인한다. 하나라도 어긋나면 'revealed'를 기록하지 않고
-- 실제 사유를 기록하며 allowed=false를 돌려준다(Edge는 이때 비밀번호를 반환하지 않는다).
create function public.secondcareer_record_temp_password_view_v1(p_actor uuid,p_org uuid,p_counselor uuid,p_issue uuid,p_result text)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  target public.user_profiles%rowtype;
  cur public.counselor_temp_passwords%rowtype;
  have boolean;
  eff text:=p_result;
begin
  if p_actor is null or p_org is null or p_counselor is null or p_result is null
     or p_result not in ('revealed','not_issued','changed','stale','inactive','failed') then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from public.user_profiles where user_id=p_actor and organization_id=p_org and role='admin' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select * into target from public.user_profiles where user_id=p_counselor and organization_id=p_org and role='counselor' for share;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if p_result='revealed' then
    select * into cur from public.counselor_temp_passwords where counselor_id=p_counselor;
    have:=found;
    if target.counselor_status is distinct from 'active' then eff:='inactive';
    elsif not have then eff:='not_issued';
    elsif cur.state='changed' then eff:='changed';
    elsif p_issue is null or cur.issue_id is distinct from p_issue then eff:='stale';
    end if;
  end if;
  insert into public.counselor_temp_password_events(organization_id,counselor_id,actor_id,issue_id,result)
  values(p_org,p_counselor,p_actor,p_issue,eff);
  return pg_catalog.jsonb_build_object('recorded',true,'result',eff,'allowed',eff='revealed');
end;
$body$;

-- ---------------------------------------------------------------- 6. 폐기
-- 두 사유 모두 p_issue(폐기 대상 발급 식별자)가 필수이며, 행의 현재 발급 식별자와 같을 때만 암호문을 건드린다. 호출 시점이 늦어져 그 사이 재발급된
-- 새 암호문(다른 발급 식별자)은 어떤 경우에도 지우거나 변경 완료로 바꾸지 않는다(applied=false).
-- reason='changed': 상담사가 직접 변경했다(비밀번호 변경 경로). p_at은 Edge가 Auth를 바꾸기 직전에 잰 시각이며 changed_at에 기록한다(저장 RPC의 p_issued_at과
--   같은 시계라서 서로 비교할 수 있다). 행이 없던 기존 계정은 변경 완료 행을 새로 만든다. 이미 변경 완료면 더 늦은 시각만 남긴다.
-- reason='stale': Auth의 현재 발급과 어긋난 암호문의 정리(p_issue와 같은 발급의 활성 행만 삭제, 더 최신 행은 건드리지 않는다). p_at은 쓰지 않는다.
create function public.secondcareer_discard_counselor_temp_password_v1(p_org uuid,p_counselor uuid,p_reason text,p_issue uuid,p_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $body$
declare
  deleted_rows integer;
  cur public.counselor_temp_passwords%rowtype;
begin
  if p_org is null or p_counselor is null or p_reason is null or p_reason not in ('changed','stale') or p_issue is null
     or (p_reason='changed' and (p_at is null or p_at>pg_catalog.now()+interval '5 minutes')) then
    raise exception 'INVALID_REQUEST' using errcode='22023';
  end if;
  perform 1 from public.user_profiles where user_id=p_counselor and organization_id=p_org and role='counselor' for update;
  if not found then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if p_reason='changed' then
    select * into cur from public.counselor_temp_passwords where counselor_id=p_counselor for update;
    if not found then
      insert into public.counselor_temp_passwords(counselor_id,organization_id,state,changed_at) values(p_counselor,p_org,'changed',p_at);
      return pg_catalog.jsonb_build_object('counselorId',p_counselor,'state','changed','applied',true);
    end if;
    if cur.state='changed' then
      update public.counselor_temp_passwords set changed_at=greatest(cur.changed_at,p_at),updated_at=pg_catalog.now() where counselor_id=p_counselor;
      return pg_catalog.jsonb_build_object('counselorId',p_counselor,'state','changed','applied',true);
    end if;
    if cur.issue_id is distinct from p_issue then
      -- a newer (or different) issue owns the row now: this request is late and must not touch it
      return pg_catalog.jsonb_build_object('counselorId',p_counselor,'state','active','applied',false);
    end if;
    update public.counselor_temp_passwords set state='changed',issue_id=null,issued_at=null,cipher=null,nonce=null,key_version=null,
      changed_at=p_at,updated_at=pg_catalog.now() where counselor_id=p_counselor;
    return pg_catalog.jsonb_build_object('counselorId',p_counselor,'state','changed','applied',true);
  end if;
  delete from public.counselor_temp_passwords where counselor_id=p_counselor and state='active' and issue_id=p_issue;
  get diagnostics deleted_rows=row_count;
  return pg_catalog.jsonb_build_object('counselorId',p_counselor,'state','none','deleted',deleted_rows,'applied',deleted_rows>0);
end;
$body$;

-- ---------------------------------------------------------------- 7. 계정 삭제 시 같은 트랜잭션에서 폐기
create function public.secondcareer_temp_password_on_delete() returns trigger
language plpgsql security definer set search_path='' as $body$
begin
  if new.role='counselor' and new.counselor_status='deleted' and old.counselor_status is distinct from 'deleted' then
    delete from public.counselor_temp_passwords where counselor_id=new.user_id;
  end if;
  return null;
end;
$body$;
create trigger secondcareer_temp_password_on_delete after update of counselor_status on public.user_profiles
  for each row execute function public.secondcareer_temp_password_on_delete();

-- ---------------------------------------------------------------- 8. 권한(함수는 service_role만 실행)
revoke all on function public.secondcareer_store_counselor_temp_password_v1(uuid,uuid,uuid,uuid,timestamptz,text,text,text) from public,anon,authenticated;
revoke all on function public.secondcareer_read_counselor_temp_password_v1(uuid,uuid,uuid) from public,anon,authenticated;
revoke all on function public.secondcareer_record_temp_password_view_v1(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz) from public,anon,authenticated;
revoke all on function public.secondcareer_temp_password_on_delete() from public,anon,authenticated,service_role;
grant execute on function public.secondcareer_store_counselor_temp_password_v1(uuid,uuid,uuid,uuid,timestamptz,text,text,text) to service_role;
grant execute on function public.secondcareer_read_counselor_temp_password_v1(uuid,uuid,uuid) to service_role;
grant execute on function public.secondcareer_record_temp_password_view_v1(uuid,uuid,uuid,uuid,text) to service_role;
grant execute on function public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz) to service_role;

-- 적용 직후 자체 점검(실패하면 전체 롤백).
do $post$
declare fn regprocedure; tbl text; grantee text; priv text; col text;
begin
  foreach fn in array array[
    'public.secondcareer_store_counselor_temp_password_v1(uuid,uuid,uuid,uuid,timestamptz,text,text,text)'::regprocedure,
    'public.secondcareer_read_counselor_temp_password_v1(uuid,uuid,uuid)'::regprocedure,
    'public.secondcareer_record_temp_password_view_v1(uuid,uuid,uuid,uuid,text)'::regprocedure,
    'public.secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz)'::regprocedure]
  loop
    if exists(select 1 from pg_catalog.pg_proc p,pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
              where p.oid=fn and a.grantee=0 and a.privilege_type='EXECUTE')
       or pg_catalog.has_function_privilege('anon',fn,'EXECUTE') or pg_catalog.has_function_privilege('authenticated',fn,'EXECUTE') then
      raise exception 'C03_POST_CHECK_FAILED: client roles or PUBLIC can execute %',fn;
    end if;
    if not pg_catalog.has_function_privilege('service_role',fn,'EXECUTE') then
      raise exception 'C03_POST_CHECK_FAILED: service_role cannot execute %',fn;
    end if;
    if not (select prosecdef from pg_catalog.pg_proc where oid=fn)
       or (select proconfig from pg_catalog.pg_proc where oid=fn) is distinct from array['search_path=""'] then
      raise exception 'C03_POST_CHECK_FAILED: % must be SECURITY DEFINER with an empty search_path',fn;
    end if;
  end loop;
  if exists(select 1 from pg_catalog.pg_class c where c.oid in ('public.counselor_temp_passwords'::regclass,'public.counselor_temp_password_events'::regclass) and not c.relrowsecurity)
     or exists(select 1 from pg_catalog.pg_policy where polrelid in ('public.counselor_temp_passwords'::regclass,'public.counselor_temp_password_events'::regclass)) then
    raise exception 'C03_POST_CHECK_FAILED: RLS must be enabled without policies';
  end if;
  -- 권한은 하나씩 확인한다(has_*_privilege에 목록을 주면 "하나라도 있으면 true"라서 개별 누락을 가린다).
  -- 클라이언트 역할: 두 표 모두 어떤 권한도 없어야 한다. service_role: 암호문 표는 허용 열의 SELECT뿐, 이력 표는 SELECT뿐.
  foreach tbl in array array['public.counselor_temp_passwords','public.counselor_temp_password_events']
  loop
    foreach grantee in array array['anon','authenticated']
    loop
      foreach priv in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']
      loop
        if pg_catalog.has_table_privilege(grantee,tbl,priv) then
          raise exception 'C03_POST_CHECK_FAILED: % has % on %',grantee,priv,tbl;
        end if;
      end loop;
    end loop;
    foreach priv in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']
    loop
      if pg_catalog.has_table_privilege('service_role',tbl,priv) then
        raise exception 'C03_POST_CHECK_FAILED: service_role has % on %',priv,tbl;
      end if;
    end loop;
  end loop;
  if pg_catalog.has_table_privilege('service_role','public.counselor_temp_passwords','SELECT') then
    raise exception 'C03_POST_CHECK_FAILED: service_role has table-wide SELECT on counselor_temp_passwords (only column grants are allowed)';
  end if;
  foreach col in array array['cipher','nonce','key_version']
  loop
    foreach priv in array array['SELECT','INSERT','UPDATE','REFERENCES']
    loop
      if pg_catalog.has_column_privilege('service_role','public.counselor_temp_passwords',col,priv)
         or pg_catalog.has_column_privilege('anon','public.counselor_temp_passwords',col,priv)
         or pg_catalog.has_column_privilege('authenticated','public.counselor_temp_passwords',col,priv) then
        raise exception 'C03_POST_CHECK_FAILED: % privilege on column % is open',priv,col;
      end if;
    end loop;
  end loop;
  if not pg_catalog.has_table_privilege('service_role','public.counselor_temp_password_events','SELECT')
     or not pg_catalog.has_column_privilege('service_role','public.counselor_temp_passwords','state','SELECT') then
    raise exception 'C03_POST_CHECK_FAILED: service_role lost the reviewed read access';
  end if;
end
$post$;
commit;
