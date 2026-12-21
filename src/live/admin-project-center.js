import {esc} from './fields.js';
import {confirmImpact} from './impact-confirm.js';
import {PROJECT_TYPES,PROJECT_FIELDS as FIELDS,projectTypeOptions} from './admin-projects.js';

// 관리자 '프로젝트 관리' 메뉴: 고객사와 무관하게 프로젝트를 먼저 등록·관리한다.
// 새로 등록한 프로젝트는 고객사 미배정이며, 고객사 배정은 '고객사·프로젝트 관리'에서 고객사가 가져오는 방식으로만 한다.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const SCOPES=[['all','전체'],['unassigned','고객사 미배정'],['assigned','고객사 배정 완료']];
const STATUSES=[['all','전체'],['active','활성'],['inactive','비활성']];
const statusLabel=s=>s==='active'?'활성':'비활성';
const fresh=()=>({data:null,detail:null,form:null,savedNew:false,message:'',working:false,query:{search:'',status:'all',scope:'all',page:1,pageSize:20}});
const values=p=>Object.fromEntries(FIELDS.map(([k])=>[k,p?.[k]??'']));
const rowOK=r=>r&&uuid(r.id)&&(r.company_id===null||uuid(r.company_id))&&(r.companyName===null||typeof r.companyName==='string')&&
  (r.company_id!==null||r.companyName===null)&&['name','project_type','start_date','end_date','pm_name','created_at'].every(k=>typeof r[k]==='string')&&['active','inactive'].includes(r.status);
const detailOK=r=>r&&uuid(r.id)&&(r.company_id===null||uuid(r.company_id))&&['name','project_type','start_date','end_date','pm_name','created_at','pm_email','pm_phone','updated_at'].every(k=>typeof r[k]==='string'&&r[k])&&['active','inactive'].includes(r.status);

export function createAdminProjectCenter({api,canUse}){
  let host=null,generation=0,state=fresh();
  const current=run=>run===generation&&canUse();
  function draw(){
    if(!host)return;
    const s=state,off=s.working?'disabled':'';
    const field=([key,label,type,max])=>{
      const attrs='id="pc-'+key+'" name="'+key+'" class="in" required '+off;
      const input=type==='select'?'<select '+attrs+'>'+projectTypeOptions(s.form[key])+'</select>':
        '<input '+attrs+' type="'+type+'" '+(max?'maxlength="'+max+'"':'')+' value="'+esc(s.form[key])+'">';
      return '<div class="field"><label for="pc-'+key+'">'+label+' *</label>'+input+'</div>';
    };
    const chip=p=>p.company_id===null?'<span class="admin-status-chip needs-action" data-project-unassigned>미배정</span>':esc(p.companyName??'고객사 확인 필요');
    const rows=s.data?.projects.map(p=>'<tr><td>'+esc(p.name)+'</td><td>'+esc(PROJECT_TYPES.find(([k])=>k===p.project_type)?.[1]??p.project_type)+'</td><td>'+chip(p)+
      '</td><td>'+esc(p.start_date)+' ~ '+esc(p.end_date)+'</td><td>'+esc(p.pm_name)+'</td><td>'+statusLabel(p.status)+
      '</td><td><button type="button" class="btn ghost sm" data-pc-action="detail" data-id="'+esc(p.id)+'" '+off+'>프로젝트 설정</button></td></tr>').join('');
    const lastPage=Math.max(1,Math.ceil((s.data?.total??0)/s.query.pageSize));
    host.innerHTML=[
      '<h2 tabindex="-1">프로젝트 관리</h2>',
      '<p class="hintline">프로젝트를 고객사와 별도로 먼저 등록하고 관리합니다. 고객사는 \'고객사·프로젝트 관리\'에서 미배정 프로젝트를 가져와 한 번만 배정하며, 배정 후에는 변경할 수 없습니다. 미배정 프로젝트는 진단 링크·참여자 배정·통계 분석 대상이 아닙니다.</p>',
      '<p role="status" data-pc-message>',esc(s.working?'처리 중입니다.':s.message),'</p>',
      s.form?[
        '<button class="btn ghost" type="button" data-pc-action="close" ',off,'>프로젝트 목록으로</button>',
        s.detail&&s.savedNew?'<button class="btn" type="button" data-pc-action="new" '+off+'>계속 등록하기</button>':'',
        '<form data-pc-form><fieldset class="admin-settings-group"><legend>',s.detail?'프로젝트 설정':'새 프로젝트 등록 (고객사 미배정)','</legend>',
        s.detail?'<p class="hintline" data-pc-company>고객사: '+(s.detail.company_id===null?'미배정':esc(state.companyName??'배정됨'))+'</p>':'',
        '<div class="admin-settings-fields">',FIELDS.map(field).join(''),'</div>',
        '<div class="acts admin-settings-actions"><button class="btn" ',off,'>프로젝트 저장</button></div></fieldset></form>',
        s.detail?'<button class="btn ghost" type="button" data-pc-action="status" '+off+'>'+(s.detail.status==='active'?'프로젝트 비활성화':'프로젝트 재활성화')+'</button>':''
      ].join(''):[
        '<form data-pc-search><div class="admin-form-toolbar"><label for="pc-search">프로젝트명 검색 <input class="in" id="pc-search" name="search" maxlength="200" value="',esc(s.query.search),'" ',off,'></label>',
        '<label for="pc-scope">고객사 배정 <select class="in" id="pc-scope" name="scope" ',off,'>',SCOPES.map(([v,l])=>'<option value="'+v+'" '+(s.query.scope===v?'selected':'')+'>'+l+'</option>').join(''),'</select></label>',
        '<label for="pc-status">프로젝트 상태 <select class="in" id="pc-status" name="status" ',off,'>',STATUSES.map(([v,l])=>'<option value="'+v+'" '+(s.query.status===v?'selected':'')+'>'+l+'</option>').join(''),'</select></label>',
        '<div class="acts"><button class="btn ghost" ',off,'>프로젝트 목록 조회</button><button class="btn" type="button" data-pc-action="new" ',off,'>프로젝트 등록</button></div></div></form>',
        s.data?[
          '<div class="scroll admin-table-scroll" tabindex="0" role="region" aria-label="프로젝트 목록"><table class="t" data-pc-list><thead><tr><th>프로젝트명</th><th>유형</th><th>고객사</th><th>사업 기간</th><th>담당 PM</th><th>상태</th><th>업무</th></tr></thead><tbody>',
          rows||'<tr><td colspan="7">조건에 맞는 프로젝트가 없습니다.</td></tr>','</tbody></table></div>',
          '<div class="pager" role="navigation" aria-label="프로젝트 목록 페이지"><button type="button" data-pc-action="previous" ',s.query.page<=1?'disabled':off,'>이전</button>',
          '<span>',s.query.page,' / ',lastPage,'페이지 · 총 ',s.data.total,'개</span><button type="button" data-pc-action="next" ',s.query.page>=lastPage?'disabled':off,'>다음</button></div>'
        ].join(''):''
      ].join('')
    ].join('');
  }
  async function load(run,q){
    state.query=q;
    const r=await api.projectScope(q.scope,q);
    if(!current(run))return;
    if(!r||r.scope!==q.scope||!Array.isArray(r.projects)||!r.projects.every(rowOK)||!Number.isSafeInteger(r.total)||r.total<0||r.page!==q.page||r.pageSize!==q.pageSize||
       r.search!==q.search||r.status!==q.status||r.projects.length>q.pageSize)throw Error('프로젝트 목록 응답을 확인하지 못했습니다.');
    state.data=r;
  }
  async function operate(work){
    if(state.working||!canUse())return;
    const run=generation;state.working=true;state.message='';draw();
    try{await work(run)}catch(error){if(current(run))state.message=error.message}
    finally{if(current(run)){state.working=false;draw()}}
  }
  const list=q=>operate(async run=>{state.data=null;await load(run,q)});
  function onInput(e){if(state.form&&FIELDS.some(([k])=>e.target.name===k))state.form[e.target.name]=e.target.value}
  async function save(id,body,name=null){
    await operate(async run=>{
      const off=body.status==='inactive';
      const result=body.status
        ?await confirmImpact({kind:off?'project':'project-reactivate',name,includeCompanyManagers:api.companyManagerAdminAvailable(),load:()=>api.projectImpact(id),stillValid:()=>current(run),execute:key=>api.saveProject(id,{...body,confirmedImpact:key}),
          question:off?'프로젝트를 비활성화(업무 종료)하시겠습니까?':'프로젝트를 재활성화하시겠습니까?'})
        :await api.saveProject(id,body);
      if(!current(run))return;
      if(result===null){state.message=`프로젝트 ${off?'비활성화':'재활성화'}를 취소했습니다. 변경한 내용은 없습니다.`;return}
      if(!detailOK(result?.project)||(id&&result.project.id!==id)||(!id&&result.project.company_id!==null)||(body.status&&result.project.status!==body.status))
        throw Error('프로젝트 저장 결과를 확인하지 못했습니다. 목록을 다시 조회해 주세요.');
      state.detail=result.project;state.form=values(result.project);state.data=null;state.savedNew=!id;
      state.message=id?'프로젝트를 저장했습니다.':'프로젝트를 고객사 미배정 상태로 등록했습니다.';
      try{await load(run,{...state.query,page:1})}catch{if(current(run))state.message='프로젝트는 저장했지만 목록을 불러오지 못했습니다. 목록을 다시 조회해 주세요.'}
    });
  }
  async function onSubmit(e){
    e.preventDefault();
    if(state.working||!canUse())return;
    if(e.target.matches('[data-pc-search]')){
      const d=new FormData(e.target);
      await list({...state.query,search:String(d.get('search')).trim().replace(/\s+/gu,' '),scope:d.get('scope'),status:d.get('status'),page:1});return;
    }
    if(!e.target.matches('[data-pc-form]')||!state.form)return;
    if(state.form.end_date<state.form.start_date){state.message='종료일은 시작일보다 빠를 수 없습니다.';draw();return}
    const id=state.detail?.id;
    await save(id,id?{...state.form,expectedUpdatedAt:state.detail.updated_at}:{...state.form});
  }
  async function onClick(e){
    const b=e.target.closest('[data-pc-action]');
    if(!b||b.disabled||state.working||!canUse())return;
    const a=b.dataset.pcAction;
    if(a==='new'){state.detail=null;state.form=values();state.savedNew=false;state.message='';draw();return}
    if(a==='close'){state.detail=null;state.form=null;state.savedNew=false;draw();return}
    if(a==='previous'||a==='next'){await list({...state.query,page:state.query.page+(a==='next'?1:-1)});return}
    if(a==='detail'&&uuid(b.dataset.id)){
      const id=b.dataset.id,row=state.data?.projects.find(p=>p.id===id);
      await operate(async run=>{
        const r=await api.project(id);
        if(!current(run))return;
        if(!detailOK(r?.project)||r.project.id!==id)throw Error('프로젝트 상세 응답을 확인하지 못했습니다.');
        state.savedNew=false;state.detail=r.project;state.form=values(r.project);state.companyName=row?.companyName??null;
      });
      return;
    }
    if(a==='status'&&state.detail)await save(state.detail.id,{status:state.detail.status==='active'?'inactive':'active',expectedUpdatedAt:state.detail.updated_at},state.detail.name);
  }
  function detach(){
    if(!host)return;
    host.removeEventListener('input',onInput);host.removeEventListener('change',onInput);host.removeEventListener('click',onClick);host.removeEventListener('submit',onSubmit);
    host=null;
  }
  function reset(){detach();generation++;state=fresh()}
  return {
    mount(el){
      if(!el||!canUse())return;
      detach();host=el;draw();
      host.addEventListener('input',onInput);host.addEventListener('change',onInput);host.addEventListener('click',onClick);host.addEventListener('submit',onSubmit);
      if(!state.data&&!state.form&&!state.working)void list(state.query);
    },
    unmount:detach,reset
  };
}
