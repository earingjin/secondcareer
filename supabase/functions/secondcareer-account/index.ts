import {authenticate, APIError, failure, headers, readBody, respond, secretDigest} from '../_shared/registration-http.ts';
import {participantAccessError} from '../_shared/participant-access.ts';
import {isManagerEnabled, managerContext} from '../_shared/company-manager-access.ts';

export async function handleAccount(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers});
  if (!['GET','POST'].includes(req.method)) return respond({error:'METHOD_NOT_ALLOWED'}, 405);
  try {
    const {user, profile, admin} = await authenticate(req,['admin','counselor','participant','company_manager']);
    if(profile.role==='company_manager'){
      if(req.method!=='GET'||new URL(req.url).search)throw new APIError('FORBIDDEN',403);
      return respond({...await managerContext({user,profile,admin}), companyManagerEnabled:true});
    }
    const accessError=participantAccessError(user);
    if(accessError==='ACCOUNT_STATE_INVALID')throw new APIError(accessError,403);
    if(profile.role==='participant'){
      const {data:participant,error}=await admin.from('participants').select('id').eq('auth_user_id',user.id).eq('organization_id',profile.organization_id).maybeSingle();
      if(error)throw new APIError('PARTICIPANT_QUERY_FAILED',503);
      if(!participant)throw new APIError('PARTICIPANT_NOT_LINKED',403);
    }
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (body.action === 'update-assessment-url') {
        if (profile.role !== 'admin') throw new APIError('FORBIDDEN', 403);
        if (Object.keys(body).some(k => !['action','assessmentUrl'].includes(k)) ||
            !(body.assessmentUrl === null || typeof body.assessmentUrl === 'string')) throw new APIError('INVALID_ASSESSMENT_URL');
        const value = typeof body.assessmentUrl === 'string' ? body.assessmentUrl.trim() : '';
        if (value) {
          let url: URL;
          try { url = new URL(value); } catch { throw new APIError('INVALID_ASSESSMENT_URL'); }
          const allowed = /^https:\/\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?(:[0-9]{1,5})?(\/([a-z0-9._~!$&'()*+,;=:@/-]|%[a-f0-9]{2})*)?$/i;
          if (value.length > 2048 || !allowed.test(value) ||
              url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) throw new APIError('INVALID_ASSESSMENT_URL');
        }
        const {data, error} = await admin.from('organizations').update({assessment_url:value || null}).eq('id', profile.organization_id).select('assessment_url').maybeSingle();
        if (error || !data) throw new APIError('ORGANIZATION_UPDATE_FAILED', 503);
        return respond({assessmentUrl:data.assessment_url});
      }
      if (Object.keys(body).some(k => !['action','password'].includes(k)) || body.action !== 'change-password' ||
          typeof body.password !== 'string' || body.password.length < 12 || body.password.length > 128) throw new APIError('INVALID_PASSWORD');
      if (!['participant','counselor'].includes(profile.role) || accessError!=='PASSWORD_CHANGE_REQUIRED') throw new APIError('FORBIDDEN', 403);
      if (user.app_metadata?.temporary_password_digest === await secretDigest(body.password)) throw new APIError('INVALID_PASSWORD');
      // One Auth update changes password and trusted flag. Never store the
      // password in an application table or user-editable metadata.
      // The change time is taken BEFORE the Auth update: a reissue that started earlier than this may still land afterwards, and the
      // ciphertext of such an issue must not be stored once this change is recorded.
      const changeStartedAt = new Date();
      // The issue id this change replaces is read BEFORE the update (a snapshot: a reissue landing afterwards must not change what this request means).
      const replacedMeta = user.app_metadata || {};
      const replacedIssue = typeof replacedMeta.password_reissue_request_id === 'string' ? replacedMeta.password_reissue_request_id
        : typeof replacedMeta.registration_request_id === 'string' ? replacedMeta.registration_request_id : '00000000-0000-0000-0000-000000000000';
      const {error} = await admin.auth.admin.updateUserById(user.id, {password:body.password, app_metadata:{...user.app_metadata, temporary_password_digest:null, must_change_password:false}});
      if (error) throw new APIError('PASSWORD_UPDATE_FAILED', 503);
      // D6-06: the temporary password stops being retrievable the moment the counselor sets an own one. The administrator's lookup already
      // refuses on the Auth state alone (must_change_password is now false), so a failure here changes nothing about access; the next lookup
      // finishes the cleanup. Nothing about the new password is sent anywhere.
      // The request is limited to the issue this change replaced (same value Auth kept as the issue id before this update). A late or repeated
      // request therefore never deletes or closes the ciphertext of a LATER reissue. An account without any issue id (created before issue ids)
      // uses the nil UUID: no ciphertext can belong to it, so only the "changed" mark of a row-less account is written.
      if (profile.role === 'counselor') {
        try { await admin.rpc('secondcareer_discard_counselor_temp_password_v1', {p_org:profile.organization_id, p_counselor:user.id, p_reason:'changed', p_issue:replacedIssue, p_at:changeStartedAt.toISOString()}); } catch { /* follow-up cleanup at the next lookup */ }
      }
      return respond({changed:true});
    }
    const mustChangePassword = accessError==='PASSWORD_CHANGE_REQUIRED';
    if (profile.role === 'participant') return respond({profile, mustChangePassword});
    const {data:org, error:orgError} = await admin.from('organizations').select('name,assessment_url').eq('id', profile.organization_id).maybeSingle();
    if (orgError || !org) throw new APIError('ORGANIZATION_QUERY_FAILED', 503);
    let query = admin.from('user_profiles').select('user_id,display_name').eq('organization_id', profile.organization_id).eq('role','counselor');
    if (profile.role === 'counselor') query = query.eq('user_id', user.id);
    const {data:counselors, error} = await query;
    if (error) throw new APIError('COUNSELOR_QUERY_FAILED', 503);
    return respond({profile, mustChangePassword, ...(profile.role==='admin' && {companyManagerEnabled:isManagerEnabled()}), registrationAvailable:false, organizationName:org.name, assessmentUrl:org.assessment_url || null, counselors:(counselors || []).map(c => ({id:c.user_id, name:c.display_name || c.user_id}))});
  } catch (error) { return failure(error); }
}
Deno.serve(handleAccount);
