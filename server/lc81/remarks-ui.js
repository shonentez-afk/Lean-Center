// Protected UI. The server owns identity, exact revision and authorization.
const states={draft:'Черновик',new:'Новое',review:'На рассмотрении',accepted:'Принято к улучшению',rejected:'Отклонено',task:'Создано мероприятие'};
const commands={begin:'Открыт черновик',submit:'Отправлено',take:'Взято в рассмотрение',accept:'Принято',reject:'Отклонено',task:'Создано мероприятие'};
export async function photoPayload(file){
 if(!file)return null;
 if(file.size>12*1024*1024||!/^image\/(?:jpeg|png|webp)$/.test(file.type))throw Error('Выберите JPEG, PNG или WebP до 12 МБ');
 let bitmap;
 try{bitmap=await createImageBitmap(file)}catch{throw Error('Не удалось прочитать фотографию')}
 try{
  if(bitmap.width*bitmap.height>24*1024*1024)throw Error('Слишком большое разрешение фотографии');
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{alpha:false});
  for(const max of [640,480,320,240]){
   const scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));
   canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
   const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
   if(!blob||blob.size>250*1024)continue;
   const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
   for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
   return btoa(binary);
  }
  throw Error('Фото слишком большое после сжатия. Выберите другое фото или отправьте текст.');
 }finally{bitmap.close()}
}
export function createRemarksUI({api,button,panel,table,el,input,select,form,value,note,discard,openLinked,recovery,refresh,section}){
 const textarea=(name,label,max)=>{const l=el('label',label,'field'),n=el('textarea');n.name=name;n.required=true;n.maxLength=max;n.rows=4;l.append(n);return l};
 const title=d=>d.kind==='step'?'Замечание к шагу СОП':'Замечание к рабочему месту';
 const context=d=>panel('Контекст замечания',el('p',d.context),el('p',d.place||'Рабочее место не определено в привязке СОП','muted'));
 const change=(d,command,note=null,task=null)=>api('remarks/change',{id:d.id,expected_revision:d.rev,command,note,task,...(command!=='discard'&&d.routing&&Object.hasOwn(d.routing,'assignment_id')?{assignment_id:d.routing.assignment_id}:{})});
 const pendingBegin=new Map();let filter='all';
 function reset(){pendingBegin.clear();filter='all'}
 const routingText=d=>!d.routing?'—':d.routing.state==='unassigned'?(d.routing.intake&&d.state==='new'?'Ожидает первого взятия в рассмотрение':'Нет адресата · очередь участка'):d.routing.mine?'Вы ответственны за разбор':d.routing.name?'Ответственный: '+d.routing.name:'Ответственный назначен';
 async function list(host,back=null,confirmed=false){
  if(!confirmed&&!discard())return false;
  const d=await api('remarks'),n=panel('Замечания сотрудников',el('p','Свои замечания и доступные обращения участка. Рабочая инструкция не изменяется автоматически.'));
  const controls=el('div',undefined,'row'),body=el('div'),tabs=[];
  const draw=()=>{
   for(const [key,b] of tabs){b.setAttribute('aria-pressed',String(key===filter));b.classList.toggle('primary',key===filter)}
   const items=d.items.filter(r=>filter==='all'||filter==='mine'&&r.mine||filter==='review'&&(r.can_take||r.can_review&&['new','review','accepted'].includes(r.state))||filter==='assigned'&&r.routing?.mine);
   body.replaceChildren(items.length?table(['Дата','Источник','Статус','Маршрутизация','Действие'],items.map(r=>[r.created_at.slice(0,10),r.context+(r.place?' · '+r.place:''),states[r.state]||r.state,routingText(r),button(r.state==='draft'?'Продолжить черновик':'Открыть замечание',()=>detail(host,r.id,back))])):el('p','Нет доступных замечаний','empty'));
  };
  for(const [key,label] of [['all','Все доступные'],['mine','Мои замечания'],['review','Требуют рассмотрения'],['assigned','Назначены мне']]){
   const b=button(label,()=>{filter=key;draw()});tabs.push([key,b]);controls.append(b);
  }
  controls.append(button('Обновить',()=>list(host,back)));
  if(back)controls.append(button('Назад к инструкции / месту',back));
  n.append(controls,body);draw();host.replaceChildren(n);section(host);refresh();return true;
 }
 async function begin(host,source,back=null,{fresh=false,initialText=null}={}){
  if(!discard())return false;
  const key=JSON.stringify([source,fresh]),id=pendingBegin.get(key)||crypto.randomUUID();pendingBegin.set(key,id);
  try{
   const d=await api('remarks/begin'+(fresh?'':'?resume=1'),{id,...source});pendingBegin.delete(key);
   if(d.resume_choice){
    const n=panel('Есть черновики к прежней редакции',el('p','Текущая инструкция: '+d.current_context),el('p','Старые замечания останутся привязаны к исходной редакции и шагу. Выберите продолжение или создайте новое явно.','lc81-notice'));
    for(const old of d.resume_choice)n.append(panel(old.context,button('Продолжить прежний черновик',()=>detail(host,old.id,back,{confirmed:true}))));
    n.append(button('Новый черновик для текущей редакции',()=>begin(host,source,back,{fresh:true,initialText})));
    if(back)n.append(button('Вернуться к инструкции / месту',back));host.replaceChildren(n);section(host);refresh();return true;
   }
   return await detail(host,d.id,back,{confirmed:true,initialText});
  }catch(e){if(e.status&&e.status<500&&e.status!==429)pendingBegin.delete(key);throw e}
 }
 async function detail(host,id,back=null,{confirmed=false,initialText=null,assignment=null,onSaved=null}={}){
  if(!confirmed&&!discard())return false;
  const d=await api('remarks/detail?'+new URLSearchParams({id,...(assignment?{remark_assignment:assignment}:{})})),n=panel(title(d),el('p',states[d.state]||d.state,'pill'),context(d));
  const refreshRecord=async()=>{if(onSaved)await onSaved();else await detail(host,id,back)};
  n.append(button('Все замечания',()=>list(host,back)));
  if(d.routing)n.append(el('p',routingText(d),d.routing.state==='unassigned'?'lc81-notice':'muted'));
  if(back)n.append(button('Вернуться к инструкции / месту',back));
  if(d.state==='draft'&&d.mine){
   const formScope=recovery.scope(),sameScope=()=>recovery.scope()===formScope;
   const recovered=await recovery.load('remark',d.id);
   if(!sameScope())throw new DOMException('Сеанс изменился','AbortError');
   const exactContext=JSON.stringify(d.source);
   let needsPhoto=!!recovered?.photoSelected,photoToken=recovered?.photoToken||null,attachment=null,photoSaved=false,processing=false,photoGeneration=0,closed=false;
   if(recovered?.context===exactContext&&photoToken){attachment=await recovery.loadPhoto(d.id,exactContext,photoToken);photoSaved=!!attachment;needsPhoto=!attachment&&needsPhoto;}
   if(!sameScope())throw new DOMException('Сеанс изменился','AbortError');
   const photo=el('input');photo.type='file';photo.accept='image/jpeg,image/png,image/webp';photo.setAttribute('capture','environment');photo.name='photo_file';
   const label=el('label','Фото (необязательно)','field');label.append(photo);
   const guard=el('input');guard.type='hidden';guard.name='photo_guard';
   const description=textarea('description','Опишите проблему или предложение',3000),text=description.querySelector('textarea');
   const localStatus=el('p','Текст пока не сохранён на устройстве.','muted');localStatus.setAttribute('role','status');
   const preview=el('canvas',undefined,'lc834-photo');preview.setAttribute('aria-label','Превью фотографии черновика');preview.hidden=true;
   const photoStatus=el('p','Фото не выбрано.','muted');photoStatus.setAttribute('role','status');
   const controls=el('div',undefined,'row'),replace=el('button','Заменить'),remove=el('button','Удалить');
   replace.type=remove.type='button';controls.append(replace,remove);
   const compose=el('div',undefined,'lc840-local-compose');compose.append(el('p','Нет сети. Только локальный черновик, отправка недоступна.','lc840-offline-label lc81-notice'),description,label,preview,controls,photoStatus,guard,localStatus);
   function syncControls(){replace.hidden=remove.hidden=!(attachment||needsPhoto||processing);preview.hidden=!attachment;label.firstChild.textContent=attachment?'Фото (выберите для замены)':'Фото (необязательно)';f.querySelector('button.primary').disabled=processing}
   async function drawPhoto(seq){
    if(!attachment){preview.width=preview.height=1;preview.hidden=true;return}
    const data=Uint8Array.from(atob(attachment),v=>v.charCodeAt(0)),bitmap=await createImageBitmap(new Blob([data],{type:'image/png'}));
    try{if(seq!==photoGeneration||closed||!sameScope())return;preview.width=bitmap.width;preview.height=bitmap.height;preview.getContext('2d').drawImage(bitmap,0,0);preview.hidden=false}finally{bitmap.close()}
   }
   const conflict=el('div');conflict.hidden=true;conflict.tabIndex=-1;conflict.setAttribute('role','alert');conflict.className='lc81-notice lc81-inline-conflict';
   let serial=0;
   async function preserve(){

    if(closed||!sameScope())return false;
    const seq=++serial,snapshot={description:text.value,context:exactContext,photoSelected:needsPhoto||!!attachment||processing,photoToken:photoSaved?photoToken:null};
    localStatus.textContent='Сохранение текста на устройстве…';
    const ok=await recovery.save('remark',d.id,snapshot);
    if(seq!==serial||closed||!sameScope())return false;
    localStatus.textContent=ok?'Текст защищённо сохранён на этом устройстве до окончания текущего сеанса.':'Текст пока только в этой вкладке. Не закрывайте её.';
    if(attachment&&!processing){photoStatus.textContent=ok&&photoSaved?'Фото защищённо сохранено на устройстве до окончания текущего сеанса.':'Фото осталось только в открытой вкладке. Не закрывайте её.'}
    return ok;
   }
   const f=form([el('p','Контекст зафиксирован сервером. Если появилась новая редакция, замечание остаётся привязанным к исходному шагу. Черновое восстановление не является отправкой. Текст и нормализованное фото шифруются для текущего сеанса; при выходе, истечении сеанса или смене устройства восстановление недоступно.','lc81-notice'),compose,conflict,el('p','Фото уменьшится и сохранится без исходных метаданных. Не фотографируйте людей, пароли и конфиденциальные данные. При непосредственной опасности действуйте по установленному порядку предприятия, не ждите ответа в реестре.','muted')],'Отправить замечание',async f=>{
    if(processing){note('Дождитесь обработки фото.',true);return}
    if(needsPhoto&&!attachment&&!confirm('Фото не восстановлено. Отправить замечание без фото?'))return;
    const payload={id:d.id,expected_revision:d.rev,description:value(f,'description'),photo:attachment};
    try{await api('remarks/submit',payload)}catch(e){
     if(e.status!==409)throw e;
     let actual=null;try{actual=await api('remarks/detail?id='+encodeURIComponent(d.id))}catch(err){if(err.status===401)throw err}
     conflict.hidden=false;conflict.replaceChildren(el('strong',actual&&actual.state!=='draft'?'Черновик уже изменён в другой вкладке.':'Не удалось сохранить: контекст изменился.'),el('p',e.message+' Ваш текст сохранён на экране. Не повторяйте отправку вслепую.'));
     const copy=button('Скопировать мой текст',async()=>{try{await navigator.clipboard.writeText(text.value);note('Ваш текст скопирован')}catch{text.focus();text.select();note('Выделен ваш текст. Скопируйте его вручную.')}});
     conflict.append(copy);
     if(actual&&actual.state!=='draft'){
      f.querySelector('button[type=submit],button.primary').disabled=true;cancel.disabled=true;photo.disabled=true;replace.disabled=remove.disabled=true;text.readOnly=true;
      conflict.append(button('Открыть отправленное замечание',()=>detail(host,d.id,back)),button('Начать новое с моим текстом',()=>begin(host,d.source,back,{fresh:true,initialText:text.value})));
     }else conflict.append(button('Сверить состояние',()=>detail(host,d.id,back)));
     await preserve();note(e.message,true);conflict.focus();conflict.scrollIntoView({block:'center'});return;
    }
    closed=true;serial++;photoGeneration++;recovery.remove('remark',d.id);await recovery.removePhoto(d.id);f.lcResetForm?.();note('Замечание зарегистрировано');await detail(host,d.id,back,{confirmed:true});
   });
   const cancel=button('Отменить черновик',async()=>{if(!confirm('Отменить черновик замечания?'))return;await change(d,'discard');closed=true;serial++;photoGeneration++;recovery.remove('remark',d.id);await recovery.removePhoto(d.id);f.lcResetForm?.();note('Черновик отменён');await list(host,back,true)});

   function dirtyPhoto(){guard.value=crypto.randomUUID();guard.dispatchEvent(new Event('input',{bubbles:true}))}
   replace.addEventListener('click',()=>photo.click());
   remove.addEventListener('click',async()=>{
    if(closed||!sameScope())return;
    const seq=++photoGeneration;attachment=null;photoToken=null;needsPhoto=false;photoSaved=false;processing=false;photo.value='';dirtyPhoto();syncControls();void drawPhoto(seq);
    photoStatus.textContent='Фото удаляется из черновика…';const deletion=recovery.removePhoto(d.id),saved=await preserve(),removed=await deletion;
    if(seq===photoGeneration&&!closed)photoStatus.textContent=saved||removed?'Фото удалено из черновика.':'Фото удалено на экране, но хранилище недоступно. Не закрывайте вкладку.';
   });
   photo.addEventListener('change',async()=>{
    const file=photo.files[0];if(!file||closed||!sameScope())return;
    const seq=++photoGeneration;attachment=null;photoToken=crypto.randomUUID();needsPhoto=true;photoSaved=false;processing=true;dirtyPhoto();syncControls();void drawPhoto(seq);
    photoStatus.textContent='Фото обрабатывается и сохраняется…';
    const invalidated=recovery.removePhoto(d.id);void preserve();
    try{
     const normalized=await photoPayload(file);if(seq!==photoGeneration||closed||!sameScope())return;
     attachment=normalized;needsPhoto=false;syncControls();await drawPhoto(seq);
     if(seq!==photoGeneration||closed||!sameScope())return;
     await invalidated;if(seq!==photoGeneration||closed||!sameScope())return;
     const saved=await recovery.savePhoto(d.id,exactContext,photoToken,attachment);
     if(seq!==photoGeneration||closed||!sameScope())return;
     processing=false;photoSaved=saved;syncControls();await preserve();
    }catch(e){if(seq!==photoGeneration||closed||!sameScope())return;processing=false;attachment=null;needsPhoto=true;photoSaved=false;syncControls();await preserve();photoStatus.textContent=e.message+' — прикрепите фото снова.'}
   });
   text.addEventListener('input',()=>void preserve());
   if(typeof initialText==='string')text.value=initialText.slice(0,3000);
   else if(typeof recovered?.description==='string')text.value=recovered.description.slice(0,3000);
   if(attachment){guard.value='restored';try{await drawPhoto(photoGeneration);photoStatus.textContent='Фото восстановлено. Проверьте превью.'}catch{attachment=null;photoSaved=false;needsPhoto=true;photoStatus.textContent='Фото не восстановлено — прикрепите его снова.'}}
   else if(needsPhoto){guard.value='reattach';photoStatus.textContent='Фото не восстановлено — прикрепите его снова.'}
   if(text.value)localStatus.textContent='Текст восстановлен. Проверьте и отправьте замечание.';
   if(!sameScope())throw new DOMException('Сеанс изменился','AbortError');
   syncControls();
   if(initialText!==null)void preserve();
   n.append(f,cancel,button('Новый черновик',()=>begin(host,d.source,back,{fresh:true})));
  }else{
   n.append(el('p','Автор: '+d.author),el('p',d.description||'—'));
   if(d.has_photo){
    const box=el('div');box.append(button('Показать фото замечания',()=>{if(box.querySelector('img'))return;const img=el('img',undefined,'lc834-photo');img.alt='Фото замечания';img.src='/api/lc81/remarks/photo?id='+encodeURIComponent(d.id);img.addEventListener('error',()=>{img.remove();note('Фото недоступно',true)},{once:true});box.append(img)}));n.append(box);
   }
   if(d.task)n.append(el('p','Связано корректирующее мероприятие'+(d.task.title?' · '+d.task.title+' · '+d.task.due_on:'')),...(d.task.id?[button('Открыть мероприятие',()=>openLinked(host,{type:'task',id:d.task.id}))]:[]));
   if(d.can_assign){
    const choices=[['none','Снять назначение'],...d.reviewer_choices.map(o=>[o.account_id,o.name])],choice=select('account_id','Ответственный за разбор',choices);
    n.append(panel('Назначить или передать разбор',form([choice,textarea('assignment_reason','Основание назначения',500)],'Сохранить назначение',async f=>{
     const v=value(f,'account_id');await api('remarks/assign',{id:d.id,expected_revision:d.rev,expected_assignment_id:d.routing?.assignment_id??null,account_id:v==='none'?null:v,note:value(f,'assignment_reason')});
     f.lcResetForm?.();note('Ответственный зарегистрирован');await refreshRecord();
    })));
   }
   if(d.can_take||d.can_review&&d.state==='new')n.append(button('Взять на рассмотрение',async()=>{
    try{await change(d,'take');note('Замечание взято на рассмотрение');await refreshRecord()}
    catch(e){if(e.status===409){note('Замечание уже изменилось. Показано актуальное состояние.',true);await refreshRecord();return}throw e}
   }));
   if(d.can_review&&['new','review','accepted'].includes(d.state)){
    if(['new','review'].includes(d.state)){
     n.append(panel('Решение по замечанию',form([select('decision','Решение',[['accept','Принять к улучшению / пересмотру'],['reject','Отклонить']]),textarea('reason','Обоснование решения',2000)],'Зарегистрировать решение',async f=>{
      await change(d,value(f,'decision'),value(f,'reason'));f.lcResetForm?.();note('Решение зарегистрировано');await refreshRecord();
     })));
    }
    if(d.owners.length){
     const due=input('due_on','Срок','date');due.querySelector('input').value=d.day;due.querySelector('input').min=d.day;
     const taskTitle=input('title','Что необходимо выполнить');taskTitle.querySelector('input').maxLength=500;
     n.append(panel('Корректирующее мероприятие',form([taskTitle,select('owner_id','Исполнитель участка',d.owners.map(o=>[o.id,o.name])),due,select('priority','Приоритет',[['normal','Обычный'],['major','Значимый'],['critical','Критический']]),textarea('reason','Решение по замечанию / основание',2000)],'Создать мероприятие',async f=>{
      await change(d,'task',value(f,'reason'),{title:value(f,'title'),owner_id:value(f,'owner_id'),due_on:value(f,'due_on'),priority:value(f,'priority')});f.lcResetForm?.();note('Мероприятие создано и связано с замечанием');await refreshRecord();
     })));
    }else n.append(el('p','Нет доступных исполнителей этого участка для создания мероприятия.','muted'));
   }
  }
  if(d.reviewer_history?.length)n.append(panel('История назначений',table(['Дата','Кто назначил','Ответственный','Основание'],d.reviewer_history.map(e=>[e.at.slice(0,19).replace('T',' '),e.actor,e.recipient,e.note]))));
  n.append(panel('История',table(['Дата','Действие','Кто','Обоснование'],d.history.map(e=>[e.at.slice(0,19).replace('T',' '),commands[e.command]||e.command,e.actor,e.note||'—']))));
  host.replaceChildren(n);section(host);refresh();host.scrollIntoView({block:'nearest'});return true;
 }
 return {list,begin,detail,reset};
}
