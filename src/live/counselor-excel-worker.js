// Web Worker for the counselor Excel registration. The main thread can terminate this worker at any time (new file, leaving the page,
// logout, time limit), which stops a runaway parse for real. Nothing here touches the DOM, the network or storage, and the file is never
// sent anywhere: the buffer arrives by postMessage and only the parsed cell values go back.
import readXlsxFile from 'read-excel-file/universal-single-thread';
import {inspect,XlsxRejected} from './xlsx-guard.js';

self.onmessage=async event=>{
  try{
    const buffer=event.data?.buffer;
    if(!(buffer instanceof ArrayBuffer))throw new XlsxRejected('format');
    const sheets=await inspect(new Uint8Array(buffer));          // limits first; throws before the parser allocates anything
    const wanted=sheets.map((s,i)=>s.problem?0:i+1).filter(Boolean);
    const parsed=wanted.length?await readXlsxFile(buffer,{sheets:wanted}):[];   // formulas are not evaluated: stored results only
    if(!Array.isArray(parsed)||parsed.length!==wanted.length)throw new XlsxRejected('structure');
    let next=0;
    const out=sheets.map(s=>{
      if(s.problem)return {name:s.name,problem:s.problem,data:[],marks:[]};
      const data=parsed[next++]?.data;
      if(!Array.isArray(data))throw new XlsxRejected('structure');
      // Cells were found by the scan but the parser returned nothing (or the reverse): the two readers disagree, so nothing is trusted.
      if(s.cells===0&&data.some(r=>Array.isArray(r)&&r.some(c=>c!==null)))throw new XlsxRejected('structure');
      return {name:s.name,problem:'',data,marks:s.marks};
    });
    self.postMessage({ok:true,sheets:out});
  }catch(error){
    self.postMessage({ok:false,code:error instanceof XlsxRejected?error.code:'parse'});
  }
};
