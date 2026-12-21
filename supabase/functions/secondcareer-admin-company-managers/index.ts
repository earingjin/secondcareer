import {APIError,failure,headers,readBody,secretDigest} from '../_shared/registration-http.ts';
import {authenticateAdmin,readAll} from '../_shared/admin-access.ts';
import {generateTemporaryPassword} from '../_shared/temporary-password.ts';
import {managerEnabled} from '../_shared/company-manager-access.ts';
import {impactKey,confirmedImpact} from '../_shared/business-impact.ts';
const cors={...headers,'Access-Control-Allow-Methods':'GET, POST, PATCH, OPTIONS'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const DELETE_RPC='secondcareer_delete_company_manager_v1';
// 6-C6: account deletion (= permanent access revocation) needs the reviewed SQL (c06-company-manager-deletion.sql).
// Before it is applied the RPC is missing and deletion stays closed. The probe passes only nulls, which the real
// function refuses with 22023 before reading or writing anything.
async function deleteAvailable(admin:any){
  try{const {error}=await admin.rpc(DELETE_RPC,{p_actor:null,p_org:null,p_manager:null,p_expected_status:null,p_request:null});return error?.code==='22023'}
  catch{return false}
}
// Counts shown before a deletion: companies this account can open now (active companies) and in total.
async function managerImpact(admin:any,org:string,account:any){
  const links=await readAll(()=>admin.from('company_manager_access').select('company_id').eq('organization_id',org).eq('manager_user_id',account.user_id),'company_id');
  let activeCompanies=0;
  for(const {company_id} of links){
    const {data:c,error}=await admin.from('client_companies').select('id,status').eq('organization_id',org).eq('id',company_id).maybeSingle();
    if(error||!c)throw new APIError('MANAGER_QUERY_FAILED',503);
    if(c.status==='active')activeCompanies++;
  }
  const impact={companies:links.length,activeCompanies,dataPreserved:true};
  return {impact,impactKey:await impactKey(['manager',account.user_id,account.status,impact.companies,impact.activeCompanies])};
}
export async function handleAdminCompanyManagers(req:Request){
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(!['GET','POST','PATCH'].includes(req.method))return reply({error:'METHOD_NOT_ALLOWED'},405);
  try{
    const {admin,profile,user,params}=await authenticateAdmin(req,['companyId','view','managerId']);managerEnabled();
    const id=params.get('companyId'),view=params.get('view');
    const shape=view===null?params.size===1:req.method==='GET'&&(view==='available'?params.size===2:view==='impact'&&params.size===3&&uuid(params.get('managerId')));
    if(!uuid(id)||!shape||(view!=='impact'&&params.has('managerId')))throw new APIError('INVALID_REQUEST');
    const companyId=id!.toLowerCase(),org=profile.organization_id;
    const company=await admin.from('client_companies').select('id,status').eq('organization_id',org).eq('id',companyId).maybeSingle();
    if(company.error)throw new APIError('MANAGER_QUERY_FAILED',503);if(!company.data)throw new APIError('FORBIDDEN',403);
    const readAccount=async(managerId:string)=>{
      const account=await admin.from('company_manager_accounts').select('user_id,status').eq('organization_id',org).eq('user_id',managerId).maybeSingle();
      if(account.error)throw new APIError('MANAGER_QUERY_FAILED',503);if(!account.data)throw new APIError('FORBIDDEN',403);
      if(!['active','suspended','deleted'].includes(account.data.status))throw new APIError('MANAGER_QUERY_FAILED',503);
      return account.data;
    };
    if(req.method==='GET'){
      if(view==='impact'){
        const account=await readAccount(params.get('managerId')!.toLowerCase());
        return reply({companyId,managerId:account.user_id,status:account.status,deleteAvailable:await deleteAvailable(admin),...await managerImpact(admin,org,account)});
      }
      // Default list is strictly scoped to the selected company. No account from
      // another company may be included unless an admin explicitly requests
      // the separate "available existing managers" view.
      const links=await readAll(()=>admin.from('company_manager_access').select('manager_user_id').eq('organization_id',org).eq('company_id',companyId),'manager_user_id');
      if(view==='available'){
        // Deleted and suspended accounts are never offered (no new access for a deleted account).
        const accounts=await readAll(()=>admin.from('company_manager_accounts').select('user_id,email,status').eq('organization_id',org).eq('status','active'),'user_id');
        const linked=new Set(links.map(x=>x.manager_user_id));
        const availableManagers=[];
        for(const a of accounts){
          if(linked.has(a.user_id))continue;
          const {data:p,error}=await admin.from('user_profiles').select('display_name').eq('organization_id',org).eq('role','company_manager').eq('user_id',a.user_id).maybeSingle();
          if(error||!p)throw new APIError('MANAGER_QUERY_FAILED',503);
          availableManagers.push({id:a.user_id,name:p.display_name,email:a.email});
        }
        return reply({companyId,availableManagers});
      }
      const managers=[];
      for(const link of links){
        const {data:a,error:accountError}=await admin.from('company_manager_accounts').select('user_id,email,phone,status').eq('organization_id',org).eq('user_id',link.manager_user_id).maybeSingle();
        if(accountError||!a||!['active','suspended','deleted'].includes(a.status))throw new APIError('MANAGER_QUERY_FAILED',503);
        const {data:p,error:profileError}=await admin.from('user_profiles').select('display_name').eq('organization_id',org).eq('role','company_manager').eq('user_id',a.user_id).maybeSingle();
        if(profileError||!p)throw new APIError('MANAGER_QUERY_FAILED',503);
        managers.push({id:a.user_id,name:p.display_name,email:a.email,phone:a.phone,status:a.status,loginId:a.email,hasAccess:true});
      }
      // companyActive: an inactive company's managers cannot open it until the company is reactivated (6-C6).
      return reply({companyId,companyActive:company.data.status==='active',deleteAvailable:await deleteAvailable(admin),managers});
    }
        const body=await readBody(req);
    if(req.method==='PATCH'){
      if(body.action==='delete'){
        // 6-C6: account deletion = permanent access revocation for every company. Account, Auth user, login mapping,
        // company access rows and registration requests are kept. The RPC locks the account, re-checks the actor,
        // organization and expected status, and records the request (same request = same answer).
        if(Object.keys(body).some(k=>!['action','managerId','requestId','expectedStatus','confirmedImpact'].includes(k))||!uuid(body.managerId)||!uuid(body.requestId)||!['active','suspended'].includes(body.expectedStatus))throw new APIError('INVALID_REQUEST');
        const managerId=body.managerId.toLowerCase(),requestId=body.requestId.toLowerCase(),confirmed=confirmedImpact(body);
        // An irreversible path never skips the impact confirmation (6-C6 follow-up): a request without it is refused.
        if(confirmed===null)throw new APIError('IMPACT_CONFIRMATION_REQUIRED',400);
        const account=await readAccount(managerId);
        // An already deleted account is answered by the RPC (same request = same answer, other request = refused).
        if(account.status!=='deleted'){
          const fresh=await managerImpact(admin,org,account);
          if(fresh.impactKey!==confirmed)return reply({error:'IMPACT_CHANGED',companyId,managerId,status:account.status,deleteAvailable:true,...fresh},409);
        }
        const {data,error}=await admin.rpc(DELETE_RPC,{p_actor:user.id,p_org:org,p_manager:managerId,p_expected_status:body.expectedStatus,p_request:requestId});
        if(error?.code==='PGRST202'||error?.code==='42883')throw new APIError('MANAGER_DELETE_UNAVAILABLE',503);
        if(error?.code==='42501')throw new APIError('FORBIDDEN',403);
        if(error?.code==='40001')throw new APIError('MANAGER_STATUS_CONFLICT',409);
        if(error?.code==='22023')throw new APIError('MANAGER_STATUS_DENIED',400);
        if(error||data?.requestId!==requestId||data.managerId!==managerId||data.status!=='deleted')throw new APIError('MANAGER_OUTCOME_UNKNOWN',503);
        return reply({companyId,managerId,action:'delete',status:'deleted',requestId});
      }
      if(Object.keys(body).some(k=>!['action','managerId','status'].includes(k))||!uuid(body.managerId)||!['status','grant','revoke'].includes(body.action)||(body.action==='status'?!['active','suspended'].includes(body.status):Object.hasOwn(body,'status')))throw new APIError('INVALID_REQUEST');
      const managerId=body.managerId.toLowerCase();
      const account=await readAccount(managerId);
      // A deleted account is never reactivated, granted or revoked again; its access rows stay as history.
      if(account.status==='deleted')throw new APIError('MANAGER_DELETED',409);
      let q;
      if(body.action==='status')q=admin.from('company_manager_accounts').update({status:body.status}).eq('organization_id',org).eq('user_id',managerId).in('status',['active','suspended']).select('user_id').maybeSingle();
      else if(body.action==='grant')q=admin.from('company_manager_access').insert({organization_id:org,company_id:companyId,manager_user_id:managerId}).select('manager_user_id').maybeSingle();
      else q=admin.from('company_manager_access').delete().eq('organization_id',org).eq('company_id',companyId).eq('manager_user_id',managerId).select('manager_user_id').maybeSingle();
      const result=await q;
      // With the c06 SQL a deletion that wins the race makes the DB guard refuse this write (22023).
      if(result.error?.code==='22023')throw new APIError('MANAGER_DELETED',409);
      if(result.error&&!(body.action==='grant'&&result.error.code==='23505'))throw new APIError('MANAGER_QUERY_FAILED',503);
      if(body.action==='status'&&!result.data)throw new APIError('MANAGER_OUTCOME_UNKNOWN',503);
      return reply({companyId,managerId,action:body.action,...(body.action==='status'?{status:body.status}:{hasAccess:body.action==='grant'})});
    }
    if(Object.keys(body).some(k=>!['name','email','phone','requestId'].includes(k))||!uuid(body.requestId)||typeof body.name!=='string'||!body.name.trim()||body.name.trim().length>100||typeof body.email!=='string'||body.email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())||typeof body.phone!=='string'||!/^[+0-9() .-]+$/.test(body.phone)||body.phone.replace(/\D/g,'').length<7||body.phone.replace(/\D/g,'').length>20)throw new APIError('INVALID_REQUEST');
    const loginId='cm_'+crypto.randomUUID().replace(/-/g,'').slice(0,16),name=body.name.trim(),email=body.email.trim().toLowerCase(),phone=body.phone.trim();
    const reserved=await admin.from('company_manager_registration_requests').insert({id:body.requestId.toLowerCase(),actor_user_id:user.id,organization_id:org,company_id:companyId,display_name:name,email,phone,login_id:loginId});
    if(reserved.error)throw new APIError(reserved.error.code==='23505'?'MANAGER_ALREADY_REQUESTED':'MANAGER_NOT_CONFIGURED',reserved.error.code==='23505'?409:503);
    const password=generateTemporaryPassword(),internalEmail='sp-'+await secretDigest(loginId)+'@accounts.example.invalid';
    const created=await admin.auth.admin.createUser({email:internalEmail,password,email_confirm:true,app_metadata:{must_change_password:true,temporary_password_digest:await secretDigest(password),registration_request_id:body.requestId.toLowerCase()}});
    if(created.error||!created.data?.user)throw new APIError('MANAGER_OUTCOME_UNKNOWN',503);
    const args={request_id:body.requestId.toLowerCase(),new_user_id:created.data.user.id,new_internal_email:internalEmail};
    let result=await admin.rpc('secondcareer_complete_manager_registration',args);
    if(result.error||result.data?.managerId!==created.data.user.id||result.data?.loginId!==loginId){
      result=await admin.rpc('secondcareer_recover_manager_registration',args);
      if(result.error||result.data?.outcome!=='complete'||result.data.managerId!==created.data.user.id||result.data.loginId!==loginId)throw new APIError('MANAGER_OUTCOME_UNKNOWN',503);
    }
    // Sole secret disclosure. No re-read/reissue, logging, Auth deletion or automatic retry.
    return reply({companyId,managerId:result.data.managerId,loginId:email,name,temporaryPassword:password},201);
  }catch(error){const r=failure(error);return new Response(r.body,{status:r.status,headers:cors})}
}
Deno.serve(handleAdminCompanyManagers);
