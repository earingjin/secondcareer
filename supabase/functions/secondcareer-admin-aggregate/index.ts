import {APIError, failure, headers, readBody, respond} from '../_shared/registration-http.ts';
import {authenticateAdmin, readAll} from '../_shared/admin-access.ts';
import {idSetDigest, loadAnalysisTargets, type AnalysisFilters, type ComparisonAxis} from '../_shared/admin-analysis-targets.ts';
import {readOfficialCompanies} from '../_shared/official-companies.ts';
import {parseTrendPeriods, type TrendGranularity, type PeriodBasis} from '../_shared/admin-analysis-periods.ts';
import {loadAggregateReport} from '../_shared/admin-aggregate.ts';

const FILTER_KEYS = ['companyIds', 'projectIds', 'projectTypes', 'industries', 'participantIds', 'period', 'comparisonAxis', 'trendGranularity', 'trendPeriods', 'trendBasis'];
const PERIOD_KEYS = ['startDate', 'endDate', 'basis'];
const FILTER_BODY_LIMIT = 64 * 1024;

function stringList(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new APIError('INVALID_REQUEST');
  return value;
}

function nullableStringList(value: unknown): (string | null)[] | undefined {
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

async function readAnalysisRequest(req: Request, candidateView: boolean): Promise<{filters: AnalysisFilters; comparisonAxis?: ComparisonAxis; trendGranularity?: TrendGranularity}> {
  if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw new APIError('INVALID_REQUEST');
  const body = await readBody(req, FILTER_BODY_LIMIT);
  if (Object.keys(body).some(key => !FILTER_KEYS.includes(key))) throw new APIError('INVALID_REQUEST');
  const {comparisonAxis, trendGranularity, trendPeriods, trendBasis} = body as Record<string, unknown>;
  if (comparisonAxis !== undefined && comparisonAxis !== 'company' && comparisonAxis !== 'project' &&
      comparisonAxis !== 'projectType' && comparisonAxis !== 'industry') throw new APIError('INVALID_REQUEST');
  if (trendGranularity !== undefined && trendGranularity !== 'month' && trendGranularity !== 'quarter' &&
      trendGranularity !== 'year' && trendGranularity !== 'custom') throw new APIError('INVALID_REQUEST');
  if (trendBasis !== undefined && trendBasis !== 'pre' && trendBasis !== 'post' && trendBasis !== 'project') {
    throw new APIError('INVALID_REQUEST');
  }
  if (trendPeriods === undefined ? (trendBasis !== undefined || trendGranularity === 'custom')
      : (body.period !== undefined || (candidateView ? trendGranularity !== undefined : trendGranularity !== 'custom'))) {
    throw new APIError('INVALID_REQUEST');
  }
  const basis: PeriodBasis = trendBasis ?? 'pre';
  return {
    comparisonAxis, trendGranularity,
    filters: {companyIds: nullableStringList(body.companyIds), projectIds: stringList(body.projectIds), projectTypes: stringList(body.projectTypes),
      industries: nullableStringList(body.industries), participantIds: stringList(body.participantIds), period: requestedPeriod(body.period),
      ...(trendPeriods !== undefined && {trendPeriods:parseTrendPeriods(trendPeriods,basis), trendBasis:basis})},
  };
}

// REQ-A-006–015: administrator-only aggregate report of stored submissions.
export async function handleAdminAggregate(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (req.method !== 'GET' && req.method !== 'POST') return respond({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const isPost = req.method === 'POST';
    const {profile, admin, params} = await authenticateAdmin(req, isPost ? ['companyId','view'] : ['companyId']);
    const candidateView = params.get('view') === 'candidates';
    if (params.has('view') && !candidateView) throw new APIError('INVALID_REQUEST');
    const analysisRequest = isPost ? await readAnalysisRequest(req, candidateView) : undefined;
    let selectedCompany: {id:string,name:string}|null=null;
    if(params.has('companyId')){
      const id=params.get('companyId')!;
      if(id.length!==36||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new APIError('INVALID_REQUEST',400);
      const {data,error}=await admin.from('client_companies').select('id,name').eq('organization_id',profile.organization_id).eq('id',id.toLowerCase()).maybeSingle();
      if(error)throw new APIError('QUERY_FAILED',503);
      if(!data)throw new APIError('FORBIDDEN',403);
      selectedCompany=data;
    }
    if (candidateView) {
      const {filters, comparisonAxis, trendGranularity} = analysisRequest!;
      if (filters.participantIds !== undefined || comparisonAxis || trendGranularity) throw new APIError('INVALID_REQUEST');
      const org = profile.organization_id, companyId = selectedCompany?.id;
      const {candidateRows, appliedFilters} = await loadAnalysisTargets(admin, org, {filters, companyId, includeCandidates:true});
      const companies = [...(await readOfficialCompanies(admin, org, companyId ? [companyId] : undefined)).values()];
      const projects = await readAll(() => {
        const query = admin.from('client_projects').select('id,name,company_id,status').eq('organization_id',org).not('company_id','is',null); // 미배정 프로젝트는 통계 분석 대상이 아니다
        return companyId ? query.eq('company_id',companyId) : query;
      }, 'id');
      // 6-D1-2: candidateDigest fingerprints the candidate ID set; the analysis answers targetDigest built the same way.
      return respond({companyId:companyId ?? null, filters:appliedFilters, candidates:candidateRows,
        candidateDigest:await idSetDigest(candidateRows!.map(row => row.id)), companies, projects});
    }
    const {report, appliedFilters, targetCount, targetDigest, comparison, trend} = await loadAggregateReport(admin, profile.organization_id, {
      companyId:selectedCompany?.id, ...analysisRequest,
    });
    return respond({
      ...(selectedCompany?{scope:'company',companyId:selectedCompany.id,companyName:selectedCompany.name}:{scope:'organization'}), generatedAt:new Date().toISOString(),
      ...(!isPost && !selectedCompany && {officialCompanies:[...(await readOfficialCompanies(admin, profile.organization_id)).values()]}),
      ...(isPost && {filters:appliedFilters, targetCount, targetDigest}),
      ...(comparison && {comparison}), ...(trend && {trend}),
      // Legacy response key for report rendering. Stored post submissions can be analyzed even when intake is closed.
      post:{available:true},
      ...report,
    });
  } catch (error) { return failure(error); }
}
Deno.serve(handleAdminAggregate);
