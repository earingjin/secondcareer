// Service-wide confirmation modal (replaces window.confirm). Promise<boolean>: true = confirm, false = cancel, Escape,
// backdrop click or close. Every value is inserted as text (never HTML); line breaks in the message are kept by CSS.
let active=null;
// The screens redraw after an action, which can replace the button that opened the modal. Focus then goes to the same
// control in the new markup (same tag, data-* attributes and text), but only while nothing else took the focus.
const signature=el=>el?.attributes?{tag:el.tagName,text:el.textContent.trim(),attrs:[...el.attributes].filter(a=>a.name.startsWith('data-')||a.name==='id').map(a=>[a.name,a.value])}:null;
// The opener may already be replaced by a busy redraw when the modal opens, so the last focused control is remembered too.
let lastSig=null;
if(typeof document!=='undefined')document.addEventListener('focusin',event=>{if(!event.target.closest?.('dialog[data-confirm-modal]'))lastSig=signature(event.target)},true);
function refocus(sig){
  if(!sig||(document.activeElement&&document.activeElement!==document.body))return;
  const found=[...document.querySelectorAll(sig.tag.toLowerCase())].find(el=>el.textContent.trim()===sig.text&&sig.attrs.every(([n,v])=>el.getAttribute(n)===v));
  found?.focus?.();
}
export function confirmModal({title='확인',message='',confirmLabel='확인',cancelLabel='취소',tone='normal'}={}){
  if(active||typeof document==='undefined')return Promise.resolve(false); // one at a time: a second request never runs anything
  return new Promise(resolve=>{
    const trigger=document.activeElement,sig=trigger&&trigger!==document.body?signature(trigger):lastSig,dialog=document.createElement('dialog'),box=document.createElement('div');
    const id='confirm-modal-'+Math.random().toString(36).slice(2,8);
    dialog.className='confirm-modal';dialog.dataset.confirmModal='';dialog.dataset.tone=['caution','danger'].includes(tone)?tone:'normal';
    dialog.setAttribute('aria-labelledby',id+'-title');dialog.setAttribute('aria-describedby',id+'-body');
    box.className='confirm-modal-box';
    const heading=document.createElement('h2'),body=document.createElement('p'),actions=document.createElement('div');
    heading.id=id+'-title';heading.textContent=String(title);
    body.id=id+'-body';body.className='confirm-modal-body';body.textContent=String(message);
    actions.className='acts confirm-modal-actions';
    const cancel=document.createElement('button'),ok=document.createElement('button');
    cancel.type=ok.type='button';cancel.className='btn ghost';ok.className='btn confirm-modal-ok';
    cancel.dataset.confirmCancel='';ok.dataset.confirmOk='';
    cancel.textContent=String(cancelLabel);ok.textContent=String(confirmLabel);
    actions.append(cancel,ok);box.append(heading,body,actions);dialog.append(box);
    let result=false;
    const finish=value=>{if(!dialog.open)return;result=value;cancel.disabled=ok.disabled=true;dialog.close()};
    ok.addEventListener('click',()=>finish(true));
    cancel.addEventListener('click',()=>finish(false));
    dialog.addEventListener('click',event=>{if(event.target===dialog)finish(false)});
    dialog.addEventListener('close',()=>{
      if(active?.dialog===dialog)active=null;
      dialog.remove();
      if(trigger?.isConnected&&typeof trigger.focus==='function')trigger.focus();
      resolve(result);
      for(const delay of [0,80,300])setTimeout(()=>refocus(sig),delay);
    });
    document.body.append(dialog);active={dialog,finish};
    dialog.showModal();
    // Risky actions start on "cancel"; plain confirmations start on "confirm".
    (dialog.dataset.tone==='normal'?ok:cancel).focus();
  });
}
// Cancels an open modal (logout, session loss): the pending action then sees "false" and runs nothing.
export function closeConfirmModal(){active?.finish(false)}
