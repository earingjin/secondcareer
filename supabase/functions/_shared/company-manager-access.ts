import {authenticate, APIError} from './registration-http.ts';
import {readAll} from './admin-access.ts';
export const isManagerEnabled = () => Deno.env.get('SECONDCAREER_COMPANY_MANAGER_ENABLED') === 'true';
export const managerEnabled = () => { if (!isManagerEnabled()) throw new APIError('MANAGER_NOT_CONFIGURED',503); };
export async function managerAccess(req: Request) {
  const context = await authenticate(req,['company_manager']);
  await managerAccount(context);
  return context;
}
// Every manager request re-reads the account: suspended and deleted (6-C6) accounts are refused with the token
// they already hold, so no separate session revocation is needed for the server APIs.
export async function managerAccount({admin,profile}: any) {
  managerEnabled();
  const {data,error} = await admin.from('company_manager_accounts').select('user_id,status,must_change_password').eq('organization_id',profile.organization_id).eq('user_id',profile.user_id).maybeSingle();
  if (error) throw new APIError('MANAGER_QUERY_FAILED',503);
  if (!data || data.status !== 'active' || typeof data.must_change_password !== 'boolean') throw new APIError('FORBIDDEN',403);
  return data;
}
// 6-C6 (requirements 10.4): an inactive company is closed to its managers. Only that company is closed: other active
// companies of the same manager stay open. Reactivating the company restores the existing access rows.
export async function managerContext(context: any, companyId: string | null = null) {
  const {admin,profile} = context, account = await managerAccount(context);
  const links = await readAll(()=>admin.from('company_manager_access').select('company_id').eq('organization_id',profile.organization_id).eq('manager_user_id',profile.user_id),'company_id');
  if (!links.length || companyId && !links.some(c=>c.company_id===companyId)) throw new APIError('FORBIDDEN',403);
  if (account.must_change_password) return {profile:{role:'company_manager'},mustChangePassword:true,companies:[]};
  const companies=[];
  for (const link of links) {
    if (companyId && link.company_id!==companyId) continue;
    const {data,error}=await admin.from('client_companies').select('id,name,status').eq('organization_id',profile.organization_id).eq('id',link.company_id).maybeSingle();
    if(error || !data || !['active','inactive'].includes(data.status))throw new APIError('MANAGER_QUERY_FAILED',503);
    if (data.status !== 'active') { if (companyId) throw new APIError('FORBIDDEN',403); continue; }
    companies.push({id:data.id,name:data.name});
  }
  return {profile:{role:'company_manager'},mustChangePassword:false,companies};
}
