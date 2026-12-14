import {esc} from './fields.js';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const statusLabel={active:'활성',suspended:'비활성',deleted:'삭제'};
const validStatus=s=>Object.hasOwn(statusLabel,s);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
// Session memory only. No password in storage, URL, logs or list responses.
export function createAdminCounselors({api,canUse,onIssued}){
  let host=null,generation=0,busy=false,data=null,message='',issued=null,pending=null;
  let filter='current',history=null;
  const statusRetries=new Map(),reissueRetries=new Map();// a kept id means the last outcome is unknown: the same click re-checks the same request
  let form={name:'',loginId:''};
  function draw(){
    if(!host)return;
    const off=busy||pending?'disabled':'';
    host.innerHTML=`<h2>상담사 계정 관리</h2><label>계정 상태 <select class="in" data-counselor-filter ${busy?'disabled':''}>
      ${Object.entries({current:'현재 계정',...statusLabel}).map(([key,label])=>`<option value="${key}" ${key===filter?'selected':''}>${label}</option>`).join('')}
      </select></label><button class="btn ghost" type="button" data-counselor-load ${busy?'disabled':''}>상담사 목록 조회</button><p role="status">${esc(message)}</p>
      ${data?`<div class="scroll"><table class="t"><thead><tr><th>상담사 이름</th><th>로그인 아이디</th><th>계정 상태</th><th>관리</th></tr></thead><tbody>${data.counselors.map(c=>`<tr><td>${esc(c.name)}</td><td>${esc(c.loginId||'연결 확인 필요')}</td><td>${statusLabel[c.status]}</td><td>
        <button class="btn ghost sm" type="button" data-counselor-history="${esc(c.id)}" ${busy?'disabled':''}>변경 이력</button>
        ${data.lifecycleAvailable&&c.status==='active'?`<button class="btn ghost sm" type="button" data-counselor-reissue data-id="${esc(c.id)}" ${busy?'disabled':''}>${reissueRetries.has(c.id)?'재발급 결과 확인':'임시비밀번호 재발급'}</button>
        `:''}${data.lifecycleAvailable&&c.status!=='deleted'?`<button class="btn ghost sm" type="button" data-counselor-status="${c.status==='active'?'suspended':'active'}" data-id="${esc(c.id)}" ${busy?'disabled':''}>${c.status==='active'?'비활성화':'재활성화'}</button>
        <button class="btn ghost sm" type="button" data-counselor-status="deleted" data-id="${esc(c.id)}" ${busy?'disabled':''}>삭제</button>`:''}</td></tr>`).join('')||'<tr><td colspan="4">조건에 맞는 상담사가 없습니다.</td></tr>'}</tbody></table></div>`:''}
      ${history?`<section><h3>${esc(history.name)} · 최근 변경 이력 (최대 50건)</h3><ul>${history.rows.map(row=>`<li>${esc(new Date(row.changed_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}))} · ${statusLabel[row.before_status]} → ${statusLabel[row.after_status]}</li>`).join('')||'<li>변경 이력이 없습니다.</li>'}</ul></section>`:''}
      ${data?.registrationAvailable?`<form data-counselor-form><div class="row3"><div class="field"><label for="counselor-name">상담사 이름</label><input class="in" id="counselor-name" name="name" maxlength="100" required value="${esc(form.name)}" ${off}></div><div class="field"><label for="counselor-login">로그인 아이디</label><input class="in" id="counselor-login" name="loginId" minlength="6" maxlength="32" pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{5,31}" required value="${esc(form.loginId)}" ${off}><p class="hintline">영문·숫자·밑줄·하이픈 6~32자. 영문은 소문자로 저장합니다.</p></div></div><button class="btn" ${off}>상담사 계정 등록</button></form>`:data?'<p>상담사 계정 발급은 서버 설정과 DB 검증 후 사용할 수 있습니다.</p>':''}
      ${pending?`<p class="hintline">처리 결과 확인 전 다시 발급하지 마세요. 확인용 요청 ID: ${esc(pending)}</p>`:''}
      ${issued?`<section data-counselor-issued><h3>${issued.reissued?'임시 비밀번호 재발급 완료':'상담사 계정 발급 완료'}</h3><p>${esc(issued.name)} · 로그인 아이디: ${esc(issued.loginId)}</p><p>임시 비밀번호: <code>${esc(issued.temporaryPassword)}</code></p><p>안전한 경로로 전달하세요. 최초 로그인 시 비밀번호를 변경해야 합니다. 이 비밀번호는 다시 조회할 수 없습니다.</p>${issued.reissued?'<p>이전 비밀번호와 기존 로그인 세션은 더 이상 사용할 수 없습니다.</p>':'<p>내담자 관리의 관리 창에서 신규 상담사를 배정할 수 있습니다.</p>'}<button class="btn ghost" type="button" data-counselor-hide>비밀번호 숨기기</button></section>`:''}`;
  }
  const current=run=>run===generation&&canUse();
  async function readList(){
    const d=await api.adminCounselors(filter);
    if(!d||typeof d.registrationAvailable!=='boolean'||typeof d.lifecycleAvailable!=='boolean'||!Array.isArray(d.counselors)||
       !d.counselors.every(c=>uuid(c.id)&&typeof c.name==='string'&&(c.loginId===null||typeof c.loginId==='string')&&
        validStatus(c.status)&&date(c.updatedAt)&&(filter==='current'?c.status!=='deleted':c.status===filter))||
       new Set(d.counselors.map(c=>c.id)).size!==d.counselors.length)throw Error('상담사 목록 응답을 확인하지 못했습니다.');
    return d;
  }
  async function load(){
    if(busy||!canUse())return;const run=generation;busy=true;message='';data=null;history=null;draw();
    try{
      const d=await readList();
      if(current(run))data=d;
    }catch(e){if(current(run))message=e.message}finally{if(current(run)){busy=false;draw()}}
  }
  async function updateLists(run,success){
    const [list,directory]=await Promise.allSettled([readList(),Promise.resolve().then(()=>onIssued())]);
    if(!current(run))return;
    if(list.status==='fulfilled')data=list.value;
    message=list.status==='fulfilled'&&directory.status==='fulfilled'&&directory.value
      ?success+' 상담사 목록과 내담자 배정 후보를 갱신했습니다.'
      :success+' 목록 일부를 갱신하지 못했습니다. 해당 목록을 다시 조회해 주세요.';
  }
  async function submit(e){
    e.preventDefault();if(busy||pending||!data?.registrationAvailable||!canUse())return;
    const name=form.name.trim(),loginId=form.loginId.trim().toLowerCase();
    if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||!/^[a-z0-9][a-z0-9_-]{5,31}$/.test(loginId)){message='상담사 이름과 로그인 아이디를 확인해 주세요.';draw();return}
    const run=generation,requestId=crypto.randomUUID();pending=requestId;busy=true;issued=null;message='발급 중입니다.';draw();
    try{
      const d=await api.issueCounselor({name,loginId,requestId});
      if(!d||!uuid(d.counselorId)||d.loginId!==loginId||d.name!==name||typeof d.temporaryPassword!=='string'||d.temporaryPassword.length<12||d.temporaryPassword.length>128)throw Error('발급 응답을 확인하지 못했습니다.');
      if(!current(run))return;
      issued=d;pending=null;form={name:'',loginId:''};message='등록했습니다. 상담사 목록과 내담자 배정 후보를 갱신하고 있습니다.';draw();
      await updateLists(run,'등록했습니다.');
    }catch(e){
      if(!current(run))return;
      // Only explicit pre-Auth rejections permit another request. Network,
      // malformed responses and all unknown outcomes retain the reservation ID.
      if(['INVALID_REQUEST','LOGIN_ID_UNAVAILABLE','COUNSELOR_DELETED_LOGIN_ID','FORBIDDEN','COUNSELOR_NOT_CONFIGURED'].includes(e.code))pending=null;
      message=pending?'발급 결과가 불명확하거나 이미 요청되었습니다. 다시 발급하지 말고 요청 ID로 서버 기록을 확인하세요.':e.message;
    }finally{if(current(run)){busy=false;draw()}}
  }
  async function changeStatus(id,status){
    const c=data?.counselors.find(row=>row.id===id);
    if(busy||!canUse()||!data?.lifecycleAvailable||!c||c.status==='deleted'||c.status===status||!validStatus(status))return;
    const run=generation,key=JSON.stringify([id,status,c.updatedAt]);
    busy=true;message=status==='deleted'?'배정된 내담자를 확인하고 있습니다.':'계정 상태를 변경하고 있습니다.';draw();
    try{
      if(status==='deleted'){
        let count;
        try{count=await api.counselorAssignmentCount(id)}
        catch{throw Error('배정 인원을 확인하지 못했습니다. 다시 조회해 주세요.')}
        if(!current(run))return;
        if(count?.counselorId!==id||!Number.isSafeInteger(count.assignedCount)||count.assignedCount<0)throw Error('배정 인원을 확인하지 못했습니다. 다시 조회해 주세요.');
        const notice=count.assignedCount
          ? `해당 상담사에게 배정된 내담자가 ${count.assignedCount}명 있습니다.\n\n상담사 계정을 삭제하면 접근권한이 영구적으로 회수되며 기존 내담자 배정 및 상담·진단 이력은 유지됩니다. 삭제한 계정은 복구할 수 없으며 로그인 아이디도 재사용할 수 없습니다.\n\n업무 공백이 발생하지 않도록 내담자를 다른 상담사에게 재배정해 주세요.`
          : '현재 배정된 내담자가 없습니다.\n\n상담사 계정을 삭제하면 접근권한이 영구적으로 회수됩니다. 기존 이력은 유지되며 삭제한 계정은 복구할 수 없고 로그인 아이디도 재사용할 수 없습니다.';
        if(!window.confirm(notice+'\n\n상담사 계정을 삭제하시겠습니까?'))return;
      }
      const requestId=statusRetries.get(key)||crypto.randomUUID();
      statusRetries.set(key,requestId);
      const result=await api.changeCounselorStatus({counselorId:id,status,expectedUpdatedAt:c.updatedAt,requestId});
      if(!current(run))return;
      if(result?.requestId!==requestId||result.counselorId!==id||result.status!==status||!date(result.updatedAt))throw Error('변경 결과를 확인하지 못했습니다. 같은 변경을 다시 요청해 확인해 주세요.');
      statusRetries.delete(key);history=null;
      if(filter==='current'?status==='deleted':status!==filter)data.counselors=data.counselors.filter(row=>row.id!==id);
      else Object.assign(c,{status,updatedAt:result.updatedAt});
      await updateLists(run,'상담사 계정 상태를 변경했습니다.');
    }catch(error){
      if(!current(run))return;
      if(['COUNSELOR_STATUS_CONFLICT','COUNSELOR_STATUS_DENIED','FORBIDDEN','INVALID_REQUEST'].includes(error.code))statusRetries.delete(key);
      message=error.message;
    }finally{if(current(run)){busy=false;draw()}}
  }
  async function reissue(id){
    const c=data?.counselors.find(row=>row.id===id);
    if(busy||pending||!canUse()||!data?.lifecycleAvailable||!c||c.status!=='active')return;
    const resuming=reissueRetries.has(id);
    const notice=resuming
      ? '이전 재발급 요청의 결과를 확인합니다. 같은 요청이 이미 처리됐다면 비밀번호는 다시 표시되지 않습니다.'
      : `${c.name} 상담사의 임시 비밀번호를 재발급합니다.\n\n현재 비밀번호와 기존 로그인 세션은 즉시 사용할 수 없게 되고, 새 임시 비밀번호는 한 번만 표시됩니다. 상담사는 최초 로그인 때 비밀번호를 변경해야 합니다. 상담사 계정, 로그인 아이디, 내담자 배정과 이력은 유지됩니다.`;
    if(!window.confirm(notice+'\n\n계속하시겠습니까?'))return;
    const run=generation,requestId=reissueRetries.get(id)||crypto.randomUUID();
    reissueRetries.set(id,requestId);
    busy=true;issued=null;message='임시 비밀번호를 재발급하고 있습니다.';draw();
    try{
      const d=await api.reissueCounselorPassword({counselorId:id,requestId});
      if(!d||d.requestId!==requestId||d.counselorId!==id||typeof d.temporaryPassword!=='string'||d.temporaryPassword.length<12||d.temporaryPassword.length>128)throw Error('재발급 응답을 확인하지 못했습니다. 자동으로 반복하지 않습니다. 같은 버튼으로 같은 요청의 결과를 확인해 주세요.');
      if(!current(run))return;
      reissueRetries.delete(id);
      issued={name:c.name,loginId:c.loginId||'',temporaryPassword:d.temporaryPassword,reissued:true};message='임시 비밀번호를 재발급했습니다.';
    }catch(e){
      if(!current(run))return;
      // Only explicit rejections (nothing was changed) or an already processed id end the request. Network errors and
      // unknown outcomes keep the id; nothing is ever repeated automatically.
      if(['INVALID_REQUEST','FORBIDDEN','COUNSELOR_NOT_ACTIVE','COUNSELOR_LIFECYCLE_DISABLED','PASSWORD_REISSUE_ALREADY_PROCESSED'].includes(e.code))reissueRetries.delete(id);
      message=e.message;
    }finally{if(current(run)){busy=false;draw()}}
  }
  async function loadHistory(id){
    const c=data?.counselors.find(row=>row.id===id);
    if(busy||!canUse()||!c)return;
    const run=generation;busy=true;history=null;message='변경 이력을 불러오고 있습니다.';draw();
    try{
      const result=await api.counselorHistory(id);
      if(!current(run))return;
      if(result?.counselorId!==id||!Array.isArray(result.history)||result.history.length>50||
         !result.history.every(row=>validStatus(row.before_status)&&validStatus(row.after_status)&&date(row.changed_at)))throw Error('변경 이력 응답을 확인하지 못했습니다.');
      history={name:c.name,rows:result.history};message='';
    }catch(error){if(current(run))message=error.message}
    finally{if(current(run)){busy=false;draw()}}
  }
  function input(e){if(!busy&&!pending&&['name','loginId'].includes(e.target.name))form[e.target.name]=e.target.value}
  function click(e){
    if(e.target.closest('[data-counselor-load]'))load();
    if(e.target.closest('[data-counselor-hide]')){issued=null;draw()}
    const status=e.target.closest('[data-counselor-status]');if(status)void changeStatus(status.dataset.id,status.dataset.counselorStatus);
    const again=e.target.closest('[data-counselor-reissue]');if(again)void reissue(again.dataset.id);
    const event=e.target.closest('[data-counselor-history]');if(event)void loadHistory(event.dataset.counselorHistory);
  }
  function change(e){if(e.target.matches('[data-counselor-filter]')&&!busy){filter=e.target.value;void load()}}
  function unmount(){generation++;issued=null;if(host){host.removeEventListener('submit',submit);host.removeEventListener('input',input);host.removeEventListener('click',click);host.removeEventListener('change',change);host.innerHTML=''}host=null;busy=false}
  return {
    mount(el){if(!el||!canUse())return;host=el;host.addEventListener('submit',submit);host.addEventListener('input',input);host.addEventListener('click',click);host.addEventListener('change',change);draw()},
    unmount,
    reset(){unmount();data=null;issued=null;pending=null;message='';filter='current';history=null;statusRetries.clear();reissueRetries.clear();form={name:'',loginId:''}}
  };
}
