import {test, expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {OPT} from '../../src/js/03-options.js';

const {harness, ids} = createRequire(import.meta.url)('./server-harness.cjs');
const key = (group, n) => `${group}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const [a,b,foreignCompany] = [10,11,12].map(n => key(3,n));
const [pa,pb,foreignProject] = [10,11,12].map(n => key(4,n));
const [p1,p2,p3,p4,p5,p6,p7,foreign] = [10,11,12,13,14,15,16,17].map(n => key(5,n));
const day = {startDate:'2026-12-15',endDate:'2026-12-15'};
const midnight = '2026-12-14T15:00:00Z';
const nextDay = '2026-12-15T15:00:00Z';
const picks = (question, ...indices) => indices.map(i => OPT[`expect.${question}`][i]);

function seed() {
  const h = harness(), {tables} = h.state;
  tables.client_companies = [a,b,foreignCompany].map((id,i) => ({id,name:'공식 이름',status:i ? 'active' : 'inactive',organization_id:i === 2 ? 'other-org' : ids.org}));
  tables.client_projects = [pa,pb,foreignProject].map((id,i) => ({id,company_id:[a,b,foreignCompany][i],organization_id:i === 2 ? 'other-org' : ids.org,
    project_type:i === 1 ? 'outplacement' : 'reemployment',start_date:'2026-12-01',end_date:'2026-12-15'}));
  tables.participants = [p1,p2,p3,p4,p5,p6,p7,foreign].map((id,i) => ({id,company_name:'기존 기업명',display_name:'개인 원문',phone:'01012341234',
    company_id:i === 0 ? a : i === 7 ? foreignCompany : b,project_id:i === 0 ? pa : i === 7 ? foreignProject : pb,
    organization_id:i === 7 ? 'other-org' : ids.org}));
  tables.assessments = tables.participants.flatMap(({id},i) => {
    const d33 = i === 0 ? picks('d33',0,1,2) : picks('d33',0,3,4);
    const exp = {d32:picks('d32',i === 0 ? 0 : 2),d33,d34:picks('d34',0),d35:i === 0 ? picks('d35',0,1) : picks('d35',0,2),
      d36:i === 0 ? picks('d36',0,1) : picks('d36',i === 3 ? 1 : 0)};
    const sat = i < 2 ? {q1:i === 0 ? 5 : 3,q2:i === 0 ? 4 : 3,q3a:4,q3b:3,q3c:2,q5fit:i === 0 ? 4 : 2,
      d32:picks('d32',0),d33:i === 0 ? d33 : picks('d33',1,3,4),d34:picks('d34',1),d35:i === 0 ? picks('d35',1) : picks('d35',1,2),
      q7:i === 0 ? OPT['sat.q7'].slice(0,1) : [],q7txt:i === 0 ? '비공개 의견 감사 도움 도움' : '비공개 의견 시간'} : i === 2 ? {q1:5} : null;
    const pre = {id:`pre-${id}`,participant_id:id,phase:'pre',status:'submitted',submitted_at:midnight,
      answers:{reg:{industry:'금융',name:'개인 원문'},pre:Array(i === 6 ? 14 : 15).fill(i === 0 ? 1 : 3),expect:exp}};
    const post = {id:`post-${id}`,participant_id:id,phase:'post',status:i === 5 ? 'draft' : 'submitted',submitted_at:i === 0 ? nextDay : midnight,
      answers:{post:Array(15).fill(i === 0 ? 2 : 4),sat}};
    return i === 4 ? [pre] : [pre,post];
  });
  return h;
}

const get = (h, query = '') => h.call(h.aggregate.handleAdminAggregate,ids.admin,undefined,'GET',`https://fixture.invalid/${query}`);
const post = (h, filters = {}, query = '', actor = ids.admin) => h.call(h.aggregate.handleAdminAggregate,actor,filters,'POST',`https://fixture.invalid/${query}`);

test('POST applies the intersection and returns independent expected values for all nine analyses', async () => {
  const h = seed();
  const result = await post(h, {companyIds:[a.toUpperCase(),b,a],projectIds:[pa,pb],projectTypes:['reemployment','outplacement'],
    industries:['금융'],period:day,participantIds:[p1,p2,p3,p4,p1]});
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toBe('no-store');
  expect(result.data).toMatchObject({scope:'organization',companies:[],filters:{companyIds:[a,b],projectIds:[pa,pb],
    projectTypes:['reemployment','outplacement'],industries:['금융'],period:{...day,basis:'pre'},participantSelectionCount:4},
    targetCount:4,post:{available:true},prePopulation:{n:4,excludedInvalid:0},population:{n:4,satN:2,detailN:2,excludedInvalid:0}});
  const {r1,r2,r3,r4,r5,r6,r7,r8,r9} = result.data.analyses;
  // One person goes from 3 to 6 per area, three from 9 to 12. All five areas tie in the original order.
  expect(r1.total).toEqual({pre:37.5,post:52.5,rate:40});
  expect(r1.areas.map(({pre,post,rate,rank}) => [pre,post,rate,rank])).toEqual([1,2,3,4,5].map(rank => [7.5,10.5,40,rank]));
  expect(r2.factors[0]).toMatchObject({pre:2.5,post:3.5,diff:1,rate:40,rank:1});
  expect(r2.factors[14].rank).toBe(15);
  expect(r3.q1).toMatchObject({n:2,avg:4,positive:{count:1,pct:50}});
  expect(r4.positive).toEqual({pre:50,post:100,change:50});
  expect(r5.top[0]).toEqual({index:0,rank:1,count:2,pct:33.3});
  expect(r5.change[0]).toBe(-50);
  expect(r6.fit).toMatchObject({n:2,avg:3,positive:{count:1,pct:50}});
  expect(r6.q6.top[0]).toEqual({index:1,rank:1,count:2,pct:66.7});
  expect(r7).toMatchObject({n:2,avg1:4,avg2:3.5,opinions:2});
  expect(r7.percentages[0]).toBe(50);
  expect(r8.counts.slice(0,2)).toEqual([3,2]);
  expect(r8.percentages.slice(0,2)).toEqual([75,50]);
  expect(r9).toMatchObject({n:2,opinions:2});
  expect(r9.keywords.find(k => k.keyword === '도움')).toMatchObject({count:1,pct:50});
  for (const privateValue of [p1,p2,p3,p4,'participantIds','개인 원문','01012341234','비공개 의견','기존 기업명']) {
    expect(JSON.stringify(result.data)).not.toContain(privateValue);
  }
  expect(h.state.reads.filter(row => row.table === 'participants').every(row => !row.columns.includes('company_name'))).toBe(true);
});

test('POST distinguishes scope, an explicit empty selection, and eligible populations', async () => {
  const h = seed();
  const all = (await post(h)).data;
  expect(all).toMatchObject({filters:{},targetCount:7,population:{n:4,excludedInvalid:1},prePopulation:{n:6,excludedInvalid:1}});
  for (const filters of [{participantIds:[]},{companyIds:[a],projectIds:[pb]},{industries:[null]}]) {
    const empty = (await post(h,filters)).data;
    expect(empty).toMatchObject({targetCount:0,population:{n:0,satN:0,detailN:0,excludedInvalid:0},prePopulation:{n:0}});
    expect(Object.values(empty.analyses)).toEqual(Array(9).fill(null));
    if (filters.participantIds) expect(empty.filters).toEqual({participantSelectionCount:0});
  }
  const single = (await post(h, {companyIds:[a,b],period:{...day,basis:'project'}}, `?companyId=${a}`)).data;
  expect(single).toMatchObject({scope:'company',companyId:a,targetCount:1,population:{n:1,satN:1,detailN:1},analyses:{r1:{total:{pre:15,post:30}},r8:{n:1}}});
  const byPost = (await post(h, {period:{...day,basis:'post'},participantIds:[p1,p2,p5,p6]})).data;
  expect(byPost).toMatchObject({targetCount:1,population:{n:1},prePopulation:{n:1},analyses:{r1:{total:{pre:45,post:60}}}});
});

test('GET shapes and filter behavior persist and both methods use submitted data in all intake flag combinations', async () => {
  const h = seed();
  const whole = (await get(h)).data;
  const legacy = (await get(h,`?company=${encodeURIComponent('기존 기업명')}`)).data;
  const scoped = (await get(h,`?companyId=${a}`)).data;
  expect(whole).toMatchObject({scope:'organization',company:null,companies:['기존 기업명'],post:{available:true}});
  expect(whole.filters).toBeUndefined();expect(whole.targetCount).toBeUndefined();
  expect(legacy.analyses).toEqual(whole.analyses);
  expect(scoped).toMatchObject({scope:'company',companyId:a,company:null,companies:[],population:{n:1}});
  for (const [draft, link] of [[false,false],[true,false],[false,true],[true,true]]) {
    h.state.postEnabled = draft;h.state.postLinkEnabled = link;
    for (const response of [await get(h),await post(h)]) {
      expect(response.status).toBe(200);
      expect(response.data).toMatchObject({post:{available:true},prePopulation:whole.prePopulation,population:whole.population,analyses:whole.analyses});
    }
  }
});

test('POST rejects invalid shapes, values, unexpected scope fields and oversized JSON', async () => {
  const h = seed();
  for (const value of [[], 'string', {companyIds:a}, {projectIds:[123]}, {participantIds:[null]}, {industries:[false]},
    {projectTypes:['unknown']}, {industries:['unknown']}, {participantIds:['bad']}, {period:null}, {period:[]}, {period:{...day,basis:0}},
    {period:{...day,startDate:'2026-02-30'}}, {period:{...day,timeZone:'UTC'}}, {organizationId:ids.org}, {comparisonAxis:'company'},
    {participantIds:Array(1800).fill(p1)}]) {
    expect(await post(h,value)).toMatchObject({status:400,data:{error:'INVALID_REQUEST'}});
  }
  for (const query of ['?organizationId=other-org','?company=legacy',`?companyId=${a}&companyId=${b}`]) expect((await post(h,{},query)).status).toBe(400);
  for (const [contentType,body] of [['text/plain','{}'],['application/json','null'],['application/json','{']]) {
    const response = await h.aggregate.handleAdminAggregate(new Request('https://fixture.invalid/', {method:'POST',headers:{authorization:`Bearer ${ids.admin}`,'content-type':contentType},body}));
    expect(response.status).toBe(400);
  }
  expect(h.state.reads.some(row => row.table === 'assessments')).toBe(false);
});

test('POST rejects non-admins and out-of-scope IDs even when mixed with allowed IDs', async () => {
  const h = seed();
  h.state.tables.user_profiles.push({user_id:'manager-user',organization_id:ids.org,role:'company_manager'});
  h.state.users['manager-user'] = {id:'manager-user',app_metadata:{}};
  for (const [actor,status] of [[null,401],[ids.counselor,403],[ids.participant,403],['manager-user',403]]) {
    expect((await post(h,{},'',actor)).status).toBe(status);
  }
  h.state.users[ids.admin].app_metadata = {must_change_password:true};
  expect((await post(h)).data).toEqual({error:'PASSWORD_CHANGE_REQUIRED'});
  h.state.users[ids.admin].app_metadata = {};
  for (const filters of [{companyIds:[a,foreignCompany]},{projectIds:[pa,foreignProject]},{participantIds:[p1,foreign]},
    {participantIds:[key(5,99)]},{participantIds:[foreign],companyIds:[]}]) {
    expect(await post(h,filters)).toMatchObject({status:403,data:{error:'FORBIDDEN'}});
  }
  expect((await post(h,{participantIds:[p2]},`?companyId=${a}`)).status).toBe(403);
  expect((await post(h,{},`?companyId=${foreignCompany}`)).status).toBe(403);
  expect(h.state.reads.some(row => row.table === 'assessments')).toBe(false);
});

test('POST preflight advertises POST, and a storage failure returns no partial aggregate', async () => {
  const h = seed();
  const preflight = await h.aggregate.handleAdminAggregate(new Request('https://fixture.invalid/',{method:'OPTIONS'}));
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-methods')).toContain('POST');
  expect((await h.call(h.aggregate.handleAdminAggregate,ids.admin,undefined,'PUT')).status).toBe(405);
  h.state.failReadsOf = 'assessments';
  expect(await post(h, {participantIds:[p1]})).toMatchObject({status:503,data:{error:'QUERY_FAILED'}});
});
