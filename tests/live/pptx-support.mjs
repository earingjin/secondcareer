// Test support for the 6-A3 PPTX download: serves PptxGenJS to the static test server through an import map
// (production resolves the bare "pptxgenjs" import with Vite) and reads a generated .pptx like an archive.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const JSZip=require('jszip');
const nm=path.resolve('node_modules');
export async function routePptx(page,{hold=null,fail=false}={}){
  await page.route('**/__pptx/pptxgenjs.js',async route=>{
    if(hold)await hold;
    if(fail)return route.abort();
    await route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(nm,'pptxgenjs/dist/pptxgen.es.js'),'utf8')});
  });
  await page.route('**/__pptx/jszip.js',route=>route.fulfill({contentType:'text/javascript',body:`const module={exports:{}},exports=module.exports;${fs.readFileSync(path.join(nm,'jszip/dist/jszip.min.js'),'utf8')}\nexport default module.exports;`}));
  await page.route(url=>url.pathname==='/',async route=>{
    const res=await route.fetch(),body=(await res.text()).replace('<head>','<head><script type="importmap">{"imports":{"pptxgenjs":"/__pptx/pptxgenjs.js","jszip":"/__pptx/jszip.js"}}</script>');
    await route.fulfill({response:res,body});
  });
}
const decode=s=>s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&');
export async function readPptx(buffer){
  const zip=await JSZip.loadAsync(buffer),files=Object.keys(zip.files);
  const presentation=await zip.file('ppt/presentation.xml').async('string');
  const size=/<p:sldSz cx="(\d+)" cy="(\d+)"/.exec(presentation);
  const order=[...presentation.matchAll(/<p:sldId [^>]*r:id="(rId\d+)"/g)].map(m=>m[1]);
  const rels=await zip.file('ppt/_rels/presentation.xml.rels').async('string');
  const target=id=>new RegExp(`Id="${id}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${id}"`).exec(rels);
  const slides=[];
  for(const id of order){const m=target(id),name='ppt/'+(m[1]||m[2]).replace(/^\//,'').replace(/^ppt\//,'');const xml=await zip.file(name).async('string');
    slides.push({xml,texts:[...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(x=>decode(x[1])),tables:(xml.match(/<a:tbl>/g)||[]).length,pictures:(xml.match(/<p:pic>/g)||[]).length,charts:(xml.match(/<c:chart /g)||[]).length,shapes:(xml.match(/<p:sp>/g)||[]).length,rows:(xml.match(/<a:tr /g)||[]).length,boxes:[...xml.matchAll(/<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/g)].map(m=>({x:+m[1],y:+m[2],w:+m[3],h:+m[4]}))});}
  let everything='';for(const f of files)if(/\.(xml|rels)$/.test(f))everything+=await zip.file(f).async('string');
  return {files,width:+size[1],height:+size[2],slides,everything,media:files.filter(f=>/^ppt\/media\/.+\.\w+$/.test(f)),chartParts:files.filter(f=>/^ppt\/charts\/chart\d+\.xml$/.test(f)),embeddings:files.filter(f=>/^ppt\/embeddings\/.+\.xlsx$/.test(f)),text:slides.flatMap(s=>s.texts)};
}
