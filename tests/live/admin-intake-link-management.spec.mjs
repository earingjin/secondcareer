// STEP 3-C scoped assessment link management: server contract (mock protocol) and admin screen.
import {test,expect} from '@playwright/test';
import {modalOn,modalOnce} from './modal-dialog.mjs';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
import {endDateToExpiry,expiryToEndDate,sameCreation,instantKey} from '../../src/live/admin-intake-link-manager.js';

const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const apiPath='/functions/v1/secondcareer-admin-public-intake-links';
const baseUrl='https://secondcareer-fixture.vercel.app/intake';
const C1=randomUUID(),C2=randomUUID(),CF=randomUUID(),P1=randomUUID(),P1b=randomUUID(),P2=randomUUID(),PF=randomUUID();
const future=()=>new Date(Date.now()+86400_000*30).toISOString();

function fixture(){
  const h=harness(),t=h.state.tables;
  t.organizations[0].assessment_url=baseUrl;
  h.state.publicIntakeEnabled=true;h.state.publicIntakeAllowedOrigins=new URL(baseUrl).origin;
  t.client_companies.push({id:C1,organization_id:ids.org,name:'활성 고객사',status:'active'},{id:C2,organization_id:ids.org,name:'비활성 고객사',status:'inactive'},
    {id:CF,organization_id:'other-org',name:'다른 조직 고객사',status:'active'});
  t.client_projects.push({id:P1,organization_id:ids.org,company_id:C1,name:'활성 프로젝트',status:'active'},
    {id:P1b,organization_id:ids.org,company_id:C1,name:'중지 프로젝트',status:'inactive'},
    {id:P2,organization_id:ids.org,company_id:C2,name:'비활성 고객사 프로젝트',status:'active'},
    {id:PF,organization_id:'other-org',company_id:CF,name:'다른 조직 프로젝트',status:'active'});
  t.user_profiles.find(p=>p.user_id===ids.other).role='admin';
  return h;
}
const handler=h=>h.publicIntakeLinks.handleAdminPublicIntakeLinks;
const call=(h,token,method,{query='',body}={})=>h.call(handler(h),token,body,method,'https://fixture.invalid'+apiPath+query);
const manage=(h,token=ids.admin)=>call(h,token,'GET',{query:'?view=management'});
const create=(h,over={},token=ids.admin)=>call(h,token,'POST',{body:{linkId:randomUUID(),name:'신규 링크',phase:'pre',companyId:null,projectId:null,expiresAt:null,...over}});
const patch=(h,body,token=ids.admin)=>call(h,token,'PATCH',{body});
const rows=h=>h.state.tables.public_intake_links;
const row=(h,id)=>rows(h).find(r=>r.id===id);
function seed(h,over={}){
  const r={id:randomUUID(),organization_id:ids.org,name:'기존 링크',phase:'pre',company_id:null,project_id:null,enabled:false,expires_at:null,
    created_at:'2026-01-01T03:00:00Z',updated_at:'2026-01-01T03:00:00.000123+00:00',...over};
  rows(h).push(r);return r;
}

test('management read: scoped names, inactive targets, active candidates only, exact updatedAt, legacy GET unchanged',async()=>{
  const h=fixture();
  const pub=seed(h,{enabled:true}),comp=seed(h,{company_id:C1,name:'고객사 링크'}),proj=seed(h,{company_id:C1,project_id:P1b,name:'중지 프로젝트 링크'});
  const inactive=seed(h,{company_id:C2,project_id:P2,name:'비활성 대상 링크'}),post=seed(h,{phase:'post',name:'사후 링크'});
  seed(h,{organization_id:'other-org',company_id:CF,name:'타 조직 링크'});
  h.state.pageSize=2;
  const r=await manage(h);
  expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toBe('no-store');
  expect(r.data.baseUrl).toBe(baseUrl);expect(r.data.intakeEnabled).toBe(true);expect(typeof r.data.serverTime).toBe('string');
  expect(r.data.links).toHaveLength(5);
  const by=id=>r.data.links.find(l=>l.id===id);
  expect(by(pub.id)).toEqual({id:pub.id,name:'기존 링크',phase:'pre',companyId:null,projectId:null,enabled:true,expiresAt:null,createdAt:'2026-01-01T03:00:00Z',
    updatedAt:'2026-01-01T03:00:00.000123+00:00',companyName:null,companyActive:null,projectName:null,projectActive:null,projectEndDate:null});
  expect(by(proj.id)).toMatchObject({companyName:'활성 고객사',companyActive:true,projectName:'중지 프로젝트',projectActive:false});
  expect(by(inactive.id)).toMatchObject({companyName:'비활성 고객사',companyActive:false,projectName:'비활성 고객사 프로젝트',projectActive:true});
  expect(by(post.id)).toMatchObject({phase:'post',enabled:false});
  expect(r.data.companies).toEqual([{id:C1,name:'활성 고객사'}]);
  // 6-C6: the project period is added for the default validity/name (null when the row has no date).
  expect(r.data.projects).toEqual([{id:P1,companyId:C1,name:'활성 프로젝트',startDate:null,endDate:null}]);
  expect(JSON.stringify(r.data)).not.toMatch(/다른 조직|타 조직|organization_id|token/);
  expect(by(comp.id).companyActive).toBe(true);
  expect(h.state.reads.filter(x=>x.table==='public_intake_links'&&x.columns?.includes('phase')).every(x=>x.filters.some(([k,v])=>k==='organization_id'&&v===ids.org))).toBe(true);
  // The legacy no-query response still lists only the organization-wide pre-assessment link.
  h.state.pageSize=Infinity;
  const legacy=await call(h,ids.admin,'GET');
  expect(legacy.data.links.map(l=>l.id)).toEqual([pub.id]);
  expect(Object.keys(legacy.data.links[0]).sort()).toEqual(['createdAt','enabled','expiresAt','id']);
  for(const query of ['?view=other','?view=management&x=1','?view=management&view=management']){
    expect((await call(h,ids.admin,'GET',{query})).data).toEqual({error:'INVALID_REQUEST'});
  }
  // A foreign administrator sees only their own organization's rows.
  h.state.tables.organizations.push({id:'other-org',assessment_url:baseUrl});
  expect((await manage(h,ids.other)).data.links.map(l=>l.name)).toEqual(['타 조직 링크']);
  h.state.failReadsOf='client_projects';
  expect((await manage(h)).data).toEqual({error:'QUERY_FAILED'});
});

test('creates public, company and project links disabled; organization comes from the session',async()=>{
  const h=fixture();
  const cases=[{name:'공용',phase:'pre'},{name:'고객사',phase:'pre',companyId:C1},{name:'프로젝트',phase:'pre',companyId:C1,projectId:P1},
    {name:'사후 공용',phase:'post'},{name:'사후 프로젝트',phase:'post',companyId:C1,projectId:P1}];
  for(const c of cases){
    const r=await create(h,c);
    expect(r.status).toBe(201);
    expect(r.data.link).toMatchObject({name:c.name,phase:c.phase,companyId:c.companyId??null,projectId:c.projectId??null,enabled:false,expiresAt:null});
    expect(row(h,r.data.link.id)).toMatchObject({organization_id:ids.org,enabled:false});
  }
  expect(rows(h)).toHaveLength(5);
  const expiry=future();
  expect((await create(h,{expiresAt:expiry})).data.link.expiresAt).toBe(expiry);
  // Writes are inserts of the allowed columns only.
  expect(h.state.linkWrites.every(w=>w.operation==='insert')).toBe(true);
  expect(Object.keys(h.state.linkWrites[0].row).sort()).toEqual(['company_id','created_at','enabled','expires_at','id','name','organization_id','phase','project_id','updated_at']);
});

test('rejects invalid shapes, names, scopes, expiry, foreign and inactive targets and non-admins',async()=>{
  const h=fixture();
  const bad=async(over,status,error)=>{const r=await create(h,over);expect(r.status,JSON.stringify(over)).toBe(status);expect(r.data).toEqual({error})};
  for(const name of ['',' 앞공백','뒷공백 ','제어\u0007문자','줄\n바꿈','가'.repeat(201),null,7])await bad({name},400,'INVALID_REQUEST');
  expect((await create(h,{name:'가'.repeat(200)})).status).toBe(201);
  await bad({phase:'other'},400,'INVALID_REQUEST');
  await bad({linkId:'not-a-uuid'},400,'INVALID_REQUEST');
  await bad({linkId:'00000000-0000-1000-8000-000000000000'},400,'INVALID_REQUEST');
  await bad({projectId:P1},400,'INVALID_REQUEST');
  // Post-assessment links are organization-wide or project-scoped; company-only is refused.
  await bad({phase:'post',companyId:C1},400,'INVALID_REQUEST');
  expect(rows(h).filter(r=>r.phase==='post'&&r.project_id===null&&r.company_id!==null)).toHaveLength(0);
  await bad({companyId:'x'},400,'INVALID_REQUEST');
  await bad({expiresAt:'tomorrow'},400,'INVALID_REQUEST');
  await bad({expiresAt:'2000-01-01T00:00:00Z'},400,'INVALID_EXPIRY');
  await bad({companyId:C2},400,'INVALID_TARGET');
  await bad({companyId:CF},400,'INVALID_TARGET');
  await bad({companyId:randomUUID()},400,'INVALID_TARGET');
  await bad({companyId:C1,projectId:P1b},400,'INVALID_TARGET');
  await bad({companyId:C1,projectId:P2},400,'INVALID_TARGET');
  await bad({companyId:C1,projectId:PF},400,'INVALID_TARGET');
  const full={linkId:randomUUID(),name:'x',phase:'pre',companyId:null,projectId:null,expiresAt:null};
  for(const body of [{...full,organizationId:ids.org},{...full,enabled:true},{...full,organization_id:'other-org'},{name:'x'}]){
    expect((await call(h,ids.admin,'POST',{body})).data).toEqual({error:'INVALID_REQUEST'});
  }
  expect(rows(h)).toHaveLength(1);
  for(const [token,status] of [[null,401],['invalid',401],[ids.counselor,403],[ids.participant,403]]){
    expect((await create(h,{},token)).status).toBe(status);
    expect((await patch(h,{linkId:randomUUID(),expectedUpdatedAt:'2026-01-01T00:00:00Z',name:'x'},token)).status).toBe(status);
  }
  expect((await call(h,ids.admin,'DELETE')).status).toBe(405);
  expect(rows(h)).toHaveLength(1);
});

test('lost-response retries are idempotent; same ID with other content or in another organization conflicts without disclosure',async()=>{
  const h=fixture();
  const body={linkId:randomUUID(),name:'재시도',phase:'pre',companyId:C1,projectId:P1,expiresAt:future()};
  const first=await call(h,ids.admin,'POST',{body});expect(first.status).toBe(201);
  const again=await call(h,ids.admin,'POST',{body});
  expect(again.status).toBe(200);expect(again.data).toEqual(first.data);expect(rows(h)).toHaveLength(1);
  // The stored row is reported even after it was enabled; the retry never rewrites it.
  row(h,body.linkId).enabled=true;
  expect((await call(h,ids.admin,'POST',{body})).data.link.enabled).toBe(true);
  for(const over of [{name:'다른 이름'},{companyId:null,projectId:null},{phase:'post'},{expiresAt:null}]){
    const r=await call(h,ids.admin,'POST',{body:{...body,...over}});
    expect(r.status).toBe(409);expect(r.data).toEqual({error:'LINK_CONFLICT'});
  }
  h.state.tables.organizations.push({id:'other-org',assessment_url:baseUrl});
  const foreign=await call(h,ids.other,'POST',{body:{...body,companyId:null,projectId:null}});
  expect(foreign.status).toBe(409);expect(foreign.data).toEqual({error:'LINK_CONFLICT'});
  expect(JSON.stringify(foreign.data)).not.toContain('재시도');
  expect(rows(h)).toHaveLength(1);
  // Response lost after the database stored the row: 503, then the same request confirms it.
  const lost={...body,linkId:randomUUID(),name:'유실'};
  h.state.failLinkInsert=true;
  const unknown=await call(h,ids.admin,'POST',{body:lost});
  expect(unknown.status).toBe(503);expect(unknown.data).toEqual({error:'LINK_OUTCOME_UNKNOWN'});
  h.state.failLinkInsert=false;
  const confirmed=await call(h,ids.admin,'POST',{body:lost});
  expect(confirmed.status).toBe(200);expect(rows(h).filter(r=>r.id===lost.linkId)).toHaveLength(1);
});

test('updates only name, enabled and expiry with exact timestamp conflict checks; scope and delete are refused',async()=>{
  const h=fixture();
  const link=seed(h,{expires_at:'2031-05-06T07:08:09.123Z'});
  const stale=link.updated_at;
  const renamed=await patch(h,{linkId:link.id,expectedUpdatedAt:stale,name:'새 이름'});
  expect(renamed.status).toBe(200);
  expect(renamed.data.link).toMatchObject({name:'새 이름',enabled:false,expiresAt:'2031-05-06T07:08:09.123Z'});
  expect(renamed.data.link.updatedAt).not.toBe(stale);
  expect(renamed.data.link.updatedAt).toMatch(/\.\d{6}\+00:00$/);
  // Only the requested column is written; an arbitrary stored expiry is left alone.
  expect(h.state.linkWrites.at(-1).update).toEqual({name:'새 이름'});
  const conflict=await patch(h,{linkId:link.id,expectedUpdatedAt:stale,name:'늦은 변경'});
  expect(conflict.status).toBe(409);expect(conflict.data).toEqual({error:'LINK_CONFLICT'});
  expect(row(h,link.id).name).toBe('새 이름');
  // A one-microsecond difference is a different version.
  const near=renamed.data.link.updatedAt.replace(/(\d)\+00:00$/,d=>String((Number(d[0])+1)%10)+'+00:00');
  expect((await patch(h,{linkId:link.id,expectedUpdatedAt:near,name:'x'})).status).toBe(409);
  const token=()=>row(h,link.id).updated_at;
  expect((await patch(h,{linkId:link.id,expectedUpdatedAt:token(),enabled:true})).data.link.enabled).toBe(true);
  expect((await patch(h,{linkId:link.id,expectedUpdatedAt:token(),enabled:false,expiresAt:null,name:'끝'})).data.link)
    .toMatchObject({enabled:false,expiresAt:null,name:'끝'});
  for(const extra of [{companyId:C1},{projectId:P1},{phase:'post'},{organizationId:ids.org},{organization_id:'other-org'},{id:randomUUID()},{createdAt:'2020-01-01T00:00:00Z'}]){
    const r=await patch(h,{linkId:link.id,expectedUpdatedAt:token(),name:'변경',...extra});
    expect(r.data,JSON.stringify(extra)).toEqual({error:'INVALID_REQUEST'});
  }
  for(const body of [{linkId:link.id,expectedUpdatedAt:token()},{linkId:link.id,name:'x'},{expectedUpdatedAt:token(),name:'x'},
    {linkId:link.id,expectedUpdatedAt:'bad',name:'x'},{linkId:link.id,expectedUpdatedAt:token(),enabled:'yes'},{linkId:link.id,expectedUpdatedAt:token(),name:' x'}]){
    expect((await patch(h,body)).data).toEqual({error:'INVALID_REQUEST'});
  }
  expect(row(h,link.id)).toMatchObject({organization_id:ids.org,phase:'pre',company_id:null,project_id:null,name:'끝'});
  expect((await call(h,ids.admin,'DELETE',{body:{linkId:link.id}})).status).toBe(405);
  expect(rows(h)).toHaveLength(1);
  // Another organization's link looks absent and stays unchanged.
  const foreign=seed(h,{organization_id:'other-org'});
  const r=await patch(h,{linkId:foreign.id,expectedUpdatedAt:foreign.updated_at,name:'침범'});
  expect(r.status).toBe(404);expect(r.data).toEqual({error:'NOT_FOUND'});expect(foreign.name).toBe('기존 링크');
  expect((await patch(h,{linkId:randomUUID(),expectedUpdatedAt:stale,name:'x'})).status).toBe(404);
  h.state.failLinkUpdate=true;
  expect((await patch(h,{linkId:link.id,expectedUpdatedAt:token(),name:'실패'})).data).toEqual({error:'LINK_OUTCOME_UNKNOWN'});
});

test('server compares expiry instants exactly: other zone is the same, another microsecond is not',async()=>{
  const h=fixture();
  const stored='2099-03-15T15:00:00.123456+00:00';
  const link=seed(h,{expires_at:stored});
  const token=()=>row(h,link.id).updated_at;
  // Same instant in another notation counts as unchanged, so a rename may carry it (past or not).
  const past=seed(h,{expires_at:'2020-01-01T00:00:00.000500+00:00'});
  expect((await patch(h,{linkId:past.id,expectedUpdatedAt:past.updated_at,name:'이름만',expiresAt:'2020-01-01T09:00:00.000500+09:00'})).status).toBe(200);
  // One microsecond later is a real change, and a past time cannot be newly set.
  const again=await patch(h,{linkId:past.id,expectedUpdatedAt:row(h,past.id).updated_at,expiresAt:'2020-01-01T00:00:00.000501+00:00'});
  expect(again.status).toBe(400);expect(again.data).toEqual({error:'INVALID_EXPIRY'});
  expect((await patch(h,{linkId:link.id,expectedUpdatedAt:token(),name:'동일 시각',expiresAt:'2099-03-16T00:00:00.123456+09:00'})).status).toBe(200);
  expect(h.state.linkWrites.at(-1).update).toEqual({name:'동일 시각',expires_at:'2099-03-16T00:00:00.123456+09:00'});
  // Creation retry: the stored row only matches the same instant.
  const body={linkId:randomUUID(),name:'정밀도',phase:'pre',companyId:null,projectId:null,expiresAt:'2099-03-15T15:00:00.123Z'};
  expect((await call(h,ids.admin,'POST',{body})).status).toBe(201);
  row(h,body.linkId).expires_at='2099-03-16T00:00:00.123000+09:00';
  expect((await call(h,ids.admin,'POST',{body})).status).toBe(200);
  row(h,body.linkId).expires_at='2099-03-15T15:00:00.123456+00:00';
  const conflict=await call(h,ids.admin,'POST',{body});
  expect(conflict.status).toBe(409);expect(conflict.data).toEqual({error:'LINK_CONFLICT'});
});

test('activation rechecks expiry and active targets; inactive targets and expired links stay manageable; post links activate only when the server is ready',async()=>{
  const h=fixture();
  const token=l=>row(h,l.id).updated_at;
  const expired=seed(h,{expires_at:'2020-01-01T00:00:00Z'});
  let r=await patch(h,{linkId:expired.id,expectedUpdatedAt:token(expired),enabled:true});
  expect(r.status).toBe(400);expect(r.data).toEqual({error:'INVALID_EXPIRY'});expect(row(h,expired.id).enabled).toBe(false);
  // A past expiry cannot be newly set, but setting a valid one together with activation is allowed.
  expect((await patch(h,{linkId:expired.id,expectedUpdatedAt:token(expired),expiresAt:'2020-02-02T00:00:00Z'})).data).toEqual({error:'INVALID_EXPIRY'});
  r=await patch(h,{linkId:expired.id,expectedUpdatedAt:token(expired),enabled:true,expiresAt:null});
  expect(r.data.link).toMatchObject({enabled:true,expiresAt:null});
  // The unchanged stored past time is accepted on rename.
  const old=seed(h,{expires_at:'2020-01-01T00:00:00Z'});
  expect((await patch(h,{linkId:old.id,expectedUpdatedAt:token(old),name:'이름만',expiresAt:'2020-01-01T00:00:00Z'})).status).toBe(200);
  // Inactive linked company or project blocks activation only.
  const dead=seed(h,{company_id:C2,project_id:P2}),stoppedProject=seed(h,{company_id:C1,project_id:P1b});
  for(const l of [dead,stoppedProject]){
    r=await patch(h,{linkId:l.id,expectedUpdatedAt:token(l),enabled:true});
    expect(r.data).toEqual({error:'INVALID_TARGET'});expect(row(h,l.id).enabled).toBe(false);
    expect((await patch(h,{linkId:l.id,expectedUpdatedAt:token(l),name:'비활성 대상 이름 변경'})).status).toBe(200);
  }
  const enabledDead=seed(h,{company_id:C2,enabled:true});
  expect((await patch(h,{linkId:enabledDead.id,expectedUpdatedAt:token(enabledDead),enabled:false})).data.link.enabled).toBe(false);
  // Foreign company recorded on a link is never accepted as active for this organization.
  const mixed=seed(h,{company_id:CF});
  expect((await patch(h,{linkId:mixed.id,expectedUpdatedAt:token(mixed),enabled:true})).data).toEqual({error:'INVALID_TARGET'});
  // Post links: activation follows the server's own readiness (post switch on AND matching secret of 16+ characters).
  const post=seed(h,{phase:'post'});
  const notReady=async()=>{
    const r=await patch(h,{linkId:post.id,expectedUpdatedAt:token(post),enabled:true});
    expect(r.status).toBe(503);expect(r.data).toEqual({error:'POST_NOT_CONFIGURED'});expect(row(h,post.id).enabled).toBe(false);
  };
  await notReady();                                                   // nothing configured
  h.state.postLinkEnabled=true;await notReady();                      // switch on, no secret
  h.state.postMatchPepper='short-secret';await notReady();            // secret too short
  h.state.postLinkEnabled=false;h.state.postMatchPepper='p'.repeat(24);await notReady();   // secret set, switch off
  // Renaming and changing the expiry never depend on readiness.
  expect((await patch(h,{linkId:post.id,expectedUpdatedAt:token(post),name:'사후 이름',expiresAt:future()})).status).toBe(200);
  // Ready: the same checks as for a pre link still apply (expired time, inactive or foreign target) and nothing is written on refusal.
  h.state.postLinkEnabled=true;
  const postPast=seed(h,{phase:'post',expires_at:'2020-01-01T00:00:00Z'});
  expect((await patch(h,{linkId:postPast.id,expectedUpdatedAt:token(postPast),enabled:true})).data).toEqual({error:'INVALID_EXPIRY'});
  const postDead=seed(h,{phase:'post',company_id:C2,project_id:P2}),postStopped=seed(h,{phase:'post',company_id:C1,project_id:P1b}),postForeign=seed(h,{phase:'post',company_id:CF});
  for(const l of [postDead,postStopped,postForeign]){
    expect((await patch(h,{linkId:l.id,expectedUpdatedAt:token(l),enabled:true})).data).toEqual({error:'INVALID_TARGET'});
    expect(row(h,l.id).enabled).toBe(false);
  }
  r=await patch(h,{linkId:post.id,expectedUpdatedAt:token(post),enabled:true});
  expect(r.status).toBe(200);expect(r.data.link).toMatchObject({phase:'post',enabled:true});expect(row(h,post.id).enabled).toBe(true);
  // Other post links are not activated by this one (no bulk activation), and a stale token is still a conflict.
  expect(rows(h).filter(l=>l.phase==='post'&&l.enabled).map(l=>l.id)).toEqual([post.id]);
  expect((await patch(h,{linkId:post.id,expectedUpdatedAt:'2020-01-01T00:00:00.000000+00:00',enabled:false})).data).toEqual({error:'LINK_CONFLICT'});
  // Deactivation always works, also when the server is no longer ready.
  h.state.postLinkEnabled=false;
  expect((await patch(h,{linkId:post.id,expectedUpdatedAt:token(post),enabled:false})).status).toBe(200);
  // The management read reports readiness without ever returning the secret (separate organization data: the rows above include a foreign-company row on purpose).
  const h2=fixture();seed(h2,{phase:'post',enabled:true});h2.state.postMatchPepper='p'.repeat(24);
  for(const [on,expected] of [[false,false],[true,true]]){
    h2.state.postLinkEnabled=on;const view=await manage(h2);
    expect(view.status).toBe(200);expect(view.data.postIntakeReady).toBe(expected);expect(JSON.stringify(view.data)).not.toContain('p'.repeat(24));
    expect(view.data.links.find(l=>l.phase==='post')).toMatchObject({enabled:true});
  }
  h2.state.postMatchPepper='';expect((await manage(h2)).data.postIntakeReady).toBe(false);
  // Authorization is unchanged: a counselor cannot activate a post link.
  expect((await patch(h,{linkId:post.id,expectedUpdatedAt:token(post),enabled:true},ids.counselor)).status).toBe(403);
  expect(row(h,post.id).enabled).toBe(false);
});

test('creation content check compares instants across time-zone notation and microsecond precision',()=>{
  const body={name:'a',phase:'pre',companyId:null,projectId:null,expiresAt:'2099-03-15T15:00:00.123Z'};
  const link={name:'a',phase:'pre',companyId:null,projectId:null,expiresAt:'2099-03-16T00:00:00.123456+09:00'};
  // Same millisecond but a different microsecond is a different instant; a different zone for the same instant is not.
  expect(sameCreation(link,body)).toBe(false);
  expect(sameCreation({...link,expiresAt:'2099-03-16T00:00:00.123000+09:00'},body)).toBe(true);
  expect(sameCreation({...link,expiresAt:'2099-03-15T15:00:00.123000+00:00'},body)).toBe(true);
  expect(sameCreation({...link,expiresAt:'2099-03-15T15:00:00.123001+00:00'},body)).toBe(false);
  expect(sameCreation({...link,expiresAt:'2099-03-15T15:00:00.12300+00:00'},body)).toBe(true);
  expect(sameCreation({...link,expiresAt:'2099-03-15T15:00:00+00:00'},{...body,expiresAt:'2099-03-15T15:00:00.000Z'})).toBe(true);
  expect(instantKey('2099-03-15T15:00:00.123456Z')).not.toBe(instantKey('2099-03-15T15:00:00.123457Z'));
  expect(instantKey('2099-03-15T15:00:00.1Z')).toBe(instantKey('2099-03-16T00:00:00.100000+09:00'));
  expect(instantKey('bad')).toBeNull();
  expect(sameCreation({...link,expiresAt:'2099-03-15T15:00:00.124Z'},body)).toBe(false);
  expect(sameCreation({...link,expiresAt:null},body)).toBe(false);
  expect(sameCreation({...link,expiresAt:null},{...body,expiresAt:null})).toBe(true);
  for(const over of [{name:'b'},{phase:'post'},{companyId:C1},{projectId:P1}])expect(sameCreation({...link,...over},body)).toBe(false);
});

test('KST end dates become the next day 00:00 (exclusive) and arbitrary expiries are not mistaken for dates',()=>{
  expect(endDateToExpiry('2027-03-15')).toBe('2027-03-15T15:00:00.000Z');
  expect(endDateToExpiry('2027-12-31')).toBe('2027-12-31T15:00:00.000Z');
  expect(endDateToExpiry('2028-02-29')).toBe('2028-02-29T15:00:00.000Z');
  for(const bad of ['2027-02-30','2027-13-01','27-03-15','','2027-3-5',null,'1999-12-31'])expect(endDateToExpiry(bad)).toBeNull();
  expect(expiryToEndDate('2027-03-15T15:00:00.000Z')).toBe('2027-03-15');
  expect(expiryToEndDate('2027-03-15T15:00:01Z')).toBeNull();
  expect(expiryToEndDate('2027-03-15T14:59:59.999Z')).toBeNull();
});

test.describe('link management screen',()=>{
  let server;
  test.beforeAll(async()=>{server=await serve('src')});
  test.afterAll(async()=>{await server.close()});
  const settings=page=>page.locator('[data-intake-settings]');
  const dashboard=page=>page.locator('[data-intake-dashboard]');
  async function open(page,h,options={}){
    const calls=[];
    await page.addInitScript(()=>{Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{if(window.rejectClipboard)throw Error('fixture');window.copiedLink=value}}})});
    await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
    await page.route('**/functions/v1/**',async route=>{
      const request=route.request(),url=new URL(request.url()),body=request.postDataJSON(),token=request.headers().authorization?.replace(/^Bearer /,'');
      const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'};
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
      calls.push({method:request.method(),path:url.pathname,search:url.search,body});
      let result;
      if(url.pathname.endsWith('/secondcareer-login')){
        const user=h.signIn(body.loginId,body.password);
        result=user?{status:200,data:{access_token:user.id,refresh_token:'refresh-'+user.id,expires_in:3600}}:{status:401,data:{error:'FIXTURE'}};
      }else if(url.pathname===apiPath){
        result=options.override?await options.override(request,url,body):null;
        result??=await h.call(handler(h),token,body,request.method(),'https://fixture.invalid'+apiPath+url.search);
      }else{
        const map=[['/secondcareer-account',h.account.handleAccount],['/secondcareer-admin-progress',h.progress.handleAdminProgress],
          ['/secondcareer-admin-directory',h.directory.handleAdminDirectory],['/secondcareer-admin-companies',h.companies.handleAdminCompanies],['/secondcareer-assessment',h.assessment]];
        const fn=map.find(([suffix])=>url.pathname.endsWith(suffix))?.[1];
        result=fn?await h.call(fn,token,body,request.method(),url.href):{status:404,data:{error:'FIXTURE_NOT_FOUND'}};
      }
      await route.fulfill({status:result.status,headers,json:result.data});
    });
    await page.route('**/auth/v1/logout',route=>route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}}));
    await page.goto(server.url);
    await page.locator('#lg-id').fill('admin01');await page.locator('#lg-pw').fill('Fixture-password-123!');
    await page.getByRole('button',{name:'로그인',exact:true}).click();
    await page.getByRole('link',{name:'진단 링크 관리',exact:true}).click();
    // The management screen opens on the link list (pre tab), not on a creation form.
    await expect(settings(page).locator('[data-intake-tab="pre"]')).toBeVisible();
    return calls;
  }
  const mutations=calls=>calls.filter(c=>c.path===apiPath&&c.method!=='GET');
  const posts=calls=>mutations(calls).filter(c=>c.method==='POST');
  // 6-C6: the list opens on "in use" links; tests that manage disabled or expired links switch to "all".
  const showAll=page=>settings(page).locator('[data-intake-filter-status="all"]').click();
  const acceptConfirms=page=>{const asked=[];modalOn(page,d=>{asked.push(d.message());d.accept()});return asked};
  // Navigation helpers: tab -> "새 링크 만들기" -> create screen; list row -> "상세 관리" -> detail screen.
  const tabButton=(page,key)=>settings(page).locator(`[data-intake-tab="${key}"]`);
  async function newLink(page,tab='pre'){
    if(tab==='post')await tabButton(page,'post').click();
    await settings(page).locator('[data-intake-new-link]').click();
    const form=settings(page).locator('[data-intake-create]');
    await expect(form).toBeVisible();
    return form;
  }
  const linkRow=(page,id)=>settings(page).locator(`[data-intake-link="${id}"]`);
  async function openDetail(page,id){
    await linkRow(page,id).locator('[data-intake-detail-open]').click();
    const detail=settings(page).locator(`[data-intake-detail][data-intake-link="${id}"]`);
    await expect(detail).toBeVisible();
    return detail;
  }
  const backToList=async page=>{await settings(page).locator('[data-intake-back]').click();await expect(settings(page).locator('[data-intake-new-link]')).toBeVisible()};

  test('opens on the link list with pre/post tabs; links are split by type; "새 링크 만들기" follows the tab and cancel keeps the list state',async({page})=>{
    const h=fixture();
    const pre=seed(h,{name:'사전 링크',enabled:true}),post=seed(h,{name:'사후 링크',phase:'post'});
    await open(page,h);
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    await expect(tabButton(page,'pre')).toHaveAttribute('aria-pressed','true');
    await expect(tabButton(page,'post')).toHaveAttribute('aria-pressed','false');
    await expect(tabButton(page,'pre')).toHaveText('사전진단 링크 1');
    await expect(tabButton(page,'post')).toHaveText('사후진단 링크 1');
    const list=settings(page).locator('[data-manager-list]');
    await expect(list).toContainText('사전 링크');await expect(list).not.toContainText('사후 링크');
    // Row essentials: name, scope/target, status, validity, direct copy and detail.
    const row1=linkRow(page,pre.id);
    await expect(row1).toContainText('접수 가능');await expect(row1).toContainText('공용 (조직 전체)');await expect(row1).toContainText('무기한');
    await expect(row1.getByRole('button',{name:'링크 복사'})).toBeVisible();
    await expect(row1.getByRole('button',{name:'상세 관리'})).toBeVisible();
    // Edit/toggle/open are no longer repeated on every row.
    await expect(list.locator('[data-intake-toggle],[data-intake-edit],[data-intake-open],[data-intake-url]')).toHaveCount(0);
    await tabButton(page,'post').click();
    await expect(tabButton(page,'post')).toHaveAttribute('aria-pressed','true');
    // The default filter shows links in use only; the post link is disabled, so look at "전체".
    await expect(list).not.toContainText('사전 링크');await expect(list).toContainText('조건에 맞는 링크가 없습니다');
    await showAll(page);
    await expect(list).toContainText('사후 링크');await expect(list).not.toContainText('사전 링크');
    // The post row is disabled: no copy, and the activation blocker is explained in the row.
    await expect(linkRow(page,post.id).locator('[data-intake-copy]')).toHaveCount(0);
    await expect(linkRow(page,post.id).locator('[data-post-activation-note]')).toContainText('서버에서 확인되지 않아');
    // Search/filter state survives a trip into the create screen and back (cancel without input asks nothing).
    await settings(page).locator('[data-intake-filters]').getByLabel('검색').fill('사후');
    const form=await newLink(page,'post');
    await expect(form.getByRole('heading',{name:'새 사후진단 링크 만들기'})).toBeVisible();
    await expect(settings(page).locator('[data-intake-tab]')).toHaveCount(0);
    await form.getByRole('button',{name:'취소'}).click();
    await expect(tabButton(page,'post')).toHaveAttribute('aria-pressed','true');
    await expect(settings(page).locator('[data-intake-filters]').getByLabel('검색')).toHaveValue('사후');
    await expect(settings(page).locator('[data-intake-filter-status="all"]')).toHaveAttribute('aria-pressed','true');
    await expect(list).toContainText('사후 링크');
    // The pre tab creates a pre link (no type selector anywhere).
    await tabButton(page,'pre').click();
    const preForm=await newLink(page,'pre');
    await expect(preForm.getByRole('heading',{name:'새 사전진단 링크 만들기'})).toBeVisible();
    await expect(preForm.getByLabel('진단 유형')).toHaveCount(0);
    await expect(preForm.getByLabel('연결 대상')).toHaveValue('project');
  });

  test('creates scoped pre links with KST end dates; company change clears the project; the new link is created disabled and is shown on a confirmation screen',async({page})=>{
    const h=fixture(),calls=await open(page,h);
    const form=await newLink(page);
    await form.getByLabel('링크 이름').fill('  프로젝트 공지  ');
    await form.getByLabel('연결 대상').selectOption('project');
    await form.getByLabel('고객사').selectOption(C1);
    await expect(form.getByLabel('프로젝트')).toBeEnabled();
    await expect(form.getByLabel('프로젝트').locator('option')).toHaveText(['프로젝트 선택','활성 프로젝트']);
    await expect(form.getByLabel('고객사').locator('option')).toHaveText(['고객사 선택','활성 고객사']);
    await form.getByLabel('프로젝트').selectOption(P1);
    await form.getByLabel('유효기간').selectOption('date');
    await form.getByLabel('종료일').fill('2099-03-15');
    await form.getByLabel('고객사').selectOption('');
    await expect(form.getByLabel('프로젝트')).toBeDisabled();
    await expect(form.getByLabel('프로젝트')).toHaveValue('');
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).getByRole('status')).toContainText('고객사를 선택');
    expect(mutations(calls)).toHaveLength(0);
    await form.getByLabel('고객사').selectOption(C1);await form.getByLabel('프로젝트').selectOption(P1);
    await form.getByRole('button',{name:'링크 생성'}).click();
    // Confirmation screen: name, type, scope, validity and state; nothing is activated on its own.
    const done=settings(page).locator('[data-intake-new]');
    await expect(done).toBeVisible();
    await expect(settings(page).getByRole('heading',{name:'링크를 만들었습니다'})).toBeVisible();
    await expect(done).toContainText('프로젝트 공지');
    await expect(done).toContainText('사전진단');
    await expect(done).toContainText('프로젝트별 · 활성 고객사 / 활성 프로젝트');
    await expect(done).toContainText('2099');
    await expect(done).toContainText('비활성');
    await expect(done.locator('[data-intake-copy],[data-intake-open],[data-intake-url]')).toHaveCount(0);
    await expect(done.getByRole('button',{name:'활성화하고 사용하기'})).toBeEnabled();
    await expect(done.getByRole('button',{name:'상세 관리'})).toBeVisible();
    await expect(done.getByRole('button',{name:'목록으로 돌아가기'})).toBeVisible();
    const [sent]=mutations(calls);
    expect(sent.method).toBe('POST');
    expect(sent.body).toEqual({linkId:expect.stringMatching(/^[0-9a-f-]{36}$/),name:'프로젝트 공지',phase:'pre',companyId:C1,projectId:P1,expiresAt:'2099-03-15T15:00:00.000Z'});
    expect(row(h,sent.body.linkId)).toMatchObject({enabled:false,expires_at:'2099-03-15T15:00:00.000Z'});
    // The list is reloaded once (no extra dashboard-only read); no activation request is ever sent by creating.
    expect(calls.filter(c=>c.path===apiPath&&c.method==='GET')).toHaveLength(2);
    expect(mutations(calls)).toHaveLength(1);
    // Back on the list the new link stays pinned although the default filter shows links in use only.
    await done.getByRole('button',{name:'목록으로 돌아가기'}).click();
    const pinned=settings(page).locator('[data-intake-new]');
    await expect(pinned).toContainText('프로젝트 공지');await expect(pinned).toContainText('방금 만든 링크');
    await expect(pinned.locator('[data-intake-copy]')).toHaveCount(0);
    // Company-wide and organization-wide pre links keep working.
    const form2=await newLink(page);
    await form2.getByLabel('연결 대상').selectOption('company');
    await form2.getByLabel('고객사').selectOption(C1);
    await expect(form2.getByLabel('프로젝트')).toHaveCount(0);
    await form2.getByLabel('링크 이름').fill('고객사 공지');
    await form2.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).locator('[data-intake-new]')).toContainText('고객사별 · 활성 고객사');
    expect(posts(calls).at(-1).body).toMatchObject({name:'고객사 공지',phase:'pre',companyId:C1,projectId:null});
    await backToList(page);
    const form3=await newLink(page);
    await form3.getByLabel('연결 대상').selectOption('public');
    await expect(form3.getByLabel('고객사')).toHaveCount(0);
    await form3.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).locator('[data-intake-new]')).toContainText('공용 (조직 전체)');
    expect(posts(calls).at(-1).body).toMatchObject({phase:'pre',companyId:null,projectId:null});
  });

  test('post tab: organization-wide link by default (no company/project, guidance shown); project restriction only under 추가 설정; activation is explicit and follows server readiness',async({page})=>{
    const h=fixture(),calls=await open(page,h);
    const form=await newLink(page,'post');
    await expect(form.locator('[data-intake-post-guide]')).toHaveText('사후진단은 사전진단 때 입력한 이름·휴대전화번호·생년월일을 기반으로 기존 참여자와 자동 연결됩니다. 고객사와 프로젝트를 별도로 지정하지 않아도 됩니다.');
    await expect(form.getByLabel('연결 범위')).toHaveValue('조직 전체');
    await expect(form.getByLabel('고객사',{exact:true})).toHaveCount(0);
    await expect(form.getByLabel('프로젝트',{exact:true})).toHaveCount(0);
    await expect(form.getByLabel('진단 유형')).toHaveCount(0);
    await expect(form.getByLabel('링크 이름')).toHaveValue(/^\d{4} 공용 사후진단$/);
    await expect(form.getByLabel('유효기간')).toHaveValue('none');
    // The extra setting is closed by default; opening it and restricting reveals company and project.
    await expect(form.locator('[data-intake-extra]')).not.toHaveAttribute('open','');
    await form.locator('[data-intake-extra] summary').click();
    await expect(form.getByLabel('특정 프로젝트로 접수 범위 제한')).not.toBeChecked();
    // Checking the box is what reveals the pickers (not merely opening the section).
    await expect(form.getByLabel('고객사',{exact:true})).toHaveCount(0);
    await form.getByLabel('특정 프로젝트로 접수 범위 제한').check();
    await expect(form.getByLabel('고객사',{exact:true})).toBeVisible();
    await expect(form.getByLabel('프로젝트',{exact:true})).toBeDisabled();
    expect(mutations(calls)).toHaveLength(0);
    modalOnce(page,d=>d.accept());
    await form.getByRole('button',{name:'취소'}).click();
  });

  test('post tab (continued): public creation, restricted creation, explicit activation',async({page})=>{
    const h=fixture(),calls=await open(page,h);
    let form=await newLink(page,'post');
    await form.getByLabel('링크 이름').fill('사후 공용');
    await form.getByRole('button',{name:'링크 생성'}).click();
    const done=settings(page).locator('[data-intake-new]');
    await expect(done).toContainText('사후 공용');await expect(done).toContainText('사후진단');
    await expect(done).toContainText('공용 (조직 전체)');await expect(done).toContainText('비활성');
    const [sent]=mutations(calls);
    expect(sent.body).toMatchObject({name:'사후 공용',phase:'post',companyId:null,projectId:null});
    const postId=sent.body.linkId;
    expect(row(h,postId)).toMatchObject({enabled:false,phase:'post'});
    // Server not ready: created disabled, no URL, activation blocked with a reason; nothing was activated.
    await expect(done.locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    await expect(done.getByRole('button',{name:'활성화하고 사용하기'})).toBeDisabled();
    await expect(done.locator('[data-post-activation-note]')).toContainText('서버에서 확인되지 않아');
    await expect(done).toContainText('활성화할 수 없고 열어도 접수되지 않습니다');
    expect(mutations(calls).filter(c=>c.body?.enabled===true)).toHaveLength(0);
    // Server becomes ready: after a reread the same link can be activated, only by the administrator's click.
    h.state.postLinkEnabled=true;h.state.postMatchPepper='p'.repeat(24);
    await settings(page).locator('[data-intake-refresh]').click();
    await expect(done.getByRole('button',{name:'활성화하고 사용하기'})).toBeEnabled();
    await expect(done.locator('[data-post-activation-note]')).toHaveCount(0);
    expect(mutations(calls).filter(c=>c.body?.enabled===true)).toHaveLength(0);
    const asked=acceptConfirms(page);
    // The mutation is logged when the request starts; wait for it to finish before reading the request log or the server rows.
    const activated=page.waitForResponse(r=>new URL(r.url()).pathname===apiPath&&r.request().method()!=='GET');
    await done.getByRole('button',{name:'활성화하고 사용하기'}).click();
    await activated;
    await expect(done).toContainText('접수 가능');
    expect(mutations(calls).at(-1).body).toMatchObject({linkId:postId,enabled:true});
    expect(row(h,postId)).toMatchObject({enabled:true,phase:'post'});
    await expect(done.locator('[data-intake-url]')).toHaveValue(`${baseUrl}?entry=post&linkId=${postId}`);
    await expect(done.locator('[data-intake-open]')).toHaveAttribute('href',`${baseUrl}?entry=post&linkId=${postId}`);
    await expect(settings(page)).toContainText('본인 확인 입력 화면이 표시되고');
    await done.locator('[data-intake-copy]').click();
    await expect(settings(page).getByRole('status')).toContainText('사후진단 링크를 복사했습니다');
    expect(await page.evaluate(()=>window.copiedLink)).toBe(`${baseUrl}?entry=post&linkId=${postId}`);
    // Deactivation (detail screen) keeps the existing impact confirmation and removes the URL again.
    await done.getByRole('button',{name:'상세 관리'}).click();
    const detail=settings(page).locator('[data-intake-detail]');
    await detail.locator('[data-intake-toggle="disable"]').click();
    await expect(detail.locator('[data-intake-url]')).toHaveCount(0);
    expect(row(h,postId).enabled).toBe(false);
    expect(asked.length).toBeGreaterThan(0);
    // Project restriction: only through 추가 설정; company/project become required and the body carries both.
    await backToList(page);
    form=await newLink(page,'post');
    await form.locator('[data-intake-extra] summary').click();
    await form.getByLabel('특정 프로젝트로 접수 범위 제한').check();
    await expect(form.getByLabel('연결 범위')).toHaveValue('프로젝트별 (접수 범위 제한)');
    await form.getByLabel('고객사',{exact:true}).selectOption(C1);
    await form.getByLabel('프로젝트',{exact:true}).selectOption(P1);
    await expect(form.getByLabel('링크 이름')).toHaveValue(/^\d{4} 활성 고객사 활성 프로젝트 사후진단$/);
    await form.getByLabel('프로젝트',{exact:true}).selectOption('');
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).getByRole('status')).toContainText('프로젝트를 선택');
    expect(posts(calls)).toHaveLength(1);
    await form.getByLabel('프로젝트',{exact:true}).selectOption(P1);
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).locator('[data-intake-new]')).toContainText('프로젝트별 · 활성 고객사 / 활성 프로젝트');
    expect(posts(calls).at(-1).body).toMatchObject({phase:'post',companyId:C1,projectId:P1});
    // Unchecking returns to the organization-wide default and clears company/project.
    await backToList(page);
    form=await newLink(page,'post');
    await form.locator('[data-intake-extra] summary').click();
    await form.getByLabel('특정 프로젝트로 접수 범위 제한').check();
    await form.getByLabel('고객사',{exact:true}).selectOption(C1);
    await form.getByLabel('특정 프로젝트로 접수 범위 제한').uncheck();
    await expect(form.getByLabel('연결 범위')).toHaveValue('조직 전체');
    await expect(form.getByLabel('고객사',{exact:true})).toHaveCount(0);
  });

  test('leaving the create screen with typed input asks first; cancelling the question keeps every value; confirming returns to the same tab/filter',async({page})=>{
    const h=fixture();seed(h,{name:'기존 사전',enabled:true});
    const calls=await open(page,h);
    await showAll(page);
    const form=await newLink(page);
    await form.getByLabel('링크 이름').fill('작성 중인 이름');
    await form.getByLabel('고객사').selectOption(C1);
    let asked='';
    modalOnce(page,d=>{asked=d.message();d.dismiss()});
    await form.getByRole('button',{name:'취소'}).click();
    expect(asked).toContain('작성 중인 내용');
    await expect(form).toBeVisible();
    await expect(form.getByLabel('링크 이름')).toHaveValue('작성 중인 이름');
    await expect(form.getByLabel('고객사')).toHaveValue(C1);
    modalOnce(page,d=>d.accept());
    await form.getByRole('button',{name:'취소'}).click();
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    await expect(tabButton(page,'pre')).toHaveAttribute('aria-pressed','true');
    await expect(settings(page).locator('[data-intake-filter-status="all"]')).toHaveAttribute('aria-pressed','true');
    expect(mutations(calls)).toHaveLength(0);
    // A fresh create screen starts blank again.
    const again=await newLink(page);
    await expect(again.getByLabel('고객사')).toHaveValue('');
    await expect(again.getByLabel('링크 이름')).toHaveValue(/^\d{4} 사전진단$/);
    // Nothing typed: leaving asks nothing.
    await again.getByRole('button',{name:'취소'}).click();
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    // The unsent form also protects against closing the page.
    const form2=await newLink(page);
    await form2.getByLabel('링크 이름').fill('닫기 보호');
    const prevented=await page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented});
    expect(prevented).toBe(true);
    modalOnce(page,d=>d.accept());
    await form2.getByRole('button',{name:'취소'}).click();
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    expect(await page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})).toBe(false);
  });

  test('activation enables copy and open with the unchanged entry URL; deactivation removes them; dashboard keeps public links only',async({page})=>{
    const h=fixture();
    const pub=seed(h,{name:'공용 링크'}),scoped=seed(h,{name:'고객사 링크',company_id:C1});
    const calls=await open(page,h);await showAll(page);const asked=acceptConfirms(page);
    const dash=dashboard(page);
    await expect(dash).toContainText('접수 가능한 링크가 없습니다');
    const detail1=await openDetail(page,pub.id);
    await expect(detail1.locator('[data-intake-url]')).toHaveCount(0);
    await detail1.getByRole('button',{name:'활성화',exact:true}).click();
    const expected=`${baseUrl}?entry=pre&linkId=${pub.id}`;
    await expect(detail1.getByLabel('설문 URL',{exact:true})).toHaveValue(expected);
    await expect(dash.getByLabel('공용 설문 URL')).toHaveValue(expected);
    await detail1.getByRole('button',{name:'복사',exact:true}).click();
    await expect(settings(page).getByRole('status')).toContainText('복사했습니다');
    expect(await page.evaluate(()=>window.copiedLink)).toBe(expected);
    await expect(detail1.getByRole('link',{name:'설문 새 탭에서 열기'})).toHaveAttribute('href',expected);
    expect(mutations(calls)[0].body).toEqual({linkId:pub.id,expectedUpdatedAt:'2026-01-01T03:00:00.000123+00:00',enabled:true});
    // From the list a link that really accepts is copied without opening its detail.
    await backToList(page);
    await expect(settings(page).locator('[data-intake-filter-status="all"]')).toHaveAttribute('aria-pressed','true');
    await page.evaluate(()=>{window.copiedLink=''});
    await linkRow(page,pub.id).getByRole('button',{name:'링크 복사'}).click();
    await expect(settings(page).getByRole('status')).toContainText('사전진단 링크를 복사했습니다');
    expect(await page.evaluate(()=>window.copiedLink)).toBe(expected);
    // Scoped links are managed here but never appear on the dashboard.
    const detail2=await openDetail(page,scoped.id);
    await detail2.getByRole('button',{name:'활성화',exact:true}).click();
    await expect(detail2.getByLabel('설문 URL',{exact:true})).toHaveValue(`${baseUrl}?entry=pre&linkId=${scoped.id}`);
    await expect(dash.locator('[data-intake-link]')).toHaveCount(1);
    await expect(dash).toContainText('공용 설문 URL');
    await expect(dash).not.toContainText(scoped.id);
    await backToList(page);
    const detail3=await openDetail(page,pub.id);
    await detail3.getByRole('button',{name:'비활성화',exact:true}).click();
    await expect(detail3.locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    await expect(detail3).toContainText('비활성');
    expect(asked).toHaveLength(1);expect(asked[0]).toContain('마지막');
    await expect(dash.locator('[data-intake-link]')).toHaveCount(0);
  });

  test('a failed clipboard copy from the list falls back to the selectable URL in the detail screen',async({page})=>{
    const h=fixture(),link=seed(h,{name:'복사 실패',enabled:true});
    await open(page,h);
    await page.evaluate(()=>{window.rejectClipboard=true});
    await linkRow(page,link.id).getByRole('button',{name:'링크 복사'}).click();
    const detail=settings(page).locator('[data-intake-detail]');
    await expect(detail).toBeVisible();
    await expect(settings(page).getByRole('status')).toContainText('직접 복사');
    const input=detail.getByLabel('설문 URL',{exact:true});
    await expect(input).toBeFocused();
    expect(await input.evaluate(el=>el.selectionEnd-el.selectionStart)).toBe(`${baseUrl}?entry=pre&linkId=${link.id}`.length);
  });

  test('state labels: expired, inactive target, stopped intake and bad base address are distinguished',async({page})=>{
    const h=fixture();
    seed(h,{name:'만료',enabled:true,expires_at:'2020-01-01T00:00:00Z'});
    const inactiveTarget=seed(h,{name:'대상 비활성',enabled:true,company_id:C2});
    const calls=await open(page,h);void calls;await showAll(page);
    await expect(settings(page).locator('[data-intake-link]',{hasText:'만료'})).toContainText('만료');
    const target=settings(page).locator('[data-intake-link]',{hasText:'대상 비활성'});
    await expect(target).toContainText('연결 대상 비활성');await expect(target).toContainText('비활성 고객사 (비활성)');
    await expect(target).toContainText('활성화되어 있지만 지금은 접수할 수 없습니다');
    await expect(target.locator('[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    const detail=await openDetail(page,inactiveTarget.id);
    await expect(detail).toContainText('연결된 고객사 또는 프로젝트가 비활성');
    await expect(detail.getByRole('button',{name:'비활성화',exact:true})).toBeEnabled();
    await backToList(page);
    seed(h,{name:'정상',enabled:true});
    h.state.publicIntakeEnabled=false;
    await settings(page).getByRole('button',{name:'다시 조회'}).click();
    await expect(settings(page).locator('[data-intake-link]',{hasText:'정상'})).toContainText('접수 중지');
    await expect(settings(page)).toContainText('사전진단 접수가 중지되어 있습니다');
    h.state.publicIntakeEnabled=true;h.state.tables.organizations[0].assessment_url='https://secondcareer-fixture-git-x-team.vercel.app/';
    await settings(page).getByRole('button',{name:'다시 조회'}).click();
    await expect(settings(page).locator('[data-intake-link]',{hasText:'정상'})).toContainText('기준 주소 오류');
    await expect(settings(page).locator('[data-intake-copy],[data-intake-open]')).toHaveCount(0);
  });

  test('editing keeps input and focus through timers and repaints; arbitrary expiry is preserved until edited; conflicts reload',async({page})=>{
    await page.clock.install();
    const h=fixture();
    const soon=seed(h,{name:'곧 만료',enabled:true,expires_at:new Date(Date.now()+30_000).toISOString()});
    const odd=seed(h,{name:'임의 시각',expires_at:'2099-05-06T07:08:09.500Z'});
    const calls=await open(page,h);await showAll(page);
    const row1=await openDetail(page,odd.id);
    await row1.getByRole('button',{name:'이름·유효기간 수정'}).click();
    const editor=settings(page).locator('[data-intake-edit-form]');
    const name=editor.getByLabel('링크 이름');
    await expect(name).toBeFocused();
    await name.fill('수정 중인 이름');
    await editor.getByLabel('유효기간').selectOption('date');
    await editor.getByLabel('종료일').fill('2099-06-01');
    await name.focus();
    await page.clock.fastForward(40_000);
    await expect(name).toHaveValue('수정 중인 이름');await expect(name).toBeFocused();
    await expect(editor.getByLabel('종료일')).toHaveValue('2099-06-01');
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expect(name).toHaveValue('수정 중인 이름');
    // Saving only the name leaves the arbitrary expiry untouched.
    await editor.getByLabel('유효기간').selectOption('keep');
    await editor.getByRole('button',{name:'수정 저장'}).click();
    await expect(row1).toContainText('수정 중인 이름');
    expect(mutations(calls)[0].body).toEqual({linkId:odd.id,expectedUpdatedAt:'2026-01-01T03:00:00.000123+00:00',name:'수정 중인 이름'});
    expect(row(h,odd.id).expires_at).toBe('2099-05-06T07:08:09.500Z');
    // A date edit sends next-day 00:00 KST.
    await row1.getByRole('button',{name:'이름·유효기간 수정'}).click();
    await editor.getByLabel('유효기간').selectOption('date');await editor.getByLabel('종료일').fill('2099-06-01');
    await editor.getByRole('button',{name:'수정 저장'}).click();
    await expect.poll(()=>row(h,odd.id).expires_at).toBe('2099-06-01T15:00:00.000Z');
    // Another admin changed the link first: the save is refused as a conflict and the list reloads.
    await row1.getByRole('button',{name:'이름·유효기간 수정'}).click();
    await editor.getByLabel('링크 이름').fill('늦은 수정');
    Object.assign(row(h,odd.id),{name:'다른 관리자 수정',updated_at:'2030-01-01T00:00:00.000999+00:00'});
    await editor.getByRole('button',{name:'수정 저장'}).click();
    await expect(settings(page).getByRole('status')).toContainText('다른 변경이 먼저 반영');
    await expect(row1).toContainText('다른 관리자 수정');
    await expect(editor).toHaveCount(0);
    expect(row(h,odd.id).name).toBe('다른 관리자 수정');
    // Unchanged edits send nothing.
    const before=mutations(calls).length;
    await row1.getByRole('button',{name:'이름·유효기간 수정'}).click();
    await editor.getByRole('button',{name:'수정 저장'}).click();
    await expect(settings(page).getByRole('status')).toContainText('변경된 내용이 없습니다');
    expect(mutations(calls)).toHaveLength(before);
    // The timer repainted the list-side state meanwhile: the expired link shows as expired.
    await backToList(page);
    await expect(linkRow(page,soon.id)).toContainText('만료');
  });

  test('an unclear create result locks the form and rechecks with the same ID; duplicate clicks send once; leaving keeps the pending request',async({page})=>{
    const h=fixture();
    let attempts=0,release;const held=new Promise(resolve=>{release=resolve});
    const options={override:async(request)=>{
      if(request.method()!=='POST')return null;
      attempts++;
      if(attempts===1){await held;return {status:200,data:{}}}
      if(attempts===2)return {status:503,data:{error:'LINK_OUTCOME_UNKNOWN'}};
      return null;
    }};
    const calls=await open(page,h,options);
    const form=await newLink(page);
    await form.getByLabel('연결 대상').selectOption('public');
    await form.getByLabel('링크 이름').fill('불명확');
    const submit=form.getByRole('button',{name:'링크 생성'});
    await submit.click();
    await expect(form.getByRole('button',{name:/링크 생성|동일 요청/})).toBeDisabled();
    await expect(form.getByRole('button',{name:'취소'})).toBeDisabled();
    await form.getByLabel('링크 이름').press('Enter').catch(()=>{});
    release();
    // A malformed 200 is not trusted; the form is locked to the same request.
    await expect(form.getByRole('button',{name:'동일 요청으로 결과 확인'})).toBeEnabled();
    await expect(form.getByLabel('링크 이름')).toBeDisabled();
    expect(mutations(calls)).toHaveLength(1);
    // Leaving the screen does not discard the unresolved request; coming back shows the same locked form.
    await form.getByRole('button',{name:'취소'}).click();
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    await settings(page).locator('[data-intake-new-link]').click();
    await expect(form.getByLabel('링크 이름')).toHaveValue('불명확');
    await expect(form.getByLabel('링크 이름')).toBeDisabled();
    await form.getByRole('button',{name:'동일 요청으로 결과 확인'}).click();
    await expect(form.getByRole('button',{name:'동일 요청으로 결과 확인'})).toBeEnabled();
    await form.getByRole('button',{name:'동일 요청으로 결과 확인'}).click();
    await expect(settings(page).locator('[data-intake-new]',{hasText:'불명확'})).toBeVisible();
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    const sent=mutations(calls);
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map(c=>c.body.linkId)).size).toBe(1);
    expect(new Set(sent.map(c=>JSON.stringify(c.body))).size).toBe(1);
    expect(rows(h)).toHaveLength(1);
    expect(rows(h)[0].enabled).toBe(false);
  });

  test('a confirmed save stays a success when the reread fails: old state is applied, copy and open are blocked, recheck restores',async({page})=>{
    const h=fixture(),link=seed(h,{name:'재조회 실패'});
    const options={failGet:false,override:async request=>options.failGet&&request.method()==='GET'?{status:503,data:{error:'QUERY_FAILED'}}:null};
    const calls=await open(page,h,options);await showAll(page);
    const article=await openDetail(page,link.id);
    options.failGet=true;
    await article.getByRole('button',{name:'활성화',exact:true}).click();
    await expect(settings(page).getByRole('status')).toContainText('링크를 활성화했습니다.');
    await expect(settings(page).getByRole('status')).toContainText('다시 불러오지 못해');
    await expect(settings(page).getByRole('status')).not.toContainText('저장하지 못');
    await expect(article).toContainText('상태 확인 필요');
    await expect(article.locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    expect(row(h,link.id).enabled).toBe(true);
    await expect(dashboard(page)).toContainText('상태 확인 필요');
    await expect(dashboard(page).locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    expect(mutations(calls)).toHaveLength(1);
    options.failGet=false;
    await dashboard(page).locator('[data-intake-refresh]').dispatchEvent('click');
    const expected=`${baseUrl}?entry=pre&linkId=${link.id}`;
    await expect(dashboard(page).getByLabel('공용 설문 URL')).toHaveValue(expected);
    await expect(article.getByLabel('설문 URL',{exact:true})).toHaveValue(expected);
    await expect(dashboard(page).locator('[data-intake-refresh]')).toHaveCount(0);
  });

  test('a created link stays on its confirmation screen when the reread after creation fails, and is not copyable until rechecked',async({page})=>{
    const h=fixture();
    const options={failGet:false,override:async request=>options.failGet&&request.method()==='GET'?{status:503,data:{error:'QUERY_FAILED'}}:null};
    const calls=await open(page,h,options);
    const form=await newLink(page);
    await form.getByLabel('연결 대상').selectOption('public');
    await form.getByLabel('링크 이름').fill('재조회 실패 생성');
    options.failGet=true;
    await form.getByRole('button',{name:'링크 생성'}).click();
    const done=settings(page).locator('[data-intake-new]');
    await expect(done).toContainText('재조회 실패 생성');
    await expect(settings(page).getByRole('status')).toContainText('링크를 생성했습니다');
    await expect(done).toContainText('상태 확인 필요');
    await expect(done.locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    expect(mutations(calls)).toHaveLength(1);
    options.failGet=false;
    await settings(page).getByRole('button',{name:'다시 조회'}).click();
    await expect(done).toContainText('비활성');
    await expect(done.getByRole('button',{name:'활성화하고 사용하기'})).toBeEnabled();
  });

  test('an unclear deactivation blocks copy and open on both screens until a recheck reads the server',async({page})=>{
    const h=fixture(),link=seed(h,{name:'불명확 비활성',enabled:true});
    const options={unclear:true,afterPatch:false,override:async(request,url)=>{
      if(!options.unclear||url.searchParams.get('view')==='impact')return null;
      return request.method()==='PATCH'||(request.method()==='GET'&&options.afterPatch)?{status:503,data:{error:'LINK_OUTCOME_UNKNOWN'}}:null;
    }};
    const calls=await open(page,h,options);
    await expect(linkRow(page,link.id).locator('[data-intake-copy]')).toBeVisible();
    await expect(dashboard(page).locator('[data-intake-copy]')).toHaveCount(1);
    const article=await openDetail(page,link.id);
    await expect(article.locator('[data-intake-copy]')).toBeVisible();
    options.afterPatch=true;acceptConfirms(page);
    await article.getByRole('button',{name:'비활성화',exact:true}).click();
    await expect(article).toContainText('상태 확인 필요');
    await expect(article.locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    await expect(dashboard(page).locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    await expect(settings(page).getByRole('status')).toContainText('다시 조회해 확인해 주세요');
    // The list row is blocked too.
    await backToList(page);
    await expect(linkRow(page,link.id).locator('[data-intake-copy]')).toHaveCount(0);
    await expect(linkRow(page,link.id)).toContainText('상태 확인 필요');
    // The server never applied it (the answer was lost), so the recheck shows the true active state.
    expect(row(h,link.id).enabled).toBe(true);
    options.unclear=false;
    await dashboard(page).locator('[data-intake-refresh]').dispatchEvent('click');
    await expect(linkRow(page,link.id).locator('[data-intake-copy]')).toBeVisible();
    await expect(dashboard(page).locator('[data-intake-copy]')).toHaveCount(1);
    expect(mutations(calls)).toHaveLength(1);
  });

  test('a created link that differs from the request is never reported as created',async({page})=>{
    const h=fixture();
    const options={mode:'stored-other',override:async(request,url,body)=>{
      if(request.method()!=='POST')return null;
      if(options.mode==='stored-other'){
        // Same ID already stored with other content, response lost: the reread shows the mismatch.
        seed(h,{id:body.linkId,name:'다른 내용',phase:'pre'});
        return {status:503,data:{error:'LINK_OUTCOME_UNKNOWN'}};
      }
      // The server answers with different content for the same ID.
      return {status:201,data:{link:{id:body.linkId,name:'다른 이름',phase:body.phase,companyId:body.companyId,projectId:body.projectId,enabled:false,expiresAt:body.expiresAt,
        createdAt:'2026-01-01T03:00:00Z',updatedAt:'2026-01-01T03:00:00.000001+00:00'}}};
    }};
    await open(page,h,options);
    const form=await newLink(page);
    await form.getByLabel('연결 대상').selectOption('public');
    await form.getByLabel('링크 이름').fill('요청한 이름');
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).getByRole('status')).toContainText('생성 성공으로 처리하지 않았습니다');
    await expect(settings(page).getByRole('status')).not.toContainText('링크를 생성했습니다');
    await expect(settings(page).locator('[data-intake-new]')).toHaveCount(0);
    await expect(form.getByLabel('링크 이름')).toBeEnabled();
    await expect(form.getByRole('button',{name:'링크 생성'})).toBeEnabled();
    options.mode='answer-other';
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).getByRole('status')).toContainText('일치하지 않아 성공으로 처리하지 않았습니다');
    await expect(settings(page).locator('[data-intake-new]')).toHaveCount(0);
    await expect(form.getByLabel('링크 이름')).toHaveValue('요청한 이름');
  });

  test('a conflict or missing link blocks copy and open on both screens until the list is reread',async({page})=>{
    const h=fixture(),link=seed(h,{name:'충돌 대상',enabled:true});
    const options={failGet:false,override:async request=>options.failGet&&request.method()==='GET'?{status:503,data:{error:'QUERY_FAILED'}}:null};
    await open(page,h,options);
    const article=await openDetail(page,link.id);
    const blocked=async()=>{
      await expect(article).toContainText('상태 확인 필요');
      await expect(article.locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
      await expect(dashboard(page).locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    };
    const edit=async name=>{
      await article.getByRole('button',{name:'이름·유효기간 수정'}).click();
      await settings(page).locator('[data-intake-edit-form]').getByLabel('링크 이름').fill(name);
    };
    // Conflict while the reread also fails.
    await edit('충돌 이름');
    row(h,link.id).updated_at='2030-01-01T00:00:00.000999+00:00';
    options.failGet=true;
    await settings(page).getByRole('button',{name:'수정 저장'}).click();
    await expect(settings(page).getByRole('status')).toContainText('다른 변경이 먼저 반영');
    await blocked();
    options.failGet=false;
    await settings(page).getByRole('button',{name:'다시 조회'}).click();
    await expect(article.locator('[data-intake-copy]')).toBeVisible();
    // The link disappeared (not found) while the reread fails.
    await edit('사라진 링크');
    const gone=h.state.tables.public_intake_links.splice(0,1)[0];
    options.failGet=true;
    await settings(page).getByRole('button',{name:'수정 저장'}).click();
    await expect(settings(page).getByRole('status')).toContainText('링크를 찾을 수 없습니다');
    await expect(dashboard(page).locator('[data-intake-url],[data-intake-copy],[data-intake-open]')).toHaveCount(0);
    options.failGet=false;h.state.tables.public_intake_links.push(gone);
    await dashboard(page).locator('[data-intake-refresh]').dispatchEvent('click');
    await expect(dashboard(page).locator('[data-intake-copy]')).toHaveCount(1);
  });

  test('a link 401 confirmed by the account endpoint clears the session; management calls never run for other roles',async({page})=>{
    const h=fixture();seed(h);
    const calls=await open(page,h);
    delete h.state.users[ids.admin];
    await settings(page).getByRole('button',{name:'다시 조회'}).click();
    await expect(page.locator('#lg-id')).toBeVisible();
    await expect(settings(page)).toHaveCount(0);
    expect(calls.filter(c=>c.path.endsWith('/secondcareer-account')).length).toBeGreaterThanOrEqual(2);
    expect(await page.evaluate(()=>sessionStorage.getItem('sp-live-refresh-token'))).toBeNull();
    const before=calls.filter(c=>c.path===apiPath).length;
    h.state.users[ids.admin]={id:ids.admin,email:'fixture-'+ids.admin+'@example.invalid',app_metadata:{}};
    await page.locator('#lg-id').fill('consult01');await page.locator('#lg-pw').fill('Fixture-password-123!');
    await page.getByRole('button',{name:'로그인',exact:true}).click();
    await expect(page.getByRole('heading',{name:'상담사 페이지'})).toBeVisible();
    expect(calls.filter(c=>c.path===apiPath).length).toBe(before);
  });

  test('6-C6 defaults: project scope, name from year/company/project/type and end date from the project, both editable',async({page})=>{
    const h=fixture(),t=h.state.tables;
    Object.assign(t.client_projects.find(p=>p.id===P1),{start_date:'2027-03-01',end_date:'2099-12-31'});
    const P3=randomUUID();t.client_projects.push({id:P3,organization_id:ids.org,company_id:C1,name:'2028 재계약 프로젝트',status:'active',start_date:'2028-01-02',end_date:'2099-06-30'});
    const calls=await open(page,h);
    const form=await newLink(page);
    await expect(form.getByLabel('연결 대상')).toHaveValue('project');
    await expect(form.locator('[data-intake-name-default]')).toBeVisible();
    await form.getByLabel('고객사').selectOption(C1);
    await form.getByLabel('프로젝트').selectOption(P1);
    await expect(form.getByLabel('링크 이름')).toHaveValue('2027 활성 고객사 활성 프로젝트 사전진단');
    await expect(form.getByLabel('유효기간')).toHaveValue('date');
    await expect(form.getByLabel('종료일')).toHaveValue('2099-12-31');
    await expect(form.locator('[data-intake-end-default]')).toContainText('2099-12-31');
    // Another year's project: both defaults follow the selected project.
    await form.getByLabel('프로젝트').selectOption(P3);
    await expect(form.getByLabel('링크 이름')).toHaveValue('2028 활성 고객사 2028 재계약 프로젝트 사전진단');
    await expect(form.getByLabel('종료일')).toHaveValue('2099-06-30');
    // Values the administrator changed are kept when the project changes again.
    await form.getByLabel('링크 이름').fill('직접 정한 이름');
    await form.getByLabel('종료일').fill('2099-05-31');
    await form.getByLabel('프로젝트').selectOption(P1);
    await expect(form.getByLabel('링크 이름')).toHaveValue('직접 정한 이름');
    await expect(form.getByLabel('종료일')).toHaveValue('2099-05-31');
    await form.getByRole('button',{name:'링크 생성'}).click();
    // The new (disabled) link is confirmed, then pinned above the list although the default filter shows links in use only.
    const done=settings(page).locator('[data-intake-new]');
    await expect(done).toContainText('직접 정한 이름');
    await done.getByRole('button',{name:'목록으로 돌아가기'}).click();
    const fresh=settings(page).locator('[data-intake-new]');
    await expect(fresh).toContainText('직접 정한 이름');
    await expect(fresh).toContainText('방금 만든 링크');
    await expect(settings(page).locator('[data-intake-filter-status="inUse"]')).toHaveAttribute('aria-pressed','true');
    const [sent]=mutations(calls);
    expect(sent.body).toMatchObject({name:'직접 정한 이름',phase:'pre',companyId:C1,projectId:P1,expiresAt:endDateToExpiry('2099-05-31')});
    // Public and company links stay available; each new create screen starts from defaults again.
    const form2=await newLink(page);
    await expect(form2.getByLabel('연결 대상')).toHaveValue('project');
    await expect(form2.getByLabel('링크 이름')).toHaveValue(/^\d{4} 사전진단$/);
    await form2.getByLabel('연결 대상').selectOption('public');
    await expect(form2.getByLabel('링크 이름')).toHaveValue(/^\d{4} 공용 사전진단$/);
    await form2.getByLabel('연결 대상').selectOption('company');
    await form2.getByLabel('고객사').selectOption(C1);
    await expect(form2.getByLabel('링크 이름')).toHaveValue(/^\d{4} 활성 고객사 사전진단$/);
    // A project that already ended does not fill a past date.
    Object.assign(t.client_projects.find(p=>p.id===P1),{end_date:'2020-01-31'});
    await settings(page).getByRole('button',{name:'다시 조회'}).click();
    await form2.getByLabel('연결 대상').selectOption('project');
    await form2.getByLabel('고객사').selectOption(C1);
    await form2.getByLabel('프로젝트').selectOption(P1);
    await expect(form2.locator('[data-intake-end-default]')).toContainText('지나');
  });

  test('6-C6 follow-up: ended-project links have a check route, reopening one and an unlimited link for an ended project need their own confirmation',async({page})=>{
    const h=fixture(),t=h.state.tables;
    Object.assign(t.client_projects.find(p=>p.id===P1),{start_date:'2019-01-01',end_date:'2020-01-31'});
    Object.assign(t.client_projects.find(p=>p.id===P2),{start_date:'2019-01-01',end_date:'2020-06-30'});
    const open1=seed(h,{name:'종료 사업 사용 중',enabled:true,company_id:C1,project_id:P1,created_at:'2026-02-01T00:00:00Z'});
    seed(h,{name:'비활성 고객사 종료 사업',enabled:true,company_id:C2,project_id:P2,created_at:'2026-02-02T00:00:00Z'});
    const off=seed(h,{name:'종료 사업 꺼짐',enabled:false,company_id:C1,project_id:P1,created_at:'2026-02-03T00:00:00Z'});
    seed(h,{name:'고객사 링크',enabled:true,company_id:C1,created_at:'2026-02-04T00:00:00Z'});
    seed(h,{name:'종료 사업 만료',enabled:true,company_id:C1,project_id:P1,expires_at:'2020-01-01T00:00:00Z',created_at:'2026-02-05T00:00:00Z'});
    const calls=await open(page,h);
    const list=settings(page).locator('[data-manager-list]'),notice=list.locator('[data-intake-ended-notice]');
    // Enabled, within validity, project end date passed: the one in use and the one that reopens with its company.
    await expect(notice).toContainText('프로젝트 종료일이 지났지만 활성화·유효기간 안인 링크 2개');
    await notice.locator('[data-intake-filter-status="ended"]').click();
    await expect(list.locator('[data-intake-link]')).toHaveCount(2);
    await expect(list).toContainText('종료 사업 사용 중');await expect(list).toContainText('비활성 고객사 종료 사업');
    await expect(list.locator('[data-intake-ended-flag]')).toHaveCount(2);
    await expect(list).not.toContainText('종료 사업 꺼짐');await expect(list).not.toContainText('고객사 링크');
    expect(mutations(calls)).toEqual([]);
    // Each link is handled one by one: deactivating still goes through its own impact confirmation (detail screen).
    let asked='';modalOnce(page,d=>{asked=d.message();d.accept()});
    const detail1=await openDetail(page,open1.id);
    await expect(detail1.locator('[data-intake-ended-flag]')).toContainText('2020-01-31');
    await detail1.locator('[data-intake-toggle="disable"]').click();
    await expect(settings(page).locator('[data-intake-feedback]')).toHaveText('링크를 비활성화했습니다.');
    expect(asked).toContain('[진단 링크 비활성화 영향 확인] 종료 사업 사용 중');
    await backToList(page);
    await expect(notice).toContainText('링크 1개');
    // Reopening a link of an ended project asks separately; cancelling sends nothing.
    await showAll(page);
    const detail2=await openDetail(page,off.id);
    modalOnce(page,d=>{asked=d.message();d.dismiss()});
    await detail2.locator('[data-intake-toggle="enable"]').click();
    await expect(settings(page).locator('[data-intake-feedback]')).toHaveText('활성화를 취소했습니다. 변경한 내용은 없습니다.');
    expect(asked).toContain('프로젝트 종료일(2020-01-31)이 지났습니다');
    expect(mutations(calls)).toHaveLength(1);expect(row(h,off.id).enabled).toBe(false);
    modalOnce(page,d=>d.accept());
    await detail2.locator('[data-intake-toggle="enable"]').click();
    await expect(settings(page).locator('[data-intake-feedback]')).toHaveText('링크를 활성화했습니다.');
    expect(row(h,off.id).enabled).toBe(true);
    // A new link for an ended project is not made unlimited silently.
    await backToList(page);
    const form=await newLink(page);
    await form.getByLabel('고객사').selectOption(C1);await form.getByLabel('프로젝트').selectOption(P1);
    await expect(form.getByLabel('유효기간')).toHaveValue('none');
    await expect(form.locator('[data-intake-end-default]')).toContainText('생성 전에 한 번 더 확인');
    modalOnce(page,d=>{asked=d.message();d.dismiss()});
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).locator('[data-intake-feedback]')).toHaveText('링크 생성을 취소했습니다. 만든 링크는 없습니다.');
    expect(asked).toContain('무기한 링크로 만들어집니다');expect(posts(calls)).toEqual([]);
    // With an explicit end date nothing extra is asked; accepting the unlimited link sends expiresAt null.
    await form.getByLabel('유효기간').selectOption('date');await form.getByLabel('종료일').fill('2099-01-31');
    await form.getByRole('button',{name:'링크 생성'}).click();
    await expect(settings(page).locator('[data-intake-new]')).toBeVisible();
    expect(posts(calls).at(-1).body).toMatchObject({projectId:P1,expiresAt:endDateToExpiry('2099-01-31')});
    await settings(page).locator('[data-intake-new]').getByRole('button',{name:'목록으로 돌아가기'}).click();
    const form2=await newLink(page);
    await form2.getByLabel('고객사').selectOption(C1);await form2.getByLabel('프로젝트').selectOption(P1);
    await form2.getByLabel('유효기간').selectOption('none');
    modalOnce(page,d=>d.accept());
    await form2.getByRole('button',{name:'링크 생성'}).click();
    await expect.poll(()=>posts(calls).length).toBe(2);
    expect(posts(calls).at(-1).body).toMatchObject({projectId:P1,expiresAt:null});
  });

  test('6-C6 list: in-use default, status counts per tab, company filter, search, 20 per page and widths 1280/1440/1920',async({page})=>{
    const h=fixture();
    const at=i=>`2026-02-${String(1+Math.floor(i/24)).padStart(2,'0')}T${String(i%24).padStart(2,'0')}:00:00Z`;
    for(let i=0;i<23;i++)seed(h,{name:`공용 사용 ${String(i).padStart(2,'0')}`,enabled:true,created_at:at(i)});
    seed(h,{name:'꺼진 공용',created_at:at(30)});
    seed(h,{name:'지난 링크',enabled:true,expires_at:'2020-01-01T00:00:00Z',created_at:at(31)});
    const a=seed(h,{name:'A사 링크',enabled:true,company_id:C1,project_id:P1,created_at:at(32)});
    seed(h,{name:'B사 링크',enabled:true,company_id:C2,created_at:at(33)});
    seed(h,{name:'사후 꺼짐',phase:'post',created_at:at(34)});
    await open(page,h);
    const list=settings(page).locator('[data-manager-list]');
    const count=key=>list.locator(`[data-intake-filter-status="${key}"]`);
    // Counts are per tab: the post link is not part of the pre numbers.
    await expect(count('inUse')).toHaveText('사용 중 24');
    await expect(count('disabled')).toHaveText('비활성 2');
    await expect(count('expired')).toHaveText('만료 1');
    await expect(count('pending')).toHaveCount(0);
    await expect(count('all')).toHaveText('전체 27');
    // Newest first, 20 per page.
    await expect(list.locator('[data-intake-link]')).toHaveCount(20);
    await expect(list.locator('[data-intake-link]').first()).toContainText('A사 링크');
    await expect(list.locator('[data-intake-page-label]')).toHaveText('1 / 2 페이지 (24개)');
    await list.locator('[data-intake-page="next"]').click();
    await expect(list.locator('[data-intake-link]')).toHaveCount(4);
    await expect(list.locator('[data-intake-page="next"]')).toBeDisabled();
    await expect(list.locator('[data-intake-link]').last()).toContainText('공용 사용 00');
    // Opening a detail and coming back keeps the page.
    await list.locator('[data-intake-link]').last().locator('[data-intake-detail-open]').click();
    await expect(settings(page).locator('[data-intake-detail]')).toContainText('공용 사용 00');
    await settings(page).locator('[data-intake-back]').click();
    await expect(list.locator('[data-intake-page-label]')).toHaveText('2 / 2 페이지 (24개)');
    // Status buttons switch the view and go back to page 1.
    await count('disabled').click();
    await expect(list.locator('[data-intake-link]')).toHaveCount(2);
    await expect(list).toContainText('꺼진 공용');await expect(list).toContainText('B사 링크');await expect(list).not.toContainText('사후 꺼짐');
    await count('expired').click();await expect(list.locator('[data-intake-link]')).toHaveCount(1);
    // Company filter (inactive companies included) and search narrow the counts too.
    await count('all').click();
    const filters=settings(page).locator('[data-intake-filters]');
    await filters.getByLabel('고객사').selectOption(C1);
    await expect(list.locator('[data-intake-link]')).toHaveCount(1);
    await expect(count('all')).toHaveText('전체 1');
    await filters.getByLabel('고객사').selectOption(C2);
    await expect(list).toContainText('B사 링크');
    await filters.getByLabel('고객사').selectOption('all');
    await filters.getByLabel('검색').fill('활성 프로젝트');
    await expect(list.locator('[data-intake-link]')).toHaveCount(1);
    await expect(list.locator(`[data-intake-link="${a.id}"]`)).toBeVisible();
    await filters.getByLabel('검색').fill('없는 이름');
    await expect(list.locator('[data-intake-empty]')).toBeVisible();
    await filters.getByLabel('검색').fill('');
    // The post tab has its own counts; switching tabs returns to page 1 and keeps the status filter.
    await tabButton(page,'post').click();
    await expect(count('all')).toHaveText('전체 1');
    await expect(list).toContainText('사후 꺼짐');
    await tabButton(page,'pre').click();
    await count('inUse').click();
    for(const width of [1280,1440,1920,375]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await expect(list.locator('[data-intake-pager]')).toBeVisible();
      await expect(filters.getByLabel('검색')).toBeVisible();
      await expect(settings(page).locator('[data-intake-new-link]')).toBeVisible();
    }
  });

  test('create, created and detail screens fit 375/1280/1440/1920 without horizontal scroll',async({page})=>{
    const h=fixture(),link=seed(h,{name:'매우 긴 링크 이름 '.repeat(8).trim(),enabled:true,company_id:C1,project_id:P1});
    await open(page,h);
    const fits=async()=>{
      for(const width of [375,1280,1440,1920]){
        await page.setViewportSize({width,height:900});
        expect(await page.evaluate(()=>document.documentElement.scrollWidth),`width ${width}`).toBeLessThanOrEqual(width);
      }
    };
    await fits();
    const pre=await newLink(page);
    await pre.getByLabel('고객사').selectOption(C1);await pre.getByLabel('프로젝트').selectOption(P1);
    await fits();
    modalOnce(page,d=>d.accept());
    await pre.getByRole('button',{name:'취소'}).click();
    await expect(settings(page).locator('[data-intake-create]')).toHaveCount(0);
    const post=await newLink(page,'post');
    await post.locator('[data-intake-extra] summary').click();
    await post.getByLabel('특정 프로젝트로 접수 범위 제한').check();
    await fits();
    modalOnce(page,d=>d.accept());
    await post.getByRole('button',{name:'취소'}).click();
    await tabButton(page,'pre').click();
    await openDetail(page,link.id);
    await fits();
    await settings(page).getByRole('button',{name:'이름·유효기간 수정'}).click();
    await fits();
  });
});
