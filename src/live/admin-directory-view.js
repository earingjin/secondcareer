import {esc,matchesOfficialCompany,namedChoices as assignmentChoices,officialCompanyLabel} from './fields.js';
import {PROJECT_TYPES} from './admin-projects.js';

export {officialCompanyLabel};

// REQ-A-001/002 read-only management lists. The server returns the scoped lists and
// counts; this module only checks their consistency, filters and renders them.
const STATES=['notStarted','draft','submitted'],ASSIGNMENTS=['assigned','unassigned','unknown'];
const STATE_LABEL={notStarted:'미시작',draft:'작성 중',submitted:'제출 완료'};
// STEP 4: post-assessment status only (the server sends it when a post feature is on). Answers never appear in this list.
const POST_STATES=['none','draft','submitted'],POST_LABEL={none:'미응답',draft:'작성 중',submitted:'제출 완료'};
const count=v=>Number.isInteger(v)&&v>=0;
const text=v=>typeof v==='string';
const label=v=>text(v)&&!!v.trim();

// Rejects a response whose lists and counts disagree, so a partial read is never shown.
export function validDirectory(d){
  if(!d||typeof d!=='object'||d.scope!=='organization'||!text(d.organizationName)||!text(d.generatedAt)||!Number.isFinite(Date.parse(d.generatedAt)))return false;
  const t=d.totals;
  if(!t||![t.participants,t.counselors,t.unassigned,t.unknownCounselor].every(count)||![d.counselors,d.companies,d.participants].every(Array.isArray))return false;
  if(!d.counselors.every(c=>c&&label(c.id)&&label(c.name)&&(c.loginId===null||label(c.loginId))&&count(c.assigned)&&
    (c.accountStatus===undefined||['active','suspended','deleted'].includes(c.accountStatus))))return false;
  if(!d.companies.every(c=>c&&(c.name===null||label(c.name))&&count(c.total)&&c.total>0&&count(c.counselors)&&c.counselors<=c.total))return false;
  const ids=new Set(d.counselors.map(c=>c.id));
  if(ids.size!==d.counselors.length||new Set(d.companies.map(c=>c.name)).size!==d.companies.length)return false;
  if(new Set(d.participants.map(p=>p?.id)).size!==d.participants.length)return false;
  if(!d.participants.every(p=>p&&label(p.id)&&text(p.name)&&(p.loginId===null||label(p.loginId))&&(p.companyName===null||label(p.companyName))&&ASSIGNMENTS.includes(p.assignment)&&STATES.includes(p.preStatus)&&(p.postStatus===undefined||POST_STATES.includes(p.postStatus))&&
    (p.assignment==='assigned'?ids.has(p.counselorId):p.counselorId===null)))return false;
  if(d.assignmentCompanies!==undefined){
    if(!Array.isArray(d.assignmentCompanies)||!d.assignmentCompanies.every(c=>c&&label(c.id)&&label(c.name)))return false;
    if(!d.participants.every(p=>(p.companyId===null||label(p.companyId))&&
      (p.officialCompanyName===null||label(p.officialCompanyName))&&
      (p.submittedAt===null||(text(p.submittedAt)&&Number.isFinite(Date.parse(p.submittedAt))))&&
      p.reportAvailable===(p.preStatus==='submitted')))return false;
  }
  if(d.assignmentProjects!==undefined){
    if(!Array.isArray(d.assignmentCompanies)||!Array.isArray(d.assignmentProjects))return false;
    const companyIds=new Set(d.assignmentCompanies.map(c=>c.id));
    if(!d.assignmentProjects.every(p=>p&&label(p.id)&&label(p.name)&&companyIds.has(p.companyId)&&
      [p.projectType,p.startDate,p.endDate].every(label))||
      new Set(d.assignmentProjects.map(p=>p.id)).size!==d.assignmentProjects.length||
      !d.participants.every(p=>(p.projectId===null||label(p.projectId)&&label(p.companyId))&&
        (p.projectName===null||label(p.projectName)&&label(p.projectId))))return false;
  }
  const n=d.participants.length,per=a=>d.participants.filter(p=>p.assignment===a).length;
  if(t.participants!==n||t.counselors!==d.counselors.length||t.unassigned!==per('unassigned')||t.unknownCounselor!==per('unknown'))return false;
  if(d.companies.reduce((s,c)=>s+c.total,0)!==n||!d.companies.every(c=>c.total===d.participants.filter(p=>p.companyName===c.name).length))return false;
  if(d.officialCompanies!==undefined&&!validOfficialCompanyTotals(d.officialCompanies,d.participants))return false;
  return d.counselors.every(c=>c.assigned===d.participants.filter(p=>p.counselorId===c.id).length)&&d.counselors.reduce((s,c)=>s+c.assigned,0)+t.unassigned+t.unknownCounselor===n;
}

function validOfficialCompanyTotals(companies,participants){
  if(!Array.isArray(companies))return false;
  const groups=new Map();
  for(const p of participants){
    let group=groups.get(p.companyId);
    if(!group)groups.set(p.companyId,group={name:p.officialCompanyName,total:0,counselors:new Set()});
    if(group.name!==p.officialCompanyName)return false;
    group.total++;
    if(p.counselorId)group.counselors.add(p.counselorId);
  }
  return companies.length===groups.size&&new Set(companies.map(c=>c?.id)).size===groups.size&&companies.every(c=>{
    if(!c||(c.id===null?c.name!==null:!label(c.id)||!(c.name===null||label(c.name))))return false;
    const group=groups.get(c.id);
    return group&&c.name===group.name&&c.total===group.total&&c.counselors===group.counselors.size;
  });
}

export const NO_FILTER={name:'',company:'all',officialCompany:'all',project:'all',counselor:'all',status:'all',work:'all'};
const WORK_LABELS={all:'전체',pending:'미처리',unclassified:'고객사 미분류',unassigned:'상담사 미배정',complete:'배정 완료',unknown:'담당 확인 필요'};
export const isUnclassified=p=>p.companyId===null;
export const isPending=p=>isUnclassified(p)||p.assignment==='unassigned';
const workMatches={
  all:()=>true, pending:isPending, unclassified:isUnclassified,
  unassigned:p=>p.assignment==='unassigned',
  complete:p=>label(p.companyId)&&p.assignment==='assigned',
  unknown:p=>p.assignment==='unknown'
};
function submissionTime(p){
  const time=Date.parse(p.submittedAt);
  return Number.isFinite(time)?time:Number.MIN_SAFE_INTEGER;
}
const nameOrder=new Intl.Collator('ko-KR');
export const latestSubmissions=(rows)=>[...rows].sort((a,b)=>
  submissionTime(b)-submissionTime(a)||nameOrder.compare(a.name,b.name)||(a.id<b.id?-1:a.id>b.id?1:0));

export function filterParticipants(d,{company='all',officialCompany='all',project='all',counselor='all',status='all',work='all',name=''}={}){
  const query=name.trim().toLowerCase();
  const inputCompany=company==='all'?undefined:d.companies[Number(company)]?.name;
  return d.participants.filter(p=>p.name.toLowerCase().includes(query)&&
    (company==='all'||(inputCompany!==undefined&&p.companyName===inputCompany))&&
    matchesOfficialCompany(p,officialCompany)&&
    (project==='all'||(project==='unclassified'?p.projectId===null:p.projectId===project))&&
    (counselor==='all'||(counselor==='unassigned'||counselor==='unknown'?p.assignment===counselor:p.counselorId===counselor))&&
    (status==='all'||p.preStatus===status)&&workMatches[work](p));
}

const option=(value,labelText,selected)=>`<option value="${esc(value)}" ${selected===value?'selected':''}>${esc(labelText)}</option>`;
export const companyLabel=name=>name===null?'소속기업 미지정':name;
const projectName=p=>p.projectName??(p.projectId?'프로젝트 확인 필요':'미분류');
const projectLabel=p=>[p.name,PROJECT_TYPES.find(([type])=>type===p.projectType)?.[1]??p.projectType,
  p.startDate&&p.endDate?p.startDate+' ~ '+p.endDate:null,p.id].filter(Boolean).join(' · ');
export function directoryProjects(data,company){
  const projects=new Map((data.assignmentProjects||[]).map(p=>[p.id,p]));
  for(const p of data.participants)if(p.projectId&&!projects.has(p.projectId)){
    projects.set(p.projectId,{id:p.projectId,companyId:p.companyId,name:projectName(p)+' (현재 연결)'});
  }
  return [...projects.values()].filter(p=>company==='all'||company===p.companyId);
}
const seoulTime=new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});
const kstDayFormat=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Seoul'});
// Calendar day in Korea time (YYYY-MM-DD). A plain date string is already a calendar day; unreadable input gives ''.
export const kstDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value:typeof value==='string'&&Number.isFinite(Date.parse(value))?kstDayFormat.format(new Date(value)):'';
export const submittedDate=value=>Number.isFinite(Date.parse(value))
  ?`<time datetime="${esc(value)}">${esc(seoulTime.format(new Date(value)))}</time>`
  :'<span class="hintline">—</span>';

export const ADMIN_REPORT_LABELS={
  i:'고객등록신청서',
  p:'고객용 세컨플래닝 프로파일',
  c:'상담사용 세컨플래닝 프로파일'
};
// REQ-A-005: only a final pre submission has a report. The server re-checks scope and state.
export const ADMIN_REPORT_PAGES={i:1,p:3,c:5};
const reportCell=p=>p.preStatus==='submitted'
  ?`<details class="admin-report-menu"><summary class="btn ghost sm">결과물 조회</summary><div class="admin-report-actions">${Object.entries(ADMIN_REPORT_LABELS).map(([kind,name])=>
    `<button type="button" class="btn ghost sm" data-admin-report="${esc(p.id)}" data-kind="${kind}">${name} (${ADMIN_REPORT_PAGES[kind]}페이지)</button>`).join('')}</div></details>`
  :`<span class="hintline">${p.preStatus==='draft'?'임시저장 상태':'미시작'} · 최종 제출 후 조회 가능</span>`;
// REQ-C-010: the comparison needs both final submissions. The server re-checks scope and state on every request.
const postCell=p=>`<span class="badge-s s-${p.postStatus==='submitted'?'pre':p.postStatus==='draft'?'prog':'new'}" data-post-status="${esc(p.postStatus)}">${POST_LABEL[p.postStatus]}</span> ${p.postStatus==='submitted'&&p.preStatus==='submitted'?`<button type="button" class="btn ghost sm" data-admin-compare="${esc(p.id)}">사후 응답·비교 보기</button>`:''}`;
const assignmentLabel=(p,byId)=>{
  if(p.assignment!=='assigned')return p.assignment==='unassigned'?'미배정':'담당 확인 필요';
  const c=byId.get(p.counselorId);
  return (c?.name||'-')+(['suspended','deleted'].includes(c?.accountStatus)?' (재배정 필요)':'');
};

function counselorForm(p,options,disabled,draft,currentName){
  const current=p.counselorId;
  const selected=draft===''||options.some(item=>item.id===draft)?draft:(current??'');
  const choices=options.map(item=>option(item.id,item.label,selected)).join('');
  const unavailable=current&&!options.some(item=>item.id===current)
    ?`<option value="${esc(current)}" ${selected===current?'selected':''} disabled>${esc(currentName)}</option>`:'';
  return `<form data-participant-assignment="counselor" data-participant-id="${esc(p.id)}">
    <h3>상담사 배정</h3>
    <label>상담사 선택 <select class="in" name="target" ${disabled?'disabled':''}>${option('','미배정',selected)}${unavailable}${choices}</select></label>
    <button class="btn sm" ${disabled||selected===(current??'')?'disabled':''}>상담사 저장</button>
  </form>`;
}

function classificationForm(p,data,disabled,draft){
  const companies=assignmentChoices(data.assignmentCompanies);
  const currentCompany=p.companyId??'',currentProject=p.projectId??'';
  const company=draft?.companyId===''||companies.some(c=>c.id===draft?.companyId)?draft.companyId:currentCompany;
  const activeCompany=companies.some(c=>c.id===company);
  const projects=data.assignmentProjects.filter(project=>project.companyId===company);
  const selected=draft?.projectId===''||projects.some(project=>project.id===draft?.projectId)?draft.projectId:
    company===currentCompany?currentProject:'';
  const unavailable=(id,name)=>`<option value="${esc(id)}" selected disabled>${esc(name)} (현재 연결)</option>`;
  return `<form data-participant-assignment="classification" data-participant-id="${esc(p.id)}">
    <h3>소속 분류</h3>
    <label>고객사 선택 <select class="in" name="company" ${disabled?'disabled':''}>
      ${option('','미분류',company)}${company&&!activeCompany?unavailable(company,officialCompanyLabel(p)):''}
      ${companies.map(c=>option(c.id,c.label,company)).join('')}</select></label>
    <label>프로젝트 선택 <select class="in" name="project" ${disabled||!activeCompany?'disabled':''}>
      ${option('','미분류',selected)}${selected&&!projects.some(project=>project.id===selected)?unavailable(selected,projectName(p)):''}
      ${projects.map(project=>option(project.id,projectLabel(project),selected)).join('')}</select></label>
    <button class="btn sm" ${disabled||(company&&!activeCompany)||(company===currentCompany&&selected===currentProject)?'disabled':''}>분류 저장</button>
  </form>`;
}

export function directoryEditorView({data,editor,loading,assignmentBusy}){
  const p=data?.participants.find(row=>row.id===editor?.id);
  if(!p||!Array.isArray(data.assignmentCompanies))return '';
  const counselorNames=new Map(data.counselors.map(c=>[c.id,c]));
  const disabled=loading||assignmentBusy;
  return `<div class="admin-section-head">
    <div><h2 id="directory-editor-title" tabindex="-1" autofocus>${esc(p.name||'이름 미등록')}</h2><p class="hintline">내담자 상세 관리</p></div>
    <button type="button" class="btn ghost" data-directory-close ${assignmentBusy?'disabled':''}>닫기</button>
  </div>
  <dl class="admin-editor-info">
    <div><dt>입력 소속기업</dt><dd>${esc(companyLabel(p.companyName))}</dd></div>
    <div><dt>사전진단 상태</dt><dd>${STATE_LABEL[p.preStatus]}</dd></div>
    <div><dt>최종 제출일 <small>(한국시간)</small></dt><dd>${submittedDate(p.submittedAt)}</dd></div>
    <div><dt>현재 공식 고객사</dt><dd>${esc(officialCompanyLabel(p))}</dd></div>
    ${data.assignmentProjects?`<div><dt>현재 프로젝트</dt><dd>${esc(projectName(p))}</dd></div>`:''}
    <div><dt>현재 담당 상담사</dt><dd>${esc(assignmentLabel(p,counselorNames))}</dd></div>
  </dl>
  <div class="admin-editor-forms">
    ${Array.isArray(data.assignmentProjects)?classificationForm(p,data,disabled||editor.blocked?.classification,editor.drafts.classification):''}
    ${p.assignment==='unknown'?'<p class="hintline">담당 계정을 먼저 확인해 주세요.</p>':counselorForm(p,assignmentChoices(data.counselors.filter(c=>c.accountStatus==='active')),disabled||editor.blocked?.counselor,editor.drafts.counselor,assignmentLabel(p,counselorNames))}
  </div>
  <p role="status" data-assignment-status>${esc(editor.message)}</p>`;
}

const companyDirectory=d=>({...d,scope:'organization',organizationName:d.companyName,companies:d.totals.participants?[{name:d.companyName,total:d.totals.participants,counselors:d.totals.counselors}]:[]});
export function validCompanyDirectory(d,id){
  return !!d&&d.scope==='company'&&d.companyId===id&&label(d.companyName)&&!!d.totals&&Array.isArray(d.participants)&&Array.isArray(d.counselors)&&d.participants.every(p=>p?.companyName===d.companyName)&&d.counselors.every(c=>c?.assigned>0)&&validDirectory(companyDirectory(d));
}
export function adminCompanyDirectoryView(state){return adminDirectoryView({...state,data:state.data?companyDirectory(state.data):null,companyScoped:true}).replace('data-admin-directory="refresh"','data-company-directory-refresh').replace('id="admin-directory-status"','id="company-directory-status"')}

export function adminDirectoryView({data,loading=false,message='',editorNotice='',filter=NO_FILTER,companyScoped=false}){
  const head=`<div class="admin-section-head"><h2>내담자 관리</h2><button class="btn ghost" data-admin-directory="refresh" ${loading?'disabled aria-busy="true"':''}>관리 목록 다시 불러오기</button></div>`;
  const status=`<p role="status" class="hintline" id="admin-directory-status">${esc(loading?'운영 관리 목록을 조회하고 있습니다.':message)}</p>`;
  const notice=editorNotice?`<p class="hintline" role="status">${esc(editorNotice)}</p>`:'';
  if(!data)return head+status+notice;
  const t=data.totals,byId=new Map(data.counselors.map(c=>[c.id,c]));
  const rows=filterParticipants(data,filter);
  const showDate=!companyScoped||data.participants.some(p=>Number.isFinite(Date.parse(p.submittedAt)));
  const ordered=showDate?latestSubmissions(rows):rows;
  const showPost=data.participants.some(p=>p.postStatus!==undefined);
  const canAssign=!companyScoped&&Array.isArray(data.assignmentCompanies);
  const showProjects=canAssign&&Array.isArray(data.assignmentProjects);
  const officialCompanies=new Map((data.assignmentCompanies||[]).map(c=>[c.id,c]));
  for(const p of data.participants){
    if(label(p.companyId)&&!officialCompanies.has(p.companyId)){
      officialCompanies.set(p.companyId,{id:p.companyId,name:officialCompanyLabel(p)});
    }
  }
  const columns=['내담자 이름',...(companyScoped?[]:['입력 소속기업']),'공식 고객사',...(showProjects?['프로젝트']:[]),'담당 상담사','사전진단 상태',
    ...(showDate?['최종 제출일 (한국시간)']:[]),...(showPost?['사후진단']:[]),...(canAssign?['관리']:[]),'개인 결과물'];
  const tiles=`<div class="tiles" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))">
   <div class="tile" data-dir-kpi="participants"><span>등록 참여자</span><b>${t.participants}</b></div>
   <div class="tile c2" data-dir-kpi="counselors"><span>상담사</span><b>${t.counselors}</b></div>
   <div class="tile c3" data-dir-kpi="unassigned"><span>담당 상담사 미배정</span><b>${t.unassigned}</b></div>
   ${t.unknownCounselor?`<div class="tile c3" data-dir-kpi="unknown"><span>담당 확인 필요</span><b>${t.unknownCounselor}</b></div>`:''}</div>`;
  const hasOfficialTotals=Array.isArray(data.officialCompanies);
  const summaryLabel=hasOfficialTotals?'공식 고객사':'소속기업';
  const companyTotals=hasOfficialTotals?data.officialCompanies:data.companies;
  const companies=`<h3>${summaryLabel} 현황</h3><div class="scroll"><table class="t zebra" data-dir-companies><thead><tr><th scope="col">${summaryLabel}</th><th scope="col">참여자</th><th scope="col">담당 상담사 수</th></tr></thead><tbody>${companyTotals.map(c=>`<tr><td>${esc(hasOfficialTotals?officialCompanyLabel({companyId:c.id,officialCompanyName:c.name}):companyLabel(c.name))}</td><td>${c.total}</td><td>${c.counselors}</td></tr>`).join('')||'<tr><td colspan="3" class="empty">등록된 참여자가 없습니다.</td></tr>'}</tbody></table></div>`;
  const extra=[t.unassigned?`<tr data-counselor-row="unassigned"><td>담당 상담사 미배정</td><td>-</td><td>${t.unassigned}</td></tr>`:'',t.unknownCounselor?`<tr data-counselor-row="unknown"><td>담당 확인 필요</td><td>-</td><td>${t.unknownCounselor}</td></tr>`:''].join('');
  const counselors=`<h3>상담사 현황</h3><div class="scroll"><table class="t zebra" data-dir-counselors><thead><tr><th scope="col">상담사</th><th scope="col">로그인 아이디</th><th scope="col">담당 참여자</th></tr></thead><tbody>${data.counselors.map(c=>`<tr data-counselor-row="counselor"><td>${esc(c.name)}</td><td>${esc(c.loginId||'-')}</td><td>${c.assigned}</td></tr>`).join('')}${extra}${data.counselors.length||extra?'':'<tr><td colspan="3" class="empty">등록된 상담사가 없습니다.</td></tr>'}</tbody></table></div>
  ${t.unknownCounselor?'<p class="hintline" data-unknown-note>담당 확인 필요: 담당 상담사로 연결된 계정이 이 조직의 상담사 목록에 없습니다. 계정 상태를 운영자에게 확인해 주세요.</p>':''}`;
  const filters=`<div class="admin-directory-filters" data-dir-filters>
    <label for="dir-name">내담자 이름 <input type="search" class="in" id="dir-name" data-directory-filter="name" value="${esc(filter.name)}"></label>
    ${companyScoped?'':`<label for="dir-company">입력 소속기업 <select class="in" id="dir-company" data-directory-filter="company">${option('all','전체',filter.company)}${data.companies.map((c,i)=>option(String(i),companyLabel(c.name),filter.company)).join('')}</select></label>`}
    ${canAssign?`<label>공식 고객사 <select class="in" data-directory-filter="officialCompany">${option('all','전체',filter.officialCompany)}${option('unclassified','미분류',filter.officialCompany)}${assignmentChoices([...officialCompanies.values()]).map(c=>option(c.id,c.label,filter.officialCompany)).join('')}</select></label>`:''}
    ${showProjects?`<label>프로젝트 <select class="in" data-directory-filter="project">${option('all','전체',filter.project)}${option('unclassified','프로젝트 미분류',filter.project)}${directoryProjects(data,filter.officialCompany).map(p=>option(p.id,projectLabel(p),filter.project)).join('')}</select></label>`:''}
    <label for="dir-counselor">담당 상담사 <select class="in" id="dir-counselor" data-directory-filter="counselor">${option('all','전체',filter.counselor)}${data.counselors.map(c=>option(c.id,c.name+(c.loginId?' ('+c.loginId+')':''),filter.counselor)).join('')}${option('unassigned','미배정',filter.counselor)}${t.unknownCounselor?option('unknown','담당 확인 필요',filter.counselor):''}</select></label>
    <label for="dir-status">사전진단 <select class="in" id="dir-status" data-directory-filter="status">${option('all','전체',filter.status)}${STATES.map(s=>option(s,STATE_LABEL[s],filter.status)).join('')}</select></label>
    ${companyScoped?'':`<label>업무 상태 <select class="in" data-directory-filter="work">${Object.entries(WORK_LABELS).map(([key,label])=>option(key,label,filter.work)).join('')}</select></label>`}
    <button type="button" class="btn ghost" data-directory-reset>조건 초기화</button>
  </div>`;
  const list=`<section class="admin-directory-list"><h3>내담자 목록</h3>${filters}
    <p class="hintline" role="status" data-dir-count>조건에 맞는 내담자 ${rows.length}명 / 등록 내담자 ${t.participants}명</p>
    ${notice}
    <p class="hintline admin-scroll-hint">표를 좌우로 스크롤해 모든 열을 볼 수 있습니다.</p>
    <div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="내담자 목록">
      <table class="t zebra admin-directory-table" data-dir-participants><thead><tr>${columns.map(name=>`<th scope="col">${name}</th>`).join('')}</tr></thead>
      <tbody>${ordered.map(p=>`<tr tabindex="-1" data-dir-participant="${esc(p.id)}">
        <td><strong>${esc(p.name||'-')}</strong></td>${companyScoped?'':`<td>${esc(companyLabel(p.companyName))}</td>`}
        <td>${!companyScoped&&isUnclassified(p)?'<span class="admin-status-chip needs-action">미분류</span>':esc(companyScoped?data.organizationName:officialCompanyLabel(p))}</td>
        ${showProjects?`<td class="admin-directory-project">${esc(projectName(p))}</td>`:''}
        <td>${p.assignment==='assigned'?esc(assignmentLabel(p,byId)):`<span class="admin-status-chip ${p.assignment==='unassigned'?'needs-action':'needs-review'}">${esc(assignmentLabel(p,byId))}</span>`}</td>
        <td><span class="badge-s s-${p.preStatus==='submitted'?'pre':p.preStatus==='draft'?'prog':'new'}">${STATE_LABEL[p.preStatus]}</span></td>
        ${showDate?`<td class="admin-submitted-date">${submittedDate(p.submittedAt)}</td>`:''}
        ${showPost?`<td>${p.postStatus===undefined?'':postCell(p)}</td>`:''}
        ${canAssign?`<td><button type="button" class="btn ghost sm" data-directory-manage="${esc(p.id)}" aria-haspopup="dialog">관리</button></td>`:''}
        <td>${reportCell(p)}</td>
      </tr>`).join('')||`<tr><td colspan="${columns.length}" class="empty">${t.participants?'조건에 맞는 내담자가 없습니다.':'등록된 내담자가 없습니다.'}</td></tr>`}</tbody></table>
    </div></section>`;
  const scope=companyScoped?'고객사':'운영 조직';
  return head+status+`<p class="hintline" data-dir-scope>${scope}: ${esc(data.organizationName||'-')} · 조회 시각 ${esc(new Date(data.generatedAt).toLocaleString('ko-KR'))}</p>`+
    list+`<section class="admin-directory-summary">${tiles}${companyScoped?'':companies}${counselors}</section>`;
}
