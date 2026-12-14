-- STEP 4 제안(B-01): 로그인 없는 사후진단 — 사전진단 식별정보 일치 기반 자동 매칭
--
-- 상태: 작성만 했다. 적용·실행·검증하지 않았다. 마이그레이션이 아니다(supabase/migrations 에 두지 않는다).
--       실제 DB 적용과 사후 링크 활성화는 별도 승인 후 격리 환경에서 먼저 검증한다.
--
-- 정책(docs/decisions.md 2026-12-14, docs/security-architecture.md STEP 4):
--   - 문자·이메일 인증, 인증번호, 외부 발송 서비스를 쓰지 않는다. 신규 개인정보도 수집하지 않는다.
--   - 사후설문에 입력한 이름·연락처·생년월일을, 사전진단 최종 제출 기록(assessments phase='pre', status='submitted')의
--     answers.reg 와 서버(이 함수)에서 비교한다. 정규화 후 정확히 1건일 때만 기존 participant_id 에 연결한다.
--   - 공용 링크=링크 조직, 고객사 링크=조직+고객사, 프로젝트 링크=조직+고객사+프로젝트 범위에서만 찾는다.
--   - 없음·복수 후보·연락처 변경은 자동 매칭하지 않는다. 응답은 항상 MATCH_FAILED 하나라서 구별되지 않는다.
--   - 시도 횟수 제한: 연락처 기준 1시간 5회, 이름+생년월일 기준 1시간 5회, 링크 전체 1시간 300회, 링크 분당 600회.
--   - 매칭 성공 시 이 사후진단에만 유효한 세션(post_link_sessions)을 만든다. 쓰기마다 링크·대상·자격을 다시 검증한다.
--   - 이것은 본인 소유 확인이 아니라 개인정보 일치 기반 식별이다(전화번호 소유 증명 없음).
--
-- 적용 순서: (1) 이 파일 → (2) Edge secondcareer-public-post 배포(환경변수 SECONDCAREER_POST_LINK_ENABLED 는 끈 상태)
--           → (3) 격리 환경 검증 → (4) 별도 승인 후 사후 링크 생성·활성화.
-- 이 파일은 사후 링크를 만들거나 활성화하지 않는다. 사후 링크는 관리자 링크 API 에서 계속 만들 수 없다.
--
-- 전제(미검증, 적용 전 supabase/checks/readonly-catalog-check.sql 로 확인):
--   assessments(participant_id, phase) UNIQUE, status='submitted' 이면 submitted_at NOT NULL,
--   participants.project_id·company_id 존재(A-01/A-02 적용), public_intake_links.phase/company_id/project_id(A-03 적용).

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

do $preflight$
begin
  if pg_catalog.to_regclass('public.public_intake_links') is null
     or pg_catalog.to_regclass('public.participants') is null
     or pg_catalog.to_regclass('public.assessments') is null then
    raise exception 'B01_PREREQUISITE_MISSING: base tables';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
       and table_name = 'public_intake_links' and column_name in ('phase', 'company_id', 'project_id') having count(*) = 3) then
    raise exception 'B01_PREREQUISITE_MISSING: A-03 link columns (apply a03 first)';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
       and table_name = 'participants' and column_name in ('company_id', 'project_id') having count(*) = 2) then
    raise exception 'B01_PREREQUISITE_MISSING: participants classification columns (apply a01/a02 first)';
  end if;
end;
$preflight$;

-- A-03 은 사후 링크가 활성화되지 못하게 막았다. 이 제약만 푼다. 활성화는 Edge 환경변수와 관리자 승인이 따로 막는다.
alter table public.public_intake_links drop constraint if exists public_intake_links_post_disabled;

-- 사전 정규화 키. 이름: NFC·공백 제거·소문자, 연락처: 숫자만, 생년월일: 그대로(YYYY-MM-DD).
-- supabase/functions/secondcareer-assessment/shared/post-identity.ts 와 같은 규칙이다(바꾸면 함께 바꾼다).
create function public.secondcareer_identity_key(p_name text, p_phone text, p_birth text) returns text
language sql immutable parallel safe set search_path = '' as $key$
  select pg_catalog.lower(pg_catalog.regexp_replace(normalize(coalesce(p_name, ''), nfc), '[[:space:]\u00a0\u3000]', '', 'g'))
    || '|' || pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
    || '|' || pg_catalog.btrim(coalesce(p_birth, ''));
$key$;
revoke all on function public.secondcareer_identity_key(text, text, text) from public, anon, authenticated;
grant execute on function public.secondcareer_identity_key(text, text, text) to service_role;

create table public.post_link_sessions (
  id uuid primary key,
  link_id uuid not null references public.public_intake_links(id),
  participant_id uuid not null references public.participants(id),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  version bigint not null default 0 check (version >= 0),
  -- 마지막으로 확인한 assessments(post).updated_at. NULL 은 사후 행이 아직 없다는 뜻. 다른 세션·로그인 경로의 변경을 충돌로 잡는다.
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  check ((status = 'submitted') = (submitted_at is not null))
);
create index post_link_sessions_participant_idx on public.post_link_sessions(participant_id);
create index post_link_sessions_link_idx on public.post_link_sessions(link_id);

create table public.post_link_requests (
  session_id uuid not null references public.post_link_sessions(id),
  request_id uuid not null,
  fingerprint text not null,
  primary key (session_id, request_id)
);

-- 매칭 시도 제한. subject 는 서버 비밀값을 섞은 SHA-256 이라 원문 개인정보를 담지 않는다.
create table public.post_link_limits (
  link_id uuid not null references public.public_intake_links(id),
  bucket timestamptz not null,
  kind text not null check (kind in ('all', 'match', 'link_match')),
  subject text not null default '',
  hits integer not null,
  primary key (link_id, bucket, kind, subject)
);

alter table public.post_link_sessions enable row level security;
alter table public.post_link_requests enable row level security;
alter table public.post_link_limits enable row level security;
revoke all on public.post_link_sessions, public.post_link_requests, public.post_link_limits from public, anon, authenticated;
grant select, insert, update on public.post_link_sessions, public.post_link_requests, public.post_link_limits to service_role;

create function public.secondcareer_post_link_v1(
  p_action text, p_link uuid, p_session uuid, p_hash text, p_request uuid, p_fingerprint text,
  p_version bigint, p_key text, p_subject_phone text, p_subject_identity text, p_answers jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $post$
declare
  l public.public_intake_links%rowtype;
  s public.post_link_sessions%rowtype;
  part public.participants%rowtype;
  post_row public.assessments%rowtype;
  old_fingerprint text;
  hits_now integer;
  ts timestamptz := pg_catalog.clock_timestamp();
  now_ts timestamptz;
  candidates uuid[];
begin
  if p_action is null or p_action not in ('match', 'read', 'draft', 'submit', 'status')
     or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_session is null then
    return pg_catalog.jsonb_build_object('error', 'NOT_FOUND');
  end if;
  -- 링크는 매 요청마다 확인한다: 사후 링크, 활성, 만료 전. 비활성·만료 링크는 기존 초안을 지우지 않고 접근만 막는다.
  select * into l from public.public_intake_links
    where id = p_link and phase = 'post' and enabled and (expires_at is null or expires_at > ts) for share;
  if not found then return pg_catalog.jsonb_build_object('error', 'NOT_FOUND'); end if;

  insert into public.post_link_limits values (p_link, pg_catalog.date_trunc('minute', ts), 'all', '', 1)
    on conflict (link_id, bucket, kind, subject) do update set hits = public.post_link_limits.hits + 1 returning hits into hits_now;
  if hits_now > 600 then return pg_catalog.jsonb_build_object('error', 'RATE_LIMITED'); end if;

  if p_action = 'match' then
    if p_key is null or p_subject_phone is null or p_subject_identity is null
       or p_subject_phone !~ '^[0-9a-f]{64}$' or p_subject_identity !~ '^[0-9a-f]{64}$' then
      return pg_catalog.jsonb_build_object('error', 'MATCH_FAILED');
    end if;
    -- 시도마다 센다(성공·실패 모두). 한 항목만 알아도 나머지를 대입하는 공격을 각각 막는다. 정상 반환이라 롤백되지 않는다.
    insert into public.post_link_limits values (p_link, pg_catalog.date_trunc('hour', ts), 'match', p_subject_phone, 1)
      on conflict (link_id, bucket, kind, subject) do update set hits = public.post_link_limits.hits + 1 returning hits into hits_now;
    if hits_now > 5 then return pg_catalog.jsonb_build_object('error', 'RATE_LIMITED'); end if;
    insert into public.post_link_limits values (p_link, pg_catalog.date_trunc('hour', ts), 'match', p_subject_identity, 1)
      on conflict (link_id, bucket, kind, subject) do update set hits = public.post_link_limits.hits + 1 returning hits into hits_now;
    if hits_now > 5 then return pg_catalog.jsonb_build_object('error', 'RATE_LIMITED'); end if;
    insert into public.post_link_limits values (p_link, pg_catalog.date_trunc('hour', ts), 'link_match', '', 1)
      on conflict (link_id, bucket, kind, subject) do update set hits = public.post_link_limits.hits + 1 returning hits into hits_now;
    if hits_now > 300 then return pg_catalog.jsonb_build_object('error', 'RATE_LIMITED'); end if;
  end if;

  begin
    if p_action = 'match' then
      -- 사전진단 최종 제출 기록만, 링크 범위 안에서만 찾는다. 후보 목록·개인정보·사전 결과는 어디에도 반환하지 않는다.
      select pg_catalog.array_agg(distinct a.participant_id) into candidates
        from public.assessments a join public.participants p on p.id = a.participant_id
        where a.phase = 'pre' and a.status = 'submitted'
          and p.organization_id = l.organization_id
          and (l.company_id is null or p.company_id = l.company_id)
          and (l.project_id is null or p.project_id = l.project_id)
          and public.secondcareer_identity_key(a.answers #>> '{reg,name}', a.answers #>> '{reg,phone}', a.answers #>> '{reg,birthDate}') = p_key;
      if candidates is null or pg_catalog.cardinality(candidates) <> 1 then
        return pg_catalog.jsonb_build_object('error', 'MATCH_FAILED');
      end if;
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(candidates[1]::text || ':post', 0));
      select * into post_row from public.assessments where participant_id = candidates[1] and phase = 'post' for update;
      if post_row.id is not null and post_row.status = 'submitted' then
        return pg_catalog.jsonb_build_object('error', 'ALREADY_SUBMITTED');
      end if;
      insert into public.post_link_sessions(id, link_id, participant_id, token_hash, seen_at, expires_at)
        values (p_session, p_link, candidates[1], p_hash, post_row.updated_at, least(ts + interval '24 hours', coalesce(l.expires_at, 'infinity')))
        on conflict (id) do nothing;
      select * into s from public.post_link_sessions
        where id = p_session and link_id = p_link and token_hash = p_hash and participant_id = candidates[1] and expires_at > ts for update;
      if not found then return pg_catalog.jsonb_build_object('error', 'NOT_FOUND'); end if;
      -- 다시 매칭하면 최신 초안 기준으로 맞춘다(다른 기기에서 이어쓰기).
      update public.post_link_sessions set seen_at = post_row.updated_at where id = s.id returning * into s;
      return pg_catalog.jsonb_build_object('status', 'draft', 'version', s.version, 'expiresAt', s.expires_at,
        'answers', case when post_row.id is not null then post_row.answers end);
    end if;

    -- 이하 read/draft/submit/status: 세션 + 링크 + 대상 + 자격을 매번 다시 확인한다.
    select * into s from public.post_link_sessions
      where id = p_session and link_id = p_link and token_hash = p_hash and expires_at > ts for update;
    if not found then return pg_catalog.jsonb_build_object('error', 'NOT_FOUND'); end if;
    select * into part from public.participants p
      where p.id = s.participant_id and p.organization_id = l.organization_id
        and (l.company_id is null or p.company_id = l.company_id)
        and (l.project_id is null or p.project_id = l.project_id);
    if not found then return pg_catalog.jsonb_build_object('error', 'NOT_FOUND'); end if;
    perform 1 from public.assessments where participant_id = s.participant_id and phase = 'pre' and status = 'submitted' for share;
    if not found then return pg_catalog.jsonb_build_object('error', 'NOT_FOUND'); end if;
    -- 같은 참여자의 사후 쓰기를 직렬화한다(post-submit.sql 과 같은 키).
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(s.participant_id::text || ':post', 0));
    select * into post_row from public.assessments where participant_id = s.participant_id and phase = 'post' for update;

    if p_action in ('draft', 'submit') then
      if p_request is null or p_fingerprint is null then return pg_catalog.jsonb_build_object('error', 'CONFLICT'); end if;
      select fingerprint into old_fingerprint from public.post_link_requests where session_id = s.id and request_id = p_request;
      if found then
        if old_fingerprint <> p_fingerprint then return pg_catalog.jsonb_build_object('error', 'REQUEST_REUSED'); end if;
        -- 같은 요청의 재시도: 현재 상태만 돌려준다. 다시 쓰지 않는다.
      else
        if post_row.id is not null and post_row.status = 'submitted' then
          -- 사전 1건당 사후 최종 제출 1건. 같은 내용의 재제출은 성공으로 돌려주되 새로 쓰지 않는다.
          if p_action = 'submit' and post_row.answers = p_answers then
            return pg_catalog.jsonb_build_object('status', 'submitted', 'version', s.version, 'expiresAt', s.expires_at, 'submittedAt', post_row.submitted_at);
          end if;
          return pg_catalog.jsonb_build_object('error', 'LOCKED');
        end if;
        if p_version is null or p_version <> s.version then return pg_catalog.jsonb_build_object('error', 'CONFLICT'); end if;
        if (post_row.id is null and s.seen_at is not null) or (post_row.id is not null and post_row.updated_at is distinct from s.seen_at) then
          return pg_catalog.jsonb_build_object('error', 'CONFLICT');
        end if;
        if pg_catalog.jsonb_typeof(p_answers) is distinct from 'object' or pg_catalog.jsonb_typeof(p_answers -> 'post') is distinct from 'array'
           or pg_catalog.jsonb_array_length(p_answers -> 'post') is distinct from 15 then
          raise exception 'invalid answers';
        end if;
        if p_action = 'submit' and not (p_answers -> 'sat') ?& array['q1','q2','q3a','q3b','q3c','q5fit','d32','d33','d34','d35','q7'] then
          raise exception 'incomplete answers';
        end if;
        now_ts := pg_catalog.date_trunc('milliseconds', pg_catalog.clock_timestamp());
        if post_row.id is not null then
          now_ts := greatest(now_ts, post_row.updated_at + interval '1 millisecond');
          update public.assessments
            set answers = p_answers, status = case when p_action = 'submit' then 'submitted' else 'draft' end,
                updated_at = now_ts, submitted_at = case when p_action = 'submit' then now_ts end
            where id = post_row.id returning * into post_row;
        else
          insert into public.assessments(participant_id, phase, status, answers, updated_at, submitted_at, schema_version)
            values (s.participant_id, 'post', case when p_action = 'submit' then 'submitted' else 'draft' end, p_answers, now_ts,
                    case when p_action = 'submit' then now_ts end, 'sp-assessment-1')
            returning * into post_row;
        end if;
        update public.post_link_sessions set version = version + 1, seen_at = post_row.updated_at,
            status = case when p_action = 'submit' then 'submitted' else 'draft' end,
            submitted_at = case when p_action = 'submit' then now_ts end
          where id = s.id returning * into s;
        insert into public.post_link_requests values (s.id, p_request, p_fingerprint);
      end if;
    end if;
    -- 응답은 상태만이다. 참여자 ID·사전 결과·개인정보는 담지 않는다. 임시저장 응답은 본인 사후 응답만 돌려준다.
    return pg_catalog.jsonb_build_object('status', case when post_row.id is not null and post_row.status = 'submitted' then 'submitted' else 'draft' end,
      'version', s.version, 'expiresAt', s.expires_at,
      'submittedAt', case when post_row.id is not null and post_row.status = 'submitted' then post_row.submitted_at end,
      'answers', case when p_action = 'read' and post_row.id is not null and post_row.status = 'draft' then post_row.answers end);
  exception when others then
    -- SQL 오류 내용과 개인정보를 돌려주지 않는다. 사후 행·세션·요청 기록은 함께 롤백된다(제한 횟수는 보존).
    return pg_catalog.jsonb_build_object('error', 'STORAGE_UNAVAILABLE');
  end;
end;
$post$;
revoke all on function public.secondcareer_post_link_v1(text, uuid, uuid, text, uuid, text, bigint, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.secondcareer_post_link_v1(text, uuid, uuid, text, uuid, text, bigint, text, text, text, jsonb) to service_role;

-- DB 수준 상담사 차단(REQ-C-010): 상담사는 Data API 로 사후 응답·사후 이력을 읽을 수 없다.
-- 제한(restrictive) 정책은 기존 허용 정책을 건드리지 않고 더 좁히기만 한다. 서버(service_role)는 RLS 를 우회하므로 영향이 없다.
-- 앱은 /rest/v1 을 호출하지 않는다(Edge 와 Auth 만 사용). 관리자 비교도 Edge(service_role)에서만 읽는다.
drop policy if exists assessments_post_server_only on public.assessments;
create policy assessments_post_server_only on public.assessments as restrictive for all to anon, authenticated
  using (phase <> 'post') with check (phase <> 'post');
do $history$
begin
  if pg_catalog.to_regclass('public.assessment_history') is not null then
    drop policy if exists assessment_history_post_server_only on public.assessment_history;
    create policy assessment_history_post_server_only on public.assessment_history as restrictive for all to anon, authenticated
      using (action not like 'post-%') with check (action not like 'post-%');
  end if;
end;
$history$;

notify pgrst, 'reload schema';
commit;

-- 적용 후 확인(격리 DB). 모두 false 여야 한다:
-- select has_table_privilege('anon','public.post_link_sessions','select'), has_table_privilege('authenticated','public.post_link_sessions','select'),
--        has_function_privilege('anon','public.secondcareer_post_link_v1(text,uuid,uuid,text,uuid,text,bigint,text,text,text,jsonb)','execute'),
--        has_function_privilege('authenticated','public.secondcareer_post_link_v1(text,uuid,uuid,text,uuid,text,bigint,text,text,text,jsonb)','execute');
-- 보관: post_link_limits 는 시간 단위 행이 쌓인다. 개인정보 보관 정책 확정 후 정리 일정을 승인받는다.
-- 복구: 함수·테이블·제한 정책을 drop 한다(사후 응답 assessments 행은 그대로 둔다). 제약 public_intake_links_post_disabled 는
--       enabled 사후 링크가 없을 때만 다시 추가할 수 있다.
