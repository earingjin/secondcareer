import {esc} from './fields.js';
import {confirmImpact} from './impact-confirm.js';
import {confirmModal} from './confirm-modal.js';

export const PROJECT_TYPES=[
  ['reemployment','재취업지원서비스'],
  ['outplacement','전직지원서비스'],
  ['corporate_consulting','기업컨설팅']
];
export function projectTypeOptions(value){
  const options=[['','선택'],...PROJECT_TYPES];
  if(value&&!options.some(([type])=>type===value))options.push([value,value]);
  return options.map(([type,label])=>'<option value="'+esc(type)+'" '+(type===value?'selected':'')+'>'+esc(label)+'</option>').join('');
}

export const PROJECT_FIELDS=[
  ['name','프로젝트명','text',200],['project_type','프로젝트 유형','select'],
  ['start_date','사업 시작일','date'],['end_date','사업 종료일','date'],
  ['pm_name','PM 이름','text',100],['pm_email','PM 이메일','email',254],['pm_phone','PM 연락처','tel',30]
];
const FIELDS=PROJECT_FIELDS;
const fresh=()=>({data:null,detail:null,form:null,imp:null,savedNew:false,message:'',working:false,query:{search:'',status:'all',page:1,pageSize:20}});
const values=project=>Object.fromEntries(FIELDS.map(([k])=>[k,project?.[k]??'']));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const statuses=[['all','전체'],['active','활성'],['inactive','비활성']];
const statusLabel=status=>status==='active'?'활성':'비활성';
const rowOK=(row,companyId)=>row&&row.company_id===companyId&&uuid(row.id)&&
  ['name','project_type','start_date','end_date','pm_name','created_at'].every(key=>typeof row[key]==='string')&&
  ['active','inactive'].includes(row.status);
const detailOK=(row,companyId)=>rowOK(row,companyId)&&['pm_email','pm_phone','updated_at'].every(key=>typeof row[key]==='string'&&row[key]);

export function createAdminProjects({api,canUse}){
  let company=null,host=null,generation=0,parentWorking=false,state=fresh();
  function draw(){
    if(!host)return;
    const s=state,off=s.working||parentWorking?'disabled':'';
    const field=([key,label,type,max])=>{
      const attrs='id="project-'+key+'" name="'+key+'" class="in" required '+off;
      const input=type==='select'?'<select '+attrs+'>'+projectTypeOptions(s.form[key])+'</select>':
        '<input '+attrs+' type="'+type+'" '+(max?'maxlength="'+max+'"':'')+' value="'+esc(s.form[key])+'">';
      return '<div class="field"><label for="project-'+key+'">'+label+' *</label>'+input+'</div>';
    };
    const rows=s.data?.projects.map(p=>[
      '<tr><td>',esc(p.name),'</td><td>',esc(PROJECT_TYPES.find(([key])=>key===p.project_type)?.[1]??p.project_type),
      '</td><td>',esc(p.start_date),' ~ ',esc(p.end_date),'</td><td>',esc(p.pm_name),'</td><td>',statusLabel(p.status),
      '</td><td><button type="button" class="btn ghost sm" data-project-action="detail" data-id="',esc(p.id),'" ',off,'>프로젝트 설정</button></td></tr>'
    ].join('')).join('');
    const importPanel=(box,disabled)=>{const imp=box.rows,last=Math.max(1,Math.ceil(box.total/box.pageSize));return ['<section class="admin-settings-group" data-project-import><h4>미배정 프로젝트 가져오기</h4>',
      '<form data-project-import-search><div class="admin-form-toolbar"><label for="project-import-search">프로젝트명 검색 <input class="in" id="project-import-search" name="importSearch" maxlength="200" value="'+esc(box.search)+'" '+disabled+'></label><div class="acts"><button class="btn ghost" '+disabled+'>검색</button></div></div></form>',
      '<p class="hintline">고객사에 아직 배정되지 않은 프로젝트를 이 고객사로 가져옵니다. 한 번 배정하면 다른 고객사로 변경할 수 없습니다.</p>',
      imp.length?'<div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="미배정 프로젝트 목록"><table class="t" data-project-import-list><thead><tr><th>프로젝트명</th><th>유형</th><th>사업 기간</th><th>담당 PM</th><th>상태</th><th>업무</th></tr></thead><tbody>'+
        imp.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+esc(PROJECT_TYPES.find(([key])=>key===p.project_type)?.[1]??p.project_type)+'</td><td>'+esc(p.start_date)+' ~ '+esc(p.end_date)+'</td><td>'+esc(p.pm_name)+'</td><td>'+statusLabel(p.status)+
          '</td><td><button type="button" class="btn sm" data-project-action="import" data-id="'+esc(p.id)+'" '+disabled+'>이 고객사로 가져오기</button></td></tr>').join('')+'</tbody></table></div>'
        :'<p class="hintline" data-project-import-empty>가져올 수 있는 미배정 프로젝트가 없습니다. 프로젝트 관리 메뉴에서 먼저 등록해 주세요.</p>',
      '<div class="pager" role="navigation" aria-label="미배정 프로젝트 페이지"><button type="button" data-project-action="import-previous" '+(box.page<=1?'disabled':disabled)+'>이전</button><span data-project-import-page>'+box.page+' / '+last+'페이지 · 총 '+box.total+'개</span><button type="button" data-project-action="import-next" '+(box.page>=last?'disabled':disabled)+'>다음</button></div>',
      '<div class="acts"><button type="button" class="btn ghost" data-project-action="import-close" '+disabled+'>닫기</button></div></section>'].join('')};
    const lastPage=Math.max(1,Math.ceil((s.data?.total??0)/s.query.pageSize));
    host.innerHTML=[
      '<h3 tabindex="-1">프로젝트 관리</h3><p class="hintline">이 고객사에 소속된 프로젝트를 등록하고 관리합니다.</p>',
      company.status==='inactive'?'<p class="hintline">비활성 고객사는 프로젝트를 새로 등록하거나 재활성화할 수 없습니다.</p>':'',
      '<p role="status" data-project-message>',esc(s.working?'처리 중입니다.':s.message),'</p>',
      s.form?[
        '<button class="btn ghost" type="button" data-project-action="close" ',off,'>프로젝트 목록으로</button>',
        s.detail&&s.savedNew?'<button class="btn" type="button" data-project-action="new" '+(company.status==='active'?off:'disabled')+'>계속 등록하기</button>':'',
        '<form data-project-form><fieldset class="admin-settings-group"><legend>',s.detail?'프로젝트 설정':'새 프로젝트 등록',
        '</legend><div class="admin-settings-fields">',FIELDS.map(field).join(''),'</div>',
        '<div class="acts admin-settings-actions"><button class="btn" ',off,'>프로젝트 저장</button></div></fieldset></form>',
        s.detail?'<button class="btn ghost" type="button" data-project-action="status" '+
          (s.detail.status==='inactive'&&company.status!=='active'?'disabled':off)+'>'+
          (s.detail.status==='active'?'프로젝트 비활성화':'프로젝트 재활성화')+'</button>':''
      ].join(''):[
        '<form data-project-search><div class="admin-form-toolbar"><label for="project-search">프로젝트명 검색 ',
        '<input class="in" id="project-search" name="search" maxlength="200" value="',esc(s.query.search),'" ',off,'>',
        '</label><label for="project-status">프로젝트 상태 <select class="in" id="project-status" name="status" ',off,'>',
        statuses.map(([v,label])=>'<option value="'+v+'" '+(s.query.status===v?'selected':'')+'>'+label+'</option>').join(''),
        '</select></label><div class="acts"><button class="btn ghost" ',off,'>프로젝트 목록 조회</button>',
        '<button class="btn" type="button" data-project-action="new" ',company.status==='active'?off:'disabled','>프로젝트 등록</button>',
        '<button class="btn ghost" type="button" data-project-action="import-open" ',company.status==='active'?off:'disabled','>미배정 프로젝트 가져오기</button></div></div></form>',
        s.imp?importPanel(s.imp,off):'',
        s.data?[
          '<div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="프로젝트 목록">',
          '<table class="t" data-project-list><thead><tr><th>프로젝트명</th><th>유형</th><th>사업 기간</th><th>담당 PM</th><th>상태</th><th>업무</th></tr></thead><tbody>',
          rows||'<tr><td colspan="6">조건에 맞는 프로젝트가 없습니다.</td></tr>','</tbody></table></div>',
          '<div class="pager" role="navigation" aria-label="프로젝트 목록 페이지">',
          '<button type="button" data-project-action="previous" ',s.query.page<=1?'disabled':off,'>이전</button>',
          '<span>',s.query.page,' / ',lastPage,'페이지 · 총 ',s.data.total,'개</span>',
          '<button type="button" data-project-action="next" ',s.query.page>=lastPage?'disabled':off,'>다음</button></div>'
        ].join(''):''
      ].join('')
    ].join('');
  }
  const current=run=>run===generation&&canUse();
  async function load(run,q){
    state.query=q;
    const result=await api.projects(company.id,q);
    if(!current(run))return;
    if(!result||result.companyId!==company.id||!Array.isArray(result.projects)||
       !result.projects.every(p=>rowOK(p,company.id))||!Number.isSafeInteger(result.total)||result.total<0||
       result.page!==q.page||result.pageSize!==q.pageSize||result.search!==q.search||result.status!==q.status||
       result.projects.length>q.pageSize)throw Error('프로젝트 목록 응답을 확인하지 못했습니다.');
    state.data=result;
  }
  async function operate(work){
    if(state.working||parentWorking||!canUse())return;
    const run=generation;state.working=true;state.message='';draw();
    try{await work(run)}catch(error){if(current(run))state.message=error.message}
    finally{if(current(run)){state.working=false;draw()}}
  }
  function list(q){
    return operate(async run=>{state.data=null;await load(run,q)});
  }
  function onInput(e){
    if(state.form&&FIELDS.some(([key])=>e.target.name===key))state.form[e.target.name]=e.target.value;
  }
  async function onSubmit(e){
    e.preventDefault();
    if(state.working||parentWorking||!canUse())return;
    const data=new FormData(e.target);
    if(e.target.matches('[data-project-search]')){
      await list({...state.query,search:String(data.get('search')).trim().replace(/\s+/gu,' '),status:data.get('status'),page:1});return;
    }
    if(e.target.matches('[data-project-import-search]')&&state.imp){
      const q=String(new FormData(e.target).get('importSearch')).trim().replace(/\s+/gu,' ');
      await operate(run=>loadImport(run,q,1));return;
    }
    if(!e.target.matches('[data-project-form]')||!state.form)return;
    const id=state.detail?.id;
    if(!id&&company.status!=='active')return;
    if(state.form.end_date<state.form.start_date){state.message='종료일은 시작일보다 빠를 수 없습니다.';draw();return}
    await save(id,{...state.form,...(id?{expectedUpdatedAt:state.detail.updated_at}:{companyId:company.id})});
  }
  async function loadImport(run,search,page){
    const r=await api.projectScope('unassigned',{search,page,pageSize:20});
    if(!current(run))return;
    if(!r||r.scope!=='unassigned'||r.search!==search||r.page!==page||r.pageSize!==20||!Number.isSafeInteger(r.total)||r.total<0||!Array.isArray(r.projects)||r.projects.length>20||
       !r.projects.every(p=>uuid(p.id)&&p.company_id===null&&typeof p.name==='string'&&['active','inactive'].includes(p.status)))
      throw Error('미배정 프로젝트 목록 응답을 확인하지 못했습니다.');
    state.imp={rows:r.projects,total:r.total,page,pageSize:20,search};
  }
  async function save(id,body,name=null){
    await operate(async run=>{
      // 6-C6: a deactivation (business end) and a reactivation show the server's impact counts first and send the
      // confirmed impact. Other edits (name, dates, PM) are saved as before.
      const off=body.status==='inactive';let reopenEnded=0;
      const result=body.status
        ?await confirmImpact({kind:off?'project':'project-reactivate',name,includeCompanyManagers:api.companyManagerAdminAvailable(),load:()=>api.projectImpact(id),stillValid:()=>current(run),execute:key=>api.saveProject(id,{...body,confirmedImpact:key}),
          question:off?'프로젝트를 비활성화(업무 종료)하시겠습니까?':'프로젝트를 재활성화하시겠습니까?',onConfirmed:i=>{reopenEnded=i.reopenEndedLinks||0}})
        :await api.saveProject(id,body);
      if(!current(run))return;
      if(result===null){state.message=`프로젝트 ${off?'비활성화':'재활성화'}를 취소했습니다. 변경한 내용은 없습니다.`;return}
      if(!detailOK(result?.project,company.id)||(id&&result.project.id!==id)||(body.status&&result.project.status!==body.status)){
        throw Error('프로젝트 저장 결과를 확인하지 못했습니다. 목록을 다시 조회해 주세요.');
      }
      state.detail=result.project;state.form=values(result.project);state.data=null;state.savedNew=!id;
      state.message='프로젝트를 저장했습니다.'+(reopenEnded?` 종료일이 지난 이 프로젝트의 링크 ${reopenEnded}개가 다시 접수를 받습니다. 진단 링크 관리의 "종료일 경과 링크 확인"에서 확인해 주세요.`:'');
      try{await load(run,{...state.query,page:1})}
      catch{if(current(run))state.message='프로젝트는 저장했지만 목록을 불러오지 못했습니다. 목록을 다시 조회해 주세요.'}
    });
  }
  async function onClick(e){
    const button=e.target.closest('[data-project-action]');
    if(!button||button.disabled||state.working||parentWorking||!canUse())return;
    const action=button.dataset.projectAction;
    if(action==='new'&&company.status==='active'){state.detail=null;state.form=values();state.savedNew=false;state.message='';draw();return}
    if(action==='close'){state.detail=null;state.form=null;state.savedNew=false;draw();return}
    if(action==='import-close'){state.imp=null;draw();return}
    if(action==='import-open'&&company.status==='active'){await operate(run=>loadImport(run,'',1));return}
    if((action==='import-previous'||action==='import-next')&&state.imp){await operate(run=>loadImport(run,state.imp.search,state.imp.page+(action==='import-next'?1:-1)));return}
    if(action==='import'&&uuid(button.dataset.id)&&company.status==='active'){
      const row=state.imp?.rows.find(p=>p.id===button.dataset.id);if(!row)return;
      const ok=await confirmModal({title:'프로젝트 가져오기',message:'"'+row.name+'" 프로젝트를 "'+company.name+'" 고객사로 가져옵니다. 한 번 배정하면 다른 고객사로 변경할 수 없습니다. 계속하시겠습니까?',confirmLabel:'가져오기'});
      if(!ok)return;
      await operate(async run=>{
        const latest=await api.project(row.id);
        if(!current(run))return;
        if(!detailOK(latest?.project,null)||latest.project.id!==row.id)throw Error('프로젝트 상세 응답을 확인하지 못했습니다. 목록을 다시 조회해 주세요.');
        const result=await api.assignProject(row.id,company.id,latest.project.updated_at);
        if(!current(run))return;
        if(!detailOK(result?.project,company.id)||result.project.id!==row.id)throw Error('프로젝트 가져오기 결과를 확인하지 못했습니다. 목록을 다시 조회해 주세요.');
        state.imp=null;state.data=null;
        state.message='"'+result.project.name+'" 프로젝트를 이 고객사로 가져왔습니다.';
        try{await load(run,{...state.query,page:1})}catch{if(current(run))state.message='프로젝트를 가져왔지만 목록을 불러오지 못했습니다. 목록을 다시 조회해 주세요.'}
      });
      return;
    }
    if(action==='previous'||action==='next'){await list({...state.query,page:state.query.page+(action==='next'?1:-1)});return}
    if(action==='detail'&&uuid(button.dataset.id)){
      const id=button.dataset.id;
      await operate(async run=>{
        const result=await api.project(id);
        if(!current(run))return;
        if(!detailOK(result?.project,company.id)||result.project.id!==id)throw Error('프로젝트 상세 응답을 확인하지 못했습니다.');
        state.detail=result.project;state.form=values(result.project);state.savedNew=false;
      });
      return;
    }
    if(action==='status'&&state.detail){
      const status=state.detail.status==='active'?'inactive':'active';
      if(status==='active'&&company.status!=='active')return;
      await save(state.detail.id,{status,expectedUpdatedAt:state.detail.updated_at},state.detail.name);
    }
  }
  function detach(){
    if(!host)return;
    host.removeEventListener('input',onInput);host.removeEventListener('change',onInput);
    host.removeEventListener('click',onClick);host.removeEventListener('submit',onSubmit);
    host=null;
  }
  function reset(){detach();generation++;company=null;state=fresh()}
  return {mount(el,target,working){
    const changed=company?.id!==target.id;
    if(changed)reset();else detach();
    host=el;company=target;parentWorking=working;
    draw();
    host.addEventListener('input',onInput);host.addEventListener('change',onInput);
    host.addEventListener('click',onClick);host.addEventListener('submit',onSubmit);
    if(!working&&!state.data&&!state.working&&!state.message)void list(state.query);
  },reset};
}
