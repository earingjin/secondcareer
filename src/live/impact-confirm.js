// 6-C6 (requirements 10.4): confirmation texts for a business end (deactivation) and an account deletion.
// The counts come from the server (view=impact). The execution sends the confirmed impactKey; when the server finds an
// important count changed it writes nothing and answers IMPACT_CHANGED with the fresh counts, which are shown again.
const count=v=>Number.isSafeInteger(v)&&v>=0;
const unknown=v=>v===null;
const keyOK=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);

export function validImpact(kind,d){
  const i=d?.impact;if(!i||typeof i!=='object'||!keyOK(d.impactKey))return false;
  const usage=count(i.openPreDrafts)&&(count(i.openPostSessions)||unknown(i.openPostSessions))&&count(i.preSubmittedViaLinks);
  const people=['linkedParticipants','preSubmitted','postSubmitted','draftAssessments'].every(k=>count(i[k]))&&i.statisticsPreserved===true;
  const managers=i.managers===null||(!!i.managers&&count(i.managers.activeManagersWithAccess)&&count(i.managers.managersWithoutOtherActiveCompany));
  // The mode must be the one asked for: a state that moved meanwhile (another administrator) never shows the other text.
  if(kind==='company')return i.mode==='deactivate'&&people&&usage&&['projects','activeProjects','links','activeLinks'].every(k=>count(i[k]))&&managers;
  if(kind==='company-reactivate')return i.mode==='reactivate'&&people&&managers&&
    ['projects','activeProjects','endedActiveProjects','links','reopenLinks','reopenEndedLinks'].every(k=>count(i[k]));
  if(kind==='project')return i.mode==='deactivate'&&people&&usage&&count(i.links)&&count(i.activeLinks);
  if(kind==='project-reactivate')return i.mode==='reactivate'&&people&&typeof i.companyActive==='boolean'&&typeof i.projectEnded==='boolean'&&
    ['links','reopenLinks','reopenEndedLinks'].every(k=>count(i[k]));
  if(kind==='link')return usage&&typeof i.active==='boolean'&&typeof i.lastActivePublicPre==='boolean'&&i.statisticsPreserved===true;
  if(kind==='manager')return count(i.companies)&&count(i.activeCompanies)&&i.dataPreserved===true&&typeof d.deleteAvailable==='boolean';
  return false;
}

const post=i=>i.openPostSessions===null?'사후 링크 작성 중 세션 수는 확인하지 못했습니다':`사후 작성 중 ${i.openPostSessions}건`;
const people=i=>`· 연결된 내담자 ${i.linkedParticipants}명(사전 제출 ${i.preSubmitted}건 · 사후 제출 ${i.postSubmitted}건 · 작성 중 ${i.draftAssessments}건): 분류·진단 결과·보고서와 통합 분석·진행 현황 수치는 그대로 보존됩니다.`;

export function impactText(kind,name,i,includeCompanyManagers=false){
  const lines=[];
  if(kind==='company'){
    lines.push(`[고객사 업무 종료(비활성화) 영향 확인] ${name}`,people(i),
      `· 프로젝트 활성 ${i.activeProjects}개 / 전체 ${i.projects}개: 프로젝트 상태는 바뀌지 않지만 이 고객사의 새 프로젝트 등록·재활성화와 새 분류가 막힙니다.`,
      `· 진단 링크 사용 중 ${i.activeLinks}개 / 전체 ${i.links}개: 이 고객사·프로젝트 링크로 새 접수를 시작하거나 처음 제출할 수 없습니다.`,
      `· 작성 중 접수: 사전 ${i.openPreDrafts}건, ${post(i)}. 작성 중 응답의 사업 종료 처리 정책은 아직 정해지지 않았습니다. 접수를 완전히 끝내려면 링크도 비활성화해 주세요.`);
    if(includeCompanyManagers&&i.managers)lines.push(`· 고객사 담당자 ${i.managers.activeManagersWithAccess}명이 재활성화 전까지 이 고객사 현황을 볼 수 없습니다(이 중 다른 활성 고객사가 없는 담당자 ${i.managers.managersWithoutOtherActiveCompany}명). 담당자의 다른 고객사 접근은 유지됩니다.`);
    lines.push('· 공용 링크 접수와 내부 관리자 통계는 유지되며, 같은 고객사의 새 계약은 재활성화 후 새 프로젝트로 등록합니다.');
  }else if(kind==='company-reactivate'){
    lines.push(`[고객사 재활성화 영향 확인] ${name}`,
      `· 연결된 내담자 ${i.linkedParticipants}명의 분류·진단 결과·통계는 그대로입니다. 새 분류와 새 프로젝트 등록이 다시 가능해집니다.`,
      `· 프로젝트 활성 ${i.activeProjects}개 / 전체 ${i.projects}개: 상태는 바뀌지 않습니다. 비활성 프로젝트는 따로 재활성화해야 열립니다.${i.endedActiveProjects?` 활성 프로젝트 중 ${i.endedActiveProjects}개는 종료일이 지났습니다.`:''}`,
      `· 진단 링크 ${i.reopenLinks}개 / 전체 ${i.links}개가 재활성화 즉시 다시 접수를 받습니다(활성화·유효기간 안·프로젝트 활성 또는 고객사 링크).`);
    if(i.reopenEndedLinks)lines.push(`· 주의: 이 중 ${i.reopenEndedLinks}개는 종료일이 지난 프로젝트의 링크입니다. 링크 상태는 자동으로 바뀌지 않으니 재활성화 후 진단 링크 관리의 "종료일 경과 링크 확인"에서 확인하고 필요하면 비활성화해 주세요.`);
    if(includeCompanyManagers&&i.managers)lines.push(`· 이 고객사에 권한이 있는 활성 고객사 담당자 ${i.managers.activeManagersWithAccess}명의 현황 조회가 다시 열립니다.`);
    lines.push('· 같은 고객사의 새 계약은 재활성화 후 새 프로젝트와 새 링크로 등록해 주세요.');
  }else if(kind==='project-reactivate'){
    lines.push(`[프로젝트 재활성화 영향 확인] ${name}`,
      `· 연결된 내담자 ${i.linkedParticipants}명의 분류·진단 결과·통계는 그대로입니다.`,
      `· 진단 링크 ${i.reopenLinks}개 / 전체 ${i.links}개가 재활성화 즉시 다시 접수를 받습니다(활성화·유효기간 안).`);
    if(i.projectEnded)lines.push(`· 주의: 이 프로젝트는 종료일이 지났습니다.${i.reopenEndedLinks?` 다시 열리는 링크 ${i.reopenEndedLinks}개는 자동으로 바뀌지 않으니 필요하면 진단 링크 관리에서 비활성화해 주세요.`:''} 새 사업이면 재활성화 대신 새 프로젝트를 등록해 주세요.`);
    if(!i.companyActive)lines.push('· 고객사가 비활성 상태라 재활성화할 수 없습니다. 고객사를 먼저 재활성화해 주세요.');
  }else if(kind==='project'){
    lines.push(`[프로젝트 업무 종료(비활성화) 영향 확인] ${name}`,people(i),
      `· 진단 링크 사용 중 ${i.activeLinks}개 / 전체 ${i.links}개: 이 프로젝트 링크로 새 접수를 시작하거나 처음 제출할 수 없습니다. 링크의 연결 대상은 바뀌지 않습니다.`,
      `· 작성 중 접수: 사전 ${i.openPreDrafts}건, ${post(i)}. 작성 중 응답의 사업 종료 처리 정책은 아직 정해지지 않았습니다.`,
      includeCompanyManagers?'· 같은 고객사의 다른 프로젝트와 고객사 담당자 접근은 바뀌지 않습니다.':'· 같은 고객사의 다른 프로젝트는 영향을 받지 않습니다.');
  }else if(kind==='link'){
    lines.push(`[진단 링크 비활성화 영향 확인] ${name}`,
      `· 이 링크의 접수(새 시작·이어쓰기·제출)가 비활성화 즉시 중단됩니다. 작성 중 사전 ${i.openPreDrafts}건, ${post(i)}.`,
      `· 이 링크로 제출된 사전진단 ${i.preSubmittedViaLinks}건과 통계는 그대로 보존됩니다. 재활성화하면 다시 접수할 수 있습니다.`);
    if(i.lastActivePublicPre)lines.push('· 주의: 사용 중인 마지막 공용 사전진단 링크입니다. 비활성화하면 공용 사전진단 접수가 모두 중단됩니다.');
  }else{
    lines.push(`[고객사 담당자 계정 삭제(접근권한 회수) 영향 확인] ${name}`,
      `· 접근 가능한 고객사 ${i.companies}곳(이 중 활성 ${i.activeCompanies}곳) 전체에 대한 접근이 영구적으로 회수됩니다. 로그인과 이미 열린 화면의 조회가 즉시 차단됩니다.`,
      '· 계정·접근 이력·발급 기록과 고객사 집계 데이터는 보존됩니다. 삭제한 계정은 재활성화하거나 새 권한을 부여할 수 없으며 이메일도 다시 사용할 수 없습니다.',
      '· 일시적으로 막으려면 삭제 대신 계정 정지를 사용해 주세요.');
  }
  return lines.join('\n');
}

import {confirmModal} from './confirm-modal.js';
// load() → impact response; execute(key) → result. Shows the counts, asks, executes; on IMPACT_CHANGED shows the
// fresh counts and asks again (at most twice more). Returns null when the administrator cancels.
export async function confirmImpact({kind,name,load,execute,ask=text=>confirmModal({title:'영향 범위 확인',message:text,tone:kind.endsWith('-reactivate')?'caution':'danger'}),question,onConfirmed=()=>{},includeCompanyManagers=false,stillValid=()=>true}){
  let d=await load();
  for(let round=0;round<3;round++){
    if(!validImpact(kind,d))throw Error('영향 범위를 확인하지 못했습니다. 다시 조회해 주세요.');
    const prefix=round?'영향 범위가 바뀌었습니다. 최신 내용을 다시 확인해 주세요.\n\n':'';
    if(!await ask(prefix+impactText(kind,name,d.impact,includeCompanyManagers)+'\n\n'+question))return null;
    // The administrator may have left the screen, logged out or switched target while the modal was open: run nothing then.
    if(!stillValid())return null;
    onConfirmed(d.impact);
    try{return await execute(d.impactKey)}
    catch(error){if(error.code!=='IMPACT_CHANGED'||!error.data)throw error;d=error.data}
  }
  throw Error('영향 범위가 계속 바뀌고 있습니다. 잠시 후 다시 시도해 주세요.');
}
