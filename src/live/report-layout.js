// Page layout shared by the PDF and the PPTX of the aggregate report ("one report, two file formats").
// adminAggregatePrintView() renders the report once as plain DOM (cover, table of contents, overview, three PARTs of analyses,
// optional comparison/trend, appendix). This module measures that DOM in an off-screen holder that is exactly one page body wide and cuts it
// into pages: a title, its chart, legend and table stay together (break-after:avoid chains of the print stylesheet), a group that does not fit
// the rest of a page moves to the next one whole, long tables split by rows with their header rows repeated. The same page list gives
//  - the PDF: renderPdfPages() builds one fixed A4 landscape box per page (header, body, footer) that the browser prints as is, and
//  - the PPTX: report-pptx.js turns the same pages into slides,
// so both files have the same pages, the same page numbers and the table of contents is exact in both. Nothing here reads or changes figures.
const PX_MM=96/25.4;
export const PAGE_W_PX=297*PX_MM, PAGE_H_PX=210*PX_MM;                 // A4 landscape
export const PAD_X=24, PAD_Y=20;                                      // outer safety margin (about 6 mm / 5 mm)
export const HEAD_H=56, FOOT_H=22, FOOT_GAP=6;                        // running header and footer
export const BODY_W=1074, BODY_TOP=PAD_Y+HEAD_H;
export const BODY_PX=Math.floor(PAGE_H_PX-PAD_Y-FOOT_H-FOOT_GAP-BODY_TOP);   // body height of one page in DOM pixels
const GAP_MAX=40;

const visible=(el,cs)=>cs.display!=='none'&&cs.visibility!=='hidden';
const flatten=units=>units.flatMap(u=>u.classList?.contains('aggp-group')?[...u.children]:[u]);
function bundleEnd(units,i){
  let j=i;
  while(j<units.length-1&&getComputedStyle(units[j]).breakAfter==='avoid')j++;
  return j;
}
const tableOf=unit=>unit.tagName==='TABLE'?unit:unit.matches('.scroll')&&unit.children.length===1&&unit.firstElementChild.tagName==='TABLE'?unit.firstElementChild:null;

// Column grid from the real cell edges, so colspan/rowspan tables keep their geometry (also used for split PDF tables and PPT tables).
export function columnWidths(table,rows){
  const tr=table.getBoundingClientRect(),cells=rows.flatMap(row=>[...row.cells]);
  const edges=[...new Set(cells.flatMap(c=>{const b=c.getBoundingClientRect();return [Math.round(b.left),Math.round(b.right)]}).concat([Math.round(tr.left),Math.round(tr.right)]))].sort((a,b)=>a-b);
  const grid=edges.filter((e,i)=>i===0||e-edges[i-1]>0);
  return {grid,widths:grid.slice(1).map((e,i)=>e-grid[i])};
}

function placeTable(unit,table,gap,pageNow,newPage,stats){
  const rows=[...table.rows],head=table.tHead?table.tHead.rows.length:(()=>{let n=0;while(n<rows.length&&[...rows[n].cells].every(c=>c.tagName==='TH'))n++;return n})();
  const H=i=>rows[i].getBoundingClientRect().height,headH=rows.slice(0,head).reduce((s,r)=>s+r.getBoundingClientRect().height,0);
  let i=head;
  for(;;){
    const pg=pageNow(),y=pg.cursor+(pg.hasContent?gap:0);
    let n=0,used=headH;
    while(i+n<rows.length&&y+used+H(i+n)<=BODY_PX){used+=H(i+n);n++}
    if(n===0&&i<rows.length){
      if(pg.hasContent){newPage(true);gap=0;continue}
      n=1;used+=H(i);stats.oversize++;
    }
    pg.items.push({unit,table,rows:[...rows.slice(0,head),...rows.slice(i,i+n)],whole:i===head&&i+n>=rows.length,y,h:used});
    pg.cursor=y+used;pg.hasContent=true;i+=n;gap=0;
    if(i>=rows.length)break;
    newPage(true);
  }
}

function layoutGroup(g,pages,stats,anchors){
  const units=flatten([...g.extra,...[...g.el.children].filter(u=>!u.matches('.aggp-h,.rbase'))]);
  let page;
  const newPage=cont=>{page={kind:'body',group:g,cont,items:[],cursor:0,hasContent:false};pages.push(page);return page};
  const mark=id=>{if(id&&!anchors[id])anchors[id]=page};
  newPage(false);mark(g.el.dataset.aggpAnchor);
  let prevBottom=null,bundleLast=-1;
  for(const [index,unit] of units.entries()){
    const r=unit.getBoundingClientRect(),cs=getComputedStyle(unit);
    if(!visible(unit,cs)||(!r.width&&!r.height))continue;
    let gap=prevBottom===null?0:Math.max(0,Math.min(GAP_MAX,r.top-prevBottom));
    prevBottom=r.bottom;
    if(index>bundleLast){
      // A chain of avoid-break units (title, chart, legend, table) that fits one page but not the rest of this one starts the next page.
      bundleLast=bundleEnd(units,index);
      const y0=page.cursor+(page.hasContent?gap:0),h=units[bundleLast].getBoundingClientRect().bottom-r.top;
      if(bundleLast>index&&page.hasContent&&y0+h>BODY_PX&&h<=BODY_PX){newPage(true);gap=0}
    }
    const table=tableOf(unit);
    if(table){placeTable(unit,table,gap,()=>page,newPage,stats);continue}
    let y=page.cursor+(page.hasContent?gap:0);
    if(page.hasContent&&y+r.height>BODY_PX){newPage(true);y=0}
    if(r.height>BODY_PX)stats.oversize++;
    page.items.push({unit,y,h:r.height});
    mark(unit.dataset.aggpAnchor||unit.querySelector('[data-aggp-anchor]')?.dataset.aggpAnchor);
    page.cursor=y+r.height;page.hasContent=true;
  }
}

export function layoutReport(root){
  const stats={oversize:0},pages=[],anchors={};
  const cover=root.querySelector(':scope > .aggp-cover'),legacyHead=cover?null:root.querySelector(':scope > .aggp-head');
  if(cover)pages.push({kind:'cover',el:cover,items:[],group:{title:'표지',label:'',base:''}});
  const groups=[...root.children].filter(e=>e!==cover&&e!==legacyHead&&(e.dataset.aggpTitle!==undefined||e.matches('.aggp-sec,.aggp-summary')));
  groups.forEach((el,i)=>{
    const title=el.dataset.aggpTitle||el.querySelector('.aggp-h,h2')?.textContent.trim()||'';
    const base=(el.querySelector(':scope > .rbase')?.textContent||'').replace(/\s+/g,' ').trim();
    layoutGroup({el,title,label:el.dataset.aggpLabel||'',base,extra:i===0&&legacyHead?[legacyHead]:[]},pages,stats,anchors);
  });
  const body=pages.filter(p=>p.kind==='cover'||p.items.length);
  body.forEach((p,i)=>{p.no=i+1});
  return {pages:body,anchors:Object.fromEntries(Object.entries(anchors).filter(([,p])=>p.no).map(([k,p])=>[k,p.no])),stats,org:root.dataset.aggpOrg||''};
}

// Page numbers shown in the table of contents and in the references to the appendix.
export function fillPageNumbers(root,anchors){
  root.querySelectorAll('[data-aggp-pageno]').forEach(e=>{const v=anchors[e.dataset.aggpPageno];e.textContent=v?String(v):'-'});
}
// The numbers are text inside the measured content, so lay out again until they no longer change anything.
export function layoutStable(root){
  let prev=null,res;
  for(let i=0;i<4;i++){
    res=layoutReport(root);fillPageNumbers(root,res.anchors);
    const key=JSON.stringify([res.anchors,res.pages.length]);
    if(key===prev)break;prev=key;
  }
  return res;
}

// Header and footer texts of one page; the PDF (HTML) and the PPTX (text boxes) both draw exactly these.
export function chromeOf(pg,res){
  const g=pg.group;
  return {label:g.label||'',title:g.title+(pg.cont?' (계속)':''),base:g.base||'',brand:'세컨플래닝 SECOND PLANNING',
    footL:`${res.org?res.org+' · ':''}세컨플래닝 통합 분석보고서`,footC:'The Human Data Center · www.humandc.co.kr · © 2026 JMCAREER',no:String(pg.no)};
}

const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e};
// PDF: one fixed A4 landscape box per page. Items are placed in flow with the gaps the layout measured, so the printed page is the measured page.
export function renderPdfPages(res){
  const root=make('div','aggp aggp-pages');
  for(const pg of res.pages){
    const page=make('section','aggp-page');
    if(pg.kind==='cover'){page.classList.add('aggp-page-cover');page.appendChild(pg.el);root.appendChild(page);continue}
    const c=chromeOf(pg,res),head=make('header','aggp-ph'),top=make('div','aggp-ph-top'),main=make('div','aggp-ph-main'),foot=make('footer','aggp-pf');
    top.append(make('span','aggp-ph-label',c.label),make('span','aggp-ph-brand',c.brand));
    main.append(make('h2','',c.title),make('span','aggp-ph-base',c.base));head.append(top,main);
    foot.append(make('span','aggp-pf-l',c.footL),make('span','aggp-pf-c',c.footC),make('b','aggp-pf-n',c.no));
    const body=make('div','aggp-pb'),shell=pg.group.el.cloneNode(false);
    shell.classList.add('aggp-shell');
    let prevEnd=0;
    for(const it of pg.items){
      let node=it.unit;
      if(it.table&&!it.whole){
        const {widths}=columnWidths(it.table,it.rows),clone=it.table.cloneNode(false),cols=document.createElement('colgroup'),tb=document.createElement('tbody');
        widths.forEach(w=>{const col=document.createElement('col');col.style.width=w+'px';cols.appendChild(col)});
        it.rows.forEach(r=>tb.appendChild(r.cloneNode(true)));
        clone.style.tableLayout='fixed';clone.style.width=widths.reduce((a,b)=>a+b,0)+'px';clone.append(cols,tb);node=clone;
      }
      node.style.marginTop=Math.max(0,it.y-prevEnd)+'px';node.style.marginBottom='0';
      prevEnd=it.y+it.h;shell.appendChild(node);
    }
    body.appendChild(shell);page.append(head,body,foot);root.appendChild(page);
  }
  return root;
}
