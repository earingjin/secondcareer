import {APIError,failure,headers,readBody,secretDigest} from '../_shared/registration-http.ts';
import {authenticateAdmin,chunks,readAll,readOrganizationCounselors} from '../_shared/admin-access.ts';
import {generateTemporaryPassword} from '../_shared/temporary-password.ts';
import {keyDiagnostics,open,seal,vaultConfigured} from '../_shared/temp-password-vault.ts';

const cors={...headers,'Access-Control-Allow-Methods':'GET, POST, PATCH, PUT, OPTIONS'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const statuses=['active','suspended','deleted'];
const timestamp=(v:unknown)=>typeof v==='string'&&v.length<=40&&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
// 6-C2-3 personal data. The patterns equal the CHECK constraints of counselor_details (c01-counselor-details.sql); the database stays the last gate.
const PHONE=/^\+?[0-9]{8,15}$/, EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const validName=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=100&&/^\S(?:[\s\S]*\S)?$/.test(v)&&!/[\u0000-\u001f\u007f]/.test(v);
// Optional values: absent, null or blank means "none". Anything else must normalise to a valid value, otherwise the request is invalid.
function contactPhone(v:unknown):string|null{
  if(v===undefined||v===null)return null;
  if(typeof v!=='string'||v.length>40)throw new APIError('INVALID_REQUEST');
  const s=v.trim().replace(/[\s().-]/g,'');
  if(!s)return null;
  if(!PHONE.test(s))throw new APIError('INVALID_REQUEST');
  return s;
}
function contactEmail(v:unknown):string|null{
  if(v===undefined||v===null)return null;
  if(typeof v!=='string'||v.length>300)throw new APIError('INVALID_REQUEST');
  const s=v.trim().toLowerCase();
  if(!s)return null;
  if(s.length>254||!EMAIL.test(s)||/[\u0000-\u001f\u007f]/.test(s))throw new APIError('INVALID_REQUEST');
  return s;
}
const nullable=(v:unknown)=>v===null||typeof v==='string';
export async function handleAdminCounselors(req:Request){
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(!['GET','POST','PATCH','PUT'].includes(req.method))return reply({error:'METHOD_NOT_ALLOWED'},405);
  try{
    const {admin,profile,user,params}=await authenticateAdmin(req,req.method==='GET'?['status','counselorId','view']:[]);
    const lifecycleAvailable=Deno.env.get('SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED')==='true';
    const registrationEnabled=Deno.env.get('SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED')==='true';
    if(req.method==='PATCH'){
      // The lifecycle contract (exactly four keys, no "action") is unchanged. A body with action "profile" edits name, phone and
      // real e-mail only. Without the lifecycle flag an unreadable body keeps answering COUNSELOR_LIFECYCLE_DISABLED.
      let b:Record<string,unknown>|null=null;
      try{b=await readBody(req)}catch(error){if(lifecycleAvailable)throw error}
      if(b?.action==='profile')return reply(await editProfile(admin,user.id,profile.organization_id,b,registrationEnabled));
      // D6-06: shows the current temporary password of one counselor, only on this explicit request. PATCH (not GET) so no cache or link can hold it.
      if(b?.action==='temp-password')return reply(await revealPassword(admin,user.id,profile.organization_id,b));
      if(!lifecycleAvailable||!b)throw new APIError('COUNSELOR_LIFECYCLE_DISABLED',503);
      if(Object.keys(b).length!==4||!uuid(b.counselorId)||!uuid(b.requestId)||!statuses.includes(b.status)||
         !timestamp(b.expectedUpdatedAt))throw new APIError('INVALID_REQUEST');
      const {data,error}=await admin.rpc('secondcareer_change_counselor_status_v1',{
        p_actor:user.id,p_org:profile.organization_id,p_counselor:b.counselorId,p_status:b.status,
        p_expected:b.expectedUpdatedAt,p_request:b.requestId
      });
      if(error?.code==='42501')throw new APIError('FORBIDDEN',403);
      if(error?.code==='40001'||error?.code==='23505')throw new APIError('COUNSELOR_STATUS_CONFLICT',409);
      if(error?.code==='22023')throw new APIError('COUNSELOR_STATUS_DENIED',400);
      if(error||data?.requestId!==b.requestId.toLowerCase()||data.counselorId!==b.counselorId.toLowerCase()||
         data.status!==b.status||!timestamp(data.updatedAt))throw new APIError('COUNSELOR_STATUS_UNCONFIRMED',503);
      return reply({requestId:data.requestId,counselorId:data.counselorId,status:data.status,updatedAt:data.updatedAt});
    }
    if(req.method==='PUT'){
      // Temporary password reissue for an ACTIVE counselor of the administrator's organization. The Auth user id,
      // login id, assignments and records stay. The password only travels in this response; Auth stores its hash and
      // app_metadata only a keyed digest. requestId makes a retry safe: the same id never reissues twice.
      if(!lifecycleAvailable)throw new APIError('COUNSELOR_LIFECYCLE_DISABLED',503);
      const b=await readBody(req);
      if(Object.keys(b).length!==2||!uuid(b.counselorId)||!uuid(b.requestId))throw new APIError('INVALID_REQUEST');
      const id=b.counselorId.toLowerCase(),requestId=b.requestId.toLowerCase();
      const {data:target,error:targetError}=await admin.from('user_profiles').select('user_id,counselor_status,counselor_sessions_revoked_at').eq('user_id',id)
        .eq('organization_id',profile.organization_id).eq('role','counselor').maybeSingle();
      if(targetError)throw new APIError('COUNSELOR_QUERY_FAILED',503);
      if(!target)throw new APIError('FORBIDDEN',403);
      if(target.counselor_status!=='active')throw new APIError('COUNSELOR_NOT_ACTIVE',409);
      await requireVault(admin);
      const found=await admin.auth.admin.getUserById(id);
      if(found.error||found.data?.user?.id!==id)throw new APIError('COUNSELOR_QUERY_FAILED',503);
      const meta=found.data.user.app_metadata||{};
      // Every processed request id is remembered (last 50), not only the latest one, so A then B then A cannot reissue twice.
      const seen:string[]=Array.isArray(meta.password_reissue_ids)?meta.password_reissue_ids.filter((x:unknown)=>typeof x==='string'):[];
      if(seen.includes(requestId)){
        // The only retry that may proceed is the last request whose session revocation never completed. That attempt always
        // ended in an error, so its password was never shown and a fresh one can be issued for the same request.
        const at=Date.parse(meta.password_reissued_at||''),revokedAt=Date.parse(target.counselor_sessions_revoked_at||'');
        const unfinished=meta.password_reissue_request_id===requestId&&Number.isFinite(at)&&!(Number.isFinite(revokedAt)&&revokedAt>=at);
        if(!unfinished)throw new APIError('PASSWORD_REISSUE_ALREADY_PROCESSED',409);
      }
      const password=generateTemporaryPassword(),digest=await secretDigest(password),issuedAt=new Date();
      // After this point every failure is ambiguous: say so, never reveal or log the password.
      let stored=false;
      try{
        const changed=await admin.auth.admin.updateUserById(id,{password,app_metadata:{...meta,must_change_password:true,temporary_password_digest:digest,
          password_reissue_request_id:requestId,password_reissue_ids:[...seen.filter(x=>x!==requestId),requestId].slice(-50),
          password_reissued_at:issuedAt.toISOString(),password_reissued_by:user.id}});
        if(changed.error)throw Error();
        // Revoke every session that started before this moment (same boundary the status change uses). It also fails if the
        // account stopped being active meanwhile, so a suspended or deleted account never gets a password back.
        const revoked=await admin.from('user_profiles').update({counselor_sessions_revoked_at:new Date(Math.max(Date.now(),issuedAt.getTime()+1)).toISOString()})
          .eq('user_id',id).eq('organization_id',profile.organization_id).eq('role','counselor').eq('counselor_status','active').select('user_id');
        if(revoked.error||!Array.isArray(revoked.data)||revoked.data.length!==1)throw Error();
        // D6-06: keep the encrypted password so the administrator can look it up until the counselor changes it. The issue id is this request id
        // (the same value Auth keeps as password_reissue_request_id). A failure here is not fatal: the state becomes "reissue required".
        stored=await storePassword(admin,user.id,profile.organization_id,id,requestId,password,issuedAt);
        // Last step, after every write of this request: a concurrent reissue may have replaced the password meanwhile. Only the
        // request whose digest is still stored holds the valid password; the other one answers "unconfirmed" and shows nothing.
        const check=await admin.auth.admin.getUserById(id);
        if(check.error||check.data?.user?.app_metadata?.temporary_password_digest!==digest||check.data.user.app_metadata.password_reissue_request_id!==requestId)throw Error();
      }catch{
        // This request lost to a newer one (or could not be confirmed): its stored ciphertext must not outlive it.
        if(stored)await discard(admin,profile.organization_id,id,'stale',requestId);
        throw new APIError('COUNSELOR_PASSWORD_UNCONFIRMED',503);
      }
      // The password is never part of this response (D6-06): it is looked up on request, from the encrypted copy.
      return reply({requestId,counselorId:id,passwordState:stored?'available':'reissue-required'});
    }
    if(req.method==='GET'){
      if(params.has('counselorId')){
        const id=params.get('counselorId');
        if(!uuid(id)||(params.size!==1&&!(params.size===2&&params.get('view')==='assignment-count')))throw new APIError('INVALID_REQUEST');
        const {data:target,error:targetError}=await admin.from('user_profiles').select('user_id').eq('user_id',id)
          .eq('organization_id',profile.organization_id).eq('role','counselor').maybeSingle();
        if(targetError)throw new APIError('COUNSELOR_QUERY_FAILED',503);
        if(!target)throw new APIError('FORBIDDEN',403);
        if(params.get('view')==='assignment-count'){
          const rows=await readAll(()=>admin.from('participants').select('id').eq('organization_id',profile.organization_id).eq('counselor_user_id',id),'id');
          return reply({counselorId:target.user_id,assignedCount:rows.length});
        }
        const {data,error}=await admin.from('counselor_access_events').select('request_id,before_status,after_status,changed_at')
          .eq('organization_id',profile.organization_id).eq('counselor_id',id)
          .order('changed_at',{ascending:false}).order('request_id',{ascending:false}).limit(50);
        if(error||!Array.isArray(data))throw new APIError('COUNSELOR_QUERY_FAILED',503);
        return reply({counselorId:target.user_id,history:data});
      }
      // D6-06 setup diagnosis: only step names, ok flags and fixed codes (never a key, hash or password).
      if(params.get('view')==='temp-password-diagnostics'&&params.size===1)return reply(await tempPasswordDiagnostics(admin));
      if(params.has('view'))throw new APIError('INVALID_REQUEST');
      const filter=params.get('status')??'current';
      if(!['current',...statuses].includes(filter))throw new APIError('INVALID_REQUEST');
      const all=await readOrganizationCounselors(admin,profile.organization_id,'user_id,display_name,counselor_status,counselor_status_updated_at');
      if(!all.every(p=>statuses.includes(p.counselor_status)&&timestamp(p.counselor_status_updated_at)))throw new APIError('COUNSELOR_QUERY_FAILED',503);
      const profiles=all.filter(p=>filter==='current'?p.counselor_status!=='deleted':p.counselor_status===filter);
      const mappings=new Map<string,string>(),loginIds=new Set<string>();
      for(const ids of chunks(profiles.map(p=>p.user_id),100)){
        const allowed=new Set(ids);let offset=0;
        // Offset pagination is deliberate: keyset pagination by user_id alone
        // can silently skip duplicate mappings at a page boundary.
        for(;;){
          const {data,error}=await admin.from('server_login_lookup').select('user_id,login_id').in('user_id',ids)
            .order('user_id',{ascending:true}).order('login_id',{ascending:true}).range(offset,offset+99);
          if(error||!Array.isArray(data))throw new APIError('COUNSELOR_QUERY_FAILED',503);
          if(!data.length)break;
          for(const m of data){
            if(!allowed.has(m.user_id)||mappings.has(m.user_id)||typeof m.login_id!=='string'||
              !/^[a-z0-9][a-z0-9_-]{5,31}$/.test(m.login_id)||loginIds.has(m.login_id))throw new APIError('COUNSELOR_QUERY_FAILED',503);
            mappings.set(m.user_id,m.login_id);loginIds.add(m.login_id);
          }
          offset+=data.length;
        }
      }
      // Phone and real e-mail of the same organization (counselor_details). Accounts created before 6-C have no row.
      const details=await readDetails(admin,profile.organization_id,profiles.map(p=>p.user_id));
      // D6-06 password state per counselor. null = the feature is not set up (key or database objects missing): the screen then hides it.
      const states=await vaultConfigured()?await readPasswordStates(admin,profile.organization_id,profiles.map(p=>p.user_id)):null;
      const passwordState=(p:any)=>{
        if(!states)return null;
        const st=states.get(p.user_id),base=st==='active'?'available':st==='changed'?'changed':'reissue-required';
        return p.counselor_status!=='active'&&base==='available'?'inactive':base;
      };
      const counselors=profiles.map(p=>({id:p.user_id,name:p.display_name||p.user_id,loginId:mappings.get(p.user_id)||null,
        phone:details.get(p.user_id)?.phone??null,email:details.get(p.user_id)?.email??null,
        status:p.counselor_status,updatedAt:p.counselor_status_updated_at,passwordState:passwordState(p)}));
      return reply({counselors,lifecycleAvailable,registrationAvailable:Deno.env.get('SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED')==='true',temporaryPasswordAvailable:!!states});
    }
    // Enable only after the proposal, password gates, RPC permissions and Auth
    // hooks have been verified. Never fall back to non-atomic profile inserts.
    if(Deno.env.get('SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED')!=='true')throw new APIError('COUNSELOR_NOT_CONFIGURED',503);
    const b=await readBody(req),name=typeof b.name==='string'?b.name.trim():'',loginId=typeof b.loginId==='string'?b.loginId.trim().toLowerCase():'';
    if(Object.keys(b).some(k=>!['name','loginId','requestId','phone','email'].includes(k))||!uuid(b.requestId)||!validName(name)||!/^[a-z0-9][a-z0-9_-]{5,31}$/.test(loginId))throw new APIError('INVALID_REQUEST');
    const contactTel=contactPhone(b.phone),contactMail=contactEmail(b.email),contactProvided=contactTel!==null||contactMail!==null;
    const {data:existing,error:lookupError}=await admin.from('server_login_lookup').select('user_id').eq('login_id',loginId).maybeSingle();
    if(lookupError)throw new APIError('COUNSELOR_QUERY_FAILED',503);
    if(existing){
      const {data:existingProfile,error:profileError}=await admin.from('user_profiles')
        .select('organization_id,role,counselor_status').eq('user_id',existing.user_id).maybeSingle();
      if(profileError||!existingProfile)throw new APIError('COUNSELOR_QUERY_FAILED',503);
      if(existingProfile.organization_id===profile.organization_id&&existingProfile.role==='counselor'&&existingProfile.counselor_status==='deleted')
        throw new APIError('COUNSELOR_DELETED_LOGIN_ID',409);
      throw new APIError('LOGIN_ID_UNAVAILABLE',409);
    }
    const requestId=b.requestId.toLowerCase();
    await requireVault(admin);
    const {error:reserveError}=await admin.from('counselor_registration_requests').insert({id:requestId,actor_user_id:user.id,organization_id:profile.organization_id,login_id:loginId,display_name:name,contact_phone:contactTel,contact_email:contactMail,contact_provided:contactProvided});
    if(reserveError)throw new APIError(reserveError.code==='23505'?'COUNSELOR_ALREADY_REQUESTED':'COUNSELOR_NOT_CONFIGURED',reserveError.code==='23505'?409:503);
    const password=generateTemporaryPassword(),passwordDigest=await secretDigest(password),issuedAt=new Date(),email='sp-'+await secretDigest(loginId)+'@accounts.example.invalid';
    // After reservation any transport error is ambiguous. Do not release the
    // reservation, delete Auth, create again, log a password or disclose it.
    try{
      const created=await admin.auth.admin.createUser({email,password,email_confirm:true,app_metadata:{must_change_password:true,temporary_password_digest:passwordDigest,registration_request_id:requestId}});
      if(created.error||!created.data?.user)throw Error();
      const newUser=created.data.user;
      // auth_matches validates identity/request/password gate inside the RPC;
      // its existing contract does not validate the temporary password digest.
      if(!uuid(newUser.id)||newUser.email!==email||newUser.app_metadata?.registration_request_id!==requestId||
        newUser.app_metadata?.must_change_password!==true||newUser.app_metadata?.temporary_password_digest!==passwordDigest)throw Error();
      const args={request_id:requestId,new_user_id:created.data.user.id,new_internal_email:email};
      let result;
      try{result=await admin.rpc('secondcareer_complete_counselor_registration_v2',args)}catch{result=null}
      // The v2 transaction stores profile, login mapping and personal data together; contactSaved must confirm it.
      const valid=(r:any)=>!r?.error&&r?.data?.counselorId===args.new_user_id&&r?.data?.loginId===loginId&&r?.data?.contactSaved===contactProvided;
      // Same idempotent transaction locks the request and confirms exactly the
      // same Auth user. This never repeats Auth creation or reveals old secrets.
      if(!valid(result))result=await admin.rpc('secondcareer_complete_counselor_registration_v2',args);
      if(!valid(result))throw Error();
      // D6-06: the issue result carries no password. The encrypted copy is stored now (issue id = request id = Auth registration_request_id);
      // if that fails the account still exists and the state says "reissue required".
      const stored=await storePassword(admin,user.id,profile.organization_id,args.new_user_id,requestId,password,issuedAt);
      return reply({counselorId:args.new_user_id,name,loginId,contactSaved:contactProvided,passwordState:stored?'available':'reissue-required'},201);
    }catch{throw new APIError('COUNSELOR_OUTCOME_UNKNOWN',503)}
  }catch(error){const response=failure(error);return new Response(response.body,{status:response.status,headers:cors})}
}
async function readDetails(admin:any,org:string,ids:string[]){
  const out=new Map<string,{phone:string|null,email:string|null}>();
  for(const part of chunks(ids,100)){
    const allowed=new Set(part);let offset=0;
    for(;;){
      const {data,error}=await admin.from('counselor_details').select('user_id,phone,contact_email').eq('organization_id',org).in('user_id',part)
        .order('user_id',{ascending:true}).range(offset,offset+99);
      if(error||!Array.isArray(data))throw new APIError('COUNSELOR_QUERY_FAILED',503);
      if(!data.length)break;
      for(const d of data){
        if(!allowed.has(d.user_id)||out.has(d.user_id)||!nullable(d.phone)||!nullable(d.contact_email)||
           (d.phone!==null&&!PHONE.test(d.phone))||(d.contact_email!==null&&(d.contact_email.length>254||!EMAIL.test(d.contact_email))))throw new APIError('COUNSELOR_QUERY_FAILED',503);
        out.set(d.user_id,{phone:d.phone,email:d.contact_email});
      }
      offset+=data.length;
    }
  }
  return out;
}
// Edit name, phone and real e-mail of one counselor of the administrator's organization (active or suspended; deleted is closed).
// One database transaction does everything (c02-counselor-profile-update.sql): organization, role and status checks, the compare against
// the values the administrator saw ("expected") and the writes to both tables. The same profile row lock serialises it with a status
// change or deletion, so there is no partial save. If the function is not installed the edit stays closed (no fallback to separate writes).
async function editProfile(admin:any,actor:string,org:string,b:Record<string,unknown>,enabled:boolean){
  if(!enabled)throw new APIError('COUNSELOR_NOT_CONFIGURED',503);
  const e=b.expected as Record<string,unknown>;
  if(Object.keys(b).some(k=>!['action','counselorId','name','phone','email','expected'].includes(k))||!uuid(b.counselorId)||
     !e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).length!==3||!('name' in e)||!('phone' in e)||!('email' in e)||
     typeof e.name!=='string'||!nullable(e.phone)||!nullable(e.email))throw new APIError('INVALID_REQUEST');
  const id=(b.counselorId as string).toLowerCase(),name=typeof b.name==='string'?b.name.trim():'';
  if(!validName(name))throw new APIError('INVALID_REQUEST');
  const phone=contactPhone(b.phone),email=contactEmail(b.email);
  const {data,error}=await admin.rpc('secondcareer_update_counselor_profile_v1',{
    p_actor:actor,p_org:org,p_counselor:id,p_name:name,p_phone:phone,p_email:email,
    p_expected_name:e.name,p_expected_phone:e.phone,p_expected_email:e.email
  });
  if(error?.code==='42501')throw new APIError('FORBIDDEN',403);
  if(error?.code==='40001')throw new APIError('COUNSELOR_UPDATE_CONFLICT',409);
  if(error?.code==='55000')throw new APIError('COUNSELOR_NOT_EDITABLE',409);
  if(error?.code==='22023'||error?.code==='23514')throw new APIError('INVALID_REQUEST');
  if(error?.code==='PGRST202'||error?.code==='42883')throw new APIError('COUNSELOR_NOT_CONFIGURED',503);
  if(error||!data||data.counselorId!==id||data.name!==name||data.phone!==phone||data.email!==email)throw new APIError('COUNSELOR_UPDATE_UNCONFIRMED',503);
  return {counselorId:id,name,phone,email};
}
// ---- D6-06 temporary password vault helpers --------------------------------------------------------------------------------------------
// Issue id of the password Auth currently holds: the latest reissue request, otherwise the registration request.
const issueOf=(meta:any):string|null=>typeof meta?.password_reissue_request_id==='string'?meta.password_reissue_request_id
  :typeof meta?.registration_request_id==='string'?meta.registration_request_id:null;
// Issuing or reissuing needs a working key and the C-03 objects. Checked before anything is created or changed, so a missing
// setup never leaves an account whose password nobody can retrieve.
// The four C-03 functions are probed too, with arguments their input validation always rejects (SQLSTATE 22023, before any read or write):
// a missing function or signature (PGRST202/42883), a missing EXECUTE grant (42501) or any other answer closes issuing.
const RPC_PROBES:[string,Record<string,unknown>][]=[
  ['secondcareer_store_counselor_temp_password_v1',{p_actor:null,p_org:null,p_counselor:null,p_issue:null,p_issued_at:null,p_cipher:null,p_nonce:null,p_key_version:null}],
  ['secondcareer_read_counselor_temp_password_v1',{p_actor:null,p_org:null,p_counselor:null}],
  ['secondcareer_record_temp_password_view_v1',{p_actor:null,p_org:null,p_counselor:null,p_issue:null,p_result:null}],
  ['secondcareer_discard_counselor_temp_password_v1',{p_org:null,p_counselor:null,p_reason:null,p_issue:null,p_at:null}]];
async function requireVault(admin:any){
  if(!await vaultConfigured())throw new APIError('TEMP_PASSWORD_NOT_CONFIGURED',503);
  const {error}=await admin.from('counselor_temp_passwords').select('counselor_id').limit(1);
  if(error)throw new APIError('TEMP_PASSWORD_NOT_CONFIGURED',503);
  const probes=await Promise.all(RPC_PROBES.map(([name,args])=>admin.rpc(name,args).then((r:any)=>r?.error?.code==='22023',()=>false)));
  if(!probes.every(Boolean))throw new APIError('TEMP_PASSWORD_NOT_CONFIGURED',503);
}
// Error codes are copied only if they look like a Postgres or PostgREST code; anything else is reported as ERROR.
const safeCode=(e:any)=>typeof e?.code==='string'&&/^[A-Za-z0-9_]{1,16}$/.test(e.code)?e.code:'ERROR';
async function tempPasswordDiagnostics(admin:any){
  const keys=await keyDiagnostics();
  const table=async(name:string,columns:string)=>{
    try{const {error}=await admin.from(name).select(columns).limit(1);return error?{ok:false,code:safeCode(error)}:{ok:true}}catch{return {ok:false,code:'TRANSPORT_ERROR'}}
  };
  const rpc=async(name:string,args:Record<string,unknown>)=>{
    // 22023 is what the function answers to these null arguments before it reads or writes anything.
    try{const r=await admin.rpc(name,args);if(r?.error?.code==='22023')return {ok:true};return {ok:false,code:r?.error?'RPC_'+safeCode(r.error):'RPC_UNEXPECTED_SUCCESS'}}catch{return {ok:false,code:'TRANSPORT_ERROR'}}
  };
  const [passwords,events,...functions]=await Promise.all([table('counselor_temp_passwords','counselor_id,organization_id,state,issue_id'),
    table('counselor_temp_password_events','counselor_id,organization_id,result'),...RPC_PROBES.map(([n,a])=>rpc(n,a))]);
  const rpcs:Record<string,unknown>={};RPC_PROBES.forEach(([n],i)=>{rpcs[n.replace(/^secondcareer_|_v1$/g,'')]=functions[i]});
  const all=[...Object.values(keys),passwords,events,...functions];
  return {temporaryPasswordReady:all.every((s:any)=>s.ok),keys,tables:{counselor_temp_passwords:passwords,counselor_temp_password_events:events},rpcs};
}
async function storePassword(admin:any,actor:string,org:string,counselor:string,issue:string,password:string,issuedAt:Date):Promise<boolean>{
  try{
    const sealed=await seal(password,{org,counselor,issue});
    const {error}=await admin.rpc('secondcareer_store_counselor_temp_password_v1',{p_actor:actor,p_org:org,p_counselor:counselor,p_issue:issue,
      p_issued_at:issuedAt.toISOString(),p_cipher:sealed.cipher,p_nonce:sealed.nonce,p_key_version:sealed.keyVersion});
    return !error;
  }catch{return false}
}
// Best effort: whatever happens, a stale or changed state is still refused at every lookup by the Auth comparison. The request is limited to
// the given issue id: if a newer issue owns the stored row by the time this runs, the database leaves that row alone.
async function discard(admin:any,org:string,counselor:string,reason:'changed'|'stale',issue:string,at:Date|null=null){
  try{await admin.rpc('secondcareer_discard_counselor_temp_password_v1',{p_org:org,p_counselor:counselor,p_reason:reason,p_issue:issue,p_at:at?at.toISOString():null})}catch{/* follow-up cleanup happens at the next lookup */}
}
async function readPasswordStates(admin:any,org:string,ids:string[]){
  const out=new Map<string,string>();
  for(const part of chunks(ids,100)){
    const allowed=new Set(part);let offset=0;
    for(;;){
      const {data,error}=await admin.from('counselor_temp_passwords').select('counselor_id,state').eq('organization_id',org).in('counselor_id',part)
        .order('counselor_id',{ascending:true}).range(offset,offset+99);
      if(error&&(error.code==='PGRST205'||error.code==='42P01'))return null;
      if(error||!Array.isArray(data))throw new APIError('COUNSELOR_QUERY_FAILED',503);
      if(!data.length)break;
      for(const d of data){
        if(!allowed.has(d.counselor_id)||out.has(d.counselor_id)||!['active','changed'].includes(d.state))throw new APIError('COUNSELOR_QUERY_FAILED',503);
        out.set(d.counselor_id,d.state);
      }
      offset+=data.length;
    }
  }
  return out;
}
// Look up the current temporary password of one counselor (administrator of the same organization only). The password leaves this function
// only after: current organization/role/status (database), latest Auth state (must still be a temporary password of the same issue),
// authenticated decryption bound to organization, counselor and issue, a match with Auth's keyed digest, and a successful history record.
async function revealPassword(admin:any,actor:string,org:string,b:Record<string,unknown>){
  if(Object.keys(b).length!==2||!uuid(b.counselorId))throw new APIError('INVALID_REQUEST');
  const id=(b.counselorId as string).toLowerCase();
  if(!await vaultConfigured())throw new APIError('TEMP_PASSWORD_NOT_CONFIGURED',503);
  const rpcFailure=(e:any)=>{
    if(e?.code==='42501')return new APIError('FORBIDDEN',403);
    if(e?.code==='PGRST202'||e?.code==='42883')return new APIError('TEMP_PASSWORD_NOT_CONFIGURED',503);
    return new APIError('TEMP_PASSWORD_UNCONFIRMED',503);
  };
  const read=await admin.rpc('secondcareer_read_counselor_temp_password_v1',{p_actor:actor,p_org:org,p_counselor:id}).then((r:any)=>r,()=>({error:{}}));
  if(read.error)throw rpcFailure(read.error);
  const row=read.data;
  if(!row||row.counselorId!==id||typeof row.status!=='string'||!['none','active','changed'].includes(row.state))throw new APIError('TEMP_PASSWORD_UNCONFIRMED',503);
  // Denials are recorded too (counselor, administrator, time, result - never the password). A failing record never turns a denial into a success.
  const log=async(result:string,issue:string|null)=>{
    try{return await admin.rpc('secondcareer_record_temp_password_view_v1',{p_actor:actor,p_org:org,p_counselor:id,p_issue:issue,p_result:result})}catch{return {error:{}}}
  };
  if(row.status!=='active'){await log('inactive',null);throw new APIError('COUNSELOR_NOT_ACTIVE',409)}
  if(row.state==='none'){await log('not_issued',null);throw new APIError('TEMP_PASSWORD_REISSUE_REQUIRED',409)}
  if(row.state==='changed'){await log('changed',null);throw new APIError('TEMP_PASSWORD_CHANGED',409)}
  if(typeof row.issueId!=='string'||typeof row.cipher!=='string'||typeof row.nonce!=='string'||typeof row.keyVersion!=='string')throw new APIError('TEMP_PASSWORD_UNCONFIRMED',503);
  const found=await admin.auth.admin.getUserById(id);
  if(found.error||found.data?.user?.id!==id)throw new APIError('COUNSELOR_QUERY_FAILED',503);
  const meta=found.data.user.app_metadata||{};
  if(meta.must_change_password!==true||typeof meta.temporary_password_digest!=='string'){
    // The counselor already set a own password. If the earlier cleanup failed, finish it now; the lookup stays closed either way.
    await discard(admin,org,id,'changed',row.issueId,new Date());await log('changed',row.issueId);throw new APIError('TEMP_PASSWORD_CHANGED',409);
  }
  if(issueOf(meta)!==row.issueId){await discard(admin,org,id,'stale',row.issueId);await log('stale',row.issueId);throw new APIError('TEMP_PASSWORD_REISSUE_REQUIRED',409)}
  const password=await open({cipher:row.cipher,nonce:row.nonce,keyVersion:row.keyVersion},{org,counselor:id,issue:row.issueId});
  if(password===null||await secretDigest(password)!==meta.temporary_password_digest){await log('failed',row.issueId);throw new APIError('TEMP_PASSWORD_UNAVAILABLE',503)}
  const recorded=await log('revealed',row.issueId);
  if(recorded.error||recorded.data?.recorded!==true||typeof recorded.data.allowed!=='boolean')throw new APIError('TEMP_PASSWORD_UNCONFIRMED',503);
  if(!recorded.data.allowed){
    throw new APIError(recorded.data.result==='inactive'?'COUNSELOR_NOT_ACTIVE':recorded.data.result==='changed'?'TEMP_PASSWORD_CHANGED':'TEMP_PASSWORD_REISSUE_REQUIRED',409);
  }
  // Last gate, after the record and immediately before the answer: Auth is read again. The first Auth read and the database check cannot see a
  // password change or a reissue that happened since (and a failed cleanup would leave the old ciphertext looking valid), so the password is
  // handed out only if Auth still holds exactly the password that was decrypted: temporary, same issue, same digest.
  const last=await admin.auth.admin.getUserById(id).then((r:any)=>r,()=>({error:{}}));
  const now=last.data?.user?.app_metadata;
  if(last.error||last.data?.user?.id!==id||!now||typeof now!=='object')throw new APIError('TEMP_PASSWORD_UNCONFIRMED',503);
  if(now.must_change_password!==true||typeof now.temporary_password_digest!=='string'){
    // The recorded "revealed" is corrected by a second entry, so the history does not claim a lookup that returned nothing.
    await discard(admin,org,id,'changed',row.issueId,new Date());await log('changed',row.issueId);throw new APIError('TEMP_PASSWORD_CHANGED',409);
  }
  if(issueOf(now)!==row.issueId||now.temporary_password_digest!==meta.temporary_password_digest){
    await discard(admin,org,id,'stale',row.issueId);await log('stale',row.issueId);throw new APIError('TEMP_PASSWORD_REISSUE_REQUIRED',409);
  }
  return {counselorId:id,temporaryPassword:password};
}
Deno.serve(handleAdminCounselors);
