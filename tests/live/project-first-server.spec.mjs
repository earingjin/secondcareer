import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const call=(h,fn,method='GET',body,query='',token=ids.admin)=>h.call(fn,token,body,method,'https://fixture.invalid/'+query);
const projectsFn=h=>h.projects.handleAdminProjects;
const base=over=>({project_type:'reemployment',name:'미배정 사업',start_date:'2026-11-01',end_date:'2027-02-28',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000',...over});
const company=async(h,name)=>(await call(h,h.companies.handleAdminCompanies,'POST',{name,start_date:'2026-11-01',end_date:'2027-02-28',pm_name:'가상 PM',pm_email:'pm@example.invalid',pm_phone:'010-0000-0000'})).data.company;

test('a project can be registered without a company and is listed as unassigned only',async()=>{
  const h=harness(),A=await company(h,'합성 A');
  const created=await call(h,projectsFn(h),'POST',base());
  expect(created.status).toBe(201);expect(created.data.project.company_id).toBeNull();
  await call(h,projectsFn(h),'POST',base({name:'직접 등록',companyId:A.id}));
  const un=await call(h,projectsFn(h),'GET',undefined,'?scope=unassigned');
  expect(un.data.projects.map(p=>p.name)).toEqual(['미배정 사업']);expect(un.data.projects[0].companyName).toBeNull();
  const all=await call(h,projectsFn(h),'GET',undefined,'?scope=all');
  expect(all.data.total).toBe(2);expect(all.data.projects.find(p=>p.name==='직접 등록').companyName).toBe('합성 A');
  expect((await call(h,projectsFn(h),'GET',undefined,'?scope=assigned')).data.projects.map(p=>p.name)).toEqual(['직접 등록']);
  // company-bound list is unchanged and the scope cannot be combined with companyId
  expect((await call(h,projectsFn(h),'GET',undefined,'?companyId='+A.id)).data.projects.map(p=>p.name)).toEqual(['직접 등록']);
  expect((await call(h,projectsFn(h),'GET',undefined,'?scope=all&companyId='+A.id)).status).toBe(400);
  expect((await call(h,projectsFn(h),'GET',undefined,'?scope=bogus')).status).toBe(400);
});

test('a project is assigned to one active company once; reassignment, conflicts and inactive companies are refused',async()=>{
  const h=harness(),A=await company(h,'합성 A'),B=await company(h,'합성 B');
  const p=(await call(h,projectsFn(h),'POST',base())).data.project;
  const assign=(id,companyId,at)=>call(h,projectsFn(h),'PATCH',{assignCompanyId:companyId,expectedUpdatedAt:at},'?id='+id);
  expect((await assign(p.id,A.id,p.updated_at+'x')).status).toBe(400);
  expect((await call(h,projectsFn(h),'PATCH',{assignCompanyId:A.id,expectedUpdatedAt:p.updated_at,name:'x'},'?id='+p.id)).status).toBe(400);
  const done=await assign(p.id,A.id,p.updated_at);
  expect(done.status).toBe(200);expect(done.data.project.company_id).toBe(A.id);
  const again=await assign(p.id,B.id,done.data.project.updated_at);
  expect(again).toMatchObject({status:409,data:{error:'PROJECT_ALREADY_ASSIGNED'}});
  expect(h.state.tables.client_projects.find(x=>x.id===p.id).company_id).toBe(A.id);
  // inactive company cannot receive a project
  const q=(await call(h,projectsFn(h),'POST',base({name:'둘째'}))).data.project;
  h.state.tables.client_companies.find(c=>c.id===B.id).status='inactive';
  expect(await assign(q.id,B.id,q.updated_at)).toMatchObject({status:409,data:{error:'PROJECT_COMPANY_INACTIVE'}});
  // a stale timestamp is a conflict and leaves the project unassigned
  expect((await assign(q.id,A.id,'2020-01-01T00:00:00Z')).status).toBe(409);
  expect(h.state.tables.client_projects.find(x=>x.id===q.id).company_id).toBeNull();
  // unknown company and non-admin are refused
  expect((await assign(q.id,'11111111-1111-4111-8111-111111111111',q.updated_at)).status).toBe(403);
  expect((await call(h,projectsFn(h),'PATCH',{assignCompanyId:A.id,expectedUpdatedAt:q.updated_at},'?id='+q.id,ids.counselor)).status).toBe(403);
});

test('an unassigned project can be edited, deactivated and reactivated, and is hidden from link and analysis readers',async()=>{
  const h=harness(),p=(await call(h,projectsFn(h),'POST',base())).data.project;
  const edit=await call(h,projectsFn(h),'PATCH',{name:'이름 변경',expectedUpdatedAt:p.updated_at},'?id='+p.id);
  expect(edit.status).toBe(200);expect(edit.data.project).toMatchObject({name:'이름 변경',company_id:null});
  const impact=await call(h,projectsFn(h),'GET',undefined,'?id='+p.id+'&view=impact');
  expect(impact.status).toBe(200);expect(impact.data.companyId).toBeNull();
  const links=await call(h,h.publicIntakeLinks.handleAdminPublicIntakeLinks,'GET');
  expect(links.status).toBe(200);expect(JSON.stringify(links.data)).not.toContain(p.id);
  const directory=await call(h,h.directory.handleAdminDirectory,'GET',undefined,'?includeAssignments=true');
  expect(directory.status).toBe(200);expect(JSON.stringify(directory.data)).not.toContain(p.id);
  // an unassigned project cannot be the target of a new intake link (company is required for a project link)
  const bad=await call(h,h.publicIntakeLinks.handleAdminPublicIntakeLinks,'POST',{name:'x',phase:'pre',companyId:ids.org,projectId:p.id});
  expect(bad.status).toBeGreaterThanOrEqual(400);
  const off=await call(h,projectsFn(h),'PATCH',{status:'inactive',expectedUpdatedAt:edit.data.project.updated_at},'?id='+p.id);
  expect(off.status).toBe(200);expect(off.data.project.status).toBe('inactive');
  const on=await call(h,projectsFn(h),'PATCH',{status:'active',expectedUpdatedAt:off.data.project.updated_at},'?id='+p.id);
  expect(on.status).toBe(200);expect(on.data.project.status).toBe('active');
});
