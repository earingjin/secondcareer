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
| 상담사 발급 예약·완료 RPC | `counselor-registration.sql` | 제안 파일은 맨 앞에서 중단되는 검토 전용. 2026-12-14 실제 서버 검증에서 발급이 동작했으므로 해당 표·RPC는 테스트 환경에 존재하는 것으로 보이나 이 문서에는 본문 근거가 없다(C-01 적용 전 preflight로 확인) |
| C-01 상담사 개인정보 | `c01-counselor-details.sql`(+ `c01-counselor-details.rollback.sql`, `checks/c01-counselor-details-*.sql`) | **적용 완료(2026-12-15, 6-C2-2, 사용자·검수 쪽 실행)**. 마이그레이션 `20261215075105 c01_counselor_details`. 첫 시도 `20981bc`는 42601로 전체 롤백, `3544716` 성공 |
| C-02 상담사 기본정보 수정 RPC | `c02-counselor-profile-update.sql`(+ `c02-counselor-profile-update.rollback.sql`, `checks/c02-counselor-profile-update-verify.sql`) | **적용 완료(2026-12-15, 사용자·검수 쪽 실행)**. 마이그레이션 `20261215085409`, 적용·롤백 검증 완료(사용자 전달; 개발 에이전트는 DB를 변경하지 않았다). 함수가 없으면 기본정보 수정은 닫힌다(`COUNSELOR_NOT_CONFIGURED`). 실제 Auth 통합 검증은 미완료 |
| C-06 고객사 담당자 계정 삭제 | `c06-company-manager-deletion.sql`(+ `c06-company-manager-deletion.rollback.sql`, `checks/c06-company-manager-deletion-verify.sql`) | **작성·미적용(2026-12-16, 6-C6, 커밋 `98ceff6`). 고객사 담당자 기능 보류 결정(2026-12-16)으로 실제 적용도 보류**(재개 시 별도 승인). 적용 전에는 Edge가 RPC 부재를 확인해 삭제 기능을 닫는다(503 `MANAGER_DELETE_UNAVAILABLE`) |
| C-03 상담사 임시 비밀번호 조회 | `c03-counselor-temp-password.sql`(+ `c03-counselor-temp-password.rollback.sql`, `checks/c03-counselor-temp-password-verify.sql`) | **DB 적용·검증 완료(`20261215094208`, 사용자 전달)**. Secret Base64 설정 오류 해결 및 계정 관리 Edge v23·상담사 관리 Edge v21 배포가 전달됐다. 검증 SQL의 `SELECT 1` 기대값 수정과 실제 사용자 통합 검증은 남아 있다. |

b01 읽기 전용 대조(사용자 전달): 함수 4종 본문 MD5, SECURITY INVOKER·빈 search_path·service_role만 실행, 제한 정책 2종, 신규 테이블 4종 RLS, 활성화 차단 제약 유지, 활성 사후 링크 0건이 일치했다. `post_link_events`에 남았던 service_role 과다 권한은 b01에 회수를 반영했고 4종 최소 권한 재검증을 통과했다. 매칭·제한·잠금 동작의 검증 범위는 `post-identity-link.md`를 따른다.

## A-01 프로젝트 기반 구조

`client_projects`: `id` UUID PK 자동, `organization_id`·`company_id` UUID NOT NULL, `name` TEXT NOT NULL(공백 금지), `project_type` TEXT NOT NULL, `start_date`·`end_date` DATE NOT NULL(start <= end), `pm_name`·`pm_email`·`pm_phone` TEXT NOT NULL, `status` TEXT NOT NULL 기본 active(active/inactive), `created_at`·`updated_at` TIMESTAMPTZ NOT NULL 자동.

`UNIQUE(organization_id, company_id, id)`와 동일 조직 고객사 복합 외래키를 둔다. ID·조직·소속 고객사 변경과 연쇄 삭제는 금지. 현행 유형(STEP 5-B)은 `reemployment`(재취업지원서비스), `outplacement`(전직지원서비스), `corporate_consulting`(기업컨설팅)이다. 프로젝트 변경은 `client_companies`의 기간·PM을 덮어쓰지 않는다.

`participants`에 nullable UUID `project_id`를 추가한다. 기존 유일 제약을 유지하고 미분류를 허용하며 프로젝트가 있으면 고객사가 필수다. `(organization_id, company_id, project_id)` 복합 외래키를 둔다. `assessments (participant_id, phase)` 유일 제약을 유지한다.

## A-02 분류 및 배정 이력

`participant_assignment_events`에 nullable UUID `before_project_id`·`after_project_id`와 kind `classification`을 추가한다. 기존 `secondcareer_assign_participant_v1` 계약을 유지한다.

`secondcareer_classify_participant_v1` 입력: `p_actor`, `p_org`, `p_participant`, `p_company`, `p_project`, `p_expected_company`, `p_expected_project`, `p_request`. 관리자·조직 검증, 행 잠금, 이전 분류값 비교, 중복 요청 방지, 변경 이력을 둔다. 프로젝트 연결 내담자의 고객사만 바꾸는 기존 경로는 거부하고 분류 경로를 쓴다.

## A-03 설문 링크 구조

`public_intake_links`에 `name TEXT NOT NULL`, `phase TEXT NOT NULL DEFAULT pre`, `company_id UUID NULL`, `project_id UUID NULL`, `updated_at TIMESTAMPTZ NOT NULL`을 추가했다. 기존 링크 값은 보존하고 기본 이름을 부여한다.

- 회사·프로젝트 모두 NULL=공용, 회사만=고객사별, 둘 다=프로젝트별. 복합 FK로 조직·고객사·프로젝트 일치를 강제하며 발급 후 ID·조직·진단 유형·연결 대상을 바꾸지 않는다(대상 변경은 새 링크 발급).
- `secondcareer_public_intake_v1` 호출·반환 계약을 유지한다(RPC에서 `phase=pre` 검증, 제출 시 서버가 읽은 고객사·프로젝트 ID를 원자적으로 저장). 토큰 해시·만료·임시저장·요청 제한·멱등성·계산·제출 계약은 보존한다. 접수 계약은 `public-assessment-intake.md`.
- 신규 `public_intakes.expires_at`은 NULL, 기존 유한값은 유지. 지정 고객사·프로젝트가 비활성이면 신규 시작·제출을 차단하고 행을 잠근다. 링크가 유효하면 기존 조회·임시저장·성공 제출 재시도는 유지한다. 사업 종료 후 작성 중 응답의 처리는 미확정이다.
- 사후 링크는 현재 적용된 DB 제약 `public_intake_links_post_disabled`(`CHECK (phase='pre' OR enabled=false)`)로 활성화가 막혀 있다. 해제 SQL `proposals/b02-post-link-activation.sql`(제약만 제거, 복구 `...rollback.sql`)을 2026-12-17 준비했으며 실제 DB에는 아직 적용하지 않았다.

## A-04 고객사·최초 프로젝트 등록

서비스 역할 전용 SECURITY INVOKER RPC가 관리자·조직을 재검증하고 고객사와 최초 프로젝트를 한 트랜잭션에 INSERT한다(프로젝트 실패 시 고객사 롤백). 기존 고객사 계약을 유지하고 최초 프로젝트의 기간·PM을 양쪽에 저장한다. 테이블 권한은 확대하지 않는다. 신규 프로젝트 등록·재활성화는 고객사 상태를 별도로 읽으므로 그 사이 고객사가 비활성화되는 경합이 가능하다(알려진 제한). 같은 프로젝트의 동시 수정은 `expectedUpdatedAt`과 DB 갱신 시각 비교로 차단한다.

## A-05 상담사 접근 회수

`user_profiles`에 상담사 계정 상태·상태 수정 시각·세션 차단 기준 시각 열 3개, 감사 이력 테이블, restrictive RLS 8개, 기존 RPC 가드 3개를 추가했다. 기존 RLS 15개는 유지한다. 링크 관리(STEP 3-C)는 신규 SQL 없이 A-03 스키마를 쓴다.

## 미연결 참여자 연결 (4-B)

`company_id IS NULL` 참여자(`GET secondcareer-admin-unlinked`)를 관리자가 활성 고객사에 수동 연결하는 데이터 보정 경로다. 기업명 자동 연결은 없다(정책 decisions 11-17).

- `POST secondcareer-admin-unlinked-link`: 본문은 UUID `participantId`·`companyId`·`requestId`만, 관리자·조직은 서버 확인. 타 역할·조직 403, 입력 오류 400, 이미 연결·다른 요청 선성공·같은 `requestId`의 다른 값 409. 같은 요청 재시도는 저장 결과(`linked`/`already_completed`)를 반환하고 서버 오류는 자동 재시도하지 않는다.
- 이력 `participant_company_link_events`: `id`, `organization_id`, `participant_id`, `old_company_id`(NULL 강제), `new_company_id`, `actor_admin_user_id`, `request_id`, `linked_at`. `request_id`·`participant_id` 각각 유일, RLS, 브라우저 직접 경로 없음. 공유 관리자 계정은 실제 작업자를 식별하지 못한다.
- 서비스 역할 전용 RPC가 한 트랜잭션에서 역할·조직·요청 ID → 참여자 행 잠금·`company_id IS NULL` → 활성 고객사·담당 상담사 운영 배정 확인 → 조건부 `UPDATE` → 이력 INSERT(실패 시 롤백). 동시 A/B 연결은 한 건만 성공. `search_path` 고정, `PUBLIC`·`anon`·`authenticated` 실행 차단.
- 비활성 고객사는 거부, 담당 상담사가 없거나 운영 배정과 맞지 않으면 보류. 수정 열은 `participants.company_id` 하나이며 `participants_company_org_fk`·`participants_org_company_idx`·`participants_company_link_guard`는 보존.

## B-01 사후진단 식별 매칭

정책·API·오류 매핑·권한은 `post-identity-link.md`, 여기에는 DB 객체만 둔다.
- 테이블(RLS, `service_role`만 접근): `post_link_sessions`(사후 1건·참여자 1명·링크 1개 한정, 24시간·링크 만료 이내, 토큰 해시·`seen_at` 충돌 기준), `post_link_requests`(세션별 요청 ID·지문), `post_link_limits`(시도 제한, 서버 비밀값 섞은 SHA-256 식별값), `post_link_events`(매칭·저장·제출 감사, 응답 SHA-256만, 이름·연락처·원문 없음).
- 권한: 4종 모두 public·anon·authenticated 회수, service_role 자동 전체 권한 회수 후 `post_link_events`는 SELECT·INSERT만, 나머지는 SELECT·INSERT·UPDATE·DELETE만.
- 함수(SECURITY INVOKER, 빈 search_path, service_role만 실행): `secondcareer_identity_key`(정규화 키), `secondcareer_post_targets_active`(대상·현재 소속 고객사·프로젝트 활성, `for share`), `secondcareer_post_link_v1`(match·read·draft·submit), `secondcareer_post_link_cleanup_v1(days>=7)`(만료 초안 세션·요청·제한 카운터만 정리, 일정 없음).
- restrictive 정책 `assessments_post_server_only`·`assessment_history_post_server_only`가 사후 응답 행과 `post-%` 이력에 대한 anon·authenticated의 모든 접근을 막는다(REQ-C-010). 기존 허용 정책은 건드리지 않는다.
- 전제: `assessments(participant_id, phase)` UNIQUE(존재 확인), `status='submitted'`면 `submitted_at` NOT NULL, A-01~A-03 적용. 복구는 함수·테이블·정책 제거(사후 `assessments` 행 보존). 활성화 차단 제약은 이 SQL이 풀지 않는다(`post-identity-link.md`).
- 기존 `post_approvals`·사후진단 RPC는 삭제하거나 인증 조건을 완화하지 않는다. `SECONDCAREER_POST_DRAFT_ENABLED`(기존 로그인 경로)는 기존 통합 분석에도 영향을 주므로 접수 종료와 관리자 통계 열람 제어를 분리해야 한다.

## C-01 상담사 개인정보와 일괄등록 (6-C2-1 SQL, 6-C2-2 적용 완료)

정책은 `step6-workflow.md` D6-04~06. 이 절은 DB 객체와 적용 절차만 둔다.

- **적용 상태:** 2026-12-15 사용자·검수 쪽 적용(결과는 사용자 전달, 마이그레이션 `20261215075105 / c01_counselor_details`). 검증: RLS·권한·제약·롤백 부정 시험 통과, 기존 RPC·권한 해시 동일, 건수 유지(프로필 8·로그인 매핑 8·발급 요청 3·내담자 16명·진단 20), 신규 개인정보 행 0. **새 발급·수정·Edge 연동은 실행하지 않았다(미검증).** API는 6-C2-3에서 구현했으나(`secondcareer-admin-counselors`) Edge는 **배포하지 않았다**.
- **`counselor_details`**: `user_id`(PK)·`organization_id`·`role`('counselor')·`phone`(숫자 8~15자리, 선택 +)·`contact_email`(소문자 정규화, 실제 연락용, 로그인·`server_login_lookup.internal_email`과 별개)·`source_request_id`(UNIQUE)·`created_at`·`updated_at`. 복합 FK `(organization_id,user_id,role)` → `user_profiles`(복합 유일 제약 `user_profiles_org_user_role_unique` 추가).
- **권한·RLS**: RLS 활성·정책 없음, 기존 권한 회수 후 service_role에 SELECT·INSERT와 `UPDATE(phone,contact_email)`만. DELETE 없음, 식별 열 수정 불가(열 권한 + 트리거 `counselor_details_guard`).
- **`counselor_registration_requests`**: `contact_phone`·`contact_email`(예약 시점에만 보관)·`contact_provided` 추가, CHECK `counselor_registration_requests_contact_state_check`(미완료는 `contact_provided`와 개인정보 유무 일치, 완료는 NULL). 완료 시 개인정보는 `counselor_details`로 이동하고 요청 행에서 지워진다.
- **완료 RPC `secondcareer_complete_counselor_registration_v2(request_id,new_user_id,new_internal_email)`**: SECURITY INVOKER·빈 search_path·service_role만 실행. 요청 행 잠금 → 관리자·조직 재확인 → 내부 이메일·`auth_matches` 검증 → 프로필·로그인 매핑·개인정보 INSERT → 요청 완료·개인정보 삭제를 **한 트랜잭션**으로 처리하며 재호출은 저장 결과 반환(멱등). 반환은 기존 키(`counselorId`·`loginId`)에 `contactSaved` 추가. 기존 `secondcareer_complete_counselor_registration`은 운영 본문을 확인하지 못해 **덮어쓰지 않으며**, 연락처 있는 예약을 옛 RPC로 완료하면 CHECK가 거부한다.
- **유지되는 계약**: 예약 → Auth 생성 → 완료 RPC 순서. Auth 생성 뒤 실패·응답 유실은 예약을 유지하고 자동 삭제·재발급 없이(수동 확인) 같은 요청 ID로만 재시도한다.
- **알려진 한계**: (1) 로그인 ID·Auth 이메일 변경 RPC는 범위 제외, 기본정보 수정은 이름(`user_profiles.display_name`)·연락처·실제 이메일만. (2) 미완료 예약은 개인정보를 계속 보관하며 보존·삭제 기준은 미결정. (3) `ON DELETE RESTRICT`라 개인정보가 있는 프로필·Auth 사용자의 물리 삭제는 막힌다(논리 삭제만). (4) 기본정보 수정은 `secondcareer_update_counselor_profile_v1`(C-02)이 한 트랜잭션으로 갱신하며 상태 변경 RPC와 같은 프로필 행 잠금으로 직렬화된다(2026-12-15 적용 `20261215085409`·롤백 검증, 사용자 전달). 함수가 없으면 `COUNSELOR_NOT_CONFIGURED`로 닫히고 개별 쓰기로 대체하지 않는다. 이 저장소 시험은 로컬 모의(Postgres 아님), 실제 Auth 통합 검증은 미완료. (5) 완료 RPC **재호출** 사이 이름이 바뀌면 `_v2` 멱등 확인(이름 비교)이 충돌한다.
- **적용·복구(적용 완료)**: preflight `checks/c01-counselor-details-preflight.sql`(읽기 전용) → `proposals/c01-counselor-details.sql`(단일 트랜잭션) → `checks/c01-counselor-details-verify.sql` → Edge는 승인·격리 시험 뒤 배포. 복구 `c01-counselor-details.rollback.sql`은 `counselor_details`에 행이 있으면 중단한다. **C-02**: `proposals/c02-counselor-profile-update.sql`(함수 하나, SECURITY DEFINER·빈 search_path·service_role만 실행) → `checks/c02-counselor-profile-update-verify.sql`(롤백 시험) → Edge 배포, 복구 `c02-counselor-profile-update.rollback.sql`(함수만 삭제). Edge 배포·플래그 변경은 별도 승인.
- **미검증**: SQL을 PostgreSQL에서 실행·문법 검증하지 못했다(이 PC에 Postgres·Supabase CLI 없음).

## C-03 상담사 임시 비밀번호 조회 (6-C5, `20261215094208` 적용·검증 완료)

정책은 `step6-workflow.md` D6-06. 이 절은 DB 객체와 적용 절차만 둔다.

- **`counselor_temp_passwords`**: 상담사당 최대 1행(PK `counselor_id`). `state='active'`는 암호문(`cipher`, base64)·`nonce`(12바이트)·`key_version`·`issue_id`(최초는 등록 요청 ID, 재발급은 재발급 요청 ID, Auth `app_metadata`와 같은 값)·`issued_at`을 갖고, `state='changed'`(상담사 직접 변경)는 암호문 열이 모두 NULL(CHECK). 행이 없으면 암호문 없는 기존 계정(재발급 필요). 복합 FK `(organization_id,counselor_id,role)` → `user_profiles`. 평문·키는 DB에 없다.
- **`counselor_temp_password_events`**: 조회 이력(조직·상담사·관리자·발급 식별자·결과·시각). 결과는 `revealed|not_issued|changed|stale|inactive|failed`. 비밀번호·암호문 열 없음, 추가 전용, 같은 조직 FK. 보존 기간 미결정(STEP 7).
- **권한·RLS**: 두 표 RLS 활성·정책 없음, 권한 회수 후 service_role에 암호문 표는 **암호문 열 제외** 열 SELECT만, 이력 표는 SELECT만(쓰기는 RPC만).
- **RPC 4개**(SECURITY DEFINER·빈 search_path·service_role만 실행, 상태 변경 RPC와 같은 순서로 관리자 `FOR SHARE` → 상담사 프로필 잠금): `secondcareer_store_counselor_temp_password_v1`(활성 상담사 한정 저장·교체, 같은 발급 재저장은 멱등, 더 늦게 시작한 발급이 있거나 변경 뒤 도착한 오래된 발급은 40001), `secondcareer_read_counselor_temp_password_v1`(암호문은 활성 계정의 유효 행에만), `secondcareer_record_temp_password_view_v1`(반환 전 결과 기록; `revealed`는 같은 트랜잭션에서 활성·행 상태·발급 식별자를 재확인해 어긋나면 실제 사유 기록·`allowed=false`), `secondcareer_discard_counselor_temp_password_v1(p_org,p_counselor,p_reason,p_issue,p_at)`(`changed`: 변경 완료 표시·암호문 비움, `stale`: 오래된 행 삭제. `p_issue` 필수, 현재 발급 식별자와 같을 때만 적용(아니면 `applied=false`). `changed`의 `p_at`은 Auth 변경 직전 시각이며 미래 5분 초과는 22023, 행이 없던 기존 계정은 변경 완료 행 생성). 상담사 삭제(`deleted`) 전환 시 트리거가 행을 지운다.
- **Edge 연동·순서**: `secondcareer-admin-counselors`는 POST·PUT 발급 뒤 저장하고 PATCH `action:'temp-password'`에서 조회, `secondcareer-account`는 change-password 성공 뒤 `changed` 폐기를 호출한다. 키는 서버 Secret `SECONDCAREER_TEMP_PASSWORD_KEY_V1`(32바이트 무작위 base64)과 `SECONDCAREER_TEMP_PASSWORD_ACTIVE_KEY_VERSION`. 배포 순서: Secret → C-03 적용·검증 → 두 Edge → 호환 프런트. 복구 SQL은 암호문·이력 행이 있으면 중단.
- **알려진 한계**: (1) 변경 직후 폐기 실패 계정은 정리 전까지 목록에 `조회 가능`으로 남을 수 있으나 조회는 Auth 상태로 차단된다. (2) 동시 재발급에서 시작·Auth 반영 순서가 엇갈리면 '재발급 필요'로 끝난다(안전 쪽 실패). (3) Edge 저장 실패 시 계정은 생성되고 '재발급 필요'가 된다(키·표·RPC 설정이 없으면 발급 전에 닫힘). (3-1) 마지막 Auth 확인~응답 구간은 외부 시스템이라 잠글 수 없다. (4) 키 회전의 재암호화·폐기는 STEP 7. (5) 이력 보존 기간 미결정.
- **검증 SQL 후속·확인 범위**: `checks/c03-counselor-temp-password-verify.sql`의 `service_role` 대상 `SELECT 1 FROM public.counselor_temp_passwords`는 허용이 기대되므로 기대값을 수정하고 격리 환경에서 롤백 검증을 재실행할 계획이다. DB 적용·검증, 두 Edge 배포, Secret 오류 해결은 사용자 전달 근거이며 6-D/E 실제 Auth 통합, 프런트 연동, Deno 타입 검사, STEP 7 검증은 남아 있다. [PostgreSQL 권한 검사 코드](https://doxygen.postgresql.org/execMain_8c_source.html#l00704)

## C-06 고객사 담당자 계정 삭제 (6-C6, 작성·미적용, 담당자 기능 보류로 적용 보류)

삭제는 접근권한 회수이며 행을 지우지 않는다. 정책 `requirements.md` 10.4·REQ-A-003, 설계는 `step6-workflow.md` 3.1, 보류 결정은 `decisions.md` 1.9-2.
- **상태:** `company_manager_accounts_status_check`를 `active·suspended·deleted`로 바꾼다. preflight가 표 존재·C-06 객체 부재·현재 CHECK가 정확히 `active·suspended`·실행 역할(superuser 또는 bypassrls)을 확인하고 다르면 DDL 전에 중단한다.
- **이력:** `company_manager_access_events`(요청 ID PK, 조직, 담당자, 행위 관리자, 이전 상태 `active/suspended`, 이후 `deleted`, 시각). 계정 FK, RLS, service_role 조회만, 비밀번호·연락처 없음.
- **DB 가드:** `deleted`에서 다른 상태로의 갱신과 삭제 계정에 대한 `company_manager_access` 삽입을 트리거가 22023 `MANAGER_DELETED`로 거부한다(삽입은 계정 행 `FOR SHARE`로 직렬화).
- **RPC:** `secondcareer_delete_company_manager_v1(actor, org, manager, expected_status, request)` security definer·빈 search_path·service_role만 실행. 관리자 `FOR SHARE` → 대상 `FOR UPDATE` → 같은 요청 ID면 기존 결과 → 이미 삭제 22023 → 기대 상태 불일치 40001 → 상태 갱신·이력 삽입(한 트랜잭션).
- **보존:** Auth 사용자·프로필·로그인 매핑·고객사 접근 행·발급 요청·고객사·내담자·진단은 그대로다. 기존 토큰은 담당자 API가 매 요청 계정 상태를 재확인해 막는다(세션 회수 열·Auth ban 없음, 추가 여부는 결정 필요).
- **적용 순서:** ① 14-C `company-manager-accounts.sql` 적용 환경 확인 → ② `c06-company-manager-deletion.sql` → ③ `checks/c06-company-manager-deletion-verify.sql`(읽기 전용) → ④ 수정 Edge 8종 배포(목록은 `step6-workflow.md` 3.1: `secondcareer-admin-company-managers`·`secondcareer-login`·`secondcareer-account`·`secondcareer-company-manager`·`secondcareer-company-manager-progress`·`secondcareer-admin-companies`·`-projects`·`-public-intake-links`). SQL 없이 Edge만 배포해도 삭제는 닫히고 나머지는 동작한다.
- **복구:** `c06-company-manager-deletion.rollback.sql`은 `deleted` 계정이나 이력 행이 있으면 중단한다(되돌리면 삭제 계정 차단이 풀림). 삭제 실행 뒤에는 롤백 대신 정방향 수정.

## D-01 개인정보 비식별화 처리 (2026-12-16 확정 정책, STEP 7 구현 설계·미적용)

정책은 `requirements.md` 10.4, 결정·의뢰부서 확인 사항은 `decisions.md` 1.9-2. 이 절은 코드·SQL에서 확인한 저장 위치와 처리 설계이며 SQL·코드는 없다. 기존 9종 계산식·모집단·권한은 바꾸지 않는다. 근거: 접수 RPC(`a03`)의 `participants` INSERT, `secondcareer-assessment` 입력 필드, `_shared/admin-aggregate.ts`·`admin-analysis-targets.ts` 투영, b01·c01·c03 SQL.

| 위치 | 개인정보·연결 | 통계·운영 사용 | 처리안 |
|---|---|---|---|
| `participants` | `display_name`·`phone`(제출 시 `reg.name`·`reg.phone` 복사), `company_name`(`reg.careers[0].co`), `auth_user_id`. 연결: 조직·`company_id`·`project_id`·`counselor_user_id` | 조직·고객사·프로젝트는 9종 모집단·필터, 상담사 ID는 상담사별 집계 | 연결 열 보존, 이름·연락처 제거(화면 '비식별 처리'). `company_name` 값은 비식별화 시 NULL 처리 설계(열 유지) |
| `assessments.answers`(사전) | `reg`의 이름·생년월일·연락처·이메일·경력·주소·학력·전공·자격·자유기술 등 | 9종은 `pre`, `expect.d32~d36`, A9 `reg.industry`만 읽음 | 통계 항목만 남기고 `reg.careers[*].co`를 포함한 식별·자유기술 제거. 접수본·이력에 복제된 경력 기업명에도 같은 원칙 적용. 연령대·성별·소득·목표 등 범주 항목 보존 여부는 결정 사항 |
| `assessments.answers`(사후) | `sat.q7txt` 자유기술 | `post`, `sat` 점수·선택. `q7txt`는 r7·r9의 의견 수와 키워드 6종 일치에만 사용 | 삭제 전 같은 규칙(`opinionSummary`)으로 의견 유무·키워드 일치값을 저장하고 통계는 원문이 없으면 이 값을 읽는다(계산식 불변). 마스킹은 키워드 일치를 바꿀 수 있어 쓰지 않음 |
| `assessments.result`, 초안 행 | 개인 보고서용 코멘트·키워드, 작성 중 응답 | 통계 미사용. 초안 행 상태는 진행 현황 집계에 사용 | `result` 제거. 초안 행은 상태만 남기고 식별 항목 제거 |
| `assessment_history`, `public_intakes`, `public_intake_requests`·`post_link_requests` | 응답 스냅샷(`before_data`·`after_data`), 접수 `answers`·`token_hash`, 요청 지문 | 미사용 | 스냅샷의 식별 항목 제거(행위자·시각·작업 보존), 접수 응답 제거·토큰 무효화(미제출 초안의 공용 링크 기준은 결정 필요), 요청 지문 파기 |
| `post_link_sessions`, `post_link_limits` | 세션 토큰 해시, 서버 비밀값 섞은 식별 키 해시 | 미사용 | 세션·시도 제한 행 삭제(`secondcareer_post_link_cleanup_v1` 확장 검토) |
| `post_link_events` | 응답 SHA-256 | 감사 | 응답 해시 제거(짧은 응답은 대입 추정 가능), 작업·시각 보존 |
| `participant_registration_requests` | 이름·연락처·`login_id`(연락처 뒤 8자리) | 종료된 구형 경로 | 식별 열 제거. CHECK(`login_id=right(phone,8)`)·유일 제약과 충돌하므로 처리 방식 설계 필요 |
| Auth·`user_profiles`·`server_login_lookup`(전환기 내담자 계정), 세션 | 로그인 식별자·세션 | 미사용 | 세션 회수, 로그인 매핑 제거, Auth 계정 삭제 또는 식별값 교체(결정). DB 밖이라 2단계 |
| 배정·분류·연결 이력, `post_approvals`, 상담사 접근 이력 | ID만 | 분류 이력 | 보존 |
| sessionStorage·서버 백업·시스템 밖 출력물 | 토큰만 / 처리 전 전체 / 인쇄된 보고서 | — | 토큰은 서버 무효화로 충분. 백업은 선택 삭제 불가(보존 주기 고지, 복원 시 처리 이력으로 재적용). 출력물은 회수 불가(운영 안내) |

상담사(`counselor_details`·발급 요청 표·임시 비밀번호 이력)와 고객사 담당자의 개인정보는 이번 정책 대상이 아니며 보존기간은 미결정이다.

**통계 보존 최소 데이터.** 참여자 ID·조직·고객사·프로젝트(유형·기간은 `client_projects`), 단계별 상태·제출 시각, 사전 `pre`·`expect.d32~d36`·A9, 사후 `post`·`sat` 점수·선택·의견 파생값, 상담사 ID. 고객사 ID 및 미분류 상태를 보존하며, 원문·복제 기업명 제거 전후에 고객사별 인원, 대상 ID 집합, 유효 모집단과 9종 수치를 대조한다.

**보관기한 계산(설계, 세부는 결정 필요).** 기준일은 프로젝트 사업 종료일(2026-12-16 확정, 비활성화일 아님). 만료일은 현재 연결 프로젝트 `end_date`(KST)+1년이며 저장하지 않고 실행마다 계산한다. 미분류는 자동 대상에서 빼고 '기한 확인 필요'로 관리자에게 보인다. 재분류로 기한을 늘리는 경우·종료일 단축 시 즉시 처리 여부·윤년 규칙은 결정이 필요하다.

**공통 처리 로직.** 자동·수동이 같은 서버 전용 RPC(service_role만 실행, 빈 search_path)를 쓴다.
- 입력: 행위자(자동은 시스템 표식), 조직, 참여자, 방식, 사유 코드, 요청 ID. 내담자 한 명을 한 트랜잭션으로: 참여자 행 잠금(분류·배정·사후 RPC와 같은 순서) → 조직·대상·권한 재확인 → 자동은 기한 재계산, 수동은 관리자 권한·요청 근거 확인 → 파생값 저장 → 위 표 항목 제거 → 처리 표식 → 처리 이력 행(대상 ID·방식·요청 ID·시각·항목별 건수·결과, 원문 없음).
- 멱등·재시도: 같은 요청 ID는 같은 결과, 처리된 대상은 '처리됨'. 배치는 내담자별 독립 트랜잭션이며 실패는 코드·시각을 남기고 재시도, 반복 실패는 관리자 확인 목록에 올린다.
- Auth는 DB 밖이라 DB 처리 후 '계정 정리 대기'로 표시하고 Edge가 Auth를 정리한 뒤 완료를 기록한다. 실패해도 DB 처리는 유지되고 로그인·API는 처리 표식으로 막으며 완료로 보고하지 않는다. 재처리는 같은 요청 ID로 Auth 정리만 다시 한다(멱등, 반복 실패는 관리자 확인 목록).
- 확인 절차(`requirements.md` 10.4): 수동 처리는 실행 전 서버가 계산한 미리보기(대상 수·연결 행 수·통계 영향·복구 불가)를 보이고 관리자 확인 뒤 실행 시 재확인한다. 자동 처리는 건별 확인 없이 실행 시점에 대상·기한을 재계산해 기한이 지난 대상만 처리하고 결과·실패를 이력에 남긴다(사전 안내·실패 알림은 결정 사항).
- 처리 후 개인 단위 경로(개인 보고서, 사후 매칭·비교, 내담자 목록·상세 개인정보, 응답 수정·재계산)는 처리 표식을 검사해 거부한다(사후 매칭은 명시적으로도 제외).
- 자동 실행은 예약 작업(pg_cron 또는 예약 Edge 호출, 선택·비용은 결정)으로 매일 한국시간 기준.

**검증(STEP 7).** 합성 데이터로 처리 전후 전체·고객사·프로젝트·유형·업종·기간·비교·추이 조건의 9종 응답과 PDF/PPT 텍스트가 같은지 확인하고, 운영 실행은 배치마다 영향 조직 9종 요약을 전후 비교해 다르면 중단하는 방안을 검토한다(성능 확인 필요). 재시도·동시 사후 제출·재분류 경합, 처리 표식 우회(직접 RPC·구형 경로), 백업 복원 후 재적용도 검증한다.

**테스트 데이터 정리(STEP 7).** 합성 데이터 식별 기준(예: `STEP3D_TEST_` 접두와 생성 ID 기록)으로 목록·건수를 확인하고 승인 후 FK 순서대로 한 트랜잭션에서 물리 삭제하며 전후 건수를 대조한다(운영 데이터가 섞이면 중단). 실데이터 운영 전 환경 분리 방식은 결정 사항이다.

## RLS 및 권한

신규 테이블은 RLS를 활성화하고 PUBLIC·anon·authenticated의 직접 접근을 차단하며 서버에 필요한 최소 권한만 둔다. 서버 역할은 RLS를 우회하므로 서버·RPC의 조직·역할·대상 검증을 유지한다. 기존 participants 직접 조회 정책을 회귀 검증하고 분류 RPC의 일반 사용자 직접 실행을 차단한다. 기존 사전진단 응답·결과물 접근 권한을 유지한다.

## 미확정 정책

사후 본인 확인 수단 강화·비용, 동일 내담자 반복 사업 참여, 기간별 효과성 지표·비교 기준, 관리자 임시저장 열람 범위, 관리자 사후 표시·출력(REQ-C-010), 링크 비활성화·만료 시 작성 중 설문 처리, 대규모 접수 규모·요청 제한, 개인정보 보관기한 세부와 세션·시도·감사 기록 보관 기간(원칙은 D-01), 기존 로그인 사후 경로 종료 시점은 관련 기능 개발 전 확인한다. 실제 고객 서비스 전 환경 분리·장기 토큰 회수·복구 인증은 STEP 7에서 검토한다.
