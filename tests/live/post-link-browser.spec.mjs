import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {serve} from '../tools/serve-static.mjs';

// Browser + HTTP protocol mock of the STEP 4 no-login post page. The mock stands in for
// secondcareer-public-post (matching, session, drafts and submit are modelled by a tiny in-memory server);
// no request reaches a deployed server and this does not verify the SQL or real matching.
let server;
test.beforeAll(async()=>{server=await serve('src')});
test.afterAll(async()=>{await server.close()});
const LINK=randomUUID();
const ID={name:'김철수',phone:'010-1234-5678',birthDate:'1985-03-07'};

async function setup(page,{match=true,existingDraft=null,submitted=false}={}){
  // failDraft: network failures before the server sees a write. loseResponse: the server APPLIES a write but the response is lost.
  // seen: request ids already applied (an exact retry replays the current state, like the real function).
  const state={requests:[],version:0,answers:existingDraft,status:submitted?'submitted':'draft',sessions:new Map(),failDraft:0,loseResponse:0,notFound:false,seen:new Set()};
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/public-post-survey.js';"}));
  await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()==='OPTIONS')return route.fulfill({status:204});
    if(!url.pathname.endsWith('/secondcareer-public-post'))throw Error('Unexpected mock request: '+url.pathname);
    const b=req.postDataJSON();state.requests.push(structuredClone(b));
    const send=(status,data)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
    if(b.action==='match'){
      if(!match)return send(403,{error:'MATCH_FAILED'});
      if(b.identity.name!==ID.name||b.identity.phone!==ID.phone||b.identity.birthDate!==ID.birthDate)return send(403,{error:'MATCH_FAILED'});
      if(state.status==='submitted')return send(409,{error:'ALREADY_SUBMITTED'});
      state.sessions.set(b.sessionId,b.accessToken);
      return send(200,{sessionId:b.sessionId,status:'draft',version:state.version,expiresAt:'2030-01-01T00:00:00Z',...(state.answers?{answers:state.answers}:{})});
    }
    if(state.sessions.get(b.sessionId)!==b.accessToken)return send(403,{error:'NOT_FOUND'});
    if(b.action==='read')return send(200,{sessionId:b.sessionId,status:state.status,version:state.version,expiresAt:'2030-01-01T00:00:00Z',...(state.status==='draft'&&state.answers?{answers:state.answers}:{})});
    if(b.action==='status')return send(200,{sessionId:b.sessionId,status:state.status,version:state.version,expiresAt:'2030-01-01T00:00:00Z',...(state.status==='submitted'?{submittedAt:'2030-01-01T00:00:00Z'}:{})});
    if(state.notFound)return send(403,{error:'NOT_FOUND'});
    if(state.failDraft>0){state.failDraft--;return route.abort()}
    if(state.seen.has(b.requestId))return send(200,{sessionId:b.sessionId,status:state.status,version:state.version,expiresAt:null,...(state.status==='submitted'?{submittedAt:'2030-01-01T00:00:00Z'}:{})});
    if(b.version!==state.version)return send(409,{error:'CONFLICT'});
    state.seen.add(b.requestId);
    if(state.loseResponse>0){state.loseResponse--;state.answers=b.answers;state.version++;return route.abort()}
    state.answers=b.answers;state.version++;
    if(b.action==='submit'){state.status='submitted';return send(200,{sessionId:b.sessionId,status:'submitted',version:state.version,expiresAt:null,submittedAt:'2030-01-01T00:00:00Z'})}
    return send(200,{sessionId:b.sessionId,status:'draft',version:state.version,expiresAt:null});
  });
  await page.goto(`${server.url}?entry=post&linkId=${LINK}`);
  return {state,errors};
}
async function fillIdentity(page,id=ID){
  await page.locator('#pi-name').fill(id.name);await page.locator('#pi-phone').fill(id.phone);await page.locator('#pi-birth').fill(id.birthDate);
  await page.getByRole('button',{name:'본인 확인하고 시작'}).click();
}
const answerAll=async(page,score=4)=>{for(let i=0;i<15;i++)await page.locator('#post-q-'+i).getByRole('radio').nth(score-1).click()};
async function completeSat(page){
  for(const k of ['q1','q2','q3a','q3b','q3c','q5fit'])await page.locator('#sat-'+k).getByRole('radio',{name:'4',exact:true}).click();
  for(const k of ['d32','d34','d35','q7'])await page.locator('#sat-'+k+' .chip').first().click();
  const d33=page.locator('#sat-d33 .chip');const n=await d33.count();
  for(let i=0;i<Math.min(3,n);i++)await d33.nth(i).click();
  await page.getByRole('button',{name:'응답 확인'}).click();
}

test('shows the identity form first, with the matching-by-information notice and no survey content',async({page})=>{
  const {state,errors}=await setup(page);
  await expect(page.getByRole('heading',{name:'사후진단 본인 확인'})).toBeVisible();
  await expect(page.locator('#post-identity')).toContainText('문자·이메일 인증 없이 입력 정보의 일치로 확인하는 방식');
  await expect(page.locator('#post-q-0')).toHaveCount(0);
  expect(state.requests).toEqual([]);expect(errors).toEqual([]);
});
test('match, answer, satisfaction and final submit: identity is sent only to match, then locked',async({page})=>{
  const {state,errors}=await setup(page);
  await fillIdentity(page);
  await expect(page.getByRole('heading',{name:'사후 진단'})).toBeVisible();
  const match=state.requests[0];expect(match.action).toBe('match');expect(match.identity).toEqual(ID);expect(match.linkId).toBe(LINK);expect(match.accessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await expect(page.locator('body')).not.toContainText('개발용 화면입니다');
  await answerAll(page,4);
  await page.getByRole('button',{name:/다음 · 사후 만족도/}).click();
  await expect(page.getByRole('heading',{name:'사후 만족도 설문'})).toBeVisible();
  await completeSat(page);
  await expect(page.getByRole('heading',{name:'최종 제출 확인'})).toBeVisible();
  await page.getByRole('button',{name:'최종 제출'}).click();
  await expect(page.getByRole('heading',{name:'사후진단 제출이 완료되었습니다'})).toBeVisible();
  const writes=state.requests.filter(r=>r.action!=='match');
  // The identity never accompanies draft/submit requests; only the session capability does.
  for(const r of writes){expect(r).not.toHaveProperty('identity');expect(JSON.stringify(r)).not.toContain(ID.phone);expect(JSON.stringify(r)).not.toContain(ID.name)}
  const submit=writes.filter(r=>r.action==='submit');expect(submit).toHaveLength(1);
  expect(submit[0].answers.post).toEqual(Array(15).fill(4));expect(Object.keys(submit[0].answers).sort()).toEqual(['post','sat']);expect(state.status).toBe('submitted');
  // After the final submit the session is not re-armed: reload asks for status, which is submitted.
  await page.reload();await expect(page.getByRole('heading',{name:'사후진단 제출이 완료되었습니다'})).toBeVisible();
  expect(errors).toEqual([]);
});
test('non-matching information shows one generic message and starts no session',async({page})=>{
  const {state}=await setup(page,{match:false});
  await fillIdentity(page,{...ID,phone:'010-9999-8888'});
  await expect(page.locator('#post-identity-error')).toContainText('일치하는 사전진단 기록을 찾지 못했습니다');
  await expect(page.locator('#post-identity-error')).toContainText('담당 상담사 또는 운영 담당자에게 문의');
  await expect(page.locator('#post-q-0')).toHaveCount(0);
  expect(await page.evaluate(k=>sessionStorage.getItem(k),'sp-public-post:'+LINK)).toBeNull();
  expect(state.requests.filter(r=>r.action==='match')).toHaveLength(1);
});
test('an invalid form is stopped in the browser without a request',async({page})=>{
  const {state}=await setup(page);
  await page.locator('#pi-name').fill('김철수');await page.locator('#pi-phone').fill('02-123');await page.getByRole('button',{name:'본인 확인하고 시작'}).click();
  await expect(page.locator('#post-identity-error')).toBeVisible();expect(state.requests).toEqual([]);
});
test('an already submitted record is reported without opening the survey',async({page})=>{
  const {state}=await setup(page,{submitted:true});
  await fillIdentity(page);
  await expect(page.locator('#post-identity-error')).toContainText('이미 사후진단을 제출하셨습니다');
  await expect(page.locator('#post-q-0')).toHaveCount(0);expect(state.requests).toHaveLength(1);
});
test('a saved draft is restored after matching and a reload resumes without asking again',async({page})=>{
  const answers={post:[5,...Array(14).fill(null)]};
  const {state}=await setup(page,{existingDraft:answers});
  await fillIdentity(page);
  await expect(page.locator('#post-q-0').getByRole('radio').nth(4)).toHaveAttribute('aria-checked','true');
  await page.locator('#post-q-1').getByRole('radio').nth(2).click();
  await expect.poll(()=>state.answers?.post[1]).toBe(3);
  await page.reload();
  // Same session: the browser reads the session instead of asking for the identity again.
  await expect(page.locator('#post-q-1').getByRole('radio').nth(2)).toHaveAttribute('aria-checked','true');
  expect(state.requests.filter(r=>r.action==='match')).toHaveLength(1);expect(state.requests.some(r=>r.action==='read')).toBe(true);
});
test('an expired or unknown session returns to the identity form',async({page})=>{
  const state={requests:[]};
  await page.addInitScript(([k,v])=>sessionStorage.setItem(k,v),['sp-public-post:'+LINK,JSON.stringify({sessionId:'11111111-1111-4111-8111-111111111111',accessToken:'b'.repeat(43)})]);
  await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/public-post-survey.js';"}));
  await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',route=>{if(route.request().method()==='OPTIONS')return route.fulfill({status:204});state.requests.push(route.request().postDataJSON().action);return route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:'NOT_FOUND'})})});
  await page.goto(`${server.url}?entry=post&linkId=${LINK}`);
  await expect(page.getByRole('heading',{name:'사후진단 본인 확인'})).toBeVisible();
  expect(state.requests).toEqual(['read']);
});
test('a malformed or missing link id shows an error and sends nothing',async({page})=>{
  const sent=[];await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',route=>{sent.push(route.request().url());return route.abort()});
  await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/public-post-survey.js';"}));
  await page.goto(`${server.url}?entry=post&linkId=nope`);
  await expect(page.getByRole('alert')).toContainText('설문 링크가 올바르지 않습니다');expect(sent).toEqual([]);
});
test('the identity form fits a 375px screen',async({page})=>{
  await page.setViewportSize({width:375,height:800});await setup(page);
  await expect(page.getByRole('heading',{name:'사후진단 본인 확인'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

// --- STEP 4 follow-up: save failures, lost responses and version conflicts -----------------------------------------
const answerOne=(page,i,score)=>page.locator('#post-q-'+i).getByRole('radio').nth(score-1).click();
test('a failed draft save is never reported as saved, keeps the answers and succeeds on retry with the newest answers',async({page})=>{
  const {state,errors}=await setup(page);
  await fillIdentity(page);
  state.failDraft=2;
  await answerOne(page,0,4);
  await expect(page.locator('#post-save-status')).toContainText('임시저장하지 못했습니다');
  // "Later" must not claim a save that did not happen.
  await page.getByRole('button',{name:'나중에 하기'}).click();
  await expect(page.locator('#post-save-status')).toContainText('임시저장하지 못했습니다');
  await expect(page.locator('body')).not.toContainText('임시저장되었습니다');
  expect(state.answers).toBeNull();
  // The participant keeps answering; the retry must carry BOTH answers, not the stale first request.
  await answerOne(page,1,2);
  await expect.poll(()=>state.answers?.post.slice(0,2)).toEqual([4,2]);
  await expect(page.locator('#post-save-status')).toContainText('임시저장 완료');
  const writes=state.requests.filter(r=>r.action==='draft');
  expect(new Set(writes.map(r=>r.requestId)).size).toBeGreaterThan(1);
  await page.getByRole('button',{name:'나중에 하기'}).click();
  await expect(page.locator('#post-save-status')).toContainText('임시저장되었습니다');
  expect(errors).toEqual([]);
});
test('a lost response is retried with the same request when nothing changed, and without a conflict screen when answers changed',async({page})=>{
  const {state}=await setup(page);
  await fillIdentity(page);
  state.loseResponse=1;
  await answerOne(page,0,5);
  await expect(page.locator('#post-save-status')).toContainText('임시저장하지 못했습니다');
  expect(state.answers.post[0]).toBe(5);const firstVersion=state.version;
  // Unchanged answers: the exact retry replays the stored state (same request id), no second write.
  await page.getByRole('button',{name:'지금 임시저장'}).click();
  await expect(page.locator('#post-save-status')).toContainText('임시저장 완료');
  const drafts=state.requests.filter(r=>r.action==='draft');
  expect(drafts.at(-1).requestId).toBe(drafts.at(-2).requestId);expect(state.version).toBe(firstVersion);
  // Lost response again, then a changed answer: the server holds this screen's own earlier save, so no conflict choice is shown.
  state.loseResponse=1;await answerOne(page,1,3);
  await expect(page.locator('#post-save-status')).toContainText('임시저장하지 못했습니다');
  await answerOne(page,2,2);
  await expect.poll(()=>state.answers?.post.slice(0,3)).toEqual([5,3,2]);
  await expect(page.locator('#post-conflict')).toHaveCount(0);
  await expect(page.locator('#post-save-status')).toContainText('임시저장 완료');
});
test('a change saved elsewhere asks which answers to keep; nothing is overwritten silently',async({page})=>{
  const {state}=await setup(page);
  await fillIdentity(page);
  await answerOne(page,0,4);await expect.poll(()=>state.answers?.post[0]).toBe(4);
  // Another screen saves a different draft behind this one.
  state.answers={post:[1,1,...Array(13).fill(null)]};state.version++;
  await answerOne(page,2,5);
  await expect(page.locator('#post-conflict')).toBeVisible();
  await expect(page.locator('#post-conflict')).toContainText('다른 곳에서 저장한 응답을 불러오면 지금 화면에서 바꾼 내용은 사라집니다');
  expect(state.answers.post[2]).toBeNull();
  // Choose the saved answers: this screen shows them and the other draft is untouched.
  await page.locator('#post-conflict-server').click();
  await expect(page.locator('#post-q-0').getByRole('radio').nth(0)).toHaveAttribute('aria-checked','true');
  await expect(page.locator('#post-q-2').getByRole('radio').nth(4)).toHaveAttribute('aria-checked','false');
  expect(state.answers.post.slice(0,3)).toEqual([1,1,null]);
  // Conflict again, then keep this screen's answers: they replace the saved draft only after that explicit choice.
  state.answers={post:[2,2,...Array(13).fill(null)]};state.version++;
  await answerOne(page,3,3);
  await expect(page.locator('#post-conflict')).toBeVisible();
  await page.locator('#post-conflict-local').click();
  await expect.poll(()=>state.answers?.post.slice(0,4)).toEqual([1,1,null,3]);
  await expect(page.locator('#post-conflict')).toHaveCount(0);
});
test('a link that stops accepting saves keeps the saved draft and says so, without a success message',async({page})=>{
  const {state}=await setup(page);
  await fillIdentity(page);
  await answerOne(page,0,4);await expect.poll(()=>state.answers?.post[0]).toBe(4);
  state.notFound=true;
  await answerOne(page,1,3);
  await expect(page.getByRole('alert')).toContainText('저장된 임시 응답은 삭제되지 않았습니다');
  await expect(page.locator('body')).not.toContainText('임시저장 완료');
  expect(state.answers.post[0]).toBe(4);
});
test('a final submit that fails shows the reason and does not complete',async({page})=>{
  const {state}=await setup(page);
  await fillIdentity(page);await answerAll(page,4);
  await page.getByRole('button',{name:/다음 · 사후 만족도/}).click();await completeSat(page);
  await expect(page.getByRole('heading',{name:'최종 제출 확인'})).toBeVisible();
  state.notFound=true;
  await page.getByRole('button',{name:'최종 제출'}).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page.getByRole('heading',{name:'사후진단 제출이 완료되었습니다'})).toHaveCount(0);
  expect(state.status).toBe('draft');
});
