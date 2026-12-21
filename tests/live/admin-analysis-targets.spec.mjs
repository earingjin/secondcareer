import {test, expect} from '@playwright/test';
import {createRequire} from 'node:module';

const {harness, ids} = createRequire(import.meta.url)('./server-harness.cjs');
const key = (kind, n) => `${kind}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const [a, b, foreignCompany] = [1, 2, 3].map(n => key(3, n));
const [pa, pb, pc, foreignProject] = [1, 2, 3, 4].map(n => key(4, n));
const [p1, p2, p3, p4, p5, p6, foreign] = [1, 2, 3, 4, 5, 6, 7].map(n => key(5, n));
const day = {startDate:'2026-12-15', endDate:'2026-12-15'};
const first = '2026-12-14T15:00:00+00:00';
const before = '2026-12-14T14:59:59.999999+00:00';
const last = '2026-12-15T14:59:59.999999+00:00';
const after = '2026-12-15T15:00:00+00:00';

function seed() {
  const h = harness();
  const {tables} = h.state;
  tables.client_companies = [a, b, foreignCompany].map((id, i) => ({id, name:'같은 이름', status:i === 0 ? 'inactive' : 'active', organization_id:i === 2 ? 'other-org' : ids.org}));
  tables.client_projects = [
    {id:pa, company_id:a, project_type:'reemployment', start_date:'2026-12-01', end_date:'2026-12-15', status:'inactive'},
    {id:pb, company_id:b, project_type:'outplacement', start_date:'2026-12-15', end_date:'2026-12-20'},
    {id:pc, company_id:b, project_type:'corporate_consulting', start_date:'2026-12-16', end_date:'2026-12-20'},
    {id:foreignProject, company_id:foreignCompany, project_type:'reemployment', start_date:'2026-12-01', end_date:'2026-12-30'},
  ].map(row => ({...row, organization_id:row.id === foreignProject ? 'other-org' : ids.org}));
  tables.participants = [[p1,a,pa], [p2,b,pb], [p3,null,null], [p4,null,null], [p5,b,pc], [p6,b,pb], [foreign,foreignCompany,foreignProject]]
    .map(([id, company_id, project_id]) => ({id, company_id, project_id, company_name:'기존 이름', organization_id:id === foreign ? 'other-org' : ids.org}));
  const phases = [
    [p1, first, after, '연구/기술(R&D)'], [p2, before, last, '금융'], [p3, last, null, ['금융']],
    [p4, null, null, '금융'], [p5, after, first, '금융'], [p6, first, before, '연구/기술직(R&D)'],
    [foreign, first, first, '금융'],
  ];
  tables.assessments = phases.flatMap(([participant_id, pre, post, industry], i) => [
    {id:key(6, 2*i), participant_id, phase:'pre', status:pre ? 'submitted' : 'draft', submitted_at:pre, answers:{reg:{industry, name:'비노출'}}},
    {id:key(6, 2*i+1), participant_id, phase:'post', status:post ? 'submitted' : 'draft', submitted_at:post, answers:{post:[i+1]}},
  ]);
  return h;
}

const load = async (h, filters, options = {}) => h.loadAnalysisTargets(h.db, ids.org, {filters, ...options});

test('전체 조회는 비활성·미분류를 포함하고 고객사 ID는 동명 기업을 구분한다', async () => {
  const h = seed();
  expect((await load(h)).ids).toEqual([p1,p2,p3,p4,p5,p6]);
  expect((await load(h, {companyIds:[null]})).ids).toEqual([p3,p4]);
  expect((await load(h, {companyIds:[a,null]})).ids).toEqual([p1,p3,p4]);
  expect((await load(h, {companyIds:[a]})).ids).toEqual([p1]);
  expect((await load(h, {companyIds:[a,b]})).ids).toEqual([p1,p2,p5,p6]);
  expect((await load(h, {companyIds:[b]}, {companyId:a})).ids).toEqual([]);
  h.state.tables.participants.find(row => row.id === p1).company_id = b;
  h.state.tables.participants.find(row => row.id === p1).project_id = pb;
  expect((await load(h, {companyIds:[a]})).ids).toEqual([]);
  expect((await load(h, {projectIds:[pb]})).ids).toEqual([p1,p2,p6]);
});

test('프로젝트 ID·유형은 OR로 선택되고 서로 다른 필터는 교집합을 취한다', async () => {
  const h = seed();
  expect((await load(h, {projectIds:[pa,pc]})).ids).toEqual([p1,p5]);
  expect((await load(h, {projectTypes:['reemployment','outplacement']})).ids).toEqual([p1,p2,p6]);
  expect((await load(h, {companyIds:[a,b], projectIds:[pa,pb], projectTypes:['outplacement'], industries:['금융',null], period:{...day,basis:'project'}, participantIds:[p1,p2,p3,p5,p6]})).ids).toEqual([p2,p6]);
  h.state.tables.participants.find(row => row.id === p1).project_id = pb;
  expect((await load(h, {projectIds:[pb]})).ids).toEqual([p2,p6]);
});

test('A9 저장값·미분류를 구분하고 같은 참여자의 사후 행만 연결한다', async () => {
  const h = seed();
  const result = await load(h, {industries:['연구/기술(R&D)','금융']}, {postColumns:'post:answers->post'});
  expect(result.ids).toEqual([p1,p2,p5]);
  expect([...result.pre.keys()]).toEqual([p1,p2,p5]);
  expect([...result.post].map(([id, row]) => [id,row.post])).toEqual([[p1,[1]],[p2,[2]],[p5,[5]]]);
  expect((await load(h, {industries:[null]})).ids).toEqual([p3,p4,p6]);
  h.state.tables.assessments.find(row => row.participant_id === p3 && row.phase === 'pre').answers = {};
  expect((await load(h, {industries:[null]})).ids).toEqual([p3,p4,p6]);
  const preReads = h.state.reads.filter(x => x.table === 'assessments' && x.filters.some(([k,v]) => k === 'phase' && v === 'pre'));
  expect(preReads.every(x => x.columns === 'id,participant_id,status,industry:answers->reg->industry')).toBe(true);
});

test('미지정과 명시적 빈 선택을 구별하고 중복 및 대소문자 ID를 정규화한다', async () => {
  const h = seed();
  expect((await load(h, {participantIds:[]}, {preColumns:'submitted_at', postColumns:'submitted_at'})).ids).toEqual([]);
  expect(h.state.reads.some(read => ['participants','assessments'].includes(read.table))).toBe(false);
  const participantId = key(5, 10);
  h.state.tables.participants.push({id:participantId, organization_id:ids.org});
  expect((await load(h, {participantIds:[participantId.toUpperCase(),p1,participantId,p1]})).ids).toEqual([p1,participantId]);
});

test('사전 기본·사후 선택의 KST 양 끝과 사업기간 겹침을 적용한다', async () => {
  const h = seed();
  const pre = await load(h, {period:day}, {postColumns:'post:answers->post'});
  expect(pre.ids).toEqual([p1,p3,p6]);
  expect(pre.post.get(p1).post).toEqual([1]);
  const post = await load(h, {period:{...day,basis:'post'}}, {preColumns:'submitted_at'});
  expect(post.ids).toEqual([p2,p5]);
  expect(post.pre.get(p2).submitted_at).toBe(before);
  expect([...post.pre.keys()]).toEqual([p2,p5]);
  expect((await load(h, {period:{...day,basis:'project'}})).ids).toEqual([p1,p2,p6]);
});

test('미허용·타 조직 ID는 유효한 선택과 섞이거나 결과가 비어도 거부한다', async () => {
  const h = seed();
  for (const filters of [{companyIds:[a,foreignCompany]}, {projectIds:[pa,foreignProject]},
    {participantIds:[p1,foreign]}, {participantIds:[foreign], companyIds:[]}, {projectIds:[key(4,99)]}]) {
    await expect(load(h, filters)).rejects.toMatchObject({message:'FORBIDDEN', status:403});
  }
  await expect(load(h, {participantIds:[p2]}, {companyId:a})).rejects.toMatchObject({status:403});
  expect(h.state.reads.some(read => read.table === 'assessments')).toBe(false);
});

test('잘못된 ID·유형·A9·날짜 조건을 읽기 전에 거부한다', async () => {
  const h = seed();
  for (const filters of [{companyIds:[`${a}\n`]}, {participantIds:['bad']}, {projectTypes:['other']},
    {industries:['연구/기술직(R&D)']}, {period:{...day,startDate:'2026-02-30'}}, {period:{...day,endDate:'2026-12-14'}},
    {period:{...day,basis:'other'}}]) {
    await expect(load(h, filters)).rejects.toMatchObject({message:'INVALID_REQUEST', status:400});
  }
  expect(h.state.reads).toEqual([]);
});

test('여러 페이지와 100개 ID 묶음에 걸쳐 빠짐없이 연결하고 후속 페이지 오류는 실패한다', async () => {
  const h = seed();
  h.state.pageSize = 17;
  const participantIds = Array.from({length:215}, (_v,i) => key(5, 100+i));
  h.state.tables.participants = participantIds.map(id => ({id, organization_id:ids.org, company_id:a, project_id:pa}));
  h.state.tables.assessments = participantIds.flatMap((participant_id,i) => ['pre','post']
    .map((phase,j) => ({id:key(6, 2*i+j), participant_id, phase, status:'submitted', submitted_at:first, answers:{reg:{industry:'금융'}}})));
  const result = await load(h, {participantIds:[...participantIds].reverse(), projectIds:[pa], industries:['금융'], period:day}, {postColumns:'submitted_at'});
  expect(result.ids).toEqual(participantIds);
  expect([...result.post.keys()]).toEqual(participantIds);
  for (const table of ['participants','assessments']) expect(h.state.reads.some(read => read.table === table && read.filters.some(([_k,_v,op]) => op === 'gt'))).toBe(true);

  const from = h.db.from.bind(h.db);
  let pages = 0;
  h.db.from = table => {
    if (table === 'participants' && ++pages === 2) h.state.failReadsOf = table;
    return from(table);
  };
  await expect(load(h, {})).rejects.toMatchObject({message:'QUERY_FAILED', status:503});
  expect(pages).toBe(2);
});
