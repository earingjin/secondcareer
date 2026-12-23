// 서버 계산 코드 대 정답표 직접 대조. 브라우저와 legacy 를 쓰지 않는다(Node 에서 서버 엔진을 번들해 직접 호출).
// 대상: supabase/functions/secondcareer-assessment/js 의 환산(toScore)·판정(gradeOf)·코멘트 영역·computeResult.
// 정답: tests/golden/data (legacy 에서 만든 정답표). 환산식·판정 경계·영역 선택이 바뀌면 여기서 실패한다.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const SERVER = path.join(root, 'supabase/functions/secondcareer-assessment/js');
const DATA = path.join(here, 'data');
const read = n => fs.readFileSync(path.join(DATA, n));
const unz = n => JSON.parse(zlib.gunzipSync(read(n)).toString());

// 같은 범위 수집 규칙(tests/golden/collect.mjs 의 수집 범위일 뿐 계산 규칙이 아니다)
const NA = 5, LO = 3, HI = 15, Y = 2026, PRE_DATE = '2026-06-15';
const tri = s => { const b = Math.floor(s / 3), r = s - b * 3; return [b + (r > 0 ? 1 : 0), b + (r > 1 ? 1 : 0), b]; };
const mk = rs => { const a = []; rs.forEach(s => a.push(...tri(s))); return a; };

let E;
test.beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: "export * from './02-eval-config.js';export * from './04-util.js';export * from './05-engine.js';export {OPT} from './03-options.js';",
      resolveDir: SERVER, loader: 'js',
    },
    bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent',
  });
  const code = out.outputFiles[0].text;
  E = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
});

test('환산·판정: 영역 5 × 원점수 13 이 정답표와 같다', () => {
  const want = JSON.parse(read('conversion.json'));
  const rows = [];
  for (let ai = 0; ai < NA; ai++) for (let raw = LO; raw <= HI; raw++) {
    const o = { area: ai, raw, score: E.toScore(raw), gradeOf: E.gradeOf(ai, raw), gradeUnsure: E.gradeUnsure(ai, raw), gradeTxt: E.gradeTxt(ai, raw), bySet: {} };
    for (const k of Object.keys(E.GRADE_SETS)) o.bySet[k] = E.gradeBy(k, ai, raw);
    rows.push(o);
  }
  expect(rows).toEqual(want.rows);
  expect(E.areaScores(mk([LO, 5, 8, 11, HI]))).toEqual([0, 16.7, 41.7, 66.7, 100]);
});

test('판정 설정값(비교군·판정 구간·등급명)이 정답표와 같다', () => {
  const s = JSON.parse(read('conversion.json')).settings;
  expect(E.ACTIVE_GRADE).toBe(s.ACTIVE_GRADE);
  expect(E.ACTIVE_COMPARE).toBe(s.ACTIVE_COMPARE);
  expect(E.REF_AVG).toEqual(s.REF_AVG);
  expect(E.GRADE_NAMES).toEqual(s.GRADE_NAMES);
  expect(JSON.parse(JSON.stringify(E.GRADE_SETS))).toEqual(s.gradeSets);
  expect(JSON.parse(JSON.stringify(E.COMPARE_SETS))).toEqual(s.compareSets);
});

test('코멘트 대상 영역 371,293 조합', () => {
  const want = unz('comment-area.json.gz');
  let s = '';
  for (let a = LO; a <= HI; a++) for (let b = LO; b <= HI; b++) for (let c = LO; c <= HI; c++) for (let d = LO; d <= HI; d++) for (let e = LO; e <= HI; e++) s += E.commentArea(mk([a, b, c, d, e]));
  expect(s.length).toBe(want.count);
  let first = -1; for (let i = 0; i < want.digits.length; i++) if (s[i] !== want.digits[i]) { first = i; break; }
  expect(first, '어긋난 첫 조합 번호').toBe(-1);
});

test('computeResult 무작위 선택 전수(연령대 × 13번 × 영역, 호출 순서·결과 문구 포함)', () => {
  const want = unz('compute-result.json.gz');
  const bands = [null, 25, 35, 45, 55, 65];
  const b13 = [null, ...E.OPT['goal.b13']];
  const cases = {}, seqs = {}; let total = 0;
  for (const age of bands) for (const g of b13) for (let ai = 0; ai < NA; ai++) {
    const rs = [HI, HI, HI, HI, HI]; rs[ai] = LO;
    const p = { pre: mk(rs), preDate: PRE_DATE, reg: age == null ? {} : { birth: String(Y - age) }, goal: g == null ? {} : { b13: [g, '__2순위__'] } };
    const log = []; E.computeResult(p, n => { log.push(n); return 0; });
    const ctx = (age == null ? '-' : age) + '|' + (g == null ? '-' : E.OPT['goal.b13'].indexOf(g)) + '|' + ai;
    seqs[ctx] = log;
    const list = []; const idx = log.map(() => 0);
    for (;;) {
      let k = 0;
      const r = E.computeResult(p, () => idx[k++]);
      delete r.at;
      list.push(JSON.stringify(r));
      let j = log.length - 1;
      while (j >= 0 && ++idx[j] >= log[j]) { idx[j] = 0; j--; }
      if (j < 0) break;
    }
    cases[ctx] = list; total += list.length;
  }
  expect(total).toBe(want.total);
  expect(seqs).toEqual(want.pickSeq);
  const bad = Object.keys(want.cases).filter(k => { const a = cases[k], b = want.cases[k]; return !a || a.length !== b.length || a.some((v, i) => v !== b[i]); });
  expect(bad, '결과가 다른 조건').toEqual([]);
});

test('연령대 경계와 13번 1순위 분류', () => {
  const want = JSON.parse(read('boundaries.json'));
  const ab = []; for (let a = -5; a <= 110; a++) ab.push([a, E.ageBand(a)]);
  expect(ab).toEqual(want.ageBand);
  // 출생연도 기준 연령대: 응답일이 있는 항목만 비교한다(응답일이 없으면 실행 시각을 쓰므로 정답표 시계에 묶인다).
  for (const w of want.byBirth.filter(x => x.preDate)) {
    const r = E.computeResult({ pre: Array(15).fill(3), preDate: w.preDate, reg: w.birth === '(undefined)' ? {} : { birth: w.birth }, goal: {} }, () => 0);
    expect({ band: r.kw.age ? r.kw.age.band : null, age: r.kw.age ? r.kw.age.code : null }, `${w.birth}/${w.preDate}`).toEqual({ band: w.band, age: w.age });
  }
  const goals = [];
  const cand = [...E.OPT['goal.b13'], '', '없는 보기', undefined];
  for (const g of cand) for (const second of [undefined, E.OPT['goal.b13'][3]]) {
    const b = g === undefined ? [] : [g]; if (second !== undefined) b.push(second);
    const r = E.computeResult({ pre: Array(15).fill(3), preDate: PRE_DATE, reg: { birth: '1966' }, goal: { b13: b } }, () => 0);
    goals.push({ b13: b, group: r.kw.goal ? r.kw.goal.group : null, code: r.kw.goal ? r.kw.goal.code : null });
  }
  expect(goals).toEqual(want.goalClass);
});

test('진단일 today(): 한국시간(KST) 날짜 경계', () => {
  const real = Date.now;
  try {
    const at = iso => { Date.now = () => Date.parse(iso); return E.today(); };
    expect(at('2026-12-31T14:59:59Z')).toBe('2026-12-31');
    expect(at('2026-12-31T15:00:00Z')).toBe('2027-01-01');
  } finally { Date.now = real; }
});
