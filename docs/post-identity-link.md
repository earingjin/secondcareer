# 로그인 없는 사후진단 — 식별정보 일치 매칭

STEP 4 구현·테스트 환경 검증의 기준 문서다. DB 객체는 [database-design.md](database-design.md) B-01, 구현·검증 상태는 [implementation-status.md](implementation-status.md), STEP 7 필수 검증은 [development-plan.md](development-plan.md)를 따른다.

## 현재 상태 (2026-12-14 기준)

아래는 모두 사용자·ChatGPT 전달 결과와 검증 스크립트 출력에 근거하며, 이 문서 작업이 DB·배포 환경을 재조회하지 않았다.

- **적용·배포(테스트 환경, 합성 데이터):** `b01-post-identity-link.sql`이 적용됐고 읽기 전용 대조에서 함수 4종 본문 MD5, 제한 정책 2종, 테이블 4종 RLS, 활성화 차단 제약 유지, 활성 사후 링크 0건이 일치했다. service_role 과다 권한은 b01에 회수를 반영했고 4종 최소 권한 재검증을 통과했다. Edge 4종(`secondcareer-public-post` v1 `verify_jwt=false`, `secondcareer-admin-post-compare` v1 `true`, `secondcareer-assessment` v21 `false`, `secondcareer-admin-directory` v13 `false`)이 배포됐고 파일 50개의 Git blob SHA-1이 저장소와 일치한다.
- **실제 환경 검증(테스트 전용 사후 링크 1개를 한 번 활성화):** 매칭·임시저장·제출 통과, DB 대조로 저장 상태 일치(사후 제출 2·임시저장 1, 중복 없음). 관리자 6/6(비교 값이 제출값·계산 도우미와 일치, 개인정보 없음, 목록은 제출 상태만). 상담사 11/11(비교 요청 거부, 목록에 사후 답안·만족도·링크 관리 데이터 없음, Data API의 사후 응답·이력·링크 세션·요청·이벤트·한도 테이블 읽기 차단, 대조군 사전 응답 테이블도 403). 서비스 결함 없음(실패 5건은 검증 스크립트의 세션별 버전 처리 결함으로 수정). 상담사 `PASSWORD_CHANGE_REQUIRED`는 정책 동작이며 비밀번호 변경 후 재실행해 통과했다.
- **복원:** 활성 사후 링크 0건, 테스트 전용 제약 제거와 원래 제약 복원, 테스트 링크 만료일 NULL, 프로젝트 active, 참여자 16·사전 submitted 16 보존. 시크릿 2종 복원은 **미확인**이다.
- **운영:** 활성화 보류는 2026-12-17 해제 결정으로 풀렸다. 사후 링크 활성화는 DB 제약 제거(`b02-post-link-activation.sql`, 미적용)와 서버 준비 상태(환경변수) 확인 뒤 링크별로 관리자 화면에서 수행한다. STEP 4는 2026-12-15 사용자 승인으로 조건부 종료됐으며 아래 미검증 항목은 STEP 7 필수 검증이다.

## 정책 (확정, `decisions.md` 2026-12-14)

- 문자·이메일 인증, 인증번호, 외부 발송 서비스를 도입하지 않고 신규 개인정보도 수집하지 않는다.
- 사후설문에 입력한 **이름·휴대전화번호·생년월일**을 서버에서 사전진단 최종 제출 기록(`assessments.phase='pre'`, `status='submitted'`)의 `answers.reg.name/phone/birthDate`와 비교한다(기존 사전설문이 필수 수집, `pre-validation.ts` A3·A5·PH). 이메일은 쓰지 않는다.
- 정규화 후 **정확히 1건**일 때만 기존 `participant_id`에 연결한다. 없음·복수 후보·연락처 변경은 연결하지 않으며 응답은 형식 오류까지 모두 같은 `MATCH_FAILED`다(구별 불가).
- 이 방식은 **본인 소유 확인이 아니라 개인정보 일치 기반 식별**이다. 이름·연락처·생년월일을 아는 제3자가 입력하면 연결될 수 있다. 시도 횟수 제한, 후보·진단 결과 비노출, 제출 후 잠금으로 줄일 뿐 없애지 않는다.
- 기존 로그인 사후 경로는 전환 기간 유지한다(종료 시점 미확정).

## 정규화 (`shared/post-identity.ts` ↔ SQL `secondcareer_identity_key`, 같은 규칙, 바꾸면 함께 바꾼다)

| 항목 | 규칙 |
|---|---|
| 이름 | 유니코드 NFC, 모든 공백(전각·NBSP 포함) 제거, 소문자 |
| 휴대전화 | 숫자만(`010-1234-5678` = `01012345678`), 01[016789] 10~11자리 |
| 생년월일 | 실제 달력 날짜 `YYYY-MM-DD`(1900 이후, 미래 불가) |

연락처가 바뀌면 다른 식별정보가 되어 자동 연결되지 않으며(정책), 참여자는 담당 상담사·운영 담당자 안내를 받는다.

## 구성

| 계층 | 파일 | 역할 |
|---|---|---|
| Edge(공개) | `supabase/functions/secondcareer-public-post/` | `match`·`read`·`draft`·`submit`·`status`. `verify_jwt=false`. 환경변수 `SECONDCAREER_POST_LINK_ENABLED=true`와 `SECONDCAREER_POST_MATCH_PEPPER`(16자 이상 비밀값)가 없으면 503 |
| 공용 검증 | `supabase/functions/secondcareer-assessment/shared/post-validation.ts` | 기존 로그인 경로(`index.ts`)에서 옮겨 두 경로가 같은 응답 검증(`cleanAnswers` 등)을 쓴다. 계산식·문항은 변경 없음 |
| DB | `supabase/proposals/b01-post-identity-link.sql` | 세션·요청·시도 제한·감사 테이블, RPC `secondcareer_post_link_v1`, 제한 RLS 정책. 객체 상세는 database-design.md |
| 관리자 비교 | `supabase/functions/secondcareer-admin-post-compare/` | 관리자 전용 개인별 사전·사후 비교 API(조직·고객사 범위 재확인) |
| 화면 | `src/live/public-post-survey.js` | `?entry=post&linkId=…`. `linkId` 없는 `entry=post`는 기존 로그인 경로 안내 링크로 유지 |

신규 2종 Edge는 `../secondcareer-assessment/shared/*`를 상대 경로로 가져오므로 CLI 번들 배포를 쓰거나 파일 단위 업로드 시 이 폴더를 포함한다.

### API (`POST /functions/v1/secondcareer-public-post`)

공통: `action`, `linkId`, `sessionId`(브라우저 생성 UUIDv4), `accessToken`(32바이트 base64url 43자). 서버는 토큰의 SHA-256만 DB로 보낸다.

| action | 추가 필드 | 응답 |
|---|---|---|
| match | `identity:{name,phone,birthDate}` | `sessionId,status,version,expiresAt` + 본인의 기존 사후 임시저장 `answers`(있을 때) |
| read / status | 없음 | 상태 + (read, 초안일 때) 본인 사후 `answers` |
| draft | `requestId,version,answers` | 상태 |
| submit | `requestId,version,answers`(전 문항·만족도 완전) | 상태 + `submittedAt` |

응답에는 참여자 ID·이름·연락처·사전 응답·결과·점수·후보 목록을 넣지 않는다. 식별정보는 `match` 요청에만 실리고 이후 쓰기에는 세션만 쓴다.

오류 매핑: `NOT_FOUND`·`MATCH_FAILED` 403, `RATE_LIMITED` 429, `CONFLICT`·`LOCKED`·`REQUEST_REUSED`·`ALREADY_SUBMITTED` 409, 입력 형식 400, 저장소 오류 503(성공으로 보고하지 않음).

## 서버·DB 보장

- 모든 요청에서 링크(`phase='post'`, 활성, 만료 전)를 다시 확인한다. 만료·비활성은 접근만 막고 기존 사후 초안(`assessments`)은 보존한다.
- 매칭 범위: 공용=링크 조직, 고객사=조직+고객사, 프로젝트=조직+고객사+프로젝트. 사전 **최종 제출** 기록만 대상.
- 시도 제한(성공·실패 모두 계산): 연락처 기준 1시간 5회, 이름+생년월일 기준 1시간 5회, 링크 전체 1시간 300회, 링크 분당 600회. 제한 식별값은 서버 비밀값을 섞은 SHA-256이라 원문 개인정보가 없다. 한 항목만 알고 나머지를 대입하는 공격을 각각 막는다.
- 세션(24시간, 링크 만료 이내)은 한 사후진단·한 참여자·한 링크에만 유효하다. 읽기·쓰기마다 세션·링크·대상 범위·사전 제출 자격을 재검증하고 참여자 단위 어드바이저리 락으로 직렬화한다. `post_link_sessions.seen_at`로 다른 세션·로그인 경로의 변경을 409 충돌로 잡는다.
- 사전 1건당 사후 최종 제출 1건: `assessments(participant_id, phase)` 유일 제약(존재 확인됨)과 제출 후 `LOCKED`. 같은 내용 재제출은 성공으로 돌려주되 다시 쓰지 않는다.
- DB 차단(REQ-C-010): `assessments` 사후 행과 `assessment_history`의 `post-%` 이력에 대한 anon·authenticated의 모든 접근을 restrictive 정책으로 막는다. 서버(service_role)만 읽는다.
- 대상 활성: 링크 대상과 참여자 현재 소속의 고객사·프로젝트가 활성이어야 한다(`secondcareer_post_targets_active`, `for share`). 매칭·읽기·저장·제출마다 확인하며 비활성이면 접근만 막고 초안은 보존한다.
- 재매칭·인계(사용자 확정, 2026-12-14): 같은 정보로 다시 매칭하면 최신 임시저장을 이어서 돌려준다. 같은 참여자의 이전 초안 세션은 즉시 끊고 인계를 이력에 남기며 다른 세션의 늦은 저장은 거부된다. `read`는 세션 기준(`seen_at`)을 최신 서버 초안으로 맞추고, 충돌 뒤에는 사용자가 "저장된 응답 불러오기"나 "이 화면의 응답 유지"를 고른 다음에만 저장된다.
- 감사: 로그인 없는 경로는 행위자 계정이 없어 `assessment_history`를 재사용하지 않고 `post_link_events`가 매칭(이전 초안 유무·끊은 세션 수)·저장·제출(응답 SHA-256)을 같은 트랜잭션에 남긴다. 이름·연락처·응답 원문은 없다. 보관·삭제 기간은 미확정이며 정리 함수 `secondcareer_post_link_cleanup_v1(days>=7)`는 제안만 있고 일정이 없다.
- 활성화 차단: b01은 DB 제약 `public_intake_links_post_disabled`를 풀지 않는다(변경 없음). 제약 제거는 별도 파일 `b02-post-link-activation.sql`(복구 `b02-post-link-activation.rollback.sql`)이며 아직 적용하지 않았다. Edge 관리자 함수는 서버 준비 상태가 확인될 때만 활성화를 허용한다(`POST_NOT_CONFIGURED`).

## 권한 변경 요약

| 역할 | 변경 |
|---|---|
| 참여자 | 무로그인 경로로 본인 사후진단 가능. 개인 보고서 조회·인쇄는 계속 불가 |
| 상담사 | 담당 내담자의 사후 **제출 여부·날짜만** 확인하고, 서버가 활성 링크를 확인한 경우 "무로그인 사후링크 안내 복사"(승인 불필요, 아이디·비밀번호 없음). `?compare=`는 항상 403, 비교 버튼·핸들러 제거. 사후 응답·비교 DB 접근은 제한 정책으로 차단 |
| 관리자 | 내담자 목록의 사후 상태(원문 없음)와 사전·사후 모두 제출된 참여자의 "사후 응답·비교 보기"(`secondcareer-admin-post-compare`, 조직·고객사 범위 재확인). 표시·출력 형식은 미확정(REQ-C-010)이라 기존 비교 배치를 쓴다. 링크 관리에서 사후 링크의 URL 생성·복사·열기(활성화 불가) |
| 고객사 담당자 | 변경 없음(개인 응답·비교 접근 불가) |

## 적용·활성화 절차

1. b01 사전 점검(`supabase/checks/readonly-catalog-check.sql`로 `assessments` 유일 제약, `assessment_history.actor_user_id` 등 전제 확인) 후 적용. **(테스트 환경 완료)**
2. `SECONDCAREER_POST_LINK_ENABLED`·`SECONDCAREER_POST_MATCH_PEPPER` 설정과 Edge 4종·같은 프런트 빌드 배포. **(Edge 4종 테스트 환경 배포 완료, 시크릿은 검증 뒤 복원)** (번들 배포 유의는 "구성" 참조)
3. 합성 데이터 검증(아래). **(일부 완료, 잔여는 STEP 7)**
4. 운영용 활성화 순서(사용자·ChatGPT 수행): ① Edge `secondcareer-admin-public-intake-links` 새 버전 배포 → ② `b02-post-link-activation.sql` 적용(제약만 제거, 데이터 변경 없음) → ③ 프런트 빌드 배포 → ④ 환경변수 `SECONDCAREER_POST_LINK_ENABLED=true`·`SECONDCAREER_POST_MATCH_PEPPER` 설정 → ⑤ 관리자 화면에서 링크별 활성화. 관리자 링크 API는 사후 링크도 비활성으로만 만들고 기존 링크를 일괄 활성화하지 않는다. 복구는 활성 사후 링크를 모두 비활성화한 뒤 `b02-post-link-activation.rollback.sql`로 제약을 다시 추가한다.

복구: 새 함수·테이블·정책을 제거하고 `secondcareer-assessment`·`admin-directory` 이전 버전을 재배포한다(배포 전 원본은 assessment 진입 파일 `fbcd78b`, 나머지·admin-directory v12 `5250bcb`와 일치 확인). 사후 응답 행은 보존한다.

## 실제 업무 검증 절차 (합성 환경, 승인 후 실행)

전제: 사용자가 합성 데이터 전용이라고 설명한 기존 Supabase(결정 2026-12-02). 실제 개인정보·운영 서비스가 확인되면 중단한다. DB 조회·변경은 ChatGPT, 환경변수는 접근 가능한 수단으로 한다. 파일: [post-link-test-activation.sql](../supabase/checks/post-link-test-activation.sql)(사전 점검·활성화·토글·결과 확인·복원), [post-link-real-verify.mjs](../supabase/checks/post-link-real-verify.mjs)(HTTP 시나리오, 단계 `core|finish|blocked|expired|resumed|admin`). 둘 다 비밀·개인정보를 담지 않는다.

**준비물:** 활성 테스트 고객사·프로젝트 1개와 그 비활성 사후 링크 1개(관리자 화면에서 생성), 제출된 사전진단이 있는 합성 참여자(기존 것 재사용) — `p1`(전체 흐름), `p2`(경쟁 제출), `p3`(차단·재개), `pRl`(시도 제한), `pOther`(다른 프로젝트), `pDup`(같은 식별정보의 사전 제출 2건). 환경변수: `SUPABASE_URL`, `LINK_ID`, `IDENTITIES_FILE`(Git 밖 합성 식별정보 JSON), 선택 `STATE_FILE`, `admin` 단계만 `SUPABASE_ANON_KEY`·`ADMIN_TOKEN`·`COUNSELOR_TOKEN`·`P1_ID`(같은 조직 관리자·상담사(`p1` 담당) 로그인 토큰, 저장소·문서에 남기지 않음).

**서버 환경변수:** 변경 전 시크릿 이름 목록을 기록한다(값 기록 금지). 추가는 `SECONDCAREER_POST_LINK_ENABLED=true`, `SECONDCAREER_POST_MATCH_PEPPER`(32바이트 난수 base64url, 출력·Git 금지) 두 개뿐이며 이 플래그는 상담사 안내와 관리자 사후 화면도 함께 연다.

**순서:** (1) 사전 점검 SQL → (2) 시크릿 2개 설정 → (3) 활성화 SQL(링크 1개만, 6시간 만료, 제약은 해당 UUID 예외로 임시 교체) → (4) `core`(정상 매칭·저장·충돌·멱등·재매칭 이어쓰기와 이전 세션 차단·범위 밖·중복·오입력·연락처 변경 거부·경쟁 제출·최종 잠금·시도 제한) → (5) 프로젝트 비활성화 후 `blocked`, 재활성화 후 `resumed`(초안 보존), 같은 방식의 링크 비활성, `expired`(만료일을 과거로 바꿨다 되돌림) → (6) `admin`(관리자 비교·목록 사후 상태, 상담사 비교 403·응답 비노출) → (7) 결과 확인 SQL(참여자당 사후 행 1건, 이력) → (8) 복원.

**기대 결과:** 정상 1건 일치만 초안(개인정보·후보 없음). 없음·복수·범위 밖·오입력은 모두 같은 403 `MATCH_FAILED`. 같은 정보 6번째 시도 429. 재매칭은 이전 임시저장을 이어 주고 이전 세션 쓰기는 403. 동시 제출은 한 건만 제출. 제출 후 쓰기·재매칭 409. 차단 중에는 읽기·쓰기·신규 매칭 403이고 해제 후 초안 유지.

**복원(종료 직후 필수):** 링크 비활성화·기존 만료일·프로젝트 상태·원래 제약(`CHECK (phase='pre' OR enabled=false)`) 복구를 한 트랜잭션으로 수행하고(기존 값은 사전 점검에서 기록), 시크릿 2개를 삭제하며(나머지 이름 목록이 기록과 같은지 확인), 활성 사후 링크 0건·프로젝트 active를 확인한다. 합성 응답과 이력은 삭제하지 않는다. 링크는 6시간 뒤 만료되므로 복원이 늦어져도 접수는 끝나지만 제약 복구는 별도로 해야 한다.

## 미확정·미검증

**STEP 7 필수 검증(운영 반영 조건, 현재 미검증):**
- 링크 `blocked`(비활성 프로젝트·링크)·`expired`(만료)·`resumed`(재개) 실제 환경 검증.
- 시도 한도 429의 의도적 검증, 재매칭 이월, 실제 잠금·동시 제출 동작, 성능.
- 시크릿 2종의 복원 상태 확인과 운영 전환 시 재설정, b01 최소 권한의 운영 환경 재확인.
- 개인정보·세션·시도·감사 기록의 보관·삭제 기간과 정리 일정.
- 관리자 비교 표시·출력 형식(REQ-C-010, 사용자 결정 필요). 타 조직 관리자 접근과 상담사의 다른 경로·타 조직 접근 검증.

**미정 정책·운영:**
- 같은 이름·연락처·생년월일의 사전진단이 두 번 제출된 경우(공개 사전 링크는 중복 허용) 복수 후보로 연결되지 않는다. 운영 처리 절차는 미정이다.
- 기존 로그인 사후 경로의 종료 시점. `SECONDCAREER_POST_LINK_ENABLED`(기본 닫힘)는 공개 경로·상담사 안내·관리자 비교·상태 표시를 함께 열고, 관리자 비교·상태는 로그인 경로 플래그 `SECONDCAREER_POST_DRAFT_ENABLED`로도 열린다.
- 이 문서는 운영에서 사후 링크를 활성화해도 된다는 판정이 아니다. 사후 링크 밖 STEP 7 항목(상담사 재발급 동시성 등)은 `development-plan.md`를 따른다.
