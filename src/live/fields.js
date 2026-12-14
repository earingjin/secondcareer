export const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const getPath=(o,p)=>p.split('.').reduce((a,k)=>a==null?a:a[k],o);
export function setPath(o,p,v){const k=p.split('.');let c=o;for(let i=0;i<k.length-1;i++){if(c[k[i]]==null)c[k[i]]={};c=c[k[i]]}c[k[k.length-1]]=v}

export const officialCompanyLabel=p=>p.officialCompanyName??(p.companyId===null?'미분류':p.companyId?'고객사 확인 필요':'조회 정보 없음');
export const matchesOfficialCompany=(p,filter)=>filter==='all'||p.companyId===(filter==='unclassified'?null:filter);

export function namedChoices(items){
  const names=new Map();
  for(const item of items)names.set(item.name,(names.get(item.name)||0)+1);
  return items.map(item=>{
    if(names.get(item.name)===1)return {id:item.id,label:item.name};
    const shortId=item.id.slice(-8);
    const suffix=item.loginId||(items.some(other=>other!==item&&other.name===item.name&&other.id.endsWith(shortId))?item.id:shortId);
    return {id:item.id,label:`${item.name} (${suffix})`};
  });
}
