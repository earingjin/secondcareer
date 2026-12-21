import {esc} from './fields.js';
import {publicIntakeStatus,publicIntakeUrl,statusLabels,validManagedLink} from './admin-public-intake-links.js';
import {confirmImpact} from './impact-confirm.js';
import {confirmModal} from './confirm-modal.js';

// Management UI for scoped assessment links (create, rename, expiry, enable/disable, copy/open).
// Screens: list (default, one tab per assessment type) -> create | detail; a created link lands on a confirmation screen.
// Form, editor, view and pending-request state live in this closure, so a timer tick or a repaint never discards input.
// The data itself is loaded by app.js and handed in by `ctx`.
const KST_OFFSET=9*3600e3;
const seoul=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'medium'});
const when=value=>esc(seoul.format(new Date(value)));
const control=/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Errors that prove the server did not store anything. Anything else may have been applied.
const DEFINITIVE=['INVALID_REQUEST','INVALID_TARGET','INVALID_EXPIRY','LINK_CONFLICT','POST_NOT_CONFIGURED','NOT_FOUND','FORBIDDEN','AUTH_UNCONFIRMED','METHOD_NOT_ALLOWED','IMPACT_CHANGED'];
const PAGE_SIZE=20;
// 6-C6 list filter. A link's own state, independent of the organization-wide intake switch and base URL.
export const LINK_FILTERS=[['inUse','사용 중'],['disabled','비활성'],['expired','만료'],['all','전체']];
export function linkCategory(link,now){
  if(!link.enabled)return 'disabled';
  if(link.expiresAt!==null&&Date.parse(link.expiresAt)<=now)return 'expired';
  if(link.companyActive===false||link.projectActive===false)return 'disabled';
  return 'inUse';
}
const kstYear=()=>new Date(Date.now()+KST_OFFSET).getUTCFullYear();
// Default name: year · company · project · assessment type (editable). The year is the project's start year.
export function defaultLinkName({phase,scope,company,project}){
  const year=project?.startDate?.slice(0,4)||String(kstYear());
  const parts=[year,scope==='public'?'공용':company?.name,scope==='project'?project?.name:'',phase==='post'?'사후진단':'사전진단'];
  return parts.filter(Boolean).join(' ').slice(0,200);
}
const todayKst=()=>new Date(Date.now()+KST_OFFSET).toISOString().slice(0,10);
// 6-C6 follow-up: an enabled pre link within its validity whose project end date (KST) passed. It accepts now, or will
// again as soon as its company/project is reactivated. Only shown for a check; nothing is changed automatically.
export function endedProjectLink(link,now,today=new Date(now+KST_OFFSET).toISOString().slice(0,10)){
  return link.phase==='pre'&&link.enabled&&(link.expiresAt===null||Date.parse(link.expiresAt)>now)&&
    typeof link.projectEndDate==='string'&&link.projectEndDate<today;
}

// A chosen end date means "through that day": expiry is the next day 00:00 KST (exclusive).
export function endDateToExpiry(value){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value||'');if(!m)return null;
  const y=+m[1],mo=+m[2],d=+m[3],probe=new Date(Date.UTC(y,mo-1,d));
  if(y<2000||probe.getUTCFullYear()!==y||probe.getUTCMonth()!==mo-1||probe.getUTCDate()!==d)return null;
  return new Date(Date.UTC(y,mo-1,d+1)-KST_OFFSET).toISOString();
}
export function expiryToEndDate(iso){
  const t=Date.parse(iso)+KST_OFFSET;
  return Number.isFinite(t)&&t%86400000===0?new Date(t-86400000).toISOString().slice(0,10):null;
}

// The assessment type comes from the selected tab. Pre links default to the project scope (public and company stay
// available); post links default to the organization-wide public link, and `restrict` narrows them to one project.
// nameTouched/endTouched keep a value the administrator typed from being replaced by a later default.
const blankForm=(phase='pre')=>({name:'',phase,scope:phase==='post'?'public':'project',restrict:false,extraOpen:false,companyId:'',projectId:'',endMode:'none',endDate:'',nameTouched:false,endTouched:false});
const blankFilter=()=>({status:'inUse',company:'all',search:'',page:1});
const option=(value,label,selected)=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`;
const targetLabel=link=>{
  if(!link.companyId)return '공용 (조직 전체)';
  const part=(name,active)=>esc(name||'이름 없음')+(active===false?' (비활성)':'');
  return part(link.companyName,link.companyActive)+(link.projectId?' / '+part(link.projectName,link.projectActive):'');
};
// Scope and target in one phrase: 공용 (조직 전체) | 고객사별 · A | 프로젝트별 · A / B
const scopeText=link=>!link.companyId?'공용 (조직 전체)':`${link.projectId?'프로젝트별':'고객사별'} · ${targetLabel(link)}`;
const expiryHtml=link=>link.expiresAt===null?'무기한':`<time datetime="${esc(link.expiresAt)}">${when(link.expiresAt)}</time> (한국시간)`;
const errorMessages={
  INVALID_REQUEST:'입력값을 확인해 주세요. 이름은 200자 이하이며 앞뒤 공백과 제어문자를 사용할 수 없습니다.',
  INVALID_TARGET:'연결된 고객사·프로젝트가 활성 상태가 아니거나 서로 맞지 않습니다.',
  INVALID_EXPIRY:'유효기간이 이미 지났습니다. 무기한이나 오늘 이후 종료일을 지정해 주세요.',
  LINK_CONFLICT:'다른 변경이 먼저 반영되었습니다. 최신 목록을 다시 불러왔으니 확인한 뒤 다시 시도해 주세요.',
  POST_NOT_CONFIGURED:'사후진단 접수 설정이 서버에서 확인되지 않아 활성화하지 않았습니다. 서버 설정을 확인한 뒤 다시 시도해 주세요.',
  NOT_FOUND:'링크를 찾을 수 없습니다. 목록을 다시 조회해 주세요.',
  FORBIDDEN:'링크를 관리할 권한이 없습니다.'
};
// Why a link is not accepting right now (shown next to the status; the status itself comes from publicIntakeStatus).
const statusHints={
  unverified:'링크 상태를 확인하지 못했습니다. 다시 조회하기 전까지 복사·열기를 사용할 수 없습니다.',
  disabled:'비활성 상태입니다. 활성화해야 접수를 받습니다.',
  expired:'유효기간이 지나 접수하지 않습니다.',
  invalid:'배포용 기준 주소를 확인해야 URL을 만들 수 있습니다.',
  targetInactive:'연결된 고객사 또는 프로젝트가 비활성이라 접수하지 않습니다.'
};
const stoppedHint=post=>post?'사후진단 접수 설정이 서버에서 확인되지 않아 접수하지 않습니다.':'사전진단 접수가 중지되어 있어 접수하지 않습니다.';

// Same request content (not the enabled flag, which may legitimately change). Times compare as instants.
// Same instant across time-zone notation; up to 6 fractional digits are compared exactly (no millisecond rounding).
export function instantKey(value){
  const m=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(typeof value==='string'?value:'');
  if(!m)return null;
  const seconds=Date.parse(m[1]+m[3]);
  return Number.isFinite(seconds)?BigInt(seconds)*1000n+BigInt((m[2]||'').padEnd(6,'0')||'0'):null;
}
const sameInstant=(a,b)=>{
  if(a===null||b===null)return a===b;
  const x=instantKey(a),y=instantKey(b);
  return x!==null&&y!==null&&x===y;
};
export const sameCreation=(link,body)=>link.name===body.name&&link.phase===body.phase&&link.companyId===body.companyId&&
  link.projectId===body.projectId&&sameInstant(link.expiresAt,body.expiresAt);

export function createIntakeLinkManager({api,canUse,ctx,reload,apply,markStale}){
  let host=null,generation=0,busy=false,note='',form=blankForm(),pending=null,editor=null,copyAttempt=null,timer=null,filter=blankFilter(),justCreated=null;
  // view: list | create | done (just created) | detail. tab: the assessment type the list and the create screen work on.
  let view='list',tab='pre',detailId=null,created=null;
  let seen={data:undefined,loading:undefined,error:undefined};
  const wired=new WeakSet();
  const state=()=>ctx();
  const links=()=>state().data?.links||[];
  const find=id=>links().find(link=>link.id===id);
  // A freshly created link is kept here until the list reread contains it, so its confirmation screen survives a failed reread.
  const lookup=id=>find(id)||(created?.id===id?created:null);
  const region=name=>host?.querySelector(`[data-manager-${name}]`);

  function statusText(){
    const {data,loading,error}=state();
    if(data?.stale&&!loading&&!note)return '링크 상태를 확인하지 못했습니다. 다시 조회하기 전까지 복사·열기를 사용할 수 없습니다.';
    return note||(loading?'링크를 조회하고 있습니다.':error&&!data?error:data&&error?error:'');
  }
  const locked=()=>busy||!!pending;
  // Input worth protecting when leaving the create screen. A pending (unclear) request is kept, not discarded.
  const dirty=()=>view==='create'&&!pending&&(form.nameTouched||form.endTouched||!!form.companyId||!!form.projectId||form.restrict||(form.phase==='pre'&&form.scope!=='project'));

  function renderHead(){
    const el=region('head');if(!el)return;
    el.innerHTML=`<div class="admin-section-head"><h3>설문 링크 관리</h3>
      <button type="button" class="btn ghost sm" data-intake-refresh ${busy?'disabled':''}>다시 조회</button></div>
      <p role="status" data-intake-feedback>${esc(statusText())}</p>`;
  }
  const setNote=text=>{note=text;const el=host?.querySelector('[data-intake-feedback]');if(el)el.textContent=statusText()};

  // 6-C6 defaults: name from year/company/project/type, validity from the project's end date (KST, through that day).
  // A value the administrator changed is kept. The server re-checks the target and the expiry on save.
  function applyDefaults(){
    const data=state().data;if(!data)return;
    const company=data.companies.find(c=>c.id===form.companyId),project=data.projects.find(p=>p.id===form.projectId&&p.companyId===form.companyId);
    if(!form.nameTouched)form.name=defaultLinkName({phase:form.phase,scope:form.scope,company,project});
    if(!form.endTouched){
      const end=form.scope==='project'&&project?.endDate;
      if(end&&end>=todayKst()){form.endMode='date';form.endDate=end}else{form.endMode='none';form.endDate=''}
    }
  }
  function endHint(){
    const project=form.scope==='project'&&state().data?.projects.find(p=>p.id===form.projectId);
    if(!project?.endDate)return '';
    if(project.endDate<todayKst())return `<p class="hintline" data-intake-end-default>프로젝트 종료일(${esc(project.endDate)})이 지나 기본 유효기간을 채우지 않았습니다. 종료일을 지정하지 않으면 무기한 링크가 되므로 생성 전에 한 번 더 확인합니다. 새 사업이면 새 프로젝트를 등록해 주세요.</p>`;
    return form.endTouched?'':`<p class="hintline" data-intake-end-default>프로젝트 종료일(${esc(project.endDate)})을 기본 유효기간으로 채웠습니다. 수정할 수 있습니다.</p>`;
  }

  // ---- create screen ----
  function createView(data){
    const post=form.phase==='post',off=locked()?'disabled':'';
    const companies=data.companies,projects=data.projects.filter(p=>p.companyId===form.companyId);
    const nameField=`<div class="field"><label for="intake-new-name">링크 이름</label>
          <input class="in" id="intake-new-name" name="name" maxlength="200" required value="${esc(form.name)}" ${off}>
          ${form.nameTouched?'':'<p class="hintline" data-intake-name-default>연도·고객사·프로젝트·진단 유형으로 기본 이름을 채웁니다. 수정할 수 있습니다.</p>'}</div>`;
    const endField=`<div class="field"><label for="intake-new-end">유효기간</label>
          <select class="in" id="intake-new-end" name="endMode" ${off}>${option('none','무기한',form.endMode)}${option('date','종료일 지정 (한국시간)',form.endMode)}</select>
          ${form.endMode==='date'?`<input class="in" type="date" name="endDate" aria-label="종료일" value="${esc(form.endDate)}" ${off}>
          <p class="hintline">선택한 날짜가 끝나는 다음 날 00:00(한국시간)에 만료됩니다.</p>`:''}${endHint()}</div>`;
    const companyField=`<div class="field"><label for="intake-new-company">고객사</label>
          <select class="in" id="intake-new-company" name="companyId" ${off}>${option('','고객사 선택',form.companyId)}${companies.map(c=>option(c.id,c.name,form.companyId)).join('')}</select></div>`;
    const projectField=`<div class="field"><label for="intake-new-project">프로젝트</label>
          <select class="in" id="intake-new-project" name="projectId" ${form.companyId?off:'disabled'}>${option('','프로젝트 선택',form.projectId)}${projects.map(p=>option(p.id,p.name,form.projectId)).join('')}</select></div>`;
    let body;
    if(post){
      // Post links match a participant by name, phone and birth date inside the organization, so the default needs no target.
      body=`<p class="hintline" data-intake-post-guide>사후진단은 사전진단 때 입력한 이름·휴대전화번호·생년월일을 기반으로 기존 참여자와 자동 연결됩니다. 고객사와 프로젝트를 별도로 지정하지 않아도 됩니다.</p>
      <div class="row3">${nameField}${endField}
        <div class="field"><label for="intake-new-scope-info">연결 범위</label>
          <input class="in" id="intake-new-scope-info" readonly value="${form.restrict?'프로젝트별 (접수 범위 제한)':'조직 전체'}"></div>
      </div>
      <details data-intake-extra ${form.restrict||form.extraOpen?'open':''}><summary>추가 설정</summary>
        <label class="hintline"><input type="checkbox" name="restrict" ${form.restrict?'checked':''} ${off}> 특정 프로젝트로 접수 범위 제한</label>
        <p class="hintline">같은 이름·휴대전화번호·생년월일의 참여자 기록이 여러 프로젝트에 있는 경우처럼 검색 범위를 제한해야 할 때만 사용합니다. 선택하면 고객사와 프로젝트를 지정해야 합니다.</p>
        ${form.restrict?`<div class="row3">${companyField}${projectField}</div>`:''}
      </details>`;
    }else{
      const scopes=[['project','프로젝트별 (기본)'],['company','고객사별'],['public','공용 (조직 전체)']];
      body=`<p class="hintline">같은 고객사의 새 사업은 새 프로젝트를 등록한 뒤 새 링크를 만들어 주세요. 기존 링크의 연결 대상은 바뀌지 않습니다.</p>
      <div class="row3">
        <div class="field"><label for="intake-new-scope">연결 대상</label>
          <select class="in" id="intake-new-scope" name="scope" ${off}>${scopes.map(([v,l])=>option(v,l,form.scope)).join('')}</select></div>
        ${form.scope==='public'?'':companyField}
        ${form.scope==='project'?projectField:''}
      </div>
      <div class="row3">${nameField}${endField}</div>`;
    }
    return `<form data-intake-create novalidate>
      <h4 id="intake-view-title" tabindex="-1" data-view-title>새 ${post?'사후진단':'사전진단'} 링크 만들기</h4>
      ${body}
      <p class="hintline">생성된 링크는 비활성 상태로 만들어집니다. 생성 후 확인 화면에서 직접 활성화할 수 있습니다.${post?' 사후진단 접수 설정이 서버에서 확인되지 않으면 활성화할 수 없습니다.':''}</p>
      ${pending?'<p class="hintline">이전 생성 요청의 결과가 확인되지 않았습니다. 같은 요청으로 결과를 다시 확인해 주세요. 목록에 나타나면 자동으로 해제됩니다.</p>':''}
      <div class="acts"><button class="btn" ${busy?'disabled':''}>${pending?'동일 요청으로 결과 확인':'링크 생성'}</button>
        <button type="button" class="btn ghost" data-intake-back ${busy?'disabled':''}>취소</button></div>
    </form>`;
  }

  // ---- created / detail screens (same facts; the created screen leads with activation) ----
  function detailView(data){
    const link=lookup(detailId);if(!link)return '';
    const now=nowOf(data),done=view==='done',post=link.phase==='post';
    const status=publicIntakeStatus(data,link,now),url=publicIntakeUrl(data,link,now);
    // A post link can be opened only while the server reports post intake as ready; closing is always possible.
    const blocked=post&&!link.enabled&&data.postIntakeReady!==true;
    const hint=status==='stopped'?stoppedHint(post):statusHints[status]||'';
    const ended=endedProjectLink(link,now,new Date(now+KST_OFFSET).toISOString().slice(0,10));
    const toggle=done&&link.enabled?'':`<button type="button" class="btn ${done?'':'ghost sm'}" data-intake-toggle="${link.enabled?'disable':'enable'}" ${busy||blocked?'disabled':''}>${link.enabled?'비활성화':done?'활성화하고 사용하기':'활성화'}</button>`;
    return `<section class="admin-intake-detail" aria-labelledby="intake-view-title">
      <div class="admin-section-head"><h4 id="intake-view-title" tabindex="-1" data-view-title>${done?'링크를 만들었습니다':'링크 상세 관리'}</h4>
        ${done?'':'<button type="button" class="btn ghost sm" data-intake-back>목록으로 돌아가기</button>'}</div>
      <article class="admin-intake-link" data-intake-link="${esc(link.id)}"${done?' data-intake-new':' data-intake-detail'}>
        <div class="admin-intake-meta"><b class="admin-status-chip ${status==='active'?'':'needs-action'}">${statusLabels[status]}</b><strong>${esc(link.name)}</strong></div>
        <dl class="admin-intake-facts">
          <dt>진단 유형</dt><dd>${post?'사후진단':'사전진단'}</dd>
          <dt>연결 범위</dt><dd>${scopeText(link)}</dd>
          <dt>유효기간</dt><dd>${expiryHtml(link)}</dd>
          <dt>현재 상태</dt><dd>${statusLabels[status]}${status==='disabled'?'':link.enabled?' (활성화됨)':' (비활성)'}</dd>
          <dt>등록 시각</dt><dd>${when(link.createdAt)} (한국시간)</dd>
          <dt>링크 ID</dt><dd>${esc(link.id)}</dd>
        </dl>
        ${done?`<p class="hintline">${link.enabled?'':'새 링크는 비활성 상태로 만들어졌습니다. 활성화하기 전에는 접수되지 않습니다. '}활성화하면 접수 가능 조건을 다시 확인한 뒤 링크를 복사·열 수 있습니다.</p>`:''}
        ${status!=='active'&&link.enabled?`<p class="hintline" data-intake-state-hint>활성화되어 있지만 지금은 접수할 수 없습니다. ${esc(hint)}</p>`:''}
        ${status!=='active'&&!link.enabled&&!done&&hint?`<p class="hintline" data-intake-state-hint>${esc(hint)}</p>`:''}
        ${ended?`<p class="hintline" data-intake-ended-flag>프로젝트 종료일(${esc(link.projectEndDate)})이 지났습니다. 필요하면 비활성화해 주세요.</p>`:''}
        ${post?`<p class="hintline" id="intake-post-notice">${data.postIntakeReady===true?'사후진단 링크를 새 탭에서 열면 본인 확인 입력 화면이 표시되고, 확인 뒤 입력하면 실제 사후 응답 기록이 생성될 수 있습니다.':'사후진단 접수 설정이 서버에서 확인되지 않아 사후진단 링크는 활성화할 수 없고 열어도 접수되지 않습니다.'}</p>`:
          url?'<p class="hintline" id="intake-open-notice">설문을 새 탭에서 열면 실제 임시 접수 기록이 생성될 수 있습니다.</p>':''}
        ${url?`<label for="intake-url-${esc(link.id)}">${post?'사후진단 URL':'설문 URL'}</label>
        <input type="text" id="intake-url-${esc(link.id)}" class="in admin-intake-url" data-intake-url readonly spellcheck="false" value="${esc(url)}">
        <div class="acts"><button type="button" class="btn ghost sm" data-intake-copy>복사</button>
        <a class="btn ghost sm" data-intake-open href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-describedby="${post?'intake-post-notice':'intake-open-notice'}">설문 새 탭에서 열기</a></div>`:''}
        <div class="acts">${toggle}
          ${done?'<button type="button" class="btn ghost" data-intake-detail-open>상세 관리</button><button type="button" class="btn ghost" data-intake-back>목록으로 돌아가기</button>'
            :`<button type="button" class="btn ghost sm" data-intake-edit ${busy?'disabled':''}>이름·유효기간 수정</button>`}
          ${blocked?'<span class="hintline" data-post-activation-note>사후진단 접수 설정이 서버에서 확인되지 않아 활성화할 수 없습니다.</span>':''}</div>
      </article>
    </section>`;
  }
  function renderView(){
    const el=region('view');if(!el)return;
    const {data,loading}=state();
    el.innerHTML=!data||loading||view==='list'?'':view==='create'?createView(data):detailView(data);
  }

  function renderEditor(){
    const el=region('editor');if(!el)return;
    if(!editor||view!=='detail'){el.innerHTML='';return}
    const link=lookup(editor.id);
    if(!link){el.innerHTML='';return}
    const current=link.expiresAt===null?'무기한':when(link.expiresAt)+' (한국시간)';
    el.innerHTML=`<form data-intake-edit-form novalidate>
      <h4>링크 수정</h4>
      <div class="row3">
        <div class="field"><label for="intake-edit-name">링크 이름</label>
          <input class="in" id="intake-edit-name" name="editName" maxlength="200" required value="${esc(editor.name)}" ${busy?'disabled':''}></div>
        <div class="field"><label for="intake-edit-end">유효기간</label>
          <select class="in" id="intake-edit-end" name="editEnd" ${busy?'disabled':''}>
            ${option('keep','현재 유지: '+current,editor.endMode)}${option('none','무기한',editor.endMode)}${option('date','종료일 지정 (한국시간)',editor.endMode)}</select>
          ${editor.endMode==='date'?`<input class="in" type="date" name="editDate" aria-label="종료일" value="${esc(editor.endDate)}" ${busy?'disabled':''}>`:''}</div>
      </div>
      <p class="hintline">연결 대상과 진단 유형은 변경할 수 없습니다. 필요하면 새 링크를 만들어 주세요.</p>
      <div class="acts"><button class="btn" ${busy?'disabled':''}>수정 저장</button>
        <button type="button" class="btn ghost" data-intake-edit-cancel ${busy?'disabled':''}>취소</button></div>
    </form>`;
  }

  // ---- list screen ----
  function renderTabs(){
    const el=region('tabs');if(!el)return;
    const {data,loading}=state();
    if(view!=='list'||!data||loading){el.innerHTML='';return}
    const count=phase=>data.links.filter(link=>link.phase===phase).length;
    el.innerHTML=`<div class="admin-intake-toolbar"><div class="admin-company-tabs" role="group" aria-label="진단 유형">${[['pre','사전진단 링크'],['post','사후진단 링크']].map(([key,label])=>
      `<button type="button" data-intake-tab="${key}" aria-pressed="${tab===key}">${label} ${count(key)}</button>`).join('')}</div>
      <button type="button" class="btn" data-intake-new-link ${busy?'disabled':''}>새 링크 만들기</button></div>`;
  }
  // Company filter options come from the links themselves, so links of an inactive company stay findable.
  function companyOptions(data){
    const seen=new Map();
    for(const link of data.links)if(link.companyId&&!seen.has(link.companyId))seen.set(link.companyId,(link.companyName||'이름 없음')+(link.companyActive===false?' (비활성)':''));
    for(const c of data.companies)if(!seen.has(c.id))seen.set(c.id,c.name);
    return [['all','전체 고객사'],['public','공용 (조직 전체)'],...[...seen].sort((a,b)=>a[1].localeCompare(b[1],'ko'))];
  }
  function renderFilters(){
    const el=region('filters');if(!el)return;
    const {data,loading}=state();
    if(view!=='list'||!data||loading){el.innerHTML='';return}
    const options=companyOptions(data);
    if(!options.some(([v])=>v===filter.company))filter.company='all';
    el.innerHTML=`<div class="filters" data-intake-filters role="search">
      <label for="intake-filter-company">고객사 <select class="in" id="intake-filter-company" name="filterCompany">${options.map(([v,l])=>option(v,l,filter.company)).join('')}</select></label>
      <label for="intake-filter-search">검색 <input class="in" id="intake-filter-search" name="filterSearch" type="search" maxlength="200" placeholder="프로젝트·고객사·링크명" value="${esc(filter.search)}"></label></div>`;
  }
  const matches=(link,needle)=>!needle||[link.name,link.companyName,link.projectName].some(v=>typeof v==='string'&&v.toLocaleLowerCase('ko').includes(needle));
  // One list row: the facts needed to recognise the link, a direct copy when it really accepts, and the way into its detail.
  function row(data,link,now,fresh=false){
    const status=publicIntakeStatus(data,link,now),url=publicIntakeUrl(data,link,now),post=link.phase==='post';
    const ended=endedProjectLink(link,now,new Date(now+KST_OFFSET).toISOString().slice(0,10));
    return `<article class="admin-intake-link admin-intake-row" data-intake-link="${esc(link.id)}"${fresh?' data-intake-new':''}>
      <div class="admin-intake-main">
        ${fresh?'<p class="hintline"><b>방금 만든 링크</b> · 목록 필터와 관계없이 여기에 표시합니다.</p>':''}
        <div class="admin-intake-meta"><b class="admin-status-chip ${status==='active'?'':'needs-action'}">${statusLabels[status]}</b><strong>${esc(link.name)}</strong></div>
        <p class="hintline">연결 범위: ${scopeText(link)} · 유효기간: ${expiryHtml(link)}</p>
        ${link.enabled&&status!=='active'?`<p class="hintline" data-intake-state-hint>활성화되어 있지만 지금은 접수할 수 없습니다 (${statusLabels[status]}).</p>`:''}
        ${ended?`<p class="hintline" data-intake-ended-flag>프로젝트 종료일(${esc(link.projectEndDate)})이 지났습니다.</p>`:''}
        ${post&&!link.enabled&&data.postIntakeReady!==true?'<p class="hintline" data-post-activation-note>사후진단 접수 설정이 서버에서 확인되지 않아 활성화할 수 없습니다.</p>':''}
      </div>
      <div class="acts">${url?'<button type="button" class="btn ghost sm" data-intake-copy>링크 복사</button>':''}
        <button type="button" class="btn ghost sm" data-intake-detail-open>상세 관리</button></div>
    </article>`;
  }
  function renderList(){
    const el=region('list');if(!el)return;
    const {data,loading}=state();
    if(view!=='list'||!data||loading){el.innerHTML='';return}
    const now=nowOf(data),post=tab==='post',tabLinks=data.links.filter(link=>link.phase===tab);
    const notices=[
      !tabLinks.length?`등록된 ${post?'사후진단':'사전진단'} 링크가 없습니다. 위의 "새 링크 만들기"로 만들 수 있습니다.`:'',
      !post&&!data.intakeEnabled?'사전진단 접수가 중지되어 있습니다.':'',
      !data.baseUrl?'배포용 기준 주소를 확인해 주세요.':''
    ].filter(Boolean);
    // Company and search narrow the set; the status buttons show the counts of that set; newest first, 20 per page.
    const needle=filter.search.trim().toLocaleLowerCase('ko');
    const scoped=tabLinks.filter(link=>(filter.company==='all'||(filter.company==='public'?link.companyId===null:link.companyId===filter.company))&&matches(link,needle));
    const counts=Object.fromEntries(LINK_FILTERS.map(([key])=>[key,key==='all'?scoped.length:scoped.filter(link=>linkCategory(link,now)===key).length]));
    const fresh=justCreated&&tabLinks.find(link=>link.id===justCreated);
    const today=new Date(now+KST_OFFSET).toISOString().slice(0,10),ended=scoped.filter(link=>endedProjectLink(link,now,today)).length;
    const shown=scoped.filter(link=>(filter.status==='all'||(filter.status==='ended'?endedProjectLink(link,now,today):linkCategory(link,now)===filter.status))&&link!==fresh)
      .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||(a.id<b.id?-1:1));
    const pages=Math.max(1,Math.ceil(shown.length/PAGE_SIZE));filter.page=Math.min(Math.max(1,filter.page),pages);
    const page=shown.slice((filter.page-1)*PAGE_SIZE,filter.page*PAGE_SIZE);
    const statusBar=`<div class="acts" data-intake-status-filter role="group" aria-label="링크 상태">${LINK_FILTERS.map(([key,label])=>
      `<button type="button" class="btn ${filter.status===key?'':'ghost'} sm" data-intake-filter-status="${key}" aria-pressed="${filter.status===key}">${label} ${counts[key]}</button>`).join('')}</div>`+
      // Ended-project links: a check route, not a bulk action. Each link is deactivated one by one after its own impact check.
      (ended||filter.status==='ended'?`<p class="hintline" data-intake-ended-notice>프로젝트 종료일이 지났지만 활성화·유효기간 안인 링크 ${ended}개가 있습니다. 고객사·프로젝트가 활성이면 지금 접수되고, 비활성이면 재활성화하는 즉시 다시 접수됩니다. 자동으로 바뀌지 않으니 확인한 뒤 필요하면 비활성화해 주세요.
        <button type="button" class="btn ${filter.status==='ended'?'':'ghost'} sm" data-intake-filter-status="ended" aria-pressed="${filter.status==='ended'}">종료일 경과 링크 확인 ${ended}</button></p>`:'');
    const pager=shown.length>PAGE_SIZE?`<div class="acts" data-intake-pager><button type="button" class="btn ghost sm" data-intake-page="prev" ${filter.page<=1?'disabled':''}>이전</button>
      <span class="hintline" data-intake-page-label>${filter.page} / ${pages} 페이지 (${shown.length}개)</span>
      <button type="button" class="btn ghost sm" data-intake-page="next" ${filter.page>=pages?'disabled':''}>다음</button></div>`:'';
    const empty=tabLinks.length&&!page.length&&!fresh?`<p class="hintline" data-intake-empty>조건에 맞는 링크가 없습니다.${filter.status==='inUse'?' 사용 중인 링크가 없으면 비활성·전체를 눌러 확인해 주세요.':''}</p>`:'';
    el.innerHTML=notices.map(text=>`<p class="hintline">${esc(text)}</p>`).join('')+
      `<p class="hintline">조회 시각 (한국시간) ${when(data.serverTime)}</p>`+
      (post?`<p class="hintline" id="intake-post-notice">${data.postIntakeReady===true?'사후진단 링크는 사전진단 때 입력한 이름·휴대전화번호·생년월일로 기존 참여자와 연결됩니다. 새 탭에서 열면 본인 확인 입력 화면이 표시되고, 확인 뒤 입력하면 실제 사후 응답 기록이 생성될 수 있습니다.':'사후진단 접수 설정이 서버에서 확인되지 않아 사후진단 링크는 활성화할 수 없고 열어도 접수되지 않습니다.'}</p>`:'')+
      (fresh?row(data,fresh,now,true):'')+(tabLinks.length?statusBar:'')+page.map(link=>row(data,link,now)).join('')+empty+pager;
  }

  const nowOf=data=>{
    const s=state();
    return Date.parse(data.serverTime)+Math.max(0,performance.now()-s.startedAt,Date.now()-s.wallStart);
  };

  // Repaints what depends on time or on the shared data and holds no input: the list, or a created/detail screen.
  function renderLight(){
    if(view==='list')renderList();
    else if(view==='detail'||view==='done')renderView();
  }

  function schedule(){
    clearTimeout(timer);timer=null;
    const {data}=state();if(!data||!host)return;
    const now=nowOf(data);
    const next=data.links.reduce((time,link)=>{
      if(link.expiresAt===null||!link.enabled)return time;
      const expiry=Date.parse(link.expiresAt);return expiry>now?Math.min(time,expiry):time;
    },Infinity);
    if(!Number.isFinite(next))return;
    // Only the list or the detail screen is repainted; the form and editor keep their input and focus.
    timer=setTimeout(()=>{withFocus(renderLight);schedule()},Math.min(2147483647,Math.max(1,Math.ceil(next-now))));
  }

  const LINK_ACTIONS=['data-intake-copy','data-intake-open','data-intake-url','data-intake-edit','data-intake-toggle','data-intake-detail-open'];
  function withFocus(fn){
    const active=document.activeElement,inside=active&&host?.contains(active)?active:null;
    let selector=null,range=null;
    if(inside){
      if(inside.name)selector=`[name="${inside.name}"]`;
      else{
        const id=inside.closest('[data-intake-link]')?.dataset.intakeLink;
        const attr=LINK_ACTIONS.find(a=>inside.hasAttribute(a));
        if(id&&attr)selector=`[data-intake-link="${id}"] [${attr}]`;
        else if(inside.hasAttribute('data-intake-refresh'))selector='[data-intake-refresh]';
        else if(inside.hasAttribute('data-intake-new-link'))selector='[data-intake-new-link]';
        else if(inside.hasAttribute('data-intake-back'))selector='[data-intake-back]';
        else if(inside.dataset.intakeTab)selector=`[data-intake-tab="${inside.dataset.intakeTab}"]`;
        else if(inside.dataset.intakeFilterStatus)selector=`[data-intake-filter-status="${inside.dataset.intakeFilterStatus}"]`;
        else if(inside.dataset.intakePage)selector=`[data-intake-page="${inside.dataset.intakePage}"]`;
      }
      if(typeof inside.selectionStart==='number')range=[inside.selectionStart,inside.selectionEnd];
    }
    fn();
    const target=selector&&host?.querySelector(selector);
    if(target&&!target.disabled){target.focus({preventScroll:true});if(range)try{target.setSelectionRange(...range)}catch{}}
  }

  function renderAll(){
    if(!host)return;
    const {data}=state();
    const found=pending&&data?.links.find(link=>link.id===pending.body.linkId);
    if(found){
      // The same ID is only a success when the stored link matches what was requested.
      if(sameCreation(found,pending.body)){
        note='이전 생성 요청이 반영되었습니다.';
        if(view==='create'){justCreated=found.id;detailId=found.id;form=blankForm(form.phase);view='done'}
      }else note='같은 ID의 링크가 요청과 다른 내용으로 존재합니다. 생성 성공으로 처리하지 않았습니다. 목록을 확인해 주세요.';
      pending=null;
    }
    if(editor){
      const link=data&&lookup(editor.id);
      if(!link){editor=null}
      else if(link.updatedAt!==editor.expectedUpdatedAt){editor=null;note='다른 변경이 반영되어 수정 창을 닫았습니다. 최신 내용을 확인해 주세요.'}
    }
    // A link that disappeared (or was never confirmed) cannot keep its screen open.
    if(data&&(view==='detail'||view==='done')&&!lookup(detailId)){view='list';detailId=null;editor=null}
    if(data&&!form.nameTouched&&!form.name)applyDefaults();
    withFocus(()=>{renderHead();renderTabs();renderView();renderEditor();renderFilters();renderList()});
  }

  function paint(slot){
    if(!slot)return;
    const rebuilt=!slot.querySelector('[data-manager-root]');
    if(rebuilt||host!==slot){
      host=slot;
      slot.innerHTML='<div data-manager-root><div data-manager-head></div><div data-manager-tabs></div><div data-manager-view></div><div data-manager-editor></div><div data-manager-filters></div><div data-manager-list></div></div>';
      if(!wired.has(slot)){
        wired.add(slot);slot.addEventListener('click',click);slot.addEventListener('input',input);slot.addEventListener('change',change);slot.addEventListener('submit',submit);
        // <details> does not bubble its toggle event: remember whether the extra settings were opened.
        slot.addEventListener('toggle',event=>{if(event.target.matches?.('[data-intake-extra]'))form.extraOpen=event.target.open},true);
      }
      const s=state();seen={data:s.data,loading:s.loading,error:s.error};
      renderAll();schedule();return;
    }
    const s=state();
    if(s.data!==seen.data||s.loading!==seen.loading||s.error!==seen.error){
      seen={data:s.data,loading:s.loading,error:s.error};renderAll();schedule();
    }else{withFocus(()=>{renderHead();renderLight()});schedule()}
  }

  // ---- navigation ----
  const focusTitle=()=>host?.querySelector('[data-view-title]')?.focus({preventScroll:true});
  function go(next,{id=null,keepNote=false}={}){
    const from=view,previous=detailId;
    view=next;detailId=id;editor=null;if(!keepNote)note='';
    renderAll();
    if(next==='list'){
      const target=(from==='detail'||from==='done')&&previous?host?.querySelector(`[data-intake-link="${previous}"] [data-intake-detail-open]`):null;
      (target||host?.querySelector('[data-intake-new-link]'))?.focus({preventScroll:true});
    }else focusTitle();
  }
  function openCreate(){
    if(busy||!canUse()||!state().data)return;
    // An unclear earlier request keeps its form (and its type) until the result is known.
    if(pending)tab=form.phase;else form=blankForm(tab);
    justCreated=null;created=null;
    applyDefaults();
    go('create');
  }
  async function leaveCreate(){
    if(busy)return;
    const run=generation;
    if(dirty()){
      const leave=await confirmModal({title:'작성 중인 내용',tone:'caution',confirmLabel:'목록으로 돌아가기',cancelLabel:'계속 작성',message:'작성 중인 내용이 있습니다. 저장하지 않고 목록으로 돌아가시겠습니까?'});
      if(!leave||run!==generation||busy||view!=='create')return;
    }
    if(!pending)form=blankForm(tab);
    go('list');
  }

  function buildCreate(){
    const clean=form.name.trim();
    if(!clean)return {error:'링크 이름을 입력해 주세요.'};
    form.name=clean;
    if([...clean].length>200||control.test(clean))return {error:'링크 이름은 200자 이하이며 제어문자를 사용할 수 없습니다.'};
    const post=form.phase==='post';
    if(post&&form.scope==='company')return {error:'사후진단 링크는 공용 또는 프로젝트별로만 만들 수 있습니다.'};
    const companyId=form.scope==='public'?null:form.companyId||null,projectId=form.scope==='project'?form.projectId||null:null;
    if(form.scope!=='public'&&!companyId)return {error:'고객사를 선택해 주세요.'};
    if(form.scope==='project'&&!projectId)return {error:'프로젝트를 선택해 주세요.'};
    let expiresAt=null;
    if(form.endMode==='date'){
      expiresAt=endDateToExpiry(form.endDate);
      if(!expiresAt)return {error:'종료일을 올바르게 입력해 주세요.'};
      if(Date.parse(expiresAt)<=nowOf(state().data))return {error:'종료일이 이미 지났습니다.'};
    }
    return {value:{name:clean,phase:form.phase,companyId,projectId,expiresAt}};
  }

  async function createLink(){
    if(busy||!canUse()||!state().data)return;
    if(!pending){
      const result=buildCreate();
      if(result.error){setNote(result.error);renderView();return}
      // A project whose end date passed never gets an unlimited link silently: no default is filled, and an unlimited
      // choice is confirmed separately (6-C6 follow-up). Cancelling creates nothing.
      const project=form.scope==='project'&&state().data.projects.find(p=>p.id===result.value.projectId);
      if(project?.endDate&&project.endDate<todayKst()&&result.value.expiresAt===null){
        const askRun=generation;
        const ok=await confirmModal({title:'종료일이 지난 프로젝트의 무기한 링크',tone:'caution',confirmLabel:'무기한 링크 만들기',message:`[종료일이 지난 프로젝트의 무기한 링크 확인] ${project.name}\n· 프로젝트 종료일(${project.endDate})이 지났습니다. 유효기간을 지정하지 않아 무기한 링크로 만들어집니다.\n· 기간을 정하려면 취소한 뒤 "종료일 지정"을 선택해 주세요. 새 사업이면 새 프로젝트를 등록해 주세요.\n\n무기한 링크로 만드시겠습니까?`});
        // Left the screen / logged out / another request started while the modal was open: nothing is created.
        if(askRun!==generation||busy||!canUse()||view!=='create')return;
        if(!ok){
          setNote('링크 생성을 취소했습니다. 만든 링크는 없습니다.');return;
        }
      }
      pending={body:{linkId:crypto.randomUUID(),...result.value}};
    }
    const run=generation,body=pending.body;
    busy=true;note='링크를 생성하고 있습니다.';renderAll();
    let success=false;
    try{
      const result=await api.createIntakeLink(body);
      if(run!==generation)return;
      if(!validManagedLink(result?.link)||result.link.id.toLowerCase()!==body.linkId||result.link.enabled)
        throw Error('생성 결과를 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인해 주세요.');
      if(!sameCreation(result.link,body)){
        pending=null;note='생성 결과가 요청과 일치하지 않아 성공으로 처리하지 않았습니다. 목록에서 확인해 주세요.';
      }else{
        // The confirmed link gets its own confirmation screen; the pinned "just created" row keeps it visible in the list
        // whatever the filter (6-C6). It is created disabled and is never activated here.
        const data=state().data,company=data.companies.find(c=>c.id===body.companyId),project=data.projects.find(p=>p.id===body.projectId);
        created={...result.link,companyName:company?.name??null,companyActive:company?true:null,projectName:project?.name??null,projectActive:project?true:null,projectEndDate:project?.endDate??null};
        pending=null;justCreated=body.linkId;detailId=body.linkId;form=blankForm(form.phase);view='done';success=true;
        note='링크를 생성했습니다. 아직 비활성 상태이므로 활성화하기 전에는 접수되지 않습니다.';
      }
    }catch(error){
      if(run!==generation)return;
      if(DEFINITIVE.includes(error.code)){pending=null;note=errorMessages[error.code]||error.message}
      else{note=error.message||'생성 결과를 확인하지 못했습니다.';markStale()}
    }
    if(run!==generation)return;
    busy=false;
    await refresh(run);
    if(run===generation&&success&&view==='done')focusTitle();
  }

  async function refresh(run){
    try{await reload({quiet:true})}catch{}
    if(run===generation){
      // A failed reread is reported by the shared state; a confirmed save stays a success.
      if(state().data?.stale)note=(note||'')+' 목록을 다시 불러오지 못해 복사·열기를 잠시 막았습니다. 다시 조회해 주세요.';
      renderAll();
    }
  }

  async function patchLink(link,changes,done,{impact=false}={}){
    if(busy||!canUse())return;
    const run=generation;busy=true;note=impact?'비활성화 영향 범위를 확인하고 있습니다.':'변경 내용을 저장하고 있습니다.';renderAll();
    try{
      const body={linkId:link.id,expectedUpdatedAt:link.updatedAt,...changes};
      // 6-C6: a deactivation shows the server's impact first and sends the confirmed impact key.
      const result=impact
        ?await confirmImpact({kind:'link',name:link.name,load:()=>api.intakeLinkImpact(link.id),stillValid:()=>run===generation&&canUse(),execute:key=>api.updateIntakeLink({...body,confirmedImpact:key}),question:'이 링크를 비활성화하시겠습니까?'})
        :await api.updateIntakeLink(body);
      if(run!==generation)return;
      if(result===null){busy=false;note='비활성화를 취소했습니다. 변경한 내용은 없습니다.';renderAll();return}
      const saved=result?.link;
      if(!validManagedLink(saved)||saved.id.toLowerCase()!==link.id||saved.updatedAt===link.updatedAt||saved.phase!==link.phase||
         saved.companyId!==link.companyId||saved.projectId!==link.projectId)throw Error('저장 결과를 확인하지 못했습니다. 목록을 다시 조회해 확인해 주세요.');
      editor=null;note=done;
      if(created?.id===saved.id)created={...created,...saved};
      // The confirmed server row replaces the old one at once, in the dashboard and here.
      apply(saved);
    }catch(error){
      if(run!==generation)return;
      if(error.code==='LINK_CONFLICT'||error.code==='NOT_FOUND'){
        // The row changed or vanished: nothing may be copied or opened from the old state until it is reread.
        editor=null;markStale();
      }
      if(DEFINITIVE.includes(error.code))note=errorMessages[error.code]||error.message;
      else{
        // Possibly stored: stop trusting the old state until the list is read again.
        note=(error.message||'저장 결과를 확인하지 못했습니다.')+' 목록을 다시 조회해 확인해 주세요.';markStale();
      }
    }
    if(run!==generation)return;
    busy=false;
    await refresh(run);
  }

  function saveEditor(){
    const link=editor&&lookup(editor.id);
    if(!link||busy)return;
    const changes={},name=editor.name.trim();
    if(!name||[...name].length>200||control.test(name)){setNote('링크 이름은 1~200자이며 제어문자를 사용할 수 없습니다.');return}
    if(name!==link.name)changes.name=name;
    if(editor.endMode==='none'&&link.expiresAt!==null)changes.expiresAt=null;
    if(editor.endMode==='date'){
      const expiresAt=endDateToExpiry(editor.endDate);
      if(!expiresAt){setNote('종료일을 올바르게 입력해 주세요.');return}
      if(Date.parse(expiresAt)<=nowOf(state().data)){setNote('종료일이 이미 지났습니다.');return}
      if(link.expiresAt===null||Date.parse(link.expiresAt)!==Date.parse(expiresAt))changes.expiresAt=expiresAt;
    }
    if(!Object.keys(changes).length){setNote('변경된 내용이 없습니다.');return}
    void patchLink(link,changes,'링크를 수정했습니다.');
  }

  async function copy(id){
    const {data}=state(),link=find(id),url=link&&publicIntakeUrl(data,link,nowOf(data));
    if(!url){renderLight();return}
    const attempt=Symbol();copyAttempt=attempt;
    let copied=false;
    try{await navigator.clipboard.writeText(url);copied=true}catch{}
    const fresh=state().data,again=fresh&&find(id);
    if(copyAttempt!==attempt||!canUse()||!again||!publicIntakeUrl(fresh,again,nowOf(fresh)))return;
    setNote(copied?(again.phase==='post'?'사후진단 링크를 복사했습니다.':'사전진단 링크를 복사했습니다.'):'자동 복사에 실패했습니다. URL을 선택해 직접 복사해 주세요.');
    if(!copied){
      // The list row has no URL field: open the detail screen, which shows it selectable.
      if(view==='list')go('detail',{id,keepNote:true});
      const field=host?.querySelector(`[data-intake-link="${id}"] [data-intake-url]`);
      field?.focus();field?.select();
    }
  }

  function click(event){
    const target=event.target;
    if(target.closest('[data-intake-refresh]')){if(!busy&&canUse()){note='';void reload({})}return}
    const copyButton=target.closest('[data-intake-copy]');
    if(copyButton){if(canUse())void copy(copyButton.closest('[data-intake-link]')?.dataset.intakeLink);return}
    const open=target.closest('[data-intake-open]');
    if(open){
      const id=open.closest('[data-intake-link]')?.dataset.intakeLink,{data}=state(),link=find(id);
      if(!canUse()||!link||!publicIntakeUrl(data,link,nowOf(data))){event.preventDefault();renderLight()}
      return;
    }
    const tabButton=target.closest('[data-intake-tab]');
    if(tabButton){
      const next=tabButton.dataset.intakeTab;
      if(next!==tab){tab=next;filter={...filter,page:1,status:next==='post'&&filter.status==='ended'?'inUse':filter.status};withFocus(()=>{renderTabs();renderFilters();renderList()})}
      return;
    }
    if(target.closest('[data-intake-new-link]')){openCreate();return}
    if(target.closest('[data-intake-back]')){if(view==='create')void leaveCreate();else if(!busy)go('list');return}
    const detail=target.closest('[data-intake-detail-open]');
    if(detail){
      const id=detail.closest('[data-intake-link]')?.dataset.intakeLink||detailId;
      if(!busy&&canUse()&&lookup(id)){tab=lookup(id).phase;go('detail',{id,keepNote:view==='done'})}
      return;
    }
    const edit=target.closest('[data-intake-edit]');
    if(edit&&!busy&&canUse()){
      const link=lookup(edit.closest('[data-intake-link]')?.dataset.intakeLink);
      if(link){editor={id:link.id,expectedUpdatedAt:link.updatedAt,name:link.name,endMode:'keep',endDate:expiryToEndDate(link.expiresAt)||''};note='';renderAll();host.querySelector('[name="editName"]')?.focus()}
      return;
    }
    if(target.closest('[data-intake-edit-cancel]')){editor=null;note='';renderAll();return}
    const toggle=target.closest('[data-intake-toggle]');
    if(toggle&&!busy&&canUse()){
      const link=lookup(toggle.closest('[data-intake-link]')?.dataset.intakeLink);
      if(!link)return;
      const enable=toggle.dataset.intakeToggle==='enable';
      // Reopening a link of a project whose end date passed needs its own confirmation (6-C6 follow-up).
      if(enable&&typeof link.projectEndDate==='string'&&link.projectEndDate<todayKst()){
        const askRun=generation;
        void (async()=>{
          const ok=await confirmModal({title:'종료일이 지난 프로젝트의 링크 활성화',tone:'caution',confirmLabel:'활성화',message:`[종료일이 지난 프로젝트의 링크 활성화 확인] ${link.name}\n· 프로젝트 종료일(${link.projectEndDate})이 지났습니다. 활성화하면 이 링크로 다시 접수를 받습니다.\n· 같은 고객사의 새 사업이면 새 프로젝트를 등록하고 새 링크를 만들어 주세요.\n\n이 링크를 활성화하시겠습니까?`});
          // The screen may have changed meanwhile: activate only the same, still disabled link, and only if nothing else runs.
          if(askRun!==generation||busy||!canUse())return;
          const fresh=lookup(link.id);
          if(!fresh||fresh.enabled!==link.enabled)return;
          if(!ok){setNote('활성화를 취소했습니다. 변경한 내용은 없습니다.');return}
          void patchLink(fresh,{enabled:true},'링크를 활성화했습니다.',{impact:false});
        })();
        return;
      }
      void patchLink(link,{enabled:enable},enable?'링크를 활성화했습니다.':'링크를 비활성화했습니다.',{impact:!enable});
      return;
    }
    const status=target.closest('[data-intake-filter-status]');
    if(status){filter={...filter,status:status.dataset.intakeFilterStatus,page:1};withFocus(renderList);return}
    const page=target.closest('[data-intake-page]');
    if(page&&!page.disabled){filter={...filter,page:filter.page+(page.dataset.intakePage==='next'?1:-1)};withFocus(renderList);return}
  }
  function input(event){
    const {name,value}=event.target;
    if(name==='editName'&&editor&&!busy)editor.name=value;
    else if(name==='editDate'&&editor&&!busy)editor.endDate=value;
    else if(name==='filterSearch'){filter={...filter,search:value,page:1};renderList()}
    else if(locked())return;
    else if(name==='name'){form.name=value;form.nameTouched=true}
    else if(name==='endDate'){form.endDate=value;form.endTouched=true}
  }
  function change(event){
    const {name,value}=event.target;
    if(name==='editEnd'){if(editor&&!busy){editor.endMode=value;renderEditor()}return}
    if(name==='filterCompany'){filter={...filter,company:value,page:1};renderList();return}
    if(locked())return;
    const again=()=>{applyDefaults();withFocus(renderView)};
    if(name==='restrict'){
      // Post links: organization-wide by default; the extra setting narrows them to one project (company-only is not allowed).
      form.restrict=event.target.checked;form.extraOpen=true;form.scope=form.restrict?'project':'public';form.companyId='';form.projectId='';again();
    }
    else if(name==='scope'){form.scope=value;form.projectId='';if(value==='public')form.companyId='';again()}
    else if(name==='companyId'){form.companyId=value;form.projectId='';again()}
    else if(name==='projectId'){form.projectId=value;again()}
    else if(name==='endMode'){form.endMode=value;form.endTouched=true;renderView()}
  }
  function submit(event){
    event.preventDefault();
    if(event.target.matches('[data-intake-create]'))void createLink();
    else if(event.target.matches('[data-intake-edit-form]'))saveEditor();
  }

  // An unsent form must not vanish with the page either.
  if(typeof window!=='undefined')window.addEventListener('beforeunload',event=>{if(dirty()){event.preventDefault();event.returnValue=''}});

  function reset(){
    generation++;clearTimeout(timer);timer=null;
    busy=false;note='';form=blankForm();pending=null;editor=null;copyAttempt=null;host=null;filter=blankFilter();justCreated=null;
    view='list';tab='pre';detailId=null;created=null;
    seen={data:undefined,loading:undefined,error:undefined};
  }
  return {paint,reset,paintList:()=>{renderLight();schedule()}};
}
