// LC9 administrative console. Existing protected API remains the authority.
export function createAdminConsoleUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh,render,displayIssued,canIssueSecret,accessRequestUI,openPage,grantLabels}){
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
  const [d,i]=await Promise.all([api('lc9/admin-console'),api('lc9/admin-integrations')]);
  const active=d.accounts.filter(x=>x.account?.state==='active').length;
  return panel('Готовность и текущие задачи',table(['Проверка','Состояние'],[
   ['Предприятие',d.site?.name||'Не настроено'],['Часовой пояс',d.clock.configured?d.clock.zone:'Требуется настройка системным администратором'],['Сотрудники с кадровым основанием',d.accounts.length],['Активные учётные записи',active],['Доступы к подтверждению',d.pending],['Истекают в течение 30 дней',d.expiring],['Ошибки доставки почты',(i.email.counts.failed||0)+(i.email.counts.uncertain||0)],['ИИ помощника / конструктора',[i.ai.center.effective,i.ai.editor.effective].map(x=>x?'Включён':'Отключён').join(' / ')]
  ]),el('p','Рабочие данные и кадровые справочники не редактируются здесь.','muted'),button('Учётные записи',openPage('lc9.admin.accounts')),button('Доступ',openPage('lc9.access.manage')),button('Интеграции',openPage('lc9.admin.integrations')));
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
  const details=r=>{
   if(!discard())return;
   const a=r.account,actions=el('div',undefined,'row');
   if(r.can_create)actions.append(button(titles.create,()=>act(r,'create'),'primary'));
   if(r.can_manage&&a){actions.append(button(a.state==='active'?titles.block:titles.unblock,()=>act(r,a.state==='active'?'block':'unblock')),button(titles.end_sessions,()=>act(r,'end_sessions')),button(titles.reset_password,()=>act(r,'reset_password')),button(titles.rename,()=>act(r,'rename')))}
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
 async function access(){
  const d=await api('lc9/admin-console'),root=el('div'),nav=el('div',undefined,'row'),body=el('div'),editor=el('div');
  async function show(tab){
   if(!discard())return;
   if(tab==='requests'){body.replaceChildren(await accessRequestUI.screen(true));return}
   if(tab==='templates'){body.replaceChildren(panel('Шаблоны ролей',el('p','Действующие версии и рекомендуемые области. Публикация шаблонов и привилегированных политик пока выполняется защищённым системным администратором.','muted'),table(['Название','Вид','Права','Меню','Области','Разрешения'],d.templates.map(t=>[t.name,t.kind==='preset'?'Штатный':'Копия',t.kind==='preset'?t.status:t.rights?'v'+t.rights:'Черновик',t.menu?'v'+t.menu:'По умолчанию',t.scopes.join(', '),(t.permissions||[]).join('; ')])),...(d.can_edit_templates?[button('Конструктор шаблонов',openPage('admin.roles'))]:[])));return}
   const query=search('grant_search','Сотрудник, роль, область'),state=select('grant_state','Состояние',[['effective','Действующие'],['all','Все'],...Object.entries(grantLabels).filter(([k])=>k!=='effective')]),out=el('div');
   function draw(){
    const st=state.querySelector('select').value;
    const grants=d.grants.filter(g=>(st==='all'||g.status===st)&&match([g.person_name,g.employee_code,g.role,g.unit],q(query)));
    out.replaceChildren(table(['Сотрудник','Роль','Область','Срок','Версия','Состояние','Действие'],grants.map(g=>[g.person_name+' · '+g.employee_code,g.role,scopeText(g),g.valid_from+' — '+(g.valid_to||'Бессрочно'),g.policy_revision,grantLabels[g.status]||g.status,g.can_revoke?button('Отозвать',()=>dialog(editor,'Отзыв доступа',g.person_name+' · '+g.role+' · '+scopeText(g),[],'Отозвать доступ',async f=>{await api('lc9/admin-revoke',{grant_id:g.id,expected_policy_revision:g.policy_revision,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Доступ отозван');await render()})):'—'])));
   }
   query.querySelector('input').addEventListener('input',draw);state.querySelector('select').addEventListener('change',draw);draw();body.replaceChildren(panel('Активный доступ и история',query,state,editor,out));
  }
  nav.append(button('Запросы',()=>show('requests')),button('Активный доступ',()=>show('grants')),button('Шаблоны ролей',()=>show('templates')));
  root.append(nav,body);await show('requests');return root;
 }
 async function integrations(){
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
  mail.append(counts(d.email.counts),table(['Сотрудник','Дата','Категория','Состояние','Попытки','Результат','Действие'],d.email.journal.map(j=>[j.person,j.created_at,j.category,j.state,j.attempts,j.last_code||'—',j.can_retry?button('Повторить',()=>dialog(editor,'Повтор доставки',j.person+' · попыток '+j.attempts+' · '+j.last_code,[],'Подтвердить повтор',async f=>{await api('lc9/admin-email-retry',{id:j.id,expected_attempts:j.attempts,expected_next_attempt_at:j.next_attempt_at,note:value(f,'note'),confirmed:true});f.lcResetForm?.();note('Существующее задание поставлено на ближайшую проверку');await render()})):'—'])));
  const notifications=panel('Уведомления',el('p',d.notifications.enabled&&!d.notifications.worker_disabled?'Обработчик включён':'Обработчик отключён'),el('p','Последнее завершение: '+dateText(d.notifications.last_finished)),counts(d.notifications.counts),el('h3','Web Push'),el('p',d.notifications.push.enabled?'Включён':'Отключён'),counts(d.notifications.push.counts));
  root.append(ai,editor,mail,notifications);return root;
 }
 async function journal(){
  const d=await api('lc9/admin-journal'),root=panel('Журнал администрирования',el('p','До 1000 последних административных событий. Для прежних записей без структурированных данных показан доступный факт и основание. Секреты, токены и рабочие записи не включаются.','muted')),out=el('div');
  const who=search('journal_person','Сотрудник'),actor=search('journal_actor','Инициатор'),action=search('journal_action','Действие'),unit=search('journal_unit','Подразделение'),from=input('journal_from','С','date',false),to=input('journal_to','По','date',false);
  function draw(){
   const a=from.querySelector('input').value,b=to.querySelector('input').value;
   out.replaceChildren(table(['Дата','Инициатор','Сотрудник','Область','Действие','Было','Стало','Основание'],d.filter(r=>match([r.person],q(who))&&match([r.actor],q(actor))&&match([r.action],q(action))&&match([r.unit],q(unit))&&(!a||r.changed_at.slice(0,10)>=a)&&(!b||r.changed_at.slice(0,10)<=b)).map(r=>[r.changed_at,r.actor,r.person||'—',r.unit||'—',r.action,r.before?JSON.stringify(r.before):'—',r.after?JSON.stringify(r.after):'—',r.note||'—'])));
  }
  for(const f of [who,actor,action,unit,from,to])f.querySelector('input').addEventListener('input',draw);root.append(who,actor,action,unit,from,to,out);draw();return root;
 }
 return {overview,accounts,access,integrations,journal};
}
