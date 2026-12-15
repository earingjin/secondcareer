// 6-C2-3: counselor contact data through the existing admin API (local protocol mock, not a Postgres/Auth integration test).
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const setup=()=>{const h=harness();h.state.counselorEnabled=true;return h};
const handler=h=>h.counselors.handleAdminCounselors;
const input=(extra={})=>({name:'합성 상담사',loginId:'new_counselor',requestId:randomUUID(),...extra});
const issue=(h,b=input(),token=ids.admin)=>h.call(handler(h),token,b);
const list=(h,token=ids.admin)=>h.call(handler(h),token);
const edit=(h,b,token=ids.admin)=>h.call(handler(h),token,{action:'profile',...b},'PATCH');
const row=(h,id)=>list(h).then(r=>r.data.counselors.find(c=>c.id===id));

test('issuing with phone and e-mail stores normalised values in one completion, clears the request copy and lists them',async()=>{
  const h=setup(),b=input({phone:' 010-1234-5678 ',email:' New.Counselor@Example.COM '});
  const r=await issue(h,b);expect(r.status).toBe(201);
  expect(r.data).toMatchObject({name:'합성 상담사',loginId:'new_counselor',contactSaved:true});
  const id=r.data.counselorId,t=h.state.tables;
  expect(t.counselor_details).toHaveLength(1);
  expect(t.counselor_details[0]).toMatchObject({user_id:id,organization_id:ids.org,phone:'01012345678',contact_email:'new.counselor@example.com',source_request_id:b.requestId});
  const req=t.counselor_registration_requests[0];
  expect(req).toMatchObject({status:'complete',contact_phone:null,contact_email:null,contact_provided:true});
  expect(JSON.stringify(t.counselor_registration_requests)).not.toMatch(/01012345678|example\.com/);
  const c=await row(h,id);expect(c).toMatchObject({name:'합성 상담사',loginId:'new_counselor',phone:'01012345678',email:'new.counselor@example.com'});
  // Auth keeps only the internal address; the real address is not sent to Auth or put in metadata.
  expect(JSON.stringify([h.state.created.map(u=>({email:u.email,app_metadata:u.app_metadata}))])).not.toMatch(/01012345678|example\.com/);
  expect(JSON.stringify(r.data)).not.toMatch(/01012345678|example\.com/);
});

test('optional fields: name only, blank values and a single contact field are all valid; accounts without details list as null',async()=>{
  const h=setup();
  const a=await issue(h,input({loginId:'only_name',phone:'  ',email:null}));expect(a.status).toBe(201);expect(a.data.contactSaved).toBe(false);
  const b=await issue(h,input({loginId:'only_phone',phone:'+82 10 1234 5678'}));expect(b.status).toBe(201);expect(b.data.contactSaved).toBe(true);
  const c=await issue(h,input({loginId:'only_email',email:'a@b.co'}));expect(c.status).toBe(201);
  expect(h.state.tables.counselor_details).toHaveLength(2);
  expect(await row(h,a.data.counselorId)).toMatchObject({phone:null,email:null});
  expect(await row(h,b.data.counselorId)).toMatchObject({phone:'+821012345678',email:null});
  expect(await row(h,c.data.counselorId)).toMatchObject({phone:null,email:'a@b.co'});
  expect(await row(h,ids.counselor)).toMatchObject({phone:null,email:null});             // account that existed before 6-C
  expect(h.state.tables.counselor_registration_requests.every(r=>r.status==='complete'&&r.contact_phone===null&&r.contact_email===null)).toBe(true);
});

test('invalid contact input is refused before reservation or Auth creation',async()=>{
  const h=setup();
  for(const extra of [{phone:'12-ab'},{phone:'123'},{phone:'1'.repeat(16)},{phone:12345678901},{phone:{}},{email:'not an email'},{email:'a@b'},{email:'x\u0001@y.zz'},{email:'e'.repeat(250)+'@b.co'},{email:5},{phone:'0101234567',email:'bad'},{contact_phone:'01012345678'},{organization_id:ids.org}]){
    const r=await issue(h,input(extra));expect(r.status,JSON.stringify(extra)).toBe(400);expect(r.data).toEqual({error:'INVALID_REQUEST'});
  }
  expect(h.state.created).toHaveLength(0);expect(h.state.tables.counselor_registration_requests).toHaveLength(0);expect(h.state.tables.counselor_details).toHaveLength(0);
});

test('a failed completion keeps the reservation with its data, creates no details, and a retry is refused without disclosure',async()=>{
  for(const flag of ['failDetailsInsert','failCounselorComplete','throwCounselorComplete']){
    const h=setup();h.state[flag]=true;const b=input({phone:'01012345678'}),r=await issue(h,b);
    expect(r.status,flag).toBe(503);expect(r.data).toEqual({error:'COUNSELOR_OUTCOME_UNKNOWN'});
    expect(h.state.tables.counselor_details).toHaveLength(0);
    expect(h.state.tables.counselor_registration_requests[0]).toMatchObject({status:'pending',contact_provided:true});
    h.state[flag]=false;const again=await issue(h,b);expect(again.status).toBe(409);expect(again.data.error).toBe('COUNSELOR_ALREADY_REQUESTED');
    expect(h.state.created).toHaveLength(1);expect(h.state.deleted||[]).toEqual([]);expect(JSON.stringify(again.data)).not.toMatch(/01012345678|password/);
  }
});

test('the v2 result must confirm the contact data, the old function cannot complete a request that carries it',async()=>{
  const h=setup(),b=input({phone:'01012345678'}),r=await issue(h,b);expect(r.status).toBe(201);
  const id=r.data.counselorId,email='sp-'+(await import('node:crypto')).createHash('sha256').update('new_counselor').digest('hex')+'@accounts.example.invalid';
  const args={request_id:b.requestId,new_user_id:id,new_internal_email:email};
  expect((await h.completeCounselorV2(args)).data).toEqual({counselorId:id,loginId:'new_counselor',contactSaved:true});
  // A second request with contact data stays pending when completed through the old function (DB CHECK).
  const h2=setup(),b2=input({phone:'01012345678'});h2.state.failCounselorComplete=true;await issue(h2,b2);h2.state.failCounselorComplete=false;
  const u=h2.state.created[0];
  expect((await h2.completeCounselor({request_id:b2.requestId,new_user_id:u.id,new_internal_email:u.email})).error).toBeTruthy();
  expect(h2.state.tables.counselor_details).toHaveLength(0);expect(h2.state.tables.user_profiles.some(p=>p.user_id===u.id)).toBe(false);
  // The server rejects a v2 answer that does not confirm the data (contactSaved missing or wrong).
  const h3=setup(),orig=h3.db.rpc;h3.db.rpc=async(n,a)=>{const x=await orig.call(h3.db,n,a);return x.data?{...x,data:{...x.data,contactSaved:false}}:x};
  const bad=await issue(h3,input({phone:'01012345678'}));expect(bad.status).toBe(503);expect(bad.data).toEqual({error:'COUNSELOR_OUTCOME_UNKNOWN'});
});

test('details are listed only for the administrator organization and unreadable details fail closed',async()=>{
  const h=setup(),a=await issue(h,input({phone:'01012345678'}));
  h.state.tables.counselor_details.push({user_id:randomUUID(),organization_id:'other-org',phone:'01099999999',contact_email:null});
  h.state.tables.counselor_details.push({user_id:ids.counselor,organization_id:'other-org',phone:'01088888888',contact_email:null});
  const r=await list(h);expect(r.status).toBe(200);
  expect(JSON.stringify(r.data)).not.toMatch(/01099999999|01088888888/);
  expect(r.data.counselors.find(c=>c.id===a.data.counselorId).phone).toBe('01012345678');
  expect(r.data.counselors.find(c=>c.id===ids.counselor).phone).toBeNull();
  for(const kind of ['read-error','bad-phone','bad-email','duplicate']){
    const g=setup(),x=await issue(g,input({phone:'01012345678'})),d=g.state.tables.counselor_details;
    if(kind==='read-error')g.state.failReadsOf='counselor_details';
    if(kind==='bad-phone')d[0].phone='12';
    if(kind==='bad-email')d[0].contact_email='nope';
    if(kind==='duplicate')d.push({...d[0]});
    const res=await list(g);expect(res.status,kind).toBe(503);expect(res.data).toEqual({error:'COUNSELOR_QUERY_FAILED'});
    void x;
  }
  const big=setup();big.state.pageSize=3;
  for(let i=0;i<8;i++){const id=randomUUID();big.state.tables.user_profiles.push({user_id:id,organization_id:ids.org,role:'counselor',display_name:'상담사 '+i});big.state.tables.server_login_lookup.push({user_id:id,login_id:'acct_'+String(i).padStart(4,'0'),internal_email:'x'});big.state.tables.counselor_details.push({user_id:id,organization_id:ids.org,phone:'0101000000'+i,contact_email:null});}
  const paged=await list(big);expect(paged.status).toBe(200);expect(paged.data.counselors.filter(c=>c.phone).length).toBe(8);
});

test('editing name, phone and e-mail: success, first contact data for an old account, clearing and harmless repetition',async()=>{
  const h=setup(),old=ids.counselor;
  const exp0={name:'상담사',phone:null,email:null};
  const r1=await edit(h,{counselorId:old,name:' 새 이름 ',phone:'010 9999 8888',email:'Edit@Example.com',expected:exp0});
  expect(r1.status).toBe(200);expect(r1.data).toEqual({counselorId:old,name:'새 이름',phone:'01099998888',email:'edit@example.com'});
  expect(h.state.tables.counselor_details).toEqual([expect.objectContaining({user_id:old,organization_id:ids.org,phone:'01099998888',contact_email:'edit@example.com',source_request_id:null})]);
  expect(await row(h,old)).toMatchObject({name:'새 이름',phone:'01099998888',email:'edit@example.com',loginId:'consult01'});
  // Repeating the same request is harmless although "expected" is now stale.
  const again=await edit(h,{counselorId:old,name:'새 이름',phone:'01099998888',email:'edit@example.com',expected:exp0});expect(again.status).toBe(200);
  expect(h.state.tables.counselor_details).toHaveLength(1);
  // Phone only, then clear both.
  const exp1={name:'새 이름',phone:'01099998888',email:'edit@example.com'};
  expect((await edit(h,{counselorId:old,name:'새 이름',phone:'01011112222',email:'edit@example.com',expected:exp1})).status).toBe(200);
  const exp2={name:'새 이름',phone:'01011112222',email:'edit@example.com'};
  expect((await edit(h,{counselorId:old,name:'새 이름',phone:'',email:null,expected:exp2})).data).toMatchObject({phone:null,email:null});
  expect(await row(h,old)).toMatchObject({phone:null,email:null});
  // Name edit does not touch the login mapping, status or assignments.
  expect(h.state.tables.server_login_lookup.find(l=>l.user_id===old).login_id).toBe('consult01');
  expect(h.state.tables.user_profiles.find(p=>p.user_id===old).display_name).toBe('새 이름');
  // Suspended accounts remain editable.
  h.state.tables.user_profiles.find(p=>p.user_id===old).counselor_status='suspended';
  expect((await edit(h,{counselorId:old,name:'정지 중 수정',phone:'',email:null,expected:{name:'새 이름',phone:null,email:null}})).status).toBe(200);
});

test('editing is closed for deleted accounts, other organizations, other roles, a disabled feature and bad input',async()=>{
  const h=setup(),old=ids.counselor,ok={counselorId:old,name:'수정',phone:null,email:null,expected:{name:'상담사',phone:null,email:null}};
  h.state.tables.user_profiles.find(p=>p.user_id===old).counselor_status='deleted';
  const del=await edit(h,ok);expect(del.status).toBe(409);expect(del.data.error).toBe('COUNSELOR_NOT_EDITABLE');
  h.state.tables.user_profiles.find(p=>p.user_id===old).counselor_status='active';
  for(const token of [null,ids.counselor,ids.participant])expect((await edit(h,ok,token)).status).toBe(token?403:401);
  h.state.tables.user_profiles.find(p=>p.user_id===ids.other).role='admin';
  expect((await edit(h,ok,ids.other)).status).toBe(403);                                  // other organization's administrator
  expect((await edit(h,{...ok,counselorId:ids.admin})).status).toBe(403);                  // not a counselor
  expect((await edit(h,{...ok,counselorId:randomUUID()})).status).toBe(403);
  for(const bad of [{name:''},{name:'x\ny'},{name:'a'.repeat(101)},{phone:'12'},{email:'bad'},{counselorId:'nope'},{expected:undefined},{expected:{name:'상담사',phone:null}},{expected:{name:'상담사',phone:null,email:null,extra:1}},{organization_id:ids.org}]){
    const r=await edit(h,{...ok,...bad});expect(r.status,JSON.stringify(bad)).toBe(400);
  }
  h.state.counselorEnabled=false;const off=await edit(h,ok);expect(off.status).toBe(503);expect(off.data.error).toBe('COUNSELOR_NOT_CONFIGURED');
  expect(h.state.tables.counselor_details).toHaveLength(0);expect(h.state.tables.user_profiles.find(p=>p.user_id===old).display_name).toBe('상담사');
});

test('the edit is one RPC call: concurrent changes conflict, failures change nothing and nothing is retried',async()=>{
  const h=setup(),old=ids.counselor,base={name:'상담사',phone:null,email:null};
  // Someone else changed the name after this administrator loaded the list.
  h.state.tables.user_profiles.find(p=>p.user_id===old).display_name='다른 관리자 수정';
  const stale=await edit(h,{counselorId:old,name:'내 수정',phone:'01011112222',email:null,expected:base});
  expect(stale.status).toBe(409);expect(stale.data.error).toBe('COUNSELOR_UPDATE_CONFLICT');
  expect(h.state.tables.counselor_details).toHaveLength(0);expect(h.state.tables.user_profiles.find(p=>p.user_id===old).display_name).toBe('다른 관리자 수정');
  // The phone changed concurrently while the name still matches: still a conflict and neither table is written.
  const c=setup();await edit(c,{counselorId:old,name:'상담사',phone:'01011112222',email:null,expected:base});
  const exp={name:'상담사',phone:'01011112222',email:null};c.state.tables.counselor_details[0].phone='01055556666';
  expect((await edit(c,{counselorId:old,name:'새 이름',phone:'01033334444',email:null,expected:exp})).status).toBe(409);
  expect(c.state.tables.counselor_details[0].phone).toBe('01055556666');expect(c.state.tables.user_profiles.find(p=>p.user_id===old).display_name).toBe('상담사');
  // A database failure is only "unconfirmed" and leaves both tables as they were. There is exactly one call: no automatic retry, no split writes.
  const p=setup();p.state.failProfileRpc=true;
  const part=await edit(p,{counselorId:old,name:'이름만 저장',phone:'01011112222',email:null,expected:base});
  expect(part.status).toBe(503);expect(part.data.error).toBe('COUNSELOR_UPDATE_UNCONFIRMED');
  expect(p.state.profileCalls).toHaveLength(1);expect(p.state.tables.counselor_details).toHaveLength(0);expect(p.state.tables.user_profiles.find(x=>x.user_id===old).display_name).toBe('상담사');
  expect(p.state.writes.filter(w=>w.table==='counselor_details'||w.table==='user_profiles')).toHaveLength(0);
  const t=setup();t.state.throwProfileRpc=true;const thrown=await edit(t,{counselorId:old,name:'변경',phone:null,email:null,expected:base});expect(thrown.status).toBeGreaterThanOrEqual(500);expect(JSON.stringify(thrown.data)).not.toContain('transport failure');
  // The response is lost after the commit: unconfirmed for the caller, and repeating the same request is harmless.
  const l=setup();l.state.loseProfileResponse=true;
  const lost=await edit(l,{counselorId:old,name:'저장됨',phone:'01011112222',email:null,expected:base});expect(lost.status).toBe(503);expect(lost.data.error).toBe('COUNSELOR_UPDATE_UNCONFIRMED');
  expect(l.state.tables.user_profiles.find(x=>x.user_id===old).display_name).toBe('저장됨');
  const again=await edit(l,{counselorId:old,name:'저장됨',phone:'01011112222',email:null,expected:base});expect(again.status).toBe(200);expect(l.state.tables.counselor_details).toHaveLength(1);
  // The function is not installed yet: closed, no fallback to separate table writes.
  const m=setup();m.state.missingProfileRpc=true;const closed=await edit(m,{counselorId:old,name:'변경',phone:'01011112222',email:null,expected:base});
  expect(closed.status).toBe(503);expect(closed.data.error).toBe('COUNSELOR_NOT_CONFIGURED');expect(m.state.tables.counselor_details).toHaveLength(0);expect(m.state.tables.user_profiles.find(x=>x.user_id===old).display_name).toBe('상담사');
  // A response that does not echo the request is not trusted.
  const w=setup(),origRpc=w.db.rpc;w.db.rpc=async(n,a)=>{const r=await origRpc.call(w.db,n,a);return n==='secondcareer_update_counselor_profile_v1'&&r.data?{...r,data:{...r.data,name:'다른 값'}}:r};
  const wrong=await edit(w,{counselorId:old,name:'변경',phone:null,email:null,expected:base});expect(wrong.status).toBe(503);expect(wrong.data.error).toBe('COUNSELOR_UPDATE_UNCONFIRMED');
});

test('the RPC receives the administrator and organization from the server, never from the request body',async()=>{
  const h=setup(),old=ids.counselor;
  const r=await edit(h,{counselorId:old,name:'수정',phone:'010-1111-2222',email:'A@B.CO',expected:{name:'상담사',phone:null,email:null}});expect(r.status).toBe(200);
  expect(h.state.profileCalls).toEqual([{p_actor:ids.admin,p_org:ids.org,p_counselor:old,p_name:'수정',p_phone:'01011112222',p_email:'a@b.co',p_expected_name:'상담사',p_expected_phone:null,p_expected_email:null}]);
  // The edit cannot reach a counselor of another organization or an account that is not a counselor, even through the RPC.
  h.state.tables.user_profiles.find(p=>p.user_id===ids.other).role='admin';
  expect((await edit(h,{counselorId:old,name:'타 조직',phone:null,email:null,expected:{name:'수정',phone:'01011112222',email:'a@b.co'}},ids.other)).status).toBe(403);
  expect(h.state.tables.user_profiles.find(p=>p.user_id===old).display_name).toBe('수정');
});

test('a deletion that lands first closes the edit: the status change and the edit exclude each other',async()=>{
  const h=setup();h.state.lifecycleEnabled=true;const old=ids.counselor,base={name:'상담사',phone:null,email:null};
  // Delete (through the real lifecycle PATCH), then an edit built from the list the administrator saw before.
  const stamp=(await list(h)).data.counselors.find(c=>c.id===old).updatedAt;
  const del=await h.call(handler(h),ids.admin,{counselorId:old,status:'deleted',expectedUpdatedAt:stamp,requestId:randomUUID()},'PATCH');expect(del.status).toBe(200);
  const late=await edit(h,{counselorId:old,name:'삭제 뒤 수정',phone:'01011112222',email:null,expected:base});
  expect(late.status).toBe(409);expect(late.data.error).toBe('COUNSELOR_NOT_EDITABLE');
  expect(h.state.tables.counselor_details).toHaveLength(0);expect(h.state.tables.user_profiles.find(p=>p.user_id===old).display_name).toBe('상담사');
  // The other order: an edit first, then a delete that was built from the older list is a normal status conflict only if the stamp moved; the edit never touches the stamp.
  const g=setup();g.state.lifecycleEnabled=true;const stamp2=(await list(g)).data.counselors.find(c=>c.id===old).updatedAt;
  expect((await edit(g,{counselorId:old,name:'먼저 수정',phone:null,email:null,expected:base})).status).toBe(200);
  const del2=await g.call(handler(g),ids.admin,{counselorId:old,status:'deleted',expectedUpdatedAt:stamp2,requestId:randomUUID()},'PATCH');expect(del2.status).toBe(200);
  expect(g.state.tables.user_profiles.find(p=>p.user_id===old)).toMatchObject({display_name:'먼저 수정',counselor_status:'deleted'});
});

test('a completion retry and later basic-information edits do not conflict, except a renamed account',async()=>{
  const h=setup(),b=input({phone:'01012345678'}),r=await issue(h,b);expect(r.status).toBe(201);
  const id=r.data.counselorId,crypto=await import('node:crypto');
  const args={request_id:b.requestId,new_user_id:id,new_internal_email:'sp-'+crypto.createHash('sha256').update('new_counselor').digest('hex')+'@accounts.example.invalid'};
  // Contact-only edit (also clearing it) keeps the stored result consistent for a repeated completion.
  expect((await edit(h,{counselorId:id,name:'합성 상담사',phone:'01099990000',email:'x@y.zz',expected:{name:'합성 상담사',phone:'01012345678',email:null}})).status).toBe(200);
  expect((await h.completeCounselorV2(args)).data).toMatchObject({counselorId:id,contactSaved:true});
  // First contact data of an account registered without any also leaves the completed request valid.
  const g=setup(),b2=input({loginId:'plain_account'}),r2=await issue(g,b2),id2=r2.data.counselorId;
  expect((await edit(g,{counselorId:id2,name:'합성 상담사',phone:'01077778888',email:null,expected:{name:'합성 상담사',phone:null,email:null}})).status).toBe(200);
  const args2={request_id:b2.requestId,new_user_id:id2,new_internal_email:'sp-'+crypto.createHash('sha256').update('plain_account').digest('hex')+'@accounts.example.invalid'};
  expect((await g.completeCounselorV2(args2)).data).toMatchObject({counselorId:id2,contactSaved:false});
  // Documented limit: after a rename a *repeated* completion of the same request reports a conflict. The server calls the RPC again only
  // inside the one issuing request, so this never happens through the API; the issuing client never retries on its own.
  expect((await edit(g,{counselorId:id2,name:'개명',phone:'01077778888',email:null,expected:{name:'합성 상담사',phone:'01077778888',email:null}})).status).toBe(200);
  expect((await g.completeCounselorV2(args2)).error).toBeTruthy();
  const dup=await issue(g,b2);expect(dup.status).toBe(409);expect(g.state.created).toHaveLength(1);// a repeated issue request never creates a second account
});

test('existing lifecycle PATCH and reissue PUT contracts are unchanged next to the profile edit',async()=>{
  const h=setup();h.state.lifecycleEnabled=true;
  const status=await h.call(handler(h),ids.admin,{counselorId:ids.counselor,status:'suspended',expectedUpdatedAt:'2026-01-01T00:00:00.000Z',requestId:randomUUID()},'PATCH');
  expect(status.status).toBe(200);expect(status.data.status).toBe('suspended');
  const mixed=await h.call(handler(h),ids.admin,{action:'status',counselorId:ids.counselor,status:'active',expectedUpdatedAt:'2026-01-01T00:00:00.000Z',requestId:randomUUID()},'PATCH');
  expect(mixed.status).toBe(400);
  h.state.lifecycleEnabled=false;
  const off=await h.call(handler(h),ids.admin,{counselorId:ids.counselor,status:'active',expectedUpdatedAt:'2026-01-01T00:00:00.000Z',requestId:randomUUID()},'PATCH');
  expect(off.status).toBe(503);expect(off.data.error).toBe('COUNSELOR_LIFECYCLE_DISABLED');
  const garbage=await h.call(handler(h),ids.admin,null,'PATCH');expect(garbage.status).toBe(503);
  // Editing does not need the lifecycle switch and does not change the status or its timestamp.
  const before=structuredClone(h.state.tables.user_profiles.find(p=>p.user_id===ids.counselor));
  expect((await edit(h,{counselorId:ids.counselor,name:'이름',phone:null,email:null,expected:{name:'상담사',phone:null,email:null}})).status).toBe(200);
  const after=h.state.tables.user_profiles.find(p=>p.user_id===ids.counselor);
  expect({...after,display_name:before.display_name}).toEqual(before);
});
