// REQ-A-001/002 read-only admin directory against the local protocol mock (server-harness.cjs).
// Function code, browser screen and mock only: no real Postgres, RLS, Auth or deployed function.
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const C2='10000000-0000-4000-8000-000000000005';

const A='30000000-0000-4000-8000-000000000011',B='30000000-0000-4000-8000-000000000012';
function seed({linked=false}={}){
  const h=harness(),t=h.state.tables;t.participants.length=0;
  if(linked)t.client_companies.push({id:A,name:'가 기업',status:'active',organization_id:ids.org},{id:B,name:'나 기업',status:'inactive',organization_id:ids.org});
  t.user_profiles.push({user_id:C2,organization_id:ids.org,role:'counselor',display_name:'김상담'});h.state.users[C2]={id:C2,app_metadata:{}};
  t.server_login_lookup.push({user_id:C2,login_id:'counsel02',internal_email:'c2@example.invalid'});
  const add=(id,company,counselor,login,pre,org=ids.org)=>{
    t.participants.push({id,organization_id:org,counselor_user_id:counselor,auth_user_id:login?'u-'+id:null,display_name:'참여-'+id,phone:'01099998888',company_name:company,company_id:linked?(company==='가 기업'?A:company==='나 기업'?B:null):null});
    if(login)t.server_login_lookup.push({user_id:'u-'+id,login_id:login,internal_email:'secret-'+id+'@example.invalid'});
    if(pre)t.assessments.push({id:'a-'+id,participant_id:id,phase:'pre',status:pre,answers:{reg:{name:'응답원문'}},result:{comment:'결과원문'}});
  };
  add('d1','가 기업',ids.counselor,'part0001','submitted');
  add('d2','가 기업',C2,'part0002','draft');
  add('d3','나 기업',ids.counselor,null,null);
  add('d4','',null,'part0004',null);
  add('d5','나 기업',ids.other,'part0005','submitted');
  add('x1','비밀 기업',ids.other,'other001','submitted','other-org');
  return h;
}
const get=(h,token,url)=>h.call(h.directory.handleAdminDirectory,token,undefined,'GET',url);
const companyId='30000000-0000-4000-8000-000000000001';
const projectId='50000000-0000-4000-8000-000000000001';
const project=(id,company=companyId,status='active',org=ids.org)=>({id,company_id:company,organization_id:org,status,
  name:'합성 프로젝트',project_type:'reemployment',start_date:'2026-11-01',end_date:'2027-01-31'});

test('extended project choices exclude inactive and foreign rows but keep linked names',async()=>{
  const h=seed(),t=h.state.tables,other='30000000-0000-4000-8000-000000000002';
  const inactive='50000000-0000-4000-8000-000000000002';
  t.client_companies.push({id:companyId,name:'활성 고객사',status:'active',organization_id:ids.org},
    {id:other,name:'비활성 고객사',status:'inactive',organization_id:ids.org});
  t.client_projects.push(project(projectId),project(inactive,other,'inactive'),
    project('foreign',companyId,'active','other-org'),project('inactive-parent',other));
  Object.assign(t.participants[0],{company_id:other,project_id:inactive});
  const r=await get(h,ids.admin,'https://fixture.invalid/?includeAssignments=true');
  expect(r.status).toBe(200);
  expect(r.data.assignmentProjects).toEqual([expect.objectContaining({id:projectId,companyId})]);
  expect(r.data.participants.find(p=>p.id==='d1')).toMatchObject({officialCompanyName:'비활성 고객사',projectId:inactive,projectName:'합성 프로젝트'});
});

test('classification endpoint forwards both expected values, rejects invalid shape and preserves conflict mapping',async()=>{
  const h=seed(),calls=[];
  const b={participantId:companyId,kind:'classification',companyId,projectId,expectedCompanyId:null,expectedProjectId:null,requestId:projectId};
  let code=null;
  const sessionRpc=h.db.rpc;// A-05 counselor session checks stay on the harness model
  h.db.rpc=async(name,args)=>{if(name==='secondcareer_counselor_session_v1')return sessionRpc(name,args);calls.push([name,args]);return code?{error:{code}}:{data:{requestId:args.p_request}}};
  const issue=(body,token=ids.admin)=>h.call(h.assignment.handleParticipantAssignment,token,body);
  expect((await issue({...b,companyId:null})).status).toBe(400);
  expect((await issue({...b,expectedProjectId:undefined})).status).toBe(400);
  expect((await issue(b,ids.counselor)).status).toBe(403);
  expect(calls).toHaveLength(0);
  expect((await issue(b)).data).toEqual({requestId:b.requestId});
  expect(calls[0]).toEqual(['secondcareer_classify_participant_v1',{p_actor:ids.admin,p_org:ids.org,
    p_participant:b.participantId,p_request:b.requestId,p_company:companyId,p_project:projectId,p_expected_company:null,p_expected_project:null}]);
  code='22023';expect((await issue(b)).data).toEqual({error:'TARGET_UNAVAILABLE'});
  code='40001';expect((await issue(b)).data).toEqual({error:'CONFLICT'});
  code=null;expect((await issue({...b,companyId:null,projectId:null,expectedCompanyId:companyId,expectedProjectId:projectId})).status).toBe(200);
});

test('extended directory includes anonymous submissions by organization and keeps matching input company out of the directory',async()=>{
  const h=seed(),t=h.state.tables;
  const participant=t.participants.find(p=>p.id==='d3');
  participant.counselor_user_id=null;
  t.assessments.push({id:'a-d3',participant_id:'d3',phase:'pre',status:'submitted',submitted_at:'2026-11-23T00:00:00Z'});
  t.client_companies.push({id:companyId,name:'나 기업',status:'active',organization_id:ids.org});
  const r=await get(h,ids.admin,'https://fixture.invalid/?includeAssignments=true');
  expect(r.status).toBe(200);
  expect(r.data.participants.find(p=>p.id==='d3')).toMatchObject({loginId:null,companyId:null,officialCompanyName:null,assignment:'unassigned',submittedAt:'2026-11-23T00:00:00Z',reportAvailable:true});
  expect(r.data.assignmentCompanies).toEqual([{id:companyId,name:'나 기업'}]);
});

test('official totals group by ID and count distinct counselors without exposing input-company counts',async()=>{
  const h=seed(),t=h.state.tables,other='30000000-0000-4000-8000-000000000002';
  t.client_companies.push({id:companyId,name:'동일 고객사',status:'active',organization_id:ids.org},
    {id:other,name:'동일 고객사',status:'inactive',organization_id:ids.org});
  for(const p of t.participants)p.company_id=['d1','d3','x1'].includes(p.id)?companyId:p.id==='d2'?other:null;
  const url='https://fixture.invalid/?includeAssignments=true';
  const getTotals=async()=>{
    const r=await get(h,ids.admin,url);
    expect(r.status).toBe(200);
    expect(r.data).not.toHaveProperty('companies');
    return r.data.officialCompanies;
  };
  expect(await getTotals()).toEqual([
    {id:companyId,name:'동일 고객사',total:2,counselors:1},
    {id:other,name:'동일 고객사',total:1,counselors:1},
    {id:null,name:null,total:2,counselors:0}
  ]);
  t.participants.find(p=>p.id==='d1').company_id=null;
  expect(await getTotals()).toEqual([
    {id:companyId,name:'동일 고객사',total:1,counselors:1},
    {id:other,name:'동일 고객사',total:1,counselors:1},
    {id:null,name:null,total:3,counselors:1}
  ]);
});

test('assignment endpoint authenticates, derives organization, and maps RPC errors',async()=>{
  const h=seed(),calls=[];
  const body={participantId:'40000000-0000-4000-8000-000000000001',kind:'company',targetId:companyId,expectedId:null,requestId:companyId};
  let error=null;
  const sessionRpc=h.db.rpc;// A-05 counselor session checks stay on the harness model
  h.db.rpc=async(name,args)=>{if(name==='secondcareer_counselor_session_v1')return sessionRpc(name,args);calls.push({name,args});return {error,data:{requestId:args.p_request}}};
  const issue=(token,b=body)=>h.call(h.assignment.handleParticipantAssignment,token,b);
  for(const token of [null,ids.participant,ids.counselor,ids.other])expect((await issue(token)).status).toBe(token?403:401);
  expect((await issue(ids.admin,{...body,organizationId:'other-org'})).status).toBe(400);
  expect(calls).toHaveLength(0);
  expect((await issue(ids.admin)).data).toEqual({requestId:body.requestId});
  expect(calls[0].args).toMatchObject({p_org:ids.org,p_actor:ids.admin,p_target:companyId,p_expected:null});
  for(const [code,status] of [['40001',409],['42501',403],['22023',400]]){error={code};expect((await issue(ids.admin)).status).toBe(status)}
});

test('company directory isolates IDs, official names and actual counselors with no name-only links',async()=>{
  const h=seed(),a='30000000-0000-4000-8000-000000000001',b='30000000-0000-4000-8000-000000000002',empty='30000000-0000-4000-8000-000000000003';
  h.state.tables.client_companies.push(...[a,b,empty].map(id=>({id,organization_id:ids.org,name:'고객사'})));
  for(const p of h.state.tables.participants)p.company_id=['d1','d4','d5','x1'].includes(p.id)?a:p.id==='d2'?b:null;
  h.state.tables.participants.find(p=>p.id==='d1').company_name='잘못된 기업명';
  const url=id=>'https://fixture.invalid/?companyId='+id;
  const r=await get(h,ids.admin,url(a));expect(r.status).toBe(200);
  expect(r.data).toMatchObject({scope:'company',companyId:a,companyName:'고객사',totals:{participants:3,counselors:1,unassigned:1,unknownCounselor:1}});
  expect(r.data.participants.map(p=>p.id).sort()).toEqual(['d1','d4','d5']);expect(r.data.participants.every(p=>p.companyId===a&&p.officialCompanyName==='고객사')).toBe(true);
  expect(r.data.counselors.map(c=>c.id)).toEqual([ids.counselor]);expect(JSON.stringify(r.data)).not.toContain(ids.other);
  expect((await get(h,ids.admin,url(b))).data.participants.map(p=>p.id)).toEqual(['d2']);
  expect((await get(h,ids.admin,url(empty))).data).toMatchObject({totals:{participants:0,counselors:0},participants:[],counselors:[]});
  for(const id of ['bad',''])expect((await get(h,ids.admin,url(id))).status).toBe(400);
  h.state.tables.client_companies.find(c=>c.id===b).organization_id='other-org';
  for(const id of [b,'30000000-0000-4000-8000-000000000099'])expect((await get(h,ids.admin,url(id))).status).toBe(403);
  h.state.tables.user_profiles.push({user_id:'fixture-manager',organization_id:ids.org,role:'company_manager'});h.state.users['fixture-manager']={id:'fixture-manager',app_metadata:{}};
  for(const token of [ids.counselor,ids.participant,'fixture-manager'])expect((await get(h,token,url(a))).status).toBe(403);
  h.state.failReadsOf='participants';expect((await get(h,ids.admin,url(a))).status).toBe(503);
});

test('1·4·5·6 admin gets scoped counselors, companies and participants with server counts',async()=>{
  const h=seed({linked:true}),r=await get(h,ids.admin);
  expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toBe('no-store');
  expect(r.data.organizationName).toBe('테스트 기업');
  expect(r.data.totals).toEqual({participants:5,counselors:2,unassigned:1,unknownCounselor:1});
  expect(r.data.counselors).toEqual([{id:C2,name:'김상담',loginId:'counsel02',assigned:1},{id:ids.counselor,name:'상담사',loginId:'consult01',assigned:2}]);
  expect(r.data.officialCompanies).toEqual([{id:A,name:'가 기업',total:2,counselors:2},{id:B,name:'나 기업',total:2,counselors:1},{id:null,name:null,total:1,counselors:0}]);
  expect(r.data.participants).toEqual([
    {id:'d1',name:'참여-d1',loginId:'part0001',companyId:A,officialCompanyName:'가 기업',counselorId:ids.counselor,assignment:'assigned',preStatus:'submitted'},
    {id:'d2',name:'참여-d2',loginId:'part0002',companyId:A,officialCompanyName:'가 기업',counselorId:C2,assignment:'assigned',preStatus:'draft'},
    {id:'d3',name:'참여-d3',loginId:null,companyId:B,officialCompanyName:'나 기업',counselorId:ids.counselor,assignment:'assigned',preStatus:'notStarted'},
    {id:'d5',name:'참여-d5',loginId:'part0005',companyId:B,officialCompanyName:'나 기업',counselorId:null,assignment:'unknown',preStatus:'submitted'},
    {id:'d4',name:'참여-d4',loginId:'part0004',companyId:null,officialCompanyName:null,counselorId:null,assignment:'unassigned',preStatus:'notStarted'}]);
});

test('3 another organization, its counselor and personal details never appear in the response or the reads',async()=>{
  const h=seed(),r=await get(h,ids.admin),body=JSON.stringify(r.data);
  for(const hidden of ['비밀 기업','other001','다른 조직',ids.other,'01099998888','secret-','example.invalid','응답원문','결과원문','u-d1'])expect(body).not.toContain(hidden);
  const reads=h.state.reads.filter(x=>x.table!=='user_profiles'||x.filters.some(([k])=>k==='role'));
  for(const read of reads.filter(x=>['participants','user_profiles'].includes(x.table)))
    expect(read.filters.some(([k,v,op])=>k==='organization_id'&&v===ids.org&&op==='eq')).toBe(true);
  const columns=table=>new Set(h.state.reads.filter(x=>x.table===table).flatMap(x=>x.columns.split(',')));
  expect([...columns('participants')].sort()).toEqual(['auth_user_id','company_id','counselor_user_id','display_name','id']);
  expect([...columns('server_login_lookup')].sort()).toEqual(['login_id','user_id']);
  expect([...columns('assessments')].sort()).toEqual(['id','participant_id','status']);
  // Login lookups are limited to this organization's counselors and participants.
  const looked=h.state.reads.filter(x=>x.table==='server_login_lookup').flatMap(x=>x.filters.find(([k])=>k==='user_id')[1]);
  expect([...new Set(looked)].sort()).toEqual([C2,ids.counselor,'u-d1','u-d2','u-d4','u-d5'].sort());
});

test('2 counselor, participant, other roles and unauthenticated or scoped requests are refused',async()=>{
  const h=seed();
  for(const [token,status] of [[ids.counselor,403],[C2,403],[ids.participant,403],[ids.other,403],[null,401],['unknown-token',401]]){
    const r=await get(h,token);expect(r.status).toBe(status);expect(r.data.participants).toBeUndefined();expect(r.data.counselors).toBeUndefined();
  }
  for(const query of ['?organizationId=other-org','?counselor='+ids.other,'?company=x'])expect((await get(h,ids.admin,'https://fixture.invalid/'+query)).status).toBe(400);
  expect((await h.call(h.directory.handleAdminDirectory,ids.admin,{organizationId:'other-org'})).status).toBe(405);
  h.state.users[ids.admin].app_metadata={must_change_password:true};
  expect((await get(h,ids.admin)).data).toEqual({error:'PASSWORD_CHANGE_REQUIRED'});
});

test('7 an empty organization returns empty lists and zero counts',async()=>{
  const h=harness(),t=h.state.tables;t.participants.length=0;
  t.user_profiles.splice(0,t.user_profiles.length,...t.user_profiles.filter(p=>p.role==='admin'||p.organization_id!==ids.org));
  const r=await get(h,ids.admin);
  expect(r.status).toBe(200);
  expect(r.data).toMatchObject({totals:{participants:0,counselors:0,unassigned:0,unknownCounselor:0},counselors:[],officialCompanies:[],participants:[]});
});

test('9 company and pre-assessment counts agree with the progress API',async()=>{
  const h=seed({linked:true}),d=(await get(h,ids.admin)).data,p=(await h.call(h.progress.handleAdminProgress,ids.admin)).data;
  expect(d.totals.participants).toBe(p.total);
  expect(d.officialCompanies.map(c=>[c.name,c.total])).toEqual(p.officialCompanies.map(c=>[c.name,c.total]));
  for(const state of ['notStarted','draft','submitted'])expect(d.participants.filter(x=>x.preStatus===state).length).toBe(p.pre[state]);
});

test('paged reads, failed reads and a missing organization row fail closed',async()=>{
  const big=harness(),t=big.state.tables;t.participants.length=0;big.state.pageSize=37;
  for(let i=0;i<250;i++){const id='q'+String(i).padStart(4,'0');t.participants.push({id,organization_id:ids.org,counselor_user_id:i%3?ids.counselor:null,auth_user_id:'u-'+id,display_name:'대상'+i,company_name:i%2?'홀':'짝'});t.server_login_lookup.push({user_id:'u-'+id,login_id:'login'+String(i).padStart(4,'0')})}
  const r=await get(big,ids.admin);
  expect(r.status).toBe(200);expect(r.data.participants).toHaveLength(250);expect(r.data.participants.every(p=>p.loginId?.startsWith('login'))).toBe(true);
  expect(r.data.totals).toMatchObject({participants:250,unassigned:84});expect(r.data.counselors[0].assigned).toBe(166);
  for(const table of ['participants','server_login_lookup','assessments']){
    const h=seed();h.state.failReadsOf=table;const failed=await get(h,ids.admin);
    expect(failed.status).toBe(503);expect(failed.data).toEqual({error:'QUERY_FAILED'});
  }
  const noOrg=seed();noOrg.state.tables.organizations.length=0;
  expect((await get(noOrg,ids.admin)).data).toEqual({error:'ORGANIZATION_QUERY_FAILED'});
  const bad=seed();bad.state.tables.assessments.push({id:'a-odd',participant_id:'d3',phase:'pre',status:'archived'});
  expect((await get(bad,ids.admin)).data).toEqual({error:'ASSESSMENT_STATE_INVALID'});
});

test('directory response check rejects lists and counts that disagree',async()=>{
  const {validDirectory,filterParticipants}=await import('../../src/live/admin-directory-view.js');
  const h=seed({linked:true}),ok=(await get(h,ids.admin)).data;
  expect(validDirectory(ok)).toBe(true);
  const changes=[d=>{d.totals.participants=6},d=>{d.totals.unassigned=0},d=>{d.counselors[0].assigned=5},d=>{d.officialCompanies[0].total=3},d=>{d.participants.pop()},
    d=>{d.participants[0].counselorId='someone-else'},d=>{d.participants[0].preStatus='archived'},d=>{d.officialCompanies[1].name='가 기업'},d=>{d.scope='all'},d=>{d.participants[4].counselorId=C2}];
  for(const change of changes){const d=structuredClone(ok);change(d);expect(validDirectory(d)).toBe(false)}
  expect(filterParticipants(ok,{company:B}).map(p=>p.name)).toEqual(['참여-d3','참여-d5']);
  expect(filterParticipants(ok,{counselor:'unassigned'}).map(p=>p.name)).toEqual(['참여-d4']);
  expect(filterParticipants(ok,{counselor:ids.counselor,status:'submitted'}).map(p=>p.name)).toEqual(['참여-d1']);
  expect(filterParticipants(ok,{company:'unclassified'}).map(p=>p.name)).toEqual(['참여-d4']);
  expect(filterParticipants(ok,{work:'unclassified'}).map(p=>p.id)).toEqual(['d4']);
  expect(filterParticipants(ok,{work:'complete'}).map(p=>p.id)).toEqual(['d1','d2','d3']);
  expect(filterParticipants(ok,{work:'pending'}).map(p=>p.id)).toEqual(['d4']);
});

// Browser screen with the same mock.
test.describe('admin screen',()=>{
  let server;
  test.beforeAll(async()=>{server=await serve('src')});
  test.afterAll(async()=>{await server.close()});
  async function open(page,h,options={}){
    const calls=[];
    await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
    await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
      const request=route.request(),url=new URL(request.url()),body=request.postDataJSON(),token=request.headers().authorization?.replace(/^Bearer /,'');
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}});
      calls.push(url.pathname);let result;
      if(url.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;result=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
      else if(url.pathname.endsWith('/secondcareer-account'))result=await h.call(h.account.handleAccount,token,body,request.method());
      else if(url.pathname.endsWith('/secondcareer-admin-public-intake-links'))result={status:404,data:{error:'NOT_FOUND'}};
      else if(url.pathname.endsWith('/secondcareer-register-participant'))result=await h.call(h.registration.handleRegistration,token,body,request.method());
      else if(url.pathname.endsWith('/secondcareer-admin-progress'))result=await h.call(h.progress.handleAdminProgress,token,body,request.method());
      else if(url.pathname.endsWith('/secondcareer-admin-companies'))result=await h.call(h.companies.handleAdminCompanies,token,body,request.method(),'https://fixture.invalid/'+url.search);
      else if(url.pathname.endsWith('/secondcareer-admin-directory')){
        if(options.held)await options.held;
        result=options.directoryStatus?{status:options.directoryStatus,data:{error:'FIXTURE'}}:await h.call(h.directory.handleAdminDirectory,token,body,request.method(),'https://fixture.invalid/'+url.search);
      }
      else if(url.pathname.endsWith('/secondcareer-admin-participant-assignment'))result=await h.call(h.assignment.handleParticipantAssignment,token,body);
      else if(url.pathname.endsWith('/secondcareer-assessment'))result={status:200,data:{profile:{role:'counselor',display_name:'상담사'},participants:[],assessments:[],counselors:{}}};
      else if(url.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
      else throw Error('Unexpected API path: '+url.pathname);
      await route.fulfill({status:result.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(result.data)});
    });
    await page.goto(server.url);
    return calls;
  }
  async function login(page,id='admin01',section='admin-directory'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01'&&section)await page.locator(`a[href="#${section}"]`).click()}
  const kpi=(page,key)=>page.locator(`#admin-directory [data-dir-kpi="${key}"] b`);
  const dashboard=page=>page.locator('#admin-dashboard');
  const dashboardKpi=(page,key)=>dashboard(page).locator(`[data-admin-dashboard-kpi="${key}"] b`);

  function dashboardFixture(){
    const h=seed(),t=h.state.tables;
    t.client_companies.push({id:companyId,name:'고객사',status:'active',organization_id:ids.org});
    t.participants.find(p=>p.id==='d1').company_id=companyId;
    t.participants.find(p=>p.id==='d2').company_id=companyId;
    t.assessments.find(a=>a.id==='a-d1').submitted_at='2026-11-23T01:00:00Z';
    t.assessments.find(a=>a.id==='a-d5').submitted_at='2026-11-23T02:00:00Z';
    t.assessments.push({id:'a-d3',participant_id:'d3',phase:'pre',status:'submitted',submitted_at:'2026-11-24T02:00:00Z'});
    t.participants.find(p=>p.id==='d3').counselor_user_id=null;
    return h;
  }

  test('dashboard uses the verified directory once, deduplicates work and opens the selected row',async({page})=>{
    const calls=await open(page,dashboardFixture());await login(page,'admin01',null);
    await expect(dashboard(page)).toBeVisible();
    await expect(page.getByRole('navigation',{name:'운영 업무'}).getByRole('link')).toHaveText(['운영 대시보드','진단 결과 관리','프로젝트 관리','고객사 관리','상담사 관리','진단 링크 관리']);
    await expect(page.getByRole('navigation',{name:'통계 및 분석'}).getByRole('link')).toHaveText(['진단 진행 현황','통합 분석보고서']);
    for(const [key,value] of [['participants','5'],['submitted','3'],['unclassified','3'],['unassigned','2']]){
      await expect(dashboardKpi(page,key)).toHaveText(value);
    }
    const work=dashboard(page).locator('[data-admin-work-row]');
    await expect(work.locator('td:first-child')).toHaveText(['참여-d3','참여-d5','참여-d4']);
    await expect(work.nth(0).locator('td:nth-child(2) time')).toHaveAttribute('datetime','2026-11-24T02:00:00Z');
    await expect(work.nth(1).locator('td:nth-child(4)')).toHaveText('담당 확인 필요');
    await expect(work.nth(2).locator('td:nth-child(2)')).toHaveText('—');
    await dashboard(page).getByRole('button',{name:'내담자 목록',exact:true}).click();
    await page.locator('#dir-status').selectOption('draft');
    await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
    await work.first().getByRole('button',{name:'진단 결과 관리',exact:true}).click();
    await expect(page.getByRole('link',{name:'진단 결과 관리',exact:true})).toHaveAttribute('aria-current','page');
    await expect(page.getByRole('dialog',{name:'참여-d3'})).toBeVisible();
    await expect(page.locator('#dir-status')).toHaveValue('all');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-dir-participant="d3"] [data-directory-manage]')).toBeFocused();
    expect(calls.filter(path=>path.endsWith('/secondcareer-admin-directory'))).toHaveLength(1);
    await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
    await expect(dashboard(page)).toContainText('공용 사전진단 링크를 불러오지 못했습니다.');
    await dashboard(page).getByRole('button',{name:'진단 링크 관리',exact:true}).click();
    await expect(page.locator('#admin-assessment-url')).toBeVisible();
  });

  test('directory combines name, company and work filters and dashboard links replace prior conditions',async({page})=>{
    const h=dashboardFixture();
    for(const id of ['d1','d3'])h.state.tables.participants.find(p=>p.id===id).display_name='Alex Kim';
    await open(page,h);await login(page);
    const rows=page.locator('#admin-directory [data-dir-participant]');
    const rowIds=()=>rows.evaluateAll(elements=>elements.map(row=>row.dataset.dirParticipant));
    const filter=key=>page.locator(`[data-directory-filter="${key}"]`);
    await expect(rows).toHaveCount(5);
    expect(await rowIds()).toEqual(['d3','d5','d1','d2','d4']);
    await expect(rows.first().locator('time')).toContainText('오전 11:00');
    await filter('name').fill('  aLeX  ');
    expect(await rowIds()).toEqual(['d3','d1']);
    await filter('company').selectOption(companyId);
    expect(await rowIds()).toEqual(['d1']);
    await filter('work').selectOption('unclassified');
    await expect(rows).toHaveCount(0);
    await page.getByRole('button',{name:'조건 초기화'}).click();
    for(const [value,expected] of [['pending',['d3','d5','d4']],['unclassified',['d3','d5','d4']],['unassigned',['d3','d4']],['complete',['d1','d2']],['unknown',['d5']]]){
      await filter('work').selectOption(value);expect(await rowIds()).toEqual(expected);
    }
    await filter('work').selectOption('all');
    for(const [id,company] of [['d3','미분류'],['d1','고객사']]){
      await page.locator(`[data-dir-participant="${id}"] [data-directory-manage]`).click();
      const panel=page.getByRole('dialog',{name:'Alex Kim'});
      await expect(panel.locator('dt').filter({hasText:'현재 고객사'}).locator('+ dd')).toHaveText(company);
      await expect(panel.locator('form').first()).toHaveAttribute('data-participant-id',id);
      await panel.getByRole('button',{name:'닫기'}).click();
    }
    for(const [key,expected] of [['participants',['d3','d5','d1','d2','d4']],['submitted',['d3','d5','d1']],['unclassified',['d3','d5','d4']],['unassigned',['d3','d4']],['unknown',['d5']]]){
      await filter('name').fill('대상 없음');
      await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
      const button=key==='unknown'?dashboard(page).getByRole('button',{name:'담당 확인 필요 1명'}):dashboardKpi(page,key).locator('..').locator('..');
      await button.click();
      await expect(filter('name')).toHaveValue('');
      expect(await rowIds()).toEqual(expected);
    }
  });

  test('dashboard separates pending, failed and empty reads and can retry safely',async({page})=>{
    const h=seed();h.state.tables.participants.length=0;
    let release;
    const options={directoryStatus:503,held:new Promise(resolve=>{release=resolve})};
    await open(page,h,options);await login(page,'admin01',null);
    await expect(dashboard(page).locator('.admin-dashboard-status')).toHaveText('내담자 현황을 조회하고 있습니다.');
    await expect(dashboard(page).locator('[data-admin-dashboard-kpi]')).toHaveCount(0);
    release();
    await expect(dashboard(page).locator('.admin-dashboard-status')).toHaveText('운영 관리 목록을 불러오지 못했습니다. 잠시 후 새로 조회해 주세요.');
    await expect(dashboard(page).locator('[data-admin-dashboard-kpi]')).toHaveCount(0);
    options.directoryStatus=null;
    await dashboard(page).getByRole('button',{name:'다시 불러오기',exact:true}).click();
    await expect(dashboard(page).locator('.admin-dashboard-status')).toHaveText('등록된 내담자가 없습니다.');
    await expect(dashboard(page).locator('[data-admin-dashboard-kpi] b')).toHaveText(['0','0','0','0']);
  });

  test('dashboard and directory fit desktop and mobile viewports with local table scrolling',async({page},testInfo)=>{
    await open(page,dashboardFixture());await login(page,'admin01',null);
    await expect(dashboardKpi(page,'participants')).toHaveText('5');
    for(const width of [1280,1440,1920,375]){
      await page.setViewportSize({width,height:900});
      const mobile=width===375;
      const toggle=page.getByRole('button',{name:'관리 메뉴'});
      const workspace=await page.locator('.admin-workspace').boundingBox();
      const sidebar=await page.locator('.admin-sidebar').boundingBox();
      const content=await page.locator('.admin-content').boundingBox();
      expect(workspace.width).toBe(Math.min(width,1600));
      if(mobile){
        expect(sidebar.y+sidebar.height).toBeLessThan(content.y);
        await expect(toggle).toHaveAttribute('aria-expanded','false');
      }else{
        expect(sidebar.width).toBe(232);
        expect(sidebar.x+sidebar.width).toBeLessThan(content.x);
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if(width===1440||mobile)await page.screenshot({path:testInfo.outputPath(`dashboard-${width}.png`)});
      if(mobile)await toggle.click();
      await page.getByRole('link',{name:'진단 결과 관리',exact:true}).click();
      await expect(page.locator('#admin-directory [data-admin-directory="refresh"]')).not.toHaveAttribute('aria-busy','true'); // 메뉴 진입 시 목록을 다시 조회하므로 조회가 끝난 뒤 측정한다
      await page.waitForLoadState('networkidle');
      const scroll=page.locator('#admin-directory .admin-table-scroll');
      const dimensions=await scroll.evaluate(el=>({client:el.clientWidth,table:el.scrollWidth,columns:[...el.querySelectorAll('tr')].map(r=>r.cells.length)}));
      expect(dimensions.columns).toEqual([8,8,8,8,8,8]);
      const row=scroll.locator('[data-dir-participant]').first();
      const rowBox=await row.boundingBox();
      if(!mobile){expect(rowBox.height).toBeGreaterThanOrEqual(56);expect(rowBox.height).toBeLessThanOrEqual(72)}
      if(mobile){
        expect(dimensions.table).toBeGreaterThan(dimensions.client);
        await expect(toggle).toHaveAttribute('aria-expanded','false');
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if(width===1440||mobile)await page.screenshot({path:testInfo.outputPath(`directory-${width}.png`)});
      await row.getByRole('button',{name:'관리',exact:true}).click();
      const panel=page.getByRole('dialog');
      expect((await panel.boundingBox()).width).toBe(mobile?375:460);
      if(width===1440||mobile)await page.screenshot({path:testInfo.outputPath(`participant-panel-${width}.png`)});
      await panel.getByRole('button',{name:'닫기'}).click();
      if(!mobile){
        await page.evaluate(()=>window.scrollTo({top:400,behavior:'instant'}));
        const header=await page.locator('header.nav').boundingBox();
        const sticky=await page.locator('.admin-sidebar').boundingBox();
        expect(sticky.y).toBeGreaterThanOrEqual(header.y+header.height);
      }
      if(mobile)await toggle.click();
      await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
    }
  });

  test('administrator saves and clears each field independently and sees reloaded rows',async({page})=>{
    const h=seed(),t=h.state.tables;
    const secondCompany='30000000-0000-4000-8000-000000000002';
    const p=t.participants.find(p=>p.id==='d3');
    p.id='40000000-0000-4000-8000-000000000003';p.counselor_user_id=null;p.company_id=null;
    t.client_companies.push({id:companyId,name:'고객사',organization_id:ids.org,status:'active'});
    t.client_companies.push({id:secondCompany,name:'고객사',organization_id:ids.org,status:'active'});
    t.client_projects.push(project(projectId));
    t.assessments.push({id:'a-d3',participant_id:p.id,phase:'pre',status:'submitted',submitted_at:'2026-11-23T00:00:00Z',answers:{},result:{}});
    const original=structuredClone(t.assessments);
    let lostRequest=null;const requests=[];
    h.db.rpc=async(name,a)=>{
      requests.push(a);
      if(lostRequest===a.p_request)return {data:{requestId:a.p_request}};
      if(name==='secondcareer_classify_participant_v1'){
        expect(a.p_expected_company).toBe(p.company_id??null);
        expect(a.p_expected_project).toBe(p.project_id??null);
        p.company_id=a.p_company;p.project_id=a.p_project;
      }else{
        expect(a.p_kind).toBe('counselor');
        expect(a.p_expected).toBe(p.counselor_user_id);p.counselor_user_id=a.p_target;
      }
      if(lostRequest===null&&name==='secondcareer_classify_participant_v1'){lostRequest=a.p_request;return {error:{code:'FIXTURE_TIMEOUT'}}}
      return {data:{requestId:a.p_request}};
    };
    await open(page,h);await login(page);
    const row=page.locator('[data-dir-participant]').filter({hasText:'참여-d3'});
    await expect(row).toContainText('제출 완료');await expect(row).toContainText('미분류');
    await expect(row).not.toContainText(p.id);
    await page.locator('[data-directory-filter="work"]').selectOption('pending');
    await row.getByRole('button',{name:'관리',exact:true}).click();
    const panel=page.getByRole('dialog',{name:'참여-d3'});
    const companyOptions=panel.locator('[data-participant-assignment="classification"] select[name="company"] option');
    await expect(companyOptions).toHaveText(['미분류','고객사 (00000001)','고객사 (00000002)']);
    for(const [kind,id,button] of [['counselor',ids.counselor,'상담사 저장'],['company',companyId,'분류 저장'],['company',companyId,'분류 저장'],['company',secondCompany,'분류 저장'],['counselor',C2,'상담사 저장'],['counselor','','상담사 저장'],['company','','분류 저장']]){
      const classification=kind==='company';
      const form=panel.locator('[data-participant-assignment="'+(classification?'classification':kind)+'"]');
      const select=form.locator(classification?'select[name="company"]':'select');
      const save=form.getByRole('button',{name:classification?'분류 저장':button});
      const retry=classification&&!lostRequest;
      await select.selectOption(id);
      if(classification){
        const projectSelect=form.locator('select[name="project"]');
        await expect(projectSelect).toHaveValue('');
        if(id===companyId)await projectSelect.selectOption(projectId);
      }
      await save.click();
      await expect(select).toBeEnabled();
      await expect(select).toHaveValue(id);
      if(!retry){
        await expect(save).toBeDisabled();
        const metric=kind==='company'?'unclassified':'unassigned';
        await expect(dashboardKpi(page,metric)).toHaveText(String((kind==='company'?4:1)+Number(!id)));
        if(classification){
          const totals=page.locator('[data-dir-companies] tbody tr');
          await expect(totals.filter({hasText:'미분류'}).locator('td').nth(1)).toHaveText(id?'4':'5');
          await expect(totals.filter({hasText:'고객사'})).toHaveCount(id?1:0);
        }
      }
      if(!retry&&kind==='company'&&id===companyId){
        await expect(panel.getByRole('status')).toContainText('미처리 목록에서 제외');
        await expect(row).toHaveCount(0);
      }
    }
    expect(requests[1]).toEqual(requests[2]);
    expect(p).toMatchObject({company_name:'나 기업',company_id:null,project_id:null,counselor_user_id:null});
    expect(t.assessments).toEqual(original);
    await panel.getByRole('button',{name:'닫기'}).click();await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
    await expect(dashboardKpi(page,'unclassified')).toHaveText('5');
    await expect(dashboardKpi(page,'unassigned')).toHaveText('2');
    await page.getByRole('link',{name:'진단 결과 관리',exact:true}).click();
    await page.locator('[data-directory-filter="project"]').selectOption(projectId);
    await expect(row).toHaveCount(0);
    await page.locator('[data-directory-filter="company"]').selectOption(secondCompany);
    await expect(page.locator('[data-directory-filter="project"]')).toHaveValue('all');
    await page.locator('[data-directory-reset]').click();
    await page.locator('[data-directory-filter="project"]').selectOption('unclassified');
    await expect(row).toBeVisible();
  });

  test('admin sees counselors, companies and participants; filters work; progress, URL and registration stay',async({page})=>{
    const h=seed(),errors=[];page.on('pageerror',e=>errors.push(String(e)));await open(page,h);await login(page);
    await expect(page.locator('#admin-directory')).toBeVisible();
    await expect(kpi(page,'participants')).toHaveText('5');await expect(kpi(page,'counselors')).toHaveText('2');
    await expect(kpi(page,'unassigned')).toHaveText('1');await expect(kpi(page,'unknown')).toHaveText('1');
    await expect(page.locator('#admin-progress [data-kpi="total"] b')).toHaveText('5');
    await expect(page.locator('[data-dir-scope]')).toContainText('운영 조직: 테스트 기업');
    // REQ-UX-01: the company/counselor status tables now live on the operations dashboard, not in 진단 결과 관리.
    await expect(page.locator('#admin-directory [data-dir-companies],#admin-directory [data-dir-counselors]')).toHaveCount(0);
    await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
    const counselors=page.locator('#admin-dashboard [data-dir-counselors] tbody tr');
    await expect(counselors).toHaveCount(4);
    await expect(counselors.nth(0)).toHaveText(/김상담\s*counsel02\s*1/);await expect(counselors.nth(1)).toHaveText(/상담사\s*consult01\s*2/);
    await expect(counselors.nth(2)).toHaveText(/담당 상담사 미배정\s*-\s*1/);await expect(counselors.nth(3)).toHaveText(/담당 확인 필요\s*-\s*1/);
    await expect(page.locator('#admin-dashboard').getByRole('heading',{name:'고객사 현황'})).toBeVisible();
    await expect(page.locator('[data-dir-companies] tbody tr')).toHaveText([/미분류\s*5\s*2/]);
    await page.getByRole('link',{name:'진단 결과 관리',exact:true}).click();
    const rows=page.locator('[data-dir-participants] tbody tr[data-dir-participant]');
    await expect(rows).toHaveCount(5);
    const unknown=rows.filter({hasText:'참여-d5'}),unassigned=rows.filter({hasText:'참여-d4'});
    await expect(unknown).toHaveText(/참여-d5\s*미분류\s*미분류\s*담당 확인 필요\s*제출 완료/);
    await expect(unassigned).toHaveText(/참여-d4\s*미분류\s*미분류\s*미배정\s*미시작/);
    await expect(unknown).not.toContainText('part0005');
    await expect(unassigned).not.toContainText('part0004');
    await page.locator('#dir-company').selectOption('unclassified');await expect(rows).toHaveCount(5);
    await page.locator('#dir-status').selectOption('draft');await expect(rows).toHaveCount(1);await expect(rows.first()).toContainText('참여-d2');
    await page.locator('#dir-company').selectOption('all');await page.locator('#dir-status').selectOption('all');
    await page.locator('#dir-counselor').selectOption('unassigned');await expect(rows).toHaveCount(1);await expect(rows.first()).toContainText('참여-d4');
    await expect(page.locator('[data-dir-count]')).toHaveText('조건에 맞는 내담자 1명 / 등록 내담자 5명');
    const text=await page.locator('#admin-directory').innerText();
    for(const hidden of ['비밀 기업','other001','01099998888','응답원문'])expect(text).not.toContain(hidden);
    // The account-based URL settings are hidden (REQ-UX-02); directory refresh keeps the chosen filters.
    await page.locator('a[href="#admin-assessment-url"]').click();await expect(page.locator('#assessment-url')).toHaveCount(0);
    await page.locator('a[href="#admin-directory"]').click();
    await page.getByRole('button',{name:'관리 목록 다시 불러오기'}).click();
    await expect(kpi(page,'participants')).toHaveText('5');
    await expect(page.locator('#dir-counselor')).toHaveValue('unassigned');
    await page.locator('#dir-counselor').selectOption(ids.counselor);await expect(rows).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('assignment conflict reloads the current owner and requires a new explicit choice',async({page})=>{
    const h=dashboardFixture();
    const participant=h.state.tables.participants.find(p=>p.id==='d3');
    participant.id='40000000-0000-4000-8000-000000000003';
    let writes=0;
    h.db.rpc=async()=>{
      writes++;
      participant.counselor_user_id=C2;
      return {error:{code:'40001'}};
    };
    await open(page,h);await login(page);
    await page.locator(`[data-dir-participant="${participant.id}"] [data-directory-manage]`).click();
    const panel=page.getByRole('dialog');
    const select=panel.getByLabel('상담사 선택');
    const save=panel.getByRole('button',{name:'상담사 저장'});
    await select.selectOption(ids.counselor);await save.click();
    await expect(panel.getByRole('status')).toContainText('다른 변경이 먼저 저장되었습니다');
    await expect(select).toHaveValue(C2);
    await expect(save).toBeDisabled();
    expect(writes).toBe(1);
  });

  test('assignment keeps a known save visible after refresh fails and drops unavailable pending choices',async({page})=>{
    const h=dashboardFixture(),options={};
    const participant=h.state.tables.participants.find(p=>p.id==='d3');
    participant.id='40000000-0000-4000-8000-000000000003';
    const company=h.state.tables.client_companies.find(c=>c.id===companyId);
    let writes=0;
    h.db.rpc=async(_,request)=>{
      writes++;
      expect(request.p_kind).toBe('counselor');
      participant.counselor_user_id=request.p_target;
      if(writes===1)company.status='inactive';else options.directoryStatus=503;
      return {data:{requestId:request.p_request}};
    };
    await open(page,h,options);await login(page);
    await page.locator(`[data-dir-participant="${participant.id}"] [data-directory-manage]`).click();
    const panel=page.getByRole('dialog');
    const companySelect=panel.getByLabel('고객사 선택');
    const counselor=panel.getByLabel('상담사 선택');
    const save=panel.getByRole('button',{name:'상담사 저장'});
    await companySelect.selectOption(companyId);
    await counselor.selectOption(ids.counselor);await save.click();
    await expect(panel.getByRole('status')).toHaveText('변경을 저장했습니다.');
    await expect(companySelect).toHaveValue('');
    await expect(panel.getByRole('button',{name:'분류 저장'})).toBeDisabled();
    await counselor.selectOption(C2);await save.click();
    await expect(panel).toBeHidden();
    await expect(page.locator('#admin-directory-status')).toContainText('불러오지 못했습니다');
    await expect(page.locator('#admin-directory')).toContainText('변경을 저장했습니다. 목록을 다시 조회해 반영 상태를 확인해 주세요.');
    expect(participant.counselor_user_id).toBe(C2);
    expect(writes).toBe(2);
  });

  test('empty organization and refused lists are shown without breaking the rest of the page',async({page})=>{
    const empty=harness();empty.state.tables.participants.length=0;
    empty.state.tables.user_profiles.splice(0,empty.state.tables.user_profiles.length,...empty.state.tables.user_profiles.filter(p=>p.role==='admin'));
    await open(page,empty);await login(page);
    await expect(kpi(page,'participants')).toHaveText('0');
    await expect(page.locator('[data-dir-counselors]')).toContainText('등록된 상담사가 없습니다.');
    await expect(page.locator('[data-dir-participants]')).toContainText('등록된 내담자가 없습니다.');
    await page.getByRole('button',{name:'로그아웃',exact:true}).click();
    await open(page,seed(),{directoryStatus:403});await login(page);
    await expect(page.locator('#admin-directory-status')).toHaveText('운영 관리 목록을 조회할 권한이 없습니다.');
    await expect(page.locator('#admin-directory [data-dir-kpi]')).toHaveCount(0);
    await expect(page.locator('#admin-progress [data-kpi="total"] b')).toHaveText('5');
    await page.locator('a[href="#admin-assessment-url"]').click();await expect(page.getByRole('heading',{name:'진단 링크 관리'})).toBeVisible();await expect(page.locator('#assessment-url')).toHaveCount(0);await expect(page.getByRole('button',{name:'주소 저장'})).toHaveCount(0);
  });

  test('counselor screen does not call the admin directory',async({page})=>{
    const calls=await open(page,seed());await login(page,'consult01');
    await expect(page.getByRole('heading',{name:'상담사 페이지'})).toBeVisible();
    expect(calls.some(c=>c.includes('admin-directory'))).toBe(false);
  });
});
