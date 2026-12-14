import {APIError, failure, headers, respond as out} from '../_shared/registration-http.ts';
import {authenticateAdmin} from '../_shared/admin-access.ts';
import {buildComparison} from '../secondcareer-assessment/shared/post-compare.ts';

// STEP 4 / REQ-C-010: an administrator reads one participant's submitted pre/post comparison.
// - Administrator only. Role and organization come from the server profile; counselors get FORBIDDEN here
//   and the counselor function no longer serves comparisons.
// - `id` is a lookup key re-checked against the administrator's organization on every request (and the
//   optional company). Outside it, or not submitted on both sides, gives one NOT_AVAILABLE answer.
// - Gated by a post feature flag (login path SECONDCAREER_POST_DRAFT_ENABLED or no-login link
//   SECONDCAREER_POST_LINK_ENABLED): both write the same post rows. Display/print format for
//   administrators is still undecided (REQ-C-010); this returns the same data the earlier comparison did.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleAdminPostCompare(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (req.method !== 'GET') return out({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const {profile, admin, params} = await authenticateAdmin(req, ['id', 'companyId']);
    if (Deno.env.get('SECONDCAREER_POST_DRAFT_ENABLED') !== 'true' && Deno.env.get('SECONDCAREER_POST_LINK_ENABLED') !== 'true') return out({error:'POST_NOT_CONFIGURED'}, 503);
    const id = params.get('id') || '';
    if (!UUID.test(id)) throw new APIError('INVALID_REQUEST', 400);
    const companyId = params.get('companyId');
    if (params.has('companyId') && !UUID.test(companyId || '')) throw new APIError('INVALID_REQUEST', 400);
    let q = admin.from('participants').select('id').eq('organization_id', profile.organization_id).eq('id', id);
    if (companyId) q = q.eq('company_id', companyId.toLowerCase());
    const {data:part, error:partError} = await q.maybeSingle();
    if (partError) throw new APIError('QUERY_FAILED', 503);
    if (!part) return out({error:'NOT_AVAILABLE'}, 403);
    const {data:rows, error} = await admin.from('assessments').select('id,participant_id,phase,status,answers,updated_at,submitted_at').eq('participant_id', part.id).in('phase', ['pre', 'post']);
    if (error || !Array.isArray(rows)) throw new APIError('QUERY_FAILED', 503);
    const pre = rows.filter((r: any) => r.phase === 'pre'), post = rows.filter((r: any) => r.phase === 'post');
    if (pre.length > 1 || post.length > 1) throw new APIError('ASSESSMENT_STATE_INVALID', 500);
    const result = buildComparison(part.id, pre[0], post[0]);
    if ('error' in result) return out({error:result.error}, result.status);
    return out(result.body);
  } catch (error) { return failure(error); }
}
Deno.serve(handleAdminPostCompare);
