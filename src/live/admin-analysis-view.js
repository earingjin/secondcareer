import {OPT} from '../js/03-options.js';
import {esc} from './fields.js';
import {latestSubmissions,submittedDate} from './admin-directory-view.js';
import {AGGREGATE_TABS,tabParts,validAggregate,validCompanyAggregate} from './admin-aggregate-view.js';

const types=[['reemployment','재취업지원서비스'],['outplacement','전직지원서비스'],['corporate_consulting','기업컨설팅']];
const axes=[['company','고객사'],['project','프로젝트'],['projectType','프로젝트 유형'],['industry','업종']];
const bases=[['pre','사전 제출일'],['post','사후 제출일'],['project','사업기간']];
const units=[['month','월별'],['quarter','분기별'],['year','연도별']];
const industries=[...OPT['reg.industry'].map(x=>[x,x]),['__unclassified','미분류']];
const options=(entries,values)=>entries.map(([key,label])=>`<option value="${esc(key)}" ${values.includes(key)?'selected':''}>${esc(label)}</option>`).join('');
const groupLabel=x=>x.label ?? `${x.key} (${x.startDate}~${x.endDate})`;
const filterKeys=['companyIds','projectIds','projectTypes','industries'];
const filterLabels={companyIds:'공식 고객사',projectIds:'프로젝트',projectTypes:'프로젝트 유형',industries:'A9 업종'};
const summaryKeys=[...filterKeys,'period','participantSelectionCount'];
const ordered=x=>Array.isArray(x)?[...x].sort():x;

function matchesFilters(actual,requested){
  if(!actual)return false;
  return summaryKeys.every(key=>{
    const expected=key==='participantSelectionCount'?requested.participantIds?.length:requested[key];
    if(key==='period')return expected?actual.period?.startDate===expected.startDate&&actual.period?.endDate===expected.endDate&&actual.period?.basis===expected.basis:actual.period===undefined;
    return JSON.stringify(ordered(actual[key]))===JSON.stringify(ordered(expected));
  });
}

function criteria(s){
  const {fields:f}=s, filters={};
  for(const key of filterKeys)if(f[key]?.length)filters[key]=f[key].map(x=>key==='industries'&&x==='__unclassified'?null:x);
  if(f.startDate||f.endDate){
    if(!f.startDate||!f.endDate||f.startDate>f.endDate)throw Error('시작일과 종료일을 확인해 주세요.');
    filters.period={startDate:f.startDate,endDate:f.endDate,basis:f.basis||'pre'};
  }
  return filters;
}

function catalogOptions(s){
  const entry=x=>[x.id,`${x.name}${x.status==='inactive'?' (비활성)':''}`];
  const companyNames=new Map(s.companies.map(x=>[x.id,x.name]));
  return {
    companyIds:s.companies.map(entry),projectTypes:types,industries,
    projectIds:s.projects.map(x=>[x.id,`${entry(x)[1]} · ${companyNames.get(x.company_id)??'고객사 미분류'}`]),
  };
}

function filterText(s){
  const catalog=catalogOptions(s), labels=['고객사','프로젝트','유형','업종'];
  const parts=filterKeys.flatMap((key,i)=>s.fields[key]?.length?[`${labels[i]} ${s.fields[key].map(id=>catalog[key].find(([value])=>value===id)?.[1]??id).join(', ')}`]:[]);
  const {startDate,endDate,basis}=s.fields;
  if(startDate||endDate)parts.push(`${bases.find(([code])=>code===(basis||'pre'))[1]} ${startDate||'?'}~${endDate||'?'} (한국시간)`);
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
function filterDropdown(s,key,entries,conflicts=[]){
  const label=filterLabels[key], values=s.fields[key]??[], open=s.openFilter===key, query=s.filterSearch[key]??'';
  return `<div class="admin-analysis-picker" data-analysis-group="${key}">
    <button type="button" class="btn ghost admin-analysis-picker-button" data-analysis-action="filter" data-analysis-key="${key}" aria-expanded="${open}" aria-controls="analysis-options-${key}">${label} · ${values.length?`${values.length}개 선택`:'전체'}</button>
    <div id="analysis-options-${key}" class="admin-analysis-picker-panel" ${open?'':'hidden'}>
      ${open?`<label>${label} 검색 <input class="in" type="search" data-analysis-filter-search="${key}" value="${esc(query)}"></label>
      <div class="admin-analysis-picker-list">
        ${entries.map(([value,text])=>`<label data-analysis-option="${esc(text)}" ${searchMatch(text,query)?'':'hidden'}><input type="checkbox" data-analysis-field="${key}" value="${esc(value)}" ${values.includes(value)?'checked':''}> <span>${esc(text)}${conflicts.includes(value)?' (선택한 고객사 범위 밖)':''}</span></label>`).join('')}
      </div>
      <p class="hintline" data-analysis-no-options ${entries.some(([,text])=>searchMatch(text,query))?'hidden':''}>${entries.length?'검색 결과가 없습니다.':'선택할 항목이 없습니다.'}</p>`:''}
    </div>
  </div>`;
}

function selectedFilters(s,catalog){
  const {startDate,endDate,basis}=s.fields;
  const groups=filterKeys.flatMap(key=>{
    const ids=s.fields[key]??[];
    if(!ids.length)return [];
    const labels=new Map(catalog[key]);
    return [`<div class="admin-analysis-selected-group"><strong>${filterLabels[key]}</strong> ${ids.map(id=>{
      const label=labels.get(id)??id;
      return `<button type="button" class="btn ghost sm" data-analysis-action="remove-filter" data-analysis-key="${key}" data-analysis-value="${esc(id)}" aria-label="${esc(label)} 조건 해제">${esc(label)} <span aria-hidden="true">×</span></button>`;
    }).join(' ')}</div>`];
  });
  const period=startDate||endDate?`<p>${bases.find(([code])=>code===(basis||'pre'))[1]} ${esc(startDate||'?')}~${esc(endDate||'?')} (한국시간)</p>`:'';
  return `<div class="admin-analysis-summary" data-analysis-summary>현재 조건: ${groups.length||period?groups.join('')+period:'조건 없음 (조직 전체)'}</div>`;
}
const modeText=s=>s.onlySelected?`선택 내담자 ${s.selected.size}명`:'필터에 해당하는 전체 내담자';
function conditionText(s){return `${filterText(s)} · ${modeText(s)}`}
function listing(s){
  const query=(s.search||'').trim().toLowerCase(), matches=query?s.candidates.filter(p=>p.name.toLowerCase().includes(query)):s.candidates, pageSize=25;
  const last=Math.max(0,Math.ceil(matches.length/pageSize)-1);s.page=Math.min(s.page,last);
  return {matches,rows:matches.slice(s.page*pageSize,(s.page+1)*pageSize),hasNext:s.page<last};
}

function targetView(s){
  if(!s.candidates)return '<p class="hintline">후보를 조회하면 인원을 확인할 수 있습니다.</p>';
  const count=s.candidates.length, target=s.onlySelected?s.selected.size:count;
  const heading=`<fieldset data-analysis-mode><legend>대상 선택 방식</legend>
    <label><input type="radio" name="analysis-mode" data-analysis-selection="all" ${s.onlySelected?'':'checked'}> 필터 결과 전체 분석</label>
    <label><input type="radio" name="analysis-mode" data-analysis-selection="selected" ${s.onlySelected?'checked':''}> 직접 선택한 내담자만 분석</label></fieldset>
    <p>후보 ${count}명${s.onlySelected?` · 선택 ${s.selected.size}명`:''}</p>
    <p data-analysis-target-count><strong>이번 분석 대상: ${target}명</strong></p>
    ${count===0?'<p class="hintline">해당 조건의 후보가 없습니다.</p>':s.onlySelected&&target===0?'<p class="hintline">내담자를 선택하지 않으면 분석 대상은 0명입니다.</p>':''}`;
  if(!s.onlySelected||!count)return heading;
  const {matches,rows,hasNext}=listing(s);
  return `${heading}
    <div class="admin-form-toolbar"><label>이름 검색 <input class="in" type="search" value="${esc(s.search)}" data-analysis-search placeholder="이름 입력 후 Enter"></label>
      <div class="acts"><button type="button" class="btn ghost sm" data-analysis-action="page-select" ${rows.length?'':'disabled'}>현재 페이지 전체 선택</button>
      <button type="button" class="btn ghost sm" data-analysis-action="page-clear" ${rows.length?'':'disabled'}>현재 페이지 선택 해제</button></div></div>
    ${s.search.trim()?`<p class="hintline" data-analysis-search-count>검색 결과 ${matches.length}명 (선택은 검색과 관계없이 유지됩니다)</p>`:''}
    ${rows.length?`<div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="분석 후보 목록"><table class="t"><thead><tr><th>선택</th><th>내담자</th><th>사전 제출일 (한국시간)</th></tr></thead><tbody>${rows.map(p=>`<tr><td><input type="checkbox" data-analysis-person="${esc(p.id)}" aria-label="${esc(p.name)} 선택" ${s.selected.has(p.id)?'checked':''}></td><td>${esc(p.name)}</td><td>${submittedDate(p.submittedAt)}</td></tr>`).join('')}</tbody></table></div>`:'<p>이름 검색과 일치하는 후보가 없습니다.</p>'}
    <div class="acts"><button type="button" class="btn ghost" data-analysis-action="prev" ${s.page?'':'disabled'}>이전 후보</button><button type="button" class="btn ghost" data-analysis-action="next" ${hasNext?'':'disabled'}>다음 후보</button></div>`;
}

function breakdownView(title,rows,kind,index){
  if(!rows)return '';
  return `<h3>${title}</h3>${rows.length?`<div class="scroll"><table class="t"><thead><tr><th>대상</th><th>기준 인원 (8번 유효 사전진단 / 사전·사후 대응 / 만족도)</th><th>사전 합계</th><th>사후 합계</th><th>변화율</th></tr></thead><tbody>${rows.map((row,i)=>{
    const total=row.analyses.r1?.total;
    return `<tr><td><button type="button" class="btn ghost sm" data-analysis-detail="${kind}:${i}" aria-pressed="${index===`${kind}:${i}`}">${esc(groupLabel(row))}</button></td><td>${row.prePopulation.n} / ${row.population.n} / ${row.population.satN}명</td>${total?`<td>${total.pre}</td><td>${total.post}</td><td>${total.rate}%</td>`:`<td colspan="3">${row.status==='no_data'?'자료 없음':'대응 자료 없음'}</td>`}</tr>`;
  }).join('')}</tbody></table></div>`:'<p>자료 없음</p>'}`;
}

function resultView(s){
  if(!s.data)return '';
  const d=s.data, [kind,i]=s.detail.split(':'), row=kind==='comparison'?d.comparison?.groups[i]:kind==='trend'?d.trend?.buckets[i]:null;
  const detail=row?{...d,...row,analysisLabel:groupLabel(row)}:{...d,analysisLabel:'조건 적용 통합 결과'};
  return `<p data-analysis-count>분석 대상 ${d.targetCount}명 · 사전·사후 대응 ${d.population.n}명 · 만족도 ${d.population.satN}명 · 8번 유효 사전진단 ${d.prePopulation.n}명 (사전 제출 ${d.prePopulation.n+(d.prePopulation.excludedInvalid||0)}명 중)</p>
  <p class="hintline">분석 대상은 조건에 해당하는 내담자 수이고, 8번 유효 사전진단은 사전진단 최종 제출자 중 유효한 15문항과 첫 회기 기대 보기 1~2개 응답을 가진 인원이라 분석 대상 수와 다를 수 있습니다.</p>
  <p>${esc(conditionText(s))}</p>
  ${breakdownView('집단 비교',d.comparison?.groups,'comparison',s.detail)}
  ${d.trend?.membership==='project_overlap'?`<p>사업기간이 여러 구간에 걸친 내담자 ${d.trend.overlapTargetCount}명은 해당 구간마다 포함됩니다.</p>`:''}
  ${breakdownView('기간별 성과 추이',d.trend?.buckets,'trend',s.detail)}
  <h3>${esc(detail.analysisLabel)}</h3>${row?'<button type="button" class="btn ghost" data-analysis-detail="all">통합 결과 보기</button>':''}
  <div class="filters" role="tablist" aria-label="분석 항목">${AGGREGATE_TABS.map(([key,label])=>`<button type="button" class="btn ${s.tab===key?'':'ghost'} sm" role="tab" aria-selected="${s.tab===key}" data-analysis-tab="${key}">${esc(label)}</button>`).join('')}</div>
  ${tabParts(detail,s.tab)}`;
}

export function createAdminAnalysis({api,repaint,clearPrint,print,download}){
  let state=null;
  function invalidate(s){s.run++;s.data=null;s.busy=false;s.message='';clearPrint()}
  function invalidateCandidates(s){s.needsCandidates=true;s.candidates=null;s.selected.clear();s.page=0}
  async function candidates(s){
    invalidate(s);s.candidates=null;s.selected.clear();s.page=0;s.busy=true;const run=s.run;repaint();
    try{
      const filters=criteria(s), d=await api.adminAnalysis(filters,s.companyId,true);
      if(state!==s||s.run!==run)return;
      const namedRows=rows=>Array.isArray(rows)&&rows.every(row=>row&&typeof row.id==='string'&&typeof row.name==='string');
      if(d.companyId!==s.companyId||!matchesFilters(d.filters,filters)||![d.candidates,d.companies,d.projects].every(namedRows))throw Error('분석 후보 응답을 확인하지 못했습니다.');
      s.companies=d.companies;s.projects=d.projects;s.candidates=latestSubmissions(d.candidates);
      s.needsCandidates=false;
    }catch(error){if(state===s&&s.run===run)s.message=error.message}
    finally{if(state===s&&s.run===run){s.busy=false;repaint()}}
  }
  async function analyze(s){
    if(!s.candidates)return;
    invalidate(s);s.busy=true;const run=s.run;repaint();
    try{
      const body=criteria(s);
      if(s.onlySelected)body.participantIds=[...s.selected];
      if(s.fields.comparisonAxis)body.comparisonAxis=s.fields.comparisonAxis;
      if(s.fields.trendGranularity){if(!body.period)throw Error('성과 추이를 보려면 기간을 입력해 주세요.');body.trendGranularity=s.fields.trendGranularity}
      const d=await api.adminAnalysis(body,s.companyId);
      if(state!==s||s.run!==run)return;
      const valid=s.companyId?validCompanyAggregate(d,s.companyId):d?.scope==='organization'&&validAggregate(d);
      const groups=d?.comparison?.groups??[], buckets=d?.trend?.buckets??[];
      if(!valid||!matchesFilters(d.filters,body)||d.comparison?.axis!==body.comparisonAxis||d.trend?.granularity!==body.trendGranularity||
        (d.trend&&(!body.period||d.trend.basis!==body.period.basis||d.trend.startDate!==body.period.startDate||d.trend.endDate!==body.period.endDate))||
        !Number.isInteger(d.targetCount)||d.targetCount<0||!Array.isArray(groups)||!Array.isArray(buckets)||
        ![...groups,...buckets].every(row=>validAggregate({...d,...row,scope:'organization'})))throw Error('분석 조건과 일치하는 응답을 확인하지 못했습니다.');
      if(d.targetCount!==(s.onlySelected?s.selected.size:s.candidates.length))throw Error('분석 대상이 바뀌었습니다. 후보를 다시 조회해 주세요.');
      s.data=d;s.detail='all';s.tab='r1';
    }catch(error){if(state===s&&s.run===run)s.message=error.message}
    finally{if(state===s&&s.run===run){s.busy=false;repaint()}}
  }
  return {
    open(companyId){state={companyId,fields:{},companies:[],projects:[],candidates:null,needsCandidates:false,page:0,selected:new Set(),onlySelected:false,search:'',openFilter:null,filterSearch:{},run:0,detail:'all',tab:'r1'};void candidates(state)},
    reset(){state=null;clearPrint()},
    closeFilter(workspace,restoreFocus=false){
      if(!state?.openFilter||!workspace)return;
      const picker=workspace.querySelector('[data-analysis-group="'+state.openFilter+'"]');
      state.openFilter=null;
      if(!picker)return;
      const button=picker.querySelector('[data-analysis-action="filter"]');
      picker.querySelector('.admin-analysis-picker-panel').hidden=true;
      button.setAttribute('aria-expanded','false');
      if(restoreFocus)button.focus({preventScroll:true});
    },
    searchFilter(input){
      const key=input.dataset.analysisFilterSearch;
      if(state?.openFilter!==key)return;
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
      const select=(key,label,entries)=>`<label>${label} <select class="in" data-analysis-field="${key}" ${key==='trendGranularity'?'aria-describedby="analysis-trend-help"':''}>${options(entries,[f[key]??(key==='basis'?'pre':'')])}</select></label>`;
      const date=(key,label)=>`<label>${label} <input class="in" type="date" value="${esc(f[key]??'')}" data-analysis-field="${key}"></label>`;
      const needsPeriod=!!f.trendGranularity&&(!f.startDate||!f.endDate||f.startDate>f.endDate);
      return `<div data-analysis-workspace>
        <div class="admin-section-head"><h2>조건별 통합 분석</h2><button type="button" class="btn ghost" data-analysis-action="close">기존 통계로 돌아가기</button></div>
        <section class="admin-settings-group admin-analysis-section" aria-labelledby="analysis-criteria">
          <h3 id="analysis-criteria">분석 조건</h3>
          <p class="hintline">같은 분류의 선택 항목은 하나라도 일치하면 포함합니다. 다른 분류의 조건은 모두 적용합니다. 선택하지 않은 분류는 전체입니다.</p>
          <div class="admin-settings-fields admin-analysis-filters">${companyId?'':filterDropdown(s,'companyIds',catalog.companyIds)}${filterDropdown(s,'projectIds',projects.entries,projects.conflicts)}${filterDropdown(s,'projectTypes',catalog.projectTypes)}${filterDropdown(s,'industries',catalog.industries)}</div>
          <div class="admin-form-toolbar">${select('basis','기간 기준',bases)}${date('startDate','시작일 (한국시간)')}${date('endDate','종료일 (한국시간)')}</div>
          ${selectedFilters(s,catalog)}
          ${projects.conflicts.length?`<p class="notice-s" data-analysis-project-conflict>선택한 프로젝트 ${projects.conflicts.length}개가 현재 고객사 범위 밖에 있습니다. 선택은 유지되며 조회 시 고객사와 프로젝트 조건이 함께 적용됩니다. 필요한 경우 프로젝트 조건을 해제하거나 고객사를 다시 선택하세요.</p>`:''}
          <div class="acts"><button type="button" class="btn ghost" data-analysis-action="candidates">분석 후보 조회</button><button type="button" class="btn ghost" data-analysis-action="reset">조건 초기화</button></div>
          ${s.needsCandidates?`<p class="hintline" data-analysis-refresh-needed>조건이 변경되었습니다. 분석 후보를 다시 조회해 주세요.</p>`:''}
        </section>
        <section class="admin-settings-group admin-analysis-section" aria-labelledby="analysis-targets">
          <h3 id="analysis-targets">분석 대상</h3>${targetView(s)}
        </section>
        <section class="admin-settings-group admin-analysis-section" aria-labelledby="analysis-method">
          <h3 id="analysis-method">분석 방법</h3>
          <div class="admin-form-toolbar">${select('comparisonAxis','비교 축',[['','비교 안 함'],...axes])}${select('trendGranularity','성과 추이',[['','추이 안 함'],...units])}</div>
          <p id="analysis-trend-help" class="${needsPeriod?'notice-s':'hintline'}">${needsPeriod?'성과 추이를 보려면 분석 조건에서 유효한 시작일과 종료일을 입력하고 분석 후보를 다시 조회해 주세요.':'성과 추이에는 시작일과 종료일이 필요합니다.'}</p>
          ${s.candidates&&!s.needsCandidates?`<p class="hintline">분석 방법이나 내담자 선택만 바꾸면 현재 후보로 다시 분석할 수 있습니다.</p>`:''}
          <button type="button" class="btn" data-analysis-action="analyze" ${s.candidates&&!s.busy&&!needsPeriod?'':'disabled'}>조건으로 분석</button>
          <p role="status">${esc(s.busy?'조회 중입니다.':s.message??'')}</p>
        </section>
        <section class="admin-settings-group admin-analysis-section" aria-labelledby="analysis-result">
          <div class="admin-section-head"><h3 id="analysis-result">분석 결과</h3>
            <div class="acts"><button type="button" class="btn ghost" data-analysis-action="print" ${s.data&&!s.busy?'':'disabled'}>통합보고서 9종 인쇄 (PDF 저장)</button><button type="button" class="btn ghost" data-analysis-action="ppt" ${s.data&&!s.busy?'':'disabled'}>통합보고서 PPT 다운로드</button></div>
          </div>
          <p aria-live="polite" data-analysis-output-status></p>
          ${s.data?resultView(s):'<p class="hintline">조건으로 분석을 실행하면 결과와 출력 기능을 이용할 수 있습니다.</p>'}
        </section>
      </div>`;
    },
    click(button){
      const s=state;if(!s||button.disabled)return;
      const {analysisAction:action,analysisDetail:detail,analysisTab:tab,analysisKey:key}=button.dataset;
      if(action==='close'){this.reset();repaint()}
      else if(action==='candidates')void candidates(s);
      else if(action==='reset'){s.fields={};s.onlySelected=false;s.search='';s.openFilter=null;s.filterSearch={};s.needsCandidates=false;void candidates(s)}
      else if(action==='filter'&&filterKeys.includes(key)){s.openFilter=s.openFilter===key?null:key;repaint()}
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
      else if(action==='analyze')void analyze(s);
      else if(action==='print'&&s.data&&!s.busy)print({...s.data,analysisLabel:'조건 적용 통합 결과',analysisConditions:conditionText(s)});
      else if(action==='ppt'&&s.data&&!s.busy){const shown=s.data;download({...shown,analysisLabel:'조건 적용 통합 결과',analysisConditions:conditionText(s)},()=>s.data===shown&&!s.busy)}
      else if(action==='prev'||action==='next'){s.page+=action==='prev'?-1:1;repaint()}
      else if(detail||tab){if(detail)s.detail=detail;if(tab)s.tab=tab;repaint()}
    },
    change(input){
      const s=state;if(!s)return;
      const {analysisField:key,analysisPerson:id}=input.dataset;
      if('analysisSearch' in input.dataset){s.search=input.value;s.page=0;repaint();return}
      invalidate(s);
      if(key){
        if(input.type==='checkbox'){const list=new Set(s.fields[key]??[]);if(input.checked)list.add(input.value);else list.delete(input.value);s.fields[key]=[...list]}
        else s.fields[key]=input.value;
        if(key!=='comparisonAxis'&&key!=='trendGranularity')invalidateCandidates(s)}
      else if(id){if(input.checked)s.selected.add(id);else s.selected.delete(id);s.onlySelected=true}
      else s.onlySelected=input.dataset.analysisSelection==='selected';
      repaint();
    },
  };
}
