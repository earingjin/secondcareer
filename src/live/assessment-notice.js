// The post entry link is the configured assessment address plus ?entry=post. It carries no
// account, token or personal data; the server still decides whether post entry is allowed.
export const POST_ENTRY_PARAM='entry',POST_ENTRY_VALUE='post';
export function postEntryUrl(assessmentUrl){
  try{const url=new URL(assessmentUrl);if(url.protocol!=='https:')return null;url.searchParams.set(POST_ENTRY_PARAM,POST_ENTRY_VALUE);return url.href}
  catch{return null}
}
// STEP 4: no-login post link. entry=post&linkId=<post link id>. Still no account, token or personal data in the URL.
export function postLinkUrl(assessmentUrl,linkId){
  if(typeof linkId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(linkId))return null;
  const base=postEntryUrl(assessmentUrl);if(!base)return null;
  const url=new URL(base);url.searchParams.set('linkId',linkId);return url.href;
}
// Guidance for the counselor to pass on. It carries no ID or password: the participant confirms with the same name,
// phone number and birth date used in the pre-assessment (matching information, not a verification code).
export function postLinkNotice({displayName},postUrl,itemCount){
  return `[세컨플래닝] ${displayName}님, 사후진단 안내입니다.

접속 링크: ${postUrl}

로그인은 필요하지 않습니다. 링크에서 사전진단 때 입력하신 이름·휴대전화번호·생년월일을 입력하시면 사후진단이 시작됩니다. 입력하신 정보는 사전진단 기록을 찾는 용도로만 사용됩니다.
사후진단 ${itemCount}문항과 만족도 조사에 모두 응답한 뒤 최종 제출해 주세요. 최종 제출 후에는 수정할 수 없습니다.
연락처가 바뀌었거나 연결되지 않으면 담당 상담사에게 문의해 주세요.`;
}
export function postAssessmentNotice({displayName,loginId},postUrl,itemCount){
  return `[세컨플래닝] ${displayName}님, 사후진단 안내입니다.

접속 링크: ${postUrl}

아이디: ${loginId}
비밀번호: 사전진단 때 사용하신 기존 비밀번호를 입력해 주세요.

로그인하면 사후진단 화면으로 바로 이동합니다. 사후진단 ${itemCount}문항과 만족도 조사에 모두 응답한 뒤 최종 제출해 주세요.`;
}
