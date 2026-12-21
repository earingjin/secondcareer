import {test,expect} from '@playwright/test';
import {modalOn,modalOnce} from './modal-dialog.mjs';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
let server;
test.beforeAll(async()=>{server=await serve('src')});
test.afterAll(async()=>{await server.close()});
const sec=page=>page.locator('#admin-companies');
const field=(page,k)=>sec(page).locator('[data-company-field="'+k+'"]');
const current=page=>sec(page).locator('[data-company-message]');
async function open(page,h,options={}){
  const calls=[];
  await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
  await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
    const req=route.request(),u=new URL(req.url()),body=req.postDataJSON(),token=req.headers().authorization?.replace(/^Bearer /,'');
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'}});
    calls.push({path:u.pathname,query:u.search,method:req.method(),body});let r;
    const url='https://fixture.invalid/'+u.search;
    if(u.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;r=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
    else if(u.pathname==='/auth/v1/token'){const id=body.refresh_token?.replace(/^refresh-/,'');r=h.state.users[id]?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
    else if(u.pathname.endsWith('/secondcareer-account'))r=await h.call(h.account.handleAccount,token,body,req.method());
    else if(u.pathname.endsWith('/secondcareer-admin-public-intake-links'))r=await h.call(h.publicIntakeLinks.handleAdminPublicIntakeLinks,token);
    else if(u.pathname.endsWith('/secondcareer-admin-progress')){
      r=await h.call(h.progress.handleAdminProgress,token,body,req.method(),url);
      if(options.progressResponse)r=await options.progressResponse(u,r);
    }
    else if(u.pathname.endsWith('/secondcareer-admin-directory')){
      r=await h.call(h.directory.handleAdminDirectory,token,body,req.method(),url);
      if(options.directoryResponse)r=await options.directoryResponse(u,r);
    }
    else if(u.pathname.endsWith('/secondcareer-admin-aggregate')){r=await h.call(h.aggregate.handleAdminAggregate,token,body,req.method(),url);if(options.aggregateResponse)r=await options.aggregateResponse(u,r)}
    else if(u.pathname.endsWith('/secondcareer-admin-unlinked-link')){r=await h.call(h.unlinkedLink.handleAdminUnlinkedLink,token,body,req.method(),url);if(options.unlinkedLinkResponse)r=await options.unlinkedLinkResponse(r)}
    else if(u.pathname.endsWith('/secondcareer-admin-unlinked')){
      r=options.unlinkedStatus?{status:options.unlinkedStatus,data:{error:'QUERY_FAILED'}}:await h.call(h.unlinked.handleAdminUnlinked,token,body,req.method(),url);
      if(options.unlinkedResponse)r=await options.unlinkedResponse(u,r);
    }
    else if(u.pathname.endsWith('/secondcareer-admin-report'))r=await h.call(h.adminReport.handleAdminReport,token,body,req.method(),url);
    else if(u.pathname.endsWith('/secondcareer-register-participant')){r=await h.call(h.registration.handleRegistration,token,body,req.method(),url);if(options.registrationResponse)r=await options.registrationResponse(r)}
    else if(u.pathname.endsWith('/secondcareer-admin-companies')){
      if(options.hold)await options.hold;
      r=options.companyStatus?{status:options.companyStatus,data:{error:options.companyStatus===403?'FORBIDDEN':'COMPANY_QUERY_FAILED'}}:await h.call(h.companies.handleAdminCompanies,token,body,req.method(),url);
    }
    else if(u.pathname.endsWith('/secondcareer-admin-counselors'))r=await h.call(h.counselors.handleAdminCounselors,token,body,req.method(),url);   // the counselor menu now loads its list on entry
    else if(u.pathname.endsWith('/secondcareer-admin-projects'))r=await h.call(h.projects.handleAdminProjects,token,body,req.method(),url);
    else if(u.pathname.endsWith('/secondcareer-assessment'))r=await h.call(h.assessment,token,body,req.method(),url);
    else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
    else throw Error('Unexpected path '+u.pathname);
    return route.fulfill({status:r.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(r.data)});
  });
  await page.goto(server.url);return calls;
}
async function login(page,id='admin01'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.getByRole('button',{name:'로그아웃',exact:true})).toBeVisible()}
const openCompanies=page=>page.locator('.admin-sidebar a[href="#admin-companies"]').click();
async function fill(page,name){
  for(const [k,v] of Object.entries({name,start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000'}))await field(page,k).fill(v);
  await sec(page).getByLabel('최초 프로젝트명').fill(name+' 최초 프로젝트');
  await sec(page).getByLabel('최초 프로젝트 유형').selectOption('reemployment');
}
const companyCalls=calls=>calls.filter(c=>c.path.endsWith('admin-companies'));

test('company settings create, edit and change project status independently and reset when the company changes',async({page})=>{
  const h=harness(),[a,b]=await seedAssignmentCompanies(h);
  await open(page,h);await login(page);await openCompanies(page);
  const settings=id=>sec(page).locator('[data-company-id="'+id+'"]').getByRole('button',{name:'고객사 설정'});
  const projects=sec(page).locator('[data-project-host]');
  await settings(a.id).click();
  await projects.getByRole('button',{name:'프로젝트 등록',exact:true}).click();
  for(const [label,value] of Object.entries({'프로젝트명':'독립 프로젝트','사업 시작일':'2027-01-01','사업 종료일':'2027-02-28','PM 이름':'프로젝트 PM','PM 이메일':'project@example.invalid','PM 연락처':'010-1111-2222'})){
    await projects.getByLabel(label,{exact:false}).fill(value);
  }
  await projects.getByLabel('프로젝트 유형').selectOption('outplacement');
  await projects.getByRole('button',{name:'프로젝트 저장'}).click();
  await expect(projects.locator('[data-project-message]')).toHaveText('프로젝트를 저장했습니다.');
  expect(h.state.tables.client_projects[0]).toMatchObject({company_id:a.id,project_type:'outplacement',pm_name:'프로젝트 PM'});
  await projects.getByRole('button',{name:'프로젝트 목록으로'}).click();
  await expect(projects.getByRole('row',{name:/독립 프로젝트/})).toContainText('전직지원서비스');
  await projects.getByRole('button',{name:'프로젝트 설정',exact:true}).click();
  await projects.getByLabel('PM 이름').fill('수정 프로젝트 PM');
  await projects.getByRole('button',{name:'프로젝트 저장'}).click();
  await expect(projects.locator('[data-project-message]')).toHaveText('프로젝트를 저장했습니다.');
  expect(a.pm_name).toBe('합성 PM');
  modalOnce(page,dialog=>dialog.accept());
  await projects.getByRole('button',{name:'프로젝트 비활성화'}).click();
  await expect(projects.getByRole('button',{name:'프로젝트 재활성화'})).toBeEnabled();
  // 6-C6 follow-up: the reactivation is confirmed with the server's reopening counts; cancelling changes nothing.
  let prompt='';modalOnce(page,dialog=>{prompt=dialog.message();dialog.dismiss()});
  await projects.getByRole('button',{name:'프로젝트 재활성화'}).click();
  await expect(projects.locator('[data-project-message]')).toHaveText('프로젝트 재활성화를 취소했습니다. 변경한 내용은 없습니다.');
  expect(prompt).toContain('[프로젝트 재활성화 영향 확인] 독립 프로젝트');expect(prompt).toContain('진단 링크 0개 / 전체 0개가 재활성화 즉시 다시 접수');
  expect(h.state.tables.client_projects[0].status).toBe('inactive');
  modalOnce(page,dialog=>dialog.accept());
  await projects.getByRole('button',{name:'프로젝트 재활성화'}).click();
  await expect(projects.getByRole('button',{name:'프로젝트 비활성화'})).toBeEnabled();
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  await settings(b.id).click();
  await expect(projects.locator('[data-project-list]')).toContainText('조건에 맞는 프로젝트가 없습니다.');
  await expect(projects.locator('[data-project-form]')).toHaveCount(0);
});

test('an unconfirmed company and first-project registration is not resubmitted while the list is refreshed',async({page})=>{
  const h=harness();h.state.loseCompanyProjectResponse=true;
  const calls=await open(page,h);await login(page);await openCompanies(page);
  await sec(page).getByRole('button',{name:'고객사 등록',exact:true}).click();await fill(page,'응답 유실 고객사');
  const submit=sec(page).getByRole('button',{name:'고객사 저장',exact:true});
  await submit.click();
  await expect(current(page)).toContainText('고객사 목록을 다시 조회');await expect(submit).toBeDisabled();
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  await expect(sec(page).locator('[data-company-list]')).toContainText('응답 유실 고객사');
  expect(companyCalls(calls).filter(c=>c.method==='POST')).toHaveLength(1);
  expect(h.state.tables.client_projects).toHaveLength(1);
});

async function seedAssignmentCompanies(h){
  const companies=[];
  for(const name of ['배정 고객사 A','배정 고객사 B']){
    const r=await h.call(h.companies.handleAdminCompanies,ids.admin,{name,start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'합성 PM',pm_email:'pm@example.invalid',pm_phone:'01000000000'});companies.push(r.data.company);
  }
  return companies;
}
async function openAssignments(page,id){
  if(await sec(page).getByRole('button',{name:'고객사 목록으로'}).isVisible())await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  await sec(page).locator(`[data-company-id="${id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  await sec(page).getByRole('button',{name:'상담사 배정 조회',exact:true}).click();
}

test('admin starts with the dashboard, opens a customer by name and returns without losing other admin entry points',async({page})=>{
  const h=harness(),[a]=await seedAssignmentCompanies(h),calls=await open(page,h);await login(page);
  await expect(page.locator('#admin-dashboard')).toBeVisible();await openCompanies(page);
  const list=sec(page).locator('[data-company-list-view]');await expect(list).toBeVisible();await expect(list).toContainText(a.name);
  const sidebar=await page.locator('.admin-sidebar').boundingBox(),content=await page.locator('.admin-content').boundingBox();
  expect(sidebar.x+sidebar.width).toBeLessThanOrEqual(content.x);
  await expect(page.locator('.admin-content > :visible')).toHaveCount(1);
  await expect(page.locator('#admin-progress')).toBeHidden();
  await sec(page).locator(`[data-company-id="${a.id}"]`).getByRole('button',{name:'운영 현황 보기',exact:true}).click();
  await expect(page.getByRole('heading',{name:a.name,exact:true})).toBeVisible();await expect(page.locator('#app')).not.toContainText(a.id);
  for(const [id,label] of [['progress','진단 진행 현황'],['operations','진단 결과 관리'],['aggregate','통합 분석보고서']]){
    const button=page.locator(`[data-company-dashboard-tab="${id}"]`);await expect(button).toHaveText(label);await button.click();await expect(button).toHaveAttribute('aria-pressed','true');await expect(page.locator('.admin-company-view').getByRole('heading',{name:label,exact:true})).toHaveCount(1);
  }
  await expect(page.locator('.admin-sidebar [data-company-dashboard-tab]')).toHaveCount(0);
  await page.locator('[data-company-dashboard-back]').click();await expect(list).toBeVisible();
  await sec(page).locator(`[data-company-id="${a.id}"]`).getByRole('button',{name:'고객사 설정'}).click();await expect(sec(page).locator('[data-company-target]')).toHaveText(a.name);await expect(sec(page).locator('[data-company-form]')).toHaveAttribute('data-id',a.id);
  await expect(sec(page).locator('[data-company-manager-host]')).toHaveCount(0);await expect(sec(page).locator('[data-company-assignments]')).toHaveCount(0);
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();await expect(list).toBeVisible();await expect(sec(page).locator('[data-company-form]')).toHaveCount(0);
  for(const id of ['admin-directory','admin-progress','admin-aggregate','admin-assessment-url','admin-counselors']){
    await page.locator(`a[href="#${id}"]`).click();await expect(page.locator(`#${id}`)).toBeVisible();
    await expect(page.locator(`a[href="#${id}"]`)).toHaveAttribute('aria-current','page');
    await expect(page.locator('.admin-content > :visible')).toHaveCount(1);
  }
  const before=companyCalls(calls).length;await page.getByRole('button',{name:'로그아웃',exact:true}).click();await login(page);await openCompanies(page);await expect(sec(page).locator('[data-company-list]')).toContainText(a.name);expect(companyCalls(calls).length).toBeGreaterThan(before);
});

test('removed organization entry points are absent and do not request or mutate unlinked data',async({page})=>{
  const h=harness(),[company]=await seedAssignmentCompanies(h),id=crypto.randomUUID();
  h.state.tables.participants.push({id,organization_id:ids.org,company_id:null,display_name:'Fixture',company_name:company.name,counselor_user_id:ids.counselor});
  const calls=await open(page,h);await login(page);
  for(const selector of ['a[href="#admin-unlinked"]','a[href="#live-registration"]','#admin-unlinked','#live-registration'])await expect(page.locator(selector)).toHaveCount(0);
  await page.locator('a[href="#admin-directory"]').click();await expect(page.locator('#admin-directory')).toBeVisible();
  await page.locator('a[href="#admin-companies"]').click();await sec(page).getByRole('button',{name:company.name,exact:true}).click();
  await expect(page.locator('[data-company-dashboard-tab="registration"], #company-registration')).toHaveCount(0);
  expect(h.state.tables.participants.find(p=>p.id===id).company_id).toBeNull();
  expect(calls.filter(c=>/admin-unlinked|register-participant|section=counselors/.test(c.path))).toHaveLength(0);
});

test('company selection restores after reload, rejects revoked access and clears on back and logout',async({page})=>{
  const h=harness(),[a]=await seedAssignmentCompanies(h),options={};const calls=await open(page,h,options);await login(page);await openCompanies(page);
  const key='sp-admin-selected-company';
  const select=async()=>sec(page).locator(`[data-company-id="${a.id}"]`).getByRole('button',{name:a.name,exact:true}).click();
  await select();await expect(page.getByRole('heading',{name:a.name,exact:true})).toBeVisible();
  expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBe(a.id);
  const before=calls.length;await page.reload();await expect(page.getByRole('heading',{name:a.name,exact:true})).toBeVisible();
  expect(calls.slice(before).some(c=>c.path.endsWith('admin-companies')&&c.query.includes('id='+a.id))).toBe(true);
  await page.locator('[data-company-dashboard-back]').click();expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();
  await select();options.companyStatus=403;await page.reload();await expect(page.locator('#admin-dashboard')).toBeVisible();expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();
  options.companyStatus=null;await page.reload();await openCompanies(page);await expect(sec(page).locator('[data-company-list]')).toBeVisible();await select();
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();await login(page);await expect(page.locator('#admin-dashboard')).toBeVisible();
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await login(page,'consult01');await page.evaluate(([k,id])=>sessionStorage.setItem(k,id),[key,a.id]);await page.reload();
  await expect(page.getByRole('button',{name:'로그아웃',exact:true})).toBeVisible();await expect(page.locator('[data-company-dashboard-back]')).toHaveCount(0);expect(await page.evaluate(k=>sessionStorage.getItem(k),key)).toBeNull();
});

test('company dashboard keeps the selected ID across tabs and switches without mixing companies',async({page})=>{
  const h=harness(),[a,b]=await seedAssignmentCompanies(h),calls=await open(page,h);expect(a.id).not.toBe(b.id);await login(page);await openCompanies(page);
  const tabs=[['progress','진단 진행 현황'],['operations','진단 결과 관리'],['aggregate','통합 분석보고서']];
  const select=async company=>{await sec(page).locator(`[data-company-id="${company.id}"]`).getByRole('button',{name:company.name,exact:true}).click()};
  const verify=async(company,other)=>{
    for(const [id,label] of tabs){
      const button=page.locator(`[data-company-dashboard-tab="${id}"]`);await button.click();
      await expect(button).toHaveAttribute('aria-pressed','true');await expect(page.locator('.admin-company-view').getByRole('heading',{name:label,exact:true})).toHaveCount(1);
      await expect(page.getByRole('heading',{name:company.name,exact:true,level:2})).toBeVisible();await expect(page.locator('#app')).not.toContainText(company.id);
      await expect(page.locator('#app')).not.toContainText(other.name);await expect(page.locator('#app')).not.toContainText(other.id);
      if(id==='progress')await expect(page.locator('section[aria-live="polite"] [data-kpi="total"] b')).toHaveText('0');
      else if(id==='operations')await expect(page.locator('section[aria-live="polite"] [data-dir-kpi="participants"] b')).toHaveText('0');
      else {await expect(page.locator('[data-analysis-tab="r8"]')).toBeVisible();await expect(page.locator('[data-aggregate-company]')).toHaveCount(0);await page.locator('[data-analysis-tab="r8"]').click();await expect(page.locator('[data-agg-base]')).toContainText(company.name)}
      for(const selector of ['#admin-progress','#admin-directory','#admin-aggregate','#live-registration'])await expect(page.locator(selector)).toHaveCount(0);
    }
  };
  const before=calls.length;await select(a);await verify(a,b);await page.locator('[data-company-dashboard-back]').click();
  await select(b);await verify(b,a);await page.locator('[data-company-dashboard-back]').click();await select(a);
  await expect(page.getByRole('heading',{name:a.name,exact:true})).toBeVisible();await expect(page.locator('#app')).not.toContainText(a.id);await expect(page.locator('#app')).not.toContainText(b.id);
  expect(calls.slice(before).filter(c=>c.method==='POST'&&/register/i.test(c.path))).toHaveLength(0);
});

test('company aggregate rejects stale and mismatched responses and prints the selected company',async({page})=>{
  const h=harness(),[a,b]=await seedAssignmentCompanies(h);let release,started;const hold=new Promise(r=>{release=r}),entered=new Promise(r=>{started=r});
  const options={aggregateResponse:async(u,r)=>{if(u.searchParams.get('companyId')===a.id){started();await hold}return r}},calls=await open(page,h,options);await login(page);
  await openCompanies(page);
  const select=async c=>sec(page).locator(`[data-company-id="${c.id}"]`).getByRole('button',{name:c.name,exact:true}).click();
  await select(a);await page.locator('[data-company-dashboard-tab="aggregate"]').click();await entered;
  await expect(page.locator('[data-analysis-action="print"]')).toBeDisabled();await page.locator('[data-company-dashboard-back]').click();
  await select(b);await page.locator('[data-company-dashboard-tab="aggregate"]').click();await page.locator('[data-analysis-tab="r8"]').click();await expect(page.locator('[data-agg-base]')).toContainText(b.name);
  release();await expect(page.locator('[data-agg-base]')).toContainText(b.name);
  expect(calls.some(c=>c.path.endsWith('admin-aggregate')&&c.query.includes('companyId='+b.id))).toBe(true);
  await page.evaluate(()=>{window.print=()=>{}});await page.locator('[data-analysis-action="print"]').click();
  await expect(page.locator('#admin-aggregate-print')).toContainText(b.name);await expect(page.locator('#admin-aggregate-print [data-aggp]')).toHaveCount(9);
  options.aggregateResponse=async(u,r)=>({...r,data:{...r.data,companyId:a.id}});
  await page.getByRole('button',{name:'분석 결과 조회'}).click();await expect(page.locator('[role="status"]').filter({hasText:'응답을 확인하지 못했습니다'})).toBeVisible();
  await expect(page.locator('[data-analysis-action="print"]')).toBeDisabled();await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
});

test('company progress discards delayed, failed and mismatched responses across company changes',async({page})=>{
  const h=harness(),[a,b]=await seedAssignmentCompanies(h);h.state.tables.participants.length=0;
  h.state.tables.participants.push({id:'fixture-a',organization_id:ids.org,company_id:a.id,company_name:b.name},{id:'fixture-b1',organization_id:ids.org,company_id:b.id},{id:'fixture-b2',organization_id:ids.org,company_id:b.id});
  let release,entered;const started=new Promise(resolve=>{entered=resolve}),held=new Promise(resolve=>{release=resolve});
  const options={progressResponse:async(u,r)=>{if(u.searchParams.get('companyId')===a.id){entered();await held}return r}};
  await open(page,h,options);await login(page);
  await openCompanies(page);
  const select=async c=>sec(page).locator(`[data-company-id="${c.id}"]`).getByRole('button',{name:c.name,exact:true}).click();
  const total=page.locator('section[aria-live="polite"] [data-kpi="total"] b');
  await select(a);await started;await expect(page.locator('#company-progress-status')).toContainText('조회하고 있습니다');
  await page.locator('[data-company-dashboard-back]').click();await select(b);await expect(total).toHaveText('2');
  const delayed=page.waitForResponse(r=>r.url().includes('companyId='+a.id));release();await delayed;await expect(total).toHaveText('2');await expect(page.locator('#app')).not.toContainText(a.id);
  options.progressResponse=async(u,r)=>u.searchParams.has('companyId')?{...r,data:{...r.data,companyId:a.id}}:r;
  await page.locator('[data-company-progress-refresh]').click();await expect(total).toHaveCount(0);await expect(page.locator('#company-progress-status')).not.toBeEmpty();
  options.progressResponse=async(u,r)=>u.searchParams.has('companyId')?{status:503,data:{error:'QUERY_FAILED'}}:r;
  await page.locator('[data-company-progress-refresh]').click();await expect(total).toHaveCount(0);await expect(page.locator('[data-company-progress-refresh]')).toBeEnabled();
});

test('company operations isolates participants and ignores delayed, mismatched and failed reads',async({page})=>{
  const h=harness(),[a,b]=await seedAssignmentCompanies(h);h.state.tables.participants.length=0;
  h.state.tables.participants.push({id:'op-a',organization_id:ids.org,company_id:a.id,company_name:b.name,display_name:'A 전용 참여자',counselor_user_id:ids.counselor},{id:'op-b',organization_id:ids.org,company_id:b.id,company_name:a.name,display_name:'B 전용 참여자'},{id:'op-null',organization_id:ids.org,company_id:null,company_name:b.name,display_name:'미연결 숨김'});
  let release,entered;const started=new Promise(r=>{entered=r}),held=new Promise(r=>{release=r});
  const options={directoryResponse:async(u,r)=>{if(u.searchParams.get('companyId')===a.id){entered();await held}return r}};
  const calls=await open(page,h,options);await login(page);
  await openCompanies(page);
  const select=async c=>{await sec(page).locator(`[data-company-id="${c.id}"]`).getByRole('button',{name:c.name,exact:true}).click();await page.locator('[data-company-dashboard-tab="operations"]').click()};
  const area=page.locator('section[aria-live="polite"]');
  await select(a);await started;await expect(page.locator('#company-directory-status')).toContainText('조회하고 있습니다');
  await page.locator('[data-company-dashboard-back]').click();await select(b);await expect(area).toContainText('B 전용 참여자');await expect(area).not.toContainText('A 전용 참여자');await expect(area).not.toContainText('미연결 숨김');
  const delayed=page.waitForResponse(r=>r.url().includes('admin-directory?companyId='+a.id));release();await delayed;
  await expect(area).toContainText('B 전용 참여자');await expect(area).not.toContainText('A 전용 참여자');
  await expect(area.locator('[data-directory-filter="company"]')).toHaveCount(0);await expect(area.locator('[data-admin-report]')).toHaveCount(0);
  await expect(area.locator('[data-participant-assignment]')).toHaveCount(0);
  await area.locator('#dir-name').fill('A 전용');await expect(area.locator('[data-dir-participant]')).toHaveCount(0);
  await area.locator('#dir-name').fill('B 전용');await expect(area.locator('[data-dir-participant]')).toHaveCount(1);
  await expect(area.getByRole('columnheader',{name:/최종 제출일/})).toHaveCount(0);
  await area.locator('[data-directory-filter="counselor"]').selectOption('unassigned');await expect(area.locator('[data-dir-participant]')).toHaveCount(1);
  options.directoryResponse=async(u,r)=>u.searchParams.has('companyId')?{...r,data:{...r.data,companyId:a.id}}:r;
  await area.locator('[data-company-directory-refresh]').click();await expect(area.locator('[data-dir-participant]')).toHaveCount(0);await expect(page.locator('#company-directory-status')).toContainText('응답');
  options.directoryResponse=async(u,r)=>u.searchParams.has('companyId')?{status:503,data:{error:'QUERY_FAILED'}}:r;
  await area.locator('[data-company-directory-refresh]').click();await expect(area.locator('[data-dir-participant]')).toHaveCount(0);await expect(area.locator('[data-company-directory-refresh]')).toBeEnabled();
  options.directoryResponse=null;await area.locator('[data-company-directory-refresh]').click();await expect(area).toContainText('B 전용 참여자');
  expect(calls.filter(c=>c.path.endsWith('admin-directory')&&c.query.includes('companyId='+b.id)).length).toBeGreaterThan(1);
  await page.locator('[data-company-dashboard-back]').click();await select(a);await expect(area).toContainText('A 전용 참여자');await expect(area).not.toContainText('B 전용 참여자');await expect(area.locator('[data-dir-kpi="counselors"] b')).toHaveText('1');
  await expect(area.locator('#dir-name')).toHaveValue('');
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await expect(page.locator('#app')).not.toContainText('B 전용 참여자');await expect(page.locator('#app')).not.toContainText('A 전용 참여자');await login(page);await expect(page.locator('[data-dir-participant]')).toHaveCount(3);await expect(page.locator('[data-company-directory-refresh]')).toHaveCount(0);
});

test('admin registers first and subsequent masters with zero participants, edits the exact ID and toggles without changing existing screens',async({page})=>{
  const h=harness();h.state.tables.participants.length=0;const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const calls=await open(page,h);await login(page);await openCompanies(page);
  await expect(sec(page).getByRole('heading',{name:'고객사·프로젝트 관리',exact:true})).toBeVisible();await expect(sec(page).locator('[data-company-list]')).toBeVisible();expect(companyCalls(calls).length).toBeGreaterThan(0);
  await expect(sec(page).locator('[data-company-separation]')).toContainText('고객사로 자동 분류되지 않습니다.');
  await sec(page).getByRole('button',{name:'고객사 목록 조회'}).click();await expect(sec(page).locator('[data-company-list]')).toContainText('조건에 맞는 고객사가 없습니다');
  for(const name of ['합성 고객사 A','합성 고객사 B']){
    await sec(page).getByRole('button',{name:'고객사 등록',exact:true}).click();await fill(page,name);await sec(page).getByRole('button',{name:'고객사 저장',exact:true}).click();
    await expect(current(page)).toHaveText('고객사 정보를 저장했습니다.');await expect(sec(page).locator('[data-company-target]')).toContainText(name);await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();await expect(sec(page).locator('[data-company-list]')).toContainText(name);
  }
  const a=h.state.tables.client_companies.find(c=>c.name==='합성 고객사 A'),b=h.state.tables.client_companies.find(c=>c.name==='합성 고객사 B');
  await sec(page).locator(`[data-company-id="${a.id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  await expect(sec(page).locator('[data-company-linkage]')).toContainText('이 고객사에 분류된 내담자 0명');
  await expect(sec(page).locator('[data-company-target]')).toHaveText(a.name);await expect(sec(page).locator('[data-company-form]')).toHaveAttribute('data-id',a.id);await field(page,'pm_name').fill('수정 PM');
  await sec(page).getByRole('button',{name:'고객사 정보 저장'}).click();await expect(current(page)).toHaveText('고객사 정보를 저장했습니다.');expect(a.pm_name).toBe('수정 PM');expect(b.pm_name).toBe('가상 PM');
  // 6-C6: the confirmation now follows the server impact read; it names the counts and keeps the data.
  let prompt='';modalOnce(page,dialog=>{prompt=dialog.message();dialog.dismiss()});await sec(page).getByRole('button',{name:'고객사 비활성화'}).click();
  await expect(current(page)).toHaveText('고객사 비활성화를 취소했습니다. 변경한 내용은 없습니다.');expect(a.status).toBe('active');
  expect(prompt).toContain('연결된 내담자 0명');expect(prompt).toContain('그대로 보존됩니다');
  modalOnce(page,dialog=>dialog.accept());await sec(page).getByRole('button',{name:'고객사 비활성화'}).click();await expect(sec(page).getByRole('button',{name:'고객사 재활성화'})).toBeVisible();expect(a.status).toBe('inactive');
  // 6-C6 follow-up: reactivation shows the reopening counts first; cancel keeps the company inactive.
  modalOnce(page,dialog=>{prompt=dialog.message();dialog.dismiss()});await sec(page).getByRole('button',{name:'고객사 재활성화'}).click();
  await expect(current(page)).toHaveText('고객사 재활성화를 취소했습니다. 변경한 내용은 없습니다.');expect(a.status).toBe('inactive');
  expect(prompt).toContain('[고객사 재활성화 영향 확인] 합성 고객사 A');expect(prompt).toContain('진단 링크 0개 / 전체 0개');
  modalOnce(page,dialog=>dialog.accept());
  await sec(page).getByRole('button',{name:'고객사 재활성화'}).click();await expect(sec(page).getByRole('button',{name:'고객사 비활성화'})).toBeVisible();expect(a.status).toBe('active');
  await expect(sec(page).getByRole('button',{name:/삭제/})).toHaveCount(0);
  await expect(page.locator('#admin-progress [data-kpi="total"] b')).toHaveText('0');await expect(page.locator('#admin-directory')).not.toContainText('합성 고객사 A');
  await page.locator('a[href="#admin-assessment-url"]').click();await expect(page.getByRole('heading',{name:'진단 링크 관리'})).toBeVisible();await expect(page.locator('#assessment-url')).toHaveCount(0);await expect(page.getByRole('button',{name:'주소 저장'})).toHaveCount(0);await expect(page.locator('#live-registration')).toHaveCount(0);
  const storage=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));expect(storage).not.toContain('pm@example.invalid');expect(storage).not.toContain(a.id);
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await expect(page.locator('#lg-id')).toBeVisible();await login(page);await expect(sec(page).locator('[data-company-form]')).toHaveCount(0);expect(errors).toEqual([]);
});

test('server duplicate/validation/conflict messages keep entered fields and a failed detail cannot edit a previous company',async({page})=>{
  const h=harness(),calls=await open(page,h);await login(page);await openCompanies(page);
  await expect(sec(page).locator('[data-company-list]')).toBeVisible();const before=companyCalls(calls).length;await sec(page).getByRole('button',{name:'고객사 등록',exact:true}).click();await fill(page,'중복 합성');await field(page,'end_date').fill('2026-01-01');await sec(page).getByRole('button',{name:'고객사 저장',exact:true}).click();await expect(current(page)).toContainText('종료일');expect(companyCalls(calls)).toHaveLength(before);
  await field(page,'end_date').fill('2027-01-31');await sec(page).getByRole('button',{name:'고객사 저장',exact:true}).click();await expect(current(page)).toHaveText('고객사 정보를 저장했습니다.');
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();await sec(page).getByRole('button',{name:'고객사 등록',exact:true}).click();await fill(page,'중복 합성');await sec(page).getByRole('button',{name:'고객사 저장',exact:true}).click();await expect(current(page)).toContainText('이미 등록');await expect(field(page,'name')).toHaveValue('중복 합성');await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  await sec(page).locator('[data-company-list]').getByRole('button',{name:'고객사 설정'}).click();await expect(field(page,'name')).toHaveValue('중복 합성');
  h.state.tables.client_companies[0].updated_at='2099-01-01T00:00:00Z';await field(page,'pm_name').fill('덮어쓰지 않을 PM');await sec(page).getByRole('button',{name:'고객사 정보 저장'}).click();await expect(current(page)).toContainText('다른 변경');expect(h.state.tables.client_companies[0].pm_name).toBe('가상 PM');
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();h.state.failReadsOf='client_companies';await sec(page).locator('[data-company-list]').getByRole('button',{name:'고객사 설정'}).click();await expect(current(page)).toContainText('처리하지 못했습니다');await expect(sec(page).locator('[data-company-form]')).toHaveCount(0);
});

test('many masters use page navigation, status and search, and escape labels',async({page})=>{
  const h=harness();for(let i=0;i<45;i++)h.state.tables.client_companies.push({id:'30000000-0000-4000-8000-'+String(i).padStart(12,'0'),organization_id:ids.org,name:i===44?'<img src=x onerror="window.companyInjected=1">':'합성 '+String(i).padStart(2,'0'),start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000',status:i%2?'active':'inactive',created_at:new Date(Date.UTC(2026,0,1,0,i)).toISOString(),updated_at:new Date().toISOString()});
  await open(page,h);await login(page);await openCompanies(page);await sec(page).getByRole('button',{name:'고객사 목록 조회'}).click();await expect(sec(page).locator('[data-company-list] tbody tr')).toHaveCount(20);await expect(sec(page).locator('[data-company-page]')).toContainText('총 45개');
  expect(await page.evaluate(()=>window.companyInjected)).toBeUndefined();await expect(sec(page).locator('[data-company-list] img')).toHaveCount(0);
  await sec(page).getByRole('button',{name:'다음',exact:true}).click();await expect(sec(page).locator('[data-company-page]')).toContainText('2 / 3');
  await sec(page).locator('#company-search').fill('합성 01');await sec(page).locator('#company-status').selectOption('active');await sec(page).getByRole('button',{name:'고객사 목록 조회'}).click();await expect(sec(page).locator('[data-company-page]')).toContainText('총 1개');await expect(sec(page).locator('[data-company-list]')).toContainText('합성 01');
});

test('loading is guarded, failed writes never claim success and expired sessions clear the company form',async({page})=>{
  const h=harness(),options={};let release;const held=new Promise(r=>release=r);await open(page,h,options);await login(page);
  await openCompanies(page);
  await sec(page).getByRole('button',{name:'고객사 등록',exact:true}).click();await fill(page,'실패 합성');options.hold=held;h.state.failWritesOf='client_companies';
  await sec(page).getByRole('button',{name:'고객사 저장',exact:true}).click();await expect(sec(page).getByRole('button',{name:'고객사 저장',exact:true})).toBeDisabled();release();options.hold=null;
  await expect(current(page)).toContainText('고객사 목록을 다시 조회');expect(h.state.tables.client_companies).toHaveLength(0);
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();options.companyStatus=401;await sec(page).getByRole('button',{name:'고객사 목록 조회'}).click();await expect(page.locator('#lg-id')).toBeVisible();await expect(page.locator('#admin-companies')).toHaveCount(0);
  options.companyStatus=null;await login(page,'consult01');await expect(page.locator('#admin-companies')).toHaveCount(0);
});

test('mobile sidebar opens and closes after navigation',async({page})=>{
  await page.setViewportSize({width:375,height:800});
  const h=harness(),[a]=await seedAssignmentCompanies(h);await open(page,h);
  await page.locator('#lg-id').fill('admin01');await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();
  const toggle=page.getByRole('button',{name:'관리 메뉴'});await expect(toggle).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('#admin-dashboard')).toBeVisible();await toggle.click();await expect(toggle).toHaveAttribute('aria-expanded','true');
  await page.locator('a[href="#admin-progress"]').click();await expect(toggle).toHaveAttribute('aria-expanded','false');await expect(page.locator('#admin-progress')).toBeVisible();
  await toggle.click();await page.locator('a[href="#admin-companies"]').click();await sec(page).getByRole('button',{name:a.name,exact:true}).click();
  await expect(page.locator('.admin-content')).toContainText(a.name);await page.locator('[data-company-dashboard-tab="operations"]').click();
  await expect(toggle).toHaveAttribute('aria-expanded','false');await expect(page.locator('.admin-company-view').getByRole('heading',{name:'진단 결과 관리',exact:true})).toBeVisible();
});

test('company list, operations and settings fit desktop and mobile viewports',async({page},testInfo)=>{
  const h=harness(),[a]=await seedAssignmentCompanies(h);await open(page,h);await login(page);await openCompanies(page);
  const company=sec(page).locator(`[data-company-id="${a.id}"]`);
  for(const width of [1280,1440,1920,375]){
    await page.setViewportSize({width,height:900});
    const fits=async file=>{
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if(width===1440||width===375)await page.screenshot({path:testInfo.outputPath(`${file}-${width}.png`)});
    };
    await expect(company).toBeVisible();await fits('company-list');
    await company.getByRole('button',{name:'운영 현황 보기'}).click();
    await expect(page.locator('.admin-company-view [data-kpi="total"]')).toBeVisible();
    await fits('company-operations');
    await page.locator('[data-company-dashboard-back]').click();
    await company.getByRole('button',{name:'고객사 설정'}).click();
    await expect(sec(page).getByRole('group',{name:'기본정보'})).toBeVisible();
    await expect(sec(page).getByRole('group',{name:'담당 PM 정보'})).toBeVisible();
    await expect(sec(page).getByRole('heading',{name:'고객사 담당자 계정 관리'})).toHaveCount(0);
    await fits('company-settings');
    await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  }
});

test('the project-management shortcut opens the right company detail at its project area and never shows another company\'s projects',async({page})=>{
  const h=harness(),[a,b]=await seedAssignmentCompanies(h);
  await open(page,h);await login(page);await openCompanies(page);
  await expect(sec(page).locator('[data-company-intro]')).toHaveText('고객사별 기본 정보와 소속 프로젝트를 관리합니다.');
  const shortcut=id=>sec(page).locator(`[data-company-id="${id}"]`).getByRole('button',{name:'프로젝트 관리',exact:true});
  const projects=sec(page).locator('[data-project-host]');
  await shortcut(a.id).click();
  await expect(sec(page).getByRole('heading',{name:'고객사 설정',exact:true})).toBeVisible();
  await expect(sec(page).locator('[data-company-target]')).toHaveText(a.name);
  await expect(projects.getByRole('heading',{name:'프로젝트 관리',exact:true})).toBeInViewport();
  await projects.getByRole('button',{name:'프로젝트 등록',exact:true}).click();
  for(const [label,value] of [['프로젝트명','A 전용 프로젝트'],['사업 시작일','2026-11-01'],['사업 종료일','2027-01-31'],['PM 이름','프로젝트 PM'],['PM 이메일','pm@example.invalid'],['PM 연락처','010-0000-0000']])await projects.getByLabel(label,{exact:false}).fill(value);
  await projects.getByLabel('프로젝트 유형').selectOption('outplacement');
  await projects.getByRole('button',{name:'프로젝트 저장'}).click();
  await expect(projects.locator('[data-project-message]')).toHaveText('프로젝트를 저장했습니다.');
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  await shortcut(b.id).click();
  await expect(sec(page).locator('[data-company-target]')).toHaveText(b.name);
  await expect(projects).not.toContainText('A 전용 프로젝트');await expect(projects.getByRole('heading',{name:'프로젝트 관리',exact:true})).toBeInViewport();
  // The existing settings entry still opens the same detail without moving to the project area.
  await sec(page).getByRole('button',{name:'고객사 목록으로'}).click();
  await sec(page).locator(`[data-company-id="${a.id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  await expect(sec(page).locator('[data-company-target]')).toHaveText(a.name);await expect(projects).toContainText('A 전용 프로젝트');
});

test('a confirmation left open when the session ends (or the target changes) runs nothing; Escape cancels without a write',async({page})=>{
  const h=harness(),[a]=await seedAssignmentCompanies(h);
  const calls=await open(page,h);await login(page);await openCompanies(page);
  const writes=()=>companyCalls(calls).filter(c=>c.method!=='GET').length;
  await sec(page).locator(`[data-company-id="${a.id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  const toggle=sec(page).getByRole('button',{name:'고객사 비활성화'});
  const before=writes();
  await toggle.click();
  const modal=page.locator('dialog[data-confirm-modal]');await expect(modal).toBeVisible();
  await expect(modal).toContainText('연결된 내담자');await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);await expect(toggle).toBeFocused();expect(writes()).toBe(before);expect(a.status).toBe('active');
  await expect(current(page)).toHaveText('고객사 비활성화를 취소했습니다. 변경한 내용은 없습니다.');
  // Session ends while the modal is open: the pending action must not run.
  await toggle.click();await expect(modal).toBeVisible();
  await page.evaluate(()=>logout());
  await expect(modal).toHaveCount(0);await expect(page.locator('#lg-id')).toBeVisible();
  expect(writes()).toBe(before);expect(a.status).toBe('active');
});
