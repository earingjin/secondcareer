import {APIError, secretDigest} from './registration-http.ts';
import {readAll, chunks} from './admin-access.ts';

// 6-C6 (requirements 10.4): counts shown before a business end (deactivation), a reactivation or an account deletion.
// - Counts only. No name, contact, answer, score or token is read beyond what a count needs, and nothing is returned
//   except numbers and fixed flags.
// - Every 6-C6 action keeps the data: participants keep their official company/project IDs, stored assessments and
//   statistics stay as they are. The counts tell what will stop (new intakes, new classification, access), not what is lost.
// - The counts are advisory. The state checks at execution and the intake RPCs (checked on every request) stay the rule.
//   impactKey lets the execution compare the important counts with what the administrator confirmed.
export const IMPACT_KEY = /^[0-9a-f]{32}$/;
export async function impactKey(parts: unknown[]) {
  return (await secretDigest(JSON.stringify(parts))).slice(0, 32);
}
export function confirmedImpact(body: Record<string, unknown>) {
  if (!('confirmedImpact' in body)) return null;
  if (typeof body.confirmedImpact !== 'string' || !IMPACT_KEY.test(body.confirmedImpact)) throw new APIError('INVALID_REQUEST');
  return body.confirmedImpact;
}
const live = (expires: unknown, now: number) => expires === null || (typeof expires === 'string' && Date.parse(expires) > now);
// A link that takes intakes now: enabled and within validity, pre or post (post links can be activated since 2026-12-17).
export const linkActive = (link: any, now: number) => ['pre', 'post'].includes(link.phase) && link.enabled === true && live(link.expires_at, now);

// Participants linked by official ID and the stored assessment states (pre/post submitted are kept for statistics).
export async function participantImpact(admin: any, org: string, column: 'company_id' | 'project_id', id: string) {
  const rows = await readAll(() => admin.from('participants').select('id').eq('organization_id', org).eq(column, id), 'id');
  const ids = rows.map(r => r.id);
  let preSubmitted = 0, postSubmitted = 0, draftAssessments = 0;
  for (const group of chunks(ids)) {
    for (const a of await readAll(() => admin.from('assessments').select('id,participant_id,phase,status').in('participant_id', group), 'id')) {
      if (!['pre', 'post'].includes(a.phase) || !['draft', 'submitted'].includes(a.status)) throw new APIError('ASSESSMENT_STATE_INVALID', 500);
      if (a.status === 'draft') draftAssessments++;
      else if (a.phase === 'pre') preSubmitted++;
      else postSubmitted++;
    }
  }
  return {linkedParticipants: ids.length, preSubmitted, postSubmitted, draftAssessments};
}

// Unfinished intakes on the given links: pre drafts (public_intakes) and post sessions (post_link_sessions, B-01).
// A post-session read that fails is reported as unknown (null), never as 0, so the screen can say so.
export async function linkUsage(admin: any, links: any[], now = Date.now()) {
  const pre = links.filter(l => l.phase === 'pre').map(l => l.id), post = links.filter(l => l.phase === 'post').map(l => l.id);
  let openPreDrafts = 0, preSubmittedViaLinks = 0;
  for (const group of chunks(pre)) {
    for (const r of await readAll(() => admin.from('public_intakes').select('id,status,expires_at').in('link_id', group), 'id')) {
      if (r.status === 'submitted') preSubmittedViaLinks++;
      else if (r.status === 'draft') { if (live(r.expires_at, now)) openPreDrafts++; }
      else throw new APIError('INTAKE_STATE_INVALID', 500);
    }
  }
  let openPostSessions: number | null = 0;
  try {
    for (const group of chunks(post)) {
      for (const r of await readAll(() => admin.from('post_link_sessions').select('id,status,expires_at').in('link_id', group), 'id')) {
        if (r.status === 'draft' && live(r.expires_at, now)) openPostSessions!++;
      }
    }
  } catch { openPostSessions = null; }
  return {openPreDrafts, openPostSessions, preSubmittedViaLinks};
}

async function linksOf(admin: any, org: string, column: 'company_id' | 'project_id', id: string) {
  return readAll(() => admin.from('public_intake_links').select('id,phase,enabled,expires_at,company_id,project_id').eq('organization_id', org).eq(column, id), 'id');
}

// Managers who can open this company now, and how many of them would have no other active company left.
// Without the company-manager feature (flag off) nothing is read and null is returned.
async function managerImpact(admin: any, org: string, companyId: string) {
  if (Deno.env.get('SECONDCAREER_COMPANY_MANAGER_ENABLED') !== 'true') return null;
  const access = await readAll(() => admin.from('company_manager_access').select('manager_user_id').eq('organization_id', org).eq('company_id', companyId), 'manager_user_id');
  let withAccess = 0, withoutOtherActiveCompany = 0;
  for (const {manager_user_id: managerId} of access) {
    const {data: account, error} = await admin.from('company_manager_accounts').select('user_id,status').eq('organization_id', org).eq('user_id', managerId).maybeSingle();
    if (error || !account) throw new APIError('QUERY_FAILED', 503);
    if (account.status !== 'active') continue;
    withAccess++;
    const others = await readAll(() => admin.from('company_manager_access').select('company_id').eq('organization_id', org).eq('manager_user_id', managerId), 'company_id');
    let otherActive = false;
    for (const {company_id} of others) {
      if (company_id === companyId) continue;
      const {data: c, error: e} = await admin.from('client_companies').select('id,status').eq('organization_id', org).eq('id', company_id).maybeSingle();
      if (e || !c) throw new APIError('QUERY_FAILED', 503);
      if (c.status === 'active') { otherActive = true; break; }
    }
    if (!otherActive) withoutOtherActiveCompany++;
  }
  return {activeManagersWithAccess: withAccess, managersWithoutOtherActiveCompany: withoutOtherActiveCompany};
}

// The KST calendar day (the existing link-expiry rule): a project whose end_date is before it has ended.
const todayKst = (now: number) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
const ended = (project: any, now: number) => typeof project?.end_date === 'string' && project.end_date < todayKst(now);
// The key covers every count and state the confirmation text shows (6-C6 follow-up): any of them changing between the
// confirmation and the execution makes the execution answer IMPACT_CHANGED instead of writing.
const keyOf = (kind: string, row: any, impact: Record<string, unknown>) =>
  impactKey([kind, row.id, row.status, row.updated_at, ...Object.keys(impact).sort().map(k => [k, impact[k]])]);

// Deactivation (business end) of an active company, or reactivation of an inactive one (mode tells which).
// Reactivation changes no project or link state: the counts tell which existing links accept again at once
// (enabled, within validity, project active or none) and how many of them belong to a project whose end date passed.
export async function companyImpact(admin: any, org: string, company: any) {
  const now = Date.now();
  const participants = await participantImpact(admin, org, 'company_id', company.id);
  const projects = await readAll(() => admin.from('client_projects').select('id,status,end_date').eq('organization_id', org).eq('company_id', company.id), 'id');
  const links = await linksOf(admin, org, 'company_id', company.id);
  const managers = await managerImpact(admin, org, company.id);
  let impact: Record<string, unknown>;
  if (company.status === 'inactive') {
    const byId = new Map(projects.map(p => [p.id, p]));
    const reopen = links.filter(l => linkActive(l, now) && (l.project_id === null || byId.get(l.project_id)?.status === 'active'));
    impact = {
      mode: 'reactivate', ...participants, statisticsPreserved: true,
      projects: projects.length, activeProjects: projects.filter(p => p.status === 'active').length,
      endedActiveProjects: projects.filter(p => p.status === 'active' && ended(p, now)).length,
      links: links.length, reopenLinks: reopen.length,
      reopenEndedLinks: reopen.filter(l => l.project_id !== null && ended(byId.get(l.project_id), now)).length,
      managers
    };
  } else {
    impact = {
      mode: 'deactivate', ...participants, statisticsPreserved: true,
      projects: projects.length, activeProjects: projects.filter(p => p.status === 'active').length,
      links: links.length, activeLinks: links.filter(l => linkActive(l, now)).length, ...await linkUsage(admin, links, now),
      managers
    };
  }
  return {impact, impactKey: await keyOf('company', company, impact)};
}

// Same for a project. A reactivation also needs an active company (refused at execution otherwise).
export async function projectImpact(admin: any, org: string, project: any) {
  const now = Date.now();
  const participants = await participantImpact(admin, org, 'project_id', project.id);
  const links = await linksOf(admin, org, 'project_id', project.id);
  let impact: Record<string, unknown>;
  if (project.status === 'inactive') {
    // An unassigned project (company_id null) has no company, so no company state blocks its reactivation (companyActive true).
    const {data: company, error} = project.company_id === null ? {data: {id: null, status: 'active'}, error: null}
      : await admin.from('client_companies').select('id,status').eq('organization_id', org).eq('id', project.company_id).maybeSingle();
    if (error || !company) throw new APIError('QUERY_FAILED', 503);
    const reopen = links.filter(l => linkActive(l, now)).length, projectEnded = ended(project, now);
    impact = {mode: 'reactivate', ...participants, statisticsPreserved: true, companyActive: company.status === 'active',
      projectEnded, links: links.length, reopenLinks: reopen, reopenEndedLinks: projectEnded ? reopen : 0};
  } else {
    impact = {mode: 'deactivate', ...participants, statisticsPreserved: true, links: links.length,
      activeLinks: links.filter(l => linkActive(l, now)).length, ...await linkUsage(admin, links, now)};
  }
  return {impact, impactKey: await keyOf('project', project, impact)};
}

// One link. lastActivePublicPre (pre-assessment only; a post link never counts): turning it off leaves the organization without any active public pre-assessment link.
export async function intakeLinkImpact(admin: any, org: string, link: any) {
  const now = Date.now();
  const usage = await linkUsage(admin, [link], now);
  let lastActivePublicPre = false;
  if (link.phase === 'pre' && link.company_id === null && linkActive(link, now)) {
    const publics = await readAll(() => admin.from('public_intake_links').select('id,phase,enabled,expires_at').eq('organization_id', org).eq('phase', 'pre').is('company_id', null), 'id');
    lastActivePublicPre = !publics.some(l => l.id !== link.id && linkActive(l, now));
  }
  const impact = {...usage, active: linkActive(link, now), lastActivePublicPre, statisticsPreserved: true};
  return {impact, impactKey: await keyOf('link', {id: link.id, status: link.enabled, updated_at: link.updated_at}, impact)};
}
