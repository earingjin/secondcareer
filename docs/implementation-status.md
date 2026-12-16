# 요구사항별 구현·검증 상태

요구사항 ID별 최신 구현 상태와 검증 근거를 관리하는 기준 문서다. 요구사항은 [requirements.md](requirements.md), 결정은 [decisions.md](decisions.md), 보안 원칙은 [security-architecture.md](security-architecture.md), 일정·단계는 [development-plan.md](development-plan.md)를 따른다. 과거 갱신 서술은 Git 이력(HEAD 이전 커밋)에 남아 있으며 이 문서에는 현재 유효한 상태만 둔다.

## 1. 기준·판정 정의

### 1.1 조사 기준

- **최초 전체 조사:** 2026-11-05, HEAD `1caebc76e9317c56757a7d17c5a6553887ddbbfd`(브랜치 `dev-005-counselor-pagination`)에서 요구사항 44건의 코드 경로를 정적으로 비교했다. 구현 판정은 운영 준비나 배포 승인이 아니다.
- **이후 변경별 검증:** 각 행은 해당 기능을 바꾼 작업 시점의 코드 근거와 검증을 기록한다(4절). 현재 HEAD로 기준을 치환해 44건을 전부 재검증한 것이 아니다. 행의 검증 수준은 "마지막으로 기록된 결과"이며, 새 변경이 있으면 이 문서의 해당 ID 행만 갱신한다.
- 계산 엔진·문항·판정·보고서 형식은 변경하지 않았고 레거시 기준(`legacy/index.original.html`, SHA256 `62fc9dd4…ad310`)은 모든 검증 시점에 일치했다.

### 1.2 구현 상태 (4종)

| 상태 | 의미 |
|---|---|
| 구현 | 요구 기능의 주요 코드 경로가 확인된다. 배포·보안·동작 성공을 보증하지 않는다. |
| 부분 구현 | 일부 경로는 있으나 기능·안전 경계의 중요한 부분이 없거나 적용 조건이 남아 있다. |
| 미구현 | 조사한 live·서버 경로에서 찾지 못했다. 레거시 데모만 있으면 이 범주다. |
| 판정 보류 | 정책 미확정이거나 판단 근거가 부족하다. 현재 0건. |

### 1.3 검증 상태 (5종, 구현 상태와 혼용하지 않는다)

| 검증 상태 | 의미 |
|---|---|
| 정적 코드 확인 | 코드·설정·테스트 파일을 읽어 확인. 테스트 실행이 아니다. |
| 로컬 테스트 확인 | 모의 서버·모의 HTTP·Chromium headless·정적 SQL 검사 등 로컬 실행 결과. 실제 DB·Auth·RLS 통과 증거가 아니다. |
| 실제 브라우저 확인 | 실제 사이트·실기기 브라우저에서 확인. |
| 실제 서버·DB 확인 | 배포된 Edge·실제 Supabase(현재는 합성 데이터의 기존 테스트 환경)에서 확인. |
| 미검증 | 위에 해당하는 근거 없음. |

코드·테스트 파일의 존재와 과거 결과는 이번 변경의 통과나 운영 검증을 뜻하지 않는다. 미확정 요구사항은 코드가 있어도 확정 기능의 완료로 계산하지 않는다. 실행하지 않았거나 실패·시간 초과한 테스트는 통과로 쓰지 않는다.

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

집계 경과: 최초 조사 합계 8/17/18(18.6%) → 관리자 분석·출력 구현(STEP 08~13)으로 20/18/5(46.5%, 보류 1) → 고객사 담당자 14-C·D 부분 구현 반영 20/23/0(보류 1) → 2026-12-14 STEP 4에서 REQ-C-010 판정 보류 → 부분 구현으로 현재값 20/24/0/0. 2026-12-14 STEP 3·4의 실제 환경 검증은 상태 전환을 일으키지 않았다. REQ-A-016의 확정 범위는 A4 가로 인쇄·PDF 저장과 편집 가능 PPT(6-A, 로컬 검증)이며 직접 PDF 다운로드만 미확정이라 계산에 넣지 않는다.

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
| REQ-P-007 | 무로그인 사후진단·만족도 설문(식별정보 일치 매칭, 신규 경로 승인 불필요) | 부분 구현 | `live/public-post-survey.js`, `secondcareer-public-post`, `shared/post-identity.ts`·`post-validation.ts`, `proposals/b01-post-identity-link.sql`; 기존 로그인 경로 `live/app.js` startPost, `assessment` post-draft/post-submit | 로컬(2026-12-14): `post-link-server` 25, `post-link-browser` 14, `post-step4-followup-server` 8, `post-draft-server`, `post-survey` 통과. 실제 서버·DB(2026-12-14, 합성·배포 Edge): 매칭·임시저장·제출 저장 7/7 일치, 중복 없음, 이후 링크 비활성 복원 | 사후 링크 비활성(관리 화면은 URL 생성·복사·열기만, 활성화 차단 유지). `blocked`·`expired`·`resumed`·시도 한도 429·재매칭 이월·실제 잠금·보존 기간 미검증(STEP 7 필수) | P0 |
| REQ-P-008 | 개인 결과보고서 직접 조회·인쇄 제한 | 부분 구현 | `live/app.js` openRes, `assessment` reportId 역할 검사 | 로컬: `reports`, `assessment-notice-server` | 참여자 직접 URL·API 거부의 실제 환경 확인 기록 없음, 직접 DB·RPC 경로 전반 차단 미검증 | P0 |

### 3.2 상담사

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-C-001 | 내담자 등록·조회·관리 | 부분 구현 | `live/participant-registration.js`, `register`, `assessment` participantQuery. 상담사 직접 등록은 제거(2026-11-17)하고 본인 담당 조회·관리 유지. 고객사 ID 선택 권한은 상담사에게 확대하지 않음. 본인 담당 행의 현재 공식 고객사만 조회(`_shared/official-companies.ts`)하고 `live/counselor-view.js`에서 입력 소속기업과 분리해 표시·필터링 | 로컬: 상담사 직접 등록 제거·`companyId` 요청 거부 회귀. 실제 서버·DB(2026-12-14): 상담사 발급·분류·배정(배정 인원 1명) 확인(REQ-A-002 공통). 공식 고객사 변경·해제, 동명 ID 필터, 조회 장애 시 목록 유지 로컬 모의·Chromium 확인 | 등록 플래그·SQL 실제 적용, 관리 범위 검증. 배정 상담사 제한은 관리자 companyId 신규 등록에만 적용되고 기존 내담자 담당 변경은 없음. 이번 공식 고객사 변경의 실제 서버·DB 미검증 | P0 |
| REQ-C-002 | 담당 내담자 사전·사후 진행 상태 | 부분 구현 | `live/counselor-view.js` 담당 전체 집계·사후 상태·무로그인 미지원 표시, `assessment` postStatus | 로컬: 상담사 UX·사후 기능 브라우저 통과 | 실제 서버·DB 미검증, 사후 상태는 프런트·서버 게이트와 DB에 의존 | P1 |
| REQ-C-003 | 이름 검색·상태 필터 | 구현 | `live/counselor-view.js` 이름·기업·상태 필터, `live/app.js` filterCounselor | 로컬: 합성 데이터 검색·필터·전체 집계 | 실제 대량 데이터 미검증 | P1 |
| REQ-C-004 | 내담자 목록 페이지네이션 | 부분 구현 | `assessment` readAll 반복 조회, `live/counselor-view.js` 20명 단위 정렬·이동·필터 연계 | 로컬: 합성 25명 이동·필터 | 실제 대량 데이터·서버 조회 경계 미검증 | P1 |
| REQ-C-005 | 승인 범위의 응답 수정·재계산 | 구현 | `live/app.js` persistEdit(세션·권한 오류 보호), `assessment` edit, `src/js/05-engine.js` recomputeResultCore | 로컬: 저장 성공·실패·401/403 등 10건. 실제 서버·DB(2026-12-14): 응답 수정·재계산 저장, 변경량과 해당 영역 원점수 차이 일치·나머지 영역 유지, 수정 이력 확인 | 구체적 허용 범위 미확정, 이력 보관 정책 | P0 |
| REQ-C-006 | 개인 결과보고서 조회·인쇄 | 구현 | `live/app.js` openRes/fitSheets, `live/counselor-view.js` 결과물 메뉴, `assessment` report. 개인 보고서 3종(고객정보 1쪽·상담사용 5쪽·내담자용 3쪽, 서버 공용 `shared/report.ts`). 신청서 인적사항·양쪽 표지·상담사용 기본정보에 조회 시점 공식 고객사 표시 | 로컬: `reports` 23, 상담사 UX 12, Chromium PDF 쪽수. 실제 서버·DB(2026-12-14): 보고서 API HTML 3종 조회. 이번 변경 로컬 모의: 관리자 출력과 같은 공식 고객사·인쇄 본문, 미분류·변경·조회 실패 확인. Chromium PDF 1·3·5쪽과 200자 고객사명 확인 | 실제 인쇄 장치·긴 입력 인쇄(확대 비율 축소 가능), 세부 출력 검증(STEP 7). 이번 공식 고객사 변경의 실제 서버·DB 미검증 | P1 |
| REQ-C-007 | 사후진단 안내(신규 무로그인 경로는 승인 불필요, 기존 로그인 경로 승인은 전환 기간 유지) | 부분 구현 | `live/counselor-view.js` postCell·linkGuide, `live/assessment-notice.js` postLinkNotice, `live/app.js` post-approve·copy-post-link, `assessment` postLinkGuidance | 로컬(2026-12-14): `post-step4-followup-server` 8, `-browser` 6, `post-survey`, `post-draft-server`, `counselor-ux` 통과 | 링크 비활성이라 실제 안내 불가, 안내 문구 미확정, 실제 안내 흐름 미검증 | P0 |
| REQ-C-008 | 다른 상담사 내담자 접근 차단 | 부분 구현 | `assessment` participantQuery 조직·담당 필터, `register`, A-05 restrictive RLS·상태 가드 | 로컬: `assessment-notice-server`, `post-draft-server`. 실제 서버·DB(2026-12-14): 상담사 미배정 보고서·사후 비교 거부, 비활성·재활성·논리 삭제 후 기존 세션 차단 | 타 조직 접근 경계(BLOCKED, 단일 조직 환경), 직접 DB·RPC·재배정 우회 미검증(STEP 7 필수) | P0 |
| REQ-C-009 | 통합 분석보고서 생성·조회·관리 차단 | 구현 | `secondcareer-admin-aggregate`는 `_shared/admin-access.ts`로 admin만 허용(상담사 403), 상담사 화면에 통합 보고서 메뉴·호출 없음 | 로컬: `admin-aggregate` 상담사·참여자·기타 역할 거부. 실제 서버·DB(2026-12-14): 상담사의 통합 분석 요청 거부 | 직접 DB·RPC 경로 미확인. 생성·관리 API가 생기면 같은 거부 재검증. 레거시 상담사 메뉴는 데모에만 존재 | P0 |
| REQ-C-010 | 상담사 사후 응답·비교 차단, 관리자 범위 열람 | 부분 구현 | `assessment` `?compare=` 403, `secondcareer-admin-post-compare`, `shared/post-compare.ts`, restrictive RLS(`b01`), 상담사 비교 UI 제거, `live/compare-view.js`·`admin-directory-view.js`·`app.js` openAdminCompare | 로컬(2026-12-14): `post-compare-admin-server` 4, `post-step4-followup-*`, `post-draft-server` 통과. 실제 서버·DB(2026-12-14): 관리자 비교 6/6, 상담사 비교 거부·목록 사후 답안 없음·Data API 사후·링크 테이블 읽기 차단 11/11(대조군 사전 응답 직접 읽기도 403) | 관리자 표시·출력 형식 미확정(현재 기존 비교 화면 재사용)이라 완료로 세지 않음. 타 조직 접근은 STEP 7 | P1 |

### 3.3 관리자

레거시 `aReport`·`rp1`~`rp9`는 운영 API의 구현 근거로 계산하지 않는다(레거시 비교 기준으로만 사용). 통합 분석은 `secondcareer-admin-aggregate`(v6 배포·원본 일치 2026-12-03)와 `_shared/admin-aggregate.ts`에서 서버 계산하며, 모든 관리자 API는 서버 프로필의 admin 역할·`organization_id`만 범위로 쓰고 서비스 역할 키로 읽으므로 범위 제한은 함수 코드의 조직 필터에 의존한다.

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-A-001 | 기업·운영 정보 관리 | 부분 구현 | `secondcareer-admin-companies`(조직 범위 고객사 마스터 등록·조회·수정·상태 전환, 상세 연결/미연결 인원, `section=counselors` 다대다 배정), `secondcareer-admin-projects`, `secondcareer-admin-public-intake-links`(사전 링크 생성·이름 수정·무기한/한국시간 종료일·활성 전환, 사후 링크는 생성·URL 복사만), `live/admin-companies.js`·`admin-projects.js`·`admin-intake-link-manager.js`, A-01~A-04 DB | 로컬: 고객사·프로젝트·링크·배정 서버·Chromium 회귀 다수. 실제 서버·DB(2026-12-14): 고객사·프로젝트 등록·수정, 사전 링크 3종 관리·제출 연결, 관리 API 사전 요청 204·무인증 401 | 로고·보고서 설정·나머지 운영 설정·감사 기록 미구현. 기존 참여자 자동 이관 없음. 고객사–상담사 배정 SQL(`client-company-counselors.sql`) 실제 적용 상태 미확인. 링크 저장·연결 대상 비활성화 사이 경합. 6-C6(2026-12-16, 커밋 `98ceff6`): 고객사·프로젝트·링크 비활성화 전 서버 영향 확인(`GET ?view=impact`, 실행 시 재계산·`IMPACT_CHANGED`)과 링크 관리(프로젝트별 기본·종료일 기본 유효기간·기본 이름·상태 필터·고객사 필터·검색·20개 페이지·새 링크 상단 표시) 구현, 로컬 모의·Chromium 1280/1440/1920 확인(`business-closure-server` 6·`admin-intake-link-management`·`admin-companies-browser` 포함 138건 통과). 6-C6 보완(기준 `98ceff6`, 미커밋): 고객사·프로젝트 재활성화 영향 확인(다시 열리는 링크·종료일 경과 링크·활성 프로젝트), 종료일 경과 링크 확인 동선, 종료일 지난 프로젝트 링크 생성·재활성화 별도 확인, 영향 키에 표시 건수·상태 전체 포함, 로컬 모의·Chromium 확인. 실제 서버·DB, 재활성화 뒤 기존 링크의 실제 접수 RPC 동작, 영향 재계산–갱신 사이 경합은 미검증 | P1 |
| REQ-A-002 | 상담사·참여자 계정 관리 | 부분 구현 | `secondcareer-admin-counselors`(발급 POST·상태 PATCH(활성·비활성·논리 삭제)·임시 비밀번호 재발급 PUT, 삭제 직전 배정 인원 조회, 삭제 상담사 ID 재사용 409), `secondcareer-admin-directory`·`admin-participant-assignment`, `register`(관리자 고객사 선택 후 고정 ID 일괄 등록, 배정 상담사 제한·관계 조회 실패 시 닫힘), `secondcareer-admin-unlinked`·`-unlinked-link`(미연결 조회·연결 4-A/4-B), `live/admin-counselors.js`·`admin-directory-view.js`, A-05 계정 상태·세션 회수. 내담자 관리 현황은 `officialCompanies`로 공식 ID별 참여자·고유 담당 상담사를 집계하고 기존 입력 소속기업 필터 유지 | 로컬: 상담사 등록·수명주기·재발급·등록 복구·배정 회귀 다수(재발급 `counselor-password-reissue-server` 9, `counselor-registration-browser` 12, `counselor-lifecycle-server`). 6-C2-3·6-C3·6-C 보완(2026-12-15): `counselor-details-server` 13(연락처 저장·목록·수정·충돌·단일 RPC 실패·응답 유실·삭제 경쟁·재시도 한계, 합성 모의 DB/Auth이며 Postgres 통합 시험 아님), `counselor-excel-browser` 17(Worker 한도·압축 폭탄·행열 한도·수식/오류 셀·오래된 응답·화면 이동 중 발급·정상·빈·손상·용량·100명 초과·열 매핑·중복·부분 성공·불명확 중단·연타·로그아웃·개별 등록·수정, 실제 .xlsx 합성 파일·모의 API). 6-C5(2026-12-15): `counselor-temp-password-server` 15·`counselor-temp-password-browser` 5(발급→조회→변경→차단, 재발급 시 이전 값 폐기, 삭제·비활성, 타 조직·역할, 키 오류·변조·이동된 암호문·키 회전, 변경과 조회·재발급의 경쟁, 조회 이력, 저장·기록·폐기 실패, 화면 이동·로그아웃·늦은 응답 제거, 합성 모의 Auth·DB). 실제 서버·DB(2026-12-14): 발급·최초 비밀번호 변경·분류·배정, 비활성·재활성·삭제·ID 재사용 거부·기존 세션 차단, 감사 이벤트 보존. 이번 공식 고객사 ID별 집계·분류 변경·해제 로컬 모의·Chromium 확인. 실제 DB·배포(사용자 전달): C-03 적용·검증 완료(`20261215094208`), 계정 관리 Edge v23·상담사 관리 Edge v21, Secret Base64 설정 오류 해결 | **임시 비밀번호 재발급은 Edge v16 배포(2026-12-15, 사용자 전달)가 확인됐으나 실제 재발급·세션 무효화는 미검증이며 동시성·중복 요청 보강은 STEP 7 필수(5.2)**. 등록·복구·배정 잠금 SQL 제안 미적용(5.2). 재배정 정책(정지·퇴사 시 내담자 재배정), 로그인 ID 분리는 6-C1에서 확정(상담코드는 미확정), 계정 변경 감사 기록 없음. **6-C1 정책 확정·6-C2-2 개인정보 저장 DB 적용(2026-12-15, 사용자·검수 쪽 실행, 사용자 전달 검증 기록)·6-C2-3 API·6-C3 화면(개별·엑셀 일괄등록, 정보 수정)·6-C 보완(Worker 파싱·압축 해제 한도·수식/오류 셀·오래된 응답 차단·단일 RPC 수정) 구현, c02 적용 `20261215085409`·롤백 검증·상담사 관리 Edge v16 배포 6/6 일치(사용자 전달), 6-C5 D6-06 임시 비밀번호 조회(암호화 저장·조회 이력·변경/삭제 시 폐기) 구현**. 저장소 C-03 검증 SQL의 `SELECT 1` 권한 기대값 수정 필요. 실제 사용자 통합 검증(프런트·실제 Auth)은 미완료이며 6-D/E에서 진행한다. 이번 공식 고객사 집계의 실제 서버·DB 미검증 | P1 |
| REQ-A-003 | 고객사 담당자 계정 관리 | 부분 구현 | `secondcareer-admin-company-managers`(목록·발급·정지/재활성·고객사 접근 부여/해제), `live/admin-company-managers.js`(임시 비밀번호 1회 안내), 전용 완료/복구 RPC SQL, 이메일 로그인 계약 | 로컬: 발급·접근 해제·재연결·정지·비밀번호 비노출 서버·Chromium 회귀. 실제 서버·DB(2026-12-14): 담당자 계정 정지·접근 회수 확인 | 운영 Auth·RLS·역할 CHECK 실제 정의·SQL 적용 상태 미확인, 결과 불명확 예약·미연결 Auth 수동 확인, 비밀번호 자동 재발급·관리자 초기화 미제공, 감사 기록 없음(삭제 이력 표는 C-06에 포함). 6-C6(2026-12-16, 커밋 `98ceff6`): 계정 삭제(접근권한 회수) Edge·화면·C-06 SQL 작성, 비활성 고객사 담당자 차단 구현. 로컬 모의로 삭제 전 차단(RPC 없음 503), 영향 확인·취소, 로그인·기존 토큰·재활성화·권한 부여 거부, 이력·데이터 보존, 중복·동시 요청·응답 유실·실패, 복수 고객사 담당자의 선택적 차단 확인. **C-06 실제 DB 미적용·Edge 미배포**, Postgres 트리거·잠금 동작 미검증. 2026-12-16 사용자 결정으로 **기능 보류**(운영 활성화 제외, C-06 적용·담당자 배포 보류). 보완(미커밋): 삭제는 영향 키 필수(400 `IMPACT_CONFIRMATION_REQUIRED`), 플래그 비활성 시 관리자 담당자 화면 안내·발급 영역 숨김, 모든 담당자 API 503 확인(로컬 모의). 재개 시 구현할 확정 정책: 비활성 고객사 신규 발급·권한 부여 차단, 삭제 담당자 Auth 세션 회수·ban | P0 |
| REQ-A-004 | 전체 진단 진행·완료율·미완료 현황 | 구현 | `secondcareer-admin-progress`(조직 범위, 요청 파라미터 거부, 최소 열 집계, 고객사 ID별 조회), `live/admin-progress-view.js`·`app.js` loadProgress | 로컬: `admin-progress-server` 8, `admin-progress-browser` 6, 고객사별 조회 모의. 실제 서버·DB: 관리 API 인증 거부·사전 요청 확인, 실제 진행 수치 대조 기록 없음 | 업무 범위 세분화 미확정(조직 단위만), 사후 완료율 분모 미확정(상태별 인원만 표시), 조회 감사 기록 없음, Deno 타입 검사·실행 미수행 | P1 |
| REQ-A-005 | 개인 결과보고서 관리 | 구현(조회·인쇄) | `secondcareer-admin-report`(관리자·조직으로 대상을 매 요청 재조회, 사전 최종 제출 있을 때만 `{html}`, 범위 밖·미제출 동일 403, 고객사별 요청은 참여자 `company_id` 검증), 상담사와 공용 `shared/report.ts`, `live/admin-directory-view.js` 보고서 열. 현재 공식 고객사 조회는 상담사 목록·리포트와 조직 범위 공통 모듈 공유 | 로컬: `admin-report` 17(상담사와 인쇄 쪽 HTML 동일, PDF 5쪽·3쪽, 역할 거부, 목록 복귀). 실제 서버·DB: 개인 결과물 API 조회(REQ-C-006 공통). 이번 변경 로컬 모의: 세 결과물의 공식 고객사·타 조직 / 타 담당 거부와 Chromium PDF 1·3·5쪽 확인 | 재발행·배포 등 세부 "관리" 행위 미확정(조회·인쇄만), 조회 감사 기록 없음(REQ-N-003, 실데이터 운영 전 조건), 실제 인쇄 장치. 이번 공식 고객사 변경의 실제 서버·DB 미검증 | P1 |
| REQ-A-006 | 통합 사전·사후 분석보고서 생성·조회·인쇄·관리 | 부분 구현 | `secondcareer-admin-aggregate` GET 기업·조직 집계, POST 복합 필터·단일 축 비교·KST 월/분기/연도 추이. 공용 대상 추출과 기존 엔진으로 집단·기간 모집단을 계산하며 사후 접수 설정과 최종 제출 집계를 분리한다. `live/admin-aggregate-view.js` 1~9번·인쇄, `live/admin-analysis-view.js` 조건 입력·후보 선택·집단/기간 보기·인쇄(5-F), `?view=candidates` 후보 조회. | **최신 로컬 검증(중복 합산 안 함):** 5-G UX 보완 후 직접 영향 범위 185건 통과(집계·분석 대상 추출·디렉터리·고객사·상담사 화면·사후 설문·비교·KST 날짜 테스트), 이후 `9188f17` 후속 보완에서 변경 부분 `counselor-ux`·`admin-aggregate.*`·`kst-date` 82건 재통과(185건과 겹치는 부분집합이며 합산하지 않음). 내용: 손계산 기준·집단 크기·기간 경계·사업기간 중첩, 후보·조건 일치, 130명 쪽 이동 선택, 빈 모집단, 응답 경합·고객사 전환·권한 상실·오류, 인쇄·PDF, 후보 조회 권한·최소 응답, KST 날짜 경계. 앞선 단계별 건수(5-E 63, 5-F 96, 5-G 131·132)는 같은 모음의 이전 실행이며 최신 근거에 포함된다. Chromium은 로컬 모의 서버 기준. `0c60d7e` 기준 v17 배포·소스 일치는 ChatGPT 보고. **6-D1-2 UX 개선(2026-12-16, 기준 `b465aa6`, 커밋 `6b73066`):** 조건 드롭다운 선택값 표시·개별 해제·자동 닫기, 압축 레이아웃, '분석보고서 보기' 한 번 조작(후보 조회+분석)을 `live/admin-analysis-view.js`·`css/admin-layout.css`에 구현했다(서버·계산·권한 불변). `admin-aggregate`·`-print`·`-pptx`·`admin-analysis-targets` 4개 파일 46건 통과(Chromium 1280·1440·1920px 높이·선택값·연속 선택·한 번 조작 확인 포함, 위 185건·82건과 겹치므로 합산 안 함), `npm run build` 통과. 사용자 지정 기간 비교는 설계만(`step6-workflow.md` 3.2절, 미구현). **6-D1-2 잔여(D6-07·UX-01·02·PERF-01·02, 기준 `6b73066`, 커밋 `5f5d3d7`):** 후보 응답에 같은 조직의 공식 고객사·프로젝트 ID만 추가(`_shared/admin-analysis-targets.ts`, 요청 계약·계산·권한 불변). 후보 목록 고객사·프로젝트 표시·검색, 조건 결과 전체 선택·선택 전체 해제를 추가했다. 64 KiB 사전 확인으로 전체 선택은 같은 모집단의 필터 요청으로 보내고 일부 초과 선택은 전송을 막는다. 고객사 단위 조건 문구를 고쳤고, 대상 수 불일치·직접 선택 403 시 결과 차단·후보 무효화·다음 실행 재조회를 넣었다. 검증: `admin-aggregate*` 6개 파일·`admin-analysis-targets` 90건 중 89건 통과, 테스트 선택자 1건 수정 후 해당 시험 재통과, `npm run build` 통과(위 건수와 겹치므로 합산 안 함). | 실제 인증 API·통계 수치·권한·대량 조회·인쇄 장치 확인(STEP 7 이월, `development-plan.md` 2절), 6-D1-2의 실제 사용자 브라우저·모바일·화면 낭독기 검증과 자동 닫기 지연 사용성 확인, 일부 선택이 약 1,679명을 넘는 직접 선택(계약 확장 설계 승인 대기, `step6-workflow.md` 3.3절), 수정 Edge 함수 배포·실제 DB 후보 조회 시간(6-D1-2 ID 집합 지문 대조 `candidateDigest`·`targetDigest`는 기준 `98ceff6`에서 구현·로컬 모의 확인, 미커밋·미배포), 신규 차트·사용자 지정 기간 비교(후속), 보고서 저장·이력·배포, 실제 DB JSON 조회·RLS·동시성, 조회·출력 감사, 자유 의견 보호 방식은 잔여. 상세 근거·확인표는 `development-plan.md` 2절 참조. | P1 |
| REQ-A-007 | 영역별 평균 원점수·합계·변화율·순위 | 구현 | `_shared/admin-aggregate.ts` areaAnalysis(`rp1`·`rp2` 영역 종합 식 이식, 영역 정의는 서버 `js/01-areas.js`·`05-engine.js`·`02-eval-config.js` 재사용) | 로컬: `admin-aggregate` 합성 4종·기업 필터를 레거시와 모든 표시값 대조, 최소 변조 1건 검출 | 실제 DB 데이터 미검증 | P2 |
| REQ-A-008 | 영역·문항 요인별 평균·차이·변화율·순위 | 구현 | factorAnalysis(`rp2` 요인 15개·영역 평균, 요인 상위 5·영역 상위 3 강조), 2번 탭 | 로컬: `admin-aggregate-detail` 5종을 레거시 본문 HTML과 대조(막대 좌표·강조 포함), 최소 변조 1건 검출 | 실제 DB 데이터 미검증 | P2 |
| REQ-A-009 | 서비스 만족도·경력설계 유익도 분포·평균 | 구현 | satisfactionAnalysis(`rp3`, Q1·Q2가 모두 유효한 사전·사후 제출자 모집단, 긍정=5·4점), 3번 탭 | 로컬: `admin-aggregate-detail` 레거시 `rp3` 본문 일치, 최소 변조 1건 검출 | 실제 DB JSON 경로(`answers->sat->q1`) 미검증 | P2 |
| REQ-A-010 | 마음 상태 변화·심리적 안정감 | 구현 | stabilityAnalysis(`rp4`: Q3.1 분포·긍정 비율·%p 변화, Q3.2 3문항 평균), 4번 탭 | 로컬: `admin-aggregate-psych` 레거시 `rp4` 본문 일치, 최소 변조 1건 검출 | 실제 DB 데이터·JSON 경로 미검증 | P2 |
| REQ-A-011 | 호소문제 사전·사후 분포·상위 변화 | 구현 | complaintAnalysis(`rp5`: Q4 중복선택, 사전 TOP3, 변화율 `(사후-사전)/사전*100`, 사전 0이면 0), 5번 탭 | 로컬: `rp5` 본문 일치, 최소 변조 1건 검출 | 비율은 선택 건수 기준(화면에 명시). 실제 DB 미검증 | P2 |
| REQ-A-012 | 컨설팅 기대·도움·충족도·장애요인 변화 | 구현 | consultingAnalysis(`rp6`: Q5.0·Q5.2·Q6.0, Q6.0 순위는 사후(극복) 기준), 6번 탭 | 로컬: `rp6` 본문 일치, 최소 변조 1건 검출 | 질문별 분모 상이(화면 안내). 실제 DB 미검증 | P2 |
| REQ-A-013 | 만족도 개선 요인·자유 의견 건수 | 구현 | improvementAnalysis(`answers.sat.q7` 분포, Q1·Q2 평균, `q7txt`는 공백 제거 후 존재 건수만), 7번 탭 | 로컬: 레거시 `rp7` 본문·막대 폭 대조(동점·무응답·극단·1명·기업 필터) | 실제 DB 미검증. 감사 기록 없음, 소수 집단 정책 미확정 | P2 |
| REQ-A-014 | 첫 회기 컨설팅 기대 분포·상위 항목 | 구현 | 사전 최종 제출·완전한 정수 진단·`answers.expect.d36` 1~2개의 별도 모집단, 보기별 인원·TOP3, 8번 탭(사후 비활성에도 사전 경로만 읽음) | 로컬: 사후 완료·미시작·임시저장·타 조직 제외·기업 필터·레거시 `rp8` 본문 대조 | 실제 서버·DB JSON 경로 미검증 | P2 |
| REQ-A-015 | 기타 의견·문구 포함 키워드 집계 | 부분 구현 | opinionSummary·feedbackAnalysis(만족도 모집단의 의견 건수, 고정 6개 키워드 포함 건수·비율, 9번 탭). 레거시 원문 목록은 개인정보 보호로 의도적 제외, 이름·연락처·ID·원문·발췌 미반환 | 로컬: 레거시 `rp9` 키워드 건수·비율·순서 대조(`trim()` 후 `includes()`, 의견당 1건), 원문 응답·렌더링 부재 확인 | 원문 조회 제외로 부분 구현. 소수 집단의 키워드 수로 개인 의견이 추론될 위험, 공개 제한 기준 미확정. 실제 DB 미검증 | P2 |
| REQ-A-016 | 통합 보고서 출력 형식 | 구현 | `live/admin-aggregate-view.js` adminAggregatePrintView(화면과 같은 렌더러로 1~9번 전체, 개인정보 제외 안내), `live/app.js` printAggregate(불러온 검증 응답만 사용, 재조회·재계산·저장 없음), `css/admin-aggregate-print.css`(A4 가로 이름 있는 쪽 `agg`, 통합보고서에만 적용. 개인 결과물 A4 세로 규칙 무변경. 레이아웃 규칙은 `@media print` 밖으로 옮겨 PPT 변환기와 공유), 6-A 비교·추이 요약표(`summaryView`, 9종 뒤 배치·쪽 분할), 6-A3 PPT: `live/report-pptx.js`(인쇄 사본 DOM→PptxGenJS 변환, 편집 가능 텍스트·표·도형, SVG는 PNG), `live/app.js` exportPptx(동적 로드, `pptRun` 세대 검사), 통합 보고서·조건별 분석 화면의 `통합보고서 PPT 다운로드` | 로컬(6-A2): 실제 생성 PDF 용지 A4 가로(MediaBox 841.9×595.3pt) 전 쪽, 9종·비교/추이 요약표 포함, 요약표 수치=화면 수치, 가로 넘침 0. 로컬(6-A3): 실제 생성 PPTX 파일을 압축 해제해 확인 — 슬라이드 크기 A4 가로(10692000×7560000 EMU), 9종 제목 순서, 첫 슬라이드에 보고서 정보, 서버 수치와 표·막대 값 일치, 화면 안 객체만 존재, 텍스트·표는 편집 가능 객체, 그래프는 PNG 이미지, 개인 식별 문자열·원문 의견·NaN·undefined 없음, 빈 결과 9장 사유 문구, 90행 표 3장 이상 분할(머리글 반복·행 중복·누락 없음), 조건별 분석 PPT=조건 문구·요약표·이름 비노출, 조건 변경 시 단추 차단, 생성 중 재조회·라이브러리 실패 시 파일 미생성, 로그아웃 시 단추 제거. `vite build` 통과(pptxgenjs 별도 청크, 첫 화면 미포함)와 번들 청크의 Chromium 실제 PPTX 생성 확인. 6-A4 최종 보완: 생성 중 권한·계정·조직 변경 무효화와 다운로드 직전 재확인, 슬라이드 초과(`PPT_OVERSIZE`) 시 파일 미생성 — PPTX 7건·조건 분석 PPT 1건 통과(생성 중 `hydrate` 역할 변경 경로는 코드 검토만). `admin-aggregate*` 71건(PPTX 5건·조건별 PPTX 1건 포함, 이전 65건과 합산 안 함)·개인 보고서 `admin-report|reports` 42건 통과(CSS 구조 변경 후 재확인) | 실제 인쇄 대화상자·타 브라우저·실제 프린터 미검증(Chromium PDF 생성만 확인). 비교/추이 그래프(6-D) 미구현. 집계 시각은 Asia/Seoul(KST) 표기. **PPT 미검증:** 실제 PowerPoint·Keynote·LibreOffice 렌더링(글꼴 대체, 도형·표 간격, 그래프 이미지 선명도)은 렌더러가 없어 확인하지 못했다(압축 구조·좌표 수치와 그래프 PNG 확인만). 글꼴은 Pretendard를 지정하며 설치되지 않은 PC에서는 PowerPoint가 대체한다. 그래프는 편집 불가한 이미지다(편집 가능한 그래프는 6-D 신규 차트와 함께 검토). 수천 명 규모 대량 결과의 생성 시간·메모리 미검증. PDF·PPT는 시스템 밖 반출이고 출력 감사 기록 없음. 소수 집단 공개 제한 기준 확정 필요(운영 전) | P2 |

A-007~A-014 공통 보존 규칙: 레거시와 모집단이 다른 경우(만족도 부분 응답, 숫자 문자열 응답, 불완전 제출)는 서버가 정수·유효 응답만 모집단에 넣고 제외 인원을 화면에 밝힌다. 레거시의 숫자 문자열 특성(보존 특이점 6)은 고치지 않았다. 비율의 분모·순위 기준은 질문마다 레거시 그대로다.

### 3.4 고객사 담당자

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-M-001 | 별도 발급 계정 로그인 | 부분 구현 | 기존 login/세션 계약 + `?entry=company-manager`, `account` 전용 GET, `secondcareer-company-manager`(허용 고객사 검증·최초 비밀번호 변경), 이메일→담당자 계정→내부 매핑 | 로컬: 이메일·내부 매핑·잘못된 자격증명·최초 변경·세션 복원·정지·역할/조직 거부(모의 서버·Chromium). 실제 서버·DB(2026-12-14): 담당자 집계 조회 허용 | 실제 화면에서의 권한 회수 후 초기화 미검증(STEP 7). 운영 로그인 계약·SQL/RLS/RPC 적용·기능 플래그(`SECONDCAREER_COMPANY_MANAGER_ENABLED`, 기본 비활성) 운영 상태 미확인. 2026-12-16 기능 보류 결정: 플래그 비활성 시 `secondcareer-login`이 담당자(이메일) 로그인을 계정 조회 전 503 `MANAGER_LOGIN_UNAVAILABLE`로 거부(기준 `98ceff6`, 미커밋, 로컬 모의·Chromium 확인, 미배포) | P0 |
| REQ-M-002 | 참여 인원·진단 완료 현황 | 부분 구현 | `secondcareer-company-manager-progress`(GET, `companyId`만, 역할·플래그·계정·최초 변경·접근 관계 매 요청 재확인, `participants.company_id` 모집단), `live/company-manager-dashboard.js` | 로컬: 서버 8·Chromium 4(접근 해제·정지·플래그 비활성 즉시 거부, 소수 셀 비공개). 실제 서버·DB(2026-12-14): 담당자 집계 허용, 권한 회수 후 기존 세션의 집계 재조회 거부 | 공식 화면 새로고침 후 데이터 초기화 미검증(STEP 7). 소수 집단 기준(검토용 임시 5명) 미확정, 반복 조회 차분으로 개인 상태 추정 방지 불가 | P3 |
| REQ-M-003 | 사전·사후 완료율·단계별 인원 | 부분 구현 | 같은 API의 단계별 미시작·임시저장·제출 인원과 완료율(분모 연결 참여자 전체), 사후 비활성은 '미운영' | 로컬: 단계 집계·완료율·미운영·0명 모의 | 소수 집단 비공개 기준 승인 필요 | P3 |
| REQ-M-004 | 상담사별 완료율 등 집계 | 부분 구현 | 참여자 `counselor_user_id` 기준 담당 인원·완료율, 무효 담당은 '담당 확인 필요', 1~4명 셀·역산 가능한 보완 셀 서버 비공개 | 로컬: 상담사별 집계·소수 셀·차감 역산 방지 모의 | 재식별 방지 최종 기준 미확정, 반복 조회 차분 미방지 | P3 |
| REQ-M-005 | 원문 응답·개인 결과보고서 접근 차단 | 부분 구현 | 기존 API 기본 허용 역할 유지·assessment 개인/보고서 거부, 새 역할용 restrictive policy·service-only 테이블/RPC 제안 | 로컬: 개인 진단·보고서 3/5쪽·쓰기 직접 호출 거부, 집계 응답에 참여자 ID·이름·연락처·응답·점수 부재. 실제 서버·DB(2026-12-14): 담당자의 개인 보고서 거부 | 실제 RLS·직접 DB/RPC·기존 SECURITY DEFINER RPC 전체 검토, 권한 회수 후 화면 초기화 미검증 | P0 |
| REQ-M-006 | 통합 보고서 생성·관리 차단 | 부분 구현 | admin-access 기본 역할에 company_manager 미포함, 관리자 aggregate·report·운영 관리·등록·고객사 쓰기 거부 | 로컬: 담당자 토큰의 통합 분석·관리 API 직접 요청 403. 실제 서버·DB(2026-12-14): 담당자 개인 보고서 거부(통합·관리 API 직접 호출의 실제 거부는 기록 없음) | 실제 RLS·미확인 운영 RPC·화면 초기화 미검증 | P0 |

### 3.5 공통 비기능

| ID | 기능 | 구현 상태 | 코드 근거 | 검증(수준과 근거) | 미검증·위험 | 우선순위 |
|---|---|---|---|---|---|---|
| REQ-N-001 | 기존 계산 결과·개인 보고서 형식 회귀 | 부분 구현 | `src/js/05-engine.js`, `assessment` 엔진·`shared/report.ts` | 로컬: `golden`(10/10), `contract`, `snapshot`, 보고서 PDF 쪽수 기준선(마지막 전체 실행에서 통과, 계산 변경 없음). 실제 서버·DB(2026-12-14): 수정 응답의 영역 원점수 일치, 개인 결과물 3종 | 기준선과 Excel 매크로의 실제 동일성, 운영 서버·인쇄 회귀(세부 출력 검증은 STEP 7) | P0 |
| REQ-N-002 | 인증·인가·데이터 최소화·서버 집계 | 부분 구현 | `assessment` getUser/participantQuery, `register`, `_shared/admin-access.ts`, `supabase/proposals/*.sql`(A-01~A-05 적용분 포함) | 로컬: `registration-server`, `post-draft-server` 등 모의. 실제 서버·DB: Edge 21개 ACTIVE·마이그레이션 28건 일치(2026-12-03), 12개 테이블 배포 전후 건수·해시 일치, public 23개 테이블 RLS, 업무 RPC 21개 anon/authenticated 직접 실행 차단(전달), 무인증·무효 인증 401, 실제 역할별 경계 PASS(2026-12-14) | **타 조직 접근 경계 BLOCKED(STEP 7 필수)**, 모든 역할의 직접 DB·RPC 경로, 최소 응답·서버 통합 집계·배포 자산 경계 미완성 | P0 |
| REQ-N-003 | 조회·수정·재계산·내보내기·권한 변경 감사 기록 | 부분 구현 | `assessment` assessment_history, `proposals/post-draft.sql`, 배정·상담사 계정 상태 감사 이벤트, `post_link_events`(digest만) | 로컬 모의. 실제 서버·DB: 상담사 권한 변경·삭제 감사 이벤트 보존 확인 | 조회·보고서 생성/인쇄·내보내기·재발급 전반의 감사와 보관 정책, 저장소 결정 필요(결정 전 실데이터 운영 금지) | P0 |
| REQ-N-004 | 실데이터 베타 전 보안·회귀 검증과 사용자 승인 | 부분 구현 | `docs/security-architecture.md`, 기존 테스트 | 로컬: 골든·스냅샷 | 실제 보안·회귀 증거와 사용자 배포 승인 미확인(STEP 7·8) | P0 |

## 4. 최신 검증 이력

| 일자 | 기준 | 내용 |
|---|---|---|
| 2026-11-05~11-06 | HEAD `1caebc76`(최초 조사)→ STEP 04~14-D | 44건 최초 정적 조사 후 관리자 기능(A-004~A-016)·고객사 마스터·담당자(M-001~004) 단계 구현. 단계별 전체 회귀 통과(예: STEP 14-D 393 통과·5 skip·실패 0, 2026-11-24 `npm test` 433건 중 428 통과·5 조건부 skip), 모두 모의 |
| 2026-11-23~11-25 | `bf8f2c6` 등 | 무로그인 사전진단(공용 링크·접수·이어쓰기·제출)·개인 결과물 3종·관리자 개별 배정·구형 로그인 작성 경로 종료·상담사 UX·관리자 UX 1~4차. 로컬(모의) 검증 |
| 2026-12-02 | A-01~A-05, STEP 3-A~C | DB 적용 이력(아래)과 고객사·프로젝트·링크 관리·상담사 계정 상태·세션 회수 구현. 로컬 모의 검증 |
| 2026-12-03 | `a4c5fd4` | 구형 Edge `secondcareer-read`·`secondcareer-save-draft`를 410 종료 함수로 전환·배포. Edge 21개 전체 배포·원본 대조, 마이그레이션 28건, 12개 테이블 배포 전후 건수·해시 일치. 실제 HTTP: 두 사이트 Origin의 관리 OPTIONS 204, 무인증·무효 인증 401. 쓰기 없는 범위라 업무·권한 회수 검증은 대기 |
| 2026-12-16 | 6-C6 보완·6-D1-2 ID 집합 지문(기준 `98ceff6`, 미커밋) | 담당자 기능 보류(플래그 비활성 시 로그인·API·화면 차단), 재활성화 영향 확인, 종료일 경과 링크 확인·별도 확인, 영향 키 확대·삭제 키 필수, 후보·분석 대상 ID 집합 지문 대조. 직접 영향 21개 파일 242건 통과(2.6분, 종료 0), `npm run build` 통과, legacy sha256 일치. 실제 DB·Auth·RLS·접수 RPC·배포 미검증. 구현 상태 판정 변동 없음 |
| 2026-12-16 | 6-C6 업무 종료·권한 회수(커밋 `98ceff6`) | 영향 확인·고객사 담당자 삭제·비활성 고객사 담당자 차단·상담사 재배정 안내·링크 관리 개선. 직접 영향 14개 파일 138건 통과(1.1분, 종료 0), `npm run build` 통과. 처리 전후 진행 현황·내담자·진단·고객사별/조직 통합 분석 응답 일치(모의). 구현 상태 판정 변동 없음(REQ-A-001·003, M-001~002 부분 구현 유지) |
| 2026-12-14 | `63008a0` STEP 3-D 통합 검증 | 합성 데이터(`STEP3D_TEST_*`: 고객사 1·프로젝트 2·사전 링크 3·비활성 사후 링크 1·내담자 3·상담사·담당자 각 1)로 PASS: 고객사·프로젝트 등록·수정, 사전 링크 제출·자동 분류·이어쓰기·중복 방지, 상담사 발급·최초 비밀번호 변경·분류·배정, 응답 수정·재계산·결과물 3종, 상담사 상태 변경·ID 재사용 거부·기존 세션 차단, 역할·담당 범위와 담당자 권한 회수 후 집계 재조회 거부, 만료·비활성·무효 링크·사후 조기 활성화 차단, 합성 데이터 제외 후 건수 일치(고객사 4·프로젝트 2·내담자 9·진단 10·이력 58·상담사 감사 3; 행 내용 전후 대조는 미수행). **BLOCKED: 타 조직 접근 경계(조직 1개), 공식 화면 권한 회수 후 초기화** |
| 2026-12-14 | STEP 3 조건부 종료 | 사용자가 기존 PASS를 수용하고 조건부 종료 승인. 위 두 항목은 STEP 7 필수 검증·운영 반영 조건. 종료 후 정비 빌드와 데모 설문·공개 접수 9건 통과, 사후 임시저장 모의 25건 중 7건 실패(상담사 세션 모형·구형 비교·승인 기대값, 정비 전후 같은 실패)는 STEP 4에서 모형 정비·해소 |
| 2026-12-15 | STEP 4 조건부 종료·STEP 5-A | 사용자가 STEP 4 조건부 종료 및 STEP 5 착수를 승인. STEP 4 미검증·미완료 사항은 STEP 7 필수 검증·보완으로 유지하고 실제 사후 링크 활성화는 별도 승인. `ac6e6f3`에서 관리자 집계 테스트 44건 통과, 종료 코드 0. 상세와 제한은 Git 이력의 임시 워크플로우 문서 7·8절. 요구사항 구현 상태 변경 없음. |
| 2026-12-14 | STEP 4 구현·결함 보완 | 무로그인 사후진단 식별 매칭(`b01`), 관리자 전용 비교(`admin-post-compare`, 상담사 `?compare=` 403), 사후 링크 관리·상담사 안내, 활성 대상 검사·재매칭 시 이전 세션 종료·감사(digest만). 재매칭 시 이전 임시저장 이어서 표시를 사용자가 확정. 로컬: `tests/live tests/split tests/contract` 464 통과·2 실패(기대값 오류, 수정 후 해당 2개 파일 44건 통과, 수정 후 전체 재실행 없음)·5 skip, `vite build` 통과. 골든·스냅샷은 계산 변경이 없어 미실행 |
| 2026-12-14 | STEP 4 DB·배포 | 사용자 전달 DB 읽기 전용 검증: `b01` 함수 4종 해시·SECURITY INVOKER·빈 search_path·service_role만 실행, restrictive 정책 2종, 신규 테이블 4종 RLS, 활성화 차단 제약 유지, 활성 링크 0건 일치. `post_link_events`의 service_role 과다 권한은 회수 반영·재검증 PASS(`bb4f872`). `assessments` UNIQUE(participant_id, phase) 존재. Edge 4종 실제 배포·원본 대조(`public-post` v1, `admin-post-compare` v1, `assessment` v20→v21, `admin-directory` v12→v13; 배포 파일 50개 Git blob 일치, verify_jwt는 public-post false·admin-post-compare true). 비인증 HTTP: public-post POST 503 `NOT_CONFIGURED`, admin-post-compare·assessment `?compare=`·admin-directory 무인증 401 |
| 2026-12-14 | `1c2db53` STEP 4 실제 환경 검증 | 합성 데이터·테스트용 사후 링크 1개·배포 Edge. core·finish: 매칭·임시저장·제출 저장 상태 7/7 일치(p1·p2 제출, p3 임시저장, 중복 없음; 실패 5건은 검증 스크립트 결함, 서비스 결함 없음). admin 단계: 관리자 6/6(비교 응답의 사후·만족도 값 일치, 영역별 점수·차이 일치, 개인정보 없음, 목록에 제출 상태만), p1 담당 상담사 11/11(비교 요청 거부, 목록에 사후 답안 없음, Data API 사후·이력·링크·한도 테이블 읽기 차단, 사전 응답 직접 읽기 403). 상담사 계정은 비밀번호 변경 필요 상태여서 첫 시도 일부 실패 후 사용자 변경하고 재실행 통과. 이후 ChatGPT 전달 복원 결과: 활성 사후 링크 0, 테스트 전용 제약 제거·기존 비활성화 제약 복원, 테스트 링크 만료 NULL, 프로젝트 active, 사후 submitted 2·draft 1, 참여자 16·사전 submitted 16 보존(재조회 안 함). **미검증: `blocked`·`expired`·`resumed` 단계, 시도 한도 429, 재매칭 이월, 실제 잠금, 재발급 Edge 실제 재발급, 시크릿 2종 복원 확인, 보존 기간, 관리자 비교 표시·출력 형식(REQ-C-010 미확정)** |
| 2026-12-14 | `20429b8`·`626f31a` REQ-A-002 재발급 | `secondcareer-admin-counselors` `PUT`(같은 조직 관리자·활성 상담사만·요청 ID 멱등·기존 비밀번호·세션 차단·`must_change_password`·`temporary_password_digest` 갱신, 원문 비저장)과 `live/admin-counselors.js`(확인 창·1회 표시·결과 불명확 시 수동 재확인). 로컬 모의 25 통과·빌드 통과(요청 ID 이력 A→B→A·동시 재발급·회수 실패 복구). ChatGPT 확인: service_role의 `counselor_sessions_revoked_at` UPDATE 권한 true(authenticated false). **Edge 배포 기록 없음, 실제 재발급·세션 무효화 미검증. 동시성·중복 요청 보강은 STEP 7 필수(5.2)** |
| 2026-12-14 | 공식 고객사 표시·집계, 미커밋 변경 | 로컬 빌드 통과. 운영형 회귀 117건 중 116 통과·1 실패(고객사 조회 장애 시 상담사 목록 차단), 보완 후 실패 케이스와 변경된 목록·리포트 조회 테스트 2건 재실행 통과. Chromium 합성 데이터 PDF 1·3·5쪽과 최대 길이 고객사명 확인. 데모 회귀 98 통과·2 조건부 건너뜀·17 실패(변경 전 HEAD에서도 같은 상담사용 HTML 스냅샷 불일치 재현). 레거시 SHA256 일치. 실제 Edge·DB·인쇄 장치 미검증. |
| 2026-12-15 | 6-C2-2 DB 적용·6-C2-3 API·6-C3 화면 | 2026-12-15 사용자·검수 쪽이 실제 Supabase DB에 적용했다(개발 에이전트는 DB를 변경하지 않았고 결과는 사용자가 전달했다). 첫 시도(`20981bc`)는 42601 문법 오류로 **전체 롤백**(변경 없음)됐고, `3544716`(CASE 괄호 수정) 적용은 성공했다(마이그레이션 `20261215075105 / c01_counselor_details`). 사용자 전달 검증 기록: RLS·권한·제약·롤백 부정 시험 통과, 기존 RPC·권한 해시 동일, 건수 유지(프로필 8·로그인 매핑 8·발급 요청 3·내담자 16명·진단 20), 신규 개인정보 행 0. **새 발급·수정·Edge 연동은 실제로 실행하지 않았다(미검증).** 이후 서버 API(연락처 저장·목록·수정)와 개별·엑셀 일괄등록·정보 수정 화면을 구현하고 로컬 모의 시험(서버 11·브라우저 10 추가, 기존 상담사 회귀 통과)과 빌드(파서 지연 로드 청크)를 확인했다. **Edge 미배포, 실제 새 발급·수정·Edge↔DB 연동 미검증.** 파서(`read-excel-file@9.3.28`) 자체에는 압축 해제 크기·행·열 제한과 중단 옵션이 없고 수식·오류 셀을 일반 값과 구별하지 못한다(이 시점에는 사전·사후 검사로만 보호하고 메인 스레드에서 처리했다). 이 한계는 같은 날 6-C 보완(아래 행)에서 Worker·사전 검사로 보완했다. 이 시점의 수정은 두 표를 따로 갱신해 부분 실패가 가능했고 이것도 아래 행에서 단일 RPC로 바꿨다. 신규 의존성 `read-excel-file` 감사 취약점 0(프로젝트 전체 `npm audit --omit=dev`의 high 2건은 6-A `pptxgenjs`→`image-size` 기존 항목) |
| 2026-12-15 | 6-C 보완(배포 전 안전성, `0e2484f`) | ① 엑셀 파싱을 Web Worker로 분리(`live/counselor-excel-worker.js`·`xlsx-guard.js`·`counselor-excel-reader.js`, 파서·의존성 그대로): 파서 호출 전에 ZIP 디렉터리 검사와 .xml 부분별 8MiB·합계 16MiB·항목 200개 한도를 두고 실제 압축 해제 바이트를 스트리밍으로 계수해 선언과 다르면 중단하며, 시트 행(1000)·열(50) 범위가 넘는 시트는 파서에 전달하지 않는다. 파일 재선택·화면 이동·읽기 취소·로그아웃·15초 초과에서 Worker를 `terminate()`한다. Worker를 쓸 수 없으면 메인 스레드 파싱 없이 거절한다. 압축 해제 한도의 실제 메모리 상한 보장은 브라우저 Worker 메모리를 직접 제한할 수 없어 선언·계수 한도로만 간접 보장한다. ② 시트 XML에서 수식·오류 셀을 따로 식별(오류 셀은 직접 입력 전 차단, 수식 셀은 확인 후 발급, 오류 셀뿐인 행도 빈 행으로 사라지지 않음). ③ 오래된 파일 선택·화면 이동·로그아웃 이후의 파싱·API 응답 무시, 발급 전송 중 화면 이동 시 추가 발급 중단·임시 비밀번호 폐기·요청 ID와 로그인 아이디만 남겨 결과 안내·확인 전 재발급 차단. ④ 기본정보 수정을 단일 트랜잭션 RPC `secondcareer_update_counselor_profile_v1`(`proposals/c02-counselor-profile-update.sql`·복구·점검 SQL; 이 이력 작성 이후 2026-12-15 사용자·검수 쪽이 `20261215085409`로 적용·롤백 검증)로 연결하고 부분 저장을 제거(RPC 미설치 시 수정은 닫힘). 로컬 시험(합성 데이터·모의 API·모의 DB, Postgres·Edge·실제 .xlsx 아님): `counselor-details-server` 13, `counselor-excel-browser` 17 추가·갱신, 관련 서버 5개 파일 45·브라우저 `counselor-excel`·`counselor-registration`·`counselor-ux` 49·`admin-companies` 15, 합계 100 통과(전체 회귀는 수행하지 않음), `vite build`(Worker 별도 청크 53 kB)·빌드 산출 Worker의 실제 Chromium 동작 확인. **미검증(작성 시점):** C-02 SQL의 실제 동시성·잠금·권한 시험(적용·롤백 검증과 Edge v16 배포·6/6 일치는 이후 사용자 전달), 실제 Auth 통합 검증, 실제 Excel·LibreOffice가 만든 .xlsx, 실제 브라우저 메모리 사용량, Worker 비지원 환경. 사전 존재 `npm audit --omit=dev` high 2건(6-A `pptxgenjs`→`image-size`)과 개인정보 보존·삭제 기간은 STEP 7로 유지 |
| 2026-12-16 | 6-C5 C-03 적용·배포 상태 기록(사용자 전달) | C-03 DB 적용·검증 완료 `20261215094208`, 계정 관리 Edge v23·상담사 관리 Edge v21 배포, Secret Base64 설정 오류 해결. 저장소 검증 SQL은 `service_role`의 `SELECT 1` 권한 기대값 수정 필요. 프런트·실제 Auth 사용자 통합 검증은 미완료이며 6-D/E에 통합한다. |
| 2026-12-15 | 6-C5 임시 비밀번호 설정 진단(미커밋) | 배포 환경에서 `temporaryPasswordAvailable=false`의 원인을 가리기 위해 기존 관리자 API에 `GET ?view=temp-password-diagnostics`(같은 조직 관리자만, 다른 파라미터 불가)를 추가했다. 단계별 `{ok}`/`{ok:false,code}`만 반환: 활성 키 버전(없음·형식), 키(없음·Base64 아님·32바이트 아님), Web Crypto 가져오기, 표 2개(PostgREST 오류 코드: 예 PGRST205), 필수 RPC 4개(검증용 null 인자로 22023 확인 → 없음 PGRST202, 실행 권한 없음 42501, 전송 오류). 앞 단계 실패 시 의존 단계는 `SKIPPED`. 키 원문·해시·길이·비밀번호는 응답·로그에 없고 오류 코드는 형식 검사 후에만 복사한다. 발급·재발급·조회의 기존 차단 조건과 목록 동작은 변경 없음. 로컬 모의 시험 78건(임시 비밀번호·상담사 직접 영향) 통과. **미검증**: 실제 Edge 배포·Secret·DB에서의 동작(배포 후 관리자 토큰으로 호출해야 확인됨), Deno 타입 검사. |
| 2026-12-15 | 6-C5 보완 4건(미커밋, D6-06 확정 정책 유지) | ① C-03 검증 SQL: 합성 nonce를 실제 CHECK(16자 base64)에 맞게 수정, 권한을 역할·권한·열별로 하나씩 확인(적용 직후 자체 점검 포함), 지연된 폐기 사례 추가. ② 조회 응답 직전 Auth 재확인(같은 임시 비밀번호·발급·다이제스트): 조회 중 변경·재발급이 일어나고 DB 폐기가 실패해도 이전 비밀번호 미반환, 정정 이력 기록. ③ 폐기 RPC를 발급 식별자·변경 시각으로 제한(`(p_org,p_counselor,p_reason,p_issue,p_at)`): 지연된 변경 완료·정리가 이후 재발급된 암호문을 지우지 않음, 변경 경로는 Auth 갱신 전 발급 식별자를 전송. ④ 발급·재발급 전 C-03 함수 4개 검사(없음·실행 권한 없음·오류·전송 실패 모두 차단, 아무것도 만들지 않음). 로컬 시험(합성 데이터·모의 Auth·DB): `counselor-temp-password-server` 15→18건(최종 확인·지연 폐기·키/함수 설정 누락 신규; 최종 확인 코드를 끈 변조 시험에서 신규 시험이 실패함을 확인), 직접 영향 12개 파일 합계 140건 통과(전체 회귀 미수행), `vite build` 통과, legacy SHA 불변. **미검증:** c03 SQL 실행(위 SQL 변경 포함)·동시성·잠금·권한, Deno 타입 검사, Edge 배포, 실제 Auth 통합. 아래 행의 137건·폐기 RPC 시그니처는 이 보완 이전 기준 |
| 2026-12-15 | 6-C5 D6-06 임시 비밀번호 조회(미커밋) | 사용자 확정 정책 변경(이전 '발급 응답 1회 표시·재조회 금지' → 상담사가 직접 변경하기 전까지 같은 조직 관리자만 조회 버튼으로 재조회). ① DB(작성만, **미적용**): `proposals/c03-counselor-temp-password.sql`·복구·`checks/c03-counselor-temp-password-verify.sql`(암호문 표·조회 이력 표·RPC 4개·삭제 시 폐기 트리거, RLS·최소 권한). ② `_shared/temp-password-vault.ts`: Web Crypto AES-256-GCM, 발급별 무작위 nonce, 조직·상담사·발급 식별자·키 버전 AAD 결합, 서버 Secret 키(키·키 버전 미설정이면 발급·재발급·조회 모두 닫힘, 실제 키 미생성·미커밋). ③ Edge: POST·PUT 응답에서 비밀번호 제거(`passwordState`), PATCH `action:'temp-password'` 조회(최신 Auth 상태·같은 발급·복호화·다이제스트 일치·조회 기록 성공 뒤에만 반환), 목록 `passwordState`·`temporaryPasswordAvailable`, `secondcareer-account` 상담사 비밀번호 변경 성공 뒤 폐기(실패해도 조회는 Auth 상태로 차단). ④ 화면: 목록 열·발급·일괄 결과의 상태와 조회·복사·숨기기, 한 번에 한 명, 재조회·상태 변경·화면 이동·로그아웃에서 제거, 늦은 응답 폐기. 로컬 시험(합성 데이터·모의 Auth·DB; Postgres·Deno·실제 Auth 아님): `counselor-temp-password-server` 15·`counselor-temp-password-browser` 5 신규, 기존 발급·재발급·목록 시험 갱신(응답에서 비밀번호 제거 반영), 직접 영향 서버 9개·브라우저 6개 파일(발급·재발급·목록·수명주기·개인정보·엑셀·조회 화면·참여자 등록·고객사) 합계 137건 통과(전체 회귀는 수행하지 않음), `vite build` 통과. **미검증:** c03 SQL 실행·문법·동시성·트리거·권한, 키 Secret 설정, Edge 배포(Deno 타입 검사 포함), 실제 Auth 통합, 다른 브라우저의 클립보드. 배포 순서: Secret → c03 적용·검증 → Edge → 프런트 |
| 2026-12-15 | 6-C1·6-C2-1 상담사 일괄등록 정책·DB SQL | 사용자 확정 정책(.xlsx 열 매핑, 개인정보 등록+발급 동시 처리, 로그인 ID 자동 생성·관리자 수정, 최대 100명·1 MB, 부분 성공, 결과 불명확 시 중단) 문서 반영. `c01-counselor-details.sql`·rollback·preflight·verify 작성. **당시 DB 적용·SQL 실행·코드 구현 없음**(이후 6-C2-2 적용은 위 행) |

### A-01~A-05 DB 적용 이력 (사용자 전달, 테스트용 Supabase)

| 번호 | 마이그레이션 | 확인 내용 |
|---|---|---|
| A-01 | `20261202055655 / a01_client_projects` | 프로젝트 스키마·권한 구조 확인 |
| A-02 | `20261202055724 / a02_participant_classification` | 분류 RPC 구조·권한 확인(업무 호출 검증은 STEP 3-D에서 수행) |
| A-03 | `20261202060356 / a03_public_intake_project_links` | 공용·고객사·프로젝트 분류, NULL 만료, 중복 제출, 접근 차단을 합성 데이터로 검증 후 롤백 |
| A-04 | `20261202064624 / a04_company_first_project`(기준 `cd60924`) | 동시 등록, 프로젝트 저장 실패 시 고객사 롤백, 중복 고객사 차단, 조직 불일치·상담사·일반 사용자 RPC 실행 차단 검증 후 롤백 |
| A-05 | `20261202081435 / a05_counselor_access_lifecycle`(기준 `f119f0e`) | 신규 컬럼 3·restrictive RLS 8 추가(기존 RLS 15 유지)·기존 RPC 가드 3 반영. 합성 세션으로 활성·비활성·재활성화·논리 삭제, 만료·이전 세션 차단, RLS, 배정 제한, 감사 이력, 멱등성·충돌, 역할·조직 경계 검증 후 롤백, 기존 데이터 건수 유지 |

A-05 중 실제 로그인·세션 차단은 STEP 3-D(2026-12-14)에서 확인됐다. 잠금 경합·백업 복원은 미검증이다. 활성화 조건: 구형 `secondcareer-read`·`save-draft` v7은 410 종료 함수로 대체됐으며, 상담사 상태 관리 플래그(`SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED`)의 현재 값은 미확인이다. STEP 1·2 전달 기록(2026-12): 마이그레이션 이력 23개·public 테이블 21개·RLS 21개·주요 RPC 6개 본문 일치·주요 12개 테이블 일반 사용자 직접 접근 권한 확인(읽기 전용), 당시 Supabase 개발 브랜치 0개.

## 5. STEP 7 필수 검증·보완 및 미검증 항목

STEP 3·4는 조건부로 종료됐고 아래 항목은 삭제하지 않고 **STEP 7 필수 검증이자 운영 반영 조건**으로 관리한다. 실데이터·실계정 베타 전 보안·회귀 검증과 사용자 승인이 필요하다(REQ-N-004).

### 5.1 조건부 종료 항목

| 항목 | 관련 ID | 현재 상태 |
|---|---|---|
| 타 조직 접근 경계 | REQ-N-002, C-008, M-005·006 | BLOCKED: 테스트 DB에 조직·관리자 보유 조직 각 1개. 두 번째 승인 조직·계정 필요 |
| 담당자 권한 회수 후 공식 화면 새로고침·데이터 초기화 | REQ-M-001·002·005·006 | 서버 차단은 PASS. `refresh()` 즉시 로그인 렌더링 보완(2026-12-02)은 반영됐으나 공식 화면 실제 확인은 브라우저 접근 제약으로 미검증 |
| 개인 결과물 세부 출력 | REQ-C-006, A-005, N-001 | 실제 API HTML 3종 확인만. 인쇄 쪽수·실제 인쇄 장치·긴 입력 검증 필요 |
| 사후 링크 `blocked`·`expired`·`resumed`·시도 한도 429·재매칭 이월·실제 잠금 | REQ-P-007, C-007 | 미검증. 사후 링크 운영 활성화는 별도 승인이며 DB 활성화 차단 제약 유지 |
| 관리자 비교 표시·출력 형식 | REQ-C-010 | 미확정(사용자 결정 필요) |
| 보존 기간 정책 | REQ-P-007, N-003 | 사후 링크 세션·시도·이벤트·응답 보존 기간 미확정 |
| 시크릿 2종(`SECONDCAREER_POST_LINK_ENABLED`, `SECONDCAREER_POST_MATCH_PEPPER`) 복원·운영 재설정 | REQ-P-007 | 복원 상태를 확인하지 못함(미설정 시 공용 경로는 비활성) |
| `b01` service_role 권한 회수 반영 확인 기록 | REQ-P-007, C-010 | 반영·재검증 PASS는 사용자 전달 기록. 운영 전환 시 재확인 |

### 5.2 REQ-A-002 계정·등록

- **임시 비밀번호 재발급(필수 보완):** 요청 ID 이력이 Auth `app_metadata` 읽기-수정-쓰기에 의존해 원자적 잠금·유일 제약이 없고(동시 요청 사이 이력 일부 유실 가능, 최근 50개만 기억), 세션 회수 완료 판정이 Edge 기록 시각(`password_reissued_at`)과 `counselor_sessions_revoked_at` 비교라 서버 시계 차이에 민감하며, 재발급 감사(누가·언제)가 별도 행이 아니다. 해결 방향(DB 변경이므로 승인 필요): 요청 ID 유일 제약과 잠금, 재발급·세션 회수·감사 행을 한 트랜잭션으로 처리하는 서버 전용 RPC. 개발 환경 배포 후 실제 상담사 재발급과 STEP 4의 남은 상담사 권한 검증을 진행한다. 실제 운영 전환 전 완료 필수이며 이를 이유로 STEP 4 종료 판정을 하지 않는다.
- **작성 시점에 미적용으로 기록된 SQL 제안(현재 적용 여부는 이 문서에서 미확인이며 일부는 테스트 환경에 이미 적용된 것으로 보인다, 신규 적용은 승인 필요):** `counselor-registration.sql`(최소 예약 표·idempotent 완료 RPC, 맨 앞 예외로 중단), `participant-company-counselor-registration.sql`(배정 행 공유 잠금 순서 요청→고객사→배정, 완료 후 배정 해제와 무관한 복구 보존, Auth는 기존 `secondcareer_company_private.auth_matches` helper 사용), `participant-company-link.sql`·`client-company-counselors.sql`·`client-companies.sql`·`company-manager-accounts.sql`(역할 CHECK 이름·정의 placeholder 미충족 시 DDL 전 실패), 4-B 미연결 연결 SQL. 이들의 검증은 정적·프로토콜 모의까지다. 2026-12-02 A-04·A-05와 `secondcareer-register-participant` v10 등은 별도로 적용·배포 확인됐다.
- **배정 잠금 권한(후보, 미승인):** `FOR SHARE`에는 한 열 이상의 UPDATE 권한이 필요하다(PostgreSQL 17). 후보 A `UPDATE(counselor_user_id)`는 충분하나 상담사 ID 변경도 허용하고, 후보 B `UPDATE(counselor_role)`(생성 열, 실제 생성식 미제공)은 DEFAULT UPDATE·트리거·기반 열 부작용이 미확인이다. service_role의 BYPASSRLS·트리거·전체 grants·잠금·동시 DELETE는 승인된 격리 시험 DB에서 확인한다. SQL의 `SET LOCAL timeout`은 이후 RPC 런타임 timeout을 보장하지 않는다.
- **운영 RPC 원문 대조:** 사용자 제공 완료 MD5 `eaedb5e9ca427815dd4c13a34050e358`, 복구 MD5 `a5cfe90880d927b60072682ffe66a15f`는 참고 기록이며 실행 MD5 자리표시자는 교체하지 못했다(운영 함수 원문 없음). 인자 이름·default·기존 검증·예외·ACL·FK action·트리거 대조와 두 세션 경합·Auth 변화 시험 필요. 복구 SQL의 complete 분기는 저장된 결과를 먼저 반환하고 pending만 Auth 일치 후 취소하며 최초 등록 상담사와 현재 담당 비교는 제거했다(재배정 기능 미구현). complete는 저장 기록의 성공만 확인하고 현재 Auth 존재·로그인 가능성을 보증하지 않는다.
- 상담사 등록 발급 후 중간 실패·응답 유실은 예약을 유지하며 자동 삭제·자동 재발급 없이 수동 확인한다. D6-06에 따라 임시 비밀번호는 같은 조직 관리자의 조회 버튼에서만 표시하고 화면 이동·로그아웃·상태 변경 시 프런트 메모리에서 제거한다.
- 4-B 미연결 연결의 실제 PostgreSQL 트랜잭션·동시성·RLS·Auth, 5-A·5-B 운영 배포 버전, 실제 계정·인쇄는 미확인이다.

### 5.3 DB·배포·운영 환경

- **격리 검증 환경 부재:** 이 PC에는 Postgres·Deno·Docker·Supabase CLI가 없다. 로컬 격리 실제 검증의 최소 조건은 Docker + Supabase CLI(로컬 스택, 무료)이며 A-01~A-05 SQL 이력을 로컬 DB에 재현해야 한다. 대안인 별도 Supabase 브랜치는 비용이 들고 승인이 필요하다. 동시성·잠금·RLS는 모의 테스트로 대신하지 않는다. Edge Function의 Deno 타입 검사·실행도 미수행이다.
- **기능 플래그·환경변수 현재 값 미확인:** `SECONDCAREER_REGISTRATION_ENABLED`, `SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED`, `SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED`, `SECONDCAREER_POST_DRAFT_ENABLED`, `SECONDCAREER_COMPANY_MANAGER_ENABLED`, `SECONDCAREER_PUBLIC_INTAKE_ALLOWED_ORIGINS`(운영 주소 등록). 테스트·운영 환경의 현재 값은 이 문서에서 확인하지 못했고 플래그 일시 활성화·원복 검증 기록은 없다.
- **사후 로그인 경로 제안 SQL(`post-approval.sql`·`post-draft.sql`·`post-submit.sql`)**: 미적용·미실행 제안이고 실제 RPC 적용 여부는 미확인이다. 적용 전 확인할 점: PostgreSQL 파싱·실행(`#variable_conflict use_variable` 하 이름 해석), advisory lock(`':post'`) 직렬화와 사전 행 `FOR SHARE`·상담사 사전 수정(`write_v1`)의 교착 여부, `timestamptz` jsonb·Data API 직렬화와 밀리초 절사 후 버전 왕복, 초안 저장마다 이력을 남기는 데 따른 행 증가량(자동 저장 0.7초 디바운스), R-S1(`'{}'`·키 누락·`null` 문항 거부) 등 입력 검증, 오류 코드 매핑(22023→400, 42501→403, 40001·23505→409, 55006→409 LOCKED). 적용 순서는 SQL → Edge 배포 → 플래그이며 SQL보다 먼저 함수를 배포하고 플래그를 켜면 초안 저장이 500이 된다. 운영 카탈로그 대조에서 발견된 권한 위험 R-P1(세부는 비공개 로컬 문서)은 사후 기능 운영 활성화 전 해결 필수였고, STEP 4 실제 검증의 Data API 직접 읽기 차단 확인이 일부 근거이나 해소 여부는 이 문서에서 판정하지 않는다.
- 롤백 기준: 새로 만든 함수는 `drop function`으로 제거할 수 있으나 플래그를 켠 뒤에는 사후 데이터·이력이 생기므로 백업 기준 별도 복구 계획이 필요하다. 요금제별 백업·PITR 지원 여부는 미확인이다.
- **배포 단위:** 통합 분석 4~9번은 별도 함수가 아니라 `secondcareer-admin-aggregate`가 함께 반환한다. `_shared/admin-access.ts`·`secondcareer-assessment/shared/report.ts`를 쓰는 관리자 함수와 `assessment`는 함께 배포해야 한다. 응답 부분 조회가 PostgREST JSON 경로 선택(`answers->sat->q1` 등)에 의존하므로 실제 DB에서 반환 형식이 맞는지(경로 불일치 시 4~6번 모집단 0으로 표시) 배포 후 실제 응답 계정으로 수치를 확인한다.
- `participants.company_name`·`assessments`의 유일성·상태값 집합·`organizations.name` 등 관리자 조회 열의 실제 DB 일치(2026-11-02 기준선에는 존재).
- 신규 사후 서버 환경변수가 없으면 기존 동작이 유지되며 `assessment`·`admin-directory` 변경은 추가 필드(`postLinkEnabled`, `postLinks`, `postStatus`)뿐이라 구 프런트와 호환된다.

### 5.4 보안·권한·정책 (STEP 7 본체와 결정 필요)

- STEP 7: 모든 웹 역할의 계산을 인증·업무 권한을 검증하는 서버 전용 환경으로 이전, RLS·최소 응답·안전한 계정 관리. 현재 프런트 운영 빌드에는 엔진·환산식·판정 경계·코멘트·키워드 데이터·서비스 키·소스맵이 없음을 모듈 그래프로 확인했으나 설문 구조·척도·평가 버전·publishable 키는 공용 청크에 있다. legacy·prototype은 localStorage·데모 인증을 쓰므로 운영 보안 원칙을 충족하지 못한다.
- 직접 DB·RPC·Data API 경로 전반의 접근 통제와 SECURITY DEFINER RPC 검토(REQ-N-002, C-008, M-005·006, P-008), 감사 기록 저장소·보관 정책(REQ-N-003).
- 미확정 정책(결정 필요): 소수 집단 재식별 방지 기준(고객사 집계의 5명은 검토용 임시값, 관리자 통합 분석 1명 집계도 현재 관리자에게만 제공), 자유 의견 보호, 관리자 업무 범위 세분화, 사후 완료율 분모, 감사·보존 기간(내담자 개인정보 원칙은 2026-12-16 확정, 세부 미결정), 관리자 비교 표시·출력 형식(REQ-C-010), 사후 링크 운영 활성화, 재배정(정지·퇴사 시), 상담코드와 로그인 ID 분리, 기업 단위 통합(조직·`company_name`·`client_companies`; 화면·운영 통계의 공식 고객사 ID 통일은 2026-12-16 확정, 6-D/E 적용 전).
- 고객사 담당자 계정은 로그인 ID 형식(`cm_` 내부 ID와 이메일 키 매핑)과 SQL 역할 CHECK 실제 정의 검토가 필요하며 운영 적용 전 실제 Auth·RLS 확인이 필요하다.
- 인쇄·PDF 저장은 서버가 관찰할 수 없어 출력 감사 기록이 불가능하다. 브라우저에 내려간 보고서의 실제 인쇄 여부 관찰 방식은 미검증이다.

### 5.5 회귀·테스트

- **기술 부채 — 데모 상담사용 HTML 스냅샷 17건:** `src/demo.html`의 `res-c-*` 시나리오가 저장된 레거시 HTML 기준과 불일치한다. 공식 고객사 변경 전후 비교에서는 17건의 HTML과 집계 JSON이 각각 동일했다. 데모와 기준선의 차이는 별도 검토 대상으로 두고 기준선을 갱신하지 않았다.
- **공식 고객사 배포 전 회귀 (2026-12-14):** `origin/main` `2537968` 기준 미커밋 기능 작업본. SQL 정적 검사에서 CRLF를 정규화하고 상담사 결과물 메뉴의 위치 지정 완료를 기다리도록 테스트를 보완했다. 전체 `tests/live` 461건 통과, 빌드와 `git diff --check` 통과. 운영 Edge·DB 및 실제 인쇄 장치 검증은 대기 중이다.

- 마지막 전체 회귀(`npm test`)는 2026-11-24 433건 중 428 통과·5 조건부 skip·실패 0이다. STEP 3·4 이후에는 `tests/live tests/split tests/contract` 범위만 실행했고(464 통과, 수정 후 전체 재실행 없음) 골든·스냅샷·캡처(`test:visual`)는 계산 변경이 없어 재실행하지 않았다. **STEP 7에서 전체 회귀와 골든·스냅샷·e2e를 재실행한다.**
- 모의 서버·하네스(`tests/live/server-harness.cjs`)의 Auth/DB/RPC·잠금 콜백은 SQL 실행이나 행 잠금이 아니다. 5건의 조건부 skip은 기존 조건부다.
- 같은 재렌더링 시점의 사용자 입력 유실 가능성(고객사 검색 응답 재렌더링 중 입력)은 제품 측에서 수정·검증하지 않았다.
- 인쇄 쪽수는 Chromium headless PDF 기준이다. 다른 브라우저·실제 프린터·모바일 `afterprint` 정리는 미검증이다.

### 5.6 현재 유효한 코드·문서 불일치

- 기업은 세 단위가 공존한다: `organizations`(운영 조직·권한 범위), `participants.company_name`(등록 입력 문자열, 표기가 다르면 다른 기업으로 집계, 앞뒤 공백만 제거), `client_companies`(독립 마스터, 자동 동기화·자동 생성 없음). 진단 현황·분석의 기업 목록은 `company_name`, 고객사 상세·배정은 마스터 ID 기준이다. 2026-12-16 정책으로 화면·운영 통계는 공식 고객사 ID로 통일하기로 했으며(6-D/E) 이 불일치는 적용 전까지 유효하다.
- 담당 상담사가 조직의 상담사 목록에 없는 참여자(타 조직·역할 변경 계정을 가리킴)는 "담당 확인 필요"로 따로 세며 정보는 반환하지 않는다. 이 상태의 재배정 정책은 미확정이다.
- 통합 분석과 레거시 대응 차이(보존 특이점 포함): 모집단은 사후 최종 제출·정수 진단·유효 만족도(Q1·Q2)·유효 기대 응답(4~6번)만 포함하고 제외 인원을 밝히지만 레거시는 부분 응답도 포함한다. 숫자 문자열 응답은 레거시에서 평균이 깨지고 서버는 제외한다(보존 특이점 6, 고치지 않음). 요인 순위는 1~15위 전체를 반환하며 화면은 상위 5개만 강조한다. 소속기업 미지정 참여자는 "전체"에만 포함된다.
- 관리자 개인 보고서는 상담사 보고서와 인쇄 쪽(`section.sheet`)이 같고 도구 영역만 다르다(돌아가기, 변경 이력 패널 없음, "응답 수정" 버튼 제거). 관리자 목록의 참여자 ID는 조회 키일 뿐 권한 근거가 아니다.
- 사전 진단 현황 상태 정의: 단계 `assessments` 행 없음=미시작, `draft`=작성 중, `submitted`=제출 완료이며 중복 행·그 밖의 상태값은 오류로 반환한다. 사전 완료율 분모는 관리자 조직의 등록 참여자 전체다.
- 사후 화면(`live/survey-view.js`)의 "임시저장만 가능" 개발 안내가 남아 있는 반면 최종 제출 경로가 있다는 2026-11-05 점검 기록이 있으나 현재 코드로 재확인하지 않았다. 코드 경로의 존재는 활성화·DB 적용의 증거가 아니다.
- `supabase/proposals/INTEGRATION.md`는 assessment 원본이 없던 과거 시점 기록이고, `supabase/proposals/company-manager-login-contract.md`는 과거 `cm_` 로그인 전제라 최신 이메일 로그인 계약과 충돌해 정리가 필요하다. 모두 과거 기록을 현재 상태로 취급하지 않는다.
- 2026-11 로컬 작성 시점의 고객사 담당자·고객사 배정 관련 "SQL/RLS/RPC 미적용·플래그 비활성" 표기는 2026-12-14 테스트 환경 실제 API 검증(담당자 집계 허용·권한 회수 거부)과 맞지 않는다. 테스트 환경에는 적용·활성화된 것으로 보이나 적용 이력은 이 문서에서 확인하지 못했고 운영 적용 여부도 미확인이다.
- `README`의 과거 비공개 저장소 설명은 `decisions.md`의 공개 유지 결정과 다르다. 공개 범위를 변경하거나 원격 공개 설정을 확인하지 않았다.

## 6. 다음 작업

1. STEP 5 진행 및 main 병합은 각각 승인된 범위와 `development-plan.md`를 따른다.
2. STEP 7 필수 항목(5절) 해소: 격리 환경 확보 또는 승인된 실제 환경 검증, 재발급 동시성 RPC, 타 조직·권한 회수 후 화면 검증, 사후 링크 미검증 단계, 전체 회귀 재실행.
3. 사용자 결정: 소수 집단·자유 의견·감사·보존 기간, 관리자 비교 표시·출력 형식, 사후 링크 활성화, 재배정 정책, 로고·보고서 설정 등 REQ-A-001 잔여 범위.
