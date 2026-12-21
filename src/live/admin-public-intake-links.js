import {esc} from './fields.js';

const linkIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timestamp=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
const seoul=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',dateStyle:'medium',timeStyle:'medium'});
const format=value=>esc(seoul.format(new Date(value)));
export const statusLabels={unverified:'상태 확인 필요',active:'접수 가능',disabled:'비활성',expired:'만료',stopped:'접수 중지',invalid:'기준 주소 오류',targetInactive:'연결 대상 비활성'};

function validBaseUrl(value){
  // A non-null base URL has passed the authenticated API's server-side origin allowlist.
  if(typeof value!=='string'||!value.startsWith('https://')||value.length>2049)return false;
  try{
    const url=new URL(value),host=url.hostname;
    return url.href===value&&url.protocol==='https:'&&/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(host)&&
      !url.username&&!url.password&&!url.search&&!url.hash&&
      !/(^|[.-])(localhost|local)([.-]|$)/.test(host);
  }catch{return false}
}

// Server-provided post readiness. Absent (older server) means not ready; present it must be a boolean.
const postFlag=data=>data.postIntakeReady===undefined||typeof data.postIntakeReady==='boolean';
export function validPublicIntakeLinks(data){
  return !!data&&timestamp(data.serverTime)&&typeof data.intakeEnabled==='boolean'&&postFlag(data)&&
    (data.baseUrl===null||validBaseUrl(data.baseUrl))&&Array.isArray(data.links)&&
    data.links.every(link=>link&&typeof link.id==='string'&&linkIdPattern.test(link.id)&&
      typeof link.enabled==='boolean'&&(link.expiresAt===null||timestamp(link.expiresAt))&&timestamp(link.createdAt))&&
    new Set(data.links.map(link=>link.id.toLowerCase())).size===data.links.length;
}

export function publicIntakeStatus(data,link,now){
  // After an unclear save or a failed reread nothing may be copied or opened from old state.
  if(data.stale)return 'unverified';
  if(!link.enabled)return 'disabled';
  if(link.expiresAt!==null&&Date.parse(link.expiresAt)<=now)return 'expired';
  if(link.companyActive===false||link.projectActive===false)return 'targetInactive';
  // Pre links follow the organization-wide pre switch; post links follow the server's own post readiness flag
  // (post switch + matching secret). A server that does not report the flag is treated as not ready.
  if(link.phase==='post'?data.postIntakeReady!==true:!data.intakeEnabled)return 'stopped';
  return data.baseUrl?'active':'invalid';
}

const COPY_ICON='<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';
export function publicIntakeUrl(data,link,now){
  if(!data||!link)return null;
  const status=publicIntakeStatus(data,link,now);
  if(status!=='active')return null;
  const url=new URL(data.baseUrl);
  url.searchParams.set('entry',link.phase==='post'?'post':'pre');
  url.searchParams.set('linkId',link.id);
  return url.href;
}

export function publicIntakeView({data,loading,error,feedback},now,{dashboard=false}={}){
  const actions=dashboard?`<button type="button" class="btn ghost" data-admin-menu="admin-assessment-url">진단 링크 관리</button>${data?.stale?'<button type="button" class="btn ghost" data-intake-refresh>상태 다시 확인</button>':''}`:
    `<button type="button" class="btn ghost sm" data-intake-refresh aria-disabled="${loading}">다시 조회</button>`;
  const head=`<div class="admin-section-head"><h3>공용 사전진단 링크</h3>${actions}</div>`;
  const message=loading?'공용 링크를 조회하고 있습니다.':error;
  if(!data||loading)return head+`<p role="status">${esc(message||'공용 링크를 조회해 주세요.')}</p>`;

  const active=data.links.filter(link=>publicIntakeStatus(data,link,now)==='active');
  const notices=[
    data.stale?'링크 상태를 확인하지 못했습니다. 다시 확인하기 전까지 복사·열기를 사용할 수 없습니다.':'',
    !data.links.length?'등록된 공용 링크가 없습니다.':'',
    !data.intakeEnabled?'공용 사전진단 접수가 중지되어 있습니다.':'',
    !data.baseUrl?'배포용 기준 주소를 확인해 주세요.':'',
    dashboard&&active.length>1?`접수 가능한 링크가 ${active.length}개 있습니다. 진단 링크 관리에서 개별 링크를 확인해 주세요.`:'',
    dashboard&&!active.length&&data.links.length?`접수 가능한 링크가 없습니다. (${[...new Set(data.links.map(link=>statusLabels[publicIntakeStatus(data,link,now)]))].join(' · ')})`:''
  ].filter(Boolean);
  const links=dashboard?(active.length===1?active:[]):data.links;
  return head+notices.map(note=>`<p class="hintline">${esc(note)}</p>`).join('')+
    (dashboard?'':`<p class="hintline">조회 시각 (한국시간) ${format(data.serverTime)}</p>
    ${active.length?`<p class="hintline" id="intake-open-notice">설문을 새 탭에서 열면 실제 임시 접수 기록이 생성될 수 있습니다.</p>`:''}`)+
    links.map(link=>{
      const status=publicIntakeStatus(data,link,now),url=publicIntakeUrl(data,link,now);
      const key=`${dashboard?'dashboard':'settings'}-${link.id}`;
      return `<article class="admin-intake-link" data-intake-link="${esc(link.id)}">
        <div class="admin-intake-meta"><b class="admin-status-chip ${status==='active'?'':'needs-action'}">${statusLabels[status]}</b>
        ${link.expiresAt===null?'':`<span>유효기간 (한국시간) <time datetime="${esc(link.expiresAt)}">${format(link.expiresAt)}</time></span>`}</div>
        ${dashboard?'':`<p class="hintline">등록 시각 (한국시간) ${format(link.createdAt)} ${url?'':`· 링크 ID ${esc(link.id)}`}</p>`}
        ${url?`<label for="intake-url-${key}">공용 설문 URL</label>
        <div class="admin-intake-copyrow"><input type="text" id="intake-url-${key}" class="in admin-intake-url" data-intake-url readonly spellcheck="false" value="${esc(url)}">
        <div class="acts"><button type="button" class="btn ghost sm" data-intake-copy>${dashboard?COPY_ICON:''}복사</button>
        ${dashboard?'':`<a class="btn ghost sm" data-intake-open href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-describedby="intake-open-notice">설문 새 탭에서 열기</a>`}</div></div>`:''}
      </article>`;
    }).join('')+`<p role="status" data-intake-feedback>${esc(feedback||'')}</p>`;
}

// Management response (GET ?view=management). Timestamps stay as the server's text; updatedAt is an exact token.
const exactTime=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&Number.isFinite(Date.parse(value));
const idOrNull=v=>v===null||(typeof v==='string'&&linkIdLoose.test(v));
const linkIdLoose=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const textOrNull=v=>v===null||(typeof v==='string'&&v.length>0);
const boolOrNull=v=>v===null||typeof v==='boolean';
export function validManagedLinks(data){
  if(!data||!timestamp(data.serverTime)||typeof data.intakeEnabled!=='boolean'||!postFlag(data)||!(data.baseUrl===null||validBaseUrl(data.baseUrl))||
     !Array.isArray(data.links)||!Array.isArray(data.companies)||!Array.isArray(data.projects))return false;
  const companies=data.companies.every(c=>c&&linkIdLoose.test(c.id)&&typeof c.name==='string'&&c.name);
  const day=v=>v===undefined||v===null||(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v));
  const projects=data.projects.every(p=>p&&linkIdLoose.test(p.id)&&linkIdLoose.test(p.companyId)&&typeof p.name==='string'&&p.name&&day(p.startDate)&&day(p.endDate));
  const links=data.links.every(l=>l&&linkIdPattern.test(l.id)&&typeof l.name==='string'&&l.name&&['pre','post'].includes(l.phase)&&
    idOrNull(l.companyId)&&idOrNull(l.projectId)&&(l.projectId===null||l.companyId!==null)&&typeof l.enabled==='boolean'&&
    (l.expiresAt===null||timestamp(l.expiresAt))&&timestamp(l.createdAt)&&exactTime(l.updatedAt)&&
    textOrNull(l.companyName)&&textOrNull(l.projectName)&&boolOrNull(l.companyActive)&&boolOrNull(l.projectActive)&&day(l.projectEndDate));
  return companies&&projects&&links&&new Set(data.links.map(l=>l.id.toLowerCase())).size===data.links.length;
}
export function validManagedLink(link){
  return !!link&&linkIdPattern.test(link.id)&&typeof link.name==='string'&&['pre','post'].includes(link.phase)&&
    typeof link.enabled==='boolean'&&idOrNull(link.companyId)&&idOrNull(link.projectId)&&
    (link.expiresAt===null||timestamp(link.expiresAt))&&timestamp(link.createdAt)&&exactTime(link.updatedAt);
}
