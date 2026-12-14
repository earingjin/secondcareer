# 2027-01 프로젝트 데이터 설계

## STEP 3-C 기준 적용 이력 (A-05)

A-05 `20261202081435 / a05_counselor_access_lifecycle`(기준 `f119f0e`)이 실제 DB에 적용됐다. `user_profiles`에 상담사 계정 상태·상태 수정 시각·세션 차단 기준 시각 열 3개, 감사 이력 테이블과 restrictive RLS 8개, 기존 RPC 가드 3개를 추가했으며 기존 RLS 15개는 유지했다. STEP 3-C는 신규 SQL 없이 A-03의 `public_intake_links` 스키마를 그대로 사용한다. 실제 검증 범위와 미검증 항목은 `implementation-status.md`를 따른다.

## STEP 3-A A-04 고객사·최초 프로젝트 등록

A-01의 고객사·프로젝트 스키마와 권한을 사용한다. 적용 대기 SQL supabase/proposals/a04-company-first-project.sql은 서버에서 확인한 관리자·조직을 다시 검증하는 서비스 역할 전용 SECURITY INVOKER RPC를 정의한다. 기존 고객사 필수 컬럼과 유일 제약 및 양쪽 자동 ID를 유지한다. 최초 프로젝트의 기간·PM을 양쪽에 저장하며 두 INSERT는 같은 DB 트랜잭션에서 실행한다. 프로젝트 INSERT가 실패하면 예외를 전파해 고객사 INSERT도 롤백한다. 기존 테이블 권한을 확대하지 않는다.

기존 고객사 단독 생성 계약을 유지하며 동시 등록 요청은 하나의 RPC로 처리한다. 이후 기간 및 PM 변경은 각 레코드에만 반영한다. 신규 프로젝트 등록·재활성화는 고객사 상태를 별도로 읽고 저장하므로 두 동작 사이에 고객사가 비활성화되는 경합이 가능하다. 같은 프로젝트의 동시 수정은 expectedUpdatedAt과 DB 갱신 시각 비교로 차단한다. A-04 적용과 실제 DB 원자성·역할 권한 검증은 별도 승인 대상이다.

## 2026-12-02 A-03 확정 설계

이 절이 아래 과거 A-03 만료 설명보다 우선한다. 공용·고객사별·프로젝트별 사전 링크 관리는 STEP 3 관리자 화면·서버 API에서 필수 구현한다. 조직과 연결 대상은 복합 FK로 제한하고 발급 이후 변경을 막는다. 기존 링크는 ID·조직·활성·만료·생성 시각을 보존하며 관리용 이름을 부여한다. 사후 링크의 활성화는 B 구조 검증 및 별도 승인 전 DB에서 차단한다.

신규 public_intakes.expires_at은 NULL이고 기존 유한값은 그대로 유지한다. RPC는 링크 유효성과 토큰 해시를 검증하고 서버에서 읽은 고객사·프로젝트 값을 저장한다. 지정 고객사·프로젝트가 비활성이면 신규 시작·제출을 차단하며 상태가 저장 중 바뀌지 않도록 행을 잠근다. 링크 자체가 유효하면 기존 조회·임시저장과 성공 제출 재시도를 유지한다. 기존 작성 중 응답의 사업 종료 처리는 미확정이다.

STEP 2-8은 사용자가 가상 테스트용이라고 설명한 기존 Supabase에서 별도 승인 후 선별 검증한다. 복구 방안을 확보하고 NULL 만료 응답 호환 프런트엔드를 먼저 제공한다. 실제 고객 서비스 전 장기 토큰 회수·복구 인증·보존 기간과 환경 분리를 검토한다.

승인된 A 설계 방향이다. 실제 구현 또는 운영 적용 완료가 아니다. B 구조는 보류한다. 실제 SQL 작성 전 기존 제약과 운영 스키마 기준선을 확인하고 운영 DB 변경·배포는 별도 승인한다.

## A-01 프로젝트 기반 구조

신규 `client_projects` 설계:

| 컬럼 | 형식 및 제약 |
|---|---|
| id | UUID PK NOT NULL, 자동 UUID |
| organization_id | UUID NOT NULL |
| company_id | UUID NOT NULL |
| name | TEXT NOT NULL, 공백 입력 금지 |
| project_type | TEXT NOT NULL |
| start_date, end_date | DATE NOT NULL; start_date <= end_date |
| pm_name, pm_email, pm_phone | TEXT NOT NULL |
| status | TEXT NOT NULL, 기본 active, active/inactive만 허용 |
| created_at | TIMESTAMPTZ NOT NULL, 자동 생성 |
| updated_at | TIMESTAMPTZ NOT NULL, 자동 생성 및 갱신 |

`UNIQUE(organization_id, company_id, id)`와 동일 조직 고객사를 참조하는 복합 외래키를 둔다. ID·조직·소속 고객사 변경을 제한하고 연결 데이터 연쇄 삭제를 금지한다. 유형 초기 후보는 `reemployment`(재취업지원서비스), `outplacement`(전직지원서비스), `corporate_consulting`(기업컨설팅)이며 최종 목록은 미확정이다.

기존 `client_companies` 컬럼과 정보를 유지한다. 신규 고객사와 최초 프로젝트를 함께 등록하면 실제 입력값을 기존 고객사 필수 컬럼에도 저장하고 하나의 트랜잭션으로 처리한다. 이후 프로젝트 변경 시 기존 고객사의 기간·PM 정보를 자동 덮어쓰지 않는다.

`participants`에 nullable UUID `project_id`를 추가하고 기존 `id`, `company_id`와 `auth_user_id` 유일 제약을 유지한다. 미분류를 허용하며 프로젝트가 있으면 고객사가 필수다. `(organization_id, company_id, project_id)` 복합 외래키를 설계한다. `assessments`의 `(participant_id, phase)` 유일 제약을 유지한다. 복합 외래키 참조 대상에 필요한 기존 유일 제약은 SQL 작성 전에 확인한다.

## A-02 분류 및 배정 이력

`participant_assignment_events`에 nullable UUID `before_project_id`, `after_project_id`와 kind 허용값 `classification` 추가를 검토한다. 기존 `secondcareer_assign_participant_v1` 호출 계약과 상담사 배정을 유지한다. 기존 이력 INSERT에 컬럼 목록을 명시하고 재시도 계약을 보존한다.

신규 분류 RPC 후보 `secondcareer_classify_participant_v1` 입력은 `p_actor`, `p_org`, `p_participant`, `p_company`, `p_project`, `p_expected_company`, `p_expected_project`, `p_request`다. 관리자 역할·조직 검증, 행 잠금, 이전 분류값 비교, 중복 요청 방지 및 변경 이력을 유지한다. 프로젝트가 연결된 내담자의 고객사만 변경하려는 기존 경로는 안전하게 거부하고 신규 분류 경로를 사용한다.

## A-03 설문 링크 구조

기존 `public_intake_links`에 `name TEXT NOT NULL`, `phase TEXT NOT NULL DEFAULT pre`, `company_id UUID NULL`, `project_id UUID NULL`, `updated_at TIMESTAMPTZ NOT NULL`을 추가하는 설계다. 기존 링크 ID·활성화 여부·만료일·URL을 보존하고 기존 링크는 사전진단으로 분류하며 관리용 기본 명칭을 부여한다.

회사·프로젝트 모두 NULL이면 공용, 회사만 지정하면 고객사별, 둘 다 지정하면 프로젝트별이다. 연결 정보의 조직·고객사·프로젝트 일치를 강제하고 발급 이후 ID·조직·진단 유형·고객사·프로젝트 연결 대상을 변경하지 않는다.

기존 `secondcareer_public_intake_v1` 호출·반환 계약 유지를 우선한다. 기존 RPC에서 `phase=pre`를 검증하고 지정 링크 제출 시 서버가 확인한 고객사·프로젝트 ID를 원자적으로 저장하도록 확장한다. 기존 토큰 해시·만료·임시저장·요청 제한·멱등성·계산·제출 계약을 보존한다. 신규 사후 링크는 B 구조 검증 및 별도 승인 전 DB 수준에서 활성화를 금지한다.

## RLS 및 권한

`client_projects`의 RLS를 활성화하고 PUBLIC, anon, authenticated의 직접 접근을 차단하며 서버에 필요한 최소 권한만 부여한다. 서버 역할의 RLS 우회 가능성을 고려해 서버·RPC의 조직·역할·대상 검증을 유지한다. 기존 participants 직접 조회 정책을 회귀 검증하고 신규 분류 RPC의 일반 사용자 직접 실행을 차단한다. 기존 사전진단 응답·결과물 접근 권한을 유지한다.

## B 사후진단 인증 및 접근권한 — 보류

이번 A 개발에서는 구현하지 않는다. 본인 확인 후 일시적 접근권한을 기존 `participant_id`에 연결하는 구조를 검토한다. `public_post_access`, 인증 요청·세션 테이블 및 추가 감사 이력의 구체 스키마는 보류한다. 기존 `post_approvals` 및 사후진단 RPC를 삭제하거나 인증 조건을 완화하지 않는다. 기존 로그인 경로를 단계적으로 전환하고 기존 사후 응답·통계를 보존한다.

`SECONDCAREER_POST_DRAFT_ENABLED`는 기존 통합 분석에도 영향을 미치므로 접수 기능 종료와 관리자 통계 열람 제어를 분리해야 한다. 본인 확인 및 서버 권한 검증 전 신규 사후 접수를 활성화하지 않는다.

## 미확정 정책

사후 본인 확인 수단·비용, 동일 내담자 반복 사업 참여, 기간별 효과성 통계 기준, 관리자 임시저장 열람 범위, 최종 프로젝트 유형, 재분류의 과거 통계 반영, 관리자 사후 표시·출력, 링크 비활성화·만료 시 작성 중 설문 처리, 대규모 접수 규모·요청 제한, 기존 로그인 사후 종료 시점은 관련 기능 개발 전 확인한다.
