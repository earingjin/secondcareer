// 서버 문항·문구·검증 코드 대 정답표 직접 대조. 브라우저와 legacy 를 쓰지 않는다(Node 에서 서버 코드를 번들해 직접 호출).
// 대상: supabase/functions/secondcareer-assessment 의 문항 정의, 코멘트·키워드 데이터, missing(두 벌: shared/pre-validation.ts 와 index.ts), ansText.
// 정답: tests/contract/data (legacy 에서 만든 정답표). 입력 생성은 tests/golden/missing-cases.mjs(삭제된 legacy 수집기의 같은 코드를 옮긴 것).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { missingCases, ansTextCases } from './missing-cases.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const SA = path.join(root, 'supabase/functions/secondcareer-assessment');
const DATA = path.join(root, 'tests/contract/data');
const rd = n => fs.readFileSync(path.join(DATA, n));
const want = n => JSON.parse((n.endsWith('.gz') ? zlib.gunzipSync(rd(n)) : rd(n)).toString());
// 첫 차이를 알려 주는 비교(큰 JSON 에서 읽을 수 있는 실패 메시지)
function firstDiff(a, b, p = '') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], p + '/' + k); if (d) return d; }
  }
  return `${p}: 기준=${JSON.stringify(a)?.slice(0, 160)} 현재=${JSON.stringify(b)?.slice(0, 160)}`;
}
const load = async code => import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const bundle = async (opts) => (await build({ bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', ...opts })).outputFiles[0].text;

let E, V, X; // E: 문항·엔진·데이터, V: pre-validation·report, X: index.ts 안의 missing
test.beforeAll(async () => {
  E = await load(await bundle({ stdin: { resolveDir: SA, loader: 'js', contents:
    "export * from './js/00-question-defs-module.js';export * from './js/01-areas.js';export * from './js/02-eval-config.js';export * from './js/03-options.js';export {cmtParts,setPath} from './js/05-engine.js';export * from './data/feedback-comments.js';export * from './data/feedback-keywords.js';" } }));
  V = await load(await bundle({ stdin: { resolveDir: SA, loader: 'ts', contents: "export {missing} from './shared/pre-validation.ts';export {ansText,agreed} from './shared/report.ts';" } }));
  // index.ts 의 missing 은 export 가 없다. 제품 코드를 고치지 않고, 번들할 때만 끝에 export 한 줄을 붙여 같은 함수를 꺼낸다.
  // 외부(npm:) 가져오기는 빈 모듈로 대신하고, 모듈 맨 위의 Deno.serve 는 아무것도 하지 않는 가짜로 받는다.
  const plugin = {
    name: 'index-missing',
    setup(b) {
      b.onResolve({ filter: /^(npm|jsr|https?):/ }, a => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const createClient=()=>({});', loader: 'js' }));
      b.onLoad({ filter: /secondcareer-assessment[\\/]index\.ts$/ }, a => ({ contents: fs.readFileSync(a.path, 'utf8') + '\nexport {missing as __missing};', loader: 'ts', resolveDir: path.dirname(a.path) }));
    },
  };
  globalThis.Deno = { serve() {}, env: { get() { return undefined; } } };
  try { X = await load(await bundle({ entryPoints: [path.join(SA, 'index.ts')], plugins: [plugin] })); } finally { delete globalThis.Deno; }
});

// ---------- 문항 정의 ----------
test('문항 정의: 36문항+연락처·이메일의 문구·필수·단계·보기·한도·차트 라벨·요인이 정답표와 같다', () => {
  const w = want('question-defs.json');
  const D = E.QUESTION_DEFS, byCode = Object.fromEntries(D.map(d => [d.code, d]));
  const QNO = c => (c === 'PH' || c === 'EM' ? '' : String(+c.slice(1)));
  // 요약
  expect(D.map(d => d.code).slice().sort()).toEqual(w.summary.codes.slice().sort());
  expect(D.length).toBe(w.summary.totalQ);
  expect(w.summary.codes.filter(c => QNO(c)).length).toBe(w.summary.numbered);
  expect(E.QUESTION_STEPS.map((t, i) => ({ title: t, codes: E.qdStepCodes(i) }))).toEqual(w.summary.steps);
  expect(E.qdStepCodes(3)).toEqual(w.summary.cCodes);
  expect(E.AREAS.map(a => ({ k: a.k, en: a.en }))).toEqual(w.summary.areas);
  // 문항별(코드에서 오는 값만. control·store·scaleLabels 는 수집기의 설명 상수라 비교하지 않는다)
  for (const q of w.questions) {
    const d = byCode[q.code];
    expect(d, q.code + ' 정의 있음').toBeTruthy();
    const got = { number: QNO(q.code), text: d.text.screen, required: d.required, step: d.step, stepTitle: E.QUESTION_STEPS[d.step] };
    expect(got, q.code).toEqual({ number: q.number, text: q.text, required: q.required, step: q.step, stepTitle: q.stepTitle });
    if (q.code[0] === 'C') {
      const i = +q.code.slice(1) - 17;
      expect({ factor: d.factor, factorText: d.text.report, area: E.AREAS[Math.floor(i / 3)].k }, q.code + ' 보고서').toEqual(q.report);
    }
    if (q.optionPath) {
      expect(d.path, q.code + ' 경로').toBe(q.optionPath);
      expect(d.max === undefined ? null : d.max, q.code + ' 선택 한도').toBe(q.limit);
      expect(d.options.map(o => o.screen), q.code + ' 화면 보기').toEqual(q.options.screen);
      expect(d.options.map(o => o.report), q.code + ' 저장 값').toEqual(q.options.report);
      if (q.chartLabels) expect(d.options.map(o => o.chart), q.code + ' 차트 라벨').toEqual(q.chartLabels);
      else expect(d.options.some(o => o.chart !== undefined), q.code + ' 차트 라벨 없음').toBe(false);
    }
  }
  // 파생 값: 서버가 쓰는 OPT·LIM 이 정의와 같다
  for (const q of w.questions.filter(x => x.optionPath)) {
    expect(E.OPT[q.optionPath], 'OPT ' + q.optionPath).toEqual(q.options.report);
    if (q.limit !== null) expect(E.LIM[q.optionPath], 'LIM ' + q.optionPath).toBe(q.limit);
  }
});

test('진단 15문항: 영역당 3문항 묶음의 factor·area 가 영역 구성과 어긋나지 않는다', () => {
  const cs = E.QUESTION_DEFS.filter(d => d.step === 3).sort((a, b) => a.pos - b.pos);
  expect(cs.length).toBe(E.ITEMS_PER_AREA * E.AREA_COUNT);
  expect(E.AREAS.length).toBe(E.AREA_COUNT);
  for (let g = 0; g < E.AREA_COUNT; g++) {
    const grp = cs.slice(g * E.ITEMS_PER_AREA, (g + 1) * E.ITEMS_PER_AREA);
    expect(grp.length, `묶음 ${g} 크기`).toBe(E.ITEMS_PER_AREA);
    expect([...new Set(grp.map(d => d.area))], `묶음 ${g}(${E.AREAS[g].k}) 의 area`).toEqual([g]);
  }
  expect(new Set(cs.map(d => d.factor)).size, 'factor 중복 없음').toBe(cs.length);
  expect(cs.map(d => d.code), '코드 순서 C17…C31').toEqual(Array.from({ length: cs.length }, (_, i) => 'C' + (17 + i)));
});

test('정의의 내부 불변식과 머리 주석', () => {
  const bad = [], D = E.QUESTION_DEFS, codes = D.map(d => d.code);
  if (new Set(codes).size !== codes.length) bad.push('코드 중복');
  if (codes.length !== 38) bad.push('문항 수 ' + codes.length);
  E.QUESTION_STEPS.forEach((t, s) => { const ps = D.filter(d => d.step === s).map(d => d.pos).sort((a, b) => a - b); if (ps.some((p, i) => p !== i)) bad.push('단계 ' + s + ' 순서가 0부터 연속이 아님'); });
  D.forEach(d => {
    if (typeof d.text.screen !== 'string' || !d.text.screen) bad.push(d.code + ' 화면 문구');
    if (d.path) { if (!d.options || !d.options.length) bad.push(d.code + ' 보기 없음'); d.options.forEach((o, i) => { if (typeof o.screen !== 'string' || typeof o.report !== 'string') bad.push(d.code + ' 보기 ' + i); }); }
    if (d.options && d.options.some(o => o.chart !== undefined) && d.options.some(o => o.chart === undefined)) bad.push(d.code + ' 차트 라벨 일부만 있음');
    if (d.max !== undefined && (!Number.isInteger(d.max) || d.max < 1 || d.max > d.options.length)) bad.push(d.code + ' max');
    if ((d.factor !== undefined) !== (d.text.report !== null)) bad.push(d.code + ' factor 와 보고서 문구');
  });
  expect(bad).toEqual([]);
  const head = fs.readFileSync(path.join(SA, 'js/00-question-defs.js'), 'utf8');
  expect(head).toContain('저장 값. 단계 5에서 코드 저장으로 전환하기 전까지 문구를 바꾸면 기존 응답이 어긋난다');
  expect(head).not.toMatch(/^\s*(import|export)\s/m);
});

// ---------- 코멘트·키워드 ----------
test('코멘트 전문(CMT)과 cmtParts 출력(제목/본문 분리)이 정답표와 같다', () => {
  const w = want('comments.json');
  expect(w.count).toBe(15);
  const got = {
    count: Object.keys(E.CMT).length,
    items: Object.keys(E.CMT).map(k => ({ code: k, text: E.CMT[k], parts: E.cmtParts(k),
      meta: { length: E.CMT[k].length, newlines: E.CMT[k].split('\n').length - 1, leadingSpace: /^\s/.test(E.CMT[k]), trailingSpace: /\s$/.test(E.CMT[k]), doubleSpaces: E.CMT[k].split('  ').length - 1 } })),
    edge: [['Code_Z_99'], [''], ['code_a_01'], ['toString'], ['constructor'], [undefined]].map(([c]) => { let r; try { r = E.cmtParts(c); } catch (e) { r = 'ERR ' + e.constructor.name; } return [c === undefined ? '(undefined)' : c, r]; }),
  };
  expect(firstDiff(w, got)).toBeNull();
});

test('코멘트·키워드 데이터(CMT·KW_AGE·KW_GOAL·KW_PRO·GOAL_TO_KW): 값·키 순서·배열 순서가 정답표와 같다', () => {
  const w = want('feedback-data.json');
  const g = { CMT: E.CMT, KW_AGE: E.KW_AGE, KW_GOAL: E.KW_GOAL, KW_PRO: E.KW_PRO, GOAL_TO_KW: E.GOAL_TO_KW };
  expect(w.counts).toEqual({ CMT: 15, KW_AGE: 15, KW_GOAL: 18, KW_PRO: 9, GOAL_TO_KW: 7 });
  expect({ CMT: Object.keys(g.CMT).length, KW_AGE: Object.values(g.KW_AGE).flat().length, KW_GOAL: Object.values(g.KW_GOAL).flat().length, KW_PRO: g.KW_PRO.length, GOAL_TO_KW: g.GOAL_TO_KW.length }).toEqual(w.counts);
  for (const k of Object.keys(g)) { expect(firstDiff(w[k], g[k]), k).toBeNull(); expect(JSON.stringify(g[k]), k + ' 키·배열 순서').toBe(JSON.stringify(w[k])); }
  expect({ CMT: Object.keys(g.CMT), KW_AGE: Object.keys(g.KW_AGE), KW_GOAL: Object.keys(g.KW_GOAL) }).toEqual(w.keyOrder);
});

// ---------- missing (서버 두 벌) ----------
const allCodes = () => E.QUESTION_DEFS.map(d => d.code);
const inputs = () => {
  const w = want('missing.json'), codes = want('question-defs.json').summary.codes;
  const steps = [0, 1, 2, 3, 4].map(i => ({ codes: E.qdStepCodes(i) }));
  return { w, cases: missingCases({ OPT: E.OPT, codes, steps }) };
};
// 정답표는 시계를 2026-10-26T03:00:00Z 로 고정해 만들었다(생년월일의 '미래 날짜' 판정이 오늘에 따라 달라지므로 같게 맞춘다).
const FIXED_NOW = '2026-10-26T03:00:00Z';
function withFixedClock(fn) {
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [FIXED_NOW])); } static now() { return new RealDate(FIXED_NOW).getTime(); } };
  try { return fn(); } finally { globalThis.Date = RealDate; }
}
const rec = (fn, p) => withFixedClock(() => fn(p).map(x => [x.code, x.step, x.msg]));

test('missing 입력 생성이 정답표와 같은 건수·이름·순서다(입력 규칙 증명)', () => {
  const { w, cases } = inputs();
  expect(cases.length).toBe(w.length);
  expect(cases.map(c => c.name)).toEqual(w.map(x => x.name));
  expect(new Set(allCodes())).toEqual(new Set(want('question-defs.json').summary.codes));
});

test('missing: shared/pre-validation.ts 의 결과 [코드, 단계, 문구]가 정답표와 같다', () => {
  const { w, cases } = inputs();
  const bad = cases.map((c, i) => { const got = rec(V.missing, c.p); return JSON.stringify(got) === JSON.stringify(w[i].missing) ? null : { name: c.name, got, want: w[i].missing }; }).filter(Boolean).slice(0, 3);
  expect(bad, '어긋난 사례(앞 3건)').toEqual([]);
});

test('missing: secondcareer-assessment/index.ts 안의 missing 도 정답표와 같다', () => {
  expect(typeof X.__missing).toBe('function');
  const { w, cases } = inputs();
  const bad = cases.map((c, i) => { const got = rec(X.__missing, c.p); return JSON.stringify(got) === JSON.stringify(w[i].missing) ? null : { name: c.name, got, want: w[i].missing }; }).filter(Boolean).slice(0, 3);
  expect(bad, '어긋난 사례(앞 3건)').toEqual([]);
});

// ---------- ansText ----------
test('ansText(p, code): 모든 문항의 가능한 응답값 표시가 정답표와 같다', () => {
  const w = want('anstext.json.gz'), A = {};
  for (const c of ansTextCases({ OPT: E.OPT, setPath: E.setPath })) (A[c.code] = A[c.code] || []).push([c.desc, V.ansText(c.p, c.code)]);
  expect(Object.keys(A)).toEqual(Object.keys(w));
  expect(firstDiff(w, A)).toBeNull();
});
