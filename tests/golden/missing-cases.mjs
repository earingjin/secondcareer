// 서버 계약 대조의 입력 생성기. 정답표(tests/contract/data)를 만들 때 쓴 legacy 브라우저 수집기(삭제됨, 이력은 Git)의 B절(missing)·C절(ansText) 입력 생성 코드를 그대로 옮겼다.
// 입력만 만든다(출력 계산은 호출하는 쪽이 서버 함수로 한다). emptyP 는 삭제한 데모(src/prototype.js)의 같은 이름 함수와 같은 모양이다(created 는 계산에 쓰이지 않아 뺐다).
const ITEM_COUNT = 15;
export function emptyP(o) { return Object.assign({ id: '', pw: '', nick: '', company: '', counselor: null, reg: { careers: [{}, {}, {}], consent: false }, goal: {}, pre: Array(ITEM_COUNT).fill(null), post: null, expect: {}, done: { reg: false, goal: false, expect: false }, preDate: null, postDate: null }, o || {}); }

// codes: 문항 코드 전체(정의 순서), steps: 단계 0~4 의 [{codes}], OPT: 보기 목록, setPath: 경로 대입 함수
export function missingCases({ OPT, codes, steps }) {
    const okP = () => emptyP({ counselor: '102', reg: { a1: '동의', consent: true, name: '테스트', gender: '남', birthDate: '1968-03-15', birth: '1968', phone: '010-1234-5678', email: 't@example.com', industry: '금융', income: '기타', incomeEtc: '협의', careers: [{ co: '가', title: '나', task: '다' }, {}, {}] },
      goal: { b11: [OPT['goal.b11'][0]], b12: [OPT['goal.b12'][0]], b13: [OPT['goal.b13'][0], OPT['goal.b13'][1]], b14: [OPT['goal.b14'][0]], b15: '70', b16: '6' }, pre: Array(15).fill(3),
      expect: { d32: [OPT['expect.d32'][0]], d33: OPT['expect.d33'].slice(0, 3), d34: [OPT['expect.d34'][0]], d35: OPT['expect.d35'].slice(0, 2), d36: [OPT['expect.d36'][0]] } });
    const BLANK = { A1: p => { delete p.reg.a1; p.reg.consent = false; }, A2: p => { p.counselor = ''; }, A3: p => { p.reg.name = ''; }, A4: p => { p.reg.gender = ''; }, A5: p => { p.reg.birthDate = ''; }, PH: p => { p.reg.phone = ''; }, EM: p => { p.reg.email = ''; },
      A6: p => { p.reg.careers[0].co = ''; }, A7: p => { p.reg.careers[0].title = ''; }, A8: p => { p.reg.careers[0].task = ''; }, A9: p => { p.reg.industry = ''; }, A10: p => { p.reg.income = ''; },
      B11: p => { p.goal.b11 = []; }, B12: p => { p.goal.b12 = []; }, B13: p => { p.goal.b13 = []; }, B14: p => { p.goal.b14 = []; }, B15: p => { p.goal.b15 = ''; }, B16: p => { p.goal.b16 = ''; },
      D32: p => { p.expect.d32 = []; }, D33: p => { p.expect.d33 = []; }, D34: p => { p.expect.d34 = []; }, D35: p => { p.expect.d35 = []; }, D36: p => { p.expect.d36 = []; } };
    for (let i = 0; i < 15; i++) BLANK['C' + (17 + i)] = p => { p.pre[i] = null; };
      const M = [];
    const addM = (name, mut) => { const p = okP(); mut(p); M.push({ name, p }); };
    addM('모두 채움', () => {});
    codes.forEach(c => addM('하나 비움: ' + c, BLANK[c]));
    steps.forEach((s, si) => {
      addM('단계 ' + (si + 1) + ' 전부 비움', p => s.codes.forEach(c => BLANK[c](p)));
      addM('단계 ' + (si + 1) + ' 첫째·마지막 비움', p => { BLANK[s.codes[0]](p); BLANK[s.codes[s.codes.length - 1]](p); });
      addM('단계 ' + (si + 1) + ' 짝수 번째 비움', p => s.codes.forEach((c, i) => { if (i % 2 === 0) BLANK[c](p); }));
    });
    for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) addM('단계 ' + (a + 1) + '+' + (b + 1) + ' 전부 비움', p => [a, b].forEach(s => steps[s].codes.forEach(c => BLANK[c](p))));
    addM('전부 비움(채운 사람에서)', p => codes.forEach(c => BLANK[c](p)));
    M.push({ name: '빈 참여자(emptyP)', p: emptyP({}) });
    M.push({ name: '빈 참여자 + 상담코드 + 동의', p: emptyP({ counselor: '102', reg: { a1: '동의', consent: true, careers: [{}, {}, {}] } }) });
    // 동의 변형
    addM('A1 미동의', p => { p.reg.a1 = '미동의'; p.reg.consent = false; });
    addM('A1 구형(a1 없음, consent true)', p => { delete p.reg.a1; p.reg.consent = true; });
    addM('A1 구형(a1 없음, consent false)', p => { delete p.reg.a1; p.reg.consent = false; });
    // 형식 오류
    ['', '1968-02-30', '1968-3-5', 'abcd', '19680315', '2099-01-01', '1899-12-31', '1900-01-01', '1968-13-01', '1968-00-10', '2026-10-26', '2026-10-27', '1968-03-15 '].forEach(v => addM('A5 생년월일 ' + JSON.stringify(v), p => { p.reg.birthDate = v; }));
    ['', '010-1234-567', '010-12-3456', '010-1234-5678', '011-123-4567', '016-1234-5678', '017-123-4567', '018-1234-5678', '019-1234-5678', '012-1234-5678', '01012345678', '02-123-4567', '010 1234 5678', ' 010-1234-5678'].forEach(v => addM('PH 전화 ' + JSON.stringify(v), p => { p.reg.phone = v; }));
    ['', 'a@b', 'a@b.c', 'a@b.co', 'a b@c.com', '@x.com', 'a@@x.com', ' t@example.com ', 'x@y.zz', 'x@y z.com'].forEach(v => addM('EM 이메일 ' + JSON.stringify(v), p => { p.reg.email = v; }));
    ['', ' ', '0', '1', '70', '100', '101', '150', '-1', 'abc', '1.5', '1e2', '007', '0100', '1000', ' 50 '].forEach(v => addM('B15 달성가능성 ' + JSON.stringify(v), p => { p.goal.b15 = v; }));
    ['', '0', '6', '600', '601', '999', '1000', '-3', 'a', '12a', '6.5', ' 6 '].forEach(v => addM('B16 소요기간 ' + JSON.stringify(v), p => { p.goal.b16 = v; }));
    const O = OPT;
    // 선택 개수·중복
    addM('B13 1개', p => { p.goal.b13 = [O['goal.b13'][0]]; });
    addM('B13 같은 보기 2번', p => { p.goal.b13 = [O['goal.b13'][0], O['goal.b13'][0]]; });
    addM('B13 3개', p => { p.goal.b13 = O['goal.b13'].slice(0, 3); });
    addM('B11 2개(화면은 1개 한도)', p => { p.goal.b11 = O['goal.b11'].slice(0, 2); });
    addM('B12 2개', p => { p.goal.b12 = O['goal.b12'].slice(0, 2); });
    addM('B14 2개', p => { p.goal.b14 = O['goal.b14'].slice(0, 2); });
    [0, 1, 2, 4, 5].forEach(n => addM('D33 ' + n + '개', p => { p.expect.d33 = O['expect.d33'].slice(0, n); }));
    addM('D33 3개 중복', p => { p.expect.d33 = [O['expect.d33'][0], O['expect.d33'][0], O['expect.d33'][1]]; });
    addM('D32 2개', p => { p.expect.d32 = O['expect.d32'].slice(0, 2); });
    addM('D34 2개', p => { p.expect.d34 = O['expect.d34'].slice(0, 2); });
    [0, 1, 3].forEach(n => addM('D35 ' + n + '개', p => { p.expect.d35 = O['expect.d35'].slice(0, n); }));
    addM('D35 2개 같은 보기', p => { p.expect.d35 = [O['expect.d35'][0], O['expect.d35'][0]]; });
    [0, 1, 2, 3].forEach(n => addM('D36 ' + n + '개', p => { p.expect.d36 = O['expect.d36'].slice(0, n); }));
    // 기타 입력
    addM('A9 기타 + 내용 없음', p => { p.reg.industry = '기타'; p.reg.industryEtc = ''; });
    addM('A9 기타 + 공백만', p => { p.reg.industry = '기타'; p.reg.industryEtc = '   '; });
    addM('A9 기타 + 내용', p => { p.reg.industry = '기타'; p.reg.industryEtc = '반려동물'; });
    addM('A10 기타 + 내용 없음', p => { p.reg.income = '기타'; p.reg.incomeEtc = ''; });
    addM('A10 기타 + 내용', p => { p.reg.income = '기타'; p.reg.incomeEtc = '협의'; });
    // 진단 응답값
    [0, 1, 2, 5, 6, 2.5, '3', '', undefined, 'a', true].forEach(v => addM('C17 값 ' + JSON.stringify(v === undefined ? '(undefined)' : v), p => { p.pre[0] = v; }));
    addM('진단 배열 길이 14', p => { p.pre = Array(14).fill(3); });
    addM('진단 배열 없음', p => { p.pre = null; });
    addM('상담코드 공백', p => { p.counselor = '   '; });
    addM('상담코드 없음(null)', p => { p.counselor = null; });
    addM('이름 공백', p => { p.reg.name = '   '; });
  return M;
}

export function ansTextCases({ OPT, setPath }) {
  const cases = [];
    const base = () => emptyP({ reg: { careers: [{}, {}, {}] } });
    const put = (code, desc, mut) => { const p = base(); mut(p); cases.push({ code, desc, p }); };
    const perms = (arr, k) => { const r = []; const rec2 = (cur, rest) => { if (cur.length === k) { r.push(cur); return; } rest.forEach((x, i) => rec2(cur.concat([x]), rest.filter((_, j) => j !== i))); }; rec2([], arr); return r; };
    [['동의', true], ['미동의', false], [undefined, true], [undefined, false], ['', false]].forEach(([a1, c]) => put('A1', JSON.stringify([a1, c]), p => { if (a1 !== undefined) p.reg.a1 = a1; p.reg.consent = c; }));
    ['', '102', '12', 'abc'].forEach(v => put('A2', JSON.stringify(v), p => { p.counselor = v; }));
    ['', '홍길동', ' 공백 ', '<b>태그</b>'].forEach(v => put('A3', JSON.stringify(v), p => { p.reg.name = v; }));
    ['남', '여', '', '기타', undefined].forEach(v => put('A4', JSON.stringify(v === undefined ? '(undefined)' : v), p => { if (v !== undefined) p.reg.gender = v; }));
    ['', '1968-03-15', 'abc'].forEach(v => put('A5', JSON.stringify(v), p => { p.reg.birthDate = v; }));
    ['', '010-1234-5678'].forEach(v => put('PH', JSON.stringify(v), p => { p.reg.phone = v; }));
    ['', 'a@b.com'].forEach(v => put('EM', JSON.stringify(v), p => { p.reg.email = v; }));
    ['A6:co', 'A7:title', 'A8:task'].forEach(s => { const [c, k] = s.split(':'); ['', '값'].forEach(v => put(c, JSON.stringify(v), p => { p.reg.careers[0][k] = v; })); });
    [['A9', 'industry'], ['A10', 'income']].forEach(([c, k]) => {
      const path = 'reg.' + k;
      OPT[path].forEach(o => { put(c, JSON.stringify(o) + ' + 기타내용 "X"', p => { p.reg[k] = o; p.reg[k + 'Etc'] = 'X'; }); if (o === '기타') put(c, '기타 + 기타내용 없음', p => { p.reg[k] = o; }); });
      put(c, '미선택', p => {}); put(c, '목록에 없는 값', p => { p.reg[k] = '임의 값'; });
    });
    const single = (c, path, grp) => { OPT[path].forEach(o => put(c, JSON.stringify(o), p => { setPath(p, path, [o]); })); put(c, '[]', p => { setPath(p, path, []); }); put(c, '목록에 없는 값', p => { setPath(p, path, ['없는 보기']); }); };
    single('B11', 'goal.b11'); single('B12', 'goal.b12'); single('B14', 'goal.b14'); single('D32', 'expect.d32'); single('D34', 'expect.d34');
    // 순위 문항: 순서 있는 모든 조합
    const multi = (c, path, ks) => { const L = OPT[path]; ks.forEach(k => perms(L, k).forEach(a => put(c, JSON.stringify(a), p => { setPath(p, path, a); }))); put(c, '[]', p => { setPath(p, path, []); }); put(c, '목록에 없는 값 포함', p => { setPath(p, path, [L[0], '없는 보기']); }); };
    multi('B13', 'goal.b13', [1, 2]); multi('D33', 'expect.d33', [1, 2, 3]); multi('D35', 'expect.d35', [1, 2]); multi('D36', 'expect.d36', [1, 2]);
    put('B13', '같은 보기 2번', p => { p.goal.b13 = [OPT['goal.b13'][0], OPT['goal.b13'][0]]; });
    ['', '0', '70', '100', 'abc', null, 0, 70].forEach(v => { put('B15', JSON.stringify(v === undefined ? '(undefined)' : v), p => { p.goal.b15 = v; }); put('B16', JSON.stringify(v), p => { p.goal.b16 = v; }); });
    put('B15', '(undefined)', p => { delete p.goal.b15; }); put('B16', '(undefined)', p => { delete p.goal.b16; });
    for (let i = 0; i < 15; i++) [null, 0, 1, 2, 3, 4, 5, 6, '3'].forEach(v => put('C' + (17 + i), JSON.stringify(v), p => { p.pre[i] = v; }));
  return cases;
}
