import {mountSopSheet,renderTwiPlan} from './sop-sheet-ui.js';
// Client-side interaction only. Permissions, source checks and every write
// are decided on the server. The opaque editor receives exactly one source.
const context=(kind,command,operation_id,id=null,revision_id=null,origin_id=null,origin_revision=null)=>({kind,command,id,revision_id,operation_id,origin_id,origin_revision});
const stateLabel={draft:'Черновик',review:'На согласовании',approved:'Согласован (прежний порядок)',effective:'Действует',superseded:'Заменён',withdrawn:'Выведен',final:'Завершено',archived:'Архив'};
const frvPhaseLabel=phase=>({baseline:'До улучшения',improved:'После улучшения',unassigned:'Без группы'}[phase]||'Не указана');
const max=30*1024*1024;
export function createLibraryUI({nativeLinks=()=>false,api,run,button,panel,table,el,input,select,form,value,note,refresh,render,discard,check,assistant,openLinked,twiReport,assignRollout,downloadForm,openApproval,openFamiliarization,beginRemark,canRemark,openWork}){
 let active=null;
 const liveViews=new Set();
 function pruneLiveViews(){for(const v of liveViews)if(!v.root.isConnected)liveViews.delete(v)}
 // Existing session/visibility timer owns polling. No extra permanent
 // timer, automatic writes, or network activity for historical cards.
 async function checkCurrentViews(){
  pruneLiveViews();
  for(const v of [...liveViews])if(v.ready&&v.root.isConnected)await v.probe();
 }
 function liveView(n,r,canSteps,place,reopen){
  pruneLiveViews();
  const root=el('div',undefined,'lc833-current-view'),banner=el('section',undefined,'lc833-current-status'),message=el('div'),tools=el('div',undefined,'row');
  const v={root,ready:false,pending:null,state:'checking',probe:null};
  root.dataset.lc833Revision=r.revision_id;
  message.setAttribute('role','status');message.setAttribute('aria-live','polite');
  const recheck=button('Проверить актуальность',()=>v.probe(true));
  const openNew=button('Открыть действующую редакцию',reopen,'primary');
  tools.append(recheck,openNew);if(place)tools.append(button('Все СОП рабочего места',place.back));
  banner.append(message,tools);root.append(banner,n);
  function paint(state,fresh=null){
   if(!root.isConnected&&v.ready)return false;
   v.state=state;root.dataset.lc833State=state;
   const good=state==='current'&&v.ready;
   n.hidden=!good;n.inert=!good;
   openNew.hidden=state!=='changed';
   const titles={checking:'Проверяется актуальность СОП',current:'Действующая редакция v'+r.version_no+' подтверждена',changed:'Редакция больше не действует',unavailable:'Действующий СОП недоступен',unconfirmed:'Актуальность СОП не подтверждена'};
   let detail='';
   if(state==='current')detail='Проверено сервером: '+new Date(fresh.checked_at).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'})+' (время устройства). Автопроверка каждые 10 секунд и при возвращении на страницу.';
   if(state==='changed')detail='Открыта v'+r.version_no+', действует v'+fresh.version_no+'. Старые шаги и материалы скрыты. Откройте новую редакцию перед выполнением работы. Несохранённые поля не переносятся автоматически.';
   if(state==='unavailable')detail=place?'СОП больше не доступен для этого рабочего места. Вернитесь к списку места или обратитесь к ответственному. Не используйте ранее открытую инструкцию.':'Нет подтверждённой доступной действующей редакции. Обратитесь к ответственному. Не используйте ранее открытую инструкцию.';
   if(state==='unconfirmed')detail='Не удалось подтвердить действующую редакцию. Шаги и материалы скрыты до успешной проверки. Восстановите связь и повторите проверку.';
   if(state==='checking')detail='Шаги откроются после проверки действующей редакции.';
   message.replaceChildren(el('h3',titles[state]),el('p',detail));
   return good;
  }
  v.probe=async(manual=false)=>{
   if(!root.isConnected||!v.ready)return false;
   if(v.pending)return v.pending;
   if(manual)paint('checking');
   v.pending=(async()=>{
    try{
     const fresh=await api('library/current-status?document_id='+encodeURIComponent(r.document_id)+(place?'&workplace_id='+encodeURIComponent(place.id):''),undefined,AbortSignal.timeout(8000));
     if(!root.isConnected)return false;
     if(!fresh||fresh.document_id!==r.document_id||typeof fresh.revision_id!=='string'||!Number.isSafeInteger(fresh.version_no)||typeof fresh.can_steps!=='boolean'||!Number.isFinite(Date.parse(fresh.checked_at)))return paint('unconfirmed');
     if(fresh.revision_id!==r.revision_id)return paint('changed',fresh);
     if(canSteps&&!fresh.can_steps)return paint('unavailable');
     return paint('current',fresh);
    }catch(e){
     if(!root.isConnected)return false;
     if(e.status===401)throw e;
     if(e.name==='AbortError'&&!root.isConnected)return false;
     return paint([403,404].includes(e.status)?'unavailable':'unconfirmed');
    }
   })();
   try{return await v.pending}finally{v.pending=null}
  };
  paint('checking');liveViews.add(v);return v;
 }
 function clear(){
  const s=active;active=null;
  if(s){clearTimeout(s.timeout);if(s.ai){s.ai.controller.abort();if(s.ai.dialog?.open)s.ai.dialog.close();s.ai.dialog?.remove()}s.host.remove();document.body.classList.remove('editor-active');document.querySelector('main')?.removeAttribute('inert')}
  refresh();
 }
 function close(){if(!active)return true;if(!confirm(active.attempted?'Сохранение могло быть принято сервером. Проверьте каталог после закрытия. Закрыть рабочую копию?':'Закрыть рабочую копию без сохранения в каталог?'))return false;clear();return true}
 function reply(s,message){if(active===s&&s.frame)s.frame.contentWindow.postMessage({protocol:'lean-editor-v1',session:s.session,type:'result',message},'*')}
 async function requestEditorAI(s,m){
  if(active!==s||!s.loaded||!Number.isSafeInteger(m.request)||m.request<1)return;
  const send=extra=>{if(active===s&&s.frame)s.frame.contentWindow.postMessage({protocol:'lean-editor-v1',session:s.session,type:'ai-response',request:m.request,...extra},'*')};
  if(s.open.editor_ai_enabled!==true){send({error:'Внешний ИИ конструктора отключён администратором'});return}
  if(s.ai||!s.preview.hidden){send({error:'Дождитесь ответа предыдущего запроса ИИ или вернитесь в редактор'});return}
  const p=m.payload;let encoded;
  try{encoded=JSON.stringify(p)}catch{}
  if(!p||typeof p!=='object'||!Array.isArray(p.messages)||p.messages.length!==2||p.messages.some(x=>typeof x?.content!=='string')||typeof encoded!=='string'||new TextEncoder().encode(encoded).length>384*1024){send({error:'Неверный или слишком большой запрос ИИ'});return}
  const state={request:m.request,controller:new AbortController(),dialog:null};s.ai=state;
  const finish=extra=>{if(s.ai!==state)return;s.ai=null;state.dialog?.remove();s.cancelAI.hidden=true;send(extra)};
  s.cancelAI.onclick=()=>{state.controller.abort();if(state.dialog?.open)state.dialog.close();finish({error:'Запрос ИИ отменён'})};s.cancelAI.hidden=false;
  const go=async()=>{
   try{
    const result=await api('editor/ai',{context:s.open.context,payload:p,confirmed:true},state.controller.signal);
    finish(result);
   }catch(e){finish({error:e.name==='AbortError'?'Запрос ИИ отменён':e.message||'Не удалось получить ответ ИИ'})}
  };
  // The existing "Проверить AI" sends only fixed non-document test text.
  // Server independently verifies this exact healthcheck packet.
  if(p.task==='healthcheck'){await go();return}
  const d=el('dialog',undefined,'lc81-ai-confirm'),head=el('h2','Отправить запрос в Yandex Cloud?');
  d.setAttribute('aria-label','Подтверждение запроса ИИ');state.dialog=d;
  const details=el('details');details.open=true;details.append(el('summary','Точный текст, который будет отправлен'));
  const preview=el('pre',JSON.stringify(p,null,2));preview.className='lc81-ai-payload';details.append(preview);
  const actions=el('div',undefined,'row'),yes=el('button','Отправить запрос','primary'),no=el('button','Отмена');
  yes.type=no.type='button';actions.append(yes,no);
  let approved=false;yes.onclick=()=>{approved=true;d.close();void go()};no.onclick=()=>d.close();
  d.addEventListener('close',()=>{d.remove();if(!approved)finish({error:'Отправка запроса ИИ отменена'})},{once:true});
  d.append(head,el('p','Модель: '+String(p.model)+' · задача: '+String(p.task)),el('p','В запросе могут быть сведения из рабочего документа. Отправляйте только данные, разрешённые вашей организацией. Пароли, персональные и закрытые производственные сведения не должны передаваться внешнему сервису.'),details,actions);
  document.body.append(d);d.showModal();no.focus();
 }
 function showPreview(s,text){
  if(active!==s)return;
  if(s.ai)throw Error('Дождитесь ответа ИИ или отмените запрос перед сохранением');
  const raw=JSON.parse(text),ctx=s.open.context,kind=ctx.kind;
  if(kind==='sop'&&(!raw.constructor||!Array.isArray(raw.constructor.steps))||kind==='frv'&&(!raw.study||!Array.isArray(raw.cycles)))throw Error('Неверный формат исходного файла');
  s.frame&&(s.frame.hidden=true);s.preview.hidden=false;s.preview.replaceChildren();s.note.textContent='Подтвердите сохранение черновика';s.source=text;s.attempted=null;
  const unbound=ctx.command==='create'&&ctx.operation_id===null,opts=s.open.options||{},operations=opts.operations||[],units=opts.operation_units||[];
  const title=s.open.title|| (kind==='sop'?raw.constructor.meta?.operation:raw.study.operationId)||'';
  const titleInput=input('library_title','Название');titleInput.querySelector('input').value=title;
  const codeInput=input('library_code','Код документа');codeInput.querySelector('input').value=s.open.code||(kind==='sop'&&raw.document?.number!=='Черновик'?raw.document?.number||'':'');
  const dateInput=input('library_observed','Фактическая дата наблюдения','date');dateInput.querySelector('input').value=s.open.observed_at||'';
  const fields=[titleInput,...(kind==='sop'&&ctx.command==='create'?[codeInput]:[]),...(kind==='frv'?[dateInput]:[])];
  if(unbound){
   const binding=select('library_operation','Операция для сохранения',[['','— Выберите —'],...operations.map(x=>[x.id,x.code+' · '+x.name]),...(units.length?[['new','+ Создать новую операцию']]:[])]);
   const newFields=el('div',undefined,'lc81-form'),unit=select('library_unit','Подразделение',[['','— Выберите —'],...units.map(x=>[x.id,x.name])]),opCode=input('library_operation_code','Код новой операции'),opName=input('library_operation_name','Название новой операции');
   opName.querySelector('input').value=title;
   if(units.length===1)unit.querySelector('select').value=units[0].id;
   newFields.append(unit,opCode,opName);
   const chooser=binding.querySelector('select');
   if(!operations.length&&units.length)chooser.value='new';
   const sync=()=>{const creating=chooser.value==='new';newFields.hidden=!creating;for(const control of newFields.querySelectorAll('input,select'))control.disabled=!creating};
   chooser.addEventListener('change',sync);sync();
   fields.unshift(binding,newFields);
  }
  const saveLabel=ctx.command==='create'?'Сохранить новый черновик':ctx.command==='revise'?'Создать новую редакцию':'Сохранить изменения черновика';
  const f=form(fields,saveLabel,async f=>{
   let req=s.attempted;
   if(!req){
    const choice=unbound?value(f,'library_operation'):null;
    if(unbound&&!choice)throw Error('Выберите операцию или создайте новую при наличии права');
    req={request_id:crypto.randomUUID(),context:unbound&&choice!=='new'?{...ctx,operation_id:choice}:ctx,expected_revision:s.open.expected_revision,title:value(f,'library_title'),code:kind==='sop'&&ctx.command==='create'?value(f,'library_code'):null,observed_at:kind==='frv'?value(f,'library_observed'):null,text:s.source,...(unbound&&choice==='new'?{new_operation:{unit_id:value(f,'library_unit'),code:value(f,'library_operation_code'),name:value(f,'library_operation_name')}}:{})};
   }
   s.attempted=req;
   // Do not discard an in-flight write. After a definitive or ambiguous
   // response the existing confirmation still explains the exact outcome.
   s.closeButton.disabled=true;
   const controls=[...f.querySelectorAll('input,select')],disabled=controls.map(control=>control.disabled);
   for(const control of controls)control.disabled=true;
   back.disabled=true;status.textContent='Сохранение на сервере…';refresh();
   try{
    const result=await api('library/save',req);
    if(active!==s)return;
    clear();note(result.duplicate?'Сервер подтвердил ранее сохранённый черновик.':'Черновик сохранён на сервере.');if(s.onSaved)await s.onSaved(result);else await render();
   }catch(e){
    if(active!==s)throw e;
    const ambiguous=!e.status||e.status>=500;
    if(ambiguous){status.textContent='Подтверждение не получено. Повторите тот же запрос, не создавайте новый документ. Поля зафиксированы.'}
    else{
     s.attempted=null;controls.forEach((control,i)=>{control.disabled=disabled[i]});
     back.disabled=!s.frame;status.textContent=e.message;
    }
    refresh();throw e;
   }finally{if(active===s)s.closeButton.disabled=false}
  });
  const back=button('Вернуться в редактор',()=>{if(s.attempted)return;s.preview.hidden=true;s.preview.replaceChildren();if(s.frame)s.frame.hidden=false;s.note.textContent='Рабочая копия открыта';s.source=null;refresh()});
  back.disabled=!s.frame;
  const status=el('p','Ожидается подтверждение сохранения. Исходный статус файла не подтверждает согласование или завершение в каталоге.','muted');
  const summary=kind==='sop'?'Шагов: '+raw.constructor.steps.length+' · Фото: '+Object.keys(raw.photoAssets||{}).length:'Циклов: '+raw.cycles.length;
  s.preview.append(panel('Проверка исходного файла',el('p',summary),el('p',unbound?'Перед сохранением свяжите черновик с реальной операцией.':'Операция: '+s.open.operation.name),unbound&&!operations.length&&!units.length?el('p','Пока нет доступных операций. Попросите управляющего центром добавить операцию. Рабочая копия не сохраняется без связи.','muted'):el('span'),ctx.origin_id?el('p','Проект из подтверждённого исходного ФРВ. Связь сохранится с черновиком.','muted'):el('span'),status,f,back));
  refresh();
 }
 async function launch(ctx,tab=null,importText=null,onSaved=null,focus=null){
  if(!discard()||active&&!close())return;
  const opened=await api('library/open',ctx);
  if(focus&&(ctx.kind!=='sop'||ctx.command!=='save'||opened.expected_revision!==focus.expected_revision||!['action','key_points','reason','duration','photo'].includes(focus.field)||!JSON.parse(opened.text).constructor.steps.some(x=>String(x.id)===focus.step_id)))throw Error('Черновик изменился. Обновите список замечаний СОП.');
  const host=el('section',undefined,'editor-host lc81-library-host'),bar=el('div',undefined,'editor-host-bar'),preview=el('div',undefined,'lc81-library-preview'),label=el('span','Загрузка рабочей копии…','editor-host-note');
  host.id='lc81-library-host';host.setAttribute('role','region');host.setAttribute('aria-label','Редактор документов');preview.hidden=true;
  const session=crypto.randomUUID(),s={session,host,preview,note:label,frame:null,open:opened,loaded:false,loading:false,source:null,attempted:null,timeout:null,onSaved,focus};
  active=s;
  // Closing a local working copy reveals no protected data and performs no
  // server request. Returning focus from the iframe may start a session
  // check between pointerdown and click; the general run() guard would then
  // silently discard the close gesture. Keep confirmation and protect writes.
  const closeButton=el('button','Закрыть редактор','lc81-editor-close');closeButton.type='button';s.closeButton=closeButton;
  closeButton.addEventListener('click',()=>{if(active===s&&!closeButton.disabled)close()});
  bar.append(el('strong',ctx.kind==='frv'?'Редактор ФРВ':tab==='twi'?'План инструктажа TWI':tab==='frv'?'ФРВ по СОП':'Конструктор СОП'),label,closeButton);
  s.cancelAI=el('button','Отменить запрос ИИ');s.cancelAI.type='button';s.cancelAI.hidden=true;bar.append(s.cancelAI);
  host.append(bar);document.body.append(host);document.body.classList.add('editor-active');document.querySelector('main')?.setAttribute('inert','');
  if(importText!==null){
   try{showPreview(s,importText)}catch(e){clear();throw e}
   host.append(preview);return;
  }
  const frame=el('iframe');s.frame=frame;frame.id='lc81-editor-frame';frame.title='Изолированный редактор '+(s.open.context.kind==='frv'?'ФРВ':'СОП');frame.setAttribute('sandbox','allow-scripts allow-modals');
  frame.referrerPolicy='no-referrer';frame.src='/editor/frame?session='+encodeURIComponent(session)+'&kind='+ctx.kind+(tab?'&tab='+tab:'');
  host.append(frame,preview);
  s.timeout=setTimeout(()=>{if(active===s&&!s.loaded){label.textContent='Редактор не подтвердил загрузку. Закройте его; каталог не изменён.';note(label.textContent,true)}},30000);refresh();
 }
 window.addEventListener('message',e=>{
  const s=active,m=e.data;
  if(!s?.frame||e.source!==s.frame.contentWindow||e.origin!=='null'||m?.protocol!=='lean-editor-v1'||m.session!==s.session)return;
  if(m.type==='ready'&&!s.loading&&!s.loaded){
   s.loading=true;s.frame.contentWindow.postMessage({protocol:'lean-editor-v1',session:s.session,type:'load',text:s.open.text,defaults:{operation:s.open.operation.name,unit:s.open.operation.unit,people:s.open.people,theme:'light'}},'*');
  }else if(m.type==='loaded'&&s.loading){
   clearTimeout(s.timeout);s.loaded=true;s.loading=false;s.note.textContent='Редактор готов · рабочая копия в памяти';s.open.text=null;refresh();
   if(s.focus)s.frame.contentWindow.postMessage({protocol:'lean-editor-v1',session:s.session,type:'focus-step',step_id:s.focus.step_id,field:s.focus.field},'*');
  }else if(m.type==='xlsx-download'&&s.loaded){
   const answer=extra=>{if(active===s&&s.frame)s.frame.contentWindow.postMessage({protocol:'lean-editor-v1',session:s.session,type:'xlsx-download-result',request:m.request,...extra},'*')};
   try{
    if(s.open.context.kind!=='sop'||s.attempted||!s.preview.hidden||document.documentElement.classList.contains('lc81-access-check')||!Number.isSafeInteger(m.request)||m.request<=0||m.request<=(s.lastXlsx||0))throw Error('Выгрузка рабочей копии недоступна');
    const b=m.bytes;if(!(b instanceof ArrayBuffer)||b.byteLength<4||b.byteLength>max||typeof m.filename!=='string'||!m.filename.endsWith('.xlsx'))throw Error('Неверный файл XLSX или превышен лимит 30 МБ');
    const head=new Uint8Array(b,0,4);if(head[0]!==80||head[1]!==75||head[2]!==3||head[3]!==4)throw Error('Неверный формат XLSX');
    s.lastXlsx=m.request;
    const filename=m.filename.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').slice(0,220).replace(/\.xlsx$/,'')+'.xlsx';
    const url=URL.createObjectURL(new Blob([b],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})),link=el('a');
    link.href=url;link.download=filename;document.body.append(link);
    try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}
    answer({ok:true});
   }catch(e){answer({error:e.message||'Не удалось начать загрузку'})}
  }else if(m.type==='ai-request'&&s.loaded&&!s.attempted){void requestEditorAI(s,m)
  }else if(m.type==='ai-cancel'&&s.ai?.request===m.request){const pending=s.ai;s.ai=null;s.cancelAI.hidden=true;pending.controller.abort();if(pending.dialog?.open)pending.dialog.close();pending.dialog?.remove()
  }else if(m.type==='source'&&s.loaded&&!s.attempted){
   if(m.kind!==s.open.context.kind||typeof m.text!=='string'||new TextEncoder().encode(m.text).length>max){reply(s,'Неверный исходный файл или превышен лимит 30 МБ');return}
   try{showPreview(s,m.text);reply(s,'Подтвердите сохранение в каталоге')}catch(e){reply(s,e.message);note(e.message,true)}
  }else if(m.type==='error'){clearTimeout(s.timeout);s.note.textContent='Ошибка редактора: '+String(m.message||'неизвестно');note(s.note.textContent,true)}
 });
 function importButton(ctxFn){
  const chooser=el('input');chooser.type='file';chooser.accept='.json,application/json';chooser.hidden=true;
  chooser.addEventListener('change',()=>{const file=chooser.files?.[0];if(!file)return;run(async()=>{if(file.size>max)throw Error('JSON до 30 МБ');await launch(ctxFn(),null,await file.text());chooser.value=''})});
  const wrap=el('span');wrap.append(button('Импорт JSON',()=>{ctxFn();chooser.click()}),chooser);return wrap;
 }
 function createPanel(kind,info){
  const n=panel(kind==='sop'?'Новый СОП':'Новое исследование ФРВ',el('p',kind==='sop'?'Проект сохраняется как черновик. Официальное согласование и ввод в действие — отдельно.':'Черновик виден автору и уполномоченным сотрудникам. После завершения итоговые замеры доступны предприятию. Не помещайте личные сведения в название и общие поля.','muted'));
  if(!info.can_prepare){n.append(el('p','Создание документов недоступно.','muted'));return n}
  if(!info.operations.length)n.append(el('p',info.operation_units.length?'Справочник операций пока пуст. Начните работу в редакторе; при сохранении можно создать первую операцию.':'Справочник операций пока пуст. Начните работу в редакторе; для сохранения потребуется операция, созданная управляющим или администратором.','muted'));
  const op=select('create_operation','Операция (можно выбрать при сохранении)',[['','— Выбрать позднее —'],...info.operations.map(x=>[x.id,x.code+' · '+x.name])]);
  const make=()=>context(kind,'create',op.querySelector('select').value||null);
  const row=el('div',undefined,'row');row.append(button('Открыть конструктор',()=>launch(make()),'primary'),importButton(make));n.append(op,row);return n;
 }
 function frvRevisionAction(r){
  const root=el('div'),out=el('div');
  const load=button('Создать редакцию из ФРВ',async()=>{
   if(out.childElementCount){out.replaceChildren();return}
   load.disabled=true;
   try{
    const q=await api('library/revision-frv-options?id='+encodeURIComponent(r.revision_id));
    if(q.revision_id!==r.revision_id||q.document_id!==r.document_id||q.operation_id!==r.operation_id)throw Error('Карточка СОП изменилась. Обновите каталог.');
    if(!q.items.length){out.append(el('p','Нет доступных исследований ФРВ по этой операции.','muted'));return}
    const chooser=select('revision_frv','Исследование ФРВ той же операции',[['','— Выберите исследование —'],...q.items.map(f=>[f.id,f.title+' · '+f.observed_at+' · '+(stateLabel[f.state]||f.state)+' · рев. '+f.rev])]);
    const control=chooser.querySelector('select');
    const start=button('Открыть проект из ФРВ',async()=>{
     const f=q.items.find(x=>x.id===control.value);if(!f)throw Error('Выберите исследование ФРВ');
     await launch(context('sop','revise',r.operation_id,r.document_id,r.revision_id,f.id,f.rev));
    },'primary');
    start.disabled=true;control.addEventListener('change',()=>{start.disabled=!q.items.some(f=>f.id===control.value)});
    out.append(el('p','Новый проект будет сформирован по выбранным замерам. Прежние шаги и фото автоматически не переносятся. Действующая редакция не изменится до отдельного согласования и ввода в действие.','muted'),chooser,start);
   }finally{load.disabled=false}
  });
  root.append(load,out);return root;
 }
 function editActions(r,kind){
  const row=el('div',undefined,'row');
  if(kind==='sop'){
   if(r.approval&&openApproval)row.append(button('Согласование СОП',()=>openApproval(r.revision_id)));
   if(r.can_edit||r.can_revise){
    const ctx=()=>context('sop',r.can_edit?'save':'revise',r.operation_id,r.document_id,r.revision_id);
    row.append(button(r.can_edit?'Открыть редактор':'Создать редакцию',()=>launch(ctx()),'primary'),importButton(ctx));
    row.append(button('План TWI',()=>launch(ctx(),'twi')),button('ФРВ по СОП',()=>launch(ctx(),'frv')));
    if(r.can_revise)row.append(frvRevisionAction(r));
   }
   if(r.can_passport){
    const d=el('details');d.append(el('summary','Паспорт СОП'));
    const format=select('format','Формат А3',[['portrait','Вертикальный'],['landscape','Горизонтальный']]);format.querySelector('select').value=r.print_format||'portrait';
    const changed=input('changed','Дата изменения','date');changed.querySelector('input').value=r.changed_on||'';
    d.append(form([format,changed],'Сохранить паспорт',async f=>{await api('library/passport',{id:r.document_id,revision_id:r.revision_id,expected_revision:r.document_rev,print_format:value(f,'format'),changed_on:value(f,'changed')});note('Паспорт сохранён');await render()}));row.append(d);
   }
  }else{
   if(r.can_edit){
    const ctx=()=>context('frv','save',r.operation_id,r.id);
    row.append(button('Открыть редактор',()=>launch(ctx()),'primary'),importButton(ctx));
   }
   if(r.can_create_sop)row.append(button('Создать СОП из ФРВ',()=>launch(context('sop','create',r.operation_id,null,null,r.id,r.rev))));
   if(r.can_finalize){
    const d=el('details');d.append(el('summary','Завершить исследование'),form([input('note','Примечание','text',false)],'Подтвердить завершение',async f=>{await api('library/finalize',{id:r.id,expected_revision:r.rev,note:value(f,'note')});note('Исследование завершено');await render()}));row.append(d);
   }
  }
  if(assistant)row.append(assistant({type:kind==='sop'?'sop':'frv',id:kind==='sop'?r.revision_id:r.id},'Проверить запись'));
  return row.childElementCount?row:'Только чтение';
 }
 function detailButton(r,action,title){
  const d=el('div'),out=el('div'),id=action==='frv.read_summary'?r.id:r.revision_id;
  const btn=button(title,async()=>{
   if(out.childElementCount){out.replaceChildren();return}
   const {data}=await api('library/detail?action='+encodeURIComponent(action)+'&id='+encodeURIComponent(id));
   if(action==='sop.read_twi')out.append(el('p',data.status+' · заполнено '+data.filled),table(['Этап','Содержание'],data.fields.map(x=>[x.label,x.value])));
   else if(action==='sop.read_linked_frv')out.append(el('p','Расчёт по шагам СОП, не фактические замеры. Секунд: '+data.totals.seconds+' · некорректных шагов: '+data.invalid),table(['Шаг','Действие','Сек.','ВДЦ','М1','М2','Не распределено'],data.rows.map(x=>[x.position,x.action,x.seconds,x.vdc,x.m1,x.m2,x.unclassified])));
   else out.append(el('p','Фактические замеры · полных до: '+data.baselineCount+' · после: '+data.improvedCount+' · незаполнено: '+data.missing),el('p',data.comparable?'Сопоставление подтверждено; разница '+data.delta+' с.':'Сопоставление до/после не подтверждено.'),table(['Цикл','Фаза','Сек.','Полный'],data.cycles.map(x=>[x.index,frvPhaseLabel(x.phase),x.seconds,x.complete?'Да':'Нет'])));
  });
  d.append(btn,out);return d;
 }
 function history(items){
  const host=el('div'),action=r=>{const box=el('div');box.append(button('Карточка СОП',()=>card(host,r.revision_id)),editActions(r,'sop'));return box};
  return panel('Редакции и черновики СОП',el('p','Черновики направляются по обязательному маршруту ОТ, главный инженер, ВТ, директор и ввод в действие.','muted'),items.length?table(['Код','Название','Редакция','Состояние','Формат','Пересмотр','Действия'],items.map(r=>[r.code,r.title,'v'+r.version_no,r.approval?.status||stateLabel[r.state]||r.state,r.print_format||'—',r.review_due,action(r)])):el('p','Нет доступных записей','empty'),host)}
 function frv(items){return panel('ФРВ',items.length?table(['Название','Дата','Состояние','Действия','Результаты'],items.map(r=>[r.title,r.observed_at,stateLabel[r.state]||r.state,editActions(r,'frv'),r.can_summary?detailButton(r,'frv.read_summary','Замеры'):'—'])):el('p','Нет доступных записей','empty'))}
 function linked(items,action){const key=action==='sop.read_twi'?'can_twi':'can_linked_frv',title=action==='sop.read_twi'?'Планы инструктажа TWI':'ФРВ по действующим СОП';const visible=items.filter(r=>r[key]);return panel(title,visible.length?table(['Код','Название','Редакция','Материал'],visible.map(r=>[r.code,r.title,'v'+r.version_no,detailButton(r,action,'Открыть')])):el('p','Нет доступных материалов','empty'))}
 // The eight original card areas share one exact server-checked revision.
 // Historical access alone is not permission to read raw source or photos.
 async function rolloutPanel(host,id,back,guard=true){
  if(guard&&!discard())return;
  const d=await api('library/rollout?id='+encodeURIComponent(id)),p=d.report,nested=el('div'),editor=el('div');
  const n=panel('Внедрение новой операции · '+d.title,button('← К СОП',back),el('p','TWI 03, п. 4.1.3. Задача, реальные ФРВ, апробация, обучение и отчёт руководителю. Не заменяет согласование СОП, допуск или отдельные факты.','muted'));
  const link=(type,id,label)=>button(label,()=>openLinked(nested,{type,id}));
  if(p){
   n.append(el('p','Версия отчёта '+p.version+' · '+(p.acceptance?p.acceptance.current?'Принят руководителем':'Принят ранее; основания изменились':p.ready?'Готов к принятию':'Сбор подтверждений')),
    table(['Основание','Состояние'],[['Задача',link('task',p.task.id,p.task.title+' · '+p.task.owner)],['Статус инструктора',p.instructor_status],['ФРВ до',link('frv',p.baseline.id,p.baseline.title+' · '+p.baseline.count+' цикл. · '+p.baseline.mean_seconds.toFixed(1)+' с')],['Апробация',p.trial_on+' · '+p.trial_reference],['ФРВ после',p.control?link('frv',p.control.id,p.control.title+' · '+p.control.count+' цикл. · '+p.control.mean_seconds.toFixed(1)+' с'):'Не выбрано'],['Навык',p.skill+' · '+p.scale],['Состав',p.roster_note]]),
    el('p','Подтверждены '+p.participants.filter(x=>x.ready).length+' из '+p.participants.length+' исполнителей; поддержка может продолжаться. Сравнение времени не означает автоматически сопоставимость условий или подтверждённый экономический эффект.','muted'),
    table(['Исполнитель','Цель','Факт МК','Результат','Инструктаж','Практика','Оценка'],p.participants.map(x=>[x.name,x.target_level,x.actual??'—',x.status,x.assignment?link('training',x.assignment.id,'Карточка'):p.can_edit&&assignRollout?button('Назначить обучение',()=>assignRollout(nested,{operation_id:d.operation_id,trainee_id:x.person_id,revision_id:id,skill_id:p.skill_id,scale_id:p.scale_id,target_level:x.target_level,reason:'Внедрение новой редакции · '+d.title},()=>rolloutPanel(host,id,back,false))):'—',x.practical?link('assessment',x.practical.id,'Факт'):'—',x.qualification?link('assessment',x.qualification.id,'Уровень'):'—'])));
   if(p.can_export&&downloadForm)n.append(button('Скачать отчёт XLSX',()=>downloadForm('rollout_report',id,null,p.version)));
   if(p.blockers.length)n.append(el('p','Требует внимания: '+p.blockers.join('; ')));
   if(p.acceptance)n.append(panel('Историческое решение руководителя',el('p',[p.acceptance.on,p.acceptance.actor].filter(Boolean).join(' · ')),el('p','Качество: '+p.acceptance.quality),el('p',p.acceptance.report)));
   if(p.can_accept)n.append(panel('Принять отчёт',form([check('roster_confirmed','Подтверждаю, что состав охватывает всех фактических исполнителей'),input('quality','Фактическое подтверждение качества и соблюдения СОП'),input('report','Вывод руководителя по результатам, времени и дальнейшим действиям')],'Принять отчёт',async f=>{
    await api('library/rollout-accept',{revision_id:id,expected_version:p.version,roster_confirmed:f.elements.namedItem('roster_confirmed').checked,quality:value(f,'quality'),report:value(f,'report')});note('Решение руководителя сохранено');await rolloutPanel(host,id,back,false);
   })));
  }else n.append(el('p','Отчёт по этой редакции ещё не создан. Оформляйте только при внедрении новой или изменённой операции.'));
  if(d.can_edit)n.append(button(p?'Уточнить состав и основания':'Сформировать отчёт о внедрении',()=>{
   if(!discard())return;
   const o=d.options,sel=(k,label,options,initial)=>{const x=select(k,label,options);x.querySelector('select').value=initial??'';return x},field=(k,label,initial,type='text')=>{const x=input(k,label,type);x.querySelector('input').value=initial??'';return x};
   const task=sel('task_id','Существующая задача действующему инструктору',[['','— Выберите —'],...o.tasks.map(x=>[x.id,x.title+' · '+x.owner])],p?.task.id);
   const studies=o.studies.map(x=>[x.id,x.title+' · '+x.day]);
   const baseline=sel('baseline_id','Завершённое исходное ФРВ · циклы до',[['','— Выберите —'],...studies],p?.baseline.id),control=sel('control_id','Контрольное ФРВ · циклы после',[['','— Добавить позднее —'],...studies],p?.control?.id);
   control.querySelector('select').required=false;
   const skill=sel('skill_id','Навык операции',[['','— Выберите —'],...o.skills.map(x=>[x.id,x.name])],p?.skill_id),scale=sel('scale_id','Корпоративная шкала 1–4',[['','— Выберите —'],...o.scales.map(x=>[x.id,x.name])],p?.scale_id);
   const initial=new Map((p?.participants||[]).map(x=>[x.person_id,x.target_level]));
   const search=input('roster_search','Найти сотрудника','search',false),body=el('div'),people=o.people.map((x,i)=>{
    const choice=check('person_'+i,x.name,initial.has(x.id)),target=sel('target_'+i,'Уровень',[1,2,3,4].map(v=>[String(v),String(v)]),String(initial.get(x.id)??2));
    return {x,choice,target,index:i};
   });
   const list=table(['Включить','Подразделение / должность','Основание подсказки','Цель'],people.map(z=>[z.choice,[z.x.unit,z.x.position].filter(Boolean).join(' · '),z.x.suggested?'Есть история обучения операции':'—',z.target]));
   body.append(list);search.querySelector('input').addEventListener('input',()=>{const q=search.querySelector('input').value.toLocaleLowerCase('ru');for(const [i,row] of [...list.querySelectorAll('tbody tr')].entries())if(people[i])row.hidden=!([people[i].x.name,people[i].x.unit,people[i].x.position].join(' ').toLocaleLowerCase('ru').includes(q))});
   editor.replaceChildren(panel('Состав и основания внедрения',el('p','Выберите всех фактических исполнителей. История обучения — подсказка, а не полный кадровый список. Реальные замеры и оценка регистрируются в существующих ФРВ и карточках обучения.','muted'),form([task,baseline,field('trial_on','Фактическая дата апробации',p?.trial_on||d.day,'date'),field('trial_reference','Результат апробации, команда и реквизиты подтверждения',p?.trial_reference),control,skill,scale,search,body,check('roster_confirmed','Подтверждаю полный состав фактических исполнителей'),field('roster_note','Основание состава, учёт смен и исключений',p?.roster_note),field('change_reason','Причина создания / изменения отчёта',p?'':'Внедрение новой редакции')],'Сохранить состав',async f=>{
    const roster=people.filter(z=>f.elements.namedItem('person_'+z.index).checked).map(z=>({person_id:z.x.id,target_level:Number(value(f,'target_'+z.index))}));
    await api('library/rollout-save',{revision_id:id,expected_version:p?.version??0,task_id:value(f,'task_id'),baseline_id:value(f,'baseline_id'),control_id:value(f,'control_id')||null,trial_on:value(f,'trial_on'),trial_reference:value(f,'trial_reference'),skill_id:value(f,'skill_id'),scale_id:value(f,'scale_id'),roster,roster_confirmed:f.elements.namedItem('roster_confirmed').checked,roster_note:value(f,'roster_note'),change_reason:value(f,'change_reason')});
    note('Состав отчёта сохранён');await rolloutPanel(host,id,back,false);
   })));
  },'primary'));
  if(d.versions.length)n.append(panel('История состава',table(['Версия','Создан','Причина','Принят','Выгрузка'],d.versions.map(x=>[x.version,x.created_on,x.reason,x.accepted_on??'—',x.can_export&&downloadForm?button('XLSX v'+x.version,()=>downloadForm('rollout_report',id,null,x.version)):'—']))));
  n.append(editor,nested);host.replaceChildren(n);host.scrollIntoView({block:'nearest'});
 }
 async function card(host,id,initial=null,trail=[],currentDocument=false,place=null,exactReference=false,reviewCycle=null,reviewSaved=null,reviewSource=null){
  if(!discard())return;
  const d=await api((currentDocument?'library/current-card?document_id=':'library/card?id=')+encodeURIComponent(id)+(currentDocument&&place?'&workplace_id='+encodeURIComponent(place.id):'')),r=d.revision;
  if(currentDocument)id=r.revision_id;
  const historical=reviewCycle&&d.review_history?.find(x=>x.id===reviewCycle&&x.revision_id===(reviewSource||id));
  if(reviewCycle&&!historical&&(reviewSource||d.review_owner?.cycle?.id!==reviewCycle))throw Error('Цикл пересмотра изменился или недоступен');
  const n=panel('Карточка СОП · '+r.code+' · v'+r.version_no,el('h3',r.title),el('p',(r.approval?.status||stateLabel[r.state]||r.state)+' · '+(r.effective_at?'Введён: '+r.effective_at.slice(0,10):'Редакция '+r.version_no),'muted'));
  if(exactReference)n.append(el('p','Эта редакция открыта для сравнения. Версия не переключается автоматически.','lcux-reference-note'));
  if(r.state!=='effective')n.append(el('p','Эта редакция не действует. Не используйте её как рабочую инструкцию.','lc81-notice'));
  let live=null;
  if(place)n.prepend(button('← Все СОП рабочего места',place.back));
  if(r.approval&&openApproval)n.append(button('Согласование СОП',()=>openApproval(id)));
  if(d.can_familiarization)n.append(button('Ознакомление и адресное обучение',()=>openFamiliarization(nested,{kind:'visible',revision_id:id})));
  const reopenCard=tab=>reviewCycle?card(host,id,tab,trail,false,place,exactReference,reviewCycle,reviewSaved,reviewSource):currentDocument||live?card(host,r.document_id,tab,[],true,place):card(host,id,tab,trail);
  const reviewReturn=()=>reviewSaved?reviewSaved():reopenCard('passport');
  if(d.can_rollout)n.append(button('Внедрение новой операции / редакции',()=>rolloutPanel(host,id,()=>reopenCard(initial))));
  if(trail.length)n.append(button('Назад к редакции v'+trail[trail.length-1].version,()=>card(host,trail[trail.length-1].id,'versions',trail.slice(0,-1))));
  const tabs=el('div',undefined,'lc81-card-tabs row'),body=el('div'),nested=el('div');let selected=null,serial=0;
  const native=nativeLinks(),canPreview=d.can_steps||d.can_public||d.can_preview_draft;
  if(initial===null)initial=native&&canPreview?'sheet':'steps';
  const keys=[...(native?[['sheet','СОП',canPreview],['passport','Паспорт',true],['steps','Шаги и замечания',d.can_steps]]:[['steps','Шаги',d.can_steps],['passport','Паспорт',true]]),['versions','Версии',true],['frv','ФРВ',d.can_linked_frv||d.measured.length>0||!!d.origin],['twi','План TWI',d.can_twi],['effect','Эффективность TWI',d.can_effectiveness],['evaluation','Оценка СОП',d.can_evaluation],['materials','Материалы',d.can_public||d.measured.length>0||!!d.origin],['qr','QR-код',d.can_public&&r.state==='effective']];
  const fieldNames={branch:'Филиал',department:'Подразделение',workplace:'Рабочее место',operation:'Операция',sopNumber:'Номер',safety:'Безопасность',tools:'Инструменты',material:'Материалы'};
  const meta=async()=>d.can_public?(await api('library/detail?action=sop.read_public&id='+encodeURIComponent(id))).data:null;
  const openVersion=x=>card(host,x.revision_id,'passport',[...trail,{id,version:r.version_no}]);
  const measured=()=>d.measured.length?table(['Исследование','Дата','Состояние','Фактические замеры'],d.measured.map(f=>[f.title,f.observed_at,stateLabel[f.state]||f.state,f.can_summary?detailButton(f,'frv.read_summary','Открыть замеры'):'—'])):el('p','Нет доступных связанных фактических исследований.','muted');
  const sourceSnapshot=async()=>{
   if(!d.origin)return null;
   const o=await api('library/origin?id='+encodeURIComponent(id)),s=o.summary;
   const n=panel('Сохранённый снимок исходного ФРВ',el('p',o.title+' · '+o.created_at.slice(0,10)),el('p',o.current?'Источник совпадает с текущими замерами.':'Исследование изменилось после создания этой редакции. Ниже — сохранённый исходный снимок, не новые замеры.','muted'),el('p','Фактические замеры на момент создания СОП · полных до: '+s.baselineCount+' · после: '+s.improvedCount+' · незаполнено: '+s.missing),table(['Цикл','Фаза','Сек.','Полный'],s.cycles.map(x=>[x.index,frvPhaseLabel(x.phase),x.seconds,x.complete?'Да':'Нет'])));
   n.append(detailButton({id:o.study_id},'frv.read_summary','Открыть текущие замеры исследования'));
   return n;
  };
  const getSteps=async()=> (await api('resources?action=sop.read_steps&id='+encodeURIComponent(id))).data;
  const photo=(s,can)=>{const cell=el('div');if(can){const b=button('Показать фото',()=>{if(cell.querySelector('img'))return;const im=el('img',undefined,'lc81-image');im.alt='Фото шага '+s.position;im.addEventListener('error',()=>{im.remove();cell.append(el('span','Фото отсутствует','muted'));b.disabled=false},{once:true});im.src='/api/lc81/sop/photo?revision_id='+encodeURIComponent(id)+'&position='+s.position;cell.append(im);b.disabled=true});cell.append(b)}return cell};
  async function show(key,guard=true){
   const spec=keys.find(x=>x[0]===key&&x[2]);if(!spec||guard&&!discard())return;
   if(guard&&live&&!await live.probe())return;
   selected=key;const request=++serial;for(const b of tabs.querySelectorAll('button')){b.classList.toggle('active',b.dataset.tab===key);b.setAttribute('aria-pressed',String(b.dataset.tab===key))}
   body.replaceChildren(el('p','Загрузка доступных материалов…','muted'));nested.replaceChildren();
   const content=panel(spec[1]);
   if(key==='sheet'){
    const sheet=el('div');mountSopSheet(sheet,{mode:d.can_preview_draft?'approval':'library',id,workplace_id:place?.id},{el,button});content.append(sheet);
    if(d.can_steps&&r.state==='effective'&&canRemark?.())content.append(button('Замечания к шагам',()=>show('steps')));
    if(place&&r.state==='effective'&&canRemark?.())content.append(button('Сообщить о проблеме рабочего места',()=>beginRemark(host,{kind:'workplace',revision_id:null,step:null,workplace_id:place.id},place.back)));
   }else if(key==='steps'){
    const doc=await meta(),steps=await getSteps();
    if(doc?.description)content.append(el('p',doc.description));
    const feedback=r.state==='effective'&&canRemark?.();
    content.append(table(['Шаг','Действие','Ключевые моменты','Причина','Секунды','Фото',...(feedback?['Обратная связь']:[])],steps.steps.map(s=>[s.position,s.action_text,s.key_points.join(' · '),s.reason_text,s.duration_seconds,photo(s,steps.can_read_photo),...(feedback?[button('Замечание к шагу '+s.position,()=>beginRemark(host,{kind:'step',revision_id:r.revision_id,step:s.position,workplace_id:place?.id??null},()=>card(host,r.document_id,'steps',[],true,place)))]:[])])));
    if(place&&feedback)content.append(button('Сообщить о проблеме рабочего места',()=>beginRemark(host,{kind:'workplace',revision_id:null,step:null,workplace_id:place.id},place.back)));
   }else if(key==='passport'){
    const doc=await meta(),fields=[['Код',r.code],['Название',r.title],['Редакция','v'+r.version_no],['Состояние',r.approval?.status||stateLabel[r.state]||r.state],...Object.entries({created_at:'Создана',effective_at:'Ввод в действие',review_due:'Предварительный срок (паспорт)',changed_on:'Изменена',print_format:'Формат А3'}).filter(([k])=>Object.hasOwn(r,k)&&(k!=='review_due'||!d.review_owner)).map(([k,label])=>[label,k==='print_format'?({portrait:'Вертикальный',landscape:'Горизонтальный'}[r[k]]||'—'):r[k]])];
    if(doc)fields.push(...Object.entries(doc.meta).filter(([,v])=>v).map(([k,v])=>[fieldNames[k]||k,v]));
    const review=historical?null:d.review_owner;
    if(review)fields.push(['Дата окончательного согласования',review.approval_on||'Не подтверждена'],['Срок актуализации',review.due_on||'Требуется уточнение'],['Основание срока',({director_approval:'Утверждение директором предприятия',legacy_approval:'Историческое согласование (UTC)',legacy_passport:'Старый паспорт — дата согласования не подтверждена',missing_approval:'Нет подтверждённого решения'})[review.review_basis]||'—'],['Ответственный за актуализацию',review.assigned?(review.name||'Назначен'):'Требуется назначить'],['Основание',({assigned:'Назначение ответственным',organizer:'Организатор утверждённого маршрута (по умолчанию)',recorded_author:'Автор в исходной записи',employment_changed:'Кадровое назначение изменилось',unassigned:'Нет подтверждённого ответственного'})[review.origin]],['Контроль срока',!review.due_on?'Требуется уточнение даты':review.overdue?'Пересмотр просрочен':'Срок не истёк']);
    content.append(table(['Реквизит','Значение'],fields),el('p','Согласование и ввод в действие регистрируются раздельно. Исторический статус не является новым утверждением.','muted'),...(historical||reviewCycle?[]:[editActions(r,'sop')]));
    if(historical)content.append(panel('История выбранного пересмотра',el('p','Исходная редакция v'+historical.version_no+' · срок '+(historical.due_on||'—')),el('p',historical.decision+' · '+historical.closed_on),...(historical.can_open_source?[button('Открыть исходную редакцию',()=>card(host,historical.revision_id,'steps',[],false,null,true))]:[]),...(historical.published_revision_id?[button('Открыть опубликованную редакцию',()=>card(host,historical.published_revision_id))]:[])));
    if(d.review_history?.length&&!historical)content.append(panel('История пересмотров',table(['Редакция','Срок','Дата решения','Результат'],d.review_history.map(x=>['v'+x.version_no,x.due_on,x.closed_on,x.decision]))));
    if(review){
     content.append(el('p','Актуализация: один календарный год от окончательного согласования действующей редакции. Исторический паспорт без даты согласования отмечен отдельно. Прочтение уведомления или создание черновика не закрывает действующий срок.','muted'));
     const c=review.cycle;
     if(c){
      const p=panel('Пересмотр СОП',el('p',c.state==='closed'?'Изменения не нужны · решение зарегистрировано':c.state==='in_progress'?(c.revision_status_label||'Принято в работу'):'Ожидает пересмотра'),el('p','Срок цикла: '+(c.due_on||'Не определён')),c.reason?el('p','Основание: '+c.reason):el('span'),c.decision?el('p','Решение: '+c.decision+' · '+c.closed_on+'; следующий срок не установлен'):el('span'));
      const command=async(command,fields,f=null)=>{await api('library/review-cycle',{revision_id:id,cycle_id:c.id,expected_revision:c.rev,expected_owner_revision:review.rev,command,fields});f?.lcResetForm?.();note('Цикл пересмотра обновлён');if(command==='take')await reopenCard('passport');else await reviewReturn()};
      p.append(button('Действующая редакция',()=>{if(!discard())return;const sheet=el('div');host.replaceChildren(button('← К пересмотру',()=>reopenCard('passport')),sheet);mountSopSheet(sheet,{mode:'library',id},{el,button});}));
      if(c.can_take)p.append(button('Взять в работу',()=>command('take',{}),'primary'));
      if(c.can_revise)p.append(button('Начать новую редакцию',()=>launch(context('sop','revise',r.operation_id,r.document_id,id),null,null,reviewReturn),'primary'));
      if(c.draft?.can_edit)p.append(button('Открыть черновик',()=>launch(context('sop','save',r.operation_id,r.document_id,c.draft.id),null,null,reviewReturn)));
      else if(c.revision_in_progress)p.append(el('p','Редакция в работе. Ответственность за срок не даёт права редактировать чужой черновик.','muted'));
      if(c.can_close)p.append(form([input('review_decision','Почему изменения не нужны')],'Изменения не нужны',f=>command('close',{note:value(f,'review_decision')},f)));
      if(c.can_schedule){const person=select('cycle_person','Ответственный',[['','Выберите сотрудника'],...review.choices.map(p=>[p.id,p.name])]),due=input('cycle_due','Срок пересмотра','date');person.querySelector('select').value=review.person_id||'';due.querySelector('input').value=c.due_on>=d.day?c.due_on:d.day;
       p.append(form([person,due,input('cycle_reason','Основание внепланового пересмотра')],c.state==='closed'?'Назначить внеплановый пересмотр':'Назначить / уточнить пересмотр',f=>command('schedule',{person_id:value(f,'cycle_person'),due_on:value(f,'cycle_due'),note:value(f,'cycle_reason')},f)));}
      content.append(p);
     }
     if(review.can_assign){const owner=select('review_person','Ответственный за актуализацию',[['','Выберите сотрудника'],...review.choices.map(p=>[p.id,p.name])]);owner.querySelector('select').value=review.person_id||'';
      content.append(panel('Назначение ответственного за актуализацию',form([owner,input('review_note','Основание назначения')],'Сохранить ответственного',async f=>{await api('library/review-owner',{revision_id:id,expected_revision:review.rev,person_id:value(f,'review_person'),note:value(f,'review_note')});f.lcResetForm?.();note('Ответственный сохранён');await reopenCard('passport')})));
     }
    }
   }else if(key==='versions'){
    content.append(table(['Редакция','Название','Состояние','Введена','Действия'],d.versions.map(v=>['v'+v.version_no,v.title,stateLabel[v.state]||v.state,v.effective_at,v.revision_id===id?'Открыта':button('Открыть редакцию',()=>openVersion(v))])));
    content.append(el('p','Показаны только редакции, доступные текущей учётной записи.','muted'));
   }else if(key==='frv'){
    if(d.can_linked_frv)content.append(detailButton(r,'sop.read_linked_frv','Расчёт ФРВ по шагам'));
    const source=await sourceSnapshot();if(source)content.append(source);
    content.append(el('h3','Связанные исследования с фактическими замерами'),measured());
   }else if(key==='twi'){
    if(native){const {data}=await api('library/detail?action=sop.read_twi&id='+encodeURIComponent(id));renderTwiPlan(content,data,el,id);}
    else content.append(detailButton(r,'sop.read_twi','Открыть план TWI'));
   }
   else if(key==='effect')content.append(twiReport({revision_id:id,day:d.day}));
   else if(key==='evaluation'){
    content.append(d.evaluations.length?table(['Дата','Оценщик','Методика','Результат','Действия'],d.evaluations.map(x=>[x.date,x.actor,x.method,x.score===null?'—':(100*x.score).toFixed(1)+'%',button('Открыть оценку',()=>openLinked(nested,{type:x.kind,id:x.id}))])):el('p','Нет доступных оценок этой редакции.','muted'));
   }else if(key==='qr'){
    const q=await api('library/qr?document_id='+encodeURIComponent(r.document_id)),src='/api/lc81/library/qr-svg?document_id='+encodeURIComponent(q.document_id);
    const img=el('img',undefined,'lc831-qr-preview');img.alt='QR-код СОП '+q.code;img.src=src+'&format=label';
    const link=input('sop_qr_link','Постоянная ссылка','url',false),field=link.querySelector('input');field.value=q.url;field.readOnly=true;
    const tools=el('div',undefined,'row');
    const download=(title,format)=>{const a=el('a',title,'lc831-qr-download');a.href=src+'&format='+format+'&download=1';a.download='SOP-QR-'+q.document_id+'.svg';return a};
    const copy=button('Копировать ссылку',async()=>{try{await navigator.clipboard.writeText(q.url);note('Постоянная ссылка скопирована')}catch{field.focus();field.select();note('Выделена ссылка. Скопируйте её вручную.')}});
    tools.append(copy,download('Скачать этикетку SVG','label'),download('Скачать только QR SVG','code'));
    content.append(el('p','Одна ссылка на СОП, без номера редакции. Сейчас действует v'+q.version_no+'. После ввода новой редакции наклейка остаётся прежней. Если текущей редакции нет или доступ закрыт, инструкция не откроется.'),img,link,tools,el('p','Печать: скачайте этикетку (60 мм шириной) и распечатайте в масштабе 100 %. Не обрезайте белые поля QR. Проверьте сканирование телефоном до размещения. QR требует входа и не подтверждает ознакомление или допуск.','muted'));
   }else if(key==='materials'){
    const doc=await meta();if(doc)content.append(table(['Материал','Содержание'],['safety','tools','material','workplace'].filter(k=>doc.meta[k]).map(k=>[fieldNames[k],doc.meta[k]])));
    if(d.can_steps)content.append(button('Фото и материалы шагов',()=>show('steps')));
    const source=await sourceSnapshot();if(source)content.append(source);
    content.append(el('h3','Исследования, связанные с редакцией'),measured());
   }
   if(request!==serial)return;body.replaceChildren(content);
   if(guard&&live)await live.probe();
  }
  for(const [key,label,allowed] of keys){if(!allowed)continue;const b=button(label,()=>show(key),'lc81-card-tab');b.dataset.tab=key;b.setAttribute('aria-pressed','false');tabs.append(b)}
  if(!native&&canPreview){
   const sheet=el('div');
   n.append(button('Предпросмотр СОП',async()=>{
    if(!discard())return;
    if(sheet.childElementCount){sheet.replaceChildren();return}
    if(live&&!await live.probe())return;
    mountSopSheet(sheet,{mode:d.can_preview_draft?'approval':'library',id,workplace_id:place?.id},{el,button});
   }),sheet);
  }
  const previous=d.versions.filter(x=>x.version_no<r.version_no&&x.effective_at).sort((a,b)=>b.version_no-a.version_no)[0];
  if(previous)n.append(button('Предыдущая действовавшая редакция · v'+previous.version_no,()=>card(host,previous.revision_id,native?'sheet':'steps',[...trail,{id,version:r.version_no}],false,null,true)));
  n.append(tabs,body,nested,assistant({type:'sop',id},'ИИ-помощник СОП'));
  // An explicitly selected historical revision remains a historical view.
  // Normal current SOP cards (QR, catalog and exact current links) use
  // a fail-closed wrapper without silently replacing the loaded revision.
  if(!exactReference&&r.state==='effective'&&(currentDocument||!trail.length)){
   live=liveView(n,r,d.can_steps,place,()=>card(host,r.document_id,native?'sheet':'steps',[],true,place));
   host.replaceChildren(live.root);
  }else host.replaceChildren(n);
  try{await show(keys.some(x=>x[0]===initial&&x[2])?initial:'passport',false)}
  catch(e){
   if(!live||e.status===401)throw e;
   live.ready=true;if(await live.probe())throw e;
   return;
  }
  if(live){live.ready=true;await live.probe()}
  if(host.isConnected)host.scrollIntoView({block:'nearest'});
 }
 const placementReasons={conflicting_places:'Место паспорта не совпадает с местом операции',unassigned:'Место не указано',invalid_place:'Место архивировано или не соответствует участку',multiple_effective:'Неоднозначная действующая редакция',legacy_fallback:'Место взято из операции: паспорт без привязки'};
 const placeLabel=p=>!p?'Не указано':p.unavailable?'Недоступно или архивировано':p.code+' · '+p.name;
 async function workplaceCatalog(host){
  if(!discard())return;
  const v=await api('library/workplaces'),n=panel('СОП по рабочим местам',el('p','Основной QR для нового размещения — одна этикетка на рабочее место. QR отдельной СОП остаётся в каталоге.','muted'));
  const search=input('workplace_filter','Поиск по месту, коду или участку','text',false),list=el('div'),draw=()=>{
   const q=search.querySelector('input').value.trim().toLocaleLowerCase('ru'),items=v.items.filter(w=>(w.unit.name+' '+w.unit.code+' '+w.name+' '+w.code).toLocaleLowerCase('ru').includes(q));
   list.replaceChildren(items.length?table(['Подразделение','Рабочее место','Код','Доступные СОП','Действия'],items.map(w=>[w.unit.name,w.name,w.code,w.total,(()=>{const b=el('div',undefined,'row');b.append(button('Все СОП',()=>workplace(host,w.id)),button('QR рабочего места',()=>workplace(host,w.id,{showLabel:true})));return b})()])):el('p','Нет доступных рабочих мест','empty'));
  };search.querySelector('input').addEventListener('input',draw);draw();n.append(search,list);
  if(v.diagnostics.length)n.append(panel('Проверка привязок СОП',el('p','Только записи, доступные по явным полномочиям. Конфликтные инструкции не размещаются автоматически. Исправление выполняется штатным порядком, не через QR.'),table(['СОП','Операция','Место паспорта','Место операции','Причина'],v.diagnostics.map(d=>[d.code+' · v'+d.version_no+' · '+d.title,d.operation,placeLabel(d.passport_place),placeLabel(d.operation_place),placementReasons[d.reason]||d.reason]))));
  host.replaceChildren(n);host.scrollIntoView({block:'nearest'});
 }
 async function workplace(host,id,{autoOpen=false,showLabel=false}={}){
  if(!discard())return;
  const v=await api('library/workplace?workplace_id='+encodeURIComponent(id)),w=v.workplace;
  const back=()=>workplace(host,id),open=doc=>card(host,doc.document_id,nativeLinks()?'sheet':'steps',[],true,{id,back});
  const work=v.work??{training:[],audits:[]},hasWork=work.training.length+work.audits.length>0;
  if(autoOpen&&v.total===1&&!hasWork){await open(v.groups[0].items[0]);return}
  const n=panel('СОП рабочего места',el('h3',w.name),el('p',w.unit.name+' · '+w.code,'muted'),el('p','Только доступные действующие редакции. Выберите нужную операцию и инструкцию.'));
  n.classList.add('lc832-workplace');
  const tools=el('div',undefined,'row');
  tools.append(button('Все рабочие места',()=>workplaceCatalog(host)),button('Обновить список',back),button('QR рабочего места',()=>workplace(host,id,{showLabel:true})));if(canRemark?.())tools.append(button('Сообщить о проблеме рабочего места',()=>beginRemark(host,{kind:'workplace',revision_id:null,step:null,workplace_id:id},back)));n.append(tools);
  if(showLabel){
   const q=await api('library/workplace-qr?workplace_id='+encodeURIComponent(id)),src='/api/lc81/library/workplace-qr-svg?workplace_id='+encodeURIComponent(id);
   const img=el('img',undefined,'lc831-qr-preview lc832-qr-preview');img.alt='QR рабочего места '+w.code;img.src=src+'&format=label';
   const link=input('workplace_qr_link','Постоянная ссылка рабочего места','url',false),field=link.querySelector('input');field.value=q.url;field.readOnly=true;
   const download=(title,format)=>{const a=el('a',title,'lc831-qr-download');a.href=src+'&format='+format+'&download=1';a.download='WORKPLACE-QR-'+id+'.svg';return a};
   const copy=button('Копировать ссылку',async()=>{try{await navigator.clipboard.writeText(q.url);note('Постоянная ссылка скопирована')}catch{field.focus();field.select();note('Выделена ссылка. Скопируйте её вручную.')}});
   const actions=el('div',undefined,'row');actions.append(copy,download('Скачать этикетку рабочего места SVG','label'),download('Скачать QR рабочего места SVG','code'));
   n.append(panel('Этикетка рабочего места',img,link,actions,el('p','Ширина 60 мм, масштаб 100 %. Не обрезайте белые поля. Печатайте только для постоянного HTTPS-адреса; проверьте сканирование.','muted')));
  }
  if(hasWork){
   const workSection=el('section',undefined,'lc832-operation lc836-work');
   workSection.append(el('h3','Назначения рабочего места'),el('p','Только ваши существующие разрешённые поручения. Сканирование не подтверждает обучение или аудит.','muted'));
   for(const [title,items] of [['Назначенные аудиты L1',work.audits],['Производственное обучение TWI',work.training]]){
    if(!items.length)continue;
    workSection.append(el('h3',title));
    for(const item of items){
     const row=el('div',undefined,'lc832-sop-row lc836-work-row'),text=el('div');
     text.append(el('strong',item.operation),el('p',[item.trainee,item.mentor,item.date?'Срок '+item.date:'Без срока',item.code+' · редакция назначения '+item.version_no].filter(Boolean).join(' · '),'muted'));
     if(!item.current)text.append(el('p','Редакция назначения не является действующей. Не заменяйте её автоматически.','lc81-notice'));
     row.append(text,button(item.type==='audit'?'Открыть назначенный аудит L1':'Открыть обучение TWI',()=>openWork(host,item,{id,back})));workSection.append(row);
    }
   }
   n.append(workSection);
  }
  if(!v.total)n.append(el('p','Нет доступных действующих СОП для этого рабочего места. Обратитесь к ответственному.','empty'));
  for(const g of v.groups){
   const section=el('section',undefined,'lc832-operation');section.append(el('h3',g.name));
   for(const doc of g.items){
    const row=el('div',undefined,'lc832-sop-row');
    const description=el('div');description.append(el('strong',doc.title),el('p',doc.code+' · Редакция '+doc.version_no,'muted'));
    row.append(description,button('Открыть СОП',()=>open(doc)));section.append(row);
   }
   n.append(section);
  }
  host.replaceChildren(n);host.scrollIntoView({block:'nearest'});
 }
 function effective(items){
  const search=input('sop_filter','Поиск по коду или названию','text',false),list=el('div'),host=el('div'),root=panel('Каталог действующих СОП предприятия',el('p','Действующие редакции для ознакомления. Проекты изменений не заменяют действующий документ.','muted'),button('СОП по рабочим местам',()=>workplaceCatalog(host)),search,list,host);
  const draw=()=>{
   const q=search.querySelector('input').value.trim().toLocaleLowerCase('ru'),visible=items.filter(r=>(r.code+' '+r.title).toLocaleLowerCase('ru').includes(q));
   list.replaceChildren(el('p','Показано '+visible.length+' из '+items.length,'muted'),visible.length?table(['Код','Название','Редакция','Действия'],visible.map(r=>[r.code,r.title,'v'+r.version_no,(()=>{const b=el('div',undefined,'row');b.append(button('Открыть СОП',()=>card(host,r.document_id,nativeLinks()?'sheet':'steps',[],true)),button('QR-код',()=>card(host,r.document_id,'qr',[],true)));return b})()])):el('p','Нет подходящих СОП','empty'));
  };search.querySelector('input').addEventListener('input',draw);draw();return root;
 }
 return {active:()=>!!active,clear,close,launch,createPanel,history,frv,linked,effective,card,workplace,workplaceCatalog,checkCurrentViews};
}
