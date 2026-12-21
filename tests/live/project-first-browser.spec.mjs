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
