// D6-06: administrators look up a counselor's temporary password until the counselor sets an own one.
// Protocol-level checks against the local mock (Auth and the C-03 SQL are models, not PostgreSQL/Auth integration tests).
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID,webcrypto} from 'node:crypto';
import fs from 'node:fs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const setup=()=>{const h=harness();h.state.counselorEnabled=true;h.state.lifecycleEnabled=true;return h};
const handler=h=>h.counselors.handleAdminCounselors;
const issue=(h,loginId='new_counselor',token=ids.admin)=>h.call(handler(h),token,{name:'합성 상담사',loginId,requestId:randomUUID()});
const reissue=(h,id=ids.counselor,requestId=randomUUID())=>h.call(handler(h),ids.admin,{counselorId:id,requestId},'PUT');
const reveal=(h,id,token=ids.admin,extra={})=>h.call(handler(h),token,{action:'temp-password',counselorId:id,...extra},'PATCH');
const list=h=>h.call(handler(h),ids.admin);
const stateOf=async(h,id)=>(await list(h)).data.counselors.find(c=>c.id===id)?.passwordState;
const change=(h,id,password='Changed-password-123!')=>h.call(h.account.handleAccount,id,{action:'change-password',password});
// After a reissue the old sessions are revoked, so the counselor signs in with the temporary password and changes it with that session.
const changeAfterLogin=async(h,loginId,password)=>{const t=(await h.call(h.login,null,{loginId,password})).data.access_token;return h.call(h.account.handleAccount,t,{action:'change-password',password:'Changed-password-123!'})};
const rows=h=>h.state.tables.counselor_temp_passwords;
const events=h=>h.state.tables.counselor_temp_password_events;
const setStatus=async(h,id,status)=>{
  const cur=h.state.tables.user_profiles.find(p=>p.user_id===id).counselor_status_updated_at??'2026-01-01T00:00:00.000Z';
  return h.call(handler(h),ids.admin,{counselorId:id,status,expectedUpdatedAt:cur,requestId:randomUUID()},'PATCH');
};
const newCounselor=async(h,loginId='new_counselor')=>{const r=await issue(h,loginId);expect(r.status).toBe(201);return r.data.counselorId};
const secondAdmin=h=>{const id=randomUUID();h.state.tables.user_profiles.push({user_id:id,organization_id:'org-2',role:'admin',display_name:'다른 조직 관리자'});h.state.users[id]={id,email:'x-'+id+'@example.invalid',app_metadata:{}};return id};

test('issue → lookup → change → lookup blocked; the issue result and the list never carry the password',async()=>{
  const h=setup();
  const r=await issue(h);expect(r.status).toBe(201);
  expect(Object.keys(r.data).sort()).toEqual(['contactSaved','counselorId','loginId','name','passwordState']);expect(r.data.passwordState).toBe('available');
  const id=r.data.counselorId;
  expect(JSON.stringify(r.data)).not.toMatch(/Aa1!/);
  const l=await list(h);expect(l.data.temporaryPasswordAvailable).toBe(true);expect(JSON.stringify(l.data)).not.toMatch(/Aa1!|cipher|nonce/);
  expect(l.data.counselors.find(c=>c.id===id).passwordState).toBe('available');
  // only the explicit request shows it, uncached, and it is the password that really logs in
  const v=await reveal(h,id);
  expect(v.status).toBe(200);expect(Object.keys(v.data).sort()).toEqual(['counselorId','temporaryPassword']);expect(v.headers.get('cache-control')).toBe('no-store');
  expect(h.signIn('new_counselor',v.data.temporaryPassword)?.id).toBe(id);
  // a repeat lookup shows the same password until it is changed
  expect((await reveal(h,id)).data.temporaryPassword).toBe(v.data.temporaryPassword);
  // storage holds ciphertext only: plaintext, its digest and the key appear nowhere in the tables
  const dump=JSON.stringify(h.state.tables);
  expect(dump).not.toContain(v.data.temporaryPassword);expect(dump).not.toContain(h.state.vaultKeys.V1);
  expect(rows(h).find(x=>x.counselor_id===id)).toMatchObject({state:'active',issue_id:expect.any(String),key_version:'v1'});
  // the counselor's own password ends the lookup and the ciphertext
  expect((await change(h,id)).status).toBe(200);
  const gone=await reveal(h,id);expect(gone.status).toBe(409);expect(gone.data).toEqual({error:'TEMP_PASSWORD_CHANGED'});
  expect(rows(h).find(x=>x.counselor_id===id)).toMatchObject({state:'changed',cipher:null,nonce:null,key_version:null});
  expect(await stateOf(h,id)).toBe('changed');
  expect(JSON.stringify(h.state.tables)).not.toContain(v.data.temporaryPassword);
});

test('every lookup is recorded without the password; denials are recorded too',async()=>{
  const h=setup(),id=await newCounselor(h);
  expect((await reveal(h,id)).status).toBe(200);
  await change(h,id);await reveal(h,id);
  const log=events(h).filter(e=>e.counselor_id===id);
  expect(log.map(e=>e.result)).toEqual(['revealed','changed']);
  for(const e of log){
    expect(e).toMatchObject({organization_id:ids.org,actor_id:ids.admin,counselor_id:id});expect(Number.isFinite(Date.parse(e.viewed_at))).toBe(true);
    expect(JSON.stringify(e)).not.toMatch(/Aa1!|cipher|nonce|password/i);
  }
});

test('reissue replaces the previous password: only the new one is retrievable and the old ciphertext is gone',async()=>{
  const h=setup(),id=await newCounselor(h);
  const first=(await reveal(h,id)).data.temporaryPassword,firstRow={...rows(h).find(x=>x.counselor_id===id)};
  const r=await reissue(h,id);expect(r.status).toBe(200);expect(r.data.passwordState).toBe('available');expect(JSON.stringify(r.data)).not.toMatch(/Aa1!/);
  const second=(await reveal(h,id)).data.temporaryPassword;
  expect(second).not.toBe(first);expect(h.signIn('new_counselor',first)).toBeNull();expect(h.signIn('new_counselor',second)?.id).toBe(id);
  const now=rows(h).filter(x=>x.counselor_id===id);expect(now).toHaveLength(1);
  expect(now[0].cipher).not.toBe(firstRow.cipher);expect(now[0].nonce).not.toBe(firstRow.nonce);expect(now[0].issue_id).not.toBe(firstRow.issue_id);
  // reissue after the counselor changed the password starts a new lookup window
  expect((await changeAfterLogin(h,'new_counselor',second)).status).toBe(200);expect((await reveal(h,id)).status).toBe(409);
  expect((await reissue(h,id)).status).toBe(200);expect((await reveal(h,id)).status).toBe(200);
});

test('legacy accounts without ciphertext need a reissue; a counselor who changes first is "changed", not "reissue required"',async()=>{
  const h=setup();
  expect(await stateOf(h,ids.counselor)).toBe('reissue-required');
  const v=await reveal(h,ids.counselor);expect(v.status).toBe(409);expect(v.data).toEqual({error:'TEMP_PASSWORD_REISSUE_REQUIRED'});
  expect(events(h).map(e=>e.result)).toEqual(['not_issued']);
  expect((await reissue(h)).status).toBe(200);expect(await stateOf(h,ids.counselor)).toBe('available');expect((await reveal(h,ids.counselor)).status).toBe(200);
  // an old account whose own password change happened without any stored ciphertext
  const k=setup();h.state;await k.db.auth.admin.updateUserById(ids.counselor,{password:'x',app_metadata:{must_change_password:true,temporary_password_digest:'a'.repeat(64)}});
  expect((await change(k,ids.counselor)).status).toBe(200);expect(await stateOf(k,ids.counselor)).toBe('changed');
});

test('suspended and deleted accounts are closed; reactivation reopens an unchanged password; deletion discards the ciphertext',async()=>{
  const h=setup(),id=await newCounselor(h);
  expect((await setStatus(h,id,'suspended')).status).toBe(200);
  let v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data).toEqual({error:'COUNSELOR_NOT_ACTIVE'});expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  expect(await stateOf(h,id)).toBe('inactive');
  expect(events(h).map(e=>e.result)).toEqual(['inactive']);
  expect((await setStatus(h,id,'active')).status).toBe(200);expect((await reveal(h,id)).status).toBe(200);
  expect((await setStatus(h,id,'deleted')).status).toBe(200);
  expect(rows(h).some(x=>x.counselor_id===id)).toBe(false);
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('COUNSELOR_NOT_ACTIVE');
});

test('only an administrator of the same organization can look up; other organizations, roles and shapes are refused',async()=>{
  const h=setup(),id=await newCounselor(h);
  for(const token of [ids.counselor,ids.participant,ids.other])expect([401,403]).toContain((await reveal(h,id,token)).status);
  expect((await reveal(h,id,null)).status).toBe(401);
  const outsider=secondAdmin(h);
  const o=await reveal(h,id,outsider);expect(o.status).toBe(403);expect(JSON.stringify(o.data)).not.toMatch(/Aa1!/);
  expect((await reveal(h,ids.other)).status).toBe(403);           // a counselor of another organization
  expect((await reveal(h,ids.admin)).status).toBe(403);           // not a counselor
  expect((await reveal(h,randomUUID())).status).toBe(403);
  for(const body of [{action:'temp-password'},{action:'temp-password',counselorId:'x'},{action:'temp-password',counselorId:id,extra:1}])
    expect((await h.call(handler(h),ids.admin,body,'PATCH')).status).toBe(400);
  // never available through a plain GET or a query string
  const g=await h.call(handler(h),ids.admin,null,'GET','https://fixture.invalid/?action=temp-password&counselorId='+id);expect(g.status).toBe(400);
  expect(events(h)).toHaveLength(0);
});

test('key problems never return a password: wrong key, missing key, tampered or moved ciphertext',async()=>{
  const wrong=setup(),a=await newCounselor(wrong);
  wrong.state.vaultKeys.V1=Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64');
  let v=await reveal(wrong,a);expect(v.status).toBe(503);expect(v.data).toEqual({error:'TEMP_PASSWORD_UNAVAILABLE'});
  expect(events(wrong).map(e=>e.result)).toEqual(['failed']);
  for(const bad of [undefined,'','not base64!!','QUJD']){
    const h=setup();const id=await newCounselor(h);h.state.vaultKeys.V1=bad;
    v=await reveal(h,id);expect(v.status).toBe(503);expect(v.data.error).toBe('TEMP_PASSWORD_NOT_CONFIGURED');expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  }
  // tampered ciphertext
  const t=setup(),b=await newCounselor(t);const row=rows(t).find(x=>x.counselor_id===b);
  row.cipher=row.cipher.slice(0,-6)+(row.cipher.slice(-6)==='AAAAAA'?'BBBBBB':'AAAAAA');
  v=await reveal(t,b);expect(v.status).toBe(503);expect(v.data.error).toBe('TEMP_PASSWORD_UNAVAILABLE');
  // ciphertext moved to another counselor (same nonce/key, different binding) does not open
  const m=setup(),c1=await newCounselor(m,'counselor_one'),c2=await newCounselor(m,'counselor_two');
  const r1=rows(m).find(x=>x.counselor_id===c1),r2=rows(m).find(x=>x.counselor_id===c2);
  Object.assign(r2,{cipher:r1.cipher,nonce:r1.nonce,key_version:r1.key_version});
  v=await reveal(m,c2);expect(v.status).toBe(503);expect(v.data.error).toBe('TEMP_PASSWORD_UNAVAILABLE');
  expect((await reveal(m,c1)).status).toBe(200);
  // same ciphertext attached to a different issue id (replay of an old issue) does not open either
  const p=setup(),d=await newCounselor(p);const meta=(await p.db.auth.admin.getUserById(d)).data.user.app_metadata;
  rows(p).find(x=>x.counselor_id===d).issue_id=randomUUID();
  v=await reveal(p,d);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_REISSUE_REQUIRED');expect(meta.registration_request_id).toBeTruthy();
});

test('missing key or C-03 objects close issuing and reissuing before anything is created or changed',async()=>{
  for(const [name,arrange] of [['no key',h=>{h.state.vaultKeys.V1=undefined}],['no active version',h=>{h.state.vaultVersion=undefined}],['table missing',h=>{h.state.tempTableMissing=true}],['table unreadable',h=>{h.state.failTempTableRead=true}]]){
    const h=setup();arrange(h);
    const r=await issue(h);expect(r.status,name).toBe(503);expect(r.data,name).toEqual({error:'TEMP_PASSWORD_NOT_CONFIGURED'});
    expect(h.state.created,name).toHaveLength(0);expect(h.state.tables.counselor_registration_requests,name).toHaveLength(0);
    const p=await reissue(h);expect(p.status,name).toBe(503);expect(p.data.error,name).toBe('TEMP_PASSWORD_NOT_CONFIGURED');expect(h.state.updated,name).toHaveLength(0);
  }
  // the list still works and tells the screen the feature is off
  const h=setup();h.state.tempTableMissing=true;
  const l=await list(h);expect(l.status).toBe(200);expect(l.data.temporaryPasswordAvailable).toBe(false);expect(l.data.counselors.every(c=>c.passwordState===null)).toBe(true);
  const k=setup();k.state.vaultKeys.V1=undefined;expect((await list(k)).data.temporaryPasswordAvailable).toBe(false);
  // a missing lookup function fails closed
  const m=setup(),id=await newCounselor(m);m.state.missingTempRpc=true;
  const v=await reveal(m,id);expect(v.status).toBe(503);expect(v.data.error).toBe('TEMP_PASSWORD_NOT_CONFIGURED');
});

test('key versions: old ciphertext keeps opening after rotation and new issues use the new version',async()=>{
  const h=setup(),id=await newCounselor(h);
  h.state.vaultVersion='v2';
  const old=(await reveal(h,id));expect(old.status).toBe(200);
  expect((await reissue(h,id)).status).toBe(200);
  expect(rows(h).find(x=>x.counselor_id===id).key_version).toBe('v2');expect((await reveal(h,id)).status).toBe(200);
  // retiring a key that still protects stored data fails closed, never with a password
  const k=setup(),c=await newCounselor(k);k.state.vaultVersion='v2';k.state.vaultKeys.V1=undefined;
  const v=await reveal(k,c);expect(v.status).toBe(503);expect(v.data.error).toBe('TEMP_PASSWORD_UNAVAILABLE');
});

test('password change and cleanup: a failed cleanup still blocks the lookup and the next lookup finishes it',async()=>{
  const h=setup(),id=await newCounselor(h);
  h.state.failTempRpc='secondcareer_discard_counselor_temp_password_v1';
  expect((await change(h,id)).status).toBe(200);                       // the change itself succeeded
  expect(rows(h).find(x=>x.counselor_id===id).state).toBe('active');   // the ciphertext is still there ...
  const v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data).toEqual({error:'TEMP_PASSWORD_CHANGED'});expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);   // ... and still unreachable
  expect(rows(h).find(x=>x.counselor_id===id).state).toBe('active');   // cleanup failed again, still closed
  h.state.failTempRpc=null;
  expect((await reveal(h,id)).status).toBe(409);
  expect(rows(h).find(x=>x.counselor_id===id)).toMatchObject({state:'changed',cipher:null});   // the follow-up lookup cleaned up
  // a transport error in the cleanup is also harmless
  const k=setup(),c=await newCounselor(k);k.state.throwTempRpc='secondcareer_discard_counselor_temp_password_v1';
  expect((await change(k,c)).status).toBe(200);expect((await reveal(k,c)).status).toBe(409);
});

test('concurrency: a change or a reissue between lookup and record never lets the old password out',async()=>{
  // the counselor changes the password right after the lookup read the ciphertext
  let h=setup(),id=await newCounselor(h);
  h.state.beforeTempRecord=async()=>{expect((await change(h,id)).status).toBe(200)};
  let v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data).toEqual({error:'TEMP_PASSWORD_CHANGED'});expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  expect(events(h).map(e=>e.result)).toEqual(['changed']);
  // an administrator reissues in that window: the lookup of the older issue is refused
  h=setup();id=await newCounselor(h);
  h.state.beforeTempRecord=async()=>{expect((await reissue(h,id)).status).toBe(200)};
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data).toEqual({error:'TEMP_PASSWORD_REISSUE_REQUIRED'});expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  expect(events(h).map(e=>e.result)).toEqual(['stale']);
  const fresh=await reveal(h,id);expect(fresh.status).toBe(200);expect(h.signIn('new_counselor',fresh.data.temporaryPassword)?.id).toBe(id);
  // the account is suspended in that window
  h=setup();id=await newCounselor(h);
  h.state.beforeTempRecord=async()=>{expect((await setStatus(h,id,'suspended')).status).toBe(200)};
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('COUNSELOR_NOT_ACTIVE');
  // two administrators looking up at once both succeed and both are recorded
  h=setup();id=await newCounselor(h);
  const [x,y]=await Promise.all([reveal(h,id),reveal(h,id)]);expect([x.status,y.status]).toEqual([200,200]);expect(events(h).filter(e=>e.result==='revealed')).toHaveLength(2);
});

test('partial failures: nothing is returned without a recorded lookup, and a failed store leaves a "reissue required" state',async()=>{
  // history record fails: no password
  let h=setup(),id=await newCounselor(h);
  h.state.failTempRecord=true;
  let v=await reveal(h,id);expect(v.status).toBe(503);expect(v.data).toEqual({error:'TEMP_PASSWORD_UNCONFIRMED'});expect(events(h)).toHaveLength(0);
  h.state.failTempRecord=false;expect((await reveal(h,id)).status).toBe(200);
  // read fails / transport error: no password, nothing recorded
  for(const k of ['failTempRpc','throwTempRpc']){
    h=setup();id=await newCounselor(h);h.state[k]='secondcareer_read_counselor_temp_password_v1';
    v=await reveal(h,id);expect(v.status).toBe(503);expect(v.data.error).toBe('TEMP_PASSWORD_UNCONFIRMED');expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  }
  // Auth read fails
  h=setup();id=await newCounselor(h);h.state.failGetUser=true;
  v=await reveal(h,id);expect(v.status).toBe(503);expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  // the store fails while issuing: the account exists, the issue succeeded, but the password is not retrievable
  h=setup();h.state.failTempRpc='secondcareer_store_counselor_temp_password_v1';
  const r=await issue(h);expect(r.status).toBe(201);expect(r.data.passwordState).toBe('reissue-required');expect(JSON.stringify(r.data)).not.toMatch(/Aa1!/);
  id=r.data.counselorId;expect(await stateOf(h,id)).toBe('reissue-required');
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_REISSUE_REQUIRED');
  h.state.failTempRpc=null;expect((await reissue(h,id)).data.passwordState).toBe('available');expect((await reveal(h,id)).status).toBe(200);
  // the store fails while reissuing: the old ciphertext must not become reachable again
  h=setup();id=await newCounselor(h);const before=(await reveal(h,id)).data.temporaryPassword;
  h.state.throwTempRpc='secondcareer_store_counselor_temp_password_v1';
  const re=await reissue(h,id);expect(re.status).toBe(200);expect(re.data.passwordState).toBe('reissue-required');
  h.state.throwTempRpc=null;
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_REISSUE_REQUIRED');expect(JSON.stringify(v.data)).not.toContain(before);
  expect(rows(h).some(x=>x.counselor_id===id)).toBe(false);          // the stale ciphertext was cleaned up by that lookup
  expect(h.signIn('new_counselor',before)).toBeNull();
});

test('a reissue that loses to a newer one keeps the winner retrievable and leaves no ciphertext of the loser',async()=>{
  const h=setup(),id=await newCounselor(h);const X=randomUUID(),Y=randomUUID();let inner;
  // Y starts later than X (a tie in the same millisecond would end fail-safe: nothing retrievable, reissue required)
  h.state.afterUpdate=async()=>{await new Promise(r=>setTimeout(r,8));inner=await reissue(h,id,Y)};
  const x=await reissue(h,id,X);
  expect(inner.status).toBe(200);expect(x.status).toBe(503);expect(x.data).toEqual({error:'COUNSELOR_PASSWORD_UNCONFIRMED'});
  expect(rows(h).filter(r=>r.counselor_id===id)).toHaveLength(1);expect(rows(h).find(r=>r.counselor_id===id).issue_id).toBe(Y);
  const v=await reveal(h,id);expect(v.status).toBe(200);expect(h.signIn('new_counselor',v.data.temporaryPassword)?.id).toBe(id);
});

test('the account endpoint touches ciphertext only for counselors changing a temporary password',async()=>{
  const h=setup();
  // participant: no vault call at all
  await h.db.auth.admin.updateUserById(ids.participant,{password:'Fixture-password-123!',app_metadata:{must_change_password:true,temporary_password_digest:'b'.repeat(64)}});
  const before=(h.state.tempCalls||[]).length;
  expect((await change(h,ids.participant)).status).toBe(200);expect((h.state.tempCalls||[]).length).toBe(before);
  // a refused change (same password as the temporary one) does not discard anything
  const id=await newCounselor(h);const pw=(await reveal(h,id)).data.temporaryPassword;
  expect((await change(h,id,pw)).status).toBe(400);expect(rows(h).find(x=>x.counselor_id===id).state).toBe('active');
  h.state.failUpdate=true;expect((await change(h,id)).status).toBe(503);h.state.failUpdate=false;
  expect(rows(h).find(x=>x.counselor_id===id).state).toBe('active');expect((await reveal(h,id)).status).toBe(200);
});

test('final gate: a change or reissue while a lookup runs never returns the old password, even when the database cleanup fails',async()=>{
  const noPw=v=>expect(JSON.stringify(v.data)).not.toMatch(/Aa1!/);
  const DISCARD='secondcareer_discard_counselor_temp_password_v1',STORE='secondcareer_store_counselor_temp_password_v1';
  // 1. the counselor changes the password after the Auth read; the cleanup fails, so the database still holds the active row and says "allowed"
  let h=setup(),id=await newCounselor(h);
  h.state.failTempRpc=DISCARD;
  h.state.beforeTempRecord=async()=>{expect((await change(h,id)).status).toBe(200)};
  let v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data).toEqual({error:'TEMP_PASSWORD_CHANGED'});noPw(v);
  expect(rows(h).find(x=>x.counselor_id===id).state).toBe('active');            // cleanup failed: the row stays, but is unreachable
  expect(events(h).map(e=>e.result)).toEqual(['revealed','changed']);          // the record is corrected by a second entry
  v=await reveal(h,id);expect(v.status).toBe(409);noPw(v);
  h.state.failTempRpc=null;v=await reveal(h,id);expect(v.status).toBe(409);noPw(v);
  expect(rows(h).find(x=>x.counselor_id===id)).toMatchObject({state:'changed',cipher:null});   // a later lookup finishes the cleanup
  // 2. an administrator reissues after the Auth read and the store fails: the database still holds the previous issue as "valid"
  h=setup();id=await newCounselor(h);
  h.state.failTempRpc=STORE;
  h.state.beforeTempRecord=async()=>{const r=await reissue(h,id);expect(r.status).toBe(200);expect(r.data.passwordState).toBe('reissue-required')};
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data).toEqual({error:'TEMP_PASSWORD_REISSUE_REQUIRED'});noPw(v);
  expect(events(h).map(e=>e.result)).toEqual(['revealed','stale']);
  expect(rows(h).some(x=>x.counselor_id===id)).toBe(false);                   // the stale ciphertext was cleaned up
  h.state.failTempRpc=null;expect((await reissue(h,id)).data.passwordState).toBe('available');expect((await reveal(h,id)).status).toBe(200);
  // 3. the same two cases after the database check, right before the answer
  h=setup();id=await newCounselor(h);h.state.failTempRpc=DISCARD;
  h.state.afterTempRecord=async()=>{expect((await change(h,id)).status).toBe(200)};
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_CHANGED');noPw(v);
  h=setup();id=await newCounselor(h);h.state.failTempRpc=STORE;
  h.state.afterTempRecord=async()=>{expect((await reissue(h,id)).status).toBe(200)};
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_REISSUE_REQUIRED');noPw(v);
  // 4. a reissue that DID store its ciphertext: the old lookup is refused, its stale cleanup leaves the new ciphertext alone, and the new password is retrievable
  h=setup();id=await newCounselor(h);
  h.state.afterTempRecord=async()=>{expect((await reissue(h,id)).data.passwordState).toBe('available')};
  v=await reveal(h,id);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_REISSUE_REQUIRED');noPw(v);
  const fresh=await reveal(h,id);expect(fresh.status).toBe(200);expect(h.signIn('new_counselor',fresh.data.temporaryPassword)?.id).toBe(id);
  // 5. the final Auth read fails: nothing is returned
  h=setup();id=await newCounselor(h);
  h.state.afterTempRecord=async()=>{h.state.failGetUser=true};
  v=await reveal(h,id);expect(v.status).toBe(503);expect(v.data).toEqual({error:'TEMP_PASSWORD_UNCONFIRMED'});noPw(v);
  h.state.failGetUser=false;expect((await reveal(h,id)).status).toBe(200);
  // 6. nothing interferes: the password is returned and it is the one that logs in
  h=setup();id=await newCounselor(h);v=await reveal(h,id);expect(v.status).toBe(200);expect(h.signIn('new_counselor',v.data.temporaryPassword)?.id).toBe(id);
});

test('a late cleanup is limited to its own issue: it never deletes or closes a later reissue',async()=>{
  const h=setup(),id=await newCounselor(h);
  const X=rows(h).find(r=>r.counselor_id===id).issue_id;
  // the counselor changes the password and an administrator reissues before the cleanup request of that change is processed
  h.state.afterUpdate=async()=>{await new Promise(r=>setTimeout(r,8));const r=await reissue(h,id);expect(r.status).toBe(200);expect(r.data.passwordState).toBe('available')};
  expect((await change(h,id)).status).toBe(200);
  const sent=h.state.tempCalls.filter(c=>c.name==='secondcareer_discard_counselor_temp_password_v1'&&c.args.p_reason==='changed');
  expect(sent).toHaveLength(1);expect(sent[0].args).toMatchObject({p_issue:X,p_org:ids.org,p_counselor:id});expect(Number.isFinite(Date.parse(sent[0].args.p_at))).toBe(true);
  const row=rows(h).find(r=>r.counselor_id===id);expect(row).toMatchObject({state:'active'});expect(row.issue_id).not.toBe(X);
  const v=await reveal(h,id);expect(v.status).toBe(200);expect(h.signIn('new_counselor',v.data.temporaryPassword)?.id).toBe(id);
  // the same late requests repeated by hand (the database function itself)
  const rpc=(args)=>h.db.rpc('secondcareer_discard_counselor_temp_password_v1',{p_org:ids.org,p_counselor:id,...args});
  const now=new Date().toISOString();
  expect((await rpc({p_reason:'changed',p_issue:X,p_at:now})).data).toMatchObject({applied:false,state:'active'});
  expect((await rpc({p_reason:'stale',p_issue:X,p_at:null})).data).toMatchObject({deleted:0,applied:false});
  expect(rows(h).find(r=>r.counselor_id===id)).toMatchObject({state:'active',issue_id:row.issue_id,cipher:row.cipher});
  // the request must name the issue (and, for a change, the time), and the time must be plausible
  for(const bad of [{p_reason:'changed',p_issue:null,p_at:now},{p_reason:'changed',p_issue:X,p_at:null},{p_reason:'changed',p_issue:X,p_at:new Date(Date.now()+3600e3).toISOString()},
                    {p_reason:'stale',p_issue:null,p_at:null},{p_reason:'other',p_issue:X,p_at:now}])
    expect((await rpc(bad)).error?.code).toBe('22023');
  expect((await reveal(h,id)).status).toBe(200);
  // the change of the CURRENT issue does close it, and a store that started before that change is refused afterwards
  const cur=rows(h).find(r=>r.counselor_id===id).issue_id,at=new Date().toISOString();
  expect((await rpc({p_reason:'changed',p_issue:cur,p_at:at})).data).toMatchObject({applied:true,state:'changed'});
  const store=(issuedAt)=>h.db.rpc('secondcareer_store_counselor_temp_password_v1',{p_actor:ids.admin,p_org:ids.org,p_counselor:id,p_issue:randomUUID(),p_issued_at:issuedAt,
    p_cipher:'A'.repeat(24),p_nonce:'A'.repeat(16),p_key_version:'v1'});
  expect((await store(new Date(Date.parse(at)-3600e3).toISOString())).error?.code).toBe('40001');
  expect((await store(new Date(Date.parse(at)+1000).toISOString())).data).toMatchObject({stored:true});
  expect(rows(h).find(r=>r.counselor_id===id).state).toBe('active');
});

test('keys and C-03 functions: any missing, unusable or unprobeable piece closes issuing and reissuing before anything changes',async()=>{
  const FN=['secondcareer_store_counselor_temp_password_v1','secondcareer_read_counselor_temp_password_v1','secondcareer_record_temp_password_view_v1','secondcareer_discard_counselor_temp_password_v1'];
  const closed=async(name,arrange)=>{
    const h=setup();arrange(h);
    const r=await issue(h);expect(r.status,name).toBe(503);expect(r.data,name).toEqual({error:'TEMP_PASSWORD_NOT_CONFIGURED'});
    expect(h.state.created,name).toHaveLength(0);expect(h.state.tables.counselor_registration_requests,name).toHaveLength(0);
    const p=await reissue(h);expect(p.status,name).toBe(503);expect(p.data,name).toEqual({error:'TEMP_PASSWORD_NOT_CONFIGURED'});expect(h.state.updated,name).toHaveLength(0);
    // only validation probes (null identifiers) reached the functions: no ciphertext was written, read or discarded
    expect((h.state.tempCalls||[]).every(c=>c.args.p_actor===null||c.args.p_org===null),name).toBe(true);expect(rows(h),name).toHaveLength(0);
    return h;
  };
  for(const fn of FN){
    await closed('missing '+fn,h=>{h.state.missingTempRpc=fn});
    await closed('no EXECUTE '+fn,h=>{h.state.deniedTempRpc=fn});
    await closed('probe error '+fn,h=>{h.state.failTempProbe=fn});
    await closed('probe transport error '+fn,h=>{h.state.throwTempProbe=fn});
  }
  await closed('all functions missing',h=>{h.state.missingTempRpc=true});
  for(const [name,arrange] of [['key too short',h=>{h.state.vaultKeys.V1='QUJD'}],['key not base64',h=>{h.state.vaultKeys.V1='not base64!!'}],['key empty',h=>{h.state.vaultKeys.V1=''}],
      ['active version malformed',h=>{h.state.vaultVersion='V1'}],['active version without a key',h=>{h.state.vaultVersion='v7'}]])await closed(name,arrange);
  // the same probes are harmless when everything is installed: issuing works and the probes never touch data
  const ok=setup(),r=await issue(ok);expect(r.status).toBe(201);expect(r.data.passwordState).toBe('available');
  expect(ok.state.tempCalls.filter(c=>c.args.p_actor===null||c.args.p_org===null).length).toBeGreaterThanOrEqual(4);expect(rows(ok)).toHaveLength(1);
  // a lookup with a missing read or record function answers nothing but an error
  for(const fn of [FN[1],FN[2]]){
    const h=setup(),id=await newCounselor(h);h.state.missingTempRpc=fn;
    const v=await reveal(h,id);expect(v.status,fn).toBe(503);expect(JSON.stringify(v.data),fn).not.toMatch(/Aa1!/);
  }
  // a missing discard function does not stop the counselor from changing the password, and the lookup stays closed
  const d=setup(),c=await newCounselor(d);d.state.missingTempRpc=FN[3];
  expect((await change(d,c)).status).toBe(200);const v=await reveal(d,c);expect(v.status).toBe(409);expect(v.data.error).toBe('TEMP_PASSWORD_CHANGED');
});

test('SQL review: C-03 keeps the tables closed to clients, ciphertext unreadable by columns, and discards on deletion',()=>{
  const sql=fs.readFileSync('supabase/proposals/c03-counselor-temp-password.sql','utf8');
  expect(sql).toContain('enable row level security');
  expect((sql.match(/security definer set search_path=''/g)||[]).length).toBeGreaterThanOrEqual(5);
  expect(sql).toContain('revoke all on table public.counselor_temp_passwords from public,anon,authenticated,service_role');
  expect(sql).toContain('grant select(counselor_id,organization_id,state,issue_id,issued_at,changed_at)');
  expect(sql).not.toMatch(/grant [^;]*(insert|update|delete)[^;]*on table public\.counselor_temp_passwords/i);
  expect(sql).not.toMatch(/grant [^;]*(insert|update|delete)[^;]*on table public\.counselor_temp_password_events/i);
  expect(sql).toMatch(/foreign key\(organization_id,counselor_id,role\)\s+references public\.user_profiles\(organization_id,user_id,role\)/);
  expect(sql).toContain('after update of counselor_status on public.user_profiles');
  expect(sql).toMatch(/for share;[\s\S]*for update;/);   // admin share lock, then the profile row (same order as the status RPC)
  expect(sql).not.toMatch(/plain|password text|temporary_password text/i);
  const events=sql.slice(sql.indexOf('create table public.counselor_temp_password_events'),sql.indexOf('create index counselor_temp_password_events_counselor_idx'));
  expect(events).not.toMatch(/cipher|nonce|password text|secret/i);
  const rollback=fs.readFileSync('supabase/proposals/c03-counselor-temp-password.rollback.sql','utf8');
  expect(rollback).toContain('C03_ROLLBACK_BLOCKED');expect(rollback).not.toMatch(/truncate|delete from public/i);
  const verify=fs.readFileSync('supabase/checks/c03-counselor-temp-password-verify.sql','utf8');
  expect(verify).toContain('C03 TESTS PASSED');
  // the synthetic nonce of the verification SQL satisfies the REAL table constraint (12 bytes of base64 = 16 characters, no padding)
  const check=new RegExp(sql.match(/nonce text constraint counselor_temp_passwords_nonce_check check\(nonce ~ '([^']+)'\)/)[1]);
  const nc=verify.match(/nc text:='([^']+)'/)[1];expect(nc).toMatch(check);expect(Buffer.from(nc,'base64')).toHaveLength(12);
  expect(sql.match(/p_nonce !~ '([^']+)'/)[1]).toBe(check.source);
  // privileges are checked one role, one privilege, one column at a time (a list argument would report "any")
  expect(verify).not.toMatch(/has_(table|column)_privilege\([^)]*'[A-Z]+,[A-Z, ]+'\)/);
  expect(sql.slice(sql.indexOf('do $post$'))).not.toMatch(/has_(table|column)_privilege\([^)]*'[A-Z]+,[A-Z, ]+'\)/);
  expect(verify).toContain("foreach rl in array array['anon','authenticated','service_role']");expect(verify).toContain("foreach col in array array['cipher','nonce','key_version']");
  // discard names the issue; the late-request cases are part of the verification
  expect(sql).toContain('secondcareer_discard_counselor_temp_password_v1(p_org uuid,p_counselor uuid,p_reason text,p_issue uuid,p_at timestamptz)');
  expect(sql).toMatch(/p_issue is null\s+or \(p_reason='changed' and \(p_at is null/);expect(verify).toContain('a late change deleted the reissued ciphertext');
  expect(rollback).toContain('secondcareer_discard_counselor_temp_password_v1(uuid,uuid,text,uuid,timestamptz)');
  const edge=fs.readFileSync('supabase/functions/secondcareer-admin-counselors/index.ts','utf8');
  // the only place that puts a password into a response is the explicit lookup
  // every cleanup names its issue (never null); a lookup reads Auth again after the record; issuing probes all four functions
  expect(edge).not.toMatch(/discard\(admin,[^)]*null\)/);expect(edge.slice(edge.indexOf('async function revealPassword')).match(/auth\.admin\.getUserById/g)).toHaveLength(2);
  expect(edge).toContain('RPC_PROBES');
  const account=fs.readFileSync('supabase/functions/secondcareer-account/index.ts','utf8');expect(account).toContain('p_issue:replacedIssue, p_at:changeStartedAt.toISOString()');expect(account).not.toContain('p_issue:null');
  expect(edge.match(/temporaryPassword:/g)).toHaveLength(1);expect(edge.slice(edge.indexOf('async function revealPassword'))).toContain('temporaryPassword:password');
});

test('setup diagnosis: every missing piece is named by a fixed code and nothing secret is returned',async()=>{
  const diag=(h,token=ids.admin,url)=>h.call(handler(h),token,null,'GET',url||'https://fixture.invalid/?view=temp-password-diagnostics');
  const FN=['store_counselor_temp_password','read_counselor_temp_password','record_temp_password_view','discard_counselor_temp_password'];
  const RAW=['secondcareer_store_counselor_temp_password_v1','secondcareer_read_counselor_temp_password_v1','secondcareer_record_temp_password_view_v1','secondcareer_discard_counselor_temp_password_v1'];
  // healthy: all steps ok, and the answer holds no key material, digest or password
  const ok=setup(),r=await diag(ok);expect(r.status).toBe(200);expect(r.data.temporaryPasswordReady).toBe(true);
  expect(Object.keys(r.data.rpcs).sort()).toEqual([...FN].sort());
  const flat=JSON.stringify(r.data);expect(flat).not.toContain(ok.state.vaultKeys.V1);expect(flat).not.toMatch(/digest|[A-Za-z0-9+/]{32,}/);
  for(const s of [...Object.values(r.data.keys),...Object.values(r.data.tables),...Object.values(r.data.rpcs)])expect(s).toEqual({ok:true});
  expect(ok.state.tempCalls.every(c=>c.args.p_actor===null||c.args.p_org===null)).toBe(true);expect(rows(ok)).toHaveLength(0);
  // each broken piece yields its own code; steps that depend on it say SKIPPED
  const code=async(arrange,pick)=>{const h=setup();arrange(h);const d=(await diag(h)).data;expect(d.temporaryPasswordReady).toBe(false);expect(JSON.stringify(d)).not.toContain('QUJD');return pick(d)};
  expect(await code(h=>{h.state.vaultVersion=undefined},d=>[d.keys.activeVersion.code,d.keys.keyPresent.code])).toEqual(['ACTIVE_VERSION_MISSING','SKIPPED']);
  expect(await code(h=>{h.state.vaultVersion='V1'},d=>d.keys.activeVersion.code)).toBe('ACTIVE_VERSION_INVALID');
  expect(await code(h=>{h.state.vaultVersion='v7'},d=>[d.keys.activeVersion.ok,d.keys.keyPresent.code])).toEqual([true,'KEY_MISSING']);
  expect(await code(h=>{h.state.vaultKeys.V1='not base64!!'},d=>[d.keys.keyPresent.ok,d.keys.keyBase64.code,d.keys.key32Bytes.code])).toEqual([true,'KEY_NOT_BASE64','SKIPPED']);
  expect(await code(h=>{h.state.vaultKeys.V1='QUJD'},d=>[d.keys.keyBase64.ok,d.keys.key32Bytes.code,d.keys.cryptoImport.code])).toEqual([true,'KEY_LENGTH_INVALID','SKIPPED']);
  expect(await code(h=>{h.state.tempTableMissing=true},d=>d.tables.counselor_temp_passwords)).toEqual({ok:false,code:'PGRST205'});
  expect(await code(h=>{h.state.failTempTableRead=true},d=>d.tables.counselor_temp_passwords)).toEqual({ok:false,code:'QUERY_ERROR'});
  expect(await code(h=>{delete h.state.tables.counselor_temp_password_events},d=>d.tables.counselor_temp_password_events)).toEqual({ok:false,code:'MISSING_TABLE'});
  for(let i=0;i<4;i++){
    expect(await code(h=>{h.state.missingTempRpc=RAW[i]},d=>d.rpcs[FN[i]]),'missing '+FN[i]).toEqual({ok:false,code:'RPC_PGRST202'});
    expect(await code(h=>{h.state.deniedTempRpc=RAW[i]},d=>d.rpcs[FN[i]]),'denied '+FN[i]).toEqual({ok:false,code:'RPC_42501'});
    expect(await code(h=>{h.state.throwTempProbe=RAW[i]},d=>d.rpcs[FN[i]]),'transport '+FN[i]).toEqual({ok:false,code:'TRANSPORT_ERROR'});
  }
  // an unexpected error code is never echoed
  const odd=setup();odd.state.tempTableMissing=false;odd.state.failTempProbe=RAW[0];const o=(await diag(odd)).data;expect(o.rpcs[FN[0]].ok).toBe(false);expect(o.rpcs[FN[0]].code).toMatch(/^RPC_[A-Za-z0-9_]{1,16}$/);
  // access rules are unchanged: administrators only, no other parameters, no lookup-style use
  const h=setup();expect((await diag(h,ids.counselor)).status).toBe(403);expect((await diag(h,'bad-token')).status).toBe(401);
  expect((await diag(h,ids.admin,'https://fixture.invalid/?view=temp-password-diagnostics&status=active')).status).toBe(400);
  expect((await diag(h,ids.admin,'https://fixture.invalid/?view=other')).status).toBe(400);
  // the diagnosis changes nothing: issuing is still closed while a piece is missing
  h.state.missingTempRpc=RAW[1];expect((await issue(h)).status).toBe(503);expect(h.state.created).toHaveLength(0);
});
