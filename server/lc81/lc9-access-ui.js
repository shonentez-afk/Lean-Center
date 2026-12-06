// Separate request and approval screens. All options come from a scoped
// server projection. No client-side role name authorizes an operation.
export function createAccessRequestUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh,render,displayIssued,canIssueSecret,actionLabels}){
 const statuses={pending:'На рассмотрении',approved:'Подтверждён',rejected:'Отклонён',cancelled:'Отменён'};
 const scopeLabels={self:'Только собственные записи',assigned:'Только назначенные записи',unit_tree:'Подразделение и его дочерние',shift:'Точная смена'};
 const selectField=(name,label,opts)=>select(name,label,[['','— Выберите —'],...opts]);
 function fill(s,opts,chosen=''){
  s.replaceChildren();for(const [id,title] of [['','— Выберите —'],...opts]){const n=el('option',title);n.value=id;s.append(n)}
  s.value=opts.some(([id])=>id===chosen)?chosen:'';
 }
 const reason=(key='reason',label='Основание')=>{const x=input(key,label);x.querySelector('input').maxLength=500;return x};
 async function screen(manage=false,personId=null,refreshScreen=render,focusId=null){
  const d=await api('lc9/access-requests?mode='+(manage?'manage':'own'));
  const root=el('div'),editor=el('div'),out=el('div');
  // The exact focus is applied to the already authorized server projection.
  // No separate lookup, permission or operation is introduced.
  let focused=manage?focusId:null;
  const state=select('request_status','Состояние',[['pending','На рассмотрении'],['all','Все'],['approved','Подтверждённые'],['rejected','Отклонённые'],['cancelled','Отменённые']]);
  const query=input('request_search','Поиск по сотруднику, табельному, роли','search',false);
  function close(){editor.replaceChildren();refresh()}
  const save=async(f,msg)=>{const r=await api('lc9/access-request/change',f);close();if(r.issued_password)displayIssued(r);note(msg);await refreshScreen()};
  function decision(r,command){
   if(!discard())return;
   const create=command==='create_account';
   const titles={approve:'Подтвердить доступ',reject:'Отклонить запрос',cancel:'Отменить запрос',create_account:'Создать учётную запись'};
   const fields=[...(create?[input('login','Логин или рабочая почта')]:[]),reason('note','Основание решения'),check('confirmed','Подтверждаю действие')];
   const f=form(fields,titles[command],async f=>{
    if(!f.elements.confirmed.checked)throw Error('Подтвердите действие');
    if(create&&!canIssueSecret())throw Error('Сначала сохраните ранее выданный пароль');
    await save({id:r.id,expected_revision:r.rev,command,note:value(f,'note'),...(create?{login:value(f,'login')}:{} )},create?'Учётная запись создана. Доступ подтверждается отдельно.':titles[command]+' · сохранено');
   });
   f.append(button('Назад',()=>{if(discard())close()}));
   editor.replaceChildren(panel(titles[command],el('p',r.person_name+' · '+r.role+' · '+scopeLabels[r.scope.kind]+' · '+(r.scope.kind==='unit_tree'?(r.scope_unit||r.unit)+(r.scope.unit_id&&r.scope_unit!==r.unit?' · дополнительная область':'')+' · ':r.scope.kind==='shift'?r.unit+' · '+(r.scope_shift||'Смена')+(r.scope_basis==='substitute'?' · замещение':' · своя смена')+' · ':'')+'до '+r.valid_to),el('p',create?'Создаётся только вход для существующей карточки. Пароль показывается один раз.':'Система повторно проверит исходный запрос, роль, область, срок и текущие полномочия. Доступ начинает действовать в день подтверждения.','muted'),f));refresh();
  }
  function draw(){
   const q=query.querySelector('input').value.trim().toLocaleLowerCase('ru-RU'),s=state.querySelector('select').value;
   const list=d.items.filter(r=>(!focused||r.id===focused)&&(s==='all'||r.state===s)&&(!q||[r.person_name,r.employee_code,r.role,r.unit,r.scope_unit].some(v=>String(v??'').toLocaleLowerCase('ru-RU').includes(q))));
   out.replaceChildren(list.length?table(['Сотрудник','Подразделение / смена','Роль и область','Дата запроса / до','Основание','Состояние',...(manage?['Инициатор','Учётная запись']:[]),'Действия'],list.map(r=>{
    const actions=el('div',undefined,'row');
    if(manage&&r.can_decide){
     if(!r.account)actions.append(button('Создать учётную запись',()=>decision(r,'create_account')));
     if(r.account?.state==='active')actions.append(button('Подтвердить доступ',()=>decision(r,'approve'),'primary'));
     actions.append(button('Отклонить',()=>decision(r,'reject')));
    }else if(!manage&&r.can_cancel)actions.append(button('Отменить',()=>decision(r,'cancel')));
    const personLabel=el('span',r.person_name+' · '+r.employee_code);personLabel.dataset.adminRequestId=r.id;
    return [personLabel,r.unit+(r.shift?' · '+r.shift:' · без указанной смены'),r.role+' · '+scopeLabels[r.scope.kind]+(r.scope_unit?' · '+r.scope_unit:'')+(r.scope_shift?' · '+r.scope_shift+(r.scope_basis==='substitute'?' · замещение':' · своя смена'):'')+' · v'+r.policy_revision,r.requested_on+' — '+r.valid_to,r.reason,statuses[r.state]+(r.decision_note?' · '+r.decision_note:''),...(manage?[r.requester,r.account?r.account.login+' · '+(r.account.state==='active'?'Активна':'Заблокирована'):'Нет учётной записи']:[]),actions.childElementCount?actions:'—'];
   })):el('p','Нет записей в выбранном состоянии.','muted'));
  }
  if(!manage){
   const person=selectField('person_id','Сотрудник',d.people.map(p=>[p.id,p.display_name+' · '+p.employee_code+' · '+p.unit])),role=selectField('role_id','Роль',d.roles.map(r=>[r.id,r.name])),scope=selectField('scope','Область',[]),area=selectField('scope_unit_id','Подразделение полномочия',[]),shift=selectField('shift_id','Назначенная смена',[]),until=input('valid_to','До (включительно)','date'),summary=el('p',undefined,'muted');
   const p=person.querySelector('select'),r=role.querySelector('select'),s=scope.querySelector('select'),ar=area.querySelector('select'),sh=shift.querySelector('select'),day=until.querySelector('input');
   p.value=d.people.some(x=>x.id===personId)?personId:'';day.min=d.day;
   const sync=()=>{
    const x=d.people.find(x=>x.id===p.value),y=d.roles.find(x=>x.id===r.value);
    const old=s.value,allowed=(y?.scopes||[]).filter(k=>(k!=='shift'||x?.shift_choices?.length)&&(!y?.leadership_branch||x?.branch===y.leadership_branch));fill(s,allowed.map(k=>[k,k==='unit_tree'?scopeLabels[k]+' · '+(x?.unit||'выберите сотрудника'):scopeLabels[k]]),old);
    if(!s.value&&allowed.length===1)s.value=allowed[0];
    area.hidden=!(x&&y?.additional_unit_scope&&s.value==='unit_tree');ar.disabled=area.hidden;ar.required=!area.hidden;
    const areaChoices=area.hidden?[]:[{id:x.unit_id,name:x.unit+' · кадровое подразделение'},...(x.area_choices||[])];
    fill(ar,areaChoices.map(c=>[c.id,c.name]),ar.value);if(!area.hidden&&!ar.value)ar.value=x.unit_id;
    const choices=s.value==='shift'?x?.shift_choices||[]:[];shift.hidden=s.value!=='shift';sh.disabled=shift.hidden;sh.required=!shift.hidden;
    fill(sh,choices.map(c=>[c.shift_id,c.local_code+' · '+c.name+(c.kind==='substitute'?' · замещение':' · своя смена')]),sh.value);
    if(!sh.value&&choices.length===1)sh.value=choices[0].shift_id;
    const selected=choices.find(c=>c.shift_id===sh.value);
    day.max=selected?.valid_to||x?.valid_to||'';
    summary.textContent=x&&y&&y.leadership_branch&&x.branch!==y.leadership_branch?'Для этой роли требуется явно классифицированная '+(y.leadership_branch==='production'?'производственная':'коммерческая')+' ветка сотрудника.':x&&y?x.display_name+' · '+x.unit+' · '+(x.shift||'без указанной смены')+' · '+y.name+' · '+(scopeLabels[s.value]||'выберите область')+(!area.hidden?' · '+(areaChoices.find(c=>c.id===ar.value)?.name||'выберите подразделение'):'')+(selected?' · '+selected.name+' · '+(selected.kind==='substitute'?'замещение':'своя смена'):'')+' · '+y.permissions.map(k=>actionLabels[k]||k).join('; '):'Выберите сотрудника и роль для просмотра полномочий.';
   };
   for(const n of [p,r,s,ar,sh])n.addEventListener('change',sync);sync();
   const f=form([person,role,scope,area,shift,until,reason(),summary,check('confirmed','Подтверждаю сотрудника, роль, область и срок')],'Отправить запрос',async f=>{
    if(!f.elements.confirmed.checked)throw Error('Подтвердите запрос');
    const x=d.people.find(x=>x.id===p.value),y=d.roles.find(x=>x.id===r.value);if(!x||!y)throw Error('Выберите сотрудника и роль');
    await api('lc9/access-request',{person_id:x.id,employment_id:x.employment_id,role_id:y.id,expected_policy_revision:y.policy_revision,scope:s.value==='unit_tree'?{kind:'unit_tree',unit_id:area.hidden?x.unit_id:ar.value}:s.value==='shift'?{kind:'shift',unit_id:x.unit_id,shift_id:sh.value}:{kind:s.value},valid_to:value(f,'valid_to'),reason:value(f,'reason')});
    f.lcResetForm?.();note('Запрос зарегистрирован. Права пока не выданы.');await refreshScreen();
   });
   root.append(panel('Запросить доступ',el('p','Запрос не создаёт роль, учётную запись или доступ. Доступны разрешённые личные, справочные и штатные рабочие профили TWI, а также точная смена с подтверждённым основанием. Замещение требует отдельного запроса и срока.','muted'),f));
  }
  if(focused)state.querySelector('select').value='all';
  const clearFocus=button('Показать все запросы',()=>{focused=null;clearFocus.hidden=true;draw()});clearFocus.hidden=!focused;
  state.querySelector('select').addEventListener('change',draw);query.querySelector('input').addEventListener('input',draw);
  root.append(panel(manage?'Запросы на доступ':'Мои запросы',el('p',manage?'Учётная запись и выдача полномочия — два разных действия. Привилегированные и финансовые назначения не выдаются этой очередью.':'Отображаются ваши запросы на сотрудников в действующей области.','muted'),clearFocus,state,query,editor,out));draw();return root;
 }
 return {screen};
}
