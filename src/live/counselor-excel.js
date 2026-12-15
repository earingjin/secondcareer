// 6-C3 counselor Excel registration: pure helpers (field definitions, column mapping, row checks, ID generation).
// Nothing here talks to the server or the DOM. The browser reads the .xlsx locally; the file itself is never sent anywhere.
export const MAX_ROWS=100, MAX_BYTES=1024*1024;
// The parser has no size, row or column options. xlsx-guard.js (inside the worker) enforces the same limits before parsing and
// limitsOfSheet() checks the result again here.
export const MAX_SHEETS=20, MAX_SHEET_ROWS=1000, MAX_COLUMNS=50, READ_TIMEOUT_MS=15000;
export const PHONE=/^\+?[0-9]{8,15}$/, EMAIL=/^[^@\s]+@[^@\s]+\.[^@\s]+$/, LOGIN=/^[a-z0-9][a-z0-9_-]{5,31}$/;
const CONTROL=/[\u0000-\u001f\u007f]/;
export const normalizePhone=v=>String(v??'').trim().replace(/[\s().-]/g,'');
export const normalizeEmail=v=>String(v??'').trim().toLowerCase();

// Field definitions drive the mapping screen, the preview columns, the checks and the request body.
// A later field (for example an affiliation) is one more entry here plus the matching server/DB column.
export const FIELDS=[
  {key:'name',label:'이름',required:true,aliases:['이름','성명','상담사','상담사명','상담사이름','name'],
    normalize:v=>String(v??'').trim(),
    check:v=>!v?'이름이 없습니다.':v.length>100?'이름은 100자 이하여야 합니다.':CONTROL.test(v)?'이름에 사용할 수 없는 문자가 있습니다.':''},
  {key:'phone',label:'연락처',aliases:['연락처','휴대폰','휴대전화','핸드폰','전화번호','전화','번호','phone','mobile','tel'],
    normalize:normalizePhone,
    check:v=>v&&!PHONE.test(v)?'연락처는 숫자 8~15자리여야 합니다(하이픈·공백은 자동 제거).':''},
  {key:'email',label:'이메일',aliases:['이메일','메일','email','e-mail','mail'],
    normalize:normalizeEmail,
    check:v=>v&&(v.length>254||!EMAIL.test(v)||CONTROL.test(v))?'이메일 형식을 확인해 주세요.':''}
];
const flat=s=>String(s??'').toLowerCase().replace(/[\s_\-·.]/g,'');

export function autoMap(headerRow){
  const mapping={},used=new Set();
  for(const f of FIELDS){
    const col=headerRow.findIndex((h,i)=>!used.has(i)&&f.aliases.some(a=>flat(a)===flat(h)));
    mapping[f.key]=col;if(col>=0)used.add(col);
  }
  return mapping;
}
export const columnLetter=i=>{let s='';for(let n=i+1;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};

// Parser output of one sheet -> usable text. The parser returns computed values only (a formula cell arrives as its last stored result,
// an error cell as empty), so the worker's scan of the sheet XML reports those cells separately as marks (formula/error). Numbers,
// dates and booleans are recognised here.
function cell(v,fieldKey){
  if(v===null||v===undefined)return {text:'',flag:''};
  if(typeof v==='string')return {text:v,flag:''};
  if(typeof v==='number')return Number.isFinite(v)?{text:String(v),flag:fieldKey==='phone'?'number':''}:{text:'',flag:'type'};
  return {text:'',flag:'type'};   // Date, boolean or anything else
}
export function limitsOfSheet(data){
  if(!Array.isArray(data)||data.length>MAX_SHEET_ROWS)return '행이 너무 많습니다(시트당 최대 '+MAX_SHEET_ROWS+'행).';
  if(data.some(r=>!Array.isArray(r)||r.length>MAX_COLUMNS))return '열이 너무 많습니다(최대 '+MAX_COLUMNS+'열).';
  return '';
}
// What the worker returns -> sheets the screen may use, or null when the answer does not have the expected shape.
const PROBLEMS={rows:'행이 너무 많습니다(시트당 최대 '+MAX_SHEET_ROWS+'행).',columns:'열이 너무 많습니다(최대 '+MAX_COLUMNS+'열).',structure:'읽을 수 없는 시트입니다.'};
export function acceptSheets(raw){
  if(!Array.isArray(raw)||!raw.length||raw.length>MAX_SHEETS)return null;
  const out=[];
  for(const s of raw){
    if(!s||typeof s.name!=='string'||s.name.length>255||!Array.isArray(s.data)||!Array.isArray(s.marks)||s.marks.length>MAX_SHEET_ROWS*MAX_COLUMNS)return null;
    if(!s.marks.every(m=>Array.isArray(m)&&m.length===3&&Number.isInteger(m[0])&&m[0]>=0&&Number.isInteger(m[1])&&m[1]>=0&&(m[2]==='formula'||m[2]==='error')))return null;
    const problem=s.problem?(PROBLEMS[s.problem]||PROBLEMS.structure):limitsOfSheet(s.data);
    out.push({name:s.name,data:problem?[]:s.data,problem,marks:new Map(s.marks.map(m=>[m[0]+':'+m[1],m[2]]))});
  }
  return out;
}
let seq=0;
export function buildRows(data,mapping,hasHeader,marks=new Map()){
  const rows=[],start=hasHeader?1:0;
  // The parser drops empty rows at the bottom, and a row whose only cell is an error cell counts as empty: marks keep such a row visible.
  let end=data.length;for(const key of marks.keys())end=Math.max(end,Number(key.split(':')[0])+1);
  for(let i=start;i<end;i++){
    const line=data[i]||[],raw={},flags={};let any=false;
    for(const f of FIELDS){
      const col=mapping[f.key];
      if(col>=0){
        const c=cell(line[col],f.key),mark=marks.get(i+':'+col),flag=c.flag==='type'?'type':(mark||c.flag);
        raw[f.key]=f.normalize(c.text);if(flag)flags[f.key]=flag;if(c.text!==''||flag==='type'||mark)any=true;
      }
      else raw[f.key]='';
    }
    if(!any)continue;                      // blank line
    rows.push({id:'r'+(++seq),line:i+1,...raw,loginId:generateLoginId(),include:true,confirmed:false,flags,state:'idle',requestId:null,error:''});
  }
  return rows;
}
// Safe random ID: no personal data, matches the server rule ^[a-z0-9][a-z0-9_-]{5,31}$ (letter + 11 base-36 characters).
export function generateLoginId(){
  const alphabet='abcdefghijklmnopqrstuvwxyz0123456789',bytes=new Uint8Array(32);
  crypto.getRandomValues(bytes);let out='c';
  for(const b of bytes){if(b<252)out+=alphabet[b%36];if(out.length===12)break}   // 252 = 7*36: no modulo bias
  return out.length===12?out:generateLoginId();
}
// Checks every row against the others and against the loaded counselor list. errors block, warnings need the administrator's confirmation.
export function checkRows(rows,existing={logins:new Set(),phones:new Set(),emails:new Set()}){
  const active=rows.filter(r=>r.include&&r.state!=='done'&&r.state!=='unknown');
  const count=(key,v)=>active.filter(r=>r[key]===v).length;
  for(const r of rows){
    r.errors=[];r.warnings=[];
    if(!r.include||r.state==='done'||r.state==='unknown')continue;
    for(const f of FIELDS){const m=f.check(r[f.key]);if(m)r.errors.push(m)}
    if(r.flags.name==='type'||r.flags.phone==='type'||r.flags.email==='type')r.errors.push('날짜·논리값 형식의 셀입니다. 값을 직접 입력해 주세요.');
    for(const f of FIELDS){
      if(r.flags[f.key]==='error')r.errors.push(f.label+' 셀이 오류 값(#DIV/0! 등)입니다. 값을 직접 입력해 주세요.');
      else if(r.flags[f.key]==='formula')r.warnings.push(f.label+' 셀이 수식입니다. 저장된 계산 결과를 읽었으므로 값이 맞는지 확인해 주세요.');
    }
    if(!LOGIN.test(r.loginId))r.errors.push('로그인 아이디는 영문 소문자·숫자·밑줄·하이픈 6~32자여야 합니다.');
    else if(count('loginId',r.loginId)>1)r.errors.push('같은 로그인 아이디가 파일 안에 중복되어 있습니다.');
    else if(existing.logins.has(r.loginId))r.errors.push('이미 사용 중인 로그인 아이디입니다.');
    if(r.phone&&PHONE.test(r.phone)){
      if(r.flags.phone==='number')r.warnings.push('숫자 셀로 저장된 연락처입니다. 앞자리 0이 사라졌을 수 있어 확인이 필요합니다.');
      else if(/^10[0-9]{8}$/.test(r.phone))r.warnings.push('0이 빠진 휴대폰 번호로 보입니다. 확인해 주세요.');
      if(count('phone',r.phone)>1||existing.phones.has(r.phone))r.warnings.push('같은 연락처가 파일 또는 기존 상담사에 있습니다.');
    }
    if(r.email&&EMAIL.test(r.email)&&(count('email',r.email)>1||existing.emails.has(r.email)))r.warnings.push('같은 이메일이 파일 또는 기존 상담사에 있습니다.');
  }
  return rows;
}
export const ready=r=>r.include&&r.state!=='done'&&r.state!=='unknown'&&r.state!=='running'&&!r.errors?.length&&(!r.warnings?.length||r.confirmed);
export function existingOf(counselors){
  return {logins:new Set(counselors.map(c=>c.loginId).filter(Boolean)),
    phones:new Set(counselors.map(c=>c.phone).filter(Boolean)),emails:new Set(counselors.map(c=>c.email).filter(Boolean))};
}
// Cheap checks before anything is sent to the worker. The worker (xlsx-guard.js) repeats the signature check and adds the decompression limits.
export async function checkFile(file){
  if(!file||!/\.xlsx$/i.test(file.name||''))return '.xlsx 파일만 선택할 수 있습니다.';
  if(!file.size)return '빈 파일입니다.';
  if(file.size>MAX_BYTES)return '파일이 너무 큽니다(최대 1MB).';
  const head=new Uint8Array(await file.slice(0,4).arrayBuffer());
  if(!(head[0]===0x50&&head[1]===0x4b&&head[2]===0x03&&head[3]===0x04))return '올바른 .xlsx 파일이 아닙니다.';
  return '';
}
