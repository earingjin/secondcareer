import {authenticateAdmin, readAll} from '../_shared/admin-access.ts';
import {APIError, failure, headers, readBody, respond} from '../_shared/registration-http.ts';
import {intakeLinkImpact, confirmedImpact} from '../_shared/business-impact.ts';

const methods = 'GET, POST, PATCH, OPTIONS';
const linkIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
// Timestamps keep the database's own text (microseconds) so it can be used as an exact concurrency token.
const strictTime = (value: unknown) => typeof value === 'string' && value.length <= 40 &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
// Same instant across time-zone notation, with the fractional part (up to 6 digits) compared exactly.
function instant(value: string | null) {
  if (value === null) return null;
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!m) return null;
  const seconds = Date.parse(m[1] + m[3]);
  return Number.isFinite(seconds) ? BigInt(seconds) * 1000n + BigInt((m[2] ?? '').padEnd(6, '0') || '0') : null;
}
const sameTime = (a: string | null, b: string | null) => {
  if (a === null || b === null) return a === b;
  const x = instant(a), y = instant(b);
  return x !== null && y !== null && x === y;
};
const columns = 'id,name,phase,company_id,project_id,enabled,expires_at,created_at,updated_at';
const control = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function publicBaseUrl(value: unknown) {
  // The stored address supplies the path. Only server configuration can approve its origin.
  const allowed = /^https:\/\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?(:[0-9]{1,5})?(\/([a-z0-9._~!$&'()*+,;=:@/-]|%[a-f0-9]{2})*)?$/i;
  if (typeof value !== 'string' || value.length > 2048 || !allowed.test(value)) return null;
  try {
    const url = new URL(value);
    if (/(^|[.-])(localhost|local)([.-]|$)/.test(url.hostname)) return null;
    const origins = Deno.env.get('SECONDCAREER_PUBLIC_INTAKE_ALLOWED_ORIGINS')?.split(',') ?? [];
    return origins.some(entry => {
      const origin = entry.trim();
      return origin === url.origin || origin === url.origin + '/';
    }) ? url.href : null;
  } catch {
    return null;
  }
}

function checkedLink(row: any) {
  if (!row || typeof row.id !== 'string' || !linkIdPattern.test(row.id) || typeof row.name !== 'string' || !row.name ||
      !['pre', 'post'].includes(row.phase) || typeof row.enabled !== 'boolean' ||
      (row.company_id !== null && !uuidPattern.test(row.company_id)) || (row.project_id !== null && !uuidPattern.test(row.project_id)) ||
      (row.project_id !== null && row.company_id === null) ||
      (row.expires_at !== null && !validDate(row.expires_at)) || !validDate(row.created_at) || !strictTime(row.updated_at)) throw new APIError('QUERY_FAILED', 503);
  return {
    id: row.id, name: row.name, phase: row.phase, companyId: row.company_id, projectId: row.project_id,
    enabled: row.enabled, expiresAt: row.expires_at, createdAt: row.created_at, updatedAt: row.updated_at
  };
}

// Post-assessment intake readiness, from server configuration only (the secret itself is never returned).
// It mirrors the public post function: the switch must be on and the matching secret at least 16 characters.
const postIntakeReady = () => Deno.env.get('SECONDCAREER_POST_LINK_ENABLED') === 'true' &&
  (Deno.env.get('SECONDCAREER_POST_MATCH_PEPPER') ?? '').length >= 16;

async function config(admin: any, organizationId: string) {
  const {data:organization, error} = await admin.from('organizations').select('assessment_url')
    .eq('id', organizationId).maybeSingle();
  if (error || !organization) throw new APIError('QUERY_FAILED', 503);
  return {
    baseUrl: publicBaseUrl(organization.assessment_url),
    serverTime: new Date().toISOString(),
    intakeEnabled: Deno.env.get('SECONDCAREER_PUBLIC_INTAKE_ENABLED') === 'true',
    postIntakeReady: postIntakeReady(),
    // Booleans only (diagnostics): never the values.
    postSwitchConfigured: Deno.env.get('SECONDCAREER_POST_LINK_ENABLED') !== undefined,
    postSwitchEnabled: Deno.env.get('SECONDCAREER_POST_LINK_ENABLED') === 'true',
    postPepperConfigured: Deno.env.get('SECONDCAREER_POST_MATCH_PEPPER') !== undefined,
    postPepperLengthValid: (Deno.env.get('SECONDCAREER_POST_MATCH_PEPPER') ?? '').length >= 16
  };
}

async function legacyList(admin: any, organizationId: string) {
  // Compatible contract: public (organization-wide) pre-assessment links only, same minimal columns.
  const rows = await readAll(() => admin.from('public_intake_links').select('id,enabled,expires_at,created_at')
    .eq('organization_id', organizationId).eq('phase', 'pre').is('company_id', null).is('project_id', null), 'id');
  const links = rows.map(({id,enabled,expires_at,created_at}) => {
    if (!linkIdPattern.test(id) || typeof enabled !== 'boolean' ||
        (expires_at !== null && !validDate(expires_at)) || !validDate(created_at)) {
      throw new APIError('QUERY_FAILED', 503);
    }
    return {id,enabled,expiresAt:expires_at === null ? null : new Date(expires_at).toISOString(),createdAt:new Date(created_at).toISOString()};
  });
  return {...await config(admin, organizationId), links};
}

async function managementList(admin: any, organizationId: string) {
  const base = await config(admin, organizationId);
  const rows = await readAll(() => admin.from('public_intake_links').select(columns).eq('organization_id', organizationId), 'id');
  const companyRows = await readAll(() => admin.from('client_companies').select('id,name,status')
    .eq('organization_id', organizationId), 'id');
  const projectRows = await readAll(() => admin.from('client_projects').select('id,company_id,name,status,start_date,end_date')
    .eq('organization_id', organizationId), 'id');
  const companies = new Map<string, any>(companyRows.map(c => [c.id, c]));
  const projects = new Map<string, any>(projectRows.map(p => [p.id, p]));
  const links = rows.map(row => {
    const link = checkedLink(row);
    const company = link.companyId ? companies.get(link.companyId) : null;
    const project = link.projectId ? projects.get(link.projectId) : null;
    if ((link.companyId && !company) || (link.projectId && (!project || project.company_id !== link.companyId))) {
      throw new APIError('QUERY_FAILED', 503);
    }
    return {
      ...link,
      companyName: company?.name ?? null, companyActive: company ? company.status === 'active' : null,
      projectName: project?.name ?? null, projectActive: project ? project.status === 'active' : null,
      // 6-C6 follow-up: lets the screen find links of a project whose end date passed (kept open or reopened by a reactivation).
      projectEndDate: project ? projectDate(project.end_date) : null
    };
  });
  const activeCompanies = companyRows.filter(c => c.status === 'active' && typeof c.name === 'string' && c.name);
  const activeIds = new Set(activeCompanies.map(c => c.id));
  return {
    ...base, links,
    companies: activeCompanies.map(c => ({id:c.id, name:c.name})),
    // 6-C6: the project period lets the screen offer the end date as the default validity and the start year in the name.
    projects: projectRows.filter(p => p.status === 'active' && activeIds.has(p.company_id) && typeof p.name === 'string' && p.name)
      .map(p => ({id:p.id, companyId:p.company_id, name:p.name, startDate:projectDate(p.start_date), endDate:projectDate(p.end_date)}))
  };
}
const projectDate = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

async function impactView(admin: any, organizationId: string, linkId: string | null) {
  if (typeof linkId !== 'string' || !linkIdPattern.test(linkId)) throw new APIError('INVALID_REQUEST', 400);
  const current = await readLink(admin, {id: linkId.toLowerCase(), organization_id: organizationId});
  if (!current) throw new APIError('NOT_FOUND', 404);
  const link = checkedLink(current);
  return {linkId:link.id, phase:link.phase, enabled:link.enabled, updatedAt:link.updatedAt, ...await intakeLinkImpact(admin, organizationId, current)};
}

function checkedName(value: unknown) {
  if (typeof value !== 'string' || !value || value !== value.trim() || [...value].length > 200 || control.test(value)) {
    throw new APIError('INVALID_REQUEST', 400);
  }
  return value;
}
const nullableUuid = (value: unknown) => {
  if (value === null) return null;
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new APIError('INVALID_REQUEST', 400);
  return value.toLowerCase();
};
const nullableTime = (value: unknown) => {
  if (value === null) return null;
  if (!strictTime(value)) throw new APIError('INVALID_REQUEST', 400);
  return value as string;
};
const futureOrNull = (value: string | null) => {
  if (value !== null && Date.parse(value) <= Date.now()) throw new APIError('INVALID_EXPIRY', 400);
};

// Active, same-organization target check. A later change can still race with the save; the A-03
// intake RPC re-checks active targets on every start and submit, so a stale link cannot admit intakes.
async function requireActiveTarget(admin: any, organizationId: string, companyId: string | null, projectId: string | null) {
  if (companyId === null) return;
  const {data:company, error:companyError} = await admin.from('client_companies').select('id,status')
    .eq('organization_id', organizationId).eq('id', companyId).maybeSingle();
  if (companyError) throw new APIError('QUERY_FAILED', 503);
  if (!company || company.status !== 'active') throw new APIError('INVALID_TARGET', 400);
  if (projectId === null) return;
  const {data:project, error:projectError} = await admin.from('client_projects').select('id,company_id,status')
    .eq('organization_id', organizationId).eq('id', projectId).maybeSingle();
  if (projectError) throw new APIError('QUERY_FAILED', 503);
  if (!project || project.company_id !== companyId || project.status !== 'active') throw new APIError('INVALID_TARGET', 400);
}

async function readLink(admin: any, filters: Record<string, string>) {
  let query = admin.from('public_intake_links').select('organization_id,' + columns);
  for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
  const {data, error} = await query.maybeSingle();
  if (error) throw new APIError('QUERY_FAILED', 503);
  return data;
}

async function create(admin: any, organizationId: string, body: Record<string, unknown>) {
  const keys = Object.keys(body);
  const required = ['linkId', 'name', 'phase', 'companyId', 'projectId', 'expiresAt'];
  if (keys.length !== required.length || !required.every(key => keys.includes(key))) throw new APIError('INVALID_REQUEST', 400);
  if (typeof body.linkId !== 'string' || !linkIdPattern.test(body.linkId)) throw new APIError('INVALID_REQUEST', 400);
  const linkId = body.linkId.toLowerCase();
  const name = checkedName(body.name);
  if (body.phase !== 'pre' && body.phase !== 'post') throw new APIError('INVALID_REQUEST', 400);
  const phase = body.phase;
  const companyId = nullableUuid(body.companyId), projectId = nullableUuid(body.projectId);
  if (projectId !== null && companyId === null) throw new APIError('INVALID_REQUEST', 400);
  // Post-assessment links are organization-wide or project-scoped only; a company-only post link is refused.
  if (phase === 'post' && companyId !== null && projectId === null) throw new APIError('INVALID_REQUEST', 400);
  const expiresAt = nullableTime(body.expiresAt);

  const same = (row: any) => row.organization_id === organizationId && row.name === name && row.phase === phase &&
    row.company_id === companyId && row.project_id === projectId && sameTime(row.expires_at, expiresAt);
  // A retry with the same ID and the same content returns the stored row. Anything else, including
  // another organization's row, is a plain conflict that reveals nothing about that row.
  const existing = await readLink(admin, {id: linkId});
  if (existing) {
    if (!same(existing)) throw new APIError('LINK_CONFLICT', 409);
    return {status: 200, link: checkedLink(existing)};
  }
  futureOrNull(expiresAt);
  await requireActiveTarget(admin, organizationId, companyId, projectId);
  // Always created disabled (pre and post); activation is a separate, checked update.
  const {data, error} = await admin.from('public_intake_links').insert({
    id: linkId, organization_id: organizationId, name, phase, company_id: companyId, project_id: projectId,
    enabled: false, expires_at: expiresAt
  }).select(columns).single();
  if (error) {
    if (error.code === '23505') {
      const raced = await readLink(admin, {id: linkId});
      if (raced && same(raced)) return {status: 200, link: checkedLink(raced)};
      throw new APIError('LINK_CONFLICT', 409);
    }
    if (error.code === '23503' || error.code === '23514') throw new APIError('INVALID_TARGET', 400);
    throw new APIError('LINK_OUTCOME_UNKNOWN', 503);
  }
  return {status: 201, link: checkedLink({...data, organization_id: organizationId})};
}

async function update(admin: any, organizationId: string, body: Record<string, unknown>) {
  const keys = Object.keys(body);
  const editable = ['name', 'enabled', 'expiresAt'];
  if (!keys.includes('linkId') || !keys.includes('expectedUpdatedAt') ||
      keys.some(key => !['linkId', 'expectedUpdatedAt', 'confirmedImpact', ...editable].includes(key)) ||
      !keys.some(key => editable.includes(key))) throw new APIError('INVALID_REQUEST', 400);
  if (typeof body.linkId !== 'string' || !linkIdPattern.test(body.linkId) || !strictTime(body.expectedUpdatedAt)) {
    throw new APIError('INVALID_REQUEST', 400);
  }
  const linkId = body.linkId.toLowerCase(), expected = body.expectedUpdatedAt as string;
  const change: Record<string, unknown> = {};
  if ('name' in body) change.name = checkedName(body.name);
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') throw new APIError('INVALID_REQUEST', 400);
    change.enabled = body.enabled;
  }
  if ('expiresAt' in body) change.expires_at = nullableTime(body.expiresAt);

  const current = await readLink(admin, {id: linkId, organization_id: organizationId});
  if (!current) throw new APIError('NOT_FOUND', 404);
  if (current.updated_at !== expected) throw new APIError('LINK_CONFLICT', 409);
  const link = checkedLink(current);
  // An unchanged stored expiry is kept as is (it may be an arbitrary past or future time).
  if ('expires_at' in change && !sameTime(change.expires_at as string | null, link.expiresAt)) futureOrNull(change.expires_at as string | null);
  if (change.enabled === true && !link.enabled) {
    // A post link opens only while the server is ready to accept post intakes; otherwise nothing is written.
    if (link.phase === 'post' && !postIntakeReady()) throw new APIError('POST_NOT_CONFIGURED', 503);
    const expiry = 'expires_at' in change ? change.expires_at as string | null : link.expiresAt;
    futureOrNull(expiry);
    await requireActiveTarget(admin, organizationId, link.companyId, link.projectId);
  }
  // 6-C6: a deactivation may carry the impact the administrator confirmed; a changed impact writes nothing.
  const confirmed = confirmedImpact(body);
  if (confirmed !== null) {
    if (change.enabled !== false) throw new APIError('INVALID_REQUEST', 400);
    const fresh = await intakeLinkImpact(admin, organizationId, current);
    if (fresh.impactKey !== confirmed) {
      throw Object.assign(new APIError('IMPACT_CHANGED', 409), {detail:{linkId:link.id, phase:link.phase, enabled:link.enabled, updatedAt:link.updatedAt, ...fresh}});
    }
  }
  // Only the three editable columns are written. Scope columns are also immutable in the database.
  const {data, error} = await admin.from('public_intake_links').update(change)
    .eq('organization_id', organizationId).eq('id', linkId).eq('updated_at', expected).select(columns);
  if (error) throw new APIError('LINK_OUTCOME_UNKNOWN', 503);
  if (!Array.isArray(data) || data.length > 1) throw new APIError('LINK_OUTCOME_UNKNOWN', 503);
  if (!data.length) {
    const again = await readLink(admin, {id: linkId, organization_id: organizationId});
    throw again ? new APIError('LINK_CONFLICT', 409) : new APIError('NOT_FOUND', 404);
  }
  return {status: 200, link: checkedLink(data[0])};
}

export async function handleAdminPublicIntakeLinks(req: Request) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {status:204, headers:{...headers,'Access-Control-Allow-Methods':methods}});
  }
  let response: Response;
  try {
    if (!['GET', 'POST', 'PATCH'].includes(req.method)) throw new APIError('METHOD_NOT_ALLOWED', 405);
    const {profile, admin, params} = await authenticateAdmin(req, req.method === 'GET' ? ['view', 'linkId'] : []);
    const organizationId = profile.organization_id;
    if (req.method === 'GET') {
      const view = params.get('view');
      if (view === 'impact' && params.size === 2) response = respond(await impactView(admin, organizationId, params.get('linkId')));
      else if (params.has('linkId') || (view !== null && view !== 'management')) throw new APIError('INVALID_REQUEST', 400);
      else response = respond(view === 'management' ? await managementList(admin, organizationId) : await legacyList(admin, organizationId));
    } else {
      const body = await readBody(req);
      const result = req.method === 'POST' ? await create(admin, organizationId, body) : await update(admin, organizationId, body);
      response = respond({link: result.link}, result.status);
    }
  } catch (error) {
    response = (error as any)?.detail ? respond({error:(error as any).code, ...(error as any).detail}, (error as any).status) : failure(error);
  }
  response.headers.set('Access-Control-Allow-Methods', methods);
  if (response.status === 405) response.headers.set('Allow', methods);
  return response;
}

Deno.serve(handleAdminPublicIntakeLinks);
