// STEP 4 / REQ-C-010: the individual pre/post comparison is administrator-only.
// Local protocol mock (server-harness.cjs): the real handler code over mock tables. It checks function code and
// the role/organization rules; it is not PostgreSQL, RLS or Auth, and the database-level block is reviewed in
// supabase/proposals/b01-post-identity-link.sql (restrictive policies) but not executed.
import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const P={a:'30000000-0000-4000-8000-0000000000a1',draft:'30000000-0000-4000-8000-0000000000a2',nopost:'30000000-0000-4000-8000-0000000000a3',foreign:'30000000-0000-4000-8000-0000000000a4'};
const PRE=[1,2,3,4,5,5,4,3,2,1,3,3,3,1,5],POST=[5,5,5,4,4,4,3,3,3,2,2,2,1,1,1];
let satFixture;
function seed(){
 const h=harness(),t=h.state.tables;t.participants.length=0;h.state.postEnabled=true;
 const options=require_('../../supabase/functions/secondcareer-assessment/js/03-options.js');
 satFixture={q1:5,q2:4,q3a:3,q3b:2,q3c:1,q5fit:5,d32:[options.OPT['sat.d32'][0]],d33:options.OPT['sat.d33'].slice(0,options.LIM['sat.d33']),d34:[options.OPT['sat.d34'][1]],d35:[options.OPT['sat.d35'][0]],q7:[options.OPT['sat.q7'][1]],q7txt:'비교 의견'};
 const add=(id,org,counselor,post)=>{
  t.participants.push({id,organization_id:org,counselor_user_id:counselor,auth_user_id:'u-'+id,display_name:'가상-'+id.slice(-2),phone:'01000000000',company_name:'가 기업'});
  t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:'submitted',answers:{pre:[...PRE],reg:{},goal:{},expect:{},done:{},preDate:'2026-10-01'},result:{},updated_at:'2026-10-01T00:00:00.000Z',submitted_at:'2026-10-01T00:00:00.000Z'});
  if(post==='submitted')t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'submitted',answers:{post:[...POST],sat:structuredClone(satFixture)},updated_at:'2026-11-01T00:00:00.000Z',submitted_at:'2026-11-01T00:00:00.000Z'});
  if(post==='draft')t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'draft',answers:{post:[...POST],sat:{q7txt:'초안 의견'}},updated_at:'2026-11-01T00:00:00.000Z',submitted_at:null});
 };
 add(P.a,ids.org,ids.counselor,'submitted');add(P.draft,ids.org,ids.counselor,'draft');add(P.nopost,ids.org,ids.counselor,null);add(P.foreign,'other-org',ids.other,'submitted');
 return h;
}
import {createRequire as cr} from 'node:module';const require_=cr(import.meta.url);
const get=(h,token,id,extra='')=>h.call(h.adminPostCompare.handleAdminPostCompare,token,undefined,'GET','https://fixture.invalid/?id='+encodeURIComponent(id)+extra);

test('an administrator reads the submitted comparison of a participant in the own organization',async()=>{
 const h=seed(),{toScore,ITEMS_PER_AREA}=require_('../../supabase/functions/secondcareer-assessment/js/02-eval-config.js');
 const r=await get(h,ids.admin,P.a);expect(r.status).toBe(200);
 expect(Object.keys(r.data).sort()).toEqual(['areas','evaluationVersion','items','participantId','postSubmittedAt','preDate','preSubmittedAt','sat']);
 const area=(a,i)=>toScore(a.slice(i*ITEMS_PER_AREA,(i+1)*ITEMS_PER_AREA).reduce((x,y)=>x+y,0));
 expect(r.data.areas).toEqual([0,1,2,3,4].map(i=>({pre:area(PRE,i),post:area(POST,i),diff:Math.round((area(POST,i)-area(PRE,i))*10)/10})));
 expect(r.data.items).toEqual({pre:PRE,post:POST});expect(r.data.sat).toEqual(satFixture);expect(r.data.participantId).toBe(P.a);
 const text=JSON.stringify(r.data);for(const word of ['가상-','01000000000','display_name','counselor','auth_user'])expect(text).not.toContain(word);
});
test('counselors, participants, other organizations and anonymous callers never receive the comparison',async()=>{
 const h=seed();
 expect((await get(h,null,P.a)).status).toBe(401);
 for(const token of [ids.counselor,ids.participant,ids.other])expect((await get(h,token,P.a)).status,String(token)).toBe(403);
 // The counselor function has no comparison path either: the assigned counselor of a submitted pair is refused.
 const viaCounselor=await h.call(h.assessment,ids.counselor,undefined,'GET','https://fixture.invalid/?compare='+P.a);
 expect(viaCounselor.status).toBe(403);expect(viaCounselor.data).toEqual({error:'FORBIDDEN'});
 const viaParticipant=await h.call(h.assessment,ids.participant,undefined,'GET','https://fixture.invalid/?compare='+P.a);expect(viaParticipant.status).toBe(403);
});
test('an administrator is limited to the own organization and to submitted pre and post',async()=>{
 const h=seed();
 for(const id of [P.foreign,P.draft,P.nopost,'30000000-0000-4000-8000-0000000000ff']){const r=await get(h,ids.admin,id);expect(r.status,id).toBe(403);expect(r.data).toEqual({error:'NOT_AVAILABLE'})}
 expect(JSON.stringify((await get(h,ids.admin,P.draft)).data)).not.toContain('초안 의견');
 for(const bad of ['not-a-uuid','']){expect((await get(h,ids.admin,bad)).status).toBe(400)}
 expect((await h.call(h.adminPostCompare.handleAdminPostCompare,ids.admin,undefined,'GET','https://fixture.invalid/')).status).toBe(400);
 expect((await get(h,ids.admin,P.a,'&organizationId=other-org')).status).toBe(400);
 const wrongCompany=await get(h,ids.admin,P.a,'&companyId=30000000-0000-4000-8000-0000000000fe');expect(wrongCompany.status).toBe(403);
 expect((await h.call(h.adminPostCompare.handleAdminPostCompare,ids.admin,{x:1},'POST','https://fixture.invalid/')).status).toBe(405);
});
test('closed when the post feature flag is off and fails closed on inconsistent stored state',async()=>{
 const h=seed();h.state.postEnabled=false;const closed=await get(h,ids.admin,P.a);expect(closed.status).toBe(503);expect(closed.data).toEqual({error:'POST_NOT_CONFIGURED'});
 h.state.postEnabled=true;
 h.state.tables.assessments.find(a=>a.id==='post-'+P.a).answers.post[0]=9;
 const bad=await get(h,ids.admin,P.a);expect(bad.status).toBe(500);expect(JSON.stringify(bad.data)).not.toContain('"items"');
 const h2=seed();h2.state.tables.assessments.push({...h2.state.tables.assessments.find(a=>a.id==='post-'+P.a),id:'dup'});
 expect((await get(h2,ids.admin,P.a)).status).toBe(500);
});
