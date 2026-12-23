// 빠른 검사: 서버 계산·권한·로그인 검사만 실행한다(브라우저 화면 테스트·캡처 제외).
// 작업 중 서버·권한·계산 변경을 확인하는 용도이며 전체 회귀(npm run test:all)를 대신하지 않는다.
// 추가 인자는 playwright 에 그대로 전달한다. 예: npm run test:quick -- --grep "temp-password"
import { spawnSync } from 'node:child_process';

const live = name => `tests/live/${name}.spec.mjs`;
const FILES = [
  // 계산 정답표·계약·계정 운영(합성 데이터, 대상 기본값 legacy)
  'tests/golden', 'tests/contract', 'tests/admin',
  // 서버 함수 계산·권한(서버 모의 하네스, 브라우저 미사용)
  ...[
    'admin-companies-server', 'admin-progress-server', 'admin-unlinked-link-server', 'admin-unlinked-server',
    'admin-aggregate-post', 'admin-analysis-targets', 'business-closure-server', 'company-assignment-sql-review',
    'company-counselors-server', 'company-link-server', 'company-manager-progress-server', 'company-managers-server',
    'counselor-details-server', 'counselor-lifecycle-server', 'counselor-password-reissue-server',
    'counselor-registration-server', 'counselor-temp-password-server', 'post-compare-admin-server',
    'post-draft-server', 'post-link-server', 'post-step4-followup-server', 'project-first-server',
    'public-intake', 'registration-server', 'retired-workflows', 'kst-date',
  ].map(live),
  // 로그인(계정 조회 실패·CORS 대체 경로)
  live('login-fallback'),
];
// 제외: assessment-notice-server 는 이름과 달리 브라우저를 띄우므로 test:all 에서만 실행한다.

const r = spawnSync('npx', ['playwright', 'test', ...FILES, '--workers=2', '--fully-parallel', ...process.argv.slice(2)], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
