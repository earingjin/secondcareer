// Main-thread side of the Excel worker: one job at a time, cancellable, with a time limit. Terminating the worker really stops the
// parse. If a Worker cannot be created the file is NOT parsed on the page (no fallback to the main thread).
import {READ_TIMEOUT_MS,acceptSheets} from './counselor-excel.js';

export const READ_ERRORS={
  format:'올바른 .xlsx 파일이 아니거나 지원하지 않는 형식입니다.',
  'too-large':'압축을 풀면 너무 큰 파일이라 읽지 않았습니다. 데이터만 담은 더 작은 파일로 다시 시도해 주세요.',
  structure:'파일 구조를 안전하게 확인할 수 없어 읽지 않았습니다. 새 엑셀 파일에 값만 붙여 넣어 .xlsx로 저장한 뒤 다시 시도해 주세요.',
  timeout:'파일을 읽는 데 시간이 너무 오래 걸려 중단했습니다. 더 작은 파일로 다시 시도해 주세요.',
  worker:'이 브라우저에서는 파일을 안전하게 읽을 수 없습니다. 브라우저를 최신 버전으로 바꾸어 주세요.',
  parse:'파일을 읽지 못했습니다. 올바른 .xlsx 파일인지 확인해 주세요.'
};
const failure=code=>Object.assign(Error(code),{code});

// Starts reading. Returns {promise, cancel}. The promise resolves with the accepted sheets or rejects with an Error whose
// .code is a key of READ_ERRORS (or 'cancelled'). The ArrayBuffer is handed over to the worker (it becomes unusable here).
export function startRead(buffer,timeoutMs=READ_TIMEOUT_MS){
  let worker=null,timer=null,done=false,resolve,reject;
  const promise=new Promise((res,rej)=>{resolve=res;reject=rej});
  promise.catch(()=>{});     // the caller awaits it; this only keeps a cancelled job from being reported as unhandled
  const finish=(settle,value)=>{
    if(done)return;done=true;clearTimeout(timer);
    if(worker){worker.onmessage=worker.onerror=worker.onmessageerror=null;worker.terminate();worker=null}
    settle(value);
  };
  try{worker=new Worker(new URL('./counselor-excel-worker.js',import.meta.url),{type:'module'})}
  catch{finish(reject,failure('worker'));return {promise,cancel(){}}}
  worker.onmessage=event=>{
    const d=event.data;
    if(d?.ok===true){const sheets=acceptSheets(d.sheets);sheets?finish(resolve,sheets):finish(reject,failure('structure'))}
    else finish(reject,failure(Object.hasOwn(READ_ERRORS,d?.code)?d.code:'parse'));
  };
  worker.onerror=()=>finish(reject,failure('worker'));
  worker.onmessageerror=()=>finish(reject,failure('parse'));
  timer=setTimeout(()=>finish(reject,failure('timeout')),timeoutMs);
  try{worker.postMessage({buffer},[buffer])}catch{finish(reject,failure('worker'))}
  return {promise,cancel(){finish(reject,failure('cancelled'))}};
}
