import {APIError, failure, headers, readBody} from '../_shared/registration-http.ts';
import {authenticateAdmin} from '../_shared/admin-access.ts';
import {projectImpact, confirmedImpact} from '../_shared/business-impact.ts';

// REQ-A-001: independent project metadata within the authenticated organization.
const cors = {...headers, 'Access-Control-Allow-Methods':'GET, POST, PATCH, OPTIONS'};
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {status, headers:cors});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = ['project_type','name','start_date','end_date','pm_name','pm_email','pm_phone'] as const;
const LIST = 'id,company_id,project_type,name,start_date,end_date,pm_name,status,created_at';
const DETAIL = LIST + ',pm_email,pm_phone,updated_at';
const text = (value: unknown, max: number) => {
  if (typeof value !== 'string') throw new APIError('INVALID_REQUEST');
  const s = value.trim().replace(/\s+/gu, ' ');
  if (!s || s.length > max || /[\u0000-\u001f\u007f]/u.test(s)) throw new APIError('INVALID_REQUEST');
  return s;
};
const validDate = (value: unknown) => typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && value >= '0001-01-01' && value <= '9999-12-31' && Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0,10) === value;
function clean(source: Record<string, unknown>) {
  const name = text(source.name, 200), pm_name = text(source.pm_name, 100), pm_email = text(source.pm_email, 254), pm_phone = text(source.pm_phone, 30);
  if (!validDate(source.start_date) || !validDate(source.end_date) || (source.end_date as string) < (source.start_date as string) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pm_email) || !/^[+0-9() .-]+$/.test(pm_phone) || pm_phone.replace(/\D/g,'').length < 7 || pm_phone.replace(/\D/g,'').length > 20) throw new APIError('INVALID_REQUEST');
  return {name, start_date:source.start_date, end_date:source.end_date, pm_name, pm_email, pm_phone};
}

const initialTypes = ['reemployment','outplacement','corporate_consulting'];
const timestamp = (value: unknown) => typeof value === 'string' &&
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/.test(value) &&
  Number.isFinite(Date.parse(value));

function dbError(error: unknown) {
  if (error) throw new APIError('PROJECT_QUERY_FAILED', 503);
}

async function companyStatus(admin: any, org: string, companyId: string) {
  const {data, error} = await admin.from('client_companies').select('status')
    .eq('organization_id', org).eq('id', companyId).maybeSingle();
  dbError(error);
  if (!data) throw new APIError('FORBIDDEN', 403);
  if (!['active','inactive'].includes(data.status)) throw new APIError('PROJECT_QUERY_FAILED', 503);
  return data.status;
}

export async function handleAdminProjects(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers:cors});
  if (!['GET','POST','PATCH'].includes(req.method)) return reply({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const {profile, admin, params} = await authenticateAdmin(req, ['id','companyId','search','status','page','pageSize','view','scope']);
    const org = profile.organization_id, id = params.get('id'), companyId = params.get('companyId');
    // 6-C6: ?id=&view=impact (GET only) returns the counts shown before a deactivation.
    const impactView = params.has('view');
    if (impactView && (params.get('view') !== 'impact' || req.method !== 'GET' || !params.has('id'))) throw new APIError('INVALID_REQUEST');

    if (req.method === 'GET' && !params.has('id')) {
      // scope=all|unassigned|assigned: organization-wide project list (project management menu, company import).
      // Without scope the list stays company-bound (companyId required) as before.
      const scope = params.get('scope');
      if (scope !== null ? (!['all','unassigned','assigned'].includes(scope) || companyId !== null)
        : (!companyId || !UUID.test(companyId))) throw new APIError('INVALID_REQUEST');
      const search = (params.get('search') || '').trim().replace(/\s+/gu, ' '), status = params.get('status') || 'all';
      const pageText = params.get('page') ?? '1', sizeText = params.get('pageSize') ?? '20';
      const page = Number(pageText), pageSize = Number(sizeText);
      if (search.length > 200 || /[\u0000-\u001f\u007f]/u.test(search) || !['all','active','inactive'].includes(status) ||
          !/^[1-9][0-9]{0,4}$/.test(pageText) || !['10','20','50'].includes(sizeText)) throw new APIError('INVALID_REQUEST');
      if (scope === null) await companyStatus(admin, org, companyId!);
      let query = admin.from('client_projects').select(LIST, {count:'exact'}).eq('organization_id', org);
      if (scope === null) query = query.eq('company_id', companyId);
      else if (scope === 'unassigned') query = query.is('company_id', null);
      else if (scope === 'assigned') query = query.not('company_id', 'is', null);
      if (status !== 'all') query = query.eq('status', status);
      if (search) query = query.ilike('name', '%' + search.replace(/[\\%_]/g, '\\$&') + '%');
      const {data, count, error} = await query.order('created_at', {ascending:false}).order('id', {ascending:false})
        .range((page - 1) * pageSize, page * pageSize - 1);
      dbError(error);
      if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 || data.length > pageSize) throw new APIError('PROJECT_QUERY_FAILED', 503);
      if (scope !== null) {
        const ids = [...new Set(data.map((p: any) => p.company_id).filter((v: unknown) => typeof v === 'string'))];
        const names = new Map<string, string>();
        if (ids.length) {
          const {data:companies, error:companyError} = await admin.from('client_companies').select('id,name').eq('organization_id', org).in('id', ids);
          dbError(companyError);
          for (const c of companies ?? []) names.set(c.id, c.name);
        }
        const projects = data.map((p: any) => ({...p, companyName:p.company_id ? names.get(p.company_id) ?? null : null}));
        return reply({projects, scope, total:count, page, pageSize, search, status});
      }
      return reply({projects:data, companyId, total:count, page, pageSize, search, status});
    }

    if (req.method === 'POST') {
      if (params.size) throw new APIError('INVALID_REQUEST');
      const body = await readBody(req);
      // companyId is optional: a project may be registered first and assigned to a company later (company_id null).
      const withCompany = 'companyId' in body;
      if ((withCompany && (typeof body.companyId !== 'string' || !UUID.test(body.companyId))) ||
          Object.keys(body).some(k => k !== 'companyId' && !FIELDS.includes(k as any)) ||
          !initialTypes.includes(body.project_type)) throw new APIError('INVALID_REQUEST');
      const fields = clean(body);
      if (withCompany && await companyStatus(admin, org, body.companyId) !== 'active') throw new APIError('PROJECT_COMPANY_INACTIVE', 409);
      const {data, error} = await admin.from('client_projects').insert({
        ...fields, project_type:body.project_type, organization_id:org, company_id:withCompany ? body.companyId : null
      }).select(DETAIL).single();
      dbError(error);
      if (!data) throw new APIError('PROJECT_QUERY_FAILED', 503);
      return reply({project:data}, 201);
    }

    if (!id || !UUID.test(id) || params.size !== (impactView ? 2 : 1)) throw new APIError('INVALID_REQUEST');
    const {data:previous, error:readError} = await admin.from('client_projects').select(DETAIL)
      .eq('organization_id', org).eq('id', id).maybeSingle();
    dbError(readError);
    if (!previous) throw new APIError('FORBIDDEN', 403);
    if (req.method === 'GET' && impactView) {
      if (!['active','inactive'].includes(previous.status)) throw new APIError('PROJECT_QUERY_FAILED', 503);
      return reply({projectId:previous.id, companyId:previous.company_id, status:previous.status, updatedAt:previous.updated_at,
        endDate:previous.end_date, ...await projectImpact(admin, org, previous)});
    }
    if (req.method === 'GET') return reply({project:previous});

    const body = await readBody(req);
    if ('assignCompanyId' in body) {
      // First company assignment only: one company per project, never reassigned or cleared (the DB trigger enforces it too).
      if (Object.keys(body).some(k => k !== 'assignCompanyId' && k !== 'expectedUpdatedAt') || typeof body.assignCompanyId !== 'string' ||
          !UUID.test(body.assignCompanyId) || !timestamp(body.expectedUpdatedAt)) throw new APIError('INVALID_REQUEST');
      if (previous.company_id !== null) throw new APIError('PROJECT_ALREADY_ASSIGNED', 409);
      if (await companyStatus(admin, org, body.assignCompanyId) !== 'active') throw new APIError('PROJECT_COMPANY_INACTIVE', 409);
      const {data, error} = await admin.from('client_projects').update({company_id:body.assignCompanyId}).eq('organization_id', org)
        .eq('id', id).is('company_id', null).eq('updated_at', body.expectedUpdatedAt).select(DETAIL).maybeSingle();
      dbError(error);
      if (!data) throw new APIError('PROJECT_CONFLICT', 409);
      return reply({project:data});
    }
    const keys = Object.keys(body).filter(k => k !== 'expectedUpdatedAt' && k !== 'confirmedImpact');
    if (!keys.length || keys.some(k => ![...FIELDS,'status'].includes(k as any)) || !timestamp(body.expectedUpdatedAt) ||
        ('status' in body && !['active','inactive'].includes(body.status)) ||
        ('project_type' in body && body.project_type !== previous.project_type && !initialTypes.includes(body.project_type))) {
      throw new APIError('INVALID_REQUEST');
    }
    // 6-C6: same confirmation rule as the company deactivation/reactivation (see secondcareer-admin-companies).
    const confirmed = confirmedImpact(body);
    if (confirmed !== null) {
      if (!['active','inactive'].includes(body.status)) throw new APIError('INVALID_REQUEST');
      if (body.status === previous.status) throw new APIError('PROJECT_CONFLICT', 409);
      const fresh = await projectImpact(admin, org, previous);
      if (fresh.impactKey !== confirmed) return reply({error:'IMPACT_CHANGED', projectId:previous.id, companyId:previous.company_id,
        status:previous.status, updatedAt:previous.updated_at, endDate:previous.end_date, ...fresh}, 409);
    }
    const canonical = clean({...previous, ...body});
    if (body.status === 'active' && previous.status === 'inactive' && previous.company_id !== null &&
        await companyStatus(admin, org, previous.company_id) !== 'active') throw new APIError('PROJECT_COMPANY_INACTIVE', 409);
    // The parent status is read separately. A concurrent parent deactivation is not locked by this API.
    const patch = Object.fromEntries(keys.map(k => [k, k === 'status' || k === 'project_type' ? body[k] : (canonical as any)[k]]));
    const update = admin.from('client_projects').update(patch).eq('organization_id', org).eq('id', id).eq('updated_at', body.expectedUpdatedAt);
    const {data, error} = await (previous.company_id === null ? update.is('company_id', null) : update.eq('company_id', previous.company_id))
      .select(DETAIL).maybeSingle();
    dbError(error);
    if (!data) throw new APIError('PROJECT_CONFLICT', 409);
    return reply({project:data});
  } catch (error) {
    const response = failure(error);
    return new Response(response.body, {status:response.status, headers:cors});
  }
}

Deno.serve(handleAdminProjects);
