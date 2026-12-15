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
const modeText=s=>s.onlySelected?`선택 내담자 ${s.selected.size}명`:'필터에 해당하는 전체 내담자';
function conditionText(s){return `${filterText(s)} · ${modeText(s)}`}
function listing(s){
  const query=(s.search||'').trim().toLowerCase(), matches=query?s.candidates.filter(p=>p.name.toLowerCase().includes(query)):s.candidates, pageSize=25;
  const last=Math.max(0,Math.ceil(matches.length/pageSize)-1);s.page=Math.min(s.page,last);
  return {matches,rows:matches.slice(s.page*pageSize,(s.page+1)*pageSize),hasNext:s.page<last};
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
  async function candidates(s){
    invalidate(s);s.candidates=null;s.selected.clear();s.page=0;s.busy=true;const run=s.run;repaint();
    try{
      const filters=criteria(s), d=await api.adminAnalysis(filters,s.companyId,true);
      if(state!==s||s.run!==run)return;
      const namedRows=rows=>Array.isArray(rows)&&rows.every(row=>row&&typeof row.id==='string'&&typeof row.name==='string');
      if(d.companyId!==s.companyId||!matchesFilters(d.filters,filters)||![d.candidates,d.companies,d.projects].every(namedRows))throw Error('분석 후보 응답을 확인하지 못했습니다.');
      s.companies=d.companies;s.projects=d.projects;s.candidates=latestSubmissions(d.candidates);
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
    open(companyId){state={companyId,fields:{},companies:[],projects:[],candidates:null,page:0,selected:new Set(),onlySelected:false,search:'',run:0,detail:'all',tab:'r1'};void candidates(state)},
    reset(){state=null;clearPrint()},
    view(companyId){
      const s=state;if(!s||s.companyId!==companyId)return null;
      const catalog=catalogOptions(s), f=s.fields;
      const multiple=(key,label)=>`<fieldset class="in" data-analysis-group="${key}"><legend>${label}${f[key]?.length?` (${f[key].length}개 선택)`:' (전체)'}</legend><div style="max-height:9em;overflow:auto">${catalog[key].map(([value,text])=>`<label style="display:block"><input type="checkbox" data-analysis-field="${key}" value="${esc(value)}" ${(f[key]??[]).includes(value)?'checked':''}> ${esc(text)}</label>`).join('')}</div></fieldset>`;
      const select=(key,label,entries)=>`<label>${label} <select class="in" data-analysis-field="${key}">${options(entries,[f[key]??''])}</select></label>`;
      const date=(key,label)=>`<label>${label} <input class="in" type="date" value="${esc(f[key]??'')}" data-analysis-field="${key}"></label>`;
      const list=s.candidates?listing(s):null, rows=list?.rows??[];
      let summary;try{summary=filterText(s)}catch{summary='조건 확인 중'}
      return `<div data-analysis-workspace><h2>조건별 통합 분석</h2><button type="button" class="btn ghost" data-analysis-action="close">기존 통계로 돌아가기</button>
        <p>각 분류에서 해당 항목을 체크하세요. 체크하지 않은 분류는 전체입니다.</p>
        <div class="filters">${companyId?'':multiple('companyIds','공식 고객사')}${multiple('projectIds','프로젝트')}${multiple('projectTypes','프로젝트 유형')}${multiple('industries','A9 업종')}</div>
        <div class="filters">${select('basis','기간 기준',bases)}${date('startDate','시작일')}${date('endDate','종료일')}${select('comparisonAxis','비교 축',[['','비교 안 함'],...axes])}${select('trendGranularity','성과 추이',[['','추이 안 함'],...units])}</div>
        <p data-analysis-summary>현재 조건: ${esc(summary)}</p>
        <div class="acts"><button type="button" class="btn ghost" data-analysis-action="candidates">분석 후보 조회</button><button type="button" class="btn ghost" data-analysis-action="reset">조건 초기화</button></div>
        ${s.candidates?`<p>후보 ${s.candidates.length}명 · 선택 ${s.selected.size}명</p>
        <fieldset data-analysis-mode><legend>분석 방식</legend>
          <label><input type="radio" name="analysis-mode" data-analysis-selection="all" ${s.onlySelected?'':'checked'}> 필터 결과 전체 분석 (후보 ${s.candidates.length}명)</label>
          <label><input type="radio" name="analysis-mode" data-analysis-selection="selected" ${s.onlySelected?'checked':''}> 직접 선택한 내담자만 분석 (선택 ${s.selected.size}명)</label></fieldset>
        <p class="hintline" data-analysis-target-count>이번 분석 대상: ${s.onlySelected?s.selected.size:s.candidates.length}명${s.onlySelected&&!s.selected.size?' — 선택한 내담자가 없어 결과가 비어 있습니다.':''}</p>
        <div class="filters"><label>이름 검색 <input class="in" type="search" value="${esc(s.search||'')}" data-analysis-search placeholder="이름 입력 후 Enter"></label>
          <button type="button" class="btn ghost sm" data-analysis-action="page-select" ${rows.length?'':'disabled'}>현재 페이지 전체 선택</button>
          <button type="button" class="btn ghost sm" data-analysis-action="page-clear" ${rows.length?'':'disabled'}>현재 페이지 선택 해제</button></div>
        ${s.search?.trim()?`<p class="hintline" data-analysis-search-count>검색 결과 ${list.matches.length}명 (선택은 검색과 관계없이 유지됩니다)</p>`:''}
        <div class="scroll"><table class="t"><thead><tr><th>선택</th><th>내담자</th><th>사전 제출일 (한국시간)</th></tr></thead><tbody>${rows.map(p=>`<tr><td><input type="checkbox" data-analysis-person="${esc(p.id)}" aria-label="${esc(p.name)} 선택" ${s.selected.has(p.id)?'checked':''}></td><td>${esc(p.name)}</td><td>${submittedDate(p.submittedAt)}</td></tr>`).join('')}</tbody></table></div>
        ${!rows.length?'<p>해당 조건의 후보가 없습니다.</p>':''}<div class="acts"><button type="button" class="btn ghost" data-analysis-action="prev" ${s.page?'':'disabled'}>이전 후보</button><button type="button" class="btn ghost" data-analysis-action="next" ${list.hasNext?'':'disabled'}>다음 후보</button></div>`:''}
        <div class="acts"><button type="button" class="btn" data-analysis-action="analyze" ${s.candidates&&!s.busy?'':'disabled'}>조건으로 분석</button><button type="button" class="btn ghost" data-analysis-action="print" ${s.data&&!s.busy?'':'disabled'}>통합보고서 9종 인쇄</button><button type="button" class="btn ghost" data-analysis-action="ppt" ${s.data&&!s.busy?'':'disabled'}>통합보고서 PPT 다운로드</button></div>
        <p role="status">${esc(s.busy?'조회 중입니다.':s.message??'')}</p>${resultView(s)}</div>`;
    },
    click(button){
      const s=state;if(!s||button.disabled)return;
      const {analysisAction:action,analysisDetail:detail,analysisTab:tab}=button.dataset;
      if(action==='close'){this.reset();repaint()}
      else if(action==='candidates')void candidates(s);
      else if(action==='reset'){invalidate(s);Object.keys(s.fields).forEach(k=>delete s.fields[k]);s.onlySelected=false;s.search='';void candidates(s)}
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
        if(key!=='comparisonAxis'&&key!=='trendGranularity'){s.candidates=null;s.selected.clear();s.page=0}}
      else if(id){if(input.checked)s.selected.add(id);else s.selected.delete(id);s.onlySelected=true}
      else s.onlySelected=input.dataset.analysisSelection==='selected';
      repaint();
    },
  };
}
