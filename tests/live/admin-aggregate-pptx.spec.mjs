// REQ-A-016 / 6-A3: editable PPTX of the admin aggregate report ("one report, two file formats"). Synthetic answers only, server code
// through the mock harness (no real Supabase). The PPTX is read back as an archive: slide size, nine analyses in order, figures equal
// to the server response and to the print copy, editable objects (text, tables) next to chart pictures, no private data, stale/failed blocking.
import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
import {routePptx,readPptx} from './pptx-support.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const TEMPLATE=JSON.parse(fs.readFileSync(new URL('../snapshot/fixture.json',import.meta.url),'utf8')).db[0];
const KEYS=['r1','r2','r3','r4','r5','r6','r7','r8','r9'];
const TITLES=['1. 사전·사후 결과','2. 사전·사후 상세','3. 서비스 만족도','4. 심리적 안정감','5. 호소문제의 변화','6. 컨설팅 기대 및 효과','7. 전반적인 만족도 및 개선요인','8. 첫 회기 컨설팅에 대한 기대','9. 기타 의견'];
// Titles also appear in the table of contents (slide 2) and the appendix: the analysis itself starts after cover, contents and overview.
const firstAt=(ppt,t)=>ppt.slides.findIndex((s,i)=>i>=3&&s.texts.includes(t));
const PRIVATE=['개인-','01012341234','응답원문','자유의견원문','결과원문','u-p0','pre-p0','post-p0','admin01','consult01'];
let O;
test.beforeAll(async()=>{
  const {OPT}=await import('../../src/js/03-options.js');
  O=Object.fromEntries(['d32','d33','d34','d35','d36'].map(k=>[k,OPT['expect.'+k]]));
});
const rng=seed=>{let x=seed;return ()=>(x=(x*1103515245+12345)%2147483648)/2147483648};
const pickN=(arr,n,r)=>{const a=[...arr],out=[];for(let k=0;k<n;k++)out.push(a.splice(Math.floor(r()*a.length),1)[0]);return out};
const answers=(seed,count)=>{const r=rng(seed);return Array.from({length:count},()=>Array.from({length:15},()=>Math.floor(r()*5)+1))};
function people(seed,count,{noSat=[],companies=['가 기업','나 기업']}={}){
  const pre=answers(seed,count),post=answers(seed+7,count),r=rng(seed+3),sc=()=>Math.floor(r()*5)+1;
  return pre.map((p,i)=>({pre:p,post:post[i],company:companies[i%companies.length],
    exp:{d32:pickN(O.d32,1,r),d33:pickN(O.d33,3,r),d34:pickN(O.d34,1,r),d35:pickN(O.d35,2,r),d36:pickN(O.d36,r()<.5?1:2,r)},
    sat:noSat.includes(i)?null:{q1:sc(),q2:sc(),q3a:sc(),q3b:sc(),q3c:sc(),q5fit:sc(),d32:pickN(O.d32,1,r),d33:pickN(O.d33,3,r),d34:pickN(O.d34,1,r),d35:pickN(O.d35,r()<.5?1:2,r),q7:pickN(['상담 시간·회기 수','결과 리포트 내용','특별히 없음'],1,r),q7txt:i%3?'자유의견원문 상담 도움':''}}));
}
const customerId='30000000-0000-4000-8000-000000000021';
function seed(list,{postEnabled=true}={}){
  const h=harness(),t=h.state.tables;t.participants.length=0;h.state.postEnabled=postEnabled;
  list.forEach((p,i)=>{
    const id='p'+String(i).padStart(3,'0');
    t.participants.push({id,organization_id:ids.org,counselor_user_id:ids.counselor,auth_user_id:'u-'+id,display_name:'개인-'+id,phone:'01012341234',company_name:p.company});
    t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:'submitted',answers:{reg:{name:'응답원문-'+id},pre:p.pre,expect:p.exp},result:{comment:'결과원문'}});
    if(p.post)t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'submitted',answers:{post:p.post,...(p.sat?{sat:p.sat}:{})}});
  });
  return h;
}
const get=(h,query='')=>h.call(h.aggregate.handleAdminAggregate,ids.admin,undefined,'GET','https://fixture.invalid/'+query);

test.describe('admin aggregate PPTX download',()=>{
  let server;
  test.beforeAll(async()=>{server=await serve('src')});
  test.afterAll(async()=>{await server.close()});
  async function open(page,h,{aggregate,pptx={}}={}){
    const calls=[];
    await page.addInitScript(()=>{window.printCalls=[];window.print=()=>{const el=document.getElementById('admin-aggregate-print');window.printCalls.push({container:!!el,sections:el?el.querySelectorAll('[data-aggp]').length:0,printing:document.body.classList.contains('agg-printing')})}});
    await page.route('**/main.js',route=>route.fulfill({contentType:'text/javascript',body:"import './live/app.js';"}));
    await page.route('https://tafrbtqjlrokdnhudswb.supabase.co/**',async route=>{
      const request=route.request(),u=new URL(request.url()),body=request.postDataJSON(),token=request.headers().authorization?.replace(/^Bearer /,'');
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}});
      calls.push(u.pathname+u.search);let result;const q='https://fixture.invalid/'+u.search;
      if(u.pathname.endsWith('/secondcareer-login')){const id=h.signIn(body.loginId,body.password)?.id;result=id?{status:200,data:{access_token:id,refresh_token:'refresh-'+id,expires_at:Math.floor(Date.now()/1000)+3600}}:{status:401,data:{error:'INVALID_CREDENTIALS'}}}
      else if(u.pathname.endsWith('/secondcareer-account'))result=await h.call(h.account.handleAccount,token,body,request.method());
      else if(u.pathname.endsWith('/secondcareer-admin-public-intake-links'))result=await h.call(h.publicIntakeLinks.handleAdminPublicIntakeLinks,token);
      else if(u.pathname.endsWith('/secondcareer-admin-progress'))result=await h.call(h.progress.handleAdminProgress,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-companies'))result=await h.call(h.companies.handleAdminCompanies,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-directory'))result=await h.call(h.directory.handleAdminDirectory,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-admin-aggregate'))result=aggregate?await aggregate(()=>h.call(h.aggregate.handleAdminAggregate,token,body,request.method(),q)):await h.call(h.aggregate.handleAdminAggregate,token,body,request.method(),q);
      else if(u.pathname.endsWith('/secondcareer-assessment'))result=await h.call(h.assessment,token,body,request.method(),q);
      else if(u.pathname==='/auth/v1/logout')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*'}});
      else throw Error('Unexpected API path: '+u.pathname);
      await route.fulfill({status:result.status,headers:{'Access-Control-Allow-Origin':'*','Content-Type':'application/json'},body:JSON.stringify(result.data)});
    });
    await routePptx(page,pptx);
    await page.goto(server.url);
    return calls;
  }
  async function login(page,id='admin01'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01')await page.locator('a[href="#admin-aggregate"]').click()}
  const sec=page=>page.locator('#admin-aggregate');
  const printButton=page=>sec(page).getByRole('button',{name:/통합보고서 9종 인쇄/});
  const openReport=async page=>{await login(page);await expect(sec(page).locator('[data-analysis-tab="r1"]')).toBeVisible()};
  const aggCalls=calls=>calls.filter(c=>c.includes('admin-aggregate')).length;
  // 6-D1-4: a customer condition is chosen in the condition list and applied with 분석 결과 조회 (candidate lookup, then analysis).
  const pickCompany=async(page,id)=>{const picker=sec(page).locator('[data-analysis-group="companyIds"]');await picker.locator('[data-analysis-action="filter"]').click();await picker.locator(`[data-analysis-field="companyIds"][value="${id}"]`).check()};
  const applyConditions=page=>sec(page).getByRole('button',{name:'분석 결과 조회'}).click();
  const pptButton=page=>sec(page).getByRole('button',{name:/PPT 다운로드/});
  async function download(page){
    const [dl]=await Promise.all([page.waitForEvent('download'),pptButton(page).click()]);
    return {name:dl.suggestedFilename(),buffer:fs.readFileSync(await dl.path())};
  }
  const norm=s=>s.replace(/\s+/g,' ').trim();
  const subsequence=(list,wanted)=>{let i=0;for(const t of list)if(i<wanted.length&&t===wanted[i])i++;return i===wanted.length};

  test('1 one report, two formats: the PPTX is an editable A4-landscape deck with the print copy\'s content, in order, with the server figures',async({page})=>{
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    const h=seed(people(11,9,{noSat:[2,5]})),data=(await get(h)).data;
    // 6-D1-4: the whole-scope analysis starts by itself on entry. The original "disabled until the report is opened" check is kept as
    // three states: query started (loading shown, no figures), query in progress (PPT and print stay disabled), query done (enabled).
    let openGate;const gate=new Promise(r=>{openGate=r});
    await open(page,h,{aggregate:async run=>{await gate;return run()}});
    await login(page);
    await expect(sec(page).locator('[data-analysis-loading]')).toBeVisible();
    await expect(sec(page).locator('[data-agg-tabs]')).toHaveCount(0);
    await expect(pptButton(page)).toBeDisabled();await expect(printButton(page)).toBeDisabled();
    await page.waitForTimeout(300);
    await expect(pptButton(page)).toBeDisabled();
    openGate();
    await expect(sec(page).locator('[data-analysis-loading]')).toHaveCount(0);
    await expect(pptButton(page)).toBeEnabled();
    // The print copy of the same response is the reference design.
    await printButton(page).click();
    const printed=await page.evaluate(()=>{const out=[],root=document.getElementById('admin-aggregate-print'),w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for(let n=w.nextNode();n;n=w.nextNode()){if(n.parentElement.closest('svg'))continue;const t=n.nodeValue.replace(/\s+/g,' ').trim();if(t)out.push(t)}return out});
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    const {name,buffer}=await download(page);fs.mkdirSync('test-results/pptx',{recursive:true});fs.writeFileSync('test-results/pptx/org.pptx',buffer);
    expect(name).toMatch(/^secondplanning-aggregate-report-\d{4}-\d{2}-\d{2}\.pptx$/);
    const ppt=await readPptx(buffer);
    expect(ppt.files).toEqual(expect.arrayContaining(['[Content_Types].xml','ppt/presentation.xml','docProps/core.xml']));
    expect(Math.abs(ppt.width-10692000)).toBeLessThan(400);expect(Math.abs(ppt.height-7560000)).toBeLessThan(400);   // A4 landscape 297x210 mm
    expect(ppt.slides.length).toBeGreaterThanOrEqual(9);
    // First slide: an independent cover with the report information (editable text, background picture only); the analyses start on slide 2.
    const first=ppt.slides[0].texts;
    for(const t of ['세컨플래닝 통합 분석보고서','대상 조직','테스트 기업','선택 고객사','집계 시각'])expect(first,t).toContain(t);
    expect(first.some(t=>t.includes('개인을 식별할 수 있는 정보는 포함하지 않습니다'))).toBe(true);
    expect(first).not.toContain(TITLES[0]);expect(ppt.slides[0].tables+ppt.slides[0].charts+ppt.slides[0].pictures).toBe(0);
    expect(ppt.slides[0].xml).toContain('<p:bg>');
    // Slide 2 is the table of contents, slide 3 the analysis overview with the detailed figures, the analyses start on slide 4.
    expect(ppt.slides[1].texts).toContain('목차');expect(ppt.slides[2].texts).toContain('분석 개요');
    for(const t of ['전체 분석 대상 인원','사전진단 제출 인원','유효 사전진단 응답 인원','사전·사후 참여 인원','만족도 응답 인원'])expect(ppt.slides[2].texts,t).toContain(t);
    expect(ppt.slides[3].texts).toContain(TITLES[0]);
    for(const t of ['사전진단 제출 인원','분석 조건 및 범위'])expect(ppt.slides.some((sl,i)=>i!==2&&sl.texts.includes(t)),t).toBe(false);
    expect(first.some(t=>/\d{4}\. \d{1,2}\. \d{1,2}\..*\(KST\)$/.test(t))).toBe(true);
    // Nine analyses in order, once each as a slide title.
    const at=TITLES.map(t=>firstAt(ppt,t));
    expect(at.every(i=>i>=0)).toBe(true);expect([...at].sort((a,b)=>a-b)).toEqual(at);expect(new Set(at).size).toBe(9);
    // The table of contents carries the real slide numbers (the number follows its title); every slide below the cover shows its own number.
    const toc=ppt.slides[1].texts;
    for(const [k,t] of TITLES.entries())expect(toc[toc.indexOf(t)+1],t).toBe(String(at[k]+1));
    expect(toc[toc.indexOf('분석 개요')+1]).toBe('3');
    for(const [i,sl] of ppt.slides.entries())if(i>0){const k=sl.texts.indexOf('The Human Data Center · www.humandc.co.kr · © 2026 JMCAREER');expect(sl.texts[k+1],'slide '+(i+1)).toBe(String(i+1))}
    // Same words as the printed report (chart pictures excluded): every text of the print copy is in the deck.
    const deck=norm(ppt.text.join(' '));
    for(const t of printed)expect(deck,t).toContain(t);
    // Server figures, in table order: 1번 areas and total, 3번 positive shares, 8번 options.
    const {r1,r3,r8,r9}=data.analyses;
    expect(subsequence(ppt.text,['사전_평균',...r1.areas.map(a=>String(a.pre)),String(r1.total.pre)])).toBe(true);
    expect(subsequence(ppt.text,['사후_평균',...r1.areas.map(a=>String(a.post)),String(r1.total.post)])).toBe(true);
    const part=k=>ppt.slides.slice(at[k],k<8?at[k+1]:ppt.slides.length).flatMap(s=>s.texts);
    const r3slide=part(2).join(' ');for(const q of [r3.q1,r3.q2])expect(r3slide).toContain(`${q.positive.pct}%`);
    const r8text=part(7);for(const o of r8.options)expect(r8text).toContain(o);
    for(const k of r9.keywords)expect(part(8)).toContain(k.label);
    // Editable objects next to chart pictures.
    const tablesIn=k=>ppt.slides.slice(at[k],k<8?at[k+1]:ppt.slides.length).reduce((n,s)=>n+s.tables,0);
    for(const k of [0,1,7])expect(tablesIn(k),TITLES[k]).toBeGreaterThanOrEqual(1);
    // Every object lies inside the slide (no clipped table, chart or text box).
    for(const [i,s] of ppt.slides.entries())for(const b of s.boxes)expect(b.x>=0&&b.y>=0&&b.x+b.w<=ppt.width+400&&b.y+b.h<=ppt.height+400,`slide ${i+1} ${JSON.stringify(b)}`).toBe(true);
    expect(ppt.slides.every(s=>s.shapes>=1)).toBe(true);
    // Charts are native PowerPoint charts (chart part + embedded workbook for "Edit Data"), no longer chart pictures.
    const nCharts=ppt.slides.reduce((n,s)=>n+s.charts,0);
    expect(nCharts).toBeGreaterThanOrEqual(8);expect(ppt.chartParts.length).toBe(nCharts);expect(ppt.embeddings.length).toBe(nCharts);
    expect(ppt.slides.reduce((n,s)=>n+s.pictures,0)).toBe(0);expect(ppt.media).toHaveLength(1);expect(ppt.media[0]).toMatch(/\.jpe?g$/);   // only the cover's slide background; no chart pictures
    expect(ppt.slides.reduce((n,s)=>n+s.texts.length,0)).toBeGreaterThan(200);
    // No personal data or raw opinions, no broken values.
    for(const v of PRIVATE)expect(ppt.everything,v).not.toContain(v);
    expect(ppt.text.join(' ')).not.toMatch(/NaN|undefined|Infinity|\[object/);
    expect(errors).toEqual([]);
    // Downloading does not print, reload or store anything.
    expect(await page.evaluate(()=>window.printCalls.length)).toBe(1);
    await expect(sec(page).locator('[data-analysis-output-status]')).toHaveText('PPT 파일을 내려받았습니다.');
    expect(await page.evaluate(()=>document.getElementById('admin-aggregate-ppt'))).toBeNull();
  });

  test('the same renamed inactive customer and its figures appear on screen, PDF and PPTX',async({page})=>{
    const h=seed(people(11,9)), t=h.state.tables, customer='이름이 바뀐 고객사';
    t.client_companies.push({id:customerId,name:customer,status:'inactive',organization_id:ids.org});
    for(const p of t.participants)if(p.company_name==='가 기업')p.company_id=customerId;
    const data=(await get(h,'?companyId='+customerId)).data;
    await open(page,h);await openReport(page);
    await pickCompany(page,customerId);await applyConditions(page);
    await expect(sec(page).locator('[data-agg-base]')).toContainText(' 사전·사후 참여자(n='+data.population.n+')');
    await expect(sec(page).locator('[data-analysis-applied]')).toContainText(customer);
    const summary=await sec(page).locator('[data-agg-base]').innerText();
    await printButton(page).click();
    const print=page.locator('#admin-aggregate-print');
    await expect(print.locator('[data-aggp-meta="분석 조건"]')).toContainText(customer);
    await expect(print.locator('[data-aggp="r1"] [data-agg-base]')).toHaveText(summary);
    const pdf=await page.pdf({preferCSSPageSize:true});
    expect(pdf.subarray(0,5).toString()).toBe('%PDF-');
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    const {buffer}=await download(page),ppt=await readPptx(buffer);
    expect(ppt.everything).toContain(customer);
    expect(norm(ppt.text.join(' '))).toContain(norm(summary));
    expect(subsequence(ppt.text,['사전_평균',...data.analyses.r1.areas.map(a=>String(a.pre)),String(data.analyses.r1.total.pre)])).toBe(true);
    expect(ppt.everything).not.toContain('가 기업');
  });

  test('2 empty results: every analysis still has its slide with the reason, no figures invented',async({page})=>{
    const h=seed([]);await open(page,h);await openReport(page);
    const {buffer}=await download(page),ppt=await readPptx(buffer);
    const at=TITLES.map(t=>firstAt(ppt,t));
    expect(at.every(i=>i>=0)).toBe(true);expect(new Set(at).size).toBe(9);
    const all=ppt.text.join(' ');
    expect(all).toContain('사전·사후를 모두 완료한 참여자가 아직 없습니다.');expect(all).toContain('8번 분석에 유효한 사전진단 응답자가 아직 없습니다.');
    expect(all).toContain('사전진단 제출 인원');expect(all).toContain('유효 사전진단 응답 인원');
    expect(all).not.toMatch(/NaN|undefined|Infinity/);expect(ppt.slides.reduce((n,s)=>n+s.pictures,0)).toBe(0);
    for(const v of PRIVATE)expect(ppt.everything,v).not.toContain(v);
  });

  test('3 long tables split over slides with the header repeated; nothing is taller than a slide; slide plan of the real report fits',async({page})=>{
    const h=seed(people(11,9,{noSat:[2,5]}));await open(page,h);await openReport(page);
    await printButton(page).click();
    const real=await page.evaluate(async()=>{
      const {planReport,PAGE_PX}=await import('/live/report-pptx.js');
      const holder=document.createElement('div');holder.id='admin-aggregate-ppt';holder.innerHTML=document.getElementById('admin-aggregate-print').innerHTML;document.body.appendChild(holder);
      const {slides,stats}=planReport(holder.firstElementChild);holder.remove();return {n:slides.length,stats,PAGE_PX};
    });
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    expect(real.stats.oversize).toBe(0);expect(real.PAGE_PX).toBeGreaterThan(600);expect(real.PAGE_PX).toBeLessThan(733);expect(real.n).toBeGreaterThanOrEqual(12);   // body height of a slide (A4 landscape less header and footer)
    const split=await page.evaluate(async()=>{
      const {planReport}=await import('/live/report-pptx.js');
      const body=Array.from({length:90},(_,i)=>`<tr><td>그룹 ${i+1}</td><td>1 / 1 / 0명</td><td>10</td><td>12</td><td>20%</td></tr>`).join('');
      const holder=document.createElement('div');holder.id='admin-aggregate-ppt';
      holder.innerHTML=`<article class="aggp"><header class="aggp-head"><h1>보고서</h1></header><section class="aggp-sec" data-aggp="r1"><h2 class="aggp-h">1. 사전사후 결과</h2><p class="hintline">본문</p></section><div class="aggp-summary" data-aggp-summary><h2>집단 비교·기간별 추이 요약</h2><h3>집단 비교</h3><table class="t"><thead><tr><th>대상</th><th>기준 인원</th><th>사전 합계</th><th>사후 합계</th><th>변화율</th></tr></thead><tbody>${body}</tbody></table><p class="hintline">끝 문구</p></div></article>`;
      document.body.appendChild(holder);
      const {slides,stats}=planReport(holder.firstElementChild);holder.remove();
      const cell=c=>c.text.map?c.text.map(r=>r.text).join(''):c.text;
      return {stats,slides:slides.map(s=>({title:s.title,first:s.cmds[0].type,tables:s.cmds.filter(c=>c.type==='table').map(c=>({head:cell(c.rows[0][0]),rows:c.rows.length,last:cell(c.rows[c.rows.length-1][0])})),texts:s.cmds.filter(c=>c.type==='text').map(c=>c.runs.map(r=>r.text).join(''))}))};
    });
    const summary=split.slides.filter(s=>s.title==='집단 비교·기간별 추이 요약');
    expect(summary.length).toBeGreaterThanOrEqual(3);expect(split.stats.oversize).toBe(0);
    expect(summary.slice(1).every(s=>s.texts.includes('집단 비교·기간별 추이 요약 (계속)'))).toBe(true);   // continuation slides keep the analysis title in the running header
    expect(summary.every(s=>s.texts.includes('집단 비교·기간별 추이 요약')||s.texts.includes('집단 비교·기간별 추이 요약 (계속)'))).toBe(true);
    const chunks=summary.flatMap(s=>s.tables);
    expect(chunks.every(t=>t.head==='대상')).toBe(true);
    expect(chunks.reduce((n,t)=>n+t.rows-1,0)).toBe(90);                       // every body row exactly once
    expect(chunks.at(-1).last).toBe('그룹 90');expect(summary.at(-1).texts).toContain('끝 문구');
    expect(split.slides[0].texts.includes('본문')||split.slides.some(s=>s.texts.includes('본문'))).toBe(true);
  });

  test('4 stale or failed generation never downloads: reload during generation, library failure, status messages',async({page})=>{
    let release;const hold=new Promise(r=>{release=r});
    const h=seed(people(11,9,{noSat:[2,5]}));await open(page,h,{pptx:{hold}});await openReport(page);
    let downloads=0;page.on('download',()=>{downloads++});
    await pptButton(page).click();
    await expect(sec(page).locator('[data-analysis-output-status]')).toHaveText('PPT 파일을 만들고 있습니다.');
    // The result is reloaded while the file is still being prepared: the old result must not be downloaded.
    await sec(page).getByRole('button',{name:'분석 결과 조회'}).click();
    release();await expect(sec(page).locator('[data-analysis-tab="r1"]')).toBeVisible();
    await page.waitForTimeout(1500);expect(downloads).toBe(0);
    await expect(sec(page).locator('[data-analysis-output-status]')).not.toHaveText('PPT 파일을 내려받았습니다.');
    // After the reload the new result downloads normally.
    const {buffer}=await download(page);expect((await readPptx(buffer)).slides.length).toBeGreaterThanOrEqual(9);expect(downloads).toBe(1);
  });

  test('5 library failure gives a message and no file; logout removes the button and the work in progress',async({page})=>{
    const h=seed(people(11,9));await open(page,h,{pptx:{fail:true}});await openReport(page);
    let downloads=0;page.on('download',()=>{downloads++});
    await pptButton(page).click();
    await expect(sec(page).locator('[data-analysis-output-status]')).toHaveText('PPT 파일을 만들지 못했습니다. 다시 시도해 주세요.');
    expect(downloads).toBe(0);await expect(pptButton(page)).toBeEnabled();
    expect(await page.evaluate(()=>document.getElementById('admin-aggregate-ppt'))).toBeNull();
  });
  test('6 a block taller than a slide is never handed out as a normal file',async({page})=>{
    const h=seed(people(11,9));await open(page,h);await openReport(page);
    let downloads=0;page.on('download',()=>{downloads++});
    await page.addStyleTag({content:'#admin-aggregate-ppt .aggp-sec[data-aggp="r1"] .tiles{height:900px!important}'});
    await pptButton(page).click();
    await expect(sec(page).locator('[data-analysis-output-status]')).toContainText('PPT 슬라이드 한 장보다 커서 PPT 파일을 만들지 않았습니다');
    await page.waitForTimeout(800);expect(downloads).toBe(0);
    expect(await page.evaluate(()=>document.getElementById('admin-aggregate-ppt'))).toBeNull();
    await expect(pptButton(page)).toBeEnabled();
    // Converter level: the build itself refuses, with a code the screen turns into the message.
    const code=await page.evaluate(async()=>{
      const [{default:P},{buildReportPptx}]=await Promise.all([import('pptxgenjs'),import('/live/report-pptx.js')]);
      const holder=document.createElement('div');holder.id='admin-aggregate-ppt';
      holder.innerHTML='<article class="aggp"><header class="aggp-head"><h1>보고서</h1></header><section class="aggp-sec"><h2 class="aggp-h">1. 사전사후 결과</h2><div style="height:1200px">큼</div></section></article>';
      document.body.appendChild(holder);
      try{await buildReportPptx(P,holder.firstElementChild);return 'built'}catch(e){return e.code}finally{holder.remove()}
    });
    expect(code).toBe('PPT_OVERSIZE');
  });

  test('7 logout during generation drops the file',async({page})=>{
    let release;const hold=new Promise(r=>{release=r});
    const h=seed(people(11,9));await open(page,h,{pptx:{hold}});await openReport(page);
    let downloads=0;page.on('download',()=>{downloads++});
    await pptButton(page).click();
    await expect(sec(page).locator('[data-analysis-output-status]')).toHaveText('PPT 파일을 만들고 있습니다.');
    await page.evaluate(()=>logout());await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();
    release();await page.waitForTimeout(1500);expect(downloads).toBe(0);
    expect(await page.evaluate(()=>document.getElementById('admin-aggregate-ppt'))).toBeNull();
  });
  // TESTS
});
