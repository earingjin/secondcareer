// 빠른 검사: 서버 계산·권한·로그인 검사만 실행한다(화면 테스트·legacy 대조·캡처 제외).
// 작업 중 서버·권한·계산 변경을 확인하는 용도이며 전체 회귀(npm run test:all)를 대신하지 않는다.
// 추가 인자는 playwright 에 그대로 전달한다. 예: npm run test:quick -- --grep "temp-password"
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const live = name => `tests/live/${name}.spec.mjs`;

// 1) 파일 전체가 서버 검사인 파일
const WHOLE = [
  // 서버 계산 코드(secondcareer-assessment)를 정답표와 직접 대조(브라우저·legacy 미사용)와 계정 운영
  'tests/golden/server-engine.spec.mjs', 'tests/golden/server-recompute.spec.mjs', 'tests/golden/server-contract.spec.mjs', 'tests/admin/account-operations.spec.mjs',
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
  // 로그인(계정 조회 실패·CORS 대체 경로, 브라우저 1개 파일)
  live('login-fallback'),
];

// 2) 화면 테스트와 서버 검사가 섞인 파일(admin-report·admin-directory·admin-aggregate 등)에서는
//    최상위에서 page·browser 를 받지 않는 테스트(`test('…',async()=>{`)만 파일:줄 로 골라 넣는다.
//    줄 번호는 실행 때마다 파일에서 읽으므로 테스트가 추가·이동해도 어긋나지 않는다.
//    들여쓴 test(describe 안, 화면 테스트)와 page 를 받는 테스트는 넣지 않는다.
const wholeSet = new Set(WHOLE);
const NO_FIXTURE = /^test\(.*,\s*async\s*\(\s*\)\s*=>\s*\{|^test\(.*,\s*\(\s*\)\s*=>\s*\{/;
const picked = [];
for (const f of fs.readdirSync(path.join(root, 'tests/live')).filter(f => f.endsWith('.spec.mjs')).sort()) {
  const rel = `tests/live/${f}`;
  if (wholeSet.has(rel)) continue;
  fs.readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/).forEach((line, i) => { if (NO_FIXTURE.test(line)) picked.push(`${rel}:${i + 1}`); });
}
// 제외: tests/golden/golden.spec.mjs·tests/contract 는 legacy 를 브라우저로 열어 정답표 자체를 검증하므로 test:all 에서만 실행한다.

const r = spawnSync('npx', ['playwright', 'test', ...WHOLE, ...picked, '--workers=2', '--fully-parallel', ...process.argv.slice(2)], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
