import {test,expect} from '@playwright/test';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import {randomUUID,randomBytes,webcrypto} from 'node:crypto';
import fs from 'node:fs';
const require=createRequire(import.meta.url),{buildSync}=require('esbuild');

// STEP 4 no-login post link. These tests exercise the real Edge code (service.ts, identity normalization,
// answer validation) against a mocked RPC. They do NOT run PostgreSQL: matching scope, uniqueness, limits and
// the restrictive policies are reviewed statically against supabase/proposals/b01-post-identity-link.sql and
// remain unverified against a real database until that file is applied in an isolated environment.
const load=(entry)=>{const code=buildSync({entryPoints:[entry],bundle:true,platform:'node',format:'cjs',write:false,loader:{'.js':'js'}}).outputFiles[0].text;
 const m={exports:{}};vm.runInNewContext(code,{module:m,exports:m.exports,crypto:webcrypto,Request,Response,TextEncoder,TextDecoder,Uint8Array,Uint32Array,URL,console});return m.exports};
const {makeHandler}=load('supabase/functions/secondcareer-public-post/service.ts');
const identity=load('supabase/functions/secondcareer-assessment/shared/post-identity.ts');
const opt=load('supabase/functions/secondcareer-assessment/js/03-options.js');
const cfg=load('supabase/functions/secondcareer-assessment/js/02-eval-config.js');
const PEPPER='unit-test-pepper-0123456789';
const on=()=>({enabled:true,pepper:PEPPER});
const goodSat=()=>({q1:4,q2:4,q3a:4,q3b:4,q3c:4,q5fit:4,d32:[opt.OPT['sat.d32'][0]],d33:opt.OPT['sat.d33'].slice(0,opt.LIM['sat.d33']),d34:[opt.OPT['sat.d34'][0]],d35:[opt.OPT['sat.d35'][0]],q7:[opt.OPT['sat.q7'][0]]});
const fullAnswers=()=>({post:Array(cfg.ITEM_COUNT).fill(3),sat:goodSat()});
const base=()=>({linkId:randomUUID(),sessionId:randomUUID(),accessToken:randomBytes(32).toString('base64url')});
const ID={name:'김 철수',phone:'010-1234-5678',birthDate:'1985-03-07'};
const call=async(h,b)=>{const r=await h(new Request('http://localhost/post',{method:'POST',body:JSON.stringify(b)}));return {status:r.status,data:await r.json()}};
const spy=(data)=>{const calls=[];return {calls,db:{rpc:async(name,p)=>{calls.push({name,p});return typeof data==='function'?data(p):{data}}}}};

test.describe('identity normalization',()=>{
 test('same person matches across spacing, hyphens and Unicode form; different people do not',()=>{
  const a=identity.normalizeIdentity(ID),b=identity.normalizeIdentity({name:'김철수',phone:'01012345678',birthDate:'1985-03-07'});
  expect(a).toEqual(b);expect(a).toEqual({name:'김철수',phone:'01012345678',birth:'1985-03-07'});
  // macOS-style decomposed Hangul equals composed Hangul after NFC.
  expect(identity.normalizeIdentity({name:'김철수'.normalize('NFD'),phone:ID.phone,birthDate:ID.birthDate})).toEqual(a);
  expect(identity.normalizeIdentity({name:'Kim  Chul',phone:ID.phone,birthDate:ID.birthDate}).name).toBe('kimchul');
  expect(identity.normalizeIdentity({...ID,name:'김철순'})).not.toEqual(a);
  // A changed phone number is a different identity: no automatic match.
  expect(identity.normalizeIdentity({...ID,phone:'010-9999-8888'})).not.toEqual(a);
 });
 test('malformed or missing fields are rejected',()=>{
  for(const bad of [{},{...ID,name:''},{...ID,name:'   '},{...ID,phone:'02-123-4567'},{...ID,phone:'0101234'},{...ID,birthDate:'1985-02-30'},{...ID,birthDate:'85-03-07'},{...ID,birthDate:'2999-01-01'},{...ID,birthDate:''},{...ID,name:'가'.repeat(61)}])
   expect(identity.normalizeIdentity(bad),JSON.stringify(bad)).toBeNull();
 });
});

test.describe('request contract',()=>{
 test('closed unless the flag and a secret pepper are configured',async()=>{
  for(const config of [{enabled:false,pepper:PEPPER},{enabled:true,pepper:''},{enabled:true,pepper:'short'}]){
   const {db,calls}=spy({status:'draft',version:0});
   const r=await call(makeHandler(db,()=>config),{action:'status',...base()});
   expect(r.status).toBe(503);expect(r.data).toEqual({error:'NOT_CONFIGURED'});expect(calls).toHaveLength(0);
  }
 });
 test('only POST and OPTIONS; unknown fields and malformed capability are rejected before the database',async()=>{
  const {db,calls}=spy({status:'draft',version:0});const h=makeHandler(db,on);
  expect((await h(new Request('http://localhost/post'))).status).toBe(405);
  expect((await h(new Request('http://localhost/post',{method:'OPTIONS'}))).status).toBe(204);
  const b=base();
  for(const bad of [{action:'delete',...b},{action:'status',...b,participantId:randomUUID()},{action:'status',...b,accessToken:'short'},{action:'status',...b,sessionId:'x'},{action:'status',...b,linkId:'x'},
    {action:'match',...b},{action:'match',...b,identity:{...ID,email:'a@b.co'}},{action:'status',...b,identity:ID},{action:'read',...b,answers:fullAnswers()},
    {action:'draft',...b,version:0,answers:fullAnswers()},{action:'draft',...b,requestId:randomUUID(),version:-1,answers:fullAnswers()},
    {action:'match',...b,identity:ID,version:0}]){
   const r=await call(h,bad);expect(r.status,JSON.stringify(bad)).toBe(400);expect(r.data.error).toBe('INVALID_INPUT');
  }
  expect(calls).toHaveLength(0);
 });
 test('match forwards a normalized key and secret-salted subjects, never the raw identity or token',async()=>{
  const {db,calls}=spy({status:'draft',version:0,expiresAt:'2030-01-01T00:00:00Z'});const b={action:'match',...base(),identity:ID};
  const r=await call(makeHandler(db,on),b);
  expect(r.status).toBe(200);expect(calls).toHaveLength(1);const p=calls[0].p;
  expect(calls[0].name).toBe('secondcareer_post_link_v1');
  expect(p.p_key).toBe('김철수|01012345678|1985-03-07');
  expect(p.p_hash).toMatch(/^[0-9a-f]{64}$/);expect(p.p_subject_phone).toMatch(/^[0-9a-f]{64}$/);expect(p.p_subject_identity).toMatch(/^[0-9a-f]{64}$/);
  expect(p.p_subject_phone).not.toBe(p.p_subject_identity);
  // p_key is the transient comparison key the database needs; nothing else may carry the identity.
  const raw=JSON.stringify({...p,p_key:undefined});for(const secret of [b.accessToken,ID.phone,'01012345678',ID.name,ID.birthDate.replaceAll('-','')])expect(raw).not.toContain(secret);
  // subjects depend on the secret and the link: the same phone on another link gives another subject.
  const second=spy({status:'draft',version:0});await call(makeHandler(second.db,on),{action:'match',...base(),identity:ID});
  expect(second.calls[0].p.p_subject_phone).not.toBe(p.p_subject_phone);
  expect(r.data).toEqual({sessionId:b.sessionId,status:'draft',version:0,expiresAt:'2030-01-01T00:00:00Z'});
 });
 test('an invalid identity form is indistinguishable from a person who does not match and never reaches the database',async()=>{
  const {db,calls}=spy({error:'MATCH_FAILED'});const h=makeHandler(db,on);
  const bad=await call(h,{action:'match',...base(),identity:{...ID,phone:'abc'}});
  const none=await call(h,{action:'match',...base(),identity:ID});
  expect(bad).toEqual(none);expect(bad.status).toBe(403);expect(bad.data).toEqual({error:'MATCH_FAILED'});expect(calls).toHaveLength(1);
 });
 test('match, none, multiple and changed-phone outcomes all return the same uniform error',async()=>{
  const {db}=spy({error:'MATCH_FAILED'});
  for(const identityInput of [ID,{...ID,phone:'010-9999-8888'},{...ID,name:'홍길동'}]){
   const r=await call(makeHandler(db,on),{action:'match',...base(),identity:identityInput});
   expect(r).toEqual({status:403,data:{error:'MATCH_FAILED'}});
  }
 });
 test('database errors map to fixed statuses; storage failure fails closed',async()=>{
  for(const [error,status] of [['NOT_FOUND',403],['MATCH_FAILED',403],['RATE_LIMITED',429],['CONFLICT',409],['LOCKED',409],['REQUEST_REUSED',409],['ALREADY_SUBMITTED',409],['STORAGE_UNAVAILABLE',503],['SOMETHING_ELSE',503]]){
   const r=await call(makeHandler(spy({error}).db,on),{action:'match',...base(),identity:ID});
   expect(r.status).toBe(status);expect(r.data).toEqual({error});
  }
  for(const reply of [null,{status:'weird',version:0},{status:'draft',version:-1},'text']){
   const r=await call(makeHandler(spy(reply).db,on),{action:'status',...base()});expect(r.status).toBe(503);
  }
  const failing={rpc:async()=>({data:null,error:{code:'XX000'}})};
  expect((await call(makeHandler(failing,on),{action:'status',...base()})).status).toBe(503);
 });
 test('response is a deliberate projection: no participant, identity, pre-assessment or comparison data',async()=>{
  const leaky={status:'draft',version:3,expiresAt:null,participantId:'p-secret',participant_id:'p-secret',name:'김철수',phone:'01012345678',pre:[1,2],result:{raw:[1]},candidates:['a','b'],
   answers:{post:Array(cfg.ITEM_COUNT).fill(2),sat:{q1:4}}};
  const b={action:'read',...base()},r=await call(makeHandler(spy(leaky).db,on),b);
  expect(r.status).toBe(200);
  expect(r.data).toEqual({sessionId:b.sessionId,status:'draft',version:3,expiresAt:null,answers:{post:Array(cfg.ITEM_COUNT).fill(2),sat:{q1:4}}});
  const text=JSON.stringify(r.data);for(const word of ['p-secret','김철수','01012345678','candidates','result','reg'])expect(text).not.toContain(word);
  // status/draft/submit never echo answers.
  const s=await call(makeHandler(spy({...leaky}).db,on),{action:'status',...base()});expect(s.data).not.toHaveProperty('answers');
  // A stored draft that fails the answer contract is dropped, not forwarded.
  for(const answers of [{post:[9]},{...leaky.answers,pre:[5]},{...leaky.answers,reg:{name:'김철수'}}]){const odd=await call(makeHandler(spy({...leaky,answers}).db,on),b);expect(odd.status).toBe(200);expect(odd.data).not.toHaveProperty('answers');expect(JSON.stringify(odd.data)).not.toContain('김철수')}
 });
});

test.describe('answers use the same validation as the logged-in post path',()=>{
 test('draft accepts partial answers; submit requires every item and satisfaction question',async()=>{
  const {db,calls}=spy({status:'draft',version:1});const h=makeHandler(db,on);
  const draft={action:'draft',...base(),requestId:randomUUID(),version:0};
  expect((await call(h,{...draft,answers:{post:Array(cfg.ITEM_COUNT).fill(null)}})).status).toBe(200);
  expect(calls.at(-1).p.p_answers).toEqual({post:Array(cfg.ITEM_COUNT).fill(null)});
  const partial=fullAnswers();partial.post[4]=null;
  const submit={...draft,action:'submit'};
  expect(await call(h,{...submit,answers:partial})).toEqual({status:400,data:{error:'ANSWERS_INCOMPLETE'}});
  const noSat={post:Array(cfg.ITEM_COUNT).fill(3)};expect((await call(h,{...submit,answers:noSat})).status).toBe(400);
  const badScale=fullAnswers();badScale.post[0]=6;expect((await call(h,{...submit,answers:badScale})).status).toBe(400);
  const badSat=fullAnswers();badSat.sat.d32=['없는 보기'];expect((await call(h,{...submit,answers:badSat})).status).toBe(400);
  const before=calls.length;
  const ok=await call(spy({status:'submitted',version:2,submittedAt:'2030-01-01T00:00:00Z'}).db&&makeHandler(spy({status:'submitted',version:2,submittedAt:'2030-01-01T00:00:00Z'}).db,on),{...submit,answers:fullAnswers()});
  expect(ok.status).toBe(200);expect(ok.data.status).toBe('submitted');expect(ok.data.submittedAt).toBe('2030-01-01T00:00:00Z');
  expect(calls.length).toBe(before);
 });
 test('client-supplied identity, score, result, participant and counselor fields are rejected',async()=>{
  const {db,calls}=spy({status:'draft',version:1});const h=makeHandler(db,on);
  const draft={action:'draft',...base(),requestId:randomUUID(),version:0};
  for(const extra of [{participantId:randomUUID()},{result:{raw:[1]}},{counselor:'c1'},{score:1}])expect((await call(h,{...draft,answers:fullAnswers(),...extra})).status).toBe(400);
  for(const extra of [{reg:{name:'x'}},{pre:[1]},{result:{}},{score:1}])expect((await call(h,{...draft,answers:{...fullAnswers(),...extra}})).status).toBe(400);
  expect(calls).toHaveLength(0);
 });
 test('retry fingerprint covers action, version and canonical answers, not the request id',async()=>{
  const {db,calls}=spy({status:'draft',version:1});const h=makeHandler(db,on);const common=base();
  const a=fullAnswers(),reordered={sat:Object.fromEntries(Object.entries(a.sat).reverse()),post:a.post};
  await call(h,{action:'draft',...common,requestId:randomUUID(),version:0,answers:a});
  await call(h,{action:'draft',...common,requestId:randomUUID(),version:0,answers:reordered});
  await call(h,{action:'draft',...common,requestId:randomUUID(),version:1,answers:a});
  const [p1,p2,p3]=calls.map(c=>c.p);
  expect(p1.p_fingerprint).toBe(p2.p_fingerprint);expect(p1.p_fingerprint).not.toBe(p3.p_fingerprint);expect(p1.p_request).not.toBe(p2.p_request);
 });
});

test.describe('SQL review (static; the SQL has not been run)',()=>{
 const sql=fs.readFileSync('supabase/proposals/b01-post-identity-link.sql','utf8').replaceAll('\r\n','\n');
 const fn=sql.slice(sql.indexOf('create function public.secondcareer_post_link_v1'),sql.indexOf('revoke all on function public.secondcareer_post_link_v1'));
 const matchPart=fn.slice(fn.indexOf("if p_action = 'match' then\n      -- 사전진단"),fn.indexOf('-- 이하 read/draft/submit/status'));
 test('is a proposal, not a migration, and does not create or activate post links',()=>{
  expect(fs.readdirSync('supabase/migrations').filter(f=>/post|b01/i.test(f))).toEqual([]);
  expect(sql).toContain('적용·실행·검증하지 않았다');
  expect(sql).not.toMatch(/insert\s+into\s+public\.public_intake_links/i);
  expect(sql).not.toMatch(/update\s+public\.public_intake_links/i);
  expect(sql).not.toMatch(/enabled\s*=\s*true/i);
 });
 test('every request re-validates the link: post phase, enabled, unexpired',()=>{
  expect(fn).toMatch(/phase = 'post' and enabled and \(expires_at is null or expires_at > ts\)/);
  expect(fn).toContain('for share');
 });
 test('matching is restricted to submitted pre records in the link scope and needs exactly one candidate',()=>{
  expect(matchPart).toMatch(/a\.phase = 'pre' and a\.status = 'submitted'/);
  expect(matchPart).toMatch(/p\.organization_id = l\.organization_id/);
  expect(matchPart).toMatch(/l\.company_id is null or p\.company_id = l\.company_id/);
  expect(matchPart).toMatch(/l\.project_id is null or p\.project_id = l\.project_id/);
  expect(matchPart).toMatch(/array_agg\(distinct a\.participant_id\)/);
  expect(matchPart).toMatch(/cardinality\(candidates\) <> 1/);
  // Nothing about candidates, names or pre-assessment data is returned from the match branch.
  const returned=matchPart.slice(matchPart.indexOf("return pg_catalog.jsonb_build_object('status'"));
  expect(returned).not.toMatch(/candidates|display_name|phone|result|answers #>>|reg/);
  expect(matchPart).toContain("'MATCH_FAILED'");expect(matchPart).not.toMatch(/'(NO_MATCH|MULTIPLE|AMBIGUOUS)/i);
 });
 test('attempt limits count every attempt by phone and by name+birth, plus per link',()=>{
  expect(fn).toMatch(/'match', p_subject_phone/);expect(fn).toMatch(/'match', p_subject_identity/);
  expect(fn).toMatch(/'link_match'/);expect((fn.match(/hits_now > 5/g)||[]).length).toBe(2);expect(fn).toMatch(/hits_now > 300/);expect(fn).toMatch(/hits_now > 600/);
  // The limit counters are written outside the data block whose exceptions roll back.
  expect(fn.indexOf("'link_match'")).toBeLessThan(fn.indexOf('begin\n    if p_action'));
 });
 test('writes re-verify session, link scope, participant and submitted pre; one final post per pre',()=>{
  expect(fn).toMatch(/token_hash = p_hash and expires_at > ts for update/);
  expect(fn).toMatch(/p\.id = s\.participant_id and p\.organization_id = l\.organization_id/);
  expect(fn).toMatch(/phase = 'pre' and status = 'submitted' for share/);
  expect(fn).toContain("hashtextextended(s.participant_id::text || ':post', 0)");
  expect(fn).toMatch(/post_row\.status = 'submitted'[\s\S]*'LOCKED'/);
  expect(fn).toContain("'ALREADY_SUBMITTED'");
  expect(fn).toMatch(/post_row\.updated_at is distinct from s\.seen_at/);
  expect(fn).toMatch(/exception when others then[\s\S]*STORAGE_UNAVAILABLE/);
 });
 test('tables and functions are server-only and the counselor/Data API is closed at the database',()=>{
  for(const t of ["post_link_sessions","post_link_requests","post_link_limits","post_link_events"])expect(sql).toContain(`alter table public.${t} enable row level security`);
  expect(sql).toMatch(/revoke all on public\.post_link_sessions, public\.post_link_requests, public\.post_link_limits, public\.post_link_events from public, anon, authenticated/);
  expect(sql).toMatch(/revoke all on function public\.secondcareer_post_link_v1\([^)]*\) from public, anon, authenticated/);
  expect(sql).toMatch(/grant execute on function public\.secondcareer_post_link_v1\([^)]*\) to service_role/);
  expect(sql).toMatch(/create policy assessments_post_server_only on public\.assessments as restrictive for all to anon, authenticated\s+using \(phase <> 'post'\) with check \(phase <> 'post'\)/);
  expect(sql).toMatch(/assessment_history_post_server_only[\s\S]*action not like 'post-%'/);
 });
 test('only syntax-valid constructs: no schema-qualified coalesce/least/greatest/normalize (special SQL syntax PostgreSQL rejects when qualified)',()=>{
  expect(sql).not.toMatch(/pg_catalog\.(coalesce|least|greatest|nullif|normalize)\(/);
 });
});

// STEP 4 follow-up: the SQL changes are reviewed statically here (PostgreSQL was not available).
test.describe('SQL review: active targets, hand-over, audit and activation block (static; not executed)',()=>{
 const sql=fs.readFileSync('supabase/proposals/b01-post-identity-link.sql','utf8');
 const code=sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 const fn=code.slice(code.indexOf('create function public.secondcareer_post_link_v1'),code.indexOf('revoke all on function public.secondcareer_post_link_v1'));
 test('the DB-level activation block stays: the proposal never drops the post-disabled constraint (only a commented, separately approved step)',()=>{
  expect(code).not.toMatch(/drop constraint[^;]*public_intake_links_post_disabled/);
  expect(sql).toMatch(/활성화 단계[\s\S]*drop constraint public_intake_links_post_disabled/);
 });
 test('link target AND participant classification must be active companies/projects, checked on match and on every read/write',()=>{
  expect(code).toMatch(/create function public\.secondcareer_post_targets_active\(p_org uuid, p_company uuid, p_project uuid\) returns boolean/);
  const helper=code.slice(code.indexOf('create function public.secondcareer_post_targets_active'),code.indexOf('create table public.post_link_sessions'));
  expect(helper).toMatch(/client_companies where organization_id = p_org and id = p_company and status = 'active' for share/);
  expect(helper).toMatch(/client_projects\s+where organization_id = p_org and company_id = p_company and id = p_project and status = 'active' for share/);
  expect(helper).not.toMatch(/security definer/);
  expect(fn).toContain('public.secondcareer_post_targets_active(l.organization_id, l.company_id, l.project_id)');
  expect((fn.match(/public\.secondcareer_post_targets_active\(part\.organization_id, part\.company_id, part\.project_id\)/g)||[]).length).toBe(2);
  // The match branch hides an inactive participant behind the same MATCH_FAILED; the write branch uses NOT_FOUND.
  expect(fn).toMatch(/secondcareer_post_targets_active\(part\.organization_id[\s\S]{0,120}'MATCH_FAILED'/);
 });
 test('a successful match hands the draft over: older draft sessions of the participant end, the new one starts from the latest draft',()=>{
  expect(fn).toMatch(/update public\.post_link_sessions set expires_at = ts\s+where participant_id = candidates\[1\] and id <> s\.id and status = 'draft' and expires_at > ts/);
  expect(fn).toMatch(/update public\.post_link_sessions set seen_at = post_row\.updated_at where id = s\.id/);
 });
 test('read re-bases the session on the latest server draft so a conflict can be resolved explicitly; writes still need version AND seen_at to match',()=>{
  expect(fn).toMatch(/if p_action = 'read' and \(post_row\.id is null or post_row\.status = 'draft'\) then\s+update public\.post_link_sessions set seen_at = post_row\.updated_at/);
  expect(fn).toMatch(/p_version is null or p_version <> s\.version[\s\S]*post_row\.updated_at is distinct from s\.seen_at/);
 });
 test('audit events record who/what/when without personal data or answer text, are written in the same transaction, and cannot be deleted by the service role',()=>{
  const table=code.slice(code.indexOf('create table public.post_link_events'),code.indexOf('create table public.post_link_limits'));
  for(const column of ['link_id','session_id','participant_id','action','version','answers_digest','had_draft','superseded'])expect(table).toContain(column);
  expect(table.replace('generated always as identity','')).not.toMatch(/answers jsonb|\bname\b|phone|birth|identity|p_key/i);
  expect(table).toMatch(/answers_digest text check \(answers_digest is null or answers_digest ~ '\^\[0-9a-f\]\{64\}\$'\)/);
  expect(fn).toMatch(/insert into public\.post_link_events\(link_id, session_id, participant_id, action, version, had_draft, superseded\)[\s\S]*'match'/);
  expect(fn).toMatch(/insert into public\.post_link_events\(link_id, session_id, participant_id, action, version, answers_digest\)[\s\S]*sha256\(pg_catalog\.convert_to\(p_answers::text/);
  // Inside the block whose exception handler rolls everything back together.
  expect(fn.indexOf('insert into public.post_link_events')).toBeGreaterThan(fn.indexOf('begin\n    if p_action'));
  expect(code).toMatch(/grant select, insert on public\.post_link_events to service_role/);
  // Supabase default privileges give service_role everything on new tables: revoke first, then grant the minimum.
  expect(code.indexOf('public.post_link_events from service_role')).toBeGreaterThan(-1);
  expect(code.indexOf('public.post_link_events from service_role')).toBeLessThan(code.indexOf('grant select, insert on public.post_link_events to service_role'));
  expect(code).not.toMatch(/grant [^;]*delete[^;]*post_link_events/);
 });
 test('retention cleanup: needs at least 7 days, removes only expired draft sessions, their requests and old limit counters; keeps submitted sessions and audit events',()=>{
  const cleanup=code.slice(code.indexOf('create function public.secondcareer_post_link_cleanup_v1'),code.indexOf('revoke all on function public.secondcareer_post_link_cleanup_v1'));
  expect(cleanup).toMatch(/p_days < 7/);expect(cleanup).toMatch(/s\.status = 'draft' and s\.expires_at < cutoff/);
  expect(cleanup).not.toMatch(/post_link_events|assessments|submitted/);
  expect(code).toMatch(/revoke all on function public\.secondcareer_post_link_cleanup_v1\(integer\) from public, anon, authenticated/);
 });
});

// Post-link activation (B-02): the SQL is reviewed statically only. It is not applied and PostgreSQL was not available.
test.describe('SQL review: post-link activation (b02, static; not executed)',()=>{
 const sql=fs.readFileSync('supabase/proposals/b02-post-link-activation.sql','utf8');
 const rollback=fs.readFileSync('supabase/proposals/b02-post-link-activation.rollback.sql','utf8');
 const code=s=>s.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 test('the only change is dropping public_intake_links_post_disabled; no data, other constraint, function or policy is touched',()=>{
  const c=code(sql);
  expect(c.match(/alter table public\.public_intake_links drop constraint public_intake_links_post_disabled;/g)).toHaveLength(1);
  expect(c).not.toMatch(/\b(update|insert|delete|truncate)\b\s/i);
  expect(c).not.toMatch(/create (or replace )?(function|table|policy|trigger)|drop (function|table|policy|trigger)/i);
  expect((c.match(/drop constraint/g)||[]).length).toBe(1);
  expect(c).not.toMatch(/enabled\s*=\s*true/);
 });
 test('it runs in one transaction with timeouts, refuses an unexpected schema and re-checks nothing was mass-activated',()=>{
  const c=code(sql);
  expect(c).toMatch(/^\s*begin;/m);expect(c).toMatch(/commit;\s*$/);
  expect(c).toMatch(/lock_timeout/);expect(c).toMatch(/statement_timeout/);
  expect(c).toContain("to_regclass('public.post_link_sessions') is null");
  expect(c).toMatch(/conname='public_intake_links_post_disabled'/);
  expect(sql).toMatch(/select count\(\*\) from public\.public_intake_links where phase='post' and enabled;\s+-- 0/);
 });
 test('rollback re-adds the original check only when no post link is enabled, and deletes nothing',()=>{
  const c=code(rollback);
  expect(c).toMatch(/exists\(select 1 from public\.public_intake_links where phase='post' and enabled\)/);
  expect(c).toMatch(/add constraint public_intake_links_post_disabled check \(phase = 'pre' or enabled = false\);/);
  expect(c).not.toMatch(/\bdelete\b|\btruncate\b|drop table/i);
 });
 test('the b01 proposal keeps its own history: the constraint is still created by a03 and b01 never drops it outside the comments',()=>{
  const b01=code(fs.readFileSync('supabase/proposals/b01-post-identity-link.sql','utf8'));
  expect(b01).not.toMatch(/drop constraint[^;]*public_intake_links_post_disabled/);
 });
});
