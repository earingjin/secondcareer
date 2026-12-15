import {APIError,failure,headers,readBody,secretDigest} from '../_shared/registration-http.ts';
import {authenticateAdmin,chunks,readAll,readOrganizationCounselors} from '../_shared/admin-access.ts';
import {generateTemporaryPassword} from '../_shared/temporary-password.ts';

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
      if(b?.action==='profile')return reply(await editProfile(admin,profile.organization_id,b,registrationEnabled));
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
        // Last step, after every write of this request: a concurrent reissue may have replaced the password meanwhile. Only the
        // request whose digest is still stored holds the valid password; the other one answers "unconfirmed" and shows nothing.
        const check=await admin.auth.admin.getUserById(id);
        if(check.error||check.data?.user?.app_metadata?.temporary_password_digest!==digest||check.data.user.app_metadata.password_reissue_request_id!==requestId)throw Error();
      }catch{throw new APIError('COUNSELOR_PASSWORD_UNCONFIRMED',503)}
      return reply({requestId,counselorId:id,temporaryPassword:password});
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
      const counselors=profiles.map(p=>({id:p.user_id,name:p.display_name||p.user_id,loginId:mappings.get(p.user_id)||null,
        phone:details.get(p.user_id)?.phone??null,email:details.get(p.user_id)?.email??null,
        status:p.counselor_status,updatedAt:p.counselor_status_updated_at}));
      return reply({counselors,lifecycleAvailable,registrationAvailable:Deno.env.get('SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED')==='true'});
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
    const {error:reserveError}=await admin.from('counselor_registration_requests').insert({id:requestId,actor_user_id:user.id,organization_id:profile.organization_id,login_id:loginId,display_name:name,contact_phone:contactTel,contact_email:contactMail,contact_provided:contactProvided});
    if(reserveError)throw new APIError(reserveError.code==='23505'?'COUNSELOR_ALREADY_REQUESTED':'COUNSELOR_NOT_CONFIGURED',reserveError.code==='23505'?409:503);
    const password=generateTemporaryPassword(),passwordDigest=await secretDigest(password),email='sp-'+await secretDigest(loginId)+'@accounts.example.invalid';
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
      return reply({counselorId:args.new_user_id,name,loginId,contactSaved:contactProvided,temporaryPassword:password},201);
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
// Compare-and-set against the values the administrator saw ("expected"): a concurrent change makes the write affect zero rows and the
// request ends in COUNSELOR_UPDATE_CONFLICT. Two tables cannot change in one transaction without a new RPC, so a failure after the first
// write is reported as COUNSELOR_UPDATE_PARTIAL (nothing is retried automatically; the screen reloads the stored values).
async function editProfile(admin:any,org:string,b:Record<string,unknown>,enabled:boolean){
  if(!enabled)throw new APIError('COUNSELOR_NOT_CONFIGURED',503);
  const e=b.expected as Record<string,unknown>;
  if(Object.keys(b).some(k=>!['action','counselorId','name','phone','email','expected'].includes(k))||!uuid(b.counselorId)||
     !e||typeof e!=='object'||Array.isArray(e)||Object.keys(e).length!==3||!('name' in e)||!('phone' in e)||!('email' in e)||
     typeof e.name!=='string'||!nullable(e.phone)||!nullable(e.email))throw new APIError('INVALID_REQUEST');
  const id=(b.counselorId as string).toLowerCase(),name=typeof b.name==='string'?b.name.trim():'';
  if(!validName(name))throw new APIError('INVALID_REQUEST');
  const phone=contactPhone(b.phone),email=contactEmail(b.email);
  const {data:target,error:targetError}=await admin.from('user_profiles').select('user_id,display_name,counselor_status').eq('user_id',id)
    .eq('organization_id',org).eq('role','counselor').maybeSingle();
  if(targetError)throw new APIError('COUNSELOR_QUERY_FAILED',503);
  if(!target)throw new APIError('FORBIDDEN',403);
  if(target.counselor_status==='deleted')throw new APIError('COUNSELOR_NOT_EDITABLE',409);
  const current=(await readDetails(admin,org,[id])).get(id)??null;
  const now={name:target.display_name,phone:current?.phone??null,email:current?.email??null};
  const answer=()=>({counselorId:id,name,phone,email});
  if(now.name===name&&now.phone===phone&&now.email===email)return answer();             // already stored: a repeated request is harmless
  if(now.name!==e.name||now.phone!==e.phone||now.email!==e.email)throw new APIError('COUNSELOR_UPDATE_CONFLICT',409);
  let wrote=false;
  const partial=()=>new APIError(wrote?'COUNSELOR_UPDATE_PARTIAL':'COUNSELOR_UPDATE_CONFLICT',wrote?503:409);
  if(now.name!==name){
    const {data,error}=await admin.from('user_profiles').update({display_name:name}).eq('user_id',id).eq('organization_id',org).eq('role','counselor')
      .eq('display_name',now.name).in('counselor_status',['active','suspended']).select('user_id');
    if(error||!Array.isArray(data))throw new APIError('COUNSELOR_UPDATE_UNCONFIRMED',503);
    if(data.length!==1)throw new APIError('COUNSELOR_UPDATE_CONFLICT',409);
    wrote=true;
  }
  if(now.phone!==phone||now.email!==email){
    try{
      if(current){
        let q=admin.from('counselor_details').update({phone,contact_email:email}).eq('user_id',id).eq('organization_id',org);
        q=now.phone===null?q.is('phone',null):q.eq('phone',now.phone);
        q=now.email===null?q.is('contact_email',null):q.eq('contact_email',now.email);
        const {data,error}=await q.select('user_id');
        if(error||!Array.isArray(data))throw Error();
        if(data.length!==1)throw partial();
      }else if(phone!==null||email!==null){
        // First contact data of an account created without any: the primary key makes a concurrent first write fail instead of overwrite.
        const {error}=await admin.from('counselor_details').insert({user_id:id,organization_id:org,phone,contact_email:email});
        if(error)throw error.code==='23505'?partial():Error();
      }
    }catch(error){throw error instanceof APIError?error:new APIError(wrote?'COUNSELOR_UPDATE_PARTIAL':'COUNSELOR_UPDATE_UNCONFIRMED',503)}
  }
  return answer();
}
Deno.serve(handleAdminCounselors);
