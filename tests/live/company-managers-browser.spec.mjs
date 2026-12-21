import {test,expect} from '@playwright/test';
import {modalOn,modalOnce} from './modal-dialog.mjs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
let server;test.beforeAll(async()=>{server=await serve('src')});test.afterAll(async()=>{await server.close()});
async function setup(page,{enabled=true,realLogin=false,withoutCapability=false}={}){
  const h=harness();h.state.managerEnabled=enabled;const calls=[];
  const fields={start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'합성 PM',pm_email:'pm@example.invalid',pm_phone:'01000000000'};
  const c=(await h.call(h.companies.handleAdminCompanies,ids.admin,{...fields,name:'허용 고객사'})).data.company;
  const b=(await h.call(h.companies.handleAdminCompanies,ids.admin,{...fields,name:'추가 고객사'})).data.company;
  await page.route('**/main.js',r=>r.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
  await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
    const req=route.request(),u=new URL(req.url()),body=req.postDataJSON(),token=req.headers().authorization?.replace(/^Bearer /,'');
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS','Content-Type':'application/json'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    calls.push({path:u.pathname,search:u.search,method:req.method(),body});let r;
    if(u.pathname.endsWith('/secondcareer-login')&&(realLogin||req.method()==='GET'))r=await h.call(h.login,null,body,req.method(),'https://fixture.invalid/'+u.search);
    else if(u.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;r=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_in:3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
    else if(u.pathname==='/auth/v1/token'){const id=body.refresh_token.replace(/^refresh-/,'');r={status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_in:3600}}}
    else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers});
    else{
      const handlers={'secondcareer-admin-public-intake-links':h.publicIntakeLinks.handleAdminPublicIntakeLinks,'secondcareer-account':h.account.handleAccount,'secondcareer-admin-companies':h.companies.handleAdminCompanies,'secondcareer-admin-projects':h.projects.handleAdminProjects,'secondcareer-admin-company-managers':h.managers.handleAdminCompanyManagers,'secondcareer-company-manager':h.manager.handleCompanyManager,'secondcareer-company-manager-progress':h.managerProgress.handleCompanyManagerProgress,'secondcareer-admin-progress':h.progress.handleAdminProgress,'secondcareer-admin-directory':h.directory.handleAdminDirectory,'secondcareer-assessment':h.assessment};
      const handler=handlers[u.pathname.split('/').at(-1)];if(!handler)throw Error('Unexpected request '+u.pathname);
      r=await h.call(handler,token,body,req.method(),'https://fixture.invalid/'+u.search);
    }
    if(withoutCapability&&u.pathname.endsWith('/secondcareer-account')&&r.data?.profile?.role==='admin')delete r.data.companyManagerEnabled;
    return route.fulfill({status:r.status,headers,body:JSON.stringify(r.data)});
  });
  await page.goto(server.url);return {h,c,b,calls};
}
async function login(page,id='admin01',pw='Fixture-password-123!'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill(pw);await page.getByRole('button',{name:'로그인',exact:true}).click()}
async function detail(page,id){if(await page.getByRole('button',{name:'고객사 목록으로'}).isVisible())await page.getByRole('button',{name:'고객사 목록으로'}).click();await page.locator(`[data-company-id="${id}"]`).getByRole('button',{name:'고객사 설정'}).click();await expect(page.locator('[data-company-target]')).toBeVisible()}
const issueSection=page=>page.locator('[data-manager-section="issue"] summary');
async function issue(page,email='synthetic@example.invalid'){
  await issueSection(page).click();
  await page.getByLabel('담당자 이름',{exact:true}).fill('합성 담당자');await page.getByLabel('담당자 이메일',{exact:true}).fill(email);await page.getByLabel('담당자 연락처',{exact:true}).fill('01000000000');await page.getByRole('button',{name:'담당자 계정 발급',exact:true}).click();await expect(page.getByLabel('발급 임시 비밀번호')).toBeVisible();return page.getByLabel('발급 임시 비밀번호').inputValue();
}

test('admin issues managers once, manages status/access and erases issued secrets on customer/page/logout changes',async({page})=>{
  const browserLogs=[];page.on('console',message=>browserLogs.push(message.text()));page.on('pageerror',error=>browserLogs.push(error.message));
  const {h,c,b}=await setup(page);await login(page);await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();await detail(page,c.id);
  const secret=await issue(page),issued=h.state.tables.company_manager_accounts[0];
  await issueSection(page).click();await expect(page.getByLabel('발급 임시 비밀번호')).toHaveValue(secret);
  await expect(page.locator('[data-manager-issued]')).toContainText('최초 안내문');await expect(page.locator('[data-manager-issued]')).toContainText('entry=company-manager');
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toContain(secret);
  const host=page.locator('[data-company-manager-host]');await expect(host.locator('tbody')).toContainText('synthetic@example.invalid');
  await host.getByRole('button',{name:'계정 정지',exact:true}).click();await expect(host.getByRole('button',{name:'계정 재활성화'})).toBeVisible();expect(issued.status).toBe('suspended');
  await host.getByRole('button',{name:'계정 재활성화'}).click();await expect(host.getByRole('button',{name:'계정 정지',exact:true})).toBeVisible();
  await detail(page,b.id);await host.locator('[data-manager-section="link"] summary').click();await host.getByRole('button',{name:'연결 가능한 기존 담당자 조회'}).click();
  await host.getByRole('button',{name:/synthetic@example\.invalid 연결/}).click();await expect(host.locator('tbody')).toContainText('synthetic@example.invalid');
  await detail(page,c.id);await host.getByRole('button',{name:'담당자 목록 조회'}).click();await expect(host.locator('tbody')).toContainText('synthetic@example.invalid');
  await host.getByRole('button',{name:'접근 해제'}).click();await expect(host.locator('tbody')).not.toContainText('synthetic@example.invalid');
  expect(h.state.tables.company_manager_access.some(a=>a.company_id===b.id&&a.manager_user_id===issued.user_id)).toBe(true);
  const bDuring=await h.call(h.managers.handleAdminCompanyManagers,ids.admin,null,'GET','https://fixture.invalid/?companyId='+b.id);
  expect(bDuring.status).toBe(200);expect(bDuring.data.managers.map(m=>m.id)).toContain(issued.user_id);
  await host.locator('[data-manager-section="link"] summary').click();await host.getByRole('button',{name:'연결 가능한 기존 담당자 조회'}).click();await host.getByRole('button',{name:/synthetic@example\.invalid 연결/}).click();
  await expect(host.locator('tbody')).toContainText('synthetic@example.invalid');await expect(host.getByRole('button',{name:'접근 해제'})).toBeVisible();
  expect(h.state.tables.company_manager_access.some(a=>a.company_id===b.id&&a.manager_user_id===issued.user_id)).toBe(true);
  const bAfter=await h.call(h.managers.handleAdminCompanyManagers,ids.admin,null,'GET','https://fixture.invalid/?companyId='+b.id);
  expect(bAfter.status).toBe(200);expect(bAfter.data.managers.map(m=>m.id)).toContain(issued.user_id);
  await detail(page,b.id);await expect(page.getByLabel('발급 임시 비밀번호')).toHaveCount(0);expect(await page.content()).not.toContain(secret);
  await detail(page,c.id);await page.getByRole('button',{name:'담당자 목록 조회'}).click();await expect(host.locator('tbody tr')).toHaveCount(1);const secondSecret=await issue(page,'second@example.invalid');
  await page.getByRole('link',{name:'운영 대시보드',exact:true}).click();
  expect(await page.content()).not.toContain(secondSecret);
  await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();
  await expect(page.getByLabel('발급 임시 비밀번호')).toHaveCount(0);
  const thirdSecret=await issue(page,'third@example.invalid');
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();await expect(page.locator('#lg-id')).toBeVisible();expect(await page.content()).not.toContain(thirdSecret);
  expect(JSON.stringify(browserLogs)).not.toContain(secret);
});

test('company manager uses existing login/session contract, changes temporary password then sees only allowed names',async({page})=>{
  const {h,c,calls}=await setup(page),r=await h.call(h.managers.handleAdminCompanyManagers,ids.admin,{name:'합성 담당자',email:'portal@example.invalid',phone:'01000000000',requestId:randomUUID()},'POST','https://fixture.invalid/?companyId='+c.id);
  await page.goto(server.url+'?entry=company-manager');await expect(page.getByRole('heading',{name:'고객사 담당자 로그인'})).toBeVisible();
  await login(page,r.data.loginId,r.data.temporaryPassword);await expect(page.getByRole('heading',{name:'최초 비밀번호 변경'})).toBeVisible();await expect(page.getByText(c.name,{exact:true})).toHaveCount(0);
  await page.getByLabel('새 비밀번호 (12~128자)',{exact:true}).fill('Changed-browser-123!');await page.getByLabel('새 비밀번호 확인',{exact:true}).fill('Changed-browser-123!');await page.getByRole('button',{name:'변경하고 고객사 확인'}).click();
  await expect(page.getByRole('heading',{name:'고객사 진단 현황'})).toBeVisible();await expect(page.getByText(c.name,{exact:true})).toBeVisible();
  expect(calls.filter(c=>/secondcareer-assessment|secondcareer-admin-progress|secondcareer-admin-directory|secondcareer-admin-aggregate|secondcareer-admin-report/.test(c.path))).toHaveLength(0);
  await page.reload();await expect(page.getByRole('heading',{name:'고객사 진단 현황'})).toBeVisible();
  h.state.tables.company_manager_accounts[0].status='suspended';await page.getByRole('button',{name:'새로고침'}).click();await expect(page.locator('#lg-id')).toBeVisible();await expect(page.getByText(c.name,{exact:true})).toHaveCount(0);
});

test('issuance DB failures and duplicate requests never show success or repeat a secret',async({page})=>{
  const {h,c}=await setup(page);await login(page);await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();await detail(page,c.id);
  h.state.failManagerComplete=true;await issueSection(page).click();
  for(const [label,value] of [['담당자 이름','합성 담당자'],['담당자 이메일','failure@example.invalid'],['담당자 연락처','01000000000']])await page.getByLabel(label,{exact:true}).fill(value);
  await page.getByRole('button',{name:'담당자 계정 발급',exact:true}).click();await expect(page.getByLabel('발급 임시 비밀번호')).toHaveCount(0);await expect(page.locator('[data-company-manager-host] [role="status"]')).not.toHaveText('처리 중입니다.');
  await page.getByRole('button',{name:'담당자 계정 발급',exact:true}).click();await expect(page.locator('[data-company-manager-host] [role="status"]')).toContainText('이미 발급 요청');expect(h.state.created).toHaveLength(1);
});

test('6-C6 account deletion: hidden until the DB change exists, shows the impact, cancel changes nothing, deleted rows are locked',async({page})=>{
  const {h,c,b}=await setup(page);
  const r=await h.call(h.managers.handleAdminCompanyManagers,ids.admin,{name:'삭제 대상',email:'delete-me@example.invalid',phone:'01000000000',requestId:randomUUID()},'POST','https://fixture.invalid/?companyId='+c.id);
  const account=h.state.tables.company_manager_accounts.find(a=>a.user_id===r.data.managerId)||h.state.tables.company_manager_accounts[0];
  await login(page);await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();await detail(page,c.id);
  const host=page.locator('[data-company-manager-host]');
  await host.getByRole('button',{name:'담당자 목록 조회'}).click();
  await expect(host.locator('tbody')).toContainText('delete-me@example.invalid');
  // DB change not applied: no delete button, a notice instead.
  await expect(host.locator('[data-manager-delete-unavailable]')).toBeVisible();
  await expect(host.getByRole('button',{name:'계정 삭제'})).toHaveCount(0);
  h.state.managerDeleteApplied=true;
  await host.getByRole('button',{name:'담당자 목록 조회'}).click();
  await expect(host.locator('[data-manager-delete-unavailable]')).toHaveCount(0);
  const asked=[];let answer=false;modalOn(page,d=>{asked.push(d.message());answer?d.accept():d.dismiss()});
  await host.getByRole('button',{name:'계정 삭제'}).click();
  await expect(host.locator('[role="status"]')).toContainText('계정 삭제를 취소했습니다');
  expect(asked[0]).toContain('영구적으로 회수');expect(asked[0]).toContain('보존');expect(asked[0]).toContain('계정 정지');
  expect(account.status).toBe('active');expect(h.state.managerDeleteCalls||[]).toHaveLength(0);
  answer=true;
  await host.getByRole('button',{name:'계정 삭제'}).click();
  await expect(host.locator('[role="status"]')).toContainText('담당자 계정을 삭제했습니다');
  expect(account.status).toBe('deleted');
  const row=host.locator('tbody tr',{hasText:'delete-me@example.invalid'});
  await expect(row).toContainText('삭제(접근권한 회수)');
  await expect(row.locator('[data-manager-deleted]')).toHaveText('변경 불가(이력 보존)');
  await expect(row.getByRole('button')).toHaveCount(0);
  // Other companies' manager lists keep working.
  expect((await h.call(h.managers.handleAdminCompanyManagers,ids.admin,null,'GET','https://fixture.invalid/?companyId='+b.id)).status).toBe(200);
  for(const width of [1280,1440,1920]){
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(row).toBeVisible();
  }
  // The deleted account cannot sign in.
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();
  await page.goto(server.url+'?entry=company-manager');await login(page,r.data.loginId,r.data.temporaryPassword);
  await expect(page.locator('#lg-id')).toBeVisible();await expect(page.getByText(c.name,{exact:true})).toHaveCount(0);
});

test('company-manager hold hides the admin controls and blocks the direct login entry',async({page})=>{
  const {h,c,calls}=await setup(page,{enabled:false,realLogin:true});
  await login(page);
  await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();
  await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();
  await detail(page,c.id);
  await expect(page.getByRole('group',{name:'담당 PM 정보'})).toBeVisible();
  await expect(page.getByLabel('PM 이름 *')).toHaveValue('합성 PM');
  await expect(page.getByRole('heading',{name:'프로젝트 관리'})).toBeVisible();
  await expect(page.locator('[data-company-manager-host]')).toHaveCount(0);
  await expect(page.getByText('고객사 담당자 계정 관리',{exact:true})).toHaveCount(0);
  await expect(page.locator('[data-company-status-note]')).not.toContainText('담당자');
  expect(calls.filter(x=>x.path.includes('company-manager'))).toHaveLength(0);
  expect(h.state.tables.company_manager_accounts).toHaveLength(0);
  expect(h.state.tables.company_manager_registration_requests).toHaveLength(0);
  await page.getByRole('button',{name:'로그아웃',exact:true}).click();

  const before=calls.length;
  await page.goto(server.url+'?entry=company-manager');
  await expect(page.getByText('이 접속 경로는 현재 사용할 수 없습니다.')).toBeVisible();
  await expect(page.locator('#lg-id, #company-manager-dashboard')).toHaveCount(0);
  await page.evaluate(()=>window.doLogin());
  expect(calls.slice(before).map(x=>[x.method,x.path,x.search])).toEqual([
    ['GET','/functions/v1/secondcareer-login','?view=company-manager-availability'],
  ]);
  expect(await page.evaluate(()=>JSON.stringify({...sessionStorage,...localStorage}))).not.toMatch(/access_token|refresh-/);
  await page.getByRole('link',{name:'일반 로그인으로 이동'}).click();
  await expect(page.getByLabel('아이디',{exact:true})).toBeVisible();
});

test('an older account response without the flag stays closed and never probes manager APIs',async({page})=>{
  const {c,calls}=await setup(page,{withoutCapability:true});
  await login(page);
  await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();
  await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();
  await detail(page,c.id);
  await expect(page.locator('[data-company-manager-host]')).toHaveCount(0);
  expect(calls.filter(x=>x.path.includes('company-manager'))).toHaveLength(0);
});

test('a server refusal closes an already-open manager section for the session',async({page})=>{
  const {h,c,b,calls}=await setup(page);
  await login(page);
  await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();
  await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();
  await detail(page,c.id);
  const host=page.locator('[data-company-manager-host]');
  await expect(host.getByRole('button',{name:'담당자 목록 조회'})).toBeVisible();
  h.state.managerEnabled=false;
  await host.getByRole('button',{name:'담당자 목록 조회'}).click();
  await expect(host).toHaveCount(0);
  await detail(page,b.id);
  await expect(host).toHaveCount(0);
  expect(calls.filter(x=>x.path.endsWith('/secondcareer-admin-company-managers'))).toHaveLength(1);
});
