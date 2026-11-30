// UI for versioned copies; no grants are changed by this editor.
export function createTemplateUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh,render,actionLabels,labels}){
 const scopeLabels={self:'Свои записи',assigned:'Назначенные записи',unit_tree:'Подразделение и дочерние'};
 const placeLabels={main:'В левом меню',more:'В «Ещё»',hidden:'Не показывать'};
 const label=k=>actionLabels[k]||labels[k]||k;
 const opts=items=>[['','— Выберите —'],...items];
 const reason=(key='reason')=>{const f=input(key,'Основание');f.querySelector('input').maxLength=500;return f};
 const req=(route,f)=>api('admin/lc9-template/'+route,f);
 const groupOf=k=>/^(org|profession|position|shift|equipment|workplace|operation|role|category|scale|employment)\./.test(k)?'Справочники':/^(sop|frv)\./.test(k)?'СОП и улучшения':/^(person|training|matrix|skill|assessment|credential|appointment|authorization|order|program|preparation|development|requirement|coverage|bank|instruction|internship|mentoring|journal|self)\./.test(k)?'Люди и компетенции':/^(center|analytics|metrics|audit|roi)\./.test(k)?'Управление центром':'Ежедневная работа';
 function permissionGroup(k){
  if(/^(sop|frv|operation)\./.test(k))return 'СОП и ФРВ';
  if(/^(training|program|preparation|credential|appointment|authorization|order|bank)\./.test(k))return 'Обучение';
  if(/^(matrix|skill|assessment|requirement|coverage|scale|category)\./.test(k))return 'Компетенции';
  if(/^(audit|self|development|task)\./.test(k))return 'Аудиты и мероприятия';
  if(/^(center|analytics|metrics|plan|calendar|forms|assistant)\./.test(k))return 'Аналитика и планирование';
  return 'Справочники';
 }
 function layoutPreview(items,mobile=false){
  const n=el('div',undefined,'lc81-template-preview');
  n.style.maxWidth=mobile?'320px':'100%';n.dataset.preview=mobile?'mobile':'desktop';
  n.append(el('strong',mobile?'☰ Меню телефона':'Lean Center · ПК'));
  for(const g of [...new Set(items.filter(x=>x.place==='main').map(x=>x.group))]){
   n.append(el('h3',g));
   for(const x of items.filter(x=>x.place==='main'&&x.group===g))n.append(el('p',labels[x.action]||label(x.action),'muted'));
  }
  const more=items.filter(x=>x.place==='more');if(more.length)n.append(el('h3','Ещё'),...more.map(x=>el('p',labels[x.action]||label(x.action),'muted')));
  return n;
 }
 async function screen(people){
  let d=await api('admin/lc9-templates'),active=null,tab='rights',mobile=false;
  const root=el('div'),editor=el('div'),catalog=el('div'),inspector=el('div');
  const reload=async()=>{d=await api('admin/lc9-templates');const old=src.value;src.replaceChildren(...opts(d.sources.map(r=>[r.id,r.name+' · v'+r.policy_revision])).map(([id,title])=>{const o=el('option',title);o.value=id;return o}));if(d.sources.some(x=>x.id===old))src.value=old;copy.lcResetForm?.();drawCatalog();if(active)open(active,false)};
  const source=select('source_role_id','Исходная роль',opts(d.sources.map(r=>[r.id,r.name+' · v'+r.policy_revision]))),copyReason=reason(),excluded=el('p',undefined,'muted');
  const src=source.querySelector('select');
  src.addEventListener('change',()=>{const r=d.sources.find(x=>x.id===src.value);excluded.textContent=r?.excluded.length?'Защищённые права не копируются: '+r.excluded.map(label).join('; '):'Копия не выдаёт прав до публикации.'});
  const copy=form([source,input('name','Название копии'),copyReason,excluded],'Создать копию',async f=>{
   const r=d.sources.find(x=>x.id===src.value);if(!r)throw Error('Выберите источник');
   const result=await req('copy',{source_role_id:r.id,expected_policy_revision:r.policy_revision,name:value(f,'name'),reason:value(f,'reason')});
   f.reset();f.lcResetForm?.();active=result.role_id;note('Создан черновик шаблона без выдачи доступа');await reload();
  });
  const employee=select('person_id','Сотрудник',opts(people.map(p=>[p.id,p.display_name+' · '+p.employee_code])));
  const inspect=form([employee],'Проверить фактический доступ',async f=>{
   const r=await api('admin/lc9-effective-access?person_id='+encodeURIComponent(value(f,'person_id')));
   const status={effective:'Действует',policy_changed:'Нужное новое подтверждение',employment_changed:'Кадровое назначение изменилось',revoked:'Отозван',expired:'Истёк',blocked:'Заблокирован',role_ended:'Роль завершена',scope_changed:'Область недоступна',future:'Запланирован'};
   const items=r.grants.map(g=>[g.role,scopeLabels[g.scope.kind]+' '+(g.unit||''),g.valid_from+' — '+(g.valid_to||'Бессрочно'),g.policy_revision,status[g.status]||g.status,g.permissions.map(label).join('; ')||'—']);
   const layout=(r.menu||[]).filter(x=>r.workspace_actions.includes(x.action));
   const other=r.workspace_actions.filter(k=>!layout.some(x=>x.action===k)).map(action=>({action,group:groupOf(action),place:'main'}));
   inspector.replaceChildren(panel('Фактические полномочия · '+r.day,el('p',r.account?r.account.login+' · '+r.account.state:'Нет учётной записи'),el('p','Каждое действие связано с собственным грантом и областью. Это диагностика, не вход от имени сотрудника.','muted'),table(['Роль','Область','Срок','Версия','Состояние','Действующие права'],items),el('p','Рабочие разделы: '+r.workspace_actions.map(label).join('; ')),layoutPreview([...layout,...other],false),layoutPreview([...layout,...other],true)));
   f.lcResetForm?.();refresh();
  });
  function drawCatalog(){
   catalog.replaceChildren(d.templates.length?table(['Шаблон','Черновик','Права','Меню','Действие'],d.templates.map(t=>[t.role.name,t.draft_rev,t.rights?'v'+t.rights.version:'Не опубликованы',t.menu?'v'+t.menu.version:'По умолчанию',button('Открыть',()=>{if(discard()){active=t.role_id;open(active,true)}})])):el('p','Нет версионных копий','muted'));
  }
  function open(id,reset){
   const t=d.templates.find(x=>x.role_id===id);if(!t)return;
   if(reset)tab='rights';
   const p=new Set(t.draft.permissions),scopes=new Set(t.draft.scopes),menu=t.draft.menu.map(x=>({...x})),nav=el('div',undefined,'row'),body=el('div'),previewHost=el('div'),dragState={index:null};
   const editRoot=panel(t.role.name,el('p','Черновик v'+t.draft_rev+' · Права '+(t.rights?.version??'не опубликованы')+' · Меню '+(t.menu?.version??'по умолчанию')),nav,body,previewHost);
   const normalize=()=>{
    const candidates=d.menu_catalog.filter(x=>Object.hasOwn(labels,x.action)&&x.required.every(k=>p.has(k)));
    const allowed=new Set(candidates.map(x=>x.action));
    for(let i=menu.length-1;i>=0;i--)if(!allowed.has(menu[i].action))menu.splice(i,1);
    for(const x of candidates)if(!menu.some(y=>y.action===x.action))menu.push({action:x.action,group:x.group,place:'main'});
   };
   const saveDraft=async()=>{
    normalize();const r=await req('draft',{role_id:id,expected_draft_revision:t.draft_rev,permissions:[...p],scopes:[...scopes],menu});
    active=r.role_id;note('Черновик сохранён. Действующий доступ не изменён.');await reload();
   };
   async function preview(part,restore_version=null){
    if(!discard())return;
    const q={role_id:id,expected_draft_revision:t.draft_rev,part,restore_version},v=await req('preview',q);
    const f=form([reason(),check('confirmed',part==='rights'?'Подтверждаю новую версию. Прежние гранты потребуют отдельного подтверждения.':'Подтверждаю изменение только меню')],'Опубликовать',async f=>{
     if(!f.elements.confirmed.checked)throw Error('Подтвердите публикацию');
     await req('publish',{...q,token:v.token,reason:value(f,'reason'),confirmed:true});note(part==='rights'?'Права опубликованы. Доступы не перенесены автоматически.':'Меню опубликовано без изменения прав.');await reload();
    });
    const details=part==='rights'?table(['Добавится','Уберётся','Области до','Области после'],[[v.added.map(label).join('; ')||'—',v.removed.map(label).join('; ')||'—',v.before.scopes.map(x=>scopeLabels[x]).join(', ')||'—',v.after.scopes.map(x=>scopeLabels[x]).join(', ')]]):table(['Действующий порядок','Новый порядок'],[[v.before.map(x=>label(x.action)+' · '+placeLabels[x.place]+' · '+x.group).join('\n'),v.after.map(x=>label(x.action)+' · '+placeLabels[x.place]+' · '+x.group).join('\n')]]);
    previewHost.replaceChildren(panel('Предварительный просмотр',el('p','Затронуто сотрудников: '+v.affected_accounts+' · затронутых назначений: '+v.affected_grants+' (действуют: '+v.effective_grants+')'),details, ...(part==='menu'?[...(v.excluded?.length?[el('p','Недоступные по текущим правам пункты исключены: '+v.excluded.map(label).join('; '),'muted')]:[]),layoutPreview(v.after,mobile)]:[]),v.changed?f:el('p','Изменений нет.')));refresh();
   }
   function draw(){
    for(const n of nav.querySelectorAll('button[data-tab]'))n.setAttribute('aria-pressed',String(n.dataset.tab===tab));
    body.replaceChildren();previewHost.replaceChildren();
    if(tab==='rights'){
     const blocks=new Map();for(const k of d.permissions){const g=permissionGroup(k);if(!blocks.has(g))blocks.set(g,[]);blocks.get(g).push(k)}
     const fields=[];
     for(const [g,ks] of blocks){
      const section=el('details');section.open=ks.some(k=>p.has(k));section.append(el('summary',g));
      for(const k of ks){const x=check('perm_'+k,label(k),p.has(k));x.querySelector('input').addEventListener('change',e=>{if(e.target.checked)p.add(k);else p.delete(k);normalize()});section.append(x)}
      fields.push(section);
     }
     const area=el('fieldset');area.append(el('legend','Допустимые области выдачи'));
     for(const k of d.scopes){const x=check('scope_'+k,scopeLabels[k],scopes.has(k));x.querySelector('input').addEventListener('change',e=>e.target.checked?scopes.add(k):scopes.delete(k));area.append(x)}
     const f=form([area,...fields],'Сохранить черновик',saveDraft);
     body.append(el('p','Системные подписи, финансовые и административные полномочия исключены из копий на этом этапе. Области не дают доступа без отдельного гранта.','muted'),f,button('Предпросмотр публикации прав',()=>preview('rights'),'primary'));
    }else if(tab==='menu'){
     normalize();const rowsHost=el('div'),visual=el('div'),dirtyMarker=input('menu_order','Порядок меню','hidden',false),marker=dirtyMarker.querySelector('input');
     const syncMarker=()=>{marker.value=JSON.stringify(menu);marker.dispatchEvent(new Event('input',{bubbles:true}))};
     const move=(from,to)=>{if(to<0||to>=menu.length||from===to)return;menu.splice(to,0,menu.splice(from,1)[0]);syncMarker();drawMenu()};
     function drawMenu(){
      rowsHost.replaceChildren();
      for(const [i,x] of menu.entries()){
       const n=el('div',undefined,'lc81-menu-editor-row'),handle=el('span','⠿');n.dataset.action=x.action;handle.draggable=true;handle.setAttribute('aria-label','Перетащить '+label(x.action));
       handle.addEventListener('dragstart',e=>{dragState.index=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move'});
       n.addEventListener('dragover',e=>{if(dragState.index!==null)e.preventDefault()});
       n.addEventListener('drop',e=>{e.preventDefault();if(dragState.index!==null)move(dragState.index,i);dragState.index=null});
       handle.addEventListener('dragend',()=>{dragState.index=null});
       const group=select('group_'+i,'Группа',d.groups.map(k=>[k,k])),place=select('place_'+i,'Видимость',Object.entries(placeLabels)),g=group.querySelector('select'),s=place.querySelector('select');
       g.value=x.group;s.value=x.place;g.addEventListener('change',()=>{x.group=g.value;syncMarker();drawMenu()});s.addEventListener('change',()=>{x.place=s.value;syncMarker();drawMenu()});
       const up=button('Выше',()=>move(i,i-1)),down=button('Ниже',()=>move(i,i+1));up.disabled=i===0;down.disabled=i===menu.length-1;
       n.append(handle,el('strong',label(x.action)),group,place,up,down);rowsHost.append(n);
      }
      visual.replaceChildren(layoutPreview(menu,mobile));
     }
     marker.value=JSON.stringify(menu);
     const f=form([dirtyMarker,rowsHost],'Сохранить черновик',saveDraft);
     const modes=el('div',undefined,'row');modes.append(button('ПК',()=>{mobile=false;drawMenu()}),button('Телефон',()=>{mobile=true;drawMenu()}));
     const split=el('div',undefined,'lc81-template-layout');split.append(f,panel('Живой предпросмотр',modes,visual));body.append(el('p','Пункты доступны только для разрешённых действий. Скрытие пункта не отзывает доступ. Перетаскивание и кнопки меняют порядок.','muted'),split,button('Предпросмотр публикации меню',()=>preview('menu'),'primary'));drawMenu();f.lcResetForm?.();
    }else{
     body.append(panel('История прав',table(['Версия','Политика','Основание','Дата'],t.rights_history.map(x=>[x.version,x.policy_revision,x.note,x.changed_at]))),panel('История меню',table(['Версия','Основание','Дата','Действие'],t.menu_history.map(x=>[x.version,x.note,x.changed_at,x.version===t.menu?.version?'Действует':button('Вернуть версию '+x.version,()=>preview('menu',x.version))]))));
    }
    refresh();
   }
   for(const [key,title] of [['rights','Права'],['menu','Меню'],['history','История']]){const n=button(title,()=>{if(!discard())return;tab=key;open(id,false)});n.dataset.tab=key;nav.append(n)}
   editor.replaceChildren(editRoot);draw();
  }
  drawCatalog();
  root.append(panel('Шаблоны ролей · версионные копии',el('p','Системные исходники не меняются при копировании. Действующие копии редактируются только через черновик и публикацию. Старый каталог ролей пока сохранён для совместимости.','muted'),copy,catalog,editor),panel('Проверка фактического доступа',inspect,inspector));return root;
 }
 return {screen};
}
