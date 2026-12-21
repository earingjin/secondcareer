// REQ-A-016 / 6-A3: editable PPTX of the aggregate report. One report, two file formats: the PDF is the reference design, so this
// module reads the very same DOM that adminAggregatePrintView() renders for printing (same server figures, same renderers, same
// order) and turns what is drawn into PowerPoint objects. It never reads or recalculates data and shows nothing the print copy does not.
//  - text, tables and simple bars/tiles/legends become editable PowerPoint text boxes, tables and shapes;
//  - charts that carry their figures (data-ppt-chart, written by the aggregate view from the server response) become native PowerPoint
//    charts whose data can be edited in PowerPoint; an SVG without figures would still become a picture;
//  - the slide is the printed A4 landscape page (297x210 mm, 8 mm margins), so one DOM pixel is 1/96 inch on the slide.
// PptxGenJS is loaded by the caller only when a download is requested (see app.js).
const IN=1/96, PT=.75, MM=1/25.4;
export const SLIDE_W=297*MM, SLIDE_H=210*MM, MARGIN=8*MM;
export const PAGE_PX=Math.floor((SLIDE_H-2*MARGIN)/IN);   // content height of one slide in DOM pixels (733)
const CONT_PX=30;                                         // title line repeated on continuation slides
const GAP_MAX=40;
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
  const at=rect=>({x:(rect.left-ctx.left)*IN+MARGIN,y:(rect.top-ctx.top+ctx.y)*IN+MARGIN,w:rect.width*IN,h:rect.height*IN});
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
  const tr=table.getBoundingClientRect(),cells=rows.flatMap(row=>[...row.cells]);
  const edges=[...new Set(cells.flatMap(c=>{const b=c.getBoundingClientRect();return [Math.round(b.left),Math.round(b.right)]}).concat([Math.round(tr.left),Math.round(tr.right)]))].sort((a,b)=>a-b);
  const grid=edges.filter((e,i)=>i===0||e-edges[i-1]>0);
  const colW=grid.slice(1).map((e,i)=>(e-grid[i])*IN);
  const pptRows=rows.map(row=>[...row.cells].map(c=>{
    const cs=getComputedStyle(c),b=c.getBoundingClientRect(),fill=fillOf(cs),st=textStyle(c,cs);
    const l=grid.findIndex(e=>Math.abs(e-Math.round(b.left))<=1),rr=grid.findIndex(e=>Math.abs(e-Math.round(b.right))<=1);
    const side=s=>{const w=num(cs['border'+s+'Width']),col=colorOf(cs['border'+s+'Color']);return w>0&&cs['border'+s+'Style']!=='none'&&col&&col.alpha>0?{type:'solid',pt:Math.max(.25,w*PT),color:col.hex}:{type:'none'}};
    const runs=runsOf(c,st);
    return {text:runs.length?runs:'',options:{...st,align:cs.textAlign==='center'?'center':cs.textAlign==='right'||cs.textAlign==='end'?'right':'left',valign:'middle',fill:fill?{color:fill.hex}:undefined,
      colspan:l>=0&&rr>l?rr-l:c.colSpan,rowspan:c.rowSpan>1?c.rowSpan:undefined,border:['Top','Right','Bottom','Left'].map(side),margin:['Top','Right','Bottom','Left'].map(s=>num(cs['padding'+s])*IN)}};
  }));
  out.push({type:'table',x:(tr.left-ctx.left)*IN+MARGIN,y:(rows[0].getBoundingClientRect().top-ctx.top+ctx.y)*IN+MARGIN,w:tr.width*IN,colW,rowH:rows.map(r=>r.getBoundingClientRect().height*IN),rows:pptRows});
  stats.tables++;
}

// Split one table over slides: header rows (leading rows made only of th) repeat; rows stay whole.
function placeTable(table,rootLeft,state,newSlide,stats){
  const rows=[...table.rows],head=table.tHead?table.tHead.rows.length:(()=>{let n=0;while(n<rows.length&&[...rows[n].cells].every(c=>c.tagName==='TH'))n++;return n})();
  const H=i=>rows[i].getBoundingClientRect().height,headH=rows.slice(0,head).reduce((s,r)=>s+r.getBoundingClientRect().height,0);
  let i=head,gap=state.gap;
  for(;;){
    const s=state.current,y=s.cursor+(s.hasContent?gap:0);
    let n=0,used=headH;
    while(i+n<rows.length&&y+used+H(i+n)<=PAGE_PX){used+=H(i+n);n++}
    if(n===0&&i<rows.length){
      if(s.hasContent){newSlide(true);gap=0;continue}
      n=1;used+=H(i);stats.oversize++;
    }
    const chunk=[...rows.slice(0,head),...rows.slice(i,i+n)];
    tableCmds(table,{left:rootLeft,top:chunk[0].getBoundingClientRect().top,y},s.cmds,stats,chunk);
    s.cursor=y+used;s.hasContent=true;i+=n;gap=0;
    if(i>=rows.length)break;
    newSlide(true);
  }
}

// Content groups: the print CSS keeps a title, its table, chart and legend together with break-after:avoid (the PDF reads it from the same
// stylesheet). A run of units chained that way moves to the next slide as a whole when it does not fit the rest of this one; a group taller
// than a slide is placed unit by unit as before. The "aggp-group" wrapper (print-only summary chunks) is transparent for the layout.
const flatten=units=>units.flatMap(u=>u.classList?.contains('aggp-group')?[...u.children]:[u]);
function bundleEnd(units,i){
  let j=i;
  while(j<units.length-1&&getComputedStyle(units[j]).breakAfter==='avoid')j++;
  return j;
}

function groupSlides(allUnits,title,stats){
  const units=flatten(allUnits);
  const slides=[];
  const state={current:null,gap:0};
  const newSlide=cont=>{
    const s={title,cmds:[],cursor:cont?CONT_PX:0,top:cont?CONT_PX:0,hasContent:false,cont};
    if(cont)s.cmds.push({type:'cont',text:`${title} (계속)`});
    slides.push(s);state.current=s;return s;
  };
  newSlide(false);
  let prevBottom=null,bundleLast=-1;
  for(const [index,unit] of units.entries()){
    const r=unit.getBoundingClientRect(),cs=getComputedStyle(unit);
    if(!visible(unit,cs)||(!r.width&&!r.height))continue;
    state.gap=prevBottom===null?0:Math.max(0,Math.min(GAP_MAX,r.top-prevBottom));
    prevBottom=r.bottom;
    if(index>bundleLast){
      bundleLast=bundleEnd(units,index);
      const cur=state.current,y0=cur.cursor+(cur.hasContent?state.gap:0),h=units[bundleLast].getBoundingClientRect().bottom-r.top;
      if(bundleLast>index&&cur.hasContent&&y0+h>PAGE_PX&&h<=PAGE_PX-CONT_PX){newSlide(true);state.gap=0}
    }
    const table=unit.tagName==='TABLE'?unit:unit.matches('.scroll')&&unit.children.length===1&&unit.firstElementChild.tagName==='TABLE'?unit.firstElementChild:null;
    const rootRect=unit.closest('.aggp').getBoundingClientRect();
    if(table){placeTable(table,rootRect.left,state,newSlide,stats);continue}
    let s=state.current,y=s.cursor+(s.hasContent?state.gap:0);
    if(s.hasContent&&y+r.height>PAGE_PX){s=newSlide(true);y=s.cursor}
    if(r.height>PAGE_PX-s.top)stats.oversize++;
    collect(unit,{left:rootRect.left,top:r.top,y},s.cmds,stats);
    s.cursor=y+r.height;s.hasContent=true;
  }
  return slides.filter(s=>s.cmds.some(c=>c.type!=='cont'));
}

export function planReport(root){
  const stats={oversize:0,images:0,charts:0,texts:0,tables:0};
  const head=root.querySelector(':scope > .aggp-head');
  const sections=[...root.querySelectorAll(':scope > .aggp-sec')],summary=root.querySelector(':scope > .aggp-summary');
  const groups=sections.map((sec,i)=>({title:sec.querySelector('.aggp-h')?.textContent.trim()||'',units:[...(i===0&&head?[head]:[]),...sec.children]}));
  if(summary)groups.push({title:summary.querySelector('h2')?.textContent.trim()||'',units:[...summary.children]});
  const slides=groups.flatMap(g=>groupSlides(g.units,g.title,stats));
  return {slides,stats};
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

const AX={fontFace:'Malgun Gothic',color:'5D7074',size:8};
const barBase=(c,extra)=>({x:c.x,y:c.y,w:c.w,h:c.h,showLegend:false,showTitle:false,catAxisLabelFontFace:AX.fontFace,valAxisLabelFontFace:AX.fontFace,catAxisLabelFontSize:AX.size,valAxisLabelFontSize:AX.size,catAxisLabelColor:AX.color,valAxisLabelColor:AX.color,dataLabelFontFace:AX.fontFace,dataLabelFontSize:AX.size,dataLabelColor:'2B3A3D',valAxisLabelFormatCode:'General',dataLabelFormatCode:'General',valGridLine:{color:'E3EAEC',size:.5},catGridLine:{style:'none'},...extra});
// One native chart per drawn chart: same series, categories and numbers as the figures above, editable through PowerPoint's "Edit Data".
function addNativeChart(pptx,slide,c){
  const {spec}=c,T=pptx.charts;
  if(spec.type==='bar'){
    const data=spec.series.map((se,i)=>({name:spec.names[i]||'계열 '+(i+1),labels:spec.labels,values:se.vals}));
    const single=data.length===1,pts=spec.colors[0],colors=single&&new Set(pts).size>1?pts:spec.colors.map(a=>a[0]);
    slide.addChart(T.BAR,data,barBase(c,{barDir:'col',barGrouping:'clustered',barGapWidthPct:60,chartColors:colors,showValue:true,dataLabelPosition:'outEnd',valAxisMinVal:0,valAxisMaxVal:spec.max,valAxisMajorUnit:spec.step}));
  }else if(spec.type==='pie'){
    slide.addChart(T.PIE,[{name:spec.names[0],labels:spec.labels,values:spec.vals}],{x:c.x,y:c.y,w:c.w,h:c.h,chartColors:spec.colors,showLegend:false,showTitle:false,showLabel:false,showValue:false,showPercent:false,dataBorder:{pt:0,color:'FFFFFF'}});
  }else if(spec.type==='breakdown'){
    const rows=spec.rows,k=c.w/925,cut=700*k,labels=rows.map(r=>`${r.label} · 대상 ${r.target}명 · 대응 ${r.matched}명${r.pre==null?' · 사전·사후 대응 자료 없음':''}`);
    const rateColors=rows.map(r=>(r.rate??0)<0?spec.colors.down:spec.colors.up);
    slide.addChart(T.BAR,[{name:'사전 평균 합계',labels,values:rows.map(r=>r.pre??0)},{name:'사후 평균 합계',labels,values:rows.map(r=>r.post??0)}],
      barBase({x:c.x,y:c.y,w:cut,h:c.h},{barDir:'bar',barGrouping:'clustered',barGapWidthPct:60,catAxisOrientation:'maxMin',chartColors:[spec.colors.pre,spec.colors.post],showValue:true,dataLabelPosition:'outEnd',valAxisMinVal:0,valAxisMaxVal:spec.scoreMax>1?spec.scoreMax:undefined,showTitle:true,title:spec.scoreMax>1?`사전·사후 평균 합계 (${spec.scoreMax}점)`:'사전·사후 평균 합계',titleFontSize:9,titleColor:AX.color,titleFontFace:AX.fontFace,layout:{x:.5,y:.14,w:.45,h:.78}}));
    slide.addChart(T.BAR,[{name:'변화율(%)',labels,values:rows.map(r=>r.rate??0)}],
      barBase({x:c.x+cut,y:c.y,w:c.w-cut,h:c.h},{barDir:'bar',barGrouping:'clustered',barGapWidthPct:120,catAxisOrientation:'maxMin',catAxisHidden:true,chartColors:rateColors,invertedColors:rateColors,showValue:true,dataLabelPosition:'outEnd',dataLabelFormatCode:'+0.0;-0.0;0.0',valAxisMinVal:-spec.rateMax,valAxisMaxVal:spec.rateMax,showTitle:true,title:'변화율 (%)',titleFontSize:9,titleColor:AX.color,titleFontFace:AX.fontFace,layout:{x:.08,y:.14,w:.84,h:.78}}));
  }
}

export async function buildReportPptx(PptxGenJS,root,{title='세컨플래닝 통합 분석보고서'}={}){
  const {slides,stats}=planReport(root);
  // A block taller than one slide would be cut off: never hand out such a file as a normal result.
  if(stats.oversize>0)throw Object.assign(Error('PPT 슬라이드보다 큰 내용이 있습니다.'),{code:'PPT_OVERSIZE',oversize:stats.oversize});
  for(const s of slides)for(const c of s.cmds)if(c.type==='svg')c.data=await svgToPng(c.el,c.w/IN,c.h/IN);
  const pptx=new PptxGenJS();
  pptx.defineLayout({name:'A4_LANDSCAPE',width:SLIDE_W,height:SLIDE_H});pptx.layout='A4_LANDSCAPE';
  pptx.title=title;pptx.subject='사전·사후 통합 분석';pptx.company='세컨플래닝';pptx.author='세컨플래닝';
  for(const s of slides){
    const slide=pptx.addSlide();slide.background={color:'FFFFFF'};
    for(const c of s.cmds){
      if(c.type==='cont')slide.addText(c.text,{x:MARGIN,y:MARGIN,w:SLIDE_W-2*MARGIN,h:CONT_PX*IN,fontSize:12,bold:true,color:'5D7074',margin:0,valign:'middle'});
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
