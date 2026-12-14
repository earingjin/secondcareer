# 로그인 없는 사후진단 — 식별정보 일치 매칭 (STEP 4)

2026-12-14 작성. 구현 범위: 코드·제안 SQL·모의 테스트까지. **실제 DB 적용, Edge 배포, 사후 링크 생성·활성화, main 병합은 하지 않았고 별도 승인 대상이다.** STEP 5에는 착수하지 않았다.

## 정책 (확정, `decisions.md` 2026-12-14)

- 문자·이메일 인증, 인증번호, 외부 발송 서비스를 도입하지 않는다. 신규 개인정보를 수집하지 않는다.
- 사후설문에 입력한 **이름·휴대전화번호·생년월일**을 서버에서 사전진단 최종 제출 기록(`assessments.phase='pre'`, `status='submitted'`)의 `answers.reg.name/phone/birthDate`와 비교한다. 이 세 항목은 기존 사전설문이 이미 필수로 수집한다(`pre-validation.ts` A3·A5·PH). 이메일은 사용하지 않는다.
- 정규화 후 **정확히 1건**일 때만 기존 `participant_id`에 연결한다. 없음·복수 후보·연락처 변경은 연결하지 않으며 응답은 모두 같은 `MATCH_FAILED`다(형식 오류 포함, 구별 불가).
- 이 방식은 **본인 소유 확인이 아니라 개인정보 일치 기반 식별**이다. 이름·연락처·생년월일을 아는 제3자가 입력하면 연결될 수 있다. 그 위험은 시도 횟수 제한, 후보·진단 결과 비노출, 제출 후 잠금으로 줄일 뿐 없애지 않는다.

## 정규화 (`shared/post-identity.ts` ↔ SQL `secondcareer_identity_key`, 같은 규칙)

| 항목 | 규칙 |
|---|---|
| 이름 | 유니코드 NFC, 모든 공백(전각·NBSP 포함) 제거, 소문자 |
| 휴대전화 | 숫자만(`010-1234-5678` = `01012345678`), 01[016789] 10~11자리 |
| 생년월일 | 실제 달력 날짜 `YYYY-MM-DD`(1900 이후, 미래 불가) |

연락처가 바뀌면 다른 식별정보가 되어 자동 연결되지 않는다(정책). 이 경우 참여자는 담당 상담사·운영 담당자 안내를 받는다.

## 구성

| 계층 | 파일 | 역할 |
|---|---|---|
| Edge(공개) | `supabase/functions/secondcareer-public-post/` | `match`·`read`·`draft`·`submit`·`status`. `verify_jwt=false`. 환경변수 `SECONDCAREER_POST_LINK_ENABLED=true`와 `SECONDCAREER_POST_MATCH_PEPPER`(16자 이상 비밀값) 없으면 503 |
| 공용 검증 | `secondcareer-assessment/shared/post-validation.ts` | 기존 로그인 경로(`index.ts`)에서 옮겨 두 경로가 같은 응답 검증(`cleanAnswers` 등)을 쓴다. 계산식·문항은 변경 없음 |
| DB 제안 | `supabase/proposals/b01-post-identity-link.sql` | 세션·요청·시도 제한 테이블, RPC `secondcareer_post_link_v1`, 제한 RLS 정책. **실제 DB 적용 확인(2026-12-14, 읽기 전용)** — 함수 4종 본문 MD5가 `98f8a59` 기준과 일치, 제한 정책 2종·RLS·활성화 차단 제약 유지·활성 사후 링크 0건. 단 `post_link_events`의 service_role 권한이 과다(아래 "미확정·미검증") |
| 관리자 비교 | `supabase/functions/secondcareer-admin-post-compare/` | 관리자 전용 개인별 사전·사후 비교 API(조직·고객사 범위 재확인) |
| 화면 | `src/live/public-post-survey.js` | `?entry=post&linkId=…`. `linkId` 없는 `entry=post`는 기존 로그인 경로 안내 링크로 유지 |

### API (`POST /functions/v1/secondcareer-public-post`)

공통: `action`, `linkId`, `sessionId`(브라우저 생성 UUIDv4), `accessToken`(32바이트 base64url 43자). 서버는 토큰의 SHA-256만 DB로 보낸다.

| action | 추가 필드 | 응답 |
|---|---|---|
| match | `identity:{name,phone,birthDate}` | `sessionId,status,version,expiresAt` + 본인의 기존 사후 임시저장 `answers`(있을 때) |
| read / status | 없음 | 상태 + (read, 초안일 때) 본인 사후 `answers` |
| draft | `requestId,version,answers` | 상태 |
| submit | `requestId,version,answers`(전 문항·만족도 완전) | 상태 + `submittedAt` |

응답에는 참여자 ID·이름·연락처·사전 응답·결과·점수·후보 목록을 넣지 않는다. 식별정보는 `match` 요청에만 실리고 이후 쓰기에는 세션만 쓴다.

### 오류 매핑

`NOT_FOUND`·`MATCH_FAILED` 403, `RATE_LIMITED` 429, `CONFLICT`·`LOCKED`·`REQUEST_REUSED`·`ALREADY_SUBMITTED` 409, 입력 형식 400, 저장소 오류 503(성공으로 보고하지 않음).

## 서버·DB 보장 (제안 SQL 기준, 실제 DB 미검증)

- 모든 요청에서 링크(`phase='post'`, 활성, 만료 전)를 다시 확인한다. 만료·비활성은 접근만 막고 기존 사후 초안(`assessments`)은 보존한다.
- 매칭 범위: 공용=링크 조직, 고객사=조직+고객사, 프로젝트=조직+고객사+프로젝트. 사전 **최종 제출** 기록만 대상.
- 시도 제한(성공·실패 모두 계산): 연락처 기준 1시간 5회, 이름+생년월일 기준 1시간 5회, 링크 전체 1시간 300회, 링크 분당 600회. 제한 식별값은 서버 비밀값을 섞은 SHA-256이라 원문 개인정보를 담지 않는다. 한 항목만 알고 나머지를 대입하는 공격을 각각 막는다.
- 세션(24시간, 링크 만료 이내)은 한 사후진단·한 참여자·한 링크에만 유효하다. 읽기·쓰기마다 세션·링크·대상 범위·사전 제출 자격을 재검증하고 참여자 단위 어드바이저리 락으로 직렬화한다. `post_link_sessions.seen_at`로 다른 세션·로그인 경로의 변경을 충돌(409)로 잡는다.
- 사전 1건당 사후 최종 제출 1건: `assessments(participant_id, phase)` 유일 제약(전제, 미검증)과 제출 후 `LOCKED`. 같은 내용 재제출은 성공으로 돌려주되 다시 쓰지 않는다.
- DB 차단(REQ-C-010): `assessments` 사후 행과 `assessment_history`의 `post-%` 이력에 대한 anon·authenticated의 모든 접근을 제한(restrictive) 정책으로 막는다. 서버(service_role)만 읽는다.
- 대상 활성: 링크 대상과 참여자 현재 소속의 고객사·프로젝트가 활성이어야 한다(`secondcareer_post_targets_active`, `for share`). 매칭·읽기·저장·제출마다 확인하며 비활성이면 접근만 막고 초안은 보존한다.
- 재매칭·인계: 같은 정보로 다시 매칭하면 최신 임시저장을 이어서 돌려준다(탭을 닫아도 응답이 유실되지 않게). 그 대신 같은 참여자의 이전 초안 세션은 즉시 끊고 인계를 이력에 남긴다. 다른 세션의 늦은 저장은 거부된다. `read`는 세션 기준(`seen_at`)을 최신 서버 초안으로 맞추며, 충돌 뒤에는 사용자가 "저장된 응답 불러오기"나 "이 화면의 응답 유지"를 고른 다음에만 저장된다.
- 감사: 로그인 없는 경로는 행위자 계정이 없어 `assessment_history`(`actor_user_id` Auth FK)를 재사용할 수 없다. 대신 `post_link_events`가 매칭(이전 초안 유무·끊은 세션 수)·저장·제출(응답 SHA-256)을 같은 트랜잭션에 남긴다. 이름·연락처·응답 원문은 없다. 보관·삭제 기간은 미확정이고, 정리 함수 `secondcareer_post_link_cleanup_v1(days>=7)`는 만료된 초안 세션·요청·시도 카운터만 지우도록 제안만 했다(일정 없음).
- 활성화 차단: b01은 DB 제약 `public_intake_links_post_disabled`를 풀지 않는다. 풀기는 파일 끝의 "활성화 단계"(별도 승인) 주석이다. Edge 관리자 함수도 활성화를 거부한다.

## 권한 변경 요약

| 역할 | 변경 |
|---|---|
| 참여자 | 무로그인 경로로 본인 사후진단 가능. 개인 보고서 조회·인쇄는 계속 불가 |
| 상담사 | 담당 내담자의 사후 **제출 여부·날짜만** 확인하고, 서버가 활성 링크를 확인한 경우 "무로그인 사후링크 안내 복사"(승인 불필요, 아이디·비밀번호 없음). `?compare=` 요청은 이 함수에서 항상 403, 화면의 비교 버튼·핸들러 제거. 사후 응답·비교 DB 접근은 제안 정책으로 차단 |
| 관리자 | 내담자 관리 목록의 사후진단 상태(응답 원문 없음)와 사전·사후 모두 제출된 참여자의 "사후 응답·비교 보기"(`secondcareer-admin-post-compare`, 조직·고객사 범위 재확인). 표시·출력 형식은 미확정(REQ-C-010)이라 기존 비교 배치를 그대로 쓴다. 링크 관리에서 사후 링크의 URL 생성·복사·열기(활성화는 불가) |
| 고객사 담당자 | 변경 없음(개인 응답·비교 접근 불가) |

## 적용 절차(승인 후)

1. 격리 환경에서 `b01-post-identity-link.sql` 사전 점검 → 적용. `assessments`의 유일 제약, `assessment_history.actor_user_id` 등 전제 확인.
2. 격리 환경에서 `SECONDCAREER_POST_LINK_ENABLED`·`SECONDCAREER_POST_MATCH_PEPPER`를 설정한 `secondcareer-public-post`와 `secondcareer-admin-post-compare`, 수정된 `secondcareer-assessment`를 배포. 같은 프런트 빌드를 반영.
3. 합성 데이터로 검증: 일치 1건·0건·복수·연락처 변경, 범위(공용·고객사·프로젝트) 경계, 시도 제한, 만료·비활성 링크의 초안 보존, 중복·동시 제출, 상담사 Data API 차단.
4. 사후 링크 활성화는 별도 승인. 활성화 단계는 b01 파일 끝 주석(DB 제약 해제 → Edge 관리자 함수의 `POST_LINK_DISABLED` 거부 해제 → 환경변수 설정)이며 이 파일에는 실행 문장이 없다. 관리자 링크 API는 지금도 사후 링크를 비활성으로만 만든다.
복구: 새 함수·테이블·정책을 제거하고 `secondcareer-assessment` 이전 버전을 재배포한다. 사후 응답 행은 보존한다.

## 실제 업무 검증 절차 (합성 환경, 승인 후 실행)

전제: 사용자가 합성 데이터 전용이라고 설명한 기존 Supabase 사용(결정 2026-12-02). 실제 개인정보·운영 서비스가 확인되면 중단한다. DB 조회·변경은 ChatGPT, 환경변수는 접근 가능한 수단으로 한다. 파일: [post-link-test-activation.sql](../supabase/checks/post-link-test-activation.sql)(사전 점검·활성화·토글·결과 확인·복원), [post-link-real-verify.mjs](../supabase/checks/post-link-real-verify.mjs)(HTTP 시나리오). 둘 다 비밀·개인정보를 담지 않는다.

**준비물(합성, 기존 합성 참여자를 최대한 재사용하고 부족할 때만 복제):** 테스트 고객사·프로젝트 1개(활성), 그 프로젝트의 사후 링크 1개(관리자 화면에서 생성, 비활성), 로그인 없는 합성 참여자와 제출된 사전진단 — `p1`(전체 흐름), `p2`(경쟁 제출), `p3`(차단·재개), `pRl`(시도 제한 전용), `pOther`(다른 프로젝트), `pDup`(같은 식별정보의 사전 제출 2건). 합성 식별정보는 Git 밖의 JSON 파일(`IDENTITIES_FILE`)에 둔다. 관리자·상담사 테스트 계정 각 1개(같은 조직, 상담사는 `p1` 담당)의 로그인 후 액세스 토큰(저장소·문서에 남기지 않음).

**환경변수:** 변경 전 시크릿 이름 목록을 기록한다(값은 기록 안 함). 추가는 `SECONDCAREER_POST_LINK_ENABLED=true`, `SECONDCAREER_POST_MATCH_PEPPER`(32바이트 난수 base64url, 출력·Git 금지) 두 개뿐이다. 이 플래그는 상담사 안내와 관리자 사후 화면도 함께 연다.

**순서:** (1) 사전 점검 SQL → (2) 시크릿 2개 설정 → (3) 활성화 SQL(링크 1개만, 6시간 만료, 제약은 해당 UUID 예외로 임시 교체) → (4) `core`: 정상 매칭·저장·충돌·멱등·재매칭 이어쓰기와 이전 세션 차단·범위 밖·중복·오입력·연락처 변경 거부·경쟁 제출·최종 잠금·시도 제한 → (5) 프로젝트 비활성화 후 `blocked`, 재활성화 후 `resumed`(초안 보존), 같은 방식으로 링크 비활성, 링크 만료(`expired`, 만료일을 과거로 바꿨다가 되돌림) → (6) 관리자·상담사 토큰으로 `admin`: 관리자 비교·목록 사후 상태, 상담사의 비교 403·응답 비노출 → (7) 결과 확인 SQL(참여자당 사후 행 1건, 이력 기록) → (8) 복원.

**기대 결과:** 정상 1건 일치만 초안(응답에 개인정보·후보 없음), 없음·복수·범위 밖·오입력은 모두 동일한 403 `MATCH_FAILED`, 같은 정보 6번째 시도는 429, 재매칭은 이전 임시저장을 이어서 주고 이전 세션 쓰기는 403, 동시 제출은 한 건만 제출되고 사후 행은 1건, 제출 후 쓰기는 409·재매칭은 409 `ALREADY_SUBMITTED`, 차단 중에는 읽기·쓰기·신규 매칭 403이고 해제 후 초안이 그대로다.

**복원(종료 직후 필수):** 링크 비활성화·기존 만료일 복구·프로젝트 상태 복구와 원래 제약(`CHECK (phase='pre' OR enabled=false)`) 복구를 한 트랜잭션으로 수행하고(기존 만료일·상태는 사전 점검에서 기록),, 시크릿 2개를 삭제하며(그 외 이름 목록이 기록과 같은지 확인), 활성 사후 링크 0건·프로젝트 active를 확인한다. 합성 응답과 이력은 삭제하지 않는다. 링크는 6시간 뒤 만료되므로 복원이 늦어져도 접수는 끝나지만 제약 복구는 별도로 해야 한다. 운영용 사후 링크 활성화와 `main` 병합은 이 절차에 포함되지 않는다.

## 미확정·미검증

- 관리자 비교 표시·출력 형식(REQ-C-010). 개인정보·세션·시도 기록의 보관·삭제 기간.
- 실제 DB 읽기 전용 조회(사용자 전달, 2026-12-14): 위 구조·함수·정책은 일치한다. **권한 불일치:** `post_link_events`에 service_role의 SELECT·INSERT 외 UPDATE·DELETE·TRUNCATE·REFERENCES·TRIGGER가 남아 있다(Supabase 기본 권한이 새 테이블에 자동 부여, b01의 revoke는 public·anon·authenticated만 대상이었음). b01에 service_role 회수를 추가했고 실제 DB 반영은 별도 승인 대기다. 함수는 이 테이블에 INSERT만 하므로 회수의 영향이 없다. RLS·잠금·성능 동작은 미검증이다. 실제 Edge 배포, 실제 브라우저·네트워크 검증은 모두 미수행이다.
- 같은 이름·연락처·생년월일의 사전진단이 두 번 제출된 경우(공개 사전 링크는 중복 허용) 복수 후보로 연결되지 않는다. 운영 처리 절차는 미정이다.
- 기존 로그인 경로의 종료 시점. 재매칭 시 임시저장 이어서 표시는 2026-12-14에 사용자가 확정했다(위 "재매칭·인계").
- 환경변수: `SECONDCAREER_POST_LINK_ENABLED`(기본 닫힘)는 공개 경로, 상담사 안내, 관리자 비교·상태 표시를 함께 연다. 관리자 비교·상태는 로그인 경로 플래그 `SECONDCAREER_POST_DRAFT_ENABLED`로도 열린다.
