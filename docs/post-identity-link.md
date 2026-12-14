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
| DB 제안 | `supabase/proposals/b01-post-identity-link.sql` | 세션·요청·시도 제한 테이블, RPC `secondcareer_post_link_v1`, 제한 RLS 정책. **미적용** |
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
- 감사: 링크 경로는 행위자 계정이 없어 `assessment_history`에 쓰지 않는다. 세션 테이블(생성·제출 시각, 링크·참여자 연결)이 근거다. 보관 정책은 미확정이다.

## 권한 변경 요약

| 역할 | 변경 |
|---|---|
| 참여자 | 무로그인 경로로 본인 사후진단 가능. 개인 보고서 조회·인쇄는 계속 불가 |
| 상담사 | 담당 내담자의 사후 **제출 여부·날짜만** 확인. `?compare=` 요청은 이 함수에서 항상 403, 화면의 비교 버튼·핸들러 제거. 사후 응답·비교 DB 접근은 제안 정책으로 차단 |
| 관리자 | `secondcareer-admin-post-compare`로 조직(및 선택한 고객사) 범위의 최종 제출 비교 조회. 표시·출력 형식은 미확정(REQ-C-010)이라 관리자 화면은 아직 연결하지 않았다 |
| 고객사 담당자 | 변경 없음(개인 응답·비교 접근 불가) |

## 적용 절차(승인 후)

1. 격리 환경에서 `b01-post-identity-link.sql` 사전 점검 → 적용. `assessments`의 유일 제약, `assessment_history.actor_user_id` 등 전제 확인.
2. 격리 환경에서 `SECONDCAREER_POST_LINK_ENABLED`·`SECONDCAREER_POST_MATCH_PEPPER`를 설정한 `secondcareer-public-post`와 `secondcareer-admin-post-compare`, 수정된 `secondcareer-assessment`를 배포. 같은 프런트 빌드를 반영.
3. 합성 데이터로 검증: 일치 1건·0건·복수·연락처 변경, 범위(공용·고객사·프로젝트) 경계, 시도 제한, 만료·비활성 링크의 초안 보존, 중복·동시 제출, 상담사 Data API 차단.
4. 사후 링크 생성·활성화는 별도 승인. 현재 관리자 링크 API는 사후 링크를 만들거나 활성화하지 않는다.
복구: 새 함수·테이블·정책을 제거하고 `secondcareer-assessment` 이전 버전을 재배포한다. 사후 응답 행은 보존한다.

## 미확정·미검증

- 관리자 비교 표시·출력 형식(REQ-C-010). 개인정보·세션·시도 기록의 보관·삭제 기간.
- 실제 PostgreSQL에서의 SQL 실행(구문·RLS·잠금·성능), 실제 Edge 배포, 실제 브라우저·네트워크 검증은 모두 미수행이다.
- 같은 이름·연락처·생년월일의 사전진단이 두 번 제출된 경우(공개 사전 링크는 중복 허용) 복수 후보로 연결되지 않는다. 운영 처리 절차는 미정이다.
- 관리자 사후 링크 생성 UI·API, 기존 로그인 경로의 종료 시점.
