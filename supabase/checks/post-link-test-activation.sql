-- STEP 4 실제 업무 검증용 SQL (합성 데이터 전용 Supabase 환경, 개발 종료까지 합성 데이터만 사용). 승인 전에는 실행하지 않는다.
-- 실행 주체: ChatGPT(실제 DB 조회·변경 담당). 각 블록은 독립 실행하며 <...> 자리표시자를 실제 값으로 바꾼다.
-- 이 파일은 비밀·개인정보를 담지 않는다. 사전 점검은 이름 원문을 조회하지 않고 식별키 해시 앞 8자리만 본다.
-- 합성 식별정보 원문은 파일 밖(IDENTITIES_FILE)에 둔다.
-- 원칙: 지정 테스트 링크 1개만 켠다. 다른 사후 링크는 계속 막힌다. 합성 응답은 삭제하지 않는다.
--   기존 제약: public_intake_links_post_disabled = CHECK (phase = 'pre' OR enabled = false)
--   프로젝트·고객사 상태값은 실제 DB에서 확인된 active / inactive 를 쓴다.

-- ============================================================
-- 0. 사전 점검 (읽기 전용) — 기존 합성 참여자를 최대한 재사용한다. 부족할 때만 1번으로 복제.
-- ============================================================
begin read only;
select conname, pg_get_constraintdef(oid) from pg_constraint where conname like 'public_intake_links_post_disabled%';  -- 원래 제약 1행
select count(*) as enabled_post_links from public.public_intake_links where phase = 'post' and enabled;                 -- 0
-- 테스트 링크: phase=post, enabled=false. 아래 값을 복원용으로 기록한다(expires_at 은 NULL 일 수 있다).
select id, organization_id, company_id, project_id, enabled, expires_at as original_expires_at, phase
  from public.public_intake_links where id = '<TEST_LINK_ID>';
select c.id as company_id, c.status as company_status, pr.id as project_id, pr.status as original_project_status, pr.organization_id
  from public.client_companies c join public.client_projects pr on pr.company_id = c.id
 where c.id = '<TEST_COMPANY_ID>' and pr.id = '<TEST_PROJECT_ID>';                                                       -- 둘 다 active
-- 후보 참여자(이름 원문 없음). 조건: no_login=true, pre_status=submitted, valid_identity=true, has_post=false.
--   p1,p2,p3,pRl: 테스트 프로젝트 안, same_identity_pre_records=1
--   pDup 2건: 테스트 프로젝트 안에서 key_md5 가 같고 same_identity_pre_records=2
--   pOther: 다른 프로젝트(또는 다른 고객사), same_identity_pre_records=1
select p.id, p.organization_id, p.company_id, p.project_id, p.counselor_user_id is not null as has_counselor,
       p.auth_user_id is null as no_login, a.status as pre_status,
       left(md5(public.secondcareer_identity_key(a.answers #>> '{reg,name}', a.answers #>> '{reg,phone}', a.answers #>> '{reg,birthDate}')), 8) as key_md5,
       (public.secondcareer_identity_key(a.answers #>> '{reg,name}', a.answers #>> '{reg,phone}', a.answers #>> '{reg,birthDate}') is not null
        and regexp_replace(coalesce(a.answers #>> '{reg,phone}', ''), '[^0-9]', '', 'g') ~ '^01[0-9]{8,9}$'
        and coalesce(a.answers #>> '{reg,birthDate}', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') as valid_identity,
       count(*) over (partition by p.organization_id,
         public.secondcareer_identity_key(a.answers #>> '{reg,name}', a.answers #>> '{reg,phone}', a.answers #>> '{reg,birthDate}')) as same_identity_pre_records,
       exists (select 1 from public.assessments x where x.participant_id = p.id and x.phase = 'post') as has_post
  from public.participants p join public.assessments a on a.participant_id = p.id and a.phase = 'pre' and a.status = 'submitted'
 where p.organization_id = (select organization_id from public.public_intake_links where id = '<TEST_LINK_ID>');
-- 참여자별 예상 저장 상태(실행 전): 모두 post 행 없음(none).
with expected(label, participant_id, exp_status) as (values
  ('p1', '<P1_ID>'::uuid, 'none'), ('p2', '<P2_ID>'::uuid, 'none'), ('p3', '<P3_ID>'::uuid, 'none'), ('pRl', '<PRL_ID>'::uuid, 'none'),
  ('pOther', '<POTHER_ID>'::uuid, 'none'), ('pDup1', '<PDUP1_ID>'::uuid, 'none'), ('pDup2', '<PDUP2_ID>'::uuid, 'none'))
select e.label, e.exp_status, coalesce(max(a.status), 'none') as actual, count(a.id) as post_rows,
       (coalesce(max(a.status), 'none') = e.exp_status and count(a.id) <= 1) as ok
  from expected e left join public.assessments a on a.participant_id = e.participant_id and a.phase = 'post'
 group by e.label, e.exp_status order by e.label;
rollback;

-- ============================================================
-- 1. 합성 참여자 복제 (0번에서 부족한 경우에만, 참여자마다 반복) — 기존 행은 수정하지 않는다.
--    틀 = 로그인 없는(auth_user_id null) 합성 참여자의 제출된 사전진단. 컬럼을 몰라도 되도록 jsonb_populate_record 로 복제하고
--    식별정보만 덮어쓴다. 조직·고객사·프로젝트·상담사 연결은 테스트 값으로 맞추고 사후 검증에서 일관성을 확인한다(어긋나면 롤백).
-- ============================================================
-- begin;
-- do $src$
-- begin
--   if not exists (select 1 from public.participants p join public.assessments a on a.participant_id = p.id and a.phase = 'pre' and a.status = 'submitted'
--                   where p.id = '<TEMPLATE_PARTICIPANT_ID>' and p.auth_user_id is null) then
--     raise exception 'refused: template must be a no-login participant with a submitted pre assessment';
--   end if;
-- end $src$;
-- create temp table clone_out(new_id uuid) on commit drop;
-- with new_p as (
--   insert into public.participants
--   select * from jsonb_populate_record(null::public.participants,
--     (select to_jsonb(p) from public.participants p where p.id = '<TEMPLATE_PARTICIPANT_ID>')
--     || jsonb_build_object('id', gen_random_uuid(), 'auth_user_id', null, 'display_name', '<합성 이름>', 'phone', '<합성 전화>',
--                           'company_id', '<TEST_COMPANY_ID>', 'project_id', '<TEST_PROJECT_ID>'))
--   returning id)
-- insert into clone_out select id from new_p;
-- insert into public.assessments
-- select * from jsonb_populate_record(null::public.assessments,
--   (select to_jsonb(a) from public.assessments a where a.participant_id = '<TEMPLATE_PARTICIPANT_ID>' and a.phase = 'pre')
--   || jsonb_build_object('id', gen_random_uuid(), 'participant_id', (select new_id from clone_out),
--        'answers', jsonb_set(jsonb_set(jsonb_set((select a.answers from public.assessments a where a.participant_id = '<TEMPLATE_PARTICIPANT_ID>' and a.phase = 'pre'),
--           '{reg,name}', to_jsonb('<합성 이름>'::text)), '{reg,phone}', to_jsonb('<합성 전화>'::text)), '{reg,birthDate}', to_jsonb('<합성 생년월일 YYYY-MM-DD>'::text))));
-- -- 일관성 검사: 조직·고객사·프로젝트·상담사가 틀과 테스트 값에 맞고, 참여자 행의 생년 관련 컬럼이 입력한 생년월일과 모순되지 않는다.
-- do $chk$
-- declare n uuid := (select new_id from clone_out);
-- begin
--   if exists (select 1 from public.participants x, public.participants t
--               where x.id = n and t.id = '<TEMPLATE_PARTICIPANT_ID>'
--                 and (x.organization_id <> t.organization_id or x.counselor_user_id is distinct from t.counselor_user_id
--                      or x.company_id <> '<TEST_COMPANY_ID>' or x.project_id <> '<TEST_PROJECT_ID>' or x.auth_user_id is not null)) then
--     raise exception 'clone inconsistent: organization/company/project/counselor/auth';
--   end if;
--   if exists (select 1 from public.participants x, jsonb_each_text(to_jsonb(x)) j
--               where x.id = n and j.key ilike '%birth%' and j.value is not null and j.value not in ('<합성 생년월일 YYYY-MM-DD>', '<합성 생년>')) then
--     raise exception 'clone inconsistent: a birth-related participant column differs from the answers (adjust the overlay)';
--   end if;
-- end $chk$;
-- select new_id from clone_out;   -- 새 참여자 ID 를 기록한다
-- commit;

-- ============================================================
-- 2. 활성화 (지정 링크 1개 한정, 6시간 만료) — 별도 승인 후에만
-- ============================================================
begin;
set local lock_timeout = '5s';
do $guard$
declare l public.public_intake_links%rowtype;
begin
  if (select count(*) from public.public_intake_links where phase = 'post' and enabled) <> 0 then
    raise exception 'refused: an enabled post link already exists';
  end if;
  select * into l from public.public_intake_links where id = '<TEST_LINK_ID>';
  if not found or l.phase <> 'post' or l.enabled then
    raise exception 'refused: test link is not a disabled post link';
  end if;
  -- 조직·고객사·프로젝트 정합과 활성 상태
  if l.company_id is distinct from '<TEST_COMPANY_ID>'::uuid or l.project_id is distinct from '<TEST_PROJECT_ID>'::uuid then
    raise exception 'refused: link company/project differ from the test target';
  end if;
  if not exists (select 1 from public.client_companies c join public.client_projects pr on pr.company_id = c.id
                  where c.id = l.company_id and pr.id = l.project_id and c.organization_id = l.organization_id and pr.organization_id = l.organization_id
                    and c.status = 'active' and pr.status = 'active') then
    raise exception 'refused: organization/company/project mismatch or not active';
  end if;
  -- 테스트 참여자는 모두 같은 조직·고객사·프로젝트 안(pOther 는 제외: 범위 밖이어야 한다)
  if (select count(*) from public.participants
       where id in ('<P1_ID>', '<P2_ID>', '<P3_ID>', '<PRL_ID>', '<PDUP1_ID>', '<PDUP2_ID>')
         and organization_id = l.organization_id and company_id = l.company_id and project_id = l.project_id) <> 6 then
    raise exception 'refused: test participants are not all inside the link scope';
  end if;
  if exists (select 1 from public.participants where id = '<POTHER_ID>' and organization_id = l.organization_id and company_id = l.company_id and project_id = l.project_id) then
    raise exception 'refused: pOther must be outside the link scope';
  end if;
  if exists (select 1 from public.assessments where phase = 'post' and participant_id in ('<P1_ID>', '<P2_ID>', '<P3_ID>', '<PRL_ID>', '<POTHER_ID>', '<PDUP1_ID>', '<PDUP2_ID>')) then
    raise exception 'refused: a test participant already has a post assessment';
  end if;
end
$guard$;
alter table public.public_intake_links drop constraint public_intake_links_post_disabled;
alter table public.public_intake_links add constraint public_intake_links_post_disabled_test_only
  check (phase = 'pre' or enabled = false or id = '<TEST_LINK_ID>'::uuid);
update public.public_intake_links set enabled = true, expires_at = now() + interval '6 hours'
 where id = '<TEST_LINK_ID>' and phase = 'post';
commit;
-- 확인: 이 링크만 enabled, 임시 제약 1행
select id, enabled, expires_at from public.public_intake_links where phase = 'post' and enabled;

-- ============================================================
-- 3. 검증 중 토글 (blocked/expired → resumed 단계용). 매번 되돌린다.
-- ============================================================
-- 3-a. 프로젝트 비활성화 → 스크립트 `blocked` → 다시 활성화 → 스크립트 `resumed`
--   update public.client_projects set status = 'inactive' where id = '<TEST_PROJECT_ID>';
--   (blocked 실행)
--   update public.client_projects set status = 'active' where id = '<TEST_PROJECT_ID>';
--   (resumed 실행)
-- 3-b. 링크 비활성화 → `blocked` → 다시 활성화 → `resumed`
--   update public.public_intake_links set enabled = false where id = '<TEST_LINK_ID>';
--   (blocked 실행)
--   update public.public_intake_links set enabled = true where id = '<TEST_LINK_ID>';
--   (resumed 실행)
-- 3-c. 링크 만료 → `expired` → 만료를 6시간 뒤로 되돌림 → `resumed`
--   update public.public_intake_links set expires_at = now() - interval '1 minute' where id = '<TEST_LINK_ID>';
--   (expired 실행)
--   update public.public_intake_links set expires_at = now() + interval '6 hours' where id = '<TEST_LINK_ID>';
--   (resumed 실행)

-- ============================================================
-- 4. 결과 확인 (읽기 전용) — 참여자별 예상 저장 상태와 실제 상태 대조
--    core 직후 기대: p1 submitted, p2 submitted, p3 draft(resumed 이후에도 draft), 나머지 none. 사후 행은 참여자당 최대 1건.
-- ============================================================
begin read only;
with expected(label, participant_id, exp_status) as (values
  ('p1', '<P1_ID>'::uuid, 'submitted'), ('p2', '<P2_ID>'::uuid, 'submitted'), ('p3', '<P3_ID>'::uuid, 'draft'), ('pRl', '<PRL_ID>'::uuid, 'none'),
  ('pOther', '<POTHER_ID>'::uuid, 'none'), ('pDup1', '<PDUP1_ID>'::uuid, 'none'), ('pDup2', '<PDUP2_ID>'::uuid, 'none'))
select e.label, e.exp_status, coalesce(max(a.status), 'none') as actual, count(a.id) as post_rows,
       (coalesce(max(a.status), 'none') = e.exp_status and count(a.id) <= 1) as ok
  from expected e left join public.assessments a on a.participant_id = e.participant_id and a.phase = 'post'
 group by e.label, e.exp_status order by e.label;                                                                          -- 모든 행 ok=true
select action, count(*) from public.post_link_events where link_id = '<TEST_LINK_ID>' group by action;                       -- match/draft/submit 기록
select count(*) as bad_digest from public.post_link_events where answers_digest is not null and answers_digest !~ '^[0-9a-f]{64}$';  -- 0
select kind, count(*), max(hits) from public.post_link_limits where link_id = '<TEST_LINK_ID>' group by kind;
select status, count(*) from public.post_link_sessions where link_id = '<TEST_LINK_ID>' group by status;
rollback;

-- ============================================================
-- 5. 복원 (검증 종료 직후 반드시) — 링크 비활성화·기존 만료일 복구·원래 제약 복구·프로젝트 상태 복구, 한 트랜잭션
--    <ORIGINAL_EXPIRES_AT> 는 0번에서 기록한 값('2026-..-..T..:..:..+09' 형식 또는 NULL), <ORIGINAL_PROJECT_STATUS> 는 0번에서 기록한 값(active).
--    활성 사후 링크가 남아 있으면 제약 추가가 실패하고 전체가 롤백된다(안전한 실패).
-- ============================================================
begin;
set local lock_timeout = '5s';
update public.public_intake_links set enabled = false, expires_at = <ORIGINAL_EXPIRES_AT_LITERAL>
 where id = '<TEST_LINK_ID>' and phase = 'post';               -- 예: '2027-01-01 00:00:00+09'::timestamptz 또는 null
update public.client_projects set status = '<ORIGINAL_PROJECT_STATUS>' where id = '<TEST_PROJECT_ID>';
alter table public.public_intake_links drop constraint public_intake_links_post_disabled_test_only;
alter table public.public_intake_links add constraint public_intake_links_post_disabled check (phase = 'pre' or enabled = false);
commit;

-- 5-a. 복원 확인(읽기 전용): 원래 제약 1행, 임시 제약 0행, 활성 사후 링크 0건, 만료일·프로젝트 상태가 기록값, 합성 응답 보존
begin read only;
select conname, pg_get_constraintdef(oid) from pg_constraint where conname like 'public_intake_links_post_disabled%';
select count(*) as enabled_post_links from public.public_intake_links where phase = 'post' and enabled;                  -- 0
select id, enabled, expires_at from public.public_intake_links where id = '<TEST_LINK_ID>';                                -- enabled=false, expires_at = 기록값
select id, status from public.client_projects where id = '<TEST_PROJECT_ID>';                                              -- 기록값(active)
select count(*) as post_rows_kept from public.assessments where phase = 'post' and participant_id in ('<P1_ID>', '<P2_ID>', '<P3_ID>');  -- 보존(3)
rollback;
