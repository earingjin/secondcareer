-- STEP 4 실제 업무 검증용 SQL (합성 데이터 전용 Supabase 환경). 승인 전에는 실행하지 않는다.
-- 실행 주체: ChatGPT(실제 DB 조회·변경 담당). 각 블록은 독립 실행하며 <...> 자리표시자를 실제 값으로 바꾼다.
-- 이 파일은 비밀·개인정보를 담지 않는다. 합성 식별정보는 파일 밖(IDENTITIES_FILE)에 둔다.
-- 원칙: 지정 테스트 링크 1개만 켠다. 다른 사후 링크는 계속 막힌다. 합성 응답은 삭제하지 않는다.
--   기존 제약: public_intake_links_post_disabled = CHECK (phase = 'pre' OR enabled = false)

-- ============================================================
-- 0. 사전 점검 (읽기 전용)  — 모두 통과해야 1번으로 진행
-- ============================================================
begin read only;
select conname, pg_get_constraintdef(oid) from pg_constraint where conname like 'public_intake_links_post_disabled%';  -- 원래 제약 1행
select count(*) as enabled_post_links from public.public_intake_links where phase = 'post' and enabled;                 -- 0
select id, organization_id, company_id, project_id, enabled, expires_at, phase                                          -- 테스트 링크: phase=post, enabled=false, project_id=테스트 프로젝트
  from public.public_intake_links where id = '<TEST_LINK_ID>';
select id, status from public.client_companies where id = '<TEST_COMPANY_ID>';                                          -- active
select id, status from public.client_projects where id = '<TEST_PROJECT_ID>' and company_id = '<TEST_COMPANY_ID>';      -- active
-- 테스트 프로젝트 소속 합성 참여자와 사전 제출: 최소 p1,p2,p3 각 1건(링크 범위 안), pOther 1건(다른 프로젝트), pDup 2건(같은 식별정보 사전 제출 2건)
select p.id, p.project_id, a.status, a.answers #>> '{reg,name}' as name_len_check
  from public.participants p join public.assessments a on a.participant_id = p.id and a.phase = 'pre'
 where p.project_id = '<TEST_PROJECT_ID>';
-- 테스트 대상 참여자에게 phase='post' 행이 아직 없어야 한다(있으면 새 합성 참여자를 쓴다).
select participant_id, status from public.assessments where phase = 'post' and participant_id in ('<P1_ID>', '<P2_ID>', '<P3_ID>');
rollback;

-- ============================================================
-- 1. 합성 참여자 준비(필요할 때만) — 기존 합성 사전 제출 1건을 틀로 복제
--    컬럼을 몰라도 되도록 jsonb_populate_record 로 복제하고 식별정보만 덮어쓴다. 틀은 로그인 없는 합성 참여자의 제출된 사전진단이어야 한다.
--    unique 제약(auth_user_id 등)에 걸리면 중단하고 보고한다. 기존 행은 수정하지 않는다.
-- ============================================================
-- begin;
-- with src as (select p.*, a.answers as pre_answers, a.result as pre_result
--                from public.participants p join public.assessments a on a.participant_id = p.id and a.phase = 'pre' and a.status = 'submitted'
--               where p.id = '<TEMPLATE_PARTICIPANT_ID>'),
--      new_p as (
--        insert into public.participants
--        select * from jsonb_populate_record(null::public.participants,
--          (select to_jsonb(s) - 'pre_answers' - 'pre_result' from src s)
--          || jsonb_build_object('id', gen_random_uuid(), 'display_name', '<합성 이름>', 'phone', '<합성 전화>', 'project_id', '<TEST_PROJECT_ID>', 'company_id', '<TEST_COMPANY_ID>'))
--        returning id)
-- insert into public.assessments
-- select * from jsonb_populate_record(null::public.assessments,
--   (select to_jsonb(a) from public.assessments a where a.participant_id = '<TEMPLATE_PARTICIPANT_ID>' and a.phase = 'pre')
--   || jsonb_build_object('id', gen_random_uuid(), 'participant_id', (select id from new_p),
--        'answers', jsonb_set(jsonb_set(jsonb_set((select to_jsonb(a.answers) from public.assessments a where a.participant_id = '<TEMPLATE_PARTICIPANT_ID>' and a.phase = 'pre'),
--           '{reg,name}', to_jsonb('<합성 이름>'::text)), '{reg,phone}', to_jsonb('<합성 전화>'::text)), '{reg,birthDate}', to_jsonb('<합성 생년월일 YYYY-MM-DD>'::text))));
-- commit;   -- 참여자마다 반복. 틀의 id 컬럼 이름·NOT NULL 제약이 다르면 오류로 중단되므로 그대로 보고한다.

-- ============================================================
-- 2. 활성화 (지정 링크 1개 한정, 6시간 만료) — 별도 승인 후에만
-- ============================================================
begin;
set local lock_timeout = '5s';
do $guard$
begin
  if (select count(*) from public.public_intake_links where phase = 'post' and enabled) <> 0 then
    raise exception 'refused: an enabled post link already exists';
  end if;
  if not exists (select 1 from public.public_intake_links
                  where id = '<TEST_LINK_ID>' and phase = 'post' and not enabled and project_id = '<TEST_PROJECT_ID>') then
    raise exception 'refused: test link is not a disabled post link of the test project';
  end if;
end
$guard$;
alter table public.public_intake_links drop constraint public_intake_links_post_disabled;
alter table public.public_intake_links add constraint public_intake_links_post_disabled_test_only
  check (phase = 'pre' or enabled = false or id = '<TEST_LINK_ID>'::uuid);
update public.public_intake_links set enabled = true, expires_at = now() + interval '6 hours'
 where id = '<TEST_LINK_ID>' and phase = 'post';
commit;
-- 확인: 이 링크만 enabled, 나머지 사후 링크 0건, 임시 제약 1행
select id, enabled, expires_at from public.public_intake_links where phase = 'post' and enabled;

-- ============================================================
-- 3. 검증 중 토글 (blocked → resumed 단계용). 매번 되돌린다.
-- ============================================================
-- 3-a. 프로젝트 비활성화 → 스크립트 `blocked` → 다시 활성화 → 스크립트 `resumed`
--   update public.client_projects set status = 'inactive' where id = '<TEST_PROJECT_ID>';   -- status 허용값은 a01 제약으로 확인(active 외 값)
--   (blocked 실행)
--   update public.client_projects set status = 'active' where id = '<TEST_PROJECT_ID>';
--   (resumed 실행)
-- 3-b. 링크 비활성화 → `blocked` → 다시 활성화 → `resumed` (임시 제약이 id 예외를 허용하므로 가능)
--   update public.public_intake_links set enabled = false where id = '<TEST_LINK_ID>';
--   (blocked 실행)
--   update public.public_intake_links set enabled = true where id = '<TEST_LINK_ID>';
--   (resumed 실행)

-- ============================================================
-- 4. 결과 확인 (읽기 전용) — 동시 제출 후 사후 행이 참여자당 1건이어야 한다
-- ============================================================
begin read only;
select participant_id, count(*) as post_rows, bool_or(status = 'submitted') as submitted
  from public.assessments where phase = 'post' and participant_id in ('<P1_ID>', '<P2_ID>', '<P3_ID>') group by participant_id;   -- post_rows = 1
select action, count(*) from public.post_link_events where link_id = '<TEST_LINK_ID>' group by action;                         -- match/draft/submit 기록
select count(*) as events_with_text from public.post_link_events where answers_digest is not null and answers_digest !~ '^[0-9a-f]{64}$'; -- 0
select kind, count(*), max(hits) from public.post_link_limits where link_id = '<TEST_LINK_ID>' group by kind;
select status, count(*) from public.post_link_sessions where link_id = '<TEST_LINK_ID>' group by status;
rollback;

-- ============================================================
-- 5. 복원 (검증 종료 직후 반드시) — 링크 비활성화 + 원래 제약 복구, 한 트랜잭션
--    활성 사후 링크가 남아 있으면 제약 추가가 실패하고 전체가 롤백된다(안전한 실패).
-- ============================================================
begin;
set local lock_timeout = '5s';
update public.public_intake_links set enabled = false where id = '<TEST_LINK_ID>' and phase = 'post';
alter table public.public_intake_links drop constraint public_intake_links_post_disabled_test_only;
alter table public.public_intake_links add constraint public_intake_links_post_disabled check (phase = 'pre' or enabled = false);
commit;

-- 5-a. 복원 확인(읽기 전용): 원래 제약 1행, 임시 제약 0행, 활성 사후 링크 0건, 프로젝트·회사 active, 합성 응답 보존
begin read only;
select conname, pg_get_constraintdef(oid) from pg_constraint where conname like 'public_intake_links_post_disabled%';
select count(*) as enabled_post_links from public.public_intake_links where phase = 'post' and enabled;                  -- 0
select id, status from public.client_projects where id = '<TEST_PROJECT_ID>';                                              -- active
select count(*) as post_rows_kept from public.assessments where phase = 'post' and participant_id in ('<P1_ID>', '<P2_ID>', '<P3_ID>'); -- 보존
rollback;
