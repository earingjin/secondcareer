# 데이터 설계 (프로젝트 기반 구조·사후 식별 매칭)

고객사·프로젝트·분류·링크·상담사 접근 관리·사후진단 식별 매칭의 DB 설계 기준이다. 요구사항은 `requirements.md`, 보안 원칙은 `security-architecture.md`, 구현·검증 상태는 `implementation-status.md`를 따른다. 적용 경과의 상세는 Git 이력에 있다.

## 적용 상태 (2026-12-14 기준)

실제 DB는 사용자가 가상(합성) 데이터 전용이라고 설명한 기존 Supabase 테스트 환경이다. 아래 적용 여부는 사용자 전달 결과와 읽기 전용 대조에 근거하며 이 문서 작업은 DB를 조회하지 않았다. 운영 DB 변경·RLS 적용·서버 배포는 별도 승인 대상이다. SQL은 `supabase/proposals/`에 있다.

| 구분 | 파일 | 상태 |
|---|---|---|
| A-01 프로젝트 | `a01-client-projects.sql` | 적용(20261202055655) |
| A-02 분류·배정 이력 | `a02-participant-classification.sql` | 적용(20261202055724). 분류 업무 호출은 미검증 |
| A-03 설문 링크 | `a03-public-intake-project-links.sql` | 적용(20261202060356). 구조·권한·분류·중복 차단은 실제 DB에서 확인(검증 트랜잭션 롤백) |
| A-04 고객사·최초 프로젝트 | `a04-company-first-project.sql` | 적용(20261202064624). 동시 등록·롤백·중복·RPC 권한 차단 확인 |
| A-05 상담사 접근 회수 | `a05-counselor-access-lifecycle.sql` | 적용(20261202081435, 기준 `f119f0e`) |
| B-01 사후 식별 매칭 | `b01-post-identity-link.sql` | 적용(사용자 보고, 기준 `98f8a59`), 읽기 전용 대조 통과 |
| 4-B 미연결 연결 | `admin-unlinked-link.sql` | SQL 적용 여부는 이 문서에 근거 없음(Edge v5 배포만 확인) |

b01 읽기 전용 대조(사용자 전달): 함수 4종 본문 MD5, SECURITY INVOKER·빈 search_path·service_role만 실행, 제한 정책 2종, 신규 테이블 4종 RLS, 활성화 차단 제약 유지, 활성 사후 링크 0건이 일치했다. `post_link_events`에 남았던 service_role 과다 권한은 b01에 회수를 반영했고 4종 최소 권한 재검증을 통과했다. 매칭·제한·잠금 동작의 검증 범위는 `post-identity-link.md`를 따른다.

## A-01 프로젝트 기반 구조

`client_projects`: `id` UUID PK 자동, `organization_id`·`company_id` UUID NOT NULL, `name` TEXT NOT NULL(공백 금지), `project_type` TEXT NOT NULL, `start_date`·`end_date` DATE NOT NULL(start <= end), `pm_name`·`pm_email`·`pm_phone` TEXT NOT NULL, `status` TEXT NOT NULL 기본 active(active/inactive), `created_at`·`updated_at` TIMESTAMPTZ NOT NULL 자동.

`UNIQUE(organization_id, company_id, id)`와 동일 조직 고객사 복합 외래키를 둔다. ID·조직·소속 고객사 변경을 제한하고 연쇄 삭제를 금지한다. 유형 초기 후보는 `reemployment`(재취업지원서비스), `outplacement`(전직지원서비스), `corporate_consulting`(기업컨설팅)이며 최종 목록은 미확정이다. 기존 `client_companies` 컬럼·정보를 유지하며 프로젝트 변경이 고객사의 기간·PM을 자동 덮어쓰지 않는다.

`participants`에 nullable UUID `project_id`를 추가한다. 기존 `id`, `company_id`, `auth_user_id` 유일 제약을 유지하고 미분류를 허용하며 프로젝트가 있으면 고객사가 필수다. `(organization_id, company_id, project_id)` 복합 외래키를 둔다. `assessments (participant_id, phase)` 유일 제약을 유지한다.

## A-02 분류 및 배정 이력

`participant_assignment_events`에 nullable UUID `before_project_id`·`after_project_id`와 kind `classification`을 추가한다. 기존 `secondcareer_assign_participant_v1` 호출 계약·상담사 배정·재시도 계약을 유지한다(이력 INSERT에 컬럼 목록 명시).

`secondcareer_classify_participant_v1` 입력: `p_actor`, `p_org`, `p_participant`, `p_company`, `p_project`, `p_expected_company`, `p_expected_project`, `p_request`. 관리자 역할·조직 검증, 행 잠금, 이전 분류값 비교, 중복 요청 방지, 변경 이력을 유지한다. 프로젝트 연결 내담자의 고객사만 바꾸는 기존 경로는 거부하고 분류 경로를 쓴다.

## A-03 설문 링크 구조

`public_intake_links`에 `name TEXT NOT NULL`, `phase TEXT NOT NULL DEFAULT pre`, `company_id UUID NULL`, `project_id UUID NULL`, `updated_at TIMESTAMPTZ NOT NULL`을 추가했다. 기존 링크의 ID·활성·만료·생성 시각·URL은 보존하고 사전진단·관리용 기본 이름을 부여한다.

- 회사·프로젝트 모두 NULL=공용, 회사만=고객사별, 둘 다=프로젝트별. 복합 FK로 조직·고객사·프로젝트 일치를 강제하며 발급 후 ID·조직·진단 유형·연결 대상을 바꾸지 않는다(대상 변경은 새 링크 발급).
- `secondcareer_public_intake_v1` 호출·반환 계약을 유지한다(RPC에서 `phase=pre` 검증, 지정 링크 제출 시 서버가 읽은 고객사·프로젝트 ID를 원자적으로 저장). 토큰 해시·만료·임시저장·요청 제한·멱등성·계산·제출 계약은 보존한다. 접수 계약은 `public-assessment-intake.md`.
- 신규 `public_intakes.expires_at`은 NULL, 기존 유한값은 유지. 지정 고객사·프로젝트가 비활성이면 신규 시작·제출을 차단하고 행을 잠근다. 링크가 유효하면 기존 조회·임시저장·성공 제출 재시도는 유지한다. 사업 종료 후 작성 중 응답의 처리는 미확정이다.
- 사후 링크는 DB 제약 `public_intake_links_post_disabled`(`CHECK (phase='pre' OR enabled=false)`)로 활성화를 막는다. 해제는 별도 승인 사항이다.

## A-04 고객사·최초 프로젝트 등록

서비스 역할 전용 SECURITY INVOKER RPC가 서버가 확인한 관리자·조직을 재검증하고 고객사와 최초 프로젝트를 한 트랜잭션에 INSERT한다(프로젝트 실패 시 고객사 롤백). 기존 고객사 필수 컬럼·유일 제약·자동 ID·단독 생성 계약을 유지하고 최초 프로젝트의 기간·PM을 양쪽에 저장한다. 테이블 권한은 확대하지 않는다. 신규 프로젝트 등록·재활성화는 고객사 상태를 별도로 읽으므로 그 사이 고객사가 비활성화되는 경합이 가능하다(알려진 제한). 같은 프로젝트의 동시 수정은 `expectedUpdatedAt`과 DB 갱신 시각 비교로 차단한다.

## A-05 상담사 접근 회수

`user_profiles`에 상담사 계정 상태·상태 수정 시각·세션 차단 기준 시각 열 3개, 감사 이력 테이블, restrictive RLS 8개, 기존 RPC 가드 3개를 추가했다. 기존 RLS 15개는 유지한다. 링크 관리(STEP 3-C)는 신규 SQL 없이 A-03 스키마를 쓴다.

## 미연결 참여자 연결 (4-B)

`company_id IS NULL` 참여자(`GET secondcareer-admin-unlinked`)를 관리자가 활성 고객사에 수동 연결하는 기존 데이터 보정 경로다. 기업명 자동 연결은 없다.

- `POST secondcareer-admin-unlinked-link`: 본문은 UUID `participantId`·`companyId`·`requestId`만. 관리자·조직은 서버 확인, 요청의 조직·기업명은 불신. 타 역할·조직 403, 입력 오류 400, 이미 연결·다른 요청 선성공·같은 `requestId`의 다른 값 409. 같은 요청 재시도는 저장 결과(`linked`/`already_completed`)를 반환한다. 서버 오류는 자동 재시도하지 않는다.
- 이력 `participant_company_link_events`: `id`, `organization_id`, `participant_id`, `old_company_id`(NULL 강제), `new_company_id`, `actor_admin_user_id`, `request_id`, `linked_at`. `request_id`·`participant_id` 각각 유일, RLS, 브라우저 직접 권한·수정·삭제 경로 없음. 공유 관리자 계정은 실제 작업자를 식별하지 못한다.
- 서비스 역할 전용 RPC가 한 트랜잭션에서 역할·조직 재확인 → 요청 ID 확인 → 참여자 행 잠금·`company_id IS NULL` 재확인 → 활성 고객사·담당 상담사 운영 배정 확인 → 조건부 `UPDATE`(단일 행) → 이력 INSERT(실패 시 전체 롤백). 동시 A/B 연결은 한 건만 성공한다. `search_path` 고정, `PUBLIC`·`anon`·`authenticated` 실행 차단.
- 비활성 고객사는 거부한다. 담당 상담사가 없거나 고객사 운영 배정과 맞지 않으면 담당자를 바꾸지 않고 보류한다. 수정 열은 `participants.company_id` 하나이며 기존 `participants_company_org_fk`·`participants_org_company_idx`·`participants_company_link_guard`는 보존한다.
- 적용 전 운영 스키마의 키·FK·트리거·RLS·권한·이름 충돌을 읽기 전용으로 확인하고, 격리 DB에서 타 조직·역할 거부, 동시 A/B, 중복 요청·응답 유실, 이력 실패 롤백을 검증한다.

## B-01 사후진단 식별 매칭

정책·정규화·API·오류 매핑·권한은 `post-identity-link.md`가 기준이며 여기에는 DB 객체만 둔다.

- 테이블(RLS, `service_role`만 접근): `post_link_sessions`(사후 1건·참여자 1명·링크 1개 한정 세션, 24시간·링크 만료 이내, 토큰 해시·`seen_at` 충돌 기준), `post_link_requests`(세션별 요청 ID·지문), `post_link_limits`(시도 제한, 서버 비밀값 섞은 SHA-256 식별값), `post_link_events`(매칭·저장·제출 감사, 응답 SHA-256만, 이름·연락처·원문 없음).
- 권한: 4종 모두 public·anon·authenticated 회수. Supabase 자동 부여 service_role 전체 권한을 회수한 뒤 `post_link_events`는 SELECT·INSERT만, 나머지는 SELECT·INSERT·UPDATE·DELETE만 부여한다.
- 함수(SECURITY INVOKER, 빈 search_path, service_role만 실행): `secondcareer_identity_key`(정규화 키), `secondcareer_post_targets_active`(링크 대상·참여자 현재 소속의 고객사·프로젝트 활성, `for share`), `secondcareer_post_link_v1`(match·read·draft·submit), `secondcareer_post_link_cleanup_v1(days>=7)`(만료 초안 세션·요청·제한 카운터만 정리, 제안만 있고 일정 없음).
- restrictive 정책 `assessments_post_server_only`·`assessment_history_post_server_only`가 사후 응답 행과 `post-%` 이력에 대한 anon·authenticated의 모든 접근을 막는다(REQ-C-010). 기존 허용 정책은 건드리지 않는다.
- 전제: `assessments(participant_id, phase)` UNIQUE(존재 확인), `status='submitted'`면 `submitted_at` NOT NULL, A-01~A-03 적용. 복구는 함수·테이블·정책 제거이며 사후 `assessments` 행은 보존한다. 활성화 차단 제약은 이 SQL이 풀지 않는다(절차는 `post-identity-link.md`).
- 기존 `post_approvals`·사후진단 RPC는 삭제하거나 인증 조건을 완화하지 않는다. `SECONDCAREER_POST_DRAFT_ENABLED`(기존 로그인 경로)는 기존 통합 분석에도 영향을 주므로 접수 종료와 관리자 통계 열람 제어를 분리해야 한다.

## RLS 및 권한

신규 테이블은 RLS를 활성화하고 PUBLIC·anon·authenticated의 직접 접근을 차단하며 서버에 필요한 최소 권한만 둔다. 서버 역할은 RLS를 우회하므로 서버·RPC의 조직·역할·대상 검증을 유지한다. 기존 participants 직접 조회 정책을 회귀 검증하고 분류 RPC의 일반 사용자 직접 실행을 차단한다. 기존 사전진단 응답·결과물 접근 권한을 유지한다.

## 미확정 정책

사후 본인 확인 수단 강화·비용, 동일 내담자 반복 사업 참여, 기간별 효과성 통계 기준, 관리자 임시저장 열람 범위, 최종 프로젝트 유형, 재분류의 과거 통계 반영, 관리자 사후 표시·출력(REQ-C-010), 링크 비활성화·만료 시 작성 중 설문 처리, 대규모 접수 규모·요청 제한, 개인정보·세션·시도 기록 보관·삭제 기간, 기존 로그인 사후 경로 종료 시점은 관련 기능 개발 전 확인한다. 실제 고객 서비스 전 환경 분리·장기 토큰 회수·복구 인증은 STEP 7에서 검토한다.
