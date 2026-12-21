import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const setup=()=>{const h=harness();h.state.counselorEnabled=true;return h};
const input=()=>({name:'합성 상담사',loginId:'new_counselor',requestId:randomUUID()});
const issue=(h,b=input(),token=ids.admin)=>h.call(h.counselors.handleAdminCounselors,token,b);
// D6-06: an issue result never carries the password; the administrator looks it up on request.
const reveal=(h,id,token=ids.admin)=>h.call(h.counselors.handleAdminCounselors,token,{action:'temp-password',counselorId:id},'PATCH');

test('duplicate IDs disclose deleted status only for a counselor in the administrator organization',async()=>{
  for(const [role,org,status,expected] of [
    ['counselor',ids.org,'active','LOGIN_ID_UNAVAILABLE'],
    ['counselor',ids.org,'suspended','LOGIN_ID_UNAVAILABLE'],
    ['counselor',ids.org,'deleted','COUNSELOR_DELETED_LOGIN_ID'],
    ['counselor','other-org','deleted','LOGIN_ID_UNAVAILABLE'],
    ['participant',ids.org,'deleted','LOGIN_ID_UNAVAILABLE'],
  ]){
    const h=setup(),p=h.state.tables.user_profiles.find(x=>x.user_id===ids.counselor);
    Object.assign(p,{role,organization_id:org,counselor_status:status});
    const r=await issue(h,{...input(),loginId:'consult01'});
    expect(r.status).toBe(409);expect(r.data.error).toBe(expected);
    expect(h.state.created).toHaveLength(0);expect(h.state.tables.counselor_registration_requests).toHaveLength(0);
  }
  const h=setup();h.state.failProfile=true;
  expect((await issue(h,{...input(),loginId:'consult01'})).status).toBe(503);
});

test('assignment count is scoped, paginated and fails closed',async()=>{
  const h=setup(),handler=h.counselors.handleAdminCounselors;
  const url='https://fixture.invalid/?counselorId='+ids.counselor+'&view=assignment-count';
  h.state.pageSize=1;
  h.state.tables.participants.push({id:randomUUID(),organization_id:ids.org,counselor_user_id:ids.counselor},{id:randomUUID(),organization_id:'other-org',counselor_user_id:ids.counselor});
  const result=await h.call(handler,ids.admin,null,'GET',url);
  expect(result.status).toBe(200);expect(result.data).toEqual({counselorId:ids.counselor,assignedCount:2});
  expect((await h.call(handler,ids.counselor,null,'GET',url)).status).toBe(403);
  expect((await h.call(handler,ids.admin,null,'GET','https://fixture.invalid/?counselorId='+ids.other+'&view=assignment-count')).status).toBe(403);
  h.state.failReadsOf='participants';
  expect((await h.call(handler,ids.admin,null,'GET',url)).status).toBe(503);
});

test('counselor list batches only scoped IDs and handles a low row limit and missing mappings',async()=>{
  const h=setup();h.state.pageSize=17;
  for(let i=0;i<250;i++){
    const id=`30000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
    h.state.tables.user_profiles.push({user_id:id,organization_id:ids.org,role:'counselor',display_name:`상담사 ${i}`});
    if(i!==20)h.state.tables.server_login_lookup.push({user_id:id,login_id:`account_${String(i).padStart(4,'0')}`,internal_email:'secret@example.invalid'});
  }
  const r=await h.call(h.counselors.handleAdminCounselors,ids.admin);
  expect(r.status).toBe(200);expect(r.data.counselors).toHaveLength(251);
  expect(r.data.counselors.find(c=>c.name==='상담사 20').loginId).toBeNull();
  expect(r.data.counselors.find(c=>c.name==='상담사 249').loginId).toBe('account_0249');
  expect(r.data.counselors.some(c=>c.id===ids.other)).toBe(false);
  expect(JSON.stringify(r.data)).not.toMatch(/secret@example|internal_email|"password"|"temporaryPassword"|cipher|nonce/);
  const queries=h.state.reads.filter(r=>r.table==='server_login_lookup');
  expect(queries.length).toBeLessThan(30);
  for(const q of queries){
    expect(q.columns).toBe('user_id,login_id');
    const filter=q.filters.find(f=>f[0]==='user_id'&&f[2]==='in');
    expect(filter[1].length).toBeLessThanOrEqual(100);expect(filter[1]).not.toContain(ids.other);
  }
});

test('duplicate mappings across page boundaries, invalid IDs and lookup errors fail closed',async()=>{
  for(const kind of ['duplicate-user','duplicate-login','invalid-login','read-error']){
    const h=setup();h.state.pageSize=1;
    const id=randomUUID();h.state.tables.user_profiles.push({user_id:id,organization_id:ids.org,role:'counselor',display_name:'다른 상담사'});
    h.state.tables.server_login_lookup.push({user_id:id,login_id:kind==='duplicate-login'?'consult01':'other_counselor',internal_email:'hidden'});
    if(kind==='duplicate-user')h.state.tables.server_login_lookup.push({user_id:id,login_id:'second_login',internal_email:'hidden'});
    if(kind==='invalid-login')h.state.tables.server_login_lookup.find(m=>m.user_id===id).login_id='BAD LOGIN';
    if(kind==='read-error')h.state.failReadsOf='server_login_lookup';
    const r=await h.call(h.counselors.handleAdminCounselors,ids.admin);
    expect(r.status,kind).toBe(503);expect(r.data).toEqual({error:'COUNSELOR_QUERY_FAILED'});expect(r.data).not.toHaveProperty('counselors');
  }
});

test('issue, first password gate, change and existing many-company assignment preserve records',async()=>{
  const h=setup(),before=JSON.stringify([h.state.tables.participants,h.state.tables.assessments,h.state.tables.assessment_history]);
  const r=await issue(h,{...input(),loginId:' New_Counselor '});expect(r.status).toBe(201);
  const {counselorId:id}=r.data;expect(r.data.loginId).toBe('new_counselor');expect(r.data).not.toHaveProperty('temporaryPassword');expect(r.data.passwordState).toBe('available');
  const pw=(await reveal(h,id)).data.temporaryPassword;expect(pw.length).toBeGreaterThanOrEqual(12);
  expect(h.signIn('new_counselor',pw)?.id).toBe(id);
  expect((await h.call(h.account.handleAccount,id)).data.mustChangePassword).toBe(true);
  expect((await h.call(h.assessment,id)).status).toBe(403);
  // The existing first-password gate runs before the administrator role check.
  const retiredRegistration = await h.call(h.registration.handleRegistration,id,{displayName:'합성 내담자',phone:'01012345678',requestId:randomUUID()});
  expect(retiredRegistration.status).toBe(403);
  expect(retiredRegistration.data.error).toBe('PASSWORD_CHANGE_REQUIRED');
  expect((await h.call(h.account.handleAccount,id,{action:'change-password',password:pw})).status).toBe(400);
  h.state.failUpdate=true;expect((await h.call(h.account.handleAccount,id,{action:'change-password',password:'Changed-password-123!'})).status).toBe(503);
  expect((await h.call(h.account.handleAccount,id)).data.mustChangePassword).toBe(true);h.state.failUpdate=false;
  expect((await h.call(h.account.handleAccount,id,{action:'change-password',password:'Changed-password-123!'})).status).toBe(200);
  // the first own password ends the lookup for good
  const gone=await reveal(h,id);expect(gone.status).toBe(409);expect(gone.data).toEqual({error:'TEMP_PASSWORD_CHANGED'});
  expect(h.signIn('new_counselor',pw)).toBeNull();expect(h.signIn('new_counselor','Changed-password-123!')?.id).toBe(id);
  expect((await h.call(h.assessment,id)).status).toBe(200);
  expect((await h.call(h.account.handleAccount,id)).data.mustChangePassword).toBe(false);
  expect((await h.call(h.registration.handleRegistration,id,{displayName:'합성 내담자',phone:'01012345678',requestId:randomUUID()})).data.error).toBe('FORBIDDEN');
  for(let n=0;n<2;n++){
    const companyId=randomUUID();h.state.tables.client_companies.push({id:companyId,organization_id:ids.org,name:'합성 고객사',status:'active'});
    const url=`https://fixture.invalid/?id=${companyId}&section=counselors`,handler=h.companies.handleAdminCompanies;
    const list=await h.call(handler,ids.admin,null,'GET',url);expect(list.status).toBe(410);
    const body={action:'assign',counselorUserId:id};expect((await h.call(handler,ids.admin,body,'PATCH',url)).status).toBe(410);
    expect((await h.call(handler,ids.admin,body,'PATCH',url)).status).toBe(410);
    expect((await h.call(handler,ids.admin,{...body,action:'unassign'},'PATCH',url)).status).toBe(410);
  }
  expect(JSON.stringify([h.state.tables.participants,h.state.tables.assessments,h.state.tables.assessment_history])).toBe(before);
  const list=await h.call(h.counselors.handleAdminCounselors,ids.admin);expect(list.data.counselors).toContainEqual({id,name:'합성 상담사',loginId:'new_counselor',phone:null,email:null,status:'active',updatedAt:'2026-01-01T00:00:00.000Z',passwordState:'changed'});
  expect(JSON.stringify(list.data)).not.toMatch(/"password"|"temporaryPassword"|cipher|nonce|internal_email|digest/);
  expect(JSON.stringify(h.state.tables)).not.toContain(pw);
});

test('role, org, scope, feature and validation fail closed',async()=>{
  const h=setup();for(const token of [null,ids.counselor,ids.participant,ids.other])expect((await issue(h,input(),token)).status).toBe(token?403:401);
  const handler=h.counselors.handleAdminCounselors;
  expect((await h.call(handler,ids.admin,input(),'POST','https://fixture.invalid/?organization_id=other')).status).toBe(400);
  for(const b of [{...input(),organization_id:ids.org},{...input(),role:'admin'},{...input(),loginId:'123'},{...input(),name:''},{...input(),name:'x\ny'}])expect((await issue(h,b)).status).toBe(400);
  h.state.counselorEnabled=false;expect((await issue(h)).data.error).toBe('COUNSELOR_NOT_CONFIGURED');expect(h.state.created).toHaveLength(0);
  h.state.counselorEnabled=true;await issue(h);
  h.state.tables.user_profiles.find(p=>p.user_id===ids.other).role='admin';
  const list=await h.call(handler,ids.other);expect(list.data.counselors).toEqual([]);
  expect((await issue(h,{...input(),loginId:'other_counselor'},ids.other)).status).toBe(201);
  expect((await h.call(handler,ids.admin)).data.counselors.some(c=>c.loginId==='other_counselor')).toBe(false);
});

test('normalized duplicates, concurrent requests and reused request IDs never create twice',async()=>{
  const h=setup(),b=input(),results=await Promise.all([issue(h,b),issue(h,b)]);
  expect(results.map(r=>r.status).sort()).toEqual([201,409]);expect(h.state.created).toHaveLength(1);
  expect((await issue(h,{...input(),loginId:'NEW_COUNSELOR'})).status).toBe(409);
  expect((await issue(h,{...b,loginId:'another_id'})).status).toBe(409);expect(h.state.created).toHaveLength(1);
  expect((await issue(h,{...input(),loginId:'admin01'})).status).toBe(409);
});

test('Auth/completion failure or response loss keeps reservation and never discloses secrets on retry',async()=>{
  for(const flag of ['failCreate','failCounselorComplete','throwCounselorComplete']){
    const h=setup();h.state[flag]=true;const b=input(),r=await issue(h,b);
    expect(r.status).toBe(503);expect(r.data).toEqual({error:'COUNSELOR_OUTCOME_UNKNOWN'});
    h.state[flag]=false;expect((await issue(h,b)).status).toBe(409);expect(h.state.created.length).toBe(flag==='failCreate'?0:1);
    expect(h.state.deleted||[]).toEqual([]);expect(JSON.stringify(h.state.tables)).not.toMatch(/Aa1!|"password"/);
  }
  const h=setup();h.state.failCounselorReserve=true;expect((await issue(h)).status).toBe(503);expect(h.state.created).toHaveLength(0);
});

test('completion response loss is confirmed for the same Auth user without creating again',async()=>{
  const h=setup();h.state.loseCounselorResponse=true;
  expect((await issue(h)).status).toBe(201);expect(h.state.created).toHaveLength(1);expect(h.state.tables.user_profiles.filter(p=>p.role==='counselor'&&p.organization_id===ids.org)).toHaveLength(2);
});

test('untrusted Auth creation response remains pending without linking, disclosure, retry or deletion',async()=>{
  for(const patch of [{createdUserPatch:{id:'not-a-uuid'}},{createdUserPatch:{email:'wrong@example.invalid'}},{createdUserPatch:{app_metadata:{}}},{createdMetadataPatch:{registration_request_id:randomUUID()}},{createdMetadataPatch:{must_change_password:false}},{createdMetadataPatch:{temporary_password_digest:'0'.repeat(64)}}]){
    const h=setup(),b=input();Object.assign(h.state,patch);
    const before=structuredClone([h.state.tables.user_profiles,h.state.tables.server_login_lookup,h.state.tables.participants]);
    const r=await issue(h,b);expect(r.status).toBe(503);expect(r.data).toEqual({error:'COUNSELOR_OUTCOME_UNKNOWN'});
    expect(h.state.tables.counselor_registration_requests[0].status).toBe('pending');
    expect([h.state.tables.user_profiles,h.state.tables.server_login_lookup,h.state.tables.participants]).toEqual(before);
    expect((await issue(h,b)).status).toBe(409);expect(h.state.created).toHaveLength(1);expect(h.state.deleted||[]).toEqual([]);
  }
});

test('administrator password readiness rejects issuance and listing before reservation or Auth creation',async()=>{
  for(const metadata of [{must_change_password:true},{registration_request_id:randomUUID()},{must_change_password:'false'}]){
    const h=setup();h.state.users[ids.admin].app_metadata=metadata;
    expect((await issue(h)).status).toBe(403);expect((await h.call(h.counselors.handleAdminCounselors,ids.admin)).status).toBe(403);
    expect(h.state.tables.counselor_registration_requests).toHaveLength(0);expect(h.state.created).toHaveLength(0);
  }
});

test('mock completion replay after password change validates stored profile, mapping and exact Auth request',async()=>{
  const h=setup(),b=input(),r=await issue(h,b),id=r.data.counselorId;
  await h.call(h.account.handleAccount,id,{action:'change-password',password:'Changed-password-123!'});
  const args={request_id:b.requestId,new_user_id:id,new_internal_email:h.state.users[id].email};
  const before=structuredClone(h.state.tables);expect((await h.completeCounselor(args)).data).toEqual({counselorId:id,loginId:b.loginId});expect(h.state.tables).toEqual(before);
  expect((await h.completeCounselor({...args,new_user_id:ids.counselor})).error).toBeTruthy();
  h.state.tables.server_login_lookup.find(l=>l.user_id===id).internal_email='wrong@example.invalid';expect((await h.completeCounselor(args)).error).toBeTruthy();
  h.state.tables.server_login_lookup.find(l=>l.user_id===id).internal_email=args.new_internal_email;
  h.state.users[id].app_metadata.registration_request_id=randomUUID();expect((await h.completeCounselor(args)).error).toBeTruthy();
  expect(h.state.created).toHaveLength(1);expect(h.state.deleted||[]).toEqual([]);
});

test('SQL review uses installed Auth helper and preserves restricted atomic completion without Auth SELECT',async()=>{
  const sql=fs.readFileSync('supabase/proposals/counselor-registration.sql','utf8');
  expect(sql).not.toMatch(/(?:from|join)\s+auth\.users|auth\.users%rowtype|grant\s+select[^;]*auth\.users|security definer/i);
  expect(sql).toContain("secondcareer_company_private.auth_matches(new_user_id,new_internal_email,request_id,r.status='pending') is not true");
  expect(sql).toContain("p.organization_id=r.organization_id and p.role='admin' for share");
  expect(sql).toContain("and p.display_name=r.display_name and l.login_id=r.login_id and l.internal_email=new_internal_email");
  expect(sql.indexOf('SCHEMA_REVIEW_REQUIRED')).toBeLessThan(sql.indexOf('create table'));
  for(const part of ['begin;','commit;',"lock_timeout='5s'","statement_timeout='30s'",'enable row level security','id uuid primary key','login_id text not null unique','security invoker',"set search_path=''",'from public,anon,authenticated','to service_role'])expect(sql).toContain(part);
});

test('existing roles and passwords remain usable; SQL is explicitly blocked pending review',async()=>{
  const h=setup();await issue(h);
  for(const id of ['admin01','consult01','client01'])expect(h.signIn(id,'Fixture-password-123!')).toBeTruthy();
  expect((await h.call(h.account.handleAccount,ids.counselor,{action:'change-password',password:'Changed-password-123!'})).status).toBe(403);
  const sql=fs.readFileSync('supabase/proposals/counselor-registration.sql','utf8');
  expect(sql).toContain('SCHEMA_REVIEW_REQUIRED');expect(sql).toContain('for update');expect(sql).toContain('security invoker');expect(sql).toContain('from public,anon,authenticated');expect(sql).not.toMatch(/delete from|alter table public\.(participants|user_profiles|server_login_lookup)/i);
});

test('unchanged login handler accepts new counselor and all existing roles under the same Auth mapping contract',async()=>{
  const h=setup(),r=await issue(h),pw=(await reveal(h,r.data.counselorId)).data.temporaryPassword;
  // A-05: counselor logins return an Auth session token whose subject is the counselor.
  const token=(await h.call(h.login,null,{loginId:'NEW_COUNSELOR',password:pw})).data.access_token;
  expect(JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).sub).toBe(r.data.counselorId);
  for(const loginId of ['admin01','consult01','client01'])expect((await h.call(h.login,null,{loginId,password:'Fixture-password-123!'})).status).toBe(200);
  const companyId=randomUUID(),email='manager@example.invalid';h.state.managerEnabled=true;
  h.state.tables.client_companies.push({id:companyId,organization_id:ids.org,name:'합성 고객사',status:'active'});
  const manager=await h.call(h.managers.handleAdminCompanyManagers,ids.admin,{name:'합성 담당자',email,phone:'01000000000',requestId:randomUUID()},'POST','https://fixture.invalid/?companyId='+companyId);
  expect(manager.status).toBe(201);
  h.state.tables.company_manager_accounts[0].email_key=email; // DB-generated column in the real contract.
  expect((await h.call(h.login,null,{loginId:email,password:manager.data.temporaryPassword})).data.access_token).toBe(manager.data.managerId);
  await h.call(h.account.handleAccount,r.data.counselorId,{action:'change-password',password:'Changed-password-123!'});
  expect((await h.call(h.login,null,{loginId:'new_counselor',password:pw})).status).toBe(401);
  expect((await h.call(h.login,null,{loginId:'new_counselor',password:'Changed-password-123!'})).status).toBe(200);
});
