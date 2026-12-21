// Test shim: answers the service confirm modal (HTML <dialog data-confirm-modal>) with the same handler shape that
// page.on/once('dialog') used for window.confirm: handler({message(),accept(),dismiss()}). The shim clicks the real
// modal buttons, so the modal itself is exercised. An unhandled modal is cancelled, like an unhandled native dialog.
const holders=new WeakMap();
function install(page){
  if(holders.has(page))return holders.get(page);
  const holder={handlers:[]};holders.set(page,holder);
  const decide=(_,message)=>{
    const entry=holder.handlers[0];if(!entry)return false;
    if(entry.once)holder.handlers.shift();
    let answer=false;
    entry.fn({message:()=>message,accept:()=>{answer=true},dismiss:()=>{answer=false}});
    return answer;
  };
  // Commands on one page are sent in order, so registering without awaiting is safe before the next awaited action.
  page.exposeBinding('__confirmDecide',decide).catch(()=>{});
  const observe=()=>{
    if(window.__confirmObserver)return;
    const seen=new WeakSet();
    window.__confirmObserver=new MutationObserver(()=>{
      for(const dialog of document.querySelectorAll('dialog[data-confirm-modal]')){
        if(seen.has(dialog))continue;seen.add(dialog);
        const message=dialog.querySelector('.confirm-modal-body')?.textContent??'';
        window.__confirmDecide(message).then(ok=>dialog.querySelector(ok?'[data-confirm-ok]':'[data-confirm-cancel]')?.click());
      }
    });
    window.__confirmObserver.observe(document.documentElement,{childList:true,subtree:true});
  };
  page.addInitScript(observe).catch(()=>{});
  page.evaluate(observe).catch(()=>{});
  return holder;
}
export function modalOn(page,fn){install(page).handlers.push({fn,once:false})}
export function modalOnce(page,fn){install(page).handlers.push({fn,once:true})}
