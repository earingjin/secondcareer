// REQ-A-005 admin individual report against the local protocol mock (server-harness.cjs).
// The counselor report comes from the real secondcareer-assessment handler code and the
// admin report from secondcareer-admin-report, both over the same mock tables. This checks
// function code, rendering and the browser flow; not real Postgres, RLS, Auth or deployment.
import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const seedAnswers=(()=>{const d=JSON.parse(fs.readFileSync(new URL('../snapshot/fixture.json',import.meta.url),'utf8')).db[0];return {answers:Object.fromEntries(['reg','goal','pre','expect','done','preDate'].map(k=>[k,d[k]])),result:d.result}})();
const C2='10000000-0000-4000-8000-000000000005';
const P={submitted:'30000000-0000-4000-8000-000000000001',draft:'30000000-0000-4000-8000-000000000002',none:'30000000-0000-4000-8000-000000000003',otherCounselor:'30000000-0000-4000-8000-000000000004',otherOrg:'30000000-0000-4000-8000-000000000005',missing:'30000000-0000-4000-8000-0000000000ff'};

function seed(){
  const h=harness(),t=h.state.tables;t.participants.length=0;
  t.user_profiles.push({user_id:C2,organization_id:ids.org,role:'counselor',display_name:'김상담'});h.state.users[C2]={id:C2,app_metadata:{}};
  t.server_login_lookup.push({user_id:C2,login_id:'counsel02',internal_email:'c2@example.invalid'});
  const add=(id,org,counselor,status,name,company)=>{
    t.participants.push({id,organization_id:org,counselor_user_id:counselor,auth_user_id:'u-'+id,display_name:name,phone:'01000000000',company_name:company});
    t.server_login_lookup.push({user_id:'u-'+id,login_id:'p'+id.slice(-7),internal_email:'x-'+id+'@example.invalid'});
    if(status)t.assessments.push({id:'a-'+id,participant_id:id,phase:'pre',status,answers:structuredClone(seedAnswers.answers),result:status==='submitted'?structuredClone(seedAnswers.result):null,updated_at:'2026-10-01T00:00:00Z',submitted_at:status==='submitted'?'2026-10-01T00:00:00Z':null});
  };
  add(P.submitted,ids.org,ids.counselor,'submitted','보고서대상','가 기업');
  add(P.draft,ids.org,ids.counselor,'draft','임시저장대상','가 기업');
  add(P.none,ids.org,ids.counselor,null,'미시작대상','나 기업');
  add(P.otherCounselor,ids.org,C2,'submitted','다른담당대상','나 기업');
  add(P.otherOrg,'other-org',ids.other,'submitted','다른조직대상','비밀 기업');
  // A counselor edit history entry: shown in the counselor's panel, not in the admin view.
  const before=structuredClone(seedAnswers.answers);before.reg.name='수정전이름';
  t.assessment_history.push({assessment_id:'a-'+P.submitted,action:'edit',created_at:'2026-10-02T00:00:00Z',before_data:{answers:before},after_data:{answers:structuredClone(seedAnswers.answers)}});
  return h;
}
const url=(id,kind,extra='')=>'https://fixture.invalid/?'+(id!==undefined?'id='+encodeURIComponent(id):'')+(kind?'&kind='+kind:'')+extra;
const admin=(h,token,id,kind,extra)=>h.call(h.adminReport.handleAdminReport,token,undefined,'GET',url(id,kind,extra));
const counselor=(h,token,id,kind)=>h.call(h.assessment,token,undefined,'GET',url(id,kind));
const sheets=html=>html.slice(html.indexOf('<section class="sheet'));
const printable=html=>(html.match(/<section class="sheet(?![^"]*noprintpage)/g)||[]).length;
test('registration maps stored values, escapes text and leaves absent fields and signature blank',async()=>{
 const h=seed(),a=h.state.tables.assessments.find(x=>x.participant_id===P.submitted);
 Object.assign(a.answers.reg,{name:'가상 <참여자>',birthDate:'1980-01-02',phone:'010-1111-2222',email:'mock@example.invalid',addr:'가상 주소',edu:'학사',major:'가상 전공',totalYears:'12년',salary:'4000',reason:'가상 사유',region:'서울',wage:'5000',certs:'자격',computer:'활용',lang:'영어',hobby:'독서',careers:[{co:'회사 & 하나',dept:'부서',title:'직급',task:'업무 <표시>',yrs:'3년'}]});a.answers.goal.b13=['첫 번째','두 번째'];
 const r=await counselor(h,ids.counselor,P.submitted,'i');expect(r.status).toBe(200);const html=r.data.html;
 for(const value of ['가상 &lt;참여자&gt;','1980','010-1111-2222','mock@example.invalid','가상 주소','가상 전공','회사 &amp; 하나','부서','업무 &lt;표시&gt;','12년','4000','가상 사유','서울','5000','자격','활용','영어','독서','2026-10-01'])expect(html).toContain(value);
 expect(html.indexOf('첫 번째')).toBeLessThan(html.indexOf('두 번째'));expect(html).toContain('(서명)');expect(html).not.toContain('가상 <참여자>');expect(html).not.toContain('업무 <표시>');
 a.answers.reg={name:'가상',careers:[]};a.answers.goal={};a.submitted_at=null;const empty=(await counselor(h,ids.counselor,P.submitted,'i')).data.html;expect(empty).not.toContain('2026-10-01');expect(empty).toContain('<th>희망연봉</th><td></td>');expect(empty).toContain('<th>자택주소</th><td colspan="3"></td>');
});
test('registration uses Seoul submission date and labels non-employment goals accurately',async()=>{
 const h=seed(),a=h.state.tables.assessments.find(x=>x.participant_id===P.submitted);a.answers.goal.b13=['창업','프리랜서'];
 for(const [timestamp,date] of [['2026-10-01T14:59:59Z','2026-10-01'],['2026-10-01T15:00:00Z','2026-10-02'],[null,'']]){
  a.submitted_at=timestamp;const r=await counselor(h,ids.counselor,P.submitted,'i');expect(r.status).toBe(200);const html=r.data.html;
  expect(html).toContain('<th>경력목표</th><td>창업</td><td colspan="2">프리랜서</td>');expect(html).toContain(`<th>희망연봉</th><td>${a.answers.reg.wage||''}</td>`);
  expect(html).toContain(`위와 같은 내용으로 서비스 참여를 신청합니다.　 ${date}</p>`);
 }
});
test('registration and counselor profile restore the required sections and remain scoped',async()=>{
 const h=seed();h.state.tables.participants.find(p=>p.id===P.submitted).auth_user_id=null;
 for(const fetchReport of [()=>admin(h,ids.admin,P.submitted,'i'),()=>counselor(h,ids.counselor,P.submitted,'i')]){
  const r=await fetchReport();expect(r.status).toBe(200);expect(printable(r.data.html)).toBe(1);
  for(const text of ['고객 등록 신청서','참여자 인적사항','경력사항','경력목표','특기 및 기타','개인정보수집 이용 및 정보제공 동의','2026-10-01','담당컨설턴트'])expect(r.data.html).toContain(text);
  expect(r.data.html).not.toContain(ids.counselor);expect(r.data.html).not.toContain('경력목표별 응답');
 }
 const c=await counselor(h,ids.counselor,P.submitted,'c');expect(printable(c.data.html)).toBe(5);
 expect(c.data.html).toContain('01. 응답자 기본 정보');expect(c.data.html.indexOf('01. 응답자 기본 정보')).toBeLessThan(c.data.html.indexOf('02. 경력목표별 응답'));
 for(const text of ['경력목표별 응답','커리어 컨설팅 서비스 기대','응답자 종합결과','평가기준표'])expect(c.data.html).toContain(text);
 expect((await counselor(h,C2,P.submitted,'i')).status).toBe(403);
 expect((await admin(h,ids.admin,P.otherOrg,'i')).status).toBe(403);
 h.state.tables.participants.find(p=>p.id===P.submitted).counselor_user_id=C2;
 expect((await counselor(h,ids.counselor,P.submitted,'i')).status).toBe(403);
 expect((await counselor(h,C2,P.submitted,'i')).status).toBe(200);
});
const COMPANY_A='40000000-0000-4000-8000-000000000001',COMPANY_B='40000000-0000-4000-8000-000000000002';
function seedCompanies(h){
  for(const [id,name] of [[COMPANY_A,'가 기업'],[COMPANY_B,'나 기업']])h.state.tables.client_companies.push({id,organization_id:ids.org,name,start_date:'2026-11-01',end_date:'2027-01-31',pm_name:'담당 PM',pm_email:'pm@example.invalid',pm_phone:'01000000000',status:'active',created_at:'2026-11-01T00:00:00Z',updated_at:'2026-11-01T00:00:00Z'});
  for(const p of h.state.tables.participants)p.company_id=p.id===P.submitted?COMPANY_A:p.id===P.otherCounselor?COMPANY_B:null;
  return h;
}

test('assigned counselor list and both report paths read the current official company in their scope',async()=>{
  const h=seedCompanies(seed()),t=h.state.tables;
  const p=t.participants.find(p=>p.id===P.submitted),a=t.assessments.find(a=>a.participant_id===p.id);
  // A submitted row from a classified no-login link, subsequently assigned to a counselor.
  p.auth_user_id=null;
  a.answers.reg.careers[0].co='입력 경력 회사';
  a.answers.officialCompany='과거 응답에 남은 값';
  const [first,second]=t.client_companies;
  first.name='링크 고객사 <A>';
  first.status='inactive';
  const getList=()=>h.call(h.assessment,ids.counselor);
  for(const [id,name,htmlName] of [[COMPANY_A,first.name,'링크 고객사 &lt;A&gt;'],[COMPANY_B,second.name,second.name],[null,null,'미분류']]){
    p.company_id=id;
    h.state.reads.length=0;
    const list=await getList();
    expect(list.status).toBe(200);
    expect(list.data.participants.map(p=>p.id)).toEqual([P.submitted,P.draft,P.none]);
    expect(list.data.participants[0]).toMatchObject({anonymous_intake:true,company_id:id,official_company_name:name});
    expect(list.data.participants.every(p=>!('company_name' in p))).toBe(true);
    const reads=h.state.reads.filter(r=>r.table==='client_companies');
    expect(reads.length>0).toBe(!!id);
    for(const {filters} of reads)expect(filters).toEqual(expect.arrayContaining([['organization_id',ids.org,'eq'],['id',[id],'in']]));
    for(const [kind,count] of [['i',1],['p',1],['c',2]]){
      const r=await admin(h,ids.admin,p.id,kind),other=await counselor(h,ids.counselor,p.id,kind);
      expect(r.status).toBe(200);expect(other.status).toBe(200);
      const html=sheets(r.data.html);
      expect(html).toBe(sheets(other.data.html));
      expect(html).not.toContain('과거 응답에 남은 값');
      expect(html.match(new RegExp(`고객사(?: <b>|</th><td colspan="3">)${htmlName}`,'g'))).toHaveLength(count);
      if(kind!=='p')expect(html).toContain('입력 경력 회사');
    }
  }
  p.company_id=COMPANY_A;
  first.organization_id='other-org';
  expect((await getList()).data.participants[0]).toMatchObject({company_id:COMPANY_A,official_company_name:null});
  for(const r of [await admin(h,ids.admin,p.id,'p'),await counselor(h,ids.counselor,p.id,'p')]){
    expect(r.data.html).toContain('고객사 <b>고객사 확인 필요</b>');
    expect(r.data.html).not.toContain('링크 고객사');
  }
  h.state.failReadsOf='client_companies';
  const list=await getList();
  expect(list.status).toBe(200);
  expect(list.data.participants[0]).toMatchObject({company_id:COMPANY_A,official_company_name:null});
  for(const r of [await admin(h,ids.admin,p.id,'p'),await counselor(h,ids.counselor,p.id,'p')]){
    expect(r.status).toBe(200);
    expect(r.data.html).toContain('고객사 <b>고객사 확인 필요</b>');
  }
});

test('company report requires the matching linked participant while organization report remains available',async()=>{
  const h=seedCompanies(seed());
  for(const kind of ['c','p']){
    const r=await admin(h,ids.admin,P.submitted,kind,'&companyId='+COMPANY_A);
    expect(r.status).toBe(200);expect(printable(r.data.html)).toBe(kind==='c'?5:3);expect(r.data.html).toContain('고객사 운영 관리');
  }
  for(const id of [P.otherCounselor,P.draft,P.otherOrg]){
    const r=await admin(h,ids.admin,id,'c','&companyId='+COMPANY_A);expect(r.status).toBe(403);expect(r.data).toEqual({error:'NOT_AVAILABLE'});
  }
  expect((await admin(h,ids.admin,P.submitted,'c','&companyId='+COMPANY_B)).status).toBe(403);
  expect((await admin(h,ids.admin,P.submitted,'c','&companyId=bad')).status).toBe(400);
  expect((await admin(h,ids.admin,P.otherCounselor,'c')).status).toBe(200);
  const reads=h.state.reads.filter(x=>x.table==='participants'&&x.filters.some(([k])=>k==='company_id'));
  expect(reads.length).toBeGreaterThan(0);expect(reads.every(x=>x.filters.some(([k,v])=>k==='organization_id'&&v===ids.org))).toBe(true);
});

test('1·7·8 allowed admin gets the 5-page counselor and 3-page client report',async()=>{
  const h=seed();
  for(const [kind,pages] of [['c',5],['p',3],[undefined,5]]){
    const r=await admin(h,ids.admin,P.submitted,kind);
    expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toBe('no-store');
    expect(Object.keys(r.data)).toEqual(['html']);expect(printable(r.data.html)).toBe(pages);
    expect(r.data.html).toContain(seedAnswers.answers.reg.name);expect(r.data.html).toContain("nav('admin')");expect(r.data.html).toContain('관리자 참여자 목록');
    expect(r.data.html).not.toContain('상담사 확인용');expect(r.data.html).not.toContain('수정전이름');expect(r.data.html).not.toContain("nav('cns')");
  }
  // Only the admin's organization is read; no change history is read for the admin view.
  const reads=h.state.reads.filter(x=>x.table==='participants');
  expect(reads.every(x=>x.filters.some(([k,v,op])=>k==='organization_id'&&v===ids.org&&op==='eq'))).toBe(true);
  expect(h.state.reads.some(x=>x.table==='assessment_history')).toBe(false);
});

test('9 admin and assigned counselor get the same printed pages for the same report kind',async()=>{
  const h=seed();
  for(const kind of ['c','p','i']){
    const a=await admin(h,ids.admin,P.submitted,kind),c=await counselor(h,ids.counselor,P.submitted,kind);
    expect(c.status).toBe(200);expect(a.status).toBe(200);
    expect(sheets(a.data.html)).toBe(sheets(c.data.html));
    expect(printable(a.data.html)).toBe(printable(c.data.html));
  }
  // The counselor view is unchanged: its own back button and, for 5 pages, the change history.
  const c=await counselor(h,ids.counselor,P.submitted,'c');
  expect(c.data.html).toContain("nav('cns')");expect(c.data.html).toContain('변경 이력 1건');expect(c.data.html).toContain('수정전이름');
});

test('2·3·4 other organization, missing, draft and not-started participants get the same refusal',async()=>{
  const h=seed();
  for(const id of [P.otherOrg,P.missing,P.draft,P.none]){
    const r=await admin(h,ids.admin,id,'c');expect(r.status).toBe(403);expect(r.data).toEqual({error:'NOT_AVAILABLE'});
  }
});

test('5·6 participants, other counselors and other roles cannot use either report path',async()=>{
  const h=seed();
  h.state.tables.user_profiles.push({user_id:'manager-user',organization_id:ids.org,role:'manager',display_name:'고객사'});h.state.users['manager-user']={id:'manager-user',app_metadata:{}};
  for(const token of [ids.participant,ids.counselor,C2,ids.other,'manager-user'])expect((await admin(h,token,P.submitted,'c')).status).toBe(403);
  expect((await admin(h,null,P.submitted,'c')).status).toBe(401);expect((await admin(h,'unknown-token',P.submitted,'c')).status).toBe(401);
  // Existing counselor-only report rule is kept.
  expect((await counselor(h,ids.participant,P.submitted,'c')).status).toBe(403);
  expect((await counselor(h,ids.admin,P.submitted,'c')).status).toBe(403);
  expect((await counselor(h,C2,P.submitted,'c')).status).toBe(403);
  expect((await counselor(h,ids.other,P.submitted,'c')).status).toBe(403);
  expect((await counselor(h,C2,P.otherCounselor,'c')).status).toBe(200);
  // An admin who still has to change the first password is refused.
  h.state.users[ids.admin].app_metadata={must_change_password:true};
  expect((await admin(h,ids.admin,P.submitted,'c')).data).toEqual({error:'PASSWORD_CHANGE_REQUIRED'});
});

test('malformed, scoped or extra request parameters are refused; failed reads fail closed',async()=>{
  const h=seed();
  expect((await admin(h,ids.admin,'not-a-uuid','c')).status).toBe(400);
  expect((await admin(h,ids.admin,undefined,'c')).status).toBe(400);
  expect((await admin(h,ids.admin,P.submitted,'x')).data).toEqual({error:'INVALID_REPORT_KIND'});
  for(const extra of ['&organizationId=other-org','&id='+P.otherOrg,'&role=admin'])expect((await admin(h,ids.admin,P.submitted,'c',extra)).status).toBe(400);
  expect((await h.call(h.adminReport.handleAdminReport,ids.admin,{id:P.submitted})).status).toBe(405);
  for(const table of ['participants','assessments']){const f=seed();f.state.failReadsOf=table;const r=await admin(f,ids.admin,P.submitted,'c');expect(r.status).toBe(503);expect(r.data.html).toBeUndefined()}
});

test('directory lists the report lookup key and only enables reports for submitted rows',async()=>{
  const {validDirectory}=await import('../../src/live/admin-directory-view.js');
  const h=seed(),d=(await h.call(h.directory.handleAdminDirectory,ids.admin)).data;
  expect(validDirectory(d)).toBe(true);
  expect(d.participants.map(p=>[p.name,p.preStatus,p.id]).sort()).toEqual([['다른담당대상','submitted',P.otherCounselor],['미시작대상','notStarted',P.none],['보고서대상','submitted',P.submitted],['임시저장대상','draft',P.draft]].sort());
  for(const change of [x=>{x.participants[1].id=x.participants[0].id},x=>{delete x.participants[0].id}]){const bad=structuredClone(d);change(bad);expect(validDirectory(bad)).toBe(false)}
});

test.describe('admin report screen',()=>{
  let server;
  test.beforeAll(async()=>{server=await serve('src')});
  test.afterAll(async()=>{await server.close()});
  async function open(page,h,{reportStatus=null}={}){
    const calls=[];
    await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
    await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
      const request=route.request(),u=new URL(request.url()),body=request.postDataJSON(),token=request.headers().authorization?.replace(/^Bearer /,'');
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}});
      calls.push(u.pathname+u.search);let result;
      const q='https://fixture.invalid/'+u.search;
      if(u.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;result=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
      else if(u.pathname==='/auth/v1/token'){const id=body?.refresh_token?.replace(/^refresh-/,'');result=id&&h.state.users[id]?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_in:3600}}:{status:400,data:{error:'INVALID_REFRESH_TOKEN'}}}
      else if(u.pathname.endsWith('/secondcareer-account'))result=await h.call(h.account.handleAccount,token,body,request.method());
      else if(u.pathname.endsWith('/secondcareer-register-participant'))result=await h.call(h.registration.handleRegistration,token,body,request.method());
      else if(u.pathname.endsWith('/secondcareer-admin-public-intake-links'))result=await h.call(h.publicIntakeLinks.handleAdminPublicIntakeLinks,token);
      else if(u.pathname.endsWith('/secondcareer-admin-progress'))result=await h.call(h.progress.handleAdminProgress,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-companies'))result=await h.call(h.companies.handleAdminCompanies,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-directory'))result=await h.call(h.directory.handleAdminDirectory,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-report'))result=reportStatus?{status:reportStatus,data:{error:'FIXTURE'}}:await h.call(h.adminReport.handleAdminReport,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-assessment'))result=await h.call(h.assessment,token,body,request.method(),q);
      else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
      else throw Error('Unexpected API path: '+u.pathname);
      await route.fulfill({status:result.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(result.data)});
    });
    await page.goto(server.url);
    return calls;
  }
  async function login(page,id='admin01'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click()}
  const row=(page,name)=>page.locator('[data-dir-participants] tr[data-dir-participant]').filter({hasText:name});
  // PDF page count in print media, after the app's beforeprint fitting (same reading as tests/snapshot/capture.mjs).
  async function pdfPages(page){
    await page.emulateMedia({media:'print'});await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
    const s=(await page.pdf({preferCSSPageSize:true,printBackground:true})).toString('latin1');
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));await page.emulateMedia({media:null});
    // 6-A: personal reports stay A4 portrait (the landscape page is only for the aggregate report).
    const boxes=[...s.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m=>[+m[1],+m[2]]);
    expect(boxes.length).toBeGreaterThan(0);for(const [w,h] of boxes){expect(h).toBeGreaterThan(w);expect(Math.abs(h-841.9)).toBeLessThan(2)}
    const counts=[...s.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/g)].map(m=>+m[1]).concat([...s.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages/g)].map(m=>+m[1]));
    return counts.length?Math.max(...counts):null;
  }

  async function selectResult(row,label){await row.getByText('결과물 조회',{exact:true}).click();await row.getByRole('button',{name:label}).click()}

  test('customer, counselor and client reports produce independent PDF pages',async({page})=>{
    const h=seedCompanies(seed()),company='긴 고객사 이름 '.repeat(25).slice(0,200);
    h.state.tables.client_companies[0].name=company;
    await open(page,h);await login(page);
    await page.locator('a[href="#admin-directory"]').click();
    await selectResult(row(page,'보고서대상'),'고객등록신청서');
    await expect(page.locator('.registration-report table').first()).toContainText(company);
    await expect(page.locator('.sheet')).toHaveCount(1);expect(await pdfPages(page)).toBe(1);
    await page.locator('#admin-report-kind').getByRole('button',{name:'상담사용 세컨플래닝 프로파일'}).click();
    await expect(page.locator('.counselor-basic-info')).toContainText(company);
    await expect(page.locator('.report-cover-company b')).toHaveText(company);
    await expect(page.locator('.sheet')).toHaveCount(5);expect(await pdfPages(page)).toBe(5);
    await page.locator('#admin-report-kind').getByRole('button',{name:'고객용 세컨플래닝 프로파일'}).click();
    const cover=page.locator('.report-cover-company b');
    await expect(cover).toHaveText(company);
    await page.emulateMedia({media:'print'});
    const fitsCover=await cover.evaluate(company=>{
      const bounds=company.getBoundingClientRect();
      const date=document.querySelector('.cv-date').getBoundingClientRect();
      const name=document.querySelector('.cv-name').getBoundingClientRect();
      return date.bottom<=bounds.top&&bounds.bottom<=name.top;
    });
    expect(fitsCover).toBe(true);
    await expect(page.locator('.sheet')).toHaveCount(3);expect(await pdfPages(page)).toBe(3);
  });
  test('customer information print keeps the table inside the page and hides controls',async({page},testInfo)=>{
    const h=seed();
    const a=h.state.tables.assessments.find(x=>x.participant_id===P.submitted);
    a.answers.reg.careers[0].task='경력 상담 업무 '.repeat(12);
    await open(page,h);await login(page);await page.locator('a[href="#admin-directory"]').click();
    await selectResult(row(page,'보고서대상'),'고객등록신청서');
    await page.emulateMedia({media:'print'});await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
    const metrics=await page.locator('.sheet').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,zoom:Number(el.style.zoom||1),toolbar:getComputedStyle(document.querySelector('.toolbar')).display}));
    expect(metrics.scroll).toBeLessThanOrEqual(metrics.width+1);expect(metrics.zoom).toBeGreaterThan(0.8);expect(metrics.toolbar).toBe('none');
    expect(await page.locator('.registration-report th,.registration-report td').evaluateAll(cells=>cells.filter(el=>el.scrollWidth>el.clientWidth+1).length)).toBe(0);
    await page.locator('.registration-report').screenshot({path:testInfo.outputPath('registration.png')});expect((await page.pdf({preferCSSPageSize:true,printBackground:true})).length).toBeGreaterThan(1000);
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));await page.emulateMedia({media:null});
  });
  test('long counselor data remains inside page four and PDF retains five pages',async({page},testInfo)=>{
    const h=seed(),a=h.state.tables.assessments.find(x=>x.participant_id===P.submitted);
    a.answers.reg.name='긴 이름 예시';a.answers.reg.email='long-address+'.repeat(5)+'@example.invalid';a.answers.reg.careers[0].co='긴 회사명 '.repeat(10);a.answers.reg.careers[0].task='긴 상담 업무 '.repeat(15);
    await open(page,h);await login(page);await page.locator('a[href="#admin-directory"]').click();await selectResult(row(page,'보고서대상'),'상담사용 세컨플래닝 프로파일');
    const fourth=page.locator('.counselor-profile-page');await expect(fourth).toContainText('01. 응답자 기본 정보');await page.emulateMedia({media:'print'});await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));
    const bounds=await fourth.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,height:el.scrollHeight,box:el.clientHeight,zoom:Number(el.style.zoom||1),last:el.lastElementChild.getBoundingClientRect().bottom,top:el.getBoundingClientRect().top}));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width+1);expect(bounds.zoom).toBeGreaterThan(0.6);expect(bounds.last-bounds.top).toBeLessThanOrEqual(1123);expect(bounds.height).toBeLessThanOrEqual(bounds.box+1);   // A4 page (297mm = 1123px): the content fits the fixed page without overflowing
    await fourth.screenshot({path:testInfo.outputPath('page4.png')});
    expect(await fourth.locator('th,td').evaluateAll(cells=>cells.filter(el=>el.scrollWidth>el.clientWidth+1).length)).toBe(0);
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));await page.emulateMedia({media:null});expect(await pdfPages(page)).toBe(5);
  });

  test('10 admin opens both report kinds from the list, prints and returns with filters kept',async({page},testInfo)=>{
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    const h=seedCompanies(seed());h.state.tables.participants.find(p=>p.id===P.draft).company_id=COMPANY_A;
    const calls=await open(page,h);await login(page);
    await page.locator('a[href="#admin-directory"]').click();
    await expect(row(page,'보고서대상')).toBeVisible();
    await expect(row(page,'임시저장대상').locator('[data-admin-report]')).toHaveCount(0);await expect(row(page,'임시저장대상')).toContainText('임시저장 상태 · 최종 제출 후 조회 가능');
    await expect(row(page,'미시작대상').locator('[data-admin-report]')).toHaveCount(0);await expect(row(page,'미시작대상')).toContainText('미시작 · 최종 제출 후 조회 가능');
    await page.locator('#dir-company').selectOption(COMPANY_A);
    const summary=row(page,'보고서대상').locator('summary');
    await summary.focus();await page.keyboard.press('Enter');
    const viewport=page.viewportSize();
    for(const width of [1280,1440,1920,375]){
      await page.setViewportSize({width,height:900});
      for(const button of await row(page,'보고서대상').locator('[data-admin-report]').all())await button.click({trial:true});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if(width===1440||width===375)await page.screenshot({path:testInfo.outputPath(`report-menu-${width}.png`)});
    }
    await page.setViewportSize(viewport);
    await page.keyboard.press('Escape');await expect(summary).toBeFocused();
    await expect(row(page,'보고서대상').locator('details')).not.toHaveAttribute('open','');
    await page.locator('#dir-name').fill('보고서대상');
    await page.locator('a[href="#admin-directory"]').click();await selectResult(row(page,'보고서대상'),'상담사용 세컨플래닝 프로파일');
    await expect(page.locator('section.sheet:not(.noprintpage)')).toHaveCount(5);
    await expect(page.locator('#admin-report-kind').getByRole('button',{name:'상담사용 세컨플래닝 프로파일'})).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('button',{name:'응답 수정 (상담사)'})).toHaveCount(0);await expect(page.locator('.editpanel')).toHaveCount(0);
    await expect(page.locator('#admin-progress, #admin-directory')).toHaveCount(0);
    expect(await pdfPages(page)).toBe(5);
    await page.evaluate(()=>{window.printCalls=0;window.print=()=>window.printCalls++});
    await page.getByRole('button',{name:'PDF로 저장(인쇄)'}).click();expect(await page.evaluate(()=>window.printCalls)).toBe(1);
    await page.locator('#admin-report-kind').getByRole('button',{name:'고객용 세컨플래닝 프로파일'}).click();
    await expect(page.locator('section.sheet:not(.noprintpage)')).toHaveCount(3);
    expect(await pdfPages(page)).toBe(3);
    await page.getByRole('button',{name:'← 관리자 참여자 목록'}).click();
    await expect(page.locator('a[href="#admin-directory"]')).toHaveAttribute('aria-current','page');
    await expect(page.locator('section.sheet')).toHaveCount(0);
    await expect(page.locator('#dir-name')).toHaveValue('보고서대상');await expect(summary).toBeFocused();
    await expect(page.locator('#dir-company')).toHaveValue(COMPANY_A);await expect(page.locator('[data-dir-participants] tr[data-dir-participant]')).toHaveCount(1);
    await page.locator('#dir-name').fill('');await expect(page.locator('[data-dir-participants] tr[data-dir-participant]')).toHaveCount(2);
    await expect(page.locator('#admin-progress [data-kpi="total"] b')).toHaveText('4');
    expect(calls.filter(c=>c.includes('secondcareer-admin-report')).every(c=>!c.includes('companyId='))).toBe(true);
    expect(errors).toEqual([]);
  });

  test('company operations opens the existing printable reports and returns to the selected company',async({page})=>{
    const h=seedCompanies(seed()),calls=await open(page,h);await login(page);
    await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();
    await page.locator(`[data-company-id="${COMPANY_A}"]`).getByRole('button',{name:'가 기업',exact:true}).click();
    await page.locator('[data-company-dashboard-tab="operations"]').click();
    const companyRow=page.locator('section[aria-live="polite"] [data-dir-participant]').filter({hasText:'보고서대상'});
    await expect(companyRow).toBeVisible();
    await selectResult(companyRow,'상담사용 세컨플래닝 프로파일');
    await expect(page.locator('section.sheet:not(.noprintpage)')).toHaveCount(5);expect(await pdfPages(page)).toBe(5);
    expect(calls.some(c=>c.includes('companyId='+COMPANY_A)&&c.includes('secondcareer-admin-report'))).toBe(true);
    await page.locator('#admin-report-kind').getByRole('button',{name:'고객용 세컨플래닝 프로파일'}).click();
    await expect(page.locator('section.sheet:not(.noprintpage)')).toHaveCount(3);
    await page.getByRole('button',{name:'← 고객사 운영 관리'}).click();
    await expect(page.getByRole('heading',{name:'가 기업',exact:true})).toBeVisible();
    await expect(page.locator('[data-company-dashboard-tab="operations"]')).toHaveAttribute('aria-pressed','true');
    await expect(companyRow).toBeVisible();await expect(page.locator('section.sheet')).toHaveCount(0);
  });

  test('failed company report leaves the selected company and no previous report visible',async({page})=>{
    const h=seedCompanies(seed());await open(page,h,{reportStatus:503});await login(page);
    await page.getByRole('link',{name:'고객사·프로젝트 관리',exact:true}).click();
    await page.locator(`[data-company-id="${COMPANY_A}"]`).getByRole('button',{name:'가 기업',exact:true}).click();
    await page.locator('[data-company-dashboard-tab="operations"]').click();
    await selectResult(page.locator('section[aria-live="polite"] [data-dir-participant]').filter({hasText:'보고서대상'}),'상담사용 세컨플래닝 프로파일');
    await expect(page.getByRole('alert')).toContainText('보고서를 불러오지 못했습니다');
    await expect(page.getByRole('heading',{name:'가 기업',exact:true})).toBeVisible();await expect(page.locator('section.sheet')).toHaveCount(0);
  });

  test('9 browser print page counts match the assigned counselor view',async({page})=>{
    const h=seed();await open(page,h);await login(page,'consult01');
    const assigned=page.locator(`[data-participant="${P.submitted}"]`);await assigned.locator('summary').click();await assigned.getByRole('button',{name:'상담사용 리포트'}).click();
    await expect(page.locator('section.sheet:not(.noprintpage)')).toHaveCount(5);const counselorPages=await pdfPages(page);
    const counselorSheets=await page.locator('section.sheet').evaluateAll(s=>s.map(e=>e.outerHTML).join(''));
    await page.evaluate(()=>logout());await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();await login(page);await page.locator('a[href="#admin-directory"]').click();
    await selectResult(row(page,'보고서대상'),'상담사용 세컨플래닝 프로파일');
    await expect(page.locator('section.sheet:not(.noprintpage)')).toHaveCount(5);
    expect(await pdfPages(page)).toBe(counselorPages);expect(counselorPages).toBe(5);
    expect(await page.locator('section.sheet').evaluateAll(s=>s.map(e=>e.outerHTML).join(''))).toBe(counselorSheets);
  });

  test('11 failed report and expired session are handled without leaving a report on screen',async({page})=>{
    const h=seed();await open(page,h,{reportStatus:503});await login(page);await page.locator('a[href="#admin-directory"]').click();
    await selectResult(row(page,'보고서대상'),'고객용 세컨플래닝 프로파일');
    await expect(page.getByRole('alert')).toContainText('보고서를 불러오지 못했습니다');
    await expect(page.locator('section.sheet')).toHaveCount(0);await expect(page.locator('#admin-directory')).toBeVisible();
    await page.evaluate(()=>logout());await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();
    await open(page,h,{reportStatus:401});await login(page);await page.locator('a[href="#admin-directory"]').click();
    await selectResult(row(page,'보고서대상'),'상담사용 세컨플래닝 프로파일');
    await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();
    await expect(page.locator('section.sheet')).toHaveCount(0);
    expect(await page.evaluate(()=>sessionStorage.getItem('sp-live-refresh-token'))).toBeNull();
  });
});
