# 로그인 없는 사전진단 서버 접수

사전진단 전용 접수 API·테이블이다(STEP 4에서 변경 없음). 사후진단 링크는 [post-identity-link.md](post-identity-link.md), 링크·프로젝트 DB 구조는 [database-design.md](database-design.md)를 따른다.

## 현재 상태 (2026-12-14 기준)

- 서버: `secondcareer-public-assessment` v4 ACTIVE, gateway `verify_jwt=false`(관리 API로 확인). 원본 일치는 사용자 전달 이력이다.
- DB: A-03(`20261202060356`)이 사용자 전달 기준 테스트용 Supabase에 적용됐다. 공용·고객사별·프로젝트별 자동 분류, 신규 NULL 만료, 중복 제출 방지, 접근 차단을 실제 DB에서 확인한 뒤 검증 트랜잭션을 롤백했다.
- 로컬 모의 검증: 저장·조회 응답, 재시도, 토큰 검증, 기존 계산 경로. 실제 DB 잠금·롤백·RLS를 대체하지 않는다.
- **미검증:** 배포된 v4를 통한 세 유형의 실제 접수·분류, 임시저장·이어쓰기·제출·멱등성·만료·토큰 제한, 실제 Edge 경유 전체 브라우저 통합, 백업 복원, quota 소진 대응. 실제 고객 투입 전 장기 토큰 회수·재발급, 다른 기기·브라우저 종료 후 복구 인증, 개인정보 보존 정책, 운영·검증 환경 분리가 필요하다(STEP 7).

## API 계약

배포 후 URL: `https://<project-ref>.supabase.co/functions/v1/secondcareer-public-assessment`. 모든 업무는 POST JSON, Cache-Control no-store. GET·목록·리포트·관리자·상담사 작업은 없다. `SECONDCAREER_PUBLIC_INTAKE_ENABLED=true`가 아니면 503이다. `supabase/config.toml`에서 이 함수만 `verify_jwt=false`다.

공통 필드: `action`, `linkId`, `intakeId`, `accessToken`(ID는 UUID v4). 설문 URL에는 공개 `linkId`만 넣고 응답별 토큰은 넣지 않는다. 브라우저는 start 전에 `crypto.randomUUID()`와 `crypto.getRandomValues(new Uint8Array(32))`로 접수 ID와 32바이트 토큰(패딩 없는 base64url 43자)을 만들어 동일 기기 저장소(기존 sessionStorage)에 먼저 보관한 뒤 start를 요청하고, 응답을 잃어도 동일 값으로 재시도한다. 서버는 토큰 SHA-256만 DB로 전달하며 원문 토큰·개인정보를 로그에 쓰지 않는다.

| action | 추가 요청 필드 | 응답 |
|---|---|---|
| start | requestId(UUID v4) | intakeId, status, version, expiresAt |
| read | 없음 | 공통 상태 + draft일 때만 answers |
| draft | requestId, version, answers | 공통 상태 |
| submit | requestId, version, answers | 공통 상태 + submittedAt |
| status | 없음 | 공통 상태 + 제출 시 submittedAt |

answers는 기존 `reg`, `goal`, `expect`, `done`, `pre` 계약이다. 서버의 기존 sanitize·missing을 재사용하며 신규 submit에서만 A2를 제외한다(기존 로그인 경로의 A2 필수 검증은 보존). 문항·선택지·평가 버전·엔진은 기존 서버 모듈을 그대로 쓴다. 전달된 결과·점수·상담사·조직은 저장하지 않고 서버가 계산하며, 응답에 점수·판정·리포트·내부 참여자 ID를 넣지 않는다.

version은 0부터 시작하며 성공한 draft/submit마다 증가한다. 저장 충돌은 409 CONFLICT, 제출 후 새 쓰기는 409 LOCKED다. 성공했던 동일 requestId·동일 canonical 요청의 재시도는 현재 상태만 반환한다. 같은 requestId의 다른 내용은 409 REQUEST_REUSED다. 네트워크 오류 시 새 접수를 만들지 말고 status 또는 기존 requestId로 확인한다. 결과 랜덤 선택은 최초 성공한 DB 쓰기의 값만 남는다.

## 접수·분류·토큰 정책 (A-03 적용 후)

- 신규 개별 접수의 `expiresAt`은 NULL이다. 링크의 유효·활성 여부는 매 요청에서 확인하고 접수 ID·링크 ID·토큰 해시를 모두 대조하므로 다른 링크·응답의 접근은 거부된다. A-03 이전 접수의 유한 만료는 보존하며 과거 만료 접근을 복구하지 않는다(이전의 "생성 후 7일 만료"는 A-03 이전 정책). 링크 비활성·만료도 접근을 차단한다.
- 공용 링크는 분류 없이, 고객사·프로젝트 지정 링크는 서버가 조회한 연결 대상을 저장한다. 지정 대상이 비활성이면 신규 시작·제출을 차단하고, 링크가 유효하면 기존 작성본 조회·임시저장·성공 제출 재시도는 허용한다. 사업 종료·링크 비활성화·만료 시 작성 중 응답의 최종 방침은 미확정이다.
- 제출 뒤에는 원문을 다시 제공하지 않고 상태만 확인한다. 만료·분실 시 이름/전화로 복구·병합하지 않고 운영 확인 후 별도 신규 접수를 받는다(기존 데이터 보존). 자동 동일인 판정은 없다. 미배정 참여자(Auth·상담사 NULL)는 조직 관리자 전체 조회 대상에 포함되도록 저장한다.
- 제한: 본문은 스트리밍으로 64KiB 이하 확인. 링크당 분당 600회(전체), 시간당 30회(start, 재시도 포함) DB quota는 초기 기술 제한이며 운영 용량 확인 후 조정한다. 프록시 IP·클라이언트 조직·CORS는 권한 근거가 아니다. quota 소진 공격으로 정상 접수가 지연될 수 있어 모니터링과 게이트웨이 제한·CAPTCHA 필요성을 검토하고, 만료 quota·세션 정리 일정은 보관 정책 확정 후 승인한다.

## DB·적용 전 확인

`supabase/migrations/20261123000000_public_assessment_intake.sql`은 participants의 `auth_user_id`·`counselor_user_id`·`company_id`만 nullable로 하고 기존 행·제약·RLS는 건드리지 않는다. 신규 `public_intake_links`(조직 연결), `public_intakes`(토큰 해시·임시 응답·버전), `public_intake_requests`(멱등 키), `public_intake_limits`(공유 quota)에 RLS를 켜고 anon/authenticated/PUBLIC 권한을 회수한다. 서비스 역할 읽기·쓰기와 단일 SECURITY INVOKER RPC만 쓰며 서비스 키는 Edge 비밀 환경변수로만 쓴다.

RPC는 링크 조직을 확정하고 접수 행을 잠가 버전·멱등성·제출 상태를 검사한다. 최종 제출에서 participants와 assessments(pre, submitted, 원문 answers·result)를 함께 생성하며, DB 오류는 참여자·진단·멱등 키 변경을 롤백하고 quota만 보존한다. 서버는 오류를 저장 성공으로 반환하지 않는다.

새 환경 적용 전 `supabase/checks/public-intake-preflight.sql`로 NULL을 막는 CHECK·복합 FK·UNIQUE·트리거, assessments 기본 ID/필수 열·schema_version 계약, 기존 RPC 전제, 기존 RLS·Data API 권한, NULL Auth/상담사 행의 외부 비노출을 확인한다. 불일치 시 적용하지 않고 호환 수정을 선행한다. 과거 SQL·코드만으로 운영 적용 상태를 판단하지 않는다. 링크는 기본 비활성이며 승인된 서버 경로에서 조직 FK와 만료 방식(NULL 또는 날짜)을 정해 발급·검증 후 활성화한다. 브라우저에는 링크 ID만 전달한다.

## 공용 링크 만료 선택화 운영 절차

`20261124000000_public_intake_optional_link_expiry.sql`의 적용·전환 절차다. 별도 승인 후 수행하고 사전 검증은 격리 Supabase에서 같은 순서로 한다. 실제 적용 여부는 마이그레이션 이력으로 확인한다.

1. **읽기 전용 확인:** 프로젝트·마이그레이션 이력, 두 `expires_at` 열 자료형·NOT NULL, `secondcareer_public_intake_v1` 본문·소유자·권한·`SECURITY INVOKER`·`search_path`, 기존 RLS, 전환 후보의 조직·링크 ID·`enabled`·기존 만료 시각 기록. 기준과 다르면 중단.
2. **스키마·RPC:** 위 마이그레이션만 적용하고 함수 본문(줄바꿈 정규화) 지문·열 제약 일치 확인. 링크 열만 NULL 허용, 기존 행 보존. 실패 시 롤백.
3. **관리자 조회 함수:** `secondcareer-admin-public-intake-links`만 배포(JWT gateway·조직 범위·origin·접수 플래그 유지)하고 날짜가 ISO 문자열로 오는지 확인. NULL 행 이후에는 직전 함수로 복귀 불가(호환 함수 필요).
4. **프런트엔드:** 날짜·NULL을 모두 처리하는 빌드를 스테이징에서 검증(조회·복사·새 탭·주소 저장 후 갱신·로그아웃)하고 반영. NULL 행 이후에는 호환 빌드를 유지하거나 링크 행 복구를 먼저 완료.
5. **기존 링크 전환:** 한 트랜잭션에서 조직·링크 ID·기록한 만료 시각 일치, 활성, 미만료를 확인하고 `expires_at`만 NULL로 변경. 영향 행 정확히 1건·ID·조직·활성 보존 시 커밋, 아니면 롤백. 커밋 후 복구는 별도 승인으로 해당 행의 원래 만료 시각만 복원한다.
6. **전환 후:** 관리 화면의 "날짜 없이 접수 가능" 표시·URL 동일 확인. 실제 접수 시작은 임시 행을 만들므로 별도 승인 시에만, 개별 접수 만료 불변은 격리 DB에서 확인.

DB 복구: 모든 NULL 링크를 승인된 방식으로 처리한 뒤 한 트랜잭션에서 원본 마이그레이션 함수 정의를 `CREATE OR REPLACE FUNCTION`으로 복원하고 링크 `expires_at`의 NOT NULL을 재설정한다. RPC 소유자·ACL·RLS와 개별 접수 날짜는 보존한다. 공용 링크에 더 이른 만료일을 복원하면 그 시각부터 접근이 차단되며 이미 발급된 개별 만료일은 유지된다.

## 링크 관리 API (STEP 3-C)

`secondcareer-admin-public-intake-links`(gateway `verify_jwt=true`): `GET`(무인자=공용 사전 링크 호환 응답, `?view=management`=이름·진단 유형·연결 대상·수정 시각·활성 후보 포함, 두 응답 모두 사후 접수 준비 여부 `postIntakeReady` 불리언 포함), `POST`(클라이언트가 한 번 생성한 링크 ID의 INSERT 전용, 항상 비활성), `PATCH`(이름·활성 여부·만료 시각, 기대 수정 시각 필수). 조직·유형·고객사·프로젝트·ID 변경과 삭제는 허용하지 않는다. 사전 링크 URL은 `entry=pre&linkId` 계약을 유지한다. 사후 링크도 비활성으로 생성하고 링크별로 활성·비활성화한다. 서버 사후 접수 준비 상태(`postIntakeReady`)가 확인되지 않으면 신규 활성화는 `POST_NOT_CONFIGURED`(503)로 막고, DB 제약 `public_intake_links_post_disabled`는 `b02-post-link-activation.sql` 적용 전까지 남아 활성화를 막는다. 연결 대상 확인과 저장 사이의 경합은 접수 RPC의 시작·제출 시 활성 대상 재확인으로 보완한다.

## 운영 반영·실제 검증 절차

관리자 링크 함수·프런트 반영과 실제 환경 확인에 공통이다(승인 범위·합성 데이터 원칙, 토큰·JWT·비밀번호·개인정보 기록 금지).

1. **대상 확인:** Supabase·Vercel 대상 확인, 현재 Vercel 운영 배포의 ID·커밋·도메인(복구 가능) 기록. 승인된 운영자가 `SECONDCAREER_PUBLIC_INTAKE_ALLOWED_ORIGINS`의 `https://secondcareer.vercel.app` 포함, `SECONDCAREER_PUBLIC_INTAKE_ENABLED`, 링크 행의 조직·활성·만료, `organizations.assessment_url`을 확인한다. 사용자 보고와 실제 확인을 구분해 기록한다.
2. **함수 배포·확인:** 대상 함수만 `supabase functions deploy <함수> --project-ref <ref>`로 배포하고 `verify_jwt`를 확인한다(현재 `admin-public-intake-links`만 `true`, 나머지 Edge는 `false`이며 서버 권한 검사로 보호). OPTIONS 204, 관리자 JWT는 본인 조직 결과만, 비로그인·잘못된 JWT 401, 타 역할·비밀번호 변경 필요 계정 403, 임의 조직 파라미터 400. gateway와 세션 만료의 구분은 같은 세션의 `secondcareer-account` GET과 대조하고 호출 로그 도달 여부로 확인한다.
3. **링크 확인:** 응답 `baseUrl`·`intakeEnabled`·`serverTime`·링크별 `enabled`·만료와 복사 URL의 origin·`entry=pre`·`linkId`를 대조한다. 실제 설문 열기는 임시 접수 행을 만들 수 있어 URL 복사까지만 한다.
4. **프런트 반영·복구:** Vercel 빌드 `npm run build`·출력 `dist`·운영 브랜치를 확인하고 후보에서 관리자 로그인·대시보드·진단 결과 관리·링크·고객사 탭·보고서 진입을 확인한 뒤 승인 후 배포하고 실제 도메인 커밋을 확인한다. 장애 시 Vercel Instant Rollback으로 기록한 정상 배포를 선택하고 관리자 로그인·고객사 운영·기존 계정 진단 진입을 확인한다. NULL 만료 호환 확인 전에는 이전 프런트로 롤백하지 않고, 상담사 권한 회수 후에는 구형 권한 검사 코드로 되돌리지 않는다.
5. **전역 설정(통합 검증 시):** `SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED`·`SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED`의 존재·값(미존재와 false 구분)을 `admin-counselors` GET의 `registrationAvailable`·`lifecycleAvailable`과 함께 확인한다. 공식 사이트에도 영향을 주므로 승인 후 테스트 동안만 `true`로 바꾸고 종료 시 원복·재확인한다. 사전 접수·사후진단·고객사 담당자 설정은 유지한다.
6. **합성 데이터·중단:** 승인된 `STEP3D_TEST` 합성 데이터만 쓰고(권장: 고객사 1, 프로젝트 2, 사전 링크 3, 비활성 사후 링크 1, 내담자 최대 3, 상담사 1) 생성 ID·관계를 추적한다. 중대한 인증 오류·역할 범위 이탈·데이터 불일치·개인정보 노출 가능성·공식 사이트 영향 시 중단하고 종료 시 테스트 링크·계정 중지와 설정 원복을 확인한다. 회수된 접근·감사 이력은 보존하며 물리 삭제는 별도 승인한다.

## 검증 및 실행

- 로컬 프로토콜 모의(실제 DB 검증 아님): `npx.cmd playwright test tests/live/public-intake.spec.mjs --global-timeout=60000`. 영향 회귀: registration-server, company-link-server, admin-progress-server, `npm.cmd run test:golden -- --global-timeout=120000`, `npm.cmd run build`.
- 실제 DB 실행기: `node tests/tools/public-intake-db.mjs`. INTAKE_TEST_URL(localhost HTTP+포트만), INTAKE_TEST_SERVICE_KEY, INTAKE_TEST_ANON_KEY, INTAKE_TEST_ORG(참여자 없는 테스트 조직) 필요, 운영 URL은 거부한다. 격리 DB에 사전 검증·마이그레이션 적용 후 실행해 start/draft/resume, 동시 제출, 멱등 재확인, NULL 배정, 실패 롤백, 위조·만료·링크 경계, anon ACL을 검사한다. 운영 스키마·역할별 RLS 검증을 대체하지 않는다.
- Supabase CLI·Deno·Docker·psql과 격리 DB가 없으면 SQL 실행·Deno 타입/런타임·DB 통합은 미실행이며 통과로 판정하지 않는다. localhost 전용 안전장치를 유지하고 원격 환경에 연결하지 않는다.

