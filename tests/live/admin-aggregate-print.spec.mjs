// REQ-A-016 / REQ-A-006 (printing): the whole admin aggregate report, printed from the response the
// screen already loaded. Synthetic answers only, server code through the mock harness (no real Supabase).
// Checks: all nine analyses in order from any tab, the same markup as each screen tab, company filter,
// Base/denominator notes, zero and disabled-post states, loading/failure/stale blocking, no personal data
// or raw opinions, A4 PDF layout (no clipping, no horizontal overflow) and the screen state after printing.
import {test,expect} from '@playwright/test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {serve} from '../tools/serve-static.mjs';
const {harness,ids}=createRequire(import.meta.url)('./server-harness.cjs');
const TEMPLATE=JSON.parse(fs.readFileSync(new URL('../snapshot/fixture.json',import.meta.url),'utf8')).db[0];
const views=()=>import('../../src/live/admin-aggregate-view.js');
const KEYS=['r1','r2','r3','r4','r5','r6','r7','r8','r9'];
// Submission report titles (PART 01-03); the screen keeps its own tab names.
const TITLES=['1. 사전·사후 결과','2. 사전·사후 상세','3. 서비스 만족도','4. 심리적 안정감','5. 호소문제의 변화','6. 컨설팅 기대 및 효과','7. 전반적인 만족도 및 개선요인','8. 첫 회기 컨설팅에 대한 기대','9. 기타 의견'];
const ALL_TITLES=['목차','분석 개요',...TITLES,'부록. 지표 정의 및 통계 산출 기준'];
// The calculation-basis paragraphs moved to the appendix; the body keeps a reference to it.
const METHOD=/<p class="hintline" data-agg-method(?:="")?>[\s\S]*?<\/p>/g,REF=/<p class="aggp-ref"[\s\S]*?<\/p>/;
const bodyOf=html=>html.replace(REF,'');
// Values that must never reach the report: names, phone, login/participant/auth IDs, raw answers and opinions.
const PRIVATE=['개인-','01012341234','응답원문','자유의견원문','결과원문','u-p0','pre-p0','post-p0','admin01','consult01'];

const rng=seed=>{let x=seed;return ()=>(x=(x*1103515245+12345)%2147483648)/2147483648};
const pickN=(arr,n,r)=>{const a=[...arr],out=[];for(let k=0;k<n;k++)out.push(a.splice(Math.floor(r()*a.length),1)[0]);return out};
const answers=(seed,count)=>{const r=rng(seed);return Array.from({length:count},()=>Array.from({length:15},()=>Math.floor(r()*5)+1))};
let O;
test.beforeAll(async()=>{
  const {OPT}=await import('../../src/js/03-options.js');
  O=Object.fromEntries(['d32','d33','d34','d35','d36'].map(k=>[k,OPT['expect.'+k]]));
});
function people(seed,count,{noSat=[],companies=['가 기업','나 기업']}={}){
  const pre=answers(seed,count),post=answers(seed+7,count),r=rng(seed+3),sc=()=>Math.floor(r()*5)+1;
  return pre.map((p,i)=>({pre:p,post:post[i],company:companies[i%companies.length],
    exp:{d32:pickN(O.d32,1,r),d33:pickN(O.d33,3,r),d34:pickN(O.d34,1,r),d35:pickN(O.d35,2,r),d36:pickN(O.d36,r()<.5?1:2,r)},
    sat:noSat.includes(i)?null:{q1:sc(),q2:sc(),q3a:sc(),q3b:sc(),q3c:sc(),q5fit:sc(),d32:pickN(O.d32,1,r),d33:pickN(O.d33,3,r),d34:pickN(O.d34,1,r),d35:pickN(O.d35,r()<.5?1:2,r),q7:pickN(['상담 시간·회기 수','결과 리포트 내용','특별히 없음'],1,r),q7txt:i%3?'자유의견원문 상담 도움':''}}));
}
const companyIds=new Map([['가 기업','30000000-0000-4000-8000-000000000001'],['나 기업','30000000-0000-4000-8000-000000000002']]);
const companyQuery=name=>'?companyId='+companyIds.get(name);
function seed(list,{postEnabled=true}={}){
  const h=harness(),t=h.state.tables;t.participants.length=0;h.state.postEnabled=postEnabled;
  t.client_companies.push(...[...companyIds].map(([name,id])=>({id,name,status:'active',organization_id:ids.org})));
  list.forEach((p,i)=>{
    const id='p'+String(i).padStart(3,'0');
    t.participants.push({id,organization_id:ids.org,counselor_user_id:ids.counselor,auth_user_id:'u-'+id,display_name:'개인-'+id,phone:'01012341234',company_name:p.company,company_id:companyIds.get(p.company)??null});
    t.assessments.push({id:'pre-'+id,participant_id:id,phase:'pre',status:'submitted',answers:{reg:{name:'응답원문-'+id},pre:p.pre,expect:p.exp},result:{comment:'결과원문'}});
    if(p.post)t.assessments.push({id:'post-'+id,participant_id:id,phase:'post',status:'submitted',answers:{post:p.post,...(p.sat?{sat:p.sat}:{})}});
  });
  return h;
}
const get=(h,query='')=>h.call(h.aggregate.handleAdminAggregate,ids.admin,undefined,'GET','https://fixture.invalid/'+query);
// The analysis part of the screen for one tab: everything after the tab bar up to the end of the result section.
const screenPart=html=>{const i=html.indexOf('aria-label="분석 항목"');return html.slice(html.indexOf('</div>',i)+6,html.lastIndexOf('</section>')).trim()};
const sectionPart=(html,k)=>{const s=html.indexOf(`data-aggp="${k}"`),a=html.indexOf('</h2>',s)+5;return html.slice(a,html.indexOf('</section>',a))};

test('1·2·3·5 print view holds all nine analyses in order, each equal to its screen tab, from any tab',async()=>{
  const {tabParts,adminAggregatePrintView}=await views();
  const h=seed(people(11,9,{noSat:[2,5]})),data=(await get(h)).data;
  const printed=adminAggregatePrintView(data,{organizationName:'테스트 기업'});
  expect([...printed.matchAll(/data-aggp="(r\d)"/g)].map(m=>m[1])).toEqual(KEYS);
  expect([...printed.matchAll(/<h2 class="aggp-h">([^<]*)<\/h2>/g)].map(m=>m[1])).toEqual(ALL_TITLES);
  for(const k of KEYS){
    expect(bodyOf(sectionPart(printed,k)),k).toBe(tabParts(data,k).replace(METHOD,''));
    expect(sectionPart(printed,k),k).toContain('data-agg-base');
  }
  // The open tab does not matter: the printed copy only depends on the data.
  expect(new Set(KEYS.map(()=>adminAggregatePrintView(data,{organizationName:'테스트 기업'}))).size).toBe(1);
  expect(printed).toContain('세컨플래닝 통합 분석보고서');
  expect(printed).toContain('<dd data-aggp-meta="대상 조직">테스트 기업</dd>');
  expect(printed).toContain('<dd data-aggp-meta="선택 고객사">조직 전체</dd>');
  expect(printed).toContain(`<dd data-aggp-meta="사전·사후 참여 인원">${data.population.n}명</dd>`);
  expect(printed).toContain(`<dd data-aggp-meta="만족도 응답 인원">${data.population.satN}명</dd>`);
  expect(printed).toContain(`<dd data-aggp-meta="유효 사전진단 응답 인원">${data.prePopulation.n}명</dd>`);
  // Base and denominators stay as on the screens: satisfaction screens use satN, 8 uses the pre population.
  expect(sectionPart(printed,'r1')).toContain(`사전·사후 참여자(n=${data.population.n}), 단위: 명]`);
  for(const k of ['r3','r7','r9'])expect(sectionPart(printed,k)).toContain(`만족도 응답 n=${data.population.satN}`);
  for(const k of ['r4','r5','r6'])expect(sectionPart(printed,k)).toContain(`만족도 응답 n=${data.population.detailN}`);
  expect(sectionPart(printed,'r8')).toContain(`8번 유효 사전진단 응답자(n=${data.prePopulation.n})`);
  const appendix=printed.slice(printed.indexOf('data-aggp-appendix'));
  for(const k of KEYS){expect(sectionPart(printed,k),k).not.toContain('data-agg-method');expect(appendix,k).toContain(`data-aggp-anchor="appendix:${k}"`);expect(sectionPart(printed,k),k).toContain(`data-aggp-pageno="appendix:${k}"`)}
  expect(appendix.match(/data-agg-method/g).length).toBe(KEYS.length);
  expect(sectionPart(printed,'r9')).toContain('자유 의견 원문과 발췌문은 제공하지 않습니다');
  for(const v of PRIVATE)expect(printed,v).not.toContain(v);
  expect(printed).not.toMatch(/NaN|undefined|Infinity/);
  // No organization name from the server: nothing is made up.
  const unnamed=adminAggregatePrintView(data);
  expect(unnamed).toContain('<dd data-aggp-meta="대상 조직">관리자 계정의 소속 조직 (조직명 정보 없음)</dd>');
  expect(adminAggregatePrintView(data,{organizationName:'<b>x</b>'})).toContain('&lt;b&gt;x&lt;/b&gt;');
});

test('4 company filter: the printed copy carries only that company\'s server figures',async()=>{
  const {adminAggregatePrintView}=await views();
  const h=seed(people(11,9,{noSat:[2,5]})),all=(await get(h)).data,co=(await get(h,companyQuery('가 기업'))).data;
  const printed=adminAggregatePrintView(co);
  expect(co.population.n).toBeLessThan(all.population.n);
  expect(printed).toContain('<dd data-aggp-meta="선택 고객사">가 기업</dd>');
  expect(printed).toContain(`data-aggp-company="${companyIds.get('가 기업')}"`);
  expect(sectionPart(printed,'r1')).toContain(`[Base: 가 기업 사전·사후 참여자(n=${co.population.n})`);
  expect(sectionPart(printed,'r8')).toContain(`[Base: 가 기업 8번 유효 사전진단 응답자(n=${co.prePopulation.n})`);
  expect(printed).not.toContain('조직 전체');
  expect(sectionPart(printed,'r1')).toContain(`<b>${co.population.n}명</b>`);
});

test('6·7 zero population and missing satisfaction print reasons; closed intake preserves submitted figures',async()=>{
  const {adminAggregatePrintView}=await views();
  const noFigures=s=>expect(s).not.toMatch(/<svg|class="tiles|class="hbrow|<table|NaN/);
  const off=(await get(seed(people(11,9),{postEnabled:false}))).data;
  const on=(await get(seed(people(11,9)))).data;
  expect(adminAggregatePrintView(off)).toBe(adminAggregatePrintView({...on,generatedAt:off.generatedAt}));
  const noSat=adminAggregatePrintView((await get(seed(people(11,4,{noSat:[0,1,2,3]})))).data);
  expect(sectionPart(noSat,'r1')).toContain('<svg');
  for(const k of ['r3','r4','r5','r6','r7','r9']){expect(sectionPart(noSat,k),k).toContain('사후 만족도 설문에 응답한 참여자가 아직 없습니다.');noFigures(sectionPart(noSat,k))}
  const zero=adminAggregatePrintView((await get(seed([]))).data);
  for(const k of KEYS.filter(k=>k!=='r8')){expect(sectionPart(zero,k),k).toContain('사전·사후를 모두 완료한 참여자가 아직 없습니다.');noFigures(sectionPart(zero,k))}
  expect(sectionPart(zero,'r8')).toContain('8번 분석에 유효한 사전진단 응답자가 아직 없습니다.');
  for(const [k,v] of [['사전진단 제출 인원','0명'],['유효 사전진단 응답 인원','0명'],['사전·사후 참여 인원','0명'],['만족도 응답 인원','0명']])expect(zero).toContain(`<dd data-aggp-meta="${k}">${v}</dd>`);
});

test.describe('admin aggregate printing in the browser',()=>{
  let server;
  test.beforeAll(async()=>{server=await serve('src')});
  test.afterAll(async()=>{await server.close()});
  async function open(page,h,{aggregate}={}){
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
    await page.goto(server.url);
    return calls;
  }
  async function login(page,id='admin01'){await page.locator('#lg-id').fill(id);await page.locator('#lg-pw').fill('Fixture-password-123!');await page.getByRole('button',{name:'로그인',exact:true}).click();if(id==='admin01')await page.locator('a[href="#admin-aggregate"]').click()}
  const sec=page=>page.locator('#admin-aggregate');
  const printButton=page=>sec(page).getByRole('button',{name:/통합보고서 9종 인쇄/});
  const openReport=async page=>{await login(page);await expect(sec(page).locator('[data-analysis-tab="r1"]')).toBeVisible()};
  const aggCalls=calls=>calls.filter(c=>c.includes('admin-aggregate')).length;
  // Layout in print media: page count, and every analysis block inside the A4 content width and shorter than a page.
const mediaBoxes=pdf=>[...pdf.toString('latin1').matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(m=>[+m[1],+m[2]]);
  // The report is printed as fixed A4 landscape pages (#admin-aggregate-pages, cut by report-layout.js, the same layout the PPTX uses).
  // Checks every page box, that nothing sticks out of its page or body, that the table of contents numbers are the real page numbers, and the PDF page count.
  async function printLayout(page){
    const viewport=page.viewportSize();await page.setViewportSize({width:733,height:1000});await page.emulateMedia({media:'print'});
    const layout=await page.evaluate(()=>{
      const root=document.getElementById('admin-aggregate-pages'),pages=[...root.querySelectorAll(':scope > .aggp-page')],over=[],toc=[];
      pages.forEach((pg,i)=>{
        const pr=pg.getBoundingClientRect(),body=pg.querySelector('.aggp-pb')?.getBoundingClientRect();
        for(const el of pg.querySelectorAll('*')){const r=el.getBoundingClientRect();if(!r.width&&!r.height)continue;
          if(r.right>pr.right+0.5||r.bottom>pr.bottom+0.5||r.left<pr.left-0.5||r.top<pr.top-0.5)over.push((i+1)+':'+el.tagName+'.'+el.className);
          else if(body&&el.closest('.aggp-shell')&&r.bottom>body.bottom+1)over.push((i+1)+':body:'+el.tagName+'.'+el.className)}
      });
      const firstPage=key=>pages.findIndex(pg=>pg.querySelector('[data-aggp-anchor="'+key+'"]')||pg.matches('[data-aggp-anchor="'+key+'"]'))+1;
      for(const n of root.querySelectorAll('[data-aggp-pageno]')){const k=n.dataset.aggpPageno;if(n.closest('.aggp-toc-list')||n.closest('.aggp-ref'))toc.push({key:k,shown:n.textContent.trim(),real:firstPage(k),foot:pages[firstPage(k)-1]?.querySelector('.aggp-pf-n')?.textContent})}
      const app=getComputedStyle(document.getElementById('app')).display,shown=getComputedStyle(root).display;
      const scroll=[...root.querySelectorAll('.scroll')].map(e=>e.scrollWidth-e.clientWidth);
      return {domPages:pages.length,over,toc,app,shown,scroll,hidden:getComputedStyle(document.getElementById('admin-aggregate-print')).display,text:root.innerText,firstIsCover:pages[0].classList.contains('aggp-page-cover'),heads:pages.slice(1).map(pg=>pg.querySelector('.aggp-ph h2')?.textContent)};
    });
    const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true});
    await page.emulateMedia({media:null});await page.setViewportSize(viewport);
    const s=pdf.toString('latin1');
    const counts=[...s.matchAll(/\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/g)].map(m=>+m[1]).concat([...s.matchAll(/\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages/g)].map(m=>+m[1]));
    return {...layout,pages:counts.length?Math.max(...counts):null,pdf};
  }
  const tocMatches=layout=>{expect(layout.toc.length).toBeGreaterThan(10);for(const t of layout.toc){expect(t.real,t.key).toBeGreaterThan(2);expect(t.shown,t.key).toBe(String(t.real));expect(t.foot,t.key).toBe(String(t.real))}};

  test('2·3·10·11 print from tab 5: nine analyses equal to the screens, A4 PDF without clipping, screen state kept',async({page},testInfo)=>{
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    const h=seed(people(11,9,{noSat:[2,5]})),calls=await open(page,h);await openReport(page);
    await expect(printButton(page)).toBeEnabled();
    // Screen markup of each tab, read from the live page before printing.
    const screens={};
    for(const k of KEYS){await sec(page).locator(`[data-analysis-tab="${k}"]`).click();await expect(sec(page).locator(`[data-analysis-tab="${k}"]`)).toHaveAttribute('aria-selected','true');screens[k]=screenPart(await sec(page).innerHTML())}
    await sec(page).locator('[data-analysis-tab="r5"]').click();
    const storage=await page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage}]));
    await printButton(page).click();
    await expect.poll(()=>page.evaluate(()=>window.printCalls)).toEqual([{container:true,sections:9,printing:true}]);
    expect(aggCalls(calls)).toBe(1);
    const root=page.locator('#admin-aggregate-print');
    await expect(root).toBeHidden();
    expect(await root.locator('[data-aggp]').evaluateAll(els=>els.map(e=>e.dataset.aggp))).toEqual(KEYS);
    expect(await root.locator('.aggp-h').allTextContents()).toEqual(ALL_TITLES);
    for(const k of KEYS)expect(bodyOf(sectionPart(await root.innerHTML(),k)),k).toBe(screens[k].replace(METHOD,''));
    await expect(root.locator('[data-aggp-meta="대상 조직"]')).toHaveText('테스트 기업');
    await expect(root.locator('[data-aggp-meta="선택 고객사"]')).toHaveText('조직 전체');
    const layout=await printLayout(page);
    expect(layout.app).toBe('none');expect(layout.shown).toBe('block');expect(layout.hidden).toBe('none');
    expect(layout.over).toEqual([]);expect(layout.scroll.every(v=>v<=0)).toBe(true);
    expect(layout.firstIsCover).toBe(true);expect(layout.heads[0]).toBe('목차');expect(layout.heads[1]).toBe('분석 개요');expect(layout.heads[2]).toBe(TITLES[0]);   // cover, contents, overview, then the analyses
    tocMatches(layout);
    expect(layout.pages).toBe(layout.domPages);                                    // the browser adds and drops no page
    const boxes=mediaBoxes(layout.pdf);expect(boxes.length).toBeGreaterThanOrEqual(9);
    for(const [w,h] of boxes){expect(w).toBeGreaterThan(h);expect(Math.abs(w-841.9)).toBeLessThan(2);expect(Math.abs(h-595.3)).toBeLessThan(2)}
    expect(layout.pages).toBeGreaterThanOrEqual(12);expect(layout.pages).toBeLessThanOrEqual(22);
    for(const t of TITLES)expect(layout.text).toContain(t);
    for(const v of PRIVATE)expect(layout.text,v).not.toContain(v);
    expect(layout.text).not.toMatch(/NaN|undefined/);
    fs.writeFileSync(testInfo.outputPath('aggregate-report.pdf'),layout.pdf);
    // After printing: the copy is gone, the tab and company stay, nothing was stored, no new request.
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    await expect(root).toHaveCount(0);await expect(page.locator('#admin-aggregate-pages')).toHaveCount(0);expect(await page.evaluate(()=>document.body.classList.contains('agg-printing'))).toBe(false);
    await expect(sec(page).locator('[data-analysis-tab="r5"]')).toHaveAttribute('aria-selected','true');
    expect(await page.evaluate(()=>JSON.stringify([{...localStorage},{...sessionStorage}]))).toBe(storage);
    expect(aggCalls(calls)).toBe(1);
    // Ordinary printing of the admin page afterwards is not switched to the report.
    await page.emulateMedia({media:'print'});expect(await page.evaluate(()=>getComputedStyle(document.getElementById('app')).display)).not.toBe('none');await page.emulateMedia({media:null});
    expect(errors).toEqual([]);
  });

  // 6-D1-4: the customer is chosen with the condition list and applied with 분석 결과 조회 (candidate lookup, then analysis).
  const pickCompany=async(page,id)=>{
    const picker=sec(page).locator('[data-analysis-group="companyIds"]');
    await picker.locator('[data-analysis-action="filter"]').click();
    await picker.locator(`[data-analysis-field="companyIds"][value="${id}"]`).check();
  };
  const apply=page=>sec(page).getByRole('button',{name:'분석 결과 조회'}).click();

  test('4·11 company condition: printing after a condition change carries only that company and keeps the screen state',async({page})=>{
    const h=seed(people(11,9,{noSat:[2,5]})),calls=await open(page,h);await openReport(page);
    await pickCompany(page,companyIds.get('가 기업'));
    // A condition change hides the old figures and blocks the output until it is applied.
    await expect(sec(page).locator('[data-agg-base]')).toHaveCount(0);await expect(printButton(page)).toBeDisabled();
    await apply(page);
    const co=(await get(h,companyQuery('가 기업'))).data;
    await expect(sec(page).locator('[data-agg-base]')).toContainText('조건 적용 통합 결과');
    await sec(page).locator('[data-analysis-tab="r8"]').click();
    await printButton(page).click();
    const root=page.locator('#admin-aggregate-print');
    await expect(root.locator('[data-aggp-meta="분석 조건"]')).toContainText('고객사 가 기업');
    await expect(root.locator('[data-aggp="r1"] [data-agg-kpi="n"] b')).toHaveText(`${co.population.n}명`);
    await expect(root.locator('[data-aggp="r8"] [data-agg-base]')).toContainText(`8번 유효 사전진단 응답자(n=${co.prePopulation.n})`);
    expect(await root.innerText()).not.toContain('[Base: 조직 전체');
    await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')));
    await expect(root).toHaveCount(0);
    await expect(sec(page).locator('[data-analysis-tab="r8"]')).toHaveAttribute('aria-selected','true');
    // A condition change removes a copy that was not printed yet; the next print uses the new response only.
    await printButton(page).click();await expect(root).toHaveCount(1);
    await pickCompany(page,companyIds.get('나 기업'));
    await expect(root).toHaveCount(0);await expect(printButton(page)).toBeDisabled();
    await apply(page);
    await expect(sec(page).locator('[data-agg-base]')).toContainText('조건 적용 통합 결과');
    await printButton(page).click();
    await expect(root.locator('[data-aggp-meta="분석 조건"]')).toContainText('나 기업');
    // Whole scope (1) + choice list (1) + lookup and analysis for each of two conditions (4).
    expect(aggCalls(calls)).toBe(6);
  });

  test('8 printing is blocked while loading, after a failed read and after a condition change',async({page})=>{
    let gate=null,fail=false,openGate;
    const h=seed(people(11,9));
    gate=new Promise(r=>{openGate=r});
    await open(page,h,{aggregate:async run=>{if(fail)return {status:500,data:{error:'FIXTURE'}};if(gate)await gate;return run()}});
    await login(page);
    // The first whole-scope analysis is still running: loading is shown and nothing can be printed.
    await expect(sec(page).locator('[data-analysis-loading]')).toHaveText('통합 분석을 집계하고 있습니다.');
    await expect(printButton(page)).toBeDisabled();
    gate=null;openGate();
    await expect(sec(page).locator('[data-agg-base]')).toBeVisible();await expect(printButton(page)).toBeEnabled();
    // A condition change drops the figures: nothing stale is printed.
    await sec(page).getByLabel('시작일 (한국시간)').fill('2026-01-01');
    await expect(sec(page).locator('[data-agg-base]')).toHaveCount(0);await expect(printButton(page)).toBeDisabled();
    expect(await page.evaluate(()=>window.printCalls.length)).toBe(0);await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
    // The old check (selection no longer matches the shown data) now reads: even a hand-forced click on the stale button prints nothing,
    // because the shown data was dropped together with the condition change.
    await page.evaluate(()=>{for(const b of document.querySelectorAll('#admin-aggregate [data-analysis-action="print"]'))b.removeAttribute('disabled')});
    await printButton(page).click();
    expect(await page.evaluate(()=>window.printCalls.length)).toBe(0);await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
    // 조건 초기화 analyses the whole scope again; a failed read drops the figures and offers a retry.
    fail=true;await sec(page).getByRole('button',{name:'조건 초기화'}).click();
    await expect(sec(page).locator('[role="status"]')).not.toHaveText('');
    await expect(sec(page).locator('[data-analysis-failed]')).toBeVisible();
    await expect(sec(page).locator('[data-agg-base]')).toHaveCount(0);await expect(printButton(page)).toBeDisabled();
    expect(await page.evaluate(()=>window.printCalls.length)).toBe(0);await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
    fail=false;await sec(page).getByRole('button',{name:'다시 조회'}).click();
    await expect(sec(page).locator('[data-agg-base]')).toBeVisible();await expect(printButton(page)).toBeEnabled();
  });

  test('7 closed post intake prints submitted figures in all nine sections',async({page})=>{
    const h=seed(people(11,9),{postEnabled:false});await open(page,h);await openReport(page);
    await printButton(page).click();
    const root=page.locator('#admin-aggregate-print');
    await expect(root.locator('[data-aggp]')).toHaveCount(9);
    await expect(root.locator('[data-agg-empty]')).toHaveCount(0);
    await expect(root.locator('[data-aggp="r1"] [data-agg-kpi="n"] b')).toHaveText('9명');
    await expect(root.locator('[data-aggp="r8"] svg')).toHaveCount(1);
    const layout=await printLayout(page);expect(layout.over).toEqual([]);expect(layout.pages).toBe(layout.domPages);tocMatches(layout);
  });

  test('9 counselors get no print control, no copy and no aggregate request; logout removes a pending copy',async({page})=>{
    const h=seed(people(11,3),{postEnabled:false}),calls=await open(page,h);
    await openReport(page);await printButton(page).click();await expect(page.locator('#admin-aggregate-print')).toHaveCount(1);
    await page.evaluate(()=>logout());await expect(page.getByRole('heading',{name:'세컨플래닝 로그인'})).toBeVisible();
    await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);expect(await page.evaluate(()=>document.body.classList.contains('agg-printing'))).toBe(false);
    const before=aggCalls(calls);
    await login(page,'consult01');await expect(page.getByRole('heading',{name:'상담사 페이지'})).toBeVisible();
    await expect(page.locator('[data-analysis-workspace]')).toHaveCount(0);await expect(page.locator('#admin-aggregate-print')).toHaveCount(0);
    expect(aggCalls(calls)).toBe(before);
  });
});
