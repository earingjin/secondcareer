import {APIError, failure, headers, respond} from '../_shared/registration-http.ts';
import {authenticateAdmin, readAll, readOrganizationCounselors, chunks, phaseRows, companyOf, byCompany} from '../_shared/admin-access.ts';
import {officialCompanyOf, readOfficialCompanies} from '../_shared/official-companies.ts';

// REQ-A-001/002 (read only): the administrator's organization, its registered
// companies, counselors and participants. Nothing here creates, changes or deletes
// an account, assignment or company. The assignment endpoint handles writes separately.
// - The extended response includes official company counts by participant company_id.
//   The legacy companies field and input-company filter still use participants.company_name.
// - Returned per participant: participant ID (report lookup key), registered display
//   name, login ID, company label, counselor reference and pre-assessment state. No phone, e-mail, internal Auth
//   e-mail, answers, results or post-assessment content.
// Authentication, role and organization scope: ../_shared/admin-access.ts.
const collator = new Intl.Collator('ko');

type CompanyAssignment = ReturnType<typeof officialCompanyOf> & {counselorId: string | null};

function officialCompanyTotals(participants: CompanyAssignment[]) {
  const groups = new Map<string | null, {id: string | null, name: string | null, total: number, counselors: Set<string>}>();
  for (const {companyId:id, officialCompanyName:name, counselorId} of participants) {
    let group = groups.get(id);
    if (!group) groups.set(id, group = {id, name, total:0, counselors:new Set()});
    group.total++;
    if (counselorId) group.counselors.add(counselorId);
  }
  return [...groups.values()].sort((a,b) => {
    if (a.id === null) return 1;
    if (b.id === null) return -1;
    return collator.compare(a.name ?? '', b.name ?? '') || a.id.localeCompare(b.id);
  }).map(c => ({id:c.id,name:c.name,total:c.total,counselors:c.counselors.size}));
}

async function loginIds(admin: any, userIds: string[]) {
  const ids = new Map<string, string>();
  for (const group of chunks(userIds)) {
    for (const row of await readAll(() => admin.from('server_login_lookup').select('user_id,login_id').in('user_id', group), 'user_id')) {
      if (typeof row.login_id === 'string') ids.set(row.user_id, row.login_id);
    }
  }
  return ids;
}

export async function handleAdminDirectory(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (req.method !== 'GET') return respond({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const {profile, admin, params} = await authenticateAdmin(req,['companyId','includeAssignments']);
    const extended=params.get('includeAssignments')==='true';
    if(params.has('includeAssignments')&&(!extended||params.has('companyId')))throw new APIError('INVALID_REQUEST',400);
    const org = profile.organization_id;
    let selectedCompany: {id:string,name:string} | null = null;
    if(params.has('companyId')){
      const id=params.get('companyId')!;
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new APIError('INVALID_REQUEST',400);
      const key=id.toLowerCase();
      selectedCompany=(await readOfficialCompanies(admin,org,[key])).get(key)??null;
      if(!selectedCompany)throw new APIError('FORBIDDEN',403);
    }
    const {data:organization, error:orgError} = await admin.from('organizations').select('name').eq('id', org).maybeSingle();
    if (orgError || !organization) throw new APIError('ORGANIZATION_QUERY_FAILED', 503);
    const participants = await readAll(() => {
      const query=admin.from('participants').select(selectedCompany?'id,display_name,counselor_user_id,auth_user_id':'id,display_name,company_name,counselor_user_id,auth_user_id'+(extended?',company_id,project_id':'')).eq('organization_id',org);
      return selectedCompany?query.eq('company_id',selectedCompany.id):query;
    }, 'id');
    const assignedIds=new Set(participants.map(p=>p.counselor_user_id).filter(Boolean));
    const counselorRows = (await readOrganizationCounselors(admin,org,extended?'user_id,display_name,counselor_status':undefined))
      .filter(c=>!selectedCompany||assignedIds.has(c.user_id));
    const pre = await phaseRows(admin, participants.map(p => p.id), 'pre',extended?'submitted_at':'');
    // STEP 4: post-assessment STATUS only (none/draft/submitted) so the admin screen can offer the comparison.
    // No post answers here; the comparison itself is secondcareer-admin-post-compare. Only when a post feature is on.
    const postOn = Deno.env.get('SECONDCAREER_POST_DRAFT_ENABLED') === 'true' || Deno.env.get('SECONDCAREER_POST_LINK_ENABLED') === 'true';
    const post = postOn ? await phaseRows(admin, participants.map(p => p.id), 'post') : null;
    const mastersById = await readOfficialCompanies(admin,org,extended?undefined:[]);
    const masters = [...mastersById.values()];
    const activeCompanies = new Set(masters.filter(c=>c.status==='active').map(c=>c.id));
    const projects = extended ? await readAll(() => admin.from('client_projects')
      .select('id,company_id,name,status,project_type,start_date,end_date').eq('organization_id',org),'id') : [];
    const projectsById = new Map(projects.map(p=>[p.id,p]));
    const logins = await loginIds(admin, [...new Set([...counselorRows.map(c => c.user_id), ...participants.map(p => p.auth_user_id).filter(Boolean)])]);

    const counselors = new Map<string, {id: string, name: string, loginId: string | null, assigned: number, accountStatus?:string}>();
    for (const c of counselorRows) counselors.set(c.user_id, {id:c.user_id, name:typeof c.display_name === 'string' && c.display_name.trim() ? c.display_name.trim() : '이름 미등록', loginId:logins.get(c.user_id) ?? null, assigned:0,...(extended?{accountStatus:c.counselor_status}:{})});
    const companies = new Map<string, {name: string | null, total: number, counselors: Set<string>}>();
    let unassigned = 0, unknownCounselor = 0;
    const classifications: CompanyAssignment[] = [];
    const list = participants.map(p => {
      const companyName = selectedCompany?selectedCompany.name:companyOf(p.company_name), key = companyName ?? '';
      if (!companies.has(key)) companies.set(key, {name:companyName, total:0, counselors:new Set()});
      const company = companies.get(key)!; company.total++;
      // A reference to someone who is not a counselor of this organization is reported as
      // "needs checking" without revealing who it points to.
      const counselor = p.counselor_user_id ? counselors.get(p.counselor_user_id) : undefined;
      const assignment = !p.counselor_user_id ? 'unassigned' : counselor ? 'assigned' : 'unknown';
      if (counselor) { counselor.assigned++; company.counselors.add(counselor.id); }
      else if (assignment === 'unassigned') unassigned++; else unknownCounselor++;
      // `id` lets the admin screen ask for this participant's report. It is a lookup key
      // only: secondcareer-admin-report re-checks the organization on every request.
      const project=projectsById.get(p.project_id);
      const classification=extended?officialCompanyOf(mastersById,p.company_id):null;
      if(classification)classifications.push({...classification,counselorId:counselor?.id??null});
      return {id:p.id, name:p.display_name || '', loginId:(p.auth_user_id && logins.get(p.auth_user_id)) || null, companyName,
        counselorId:counselor ? counselor.id : null, assignment, preStatus:pre.get(p.id)?.status || 'notStarted',
        ...(post?{postStatus:post.get(p.id)?.status==='submitted'?'submitted':post.has(p.id)?'draft':'none'}:{}),
        ...(classification?{...classification,
          projectId:p.project_id??null,projectName:project?.company_id===p.company_id?project?.name??null:null,
          submittedAt:pre.get(p.id)?.submitted_at??null,reportAvailable:pre.get(p.id)?.status==='submitted'}:{})};
    });
    list.sort((a, b) => byCompany({name:a.companyName}, {name:b.companyName}) || collator.compare(a.name, b.name) || collator.compare(a.loginId || '', b.loginId || ''));
    return respond({
      ...(selectedCompany?{scope:'company',companyId:selectedCompany.id,companyName:selectedCompany.name}:{scope:'organization',organizationName:organization.name || ''}), generatedAt:new Date().toISOString(),
      totals:{participants:list.length, counselors:counselors.size, unassigned, unknownCounselor},
      counselors:[...counselors.values()].sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.loginId || '', b.loginId || '')),
      ...(!selectedCompany?{companies:[...companies.values()].sort(byCompany).map(c => ({name:c.name, total:c.total, counselors:c.counselors.size}))}:{}),
      ...(extended?{officialCompanies:officialCompanyTotals(classifications),
        assignmentCompanies:masters.filter(c=>activeCompanies.has(c.id)).map(c=>({id:c.id,name:c.name})),
        assignmentProjects:projects.filter(p=>p.status==='active'&&activeCompanies.has(p.company_id))
          .map(p=>({id:p.id,companyId:p.company_id,name:p.name,projectType:p.project_type,startDate:p.start_date,endDate:p.end_date}))}:{}),
      participants:list
    });
  } catch (error) { return failure(error); }
}
Deno.serve(handleAdminDirectory);
