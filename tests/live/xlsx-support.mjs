// Test support for the counselor Excel registration (6-C3): builds small real .xlsx archives and serves the pinned parser to the
// static test server (production resolves the bare import with Vite). Synthetic content only.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const JSZip=require('jszip');
const x=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const col=i=>{let s='';for(let n=i+1;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
// cell: string | number | boolean | null | {f:'formula',v:cachedValue} | {e:'#DIV/0!'}
export async function buildXlsx(sheets){
  const shared=[],idx=s=>{let i=shared.indexOf(s);if(i<0){shared.push(s);i=shared.length-1}return i};
  const sheetXml=rows=>`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r,ri)=>`<row r="${ri+1}">${r.map((c,ci)=>{
    const ref=col(ci)+(ri+1);
    if(c===null||c===undefined||c==='')return '';
    if(typeof c==='number')return `<c r="${ref}"><v>${c}</v></c>`;
    if(typeof c==='boolean')return `<c r="${ref}" t="b"><v>${c?1:0}</v></c>`;
    if(typeof c==='object'&&'e' in c)return `<c r="${ref}" t="e"><v>${x(c.e)}</v></c>`;
    if(typeof c==='object'&&'f' in c)return typeof c.v==='number'?`<c r="${ref}"><f>${x(c.f)}</f><v>${c.v}</v></c>`:`<c r="${ref}" t="str"><f>${x(c.f)}</f><v>${x(c.v)}</v></c>`;
    return `<c r="${ref}" t="s"><v>${idx(c)}</v></c>`;
  }).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const zip=new JSZip();
  zip.file('[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`);
  zip.file('_rels/.rels',`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${x(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
  sheets.forEach((s,i)=>zip.file(`xl/worksheets/sheet${i+1}.xml`,sheetXml(s.rows)));
  zip.file('xl/sharedStrings.xml',`<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.map(s=>`<si><t xml:space="preserve">${x(s)}</t></si>`).join('')}</sst>`);
  return Buffer.from(await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));
}
let bundled=null;
// Bundles the parser's single-thread browser build (no Web Worker) into one ES module and maps the bare import to it.
export async function routeXlsx(page){
  const {build}=require('esbuild');
  bundled??=(await build({entryPoints:[path.resolve('node_modules/read-excel-file/universal-single-thread/index.js')],bundle:true,format:'esm',platform:'browser',write:false})).outputFiles[0].text;
  await page.route('**/__xlsx/read-excel-file.js',route=>route.fulfill({contentType:'text/javascript',body:bundled}));
  await page.route(url=>url.pathname==='/',async route=>{
    const res=await route.fetch(),body=(await res.text()).replace('<head>','<head><script type="importmap">{"imports":{"read-excel-file/universal-single-thread":"/__xlsx/read-excel-file.js"}}</script>');
    await route.fulfill({response:res,body});
  });
}
