// 6-C6 (requirements 10.4): business end (deactivation), access revocation (manager deletion) and impact checks.
// Protocol model only (server-harness.cjs), not a PostgreSQL/Auth integration test. All data is synthetic.
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {OPT} from '../../src/js/03-options.js';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');

const U='https://fixture.invalid/';
const companyBody=name=>({name,start_date:'2026-01-01',end_date:'2026-12-31',pm_name:'합성 담당',pm_email:'pm@example.invalid',pm_phone:'0212345678'});
const projectBody=(companyId,name,year)=>({companyId,project_type:'reemployment',name,start_date:`${year}-01-01`,end_date:`${year}-12-31`,pm_name:'합성 PM',pm_email:'pm@example.invalid',pm_phone:'0212345678'});
const picks=(q,...i)=>i.map(n=>OPT[`expect.${q}`][n]);
const future=()=>new Date(Date.now()+30*864e5).toISOString();

async function world(){
  const h=harness(),t=h.state.tables;h.state.postEnabled=true;h.state.managerEnabled=true;
  const make=async(handler,body)=>{const r=await h.call(handler,ids.admin,body,'POST',U);expect(r.status).toBe(201);return r.data};
  const A=(await make(h.companies.handleAdminCompanies,companyBody('합성 고객사 가'))).company;
  const B=(await make(h.companies.handleAdminCompanies,companyBody('합성 고객사 나'))).company;
  const P25=(await make(h.projects.handleAdminProjects,projectBody(A.id,'재취업 지원',2025))).project;
  const P26=(await make(h.projects.handleAdminProjects,projectBody(A.id,'재취업 지원',2026))).project;
  const PB=(await make(h.projects.handleAdminProjects,projectBody(B.id,'전직 지원',2026))).project;
  t.participants.length=0;t.assessments.length=0;
  const people=[[A,P25],[A,P25],[A,P26],[A,P26],[A,P26],[B,PB],[B,PB],[null,null]].map(([c,p],i)=>({id:randomUUID(),organization_id:ids.org,
    company_id:c?.id??null,project_id:p?.id??null,company_name:'입력 기업명',display_name:'합성 인물',counselor_user_id:i%2?ids.counselor:null}));
  t.participants.push(...people);
  people.forEach(({id},i)=>{
    const exp={d32:picks('d32',i%3),d33:picks('d33',0,1,2),d34:picks('d34',0),d35:picks('d35',0,1),d36:picks('d36',0)};
    t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:'submitted',submitted_at:'2026-06-01T00:00:00Z',answers:{reg:{industry:'금융'},pre:Array(15).fill(1+i%5),expect:exp}});
    if(i<5)t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:i===4?'draft':'submitted',submitted_at:'2026-07-01T00:00:00Z',
      answers:{post:Array(15).fill(2+i%3),sat:{q1:4,q2:4,q3a:4,q3b:3,q3c:3,q5fit:4,d32:picks('d32',0),d33:picks('d33',1,2,3),d34:picks('d34',1),d35:picks('d35',1),q7:[],q7txt:''}}});
  });
  const link=async(name,companyId,projectId,phase='pre')=>{
    const body={linkId:randomUUID(),name,phase,companyId,projectId,expiresAt:null};
    const r=await h.call(h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,body,'POST',U);expect(r.status).toBe(201);
    if(phase==='post')return r.data.link;
    const e=await h.call(h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:body.linkId,expectedUpdatedAt:r.data.link.updatedAt,enabled:true},'PATCH',U);
    expect(e.status).toBe(200);return e.data.link;
  };
  const L25=await link('2025 가 재취업 사전',A.id,P25.id),L26=await link('2026 가 재취업 사전',A.id,P26.id),LB=await link('나 사전',B.id,null),LP=await link('공용 사전',null,null);
  const LPOST=await link('2026 가 사후',A.id,P26.id,'post');
  t.public_intakes.push({id:randomUUID(),link_id:L26.id,status:'draft',expires_at:future()},{id:randomUUID(),link_id:L26.id,status:'draft',expires_at:'2020-01-01T00:00:00Z'},
    {id:randomUUID(),link_id:L26.id,status:'submitted',expires_at:future(),participant_id:people[2].id},{id:randomUUID(),link_id:LP.id,status:'draft',expires_at:future()});
  t.post_link_sessions.push({id:randomUUID(),link_id:LPOST.id,status:'draft',expires_at:future()});
  return {h,t,A,B,P25,P26,PB,L25,L26,LB,LP,LPOST,people};
}

const strip=d=>JSON.parse(JSON.stringify(d,(k,v)=>['generatedAt','serverTime'].includes(k)?undefined:v));
async function statistics(w){
  const {h}=w,out={};
  for(const [key,query] of [['org',''],['A','?companyId='+w.A.id],['B','?companyId='+w.B.id]]){
    const r=await h.call(h.aggregate.handleAdminAggregate,ids.admin,{},'POST',U+query);expect(r.status,key).toBe(200);out['agg'+key]=strip(r.data);
  }
  const p=await h.call(h.progress.handleAdminProgress,ids.admin,null,'GET',U);expect(p.status).toBe(200);out.progress=strip(p.data);
  out.participants=structuredClone(w.t.participants);out.assessments=structuredClone(w.t.assessments);
  return out;
}
const companyImpact=(w,id)=>w.h.call(w.h.companies.handleAdminCompanies,ids.admin,null,'GET',U+'?id='+id+'&view=impact');
const projectImpact=(w,id)=>w.h.call(w.h.projects.handleAdminProjects,ids.admin,null,'GET',U+'?id='+id+'&view=impact');
const linkImpact=(w,id)=>w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,null,'GET',U+'?view=impact&linkId='+id);

test('company deactivation: server impact counts, confirmed execution, data and all nine analyses unchanged',async()=>{
  const w=await world(),before=await statistics(w);
  const r=await companyImpact(w,w.A.id);expect(r.status).toBe(200);
  expect(r.data.impact).toMatchObject({linkedParticipants:5,preSubmitted:5,postSubmitted:4,draftAssessments:1,statisticsPreserved:true,projects:2,activeProjects:2,
    links:3,activeLinks:2,openPreDrafts:1,openPostSessions:1,preSubmittedViaLinks:1,managers:{activeManagersWithAccess:0,managersWithoutOtherActiveCompany:0}});
  expect(r.data.impactKey).toMatch(/^[0-9a-f]{32}$/);expect(JSON.stringify(r.data)).not.toMatch(/합성 인물|입력 기업명|010/);
  // An important count changes after the confirmation: nothing is written and the fresh counts come back.
  w.t.public_intakes.push({id:randomUUID(),link_id:w.L25.id,status:'draft',expires_at:future()});
  const stale=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.A.updated_at,confirmedImpact:r.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(stale.status).toBe(409);expect(stale.data.error).toBe('IMPACT_CHANGED');expect(stale.data.impact.openPreDrafts).toBe(2);
  expect(w.t.client_companies.find(c=>c.id===w.A.id).status).toBe('active');
  const ok=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.A.updated_at,confirmedImpact:stale.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(ok.status).toBe(200);expect(ok.data.company.status).toBe('inactive');
  // Projects, links and classifications are kept as they are; only the existing inactive rules apply.
  expect(w.t.client_projects.filter(p=>p.company_id===w.A.id).every(p=>p.status==='active')).toBe(true);
  const after=await statistics(w);expect(after).toEqual(before);
  // A confirmation for a state that already moved is void (lost answer retried, other administrator): nothing is written.
  const repeat=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:ok.data.company.updated_at,confirmedImpact:stale.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(repeat.status).toBe(409);expect(repeat.data.error).toBe('COMPANY_CONFLICT');
  // A reactivation confirmed with another key gets the reactivation counts back instead of a write.
  const wrong=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'active',expectedUpdatedAt:ok.data.company.updated_at,confirmedImpact:'0'.repeat(32)},'PATCH',U+'?id='+w.A.id);
  expect(wrong.status).toBe(409);expect(wrong.data).toMatchObject({error:'IMPACT_CHANGED',impact:{mode:'reactivate'}});
  expect(w.t.client_companies.find(c=>c.id===w.A.id).status).toBe('inactive');
  // Bad requests: malformed key, confirmation without a status change, view with a write or without id.
  for(const [body,method,query] of [[{status:'inactive',expectedUpdatedAt:w.B.updated_at,confirmedImpact:'xyz'},'PATCH','?id='+w.B.id],
    [{name:'다른 이름',expectedUpdatedAt:w.B.updated_at,confirmedImpact:'0'.repeat(32)},'PATCH','?id='+w.B.id],[null,'GET','?view=impact'],[{status:'inactive'},'PATCH','?id='+w.B.id+'&view=impact']])
    expect((await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,body,method,U+query)).status).toBe(400);
  // Other roles and other organizations never see impact counts.
  for(const actor of [ids.counselor,ids.participant,ids.other])expect((await w.h.call(w.h.companies.handleAdminCompanies,actor,null,'GET',U+'?id='+w.B.id+'&view=impact')).status).toBe(403);
  expect((await companyImpact(w,randomUUID())).status).toBe(403);
  // Unconfirmed PATCH (existing contract) still works unchanged.
  const legacy=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'active',expectedUpdatedAt:ok.data.company.updated_at},'PATCH',U+'?id='+w.A.id);
  expect(legacy.status).toBe(200);expect(await statistics(w)).toEqual(before);
});

test('project and link deactivation: separated yearly projects/links, last public link notice, changed impact refused',async()=>{
  const w=await world(),before=await statistics(w);
  const p25=await projectImpact(w,w.P25.id),p26=await projectImpact(w,w.P26.id);
  expect(p25.data.impact).toMatchObject({linkedParticipants:2,links:1,activeLinks:1,openPreDrafts:0});
  expect(p26.data.impact).toMatchObject({linkedParticipants:3,links:2,activeLinks:1,openPreDrafts:1,openPostSessions:1,draftAssessments:1});
  expect(p25.data.endDate).toBe('2025-12-31');
  const ok=await w.h.call(w.h.projects.handleAdminProjects,ids.admin,{status:'inactive',expectedUpdatedAt:w.P25.updated_at,confirmedImpact:p25.data.impactKey},'PATCH',U+'?id='+w.P25.id);
  expect(ok.status).toBe(200);
  // The 2026 project and its links are untouched; the 2025 link keeps its target and is now closed by the existing rule.
  const list=(await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,null,'GET',U+'?view=management')).data;
  const by=id=>list.links.find(l=>l.id===id);
  expect(by(w.L25.id)).toMatchObject({projectId:w.P25.id,projectActive:false,enabled:true});expect(by(w.L26.id)).toMatchObject({projectId:w.P26.id,projectActive:true});
  expect(list.projects.find(p=>p.id===w.P26.id)).toEqual({id:w.P26.id,companyId:w.A.id,name:'재취업 지원',startDate:'2026-01-01',endDate:'2026-12-31'});
  expect(list.projects.some(p=>p.id===w.P25.id)).toBe(false);
  expect(await statistics(w)).toEqual(before);
  // Link impact: the only active public pre link is flagged; the scoped one is not.
  const lp=await linkImpact(w,w.LP.id),l26=await linkImpact(w,w.L26.id),lpost=await linkImpact(w,w.LPOST.id);
  expect(lp.data.impact).toMatchObject({active:true,lastActivePublicPre:true,openPreDrafts:1});
  expect(l26.data.impact).toMatchObject({active:true,lastActivePublicPre:false,openPreDrafts:1,preSubmittedViaLinks:1});
  expect(lpost.data.impact).toMatchObject({active:false,openPostSessions:1});
  w.t.public_intakes.push({id:randomUUID(),link_id:w.LP.id,status:'draft',expires_at:future()});
  const stale=await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.LP.id,expectedUpdatedAt:w.LP.updatedAt,enabled:false,confirmedImpact:lp.data.impactKey},'PATCH',U);
  expect(stale.status).toBe(409);expect(stale.data).toMatchObject({error:'IMPACT_CHANGED',impact:{openPreDrafts:2}});expect(w.t.public_intake_links.find(l=>l.id===w.LP.id).enabled).toBe(true);
  const off=await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.LP.id,expectedUpdatedAt:w.LP.updatedAt,enabled:false,confirmedImpact:stale.data.impactKey},'PATCH',U);
  expect(off.status).toBe(200);expect(off.data.link.enabled).toBe(false);
  // Reactivation and the expiry rule are unchanged; a confirmation key on an enable is refused.
  expect((await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.LP.id,expectedUpdatedAt:off.data.link.updatedAt,enabled:true,confirmedImpact:'0'.repeat(32)},'PATCH',U)).status).toBe(400);
  const on=await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.LP.id,expectedUpdatedAt:off.data.link.updatedAt,enabled:true},'PATCH',U);expect(on.status).toBe(200);
  expect((await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.LP.id,expectedUpdatedAt:on.data.link.updatedAt,expiresAt:'2020-01-01T00:00:00Z'},'PATCH',U)).data.error).toBe('INVALID_EXPIRY');
  // A post link is refused while the server is not ready for post intakes (nothing configured in this fixture); impact views are admin only and organization scoped.
  expect((await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.LPOST.id,expectedUpdatedAt:w.LPOST.updatedAt,enabled:true},'PATCH',U)).data.error).toBe('POST_NOT_CONFIGURED');
  expect((await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.counselor,null,'GET',U+'?view=impact&linkId='+w.LP.id)).status).toBe(403);
  expect((await linkImpact(w,'not-a-link-id')).status).toBe(400);
  expect((await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,null,'GET',U+'?view=impact&linkId='+randomUUID())).status).toBe(404);
  expect((await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,null,'GET',U+'?linkId='+w.LP.id)).status).toBe(400);
  expect(await statistics(w)).toEqual(before);
});

test('active post links count in the activation/reopening impact; the last-public-pre check stays pre only',async()=>{
  const w=await world(),before=await statistics(w);
  const patch=(link,body)=>w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:link.id,expectedUpdatedAt:link.updatedAt,...body},'PATCH',U);
  const d0=await companyImpact(w,w.A.id),p0=await projectImpact(w,w.P26.id);
  expect(d0.data.impact).toMatchObject({links:3,activeLinks:2});expect(p0.data.impact).toMatchObject({links:2,activeLinks:1});
  // The server is ready for post intakes: activate the project post link and a public (no company/project) post link.
  w.h.state.postLinkEnabled=true;w.h.state.postMatchPepper='p'.repeat(24);
  const on=await patch(w.LPOST,{enabled:true});expect(on.status).toBe(200);
  const PP=await (async()=>{const body={linkId:randomUUID(),name:'공용 사후',phase:'post',companyId:null,projectId:null,expiresAt:null};
    const c=await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,body,'POST',U);expect(c.status).toBe(201);return c.data.link;})();
  const onPublic=await patch(PP,{enabled:true});expect(onPublic.status).toBe(200);
  // A confirmation taken before the activation no longer matches: nothing is written, the fresh counts come back.
  const stale=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.A.updated_at,confirmedImpact:d0.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(stale.status).toBe(409);expect(stale.data).toMatchObject({error:'IMPACT_CHANGED',impact:{mode:'deactivate',links:3,activeLinks:3}});
  expect(w.t.client_companies.find(c=>c.id===w.A.id).status).toBe('active');
  // The project and the company count the enabled post link; pre drafts and post sessions are still counted as before.
  const p1=await projectImpact(w,w.P26.id);
  expect(p1.data.impact).toMatchObject({links:2,activeLinks:2,openPreDrafts:1,openPostSessions:1});expect(p1.data.impactKey).not.toBe(p0.data.impactKey);
  // An expired or disabled post link is not active; it counts as a link only.
  w.t.public_intake_links.find(l=>l.id===w.LPOST.id).expires_at='2020-01-01T00:00:00Z';
  expect((await projectImpact(w,w.P26.id)).data.impact).toMatchObject({links:2,activeLinks:1});
  w.t.public_intake_links.find(l=>l.id===w.LPOST.id).expires_at=null;
  // Link impact: an active post link reports active, and it is never the "last public pre" nor hides it.
  const lpost=await linkImpact(w,w.LPOST.id),ppub=await linkImpact(w,PP.id),lp=await linkImpact(w,w.LP.id);
  expect(lpost.data.impact).toMatchObject({active:true,lastActivePublicPre:false,openPostSessions:1});
  expect(ppub.data.impact).toMatchObject({active:true,lastActivePublicPre:false});
  expect(lp.data.impact).toMatchObject({active:true,lastActivePublicPre:true});
  // Deactivating the public pre link while an active public post link exists still ends all public pre intakes (pre only).
  const preOff=await patch(w.LP,{enabled:false,confirmedImpact:lp.data.impactKey});expect(preOff.status).toBe(200);
  expect(w.t.public_intake_links.find(l=>l.id===PP.id).enabled).toBe(true);
  // Company deactivate then reactivate: the reopening count includes the enabled post link, and the ended-project count follows the project.
  const d1=await companyImpact(w,w.A.id);expect(d1.data.impact).toMatchObject({links:3,activeLinks:3});
  const closed=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.A.updated_at,confirmedImpact:d1.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(closed.status).toBe(200);
  const r=await companyImpact(w,w.A.id);
  expect(r.data.impact).toMatchObject({mode:'reactivate',links:3,reopenLinks:3,reopenEndedLinks:1});
  // Activation, deactivation and impact views never touch statistics, classifications or stored assessments.
  expect(await statistics(w)).toEqual(before);
});

test('6-C6 follow-up reactivation: reopening and ended-project links are counted, nothing changes in bulk, changed counts are confirmed again',async()=>{
  const w=await world(),before=await statistics(w),links=()=>structuredClone(w.t.public_intake_links);
  const d=await companyImpact(w,w.A.id);
  await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.A.updated_at,confirmedImpact:d.data.impactKey},'PATCH',U+'?id='+w.A.id);
  const kept=links();
  // P25 ended on 2025-12-31 (KST today is later), P26 runs through 2026-12-31. Both stay active while the company is closed.
  const r=await companyImpact(w,w.A.id);expect(r.status).toBe(200);
  expect(r.data.impact).toMatchObject({mode:'reactivate',linkedParticipants:5,projects:2,activeProjects:2,endedActiveProjects:1,links:3,reopenLinks:2,reopenEndedLinks:1,
    managers:{activeManagersWithAccess:0,managersWithoutOtherActiveCompany:0}});
  expect(r.data.impact).not.toHaveProperty('activeLinks');
  // The management list flags the ended-project link for the check route (projectEndDate), with no state change.
  const list=(await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,null,'GET',U+'?view=management')).data;
  expect(list.links.find(l=>l.id===w.L25.id)).toMatchObject({enabled:true,companyActive:false,projectEndDate:'2025-12-31'});
  expect(list.links.find(l=>l.id===w.LP.id).projectEndDate).toBeNull();
  // Someone disables the ended link meanwhile: the confirmed reactivation is refused with the fresh counts, nothing is written.
  const l25=w.t.public_intake_links.find(l=>l.id===w.L25.id);
  const off=await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.L25.id,expectedUpdatedAt:list.links.find(l=>l.id===w.L25.id).updatedAt,enabled:false},'PATCH',U);
  expect(off.status).toBe(200);
  const a=w.t.client_companies.find(c=>c.id===w.A.id);
  const stale=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'active',expectedUpdatedAt:a.updated_at,confirmedImpact:r.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(stale.status).toBe(409);expect(stale.data).toMatchObject({error:'IMPACT_CHANGED',impact:{mode:'reactivate',reopenLinks:1,reopenEndedLinks:0}});
  expect(a.status).toBe('inactive');
  const ok=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'active',expectedUpdatedAt:a.updated_at,confirmedImpact:stale.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(ok.status).toBe(200);expect(ok.data.company.status).toBe('active');
  // Only the link the administrator changed differs; projects and every other link keep their state.
  expect(links().filter(l=>l.id!==w.L25.id)).toEqual(kept.filter(l=>l.id!==w.L25.id));expect(l25.enabled).toBe(false);
  expect(w.t.client_projects.filter(p=>p.company_id===w.A.id).every(p=>p.status==='active')).toBe(true);
  // Project reactivation: an ended project reports its reopening links; the company must be active.
  const on=await w.h.call(w.h.publicIntakeLinks.handleAdminPublicIntakeLinks,ids.admin,{linkId:w.L25.id,expectedUpdatedAt:off.data.link.updatedAt,enabled:true},'PATCH',U);expect(on.status).toBe(200);
  const p25=w.t.client_projects.find(p=>p.id===w.P25.id),pd=await projectImpact(w,w.P25.id);
  expect((await w.h.call(w.h.projects.handleAdminProjects,ids.admin,{status:'inactive',expectedUpdatedAt:p25.updated_at,confirmedImpact:pd.data.impactKey},'PATCH',U+'?id='+w.P25.id)).status).toBe(200);
  const pr=await projectImpact(w,w.P25.id);
  expect(pr.data.impact).toMatchObject({mode:'reactivate',companyActive:true,projectEnded:true,links:1,reopenLinks:1,reopenEndedLinks:1,linkedParticipants:2});
  const p26=await projectImpact(w,w.P26.id);expect(p26.data.impact.mode).toBe('deactivate');
  const back=await w.h.call(w.h.projects.handleAdminProjects,ids.admin,{status:'active',expectedUpdatedAt:p25.updated_at,confirmedImpact:pr.data.impactKey},'PATCH',U+'?id='+w.P25.id);
  expect(back.status).toBe(200);expect(back.data.project.status).toBe('active');
  // Statistics, classifications and stored assessments are unchanged throughout.
  expect(await statistics(w)).toEqual(before);
});

test('company-manager feature off (default): login, existing token, issuance, grant, status, impact and direct APIs are closed',async()=>{
  const w=await world(),issue=await managers(w),m=await issue(w.A.id,'flag@example.invalid');
  expect((await w.h.call(w.h.login,null,{loginId:'flag@example.invalid',password:'Changed-manager-123!'})).status).toBe(200);
  const capability=()=>w.h.call(w.h.login,null,undefined,'GET',U+'?view=company-manager-availability');
  expect((await capability()).data).toEqual({companyManagerEnabled:true});
  w.h.state.managerEnabled=false;
  const reads=w.h.state.reads.length,writes=w.h.state.writes.length;
  const closed=await capability();
  expect(closed.data).toEqual({companyManagerEnabled:false});
  expect(closed.headers.get('cache-control')).toBe('no-store');
  expect(w.h.state.reads.length).toBe(reads);
  expect(w.h.state.writes.length).toBe(writes);
  expect((await w.h.call(w.h.account.handleAccount,ids.admin)).data.companyManagerEnabled).toBe(false);
  const internalId=w.t.server_login_lookup.find(r=>r.user_id===m.managerId).login_id;
  expect((await w.h.call(w.h.login,null,{loginId:internalId,password:'Changed-manager-123!'})).data).toEqual({error:'INVALID_CREDENTIALS'});
  // No token is issued: the e-mail login is refused before any account read, also for an unknown address.
  for(const loginId of ['flag@example.invalid','nobody@example.invalid']){
    const r=await w.h.call(w.h.login,null,{loginId,password:'Changed-manager-123!'});
    expect(r.status).toBe(503);expect(r.data).toEqual({error:'MANAGER_LOGIN_UNAVAILABLE'});
  }
  // Other roles keep their login.
  expect((await w.h.call(w.h.login,null,{loginId:'admin01',password:'Fixture-password-123!'})).status).toBe(200);
  // A token issued earlier is refused by every manager API.
  for(const r of [await ctx(w,m.managerId),await progress(w,m.managerId,w.A.id),await w.h.call(w.h.account.handleAccount,m.managerId),
    await w.h.call(w.h.manager.handleCompanyManager,m.managerId,{action:'change-password',password:'Another-manager-123!'})])expect([403,503]).toContain(r.status);
  // Administrator management is closed: list, impact, issuance, grant, status and deletion; nothing is written.
  const snapshot=structuredClone({a:w.t.company_manager_accounts,b:w.t.company_manager_access,c:w.t.company_manager_registration_requests});
  for(const [body,query] of [[null,''],[null,'&view=impact&managerId='+m.managerId],[null,'&view=available'],
    [{name:'새 담당',email:'new@example.invalid',phone:'01000000000',requestId:randomUUID()},''],[{action:'grant',managerId:m.managerId},''],
    [{action:'status',managerId:m.managerId,status:'suspended'},''],[{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'active',confirmedImpact:'0'.repeat(32)},'']]){
    const r=await adminM(w,w.B.id,body,body?(body.action?'PATCH':'POST'):'GET',query);expect(r.status).toBe(503);expect(r.data.error).toBe('MANAGER_NOT_CONFIGURED');
  }
  expect({a:w.t.company_manager_accounts,b:w.t.company_manager_access,c:w.t.company_manager_registration_requests}).toEqual(snapshot);
  // Company impact does not read manager tables while the feature is off.
  expect((await companyImpact(w,w.A.id)).data.impact.managers).toBeNull();
});

async function managers(w){
  const issue=async(companyId,email)=>{
    const r=await w.h.call(w.h.managers.handleAdminCompanyManagers,ids.admin,{name:'합성 담당자',email,phone:'01000000000',requestId:randomUUID()},'POST',U+'?companyId='+companyId);
    expect(r.status).toBe(201);await w.h.call(w.h.manager.handleCompanyManager,r.data.managerId,{action:'change-password',password:'Changed-manager-123!'});return r.data;
  };
  return issue;
}
const ctx=(w,id,companyId=null)=>w.h.call(w.h.manager.handleCompanyManager,id,null,'GET',U+(companyId?'?companyId='+companyId:''));
const progress=(w,id,companyId)=>w.h.call(w.h.managerProgress.handleCompanyManagerProgress,id,null,'GET',U+'?companyId='+companyId);
const adminM=(w,companyId,body=null,method=body?'PATCH':'GET',query='')=>w.h.call(w.h.managers.handleAdminCompanyManagers,ids.admin,body,method,U+'?companyId='+companyId+query);

test('inactive company closes only that company to its managers; other companies and admin statistics stay',async()=>{
  const w=await world(),issue=await managers(w),m=await issue(w.A.id,'multi@example.invalid');
  expect((await adminM(w,w.B.id,{action:'grant',managerId:m.managerId})).status).toBe(200);
  expect((await ctx(w,m.managerId)).data.companies.map(c=>c.id).sort()).toEqual([w.A.id,w.B.id].sort());
  const before=await statistics(w),progressB=strip((await progress(w,m.managerId,w.B.id)).data);
  const impact=await companyImpact(w,w.A.id);expect(impact.data.impact.managers).toEqual({activeManagersWithAccess:1,managersWithoutOtherActiveCompany:0});
  const off=await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.A.updated_at,confirmedImpact:impact.data.impactKey},'PATCH',U+'?id='+w.A.id);
  expect(off.status).toBe(200);
  expect((await ctx(w,m.managerId)).data.companies).toEqual([{id:w.B.id,name:w.B.name}]);
  expect((await ctx(w,m.managerId,w.A.id)).status).toBe(403);expect((await progress(w,m.managerId,w.A.id)).status).toBe(403);
  expect(strip((await progress(w,m.managerId,w.B.id)).data)).toEqual(progressB);
  expect((await w.h.call(w.h.account.handleAccount,m.managerId)).data.companies).toEqual([{id:w.B.id,name:w.B.name}]);
  // Access rows are kept; the admin list says the company is inactive. Internal statistics are unchanged.
  expect(w.t.company_manager_access.filter(a=>a.manager_user_id===m.managerId)).toHaveLength(2);
  expect((await adminM(w,w.A.id)).data).toMatchObject({companyActive:false,managers:[{id:m.managerId,status:'active'}]});
  expect(await statistics(w)).toEqual(before);
  // A manager whose only company is inactive keeps an empty, non-failing context (no counts at all).
  const solo=await issue(w.B.id,'solo@example.invalid');
  const bImpact=await companyImpact(w,w.B.id);expect(bImpact.data.impact.managers).toEqual({activeManagersWithAccess:2,managersWithoutOtherActiveCompany:2});
  await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:w.B.updated_at},'PATCH',U+'?id='+w.B.id);
  expect((await ctx(w,solo.managerId)).data).toEqual({profile:{role:'company_manager'},mustChangePassword:false,companies:[]});
  expect((await progress(w,solo.managerId,w.B.id)).status).toBe(403);
  // Reactivation (same company, new contract = new project) restores the existing access.
  const a=w.t.client_companies.find(c=>c.id===w.A.id);
  expect((await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'active',expectedUpdatedAt:a.updated_at},'PATCH',U+'?id='+w.A.id)).status).toBe(200);
  expect((await progress(w,m.managerId,w.A.id)).status).toBe(200);
});

test('manager deletion is closed until the c06 SQL exists; then it revokes every access and keeps all data',async()=>{
  const w=await world(),issue=await managers(w),m=await issue(w.A.id,'delete@example.invalid'),other=await issue(w.A.id,'keep@example.invalid');
  await adminM(w,w.B.id,{action:'grant',managerId:m.managerId});
  const tokenBefore=m.managerId;
  // Not applied: list and impact say unavailable, deletion answers 503 and changes nothing.
  expect((await adminM(w,w.A.id)).data.deleteAvailable).toBe(false);
  const early=await adminM(w,w.A.id,null,'GET','&view=impact&managerId='+m.managerId);expect(early.data.deleteAvailable).toBe(false);
  const closed=await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'active',confirmedImpact:early.data.impactKey});
  expect(closed.status).toBe(503);expect(closed.data.error).toBe('MANAGER_DELETE_UNAVAILABLE');
  // The irreversible path never skips the impact confirmation (6-C6 follow-up), with or without the DB change.
  const skipped=await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'active'});
  expect(skipped.status).toBe(400);expect(skipped.data.error).toBe('IMPACT_CONFIRMATION_REQUIRED');
  expect(w.t.company_manager_accounts.find(a=>a.user_id===m.managerId).status).toBe('active');
  w.h.state.managerDeleteApplied=true;
  const before=await statistics(w),snapshot=structuredClone({access:w.t.company_manager_access,lookup:w.t.server_login_lookup,profiles:w.t.user_profiles,requests:w.t.company_manager_registration_requests});
  const impact=await adminM(w,w.A.id,null,'GET','&view=impact&managerId='+m.managerId);
  expect(impact.data).toMatchObject({managerId:m.managerId,status:'active',deleteAvailable:true,impact:{companies:2,activeCompanies:2,dataPreserved:true}});
  // The impact changes (company B closed) after the confirmation: refused, fresh counts returned, nothing written.
  const b=w.t.client_companies.find(c=>c.id===w.B.id);
  await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'inactive',expectedUpdatedAt:b.updated_at},'PATCH',U+'?id='+w.B.id);
  const requestId=randomUUID();
  const changed=await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId,expectedStatus:'active',confirmedImpact:impact.data.impactKey});
  expect(changed.status).toBe(409);expect(changed.data).toMatchObject({error:'IMPACT_CHANGED',impact:{companies:2,activeCompanies:1}});
  expect(w.t.company_manager_access_events).toHaveLength(0);
  // Stale expected status, other organization's admin and other roles are refused.
  expect((await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'suspended',confirmedImpact:changed.data.impactKey})).data.error).toBe('MANAGER_STATUS_CONFLICT');
  expect((await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'active'})).data.error).toBe('IMPACT_CONFIRMATION_REQUIRED');
  expect(w.t.company_manager_access_events).toHaveLength(0);
  expect((await w.h.call(w.h.managers.handleAdminCompanyManagers,ids.counselor,{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'active'},'PATCH',U+'?companyId='+w.A.id)).status).toBe(403);
  expect((await w.h.call(w.h.managers.handleAdminCompanyManagers,m.managerId,{action:'delete',managerId:other.managerId,requestId:randomUUID(),expectedStatus:'active'},'PATCH',U+'?companyId='+w.A.id)).status).toBe(403);
  // Response lost: the same request returns the same result, once.
  w.h.state.loseManagerDeleteResponse=true;
  const lost=await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId,expectedStatus:'active',confirmedImpact:changed.data.impactKey});
  expect(lost.status).toBe(503);expect(lost.data.error).toBe('MANAGER_OUTCOME_UNKNOWN');
  const retry=await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId,expectedStatus:'active',confirmedImpact:changed.data.impactKey});
  expect(retry.status).toBe(200);expect(retry.data).toEqual({companyId:w.A.id,managerId:m.managerId,action:'delete',status:'deleted',requestId});
  expect(w.t.company_manager_access_events).toHaveLength(1);
  expect(Object.keys(w.t.company_manager_access_events[0]).sort()).toEqual(['actor_id','after_status','before_status','changed_at','manager_user_id','organization_id','request_id']);
  // A different request on the deleted account is denied; reuse of the request id with other content conflicts.
  expect((await adminM(w,w.A.id,{action:'delete',managerId:m.managerId,requestId:randomUUID(),expectedStatus:'active',confirmedImpact:'0'.repeat(32)})).data.error).toBe('MANAGER_STATUS_DENIED');
  const otherKey=(await adminM(w,w.A.id,null,'GET','&view=impact&managerId='+other.managerId)).data.impactKey;
  expect((await adminM(w,w.A.id,{action:'delete',managerId:other.managerId,requestId,expectedStatus:'active',confirmedImpact:otherKey})).data.error).toBe('MANAGER_STATUS_CONFLICT');
  // Login, the existing token, direct API calls, reactivation, new grants and revocation are all refused.
  expect((await w.h.call(w.h.login,null,{loginId:'delete@example.invalid',password:'Changed-manager-123!'})).status).toBe(401);
  expect((await w.h.call(w.h.login,null,{loginId:'keep@example.invalid',password:'Changed-manager-123!'})).status).toBe(200);
  for(const r of [await ctx(w,tokenBefore),await progress(w,tokenBefore,w.A.id),await w.h.call(w.h.account.handleAccount,tokenBefore),
    await w.h.call(w.h.manager.handleCompanyManager,tokenBefore,{action:'change-password',password:'Another-manager-123!'})])expect(r.status).toBe(403);
  expect((await adminM(w,w.A.id,{action:'status',managerId:m.managerId,status:'active'})).data.error).toBe('MANAGER_DELETED');
  expect((await adminM(w,w.A.id,{action:'revoke',managerId:m.managerId})).data.error).toBe('MANAGER_DELETED');
  const c=w.t.client_companies.find(x=>x.id===w.B.id);
  await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,{status:'active',expectedUpdatedAt:c.updated_at},'PATCH',U+'?id='+w.B.id);
  const third=(await w.h.call(w.h.companies.handleAdminCompanies,ids.admin,companyBody('합성 고객사 다'),'POST',U)).data.company;
  expect((await adminM(w,third.id,{action:'grant',managerId:m.managerId})).data.error).toBe('MANAGER_DELETED');
  expect((await adminM(w,third.id,null,'GET','&view=available')).data.availableManagers.map(x=>x.id)).not.toContain(m.managerId);
  // DB guards (c06 triggers) hold even for a write that bypasses the Edge checks.
  const direct=await w.h.db.from('company_manager_accounts').update({status:'active'}).eq('user_id',m.managerId).select('user_id').maybeSingle();expect(direct.error.code).toBe('22023');
  const grant=await w.h.db.from('company_manager_access').insert({organization_id:ids.org,company_id:third.id,manager_user_id:m.managerId}).select('manager_user_id').maybeSingle();expect(grant.error.code).toBe('22023');
  // Everything is kept: account row, Auth user, login mapping, profile, access rows, registration request; the list shows the state.
  expect(w.t.company_manager_access).toEqual(snapshot.access);expect(w.t.server_login_lookup).toEqual(snapshot.lookup);
  expect(w.t.user_profiles).toEqual(snapshot.profiles);expect(w.t.company_manager_registration_requests).toEqual(snapshot.requests);
  expect(w.h.state.users[m.managerId]).toBeTruthy();expect(w.h.state.deleted||[]).toHaveLength(0);
  expect((await adminM(w,w.A.id)).data.managers.find(x=>x.id===m.managerId).status).toBe('deleted');
  expect((await ctx(w,other.managerId)).status).toBe(200);
  expect(await statistics(w)).toEqual(before);
  // The issuing e-mail is never reusable.
  expect((await w.h.call(w.h.managers.handleAdminCompanyManagers,ids.admin,{name:'재사용',email:'delete@example.invalid',phone:'01000000000',requestId:randomUUID()},'POST',U+'?companyId='+w.A.id)).status).toBe(409);
});

test('concurrent and duplicate deletions record one event; a grant racing a deletion never leaves usable access',async()=>{
  const w=await world(),issue=await managers(w),m=await issue(w.A.id,'race@example.invalid');w.h.state.managerDeleteApplied=true;
  const key=async id=>(await adminM(w,w.A.id,null,'GET','&view=impact&managerId='+id)).data.impactKey;
  const requestId=randomUUID(),body={action:'delete',managerId:m.managerId,requestId,expectedStatus:'active',confirmedImpact:await key(m.managerId)};
  const results=await Promise.all([adminM(w,w.A.id,body),adminM(w,w.A.id,body),adminM(w,w.A.id,{...body,requestId:randomUUID()})]);
  expect(results.filter(r=>r.status===200).length).toBeGreaterThanOrEqual(2);
  expect(results.every(r=>r.status===200||['MANAGER_STATUS_DENIED','MANAGER_STATUS_CONFLICT'].includes(r.data.error))).toBe(true);
  expect(w.t.company_manager_access_events).toHaveLength(1);
  const [g]=await Promise.all([adminM(w,w.B.id,{action:'grant',managerId:m.managerId})]);
  expect(g.data.error).toBe('MANAGER_DELETED');expect((await ctx(w,m.managerId)).status).toBe(403);
  // A DB failure during deletion reports an unknown outcome and writes nothing.
  const n=await issue(w.A.id,'fail@example.invalid');w.h.state.failManagerDelete=true;
  expect((await adminM(w,w.A.id,{action:'delete',managerId:n.managerId,requestId:randomUUID(),expectedStatus:'active',confirmedImpact:await key(n.managerId)})).data.error).toBe('MANAGER_OUTCOME_UNKNOWN');
  expect(w.t.company_manager_accounts.find(a=>a.user_id===n.managerId).status).toBe('active');
});

test('c06 SQL proposal: reviewed CHECK, no data deletion, guards, append-only history and service-role-only RPC',()=>{
  const sql=fs.readFileSync('supabase/proposals/c06-company-manager-deletion.sql','utf8'),rb=fs.readFileSync('supabase/proposals/c06-company-manager-deletion.rollback.sql','utf8');
  expect(sql).toContain("CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text])))");
  expect(sql).toContain("check (status in ('active','suspended','deleted'))");
  expect(sql).toMatch(/before update of status on public\.company_manager_accounts/);expect(sql).toMatch(/before insert on public\.company_manager_access/);
  expect(sql).toContain('for update');expect(sql).toContain("errcode='22023'");expect(sql).toContain('grant select on table public.company_manager_access_events to service_role');
  expect(sql).toContain('grant execute on function public.secondcareer_delete_company_manager_v1(uuid,uuid,uuid,text,uuid) to service_role');
  expect(sql).not.toMatch(/delete from|drop table|truncate|auth\.users/i);
  expect(rb).toContain('C06_ROLLBACK_REFUSED');expect(rb).not.toMatch(/delete from|truncate/i);
});
