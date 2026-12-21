// Local protocol mock, not a substitute for Postgres/Auth integration tests.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {transformSync}=require('esbuild');
const {webcrypto}=require('node:crypto');
const ids={counselor:'10000000-0000-4000-8000-000000000001',admin:'10000000-0000-4000-8000-000000000002',participant:'10000000-0000-4000-8000-000000000003',other:'10000000-0000-4000-8000-000000000004',org:'20000000-0000-4000-8000-000000000001'};
function harness(){
  const profiles=[{user_id:ids.counselor,organization_id:ids.org,role:'counselor',display_name:'상담사'},{user_id:ids.admin,organization_id:ids.org,role:'admin',display_name:'관리자'},{user_id:ids.participant,organization_id:ids.org,role:'participant',display_name:'참여자'},{user_id:ids.other,organization_id:'other-org',role:'counselor',display_name:'다른 조직'}];
  const users=Object.fromEntries(profiles.map(p=>[p.user_id,{id:p.user_id,email:`fixture-${p.user_id}@example.invalid`,app_metadata:{}}]));
  const credentials=new Map(profiles.map(p=>[p.user_id,'Fixture-password-123!']));
  const loginIds={[ids.counselor]:'consult01',[ids.admin]:'admin01',[ids.participant]:'client01',[ids.other]:'other01'};
  const tables={user_profiles:profiles,organizations:[{id:ids.org,name:'테스트 기업'}],server_login_lookup:profiles.map(p=>({user_id:p.user_id,login_id:loginIds[p.user_id],internal_email:users[p.user_id].email})),participant_registration_requests:[],participants:[{id:'existing-participant',auth_user_id:ids.participant,counselor_user_id:ids.counselor,organization_id:ids.org,display_name:'기존참여자',company_name:'테스트기업'}],assessments:[],assessment_history:[]};
  // pageSize caps each read like the Data API row limit; reads/failReadsOf record and fail reads per table.
  tables.counselor_registration_requests=[];tables.counselor_details=[];tables.client_companies=[];tables.client_company_counselors=[];tables.company_manager_accounts=[];tables.company_manager_access=[];tables.company_manager_registration_requests=[];tables.participant_company_link_events=[];
  tables.public_intake_links=[];tables.client_projects=[];tables.counselor_access_events=[];tables.counselor_temp_passwords=[];tables.counselor_temp_password_events=[];
  // 6-C6: intake/session rows read only for impact counts; manager deletion events (c06 SQL, modelled when managerDeleteApplied).
  tables.public_intakes=[];tables.post_link_sessions=[];tables.company_manager_access_events=[];
  const state={vaultVersion:'v1',vaultKeys:{V1:Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64'),V2:Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('base64')},tables,users,sessions:[],created:[],updated:[],enabled:true,lifecycleEnabled:false,postEnabled:false,managerEnabled:false,pageSize:Infinity,reads:[],writes:[],failWritesOf:null,failReadsOf:null,failCreate:false,failComplete:false,failProfile:false,failUpdate:false,companyClock:0};
  // A-05 model: user_profiles column defaults, and counselor tokens as Auth session JWTs
  // (session rows mirror auth.sessions id/user_id/created_at). Bare user-ID tokens passed to
  // call() are mapped to one long-lived session per counselor so existing tests keep working.
  const LIFECYCLE_EPOCH='2026-01-01T00:00:00.000Z';
  const profileDefaults=()=>{for(const p of tables.user_profiles){p.counselor_status??='active';p.counselor_status_updated_at??=LIFECYCLE_EPOCH;p.counselor_sessions_revoked_at??=null}};
  profileDefaults();
  // Rows added later by tests are not mutated on read; reads see the DB column defaults instead.
  const lifecycleOf=p=>({counselor_status:'active',counselor_status_updated_at:LIFECYCLE_EPOCH,counselor_sessions_revoked_at:null,...p});
  const isCounselor=id=>tables.user_profiles.some(p=>p.user_id===id&&p.role==='counselor');
  function issueSession(userId,createdAt=new Date().toISOString()){
    const id=webcrypto.randomUUID();state.sessions.push({id,user_id:userId,created_at:createdAt});
    return 'fixture.'+Buffer.from(JSON.stringify({sub:userId,session_id:id})).toString('base64url')+'.signature';
  }
  function userOf(token){
    if(typeof token!=='string')return null;
    const parts=token.split('.');if(parts.length!==3)return users[token]||null;
    try{const c=JSON.parse(Buffer.from(parts[1],'base64url').toString());return state.sessions.some(s=>s.id===c.session_id&&s.user_id===c.sub)?users[c.sub]||null:null}catch{return null}
  }
  const defaultTokens=new Map();
  function tokenFor(token){
    if(!users[token]||!isCounselor(token))return token;
    if(!defaultTokens.has(token))defaultTokens.set(token,issueSession(token,LIFECYCLE_EPOCH));
    return defaultTokens.get(token);
  }
  let microCounter=0;
  const microStamp=()=>new Date().toISOString().replace('Z','')+String(++microCounter%1000).padStart(3,'0')+'+00:00';
  const db={from(name){
    let filters=[],insert=null,update=null,columns=null,order=null,limit=Infinity,range=null,orders=[],selectOptions={},deleting=false;
    const q={delete(){deleting=true;return q},select(c,o={}){columns=c;selectOptions=o;return q},is(k,v){filters.push([k,v,'is']);return q},not(k,op,v){filters.push([k,v,'not'+op]);return q},eq(k,v){filters.push([k,v,'eq']);return q},in(k,v){filters.push([k,[...v],'in']);return q},gt(k,v){filters.push([k,v,'gt']);return q},ilike(k,v){filters.push([k,v,'ilike']);return q},order(k,o){order=k;orders.push([k,o?.ascending!==false]);return q},limit(n){limit=n;return q},range(a,b){range=[a,b];return q},insert(row){insert=row;return q},update(row){update=row;return q},async single(){const result=await run(true);return result.data?result:{...result,error:result.error||{code:'PGRST116'}}},async maybeSingle(){return run(true)},then(resolve,reject){return run(false).then(resolve,reject)}};
    const match=(r,[k,v,op])=>op==='is'?(r[k]??null)===v:op==='notis'?(r[k]??null)!==v:op==='in'?v.includes(r[k]):op==='gt'?r[k]>v:op==='ilike'?new RegExp('^'+v.replace(/\\([\\%_])|[%_]|[.*+?^${}()|[\]\\]/g,(m,literal)=>literal?literal.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'):m==='%'?'.*':m==='_'?'.':m.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))+'$','iu').test(r[k]||''):r[k]===v;
    async function run(single){
      if(name==='user_profiles'&&state.failProfile)return {error:{code:'QUERY_ERROR'},data:null};
      if(name==='user_profiles'&&update&&state.failProfileUpdate)return {error:{code:'QUERY_ERROR'},data:null};
      if(name==='counselor_temp_passwords'&&state.tempTableMissing)return {error:{code:'PGRST205'},data:null};
      if(name==='counselor_temp_passwords'&&state.failTempTableRead)return {error:{code:'QUERY_ERROR'},data:null};
      if(!tables[name])return {error:{code:'MISSING_TABLE'},data:null};
      if(name==='counselor_registration_requests'){
        if(insert){
          if(state.failCounselorReserve)return {error:{code:'QUERY_ERROR'}};
          if(tables[name].some(r=>r.id===insert.id||r.login_id===insert.login_id))return {error:{code:'23505'}};
          tables[name].push({...insert,status:'pending'});return {error:null};
        }
      }
      if(name==='counselor_details'){
        // Protocol model of the table: unique user_id, same-organization counselor FK, row limit, failure switches.
        if(insert){
          state.writes.push({table:name,operation:'insert'});
          if(state.failDetailsWrite)return {error:{code:'QUERY_ERROR'},data:null};
          if(tables[name].some(r=>r.user_id===insert.user_id))return {error:{code:'23505'},data:null};
          if(!tables.user_profiles.some(p=>p.user_id===insert.user_id&&p.organization_id===insert.organization_id&&p.role==='counselor'))return {error:{code:'23503'},data:null};
          tables[name].push({created_at:'2026-12-15T00:00:00Z',source_request_id:null,...insert});return {error:null,data:null};
        }
        if(update){
          state.writes.push({table:name,operation:'update',update:{...update}});
          if(state.failDetailsWrite)return {error:{code:'QUERY_ERROR'},data:null};
          const rows=tables[name].filter(r=>filters.every(f=>match(r,f)));rows.forEach(r=>Object.assign(r,update));
          return {error:null,data:rows.map(r=>({user_id:r.user_id}))};
        }
        state.reads.push({table:name,columns,filters:filters.map(f=>[...f])});
        if(state.failReadsOf===name)return {error:{code:'QUERY_ERROR'},data:null};
        let rows=tables[name].filter(r=>filters.every(f=>match(r,f)));
        if(order)rows=[...rows].sort((a,b)=>a[order]<b[order]?-1:a[order]>b[order]?1:0);
        if(range)rows=rows.slice(range[0],range[0]+Math.min(range[1]-range[0]+1,state.pageSize));else rows=rows.slice(0,Math.min(limit,state.pageSize));
        const data=rows.map(r=>Object.fromEntries(columns.split(',').map(k=>[k,r[k]??null])));
        return {error:null,data:single?(data[0]||null):data};
      }
      if(name.startsWith('company_manager_')){
        const operation=insert?'insert':update?'update':deleting?'delete':'select';
        (operation==='select'?state.reads:state.writes).push({table:name,operation,columns,filters:filters.map(f=>[...f])});
        if(operation==='select'?state.failReadsOf===name:state.failWritesOf===name)return {data:null,error:{code:'QUERY_ERROR'}};
        let rows=tables[name].filter(r=>filters.every(f=>match(r,f)));
        // c06 guards (modelled only when the SQL is "applied"): a deleted account keeps its status and gets no new access.
        if(state.managerDeleteApplied&&update&&name==='company_manager_accounts'&&'status' in update&&rows.some(r=>r.status==='deleted'&&update.status!=='deleted'))return {data:null,error:{code:'22023',message:'MANAGER_DELETED'}};
        if(state.managerDeleteApplied&&insert&&name==='company_manager_access'&&tables.company_manager_accounts.some(a=>a.organization_id===insert.organization_id&&a.user_id===insert.manager_user_id&&a.status==='deleted'))return {data:null,error:{code:'22023',message:'MANAGER_DELETED'}};
        if(insert){
          if(name==='company_manager_registration_requests'&&tables[name].some(r=>r.id===insert.id||r.login_id===insert.login_id||r.organization_id===insert.organization_id&&r.email.toLowerCase()===insert.email.toLowerCase()))return {error:{code:'23505'},data:null};
          if(name==='company_manager_access'){
            if(!tables.client_companies.some(c=>c.organization_id===insert.organization_id&&c.id===insert.company_id)||!tables.company_manager_accounts.some(a=>a.organization_id===insert.organization_id&&a.user_id===insert.manager_user_id))return {error:{code:'23503'},data:null};
            if(tables[name].some(r=>r.organization_id===insert.organization_id&&r.company_id===insert.company_id&&r.manager_user_id===insert.manager_user_id))return {error:{code:'23505'},data:null};
          }
          const row={...insert,created_at:'2026-11-06T00:00:00Z',...(name==='company_manager_registration_requests'?{status:'pending'}:{})};tables[name].push(row);rows=[row];
        }else if(update)rows.forEach(r=>Object.assign(r,update));
        else if(deleting)tables[name]=tables[name].filter(r=>!rows.includes(r));
        else{if(order)rows=[...rows].sort((a,b)=>a[order]<b[order]?-1:a[order]>b[order]?1:0);rows=rows.slice(0,Math.min(limit,state.pageSize))}
        const data=rows.map(r=>Object.fromEntries((columns||'').split(',').filter(Boolean).map(k=>[k,r[k]])));
        return {error:null,data:single?(data[0]||null):data};
      }
      if(name==='client_company_counselors'){
        const operation=insert?'insert':deleting?'delete':'select',log={table:name,operation,columns,filters:filters.map(f=>[...f])};
        (operation==='select'?state.reads:state.writes).push(log);
        if(operation==='select'?state.failReadsOf===name:state.failWritesOf===name)return {error:{code:'QUERY_ERROR'},data:null};
        if(operation!=='select'&&state.beforeAssignmentWrite)state.beforeAssignmentWrite();
        let rows=tables[name].filter(r=>filters.every(f=>match(r,f)));
        if(insert){
          if(!tables.client_companies.some(c=>c.id===insert.company_id&&c.organization_id===insert.organization_id)||!tables.user_profiles.some(c=>c.user_id===insert.counselor_user_id&&c.organization_id===insert.organization_id&&c.role==='counselor'))return {error:{code:'23503'},data:null};
          if(tables[name].some(r=>r.organization_id===insert.organization_id&&r.company_id===insert.company_id&&r.counselor_user_id===insert.counselor_user_id))return {error:{code:'23505'},data:null};
          const row={...insert,created_at:'2026-11-06T00:00:00Z'};tables[name].push(row);rows=[row];
        }else if(deleting){tables[name]=tables[name].filter(r=>!rows.includes(r))}
        else{if(order)rows=[...rows].sort((a,b)=>a[order]<b[order]?-1:a[order]>b[order]?1:0);rows=rows.slice(0,Math.min(limit,state.pageSize))}
        if(state.assignmentNoReturn&&operation!=='select')return {data:null,error:null};
        const data=rows.map(r=>Object.fromEntries(columns.split(',').map(k=>[k,r[k]])));
        return {data:single?(data[0]||null):data,error:null};
      }
      if(name==='client_companies'||name==='client_projects'){
        // Protocol model only: pagination, projection, scoped writes, DB unique-name race.
        const nameKey=s=>s.trim().replace(/\s+/g,' ').replace(/[A-Z]/g,c=>c.toLowerCase());
        const like=(s,pattern)=>{let source='';for(let i=0;i<pattern.length;i++){let c=pattern[i];if(c==='\\'&&i+1<pattern.length){c=pattern[++i];source+=c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}else source+=c==='%'?'.*':c==='_'?'.':c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}return new RegExp('^'+source+'$','iu').test(s)};
        const matches=r=>filters.every(f=>f[2]==='ilike'?like(r[f[0]],f[1]):match(r,f));
        const log={table:name,columns,filters:filters.map(f=>[...f]),range};
        if(insert||update)state.writes.push({...log,operation:insert?'insert':'update'});else state.reads.push(log);
        if((insert||update)&&state.failWritesOf===name||!insert&&!update&&state.failReadsOf===name)return {error:{code:'QUERY_ERROR'},data:null};
        let rows=tables[name].filter(matches);
        const nextTime=()=>new Date(Date.UTC(2026,10,6,0,0,0,++state.companyClock)).toISOString();
        if(insert){
          if(name==='client_companies'&&tables[name].some(r=>r.organization_id===insert.organization_id&&nameKey(r.name)===nameKey(insert.name)))return {error:{code:'23505'},data:null};
          const t=nextTime(),row={...insert,id:webcrypto.randomUUID(),status:'active',created_at:t,updated_at:t};tables[name].push(row);rows=[row];
        }else if(update){
          if(name==='client_companies'&&rows.some(row=>tables[name].some(r=>r.id!==row.id&&r.organization_id===row.organization_id&&nameKey(r.name)===nameKey(update.name??row.name))))return {error:{code:'23505'},data:null};
          rows.forEach(row=>Object.assign(row,update,{updated_at:nextTime()}));
        }
        const count=rows.length;
        for(const [key,ascending] of [...orders].reverse())rows=[...rows].sort((a,b)=>(a[key]<b[key]?-1:a[key]>b[key]?1:0)*(ascending?1:-1));
        if(range&&!single)rows=rows.slice(range[0],range[1]+1);
        const data=rows.map(r=>Object.fromEntries(columns.split(',').map(k=>[k,r[k]])));
        return {error:null,data:state.companyNoReturn&&(insert||update)?null:single?(data[0]||null):data,count};
      }
      if(name==='public_intake_links'&&insert){
        // Models the table defaults and primary key; text timestamps carry microseconds like PostgREST.
        if(tables[name].some(r=>r.id===insert.id))return {error:{code:'23505'},data:null};
        const stamp=microStamp(),row={created_at:stamp,updated_at:stamp,...insert};tables[name].push(row);
        (state.linkWrites??=[]).push({operation:'insert',row:{...row}});
        if(state.failLinkInsert)return {error:{code:'QUERY_ERROR'},data:null};
        return {error:null,data:columns?(single?row:[row]):null};
      }
      if(insert){
        if(name==='participant_registration_requests'&&tables[name].some(r=>r.id===insert.id||r.login_id===insert.login_id))return {error:{code:'23505'}};
        tables[name].push({...insert});return {error:null,data:null};
      }
      if(!update)state.reads.push({table:name,columns,filters:filters.map(f=>[...f])});
      if(!update&&state.failReadsOf===name)return {data:null,error:{code:'QUERY_ERROR'}};
      let rows=tables[name].filter(r=>filters.every(f=>match(r,f)));
      const count=rows.length;
      if(update&&name==='public_intake_links'&&state.failLinkUpdate)return {error:{code:'QUERY_ERROR'},data:null};
      if(update)rows.forEach(row=>{Object.assign(row,update,name==='public_intake_links'?{updated_at:microStamp()}:{});if(name==='public_intake_links')(state.linkWrites??=[]).push({operation:'update',row:{...row},update:{...update}})});
      if(single&&rows.length>1)return {data:null,error:{code:'MULTIPLE_ROWS'}};
      if(name==='counselor_access_events')for(const [key,ascending] of [...orders].reverse())rows=[...rows].sort((a,b)=>(a[key]<b[key]?-1:a[key]>b[key]?1:0)*(ascending?1:-1));
      else if(order)rows=[...rows].sort((a,b)=>a[order]<b[order]?-1:a[order]>b[order]?1:0);
      if(!single&&!update){if(range)rows=rows.slice(range[0],range[0]+Math.min(range[1]-range[0]+1,state.pageSize));else rows=rows.slice(0,Math.min(limit,state.pageSize));}
      // A real select returns only the requested columns.
      // Also models PostgREST JSON paths: 'alias:column->key(->key...)' returns {alias: column[key]...}
      // (missing parts give null, as a JSON path does).
      const pick=(r,spec)=>{const m=/^(?:(\w+):)?(\w+)((?:->\w+)+)$/.exec(spec);if(!m)return [spec,r[spec]];const keys=m[3].slice(2).split('->');return [m[1]||keys[keys.length-1],keys.reduce((v,k)=>v?.[k],r[m[2]])??null]};
      if(columns&&!update)rows=rows.map(r=>Object.fromEntries(columns.split(',').map(k=>pick(name==='user_profiles'?lifecycleOf(r):r,k))));
      return {data:selectOptions.head?null:single?(rows[0]||null):rows,error:null,...(selectOptions.count?{count}:{})};
    }
    return q;
  },auth:{getUser:async token=>({data:{user:userOf(token)},error:null}),admin:{
    async createUser(input){
      if(state.failCreate)return {data:{user:null},error:{message:'private upstream error'}};
      if(Object.values(users).some(u=>u.email===input.email))return {data:{user:null},error:{message:'Email already exists'}};
      const user={id:webcrypto.randomUUID(),email:input.email,app_metadata:{...input.app_metadata}};
      if(state.createdUserPatch)Object.assign(user,state.createdUserPatch);
      if(state.createdMetadataPatch)Object.assign(user.app_metadata,state.createdMetadataPatch);
      users[user.id]=user;credentials.set(user.id,input.password);state.created.push({...input,id:user.id});return {data:{user},error:null};
    },
    async deleteUser(id){
      if(state.failDelete)return {error:{code:'DELETE_FAILED'}};
      if(!state.created.some(u=>u.id===id)||tables.user_profiles.some(p=>p.user_id===id))throw Error('Unsafe Auth cleanup');
      delete users[id];credentials.delete(id);(state.deleted??=[]).push(id);return {error:null};
    },
    async getUserById(id){
      if(state.failGetUser)return {data:{user:null},error:{message:'private upstream error'}};
      return users[id]?{data:{user:structuredClone(users[id])},error:null}:{data:{user:null},error:{message:'not found'}};
    },
    async updateUserById(id,input){
      if(state.failUpdate)return {data:{user:null},error:{message:'private upstream error'}};
      state.updated.push({id,...input});credentials.set(id,input.password);users[id].app_metadata={...input.app_metadata};
      if(state.afterUpdate){const hook=state.afterUpdate;state.afterUpdate=null;await hook(id,input)}// one-shot: lets a test run a competing request right after this write
      return {data:{user:users[id]},error:null};
    }
  }},async rpc(name,args){
    // 6-C6 model of c06-company-manager-deletion.sql (same order of checks). Missing until managerDeleteApplied.
    if(name==='secondcareer_delete_company_manager_v1'){
      if(!state.managerDeleteApplied)return {data:null,error:{code:'PGRST202',message:'function not found'}};
      const {p_actor,p_org,p_manager,p_expected_status,p_request}=args;
      if(!p_actor||!p_org||!p_manager||!p_request||!['active','suspended'].includes(p_expected_status))return {data:null,error:{code:'22023',message:'INVALID_REQUEST'}};
      (state.managerDeleteCalls??=[]).push(args);
      if(state.failManagerDelete)return {data:null,error:{code:'QUERY_ERROR'}};
      if(!tables.user_profiles.some(p=>p.user_id===p_actor&&p.organization_id===p_org&&p.role==='admin'))return {data:null,error:{code:'42501'}};
      const target=tables.company_manager_accounts.find(a=>a.organization_id===p_org&&a.user_id===p_manager);
      if(!target)return {data:null,error:{code:'42501'}};
      const prior=tables.company_manager_access_events.find(e=>e.request_id===p_request);
      if(prior){
        if(prior.organization_id===p_org&&prior.actor_id===p_actor&&prior.manager_user_id===p_manager&&prior.before_status===p_expected_status)return {data:{requestId:p_request,managerId:p_manager,status:'deleted',changedAt:prior.changed_at},error:null};
        return {data:null,error:{code:'40001',message:'REQUEST_CONFLICT'}};
      }
      if(target.status==='deleted')return {data:null,error:{code:'22023',message:'STATUS_TRANSITION_DENIED'}};
      if(target.status!==p_expected_status)return {data:null,error:{code:'40001',message:'STATUS_CONFLICT'}};
      const changed=new Date().toISOString();
      tables.company_manager_access_events.push({request_id:p_request,organization_id:p_org,manager_user_id:p_manager,actor_id:p_actor,before_status:target.status,after_status:'deleted',changed_at:changed});
      target.status='deleted';
      if(state.loseManagerDeleteResponse){state.loseManagerDeleteResponse=false;return {data:null,error:{code:'RESPONSE_LOST'}}}
      return {data:{requestId:p_request,managerId:p_manager,status:'deleted',changedAt:changed},error:null};
    }
    // A-05 models. Status changes take the same order of checks as the SQL function.
    if(name==='secondcareer_counselor_session_v1'){
      (state.sessionChecks??=[]).push(args);
      if(state.failSessionCheck)return {data:null,error:{code:'QUERY_ERROR'}};
      const found=tables.user_profiles.find(p=>p.user_id===args.p_user&&p.role==='counselor'),p=found&&lifecycleOf(found);
      const s=state.sessions.find(s=>s.id===args.p_session&&s.user_id===args.p_user);
      return {data:!!(p&&p.counselor_status==='active'&&s&&(!p.counselor_sessions_revoked_at||Date.parse(s.created_at)>Date.parse(p.counselor_sessions_revoked_at))),error:null};
    }
    if(name==='secondcareer_update_counselor_profile_v1'){
      // Model of c02-counselor-profile-update.sql: checks, compare and both writes are one step (the model of a transaction, not a PostgreSQL proof).
      (state.profileCalls??=[]).push(args);
      if(state.throwProfileRpc)throw Error('transport failure');
      if(state.missingProfileRpc)return {data:null,error:{code:'PGRST202',message:'function not found'}};
      if(state.failProfileRpc)return {data:null,error:{code:'QUERY_ERROR'}};
      const {p_actor,p_org,p_counselor,p_name,p_phone,p_email,p_expected_name,p_expected_phone,p_expected_email}=args;
      if(!p_actor||!p_org||!p_counselor||typeof p_name!=='string'||!p_name||p_name.length>100||p_name!==p_name.trim()||/[\u0000-\u001f\u007f]/.test(p_name)||typeof p_expected_name!=='string'||
         (p_phone!==null&&!/^\+?[0-9]{8,15}$/.test(p_phone))||(p_email!==null&&(p_email.length>254||p_email!==p_email.toLowerCase()||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p_email))))return {data:null,error:{code:'22023'}};
      if(!tables.user_profiles.some(p=>p.user_id===p_actor&&p.organization_id===p_org&&p.role==='admin'))return {data:null,error:{code:'42501'}};
      const row=tables.user_profiles.find(p=>p.user_id===p_counselor&&p.organization_id===p_org&&p.role==='counselor');
      if(!row)return {data:null,error:{code:'42501'}};
      const t=lifecycleOf(row);if(t.counselor_status!=='active'&&t.counselor_status!=='suspended')return {data:null,error:{code:'55000'}};
      const det=tables.counselor_details.find(d=>d.user_id===p_counselor&&d.organization_id===p_org);
      const phone=det?.phone??null,mail=det?.contact_email??null;
      if(row.display_name===p_name&&phone===p_phone&&mail===p_email)return {data:{counselorId:p_counselor,name:row.display_name,phone,email:mail,changed:false},error:null};
      if(row.display_name!==p_expected_name||phone!==p_expected_phone||mail!==p_expected_email)return {data:null,error:{code:'40001'}};
      state.writes.push({table:'profile-rpc',operation:'update'});
      row.display_name=p_name;
      if(det){det.phone=p_phone;det.contact_email=p_email}
      else if(p_phone!==null||p_email!==null)tables.counselor_details.push({user_id:p_counselor,organization_id:p_org,phone:p_phone,contact_email:p_email,source_request_id:null,created_at:'2026-12-15T00:00:00Z'});
      if(state.loseProfileResponse){state.loseProfileResponse=false;return {data:null,error:{code:'RESPONSE_LOST'}}}
      return {data:{counselorId:p_counselor,name:p_name,phone:p_phone,email:p_email,changed:true},error:null};
    }
    if(name==='secondcareer_change_counselor_status_v1'){
      (state.statusCalls??=[]).push(args);
      const {p_actor,p_org,p_counselor,p_status,p_expected,p_request}=args;
      if(state.failStatusChange)return {data:null,error:{code:'QUERY_ERROR'}};
      if(!tables.user_profiles.some(p=>p.user_id===p_actor&&p.organization_id===p_org&&p.role==='admin'))return {data:null,error:{code:'42501',message:'FORBIDDEN'}};
      const row=tables.user_profiles.find(p=>p.user_id===p_counselor&&p.organization_id===p_org&&p.role==='counselor'),t=row&&lifecycleOf(row);
      if(!t)return {data:null,error:{code:'42501',message:'FORBIDDEN'}};
      const prior=tables.counselor_access_events.find(e=>e.request_id===p_request);
      if(prior){
        if(prior.organization_id===p_org&&prior.actor_id===p_actor&&prior.counselor_id===p_counselor&&prior.after_status===p_status&&Date.parse(prior.before_updated_at)===Date.parse(p_expected))
          return {data:{requestId:p_request,counselorId:p_counselor,status:prior.after_status,updatedAt:prior.changed_at},error:null};
        return {data:null,error:{code:'40001',message:'REQUEST_CONFLICT'}};
      }
      if(Date.parse(t.counselor_status_updated_at)!==Date.parse(p_expected))return {data:null,error:{code:'40001',message:'STATUS_CONFLICT'}};
      if(t.counselor_status==='deleted'||t.counselor_status===p_status)return {data:null,error:{code:'22023',message:'STATUS_TRANSITION_DENIED'}};
      const changed=new Date(Math.max(Date.now(),Date.parse(t.counselor_status_updated_at)+1)).toISOString();
      tables.counselor_access_events.push({request_id:p_request,organization_id:p_org,counselor_id:p_counselor,actor_id:p_actor,before_status:t.counselor_status,after_status:p_status,before_updated_at:p_expected,changed_at:changed});
      Object.assign(row,{counselor_status:p_status,counselor_status_updated_at:changed,counselor_sessions_revoked_at:changed});
      if(p_status==='deleted'){for(let i=tables.counselor_temp_passwords.length-1;i>=0;i--)if(tables.counselor_temp_passwords[i].counselor_id===p_counselor)tables.counselor_temp_passwords.splice(i,1)}// trigger secondcareer_temp_password_on_delete
      if(state.loseStatusResponse){state.loseStatusResponse=false;return {data:null,error:{code:'RESPONSE_LOST'}}}
      return {data:{requestId:p_request,counselorId:p_counselor,status:p_status,updatedAt:changed},error:null};
    }
    // C-03 models (c03-counselor-temp-password.sql): same checks, same lock-order intent, one step each. A model of the SQL, not a PostgreSQL proof.
    if(['secondcareer_store_counselor_temp_password_v1','secondcareer_read_counselor_temp_password_v1','secondcareer_record_temp_password_view_v1','secondcareer_discard_counselor_temp_password_v1'].includes(name)){
      (state.tempCalls??=[]).push({name,args:structuredClone(args)});
      // Setup probes of the Edge function (requireVault) pass null for the identifying arguments; the real function rejects them with 22023 before reading or writing.
      const probe=args.p_actor===null||args.p_org===null;
      if(state.missingTempRpc===true||state.missingTempRpc===name)return {data:null,error:{code:'PGRST202',message:'function not found'}};   // true = every function, a name = that one (or an older signature)
      if(state.deniedTempRpc===name)return {data:null,error:{code:'42501',message:'permission denied for function'}};   // EXECUTE not granted to service_role
      if(probe){if(state.failTempProbe===name)return {data:null,error:{code:'QUERY_ERROR'}};if(state.throwTempProbe===name)throw Error('transport failure');return {data:null,error:{code:'22023'}}}
      if(state.throwTempRpc===name)throw Error('transport failure');
      if(state.failTempRpc===name)return {data:null,error:{code:'QUERY_ERROR'}};
      const isAdmin=(a,o)=>tables.user_profiles.some(p=>p.user_id===a&&p.organization_id===o&&p.role==='admin');
      const cn=(c,o)=>{const row=tables.user_profiles.find(p=>p.user_id===c&&p.organization_id===o&&p.role==='counselor');return row&&lifecycleOf(row)};
      const cur=id=>tables.counselor_temp_passwords.find(r=>r.counselor_id===id);
      const B64=/^[A-Za-z0-9+/]+={0,2}$/;
      if(name==='secondcareer_store_counselor_temp_password_v1'){
        const {p_actor,p_org,p_counselor,p_issue,p_issued_at,p_cipher,p_nonce,p_key_version}=args;
        if(!p_actor||!p_org||!p_counselor||!p_issue||!p_issued_at||typeof p_cipher!=='string'||!B64.test(p_cipher)||p_cipher.length<24||p_cipher.length>400||typeof p_nonce!=='string'||!/^[A-Za-z0-9+/]{16}$/.test(p_nonce)||!/^v[0-9]{1,3}$/.test(p_key_version||''))return {data:null,error:{code:'22023'}};
        if(!isAdmin(p_actor,p_org)||!cn(p_counselor,p_org))return {data:null,error:{code:'42501'}};
        if(cn(p_counselor,p_org).counselor_status!=='active')return {data:null,error:{code:'55000'}};
        const row=cur(p_counselor),at=Date.parse(p_issued_at);
        if(row){
          if(row.state==='active'&&row.issue_id===p_issue)return {data:{counselorId:p_counselor,issueId:p_issue,stored:true,changed:false},error:null};
          if((row.state==='active'&&at<Date.parse(row.issued_at))||(row.state==='changed'&&at<Date.parse(row.changed_at)))return {data:null,error:{code:'40001'}};
          Object.assign(row,{state:'active',issue_id:p_issue,issued_at:p_issued_at,cipher:p_cipher,nonce:p_nonce,key_version:p_key_version,changed_at:null});
        }else tables.counselor_temp_passwords.push({counselor_id:p_counselor,organization_id:p_org,state:'active',issue_id:p_issue,issued_at:p_issued_at,cipher:p_cipher,nonce:p_nonce,key_version:p_key_version,changed_at:null});
        return {data:{counselorId:p_counselor,issueId:p_issue,stored:true,changed:true},error:null};
      }
      if(name==='secondcareer_read_counselor_temp_password_v1'){
        const {p_actor,p_org,p_counselor}=args;
        if(!p_actor||!p_org||!p_counselor)return {data:null,error:{code:'22023'}};
        if(!isAdmin(p_actor,p_org)||!cn(p_counselor,p_org))return {data:null,error:{code:'42501'}};
        const t=cn(p_counselor,p_org),row=cur(p_counselor),active=row?.state==='active',open=active&&t.counselor_status==='active';
        return {data:{counselorId:p_counselor,status:t.counselor_status,state:row?row.state:'none',issueId:active?row.issue_id:null,issuedAt:active?row.issued_at:null,
          cipher:open?row.cipher:null,nonce:open?row.nonce:null,keyVersion:open?row.key_version:null},error:null};
      }
      if(name==='secondcareer_record_temp_password_view_v1'){
        const {p_actor,p_org,p_counselor,p_issue,p_result}=args;
        if(!p_actor||!p_org||!p_counselor||!['revealed','not_issued','changed','stale','inactive','failed'].includes(p_result))return {data:null,error:{code:'22023'}};
        if(!isAdmin(p_actor,p_org)||!cn(p_counselor,p_org))return {data:null,error:{code:'42501'}};
        if(p_result==='revealed'&&state.beforeTempRecord){const hook=state.beforeTempRecord;state.beforeTempRecord=null;await hook()}// one-shot: a competing request between lookup and record
        if(state.failTempRecord)return {data:null,error:{code:'QUERY_ERROR'}};
        let eff=p_result;
        if(p_result==='revealed'){
          const t=cn(p_counselor,p_org),row=cur(p_counselor);
          if(t.counselor_status!=='active')eff='inactive';else if(!row)eff='not_issued';else if(row.state==='changed')eff='changed';else if(!p_issue||row.issue_id!==p_issue)eff='stale';
        }
        tables.counselor_temp_password_events.push({id:tables.counselor_temp_password_events.length+1,organization_id:p_org,counselor_id:p_counselor,actor_id:p_actor,issue_id:p_issue??null,result:eff,viewed_at:new Date().toISOString()});
        const allowed=eff==='revealed';
        if(p_result==='revealed'&&state.afterTempRecord){const hook=state.afterTempRecord;state.afterTempRecord=null;await hook()}// one-shot: a competing request after the database check, before the answer
        return {data:{recorded:true,result:eff,allowed},error:null};
      }
      // discard: both reasons need the issue id of the row they mean; a row of another issue (a later reissue) is never touched
      const {p_org,p_counselor,p_reason,p_issue,p_at}=args;
      if(!p_org||!p_counselor||!['changed','stale'].includes(p_reason)||!p_issue||(p_reason==='changed'&&(!p_at||!(Date.parse(p_at)<=Date.now()+300000))))return {data:null,error:{code:'22023'}};
      if(!cn(p_counselor,p_org))return {data:null,error:{code:'42501'}};
      const row=cur(p_counselor);
      if(p_reason==='changed'){
        const patch={state:'changed',issue_id:null,issued_at:null,cipher:null,nonce:null,key_version:null,changed_at:p_at};
        if(!row){tables.counselor_temp_passwords.push({counselor_id:p_counselor,organization_id:p_org,...patch});return {data:{counselorId:p_counselor,state:'changed',applied:true},error:null}}
        if(row.state==='changed'){row.changed_at=new Date(Math.max(Date.parse(row.changed_at),Date.parse(p_at))).toISOString();return {data:{counselorId:p_counselor,state:'changed',applied:true},error:null}}
        if(row.issue_id!==p_issue)return {data:{counselorId:p_counselor,state:'active',applied:false},error:null};
        Object.assign(row,patch);
        return {data:{counselorId:p_counselor,state:'changed',applied:true},error:null};
      }
      let deleted=0;
      if(row&&row.state==='active'&&row.issue_id===p_issue){tables.counselor_temp_passwords.splice(tables.counselor_temp_passwords.indexOf(row),1);deleted=1}
      return {data:{counselorId:p_counselor,state:'none',deleted,applied:deleted>0},error:null};
    }
    if(name==='secondcareer_counselor_operation_v1'){
      (state.counselorOperations??=[]).push(args);
      const valid=(await db.rpc('secondcareer_counselor_session_v1',{p_user:args.p_actor,p_session:args.p_session})).data;
      if(!args.p_session||!valid)return {data:null,error:{code:'42501',message:'COUNSELOR_ACCESS_REVOKED'}};
      if(args.p_operation==='post-approve')return db.rpc('secondcareer_post_approve_v1',{actor:args.p_actor,target:args.p_target});
      if(args.p_operation==='edit')return db.rpc('secondcareer_write_v1',{actor:args.p_actor,target:args.p_target,operation:args.p_operation,payload:args.p_payload,calculated:args.p_calculated,expected_updated_at:args.p_expected});
      return {data:null,error:{code:'22023',message:'INVALID_REQUEST'}};
    }
    if(name==='secondcareer_create_company_first_project_v1'){
      (state.companyProjectCalls??=[]).push(args);
      if(!tables.user_profiles.some(p=>p.user_id===args.p_actor&&p.organization_id===args.p_org&&p.role==='admin'))return {error:{code:'42501'}};
      if(state.failWritesOf==='client_companies')return {error:{code:'QUERY_ERROR'}};
      const nameKey=s=>s.trim().replace(/\s+/g,' ').replace(/[A-Z]/g,c=>c.toLowerCase());
      if(tables.client_companies.some(c=>c.organization_id===args.p_org&&nameKey(c.name)===nameKey(args.p_company_name)))return {error:{code:'23505'}};
      const timestamp=new Date(Date.UTC(2026,10,6,0,0,0,++state.companyClock)).toISOString();
      const shared={organization_id:args.p_org,start_date:args.p_start_date,end_date:args.p_end_date,
        pm_name:args.p_pm_name,pm_email:args.p_pm_email,pm_phone:args.p_pm_phone,status:'active',created_at:timestamp,updated_at:timestamp};
      const company={...shared,id:webcrypto.randomUUID(),name:args.p_company_name};
      // A mock failure leaves both rows absent. Runtime transaction semantics need a real DB test.
      if(state.failWritesOf==='client_projects')return {error:{code:'PROJECT_WRITE_FAILED'}};
      tables.client_companies.push(company);
      tables.client_projects.push({...shared,id:webcrypto.randomUUID(),company_id:company.id,name:args.p_project_name,project_type:args.p_project_type});
      return state.loseCompanyProjectResponse?{error:{code:'LOST_RESPONSE'}}:{data:company,error:null};
    }
    if(name==='secondcareer_write_v1'&&state.testAssessmentWrite)return state.testAssessmentWrite(args);
    if(name==='secondcareer_link_unlinked_participant'){
      const {actor_id,actor_org,target_participant_id,target_company_id,operation_id}=args;
      const prior=()=>tables.participant_company_link_events.find(e=>e.request_id===operation_id);
      const completed=()=>{const e=prior();if(!e)return null;return e.organization_id===actor_org&&e.participant_id===target_participant_id&&e.new_company_id===target_company_id&&e.actor_admin_user_id===actor_id?{data:{outcome:'already_completed',participantId:e.participant_id,companyId:e.new_company_id,linkedAt:e.linked_at,requestId:e.request_id},error:null}:{data:null,error:{message:'REQUEST_CONFLICT'}}};
      if(!tables.user_profiles.some(u=>u.user_id===actor_id&&u.organization_id===actor_org&&u.role==='admin'))return {data:null,error:{message:'FORBIDDEN'}};
      if(completed())return completed();
      const p=tables.participants.find(p=>p.id===target_participant_id&&p.organization_id===actor_org);
      if(!p)return {data:null,error:{message:'FORBIDDEN'}};
      if(state.beforeUnlinkedCommit)await state.beforeUnlinkedCommit();
      if(completed())return completed();
      if(p.company_id!=null)return {data:null,error:{message:'COMPANY_CONFLICT'}};
      const c=tables.client_companies.find(c=>c.id===target_company_id&&c.organization_id===actor_org);
      if(!c)return {data:null,error:{message:'FORBIDDEN'}};
      if(c.status!=='active')return {data:null,error:{message:'COMPANY_INACTIVE'}};
      if(!p.counselor_user_id||!tables.user_profiles.some(u=>u.user_id===p.counselor_user_id&&u.organization_id===actor_org&&u.role==='counselor')||!tables.client_company_counselors.some(a=>a.organization_id===actor_org&&a.company_id===c.id&&a.counselor_user_id===p.counselor_user_id))return {data:null,error:{message:'COUNSELOR_REVIEW_REQUIRED'}};
      p.company_id=c.id;
      if(state.failUnlinkedAudit){p.company_id=null;return {data:null,error:{message:'AUDIT_FAILED'}}} // Model transaction rollback, not a PostgreSQL proof.
      const e={organization_id:actor_org,participant_id:p.id,old_company_id:null,new_company_id:c.id,actor_admin_user_id:actor_id,request_id:operation_id,linked_at:new Date().toISOString()};tables.participant_company_link_events.push(e);state.writes.push({table:'participants',operation:'update',columns:['company_id']},{table:'participant_company_link_events',operation:'insert'});
      return {data:{outcome:'linked',participantId:p.id,companyId:c.id,linkedAt:e.linked_at,requestId:operation_id},error:null};
    }
    const v2=name==='secondcareer_complete_counselor_registration_v2';
    if(name==='secondcareer_complete_counselor_registration'||v2){
      if(state.throwCounselorComplete)throw Error('transport failure');
      if(state.failCounselorComplete)return {error:{code:'COMPLETE_FAILED'}};
      const r=tables.counselor_registration_requests.find(r=>r.id===args.request_id),u=users[args.new_user_id];
      const expectedEmail=r?'sp-'+Buffer.from(await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(r.login_id))).toString('hex')+'@accounts.example.invalid':null;
      if(!r||!u||u.email!==args.new_internal_email||u.email!==expectedEmail||u.app_metadata.registration_request_id!==r.id||r.status==='pending'&&u.app_metadata.must_change_password!==true||!tables.user_profiles.some(p=>p.user_id===r.actor_user_id&&p.role==='admin'&&p.organization_id===r.organization_id))return {error:{code:'FORBIDDEN'}};
      if(r.status==='complete')return r.auth_user_id===args.new_user_id&&tables.user_profiles.some(p=>p.user_id===u.id&&p.organization_id===r.organization_id&&p.role==='counselor'&&p.display_name===r.display_name)&&tables.server_login_lookup.some(l=>l.user_id===u.id&&l.login_id===r.login_id&&l.internal_email===args.new_internal_email)&&(!v2||tables.counselor_details.filter(d=>d.source_request_id===r.id&&d.user_id===u.id).length===(r.contact_provided===true?1:0))?{data:{counselorId:r.auth_user_id,loginId:r.login_id,...(v2?{contactSaved:r.contact_provided===true}:{})},error:null}:{error:{code:'CONFLICT'}};
      if(r.status!=='pending')return {error:{code:'CONFLICT'}};
      if(!v2&&r.contact_provided===true)return {error:{code:'23514'}};// the DB CHECK refuses completion that would leave personal data in the request
      if(v2&&state.failDetailsInsert)return {error:{code:'QUERY_ERROR'}};// whole transaction rolls back
      if(tables.server_login_lookup.some(l=>l.login_id===r.login_id||l.user_id===u.id||l.internal_email===u.email)||tables.user_profiles.some(p=>p.user_id===u.id))return {error:{code:'23505'}};
      tables.user_profiles.push({user_id:u.id,organization_id:r.organization_id,role:'counselor',display_name:r.display_name,counselor_status:'active'});// the column default
      tables.server_login_lookup.push({user_id:u.id,login_id:r.login_id,internal_email:u.email});
      if(v2&&r.contact_provided===true)tables.counselor_details.push({user_id:u.id,organization_id:r.organization_id,phone:r.contact_phone??null,contact_email:r.contact_email??null,source_request_id:r.id,created_at:'2026-12-15T00:00:00Z'});
      r.status='complete';r.auth_user_id=u.id;if(v2){r.contact_phone=null;r.contact_email=null}
      return state.loseCounselorResponse?{error:{code:'LOST'}}:{data:{counselorId:u.id,loginId:r.login_id,...(v2?{contactSaved:r.contact_provided===true}:{})},error:null};
    }
    if(name==='secondcareer_manager_password_changed'){
      if(state.failManagerPassword)return {error:{code:'PASSWORD_DB_FAILED'}};
      const a=tables.company_manager_accounts.find(a=>a.user_id===args.manager_user_id&&a.status==='active');
      if(!a||users[a.user_id].app_metadata.must_change_password!==false)return {error:{code:'INVALID_STATE'}};
      a.must_change_password=false;return {data:true,error:null};
    }
    if(name==='secondcareer_complete_manager_registration'||name==='secondcareer_recover_manager_registration'){
      const r=tables.company_manager_registration_requests.find(r=>r.id===args.request_id);
      if(!r)return {error:{code:'MISSING_REQUEST'}};
      if(name==='secondcareer_recover_manager_registration'){
        if(state.failManagerRecovery)return {error:{code:'RECOVERY_FAILED'}};
        if(r.status==='complete'&&r.auth_user_id===args.new_user_id)return {data:{outcome:'complete',managerId:r.auth_user_id,loginId:r.login_id},error:null};
        if(r.status!=='pending')return {error:{code:'CONFLICT'}};
        r.status='cancelled';r.auth_user_id=args.new_user_id;return {data:{outcome:'cancelled'},error:null};
      }
      if(state.failManagerComplete)return {error:{code:'COMPLETE_FAILED'}};
      if(r.status!=='pending'||!tables.client_companies.some(c=>c.id===r.company_id&&c.organization_id===r.organization_id)||!tables.user_profiles.some(p=>p.user_id===r.actor_user_id&&p.role==='admin'&&p.organization_id===r.organization_id))return {error:{code:'FORBIDDEN'}};
      tables.user_profiles.push({user_id:args.new_user_id,organization_id:r.organization_id,role:'company_manager',display_name:r.display_name});
      tables.server_login_lookup.push({user_id:args.new_user_id,login_id:r.login_id,internal_email:args.new_internal_email});
      tables.company_manager_accounts.push({user_id:args.new_user_id,organization_id:r.organization_id,email:r.email,email_key:r.email.trim().toLowerCase(),phone:r.phone,status:'active',must_change_password:true});
      tables.company_manager_access.push({organization_id:r.organization_id,company_id:r.company_id,manager_user_id:args.new_user_id});
      r.status='complete';r.auth_user_id=args.new_user_id;
      return state.loseManagerResponse?{error:{code:'LOST'}}:{data:{managerId:args.new_user_id,loginId:r.login_id},error:null};
    }
    const r=tables.participant_registration_requests.find(r=>r.id===args.request_id);
    if(name==='secondcareer_recover_company_registration'){
      if(state.failRecovery)return {error:{code:'RECOVERY_FAILED'}};
      if(r.status==='complete'&&r.auth_user_id===args.new_user_id&&tables.participants.some(p=>p.id===r.participant_id&&p.auth_user_id===args.new_user_id&&p.organization_id===r.organization_id&&p.company_id===r.company_id))return {data:{outcome:'complete',participantId:r.participant_id,companyId:r.company_id,companyName:r.company_name},error:null};
      if(r.status==='complete'||users[args.new_user_id]?.id!==args.new_user_id||users[args.new_user_id]?.email!==args.new_internal_email||users[args.new_user_id]?.app_metadata.registration_request_id!==r.id||tables.user_profiles.some(p=>p.user_id===args.new_user_id))return {error:{code:'UNSAFE_RECOVERY'}};
      r.company_cancelled_auth_user_id=args.new_user_id;return {data:{outcome:'cancelled'},error:null};
    }
    const linked=name==='secondcareer_complete_company_registration';
    if(!linked&&name!=='secondcareer_complete_registration')throw Error('Unexpected RPC');
    if(linked&&state.beforeCompanyCompletion)state.beforeCompanyCompletion();
    if(state.failComplete)return {error:{message:'private upstream error'}};
    const company=linked&&tables.client_companies.find(c=>c.id===r.company_id&&c.organization_id===r.organization_id&&c.status==='active');
    if(linked&&(!company||r.company_cancelled_auth_user_id||r.status==='complete'))return {error:{code:'COMPANY_UNAVAILABLE'}};
    if(linked&&!tables.client_company_counselors.some(a=>a.organization_id===r.organization_id&&a.company_id===r.company_id&&a.counselor_user_id===r.counselor_user_id))return {error:{code:'COUNSELOR_NOT_ASSIGNED'}};
    if(linked)r.company_name=company.name;
    const id=webcrypto.randomUUID();
    tables.user_profiles.push({user_id:args.new_user_id,organization_id:r.organization_id,role:'participant',display_name:r.display_name});
    tables.server_login_lookup.push({user_id:args.new_user_id,login_id:r.login_id,internal_email:args.new_internal_email});
    tables.participants.push({id,organization_id:r.organization_id,auth_user_id:args.new_user_id,counselor_user_id:r.counselor_user_id,display_name:r.display_name,phone:r.phone,company_name:r.company_name,...(linked?{company_id:r.company_id}:{})});
    r.status='complete';r.auth_user_id=args.new_user_id;r.participant_id=id;
    if(linked&&state.afterCompanyCompletion)state.afterCompanyCompletion();
    if(linked&&state.loseCompanyResponse)return {error:{code:'RESPONSE_LOST'}};
    return {data:linked?{participantId:id,companyId:r.company_id,companyName:r.company_name}:id,error:null};
  }};
  // Login endpoint protocol model, including its private rate-limit table.
  tables.login_attempt_limits=[];
  const originalFrom=db.from;
  db.from=function(name){
    if(name!=='login_attempt_limits')return originalFrom.call(db,name);
    let hash=null;
    const q={select(){return q},eq(k,v){hash=v;return q},async maybeSingle(){return {data:tables.login_attempt_limits.find(r=>r.login_hash===hash)||null,error:null}},async upsert(row){tables.login_attempt_limits=tables.login_attempt_limits.filter(r=>r.login_hash!==row.login_hash);tables.login_attempt_limits.push({...row});return {error:null}},delete(){return q},then(resolve){tables.login_attempt_limits=tables.login_attempt_limits.filter(r=>r.login_hash!==hash);return Promise.resolve({error:null}).then(resolve)}};
    return q;
  };
  db.auth.signInWithPassword=async({email,password})=>{
    const u=Object.values(users).find(u=>u.email===email&&credentials.get(u.id)===password);
    return u?{data:{user:u,session:{access_token:isCounselor(u.id)?issueSession(u.id):u.id,refresh_token:'refresh-'+u.id,expires_at:Math.floor(Date.now()/1000)+3600}},error:null}:{data:{},error:{code:'INVALID'}};
  };
  const cache=new Map(),root=path.resolve('supabase/functions');
  const context=vm.createContext({Request,Response,URL,TextEncoder,TextDecoder,Uint8Array,btoa,atob,crypto:webcrypto,Deno:{env:{get:key=>key.startsWith('SECONDCAREER_TEMP_PASSWORD_')?(key==='SECONDCAREER_TEMP_PASSWORD_ACTIVE_KEY_VERSION'?state.vaultVersion:state.vaultKeys?.[key.slice('SECONDCAREER_TEMP_PASSWORD_KEY_'.length)]):key==='SECONDCAREER_PUBLIC_INTAKE_ALLOWED_ORIGINS'?state.publicIntakeAllowedOrigins:key==='SECONDCAREER_PUBLIC_INTAKE_ENABLED'?(state.publicIntakeEnabled?'true':'false'):key==='SECONDCAREER_COUNSELOR_LIFECYCLE_ENABLED'?(state.lifecycleEnabled?'true':'false'):key==='SECONDCAREER_COUNSELOR_REGISTRATION_ENABLED'?(state.counselorEnabled?'true':'false'):key==='SECONDCAREER_COMPANY_MANAGER_ENABLED'?(state.managerEnabled?'true':'false'):key==='SECONDCAREER_REGISTRATION_ENABLED'?(state.enabled?'true':'false'):key==='SECONDCAREER_POST_DRAFT_ENABLED'?(state.postEnabled?'true':'false'):key==='SECONDCAREER_POST_LINK_ENABLED'?(state.postLinkEnabled?'true':'false'):key==='SECONDCAREER_POST_MATCH_PEPPER'?state.postMatchPepper:'fixture'},serve:f=>{served=f}}});
  let served=null;
  function load(filename){
    filename=path.resolve(filename);if(cache.has(filename))return cache.get(filename).exports;
    const module={exports:{}};cache.set(filename,module);
    const code=transformSync(fs.readFileSync(filename,'utf8'),{loader:filename.endsWith('.ts')?'ts':'js',format:'cjs',target:'es2022'}).code;
    const requireMock=specifier=>specifier.startsWith('npm:')?{createClient:()=>db}:load(path.resolve(path.dirname(filename),specifier));
    vm.runInContext('(function(require,module,exports){'+code+'\n})',context,{filename})(requireMock,module,module.exports);
    return module.exports;
  }
  load(path.join(root,'secondcareer-login/index.ts'));const login=served;
  const registration=load(path.join(root,'secondcareer-register-participant/index.ts'));
  const account=load(path.join(root,'secondcareer-account/index.ts'));
  const access=load(path.join(root,'_shared/participant-access.ts'));
  const progress=load(path.join(root,'secondcareer-admin-progress/index.ts'));
  const directory=load(path.join(root,'secondcareer-admin-directory/index.ts'));
  const publicIntakeLinks=load(path.join(root,'secondcareer-admin-public-intake-links/index.ts'));
  const unlinked=load(path.join(root,'secondcareer-admin-unlinked/index.ts'));
  const unlinkedLink=load(path.join(root,'secondcareer-admin-unlinked-link/index.ts'));
  const adminReport=load(path.join(root,'secondcareer-admin-report/index.ts'));
  const adminPostCompare=load(path.join(root,'secondcareer-admin-post-compare/index.ts'));
  const aggregate=load(path.join(root,'secondcareer-admin-aggregate/index.ts'));
  const {loadAnalysisTargets}=load(path.join(root,'_shared/admin-analysis-targets.ts'));
  const companies=load(path.join(root,'secondcareer-admin-companies/index.ts'));
  const projects=load(path.join(root,'secondcareer-admin-projects/index.ts'));
  const counselors=load(path.join(root,'secondcareer-admin-counselors/index.ts'));
  const managers=load(path.join(root,'secondcareer-admin-company-managers/index.ts'));
  const manager=load(path.join(root,'secondcareer-company-manager/index.ts'));
  const managerProgress=load(path.join(root,'secondcareer-company-manager-progress/index.ts'));
  const assignment=load(path.join(root,'secondcareer-admin-participant-assignment/index.ts'));
  // The counselor assessment function has no exported handler; take the one it passes to Deno.serve.
  load(path.join(root,'secondcareer-assessment/index.ts'));const assessment=served;
  async function call(handler,token,body,method=body?'POST':'GET',url='https://fixture.invalid/'){
    const response=await handler(new Request(url,{method,headers:{...(token?{authorization:'Bearer '+tokenFor(token)}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
    return {status:response.status,headers:response.headers,data:await response.json()};
  }
  function signIn(loginId,password){
    const id=typeof loginId==='string'?loginId.trim().toLowerCase():'';
    if(typeof password!=='string'||password.length<8||password.length>128)return null;
    const isEmail=id.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id);
    if(!isEmail&&!/^[a-z0-9][a-z0-9_-]{5,31}$/.test(id))return null;
    let mappings;
    if(isEmail){
      const accounts=tables.company_manager_accounts.filter(a=>a.email_key===id);
      if(accounts.length!==1)return null;
      mappings=tables.server_login_lookup.filter(m=>m.user_id===accounts[0].user_id);
    }else mappings=tables.server_login_lookup.filter(m=>m.login_id===id);
    if(mappings.length!==1)return null;
    const mapping=mappings[0];
    const user=mapping&&Object.values(users).find(u=>u.email===mapping.internal_email);
    return user&&user.id===mapping.user_id&&credentials.get(user.id)===password?user:null;
  }
  return {state,issueSession,tokenFor,assignment,db,ids,login,registration,account,access,progress,directory,publicIntakeLinks,unlinked,unlinkedLink,adminReport,adminPostCompare,aggregate,loadAnalysisTargets,companies,projects,counselors,managers,manager,managerProgress,assessment,call,signIn,completeCounselor:args=>db.rpc('secondcareer_complete_counselor_registration',args),completeCounselorV2:args=>db.rpc('secondcareer_complete_counselor_registration_v2',args),recoverCompany:args=>db.rpc('secondcareer_recover_company_registration',args)};
}
module.exports={harness,ids};
