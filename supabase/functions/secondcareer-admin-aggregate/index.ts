import {APIError, failure, headers, readBody, respond} from '../_shared/registration-http.ts';
import {authenticateAdmin} from '../_shared/admin-access.ts';
import type {AnalysisFilters, ComparisonAxis} from '../_shared/admin-analysis-targets.ts';
import type {TrendGranularity} from '../_shared/admin-analysis-periods.ts';
import {loadAggregateReport} from '../_shared/admin-aggregate.ts';

const FILTER_KEYS = ['companyIds', 'projectIds', 'projectTypes', 'industries', 'participantIds', 'period', 'comparisonAxis', 'trendGranularity'];
const PERIOD_KEYS = ['startDate', 'endDate', 'basis'];
const FILTER_BODY_LIMIT = 64 * 1024;

function stringList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new APIError('INVALID_REQUEST');
  return value;
}

function industryList(value: unknown): (string | null)[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => item !== null && typeof item !== 'string')) throw new APIError('INVALID_REQUEST');
  return value;
}

function requestedPeriod(value: unknown): AnalysisFilters['period'] {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !PERIOD_KEYS.includes(key))) {
    throw new APIError('INVALID_REQUEST');
  }
  const {startDate, endDate, basis} = value as Record<string, unknown>;
  if (typeof startDate !== 'string' || typeof endDate !== 'string' ||
      (basis !== undefined && basis !== 'pre' && basis !== 'post' && basis !== 'project')) throw new APIError('INVALID_REQUEST');
  return {startDate, endDate, basis};
}

async function readAnalysisRequest(req: Request): Promise<{filters: AnalysisFilters; comparisonAxis?: ComparisonAxis; trendGranularity?: TrendGranularity}> {
  if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw new APIError('INVALID_REQUEST');
  const body = await readBody(req, FILTER_BODY_LIMIT);
  if (Object.keys(body).some(key => !FILTER_KEYS.includes(key))) throw new APIError('INVALID_REQUEST');
  const {comparisonAxis, trendGranularity} = body as Record<string, unknown>;
  if (comparisonAxis !== undefined && comparisonAxis !== 'company' && comparisonAxis !== 'project' &&
      comparisonAxis !== 'projectType' && comparisonAxis !== 'industry') throw new APIError('INVALID_REQUEST');
  if (trendGranularity !== undefined && trendGranularity !== 'month' && trendGranularity !== 'quarter' && trendGranularity !== 'year') throw new APIError('INVALID_REQUEST');
  return {
    comparisonAxis, trendGranularity,
    filters: {companyIds: stringList(body.companyIds), projectIds: stringList(body.projectIds), projectTypes: stringList(body.projectTypes),
      industries: industryList(body.industries), participantIds: stringList(body.participantIds), period: requestedPeriod(body.period)},
  };
}

// REQ-A-006–015: administrator-only aggregate report of stored submissions.
export async function handleAdminAggregate(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (req.method !== 'GET' && req.method !== 'POST') return respond({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const isPost = req.method === 'POST';
    const {profile, admin, params} = await authenticateAdmin(req, isPost ? ['companyId'] : ['company','companyId']);
    if(params.has('company')&&params.has('companyId'))throw new APIError('INVALID_REQUEST',400);
    const analysisRequest = isPost ? await readAnalysisRequest(req) : undefined;
    let selectedCompany: {id:string,name:string}|null=null;
    if(params.has('companyId')){
      const id=params.get('companyId')!;
      if(id.length!==36||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new APIError('INVALID_REQUEST',400);
      const {data,error}=await admin.from('client_companies').select('id,name').eq('organization_id',profile.organization_id).eq('id',id.toLowerCase()).maybeSingle();
      if(error)throw new APIError('QUERY_FAILED',503);
      if(!data)throw new APIError('FORBIDDEN',403);
      selectedCompany=data;
    }
    let company: string | null = null;
    if (params.has('company')) {
      company = (params.get('company') || '').trim();
      if (!company || company.length > 200) throw new APIError('INVALID_REQUEST', 400);
    }
    const {companies, report, appliedFilters, targetCount, comparison, trend} = await loadAggregateReport(admin, profile.organization_id, {
      company, companyId:selectedCompany?.id, ...analysisRequest,
    });
    return respond({
      ...(selectedCompany?{scope:'company',companyId:selectedCompany.id,companyName:selectedCompany.name,company:null,companies:[]}:{scope:'organization',company,companies}), generatedAt:new Date().toISOString(),
      ...(isPost && {filters:appliedFilters, targetCount}),
      ...(comparison && {comparison}), ...(trend && {trend}),
      // Legacy response key for report rendering. Stored post submissions can be analyzed even when intake is closed.
      post:{available:true},
      ...report,
    });
  } catch (error) { return failure(error); }
}
Deno.serve(handleAdminAggregate);
