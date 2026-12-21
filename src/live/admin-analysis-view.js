import {OPT} from '../js/03-options.js';
import {esc} from './fields.js';
import {latestSubmissions,submittedDate} from './admin-directory-view.js';
import {AGGREGATE_TABS,tabParts,validAggregate,validCompanyAggregate,comparisonAxes,breakdownLabel,breakdownSummary,trendTitle,trendOverlap} from './admin-aggregate-view.js';

const types=[['reemployment','재취업지원서비스'],['outplacement','전직지원서비스'],['corporate_consulting','기업컨설팅']];
const bases=[['pre','사전 제출일'],['post','사후 제출일'],['project','사업기간']];
const basisHints={pre:'사전진단을 제출한 날짜가 기간에 속한 내담자',post:'사후진단을 제출한 날짜가 기간에 속한 내담자',project:'프로젝트 운영기간이 기간과 겹치는 내담자'};
const industries=[...OPT['reg.industry'].map(x=>[x,x]),['__unclassified','미분류']];
const options=(entries,values)=>entries.map(([key,label])=>`<option value="${esc(key)}" ${values.includes(key)?'selected':''}>${esc(label)}</option>`).join('');
const filterKeys=['companyIds','projectIds','projectTypes','industries'];
const filterLabels={companyIds:'고객사',projectIds:'프로젝트',projectTypes:'프로젝트 유형',industries:'업종'};
const summaryKeys=[...filterKeys,'period','participantSelectionCount'];
const ordered=x=>Array.isArray(x)?[...x].sort():x;
const MAX_PERIODS=12;
const periodNames={startDate:'시작일',endDate:'종료일'};
const periodLabel=(period,index)=>period.label?.trim()||`${index+1}기간 ${period.startDate}~${period.endDate}`;
const sameRange=(actual,expected)=>actual?.startDate===expected.startDate&&actual?.endDate===expected.endDate;
const samePeriods=(actual,expected)=>Array.isArray(actual)&&actual.length===expected.length&&
  expected.every((period,index)=>sameRange(actual[index],period)&&actual[index].label===periodLabel(period,index));
function periodError({trendPeriods=[],basis,startDate,endDate}){
  if(!trendPeriods.length)return (startDate||endDate)&&(!startDate||!endDate||startDate>endDate)?'시작일과 종료일을 확인해 주세요.':'';
  for(const [i,period] of trendPeriods.entries()){
    if(!period.startDate||!period.endDate||period.startDate>period.endDate)return `${i+1}기간의 시작일과 종료일을 확인해 주세요.`;
    const prior=trendPeriods.slice(0,i);
    if(prior.some(p=>sameRange(p,period)))return '같은 기간을 두 번 추가할 수 없습니다.';
    if(basis!=='project'&&prior.some(p=>p.startDate<=period.endDate&&period.startDate<=p.endDate)){
      return '사전·사후 제출일을 기준으로 비교할 때는 기간이 겹칠 수 없습니다.';
    }
  }
  return '';
}

function matchesFilters(actual,requested){
  if(!actual)return false;
  const custom=requested.trendPeriods;
  const period=custom?{startDate:custom.map(p=>p.startDate).sort()[0],endDate:custom.map(p=>p.endDate).sort().at(-1),basis:requested.trendBasis}:requested.period;
  if(custom?!samePeriods(actual.trendPeriods,custom):actual.trendPeriods!==undefined)return false;
  return summaryKeys.every(key=>{
    const expected=key==='participantSelectionCount'?requested.participantIds?.length:requested[key];
    if(key==='period')return period?sameRange(actual.period,period)&&actual.period.basis===period.basis:actual.period===undefined;
    return JSON.stringify(ordered(actual[key]))===JSON.stringify(ordered(expected));
  });
}

function criteria(s){
  const {fields:f}=s, filters={};
  for(const key of filterKeys)if(f[key]?.length)filters[key]=f[key].map(x=>(key==='industries'||key==='companyIds')&&x==='__unclassified'?null:x);
  const error=periodError(f);if(error)throw Error(error);
  if(f.trendPeriods?.length){
    filters.trendBasis=f.basis||'pre';
    filters.trendPeriods=f.trendPeriods.map(({startDate,endDate,label})=>({startDate,endDate,...(label.trim()&&{label:label.trim()})}));
  }else if(f.startDate||f.endDate)filters.period={startDate:f.startDate,endDate:f.endDate,basis:f.basis||'pre'};
  return filters;
}

function catalogOptions(s){
  const entry=x=>[x.id,`${x.name}${x.status==='inactive'?' (비활성)':''}`];
  const companyNames=new Map(s.companies.map(x=>[x.id,x.name]));
  return {
    companyIds:[...s.companies.map(entry),['__unclassified','미분류']],projectTypes:types,industries,
    projectIds:s.projects.map(x=>[x.id,`${entry(x)[1]} · ${companyNames.get(x.company_id)??'고객사 미분류'}`]),
  };
}

function filterText(s){
  const catalog=catalogOptions(s), labels=['고객사','프로젝트','유형','업종'];
  const parts=filterKeys.flatMap((key,i)=>s.fields[key]?.length?[`${labels[i]} ${s.fields[key].map(id=>catalog[key].find(([value])=>value===id)?.[1]??id).join(', ')}`]:[]);
  const {startDate,endDate,basis,trendPeriods}=s.fields;
  if(trendPeriods?.length){
    const dates=trendPeriods.map((period,i)=>breakdownLabel({...period,key:`P${i+1}`,label:periodLabel(period,i)}));
    parts.push(`${bases.find(([code])=>code===(basis||'pre'))[1]} · ${dates.join(', ')} (한국시간)`);
  }
  else if(startDate||endDate)parts.push(`${bases.find(([code])=>code===(basis||'pre'))[1]} ${startDate||'?'}~${endDate||'?'} (한국시간)`);
  // UX-01: a customer workspace is fixed to that customer, so its summary names the customer instead of the whole organization.
  if(s.companyId){
    const scope=`고객사 ${s.companies.find(x=>x.id===s.companyId)?.name??s.data?.companyName??'선택 고객사'}`;
    return parts.length?[scope,...parts].join(' · '):`${scope} 전체 (추가 조건 없음)`;
  }
  return parts.length?parts.join(' · '):'조건 없음 (조직 전체)';
}
function projectOptions(s,catalog){
  const companies=new Set(s.fields.companyIds??[]);
  const allowed=new Set(s.projects.filter(project=>!companies.size||companies.has(project.company_id)).map(project=>project.id));
  const conflicts=(s.fields.projectIds??[]).filter(id=>!allowed.has(id));
  const selected=new Set(conflicts);
  return {entries:catalog.projectIds.filter(([id])=>allowed.has(id)||selected.has(id)),conflicts};
}

const searchMatch=(label,query)=>label.toLowerCase().includes(query.trim().toLowerCase());
const AUTO_CLOSE_MS=800;
function filterDropdown(s,key,entries,conflicts=[]){
  const ready=s.catalog==='ready';
  const label=filterLabels[key], values=s.fields[key]??[], open=s.openFilter===key, query=s.filterSearch[key]??'', names=new Map(entries);
  const chip=value=>{
    const text=names.get(value)??value;
    return `<button type="button" class="admin-analysis-chip" data-analysis-action="remove-filter" data-analysis-key="${key}" data-analysis-value="${esc(value)}" aria-label="${esc(text)} 조건 해제" title="${esc(text)}"><span>${esc(text)}</span><span aria-hidden="true">×</span></button>`;
  };
  return `<div class="admin-analysis-picker" data-analysis-group="${key}">
    <span class="admin-analysis-picker-label" id="analysis-label-${key}">${label}</span>
    <div class="admin-analysis-picker-box" data-analysis-selected="${key}">${values.map(chip).join('')}<button type="button" class="admin-analysis-picker-toggle" data-analysis-action="filter" data-analysis-key="${key}" aria-expanded="${open}" aria-controls="analysis-options-${key}" aria-label="${label} 선택 목록 ${open?'닫기':'열기'} (${values.length?`${values.length}개 선택됨`:'전체'})">${values.length?'':'전체'}</button></div>
    <div id="analysis-options-${key}" class="admin-analysis-picker-panel" ${open?'':'hidden'}>
      ${open&&!ready?(s.catalog==='failed'?'<p class="hintline" data-analysis-catalog-state>선택 목록을 불러오지 못했습니다. <button type="button" class="btn ghost sm" data-analysis-action="catalog">다시 불러오기</button></p>':'<p class="hintline" data-analysis-catalog-state aria-busy="true">선택 목록을 불러오고 있습니다.</p>'):''}
      ${open&&ready?`<label>${label} 검색 <input class="in" type="search" data-analysis-filter-search="${key}" value="${esc(query)}"></label>
      <div class="admin-analysis-picker-list">
        ${entries.map(([value,text])=>`<label data-analysis-option="${esc(text)}" ${searchMatch(text,query)?'':'hidden'}><input type="checkbox" data-analysis-field="${key}" value="${esc(value)}" ${values.includes(value)?'checked':''}> <span>${esc(text)}${conflicts.includes(value)?' (선택한 고객사 범위 밖)':''}</span></label>`).join('')}
      </div>
      <p class="hintline" data-analysis-no-options ${entries.some(([,text])=>searchMatch(text,query))?'hidden':''}>${entries.length?'검색 결과가 없습니다.':'선택할 항목이 없습니다.'}</p>`:''}
    </div>
  </div>`;
}

const allSelected=s=>!!s.candidates?.length&&s.selected.size===s.candidates.length&&s.candidates.every(p=>s.selected.has(p.id));
const modeText=s=>s.onlySelected?`선택 내담자 ${s.selected.size}명${allSelected(s)?' (조건 결과 전체)':''}`:'필터에 해당하는 전체 내담자';
function conditionText(s){return `${filterText(s)} · ${modeText(s)}`}
// 6-D1-4: no filter, period or direct selection. The first screen entry and 조건 초기화 analyse this scope without looking up
// the candidate list; a comparison axis alone still counts (it only splits the same population).
function wholeScope(s){try{return !Object.keys(criteria(s)).length&&!s.onlySelected}catch{return false}}
// A conditioned result keeps its '조건 적용' label; the unconditioned scope is labelled by the organization or the customer.
const scopeLabel=(s,d)=>wholeScope(s)?(d.scope==='company'?d.companyName:'조직 전체'):'조건 적용 통합 결과';
const outputData=s=>({...s.data,analysisLabel:scopeLabel(s,s.data),analysisConditions:conditionText(s)});

// PERF-02: the server reads at most 64 KiB of request body. A direct selection that would not fit is never split into
// several requests (their averages cannot be combined): selecting every candidate is sent as the equivalent filter-only
// request, and any other oversized selection is refused before sending.
const REQUEST_LIMIT=64*1024;
const bodyBytes=body=>new TextEncoder().encode(JSON.stringify(body)).length;
function requestBody(s){
  const body=criteria(s);
  if(s.fields.comparisonAxis)body.comparisonAxis=s.fields.comparisonAxis;
  if(body.trendPeriods)body.trendGranularity='custom';
  if(!s.onlySelected)return body;
  const withIds={...body,participantIds:[...s.selected]};
  if(bodyBytes(withIds)<=REQUEST_LIMIT)return withIds;
  if(allSelected(s))return body;
  throw Error(selectionLimitText(s,body));
}
function selectionLimitText(s,body){
  const max=Math.max(0,Math.floor((REQUEST_LIMIT-bodyBytes({...body,participantIds:[]})+1)/39));
  return `직접 선택 ${s.selected.size}명은 한 번에 보낼 수 있는 범위(약 ${max.toLocaleString('ko-KR')}명)를 넘습니다. 조건 결과 전체를 선택하거나 조건을 좁혀 다시 선택해 주세요.`;
}
function selectionOverLimit(s){
  if(!s.onlySelected||!s.candidates||allSelected(s))return '';
  try{const body=requestBody({...s,onlySelected:false});return bodyBytes({...body,participantIds:[...s.selected]})>REQUEST_LIMIT?selectionLimitText(s,body):''}catch{return ''}
}

// 6-D1-2: fingerprint of a target ID set, built exactly as the server builds candidateDigest/targetDigest (lower-case IDs,
// duplicates removed, sorted by code unit, newline-joined, SHA-256 hex). Equal head counts with different people differ here.
const DIGEST=/^[0-9a-f]{64}$/;
async function idSetDigest(ids){
  const text=[...new Set([...ids].map(id=>String(id).toLowerCase()))].sort().join('\n');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// UX-02: official customer and project names from the same candidate response tell people with the same name apart.
function labelCandidates(rows,companies,projects){
  const companyNames=new Map(companies.map(x=>[x.id,x.name])), projectRows=new Map(projects.map(x=>[x.id,x]));
  return rows.map(p=>{
    const project=projectRows.get(p.projectId);
    return {...p,
      companyLabel:p.companyId===null?'고객사 미분류':companyNames.get(p.companyId)??'고객사 확인 필요',
      projectLabel:p.projectId===undefined?'—':project&&project.company_id===p.companyId?project.name:'프로젝트 미분류'};
  });
}
function listing(s){
  const query=(s.search||'').trim().toLowerCase(), pageSize=25;
  const matches=query?s.candidates.filter(p=>[p.name,p.companyLabel,p.projectLabel].some(text=>String(text??'').toLowerCase().includes(query))):s.candidates;
  const last=Math.max(0,Math.ceil(matches.length/pageSize)-1);s.page=Math.min(s.page,last);
  return {matches,rows:matches.slice(s.page*pageSize,(s.page+1)*pageSize),hasNext:s.page<last};
}

function keepPrompt(s){
  const p=s.keepPrompt;if(!p)return '';
  const out=p.total-p.kept.length;
  return `<div class="notice-s" role="alertdialog" aria-labelledby="analysis-keep-title" aria-describedby="analysis-keep-text" data-analysis-keep-prompt>
    <strong id="analysis-keep-title">분석 기간 조건이 바뀌었습니다</strong>
    <p id="analysis-keep-text">기존에 직접 선택한 내담자 ${p.total}명 중 ${p.kept.length}명이 새 조건에 해당합니다.${out?` ${out}명은 새 조건에 해당하지 않아 제외됩니다.`:''} 선택을 어떻게 할까요?</p>
    <div class="acts"><button type="button" class="btn" data-analysis-action="keep-selection">선택 유지 (${p.kept.length}명)</button><button type="button" class="btn ghost" data-analysis-action="clear-selection">선택 초기화</button><button type="button" class="btn ghost" data-analysis-action="cancel-selection">취소</button></div>
  </div>`;
}

function targetView(s){
  const loaded=!!s.candidates, count=s.candidates?.length??0, target=s.onlySelected?s.selected.size:count;
  const state=loaded
    ?`<span>후보 ${count}명${s.onlySelected?(s.periodHeld?` · 이전 선택 ${s.selected.size}명 · 재확인 필요`:` · 선택 ${s.selected.size}명`):''}</span><strong data-analysis-target-count>이번 분석 대상: ${target}명</strong>`
    :s.needsCandidates
      ?`<span class="hintline" data-analysis-refresh-needed>${s.targetsChanged?'분석 대상이 후보와 달라 후보를 다시 조회해야 합니다. 분석 결과 조회를 누르면 다시 조회합니다.':'조건이 변경되었습니다. 분석 결과 조회를 누르면 새 조건으로 조회합니다.'}</span>`
      :`<span class="hintline">${s.looking?'후보를 조회하고 있습니다.':s.failed?'후보를 불러오지 못했습니다. 분석 결과 조회를 누르면 다시 조회합니다.':'후보 목록은 아직 조회하지 않았습니다. 분석 결과 조회를 누르면 조회합니다.'}</span>`;
  const reload=!loaded&&s.onlySelected&&!s.busy&&!s.looking?'<button type="button" class="btn ghost sm" data-analysis-action="candidates">후보 다시 조회</button>':'';
  const heading=`<div class="admin-analysis-target" role="group" aria-label="분석 대상" data-analysis-mode>
    ${state}${reload}</div>
    ${loaded&&count===0?'<p class="hintline">해당 조건의 후보가 없습니다.</p>':loaded&&s.onlySelected&&target===0?'<p class="hintline">내담자를 선택하지 않으면 분석 대상은 0명입니다.</p>':''}`;
  if(!s.onlySelected||!loaded||!count)return heading;
  const {matches,rows,hasNext}=listing(s), over=selectionOverLimit(s);
  return `${heading}
    ${over?`<p class="notice-s" data-analysis-selection-limit>${esc(over)}</p>`:''}
    <div class="admin-form-toolbar"><label>이름·고객사·프로젝트 검색 <input class="in" type="search" value="${esc(s.search)}" data-analysis-search placeholder="입력 후 Enter"></label>
      <div class="acts"><button type="button" class="btn ghost sm" data-analysis-action="page-select" ${rows.length?'':'disabled'}>현재 페이지 전체 선택</button>
      <button type="button" class="btn ghost sm" data-analysis-action="page-clear" ${rows.length?'':'disabled'}>현재 페이지 선택 해제</button>
      <button type="button" class="btn ghost sm" data-analysis-action="all-select" ${allSelected(s)?'disabled':''}>조건 결과 전체 선택 (${count}명)</button>
      <button type="button" class="btn ghost sm" data-analysis-action="all-clear" ${s.selected.size?'':'disabled'}>선택 전체 해제</button></div></div>
    ${s.search.trim()?`<p class="hintline" data-analysis-search-count>검색 결과 ${matches.length}명 (선택은 검색과 관계없이 유지됩니다)</p>`:''}
    ${rows.length?`<div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="분석 후보 목록"><table class="t"><thead><tr><th>선택</th><th>내담자</th><th>고객사</th><th>프로젝트</th><th>사전 제출일 (한국시간)</th></tr></thead><tbody>${rows.map(p=>`<tr><td><input type="checkbox" data-analysis-person="${esc(p.id)}" aria-label="${esc(`${p.name} 선택 (${p.companyLabel} · ${p.projectLabel})`)}" ${s.selected.has(p.id)?'checked':''}></td><td>${esc(p.name)}</td><td>${esc(p.companyLabel)}</td><td>${esc(p.projectLabel)}</td><td>${submittedDate(p.submittedAt)}</td></tr>`).join('')}</tbody></table></div>`:'<p>검색과 일치하는 후보가 없습니다.</p>'}
    <div class="acts"><button type="button" class="btn ghost" data-analysis-action="prev" ${s.page?'':'disabled'}>이전 후보</button><button type="button" class="btn ghost" data-analysis-action="next" ${hasNext?'':'disabled'}>다음 후보</button></div>`;
}

function validTrend(trend,filters,requested,targetCount){
  if(!requested.trendPeriods)return trend===undefined;
  if(!trend||trend.granularity!=='custom'||trend.timeZone!=='Asia/Seoul'||
    !sameRange(trend,filters.period)||trend.basis!==filters.period.basis||
    !samePeriods(trend.buckets,requested.trendPeriods))return false;
  const byProject=trend.basis==='project';
  if(trend.membership!==(byProject?'project_overlap':'submission_date')||
    !Number.isInteger(trend.overlapTargetCount)||trend.overlapTargetCount<0||trend.overlapTargetCount>targetCount||
    !trend.buckets.every((bucket,index)=>bucket.key===`P${index+1}`))return false;
  const extra=trend.buckets.reduce((sum,bucket)=>sum+bucket.targetCount,0)-targetCount;
  return byProject?extra>=trend.overlapTargetCount&&extra<=trend.overlapTargetCount*(trend.buckets.length-1)
    :extra===0&&trend.overlapTargetCount===0;
}

function customPeriodFields(periods){
  return periods.map((p,i)=>`<div class="admin-form-toolbar admin-trend-period" role="group" aria-label="비교 기간 ${i+1}">
    <label>기간 이름 <input class="in" type="text" maxlength="40" placeholder="${i+1}기간" data-analysis-field="label" data-analysis-period="${i}" value="${esc(p.label)}"></label>
    ${['startDate','endDate'].map(key=>`<label>${periodNames[key]} <input class="in" type="date" min="0001-01-01" max="9999-12-31" data-analysis-field="${key}" data-analysis-period="${i}" value="${esc(p[key])}"></label>`).join('')}
    <button type="button" class="btn ghost sm" data-analysis-action="remove-period" data-analysis-index="${i}" aria-label="비교 기간 ${i+1} 삭제">삭제</button>
  </div>`).join('');
}

function resultView(s){
  if(!s.data)return '';
  const d=s.data, [kind,i]=s.detail.split(':'), row=kind==='comparison'?d.comparison?.groups[i]:kind==='trend'?d.trend?.buckets[i]:null;
  const label=scopeLabel(s,d), detail=row?{...d,...row,analysisLabel:breakdownLabel(row)}:{...d,analysisLabel:label};
  const kpi=(title,value,note)=>`<div class="admin-kpi" data-note="${note}"><dt>${title}</dt> <dd><strong>${value}</strong><span class="admin-kpi-unit">명</span></dd></div>`;
  const sep='<span class="admin-kpi-sep"> · </span>';
  return `<p class="admin-analysis-applied" data-analysis-applied><strong>적용된 분석 조건</strong> · ${esc(conditionText(s))}</p>
  <dl class="admin-kpis" data-analysis-count>${[kpi('분석 대상',d.targetCount,'조건에 해당하는 내담자'),kpi('사전·사후 대응',d.population.n,'사전·사후 모두 대응'),kpi('만족도',d.population.satN,'만족도 분석 대상'),kpi('8번 유효 사전진단',d.prePopulation.n,`사전 제출 ${d.prePopulation.n+(d.prePopulation.excludedInvalid||0)}명 중`)].join(sep)}</dl>
  <details class="admin-analysis-basis"><summary>집계 기준 안내</summary><p class="hintline">분석 대상은 조건에 해당하는 내담자 수이고, 8번 유효 사전진단은 사전진단 최종 제출자 중 유효한 15문항과 첫 회기 기대 보기 1~2개 응답을 가진 인원이라 분석 대상 수와 다를 수 있습니다.</p></details>
  ${d.targetCount===0?'<p class="notice-s" data-analysis-empty>조건에 해당하는 내담자가 없어 분석 결과가 없습니다. 조건을 바꿔 다시 조회해 주세요.</p>':''}
  ${breakdownSummary('집단 비교',d.comparison?.groups,'comparison',{axis:d.comparison?.axis,detail:s.detail})}
  ${trendOverlap(d.trend)}
  ${breakdownSummary(trendTitle(d.trend),d.trend?.buckets,'trend',{detail:s.detail})}
  <h3>${esc(detail.analysisLabel)}</h3>${row?'<button type="button" class="btn ghost" data-analysis-detail="all">통합 결과 보기</button>':''}
  <div class="filters" role="tablist" aria-label="분석 항목">${AGGREGATE_TABS.map(([key,label])=>`<button type="button" class="btn ${s.tab===key?'':'ghost'} sm" role="tab" aria-selected="${s.tab===key}" data-analysis-tab="${key}">${esc(label)}</button>`).join('')}</div>
  ${tabParts(detail,s.tab)}`;
}

// 6-D1-4: one screen for condition setting, result and output. Opening it analyses the whole scope once (no candidate lookup);
// every later query is started by 분석 결과 조회 or 조건 초기화, never by a single condition change.
export function createAdminAnalysis({api,repaint,clearPrint,print,download,workspace=()=>document.querySelector('[data-analysis-workspace]')}){
  let state=null,closeTimer=0;
  const stopClose=()=>{clearTimeout(closeTimer);closeTimer=0};
  function invalidate(s){s.run++;s.data=null;s.busy=false;s.looking=false;s.failed=false;s.message='';s.keepPrompt=null;clearPrint()}
  // hold: a period change keeps a direct selection aside (periodHeld) until 분석 결과 조회 asks what to do with it; every other change drops it.
  function invalidateCandidates(s,targetsChanged=false,hold=false){
    s.needsCandidates=true;s.targetsChanged=targetsChanged;s.candidates=null;s.page=0;
    s.periodHeld=hold&&s.onlySelected&&s.selected.size>0;
    if(!s.periodHeld)s.selected.clear();
  }
  // The candidate response is only trusted when it matches the request, has unique IDs and its fingerprint matches the IDs (6-D1-2).
  async function checkLookup(d,s,filters){
    const namedRows=rows=>Array.isArray(rows)&&rows.every(row=>row&&typeof row.id==='string'&&typeof row.name==='string');
    const optionalId=value=>value===undefined||value===null||typeof value==='string';
    if(d.companyId!==s.companyId||!matchesFilters(d.filters,filters)||![d.candidates,d.companies,d.projects].every(namedRows)||
      !d.candidates.every(row=>optionalId(row.companyId)&&optionalId(row.projectId))||
      new Set(d.candidates.map(row=>row.id)).size!==d.candidates.length||!DIGEST.test(d.candidateDigest??'')||
      d.candidateDigest!==await idSetDigest(d.candidates.map(row=>row.id)))throw Error('분석 후보 응답을 확인하지 못했습니다.');
  }
  async function candidates(s,keepSelection=false){
    invalidate(s);s.candidates=null;if(!keepSelection){s.selected.clear();s.periodHeld=false}s.page=0;s.busy=true;s.looking=true;const run=s.run;repaint();
    try{
      const filters=criteria(s), d=await api.adminAnalysis(filters,s.companyId,true);
      if(state!==s||s.run!==run)return;
      await checkLookup(d,s,filters);
      if(state!==s||s.run!==run)return;
      s.candidateDigest=d.candidateDigest;
      s.companies=d.companies;s.projects=d.projects;s.catalog='ready';s.candidates=labelCandidates(latestSubmissions(d.candidates),d.companies,d.projects);
      s.needsCandidates=false;s.targetsChanged=false;
    }catch(error){if(state===s&&s.run===run){s.message=error.message;s.failed=true}}
    finally{if(state===s&&s.run===run){s.busy=false;s.looking=false;repaint()}}
  }
  // The customer and project choices come from the same lookup. It is made only when a choice list is opened, so the first
  // analysis never downloads the candidate list; the shown result and its output are not touched.
  async function loadCatalog(s){
    if(s.catalog==='loading'||s.catalog==='ready')return;
    s.catalog='loading';repaint();
    try{
      const filters={}, d=await api.adminAnalysis(filters,s.companyId,true);
      if(state!==s)return;
      await checkLookup(d,s,filters);
      if(state!==s)return;
      s.companies=d.companies;s.projects=d.projects;s.catalog='ready';
    }catch{if(state===s)s.catalog='failed'}
    finally{
      if(state===s){
        repaint();
        const key=s.openFilter;
        if(key&&s.catalog==='ready')workspace()?.querySelector(`[data-analysis-filter-search="${key}"]`)?.focus({preventScroll:true});
      }
    }
  }
  async function analyze(s){
    // Without a looked-up candidate list only the whole scope can run: there is no list to compare the server's target set with.
    const verify=!!s.candidates;
    if(!verify&&!wholeScope(s))return;
    invalidate(s);s.busy=true;const run=s.run;repaint();
    try{
      const body=requestBody(s);
      // 6-D1-2: the set this run means, fixed before sending. A whole-filter run means the looked-up candidates; a direct run
      // means the selected IDs, also when every candidate is selected and the request goes without IDs (PERF-02).
      const direct=s.onlySelected, expected=!verify?null:direct?s.selected.size:s.candidates.length, expectedDigest=!verify?null:direct?await idSetDigest(s.selected):s.candidateDigest;
      if(state!==s||s.run!==run)return;
      let d;
      try{d=await api.adminAnalysis(body,s.companyId)}
      catch(error){
        // A selected person who left the permitted scope is refused as a whole; the candidates are stale, so the next run reloads them.
        if(error.status===403&&s.onlySelected&&state===s&&s.run===run){invalidateCandidates(s,true);throw Error(`${error.message} 선택한 내담자가 바뀌었을 수 있어 직접 선택을 비웠습니다. 분석 결과 조회를 누르면 후보를 다시 조회합니다.`)}
        throw error;
      }
      if(state!==s||s.run!==run)return;
      const valid=report=>s.companyId?validCompanyAggregate(report,s.companyId):validAggregate(report);
      const groups=d?.comparison?.groups??[], buckets=d?.trend?.buckets??[];
      if(!valid(d)||!matchesFilters(d.filters,body)||d.comparison?.axis!==body.comparisonAxis||
        !validTrend(d.trend,d.filters,body,d.targetCount)||
        !Number.isInteger(d.targetCount)||d.targetCount<0||!DIGEST.test(d.targetDigest??'')||!Array.isArray(groups)||!Array.isArray(buckets)||
        ![...groups,...buckets].every(row=>row&&Number.isInteger(row.targetCount)&&row.targetCount>=0&&row.targetCount<=d.targetCount&&
          valid({...d,...row})&&row.population.n+row.population.excludedInvalid<=row.targetCount&&
          row.prePopulation.n+row.prePopulation.excludedInvalid<=row.targetCount&&
          row.status===(row.population.n||row.prePopulation.n?'available':'no_data'))||
        (d.comparison&&groups.reduce((n,row)=>n+row.targetCount,0)!==d.targetCount))throw Error('분석 조건과 일치하는 응답을 확인하지 못했습니다.');
      if(verify&&d.targetCount!==expected){
        // The stored population moved after the lookup. Show nothing from this response, drop the stale candidates and any direct
        // selection (never adjusted silently), and let the next run reload them.
        invalidateCandidates(s,true);
        throw Error(`서버의 분석 대상 ${d.targetCount}명이 조회한 ${direct?'선택':'후보'} ${expected}명과 달라 결과를 표시하지 않았습니다. 분석 결과 조회를 누르면 후보를 다시 조회합니다.${direct?' 직접 선택은 새 후보 목록에서 다시 선택해 주세요.':''}`);
      }
      if(verify&&d.targetDigest!==expectedDigest){
        // 6-D1-2: same head count, different people (for example one left the filter and another joined after the lookup).
        invalidateCandidates(s,true);
        throw Error(`서버의 분석 대상은 ${expected}명으로 같지만 조회한 ${direct?'선택과':'후보와'} 대상자가 달라 결과를 표시하지 않았습니다. 분석 결과 조회를 누르면 후보를 다시 조회합니다.${direct?' 직접 선택은 새 후보 목록에서 다시 선택해 주세요.':''}`);
      }
      s.data=d;s.detail='all';
    }catch(error){if(state===s&&s.run===run){s.message=error.message;s.failed=true}}
    finally{if(state===s&&s.run===run){s.busy=false;repaint()}}
  }
  // The single question after a period change: keep the earlier selection (only people who still match the new condition), clear it,
  // or cancel. The new candidates are already looked up, so the counts shown are the server's; nothing is analysed before the answer.
  // The question is gone after an answer: focus goes back to 분석 결과 조회, or to the result heading while the analysis runs.
  const afterAnswer=(running=false)=>workspace()?.querySelector(running?'#analysis-result':'[data-analysis-action="run"]')?.focus({preventScroll:true});
  function offerKeep(s){
    const inside=new Set(s.candidates.map(p=>p.id)), ids=[...s.selected];
    s.keepPrompt={kept:ids.filter(id=>inside.has(id)),total:ids.length};
    repaint();workspace()?.querySelector('[data-analysis-action="keep-selection"]')?.focus({preventScroll:true});
  }
  // 분석 결과 조회: the whole scope runs at once; filters and direct selection look up the candidates (population check) first and
  // then analyse. Direct selection still needs the person to choose from the refreshed list, so it stops after the lookup.
  async function run(s){
    if(s.busy)return;
    // A selection kept aside by a period change only matters in direct-selection mode; the whole-filter mode drops it as before.
    if(s.periodHeld&&!s.onlySelected){s.selected.clear();s.periodHeld=false}
    const hold=s.periodHeld&&s.onlySelected&&s.selected.size>0;
    if(hold||!s.candidates||s.needsCandidates){
      if(wholeScope(s)&&!s.targetsChanged){await analyze(s);return}
      const changed=s.targetsChanged;
      await candidates(s,hold);
      if(state!==s||!s.candidates||s.message)return;
      if(hold){offerKeep(s);return}
      if(s.onlySelected){s.message=`${changed?'분석 대상이 바뀌어':'조건이 바뀌어'} 후보를 다시 불러왔습니다. 직접 선택할 내담자를 확인한 뒤 분석 결과 조회를 눌러 주세요.`;repaint();return}
    }
    await analyze(s);
  }
  return {
    // Entering the screen analyses the whole scope. Re-entering the same scope while it is open does nothing.
    open(companyId){
      if(state&&state.companyId===companyId)return;
      if(state){state.run++;clearPrint()}
      stopClose();state={companyId,fields:{},companies:[],projects:[],catalog:'idle',groupOn:false,periodOn:false,periodHeld:false,keepPrompt:null,candidates:null,needsCandidates:false,page:0,selected:new Set(),onlySelected:false,search:'',openFilter:null,filterSearch:{},advanced:false,run:0,detail:'all',tab:'r1',busy:false,looking:false,failed:false,message:''};
      void run(state);
    },
    reset(){stopClose();if(state)state.run++;state=null;clearPrint()},
    closeFilter(workspace,restoreFocus=false){
      stopClose();
      if(!state?.openFilter||!workspace)return;
      const picker=workspace.querySelector('[data-analysis-group="'+state.openFilter+'"]');
      state.openFilter=null;
      if(!picker)return;
      const button=picker.querySelector('[data-analysis-action="filter"]');
      picker.querySelector('.admin-analysis-picker-panel').hidden=true;
      button.setAttribute('aria-expanded','false');
      if(restoreFocus)button.focus({preventScroll:true});
    },
    // A pick closes the list after a short pause; picking again within the pause keeps it open and restarts the pause.
    scheduleClose(){
      if(!state?.openFilter)return;
      stopClose();
      closeTimer=setTimeout(()=>{
        closeTimer=0;
        const root=workspace(), panel=root?.querySelector('[data-analysis-group="'+state?.openFilter+'"] .admin-analysis-picker-panel');
        if(state?.openFilter&&root)this.closeFilter(root,!!panel?.contains(document.activeElement));
      },AUTO_CLOSE_MS);
    },
    searchFilter(input){
      const key=input.dataset.analysisFilterSearch;
      if(state?.openFilter!==key)return;
      if(closeTimer)this.scheduleClose();
      state.filterSearch[key]=input.value;
      const picker=input.closest('[data-analysis-group]');
      let found=false;
      for(const option of picker.querySelectorAll('[data-analysis-option]')){
        option.hidden=!searchMatch(option.dataset.analysisOption,input.value);
        if(!option.hidden)found=true;
      }
      picker.querySelector('[data-analysis-no-options]').hidden=found;
    },
    view(companyId){
      const s=state;if(!s||s.companyId!==companyId)return null;
      const catalog=catalogOptions(s), f=s.fields;
      const projects=projectOptions(s,catalog);
      const select=(key,label,entries)=>`<label>${label} <select class="in" data-analysis-field="${key}">${options(entries,[f[key]??(key==='basis'?'pre':'')])}</select></label>`;
      const date=(key,label)=>`<label>${label} <input class="in" type="date" value="${esc(f[key]??'')}" data-analysis-field="${key}"></label>`;
      const periods=f.trendPeriods??[], error=periodError(f);
      const advancedOpen=s.advanced;
      const groupOn=s.groupOn||!!f.comparisonAxis, periodOn=s.periodOn||periods.length>0;
      const count=key=>f[key]?.length?`${f[key].length}개`:'';
      const active=[f.projectTypes?.length&&`프로젝트 유형 ${count('projectTypes')}`,f.industries?.length&&`업종 ${count('industries')}`,s.onlySelected&&(s.periodHeld?`이전 선택 ${s.selected.size}명 · 재확인 필요`:`내담자 직접 선택 ${s.selected.size}명`),f.comparisonAxis&&`그룹별 비교: ${comparisonAxes.find(([code])=>code===f.comparisonAxis)?.[1]}`,
        periods.length&&`비교 기간 ${periods.length}개`].filter(Boolean).join(' · ');
      const canOutput=!!s.data&&!s.busy;
      const resultBody=s.busy&&!s.data?`<p class="hintline" data-analysis-loading aria-busy="true">${s.looking?'후보를 조회하고 있습니다.':'통합 분석을 집계하고 있습니다.'}</p>`
        :s.data?resultView(s)
        :s.failed?'<p class="hintline" data-analysis-failed>분석 결과를 불러오지 못했습니다. 안내를 확인한 뒤 다시 조회해 주세요.</p><div class="acts"><button type="button" class="btn" data-analysis-action="run">다시 조회</button></div>'
        :'<p class="hintline" data-analysis-pending>조건이 바뀌어 이전 결과를 숨겼습니다. 분석 결과 조회를 누르면 새 조건으로 분석합니다.</p>';
      return `<div data-analysis-workspace>
        <div class="admin-section-head"><h2>통합 분석보고서</h2></div>
        <section class="admin-settings-group admin-analysis-section" aria-labelledby="analysis-criteria">
          <h3 id="analysis-criteria">분석 조건</h3>
          <div class="admin-analysis-filters">${companyId?'':filterDropdown(s,'companyIds',catalog.companyIds)}${filterDropdown(s,'projectIds',projects.entries,projects.conflicts)}</div>
          <p class="hintline admin-analysis-rule">같은 분류에서 여러 개를 고르면 하나라도 일치하는 내담자를, 다른 분류의 조건은 모두 만족하는 내담자를 분석합니다. 고르지 않은 분류는 전체입니다.</p>
          ${projects.conflicts.length?`<p class="notice-s" data-analysis-project-conflict>선택한 프로젝트 ${projects.conflicts.length}개가 현재 고객사 범위 밖에 있습니다. 선택은 유지되며 조회 시 고객사와 프로젝트 조건이 함께 적용됩니다. 필요한 경우 프로젝트 조건을 해제하거나 고객사를 다시 선택하세요.</p>`:''}
          <div class="admin-form-toolbar admin-analysis-period">${select('basis','기간 기준',bases)}${periods.length?'':date('startDate','시작일 (한국시간)')+date('endDate','종료일 (한국시간)')}
            <div class="acts"><button type="button" class="btn" data-analysis-action="run" ${s.busy||!!error?'disabled':''}>분석 결과 조회</button><button type="button" class="btn ghost" data-analysis-action="reset">조건 초기화</button></div></div>
          <p class="hintline" data-analysis-basis-hint>기간 기준: ${esc(basisHints[f.basis||'pre'])}. 시작일·종료일은 한국시간이며 비워 두면 전체 기간입니다.</p>
          ${periods.length?'<p class="hintline" data-analysis-period-note>기간별 통계 비교를 사용 중입니다. 시작일·종료일 대신 상세 통계 분석의 비교 기간이 적용되며, 기간 기준은 공통으로 적용됩니다.</p>':''}
          <p role="status">${esc(s.busy?'조회 중입니다.':error||s.message||'')}</p>
          ${keepPrompt(s)}
          <div class="admin-analysis-advanced">
            <button type="button" class="btn ghost sm" data-analysis-action="advanced" aria-expanded="${advancedOpen}" aria-controls="analysis-advanced">상세 통계 분석${active?` · ${esc(active)}`:''}</button>
            ${advancedOpen?'':'<p class="hintline" data-analysis-advanced-hint>펼치면 프로젝트 유형·업종 조건, 특정 내담자만 분석, 그룹별 통계 비교, 기간별 통계 비교를 사용할 수 있습니다.</p>'}
            <div id="analysis-advanced" ${advancedOpen?'':'hidden'}>
              <h4>조건 추가</h4>
              <div class="admin-analysis-filters">${filterDropdown(s,'projectTypes',catalog.projectTypes)}${filterDropdown(s,'industries',catalog.industries)}</div>
              <h4>분석 기능</h4>
              <label class="admin-analysis-feature"><input type="checkbox" data-analysis-toggle="selected" ${s.onlySelected?'checked':''}> 특정 내담자만 분석하기</label>
              ${s.onlySelected||(s.needsCandidates&&s.targetsChanged)?targetView(s):''}
              <label class="admin-analysis-feature"><input type="checkbox" data-analysis-toggle="group" ${groupOn?'checked':''}> 그룹별 통계 비교하기</label>
              ${groupOn?`<div class="admin-form-toolbar">${select('comparisonAxis','비교 기준',[['','비교 안 함'],...comparisonAxes])}</div>`:''}
              <label class="admin-analysis-feature"><input type="checkbox" data-analysis-toggle="period" ${periodOn?'checked':''}> 기간별 통계 비교하기</label>
              ${periodOn?`<p class="hintline">위의 기간 기준으로 한국시간 시작일과 종료일을 포함해 비교합니다. 비교 기간을 쓰면 기본 조회의 시작일·종료일은 적용되지 않습니다. 최대 ${MAX_PERIODS}개까지 추가할 수 있습니다.</p>
              ${customPeriodFields(periods)}
              <button type="button" class="btn ghost sm" data-analysis-action="add-period" ${periods.length>=MAX_PERIODS?'disabled':''}>비교 기간 추가</button>`:''}
            </div>
          </div>
        </section>
        <section class="admin-settings-group admin-analysis-section" aria-labelledby="analysis-result" ${s.busy?'aria-busy="true"':''}>
          <div class="admin-section-head admin-analysis-head"><h3 id="analysis-result" tabindex="-1">분석 결과</h3>
            <div class="acts"><button type="button" class="btn ghost sm" data-analysis-action="ppt" aria-label="통합보고서 PPT 다운로드" ${canOutput?'':'disabled'}>PPT 다운로드</button><button type="button" class="btn sm" data-analysis-action="print" aria-label="통합보고서 9종 인쇄 (PDF 저장)" ${canOutput?'':'disabled'}>인쇄·PDF 저장</button></div>
          </div>
          <p class="hintline admin-analysis-scope">PPT 다운로드와 인쇄·PDF 저장은 통합보고서 9종 전체를 출력합니다.</p>
          <p aria-live="polite" data-analysis-output-status></p>
          ${resultBody}
        </section>
      </div>`;
    },
    click(button){
      const s=state;if(!s||button.disabled)return;
      const {analysisAction:action,analysisDetail:detail,analysisTab:tab,analysisKey:key}=button.dataset;
      if(action==='candidates')void(s.periodHeld?run(s):candidates(s));
      else if(action==='catalog')void loadCatalog(s);
      else if(action==='run')void run(s);
      else if(action==='advanced'){s.advanced=!s.advanced;repaint()}
      else if(action==='add-period'||action==='remove-period'){
        const periods=s.fields.trendPeriods??[];
        if(action==='add-period'&&periods.length<MAX_PERIODS){
          s.fields.trendPeriods=[...periods,{label:'',startDate:periods.length?'':s.fields.startDate??'',endDate:periods.length?'':s.fields.endDate??''}];
        }else if(action==='remove-period')s.fields.trendPeriods=periods.filter((_,i)=>i!==Number(button.dataset.analysisIndex));
        invalidate(s);invalidateCandidates(s,false,true);repaint();
        const next=action==='add-period'?workspace()?.querySelector(`[data-analysis-field="startDate"][data-analysis-period="${periods.length}"]`)
          :workspace()?.querySelector('[data-analysis-action="add-period"]');
        next?.focus({preventScroll:true});
      }
      else if(action==='keep-selection'&&s.keepPrompt){
        const {kept}=s.keepPrompt;s.selected=new Set(kept);s.periodHeld=false;s.keepPrompt=null;s.page=0;
        if(kept.length){void analyze(s);afterAnswer(true)}
        else{s.message='새 조건에 해당하는 선택 내담자가 없습니다. 직접 선택할 내담자를 고른 뒤 분석 결과 조회를 눌러 주세요.';repaint();afterAnswer()}
      }
      else if(action==='clear-selection'&&s.keepPrompt){
        s.selected.clear();s.periodHeld=false;s.keepPrompt=null;s.page=0;
        s.message='선택을 초기화했습니다. 직접 선택할 내담자를 고른 뒤 분석 결과 조회를 눌러 주세요.';repaint();afterAnswer();
      }
      else if(action==='cancel-selection'&&s.keepPrompt){
        // The earlier selection stays; the candidates belong to the new period, so they are dropped and looked up again next time.
        const n=s.selected.size;s.keepPrompt=null;s.candidates=null;s.needsCandidates=true;s.targetsChanged=false;
        s.message=`분석을 취소했습니다. 기존 선택 ${n}명은 그대로 유지됩니다.`;repaint();afterAnswer();
      }
      else if(action==='reset'){
        // Back to the whole scope: drop every condition and selection, cancel any request in flight, and analyse again.
        stopClose();invalidate(s);s.fields={};s.onlySelected=false;s.groupOn=false;s.periodOn=false;s.search='';s.openFilter=null;s.filterSearch={};s.advanced=false;
        s.candidates=null;s.selected.clear();s.periodHeld=false;s.page=0;s.needsCandidates=false;s.targetsChanged=false;void run(s);
      }
      else if(action==='filter'&&filterKeys.includes(key)){stopClose();s.openFilter=s.openFilter===key?null:key;repaint();if(s.openFilter)void loadCatalog(s)}
      else if(action==='remove-filter'&&filterKeys.includes(key)){
        s.fields[key]=(s.fields[key]??[]).filter(value=>value!==button.dataset.analysisValue);
        invalidate(s);invalidateCandidates(s);repaint();
      }
      else if(action==='page-select'||action==='page-clear'){
        if(!s.candidates||s.busy)return;
        for(const p of listing(s).rows)action==='page-select'?s.selected.add(p.id):s.selected.delete(p.id);
        if(action==='page-select')s.onlySelected=true;
        invalidate(s);repaint();
      }
      else if(action==='all-select'||action==='all-clear'){
        if(!s.candidates||s.busy)return;
        if(action==='all-select'){for(const p of s.candidates)s.selected.add(p.id);s.onlySelected=true}
        else s.selected.clear();
        invalidate(s);repaint();
      }
      else if(action==='print'&&s.data&&!s.busy)print(outputData(s));
      else if(action==='ppt'&&s.data&&!s.busy){const shown=s.data;download(outputData(s),()=>s.data===shown&&!s.busy)}
      else if(action==='prev'||action==='next'){s.page+=action==='prev'?-1:1;repaint()}
      else if(detail||tab){if(detail)s.detail=detail;if(tab)s.tab=tab;repaint()}
    },
    change(input){
      const s=state;if(!s)return;
      const {analysisField:key,analysisPerson:id}=input.dataset;
      if('analysisSearch' in input.dataset){s.search=input.value;s.page=0;repaint();return}
      invalidate(s);
      const feature=input.dataset.analysisToggle;
      if(feature){
        const on=input.checked;
        if(feature==='selected'){
          s.onlySelected=on;
          // Unchecking removes the selection (the looked-up candidates stay); checking looks the candidates up if there are none.
          if(!on){s.selected.clear();s.periodHeld=false}
          else if(!s.candidates&&!s.busy&&!(s.periodHeld&&s.selected.size)){void candidates(s);return}
        }else if(feature==='group'){s.groupOn=on;if(!on)s.fields.comparisonAxis=''}
        else if(feature==='period'){
          s.periodOn=on;
          // Unchecking drops every comparison period; that is a period change, so a direct selection is kept aside for the question.
          if(!on&&s.fields.trendPeriods?.length){s.fields.trendPeriods=[];invalidateCandidates(s,false,true)}
        }
      }
      else if(key){
        if(input.dataset.analysisPeriod!==undefined)s.fields.trendPeriods[Number(input.dataset.analysisPeriod)][key]=input.value;
        else if(input.type==='checkbox'){const list=new Set(s.fields[key]??[]);if(input.checked)list.add(input.value);else list.delete(input.value);s.fields[key]=[...list]}
        else s.fields[key]=input.value;
        // The period inputs keep a direct selection aside; a period name or the comparison axis does not change who is analysed.
        const isLabel=key==='label';
        if(key==='basis'||key==='startDate'||key==='endDate')invalidateCandidates(s,false,true);
        else if(key!=='comparisonAxis'&&!isLabel)invalidateCandidates(s)}
      else if(id){if(input.checked)s.selected.add(id);else s.selected.delete(id);s.onlySelected=true}
      repaint();
      if(key&&filterKeys.includes(key)&&input.type==='checkbox')this.scheduleClose();
    },
  };
}
