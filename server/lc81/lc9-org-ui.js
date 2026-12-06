// LC9.1C: transitional organisation editor inside existing directories.
// All records and writes come from the protected organisation API.
export function createOrganisationUI({api,button,panel,table,el,input,select,form,value,note,discard,refresh}){
 const branchLabels={production:'Производство',commercial:'Коммерческая служба',shared:'Общая служба'};
 const regimeLabels={shift:'Сменный график',day_5_2:'График 5/2 · без смены',unconfirmed:'Не подтверждён'};
 const kindLabels={direct:'Непосредственный руководитель',substitute:'Замещение'};
 const tabs=[['branches','Ветки'],['shifts','Смены'],['regimes','Графики'],['places','Рабочие места'],['reporting','Руководители и замещения'],['history','История']];
 const end=r=>r.valid_to||'9999-12-31';
 const status=(r,day)=>r.effective_empty?'Не вступило в силу · кадровое назначение завершено':(r.effective_from||r.valid_from)>day?'Запланировано':(Object.hasOwn(r,'effective_to')?r.effective_to||'9999-12-31':end(r))<day?'Завершено':'Действует';
 const field=(name,label,opts,chosen='')=>{const f=select(name,label,[['','— Выберите —'],...opts]),s=f.querySelector('select');s.value=opts.some(([id])=>id===chosen)?chosen:'';return f};
 const date=(name,label,day='',required=true)=>{const f=input(name,label,'date',required);f.querySelector('input').value=day;return f};
 const val=(f,name)=>value(f,name);
 const reason=()=>{const f=input('note','Основание');f.querySelector('input').maxLength=500;return f};
 const period=(day)=>[date('valid_from','Действует с',day),date('valid_to','По (включительно)','',false)];
 const readPeriod=f=>({valid_from:val(f,'valid_from'),valid_to:val(f,'valid_to')||null});
 const byId=(a,id)=>a.find(x=>x.id===id);
 const option=(s,items,chosen='')=>{
  s.replaceChildren();for(const [id,title] of [['','— Выберите —'],...items]){const o=el('option',title);o.value=id;s.append(o)}
  s.value=items.some(([id])=>id===chosen)?chosen:'';
 };
 async function open(host,context={}){
  if(!discard())return;
  const route=context.personnel?'lc9/personnel-links':'admin/lc9-organisation';
  let active=context.tab||'branches',data=await api(route);
  const visibleTabs=data.mode==='reference'?tabs.filter(([k])=>['branches','shifts','history'].includes(k)):data.mode==='shift'?tabs.filter(([k])=>['places','history'].includes(k)):data.mode==='personnel'?tabs.filter(([k])=>['regimes','reporting','history',...(data.can_place?['places']:[])].includes(k)):tabs;
  if(!visibleTabs.some(([k])=>k===active))active=visibleTabs[0][0];
  let unit=context.unit_id||'',person=context.person_id||'',recordFocus=context.record_id||'';
  const root=panel('Организационные связи',el('p','Рабочие назначения и справочные связи с датами действия. Они не создают учётную запись, право доступа, оценку или подпись.','muted'));
  root.dataset.lc9Organisation='1';
  const nav=el('div',undefined,'row'),filters=el('div',undefined,'row'),body=el('div'),editor=el('div');
  const units=()=>data.units.map(x=>[x.id,x.code+' · '+x.name]);
  const people=()=>data.people.map(x=>[x.id,x.display_name+' · '+x.employee_code]);
  const unitFilter=field('filter_unit','Подразделение',units(),unit),personFilter=field('filter_person','Сотрудник',people(),person);
  for(const [f,label] of [[unitFilter,'Все подразделения'],[personFilter,'Все сотрудники']]){const s=f.querySelector('select');s.required=false;s.options[0].textContent=label}
  filters.append(unitFilter);if(data.mode!=='reference')filters.append(personFilter);
  const name=id=>byId(data.units,id)?.name||'Архивное подразделение';
  const emp=id=>byId(data.employment,id);
  const employee=id=>byId(data.people,id)?.display_name||'Архивная запись';
  const empLabel=e=>employee(e.person_id)+' · '+name(e.unit_id)+' · с '+e.valid_from+(e.valid_to?' по '+e.valid_to:'');
  const empOptions=(filter=()=>true)=>data.employment.filter(e=>byId(data.people,e.person_id)&&filter(e)).map(e=>[e.id,empLabel(e)]);
  const scopeEmp=e=>!!e&&(!unit||e.unit_id===unit)&&(!person||e.person_id===person);
  const scopeUnit=id=>!unit||id===unit;
  const defaultEmp=()=>data.employment.find(e=>scopeEmp(e)&&person&&status(e,data.day)==='Действует')?.id||'';
  const defaultUnit=()=>unit||data.employment.find(e=>person&&e.person_id===person&&status(e,data.day)==='Действует')?.unit_id||'';
  const currentEmpField=(key,label)=>field(key,label,empOptions(scopeEmp),defaultEmp());
  const closeEditor=()=>{editor.replaceChildren();refresh()};
  async function save(payload){
   await api(route,payload);
   data=await api(route);closeEditor();draw();note('Организационная связь сохранена');
  }
  function showForm(title,fields,submit){
   if(!discard())return;
   const f=form(fields,'Сохранить',async f=>save(submit(f)));
   f.append(button('Отмена',()=>{if(discard())closeEditor()}));
   editor.replaceChildren(panel(title,f));refresh();
  }
  const action=(command,fields,title)=>button(title,()=>showForm(title,fields(),f=>({command,...readFields(f),note:val(f,'note')})),'primary');
  function readFields(f){
   const o={};for(const x of f.querySelectorAll('input[name],select[name]'))if(x.name!=='note')o[x.name]=x.value;
   if(Object.hasOwn(o,'valid_to'))o.valid_to=o.valid_to||null;
   return o;
  }
  function closeButton(kind,r){
   if(r.effective_empty||r.effective_to&&r.effective_to<=data.day||end(r)<=data.day)return '—';
   const day=r.valid_from>data.day?r.valid_from:data.day;
   return button('Завершить',()=>showForm('Завершение связи',[date('valid_to','Последний день действия',day),reason()],f=>({command:'close',kind,id:r.id,expected_revision:r.rev,valid_to:val(f,'valid_to'),note:val(f,'note')})));
  }
  const periodCells=r=>[r.valid_from,r.valid_to||'Бессрочно',status(r,data.day)+(r.effective_to&&r.effective_to!==r.valid_to?' · фактически по '+r.effective_to:'')];
  const grid=(headers,records)=>records.length?table(headers,records):el('p','Нет записей в выбранной области.','empty');
  function draw(){
   for(const b of nav.querySelectorAll('button')){b.classList.toggle('active',b.dataset.tab===active);b.setAttribute('aria-pressed',String(b.dataset.tab===active))}
   if(active==='branches'){
    const add=button('Уточнить ветку',()=>{
     const u=field('unit_id','Подразделение',units().filter(([id])=>byId(data.units,id)?.parent_id!==null),defaultUnit());
     const k=field('kind','Ветка',Object.entries(branchLabels));
     showForm('Классификация подразделения',[u,k,date('effective_from','Дата вступления',data.day),reason()],f=>{
      const id=val(f,'unit_id'),old=data.branches.filter(x=>x.unit_id===id).sort((a,b)=>b.rev-a.rev)[0];
      return {command:'classify_branch',unit_id:id,kind:val(f,'kind'),effective_from:val(f,'effective_from'),expected_revision:old?.rev||0,note:val(f,'note')};
     });
    },'primary');
    body.replaceChildren(panel('Ветки структуры',el('p','Явная классификация наследуется от ближайшего классифицированного подразделения. Пока это справочная информация, не область прав. Новая версия действует с указанной даты.','muted'),add,grid(['Подразделение','Родитель','Ветка','Источник'],data.units.filter(u=>scopeUnit(u.id)).map(u=>[u.name,u.parent_id?name(u.parent_id):'—',branchLabels[u.branch?.kind]||'Не определена',u.branch?name(u.branch.source_unit_id):'—']))));
   }else if(active==='shifts'){
    const add=action('bind_shift',()=>[field('unit_id','Подразделение',units(),defaultUnit()),field('shift_id','Смена из справочника',data.shifts.map(s=>[s.id,s.code+' · '+s.name])),input('local_code','Код смены в подразделении'),...period(data.day),reason()],'Привязать смену');
    const records=data.shift_units.filter(r=>scopeUnit(r.unit_id));
    body.replaceChildren(panel('Смены подразделений',el('p','Сначала создайте смену в существующем справочнике. Код в подразделении может совпадать с кодом другой ветки; идентификаторы смен различаются.','muted'),add,grid(['Подразделение','Смена','Местный код','С','По','Статус','Действие'],records.map(r=>[name(r.unit_id),byId(data.shifts,r.shift_id)?.name||'Архивная смена',r.local_code,...periodCells(r),closeButton('shift',r)]))));
   }else if(active==='regimes'){
    const add=button('Подтвердить график',()=>{
     const e=currentEmpField('employment_id','Кадровое назначение'),mode=field('mode','Режим работы',[['day_5_2',regimeLabels.day_5_2],['shift',regimeLabels.shift]]);
     const s=e.querySelector('select'),m=mode.querySelector('select'),sync=()=>{
      const r=emp(s.value);
      option(m,r?r.shift_id? [['shift',regimeLabels.shift]]:r.shift_code?[]:[['day_5_2',regimeLabels.day_5_2]]:[],r?.shift_id?'shift':'day_5_2');
     };
     s.addEventListener('change',sync);sync();
     showForm('Подтверждение режима работы',[e,mode,reason()],f=>({command:'confirm_regime',employment_id:val(f,'employment_id'),mode:val(f,'mode'),note:val(f,'note')}));
    },'primary');
    body.replaceChildren(panel('Режимы работы',el('p','Неизвестный режим не считается графиком 5/2. Подтверждение относится к конкретному кадровому назначению, а не ко всей истории человека.','muted'),add,grid(['Сотрудник','Подразделение','Кадровое назначение','Смена','Режим'],data.employment.filter(scopeEmp).map(e=>[employee(e.person_id),name(e.unit_id),e.valid_from+' — '+(e.valid_to||'Бессрочно'),byId(data.shifts,e.shift_id)?.name||e.shift_code||'—',regimeLabels[data.regimes.find(r=>r.employment_id===e.id)?.mode||'unconfirmed']]))));
   }else if(active==='places'){
    const add=button('Закрепить рабочее место',()=>{
     const e=currentEmpField('employment_id','Кадровое назначение'),w=field('workplace_id','Рабочее место',[]),s=e.querySelector('select'),p=w.querySelector('select');
     const sync=()=>option(p,data.workplaces.filter(x=>x.unit_id===emp(s.value)?.unit_id).map(x=>[x.id,x.code+' · '+x.name]));s.addEventListener('change',sync);sync();
     showForm('Закрепление за рабочим местом',[e,w,...period(data.day),reason()],f=>({command:'assign_place',employment_id:val(f,'employment_id'),workplace_id:val(f,'workplace_id'),...readPeriod(f),note:val(f,'note')}));
    },'primary');
    body.replaceChildren(panel('Рабочие места сотрудников',el('p','Можно закрепить несколько мест. Завершение связи не отменяет историческое обучение и оценки.','muted'),add,grid(['Сотрудник','Подразделение','Место','С','По','Статус','Действие'],data.places.filter(r=>scopeEmp(emp(r.employment_id))).map(r=>[employee(emp(r.employment_id)?.person_id),name(emp(r.employment_id)?.unit_id),byId(data.workplaces,r.workplace_id)?.name||'Архивное место',...periodCells(r),closeButton('place',r)]))));
   }else if(active==='reporting'){
    const add=button('Назначить руководителя или замещение',()=>{
     const e=currentEmpField('subject_employment_id','Кадровое назначение сотрудника'),k=field('kind','Вид связи',Object.entries(kindLabels),'direct'),m=field('manager_employment_id','Руководитель / замещающий',[]),s=e.querySelector('select'),kind=k.querySelector('select'),man=m.querySelector('select'),dates=period(data.day);
     const sync=()=>{const a=emp(s.value),seen=new Set();let id=a?.unit_id;while(id&&!seen.has(id)){seen.add(id);id=byId(data.units,id)?.parent_id}option(man,a?empOptions(x=>x.person_id!==a.person_id&&(kind.value==='substitute'?x.unit_id===a.unit_id:seen.has(x.unit_id)||(data.production_report_pairs||[]).some(p=>p.subject_employment_id===a.id&&p.manager_employment_id===x.id))):[]);dates[1].querySelector('input').required=kind.value==='substitute'};
     s.addEventListener('change',sync);kind.addEventListener('change',sync);sync();
     showForm('Подчинённость и замещение',[e,k,m,...dates,reason()],f=>({command:'assign_reporting',subject_employment_id:val(f,'subject_employment_id'),manager_employment_id:val(f,'manager_employment_id'),kind:val(f,'kind'),...readPeriod(f),note:val(f,'note')}));
    },'primary');
    body.replaceChildren(panel('Руководители и замещения',el('p','Замещение ограничено датами. Межподразделенческая производственная связь требует отдельного кадрового полномочия и подтверждённых рабочих назначений. Для мастера соседнего участка нужны два действующих назначения. Связь не выдаёт права редактирования или подписи.','muted'),add,grid(['Сотрудник','Руководитель / замещающий','Вид','С','По','Статус','Действие'],data.reporting.filter(r=>scopeEmp(emp(r.subject_employment_id))).map(r=>[employee(emp(r.subject_employment_id)?.person_id),employee(emp(r.manager_employment_id)?.person_id),kindLabels[r.kind],...periodCells(r),closeButton('reporting',r)]))));
   }else{
    const closureLabel=c=>{if(c.kind==='shift'){const r=byId(data.shift_units,c.link_id);return r?name(r.unit_id)+' · '+r.local_code:'Смена'}if(c.kind==='place'){const r=byId(data.places,c.link_id);return r?employee(emp(r.employment_id)?.person_id)+' · '+(byId(data.workplaces,r.workplace_id)?.name||'Место'):'Место'}const r=byId(data.reporting,c.link_id);return r?employee(emp(r.subject_employment_id)?.person_id)+' · '+kindLabels[r.kind]:'Подчинённость'};
    const visibleClosure=c=>c.kind==='shift'?scopeUnit(byId(data.shift_units,c.link_id)?.unit_id):c.kind==='place'?scopeEmp(emp(byId(data.places,c.link_id)?.employment_id)):scopeEmp(emp(byId(data.reporting,c.link_id)?.subject_employment_id));
    body.replaceChildren(panel('Версии классификации',grid(['Подразделение','Версия','Действует с','Ветка','Основание','Дата записи'],data.branches.filter(r=>scopeUnit(r.unit_id)&&(!recordFocus||r.id===recordFocus)).map(r=>{const label=el('span',name(r.unit_id));label.dataset.orgHistoryId=r.id;return [label,r.rev,r.effective_from,branchLabels[r.kind],r.note,r.changed_at]}))),panel('История завершения связей',grid(['Связь','Версия','Было','Стало','Основание','Дата записи'],data.closures.filter(r=>visibleClosure(r)&&(!recordFocus||r.id===recordFocus)).map(r=>{const label=el('span',closureLabel(r));label.dataset.orgHistoryId=r.id;return [label,r.rev,r.old_valid_to||'Бессрочно',r.new_valid_to,r.note,r.changed_at]}))));
    if(recordFocus){const b=button('Показать всю историю',()=>{recordFocus='';draw()});body.prepend(b)}
   }
  }
  for(const [key,label] of visibleTabs){const b=button(label,()=>{if(!discard())return;active=key;recordFocus='';closeEditor();draw()},'lc81-card-tab');b.dataset.tab=key;nav.append(b)}
  function filterChange(){if(!discard()){unitFilter.querySelector('select').value=unit;personFilter.querySelector('select').value=person;return}unit=unitFilter.querySelector('select').value;person=personFilter.querySelector('select').value;recordFocus='';closeEditor();draw()}
  unitFilter.querySelector('select').addEventListener('change',filterChange);personFilter.querySelector('select').addEventListener('change',filterChange);
  root.append(filters,nav,editor,body);draw();host.replaceChildren(root);root.scrollIntoView({block:'nearest'});
 }
 return {open};
}
