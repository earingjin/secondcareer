import {esc} from './fields.js';
import {officialCompanyLabel, submittedDate, isPending, isUnclassified, latestSubmissions, directoryCompaniesTable, directoryCounselorsTable} from './admin-directory-view.js';

const ICON=d=>`<svg class="admin-kpi-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const KPI_ICONS={
  participants:ICON('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c2 .7 3.5 2.5 3.5 5.7"/>'),
  submitted:ICON('<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="m8.8 12.2 2.3 2.3 4.3-4.6"/>'),
  unclassified:ICON('<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H10l2 2.5h7.5A1.5 1.5 0 0 1 21 10v7.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>'),
  unassigned:ICON('<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c0-3.6 2.9-6 6.5-6 1.6 0 3 .4 4 1.2M18 14v6M15 17h6"/>')
};
export function adminDashboardView({data,loading,message}){
  const heading=`<div class="admin-section-head">
    <div><h2>운영 대시보드</h2><p class="hintline">환영합니다</p></div>
    <button class="btn ghost" data-admin-directory="refresh" ${loading?'disabled':''}>다시 불러오기</button>
  </div>`;
  const links='<section class="card sec admin-intake-section" data-intake-dashboard></section>';
  if(loading||!data){
    const status=loading?'내담자 현황을 조회하고 있습니다.':message||'내담자 현황을 조회해 주세요.';
    return heading+`<p class="admin-dashboard-status" role="status">${esc(status)}</p>`+links;
  }

  const participants=data.participants;
  const counts=[
    ['participants','전체 등록 내담자',participants.length],
    ['submitted','사전진단 제출 완료',participants.filter(p=>p.preStatus==='submitted').length],
    ['unclassified','고객사 미분류',participants.filter(isUnclassified).length],
    ['unassigned','담당 상담사 미배정',participants.filter(p=>p.assignment==='unassigned').length]
  ];
  const work=latestSubmissions(participants.filter(isPending));
  const assignment={assigned:'배정 완료',unassigned:'미배정',unknown:'담당 확인 필요'};
  const rows=work.map(p=>`<tr data-admin-work-row>
    <td><strong>${esc(p.name||'-')}</strong></td>
    <td>${submittedDate(p.submittedAt)}</td>
    <td><span class="admin-status-chip ${p.companyId===null?'needs-action':''}">${esc(officialCompanyLabel(p))}</span></td>
    <td><span class="admin-status-chip ${p.assignment==='assigned'?'':'needs-action'}">${assignment[p.assignment]}</span></td>
    <td><button class="btn ghost sm" data-admin-menu="admin-directory" data-admin-work-participant="${esc(p.id)}">진단 결과 관리</button></td>
  </tr>`).join('');
  return heading+`<div class="admin-dashboard-kpis">${counts.map(([key,label,value])=>`<button type="button" class="${(key==='unclassified'||key==='unassigned')&&value>0?'is-alert':''}" data-admin-dashboard-kpi="${key}" data-admin-menu="admin-directory" data-directory-preset="${key}">
    <span class="admin-kpi-label">${KPI_ICONS[key]}${label}</span><span class="admin-kpi-value"><b>${value.toLocaleString('ko-KR')}</b> 명</span>
  </button>`).join('')}</div>
  <section class="card sec admin-dashboard-work">
    <div class="admin-section-head"><h3>처리할 업무 <span class="admin-work-badge">${work.length.toLocaleString('ko-KR')}건</span></h3>
      <button class="btn ghost" data-admin-menu="admin-directory" data-directory-preset="pending">내담자 목록</button></div>
    ${data.totals.unknownCounselor?`<button class="btn ghost sm admin-work-review" data-admin-menu="admin-directory" data-directory-preset="unknown">담당 확인 필요 ${data.totals.unknownCounselor.toLocaleString('ko-KR')}명</button>`:''}
    ${rows?`<p class="hintline admin-scroll-hint">표를 좌우로 스크롤해 모든 열을 볼 수 있습니다.</p>
    <div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="처리할 내담자 목록"><table class="t zebra">
      <thead><tr>${['내담자 이름','최종 제출일 (한국시간)','고객사','상담사 배정','업무 이동'].map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody></table></div>`:`<p class="admin-dashboard-status" role="status">${!participants.length?'등록된 내담자가 없습니다.':'미분류 또는 미배정 내담자가 없습니다.'}</p>`}
  </section>
  <div class="admin-dashboard-status-tables" data-dashboard-status-tables><section class="card sec">${directoryCompaniesTable(data)}</section><section class="card sec">${directoryCounselorsTable(data)}</section></div>`+links;
}
