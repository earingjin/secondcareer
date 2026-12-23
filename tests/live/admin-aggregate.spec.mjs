// REQ-A-006/007 admin aggregate report against the local protocol mock (server-harness.cjs).
// Oracle: the legacy report itself. The same synthetic answers are given to legacy
// repData/rp1/rp2 (legacy/index.original.html, unchanged, loaded in the browser) and to the
// server API, and every displayed figure is compared. Mock only: no real Postgres/RLS/Auth.
import {test,expect} from '@playwright/test';
import {ACCOUNT_URL_UI_HIDDEN,ACCOUNT_URL_UI_REASON} from './hidden-features.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
import {routePptx,readPptx} from './pptx-support.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
// Every column the aggregate function selects from assessments (JSON paths of the stored answers, including screen 8 pre d36).
const ASSESSMENT_COLUMNS=['id','participant_id','pd32:answers->expect->d32','pd33:answers->expect->d33','pd34:answers->expect->d34','pd35:answers->expect->d35','pd36:answers->expect->d36','post:answers->post','pre:answers->pre','q1:answers->sat->q1','q2:answers->sat->q2','q3a:answers->sat->q3a','q3b:answers->sat->q3b','q3c:answers->sat->q3c','q5fit:answers->sat->q5fit','q7:answers->sat->q7','q7txt:answers->sat->q7txt','sd32:answers->sat->d32','sd33:answers->sat->d33','sd34:answers->sat->d34','sd35:answers->sat->d35','status'];
const TEMPLATE=JSON.parse(fs.readFileSync(new URL('../snapshot/fixture.json',import.meta.url),'utf8')).db[0];
const LEGACY=pathToFileURL(path.resolve('legacy/index.original.html')).href;

// Deterministic synthetic answers (values 1..5).
function answers(seed,count){
  let x=seed;const next=()=>(x=(x*1103515245+12345)%2147483648)%5+1;
  return Array.from({length:count},()=>Array.from({length:15},next));
}
// Each person: {pre:[15], post:[15], company}. `tie` copies area 1 to area 2 so two rates are equal.
function people(seed,count,{tie=false,drop=false,companies=['가 기업','나 기업']}={}){
  const pre=answers(seed,count),post=answers(seed+7,count);
  return pre.map((p,i)=>{
    const q=post[i];
    if(tie){p.splice(3,3,...p.slice(0,3));q.splice(3,3,...q.slice(0,3))}
    if(drop)for(let k=0;k<15;k++)q[k]=Math.max(1,p[k]-(k%3===0?1:0));
    return {pre:p,post:q,company:companies[i%companies.length]};
  });
}
const DATASETS={varied:people(11,9),ties:people(23,6,{tie:true}),decline:people(37,5,{drop:true}),single:people(41,1)};

const companyIds=new Map([['가 기업','30000000-0000-4000-8000-000000000001'],['나 기업','30000000-0000-4000-8000-000000000002']]);
const companyQuery=name=>'?companyId='+companyIds.get(name);
function seed(list,{postEnabled=true,extras=true}={}){
  const h=harness(),t=h.state.tables;t.participants.length=0;h.state.postEnabled=postEnabled;
  t.client_companies.push(...[...companyIds].map(([name,id])=>({id,name,status:'active',organization_id:ids.org})));
  const add=(id,company,pre,post,org=ids.org,preStatus='submitted',postStatus='submitted')=>{
    t.participants.push({id,organization_id:org,counselor_user_id:ids.counselor,auth_user_id:'u-'+id,display_name:'개인-'+id,phone:'01012341234',company_name:company,company_id:companyIds.get(company.trim())??null});
    if(pre)t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:preStatus,answers:{reg:{name:'응답원문-'+id,phone:'010-9999-0000'},pre},result:{comment:'결과원문'}});
    if(post)t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:postStatus,answers:{post,sat:{q7txt:'자유의견원문'}}});
  };
  list.forEach((p,i)=>add('p'+String(i).padStart(3,'0'),p.company,p.pre,p.post));
  if(extras){
    const [a,b]=answers(99,2);
    add('x-pre-only','가 기업',a,null);                       // pre only
    add('x-post-draft','가 기업',a,b,ids.org,'submitted','draft'); // post not submitted
    add('x-pre-draft','나 기업',a,b,ids.org,'draft','submitted');  // pre not submitted
    add('x-invalid','나 기업',a,b.slice(0,14));                // submitted but incomplete answers
    add('x-other-org','가 기업',b,a,'other-org');              // another organization
    add('x-none','',null,null);                                 // registered only
  }
  return h;
}
const get=(h,token,query='')=>h.call(h.aggregate.handleAdminAggregate,token,undefined,'GET','https://fixture.invalid/'+query);

test('company ID restricts the population while preserving all nine calculations and rejects invalid scope',async()=>{
  const h=seed(DATASETS.varied,{extras:false}),a=crypto.randomUUID(),b=crypto.randomUUID(),empty=crypto.randomUUID(),foreign=crypto.randomUUID();
  h.state.tables.client_companies.push({id:a,organization_id:ids.org,name:'공식 A',status:'inactive'},{id:b,organization_id:ids.org,name:'공식 B',status:'active'},{id:empty,organization_id:ids.org,name:'빈 기업',status:'active'},{id:foreign,organization_id:'other-org',name:'외부',status:'active'});
  h.state.tables.participants.forEach((p,i)=>{p.company_id=i<3?a:i<6?b:null;p.company_name='동일 기업'});
  const result=await get(h,ids.admin,'?companyId='+a);expect(result.status).toBe(200);expect(result.data).toMatchObject({scope:'company',companyId:a,companyName:'공식 A'});
  const scoped=seed(DATASETS.varied.slice(0,3),{extras:false}),reference=await get(scoped,ids.admin);
  expect(result.data.analyses).toEqual(reference.data.analyses);expect(result.data.population).toEqual(reference.data.population);expect(result.data.prePopulation).toEqual(reference.data.prePopulation);
  const other=await get(h,ids.admin,'?companyId='+b);expect(other.status).toBe(200);expect(other.data.analyses).not.toEqual(result.data.analyses);
  const zero=await get(h,ids.admin,'?companyId='+empty);expect(zero.status).toBe(200);expect(zero.data.population.n).toBe(0);expect(zero.data.prePopulation.n).toBe(0);
  for(const query of ['?companyId=bad','?companyId='+a+'&company=동일','?organizationId=x'])expect((await get(h,ids.admin,query)).status).toBe(400);
  for(const id of [foreign,crypto.randomUUID()])expect((await get(h,ids.admin,'?companyId='+id)).status).toBe(403);
  for(const actor of [ids.counselor,ids.participant,ids.other])expect((await get(h,actor,'?companyId='+a)).status).toBe(403);
  expect(JSON.stringify(result.data)).not.toMatch(/개인-|01012341234|응답원문|자유의견원문/);
});

// Legacy figures for the same people (company filter as legacy S.rep.company).
async function legacyFigures(page,list,company='전체'){
  await page.goto(LEGACY);
  return page.evaluate(({list,template,company})=>{
    DB.length=0;
    list.forEach((p,i)=>DB.push({...structuredClone(template),id:'L'+i,company:p.company,pre:p.pre,post:p.post}));
    S.rep={company};
    const d=repData(false);if(!d.N)return {N:0};
    const div=document.createElement('div');const cells=sel=>[...div.querySelectorAll(sel)].map(e=>[...e.children].map(c=>c.textContent.trim()));
    div.innerHTML=rp1(d);const t1=cells('table tr'),tiles=[...div.querySelectorAll('.tile b')].map(b=>b.textContent.trim());
    div.innerHTML=rp2(d);const t2=cells('table tr');
    return {N:d.N,t1,tiles,t2};
  },{list,template:TEMPLATE,company});
}
const n=s=>Number(String(s).replace(/[^0-9.+-]/g,''));
function expectSameAsLegacy(L,r1,N){
  expect(N).toBe(L.N);
  const row=label=>L.t1.find(r=>r[0]===label).slice(1);
  expect(r1.areas.map(a=>a.name)).toEqual(L.t1[0].slice(1));
  expect(r1.areas.map(a=>a.pre)).toEqual(row('사전_평균').map(n));
  expect(r1.areas.map(a=>a.post)).toEqual(row('사후_평균').map(n));
  expect(r1.areas.map(a=>a.rate)).toEqual(row('변화율(%)').map(n));
  expect(L.tiles).toEqual([`${N}명`,String(r1.total.pre),String(r1.total.post),`${r1.total.rate}% ${r1.total.rate>0?'▲':r1.total.rate<0?'▼':''}`.trim()]);
  // rp2: area difference (every 4th cell of "변화 스코어(Point)") and full area ranking ("종합 1st".."5th").
  const diff=L.t2.find(r=>r[0]==='변화 스코어(Point)').slice(1).filter((_,i)=>i%4===3).map(n);
  expect(r1.areas.map(a=>a.diff)).toEqual(diff);
  const ranks=L.t2[1].filter(c=>c.startsWith('종합')).map(c=>Number(c.replace(/\D/g,'')));
  expect(r1.areas.map(a=>a.rank)).toEqual(ranks);
}

test('8·9·10·11 server figures equal the legacy report for the same answers, including ties and declines',async({page})=>{
  for(const [name,list] of Object.entries(DATASETS)){
    const h=seed(list),r=await get(h,ids.admin);
    expect(r.status,name).toBe(200);
    expect(r.data.population).toEqual({n:list.length,satN:0,detailN:0,excludedInvalid:1});
    expectSameAsLegacy(await legacyFigures(page,list),r.data.analyses.r1,r.data.population.n);
  }
  // The tie dataset really has a tie: equal rates keep area order.
  const tie=(await get(seed(DATASETS.ties),ids.admin)).data.analyses.r1.areas;
  expect(tie[0].rate).toBe(tie[1].rate);expect(tie[0].rank).toBeLessThan(tie[1].rank);
  const decline=(await get(seed(DATASETS.decline),ids.admin)).data.analyses.r1;
  expect(decline.areas.some(a=>a.rate<0)).toBe(true);expect(decline.total.rate).toBeLessThan(0);
});

test('company filter equals the legacy company base and stays inside the organization',async({page})=>{
  const list=DATASETS.varied,h=seed(list);
  const all=await get(h,ids.admin);expect(all.data.officialCompanies.map(c=>[c.id,c.name])).toEqual([...companyIds].map(([name,id])=>[id,name]));
  const ga=await get(h,ids.admin,companyQuery('가 기업'));
  expect(ga.status).toBe(200);expect(ga.data.companyName).toBe('가 기업');
  expectSameAsLegacy(await legacyFigures(page,list,'가 기업'),ga.data.analyses.r1,ga.data.population.n);
  for(const q of ['?company=','?company=%20','?company='+encodeURIComponent('다른 조직 기업'),'?company=x&company=y'])expect((await get(h,ids.admin,q)).status).toBe(400);
});

test('1·4·5·6·12 population is submitted pre and post only; response and reads carry no personal data',async()=>{
  const h=seed(DATASETS.varied),r=await get(h,ids.admin),text=JSON.stringify(r.data);
  expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toBe('no-store');
  expect(Object.keys(r.data).sort()).toEqual(['analyses','generatedAt','officialCompanies','population','post','prePopulation','scope']);
  expect(Object.keys(r.data.analyses)).toEqual(['r1','r2','r3','r4','r5','r6','r7','r8','r9']);
  for(const hidden of ['개인-','응답원문','결과원문','자유의견원문','01012341234','010-9999','u-p','"p000"','x-','other-org',ids.counselor])expect(text).not.toContain(hidden);
  expect(text).not.toMatch(/\[(\d,){14}\d\]/);
  const cols=table=>[...new Set(h.state.reads.filter(x=>x.table===table).flatMap(x=>x.columns.split(',')))].sort();
  expect(cols('participants')).toEqual(['id']);
  expect(cols('assessments')).toEqual(ASSESSMENT_COLUMNS);
  expect(h.state.reads.filter(x=>x.table==='participants').every(x=>x.filters.some(([k,v,op])=>k==='organization_id'&&v===ids.org&&op==='eq'))).toBe(true);
  expect(h.state.reads.filter(x=>x.table==='assessments').flatMap(x=>x.filters.find(([k])=>k==='participant_id')[1]).includes('x-other-org')).toBe(false);
});

test('2 counselor, participant, other roles and unauthenticated requests are refused',async()=>{
  const h=seed(DATASETS.single);
  h.state.tables.user_profiles.push({user_id:'manager-user',organization_id:ids.org,role:'manager',display_name:'고객사'});h.state.users['manager-user']={id:'manager-user',app_metadata:{}};
  for(const [token,status] of [[ids.counselor,403],[ids.participant,403],[ids.other,403],['manager-user',403],[null,401],['unknown-token',401]]){
    const r=await get(h,token);expect(r.status).toBe(status);expect(r.data.analyses).toBeUndefined();
  }
  for(const q of ['?organizationId=other-org','?role=admin','?company=가 기업&scope=all'])expect((await get(h,ids.admin,q)).status).toBe(400);
  expect((await h.call(h.aggregate.handleAdminAggregate,ids.admin,{company:'가 기업'})).status).toBe(400);
  h.state.users[ids.admin].app_metadata={must_change_password:true};
  expect((await get(h,ids.admin)).data).toEqual({error:'PASSWORD_CHANGE_REQUIRED'});
});

test('7 zero population is empty and closed intake preserves previously submitted figures',async()=>{
  const zero=seed([]),r=await get(zero,ids.admin);
  expect(r.status).toBe(200);expect(r.data.population).toEqual({n:0,satN:0,detailN:0,excludedInvalid:1});expect(r.data.analyses).toEqual({r1:null,r2:null,r3:null,r4:null,r5:null,r6:null,r7:null,r8:null,r9:null});
  const empty=seed([],{extras:false}),e=await get(empty,ids.admin);
  expect(e.data).toMatchObject({population:{n:0,excludedInvalid:0},analyses:{r1:null}});
  const off=seed(DATASETS.varied,{postEnabled:false}),o=await get(off,ids.admin);
  expect(o.data).toMatchObject({post:{available:true},population:{n:9},analyses:{r1:{}}});expect(o.data.officialCompanies.map(c=>c.name)).toEqual(['가 기업','나 기업']);
});

test('13 failed reads and invalid stored states fail closed without partial figures',async()=>{
  for(const table of ['participants','assessments']){
    const h=seed(DATASETS.varied);h.state.failReadsOf=table;const r=await get(h,ids.admin);
    expect(r.status).toBe(503);expect(r.data).toEqual({error:'QUERY_FAILED'});
  }
  const dup=seed(DATASETS.varied);dup.state.tables.assessments.push({id:'pre-dup',participant_id:'p001',phase:'pre',status:'submitted',answers:{pre:answers(5,1)[0]}});
  expect((await get(dup,ids.admin)).data).toEqual({error:'ASSESSMENT_STATE_INVALID'});
  const big=harness();big.state.pageSize=37;big.state.postEnabled=true;big.state.tables.participants.length=0;
  const list=people(53,230);list.forEach((p,i)=>{const id='q'+String(i).padStart(4,'0');big.state.tables.participants.push({id,organization_id:ids.org,company_name:p.company,company_id:companyIds.get(p.company)??null});big.state.tables.assessments.push({id:'a'+id,participant_id:id,phase:'pre',status:'submitted',answers:{pre:p.pre}},{id:'b'+id,participant_id:id,phase:'post',status:'submitted',answers:{post:p.post}})});
  const r=await get(big,ids.admin);expect(r.data.population.n).toBe(230);
});

test('response check rejects inconsistent aggregate data',async()=>{
  const {validAggregate}=await import('../../src/live/admin-aggregate-view.js');
  const ok=(await get(seed(DATASETS.varied),ids.admin)).data;expect(validAggregate(ok)).toBe(true);
  const zero=(await get(seed([]),ids.admin)).data;expect(validAggregate(zero)).toBe(true);
  for(const change of [d=>{d.analyses.r1.areas.pop()},d=>{d.analyses.r1.areas[0].rank=d.analyses.r1.areas[1].rank},d=>{d.population.n=0},d=>{d.post.available=false},d=>{d.company='없는 기업'},d=>{d.analyses.r1.total.rate=NaN},d=>{d.scope='all'}]){
    const d=structuredClone(ok);change(d);expect(validAggregate(d)).toBe(false);
  }
});

test.describe('admin aggregate screen',()=>{
  let server;
  test.beforeAll(async()=>{server=await serve('src')});
  test.afterAll(async()=>{await server.close()});
  async function open(page,h,{aggregateStatus=null,beforeAggregate=()=>{}}={}){
    const calls=[];
    await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
    await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
      const request=route.request(),u=new URL(request.url()),body=request.postDataJSON(),token=request.headers().authorization?.replace(/^Bearer /,'');
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}});
      calls.push(u.pathname+u.search);let result;const q='https://fixture.invalid/'+u.search;
      if(u.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;result=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
      else if(u.pathname.endsWith('/secondcareer-account'))result=await h.call(h.account.handleAccount,token,body,request.method());
      else if(u.pathname.endsWith('/secondcareer-admin-public-intake-links'))result=await h.call(h.publicIntakeLinks.handleAdminPublicIntakeLinks,token);
      else if(u.pathname.endsWith('/secondcareer-admin-progress'))result=await h.call(h.progress.handleAdminProgress,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-companies'))result=await h.call(h.companies.handleAdminCompanies,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-directory'))result=await h.call(h.directory.handleAdminDirectory,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-aggregate')){
        await beforeAggregate(request,u);
        result=aggregateStatus?{status:aggregateStatus,data:{error:'FIXTURE'}}:await h.call(h.aggregate.handleAdminAggregate,token,body,request.method(),q);
      }
      else if(u.pathname.endsWith('/secondcareer-assessment'))result=await h.call(h.assessment,token,body,request.method(),q);
      else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
      else throw Error('Unexpected API path: '+u.pathname);
      await route.fulfill({status:result.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(result.data)});
    });
    await page.goto(server.url);
    return calls;
  }
  async function login(page,id='admin01'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01')await page.locator('a[href="#admin-aggregate"]').click()}
  const sec=page=>page.locator('#admin-aggregate');

  const filterPicker=(box,key)=>box.locator(`[data-analysis-group="${key}"]`);
  async function checkFilter(box,key,value){
    if(key==='projectTypes'||key==='industries')await openAdvanced(box);
    const picker=filterPicker(box,key),toggle=picker.locator('[data-analysis-action="filter"]');
    await toggle.click();
    await picker.locator(`[data-analysis-field="${key}"][value="${value}"]`).check();
    await expect(toggle).toHaveAttribute('aria-expanded','false');
  }
  async function useFeature(box,toggle,on=true){await openAdvanced(box);await box.locator(`[data-analysis-toggle="${toggle}"]`).setChecked(on)}
  const usePeriod=box=>useFeature(box,'period');
  async function chooseAxis(box,axis){await useFeature(box,'group');await box.locator('[data-analysis-field="comparisonAxis"]').selectOption(axis)}
  async function openAdvanced(box){
    const button=box.getByRole('button',{name:/상세 통계 분석/});
    if(await button.getAttribute('aria-expanded')==='false')await button.click();
  }
  // 6-D1-4: the candidate list is no longer read on entry. Choosing the direct-selection mode reads it; going back to the
  // whole-filter mode keeps it, so the next 분석 결과 조회 compares the server's target set with it as before.
  // expected: the candidate line, read while the direct-selection checkbox is on (it is not shown once the box is cleared again).
  async function loadCandidates(box,expected,options){
    await openAdvanced(box);
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-target-count]')).toBeVisible({timeout:60_000});
    if(expected)await expect(box).toContainText(expected,options);
    await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).uncheck();
  }

  async function addComparisonPeriod(box,startDate,endDate,label=''){
    await usePeriod(box);await box.getByRole('button',{name:'비교 기간 추가'}).click();
    const period=box.locator('.admin-trend-period').last();
    if(label)await period.getByLabel('기간 이름').fill(label);
    await period.getByLabel('시작일',{exact:true}).fill(startDate);
    await period.getByLabel('종료일',{exact:true}).fill(endDate);
  }

  function analysisFixture(){
    const h=seed(DATASETS.varied.slice(0,3),{extras:false}), a=crypto.randomUUID(), b=crypto.randomUUID(), project=crypto.randomUUID();
    const t=h.state.tables;
    t.client_companies.push({id:a,name:'고객사 A',organization_id:ids.org,status:'inactive'}, {id:b,name:'고객사 B',organization_id:ids.org,status:'active'});
    t.client_projects.push({id:project,name:'완료 사업',company_id:a,organization_id:ids.org,status:'inactive',project_type:'reemployment',start_date:'2026-01-31',end_date:'2026-02-01'});
    t.participants.forEach((p,i)=>{
      const id=crypto.randomUUID();
      for(const row of t.assessments.filter(r=>r.participant_id===p.id)){
        row.participant_id=id;row.submitted_at=`2026-01-0${i+1}T01:00:00Z`;
        if(row.phase==='pre')row.answers.reg.industry=i===2?'비정상':'금융';
      }
      Object.assign(p,{id,display_name:`테스트 ${i+1}`,company_id:i===2?b:a,project_id:i===2?null:project});
    });
    return {h,a,b,project};
  }

  test('6-D1-1 links searchable filters without silently dropping an incompatible project',async({page})=>{
    const {h,b,project}=analysisFixture();
    const otherProject=crypto.randomUUID();
    h.state.tables.client_projects.push({id:otherProject,name:'다른 고객사 사업',company_id:b,organization_id:ids.org,status:'active',
      project_type:'reemployment',start_date:'2026-01-01',end_date:'2026-02-01'});
    const requests=[];
    await open(page,h,{beforeAggregate:(request,url)=>{
      if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),body:request.postDataJSON()});
    }});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');await openAdvanced(box);
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);
    await checkFilter(box,'projectIds',project);
    await checkFilter(box,'companyIds',b);
    await expect(box.locator('[data-analysis-project-conflict]')).toContainText('선택한 프로젝트 1개');
    // Whole-filter mode shows no candidate information; the changed condition is told by the hidden result and its hint.
    await expect(box.locator('[data-analysis-pending]')).toBeVisible();
    await expect(box.getByRole('button',{name:'분석 결과 조회'})).toBeEnabled();

    const picker=filterPicker(box,'projectIds'),toggle=picker.locator('[data-analysis-action="filter"]');
    await toggle.click();
    const search=picker.getByRole('searchbox');
    await expect(search).toBeFocused();
    await expect(picker.locator(`[value="${project}"]`)).toBeChecked();
    await expect(picker.locator(`[value="${otherProject}"]`)).toBeVisible();
    await search.fill('다른 고객사');
    await expect(picker.locator(`[value="${project}"]`)).toBeHidden();
    await search.fill('값 없음');
    await expect(picker.getByText('검색 결과가 없습니다.')).toBeVisible();
    await search.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded','false');
    await expect(toggle).toBeFocused();

    // One action: the candidate lookup (population check) and then the analysis with the same conditions.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-target-count]')).toHaveCount(0);// whole-filter mode: no candidate line (the count below and the lookup request are the checks)
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명');
    expect(requests.filter(r=>r.candidates).at(-1)).toEqual({candidates:true,body:{companyIds:[b],projectIds:[project]}});
    expect(requests.at(-1)).toEqual({candidates:false,body:{companyIds:[b],projectIds:[project]}});
    await expect(box.locator('[data-analysis-refresh-needed]')).toHaveCount(0);
    await box.getByRole('button',{name:/완료 사업.*조건 해제/}).click();
    await expect(box.locator('[data-analysis-project-conflict]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'고객사 B 조건 해제'})).toBeVisible();
    await expect(box.getByRole('button',{name:/완료 사업.*조건 해제/})).toHaveCount(0);
    await toggle.click();
    await search.fill('');
    await expect(picker.locator(`[value="${project}"]`)).toHaveCount(0);
    await expect(picker.locator(`[value="${otherProject}"]`)).toBeVisible();
    await search.press('Escape');

    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-target-count]')).toHaveCount(0);
    await expect(box.getByRole('region',{name:'분석 결과'}).locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await openAdvanced(box);
    await usePeriod(box);await box.getByRole('button',{name:'비교 기간 추가'}).click();
    await expect(box.getByRole('status').filter({hasText:'1기간의 시작일과 종료일'})).toBeVisible();
    await expect(box.getByRole('button',{name:'분석 결과 조회'})).toBeDisabled();
    await box.getByRole('button',{name:'비교 기간 1 삭제'}).click();
    await chooseAxis(box,'company');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    const result=box.getByRole('region',{name:'분석 결과'});
    await expect(result.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    expect(requests.at(-1)).toEqual({candidates:false,body:{companyIds:[b],comparisonAxis:'company'}});
    await expect(result.getByRole('button',{name:/PDF 저장/})).toBeEnabled();
    await expect(result.getByRole('button',{name:/PPT 다운로드/})).toBeEnabled();
    await filterPicker(box,'companyIds').locator('[data-analysis-action="filter"]').click();
    await expect(result.getByRole('button',{name:/PDF 저장/})).toBeEnabled();
    await box.getByRole('button',{name:/고객사 B 조건 해제/}).click();
    await expect(result.getByRole('button',{name:/PDF 저장/})).toBeDisabled();
    await expect(result.getByRole('button',{name:/PPT 다운로드/})).toBeDisabled();
  });

  test('6-D1-1 fits desktop widths with long filters and direct candidates',async({page})=>{
    const {h,a,project}=analysisFixture();
    const longCompany='대한민국중장년경력전환및재취업역량강화지원센터 주식회사';
    h.state.tables.client_companies[0].name=longCompany;
    h.state.tables.client_projects[0].name='지속가능한중장년전직지원및맞춤형경력설계프로그램 장기운영 사업';
    h.state.tables.participants[0].display_name='김푸른하늘새봄나래가람온누리빛나는별';
    await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');await openAdvanced(box);
    await checkFilter(box,'companyIds',a);
    await checkFilter(box,'projectIds',project);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 2명');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('checkbox',{name:/김푸른하늘/}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    for(const width of [1280,1440,1920]){
      await page.setViewportSize({width,height:1000});
      await filterPicker(box,'companyIds').locator('[data-analysis-action="filter"]').click();
      await expect(filterPicker(box,'companyIds').getByRole('checkbox',{name:new RegExp(longCompany)})).toBeVisible();
      expect(await box.evaluate(root=>{
        const bounds=root.getBoundingClientRect();
        return [...root.querySelectorAll('button, input, select, .admin-analysis-picker-panel')].filter(node=>{
          const b=node.getBoundingClientRect();
          return b.width>0&&!node.closest('.scroll')&&(b.left<bounds.left-1||b.right>bounds.right+1);
        }).map(node=>node.textContent.trim()||node.outerHTML);
      })).toEqual([]);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      if(process.env.ANALYSIS_UX_CAPTURES)await page.screenshot({path:`${process.env.ANALYSIS_UX_CAPTURES}/analysis-${width}.png`,fullPage:true});
      await filterPicker(box,'companyIds').getByRole('searchbox').press('Escape');
    }
  });

  test('6-D1-2 compact conditions: names inside the dropdown, auto-close with continuous picks, one-step analysis at 1280/1440/1920',async({page})=>{
    const {h,a,b,project}=analysisFixture();
    const requests=[];
    await open(page,h,{beforeAggregate:(request,url)=>{if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),body:request.postDataJSON()})}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    // Default: whole-filter analysis, direct list and extra settings stay folded, no old two-step buttons or duplicate summary.
    // The default mode is checked even while the extra settings are folded (the checkbox is hidden with the panel, so it is addressed with includeHidden),
    // and the automatic first query was one whole-scope analysis without a candidate download.
    for(const name of [/그룹별 통계 비교하기/,/기간별 통계 비교하기/])await expect(box.getByRole('checkbox',{name,includeHidden:true})).not.toBeChecked();
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/,includeHidden:true})).not.toBeChecked();
    expect(requests).toEqual([{candidates:false,body:{}}]);
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);
    await expect(box.locator('#analysis-advanced')).toBeHidden();
    await expect(box.getByRole('button',{name:'분석 후보 조회'})).toHaveCount(0);
    await expect(box.getByRole('button',{name:'조건으로 분석'})).toHaveCount(0);
    await expect(box.locator('[data-analysis-summary]')).toHaveCount(0);
    const metrics=[];
    for(const width of [1280,1440,1920]){
      await page.setViewportSize({width,height:800});
      const toggle=filterPicker(box,'companyIds').locator('[data-analysis-action="filter"]');
      await toggle.click();
      const first=filterPicker(box,'companyIds').locator(`[data-analysis-field="companyIds"][value="${a}"]`), second=filterPicker(box,'companyIds').locator(`[data-analysis-field="companyIds"][value="${b}"]`);
      await first.check();
      // Continuous picks: the list is still open right after a pick, so a second pick needs no reopening.
      await expect(toggle).toHaveAttribute('aria-expanded','true');
      await second.check();
      const picked=filterPicker(box,'companyIds').locator('.admin-analysis-chip');
      await expect(picked).toHaveText(['고객사 A (비활성)×','고객사 B×']);
      // ...and it closes by itself once the picking pauses.
      await expect(toggle).toHaveAttribute('aria-expanded','false');
      await expect(filterPicker(box,'companyIds').locator('.admin-analysis-picker-panel')).toBeHidden();
      await expect(toggle).toBeFocused();
      // Individual release from the box.
      await filterPicker(box,'companyIds').getByRole('button',{name:'고객사 B 조건 해제'}).click();
      await expect(picked).toHaveText(['고객사 A (비활성)×']);
      await expect(box.locator('[data-analysis-pending]')).toBeVisible();
      const m=await page.evaluate(()=>{
        const el=document.querySelector('[data-analysis-workspace]'),run=el.querySelector('[data-analysis-action="run"]').getBoundingClientRect(),
          advanced=el.querySelector('[data-analysis-action="advanced"]').getBoundingClientRect(),result=el.querySelector('#analysis-result').getBoundingClientRect(),
          section=el.querySelector('#analysis-criteria').closest('section').getBoundingClientRect(),
          boxes=[...el.querySelectorAll('.admin-analysis-picker-box')].filter(x=>x.scrollHeight>x.clientHeight+1).length;
        return {runBottom:Math.round(run.bottom),advancedBottom:Math.round(advanced.bottom),resultTop:Math.round(result.top),conditionsHeight:Math.round(section.height),innerScroll:boxes,
          pageScrollWidth:document.documentElement.scrollWidth,pageScrollHeight:document.documentElement.scrollHeight,viewHeight:innerHeight};
      });
      metrics.push({width,...m});
      expect(m.pageScrollWidth).toBe(width);
      expect(m.innerScroll).toBe(0);
      // The conditions, target line and the analysis button are reachable without scrolling an 800px-high window.
      expect(m.advancedBottom).toBeLessThanOrEqual(m.viewHeight);
      expect(m.runBottom).toBeLessThanOrEqual(m.viewHeight);
      expect(m.conditionsHeight).toBeLessThanOrEqual(420);
      if(process.env.ANALYSIS_UX_CAPTURES)await page.screenshot({path:`${process.env.ANALYSIS_UX_CAPTURES}/compact-${width}.png`,fullPage:true});
    }
    console.log('6-D1-2 metrics',JSON.stringify(metrics));
    // One action: candidates are refreshed (stale after the condition change) and the analysis follows.
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 2명');
    expect(requests.map(r=>r.candidates)).toEqual([true,false]);
    expect(requests.map(r=>r.body)).toEqual([{companyIds:[a]},{companyIds:[a]}]);
    await expect(box.locator('[data-analysis-refresh-needed]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeEnabled();
    // The applied conditions stay in the report (screen result and print copy), not as a second summary under the inputs.
    await expect(box.getByRole('region',{name:'분석 결과'})).toContainText('고객사 A (비활성)');
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    await expect(page.locator('#admin-aggregate-print [data-aggp-meta="분석 조건"]')).toContainText('고객사 A (비활성)');
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    // A condition change blocks the old figures and output until the next 분석 결과 조회.
    await filterPicker(box,'companyIds').getByRole('button',{name:'고객사 A (비활성) 조건 해제'}).click();
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    // Extra settings open on demand and keep their meaning (그룹별 비교 / 성과 추이 fields of the same request).
    await box.getByRole('button',{name:/상세 통계 분석/}).click();
    // Each analysis function is a checkbox; its inputs appear only once it is switched on (6-D1-5).
    for(const name of ['특정 내담자만 분석하기','그룹별 통계 비교하기','기간별 통계 비교하기'])await expect(box.getByRole('checkbox',{name})).not.toBeChecked();
    await expect(box.getByLabel('비교 기준')).toHaveCount(0);await expect(box.getByRole('button',{name:'비교 기간 추가'})).toHaveCount(0);
    await useFeature(box,'group');await expect(box.getByLabel('비교 기준')).toBeVisible();
    await usePeriod(box);await expect(box.getByRole('button',{name:'비교 기간 추가'})).toBeVisible();
    await expect(box.getByLabel('비교 축')).toHaveCount(0);
    await chooseAxis(box,'company');
    await expect(box.getByRole('button',{name:/상세 통계 분석 · 그룹별 비교: 고객사/})).toBeVisible();
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    // No filter and no selection: the whole scope with the comparison, no candidate lookup.
    expect(requests.map(r=>[r.candidates,r.body])).toEqual([[false,{comparisonAxis:'company'}]]);
    await expect(box.locator('[data-analysis-detail^="comparison:"]')).toHaveCount(2);
    void project;
  });

  // D6-07 / UX-02: people with the same name differ by official customer, project and pre submission date; search covers all three.
  test('the customer filter selects unclassified participants independently of their career name',async({page})=>{
    const h=seed(DATASETS.single,{extras:false}), p=h.state.tables.participants[0];
    p.company_id=null;
    const requests=[];
    await open(page,h,{beforeAggregate:(request)=>{if(request.method()==='POST')requests.push(request.postDataJSON())}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');await openAdvanced(box);
    await checkFilter(box,'companyIds','__unclassified');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    expect(requests.slice(-2)).toEqual([{companyIds:[null]},{companyIds:[null]}]);
    await expect(box.getByRole('region',{name:'분석 결과'})).toContainText('고객사 미분류');
  });

  test('D6-07 same names are told apart, search covers name/customer/project, and page/all/clear selection survives search and paging',async({page})=>{
    const fx=crowdFixture(),{h,a,b}=fx,t=h.state.tables;
    const twin=[t.participants[0],t.participants[2]];for(const p of twin)p.display_name='동명 이';
    const requests=[];
    await open(page,h,{beforeAggregate:(request,url)=>{if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),body:request.postDataJSON()})}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), people=box.locator('[data-analysis-person]'), search=box.locator('[data-analysis-search]');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('thead th')).toHaveText(['선택','내담자','고객사','프로젝트','사전 제출일 (한국시간)']);
    const find=async q=>{await search.fill(q);await search.press('Enter')};
    for(const width of [1280,1440,1920]){
      await page.setViewportSize({width,height:800});
      const m=await page.evaluate(()=>{const el=document.querySelector('[data-analysis-workspace]'),table=el.querySelector('.admin-table-scroll');
        return {page:document.documentElement.scrollWidth,tableOver:table.scrollWidth-table.clientWidth,buttonsTop:new Set([...el.querySelectorAll('[data-analysis-action$="-select"],[data-analysis-action$="-clear"]')].map(b=>Math.round(b.getBoundingClientRect().top))).size}});
      expect(m.page).toBe(width);expect(m.tableOver).toBe(0);
      console.log('D6-07 layout',width,JSON.stringify(m));
      if(process.env.ANALYSIS_UX_CAPTURES)await page.screenshot({path:`${process.env.ANALYSIS_UX_CAPTURES}/direct-${width}.png`,fullPage:true});
    }
    await find('동명');
    await expect(box.locator('[data-analysis-search-count]')).toContainText('검색 결과 2명');
    const inA=box.getByRole('checkbox',{name:'동명 이 선택 (고객사 A · 완료 사업)'}), inB=box.getByRole('checkbox',{name:'동명 이 선택 (고객사 B · 프로젝트 미분류)'});
    await expect(inA).toHaveCount(1);await expect(inB).toHaveCount(1);
    await expect(box.locator('tbody tr').filter({hasText:'고객사 B'})).toContainText('2026. 1. 1.');
    // Customer and project names are searchable as well.
    await find('고객사 B');await expect(box.locator('[data-analysis-search-count]')).toContainText('검색 결과 1명');
    await inB.check();
    await find('완료 사업');await expect(box.locator('[data-analysis-search-count]')).toContainText('검색 결과 129명');
    await box.getByRole('button',{name:'현재 페이지 전체 선택'}).click();
    await expect(box).toContainText('선택 26명');
    await find('');await box.getByRole('button',{name:'다음 후보'}).click();await box.getByRole('button',{name:'이전 후보'}).click();
    await expect(box).toContainText('선택 26명');
    // A compound filter narrows the list to customer B only; the same-name person of customer A is gone.
    await checkFilter(box,'companyIds',b);
    await box.getByRole('button',{name:'후보 다시 조회'}).click();
    await expect(box).toContainText('후보 1명 · 선택 0명');
    await expect(inB).toHaveCount(1);await expect(inA).toHaveCount(0);
    await filterPicker(box,'companyIds').getByRole('button',{name:'고객사 B 조건 해제'}).click();
    await box.getByRole('button',{name:'후보 다시 조회'}).click();
    await expect(box).toContainText('후보 130명 · 선택 0명');
    // 조건 결과 전체 선택 covers every candidate, not only the page or the search result; 선택 전체 해제 empties it.
    await find('동명');
    await box.getByRole('button',{name:'조건 결과 전체 선택 (130명)'}).click();
    await expect(box).toContainText('선택 130명');await expect(box.getByRole('button',{name:/조건 결과 전체 선택/})).toBeDisabled();
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 130명');
    // Within the limit the exact IDs are sent, as before.
    expect(requests.map(r=>r.body.participantIds?.length)).toEqual([130]);
    await expect(box.getByRole('region',{name:'분석 결과'})).toContainText('선택 내담자 130명 (조건 결과 전체)');
    await box.getByRole('button',{name:'선택 전체 해제'}).click();
    await expect(box).toContainText('선택 0명');await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명');
    expect(requests.at(-1).body).toEqual({participantIds:[]});
    void a;
  });

  // PERF-02: 64 KiB is about 1,680 IDs. No splitting; an all-candidate selection becomes the equivalent filter-only request.
  test('PERF-02 a large direct selection never exceeds 64 KiB: all candidates go as the filter request, a partial oversize is refused before sending',async({page})=>{
    test.setTimeout(120_000);
    const {h}=crowdFixture(1750);
    const requests=[];
    await open(page,h,{beforeAggregate:(request,url)=>{if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),bytes:Buffer.byteLength(request.postData()??''),body:request.postDataJSON()})}});
    await login(page);
    const started=Date.now(), lookup=page.waitForResponse(r=>r.url().includes('view=candidates'));
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await loadCandidates(box,'후보 1750명',{timeout:30_000});
    const lookupMs=Date.now()-started;
    const candidateBytes=(await (await lookup).body()).length;
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('button',{name:'조건 결과 전체 선택 (1750명)'}).click();
    await expect(box.locator('[data-analysis-selection-limit]')).toHaveCount(0);
    requests.length=0;
    const runStarted=Date.now();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1750명',{timeout:60_000});
    const analysisMs=Date.now()-runStarted;
    expect(requests.map(r=>[r.candidates,r.body])).toEqual([[false,{}]]);
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    await expect(page.locator('#admin-aggregate-print [data-aggp-meta="분석 조건"]')).toContainText('선택 내담자 1750명 (조건 결과 전체)');
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    // One page fewer (1,725 people) cannot be sent as IDs and is not split: refused on screen, nothing is requested.
    await box.getByRole('button',{name:'현재 페이지 선택 해제'}).click();
    await expect(box).toContainText('선택 1725명');
    await expect(box.locator('[data-analysis-selection-limit]')).toContainText('한 번에 보낼 수 있는 범위(약 1,679명)');
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('한 번에 보낼 수 있는 범위');
    expect(requests).toEqual([]);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    // A selection that fits is sent with its exact IDs, below the limit.
    await box.getByRole('button',{name:'선택 전체 해제'}).click();
    await box.getByRole('button',{name:'현재 페이지 전체 선택'}).click();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 25명');
    expect(requests.map(r=>r.body.participantIds?.length)).toEqual([25]);
    expect(Math.max(...requests.map(r=>r.bytes))).toBeLessThanOrEqual(64*1024);
    console.log('PERF metrics',JSON.stringify({candidates:1750,candidateBytes,bytesPerRow:Math.round(candidateBytes/1750),lookupMs,analysisMs}));
  });

  test('UX-PERF a server count that differs from the candidates hides the figures, reloads candidates next time and never edits a direct selection silently',async({page})=>{
    const {h,a}=analysisFixture(),t=h.state.tables;
    const requests=[];
    await open(page,h,{beforeAggregate:(request,url)=>{if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),body:request.postDataJSON()})}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), print=box.getByRole('button',{name:'통합보고서 9종 인쇄'});
    await loadCandidates(box,'후보 3명');
    // Whole-filter mode: a person registered after the lookup makes the server count 4, not the 3 candidates.
    const extra=structuredClone(t.participants[0]);extra.id=crypto.randomUUID();extra.display_name='나중 등록';t.participants.push(extra);
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('서버의 분석 대상 4명이 조회한 후보 3명과 달라 결과를 표시하지 않았습니다');
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    await expect(box.locator('[data-analysis-refresh-needed]')).toContainText('분석 대상이 후보와 달라');
    expect(requests.map(r=>r.candidates)).toEqual([false]);
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 4명');
    expect(requests.map(r=>r.candidates)).toEqual([true,false]);
    // Direct mode: a selected person moved to another customer outside the filter. The selection is cleared, not trimmed.
    await checkFilter(box,'companyIds',a);
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box).toContainText('후보 3명 · 선택 0명');
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();await box.getByRole('checkbox',{name:/^테스트 2 선택/}).check();
    t.participants.find(p=>p.display_name==='테스트 2').company_id=crypto.randomUUID();
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('서버의 분석 대상 1명이 조회한 선택 2명과 달라');
    await expect(box.getByRole('status')).toContainText('직접 선택은 새 후보 목록에서 다시 선택해 주세요');
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);await expect(print).toBeDisabled();
    // The next run reloads the candidates and stops for a new choice instead of analysing anyone automatically.
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('분석 대상이 바뀌어 후보를 다시 불러왔습니다');
    expect(requests.map(r=>r.candidates)).toEqual([true]);
    await expect(box).toContainText('후보 2명 · 선택 0명');
    // A selected person deleted outright is refused by the server (403) and handled the same way.
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();
    t.participants.splice(t.participants.findIndex(p=>p.display_name==='테스트 1'),1);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('직접 선택을 비웠습니다');
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box).toContainText('후보 1명 · 선택 0명');
  });

  // 6-D1-2: the candidate view and the analysis fingerprint their sorted ID sets the same way. Equal head counts with
  // different people are caught, also when a bulk all-candidate selection is sent without IDs (PERF-02).
  test('6-D1-2 same head count, different people: the ID-set fingerprint blocks the figures in whole-filter and bulk direct modes',async({page})=>{
    test.setTimeout(150_000);
    // Whole-filter mode: one person leaves, another joins after the lookup. The count stays 3.
    const {h}=analysisFixture(),t=h.state.tables;
    const requests=[],responses=[];
    page.on('response',r=>{if(r.url().includes('secondcareer-admin-aggregate')&&r.request().method()==='POST'){const e={candidates:r.url().includes('view=candidates'),data:null};responses.push(e);r.json().then(d=>{e.data=d},()=>{})}});
    const settled=async n=>{await expect.poll(()=>responses.length>=n&&responses.every(e=>e.data)).toBe(true)};
    await open(page,h,{beforeAggregate:(request,url)=>{if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),body:request.postDataJSON()})}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), print=box.getByRole('button',{name:'통합보고서 9종 인쇄'});
    await loadCandidates(box,'후보 3명');
    await settled(1);const lookup=responses.find(r=>r.candidates).data;
    expect(lookup.candidateDigest).toMatch(/^[0-9a-f]{64}$/);expect(JSON.stringify(lookup)).not.toContain('participantIds');
    const left=t.participants.splice(1,1)[0],joined={...structuredClone(left),id:crypto.randomUUID(),display_name:'나중 등록'};
    t.participants.push(joined);
    for(const row of t.assessments.filter(r=>r.participant_id===left.id))t.assessments.push({...structuredClone(row),id:row.id+'-joined',participant_id:joined.id});
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('서버의 분석 대상은 3명으로 같지만 조회한 후보와 대상자가 달라 결과를 표시하지 않았습니다');
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    await expect(box.locator('[data-analysis-refresh-needed]')).toContainText('분석 대상이 후보와 달라');
    await settled(2);const blocked=responses.at(-1).data;expect(blocked.targetCount).toBe(3);expect(blocked.targetDigest).toMatch(/^[0-9a-f]{64}$/);expect(blocked.targetDigest).not.toBe(lookup.candidateDigest);
    // The next run reloads the candidates and analyses the new set; its fingerprint matches.
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    expect(requests.map(r=>r.candidates)).toEqual([true,false]);
    await settled(4);expect(responses.at(-1).data.targetDigest).toBe(responses.at(-2).data.candidateDigest);
    await expect(print).toBeEnabled();
    // Zero direct selection: the empty set has its own fingerprint and still analyses 0 people.
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명');
    expect(requests.at(-1).body).toEqual({participantIds:[]});
  });

  test('6-D1-2 bulk all-candidate selection sent without IDs: a swapped person with the same total is refused and the selection is not kept',async({page})=>{
    test.setTimeout(180_000);
    const {h}=crowdFixture(1700),t=h.state.tables;
    const requests=[];
    await open(page,h,{beforeAggregate:(request,url)=>{if(request.method()==='POST')requests.push({candidates:url.searchParams.has('view'),bytes:Buffer.byteLength(request.postData()??''),body:request.postDataJSON()})}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), print=box.getByRole('button',{name:'통합보고서 9종 인쇄'});
    await loadCandidates(box,'후보 1700명',{timeout:60_000});
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('button',{name:'조건 결과 전체 선택 (1700명)'}).click();
    await expect(box).toContainText('선택 1700명');
    // After the selection one selected person is removed and an unselected person appears: still 1,700.
    const left=t.participants.splice(5,1)[0],joined={...structuredClone(left),id:crypto.randomUUID(),display_name:'선택하지 않은 사람'};
    t.participants.push(joined);
    for(const row of t.assessments.filter(r=>r.participant_id===left.id))t.assessments.push({...structuredClone(row),id:row.id+'-joined',participant_id:joined.id});
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('서버의 분석 대상은 1700명으로 같지만 조회한 선택과 대상자가 달라 결과를 표시하지 않았습니다',{timeout:60_000});
    await expect(box.getByRole('status')).toContainText('직접 선택은 새 후보 목록에서 다시 선택해 주세요');
    // The request carried no IDs (64 KiB rule kept), and nothing from the response is shown or printable.
    expect(requests.map(r=>[r.candidates,r.body])).toEqual([[false,{}]]);expect(requests[0].bytes).toBeLessThanOrEqual(64*1024);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);
    // The next run reloads the candidates and stops for a new choice instead of analysing anyone automatically.
    requests.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('분석 대상이 바뀌어 후보를 다시 불러왔습니다',{timeout:60_000});
    expect(requests.map(r=>r.candidates)).toEqual([true]);
    await expect(box).toContainText('후보 1700명 · 선택 0명');
    // Selecting the refreshed set again analyses it: same request shape, fingerprint now matches.
    await box.getByRole('button',{name:'조건 결과 전체 선택 (1700명)'}).click();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1700명',{timeout:60_000});
    expect(requests.at(-1).body).toEqual({});
  });

  test('UX-01 a customer workspace names its customer, not the whole organization, on screen, in print and in PPT',async({page})=>{
    const {h,a}=analysisFixture();
    for(const company of h.state.tables.client_companies)Object.assign(company,{status:'active',start_date:'2026-01-01',end_date:'2026-12-31',pm_name:'담당자',pm_email:'test@example.invalid',pm_phone:'01000000000',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'});
    await routePptx(page);await open(page,h);await login(page);
    await page.locator('a[href="#admin-companies"]').click();
    await page.locator(`[data-company-id="${a}"]`).getByRole('button',{name:'운영 현황 보기'}).click();
    await page.locator('[data-company-dashboard-tab="aggregate"]').click();
    
    const box=page.locator('.admin-company-view [data-analysis-workspace]');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 2명');
    const result=box.getByRole('region',{name:'분석 결과'});
    await expect(result).toContainText('고객사 고객사 A 전체 (추가 조건 없음) · 필터에 해당하는 전체 내담자');
    await expect(result).not.toContainText('조직 전체');
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    const meta=page.locator('#admin-aggregate-print [data-aggp-meta="분석 조건"]');
    await expect(meta).toContainText('고객사 고객사 A 전체 (추가 조건 없음)');await expect(meta).not.toContainText('조직 전체');
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    const [dl]=await Promise.all([page.waitForEvent('download'),box.getByRole('button',{name:'통합보고서 PPT 다운로드'}).click()]);
    const text=(await readPptx(fs.readFileSync(await dl.path()))).text.join(' ').replace(/\s+/g,' ');
    expect(text).toContain('고객사 고객사 A 전체 (추가 조건 없음)');expect(text).not.toContain('조직 전체');
    // With a condition the customer still leads the summary.
    await checkFilter(box,'projectTypes','reemployment');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(result).toContainText('고객사 고객사 A · 유형 재취업지원서비스');
  });

  test('compound candidate selection matches analysis, breakdowns and safe printing',async({page})=>{
    const {h,a,project}=analysisFixture();await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), field=key=>box.locator(`[data-analysis-field="${key}"]`);
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(3);
    await expect(box.getByText('테스트 3',{exact:true})).toBeVisible();
    await expect(box.locator('[data-analysis-person]').first()).toHaveAttribute('aria-label',/^테스트 3 선택 \(/);
    await checkFilter(box,'companyIds',a);await checkFilter(box,'projectIds',project);
    await checkFilter(box,'projectTypes','reemployment');await checkFilter(box,'industries','금융');
    await field('basis').selectOption('project');
    await openAdvanced(box);
    await chooseAxis(box,'project');
    await addComparisonPeriod(box,'2026-01-01','2026-01-31','1차 운영');
    await addComparisonPeriod(box,'2026-02-01','2026-02-28','2차 운영');
    await addComparisonPeriod(box,'2026-03-01','2026-03-01','종료 확인');
    await box.getByRole('button',{name:'후보 다시 조회'}).click();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(2);
    await box.getByRole('checkbox',{name:'테스트 2 선택'}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await expect(box).toContainText('사업기간이 여러 구간에 걸친 내담자 1명');
    await expect(box.getByText('자료 없음',{exact:true})).toBeVisible();
    await box.getByRole('button',{name:'완료 사업',exact:true}).click();
    await expect(box.locator('[data-agg-base]')).toContainText('완료 사업');
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    const report=page.locator('#admin-aggregate-print');
    await expect(report.locator('[data-aggp]')).toHaveCount(9);
    await expect(report.locator('[data-aggp-meta="분석 조건"]')).toContainText('선택 내담자 1명');
    await expect(report).not.toContainText('테스트 2');
    // 6-A: the executed comparison and trend summary tables carry the same figures as the screen.
    for(const kind of ['comparison','trend']){
      const screen=await box.locator('[data-analysis-summary-table="'+kind+'"] tbody tr').evaluateAll(r=>r.map(x=>[...x.cells].map(c=>c.textContent.trim()).join('|')));
      const chart='[data-breakdown-chart="'+kind+'"]';
      expect(await report.locator(chart).evaluateAll(nodes=>nodes.map(e=>e.outerHTML))).toEqual(
        await box.locator(chart).evaluateAll(nodes=>nodes.map(e=>e.outerHTML)));
      await expect(report.locator(chart)).toHaveAttribute('aria-label',/대응 1명.*사전.*사후.*변화율/);
      const printed=await report.locator('[data-aggp-summary-table="'+kind+'"] tbody tr').evaluateAll(r=>r.map(x=>[...x.cells].map(c=>c.textContent.trim()).join('|')));
      expect(printed.length).toBeGreaterThan(0);expect(printed).toEqual(screen);
    }
    await expect(report.locator('[data-aggp-summary] h2')).toHaveText('집단 비교·기간별 추이 요약');
    expect(await report.locator('[data-aggp-summary]').evaluate(e=>[e.previousElementSibling.dataset.aggp,e.nextElementSibling.hasAttribute('data-aggp-appendix')])).toEqual(['r9',true]);   // the appendix closes the report
    expect(await report.locator('.aggp-head + [data-aggp-toc] + [data-aggp-overview] + [data-aggp]').evaluate(e=>e.dataset.aggp)).toBe('r1');
    await expect(report.locator('[data-aggp-meta="집계 시각"]')).toContainText(/\(KST\)$/);
    // A long summary table is cut by rows over several A4 pages (header row repeated, rows whole), exactly as the PPTX cuts it.
    await page.setViewportSize({width:1100,height:700});
    const pagesOf=async()=>{const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true}),s=pdf.toString('latin1');const counts=[...s.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/g)].map(m=>+m[1]).concat([...s.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages/g)].map(m=>+m[1]));return {n:Math.max(...counts),boxes:[...s.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m=>[+m[1],+m[2]])}};
    const long=await page.evaluate(async()=>{
      const L=await import('/live/report-layout.js');
      const h=document.createElement('div');h.id='admin-aggregate-ppt';h.innerHTML=document.getElementById('admin-aggregate-print').innerHTML;document.body.appendChild(h);
      const t=h.querySelector('[data-aggp-summary-table="comparison"]'),tb=t.tBodies[0],before=tb.rows.length;for(let i=0;i<80;i++)tb.appendChild(tb.rows[0].cloneNode(true));
      const res=L.layoutStable(h.firstElementChild),pages=L.renderPdfPages(res);pages.id='admin-aggregate-pages';h.remove();document.getElementById('admin-aggregate-pages')?.remove();document.body.appendChild(pages);document.body.classList.add('agg-printing');
      const chunks=[...pages.querySelectorAll('[data-aggp-summary-table="comparison"]')];
      return {before,domPages:res.pages.length,rows:chunks.map(c=>c.rows.length),heads:chunks.map(c=>c.rows[0].cells[0].textContent.trim()),head:getComputedStyle(t).breakInside};
    });
    await page.emulateMedia({media:'print'});const after=await pagesOf();await page.emulateMedia({media:null});
    await page.evaluate(()=>{document.getElementById('admin-aggregate-pages')?.remove();document.body.classList.remove('agg-printing')});
    expect(long.rows.length).toBeGreaterThanOrEqual(3);expect(long.heads.every(x=>x==='대상')).toBe(true);
    expect(long.rows.reduce((n,r)=>n+r-1,0)).toBe(long.before+80);              // every body row exactly once
    expect(after.n).toBe(long.domPages);expect(after.n).toBeGreaterThanOrEqual(12+3);
    for(const [w,h] of after.boxes){expect(w).toBeGreaterThan(h);expect(Math.abs(w-841.9)).toBeLessThan(2)}
    await box.getByRole('checkbox',{name:'테스트 2 선택'}).uncheck();
    await expect(report).toHaveCount(0);await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명');
  });

  test('the calendar editor blocks incomplete, duplicate and overlapping submission periods before requesting',async({page})=>{
    const {h}=analysisFixture(), requests=[];
    await open(page,h,{beforeAggregate:request=>{if(request.method()==='POST')requests.push(request.postDataJSON())}});
    await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), run=box.getByRole('button',{name:'분석 결과 조회'});
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    await openAdvanced(box);
    await addComparisonPeriod(box,'2026-01-01','2026-01-02');
    await addComparisonPeriod(box,'2026-01-01','2026-01-02');
    await expect(box).toContainText('같은 기간을 두 번 추가할 수 없습니다.');
    await expect(run).toBeDisabled();
    const second=box.getByRole('group',{name:'비교 기간 2'});
    await second.getByLabel('종료일').fill('2026-01-03');
    await second.getByLabel('시작일').fill('2026-01-02');
    await expect(box).toContainText('기간이 겹칠 수 없습니다.');
    await expect(run).toBeDisabled();
    expect(requests).toEqual([{}]);
    await second.getByLabel('시작일').fill('2026-01-03');
    await expect(run).toBeEnabled();
    await run.click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    expect(requests.slice(-2)).toEqual([
      {trendBasis:'pre',trendPeriods:[{startDate:'2026-01-01',endDate:'2026-01-02'},{startDate:'2026-01-03',endDate:'2026-01-03'}]},
      {...requests.at(-2),trendGranularity:'custom'},
    ]);
    const add=box.getByRole('button',{name:'비교 기간 추가'});
    for(let i=2;i<12;i++)await add.click();
    await expect(add).toBeDisabled();
    await expect(box.locator('.admin-trend-period')).toHaveCount(12);
  });

  test('late filtered response cannot restore figures or printing after a filter change',async({page})=>{
    const {h}=analysisFixture();let release=()=>{},hold=false;
    await open(page,h,{beforeAggregate:(request,u)=>{
      if(hold&&request.method()==='POST'&&!u.searchParams.has('view'))return new Promise(resolve=>{release=resolve});
    }});await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    hold=true;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toHaveText('조회 중입니다.');
    const delayed=page.waitForResponse(r=>r.url().endsWith('secondcareer-admin-aggregate')&&r.request().method()==='POST');
    await checkFilter(box,'industries','__unclassified');release();await delayed;
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(1);
    await expect(box.locator('[data-analysis-person]').first()).toHaveAttribute('aria-label',/^테스트 3 선택 \(/);
  });

  // 5-G: 130 people cross the 100-row server page and span six 25-row screen pages.
  function crowdFixture(total=130){
    const fx=analysisFixture(), t=fx.h.state.tables, source=t.participants[0];
    const rows=t.assessments.filter(r=>r.participant_id===source.id);
    for(let k=3;k<total;k++){
      const id=crypto.randomUUID();
      t.participants.push({...source,id,auth_user_id:'u-'+id,display_name:`테스트 ${k+1}`});
      for(const row of rows)t.assessments.push({...structuredClone(row),id:`${row.phase}-${id}`,participant_id:id});
    }
    t.participants.forEach((p,k)=>{for(const row of t.assessments.filter(r=>r.participant_id===p.id))row.submitted_at=new Date(Date.UTC(2026,0,1)+k*3600e3).toISOString()});
    return fx;
  }

  test('5-G selection survives page changes across 130 candidates and matches the analysed count',async({page})=>{
    const {h}=crowdFixture();await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), people=box.locator('[data-analysis-person]');
    await loadCandidates(box,'후보 130명');
    await expect(people).toHaveCount(0);
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(people).toHaveCount(25);
    await expect(people.first()).toHaveAttribute('aria-label',/^테스트 130 선택 \(/);
    await box.getByRole('checkbox',{name:'테스트 130 선택'}).check();
    const next=box.getByRole('button',{name:'다음 후보'});
    for(let i=0;i<5;i++)await next.click();
    await expect(people).toHaveCount(5);await expect(next).toBeDisabled();
    await expect(box.getByRole('checkbox',{name:'테스트 1 선택'})).not.toBeChecked();
    await box.getByRole('checkbox',{name:'테스트 1 선택'}).check();
    await expect(box).toContainText('후보 130명 · 선택 2명');
    for(let i=0;i<5;i++)await box.getByRole('button',{name:'이전 후보'}).click();
    await expect(box.getByRole('checkbox',{name:'테스트 130 선택'})).toBeChecked();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 2명');
    // The same people stay selected through a re-analysis, but changing a filter drops the selection and returns to page one.
    await checkFilter(box,'projectTypes','reemployment');
    await box.getByRole('button',{name:'후보 다시 조회'}).click();
    // The unassigned third person has no project, so the type filter leaves 129 of the 130.
    await expect(box).toContainText('후보 129명 · 선택 0명');
    await expect(people).toHaveCount(25);
    // Without "selected only", every candidate is analysed; an explicit empty selection analyses nobody.
    await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).uncheck();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 129명');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명');
  });

  test('5-G empty populations explain themselves and a lost admin role discards figures and printing',async({page})=>{
    const {h}=analysisFixture();await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(3);
    await page.evaluate(()=>{window.print=()=>{}});
    // No candidate matches this type: analysis and print both stay coherent and show no invented figures.
    await checkFilter(box,'projectTypes','corporate_consulting');
    await box.getByRole('button',{name:'후보 다시 조회'}).click();
    await expect(box).toContainText('후보 0명');await expect(box).toContainText('해당 조건의 후보가 없습니다.');
    await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).uncheck();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명 · 사전·사후 대응 0명 · 만족도 0명 · 8번 유효 사전진단 0명');
    await expect(box.locator('[data-agg-empty], [data-agg-base]').first()).toBeVisible();
    await expect(box).not.toContainText(/NaN|undefined|null/);
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    await expect(page.locator('#admin-aggregate-print [data-aggp]')).toHaveCount(9);
    await expect(page.locator('#admin-aggregate-print')).not.toContainText(/NaN|undefined|null/);
    // The server no longer treats this account as an administrator: the next analysis fails and removes the old print copy.
    h.state.tables.user_profiles.find(r=>r.user_id===ids.admin).role='counselor';
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    await expect(box.getByRole('status')).not.toHaveText('');
  });

  test('5-G conditioned print keeps names out, carries the condition summary and fits A4 pages',async({page})=>{
    const {h,a,project}=analysisFixture();await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await checkFilter(box,'companyIds',a);
    await openAdvanced(box);
    await chooseAxis(box,'project');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(2);
    await box.getByRole('checkbox',{name:'테스트 1 선택'}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    const root=page.locator('#admin-aggregate-print');
    await expect(root.locator('[data-aggp-meta="분석 조건"]')).toContainText('고객사 A');
    await expect(root.locator('[data-aggp-meta="분석 조건"]')).toContainText('선택 내담자 1명');
    await expect(root.locator('[data-aggp-meta="사전·사후 참여 인원"]')).toContainText('1명');
    const viewport=page.viewportSize();await page.setViewportSize({width:1062,height:700});await page.emulateMedia({media:'print'});
    const layout=await page.evaluate(()=>{
      const el=document.getElementById('admin-aggregate-pages'),over=[];
      for(const pg of el.querySelectorAll(':scope > .aggp-page')){const pr=pg.getBoundingClientRect();for(const n of pg.querySelectorAll('*')){const r=n.getBoundingClientRect();if(r.width&&(r.right>pr.right+0.5||r.bottom>pr.bottom+0.5))over.push(n.tagName+'.'+n.className)}}
      return {over,app:getComputedStyle(document.getElementById('app')).display,shown:getComputedStyle(el).display,text:el.innerText};
    });
    const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true});
    await page.emulateMedia({media:null});await page.setViewportSize(viewport);
    expect(layout).toMatchObject({over:[],app:'none',shown:'block'});
    for(const word of ['테스트 1','테스트 2','테스트 3','01012341234','NaN','undefined'])expect(layout.text).not.toContain(word);
    expect((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)||[]).length).toBeGreaterThanOrEqual(9);
    const boxes=[...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m=>[+m[1],+m[2]]);
    expect(boxes.length).toBeGreaterThanOrEqual(9);for(const [w,h] of boxes){expect(w).toBeGreaterThan(h);expect(Math.abs(w-841.9)).toBeLessThan(2)}
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    await expect(root).toHaveCount(0);
  });

  test('6-A3 conditioned PPTX equals the conditioned print copy, keeps names out and is blocked once the condition changes',async({page})=>{
    const {h,a,project}=analysisFixture();await routePptx(page);await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), field=key=>box.locator(`[data-analysis-field="${key}"]`);
    const ppt=box.getByRole('button',{name:'통합보고서 PPT 다운로드'});
    await expect(ppt).toBeEnabled();
    await checkFilter(box,'companyIds',a);await checkFilter(box,'projectIds',project);
    await expect(ppt).toBeDisabled();
    await field('basis').selectOption('project');
    await openAdvanced(box);
    await chooseAxis(box,'project');
    await addComparisonPeriod(box,'2026-01-01','2026-01-31','1차 운영');
    await addComparisonPeriod(box,'2026-02-01','2026-02-28','2차 운영');
    await addComparisonPeriod(box,'2026-03-01','2026-03-01','종료 확인');
    for(let day=2;day<=10;day++){
      const date='2026-03-'+String(day).padStart(2,'0');
      await addComparisonPeriod(box,date,date);
    }
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(2);
    await box.getByRole('checkbox',{name:'테스트 2 선택'}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await expect(ppt).toBeEnabled();
    await expect(box.getByRole('heading',{name:'사용자 지정 기간 비교',exact:true,level:3})).toBeVisible();
    // Print copy first: the comparison and trend summary tables to compare with.
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    const report=page.locator('#admin-aggregate-print');
    const printed={};
    for(const kind of ['comparison','trend'])printed[kind]=await report.locator('[data-aggp-summary-table="'+kind+'"] tbody tr').evaluateAll(r=>r.map(x=>[...x.cells].map(c=>c.textContent.trim().replace(/\s+/g,' ')).join('|')));
    const chartLabels=await report.locator('[data-breakdown-chart]').evaluateAll(nodes=>nodes.map(e=>e.getAttribute('aria-label')));
    expect(chartLabels).toHaveLength(4);
    await expect(report.locator('[data-aggp-summary-table="trend"] tbody tr')).toHaveCount(12);
    const printedText=await report.evaluate(e=>e.innerText);
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    await expect(report).toHaveCount(0);
    const [dl]=await Promise.all([page.waitForEvent('download'),ppt.click()]);
    expect(dl.suggestedFilename()).toMatch(/^secondplanning-aggregate-report-\d{4}-\d{2}-\d{2}\.pptx$/);
    const deck=await readPptx(fs.readFileSync(await dl.path()));
    expect(Math.abs(deck.width-10692000)).toBeLessThan(400);expect(Math.abs(deck.height-7560000)).toBeLessThan(400);
    const text=deck.text.join(' ').replace(/\s+/g,' ');
    expect(text).toContain('선택 내담자 1명');expect(text).toContain('고객사 A');
    expect(text).toContain('집단 비교·기간별 추이 요약');
    const titles=['1. 사전·사후 결과','2. 사전·사후 상세','3. 서비스 만족도','4. 심리적 안정감','5. 호소문제의 변화','6. 컨설팅 기대 및 효과','7. 전반적인 만족도 및 개선요인','8. 첫 회기 컨설팅에 대한 기대','9. 기타 의견'];
    const at=[...titles,'집단 비교·기간별 추이 요약'].map(s=>deck.slides.findIndex((x,i)=>i>=3&&x.texts.includes(s)));   // slides 1-3: cover, contents, overview
    expect(at.every(i=>i>=0)).toBe(true);expect([...at].sort((x,y)=>x-y)).toEqual(at);
    // The executed summary tables carry the same cells as the print copy, as editable table cells.
    const cells=deck.slides.slice(at[9]).flatMap(s=>s.texts);
    for(const kind of ['comparison','trend']){expect(printed[kind].length).toBeGreaterThan(0);for(const row of printed[kind])for(const c of row.split('|').filter(Boolean))expect(cells.join(' ').replace(/\s+/g,' '),kind+' '+c).toContain(c)}
    expect(deck.slides.slice(at[9]).reduce((n,s)=>n+s.tables,0)).toBeGreaterThanOrEqual(2);
    const summarySlides=deck.slides.slice(at[9]);
    expect(summarySlides.reduce((n,s)=>n+s.pictures,0)).toBe(0);expect(summarySlides.reduce((n,s)=>n+s.charts,0)).toBe(chartLabels.length*2);   // native charts: sizes pair (pre/post bars + change rate)
    expect(summarySlides.every(s=>s.boxes.every(b=>b.x>=0&&b.y>=0&&b.x+b.w<=deck.width+400&&b.y+b.h<=deck.height+400))).toBe(true);
    for(const label of chartLabels)expect(summarySlides.map(s=>s.xml).join('')).toContain(label);
    expect(text).toContain('1차 운영 (2026-01-01~2026-01-31)');
    expect(text).toContain('사업기간이 여러 구간에 걸친 내담자 1명');
    for(const word of ['테스트 1','테스트 2','테스트 3','01012341234','NaN','undefined'])expect(deck.everything,word).not.toContain(word);
    expect(printedText).not.toContain('테스트 2');
    // A period edit invalidates the same report for both outputs and requires a fresh ID set.
    await box.getByRole('group',{name:'비교 기간 1',exact:true}).getByLabel('기간 이름').fill('수정한 비교 기간');
    await expect(ppt).toBeDisabled();
    await expect(box.getByRole('button',{name:/PDF 저장/})).toBeDisabled();
    await expect(box.locator('[data-breakdown-chart]')).toHaveCount(0);
    // Approved 6-D1-4 policy: a period name does not change who is analysed, so the looked-up candidates and the selection stay and
    // 분석 결과 조회 analyses again without a question; the target checks still compare the server's set with the kept selection.
    await expect(box.locator('[data-analysis-refresh-needed]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-keep-prompt]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-pending]')).toBeVisible();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await expect(box.locator('[data-analysis-applied]')).toContainText('수정한 비교 기간');
    await expect(ppt).toBeEnabled();
  });

  test('UX: checkbox filters, condition summary and reset, explicit modes, name search, page select and clear, exact population wording',async({page})=>{
    const {h,a,project}=crowdFixture();await open(page,h);await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]'), people=box.locator('[data-analysis-person]');
    await expect(box.locator('select[multiple]')).toHaveCount(0);
    // No second condition summary below the inputs; the selected names sit inside each dropdown box.
    await expect(box.locator('[data-analysis-summary]')).toHaveCount(0);
    await expect(box.locator('.admin-analysis-chip')).toHaveCount(0);
    await openAdvanced(box);
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/})).not.toBeChecked();
    await checkFilter(box,'companyIds',a);await checkFilter(box,'industries','금융');
    await expect(filterPicker(box,'companyIds').locator('.admin-analysis-picker-box')).toContainText('고객사 A (비활성)');
    await expect(filterPicker(box,'industries').locator('.admin-analysis-picker-box')).toContainText('금융');
    await expect(box.locator('[data-analysis-summary]')).toHaveCount(0);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 129명');
    await expect(box.locator('[data-analysis-target-count]')).toHaveCount(0);
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box).toContainText('후보 129명 · 선택 0명');
    // Page select/clear act on the visible page only; the mode switches to direct selection.
    await box.getByRole('button',{name:'현재 페이지 전체 선택'}).click();
    await expect(box).toContainText('선택 25명');await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/})).toBeChecked();
    await box.getByRole('button',{name:'다음 후보'}).click();
    await box.getByRole('button',{name:'현재 페이지 전체 선택'}).click();await expect(box).toContainText('선택 50명');
    await box.getByRole('button',{name:'현재 페이지 선택 해제'}).click();await expect(box).toContainText('선택 25명');
    // Search narrows the list only; selection stays and is not part of the server filters.
    await box.locator('[data-analysis-search]').fill('테스트 12');await box.locator('[data-analysis-search]').press('Enter');
    await expect(box.locator('[data-analysis-search-count]')).toContainText('검색 결과 11명');
    await expect(people).toHaveCount(11);await expect(box).toContainText('선택 25명');
    // Page select applies to the searched rows only: 10 are already selected, so one more is added.
    await box.getByRole('button',{name:'현재 페이지 전체 선택'}).click();await expect(box).toContainText('선택 26명');
    await box.locator('[data-analysis-search]').fill('');await box.locator('[data-analysis-search]').press('Enter');
    await expect(people).toHaveCount(25);
    // Analysis: target, pair, satisfaction and the r8 population are separate figures with explanatory text.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    const count=box.locator('[data-analysis-count]');
    await expect(count).toContainText('분석 대상');await expect(count).toContainText('8번 유효 사전진단');
    await expect(box).toContainText('분석 대상 수와 다를 수 있습니다');
    await page.evaluate(()=>{window.print=()=>{}});
    await box.getByRole('button',{name:'통합보고서 9종 인쇄'}).click();
    for(const k of ['전체 분석 대상 인원','사전진단 제출 인원','유효 사전진단 응답 인원'])await expect(page.locator(`#admin-aggregate-print [data-aggp-meta="${k}"]`)).toHaveText(/^\d+명$/);
    await expect(page.locator('#admin-aggregate-print [data-aggp-meta="분석 조건"]')).toContainText('선택 내담자');
    // Reset clears filters, mode, selection and search, then reloads the unfiltered candidates.
    await box.getByRole('button',{name:'조건 초기화'}).click();
    await expect(box.locator('.admin-analysis-chip')).toHaveCount(0);
    await loadCandidates(box,'후보 130명');
    await expect(people).toHaveCount(0);
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/})).not.toBeChecked();
    await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
    await filterPicker(box,'companyIds').locator('[data-analysis-action=filter]').click();
    await expect(box.getByRole('checkbox',{name:'고객사 A (비활성)',exact:true})).not.toBeChecked();
    await expect(box.locator('.admin-analysis-chip')).toHaveCount(0);
  });

  test('a failed analysis or candidate lookup shows the error and offers no figures or printing',async({page})=>{
    const {h}=analysisFixture();await open(page,h,{aggregateStatus:503});await login(page);
    
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.getByRole('status')).not.toHaveText('조회 중입니다.');
    await expect(box.getByRole('status')).not.toHaveText('');
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-target-count]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-failed]')).toBeVisible();
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    // Both retry buttons run the analysis again; it still fails closed and never shows figures.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).not.toHaveText('');
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
    await box.getByRole('button',{name:'다시 조회'}).click();
    await expect(box.locator('[data-analysis-failed]')).toBeVisible();await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    // A candidate lookup that fails (direct selection) is reported the same way.
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.getByRole('status')).not.toHaveText('');
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'통합보고서 9종 인쇄'})).toBeDisabled();
  });

  test('customer switching discards an in-flight analysis and scopes the next workspace',async({page})=>{
    const {h,a,b}=analysisFixture();let release=()=>{};
    for(const company of h.state.tables.client_companies)Object.assign(company,{status:'active',start_date:'2026-01-01',end_date:'2026-12-31',pm_name:'담당자',pm_email:'test@example.invalid',pm_phone:'01000000000',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'});
    await open(page,h,{beforeAggregate:(_request,u)=>{
      if(u.searchParams.get('companyId')===a&&!u.searchParams.has('view'))return new Promise(resolve=>{release=resolve});
    }});await login(page);
    await page.locator('a[href="#admin-companies"]').click();
    const openCompany=async id=>{
      await page.locator(`[data-company-id="${id}"]`).getByRole('button',{name:'운영 현황 보기'}).click();
      await page.locator('[data-company-dashboard-tab="aggregate"]').click();
      
    };
    const oldRequest=page.waitForRequest(r=>r.method()==='POST'&&r.url().includes(`companyId=${a}`));
    await openCompany(a);await oldRequest;
    await page.locator('[data-company-dashboard-back]').click();
    await openCompany(b);release();
    const box=page.locator('.admin-company-view [data-analysis-workspace]');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(1);
    await expect(box.locator('[data-analysis-person]').first()).toHaveAttribute('aria-label',/^테스트 3 선택 \(/);
    await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).uncheck();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
  });

  test('admin opens the report, sees the server figures, switches company; other sections stay',async({page})=>{
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    const h=seed(DATASETS.varied),calls=await open(page,h);await login(page);
    await expect(page.locator('#admin-progress [data-kpi="total"] b')).toHaveText('14');
    
    const api=(await get(h,ids.admin)).data.analyses.r1;
    await expect(sec(page).locator('[data-agg-kpi="n"] b')).toHaveText('9명');
    await expect(sec(page).locator('[data-agg-kpi="pre-total"] b')).toHaveText(String(api.total.pre));
    await expect(sec(page).locator('[data-agg-base]')).toContainText('[Base: 조직 전체 사전·사후 참여자(n=9), 단위: 명]');
    const cells=row=>sec(page).locator(`[data-agg-areas] tr[data-row="${row}"] td`);
    await expect(cells('pre')).toHaveText([...api.areas.map(a=>String(a.pre)),String(api.total.pre)]);
    await expect(cells('rank')).toHaveText([...api.areas.map(a=>`${a.rank}위`),'-']);
    await expect(sec(page).locator('svg[role="img"] rect')).toHaveCount(10);
    await expect(sec(page).locator('[data-analysis-tab]')).toHaveCount(9);
    await expect(sec(page).locator('[data-analysis-tab]:disabled')).toHaveCount(0);await expect(sec(page).locator('[data-analysis-tab="r7"]')).toBeEnabled();
    await expect(sec(page).locator('[data-agg-excluded]')).toContainText('1명');
    await checkFilter(sec(page).locator('[data-analysis-workspace]'),'companyIds',companyIds.get('가 기업'));
    await sec(page).getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(sec(page).locator('[data-agg-base]')).toContainText('[Base: 조건 적용 통합 결과 사전·사후 참여자(n=5)');
    await expect(sec(page).locator('[data-analysis-applied]')).toContainText('고객사 가 기업');
    const text=await sec(page).innerText();
    for(const hidden of ['개인-','응답원문','자유의견원문'])expect(text).not.toContain(hidden);
    await page.locator('a[href="#admin-assessment-url"]').click();await page.locator('a[href="#admin-directory"]').click();await expect(page.locator('#admin-directory [data-dir-kpi="participants"] b')).toHaveText('14');
    expect(errors).toEqual([]);
    test.skip(ACCOUNT_URL_UI_HIDDEN,ACCOUNT_URL_UI_REASON);await expect(page.getByRole('button',{name:'주소 저장'})).toBeVisible();
  });

  test('empty or refused requests explain missing figures and closed intake shows submitted figures',async({page})=>{
    await open(page,seed([],{extras:false}));await login(page);
    
    await expect(sec(page).locator('[data-agg-empty]')).toHaveText('사전·사후를 모두 완료한 참여자가 아직 없습니다.');
    await expect(sec(page).locator('[data-agg-kpis], [data-agg-areas]')).toHaveCount(0);
    await expect(sec(page)).not.toContainText('NaN');await expect(sec(page)).not.toContainText('0%');
    await page.evaluate(()=>logout());await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();
    await open(page,seed(DATASETS.varied,{postEnabled:false}));await login(page);
    
    await expect(sec(page).locator('[data-agg-kpi="n"] b')).toHaveText('9명');
    await page.evaluate(()=>logout());await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();
    await open(page,seed(DATASETS.varied),{aggregateStatus:503});await login(page);
    
    await expect(sec(page).getByRole('status')).toHaveText('통합 분석을 불러오지 못했습니다. 잠시 후 다시 불러와 주세요.');
    await expect(sec(page).locator('[data-agg-kpis]')).toHaveCount(0);
  });

  // ---- 6-D1-4: one 통합 분석보고서 screen -------------------------------------------------------------------------------
  const rawLogin=async(page,id='admin01')=>{await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click()};
  const aggregateRequests=()=>{const list=[];return {list,hook:(request,url)=>{list.push({method:request.method(),companyId:url.searchParams.get('companyId'),candidates:url.searchParams.has('view'),body:request.method()==='POST'?request.postDataJSON():null})}}};

  test('6-D1-4 entering the menu analyses the whole scope once: one screen, no candidate list, no repeated requests, same figures as the organization aggregate',async({page})=>{
    const h=seed(DATASETS.varied),rec=aggregateRequests();
    await open(page,h,{beforeAggregate:rec.hook});await rawLogin(page);
    await expect(page.locator('#admin-dashboard')).toBeVisible();
    expect(rec.list).toEqual([]);
    await page.locator('a[href="#admin-aggregate"]').click();
    await expect(sec(page).locator('[data-agg-kpi="n"] b')).toHaveText('9명');
    // Whole scope = the existing condition API without filters; the candidate list is not read.
    expect(rec.list).toEqual([{method:'POST',companyId:null,candidates:false,body:{}}]);
    await expect(sec(page).getByRole('heading',{name:'통합 분석보고서',level:2})).toBeVisible();
    for(const gone of ['통합 분석보고서 열기','조건별 통합 분석','기존 통계로 돌아가기','통합 분석 다시 불러오기'])await expect(sec(page).getByRole('button',{name:gone})).toHaveCount(0);
    await expect(sec(page).locator('[data-analysis-count]')).toContainText('분석 대상 14명');
    await expect(sec(page).locator('[data-analysis-applied]')).toContainText('조건 없음 (조직 전체)');
    await expect(sec(page).getByRole('button',{name:/통합보고서 9종 인쇄/})).toBeEnabled();await expect(sec(page).getByRole('button',{name:/PPT 다운로드/})).toBeEnabled();
    // Same population and figures as the organization aggregate read the old way (GET).
    const old=(await get(h,ids.admin)).data, post=(await h.call(h.aggregate.handleAdminAggregate,ids.admin,{},'POST')).data;
    for(const key of ['analyses','population','prePopulation','post','scope'])expect(post[key],key).toEqual(old[key]);
    const r1=old.analyses.r1;
    await expect(sec(page).locator('[data-agg-kpi="pre-total"] b')).toHaveText(String(r1.total.pre));
    await expect(sec(page).locator('[data-agg-kpi="rate"] b')).toContainText(`${r1.total.rate}%`);
    // Tabs, folding the extra settings and the choice lists repaint only: no further analysis request.
    for(const k of ['r3','r8','r1'])await sec(page).locator(`[data-analysis-tab="${k}"]`).click();
    await sec(page).getByRole('button',{name:/상세 통계 분석/}).click();await sec(page).getByRole('button',{name:/상세 통계 분석/}).click();
    expect(rec.list.length).toBe(1);
    // A choice list reads the customer/project names once (no filters); opening it again does not.
    const picker=sec(page).locator('[data-analysis-group="companyIds"]');
    await picker.locator('[data-analysis-action="filter"]').click();
    await expect(picker.locator('[data-analysis-field="companyIds"]').first()).toBeVisible();
    await picker.getByRole('searchbox').press('Escape');
    expect(rec.list.slice(1)).toEqual([{method:'POST',companyId:null,candidates:true,body:{}}]);
    await sec(page).locator('[data-analysis-group="projectIds"] [data-analysis-action="filter"]').click();
    await expect(sec(page).locator('[data-analysis-group="projectIds"] [data-analysis-no-options]')).toBeAttached();
    expect(rec.list.length).toBe(2);
    // The old standalone company dropdown is gone; the customer is a condition now.
    await expect(sec(page).locator('#agg-company, [data-aggregate-company]')).toHaveCount(0);
  });

  test('6-D1-4 a condition change calls nothing by itself; 분석 결과 조회 and 조건 초기화 do, and reset restores the whole-scope figures',async({page})=>{
    const {h,a}=analysisFixture(),rec=aggregateRequests();
    await open(page,h,{beforeAggregate:rec.hook});await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    const first=await box.locator('[data-agg-kpi="n"] b').innerText();
    await checkFilter(box,'companyIds',a);
    await box.getByLabel('시작일 (한국시간)').fill('2026-01-01');await box.getByLabel('종료일 (한국시간)').fill('2026-01-31');
    await box.locator('[data-analysis-field="basis"]').selectOption('post');
    // The first request is the whole scope, the second only reads the choice list; nothing analysed after the changes.
    expect(rec.list.map(r=>[r.candidates,r.body])).toEqual([[false,{}],[true,{}]]);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(box.locator('[data-analysis-pending]')).toBeVisible();
    await expect(box.getByRole('button',{name:/통합보고서 9종 인쇄/})).toBeDisabled();await expect(box.getByRole('button',{name:/PPT 다운로드/})).toBeDisabled();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상');
    const period={startDate:'2026-01-01',endDate:'2026-01-31',basis:'post'};
    expect(rec.list.slice(2).map(r=>[r.candidates,r.body])).toEqual([[true,{companyIds:[a],period}],[false,{companyIds:[a],period}]]);
    await expect(box.locator('[data-analysis-applied]')).toContainText('고객사 고객사 A (비활성)');
    // 조건 초기화: conditions emptied, only the whole-scope request, figures equal the first entry's.
    rec.list.length=0;
    await box.getByRole('button',{name:'조건 초기화'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    expect(rec.list.map(r=>[r.candidates,r.body])).toEqual([[false,{}]]);
    await expect(box.locator('.admin-analysis-chip')).toHaveCount(0);
    await expect(box.getByLabel('시작일 (한국시간)')).toHaveValue('');await expect(box.getByLabel('종료일 (한국시간)')).toHaveValue('');
    await expect(box.locator('[data-agg-kpi="n"] b')).toHaveText(first);
    await expect(box.locator('[data-analysis-applied]')).toContainText('조건 없음 (조직 전체)');
  });

  test('6-D1-4 advanced settings stay folded but keep their values, show what is applied and reach the analysis request',async({page})=>{
    const {h}=analysisFixture(),rec=aggregateRequests();await open(page,h,{beforeAggregate:rec.hook});await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    await expect(box.locator('#analysis-advanced')).toBeHidden();
    await expect(box.getByRole('button',{name:/^상세 통계 분석/})).toHaveAttribute('aria-expanded','false');
    // The comparison period is added before the direct selection: adding or removing a period clears a direct selection
    // (see the separate test below), so the selection has to be made last.
    await openAdvanced(box);
    await chooseAxis(box,'company');
    await addComparisonPeriod(box,'2026-01-01','2026-01-31');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();
    await box.getByRole('button',{name:/상세 통계 분석/}).click();
    await expect(box.locator('#analysis-advanced')).toBeHidden();
    const toggle=box.getByRole('button',{name:/상세 통계 분석/});
    await expect(toggle).toContainText('내담자 직접 선택 1명');await expect(toggle).toContainText('그룹별 비교: 고객사');await expect(toggle).toContainText('비교 기간 1개');
    // Folding only hides the panel: every chosen value is still there.
    await expect(box.locator('[data-analysis-field="comparisonAxis"]')).toHaveValue('company');
    await expect(box.locator('.admin-trend-period')).toHaveCount(1);
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/,includeHidden:true})).toBeChecked();
    await expect(box.getByRole('checkbox',{name:/^테스트 1 선택/,includeHidden:true})).toBeChecked();
    // 분석 결과 조회 with the panel still folded: the request carries all three settings, and the applied summary and result agree.
    const candidate=h.state.tables.participants.find(p=>p.display_name==='테스트 1').id;
    rec.list.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await expect(box.locator('#analysis-advanced')).toBeHidden();
    const sent=rec.list.at(-1);
    expect(sent.candidates).toBe(false);
    expect(sent.body).toEqual({trendBasis:'pre',trendPeriods:[{startDate:'2026-01-01',endDate:'2026-01-31'}],trendGranularity:'custom',comparisonAxis:'company',participantIds:[candidate]});
    expect(rec.list.filter(r=>!r.candidates).length).toBe(1);
    await expect(box.locator('[data-analysis-applied]')).toContainText('선택 내담자 1명');
    await expect(box.locator('[data-analysis-applied]')).toContainText('2026-01-01');
    await expect(toggle).toContainText('내담자 직접 선택 1명');await expect(toggle).toContainText('그룹별 비교: 고객사');await expect(toggle).toContainText('비교 기간 1개');
  });

  // 6-D1-4 follow-up (approved policy): a period change keeps a direct selection aside. 분석 결과 조회 looks the candidates up for the new
  // period and asks once whether to keep (only the people who still match), clear or cancel. Nothing is analysed before the answer.
  // Fixture: 테스트 1 submitted 2026-01-01, 테스트 2 on 01-02, 테스트 3 on 01-03 (KST), so 2026-01-01~2026-01-01 matches only 테스트 1.
  const keepFixture=async(page,{hold}={})=>{
    const {h}=analysisFixture(),rec=aggregateRequests();
    await open(page,h,{beforeAggregate:rec.hook});await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    const id=name=>h.state.tables.participants.find(p=>p.display_name===name).id;
    const lookups=()=>rec.list.filter(r=>r.candidates&&r.body&&Object.keys(r.body).length), analyses=()=>rec.list.filter(r=>!r.candidates&&r.body&&Object.keys(r.body).length);
    const pick=async names=>{
      await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
      await expect(box.locator('[data-analysis-person]')).toHaveCount(3);
      for(const name of names)await box.getByRole('checkbox',{name:new RegExp('^'+name+' 선택')}).check();
    };
    const setPeriod=async(start,end)=>{await box.getByLabel('시작일 (한국시간)').fill(start);await box.getByLabel('종료일 (한국시간)').fill(end)};
    return {h,rec,box,id,lookups,analyses,pick,setPeriod,prompt:box.locator('[data-analysis-keep-prompt]'),toggle:box.getByRole('button',{name:/상세 통계 분석/}),
      print:box.getByRole('button',{name:/통합보고서 9종 인쇄/})};
  };

  test('6-D1-4 period change keeps a partial selection: one question, only matching people stay, the shown excluded count, then analysis',async({page})=>{
    const {rec,box,id,lookups,analyses,pick,setPeriod,prompt,toggle,print}=await keepFixture(page);
    await pick(['테스트 1','테스트 2']);
    await expect(toggle).toContainText('내담자 직접 선택 2명');
    rec.list.length=0;
    await setPeriod('2026-01-01','2026-01-01');
    // The change alone calls nothing, hides the old result and keeps the selection (and the folded summary says so).
    expect(rec.list).toEqual([]);
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');await expect(print).toBeDisabled();await expect(prompt).toHaveCount(0);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText('2명 중 1명이 새 조건에 해당합니다');await expect(prompt).toContainText('1명은 새 조건에 해당하지 않아 제외됩니다');
    // Before the answer: only the candidate lookup for the new period happened, nothing was analysed and nothing is printable.
    const period={startDate:'2026-01-01',endDate:'2026-01-01',basis:'pre'};
    expect(lookups().map(r=>r.body)).toEqual([{period}]);expect(analyses()).toEqual([]);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    await prompt.getByRole('button',{name:'선택 유지 (1명)'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    expect(analyses().map(r=>r.body)).toEqual([{period,participantIds:[id('테스트 1')]}]);
    expect(lookups().length).toBe(1);
    await expect(prompt).toHaveCount(0);await expect(print).toBeEnabled();
    await expect(box.locator('[data-analysis-applied]')).toContainText('선택 내담자 1명');
    await expect(toggle).toContainText('내담자 직접 선택 1명');
    // The answer was given once: the next 분석 결과 조회 without a new period change asks nothing.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');await expect(prompt).toHaveCount(0);
  });

  test('6-D1-4 period change with everyone still matching keeps all of them and does not mention excluded people',async({page})=>{
    const {box,id,analyses,pick,setPeriod,prompt}=await keepFixture(page);
    await pick(['테스트 1']);
    await setPeriod('2026-01-01','2026-01-02');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('1명 중 1명이 새 조건에 해당합니다');await expect(prompt).not.toContainText('제외됩니다');
    await prompt.getByRole('button',{name:'선택 유지 (1명)'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    expect(analyses().at(-1).body.participantIds).toEqual([id('테스트 1')]);
  });

  test('6-D1-4 period change with nobody matching: keeping stays in direct mode, never switches to the whole scope and analyses nothing',async({page})=>{
    const {box,lookups,analyses,pick,setPeriod,prompt,toggle,print}=await keepFixture(page);
    await pick(['테스트 3']);
    await setPeriod('2026-01-01','2026-01-02');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('1명 중 0명이 새 조건에 해당합니다');await expect(prompt).toContainText('1명은 새 조건에 해당하지 않아 제외됩니다');
    await prompt.getByRole('button',{name:'선택 유지 (0명)'}).click();
    await expect(prompt).toHaveCount(0);
    await expect(box.getByRole('status')).toContainText('새 조건에 해당하는 선택 내담자가 없습니다');
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/,includeHidden:true})).toBeChecked();
    await expect(toggle).toContainText('내담자 직접 선택 0명');
    await expect(box.locator('[data-analysis-person]')).toHaveCount(2);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    expect(analyses()).toEqual([]);expect(lookups().length).toBe(1);
  });

  test('6-D1-4 period change then 선택 초기화: selection emptied, direct mode and the new candidates stay, a new choice analyses normally',async({page})=>{
    const {box,id,analyses,pick,setPeriod,prompt,toggle}=await keepFixture(page);
    await pick(['테스트 1','테스트 2']);
    await setPeriod('2026-01-01','2026-01-02');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await prompt.getByRole('button',{name:'선택 초기화'}).click();
    await expect(prompt).toHaveCount(0);
    await expect(toggle).toContainText('내담자 직접 선택 0명');
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/,includeHidden:true})).toBeChecked();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(2);
    await expect(box.locator('[data-analysis-person]:checked')).toHaveCount(0);
    expect(analyses()).toEqual([]);
    await box.getByRole('checkbox',{name:/^테스트 2 선택/}).check();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');await expect(prompt).toHaveCount(0);
    expect(analyses().map(r=>r.body.participantIds)).toEqual([[id('테스트 2')]]);
  });

  test('6-D1-4 period change then 취소: nothing is analysed, the earlier selection is kept, and asking again works; a condition change closes the question',async({page})=>{
    const {box,id,analyses,pick,setPeriod,prompt,toggle,print}=await keepFixture(page);
    await pick(['테스트 1','테스트 2']);
    await setPeriod('2026-01-01','2026-01-01');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await prompt.getByRole('button',{name:'취소'}).click();
    await expect(prompt).toHaveCount(0);
    await expect(box.getByRole('status')).toContainText('기존 선택 2명은 그대로 유지됩니다');
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');
    await expect(box.getByRole('checkbox',{name:/특정 내담자만 분석하기/,includeHidden:true})).toBeChecked();
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    expect(analyses()).toEqual([]);
    // Asking again re-reads the candidates and asks again with the same numbers.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('2명 중 1명이 새 조건에 해당합니다');
    // A further condition change while the question is open closes it without an answer; the selection is still kept aside.
    await box.getByLabel('종료일 (한국시간)').fill('2026-01-02');
    await expect(prompt).toHaveCount(0);await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');expect(analyses()).toEqual([]);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('2명 중 2명이 새 조건에 해당합니다');
    await prompt.getByRole('button',{name:'선택 유지 (2명)'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 2명');
    expect([...analyses().at(-1).body.participantIds].sort()).toEqual([id('테스트 1'),id('테스트 2')].sort());
    expect(analyses().length).toBe(1);
  });

  test('6-D1-4 no question without a selection, in whole-filter mode, or for a period name; the name edit keeps the candidates and the selection',async({page})=>{
    const {rec,box,lookups,analyses,pick,setPeriod,prompt,toggle}=await keepFixture(page);
    // Direct mode with nobody selected: the period change asks nothing (the usual lookup and the request to choose people).
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(3);
    await setPeriod('2026-01-01','2026-01-02');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).toContainText('직접 선택할 내담자를 확인한 뒤 분석 결과 조회를 눌러 주세요');await expect(prompt).toHaveCount(0);
    await expect(box.locator('[data-analysis-person]')).toHaveCount(2);
    // Whole-filter mode with an earlier selection: the selection is dropped as before and the whole filter result is analysed.
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();
    await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).uncheck();
    await box.getByLabel('종료일 (한국시간)').fill('2026-01-01');
    rec.list.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');await expect(prompt).toHaveCount(0);
    expect(analyses().map(r=>'participantIds' in r.body)).toEqual([false]);
    // A period name is not a period change: the selection and the candidates stay, and 분석 결과 조회 analyses straight away.
    await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();
    await usePeriod(box);await box.getByRole('button',{name:'비교 기간 추가'}).click();
    const period=box.locator('.admin-trend-period').last();
    await period.getByLabel('시작일',{exact:true}).fill('2026-01-01');await period.getByLabel('종료일',{exact:true}).fill('2026-01-01');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toBeVisible();await prompt.getByRole('button',{name:'선택 유지 (1명)'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    rec.list.length=0;
    await period.getByLabel('기간 이름').fill('이름만 바꿈');
    await expect(toggle).toContainText('내담자 직접 선택 1명');await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-person]:checked')).toHaveCount(1);
    expect(rec.list).toEqual([]);
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');await expect(prompt).toHaveCount(0);
    expect(lookups()).toEqual([]);expect(analyses().length).toBe(1);
  });

  test('6-D1-4 adding or removing a comparison period also keeps the selection aside and asks once',async({page})=>{
    const {box,id,analyses,pick,prompt,toggle}=await keepFixture(page);
    await pick(['테스트 1']);
    await usePeriod(box);await box.getByRole('button',{name:'비교 기간 추가'}).click();
    // A blank period is refused before anything is sent; the selection survives the refused lookup.
    await expect(toggle).toContainText('이전 선택 1명 · 재확인 필요');await expect(toggle).toContainText('비교 기간 1개');
    const period=box.locator('.admin-trend-period').last();
    await period.getByLabel('시작일',{exact:true}).fill('2026-01-01');await period.getByLabel('종료일',{exact:true}).fill('2026-01-31');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('1명 중 1명이 새 조건에 해당합니다');
    await prompt.getByRole('button',{name:'선택 유지 (1명)'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    const body=analyses().at(-1).body;
    expect(body).toMatchObject({trendBasis:'pre',trendPeriods:[{startDate:'2026-01-01',endDate:'2026-01-31'}],trendGranularity:'custom',participantIds:[id('테스트 1')]});
    // Removing the period is a period change as well.
    await box.getByRole('button',{name:'비교 기간 1 삭제'}).click();
    await expect(toggle).toContainText('이전 선택 1명 · 재확인 필요');await expect(toggle).not.toContainText('비교 기간');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toBeVisible();await prompt.getByRole('button',{name:'선택 초기화'}).click();
    await expect(toggle).toContainText('내담자 직접 선택 0명');
  });

  test('6-D1-4 a failed candidate lookup keeps the selection and asks nothing; the retry asks once',async({page})=>{
    const {h,box,pick,setPeriod,prompt,toggle,analyses}=await keepFixture(page);
    await pick(['테스트 1','테스트 2']);
    await setPeriod('2026-01-01','2026-01-01');
    h.state.failReadsOf='participants';
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.getByRole('status')).not.toHaveText('');await expect(prompt).toHaveCount(0);
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    expect(analyses()).toEqual([]);
    h.state.failReadsOf=null;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('2명 중 1명이 새 조건에 해당합니다');
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');
  });

  test('6-D1-4 a person who leaves the permitted set after the answer is blocked by the existing target checks and the selection is cleared, not trimmed',async({page})=>{
    const {h,box,id,pick,setPeriod,prompt,toggle,print}=await keepFixture(page);
    await pick(['테스트 1','테스트 2']);
    await setPeriod('2026-01-01','2026-01-02');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('2명 중 2명이 새 조건에 해당합니다');
    // After the lookup 테스트 2 is deleted: the kept set no longer equals the server's target set.
    const t=h.state.tables;t.participants.splice(t.participants.findIndex(p=>p.id===id('테스트 2')),1);
    await prompt.getByRole('button',{name:'선택 유지 (2명)'}).click();
    await expect(box.getByRole('status')).toContainText(/직접 선택을 비웠습니다|서버의 분석 대상/);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(print).toBeDisabled();
    await expect(toggle).toContainText('내담자 직접 선택 0명');
  });

  test('6-D1-4 a candidate lookup that answers after a condition change or a menu change opens no question and analyses nothing',async({page})=>{
    const {h}=analysisFixture(),rec=aggregateRequests();let gate=null;
    await open(page,h,{beforeAggregate:async(request,url)=>{rec.hook(request,url);if(gate&&request.method()==='POST'&&url.searchParams.has('view')&&request.postDataJSON()?.period)await gate.promise}});
    await login(page);
    const box=sec(page).locator('[data-analysis-workspace]'),prompt=box.locator('[data-analysis-keep-prompt]'),toggle=box.getByRole('button',{name:/상세 통계 분석/});
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    await openAdvanced(box);await box.getByRole('checkbox',{name:/특정 내담자만 분석하기/}).check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(3);
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();
    const hold=()=>{let release;const promise=new Promise(r=>{release=r});return {promise,release}};
    // Condition change while the lookup is running.
    await box.getByLabel('시작일 (한국시간)').fill('2026-01-01');await box.getByLabel('종료일 (한국시간)').fill('2026-01-02');
    gate=hold();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-loading]')).toHaveText('후보를 조회하고 있습니다.');
    await box.getByLabel('종료일 (한국시간)').fill('2026-01-03');
    gate.release();gate=null;
    await page.waitForTimeout(500);
    await expect(prompt).toHaveCount(0);await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(toggle).toContainText('이전 선택 1명 · 재확인 필요');
    // Menu change while the lookup is running: coming back starts from the whole scope again, without the old question or selection.
    gate=hold();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-loading]')).toBeVisible();
    await page.locator('a[href="#admin-companies"]').click();
    gate.release();gate=null;
    await page.waitForTimeout(500);
    await page.locator('a[href="#admin-aggregate"]').click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    await expect(prompt).toHaveCount(0);await expect(toggle).not.toContainText('직접 선택');
    expect(rec.list.filter(r=>!r.candidates&&r.body?.participantIds)).toEqual([]);
  });

  test('6-D1-4 the keep-selection question: Esc cancels like 취소, focus moves in and back out, and the summary says re-check until answered',async({page})=>{
    const {box,analyses,pick,setPeriod,prompt,toggle}=await keepFixture(page);
    await pick(['테스트 1','테스트 2']);
    await setPeriod('2026-01-01','2026-01-01');
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');await expect(toggle).not.toContainText('내담자 직접 선택');
    await expect(box.locator('[data-analysis-refresh-needed]')).toBeVisible();
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toBeVisible();
    await expect(prompt.getByRole('button',{name:/선택 유지/})).toBeFocused();
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');
    await page.keyboard.press('Escape');
    await expect(prompt).toHaveCount(0);
    await expect(box.getByRole('status')).toContainText('기존 선택 2명은 그대로 유지됩니다');
    await expect(box.getByRole('button',{name:'분석 결과 조회'})).toBeFocused();
    await expect(toggle).toContainText('이전 선택 2명 · 재확인 필요');expect(analyses()).toEqual([]);
    // After the answer the real count is shown again.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await prompt.getByRole('button',{name:/선택 유지/}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    await expect(toggle).toContainText('내담자 직접 선택 1명');await expect(toggle).not.toContainText('재확인');
  });

  // 6-D1-5: basic lookup on top, a folded 상세 통계 분석 below; each analysis function is a checkbox whose inputs appear when it is on.
  test('6-D1-5 basic lookup and folded detail: renamed button, basis hint, types and industries moved into the detail, available functions announced',async({page})=>{
    const {h,a}=analysisFixture();await open(page,h);await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    await expect(box.getByRole('button',{name:'분석 결과 조회'})).toBeVisible();await expect(box.getByRole('button',{name:'분석 적용'})).toHaveCount(0);
    await expect(box.getByRole('button',{name:'조건 초기화'})).toBeVisible();
    // Basic area: customer, project, basis and dates only; the other two filters live in the folded detail.
    await expect(filterPicker(box,'companyIds')).toBeVisible();await expect(filterPicker(box,'projectIds')).toBeVisible();
    await expect(filterPicker(box,'projectTypes')).toBeHidden();await expect(filterPicker(box,'industries')).toBeHidden();
    await expect(box.locator('#analysis-advanced')).toBeHidden();
    await expect(box.locator('[data-analysis-advanced-hint]')).toContainText('특정 내담자만 분석');
    await expect(box.locator('[data-analysis-basis-hint]')).toContainText('사전진단을 제출한 날짜');
    await box.locator('[data-analysis-field="basis"]').selectOption('project');
    await expect(box.locator('[data-analysis-basis-hint]')).toContainText('프로젝트 운영기간이 기간과 겹치는');
    // Opened: the two filters, the three function checkboxes (all off, no input of theirs visible).
    await openAdvanced(box);
    await expect(box.locator('[data-analysis-advanced-hint]')).toHaveCount(0);
    await expect(filterPicker(box,'projectTypes')).toBeVisible();await expect(filterPicker(box,'industries')).toBeVisible();
    for(const name of ['특정 내담자만 분석하기','그룹별 통계 비교하기','기간별 통계 비교하기'])await expect(box.getByRole('checkbox',{name})).not.toBeChecked();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(0);await expect(box.locator('[data-analysis-field="comparisonAxis"]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:'비교 기간 추가'})).toHaveCount(0);
  });

  test('6-D1-5 detail filters (type, industry) keep AND across kinds and show in the folded summary and the applied conditions; figures equal the server response',async({page})=>{
    const {h}=analysisFixture(),rec=aggregateRequests();
    await open(page,h,{beforeAggregate:rec.hook});await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    await checkFilter(box,'projectTypes','reemployment');await checkFilter(box,'industries','금융');
    await box.getByRole('button',{name:/상세 통계 분석/}).click();
    await expect(box.locator('#analysis-advanced')).toBeHidden();
    const toggle=box.getByRole('button',{name:/상세 통계 분석/});
    await expect(toggle).toContainText('프로젝트 유형 1개');await expect(toggle).toContainText('업종 1개');
    rec.list.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-applied]')).toContainText('유형');await expect(box.locator('[data-analysis-applied]')).toContainText('업종 금융');
    const body={projectTypes:['reemployment'],industries:['금융']};
    expect(rec.list.map(r=>[r.candidates,r.body])).toEqual([[true,body],[false,body]]);
    const server=await h.call(h.aggregate.handleAdminAggregate,ids.admin,body,'POST','https://fixture.invalid/');
    expect(server.status).toBe(200);
    await expect(box.locator('[data-analysis-count]')).toContainText(`분석 대상 ${server.data.targetCount}명`);
    await expect(box.locator('[data-agg-kpi="n"] b')).toHaveText(`${server.data.population.n}명`);
  });

  test('6-D1-5 unchecking a function removes its application: group axis, comparison periods and direct selection',async({page})=>{
    const {h}=analysisFixture(),rec=aggregateRequests();
    await open(page,h,{beforeAggregate:rec.hook});await login(page);
    const box=sec(page).locator('[data-analysis-workspace]'),toggle=box.getByRole('button',{name:/상세 통계 분석/}),prompt=box.locator('[data-analysis-keep-prompt]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    // Group comparison: on with an axis shows in the summary; off clears the axis and the next request carries none.
    await chooseAxis(box,'company');
    await expect(toggle).toContainText('그룹별 비교: 고객사');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-summary-table="comparison"]')).toBeVisible();await expect(box).toContainText('비교 기준 · 고객사');
    await box.locator('[data-analysis-toggle="group"]').uncheck();
    await expect(toggle).not.toContainText('그룹별 비교');await expect(box.locator('[data-analysis-field="comparisonAxis"]')).toHaveCount(0);
    // The earlier comparison result disappears with the change and is not shown again by the next query.
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(box.locator('[data-analysis-summary-table="comparison"]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-pending]')).toBeVisible();
    rec.list.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    expect(rec.list.map(r=>r.body)).toEqual([{}]);
    await expect(box.locator('[data-analysis-summary-table="comparison"]')).toHaveCount(0);await expect(box).not.toContainText('비교 기준 · ');
    // Switching it on without choosing an axis applies nothing.
    await box.locator('[data-analysis-toggle="group"]').check();await expect(toggle).not.toContainText('그룹별 비교');
    // Period comparison: periods relate to the basic dates (notice, dates hidden); off drops all periods and brings the dates back.
    await addComparisonPeriod(box,'2026-01-01','2026-01-31');
    await expect(toggle).toContainText('비교 기간 1개');await expect(box.locator('[data-analysis-period-note]')).toBeVisible();
    await expect(box.getByLabel('시작일 (한국시간)')).toHaveCount(0);
    // A direct selection is kept aside by this period change and asked about once, as for any period change.
    await box.locator('[data-analysis-toggle="period"]').uncheck();
    await expect(toggle).not.toContainText('비교 기간');await expect(box.getByLabel('시작일 (한국시간)')).toBeVisible();await expect(box.locator('[data-analysis-period-note]')).toHaveCount(0);
    await box.locator('[data-analysis-toggle="selected"]').check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(3);
    await box.getByRole('checkbox',{name:/^테스트 1 선택/}).check();
    await usePeriod(box);await box.getByRole('button',{name:'비교 기간 추가'}).click();
    const period=box.locator('.admin-trend-period').last();
    await period.getByLabel('시작일',{exact:true}).fill('2026-01-01');await period.getByLabel('종료일',{exact:true}).fill('2026-01-31');
    await box.locator('[data-analysis-toggle="period"]').uncheck();
    await expect(toggle).toContainText('이전 선택 1명 · 재확인 필요');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(prompt).toContainText('1명 중 1명이 새 조건에 해당합니다');
    await prompt.getByRole('button',{name:'선택 유지 (1명)'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 1명');
    // Direct selection: off clears the selection (the looked-up candidates stay), and the whole filter result is analysed again.
    await box.locator('[data-analysis-toggle="selected"]').uncheck();
    await expect(toggle).not.toContainText('직접 선택');await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    rec.list.length=0;
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    expect(rec.list.filter(r=>!r.candidates).map(r=>'participantIds' in r.body)).toEqual([false]);
    await box.locator('[data-analysis-toggle="selected"]').check();
    await expect(box.locator('[data-analysis-person]')).toHaveCount(3);await expect(box.locator('[data-analysis-person]:checked')).toHaveCount(0);
  });

  test('6-D1-5 result states are told apart: condition changed, loading, no match, error; output only with a valid result',async({page})=>{
    const {h}=analysisFixture();await open(page,h);await login(page);
    const box=sec(page).locator('[data-analysis-workspace]'),print=box.getByRole('button',{name:/통합보고서 9종 인쇄/}),ppt=box.getByRole('button',{name:/PPT 다운로드/});
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');await expect(print).toBeEnabled();await expect(ppt).toBeEnabled();
    await expect(box.locator('[data-analysis-empty]')).toHaveCount(0);
    // Condition changed: the old result is hidden with its own hint, nothing is printable.
    await box.getByLabel('시작일 (한국시간)').fill('2030-01-01');await box.getByLabel('종료일 (한국시간)').fill('2030-01-31');
    await expect(box.locator('[data-analysis-pending]')).toBeVisible();await expect(box.locator('[data-analysis-count]')).toHaveCount(0);
    await expect(print).toBeDisabled();await expect(ppt).toBeDisabled();
    // A period without anyone: a real (empty) result, shown as such and not as an error or a pending state.
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 0명');
    await expect(box.locator('[data-analysis-empty]')).toContainText('조건에 해당하는 내담자가 없어');
    await expect(box.locator('[data-analysis-pending]')).toHaveCount(0);await expect(box.locator('[data-analysis-failed]')).toHaveCount(0);
    // Back to a matching condition: the empty notice is gone.
    await box.getByLabel('시작일 (한국시간)').fill('2026-01-01');await box.getByLabel('종료일 (한국시간)').fill('2026-01-31');
    await box.getByRole('button',{name:'분석 결과 조회'}).click();
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');await expect(box.locator('[data-analysis-empty]')).toHaveCount(0);
  });

  test('6-D1-4 the single screen keeps one column without sideways page scrolling on narrow widths',async({page})=>{
    const {h}=analysisFixture();await open(page,h);await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 3명');
    for(const width of [390,768,1280]){
      await page.setViewportSize({width,height:900});
      for(const k of ['r1','r2','r8'])await box.locator(`[data-analysis-tab="${k}"]`).click();
      await box.locator('[data-analysis-tab="r1"]').click();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth),'page width '+width).toBeLessThanOrEqual(width);
    }
  });

  test('6-D1-4 loading, failure with retry, and a response that arrives after a condition change or a menu change is never shown',async({page})=>{
    const h=seed(DATASETS.varied),rec=aggregateRequests();let gate=null,release=()=>{},status=null;
    await open(page,h,{beforeAggregate:async(request,url)=>{rec.hook(request,url);if(gate)await gate;}});
    gate=new Promise(r=>{release=r});
    await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-loading]')).toHaveText('통합 분석을 집계하고 있습니다.');
    await expect(box.getByRole('status')).toHaveText('조회 중입니다.');
    await expect(box.getByRole('button',{name:'분석 결과 조회'})).toBeDisabled();
    await expect(box.getByRole('button',{name:/통합보고서 9종 인쇄/})).toBeDisabled();
    // Late response after a condition change: nothing is shown, the screen asks for 분석 결과 조회.
    await box.getByLabel('시작일 (한국시간)').fill('2026-01-01');
    gate=null;release();
    await expect(box.locator('[data-analysis-pending]')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(box.locator('[data-analysis-count]')).toHaveCount(0);await expect(box.locator('[data-agg-kpis]')).toHaveCount(0);
    // Late response after leaving the menu: nothing is painted on return, the entry analyses again.
    gate=new Promise(r=>{release=r});rec.list.length=0;
    await box.getByRole('button',{name:'조건 초기화'}).click();
    await expect(box.locator('[data-analysis-loading]')).toBeVisible();
    await page.locator('a[href="#admin-directory"]').click();
    gate=null;release();await page.waitForTimeout(300);
    expect(rec.list.length).toBe(1);
    await page.locator('a[href="#admin-aggregate"]').click();
    await expect(sec(page).locator('[data-agg-kpi="n"] b')).toHaveText('9명');
    expect(rec.list.length).toBe(2);
    await expect(sec(page).locator('[data-analysis-count]')).toHaveCount(1);
    void status;
  });

  test('6-D1-4 a failed first analysis shows the error with a retry, no figures and no output',async({page})=>{
    const h=seed(DATASETS.varied),rec=aggregateRequests();let fail=true;
    await open(page,h,{aggregateStatus:null,beforeAggregate:rec.hook});
    await page.route('**/secondcareer-admin-aggregate**',async route=>{if(fail)return route.fulfill({status:503,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:'{"error":"FIXTURE"}'});return route.fallback()});
    await login(page);
    const box=sec(page).locator('[data-analysis-workspace]');
    await expect(box.locator('[data-analysis-failed]')).toBeVisible();
    await expect(box.getByRole('status')).toHaveText('통합 분석을 불러오지 못했습니다. 잠시 후 다시 불러와 주세요.');
    await expect(box.locator('[data-agg-kpis]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:/통합보고서 9종 인쇄/})).toBeDisabled();await expect(box.getByRole('button',{name:/PPT 다운로드/})).toBeDisabled();
    fail=false;
    await box.getByRole('button',{name:'다시 조회'}).click();
    await expect(box.locator('[data-agg-kpi="n"] b')).toHaveText('9명');
    await expect(box.locator('[data-analysis-failed]')).toHaveCount(0);
    await expect(box.getByRole('button',{name:/통합보고서 9종 인쇄/})).toBeEnabled();
  });

  test('6-D1-4 a customer workspace analyses that customer on entry, has no customer condition, and re-analyses after leaving the tab',async({page})=>{
    const {h,a}=analysisFixture(),rec=aggregateRequests();
    for(const company of h.state.tables.client_companies)Object.assign(company,{status:'active',start_date:'2026-01-01',end_date:'2026-12-31',pm_name:'담당자',pm_email:'test@example.invalid',pm_phone:'01000000000',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'});
    await open(page,h,{beforeAggregate:rec.hook});await login(page);
    rec.list.length=0;
    await page.locator('a[href="#admin-companies"]').click();
    await page.locator(`[data-company-id="${a}"]`).getByRole('button',{name:'운영 현황 보기'}).click();
    expect(rec.list).toEqual([]);
    await page.locator('[data-company-dashboard-tab="aggregate"]').click();
    const box=page.locator('.admin-company-view [data-analysis-workspace]');
    await expect(box.locator('[data-analysis-count]')).toContainText('분석 대상 2명');
    expect(rec.list).toEqual([{method:'POST',companyId:a,candidates:false,body:{}}]);
    await expect(box.locator('[data-analysis-group="companyIds"]')).toHaveCount(0);
    await expect(box.locator('[data-analysis-applied]')).toContainText('고객사 고객사 A 전체 (추가 조건 없음)');
    await expect(box.locator('[data-agg-base]')).toContainText('고객사 A');
    await box.locator('[data-analysis-tab="r3"]').click();
    expect(rec.list.length).toBe(1);
    await page.locator('[data-company-dashboard-tab="progress"]').click();
    await expect(box).toHaveCount(0);
    await page.locator('[data-company-dashboard-tab="aggregate"]').click();
    await expect(page.locator('.admin-company-view [data-analysis-count]')).toContainText('분석 대상 2명');
    expect(rec.list.length).toBe(2);
    await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
  });

  test('counselor screen never requests the aggregate report',async({page})=>{
    // Post feature off: the counselor list would otherwise read post_approvals, which this mock has no table for.
    const calls=await open(page,seed(DATASETS.single,{postEnabled:false}));await login(page,'consult01');
    await expect(page.getByRole('heading',{name:'상담사 페이지'})).toBeVisible();
    expect(calls.some(c=>c.includes('admin-aggregate'))).toBe(false);
  });
});
