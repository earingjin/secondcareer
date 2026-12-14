// STEP 4 real-environment verification of the no-login post link (synthetic data only).
// Run from the repository root: node supabase/checks/post-link-real-verify.mjs <stage>
//   stages: core | finish | blocked | expired | resumed | admin   (finish = resume of core steps 6 after a partial run)
// Nothing secret is stored in this file. Everything comes from the environment or a local JSON file that must stay
// outside Git. The pepper is a server secret and is never needed here. Names, phone numbers and birth dates used here
// must be synthetic records created for this test.
//
// Environment:
//   SUPABASE_URL        https://<ref>.supabase.co
//   LINK_ID             the one test post link
//   IDENTITIES_FILE     JSON: { p1, p2, p3, pOther, pDup, pRl } each {name, phone, birthDate}. See the runbook in docs/post-identity-link.md.
//   STATE_FILE          optional, default <tmp>/post-link-verify-state.json (sessions kept between stages)
//   SUPABASE_ANON_KEY   admin stage only (publishable key)
//   ADMIN_TOKEN, COUNSELOR_TOKEN, P1_ID   admin stage only (access tokens obtained by logging in; never commit)
import {createRequire} from 'node:module';
import vm from 'node:vm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID, randomBytes, webcrypto} from 'node:crypto';

const require=createRequire(import.meta.url),{buildSync}=require('esbuild');
const load=entry=>{const code=buildSync({entryPoints:[entry],bundle:true,platform:'node',format:'cjs',write:false,loader:{'.js':'js'}}).outputFiles[0].text;
 const m={exports:{}};vm.runInNewContext(code,{module:m,exports:m.exports,crypto:webcrypto,TextEncoder,TextDecoder,URL,console});return m.exports};
const opt=load('supabase/functions/secondcareer-assessment/js/03-options.js');
const cfg=load('supabase/functions/secondcareer-assessment/js/02-eval-config.js');
const util=load('supabase/functions/secondcareer-assessment/js/04-util.js');
const sat=()=>({q1:4,q2:4,q3a:4,q3b:4,q3c:4,q5fit:4,d32:[opt.OPT['sat.d32'][0]],d33:opt.OPT['sat.d33'].slice(0,opt.LIM['sat.d33']),d34:[opt.OPT['sat.d34'][0]],d35:[opt.OPT['sat.d35'][0]],q7:[opt.OPT['sat.q7'][0]]});
const answers=score=>({post:Array(cfg.ITEM_COUNT).fill(score),sat:sat()});

const need=n=>{const v=process.env[n];if(!v){console.error('missing env '+n);process.exit(2)}return v};
const BASE=need('SUPABASE_URL').replace(/\/$/,'')+'/functions/v1',LINK=need('LINK_ID');
const IDS=JSON.parse(fs.readFileSync(need('IDENTITIES_FILE'),'utf8'));
const STATE_FILE=process.env.STATE_FILE||path.join(os.tmpdir(),'post-link-verify-state.json');
const state=fs.existsSync(STATE_FILE)?JSON.parse(fs.readFileSync(STATE_FILE,'utf8')):{};
const save=()=>fs.writeFileSync(STATE_FILE,JSON.stringify(state));

let pass=0,fail=0;
const check=(name,ok,detail='')=>{ok?pass++:fail++;console.log((ok?'PASS ':'FAIL ')+name+(ok?'':'  '+detail))};
const session=()=>({sessionId:randomUUID(),accessToken:randomBytes(32).toString('base64url')});
const post=async(s,action,extra={})=>{
 const r=await fetch(BASE+'/secondcareer-public-post',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,linkId:LINK,sessionId:s.sessionId,accessToken:s.accessToken,...extra})});
 let data=null;try{data=await r.json()}catch{}return {status:r.status,data}};
const match=(s,identity)=>post(s,'match',{identity});
const draft=(s,version,a,requestId=randomUUID())=>post(s,'draft',{version,requestId,answers:a});
const submit=(s,version,a,requestId=randomUUID())=>post(s,'submit',{version,requestId,answers:a});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// A match response must never carry personal data, candidates or pre-assessment data.
const clean=d=>d&&Object.keys(d).every(k=>['sessionId','status','version','expiresAt','submittedAt','answers'].includes(k));

async function core(){
 const A1=answers(2),A2=answers(3),A3=answers(4);
 // 1. normal match, draft save, stale version, idempotent retry, read
 const a=session();
 let r=await match(a,IDS.p1);
 check('p1 matches exactly one pre record -> draft',r.status===200&&r.data?.status==='draft'&&clean(r.data)&&r.data.answers===undefined,JSON.stringify(r));
 const v0=r.data?.version??0;
 const reqId=randomUUID();
 r=await draft(a,v0,A1,reqId);check('draft save advances the version',r.status===200&&r.data?.version===v0+1,JSON.stringify(r));
 const v1=r.data?.version;
 r=await draft(a,v0,A2);check('stale version is a conflict',r.status===409&&r.data?.error==='CONFLICT',JSON.stringify(r));
 r=await draft(a,v0,A1,reqId);check('same request retried is idempotent (same version)',r.status===200&&r.data?.version===v1,JSON.stringify(r));
 r=await post(a,'read');check('read returns the saved draft',r.status===200&&same(r.data?.answers,A1),JSON.stringify(r));
 // 2. re-match by a new session returns the existing draft and ends the old session
 const b=session();
 r=await match(b,IDS.p1);check('re-match returns the previous draft (policy: resume)',r.status===200&&r.data?.status==='draft'&&same(r.data?.answers,A1),JSON.stringify(r));
 const vb=r.data?.version??0;// versions are per session: the new session has its own counter
 r=await draft(a,v1,A2);check('old session can no longer write',r.status===403,JSON.stringify(r));
 r=await draft(b,vb,A2);check('new session saves from its own version',r.status===200&&r.data?.version===vb+1,JSON.stringify(r));
 const v2=r.data?.version;
 // 3. non-matching requests all fail the same way
 const x=session();
 r=await match(x,IDS.pOther);check('participant outside the link scope does not match',r.status===403&&r.data?.error==='MATCH_FAILED',JSON.stringify(r));
 r=await match(x,IDS.pDup);check('duplicate identity (several pre records) does not match',r.status===403&&r.data?.error==='MATCH_FAILED',JSON.stringify(r));
 r=await match(x,{...IDS.p2,name:IDS.p2.name+'x'});check('wrong name does not match',r.status===403&&r.data?.error==='MATCH_FAILED',JSON.stringify(r));
 r=await match(x,{...IDS.p2,birthDate:IDS.p1.birthDate===IDS.p2.birthDate?'1970-01-01':IDS.p1.birthDate});check('wrong birth date does not match',r.status===403&&r.data?.error==='MATCH_FAILED',JSON.stringify(r));
 r=await match(x,{...IDS.p1,phone:'010-0000-0000'});check('changed phone number does not match',r.status===403&&r.data?.error==='MATCH_FAILED',JSON.stringify(r));
 // 4. a draft of another participant kept for the blocked/resumed stages
 const e=session();
 r=await match(e,IDS.p3);check('p3 matches',r.status===200&&r.data?.status==='draft',JSON.stringify(r));
 r=await draft(e,r.data?.version??0,A3);check('p3 draft saved',r.status===200,JSON.stringify(r));
 state.p3={session:e,version:r.data?.version,answers:A3};
 // 5. race between two sessions of one participant: only the later match survives
 const c=session(),d=session();
 const [mc,md]=await Promise.all([match(c,IDS.p2),match(d,IDS.p2)]);
 check('both parallel matches answered',[mc,md].every(m=>m.status===200||m.status===403||m.status===409),JSON.stringify([mc,md]));
 const okMatches=[mc,md].filter(m=>m.status===200).length;
 const [sc,sd]=await Promise.all([submit(c,mc.data?.version??0,A1),submit(d,md.data?.version??0,A1)]);
 const wins=[sc,sd].filter(s=>s.status===200&&s.data?.status==='submitted').length;
 check('exactly one of two racing sessions submits',okMatches>=1&&wins===1,JSON.stringify({mc,md,sc,sd}));
 await finalize(b,v2,A2,IDS.p1);
 // 7. attempt limit on a dedicated identity (6th attempt of the same phone is limited)
 const rl=[];for(let i=0;i<6;i++)rl.push((await match(session(),{...IDS.pRl,birthDate:`19${60+i}-01-01`})).status);
 check('attempt limit: five refusals then 429',rl.slice(0,5).every(s=>s===403)&&rl[5]===429,JSON.stringify(rl));
 save();
}

// parallel duplicate submit in one session, then the final lock and the refusal to match a submitted participant
async function finalize(sess,version,A2,identity){
 const sets=await Promise.all([submit(sess,version,A2),submit(sess,version,A2),submit(sess,version,A2)]);
 const ok=sets.filter(s=>s.status===200&&s.data?.status==='submitted').length;
 check('parallel duplicate submits: at least one submitted, the rest 200/409 only',ok>=1&&sets.every(s=>s.status===200||s.status===409),JSON.stringify(sets));
 let r=await draft(sess,version+1,answers(1));check('submitted post is locked against drafts',r.status===409,JSON.stringify(r));
 r=await match(session(),identity);check('matching a submitted participant is refused',r.status===409&&r.data?.error==='ALREADY_SUBMITTED',JSON.stringify(r));
 state.p1Final={answers:A2};save();
}
// Resume after a partial core run (match attempts per phone/identity are limited per hour, so core cannot simply be rerun):
// p1 already has a draft saved by core, p2 was submitted by the racing sessions.
async function finish(){
 const A2=answers(3);
 const c=session();
 let r=await match(c,IDS.p1);
 check('p1 re-match returns the existing server draft',r.status===200&&r.data?.status==='draft'&&Array.isArray(r.data?.answers?.post),JSON.stringify(r).slice(0,200));
 const vc=r.data?.version??0;
 r=await draft(c,vc,A2);check('saving from the new session own version works',r.status===200&&r.data?.version===vc+1,JSON.stringify(r));
 if(r.status!==200)return;
 // p2 was submitted by core, so matching p2 is refused (the identity of p1 is not matched again: its hourly attempt budget is nearly used)
 await finalize(c,r.data.version,A2,IDS.p2);
}

async function blocked(){
 const s=state.p3;if(!s)return check('state from core exists',false);
 let r=await post(s.session,'read');check('read of an existing draft is refused while the target is blocked',r.status===403,JSON.stringify(r));
 r=await draft(s.session,s.version,answers(1));check('write is refused while blocked',r.status===403,JSON.stringify(r));
 r=await match(session(),IDS.p3);check('new match is refused while blocked',r.status===403,JSON.stringify(r));
}
async function resumed(){
 const s=state.p3;if(!s)return check('state from core exists',false);
 let r=await post(s.session,'read');check('draft preserved after the block was lifted',r.status===200&&same(r.data?.answers,s.answers),JSON.stringify(r));
 const next=answers(1);
 r=await draft(s.session,r.data?.version??s.version,next);check('write works again',r.status===200,JSON.stringify(r));
 if(r.status===200){state.p3={...s,version:r.data.version,answers:next};save()}// keep the state file in step with the server so a later stage starts from the true version
}
async function expired(){
 // run while the link's expires_at is in the past (see the SQL runbook, 3-c)
 return blocked();
}

async function admin(){
 const key=need('SUPABASE_ANON_KEY'),adm=need('ADMIN_TOKEN'),cou=process.env.COUNSELOR_TOKEN,p1=need('P1_ID');
 const call=async(p,tok)=>{const r=await fetch(p.startsWith('http')?p:BASE+p,{headers:{apikey:key,Authorization:'Bearer '+tok}});let d=null;try{d=await r.json()}catch{}return {status:r.status,data:d}};
 // --- administrator: comparison values must equal the answers this script submitted and the scoring helpers
 let r=await call('/secondcareer-admin-post-compare?id='+p1,adm);
 const c=r.data,sent=state.p1Final?.answers;
 check('admin comparison is returned for the submitted participant',r.status===200&&c?.participantId===p1&&Array.isArray(c?.areas),JSON.stringify(r).slice(0,300));
 if(r.status===200&&c&&sent){
  check('comparison post items equal the submitted answers',same(c.items?.post,sent.post),JSON.stringify(c.items?.post));
  check('comparison sat equals the submitted satisfaction answers',same(c.sat,sent.sat),JSON.stringify(c.sat));
  const pre=util.areaScores(c.items.pre),post=util.areaScores(sent.post);
  check('area pre/post/diff values are consistent with the scoring helper',c.areas.length===pre.length&&c.areas.every((x,i)=>x.pre===pre[i]&&x.post===post[i]&&x.diff===Math.round((post[i]-pre[i])*10)/10),JSON.stringify(c.areas));
  check('comparison carries the evaluation version and submit times and no personal data',!!c.evaluationVersion&&!!c.postSubmittedAt&&!/"(name|phone|birth|display_name)/i.test(JSON.stringify(c)),JSON.stringify(Object.keys(c)));
 }else check('state file has the submitted answers of p1 (run core first)',!!sent);
 r=await call('/secondcareer-admin-directory?includeAssignments=true',adm);
 const row=(r.data?.participants||[]).find(p=>p.id===p1);
 check('admin directory shows postStatus submitted and no answers',r.status===200&&row?.postStatus==='submitted'&&!('answers' in row),JSON.stringify(row));
 if(!cou){console.log('SKIP counselor checks: COUNSELOR_TOKEN not provided (the counselor assigned to p1 is required)');return}
 // --- counselor: pre answers may be visible, post answers and comparison must not be
 r=await call('/secondcareer-admin-post-compare?id='+p1,cou);
 check('counselor cannot use the admin comparison',r.status===401||r.status===403,JSON.stringify(r));
 r=await call('/secondcareer-assessment?compare='+p1,cou);
 check('counselor comparison request is refused',r.status===403,JSON.stringify(r));
 r=await call('/secondcareer-assessment',cou);
 const text=JSON.stringify(r.data||{});
 // post answers have the shape {post:[..],sat:{..}}; pre answers (reg/goal/expect/done/pre) are allowed for the counselor's own participants
 check('counselor list has no post answers or satisfaction data',r.status===200&&!/"sat"\s*:/.test(text)&&!/"post"\s*:\s*\[/.test(text),text.slice(0,300));
 check('counselor list has no link management data',!/"expires_at"|"enabled"|"organization_id"|"link_id"/.test(JSON.stringify(r.data?.postLinks||{})),JSON.stringify(r.data?.postLinks));
 check('counselor list reports the link feature and status only',r.data?.postLinkEnabled===true&&r.data?.postAssessments!==undefined,JSON.stringify({postLinkEnabled:r.data?.postLinkEnabled}));
 // --- counselor Data API (PostgREST): post answers, post history and the new tables must be unreadable
 const rest=async t=>{const x=await call(BASE.replace('/functions/v1','/rest/v1/')+t,cou);return x};
 for(const [label,q] of [['post assessments','assessments?phase=eq.post&select=id,answers&limit=5'],['post history','assessment_history?action=like.post-*&select=id&limit=5'],
   ['link sessions','post_link_sessions?select=id&limit=5'],['link requests','post_link_requests?select=request_id&limit=5'],['link events','post_link_events?select=id&limit=5'],['link limits','post_link_limits?select=link_id&limit=5']]){
  const x=await rest(q);const rows=Array.isArray(x.data)?x.data.length:0;
  check('counselor Data API cannot read '+label,x.status!==200||rows===0,x.status+' rows='+rows);
 }
 const ctl=await rest('assessments?phase=eq.pre&select=id&limit=1');
 console.log('INFO control: counselor Data API read of pre assessments ->',ctl.status,Array.isArray(ctl.data)?ctl.data.length+' rows':'(not rows)');
}

const stage=process.argv[2];
const stages={core,finish,blocked,expired,resumed,admin};
if(!stages[stage]){console.error('usage: node supabase/checks/post-link-real-verify.mjs core|finish|blocked|expired|resumed|admin');process.exit(2)}
await stages[stage]();
console.log(`\n${stage}: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
