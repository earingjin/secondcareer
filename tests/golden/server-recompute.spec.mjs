// 서버 재계산 규칙 대 정답표 직접 대조. 브라우저와 legacy 를 쓰지 않는다(Node 에서 서버 엔진을 번들해 직접 호출).
// 대상: supabase/functions/secondcareer-assessment/js/05-engine.js 의 recomputeResultCore (상담사 수정 후 재계산).
// 규칙: 같은 영역이면 제출 때 고른 코멘트를 유지하고, 같은 연령대·같은 분류면 키워드를 유지하며, 바뀐 것만 새로 뽑는다.
// 정답: tests/golden/data/recompute.json.gz (legacy 에서 만든 정답표. 입력 생성 규칙은 tests/golden/collect.mjs 6)절과 같다).
// resultOf/resolveResult 는 서버가 호출하지 않아 이 파일의 대상이 아니다(resKey 는 computeResult 결과의 key 로 server-engine.spec 이 덮는다).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const SERVER = path.join(root, 'supabase/functions/secondcareer-assessment/js');
const want = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(here, 'data/recompute.json.gz'))).toString());

// 수집 범위(규칙 아님): 영역 5, 원점수 3~15
const NA = 5, LO = 3, HI = 15;
const tri = s => { const b = Math.floor(s / 3), r = s - b * 3; return [b + (r > 0 ? 1 : 0), b + (r > 1 ? 1 : 0), b]; };
const mk = rs => { const a = []; rs.forEach(s => a.push(...tri(s))); return a; };

let E;
const grv = globalThis.crypto.getRandomValues;
test.beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: "export * from './02-eval-config.js';export * from './05-engine.js';export {OPT} from './03-options.js';",
      resolveDir: SERVER, loader: 'js',
    },
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  });
  E = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
});
// 난수는 crypto.getRandomValues 를 대본형으로 바꿔 고정한다(서버 rint 가 이것을 쓴다). 다른 테스트에 번지지 않게 항상 되돌린다.
test.afterEach(() => { globalThis.crypto.getRandomValues = grv; });
const setQueue = q => { globalThis.crypto.getRandomValues = a => { a[0] = q.length ? q.shift() : 0; return a; }; };

const cmp = r => r ? [r.comment, r.kw.age ? r.kw.age.code : '-', r.kw.goal ? r.kw.goal.code : '-', r.kw.pro.code, r.area, r.raw.join(','), r.key].join('|') : null;
const ctxP = (age, g, ai) => {
  const rs = [HI, HI, HI, HI, HI]; rs[ai] = LO;
  return { id: '__x', pre: mk(rs), preDate: '2026-06-15', reg: age == null ? {} : { birth: String(2026 - age) }, goal: g == null ? {} : { b13: [g, '__2순위__'] }, counselor: '102' };
};
// 새로 뽑을 때 호출 순서: 연령대(있으면), 13번 분류(있으면), 인생키워드, 코멘트. 새로 뽑으면 마지막 번호가 나오게 한다.
const roleQueue = p => { const q = [], r = E.computeResult(p, () => 0); if (r.kw.age) q.push(2); if (r.kw.goal) q.push(2); q.push(8); q.push(2); return q; };
const snap = () => ({ counselor: null, generatedAt: 'stub' });

function buildRows() {
  const goals = [null, ...E.OPT['goal.b13']];
  const ctxList = []; for (const age of [null, 25, 35, 45, 55, 65]) for (const g of goals) for (let ai = 0; ai < NA; ai++) ctxList.push([age, g, ai]);
  const rows = [];
  for (const c of ctxList) { // old 없음
    const p = ctxP(...c); setQueue(roleQueue(p));
    rows.push('-|' + c.join('/') + '|' + cmp(E.recomputeResultCore(p, null, snap)));
  }
  for (const co of ctxList) for (const cn of ctxList) {
    const old = E.computeResult(ctxP(...co), () => 0);
    const p = ctxP(...cn); setQueue(roleQueue(p));
    rows.push(co.join('/') + '|' + cn.join('/') + '|' + cmp(E.recomputeResultCore(p, old, snap)));
  }
  // old 의 kw 일부가 비어 있는 경우
  const oddOld = [['age없음', o => { o.kw.age = null; }], ['goal없음', o => { o.kw.goal = null; }], ['pro없음', o => { o.kw.pro = null; }], ['kw없음', o => { o.kw = null; }]];
  for (const [nm, fn] of oddOld) for (const cn of [[45, '창업', 1], [null, null, 1]]) {
    const old = E.computeResult(ctxP(45, '창업', 1), () => 0); fn(old);
    const p = ctxP(...cn); setQueue(roleQueue(p));
    let r; try { r = cmp(E.recomputeResultCore(p, old, snap)); } catch (e) { r = 'ERR ' + e.message; }
    rows.push('odd:' + nm + '|' + cn.join('/') + '|' + r);
  }
  return rows;
}

test('평가 버전이 정답표와 같다', () => {
  expect(E.EVAL_VERSION).toBe(want.evaluationVersion);
});

test('재계산 입력 생성이 정답표와 같은 행 수·순서다(입력 규칙 증명)', () => {
  const rows = buildRows();
  expect(rows.length).toBe(want.rows.length);
  // 행의 앞부분(old조건|new조건)이 정답표와 한 줄도 어긋나지 않는다
  const head = r => r.split('|').slice(0, 2).join('|');
  const bad = rows.map((r, i) => (head(r) === head(want.rows[i]) ? -1 : i)).filter(i => i >= 0).slice(0, 5);
  expect(bad, '어긋난 행 번호(앞 5건)').toEqual([]);
});

test('recomputeResultCore: old × new 전수(코멘트·키워드 유지·재선택 규칙)가 정답표와 같다', () => {
  const rows = buildRows();
  const bad = rows.map((r, i) => (r === want.rows[i] ? null : { i, got: r, want: want.rows[i] })).filter(Boolean).slice(0, 5);
  expect(bad, '어긋난 행(앞 5건)').toEqual([]);
});

test('재계산은 계산이 끝난 뒤 스냅샷 콜백을 호출하고 평가 버전과 스냅샷을 결과에 붙인다', () => {
  const events = [];
  globalThis.crypto.getRandomValues = a => { events.push('random'); a[0] = 0; return a; };
  const p = ctxP(45, '창업', 1);
  const n = E.recomputeResultCore(p, null, () => { events.push('snapshot'); return { counselor: null, generatedAt: 'stub' }; });
  expect(events.at(-1)).toBe('snapshot');
  expect(events.filter(e => e === 'snapshot')).toHaveLength(1);
  expect(events.slice(0, -1).every(e => e === 'random')).toBe(true);
  expect(n.evaluationVersion).toBe(E.EVAL_VERSION);
  expect(n.snapshot).toEqual({ counselor: null, generatedAt: 'stub' });
});
