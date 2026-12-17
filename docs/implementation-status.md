# 요구사항별 구현·검증 상태

요구사항 ID별 최신 구현 상태와 검증 근거를 관리하는 기준 문서다. 요구사항은 [requirements.md](requirements.md), 결정은 [decisions.md](decisions.md), 보안 원칙은 [security-architecture.md](security-architecture.md), 일정·단계는 [development-plan.md](development-plan.md)를 따른다. 과거 갱신 서술은 Git 이력에 남아 있으며 이 문서에는 현재 유효한 상태만 둔다.

## 1. 기준·판정 정의

### 1.1 조사 기준

- **최초 전체 조사:** 2026-11-05, HEAD `1caebc76e9317c56757a7d17c5a6553887ddbbfd`(브랜치 `dev-005-counselor-pagination`)에서 요구사항 44건의 코드 경로를 정적으로 비교했다. 구현 판정은 운영 준비나 배포 승인이 아니다.
- **이후 변경별 검증:** 각 행은 해당 기능을 바꾼 작업 시점의 근거와 검증을 기록한다(4절). 현재 HEAD로 44건을 전부 재검증한 것이 아니며 새 변경이 있으면 해당 ID 행만 갱신한다.
- 계산 엔진·문항·판정·보고서 형식은 변경하지 않았고 레거시 기준(`legacy/index.original.html`, SHA256 `62fc9dd4…ad310`)은 모든 검증 시점에 일치했다.

### 1.2 구현 상태 (4종)

- **구현:** 요구 기능의 주요 코드 경로 확인(배포·보안·동작 성공 보증 아님). **부분 구현:** 일부 경로만 있거나 적용 조건이 남음. **미구현:** live·서버 경로에서 찾지 못함(레거시 데모만 있으면 이 범주). **판정 보류:** 정책 미확정·근거 부족(현재 0건).

### 1.3 검증 상태 (5종, 구현 상태와 혼용하지 않는다)

- **정적 코드 확인**(코드·설정·테스트 파일을 읽음, 실행 아님), **로컬 테스트 확인**(모의 서버·HTTP·Chromium headless·정적 SQL 검사, 실제 DB·Auth·RLS 증거 아님), **실제 브라우저 확인**, **실제 서버·DB 확인**(배포된 Edge·합성 데이터의 기존 Supabase 테스트 환경), **미검증**.

코드·테스트 파일의 존재와 과거 결과는 이번 변경의 통과나 운영 검증을 뜻하지 않는다. 미확정 요구사항은 코드가 있어도 완료로 세지 않는다. 실행하지 않았거나 실패·시간 초과한 테스트는 통과로 쓰지 않는다.

### 1.4 우선순위 (제안이며 일정·승인이 아니다)

P0 보안·무결성·운영 검증(접근 통제 미완성은 역할과 무관하게 P0), P1 상담사 페이지네이션·관리자 기반, P2 관리자 분석·출력, P3 고객사 후속 기능.

### 1.5 표기

`live/`=`src/live/`, `assessment`=`supabase/functions/secondcareer-assessment/index.ts`, `account`=`…/secondcareer-account/index.ts`, `register`=`…/secondcareer-register-participant/index.ts`, `_shared/`=`supabase/functions/_shared/`. 테스트는 `tests/` 아래. "모의"는 모의 서버·합성 데이터. 모든 실제 환경 검증은 합성 데이터의 기존 Supabase 테스트 환경이다.

## 2. 역할별 집계

구현률 = 구현 ÷ (구현 + 부분 구현 + 미구현). 부분 구현은 완료로 세지 않고 판정 보류는 분모에서 제외한다. 비율은 코드 경로 판정일 뿐 운영 완성도가 아니다.

| 역할 | 구현 | 부분 구현 | 미구현 | 보류 | 구현률 | 막대 |
|---|---:|---:|---:|---:|---:|---|
| 참여자 | 5 | 3 | 0 | 0 | 5/8 = 62.5% | ██████░░░░ |
| 상담사 | 4 | 6 | 0 | 0 | 4/10 = 40.0% | ████░░░░░░ |
| 관리자 | 11 | 5 | 0 | 0 | 11/16 = 68.8% | ███████░░░ |
| 고객사 담당자 | 0 | 6 | 0 | 0 | 0/6 = 0% | ░░░░░░░░░░ |
| 공통 비기능 | 0 | 4 | 0 | 0 | 0/4 = 0% | ░░░░░░░░░░ |
| 합계 | 20 | 24 | 0 | 0 | 20/44 = 45.5% | █████░░░░░ |

집계 경과: 최초 조사 8/17/18(18.6%) → 관리자 분석·출력 구현(STEP 08~13) 20/18/5(46.5%, 보류 1) → 고객사 담당자 14-C·D 반영 20/23/0(보류 1) → 2026-12-14 STEP 4에서 REQ-C-010 보류→부분 구현, 현재 20/24/0/0. STEP 3·4 실제 환경 검증은 상태 전환을 일으키지 않았다. REQ-A-016의 직접 PDF 다운로드만 미확정이라 계산에 넣지 않는다.

## 3. 요구사항별 점검표

### 3.1 참여자

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-P-001 | 발급 계정 로그인 | 부분 구현 | `live/api.js` login, `live/app.js` doLogin, `live/login-view.js`, `account`. 기존 계정의 사후진단 로그인·비밀번호 변경 유지, 일반 진입의 사전 작성 화면 제거(2026-11-23) | 로컬: `login-fallback`, `post-survey`, `registration-server`. 실제 서버·DB(2026-12-14, 합성): 무로그인 사전 링크 3종의 제출·자동 분류·연결 확인(P-005·006과 공통, 계정 로그인 자체의 개별 기록 없음) | 참여자 계정 로그인의 실제 업무 동작·운영 Auth 계약 미검증(`secondcareer-login` v8 배포·원본 일치는 2026-12-03 확인) | P0 |
| REQ-P-002 | 개인정보 수집·이용 동의 | 구현 | `live/survey-view.js` wConsent, `live/public-survey.js`, 서버 missing/sanitize(동의 없으면 저장 RPC 호출 전 거부) | 로컬: `contract`, `mobile-survey`, `public-survey-browser`, 익명 서버 모의 | 고지 문구 법적 검토, 동의 철회 후 보관·삭제 미확정, 실제 저장 미검증 | P0 |
| REQ-P-003 | 기본정보·경력목표 입력 | 구현 | `live/survey-view.js` wReg/wGoal, `assessment` cleanAnswers | 로컬: `mobile-survey` | 실제 저장·재접속 미검증 | P1 |
| REQ-P-004 | 사전진단 15문항·서비스 기대 응답 | 구현 | `live/survey-view.js` wDiagPre/wExpect, `src/js/00-question-defs-module.js` | 로컬: `contract`, `mobile-survey`, 무로그인 화면 320·375·1440px | 실제 배포 자산·서버 동일성 미검증, 고지문 법적 검토 | P1 |
| REQ-P-005 | 작성 중 저장·이어쓰기 | 구현 | `live/app.js` flushDraft/hydrate, `live/public-survey.js`(토큰·접수 ID는 탭 sessionStorage, 응답은 메모리·서버 draft), `assessment` draft, 공개 접수 서버 | 로컬: `mobile-survey`, `public-survey-browser` 17(실패 저장 재시도·제출 중 잠금), 서버 모의. 실제 서버·DB(2026-12-14): 이어쓰기·중복 방지 확인 | 동시 편집, 실제 브라우저·기기 터치·키보드 미검증 | P0 |
| REQ-P-006 | 사전 최종 제출·수정 제한 | 구현 | `live/app.js` submit/editable, `live/survey-view.js` vWizard, `assessment` submit, `secondcareer-public-assessment`(토큰 해시·만료·quota·원자 저장·멱등) | 로컬: `registration-browser`, `e2e`, 익명 서버 모의 43. 실제 서버·DB(2026-12-14): 사전 링크 3종 제출·자동 분류·중복 방지, 만료·비활성·무효 토큰 거부 확인 | 직접 DB 경로 잠금·RLS, 제출 응답 유실 재시도의 실제 DB 동작 미검증 | P0 |
| REQ-P-007 | 무로그인 사후진단·만족도 설문(식별정보 일치 매칭, 신규 경로 승인 불필요) | 부분 구현 | `live/public-post-survey.js`, `secondcareer-public-post`, `shared/post-identity.ts`·`post-validation.ts`, `proposals/b01-post-identity-link.sql`; 기존 로그인 경로 `live/app.js` startPost, `assessment` post-draft/post-submit | 로컬(2026-12-14): `post-link-server` 25, `post-link-browser` 14, `post-step4-followup-server` 8, `post-draft-server`, `post-survey` 통과. 실제 서버·DB(2026-12-14, 합성·배포 Edge): 매칭·임시저장·제출 7/7 일치, 중복 없음, 이후 링크 비활성 복원 | 사후 링크 활성화 보류 해제(2026-12-17, 코드·SQL 준비·로컬 테스트까지, 커밋 `6262bb8`): 관리 화면 링크별 활성·비활성화, 서버 준비 상태(`postIntakeReady`) 확인 시에만 활성화, `proposals/b02-post-link-activation.sql`은 미적용. 실제 DB·환경변수·배포·실제 접수 미검증. `blocked`·`expired`·`resumed`·시도 한도 429·재매칭 이월·실제 잠금·보존 기간 미검증(STEP 7 필수) | P0 |
| REQ-P-008 | 개인 결과보고서 직접 조회·인쇄 제한 | 부분 구현 | `live/app.js` openRes, `assessment` reportId 역할 검사 | 로컬: `reports`, `assessment-notice-server` | 참여자 직접 URL·API 거부의 실제 환경 확인 기록 없음, 직접 DB·RPC 경로 전반 차단 미검증 | P0 |

### 3.2 상담사

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-C-001 | 내담자 등록·조회·관리 | 부분 구현 | `live/participant-registration.js`, `register`, `assessment` participantQuery. 상담사 직접 등록 제거(2026-11-17), 본인 담당 조회·관리 유지, 고객사 ID 선택 권한 미확대. `_shared/official-companies.ts` 및 `live/counselor-view.js`의 고객사명 조회·검색, 고객사 ID·미분류 필터. 상담사 참여자 목록의 입력 기업명 복제 열 반환 제거(6-D/E) | 로컬: 직접 등록 제거·`companyId` 거부 회귀, 고객사 변경·해제·조회 장애 시 목록 유지(모의·Chromium). 실제 서버·DB(2026-12-14): 상담사 발급·분류·배정(배정 인원 1명, REQ-A-002 공통) | 등록 플래그·SQL 실제 적용, 관리 범위 검증. 배정 상담사 제한은 관리자 companyId 신규 등록에만 적용. 고객사 변경의 실제 서버·DB 미검증 | P0 |
| REQ-C-002 | 담당 내담자 사전·사후 진행 상태 | 부분 구현 | `live/counselor-view.js` 담당 전체 집계·사후 상태·무로그인 미지원 표시, `assessment` postStatus | 로컬: 상담사 UX·사후 기능 브라우저 통과 | 실제 서버·DB 미검증, 사후 상태는 프런트·서버 게이트와 DB에 의존 | P1 |
| REQ-C-003 | 이름 검색·상태 필터 | 구현 | `live/counselor-view.js` 이름·기업·상태 필터, `live/app.js` filterCounselor | 로컬: 합성 데이터 검색·필터·전체 집계 | 실제 대량 데이터 미검증 | P1 |
| REQ-C-004 | 내담자 목록 페이지네이션 | 부분 구현 | `assessment` readAll 반복 조회, `live/counselor-view.js` 20명 단위 정렬·이동·필터 연계 | 로컬: 합성 25명 이동·필터 | 실제 대량 데이터·서버 조회 경계 미검증 | P1 |
| REQ-C-005 | 승인 범위의 응답 수정·재계산 | 구현 | `live/app.js` persistEdit(세션·권한 오류 보호), `assessment` edit, `src/js/05-engine.js` recomputeResultCore | 로컬: 저장 성공·실패·401/403 등 10건. 실제 서버·DB(2026-12-14): 응답 수정·재계산 저장, 변경량과 해당 영역 원점수 차이 일치·나머지 영역 유지, 수정 이력 확인 | 구체적 허용 범위 미확정, 이력 보관 정책 | P0 |
| REQ-C-006 | 개인 결과보고서 조회·인쇄 | 구현 | `live/app.js` openRes/fitSheets, `live/counselor-view.js` 결과물 메뉴, `assessment` report. 개인 보고서 3종(고객정보 1쪽·상담사용 5쪽·내담자용 3쪽, 공용 `shared/report.ts`), 조회 시점 고객사 표시, 설문 기업명은 저장된 경력 항목에 사용(6-D/E) | 로컬: `reports` 23, 상담사 UX 12, Chromium PDF 쪽수·200자 고객사명, 관리자 출력과 같은 인쇄 본문. 실제 서버·DB(2026-12-14): 보고서 API HTML 3종 조회 | 실제 인쇄 장치·긴 입력 인쇄(확대 비율 축소 가능), 세부 출력 검증(STEP 7). 고객사 변경의 실제 서버·DB 미검증 | P1 |
| REQ-C-007 | 사후진단 안내(신규 무로그인 경로는 승인 불필요, 기존 로그인 경로 승인은 전환 기간 유지) | 부분 구현 | `live/counselor-view.js` postCell·linkGuide, `live/assessment-notice.js` postLinkNotice, `live/app.js` post-approve·copy-post-link, `assessment` postLinkGuidance | 로컬(2026-12-14): `post-step4-followup-server` 8, `-browser` 6, `post-survey`, `post-draft-server`, `counselor-ux` 통과 | 링크 비활성이라 실제 안내 불가, 안내 문구 미확정, 실제 안내 흐름 미검증 | P0 |
| REQ-C-008 | 다른 상담사 내담자 접근 차단 | 부분 구현 | `assessment` participantQuery 조직·담당 필터, `register`, A-05 restrictive RLS·상태 가드 | 로컬: `assessment-notice-server`, `post-draft-server`. 실제 서버·DB(2026-12-14): 상담사 미배정 보고서·사후 비교 거부, 비활성·재활성·논리 삭제 후 기존 세션 차단 | 타 조직 접근 경계(BLOCKED, 단일 조직 환경), 직접 DB·RPC·재배정 우회 미검증(STEP 7 필수) | P0 |
| REQ-C-009 | 통합 분석보고서 생성·조회·관리 차단 | 구현 | `secondcareer-admin-aggregate`는 `_shared/admin-access.ts`로 admin만 허용(상담사 403), 상담사 화면에 통합 보고서 메뉴·호출 없음 | 로컬: `admin-aggregate` 상담사·참여자·기타 역할 거부. 실제 서버·DB(2026-12-14): 상담사의 통합 분석 요청 거부 | 직접 DB·RPC 경로 미확인. 생성·관리 API가 생기면 같은 거부 재검증. 레거시 상담사 메뉴는 데모에만 존재 | P0 |
| REQ-C-010 | 상담사 사후 응답·비교 차단, 관리자 범위 열람 | 부분 구현 | `assessment` `?compare=` 403, `secondcareer-admin-post-compare`, `shared/post-compare.ts`, restrictive RLS(`b01`), 상담사 비교 UI 제거, `live/compare-view.js`·`admin-directory-view.js`·`app.js` openAdminCompare | 로컬(2026-12-14): `post-compare-admin-server` 4, `post-step4-followup-*`, `post-draft-server` 통과. 실제 서버·DB(2026-12-14): 관리자 비교 6/6, 상담사 비교 거부·목록 사후 답안 없음·Data API 사후·링크 테이블 읽기 차단 11/11(대조군 사전 응답 직접 읽기도 403) | 관리자 표시·출력 형식 미확정(현재 기존 비교 화면 재사용)이라 완료로 세지 않음. 타 조직 접근은 STEP 7 | P1 |

### 3.3 관리자

레거시 `aReport`·`rp1`~`rp9`는 운영 API의 구현 근거로 계산하지 않는다(레거시 비교 기준으로만 사용). 통합 분석은 `secondcareer-admin-aggregate`(v6 배포·원본 일치 2026-12-03)와 `_shared/admin-aggregate.ts`에서 서버 계산하며, 모든 관리자 API는 서버 프로필의 admin 역할·`organization_id`만 범위로 쓰고 서비스 역할 키로 읽으므로 범위 제한은 함수 코드의 조직 필터에 의존한다.

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-A-001 | 기업·운영 정보 관리 | 부분 구현 | `secondcareer-admin-companies`(고객사 마스터 등록·조회·수정·상태 전환, `section=counselors` 다대다 배정), `secondcareer-admin-projects`, `secondcareer-admin-public-intake-links`(사전 링크 생성·이름·KST 종료일·활성 전환, 사후 링크는 생성·URL 복사만), `live/admin-companies.js`·`admin-projects.js`·`admin-intake-link-manager.js`, A-01~A-04 DB. 6-C6(커밋 `98ceff6`): 비활성화 전 서버 영향 확인(`GET ?view=impact`, `IMPACT_CHANGED`)·링크 관리 개선(링크 목록 20개 페이지). 보완(기준 `98ceff6`, 미커밋): 재활성화 영향 확인·종료일 경과 링크 확인·영향 키에 표시 건수·상태 포함(`requirements.md` 10.4, `step6-workflow.md` 3.1) | 로컬: 서버·Chromium 회귀, 6-C6 1280/1440/1920(`business-closure-server` 6·`admin-intake-link-management`·`admin-companies-browser` 포함 138건 통과). 실제 서버·DB(2026-12-14): 고객사·프로젝트 등록·수정, 사전 링크 3종 관리·제출 연결, 관리 API 사전 요청 204·무인증 401 | 로고·보고서 설정·나머지 운영 설정·감사 기록 미구현. 기존 참여자 자동 이관 없음. `client-company-counselors.sql` 적용 상태 미확인. 6-D/E 지정 링크·공용 링크 분류 회귀는 4절. 실제 링크 저장·비활성화 경합, 재활성화 뒤 접수 RPC 동작, 영향 재계산–갱신 경합 미검증 | P1 |
| REQ-A-002 | 상담사·참여자 계정 관리 | 부분 구현 | `secondcareer-admin-counselors`(발급 POST·상태 PATCH·재발급 PUT, 삭제 ID 재사용 409), `secondcareer-admin-directory`·`admin-participant-assignment`, `register`(관리자 고객사 선택 후 고정 ID 일괄 등록), `secondcareer-admin-unlinked`·`-unlinked-link`(4-A/4-B), `live/admin-counselors.js`·`admin-directory-view.js`, A-05 계정 상태·세션 회수, `officialCompanies` 고객사 ID별 집계·미분류, 고객사명 검색·고객사/프로젝트 ID 필터, 입력 기업명 목록 경로 제거(6-D/E). 6-C1~C5: 정책 확정, 개인정보 저장 DB, API·화면(개별·엑셀 일괄등록·정보 수정), 임시 비밀번호 조회(`decisions.md` D6-06) | 로컬(합성 모의 DB/Auth, Postgres 통합 아님): `counselor-password-reissue-server` 9, `counselor-registration-browser` 12, `counselor-lifecycle-server`, 2026-12-15 `counselor-details-server` 13, `counselor-excel-browser` 17, `counselor-temp-password-server` 15·`-browser` 5. 실제 서버·DB(2026-12-14): 발급·최초 비밀번호 변경·분류·배정, 비활성·재활성·삭제·ID 재사용 거부·기존 세션 차단, 감사 이벤트 보존. 사용자 전달: c01 `20261215075105`·c02 `20261215085409`(롤백 검증)·C-03 `20261215094208` 적용·검증, 상담사 관리 Edge v16 배포 6/6 일치 후 계정 관리 Edge v23·상담사 관리 Edge v21, Secret Base64 오류 해결 | **재발급은 Edge v16 배포(2026-12-15)가 확인됐으나 실제 재발급·세션 무효화 미검증, 동시성 보강은 STEP 7 필수(5.2)**. 등록·복구·배정 잠금 SQL 제안 미적용(5.2). 재배정 정책·상담코드 미확정, 계정 변경 감사 기록 없음. 저장소 C-03 검증 SQL의 `SELECT 1` 권한 기대값 수정 필요. 실제 사용자 통합 검증은 6-D/E. 고객사 집계의 실제 서버·DB 미검증 | P1 |
| REQ-A-003 | 고객사 담당자 계정 관리 | 부분 구현 | `secondcareer-admin-company-managers`(목록·발급·정지/재활성·고객사 접근 부여/해제), `live/admin-company-managers.js`, 전용 완료/복구 RPC SQL, 이메일 로그인 계약. 6-C6(커밋 `98ceff6`): 계정 삭제(접근권한 회수) Edge·화면·C-06 SQL 작성, 비활성 고객사 담당자 차단. 보완(미커밋): 삭제는 영향 키 필수(400 `IMPACT_CONFIRMATION_REQUIRED`), 플래그 비활성 시 모든 담당자 API 503. 6-D 보류 UX는 `account` 응답의 명시적 활성 확인 전 관리 영역과 호출을 차단 | 로컬: 6-D 화면·호출 차단(4절), 발급·접근 해제·재연결·정지·비밀번호 비노출 회귀, 6-C6 모의(삭제 전 차단 RPC 없음 503, 영향 확인·취소, 로그인·기존 토큰·재활성화·권한 부여 거부, 이력 보존, 중복·동시·응답 유실, 복수 고객사 선택적 차단). 실제 서버·DB(2026-12-14): 정지·접근 회수 확인 | 운영 Auth·RLS·역할 CHECK 정의·SQL 적용 상태 미확인, 결과 불명확 예약·미연결 Auth 수동 확인, 비밀번호 자동 재발급 미제공, 감사 기록 없음. **C-06 실제 DB 미적용·Edge 미배포**, 트리거·잠금 미검증. 2026-12-16 사용자 결정으로 **기능 보류**(`decisions.md` 1.9-2). 재개 시 정책: 비활성 고객사 신규 발급·권한 부여 차단, 삭제 담당자 Auth 세션 회수·ban | P0 |
| REQ-A-004 | 전체 진단 진행·완료율·미완료 현황 | 구현 | `secondcareer-admin-progress`(조직 범위, 허용 요청 파라미터 검증, 최소 열 집계, 고객사 ID별 조회. 조직 응답 `officialCompanies`에 미분류·비활성 고객사 실적 포함(6-D/E)), `live/admin-progress-view.js`·`app.js` loadProgress | 로컬: `admin-progress-server` 8, `admin-progress-browser` 6. 실제 서버·DB: 관리 API 인증 거부·사전 요청 확인, 실제 진행 수치 대조 기록 없음 | 업무 범위 세분화 미확정, 사후 완료율 분모 미확정(상태별 인원만 표시), 조회 감사 기록 없음, Deno 타입 검사·실행 미수행 | P1 |
| REQ-A-005 | 개인 결과보고서 관리 | 구현(조회·인쇄) | `secondcareer-admin-report`(관리자·조직으로 대상을 매 요청 재조회, 사전 최종 제출 있을 때만 `{html}`, 범위 밖·미제출 동일 403, 고객사별 요청은 `company_id` 검증), 공용 `shared/report.ts`, `live/admin-directory-view.js` 보고서 열, 공용 개인 결과물의 고객사와 설문 경력 구분(6-D/E) | 로컬: `admin-report` 17(상담사와 인쇄 쪽 HTML 동일, PDF 5쪽·3쪽, 역할 거부), 세 결과물 고객사·타 조직/타 담당 거부·Chromium PDF 1·3·5쪽. 실제 서버·DB: 개인 결과물 API 조회(REQ-C-006 공통) | 재발행·배포 등 세부 "관리" 행위 미확정(조회·인쇄만), 조회 감사 기록 없음(REQ-N-003, 실데이터 운영 전 조건), 실제 인쇄 장치. 고객사 변경의 실제 서버·DB 미검증 | P1 |
| REQ-A-006 | 통합 사전·사후 분석보고서 생성·조회·인쇄·관리 | 부분 구현 | `secondcareer-admin-aggregate` GET 고객사 ID·조직 집계, POST 고객사 ID·미분류를 포함한 복합 필터(6-D/E)·단일 축 비교·KST 월/분기/연도 추이, `live/admin-aggregate-view.js` 1~9번·인쇄, `live/admin-analysis-view.js` 조건 입력·후보 선택·인쇄(5-F), `?view=candidates`. 6-D1-2 UX(기준 `b465aa6`, 커밋 `6b73066`)·잔여(D6-07·UX-01·02·PERF-01·02, 커밋 `5f5d3d7`): 조건 선택 UX, 후보에 고객사·프로젝트 ID 추가(`_shared/admin-analysis-targets.ts`), 전체 선택·해제(64 KiB 사전 확인), 대상 수·ID 지문 대조 및 403 시 결과 차단·재조회. 6-D1-3은 `admin-analysis-periods.ts`·`admin-analysis-targets.ts`의 지정 기간 합집합과 기존 9종 집계를 사용하며, 후보와 실행의 ID 지문 및 기간 응답을 검증한다(`step6-workflow.md` 3.2절). **6-D1-4(2026-12-17, 미커밋):** `live/admin-analysis-view.js`가 단일 '통합 분석보고서' 화면(조건·접힌 추가 설정·결과·PDF·PPT)이며 진입·조건 초기화 시 필터 없는 POST로 자동 조회(후보 미조회), 조건 적용 시 기존 후보·지문 대조. 구 `adminAggregateView`·`api.adminAggregate` 제거 | **이전 로컬 검증(합산 안 함):** 5-G 후 직접 영향 범위 185건 통과(130명 쪽 이동 선택 포함), `9188f17` 후속 `counselor-ux`·`admin-aggregate.*`·`kst-date` 82건 재통과(185건의 부분집합). 이전 단계 건수(5-E 63, 5-F 96, 5-G 131·132)는 같은 모음의 이전 실행. `0c60d7e` 기준 v17 배포·소스 일치는 ChatGPT 보고. 6-D1-2 UX(`6b73066`): 46건 통과(Chromium 1280·1440·1920px 포함), `npm run build` 통과. 잔여(`5f5d3d7`): `admin-aggregate*`·`admin-analysis-targets` 90건 중 89건 통과, 선택자 1건 수정 후 재통과, 빌드 통과(건수는 서로 겹침). 모두 로컬 모의 서버. 6-D1-3 로컬 검증은 4절 참조 | 실제 인증 API·통계 수치·권한·대량 조회·인쇄 장치(STEP 7 이월, `development-plan.md` 2절), 6-D1-2의 실제 사용자 브라우저·모바일·화면 낭독기 사용성, 약 1,679명 초과 직접 선택(설계 승인 대기, `step6-workflow.md` 3.3절), 6-D/E·6-D1-3 계약 적용 Edge 배포·실제 DB 후보 조회 시간(개발 계획 참조), 보고서 저장·이력, 실제 DB JSON·RLS·동시성, 조회·출력 감사, 자유 의견 보호 | P1 |
| REQ-A-007 | 영역별 평균 원점수·합계·변화율·순위 | 구현 | `_shared/admin-aggregate.ts` areaAnalysis(`rp1`·`rp2` 영역 종합 식 이식, 영역 정의는 서버 `js/01-areas.js`·`05-engine.js`·`02-eval-config.js` 재사용) | 로컬: `admin-aggregate` 합성 4종·기업 필터 레거시 대조, 최소 변조 1건 검출 | 실제 DB 데이터 미검증 | P2 |
| REQ-A-008 | 영역·문항 요인별 평균·차이·변화율·순위 | 구현 | factorAnalysis(`rp2` 요인 15개·영역 평균, 요인 상위 5·영역 상위 3 강조), 2번 탭 | 로컬: `admin-aggregate-detail` 5종 레거시 본문 HTML 대조, 최소 변조 1건 검출 | 실제 DB 데이터 미검증 | P2 |
| REQ-A-009 | 서비스 만족도·경력설계 유익도 분포·평균 | 구현 | satisfactionAnalysis(`rp3`, Q1·Q2 모두 유효한 사전·사후 제출자, 긍정=5·4점), 3번 탭 | 로컬: `admin-aggregate-detail` `rp3` 본문 일치, 최소 변조 1건 검출 | 실제 DB JSON 경로(`answers->sat->q1`) 미검증 | P2 |
| REQ-A-010 | 마음 상태 변화·심리적 안정감 | 구현 | stabilityAnalysis(`rp4`: Q3.1 분포·긍정 비율·%p 변화, Q3.2 3문항 평균), 4번 탭 | 로컬: `admin-aggregate-psych` 레거시 `rp4` 본문 일치, 최소 변조 1건 검출 | 실제 DB 데이터·JSON 경로 미검증 | P2 |
| REQ-A-011 | 호소문제 사전·사후 분포·상위 변화 | 구현 | complaintAnalysis(`rp5`: Q4 중복선택, 사전 TOP3, 변화율 `(사후-사전)/사전*100`, 사전 0이면 0), 5번 탭 | 로컬: `rp5` 본문 일치, 최소 변조 1건 검출 | 비율은 선택 건수 기준(화면에 명시). 실제 DB 미검증 | P2 |
| REQ-A-012 | 컨설팅 기대·도움·충족도·장애요인 변화 | 구현 | consultingAnalysis(`rp6`: Q5.0·Q5.2·Q6.0, Q6.0 순위는 사후(극복) 기준), 6번 탭 | 로컬: `rp6` 본문 일치, 최소 변조 1건 검출 | 질문별 분모 상이(화면 안내). 실제 DB 미검증 | P2 |
| REQ-A-013 | 만족도 개선 요인·자유 의견 건수 | 구현 | improvementAnalysis(`answers.sat.q7` 분포, Q1·Q2 평균, `q7txt`는 공백 제거 후 존재 건수만), 7번 탭 | 로컬: 레거시 `rp7` 본문·막대 폭 대조 | 실제 DB 미검증. 감사 기록 없음, 소수 집단 정책 미확정 | P2 |
| REQ-A-014 | 첫 회기 컨설팅 기대 분포·상위 항목 | 구현 | 사전 최종 제출·완전한 정수 진단·`answers.expect.d36` 1~2개의 별도 모집단, 보기별 인원·TOP3, 8번 탭 | 로컬: 사후 미시작·임시저장·타 조직 제외·기업 필터·`rp8` 본문 대조 | 실제 서버·DB JSON 경로 미검증 | P2 |
| REQ-A-015 | 기타 의견·문구 포함 키워드 집계 | 부분 구현 | opinionSummary·feedbackAnalysis(만족도 모집단의 의견 건수, 고정 6개 키워드 포함 건수·비율, 9번 탭). 레거시 원문 목록은 개인정보 보호로 제외, 이름·연락처·ID·원문·발췌 미반환 | 로컬: `rp9` 키워드 건수·비율·순서 대조(`trim()` 후 `includes()`, 의견당 1건), 원문 부재 확인 | 원문 제외로 부분 구현. 소수 집단 키워드 수로 개인 의견 추론 위험, 공개 제한 기준 미확정. 실제 DB 미검증 | P2 |
| REQ-A-016 | 통합 보고서 출력 형식 | 구현 | `live/admin-aggregate-view.js` adminAggregatePrintView(화면과 같은 렌더러, 1~9번), `live/app.js` printAnalysis(검증 응답만 사용, 재조회·저장 없음), `css/admin-aggregate-print.css`(A4 가로 `agg`, 개인 결과물 A4 세로 규칙 무변경), 6-A 요약표(`summaryView`), 6-A3 PPT `live/report-pptx.js`(인쇄 사본 DOM→PptxGenJS, 편집 가능 텍스트·표·도형, SVG는 PNG), exportPptx(`pptRun` 세대 검사), 고객사 ID로 검증한 화면 결과를 PDF·PPT에 전달(6-D/E), `breakdownSummary` 공통 비교 차트·요약표(6-D1-3) | 로컬: 실제 PDF A4 가로(MediaBox 841.9×595.3pt)·요약표=화면 수치·가로 넘침 0. 실제 PPTX 압축 해제 — A4 가로(10692000×7560000 EMU), 9종 제목 순서, 서버 수치 일치, 개인 식별 문자열·원문 의견 없음, 90행 표 3장 이상 분할, 생성 중 재조회·라이브러리 실패 시 파일 미생성. 6-A4: 권한·계정·조직 변경 무효화, `PPT_OVERSIZE` 시 파일 미생성 — PPTX 7건·조건 분석 PPT 1건 통과(`hydrate` 역할 변경 경로는 코드 검토만). `vite build`·Chromium PPTX 생성 확인. `admin-aggregate*` 71건(이전 65건과 합산 안 함)·`admin-report\|reports` 42건 통과. 6-D1-3 로컬 검증은 4절 참조 | 실제 인쇄 대화상자·타 브라우저·프린터 미검증. **PPT 미검증:** 실제 PowerPoint·Keynote·LibreOffice 렌더링(렌더러 없음, 구조·좌표·그래프 PNG만 확인). 글꼴 Pretendard(미설치 PC는 대체), 그래프는 편집 불가 이미지. 수천 명 규모 시간·메모리 미검증. PDF·PPT 출력 감사 기록 없음. 소수 집단 공개 제한 기준 확정 필요(운영 전) | P2 |

A-007~A-014 공통: 레거시와 모집단이 다른 경우(부분 응답·숫자 문자열·불완전 제출)는 서버가 정수·유효 응답만 넣고 제외 인원을 화면에 밝힌다. 숫자 문자열 특성(보존 특이점 6)은 고치지 않았고 비율의 분모·순위 기준은 질문마다 레거시 그대로다.

### 3.4 고객사 담당자

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-M-001 | 별도 발급 계정 로그인 | 부분 구현 | 기존 login/세션 계약 + `?entry=company-manager`, `account` 전용 GET, `secondcareer-company-manager`(허용 고객사 검증·최초 비밀번호 변경), 이메일→담당자 계정→내부 매핑. 전용 로그인 진입은 서버 활성 응답 필요 | 로컬: 비활성 전용 링크·기존 세션 복원 차단(4절), 이메일·내부 매핑·잘못된 자격증명·최초 변경·세션 복원·정지·역할/조직 거부(모의 서버·Chromium). 실제 서버·DB(2026-12-14): 담당자 집계 조회 허용 | 권한 회수 후 공식 화면 초기화 미검증(STEP 7). 운영 로그인 계약·SQL/RLS/RPC 적용·플래그(`SECONDCAREER_COMPANY_MANAGER_ENABLED`, 기본 비활성) 상태 미확인. 6-D 로컬 모의: 플래그 비활성 시 이메일은 계정 조회 전 503, 내부 ID는 Auth 토큰 발급 전에 거부. 실제 배포본 동작과 게이트웨이 미확인 | P0 |
| REQ-M-002 | 참여 인원·진단 완료 현황 | 부분 구현 | `secondcareer-company-manager-progress`(GET, `companyId`만, 역할·플래그·계정·접근 관계 매 요청 재확인), `live/company-manager-dashboard.js` | 로컬: 서버·Chromium(접근 해제·정지·플래그 비활성 거부, 소수 셀 비공개, 6-D 비활성 상태 복원 시 저장 세션 제거). 실제 서버·DB(2026-12-14): 집계 허용, 권한 회수 후 기존 세션 재조회 거부 | 공식 화면 새로고침 후 초기화 미검증(STEP 7). 소수 집단 기준(검토용 임시 5명) 미확정, 반복 조회 차분 방지 불가 | P3 |
| REQ-M-003 | 사전·사후 완료율·단계별 인원 | 부분 구현 | 같은 API의 단계별 미시작·임시저장·제출 인원과 완료율(분모 연결 참여자 전체), 사후 비활성은 '미운영' | 로컬: 단계 집계·완료율·미운영·0명 모의 | 소수 집단 비공개 기준 승인 필요 | P3 |
| REQ-M-004 | 상담사별 완료율 등 집계 | 부분 구현 | 참여자 `counselor_user_id` 기준 담당 인원·완료율, 무효 담당은 '담당 확인 필요', 1~4명 셀·역산 가능한 보완 셀 서버 비공개 | 로컬: 상담사별 집계·소수 셀·차감 역산 방지 모의 | 재식별 방지 최종 기준 미확정, 반복 조회 차분 미방지 | P3 |
| REQ-M-005 | 원문 응답·개인 결과보고서 접근 차단 | 부분 구현 | 기존 API 기본 허용 역할 유지·assessment 개인/보고서 거부, 새 역할용 restrictive policy·service-only 테이블/RPC 제안 | 로컬: 개인 진단·보고서 3/5쪽·쓰기 직접 호출 거부, 집계 응답에 참여자 ID·이름·연락처·응답·점수 부재. 실제 서버·DB(2026-12-14): 담당자의 개인 보고서 거부 | 실제 RLS·직접 DB/RPC·기존 SECURITY DEFINER RPC 전체 검토, 권한 회수 후 화면 초기화 미검증 | P0 |
| REQ-M-006 | 통합 보고서 생성·관리 차단 | 부분 구현 | admin-access 기본 역할에 company_manager 미포함, 관리자 aggregate·report·운영 관리·등록·고객사 쓰기 거부 | 로컬: 담당자 토큰의 통합 분석·관리 API 직접 요청 403. 실제 서버·DB(2026-12-14): 담당자 개인 보고서 거부(통합·관리 API 직접 호출의 실제 거부는 기록 없음) | 실제 RLS·미확인 운영 RPC·화면 초기화 미검증 | P0 |

### 3.5 공통 비기능

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-N-001 | 기존 계산 결과·개인 보고서 형식 회귀 | 부분 구현 | `src/js/05-engine.js`, `assessment` 엔진·`shared/report.ts` | 로컬: `golden`(10/10), `contract`, `snapshot`, 보고서 PDF 쪽수 기준선(마지막 전체 실행에서 통과, 계산 변경 없음). 실제 서버·DB(2026-12-14): 수정 응답의 영역 원점수 일치, 개인 결과물 3종 | 기준선과 Excel 매크로의 실제 동일성, 운영 서버·인쇄 회귀(세부 출력 검증은 STEP 7) | P0 |
| REQ-N-002 | 인증·인가·데이터 최소화·서버 집계 | 부분 구현 | `assessment` getUser/participantQuery, `register`, `_shared/admin-access.ts`, `supabase/proposals/*.sql`(A-01~A-05 적용분 포함) | 로컬: `registration-server`, `post-draft-server` 등 모의. 실제 서버·DB: Edge 21개 ACTIVE·마이그레이션 28건 일치(2026-12-03), 12개 테이블 건수·해시 일치, public 23개 테이블 RLS, 업무 RPC 21개 anon/authenticated 직접 실행 차단(전달), 무인증·무효 인증 401, 역할별 경계 PASS(2026-12-14) | **타 조직 접근 경계 BLOCKED(STEP 7 필수)**, 모든 역할의 직접 DB·RPC 경로, 최소 응답·서버 통합 집계·배포 자산 경계 미완성 | P0 |
| REQ-N-003 | 조회·수정·재계산·내보내기·권한 변경 감사 기록 | 부분 구현 | `assessment` assessment_history, `proposals/post-draft.sql`, 배정·상담사 계정 상태 감사 이벤트, `post_link_events`(digest만) | 로컬 모의. 실제 서버·DB: 상담사 권한 변경·삭제 감사 이벤트 보존 확인 | 조회·보고서 생성/인쇄·내보내기·재발급 전반의 감사와 보관 정책, 저장소 결정 필요(결정 전 실데이터 운영 금지) | P0 |
| REQ-N-004 | 실데이터 베타 전 보안·회귀 검증과 사용자 승인 | 부분 구현 | `docs/security-architecture.md`, 기존 테스트 | 로컬: 골든·스냅샷 | 실제 보안·회귀 증거와 사용자 배포 승인 미확인(STEP 7·8) | P0 |

## 4. 최신 검증 이력

일자·기준·결과·종료상태 위주 기록이며 설계 상세는 `development-plan.md`·`step6-workflow.md`·`database-design.md`를 따른다.

| 일자 | 기준 | 내용 |
|---|---|---|
| 2026-11-05~11-06 | HEAD `1caebc76`(최초 조사)→ STEP 04~14-D | 44건 정적 조사 후 관리자 기능(A-004~A-016)·고객사 마스터·담당자(M-001~004) 구현. 전체 회귀 STEP 14-D 393 통과·5 skip·실패 0, 2026-11-24 `npm test` 433건 중 428 통과·5 조건부 skip, 모두 모의 |
| 2026-11-23~11-25 | `bf8f2c6` 등 | 무로그인 사전진단·결과물 3종·관리자 개별 배정·구형 로그인 작성 종료·상담사·관리자 UX. 로컬(모의) |
| 2026-12-02 | A-01~A-05, STEP 3-A~C | DB 적용(아래)·고객사·프로젝트·링크·상담사 계정 상태·세션 회수. 로컬 모의 |
| 2026-12-03 | `a4c5fd4` | 구형 Edge `secondcareer-read`·`secondcareer-save-draft` 410 종료 전환. Edge 21개 배포·원본 대조, 마이그레이션 28건, 12개 테이블 건수·해시 일치. 실제 HTTP: 관리 OPTIONS 204, 무인증·무효 인증 401(쓰기 없음) |
| 2026-12-17 | 6-D1-4 통합 분석보고서 단일 화면(기준 `bf90142`, 커밋 `bd3daa7`) | REQ-A-006·016 해당. 합성 모의 서버·Chromium 직접 영향 12개 모음 224건 중 222 통과·2 실패(종료 1), 선택자·폐지 버튼 참조 수정 후 2건 재통과(종료 0), 좁은 화면 1건 추가 통과(합산하지 않음). `npm run build` 통과(종료 0), 레거시 SHA-256 일치. 자동 조회는 후보 대조 없이 서버 응답 형식만 검증(결정 D6-13). 실제 Supabase·Edge·인쇄 장치·대용량 시간 미검증. 후속(같은 날, 커밋 `75fab4b`): 기간 변경 시 직접 선택 보존(유지/초기화/취소 확인 1회), 로컬 모의 테스트 235건 통과·빌드 통과. 후속 보완(미커밋): 확인창 Esc=취소·포커스 관리, 재확인 전 요약 "이전 선택 N명 · 재확인 필요". 6-D1-5(미커밋): 기본 조회와 접힌 상세 통계 분석 분리(유형·업종 이동, 기능별 체크박스, 버튼 "분석 결과 조회", 결과 상태 구분), 직접 영향 240건 통과·빌드 통과. 실제 환경 미검증. 구현 상태 판정 변동 없음(REQ-A-006 부분 구현 유지) |
| 2026-12-17 | 6-D 보류된 고객사 담당자 미노출(기준 `2474b3d`) | REQ-A-001·003, REQ-M-001·002. 합성 모의 서버·Chromium 직접 영향 280건 중 274 통과·6 실패(종료 1). 종전 노출·응답을 기대하던 단언과 상세 화면 대기 선택자를 수정해 실패 6건 및 기존 세션 복원 1건 통과(종료 0). `npm.cmd run build` 통과(종료 0), 레거시 SHA-256 일치. 관리자 고객사·프로젝트 PM·내담자·상담사·링크·통계·보고서 회귀, 보류·구형 응답 미노출, 전용 링크와 관리자 담당자 API·기존 토큰 차단 확인. 실제 배포·플래그·게이트웨이·Auth·DB 미검증. 전용 기능 보류와 구현 상태 집계 유지. |
| 2026-12-16 | 6-D1-3 그룹·사용자 지정 기간 비교(기준 `63e3c59`) | REQ-A-006·016. 합성 서버·Chromium 직접 영향 100건 통과(종료 0). 차트 표기와 최대 12기간 출력 보강 후 2건 중 1건 통과·1건 테스트 선택자 실패(종료 1), 선택자 수정 후 해당 1건 재실행 통과(종료 0). 합산하지 않음. KST 경계·공백·사업기간 다중 소속·권한·기존 월/분기/연 서버 응답·동일 대상 9종, 화면/PDF/PPT 차트와 표, 12기간 PPT 슬라이드 범위 및 조건 변경 시 무효화 확인. 최종 `npm.cmd run build` 통과(종료 0), 레거시 SHA-256 일치. Deno 타입 검사는 Supabase 모듈 미확보·레지스트리 연결 제한으로 미완료. 실제 Edge·DB·Auth·RLS·프린터·PowerPoint 렌더링 미검증. 구현 상태 집계 변동 없음. |
| 2026-12-16 | 6-D/E 고객사 기준 통일(코드 기준 `e1dc795`, 문서 정비 `a438805` 유지) | REQ-A-001·002·004~016, C-001·006. 로컬 합성 서버·Chromium 직접 영향 313건 중 312 통과·1 실패(종료 1). 분석 완료 전 요청을 확인하던 테스트를 수정해 해당 1건 재실행 통과(종료 0). 전체 재실행 없음. `npm.cmd run build` 통과(종료 0), 레거시 SHA-256 일치. 실제 DB·Auth·RLS·Edge 연계·인쇄 장치·PowerPoint 렌더링 미검증. 구현 상태 집계 변동 없음. |
| 2026-12-16 | 6-C6 보완·6-D1-2 ID 집합 지문(기준 `98ceff6`, 미커밋) | REQ-A-001·003·006, M-001 해당. 직접 영향 21개 파일 242건 통과(2.6분, 종료 0), `npm run build` 통과, legacy sha256 일치. 실제 DB·Auth·RLS·접수 RPC·배포 미검증. 구현 상태 판정 변동 없음 |
| 2026-12-17 | 사후진단 활성화 보류 해제(커밋 `6262bb8`) | `admin-public-intake-links.js`·`admin-intake-link-manager.js`·Edge `secondcareer-admin-public-intake-links`(`POST_LINK_DISABLED` 제거, `POST_NOT_CONFIGURED`·`postIntakeReady` 추가)·`b02-post-link-activation.sql`(+rollback, 미적용). 직접 영향 7개 파일 106건 통과(종료 0), `npm run build` 통과, legacy sha256 일치. 실제 DB·환경변수·Edge 배포·실제 브라우저 접수 미검증 |
| 2026-12-17 | 사후 링크 영향 확인 반영(미커밋) | REQ-A-001·P-007 해당. `_shared/business-impact.ts` `linkActive`를 사전·사후 유효 링크로 확장해 고객사·프로젝트 비활성화·재활성화의 사용 중·재접수 링크 수와 링크 영향 `active`에 활성 사후 링크 반영. 마지막 공용 링크 판단(`lastActivePublicPre`)은 사전 전용 유지, 사후 세션 집계·영향 키·동시 변경 확인 불변. 직접 영향 4개 파일 59건 통과(종료 0; 신규 1건은 수정 전 코드에서 실패 확인). 배포 대상 Edge: `secondcareer-admin-companies`·`secondcareer-admin-projects`·`secondcareer-admin-public-intake-links`. 실제 Edge·DB 미검증 |
| 2026-12-16 | 6-C6 업무 종료·권한 회수(커밋 `98ceff6`) | 직접 영향 14개 파일 138건 통과(1.1분, 종료 0), `npm run build` 통과. 처리 전후 응답 일치(모의). 판정 변동 없음(REQ-A-001·003, M-001~002 부분 구현 유지) |
| 2026-12-14 | `63008a0` STEP 3-D 통합 검증 | 합성 데이터(`STEP3D_TEST_*`: 고객사 1·프로젝트 2·사전 링크 3·비활성 사후 링크 1·내담자 3·상담사·담당자 각 1)로 PASS: 등록·링크 제출·분류·중복 방지, 상담사 발급·배정, 응답 수정·재계산·결과물 3종, 상태 변경·세션 차단, 담당자 권한 회수 후 집계 거부, 만료·비활성·무효 링크·사후 조기 활성화 차단, 제외 후 건수 일치(고객사 4·프로젝트 2·내담자 9·진단 10·이력 58·상담사 감사 3). **BLOCKED: 타 조직 접근 경계(조직 1개), 공식 화면 권한 회수 후 초기화** |
| 2026-12-14 | STEP 3 조건부 종료 | 사용자가 PASS를 수용하고 조건부 종료 승인(BLOCKED 두 항목은 STEP 7 필수). 종료 후 데모 설문·공개 접수 9건 통과, 사후 임시저장 모의 25건 중 7건 실패(정비 전후 동일)는 STEP 4에서 해소 |
| 2026-12-15 | STEP 4 조건부 종료·STEP 5-A | 사용자가 STEP 4 조건부 종료·STEP 5 착수 승인. 미검증은 STEP 7 필수, 사후 링크 활성화는 별도 승인. `ac6e6f3` 관리자 집계 테스트 44건 통과, 종료 코드 0. 구현 상태 변경 없음 |
| 2026-12-14 | STEP 4 구현·결함 보완 | 무로그인 사후진단 식별 매칭(`b01`), 관리자 전용 비교(`admin-post-compare`, 상담사 `?compare=` 403), 사후 링크 관리·상담사 안내. 로컬: `tests/live tests/split tests/contract` 464 통과·2 실패(기대값 오류, 수정 후 해당 2개 파일 44건 통과, 수정 후 전체 재실행 없음)·5 skip, `vite build` 통과. 골든·스냅샷은 미실행 |
| 2026-12-14 | STEP 4 DB·배포 | 사용자 전달 읽기 전용 검증: `b01` 함수 4종 해시·SECURITY INVOKER·service_role만 실행, restrictive 정책 2종, 신규 테이블 4종 RLS, 활성화 차단 제약 유지, 활성 링크 0건. service_role 과다 권한 회수·재검증 PASS(`bb4f872`). Edge 4종 배포·원본 대조(`public-post` v1, `admin-post-compare` v1, `assessment` v20→v21, `admin-directory` v12→v13; 파일 50개 일치). 무인증: public-post POST 503 `NOT_CONFIGURED`, 나머지 401 |
| 2026-12-14 | `1c2db53` STEP 4 실제 환경 검증 | 합성 데이터·테스트용 사후 링크 1개·배포 Edge. 매칭·임시저장·제출 7/7 일치(실패 5건은 검증 스크립트 결함). 관리자 6/6, p1 담당 상담사 11/11(비교 거부, 사후 답안 없음, Data API 사후·이력·링크·한도 테이블 읽기 차단, 사전 응답 직접 읽기 403). 복원(ChatGPT 전달): 활성 사후 링크 0, 제약 복원, 사후 submitted 2·draft 1, 참여자 16·사전 submitted 16. **미검증: `blocked`·`expired`·`resumed`, 시도 한도 429, 재매칭 이월, 실제 잠금, 실제 재발급, 시크릿 2종 복원, 보존 기간, 관리자 비교 표시·출력 형식(REQ-C-010)** |
| 2026-12-14 | `20429b8`·`626f31a` REQ-A-002 재발급 | `secondcareer-admin-counselors` `PUT`(요청 ID 멱등·세션 차단, 원문 비저장)·`live/admin-counselors.js`. 로컬 모의 25 통과·빌드 통과. service_role의 `counselor_sessions_revoked_at` UPDATE 권한 true(authenticated false, ChatGPT 확인). **당시 Edge 배포 기록 없음(이후 v16), 실제 재발급·세션 무효화 미검증, 동시성 보강 STEP 7 필수(5.2)** |
| 2026-12-14 | 고객사 표시·집계, 미커밋 변경 | 운영형 회귀 117건 중 116 통과·1 실패(고객사 조회 장애 시 상담사 목록 차단, 보완 후 재통과), 빌드 통과, Chromium PDF 1·3·5쪽. 데모 회귀 98 통과·2 조건부 건너뜀·17 실패(변경 전 HEAD에서도 동일). 레거시 SHA256 일치. 실제 Edge·DB·인쇄 장치 미검증 |
| 2026-12-15 | 6-C2-2 DB 적용·6-C2-3 API·6-C3 화면 | 사용자·검수 쪽 적용(개발 에이전트 DB 미변경). 첫 시도(`20981bc`) 42601 오류 **전체 롤백**, `3544716` 적용 성공(`20261215075105 / c01_counselor_details`). 권한·제약·롤백 시험 통과, 건수 유지(프로필 8·로그인 매핑 8·발급 요청 3·내담자 16명·진단 20), 신규 개인정보 행 0. **새 발급·수정·Edge 연동 실제 실행 없음, Edge 미배포(당시).** 로컬 모의(서버 11·브라우저 10 추가)·빌드 확인. `npm audit --omit=dev` high 2건은 6-A `pptxgenjs`→`image-size` 기존 항목 |
| 2026-12-15 | 6-C 보완(`0e2484f`) | 엑셀 파싱 Web Worker 분리(.xml 부분별 8MiB·합계 16MiB·항목 200개, 행 1000·열 50 한도, 15초 초과 시 중단, 등록 최대 100명), 수식·오류 셀 식별, 오래된 응답 무시, 정보 수정 단일 RPC `secondcareer_update_counselor_profile_v1`(`proposals/c02-counselor-profile-update.sql`, 이후 `20261215085409` 적용). 로컬(합성·모의): `counselor-details-server` 13, `counselor-excel-browser` 17, 서버 5개 파일 45·브라우저 3개 49·`admin-companies` 15, 합계 100 통과(전체 회귀 미수행), `vite build`(Worker 청크 53 kB). **미검증(작성 시점):** C-02 SQL 동시성·잠금·권한, 실제 Auth, 실제 Excel·LibreOffice .xlsx, 브라우저 메모리, Worker 비지원 환경. `npm audit --omit=dev` high 2건·개인정보 보존·삭제 기간은 STEP 7 |
| 2026-12-16 | 6-C5 C-03 적용·배포(사용자 전달) | C-03 DB 적용·검증 `20261215094208`, 계정 관리 Edge v23·상담사 관리 Edge v21, Secret Base64 오류 해결. 저장소 검증 SQL의 `SELECT 1` 권한 기대값 수정 필요. 프런트·실제 Auth 통합 검증 미완료(6-D/E) |
| 2026-12-15 | 6-C5 임시 비밀번호 설정 진단(미커밋) | 관리자 API `GET ?view=temp-password-diagnostics`(같은 조직 관리자만) 추가, 단계별 `{ok}`/`{ok:false,code}`만 반환(키 원문·해시·길이·비밀번호 비노출). 로컬 모의 78건 통과. **미검증**: 실제 Edge 배포·Secret·DB 동작, Deno 타입 검사 |
| 2026-12-15 | 6-C5 보완 4건(미커밋, D6-06 유지) | 조회 직전 Auth 재확인, 폐기 RPC를 발급 식별자·변경 시각으로 제한 `(p_org,p_counselor,p_reason,p_issue,p_at)`, 발급·재발급 전 C-03 함수 4개 검사, 검증 SQL 보정. 로컬: `counselor-temp-password-server` 15→18건, 12개 파일 합계 140건 통과(전체 회귀 미수행), `vite build` 통과, legacy SHA 불변. **미검증:** c03 SQL 실행·동시성·권한, Deno 타입 검사, Edge 배포, 실제 Auth. 아래 행의 137건·시그니처는 이 보완 이전 기준 |
| 2026-12-15 | 6-C5 D6-06 임시 비밀번호 조회(미커밋) | 정책 변경('1회 표시' → 상담사 변경 전까지 같은 조직 관리자 재조회). DB(이후 `20261215094208` 적용): `proposals/c03-counselor-temp-password.sql`·복구·`checks/c03-counselor-temp-password-verify.sql`. `_shared/temp-password-vault.ts`(AES-256-GCM, Secret 키 미설정이면 발급·재발급·조회 닫힘). POST·PUT 응답 비밀번호 제거(`passwordState`), PATCH `action:'temp-password'` 조회, `secondcareer-account` 변경 뒤 폐기. 로컬: `counselor-temp-password-server` 15·`-browser` 5 신규, 9개·6개 파일 합계 137건 통과(전체 회귀 미수행), `vite build` 통과. **미검증(당시):** c03 SQL 실행·동시성·권한, 키 Secret, Edge 배포(Deno 타입 검사), 실제 Auth. 배포 순서: Secret → c03 → Edge → 프런트 |
| 2026-12-15 | 6-C1·6-C2-1 일괄등록 정책·DB SQL | 사용자 확정 정책 반영(`requirements.md`·`decisions.md`). `c01-counselor-details.sql`·rollback·preflight·verify 작성. 당시 DB 적용·코드 구현 없음 |

6-D/E 합성 대조(`e1dc795`와 현재 서버 코드): 조직 7명은 연결 고객사 2명·4명과 미분류 1명이다. 입력 기업명이 고객사명과 같은 내담자 `p1,p3,p4`가 고객사 ID 기준 `p1,p2`로 바뀌어 8번 유효 사전 및 사전·사후 대응 3→2명, 만족도·상세 유효 1→2명, 1번 사전·사후 합계 평균 35·50→30·45, 변화율 42.9→50.0%. 같은 고객사 ID 집합의 지문·유효 모집단·9종 결과는 기준 커밋과 일치했다. 고객사명 변경·비활성 및 반복 계약, 기업명 원본·복제 값 제거 후 같은 집계, 재분류 후 ID 집합 변경, 권한·지정/공용 링크·개인 결과물 3종·통합 화면/PDF/PPT를 합성 데이터로 확인했다.

### A-01~A-05 DB 적용 이력 (사용자 전달, 테스트용 Supabase)

| 번호 | 마이그레이션 | 확인 내용 |
|---|---|---|
| A-01 | `20261202055655 / a01_client_projects` | 프로젝트 스키마·권한 구조 확인 |
| A-02 | `20261202055724 / a02_participant_classification` | 분류 RPC 구조·권한 확인(업무 호출은 STEP 3-D) |
| A-03 | `20261202060356 / a03_public_intake_project_links` | 분류·NULL 만료·중복 제출·접근 차단 합성 검증 후 롤백 |
| A-04 | `20261202064624 / a04_company_first_project`(기준 `cd60924`) | 동시 등록·실패 시 롤백·중복 차단·RPC 실행 차단 검증 후 롤백(상세 `database-design.md`) |
| A-05 | `20261202081435 / a05_counselor_access_lifecycle`(기준 `f119f0e`) | 신규 컬럼 3·restrictive RLS 8 추가(기존 RLS 15 유지)·RPC 가드 3. 상태 전환·세션 차단·RLS·배정 제한·감사·멱등성·경계 검증 후 롤백, 기존 건수 유지 |

A-05 중 실제 로그인·세션 차단은 STEP 3-D(2026-12-14)에서 확인됐다. 잠금 경합·백업 복원은 미검증이다. 구형 `secondcareer-read`·`save-draft` v7은 410 종료 함수로 대체됐으며 상담사 상태 관리 플래그(`SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED`)의 현재 값은 미확인이다. STEP 1·2 전달 기록(2026-12): 마이그레이션 이력 23개·public 테이블 21개·RLS 21개·주요 RPC 6개 본문 일치·주요 12개 테이블 일반 사용자 직접 접근 권한 확인(읽기 전용), 당시 Supabase 개발 브랜치 0개.

## 5. STEP 7 필수 검증·보완 및 미검증 항목

STEP 3·4는 조건부로 종료됐고 아래 항목은 삭제하지 않고 **STEP 7 필수 검증이자 운영 반영 조건**으로 관리한다(REQ-N-004, `development-plan.md` 2절).

### 5.1 조건부 종료 항목

| 항목 | 관련 ID | 현재 상태 |
|---|---|---|
| 타 조직 접근 경계 | REQ-N-002, C-008, M-005·006 | BLOCKED: 조직·관리자 보유 조직 각 1개, 두 번째 승인 조직·계정 필요 |
| 담당자 권한 회수 후 공식 화면 초기화 | REQ-M-001·002·005·006 | 서버 차단 PASS. `refresh()` 보완(2026-12-02) 반영, 공식 화면 실제 확인은 브라우저 접근 제약으로 미검증 |
| 개인 결과물 세부 출력 | REQ-C-006, A-005, N-001 | API HTML 3종 확인만. 인쇄 쪽수·장치·긴 입력 검증 필요 |
| 사후 링크 `blocked`·`expired`·`resumed`·시도 한도 429·재매칭 이월·실제 잠금 | REQ-P-007, C-007 | 미검증. 활성화 보류 해제(2026-12-17)는 코드·SQL 준비·로컬 테스트까지이며 실제 DB 제약 제거·환경변수·Edge 배포·실제 접수는 미검증 |
| 관리자 비교 표시·출력 형식 | REQ-C-010 | 미확정(사용자 결정 필요) |
| 보존 기간 정책 | REQ-P-007, N-003 | 사후 링크 세션·시도·이벤트·응답 보존 기간 미확정 |
| 시크릿 2종(`SECONDCAREER_POST_LINK_ENABLED`, `SECONDCAREER_POST_MATCH_PEPPER`) 복원·재설정 | REQ-P-007 | 복원 상태 미확인(미설정 시 공용 경로 비활성) |
| `b01` service_role 권한 회수 확인 | REQ-P-007, C-010 | 반영·재검증 PASS는 사용자 전달 기록. 운영 전환 시 재확인 |

### 5.2 REQ-A-002 계정·등록

- **임시 비밀번호 재발급(필수 보완):** 요청 ID 이력이 Auth `app_metadata` 읽기-수정-쓰기라 원자적 잠금·유일 제약이 없고(동시 요청 시 이력 일부 유실, 최근 50개만 기억), 세션 회수 판정이 `password_reissued_at`과 `counselor_sessions_revoked_at` 시각 비교라 서버 시계 차이에 민감하며, 재발급 감사가 별도 행이 아니다. 해결 방향(DB 변경, 승인 필요): 요청 ID 유일 제약·잠금, 재발급·세션 회수·감사 행을 한 트랜잭션으로 처리하는 서버 전용 RPC. 운영 전환 전 완료 필수이며 STEP 4 종료 판정 사유가 아니다.
- **미적용으로 기록된 SQL 제안(적용 여부 미확인, 일부는 테스트 환경 적용으로 보임, 신규 적용은 승인 필요):** `counselor-registration.sql`, `participant-company-counselor-registration.sql`(Auth는 `secondcareer_company_private.auth_matches`), `participant-company-link.sql`·`client-company-counselors.sql`·`client-companies.sql`·`company-manager-accounts.sql`(역할 CHECK 정의 미충족 시 DDL 전 실패), 4-B 미연결 연결 SQL. 검증은 정적·프로토콜 모의까지. A-04·A-05와 `secondcareer-register-participant` v10 등은 2026-12-02 별도 적용·배포 확인(`database-design.md`).
- **배정 잠금 권한(후보, 미승인):** `FOR SHARE` 필요 권한 후보 A `UPDATE(counselor_user_id)`·B `UPDATE(counselor_role)`의 부작용 미확인(`database-design.md`). BYPASSRLS·트리거·grants·잠금·동시 DELETE는 승인된 격리 시험 DB에서 확인. `SET LOCAL timeout`은 RPC 런타임 timeout을 보장하지 않는다.
- **운영 RPC 원문 대조:** 사용자 제공 완료 MD5 `eaedb5e9ca427815dd4c13a34050e358`, 복구 MD5 `a5cfe90880d927b60072682ffe66a15f`는 참고 기록이며 실행 MD5 자리표시자는 교체하지 못했다(운영 함수 원문 없음). 인자·default·예외·ACL·FK action·트리거 대조와 두 세션 경합·Auth 변화 시험 필요. complete는 저장 기록의 성공만 확인하고 현재 Auth 존재·로그인 가능성을 보증하지 않는다.
- 상담사 등록 발급 후 중간 실패·응답 유실은 예약을 유지하며 자동 삭제·재발급 없이 수동 확인한다. 임시 비밀번호 표시 정책은 D6-06(같은 조직 관리자 조회 버튼만, 화면 이동·로그아웃·상태 변경 시 제거).
- 4-B 미연결 연결의 실제 PostgreSQL 트랜잭션·동시성·RLS·Auth, 5-A·5-B 운영 배포 버전, 실제 계정·인쇄는 미확인이다.

### 5.3 DB·배포·운영 환경

- **격리 검증 환경 부재:** 이 PC에는 Postgres·Deno·Docker·Supabase CLI가 없다. 최소 조건은 Docker + Supabase CLI(무료)로 A-01~A-05 SQL 이력을 로컬 DB에 재현하는 것이며 별도 Supabase 브랜치는 비용·승인이 필요하다. 동시성·잠금·RLS는 모의로 대신하지 않는다. Edge Function의 Deno 타입 검사·실행도 미수행이다.
- **기능 플래그·환경변수 현재 값 미확인:** `SECONDCAREER_REGISTRATION_ENABLED`, `SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED`, `SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED`, `SECONDCAREER_POST_DRAFT_ENABLED`, `SECONDCAREER_COMPANY_MANAGER_ENABLED`, `SECONDCAREER_PUBLIC_INTAKE_ALLOWED_ORIGINS`(운영 주소 등록). 플래그 일시 활성화·원복 검증 기록은 없다.
- **사후 로그인 경로 제안 SQL(`post-approval.sql`·`post-draft.sql`·`post-submit.sql`)**: 미적용·미실행 제안, 실제 RPC 적용 여부 미확인. 적용 전 확인: PostgreSQL 파싱·실행(`#variable_conflict use_variable`), advisory lock과 `FOR SHARE`·`write_v1` 교착, `timestamptz` 직렬화·버전 왕복, 초안 저장 이력 증가(0.7초 디바운스), R-S1 입력 검증, 오류 코드(22023→400, 42501→403, 40001·23505→409, 55006→409 LOCKED). 순서 SQL → Edge → 플래그(위반 시 초안 저장 500). 권한 위험 R-P1은 사후 운영 활성화 전 해결 필수였고 해소 여부는 판정하지 않는다.
- 롤백 기준: 새 함수는 `drop function`으로 제거할 수 있으나 플래그 ON 뒤에는 사후 데이터·이력이 생기므로 백업 기준 복구 계획이 필요하다. 요금제별 백업·PITR 지원 여부는 미확인이다.
- **배포 단위:** 통합 분석 4~9번은 `secondcareer-admin-aggregate`가 함께 반환한다. `_shared/admin-access.ts`·`secondcareer-assessment/shared/report.ts`를 쓰는 관리자 함수와 `assessment`는 함께 배포한다. 응답 부분 조회가 PostgREST JSON 경로(`answers->sat->q1` 등)에 의존하므로 배포 후 실제 계정으로 수치를 확인한다(불일치 시 4~6번 모집단 0).
- `participants.company_name`·`assessments`의 유일성·상태값 집합·`organizations.name` 등 관리자 조회 열의 실제 DB 일치(2026-11-02 기준선에는 존재).
- 신규 사후 서버 환경변수가 없으면 기존 동작이 유지되며 `assessment`·`admin-directory` 변경은 추가 필드(`postLinkEnabled`, `postLinks`, `postStatus`)뿐이라 구 프런트와 호환된다.

### 5.4 보안·권한·정책 (STEP 7 본체와 결정 필요)

- STEP 7: 모든 웹 역할의 계산을 서버 전용 환경으로 이전, RLS·최소 응답·안전한 계정 관리(`security-architecture.md`). 프런트 운영 빌드에는 엔진·환산식·판정 경계·코멘트·키워드 데이터·서비스 키·소스맵이 없음을 모듈 그래프로 확인했으나 설문 구조·척도·평가 버전·publishable 키는 공용 청크에 있다. legacy·prototype은 localStorage·데모 인증이라 운영 보안 원칙을 충족하지 못한다.
- 직접 DB·RPC·Data API 경로 전반의 접근 통제와 SECURITY DEFINER RPC 검토(REQ-N-002, C-008, M-005·006, P-008), 감사 기록 저장소·보관 정책(REQ-N-003).
- 미확정 정책(결정 필요, `decisions.md`): 소수 집단 재식별 방지 기준(고객사 집계 5명은 검토용 임시값, 관리자 1명 집계는 관리자에게만 제공), 자유 의견 보호, 관리자 업무 범위 세분화, 사후 완료율 분모, 감사·보존 기간(내담자 개인정보 원칙은 2026-12-16 확정, 세부 미결정), 관리자 비교 표시·출력 형식(REQ-C-010), 사후 링크 운영 활성화, 재배정, 상담코드와 로그인 ID 분리, 기업 단위 통합(고객사 ID 통일은 2026-12-16 확정, 6-D/E 적용 전).
- 고객사 담당자 계정은 로그인 ID 형식(`cm_` 내부 ID와 이메일 키 매핑)과 SQL 역할 CHECK 실제 정의 검토가 필요하며 운영 적용 전 실제 Auth·RLS 확인이 필요하다.
- 인쇄·PDF 저장은 서버가 관찰할 수 없어 출력 감사 기록이 불가능하다. 실제 인쇄 여부 관찰 방식은 미검증이다.

### 5.5 회귀·테스트

- **기술 부채 — 데모 상담사용 HTML 스냅샷 17건:** `src/demo.html`의 `res-c-*` 시나리오가 저장된 레거시 HTML 기준과 불일치한다. 고객사 변경 전후 비교에서는 17건의 HTML과 집계 JSON이 각각 동일했다. 기준선은 갱신하지 않았으며 차이는 별도 검토 대상이다.
- **TD-001 상담사 임시 비밀번호 재발급 동시성 개선 (P2 잠정, 보류):** 기준 커밋 `31e3dec`. 신규 기술 개선 과제 ID 체계로 TD-번호를 사용한다(기존 항목은 ID 없음).
  - 발생 조건: 동일 상담사 계정에 대한 복수의 재발급 요청이 겹치는 경우. 관련 테스트 `tests/live/counselor-password-reissue-server.spec.mjs:115`("a concurrent reissue …")가 간헐적으로 실패한다(조회 단계에서 기대 200, 실제 409).
  - 추정 원인: `issuedAt`의 밀리초 단위 동률 및 저장 순서 경쟁(저장 RPC의 `p_issued_at < 현재 issued_at` 비교, 모의 서버 동일 조건). 코드 분석에 의한 추정이다.
  - 잠재적 영향: 실제 인증 비밀번호와 보관된 임시 비밀번호의 불일치 및 조회 실패. 비밀번호 노출은 확인되지 않았고 재발급으로 복구된다.
  - 검증 결과: 기준 커밋에서도 동일 테스트 실패가 재현된다(단독 5회 5/5 통과, 파일 전체 5회 중 4회 실패). STEP 1 변경 후는 단독 4/5, 파일 전체 3/5 통과. STEP 1 변경으로 발생한 회귀 오류가 아니다.
  - 미확정: 시각 동률이 정확한 실패 원인인지, 실제 운영 환경에서 발생하는지.
  - 향후 개선 방향: 실제 서버 동시성 제어 개선 및 모의 서버 동기화(서버·SQL 변경은 별도 승인 필요). 재검토 조건: 다중 관리자 운영 확대 또는 실제 동일 증상 발생. 테스트는 삭제·skip하지 않는다.
- **상담사 계정 관리 STEP 1 (임시 비밀번호 상태 표시, 구현 완료):** 목록 상태 문구 '재발급 필요'를 '임시 비밀번호 미보관'으로 변경하고 안내문·등록·일괄등록 결과 문구를 정리했다(화면 문구만, 서버 상태값·로직 무변경). 검증: 로컬 테스트 `tests/live` 상담사 관련 6개 파일 73건 중 72건 통과, 1건은 위 TD-001의 기존 서버 테스트 간헐적 실패. 실제 브라우저·서버 확인은 미검증.
- **고객사 배포 전 회귀 (2026-12-14):** `origin/main` `2537968` 기준 미커밋 작업본. 전체 `tests/live` 461건 통과, 빌드·`git diff --check` 통과. 운영 Edge·DB·인쇄 장치 검증 대기.
- 마지막 전체 회귀(`npm test`)는 2026-11-24 433건 중 428 통과·5 조건부 skip·실패 0이다. STEP 3·4 이후에는 `tests/live tests/split tests/contract`만 실행(464 통과, 수정 후 전체 재실행 없음)했고 골든·스냅샷·캡처는 계산 변경이 없어 재실행하지 않았다. **STEP 7에서 전체 회귀와 골든·스냅샷·e2e를 재실행한다.**
- 모의 서버·하네스(`tests/live/server-harness.cjs`)의 Auth/DB/RPC·잠금 콜백은 SQL 실행이나 행 잠금이 아니다. 5건의 조건부 skip은 기존 조건부다.
- 고객사 검색 응답 재렌더링 중 사용자 입력 유실 가능성은 제품 측에서 수정·검증하지 않았다.
- 인쇄 쪽수는 Chromium headless PDF 기준이다. 다른 브라우저·실제 프린터·모바일 `afterprint` 정리는 미검증이다.

### 5.6 현재 유효한 코드·문서 불일치

- 기업은 세 단위가 공존한다: `organizations`(운영 조직·권한 범위), `participants.company_name`(입력 문자열, 표기가 다르면 다른 기업, 앞뒤 공백만 제거), `client_companies`(독립 마스터, 자동 동기화 없음). 진단 현황·분석의 기업 목록은 `company_name`, 고객사 상세·배정은 마스터 ID 기준이다. 2026-12-16 정책으로 고객사 ID 통일(6-D/E) 적용 전까지 이 불일치가 유효하다.
- 담당 상담사가 조직의 상담사 목록에 없는 참여자(타 조직·역할 변경 계정을 가리킴)는 "담당 확인 필요"로 따로 세며 정보는 반환하지 않는다. 이 상태의 재배정 정책은 미확정이다.
- 통합 분석과 레거시 대응 차이(보존 특이점 포함): 모집단은 사후 최종 제출·정수 진단·유효 만족도(Q1·Q2)·유효 기대 응답(4~6번)만 포함하고 제외 인원을 밝히지만 레거시는 부분 응답도 포함한다. 숫자 문자열 응답은 레거시에서 평균이 깨지고 서버는 제외한다(보존 특이점 6, 고치지 않음). 요인 순위는 1~15위 전체 반환, 화면은 상위 5개 강조. 진행 현황·통합 분석은 고객사 미분류를 별도 집계하며 통합 분석에서 미분류만 선택할 수 있다(6-D/E).
- 관리자 개인 보고서는 상담사 보고서와 인쇄 쪽(`section.sheet`)이 같고 도구 영역만 다르다(돌아가기, 변경 이력 패널 없음, "응답 수정" 버튼 제거). 관리자 목록의 참여자 ID는 조회 키일 뿐 권한 근거가 아니다.
- 사전 진단 현황 상태 정의: `assessments` 행 없음=미시작, `draft`=작성 중, `submitted`=제출 완료이며 중복 행·그 밖의 상태값은 오류로 반환한다. 사전 완료율 분모는 관리자 조직의 등록 참여자 전체다.
- 사후 화면(`live/survey-view.js`)의 "임시저장만 가능" 개발 안내가 남아 있는 반면 최종 제출 경로가 있다는 2026-11-05 점검 기록이 있으나 현재 코드로 재확인하지 않았다.
- `supabase/proposals/INTEGRATION.md`는 assessment 원본이 없던 과거 시점 기록이고, `supabase/proposals/company-manager-login-contract.md`는 과거 `cm_` 로그인 전제라 최신 이메일 로그인 계약과 충돌해 정리가 필요하다. 모두 과거 기록을 현재 상태로 취급하지 않는다.
- 2026-11 로컬 작성 시점의 담당자·고객사 배정 관련 "SQL/RLS/RPC 미적용·플래그 비활성" 표기는 2026-12-14 테스트 환경 실제 API 검증과 맞지 않는다. 적용 이력은 이 문서에서 확인하지 못했고 운영 적용 여부도 미확인이다.
- `README`의 과거 비공개 저장소 설명은 `decisions.md`의 공개 유지 결정과 다르다. 공개 범위를 변경하거나 원격 공개 설정을 확인하지 않았다.

## 6. 다음 작업

1. STEP 5 진행 및 main 병합은 각각 승인된 범위와 `development-plan.md`를 따른다.
2. STEP 7 필수 항목(5절) 해소: 격리 환경 확보 또는 승인된 실제 환경 검증, 재발급 동시성 RPC, 타 조직·권한 회수 후 화면 검증, 사후 링크 미검증 단계, 전체 회귀 재실행.
3. 사용자 결정: 소수 집단·자유 의견·감사·보존 기간, 관리자 비교 표시·출력 형식, 사후 링크 활성화, 재배정 정책, 로고·보고서 설정 등 REQ-A-001 잔여 범위.
