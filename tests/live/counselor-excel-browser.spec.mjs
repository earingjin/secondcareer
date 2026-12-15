import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {buildXlsx,routeXlsx} from './xlsx-support.mjs';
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
async function open(page){await page.getByRole('button',{name:'상담사 목록 조회',exact:true}).click();await expect(bulk(page)).toBeVisible()}
const accept=page=>page.on('dialog',d=>d.accept());
const detailsOf=(h,name)=>{const p=h.state.tables.user_profiles.find(x=>x.display_name===name);return p&&h.state.tables.counselor_details.find(d=>d.user_id===p.user_id)};

test('excel: 정상 파일을 읽어 미리보기·개인정보 저장·일회성 비밀번호까지 처리한다',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await open(page);
  const sent=[];page.on('request',r=>{if(r.method()!=='GET'&&r.url().includes('supabase'))sent.push(r.postData()||'')});
  await pick(page,await buildXlsx([{name:'명단',rows:[HEAD,['김합성','010-1234-5678','Kim@Example.invalid'],['이이름',null,null],['박공통',{f:'A1&B1',v:'010 2222 3333'},'park@example.invalid']]}]));
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(3);
  await expect(bulk(page).locator('[data-bulk-summary]')).toContainText('발급 가능 3명');
  await expect(rowOf(page,0).locator('[data-bulk-field="phone"]')).toHaveValue('01012345678');
  await expect(rowOf(page,0).locator('[data-bulk-field="email"]')).toHaveValue('kim@example.invalid');
  const ids=await bulk(page).locator('[data-bulk-field="loginId"]').evaluateAll(l=>l.map(x=>x.value));
  expect(new Set(ids).size).toBe(3);for(const id of ids){expect(id).toMatch(/^[a-z0-9][a-z0-9_-]{5,31}$/);expect(id).not.toMatch(/kim|park|0101234|합성/i)}
  await bulk(page).locator('[data-bulk-run]').click();
  const res=page.locator('[data-bulk-results]');await expect(res).toBeVisible();
  await expect(res.locator('tbody tr')).toHaveCount(3);
  const pws=await res.locator('code').allInnerTexts();expect(pws.every(p=>p.length>=12)).toBe(true);
  expect(detailsOf(h,'김합성')).toMatchObject({phone:'01012345678',contact_email:'kim@example.invalid'});
  expect(detailsOf(h,'이이름')).toBeUndefined();
  expect(detailsOf(h,'박공통')).toMatchObject({phone:'01022223333'});
  await expect(page.locator('#admin-counselors tbody').first()).toContainText('01012345678');
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('배정 후보를 갱신했습니다');
  // The workbook is read locally: no request body carries it, and the one-time passwords stay out of storage.
  expect(sent.some(b=>b.includes('PK\u0003\u0004')||b.includes('sheet1.xml'))).toBe(false);
  expect(await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}))).not.toContain(pws[0]);
  const posts=calls.filter(c=>c.path.endsWith('/secondcareer-admin-counselors')&&c.body?.requestId);
  expect(posts).toHaveLength(3);expect(new Set(posts.map(p=>p.body.requestId)).size).toBe(3);
  expect(posts[1].body).not.toHaveProperty('phone');expect(posts[1].body).not.toHaveProperty('email');
  await res.getByRole('button',{name:'비밀번호 모두 숨기기'}).click();await expect(res).toHaveCount(0);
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
  await pick(page,Buffer.concat([Buffer.from('PK\u0003\u0004'),Buffer.from('garbage garbage garbage')]));await expect(err).toContainText('읽지 못했습니다');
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
  const ids=await bulk(page).locator('[data-bulk-row]').evaluateAll(r=>r.map(x=>x.dataset.bulkRow));
  await expect(status(ids[0])).toContainText('확인 필요');           // phone shared with the next row
  await expect(status(ids[1])).toContainText('확인 필요');
  await expect(status(ids[2])).toContainText('수정 필요');           // bad phone/email: blocked, not confirmable
  await expect(status(ids[3])).toContainText('앞자리 0');            // numeric phone lost its leading zero: warn, never auto-fix
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(5);// the all-error line is a blank line to the parser, so it is skipped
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
  page.once('dialog',d=>d.dismiss());await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['취소',null,null]]}]));
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(1);
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(0);
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();
  h.state.counselorEnabled=false;await login(page);
  await page.getByRole('button',{name:'상담사 목록 조회',exact:true}).click();
  await expect(page.locator('#admin-counselors')).toContainText('서버 설정과 DB 검증 후');
  await expect(page.locator('[data-counselor-bulk]')).toHaveCount(0);
  await expect(page.locator('[data-counselor-edit]')).toHaveCount(0);
});

test('excel: 로그아웃하면 비밀번호·개인정보가 사라진다',async({page})=>{
  await setup(page);accept(page);await login(page);await open(page);
  await pick(page,await buildXlsx([{name:'s',rows:[HEAD,['로그아웃','01000001111',null]]}]));
  await bulk(page).locator('[data-bulk-run]').click();
  await expect(page.locator('[data-bulk-results] code')).toBeVisible();
  const password=await page.locator('[data-bulk-results] code').innerText();
  await page.getByRole('button',{name:'로그아웃',exact:true}).first().click();
  await expect(page.locator('#lg-id')).toBeVisible();
  const html=await page.evaluate(()=>document.documentElement.outerHTML);
  expect(html).not.toContain(password);expect(html).not.toContain('01000001111');expect(html).not.toContain('로그아웃</td>');
  await login(page);await open(page);
  await expect(page.locator('[data-bulk-results]')).toHaveCount(0);
  await expect(bulk(page).locator('[data-bulk-row]')).toHaveCount(0);
  expect(await page.evaluate(()=>document.body.innerText)).not.toContain(password);
});

test('개별 등록은 연락처·이메일(선택)을 함께 저장하고 아이디 자동 생성을 지원한다',async({page})=>{
  const {h,calls}=await setup(page);accept(page);await login(page);await open(page);
  await page.getByLabel('상담사 이름',{exact:true}).fill('개별등록');
  await page.getByRole('button',{name:'아이디 자동 생성'}).click();
  const login_=await page.getByLabel('로그인 아이디',{exact:true}).inputValue();expect(login_).toMatch(/^c[a-z0-9]{11}$/);
  await page.getByLabel('연락처 (선택)').fill('010 5555 6666');await page.getByLabel('이메일 (선택)').fill('Solo@Example.invalid');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect(page.locator('[data-counselor-issued]')).toBeVisible();
  expect(detailsOf(h,'개별등록')).toMatchObject({phone:'01055556666',contact_email:'solo@example.invalid'});
  expect(calls.find(c=>c.body?.requestId).body).toMatchObject({phone:'01055556666',email:'solo@example.invalid'});
  await expect(page.locator('#admin-counselors tbody')).toContainText('solo@example.invalid');
  await page.getByLabel('상담사 이름',{exact:true}).fill('입력오류');await page.getByLabel('로그인 아이디',{exact:true}).fill('typo_user');await page.getByLabel('이메일 (선택)').fill('not-an-email');
  const before=calls.filter(c=>c.body?.requestId).length;
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();
  await expect(page.locator('#admin-counselors [role="status"]')).toContainText('확인해 주세요');
  expect(calls.filter(c=>c.body?.requestId)).toHaveLength(before);
});

test('기본정보 수정: 이름·연락처·이메일을 고치고, 동시 변경은 충돌로 알린다',async({page})=>{
  const {h}=await setup(page);accept(page);await login(page);await open(page);
  await page.getByLabel('상담사 이름',{exact:true}).fill('수정대상');await page.getByLabel('로그인 아이디',{exact:true}).fill('edit_target');
  await page.getByRole('button',{name:'상담사 계정 등록',exact:true}).click();await expect(page.locator('[data-counselor-issued]')).toBeVisible();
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
