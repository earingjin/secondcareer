// STEP 4 real-environment verification of the no-login post link (synthetic data only).
// Run from the repository root: node supabase/checks/post-link-real-verify.mjs <stage>
//   stages: core | blocked | resumed | admin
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
 r=await match(b,IDS.p1);check('re-match returns the previous draft (policy: resume)',r.status===200&&r.data?.status==='draft'&&same(r.data?.answers,A1)&&r.data?.version===v1,JSON.stringify(r));
 r=await draft(a,v1,A2);check('old session can no longer write',r.status===403,JSON.stringify(r));
 r=await draft(b,v1,A2);check('new session saves from the latest version',r.status===200&&r.data?.version===v1+1,JSON.stringify(r));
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
 // 6. parallel duplicate submit in one session, then the final lock
 const sets=await Promise.all([submit(b,v2,A2),submit(b,v2,A2),submit(b,v2,A2)]);
 const ok=sets.filter(s=>s.status===200&&s.data?.status==='submitted').length;
 check('parallel duplicate submits: at least one submitted, the rest 200/409 only',ok>=1&&sets.every(s=>s.status===200||s.status===409),JSON.stringify(sets));
 r=await draft(b,v2+1,A1);check('submitted post is locked against drafts',r.status===409,JSON.stringify(r));
 r=await match(session(),IDS.p1);check('matching a submitted participant is refused',r.status===409&&r.data?.error==='ALREADY_SUBMITTED',JSON.stringify(r));
 state.p1Final={answers:A2};
 // 7. attempt limit on a dedicated identity (6th attempt of the same phone is limited)
 const rl=[];for(let i=0;i<6;i++)rl.push((await match(session(),{...IDS.pRl,birthDate:`19${60+i}-01-01`})).status);
 check('attempt limit: five refusals then 429',rl.slice(0,5).every(s=>s===403)&&rl[5]===429,JSON.stringify(rl));
 save();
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
 r=await draft(s.session,r.data?.version??s.version,answers(1));check('write works again',r.status===200,JSON.stringify(r));
}

async function admin(){
 const key=need('SUPABASE_ANON_KEY'),adm=need('ADMIN_TOKEN'),cou=need('COUNSELOR_TOKEN'),p1=need('P1_ID');
 const get=async(p,tok)=>{const r=await fetch(BASE+p,{headers:{apikey:key,Authorization:'Bearer '+tok}});let d=null;try{d=await r.json()}catch{}return {status:r.status,data:d}};
 let r=await get('/secondcareer-admin-post-compare?id='+p1,adm);
 check('admin reads the pre/post comparison of the submitted participant',r.status===200&&r.data&&typeof r.data==='object',JSON.stringify(r).slice(0,300));
 r=await get('/secondcareer-admin-directory?includeAssignments=true',adm);
 const row=(r.data?.participants||[]).find(p=>p.id===p1);
 check('admin directory shows postStatus submitted and no answers',r.status===200&&row?.postStatus==='submitted'&&!('answers' in row),JSON.stringify(row));
 r=await get('/secondcareer-admin-post-compare?id='+p1,cou);
 check('counselor cannot use the admin comparison',r.status===401||r.status===403,JSON.stringify(r));
 r=await get('/secondcareer-assessment?compare='+p1,cou);
 check('counselor comparison request is refused',r.status===403,JSON.stringify(r));
 r=await get('/secondcareer-assessment',cou);
 const text=JSON.stringify(r.data||{});
 check('counselor list exposes post status only (no post answers, no link admin data)',r.status===200&&!/"answers"/.test(text)&&!/"expires_at"|"name"\s*:\s*"[^"]*링크/.test(text),text.slice(0,300));
 check('counselor list reports the link feature',r.data?.postLinkEnabled===true,JSON.stringify({postLinkEnabled:r.data?.postLinkEnabled,postLinks:r.data?.postLinks}));
}

const stage=process.argv[2];
const stages={core,blocked,resumed,admin};
if(!stages[stage]){console.error('usage: node supabase/checks/post-link-real-verify.mjs core|blocked|resumed|admin');process.exit(2)}
await stages[stage]();
console.log(`\n${stage}: ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
