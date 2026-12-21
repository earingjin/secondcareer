import {test,expect} from '@playwright/test';
import {modalOnce} from './modal-dialog.mjs';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
let server;
test.beforeAll(async()=>{server=await serve('src')});
test.afterAll(async()=>{await server.close()});
async function open(page,h){
  await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
  await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
    const req=route.request(),u=new URL(req.url()),body=req.postDataJSON(),token=req.headers().authorization?.replace(/^Bearer /,'');
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'}});
    let r;const url='https://fixture.invalid/'+u.search,p=u.pathname,call=fn=>h.call(fn,token,body,req.method(),url);
    if(p.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;r=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
    else if(p==='/auth/v1/token'){const id=body.refresh_token?.replace(/^refresh-/,'');r=h.state.users[id]?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
    else if(p.endsWith('/secondcareer-account'))r=await call(h.account.handleAccount);
    else if(p.endsWith('/secondcareer-admin-public-intake-links'))r=await call(h.publicIntakeLinks.handleAdminPublicIntakeLinks);
    else if(p.endsWith('/secondcareer-admin-progress'))r=await call(h.progress.handleAdminProgress);
    else if(p.endsWith('/secondcareer-admin-directory'))r=await call(h.directory.handleAdminDirectory);
    else if(p.endsWith('/secondcareer-admin-aggregate'))r=await call(h.aggregate.handleAdminAggregate);
    else if(p.endsWith('/secondcareer-admin-companies'))r=await call(h.companies.handleAdminCompanies);
    else if(p.endsWith('/secondcareer-admin-counselors'))r=await call(h.counselors.handleAdminCounselors);
    else if(p.endsWith('/secondcareer-admin-projects'))r=await call(h.projects.handleAdminProjects);
    else if(p==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
    else throw Error('Unexpected path '+p);
    return route.fulfill({status:r.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(r.data)});
  });
  await page.goto(server.url);
}
async function login(page){await page.locator('#lg-id').fill('admin01');await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();await expect(page.getByRole('button',{name:'로그아웃',exact:true})).toBeVisible()}

test('project menu registers an unassigned project; the company menu imports it once and the project center shows the company',async({page})=>{
  const h=harness();
  const company=(await h.call(h.companies.handleAdminCompanies,ids.admin,{name:'합성 가져오기 고객사',start_date:'2026-11-01',end_date:'2027-02-28',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000'},'POST')).data.company;
  await open(page,h);await login(page);
  await page.locator('.admin-sidebar a[href="#admin-projects"]').click();
  const pc=page.locator('#admin-projects');
  await expect(pc.getByRole('heading',{name:'프로젝트 관리'})).toBeVisible();
  await pc.getByRole('button',{name:'프로젝트 등록',exact:true}).click();
  for(const [k,v] of Object.entries({name:'먼저 등록한 사업',start_date:'2027-01-01',end_date:'2027-02-28',pm_name:'프로젝트 PM',pm_email:'project@example.invalid',pm_phone:'010-1111-2222'}))await pc.locator('#pc-'+k).fill(v);
  await pc.locator('#pc-project_type').selectOption('outplacement');
  await pc.getByRole('button',{name:'프로젝트 저장'}).click();
  await expect(pc.locator('[data-pc-message]')).toHaveText('프로젝트를 고객사 미배정 상태로 등록했습니다.');
  expect(h.state.tables.client_projects[0]).toMatchObject({company_id:null,name:'먼저 등록한 사업'});
  await pc.getByRole('button',{name:'프로젝트 목록으로'}).click();
  await expect(pc.getByRole('row',{name:/먼저 등록한 사업/})).toContainText('미배정');
  // company menu: import the unassigned project
  await page.locator('.admin-sidebar a[href="#admin-companies"]').click();
  const cs=page.locator('#admin-companies');
  await cs.locator(`[data-company-id="${company.id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  const host=cs.locator('[data-project-host]');
  await expect(host.getByRole('row',{name:/먼저 등록한 사업/})).toHaveCount(0);
  await host.getByRole('button',{name:'미배정 프로젝트 가져오기'}).click();
  modalOnce(page,dialog=>dialog.accept());
  await host.locator('[data-project-import-list]').getByRole('button',{name:'이 고객사로 가져오기'}).click();
  await expect(host.locator('[data-project-message]')).toContainText('이 고객사로 가져왔습니다');
  await expect(host.getByRole('row',{name:/먼저 등록한 사업/})).toBeVisible();
  expect(h.state.tables.client_projects[0].company_id).toBe(company.id);
  await host.getByRole('button',{name:'미배정 프로젝트 가져오기'}).click();
  await expect(host.locator('[data-project-import-empty]')).toBeVisible();
  // project center now shows the company and no unassigned project
  await page.locator('.admin-sidebar a[href="#admin-projects"]').click();
  await expect(pc.getByRole('row',{name:/먼저 등록한 사업/})).toContainText('합성 가져오기 고객사');
  await pc.locator('#pc-scope').selectOption('unassigned');
  await pc.getByRole('button',{name:'프로젝트 목록 조회'}).click();
  await expect(pc.getByText('조건에 맞는 프로젝트가 없습니다.')).toBeVisible();
});

const proj=(n,i)=>({project_type:'reemployment',name:n,start_date:'2027-01-01',end_date:'2027-02-28',pm_name:'PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000'});

test('menu order, optional first project and continue-registering',async({page})=>{
  const h=harness();await open(page,h);await login(page);
  await expect(page.getByRole('navigation',{name:'운영 업무'}).getByRole('link')).toHaveText(['운영 대시보드','진단 결과 관리','프로젝트 관리','고객사 관리','상담사 관리','진단 링크 관리']);
  // company without a first project
  await page.locator('.admin-sidebar a[href="#admin-companies"]').click();
  const cs=page.locator('#admin-companies');
  await cs.getByRole('button',{name:'고객사 등록',exact:true}).click();
  for(const [k,v] of Object.entries({name:'프로젝트 없는 고객사',start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000'}))await cs.locator(`[data-company-field="${k}"]`).fill(v);
  await cs.getByLabel('최초 프로젝트명').fill('이름만');
  await cs.getByRole('button',{name:'고객사 저장'}).click();
  await expect(cs.locator('[data-company-message]')).toContainText('모두 입력하거나 모두 비워');
  expect(h.state.tables.client_companies).toHaveLength(0);
  await cs.getByLabel('최초 프로젝트명').fill('');
  await cs.getByRole('button',{name:'고객사 저장'}).click();
  await expect(cs.locator('[data-company-message]')).toHaveText('고객사 정보를 저장했습니다.');
  expect(h.state.tables.client_companies).toHaveLength(1);expect(h.state.tables.client_projects).toHaveLength(0);
  // continue registering in the project menu
  await page.locator('.admin-sidebar a[href="#admin-projects"]').click();
  const pc=page.locator('#admin-projects');
  await pc.getByRole('button',{name:'프로젝트 등록',exact:true}).click();
  const fillForm=async name=>{for(const [k,v] of Object.entries({name,start_date:'2027-01-01',end_date:'2027-02-28',pm_name:'PM',pm_email:'pm@example.invalid',pm_phone:'010-1111-2222'}))await pc.locator('#pc-'+k).fill(v);await pc.locator('#pc-project_type').selectOption('reemployment');await pc.getByRole('button',{name:'프로젝트 저장'}).click()};
  await fillForm('첫째');
  await expect(pc.getByRole('button',{name:'계속 등록하기'})).toBeVisible();
  await pc.getByRole('button',{name:'계속 등록하기'}).click();
  await expect(pc.locator('#pc-name')).toHaveValue('');await expect(pc.getByRole('button',{name:'계속 등록하기'})).toHaveCount(0);
  await fillForm('둘째');
  expect(h.state.tables.client_projects.map(p=>p.name)).toEqual(['첫째','둘째']);
});

test('unassigned import searches and pages beyond one page of projects',async({page})=>{
  const h=harness();
  const company=(await h.call(h.companies.handleAdminCompanies,ids.admin,{name:'합성 고객사',start_date:'2026-11-01',end_date:'2027-02-28',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000'},'POST')).data.company;
  for(let i=1;i<=55;i++)await h.call(h.projects.handleAdminProjects,ids.admin,proj(i===55?'찾을 사업':'사업 '+String(i).padStart(2,'0')),'POST');
  await open(page,h);await login(page);
  await page.locator('.admin-sidebar a[href="#admin-companies"]').click();
  const cs=page.locator('#admin-companies');
  await cs.locator(`[data-company-id="${company.id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  const host=cs.locator('[data-project-host]');
  await host.getByRole('button',{name:'미배정 프로젝트 가져오기'}).click();
  const imp=host.locator('[data-project-import]');
  await expect(imp.locator('[data-project-import-page]')).toHaveText('1 / 3페이지 · 총 55개');
  await imp.getByRole('button',{name:'다음'}).click();await imp.getByRole('button',{name:'다음'}).click();
  await expect(imp.locator('[data-project-import-page]')).toHaveText('3 / 3페이지 · 총 55개');
  await expect(imp.locator('[data-project-import-list] tbody tr')).toHaveCount(15);
  await imp.getByLabel('프로젝트명 검색').fill('찾을');await imp.getByRole('button',{name:'검색',exact:true}).click();
  await expect(imp.locator('[data-project-import-page]')).toHaveText('1 / 1페이지 · 총 1개');
  modalOnce(page,dialog=>dialog.accept());
  await imp.getByRole('button',{name:'이 고객사로 가져오기'}).click();
  await expect(host.locator('[data-project-message]')).toContainText('이 고객사로 가져왔습니다');
  expect(h.state.tables.client_projects.filter(p=>p.company_id===company.id).map(p=>p.name)).toEqual(['찾을 사업']);
});

test('entering the diagnosis result menu reloads the directory once and keeps the filter',async({page})=>{
  const h=harness();let calls=0;
  page.on('request',r=>{if(r.method()==='GET'&&r.url().includes('secondcareer-admin-directory'))calls++});
  await open(page,h);await login(page);
  await expect.poll(()=>calls).toBeGreaterThan(0);
  const before=calls;
  await page.locator('.admin-sidebar a[href="#admin-directory"]').click();
  await expect.poll(()=>calls).toBe(before+1);
  await page.locator('.admin-sidebar a[href="#admin-projects"]').click();
  await page.locator('.admin-sidebar a[href="#admin-directory"]').click();
  await expect.poll(()=>calls).toBe(before+2);
});
