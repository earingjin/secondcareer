# STEP 3-D-4~6 통합 검증 기록

## 2026-12-03 실제 상담사 업무 이력 및 UX 보완

사용자 전달 실제 테스트에서 상담사 계정 발급, 내담자 1명 배정 및 논리적 삭제를 수행했다. ChatGPT의 실제 DB 읽기 전용 검증에서 삭제 상태와 권한 회수 시각, Auth 계정·로그인 ID 및 기존 배정 보존, 감사 이력 1건, 동일 ID 재사용 거부를 확인했다. 실제 이전 세션과 신규 로그인 차단은 직접 검증하지 않았다.

UX-001은 동일 조직 삭제 상담사 ID에 별도 재사용 불가 안내를 제공한다. UX-002는 삭제 직전 같은 조직의 전체 배정 인원을 서버에서 확인하고 재배정을 안내하며, 조회 실패 시 삭제를 차단한다. 인원은 안내 시점 기준이다. 기준 `d09605569d197ea89f1c6e2c7554af71a59e5451` 위 로컬 변경의 상담사 발급·상태 관리 서버 및 모의 Chromium 29건이 통과했다(종료 0). 실제 배포와 수정 화면 검증은 대기한다.

2026-12-03 18:44 KST 전후, `earingjin/secondcareer`의 `develop/2027-01` 기준 `a4c5fd45403083003c946f3516dfd345d17d89df`에서 검증했다. 공식 Vercel 사이트는 `secondcareer.vercel.app` (main `d40d85b`), 개발용은 같은 프로젝트의 `develop/2027-01` 미리보기(`a4c5fd4`)다. 두 사이트는 가상 테스트용으로 지정된 동일 Supabase DB를 사용한다. 사용자는 이번 실행을 쓰기 없이 진행하도록 지정했고 승인된 테스트 계정이 없다고 확인했다. 레거시 SHA-256은 `62fc9dd4c0c0515e204c1697085dec655d59fbac8e495d78676f982d401ad310`으로 기준과 일치했다.

## 배포 및 DB 근거

이번 실행에서는 Supabase 관리 API의 메타데이터로 아래 21개가 모두 ACTIVE이고 버전이 일치하며, DB 마이그레이션 목록이 28개임을 확인했다. 함수 이름의 공통 접두사는 `secondcareer-`이다. JWT 열은 실제 배포의 gateway `verify_jwt` 값이다.

| 단계 | 실제 배포 버전 | gateway JWT |
|---|---|---|
| 3-D-3A | read v8, save-draft v8 | false |
| 3-D-3B | login v8, account v11, assessment v15 | false |
| 3-D-3C | admin-projects v1, admin-companies v6, admin-participant-assignment v4, admin-directory v7, admin-counselors v4 | false |
| 3-D-3C | admin-public-intake-links v3 | true |
| 3-D-3D | admin-aggregate v6, admin-progress v6, admin-report v8, admin-company-managers v7, company-manager v5, company-manager-progress v5, register-participant v10, admin-unlinked v6, admin-unlinked-link v5, public-assessment v4 | false |

사용자 전달 및 기존 문서의 확인 이력은 아래와 같다. 이번 실행은 원본 다운로드·해시 재계산이나 SQL 검증을 반복하지 않았다.

- A-01~A-05 실제 적용 완료. A-01~03은 구조·권한 및 접수 범위별 분류·NULL 만료·중복 제출·접근 차단, A-04는 고객사와 첫 프로젝트의 원자 저장·실패 롤백·중복 및 권한 경계, A-05는 합성 세션 기반 상태 전이·이전 세션 차단·RLS·배정 제한·감사 이력을 DB에서 검증했다. 이전 검증 데이터는 롤백했다. [세부 이력](implementation-status.md)
- 기존 Edge 20개, 원본 142개 ZIP 백업과 무결성 확인 완료. 배포 대상 21개 전체 배포 및 원본 일치 확인 완료. 3-D-3D 원본 86개 일치. 구형 두 함수의 실제 GET·POST 410 및 OPTIONS 204를 사용자 확인했다.
- 배포 전후 주요 12개 테이블의 건수와 내용 해시가 일치했다. public 테이블 23개 RLS 활성, 업무 RPC 21개에 대한 anon/authenticated 직접 실행 차단, 상담사 restrictive RLS 8개 유지가 확인됐다.
- 배포 전후 기존 데이터 집계는 조직 1, 프로필 4, 고객사 3, 프로젝트 0, 내담자 6, 진단 7, 진단 이력 57, 배정 이력 10, 링크 1, 접수 13, 사후 승인 1, 상담사 권한 변경 이력 0이다.

## 시나리오 및 판정

PASS는 기대 결과 충족, FAIL은 실행 결과 불일치, BLOCKED는 접근이나 승인 전제 미충족, NOT RUN은 이번 쓰기 없는 범위에서 실행하지 않은 항목이다. 관리 API 메타데이터, 실제 HTTP, 실제 사이트 브라우저, 실제 DB 업무 검증은 서로 다른 근거로 사용한다. 공식·개발 원본의 상태와 별도로 앱 접근을 확인했다.

| ID | 관련 요구사항 | 근거·사전조건·실행 방법 | 기대 결과 | 이번 실행 결과 |
|---|---|---|---|---|
| R01 | REQ-N-002 | Vercel 관리 API, 공식 main 배포 조회 | `d40d85b` READY | PASS · 일치 |
| R02 | REQ-N-002 | Vercel 관리 API, 개발 기준 SHA로 조회 | `a4c5fd4` READY | PASS · 일치 |
| R03 | REQ-N-002, REQ-C-008 | Supabase 관리 API, Edge 목록 조회 | 21개 ACTIVE 및 버전 일치 | PASS · 일치, gateway JWT도 표에 기록 |
| R04 | REQ-N-002 | Supabase 관리 API, 마이그레이션 이력 조회 | 28개 기록 | PASS · 28개 |
| R05 | REQ-N-002 | 실제 HTTP, 공식 루트 GET, 세션 없음 | 공식 페이지 응답 | PASS · 200 |
| R06 | REQ-N-002 | 실제 HTTP, 개발 미리보기 루트 GET, Vercel 인증 없음 | 개발 앱 접근 | BLOCKED · 302로 Vercel SSO 이동 |
| R07 | REQ-A-001·004, REQ-N-002 | 실제 HTTP, 공식 Origin으로 관리 GET 사전 요청 | 본문 없는 204, GET 및 authorization·apikey 허용 | PASS · 204, CORS 헤더 및 no-store 확인 |
| R08 | REQ-A-001·004, REQ-N-002 | 실제 HTTP, 개발 미리보기 Origin으로 같은 사전 요청 | 본문 없는 204, 같은 CORS 정책 | PASS · 204, CORS 헤더 및 no-store 확인 |
| R09 | REQ-A-001·004, REQ-N-002 | 실제 HTTP, 관리 GET에 인증 없음 | 401 | PASS · 401 |
| R10 | REQ-A-001·004, REQ-N-002 | 실제 HTTP, 관리 GET에 무효 인증값 | 401 | PASS · 401 |
| B01 | REQ-N-002 | 두 사이트에서 승인된 관리자 계정으로 로그인 후 계정 조회 | 관리자 세션과 권한 확인 | BLOCKED · 승인된 계정 없음 |
| B02 | REQ-A-001·004 | 관리자 세션으로 내담자·고객사·진행 현황 조회 | 조직 범위와 기존 목록·진행 수치 일치 | BLOCKED · 관리자 세션 없음 |
| B03 | REQ-A-005, REQ-C-006, REQ-N-001 | 승인된 계정과 기존 허용 데이터로 개인 보고서 3종 조회·인쇄 미리보기 | 정상 열람 및 형식 보존 | BLOCKED · 승인된 계정 없음 |
| B04 | REQ-A-006, REQ-N-002 | 두 사이트에서 기존 통계 분석 조회 | 관리자 범위의 기존 집계 표시 | BLOCKED · 관리자 세션 없음 |
| B05 | REQ-A-001·004 | 관리자 세션으로 공용 링크 상태·URL 복사와 관리 GET 확인 | 기존 공용 링크 및 신규 조회 정상, 복사 시 접수 생성 없음 | BLOCKED · 관리자 세션 없음 |
| B06 | REQ-C-008, REQ-P-008, REQ-N-002 | 승인된 일반·비허용 역할 세션, 직접 관리자·보고서 요청 | 역할·조직 경계를 넘어서는 요청 거부 | BLOCKED · 승인된 역할별 계정 없음 |
| B07 | REQ-A-002, REQ-N-002 | 관리자 `admin-counselors` GET 및 승인된 설정 조회 도구 | 두 설정의 실제 존재와 값, 두 availability 필드 대조 | BLOCKED · 관리자 세션 없음, 로컬 Supabase CLI 없음 |
| N01 | REQ-A-002, REQ-N-002 | 별도 승인 후 두 설정을 일시 활성화, GET 비교, 종료 시 원상 복원 | 켜진 상태와 원래 상태 각각 확인 | NOT RUN · 쓰기 제외 |
| N02 | REQ-A-001 | 합성 고객사와 첫 프로젝트 동시 등록, 추가 프로젝트 등록, 기간·PM 수정, 활성 상태 및 비활성 고객사 제한 조회 | 원자 저장, 독립 변경, 실제 목록 반영 | NOT RUN · 쓰기 제외 |
| N03 | REQ-A-001·004, REQ-P-001~006·008, REQ-N-001·002 | 공용·고객사·프로젝트별 사전 링크로 무기한·종료일·복사·열기, 동의·응답·임시저장·이어쓰기·제출 검증. 중복·만료·비활성·무효 토큰, 비활성 사후 링크도 확인 | 링크별 자동 분류와 상담사 미배정, 합성 결과 기존 산식 일치, 중복 변경·사후 활성화·실제 사후 접수 거부 | NOT RUN · 접수·링크 쓰기 제외 |
| N04 | REQ-A-002, REQ-C-001·005·006·008·009·010 | 상담사 발급·최초 암호 변경, 분류·배정 독립 실행, 담당 응답 수정 후 보고서·이력 조회, 미배정·통합 보고서·사후 비교 직접 요청 | 담당 범위 내 저장·재계산, 금지 조회 차단 | NOT RUN · 신규 계정·진단 쓰기 제외 |
| N05 | REQ-A-002, REQ-C-001·008, REQ-N-002 | 합성 상담사 로그인·비활성화·재활성화·논리적 삭제 후 실제 기존·신규 세션, 배정 및 UI, 직접 DB·RPC·구형 Edge 확인 | 이전 세션·비활성 로그인·배정 차단, 새 세션만 허용, 삭제 복구 금지, 배정·진단·감사 이력 유지 및 화면 정리 | NOT RUN · 계정 상태 변경 제외. 작성 이전의 구형 HTTP·DB ACL 근거는 위 전달 이력 참조 |
| N06 | REQ-A-002, REQ-N-002 | 접수·계정 등 실행별 합성 ID 추적 후 링크·계정 중지 및 설정 복원 | 감사·논리 삭제 기록 보존 | NOT RUN · 생성·변경 건이 없어 정리·복원 대상 없음 |
| N07 | REQ-N-002 | 검증 종료 후 기존 12개 테이블의 검증 전후 건수·내용 해시 대조 | 기존 데이터 일치 | NOT RUN · 이번 DB 업무 쓰기 없음. 이전 배포 전후 일치는 사용자 전달 근거 |

실제 환경 시나리오 24건은 PASS 9, FAIL 0, BLOCKED 8, NOT RUN 7이다. PASS 9건 중 관리 API 메타데이터 4건, 실제 HTTP 5건이다. 실제 앱 브라우저와 DB 업무·세션 검증 직접 실행은 0건이다. 첫 HTTP 도구 호출은 Windows PowerShell에 지원되지 않는 옵션으로 전송 전에 실패했고 Node HTTP로 재실행했다.

## 로컬 회귀와 남은 조건

- 선별 실행 1은 `admin-companies-server`, `admin-directory`, `admin-intake-link-management`, `admin-public-intake-links`, `counselor-registration-server`, `counselor-lifecycle-server`, `public-intake`, `retired-workflows` 97건 통과(종료 0). 모의 서버·모의 HTTP Chromium과 SQL 정적 검사를 포함한다.
- 선별 실행 2는 `reports`, `admin-aggregate`, `public-survey-browser` 55건 통과(종료 0). 모의 보고서 편집·열람·출력, 통합 통계 및 공개 설문의 임시저장·이어쓰기·제출·재시도 회귀를 확인했다. 두 선별 실행 합계 152건 통과다.
- `SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED`는 현재 상태 미확인이다. `SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED`는 사용자 확인 기준 배포 당시 미존재였고 현재 상태는 미확인이다. 두 플래그 모두 변경·복원 0건이다.
- 합성 데이터·계정 생성 0건, 추적할 ID 0개, 정리 0건. 기존 데이터 변경 요청이나 SQL 실행을 하지 않았다. 실제 공개 링크는 열지 않았다. 기존 데이터 해시를 이번에 직접 재검증하지 않았다.
- 사용자 전달 결함은 공식 화면에서 고객사 담당자의 권한을 회수한 뒤 새로고침 시 로딩 상태가 남아 로그인으로 돌아가지 않는 것이다. `refresh()` 도중 `reset()`이 epoch를 올리면 기존 finally 정리가 실행되지 않는다. 개발 브랜치에 즉시 로그인 렌더링 보완이 반영되어 있다. 이번 실제 재현·수정 확인은 계정·쓰기 조건으로 대기한다.
- STEP 3 종료는 보류다. 승인된 계정과 접근 경로로 실제 호환·업무·권한 회수 및 설정 원상복원·데이터 보존을 확인하고, 공식 화면 결함의 최종 반영 전 검증을 마쳐야 한다. STEP 4는 STEP 3 수용 결과와 별도 단계 승인 후 진행한다. 기존 사후 로그인 경로, 무로그인 사후 본인 확인·연결, 관리자 표시·출력 등 미확정 사항은 요구사항과 결정 이력을 따른다.
