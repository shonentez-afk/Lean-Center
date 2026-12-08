// The protected browser consumes only authorized projections. Shared
// controls, corporate styles and chart palette; no browser database.
import {localChart} from '/shared/center-report.js';
// Compare the entire server-issued destination, including a round, stage,
// person or period when present. Never substitute a different destination.
function sameEvidenceRoute(a,b){
 return !!a&&!!b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&a[k]===b[k]);
}
export function createCenterUI({api,run,button,returnFromSheet=button,panel,table,el,input,select,form,value,note,render,discard,check,openLinked,assistant,goMetric,plannedAuditEditor,selfPlanEditor,selfAssign,selfPlansPanel,nativeLinks=()=>false,roiDetailedReport=null}){
 const opts=(items,field='name')=>items.map(x=>[x.id,x[field]]);
 const empty=text=>el('p',text||'Нет доступных записей','muted');
 const state={planned:'Запланировано',done:'Выполнено',cancelled:'Отменено',needs_replan:'Требует перепланирования',replanned:'Перепланировано',open:'Открыто',active:'Действует',in_progress:'В работе',completed:'Завершено',implemented:'Ожидает проверки',verified:'Эффект подтверждён',ineffective:'Эффект не подтверждён',final:'Зарегистрировано',draft:'Черновик',confirmed:'Подтверждён',void:'Аннулирован',task_review_due:'Проверить результат',task_review_wait:'Ждёт проверки результата',task_result_accepted:'Результат принят',task_result_returned:'Возвращено на доработку'};
 const auditDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('.'):v??'—';
 const scheduleNames={audit:'Аудит первого уровня',practical:'Практическая оценка'};
 const typeLabels={training:'Открыть обучение',assessment:'Открыть оценку',audit:'Открыть аудит',self:'Открыть самооценку',task:'Открыть мероприятие',development:'Открыть план развития',schedule:'Открыть событие',sop:'Открыть СОП',sop_approval:'Открыть согласование',familiarization:'Открыть ознакомление',frv:'Открыть ФРВ',person:'Открыть сотрудника',operation:'Открыть операцию',matrix:'Открыть матрицу',annual_l1:'Годовой контроль L1',roi:'Открыть эффект',bank:'Открыть банк'};
 const fill=(f,v)=>{f.querySelector('input,select').value=v??'';return f};
 const date=(k,l,v)=>fill(input(k,l,'date'),v);
 const pick=(k,l,items,v='',required=true)=>{const f=fill(select(k,l,[['','— Выберите —'],...items]),v);f.querySelector('select').required=required;return f};
 const num=(k,l,v='',step='any',min=null)=>{const f=input(k,l,'number'),n=f.querySelector('input');n.step=String(step);n.value=v??'';if(min!==null)n.min=String(min);return f};
 const checked=(f,k)=>f.elements.namedItem(k).checked;
 const section=(title,fields,submit,fn)=>{const n=el('details');n.append(el('summary',title),form(fields,submit,fn));return n};
 const hostSet=(host,n)=>{host.replaceChildren(n);if(host.isConnected&&!host.matches('.trainer-audit-record'))host.scrollIntoView({block:'nearest'})};
 const route=(host,r,label)=>r?button(label||typeLabels[r.type]||'Открыть источник',()=>openLinked(host,r)):'—';
 // Read the same server projection before following a cached list row.
 // The destination still goes through its own protected endpoint.
 function checkedSource(host,row,{read,current,match,back,stale,label}){
  if(!row.route)return '—';
  const control=button(label||typeLabels[row.route.type]||'Открыть источник',async()=>{
   if(!discard()||!current())return;
   host.replaceChildren(empty('Проверка доступа к источнику…'));
   try{
    const rows=await read();if(!current())return;
    const matches=rows.filter(x=>x.key===row.key&&sameEvidenceRoute(x.route,row.route)&&(!match||match(x,row)));
    if(matches.length!==1){stale();return}
    const record=el('div');record.dataset.lc9LinkedRecord='1';
    host.replaceChildren(button('Вернуться к исходным записям',async()=>{if(discard()&&current())await back()}),record);
    const opened=await openLinked(record,matches[0].route);
    if(!current())return;
    if(!opened){host.replaceChildren(empty('Не удалось открыть выбранную запись. Повторите переход из исходного списка.'));return}
    if(host.isConnected)host.scrollIntoView({block:'nearest'});
   }catch(e){if(current())stale();throw e}
  });
  if(row.route.type==='schedule')control.dataset.scheduleId=row.route.id;
  return control;
 }
 // Display captions only; method codes remain the immutable API identities.
 const auditMethodName=code=>code==='TWI_L1_RC1'?'Аудит первого уровня':code;
 const fmt=n=>n===null||n===undefined?'—':Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
 const money=(minor,c)=>minor===null||minor===undefined?'—':fmt(minor/100)+' '+c;
 const major=(n,c)=>n===null||n===undefined?'—':fmt(n)+' '+c;
 const iso=d=>d.toISOString().slice(0,10),today=()=>iso(new Date()),plus=(d,n)=>iso(new Date(Date.parse(d+'T00:00:00Z')+n*86400000));
 const bounds=m=>({from:m+'-01',to:iso(new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7)),0)))});
 // Personal planning includes future deadlines; the analytics presets
 // continue to end on the current enterprise day.
 const planBounds=(day,preset)=>{
  const y=Number(day.slice(0,4)),m=Number(day.slice(5,7)),start=preset==='year'?1:preset==='quarter'?Math.floor((m-1)/3)*3+1:m;
  const span=preset==='year'?12:preset==='quarter'?3:1;
  return {from:y+'-'+String(start).padStart(2,'0')+'-01',to:iso(new Date(Date.UTC(y,start-1+span,0)))};
 };
 const weekBounds=day=>{
  const d=new Date(day+'T00:00:00Z'),start=plus(day,-((d.getUTCDay()+6)%7));
  return {from:start,to:plus(start,6)};
 };
 const query=(p,params)=>p+'?'+new URLSearchParams(params);
 const save=async(path,data,message)=>{await api(path,data);note(message);await render()};
 async function scheduleEditor(host,initialType='audit',fixed=false){
  if(!discard())return;
  if(initialType==='self_eval')return selfAssign(host);
  const type=pick('type','Вид планового события',fixed?[[initialType,scheduleNames[initialType]]]:Object.entries(scheduleNames),initialType),out=el('div');
  const choose=button('Выбрать вид',async()=>{
   if(!discard())return;const t=type.querySelector('select').value,d=await api(query('calendar/options',{type:t}));
   if(!d.sources.length){out.replaceChildren(empty('Нет доступных источников для планирования. Проверьте назначение обучения и роли.'));return}
   const source=pick('source_id','Назначение обучения',opts(d.sources,'label')),sub=el('div');
   const chooseSource=button('Выбрать источник',async()=>{
    if(!discard())return;const id=source.querySelector('select').value,x=d.sources.find(x=>x.id===id);if(!x)throw Error('Выберите источник');
    const info=await api(query('calendar/options',{type:t,source_id:id}));
    const owners=info.owners;
    if(!owners.length){sub.replaceChildren(empty('Нет доступного ответственного'));return}
    const bound=info.lc9&&t==='audit',due=date('due_on',bound?'Плановая дата аудита':'Плановая дата',info.day);
    const lesson=bound?pick('lesson_id','Конкретное занятие TWI',opts(info.lessons,'label')):null;
    if(bound&&!info.lessons.length){sub.replaceChildren(empty('Нет проведённого или назначенного в расписании занятия TWI. Сначала назначьте дату занятия.'));return}
    if(lesson)lesson.querySelector('select').addEventListener('change',()=>{const x=info.lessons.find(x=>x.id===lesson.querySelector('select').value),on=x?.held_at?.slice(0,10)||x?.planned_on;if(on&&due.querySelector('input').value<on)due.querySelector('input').value=on});
    const meta=bound&&info.source_meta?el('p','Инструктор: '+info.source_meta.instructor+' · СОП: '+info.source_meta.sop,'muted'):null;
    sub.replaceChildren(form([...(meta?[meta]:[]),...(lesson?[lesson]:[]),pick('owner_id','Ответственный',opts(owners)),due],'Запланировать',async f=>{
     if(type.querySelector('select').value!==t||source.querySelector('select').value!==id)throw Error('Источник изменился. Повторите выбор.');
     await save('calendar/create',{type:t,source_id:id,source_rev:info.sources.find(v=>v.id===id).rev,owner_id:value(f,'owner_id'),due_on:value(f,'due_on'),...(bound?{lesson_id:value(f,'lesson_id')}:{})},'План зарегистрирован');
    }));
   });
   out.replaceChildren(source,chooseSource,sub);
  });
  hostSet(host,panel('Запланировать аудит или оценку',el('p','Планирование не создаёт фактический результат. Завершение только по отдельной зарегистрированной записи.'),type,choose,out));
 }
 async function practicalEditor(host,id,plan=null){
  if(!discard())return;
  const d=await api(query('quality/planned-practical',{id})),n=panel('Назначенная практическая оценка',el('p',d.plan.title+' · '+d.plan.date),
   button('← Назначение',()=>scheduleCard(host,id)),
   el('p','Оценка подтверждает фактическую практику. Уровень компетенции и допуск оформляются отдельными решениями.','muted'));
  if(!d.ready||!d.method){n.append(empty('Сначала завершите вводную часть инструктажа и практические пробы.'));hostSet(host,n);return}
  const fields=[date('assessed_on','Дата фактической оценки',d.day),...d.method.criteria.flatMap((q,i)=>[pick('answer_'+i,(i+1)+'. '+q.section+' · '+q.question,[['1','Да'],['0','Нет']]),input('note_'+i,'Примечание','text',false)])];
  if(d.rapid){
   fields.push(el('h3','Контроль исполнения: 3–5 хронометражей'),el('p','Норматив СОП: '+(d.standard_seconds??'не задан')+' с.','muted'));
   for(let i=0;i<5;i++){
    const sec=num('seconds_'+i,'Замер '+(i+1)+' · секунд','','0.001',0.001);sec.querySelector('input').required=i<3;
    fields.push(sec,pick('quality_'+i,'Качество '+(i+1),[['yes','Соответствует'],['no','Отклонение']],'',i<3),pick('time_'+i,'Время '+(i+1),[['yes','Соответствует'],['no','Отклонение']],'',i<3));
   }
   fields.push(input('rapid_note','Условия замеров и критерий соответствия СОП'));
  }
  let requestId=crypto.randomUUID();
  n.append(form([...fields,pick('conclusion','Заключение',Object.entries(d.conclusions)),input('feedback','Обратная связь')],'Записать оценку и завершить назначение',async f=>{
   const responses=d.method.criteria.map((q,i)=>{const v=value(f,'answer_'+i);if(!['0','1'].includes(v))throw Error('Ответьте на вопрос '+(i+1));return {criterion_id:q.id,value:Number(v),note:value(f,'note_'+i)}});
   const practical={assessed_on:value(f,'assessed_on'),method_id:d.method.id,responses,conclusion:value(f,'conclusion'),feedback:value(f,'feedback')};
   if(d.rapid)practical.rapid_control={samples:Array.from({length:5},(_,i)=>{
    const s=value(f,'seconds_'+i),q=value(f,'quality_'+i),t=value(f,'time_'+i);if(!s&&!q&&!t&&i>=3)return null;
    if(!s||!q||!t)throw Error('Заполните замер '+(i+1));return {seconds:Number(s),quality_ok:q==='yes',time_ok:t==='yes'};
   }).filter(Boolean),note:value(f,'rapid_note')};
   await api('quality/planned-practical/submit',{request_id:requestId,schedule_id:d.plan.id,expected_revision:d.plan.rev,assignment_rev:d.assignment.rev,practical});
   f.lcResetForm?.();note('Оценка принята сервером; назначение завершено');if(plan?.onSaved)await plan.onSaved();else await render();
  }));
  hostSet(host,n);
 }
 async function scheduleCard(host,id,place=null,focus=null){
  if(!discard())return;const d=await api(query('calendar/detail',{id,...(place?{workplace_id:place.id}:{})})),sub=el('div');
  if(d.type==='self_eval')return selfPlanEditor(host,id,()=>selfPlansPanel(host));
  if(focus?.auditQueue){const e=focus.auditQueue;if(d.rev!==e.rev||(d.lesson?.id??null)!==e.lesson_id||(d.lesson?.session_id??null)!==e.session_id)throw Error('Назначение или занятие изменилось. Вернитесь к списку.')}
  if(!place&&focus?.action==='plan-audit'&&d.cap.conduct_audit&&!d.candidates.length)return plannedAuditEditor(host,{workplace_id:null,schedule_id:id,back:focus.back||(()=>scheduleCard(host,id)),onSaved:focus.onSaved,expectedSource:focus.auditQueue||null,queueOwnsBack:!!focus.auditQueue});
  if(!place&&focus?.action==='plan-practical'&&d.cap.conduct_practical)return practicalEditor(host,id,focus);
  const cmd=async(command,fields,f=null)=>{
   if(!place){if(!d.lc9)return save('calendar/change',{id:d.id,expected_revision:d.rev,command,fields},'План обновлён');await api('calendar/change',{id:d.id,expected_revision:d.rev,command,fields});f?.lcResetForm?.();note('План обновлён');return focus?.auditQueue&&focus.onSaved?focus.onSaved():scheduleCard(host,id)}
   await api(query('calendar/change',{workplace_id:place.id}),{id:d.id,expected_revision:d.rev,command,fields});
   f?.lcResetForm?.();note('План обновлён');await place.back();
  };
  const n=panel(d.label+' · '+d.title,el('p',(d.lc9&&d.type==='audit'?'Срок аудита: '+auditDate(d.date):d.date)+' · '+(state[d.state]||d.state)+' · '+(d.owner||'—')));
  if(d.lc9&&d.type==='audit'&&d.lesson){
   const l=d.lesson,context=panel('Объект аудита',el('p',l.label),el('p','Инструктор: '+(l.instructor||'ФИО недоступно')),el('p','Операция: '+(l.operation||'—')),el('p','СОП: '+(l.sop?[l.sop.code,l.sop.title,'ред. '+l.sop.version_no].join(' · '):'—')));
   context.dataset.auditLesson=l.id||'';context.dataset.auditLessonState=l.state;if(l.session_id)context.dataset.auditSession=l.session_id;if(l.sop)context.dataset.auditSopRevision=l.sop.revision_id;n.append(context);
   if(l.state==='planned')context.append(empty('Занятие ещё не проведено. Форма откроется после регистрации его факта.'));
   if(['cancelled','unresolved','unavailable'].includes(l.state))context.append(empty('Проведение недоступно. Другая запись автоматически не подставляется.'));
   if(l.state==='needs_lesson'){
    context.append(empty('Уточните занятие в назначении. Сохранение аудита до уточнения недоступно.'));
    if(d.cap.bind_lesson&&!place&&d.lesson_options?.length)context.append(section('Уточнить занятие',[pick('lesson_id','Конкретное занятие TWI',opts(d.lesson_options,'label'))],'Закрепить занятие',f=>cmd('bind_lesson',{lesson_id:value(f,'lesson_id')},f)));
   }
  }
  if(place){
   const w=d.workplace_work;n.append(button('← Рабочее место',place.back),el('p',w.code+' · точная редакция назначения '+w.version_no+(w.current?'':' · не действующая'),'lc81-notice'));
   if(w.can_record&&d.cap.conduct_audit&&!d.candidates.length)n.append(button(d.lc9?'Провести аудит первого уровня':'Провести аудит 1-го уровня',()=>plannedAuditEditor(host,{workplace_id:place.id,schedule_id:id,back:place.back}),'primary'));
  }
  if(!place&&d.cap.conduct_audit&&!d.candidates.length)n.append(button(d.lc9?'Провести аудит первого уровня':'Провести аудит 1-го уровня',()=>plannedAuditEditor(host,{workplace_id:null,schedule_id:id,back:focus?.back||(()=>scheduleCard(host,id)),onSaved:focus?.onSaved,expectedSource:focus?.auditQueue||null,queueOwnsBack:!!focus?.auditQueue}),'primary'));
  if(!place&&d.cap.conduct_practical)n.append(button('Провести назначенную практическую оценку',()=>practicalEditor(host,id),'primary'));
  if(d.source)n.append(route(sub,d.source,'Открыть источник планирования'));
  if(d.fact)n.append(route(sub,d.fact,'Открыть зарегистрированный факт'));
  if(d.cap.complete)n.append(d.candidates.length?section('Подтвердить выполнение',[pick('fact_id','Фактическая запись',opts(d.candidates,'label'))],'Связать факт и завершить',f=>cmd('complete',{fact_id:value(f,'fact_id')},f)):empty('Для завершения нужен зарегистрированный после планирования факт того же источника и ответственного.'));
  if(d.cap.reschedule&&!place)n.append(section('Перенести назначение',[date('due_on','Новая дата',d.date<d.day?d.day:d.date),input('reason','Основание переноса')],'Сохранить новую дату',f=>cmd('reschedule',{due_on:value(f,'due_on'),reason:value(f,'reason')},f)));
  if(d.moves?.length)n.append(panel('История переносов',table(['Было','Стало','Основание'],d.moves.map(x=>[x.from,x.to,x.reason]))));
  if(d.cap.replan)n.append(section('Перепланировать аудит',[date('due_on','Новая дата',d.day)],'Перепланировать',f=>cmd('replan',{due_on:value(f,'due_on')},f)));
  if(d.cap.cancel)n.append(button('Отменить план',async()=>{if(confirm('Отменить этот план? Фактическая история останется.'))await cmd('cancel',{})}));
  n.append(sub);hostSet(host,n);
 }
 function agenda(items,sub,openRow=null){
  return items.length?table(['Дата','Вид','Содержание','Ответственный','Состояние','Источник'],items.map(x=>[(x.date??'Срок не назначен')+(x.time?' · '+x.time:'')+(x.no_deadline?' · дата факта, без срока':'')+(nativeLinks()&&x.due_on&&x.due_on!==x.date?' · крайний срок '+x.due_on:''),x.type,x.title+(x.type==='Срок обучения TWI'&&x.state==='planned'&&!x.lesson_date?' · дата занятия не назначена':''),x.owner,(x.overdue?'Просрочено · ':'')+(x.state==='awaiting_participation'?'Ожидает личного подтверждения':state[x.state]||x.state),openRow?openRow(x):route(sub,x.route)])):empty('В выбранном периоде нет доступных событий');
 }
 // A shared read-only drilldown: each visible number and filtered list
 // is derived from the same authorized contribution rows, not a second API.
 function trainingActivityPanel(d,title,sub,periodFirst=false){
  if(!d)return panel(title,empty('Недоступно по правам или неполный доступ к исходным фактам.'));
  const list=el('div'),cards=el('div'),n=panel(title,el('p',periodFirst?'Только закреплённая смена · '+ruDate(d.from)+' — '+ruDate(d.to):'Только доступные источники. Ближайшие действия на '+d.day+'; период аналитики '+d.from+' — '+d.to,'muted'));
  let selected=null,index=0,groupKey='';
  const groups=[...new Map(d.items.filter(x=>x.group).map(x=>[x.group.id,x.group.label])).entries()];
  const rows=()=>d.items.filter(x=>!groupKey||x.group?.id===groupKey);
  const sum=key=>rows().reduce((n,x)=>n+x.values[key],0);
  if(groups.length){
   const f=select('activity_group','Подразделение / смена (текущий состав)',[['','Все доступные'],...groups]);n.append(f);
   f.querySelector('select').addEventListener('change',()=>{groupKey=f.querySelector('select').value;index=0;show();drawCards()});
  }
  const trends=el('div');
  if(periodFirst){n.append(trends,cards,list)}else n.append(list,cards);
  const show=()=>{
   const all=rows().filter(x=>selected?x.values[selected]>0:periodFirst?(x.values.due_assigned||x.values.actual_instructions):x.actions.length),label=selected?d.groups.flatMap(g=>g.metrics).find(([k])=>k===selected)?.[1]:periodFirst?'Назначения и факты периода':'Ближайшие действия';
   const pageSize=20;index=Math.max(0,Math.min(index,Math.max(0,Math.ceil(all.length/pageSize)-1)));
   const current=all.slice(index*pageSize,(index+1)*pageSize);
   const p=panel(label||'Источники',el('p',selected?'Всего: '+sum(selected)+' · назначений-источников: '+all.length:(periodFirst?'Записей в выборке: ':'Назначений с открытыми действиями: ')+all.length,'muted'));
   for(const x of current){
    const row=el('div',undefined,'lc832-sop-row');
    const info=el('div');info.append(el('strong',[x.person,x.operation].filter(Boolean).join(' · ')),el('p',[x.sop,x.instructor?'Инструктор: '+x.instructor:'',x.workplace].filter(Boolean).join(' · '),'muted'),el('p','Срок: '+x.due_on+' · '+(x.lesson_date?'Занятие '+x.lesson_date+(x.lesson_time?' '+x.lesson_time:''):'Дата занятия не назначена')+' · '+(state[x.state]||x.state)+(x.repeat?' · повторное обучение':'')));
    if(selected)info.append(el('p','В выбранном показателе: '+x.values[selected]));
    const actions=selected&&d.groups[0].metrics.some(([k])=>k===selected)?x.actions.filter(a=>a.key===selected):x.actions;
    // Each stage may contribute to several indicators. In the unfiltered
    // action list show it once, using the most informative status.
    const actionRows=selected?actions:actions.filter(a=>!(a.key==='observation_open'&&actions.some(b=>b.stage===a.stage&&['observation_late','observation_help'].includes(b.key)))&&!(a.key==='repeat_practice'&&actions.some(b=>b.stage===a.stage&&b.key==='observation_help')));
    for(const a of periodFirst?[]:actionRows)info.append(el('p',a.label+(a.date?' · '+a.date+(a.time?' '+a.time:''):'') ));
    if(selected&&d.groups[2].metrics.some(([k])=>k===selected)){info.append(el('p','Факт занятия: '+(x.held_on||'—')+' · завершение: '+(x.completion_on||'—')));if(x.difficulties)info.append(el('p','Затруднения: '+x.difficulties))}
    row.append(info,x.route?route(sub,x.route,'Открыть назначение из сводки'):el('span','Сводка смены','muted'));p.append(row);
   }
   if(!current.length)p.append(empty('Нет доступных источников по выбранному показателю.'));
   if(all.length>pageSize){const prev=button('Назад',()=>{index--;show()}),next=button('Далее',()=>{index++;show()});prev.disabled=index===0;next.disabled=(index+1)*pageSize>=all.length;p.append(prev,el('span',(index*pageSize+1)+'–'+Math.min(all.length,(index+1)*pageSize)+' из '+all.length),next)}
   if(selected)p.append(button(periodFirst?'Все записи периода':'Все ближайшие действия',()=>{selected=null;index=0;show()}));list.replaceChildren(p);
  };
  function drawCards(){
   cards.replaceChildren();
   for(const [i,group] of d.groups.entries()){
    if(periodFirst&&i===0)continue;
    const content=table(['Показатель','Значение'],group.metrics.map(([key,label])=>{
     const b=button(String(sum(key)),()=>{if(!discard())return;selected=key;index=0;show();list.scrollIntoView({block:'nearest'})},'lc81-number-link');
     b.setAttribute('aria-label','Показать: '+label);return [label,b];
    }));
    const section=el('details');section.open=periodFirst?i===1:i===0;section.append(el('summary',group.label),content);cards.append(section);
   }
   cards.append(el('p','Обязательные и дополнительные наблюдения показаны отдельно. Завершение в срок: '+sum('due_on_time')+' / '+sum('due_completed')+' завершённых назначений. По СОП: '+sum('conforming_attempts')+' / '+sum('observed_attempts')+' наблюдавшихся попыток. Нет знаменателя — доля не определяется. Не является рейтингом инструктора.','muted'));
  }
  if(periodFirst){
   const months=new Map();
   const add=(x,field,key)=>{const date=x[field];if(!date||date<d.from||date>d.to)return;const m=date.slice(0,7),r=months.get(m)||{plan:[],fact:[]};r[key].push({...x,event_on:date});months.set(m,r)};
   for(const x of d.items){if(x.values.due_assigned)add(x,'due_on','plan');if(x.values.actual_instructions)add(x,'held_on','fact')}
   const proof=el('div'),chart=panel('Динамика обучения смены',el('p','План по сроку назначения и факт проведения по дате занятия; разные когорты не складываются в процент.','muted'));chart.dataset.lc9ShiftPeriod='';
   const rs=[...months].sort(([a],[b])=>a.localeCompare(b)),max=Math.max(1,...rs.flatMap(([,v])=>[v.plan.length,v.fact.length]));
   for(const [month,v] of rs){const row=el('div','','lc9-period-row');row.append(el('strong',monthCaption(month)));
    for(const [key,label] of [['plan','Назначений со сроком'],['fact','Занятий проведено']]){
     const b=button('',()=>{if(!discard())return;const p=panel(month+' · '+label,el('p','Записей: '+v[key].length),v[key].length?table(['Дата','Сотрудник','Операция / СОП','Источник'],v[key].map(x=>{const day=el('span',ruDate(x.event_on));day.dataset.shiftPeriodRecord=x.id;return [day,x.person,x.operation+' · '+x.sop,x.route?route(sub,x.route):'Сводка закреплённой смены']})):empty('Нет записей'));p.dataset.shiftPeriodEvidence=month+':'+key;p.dataset.count=String(v[key].length);proof.replaceChildren(p);proof.scrollIntoView({block:'nearest'})},'lc9-period-bar '+key);
     b.dataset.shiftPeriod=month+':'+key;b.dataset.count=v[key].length;const rail=el('span','','lc9-period-rail'),fill=el('i');fill.style.width=100*v[key].length/max+'%';rail.append(fill);b.append(el('small',label),rail,el('strong',String(v[key].length)));row.append(b);
    }chart.append(row);
   }
   if(!rs.length)chart.append(empty('Нет плановых или фактических записей за выбранный период.'));
   trends.append(chart,proof,el('h3','Показатели периода и текущие действия'));
  }
  show();drawCards();return n;
 }
 async function personalPlan(){
  const root=el('section',undefined,'lcux-plan panel'),toolbar=el('div',undefined,'lcux-toolbar'),tabs=el('div',undefined,'lcux-tabs'),layout=el('div',undefined,'lcux-columns'),queue=el('section',undefined,'lcux-queue'),detail=el('section',undefined,'lcux-detail');
  root.append(el('h2','Мой план работы'),toolbar,tabs,layout);layout.append(queue,detail);
  const upcoming=day=>({from:day,to:plus(day,30)});
  let period=planBounds(today(),'month'),selected='tasks',filter='open',generation=0,selection=null,data=null;
  const dateText=v=>v?v.split('-').reverse().join('.'):'Без срока',narrow=()=>matchMedia('(max-width:760px)').matches;
  const read=()=>api(query('calendar/view',{mode:'plan',...period}));
  const from=date('from','С даты',period.from),to=date('to','По дату',period.to);
  const periodField=()=>({from:from.querySelector('input').value,to:to.querySelector('input').value});
  const returnList=()=>{generation++;selection=null;root.classList.remove('lcux-has-detail','lcux-full-record');queue.inert=false;detail.replaceChildren(empty('Выберите дело, чтобы открыть подробности'));};
  function actionFor(row){
   if(!row.pending)return ['Посмотреть результат',null];
   const kind=row.route?.type,has=key=>row.actions?.some(a=>a.key===key);
   if(kind==='training'){
    if(row.source==='learning')return ['Открыть занятие','plan-learner'];
    if(row.source==='teaching'){
     if(has('lesson_undated')&&row.plan_actions?.schedule_lesson)return ['Назначить дату','plan-lesson-date'];
     if(!has('await_approval')&&!has('revision_review')&&row.plan_actions?.instruction)return ['Провести занятие','instruction'];
    }
    return ['Открыть занятие',null];
   }
   if(kind==='schedule'&&row.primary_action==='plan-audit')return ['Заполнить аудит','plan-audit'];
   if(kind==='schedule'&&row.primary_action==='plan-practical')return ['Заполнить оценку','plan-practical'];
   if(kind==='training_plan_approval')return ['Открыть план обучения',null];
   if(kind==='remark')return ['Разобрать замечание',null];
   if(kind==='sop_approval')return [row.route.stage==='director'?'Утвердить СОП':row.route.stage==='rework'?'Доработать СОП':row.route.stage==='publish'?'Открыть ввод в действие':'Открыть согласование',null];
   if(kind==='task')return [row.primary_action==='task-review'?'Проверить результат':['implemented','task_review_wait'].includes(row.state)?'Открыть результат':'Открыть задачу',null];
   if(row.primary_action==='sop-review'||kind==='sop_review')return ['Пересмотреть СОП',null];
   return [typeLabels[kind]||'Открыть дело',null];
  }
  function groups(d){
   const result=[],known=new Set();
   for(const [id,title] of [['learning','Я обучаюсь'],['teaching','Я обучаю']]){
    const source=d.training_roles?.[id];if(!source)continue;
    const items=source.items.map(x=>{
     known.add(x.id);const pending=x.actions.length>0||['planned','in_progress'].includes(x.state),overdue=x.actions.some(a=>['lesson_late','training_late','observation_late'].includes(a.key));
     const next=x.actions.find(a=>a.date&&a.date>=d.day),lesson=x.lesson_date,date=overdue&&x.due_on<d.day?x.due_on:next?.date||lesson||x.due_on;
     return {...x,key:id+':'+x.id,title:x.operation||'Назначение обучения',type:title,owner:id==='learning'?x.instructor:x.person,participant:x.person,date,time:next?.date===date?next?.time:date===lesson?x.lesson_time:null,lesson,source:id,pending,overdue};
    });
    result.push({id,title,items});
   }
   const isApproval=x=>x.route?.type==='training_plan_approval'||x.route?.type==='sop_approval'&&x.route.stage!=='rework';
   const approvals=d.items.filter(isApproval),director=r=>r.route.type==='sop_approval'&&(r.route.stage==='director'||d.can_see_director_approval&&r.route.stage==='publish');
   result.push({id:'tasks',title:'Поручения',items:d.items.filter(x=>!isApproval(x)&&(x.route?.type!=='training'||!known.has(x.route.id)))});
   if(d.can_see_approvals||approvals.some(x=>!director(x)))result.push({id:'approvals',title:'Согласования',items:approvals.filter(x=>!director(x))});
   if(d.can_see_director_approval||approvals.some(director))result.push({id:'director-approval',title:'Утверждение СОП',items:approvals.filter(director)});
   return result;
  }
  const same=(a,b)=>a.key===b.key&&sameEvidenceRoute(a.route,b.route)&&a.state===b.state&&a.pending===b.pending&&a.date===b.date&&a.due_on===b.due_on&&a.primary_action===b.primary_action&&JSON.stringify(a.actions??null)===JSON.stringify(b.actions??null)&&JSON.stringify(a.plan_actions??null)===JSON.stringify(b.plan_actions??null);
  async function openRecord(row,origin,documentField=null){
   if(!discard())return;const g=++generation;
   root.classList.add('lcux-has-detail','lcux-full-record');queue.inert=true;
   const body=el('div',undefined,'lcux-record');
   detail.replaceChildren(returnFromSheet('← Назад к поручению',()=>{if(discard()){generation++;root.classList.remove('lcux-full-record');queue.inert=narrow();preview(row,origin);}}),body);
   body.append(empty('Проверка доступа к источнику…'));
   try{
    const d=await read();if(g!==generation||!root.isConnected)return;
    const matches=groups(d).flatMap(x=>x.items).filter(x=>same(x,row));
    if(matches.length!==1){body.replaceChildren(empty('Дело изменилось или больше недоступно.'),button('Обновить список',refresh));return}
    const dest=documentField?matches[0][documentField]?.route:matches[0].route;
    if(!dest||documentField&&!sameEvidenceRoute(dest,row[documentField]?.route)){body.replaceChildren(empty('Связь с исходной записью изменилась.'),button('Обновить список',refresh));return}
    const target=el('div');body.replaceChildren(target);
    const opened=await openLinked(target,dest,{documentView:!!documentField,action:documentField?null:actionFor(row)[1],planStage:row.route?.stage,onSaved:row.route?.review_cycle?()=>refresh(row.key):refresh});
    if(!opened&&g===generation&&root.isConnected)body.replaceChildren(empty('Не удалось открыть выбранное дело.'));
   }catch(e){if(g===generation&&root.isConnected)body.replaceChildren(empty('Источник недоступен. Обновите список.'))}
  }
  function preview(row,origin){
   generation++;selection=row.key;root.classList.add('lcux-has-detail');root.classList.remove('lcux-full-record');queue.inert=narrow();
   for(const n of queue.querySelectorAll('.lcux-row')){if(n.dataset.key===row.key)n.dataset.selected='1';else delete n.dataset.selected;}
   const body=el('section',undefined,'lcux-summary'),facts=el('dl',undefined,'lcux-card-facts');
   const field=(k,v)=>{if(v===null||v===undefined||v==='')return;const n=el('div');n.append(el('dt',k),el('dd',v));facts.append(n)};
   body.append(el('div',row.type,'lcux-kind'),el('h2',row.title));const flag=el('span',row.overdue?'Просрочено':row.pending?'В плане':'История','lcux-card-badge');if(row.overdue)flag.dataset.late='1';body.append(flag);
   if(row.source==='learning'||row.source==='teaching'){field('Обучаемый',row.participant);field('Инструктор',row.instructor);}else{field('Ответственный',row.owner);field('Обучаемый',row.participant);field('Инструктор',row.instructor);}field('Рабочее место',row.workplace);field('Срок',row.no_deadline?'Не назначен':dateText(row.due_on||row.date));
   if(row.source){field('Занятие по плану',row.lesson?dateText(row.lesson)+(row.lesson_time?' в '+row.lesson_time:''):row.held_on?'Плановая дата не указана':'Дата не назначена');field('Проведено',row.held_on?dateText(row.held_on):null);field('Обучение завершено',row.completion_on?dateText(row.completion_on):null);}
   field('Редакция / раунд',row.approval_context);field('Состояние',row.state_label||state[row.state]||row.state);body.append(facts);
   for(const k of ['sop_ref','previous_ref'])if(row[k]?.route)body.append(button(row[k].label,()=>openRecord(row,origin,k),'lcux-doc-link'));
   if(row.actions?.length){const list=el('ul');for(const a of row.actions)list.append(el('li',a.label));body.append(list);}
   if(row.route)body.append(button(actionFor(row)[0],()=>openRecord(row,origin),'primary lcux-open'));
   detail.replaceChildren(button('← Назад к списку',()=>{if(discard()){returnList();origin?.focus()}},'lcux-quiet'),body);
   if(narrow())detail.scrollIntoView({block:'start'});
  }
  const teachingSummary=button('Итоги моих занятий',async()=>{
   if(!discard())return;const token=++generation,latest=await read();
   if(token!==generation||!root.isConnected||selected!=='teaching')return;
   const source=latest.training_roles?.teaching;
   if(!source)return;
   const byKey=new Map(source.groups.flatMap(g=>g.metrics)),stats=el('div','','lc9-analysis-focus');
   for(const key of ['actual_instructions','due_assigned','due_on_time','due_completed_late','participation_wait']){
    const label=byKey.get(key);if(!label)continue;
    const tile=el('section','','lc9-analysis-focus-card');tile.append(el('small',label),el('strong',source.totals[key]??'—'));stats.append(tile);
   }
   const facts=source.items.filter(x=>x.values.actual_instructions>0);
   const report=panel('Мои занятия за период',el('p',ruDate(source.from)+' — '+ruDate(source.to),'muted'),stats,
    el('p','Факты считаются по дате проведения. План и завершение относятся к назначениям со сроком в периоде. Подтверждение участия — на текущую дату.','lc9-analysis-note'),
    facts.length?table(['Дата','Операция','Обучаемый'],facts.map(x=>[ruDate(x.held_on),x.operation,x.person])):empty('За выбранный период нет фактов проведения.'));
   report.dataset.teachingPeriod='';root.classList.add('lcux-has-detail');queue.inert=narrow();
   detail.replaceChildren(button('← Назад к списку',()=>{if(discard()){returnList();teachingSummary.focus()}},'lcux-quiet'),report);
   if(narrow())detail.scrollIntoView({block:'start'});
  },'lcux-quiet');
  teachingSummary.hidden=true;
  function draw(preferredKey=null){
   returnList();const sets=groups(data);if(!sets.some(x=>x.id===selected))selected=sets[0].id;teachingSummary.hidden=selected!=='teaching'||!data.training_roles?.teaching;
   tabs.replaceChildren(...sets.map(x=>{const b=button(x.title+' · '+x.items.filter(y=>y.pending).length,()=>{if(discard()){selected=x.id;draw()}},'lcux-tab');b.setAttribute('aria-pressed',String(x.id===selected));return b}));
   const items=sets.find(x=>x.id===selected).items.filter(x=>filter==='all'||filter==='open'&&x.pending||filter==='late'&&x.overdue||filter==='history'&&!x.pending).sort((a,b)=>Number(b.overdue)-Number(a.overdue)||String(a.date??'9999-12-31').localeCompare(String(b.date??'9999-12-31'))||a.key.localeCompare(b.key));
   queue.replaceChildren();let first=null,preferred=null;
   for(const x of items){const n=el('div',undefined,'lcux-row');n.dataset.key=x.key;if(x.overdue)n.dataset.late='1';const b=button('',()=>{if(discard())preview(x,b)},'lcux-row-info');b.append(el('strong',x.title),el('small',[dateText(x.date),x.owner,x.overdue?'Просрочено':state[x.state]||x.state].filter(Boolean).join(' · ')));n.append(b);queue.append(n);first??=[x,b];if(x.key===preferredKey)preferred=[x,b]}
   if(!items.length)queue.append(empty('Нет дел за выбранный период'));
   if(preferred)preview(...preferred);else if(first&&!narrow())preview(...first);
  }
  async function refresh(preferredKey=null){if(!discard())return;const g=++generation;const next=await read();if(g!==generation)return;data=next;draw(preferredKey);}
  const f=pick('filter','Показать',[['open','Открытые'],['late','Просроченные'],['history','Завершённые'],['all','Все']],filter);f.querySelector('select').addEventListener('change',()=>{if(discard()){filter=f.querySelector('select').value;draw()}else f.querySelector('select').value=filter});
  const setPeriod=key=>async()=>{if(!discard())return;period=key==='upcoming'?upcoming(data?.day||today()):planBounds(data?.day||today(),key);from.querySelector('input').value=period.from;to.querySelector('input').value=period.to;await refresh()};
  toolbar.append(from,to,button('Применить',async()=>{if(discard()){period=periodField();await refresh()}}),button('Ближайшие 30 дней',setPeriod('upcoming')),button('Месяц',setPeriod('month')),button('Квартал',setPeriod('quarter')),button('Год',setPeriod('year')),f,teachingSummary);
  data=await read();const correct=planBounds(data.day,'month');if(correct.from!==period.from||correct.to!==period.to){period=correct;from.querySelector('input').value=period.from;to.querySelector('input').value=period.to;data=await read()}
  root.lcSelectPlanGroup=id=>{if(discard()&&groups(data).some(x=>x.id===id)){selected=id;draw();tabs.querySelector('[aria-pressed="true"]')?.focus();}};
  selected=groups(data).find(x=>x.id==='teaching'&&x.items.some(y=>y.pending))?.id||groups(data).find(x=>x.items.some(y=>y.pending))?.id||'tasks';draw();return root;
 }
 async function calendar(mode,personId=null){
  if(mode==='plan'&&!personId&&nativeLinks())return personalPlan();
  const month=fill(input('month','Месяц','month'),today().slice(0,7)),from=date('from','С даты',today()),to=date('to','По дату',plus(today(),30)),out=el('div'),root=el('div'),personal=mode==='plan';
  // A single authorized calendar projection drives all three LC9 views.
  // View and selection are UI state, not permission or scheduling changes.
  const nativeCalendar=!personal&&nativeLinks(),weekDate=date('week_date','Дата недели',today()),periodControls=el('div',undefined,'row'),modeControls=el('div',undefined,'row');
  const nativePlan=personal&&nativeLinks();
  let centerDay=today(),drawToken=0,planFilter='open',selectedDay='',calendarView='month',initialNativePlan=nativePlan,calendarFilter='all',calendarType='all';
  const filterBar=el('div',undefined,'row');filterBar.dataset.calendarFilters='';
  if(nativePlan){const b=planBounds(centerDay,'month');from.querySelector('input').value=b.from;to.querySelector('input').value=b.to}
  async function draw(priorPeriod=null){
   const native=nativeLinks(),token=++drawToken;
   const period=priorPeriod||(personal?{from:from.querySelector('input').value,to:to.querySelector('input').value}:calendarView==='week'?weekBounds(weekDate.querySelector('input').value):bounds(month.querySelector('input').value));
   if(priorPeriod){if(personal){from.querySelector('input').value=period.from;to.querySelector('input').value=period.to}else if(calendarView==='week'){const w=weekDate.querySelector('input');if(w.value<period.from||w.value>period.to)w.value=period.from}else month.querySelector('input').value=period.from.slice(0,7)}
   if(selectedDay&&(selectedDay<period.from||selectedDay>period.to))selectedDay='';
   const endpoint=query('calendar/view',{mode,...period,...(personId?{person_id:personId}:{})});
   if(native)out.replaceChildren(empty('Проверка событий выбранного периода…'));
   const d=await api(endpoint),sub=el('div'),list=el('div');
   if(token!==drawToken)return;
   // Correct the default range against the enterprise timezone once.
   if(initialNativePlan){
    initialNativePlan=false;const b=planBounds(d.day,'month');
    if(period.from!==b.from||period.to!==b.to){centerDay=d.day;return draw(b)}
   }
   let selectionToken=0;
   if(nativeCalendar&&!personId&&Array.isArray(d.calendar_contexts)){
    const scopeChoices=[['all','Все доступные'],['mine','Только мои'],['service','Служебные (не мои)'],...d.calendar_contexts.map(x=>['grant:'+x.id,x.label])];
    const types=[['all','Все типы'],...[...new Set(d.items.map(x=>x.type))].sort((a,b)=>a.localeCompare(b,'ru')).map(x=>[x,x])];
    // Do not widen a selected filter if its source disappears. Keep it
    // selected and show an empty result until the user chooses another.
    if(!scopeChoices.some(x=>x[0]===calendarFilter))scopeChoices.push([calendarFilter,'Выбранная область недоступна']);
    if(!types.some(x=>x[0]===calendarType))types.push([calendarType,calendarType+' · нет событий']);
    const scope=pick('calendar_scope','Область событий',scopeChoices,calendarFilter),kind=pick('calendar_type','Тип события',types,calendarType);
    const change=async()=>{if(!discard()){scope.querySelector('select').value=calendarFilter;kind.querySelector('select').value=calendarType;return}
     calendarFilter=scope.querySelector('select').value;calendarType=kind.querySelector('select').value;await draw(period)};
    scope.querySelector('select').addEventListener('change',change);kind.querySelector('select').addEventListener('change',change);
    filterBar.replaceChildren(scope,kind);
   }else filterBar.replaceChildren();
   const activeFilter=calendarFilter,activeType=calendarType;
   const inView=x=>!nativeCalendar||personId||((activeType==='all'||x.type===activeType)&&(activeFilter==='all'||(activeFilter==='mine'?x.calendar_filter?.mine===true:activeFilter==='service'?x.calendar_filter?.mine===false:x.calendar_filter?.contexts?.includes(activeFilter.slice(6)))));
   const visibleItems=d.items.filter(inView);
   const renderAgenda=(items,predicate)=>{
    const selection=selectionToken;
    const current=()=>token===drawToken&&selection===selectionToken&&list.isConnected;
    const openRow=native?row=>checkedSource(sub,row,{
     read:async()=>(await api(endpoint)).items.filter(x=>inView(x)&&predicate(x)),current,
     match:(a,b)=>a.state===b.state&&a.date===b.date&&a.time===b.time&&a.due_on===b.due_on,
     back:async()=>{await draw(period);if(nativeCalendar&&selectedDay)out.querySelector('[data-calendar-day="'+selectedDay+'"]')?.focus({preventScroll:true})},stale:()=>{if(current()){list.replaceChildren(empty('Событие или основание изменилось. Обновите выбранный период.'));sub.replaceChildren()}}
    }):null;
    const result=agenda(items,sub,openRow);
    if(nativeCalendar)result.querySelectorAll('tbody tr').forEach((row,i)=>{row.dataset.calendarKey=items[i].key});
    return result;
   };
   centerDay=d.day;
   const open=visibleItems.filter(x=>x.pending),late=visibleItems.filter(x=>x.overdue),periodLabel=calendarView==='week'?period.from+' — '+period.to:period.from.slice(0,7);
   const n=panel(personal?(personId?'План работы сотрудника':'Мой план работы'):(personId?'Календарь сотрудника · ':'Календарь · ')+periodLabel,el('p','Дата центра '+d.day+' · '+visibleItems.length+' событий · открыто '+open.length+' · просрочено '+late.length));
   if(nativeCalendar){n.dataset.calendarView=calendarView;n.classList.add('ux-calendar')}
   if(d.can_plan){const commands=el('div',undefined,'row');commands.append(button('Запланировать аудит',()=>scheduleEditor(sub,'audit'),'primary'),button('Запланировать оценку',()=>scheduleEditor(sub,'practical')));if(d.can_self_assign)commands.append(button('Запланировать самооценку',()=>selfAssign(sub,personId)));n.append(commands)}
   if(personal){
    if(d.can_self_plans)n.append(button('Самооценки TWI · назначения и история',()=>selfPlansPanel(sub,personId)));
    if(d.training_roles?.learning)n.append(trainingActivityPanel(d.training_roles.learning,'Я обучаюсь',sub));
    if(d.training_roles?.teaching)n.append(trainingActivityPanel(d.training_roles.teaching,'Я обучаю · инструктажи',sub));
    n.append(el('p','Открытые просроченные события до начала периода включаются в план. Календарь сохраняет выбранные границы.','muted'));
    const filter=pick('filter','Показать',[['open','Открытые и просроченные'],['all','Все события'],['late','Только просроченные']],native?planFilter:'open');
    const show=()=>{
     selectionToken++;if(native)sub.replaceChildren();
     const f=filter.querySelector('select').value;planFilter=f;
     const predicate=x=>f==='open'?x.pending:f==='late'?x.overdue:true,items=d.items.filter(predicate);
     if(d.training_roles?.teaching){
      const tasks=items.filter(x=>x.route?.type==='task');
      list.replaceChildren(panel('Задачи и поручения',renderAgenda(tasks,x=>predicate(x)&&x.route?.type==='task')),panel('Остальные события плана',renderAgenda(items.filter(x=>x.route?.type!=='task'),x=>predicate(x)&&x.route?.type!=='task')));
     }else list.replaceChildren(renderAgenda(items,predicate));
    };
    filter.querySelector('select').addEventListener('change',()=>{if(discard())show();else if(native)filter.querySelector('select').value=planFilter});n.append(filter);show();
   }else{
    const by=new Map();for(const item of visibleItems){if(!by.has(item.date))by.set(item.date,[]);by.get(item.date).push(item)}
    const dayLabel=day=>day.slice(8)+'.'+day.slice(5,7)+'.'+day.slice(0,4);
    const selectDay=(day,grid)=>{selectionToken++;selectedDay=day;sub.replaceChildren();const items=by.get(day)||[];for(const b of grid.querySelectorAll('[data-calendar-day]'))b.setAttribute('aria-pressed',String(b.dataset.calendarDay===day));const heading=el('h3',nativeCalendar?dayLabel(day)+' · Событий: '+items.length:day,nativeCalendar?'ux-cal-agenda':'');list.replaceChildren(heading,renderAgenda(items,x=>x.date===day));list.dataset.calendarDay=day};
    const showAll=()=>{selectionToken++;selectedDay='';sub.replaceChildren();delete list.dataset.calendarDay;if(nativeCalendar)n.querySelectorAll('[data-calendar-day][aria-pressed]').forEach(b=>b.setAttribute('aria-pressed','false'));list.replaceChildren(renderAgenda(visibleItems,()=>true))};
    if(calendarView!=='list'){
     const grid=el('div',undefined,'lc81-calendar'+(nativeCalendar?' ux-cal-grid':''));
     for(const name of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'])grid.append(el('span',name,'lc81-cal-weekday'+(nativeCalendar?' ux-cal-weekday':'')));
     const start=new Date(period.from+'T00:00:00Z'),offset=(start.getUTCDay()+6)%7;
     for(let i=0;i<offset;i++)grid.append(el('span',''));
     // Iterate civil dates, not day-of-month numbers: a week may span
     // two different months or calendar years.
     for(let day=period.from;day<=period.to;day=plus(day,1)){
      const items=by.get(day)||[],selected=day,cell=button('',()=>{if(discard())selectDay(selected,grid)},'lc81-cal-day'+(nativeCalendar?' ux-cal-day':''));
      cell.dataset.date=day;cell.setAttribute('aria-label',day+' · '+items.length+' событий');
      cell.append(el('strong',calendarView==='week'?day.slice(8)+'.'+day.slice(5,7):Number(day.slice(8))));
      // renderCalendarPreview from the reference: the first two actual
      // records, plus the remainder. Mobile retains only the day/count.
      if(nativeCalendar){
       cell.dataset.calendarDay=day;cell.dataset.count=String(items.length);cell.setAttribute('aria-pressed',String(day===selectedDay));
       if(items.length){
        cell.append(el('span',String(items.length),'ux-cal-count'));
        for(const x of items.slice(0,2)){const badge=el('span',x.type+' · '+x.title,'ux-cal-event');badge.title=x.title;badge.dataset.calendarKey=x.key;cell.append(badge)}
        if(items.length>2)cell.append(el('span','Ещё '+(items.length-2),'ux-cal-extra'));
       }
      }else cell.append(el('small',items.length?items.length+' событий':'—'));
      if(day===d.day)cell.dataset.today='1';if(items.some(x=>x.overdue))cell.dataset.late='1';grid.append(cell);
     }
     n.append(grid,button(calendarView==='week'?'Все события недели':'Все события месяца',()=>{if(discard())showAll()}));
     if(native&&selectedDay)selectDay(selectedDay,grid);else showAll();
    }else{
     n.append(el('p','Список всех доступных событий выбранного месяца. Срок обучения и дата занятия отображаются отдельными записями.','muted'));
     showAll();
    }
   }
   if(nativeCalendar){list.classList.add('ux-cal-list');list.dataset.calendarAgenda='1'}
   n.append(list,sub);out.replaceChildren(n);
  }
  const move=n=>async()=>{if(!discard())return;const field=month.querySelector('input'),m=field.value,d=new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7))-1+n,1));field.value=iso(d).slice(0,7);await draw()};
  const setPeriod=key=>async()=>{if(!discard())return;const b=nativePlan?planBounds(centerDay,key):presetBounds(centerDay,key);from.querySelector('input').value=b.from;to.querySelector('input').value=b.to;await draw()};
  const monthControls=[button('Предыдущий месяц',move(-1)),month,button('Следующий месяц',move(1))];
  const moveWeek=n=>async()=>{if(!discard())return;const f=weekDate.querySelector('input');f.value=plus(f.value,n*7);selectedDay='';await draw()};
  const weekControls=[button('Предыдущая неделя',moveWeek(-1)),weekDate,button('Следующая неделя',moveWeek(1))];
  const goToday=button('Сегодня',async()=>{if(!discard())return;selectedDay=centerDay;month.querySelector('input').value=centerDay.slice(0,7);weekDate.querySelector('input').value=centerDay;if(calendarView==='list')calendarView='month';syncCalendarControls();await draw();out.querySelector('[data-calendar-day="'+centerDay+'"]')?.focus({preventScroll:true})});
  const syncCalendarControls=()=>{
   periodControls.replaceChildren(...(calendarView==='week'?weekControls:monthControls),goToday);
   for(const b of modeControls.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.view===calendarView));
  };
  if(nativeCalendar){
   root.classList.add('lc9-ux-calendar');periodControls.classList.add('ux-cal-toolbar');
   for(const [key,label] of [['month','Месяц'],['week','Неделя'],['list','Список']]){
    const b=button(label,async()=>{
     if(key===calendarView||!discard())return;
     if(key==='week'){
      const m=month.querySelector('input').value,anchor=selectedDay|| (centerDay.slice(0,7)===m?centerDay:m+'-01');
      weekDate.querySelector('input').value=anchor;
     }else if(calendarView==='week')month.querySelector('input').value=weekDate.querySelector('input').value.slice(0,7);
     calendarView=key;selectedDay='';syncCalendarControls();await draw();
    });b.dataset.view=key;modeControls.append(b);
   }
   syncCalendarControls();
  }
  root.append(panel(personal?'Период личного плана':nativeCalendar?'Период календаря':'Выбор месяца',...(personal?[from,to,button('Месяц',setPeriod('month')),button('Квартал',setPeriod('quarter')),button('Год',setPeriod('year'))]:nativeCalendar?[modeControls,periodControls,filterBar]:monthControls),button('Обновить',async()=>{if(discard())await draw()},'primary')),out);
  await draw();return root;
 }

 // Account-local UI state, no persisted records, permissions or identities.
 // Manual dates stay manual; relative periods follow the enterprise day.
 let reportSelection=null,pendingMetric=null;
 const profileSelections=new Map();
 const resetReports=()=>{reportSelection=null;pendingMetric=null;profileSelections.clear();lc9AnalyticsRemember.clear();lc9AnalyticsSeries.clear()};
 const focusMetric=(id,scope)=>{pendingMetric={id,scope};const prior=reportSelection;reportSelection={...scope,preset:prior&&prior.from===scope.from&&prior.to===scope.to&&prior.unit_id===scope.unit_id?prior.preset:'custom'}};
 const presetBounds=(day,preset)=>{
  if(preset==='closed3'){const y=Number(day.slice(0,4)),m=Number(day.slice(5,7));return {from:iso(new Date(Date.UTC(y,m-4,1))),to:iso(new Date(Date.UTC(y,m-1,0)))}}
  if(preset==='three'||preset==='six'){const n=preset==='three'?3:6;return {from:iso(new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-n,1))),to:day}}
  const month=Number(day.slice(5,7)),start=preset==='year'?1:preset==='quarter'?Math.floor((month-1)/3)*3+1:month;
  return {from:day.slice(0,4)+'-'+String(start).padStart(2,'0')+'-01',to:day};
 };
 const metricText=m=>m.availability==='restricted'?'Недоступно по правам':m.denominator===null?fmt(m.value):m.denominator===0?'— · нет знаменателя':fmt(m.value)+' / '+fmt(m.denominator)+' · '+fmt(100*m.value/m.denominator)+'%';
 const priority={urgent:'Сначала проверить',review:'Требуется решение',plan:'Запланировать / настроить'};
 const basis={event:'Факт за период',cohort:'Когорта периода',current:'Текущее состояние'};
 const metricTable=(metrics,show)=>table(['Показатель','Значение','Основание','Действия'],metrics.map(m=>[m.label,metricText(m),basis[m.basis]||m.basis,m.availability==='restricted'?'—':button('Раскрыть расчёт',()=>show(m.id))]));
 // This workspace uses a selected leadership grant, not the combined
 // account permissions. Each change is revalidated by its dedicated route.
 async function leadershipEditor(host,grantId,afterChange,offset=0,mode='all'){
  const d=await api(query('lc9/leadership-management',{grant_id:grantId,offset})),n=panel('Управление подчинёнными и поручениями',el('p',d.role+' · '+d.day+' · начало новых связей сегодня. Последний день включительно.'));
  n.dataset.lc9LeadershipManagement='1';
  const base=(command,fields)=>({grant_id:grantId,command,...fields});
  const submit=async(f,command,fields,message)=>{
   await api('lc9/leadership-management/change',base(command,fields));f.lcResetForm?.();note(message);await afterChange();
  };
  const requireConfirm=f=>{if(!checked(f,'confirmed'))throw Error('Подтвердите выбранное действие')};
  const reason=()=>input('note','Основание');
  const confirmField=()=>check('confirmed','Подтверждаю действие и его область');
  const dated=(label,items,key,build,command,submitLabel,message)=>{
   if(!items.length)return empty('Нет доступных вариантов.');
   const selector=pick(key,label,items.map((x,i)=>[String(i),x.label||x.name]),'0'),until=date('valid_to','До (включительно)',items[0].valid_to),field=selector.querySelector('select'),dateField=until.querySelector('input');
   const sync=()=>{const x=items[Number(field.value)];dateField.min=d.day;dateField.max=x?.valid_to||d.day;dateField.value=x?.valid_to||d.day};
   field.addEventListener('change',sync);sync();
   return form([selector,until,reason(),confirmField()],submitLabel,async f=>{
    requireConfirm(f);const x=items[Number(value(f,key))];if(!x)throw Error('Выберите запись');
    await submit(f,command,{...build(x),valid_to:value(f,'valid_to'),note:value(f,'note')},message);
   });
  };
  const detail=el('div'),links=panel('Прямые подчинённые',el('p','Только штатные кадровые связи выбранного руководителя. Назначение связи не выдаёт доступ.'));
  const close=(x,command)=>{
   const until=date('valid_to','Последний день действия',d.day);until.querySelector('input').min=d.day;
   hostSet(detail,panel('Завершить связь',el('p','Действует до указанного дня включительно.'),form([until,reason(),confirmField()],'Завершить связь',async f=>{
    requireConfirm(f);await submit(f,command,{id:x.id,expected_revision:x.rev,valid_to:value(f,'valid_to'),note:value(f,'note')},'Период связи сокращён');
   })));
  };
  links.append(d.links.length?table(['Подчинённый','Подразделение','Смена','Состояние доступа','Срок','Действие'],d.links.map(x=>[x.name,x.unit,x.shift,x.confirmed?'Подтверждён':'Нет действующего доступа',x.valid_from+' — '+(x.valid_to||'без даты'),x.can_close?button('Завершить',()=>{if(discard())close(x,'close_direct')}):'—'])):empty('Нет прямых связей.'));
  const candidateLabels=d.candidates.map(x=>({...x,label:x.name+' · '+x.unit+(x.shift?' · '+x.shift:'')}));
  links.append(panel('Закрепить подчинённого',el('p','Выбираются только уже выданные штатные полномочия своей ветки, без чужих или занятых кадровых связей.','muted'),dated(d.subordinate_role,candidateLabels,'candidate',x=>({employment_id:x.employment_id,subject_grant_id:x.grant_id}),'assign_direct','Закрепить подчинённого','Прямая связь зарегистрирована')));
  if(mode!=='tasks')n.append(links);
  if(mode!=='tasks'&&d.can_substitute){
   const sub=panel('Временное замещение начальников смен',el('p','План замещения не выдаёт права. Для работы в замещаемой смене требуется отдельный запрос и независимое подтверждение администратора доступа.','muted'));
   sub.append(d.substitutions.current.length?table(['Основной начальник','Замещающий','До','Доступ','Действие'],d.substitutions.current.map(x=>[x.primary,x.replacement,x.valid_to,x.effective?'Подтверждён':'Требуется отдельный доступ',x.can_close?button('Сократить срок',()=>{if(discard())close(x,'close_substitute')}):'—'])):empty('Нет действующих или будущих замещений.'));
   sub.append(dated('Кого кем замещать',d.substitutions.pairs,'replacement',x=>({primary_employment_id:x.primary_employment_id,primary_grant_id:x.primary_grant_id,replacement_employment_id:x.replacement_employment_id,replacement_grant_id:x.replacement_grant_id}),'assign_substitute','Запланировать замещение','Замещение запланировано. Права не выданы'));
   n.append(sub);
  }
  const taskPanel=panel('Поручения подчинённым',el('p','Получатель должен иметь отдельно выданный личный доступ к своим задачам и плану. Поручение — обычное мероприятие, без дублирующих записей.'));
  if(d.recipients.length){
   const owner=pick('owner','Исполнитель',d.recipients.map(x=>[x.person_id,x.label||x.name]),d.recipients[0].person_id),due=date('due_on','Срок',d.day),ownerField=owner.querySelector('select'),dueField=due.querySelector('input');
   const sync=()=>{dueField.min=d.day;dueField.max=d.recipients.find(x=>x.person_id===ownerField.value)?.valid_to||d.day;if(dueField.value>dueField.max)dueField.value=dueField.max};
   ownerField.addEventListener('change',sync);sync();
   let requestId=crypto.randomUUID();
   taskPanel.append(form([input('title','Поручение и ожидаемый результат'),owner,due,pick('priority','Приоритет',[['normal','Обычный'],['major','Высокий'],['critical','Критический']],'normal'),confirmField()],'Назначить поручение',async f=>{
    requireConfirm(f);const x=d.recipients.find(x=>x.person_id===value(f,'owner'));if(!x)throw Error('Выберите исполнителя');
    await submit(f,'create_task',{request_id:requestId,owner_id:x.person_id,owner_grant_id:x.grant_id,title:value(f,'title'),due_on:value(f,'due_on'),priority:value(f,'priority')},'Поручение зарегистрировано');requestId=crypto.randomUUID();
   }));
  }else taskPanel.append(empty('Нет прямых подчинённых с подтверждённым личным доступом к задачам. Выдача доступа — отдельный процесс.'));
  if(d.result_recipients?.length){
   const owner=pick('result_owner','Исполнитель',d.result_recipients.map(x=>[x.person_id,x.label||x.name]),d.result_recipients[0].person_id);
   const reviewer=pick('result_reviewer','Назначенный проверяющий',[]),due=date('result_due','Срок исполнения',d.day),reviewDue=date('result_review_due','Срок проверки (необязательно)','');
   const ownerField=owner.querySelector('select'),reviewerField=reviewer.querySelector('select'),dueField=due.querySelector('input'),reviewDate=reviewDue.querySelector('input');
   reviewDate.required=false;reviewDate.min=d.day;
   const sync=()=>{const x=d.result_recipients.find(y=>y.person_id===ownerField.value);if(!x)return;dueField.min=d.day;dueField.max=x.valid_to;if(dueField.value>x.valid_to)dueField.value=x.valid_to;reviewerField.replaceChildren(new Option('Выберите проверяющего',''),...x.reviewers.map(y=>new Option(y.label||y.name,y.id)));reviewerField.required=true};
   ownerField.addEventListener('change',sync);sync();let requestId=crypto.randomUUID();
   taskPanel.append(panel('Поручение с приёмкой результата',form([input('result_title','Название поручения'),owner,due,reviewer,reviewDue,input('result_instruction','Ожидаемый результат'),pick('result_priority','Приоритет',[['normal','Обычный'],['major','Высокий'],['critical','Критический']],'normal'),confirmField()],'Назначить с проверкой результата',async f=>{
    requireConfirm(f);const x=d.result_recipients.find(y=>y.person_id===value(f,'result_owner'));if(!x||!x.reviewers.some(y=>y.id===value(f,'result_reviewer')))throw Error('Выберите исполнителя и проверяющего');
    await submit(f,'create_task',{request_id:requestId,owner_id:x.person_id,owner_grant_id:x.grant_id,title:value(f,'result_title'),due_on:value(f,'result_due'),priority:value(f,'result_priority'),result_review:{reviewer_id:value(f,'result_reviewer'),review_due_on:value(f,'result_review_due')||null,instruction:value(f,'result_instruction')}},'Поручение зарегистрировано');requestId=crypto.randomUUID();
   })));
  }
  const taskDetail=x=>{
   const q=x.result_review;
   const t=panel('Поручение · '+x.title,el('p',x.owner+' · до '+x.due_on+' · '+(q?.label||state[x.state]||x.state)),el('p',x.result||'Фактический результат ещё не зарегистрирован.'));
   if(q){
    t.append(el('p','Проверяющий: '+(q.reviewer||'Недоступно')+' · срок '+(q.review_due_on||'не назначен')),el('p',q.instruction));
    if(!q.owner_live)t.append(el('p','Исполнитель утратил действующее полномочие. Требуется явная передача.'));
    if(q.can_decide)t.append(button('Проверить результат',()=>openLinked(detail,{type:'task',id:x.id}),'primary'));
    t.append(table(['Дата','Действие','Результат / основание'],q.history.map(h=>[h.at,h.command,h.note||'—'])));
   }
   if(x.history.length)t.append(table(['Дата','Прежний исполнитель','Новый исполнитель','Основание'],x.history.map(h=>[h.at,h.previous,h.owner,h.reason])));
   if(x.verification.length)t.append(table(['Дата','Результат проверки','Основание'],x.verification.map(h=>[h.checked_at,h.outcome,h.evidence_note])));
   const command=(f,k,extra)=>{requireConfirm(f);return submit(f,k,{id:x.id,expected_revision:x.rev,note:value(f,'note'),...extra},'Решение зарегистрировано')};
   if(x.handoff.length)t.append(panel('Передача поручения',form([pick('new_owner','Новый исполнитель',x.handoff.map(y=>[y.person_id,y.label||y.name])),reason(),confirmField()],'Передать поручение',async f=>{
    const y=x.handoff.find(y=>y.person_id===value(f,'new_owner'));if(!y)throw Error('Выберите исполнителя');await command(f,'handoff_task',{owner_id:y.person_id,owner_grant_id:y.grant_id});
   })));
   if(q?.can_assign){const reviewDue=date('review_due_on','Срок проверки (необязательно)',q.review_due_on||'');reviewDue.querySelector('input').required=false;reviewDue.querySelector('input').min=d.day;
    t.append(panel('Переназначить проверяющего',form([pick('reviewer_id','Проверяющий',q.choices.map(y=>[y.id,y.label||y.name]),q.reviewer_id),reviewDue,reason(),confirmField()],'Сохранить назначение',f=>command(f,'review_assign_task',{reviewer_id:value(f,'reviewer_id'),review_due_on:value(f,'review_due_on')||null}))));
   }
   if(x.can_verify)t.append(panel('Независимая проверка эффекта',form([pick('outcome','Результат',[['effective','Подтверждён'],['ineffective','Не подтверждён'],['insufficient','Недостаточно данных']],'effective'),reason(),confirmField()],'Зарегистрировать проверку',f=>command(f,'verify_task',{outcome:value(f,'outcome')}))));
   if(x.can_cancel)t.append(panel('Отмена',form([reason(),confirmField()],'Отменить поручение',f=>command(f,'cancel_task',{}))));
   hostSet(detail,t);
  };
  taskPanel.append(el('p','Доступно записей: '+d.tasks.total+(d.tasks.restricted?' · часть источников вне текущей цепочки, полная сводка недоступна':'')));
  taskPanel.append(d.tasks.items.length?table(['Поручение','Исполнитель','Срок','Состояние','Действие'],d.tasks.items.map(x=>[x.title,x.owner,x.due_on,x.result_review?.label||state[x.state]||x.state,button('Карточка поручения',()=>{if(discard())taskDetail(x)})])):empty('Нет доступных поручений.'));
  const paging=el('div',undefined,'row');
  if(offset>0)paging.append(button('Предыдущие поручения',()=>{if(discard())return leadershipEditor(host,grantId,afterChange,Math.max(0,offset-d.tasks.limit),mode)}));
  if(offset+d.tasks.limit<d.tasks.total)paging.append(button('Следующие поручения',()=>{if(discard())return leadershipEditor(host,grantId,afterChange,offset+d.tasks.limit,mode)}));
  taskPanel.append(paging);
  if(mode!=='people')n.append(taskPanel);n.append(detail);hostSet(host,n);
 }
 // UX-1a. Transferred from 01-dashboard-original/preview/index.html:
 // dashPanel, dashFigure, dashLine and compact-main/primary/side.
 // Reference SHA256 d415e78d2490696c0e2ea46e4b773ecc29d4a276f101c83ef9ecc256a5dc5c34.
 // The demo record arrays, dates, roles and showDashDetails are NOT copied.
 function dashPanel(h,title,sub){
  const box=el('section','','dash-panel'),head=el('header','','dash-panel-head');head.append(el('h2',title));if(sub)head.append(el('p',sub));box.append(head);h.append(box);return box;
 }
 const dashboardTitles={
  LC81_TWI_INTERNAL_TRAINER:'Сводка внутреннего тренера',LC81_TWI_CHIEF_ENGINEER:'Сводка главного инженера',
  LC81_TWI_SAFETY_HEAD:'Сводка охраны труда',LC81_TWI_UNIT_HEAD:'Сводка подразделения',
  LC81_TWI_LINE_MANAGER:'Сводка подразделения',LC81_TWI_PRODUCTION_HEAD:'Сводка цеха',
  LC81_TWI_PRODUCTION_DIRECTOR:'Сводка директора производства',LC81_TWI_COMMERCIAL_DIRECTOR:'Сводка коммерческой службы',
  LC81_TWI_DIRECTOR:'Сводка предприятия',LC81_TWI_TWI_PORTAL_HEAD:'Сводка владельца центра'
 };
 // Original palette; translate server statuses, never infer a deadline
 // from a missing fact. A neutral unconfirmed state is not a warning.
 const dashStatuses={gap:'#cc724a',fact:'#247d69',effective:'#247d69',verified:'#247d69',open:'#527fa2',planned:'#527fa2',in_progress:'#527fa2',overdue:'#bd443c',draft:'#8a99ad',review:'#b38439',approved:'#8868a9',implemented:'#477f9d',ineffective:'#cc724a',unavailable:'#a7b3c2',no_assignment:'#a7b3c2',no_fact:'#8294a8',unconfirmed:'#a7b3c2',remaining:'#8294a8',cancelled:'#a7b3c2'};
 function dashFigure(host,section,open){
  const scopes=section.unit_breakdown;if(!scopes?.length)return;
  const leg=el('div','','dash-legend');
  for(const st of section.statuses.filter(st=>st.count>0)){const point=el('span',st.label),dot=el('i');dot.style.background=dashStatuses[st.key]||'#8294a8';point.prepend(dot);leg.append(point);}
  host.append(leg);
  const max=Math.max(1,...scopes.map(u=>u.total));
  for(const u of scopes){
   const entry=el('div','','dash-bar-row'),label=el('div','','dash-bar-caption');label.append(el('strong',u.name),el('span',u.total+' всего'));
   const track=el('div','','dash-track');
   for(const st of u.statuses){if(!st.count)continue;
    const seg=button(String(st.count),()=>open(section.id,st.key,'',0,u.id),'dash-segment');seg.style.width=(st.count*100/max)+'%';seg.style.background=dashStatuses[st.key]||'#8294a8';seg.setAttribute('aria-label',u.name+' · '+st.label+': '+st.count);seg.dataset.lc9UxUnit=u.id;seg.dataset.lc9UxState=st.key;seg.dataset.count=String(st.count);seg.dataset.roleMetricSection=section.id;seg.dataset.roleMetricStatus=st.key;seg.dataset.roleMetricUnit=u.id;track.append(seg);
   }
   entry.append(label,track);host.append(entry);
  }
 }
 function dashLine(host,section,open){
  const line=el('div','','dash-op-line'),header=el('div','','dash-op-head');header.append(el('strong','Состояние записей'),el('span',section.total+' всего'));line.append(header);
  const track=el('div','','dash-op-meter');track.setAttribute('aria-hidden','true');
  const list=el('div','','dash-op-counts');
  for(const st of section.statuses){
   if(st.count){const segment=el('i');segment.style.flex=String(st.count);segment.style.background=dashStatuses[st.key]||'#8294a8';track.append(segment);}
   const b=button(st.label+' · '+st.count,()=>open(section.id,st.key),'lc81-number-link dash-pill '+(st.key==='overdue'&&st.count?'urgent':st.key==='fact'&&st.count?'covered':''));b.dataset.lc9RoleStatus=st.key;b.dataset.roleMetricSection=section.id;b.dataset.roleMetricStatus=st.key;b.dataset.count=String(st.count);list.append(b);
  }
  if(section.total&&!section.unit_breakdown?.length)line.append(track);else if(!section.total)list.append(el('span','Нет записей','dash-eyebrow'));
  line.append(list);host.append(line);return line;
 }
 function dashAnalytics(host,model,selectEvidence){
  const insightButton=(label,x,cls='')=>{const b=button(label,()=>selectEvidence(x.id),cls);b.dataset.uxInsightId=x.id;b.dataset.count=x.count;b.dataset.value=x.value??'';b.dataset.denominator=x.denominator??'';return b};
    const block=el('div','','ux-audit-analytics');block.dataset.uxAuditAnalytics='';host.append(block);
    if(!model||model.availability!=='available'){dashPanel(block,'Динамика аудита первого уровня',model?.reason||'Нет данных в разрешённой проекции.');return}
    if(!model.groups.length){dashPanel(block,'Динамика аудита первого уровня','За выбранный период нет завершённых аудитов в разрешённой области.');return}
    const tabs=el('div','','ux-analysis-tabs'),body=el('div');block.append(tabs,body);
    // Presentation only; retain version_id, method codes and evidence keys.
    const caption=v=>auditMethodName(v.method)+' · версия '+v.version;
    function drawGroup(v){
     body.replaceChildren();for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.version===v.version_id));
     if(v.availability!=='available'){dashPanel(body,'Методика '+caption(v),'Нет полной разрешённой проекции ответов этой версии.');return}
     const grid=el('div','','dash-body-grid');body.append(grid);
     const trend=dashPanel(grid,'Динамика аудита первого уровня','Доля соответствующих критериев среди всех реально проверенных. Версии не смешиваются; порог не задан.');
     const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 540 175');svg.setAttribute('role','img');svg.setAttribute('aria-label','Динамика выполнения критериев. Точные значения в строке ниже.');
     const svgNode=(tag,attrs,txt)=>{const a=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs).forEach(([k,v])=>a.setAttribute(k,v));if(txt)a.textContent=txt;svg.append(a);return a};
     const points=v.months,sx=i=>51+i*466/Math.max(1,points.length-1),sy=score=>145-score*1.22;
     for(const q of [0,50,100]){svgNode('line',{x1:49,x2:519,y1:sy(q),y2:sy(q),stroke:'#dfe7ed'});svgNode('text',{x:3,y:sy(q)+4,fill:'#53657b','font-size':15},q+'%')}
     points.forEach((v,i)=>{if(v.score===null)return;const prev=points[i-1];if(prev?.score!=null)svgNode('line',{x1:sx(i-1),y1:sy(prev.score),x2:sx(i),y2:sy(v.score),stroke:'#24766b','stroke-width':3});svgNode('circle',{cx:sx(i),cy:sy(v.score),r:5,fill:'#24766b'})});
     trend.append(svg);
     const nums=el('div','','dash-trend-nums'),monthLabel=m=>m.slice(5)+'.'+m.slice(0,4);
     for(const q of points){const b=insightButton('',q);b.append(el('strong',monthLabel(q.month)),el('span',q.score===null?'Нет данных':fmt(q.score)+'% · '+q.passed+'/'+q.observed),el('small',q.count+' аудитов'));nums.append(b)}
     trend.append(nums,el('p','Аудитов с бинарными наблюдениями: '+v.count+' из '+v.total+' · соответствуют '+v.passed+' из '+v.observed+' критериев.','ux-insight-note'));
     const pareto=dashPanel(grid,'Частые отклонения','Количество аудитов с ответом «Нет» на критерий; один аудит может содержать несколько отклонений.');
     for(const q of v.pareto){const b=insightButton('',q,'dash-pareto'),rail=el('i');b.append(el('strong',q.label),el('span',q.count+' из '+q.total));rail.style.width=q.count*100/Math.max(1,q.total)+'%';b.append(rail);pareto.append(b)}
     if(!v.pareto.length)pareto.append(empty(v.count?'В выбранном срезе нет зарегистрированных отклонений.':'Нет фактических наблюдений.'));
     const heat=dashPanel(body,'Аудиты по инструкторам','В клетке число завершённых аудитов с бинарными наблюдениями, не число инструктажей. Нажмите клетку для списка.');
     if(v.people===null)heat.append(empty('Нет разрешённого поимённого среза.'));
     else if(!v.people.length)heat.append(empty('Нет фактических наблюдений.'));
     else{
      const t=el('table','','dash-table dash-heat'),head=el('thead'),h=el('tr');for(const label of ['Инструктор',...points.map(q=>monthLabel(q.month))])h.append(el('th',label));head.append(h);t.append(head);
      const tb=el('tbody');for(const person of v.people){const tr=el('tr');tr.append(el('th',person.label));for(const q of person.months){const cell=el('td');if(q.count){const b=insightButton(String(q.count),q,'heat-cell');b.style.background=['#e2eeee','#c7e4dc','#9ecfc4'][Math.min(2,q.count-1)];b.setAttribute('aria-label',person.label+' · '+monthLabel(q.month)+' · '+q.count+' аудитов');cell.append(b)}else cell.append(el('span','—'));tr.append(cell)}tb.append(tr)}t.append(tb);const scroll=el('div','','dash-scroll');scroll.tabIndex=0;scroll.setAttribute('aria-label','Аудиты по инструкторам и месяцам');scroll.append(t);heat.append(scroll);
     }
     const repeats=dashPanel(body,'Повторные отклонения','Одинаковый критерий у инструктора, по той же операции и редакции, минимум в двух разных связанных фактах инструктажа.');
     if(v.repeated===null)repeats.append(empty('Нет разрешённого поимённого среза.'));
     else if(!v.repeated.length)repeats.append(empty(v.count?'Подтверждённых повторений по связанным фактам не зафиксировано.':'Нет фактических наблюдений.'));
     else for(const q of v.repeated){const b=insightButton('',q,'ux-repeat-row');b.append(el('strong',q.person),el('span',q.criterion),el('small',q.context+' · '+q.fact_count+' разных фактов · '+q.count+' аудитов'+(q.unlinked?' · без связи: '+q.unlinked:'')));repeats.append(b)}
    }
    for(const v of model.groups){const b=button(caption(v),()=>drawGroup(v));b.dataset.version=v.version_id;tabs.append(b)}
    drawGroup(model.groups.find(v=>v.availability==='available'&&v.method==='TWI_L1_APP13')||model.groups.find(v=>v.availability==='available')||model.groups[0]);
   }
 // LC9 analytics view: presentation over existing authorized projections.
 // IDs, counts, denominators and evidence routes remain server-issued.
 const topics=[['overview','Обзор'],['training','Обучение'],['audit','Аудиты'],['sop','СОП'],['skills','Компетенции']];
 // Presentation only. This table never grants a section or a record.
 const analysisProfiles={
  INTERNAL_TRAINER:{title:'Аналитика внутреннего тренера',question:'Где обучение срывается и какие критерии аудита чаще не выполняются?',tabs:['training','audit','sop','skills'],signals:['instructors','audit_completed_period'],status:'overdue'},
  UNIT_HEAD:{title:'Аналитика подразделения',question:'Какие обучения и оценки отстают в моём подразделении?',tabs:['training','skills','sop','audit'],signals:['training','instructors','skills_matrix_current','trainer_audit_watch'],status:'overdue'},
  LINE_MANAGER:{title:'Аналитика руководителя сотрудников',question:'Где не хватает результатов обучения и практических оценок?',tabs:['training','skills','sop','audit'],signals:['training','skills_matrix_current','trainer_audit_watch'],status:'overdue'},
  CHIEF_ENGINEER:{title:'Аналитика главного инженера',question:'В каких отделах инженерной службы откладывается пересмотр СОП?',tabs:['sop','training','audit'],signals:['sop_review_dates','trainer_audit_watch'],status:'overdue',preferred:'sop_review_dates'},
  SAFETY_HEAD:{title:'Аналитика охраны труда',question:'По каким операциям нет действующего СОП и какие документы ждут моего решения?',tabs:['sop'],signals:['sop','approvals'],status:'no_fact'},
  DIRECTOR:{title:'Аналитика директора предприятия',question:'Где задерживается подготовка СОП? Утверждение и ввод показаны раздельно.',tabs:['sop','training'],signals:['director_approvals','director_publications'],preferred:'sop'},
  PRODUCTION_HEAD:{title:'Аналитика начальника цеха',question:'Какие смены отстают и где не хватает сотрудников с допуском?',tabs:['training','skills','sop','audit'],signals:['shift_coverage','shift_training'],status:'gap'},
  PRODUCTION_DIRECTOR:{title:'Аналитика директора производства',question:'В каких областях производства есть отставание или нехватка допусков?',tabs:['training','skills','sop','audit'],signals:['shift_coverage','trainer_audit_watch'],status:'gap'},
  COMMERCIAL_DIRECTOR:{title:'Аналитика коммерческого директора',question:'Где в коммерческой службе отстаёт обучение или не подтверждено покрытие смен?',tabs:['training','skills','sop','audit'],signals:['shift_coverage','trainer_audit_watch'],status:'gap'},
  TWI_PORTAL_HEAD:{title:'Аналитика руководителя портала',question:'В каких подразделениях накапливаются отклонения и что повторяется?',tabs:['training','audit','sop','skills'],signals:['trainer_audit_watch','instructors','audit_completed_period'],status:'overdue'}
 };
 const analysisProfile=code=>analysisProfiles[(code||'').replace(/^LC81_TWI_/,'')]||null;
 const topicOf=s=>/^(audit|trainer_audit|annual)/.test(s)?'audit':/^(sop|familiarization|frv|director_|approvals|production_area_sop)/.test(s)?'sop':/^(shift_coverage|shift_matrix|skill|practic)/.test(s)?'skills':/^(training|shift_training|production_area_training|twi_|instructor|activity:)/.test(s)?'training':'overview';
 const topicForNode=(n,fallback='overview')=>n.matches('[data-ux-audit-analytics],[data-ux-audit-methods]')?'audit':fallback;
 const monthShort=new Intl.DateTimeFormat('ru-RU',{month:'short',timeZone:'UTC'});
 const monthCaption=m=>/^\d{4}-\d{2}$/.test(m)?monthShort.format(new Date(m+'-01T00:00:00Z')).replace('.','')+' '+m.slice(2,4):m;
 const ruDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s??'')?s.split('-').reverse().join('.'):s;
 const lastDay=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),0)).toISOString().slice(0,10);
 const nextMonth=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5,7),1)).toISOString().slice(0,7);
 const lc9AnalyticsRemember=new Map(),lc9AnalyticsSeries=new Map();
 function analyticsArea({key,caption,from,to,model,open,clear=()=>{},panels,defaultTopic='training',profile=null,asOf=null}){
  const outer=el('section','','lc9-analysis-workspace'),nav=el('div','','lc9-analysis-nav'),body=el('div','','lc9-analysis-body');
  outer.dataset.lc9AnalysisWorkspace='';if(profile)outer.dataset.lc9AnalysisProfile=profile.title;nav.setAttribute('aria-label','Разделы аналитики');
  const scope=el('div','','lc9-analysis-context');scope.append(el('span',caption||'Разрешённая область'),el('span',ruDate(from)+' — '+ruDate(to)));
  const allowedTabs=profile?['overview',...profile.tabs.filter(id=>(panels.get(id)?.length||model?.series?.some(s=>s.availability==='available'&&topicOf(s.id)===id)))]:topics.map(([id])=>id);
  const selectedSeries=lc9AnalyticsSeries.get(key)||new Map();lc9AnalyticsSeries.set(key,selectedSeries);const previousTab=lc9AnalyticsRemember.get(key);let active=allowedTabs.includes(previousTab)?previousTab:'overview';
  const resetPick=()=>{for(const n of body.querySelectorAll('[data-analytics-pick]'))n.setAttribute('aria-pressed','false')};
  function showEvidence(v,label,b){
   resetPick();b.setAttribute('aria-pressed','true');open(v.id,0,label);
  }
  function chart(s,host){
   if(!s||s.availability!=='available')return;
   const box=el('div','','lc9-analysis-grid'),left=el('section','','lc9-analysis-panel'),right=el('section','','lc9-analysis-panel');
   left.append(el('h3',s.title),el('p',s.basis,'lc9-analysis-note'));
   const labels=el('div','','lc9-analysis-legend');s.metrics.forEach((m,i)=>{const a=el('span',m.label);a.dataset.tone=String(i%4);labels.append(a)});left.append(labels);
   const monthly=s.months??[],unitRows=(s.units??[]).filter(r=>s.metrics.some(m=>r.values[m.key].count>0));
   const max=Math.max(1,...monthly.flatMap(r=>s.metrics.map(m=>r.values[m.key].count)));
   const inspect=(v,label,text,tone=0)=>{
    let b; b=button(text,()=>showEvidence(v,label,b),'lc9-analysis-mark');b.dataset.analyticsPick='';b.dataset.periodEvidence=v.id;b.dataset.count=v.count;b.dataset.tone=tone;b.setAttribute('aria-pressed','false');b.setAttribute('aria-label',label+' · '+v.count+' записей');return b;
   };
   if(monthly.some(r=>s.metrics.some(m=>r.values[m.key].count>0))){
    const sc=el('div','','lc9-analysis-chart-scroll'),plot=el('div','','lc9-analysis-chart');
    plot.style.setProperty('--months',monthly.length);sc.tabIndex=0;sc.setAttribute('aria-label','Динамика по месяцам');
    for(const r of monthly){
     const column=el('div','','lc9-analysis-month'),bars=el('div','','lc9-analysis-month-bars');
     s.metrics.forEach((m,i)=>{const v=r.values[m.key],b=inspect(v,monthCaption(r.label)+' · '+m.label,String(v.count),i),track=el('span','','lc9-analysis-fill');track.style.setProperty('--size',(v.count/max*83)+'%');track.setAttribute('aria-hidden','true');b.append(track);bars.append(b)});
     column.append(bars,el('small',monthCaption(r.label)));plot.append(column);
    }
    sc.append(plot);left.append(sc);
   }else left.append(empty('Нет датированных записей за этот период.'));
   if(s.sparse)left.append(el('p','За длинный период показаны месяцы, в которых есть записи.','lc9-analysis-note'));
   if(unitRows.length>1){
    const metric=s.metrics.find(m=>m.key==='fact')||s.metrics[0];
    const maxUnit=Math.max(1,...unitRows.map(r=>r.values[metric.key].count));
    right.append(el('h3','По подразделениям'),el('p',metric.label+' · за выбранный период','lc9-analysis-note'));
    for(const r of [...unitRows].sort((a,b)=>b.values[metric.key].count-a.values[metric.key].count||a.label.localeCompare(b.label,'ru'))){
     const v=r.values[metric.key],b=inspect(v,r.label+' · '+metric.label,'',s.metrics.indexOf(metric)),line=el('span','','lc9-analysis-unit-label'),bar=el('span','','lc9-analysis-unit-bar'),fill=el('i');
     line.append(el('span',r.label),el('strong',String(v.count)));fill.style.width=v.count/maxUnit*100+'%';bar.append(fill);bar.setAttribute('aria-hidden','true');b.classList.add('lc9-analysis-unit');b.append(line,bar);right.append(b);
    }
    box.append(left,right);
   }else{box.classList.add('single');box.append(left)}
   host.append(box);
  }
  function draw(){
   for(const b of nav.children)b.setAttribute('aria-pressed',String(b.dataset.topic===active));
   body.replaceChildren();
   const all=(model?.series??[]).filter(s=>s.availability==='available');
   let series=all.filter(s=>topicOf(s.id)===(active==='overview'?defaultTopic:active));
   if(active==='overview'&&!series.length)series=all.slice(0,1);
   const s=series.find(v=>v.id===selectedSeries.get(active))||series.find(v=>v.id===profile?.preferred)||series[0];
   if(s)body.dataset.lc9PeriodAnalytics='';else delete body.dataset.lc9PeriodAnalytics;
   if(active==='overview'&&profile)body.append(el('p',profile.question,'lc9-analysis-question'));
   const baseCohorts=all.filter(x=>x.id.startsWith('activity:')).sort((x,y)=>Number(y.id.startsWith('activity:shift:'))-Number(x.id.startsWith('activity:shift:'))||x.title.localeCompare(y.title,'ru'));
   if(baseCohorts.length&&active==='overview'){
    for(const n of panels.get('overview')||[])body.append(n);
    const openTotal=(v,label)=>{const b=button(String(v.count),()=>showEvidence(v,label,b),'lc81-number-link');b.dataset.analyticsPick='';b.dataset.periodEvidence=v.id;b.dataset.count=v.count;b.setAttribute('aria-pressed','false');b.setAttribute('aria-label',label+': '+v.count);return b};
    body.append(panel('Сравнение смен и подразделений',el('p','За выбранный период. Срок и дата проведения считаются отдельно. Смены и отдельные области не складываются между собой.','lc9-analysis-note'),
     table(['Смена / подразделение','План по дате','Факт проведения'],baseCohorts.map(x=>[x.title,openTotal(x.total.plan,x.title+' · План по дате'),openTotal(x.total.fact,x.title+' · Факт проведения')]))));
    return;
   }
   if(baseCohorts.length&&active==='training'){
    const selected=baseCohorts.find(x=>x.id===selectedSeries.get('cohort'))||baseCohorts[0];
    const byDeadline=all.find(x=>x.id==='training_due:'+selected.id),mode=selectedSeries.get('cohort_mode')||'volume',section=mode==='due'&&byDeadline?byDeadline:selected;
    const choices=el('div','','lc9-analysis-subnav'),modes=el('div','','lc9-analysis-subnav');
    choices.setAttribute('aria-label','Смена или подразделение');modes.setAttribute('aria-label','Способ анализа');
    for(const x of baseCohorts){const b=button(x.title,()=>{if(discard()){clear();selectedSeries.set('cohort',x.id);draw()}},'lc9-analysis-tab');b.setAttribute('aria-pressed',String(x===selected));choices.append(b)}
    for(const [id,title] of [['volume','План и факт'],['due','Выполнение в срок']]){const b=button(title,()=>{if(discard()){clear();selectedSeries.set('cohort_mode',id);draw()}},'lc9-analysis-tab');b.setAttribute('aria-pressed',String(mode===id));modes.append(b)}
    body.append(choices,modes);chart(section,body);
    for(const n of panels.get(active)||[])body.append(n);
    return;
   }
   if(active==='overview'&&s&&asOf){
    // Compare only two complete adjacent months. Do not silently skip a zero
    // month or treat a partly loaded/custom range as comparable.
    const ms=(s.months||[]).filter(r=>r.label+'-01'>=from&&r.label<asOf.slice(0,7)&&lastDay(r.label)<=to);
    const prev=ms.at(-2),last=ms.at(-1),metric=s.metrics.find(m=>m.key==='fact');
    if(prev&&last&&metric&&nextMonth(prev.label)===last.label&&s.comparable!==false){
     const x=prev.values[metric.key],v=last.values[metric.key],change=v.count-x.count;
     const summary=el('div','','lc9-analysis-signal'),copy=el('div');
     copy.append(el('small',metric.label+' · два полных месяца'),el('strong',monthCaption(prev.label)+' '+x.count+' → '+monthCaption(last.label)+' '+v.count+' ('+(change>0?'+':'')+change+')'));
     const actions=el('div','','row');for(const [r,m] of [[prev,x],[last,v]]){const b=button(monthCaption(r.label),()=>showEvidence(m,monthCaption(r.label)+' · '+metric.label,b));b.dataset.analyticsPick='';b.dataset.periodEvidence=m.id;b.dataset.count=m.count;b.setAttribute('aria-pressed','false');actions.append(b)}
     summary.append(copy,actions);body.append(summary);
    }
   }
   if(active==='overview'&&profile)for(const n of panels.get(active)||[])body.append(n);
   if(series.length>1){
    const controls=el('div','','lc9-analysis-subnav');controls.setAttribute('aria-label','Показатель');
    for(const v of series){const b=button(v.title,()=>{if(!discard())return;clear();selectedSeries.set(active,v.id);draw()},'lc9-analysis-tab');b.setAttribute('aria-pressed',String(s===v));controls.append(b)}
    body.append(controls);
   }
   if(s)chart(s,body);
   if(active!=='overview'||!profile)for(const n of panels.get(active)||[])body.append(n);
   if(!s&&!body.children.length)body.append(empty('Нет доступных показателей в выбранном срезе.'));
  }
  for(const [id,title] of topics.filter(([id])=>allowedTabs.includes(id))){const b=button(title,()=>{if(active===id||!discard())return;clear();active=id;lc9AnalyticsRemember.set(key,id);draw()},'lc9-analysis-tab');b.dataset.topic=id;nav.append(b)}
  outer.append(scope,nav,body);draw();return outer;
 }
 // A dedicated operational queue in the trainer's exact dashboard grant.
 // Back restores the same page, filter, scroll and row focus after re-read.
 function trainerAuditWorkspace(s,initial,current){
  const n=el('section','','dash-panel trainer-audit-workspace'),head=el('header','','dash-panel-head'),tabs=el('div','','trainer-audit-tabs'),filters=el('div','','trainer-audit-filters'),layout=el('div','','trainer-audit-layout'),list=el('div','','trainer-audit-list'),detail=el('section','','trainer-audit-detail'),statusLine=el('p','','muted'),pager=el('div','','trainer-audit-pager');
  n.dataset.trainerAuditQueue='1';head.append(el('h2','Просроченные / ближайшие аудиты'),el('p','Мои назначения · ближайшие 7 календарных дней. Проведённые — за выбранный период.'));detail.hidden=true;detail.setAttribute('aria-label','Карточка аудита');list.tabIndex=-1;layout.append(list,detail);n.append(head,tabs,filters,statusLine,layout,pager);
  let counts=initial,mode=initial.late?'late':initial.soon?'soon':'pending',offset=0,limit=20,seq=0;
  const labels={pending:'Все к проведению',late:'Просроченные',soon:'Ближайшие',later:'Позднее',replan:'На перепланирование',done:'Проведённые'};
  const read=(k=mode,o=offset)=>api(query('center/role-evidence',{...s,section:'trainer_audit_queue',status:k,person_id:'',offset:o}));
  const tabsDraw=()=>{
   tabs.replaceChildren();filters.replaceChildren();
   const tab=(label,k,host,selected)=>{const b=button(label+' · '+(counts[k]??'Нет данных'),()=>switchTo(k),'trainer-audit-filter');b.dataset.trainerAuditFilter=k;b.dataset.count=counts[k]??'';b.setAttribute('aria-pressed',String(selected));b.disabled=counts[k]==null;host.append(b)};
   tab('К проведению','pending',tabs,mode!=='done');tab('Проведённые','done',tabs,mode==='done');filters.hidden=mode==='done';
   for(const k of ['late','soon','later','replan'])tab(labels[k],k,filters,mode===k);
  };
  const snapshot=(row)=>JSON.stringify([row.route,row.rev,row.state,row.date,row.lesson?.id??null,row.lesson?.session_id??null,row.lesson?.sop?.revision_id??null,row.can_conduct]);
  const resetDetail=()=>{detail.hidden=true;delete detail.dataset.trainerAuditReady;detail.replaceChildren();layout.classList.remove('has-audit-detail');n.classList.remove('audit-card-open');for(const row of list.querySelectorAll('[aria-current]'))row.removeAttribute('aria-current')};
  async function switchTo(k){if(!discard()||!current())return;resetDetail();mode=k;offset=0;list.scrollTop=0;await load()}
  async function load(restore=null){
   const id=++seq,k=mode;let v=await read(k,offset);if(id!==seq||!current())return;
   if(v.total!=null&&offset&&offset>=v.total){offset=Math.max(0,Math.floor((v.total-1)/v.limit)*v.limit);v=await read(k,offset);if(id!==seq||!current())return}
   counts=v.counts;limit=v.limit;tabsDraw();n.dataset.trainerAuditMode=k;n.dataset.trainerAuditOffset=String(offset);statusLine.textContent=v.total==null?'Нет доступных данных в выбранной области.':labels[k]+' · '+v.total+' записей';list.replaceChildren();pager.replaceChildren();
   if(v.total==null)list.append(empty('Нет данных для этого среза.'));else if(!v.items.length)list.append(empty('Нет записей.'));
   const buttons=[];
   for(const r of v.items){
    const b=button('',()=>open(r,b),'trainer-audit-row');b.dataset.trainerAuditKey=r.key;b.dataset.lessonId=r.lesson?.id??'';b.dataset.sessionId=r.lesson?.session_id??'';
    const rowHead=el('span','','trainer-audit-row-head');rowHead.append(el('strong',r.person||'ФИО недоступно'),el('span',(r.status==='done'?'Проведён: ':'Срок: ')+auditDate(r.date),r.status==='late'?'trainer-audit-late':''));b.append(rowHead,el('span',r.operation),el('small',[r.unit,r.lesson?.sop?[r.lesson.sop.code,r.lesson.sop.title,'ред. '+r.lesson.sop.version_no].join(' · '):null].filter(Boolean).join(' · ')),el('small',r.lesson?.label||'Точная связь с занятием не зафиксирована'),el('small',r.detail,'trainer-audit-state'));buttons.push(b);list.append(b);
   }
   if(offset) pager.append(button('← Предыдущие',async()=>{if(discard()){resetDetail();offset=Math.max(0,offset-limit);await load()}}));
   if(v.total!=null&&offset+v.items.length<v.total)pager.append(button('Следующие →',async()=>{if(discard()){resetDetail();offset+=limit;await load()}}));
   if(v.total!=null&&v.total)pager.prepend(el('span',(offset+1)+'–'+(offset+v.items.length)+' из '+v.total));
   if(restore)requestAnimationFrame(()=>{if(!current()||!n.isConnected)return;list.scrollTop=restore.listTop;const target=buttons.find(b=>b.dataset.trainerAuditKey===restore.key)||buttons[Math.min(restore.index,buttons.length-1)]||list;target.focus({preventScroll:true});window.scrollTo(restore.x,restore.y)});
  }
  async function open(r,b){
   if(!discard()||!current()||!n.isConnected)return;
   const id=++seq,k=mode,o=offset,restore={key:r.key,index:[...list.querySelectorAll('button')].indexOf(b),listTop:list.scrollTop,x:window.scrollX,y:window.scrollY};
   const fresh=await read(k,o);if(id!==seq||!current()||!n.isConnected)return;
   const exact=fresh.items.filter(x=>x.key===r.key&&snapshot(x)===snapshot(r));
   if(exact.length!==1){resetDetail();await load(restore);note('Назначение или занятие изменилось. Выберите актуальную запись.',true);return}
   const x=exact[0],record=el('div','','trainer-audit-record');record.dataset.trainerAuditRecord=x.key;
   const back=async()=>{if(!discard()||!current())return;resetDetail();await load(restore)};
   const backButton=button('← Назад к списку',back,'trainer-audit-back'),toolbar=el('div','','trainer-audit-toolbar');toolbar.append(backButton);delete detail.dataset.trainerAuditReady;detail.replaceChildren(toolbar,record);detail.hidden=false;layout.classList.add('has-audit-detail');n.classList.add('audit-card-open');for(const row of list.querySelectorAll('[aria-current]'))row.removeAttribute('aria-current');b.setAttribute('aria-current','true');record.scrollTop=0;
   detail.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();backButton.click()}};
   try{
    const focus=x.route.type==='schedule'?{action:x.can_conduct?'plan-audit':null,onSaved:back,back,auditQueue:{rev:x.rev,lesson_id:x.lesson?.id??null,session_id:x.lesson?.session_id??null}}:null;
    const opened=await openLinked(record,x.route,focus);
    if(id!==seq||!current()||!n.isConnected)return;
    if(!opened){record.replaceChildren(empty('Не удалось открыть выбранную запись. Вернитесь к списку.'));return}
    record.scrollTop=0;
    if(!window.matchMedia('(max-width: 850px)').matches){
     const rowBox=b.getBoundingClientRect(),listBox=list.getBoundingClientRect();
     if(rowBox.bottom>listBox.bottom)list.scrollTop+=rowBox.bottom-listBox.bottom+2;
     else if(rowBox.top<listBox.top)list.scrollTop-=listBox.top-rowBox.top+2;
     detail.scrollIntoView({block:'nearest'});
    }
    detail.dataset.trainerAuditReady=x.key;backButton.focus({preventScroll:true});
   }catch(e){if(id===seq&&current())record.replaceChildren(empty('Запись недоступна или изменилась. Вернитесь к списку.'));throw e}
  }
  tabsDraw();return {node:n,load};
 }

 async function roleDashboard(mode='dashboard',fixedGrantId=null,assignment=null,viewKey=null){
  const d=await api('center/role-options'),choices=d.choices.filter(x=>mode==='leadership'?x.leadership:!x.leadership&&(mode!=='instructors'||x.instructors)),root=el('div'),out=el('div'),common=el('div');
  const selected=choices.find(x=>x.grant_id===(fixedGrantId||assignment?.grant_id)&&(mode!=='analytics'||x.analytics));
  if(!selected)return panel('Кабинет не настроен',empty(assignment?.status==='requires_admin'?'Назначены разные рабочие роли для этого раздела. Администратор должен установить основной кабинет в настройках учётной записи.':assignment?.status==='unavailable'||fixedGrantId?'Назначенный кабинет больше недоступен. Обратитесь к администратору.':'Нет действующего полномочия для этого рабочего раздела.'));
  const unit=select('role_unit_id','Подразделение',[['','Вся закреплённая область'],...selected.units.map(x=>[x.id,x.name])]);
  const analyticsDesign=viewKey==='analytics'?analysisProfile(selected.profile):null;
  let periodPreset='closed3';
  const restored=viewKey==='analytics'?profileSelections.get(selected.grant_id):null;
  const from=date('role_from','С даты',viewKey==='analytics'?presetBounds(d.day,'closed3').from:d.day.slice(0,7)+'-01'),to=date('role_to','По дату',viewKey==='analytics'?presetBounds(d.day,'closed3').to:d.day);
  const unitField=unit.querySelector('select');
  const scope=()=>({grant_id:selected.grant_id,unit_id:unitField.value,from:from.querySelector('input').value,to:to.querySelector('input').value});
  if(restored&&[...unitField.options].some(o=>o.value===restored.unit_id)){
   periodPreset=restored.preset;unitField.value=restored.unit_id;from.querySelector('input').value=restored.from;to.querySelector('input').value=restored.to;
  }
  let serial=0;
  async function draw(reopenLeadership=false){
   const token=++serial,s=scope();out.replaceChildren(empty('Проверка выбранной области и периода…'));
   const data=await api(query('center/role-view',viewKey==='analytics'?{...s,analysis:1}:s));if(token!==serial)return;
   if(viewKey==='analytics')profileSelections.set(selected.grant_id,{...s,preset:periodPreset});
   const source=el('div'),detail=el('div'),cards=el('div',undefined,'compact-main'),sections=data.sections.filter(x=>(mode!=='instructors'||['instructors','training','practical','audit','sop_activity','annual','sop'].includes(x.id))&&(data.choice.profile!=='LC81_TWI_DIRECTOR'||x.id!=='approvals'));
   const by=new Map(sections.map(x=>[x.id,x]));
   const narrowTitles={calendar:'Календарь сроков',leaders:'Руководители производства',shifts:'Закреплённые смены',units:'Подразделения',tasks:'Задачи руководителя',analytics:'Аналитика TWI по закреплённым областям'};
   const title=viewKey?analyticsDesign?.title||narrowTitles[viewKey]||data.choice.title:mode==='instructors'?(by.get('instructors')?.title||'Инструкторы подразделений'):(dashboardTitles[data.choice.profile]||data.choice.title);
   const view=el('section',undefined,'lc9-ux-dashboard-content');view.dataset.lc9RoleDashboard='1';
   view.dataset.dashRole=data.choice.profile;view.dataset.dashGrant=data.choice.grant_id;
   heroTitle.textContent=title;
   heroDay.textContent=viewKey==='analytics'?'Анализ за период':'Состояние на '+data.day;
   heroScope.textContent=(s.unit_id?data.choice.units.find(x=>x.id===s.unit_id)?.name:data.choice.unit)+(data.choice.leadership?' · подтверждённые области и смены':'');heroScope.title=heroScope.textContent+' · '+s.from+' — '+s.to;
   periodSummary.textContent=s.from.slice(8)+'.'+s.from.slice(5,7)+' — '+s.to.slice(8)+'.'+s.to.slice(5,7);
   const main=el('div','','compact-primary'),side=el('div','','compact-side'),bottom=el('div','','compact-bottom');cards.append(main,side);
   let sourceSerial=0;
   async function show(id,status='',personId='',offset=0,unitFilter='',focusKey=''){
    if(!discard()||token!==serial)return;
    const seq=++sourceSerial,request=query('center/role-evidence',{...s,section:id,status,person_id:personId,offset,...(viewKey==='analytics'?{analysis:1}:{}),...(unitFilter?{unit_filter:unitFilter}:{})});
    const sameView=()=>seq===sourceSerial&&token===serial;
    const invalidate=(message='Запись или основание изменились. Обновите ролевой дашборд.')=>{
     if(sameView()){source.replaceChildren(empty(message));detail.replaceChildren()}
    };
    detail.replaceChildren();source.replaceChildren(empty('Проверка исходных записей…'));
    let v;
    try{v=await api(request)}catch(e){invalidate('Область или источники изменились. Обновите ролевой дашборд.');throw e}
    if(!sameView())return;
    const n=panel(v.title+' · исходные записи',el('p',v.basis,'muted'),el('p',(Object.hasOwn(v,'value')?'Значение: '+fmt(v.value)+' · ':'')+v.total+' записей'+(v.total?' · показано '+(v.offset+1)+'–'+Math.min(v.offset+v.limit,v.total):'')));
    n.dataset.lc9RoleEvidence=id;n.dataset.evidenceStatus=status;n.dataset.evidenceUnit=unitFilter;n.dataset.evidenceTotal=String(v.total);n.dataset.evidenceOffset=String(v.offset);if(viewKey==='analytics'&&id.startsWith('period:'))n.dataset.periodEvidenceList=id;
    if(id.startsWith('audit_ux:')){n.dataset.uxInsightEvidence=id;n.append(el('p','Реестр аудитов · расчёт по критериям','lc9-analysis-note'))}
    if(unitFilter)n.prepend(el('p',data.choice.units.find(x=>x.id===unitFilter)?.name||'Подразделение','dash-eyebrow'));
    const showPerson=(target,p,label)=>by.get(target)?.availability==='available'?button(label,()=>show(target,'',p)):null;
    // Account-wide read permission for the destination is insufficient
    // to prove membership of a row in this exact role/period/status page.
    // Re-fetch the same evidence projection before every linked opening.
    const recheck=async(r,match)=>{
     if(!sameView()||!source.isConnected)return null;
     let latest;
     try{latest=await api(request)}catch(e){invalidate('Область или источники изменились. Обновите ролевой дашборд.');throw e}
     if(!sameView()||!source.isConnected)return null;
     const found=latest.items.filter(x=>x.key===r.key&&match(x));
     if(found.length!==1){invalidate();return null}
     return found[0];
    };
    let focused=null;
    const exactLink=(r,key,label)=>{
     if(!r[key])return null;
     const action=async()=>{
     if(!discard()||!sameView()||!source.isConnected)return;
     detail.replaceChildren(empty('Проверка доступа к источнику…'));
     const current=await recheck(r,x=>sameEvidenceRoute(x[key],r[key])&&(!id.startsWith('audit_ux:')||['criterion_id','observed','passed','date'].every(k=>x[k]===r[k])));
     if(!current)return;
     const record=el('div');record.dataset.lc9LinkedRecord='1';
     const back=button('Вернуться к исходным записям',()=>show(id,status,personId,offset,unitFilter));
     detail.replaceChildren(back,record);
     try{
      const opened=await openLinked(record,current[key]);
      if(!sameView()||!source.isConnected)return;
      if(!opened){detail.replaceChildren(empty('Не удалось открыть выбранную запись. Повторите переход из исходного списка.'));return}
      record.dataset.linkedSourceReady='1';record.dataset.linkedSourceId=current[key].id;record.dataset.linkedSourceType=current[key].type;
      if(detail.isConnected)detail.scrollIntoView({block:'nearest'});
     }catch(e){if(sameView())detail.replaceChildren(empty('Источник недоступен. Обновите ролевой дашборд.'));throw e}
     };
     if(key==='route'&&r.key===focusKey)focused=action;
     const control=button(label||typeLabels[r[key].type]||'Открыть источник',action);
     control.dataset.evidenceRouteKey=key;
     if(id.startsWith('audit_ux:'))control.dataset.uxSourceKey=r.key;
     return control;
    };
    const records=v.items.map(r=>{
     const action=el('div',undefined,'row');
     const main=exactLink(r,'route');
     if(main)action.append(main);
     if(r.source&&!r.route){const openSource=async()=>{
      if(!discard()||token!==serial||seq!==sourceSerial)return;
      detail.replaceChildren(empty('Проверка доступа к источнику…'));
      const current=await recheck(r,x=>x.source?.type===r.source.type&&x.source?.id===r.source.id&&!x.route);
      if(!current)return;
      if(['shift_matrix','shift_coverage'].includes(current.source.type)){await show(current.source.type+':'+current.source.id);return}
      hostSet(detail,panel('Основание показателя',el('p',current.label),el('p',current.detail),...(Object.hasOwn(current,'contribution')?[el('p','Вклад в показатель: '+fmt(current.contribution))]:[]),el('p',({reporting:'Связь подчинённости',area_grant:'Отдельное полномочие области',sop:'Действующая редакция СОП',shift:'Закрепление смены',employment:'Кадровое назначение',training:'Назначение обучения',task:'Поручение'}[current.source.type]||'Запись')+' · '+current.source.id,'muted')));
     };if(r.key===focusKey)focused=openSource;action.append(button(r.source.type==='shift_matrix'?'Открыть матрицу смены':r.source.type==='shift_coverage'?'Проверить покрытие':'Исходная запись',openSource));}
     if(r.plan_route&&!sameEvidenceRoute(r.plan_route,r.route))action.append(exactLink(r,'plan_route','Открыть назначение'));
     if(id==='instructors'){
      for(const b of [showPerson('training',r.person_id,'Назначения ('+(r.assignments??'—')+')'),showPerson('sop_activity',r.person_id,'Редакции СОП ('+(r.sop_count??'—')+')'),showPerson('practical',r.person_id,'Практические оценки'),showPerson('audit',r.person_id,'Аудиты')])if(b)action.append(b);
     }
     const state=el('span',r.status_label);state.dataset.lc9RoleState=r.status;
     const label=el('span',r.label);label.dataset.lc9RoleRecord=r.key;
     const sourceAction=action.childNodes.length?action:'—';
     const metric=k=>{const n=el('strong',r[k]??'—');n.dataset.competencyMetric=k;n.dataset.value=r[k]??'';return n};
     if(id==='shift_matrix_summary')return [label,r.unit,r.goal_basis==='monthly'?'Утверждённый лист · v'+r.sheet_version:'Требования профессий',metric('matrix_people'),metric('required'),metric('met'),metric('gaps'),metric('unconfirmed'),metric('conflicts'),metric('excluded'),sourceAction];
     if(id==='shift_coverage')return [label,r.unit,metric('minimum'),metric('competent'),metric('qualified'),metric('unconfirmed'),metric('qualification_shortfall'),metric('qualification_reserve'),sourceAction];
     return [label,r.unit,r.person,state,viewKey==='analytics'?ruDate(r.date):r.date,r.detail,sourceAction];
    });
    if(v.items.some(r=>Object.hasOwn(r,'amount_minor')&&r.currency)){
     const money=(x,c)=>(x/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+c;
     n.append(table(['Запись','Валовой эффект','Затраты','Чистый эффект'],v.items.map(r=>[r.label,money(r.gross_minor,r.currency),money(r.cost_minor,r.currency),money(r.amount_minor,r.currency)])));
    }
    if((id.startsWith('shift_matrix:')||id.startsWith('shift_coverage:'))&&v.items.length){
     const rows=v.items.map(r=>{
      const person=el('span',r.person);person.dataset.competencyRow=r.key;
      const actual=el('span',r.actual??'—'),target=el('span',r.target??'—'),state=el('span',r.status_label);
      actual.dataset.competencyActual=r.actual??'';target.dataset.competencyTarget=r.target??'';state.dataset.competencyState=r.status;
      return [person,r.label,actual,target,r.admission??'Нет подтверждённых данных',state,id.startsWith('shift_matrix:')?(r.goal_basis==='monthly'?'Утверждённый лист':'Требования профессии'):'Норма смены'];
     });
     n.dataset.scopedCompetencyEvidence=id;
     n.append(table(['Сотрудник','Компетенция','Факт','Цель / требование','Допуск','Состояние','Основание'],rows,{wide:true}),button('← Назад к своду',()=>show(id.startsWith('shift_matrix:')?'shift_matrix_summary':'shift_coverage')));
    }else if(id==='shift_matrix_summary'||id==='shift_coverage'){
     n.dataset.scopedCompetencySummary=id;
     const headers=id==='shift_matrix_summary'?['Смена','Подразделение','Основание','В листе','Целей','Достигнуто','Дефицит','Без оценки','Конфликт','Н/П','Источник']:['Навык / смена','Подразделение','Минимум','Уровень подтверждён','С допуском','Без оценки','Недостача','Квалификационный резерв','Источник'];
     n.append(records.length?table(headers,records):empty('Нет записей по этому состоянию.'));
     if(id==='shift_coverage')n.append(el('p','Квалификационный резерв не означает доступного заместителя. Доступность по графику не проверена.','muted'));
    }else n.append(records.length?table(['Запись','Подразделение','Сотрудник','Состояние','Срок / дата','Основание','Источник'],records):empty('Нет записей по этому состоянию.'));
    const paging=el('div',undefined,'row');
    if(v.offset>0)paging.append(button('Предыдущие записи',()=>show(id,status,personId,Math.max(0,offset-v.limit),unitFilter)));
    if(v.offset+v.limit<v.total)paging.append(button('Следующие записи',()=>show(id,status,personId,offset+v.limit,unitFilter)));
    n.append(paging);source.replaceChildren(n);detail.replaceChildren();if(source.isConnected)source.scrollIntoView({block:'nearest'});
    if(focusKey){if(focused)await focused();else if(!v.items.some(r=>r.key===focusKey))invalidate();}
   }
   if(viewKey==='analytics'){
    root.dataset.scopedWorkView='analytics';
    root.classList.add('lc9-ux-analytics');
    const panes=new Map(topics.map(([id])=>[id,[]]));
    const clear=()=>{sourceSerial++;source.replaceChildren();detail.replaceChildren()};
    const make=(section,topic)=>{
     const n=panel(section.title,el('p',section.basis,'lc9-analysis-note'));n.dataset.lc9RoleSection=section.id;
     if(section.availability==='restricted'){n.append(empty('Нет данных: исходная выборка недоступна или неполна.'));return n}
     if(section.id==='shift_coverage'&&!section.total){n.append(empty('Нет зарегистрированных норм покрытия. Готовность не рассчитана.'));return n}
     if(section.id.startsWith('skills_matrix_')&&!section.total){n.append(empty(section.id==='skills_matrix_closed'?'Нет доступных закрытых листов за период.':'Нет доступных утверждённых листов текущего месяца.'));return n}
     if(section.matrix_rows?.length){
      n.append(table(['Месяц / подразделение','Целей','Достигнуто','Ниже цели','Без оценки'],section.matrix_rows.map(r=>[
       button(monthCaption(r.month)+' · '+r.unit,()=>show(section.id,'','',0,'',r.key),'lc81-number-link'),
       r.targets,r.met,r.gaps,r.unconfirmed
      ])));
     }else if(section.id.startsWith('skills_matrix_'))n.append(empty('Нет разрешённых листов с таким основанием.'));
     if(section.id==='instructors'&&section.preview?.length){
      const last=(x,k)=>x[k]?.availability==='available'?(x[k].date?ruDate(x[k].date)+' · '+x[k].days+' дн. назад':'Нет зарегистрированного факта'):'Нет данных';
      n.append(table(['Инструктор','Последнее занятие','Последняя передача СОП'],section.preview.map(x=>[x.person,last(x,'last_training'),last(x,'last_submission')])));
     }
     if(topic!=='overview'&&section.unit_breakdown?.length>1)dashFigure(n,section,show);
     if(!section.matrix_rows&&section.total&&section.statuses.length>1)dashLine(n,section,show);
     const all=button('Исходные записи · '+section.total,()=>show(section.id),'dash-all');all.dataset.roleMetricSection=section.id;all.dataset.count=String(section.total);n.append(all);
     if(/^(director_|approvals|instructors|trainer_audit|skills_matrix_current)/.test(section.id))n.append(el('p','Рабочий срез на '+ruDate(data.day)+'. Не история периода.','lc9-analysis-note'));
     if(/^shift_matrix|^shift_coverage/.test(section.id))n.append(el('p','Срез на '+ruDate(data.day)+'. Не история периода. Квалификационный резерв не означает доступную подмену.','lc9-analysis-note'));
     return n;
    };
    const skip=new Set(['priority_all','director_queue_mix','audit_quality','roi_confirmed','roi_forecast','managed_shifts','production_areas','production_area_staff','production_leaders','production_masters','shift_leaders','commercial_leaders']);
    for(const section of sections){
     const topic=topicOf(section.id);
     if(!skip.has(section.id)&&analyticsDesign?.tabs.includes(topic))panes.get(topic).push(make(section,topic));
    }
    if(analyticsDesign?.tabs.includes('audit')&&data.audit_insights?.availability==='available'){
     const n=el('div');dashAnalytics(n,data.audit_insights,id=>show(id));panes.get('audit').unshift(n);
     const groups=data.audit_insights.groups.filter(g=>g.availability==='available');
     if(groups.length){const m=panel('Результаты по методикам и версиям',table(['Методика','Версия','Аудитов','Проверено','Выполнено','Доля'],groups.map(g=>[auditMethodName(g.method),g.version,g.total,g.observed,g.passed,g.observed?fmt(100*g.passed/g.observed)+'%':'—'])));m.dataset.uxAuditMethods='';panes.get('audit').push(m)}
    }
    const focus=(analyticsDesign?.signals||[]).flatMap(id=>by.has(id)?[by.get(id)]:[]);
    if(focus.length){
     const strip=el('div','','lc9-analysis-focus');strip.setAttribute('aria-label','Разбор отклонений');
     for(const section of focus){
      const match=section.statuses.find(x=>x.key===analyticsDesign.status);
      const n=el('section','','lc9-analysis-focus-card');n.append(el('small',section.title));
      n.dataset.analyticsFocus=section.id;
      const number=(status,label)=>{
       const v=section.statuses.find(x=>x.key===status),count=v?.count??section.total;
       const b=button(String(count),()=>show(section.id,v?.key||''),'lc81-number-link');
       b.dataset.roleMetricSection=section.id;b.dataset.roleMetricStatus=v?.key||'';b.dataset.count=String(count);
       b.setAttribute('aria-label',section.title+' · '+label+' · '+count);n.append(b,el('span',label));
      };
      if(section.availability!=='available')n.append(el('strong','Нет данных'));
      else if(section.id==='shift_coverage'&&!section.total)n.append(el('strong','Нет данных'),el('span','Нормы покрытия не зарегистрированы'));
      else if(section.id==='shift_coverage'){
       number('gap','Позиций с подтверждённым дефицитом');
       number('no_fact','Позиций с неопределённым покрытием');
      }else if(section.id.startsWith('skills_matrix_')&&!section.total)n.append(el('strong','Нет данных'),el('span','Нет доступных утверждённых листов'));
      else number(match?.key||'',match?.label||'Записей');
      strip.append(n);
     }
     panes.get('overview').push(strip);
    }
    if(data.choice.profile==='LC81_TWI_TWI_PORTAL_HEAD'){
     const moneySections=['roi_confirmed','roi_forecast'].map(id=>by.get(id)).filter(x=>x?.availability==='available');
     if(moneySections.length)panes.get('overview').push(panel('Экономическая эффективность',el('p','Подтверждённые денежные факты, прогноз и суммы на проверке считаются отдельно.', 'lc9-analysis-note'),el('p','Расчёты и исходные записи находятся в отдельном разделе «Экономическая эффективность».','lc9-analysis-note')));
    }
    const workspace=analyticsArea({key:'role:'+selected.grant_id,caption:data.period_analytics?.scope?.label||heroScope.textContent,from:s.from,to:s.to,model:data.period_analytics,open:id=>show(id),clear,panels:panes,defaultTopic:analyticsDesign?.tabs[0]||'training',profile:analyticsDesign,asOf:data.day});
    const records=el('div','','lc9-analysis-proof-grid');detail.classList.add('lc9-analysis-detail');source.classList.add('lc9-analysis-proof');records.append(source,detail);view.append(workspace,records);out.replaceChildren(view);return;
   }
   if(mode==='leadership'&&viewKey){
    root.dataset.scopedWorkView=viewKey;
    priorityBar.replaceChildren();
    const primary={calendar:['shift_training','production_area_training','leadership_tasks'],leaders:['production_leaders','production_masters','shift_leaders'],shifts:['managed_shifts','shift_leaders','shift_matrix_summary','shift_coverage'],units:['production_areas','production_area_staff','production_area_sop','commercial_leaders','managed_shifts'],tasks:['leadership_tasks'],analytics:['shift_training','production_area_training','shift_matrix_summary','shift_coverage','trainer_audit_watch']}[viewKey]||[];
    const sectionsHost=el('div','','compact-bottom');
     if(viewKey==='units')sectionsHost.append(panel('Закреплённые области',table(['Подразделение'],data.choice.units.filter(x=>!s.unit_id||x.id===s.unit_id).map(x=>[x.name]))));
    if(viewKey==='calendar')sectionsHost.append(panel('Сроки выбранного периода',el('p','Сроки берутся из закреплённых назначений и поручений; это не общий календарь предприятия. Открытые просроченные записи сохранены.','muted')));
    for(const id of primary){const section=by.get(id);if(!section)continue;const n=dashPanel(sectionsHost,section.title,section.basis);n.dataset.lc9RoleSection=id;
     if(section.availability==='restricted'){n.append(empty('Нет полной области чтения источников.'));continue}
     if(section.unit_breakdown?.length)dashFigure(n,section,show);dashLine(n,section,show);
     n.append(button('Все записи · '+section.total,()=>show(id),'dash-all'));
    }
    const editor=el('div');
    if(data.choice.can_manage&&['tasks','leaders','shifts'].includes(viewKey))sectionsHost.append(button(viewKey==='tasks'?'Поставить задачу / проверить результат':'Управление подчинёнными и замещением',async()=>{if(discard()&&token===serial)await leadershipEditor(editor,s.grant_id,()=>draw(true),0,viewKey==='tasks'?'tasks':'people')},'primary'),editor);
    view.append(sectionsHost,source,detail);
    out.replaceChildren(view);
    if(reopenLeadership&&editor.isConnected)await leadershipEditor(editor,s.grant_id,()=>draw(true),0,viewKey==='tasks'?'tasks':'people');
    return;
   }
   // Original executiveKpis, executiveQueue, deadlineTracker, instructorWatch
   // and executiveProgress, adapted to the same authorized evidence endpoint.
   const priority=new Map((data.priority||[]).map(x=>[x.id,x]));
   priorityBar.replaceChildren();
   for(const [kind,title] of [['late','Просрочено'],['soon','В ближайшие 7 дней'],['mine','Ждёт моего решения']]){
    const p=priority.get('priority_'+kind),b=button('',()=>show(p.id),'exec-kpi');b.disabled=p?.availability!=='available';b.dataset.kpi=kind;b.dataset.count=p?.total??'';
    b.classList.toggle('has-alert',kind==='late'&&!!p?.total);b.append(el('span',title,'exec-kpi-label'),el('strong',p?.total??'—'));b.setAttribute('aria-label',title+': '+(p?.total??'Нет данных'));b.title=p?.basis||'Нет данных';priorityBar.append(b);
   }
   function queueRows(box,section){
    box.classList.add('exec-queue');
    if(section.availability!=='available'){box.append(empty('Нет данных в выбранной области.'));return}
    if(!section.preview?.length)box.append(empty('Нет записей в доступных источниках.'));
    for(const r of section.preview||[]){
     const row=button('',()=>show(section.id,'','',0,'',r.key),'exec-q-row dash-alert'),name=el('span','','exec-q-main'),tag=el('span','','exec-q-tag');
     row.dataset.lc9UxRecord=r.key;name.append(el('strong',r.label),el('small',(section.id==='trainer_audit_watch'?[r.unit,r.detail]:[r.unit,r.person,r.detail]).filter(Boolean).join(' · ')));
     const overdue=r.deadline_open&&r.date&&r.date<data.day;
     tag.append(el('span',overdue?'Просрочено':section.id==='director_approvals'?'Утверждение':section.id==='director_publications'?(r.my_decision?'Ввод в действие':'Запланирован ввод'):r.my_decision?'Моё решение':r.date===data.day&&r.deadline_open?'Сегодня':r.status_label,'dash-pill '+(overdue?'urgent':'')),el('small',r.date||(section.id==='trainer_audit_watch'?'—':'Без срока')));row.append(name,tag);box.append(row);
    }
    if(section.total>4)box.append(button((section.id==='director_approvals'?'Все утверждения':section.id==='director_publications'?'Все записи ввода':'Все записи')+' · '+section.total,()=>show(section.id),'dash-all'));
   }
   function deadlineTracker(box){
    const wrap=el('section','','tremor-tracker'),grid=el('div','','tremor-tracker-grid');wrap.append(el('h3','Сроки на 7 дней'),grid);
    for(const p of priority.values())if(p.id.startsWith('priority_day_')){
     const day=p.id.slice('priority_day_'.length),point=button('',()=>show(p.id),'tremor-day');point.dataset.date=day;point.dataset.count=p.total??'';point.disabled=!p.total;point.classList.toggle('has-work',!!p.total);point.append(el('small',day===data.day?'Сегодня':day.slice(8)+'.'+day.slice(5,7)),el('strong',p.total??'—'));point.setAttribute('aria-label',day+': '+(p.total??'Нет данных'));grid.append(point);
    }
    box.append(wrap);
   }
   function instructorWatch(box,section){
    box.dataset.instructorWatch='';
    const summary=el('div','','instructor-summary');
    for(const [kind,label] of [['training','Нет факта проведения занятия'],['submission','Нет факта передачи СОП']]){
     const count=section.history_gaps?.[kind],metric=button('',()=>show('instructor_gap_'+kind),'instructor-kpi');metric.dataset.kind=kind==='training'?'training':'sop';metric.dataset.historyGap=kind;metric.dataset.count=count??'';metric.disabled=count==null||count===0;
     const title=el('span',label,'instructor-kpi-label'),value=el('span','','instructor-count');
     value.append(el('strong',count??'—'),el('small',count==null?'Нет данных':'из '+section.total+' инструкторов'));
     metric.append(title,value);
     if(count!=null&&section.total){const track=el('span','','instructor-kpi-track'),fill=el('i');fill.style.width=100*count/section.total+'%';track.append(fill);metric.append(track)}
     summary.append(metric);
    }
    box.append(summary);
    const header=el('div','','instructor-row instructor-head');for(const t of ['Инструктор / подразделение','Обучение','СОП'])header.append(el('span',t));box.append(header);
    for(const r of section.preview||[]){
     const line=el('div','','instructor-row'),name=el('span','','watch-person');name.append(el('strong',r.label),el('small',r.unit));line.append(name);
     for(const [kind,label,h,history] of [['training','Обучение',r.last_training,'instructor_training_history'],['sop','СОП',r.last_submission,'instructor_submission_history']]){
      const cell=el('div','','instructor-metric');cell.append(el('span',label,'instructor-mobile-label'));
      const b=button('',()=>show(history,'',r.person_id,0,'',h?.key||''),'instructor-fact'+(kind==='training'&&r.late?' is-overdue':''));
      b.disabled=h?.availability!=='available';b.append(el('strong',h?.availability!=='available'?'Нет данных':h.date===null?'Нет факта в истории':h.days+' дн.'),el('small',h?.date||'Дата не зарегистрирована'));
      if(kind==='training')b.append(el('small',r.assignments==null?'Нет данных о назначениях':r.late?'Просрочено назначений: '+r.late:r.assignments?'Есть назначение':'Нет назначения','instructor-state'));
      cell.append(b);line.append(cell);
     }
     box.append(line);
    }
    if(!section.total)box.append(empty('Нет доступных инструкторов.'));
    box.append(button('Все инструкторы · '+section.total,()=>show(section.id),'dash-all'));
    box.append(el('p','Давность по факту проведения и отправителю раунда. Без утверждённого порога давность сама по себе не означает просрочку.','instructor-foot'));
   }
   function executiveProgress(host){
    const facts=new Map((data.plan_fact||[]).map(p=>[p.id,p]));if(!facts.size)return;
    const box=dashPanel(host,'План и факт по подразделениям','К дате среза. Будущие назначения отдельно.'),tabs=el('div','','exec-chart-tabs'),body=el('div'),tools=el('div','','exec-view-tools');box.dataset.execProgress='';box.append(tabs,tools,body);
    const kinds=[['training','Обучение'],['audit','Аудит первого уровня']].filter(([k])=>facts.has(k+'_plan_cut'));
    let currentKind=kinds[0]?.[0],presentation='charts',showEmpty=false;
    for(const [mode,label] of [['charts','Графики'],['map','Карта состояния']]){
     const b=button(label,()=>{presentation=mode;drawProgress(currentKind)},'');b.dataset.presentation=mode;tools.append(b);
    }
    function drawProgress(kind){
     currentKind=kind;body.replaceChildren();for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.kind===kind));
     for(const b of tools.children)b.setAttribute('aria-pressed',String(b.dataset.presentation===presentation));
     const p=facts.get(kind+'_plan_cut'),f=facts.get(kind+'_plan_fact'),future=facts.get(kind+'_plan_future');
     if([p,f,future].some(x=>x?.availability!=='available'||x.unit_breakdown===null)){body.append(empty('Нет полной выборки для сравнения.'));return}
     const count=(section,id)=>section.unit_breakdown.find(x=>x.id===id)?.total??0;
     const units=data.choice.units.filter(u=>!s.unit_id||u.id===s.unit_id),hasPlan=id=>count(p,id)||count(future,id),active=units.filter(u=>hasPlan(u.id)),idle=units.filter(u=>!hasPlan(u.id));
     const names=new Map([...active,...(showEmpty?idle:[])].map(u=>[u.id,u.name]));
     const idleControl=()=>{if(!idle.length)return;const b=button((showEmpty?'Скрыть':'Показать')+' области без плана · '+idle.length,()=>{showEmpty=!showEmpty;drawProgress(kind)},'dash-all');b.setAttribute('aria-expanded',String(showEmpty));body.append(b);};
     if(!active.length)body.append(empty('Нет плана к дате и будущих назначений в доступной выборке.'));
     if(presentation==='map'){
      const grid=el('div','','exec-map-grid');grid.style.setProperty('--map-cols','1');body.append(grid);
      for(const [id,name] of names){const plan=count(p,id),done=count(f,id),next=count(future,id),line=el('div','','exec-map-row'),cell=el('div','','exec-map-cell');line.append(el('strong',name,'exec-map-unit'),cell);
       const b=button('',()=>show(p.id,'','',0,id),'exec-map-button map-'+(!plan?'empty':done===plan?'done':'open'));b.disabled=!plan;b.dataset.mapTotal=plan;b.dataset.mapDone=done;b.append(el('strong',plan?done+' из '+plan:'Нет плана'),el('small',plan?done===plan?'План к дате выполнен':'Не завершено: '+(plan-done):'К дате среза'));cell.append(b);
       if(next)cell.append(button('Предстоит: '+next,()=>show(future.id,'','',0,id),'exec-map-future'));if(done)cell.append(button('Факт: '+done,()=>show(f.id,'','',0,id),'lc81-number-link'));grid.append(line)}
      idleControl();body.append(el('p',p.basis,'dash-eyebrow'));return;
     }
     const scale=Math.max(4,Math.ceil(Math.max(0,...p.unit_breakdown.map(u=>u.total))/4)*4),axis=el('div','','exec-axis');axis.setAttribute('aria-hidden','true');for(const q of [0,.25,.5,.75,1])axis.append(el('span',String(scale*q)));body.append(axis);
     const group=el('div','','exec-chart-rows');body.append(group);
     for(const [id,name] of names){
      const plan=count(p,id),done=count(f,id),next=count(future,id),line=el('div','','exec-chart-line'),counts=el('span','','exec-chart-counts'),b=button('',()=>show(p.id,'','',0,id),'exec-chart-row');b.disabled=!plan;b.dataset.planUnit=id;b.dataset.planCount=plan;b.dataset.planDone=done;b.setAttribute('aria-label',name+': '+(plan?done+' из '+plan:'Нет плана к дате'));
      const title=el('span','','exec-row-title');title.append(el('strong',name),el('strong',plan?done+' из '+plan:'Нет плана к дате','exec-row-value'));const track=el('span','','exec-chart-track');track.setAttribute('aria-hidden','true');
      if(plan){track.classList.add('tremor-paired-track');const pp=el('i','','tremor-paired-plan'),ff=el('i','','tremor-paired-actual');pp.style.width=100*plan/scale+'%';ff.style.width=100*done/scale+'%';track.append(pp,ff)}else track.classList.add('empty');
      b.append(title,track);counts.append(b);if(next)counts.append(button('Предстоит: '+next,()=>show(future.id,'','',0,id),'exec-future'));line.append(counts);if(done)line.append(button('Факт: '+done,()=>show(f.id,'','',0,id),'lc81-number-link'));group.append(line);
     }
     const legend=el('div','','exec-chart-legend');legend.append(el('span','● Факт к дате'),el('span','○ План к дате'));body.append(legend);idleControl();body.append(el('p',p.basis,'dash-eyebrow'));
    }
    for(const [k,label] of kinds){const b=button(label,()=>drawProgress(k));b.dataset.kind=k;tabs.append(b)}if(kinds.length)drawProgress(kinds[0][0]);
   }
   // Keep the two role-specific anchors at the top, then use full-width
   // paired rows for the remaining real sections. No artificial filler.
   const anchors=data.choice.profile==='LC81_TWI_DIRECTOR'?['director_approvals','director_publications','director_queue_mix']:data.choice.profile==='LC81_TWI_CHIEF_ENGINEER'?['sop','sop_review_dates']:data.choice.profile==='LC81_TWI_SAFETY_HEAD'?['sop','approvals']:mode==='leadership'?['shift_training','leadership_tasks']:data.choice.profile==='LC81_TWI_TWI_PORTAL_HEAD'?['roi_confirmed','roi_forecast','instructors']:['instructors','sop'];
   const ordered=[...new Set([...anchors.map(id=>by.get(id)).filter(Boolean),...sections])];
   if(mode==='dashboard'&&!viewKey&&data.trainer_audits){const queue=trainerAuditWorkspace(s,data.trainer_audits,()=>token===serial);view.append(queue.node);await queue.load();if(token!==serial)return;}
   const isDirector=data.choice.profile==='LC81_TWI_DIRECTOR',isOwner=data.choice.profile==='LC81_TWI_TWI_PORTAL_HEAD',isTrainer=data.choice.profile==='LC81_TWI_INTERNAL_TRAINER';
   if(isDirector)cards.classList.add('director-focus');
   let attention=null;
   if(!isDirector&&priority.has('priority_all')){const p=priority.get('priority_all');attention=dashPanel(side,'Что требует внимания','Сначала просрочки, затем мои решения и ближайшие сроки.');attention.dataset.dashAttention='';queueRows(attention,p);deadlineTracker(attention)}
   const primaryFirst=mode==='instructors'||isTrainer,progressFirst=!isDirector&&!primaryFirst&&!isOwner&&data.choice.profile!=='LC81_TWI_CHIEF_ENGINEER'&&data.choice.profile!=='LC81_TWI_SAFETY_HEAD';
   if(progressFirst)executiveProgress(main);
   for(const [index,section] of ordered.entries()){
    // First two role anchors stay together; long lower sections are paired in
    // independent rows instead of leaving a whole empty bottom column.
    let column=index===0?main:index===1?(isOwner||isDirector?main:side):null;
    if(isTrainer&&section.id==='audit_quality')column=side;
    // The approved director composition is a full-width queue ring followed
    // by the enterprise SOP overview, not a short ring beside a tall column.
    if(index>=2&&!column){let row=bottom.lastElementChild;if(isDirector||!row||row.childElementCount>=2){row=el('div','','compact-secondary');bottom.append(row)}column=row;}
    const title=section.id==='audit'&&mode==='dashboard'&&data.trainer_audits?'Сводка L1 по назначениям обучения':section.id==='director_approvals'?'СОП на моём утверждении':section.id==='instructors'?(mode==='instructors'?'Состояние работы инструкторов':'Инструкторы: давность обучения и СОП'):section.title;
    const n=dashPanel(column,title,section.id==='instructors'?'Сначала просроченные назначения и самая давняя доступная история.':section.basis);n.dataset.lc9RoleSection=section.id;
    if(section.availability==='restricted')n.append(empty(section.id==='trainer_audit_watch'?'Нет доступных данных':'Нет данных · нет полной области чтения источников.'));
    else{
     if(section.id==='instructors'){instructorWatch(n,section);dashLine(n,section,show)}
     else if(section.id==='roi_confirmed'||section.id==='roi_forecast'){
      n.dataset.dashRoi=section.id;
      const money=(minor,currency)=>(minor/100).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+currency;
      if(section.money===null)n.append(empty('Нет данных для надёжной денежной суммы.'));
      else if(!section.money.length)n.append(empty(section.id==='roi_confirmed'?'Нет подтверждённых сумм':'Нет зарегистрированных плановых расчётов'));
      else for(const v of section.money){
       const b=button('',()=>show(section.id+':'+v.currency),'exec-chart-row roi-summary');b.dataset.roiCurrency=v.currency;b.dataset.roiMinor=v.net_minor;b.dataset.count=v.count;
       b.append(el('strong',money(v.net_minor,v.currency),'roi-net'),el('small','Валовой эффект '+money(v.gross_minor,v.currency)+' − затраты '+money(v.cost_minor,v.currency)),el('small',section.id==='roi_confirmed'?'Подтверждённых записей: '+v.count+' · отрицательных: '+v.negative_count:'Сценарий первого года'));n.append(b);
       if(section.id==='roi_confirmed'){
        // dashRoiBlock from the original preview: zero baseline, floating cost
        // step, and signed net. The three steps use the same currency cohort.
        const benefit=v.gross_minor,cost=v.cost_minor,net=v.net_minor,min=Math.min(0,benefit,net),max=Math.max(0,benefit,net),range=Math.max(max-min,1),y=x=>100*(x-min)/range;
        const chart=el('div','','tremor-waterfall');
        for(const [label,amount,key,from,to] of [['Валовой эффект',benefit,'effect',0,benefit],['Затраты',-cost,'cost',benefit,net],['Чистый эффект',net,'net',0,net]]){
         const step=button('',()=>show(section.id+':'+v.currency),'tremor-water-step');step.dataset.roi=key;step.dataset.value=amount;step.dataset.currency=v.currency;
         const plot=el('span','','tremor-water-plot'),base=el('i','','tremor-water-zero'),fill=el('i','','tremor-water-fill');
         base.style.bottom=y(0)+'%';fill.style.bottom=y(Math.min(from,to))+'%';fill.style.height=100*Math.abs(to-from)/range+'%';plot.append(base,fill);plot.setAttribute('aria-hidden','true');
         step.append(plot,el('span',label),el('strong',money(amount,v.currency)));chart.append(step);
        }
        n.append(chart);
       }
      }
      if(section.id==='roi_confirmed'){
       const links=el('div','','roi-review-links');
       for(const [id,label] of [['roi_pending_calculation','Расчёты на проверке'],['roi_pending_facts','Факты на подтверждении'],['roi_negative_facts','Отрицательные факты']]){
        const count=section.review_counts?.[id],b=button(label+' · '+(count??'Нет данных'),()=>show(id),'dash-all');b.dataset.roiReview=id;b.dataset.count=count??'';b.disabled=count==null;links.append(b);
        const amounts=section.review_amounts?.[id];
        if(amounts===null)links.append(el('small','Сумма недоступна','muted'));
        else for(const v of amounts||[]){const amount=el('small',(id==='roi_pending_calculation'?'Плановый чистый эффект: ':id==='roi_pending_facts'?'На подтверждении: ':'Отрицательный чистый факт: ')+money(v.net_minor,v.currency),'muted');amount.dataset.roiReviewAmount=id;amount.dataset.currency=v.currency;amount.dataset.minor=v.net_minor;links.append(amount)}
       }
       n.append(links);
      }
      n.append(button('Исходные записи · '+section.total,()=>show(section.id),'dash-all'));
     }
     else if(section.id==='director_queue_mix'){
      // Original executiveSopMix, restricted to the exact two native queues.
      const palette={director_wait:'#805bb7',publication_wait:'#278879'};
      if(!section.total)n.append(empty('Нет открытых редакций в доступной очереди.'));
      else{
       const body=el('div','','tremor-donut-grid'),ring=el('div','','tremor-donut'),center=el('span','','tremor-donut-center'),list=el('div','','tremor-donut-list');
       const categories=section.statuses.filter(x=>x.count>0);
       let offset=0;const segments=categories.map(x=>{const begin=offset;offset+=100*x.count/section.total;return palette[x.key]+' '+begin+'% '+offset+'%'});
       ring.style.setProperty('--ring-fill','conic-gradient('+segments.join(',')+')');ring.dataset.total=section.total;ring.setAttribute('aria-hidden','true');
       center.append(el('strong',section.total),el('small','в работе'));ring.append(center);
       for(const x of categories){
        const b=button('',()=>show(section.id,x.key),'tremor-donut-row'),dot=el('i');dot.style.background=palette[x.key];dot.setAttribute('aria-hidden','true');b.dataset.stageCount=x.count;b.dataset.queueStage=x.key;
        b.append(dot,el('span',x.label),el('strong',x.count));list.append(b);
       }
       body.append(ring,list);n.append(body);
      }
     }
     else if(section.id==='audit_quality'){
      const q=section.quality;if(!q?.observed)n.append(empty('Нет проверенных критериев'));
      else{const score=button('',()=>show(section.id),'quality-summary'),ring=el('span','','tremor-donut'),center=el('span','','tremor-donut-center');ring.style.setProperty('--ring-fill','conic-gradient(#287269 0 '+100*q.passed/q.observed+'%, #dbe7eb 0)');center.append(el('strong',q.passed+' / '+q.observed),el('small','соответствуют'));ring.append(center);score.append(ring,el('span','Проверено '+q.observed+' · соответствуют '+q.passed));n.append(score)}
     }
     else if(['director_approvals','director_publications'].includes(section.id)){
      // Exact actionable records are the entire first block, not repeated
      // generic graphs. The enterprise SOP overview stays in its own section.
      queueRows(n,section);
     }
     else{
      if(section.id==='trainer_audit_watch')queueRows(n,section);
      if(section.unit_breakdown?.length)dashFigure(n,section,show);
      dashLine(n,section,show);
      if(section.id!=='trainer_audit_watch'||section.total<=4)n.append(button('Все записи · '+section.total,()=>show(section.id),'dash-all'));
     }
    }
   }
   if(!progressFirst&&!isDirector){const first=main.firstElementChild,progress=el('div');executiveProgress(progress);if(progress.firstElementChild){if(isOwner)main.append(progress.firstElementChild);else if(first)first.after(progress.firstElementChild);else main.append(progress.firstElementChild)}}
   if(isOwner&&attention){main.firstElementChild?.setAttribute('data-owner-confirmed','');cards.classList.add('owner-focus')}
   if(!side.childElementCount)cards.classList.add('lc9-ux-one-column');
   const tools=el('div','','dash-work-actions');
   if(mode==='leadership'&&data.choice.can_manage){
    const editor=el('div');let openEditor=false;
    const refresh=async()=>{if(token!==serial)return;await draw(true)};
    tools.append(button('Управление подчинёнными и поручениями',async()=>{if(discard()&&token===serial){openEditor=true;await leadershipEditor(editor,s.grant_id,refresh);if(editor.isConnected)editor.scrollIntoView({block:'start'})}},'dash-work-action'));
    view.lcOpenLeadership=async()=>{if(!openEditor){openEditor=true;await leadershipEditor(editor,s.grant_id,refresh);if(editor.isConnected)editor.scrollIntoView({block:'start'})}};
    tools.append(editor);
   }
   if(mode==='leadership'&&data.activity?.length){
    const analytics=panel('План и факт TWI по сменам и областям',el('p','Только подтверждённые смены и отдельные области. Текущие действия отделены от фактов выбранного периода; разрезы не суммируются между собой.','muted'));
    analytics.dataset.lc9LeadershipActivity='1';
    // Keep the protected source and its metric IDs; present one exact
    // cohort at a time instead of a document of expanded details tables.
    const tabs=el('div','','exec-chart-tabs leadership-cohorts'),body=el('div','','leadership-cohort-body');analytics.append(tabs,body);
    function drawCohort(a){
     for(const b of tabs.children)b.setAttribute('aria-pressed',String(b.dataset.cohort===a.id));
     const n=el('section','','leadership-cohort');n.dataset.lc9RoleSection=a.id;
     n.append(el('h3',a.cohort.label+' · '+(a.cohort.kind==='shift'?'Смена · '+a.cohort.unit:'Отдельная область')),el('p',a.basis,'muted'));
     if(a.availability==='restricted')n.append(empty('Нет полной области чтения источников. Показатели недоступны.'));
     else n.append(table(['Показатель','Значение','Основание'],a.metrics.map(m=>{
      const b=button(fmt(m.value),()=>show(a.id,m.key),'lc81-number-link');b.dataset.lc9RoleStatus=m.key;b.setAttribute('aria-label',m.label+' · '+fmt(m.value));return [m.label,b,m.basis];
     })));
     body.replaceChildren(n);
    }
    for(const a of data.activity){const b=button(a.cohort.label+(a.cohort.kind==='shift'?' · '+a.cohort.unit:''),()=>{if(discard())drawCohort(a)},'');b.dataset.cohort=a.id;tabs.append(b)}
    drawCohort(data.activity[0]);
    tools.prepend(button('К плану и факту TWI',()=>analytics.scrollIntoView({block:'start'}),'dash-work-action'));
    view.append(cards,tools,bottom,analytics,source,detail);
   }else view.append(cards,...(tools.childElementCount?[tools]:[]),bottom,source,detail);
   out.replaceChildren(view);
   if(reopenLeadership&&view.lcOpenLeadership)await view.lcOpenLeadership();
   if(mode==='instructors'&&by.get('instructors')?.availability==='available')await show('instructors');
  }
  const changed=()=>{if(viewKey==='analytics')return;serial++;priorityBar.replaceChildren();out.replaceChildren(empty('Фильтры изменены. Нажмите «Обновить ролевой дашборд».'));common.replaceChildren()};
  for(const field of [unitField,from.querySelector('input'),to.querySelector('input')])field.addEventListener('change',changed);
  // drawDashHead: original two-part header, wired to real server filters.
  root.classList.add('exec-dash','compact-dash','lc9-ux-dash');
  const hero=el('section','','dash-top exec-hero'),intro=el('div'),heroDay=el('span','Состояние на '+d.day,'dash-eyebrow'),heroTitle=el('h2','Ролевой дашборд'),heroScope=el('p');
  intro.append(heroDay,heroTitle,heroScope);
  const controls=el('div','','dash-controls'),period=el('div','','dash-period'),priorityBar=el('div','','exec-kpis'),periodSummary=el('span','','dash-period-caption');
  period.hidden=true;controls.classList.add('dash-assigned-controls');
  period.append(from,to);const toggle=button('Период',()=>{period.hidden=!period.hidden;toggle.setAttribute('aria-expanded',String(!period.hidden))},'dash-filter-toggle');toggle.dataset.dashPeriod='';toggle.setAttribute('aria-expanded','false');toggle.append(periodSummary);
  if(viewKey==='analytics'){
   const presets=el('div','','ux-analysis-tabs');presets.setAttribute('aria-label','Период');
   const refresh=async()=>{for(const x of presets.children)x.setAttribute('aria-pressed',String(x.dataset.period===periodPreset));await draw()};
   for(const [key,label] of [['closed3','3 полных месяца'],['month','Месяц'],['quarter','Квартал'],['year','Год']]){
    const b=button(label,async()=>{if(!discard())return;periodPreset=key;const days=presetBounds(d.day,key);from.querySelector('input').value=days.from;to.querySelector('input').value=days.to;await refresh()});b.dataset.period=key;b.setAttribute('aria-pressed',String(key===periodPreset));presets.append(b)
   }
   const apply=button('Применить период',async()=>{if(!discard())return;const start=from.querySelector('input'),end=to.querySelector('input');if(!start.reportValidity()||!end.reportValidity()||start.value>end.value){note('Дата начала должна быть не позже даты окончания.',true);return}periodPreset='custom';await refresh()},'primary');
   period.append(apply);
   unitField.addEventListener('change',()=>{if(discard())void run(refresh);else unitField.value=profileSelections.get(selected.grant_id)?.unit_id||''});
   controls.append(unit,presets,toggle,period);
  }else controls.append(unit,toggle,button('Обновить ролевой дашборд',async()=>{if(discard())await draw()},'primary dash-refresh'),period);
  if(mode==='dashboard'&&!viewKey&&(fixedGrantId&&selected.analytics||!selected.analytics&&['LC81_TWI_SAFETY_HEAD','LC81_TWI_DIRECTOR'].includes(selected.profile))){
   const link=button(selected.analytics?'Аналитика этой области':'Анализ по СОП',async()=>{
    if(!discard())return;
    const prepared=await roleDashboard('analyticsScoped',selected.grant_id,null,'analytics');
    const back=button('← Назад к дашборду',async()=>{if(discard())root.replaceChildren(await roleDashboard('dashboard',selected.grant_id))});
    root.replaceChildren(back,prepared);
   },'dash-work-action');link.dataset.roleAnalyticsOpen='';controls.append(link);
  }
  hero.append(intro,controls,priorityBar);root.append(hero,out);
  if(mode==='dashboard'&&!fixedGrantId){
   const extra=panel('Дополнительный обзор',el('p','Общие показатели используют все действующие полномочия аккаунта и отдельный фильтр. Они не входят в выбранный ролевой срез.','muted'),
    button('Открыть общие показатели',async()=>{if(discard())common.replaceChildren(await report('center.read'))}),common);
   root.append(extra);
  }
  await draw();return root;
 }
 async function report(kind,focus=null){
  const d=await api(query('center/options',{kind})),unit=select('unit_id','Подразделение (точное)',[...(d.all?[['','Всё предприятие']]:[]),...opts(d.units)]),from=date('from','С даты',d.day.slice(0,7)+'-01'),to=date('to','По дату',d.day),out=el('div'),root=el('div');
  const compact=nativeLinks()&&kind==='analytics.read';if(compact)root.classList.add('lc9-ux-analytics');
  if(compact&&!focus&&['requires_admin','unavailable'].includes(d.profile_state)){const n=panel('Кабинет аналитики не выбран',empty('Нужно назначить действующий основной кабинет. Личные и управленческие области не складываются.'));n.dataset.profileAnalytics='';return n}
  if(compact&&!focus&&d.profile_scope?.grant_id&&analysisProfile(d.profile_scope.profile)){
   const role=await roleDashboard('analytics',d.profile_scope.grant_id,null,'analytics');role.dataset.profileAnalytics='';return role;
  }
  const profile=compact&&!focus?d.profile_scope:null,previous=profile?profileSelections.get(profile.grant_id):reportSelection;
  let preset=previous?.preset||(compact&&!focus?'closed3':'month');
  const unitId=previous?.unit_id;
  unit.querySelector('select').value=(unitId===''&&d.all||d.units.some(x=>x.id===unitId))?unitId:d.default_unit;
  const dates=preset==='custom'&&previous?previous:presetBounds(d.day,preset);
  from.querySelector('input').value=dates.from;to.querySelector('input').value=dates.to;
  const scope=()=>({unit_id:unit.querySelector('select').value,from:from.querySelector('input').value,to:to.querySelector('input').value});
  const scopeListeners=new Set(),saveSelection=()=>{reportSelection={...scope(),preset};if(profile)profileSelections.set(profile.grant_id,reportSelection);for(const fn of scopeListeners)fn()};
  root.lc81ReportScope={read:scope,onChange:fn=>scopeListeners.add(fn)};
  let drawSerial=0;
  async function draw(){
   const serial=++drawSerial,s=scope();saveSelection();
   const data=await api(query('center/view',{kind,...s}));if(serial!==drawSerial)return;
   const sub=el('div'),evidence=el('div'),metrics=focus==='roi'?data.metrics.filter(m=>m.id.startsWith('effect_')):nativeLinks()&&kind==='analytics.read'?data.metrics.filter(m=>!m.id.startsWith('effect_')):data.metrics;
   let evidenceSerial=0;
   const show=async(id,offset=0,selected=s)=>{
    if(!discard()||serial!==drawSerial)return;
    const request=++evidenceSerial,endpoint=query('center/evidence',{kind,...selected,id,offset});
    const native=nativeLinks(),current=()=>request===evidenceSerial&&serial===drawSerial&&evidence.isConnected;
    const stale=()=>{if(current()){evidence.replaceChildren(empty('Запись или основание изменились. Обновите показатель.'));sub.replaceChildren()}};
    if(native){evidence.replaceChildren(empty('Проверка исходных записей…'));sub.replaceChildren()}
    let r;try{r=await api(endpoint)}catch(e){if(native)stale();throw e}
    if(request!==evidenceSerial||serial!==drawSerial)return;
    const openRow=x=>{
     const control=native?checkedSource(sub,x,{read:async()=>(await api(endpoint)).items,current,match:(a,b)=>a.state===b.state&&a.included===b.included&&(!/^(audit|roi)_ux:/.test(id)||['reason','observed','passed','criterion_id','amount_minor','gross_minor','cost_minor'].every(k=>a[k]===b[k])),back:()=>show(id,offset,selected),stale}):route(sub,x.route);
     if(control instanceof HTMLElement){control.dataset.uxSourceKey=x.key;if(x.route?.fact_id)control.dataset.uxFactId=x.route.fact_id;if(x.route?.target_id)control.dataset.uxTargetId=x.route.target_id}
     return control;
    };
    const auditInsight=native&&id.startsWith('audit_ux:'),sourceCaption=auditInsight&&r.source==='auditRegistry → summarizeAudits'?'Реестр аудитов · расчёт по критериям':r.source;
    const n=panel(r.label,el('p','Период основания: '+selected.from+' — '+selected.to+' · '+(d.units.find(u=>u.id===selected.unit_id)?.name||'Всё предприятие'),'muted'),el('p',metricText({...r,availability:'available'})+' · '+sourceCaption),el('p',r.definition),...(!auditInsight||r.rules!==r.definition?[el('p',r.rules,'muted')]:[]),table(['Дата','Запись','Сотрудник','Состояние','В расчёте','Основание','Источник'],r.items.map(x=>[x.date,x.label,x.person,auditInsight?(state[x.state]||x.state):x.state,x.included?'Числитель / факт':'Только знаменатель',x.reason,openRow(x)])));
    n.dataset.uxInsightEvidence=r.id;
    if(r.money)n.prepend(el('p','Валовой эффект: '+money(r.money.gross_minor,r.money.currency)+' · затраты: '+money(r.money.cost_minor,r.money.currency)+' · чистый: '+money(r.money.net_minor,r.money.currency),'ux-money-summary'));
    if(r.items.some(x=>Object.hasOwn(x,'amount_minor')))n.append(table(['Запись','Валовой эффект','Затраты','Чистый эффект'],r.items.map(x=>[x.label,money(x.gross_minor,x.currency),money(x.cost_minor,x.currency),money(x.amount_minor,x.currency)])));
    if(r.total>50)n.append(button('Предыдущая страница',()=>show(id,Math.max(0,offset-50),selected)),el('p',(offset+1)+'–'+Math.min(offset+50,r.total)+' из '+r.total),button('Следующая страница',()=>show(id,Math.min(Math.max(0,r.total-1),offset+50),selected)));
    evidence.replaceChildren(n);sub.replaceChildren();if(evidence.isConnected)evidence.scrollIntoView({block:'nearest'});
   };
   const profileHost=el('div');
   let analysisModel=null,openAnalysis=null,analysisProof=null,clearAnalysis=()=>{};
   if(profile){
    const selected={...s,grant_id:profile.grant_id,unit_id:profile.service_default&&s.unit_id===profile.root_id?'':s.unit_id};
    if(selected.unit_id&&!profile.unit_ids.includes(selected.unit_id))profileHost.append(panel('Профильная аналитика',empty('Выбранная область не относится к основному кабинету. Ниже только общий разрешённый отчёт.')));
    else{
     let model;try{model=(await api(query('center/role-view',selected))).period_analytics}catch(e){model=null}
     if(serial!==drawSerial)return;
     const proof=el('div','','lc9-analysis-proof'),detail=el('div','','lc9-analysis-detail'),proofGrid=el('div','','lc9-analysis-proof-grid');
     proofGrid.append(proof,detail);proofGrid.hidden=true;
     let seq=0;
     const open=async(id,offset=0,label='')=>{
      if(!discard()||serial!==drawSerial)return;
      proofGrid.hidden=false;
      const token=++seq,endpoint=query('center/role-evidence',{...selected,section:id,status:'',person_id:'',offset});
      const current=()=>serial===drawSerial&&token===seq&&proof.isConnected;
      const stale=()=>{if(current()){proof.replaceChildren(empty('Основание или область изменились. Обновите отчёт.'));detail.replaceChildren()}};
      proof.replaceChildren(empty('Проверка исходных записей…'));detail.replaceChildren();
      let v;try{v=await api(endpoint)}catch(e){stale();throw e}if(!current())return;
      const p=panel(v.title,el('p',v.basis,'muted'),el('p','Записей: '+v.total));p.dataset.periodEvidenceList=id;
      if(label)p.prepend(el('p',label,'lc9-analysis-selection'));
      p.prepend(button('Снять выбор',()=>{if(!discard())return;seq++;proofGrid.hidden=true;proof.replaceChildren();detail.replaceChildren();out.querySelectorAll('[data-analytics-pick]').forEach(n=>n.setAttribute('aria-pressed','false'))}));
      p.append(v.items.length?table(['Дата','Подразделение','Запись','Основание','Источник'],v.items.map(x=>[ruDate(x.date),x.unit,x.label,x.detail,checkedSource(detail,x,{read:async()=>(await api(endpoint)).items,current,match:(a,b)=>a.date===b.date&&a.status===b.status,back:()=>open(id,offset,label),stale})])):empty('Нет записей в этом срезе.'));
      if(offset>0)p.append(button('Предыдущие записи',()=>open(id,Math.max(0,offset-v.limit),label)));
      if(offset+v.limit<v.total)p.append(button('Следующие записи',()=>open(id,offset+v.limit,label)));
      proof.replaceChildren(p);proof.scrollIntoView({block:'nearest'});
     };
     analysisModel=model;openAnalysis=open;analysisProof=proofGrid;clearAnalysis=()=>{seq++;proofGrid.hidden=true;proof.replaceChildren();detail.replaceChildren()};
    }
   }
   const header=panel(focus==='roi'?'Отчёт по экономическому эффекту':kind==='center.read'?'Оперативный обзор':kind==='analytics.read'?'Аналитика за период':'Дерево показателей',el('p','Дата среза: '+data.day+' · '+s.from+' — '+s.to+' · '+(d.units.find(u=>u.id===s.unit_id)?.name||'Всё предприятие')),el('p','Отдельные показатели используют исходные определения LC7. Недоступные источники не заменяются нулями.','muted'));
   if(compact)header.classList.add('ux-analysis-summary');
   const cards=el('div',undefined,'lc81-grid');
   const groups=new Map();for(const m of metrics){if(!groups.has(m.group))groups.set(m.group,[]);groups.get(m.group).push(m)}
   // dashAnalytics from 01-dashboard-original/preview/index.html.
   // Fixed months, teaching records and simulated popups are replaced by
   // the actual protected center/view and center/evidence projections.
   function insightButton(label,x,cls=''){
    const b=button(label,()=>show(x.id),cls);b.dataset.uxInsightId=x.id;b.dataset.count=x.count;b.dataset.value=x.value??'';b.dataset.denominator=x.denominator??'';return b;
   }
   function dashRoiBlock(host,model){
    const block=el('div','','ux-roi-analytics');block.dataset.uxRoiAnalytics='';host.append(block);
    if(!model){dashPanel(block,'Подтверждённые денежные факты','Нет полной подтверждённой области доступа к денежным источникам.');return}
    const actual=dashPanel(block,'Подтверждённые денежные факты · валюты не суммируются','Только действующие независимо подтверждённые факты за завершённые периоды целиком в фильтре.');
    actual.dataset.roiGroup='confirmed';const grid=el('div','','ux-money-grid');actual.append(grid);
    if(!model.confirmed.length)grid.append(empty('Нет подтверждённых сумм за выбранный период.'));
    for(const x of model.confirmed){
     const v=x.money,card=el('div','','ux-money-card'),summary=insightButton('',x,'ux-money-total');
     summary.append(el('small',v.currency+' · подтверждённых записей: '+v.count),el('strong',money(v.net_minor,v.currency)),el('span','Отрицательных фактов: '+v.negative_count));card.append(summary);
     const benefit=v.gross_minor,cost=v.cost_minor,net=v.net_minor,min=Math.min(0,benefit,net),max=Math.max(0,benefit,net),range=Math.max(max-min,1),y=n=>100*(n-min)/range;
     const chart=el('div','','tremor-waterfall');
     for(const [label,amount,key,from,to] of [['Валовой эффект',benefit,'effect',0,benefit],['Затраты',-cost,'cost',benefit,net],['Чистый эффект',net,'net',0,net]]){
      const step=button('',()=>show(x.id),'tremor-water-step');step.dataset.roi=key;step.dataset.value=amount;step.dataset.currency=v.currency;
      const plot=el('span','','tremor-water-plot'),base=el('i','','tremor-water-zero'),fill=el('i','','tremor-water-fill');base.style.bottom=y(0)+'%';fill.style.bottom=y(Math.min(from,to))+'%';fill.style.height=100*Math.abs(to-from)/range+'%';plot.append(base,fill);plot.setAttribute('aria-hidden','true');step.append(plot,el('span',label),el('strong',money(amount,v.currency)));chart.append(step);
     }card.append(chart);grid.append(card)
    }
    const separate=el('div','','dash-body-grid');block.append(separate);
    for(const [key,title,desc] of [['forecast','Ожидаемый эффект первого года','Текущие годовые сценарии, не сумма за выбранный закрытый период.'],['pending_calculations','Расчёты на проверке','Подмножество годового прогноза; не прибавлять к нему и не считать денежным фактом.'],['drafts','Денежные суммы на проверке · не подтверждённый эффект','Черновики фактов полностью в фильтре; не складываются с подтверждённым эффектом.']]){
     const p=dashPanel(separate,title,desc),xs=model[key];p.dataset.roiGroup=key;
     if(xs===null)p.append(empty('Нет надёжной суммы.'));else if(!xs.length)p.append(empty('Нет записей.'));else for(const x of xs){const v=x.money,b=insightButton('',x,'ux-money-total');b.append(el('small',v.currency+' · '+v.count+' записей'),el('strong',money(v.net_minor,v.currency)),el('span','Валовой: '+money(v.gross_minor,v.currency)+' · затраты: '+money(v.cost_minor,v.currency)));p.append(b)}
    }
    const comparisons=el('div','','dash-body-grid');block.append(comparisons);
    function signedRows(title,basis,xs){
     const p=dashPanel(comparisons,title,basis);if(xs===null){p.append(empty('Нет данных.'));return}if(!xs.length){p.append(empty('Нет подтверждённых фактов.'));return}
     for(const c of new Set(xs.map(x=>x.currency))){
      const group=xs.filter(x=>x.currency===c),max=Math.max(1,...group.map(x=>Math.abs(x.money.net_minor)));p.append(el('h3',c));
      for(const x of group){const b=insightButton('',x,'ux-signed-row'),rail=el('span','','ux-signed-track'),fill=el('i'),v=x.money.net_minor;fill.style.width=50*Math.abs(v)/max+'%';fill.className=v<0?'negative':'positive';rail.append(fill);rail.setAttribute('aria-hidden','true');const title=el('span','','ux-value-line');title.append(el('strong',x.label),el('span',money(v,c)));b.append(title,rail,el('small',x.count+' фактов'));p.append(b)}
     }
    }
    signedRows('Динамика чистого факта','По месяцу окончания подтверждённого периода; пропуск не означает нулевую экономию.',model.timeline);
    signedRows('Сравнение подразделений','Единая шкала в пределах каждой валюты.',model.units);
    const causes=dashPanel(block,'Причины недостижения денежной цели','Только сопоставимые цели с зафиксированным недостижением; неразобранная причина отдельно.');
    if(!model.causes.length)causes.append(empty('Нет таких целей в выбранном периоде.'));
    for(const c of new Set(model.causes.map(x=>x.currency))){
     const xs=model.causes.filter(x=>x.currency===c),max=Math.max(1,...xs.map(x=>x.shortfall_minor));causes.append(el('h3',c));
     for(const x of xs){const b=insightButton('',x,'dash-pareto'),rail=el('i');b.append(el('strong',x.label),el('span',money(x.shortfall_minor,c)+' · '+x.count+' целей'));rail.style.width=100*x.shortfall_minor/max+'%';b.append(rail);causes.append(b)}
    }
   }
   const addMonthlyCharts=()=>{
     const openMonth=(month,id)=>{
      const b=bounds(month),selected={...s,from:b.from>s.from?b.from:s.from,to:b.to<s.to?b.to:s.to};
      return show(id,0,selected);
     };
     const addChart=(title,labels,series,headers,values,ids)=>{
      const drill=(i,j)=>labels[i]&&ids[j]?openMonth(labels[i],ids[j]):undefined;
      const h=el('div',undefined,'lc81-chart'),p=panel(title,h,table(headers,values.map((row,i)=>[row[0],...row.slice(1).map((v,j)=>button(String(v),()=>drill(i,j),'lc81-number-link'))])));header.append(p);
      requestAnimationFrame(()=>{if(h.isConnected)localChart(h,labels,series,{onClick:(i,j)=>{if(h.isConnected)void run(()=>drill(i,j))}})});
     };
     if(Array.isArray(data.cohortMonths)&&!data.cohortMonths.length)header.append(panel('Назначения обучения по месяцам когорты',empty('За выбранный период нет назначений обучения.')));
     if(data.cohortMonths?.length){const x=data.cohortMonths;
      if(compact&&focus!=='roi'){
       const p=dashPanel(header,'Назначения обучения по месяцам когорты','Назначено и завершено из назначенных: текущий статус когорты, не исторический срез факта. Общая количественная шкала.'),max=Math.max(1,...x.map(r=>r.assignments));
       for(const r of x){const line=el('div','','ux-cohort-line'),label=el('div','','ux-value-line'),track=el('span','','ux-cohort-track'),a=button('Назначено · '+r.assignments,()=>openMonth(r.id,'training_assigned'),'ux-cohort-number'),b=button('Завершено · '+r.completed,()=>openMonth(r.id,'training_completed'),'ux-cohort-number');label.append(el('strong',r.id),a,b);
        for(const [n,k] of [[r.assignments,'plan'],[r.completed,'fact']]){const i=el('i',undefined,k);i.style.width=100*n/max+'%';track.append(i)}track.setAttribute('aria-hidden','true');line.append(label,track);p.append(line)}
      }else addChart('Назначения обучения по месяцам когорты',x.map(r=>r.id),[{name:'Назначено',data:x.map(r=>r.assignments)},{name:'Завершено из назначенных',data:x.map(r=>r.completed)}],['Месяц','Назначено','Завершено'],x.map(r=>[r.id,r.assignments,r.completed]),['training_assigned','training_completed'])
     }
     if(Array.isArray(data.auditMonths)&&!data.auditMonths.length&&!(compact&&data.audit_insights))header.append(panel('Факты аудита L1',empty('За выбранный период нет фактических аудитов L1.')));
     if(data.auditMonths?.length&&!(compact&&data.audit_insights?.groups?.some(g=>g.availability==='available'))){const x=data.auditMonths;addChart('Факты аудита L1',x.map(r=>r.id),[{name:'Аудиты',data:x.map(r=>r.count)}],['Месяц','Аудиты'],x.map(r=>[r.id,r.count]),['audit_count'])}
   };
   if(kind==='center.read'){
    const primary=['twi_first','training_overdue','skill_coverage','audit_count','actions_overdue','effect_pending','lc83_familiarization_coverage','lc83_familiarization_overdue'];
    for(const m of metrics.filter(x=>primary.includes(x.id))){
     const kpi=m.availability==='restricted'?el('strong',metricText(m),'lc81-kpi'):button(metricText(m),()=>goMetric?goMetric(m.id,s,()=>show(m.id)):show(m.id),'lc81-kpi lc81-kpi-link');
     cards.append(panel(m.label,kpi,m.availability==='restricted'?empty('Ограничено правами'):button('Раскрыть расчёт',()=>show(m.id))));
    }
    header.append(cards);
    const attention=panel('Требует внимания');
    for(const x of data.attention.filter(x=>x.count>0).sort((a,b)=>['urgent','review','plan'].indexOf(a.priority)-['urgent','review','plan'].indexOf(b.priority))){
     const det=el('details');det.append(el('summary',x.label+' · '+x.count),el('p',priority[x.priority]),el('p',x.advice),el('p',x.basis,'muted'));
     if(x.records.length)det.append(table(['Дата','Запись','Источник'],x.records.map(r=>[r.date,r.label,route(sub,r.route)])));
     if(x.count>x.records.length)det.append(empty('Показаны первые 20 доступных записей. Откройте соответствующий реестр.'));
     attention.append(det);
    }
    if(!attention.querySelector('details'))attention.append(empty('Нет доступных предупреждений. Это не означает отсутствие отклонений в недоступных разделах.'));
    header.append(attention);addMonthlyCharts();
   }else{
    if(kind==='analytics.read'){
     if(focus!=='roi'){if(compact)dashAnalytics(header,data.audit_insights,id=>show(id));const start=header.children.length;addMonthlyCharts();if(compact)for(const n of [...header.children].slice(start))n.dataset.lc9AnalysisTopic=n.textContent.startsWith('Факты аудита')?'audit':'training'}
     if(focus!=='roi'&&data.auditGroups?.length){
      const methods=panel('Аудиты по отдельным методикам и версиям',table(['Методика','Версия','Аудитов','Наблюдалось','Да','Результат'],data.auditGroups.map(x=>[compact?auditMethodName(x.methodCode):x.methodCode,x.version,x.count,x.observed,x.passed,x.observed?fmt(100*x.passed/x.observed)+'%':'—'])));
      if(compact)methods.dataset.uxAuditMethods='';
      header.append(methods);
     }
     if(compact&&focus==='roi')dashRoiBlock(header,data.roi_insights);
     if(!(compact&&focus==='roi')&&data.currencies!==null&&(!nativeLinks()||focus==='roi'))header.append(panel('Подтверждённые денежные факты · валюты не суммируются',data.currencies.length?table(['Валюта','Фактов','Валовый эффект','Затраты','Инвестиции','Чистый эффект'],data.currencies.map(x=>[x.currency,x.count,money(x.gross,x.currency),money(x.recurring,x.currency),money(x.investment,x.currency),money(x.net,x.currency)])):empty('За период нет действующих подтверждённых денежных фактов')));
    }
    if(focus==='roi'&&!compact&&Array.isArray(data.draft_currencies))header.append(panel('Денежные суммы на проверке · не подтверждённый эффект',data.draft_currencies.length?table(['Валюта','Черновиков','Валовый эффект','Затраты','Инвестиции','Чистый эффект'],data.draft_currencies.map(x=>[x.currency,x.count,money(x.gross,x.currency),money(x.recurring,x.currency),money(x.investment,x.currency),money(x.net,x.currency)])):empty('За выбранный период нет денежных фактов на проверке')));
    if(focus==='roi'&&!compact&&data.currencies===null)header.append(panel('Подтверждённые денежные факты',empty('Итоги недоступны: нет полного подтверждённого доступа к источникам. Не заменяются нулём.')));
    if(focus==='roi')header.append(el('p','Годовой сценарий и техническая проверка не являются денежным фактом. Итоги включают только действующие независимо подтверждённые факты за закрытые периоды.','muted'));
    for(const [name,items] of groups){const group=panel(name,metricTable(items,show));if(compact&&!focus)group.dataset.lc9AnalysisTopic=topicOf(items[0].id);header.append(group)}
    if(kind==='metrics.read'){
     const by=new Map(metrics.map(m=>[m.id,m]));
     header.append(panel('Связи показателей · не единый рейтинг',table(['От','К','Тип связи'],data.relations.map(r=>{const a=by.get(r.from),b=by.get(r.to);return [a.availability==='restricted'?a.label:button(a.label,()=>show(a.id)),b.availability==='restricted'?b.label:button(b.label,()=>show(b.id)),r.label]}))));
    }
   }
   if(focus!=='roi'&&kind!=='metrics.read'&&data.annual!==null)header.append(panel('Годовой контроль L1 · '+data.day.slice(0,4),el('p','Только подтверждённый вне портала статус. Календарный год, не выбранный месячный период.','muted'),data.annual.length?table(['Инструктор','Норма','Зачтено','Осталось','Состояние'],data.annual.map(x=>[route(sub,{type:'annual_l1',id:x.person_id,year:x.year,unit_id:s.unit_id},x.person),x.required??'—',x.actual??'—',x.remaining??'—',x.status])):empty('Нет инструкторов в выбранной области.')));
   if(focus!=='roi'&&Object.hasOwn(data,'training_activity'))header.append(trainingActivityPanel(data.training_activity,'Обучение по СОП',sub));
   if(focus!=='roi')header.append(assistant({type:'report',kind,scope:s,group:'all'},'ИИ-помощник отчёта'));
   if(compact&&!focus){
    const panes=new Map(topics.map(([id])=>[id,[]]));
    for(const n of [...header.children].slice(3)){
     const id=topicForNode(n,n.dataset.lc9AnalysisTopic||(n.textContent.startsWith('Годовой контроль')?'audit':n.textContent.startsWith('Обучение по СОП')?'training':'overview'));
     panes.get(id).push(n);
    }
    const selectedCaption=analysisModel?.scope?.label||d.units.find(u=>u.id===s.unit_id)?.name;
    const preferred=/CHIEF_ENGINEER/.test(profile?.profile||'')?'sop':'training';
    const workspace=analyticsArea({key:profile?.grant_id||'shared',caption:selectedCaption,from:s.from,to:s.to,model:analysisModel,open:openAnalysis,clear:()=>{clearAnalysis();evidenceSerial++;evidence.replaceChildren();sub.replaceChildren()},panels:panes,defaultTopic:preferred});
    out.replaceChildren(profileHost,workspace,...(analysisProof?[analysisProof]:[]),evidence,sub);
   }else{header.append(evidence,sub);out.replaceChildren(header)}

   if(kind==='metrics.read'&&pendingMetric){
    const focus=pendingMetric;pendingMetric=null;
    if(metrics.some(m=>m.id===focus.id&&m.availability!=='restricted'))await show(focus.id);
   }
  }
  const choosePreset=key=>async()=>{if(!discard())return;preset=key;const b=presetBounds(d.day,key);from.querySelector('input').value=b.from;to.querySelector('input').value=b.to;await draw()};
  if(!(compact&&!focus))for(const field of [unit,from,to])field.querySelector('input,select').addEventListener('change',()=>{if(!discard()){const saved=reportSelection;if(saved){unit.querySelector('select').value=saved.unit_id;from.querySelector('input').value=saved.from;to.querySelector('input').value=saved.to}return}if(field!==unit)preset='custom';drawSerial++;out.replaceChildren(empty('Фильтры изменены. Нажмите «Обновить» для общего обзора.'));saveSelection()});
  if(compact){
   const controls=el('div','','ux-analysis-controls'),presets=el('div','','ux-analysis-tabs');
   const options=focus?[['month','Месяц'],['three','3 месяца'],['six','6 месяцев'],['quarter','Квартал'],['year','Год']]:[['closed3','3 полных месяца'],['month','Месяц'],['quarter','Квартал'],['year','Год']];
   const sync=()=>{for(const x of presets.children)x.setAttribute('aria-pressed',String(x.dataset.period===preset))};
   for(const [key,label] of options){const b=button(label,async()=>{await choosePreset(key)();sync()});b.dataset.period=key;presets.append(b)}sync();
   if(focus){
    controls.append(unit,from,to);
    const actions=el('div','','ux-analysis-footer');actions.append(presets,button('Обновить',async()=>{if(discard()){await draw();sync()}},'primary'));
    const filters=panel('Область и период',controls,actions);filters.classList.add('ux-analysis-scope');root.append(filters,out);
   }else{
    const custom=el('div','','lc9-analysis-custom');custom.hidden=true;
    const toggle=button('Свой период',()=>{custom.hidden=!custom.hidden;toggle.setAttribute('aria-expanded',String(!custom.hidden));if(!custom.hidden)from.querySelector('input').focus()});
    toggle.setAttribute('aria-expanded','false');
    custom.append(from,to,button('Применить',async()=>{
     if(!discard())return;
     const f=from.querySelector('input'),t=to.querySelector('input');
     if(!f.reportValidity()||!t.reportValidity()||f.value>t.value){note('Дата начала должна быть не позже даты окончания.',true);return}
     preset='custom';await draw();sync();custom.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.focus();
    },'primary'));
    const pickUnit=unit.querySelector('select');
    if(pickUnit.options[0]?.value==='')pickUnit.options[0].textContent='Вся разрешённая область';
    pickUnit.addEventListener('change',()=>{if(!discard()){pickUnit.value=(profile?profileSelections.get(profile.grant_id):reportSelection)?.unit_id??d.default_unit;return}void run(draw)});
    controls.classList.add('lc9-analysis-filterline');controls.append(unit,presets,toggle);
    const filters=panel('Аналитика TWI',controls,custom);filters.classList.add('ux-analysis-scope','lc9-analysis-filters');root.append(filters,out);
   }
  }else root.append(panel('Область и период',el('p','Единая область для дашборда, аналитики, подробных отчётов и дерева показателей.','muted'),unit,from,to,button('Месяц',choosePreset('month')),button('Квартал',choosePreset('quarter')),button('Год',choosePreset('year')),button('Обновить',async()=>{if(discard())await draw()},'primary')),out);
  await draw();return root;
 }

 const effectLabels={hours:'Часы в год',annualBenefit:'Валовый годовой эффект',annualNet:'Чистый годовой эффект',yearOne:'Эффект первого года',roi:'ROI, %',payback:'Окупаемость, мес.'};
 function scenario(method,initial={},locked=false){
  const defs=method==='time'?[['deltaSeconds','Разница времени, с'],['cyclesPerYear','Циклов в год',1,1],['hourRate','Стоимость часа',0],['realization','Реализация, %',0],['investment','Инвестиции',0],['annualCost','Годовые затраты',0]]:[['annualGross','Годовой валовый эффект'],['investment','Инвестиции',0],['annualCost','Годовые затраты',0]];
  const fields=defs.map(([k,l,min,step])=>num(k,l,initial[k]??(k==='realization'?100:k==='cyclesPerYear'?1:0),step||'any',min??null));
  if(locked&&method==='time'){fields[0].querySelector('input').readOnly=true;fields[0].querySelector('input').value=initial.deltaSeconds??0;fields[0].append(el('small','Фактическую разницу определяет сервер из проверенного источника.','muted'))}
  return {fields,get:f=>Object.fromEntries(defs.map(([k])=>[k,Number(value(f,k))]))};
 }
 function resultTable(result,currency){return table(['Расчётный показатель','Значение'],Object.entries(effectLabels).map(([k,l])=>[l,['hours','roi','payback'].includes(k)?fmt(result[k]):major(result[k],currency)]))}
 async function roiEditor(host){
  if(!discard())return;const d=await api('roi/options'),kind=pick('source_type','Источник',[['frv','ФРВ'],['task','Самостоятельное мероприятие']],'task'),out=el('div');
  const load=button('Выбрать источник',async()=>{
   if(!discard())return;const t=kind.querySelector('select').value,items=t==='frv'?d.frv:d.actions;
   if(!items.length){out.replaceChildren(empty('Нет доступных источников без карточки эффекта'));return}
   const source=pick('source_id','Источник',opts(items,'label')),method=pick('method','Способ расчёта',t==='frv'?[['time','По времени']]:[['time','По времени'],['direct','Прямой денежный сценарий']],t==='frv'?'time':'direct'),sub=el('div');
   out.replaceChildren(source,method,button('Открыть расчёт',()=>{
    if(!discard())return;const x=items.find(r=>r.id===source.querySelector('select').value),m=method.querySelector('select').value;
    if(!x||!m)throw Error('Выберите источник и способ расчёта');const e=scenario(m);
    sub.replaceChildren(panel('Годовой плановый сценарий · не денежный факт',el('p','Подразделение: '+(d.units.find(u=>u.id===x.unit_id)?.name||'—')),form([fill(input('title','Название'),x.label),pick('owner_id','Ответственный',opts(d.people)),pick('currency','Валюта',d.currencies.map(c=>[c,c]),'RUB'),...e.fields,input('plan_basis','Основание планового расчёта'),date('review_due','Срок проверки',d.day)],'Создать карточку',async f=>{
     if(kind.querySelector('select').value!==t||source.querySelector('select').value!==x.id||method.querySelector('select').value!==m)throw Error('Источник изменился. Повторите выбор.');
     await save('roi/create',{study_id:t==='frv'?x.id:null,action_id:t==='task'?x.id:null,owner_id:value(f,'owner_id'),unit_id:x.unit_id,currency:value(f,'currency'),method:m,title:value(f,'title'),plan:e.get(f),plan_basis:value(f,'plan_basis'),review_due:value(f,'review_due')},'Карточка эффекта создана');
    })));
   }),sub);
  });
  hostSet(host,panel('Новая карточка экономического эффекта',kind,load,out));
 }
 function factEditor(host,d,old,command){
  const flds=[date('period_from','Начало периода',old?.period_from||d.last_closed),date('period_to','Конец периода',old?.period_to||d.last_closed),num('gross','Валовый денежный факт, '+d.currency,(old?.gross_minor??0)/100,0.01),num('recurring','Затраты, '+d.currency,(old?.recurring_minor??0)/100,0.01,0),num('investment','Инвестиции, '+d.currency,(old?.investment_minor??0)/100,0.01,0),fill(input('evidence','Первичные документы / основание'),old?.evidence)];
  hostSet(host,panel('Фактические деньги за закрытый период',el('p','Суммы не выводятся автоматически из годового сценария; нужны первичные документы.'),form(flds,'Сохранить черновик факта',f=>command(old?'fact.save':'fact.create',{...(old?{fact_id:old.id,fact_rev:old.rev}:{}),period_from:value(f,'period_from'),period_to:value(f,'period_to'),gross_minor:Math.round(Number(value(f,'gross'))*100),recurring_minor:Math.round(Number(value(f,'recurring'))*100),investment_minor:Math.round(Number(value(f,'investment'))*100),evidence:value(f,'evidence')}))));
 }
 async function twiEditor(host,d,command){
  if(!discard())return;const o=await api(query('roi/twi-options',{id:d.id})),kind=pick('kind','Источник сравнения',[['assignment','Назначения одного контекста']],'assignment'),sub=el('div'),result=el('div');
  const choose=button('Выбрать источник',()=>{
   if(!discard())return;
   const k=kind.querySelector('select').value,items=o.assignments;
   if(!items.length){sub.replaceChildren(empty('Нет доступного источника'));return}
   sub.replaceChildren(form([pick('source_id','Источник',opts(items,'label')),date('before_from','До: с',''),date('before_to','До: по',''),date('after_from','После: с',''),date('after_to','После: по','')],'Проверить сопоставимость',async f=>{
    const scope={kind:k,source_id:value(f,'source_id'),unit_id:o.unit_id,...Object.fromEntries(['before_from','before_to','after_from','after_to'].map(x=>[x,value(f,x)]))};
    if(kind.querySelector('select').value!==k)throw Error('Источник изменился');
    const p=await api('roi/twi-preview',{id:d.id,expected_revision:d.rev,scope});f.lcResetForm?.();
    const n=panel('Сравнение TWI',table(['Группа','Назначено','Завершено','Среднее время, мин'],[['До',p.baseline.total,p.baseline.complete,fmt(p.baseline.meanMinutes)],['После',p.result.total,p.result.complete,fmt(p.result.meanMinutes)]]),el('p',p.comparable?'Сопоставимо · разница '+fmt(p.delta_minutes)+' мин':'Группы не сопоставимы. Незавершённые назначения не исключаются из знаменателя.'));
    if(p.comparable)n.append(form([input('note','Основание сравнения')],'Зафиксировать основание TWI',f=>command('twi_basis',{scope,stamp:p.stamp,note:value(f,'note')})));
    result.replaceChildren(n);
   }));result.replaceChildren();
  });
  hostSet(host,panel('Основание TWI · два непересекающихся периода',kind,choose,sub,result));
 }
 async function roiCard(host,id,focus=null,back=null){
  if(!discard())return;const d=await api(query('roi/detail',{id}));
  const chosen=focus?.fact_id?d.facts.find(x=>x.id===focus.fact_id):null,chosenTarget=focus?.target_id?d.targets.find(x=>x.id===focus.target_id):null;
  if(focus?.target_id&&!chosenTarget)throw Error('Денежная цель изменилась. Обновите отчёт.');
  if(focus?.fact_id&&(!chosen||focus.fact_rev!==undefined&&chosen.rev!==focus.fact_rev||focus.effect_rev!==undefined&&d.rev!==focus.effect_rev||focus.mode==='review'&&!chosen.cap.confirm||focus.mode==='mine'&&chosen.state!=='draft'))throw Error('Денежный факт изменился. Обновите очередь или отчёт.');
  const sub=el('div'),n=panel(d.title,el('p',d.status+' · '+d.currency+' · '+(d.owner||'—')+' · контроль '+d.review_due),route(sub,d.source,'Открыть исходный документ / мероприятие'));
  if(back)n.append(button('Вернуться к очереди',back));
  const factLinks=new Map(),targetLinks=new Map();
  const command=(command,fields)=>save('roi/change',{id:d.id,expected_revision:d.rev,command,fields},'Карточка / факт обновлены');
  n.append(panel('Исходный годовой сценарий',el('p',d.plan.basis),resultTable(d.plan.result,d.currency)));
  if(d.actual)n.append(panel(d.actual.current?'Проверенный годовой сценарий':'Прежняя проверка · основания утратили актуальность',el('p',(d.actual.reviewer||'—')+' · '+d.actual.evidence),resultTable(d.actual.result,d.currency),...(d.actual.measurement?[el('p','ФРВ: до '+fmt(d.actual.measurement.before)+' с · после '+fmt(d.actual.measurement.after)+' с · полных циклов '+d.actual.measurement.baselineCount+' / '+d.actual.measurement.improvedCount)]:[])));
  if(d.twi)n.append(panel('Зафиксированное сравнение TWI',el('p',(d.twi.current?'Актуально':'Утратило актуальность')+' · разница '+fmt(d.twi.delta_minutes)+' мин · '+d.twi.note)));
  if(d.cap.plan){const e=scenario(d.method,d.plan.inputs);n.append(section('Уточнить годовой план',[...e.fields,fill(input('plan_basis','Основание'),d.plan.basis)],'Сохранить план',f=>command('plan',{plan:e.get(f),plan_basis:value(f,'plan_basis')})))}
  if(d.cap.twi)n.append(button('Сравнение TWI до / после',()=>twiEditor(sub,d,command)));
  if(d.cap.measure){
   if(!d.actions.length)n.append(empty('Для проверки нужны связанные мероприятия с действующей независимой проверкой эффективности.'));
   else{const e=scenario(d.method,d.actual?.inputs||d.plan.inputs,d.source.type==='frv'||!!d.twi);n.append(section('Проверить фактическое основание расчёта',[...e.fields,input('evidence','Фактическое основание проверки'),...d.actions.map(x=>check('act_'+x.id,x.label,true))],'Зарегистрировать проверку',f=>save('roi/measure',{id:d.id,expected_revision:d.rev,inputs:e.get(f),evidence:value(f,'evidence'),action_ids:d.actions.filter(x=>checked(f,'act_'+x.id)).map(x=>x.id)},'Проверка расчёта зарегистрирована')))}
  }
  if(d.cap.reschedule)n.append(section('Изменить срок',[date('review_due','Новый срок',d.review_due),input('reason','Основание')],'Сохранить срок',f=>command('reschedule',{review_due:value(f,'review_due'),reason:value(f,'reason')})));
  if(d.cap.cancel)n.append(section('Отменить карточку',[input('reason','Основание')],'Отменить',f=>command('cancel',{reason:value(f,'reason')})));
  const facts=panel('Денежные факты · отдельные периоды');
  if(d.cap.fact)facts.append(button('Зарегистрировать денежный факт',()=>{if(discard())factEditor(sub,d,null,command)},'primary'));
  facts.append(d.facts.length?table(['Период','Валовый','Затраты','Инвестиции','Чистый','Статус','Действия'],d.facts.map(x=>{
   const a=el('div');
   const basis=()=>hostSet(sub,panel('Факт '+x.period_from+' — '+x.period_to,el('p',x.evidence),el('p','Регистратор: '+(x.registered_by||'—')+' · проверяющий: '+(x.verifier||'—')),el('p',x.note||'')));
   a.dataset.moneyFact=x.id;factLinks.set(x.id,{a,basis});
   a.append(button('Основание',basis));
   if(x.cap.save)a.append(button('Изменить черновик',()=>{if(discard())factEditor(sub,d,x,command)}));
   if(x.cap.confirm)a.append(button('Подтвердить факт',()=>{if(discard())hostSet(sub,panel('Независимое подтверждение',form([input('note','Основание подтверждения')],'Подтвердить',f=>command('fact.confirm',{fact_id:x.id,fact_rev:x.rev,note:value(f,'note')}))))}));
   if(x.cap.void)a.append(button('Аннулировать факт',()=>{if(discard())hostSet(sub,panel('Аннулирование денежного факта',form([input('reason','Основание')],'Аннулировать',f=>command('fact.void',{fact_id:x.id,fact_rev:x.rev,reason:value(f,'reason')}))))}));
   return [x.period_from+' — '+x.period_to,money(x.gross_minor,d.currency),money(x.recurring_minor,d.currency),money(x.investment_minor,d.currency),money(x.net_minor,d.currency),(x.state==='draft'?'Ожидает независимого подтверждения':state[x.state]||x.state)+(x.state==='confirmed'&&!x.current?' · требуется повторная проверка':''),a];
  })):empty());
  const targets=panel('Цели по периодам');
  if(d.cap.target)targets.append(section('Добавить денежную цель',[date('from','Начало',d.day),date('to','Окончание',d.day),num('target','Чистая цель, '+d.currency,0,0.01),input('basis','Основание')],'Создать цель',f=>command('target',{from:value(f,'from'),to:value(f,'to'),target_minor:Math.round(Number(value(f,'target'))*100),basis:value(f,'basis')})));
  targets.append(d.targets.length?table(['Период','Цель','Полный факт','Отклонение','Состояние','Действия'],d.targets.map(t=>{
   const a=el('div');
   const details=()=>{if(!discard())return;const p=panel('Цель '+t.from+' — '+t.to,el('p',t.basis),el('p',t.complete?'Период полностью покрыт фактами':'Полный факт не сформирован · частично подтверждено '+money(t.partial_minor,d.currency)));if(t.review){p.append(el('p',t.review.cause+' · '+t.review.note+(t.review.current?'':' · основание устарело')));if(t.review.route)p.append(route(sub,t.review.route))}hostSet(sub,p)};
   a.dataset.moneyTarget=t.id;targetLinks.set(t.id,{a,details});a.append(button('Подробности',details));
   if(t.cap.cancel)a.append(button('Отменить цель',()=>{if(discard())hostSet(sub,panel('Отмена цели',form([input('reason','Основание')],'Отменить',f=>command('target.cancel',{target_id:t.id,reason:value(f,'reason')}))))}));
   if(t.cap.review)a.append(button('Разобрать отклонение',()=>{if(discard())hostSet(sub,panel('Разбор отклонения',form([pick('cause','Причина',Object.entries(d.causes)),input('note','Решение'),pick('action_id','Связанное мероприятие',opts(d.target_actions,'label'),'',false)],'Зарегистрировать разбор',f=>command('target.review',{target_id:t.id,signature:t.signature,cause:value(f,'cause'),note:value(f,'note'),action_id:value(f,'action_id')||null}))))}));
   return [t.from+' — '+t.to,money(t.target_minor,d.currency),money(t.actual_minor,d.currency),money(t.delta_minor,d.currency),t.status,a];
  })):empty());
  n.append(facts,targets,assistant({type:'roi',id}),sub);hostSet(host,n);
  if(chosen){const selected=factLinks.get(chosen.id);selected?.basis();selected?.a.scrollIntoView({block:'nearest'});}
  if(chosenTarget){const selected=targetLinks.get(chosenTarget.id);selected?.details();selected?.a.scrollIntoView({block:'nearest'});}
 }
 async function moneyQueue(host,mode,offset=0){
  if(!discard())return;
  const endpoint=query('roi/fact-queue',{mode,offset}),d=await api(endpoint);
  const title=mode==='mine'?'Жду проверки':'На моей проверке';
  const open=async x=>{
   if(!discard())return;
   const now=await api(endpoint);
   if(!now.items.some(y=>y.id===x.id&&y.rev===x.rev&&y.effect_id===x.effect_id&&y.effect_rev===x.effect_rev))throw Error('Факт изменился. Обновите очередь.');
   await roiCard(host,x.effect_id,{fact_id:x.id,fact_rev:x.rev,effect_rev:x.effect_rev,mode},()=>moneyQueue(host,mode,offset));
  };
  const n=panel(title,el('p','Записей: '+d.total),el('p',mode==='review'?'Только доступные вам факты с актуальным основанием и независимым подтверждением.':'Ваши незакрытые денежные факты. Отсутствие проверяющего не означает подтверждение.','muted'));
  n.append(d.items.length?table(['Карточка','Период','Чистый факт','Регистратор','Состояние','Действия'],d.items.map(x=>{
   const b=button('Открыть денежный факт',()=>open(x));b.dataset.factId=x.id;
   return [x.title,x.period_from+' — '+x.period_to,money(x.net_minor,x.currency),x.registered_by,x.status,b];
  })):empty('В этой очереди нет доступных записей'));
  if(offset)n.append(button('Предыдущие 50',()=>moneyQueue(host,mode,Math.max(0,offset-50))));
  if(offset+50<d.total)n.append(button('Следующие 50',()=>moneyQueue(host,mode,offset+50)));
  n.append(button('Обновить очередь',()=>moneyQueue(host,mode,offset)));
  hostSet(host,n);
 }
 function roiPanel(items,user){
  const host=el('div'),root=el('div'),n=panel('Экономический эффект',el('p','Годовые сценарии, факты за закрытые периоды и денежные цели — разные сущности. Финансовые детали требуют отдельных полномочий уровня предприятия.'));
  if(user.person_id&&user.permissions.includes('roi.create'))n.append(button('Создать карточку эффекта',()=>roiEditor(host),'primary'));
  if(user.lc9&&user.permissions.includes('roi.fact.save'))n.append(button('Жду проверки',()=>moneyQueue(host,'mine')));
  if(user.lc9&&user.permissions.includes('roi.fact.confirm'))n.append(button('На моей проверке',()=>moneyQueue(host,'review')));
  if(user.lc9&&user.permissions.includes('roi.detail')&&user.permissions.includes('analytics.read'))n.append(button('Отчёт по экономическому эффекту',async()=>{
   if(!discard())return;
   const r=await report('analytics.read','roi');
   if(roiDetailedReport)r.append(await roiDetailedReport(r.lc81ReportScope));
   r.prepend(button('← Вернуться к реестру эффекта',async()=>{if(discard())await render()},'ux-return-registry'));
   n.hidden=true;hostSet(host,r);
   r.querySelector('.ux-return-registry')?.focus({preventScroll:true});
  }));
  n.append(items.length?table(['Карточка','Валюта','Метод','Срок проверки','Состояние','Действия'],items.map(r=>[r.title,r.currency,r.method==='time'?'По времени':'Прямой',r.review_due,r.display_state||state[r.state]||r.state,r.can_detail?button('Открыть эффект',()=>roiCard(host,r.id)):'Только реестр'])):empty());
  if(user.lc9){root.append(n,host);return root}
  n.append(host);return n;
 }
 return {resetReports,focusMetric,calendar,report,roleDashboard,scheduleEditor,trainingActivityPanel,roiPanel,workplaceAudit:(host,id,place)=>scheduleCard(host,id,place),open:(host,type,id,focus=null)=>type==='schedule'?scheduleCard(host,id,null,focus):roiCard(host,id,focus)};
}
