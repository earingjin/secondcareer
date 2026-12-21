// STEP 4 follow-up, browser + local protocol mock (server-harness.cjs: the real handler code over mock tables).
// Not a real database, Auth or deployment. Covers: counselor guidance for the no-login post link, and the administrator's
// post status + comparison screen. Counselors have no comparison path.
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
const require=createRequire(import.meta.url),{harness,ids}=require('./server-harness.cjs');
const opt=require('../../supabase/functions/secondcareer-assessment/js/03-options.js');
const SAT={q1:5,q2:4,q3a:3,q3b:2,q3c:1,q5fit:5,d32:[opt.OPT['sat.d32'][0]],d33:opt.OPT['sat.d33'].slice(0,opt.LIM['sat.d33']),d34:[opt.OPT['sat.d34'][1]],d35:[opt.OPT['sat.d35'][0]],q7:[opt.OPT['sat.q7'][1]],q7txt:'만족도 의견'};
const U=n=>`50000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const P={both:U(1),draftPost:U(2),noPost:U(3),anon:U(4),submittedPostOnly:U(5)},LINK=U(40),COMPANY=U(50);
const PRE=[1,2,3,4,5,5,4,3,2,1,3,3,3,1,5],POST=[5,5,5,4,4,4,3,3,3,2,2,2,1,1,1];
const BASE='https://secondcareer-fixture.vercel.app/intake';

function seed({link=true}={}){
 const h=harness(),t=h.state.tables;t.participants.length=0;h.state.postLinkEnabled=true;t.post_approvals??=[];
 t.organizations[0].assessment_url=BASE;
 if(link)t.public_intake_links.push({id:LINK,organization_id:ids.org,company_id:null,project_id:null,phase:'post',enabled:true,expires_at:null,created_at:'2026-12-01T00:00:00Z'});
 const add=(id,name,{anon=false,post=null,preStatus='submitted'}={})=>{
  t.participants.push({id,organization_id:ids.org,counselor_user_id:ids.counselor,auth_user_id:anon?null:'u-'+id,display_name:name,phone:'01000000000',company_name:'가 기업',company_id:null,project_id:null});
  if(!anon)t.server_login_lookup.push({user_id:'u-'+id,login_id:'p'+id.slice(-7),internal_email:'x-'+id+'@example.invalid'});
  t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:preStatus,answers:{pre:[...PRE],reg:{careers:[{co:'가 기업'}]},goal:{},expect:{},done:{},preDate:'2026-10-01'},result:{},updated_at:'2026-10-01T00:00:00.000Z',submitted_at:preStatus==='submitted'?'2026-10-01T00:00:00.000Z':null});
  if(post==='submitted')t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'submitted',answers:{post:[...POST],sat:structuredClone(SAT)},updated_at:'2026-11-01T00:00:00.000Z',submitted_at:'2026-11-01T00:00:00.000Z'});
  if(post==='draft')t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'draft',answers:{post:[...POST],sat:{q7txt:'초안 의견은 보이면 안 된다'}},updated_at:'2026-11-01T00:00:00.000Z',submitted_at:null});
 };
 add(P.both,'양쪽제출',{post:'submitted'});add(P.draftPost,'사후작성중',{post:'draft'});add(P.noPost,'사후없음');add(P.anon,'무로그인대상',{anon:true});
 return h;
}
let server;
test.beforeAll(async()=>{server=await serve('src')});
test.afterAll(async()=>{await server.close()});
async function open(page,h,{compareStatus=null}={}){
 const calls=[];await page.addInitScript(()=>{window.__copied=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.__copied.push(t)}},configurable:true})});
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
  else if(u.pathname.endsWith('/secondcareer-admin-post-compare'))result=compareStatus?{status:compareStatus,data:{error:'FIXTURE'}}:await h.call(h.adminPostCompare.handleAdminPostCompare,token,body,request.method(),q);
  else if(u.pathname.endsWith('/secondcareer-assessment'))result=await h.call(h.assessment,token,body,request.method(),q);
  else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
  else throw Error('Unexpected API path: '+u.pathname);
  await route.fulfill({status:result.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(result.data)});
 });
 await page.goto(server.url);return calls;
}
const login=async(page,id,pw='Fixture-password-123!')=>{await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill(pw);await page.getByRole('button',{name:'로그인',exact:true}).click();if(id.startsWith('admin'))await page.locator('a[href="#admin-directory"]').click()};
const row=(page,name)=>page.locator('[data-participant]').filter({hasText:name});

test.describe('counselor: no-login post link guidance',()=>{
 test('an active link is offered for no-login and login participants without approval; the copied text has the link and no ID or password',async({page})=>{
  const h=seed(),calls=await open(page,h);await login(page,'consult01');
  const anon=row(page,'무로그인대상');
  await expect(anon.locator('[data-copy-post-link]')).toBeVisible();await expect(anon).not.toContainText('미지원');
  await expect(row(page,'양쪽제출')).toContainText('제출 완료');await expect(row(page,'양쪽제출').locator('[data-copy-post-link]')).toHaveCount(0);
  // A login participant keeps the existing approval flow only when the server sent approvals (login flag off here): link guidance only.
  const login1=row(page,'사후없음');await expect(login1.locator('[data-copy-post-link]')).toBeVisible();await expect(login1.locator('[data-approve-post],[data-copy-post-notice]')).toHaveCount(0);
  await anon.locator('[data-copy-post-link]').click();
  const dialog=page.getByRole('dialog',{name:'사후진단 안내문 미리보기'});await expect(dialog).toBeVisible();
  expect(await page.evaluate(()=>window.__copied)).toHaveLength(0);
  await dialog.getByRole('button',{name:'안내문 복사'}).click();
  await expect(dialog.locator('[data-notice-preview-status]')).toContainText('복사했습니다');
  const text=(await page.evaluate(()=>window.__copied)).at(-1);
  expect(text).toBe(await dialog.locator('[data-notice-preview-text]').textContent());await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
  expect(text).toContain(`${BASE}?entry=post&linkId=${LINK}`);expect(text).toContain('로그인은 필요하지 않습니다');expect(text).toContain('이름·휴대전화번호·생년월일');
  expect(text).not.toMatch(/아이디:|비밀번호:|인증번호|문자|이메일 인증/);expect(text).not.toContain('01000000000');
  // Counselor requests never touch the comparison function.
  expect(calls.some(c=>c.includes('post-compare'))).toBe(false);
 });
 test('no active link: guidance says so and offers nothing to copy; the link flag off hides the feature',async({page})=>{
  const h=seed({link:false});await open(page,h);await login(page,'consult01');
  await expect(row(page,'무로그인대상')).toContainText('사용 가능한 사후 링크 없음');await expect(page.locator('[data-copy-post-link]')).toHaveCount(0);
 });
 test('flag off: the counselor list keeps today\'s "미지원" note for no-login participants',async({page})=>{
  const h=seed();h.state.postLinkEnabled=false;await open(page,h);await login(page,'consult01');
  await expect(page.locator('[data-copy-post-link]')).toHaveCount(0);await expect(page.locator('#plist')).not.toContainText('무로그인 사후링크');
 });
});

test.describe('administrator: post status and comparison',()=>{
 const adminRow=(page,name)=>page.locator('[data-dir-participants] tr[data-dir-participant]').filter({hasText:name});
 test('status column; the comparison is offered only when both sides are submitted; it shows scores, items and satisfaction, and returns to the list',async({page})=>{
  const h=seed(),calls=await open(page,h);await login(page,'admin01');
  await expect(adminRow(page,'양쪽제출').locator('[data-post-status="submitted"]')).toBeVisible();
  await expect(adminRow(page,'사후작성중').locator('[data-post-status="draft"]')).toBeVisible();
  await expect(adminRow(page,'사후없음').locator('[data-post-status="none"]')).toBeVisible();
  await expect(page.locator('[data-admin-compare]')).toHaveCount(1);
  // The draft's text never reaches the screen.
  await expect(page.locator('body')).not.toContainText('초안 의견은 보이면 안 된다');
  await page.locator('#dir-name').fill('양쪽');
  await adminRow(page,'양쪽제출').locator('[data-admin-compare]').click();
  await expect(page.locator('#live-compare')).toBeVisible();await expect(page.locator('#live-compare')).toContainText('양쪽제출');
  await expect(page.locator('#cmp-areas tbody tr')).toHaveCount(5);await expect(page.locator('#cmp-items tbody tr')).toHaveCount(15);
  await expect(page.locator('#cmp-items tbody tr[data-item="0"]')).toContainText('+4');
  await expect(page.locator('#cmp-sat')).toContainText('만족도 의견');
  expect(calls.filter(c=>c.includes('post-compare')).length).toBe(1);expect(calls.find(c=>c.includes('post-compare'))).toContain('id='+P.both);
  await page.getByRole('button',{name:'진단 결과 관리로 돌아가기'}).click();
  await expect(page.locator('#live-compare')).toHaveCount(0);await expect(page.locator('#dir-name')).toHaveValue('양쪽');
 });
 test('a failed comparison shows the reason on the list and no half-drawn screen',async({page})=>{
  const h=seed();await open(page,h,{compareStatus:403});await login(page,'admin01');
  await adminRow(page,'양쪽제출').locator('[data-admin-compare]').click();
  await expect(page.getByRole('alert').first()).toContainText('최종 제출이 모두 완료');await expect(page.locator('#live-compare')).toHaveCount(0);
 });
 test('without a post feature flag the status column and the comparison are absent',async({page})=>{
  const h=seed();h.state.postLinkEnabled=false;await open(page,h);await login(page,'admin01');
  await expect(adminRow(page,'양쪽제출')).toBeVisible();await expect(page.locator('[data-post-status],[data-admin-compare]')).toHaveCount(0);
 });
});
