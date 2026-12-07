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

// Shared read-only TWI plan, exact constructor order; empty values stay empty.
 const constructorTwiLayout=[["1. Подготовить работника",["Цель обучения","Что работник уже знает / умеет","Что подготовить до начала","Как поставить задачу и заинтересовать"]],["2. Представить работу",["Показ работы целиком","Разбор каждого Important Step","Проверка понимания"]],["3. Пробное выполнение",["Самостоятельное выполнение","Объяснение при выполнении","Что проверяет инструктор","Как исправлять ошибки"]],["4. Сопровождение",["К кому обращаться за помощью","Что контролировать после обучения","Какие признаки наблюдать","Как понять, что работник освоил работу"]]];
 export function renderTwiPlan(node,material,el){
  const sections=['prepare','present','tryOut','followUp'];
  if(!material.exists){node.append(el('p','В этой редакции СОП план TWI не заполнен. Откройте СОП или уточните план у ответственного.','lc81-notice'));return;}
  if(material.outdated||material.status==='Требует проверки')node.append(el('p','План TWI: '+material.status.toLowerCase()+'. Сверьте его с этой редакцией СОП.','lc81-notice'));
  for(const [i,[heading,labels]] of constructorTwiLayout.entries()){
   const wrap=el('section',undefined,'lc9-twi-part'),grid=el('dl',undefined,'lc9-twi-grid');
   const fields=material.fields.filter(f=>f.section===sections[i]);
   for(const [j,label] of labels.entries()){const cell=el('div');cell.append(el('dt',label),el('dd',fields[j]?.value?.trim()?fields[j].value:'Не заполнено в СОП'));grid.append(cell);}
   wrap.append(el('h3',heading),grid);node.append(wrap);
  }
 }
