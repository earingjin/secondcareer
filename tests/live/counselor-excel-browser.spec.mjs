import {test,expect} from '@playwright/test';
import {modalOn,modalOnce} from './modal-dialog.mjs';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {buildXlsx,routeXlsx,withSheetXml,patchDirectory,withExtraEntries} from './xlsx-support.mjs';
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
  await routeXlsx(page);await page.goto(server.url);return {h,c,b,calls};
}
async function login(page,id='admin01',pw='Fixture-password-123!'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill(pw);await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01')await page.locator('a[href="#admin-counselors"]').click()}

const file=(buffer,name='상담사.xlsx')=>({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer});
const HEAD=['이름','연락처','이메일'];
const bulk=page=>page.locator('[data-counselor-bulk]');
async function pick(page,buffer,name){await bulk(page).locator('[data-bulk-file]').setInputFiles(file(buffer,name))}
const rowOf=(page,line)=>bulk(page).locator('[data-bulk-row]').nth(line);
const tabTo=(page,name)=>page.getByRole('button',{name,exact:true}).click();   // STEP 3: the list loads on menu entry; the forms live in their own tabs
async function open(page){await tabTo(page,'엑셀 일괄등록');await expect(bulk(page)).toBeVisible()}
const accept=page=>modalOn(page,d=>d.accept());
const detailsOf=(h,name)=>{const p=h.state.tables.user_profiles.find(x=>x.display_name===name);return p&&h.state.tables.counselor_details.find(d=>d.user_id===p.user_id)};

test('excel: 정상 파일을 읽어 미리보기·개인정보 저장·일회성 비밀번호까지 처리한다',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await open(page);
  const sent=[];page.on('request',r=>{if(r.method()!=='GET'&&r.url().includes('supabase'))sent.push(r.postData()||'')});
  await pick(page,await buildXlsx([{name:'명단',rows:[HEAD,['김합성','010-1234-5678','Kim@Example.invalid'],['이이름',null,null],['박공통',{f:'A1&B1',v:'010 2222 3333'},'park@example.invalid']]}]));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(3);
  // The formula cell is read as its stored result and must be confirmed before it is issued.
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 2명 · 수정 필요 0명 · 확인 필요 1명');
  await expect(rowOf(page,2)).toContainText('수식');
  await bulk(page).locator('[data-bulk-confirm]').check();
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 3명');
  await expect(rowOf(page,0).locator('[data-bulk-field="phone"]')).toHaveValue('01012345678');
  await expect(rowOf(page,0).locator('[data-bulk-field="email"]')).toHaveValue('kim@example.invalid');
  const ids=await bulk(page).locator('[data-bulk-field="loginId"]').evaluateAll(l=>l.map(x=>x.value));
  expect(new Set(ids).size).toBe(3);for(const id of ids){expect(id).toMatch(/^[a-z0-9][a-z0-9_-]{5,31}$/);expect(id).not.toMatch(/kim|park|0101234|합성/i)}
  await bulk(page).locator('[data-bulk-run]').click();
  const res=page.locator('[data-bulk-results]');await expect(res).toBeVisible();
  await expect(res.locator('tbody tr')).toHaveCount(3);
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('배정 후보를 갱신했습니다');
  // D6-06: the results hold no password. One lookup at a time shows one password; the next lookup replaces it.
  await expect(res.locator('code')).toHaveCount(0);await expect(page.locator('code')).toHaveCount(0);
  await res.locator('[data-temp-show]').nth(0).click();
  const shown=page.locator('[data-temp-password]');await expect(shown).toBeVisible();await expect(page.locator('code')).toHaveCount(1);
  const first=await shown.locator('code').innerText();expect(first.length).toBeGreaterThanOrEqual(12);
  await res.locator('[data-temp-show]').nth(1).dispatchEvent('click');
  await expect(page.locator('code')).toHaveCount(1);await expect.poll(()=>shown.locator('code').innerText()).not.toBe(first);
  await expect(page.locator('body')).not.toContainText(first);
  await shown.getByRole('button',{name:'비밀번호 숨기기'}).click();await expect(page.locator('code')).toHaveCount(0);
  expect(detailsOf(h,'김합성')).toMatchObject({phone:'01012345678',contact_email:'kim@example.invalid'});
  expect(detailsOf(h,'이이름')).toBeUndefined();
  expect(detailsOf(h,'박공통')).toMatchObject({phone:'01022223333'});
  await tabTo(page,'계정 목록');await expect(page.locator('#admin-counselors tbody').first()).toContainText('01012345678');await tabTo(page,'엑셀 일괄등록');
  // The workbook is read locally: no request body carries it, and the looked-up passwords stay out of storage.
  expect(sent.some(b=>b.includes('Aa1!'))).toBe(false);
  expect(sent.some(b=>b.includes('PK\u0003\u0004')||b.includes('sheet1.xml'))).toBe(false);
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toContain(first);
  const posts=calls.filter(c=>c.path.endsWith('/secondcareer-admin-counselors')&&c.body?.requestId);
  expect(posts).toHaveLength(3);expect(new Set(posts.map(p=>p.body.requestId)).size).toBe(3);
  expect(posts[1].body).not.toHaveProperty('phone');expect(posts[1].body).not.toHaveProperty('email');
  await res.getByRole('button',{name:'결과 닫기'}).click();await expect(res).toHaveCount(0);
});

test('excel: 열 직접 지정·시트 선택·제목 행 없음',async({page})=>{
  const {}=await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'빈 시트',rows:[[null]]},{name:'명단',rows:[['A','B','C'],['최직접','x',"c@example.invalid"]]},{name:'다른',rows:[HEAD,['정다른','01011112222','d@example.invalid']]}]));
  // first non-empty sheet is chosen, headers are unknown so nothing is mapped yet
  await expect(bulk(page).locator('[data-bulk-error]')).toContainText('이름 열');
  await bulk(page).locator('[data-bulk-map="name"]').selectOption('0');
  await bulk(page).locator('[data-bulk-map="email"]').selectOption('2');
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(1);
  await expect(rowOf(page,0).locator('[data-bulk-field="name"]')).toHaveValue('최직접');
  await bulk(page).locator('[data-bulk-sheet]').selectOption('2');
  await expect(rowOf(page,0).locator('[data-bulk-field="name"]')).toHaveValue('정다른');
  await expect(rowOf(page,0).locator('[data-bulk-field="phone"]')).toHaveValue('01011112222');
  await bulk(page).locator('[data-bulk-header]').uncheck();
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(0);
});

test('excel: 빈 파일·손상 파일·확장자·용량·100명 초과를 거절한다',async({page})=>{
  const {calls}=await setup(page);accept(page);await login(page);await open(page);
  const err=bulk(page).locator('[data-bulk-error]');
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD]}]));await expect(err).toContainText('등록할 행이 없습니다');
  await pick(page,Buffer.from('not a workbook at all'));await expect(err).toContainText('.xlsx');
  await pick(page,Buffer.concat([Buffer.from('PK\u0003\u0004'),Buffer.from('garbage garbage garbage')]));await expect(err).toContainText('올바른 .xlsx 파일이 아니거나');
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['가나다']]}]),'명단.csv');await expect(err).toContainText('.xlsx');
  await pick(page,Buffer.alloc(1024*1024+1,1),'크다.xlsx');await expect(err).toContainText('1MB');
  await pick(page,Buffer.alloc(0),'비었다.xlsx');await expect(err).toBeVisible();
  const many=[HEAD];for(let i=0;i<101;i++)many.push(['사람'+i,null,null]);
  await pick(page,await buildXlsx([{name:'s',rows:many}]));await expect(err).toContainText('최대 100명');
  const hundred=[HEAD];for(let i=0;i<100;i++)hundred.push(['사람'+i,null,null]);
  await pick(page,await buildXlsx([{name:'s',rows:hundred}]));await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(100);
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(0);
});

test('excel: 중복·형식 오류·숫자 연락처·선택 항목 처리',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,
    ['동명이인','01011110000','same@example.invalid'],
    ['동명이인','01011110000','other@example.invalid'],
    ['형식오류','12','bad-email'],
    ['숫자폰',1033334444,null],
    ['날짜셀',null,null],
    [{e:'#DIV/0!'},null,null]]}]));
  const status=l=>bulk(page).locator(`[data-bulk-status="${l}"]`);
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(6);
  const ids=await bulk(page).locator('[data-bulk-row]').evaluateAll(r=>r.map(x=>x.dataset.bulkRow));
  await expect(status(ids[0])).toContainText('확인 필요');           // phone shared with the next row
  await expect(status(ids[1])).toContainText('확인 필요');
  await expect(status(ids[2])).toContainText('수정 필요');           // bad phone/email: blocked, not confirmable
  await expect(status(ids[3])).toContainText('앞자리 0');            // numeric phone lost its leading zero: warn, never auto-fix
  await expect(status(ids[5])).toContainText('오류 값');              // an error cell is never skipped as blank: it is blocked until typed in
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 1명');
  // same names are fine; unconfirmed warnings and blocked rows are not issued
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results] tbody tr')).toHaveCount(1);
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(1);
  expect(calls.filter(c=>c.body?.requestId)[0].body.name).toBe('날짜셀');
  // confirm the duplicate-phone pair and fix the blocked row, then issue the rest
  const first=bulk(page).locator(`[data-bulk-row="${ids[0]}"]`);
  await bulk(page).locator(`[data-bulk-row="${ids[0]}"] [data-bulk-confirm]`).check();
  await bulk(page).locator(`[data-bulk-row="${ids[1]}"] [data-bulk-confirm]`).check();
  await bulk(page).locator(`[data-bulk-row="${ids[2]}"] [data-bulk-field="phone"]`).fill('02-345-6789');
  await bulk(page).locator(`[data-bulk-row="${ids[2]}"] [data-bulk-field="email"]`).fill('ok@example.invalid');
  await bulk(page).locator(`[data-bulk-row="${ids[3]}"] [data-bulk-field="phone"]`).fill('010-3333-4444');
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 4명');
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results] tbody tr')).toHaveCount(5);
  expect(detailsOf(h,'숫자폰').phone).toBe('01033334444');
  void first;
});

test('excel: 확정 거절은 해당 행만 실패시키고 계속하며, 불명확한 응답은 즉시 중단하고 재시도하지 않는다',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['첫째',null,null],['둘째',null,null],['셋째',null,null],['넷째',null,null]]}]));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(4);
  const inputs=bulk(page).locator('[data-bulk-field="loginId"]');
  await inputs.nth(1).fill('admin01');                                // the server reports an ID that is already taken
  const third=(await inputs.nth(2).inputValue()),attempts=[];
  await page.route('**/secondcareer-admin-counselors',async route=>{
    const b=route.request().postDataJSON();
    if(b?.requestId)attempts.push(b.name);
    if(b?.loginId===third)return route.abort('failed');           // answer lost: the account may exist
    return route.fallback();
  });
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('불명확');
  const rows=bulk(page).locator('[data-bulk-row]');
  await expect(rows.nth(0)).toContainText('발급 완료');
  await expect(rows.nth(1)).toContainText('발급 실패');
  await expect(rows.nth(2)).toContainText('결과 불명확');
  await expect(rows.nth(3)).toContainText('발급 대기');
  await expect(bulk(page).locator('[data-bulk-run]')).toBeDisabled();
  await expect(page.locator('[data-bulk-results] tbody tr')).toHaveCount(1);
  const sent=calls.filter(c=>c.body?.requestId);
  expect(sent.map(c=>c.body.name)).toEqual(['첫째','둘째']);       // answered requests; the lost one never reached the handler
  expect(attempts).toEqual(['첫째','둘째','셋째']);                 // the fourth row was never sent, nothing was repeated
  await page.waitForTimeout(300);expect(attempts).toHaveLength(3);
  expect(h.state.tables.user_profiles.some(p=>p.display_name==='넷째')).toBe(false);
});

test('excel: 실행 버튼을 연속 클릭해도 한 번만 발급한다',async({page})=>{
  const {calls}=await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['연타일',null,null],['연타이',null,null]]}]));
  const run=bulk(page).locator('[data-bulk-run]');
  await run.evaluate(b=>{b.click();b.click();b.click()});
  await expect(page.locator('[data-bulk-results] tbody tr')).toHaveCount(2);
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(2);
});

test('excel: 취소하면 발급하지 않고, 서버 설정이 꺼져 있으면 화면이 없다',async({page})=>{
  const {h,calls}=await setup(page);
  modalOnce(page,d=>d.dismiss());await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['취소',null,null]]}]));
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(1);
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(0);
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();
  h.state.counselorEnabled=false;await login(page);
  await tabTo(page,'개별 등록');
  await expect(page.locator('#admin-counselors')).toContainText('서버 설정과 DB 검증 후');
  await tabTo(page,'엑셀 일괄등록');await expect(page.locator('#admin-counselors')).toContainText('서버 설정과 DB 검증 후');
  await expect(page.locator('[data-counselor-bulk]')).toHaveCount(0);
  await expect(page.locator('[data-counselor-edit]')).toHaveCount(0);
});

test('excel: 로그아웃하면 비밀번호·개인정보가 사라진다',async({page})=>{
  await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['로그아웃','01000001111',null]]}]));
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results]')).toBeVisible();await expect(page.locator('code')).toHaveCount(0);
  await page.locator('[data-bulk-results] [data-temp-show]').first().click();
  await expect(page.locator('[data-temp-password] code')).toBeVisible();
  const password=await page.locator('[data-temp-password] code').innerText();
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().dispatchEvent('click');
  await expect(page.locator('#lg-id')).toBeVisible();
  const html=await page.evaluate(()=>document.documentElement.outerHTML);
  expect(html).not.toContain(password);expect(html).not.toContain('01000001111');expect(html).not.toContain('로그아웃</td>');
  await login(page);await open(page);
  await expect(page.locator('[data-bulk-results]')).toHaveCount(0);
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.body.innerText)).not.toContain(password);
});

test('개별 등록은 연락처·이메일(선택)을 함께 저장하고 아이디 자동 생성을 지원한다',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('개별등록');
  await page.getByRole('button',{name:'아이디 자동 생성'}).click();
  const login_=await page.getByLabel('로그인 아이디',{exact:true}).inputValue();expect(login_).toMatch(/^c[a-z0-9]{11}$/);
  await page.getByLabel('연락처 (선택)').fill('010 5555 6666');await page.getByLabel('이메일 (선택)').fill('Solo@Example.invalid');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect(page.locator('[data-counselor-issued]')).toBeVisible();
  expect(detailsOf(h,'개별등록')).toMatchObject({phone:'01055556666',contact_email:'solo@example.invalid'});
  expect(calls.find(c=>c.body?.requestId).body).toMatchObject({phone:'01055556666',email:'solo@example.invalid'});
  await tabTo(page,'계정 목록');await expect(page.locator('#admin-counselors tbody')).toContainText('solo@example.invalid');
  await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('입력오류');await page.getByLabel('로그인 아이디',{exact:true}).fill('typo_user');await page.getByLabel('이메일 (선택)').fill('not-an-email');
  const before=calls.filter(c=>c.body?.requestId).length;
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('확인해 주세요');
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(before);
});

test('기본정보 수정: 이름·연락처·이메일을 고치고, 동시 변경은 충돌로 알린다',async({page})=>{
  const {h}=await setup(page);accept(page);await login(page);await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('수정대상');await page.getByLabel('로그인 아이디',{exact:true}).fill('edit_target');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();await expect(page.locator('[data-counselor-issued]')).toBeVisible();
  await tabTo(page,'계정 목록');
  const row=page.locator('#admin-counselors tbody tr',{hasText:'edit_target'});
  await row.getByRole('button',{name:'정보 수정'}).click();
  await page.getByLabel('이름',{exact:true}).fill('수정완료');await page.getByLabel('연락처',{exact:true}).fill('02-123-4567');await page.getByLabel('이메일',{exact:true}).fill('Edit@Example.invalid');
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await expect(page.locator('#admin-counselors tbody')).toContainText('수정완료');
  await expect(page.locator('#admin-counselors tbody')).toContainText('021234567');
  expect(detailsOf(h,'수정완료')).toMatchObject({phone:'021234567',contact_email:'edit@example.invalid'});
  // another administrator changes the phone after this one opened the form
  await page.locator('#admin-counselors tbody tr',{hasText:'edit_target'}).getByRole('button',{name:'정보 수정'}).click();
  detailsOf(h,'수정완료').phone='029999999';
  await page.getByLabel('이름',{exact:true}).fill('충돌시도');
  await page.getByRole('button',{name:'저장',exact:true}).click();
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('다른 변경이 먼저 저장되었습니다');
  await expect(page.locator('#admin-counselors tbody')).toContainText('029999999');
  expect(h.state.tables.user_profiles.some(p=>p.display_name==='충돌시도')).toBe(false);
});

// ---- 6-C 보완: Web Worker 분리, 압축 해제·크기 제한, 수식·오류 셀, 오래된 비동기 응답, 발급 중 화면 이동 ----
const spyWorkers=async page=>{
  await page.addInitScript(()=>{
    const Real=window.Worker,st=window.setTimeout;window.__workers=[];window.__delayFirst=0;window.__silent=false;
    window.setTimeout=(fn,ms,...rest)=>st(fn,ms===15000?300:ms,...rest);      // the read time limit (15 s) is shortened for the test
    window.Worker=class extends Real{
      constructor(...args){
        super(...args);const i=window.__workers.length,terminate=this.terminate.bind(this),silent=window.__silent;window.__workers.push({terminated:false});
        Object.defineProperty(this,'terminate',{value:()=>{window.__workers[i].terminated=true;terminate()}});
        Object.defineProperty(this,'onmessage',{set:fn=>{this.__fn=fn},get:()=>this.__fn});
        if(silent){const post=this.postMessage.bind(this);Object.defineProperty(this,'postMessage',{value:()=>{void post}})}   // a worker that never answers
        this.addEventListener('message',e=>{const run=()=>this.__fn&&this.__fn(e);i===0&&window.__delayFirst?st(run,window.__delayFirst):run()});
      }
    };
  });
};
const workers=page=>page.evaluate(()=>window.__workers.map(w=>w.terminated));
const zeros=n=>' '.repeat(n);

test('worker: 선언보다 큰 압축 해제·너무 큰 부분·항목 수·변조된 헤더는 파서에 닿기 전에 거절한다',async({page})=>{
  await setup(page);accept(page);await login(page);await open(page);
  const err=bulk(page).locator('[data-bulk-error]'),base=()=>buildXlsx([{name:'s',rows:[HEAD,['가나다',null,null]]}]);
  // 1) the part is larger than the per-part limit even though it compresses to a few KB
  await pick(page,await withSheetXml(await base(),1,x=>x.replace('</sheetData>',zeros(9*1024*1024)+'</sheetData>')));
  await expect(err).toContainText('압축을 풀면 너무 큰');
  // 2) the directory declares a tiny size but the stream inflates to megabytes: stopped while streaming
  const lying=patchDirectory(await withSheetXml(await base(),1,x=>x.replace('</sheetData>',zeros(3*1024*1024)+'</sheetData>')),'xl/worksheets/sheet1.xml',(b,i)=>b.writeUInt32LE(2000,i+24));
  await pick(page,lying);await expect(err).toContainText('압축을 풀면 너무 큰');
  // 3) a part that is not declared bigger but inflates to a different size, encryption flag, zip64 marker, too many entries
  await pick(page,patchDirectory(await base(),'xl/worksheets/sheet1.xml',(b,i)=>b.writeUInt32LE(b.readUInt32LE(i+24)+5,i+24)));await expect(err).toContainText('올바른 .xlsx 파일이 아니거나');
  await pick(page,patchDirectory(await base(),'xl/workbook.xml',(b,i)=>b.writeUInt16LE(b.readUInt16LE(i+8)|1,i+8)));await expect(err).toContainText('올바른 .xlsx 파일이 아니거나');
  await pick(page,patchDirectory(await base(),'xl/workbook.xml',(b,i)=>b.writeUInt32LE(0xffffffff,i+24)));await expect(err).toContainText('올바른 .xlsx 파일이 아니거나');
  await pick(page,await withExtraEntries(await base(),205));await expect(err).toContainText('압축을 풀면 너무 큰');
  // the unchanged file still reads (the checks do not break normal files)
  await pick(page,await base());await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(1);
});

test('worker: 아주 큰 행·열 번호는 파서가 메모리를 잡기 전에 막고, 나머지 시트는 계속 쓸 수 있다',async({page})=>{
  await setup(page);accept(page);await login(page);await open(page);
  const err=bulk(page).locator('[data-bulk-error]');
  const one=()=>buildXlsx([{name:'s',rows:[HEAD,['가나다',null,null]]}]);
  await pick(page,await withSheetXml(await one(),1,x=>x.replace('</sheetData>','<row r="1048576"><c r="A1048576" t="inlineStr"><is><t>끝</t></is></c></row></sheetData>')));
  await expect(err).toContainText('행이 너무 많습니다');
  await pick(page,await withSheetXml(await one(),1,x=>x.replace('</row></sheetData>','<c r="XFD2" t="inlineStr"><is><t>끝</t></is></c></row></sheetData>')));
  await expect(err).toContainText('열이 너무 많습니다');
  // A workbook with one good sheet and one oversized sheet: the good sheet is usable, the other is marked unusable.
  const two=await buildXlsx([{name:'정상',rows:[HEAD,['정상인',null,null]]},{name:'거대',rows:[HEAD,['큰사람',null,null]]}]);
  await pick(page,await withSheetXml(two,2,x=>x.replace('</sheetData>','<row r="2000"><c r="A2000" t="inlineStr"><is><t>끝</t></is></c></row></sheetData>')));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(1);
  await expect(bulk(page).locator('[data-bulk-sheet] option').nth(1)).toContainText('사용 불가');
  await expect(bulk(page).locator('[data-bulk-sheet] option').nth(1)).toHaveAttribute('disabled','');
});

test('worker: 수식·오류 셀은 확인 또는 직접 입력 전에는 발급되지 않는다',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,
    [{f:'"가"&"나"',v:'수식이름'},{f:'A2',v:'01011112222'},null],
    ['오류연락',{e:'#REF!'},'err@example.invalid'],
    ['정상인','01033334444',null]]}]));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(3);
  await expect(rowOf(page,0)).toContainText('수식');await expect(rowOf(page,1)).toContainText('오류 값');
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 1명 · 수정 필요 1명 · 확인 필요 1명');
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results] tbody tr')).toHaveCount(1);
  expect(calls.filter(c=>c.body?.requestId).map(c=>c.body.name)).toEqual(['정상인']);    // formula row unconfirmed, error row blocked
  // Typing a value over the error cell is the correction; the formula row needs the explicit confirmation.
  await bulk(page).locator(`[data-bulk-row] [data-bulk-field="phone"]`).nth(1).fill('02-111-2222');
  await bulk(page).locator('[data-bulk-confirm]').first().check();
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 2명');
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results] tbody tr')).toHaveCount(3);
  expect(h.state.created).toHaveLength(3);
});

test('worker: 새 파일을 고르면 이전 읽기는 중단되고 이전 결과는 화면을 덮어쓰지 않는다',async({page})=>{
  await spyWorkers(page);await setup(page);accept(page);await login(page);await open(page);
  await page.evaluate(()=>{window.__delayFirst=1500});               // the first worker answers late
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['옛파일사람',null,null]]}]));
  await expect.poll(()=>page.evaluate(()=>window.__workers.length)).toBe(1);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['새파일사람',null,null]]}]));
  await expect(rowOf(page,0).locator('[data-bulk-field="name"]')).toHaveValue('새파일사람');
  await page.waitForTimeout(1800);
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(1);
  await expect(rowOf(page,0).locator('[data-bulk-field="name"]')).toHaveValue('새파일사람');
  expect(await page.evaluate(()=>document.body.innerHTML)).not.toContain('옛파일사람');
  expect((await workers(page))[0]).toBe(true);                       // the older worker was terminated, not just ignored
  await expect.poll(async()=>(await workers(page)).every(Boolean)).toBe(true);   // and a finished job leaves no worker behind
});

test('worker: 응답이 없는 읽기는 시간 제한에서 실제로 중단하고, 화면 이동·읽기 취소·로그아웃에도 중단한다',async({page})=>{
  await spyWorkers(page);await setup(page);accept(page);await login(page);await open(page);
  await page.evaluate(()=>{window.__silent=true});
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['시간초과',null,null]]}]));
  await expect(bulk(page).locator('[data-bulk-error]')).toContainText('시간이 너무 오래');
  expect(await workers(page)).toEqual([true]);
  // leaving the screen while a read is running
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['이동중',null,null]]}]));
  await expect(bulk(page).getByText('파일을 읽고 있습니다')).toBeVisible();
  await page.evaluate(()=>window.nav('admin'));
  await expect.poll(async()=>(await workers(page))[1]).toBe(true);
  await page.waitForTimeout(500);
  await open(page);await expect(bulk(page).getByText('파일을 읽고 있습니다')).toHaveCount(0);
  await expect(bulk(page).locator('[data-bulk-error],[data-bulk-row]')).toHaveCount(0);
  // the cancel button
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['취소읽기',null,null]]}]));
  await bulk(page).getByRole('button',{name:'읽기 취소'}).click();
  await expect.poll(async()=>(await workers(page))[2]).toBe(true);
  await expect(bulk(page).locator('[data-bulk-error],[data-bulk-row]')).toHaveCount(0);
  // logout
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['로그아웃중',null,null]]}]));
  await expect(bulk(page).getByText('파일을 읽고 있습니다')).toBeVisible();
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();
  await expect.poll(async()=>(await workers(page))[3]).toBe(true);
  await expect(page.locator('#lg-id')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain('로그아웃중');
});

test('발급 중 화면을 벗어나면 추가 발급을 멈추고, 늦게 온 응답의 비밀번호는 버리며 요청 ID로 확인하게 한다',async({page})=>{
  const {h}=await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['이동일','01077770001','a@example.invalid'],['이동이','01077770002',null],['이동삼','01077770003',null]]}]));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(3);
  let release;const gate=new Promise(r=>{release=r}),attempts=[];
  await page.route('**/secondcareer-admin-counselors',async route=>{
    const b=route.request().postDataJSON();
    if(b?.requestId){attempts.push(b);if(attempts.length===1)await gate}
    return route.fallback();
  });
  await bulk(page).locator('[data-bulk-run]').click();
  await expect.poll(()=>attempts.length).toBe(1);
  await page.evaluate(()=>window.nav('admin'));                        // leave while the first request is on its way
  release();
  await expect(page.locator('[data-counselor-left]')).toContainText('계정이 만들어졌습니다');
  await page.waitForTimeout(400);
  expect(attempts).toHaveLength(1);                                     // no further row was sent
  expect(h.state.created).toHaveLength(1);
  const left=page.locator('[data-counselor-left]');
  await expect(left).toContainText(attempts[0].requestId);await expect(left).toContainText(attempts[0].loginId);
  const html=await page.evaluate(()=>document.documentElement.outerHTML);
  for(const secret of ['01077770001','a@example.invalid','이동일','이동이','이동삼'])expect(html).not.toContain(secret);
  await expect(page.locator('code')).toHaveCount(0);await expect(page.locator('[data-bulk-results]')).toHaveCount(0);
  await expect(page.locator('[data-bulk-row]')).toHaveCount(0);
  // until acknowledged no new issue request is possible
  await open(page);
  await expect(page.locator('[data-bulk-file]')).toBeDisabled();
  await tabTo(page,'개별 등록');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeDisabled();
  await tabTo(page,'계정 목록');await page.getByRole('button',{name:'새로고침',exact:true}).click();await expect(page.locator('#admin-counselors tbody').first()).toContainText(attempts[0].loginId);   // the account is in the list
  await left.getByRole('button',{name:'확인했습니다'}).click();
  await expect(left).toHaveCount(0);
  await tabTo(page,'개별 등록');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeEnabled();
});

test('발급 중 화면을 벗어났는데 응답이 확정 거절이면 차단을 풀고, 응답이 끝내 없으면 확인 전까지 막는다',async({page})=>{
  const {h}=await setup(page);accept(page);await login(page);await tabTo(page,'개별 등록');
  const fill=async(name,id)=>{await page.getByLabel('상담사 이름',{exact:true}).fill(name);await page.getByLabel('로그인 아이디',{exact:true}).fill(id);await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click()};
  let release;const gate=new Promise(r=>{release=r});let n=0;
  await page.route('**/secondcareer-admin-counselors',async route=>{
    const b=route.request().postDataJSON();
    if(b?.requestId){n++;if(n===1){await gate;return route.fulfill({status:409,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({error:'LOGIN_ID_UNAVAILABLE'})})}
      if(n===2)return route.abort('failed')}
    return route.fallback();
  });
  await fill('거절대상','admin01');
  await expect.poll(()=>n).toBe(1);
  await page.evaluate(()=>window.nav('admin'));
  await expect(page.locator('[data-counselor-left]')).toContainText('응답을 기다리는 중');
  release();
  await expect(page.locator('[data-counselor-left]')).toHaveCount(0);   // definitely refused: nothing was created, the block is lifted
  expect(h.state.created).toHaveLength(0);
  await tabTo(page,'개별 등록');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeEnabled();
  // the second request loses its answer: unclear, so the screen stays blocked until the administrator confirms
  await fill('불명확','unclear_user');
  await expect.poll(()=>n).toBe(2);
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('불명확');
  await page.evaluate(()=>window.nav('admin'));
  // The request had already ended unclear before leaving: the existing request-id block stays until the page is reloaded.
  await expect(page.locator('#admin-counselors')).toContainText('처리 결과 확인 전 다시 발급하지 마세요');
  await tabTo(page,'개별 등록');await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeDisabled();
});

// STEP 3: list / single registration / Excel registration are separate tabs over one state.
const listGets=calls=>calls.filter(c=>c.path.endsWith('/secondcareer-admin-counselors')&&!c.body);
const tabOn=(page,name)=>expect(page.getByRole('button',{name,exact:true})).toHaveAttribute('aria-pressed','true');
test('tabs: the list is the default and loads on entry; each tab shows only its own function; switching never reloads',async({page})=>{
  const {calls}=await setup(page);await login(page);
  const sec=page.locator('#admin-counselors');
  await tabOn(page,'계정 목록');await expect(sec.locator('tbody')).toContainText('consult01');
  expect(listGets(calls)).toHaveLength(1);
  await expect(sec.locator('[data-counselor-form]')).toHaveCount(0);await expect(sec.locator('[data-counselor-bulk]')).toHaveCount(0);
  await expect(sec.getByRole('button',{name:'새로고침',exact:true})).toBeVisible();
  await tabTo(page,'개별 등록');await tabOn(page,'개별 등록');
  await expect(sec.locator('[data-counselor-form]')).toBeVisible();await expect(sec.locator('table')).toHaveCount(0);await expect(sec.locator('[data-counselor-bulk]')).toHaveCount(0);
  await tabTo(page,'엑셀 일괄등록');await tabOn(page,'엑셀 일괄등록');
  await expect(sec.locator('[data-counselor-bulk]')).toBeVisible();await expect(sec.locator('[data-counselor-form]')).toHaveCount(0);await expect(sec.locator('table')).toHaveCount(0);
  await tabTo(page,'계정 목록');await expect(sec.locator('tbody')).toContainText('consult01');
  expect(listGets(calls)).toHaveLength(1);
  await page.locator('a[href="#admin-assessment-url"]').click();await page.locator('a[href="#admin-counselors"]').click();
  await tabOn(page,'계정 목록');await expect.poll(()=>listGets(calls).length).toBe(2);   // a new menu entry opens on the list and loads it again
});

test('tabs: typed values and the Excel preview survive a tab switch; a shown temporary password does not',async({page})=>{
  await setup(page);accept(page);await login(page);
  const sec=page.locator('#admin-counselors');
  await tabTo(page,'개별 등록');
  await page.getByLabel('상담사 이름',{exact:true}).fill('작성중');await page.getByLabel('로그인 아이디',{exact:true}).fill('typing_user');
  await tabTo(page,'엑셀 일괄등록');
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['미리보기일','01011112222',null],['미리보기이',null,null]]}]));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(2);
  await tabTo(page,'계정 목록');await tabTo(page,'개별 등록');
  await expect(page.getByLabel('상담사 이름',{exact:true})).toHaveValue('작성중');await expect(page.getByLabel('로그인 아이디',{exact:true})).toHaveValue('typing_user');
  await tabTo(page,'엑셀 일괄등록');await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(2);
  // issue one row, look its password up, then leave the tab: the password is gone from the page
  await bulk(page).locator('[data-bulk-row]').nth(1).locator('[data-bulk-include]').uncheck();
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results]')).toBeVisible();
  await page.locator('[data-bulk-results] [data-temp-show]').first().click();
  await expect(page.locator('[data-temp-password] code')).toBeVisible();
  const password=await page.locator('[data-temp-password] code').innerText();
  await page.getByRole('button',{name:'계정 목록',exact:true}).dispatchEvent('click');
  await expect(page.locator('[data-temp-password]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.outerHTML)).not.toContain(password);
  await tabTo(page,'엑셀 일괄등록');await expect(page.locator('[data-temp-password]')).toHaveCount(0);await expect(page.locator('[data-bulk-results]')).toBeVisible();   // the result list stays, the password does not
  await expect(sec).not.toContainText(password);
});

test('tabs: while a registration request is running the tabs are locked, so nothing is sent twice and the result is kept',async({page})=>{
  const {h}=await setup(page);accept(page);await login(page);
  await tabTo(page,'개별 등록');
  let release;const gate=new Promise(r=>{release=r}),attempts=[];
  await page.route('**/secondcareer-admin-counselors',async route=>{
    const b=route.request().postDataJSON();
    if(b?.requestId){attempts.push(b);await gate}
    return route.fallback();
  });
  await page.getByLabel('상담사 이름',{exact:true}).fill('처리중');await page.getByLabel('로그인 아이디',{exact:true}).fill('busy_user');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect.poll(()=>attempts.length).toBe(1);
  for(const name of ['계정 목록','개별 등록','엑셀 일괄등록'])await expect(page.getByRole('button',{name,exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'상담사 계정 등록',exact:true})).toBeDisabled();
  release();
  await expect(page.locator('[data-counselor-issued]')).toBeVisible();
  expect(attempts).toHaveLength(1);expect(h.state.created).toHaveLength(1);
  await tabTo(page,'계정 목록');await expect(page.locator('#admin-counselors tbody')).toContainText('busy_user');
  expect(attempts).toHaveLength(1);
});
