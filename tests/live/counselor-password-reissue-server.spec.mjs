// Temporary password reissue for an active counselor (protocol level; the harness models Auth and the A-05 session boundary).
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const PW='Fixture-password-123!';
const setup=()=>{const h=harness();h.state.lifecycleEnabled=true;return h};
const profile=(h,id=ids.counselor)=>h.state.tables.user_profiles.find(p=>p.user_id===id);
const reissue=(h,{token=ids.admin,id=ids.counselor,requestId=randomUUID(),extra={}}={})=>h.call(h.counselors.handleAdminCounselors,token,{counselorId:id,requestId,...extra},'PUT');
const login=(h,loginId='consult01',password=PW)=>h.call(h.login,null,{loginId,password});
const account=(h,token)=>h.call(h.account.handleAccount,token);

test('an administrator reissues: new one-time password, same account, old password and sessions stop working',async()=>{
  const h=setup();
  const before=(await login(h)).data.access_token;expect((await account(h,before)).status).toBe(200);
  const requestId=randomUUID();
  const r=await reissue(h,{requestId});
  expect(r.status).toBe(200);expect(Object.keys(r.data).sort()).toEqual(['counselorId','requestId','temporaryPassword']);
  expect(r.data.counselorId).toBe(ids.counselor);expect(r.data.requestId).toBe(requestId);
  const pw=r.data.temporaryPassword;expect(pw).toMatch(/^Aa1![A-Za-z0-9_-]{32}$/);
  // old password and old sessions are dead
  expect((await login(h)).status).toBe(401);
  for(const token of [before,ids.counselor])expect((await account(h,token)).data.error).toBe('COUNSELOR_ACCESS_REVOKED');
  // same login id and user id; the temporary password works and forces the usual first-login change
  expect(h.signIn('consult01',pw)?.id).toBe(ids.counselor);
  const after=(await login(h,'consult01',pw));expect(after.status).toBe(200);
  expect((await account(h,after.data.access_token)).status).toBe(200);
  const stored=(await h.db.auth.admin.getUserById(ids.counselor)).data.user.app_metadata;
  expect(stored.must_change_password).toBe(true);
  expect(stored.password_reissue_request_id).toBe(requestId);
  expect(stored.temporary_password_digest).toMatch(/^[0-9a-f]{64}$/);
  // the plain password is nowhere in the stored metadata or the update log
  expect(JSON.stringify(stored)).not.toContain(pw);
  expect(JSON.stringify(profile(h))).not.toContain(pw);
  // first login change uses the existing procedure and clears the flag
  const ch=await h.call(h.account.handleAccount,after.data.access_token,{action:'change-password',password:'Changed-password-123!'});
  expect(ch.status).toBe(200);
  expect(h.signIn('consult01',pw)).toBeNull();expect(h.signIn('consult01','Changed-password-123!')?.id).toBe(ids.counselor);
  // list still shows the same row
  const list=await h.call(h.counselors.handleAdminCounselors,ids.admin,null,'GET','https://fixture.invalid/');
  expect(list.data.counselors.map(c=>[c.id,c.loginId,c.status])).toEqual([[ids.counselor,'consult01','active']]);
});

test('the same request id is never reissued twice',async()=>{
  const h=setup();const requestId=randomUUID();
  const first=await reissue(h,{requestId});expect(first.status).toBe(200);
  const again=await reissue(h,{requestId});expect(again.status).toBe(409);expect(again.data).toEqual({error:'PASSWORD_REISSUE_ALREADY_PROCESSED'});
  expect(JSON.stringify(again.data)).not.toContain(first.data.temporaryPassword);
  expect(h.signIn('consult01',first.data.temporaryPassword)?.id).toBe(ids.counselor);
  expect(h.state.updated.filter(u=>u.id===ids.counselor)).toHaveLength(1);
  // a new request id issues a fresh password and invalidates the previous temporary one
  const next=await reissue(h);expect(next.status).toBe(200);expect(next.data.temporaryPassword).not.toBe(first.data.temporaryPassword);
  expect(h.signIn('consult01',first.data.temporaryPassword)).toBeNull();
  expect(h.signIn('consult01',next.data.temporaryPassword)?.id).toBe(ids.counselor);
});

test('only an administrator of the same organization can reissue; inactive, deleted and unknown accounts are refused',async()=>{
  const h=setup();
  for(const token of [ids.counselor,ids.participant]){const r=await reissue(h,{token});expect([401,403]).toContain(r.status)}
  expect((await reissue(h,{token:null})).status).toBe(401);
  // an administrator of another organization cannot reach this counselor
  const outsider=h.state.tables.user_profiles.find(p=>p.role==='admin'&&p.user_id!==ids.admin);
  if(outsider){expect((await reissue(h,{token:outsider.user_id})).status).toBe(403)}
  expect((await reissue(h,{id:randomUUID()})).status).toBe(403);
  expect((await reissue(h,{id:ids.admin})).status).toBe(403);// not a counselor
  expect(h.state.updated).toHaveLength(0);
  for(const status of ['suspended','deleted']){
    const k=setup();
    const row=profile(k);const cur=row.counselor_status_updated_at;
    expect((await k.call(k.counselors.handleAdminCounselors,ids.admin,{counselorId:ids.counselor,status,expectedUpdatedAt:cur,requestId:randomUUID()},'PATCH')).status).toBe(200);
    const r=await reissue(k);expect(r.status).toBe(409);expect(r.data.error).toBe('COUNSELOR_NOT_ACTIVE');expect(k.state.updated).toHaveLength(0);
  }
});

test('validation, feature gate and method rules',async()=>{
  const h=setup();
  for(const body of [{},{counselorId:ids.counselor},{requestId:randomUUID()},{counselorId:'x',requestId:randomUUID()},{counselorId:ids.counselor,requestId:'x'},{counselorId:ids.counselor,requestId:randomUUID(),password:'x'}]){
    expect((await h.call(h.counselors.handleAdminCounselors,ids.admin,body,'PUT')).status).toBe(400);
  }
  expect(h.state.updated).toHaveLength(0);
  h.state.lifecycleEnabled=false;
  const off=await reissue(h);expect(off.status).toBe(503);expect(off.data.error).toBe('COUNSELOR_LIFECYCLE_DISABLED');expect(h.state.updated).toHaveLength(0);
});

test('unknown outcomes are reported as unconfirmed, never as success, and never reveal the password',async()=>{
  // Auth update fails: nothing changed, old password still works
  let h=setup();h.state.failUpdate=true;
  let r=await reissue(h);expect(r.status).toBe(503);expect(r.data.error).toBe('COUNSELOR_PASSWORD_UNCONFIRMED');expect(JSON.stringify(r.data)).not.toMatch(/Aa1!/);
  expect(h.signIn('consult01',PW)?.id).toBe(ids.counselor);
  // the account is read first: a failing read is refused before anything changes
  h=setup();h.state.failGetUser=true;
  r=await reissue(h);expect(r.status).toBe(503);expect(h.state.updated).toHaveLength(0);
  // session revocation fails (service role cannot write the boundary): unconfirmed, no password in the response
  h=setup();h.state.failProfileUpdate=true;
  r=await reissue(h);expect([503]).toContain(r.status);expect(r.data.error).toBe('COUNSELOR_PASSWORD_UNCONFIRMED');expect(JSON.stringify(r.data)).not.toMatch(/Aa1!/);
});
