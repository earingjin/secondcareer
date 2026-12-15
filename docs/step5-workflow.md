# STEP 5 통합 분석 개발 워크플로우

## 1. 문서 목적 및 적용 범위

Codex와 Claude Code가 STEP 5 동안 공유하는 임시 작업 지침이다. 기능 범위의 기준은 [개발 계획](development-plan.md)과 [요구사항 4.3.5](requirements.md)다. REQ-A-006~015의 분석을 중심으로 고객사·프로젝트 참조(REQ-A-001), 인쇄 호환성(REQ-A-016), 역할 경계(REQ-C-009·010, REQ-M-006), 데이터 최소화 및 감사(REQ-N-002·003)를 확인한다.

조직 내 전체, 고객사, 프로젝트, 프로젝트 유형, A9 업종, 연도·기간, 체크박스로 선택한 내담자를 분석할 수 있도록 한다. 기존 9종, 복합 필터 결과에서 하나의 비교 축, 기간별 성과 추이가 대상이다. 기존 전체 인쇄는 회귀 검증하고 새 분석 결과를 STEP 6에서 인쇄·PDF에 연결할 수 있도록 한다. 개인별 데이터 추출의 제공은 개발 계획상 STEP 6이며, STEP 5에서는 결과와 대상 범위의 연결 조건만 정리한다. 전체 통합 검증은 STEP 7에서 수행한다.

2026-12-15 사용자 승인으로 STEP 4는 **조건부 종료**, STEP 5는 **착수**했다. STEP 4 미검증·미완료 항목은 STEP 7에 유지하며 실제 사후 링크 활성화는 별도 승인이다. 각 단계에서는 승인된 범위의 분석·구현·핵심 검증을 연속 수행한다. 미확정 정책, 범위 확대, 주요 스키마·권한 변경, 실제 DB 적용·Edge 배포·환경변수 변경·링크 활성화, STEP 종료, 커밋·푸시·병합은 [공통 지침](../AGENTS.md)과 개발 계획의 승인 기준을 따른다.

## 2. 핵심 개발 원칙

- 통계 정확성, 데이터 무결성, 보안, 조건 확장성을 기준으로 기존 코드를 재사용한다. 기존 구조가 이 기준을 막는 부분만 재설계하고, 현행 JavaScript·TypeScript·Supabase 안에서 해결한다. 공통화는 실제 호출자가 공유하는 계약에 한정한다.
- 서버에서 **분석 대상 추출**과 **통계 계산**의 경계를 둔다. 선택한 조건의 개인별 유효 데이터를 사용해 다시 집계한다. 고객사별 평균·비율·순위를 평균하거나 합쳐 통합 집계로 쓰지 않는다.
- 통계 9종의 식, 유효 모집단, 분모, 반올림 시점, 순위·동점 규칙과 기존 개인 진단 계산·문항·보고서 기준을 보존한다. 불일치나 오류 후보를 발견하면 합성 재현 사례, 코드·레거시 근거, 영향받는 모집단·지표를 기록하고 판단을 요청한다.
- 새 조건과 정책은 서버의 관리자 권한·조직·허용 업무 범위에 종속된다. 미확정 업무 범위나 공개 기준을 구현으로 확정하지 않는다. 확정된 변경은 해당 기능 구현 전에 [요구사항](requirements.md)과 [결정 이력](decisions.md)에 먼저 반영한다.

## 3. AS-IS 코드 및 데이터 구조

5-A 검증 기준은 `ac6e6f3`이다. 5-C 착수 시 `feat/step5-analytics`의 HEAD `a30de6c`, 로컬 원격 추적 `origin/main` `f69e117`, 깨끗한 작업 트리를 확인했다. `legacy/index.original.html`의 SHA-256은 `legacy/SHA256.txt` 및 공통 지침과 일치했다.

| 구간 | 실제 코드와 현재 동작 | 재사용 경계 |
| --- | --- | --- |
| 관리자 집계 API | [secondcareer-admin-aggregate/index.ts](../supabase/functions/secondcareer-admin-aggregate/index.ts)의 `handleAdminAggregate`는 GET의 조직 전체, `company` 기업명, `companyId` 공식 고객사 범위를 유지한다. POST는 복합 조건과 선택적 비교·추이를 받는다. | GET 기업명·고객사 상세와 기존 화면·인쇄 계약을 유지한다. POST 응답 계약은 5절에 기록한다. |
| 권한 및 공용 조회 | [_shared/admin-access.ts](../supabase/functions/_shared/admin-access.ts)의 `authenticateAdmin`은 서버 인증·프로필의 관리자 역할과 조직을 사용한다. 허용하지 않은 파라미터와 중복 키를 거부한다. `readAll`은 키 오름차순으로 페이지를 읽고, `phaseRows`는 허용 ID를 묶어 진단을 조회한다. 중복 진단 행·알 수 없는 상태·조회 오류는 실패로 처리한다. service_role이 읽으므로 각 조회의 범위 조건이 중요하다. 현재 별도의 세분화된 업무 범위 검사는 없다. | 인증·키 순서 페이지 조회·ID 단위 진단 조회를 재사용한다. 복수 선택을 위해 중복 키 검사를 전역 완화하지 않는다. 다중 조회의 시점 일관성은 별도 검증한다. |
| 대상 추출과 계산 | [_shared/admin-analysis-targets.ts](../supabase/functions/_shared/admin-analysis-targets.ts)의 `loadAnalysisTargets`가 대상 추출·진단 연결·집단/기간 소속을 담당한다. [_shared/admin-aggregate.ts](../supabase/functions/_shared/admin-aggregate.ts)의 `loadAggregateReport`가 통합·집단·기간별 유효 모집단에 기존 9종을 적용한다. | 한 요청에서 조회한 개인별 진단으로 각 집단과 기간을 재계산한다. POST의 조건 요약은 실제 추출 조건으로 구성한다. |
| 고객사·프로젝트·선택 목록 | [관리자 디렉터리](../supabase/functions/secondcareer-admin-directory/index.ts)의 확장 조회에 공식 고객사·프로젝트 ID, 사전 `submittedAt`가 있고, [디렉터리 화면](../src/live/admin-directory-view.js)에 `latestSubmissions`, 검색·분류 필터가 있다. 고객사 상세 응답의 필드는 확장 조회와 다르다. `assignmentCompanies`·`assignmentProjects`는 활성 배정 대상만 담는다. [공식 고객사 조회 도우미](../supabase/functions/_shared/official-companies.ts)는 조직 범위에서 ID를 확인한다. [프로젝트 API](../supabase/functions/secondcareer-admin-projects/index.ts)는 고객사 범위 페이지 조회를 제공한다. | 정렬과 조직 범위 ID 조회를 재사용한다. 배정용 활성 목록으로 과거 통계 범위를 가정하거나 통계용 후보 화면에 로그인 ID 등 관리 목록 전체를 복제하지 않는다. |
| DB와 사후 연결 | `participants(id, organization_id, company_id, project_id)`와 같은 조직·고객사의 `client_projects`(`project_type`, `start_date`, `end_date`)를 사용한다. `company_id`·`project_id`는 미분류일 수 있다. `assessments`에는 `participant_id`, `phase`, `status`, `submitted_at`, `answers`가 있고 `(participant_id, phase)`가 유일하다. [B-01 SQL](../supabase/proposals/b01-post-identity-link.sql)은 무로그인 매칭 후 기존 참여자의 `post` 행에 진단·만족도를 기록한다. 기존 로그인 경로도 같은 행 계약을 사용한다. | 현재 FK·유일 제약과 사전·사후 연결을 재사용한다. 이름·연락처나 링크로 통계에서 재매칭하지 않는다. 반복 사업 참여를 새로 모델링하는 것은 별도 정책이다. |
| A9 업종 | [문항 정의](../src/js/00-question-defs.js)의 `reg.industry`가 최종 근무처 업종이다. [설문](../src/live/survey-view.js)의 `rchips`는 선택 문자열을 저장하고 화면 라벨은 분리한다. [서버 사전 검증](../supabase/functions/secondcareer-assessment/shared/pre-validation.ts)은 `OPT`의 보고서용 값을 검증하며 기타 입력은 `industryEtc`에 둔다. 예를 들어 화면의 `연구/기술직(R&D)`와 저장에 쓰는 `연구/기술(R&D)`가 다르다. | 문항 정의·기존 선택지·저장값을 재사용한다. 화면 표기를 저장값으로 오인하지 않는다. 과거 변형 값의 실제 분포는 미확인이다. |
| 관리자 화면·인쇄 | [api.js](../src/live/api.js)의 `adminAggregate` / `adminCompanyAggregate`, [app.js](../src/live/app.js)의 `loadAggregate` / `loadCompanyAggregate`와 요청 순번·인쇄 초기화, [admin-aggregate-view.js](../src/live/admin-aggregate-view.js)의 `validAggregate` / `validCompanyAggregate`, `tabParts`, `adminAggregatePrintView`가 연결된다. 화면은 집계를 검증해 표시하고 인쇄는 같은 응답과 렌더러를 사용한다. | 조직과 고정 고객사 화면, 탭, 인쇄를 재사용한다. 복합 조건에서 지연 응답을 버리고 현재 조건과 결과·인쇄본의 일치를 확인하는 계약을 확장한다. |

**사후 접수와 집계.** 5-D의 GET·POST 집계는 `SECONDCAREER_POST_DRAFT_ENABLED`와 `SECONDCAREER_POST_LINK_ENABLED`에 관계없이 조직·조건 범위의 저장된 최종 제출을 분석한다. 응답의 `post.available`은 집계 가능 여부를 뜻하며 성공 응답에서는 `true`다. 유효한 쌍이 없으면 `population.n`은 0이고 해당 분석값은 `null`이다. 로그인·무로그인 접수, 상담사 권한, 관리자 디렉터리와 개인 비교는 각 경로의 기존 설정과 권한 조건을 따른다. [사후 매칭 계약](post-identity-link.md)

**확인 수준.** 위 표는 로컬 코드의 정적 확인이다. 사용자는 ChatGPT가 `ac6e6f3` 기준 통계 엔진 9종, 필수 DB 구조, 배포 소스 15개 파일의 일치를 확인했다고 전달했다. 상세 검증 자료와 정확한 검증 범위는 이번 작업에서 직접 확인하지 않았다. 기존 9종의 실제 DB JSON 투영·수치 대조, 실제 타 조직 데이터 경계, 대량·동시 조회, 사후 접수 비활성 뒤의 집계는 이번 작업에서 미검증이다. 기존 인쇄의 Chromium PDF 검증과 실제 인쇄 장치 검증도 구분한다. [구현 현황](implementation-status.md) · [DB 설계](database-design.md) · [보안 설계](security-architecture.md)

## 4. TO-BE 통계 처리 구조

**분석 조건 설정 → 서버 권한·입력 검증 → 분석 대상 추출 → `participant_id` 기준 정리 → 사전·사후 연결 → 분석별 유효 모집단 선정 → 기존 9종 실행 → 결과 검증 → 관리자 화면 표시**

1. **요청 경계.** 조직·권한은 서버 프로필에서 가져온다. 고객사·프로젝트·내담자 ID를 각각 범위 안에서 확인하고 프로젝트의 소속 고객사를 대조한다. 고정 고객사 화면은 그 범위 안에서만 분석한다. 누락·변조·미허용 범위 요청을 전체 집계로 해석하지 않는다. 중복 선택 값은 집합으로 정리하되, 여러 조회에서 같은 참여자가 발견되는 경우와 저장소의 중복 진단 행 오류를 구분한다.
2. **대상 추출.** 동일 필터 내 OR, 서로 다른 필터 간 AND를 적용한다. 예를 들어 `(고객사 A 또는 B) AND (프로젝트 유형 X) AND (A9 업종 Y) AND (선택 내담자)`를 계산 대상에 적용한다. 페이지 조회는 고유 키 순서와 완료 시점을 확인하고 페이지 실패 시 전체 조회를 실패 처리한다. 동시 제출·재분류가 페이지나 테이블 조회 사이에 일어날 때의 시점 일관성은 실환경 검증으로 남긴다.
3. **업종 및 기간 선택.** 확정된 사전 최종 제출의 `answers.reg.industry`를 최소 투영하여 읽고, 같은 참여자의 사후 `answers.post`·`answers.sat`를 연결한다. 고객사 산업·기업명·`industryEtc`를 분류 기준에 섞지 않는다. 기존 JSON으로 설계하고 성능이나 무결성에서 한계가 입증될 때 별도 인덱스·열·테이블을 검토한다. 사후 설문에 업종을 묻거나 중복 저장할 필요가 없다. 기간 버킷은 확정 기준일과 경계로 대상을 정한 뒤 같은 엔진을 적용한다.
4. **계산 단위.** 통합 집계는 조건에 맞는 유일 참여자를 하나의 모집단으로 계산한다. 집단 비교는 고객사·프로젝트·업종 등 각 집단의 개인별 데이터로 독립 계산한다. 성과 추이는 기간 버킷별 지표·분모를 병기한다. 서로 다른 기간 집단의 차이와, 한 참여자의 사전·사후를 짝지어 얻는 변화는 별개로 표기한다. 기간 중첩·복수 집단 소속이 허용되면 집단 합계를 통합 인원으로 해석할 수 없음을 표시한다.
5. **응답·화면 경계.** 기존 `analyses.r1`~`r9`와 기준 인원을 유지하고 검증된 조건 요약, 집단·기간 라벨, 집계 시각, 분석별 유효 인원·가용 상태를 결과에 담는 방향으로 설계한다. 조건 요약에 선택한 내담자 ID나 자유 입력 내용은 반환하지 않는다. 빈 결과, 무효 응답 제외, 계산 불가, 권한·조회 오류, 승인된 공개 제한에 따른 숨김을 구분한다. 관리자 선택 목록은 필요 최소 표시 항목만 제공하는 별도 읽기 계약으로 한정한다. 화면과 STEP 6 출력에 같은 집계 결과를 사용하고 집계 응답에 개인 점수·원본 응답·연락처·자유 의견을 포함하지 않는다.

## 5. 통계 정책 및 미확정 사항

### 보존 기준

아래는 [_shared/admin-aggregate.ts](../supabase/functions/_shared/admin-aggregate.ts)의 현재 운영형 코드 기준이다. 레거시 `repData`와 `rp1`~`rp9`는 유효한 동일 입력의 비교 기준이다. 레거시가 신뢰하는 부분 응답·숫자 문자열·불완전 제출은 서버의 현재 유효성 기준을 따른다. 공통 사전·사후 모집단은 양쪽 최종 제출과 15문항의 유효한 정수 점수를 요구한다. 미제출·초안은 참가 여부와 구분하고, 최종 제출했으나 유효하지 않은 응답은 기존 제외 집계를 보존한다.

| 분석 | 함수 | 유효 모집단과 보존할 계산 |
| --- | --- | --- |
| r1 · A-007 | `areaAnalysis` | 사전·사후 쌍. 개인별 영역 원점수의 평균을 먼저 소수 첫째 자리로 반올림하고 그 값으로 합계·차이·변화율 계산. 사전 0이면 변화율 0. 변화율 동점은 기존 영역 순서. |
| r2 · A-008 | `factorAnalysis` | 같은 쌍. 요인 15개와 영역 5개의 반올림된 평균을 바탕으로 차이·변화율·순위를 계산. 동점은 기존 순서. |
| r3 · A-009 | `satisfactionAnalysis` | 쌍 중 Q1·Q2가 모두 유효한 만족도 응답자. 두 문항의 공통 인원으로 분포·평균·긍정(4·5점) 비율 계산. |
| r4 · A-010 | `stabilityAnalysis` | 만족도 응답자 중 사전 `d32`~`d35`, 사후 해당 선택과 `q3a`·`q3b`·`q3c`·`q5fit`까지 유효한 상세 모집단. 첫 선택 마음 상태 분포, 인원 기준 긍정 비율의 사후−사전 %p, 안정감 평균. |
| r5 · A-011 | `complaintAnalysis` | 같은 상세 모집단. `d33` 복수 응답, 사전 건수 TOP3 비율은 사전 전체 선택 건수 기준. 항목별 변화율의 분모는 해당 사전 건수이며 0이면 0. |
| r6 · A-012 | `consultingAnalysis` | 같은 상세 모집단. `d34`는 첫 선택·사전 TOP3, `d35`는 복수 선택·사후 TOP3. 각 TOP 비율은 해당 질문의 선택 건수 기준. `q5fit`은 유효 인원 기준. |
| r7 · A-013 | `improvementAnalysis` | Q1·Q2 유효 모집단. `q7` 무응답도 분모에 포함하며 선택 건수는 0. 항목별 비율은 기준 인원으로 나누고, 평균·자유 의견 유무 건수를 유지한다. |
| r8 · A-014 | `firstSessionAnalysis` | 독립 사전 모집단. 최종 제출·유효한 사전 15문항·유효한 `d36` 보기 1~2개. 사후 없이도 계산하며 보기별 비율은 유효 인원 기준. |
| r9 · A-015 | `feedbackAnalysis` | Q1·Q2 유효 모집단. `q7txt` 앞뒤 공백 제거 후 비어 있지 않은 의견 수가 키워드 비율의 분모. 기존 6개 문자열 포함 여부를 의견당 한 번 계산하고 원문은 제외한다. |

표에 없는 세부 반올림과 동점 처리에는 `r1f`, `rankOf`, `top3` 및 기존 표시 테스트를 적용한다. 예를 들어 r5·r6의 선택 건수 기준 비율과 r7·r8의 인원 기준 비율은 같은 단위로 바꾸지 않는다. 빈 유효 모집단의 분석값은 현재 `null`이다. 미응답을 기본 점수로 채우지 않는다.

### 5-B 확정과 후속 검토

- [요구사항 4.3.5](requirements.md)가 복합 필터, 현재 소속, 기존 3종 프로젝트 유형, A9 미분류, 기간, 단일 비교 축, 최소 인원수 없는 관리자 집계의 기준이다. 고객사 담당자 보호 정책은 별개로 적용한다.
- 5-C 내부 계약은 `AnalysisFilters`다. ID 목록은 중복과 대소문자를 정규화하며, 조직 밖 또는 존재하지 않는 ID가 하나라도 있으면 403이다. 생략은 제한 없음, 빈 목록은 매칭 대상 없음이다. A9 `null`은 미분류이며, 유효 응답은 사전 최종 제출에 저장된 기존 보기로 판정한다. 기간은 유효한 시작·종료 날짜를 받고, 제출일은 KST 시작일 자정부터 종료일 다음 날 자정 직전까지, 사업기간은 프로젝트 날짜의 양 끝을 포함한 겹침으로 조회한다. 기준일은 내담자 선택에 적용하며 선택 후 각 분석의 유효 모집단 기준을 적용한다.
- POST 본문은 `application/json` 객체로 `companyIds`, `projectIds`, `projectTypes`, `industries`, `participantIds`, `period`를 받는다(64 KiB 이내). `{}`는 조직 전체이며 선택하지 않음을 보낼 때는 `participantIds: []`를 사용한다. 선택적 URL `?companyId=`는 서버가 확인한 고정 고객사 범위로 추가 적용한다. ID·조건의 형식 오류와 허용하지 않은 키는 400, 범위 밖 대상이나 역할은 403이다.
- POST는 기존 분석·모집단 필드에 `targetCount`(유효 모집단을 적용하기 전 필터 통과 인원)와 `filters`(정규화된 조건 요약)를 추가한다. 선택 내담자 정보는 중복 제거 후 `participantSelectionCount`만 반환한다. GET은 기존 응답 필드를 사용한다.
- POST의 선택적 `comparisonAxis`는 `company`·`project`·`projectType`·`industry` 중 하나다. `comparison.groups`는 키·이름·모집단·9종 결과를 반환한다. 복합 필터를 통과한 집단과 해당 축에서 명시 선택한 빈 집단을 포함한다. `key: null`은 미분류이며 고객사·프로젝트는 조직 범위의 공식 ID를 사용한다.
- 선택적 `trendGranularity`는 `month`·`quarter`·`year`이며 `period`가 필요하다. `trend.buckets`는 KST 달력의 월·분기·연도별 구간을 요청 시작·종료일로 잘라 반환한다. 요청당 최대 120개이고 초과는 400이다. 제출일 기준은 해당 제출이 속한 기간에 배치하고, 유효 사전·사후 쌍의 상대 진단은 기간 밖 날짜여도 연결한다. 사업기간 기준은 프로젝트와 겹친 각 기간에 포함하며, `membership: 'project_overlap'` 및 `overlapTargetCount`로 두 개 이상 기간에 포함된 고유 인원을 표시한다. 통합 집계는 내담자당 한 번 계산한다.
- 집단·기간마다 `targetCount`, `prePopulation`, `population`, `analyses`, `status`를 제공한다. r8 또는 사전·사후 분석에 유효 인원이 있으면 `available`, 둘 다 없으면 `no_data`이며 빈 분석값은 `null`이다. 두 옵션을 함께 요청하면 같은 복합 필터 결과를 집단과 기간으로 각각 분석한다.
- 개인별 데이터 추출, 자유 의견 보호, 조회·출력 감사 등 남은 정책은 기준 문서에서 관리한다.

## 6. 단계별 개발 워크플로우

5-A → 5-B → 5-C → 5-D → 5-E → 5-F → 5-G → 5-H를 따른다. 5-F는 5-E의 서버 결과 계약으로 비교·추이 화면을 연결하는 단계다. 수치·권한 검증은 각 변경에 포함하고 5-G에서 직접 영향 범위를 한 번 확인한다. 5-B에서 결정되지 않은 정책에 의존하는 작업은 보류하고 독립적으로 승인된 작업을 진행한다.

| 단계·목적 | 선행 조건 | 주요 작업과 기존 코드 처리 | 산출물·완료 기준·검증 | 사용자 확인·승인 |
| --- | --- | --- | --- | --- |
| **5-A 기존 시스템 분석 및 기준선 확보** | 문서 검토·STEP 5 착수 승인, 실제 작업 Git 상태와 legacy SHA 확인 | 3·5절의 조사 결과를 재사용한다. `handleAdminAggregate`, `loadPairedPopulation`, `repData` 및 `rp1`~`rp9`, 기존 `admin-aggregate*.spec.mjs`와 합성 자료를 현재 기준에서 추적한다. 기준 파일을 생성하거나 덮어쓸 필요가 없다. | 기존 9종·기업명/ID 경로의 기준 수치와 검증 결과, 독립 기대값을 둘 대표 사례, 기존 차이·테스트 실패 여부를 기록한다. 해당 Playwright 모음과 기준 코드 대조. | 기능 변경이나 기준 갱신이 필요하면 차이와 영향 보고 후 승인. |
| **5-B 통계 정책·계산 기준 확정** | 5-A의 수치·모집단 및 현행 계약 확인 | 5절을 질문 목록으로 쓰고 `requirements.md`, `decisions.md`, `database-design.md`, `security-architecture.md`, `post-identity-link.md`를 대조한다. 분석별 분모는 현행 표로 보존하고 새 필터·기간·노출 계약을 설계한다. | 승인된 결정, 남은 미결정, 영향을 받는 기능을 기록한다. 합성 예로 조건·경계·분모의 예상 결과 검토. | 5절의 관련 정책 승인. 확정 변경은 기준 문서에 우선 반영. |
| **5-C 공통 대상 추출 및 복합 필터** | 5-B 대상·기간·입력 정책 확정, 허용 파일 범위 확인 | `authenticateAdmin`, `readAll`, `phaseRows`, `readOfficialCompanies`를 재사용하고 `loadPairedPopulation`의 조회 경계를 수정한다. 조직·대상 검증, 선택 ID 정리, 프로젝트 조건, 사전 A9·기간 투영, 진단 쌍 구성을 담당 분리한다. 공통 추출부가 담당할 기능만 신규 개발한다. | 정규화된 조건에서 대상·유효 진단을 일관되게 추출한다. 합성 fixture로 단독·교집합·중복·동명·경계·다중 페이지·부분 실패를 확인. | 새 스키마·인덱스·RPC·권한 변경이 필요한 경우 근거와 변경안 승인. |
| **5-D 기존 9종 연결 및 API 확장** | 5-C 결과 입력 계약과 5-B의 권한·사후 집계 정책 | `handleAdminAggregate`를 확장하고 `areaAnalysis`~`feedbackAnalysis`, 기존 모집단 판정과 오류 응답을 재사용한다. 기존 GET 호출의 호환성을 확인하고 새 조건과 조회 결과의 계약을 추가한다. 접수 플래그와 기존 최종 제출에 대한 집계 판단을 분리한다. | 조건별 9종 숫자·분모·상태와 안전한 응답. 레거시 대조, 독립 기대값, 접수 플래그 조합, 역할·조직·입력·응답 최소화 검증. | API 호환성을 깨는 변경 또는 접근 정책 변경이 필요하면 계약과 영향 범위를 승인받는다. |
| **5-E 집단 비교·기간별 성과 추이** | 5-D의 동일 집계 계약, 비교·기간 정책 확정 | 5-C의 대상 추출과 5-D의 9종을 재사용한다. 승인된 비교 집단과 기간 버킷을 구성하는 부분 및 결과 메타데이터만 개발한다. 개별 기간 안의 쌍 분석과 기간 간 지표 비교를 구분한다. | 통합·집단별·기간별 결과가 개인 자료에서 재계산되고 분모가 명시된다. 불균형한 집단 크기, 기간 경계, 교차 제출, 중첩, 빈 버킷, 공개 제한을 검증. | 비교 범위·지표·추이 기준·표시 제한 승인. |
| **5-F 관리자 통합 분석 화면** | 5-D·5-E의 결과·후보 목록 계약, 선택 UX 확정 | `api.js`, `app.js`, `admin-aggregate-view.js`, 디렉터리의 `latestSubmissions`와 기존 탭·인쇄를 재사용·수정한다. 조건 입력, 최근 제출순 후보·체크박스, 집단·기간 보기, 결과와 조건 불일치 방지를 추가한다. | 승인 조건과 인원·상태가 표시되고 기존 상세 진입·인쇄 계약이 유지된다. Chromium에서 선택·고객사 전환·응답 경합·오류·인쇄를 확인. | 새 UX와 비교 범위 확인. 기준 캡처 변경이 필요하면 변경 대상과 사유 승인 후 갱신. |
| **5-G 정확성·권한·직접 영향 회귀** | 5-C~5-F 구현 및 단계별 검증 완료 | 7절 시나리오를 실행하고 기존 mock·Chromium fixture를 활용한다. 필요한 신규 테스트만 추가한다. 실제 서버·DB와 관련한 사항은 기존 검증 근거와 새 증거를 구분한다. | 필수 항목별 기대·실제·실행 종료 상태와 제한을 기록한다. 실패는 관련 결함 수정 뒤 필요한 범위만 재검증한다. | 실제 테스트 환경 검증·DB 적용·배포·설정 변경은 각각 별도 승인. |
| **5-H 종료 검토 및 문서 정리** | 5-G 결과, 승인 여부를 포함한 잔여 사항 정리 | 8절 기록을 바탕으로 `implementation-status.md`의 영향받은 REQ 행과 필요시 집계, 결정·요구사항·개발 계획 등 핵심 문서에 이관한다. 임시 참조의 제거안을 검토한다. | 근거·미검증·STEP 6 결과 계약 및 STEP 7 이월 항목을 검토할 수 있다. 코드·테스트 결과·문서 상태를 대조한다. | STEP 종료 및 임시 문서·참조 제거 승인. Git 처리는 요청된 범위에서 별도 수행. |

## 7. 테스트 및 완료 기준

**5-A 독립 기대값 대표 사례.** 후속 테스트에 사용할 손계산 사례이며 이번 실행에서 엔진에 입력해 비교한 결과는 아니다.

| 사례 | 입력과 독립 기대값 |
| --- | --- |
| 가중 통합과 변화율 | 고객사 A 1명 영역 사전 3·사후 6, B 3명 각각 사전 9·사후 12. 전체 사전 평균 7.5, 사후 평균 10.5, 변화율 40.0%. 고객사 평균의 단순 평균 6.0·9.0과 구별한다. |
| 만족도와 결측 | 사전·사후 유효 쌍 3명, Q1·Q2가 모두 유효한 2명의 Q1이 5·3이고 나머지 1명은 Q2 누락. 만족도 인원 2, Q1 평균 4.0, 긍정 비율 50.0%. |
| 복수응답 분모 | 유효 2명 중 항목 A·B, A·C를 각각 선택하면 선택 건수 4, A는 2건. r5 TOP 비율은 50.0%, 인원 기준 비율은 100.0%다. |
| 독립 사전 모집단 | 사전 유효 제출 3명 중 d36 유효 2명, 이 중 사후 제출 1명. r8 인원 2, 짝 모집단 최대 1명. 두 명 중 한 명이 특정 보기를 선택하면 r8 비율 50.0%다. |

기존 테스트는 [admin-aggregate](../tests/live/admin-aggregate.spec.mjs)(기업명·공식 ID·역할·수치·실패), [admin-aggregate-detail](../tests/live/admin-aggregate-detail.spec.mjs)(r2·r3), [admin-aggregate-psych](../tests/live/admin-aggregate-psych.spec.mjs)(r4~r9), [admin-aggregate-print](../tests/live/admin-aggregate-print.spec.mjs)(공통 렌더러·Chromium PDF)와 [server-harness](../tests/live/server-harness.cjs)를 우선 활용한다. 현재 테스트 설정을 확인한 뒤 `npx playwright test 'tests/live/admin-aggregate.*\.spec\.mjs'`로 해당 모음을 선정한다. 서버 모의와 브라우저 비교는 실제 Supabase의 SQL·JSON·RLS 검증과 구분한다.

| 검증 항목 | 합격 근거 |
| --- | --- |
| 9종 기준선과 독립 기대값 | 동일 유효 입력에 레거시 표시값과 일치. 대표 합성 표본을 손계산 또는 독립 표로 산출해 분석별 분모·합계·평균·변화율·%p·복수응답 비율·반올림 시점·TOP와 동점 순서를 대조한다. 기대값 산출에 동일 집계 함수를 사용하지 않는다. |
| 필터와 선택 | 전체, 공식 고객사/기업명 구분, 프로젝트·유형, A9, 연도·기간, 선택 ID 각각과 복합 조건 비교. 동명 고객사·프로젝트, 복수 선택·중복 ID, 교집합 없음, 전체 선택·일부 선택·선택 없음, 페이지 넘김 후 선택, 고정 고객사에서 잘못된 조건을 포함한다. |
| A9 연결과 모집단 | 사전 A9를 같은 `participant_id`의 사후·만족도와 연결. 두 사람의 동명·동일 업종, 업종 미분류·누락·표기 차이·기타, 사전만 제출, 사후 초안, 부분 만족도, 숫자 문자열·비정상 배열·결측과 무자료를 넣어 5절의 유효 모집단과 빈 상태를 대조한다. 중복 행은 실패하며 복수 선택으로 참가자가 중복 집계되지 않는다. |
| 통합·비교·추이 | 크기가 다른 고객사·업종·프로젝트 집단에서 각각의 값과 통합값을 개인 단위 기대값으로 비교한다. 제출일/운영 기간 경계, 서로 다른 기간에 제출된 사전·사후, 빈 기간·겹치는 집단을 확인한다. 기간 집단 간 차이와 동일 개인의 대응 변화가 분리돼 표시된다. |
| 대량·실패·시점 | 100행/100 ID 페이지 경계와 여러 페이지, 마지막 빈 페이지, 중간 오류, 동시 재분류·제출을 시험한다. 후보 ID·진단·유효 인원 누락/중복과 잘린 성공 응답이 없는지 확인한다. 예상 데이터 규모·응답 시간 목표가 확정되면 조회 횟수·시간·메모리 및 DB 응답 한도를 계측한다. 실제 쿼리의 JSON 투영·성능은 승인된 합성 환경에서 별도로 확인한다. |
| 권한·최소 응답 | 조직 A/B 합성 자료와 관리자·상담사·고객사 담당자·참여자·비인증 케이스로 역할·조직·대상 검증. 타 조직 ID를 허용 ID와 섞은 요청도 차단. 응답과 인쇄본의 ID·원문·개인 점수·자유 의견 비노출, 승인된 소수 집단 기준과 반복 필터 차이 위험을 검증한다. 실제 타 조직 검증은 별도 환경 근거를 기록한다. |
| 접수·기존 기능 | 이미 제출된 로그인/무로그인 사후 합성 행을 준비하고 접수 링크·플래그 비활성 뒤에도 권한 있는 집계에서 사용되는지 확인한다. r8 독립 동작, 접수 차단, 개인 비교·디렉터리 상태, 상담사 사후 원문·비교 거부와 영향을 받는 기존 역할/UI는 `post-link-*`, `post-step4-followup-*`, `post-compare-admin-server`, `admin-directory` 등 해당 테스트만 골라 회귀한다. |
| 화면과 STEP 6 계약 | 현재 조건·선택·집계 시각이 결과와 일치하고, 오래된 요청·권한 상실·로드 오류 후 이전 결과를 인쇄할 수 없다. 기존 A4 가로 출력·PDF 검증을 활용하고, 후속 출력에서 동일 수치·기준 인원·조건 요약을 재사용할 수 있는지 확인한다. |

5-G에서는 필수 항목의 실제 실행 결과를 남긴다. 명령별 종료 코드와 개별 결과, 미수행·실패·시간 초과를 구분한다. 테스트 명령에는 시간 제한을 두며 5분을 초과할 것으로 예상되면 공통 지침에 따라 사전 보고·승인을 받는다. STEP 7의 전체 회귀 및 STEP 3·4 이월 항목은 [개발 계획](development-plan.md)에 따라 유지한다. 실환경 미검증을 완료로 표시하지 않으며, 종료 판정과 이월은 사용자 승인을 받는다.

## 8. 진행 상태 및 작업 인계 기록

작업 시작 시 이 문서의 최신 행과 공통 지침을 읽고, 브랜치·HEAD·작업 트리 및 승인 범위를 확인한다. 기록된 코드와 기존 검증은 변경된 부분부터 대조한다. 작업 끝에 실제 변경 파일, 실행 명령의 결과와 확인 수준, 결정 대기와 다음 작업을 아래에 갱신한다. 반영할 커밋이 생기면 실제 SHA를 기록하고, 과거 검증을 현재 HEAD의 재검증으로 표기하지 않는다.

STEP 5 종료 시 확정 요구사항과 결정, 구현·검증 및 미검증 근거를 `requirements.md`, `decisions.md`, `implementation-status.md`, `development-plan.md` 등 해당 핵심 문서에 이관한다. 검토 후 사용자 승인으로 임시 문서와 추가한 참조 문구를 제거하고 이력은 Git으로 보존한다.

**임시 참조 수정안.** 승인 후 `AGENTS.md`의 “개발 시작 전 확인과 작업 순서”에 다음 한 줄을 추가하는 안이다. `CLAUDE.md`는 기존 `@AGENTS.md`를 통해 같은 지침을 따르므로 별도 문구 추가가 필요 없다.

> STEP 5 작업은 [`docs/step5-workflow.md`](docs/step5-workflow.md)의 진행 상태와 검증 기준을 시작 전에 확인하고, 작업 종료 시 실제 코드·테스트 결과를 근거로 인계 표를 갱신한다.

| 단계 | 진행 상태 | 변경 파일 | 검증 결과 | 미완료·결정 대기 | 다음 작업 |
| --- | --- | --- | --- | --- | --- | --- |
| 착수 준비 · 2026-12-14 | 가이드 작성, 검토 대기 | `docs/step5-workflow.md` | Git·기준 문서·코드 정적 대조, legacy SHA-256 일치. 기능 테스트·실제 서버/DB 재검증 미실행. | STEP 4 조건부 종료 승인 대기, 문서 검토 및 STEP 5 착수 승인 대기. 원격 `main` 추가 확인 불가. | 승인 후 5-A에서 기존 모음으로 기준선 확보. |
| 5-A · 2026-12-15 | 종료(사용자 승인) | `docs/step5-workflow.md`, `docs/development-plan.md`, `docs/decisions.md`, `docs/security-architecture.md`, `docs/post-identity-link.md`, `docs/implementation-status.md` | `ac6e6f3` 집계 기준선 44 통과, 종료 코드 0, 27.6초. 레거시 비교·모집단·기업 필터·권한 모의·Chromium PDF. legacy SHA 일치. | 독립 기대값 사례의 엔진 대조, 실제 DB 수치·타 조직 경계·실인쇄·대량 동시성 미검증. | 5-B 정책 확정 기록. |
| 5-B · 2026-12-15 | 사용자 정책 확정 반영 | `docs/requirements.md`, `docs/decisions.md`, `docs/database-design.md`, `docs/security-architecture.md`, `docs/step5-workflow.md` | 요구사항 4.3.5와 본 문서 5절 대조. | 비교 지표·버킷·출력 및 감사의 후속 범위는 5절 참조. | 내부 대상 추출 구현. |
| 5-C · 2026-12-15 | 구현·로컬 검증, 5-D 대기 | `supabase/functions/_shared/admin-analysis-targets.ts`, `supabase/functions/_shared/admin-aggregate.ts`, `tests/live/admin-analysis-targets.spec.mjs`, `tests/live/server-harness.cjs`, `docs/step5-workflow.md`, `docs/implementation-status.md`, `docs/development-plan.md` | 기존 44건 전부 통과. 새 합성 테스트 최종 8 통과·0 실패·0 미실행. 명령별 내역은 아래 참조. | 실제 PostgREST 투영·RLS·조직 경계·동시 조회 시점 일관성·대량 성능 미검증. | 5-D에서 외부 집계 API 조건 전달 및 접수·기존 제출 집계 분리. |
| 5-D · 2026-12-15 | 구현·로컬 검증 | 아래 5-D 변경 파일 참조 | 기존 집계 44, 5-C 추출 8, 신규 POST 6, 로그인 접수·관리자 비교·STEP 4 후속 36건 통과. 무로그인 접수 차단 별도 2개 확인. | 무로그인 접수 전체 파일 로딩 차단. 실제 서버·DB 조회·RLS·동시성·대량 성능 및 실제 인쇄 장치 미검증. | 5-E 비교 축·기간 추이 연결 대기. |
| 5-E · 2026-12-15 | 서버 구현·로컬 검증 | 아래 5-E 변경 파일 참조 | 5-E 신규 5건과 기존 집계·인쇄·필터 58건, 총 63건 통과. | 실제 DB 권한·동시성, 대량 데이터의 응답 크기와 성능 미검증. | 5-F에서 선택 조건·집단·추이와 빈 상태를 관리자 화면에 연결. |
| 5-F · 2026-12-15 | 구현·로컬 검증. `0c60d7e` 커밋, 후보 조회 포함 v17 배포 | 아래 5-F 변경 파일 참조 | 집계·분석 대상 추출·관리자 화면·디렉터리·비교 영향 96건 통과, 종료 코드 0. | 실제 인증 API 호출·통계 수치·DB 권한·대량 후보 성능·실제 인쇄 장치·기준 캡처 영향 미검증. 사용자의 새 UX·비교 범위 확인 대기. | 5-G 직접 영향 회귀·권한 검증 |
| 5-G · 2026-12-15 | 로컬 검증 완료(제품 결함 없음, 테스트 3건 추가). 실환경 검증 미완료 | `tests/live/admin-aggregate.spec.mjs` | 직접 영향 131 통과·0 실패, 종료 코드 0, 49.3초. 아래 5-G 절 참조. | 실제 인증 API·통계 수치·DB 권한·대량 성능·실제 인쇄 장치·기준 캡처 미검증. 5-G 종료 판정은 사용자 승인 대기. | 승인 후 5-H 종료 검토 |
| 5-H · 2026-12-15 | 조건부 종료(사용자 지시, `a383eaa` 검수) | `docs/development-plan.md`, `docs/decisions.md`, `docs/implementation-status.md`, `docs/step5-workflow.md` | 문서 이관만 수행, 테스트 재실행 없음. | 실제 인증 API·수치·권한·대량·인쇄는 STEP 7 필수 검증으로 이월. 임시 문서 제거는 승인 대기. | STEP 6 착수 승인 |

5-C 검증은 `a30de6c` 기준 변경 작업본에서 수행했다. `npx.cmd`는 경로 오류로 실행되지 않아 설치된 Playwright CLI를 Node로 실행했다.

- `node node_modules/playwright/cli.js test 'tests/live/admin-(aggregate.*|analysis-targets)\.spec\.mjs' --global-timeout=240000`은 33.4초, 종료 코드 1. 기존 44건 모두 통과. 신규 2건 통과·6건 실패, 미실행 0건. 합성 UUID 자리수와 VM에서 생성된 Promise의 Playwright matcher 호환을 신규 테스트 코드에서 수정했다.
- `node node_modules/playwright/cli.js test 'tests/live/admin-analysis-targets\.spec\.mjs' --global-timeout=120000`은 1.5초, 종료 코드 0. 신규 8건 모두 통과. 조건별·복합 추출, 중복·미분류·빈 선택, KST 경계와 프로젝트 겹침, 215명 다중 페이지와 중간 오류, 타 조직 ID 거부를 확인했다. 수정 후 기존 44건을 재실행할 제품 코드 변경은 없었다.

**5-D 변경 및 검증 (`e0a4a16` 기준 작업본).**

- 서버 파일은 `supabase/functions/secondcareer-admin-aggregate/index.ts`, `_shared/admin-aggregate.ts`, `_shared/admin-analysis-targets.ts`, `_shared/registration-http.ts`다. 테스트는 `tests/live/admin-aggregate-post.spec.mjs`를 추가하고 기존 `admin-aggregate.spec.mjs`, `admin-aggregate-detail.spec.mjs`, `admin-aggregate-psych.spec.mjs`, `admin-aggregate-print.spec.mjs`에서 접수 플래그와 POST 관련 기대를 갱신했다. 상태는 `docs/step5-workflow.md`, `docs/implementation-status.md`, `docs/development-plan.md`에 반영했다.
- `node node_modules/playwright/cli.js test 'tests/live/(admin-(aggregate.*|analysis-targets)|post-(draft-server|compare-admin-server|step4-followup-server))\.spec\.mjs' --global-timeout=240000 --reporter=dot`은 93 통과·1 실패, 36.8초, 종료 코드 1. 기존 테스트의 POST 405 기대를 미허용 본문 400으로 고친 뒤 해당 테스트의 재실행은 1 통과, 종료 코드 0이다. 실행한 94개 항목은 최종 모두 통과했다. 신규 POST에서 9종의 손계산 기대값, 복합·빈 조건, 1명 집단, 권한, 네 가지 접수 플래그 조합을 검증했다.
- `post-link-server.spec.mjs` 포함 명령은 esbuild의 상위 디렉터리 접근 제한으로 테스트 로딩 중 종료 코드 1이었다. 별도 로컬 모의에서 실제 무로그인 접수 서비스의 플래그 꺼짐과 시크릿 누락 두 경우에 모두 503이며 DB 호출이 없는 것을 확인했다. `git diff --check`와 legacy SHA-256도 확인했다.

**5-E 변경 및 검증 (`5b6f759` 기준 작업본).**

- 서버는 `supabase/functions/secondcareer-admin-aggregate/index.ts`, `supabase/functions/_shared/admin-aggregate.ts`, `supabase/functions/_shared/admin-analysis-targets.ts`, 신규 `supabase/functions/_shared/admin-analysis-periods.ts`를 변경했다. 직접 영향 테스트는 `tests/live/admin-aggregate-post.spec.mjs`에 추가했다. 진행과 구현 근거는 `docs/step5-workflow.md`, `docs/development-plan.md`, `docs/implementation-status.md`에 반영했다.
- `node node_modules/playwright/cli.js test 'tests/live/admin-(aggregate.*|analysis-targets)\.spec\.mjs' --global-timeout=240000 --reporter=dot`은 27.9초, 종료 코드 0, 63 통과·0 실패·0 미실행이다. 동명 공식 고객사, 크기가 다른 집단의 손계산 기대값과 9종 결과, 미분류·빈 집단, KST 기간 경계, 사업기간 중첩, 타 조직 차단과 기존 GET·POST·인쇄 호환을 확인했다. 실제 Supabase 및 대량 환경은 미검증이다.

**5-F 변경 및 검증 (`92b3779` 기준 미커밋 작업본, Codex 중단 후 Claude Code가 인계·완료).**

- 인계 시점: Codex가 구현을 거의 끝낸 상태였고 새 코드는 보존했다. 클라이언트는 `src/live/admin-analysis-view.js`(신규: 조건 입력, 후보 25명 단위 목록·체크박스, 집단·기간 표, 항목 탭, 인쇄 연결, 응답·조건 불일치 검사, 실행 번호로 오래된 응답 폐기), `src/live/api.js`(`adminAnalysis`), `src/live/app.js`(조직·고객사 화면 연결, 고객사 전환·탭 이동·로그아웃 시 상태 폐기), `src/live/admin-aggregate-view.js`(공용 `tabParts`, 분석 라벨·조건 인쇄 메타)를 변경했다. 서버는 `secondcareer-admin-aggregate/index.ts`에 `POST ?view=candidates`(관리자 전용, 후보 ID·이름·사전 제출일·공식 고객사·프로젝트 목록만 반환, `participantIds`·비교·추이 거부)와 `_shared/admin-analysis-targets.ts`의 후보 투영을 추가했다. 계산식·기존 응답 계약은 변경하지 않았다.
- 인계 후 추가: 서버 후보 조회 테스트 2건(`tests/live/admin-aggregate-post.spec.mjs`: 범위·필터·건수 일치·응답 최소화, 역할·요청 형식·타 조직 차단)과 후보 조회 실패 화면 테스트 1건(`tests/live/admin-aggregate.spec.mjs`). Codex가 작성한 화면 테스트 3건(복합 선택·집단·추이·인쇄, 오래된 응답 폐기, 고객사 전환 중 요청 폐기)은 그대로 유지했다.
- `node node_modules/@playwright/test/cli.js test 'tests/live/admin-(aggregate.*|analysis-targets|directory.*|company.*)\.spec\.mjs' tests/live/post-compare-admin-server.spec.mjs --reporter=dot`은 96 통과·0 실패·0 미실행, 46.6초, 종료 코드 0. legacy SHA-256 일치.
- 한계: 이 절의 검증은 로컬 모의 서버 기준이다. 실제 Supabase 호출·배포는 하지 않았다. 배포 이력은 아래 5-G 절 참조. 화면 기준 캡처(`test:visual`)는 실행하지 않았으며 신규 화면만 추가해 기존 캡처 변경은 없다고 보지만 확인하지 않았다.

**배포 이력(ChatGPT 보고, 이 세션에서 직접 확인하지 않음).** 5-E까지의 통계 백엔드는 `92b3779` 기준 `secondcareer-admin-aggregate` v16으로 배포되었고 배포 소스 18개 파일의 일치를 확인했다. 5-F의 후보 조회(`?view=candidates`)를 포함한 `0c60d7e` 기준 v17이 배포되었고, 배포 소스 18개 파일의 GitHub 원본 일치와 기존 DB 구조·사후 링크 차단 제약 유지를 확인했다. 실제 인증 API 호출과 통계 수치 검증은 아직 수행되지 않았다.

**5-G 검증 (`0c60d7e` 기준 작업본).**

- 7절 항목과 기존 테스트를 대조해 누락된 것만 보충했다. 기존 근거: 9종 기준선·독립 기대값(5-A·5-D), 복합 필터·동명·중복·교집합 없음·고정 고객사 오류·A9 모집단(5-C·5-D), 집단·기간·경계·중첩(5-E), 역할·타 조직·최소 응답과 후보 조회 권한(5-D~5-F), 접수 플래그 조합(5-D), 오래된 응답·고객사 전환·오류(5-F).
- 신규 3건은 `tests/live/admin-aggregate.spec.mjs`에 추가했다. (1) 130명 후보(서버 100행 페이지 경계, 화면 6쪽)에서 쪽 이동 후 선택 유지, 선택 2명이 분석 대상 2명과 일치, 필터 변경 시 선택 초기화, 선택 없음은 0명 분석, 전체 대상은 129명(프로젝트 없는 1명은 유형 필터에서 제외). (2) 빈 후보·0명 분석과 인쇄가 NaN·undefined 없이 표시되고, 분석 중 관리자 권한을 잃으면 응답이 거부되어 이전 결과와 인쇄본이 제거됨. (3) 조건 적용 인쇄가 조건 요약·기준 인원을 담고 이름·전화번호를 담지 않으며 A4 인쇄 폭을 넘지 않고 PDF 9쪽 이상으로 생성됨. 첫 실행의 2건 실패(위 (1)·(3))는 테스트 기대값 오류(129명, 사전진단 완료자 0명)였고 제품 코드는 변경하지 않았다.
- `node node_modules/@playwright/test/cli.js test 'tests/live/(admin-(aggregate.*|analysis-targets|directory.*|company.*)|post-(draft-server|compare-admin-server|step4-followup-server))\.spec\.mjs' --reporter=dot`은 131 통과·0 실패·0 미실행, 49.3초, 종료 코드 0. legacy SHA-256 일치.
- 미수행: `post-link-server` 포함 명령(esbuild 상위 디렉터리 제한으로 로딩 불가, 5-D 기록과 동일), `test:visual` 캡처, 실제 서버·DB·인쇄 장치. 한 번에 약 1,700명을 넘게 직접 선택하면 요청 본문 64 KiB 제한으로 400이 되며 화면에 오류가 표시된다(대량 선택 UX는 미결정).

**5-F UX 보완 (5-G 이후, `0c60d7e` 기준 미커밋 작업본).**

- 변경 파일: `src/live/admin-analysis-view.js`, `src/live/app.js`(변경 이벤트·포커스 복원), `src/live/admin-aggregate-view.js`(인쇄 기준 인원 문구), `tests/live/admin-aggregate.spec.mjs`, `tests/live/admin-aggregate-print.spec.mjs`. 서버 API·필터 정책·계산식·권한·인쇄 구조는 변경하지 않았다.
- 내용: (1) 다중 선택 `select multiple`을 분류별 체크박스 목록으로 교체(분류별 "N개 선택/전체" 표시). (2) 현재 조건 요약과 "조건 초기화"(조건·분석 방식·선택·검색 초기화 후 후보 재조회). (3) 분석 방식을 "필터 결과 전체 분석"/"직접 선택한 내담자만 분석" 라디오로 구분하고 이번 분석 대상 인원을 표시. 내담자를 체크하거나 현재 페이지를 선택하면 직접 선택 방식으로 전환된다. (4) 이름 검색(Enter, 서버 조건과 무관, 선택 유지), 현재 페이지(검색 결과 기준) 전체 선택·선택 해제. (5) 문구: 결과 요약을 "분석 대상 · 사전·사후 대응 · 만족도 · 8번 유효 모집단"으로 분리하고 8번 유효 모집단이 분석 대상 수와 다를 수 있다는 설명을 추가. 인쇄 기준 인원의 "사전진단 완료자 N명"을 "8번 유효 사전진단 N명"으로 바꾸고 분석 인쇄에는 "분석 대상 N명"을 앞에 추가. 8번 본문 Base 문구와 인쇄 분석 조건 문구는 유지했다.
- 검증: 위 5-G와 같은 명령이 132 통과·0 실패, 51.2초. 신규 UX 테스트 1건(체크박스·요약·초기화·방식·검색·쪽 선택·모집단 문구·인쇄). 기존 테스트는 체크박스·라디오 조작과 인쇄 문구 변경에 맞게 갱신했다. 시각 캡처·실제 브라우저 수동 확인·실제 서버는 미실행. 운영 반영에는 프런트엔드 배포가 필요하며 서버 함수 변경은 없다.

**5-G 최종 UX 보완 (`0c60d7e` 기준 미커밋 작업본).**

- 변경: (1) 모집단 명칭 통일. 화면·인쇄 모두 "8번 유효 사전진단"을 쓴다. 8번 Base를 "8번 유효 사전진단 응답자(n=)", 빈 상태를 "8번 분석에 유효한 사전진단 응답자가 아직 없습니다."로 바꾸고, 인쇄 기준 인원은 "사전 제출 N명 · 8번 유효 사전진단 M명"(N=유효 M명+제외 건수)으로, 조건별 분석 요약은 "8번 유효 사전진단 M명 (사전 제출 N명 중)"으로 표기한다. 계산·분모는 그대로다. (2) 인쇄 버튼을 "통합보고서 9종 전체 인쇄"(기존 통계)와 "통합보고서 9종 인쇄"(조건별)로 바꿨다. 출력 구조는 같다. (3) KST 통일: `admin-directory-view.js`에 `kstDay`를 추가해 기존 `Asia/Seoul` 기준을 재사용하고, 상담사 목록의 사전·사후 제출일(`counselor-view.js`)과 사전·사후 비교 머리글(`compare-view.js`)의 UTC `slice(0,10)`를 대체했다. 관리자 디렉터리·후보 표는 기존 `submittedDate`(KST)를 그대로 쓴다. 날짜만 있는 값(`preDate`)은 그대로 둔다.
- 검증: 신규 `tests/live/kst-date.spec.mjs` 3건(14:59:59Z→당일, 15:00:00Z→다음 날, 연말 경계, +09:00 입력, 잘못된 입력, 비교 머리글). 첫 실행에서 숫자 입력이 1970-01-01로 처리되는 결함을 발견해 문자열만 받도록 수정했다. `node node_modules/@playwright/test/cli.js test 'tests/live/(kst-date|counselor-ux|post-survey|post-compare.*|admin-(aggregate.*|analysis-targets|directory.*|company.*)|post-(draft-server|step4-followup-server))\.spec\.mjs' --reporter=dot`은 185 통과·0 실패, 1.7분, 종료 코드 0. 기존 테스트의 버튼 이름·모집단 문구 기대값을 새 문구에 맞게 갱신했다.
- 미검증: 상담사 목록 셀의 날짜를 KST 경계값으로 직접 렌더링한 테스트는 없다(함수 단위와 비교 머리글만 검증). 시각 캡처, 실제 서버는 미실행.

**실제 관리자 화면 검증 안내(실환경 검증 전 준비).** 접속 주소는 이 저장소에 기록되어 있지 않아 ChatGPT·사용자가 배포 환경의 프런트엔드 주소를 확정해야 한다. 프런트엔드가 `92b3779`·`0c60d7e` 이후 변경(5-F·UX 보완)을 포함해 배포되어야 하고, 서버는 v17이다. 합성 데이터 테스트 프로젝트 전용 빌드는 `VITE_SP_ENV`·`VITE_SP_TEST_*` 설정(`src/live/api.js`)을 사용한다. 로컬 확인은 `npm run dev`에서 `?entry` 없는 기본 경로(관리자 로그인 화면)를 연다.

| 순서 | 경로·조작 | 확인 항목 |
| --- | --- | --- |
| 1 | 관리자 계정 로그인 → 통합 분석보고서 → "통합 분석보고서 열기" | 응답 200, 기준 인원 문구가 "사전 제출 N명 · 8번 유효 사전진단 M명"이고 8번 Base가 M과 일치 |
| 2 | 조직 전체 vs 고객사 선택 | 고객사 합계가 조직 합계와 모순되지 않음. 공식 고객사 ID 경로 |
| 3 | "조건별 통합 분석" → 후보 조회 | 후보 수 = 분석 대상 수, 최근 제출순, 날짜가 KST |
| 4 | 체크박스 필터·선택 방식·이름 검색·쪽 선택 | 선택 인원과 분석 대상 일치, 초기화 동작 |
| 5 | 집단 비교·기간 추이 | 집단·기간별 인원이 개인 단위 수작업 합과 일치 |
| 6 | "통합보고서 9종 인쇄" → PDF 저장 | 9종, A4 가로, 조건 요약·집계 시각, 이름·연락처·자유 의견 원문 없음 |
| 7 | 상담사·참여자·고객사 담당자 계정 | 통합 분석 요청이 403/비노출, 상담사 목록·비교 날짜가 KST |
| 8 | 합성 데이터 수치 대조 | 5-A 독립 기대값 사례와 동일 입력의 서버 결과 비교 |

**5-G UX 후속 보완 (`9188f17` 검수 반영, 미커밋 작업본).** 고객사별 통계 요약(`admin-aggregate-view.js`)을 "사전 제출 N명 · 8번 유효 사전진단 M명"으로, 조건별 집단·기간 표 머리글(`admin-analysis-view.js`)을 "기준 인원 (8번 유효 사전진단 / 사전·사후 대응 / 만족도)"로 바꿨다. `tests/live/counselor-ux.spec.mjs`에 사전 2026-11-30T15:30Z→2026-12-01, 사후 2026-12-31T16:00Z→2027-01-01 표시 사례를 추가했다. `counselor-ux|admin-aggregate.*|kst-date` 82건 통과·0 실패, 47.3초, 종료 코드 0(이전 185건 검증은 변경되지 않은 범위에 재사용). STEP 6 이관 목록은 `development-plan.md`에 보존했다. 실제 서버·시각 캡처 미검증.

**5-H 종료 검토와 임시 문서 제거안.** 핵심 문서로 이관한 내용: 정책(`requirements.md` 4.3.5, 기존), 결정(`decisions.md` 1.10), 구현·근거(`implementation-status.md` REQ-A-006, `development-plan.md` STEP 5 범위), 이월 검증(`development-plan.md` 2절), STEP 6 UX 목록(`development-plan.md` 1절). 승인 후 제거 제안(이번에는 삭제하지 않음): (1) `docs/step5-workflow.md` 삭제 — 단, 5-A 기준선·독립 기대값 사례·8단계 확인표는 STEP 7 검증에 필요하므로 삭제 전에 `development-plan.md` 2절 또는 별도 검증 문서로 옮길 것. (2) `AGENTS.md` "개발 시작 전 확인과 작업 순서"에 추가했던 STEP 5 참조 한 줄이 있다면 제거(현재 파일에는 해당 줄이 없는 것으로 확인). (3) `development-plan.md`·`implementation-status.md`의 `step5-workflow.md` 링크를 이력(Git) 참조로 교체. 이력은 Git에 남는다.
