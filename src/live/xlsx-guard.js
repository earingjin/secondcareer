// Safety checks that run BEFORE the pinned parser (read-excel-file) sees an .xlsx file. They run inside the Excel worker (see
// counselor-excel-worker.js), so the whole job can be terminated. The parser has no size, row, column or abort options; this module
// supplies the missing limits without replacing the parser:
//   * the zip directory is read here (zip64, encryption, odd methods, too many entries -> rejected);
//   * every .xml part the parser will unpack is inflated once with the browser's DecompressionStream and counted while it streams: more
//     bytes than the directory declares, a different total, or a part/total over the limits stops the job at once (decompression bomb);
//   * the worksheet XML is scanned for the row and column extent (a single cell at row 1,048,576 makes the parser allocate a million
//     rows) and for formula and error cells, which the parser cannot tell apart from plain values;
//   * the parser is then asked to read only the sheets that passed.
// Formulas are never evaluated: only the stored result is read, and every formula or error cell is reported so it needs confirmation.
export const LIMITS={entries:200,entryBytes:8*1024*1024,totalBytes:16*1024*1024,sheets:20,sheetRows:1000,columns:50};
export class XlsxRejected extends Error{constructor(code){super(code);this.code=code}}
const reject=code=>{throw new XlsxRejected(code)};
const isXml=name=>name.endsWith('.xml')||name.endsWith('.xml.rels');   // what the parser unpacks (filterZipArchiveEntry)

function directory(bytes){
  if(bytes.length<22)reject('format');
  const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let end=-1;
  for(let i=bytes.length-22;i>=0&&bytes.length-i<=65558;i--)if(dv.getUint32(i,true)===0x06054b50){end=i;break}
  if(end<0)reject('format');
  const disk=dv.getUint16(end+4,true),dirDisk=dv.getUint16(end+6,true),here=dv.getUint16(end+8,true),count=dv.getUint16(end+10,true),
    dirSize=dv.getUint32(end+12,true),dirAt=dv.getUint32(end+16,true);
  if(disk||dirDisk||here!==count||count===0xffff||dirSize===0xffffffff||dirAt===0xffffffff)reject('format');   // multi-disk and zip64 are not .xlsx
  if(count>LIMITS.entries)reject('too-large');
  if(dirAt+dirSize>end)reject('format');
  const names=new Set(),entries=[],decoder=new TextDecoder('utf-8');
  let p=dirAt;
  for(let k=0;k<count;k++){
    if(p+46>end||dv.getUint32(p,true)!==0x02014b50)reject('format');
    const flags=dv.getUint16(p+8,true),method=dv.getUint16(p+10,true),size=dv.getUint32(p+20,true),full=dv.getUint32(p+24,true),
      nameLength=dv.getUint16(p+28,true),extraLength=dv.getUint16(p+30,true),commentLength=dv.getUint16(p+32,true),at=dv.getUint32(p+42,true);
    if(p+46+nameLength+extraLength+commentLength>end)reject('format');
    const name=decoder.decode(bytes.subarray(p+46,p+46+nameLength));
    if(flags&0x41)reject('format');                                   // encrypted
    if(size===0xffffffff||full===0xffffffff||at===0xffffffff)reject('format');
    if(method!==0&&method!==8)reject('format');
    if(names.has(name))reject('format');                              // two entries of one name: the readers could disagree
    names.add(name);
    if(at+30>dirAt||dv.getUint32(at,true)!==0x04034b50)reject('format');
    const start=at+30+dv.getUint16(at+26,true)+dv.getUint16(at+28,true);
    if(start+size>dirAt)reject('format');
    if(method===0&&size!==full)reject('format');
    entries.push({name,method,size,full,start});
    p+=46+nameLength+extraLength+commentLength;
  }
  return entries;
}

// Inflates one part and counts the real output. Stops as soon as it exceeds what the directory declared.
async function unpack(bytes,entry,keep){
  const source=bytes.subarray(entry.start,entry.start+entry.size);
  if(entry.method===0)return keep?source:null;
  const reader=new Blob([source]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let total=0;const parts=[];
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.length;
      if(total>entry.full){await reader.cancel();reject('too-large')}
      if(keep)parts.push(value);
    }
  }catch(error){if(error instanceof XlsxRejected)throw error;reject('format')}
  if(total!==entry.full)reject('format');
  if(!keep)return null;
  const out=new Uint8Array(total);let at=0;for(const part of parts){out.set(part,at);at+=part.length}
  return out;
}

const attr=(tag,name)=>{const m=new RegExp('\\s(?:[A-Za-z0-9_]+:)?'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')').exec(tag);return m?(m[1]??m[2]):undefined};
const unescapeXml=s=>s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,(_,e)=>
  e==='amp'?'&':e==='lt'?'<':e==='gt'?'>':e==='quot'?'"':e==='apos'?"'":String.fromCodePoint(e[1]==='x'?parseInt(e.slice(2),16):parseInt(e.slice(1),10))).replace(/_x([0-9A-Fa-f]{4})_/g,(_,h)=>String.fromCharCode(parseInt(h,16)));
const letters=s=>{let n=0;for(const ch of s)n=n*26+ch.charCodeAt(0)-64;return n};

// Row/column extent and formula/error cells of one worksheet. Returns marks as [row0,col0,'formula'|'error'] (0-based, as in the parser's rows).
export function scanSheet(xml){
  const tag=/<([A-Za-z0-9_]+:)?(row|c)\b([^>]*)>/g;
  let maxRow=0,maxCol=0,last=0,cells=0,m;const marks=[];
  while((m=tag.exec(xml))){
    if(m[1])return {problem:'structure',marks:[],cells};            // <x:c ...>: not the layout the parser reads either
    if(m[2]==='row'){
      const r=attr(m[3],'r');last=r===undefined?last+1:Number(r);
      if(!Number.isInteger(last)||last<1)return {problem:'structure',marks:[],cells};
      if(last>maxRow)maxRow=last;
      if(maxRow>LIMITS.sheetRows)return {problem:'rows',marks:[],cells};
      continue;
    }
    cells++;
    const ref=/^([A-Za-z]{1,3})([0-9]{1,7})$/.exec(attr(m[3],'r')??'');
    if(!ref)return {problem:'structure',marks:[],cells};            // the parser would guess the position; this scan will not
    const row=Number(ref[2]),col=letters(ref[1].toUpperCase());
    if(row>LIMITS.sheetRows)return {problem:'rows',marks:[],cells};
    if(col>LIMITS.columns)return {problem:'columns',marks:[],cells};
    if(row>maxRow)maxRow=row;if(col>maxCol)maxCol=col;
    if(attr(m[3],'t')==='e'){marks.push([row-1,col-1,'error']);continue}
    if(!/\/\s*$/.test(m[3])){                                          // not <c .../>: look inside the cell for <f>
      const close=xml.indexOf('</c>',tag.lastIndex);
      if(close<0)return {problem:'structure',marks:[],cells};
      if(/<f[\s>\/]/.test(xml.slice(tag.lastIndex,close)))marks.push([row-1,col-1,'formula']);
    }
  }
  return {problem:'',marks,cells};
}

// Checks the archive and the worksheets. Returns [{name,problem,marks}] in workbook order; 'problem' is '', 'rows', 'columns',
// 'structure' (not a readable worksheet) and means the parser must not be given that sheet.
export async function inspect(bytes){
  if(!(bytes instanceof Uint8Array)||!(bytes[0]===0x50&&bytes[1]===0x4b&&bytes[2]===0x03&&bytes[3]===0x04))reject('format');
  const entries=directory(bytes),byName=new Map(entries.map(e=>[e.name,e]));
  let total=0;
  for(const e of entries)if(isXml(e.name)){
    if(e.full>LIMITS.entryBytes)reject('too-large');
    total+=e.full;if(total>LIMITS.totalBytes)reject('too-large');
  }
  const workbook=byName.get('xl/workbook.xml'),relations=byName.get('xl/_rels/workbook.xml.rels');
  if(!workbook||!relations)reject('structure');
  const text=new TextDecoder('utf-8'),texts=new Map(),read=async e=>{const b=await unpack(bytes,e,true);return text.decode(b)};
  // Which parts are worksheets, from the workbook and its relationships (the same two files the parser reads).
  const wbXml=await read(workbook),relXml=await read(relations);
  const targets=new Map();
  for(const [tagText] of relXml.matchAll(/<(?:[A-Za-z0-9_]+:)?Relationship\b[^>]*>/g)){
    const type=attr(tagText,'Type')||'',id=attr(tagText,'Id'),target=attr(tagText,'Target');
    if(/\/relationships\/worksheet$/.test(type)&&id&&target)targets.set(id,target[0]==='/'?target.slice(1):'xl/'+target);
  }
  const sheets=[];
  for(const [tagText] of wbXml.matchAll(/<(?:[A-Za-z0-9_]+:)?sheet\b[^>]*>/g)){
    const name=attr(tagText,'name');if(!name)continue;               // the parser skips unnamed entries too
    sheets.push({name:unescapeXml(name),path:targets.get(attr(tagText,'id'))});
  }
  if(!sheets.length||sheets.length>LIMITS.sheets)reject(sheets.length?'too-large':'structure');
  // Every other .xml part is still inflated once, only to count it (the parser will unpack it too).
  const needed=new Set(sheets.map(s=>s.path).filter(Boolean));
  for(const e of entries){
    if(!isXml(e.name)||e===workbook||e===relations)continue;
    if(needed.has(e.name)){texts.set(e.name,await read(e));continue}
    await unpack(bytes,e,false);
  }
  const out=[];
  for(const s of sheets){
    const xml=s.path&&texts.get(s.path);
    if(typeof xml!=='string'){out.push({name:s.name,problem:'structure',marks:[]});continue}
    const scan=scanSheet(xml);out.push({name:s.name,problem:scan.problem,marks:scan.marks,cells:scan.cells});
  }
  return out;
}
