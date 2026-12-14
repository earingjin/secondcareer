// STEP 4 follow-up (server protocol mock; the real handler code over mock tables, not PostgreSQL/Auth):
//  - counselor guidance for the no-login post link: status and a link id only, from ACTIVE links that cover the participant
//  - admin directory post STATUS (no answers) and the comparison opening for the no-login flag alone
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{harness,ids}=require('./server-harness.cjs');
const opt=require('../../supabase/functions/secondcareer-assessment/js/03-options.js');
const SAT={q1:5,q2:4,q3a:3,q3b:2,q3c:1,q5fit:5,d32:[opt.OPT['sat.d32'][0]],d33:opt.OPT['sat.d33'].slice(0,opt.LIM['sat.d33']),d34:[opt.OPT['sat.d34'][1]],d35:[opt.OPT['sat.d35'][0]],q7:[opt.OPT['sat.q7'][1]]};
const U=n=>`50000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const C={on:U(1),off:U(2)},PR={on:U(11),off:U(12),otherCompany:U(13)},L={org:U(21),project:U(22),offProject:U(23),disabled:U(24),expired:U(25),pre:U(26),foreignOrg:U(27),offCompany:U(28)};
const P={plain:U(31),project:U(32),inactiveProject:U(33),inactiveCompany:U(34),other:U(35),submittedPost:U(36),preDraft:U(37)};
const PRE=[1,2,3,4,5,5,4,3,2,1,3,3,3,1,5],POST=[5,5,5,4,4,4,3,3,3,2,2,2,1,1,1];

function seed({postLink=true,login=false}={}){
 const h=harness(),t=h.state.tables;t.participants.length=0;h.state.postEnabled=login;t.post_approvals??=[];h.state.postLinkEnabled=postLink;
 t.client_companies.push({id:C.on,organization_id:ids.org,name:'활성 고객사',status:'active'},{id:C.off,organization_id:ids.org,name:'비활성 고객사',status:'inactive'});
 t.client_projects.push({id:PR.on,organization_id:ids.org,company_id:C.on,name:'활성 프로젝트',status:'active'},{id:PR.off,organization_id:ids.org,company_id:C.on,name:'중지 프로젝트',status:'inactive'},
  {id:PR.otherCompany,organization_id:ids.org,company_id:C.off,name:'비활성 고객사 프로젝트',status:'active'});
 const link=(id,over={})=>t.public_intake_links.push({id,organization_id:ids.org,company_id:null,project_id:null,phase:'post',enabled:true,expires_at:null,created_at:'2026-12-01T00:00:00Z',name:'관리자만 보는 링크 이름',...over});
 link(L.org);link(L.project,{company_id:C.on,project_id:PR.on});link(L.offProject,{company_id:C.on,project_id:PR.off});link(L.disabled,{enabled:false,company_id:C.on,project_id:PR.on,phase:'post'});
 link(L.expired,{expires_at:'2020-01-01T00:00:00Z'});link(L.pre,{phase:'pre'});link(L.foreignOrg,{organization_id:'other-org'});
 const add=(id,over={},pre='submitted',post=null)=>{
  t.participants.push({id,organization_id:ids.org,counselor_user_id:ids.counselor,auth_user_id:over.anon?null:'u-'+id,display_name:'가상-'+id.slice(-2),phone:'01000000000',company_name:'가 기업',company_id:null,project_id:null,...over.p});
  t.server_login_lookup.push({user_id:'u-'+id,login_id:'p'+id.slice(-7),internal_email:'x-'+id+'@example.invalid'});
  if(pre)t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:pre,answers:{pre:[...PRE],reg:{},goal:{},expect:{},done:{},preDate:'2026-10-01'},result:{},updated_at:'2026-10-01T00:00:00.000Z',submitted_at:pre==='submitted'?'2026-10-01T00:00:00.000Z':null});
  if(post==='submitted')t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'submitted',answers:{post:[...POST],sat:structuredClone(SAT)},updated_at:'2026-11-01T00:00:00.000Z',submitted_at:'2026-11-01T00:00:00.000Z'});
  if(post==='draft')t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'draft',answers:{post:[...POST]},updated_at:'2026-11-01T00:00:00.000Z',submitted_at:null});
 };
 add(P.plain,{anon:true});
 add(P.project,{p:{company_id:C.on,project_id:PR.on}});
 add(P.inactiveProject,{p:{company_id:C.on,project_id:PR.off}});
 add(P.inactiveCompany,{p:{company_id:C.off,project_id:PR.otherCompany}});
 add(P.other,{p:{counselor_user_id:'someone-else'}});
 add(P.submittedPost,{},'submitted','submitted');
 add(P.preDraft,{},'draft','draft');
 return h;
}
const read=(h,token=ids.counselor)=>h.call(h.assessment,token,undefined,'GET','https://fixture.invalid/');
const dir=(h,token=ids.admin)=>h.call(h.directory.handleAdminDirectory,token,undefined,'GET','https://fixture.invalid/?includeAssignments=true');
const compare=(h,id)=>h.call(h.adminPostCompare.handleAdminPostCompare,ids.admin,undefined,'GET','https://fixture.invalid/?id='+encodeURIComponent(id));

test.describe('counselor guidance for the no-login post link',()=>{
 test('closed by default: no link flag means no guidance and no post fields at all',async()=>{
  const h=seed({postLink:false});const r=await read(h);expect(r.status).toBe(200);
  for(const key of ['postLinks','postLinkEnabled','postAssessments','postApprovals'])expect(r.data,key).not.toHaveProperty(key);
 });
 test('with the link flag only: status, the flag and one active link id per participant; no login-path approvals',async()=>{
  const h=seed();const r=await read(h);expect(r.status).toBe(200);
  expect(r.data.postLinkEnabled).toBe(true);expect(r.data).not.toHaveProperty('postApprovals');
  expect(Array.isArray(r.data.postAssessments)).toBe(true);
  // A project participant gets the project link; others the organization-wide link; the pre-assessment draft is still listed.
  expect(r.data.postLinks[P.project]).toBe(L.project);
  expect(r.data.postLinks[P.plain]).toBe(L.org);expect(r.data.postLinks[P.submittedPost]).toBe(L.org);
  // Inactive project / inactive company: the participant's own classification blocks guidance (server will refuse them too).
  expect(r.data.postLinks).not.toHaveProperty(P.inactiveProject);expect(r.data.postLinks).not.toHaveProperty(P.inactiveCompany);
  // Never another counselor's participant; never the link's admin data (name, scope) or any answers.
  expect(r.data.postLinks).not.toHaveProperty(P.other);
  const text=JSON.stringify(r.data.postLinks);for(const word of ['관리자만 보는','organization','company_id','answers'])expect(text).not.toContain(word);
  expect(Object.values(r.data.postLinks).every(v=>[L.org,L.project].includes(v))).toBe(true);
 });
 test('disabled, expired, pre-phase, other-organization and inactive-target links are never offered',async()=>{
  const h=seed(),t=h.state.tables;
  t.public_intake_links.splice(0,t.public_intake_links.length,...t.public_intake_links.filter(l=>[L.disabled,L.expired,L.pre,L.foreignOrg,L.offProject].includes(l.id)));
  const r=await read(h);expect(r.status).toBe(200);expect(r.data.postLinks).toEqual({});
  // An org-wide link whose company is inactive (cannot be created by the UI, but state may change later) is not offered either.
  t.public_intake_links.push({id:L.offCompany,organization_id:ids.org,company_id:C.off,project_id:null,phase:'post',enabled:true,expires_at:null,created_at:'2026-12-02T00:00:00Z'});
  expect((await read(h)).data.postLinks).toEqual({});
 });
 test('a lookup failure removes guidance but never the counselor list',async()=>{
  const h=seed();h.state.failReadsOf='client_companies';const r=await read(h);
  expect(r.status).toBe(200);expect(r.data.participants.length).toBeGreaterThan(0);expect(r.data.postLinks).toEqual({});
 });
 test('login-path flag keeps approvals alongside the link guidance during the transition',async()=>{
  const h=seed({login:true});const r=await read(h);expect(r.status).toBe(200);
  expect(Array.isArray(r.data.postApprovals)).toBe(true);expect(r.data.postLinkEnabled).toBe(true);expect(r.data.postLinks[P.plain]).toBe(L.org);
 });
 test('participants never receive guidance data',async()=>{
  const h=seed();const r=await read(h,ids.participant);
  for(const key of ['postLinks','postLinkEnabled'])expect(r.data||{},key).not.toHaveProperty(key);
 });
});

test.describe('admin directory post status and the comparison without the login-path flag',()=>{
 test('status only (none/draft/submitted), and only when a post feature is on',async()=>{
  const h=seed(),r=await dir(h);expect(r.status).toBe(200);
  const by=id=>r.data.participants.find(p=>p.id===id);
  expect(by(P.submittedPost).postStatus).toBe('submitted');expect(by(P.preDraft).postStatus).toBe('draft');expect(by(P.plain).postStatus).toBe('none');
  const text=JSON.stringify(r.data);expect(text).not.toContain('"post":');expect(text).not.toContain('answers');
  h.state.postLinkEnabled=false;const off=await dir(h);
  expect(off.data.participants.every(p=>!('postStatus' in p))).toBe(true);
 });
 test('the comparison opens with the no-login flag alone, only for the administrator, and not without any flag',async()=>{
  const h=seed();
  const ok=await compare(h,P.submittedPost);expect(ok.status).toBe(200);expect(ok.data.items).toEqual({pre:PRE,post:POST});
  h.state.postLinkEnabled=false;expect((await compare(h,P.submittedPost)).status).toBe(503);
  h.state.postLinkEnabled=true;expect((await h.call(h.adminPostCompare.handleAdminPostCompare,ids.counselor,undefined,'GET','https://fixture.invalid/?id='+P.submittedPost)).status).toBe(403);
 });
});
