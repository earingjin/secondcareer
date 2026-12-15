// STEP 3-B-2 (A-05) counselor account status and access revocation, protocol level.
// The harness models the A-05 RPCs and auth.sessions; it does not replace Postgres/Auth checks.
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const PW='Fixture-password-123!';

function setup(){const h=harness();h.state.lifecycleEnabled=true;return h}
const list=(h,status,token=ids.admin)=>h.call(h.counselors.handleAdminCounselors,token,null,'GET','https://fixture.invalid/'+(status?'?status='+status:''));
const history=(h,id,token=ids.admin)=>h.call(h.counselors.handleAdminCounselors,token,null,'GET','https://fixture.invalid/?counselorId='+id);
const profile=(h,id=ids.counselor)=>h.state.tables.user_profiles.find(p=>p.user_id===id);
async function change(h,status,{id=ids.counselor,token=ids.admin,expected=profile(h,id)?.counselor_status_updated_at,requestId=randomUUID()}={}){
  return h.call(h.counselors.handleAdminCounselors,token,{counselorId:id,status,expectedUpdatedAt:expected,requestId},'PATCH');
}
const login=(h,loginId='consult01',password=PW)=>h.call(h.login,null,{loginId,password});
const account=(h,token)=>h.call(h.account.handleAccount,token);
const assessment=(h,token)=>h.call(h.assessment,token);

test('existing counselors default to active and the list reports status and lifecycle availability',async()=>{
  const h=setup();
  const r=await list(h);expect(r.status).toBe(200);
  expect(r.data.lifecycleAvailable).toBe(true);
  expect(r.data.counselors).toEqual([{id:ids.counselor,name:'상담사',loginId:'consult01',phone:null,email:null,status:'active',updatedAt:'2026-01-01T00:00:00.000Z',passwordState:'reissue-required'}]);
  expect((await login(h)).status).toBe(200);
  expect((await account(h,ids.counselor)).status).toBe(200);
  expect((await assessment(h,ids.counselor)).status).toBe(200);
  h.state.lifecycleEnabled=false;
  expect((await list(h)).data.lifecycleAvailable).toBe(false);
  const off=await change(h,'suspended');expect(off.status).toBe(503);expect(off.data.error).toBe('COUNSELOR_LIFECYCLE_DISABLED');
  expect(profile(h).counselor_status).toBe('active');expect(h.state.statusCalls).toBeUndefined();
});

test('suspension blocks login and every existing session; reactivation does not revive old sessions',async()=>{
  const h=setup();
  const before=(await login(h)).data.access_token;
  expect((await account(h,before)).status).toBe(200);
  const s=await change(h,'suspended');expect(s.status).toBe(200);expect(s.data.status).toBe('suspended');
  // Service login: same response as wrong credentials, and the attempt is still counted.
  const denied=await login(h);expect(denied.status).toBe(401);expect(denied.data).toEqual({error:'INVALID_CREDENTIALS'});
  expect(h.state.tables.login_attempt_limits.length).toBe(1);
  for(const token of [before,ids.counselor]){
    for(const r of [await account(h,token),await assessment(h,token)]){expect(r.status).toBe(403);expect(r.data.error).toBe('COUNSELOR_ACCESS_REVOKED')}
  }
  // A token obtained directly from Supabase Auth (new session, created after suspension) is still refused.
  const direct=h.issueSession(ids.counselor);
  expect((await account(h,direct)).data.error).toBe('COUNSELOR_ACCESS_REVOKED');
  const a=await change(h,'active');expect(a.status).toBe(200);
  // Sessions issued before reactivation, including the direct one made while suspended, stay invalid.
  for(const token of [before,direct,ids.counselor])expect((await account(h,token)).data.error).toBe('COUNSELOR_ACCESS_REVOKED');
  const after=(await login(h)).data.access_token;
  expect((await account(h,after)).status).toBe(200);expect((await assessment(h,after)).status).toBe(200);
  // Other roles are unaffected by counselor checks.
  expect((await account(h,ids.admin)).status).toBe(200);expect((await account(h,ids.participant)).status).toBe(200);
  expect((await login(h,'admin01')).status).toBe(200);
});

test('deletion is permanent and logical: no reactivation, hidden from the default list, records and history kept',async()=>{
  const h=setup();
  const assigned=h.state.tables.participants.filter(p=>p.counselor_user_id===ids.counselor).map(p=>p.id);
  const lookup=structuredClone(h.state.tables.server_login_lookup.find(l=>l.user_id===ids.counselor));
  expect((await change(h,'deleted')).status).toBe(200);
  expect((await list(h)).data.counselors.map(c=>c.id)).not.toContain(ids.counselor);
  const deleted=await list(h,'deleted');expect(deleted.data.counselors).toEqual([expect.objectContaining({id:ids.counselor,loginId:'consult01',status:'deleted'})]);
  for(const status of ['active','suspended']){const r=await change(h,status);expect(r.status).toBe(400);expect(r.data.error).toBe('COUNSELOR_STATUS_DENIED')}
  expect(profile(h).counselor_status).toBe('deleted');
  // Auth user, profile, login ID mapping and assignments are preserved.
  expect(h.state.users[ids.counselor]).toBeTruthy();expect(h.state.tables.server_login_lookup.find(l=>l.user_id===ids.counselor)).toEqual(lookup);
  expect(h.state.tables.participants.filter(p=>p.counselor_user_id===ids.counselor).map(p=>p.id)).toEqual(assigned);
  expect((await login(h)).status).toBe(401);expect((await account(h,ids.counselor)).data.error).toBe('COUNSELOR_ACCESS_REVOKED');
  const events=await history(h,ids.counselor);expect(events.status).toBe(200);
  expect(events.data.history.map(e=>[e.before_status,e.after_status])).toEqual([['active','deleted']]);
  expect(Object.keys(events.data.history[0]).sort()).toEqual(['after_status','before_status','changed_at','request_id']);
});

test('only an administrator of the same organization can change or read counselor status',async()=>{
  const h=setup();
  h.state.tables.user_profiles.push({user_id:'10000000-0000-4000-8000-000000000009',organization_id:'other-org',role:'admin',display_name:'타 조직 관리자'});
  h.state.users['10000000-0000-4000-8000-000000000009']={id:'10000000-0000-4000-8000-000000000009',email:'x@example.invalid',app_metadata:{}};
  for(const token of [ids.counselor,ids.participant,'10000000-0000-4000-8000-000000000009']){
    const r=await change(h,'suspended',{token});expect(r.status).toBe(403);
    expect((await history(h,ids.counselor,token)).status).toBe(403);
  }
  expect((await change(h,'suspended',{token:null})).status).toBe(401);
  // Another organization's counselor is not a valid target for this organization's administrator.
  const foreign=await change(h,'suspended',{id:ids.other});expect(foreign.status).toBe(403);
  // A non-counselor profile is not a valid target either.
  expect((await change(h,'suspended',{id:ids.participant,expected:'2026-01-01T00:00:00.000Z'})).status).toBe(403);
  expect((await history(h,ids.other)).status).toBe(403);
  expect(profile(h).counselor_status).toBe('active');expect(profile(h,ids.other).counselor_status).toBe('active');
  expect(h.state.tables.counselor_access_events).toEqual([]);
  for(const body of [{counselorId:ids.counselor,status:'suspended'},{counselorId:ids.counselor,status:'paused',expectedUpdatedAt:'2026-01-01T00:00:00.000Z',requestId:randomUUID()},
    {counselorId:ids.counselor,status:'suspended',expectedUpdatedAt:'yesterday',requestId:randomUUID()},{counselorId:ids.counselor,status:'suspended',expectedUpdatedAt:'2026-01-01T00:00:00.000Z',requestId:randomUUID(),organizationId:ids.org}])
    expect((await h.call(h.counselors.handleAdminCounselors,ids.admin,body,'PATCH')).status).toBe(400);
  expect((await list(h,'unknown')).status).toBe(400);
});

test('stale changes conflict, retries of the same request are idempotent and every change is audited once',async()=>{
  const h=setup();const expected=profile(h).counselor_status_updated_at,requestId=randomUUID();
  h.state.loseStatusResponse=true;
  const lost=await change(h,'suspended',{expected,requestId});expect(lost.status).toBe(503);expect(lost.data.error).toBe('COUNSELOR_STATUS_UNCONFIRMED');
  const retry=await change(h,'suspended',{expected,requestId});expect(retry.status).toBe(200);
  expect(retry.data).toEqual({requestId,counselorId:ids.counselor,status:'suspended',updatedAt:profile(h).counselor_status_updated_at});
  expect(h.state.tables.counselor_access_events).toHaveLength(1);
  // Same request ID with a different body is refused, as is a change based on the old timestamp.
  expect((await change(h,'deleted',{expected,requestId})).status).toBe(409);
  const stale=await change(h,'active',{expected});expect(stale.status).toBe(409);expect(stale.data.error).toBe('COUNSELOR_STATUS_CONFLICT');
  // Changing to the current status is not a transition.
  expect((await change(h,'suspended')).data.error).toBe('COUNSELOR_STATUS_DENIED');
  expect((await change(h,'active')).status).toBe(200);
  const events=h.state.tables.counselor_access_events;
  expect(events.map(e=>[e.actor_id,e.organization_id,e.before_status,e.after_status])).toEqual([[ids.admin,ids.org,'active','suspended'],[ids.admin,ids.org,'suspended','active']]);
  expect((await history(h,ids.counselor)).data.history.map(e=>e.after_status)).toEqual(['active','suspended']);
});

test('counselor session checks fail closed and do not affect other roles',async()=>{
  const h=setup();
  h.state.failSessionCheck=true;
  expect((await account(h,ids.counselor)).status).toBeGreaterThanOrEqual(500);
  expect((await assessment(h,ids.counselor)).status).toBeGreaterThanOrEqual(500);
  expect((await login(h)).status).toBe(503);
  expect((await account(h,ids.admin)).status).toBe(200);
  h.state.failSessionCheck=false;
  // A malformed session claim is never accepted.
  expect((await account(h,'fixture.not-json.signature')).status).toBe(401);
});

test('directory keeps assignments to suspended and deleted counselors and reports their account status',async()=>{
  const h=setup();
  expect((await change(h,'suspended')).status).toBe(200);
  const r=await h.call(h.directory.handleAdminDirectory,ids.admin,null,'GET','https://fixture.invalid/?includeAssignments=true');
  expect(r.status).toBe(200);
  expect(r.data.counselors.find(c=>c.id===ids.counselor).accountStatus).toBe('suspended');
  expect(r.data.participants.find(p=>p.id==='existing-participant')).toEqual(expect.objectContaining({assignment:'assigned',counselorId:ids.counselor}));
  // The compact directory keeps its previous shape.
  const compact=await h.call(h.directory.handleAdminDirectory,ids.admin,null,'GET');
  expect(compact.data.counselors.every(c=>!('accountStatus' in c))).toBe(true);
});
