import {esc} from './fields.js';
import {publicIntakeStatus,publicIntakeUrl,statusLabels,validManagedLink} from './admin-public-intake-links.js';

// Management UI for scoped assessment links (create, rename, expiry, enable/disable, copy/open).
// Form, editor and pending-request state live in this closure, so a timer tick or a repaint
// (list only) never discards input. The data itself is loaded by app.js and handed in by `ctx`.
const KST_OFFSET=9*3600e3;
const seoul=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'medium'});
const when=value=>esc(seoul.format(new Date(value)));
const control=/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// Errors that prove the server did not store anything. Anything else may have been applied.
const DEFINITIVE=['INVALID_REQUEST','INVALID_TARGET','INVALID_EXPIRY','LINK_CONFLICT','POST_LINK_DISABLED','NOT_FOUND','FORBIDDEN','AUTH_UNCONFIRMED','METHOD_NOT_ALLOWED'];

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

const blankForm=()=>({name:'',phase:'pre',scope:'public',companyId:'',projectId:'',endMode:'none',endDate:''});
const option=(value,label,selected)=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`;
const targetLabel=link=>{
  if(!link.companyId)return '공용 (조직 전체)';
  const part=(name,active)=>esc(name||'이름 없음')+(active===false?' (비활성)':'');
  return part(link.companyName,link.companyActive)+(link.projectId?' / '+part(link.projectName,link.projectActive):'');
};
const errorMessages={
  INVALID_REQUEST:'입력값을 확인해 주세요. 이름은 200자 이하이며 앞뒤 공백과 제어문자를 사용할 수 없습니다.',
  INVALID_TARGET:'연결된 고객사·프로젝트가 활성 상태가 아니거나 서로 맞지 않습니다.',
  INVALID_EXPIRY:'유효기간이 이미 지났습니다. 무기한이나 오늘 이후 종료일을 지정해 주세요.',
  LINK_CONFLICT:'다른 변경이 먼저 반영되었습니다. 최신 목록을 다시 불러왔으니 확인한 뒤 다시 시도해 주세요.',
  POST_LINK_DISABLED:'사후진단 링크는 별도 승인과 검증 전까지 활성화할 수 없습니다.',
  NOT_FOUND:'링크를 찾을 수 없습니다. 목록을 다시 조회해 주세요.',
  FORBIDDEN:'링크를 관리할 권한이 없습니다.'
};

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
  let host=null,generation=0,busy=false,note='',form=blankForm(),pending=null,editor=null,copyAttempt=null,timer=null;
  let seen={data:undefined,loading:undefined,error:undefined};
  const wired=new WeakSet();
  const state=()=>ctx();
  const links=()=>state().data?.links||[];
  const find=id=>links().find(link=>link.id===id);
  const region=name=>host?.querySelector(`[data-manager-${name}]`);

  function statusText(){
    const {data,loading,error}=state();
    if(data?.stale&&!loading&&!note)return '링크 상태를 확인하지 못했습니다. 다시 조회하기 전까지 복사·열기를 사용할 수 없습니다.';
    return note||(loading?'링크를 조회하고 있습니다.':error&&!data?error:data&&error?error:'');
  }
  const locked=()=>busy||!!pending;

  function renderHead(){
    const el=region('head');if(!el)return;
    el.innerHTML=`<div class="admin-section-head"><h3>설문 링크 관리</h3>
      <button type="button" class="btn ghost sm" data-intake-refresh ${busy?'disabled':''}>다시 조회</button></div>
      <p role="status" data-intake-feedback>${esc(statusText())}</p>`;
  }
  const setNote=text=>{note=text;const el=host?.querySelector('[data-intake-feedback]');if(el)el.textContent=statusText()};

  function renderForm(){
    const el=region('form');if(!el)return;
    const {data,loading}=state();
    if(!data||loading){el.innerHTML='';return}
    const post=form.phase==='post',off=locked()?'disabled':'';
    const companies=data.companies,projects=data.projects.filter(p=>p.companyId===form.companyId);
    const scopes=[['public','공용 (조직 전체)'],...(post?[]:[['company','고객사별']]),['project','프로젝트별']];
    el.innerHTML=`<form data-intake-create novalidate>
      <h4>새 링크 만들기</h4>
      <div class="row3">
        <div class="field"><label for="intake-new-name">링크 이름</label>
          <input class="in" id="intake-new-name" name="name" maxlength="200" required value="${esc(form.name)}" ${off}></div>
        <div class="field"><label for="intake-new-phase">진단 유형</label>
          <select class="in" id="intake-new-phase" name="phase" ${off}>${option('pre','사전진단',form.phase)}${option('post','사후진단 (무로그인 · 활성화 대기)',form.phase)}</select></div>
        <div class="field"><label for="intake-new-scope">연결 대상</label>
          <select class="in" id="intake-new-scope" name="scope" ${off}>${scopes.map(([v,l])=>option(v,l,form.scope)).join('')}</select></div>
      </div>
      <div class="row3">
        ${form.scope==='public'?'':`<div class="field"><label for="intake-new-company">고객사</label>
          <select class="in" id="intake-new-company" name="companyId" ${off}>${option('','고객사 선택',form.companyId)}${companies.map(c=>option(c.id,c.name,form.companyId)).join('')}</select></div>`}
        ${form.scope==='project'?`<div class="field"><label for="intake-new-project">프로젝트</label>
          <select class="in" id="intake-new-project" name="projectId" ${form.companyId?off:'disabled'}>${option('','프로젝트 선택',form.projectId)}${projects.map(p=>option(p.id,p.name,form.projectId)).join('')}</select></div>`:''}
        <div class="field"><label for="intake-new-end">유효기간</label>
          <select class="in" id="intake-new-end" name="endMode" ${off}>${option('none','무기한',form.endMode)}${option('date','종료일 지정 (한국시간)',form.endMode)}</select>
          ${form.endMode==='date'?`<input class="in" type="date" name="endDate" aria-label="종료일" value="${esc(form.endDate)}" ${off}>
          <p class="hintline">선택한 날짜가 끝나는 다음 날 00:00(한국시간)에 만료됩니다.</p>`:''}</div>
      </div>
      <p class="hintline">${post?'사후진단 링크는 URL 생성·복사·열기와 이름·유효기간 관리만 가능합니다. 활성화는 별도 승인과 검증 뒤에 열리며, 그 전에는 접수되지 않습니다.':'생성된 링크는 비활성 상태입니다. 목록에서 확인한 뒤 활성화해 주세요.'}</p>
      ${pending?'<p class="hintline">이전 생성 요청의 결과가 확인되지 않았습니다. 같은 요청으로 결과를 다시 확인해 주세요. 목록에 나타나면 자동으로 해제됩니다.</p>':''}
      <button class="btn" ${busy?'disabled':''}>${pending?'동일 요청으로 결과 확인':'링크 생성'}</button>
    </form>`;
  }

  function renderEditor(){
    const el=region('editor');if(!el)return;
    if(!editor){el.innerHTML='';return}
    const link=find(editor.id);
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

  function renderList(){
    const el=region('list');if(!el)return;
    const {data,loading}=state();
    if(!data||loading){el.innerHTML='';return}
    const now=nowOf(data),active=data.links.filter(link=>publicIntakeStatus(data,link,now)==='active');
    const notices=[
      !data.links.length?'등록된 링크가 없습니다.':'',
      !data.intakeEnabled?'사전진단 접수가 중지되어 있습니다.':'',
      !data.baseUrl?'배포용 기준 주소를 확인해 주세요.':''
    ].filter(Boolean);
    el.innerHTML=notices.map(text=>`<p class="hintline">${esc(text)}</p>`).join('')+
      `<p class="hintline">조회 시각 (한국시간) ${when(data.serverTime)}</p>`+
      (active.length?'<p class="hintline" id="intake-open-notice">설문을 새 탭에서 열면 실제 임시 접수 기록이 생성될 수 있습니다.</p>':'')+
      (data.links.some(link=>link.phase==='post')?'<p class="hintline" id="intake-post-notice">사후진단 링크는 아직 활성화되지 않아 열어도 접수되지 않습니다. 열면 링크 확인 화면(본인 확인 입력)만 표시됩니다. 활성화는 별도 승인과 검증 뒤에 가능합니다.</p>':'')+
      data.links.map(link=>{
        const status=publicIntakeStatus(data,link,now),url=publicIntakeUrl(data,link,now),post=link.phase==='post';
        return `<article class="admin-intake-link" data-intake-link="${esc(link.id)}">
          <div class="admin-intake-meta"><b class="admin-status-chip ${status==='active'?'':'needs-action'}">${statusLabels[status]}</b>
            <strong>${esc(link.name)}</strong><span>${post?'사후진단':'사전진단'}</span></div>
          <p class="hintline">연결 대상: ${targetLabel(link)} · 유효기간: ${link.expiresAt===null?'무기한':`<time datetime="${esc(link.expiresAt)}">${when(link.expiresAt)}</time> (한국시간)`}</p>
          <p class="hintline">등록 시각 (한국시간) ${when(link.createdAt)} ${url?'':`· 링크 ID ${esc(link.id)}`}</p>
          ${url?`<label for="intake-url-${esc(link.id)}">${post?'사후진단 URL (접수 불가)':'설문 URL'}</label>
          <input type="text" id="intake-url-${esc(link.id)}" class="in admin-intake-url" data-intake-url readonly spellcheck="false" value="${esc(url)}">
          <div class="acts"><button type="button" class="btn ghost sm" data-intake-copy>복사</button>
          <a class="btn ghost sm" data-intake-open href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-describedby="${post?'intake-post-notice':'intake-open-notice'}">설문 새 탭에서 열기</a></div>`:''}
          <div class="acts"><button type="button" class="btn ghost sm" data-intake-edit ${busy?'disabled':''}>이름·유효기간 수정</button>
          ${post?'<span class="hintline" data-post-activation-note>활성화: 별도 승인·검증 후 가능</span>':`<button type="button" class="btn ghost sm" data-intake-toggle="${link.enabled?'disable':'enable'}" ${busy?'disabled':''}>${link.enabled?'비활성화':'활성화'}</button>`}</div>
        </article>`;
      }).join('');
  }

  const nowOf=data=>{
    const s=state();
    return Date.parse(data.serverTime)+Math.max(0,performance.now()-s.startedAt,Date.now()-s.wallStart);
  };

  function schedule(){
    clearTimeout(timer);timer=null;
    const {data}=state();if(!data||!host)return;
    const now=nowOf(data);
    const next=data.links.reduce((time,link)=>{
      if(link.expiresAt===null||!link.enabled)return time;
      const expiry=Date.parse(link.expiresAt);return expiry>now?Math.min(time,expiry):time;
    },Infinity);
    if(!Number.isFinite(next))return;
    // Only the list is repainted; the form and editor keep their input and focus.
    timer=setTimeout(()=>{renderList();schedule()},Math.min(2147483647,Math.max(1,Math.ceil(next-now))));
  }

  function withFocus(fn){
    const active=document.activeElement,inside=active&&host?.contains(active)?active:null;
    let selector=null,range=null;
    if(inside){
      if(inside.name)selector=`[name="${inside.name}"]`;
      else{
        const id=inside.closest('[data-intake-link]')?.dataset.intakeLink;
        const attr=['data-intake-copy','data-intake-open','data-intake-url','data-intake-edit','data-intake-toggle'].find(a=>inside.hasAttribute(a));
        if(id&&attr)selector=`[data-intake-link="${id}"] [${attr}]`;
        else if(inside.hasAttribute('data-intake-refresh'))selector='[data-intake-refresh]';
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
      note=sameCreation(found,pending.body)?'이전 생성 요청이 반영되었습니다.':'같은 ID의 링크가 요청과 다른 내용으로 존재합니다. 생성 성공으로 처리하지 않았습니다. 목록을 확인해 주세요.';
      pending=null;
    }
    if(editor){
      const link=data&&find(editor.id);
      if(!link){editor=null}
      else if(link.updatedAt!==editor.expectedUpdatedAt){editor=null;note='다른 변경이 반영되어 수정 창을 닫았습니다. 최신 내용을 확인해 주세요.'}
    }
    withFocus(()=>{renderHead();renderForm();renderEditor();renderList()});
  }

  function paint(slot){
    if(!slot)return;
    const rebuilt=!slot.querySelector('[data-manager-root]');
    if(rebuilt||host!==slot){
      host=slot;
      slot.innerHTML='<div data-manager-root><div data-manager-head></div><div data-manager-form></div><div data-manager-editor></div><div data-manager-list></div></div>';
      if(!wired.has(slot)){wired.add(slot);slot.addEventListener('click',click);slot.addEventListener('input',input);slot.addEventListener('change',change);slot.addEventListener('submit',submit)}
      const s=state();seen={data:s.data,loading:s.loading,error:s.error};
      renderAll();schedule();return;
    }
    const s=state();
    if(s.data!==seen.data||s.loading!==seen.loading||s.error!==seen.error){
      seen={data:s.data,loading:s.loading,error:s.error};renderAll();schedule();
    }else{renderHead();renderList();schedule()}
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
      if(result.error){setNote(result.error);renderForm();return}
      pending={body:{linkId:crypto.randomUUID(),...result.value}};
    }
    const run=generation,body=pending.body;
    busy=true;note='링크를 생성하고 있습니다.';renderAll();
    try{
      const result=await api.createIntakeLink(body);
      if(run!==generation)return;
      if(!validManagedLink(result?.link)||result.link.id.toLowerCase()!==body.linkId||result.link.enabled)
        throw Error('생성 결과를 확인하지 못했습니다. 같은 요청으로 결과를 다시 확인해 주세요.');
      if(!sameCreation(result.link,body)){
        pending=null;note='생성 결과가 요청과 일치하지 않아 성공으로 처리하지 않았습니다. 목록에서 확인해 주세요.';
      }else{
        pending=null;form={...form,name:''};
        note='링크를 생성했습니다. 비활성 상태이므로 목록에서 확인한 뒤 활성화해 주세요.';
      }
    }catch(error){
      if(run!==generation)return;
      if(DEFINITIVE.includes(error.code)){pending=null;note=errorMessages[error.code]||error.message}
      else{note=error.message||'생성 결과를 확인하지 못했습니다.';markStale()}
    }
    if(run!==generation)return;
    busy=false;
    await refresh(run);
  }

  async function refresh(run){
    try{await reload({quiet:true})}catch{}
    if(run===generation){
      // A failed reread is reported by the shared state; a confirmed save stays a success.
      if(state().data?.stale)note=(note||'')+' 목록을 다시 불러오지 못해 복사·열기를 잠시 막았습니다. 다시 조회해 주세요.';
      renderAll();
    }
  }

  async function patchLink(link,changes,done){
    if(busy||!canUse())return;
    const run=generation;busy=true;note='변경 내용을 저장하고 있습니다.';renderAll();
    try{
      const result=await api.updateIntakeLink({linkId:link.id,expectedUpdatedAt:link.updatedAt,...changes});
      if(run!==generation)return;
      const saved=result?.link;
      if(!validManagedLink(saved)||saved.id.toLowerCase()!==link.id||saved.updatedAt===link.updatedAt||saved.phase!==link.phase||
         saved.companyId!==link.companyId||saved.projectId!==link.projectId)throw Error('저장 결과를 확인하지 못했습니다. 목록을 다시 조회해 확인해 주세요.');
      editor=null;note=done;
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
    const link=editor&&find(editor.id);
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
    if(!url){renderList();return}
    const attempt=Symbol();copyAttempt=attempt;
    let copied=false;
    try{await navigator.clipboard.writeText(url);copied=true}catch{}
    const fresh=state().data,again=fresh&&find(id);
    if(copyAttempt!==attempt||!canUse()||!again||!publicIntakeUrl(fresh,again,nowOf(fresh)))return;
    setNote(copied?(again.phase==='post'?'사후진단 링크를 복사했습니다. 아직 활성화되지 않아 접수되지 않습니다.':'사전진단 링크를 복사했습니다.'):'자동 복사에 실패했습니다. URL을 선택해 직접 복사해 주세요.');
    if(!copied){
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
      if(!canUse()||!link||!publicIntakeUrl(data,link,nowOf(data))){event.preventDefault();renderList()}
      return;
    }
    const edit=target.closest('[data-intake-edit]');
    if(edit&&!busy&&canUse()){
      const link=find(edit.closest('[data-intake-link]')?.dataset.intakeLink);
      if(link){editor={id:link.id,expectedUpdatedAt:link.updatedAt,name:link.name,endMode:'keep',endDate:expiryToEndDate(link.expiresAt)||''};note='';renderAll();host.querySelector('[name="editName"]')?.focus()}
      return;
    }
    if(target.closest('[data-intake-edit-cancel]')){editor=null;note='';renderAll();return}
    const toggle=target.closest('[data-intake-toggle]');
    if(toggle&&!busy&&canUse()){
      const link=find(toggle.closest('[data-intake-link]')?.dataset.intakeLink);
      if(!link||link.phase==='post')return;
      const enable=toggle.dataset.intakeToggle==='enable';
      void patchLink(link,{enabled:enable},enable?'링크를 활성화했습니다.':'링크를 비활성화했습니다.');
    }
  }
  function input(event){
    const {name,value}=event.target;
    if(name==='editName'&&editor&&!busy)editor.name=value;
    else if(name==='editDate'&&editor&&!busy)editor.endDate=value;
    else if(locked())return;
    else if(name==='name')form.name=value;
    else if(name==='endDate')form.endDate=value;
  }
  function change(event){
    const {name,value}=event.target;
    if(name==='editEnd'){if(editor&&!busy){editor.endMode=value;renderEditor()}return}
    if(locked())return;
    if(name==='phase'){form.phase=value;if(value==='post'&&form.scope==='company')form.scope='public';renderForm()}
    else if(name==='scope'){form.scope=value;form.projectId='';if(value==='public')form.companyId='';renderForm()}
    else if(name==='companyId'){form.companyId=value;form.projectId='';renderForm()}
    else if(name==='projectId')form.projectId=value;
    else if(name==='endMode'){form.endMode=value;renderForm()}
  }
  function submit(event){
    event.preventDefault();
    if(event.target.matches('[data-intake-create]'))void createLink();
    else if(event.target.matches('[data-intake-edit-form]'))saveEditor();
  }

  function reset(){
    generation++;clearTimeout(timer);timer=null;
    busy=false;note='';form=blankForm();pending=null;editor=null;copyAttempt=null;host=null;
    seen={data:undefined,loading:undefined,error:undefined};
  }
  return {paint,reset,paintList:()=>{renderList();schedule()}};
}
