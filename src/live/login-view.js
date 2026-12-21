import {S} from '../shared/state.js';
import {esc} from './fields.js';
export function passwordChangeView(companyManager=false){
  return `<section class="narrow" style="padding-top:34px"><form class="card" onsubmit="event.preventDefault();changePassword()"><h2>최초 비밀번호 변경</h2><p class="sub">임시 비밀번호를 본인만 아는 새 비밀번호로 변경하면 ${companyManager?'허용된 고객사를 확인할 수 있습니다.':'진단을 시작할 수 있습니다.'}</p><div class="field"><label for="new-password">새 비밀번호 (12~128자)</label><input class="in" id="new-password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></div><div class="field"><label for="confirm-password">새 비밀번호 확인</label><input class="in" id="confirm-password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></div><div class="acts"><button class="btn" type="submit">${companyManager?'변경하고 고객사 확인':'변경하고 진단 시작'}</button><button class="btn ghost" type="button" onclick="logout()">로그아웃</button></div></form></section>`;
}
function forestSVG(cls,H){
  H=H||300;const k=H/300;
  const pine=(x,y0,h,w,fill,op)=>{const t=y0-h;return `<path d="M${x} ${t} L${x+w*.34} ${t+h*.42} L${x+w*.17} ${t+h*.42} L${x+w*.5} ${y0} L${x-w*.5} ${y0} L${x-w*.17} ${t+h*.42} L${x-w*.34} ${t+h*.42}Z" fill="${fill}" opacity="${op}"/>`};
  const layer=(n,y0,hmin,hmax,w,fill,op,seed)=>{let o='';for(let i=0;i<n;i++){const x=(i+.5)*(800/n)+((i*37+seed*17)%23-11),h=(hmin+((i*53+seed*29)%(hmax-hmin)))*k,ww=(w+((i*19+seed*7)%9))*(k>1?1.05:1);o+=pine(x,y0*k,h,ww,fill,op)}return o};
  return `<svg class="forest ${cls||''}" viewBox="0 0 800 ${H}" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path d="M0 ${200*k} L120 ${130*k} L230 ${190*k} L360 ${110*k} L520 ${200*k} L650 ${140*k} L800 ${190*k} L800 ${H} L0 ${H}Z" fill="#B9D9DC" opacity=".75"/><path d="M0 ${232*k} L160 ${170*k} L300 ${225*k} L470 ${150*k} L640 ${225*k} L800 ${175*k} L800 ${H} L0 ${H}Z" fill="#9CC9C9" opacity=".8"/>${layer(24,262,70,120,40,'#6FAE9D',.8,1)}${layer(18,286,90,150,56,'#3F8A8E',.9,2)}${layer(13,H-2,120,190,74,'#1F5F8B',.95,3)}</svg>`;
}


export function loginView(companyManagerAvailable=false){
  const entry=new URLSearchParams(location.search).get('entry');
  const companyManagerEntry=entry==='company-manager';
  const closed=companyManagerEntry&&!companyManagerAvailable;
  return `<section class="hero"><div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div>${forestSVG('hf',300)}
  <div class="wrap"><div class="hero-grid"><div>
    <div class="pill">Good life, Good Work</div>
    <h1>퇴직 이후, 나는<br><span class="hl">얼마나 준비됐을까요?</span></h1>
    <p class="lead">5가지 영역으로 현재의 퇴직준비도를 진단하고, 상담에서 무엇을 기대하는지 미리 알려 주세요. 결과는 상담 시간에 담당 상담사가 직접 설명해 드립니다. 상담이 끝난 뒤 같은 진단으로 변화도 비교합니다.</p>
    <div class="flow-mini"><span>1. 참여 동의·기본정보</span><span>2. 경력목표</span><span>3. 진단 15문항</span><span>4. 서비스 기대·검토 후 제출</span></div>
    <div class="hint">⊙ 총 36문항 · 소요시간 5~7분 · 결과는 상담에 참여하실 때 상담사가 지면으로 전달합니다</div>
  </div>
  ${closed?'<div class="card"><p role="status">이 접속 경로는 현재 사용할 수 없습니다.</p><a class="btn ghost" href="./">일반 로그인으로 이동</a></div>':`<form class="card" onsubmit="event.preventDefault();doLogin()" autocomplete="off"><h2>${companyManagerEntry?'고객사 담당자 로그인':'세컨플래닝 로그인'}</h2><p class="sub">${companyManagerEntry?'등록된 이메일 주소로 로그인해 주세요.':entry==='post'?'기존 내담자 계정으로 로그인해 주세요.':'관리자·상담사 계정으로 로그인해 주세요.'}</p><div class="field"><label for="lg-id">${companyManagerEntry?'이메일':'아이디'}</label><input class="in" id="lg-id" ${companyManagerEntry?'type="email"':'type="text"'} autocomplete="username" autocapitalize="off" maxlength="${companyManagerEntry?254:32}" required></div><div class="field"><label for="lg-pw">비밀번호 (8자리 이상)</label><input class="in" id="lg-pw" type="password" autocomplete="off" minlength="8" maxlength="128" required></div><div class="err" role="alert">${esc(S.err)}</div><button class="btn block" type="submit">로그인</button></form>`}</div></div></section>`;
}
