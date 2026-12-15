import {chunks, companyOf, phaseRows, readAll} from './admin-access.ts';
import {readOfficialCompanies} from './official-companies.ts';
import {APIError} from './registration-http.ts';
import {OPT} from '../secondcareer-assessment/js/03-options.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const projectTypes = new Set(['reemployment', 'outplacement', 'corporate_consulting']);
const industryValues = new Set<string>(OPT['reg.industry']);
const collator = new Intl.Collator('ko');

export type AnalysisFilters = {
  companyIds?: readonly string[];
  projectIds?: readonly string[];
  projectTypes?: readonly string[];
  industries?: readonly (string | null)[]; // null selects unclassified A9
  participantIds?: readonly string[];
  period?: {startDate: string; endDate: string; basis?: 'pre' | 'post' | 'project'};
};

type Project = {id: string; company_id: string; project_type: string; start_date: string; end_date: string};
type Participant = {id: string; company_name: string | null; company_id?: string | null; project_id?: string | null};

function idSet(values: readonly string[] | undefined) {
  if (values === undefined) return undefined;
  if (values.some(value => typeof value !== 'string' || value.length !== 36 || !uuid.test(value))) throw new APIError('INVALID_REQUEST', 400);
  return new Set(values.map(value => value.toLowerCase()));
}

function requireAll<T>(ids: Set<string> | undefined, rows: ReadonlyMap<string, T> | ReadonlySet<string>) {
  if (ids && [...ids].some(id => !rows.has(id))) throw new APIError('FORBIDDEN', 403);
}

function validDay(day: string) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function periodRange(period: AnalysisFilters['period']) {
  if (period === undefined) return undefined;
  const {startDate, endDate, basis = 'pre'} = period;
  if (!validDay(startDate) || !validDay(endDate) || startDate > endDate || !['pre', 'post', 'project'].includes(basis)) {
    throw new APIError('INVALID_REQUEST', 400);
  }
  return {startDate, endDate, basis, start: Date.parse(`${startDate}T00:00:00+09:00`),
    endExclusive: Date.parse(`${endDate}T00:00:00+09:00`) + 86_400_000};
}

function submittedIn(row: {status: string; submitted_at?: string} | undefined, period: NonNullable<ReturnType<typeof periodRange>>) {
  if (row?.status !== 'submitted' || typeof row.submitted_at !== 'string') return false;
  const time = Date.parse(row.submitted_at);
  return time >= period.start && time < period.endExclusive;
}

// The caller supplies the organization from authenticateAdmin and an already authorized fixed customer scope.
// Filters apply to participant IDs before the caller selects the eligible population for each statistic.
export async function loadAnalysisTargets(admin: any, organizationId: string, {
  company = null, companyId = null, filters = {}, includeLegacyCompanies = true, preColumns, postColumns,
}: {company?: string | null; companyId?: string | null; filters?: AnalysisFilters; includeLegacyCompanies?: boolean; preColumns?: string; postColumns?: string} = {}) {
  const companyIds = idSet(filters.companyIds), projectIds = idSet(filters.projectIds), participantIds = idSet(filters.participantIds);
  const types = filters.projectTypes && new Set(filters.projectTypes);
  const industries = filters.industries && new Set(filters.industries);
  if ((types && [...types].some(type => !projectTypes.has(type))) ||
      (industries && [...industries].some(value => value !== null && !industryValues.has(value)))) {
    throw new APIError('INVALID_REQUEST', 400);
  }
  const period = periodRange(filters.period);
  const needsProject = !!(projectIds || types || period?.basis === 'project');
  if (companyIds) requireAll(companyIds, await readOfficialCompanies(admin, organizationId, [...companyIds]));

  const participants: Participant[] = [];
  const participantGroups = participantIds && company === null ? chunks([...participantIds].sort()) : [null];
  const needsCompanyNames = includeLegacyCompanies || company !== null;
  const participantColumns = `id${needsCompanyNames ? ',company_name' : ''}${companyIds || needsProject ? ',company_id' : ''}${needsProject ? ',project_id' : ''}`;
  for (const group of participantGroups) {
    const rows = await readAll(() => {
      const query = admin.from('participants').select(participantColumns).eq('organization_id', organizationId);
      if (companyId !== null) query.eq('company_id', companyId);
      if (group) query.in('id', group);
      return query;
    }, 'id');
    for (const row of rows) participants.push(row);
  }
  requireAll(participantIds, new Set(participants.map(p => p.id)));
  const companies = [...new Set(participants.map(p => companyOf(p.company_name)).filter((name): name is string => name !== null))].sort(collator.compare);
  if (company !== null && !companies.includes(company)) throw new APIError('INVALID_REQUEST', 400);
  let candidates = participants.filter(p =>
    (!participantIds || participantIds.has(p.id)) && (company === null || companyOf(p.company_name) === company) &&
    (!companyIds || (p.company_id != null && companyIds.has(p.company_id))));

  if (needsProject) {
    const projects = new Map<string, Project>();
    const ids = projectIds ?? new Set(candidates.map(p => p.project_id).filter((id): id is string => id != null));
    for (const group of chunks([...ids])) {
      const rows: Project[] = await readAll(() => {
        const query = admin.from('client_projects').select('id,company_id,project_type,start_date,end_date')
          .eq('organization_id', organizationId).in('id', group);
        if (companyId !== null) query.eq('company_id', companyId);
        return query;
      }, 'id');
      for (const row of rows) projects.set(row.id, row);
    }
    requireAll(projectIds, projects);
    candidates = candidates.filter(p => {
      const project = p.project_id ? projects.get(p.project_id) : undefined;
      if (!project || project.company_id !== p.company_id) return false;
      return (!projectIds || projectIds.has(project.id)) && (!types || types.has(project.project_type)) &&
        (period?.basis !== 'project' || (project.start_date <= period.endDate && project.end_date >= period.startDate));
    });
  }

  let ids = candidates.map(p => p.id);
  const preProjection = [preColumns, industries && 'industry:answers->reg->industry', period?.basis === 'pre' && 'submitted_at'].filter(Boolean).join(',');
  const pre = preColumns !== undefined || industries || period?.basis === 'pre' ? await phaseRows(admin, ids, 'pre', preProjection) : new Map();
  ids = ids.filter(id => {
    const row = pre.get(id);
    if (period?.basis === 'pre' && !submittedIn(row, period)) return false;
    if (!industries) return true;
    const industry = row?.status === 'submitted' && industryValues.has(row.industry) ? row.industry : null;
    return industries.has(industry);
  });

  const postProjection = [postColumns, period?.basis === 'post' && 'submitted_at'].filter(Boolean).join(',');
  const post = postColumns !== undefined || period?.basis === 'post' ? await phaseRows(admin, ids, 'post', postProjection) : new Map();
  if (period?.basis === 'post') ids = ids.filter(id => submittedIn(post.get(id), period));
  const selected = new Set(ids);
  for (const rows of [pre, post]) for (const id of rows.keys()) if (!selected.has(id)) rows.delete(id);
  const appliedFilters = {
    ...(companyIds && {companyIds: [...companyIds]}),
    ...(projectIds && {projectIds: [...projectIds]}),
    ...(types && {projectTypes: [...types]}),
    ...(industries && {industries: [...industries]}),
    ...(participantIds && {participantSelectionCount: participantIds.size}),
    ...(period && {period: {startDate: period.startDate, endDate: period.endDate, basis: period.basis}}),
  };
  return {ids, companies, pre, post, appliedFilters};
}
