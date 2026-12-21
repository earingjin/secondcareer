import {resolveConfig,requestTarget} from './config.js';

const loginPath='/functions/v1/secondcareer-login';
const managerAdminPath='/functions/v1/secondcareer-admin-company-managers';
const managerPath='/functions/v1/secondcareer-company-manager';
const managerUnavailable=()=>Object.assign(Error('고객사 담당자 기능은 현재 사용할 수 없습니다.'),{status:503,code:'MANAGER_NOT_CONFIGURED'});
const accountPath='/functions/v1/secondcareer-account';
const publicIntakeLinksPath='/functions/v1/secondcareer-admin-public-intake-links';

// Only the rotating refresh token is kept for the lifetime of this browser tab.
function runtimeEnv(){
  try{return {MODE:import.meta.env.MODE,VITE_SP_ENV:import.meta.env.VITE_SP_ENV,VITE_SP_TEST_PROJECT_ID:import.meta.env.VITE_SP_TEST_PROJECT_ID,VITE_SP_TEST_SUPABASE_URL:import.meta.env.VITE_SP_TEST_SUPABASE_URL,VITE_SP_TEST_PUBLISHABLE_KEY:import.meta.env.VITE_SP_TEST_PUBLISHABLE_KEY}}
  catch{return {}}
}
export function createAPI(onExpired,env=runtimeEnv()){
  const config=resolveConfig(env);
  const SESSION_KEY=config.mode==='test'?'sp-live-refresh-token-test-'+env.VITE_SP_TEST_PROJECT_ID:'sp-live-refresh-token';
  let session=null,timer=null,generation=0,passwordChangeRequired=false,refreshing=null;
  let accountRole=null,companyManagerEnabled=false;
  const companyManagerAdminAvailable=()=>accountRole==='admin'&&!passwordChangeRequired&&companyManagerEnabled;
  function clear(){accountRole=null;companyManagerEnabled=false;session=null;clearTimeout(timer);generation++;passwordChangeRequired=false;refreshing=null;try{sessionStorage.removeItem(SESSION_KEY)}catch{}}
  function saveSession(data){
    const expiresAt=Number.isFinite(data.expires_at)?data.expires_at:(Number.isFinite(data.expires_in)?Math.floor(Date.now()/1000)+data.expires_in:0);
    if(typeof data.access_token!=='string'||!data.access_token||typeof data.refresh_token!=='string'||!data.refresh_token||expiresAt*1000<=Date.now())throw Error('올바른 로그인 세션을 받지 못했습니다.');
    session={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:expiresAt};
    try{sessionStorage.setItem(SESSION_KEY,data.refresh_token)}catch{throw Error('세션을 안전하게 저장할 수 없습니다.')}
    clearTimeout(timer);
    timer=setTimeout(()=>refresh().catch(()=>{}),Math.min(Math.max(1000,expiresAt*1000-Date.now()-60000),2147483647));
  }
  async function refresh(){
    if(refreshing)return refreshing;
    const token=session?.refresh_token||sessionStorage.getItem(SESSION_KEY),epoch=generation;
    if(!token)return false;
    refreshing=(async()=>{
      try{
        const data=await request('/auth/v1/token?grant_type=refresh_token',{anonymous:true,body:{refresh_token:token}});
        if(epoch!==generation)throw Error('세션이 변경되었습니다.');
        saveSession(data);return true;
      }catch(error){if(epoch===generation){clear();onExpired()}throw error}
      finally{if(epoch===generation)refreshing=null}
    })();
    return refreshing;
  }
  async function request(path,{body,anonymous=false,method=body?'POST':'GET'}={}){
    const epoch=generation;
    const managerAdmin=path.startsWith(managerAdminPath+'?');
    const managerRequest=path===managerPath||path.startsWith(managerPath+'-progress?');
    if((managerAdmin&&!companyManagerAdminAvailable())||(managerRequest&&(accountRole!=='company_manager'||!companyManagerEnabled)))throw managerUnavailable();
    const intakeLinks=path===publicIntakeLinksPath||path.startsWith(publicIntakeLinksPath+'?');
    const accountRead=path===accountPath&&method==='GET';
    const reportRead=path.startsWith('/functions/v1/secondcareer-assessment?id=')&&method==='GET';
    const unavailable=()=>Object.assign(Error('계정 상태 서비스를 사용할 수 없습니다.'),{accountUnavailable:true});
    if(!anonymous&&session&&Date.now()>=session.expires_at*1000)await refresh();
    if(!anonymous&&!session){clear();onExpired();throw Error('세션이 만료되었습니다. 다시 로그인해 주세요.')}
    let response;
    const target=requestTarget(config,path);
    try{response=await fetch(target,{method,headers:{apikey:config.key,...(!anonymous?{Authorization:'Bearer '+session.access_token}:{}),...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',credentials:'omit',...(config.mode==='test'?{redirect:'error'}:{}),signal:AbortSignal.timeout(20000)})}
    catch{if(accountRead)throw unavailable();throw Error('서비스에 연결하지 못했습니다. 저장 여부를 확인한 뒤 다시 시도해 주세요.')}
    if(epoch!==generation)throw Error('세션이 변경되어 요청을 취소했습니다.');
    if(intakeLinks&&response.status===401){
      // The optional function's gateway can reject a valid session. Confirm with the
      // existing account endpoint, whose 401 still follows the normal expiry path.
      try{await request(accountPath)}catch{}
      throw Object.assign(Error('공용 사전진단 링크 인증을 확인하지 못했습니다.'),{code:'AUTH_UNCONFIRMED'});
    }
    if(response.status===401&&!anonymous&&(path===accountPath||path.startsWith('/functions/v1/secondcareer-assessment'))){clear();onExpired();throw Object.assign(Error('세션이 만료되었습니다. 다시 로그인해 주세요.'),{status:401})}
    let data;try{data=await response.json()}catch{if(accountRead&&(response.status===404||response.status>=500))throw unavailable();if(response.status===403&&(accountRead||path.startsWith('/functions/v1/secondcareer-assessment')))throw Object.assign(Error('접근 권한을 확인할 수 없습니다.'),{status:403});throw Error('처리 결과를 확인할 수 없습니다.')}
    if(epoch!==generation)throw Error('세션이 변경되어 요청을 취소했습니다.');
    if(!response.ok){
      if(!anonymous&&response.status===403&&data?.error==='COUNSELOR_ACCESS_REVOKED'){
        clear();onExpired('상담사 접근권한이 종료되었습니다. 관리자에게 문의하거나 다시 로그인해 주세요.');
        throw Object.assign(Error('상담사 접근권한이 종료되었습니다.'),{status:403,code:data.error});
      }
      if(response.status===401&&!anonymous){clear();onExpired()}
      if(data?.error==='MANAGER_NOT_CONFIGURED'&&(accountRead||managerAdmin||managerRequest)){
        companyManagerEnabled=false;
        if(accountRead||managerRequest)throw Object.assign(managerUnavailable(),{forbidden:true});
      }
      if(accountRead&&(response.status===404||response.status>=500))throw unavailable();
      if(intakeLinks&&response.status===403){
        throw Object.assign(Error('공용 사전진단 링크를 조회할 권한이 없습니다.'),{forbidden:true,code:'FORBIDDEN'});
      }
      if(intakeLinks&&method!=='GET'){
        // Stored or not is decided by the code. Server-side failures can be a lost response, so say so.
        const messages={LINK_OUTCOME_UNKNOWN:'처리 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하거나 목록을 다시 조회해 주세요.',IMPACT_CHANGED:'영향 범위가 바뀌어 변경하지 않았습니다. 최신 내용을 확인해 주세요.'};
        throw Object.assign(Error(messages[data?.error]||(response.status>=500?messages.LINK_OUTCOME_UNKNOWN:'링크 요청을 처리하지 못했습니다.')),{code:response.status>=500&&data?.error!=='LINK_OUTCOME_UNKNOWN'?'LINK_OUTCOME_UNKNOWN':data?.error,status:response.status,data});
      }
      if(reportRead){
        const messages={400:'보고서 종류 또는 조회 요청을 확인해 주세요.',401:'세션이 만료되었습니다. 다시 로그인해 주세요.',403:'보고서를 조회할 권한이 없거나 최종 제출이 완료되지 않았습니다.',404:'보고서를 찾을 수 없습니다.'};
        throw Object.assign(Error(messages[response.status]||'보고서를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'),{status:response.status});
      }
      if(path==='/functions/v1/secondcareer-admin-progress'&&response.status!==401){
        throw Error(response.status===403?'진단 현황을 조회할 권한이 없습니다.':'진단 현황을 불러오지 못했습니다. 잠시 후 새로 조회해 주세요.');
      }
      if(path.startsWith('/functions/v1/secondcareer-admin-post-compare?')&&response.status!==401){
        const compareMessages={400:'비교 요청을 확인해 주세요.',403:'사전·사후 최종 제출이 모두 완료되고 조회 권한이 있는 참여자만 비교할 수 있습니다.',503:'사후진단 비교 기능을 사용할 수 없습니다. 운영 설정을 확인해 주세요.'};
        throw Error(compareMessages[response.status]||'사전·사후 비교를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
      if(path.startsWith('/functions/v1/secondcareer-admin-report?')&&response.status!==401){
        const reportMessages={400:'보고서 종류 또는 조회 요청을 확인해 주세요.',403:'보고서를 조회할 권한이 없거나 최종 제출이 완료되지 않았습니다.'};
        throw Error(reportMessages[response.status]||'보고서를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
      if((path==='/functions/v1/secondcareer-admin-aggregate'||path.startsWith('/functions/v1/secondcareer-admin-aggregate?'))&&response.status!==401){
        throw Object.assign(Error(response.status===403?'통합 분석보고서를 조회할 권한이 없습니다.':response.status===400?'기업 선택을 확인한 뒤 다시 불러와 주세요.':'통합 분석을 불러오지 못했습니다. 잠시 후 다시 불러와 주세요.'),{status:response.status});
      }
      if((path==='/functions/v1/secondcareer-admin-directory'||path.startsWith('/functions/v1/secondcareer-admin-directory?'))&&response.status!==401){
        throw Error(response.status===403?'운영 관리 목록을 조회할 권한이 없습니다.':'운영 관리 목록을 불러오지 못했습니다. 잠시 후 새로 조회해 주세요.');
      }
      if(path.startsWith('/functions/v1/secondcareer-admin-companies')&&response.status!==401){
        const errors={INVALID_REQUEST:'필수값·날짜·이메일·연락처와 조회 조건을 확인해 주세요.',COMPANY_NAME_UNAVAILABLE:'같은 이름의 고객사가 이미 등록되어 있습니다. 비활성 고객사도 확인해 주세요.',COMPANY_CONFLICT:'다른 변경이 먼저 저장되었습니다. 상세를 다시 조회한 뒤 수정해 주세요.',FORBIDDEN:'이 고객사에 접근할 권한이 없습니다.',IMPACT_CHANGED:'영향 범위가 바뀌어 변경하지 않았습니다. 최신 내용을 확인해 주세요.'};
        throw Object.assign(Error(errors[data?.error]||'고객사 요청을 처리하지 못했습니다. 저장 여부를 조회한 뒤 다시 시도해 주세요.'),{code:data?.error,data});
      }
      if(path.startsWith('/functions/v1/secondcareer-admin-projects')&&response.status!==401){
        const errors={INVALID_REQUEST:'프로젝트 필수값·날짜·이메일·연락처와 조회 조건을 확인해 주세요.',PROJECT_CONFLICT:'다른 변경이 먼저 저장되었습니다. 프로젝트 상세를 다시 조회해 주세요.',PROJECT_COMPANY_INACTIVE:'비활성 고객사의 프로젝트는 새로 등록·배정하거나 재활성화할 수 없습니다.',PROJECT_ALREADY_ASSIGNED:'이미 고객사에 배정된 프로젝트입니다. 목록을 다시 조회해 주세요.',FORBIDDEN:'이 프로젝트에 접근할 권한이 없습니다.',IMPACT_CHANGED:'영향 범위가 바뀌어 변경하지 않았습니다. 최신 내용을 확인해 주세요.'};
        throw Object.assign(Error(errors[data?.error]||'프로젝트 요청을 처리하지 못했습니다. 목록을 다시 조회해 주세요.'),{code:data?.error,data});
      }
      if(path.startsWith('/functions/v1/secondcareer-company-manager-progress?')&&response.status!==401){
        const errors={PASSWORD_CHANGE_REQUIRED:'먼저 임시 비밀번호를 변경해 주세요.',FORBIDDEN:'이 고객사 현황을 조회할 권한이 없습니다.',MANAGER_NOT_CONFIGURED:'고객사 현황 기능을 사용할 수 없습니다.',INVALID_REQUEST:'고객사 선택을 확인해 주세요.'};
        throw Object.assign(Error(errors[data?.error]||'고객사 현황을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.'),{forbidden:response.status===403});
      }
      if(path.startsWith('/functions/v1/secondcareer-admin-counselors')&&response.status!==401){
        const errors={LOGIN_ID_UNAVAILABLE:'이미 사용 중인 로그인 아이디입니다.',COUNSELOR_DELETED_LOGIN_ID:'이전에 삭제된 상담사 계정의 아이디입니다. 기존 업무 이력 보존을 위해 해당 아이디는 재사용할 수 없습니다. 새로운 로그인 아이디를 입력해 주세요.',COUNSELOR_ALREADY_REQUESTED:'이미 발급 요청되었습니다. 요청 ID로 처리 결과를 확인하세요.',COUNSELOR_NOT_CONFIGURED:'상담사 발급은 서버 설정과 DB 검증 후 사용할 수 있습니다.',INVALID_REQUEST:'상담사 이름·연락처·이메일·로그인 아이디를 확인해 주세요.',FORBIDDEN:'상담사 계정을 관리할 권한이 없습니다.'};
        const lifecycle={COUNSELOR_LIFECYCLE_DISABLED:'계정 상태 관리는 배포 검증 후 활성화됩니다.',COUNSELOR_STATUS_CONFLICT:'다른 변경이 먼저 반영됐습니다. 목록을 다시 조회해 주세요.',COUNSELOR_STATUS_DENIED:'해당 계정 상태로 변경할 수 없습니다.',COUNSELOR_STATUS_UNCONFIRMED:'상태 변경 결과를 확인하지 못했습니다. 같은 변경을 다시 요청해 확인해 주세요.',COUNSELOR_NOT_ACTIVE:'활성 상태의 상담사 계정만 임시 비밀번호를 조회하거나 재발급할 수 있습니다. 목록을 다시 조회해 주세요.',PASSWORD_REISSUE_ALREADY_PROCESSED:'이 요청은 이미 처리되었습니다. 임시 비밀번호는 목록의 조회 버튼으로 확인하거나 새로 재발급해 주세요.',TEMP_PASSWORD_NOT_CONFIGURED:'임시 비밀번호 보관 설정(서버 키·DB 객체)이 확인되지 않아 사용할 수 없습니다. 관리자에게 문의해 주세요. 계정은 만들거나 바꾸지 않았습니다.',TEMP_PASSWORD_REISSUE_REQUIRED:'조회할 수 있는 임시 비밀번호가 없습니다(기존 계정이거나 보관되지 않았습니다). 임시 비밀번호를 재발급해 주세요.',TEMP_PASSWORD_CHANGED:'상담사가 이미 비밀번호를 직접 변경해 더 이상 조회할 수 없습니다. 분실한 경우 재발급해 주세요.',TEMP_PASSWORD_UNAVAILABLE:'임시 비밀번호를 안전하게 확인하지 못했습니다. 비밀번호는 표시하지 않았습니다. 임시 비밀번호를 재발급해 주세요.',TEMP_PASSWORD_UNCONFIRMED:'조회 결과를 확인하지 못했습니다. 비밀번호는 표시하지 않았습니다. 잠시 후 다시 조회해 주세요.',COUNSELOR_PASSWORD_UNCONFIRMED:'재발급 결과를 확인하지 못했습니다. 자동으로 반복하지 않습니다. 같은 버튼으로 같은 요청의 결과를 확인해 주세요.',COUNSELOR_UPDATE_CONFLICT:'다른 변경이 먼저 저장되었습니다. 목록을 다시 조회한 뒤 수정해 주세요.',COUNSELOR_UPDATE_UNCONFIRMED:'수정 결과를 확인하지 못했습니다. 목록을 다시 조회해 저장된 값을 확인해 주세요.',COUNSELOR_NOT_EDITABLE:'삭제된 상담사 계정은 수정할 수 없습니다.'};
        throw Object.assign(Error(lifecycle[data?.error]||errors[data?.error]||'상담사 처리 결과를 확인하지 못했습니다. 다시 발급하지 말고 서버 기록을 확인하세요.'),{code:data?.error});
      }
      if(managerAdmin&&response.status!==401){
        const errors={MANAGER_ALREADY_REQUESTED:'이미 발급 요청된 이메일입니다. 재발급하지 말고 처리 결과를 확인해 주세요.',MANAGER_NOT_CONFIGURED:'담당자 계정 연동 검증 전에는 사용할 수 없습니다.',INVALID_REQUEST:'담당자 이름·이메일·연락처를 확인해 주세요.',FORBIDDEN:'고객사 담당자를 관리할 권한이 없습니다.',
          MANAGER_DELETE_UNAVAILABLE:'담당자 계정 삭제는 DB 적용·검증 후 사용할 수 있습니다. 계정은 변경하지 않았습니다.',MANAGER_DELETED:'삭제된 담당자 계정은 재활성화하거나 권한을 변경할 수 없습니다.',MANAGER_STATUS_CONFLICT:'다른 변경이 먼저 반영되었습니다. 담당자 목록을 다시 조회해 주세요.',MANAGER_STATUS_DENIED:'이미 삭제된 계정입니다. 목록을 다시 조회해 주세요.',IMPACT_CHANGED:'영향 범위가 바뀌어 삭제하지 않았습니다. 최신 내용을 확인해 주세요.',IMPACT_CONFIRMATION_REQUIRED:'영향 범위를 확인한 뒤에만 삭제할 수 있습니다. 계정은 변경하지 않았습니다.',MANAGER_OUTCOME_UNKNOWN:'처리 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인해 주세요.'};
        throw Object.assign(Error(errors[data?.error]||'담당자 처리 결과 미확인: 다시 발급하지 말고 관리자에게 확인해 주세요.'),{code:data?.error,data});
      }
      if(body?.action==='post-approve'&&response.status!==401){
        const approveMessages={PRE_REQUIRED:'사전진단을 최종 제출한 내담자만 사후진단을 허용할 수 있습니다.',LOCKED:'이미 사후진단을 제출한 내담자입니다.',FORBIDDEN:'담당 내담자만 사후진단을 허용할 수 있습니다.',POST_NOT_CONFIGURED:'사후진단 기능을 사용할 수 없습니다. 관리자에게 문의해 주세요.'};
        throw Object.assign(Error(approveMessages[data?.error]||'사후진단 허용 여부를 확인하지 못했습니다. 새로 조회해 상태를 확인해 주세요.'),{status:response.status});
      }
      if(path==='/functions/v1/secondcareer-admin-participant-assignment'&&response.status!==401){
        const messages={CONFLICT:'다른 변경이 먼저 저장되었습니다. 목록을 다시 조회해 주세요.',FORBIDDEN:'이 참여자를 변경할 권한이 없습니다.',TARGET_UNAVAILABLE:'선택한 고객사 또는 상담사를 지정할 수 없습니다.',INVALID_REQUEST:'변경 요청을 확인해 주세요.'};
        throw Object.assign(Error(messages[data?.error]||'저장 결과를 확인하지 못했습니다. 같은 항목을 다시 저장해 확인해 주세요.'),{code:data?.error});
      }
      if(data?.error==='POST_NOT_APPROVED')throw Error('담당 상담사가 사후진단을 허용한 뒤 참여할 수 있습니다.');
      if(body?.action==='post-draft'&&![401,403,409].includes(response.status))throw Error('사후 응답을 임시저장하지 못했습니다. 연결과 응답을 확인한 뒤 다시 시도해 주세요.');
      if(body?.action==='post-submit'){
        const submitMessages={400:'응답이 완성되지 않았습니다. 사후 진단과 만족도 응답을 확인해 주세요.',403:'사후 진단을 제출할 수 없는 상태입니다.',409:'다른 저장 또는 제출이 먼저 반영되었습니다. 다시 접속해 최신 상태를 확인해 주세요.'};
        if(response.status!==401)throw Error(submitMessages[response.status]||'제출하지 못했습니다. 제출 여부를 확인한 뒤 다시 시도해 주세요.');
      }
      const messages={401:'아이디 또는 비밀번호를 확인해 주세요.',403:'이 작업에 대한 권한이 없습니다.',409:'다른 저장 또는 제출이 먼저 반영되었습니다. 새로 조회해 주세요.',429:'로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.'};
      const errors={MANAGER_LOGIN_UNAVAILABLE:'고객사 담당자 로그인은 현재 사용할 수 없습니다.',INVALID_PASSWORD:'새 비밀번호는 12~128자로 입력해 주세요.',PASSWORD_UPDATE_FAILED:'비밀번호 변경을 확인하지 못했습니다. 다시 로그인해 상태를 확인해 주세요.',PASSWORD_CHANGE_REQUIRED:'먼저 임시 비밀번호를 변경해 주세요.',INVALID_ASSESSMENT_URL:'올바른 HTTPS 진단 접속 주소를 입력해 주세요. 주소는 https://로 시작해야 합니다.',ORGANIZATION_UPDATE_FAILED:'진단 접속 주소를 저장하지 못했습니다.'};
      throw Object.assign(Error(errors[data?.error]||messages[response.status]||'처리 결과를 확인하지 못했습니다. 관리자에게 확인해 주세요.'),{status:response.status,code:data?.error});
    }
    return data;
  }
  async function readExistingAccount(){
    // Auth returns the fresh, server-controlled app_metadata. Check before
    // contacting assessment so a temporary participant cannot use fallback.
    const user=await request('/auth/v1/user');
    const metadata=user?.app_metadata;
    if(!user?.id||!metadata||typeof metadata!=='object'||Array.isArray(metadata)||
       ![undefined,false].includes(metadata.must_change_password)||
       (metadata.must_change_password===undefined&&Object.hasOwn(metadata,'registration_request_id')))throw Error('계정 상태를 확인할 수 없어 로그인할 수 없습니다.');
    const data=await request('/functions/v1/secondcareer-assessment');
    // The existing server determines the role and filters assigned records.
    if(!['counselor','participant'].includes(data.profile?.role))throw Error('계정 상태를 확인할 수 없어 로그인할 수 없습니다.');
    if(data.profile.role==='participant'&&(Object.hasOwn(metadata,'registration_request_id')||
       !Array.isArray(data.participants)||data.participants.length!==1||!Array.isArray(data.assessments)))throw Error('계정 상태를 확인할 수 없어 로그인할 수 없습니다.');
    return {...data,assessmentCounselors:data.counselors,mustChangePassword:false,registrationAvailable:false};
  }
  async function read(){
    let account;
    accountRole=null;companyManagerEnabled=false;
    try{account=await request(accountPath)}
    catch(error){if(error.accountUnavailable)return readExistingAccount();throw error}
    if(!account.profile||!['participant','counselor','admin','company_manager'].includes(account.profile.role)||typeof account.mustChangePassword!=='boolean')throw Error('계정 상태를 확인하지 못했습니다.');
    accountRole=account.profile.role;
    companyManagerEnabled=account.companyManagerEnabled===true;
    passwordChangeRequired=account.mustChangePassword;
    if(accountRole==='company_manager')return {...await request(managerPath),participants:[],assessments:[],registrationAvailable:false};
    if(passwordChangeRequired||account.profile.role==='admin')return {...account,registrationAvailable:account.registrationAvailable===true,participants:[],assessments:[]};
    const data=await request('/functions/v1/secondcareer-assessment');
    if(data.profile?.role!==account.profile.role)throw Object.assign(Error('계정 권한 응답이 일치하지 않습니다.'),{status:403});
    return {...data,...account,registrationAvailable:account.registrationAvailable===true,assessmentCounselors:data.counselors};
  }
  return {
    companyManagerAdminAvailable,
    async companyManagerLoginAvailable(){
      try{return (await request(loginPath+'?view=company-manager-availability',{anonymous:true}))?.companyManagerEnabled===true}
      catch{return false}
    },
    async login(loginId,password){
      clear();const data=await request(loginPath,{anonymous:true,body:{loginId,password}});
      try{saveSession(data);return await read()}catch(e){clear();throw e}
    },
    async restore(){
      if(!sessionStorage.getItem(SESSION_KEY))return null;
      try{await refresh();return await read()}catch(error){clear();throw error}
    },
    read,
    async changePassword(password,companyManager=false){
      const data=await request(companyManager?managerPath:'/functions/v1/secondcareer-account',{body:{action:'change-password',password}});
      if(data.changed!==true)throw Error('비밀번호 변경을 확인하지 못했습니다.');
      return read();
    },
    updateAssessmentUrl:assessmentUrl=>request('/functions/v1/secondcareer-account',{body:{action:'update-assessment-url',assessmentUrl}}),
    adminPublicIntakeLinks:({management=false}={})=>request(publicIntakeLinksPath+(management?'?view=management':'')),
    createIntakeLink:body=>request(publicIntakeLinksPath,{body,method:'POST'}),
    updateIntakeLink:body=>request(publicIntakeLinksPath,{body,method:'PATCH'}),
    // 6-C6: counts shown before a business end or an account deletion (server-checked scope, counts only).
    intakeLinkImpact:id=>request(publicIntakeLinksPath+'?view=impact&linkId='+encodeURIComponent(id)),
    companyImpact:id=>request('/functions/v1/secondcareer-admin-companies?id='+encodeURIComponent(id)+'&view=impact'),
    projectImpact:id=>request('/functions/v1/secondcareer-admin-projects?id='+encodeURIComponent(id)+'&view=impact'),
    companyManagerImpact:(companyId,managerId)=>request(managerAdminPath+'?companyId='+encodeURIComponent(companyId)+'&view=impact&managerId='+encodeURIComponent(managerId)),
    // REQ-A-004: counts only; the server derives the scope from the signed-in profile.
    adminProgress:(companyId=null)=>request('/functions/v1/secondcareer-admin-progress'+(companyId?'?companyId='+encodeURIComponent(companyId):'')),
    // REQ-A-001/002 read only: organization, companies, counselors and participants in the server-checked scope.
    adminDirectory:(companyId=null)=>request('/functions/v1/secondcareer-admin-directory'+(companyId?'?companyId='+encodeURIComponent(companyId):'?includeAssignments=true')),
    assignParticipant:body=>request('/functions/v1/secondcareer-admin-participant-assignment',{method:'POST',body}),
    companies:({search='',status='all',page=1,pageSize=20}={})=>request('/functions/v1/secondcareer-admin-companies?'+new URLSearchParams({search,status,page:String(page),pageSize:String(pageSize)})),
    company:id=>request('/functions/v1/secondcareer-admin-companies?id='+encodeURIComponent(id)),
    saveCompany:(id,body)=>request('/functions/v1/secondcareer-admin-companies'+(id?'?id='+encodeURIComponent(id):''),{body,method:id?'PATCH':'POST'}),
    projects:(companyId,{search='',status='all',page=1,pageSize=20}={})=>request('/functions/v1/secondcareer-admin-projects?'+new URLSearchParams({companyId,search,status,page:String(page),pageSize:String(pageSize)})),
    project:id=>request('/functions/v1/secondcareer-admin-projects?id='+encodeURIComponent(id)),
    projectScope:(scope,{search='',status='all',page=1,pageSize=20}={})=>request('/functions/v1/secondcareer-admin-projects?'+new URLSearchParams({scope,search,status,page:String(page),pageSize:String(pageSize)})),
    assignProject:(id,companyId,expectedUpdatedAt)=>request('/functions/v1/secondcareer-admin-projects?id='+encodeURIComponent(id),{body:{assignCompanyId:companyId,expectedUpdatedAt},method:'PATCH'}),
    saveProject:(id,body)=>request('/functions/v1/secondcareer-admin-projects'+(id?'?id='+encodeURIComponent(id):''),{body,method:id?'PATCH':'POST'}),
    adminCounselors:(status='current')=>request('/functions/v1/secondcareer-admin-counselors'+(status==='current'?'':'?status='+encodeURIComponent(status))),
    counselorHistory:id=>request('/functions/v1/secondcareer-admin-counselors?counselorId='+encodeURIComponent(id)),
    counselorAssignmentCount:id=>request('/functions/v1/secondcareer-admin-counselors?counselorId='+encodeURIComponent(id)+'&view=assignment-count'),
    changeCounselorStatus:body=>request('/functions/v1/secondcareer-admin-counselors',{method:'PATCH',body}),
    reissueCounselorPassword:body=>request('/functions/v1/secondcareer-admin-counselors',{method:'PUT',body}),
    // D6-06: the only call whose answer contains a temporary password. PATCH with a body, so no URL, cache or history can hold it.
    revealCounselorPassword:counselorId=>request('/functions/v1/secondcareer-admin-counselors',{method:'PATCH',body:{action:'temp-password',counselorId}}),
    issueCounselor:body=>request('/functions/v1/secondcareer-admin-counselors',{body}),
    updateCounselorProfile:body=>request('/functions/v1/secondcareer-admin-counselors',{method:'PATCH',body:{action:'profile',...body}}),
    companyManagers:id=>request(managerAdminPath+'?companyId='+encodeURIComponent(id)),
    availableCompanyManagers:id=>request(managerAdminPath+'?companyId='+encodeURIComponent(id)+'&view=available'),
    issueCompanyManager:(id,body)=>request(managerAdminPath+'?companyId='+encodeURIComponent(id),{body}),
    manageCompanyManager:(id,body)=>request(managerAdminPath+'?companyId='+encodeURIComponent(id),{method:'PATCH',body}),
    // STEP 14-D: counts for one allowed company; the server re-checks account, password state and access.
    managerProgress:id=>request(managerPath+'-progress?companyId='+encodeURIComponent(id)),
    // REQ-A-006/007: server-side aggregate (the whole scope is the same call with no filters); company narrows inside the server-checked organization.
    adminAnalysis:(body,companyId=null,candidates=false)=>{
      const params=new URLSearchParams();if(companyId)params.set('companyId',companyId);if(candidates)params.set('view','candidates');
      return request('/functions/v1/secondcareer-admin-aggregate'+(params.size?'?'+params:''),{body});
    },
    // REQ-A-005: the server re-checks the participant's organization and final submission.
    adminReport:(id,kind='c',companyId=null)=>{if(!['c','p','i'].includes(kind))throw Error('보고서 종류를 확인해 주세요.');return request('/functions/v1/secondcareer-admin-report?id='+encodeURIComponent(id)+'&kind='+kind+(companyId?'&companyId='+encodeURIComponent(companyId):''))},
    // REQ-C-010: administrator-only. The server re-checks organization/company scope and that both sides are final.
    adminPostCompare:(id,companyId=null)=>request('/functions/v1/secondcareer-admin-post-compare?id='+encodeURIComponent(id)+(companyId?'&companyId='+encodeURIComponent(companyId):'')),
    postDraft:()=>{if(passwordChangeRequired)throw Error('먼저 임시 비밀번호를 변경해 주세요.');return request('/functions/v1/secondcareer-assessment?phase=post')},
    write:(action,body)=>{if(passwordChangeRequired)throw Error('먼저 임시 비밀번호를 변경해 주세요.');return request('/functions/v1/secondcareer-assessment',{body:{action,...body}})},
    report:(id,kind='c')=>{if(passwordChangeRequired)throw Error('먼저 임시 비밀번호를 변경해 주세요.');if(!['c','p','i'].includes(kind))throw Error('보고서 종류를 확인해 주세요.');return request('/functions/v1/secondcareer-assessment?id='+encodeURIComponent(id)+'&kind='+kind)},
    async logout(){try{if(session)await request('/auth/v1/logout',{method:'POST'})}finally{clear()}},
    clear
  };
}
