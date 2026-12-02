# 2026-11-25 추가 요구사항 개발 계획

기준: `7e74e71a27d547c3ef2473443baa1f24151535eb`. 이 문서는 단계별 방향이며 후속 단계의 구현·DB 변경·배포 승인이 아니다. 각 단계는 사용자 지시와 승인 범위에서 수행한다. 요구사항과 미확정 정책은 `requirements.md`, 결정 이력은 `decisions.md`를 따른다.

## 역할 분담

- ChatGPT: GitHub 코드 분석·설계·검수.
- Codex: 승인된 범위의 제한된 구현·관련 테스트·Git 작업.
- 사용자: 주요 의사결정 및 승인.

## 단계

1. **STEP 0 요구사항 확정:** 11월 25일 회의 방향과 미확정 정책을 문서화하고 필요한 결정을 받는다.
2. **STEP 1 기존 시스템 검증:** 기준 코드의 재사용 후보와 동작·권한·데이터 상태를 필요한 범위에서 검증한다. 운영 검증은 별도 승인한다.
3. **STEP 2 데이터 구조:** 기존 participant_id 연결, 고객사·프로젝트·링크와 분석 데이터 계약을 설계한다. 미확정 식별 정책을 먼저 결정하고 DB 변경은 별도 승인한다.
4. **STEP 3 링크 및 관리자 운영:** 사전·사후 링크 생성·명칭·관리와 기존 검색·분류·개별 배정을 검토하고 프로젝트 유형을 반영한다.
5. **STEP 4 사후진단·권한:** 사전·사후 매칭과 입력 중복 최소화, 기존 문항·검증 재사용, 관리자와 상담사의 서버·DB 권한 제한을 구현·검증한다.
6. **STEP 5 통합 분석:** 기업·A9 업종·프로젝트 유형·기간별 필터 및 추이, 대상 선택과 기존 분석 9종 및 유효 모집단 보존을 검증한다.
7. **STEP 6 보고서·일괄등록·UX:** 통합 A4 가로 출력·PDF 저장, 개인 데이터 추출, 상담사 엑셀 일괄등록과 사용자 흐름을 다룬다. 개인 결과물 1·3·5쪽을 유지한다.
8. **STEP 7 통합 검증:** 승인된 기능·권한·회귀·출력 검증을 수행하고 미검증 사항을 기록한다.
9. **STEP 8 운영 반영:** 별도 승인 후 DB·서버 배포 및 운영 검증을 진행한다.

## 기준 코드 분석과 후속 확인

사용자가 제공한 GitHub 정적 분석에 따르면 `src/main.js`는 `entry=pre`만 무로그인 진입하고, `admin-public-intake-links.js`의 링크 조회·상태·복사와 서버 GET을 재사용 검토할 수 있다. 신규 사전 제출 SQL은 고객사·상담사 미지정이다. 관리자 목록의 `isPending`, `isUnclassified`, `latestSubmissions`, `filterParticipants`, 상담사 발급 `api.issueCounselor`, 고객사 등록·수정이 운영 확장 후보다.

기존 `survey-view.js`, `sat-defs.js`, 서버의 `cleanSat`, `cleanAnswers`와 사후 저장을 재사용 검토한다. 현재 assessment compare 경로는 상담사에 결과를 반환하므로 권한 변경이 필요하다. `compare-view.js`의 관리자 재사용 및 ID·비밀번호 기반 `assessment-notice.js` 변경을 검토한다. A9는 `src/js/00-question-defs.js`에 정의되어 있고 `_shared/admin-aggregate.ts`의 `loadPairedPopulation` 확장 시 기존 분석 함수 9종을 보존한다. `admin-aggregate-print.css`는 현재 A4 세로 기준이다. `proposals`의 `post-submit.sql` 등 운영 적용 여부는 미검증이다. 이번 문서 작업은 이 분석을 재검증하지 않았다.
