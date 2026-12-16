import {chunks, phaseRows, readAll} from './admin-access.ts';
import {buildTrendBuckets, overlaps, submittedDay, validDay, type DateRange, type PeriodBasis, type TrendGranularity, type TrendPeriod} from './admin-analysis-periods.ts';
import {readOfficialCompanies} from './official-companies.ts';
import {APIError} from './registration-http.ts';
import {OPT} from '../secondcareer-assessment/js/03-options.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const projectTypes = new Map([['reemployment', '재취업지원서비스'], ['outplacement', '전직지원서비스'], ['corporate_consulting', '기업컨설팅']]);
const industryValues = new Set<string>(OPT['reg.industry']);
const collator = new Intl.Collator('ko');

export type AnalysisFilters = {
  companyIds?: readonly (string | null)[]; // null selects unclassified customers
  projectIds?: readonly string[];
  projectTypes?: readonly string[];
  industries?: readonly (string | null)[]; // null selects unclassified A9
  participantIds?: readonly string[];
  period?: DateRange & {basis?: PeriodBasis};
  trendPeriods?: readonly TrendPeriod[];
  trendBasis?: PeriodBasis;
};
export type ComparisonAxis = 'company' | 'project' | 'projectType' | 'industry';

type Project = {id: string; name?: string; company_id: string; project_type: string; start_date: string; end_date: string};
type Participant = {id: string; display_name?: string | null; company_id?: string | null; project_id?: string | null};
type Group = {key: string | null; label: string; ids: string[]};

// 6-D1-2: fingerprint of a target ID set. The candidate view and the analysis build it the same way (lower-case IDs,
// duplicates removed, sorted by code unit, joined by a newline, SHA-256 hex) so the screen can tell two sets of the same
// size apart. It is a check value only: it carries no name or answer and is not a credential.
export async function idSetDigest(values: Iterable<string>) {
  const text = [...new Set([...values].map(value => value.toLowerCase()))].sort().join('\n');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function idSet(values: readonly string[] | undefined) {
  if (values === undefined) return undefined;
  if (values.some(value => typeof value !== 'string' || value.length !== 36 || !uuid.test(value))) throw new APIError('INVALID_REQUEST', 400);
  return new Set(values.map(value => value.toLowerCase()));
}

function requireAll<T>(ids: Set<string> | undefined, rows: ReadonlyMap<string, T> | ReadonlySet<string>) {
  if (ids && [...ids].some(id => !rows.has(id))) throw new APIError('FORBIDDEN', 403);
}

function periodRange(period: AnalysisFilters['period']) {
  if (period === undefined) return undefined;
  const {startDate, endDate, basis = 'pre'} = period;
  if (!validDay(startDate) || !validDay(endDate) || startDate > endDate || !['pre', 'post', 'project'].includes(basis)) {
    throw new APIError('INVALID_REQUEST', 400);
  }
  return {startDate, endDate, basis};
}

function submissionRange(row: Parameters<typeof submittedDay>[0]) {
  const day = submittedDay(row);
  return day ? {startDate:day, endDate:day} : null;
}

function projectRange(project: Project) {
  return {startDate:project.start_date, endDate:project.end_date};
}

function linkedProject(participant: Participant, projects: ReadonlyMap<string, Project>) {
  const project = participant.project_id ? projects.get(participant.project_id) : undefined;
  return project?.company_id === participant.company_id ? project : undefined;
}

function industryOf(row: {status: string; industry?: string} | undefined) {
  return row?.status === 'submitted' && row.industry !== undefined && industryValues.has(row.industry) ? row.industry : null;
}

function buildComparison(axis: ComparisonAxis, participants: Participant[], {
  officialCompanies, companyIds, projectIds, projects, types, industries, pre, companyId,
}: {
  officialCompanies: ReadonlyMap<string, {name: string}>; companyIds?: Set<string | null>; projectIds?: Set<string>;
  projects: ReadonlyMap<string, Project>; types?: Set<string>; industries?: Set<string | null>;
  pre: Awaited<ReturnType<typeof phaseRows>>; companyId: string | null;
}) {
  const groups = new Map<string | null, Group>();
  const requested = {company:companyIds, project:projectIds, projectType:types, industry:industries}[axis];
  const labelFor = (key: string | null) => {
    if (key === null) return '미분류';
    if (axis === 'company') return officialCompanies.get(key)?.name ?? '고객사 확인 필요';
    if (axis === 'project') return projects.get(key)?.name ?? key;
    if (axis === 'projectType') return projectTypes.get(key) ?? key;
    return key;
  };
  for (const key of requested ?? []) {
    if (axis === 'company' && companyId !== null && key !== companyId) continue;
    groups.set(key, {key, label: labelFor(key), ids: []});
  }
  for (const participant of participants) {
    const project = linkedProject(participant, projects);
    const type = project?.project_type;
    const key = axis === 'company' ? participant.company_id ?? null
      : axis === 'project' ? project?.id ?? null
      : axis === 'projectType' ? (type && projectTypes.has(type) ? type : null)
      : industryOf(pre.get(participant.id));
    let group = groups.get(key);
    if (!group) {
      group = {key, label: labelFor(key), ids: []};
      groups.set(key, group);
    }
    group.ids.push(participant.id);
  }
  return {axis, groups: [...groups.values()].sort((a,b) => Number(a.key === null) - Number(b.key === null) ||
    collator.compare(a.label,b.label) || collator.compare(a.key ?? '',b.key ?? ''))};
}

// The caller supplies the organization from authenticateAdmin and an already authorized fixed customer scope.
// Filters apply to participant IDs before the caller selects the eligible population for each statistic.
export async function loadAnalysisTargets(admin: any, organizationId: string, {
  companyId = null, filters = {}, preColumns, postColumns, comparisonAxis, trendGranularity, includeCandidates = false,
}: {companyId?: string | null; filters?: AnalysisFilters; preColumns?: string; postColumns?: string;
  comparisonAxis?: ComparisonAxis; trendGranularity?: TrendGranularity; includeCandidates?: boolean} = {}) {
  const linkedCompanyIds = idSet(filters.companyIds?.filter((id): id is string => id !== null));
  const companyIds = linkedCompanyIds && new Set<string | null>(linkedCompanyIds);
  if (filters.companyIds?.includes(null)) companyIds!.add(null);
  const projectIds = idSet(filters.projectIds), participantIds = idSet(filters.participantIds);
  const types = filters.projectTypes && new Set(filters.projectTypes);
  const industries = filters.industries && new Set(filters.industries);
  if ((types && [...types].some(type => !projectTypes.has(type))) ||
      (industries && [...industries].some(value => value !== null && !industryValues.has(value)))) {
    throw new APIError('INVALID_REQUEST', 400);
  }
  const custom = filters.trendPeriods;
  const period = custom ? {
    startDate:custom.map(p => p.startDate).sort()[0],
    endDate:custom.map(p => p.endDate).sort().at(-1)!,
    basis:filters.trendBasis ?? 'pre',
  } : periodRange(filters.period);
  if ((trendGranularity && !period) || (trendGranularity === 'custom' && !custom)) throw new APIError('INVALID_REQUEST');
  const ranges = custom ?? (period ? [period] : []);
  const inPeriods = (range: DateRange | null) => range !== null && ranges.some(p => overlaps(range, p));
  const buckets = trendGranularity === 'custom' ? custom!.map((p,i) => ({...p,key:`P${i+1}`,ids:[] as string[]}))
    : trendGranularity && period ? buildTrendBuckets(period, trendGranularity) : undefined;
  const filtersByProject = !!(projectIds || types || period?.basis === 'project');
  const needsProject = filtersByProject || comparisonAxis === 'project' || comparisonAxis === 'projectType';
  const companyFilterRows = linkedCompanyIds ? await readOfficialCompanies(admin, organizationId, [...linkedCompanyIds]) : undefined;
  if (companyFilterRows) requireAll(linkedCompanyIds, companyFilterRows);

  const participants: Participant[] = [];
  const participantGroups = participantIds ? chunks([...participantIds].sort()) : [null];
  // Candidate rows carry the official company and project IDs so people with the same name can be told apart (D6-07).
  const needsCompanyIds = companyIds || needsProject || comparisonAxis === 'company' || includeCandidates;
  const participantColumns = `id${includeCandidates ? ',display_name' : ''}${needsCompanyIds ? ',company_id' : ''}${needsProject || includeCandidates ? ',project_id' : ''}`;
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
  let candidates = participants.filter(p => !companyIds || companyIds.has(p.company_id ?? null));

  const projects = new Map<string, Project>();
  if (needsProject) {
    const ids = projectIds ?? new Set(candidates.map(p => p.project_id).filter((id): id is string => id != null));
    for (const group of chunks([...ids])) {
      const rows: Project[] = await readAll(() => {
        const query = admin.from('client_projects').select('id,company_id,project_type,start_date,end_date' + (comparisonAxis === 'project' ? ',name' : ''))
          .eq('organization_id', organizationId).in('id', group);
        if (companyId !== null) query.eq('company_id', companyId);
        return query;
      }, 'id');
      for (const row of rows) projects.set(row.id, row);
    }
    requireAll(projectIds, projects);
  }
  if (filtersByProject) {
    candidates = candidates.filter(p => {
      const project = linkedProject(p, projects);
      if (!project) return false;
      return (!projectIds || projectIds.has(project.id)) && (!types || types.has(project.project_type)) &&
        (period?.basis !== 'project' || inPeriods(projectRange(project)));
    });
  }

  let ids = candidates.map(p => p.id);
  const needsIndustry = industries || comparisonAxis === 'industry';
  const preProjection = [preColumns, needsIndustry && 'industry:answers->reg->industry', (includeCandidates || period?.basis === 'pre') && 'submitted_at'].filter(Boolean).join(',');
  const pre = preColumns !== undefined || preProjection ? await phaseRows(admin, ids, 'pre', preProjection) : new Map();
  ids = ids.filter(id => {
    const row = pre.get(id);
    if (period?.basis === 'pre' && !inPeriods(submissionRange(row))) return false;
    return !industries || industries.has(industryOf(row));
  });

  const postProjection = [postColumns, period?.basis === 'post' && 'submitted_at'].filter(Boolean).join(',');
  const post = postColumns !== undefined || period?.basis === 'post' ? await phaseRows(admin, ids, 'post', postProjection) : new Map();
  if (period?.basis === 'post') ids = ids.filter(id => inPeriods(submissionRange(post.get(id))));
  const selected = new Set(ids);
  for (const rows of [pre, post]) for (const id of rows.keys()) if (!selected.has(id)) rows.delete(id);
  const members = comparisonAxis || buckets ? candidates.filter(p => selected.has(p.id)) : [];
  const comparison = comparisonAxis ? buildComparison(comparisonAxis, members, {
    officialCompanies: comparisonAxis === 'company'
      ? companyFilterRows ?? await readOfficialCompanies(admin, organizationId, members.map(p => p.company_id))
      : new Map(),
    companyIds, projectIds, projects, types, industries, pre, companyId,
  }) : undefined;
  let overlapTargetCount = 0;
  if (buckets && period) {
    for (const member of members) {
      const project = period.basis === 'project' ? linkedProject(member, projects) : undefined;
      const range = period.basis === 'project' ? (project ? projectRange(project) : null)
        : submissionRange((period.basis === 'pre' ? pre : post).get(member.id));
      if (!range) continue;
      let memberships = 0;
      for (const bucket of buckets) {
        if (!overlaps(range, bucket)) continue;
        bucket.ids.push(member.id);
        memberships++;
      }
      if (memberships > 1) overlapTargetCount++;
    }
  }
  const trend = buckets && period ? {granularity:trendGranularity, basis:period.basis, timeZone:'Asia/Seoul',
    startDate:period.startDate, endDate:period.endDate, membership:period.basis === 'project' ? 'project_overlap' : 'submission_date',
    overlapTargetCount, buckets} : undefined;
  const appliedFilters = {
    ...(companyIds && {companyIds: [...companyIds]}),
    ...(projectIds && {projectIds: [...projectIds]}),
    ...(types && {projectTypes: [...types]}),
    ...(industries && {industries: [...industries]}),
    ...(participantIds && {participantSelectionCount: participantIds.size}),
    ...(period && {period}),
    ...(custom && {trendPeriods:custom}),
  };
  const candidateRows = includeCandidates ? candidates.filter(p => selected.has(p.id)).map(p => {
    const row = pre.get(p.id);
    return {id:p.id, name:p.display_name || '이름 미등록', submittedAt:row?.status === 'submitted' ? row.submitted_at ?? null : null,
      companyId:p.company_id ?? null, projectId:p.project_id ?? null};
  }) : undefined;
  return {ids, pre, post, appliedFilters, comparison, trend, candidateRows};
}
