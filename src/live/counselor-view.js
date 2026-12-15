import {esc,matchesOfficialCompany,namedChoices,officialCompanyLabel} from './fields.js';
import {kstDay} from './admin-directory-view.js';
import {postEntryUrl,postLinkUrl} from './assessment-notice.js';

function counselorStatus(p){return p.status==='submitted'?'submitted':p._assessmentId?'draft':'new'}
export function postNoticeBlocker(p,state,postUrl){
  if(state!=='submitted')return '사전진단 최종 제출 후 안내할 수 있습니다';
  if(p.postStatus==='submitted')return '사후진단 제출 완료';
  if(!p.postApproved)return '사후진단 허용 후 안내할 수 있습니다';
  if(!postUrl)return '진단 접속 주소 설정이 필요합니다';
  if(!p.loginId)return '로그인 ID가 없습니다';
  if(!p.nick)return '내담자 이름이 없습니다';
  return '';
}
// STEP 4: guidance for the no-login post link. Needs no counselor approval. It is offered only when the server found an
// ACTIVE post link that covers this participant (project link first, otherwise the organization-wide link).
function linkGuide(p,linkUrl){
  if(!linkUrl)return '<span class="hintline" data-post-link-none>사용 가능한 사후 링크 없음 (관리자에게 문의)</span>';
  return `<button class="btn ghost sm" data-copy-post-link="${esc(p.id)}">무로그인 사후링크 안내 복사</button>`;
}
function postCell(p,state,url,linkOn,assessmentUrl){
  const linkUrl=linkOn?postLinkUrl(assessmentUrl,p.postLinkId):null;
  if(p.anonymousIntake&&!linkOn)return '미지원';
  if(state!=='submitted')return '<span class="badge-s s-new">사전진단 완료 대기</span>';
  if(p.postStatus==='submitted')return `<span class="badge-s s-pre" data-post-status="submitted">제출 완료</span><span class="counselor-date">${esc(kstDay(p.postSubmittedAt)||'-')}</span>`;
  // Existing login path (kept during the transition): approval, then ID/password guidance. Not offered for no-login participants.
  const status=`<span class="badge-s s-${p.postStatus==='draft'?'prog':'new'}" data-post-status="${p.postStatus}">${p.postStatus==='draft'?'작성 중':'미응답'}</span>`;
  if(p.anonymousIntake)return status+linkGuide(p,linkUrl);
  const link=linkOn?linkGuide(p,linkUrl):'';
  if(!p.legacyPost)return status+link;
  if(!p.postApproved)return `<span class="badge-s s-new">허용 대기</span><button class="btn sm" data-approve-post="${esc(p.id)}">사후진단 허용</button>${link}`;
  const blocker=postNoticeBlocker(p,state,url);
  return status+`<button class="btn ghost sm" data-copy-post-notice="${esc(p.id)}" ${blocker?'disabled':''}>사후진단 안내 복사</button>${blocker?`<span class="hintline">${esc(blocker)}</span>`:''}${link}`;
}
export function counselorView({profile,records,counselorFilter,pname,assessmentUrl,postAvailable=false,postLinkOn=false,loadError=false,lastLoadedAt=null}){
  const companies=[...new Set(records.map(p=>p.company||'').filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  const officialCompanies=new Map();
  for(const p of records)if(p.companyId)officialCompanies.set(p.companyId,{id:p.companyId,name:officialCompanyLabel(p)});
  const officialOptions=namedChoices([...officialCompanies.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko')));
  const name=counselorFilter.name.toLocaleLowerCase();
  const rows=records.filter(p=>(!name||String(pname(p)||'').toLocaleLowerCase().includes(name))&&(counselorFilter.company==='all'||p.company===counselorFilter.company)&&matchesOfficialCompany(p,counselorFilter.officialCompany)&&(counselorFilter.status==='all'||(counselorFilter.status==='incomplete'?p.status!=='submitted':counselorStatus(p)===counselorFilter.status))).sort((a,b)=>String(b.submittedAt||b.preDate||'').localeCompare(String(a.submittedAt||a.preDate||''))||String(pname(a)||'').localeCompare(String(pname(b)||''),'ko'));
  const page=Math.min(counselorFilter.page||1,Math.max(1,Math.ceil(rows.length/20))),completed=records.filter(p=>p.status==='submitted').length;
  counselorFilter.page=page;
  const count=n=>loadError?'—':n, labels={new:'미시작',draft:'작성 중',submitted:'제출 완료'},url=postAvailable?postEntryUrl(assessmentUrl):null;
  return `<div class="wrap counselor-workspace noprint"><div class="filters counselor-heading"><div><h2>상담사 페이지</h2><p class="sub">${esc(profile.display_name||'상담사')} · 담당 내담자 관리</p></div><div class="acts"><button class="btn ghost" onclick="refresh()">새로 조회</button><button class="btn ghost" onclick="logout()">로그아웃</button></div></div>
  <section class="sec" aria-label="담당 내담자 현황"><p class="hintline">전체 담당 내담자 기준 · 최종 제출 시 완료${postAvailable?'':' · 사후진단 미운영'}</p><div class="tiles counselor-tiles"><div class="tile" data-kpi="total"><span>전체 담당 내담자</span><b>${count(records.length)}</b></div><div class="tile c2" data-kpi="completed"><span>사전진단 완료</span><b>${count(completed)}</b></div><div class="tile c3" data-kpi="incomplete"><span>사전진단 미완료</span><b>${count(records.length-completed)}</b></div>${postAvailable?`<div class="tile" data-kpi="post-submitted"><span>사후진단 제출 완료</span><b>${count(records.filter(p=>p.postStatus==='submitted').length)}</b></div>`:''}</div></section>
  <section class="card sec counselor-list" id="plist"><h2>담당 내담자</h2><form class="filters" onsubmit="event.preventDefault();filterCounselor()"><label for="cns-name">이름 검색</label><input class="in" id="cns-name" type="search" value="${esc(counselorFilter.name)}"><label for="cns-company">입력 소속기업</label><select class="in" id="cns-company" onchange="filterCounselor()"><option value="all">전체</option>${companies.map(c=>`<option value="${esc(c)}" ${counselorFilter.company===c?'selected':''}>${esc(c)}</option>`).join('')}</select><label for="cns-official-company">공식 고객사</label><select class="in" id="cns-official-company" onchange="filterCounselor()"><option value="all">전체</option>${records.some(p=>p.companyId===null)?`<option value="unclassified" ${counselorFilter.officialCompany==='unclassified'?'selected':''}>미분류</option>`:''}${officialOptions.map(c=>`<option value="${esc(c.id)}" ${counselorFilter.officialCompany===c.id?'selected':''}>${esc(c.label)}</option>`).join('')}</select><label for="cns-status">사전진단 상태</label><select class="in" id="cns-status" onchange="filterCounselor()">${[['all','전체'],['new','미시작'],['draft','작성 중'],['submitted','제출 완료'],['incomplete','미완료']].map(([v,l])=>`<option value="${v}" ${counselorFilter.status===v?'selected':''}>${l}</option>`).join('')}</select><button class="btn sm">검색</button><button class="btn ghost sm" type="button" onclick="filterCounselor(true)">초기화</button></form><p id="copy-notice-status" role="status"></p><p class="hintline" role="status">${loadError?`조회에 실패했습니다. 아래는 마지막 성공 조회 데이터입니다 (${esc(lastLoadedAt||'-')}). 새로 조회해 주세요.`:''} 검색 결과 ${rows.length}명 / 담당 내담자 ${records.length}명 · 최근 제출순</p>
  <div class="scroll counselor-table"><table class="t zebra"><thead><tr><th>이름</th><th>입력 소속기업</th><th>공식 고객사</th><th>사전진단 · 제출일</th><th>결과물</th>${postAvailable?'<th>사후진단</th>':''}</tr></thead><tbody>${rows.slice((page-1)*20,page*20).map(p=>{const state=counselorStatus(p);return `<tr data-participant="${esc(p.id)}"><td data-label="이름"><b>${esc(pname(p)||'-')}</b></td><td data-label="입력 소속기업">${esc(p.company||'-')}</td><td data-label="공식 고객사"><span>${esc(officialCompanyLabel(p))}</span></td><td data-label="사전진단 · 제출일"><span class="badge-s s-${state==='submitted'?'pre':state==='draft'?'prog':'new'}">${labels[state]}</span><div class="counselor-date">${esc(kstDay(p.submittedAt)||p.preDate||'-')}</div></td><td data-label="결과물">${state==='submitted'?`<details class="counselor-result-menu"><summary class="btn ghost sm" aria-haspopup="true">결과물 조회</summary><div class="counselor-menu"><button type="button" onclick="openRes('${esc(p.id)}','i')">고객등록신청서</button><button type="button" onclick="openRes('${esc(p.id)}','p')">고객용 리포트</button><button type="button" onclick="openRes('${esc(p.id)}','c')">상담사용 리포트</button></div></details>`:'<span class="hintline">최종 제출 후 열람 가능</span>'}</td>${postAvailable?`<td data-label="사후진단">${postCell(p,state,url,postLinkOn,assessmentUrl)}</td>`:''}</tr>`}).join('')||`<tr><td colspan="${postAvailable?6:5}" class="empty">${records.length?'검색·필터 조건에 맞는 내담자가 없습니다.':'배정된 내담자가 없습니다.'}</td></tr>`}</tbody></table></div>${rows.length>20?`<nav class="counselor-pagination" aria-label="내담자 목록 페이지"><button class="btn ghost sm" onclick="counselorPage(${page-1})" ${page<=1?'disabled':''}>이전</button><span>${page} / ${Math.max(1,Math.ceil(rows.length/20))}</span><button class="btn ghost sm" onclick="counselorPage(${page+1})" ${page>=Math.ceil(rows.length/20)?'disabled':''}>다음</button></nav>`:''}${postAvailable&&!postLinkOn&&records.some(p=>p.anonymousIntake)?'<p class="hintline counselor-post-note">\ubb34\ub85c\uadf8\uc778 \ucc38\uc5ec\uc790\uc758 \uc0ac\ud6c4\uc9c4\ub2e8\uc740 \ucd94\ud6c4 \uc9c0\uc6d0 \uc608\uc815\uc785\ub2c8\ub2e4.</p>':''}</section></div>`;
}
