import {test,expect} from '@playwright/test';
import {modalOn,modalOnce} from './modal-dialog.mjs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
let server;test.beforeAll(async()=>{server=await serve(process.env.COUNSELOR_TEST_ROOT||'src')});test.afterAll(async()=>{await server.close()});
async function setup(page){
  const h=harness();h.state.managerEnabled=true;h.state.counselorEnabled=true;const calls=[];
  const fields={start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'합성 PM',pm_email:'pm@example.invalid',pm_phone:'01000000000'};
  const c=(await h.call(h.companies.handleAdminCompanies,ids.admin,{...fields,name:'허용 고객사'})).data.company;
  const b=(await h.call(h.companies.handleAdminCompanies,ids.admin,{...fields,name:'추가 고객사'})).data.company;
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
  await page.goto(server.url);return {h,c,b,calls};
}
async function login(page,id='admin01',pw='Fixture-password-123!'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill(pw);await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01')await page.locator('a[href="#admin-counselors"]').click()}

const tabTo=(page,name)=>page.getByRole('button',{name,exact:true}).click();   // STEP 3: registration forms live in their own tabs
async function issueForm(page,id='new_counselor'){
  await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('합성 상담사');await page.getByLabel('로그인 아이디',{exact:true}).fill(id);
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
}

test('live admin issues counselor, company-wide assignment controls are absent, first login changes password',async({page},testInfo)=>{
  const {h,c}=await setup(page);await login(page);
  await page.getByRole('button',{name:'새로고침',exact:true}).click();await tabTo(page,'개별 등록');
  const viewport=page.viewportSize();
  for(const width of [1280,1440,1920,375]){
    await page.setViewportSize({width,height:900});
    const section=page.locator('#admin-counselors');
    await section.getByRole('button',{name:'개별 등록',exact:true}).click({trial:true});
    await section.getByLabel('상담사 이름',{exact:true}).scrollIntoViewIfNeeded();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if(width===1440||width===375)await page.screenshot({path:testInfo.outputPath(`counselors-${width}.png`)});
  }
  await page.setViewportSize(viewport);
  await issueForm(page);
  // D6-06: the issue result shows no password; only the explicit lookup does, one counselor at a time
  const issued=page.locator('[data-counselor-issued]');await expect(issued).toBeVisible();await expect(issued.locator('code')).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  const id=h.state.tables.user_profiles.find(p=>p.display_name==='합성 상담사').user_id;
  await tabTo(page,'계정 목록');
  await expect(page.locator('#admin-counselors tbody')).toContainText('new_counselor');
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('배정 후보를 갱신했습니다');
  await expect(page.locator('#admin-counselors tbody tr').filter({hasText:'new_counselor'})).toContainText('조회 가능');
  await tabTo(page,'개별 등록');
  await issued.getByRole('button',{name:'임시 비밀번호 조회'}).click();
  const shown=page.locator('[data-temp-password]');await expect(shown).toBeVisible();const pw=await shown.locator('code').innerText();expect(pw).toMatch(/^Aa1!/);
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toContain(pw);
  await shown.getByRole('button',{name:'비밀번호 숨기기'}).click();await expect(shown).toHaveCount(0);await expect(page.locator('body')).not.toContainText(pw);
  await issued.getByRole('button',{name:'닫기'}).click();await expect(issued).toHaveCount(0);
  await page.getByRole('link',{name:'진단 결과 관리',exact:true}).click();
  await page.getByRole('button',{name:'관리',exact:true}).first().click();
  await expect(page.getByLabel('상담사 선택').locator('option').filter({hasText:'합성'})).not.toHaveCount(0);
  await page.getByRole('button',{name:'닫기',exact:true}).click();
  await page.locator('a[href="#admin-companies"]').click();await page.getByRole('button',{name:'고객사 목록 조회',exact:true}).click();
  await page.locator(`[data-company-id="${c.id}"]`).getByRole('button',{name:'고객사 설정'}).click();
  await expect(page.locator('[data-company-assignments], #company-counselor')).toHaveCount(0);
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();await login(page,'new_counselor',pw);
  await expect(page.locator('#new-password')).toBeVisible();await expect(page.locator('#admin-counselors')).toHaveCount(0);
  await page.locator('#new-password').fill('Changed-password-123!');await page.locator('#confirm-password').fill('Changed-password-123!');
  await page.locator('#new-password').evaluate(el=>el.form.requestSubmit());
  await expect(page.locator('#new-password')).toHaveCount(0);await expect(page.getByRole('heading',{name:/내담자/}).first()).toBeVisible();
  expect(h.signIn('new_counselor','Changed-password-123!')?.id).toBe(id);
});

test('issued password survives a failed assignment candidate refresh',async({page})=>{
  const {h,calls}=await setup(page);await login(page);
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  h.state.failReadsOf='client_projects';
  await issueForm(page);
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('등록했습니다. 목록 일부를 갱신하지 못했습니다');
  await expect(page.locator('[data-counselor-issued]').getByRole('button',{name:'임시 비밀번호 조회'})).toBeVisible();
  await tabTo(page,'계정 목록');await expect(page.locator('#admin-counselors tbody')).toContainText('new_counselor');
  expect(calls.filter(c=>c.path.endsWith('secondcareer-admin-counselors')&&c.body)).toHaveLength(1);
});

test('duplicate rejection permits correction; ambiguous outcome locks issuance and exposes request identifier only',async({page})=>{
  const {h,calls}=await setup(page);await login(page);
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await issueForm(page,'consult01');
  await expect(page.locator('#admin-counselors')).toContainText('이미 사용 중인');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeEnabled();
  h.state.failCreate=true;await page.getByLabel('로그인 아이디',{exact:true}).fill('unknown_counselor');await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect(page.locator('#admin-counselors')).toContainText('확인용 요청 ID');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeDisabled();
  await tabTo(page,'계정 목록');await page.getByRole('button',{name:'새로고침',exact:true}).click();await tabTo(page,'개별 등록');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeDisabled();
  expect(calls.filter(c=>c.path.endsWith('secondcareer-admin-counselors')&&c.body)).toHaveLength(2);expect(h.state.created).toHaveLength(0);
});

test('disabled feature lists counselors without offering creation; failed/malformed response cannot trigger reissue',async({page})=>{
  const {h}=await setup(page);h.state.counselorEnabled=false;await login(page);
  await expect(page.locator('#admin-counselors tbody')).toContainText('consult01');await tabTo(page,'개별 등록');await expect(page.locator('[data-counselor-form]')).toHaveCount(0);await tabTo(page,'계정 목록');
  h.state.counselorEnabled=true;
  await page.route('**/secondcareer-admin-counselors',async route=>{
    if(route.request().method()==='POST')return route.fulfill({status:201,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:'{}'});
    return route.fallback();
  });
  await page.getByRole('button',{name:'새로고침',exact:true}).click();
  await issueForm(page);await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeDisabled();await expect(page.locator('[data-counselor-issued]')).toHaveCount(0);
});

// STEP 3-B-2 (A-05): status management UI and counselor-side revocation.
test('admin suspends and deletes a counselor; deleted accounts leave the default list and keep reassignment marks',async({page})=>{
  const {h,calls}=await setup(page);h.state.lifecycleEnabled=true;await login(page);
  const section=page.locator('#admin-counselors'),row=()=>section.locator('tbody tr').filter({hasText:'consult01'});
  await section.getByRole('button',{name:'새로고침',exact:true}).click();
  await expect(row()).toContainText('활성');
  await row().getByRole('button',{name:'비활성화'}).click();
  await expect(section.getByRole('status')).toContainText('상담사 계정 상태를 변경했습니다.');
  await expect(row()).toContainText('비활성');await expect(row().getByRole('button',{name:'재활성화'})).toBeVisible();
  let prompt='';modalOnce(page,d=>{prompt=d.message();d.dismiss()});
  await row().getByRole('button',{name:'삭제'}).click();
  await expect.poll(()=>prompt).toContain('배정된 내담자가 1명');expect(prompt).toContain('다른 상담사에게 재배정');expect(h.state.tables.counselor_access_events).toHaveLength(1);
  modalOnce(page,d=>d.accept());await row().getByRole('button',{name:'삭제'}).click();
  await expect(section.getByRole('status')).toContainText('상담사 계정 상태를 변경했습니다.');await expect(row()).toHaveCount(0);
  await section.locator('[data-counselor-filter]').selectOption('deleted');
  await expect(row()).toContainText('삭제');await expect(row().getByRole('button',{name:/활성화|삭제/})).toHaveCount(0);
  await row().getByRole('button',{name:'변경 이력'}).click();
  const modal=page.locator('dialog[data-counselor-modal="history"]');
  await expect(modal).toBeVisible();await expect(modal.locator('h3')).toContainText('최근 변경 이력');
  await expect(modal.locator('tbody tr')).toHaveCount(2);await expect(modal.locator('tbody tr').nth(0)).toContainText('비활성 → 삭제');await expect(modal.locator('tbody tr').nth(1)).toContainText('활성 → 비활성');
  await expect(modal.locator('thead')).toContainText('변경 일시');await expect(section.locator('[data-counselor-history-view]')).toHaveCount(0);   // never rendered under the table
  await page.keyboard.press('Escape');await expect(page.locator('dialog[data-counselor-modal]')).toHaveCount(0);
  await expect(row().getByRole('button',{name:'변경 이력'})).toBeFocused();
  await row().getByRole('button',{name:'변경 이력'}).click();await modal.getByRole('button',{name:'닫기',exact:true}).click();await expect(page.locator('dialog[data-counselor-modal]')).toHaveCount(0);
  const patches=calls.filter(c=>c.path.endsWith('secondcareer-admin-counselors')&&c.body?.status);
  expect(patches.map(c=>c.body.status)).toEqual(['suspended','deleted']);
  await page.getByRole('link',{name:'진단 결과 관리',exact:true}).click();
  await expect(page.locator('#admin-directory')).toContainText('(재배정 필요)');
  await page.getByRole('button',{name:'관리',exact:true}).first().click();
  const select=page.getByLabel('상담사 선택');
  await expect(select.locator('option',{hasText:'(재배정 필요)'})).toHaveAttribute('disabled','');
  await expect(select.locator('option:not([disabled])')).toHaveText(['미배정']);
  expect(h.state.tables.participants.find(p=>p.id==='existing-participant').counselor_user_id).toBe(ids.counselor);
});

test('deletion checks zero assignments and blocks deletion if the count cannot be read',async({page})=>{
  const {h,calls}=await setup(page);h.state.lifecycleEnabled=true;
  h.state.tables.participants[0].counselor_user_id=null;
  await login(page);
  const section=page.locator('#admin-counselors'),row=section.locator('tbody tr').filter({hasText:'consult01'});
  await section.getByRole('button',{name:'새로고침',exact:true}).click();
  let prompt='';modalOnce(page,d=>{prompt=d.message();d.dismiss()});
  await row.getByRole('button',{name:'삭제'}).click();
  await expect.poll(()=>prompt).toContain('현재 배정된 내담자가 없습니다');
  expect(calls.filter(c=>c.body?.status==='deleted')).toHaveLength(0);
  h.state.failReadsOf='participants';
  await row.getByRole('button',{name:'삭제'}).click();
  await expect(section.getByRole('status')).not.toBeEmpty();
  expect(calls.filter(c=>c.body?.status==='deleted')).toHaveLength(0);
});

test('a revoked counselor session is cleared from the screen with a revocation message',async({page})=>{
  const {h}=await setup(page);h.state.lifecycleEnabled=true;await login(page,'consult01');
  await expect(page.getByRole('heading',{name:/내담자/}).first()).toBeVisible();
  const expected=h.state.tables.user_profiles.find(p=>p.user_id===ids.counselor).counselor_status_updated_at;
  expect((await h.call(h.counselors.handleAdminCounselors,ids.admin,{counselorId:ids.counselor,status:'suspended',expectedUpdatedAt:expected,requestId:randomUUID()},'PATCH')).status).toBe(200);
  await page.reload();
  await expect(page.getByText('상담사 접근권한이 종료되었습니다')).toBeVisible();
  await expect(page.locator('#lg-id')).toBeVisible();await expect(page.getByText('기존참여자')).toHaveCount(0);
});

test('admin reissues a temporary password: confirmation, lookup on request, same account, old session cleared',async({page})=>{
  const {h,calls}=await setup(page);h.state.lifecycleEnabled=true;await login(page);
  const section=page.locator('#admin-counselors'),row=()=>section.locator('tbody tr').filter({hasText:'consult01'});
  await section.getByRole('button',{name:'새로고침',exact:true}).click();
  const button=row().getByRole('button',{name:'임시비밀번호 재발급'});await expect(button).toBeVisible();
  // declining the confirmation sends nothing
  let prompt='';modalOnce(page,d=>{prompt=d.message();d.dismiss()});
  await button.click();await expect.poll(()=>prompt).toContain('즉시 사용할 수 없게');
  expect(prompt).toContain('조회 버튼으로만');expect(prompt).toContain('내담자 배정과 이력은 유지');
  expect(calls.filter(c=>c.path.endsWith('secondcareer-admin-counselors')&&c.body?.requestId&&!c.body.name)).toHaveLength(0);
  modalOnce(page,d=>d.accept());await button.click();
  const issued=section.locator('[data-counselor-issued]');
  await expect(issued).toContainText('임시 비밀번호 재발급 완료');await expect(issued).toContainText('consult01');
  await expect(issued.locator('code')).toHaveCount(0);
  await expect(issued).toContainText('이전 비밀번호와 기존 로그인 세션은 더 이상 사용할 수 없습니다');
  await issued.getByRole('button',{name:'임시 비밀번호 조회'}).click();
  const shown=page.locator('[data-temp-password]');await expect(shown).toBeVisible();
  const pw=(await shown.locator('code').textContent())||'';expect(pw).toMatch(/^Aa1!/);
  expect(h.signIn('consult01',pw)?.id).toBe(ids.counselor);expect(h.signIn('consult01','Fixture-password-123!')).toBeNull();
  // the password is not kept in browser storage, and disappears when hidden
  expect(await page.evaluate(p=>JSON.stringify([...Object.entries(localStorage),...Object.entries(sessionStorage)]).includes(p),pw)).toBe(false);
  await shown.getByRole('button',{name:'비밀번호 숨기기'}).click();await expect(shown).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(pw);
  // suspended accounts offer no reissue
  await row().getByRole('button',{name:'비활성화'}).click();await expect(row()).toContainText('비활성');
  await expect(row().getByRole('button',{name:/임시비밀번호 재발급|재발급 결과 확인/})).toHaveCount(0);
});

test('an unclear reissue outcome is not repeated automatically; the same request is re-checked by hand',async({page})=>{
  const {h,calls}=await setup(page);h.state.lifecycleEnabled=true;await login(page);
  const section=page.locator('#admin-counselors'),row=()=>section.locator('tbody tr').filter({hasText:'consult01'});
  await section.getByRole('button',{name:'새로고침',exact:true}).click();
  const puts=()=>calls.filter(c=>c.body?.counselorId&&c.body?.requestId&&!c.body.status&&!c.body.name);
  h.state.failUpdate=true;
  modalOnce(page,d=>d.accept());await row().getByRole('button',{name:'임시비밀번호 재발급'}).click();
  await expect(section.getByRole('status')).toContainText('자동으로 반복하지 않습니다');
  await expect(section.locator('[data-counselor-issued]')).toHaveCount(0);
  await page.waitForTimeout(400);expect(puts()).toHaveLength(1);
  const key=puts()[0].body.requestId;
  // the button now re-checks the same request instead of starting a new one
  await expect(row().getByRole('button',{name:'재발급 결과 확인'})).toBeVisible();
  h.state.failUpdate=false;
  modalOnce(page,d=>d.accept());await row().getByRole('button',{name:'재발급 결과 확인'}).click();
  await expect(section.locator('[data-counselor-issued]')).toContainText('임시 비밀번호 재발급 완료');
  expect(puts()).toHaveLength(2);expect(puts()[1].body.requestId).toBe(key);
  // an already processed request cannot be shown again and the next click starts a new request
  await section.locator('[data-counselor-issued] [data-counselor-hide]').click();
  await expect(row().getByRole('button',{name:'임시비밀번호 재발급'})).toBeVisible();
});

// STEP 2: the list loads on a real menu entry; the login helper above already clicks the menu link.
const listCalls=calls=>calls.filter(c=>c.path.endsWith('secondcareer-admin-counselors')&&!c.body);
test('entering the counselor menu loads the list once without a click; other menus and re-entry behave',async({page})=>{
  const {calls}=await setup(page);await login(page);
  const section=page.locator('#admin-counselors');
  await expect(section.locator('tbody')).toContainText('consult01');
  expect(listCalls(calls)).toHaveLength(1);
  await page.locator('a[href="#admin-assessment-url"]').click();await page.waitForTimeout(300);
  expect(listCalls(calls)).toHaveLength(1);          // hidden menu: no call
  await page.locator('a[href="#admin-counselors"]').click();await expect(section.locator('tbody')).toContainText('consult01');
  expect(listCalls(calls)).toHaveLength(2);          // a new entry loads again
  await section.getByRole('button',{name:'새로고침',exact:true}).click();await expect(section.locator('tbody')).toContainText('consult01');
  expect(listCalls(calls)).toHaveLength(3);          // manual refresh keeps working
  await expect(section.getByRole('button',{name:'상담사 목록 조회'})).toHaveCount(0);
});

test('a failed automatic load can be retried with refresh',async({page})=>{
  const {}=await setup(page);let fail=true;
  await page.route('**/secondcareer-admin-counselors*',r=>{
    if(fail&&r.request().method()==='GET'){fail=false;return r.fulfill({status:500,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:'{"error":"FAILED"}'})}
    return r.fallback();
  });
  await login(page);
  const section=page.locator('#admin-counselors');
  await expect(section.locator('[role="status"]')).not.toHaveText('');await expect(section.locator('tbody')).toHaveCount(0);
  await section.getByRole('button',{name:'새로고침',exact:true}).click();
  await expect(section.locator('tbody')).toContainText('consult01');
});
