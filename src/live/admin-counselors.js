import {confirmModal} from './confirm-modal.js';
import {esc} from './fields.js';
import {FIELDS,MAX_ROWS,autoMap,generateLoginId,buildRows,checkFile,checkRows,columnLetter,existingOf,normalizeEmail,normalizePhone,ready,PHONE,EMAIL} from './counselor-excel.js';
import {READ_ERRORS,startRead} from './counselor-excel-reader.js';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const statusLabel={active:'활성',suspended:'비활성',deleted:'삭제'};
const validStatus=s=>Object.hasOwn(statusLabel,s);
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
// D6-06 password state shown per counselor (never the password itself).
const PASSWORD_STATES=['available','reissue-required','changed','inactive'];
const passwordLabel={available:'조회 가능','reissue-required':'임시 비밀번호 미보관',changed:'변경 완료(조회 불가)',inactive:'비활성(조회 불가)'};
const validPassword=v=>typeof v==='string'&&v.length>=12&&v.length<=128;
// Session memory only. No password in storage, URL, logs or list responses.
export function createAdminCounselors({api,canUse,onIssued}){
  let host=null,generation=0,busy=false,data=null,message='',issued=null,pending=null;
  let filter='current',history=null,tab='list';
  const statusRetries=new Map(),reissueRetries=new Map();// a kept id means the last outcome is unknown: the same click re-checks the same request
  let form={name:'',loginId:'',phone:'',email:''};
  let editing=null;          // basic-information edit of one existing counselor
  let bulk=null,results=[];  // Excel registration: preview state and the one-time passwords shown after issuing (memory only)
  let reader=null,fileSeq=0; // the running worker job and a counter that makes an older file choice stale as soon as a newer one starts
  let shown=null,revealSeq=0,revealing=null; // D6-06: the one temporary password on screen (memory only), a counter that makes older lookups stale, and the counselor being looked up
  let flight=null,left=null; // flight: the issue request on its way. left: that request when the screen was left before it ended (request id and login id only)
  // STEP 3: three tabs over the same state. Only the active panel is rendered; form values, the Excel preview and the issue results live in the
  // variables above, so switching tabs loses none of them. A switch drops the one shown temporary password and is blocked while a request is running.
  const TABS=[['list','계정 목록'],['single','개별 등록'],['bulk','엑셀 일괄등록']];
  function tabsHtml(){
    return '<nav class="admin-company-tabs" aria-label="상담사 계정 관리 탭">'+TABS.map(([id,label])=>'<button type="button" data-counselor-tab="'+id+'" aria-pressed="'+(tab===id)+'" '+(busy?'disabled':'')+'>'+label+'</button>').join('')+'</nav>';
  }
  function unavailableHtml(){
    return data?(data.registrationAvailable?'<p data-temp-unavailable>임시 비밀번호 보관 설정(서버 키·DB 객체)이 확인되지 않아 상담사 발급과 재발급을 사용할 수 없습니다. 관리자에게 문의해 주세요.</p>':'<p>상담사 계정 발급은 서버 설정과 DB 검증 후 사용할 수 있습니다.</p>'):'';
  }
  function panelHtml(){
    const ok=data?.registrationAvailable&&data.temporaryPasswordAvailable,off=busy||pending?'disabled':'';
    if(tab==='single')return ok?`<form data-counselor-form class="admin-settings-group"><h3>개별 계정 등록</h3><div class="row3"><div class="field"><label for="counselor-name">상담사 이름</label><input class="in" id="counselor-name" name="name" maxlength="100" required value="${esc(form.name)}" ${off}></div><div class="field"><label for="counselor-login">로그인 아이디</label><input class="in" id="counselor-login" name="loginId" minlength="6" maxlength="32" pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{5,31}" required value="${esc(form.loginId)}" ${off}><p class="hintline">영문·숫자·밑줄·하이픈 6~32자. 영문은 소문자로 저장합니다.</p><button class="btn ghost sm" type="button" data-counselor-genid ${off}>아이디 자동 생성</button></div></div><div class="row3"><div class="field"><label for="counselor-phone">연락처 (선택)</label><input class="in" id="counselor-phone" name="phone" maxlength="40" inputmode="tel" value="${esc(form.phone)}" ${off}></div><div class="field"><label for="counselor-email">이메일 (선택)</label><input class="in" id="counselor-email" name="email" maxlength="254" inputmode="email" value="${esc(form.email)}" ${off}><p class="hintline">연락용 실제 이메일입니다. 로그인에는 쓰이지 않습니다.</p></div></div><button class="btn" ${off}>상담사 계정 등록</button></form>${issued&&!issued.reissued?issuedHtml():''}`:unavailableHtml();
    if(tab==='bulk')return ok?bulkHtml()+resultsHtml():unavailableHtml();
    return `<div class="admin-form-toolbar"><label>계정 상태 <select class="in" data-counselor-filter ${busy?'disabled':''}>
      ${Object.entries({current:'현재 계정',...statusLabel}).map(([key,label])=>`<option value="${key}" ${key===filter?'selected':''}>${label}</option>`).join('')}
      </select></label><button class="btn ghost" type="button" data-counselor-load ${busy?'disabled':''}>새로고침</button></div>
      ${data?`<div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="상담사 계정 목록"><table class="t admin-counselor-table"><thead><tr><th>상담사 이름</th><th>로그인 아이디</th><th>연락처</th><th>이메일</th><th>계정 상태</th><th>임시 비밀번호</th><th>관리</th></tr></thead><tbody>${data.counselors.map(c=>`<tr><td>${esc(c.name)}</td><td>${esc(c.loginId||'연결 확인 필요')}</td><td>${esc(c.phone||'-')}</td><td>${esc(c.email||'-')}</td><td>${statusLabel[c.status]}</td><td>${passwordCell(c)}</td><td><div class="admin-counselor-actions"><div class="admin-counselor-row">
        ${data.registrationAvailable&&c.status!=='deleted'?`<button class="btn sm admin-counselor-edit" type="button" data-counselor-edit data-id="${esc(c.id)}" ${busy?'disabled':''}>정보 수정</button>`:''}
        <button class="btn ghost sm" type="button" data-counselor-history="${esc(c.id)}" ${busy?'disabled':''}>변경 이력</button>
        ${data.lifecycleAvailable&&data.temporaryPasswordAvailable&&c.status==='active'?`<button class="btn ghost sm" type="button" data-counselor-reissue data-id="${esc(c.id)}" ${busy?'disabled':''}>${reissueRetries.has(c.id)?'재발급 결과 확인':'임시비밀번호 재발급'}</button>
        `:''}</div>${data.lifecycleAvailable&&c.status!=='deleted'?`<div class="admin-counselor-row"><button class="btn ghost sm admin-counselor-warn" type="button" data-counselor-status="${c.status==='active'?'suspended':'active'}" data-id="${esc(c.id)}" ${busy?'disabled':''}>${c.status==='active'?'비활성화':'재활성화'}</button>
        <button class="btn ghost sm admin-counselor-danger" type="button" data-counselor-status="deleted" data-id="${esc(c.id)}" ${busy?'disabled':''}>삭제</button></div>`:''}</div></td></tr>`).join('')||'<tr><td colspan="7">조건에 맞는 상담사가 없습니다.</td></tr>'}</tbody></table></div>`:''}
      ${issued?.reissued?issuedHtml():''}`;
  }
  function issuedHtml(){
    return `<section data-counselor-issued><h3>${issued.reissued?'임시 비밀번호 재발급 완료':'상담사 계정 발급 완료'}</h3><p>${esc(issued.name)} · 로그인 아이디: ${esc(issued.loginId)}</p><p>${issued.passwordState==='available'?'임시 비밀번호는 발급 결과에 표시하지 않습니다. 필요할 때 아래 버튼으로 조회하세요. 상담사가 직접 비밀번호를 변경하면 더 이상 조회할 수 없습니다.':'임시 비밀번호를 보관하지 못했습니다(임시 비밀번호 미보관). 상담사에게 전달할 비밀번호가 필요하면 상담사 목록에서 임시 비밀번호를 재발급해 주세요.'}</p>${issued.reissued?'<p>이전 비밀번호와 기존 로그인 세션은 더 이상 사용할 수 없습니다.</p>':'<p>진단 결과 관리의 관리 창에서 신규 상담사를 배정할 수 있습니다.</p>'}${issued.passwordState==='available'?`<button class="btn ghost" type="button" data-temp-show data-id="${esc(issued.id)}" ${busy||revealing?'disabled':''}>임시 비밀번호 조회</button> `:''}<button class="btn ghost" type="button" data-counselor-hide>닫기</button></section>`;
  }
  function draw(){
    if(!host)return;
    host.innerHTML=`<h2>상담사 계정 관리</h2>${tabsHtml()}<p role="status">${esc(message)}</p>
      ${left?leftHtml():pending?`<p class="hintline">처리 결과 확인 전 다시 발급하지 마세요. 확인용 요청 ID: ${esc(pending)}</p>`:''}
      <div data-counselor-panel="${tab}">${panelHtml()}</div>`;
    syncModal();
  }
  // Detail work areas (change history, basic-information edit, one temporary password) are shown in ONE <dialog> kept in document.body,
  // never under the table. The state variables (history, editing, shown) are unchanged; the dialog only displays them.
  let dlg=null,dlgKind=null,opener='';
  const historyHtml=()=>'<section data-counselor-history-view><h3 id="counselor-modal-title">'+esc(history.name)+' · 최근 변경 이력 (최대 50건)</h3><div class="counselor-modal-scroll"><table class="t counselor-history-table"><thead><tr><th>변경 일시</th><th>변경 내용</th></tr></thead><tbody>'
    +(history.rows.map(row=>'<tr><td>'+esc(new Date(row.changed_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}))+'</td><td>'+statusLabel[row.before_status]+' → '+statusLabel[row.after_status]+'</td></tr>').join('')||'<tr><td colspan="2">변경 이력이 없습니다.</td></tr>')
    +'</tbody></table></div><div class="counselor-modal-actions"><button class="btn ghost" type="button" data-counselor-history-close>닫기</button></div></section>';
  const wantKind=()=>shown?'password':editing?'edit':history?'history':null;
  const modalHtml=kind=>'<button class="counselor-modal-x" type="button" data-counselor-modal-close aria-label="창 닫기" '+(kind==='edit'&&(busy||pending)?'disabled':'')+'>×</button>'+(kind==='password'?shownHtml():kind==='edit'?editHtml():historyHtml());
  function closeDialog(){if(!dlg)return;const d=dlg;dlg=null;dlgKind=null;if(d.open)d.close();d.remove()}
  function dismiss(kind){   // the one way every close path (button, Escape) ends: state first, then redraw and focus back to the opener
    if(kind==='edit'){if(busy||pending||!editing)return false;editing=null}
    else if(kind==='password'){if(!shown)return false;dropShown();message='임시 비밀번호를 숨겼습니다.'}
    else if(kind==='history'){if(!history)return false;history=null}
    else return false;
    draw();
    if(opener&&host)host.querySelector(opener)?.focus();
    return true;
  }
  function paintMessage(){
    for(const el of [host?.querySelector('[role="status"]'),dlg?.querySelector('[data-counselor-modal-message]')])if(el)el.textContent=message;
  }
  function syncModal(){
    const kind=host?wantKind():null;
    if(!kind){closeDialog();return}
    if(dlg&&dlgKind!==kind)closeDialog();
    if(dlg){      // same kind redrawn (busy, message): refresh the content and keep the focused field
      const keep=dlg.contains(document.activeElement)?document.activeElement.id:'';
      dlg.innerHTML=modalHtml(kind);
      if(keep){dlg.querySelector('#'+keep)?.focus();if(!dlg.contains(document.activeElement))dlg.querySelector('button,input')?.focus()}
      return;
    }
    const d=document.createElement('dialog');dlg=d;dlgKind=kind;
    d.className='counselor-modal';d.dataset.counselorModal=kind;d.setAttribute('aria-labelledby','counselor-modal-title');
    d.innerHTML=modalHtml(kind);
    d.addEventListener('cancel',e=>{e.preventDefault();if(d===dlg)dismiss(dlgKind)});
    d.addEventListener('close',()=>{if(d!==dlg)return;if(!dismiss(dlgKind)&&!d.open)try{d.showModal()}catch{}});   // a close that skipped the cancel event
    d.addEventListener('submit',submit);d.addEventListener('input',input);d.addEventListener('click',click);
    document.body.append(d);d.showModal();
    (d.querySelector('input:not([disabled])')||d.querySelector('button'))?.focus();
  }
  function passwordCell(c){
    if(!data?.temporaryPasswordAvailable||!c.passwordState)return '-';
    const open=c.passwordState==='available'&&c.status==='active';
    return esc(passwordLabel[c.passwordState])+(open?' <button class="btn ghost sm" type="button" data-temp-show data-id="'+esc(c.id)+'" '+(busy||revealing?'disabled':'')+'>조회</button>':'');
  }
  function shownHtml(){
    if(!shown)return '';
    return '<section data-temp-password aria-label="임시 비밀번호"><h3 id="counselor-modal-title">'+esc(shown.name)+' · 임시 비밀번호</h3><p>로그인 아이디: '+esc(shown.loginId)+'</p><p>임시 비밀번호: <code>'+esc(shown.password)+'</code></p>'
      +'<p>안전한 경로로 전달하세요. 상담사가 직접 비밀번호를 변경하면 더 이상 조회할 수 없고, 조회 기록(누가·언제)이 남습니다. 한 번에 한 명의 비밀번호만 표시하며 화면을 벗어나면 지워집니다.</p>'
      +'<p role="status" data-counselor-modal-message class="hintline">'+esc(message)+'</p><div class="counselor-modal-actions"><button class="btn ghost" type="button" data-temp-copy>복사</button> <button class="btn ghost" type="button" data-temp-hide>비밀번호 숨기기</button></div></section>';
  }
  function leftHtml(){
    const text={
      waiting:'발급 요청을 보낸 상태에서 화면을 벗어났습니다. 서버 응답을 기다리는 중이며, 응답이 도착해도 임시 비밀번호는 표시하지 않습니다.',
      created:'화면을 벗어난 사이 이 계정이 만들어졌습니다. 보안상 임시 비밀번호를 남기지 않았으므로 상담사 목록에서 해당 계정의 임시비밀번호 재발급을 사용하세요.',
      unclear:'화면을 벗어난 사이 보낸 발급 요청의 결과를 확인하지 못했습니다. 다시 발급하지 말고 상담사 목록에 아래 로그인 아이디가 있는지 확인하세요.'
    }[left.state];
    return '<div data-counselor-left role="status"><p>'+esc(text)+'</p><p class="hintline">확인용 요청 ID: '+esc(left.requestId)+' · 로그인 아이디: '+esc(left.loginId)+'</p>'
      +(left.state==='waiting'?'':'<button class="btn ghost" type="button" data-left-ack>확인했습니다</button>')+'</div>';
  }
  const stateLabel={idle:'발급 대기',running:'발급 중',done:'발급 완료',failed:'발급 실패',unknown:'결과 불명확'};
  function editHtml(){
    const off=busy||pending?'disabled':'';
    return '<form data-counselor-edit-form class="counselor-modal-form"><h3 id="counselor-modal-title">기본정보 수정</h3><div class="counselor-modal-fields"><div class="field"><label for="edit-name">이름</label><input class="in" id="edit-name" name="editName" maxlength="100" required value="'+esc(editing.name)+'" '+off+'></div>'
      +'<div class="field"><label for="edit-phone">연락처</label><input class="in" id="edit-phone" name="editPhone" maxlength="40" value="'+esc(editing.phone)+'" '+off+'></div>'
      +'<div class="field"><label for="edit-email">이메일</label><input class="in" id="edit-email" name="editEmail" maxlength="254" value="'+esc(editing.email)+'" '+off+'></div></div>'
      +'<p class="hintline">로그인 아이디와 계정 상태는 여기서 바꾸지 않습니다. 비우면 저장된 연락처·이메일이 지워집니다.</p><p role="alert" data-counselor-modal-message class="hintline">'+esc(message)+'</p><div class="counselor-modal-actions"><button class="btn" '+off+'>저장</button> <button class="btn ghost" type="button" data-counselor-edit-cancel '+off+'>취소</button></div></form>';
  }
  function rowStatusHtml(r){
    const lines=[];
    lines.push('<strong>'+(r.state==='idle'?(r.error?'발급 실패 · 수정 후 다시 시도':r.include?(ready(r)?'발급 대기':(r.errors?.length?'수정 필요':'확인 필요')):'제외'):stateLabel[r.state])+'</strong>');
    for(const m of r.errors||[])lines.push('<span data-bulk-issue="error">'+esc(m)+'</span>');
    for(const m of r.warnings||[])lines.push('<span data-bulk-issue="warning">'+esc(m)+'</span>');
    if(r.error)lines.push('<span data-bulk-issue="error">'+esc(r.error)+'</span>');
    if(r.warnings?.length&&r.state==='idle'&&r.include)lines.push('<label><input type="checkbox" data-bulk-confirm data-id="'+r.id+'" '+(r.confirmed?'checked':'')+' '+(busy||pending?'disabled':'')+'> 확인했습니다</label>');
    return lines.join('<br>');
  }
  function bulkHtml(){
    if(!data?.registrationAvailable)return '';
    const off=busy||pending?'disabled':'';
    let h='<div data-counselor-bulk class="admin-settings-group"><h3>엑셀 일괄등록</h3><p class="hintline">.xlsx 파일(최대 '+MAX_ROWS+'명·1MB)을 이 브라우저에서만 읽습니다. 파일은 서버로 보내거나 저장하지 않으며, 확인한 행만 개인정보와 함께 한 명씩 등록합니다. 임시 비밀번호는 발급 결과에 표시하지 않고 조회 버튼으로만 확인합니다. 이름은 필수, 연락처·이메일은 선택입니다.</p>'
      +'<label>엑셀 파일 <input type="file" accept=".xlsx" data-bulk-file '+off+'></label>';
    if(bulk?.error)h+='<p role="alert" data-bulk-error>'+esc(bulk.error)+'</p>';
    if(bulk?.reading)h+='<p>파일을 읽고 있습니다. <button class="btn ghost sm" type="button" data-bulk-cancel>읽기 취소</button></p>';
    if(bulk?.sheets){
      const s=bulk.sheets[bulk.sheetIndex],head=bulk.hasHeader?(s.data[0]||[]):[],cols=Math.max(0,...s.data.slice(0,50).map(r=>r.length));
      const opts=sel=>'<option value="-1">(사용 안 함)</option>'+Array.from({length:cols},(_,i)=>'<option value="'+i+'" '+(sel===i?'selected':'')+'>'+columnLetter(i)+'열'+(bulk.hasHeader&&head[i]!=null&&head[i]!==''?' · '+esc(String(head[i]).slice(0,30)):'')+'</option>').join('');
      const lock=bulk.rows.some(r=>r.state!=='idle')||busy||pending?'disabled':'';
      h+='<div class="row3"><div class="field"><label>시트 <select class="in" data-bulk-sheet '+lock+'>'+bulk.sheets.map((x,i)=>'<option value="'+i+'" '+(i===bulk.sheetIndex?'selected':'')+' '+(x.problem?'disabled':'')+'>'+esc(x.name)+(x.problem?' (사용 불가)':'')+'</option>').join('')+'</select></label></div>'
        +'<div class="field"><label><input type="checkbox" data-bulk-header '+(bulk.hasHeader?'checked':'')+' '+lock+'> 첫 행은 제목 행입니다</label></div></div><div class="row3">'
        +FIELDS.map(fd=>'<div class="field"><label>'+esc(fd.label)+(fd.required?' (필수)':' (선택)')+' <select class="in" data-bulk-map="'+fd.key+'" '+lock+'>'+opts(bulk.mapping[fd.key])+'</select></label></div>').join('')+'</div>';
    }
    if(bulk?.rows?.length){
      const ok=bulk.rows.filter(ready).length,bad=bulk.rows.filter(r=>r.include&&r.state==='idle'&&r.errors?.length).length,
        need=bulk.rows.filter(r=>r.include&&r.state==='idle'&&!r.errors?.length&&r.warnings?.length&&!r.confirmed).length,skipped=bulk.rows.filter(r=>!r.include).length;
      h+='<p data-bulk-summary>'+bulkSummary(ok,bad,need,skipped)+'</p><div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="엑셀 등록 미리보기"><table class="t" data-bulk-table><thead><tr><th>포함</th><th>줄</th><th>이름</th><th>연락처</th><th>이메일</th><th>로그인 아이디(자동 생성)</th><th>상태</th></tr></thead><tbody>'
        +bulk.rows.map(r=>{const locked=r.state!=='idle'||busy||pending?'disabled':'';
          return '<tr data-bulk-row="'+r.id+'"><td><input type="checkbox" data-bulk-include data-id="'+r.id+'" '+(r.include?'checked':'')+' '+locked+' aria-label="'+r.line+'행 포함"></td><td>'+r.line+'</td>'
            +['name','phone','email','loginId'].map(k=>'<td><input class="in" data-bulk-field="'+k+'" data-id="'+r.id+'" value="'+esc(r[k])+'" maxlength="'+(k==='email'?254:k==='loginId'?32:100)+'" aria-label="'+r.line+'행 '+({name:'이름',phone:'연락처',email:'이메일',loginId:'로그인 아이디'})[k]+'" '+locked+'>'+(k==='loginId'&&r.state==='idle'?'<button class="btn ghost sm" type="button" data-bulk-regen data-id="'+r.id+'" '+locked+'>다시 생성</button>':'')+'</td>').join('')
            +'<td data-bulk-status="'+r.id+'">'+rowStatusHtml(r)+'</td></tr>'}).join('')
        +'</tbody></table></div><button class="btn" type="button" data-bulk-run '+(ok&&!off?'':'disabled')+'>확인한 '+ok+'명 등록·계정 발급</button> <button class="btn ghost" type="button" data-bulk-reset '+(busy?'disabled':'')+'>미리보기 닫기</button>';
    }
    return h+'</div>';
  }
  const bulkSummary=(ok,bad,need,skipped)=>'발급 가능 '+ok+'명 · 수정 필요 '+bad+'명 · 확인 필요 '+need+'명 · 제외 '+skipped+'명';
  function resultsHtml(){
    if(!results.length)return '';
    return '<div data-bulk-results class="admin-settings-group"><h3>일괄 발급 결과</h3><div class="scroll admin-table-scroll"><table class="t"><thead><tr><th>상담사 이름</th><th>로그인 아이디</th><th>임시 비밀번호</th></tr></thead><tbody>'
      +results.map(r=>'<tr><td>'+esc(r.name)+'</td><td>'+esc(r.loginId)+'</td><td>'+esc(passwordLabel[r.passwordState]||'임시 비밀번호 미보관')+(r.passwordState==='available'?' <button class="btn ghost sm" type="button" data-temp-show data-id="'+esc(r.id)+'" '+(busy||revealing?'disabled':'')+'>조회</button>':'')+'</td></tr>').join('')
      +'</tbody></table></div><p>임시 비밀번호는 결과에 표시하지 않습니다. 조회 버튼을 누른 한 명만 화면에 표시하며, 안전한 경로로 전달하세요. 상담사가 직접 비밀번호를 변경하면 더 이상 조회할 수 없습니다. 파일로 내보내거나 저장하지 않습니다. 보관하지 못한 계정(임시 비밀번호 미보관)은 상담사에게 전달할 비밀번호가 필요할 때 상담사 목록에서 임시 비밀번호를 재발급하세요.</p><button class="btn ghost" type="button" data-bulk-hide>결과 닫기</button></div>';
  }
  const existing=()=>existingOf(data?.counselors||[]);
  function recheck(){if(bulk?.rows)checkRows(bulk.rows,existing())}
  function rebuild(){
    const s=bulk.sheets[bulk.sheetIndex];bulk.error='';bulk.rows=[];
    if(bulk.mapping.name<0){bulk.error='이름 열을 지정해 주세요.';return}
    const rows=buildRows(s.data,bulk.mapping,bulk.hasHeader,s.marks);
    if(!rows.length){bulk.error='등록할 행이 없습니다. 열 지정과 제목 행 설정을 확인해 주세요.';return}
    if(rows.length>MAX_ROWS){bulk.error='한 번에 최대 '+MAX_ROWS+'명까지 등록할 수 있습니다(현재 '+rows.length+'명). 파일을 나누어 주세요.';return}
    bulk.rows=rows;recheck();
  }
  function refreshBulk(){      // in place, so typing never loses the cursor
    if(!host||!bulk?.rows)return;recheck();
    for(const r of bulk.rows){const cell=host.querySelector('[data-bulk-status="'+r.id+'"]');if(cell)cell.innerHTML=rowStatusHtml(r)}
    const ok=bulk.rows.filter(ready).length,bad=bulk.rows.filter(r=>r.include&&r.state==='idle'&&r.errors?.length).length,
      need=bulk.rows.filter(r=>r.include&&r.state==='idle'&&!r.errors?.length&&r.warnings?.length&&!r.confirmed).length,skipped=bulk.rows.filter(r=>!r.include).length;
    const sum=host.querySelector('[data-bulk-summary]');if(sum)sum.textContent=bulkSummary(ok,bad,need,skipped);
    const run=host.querySelector('[data-bulk-run]');if(run){run.disabled=!ok||busy||!!pending;run.textContent='확인한 '+ok+'명 등록·계정 발급'}
  }
  function stopReader(){if(reader){reader.cancel();reader=null}}
  async function pickFile(file){
    if(busy||pending||!data?.registrationAvailable||!canUse())return;
    stopReader();                                   // a newer choice replaces the older one: its worker is terminated, its answer is ignored
    const run=generation,seq=++fileSeq,live=()=>seq===fileSeq&&current(run);
    bulk={error:'',reading:false};
    const problem=await checkFile(file);
    if(!live())return;
    if(problem){bulk={error:problem};draw();return}
    bulk={reading:true};draw();
    let buffer;
    try{buffer=await file.arrayBuffer()}catch{if(live()){bulk={error:READ_ERRORS.parse};draw()}return}
    if(!live())return;
    // The parser runs in a Web Worker (counselor-excel-worker.js) that checks decompressed size, rows and columns first and can be
    // terminated at any time. The file never leaves this browser; only parsed cell values come back.
    const job=startRead(buffer);reader=job;
    try{
      const sheets=await job.promise;
      if(reader===job)reader=null;
      if(!live())return;
      const index=sheets.findIndex(x=>!x.problem&&x.data.some(r=>r.some(c=>c!==null&&c!=='')));
      if(index<0){bulk={error:sheets.some(x=>x.problem)?sheets.find(x=>x.problem).problem:'읽을 수 있는 데이터가 없는 파일입니다.'};draw();return}
      bulk={fileName:file.name,sheets,sheetIndex:index,hasHeader:true,mapping:autoMap(sheets[index].data[0]||[]),rows:[],error:''};rebuild();draw();
    }catch(e){
      if(reader===job)reader=null;
      if(!live()||e?.code==='cancelled')return;
      bulk={error:READ_ERRORS[e?.code]||READ_ERRORS.parse};draw();
    }
  }
  // An issue request is "in flight" from the moment it is sent. If the screen is left meanwhile, only its request id and login id are
  // kept (no name, contact data or password) so the administrator can check the result without risking a second account.
  const sent=(requestId,loginId)=>flight={requestId,loginId,settled:false};
  function landed(f,outcome){          // outcome: 'created' | 'refused' (definitely nothing created) | 'unclear'
    if(f.settled)return;f.settled=true;if(flight===f)flight=null;
    if(left&&left.requestId===f.requestId){if(outcome==='refused'){left=null;pending=null}else left.state=outcome;if(host)draw()}
  }
  const refused=e=>!e.unknown&&['INVALID_REQUEST','LOGIN_ID_UNAVAILABLE','COUNSELOR_DELETED_LOGIN_ID','FORBIDDEN','COUNSELOR_NOT_CONFIGURED','TEMP_PASSWORD_NOT_CONFIGURED'].includes(e.code);
  function resolveLeft(){if(left&&left.state!=='created'&&data?.counselors.some(c=>c.loginId===left.loginId))left.state='created'}
  async function runBulk(){
    if(busy||pending||!bulk?.rows?.length||!data?.registrationAvailable||!canUse())return;
    recheck();const todo=bulk.rows.filter(ready);
    if(!todo.length){draw();return}
    const askRun=generation;
    if(!await confirmModal({title:'상담사 일괄 등록',tone:'caution',confirmLabel:'계속',message:todo.length+'명의 상담사 개인정보를 등록하고 계정을 발급합니다.\n\n한 명씩 차례로 처리하며, 결과가 불명확한 행이 생기면 즉시 중단하고 자동으로 다시 발급하지 않습니다. 임시 비밀번호는 발급 결과에 자동으로 표시되지 않고, 조회 버튼을 눌렀을 때만 표시됩니다.\n\n계속하시겠습니까?'}))return;
    // Anything may have changed while the modal was open (screen left, logout, another run): then nothing is issued.
    if(!current(askRun)||busy||pending||!bulk?.rows?.length||!data?.registrationAvailable||!canUse())return;
    dropShown();const run=generation;busy=true;issued=null;message='일괄 발급 중입니다.';let created=0,stopped='';draw();
    try{
      for(const r of todo){
        if(!current(run))return;
        r.state='running';r.error='';r.requestId??=crypto.randomUUID();message='일괄 발급 중입니다. ('+(todo.indexOf(r)+1)+'/'+todo.length+')';draw();
        const body={name:r.name,loginId:r.loginId,requestId:r.requestId};
        if(r.phone)body.phone=r.phone;if(r.email)body.email=r.email;
        const f=sent(r.requestId,r.loginId);
        try{
          const d=await api.issueCounselor(body);
          if(!d||!uuid(d.counselorId)||d.loginId!==r.loginId||d.name!==r.name||d.contactSaved!==!!(r.phone||r.email)||!['available','reissue-required'].includes(d.passwordState))throw Object.assign(Error('발급 응답을 확인하지 못했습니다.'),{unknown:true});
          landed(f,'created');
          if(!current(run))return;     // the screen was left: issuing stops here
          r.state='done';created++;results.push({id:d.counselorId,name:r.name,loginId:r.loginId,passwordState:d.passwordState});
        }catch(e){
          landed(f,refused(e)?'refused':'unclear');
          if(!current(run))return;
          // Only explicit pre-Auth refusals are definite. Everything else may have created the account: stop at once, keep the
          // request id, and never repeat, delete or re-register automatically.
          if(!e.unknown&&['INVALID_REQUEST','LOGIN_ID_UNAVAILABLE','COUNSELOR_DELETED_LOGIN_ID'].includes(e.code)){r.state='idle';r.requestId=null;r.error=e.message;r.confirmed=false;continue}
          if(!e.unknown&&['FORBIDDEN','COUNSELOR_NOT_CONFIGURED','TEMP_PASSWORD_NOT_CONFIGURED'].includes(e.code)){r.state='idle';r.requestId=null;r.error=e.message;stopped='권한 또는 서버 설정 때문에 발급을 중단했습니다. 남은 행은 처리하지 않았습니다.';break}
          r.state='unknown';pending=r.requestId;stopped='한 행의 결과가 불명확해 일괄 발급을 중단했습니다. 다시 발급하지 말고 새로고침한 뒤 상담사 목록과 서버 기록으로 해당 행을 확인하세요. 남은 행은 처리하지 않았습니다. (확인용 요청 ID: '+r.requestId+')';break;
        }
      }
      if(!current(run))return;
      message=(created?created+'명을 등록했습니다. ':'')+stopped;
      if(created){message+=' 상담사 목록과 내담자 배정 후보를 갱신하고 있습니다.';draw();await updateLists(run,created+'명을 등록했습니다.'+(stopped?' '+stopped:''))}
    }finally{if(current(run)){busy=false;recheck();draw()}}
  }
  function startEdit(id){
    const c=data?.counselors.find(row=>row.id===id);
    if(busy||pending||!canUse()||!data?.registrationAvailable||!c||c.status==='deleted')return;
    editing={id,name:c.name,phone:c.phone||'',email:c.email||'',expected:{name:c.name,phone:c.phone,email:c.email}};issued=null;message='';draw();
  }
  async function saveEdit(e){
    e.preventDefault();
    if(busy||pending||!editing||!data?.registrationAvailable||!canUse())return;
    const name=editing.name.trim(),phone=normalizePhone(editing.phone),email=normalizeEmail(editing.email);
    if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||(phone&&!PHONE.test(phone))||(email&&(email.length>254||!EMAIL.test(email)))){message='이름·연락처·이메일을 확인해 주세요.';draw();return}
    dropShown();const run=generation,{id,expected}=editing;busy=true;message='저장하고 있습니다.';draw();
    try{
      const d=await api.updateCounselorProfile({counselorId:id,name,phone:phone||null,email:email||null,expected});
      if(!d||d.counselorId!==id||d.name!==name||d.phone!==(phone||null)||d.email!==(email||null))throw Error('수정 결과를 확인하지 못했습니다. 목록을 다시 조회해 저장된 값을 확인해 주세요.');
      if(!current(run))return;
      editing=null;message='수정했습니다. 상담사 목록과 내담자 배정 후보를 갱신하고 있습니다.';draw();
      await updateLists(run,'수정했습니다.');
    }catch(error){
      if(!current(run))return;
      // A conflict or an unclear partial save closes the form; the list is read again so the administrator sees what is stored.
      if(['COUNSELOR_UPDATE_CONFLICT','COUNSELOR_UPDATE_UNCONFIRMED','COUNSELOR_NOT_EDITABLE','FORBIDDEN'].includes(error.code)){
        editing=null;try{data=await readList()}catch{}
        if(!current(run))return;
      }
      message=error.message;
    }finally{if(current(run)){busy=false;draw()}}
  }
  const current=run=>run===generation&&canUse();
  async function readList(){
    const d=await api.adminCounselors(filter);
    if(!d||typeof d.registrationAvailable!=='boolean'||typeof d.lifecycleAvailable!=='boolean'||typeof d.temporaryPasswordAvailable!=='boolean'||!Array.isArray(d.counselors)||
       !d.counselors.every(c=>uuid(c.id)&&typeof c.name==='string'&&(c.loginId===null||typeof c.loginId==='string')&&(c.phone===null||typeof c.phone==='string')&&(c.email===null||typeof c.email==='string')&&
        validStatus(c.status)&&date(c.updatedAt)&&(c.passwordState===null||PASSWORD_STATES.includes(c.passwordState))&&(filter==='current'?c.status!=='deleted':c.status===filter))||
       new Set(d.counselors.map(c=>c.id)).size!==d.counselors.length)throw Error('상담사 목록 응답을 확인하지 못했습니다.');
    return d;
  }
  async function load(){
    if(busy||!canUse())return;dropShown();const run=generation;busy=true;message='';data=null;history=null;draw();
    try{
      const d=await readList();
      if(current(run)){data=d;resolveLeft();if(bulk?.rows)recheck()}
    }catch(e){if(current(run))message=e.message}finally{if(current(run)){busy=false;draw()}}
  }
  async function updateLists(run,success){
    const [list,directory]=await Promise.allSettled([readList(),Promise.resolve().then(()=>onIssued())]);
    if(!current(run))return;
    if(list.status==='fulfilled'){data=list.value;resolveLeft()}
    message=list.status==='fulfilled'&&directory.status==='fulfilled'&&directory.value
      ?success+' 상담사 목록과 내담자 배정 후보를 갱신했습니다.'
      :success+' 목록 일부를 갱신하지 못했습니다. 해당 목록을 다시 조회해 주세요.';
  }
  async function submit(e){
    if(e.target.matches('[data-counselor-edit-form]'))return saveEdit(e);
    e.preventDefault();if(busy||pending||!data?.registrationAvailable||!canUse())return;
    const name=form.name.trim(),loginId=form.loginId.trim().toLowerCase(),phone=normalizePhone(form.phone),email=normalizeEmail(form.email);
    if(!name||name.length>100||/[\u0000-\u001f\u007f]/.test(name)||!/^[a-z0-9][a-z0-9_-]{5,31}$/.test(loginId)||(phone&&!PHONE.test(phone))||(email&&(email.length>254||!EMAIL.test(email)))){message='상담사 이름·로그인 아이디·연락처·이메일을 확인해 주세요.';draw();return}
    dropShown();const run=generation,requestId=crypto.randomUUID(),f=sent(requestId,loginId);pending=requestId;busy=true;issued=null;message='발급 중입니다.';draw();
    try{
      const body={name,loginId,requestId};if(phone)body.phone=phone;if(email)body.email=email;
      const d=await api.issueCounselor(body);
      if(!d||!uuid(d.counselorId)||d.loginId!==loginId||d.name!==name||d.contactSaved!==!!(phone||email)||!['available','reissue-required'].includes(d.passwordState))throw Error('발급 응답을 확인하지 못했습니다.');
      landed(f,'created');
      if(!current(run))return;
      issued={id:d.counselorId,name:d.name,loginId:d.loginId,passwordState:d.passwordState};pending=null;form={name:'',loginId:'',phone:'',email:''};message='등록했습니다. 상담사 목록과 내담자 배정 후보를 갱신하고 있습니다.';draw();
      await updateLists(run,'등록했습니다.');
    }catch(e){
      landed(f,refused(e)?'refused':'unclear');
      if(!current(run))return;
      // Only explicit pre-Auth rejections permit another request. Network,
      // malformed responses and all unknown outcomes retain the reservation ID.
      if(['INVALID_REQUEST','LOGIN_ID_UNAVAILABLE','COUNSELOR_DELETED_LOGIN_ID','FORBIDDEN','COUNSELOR_NOT_CONFIGURED','TEMP_PASSWORD_NOT_CONFIGURED'].includes(e.code))pending=null;
      message=pending?'발급 결과가 불명확하거나 이미 요청되었습니다. 다시 발급하지 말고 요청 ID로 서버 기록을 확인하세요.':e.message;
    }finally{if(current(run)){busy=false;draw()}}
  }
  async function changeStatus(id,status){
    const c=data?.counselors.find(row=>row.id===id);
    if(busy||!canUse()||!data?.lifecycleAvailable||!c||c.status==='deleted'||c.status===status||!validStatus(status))return;
    dropShown();const run=generation,key=JSON.stringify([id,status,c.updatedAt]);
    busy=true;message=status==='deleted'?'배정된 내담자를 확인하고 있습니다.':'계정 상태를 변경하고 있습니다.';draw();
    try{
      if(status==='deleted'){
        let count;
        try{count=await api.counselorAssignmentCount(id)}
        catch{throw Error('배정 인원을 확인하지 못했습니다. 다시 조회해 주세요.')}
        if(!current(run))return;
        if(count?.counselorId!==id||!Number.isSafeInteger(count.assignedCount)||count.assignedCount<0)throw Error('배정 인원을 확인하지 못했습니다. 다시 조회해 주세요.');
        const notice=count.assignedCount
          ? `해당 상담사에게 배정된 내담자가 ${count.assignedCount}명 있습니다.\n\n상담사 계정을 삭제하면 접근권한이 영구적으로 회수되며 기존 내담자 배정 및 상담·진단 이력은 유지됩니다. 삭제한 계정은 복구할 수 없으며 로그인 아이디도 재사용할 수 없습니다.\n\n업무 공백이 발생하지 않도록 내담자를 다른 상담사에게 재배정해 주세요. 자동으로 이관되지 않습니다.\n재배정 방법: 진단 결과 관리 목록의 '담당 상담사' 필터에서 이 상담사를 선택 → 내담자 상세에서 새 상담사를 고른 뒤 '상담사 저장'을 누릅니다.`
          : '현재 배정된 내담자가 없습니다.\n\n상담사 계정을 삭제하면 접근권한이 영구적으로 회수됩니다. 기존 이력은 유지되며 삭제한 계정은 복구할 수 없고 로그인 아이디도 재사용할 수 없습니다.';
        if(!await confirmModal({title:'상담사 계정 삭제',tone:'danger',confirmLabel:'삭제',message:notice+'\n\n상담사 계정을 삭제하시겠습니까?'})||!current(run))return;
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
  // D6-06: the password exists in this closure only while it is on screen. Anything that changes the account, the list or the screen drops it,
  // and a lookup that was still on its way is made stale so its answer is ignored.
  function dropShown(){revealSeq++;shown=null;revealing=null}
  const knownPerson=id=>{const c=data?.counselors.find(x=>x.id===id),r=results.find(x=>x.id===id),i=issued?.id===id?issued:null;return {name:c?.name||r?.name||i?.name||'',loginId:c?.loginId||r?.loginId||i?.loginId||''}};
  function markState(id,state){
    const c=data?.counselors.find(x=>x.id===id);if(c)c.passwordState=state;
    const r=results.find(x=>x.id===id);if(r)r.passwordState=state;
    if(issued?.id===id)issued.passwordState=state;
  }
  async function showPassword(id){
    if(busy||revealing||!uuid(id)||!canUse()||!data?.temporaryPasswordAvailable)return;
    const c=data.counselors.find(x=>x.id===id),known=knownPerson(id);
    if(c&&c.status!=='active')return;
    revealSeq++;const run=generation,seq=revealSeq;shown=null;revealing=id;message='임시 비밀번호를 조회하고 있습니다.';draw();
    try{
      const d=await api.revealCounselorPassword(id);
      if(seq!==revealSeq||!current(run))return;          // stale: the answer (and the password in it) is dropped here
      if(!d||d.counselorId!==id||!validPassword(d.temporaryPassword))throw Error('조회 결과를 확인하지 못했습니다. 다시 조회해 주세요.');
      shown={id,name:known.name,loginId:known.loginId,password:d.temporaryPassword};message='임시 비밀번호를 표시했습니다. 안전한 경로로 전달한 뒤 숨겨 주세요.';
    }catch(e){
      if(seq!==revealSeq||!current(run))return;
      // Only definite answers change the state shown in the list; unclear ones keep it and ask for a new lookup.
      if(e?.code==='TEMP_PASSWORD_CHANGED')markState(id,'changed');
      else if(e?.code==='TEMP_PASSWORD_REISSUE_REQUIRED')markState(id,'reissue-required');
      else if(e?.code==='COUNSELOR_NOT_ACTIVE')markState(id,'inactive');
      message=e?.message||'임시 비밀번호를 조회하지 못했습니다.';
    }finally{if(seq===revealSeq&&current(run)){revealing=null;draw()}}
  }
  async function reissue(id){
    const c=data?.counselors.find(row=>row.id===id);
    if(busy||pending||!canUse()||!data?.lifecycleAvailable||!c||c.status!=='active')return;
    const resuming=reissueRetries.has(id);
    const notice=resuming
      ? '이전 재발급 요청의 결과를 확인합니다. 같은 요청이 이미 처리됐다면 목록의 임시 비밀번호 조회 버튼으로 확인하세요.'
      : `${c.name} 상담사의 임시 비밀번호를 재발급합니다.\n\n현재 비밀번호와 기존 로그인 세션은 즉시 사용할 수 없게 되고, 새 임시 비밀번호는 발급 결과에 표시하지 않고 조회 버튼으로만 확인합니다. 상담사는 최초 로그인 때 비밀번호를 변경해야 합니다. 상담사 계정, 로그인 아이디, 내담자 배정과 이력은 유지됩니다.`;
    const askRun=generation;
    if(!await confirmModal({title:'임시 비밀번호 재발급',tone:'caution',confirmLabel:'계속',message:notice+'\n\n계속하시겠습니까?'}))return;
    if(!current(askRun)||busy||pending||!canUse()||!data?.lifecycleAvailable||data.counselors.find(row=>row.id===id)?.status!=='active')return;
    const run=generation,requestId=reissueRetries.get(id)||crypto.randomUUID();
    reissueRetries.set(id,requestId);
    dropShown();busy=true;issued=null;message='임시 비밀번호를 재발급하고 있습니다.';draw();
    try{
      const d=await api.reissueCounselorPassword({counselorId:id,requestId});
      if(!d||d.requestId!==requestId||d.counselorId!==id||!['available','reissue-required'].includes(d.passwordState))throw Error('재발급 응답을 확인하지 못했습니다. 자동으로 반복하지 않습니다. 같은 버튼으로 같은 요청의 결과를 확인해 주세요.');
      if(!current(run))return;
      reissueRetries.delete(id);
      issued={id,name:c.name,loginId:c.loginId||'',passwordState:d.passwordState,reissued:true};message='임시 비밀번호를 재발급했습니다.';
      c.passwordState=d.passwordState;
    }catch(e){
      if(!current(run))return;
      // Only explicit rejections (nothing was changed) or an already processed id end the request. Network errors and
      // unknown outcomes keep the id; nothing is ever repeated automatically.
      if(['INVALID_REQUEST','FORBIDDEN','COUNSELOR_NOT_ACTIVE','COUNSELOR_LIFECYCLE_DISABLED','PASSWORD_REISSUE_ALREADY_PROCESSED','TEMP_PASSWORD_NOT_CONFIGURED'].includes(e.code))reissueRetries.delete(id);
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
  function input(e){
    if(busy||pending)return;
    if(['name','loginId','phone','email'].includes(e.target.name))form[e.target.name]=e.target.value;
    if(editing&&['editName','editPhone','editEmail'].includes(e.target.name))editing[{editName:'name',editPhone:'phone',editEmail:'email'}[e.target.name]]=e.target.value;
    const k=e.target.dataset?.bulkField;
    if(k&&bulk?.rows){
      const r=bulk.rows.find(x=>x.id===e.target.dataset.id);
      if(r&&r.state==='idle'){
        const fd=FIELDS.find(x=>x.key===k);r[k]=k==='loginId'?e.target.value.trim().toLowerCase():fd.normalize(e.target.value);
        delete r.flags[k];r.confirmed=false;r.error='';refreshBulk();      // editing a flagged cell is the administrator's correction
      }
    }
  }
  function click(e){
    const tabBtn=e.target.closest('[data-counselor-tab]');
    if(tabBtn){const next=tabBtn.dataset.counselorTab;if(!busy&&TABS.some(t=>t[0]===next)&&next!==tab){tab=next;dropShown();draw();host.querySelector('[data-counselor-tab="'+next+'"]')?.focus()}return}
    if(e.target.closest('[data-counselor-load]'))load();
    if(e.target.closest('[data-counselor-genid]')){form.loginId=generateLoginId();draw();return}
    const startBtn=e.target.closest('[data-counselor-edit]');if(startBtn){opener='[data-counselor-edit][data-id="'+startBtn.dataset.id+'"]';startEdit(startBtn.dataset.id)}
    if(e.target.closest('[data-counselor-edit-cancel]'))dismiss('edit');
    if(e.target.closest('[data-counselor-history-close]'))dismiss('history');
    if(e.target.closest('[data-counselor-modal-close]')&&dlgKind)dismiss(dlgKind);
    if(e.target.closest('[data-bulk-run]'))void runBulk();
    if(e.target.closest('[data-bulk-reset]')&&!busy){stopReader();fileSeq++;bulk=null;draw()}
    if(e.target.closest('[data-bulk-cancel]')){stopReader();fileSeq++;bulk=null;draw()}
    if(e.target.closest('[data-left-ack]')&&left&&left.state!=='waiting'){left=null;pending=null;draw()}
    if(e.target.closest('[data-bulk-hide]')){results=[];draw()}
    const show=e.target.closest('[data-temp-show]');if(show){opener='[data-temp-show][data-id="'+show.dataset.id+'"]';void showPassword(show.dataset.id)}
    if(e.target.closest('[data-temp-hide]'))dismiss('password');
    if(e.target.closest('[data-temp-copy]')&&shown){const run=generation,seq=revealSeq,who=shown.name,text=shown.password;Promise.resolve().then(()=>navigator.clipboard.writeText(text)).then(()=>{if(seq===revealSeq&&current(run)){message=who+' 상담사의 임시 비밀번호를 복사했습니다.';paintMessage()}},()=>{if(seq===revealSeq&&current(run)){message='복사하지 못했습니다. 직접 선택해 복사해 주세요.';paintMessage()}})}
    const regen=e.target.closest('[data-bulk-regen]');
    if(regen&&bulk?.rows){const r=bulk.rows.find(x=>x.id===regen.dataset.id);if(r&&r.state==='idle'&&!busy&&!pending){r.loginId=generateLoginId();r.error='';refreshBulk();const inp=host.querySelector('[data-bulk-field="loginId"][data-id="'+r.id+'"]');if(inp)inp.value=r.loginId}}
    if(e.target.closest('[data-counselor-hide]')){issued=null;draw()}
    const status=e.target.closest('[data-counselor-status]');if(status)void changeStatus(status.dataset.id,status.dataset.counselorStatus);
    const again=e.target.closest('[data-counselor-reissue]');if(again)void reissue(again.dataset.id);
    const event=e.target.closest('[data-counselor-history]');if(event){opener='[data-counselor-history="'+event.dataset.counselorHistory+'"]';void loadHistory(event.dataset.counselorHistory)}
  }
  function change(e){
    if(e.target.matches('[data-counselor-filter]')&&!busy){filter=e.target.value;void load();return}
    if(e.target.matches('[data-bulk-file]')){const file=e.target.files?.[0];e.target.value='';if(file)void pickFile(file);return}
    if(!bulk?.sheets||busy||pending)return;
    if(e.target.matches('[data-bulk-sheet]')){bulk.sheetIndex=Number(e.target.value);bulk.mapping=autoMap(bulk.sheets[bulk.sheetIndex].data[0]||[]);rebuild();draw()}
    else if(e.target.matches('[data-bulk-header]')){bulk.hasHeader=e.target.checked;bulk.mapping=autoMap(bulk.hasHeader?bulk.sheets[bulk.sheetIndex].data[0]||[]:[]);rebuild();draw()}
    else if(e.target.matches('[data-bulk-map]')){bulk.mapping[e.target.dataset.bulkMap]=Number(e.target.value);rebuild();draw()}
    else if(e.target.matches('[data-bulk-include]')){const r=bulk.rows.find(x=>x.id===e.target.dataset.id);if(r&&r.state==='idle'){r.include=e.target.checked;refreshBulk()}}
    else if(e.target.matches('[data-bulk-confirm]')){const r=bulk.rows.find(x=>x.id===e.target.dataset.id);if(r&&r.state==='idle'){r.confirmed=e.target.checked;refreshBulk()}}
  }
  function unmount(){
    generation++;stopReader();fileSeq++;dropShown();
    // The app re-renders (and so unmounts) for many reasons; leaving the screen always stops further issuing and drops the passwords, the
    // preview rows and the edit form. If an issue request is still on its way, its form values go too and only its request id and login
    // id survive, so the result can be checked later without a second account (see sent/landed). The loaded list is kept as before.
    if(flight&&!flight.settled){left={requestId:flight.requestId,loginId:flight.loginId,state:'waiting'};pending=flight.requestId;form={name:'',loginId:'',phone:'',email:''}}
    issued=null;results=[];bulk=null;editing=null;history=null;
    if(host){host.removeEventListener('submit',submit);host.removeEventListener('input',input);host.removeEventListener('click',click);host.removeEventListener('change',change);host.innerHTML=''}host=null;busy=false;closeDialog()}
  return {
    mount(el){if(!el||!canUse())return;host=el;host.addEventListener('submit',submit);host.addEventListener('input',input);host.addEventListener('click',click);host.addEventListener('change',change);draw()},
    // A real menu entry (not a re-render): loads the list once. load() already ignores the call while busy or not allowed, and a later unmount makes its answer stale.
    enter(){if(host){tab='list';draw();load()}},
    unmount,
    reset(){unmount();data=null;issued=null;pending=null;left=null;flight=null;message='';filter='current';tab='list';history=null;statusRetries.clear();reissueRetries.clear();form={name:'',loginId:'',phone:'',email:''}}
  };
}
