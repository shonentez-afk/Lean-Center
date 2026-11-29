// Protected UI. The server owns identity, exact revision and authorization.
const states={draft:'Черновик',new:'Новое',review:'На рассмотрении',accepted:'Принято к улучшению',rejected:'Отклонено',task:'Создано мероприятие'};
const commands={begin:'Открыт черновик',submit:'Отправлено',take:'Взято в рассмотрение',accept:'Принято',reject:'Отклонено',task:'Создано мероприятие'};
async function photoPayload(file){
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
export function createRemarksUI({api,button,panel,table,el,input,select,form,value,note,discard,openLinked}){
 const textarea=(name,label,max)=>{const l=el('label',label,'field'),n=el('textarea');n.name=name;n.required=true;n.maxLength=max;n.rows=4;l.append(n);return l};
 const title=d=>d.kind==='step'?'Замечание к шагу СОП':'Замечание к рабочему месту';
 const context=d=>panel('Контекст замечания',el('p',d.context),el('p',d.place||'Рабочее место не определено в привязке СОП','muted'));
 const change=(d,command,note=null,task=null)=>api('remarks/change',{id:d.id,expected_revision:d.rev,command,note,task});
 const pendingBegin=new Map();
 const routingText=d=>!d.routing?'—':d.routing.state==='unassigned'?'Нет адресата · очередь участка':d.routing.mine?'Вы ответственны за разбор':d.routing.name?'Ответственный: '+d.routing.name:'Ответственный назначен';
 async function list(host){
  if(!discard())return;
  const d=await api('remarks'),n=panel('Замечания сотрудников',el('p','Свои замечания и доступные обращения участка. Рабочая инструкция не изменяется автоматически.'));
  const controls=el('div',undefined,'row'),body=el('div');let filter='all';
  const draw=()=>{
   const items=d.items.filter(r=>filter==='all'||filter==='mine'&&r.mine||filter==='review'&&r.can_review&&['new','review','accepted'].includes(r.state)||filter==='assigned'&&r.routing?.mine);
   body.replaceChildren(items.length?table(['Дата','Источник','Статус','Маршрутизация','Действие'],items.map(r=>[r.created_at.slice(0,10),r.context+(r.place?' · '+r.place:''),states[r.state]||r.state,routingText(r),button(r.state==='draft'?'Продолжить черновик':'Открыть замечание',()=>detail(host,r.id))])):el('p','Нет доступных замечаний','empty'));
  };
  for(const [key,label] of [['all','Все доступные'],['mine','Мои замечания'],['review','Требуют рассмотрения'],['assigned','Назначены мне']])controls.append(button(label,()=>{filter=key;draw()}));
  controls.append(button('Обновить',()=>list(host)));n.append(controls,body);draw();host.replaceChildren(n);
 }
 async function begin(host,source,back){
  if(!discard())return;
  const key=JSON.stringify(source),id=pendingBegin.get(key)||crypto.randomUUID();pendingBegin.set(key,id);
  try{const d=await api('remarks/begin',{id,...source});pendingBegin.delete(key);await detail(host,d.id,back)}catch(e){if(e.status&&e.status<500&&e.status!==429)pendingBegin.delete(key);throw e}
 }
 async function detail(host,id,back=null){
  if(!discard())return;
  const d=await api('remarks/detail?id='+encodeURIComponent(id)),n=panel(title(d),el('p',states[d.state]||d.state,'pill'),context(d));
  n.append(button('Все замечания',()=>list(host)));
  if(d.routing)n.append(el('p',routingText(d),d.routing.state==='unassigned'?'lc81-notice':'muted'));
  if(back)n.append(button('Вернуться к инструкции / месту',back));
  if(d.state==='draft'&&d.mine){
   const photo=el('input');photo.type='file';photo.accept='image/jpeg,image/png,image/webp';photo.setAttribute('capture','environment');photo.name='photo_file';
   const label=el('label','Фото (необязательно)','field');label.append(photo);
   const guard=el('input');guard.type='hidden';guard.name='photo_guard';
   photo.addEventListener('change',()=>{guard.value=photo.files.length?crypto.randomUUID():'';guard.dispatchEvent(new Event('input',{bubbles:true}))});
   const f=form([el('p','Контекст зафиксирован сервером. Если за время заполнения появилась новая редакция, замечание останется привязанным к исходному шагу. При потере связи не закрывайте страницу: введённые поля пока в памяти вкладки.','lc81-notice'),textarea('description','Опишите проблему или предложение',3000),label,guard,el('p','Фото уменьшится и сохранится без исходных метаданных. Не фотографируйте людей, пароли и конфиденциальные данные. При непосредственной опасности действуйте по установленному порядку предприятия, не ждите ответа в реестре.','muted')],'Отправить замечание',async f=>{
    const payload={id:d.id,expected_revision:d.rev,description:value(f,'description'),photo:await photoPayload(photo.files[0])};
    await api('remarks/submit',payload);f.lcResetForm?.();note('Замечание зарегистрировано');await detail(host,d.id,back);
   });
   n.append(f,button('Отменить черновик',async()=>{if(!confirm('Отменить черновик замечания?'))return;await change(d,'discard');f.lcResetForm?.();note('Черновик отменён');await list(host)}));
  }else{
   n.append(el('p','Автор: '+d.author),el('p',d.description||'—'));
   if(d.has_photo){
    const box=el('div');box.append(button('Показать фото замечания',()=>{if(box.querySelector('img'))return;const img=el('img',undefined,'lc834-photo');img.alt='Фото замечания';img.src='/api/lc81/remarks/photo?id='+encodeURIComponent(d.id);img.addEventListener('error',()=>{img.remove();note('Фото недоступно',true)},{once:true});box.append(img)}));n.append(box);
   }
   if(d.task)n.append(el('p','Связано корректирующее мероприятие'+(d.task.title?' · '+d.task.title+' · '+d.task.due_on:'')),...(d.task.id?[button('Открыть мероприятие',()=>openLinked(host,{type:'task',id:d.task.id}))]:[]));
   if(d.can_review&&['new','review','accepted'].includes(d.state)){
    if(d.state==='new')n.append(button('Взять на рассмотрение',async()=>{await change(d,'take');note('Замечание взято на рассмотрение');await detail(host,id,back)}));
    if(['new','review'].includes(d.state)){
     n.append(panel('Решение по замечанию',form([select('decision','Решение',[['accept','Принять к улучшению / пересмотру'],['reject','Отклонить']]),textarea('reason','Обоснование решения',2000)],'Зарегистрировать решение',async f=>{
      await change(d,value(f,'decision'),value(f,'reason'));f.lcResetForm?.();note('Решение зарегистрировано');await detail(host,id,back);
     })));
    }
    if(d.owners.length){
     const due=input('due_on','Срок','date');due.querySelector('input').value=d.day;due.querySelector('input').min=d.day;
     const taskTitle=input('title','Что необходимо выполнить');taskTitle.querySelector('input').maxLength=500;
     n.append(panel('Корректирующее мероприятие',form([taskTitle,select('owner_id','Исполнитель участка',d.owners.map(o=>[o.id,o.name])),due,select('priority','Приоритет',[['normal','Обычный'],['major','Значимый'],['critical','Критический']]),textarea('reason','Решение по замечанию / основание',2000)],'Создать мероприятие',async f=>{
      await change(d,'task',value(f,'reason'),{title:value(f,'title'),owner_id:value(f,'owner_id'),due_on:value(f,'due_on'),priority:value(f,'priority')});f.lcResetForm?.();note('Мероприятие создано и связано с замечанием');await detail(host,id,back);
     })));
    }else n.append(el('p','Нет доступных исполнителей этого участка для создания мероприятия.','muted'));
   }
  }
  n.append(panel('История',table(['Дата','Действие','Кто','Обоснование'],d.history.map(e=>[e.at.slice(0,19).replace('T',' '),commands[e.command]||e.command,e.actor,e.note||'—']))));
  host.replaceChildren(n);host.scrollIntoView({block:'nearest'});
 }
 return {list,begin,detail};
}
