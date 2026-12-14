const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const COUNSELOR_REVOKED='COUNSELOR_ACCESS_REVOKED';

// Call only after Auth has verified this exact token (or issued it for this user).
// The decoded claim selects a stored Auth session. It grants no permission itself.
export async function counselorSession(admin: any, userId: string, token: string) {
  let id: string;
  try {
    const segments=token.split('.');
    if(segments.length!==3) return null;
    const base64=segments[1].replace(/-/g,'+').replace(/_/g,'/');
    const claims=JSON.parse(atob(base64.padEnd(Math.ceil(base64.length/4)*4,'=')));
    if(claims.sub!==userId||typeof claims.session_id!=='string'||!uuid.test(claims.session_id))return null;
    id=claims.session_id;
  } catch { return null; }
  const {data,error}=await admin.rpc('secondcareer_counselor_session_v1',{p_user:userId,p_session:id});
  if(error||typeof data!=='boolean')throw Error('Counselor session check unavailable');
  return data?id:null;
}
