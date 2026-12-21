import {APIError, failure, headers, respond} from '../_shared/registration-http.ts';
import {authenticateAdmin, readAll, phaseStates, byCompany} from '../_shared/admin-access.ts';
import {officialCompanyOf, readOfficialCompanies} from '../_shared/official-companies.ts';

// REQ-A-004: read-only progress counts for an administrator.
// Only submission state is read (assessments.phase/status). Answers, results,
// personal fields and the calculation engine are never loaded or returned.
// Authentication, role and organization scope: ../_shared/admin-access.ts.
type Counts = {notStarted: number, draft: number, submitted: number};
const zero = (): Counts => ({notStarted:0, draft:0, submitted:0});
const add = (counts: Counts, state: 'draft' | 'submitted' | undefined) => { counts[state || 'notStarted']++; };

export async function handleAdminProgress(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (req.method !== 'GET') return respond({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const {profile, admin, params} = await authenticateAdmin(req, ['companyId']);
    const org = profile.organization_id;
    let company: {id:string,name:string} | undefined;
    if (params.has('companyId')) {
      const companyId = params.get('companyId')!.toLowerCase();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(companyId)) throw new APIError('INVALID_REQUEST',400);
      company = (await readOfficialCompanies(admin, org, [companyId])).get(companyId);
      if (!company) throw new APIError('FORBIDDEN',403);
    }
    const participants = await readAll(() => {
      const query = admin.from('participants').select(company ? 'id' : 'id,company_id').eq('organization_id', org);
      return company ? query.eq('company_id', company.id) : query;
    }, 'id');
    const ids = participants.map(p => p.id);
    const pre = await phaseStates(admin, ids, 'pre');
    const postEnabled = Deno.env.get('SECONDCAREER_POST_DRAFT_ENABLED') === 'true';
    const post = postEnabled ? await phaseStates(admin, ids, 'post') : null;
    const masters = company ? new Map() : await readOfficialCompanies(admin, org, participants.map(p => p.company_id));
    const totals = {pre:zero(), post:zero()};
    const groups = new Map<string | null, {id: string | null, name: string | null, total: number, pre: Counts, post: Counts}>();
    for (const p of participants) {
      add(totals.pre, pre.get(p.id));
      if (post) add(totals.post, post.get(p.id));
      if (company) continue;
      const {companyId:id, officialCompanyName:name} = officialCompanyOf(masters, p.company_id);
      let group = groups.get(id);
      if (!group) groups.set(id, group = {id, name, total:0, pre:zero(), post:zero()});
      group.total++;
      add(group.pre, pre.get(p.id));
      if (post) add(group.post, post.get(p.id));
    }
    const postBlock = (counts: Counts) => post ? {available:true, ...counts} : {available:false};
    return respond({
      generatedAt:new Date().toISOString(), total:participants.length, pre:totals.pre, post:postBlock(totals.post),
      ...(company ? {scope:'company', companyId:company.id, companyName:company.name} : {
        scope:'organization',
        officialCompanies:[...groups.values()].sort((a,b) => Number(a.id === null) - Number(b.id === null) || byCompany(a,b) ||
          (a.id ?? '').localeCompare(b.id ?? '')).map(group => ({...group, post:postBlock(group.post)})),
      }),
    });
  } catch (error) { return failure(error); }
}
Deno.serve(handleAdminProgress);
