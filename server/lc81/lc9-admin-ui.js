// LC9 administrative console. Existing protected API remains the authority.
export function createAdminConsoleUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh,render,displayIssued,canIssueSecret,accessRequestUI,openPage,grantLabels,actionTitle=k=>k}){
 const scopeText=g=>g.scope.kind==='shift'?'Смена · '+(g.unit||'—')+' · '+(g.shift||'—')+(g.shift_basis==='substitute'?' · замещение':''):g.scope.kind==='unit_tree'?'Подразделение · '+(g.unit||'—'):g.scope.kind==='self'?'Собственные записи':'Назначенные записи';
 const accountState=r=>!r.account?'Нет учётной записи':r.account.state==='active'?'Активна':'Заблокирована';
 const reason=()=>{const f=input('note','Основание');f.querySelector('input').maxLength=500;return f};
 const search=(name,label='Поиск')=>input(name,label,'search',false);
 const q=f=>f.querySelector('input').value.trim().toLocaleLowerCase('ru-RU');
 const match=(v,query)=>!query||v.some(x=>String(x??'').toLocaleLowerCase('ru-RU').includes(query));
 const dateText=v=>v||'—';
 const titles={create:'Создать учётную запись',block:'Заблокировать',unblock:'Разблокировать',end_sessions:'Завершить сеансы',reset_password:'Сбросить пароль',rename:'Изменить логин'};
 const confirmField=()=>check('confirmed','Подтверждаю действие');
 function verified(f){if(!f.elements.confirmed.checked)throw Error('Подтвердите действие')}
 function dialog(host,title,summary,fields,submit,fn){
  if(!discard())return;
  const f=form([...fields,reason(),confirmField()],submit,async f=>{verified(f);await fn(f)});f.append(button('Отмена',()=>{if(discard()){host.replaceChildren();refresh()}}));host.replaceChildren(panel(title,el('p',summary),f));refresh();host.scrollIntoView({block:'nearest'});
 }
 async function overview(){
  const load=async()=>{const [d,i,r]=await Promise.all([api('lc9/admin-console'),api('lc9/admin-integrations'),api('lc9/access-requests?mode=manage')]);return {d,i,r}};
  const groups=({d,i,r})=>{
   const end=new Date(Date.parse(d.day+'T00:00:00Z')+6*86400000).toISOString().slice(0,10);
   return {
    access:r.items.filter(x=>x.state==='pending').map(x=>({id:x.id,name:x.person_name,scope:[x.unit,x.role].filter(Boolean).join(' · '),date:x.requested_on,action:'lc9.access.manage',impact:'Заявка на доступ'})),
    expiry:d.grants.filter(x=>x.status==='effective'&&x.valid_to&&x.valid_to>=d.day&&x.valid_to<=end).map(x=>({id:x.id,name:x.person_name,scope:[x.unit,x.role].filter(Boolean).join(' · '),date:x.valid_to,action:'lc9.access.manage',impact:'Срок полномочия'})),
    failure:i.email.journal.filter(x=>['failed','uncertain'].includes(x.state)).map(x=>({id:x.id,name:x.person||'Задание доставки',scope:x.category,date:x.created_at?.slice(0,10),action:'lc9.admin.integrations',impact:'Почта · '+x.state}))
   };
  };
  const initial=await load(),{d,i}=initial,g=groups(initial),root=el('div','','lc9-ux-dash exec-dash compact-dash admin-dash');root.dataset.adminKind='sysAdmin';
  const hero=el('section','','dash-top exec-hero'),intro=el('div'),stats=el('div','','exec-kpis'),detail=el('div');
  intro.append(el('span','Состояние на '+d.day,'dash-eyebrow'),el('h2','Состояние учётных записей'),el('p',d.site?.name||'Предприятие не настроено'));
  async function show(kind,title,id=null){
   if(!discard())return;
   const fresh=groups(await load())[kind],rows=id?fresh.filter(x=>x.id===id):fresh;
   const box=panel(title);box.dataset.adminEvidence=kind;
   for(const r of rows){
    const row=el('div','','admin-evidence-row');row.dataset.adminRecord=r.id;
    row.append(el('h3',r.name),el('p',[r.scope,r.impact,r.date].filter(Boolean).join(' · ')),button('Открыть запись',async()=>{
     if(!discard())return;
     const latest=groups(await load())[kind].find(x=>x.id===r.id);
     if(!latest){await show(kind,title,r.id);return}
     const next=kind==='access'?await accessRequestUI.screen(true,null,render,r.id):kind==='expiry'?await access(r.id):await integrations(r.id);
     if(detail.isConnected){detail.replaceChildren(button('← К исходным записям',()=>show(kind,title,id)),next);detail.scrollIntoView({block:'nearest'});refresh()}
    }));
    box.append(row);
   }
   if(!rows.length)box.append(el('p',id?'Запись изменилась или недоступна.':'Нет записей.'));
   detail.replaceChildren(box);if(detail.isConnected)detail.scrollIntoView({block:'nearest'});
  }
  const labels=[['access','Заявки на доступ'],['expiry','Истекает за 7 дней'],['failure','Сбои в журнале почты']];
  for(const [k,title] of labels){const b=button('',()=>show(k,title),'exec-kpi');b.dataset.adminKpi=k;b.dataset.count=g[k].length;b.append(el('span',title,'exec-kpi-label'),el('strong',g[k].length));stats.append(b)}
  hero.append(intro,stats);
  const grid=el('div','','admin-grid'),queue=panel('Готовность и текущие задачи'),health=panel('Состояние портала');queue.classList.add('dash-panel');health.classList.add('dash-panel');queue.dataset.adminQueue='';health.dataset.adminContext='';
  for(const k of ['failure','access','expiry'])for(const r of g[k].slice(0,4)){const b=button('',()=>show(k,r.impact,r.id),'admin-queue-row'),name=el('span','','admin-record-name'),meta=el('span','','admin-record-meta');b.dataset.adminQueueId=r.id;b.dataset.adminQueueKind=k;name.append(el('strong',r.name),el('small',r.scope+' · '+r.impact));meta.append(el('span',labels.find(x=>x[0]===k)[1],'dash-pill'),el('small',r.date||'—'));b.append(name,meta);queue.append(b)}
  if(!Object.values(g).some(x=>x.length))queue.append(el('p','Нет записей в доступных очередях.','muted'));
  const line=(title,state,desc,action)=>{const b=action?button('',openPage(action),'admin-context-row'):el('div','','admin-context-row'),name=el('span','','admin-record-name');name.append(el('strong',title),el('small',desc));b.append(name,el('span',state,'dash-pill'));health.append(b)};
  line('Доступность для пользователей','Нет данных','Независимая проверка не подключена.');
  line('Внутренние уведомления',i.notifications.enabled&&!i.notifications.worker_disabled?'Включены':'Отключены','Последнее завершение: '+(i.notifications.last_finished||'нет данных'),'lc9.admin.integrations');
  line('Внешняя почта',i.email.policy.enabled&&!i.email.worker_disabled?'Включена':'Отключена','Отключение настройкой не является сбоем. Счётчик сводки — записи доступного журнала, не мониторинг всех заданий.','lc9.admin.integrations');
  line('Последняя успешная резервная копия','Нет доступных данных','Офлайн-копирование не записывает в этот API дату и результат успешного бэкапа.');
  line('Последняя проверка восстановления','Нет доступных данных','Нет отдельного подтверждения проверенного восстановления из резервной копии. Успешный бэкап не доказывает восстановление.');
  line('Активные учётные записи',String(d.accounts.filter(x=>x.account?.state==='active').length),'По доступному реестру.','lc9.admin.accounts');
  grid.append(queue,health);
  const links=panel('Быстрые переходы');links.classList.add('dash-panel');const bar=el('div','','admin-links');
  for(const [name,action] of [['Учётные записи','lc9.admin.accounts'],['Заявки и полномочия','lc9.access.manage'],['Журнал безопасности','lc9.admin.journal'],['Фоновые задания','lc9.admin.integrations']])bar.append(button(name,openPage(action),'admin-link'));links.append(bar);
  root.append(hero,grid,links,detail);return root;
 }
 async function accounts(){
  const d=await api('lc9/admin-console'),root=panel('Учётные записи',el('p','Одна учётная запись на существующую карточку сотрудника. Создание входа не выдаёт роль. Кадровые назначения здесь только для проверки.','muted')),editor=el('div'),out=el('div');
  const query=search('account_search','ФИО, табельный, логин'),state=select('account_state','Статус',[['all','Все'],['none','Нет учётной записи'],['active','Активна'],['blocked','Заблокирована']]);
  const act=(r,command)=>{
   const a=r.account,secret=['create','reset_password'].includes(command),fields=[];
   if(['create','rename'].includes(command)){const f=input('login','Логин или рабочая почта');if(a)f.querySelector('input').value=a.login;fields.push(f)}
   dialog(editor,titles[command],r.display_name+' · '+r.employee_code+' · '+r.unit+(secret?' · пароль показывается один раз':command==='end_sessions'?' · все прежние сеансы потеряют доступ':''),
    fields,titles[command],async f=>{
     if(secret&&!canIssueSecret())throw Error('Сначала сохраните ранее выданный пароль');
     const base={command,note:value(f,'note'),confirmed:true},payload=command==='create'?{...base,person_id:r.person_id,login:value(f,'login')}:{...base,account_id:a.id,expected_revision:a.credential_revision,...(command==='rename'?{login:value(f,'login')}:{})};
     const result=await api('lc9/admin-account',payload);f.lcResetForm?.();if(result.issued_password)displayIssued(result);note('Действие сохранено');await render();
    });
  };
  const dashboardSettingsPanel=async r=>{
   if(!discard())return;
   const result=await api('admin/lc9-effective-access?person_id='+encodeURIComponent(r.person_id)),nav=result.navigation,settings=nav?.dashboard_settings;
   const root=panel('Назначение рабочих кабинетов',el('p',r.display_name+' · '+r.unit),el('p','Настройка определяет, какой из уже назначенных кабинетов отображается автоматически. Она не выдаёт полномочия и не изменяет права. Разные роли одного раздела разрешает только администратор.','muted'));
   if(!settings){root.append(el('p','Нет действующей настройки кабинета.'));editor.replaceChildren(root);return}
   const routes=[['center.read','Основной дашборд'],['lc9.leadership.read','Контур управления'],['lc9.shift.read','Моя смена'],['mentoring.view','Инструкторы']];
   const statuses={configured:'Назначен администратором',automatic:'Автоматически по единственной роли',requires_admin:'Требуется выбор администратора',unavailable:'Назначенное полномочие больше не действует',none:'Нет назначенного кабинета'};
   for(const [route,title] of routes){
    const candidates=nav.contexts.filter(x=>x.actions.includes(route)),saved=settings.grants[route]||'',assigned=nav.dashboard_assignments[route];if(!candidates.length&&!saved)continue;
    const options=[['','Автоматически по назначенной роли'],...candidates.map(x=>[x.grant_id,x.label])],field=select('grant_id',title,options),sel=field.querySelector('select');sel.required=false;
    if(saved&&!candidates.some(x=>x.grant_id===saved))sel.append(new Option('Назначение недоступно',saved));sel.value=saved;
    const box=panel(title,el('p',statuses[assigned.status]+(assigned.grant_id?' · '+(candidates.find(x=>x.grant_id===assigned.grant_id)?.label||''):'') ));
    box.append(form([field,reason(),confirmField()],'Сохранить кабинет',async f=>{verified(f);await api('lc9/admin-dashboard-setting',{person_id:r.person_id,route,grant_id:value(f,'grant_id')||null,expected_revision:settings.rev,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Кабинет назначен');await dashboardSettingsPanel(r)}));root.append(box);
   }
   if(!root.querySelector('form'))root.append(el('p','Нет действующих ролевых кабинетов. Сначала назначьте полномочия.'));
   root.append(button('К карточке сотрудника',()=>details(r)));editor.replaceChildren(root);refresh();editor.scrollIntoView({block:'nearest'});
  };
  const details=r=>{
   if(!discard())return;
   const a=r.account,actions=el('div',undefined,'row');
   if(r.can_create)actions.append(button(titles.create,()=>act(r,'create'),'primary'));
   if(r.can_manage&&a){actions.append(button(a.state==='active'?titles.block:titles.unblock,()=>act(r,a.state==='active'?'block':'unblock')),button(titles.end_sessions,()=>act(r,'end_sessions')),button(titles.reset_password,()=>act(r,'reset_password')),button(titles.rename,()=>act(r,'rename')))}
   if(r.can_manage_dashboard)actions.append(button('Настроить кабинеты',()=>dashboardSettingsPanel(r)));
   const work=r.regime==='day_5_2'?'5/2 · без смены':r.regime==='shift'?(r.shift||'Смена не определена'):'Режим не подтверждён'+(r.shift?' · '+r.shift:'');
   const grants=d.grants.filter(g=>g.person_id===r.person_id);
   editor.replaceChildren(panel(r.display_name,table(['Поле','Значение'],[['Табельный номер',r.employee_code],['Подразделение',r.unit],['График',work],['Назначение',r.employment_active?'Действует':'Завершено или неоднозначно'],['Логин',a?.login||'—'],['Статус',accountState(r)]]),actions, ...(!r.can_manage&&!r.can_create?[el('p','Действия защищены: собственная учётная запись, привилегированные назначения или отсутствующее кадровое основание.','muted')]:[]),el('h3','Доступ'),table(['Роль','Область','Срок','Состояние'],grants.map(g=>[g.role,scopeText(g),g.valid_to||'Бессрочно',grantLabels[g.status]||g.status])),button('Перейти к доступу',openPage('lc9.access.manage'))));refresh();editor.scrollIntoView({block:'nearest'});
  };
  function draw(){
   const status=state.querySelector('select').value;
   const list=d.accounts.filter(r=>(status==='all'||(r.account?.state||'none')===status)&&match([r.display_name,r.employee_code,r.account?.login],q(query)));
   out.replaceChildren(table(['Сотрудник','Подразделение','Логин','Статус','Действие'],list.map(r=>[r.display_name+' · '+r.employee_code,r.unit,r.account?.login||'—',accountState(r),button('Карточка',()=>details(r))])));
  }
  query.querySelector('input').addEventListener('input',draw);state.querySelector('select').addEventListener('change',draw);draw();root.append(query,state,editor,out);return root;
 }
 // Native editor: publish only menu metadata of existing canonical roles.
 async function nativeMenus(d){
  let catalog=await api('lc9/native-menu'),mobile=false,drag=null;
  const root=el('div'),out=el('div'),actual=el('div');
  const picker=select('native_menu_code','Штатная роль',catalog.roles.map(r=>[r.code,r.title]));
  const label=k=>catalog.roles.flatMap(r=>r.scoped_entries||[]).find(x=>x.action===k)?.label||actionTitle(k)||k,placeNames={main:'В левом меню',more:'В «Ещё»',hidden:'Не показывать',auto:'Автоматически по области'};
  const preview=(items,phone,caption=label)=>{
   const n=el('div',undefined,'lc81-template-preview');n.dataset.preview=phone?'mobile':'desktop';n.style.maxWidth=phone?'320px':'100%';
   n.append(el('strong',phone?'Меню телефона':'Lean Center · ПК'));
   for(const g of new Set(items.filter(x=>x.place==='main').map(x=>x.group))){
    n.append(el('h3',g));
    for(const x of items.filter(x=>x.group===g&&x.place==='main')){const p=el('p',caption(x.action),'muted');p.dataset.action=x.action;n.append(p)}
   }
   const more=items.filter(x=>x.place==='more');if(more.length){n.append(el('h3','Ещё'));for(const x of more){const p=el('p',caption(x.action),'muted');p.dataset.action=x.action;n.append(p)}}
   const automatic=items.filter(x=>x.place==='auto');if(automatic.length){n.append(el('h3','Автоматически по области'));for(const x of automatic){const p=el('p',caption(x.action),'muted');p.dataset.automaticAction=x.action;n.append(p)}}
   return n;
  };
  function edit(code){
   const role=catalog.roles.find(x=>x.code===code);if(!role){out.replaceChildren();return}
   const menu=[...role.items.map(x=>({...x})),...(role.scoped_entries||[]).filter(x=>!role.items.some(y=>y.action===x.action)).map(({action,group,place})=>({action,group,place}))],rows=el('div'),visual=el('div'),marker=input('native_menu_order','Порядок','hidden',false),field=marker.querySelector('input');
   field.value=JSON.stringify(menu);
   const sync=()=>{field.value=JSON.stringify(menu);field.dispatchEvent(new Event('input',{bubbles:true}));refresh()};
   const move=(a,b)=>{if(a===null||a===b||b<0||b>=menu.length)return;menu.splice(b,0,menu.splice(a,1)[0]);draw();sync()};
   const draw=()=>{
    rows.replaceChildren();
    for(const [i,x] of menu.entries()){
     const row=el('div',undefined,'lc81-menu-editor-row'),handle=el('span','⠿');row.dataset.action=x.action;handle.draggable=true;handle.setAttribute('aria-label','Перетащить '+label(x.action));
     handle.addEventListener('dragstart',e=>{drag=i;e.dataTransfer.setData('text/plain',String(i));e.dataTransfer.effectAllowed='move'});
     row.addEventListener('dragover',e=>{if(drag!==null)e.preventDefault()});row.addEventListener('drop',e=>{e.preventDefault();move(drag,i);drag=null});handle.addEventListener('dragend',()=>{drag=null});
     const group=select('group_'+i,'Группа',catalog.groups.map(k=>[k,k])),place=select('place_'+i,'Видимость',Object.entries(placeNames).filter(([k])=>k!=='auto'||role.scoped_entries?.some(v=>v.action===x.action))),g=group.querySelector('select'),p=place.querySelector('select');
     g.value=x.group;p.value=x.place;if(x.action==='lc9.access.manage')p.disabled=true;
     g.addEventListener('change',()=>{x.group=g.value;draw();sync()});p.addEventListener('change',()=>{x.place=p.value;draw();sync()});
     const up=button('Выше',()=>move(i,i-1)),down=button('Ниже',()=>move(i,i+1));up.disabled=i===0;down.disabled=i===menu.length-1;
     row.append(handle,el('strong',label(x.action)),group,place,up,down);rows.append(row);
    }
    visual.replaceChildren(preview(menu,mobile));
   };
   const update=async packet=>{
    const v=await api('lc9/native-menu',packet);
    catalog.roles=catalog.roles.map(r=>r.code===code?{...r,...v}:r);note('Версия меню опубликована; права не изменены');edit(code);
   };
   const base=()=>({code,expected_version:role.version});
   const f=form([marker,rows,reason(),confirmField()],'Опубликовать меню',async f=>{
    verified(f);await update({...base(),items:menu,restore_version:null,note:value(f,'note'),confirmed:true});f.lcResetForm?.();
   });
   const restore=el('div');
   const history=panel('История меню',table(['Версия','Дата','Основание','Действие'],[{version:0,note:'Штатная раскладка',changed_at:null},...role.history].map(v=>[v.version,v.changed_at||'—',v.note,v.version===role.version?'Действует':button('Вернуть версию '+v.version,()=>{
    if(!discard())return;
    dialog(restore,'Восстановление версии '+v.version,role.title,[],'Опубликовать восстановление',async rf=>{verified(rf);await update({...base(),items:null,restore_version:v.version,note:value(rf,'note'),confirmed:true});rf.lcResetForm?.()});
   })])),restore);
   const modes=el('div',undefined,'row');modes.append(button('ПК',()=>{mobile=false;visual.replaceChildren(preview(menu,mobile))}),button('Телефон',()=>{mobile=true;visual.replaceChildren(preview(menu,mobile))}));
   const split=el('div',undefined,'lc81-template-layout');split.append(f,panel('Предпросмотр штатной раскладки',modes,visual,el('p','Это настройки профиля. Автоматический режим узких разделов сохраняет штатное размещение с учётом действующей области и видимых общих входов. В старой явно опубликованной версии новые поля добавляются скрытыми. Фактическое меню сотрудника проверяется отдельно. Права не меняются.','muted')));
   out.replaceChildren(panel(role.title+' · версия '+role.version,split,history));draw();f.lcResetForm?.();refresh();
  }
  const who=select('person_id','Сотрудник',[['','— Выберите —'],...d.accounts.filter(x=>x.account?.state==='active').map(x=>[x.person_id,x.display_name+' · '+x.employee_code])]);
  const inspect=form([who],'Проверить фактическое меню',async f=>{
   const r=await api('admin/lc9-effective-access?person_id='+encodeURIComponent(value(f,'person_id')));
   const available=new Set(r.workspace_actions),layout=new Map([...(r.navigation?.menu||[]),...(r.menu||[])].filter(x=>available.has(x.action)).map(x=>[x.action,x]));
   const complete=r.navigation?.menu?.length>0;
   const entries=[...layout.values(),...r.workspace_actions.filter(a=>!layout.has(a)).map(action=>({action,group:'Прочие разрешённые разделы',place:'main'}))];
   actual.replaceChildren(panel('Фактическое меню сотрудника',el('p',r.account?.login||'Нет действующего входа'),el('p',r.navigation?.start?'Старт: '+label(r.navigation.start):'Нет стартового раздела'),...(complete?[]:[el('p','Для нештатных сочетаний показан список доступных маршрутов, а не точная группировка.','muted')]),preview(entries,false,k=>r.navigation?.scoped_views?.find(v=>v.action===k)?.label||label(k)),preview(entries,true,k=>r.navigation?.scoped_views?.find(v=>v.action===k)?.label||label(k)),el('p','Скрытие пункта не отзывает серверный доступ.','muted'),table(['Роль','Область','Состояние'],r.grants.map(g=>[g.role,scopeText(g),grantLabels[g.status]||g.status]))));f.lcResetForm?.();refresh();
  });
  root.append(panel('Настройка штатных меню',el('p','Порядок, группы и видимость существующих основных разделов. Публикация не изменяет политики, выдачу доступа и области. Раздел «Доступ» администратора нельзя скрыть.','muted'),picker,button('Открыть меню',()=>{if(discard())edit(picker.querySelector('select').value)}),out),panel('Проверка фактического меню',inspect,actual));
  return root;
 }
 async function access(focusGrantId=null){
  const d=await api('lc9/admin-console'),root=el('div'),nav=el('div',undefined,'row'),body=el('div'),editor=el('div');
  async function show(tab){
   if(!discard())return;
   if(tab==='requests'){body.replaceChildren(await accessRequestUI.screen(true));return}
   if(tab==='native-menu'){body.replaceChildren(await nativeMenus(d));return}
   if(tab==='templates'){body.replaceChildren(panel('Шаблоны ролей',el('p','Действующие версии и рекомендуемые области. Публикация шаблонов и привилегированных политик пока выполняется защищённым системным администратором.','muted'),table(['Название','Вид','Права','Меню','Области','Разрешения'],d.templates.map(t=>[t.name,t.kind==='preset'?'Штатный':'Копия',t.kind==='preset'?t.status:t.rights?'v'+t.rights:'Черновик',t.menu?'v'+t.menu:'По умолчанию',t.scopes.join(', '),(t.permissions||[]).join('; ')])),...(d.can_edit_templates?[button('Конструктор шаблонов',openPage('admin.roles'))]:[])));return}
   const query=search('grant_search','Сотрудник, роль, область'),state=select('grant_state','Состояние',[['effective','Действующие'],['all','Все'],...Object.entries(grantLabels).filter(([k])=>k!=='effective')]),out=el('div');
   function draw(){
    const st=state.querySelector('select').value;
    const grants=d.grants.filter(g=>(!focusGrantId||g.id===focusGrantId)&&(st==='all'||g.status===st)&&match([g.person_name,g.employee_code,g.role,g.unit],q(query)));
    out.replaceChildren(table(['Сотрудник','Роль','Область','Срок','Версия','Состояние','Действие'],grants.map(g=>{const name=el('span',g.person_name+' · '+g.employee_code);name.dataset.adminGrantId=g.id;return [name,g.role,scopeText(g),g.valid_from+' — '+(g.valid_to||'Бессрочно'),g.policy_revision,grantLabels[g.status]||g.status,g.can_revoke?button('Отозвать',()=>dialog(editor,'Отзыв доступа',g.person_name+' · '+g.role+' · '+scopeText(g),[],'Отозвать доступ',async f=>{await api('lc9/admin-revoke',{grant_id:g.id,expected_policy_revision:g.policy_revision,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Доступ отозван');await render()})):'—']})));
   }
   const clear=button('Показать все полномочия',()=>{focusGrantId=null;clear.hidden=true;draw()});clear.hidden=!focusGrantId;if(focusGrantId)state.querySelector('select').value='all';
   query.querySelector('input').addEventListener('input',draw);state.querySelector('select').addEventListener('change',draw);draw();body.replaceChildren(panel('Активный доступ и история',clear,query,state,editor,out));
  }
  nav.append(button('Запросы',()=>show('requests')),button('Активный доступ',()=>show('grants')),button('Шаблоны ролей',()=>show('templates')),...(d.can_edit_native_menus?[button('Настройка штатных меню',()=>show('native-menu'))]:[]));
  root.append(nav,body);await show(focusGrantId?'grants':'requests');return root;
 }
 async function integrations(focusJobId=null){
  const d=await api('lc9/admin-integrations'),root=el('div'),editor=el('div');
  const ai=panel('ИИ',el('p','Переключатели независимы. Внешний запрос блокируется на сервере; локальные рекомендации и ручное редактирование сохраняются. Настройки размещения имеют приоритет.','muted'));
  for(const [key,title] of [['center','Помощник портала'],['editor','ИИ конструктора СОП/ФРВ']]){
   const v=d.ai[key],r=panel(title,el('p',v.effective?'Включён':!v.configured?'Отключён настройкой размещения':'Отключён администратором'));
   if(v.configured)r.append(button(v.enabled?'Отключить':'Включить',()=>dialog(editor,title,v.enabled?'Новые внешние запросы будут заблокированы':'Разрешить при действующих настройках размещения и правах',[],v.enabled?'Отключить ИИ':'Включить ИИ',async f=>{await api('lc9/admin-ai',{channel:key,expected_revision:v.rev,enabled:!v.enabled,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Настройка сохранена');await render()})));
   ai.append(r);
  }
  const counts=v=>table(['Состояние','Количество'],Object.entries(v||{}));
  const p=d.email.policy,mail=panel('Почта',el('p',p.enabled?'Рассылка разрешена':p.configured?'Рассылка выключена':'SMTP-профиль не подтверждён'),el('p','Секреты и содержимое писем не отображаются. Адреса, SMTP-профиль и категории сохраняются по прежней утверждённой политике. Повтор возможен только для временной ошибки существующего задания.','muted'));
  if(p.configured)mail.append(button(p.enabled?'Отключить рассылку':'Разрешить рассылку',()=>dialog(editor,'Рабочая рассылка',p.enabled?'Отключить новые рабочие письма':'Разрешить рабочие письма по существующим настройкам',[],p.enabled?'Отключить почту':'Разрешить почту',async f=>{await api('lc9/admin-email-switch',{expected_revision:p.rev,enabled:!p.enabled,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Политика почты сохранена');await render()})));
  mail.append(counts(d.email.counts),table(['Сотрудник','Дата','Категория','Состояние','Попытки','Результат','Действие'],d.email.journal.filter(j=>!focusJobId||j.id===focusJobId).map(j=>{const name=el('span',j.person);name.dataset.adminJobId=j.id;return [name,j.created_at,j.category,j.state,j.attempts,j.last_code||'—',j.can_retry?button('Повторить',()=>dialog(editor,'Повтор доставки',j.person+' · попыток '+j.attempts+' · '+j.last_code,[],'Подтвердить повтор',async f=>{await api('lc9/admin-email-retry',{id:j.id,expected_attempts:j.attempts,expected_next_attempt_at:j.next_attempt_at,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Существующее задание поставлено на ближайшую проверку');await render()})):'—']})));
  if(focusJobId)mail.prepend(button('Весь журнал почты',async()=>{if(discard()){const next=await integrations();root.replaceChildren(next);refresh()}}));
  const notifications=panel('Уведомления',el('p',d.notifications.enabled&&!d.notifications.worker_disabled?'Обработчик включён':'Обработчик отключён'),el('p','Последнее завершение: '+dateText(d.notifications.last_finished)),counts(d.notifications.counts),el('h3','Web Push'),el('p',d.notifications.push.enabled?'Включён':'Отключён'),counts(d.notifications.push.counts));
  if(focusJobId)root.append(mail,editor,ai,notifications);else root.append(ai,editor,mail,notifications);return root;
 }
 async function journal(){
  const d=await api('lc9/admin-journal'),root=panel('Журнал администрирования',el('p','До 1000 последних административных событий. Для прежних записей без структурированных данных показан доступный факт и основание. Секреты, токены и рабочие записи не включаются.','muted')),out=el('div');
  const who=search('journal_person','Сотрудник'),actor=search('journal_actor','Инициатор'),action=search('journal_action','Действие'),unit=search('journal_unit','Подразделение'),from=input('journal_from','С','date',false),to=input('journal_to','По','date',false);
  const fields=[who,actor,action,unit,from,to],filters=el('div',undefined,'lc9-journal-filters'),pageSize=50;let offset=0;
  function draw(){
   const a=from.querySelector('input').value,b=to.querySelector('input').value;
   if(a&&b&&a>b){out.replaceChildren(el('p','Начало периода не может быть позже окончания.','lc81-notice'));return}
   const records=d.filter(r=>match([r.person],q(who))&&match([r.actor],q(actor))&&match([r.action],q(action))&&match([r.unit],q(unit))&&(!a||r.changed_at.slice(0,10)>=a)&&(!b||r.changed_at.slice(0,10)<=b));
   offset=Math.min(offset,Math.max(0,Math.floor((records.length-1)/pageSize)*pageSize));
   const count=el('p','Найдено: '+records.length+' из '+d.length+' доступных событий.','muted');count.dataset.journalCount=String(records.length);
   const pager=el('div',undefined,'row');if(records.length>pageSize){const prev=button('← Назад',()=>{offset-=pageSize;draw()}),next=button('Далее →',()=>{offset+=pageSize;draw()});prev.disabled=offset===0;next.disabled=offset+pageSize>=records.length;pager.append(prev,el('span',(offset+1)+'–'+Math.min(offset+pageSize,records.length)+' из '+records.length),next)}
   const structured=v=>{if(!v)return '—';const details=el('details');details.append(el('summary','Смотреть значения'),el('pre',JSON.stringify(v,null,2)));return details};
   out.replaceChildren(count,records.length?table(['Дата','Инициатор','Сотрудник','Область','Действие','Было','Стало','Основание'],records.slice(offset,offset+pageSize).map(r=>[r.changed_at,r.actor,r.person||'—',r.unit||'—',r.action,structured(r.before),structured(r.after),r.note||'—'])):el('p','Нет событий среди доступных записей по заданному фильтру.','muted'),pager);
  }
  for(const f of fields)f.querySelector('input').addEventListener('input',()=>{offset=0;draw()});
  filters.append(...fields,button('Сбросить фильтры',()=>{for(const f of fields)f.querySelector('input').value='';offset=0;draw()}));root.append(filters,out);draw();return root;
 }
 return {overview,accounts,access,integrations,journal};
}
