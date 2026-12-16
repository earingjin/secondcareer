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
  expect(result.data).toMatchObject({scope:'organization',filters:{companyIds:[a,b],projectIds:[pa,pb],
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
  expect((await get(h,`?company=${encodeURIComponent('기존 기업명')}`)).status).toBe(400);
  const scoped = (await get(h,`?companyId=${a}`)).data;
  expect(whole).toMatchObject({scope:'organization',officialCompanies:[{id:a},{id:b}],post:{available:true}});
  expect(whole.filters).toBeUndefined();expect(whole.targetCount).toBeUndefined();
  expect(scoped).toMatchObject({scope:'company',companyId:a,population:{n:1}});
  for (const [draft, link] of [[false,false],[true,false],[false,true],[true,true]]) {
    h.state.postEnabled = draft;h.state.postLinkEnabled = link;
    for (const response of [await get(h),await post(h)]) {
      expect(response.status).toBe(200);
      expect(response.data).toMatchObject({post:{available:true},prePopulation:whole.prePopulation,population:whole.population,analyses:whole.analyses});
    }
  }
});


test('customer ID transition preserves nine analyses for the same IDs and keeps renamed inactive repeat contracts', async () => {
  const h = seed(), {tables} = h.state;
  const renewal = key(4, 30);
  tables.client_projects.push({...tables.client_projects[0], id:renewal});
  const oldName = tables.client_companies[0].name;
  for (const p of tables.participants) {
    p.company_name = [p1,p3,p4].includes(p.id) ? oldName : '다른 경력 회사';
    if (p.id === p2) Object.assign(p,{company_id:a,project_id:renewal});
    if (p.id === p4) Object.assign(p,{company_id:null,project_id:null});
    const assessment = tables.assessments.find(row=>row.participant_id===p.id&&row.phase==='pre');
    assessment.answers.reg.careers = [{co:p.company_name}];
  }
  // Recreate the old membership rule, then run both ID sets through the same nine analyses.
  const oldIds = tables.participants.filter(p=>p.organization_id===ids.org&&p.company_name.trim()===oldName).map(p=>p.id);
  expect(oldIds).toEqual([p1,p3,p4]);
  const before = (await post(h,{participantIds:oldIds})).data;
  const lookup = (await post(h,{companyIds:[a]},'?view=candidates')).data;
  expect(lookup.candidates.map(p=>p.id)).toEqual([p1,p2]);
  const after = (await post(h,{companyIds:[a],comparisonAxis:'company'})).data;
  expect(after.targetDigest).toBe(lookup.candidateDigest);
  expect(after.targetDigest).not.toBe(before.targetDigest);
  expect(before).toMatchObject({targetCount:3,prePopulation:{n:3},population:{n:3,satN:1,detailN:1},analyses:{r1:{total:{pre:35,post:50,rate:42.9}}}});
  expect(after).toMatchObject({targetCount:2,prePopulation:{n:2},population:{n:2,satN:2,detailN:2},analyses:{r1:{total:{pre:30,post:45,rate:50}}}});
  const sameIds = (await post(h,{participantIds:[p1,p2]})).data;
  const figures = ({prePopulation,population,analyses})=>({prePopulation,population,analyses});
  expect(Object.values(after.analyses).every(Boolean)).toBe(true);
  expect(figures(after)).toEqual(figures(sameIds));
  expect(figures((await get(h,'?companyId='+a)).data)).toEqual(figures(after));
  expect((await post(h,{companyIds:[a],projectIds:[renewal]},'?view=candidates')).data.candidates.map(p=>p.id)).toEqual([p2]);

  const whole = (await post(h,{comparisonAxis:'company'})).data;
  const byCustomer = whole.comparison.groups;
  expect(byCustomer.map(g=>[g.key,g.targetCount])).toEqual([[a,2],[b,4],[null,1]]);
  expect(byCustomer.reduce((sum,g)=>sum+g.targetCount,0)).toBe(whole.targetCount);
  expect((await post(h,{companyIds:[null]},'?view=candidates')).data.candidates.map(p=>p.id)).toEqual([p4]);

  tables.client_companies[0].name='변경된 고객사';
  expect(tables.client_companies[0].status).toBe('inactive');
  for (const p of tables.participants) delete p.company_name;
  for (const row of tables.assessments) if(row.phase==='pre') delete row.answers.reg.careers[0].co;
  const stripped = (await post(h,{companyIds:[a],comparisonAxis:'company'})).data;
  expect(stripped.targetDigest).toBe(after.targetDigest);
  expect(figures(stripped)).toEqual(figures(after));
  expect(stripped.comparison.groups).toEqual([expect.objectContaining({key:a,label:'변경된 고객사',targetCount:2})]);

  Object.assign(tables.participants.find(p=>p.id===p2),{company_id:b,project_id:pb});
  const moved = (await post(h,{companyIds:[a]},'?view=candidates')).data;
  expect(moved.candidates.map(p=>p.id)).toEqual([p1]);
  expect(moved.candidateDigest).not.toBe(lookup.candidateDigest);
});

test('POST rejects invalid shapes, values, unexpected scope fields and oversized JSON', async () => {
  const h = seed();
  for (const value of [[], 'string', {companyIds:a}, {projectIds:[123]}, {participantIds:[null]}, {industries:[false]},
    {projectTypes:['unknown']}, {industries:['unknown']}, {participantIds:['bad']}, {period:null}, {period:[]}, {period:{...day,basis:0}},
    {period:{...day,startDate:'2026-02-30'}}, {period:{...day,timeZone:'UTC'}}, {organizationId:ids.org}, {comparisonAxis:'unknown'},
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

test('comparison keeps same-name official companies distinct and recalculates all nine from their unequal populations', async () => {
  const h = seed();
  const request = {comparisonAxis:'company',companyIds:[a,b],industries:['금융'],period:day,participantIds:[p1,p2,p3,p4]};
  const response = await post(h, request);
  expect(response.status).toBe(200);
  const result = response.data;
  expect(result.comparison.axis).toBe('company');
  const groups = result.comparison.groups;
  expect(groups.map(({key,label,targetCount,status}) => [key,label,targetCount,status])).toEqual([
    [a,'공식 이름',1,'available'],[b,'공식 이름',3,'available'],
  ]);
  const [one, three] = groups;
  expect(one.population).toEqual({n:1,satN:1,detailN:1,excludedInvalid:0});
  expect(three.population).toEqual({n:3,satN:1,detailN:1,excludedInvalid:0});
  expect(one.analyses.r1.total).toEqual({pre:15,post:30,rate:100});
  expect(three.analyses.r1.total).toEqual({pre:45,post:60,rate:33.3});
  expect(result.analyses.r1.total).toEqual({pre:37.5,post:52.5,rate:40});
  expect(one.analyses.r3.q1.avg).toBe(5);
  expect(three.analyses.r8.percentages.slice(0,2)).toEqual([66.7,33.3]);
  expect(three.analyses.r9.keywords.find(k => k.keyword === '도움').count).toBe(0);
  for (const group of groups) {
    const reference = await post(h, {participantIds:group.key === a ? [p1] : [p2,p3,p4]});
    expect(group.analyses).toEqual(reference.data.analyses);
  }
  for (const secret of [p1,p2,p3,p4,'개인 원문','비공개 의견','other-org']) expect(JSON.stringify(result)).not.toContain(secret);
});

test('project, project type and A9 axes retain unclassified and explicitly selected empty groups', async () => {
  const h = seed();
  const {tables} = h.state;
  Object.assign(tables.participants.find(p => p.id === p5), {company_id:null,project_id:null});
  tables.assessments.find(row => row.participant_id === p5 && row.phase === 'pre').answers.reg.industry = '이전 비정상 값';
  tables.client_projects.forEach(row => {row.name = `사업 ${row.id === pa ? 'A' : 'B'}`;});
  for (const [axis,key,label] of [['project',pa,'사업 A'],['projectType','reemployment','재취업지원서비스'],['industry','금융','금융'],['company',a,'공식 이름']]) {
    const {data} = await post(h, {comparisonAxis:axis,participantIds:[p1,p5]});
    expect(data.comparison.groups.map(({key,label,targetCount,population,prePopulation}) => [key,label,targetCount,population.n,prePopulation.n]))
      .toEqual([[key,label,1,1,1],[null,'미분류',1,0,1]]);
  }
  const empty = await post(h, {comparisonAxis:'project',projectIds:[pa,pb],participantIds:[p1]});
  const noTarget = empty.data.comparison.groups.find(group => group.key === pb);
  expect(noTarget).toMatchObject({targetCount:0,status:'no_data',population:{n:0},prePopulation:{n:0}});
  expect(Object.values(noTarget.analyses)).toEqual(Array(9).fill(null));
  const invalid = await post(h, {comparisonAxis:'industry',participantIds:[p7]});
  expect(invalid.data.comparison.groups[0]).toMatchObject({targetCount:1,status:'no_data',population:{n:0,excludedInvalid:1},prePopulation:{n:0,excludedInvalid:1}});
  const emptySelection = await post(h, {comparisonAxis:'industry',industries:['금융',null],participantIds:[]});
  expect(emptySelection.data.comparison.groups.map(({key,status}) => [key,status])).toEqual([['금융','no_data'],[null,'no_data']]);
});

function trendSeed() {
  const h = seed();
  const dates = new Map([
    [p1,['2025-12-31T14:59:59.999999Z','2026-01-31T14:59:59.999999Z']],
    [p2,['2025-12-31T15:00:00Z','2026-01-31T15:00:00Z']],
    [p3,['2026-03-31T14:59:59.999999Z','2026-03-31T14:59:59.999999Z']],
    [p4,['2026-03-31T15:00:00Z','2026-04-30T15:00:00Z']],
  ]);
  for (const row of h.state.tables.assessments) {
    const personDates = dates.get(row.participant_id);
    if (personDates) row.submitted_at = personDates[row.phase === 'pre' ? 0 : 1];
  }
  return h;
}

test('monthly, quarterly and annual trends use clipped KST calendar boundaries and keep the pair intact', async () => {
  const h = trendSeed();
  const period = {startDate:'2025-12-31',endDate:'2026-04-30'};
  const filter = {period,participantIds:[p1,p2,p3,p4]};
  const monthly = (await post(h, { ...filter, trendGranularity:'month'})).data;
  expect(monthly.trend).toMatchObject({...period,basis:'pre',timeZone:'Asia/Seoul',membership:'submission_date',overlapTargetCount:0});
  const buckets = monthly.trend.buckets;
  expect(buckets.map(({key,startDate,endDate,targetCount,status}) => [key,startDate,endDate,targetCount,status])).toEqual([
    ['2025-12','2025-12-31','2025-12-31',1,'available'],['2026-01','2026-01-01','2026-01-31',1,'available'],
    ['2026-02','2026-02-01','2026-02-28',0,'no_data'],['2026-03','2026-03-01','2026-03-31',1,'available'],['2026-04','2026-04-01','2026-04-30',1,'available'],
  ]);
  expect(buckets[0].analyses.r1.total).toEqual({pre:15,post:30,rate:100});
  expect(Object.values(buckets[2].analyses)).toEqual(Array(9).fill(null));
  expect(monthly.analyses.r1.total).toEqual({pre:37.5,post:52.5,rate:40});

  for (const [unit,expected] of [['quarter',[['2025-Q4',1],['2026-Q1',2],['2026-Q2',1]]],['year',[['2025',1],['2026',3]]]]) {
    const {data} = await post(h, {...filter,trendGranularity:unit});
    expect(data.trend.buckets.map(({key,population}) => [key,population.n])).toEqual(expected);
    expect(data.trend.buckets.at(-1).endDate).toBe('2026-04-30');
  }
  const byPost = (await post(h, {...filter, period:{...period,basis:'post'},trendGranularity:'month'})).data;
  expect(byPost.trend.buckets.map(({targetCount}) => targetCount)).toEqual([0,1,1,1,0]);
  expect(byPost.trend.buckets[1].analyses.r1.total).toEqual({pre:15,post:30,rate:100});
  expect(byPost.population.n).toBe(3);
});

test('project overlap repeats participants across periods, while two breakdowns reuse one authorized data read', async () => {
  const h = trendSeed();
  Object.assign(h.state.tables.client_projects.find(p => p.id === pa),{start_date:'2025-12-31',end_date:'2026-01-01'});
  Object.assign(h.state.tables.client_projects.find(p => p.id === pb),{start_date:'2026-01-31',end_date:'2026-03-01'});
  const period = {startDate:'2026-01-01',endDate:'2026-04-01',basis:'project'};
  const filter = {period,participantIds:[p1,p2,p3,p4]};
  const baseline = await post(h, filter);
  const assessmentReads = () => h.state.reads.filter(row => row.table === 'assessments').length;
  const count = assessmentReads();
  const result = await post(h, {...filter,comparisonAxis:'projectType',trendGranularity:'month'});
  expect(result.status).toBe(200);
  expect(assessmentReads() - count).toBe(count);
  expect(result.data).toMatchObject({targetCount:4,analyses:baseline.data.analyses,trend:{membership:'project_overlap',overlapTargetCount:3}});
  const {comparison,trend} = result.data;
  expect(comparison.groups.map(group => group.targetCount).sort()).toEqual([1,3]);
  expect(trend.buckets.map(({key,targetCount,status}) => [key,targetCount,status])).toEqual([
    ['2026-01',4,'available'],['2026-02',3,'available'],['2026-03',3,'available'],['2026-04',0,'no_data'],
  ]);
  expect(trend.buckets[0].analyses.r1.total).toEqual({pre:37.5,post:52.5,rate:40});
  expect(trend.buckets[1].analyses.r1.total).toEqual({pre:45,post:60,rate:33.3});
});

test('custom KST periods use their union, preserve nine analyses, and keep candidates and buckets aligned', async () => {
  const h=trendSeed(), selected=[p1,p2,p3,p4];
  const dates=(startDate,endDate=startDate)=>({startDate,endDate});
  const trendPeriods=[{...dates('2026-03-31'),label:' 3월 마감 '}, dates('2025-12-31'), dates('2026-02-01')];
  const criteria={companyIds:[a,b],projectIds:[pa,pb],industries:['금융'],trendPeriods};
  const lookup=await post(h,criteria,'?view=candidates');
  expect(lookup.status).toBe(200);
  expect(lookup.data.candidates.map(p=>p.id)).toEqual([p1,p3]);
  const {data}=await post(h,{...criteria,participantIds:selected,comparisonAxis:'company',trendGranularity:'custom'});
  expect(data.targetDigest).toBe(lookup.data.candidateDigest);
  expect(data.filters).toMatchObject({period:{startDate:'2025-12-31',endDate:'2026-03-31',basis:'pre'},
    trendPeriods:[{label:'3월 마감'},{label:'2기간 2025-12-31~2025-12-31'},{label:'3기간 2026-02-01~2026-02-01'}]});
  expect(data.trend).toMatchObject({granularity:'custom',basis:'pre',timeZone:'Asia/Seoul',membership:'submission_date',overlapTargetCount:0,
    buckets:[{key:'P1',targetCount:1,label:'3월 마감'},{key:'P2',targetCount:1},{key:'P3',targetCount:0,status:'no_data'}]});
  const figures=({prePopulation,population,analyses})=>({prePopulation,population,analyses});
  const reference=await post(h,{participantIds:[p1,p3]});
  expect(figures(data)).toEqual(figures(reference.data));
  expect(Object.values(data.analyses).every(Boolean)).toBe(true);
  const individual=await Promise.all([p1,p3].map(id=>post(h,{participantIds:[id]})));
  expect(data.comparison.groups.map(figures)).toEqual(individual.map(r=>figures(r.data)));
  expect(data.trend.buckets.slice(0,2).map(figures)).toEqual(individual.toReversed().map(r=>figures(r.data)));
  const byPost=await post(h,{participantIds:selected,trendBasis:'post',trendPeriods:[dates('2026-01-31'),dates('2026-02-01')],trendGranularity:'custom'});
  expect(byPost.data.trend.buckets.map(b=>b.analyses.r1.total.pre)).toEqual([15,45]);
  expect(byPost.data.targetCount).toBe(2);
  const preOnly=await post(h,{participantIds:[p5],trendPeriods:[day],trendGranularity:'custom'});
  expect(preOnly.data.trend.buckets[0]).toMatchObject({targetCount:1,status:'available',prePopulation:{n:1},population:{n:0},analyses:{r1:null}});
});

test('custom project periods retain overlapping memberships without including projects in a gap', async () => {
  const h=trendSeed(),{client_projects}=h.state.tables;
  Object.assign(client_projects.find(p=>p.id===pa),{start_date:'2026-01-01',end_date:'2026-01-05'});
  Object.assign(client_projects.find(p=>p.id===pb),{start_date:'2026-02-01',end_date:'2026-02-28'});
  const criteria={trendBasis:'project',trendPeriods:[{startDate:'2026-01-01',endDate:'2026-01-02'},
    {startDate:'2026-01-02',endDate:'2026-01-05'},{startDate:'2026-03-01',endDate:'2026-03-10'}]};
  const candidate=await post(h,criteria,'?view=candidates');
  const report=await post(h,{...criteria,trendGranularity:'custom',comparisonAxis:'project'});
  expect(candidate.data.candidates.map(p=>p.id)).toEqual([p1]);
  expect(report.data.targetDigest).toBe(candidate.data.candidateDigest);
  expect(report.data.targetCount).toBe(1);
  expect(report.data.trend).toMatchObject({membership:'project_overlap',overlapTargetCount:1});
  expect(report.data.trend.buckets.map(p=>p.targetCount)).toEqual([1,1,0]);
  expect(report.data.trend.buckets[0].analyses).toEqual(report.data.analyses);
  expect(report.data.trend.buckets[1].analyses).toEqual(report.data.analyses);
  expect(report.data.comparison.groups[0].targetCount).toBe(1);
});

test('custom periods reject missing, duplicate, overlapping, oversized and mixed requests', async () => {
  const h=seed(), one={startDate:'2026-01-01',endDate:'2026-01-05'}, overlap={startDate:'2026-01-05',endDate:'2026-01-11'};
  const many=Array.from({length:13},(_,i)=>({startDate:`2026-01-${String(i+1).padStart(2,'0')}`,endDate:`2026-01-${String(i+1).padStart(2,'0')}`}));
  const custom={trendGranularity:'custom',trendPeriods:[one]};
  for(const body of [
    {trendGranularity:'custom'},{trendBasis:'post'},{trendPeriods:[one]},{...custom,trendBasis:null},{...custom,trendGranularity:'month'},
    {...custom,period:day},{...custom,trendPeriods:[]},{...custom,trendPeriods:many},{...custom,trendPeriods:[one,overlap]},
    {...custom,trendBasis:'post',trendPeriods:[one,overlap]},{...custom,trendBasis:'project',trendPeriods:[one,one]},
    {...custom,trendPeriods:[{startDate:one.startDate}]},{...custom,trendPeriods:[{...one,endDate:'2026-02-29'}]},
    {...custom,trendPeriods:[{...one,endDate:'2025-12-31'}]},{...custom,trendPeriods:[{...one,label:'x'.repeat(41)}]},
    {...custom,trendPeriods:[{...one,extra:true}]},
  ])expect((await post(h,body)).status,JSON.stringify(body)).toBe(400);
  expect((await post(h,custom,'?view=candidates')).status).toBe(400);
  expect(h.state.reads.some(r=>r.table==='participants')).toBe(false);
  expect((await post(h,{...custom,trendPeriods:many.slice(0,12)})).data.trend.buckets).toHaveLength(12);
  expect((await post(h,custom,'',ids.counselor)).status).toBe(403);
  expect((await post(h,{...custom,companyIds:[foreignCompany]})).status).toBe(403);
  expect((await post(h,custom,`?companyId=${foreignCompany}`)).status).toBe(403);
});

test('breakdowns require one permitted axis and a bounded valid trend period, preserving method and scope checks', async () => {
  const h = seed();
  for (const request of [{comparisonAxis:['company','industry']},{comparisonAxis:null},{trendGranularity:'week'},
    {trendGranularity:'month'}, {trendGranularity:'month',period:{startDate:'2020-01-01',endDate:'2030-01-01'}}]) {
    expect((await post(h,request)).status).toBe(400);
  }
  expect((await get(h,'?comparisonAxis=company')).status).toBe(400);
  expect((await post(h,{comparisonAxis:'company'},'',ids.counselor)).status).toBe(403);
  expect((await post(h,{comparisonAxis:'project',projectIds:[pa,foreignProject]})).status).toBe(403);
  expect((await post(h,{comparisonAxis:'industry',participantIds:[p1,foreign]})).status).toBe(403);
  expect(h.state.reads.some(row => row.table === 'assessments')).toBe(false);
  const fixed = await post(h,{companyIds:[a,b],comparisonAxis:'company'},`?companyId=${a}`);
  expect(fixed.data.comparison.groups.map(group => group.key)).toEqual([a]);
  for (const response of [await get(h),await post(h)]) {
    expect(response.data.comparison).toBeUndefined();
    expect(response.data.trend).toBeUndefined();
  }
});

test('candidate view lists only scoped, filtered people with names and pre submission dates, never answers or scores', async () => {
  const h = seed();
  const all = await post(h, {}, '?view=candidates');
  expect(all.status).toBe(200);
  expect(all.headers.get('cache-control')).toBe('no-store');
  expect(all.data.companyId).toBeNull();
  expect(all.data.candidates.map(c => c.id).sort()).toEqual([p1,p2,p3,p4,p5,p6,p7].sort());
  expect(all.data.candidates.every(c => c.name === '개인 원문' && c.submittedAt === midnight)).toBe(true);
  expect(all.data.companies.map(c => c.id).sort()).toEqual([a,b].sort());
  expect(all.data.projects.map(p => p.id).sort()).toEqual([pa,pb].sort());
  const text = JSON.stringify(all.data);
  for (const word of ['01012341234','answers','pre-p','organization_id','other-org']) expect(text).not.toContain(word);
  // Without an A9 filter the candidate read never projects answers.
  const candidateReads = h.state.reads.filter(row => row.table === 'assessments');
  expect(candidateReads.length).toBeGreaterThan(0);
  expect(candidateReads.some(row => /answers/.test(row.columns))).toBe(false);
  // The same filters used for analysis narrow the candidates; the count matches the later analysis target count.
  const filters = {companyIds:[b],projectTypes:['outplacement'],industries:['금융'],period:day};
  const narrowed = await post(h, filters, '?view=candidates');
  expect(narrowed.data.candidates.map(c => c.id).sort()).toEqual([p2,p3,p4,p5,p6,p7].sort());
  expect(narrowed.data.filters).toMatchObject({companyIds:[b],projectTypes:['outplacement'],industries:['금융'],period:{...day,basis:'pre'}});
  expect((await post(h, filters)).data.targetCount).toBe(narrowed.data.candidates.length);
  expect((await post(h, {companyIds:[a]}, '?view=candidates')).data.candidates.map(c => c.id)).toEqual([p1]);
  expect((await post(h, {projectTypes:['corporate_consulting']}, '?view=candidates')).data.candidates).toEqual([]);
  // A fixed customer scope narrows people, official companies and projects together.
  const fixed = await post(h, {}, `?companyId=${a}&view=candidates`);
  expect(fixed.data).toMatchObject({companyId:a,candidates:[{id:p1}]});
  expect(fixed.data.companies.map(c => c.id)).toEqual([a]);
  expect(fixed.data.projects.map(p => p.id)).toEqual([pa]);
});

test('D6-07 candidate rows add only official company and project IDs to tell same names apart, inside the organization', async () => {
  const h = seed();
  h.state.tables.participants.find(p => p.id === p3).project_id = null;
  h.state.tables.participants.find(p => p.id === p4).company_id = null;
  const all = await post(h, {}, '?view=candidates');
  const rows = Object.fromEntries(all.data.candidates.map(c => [c.id, c]));
  // Every row has the same five keys: no phone, answers, legacy company name or organization.
  expect(all.data.candidates.every(c => Object.keys(c).sort().join() === 'companyId,id,name,projectId,submittedAt')).toBe(true);
  expect(rows[p1]).toEqual({id:p1, name:'개인 원문', submittedAt:midnight, companyId:a, projectId:pa});
  expect(rows[p2]).toMatchObject({companyId:b, projectId:pb});
  expect(rows[p3]).toMatchObject({companyId:b, projectId:null});
  expect(rows[p4].companyId).toBeNull();
  // The IDs resolve only against the catalogs of the same response, which hold this organization's rows only.
  expect(all.data.companies.map(c => c.id).sort()).toEqual([a,b].sort());
  expect(rows[foreign]).toBeUndefined();
  for (const word of ['01012341234','기존 기업명','other-org',foreignCompany,foreignProject]) expect(JSON.stringify(all.data)).not.toContain(word);
  const fixed = await post(h, {}, `?companyId=${b}&view=candidates`);
  expect(fixed.data.candidates.every(c => c.companyId === b)).toBe(true);
  expect(fixed.data.projects.every(p => p.company_id === b)).toBe(true);
});

test('PERF-02 the 64 KiB body limit refuses an oversized ID list before any read; the filter-only request of the same population is not limited', async () => {
  const h = seed();
  const many = Array.from({length:1700}, (_v, i) => key(5, 0x1000 + i));
  expect(JSON.stringify({participantIds:many}).length).toBeGreaterThan(64 * 1024);
  h.state.reads.length = 0;
  expect(await post(h, {participantIds:many})).toMatchObject({status:400, data:{error:'INVALID_REQUEST'}});
  expect(h.state.reads.some(read => ['participants','assessments','client_projects'].includes(read.table))).toBe(false);
  // Just under the limit is accepted (and then checked against the organization as before).
  const fits = many.slice(0, 1679);
  expect(JSON.stringify({participantIds:fits}).length).toBeLessThanOrEqual(64 * 1024);
  expect((await post(h, {participantIds:fits})).status).toBe(403);
  expect((await post(h, {})).data.targetCount).toBe(7);
});

test('candidate view keeps roles and request shape closed', async () => {
  const h = seed();
  h.state.tables.user_profiles.push({user_id:'manager-user',organization_id:ids.org,role:'company_manager'});
  h.state.users['manager-user'] = {id:'manager-user',app_metadata:{}};
  for (const [actor,status] of [[null,401],[ids.counselor,403],[ids.participant,403],['manager-user',403]]) {
    expect((await post(h,{},'?view=candidates',actor)).status).toBe(status);
  }
  for (const [filters,query] of [[{participantIds:[p1]},'?view=candidates'],[{participantIds:[]},'?view=candidates'],
    [{comparisonAxis:'company'},'?view=candidates'],[{trendGranularity:'month',period:day},'?view=candidates'],[{},'?view=other'],[{},'?view=candidates&view=candidates']]) {
    expect((await post(h,filters,query)).status).toBe(400);
  }
  expect((await get(h,'?view=candidates')).status).toBe(400);
  expect(await post(h,{companyIds:[foreignCompany]},'?view=candidates')).toMatchObject({status:403,data:{error:'FORBIDDEN'}});
  expect((await post(h,{},`?companyId=${foreignCompany}&view=candidates`)).status).toBe(403);
});

// 6-D1-2: candidateDigest/targetDigest fingerprint the sorted, lower-cased, de-duplicated ID set the same way.
test('6-D1-2 ID-set fingerprints: candidate view and analysis agree under composite filters; equal counts with other IDs differ', async () => {
  const {createHash} = await import('node:crypto');
  const digest = list => createHash('sha256').update([...new Set(list.map(x => x.toLowerCase()))].sort().join('\n')).digest('hex');
  const h = seed(), filters = {companyIds:[b], projectIds:[pb], projectTypes:['outplacement'], industries:['금융'], period:day};
  const lookup = await post(h, filters, '?view=candidates');
  expect(lookup.status).toBe(200);
  const candidateIds = lookup.data.candidates.map(c => c.id);
  expect(lookup.data.candidateDigest).toBe(digest(candidateIds));
  const run = await post(h, filters);
  expect(run.data.targetCount).toBe(candidateIds.length);expect(run.data.targetDigest).toBe(lookup.data.candidateDigest);
  // Direct selections: same size, different people → different fingerprints; order, case and duplicates do not matter.
  const x = await post(h, {...filters, participantIds:[p2,p3]}), y = await post(h, {...filters, participantIds:[p3,p4]});
  const z = await post(h, {...filters, participantIds:[p3.toUpperCase(),p2,p2]});
  expect([x.data.targetCount,y.data.targetCount]).toEqual([2,2]);
  expect(x.data.targetDigest).toBe(digest([p2,p3]));expect(y.data.targetDigest).toBe(digest([p3,p4]));
  expect(x.data.targetDigest).not.toBe(y.data.targetDigest);expect(z.data.targetDigest).toBe(x.data.targetDigest);
  // Zero selection keeps its meaning (0 people) with the empty-set fingerprint.
  const zero = await post(h, {participantIds:[]});
  expect(zero.data.targetCount).toBe(0);expect(zero.data.targetDigest).toBe(createHash('sha256').update('').digest('hex'));
  // The legacy GET report carries no fingerprint; another organization's person is refused as before.
  expect((await get(h)).data).not.toHaveProperty('targetDigest');
  expect((await post(h, {participantIds:[foreign]})).status).toBe(403);
  // A customer workspace fingerprints only its own people.
  const scoped = await post(h, {}, `?companyId=${b}`), scopedLookup = await post(h, {}, `?companyId=${b}&view=candidates`);
  expect(scoped.data.targetDigest).toBe(scopedLookup.data.candidateDigest);
  expect(scopedLookup.data.candidates.map(c => c.id)).not.toContain(p1);
});