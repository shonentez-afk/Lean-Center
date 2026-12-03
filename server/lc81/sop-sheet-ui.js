// One read-only sheet surface; each mode is independently authorized on server.
window.addEventListener('message',e=>{
 if(e.origin!=='null'||e.data?.kind!=='lc-sop-sheet-size'||!Number.isSafeInteger(e.data.height)||e.data.height<1||e.data.height>60000)return;
 const frame=[...document.querySelectorAll('iframe.lcux-sop-frame')].find(x=>x.contentWindow===e.source);
 if(frame)frame.style.height=Math.max(200,e.data.height)+'px';
});
export function mountSopSheet(host,{mode,id,round_id=null,side='current',workplace_id=null},{el,button}){
 const frame=el('iframe',undefined,'lcux-sop-frame'),scroll=el('div',undefined,'lcux-sop-scroll'),tools=el('div',undefined,'row');
 scroll.setAttribute('role','region');scroll.setAttribute('aria-label','Просмотр листа СОП');scroll.tabIndex=0;
 frame.title=side==='previous'?'Предпросмотр предыдущей редакции СОП':'Предпросмотр СОП';
 frame.tabIndex=-1;frame.setAttribute('sandbox','allow-scripts');frame.referrerPolicy='no-referrer';
 frame.src='/sop/preview?'+new URLSearchParams({mode,id,side,...(round_id?{round_id}:{}),...(workplace_id?{workplace_id}:{})});
 const fit=button('По ширине',()=>zoom(false)),full=button('100 %',()=>zoom(true));
 function zoom(v){scroll.classList.toggle('is-full-size',v);fit.setAttribute('aria-pressed',String(!v));full.setAttribute('aria-pressed',String(v));if(!v)scroll.scrollLeft=0;}
 zoom(false);tools.append(fit,full);scroll.append(frame);host.replaceChildren(tools,scroll);
}
