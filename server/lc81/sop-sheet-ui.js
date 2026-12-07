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
 const constructorTwiLayout=[
 ['prepare','1. Подготовить работника',['purpose','known','prep','interest']],
 ['present','2. Представить работу',['round1','round2','round3']],
 ['tryOut','3. Пробное выполнение',['perform','explain','check','correct']],
 ['followUp','4. Сопровождение',['help','control','observe','close']]
 ];
 export function renderTwiPlan(node,material,el,expectedRevision=null){
  if(expectedRevision&&material.revision_id!==expectedRevision)throw Error('Редакция плана TWI не совпадает с открытым СОП или назначением');
  const root=el('div',undefined,'lc9-twi-reader');root.dataset.twiRevision=material.revision_id||'';
  root.append(el('h3','План TWI JI'),el('p',[material.code,'Редакция '+(material.version_no??'—'),'Только чтение'].filter(Boolean).join(' · '),'muted'));
  node.append(root);
  if(!material.exists){root.append(el('p','В этой редакции СОП план TWI не заполнен. Откройте СОП или уточните план у ответственного.','lc81-notice'));return;}
  if(material.outdated||material.status==='Требует проверки')root.append(el('p','План TWI: '+material.status.toLowerCase()+'. Сверьте его с этой редакцией СОП.','lc81-notice'));
  for(const [section,heading,labels] of constructorTwiLayout){
   const wrap=el('section',undefined,'lc9-twi-part'),grid=el('dl',undefined,'lc9-twi-grid');
   for(const key of labels){
    const matches=material.fields.filter(f=>f.section===section&&f.key===key);
    if(matches.length!==1||!matches[0].label)throw Error('Неполное или неоднозначное поле плана TWI');
    const cell=el('div');cell.dataset.twiField=section+'.'+key;cell.append(el('dt',matches[0].label),el('dd',matches[0].value?.trim()?matches[0].value:'Не заполнено в СОП'));grid.append(cell);
   }
   wrap.append(el('h3',heading),grid);root.append(wrap);
  }
 }
