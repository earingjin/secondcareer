import {S} from '../shared/state.js';
import {ITEM_COUNT,SCALE_MIN,SCALE_MAX} from '../js/02-eval-config.js';
import {OPT,LIM} from '../js/03-options.js';
import {createSurveyView} from './survey-view.js';
import {resolveConfig,requestTarget} from './config.js';
import {esc} from './fields.js';
import {validPost,validSat,full} from './post-rules.js';

// STEP 4: post-assessment from a post link, without login. The participant types the name, phone number and
// birth date used in the pre-assessment; the SERVER compares them with submitted pre-assessments inside the
// link's scope and connects only when exactly one record matches. This is identification by matching personal
// information, not proof of owning the phone or the record. The browser never receives the pre-assessment, the
// candidates or any score; after a match it holds only a session valid for this one post-assessment.
const linkId=new URLSearchParams(location.search).get('linkId');
const validId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const storageKey='sp-public-post:'+linkId;
const ERRORS={
  MATCH_FAILED:'입력하신 정보와 일치하는 사전진단 기록을 찾지 못했습니다. 사전진단 때 입력한 이름·휴대전화번호·생년월일을 확인해 주세요. 계속 연결되지 않으면 담당 상담사 또는 운영 담당자에게 문의해 주세요.',
  RATE_LIMITED:'시도 횟수가 많습니다. 잠시 후(약 1시간 뒤) 다시 시도해 주세요. 계속 연결되지 않으면 담당 상담사 또는 운영 담당자에게 문의해 주세요.',
  ALREADY_SUBMITTED:'이미 사후진단을 제출하셨습니다. 제출한 응답은 수정할 수 없습니다.',
  NOT_FOUND:'링크가 만료되었거나 사용할 수 없는 상태입니다. 저장된 임시 응답은 삭제되지 않았습니다. 담당 상담사 또는 운영 담당자에게 문의해 주세요.',
  CONFLICT:'다른 화면이나 기기에서 응답이 먼저 저장되었습니다. 어느 응답을 사용할지 선택해 주세요.',
  LOCKED:'이미 제출이 완료되어 응답을 수정할 수 없습니다.',
  REQUEST_REUSED:'요청을 처리하지 못했습니다. 화면을 새로 열어 다시 시도해 주세요.',
  NOT_CONFIGURED:'지금은 사후진단을 진행할 수 없습니다. 담당자에게 문의해 주세요.',
  ANSWERS_INCOMPLETE:'응답하지 않은 문항이 있습니다. 모든 문항에 응답해 주세요.'
};
// phase: loading | identity | items | sat | confirm | conflict | done | error
let phase='loading',message='',capability=null,version=0,dirty=false,timer=null,saving=null,pending=null,submitting=false,matching=false,satIssues=[],formError='',identity={name:'',phone:'',birthDate:''};
// saveFailed: the last draft save did not reach the server. It is cleared only by a confirmed save, so
// "saved" is never shown for a failed save. conflict: { server, back } while the participant chooses.
let saveFailed=false,conflict=null,autoRetries=0,unconfirmed=[];// unconfirmed: answers of saves sent but not confirmed since the last confirmed save
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const same=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
const view=createSurveyView({anonymous:true,missing:()=>[],pname:()=>''});
const root=()=>document.getElementById('app');
function persist(){sessionStorage.setItem(storageKey,JSON.stringify(capability))}
function token(){const b=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')}
async function api(action,extra={}){
  const config=resolveConfig(import.meta.env);
  let r;try{r=await fetch(requestTarget(config,'/functions/v1/secondcareer-public-post'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,linkId,sessionId:capability.sessionId,accessToken:capability.accessToken,...extra})})}catch{throw Object.assign(Error('서버에 연결하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.'),{network:true})}
  let data;try{data=await r.json()}catch{throw Error('서버 응답을 확인하지 못했습니다.')}
  if(!r.ok)throw Object.assign(Error(ERRORS[data?.error]||'요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'),{code:data?.error});
  if(!data||data.sessionId!==capability.sessionId||!['draft','submitted'].includes(data.status)||!Number.isSafeInteger(data.version)||data.version<0||
     (data.answers!==undefined&&(!validPost(data.answers?.post)||!validSat(data.answers?.sat))))throw Error('서버 응답을 확인하지 못했습니다.');
  return data;
}
function resetSession(){sessionStorage.removeItem(storageKey);capability=null;version=0;dirty=false;pending=null;saveFailed=false;conflict=null;unconfirmed=[];clearTimeout(timer)}
function identityForm(){
  const f=identity;
  return `<div class="narrow"><div class="card" id="post-identity"><h2>사후진단 본인 확인</h2>
  <p class="sub">사전진단 때 입력하신 정보와 같은 이름·휴대전화번호·생년월일을 입력해 주세요. 일치하는 사전진단 기록이 확인되면 사후진단을 시작합니다.</p>
  <div class="notice-s">입력하신 정보는 사전진단 기록을 찾는 용도로만 사용하며, 일치 여부 외의 사전진단 내용은 보여 드리지 않습니다. 문자·이메일 인증 없이 입력 정보의 일치로 확인하는 방식입니다. 연락처가 바뀌었거나 연결되지 않으면 담당 상담사 또는 운영 담당자에게 문의해 주세요.</div>
  ${formError?`<p role="alert" class="qerr" id="post-identity-error">${esc(formError)}</p>`:''}
  <div class="field"><label for="pi-name">이름</label><input class="in" id="pi-name" autocomplete="name" maxlength="60" value="${esc(f.name)}" oninput="postIdentity('name',this.value)"></div>
  <div class="field"><label for="pi-phone">휴대전화번호</label><input class="in" id="pi-phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010-1234-5678" maxlength="13" value="${esc(f.phone)}" oninput="postIdentity('phone',this.value)"></div>
  <div class="field"><label for="pi-birth">생년월일</label><input class="in" id="pi-birth" inputmode="numeric" autocomplete="bday" maxlength="10" placeholder="YYYY-MM-DD (예: 1968-03-15)" value="${esc(f.birthDate)}" oninput="postIdentity('birthDate',this.value)"></div>
  <div class="acts"><button class="btn" id="post-match" onclick="postMatch()" ${matching?'disabled':''}>${matching?'확인하고 있습니다…':'본인 확인하고 시작'}</button></div></div></div>`;
}
function confirmView(){
  return `<div class="narrow mobile-survey" style="padding-top:20px"><div class="card"><h2>최종 제출 확인</h2><p>사후 진단 ${ITEM_COUNT}문항과 만족도 응답을 모두 확인했습니다. 제출하면 응답을 수정할 수 없습니다.</p><p id="post-save-status" class="hintline" role="status">${esc(message)}</p>${phase==='confirm'&&!submitting&&formError?`<p role="alert" class="qerr">${esc(formError)}</p>`:''}<div class="acts"><button class="btn ghost" onclick="backPostConfirm()" ${submitting?'disabled':''}>이전</button><button class="btn mint" onclick="submitPost()" ${submitting?'disabled':''}>최종 제출</button></div></div></div>`;
}
const noDevNote=h=>h.replace(/<p class="hintline">개발용 화면입니다\.[^<]*<\/p>/,'');
function render(){
  const el=root();if(!el)return;
  if(phase==='done')el.innerHTML='<div class="narrow"><div class="card"><h2>사후진단 제출이 완료되었습니다</h2><p>사후 진단과 만족도 응답이 제출되었습니다. 제출한 응답은 수정할 수 없습니다. 감사합니다.</p></div></div>';
  else if(phase==='identity')el.innerHTML=identityForm();
  else if(phase==='items')el.innerHTML=noDevNote(view.vPost(message));
  else if(phase==='sat')el.innerHTML=view.vSat(satIssues,message);
  else if(phase==='confirm')el.innerHTML=confirmView();
  else if(phase==='conflict')el.innerHTML=conflictView();
  else el.innerHTML=`<div class="narrow"><div class="card"><p role="alert">${esc(message||'사후진단을 불러오고 있습니다.')}</p>${phase==='error'?'<button class="btn" onclick="postRetry()">다시 확인</button>':''}</div></div>`;
}
function badge(){const e=document.getElementById('post-save-status');if(e){e.textContent=message;e.setAttribute('role',saveFailed?'alert':'status')}}
function conflictView(){
  return `<div class="narrow"><div class="card" id="post-conflict"><h2>저장된 응답이 다릅니다</h2><p role="alert">${esc(message)}</p><p class="hintline">다른 곳에서 저장한 응답을 불러오면 지금 화면에서 바꾼 내용은 사라집니다. 이 화면의 응답을 유지하면 다른 곳에서 저장한 응답이 이 화면의 응답으로 바뀝니다.</p><div class="acts"><button class="btn ghost" id="post-conflict-server" onclick="useServerAnswers()">저장된 응답 불러오기</button><button class="btn" id="post-conflict-local" onclick="keepLocalAnswers()">이 화면의 응답 유지</button></div></div></div>`;
}
const payload=()=>({post:[...S.user.post],...(Object.keys(S.user.sat||{}).length?{sat:structuredClone(S.user.sat)}:{})});
function touch(){dirty=true;message='사후 응답 저장 대기 중';badge();clearTimeout(timer);timer=setTimeout(()=>flush().catch(()=>{}),700)}
// A failed or unconfirmed save keeps the newest answers dirty. A retry sends the CURRENT answers; the old request id is
// reused only when the answers are unchanged (so a lost response is not applied twice), never with stale answers.
async function flush(){
  clearTimeout(timer);
  if(saving){await saving;if(dirty)return flush();return}
  if(!dirty||!capability)return;
  const answers=payload();
  if(!pending||pending.version!==version||!same(pending.answers,answers))pending={requestId:crypto.randomUUID(),version,answers};
  const request=pending;if(!unconfirmed.some(a=>same(a,request.answers)))unconfirmed.push(request.answers);
  dirty=false;saveFailed=false;message='사후 응답을 임시저장하고 있습니다…';badge();
  saving=(async()=>{
    try{
      const d=await api('draft',request);
      if(d.status!=='draft')throw Error('임시저장 상태를 확인해 주세요.');
      version=d.version;pending=null;unconfirmed=[];saveFailed=false;autoRetries=0;message=dirty?'새 사후 응답 저장 대기 중':'사후 응답 임시저장 완료';badge();
    }catch(e){
      dirty=true;
      if(e.code==='LOCKED'){dirty=false;pending=null;phase='done';message=e.message;render()}
      else if(e.code==='NOT_FOUND'){pending=null;saveFailed=true;phase='error';message=e.message;render()}
      else if(e.code==='CONFLICT'||e.code==='REQUEST_REUSED'){await resolveConflict(e)}
      else{saveFailed=true;message='임시저장하지 못했습니다. '+e.message+' 응답은 이 화면에 남아 있으며 다시 저장해야 서버에 보관됩니다.';badge()}
      throw e;
    }
    finally{saving=null}
  })();
  await saving;
}
// The saved version moved (another screen, another device, or a lost response). Read the server draft: if it is what this
// screen already holds, just continue; otherwise let the participant choose which answers to keep. Nothing is overwritten silently.
// A server draft equal to one of this screen's unconfirmed saves is its own earlier save whose response was lost, not someone else's change.
async function resolveConflict(cause){
  pending=null;
  let d;
  try{d=await api('read')}catch(e){saveFailed=true;message='저장된 응답을 확인하지 못했습니다. '+e.message;badge();return}
  version=d.version;
  if(d.status==='submitted'){dirty=false;phase='done';render();return}
  const local=payload();
  if(!d.answers||same(d.answers,local)||unconfirmed.some(a=>same(a,d.answers))){
    // Nothing newer than this screen (typically a response lost on the way back): keep the current answers and save again.
    dirty=true;
    if(autoRetries<2){autoRetries++;saveFailed=false;message='저장 버전을 맞춰 다시 저장하고 있습니다…';badge();clearTimeout(timer);timer=setTimeout(()=>flush().catch(()=>{}),0)}
    else{saveFailed=true;message='저장 버전을 맞췄습니다. 다시 저장해 주세요.';badge()}
    return;
  }
  conflict={server:d.answers,back:phase==='conflict'?'items':phase};
  phase='conflict';message=ERRORS[cause?.code==='REQUEST_REUSED'?'CONFLICT':cause?.code]||ERRORS.CONFLICT;render();
}
function enter(answers){
  S.user={post:answers?.post?[...answers.post]:Array(ITEM_COUNT).fill(null),sat:answers?.sat?structuredClone(answers.sat):{},status:'submitted'};
  S.mode2='post';S.pstep=1;phase=full(S.user.post)&&validSat(S.user.sat,true)?'confirm':full(S.user.post)?'sat':'items';
  if(phase==='sat'){S.pstep=2}else if(phase==='confirm'){S.pstep=3}
  message=answers?'저장된 사후 응답을 불러왔습니다.':'';render();window.scrollTo(0,0);
}
async function match(){
  if(matching||phase!=='identity')return;
  formError='';
  const {name,phone,birthDate}=identity;
  if(!name.trim()||!/^01[016789]-?\d{3,4}-?\d{4}$/.test(phone.trim())||!view.parseBirth(birthDate)){formError='이름, 휴대전화번호, 생년월일을 모두 형식에 맞게 입력해 주세요.';render();return}
  matching=true;render();
  capability={sessionId:crypto.randomUUID(),accessToken:token()};
  try{
    const d=await api('match',{identity:{name,phone,birthDate}});
    persist();version=d.version;identity={name:'',phone:'',birthDate:''};
    if(d.status==='submitted'){phase='done';render();return}
    enter(d.answers);
  }catch(e){capability=null;formError=e.message;if(e.code==='ALREADY_SUBMITTED')formError=ERRORS.ALREADY_SUBMITTED}
  finally{matching=false;if(phase==='identity')render()}
}
async function resume(){
  try{
    const d=await api('read');version=d.version;
    if(d.status==='submitted'){phase='done';render();return}
    enter(d.answers);
  }catch(e){
    // Session expired or the link no longer accepts it: ask for the identity again (saved drafts are kept on the server).
    if(e.code&&e.code!=='RATE_LIMITED'){resetSession();phase=e.code==='NOT_FOUND'?'identity':'error';message=e.message;if(phase==='identity')formError='';render();return}
    phase='error';message=e.message;render();
  }
}
async function initialize(){
  if(!validId(linkId)){phase='error';message='설문 링크가 올바르지 않습니다. 링크를 다시 확인해 주세요.';render();return}
  const raw=sessionStorage.getItem(storageKey);
  if(raw){
    try{capability=JSON.parse(raw)}catch{capability=null}
    if(capability&&validId(capability.sessionId)&&/^[A-Za-z0-9_-]{43}$/.test(capability.accessToken)){phase='loading';message='저장된 사후진단을 확인하고 있습니다.';render();await resume();return}
    resetSession();
  }
  phase='identity';render();
}
window.addEventListener('beforeunload',e=>{if(dirty||saving||pending||submitting){e.preventDefault();e.returnValue=''}});
document.querySelector('.proto-note')?.remove();
window.fmtPhone=view.fmtPhone;
window.postIdentity=(key,value)=>{if(!['name','phone','birthDate'].includes(key))return;identity[key]=key==='phone'?view.fmtPhone(value):key==='birthDate'?view.fmtDate(value):value;if(key==='phone'){const e=document.getElementById('pi-phone');if(e&&e.value!==identity.phone)e.value=identity.phone}if(key==='birthDate'){const e=document.getElementById('pi-birth');if(e&&e.value!==identity.birthDate)e.value=identity.birthDate}};
window.postMatch=()=>{void match()};
window.postRetry=()=>{if(phase==='error'){if(capability)void resume();else{phase='identity';render()}}};
window.answerPost=(i,v)=>{
  if(phase!=='items'||!Number.isInteger(i)||i<0||i>=ITEM_COUNT||!Number.isInteger(v)||v<SCALE_MIN||v>SCALE_MAX)return;
  S.user.post[i]=v;touch();render();
};
window.nextPost=()=>{
  if(phase!=='items')return;
  const left=Array.from({length:ITEM_COUNT},(_,i)=>S.user.post?.[i]).filter(v=>!Number.isInteger(v)||v<SCALE_MIN||v>SCALE_MAX).length;
  if(left){message=`응답하지 않은 문항이 ${left}개 있습니다.`;render();return}
  S.user.sat||={};satIssues=[];phase='sat';S.pstep=2;render();window.scrollTo(0,0);
};
// "Saved" is shown only when the server confirmed the newest answers. A failed save stays visible and keeps the answers.
window.leavePost=()=>{void (async()=>{
  try{dirty=true;await flush()}catch{}
  if(phase==='conflict'||phase==='done'||phase==='error')return;
  message=!dirty&&!pending&&!saveFailed?'임시저장되었습니다. 같은 링크에서 본인 확인 후 이어서 작성할 수 있습니다.':'임시저장하지 못했습니다. 응답은 이 화면에 남아 있으니 연결을 확인한 뒤 다시 저장해 주세요.';
  render();
})()};
window.savePost=async()=>{try{dirty=true;await flush()}catch{}};
window.useServerAnswers=()=>{if(phase!=='conflict'||!conflict)return;const server=conflict.server;conflict=null;dirty=false;pending=null;unconfirmed=[];saveFailed=false;enter(server)};
window.keepLocalAnswers=()=>{
  if(phase!=='conflict'||!conflict)return;
  phase=conflict.back;conflict=null;dirty=true;saveFailed=false;message='이 화면의 응답으로 저장하고 있습니다…';render();
  void flush().catch(()=>{});
};
window.backPost=()=>{if(phase==='sat'){phase='items';S.pstep=1;render()}};
window.backPostConfirm=()=>{if(phase==='confirm'&&!submitting){phase='sat';S.pstep=2;render()}};
const SAT_SCORE_KEYS=['q1','q2','q3a','q3b','q3c','q5fit'],SAT_CHOICE_KEYS=['d32','d33','d34','d35','q7'];
const satActive=()=>phase==='sat'&&full(S.user.post);
window.setSatScore=(key,value)=>{if(!satActive()||!SAT_SCORE_KEYS.includes(key)||!Number.isInteger(value)||value<SCALE_MIN||value>SCALE_MAX)return;S.user.sat[key]=value;satIssues=satIssues.filter(k=>k!==key);touch();render()};
window.toggleSat=(key,index)=>{
  const path='sat.'+key;
  if(!satActive()||!SAT_CHOICE_KEYS.includes(key)||!Number.isInteger(index)||index<0||index>=OPT[path].length)return;
  const value=OPT[path][index],selected=Array.isArray(S.user.sat[key])?[...S.user.sat[key]]:[],at=selected.indexOf(value);
  if(at>=0)selected.splice(at,1);else if(LIM[path]===1)selected.splice(0,selected.length,value);else if(selected.length<LIM[path])selected.push(value);else{message='선택 가능한 개수를 초과했습니다.';badge();return}
  S.user.sat[key]=selected;satIssues=satIssues.filter(k=>k!==key);touch();render();
};
window.setSatText=value=>{if(satActive()&&typeof value==='string'&&value.length<=200){S.user.sat.q7txt=value;touch()}};
window.checkSat=()=>{
  if(!satActive())return;
  const t=S.user.sat;
  satIssues=SAT_SCORE_KEYS.filter(k=>!Number.isInteger(t[k])||t[k]<SCALE_MIN||t[k]>SCALE_MAX);
  for(const key of SAT_CHOICE_KEYS){
    const path='sat.'+key,values=t[key],min=key==='d33'?LIM[path]:1;
    if(!Array.isArray(values)||values.length<min||values.length>LIM[path]||new Set(values).size!==values.length||values.some(v=>!OPT[path].includes(v)))satIssues.push(key);
  }
  if(satIssues.length){message='응답하지 않았거나 확인이 필요한 문항이 '+satIssues.length+'개 있습니다.';render();document.getElementById('sat-'+satIssues[0])?.focus();return}
  message='';phase='confirm';S.pstep=3;render();window.scrollTo(0,0);
};
window.submitPost=async()=>{
  if(phase!=='confirm'||submitting||!full(S.user.post)||!validSat(S.user.sat,true))return;
  submitting=true;formError='';message='응답을 제출하고 있습니다…';render();
  try{
    dirty=true;await flush();
    const request={requestId:capability.submitRequestId||crypto.randomUUID(),version,answers:payload()};capability.submitRequestId=request.requestId;persist();
    let d;try{d=await api('submit',request)}catch(e){
      if(e.code==='CONFLICT'){submitting=false;await resolveConflict(e);return}
      try{d=await api('status')}catch{}if(d?.status!=='submitted')throw e}
    if(d.status!=='submitted')throw Error('제출 결과를 확인하지 못했습니다.');
    version=d.version;dirty=false;pending=null;phase='done';
  }catch(e){if(phase!=='conflict'){message='';formError=e.code==='CONFLICT'?'저장된 응답과 버전을 맞췄습니다. 내용을 확인한 뒤 다시 제출해 주세요.':e.message||'제출하지 못했습니다. 다시 시도해 주세요.'}}
  finally{submitting=false;render()}
};
void initialize();
