-- 6-C2-1 상담사 개인정보(연락처·실제 이메일) 저장 + 개인정보·프로필·로그인 ID·완료 상태의 단일 트랜잭션 등록.
-- 상태: 작성만 했다. 실제 DB(테스트·운영)에는 적용하지 않았고 승인 전 실행하지 않는다.
-- 정책 기준: docs/step6-workflow.md D6-04~06, docs/database-design.md C-01.
--
-- 적용 순서(요약, 상세는 database-design.md C-01):
--   1) supabase/checks/c01-counselor-details-preflight.sql (읽기 전용) 결과 검토
--   2) 격리 시험 DB 또는 승인된 테스트 환경에서 이 파일 실행 -> supabase/checks/c01-counselor-details-verify.sql
--   3) 통과 후 운영 적용은 별도 승인. 후속 Edge는 DB 적용·검증 뒤에 배포한다.
-- 복구: supabase/proposals/c01-counselor-details.rollback.sql (개인정보가 담긴 행은 삭제하지 않는다).
--
-- 호환성(추가만 한다. 기존 데이터·권한·함수를 삭제·변경·확대하지 않는다):
--   * 기존 secondcareer_complete_counselor_registration(uuid,uuid,text)는 건드리지 않는다. 운영 본문을 원문으로
--     확인하지 못했으므로(MD5 참고만) CREATE OR REPLACE로 덮어쓰지 않고, 같은 인자의 _v2를 새로 만든다.
--   * 기존 예약 행·기존 계정(개인정보 없음)은 그대로 유효하다. 새 열은 NULL/false 기본값이다.
--   * 연락처가 있는 예약을 옛 RPC가 완료 처리하려 하면 CHECK 제약이 거부하므로 개인정보가 누락된 채 완료될 수 없다.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog;

-- ---------------------------------------------------------------- 0. 전제 확인(하나라도 다르면 중단)
do $check$
begin
  if pg_catalog.to_regclass('public.counselor_registration_requests') is null
     or pg_catalog.to_regclass('public.user_profiles') is null
     or pg_catalog.to_regclass('public.server_login_lookup') is null then
    raise exception 'C01_REVIEW_REQUIRED: existing counselor issuance tables are required';
  end if;
  if pg_catalog.to_regprocedure('public.secondcareer_complete_counselor_registration(uuid,uuid,text)') is null
     or pg_catalog.to_regprocedure('secondcareer_company_private.auth_matches(uuid,text,uuid,boolean)') is null then
    raise exception 'C01_REVIEW_REQUIRED: existing completion RPC and Auth helper are required';
  end if;
  if pg_catalog.to_regclass('public.counselor_details') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)') is not null
     or pg_catalog.to_regprocedure('public.secondcareer_counselor_details_guard()') is not null then
    raise exception 'C01_REVIEW_REQUIRED: object already exists';
  end if;
  if exists(select 1 from pg_catalog.pg_attribute
      where attrelid='public.counselor_registration_requests'::regclass and not attisdropped
        and attname in ('contact_phone','contact_email','contact_provided')) then
    raise exception 'C01_REVIEW_REQUIRED: request table already has contact columns';
  end if;
  -- 요청 표가 검토한 형태(필수 열)인지 확인한다.
  if (select count(*) from pg_catalog.pg_attribute
      where attrelid='public.counselor_registration_requests'::regclass and not attisdropped
        and attname in ('id','actor_user_id','organization_id','login_id','display_name','status','auth_user_id','created_at'))<>8 then
    raise exception 'C01_REVIEW_REQUIRED: request table columns differ from the reviewed definition';
  end if;
  if not pg_catalog.has_function_privilege('service_role','public.secondcareer_complete_counselor_registration(uuid,uuid,text)','EXECUTE')
     or pg_catalog.has_function_privilege('anon','public.secondcareer_complete_counselor_registration(uuid,uuid,text)','EXECUTE')
     or pg_catalog.has_function_privilege('authenticated','public.secondcareer_complete_counselor_registration(uuid,uuid,text)','EXECUTE') then
    raise exception 'C01_REVIEW_REQUIRED: completion RPC permissions differ from the reviewed contract';
  end if;
  if not exists(select 1 from pg_catalog.pg_class where oid='public.user_profiles'::regclass and relrowsecurity) then
    raise exception 'C01_REVIEW_REQUIRED: user_profiles must have RLS enabled';
  end if;
end
$check$;

-- ---------------------------------------------------------------- 1. 같은 조직 counselor 1:1 연결을 위한 복합 유일 제약
-- 기존 user_id 기본키의 상위집합이라 위반 행이 있을 수 없고 데이터는 바뀌지 않는다(다른 제안 SQL도 같은 이름 사용).
do $uniq$
declare found_name name;
begin
  select c.conname into found_name from pg_catalog.pg_constraint c
   where c.conrelid='public.user_profiles'::regclass and c.contype in ('u','p')
     and (select array_agg(a.attname::text order by a.attname) from pg_catalog.pg_attribute a
           where a.attrelid=c.conrelid and a.attnum=any(c.conkey))=array['organization_id','role','user_id'];
  if found_name is null then
    if exists(select 1 from pg_catalog.pg_constraint where conrelid='public.user_profiles'::regclass and conname='user_profiles_org_user_role_unique') then
      raise exception 'C01_REVIEW_REQUIRED: constraint name taken with a different definition';
    end if;
    alter table public.user_profiles add constraint user_profiles_org_user_role_unique unique(organization_id,user_id,role);
  end if;
end
$uniq$;

-- ---------------------------------------------------------------- 2. counselor_details (연락처·실제 이메일)
-- 실제 이메일(contact_email)은 Auth 내부 인증용 이메일(server_login_lookup.internal_email, sp-<해시>@accounts.example.invalid)과
-- 별개이며 로그인·Auth에 쓰지 않는다. 향후 추출 항목은 같은 표에 NULL 허용 열을 마이그레이션으로 추가한다(자유 JSON 열 없음).
create table public.counselor_details(
  user_id uuid primary key,
  organization_id uuid not null,
  role text not null default 'counselor' constraint counselor_details_role_check check(role='counselor'),
  phone text constraint counselor_details_phone_check check(phone ~ '^\+?[0-9]{8,15}$'),
  contact_email text constraint counselor_details_contact_email_check check(char_length(contact_email)<=254 and contact_email=pg_catalog.lower(contact_email)
    and contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  source_request_id uuid unique references public.counselor_registration_requests(id) on update restrict on delete restrict,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint counselor_details_profile_fk foreign key(organization_id,user_id,role)
    references public.user_profiles(organization_id,user_id,role) on update restrict on delete restrict
);
comment on table public.counselor_details is '상담사 연락처·실제 이메일(개인정보). service_role 전용, 삭제 권한 없음. 인증용 이메일과 분리.';
comment on column public.counselor_details.contact_email is '실제 연락용 이메일(소문자 정규화). Auth 로그인·내부 인증용 이메일과 무관.';

create function public.secondcareer_counselor_details_guard() returns trigger
language plpgsql security invoker set search_path='' as $guard$
begin
  if new.user_id<>old.user_id or new.organization_id<>old.organization_id or new.role<>old.role
     or new.source_request_id is distinct from old.source_request_id or new.created_at<>old.created_at then
    raise exception 'IMMUTABLE_COLUMN';
  end if;
  new.updated_at:=pg_catalog.now();
  return new;
end
$guard$;
revoke all on function public.secondcareer_counselor_details_guard() from public,anon,authenticated,service_role;
create trigger counselor_details_guard before update on public.counselor_details
  for each row execute function public.secondcareer_counselor_details_guard();

alter table public.counselor_details enable row level security;
-- 정책을 만들지 않는다: anon·authenticated는 RLS로 전부 거부, service_role은 RLS를 우회하므로 서버·RPC의 조직·역할 검증이 필수다.
revoke all on table public.counselor_details from public,anon,authenticated,service_role;
grant select,insert on table public.counselor_details to service_role;
grant update(phone,contact_email) on table public.counselor_details to service_role;   -- 기본정보 수정용. DELETE 없음.

-- ---------------------------------------------------------------- 3. 발급 요청 표 확장(예약 시점의 개인정보 임시 보관)
-- 개인정보는 Auth 호출 전에 예약 행에 남아야 결과 불명확 시 같은 요청으로 이어갈 수 있다. 완료되면 같은 트랜잭션에서 NULL로 지워
-- counselor_details와 중복 보관하지 않는다(CHECK가 완료 행의 개인정보 잔존을 막는다).
alter table public.counselor_registration_requests
  add column contact_phone text constraint counselor_registration_requests_contact_phone_check check(contact_phone ~ '^\+?[0-9]{8,15}$'),
  add column contact_email text constraint counselor_registration_requests_contact_email_check check(char_length(contact_email)<=254 and contact_email=pg_catalog.lower(contact_email)
    and contact_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  add column contact_provided boolean not null default false,
  add constraint counselor_registration_requests_contact_state_check check(
    (status='pending' and contact_provided=(contact_phone is not null or contact_email is not null))
    or (status='complete' and contact_phone is null and contact_email is null));
comment on column public.counselor_registration_requests.contact_phone is '완료 전까지만 보관, 완료 시 NULL(counselor_details로 이동).';
comment on column public.counselor_registration_requests.contact_email is '완료 전까지만 보관, 완료 시 NULL(counselor_details로 이동).';
-- 기존 table grant(service_role select/insert/update)는 새 열에도 적용된다. anon·authenticated는 기존대로 권한 없음(아래 검증).

-- ---------------------------------------------------------------- 4. 등록 완료 RPC v2 (프로필·로그인 ID·개인정보·완료 상태를 한 트랜잭션으로)
-- 호출 계약은 기존 RPC와 같은 3개 인자. 반환은 기존 키(counselorId, loginId)에 contactSaved만 추가한다.
create function public.secondcareer_complete_counselor_registration_v2(request_id uuid,new_user_id uuid,new_internal_email text)
returns jsonb language plpgsql security invoker set search_path='' as $rpc$
declare
  r public.counselor_registration_requests%rowtype;
begin
  select * into strict r from public.counselor_registration_requests where id=request_id for update;
  perform 1 from public.user_profiles p where p.user_id=r.actor_user_id
    and p.organization_id=r.organization_id and p.role='admin' for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if new_internal_email is distinct from ('sp-'||pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(r.login_id,'UTF8')),'hex')||'@accounts.example.invalid')
    or secondcareer_company_private.auth_matches(new_user_id,new_internal_email,request_id,r.status='pending') is not true then
    raise exception 'AUTH_CONTRACT_MISMATCH';
  end if;
  if r.status='complete' then
    if r.auth_user_id is distinct from new_user_id or not exists(
      select 1 from public.user_profiles p join public.server_login_lookup l on l.user_id=p.user_id
      where p.user_id=new_user_id and p.organization_id=r.organization_id and p.role='counselor'
        and p.display_name=r.display_name and l.login_id=r.login_id and l.internal_email=new_internal_email
    ) or (select pg_catalog.count(*) from public.counselor_details d
          where d.source_request_id=r.id and d.user_id=new_user_id and d.organization_id=r.organization_id)
         <> (case when r.contact_provided then 1 else 0 end) then
      raise exception 'COMPLETION_CONFLICT';
    end if;
  else
    if r.status<>'pending' then raise exception 'COMPLETION_CONFLICT'; end if;
    insert into public.user_profiles(user_id,organization_id,role,display_name)
      values(new_user_id,r.organization_id,'counselor',r.display_name);
    insert into public.server_login_lookup(user_id,login_id,internal_email)
      values(new_user_id,r.login_id,new_internal_email);
    if r.contact_provided then
      insert into public.counselor_details(user_id,organization_id,phone,contact_email,source_request_id)
        values(new_user_id,r.organization_id,r.contact_phone,r.contact_email,r.id);
    end if;
    update public.counselor_registration_requests
       set status='complete',auth_user_id=new_user_id,contact_phone=null,contact_email=null where id=request_id;
  end if;
  return jsonb_build_object('counselorId',new_user_id,'loginId',r.login_id,'contactSaved',r.contact_provided);
end
$rpc$;
revoke all on function public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text) to service_role;

-- ---------------------------------------------------------------- 5. 적용 직후 자체 점검(실패하면 전체 롤백)
-- 복수 권한은 has_*_privilege에 묶어 넣지 않고 하나씩 검사한다(묶으면 하나라도 있으면 true가 된다).
-- PUBLIC 권한은 has_*_privilege가 아니라 ACL(grantee=0)로 확인한다. 기본 ACL(NULL)은 acldefault로 풀어서 본다.
do $post$
declare
  priv text; col text; rl text;
  tbl regclass; fn regprocedure;
begin
  foreach tbl in array array['public.counselor_details'::regclass,'public.counselor_registration_requests'::regclass] loop
    -- PUBLIC: 표 ACL과 열 ACL 모두 비어 있어야 한다.
    if exists(select 1 from pg_catalog.pg_class c,pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a
              where c.oid=tbl and a.grantee=0)
       or exists(select 1 from pg_catalog.pg_attribute t,pg_catalog.aclexplode(t.attacl) a
              where t.attrelid=tbl and t.attacl is not null and a.grantee=0) then
      raise exception 'C01_POST_CHECK_FAILED: PUBLIC holds privileges on %',tbl;
    end if;
  end loop;
  if not (select relrowsecurity from pg_catalog.pg_class where oid='public.counselor_details'::regclass) then
    raise exception 'C01_POST_CHECK_FAILED: RLS is off on counselor_details';
  end if;
  -- anon·authenticated: counselor_details 표 권한과 개인정보 열 권한을 하나씩, 요청 표의 새 개인정보 열도 하나씩.
  foreach rl in array array['anon','authenticated'] loop
    foreach priv in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
      if pg_catalog.has_table_privilege(rl,'public.counselor_details',priv) then
        raise exception 'C01_POST_CHECK_FAILED: % has % on counselor_details',rl,priv;
      end if;
    end loop;
    foreach col in array array['phone','contact_email','user_id','organization_id'] loop
      foreach priv in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
        if pg_catalog.has_column_privilege(rl,'public.counselor_details',col,priv) then
          raise exception 'C01_POST_CHECK_FAILED: % has column % on counselor_details.%',rl,priv,col;
        end if;
      end loop;
    end loop;
    foreach col in array array['contact_phone','contact_email','contact_provided'] loop
      foreach priv in array array['SELECT','INSERT','UPDATE','REFERENCES'] loop
        if pg_catalog.has_column_privilege(rl,'public.counselor_registration_requests',col,priv) then
          raise exception 'C01_POST_CHECK_FAILED: % has column % on counselor_registration_requests.%',rl,priv,col;
        end if;
      end loop;
    end loop;
  end loop;
  -- service_role 최소 권한: 표는 SELECT·INSERT만, 열 UPDATE는 phone·contact_email만.
  foreach priv in array array['UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
    if pg_catalog.has_table_privilege('service_role','public.counselor_details',priv) then
      raise exception 'C01_POST_CHECK_FAILED: service_role has table-level % on counselor_details',priv;
    end if;
  end loop;
  foreach priv in array array['SELECT','INSERT'] loop
    if not pg_catalog.has_table_privilege('service_role','public.counselor_details',priv) then
      raise exception 'C01_POST_CHECK_FAILED: service_role lacks % on counselor_details',priv;
    end if;
  end loop;
  foreach col in array array['user_id','organization_id','role','source_request_id','created_at','updated_at'] loop
    if pg_catalog.has_column_privilege('service_role','public.counselor_details',col,'UPDATE') then
      raise exception 'C01_POST_CHECK_FAILED: service_role can update counselor_details.%',col;
    end if;
  end loop;
  foreach col in array array['phone','contact_email'] loop
    if not pg_catalog.has_column_privilege('service_role','public.counselor_details',col,'UPDATE') then
      raise exception 'C01_POST_CHECK_FAILED: service_role cannot update counselor_details.%',col;
    end if;
  end loop;
  -- 함수: PUBLIC은 ACL로, anon·authenticated는 개별로, service_role은 v2 실행만.
  foreach fn in array array['public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)'::regprocedure,
                            'public.secondcareer_counselor_details_guard()'::regprocedure] loop
    if exists(select 1 from pg_catalog.pg_proc p,pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
              where p.oid=fn and a.grantee=0 and a.privilege_type='EXECUTE')
       or pg_catalog.has_function_privilege('anon',fn,'EXECUTE') or pg_catalog.has_function_privilege('authenticated',fn,'EXECUTE') then
      raise exception 'C01_POST_CHECK_FAILED: client roles or PUBLIC can execute %',fn;
    end if;
  end loop;
  if not pg_catalog.has_function_privilege('service_role','public.secondcareer_complete_counselor_registration_v2(uuid,uuid,text)','EXECUTE')
     or pg_catalog.has_function_privilege('service_role','public.secondcareer_counselor_details_guard()','EXECUTE') then
    raise exception 'C01_POST_CHECK_FAILED: service_role function privileges differ from the reviewed contract';
  end if;
end
$post$;
commit;
