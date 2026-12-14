# 세컨플래닝 리팩토링

세컨플래닝 진단과 운영 기능을 개발하는 저장소다. `legacy/index.original.html`은 계산과 디자인의 비교 기준이다. 작업 범위와 변경 절차는 `AGENTS.md`를 따른다.

## 공개 저장소와 로컬 설정
사용자 결정에 따라 이 저장소를 공개로 유지한다. 테스트에는 합성 데이터를 사용한다. `.env.local`, 서버 키, 비밀번호 및 실제 개인정보는 Git에 포함하지 않는다. 보안 원칙은 `docs/security-architecture.md`를 따른다.

## 시작하기
Node 버전은 `.nvmrc`를 따른다(24).
```powershell
npm ci
npx playwright install chromium    # 한 번만
npm run build
```
- 개발 서버: `npm run dev` / 빌드: `npm run build` / 미리보기: `npm run preview`
- 기준 파일(legacy) 대상 확인: `npm test`
- 그 밖의 명령과 사용법은 `AGENTS.md`의 "테스트 실행"에 있다.

## 문서 위치
| 문서 | 내용 |
|---|---|
| `AGENTS.md` | 작업 규칙(절대 규칙, 단계, 테스트 실행). 도구와 상관없이 가장 먼저 읽는다. `CLAUDE.md`는 이 파일을 가져오기만 한다 |
| `docs/requirements.md` | 확정 요구사항과 수용 기준 |
| `docs/1125-development-plan.md` | 현재 STEP 진행 상태와 후속 개발 범위 |
| `docs/implementation-status.md` | 요구사항별 구현·검증 상태 |
| `docs/step-3d-integration-verification.md` | STEP 3-D 실행 결과와 미검증 항목 |
| `docs/단계3b-지시서.md` | 레거시 리팩토링 단계 3b 이력 |
| `docs/decisions.md` | 결정 기록, 미결정 항목, 보존 중인 특이점, 리팩토링 후 별도 판단 목록 |
| `docs/문구-변경-절차.md` | 코멘트·키워드 문구를 바꾸는 절차(기획자 주의 포함) |
| `docs/단계3a-결과.md`, `docs/단계3a0-프로브-결과.md`, `docs/단계3-전역-핸들러-조사.md` | 단계 3 준비 조사와 결과 |
| `docs/변조-시험-최소-실행기.md` | 최소 변조 시험 6건 |

## 로컬에만 있는 것
- `tests/snapshot/baseline/img/` — 캡처 기준 이미지(저장소에 올리지 않음, 이 PC의 글꼴에 묶여 있음). 새 PC에서는 `npm run visual:update`로 legacy에서 다시 만든 뒤 `npm run test:dist -- --visual`로 비교한다.
- `node_modules/`, `dist/`, `test-results/` — 재생성 가능(`npm ci`, `npm run build`).
- 단계 태그는 `step-1a` … `step-3a`다(`git tag -l "step-*"`).
