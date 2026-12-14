import {readBody} from '../secondcareer-assessment/shared/pre-validation.ts';
import {cleanAnswers} from '../secondcareer-assessment/shared/post-validation.ts';
import {normalizeIdentity} from '../secondcareer-assessment/shared/post-identity.ts';

// STEP 4: post-assessment without login. The participant is identified by matching the name, phone
// number and birth date typed here against a submitted pre-assessment (server side, exactly one
// match in the link's scope). This is identification by matching personal information, not proof of
// owning the phone or the record. The only public capability is a session that is valid for this one
// post-assessment; nothing here lists, searches or returns pre-assessment data or other people.
const headers={'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST, OPTIONS'};
const reply=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export async function digest(v:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)))).map(x=>x.toString(16).padStart(2,'0')).join('')}
const STATUS:Record<string,number>={NOT_FOUND:403,MATCH_FAILED:403,RATE_LIMITED:429,CONFLICT:409,LOCKED:409,REQUEST_REUSED:409,ALREADY_SUBMITTED:409};
const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const KEYS=['action','linkId','sessionId','accessToken','requestId','version','answers','identity'];

export function makeHandler(db:any,config:()=>{enabled:boolean,pepper:string}){return async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({error:'METHOD_NOT_ALLOWED'},405);
 const {enabled,pepper}=config();
 if(!enabled||pepper.length<16)return reply({error:'NOT_CONFIGURED'},503);
 try{
  const b=await readBody(req);
  if(!b||Array.isArray(b)||!['match','read','draft','submit','status'].includes(b.action)||Object.keys(b).some(k=>!KEYS.includes(k))||
    !uuid(b.linkId)||!uuid(b.sessionId)||typeof b.accessToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(b.accessToken))return reply({error:'INVALID_INPUT'},400);
  const write=['draft','submit'].includes(b.action);
  if(write&&(!uuid(b.requestId)||!Number.isSafeInteger(b.version)||b.version<0))return reply({error:'INVALID_INPUT'},400);
  if(b.action==='match'&&Object.keys(b).some(k=>['answers','version','requestId'].includes(k)))return reply({error:'INVALID_INPUT'},400);
  if(!['match'].includes(b.action)&&Object.hasOwn(b,'identity'))return reply({error:'INVALID_INPUT'},400);
  if(!write&&Object.hasOwn(b,'answers'))return reply({error:'INVALID_INPUT'},400);
  let key=null,subjectPhone=null,subjectIdentity=null,answers=null;
  if(b.action==='match'){
   const id=b.identity;
   if(!id||typeof id!=='object'||Array.isArray(id)||Object.keys(id).some(k=>!['name','phone','birthDate'].includes(k)))return reply({error:'INVALID_INPUT'},400);
   const n=normalizeIdentity(id);
   // An invalid form is indistinguishable from a person who does not match.
   if(!n)return reply({error:'MATCH_FAILED'},403);
   key=`${n.name}|${n.phone}|${n.birth}`;
   // Rate-limit subjects carry a server secret, so the database never stores the raw identity.
   subjectPhone=await digest(`${pepper}|phone|${b.linkId}|${n.phone}`);
   subjectIdentity=await digest(`${pepper}|identity|${b.linkId}|${n.name}|${n.birth}`);
  }
  if(write){
   // The same validation the logged-in path uses; client scores, identity and result fields are rejected.
   answers=cleanAnswers(b.answers,b.action==='submit');
   if(!answers)return reply({error:b.action==='submit'?'ANSWERS_INCOMPLETE':'INVALID_INPUT'},400);
  }
  const fingerprint=await digest(JSON.stringify(canonical({action:b.action,version:b.version??null,answers})));
  const {data,error}=await db.rpc('secondcareer_post_link_v1',{p_action:b.action,p_link:b.linkId,p_session:b.sessionId,p_hash:await digest(b.accessToken),
   p_request:write?b.requestId:null,p_fingerprint:write?fingerprint:null,p_version:b.version??null,p_key:key,p_subject_phone:subjectPhone,p_subject_identity:subjectIdentity,p_answers:answers});
  if(error||!data||typeof data!=='object')return reply({error:'STORAGE_UNAVAILABLE'},503);
  if(data.error)return reply({error:data.error},STATUS[data.error]||503);
  if(!['draft','submitted'].includes(data.status)||!Number.isSafeInteger(data.version)||data.version<0)return reply({error:'STORAGE_UNAVAILABLE'},503);
  // Deliberate projection: status, version and the participant's own post draft only. Never participant IDs,
  // names, pre-assessment answers or results, comparison data or candidate information.
  const draft=['match','read'].includes(b.action)&&data.status==='draft'&&data.answers?cleanAnswers(data.answers):null;
  return reply({sessionId:b.sessionId,status:data.status,version:data.version,expiresAt:data.expiresAt??null,
   ...(data.submittedAt?{submittedAt:data.submittedAt}:{}),...(draft?{answers:draft}:{})});
 }catch(e){const bad=e instanceof SyntaxError||(e as Error)?.message==='INPUT';return reply({error:bad?'INVALID_INPUT':'SERVER_ERROR'},bad?400:500)}
}}
