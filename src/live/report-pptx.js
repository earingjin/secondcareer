// REQ-A-016 / 6-A3: editable PPTX of the aggregate report. One report, two file formats: the PDF is the reference design, so this
// module reads the very same DOM that adminAggregatePrintView() renders for printing (same server figures, same renderers, same
// order) and turns what is drawn into PowerPoint objects. It never reads or recalculates data and shows nothing the print copy does not.
//  - text, tables and simple bars/tiles/legends become editable PowerPoint text boxes, tables and shapes;
//  - charts that carry their figures (data-ppt-chart, written by the aggregate view from the server response) become native PowerPoint
//    charts whose data can be edited in PowerPoint; an SVG without figures would still become a picture;
//  - the slide is the printed A4 landscape page (297x210 mm, 8 mm margins), so one DOM pixel is 1/96 inch on the slide.
// PptxGenJS is loaded by the caller only when a download is requested (see app.js).
import {layoutStable,chromeOf,columnWidths,PAD_X,PAD_Y,HEAD_H,FOOT_H,BODY_W,BODY_TOP,BODY_PX,PAGE_W_PX,PAGE_H_PX} from './report-layout.js';
const IN=1/96, PT=.75, MM=1/25.4;
export const SLIDE_W=297*MM, SLIDE_H=210*MM;
export const PAGE_PX=BODY_PX;                              // body height of one slide in DOM pixels (page layout: report-layout.js)
const IMG_SCALE=3;

const num=v=>Number.parseFloat(v)||0;
function colorOf(value){
  const m=/rgba?\(([^)]+)\)/.exec(value||'');if(!m)return null;
  const [r,g,b,a=1]=m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return {hex:[r,g,b].map(x=>Math.max(0,Math.min(255,Math.round(x))).toString(16).padStart(2,'0')).join('').toUpperCase(),alpha:a};
}
// First colour of a gradient (a flat swatch stands in for the legend's gradient chip).
const fillOf=cs=>{
  const bg=colorOf(cs.backgroundColor);if(bg&&bg.alpha>0)return bg;
  if(cs.backgroundImage&&cs.backgroundImage!=='none'){const g=/rgba?\([^)]+\)/.exec(cs.backgroundImage);const c=g&&colorOf(g[0]);if(c&&c.alpha>0)return c}
  return null;
};
const fontOf=cs=>(cs.fontFamily.split(',')[0]||'').trim().replace(/^["']|["']$/g,'')||'Malgun Gothic';
const visible=(el,cs)=>cs.display!=='none'&&cs.visibility!=='hidden';
const clean=t=>t.replace(/\s+/g,' ');

function textStyle(el,cs){
  const c=colorOf(cs.color)||{hex:'2B3A3D'};
  return {fontFace:fontOf(cs),fontSize:Math.round(num(cs.fontSize)*PT*2)/2,bold:num(cs.fontWeight)>=600,italic:cs.fontStyle==='italic',color:c.hex};
}
// Text runs of an element that only holds text and inline elements (b, span, sup, br ...).
function runsOf(el,base){
  const runs=[];
  (function walk(node,inherit){
    for(const child of node.childNodes){
      if(child.nodeType===3){const t=clean(child.nodeValue);if(t.trim()||(t&&runs.length))runs.push({text:t,options:{...inherit}});continue}
      if(child.nodeType!==1)continue;
      if(child.tagName==='BR'){runs.push({text:'',options:{...inherit,breakLine:true}});continue}
      const cs=getComputedStyle(child);if(!visible(child,cs))continue;
      const own={...textStyle(child,cs)};if(child.tagName==='SUP')own.superscript=true;
      walk(child,own);
    }
  })(el,base);
  if(runs.length){runs[0].text=runs[0].text.replace(/^\s+/,'');const last=runs[runs.length-1];last.text=last.text.replace(/\s+$/,'')}
  return runs.filter(r=>r.text!==''||r.options.breakLine);
}
const isInlineOnly=el=>[...el.children].every(c=>{
  const cs=getComputedStyle(c);if(!visible(c,cs))return true;
  if(c.tagName==='SVG'||c.tagName==='svg'||c.tagName==='TABLE')return false;
  return /^inline/.test(cs.display)&&!fillOf(cs)&&c.tagName!=='IMG';
});
const hasText=el=>/\S/.test(el.textContent||'');

// Native chart specs: the figures come from data-ppt-chart (server response); only the colours are read from what is drawn.
function cssColor(el,value){const t=document.createElement('span');t.style.color=value;el.parentNode.appendChild(t);const c=colorOf(getComputedStyle(t).color);t.remove();return c&&c.hex}
function chartSpecOf(svg){
  let spec;try{spec=JSON.parse(svg.getAttribute('data-ppt-chart')||'null')}catch{spec=null}
  if(!spec)return null;
  if(spec.type==='bar')spec.colors=spec.series.map(se=>se.cls.map(c=>colorOf(getComputedStyle(svg.querySelector('rect.'+c)||svg).fill)?.hex||'8FA3A8'));
  else if(spec.type==='pie'){const [track,fill]=[...svg.querySelectorAll('circle')].map(c=>colorOf(getComputedStyle(c).stroke)?.hex);spec.colors=[fill||'F0705A',track||'E3EAEC']}
  else if(spec.type==='breakdown')spec.colors={pre:cssColor(svg,'var(--pre)'),post:cssColor(svg,'var(--post)'),up:cssColor(svg,'var(--mint-deep)'),down:cssColor(svg,'var(--coral-deep)')};
  else return null;
  return spec;
}

// Everything is collected as plain commands first (geometry from the DOM), pictures are rendered afterwards, then PptxGenJS is driven.
function collect(el,ctx,out,stats){
  const cs=getComputedStyle(el);if(!visible(el,cs))return;
  const r=el.getBoundingClientRect();
  const at=rect=>({x:(rect.left-ctx.left+ctx.ox)*IN,y:(rect.top-ctx.top+ctx.y+ctx.oy)*IN,w:rect.width*IN,h:rect.height*IN});
  const tag=el.tagName.toLowerCase();
  if(tag==='svg'){if(r.width&&r.height){const alt=el.getAttribute('aria-label')||'차트',spec=chartSpecOf(el);
    if(spec){out.push({type:'chart',spec,...at(r),alt});stats.charts++}else{out.push({type:'svg',el,...at(r),alt});stats.images++}}return}
  if(tag==='table'){tableCmds(el,ctx,out,stats,[...el.rows]);return}
  if(!r.width&&!r.height&&!el.children.length)return;
  const fill=fillOf(cs),radius=Math.min(num(cs.borderTopLeftRadius),r.height/2,r.width/2);
  const sides=['Top','Right','Bottom','Left'].map(s=>({w:num(cs['border'+s+'Width']),style:cs['border'+s+'Style'],c:colorOf(cs['border'+s+'Color'])}));
  const bordered=sides.map(s=>s.w>0&&s.style!=='none'&&s.c&&s.c.alpha>0);
  const op=num(cs.opacity||1);
  if(r.width&&r.height&&(fill||bordered.some(Boolean))){
    const uniform=bordered.every(Boolean)&&sides.every(s=>s.w===sides[0].w&&s.c.hex===sides[0].c.hex);
    out.push({type:'box',...at(r),fill:fill&&{color:fill.hex,transparency:Math.round((1-fill.alpha*op)*100)},radius:radius*IN,line:uniform?{color:sides[0].c.hex,width:sides[0].w*PT}:null});
    if(!uniform)sides.forEach((s,i)=>{
      if(!bordered[i])return;
      const a=at(r),t=s.w*IN,g=i===0?{x:a.x,y:a.y,w:a.w,h:t}:i===2?{x:a.x,y:a.y+a.h-t,w:a.w,h:t}:i===1?{x:a.x+a.w-t,y:a.y,w:t,h:a.h}:{x:a.x,y:a.y,w:t,h:a.h};
      out.push({type:'box',...g,fill:{color:s.c.hex,transparency:0},radius:0,line:null});
    });
  }
  if(!el.children.length||isInlineOnly(el)){
    if(hasText(el)||[...el.querySelectorAll('br')].length){
      const runs=runsOf(el,textStyle(el,cs));
      if(runs.length){
        const fs=num(cs.fontSize),lh=num(cs.lineHeight)||fs*1.3,single=r.height<lh*1.5;
        const center=/flex/.test(cs.display)&&cs.justifyContent==='center';
        const align=center||cs.textAlign==='center'?'center':cs.textAlign==='right'||cs.textAlign==='end'?'right':'left';
        out.push({type:'text',...at(r),runs,align,valign:single||center?'middle':'top',wrap:!single,lineSpacing:single||!num(cs.lineHeight)?undefined:Math.round(num(cs.lineHeight)*PT*10)/10});
        stats.texts++;
      }
    }
    return;
  }
  // Mixed content: text sitting directly in a block that also has block children is placed by its own line boxes.
  for(const node of el.childNodes){
    if(node.nodeType===3&&node.nodeValue.trim()){
      const range=document.createRange();range.selectNodeContents(node);const rr=range.getBoundingClientRect();
      if(rr.width&&rr.height)out.push({type:'text',...at(rr),runs:[{text:clean(node.nodeValue).trim(),options:textStyle(el,cs)}],align:'left',valign:'middle',wrap:false});
    }else if(node.nodeType===1)collect(node,ctx,out,stats);
  }
}

function tableCmds(table,ctx,out,stats,rows){
  // Column grid from the real cell edges, so colspan/rowspan tables keep their geometry.
  const tr=table.getBoundingClientRect(),{grid,widths}=columnWidths(table,rows);
  const colW=widths.map(w=>w*IN);
  const pptRows=rows.map(row=>[...row.cells].map(c=>{
    const cs=getComputedStyle(c),b=c.getBoundingClientRect(),fill=fillOf(cs),st=textStyle(c,cs);
    const l=grid.findIndex(e=>Math.abs(e-Math.round(b.left))<=1),rr=grid.findIndex(e=>Math.abs(e-Math.round(b.right))<=1);
    const side=s=>{const w=num(cs['border'+s+'Width']),col=colorOf(cs['border'+s+'Color']);return w>0&&cs['border'+s+'Style']!=='none'&&col&&col.alpha>0?{type:'solid',pt:Math.max(.25,w*PT),color:col.hex}:{type:'none'}};
    const runs=runsOf(c,st);
    return {text:runs.length?runs:'',options:{...st,align:cs.textAlign==='center'?'center':cs.textAlign==='right'||cs.textAlign==='end'?'right':'left',valign:'middle',fill:fill?{color:fill.hex}:undefined,
      colspan:l>=0&&rr>l?rr-l:c.colSpan,rowspan:c.rowSpan>1?c.rowSpan:undefined,border:['Top','Right','Bottom','Left'].map(side),margin:['Top','Right','Bottom','Left'].map(s=>num(cs['padding'+s])*IN)}};
  }));
  out.push({type:'table',x:(tr.left-ctx.left+ctx.ox)*IN,y:(rows[0].getBoundingClientRect().top-ctx.top+ctx.y+ctx.oy)*IN,w:tr.width*IN,colW,rowH:rows.map(r=>r.getBoundingClientRect().height*IN),rows:pptRows});
  stats.tables++;
}

// Cover slide: the whole slide is the cover (no margin). Its background picture is the Leading Guide cover picture (drawn as a slide background
// when the file is built); the title, metadata and notes stay separate, editable text boxes.
function coverSlide(cover,stats){
  const r=cover.getBoundingClientRect(),cs=getComputedStyle(cover),cmds=[];
  const url=/url\((['"]?)(data:[^'")]+)\1\)/.exec(cs.backgroundImage||'');
  cmds.push({type:'coverbg',url:url&&url[2],color:colorOf(cs.backgroundColor)?.hex||'BFDDE1'});
  for(const child of cover.children)collect(child,{left:r.left,top:r.top,y:0,ox:0,oy:0},cmds,stats);
  return {title:'표지',cmds,cover:true,no:1};
}

// Running header and footer of a body slide, from the same texts the PDF page shows (chromeOf). Plain editable text boxes and thin lines.
const FONT='Malgun Gothic';
function chromeCmds(c,stats){
  const T=(x,y,w,h,text,size,color,{bold=false,align='left'}={})=>{if(!text)return;stats.texts++;return {type:'text',x:x*IN,y:y*IN,w:w*IN,h:h*IN,runs:[{text,options:{fontFace:FONT,fontSize:Math.round(size*PT*2)/2,bold,italic:false,color}}],align,valign:'middle',wrap:false}};
  const L=(x,y,w,h,color)=>({type:'box',x:x*IN,y:y*IN,w:w*IN,h:h*IN,fill:{color,transparency:0},radius:0,line:null});
  const fy=PAGE_H_PX-PAD_Y-FOOT_H;
  return [T(PAD_X,PAD_Y,620,14,c.label,11,'2F7C82',{bold:true}),T(PAD_X+BODY_W-300,PAD_Y,300,14,c.brand,11,'2F7C82',{bold:true,align:'right'}),
    T(PAD_X,PAD_Y+16,480,24,c.title,21,'223E47',{bold:true}),T(PAD_X+480,PAD_Y+16,BODY_W-480,24,c.base,9.5,'5D7074',{align:'right'}),
    L(PAD_X,PAD_Y+HEAD_H-12,BODY_W,1.5,'2F7C82'),
    L(PAD_X,fy-3,BODY_W,1,'D5E5E2'),T(PAD_X,fy,420,FOOT_H-4,c.footL,9,'7D9093'),T(PAD_X+BODY_W/2-260,fy,520,FOOT_H-4,c.footC,9,'7D9093',{align:'center'}),T(PAD_X+BODY_W-120,fy,120,FOOT_H-4,c.no,10.5,'2F7C82',{bold:true,align:'right'})].filter(Boolean);
}

export function planReport(root){
  const res=layoutStable(root);
  const stats={oversize:res.stats.oversize,images:0,charts:0,texts:0,tables:0};
  const slides=res.pages.map(pg=>{
    if(pg.kind==='cover')return {...coverSlide(pg.el,stats),no:pg.no};
    const cmds=chromeCmds(chromeOf(pg,res),stats);
    for(const it of pg.items){
      const rootLeft=it.unit.closest('.aggp').getBoundingClientRect().left;
      if(it.table)tableCmds(it.table,{left:rootLeft,top:it.rows[0].getBoundingClientRect().top,y:it.y,ox:PAD_X,oy:BODY_TOP},cmds,stats,it.rows);
      else collect(it.unit,{left:rootLeft,top:it.unit.getBoundingClientRect().top,y:it.y,ox:PAD_X,oy:BODY_TOP},cmds,stats);
    }
    return {title:pg.group.title,cmds,no:pg.no,cont:pg.cont};
  });
  return {slides,stats,anchors:res.anchors};
}

const SVG_PROPS=['fill','fill-opacity','stroke','stroke-width','stroke-opacity','stroke-dasharray','stroke-dashoffset','stroke-linecap','opacity','font-family','font-size','font-weight','text-anchor','dominant-baseline','letter-spacing'];
async function svgToPng(svg,w,h){
  const clone=svg.cloneNode(true),from=[svg,...svg.querySelectorAll('*')],to=[clone,...clone.querySelectorAll('*')];
  from.forEach((node,i)=>{const cs=getComputedStyle(node);to[i].setAttribute('style',SVG_PROPS.map(p=>`${p}:${cs.getPropertyValue(p)}`).join(';'))});
  clone.setAttribute('xmlns','http://www.w3.org/2000/svg');clone.setAttribute('width',w);clone.setAttribute('height',h);
  const url='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(clone));
  const img=new Image();img.src=url;await img.decode();
  const canvas=document.createElement('canvas');canvas.width=Math.ceil(w*IMG_SCALE);canvas.height=Math.ceil(h*IMG_SCALE);
  canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/png').replace(/^data:/,'');
}

const AX={fontFace:'Malgun Gothic',color:'4A5E62',size:9};   // 축·범례·값 글자: 인쇄본 SVG(.axis/.lab/.val)와 같은 색 계열
const barBase=(c,extra)=>({x:c.x,y:c.y,w:c.w,h:c.h,showLegend:false,showTitle:false,catAxisLabelFontFace:AX.fontFace,valAxisLabelFontFace:AX.fontFace,catAxisLabelFontSize:AX.size,valAxisLabelFontSize:AX.size,catAxisLabelColor:AX.color,valAxisLabelColor:AX.color,dataLabelFontFace:AX.fontFace,dataLabelFontSize:AX.size,dataLabelColor:'223E47',dataLabelFontBold:true,valAxisLabelFormatCode:'General',dataLabelFormatCode:'General',valGridLine:{color:'E1ECEA',size:.5},catGridLine:{style:'none'},...extra});
// One native chart per drawn chart: same series, categories and numbers as the figures above, editable through PowerPoint's "Edit Data".
function addNativeChart(pptx,slide,c){
  const {spec}=c,T=pptx.charts,add=(t,d,o)=>slide.addChart(t,d,{altText:c.alt,...o});   // alt text = the chart's description (also the print copy's aria-label)
  if(spec.type==='bar'){
    const data=spec.series.map((se,i)=>({name:spec.names[i]||'계열 '+(i+1),labels:spec.labels,values:se.vals}));
    const single=data.length===1,pts=spec.colors[0],colors=single&&new Set(pts).size>1?pts:spec.colors.map(a=>a[0]);
    add(T.BAR,data,barBase(c,{barDir:'col',barGrouping:'clustered',barGapWidthPct:60,chartColors:colors,showValue:true,dataLabelPosition:'outEnd',valAxisMinVal:0,valAxisMaxVal:spec.max,valAxisMajorUnit:spec.step}));
  }else if(spec.type==='pie'){
    add(T.PIE,[{name:spec.names[0],labels:spec.labels,values:spec.vals}],{x:c.x,y:c.y,w:c.w,h:c.h,chartColors:spec.colors,showLegend:false,showTitle:false,showLabel:false,showValue:false,showPercent:false,dataBorder:{pt:0,color:'FFFFFF'}});
  }else if(spec.type==='breakdown'){
    const rows=spec.rows,k=c.w/925,cut=700*k,labels=rows.map(r=>`${r.label} · 대상 ${r.target}명 · 대응 ${r.matched}명${r.pre==null?' · 사전·사후 대응 자료 없음':''}`);
    const rateColors=rows.map(r=>(r.rate??0)<0?spec.colors.down:spec.colors.up);
    add(T.BAR,[{name:'사전 평균 합계',labels,values:rows.map(r=>r.pre??0)},{name:'사후 평균 합계',labels,values:rows.map(r=>r.post??0)}],
      barBase({x:c.x,y:c.y,w:cut,h:c.h},{barDir:'bar',barGrouping:'clustered',barGapWidthPct:60,catAxisOrientation:'maxMin',chartColors:[spec.colors.pre,spec.colors.post],showValue:true,dataLabelPosition:'outEnd',valAxisMinVal:0,valAxisMaxVal:spec.scoreMax>1?spec.scoreMax:undefined,showTitle:true,title:spec.scoreMax>1?`사전·사후 평균 합계 (${spec.scoreMax}점)`:'사전·사후 평균 합계',titleFontSize:9,titleColor:AX.color,titleFontFace:AX.fontFace,layout:{x:.5,y:.14,w:.45,h:.78}}));
    add(T.BAR,[{name:'변화율(%)',labels,values:rows.map(r=>r.rate??0)}],
      barBase({x:c.x+cut,y:c.y,w:c.w-cut,h:c.h},{barDir:'bar',barGrouping:'clustered',barGapWidthPct:120,catAxisOrientation:'maxMin',catAxisHidden:true,chartColors:rateColors,invertedColors:rateColors,showValue:true,dataLabelPosition:'outEnd',dataLabelFormatCode:'+0.0;-0.0;0.0',valAxisMinVal:-spec.rateMax,valAxisMaxVal:spec.rateMax,showTitle:true,title:'변화율 (%)',titleFontSize:9,titleColor:AX.color,titleFontFace:AX.fontFace,layout:{x:.08,y:.14,w:.84,h:.78}}));
  }
}

// Slide background from the cover picture: cropped like the page's `center bottom / cover` rule so a portrait picture fills a landscape slide.
async function coverBg(url){
  const img=new Image();img.src=url;await img.decode();
  const W=img.naturalWidth,H=img.naturalHeight,ratio=SLIDE_W/SLIDE_H;let sw=W,sh=W/ratio;if(sh>H){sh=H;sw=H*ratio}
  const canvas=document.createElement('canvas');canvas.width=1684;canvas.height=Math.round(1684/ratio);
  canvas.getContext('2d').drawImage(img,(W-sw)/2,H-sh,sw,sh,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/jpeg',.92).replace(/^data:/,'');
}

export async function buildReportPptx(PptxGenJS,root,{title='세컨플래닝 통합 분석보고서'}={}){
  const {slides,stats}=planReport(root);
  // A block taller than one slide would be cut off: never hand out such a file as a normal result.
  if(stats.oversize>0)throw Object.assign(Error('PPT 슬라이드보다 큰 내용이 있습니다.'),{code:'PPT_OVERSIZE',oversize:stats.oversize});
  for(const s of slides)for(const c of s.cmds){if(c.type==='svg')c.data=await svgToPng(c.el,c.w/IN,c.h/IN);else if(c.type==='coverbg'&&c.url)c.data=await coverBg(c.url)}
  const pptx=new PptxGenJS();
  pptx.defineLayout({name:'A4_LANDSCAPE',width:SLIDE_W,height:SLIDE_H});pptx.layout='A4_LANDSCAPE';
  pptx.title=title;pptx.subject='사전·사후 통합 분석';pptx.company='세컨플래닝';pptx.author='세컨플래닝';
  for(const s of slides){
    const slide=pptx.addSlide();slide.background={color:'FFFFFF'};
    for(const c of s.cmds){
      if(c.type==='coverbg')slide.background=c.data?{path:'cover.jpg',data:c.data}:{color:c.color};
      else if(c.type==='box')slide.addShape(c.radius>0?pptx.ShapeType.roundRect:pptx.ShapeType.rect,{x:c.x,y:c.y,w:c.w,h:c.h,fill:c.fill?{color:c.fill.color,transparency:c.fill.transparency}:{type:'none'},line:c.line?{color:c.line.color,width:c.line.width}:{type:'none'},...(c.radius>0?{rectRadius:c.radius}:{})});
      else if(c.type==='text')slide.addText(c.runs,{x:c.x,y:c.y,w:c.w,h:c.h,margin:0,align:c.align,valign:c.valign,wrap:c.wrap,fit:'none',...(c.lineSpacing?{lineSpacing:c.lineSpacing}:{}),paraSpaceAfter:0,paraSpaceBefore:0});
      else if(c.type==='chart')addNativeChart(pptx,slide,c);
      else if(c.type==='svg')slide.addImage({data:c.data,x:c.x,y:c.y,w:c.w,h:c.h,altText:c.alt});
      else if(c.type==='table')slide.addTable(c.rows,{x:c.x,y:c.y,w:c.w,colW:c.colW,rowH:c.rowH,autoPage:false,margin:0});
    }
  }
  const blob=await pptx.write({outputType:'blob'});
  return {blob,stats:{...stats,slides:slides.length}};
}
