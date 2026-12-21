// D6-06 screen: temporary passwords appear only on request, one at a time, and leave the screen and memory when the context changes.
import {test,expect} from '@playwright/test';
import {modalOn,modalOnce} from './modal-dialog.mjs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
let server;test.beforeAll(async()=>{server=await serve(process.env.COUNSELOR_TEST_ROOT||'src')});test.afterAll(async()=>{await server.close()});
async function setup(page){
  const h=harness();h.state.managerEnabled=true;h.state.counselorEnabled=true;const calls=[];
    await page.route('**/main.js',r=>r.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
  await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
    const req=route.request(),u=new URL(req.url()),body=req.postDataJSON(),token=req.headers().authorization?.replace(/^Bearer /,'');
    const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,PATCH,PUT,OPTIONS','Content-Type':'application/json'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    calls.push({path:u.pathname,body});let r;
    if(u.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;r=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_in:3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
    else if(u.pathname==='/auth/v1/token'){const id=body.refresh_token.replace(/^refresh-/,'');r={status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_in:3600}}}
    else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers});
    else{
      const handlers={'secondcareer-admin-public-intake-links':h.publicIntakeLinks.handleAdminPublicIntakeLinks,'secondcareer-admin-counselors':h.counselors.handleAdminCounselors,'secondcareer-account':h.account.handleAccount,'secondcareer-admin-companies':h.companies.handleAdminCompanies,'secondcareer-admin-projects':h.projects.handleAdminProjects,'secondcareer-admin-company-managers':h.managers.handleAdminCompanyManagers,'secondcareer-company-manager':h.manager.handleCompanyManager,'secondcareer-company-manager-progress':h.managerProgress.handleCompanyManagerProgress,'secondcareer-admin-progress':h.progress.handleAdminProgress,'secondcareer-admin-directory':h.directory.handleAdminDirectory,'secondcareer-assessment':h.assessment};
      const handler=handlers[u.pathname.split('/').at(-1)];if(!handler)throw Error('Unexpected request '+u.pathname);
      r=await h.call(handler,token,body,req.method(),'https://fixture.invalid/'+u.search);
    }
    return route.fulfill({status:r.status,headers,body:JSON.stringify(r.data)});
  });
  await page.goto(server.url);return {h,calls};
}
async function login(page,id='admin01',pw='Fixture-password-123!'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill(pw);await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01')await page.locator('a[href="#admin-counselors"]').click()}

const handler=h=>h.counselors.handleAdminCounselors;
const mk=async(h,name,loginId)=>(await h.call(handler(h),ids.admin,{name,loginId,requestId:randomUUID()})).data.counselorId;
const section=page=>page.locator('#admin-counselors');
const rowOf=(page,text)=>section(page).locator('tbody tr').filter({hasText:text});
const panel=page=>page.locator('[data-temp-password]');
const tabTo=(page,name)=>page.getByRole('button',{name,exact:true}).click();   // STEP 3: registration forms live in their own tabs
async function open(page){await section(page).getByRole('button',{name:'새로고침',exact:true}).click();await expect(section(page).locator('tbody')).toBeVisible()}
const reveals=calls=>calls.filter(c=>c.body?.action==='temp-password');

test('states are listed without any password; lookup is by click, one counselor at a time, copyable and hideable',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write']);
  const {h,calls}=await setup(page);h.state.lifecycleEnabled=true;
  await mk(h,'첫째 상담사','first_counselor');await mk(h,'둘째 상담사','second_counselor');
  await login(page);await open(page);
  await expect(page.locator('code')).toHaveCount(0);
  await expect(rowOf(page,'consult01')).toContainText('임시 비밀번호 미보관');await expect(rowOf(page,'consult01').locator('[data-temp-show]')).toHaveCount(0);   // existing account: no ciphertext yet
  await expect(rowOf(page,'first_counselor')).toContainText('조회 가능');
  expect(reveals(calls)).toHaveLength(0);
  await rowOf(page,'first_counselor').locator('[data-temp-show]').click();
  await expect(panel(page)).toContainText('첫째 상담사');const first=await panel(page).locator('code').innerText();expect(first).toMatch(/^Aa1!/);
  expect(h.signIn('first_counselor',first)).toBeTruthy();
  // the lookup is a PATCH with a body: no identifier or password in any URL
  expect(reveals(calls)).toHaveLength(1);expect(reveals(calls)[0].path).toBe('/functions/v1/secondcareer-admin-counselors');
  expect(await page.evaluate(()=>location.href)).not.toContain(first);
  await rowOf(page,'second_counselor').locator('[data-temp-show]').dispatchEvent('click');
  await expect(panel(page)).toContainText('둘째 상담사');await expect(page.locator('code')).toHaveCount(1);
  await expect(page.locator('body')).not.toContainText(first);
  const second=await panel(page).locator('code').innerText();expect(second).not.toBe(first);
  expect(await page.evaluate(p=>JSON.stringify([...Object.entries(localStorage),...Object.entries(sessionStorage)]).includes(p),second)).toBe(false);
  await panel(page).getByRole('button',{name:'복사'}).click();
  await expect(section(page).getByRole('status')).toContainText('복사했습니다');
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(second);
  await panel(page).getByRole('button',{name:'비밀번호 숨기기'}).click();
  await expect(panel(page)).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain(second);
  // every lookup is on record: who, which counselor, result - and no password
  expect(h.state.tables.counselor_temp_password_events.map(e=>e.result)).toEqual(['revealed','revealed']);
  expect(JSON.stringify(h.state.tables.counselor_temp_password_events)).not.toContain(second);
});

test('the password leaves the screen when the context changes: list reload, status change, navigation, logout, next login',async({page})=>{
  const {h}=await setup(page);h.state.lifecycleEnabled=true;modalOn(page,d=>d.accept());
  const id=await mk(h,'이동 상담사','moving_counselor');
  await login(page);await open(page);
  const show=async()=>{await rowOf(page,'moving_counselor').locator('[data-temp-show]').click();await expect(panel(page)).toBeVisible();return panel(page).locator('code').innerText()};
  let pw=await show();
  await section(page).getByRole('button',{name:'새로고침',exact:true}).dispatchEvent('click');
  await expect(panel(page)).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain(pw);
  pw=await show();
  await rowOf(page,'moving_counselor').getByRole('button',{name:'비활성화'}).dispatchEvent('click');
  await expect(rowOf(page,'moving_counselor')).toContainText('비활성(조회 불가)');await expect(panel(page)).toHaveCount(0);
  await expect(rowOf(page,'moving_counselor').locator('[data-temp-show]')).toHaveCount(0);
  await rowOf(page,'moving_counselor').getByRole('button',{name:'재활성화'}).click();await expect(rowOf(page,'moving_counselor')).toContainText('조회 가능');
  pw=await show();
  await page.evaluate(()=>window.nav('admin'));
  await expect(page.locator('code')).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain(pw);
  await page.locator('a[href="#admin-counselors"]').click();await open(page);await expect(page.locator('code')).toHaveCount(0);
  pw=await show();
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().dispatchEvent('click');await expect(page.locator('#lg-id')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain(pw);
  await login(page);await open(page);await expect(panel(page)).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  expect(await page.evaluate(()=>document.body.innerText)).not.toContain(pw);
  expect(h.signIn('moving_counselor',pw)?.id).toBe(id);   // still valid on the server: only the screen forgot it
});

test('a lookup that is still on its way when the screen changes never shows its answer',async({page})=>{
  const {h,calls}=await setup(page);
  await mk(h,'지연 상담사','late_counselor');
  await login(page);await open(page);
  for(const leave of ['reload-list','navigate','logout']){
    let release;const gate=new Promise(r=>{release=r});let held=0;
    const hold=async route=>{const b=route.request().postDataJSON();if(b?.action==='temp-password'){held++;await gate}return route.fallback()};
    await page.route('**/secondcareer-admin-counselors',hold);
    await rowOf(page,'late_counselor').locator('[data-temp-show]').click();
    await expect.poll(()=>held).toBe(1);
    // while the lookup runs the lookup buttons are locked
    await expect(rowOf(page,'late_counselor').locator('[data-temp-show]')).toBeDisabled();
    if(leave==='reload-list')await section(page).getByRole('button',{name:'새로고침',exact:true}).click();
    else if(leave==='navigate')await page.evaluate(()=>window.nav('admin'));
    else await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();
    release();await page.waitForTimeout(500);
    await expect(page.locator('code')).toHaveCount(0);await expect(panel(page)).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toMatch(/Aa1![A-Za-z0-9_-]{20}/);
    await page.unroute('**/secondcareer-admin-counselors',hold);
    if(leave==='navigate'){await page.locator('a[href="#admin-counselors"]').click();await open(page)}
    if(leave==='logout'){await login(page);await open(page)}
  }
  expect(reveals(calls)).toHaveLength(3);                       // each lookup reached the server and was recorded; none reached the screen
  expect(h.state.tables.counselor_temp_password_events).toHaveLength(3);
});

test('after the counselor changed the password the lookup says so and the row closes; a missing setup hides the feature',async({page})=>{
  const {h}=await setup(page);h.state.lifecycleEnabled=true;
  const id=await mk(h,'변경 상담사','changing_counselor');
  await login(page);await open(page);
  await expect(rowOf(page,'changing_counselor')).toContainText('조회 가능');
  expect((await h.call(h.account.handleAccount,id,{action:'change-password',password:'Changed-password-123!'})).status).toBe(200);   // behind the screen's back
  await rowOf(page,'changing_counselor').locator('[data-temp-show]').click();
  await expect(section(page).getByRole('status')).toContainText('직접 변경');
  await expect(rowOf(page,'changing_counselor')).toContainText('변경 완료');await expect(rowOf(page,'changing_counselor').locator('[data-temp-show]')).toHaveCount(0);
  await expect(page.locator('code')).toHaveCount(0);
  // setup missing (no key): list works, issuing and reissue are not offered, the reason is shown
  h.state.vaultKeys.V1=undefined;
  await section(page).getByRole('button',{name:'새로고침',exact:true}).click();
  await expect(rowOf(page,'consult01')).toBeVisible();
  await tabTo(page,'개별 등록');await expect(page.locator('[data-temp-unavailable]')).toContainText('임시 비밀번호 보관 설정');
  await expect(page.locator('[data-counselor-form]')).toHaveCount(0);await tabTo(page,'계정 목록');await expect(page.locator('[data-counselor-reissue]')).toHaveCount(0);await expect(page.locator('[data-temp-show]')).toHaveCount(0);
});

test('issuing shows no password; a failed storage step is reported as "reissue required" and a reissue repairs it',async({page})=>{
  const {h}=await setup(page);h.state.lifecycleEnabled=true;modalOn(page,d=>d.accept());
  await login(page);await open(page);
  h.state.failTempRpc='secondcareer_store_counselor_temp_password_v1';
  await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('보관실패');await page.getByLabel('로그인 아이디',{exact:true}).fill('store_failure');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  const issued=page.locator('[data-counselor-issued]');await expect(issued).toBeVisible();
  await expect(issued).toContainText('보관하지 못했습니다');await expect(issued.locator('[data-temp-show]')).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  await tabTo(page,'계정 목록');await expect(rowOf(page,'store_failure')).toContainText('임시 비밀번호 미보관');
  h.state.failTempRpc=null;
  await rowOf(page,'store_failure').getByRole('button',{name:'임시비밀번호 재발급'}).click();
  await expect(page.locator('[data-counselor-issued]')).toContainText('임시 비밀번호 재발급 완료');await expect(page.locator('code')).toHaveCount(0);
  await expect(rowOf(page,'store_failure')).toContainText('조회 가능');
  await rowOf(page,'store_failure').locator('[data-temp-show]').click();await expect(panel(page).locator('code')).toBeVisible();
  // an unconfigured server refuses before creating anything and the form stays usable for a correction
  await panel(page).getByRole('button',{name:'비밀번호 숨기기'}).click();
  h.state.vaultVersion=undefined;
  await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('설정없음');await page.getByLabel('로그인 아이디',{exact:true}).fill('no_setup_user');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect(section(page).getByRole('status')).toContainText('보관 설정');
  expect(h.state.created.map(u=>u.email).length).toBe(1);      // only the earlier account
});

const dialogs=page=>page.locator('dialog[data-counselor-modal]');
test('detail dialogs: password and edit open as one dialog, never under the table; Escape clears the password and returns focus',async({page})=>{
  const {h,calls}=await setup(page);h.state.lifecycleEnabled=true;
  await mk(h,'첫째 상담사','first_counselor');await mk(h,'둘째 상담사','second_counselor');
  await login(page);await open(page);
  const shownBtn=name=>rowOf(page,name).locator('[data-temp-show]');
  await shownBtn('first_counselor').click();
  await expect(dialogs(page)).toHaveCount(1);await expect(dialogs(page)).toHaveAttribute('data-counselor-modal','password');
  await expect(dialogs(page).locator('h3')).toContainText('첫째 상담사');await expect(dialogs(page)).toContainText('first_counselor');
  await expect(section(page).locator('[data-temp-password]')).toHaveCount(0);   // not rendered under the table
  const first=await dialogs(page).locator('code').innerText();
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain(first);
  await expect(shownBtn('first_counselor')).toBeFocused();
  // another counselor: nothing of the previous one remains
  await shownBtn('second_counselor').click();
  await expect(dialogs(page)).toHaveCount(1);await expect(dialogs(page).locator('h3')).toContainText('둘째 상담사');
  await expect(page.locator('body')).not.toContainText(first);await expect(page.locator('body')).not.toContainText('첫째 상담사 · 임시');
  await dialogs(page).getByRole('button',{name:'비밀번호 숨기기'}).click();await expect(dialogs(page)).toHaveCount(0);
  await expect(shownBtn('second_counselor')).toBeFocused();
  expect(reveals(calls)).toHaveLength(2);   // closing never calls the server again

  // edit dialog: fields stacked, invalid input keeps the dialog open with the existing error text, cancel/Escape closes without a write
  const writes=()=>calls.filter(c=>c.body?.action==='profile').length;
  const before=writes();
  await rowOf(page,'first_counselor').getByRole('button',{name:'정보 수정'}).click();
  await expect(dialogs(page)).toHaveAttribute('data-counselor-modal','edit');await expect(section(page).locator('[data-counselor-edit-form]')).toHaveCount(0);
  const boxes=await dialogs(page).locator('input').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().top));
  expect(boxes.length).toBe(3);expect(boxes[0]<boxes[1]&&boxes[1]<boxes[2]).toBe(true);
  await dialogs(page).getByLabel('이메일',{exact:true}).fill('not-an-email');
  await dialogs(page).getByRole('button',{name:'저장',exact:true}).click();
  await expect(dialogs(page)).toHaveCount(1);await expect(dialogs(page)).toContainText('이름·연락처·이메일을 확인해 주세요.');
  expect(writes()).toBe(before);
  await dialogs(page).getByRole('button',{name:'취소',exact:true}).click();await expect(dialogs(page)).toHaveCount(0);
  await expect(rowOf(page,'first_counselor').getByRole('button',{name:'정보 수정'})).toBeFocused();
  await rowOf(page,'first_counselor').getByRole('button',{name:'정보 수정'}).click();await page.keyboard.press('Escape');await expect(dialogs(page)).toHaveCount(0);
  expect(writes()).toBe(before);
  // leaving the screen with a dialog open removes it
  await shownBtn('first_counselor').click();await expect(dialogs(page)).toHaveCount(1);
  await page.evaluate(()=>window.nav('admin'));await expect(dialogs(page)).toHaveCount(0);
});

test('edit dialog: a valid save writes once and closes; the list is refreshed',async({page})=>{
  const {h,calls}=await setup(page);await mk(h,'수정 상담사','edit_counselor');
  await login(page);await open(page);
  await rowOf(page,'edit_counselor').getByRole('button',{name:'정보 수정'}).click();
  await dialogs(page).getByLabel('이름',{exact:true}).fill('수정됨');
  await dialogs(page).getByRole('button',{name:'저장',exact:true}).click();
  await expect(dialogs(page)).toHaveCount(0);await expect(rowOf(page,'edit_counselor')).toContainText('수정됨');
  expect(calls.filter(c=>c.body?.action==='profile')).toHaveLength(1);
});

test('every detail dialog has a close (×) button that closes it like Escape does',async({page})=>{
  const {h,calls}=await setup(page);await mk(h,'닫기 상담사','close_counselor');
  await login(page);await open(page);
  const x=()=>dialogs(page).getByRole('button',{name:'창 닫기'});
  await rowOf(page,'close_counselor').locator('[data-temp-show]').click();await expect(dialogs(page)).toHaveCount(1);
  await x().click();await expect(dialogs(page)).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  await expect(rowOf(page,'close_counselor').locator('[data-temp-show]')).toBeFocused();
  await rowOf(page,'close_counselor').getByRole('button',{name:'정보 수정'}).click();await x().click();await expect(dialogs(page)).toHaveCount(0);
  await rowOf(page,'close_counselor').getByRole('button',{name:'변경 이력'}).click();await expect(dialogs(page)).toHaveCount(1);await x().click();await expect(dialogs(page)).toHaveCount(0);
  expect(calls.filter(c=>c.body?.action==='profile')).toHaveLength(0);
});
