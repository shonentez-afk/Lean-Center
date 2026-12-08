import {mountSopSheet,renderTwiPlan} from './sop-sheet-ui.js';
// Protected forms and corporate fact tables. All authority, status, scores and
// actor identities are determined by the server.
// The detailed list remains the source. Keep the saved conclusion within the form limit.
function auditDevelopmentConclusion(deviations,total){
 const n=deviations.length;
 if(!n)return 'Выполнены все '+total+' критериев. Дополнительная отработка не требуется.';
 const lead='Выполнено '+(total-n)+' из '+total+' критериев. План развития инструктора:';
 const actions=deviations.map(([i,,advice])=>'Критерий '+i+': '+advice);
 const base=[lead];let length=lead.length;
 for(const action of actions){if(length+action.length+1>1780)break;base.push(action);length+=action.length+1}
 if(base.length-1<actions.length)base.push('Остальные рекомендации ('+(actions.length-base.length+1)+') перечислены в итогах наблюдения.');
 return base.join('\n');
}
export function taskPartyLabels(d){
 if(d.same_participant===true&&d.owner&&d.subject)return ['Ответственный / сотрудник: '+d.owner];
 return ['Ответственный: '+(d.owner||'—'),'Сотрудник: '+(d.subject||'—')];
}
export function createTrainingUI({api,run,button,panel,table,el,input,select,form,value,note,render,discard,check,openLinked,downloadForm,assistant,personCalendar,twiReport,openFamiliarization,recovery}){
 const opts=(items,field='name')=>items.map(x=>[x.id,x[field]]);
 const empty=()=>el('p','Нет доступных записей','muted');
 const exportLabels={training_plan:'План / факт XLSX',journal:'Журнал инструктажа XLSX',matrix:'Матрица XLSX',practical:'Чек-лист практики XLSX',bank:'Банк вопросов XLSX',audit:'Выписка аудита XLSX',self:'Самооценка XLSX'};
 function appendExports(n,d){if(d.forms?.length){const row=el('div',undefined,'row');for(const kind of d.forms)row.append(button(exportLabels[kind]||'Скачать документ',()=>downloadForm(kind,d.id)));n.append(row)}}
 const state={planned:'Запланировано',in_progress:'В работе',completed:'Завершено',cancelled:'Отменено',active:'Действует',retired:'Архив',pass:'Пройдено',fail:'Не пройдено'};
 const twentyFourHour=value=>{
  const v=value.trim();if(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v))return v;
  if(/^(?:[01]\d|2[0-3])[0-5]\d$/.test(v))return v.slice(0,2)+':'+v.slice(2);
  return null;
 };
 function stageDateTime(name,stamp=''){
  const group=el('div',undefined,'lc9-stage-date-time'),date=input(name+'_date','Фактическая дата','date',false),time=input(name+'_clock','Фактическое время (24 ч)','text',false);
  const a=date.querySelector('input'),b=time.querySelector('input');
  a.value=stamp?.slice(0,10)||'';b.value=stamp?.slice(11,16)||'';b.placeholder='ЧЧ:ММ';b.inputMode='numeric';b.maxLength=5;b.autocomplete='off';
  b.addEventListener('blur',()=>{const v=twentyFourHour(b.value);if(v&&v!==b.value){b.value=v;b.dispatchEvent(new Event('input',{bubbles:true}));}});
  group.append(date,time);return group;
 }
 function stageDateTimeValue(form,name){
  const day=value(form,name+'_date'),text=value(form,name+'_clock').trim();
  if(!day&&!text)return '';
  const time=twentyFourHour(text);
  if(!day||!time)throw Error('Укажите фактические дату и время в 24-часовом формате: например, 15:30.');
  return day+'T'+time;
 }
 const dt=(name,label,day)=>{const x=input(name,label,'date');x.querySelector('input').value=day||'';return x};
 const optional=(name,label,items)=>{const x=select(name,label,[['','— Не выбрано —'],...items]);x.querySelector('select').required=false;return x};
 const number=(name,label,min,max,def='')=>{const x=input(name,label,'number'),n=x.querySelector('input');n.min=min;n.max=max;n.step=1;n.value=def;return x};
 const checked=(f,k)=>f.elements.namedItem(k).checked;
 function groups(title,fields,submit,fn){
  const det=el('details');det.append(el('summary',title),form(fields,submit,fn));return det;
 }
 function setContent(host,n){host.replaceChildren(n);if(!host.matches('.trainer-audit-record'))host.scrollIntoView({block:'nearest'})}
 async function assignmentEditor(host,link=null,retrain=null,personId=null,rollout=null,onSaved=null,matrix=null,shift=null,batch=null){
  const multi=shift?.rows||batch;
  const context=retrain||rollout||matrix,repeatSame=!!retrain?.same_revision;
  const root=shift?{operations:[{id:matrix.operation_id,name:matrix.operation}]}:await api('training/options'),out=el('div'),op=select('operation_id','Операция',[['','— Выберите операцию —'],...opts(root.operations)]);
  if(context){const field=op.querySelector('select');field.value=context.operation_id;field.disabled=true;if(!field.value)throw Error('Операция задания недоступна')}
  const load=button('Выбрать операцию',async()=>{
   const id=op.querySelector('select').value;if(!id)throw Error('Выберите операцию');
   const d=shift?await api('lc9/shift-matrix-options',{grant_id:shift.grant_id,selection:{trainee_id:matrix.trainee_id,operation_id:matrix.operation_id,revision_id:matrix.revision_id,skill_id:matrix.skill_id,scale_id:matrix.scale_id,target_level:matrix.target_level,matrix_basis:matrix.basis}}):await api('training/options?operation_id='+encodeURIComponent(id));
   if(personId)d.people=d.people.filter(p=>p.id===personId);
   if(context){
    d.people=d.people.filter(p=>batch?batch.some(r=>r.trainee_id===p.id):p.id===context.trainee_id);if(matrix||retrain)d.mentors=d.mentors.filter(m=>multi?!multi.some(r=>r.trainee_id===m.person_id):m.person_id!==context.trainee_id);d.revisions=d.revisions.filter(r=>r.id===context.revision_id);d.skills=d.skills.filter(s=>s.id===context.skill_id);
    if(context.scale_id)d.scales=d.scales.filter(s=>s.id===context.scale_id);
    if(context.target_level!==null&&context.target_level!==undefined)d.scales=d.scales.map(s=>({...s,levels:s.levels.filter(l=>l.value===context.target_level)}));
   }
   if(!d.people.length||batch&&d.people.length!==batch.length||!d.mentors.length||!d.revisions.length||!d.skills.length||!d.scales.length||context&&!d.scales[0]?.levels.length){out.replaceChildren(el('p','Для операции нужны обучаемые, действующий инструктор с полномочием, СОП, навык и шкала.'));return}
   const revision=select('revision_id','Действующая редакция СОП',opts(d.revisions,'title'));
   const scenario=select('scenario','Основание обучения по TWI 03',repeatSame?[['development','Обычное повторное обучение'],['rapid','Быстрое обучение при отклонении']]:[['','— Выберите —'],...Object.entries(d.scenarios||{})]);
   const scenarioHelp=el('p','Обычное обучение TWI по СОП, без оформления стажировки в портале.','muted');
   const rapidConfirm=check('rapid_confirm','Сразу подтвердить назначение как непосредственный руководитель / ответственный');
   rapidConfirm.hidden=true;
   const scenarioMode=()=>{
    const k=scenario.querySelector('select').value;
    rapidConfirm.hidden=k!=='rapid';
    if(k!=='rapid')rapidConfirm.querySelector('input').checked=false;
    const hints={onboarding:'Обычное TWI нового работника / переведённого сотрудника, без создания стажировки, приказов или сертификатов в портале.',development:'План развития компетенции: согласование, инструктаж, фактическое наблюдение и уровень МК.',changed_operation:'Новая операция / изменение технологии: ФРВ, актуальный СОП, апробация, обучение всех исполнителей и отчёт руководителю.',rapid:'Отклонение от действующего СОП: обучение как можно быстрее, контроль качества и времени (3–5 замеров). Оперативное подтверждение заменяет отдельный шаг первого согласующего; второй согласующий остаётся обязательным.'};
    scenarioHelp.textContent=hints[k]||'Выберите основание назначения. Существующую персональную программу не дублируйте отдельным обучением.';
   };
   scenario.querySelector('select').addEventListener('change',scenarioMode);scenarioMode();
   const scale=select('scale_id','Шкала',opts(d.scales)),level=select('target_level','Целевой уровень',[]);
   function levels(){level.querySelector('select').replaceChildren(...(d.scales.find(x=>x.id===scale.querySelector('select').value)?.levels||[]).map(x=>{const n=el('option',x.value+' · '+x.label);n.value=x.value;return n}))}
   scale.querySelector('select').addEventListener('change',levels);levels();
   const variant=select('variant','Методика JI-2',Object.entries(d.variants));
   const realShow=number('real_show','SMED · номер реального показа',1,3,1),realTry=number('real_try','SMED · номер реальной пробы',1,4,1);
   const segments=input('segments','Дробный инструктаж · группы шагов (например 1-3,4-6)','text',false),hazard=check('hazardous','Требуется предварительная проверка безопасности');
   function mode(){const v=variant.querySelector('select').value;realShow.hidden=realTry.hidden=v!=='smed';segments.hidden=v!=='fractional';segments.querySelector('input').required=v==='fractional'}
   variant.querySelector('select').addEventListener('change',mode);mode();
   out.replaceChildren(form([...(multi?[el('p','Обучаемые ('+multi.length+'): '+multi.map(r=>r.trainee).join(', '))]:[select('trainee_id','Обучаемый',opts(d.people))]),select('authorization_id','Инструктор с действующим полномочием',opts(d.mentors)),revision,select('skill_id','Навык',opts(d.skills)),scale,level,dt('assigned_on','Начало',d.day),dt('due_on','Срок',''),...(!context||repeatSame?[scenario,scenarioHelp,rapidConfirm]:[]),fill(input('reason','Причина / производственная задача'),retrain?.reason||rollout?.reason||matrix?.reason),variant,number('followups','Контрольные проверки',2,10,2),realShow,realTry,segments,hazard,check('plan_reviewed','План TWI действующей редакции проверен')],multi?'Создать назначения ('+multi.length+')':'Создать назначение',async f=>{
    const v=value(f,'variant'),parts=v==='fractional'?value(f,'segments').split(',').map(s=>{const m=/^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(s);if(!m)throw Error('Укажите группы шагов, например 1-3,4-6');return {from:Number(m[1]),to:Number(m[2])}}):[];
    const request={operation_id:id,trainee_id:multi?matrix.trainee_id:value(f,'trainee_id'),authorization_id:value(f,'authorization_id'),revision_id:value(f,'revision_id'),skill_id:value(f,'skill_id'),scale_id:value(f,'scale_id'),target_level:Number(value(f,'target_level')),assigned_on:value(f,'assigned_on'),due_on:value(f,'due_on'),reason:value(f,'reason'),...(!context||repeatSame?{scenario:value(f,'scenario'),...(value(f,'scenario')==='onboarding'?{direct_onboarding:true}:{}),...(value(f,'scenario')==='rapid'&&checked(f,'rapid_confirm')?{rapid_confirm:true}:{})}:matrix?{scenario:'development',matrix_basis:matrix.basis}:rollout||context?.familiarization_id?{scenario:'changed_operation'}:{}),variant:v,method_config:{followups:Number(value(f,'followups')),segments:parts,realShow:v==='smed'?Number(value(f,'real_show')):null,realTry:v==='smed'?Number(value(f,'real_try')):null,hazardous:checked(f,'hazardous')},plan_reviewed:checked(f,'plan_reviewed'),...(retrain?{retraining_source_id:retrain.retraining_source_id}:{}),...(context?.familiarization_id?{familiarization_id:context.familiarization_id}:{})};
    const created=shift?await api('lc9/shift-matrix-create',{grant_id:shift.grant_id,inputs:multi.map(r=>({...request,trainee_id:r.trainee_id,matrix_basis:r.basis}))}):batch?await api('training/monthly-batch',{inputs:multi.map(r=>({...request,trainee_id:r.trainee_id,matrix_basis:r.basis}))}):await api('training/create',request);
    if(multi){f.lcResetForm?.();note('Создано назначений: '+created.items.length+'. Добавьте их в согласуемый состав.');await onSaved();return}
    note(created.rapid_confirmed?'Назначение создано и первое согласование подтверждено. Требуется решение второго руководителя.':'Назначение сохранено. Добавьте его в план производственного обучения для согласования.');if(onSaved)await onSaved();else await render();
   }));
  },'primary');
  setContent(host,panel(retrain?(repeatSame?'Повторное обучение по той же редакции СОП':'Повторное обучение по новой редакции СОП'):rollout?'Инструктаж исполнителя при внедрении СОП':matrix?'Назначение по требованию матрицы':personId?'Назначение обучения выбранному сотруднику':'Новое назначение',op,load,out));
 }
 function assignedTwiForm(node,material,revisionId){renderTwiPlan(node,material,el,revisionId)}
 async function assignment(host,id,focus='overview',place=null,plan=null){
  if(!discard())return;
  const conducting=(focus==='instruction'||focus==='plan-lesson-date')&&!place;let lessonProtocol=null;
  const d=await api('training/detail?id='+encodeURIComponent(id)+(place?'&workplace_id='+encodeURIComponent(place.id):'')),n=panel('Карточка обучения · '+d.trainee,
   el('p',d.operation+' · '+d.mentor+' · '+(state[d.state]||d.state)+' · '+d.method_version),
   el('p','Срок обучения: '+d.due_on+' · '+d.completed+'/'+d.stages.length+' этапов · '+(d.approved?'Согласовано':'Требуется согласование')),
   el('p',d.lesson?'Плановая дата занятия: '+d.lesson.date+(d.lesson.time?' · '+d.lesson.time:' · время не назначено')+(d.lesson.current?'':' · требуется пересмотр СОП'):d.instruction_held?'Инструктаж проведён; плановая дата не зарегистрирована':'Дата занятия не назначена'),
   table(['Этап','Состояние'],d.stages.map(s=>[s.label,s.done?'Выполнено':s.code===d.next?'Следующий':'Ожидается'])),
   el('p',(d.standard?d.standard.code+' · редакция '+d.standard.version_no:'Редакция назначения')+' · '+(d.workplace||'Рабочее место не указано')),
   table(['Фактический этап','Дата','Мин.','Наблюдение','Примечание / следующий шаг','Участие'],d.facts.map(f=>[d.stages.find(s=>s.code===f.stage_code)?.label||f.stage_code,f.held_at,f.duration_minutes??'—',f.outcome||state[f.result]||f.result,[f.notes,...(f.protocol?.step_position?['Шаг СОП '+f.protocol.step_position]:[]),...(f.protocol?.next_action?[f.protocol.next_action]:[]),...(f.protocol?.summary?['Итог: '+Object.values(f.protocol.summary).join(' · ')]:[])].join(' · '),f.trainee_confirmed?'Подтверждено'+(f.confirmed_at?' · '+f.confirmed_at.slice(0,10):''):'Ожидает подтверждения'])),
   table(['Проверка (по применимости)','Результат','Дата','Основание'],d.verification.map(v=>[v.kind==='safety'?'Безопасность':'Теория',v.current===false?'Требуется пересмотр':state[v.result]||'Нет',v.day,v.source?'Учтён исходный протокол'+(v.source_day?' от '+v.source_day:''):'Отдельная проверка'])),
   el('p','Практика: '+(d.practical?d.conclusions[d.practical.conclusion]:'Нет оценки')+' · Квалификация: '+(d.qualification?.level??'Нет уровня')+' · '+d.admission));
  if(focus==='plan-learner'&&!place){
   const lesson=panel(d.operation,el('p','Моё занятие','lc9-lesson-operation')),content=el('div'),sheet=el('div'),facts=el('dl',undefined,'lc9-twi-grid');sheet.hidden=true;
   const civil=day=>day?.split('-').reverse().join('.')||'—';
   const field=(k,v)=>{const cell=el('div');cell.append(el('dt',k),el('dd',v));facts.append(cell);};
   field('Занятие по плану',d.lesson?.date?civil(d.lesson.date)+(d.lesson.time?' в '+d.lesson.time:''):'Дата не назначена');
   field('Крайний срок',civil(d.due_on));field('Рабочее место',d.workplace||'Не указано');field('Инструктор',d.mentor||'Не назначен');content.append(facts);
   const goals=el('section',undefined,'lc9-twi-part'),goalBody=el('div');
   goals.append(el('h3','Чему научусь'),goalBody);content.append(goals);
   const doc=el('section',undefined,'lc9-twi-part');doc.append(el('h3','СОП занятия'));
   if(d.standard){
    doc.append(el('p',d.standard.code+' · '+d.standard.title+' · редакция '+d.standard.version_no));
    if(d.can_sop){
     const preview=button('Посмотреть СОП',()=>{
      content.hidden=true;sheet.hidden=false;
      const back=button('← Назад к занятию',()=>{sheet.replaceChildren();sheet.hidden=true;content.hidden=false;preview.focus();preview.scrollIntoView({block:'nearest'});});
      const docHost=el('div');mountSopSheet(docHost,{mode:'training',id},{el,button});sheet.replaceChildren(back,docHost);back.focus();
     });doc.append(preview);
    }else doc.append(el('p','Эта редакция пока недоступна для просмотра.','muted'));
   }else doc.append(el('p','Редакция СОП не указана.','muted'));
   content.append(doc);
   const pending=d.facts.filter(f=>d.participation?.pending.includes(f.id));
   if(d.cap.confirm_participation&&pending.length){
    const dates=new Map();
    for(const f of pending){const key=f.held_at.slice(0,10),stage=d.stages.find(s=>s.code===f.stage_code)?.label;if(!dates.has(key))dates.set(key,{date:key,ids:[],stages:new Set()});const group=dates.get(key);group.ids.push(f.id);if(stage)group.stages.add(stage);}
    const days=[...dates.values()],confirm=el('section',undefined,'lc9-twi-part lc9-confirm-lesson');
    confirm.append(el('h3','Подтверждение факта обучения'),el('p','Инструктор записал проведённые этапы. Подтверди только то занятие, в котором участвовал(а). Это не оценка навыка и не допуск.','muted'));
    confirm.append(form(days.flatMap((day,i)=>[el('p',civil(day.date)+(day.stages.size?' · '+[...day.stages].join('; '):'')),check('confirm_lesson_'+i,'Я участвовал(а) в занятии '+civil(day.date))]),'Подтвердить факт обучения',async f=>{
     const fact_ids=days.flatMap((day,i)=>checked(f,'confirm_lesson_'+i)?day.ids:[]);
     if(!fact_ids.length)throw Error('Отметьте занятие, в котором участвовали');
     await api('training/change',{id:d.id,expected_revision:d.rev,command:'confirm_participation',fields:{fact_ids,note:''}});
     f.lcResetForm?.();note('Факт обучения подтверждён');
     if(plan?.onSaved)await plan.onSaved();else await assignment(host,id,focus,null,plan);
    }));confirm.querySelector('form button[type=submit], form button.primary')?.classList.add('lc9-confirm-action');content.append(confirm);
   }else if(d.participation?.confirmed>0){
    content.append(el('p','Факт обучения подтверждён.','muted'));
   }
   lesson.append(content,sheet);setContent(host,lesson);
   if(d.can_sop){
    goalBody.textContent='Открываю цель из плана TWI…';
    const load=()=>api('training/lesson-goal?id='+encodeURIComponent(id)).then(t=>{
     if(!goalBody.isConnected)return;goalBody.replaceChildren();
     if(t.outdated){goalBody.append(el('p','План TWI требует актуализации. Уточните цель у инструктора.','muted'));return}
     if(t.purpose.trim())goalBody.append(el('p',t.purpose,'lc9-learner-goal'));
     if(t.preparation.trim())goalBody.append(el('h4','Что подготовить'),el('p',t.preparation,'lc9-learner-goal'));
     if(!goalBody.children.length)goalBody.append(el('p','Цель и подготовка не указаны в плане.','muted'));
    }).catch(()=>{if(goalBody.isConnected)goalBody.replaceChildren(el('p','Не удалось открыть цель занятия.','muted'),button('Повторить',load));});
    void load();
   }else goalBody.textContent='Цель пока недоступна. Уточните её у инструктора.';
   return;
  }
  if(place){
   const w=d.workplace_work;n.append(button('← Рабочее место',place.back),el('p',w.code+' · точная редакция назначения '+w.version_no+(w.current?'':' · не действующая. Требуется штатное решение о переобучении, QR ничего не заменяет.'),'lc81-notice'));
   if(w.can_sop)n.append(button('СОП назначения',()=>sop(host,id,place)));
  }
  if(!place&&d.can_sop&&!conducting)n.append(button('Открыть СОП',()=>sop(host,id)));
  if(d.participation?.pending.length)n.append(el('p','Участие: '+d.participation.confirmed+' из '+d.participation.total+' фактов подтверждено самим обучаемым. Ожидание не отменяет факт занятия.','lc81-notice'));
  if(d.scenario_label)n.append(el('p','Основание: '+d.scenario_label));
  if(d.retraining_source)n.append(button('Исходное обучение',()=>assignment(host,d.retraining_source.id)));
  for(const v of d.retraining_children||[])n.append(button('Связанное повторное обучение · '+(state[v.state]||v.state),()=>assignment(host,v.id)));
  if(d.repeat_context&&!place)n.append(button('Назначить повторное обучение',()=>assignmentEditor(host,null,d.repeat_context,null,null,()=>assignment(host,id)),'primary'));
  if(d.plan_pending)n.append(el('p','Назначение входит в общий план. Согласование — в плане производственного обучения.','muted'));
  const writePath=path=>path+(place?'?workplace_id='+encodeURIComponent(place.id):'');
  const afterSave=async(f,message)=>{if(place||plan?.onSaved)f.lcResetForm?.();note(message);if(place)await place.back();else if(plan?.onSaved)await plan.onSaved();else await render()};
  const command=(cmd,fields)=>async f=>{await api(writePath('training/change'),{id:d.id,expected_revision:d.rev,command:cmd,fields:fields(f)});await afterSave(f,'Действие подтверждено сервером')};
  const cap=d.cap,open=['planned','in_progress'].includes(d.state),valid=d.state!=='cancelled'&&(!place||d.workplace_work.current);
  if(cap.confirm_participation){const pending=d.facts.filter(f=>d.participation.pending.includes(f.id));n.append(groups('Подтвердить своё участие', [el('p','Отметьте только те зарегистрированные факты, в которых вы участвовали. Это подтверждение участия, не оценка навыка и не допуск.','muted'),...pending.map((f,i)=>check('fact_'+i,(d.stages.find(s=>s.code===f.stage_code)?.label||f.stage_code)+' · '+f.held_at+' · '+f.outcome)),input('note','Комментарий (необязательно)','text',false)],'Подтвердить моё участие',command('confirm_participation',f=>({fact_ids:pending.filter((x,i)=>checked(f,'fact_'+i)).map(x=>x.id),note:value(f,'note')}))))}
  const isRapid=d.scenario==='rapid';
  const rapidFields=()=>isRapid?[el('h3','Контроль исполнения: 3–5 хронометражей'),el('p','Норматив СОП: '+(d.standard_seconds??'не задан')+' с. Оцените соответствие по фактическому качеству и времени, без автоматически выдуманных допусков.','muted'),...Array.from({length:5},(_,i)=>{
   const sec=num('seconds_'+i,'Замер '+(i+1)+' · секунд',0.001,86400,'',0.001);sec.querySelector('input').required=i<3;
   const opts=[['','— Не выбран —'],['yes','Соответствует'],['no','Отклонение']];
   const q=select('quality_'+i,'Качество '+(i+1),opts),t=select('time_'+i,'Время '+(i+1),opts);
   q.querySelector('select').required=t.querySelector('select').required=i<3;
   return [sec,q,t];
  }).flat(),input('rapid_note','Условия замеров и критерий соответствия СОП')]:[];
  const rapidValue=f=>isRapid?{rapid_control:{samples:Array.from({length:5},(_,i)=>{
   const s=value(f,'seconds_'+i),q=value(f,'quality_'+i),t=value(f,'time_'+i);
   if(!s&&!q&&!t&&i>=3)return null;
   if(!s||!q||!t)throw Error('Заполните время и оба результата замера '+(i+1));
   return {seconds:Number(s),quality_ok:q==='yes',time_ok:t==='yes'};
  }).filter(Boolean),note:value(f,'rapid_note')}}:{};
  if(d.rapid_control)n.append(panel('Фактический контроль быстрого обучения',table(['Замер','Секунд','Качество','Время'],d.rapid_control.samples.map((s,i)=>[i+1,s.seconds,s.quality_ok?'Соответствует':'Отклонение',s.time_ok?'Соответствует':'Отклонение'])),el('p',d.rapid_control.note)));
  if(open&&!d.approved){
   for(const kind of ['responsible','head']){
    const done=d.pending_approvals.some(v=>v.kind===kind),label=kind==='responsible'?'Ответственный за обучение':'Руководитель';
    n.append(el('p',label+': '+(done?'Подтверждено':'Ожидается')));
    if(cap['approve_'+kind]&&!done)n.append(groups('Подтверждение: '+label,[input('note','Примечание','text',false)],'Подтвердить от своего имени',command('approve_'+kind,f=>({note:value(f,'note')}))));
   }
  }
  if(cap.schedule_lesson){
   const lessonDate=input('scheduled_on','Дата занятия','date',false),lessonTime=input('scheduled_time','Время занятия (необязательно)','time',false);
   lessonDate.querySelector('input').value=d.lesson?.date||'';lessonDate.querySelector('input').min=d.day>d.assigned_on?d.day:d.assigned_on;lessonDate.querySelector('input').max=d.due_on;
   lessonTime.querySelector('input').value=d.lesson?.time||'';
   n.append(groups(d.lesson?'Перенести / снять дату занятия':'Назначить дату занятия',[el('p','Крайний срок не меняется. Чтобы снять назначенную дату, очистите дату и время и укажите причину.','muted'),lessonDate,lessonTime,input('reason','Причина')],'Сохранить расписание',command('schedule_lesson',f=>({scheduled_on:value(f,'scheduled_on')||null,scheduled_time:value(f,'scheduled_time')||null,reason:value(f,'reason')}))));
  }
  if(d.support?.started_on){
   const obs=panel('Сопровождение после обучения',el('p','Самостоятельная отработка в рамках действующего допуска. Вопросы инструктору: '+d.mentor+'. Начало '+d.support.started_on+' · контроль до '+d.support.deadline+' · обязательных закрыто '+d.support.done+' из '+d.support.required+' · дополнительных '+d.observations.filter(v=>v.additional&&v.done).length+' / '+d.observations.filter(v=>v.additional).length),table(['Наблюдение','План','Последняя попытка','Результат / состояние','Попыток'],d.observations.map(v=>[v.label,v.scheduled_on?v.scheduled_on+(v.scheduled_time?' '+v.scheduled_time:''):'Дата не назначена',v.last_at||'—',[v.last_label||'Ожидается',v.done?'Закрыто':v.pending?'Открыто':'Неактивно',v.overdue?'Просрочено':'',v.planned_late?'План позже месячного срока':'',v.completed_late?'Закрыто с опозданием':''].filter(Boolean).join(' · '),v.attempts])));
   if(cap.add_observation){
    const date=input('scheduled_on','Дата дополнительного наблюдения','date'),time=input('scheduled_time','Время (необязательно)','time',false);date.querySelector('input').min=d.day;
    obs.append(groups('Назначить дополнительное наблюдение',[el('p','Отдельное наблюдение сверх обязательного минимума; не отменяет завершённый инструктаж и не меняет уровень или допуск.','muted'),date,time,input('reason','Причина')],'Назначить наблюдение',command('add_observation',f=>({scheduled_on:value(f,'scheduled_on'),scheduled_time:value(f,'scheduled_time')||null,reason:value(f,'reason')}))));
   }
   if(cap.schedule_observation)for(const v of d.observations.filter(v=>v.pending)){
    const day=input('scheduled_on','Плановая дата','date',false),time=input('scheduled_time','Плановое время','time',false);day.querySelector('input').value=v.scheduled_on||'';day.querySelector('input').min=d.day;time.querySelector('input').value=v.scheduled_time||'';
    obs.append(groups((v.scheduled_on?'Перенести / снять дату: ':'Назначить: ')+v.label,[el('p','Нормативный срок '+v.deadline+'. Дата позже срока возможна с причиной и отображается как отклонение. Чтобы снять дату, очистите дату и время.','muted'),day,time,input('reason','Причина')],'Сохранить дату наблюдения',command('schedule_observation',f=>({stage_code:v.code,scheduled_on:value(f,'scheduled_on')||null,scheduled_time:value(f,'scheduled_time')||null,reason:value(f,'reason')}))));
   }
   if(d.observation_history.length){const h=el('details');h.append(el('summary','История назначения и переносов наблюдений'),table(['Наблюдение','Дата','Время','Причина','Записано'],d.observation_history.map(v=>[d.stages.find(s=>s.code===v.code)?.label||v.code,v.date||'Дата снята',v.time||'—',v.reason,v.at])));obs.append(h)}
   n.append(obs);
  }else if(d.instruction_held)n.append(el('p','Следующий шаг — выдать задание на самостоятельную отработку и затем назначить контрольные наблюдения.','muted'));
  if(d.lesson_history?.length){const h=el('details');h.append(el('summary','История изменения расписания и сроков'),table(['Изменение','Дата занятия / срок','Время занятия','Причина','Записано'],d.lesson_history.map(x=>[x.command==='schedule_lesson'?(x.date?'Назначение / перенос':'Дата снята'):x.command==='reschedule'?'Срок изменён':'Отменено',x.date||x.due_on||'—',x.time||'—',x.reason,x.at])));n.append(h)}
  if(open&&cap.reschedule)n.append(groups('Изменить срок',[dt('due_on','Новый срок',d.due_on),input('reason','Причина')],'Сохранить срок',command('reschedule',f=>({due_on:value(f,'due_on'),reason:value(f,'reason')}))));
  if(open&&cap.cancel)n.append(groups('Отменить назначение',[input('reason','Причина')],'Отменить',command('cancel',f=>({reason:value(f,'reason')}))));
  const secondary=el('details');secondary.append(el('summary','Дополнительные действия · отдельные факты и оценки'));
  if(valid&&d.approved){
   if(cap.stage){
    const field=(name,label,type='text',v='')=>{const x=input(name,label,type,false);x.querySelector('input').value=v??'';return x};
    const choice=(name,label,opts,v='')=>{const x=select(name,label,[['','— Не отмечено —'],...opts]);x.querySelector('select').required=false;x.querySelector('select').value=v??'';return x};
    const steps=(name,v=null)=>choice(name,'Шаг СОП при затруднении',d.steps.map(s=>[String(s.position),s.position+' · '+s.action_text]),v===null?'':String(v));
    const dateOnly=d.date_only_protocol,prior=d.draft?.facts||[],pending=[...new Map([...d.stages.filter(s=>!s.done).slice(0,16),...prior.map(v=>d.stages.find(s=>s.code===v.stage_code)).filter(Boolean)].map(s=>[s.code,s])).values()];
    if(pending.length){
     let draftRev=d.draft?.rev??0;
     const blocks=[],summary=d.draft?.summary||{worked:'',repeat:'',next:''};
     for(const [i,s] of pending.entries()){
      const v=prior.find(x=>x.stage_code===s.code),b=el('details');b.open=i===0||!!v;
      b.append(el('summary',s.label),check('include_'+i,'Записать этот фактический этап',!!v),...(dateOnly?[field('time_'+i,'Фактическая дата','date',v?.held_at?.slice(0,10))]:[stageDateTime('time_'+i,v?.held_at),field('minutes_'+i,'Длительность, мин.','number',v?.duration_minutes)]),choice('result_'+i,'Наблюдение',s.outcomes,v?.observation),field('note_'+i,'Что произошло','text',v?.notes),choice('witness_'+i,'Демонстратор (при необходимости)',opts(d.witnesses),v?.witness_id),steps('step_'+i,v?.step_position??null),field('next_'+i,'Что отработать / следующий шаг','text',v?.next_action));
      blocks.push(b);
      b.addEventListener('toggle',()=>{if(b.open&&window.matchMedia('(max-width: 700px)').matches)for(const other of blocks)if(other!==b)other.open=false});
     }
     const progress=el('p','Выбрано этапов: 0','muted');
     const collect=f=>({id:d.id,expected_revision:d.rev,expected_draft_revision:draftRev,facts:pending.flatMap((s,i)=>checked(f,'include_'+i)?[{stage_code:s.code,held_at:dateOnly?value(f,'time_'+i):stageDateTimeValue(f,'time_'+i),duration_minutes:dateOnly||value(f,'minutes_'+i)===''?null:Number(value(f,'minutes_'+i)),observation:value(f,'result_'+i),notes:value(f,'note_'+i),witness_id:value(f,'witness_'+i)||null,step_position:value(f,'step_'+i)===''?null:Number(value(f,'step_'+i)),next_action:value(f,'next_'+i)}]:[]),summary:{worked:value(f,'worked'),repeat:value(f,'repeat'),next:value(f,'next')}});
     const save=async f=>{const r=await api(writePath('training/protocol-draft'),collect(f));draftRev=r.rev;f.lcResetForm?.();return r};
     const protocol=el('details');protocol.append(el('summary','Протокол обучения по СОП'),el('p',d.draft?.stale?'Сохранённый черновик устарел. Сверьте факты с актуальной карточкой и сохраните заново.':d.draft?'Черновик сохранён на сервере · '+d.draft.updated_at:'Черновик можно сохранить без завершения. Неотмеченные этапы не считаются выполненными или неуспешными.','muted'));
     const f=form([progress,...blocks,field('worked','Что получилось','text',summary.worked),field('repeat','Что повторить','text',summary.repeat),field('next','Что дальше','text',summary.next),check('mentor_ack','Я, назначенный инструктор, подтверждаю записываемые факты')],'Проверить и записать',async f=>{
      const data=collect(f);
      if(!data.facts.length)throw Error('Выберите фактические этапы');
      for(const row of data.facts){const i=pending.findIndex(s=>s.code===row.stage_code);if(!row.held_at||!dateOnly&&!row.duration_minutes||!row.observation||!row.notes.trim()||(['with_help','needs_help'].includes(row.observation)&&row.step_position===null)||(!['ready','independent','assigned','conforms'].includes(row.observation)&&!row.next_action.trim())){blocks[i].open=true;blocks[i].scrollIntoView({block:'nearest'});throw Error('Заполните обязательные поля: '+pending[i].label)}}
      if(!Object.values(data.summary).every(x=>x.trim())||!checked(f,'mentor_ack'))throw Error('Заполните итог и подтвердите факты от своего имени');
      const r=await save(f);await api(writePath('training/protocol'),{id:d.id,expected_revision:d.rev,draft_revision:r.rev});await afterSave(f,'Протокол записан; обучаемому направлено отдельное подтверждение');
     });
     f.insertBefore(button('Сохранить черновик',async()=>{await save(f);note('Черновик сохранён на сервере; факты не зарегистрированы')}),f.lastElementChild);
     const update=()=>{progress.textContent='Выбрано этапов: '+pending.filter((s,i)=>checked(f,'include_'+i)).length+' из '+pending.length};
     f.addEventListener('change',update);update();protocol.append(f);protocol.open=focus==='instruction'||!!d.draft;n.append(protocol);lessonProtocol=protocol;
    }
    const stages=d.stages.filter(s=>s.additional?!s.done:s.done||s.code===d.next),stage=select('stage_code','Фактический этап',stages.map(s=>[s.code,s.label]));if(d.next&&stages.some(s=>s.code===d.next))stage.querySelector('select').value=d.next;
    const outcome=choice('observation','Наблюдение',[]),draw=()=>{const v=stages.find(s=>s.code===stage.querySelector('select').value);outcome.querySelector('select').replaceChildren(...[['','— Не отмечено —'],...(v?.outcomes||[])].map(([id,label])=>{const o=el('option',label);o.value=id;return o}))};
    stage.querySelector('select').addEventListener('change',draw);draw();
    (pending.length?secondary:n).append(groups('Дополнительная попытка / отдельный факт',[stage,...(dateOnly?[dt('held_at','Фактическая дата')]:[stageDateTime('held_at'),number('duration','Минуты',1,1440)]),outcome,input('notes','Что произошло'),optional('witness_id','Демонстратор (если требуется)',opts(d.witnesses)),steps('step_position'),input('next_action','Следующий шаг','text',false),check('mentor_ack','Я подтверждаю факт как инструктор')],'Записать факт инструктажа',command('stage',f=>{const observation=value(f,'observation');if(!observation)throw Error('Выберите наблюдение');return {stage_code:value(f,'stage_code'),held_at:dateOnly?value(f,'held_at'):stageDateTimeValue(f,'held_at'),duration_minutes:dateOnly?null:Number(value(f,'duration')),result:['ready','independent','assigned','conforms'].includes(observation)?'completed':'incomplete',notes:value(f,'notes'),witness_id:value(f,'witness_id')||null,mentor_ack:checked(f,'mentor_ack'),trainee_ack:false,protocol:{observation,step_position:value(f,'step_position')?Number(value(f,'step_position')):null,next_action:value(f,'next_action'),summary:null}}})));
   }
   if(cap.verify)n.append(groups(d.safety_required?'Проверка знаний — безопасность обязательна перед практикой':'Дополнительная проверка знаний',[select('kind','Вид проверки',[['safety','Безопасность'],['theory','Теория']]),dt('evaluated_on','Фактическая дата',d.day),select('result','Результат',[['pass','Пройдено'],['fail','Не пройдено']]),input('evidence','Подтверждающий документ / факт'),input('feedback','Обратная связь')],'Записать проверку',command('verify',f=>({kind:value(f,'kind'),evaluated_on:value(f,'evaluated_on'),result:value(f,'result'),evidence:value(f,'evidence'),feedback:value(f,'feedback')}))));
   if(cap.practical&&cap.qualify&&d.methods.length){
    const m=d.methods[0],answers=m.criteria.flatMap((q,i)=>[select('answer_'+i,q.section+' · '+q.question,[['','— Выберите —'],['1','Да'],['0','Нет']]),input('note_'+i,'Примечание','text',false)]);
    n.append(groups('Практическая оценка и уровень матрицы',[dt('assessed_on','Дата оценки',d.day),...answers,...rapidFields(),select('conclusion','Заключение',Object.entries(d.conclusions)),select('observation_state','Результат наблюдения',[['rated','Оценено'],['not_observed','Не наблюдалось'],['not_applicable','Неприменимо']]),select('level','Уровень',d.levels.map(x=>[x.value,x.label])),input('valid_until','Срок оценки (если установлен)','date',false),input('evidence','Подтверждающее основание'),input('feedback','Обратная связь и рекомендация')],'Сохранить оценку и уровень',async f=>{
     const obs=value(f,'observation_state');
     await api(writePath('training/result'),{id:d.id,expected_revision:d.rev,practical:{assessed_on:value(f,'assessed_on'),method_id:m.id,responses:m.criteria.map((q,i)=>({criterion_id:q.id,value:Number(value(f,'answer_'+i)),note:value(f,'note_'+i)})),conclusion:value(f,'conclusion'),feedback:value(f,'feedback'),...rapidValue(f)},qualification:{observation_state:obs,level:obs==='rated'?Number(value(f,'level')):null,valid_until:obs==='rated'?value(f,'valid_until')||null:null,evidence:value(f,'evidence')}});
     await afterSave(f,'Практическая оценка и уровень матрицы сохранены');
    }));
   }
   if(cap.practical&&d.methods.length){
    const method=d.methods[0],fields=method.criteria.flatMap((q,i)=>[select('answer_'+i,q.section+' · '+q.question,[['','— Выберите —'],['1','Да'],['0','Нет']]),input('note_'+i,'Примечание','text',false)]);
    (cap.qualify?secondary:n).append(groups('Практическая оценка',[dt('assessed_on','Дата',d.day),...fields,...rapidFields(),select('conclusion','Заключение',Object.entries(d.conclusions)),input('feedback','Обратная связь')],'Сохранить оценку',command('practical',f=>({assessed_on:value(f,'assessed_on'),method_id:method.id,responses:method.criteria.map((q,i)=>({criterion_id:q.id,value:Number(value(f,'answer_'+i)),note:value(f,'note_'+i)})),conclusion:value(f,'conclusion'),feedback:value(f,'feedback'),...rapidValue(f)}))));
   }
   if(cap.qualify&&d.practical){
    const until=input('valid_until','Действует до','date',false);
    (cap.practical&&d.methods.length?secondary:n).append(groups('Квалификация',[dt('assessed_on','Дата',d.day),select('observation_state','Результат наблюдения',[['rated','Оценено'],['not_observed','Не наблюдалось'],['not_applicable','Неприменимо']]),select('level','Уровень',d.levels.map(x=>[x.value,x.label])),until,input('evidence','Подтверждение'),input('feedback','Обратная связь')],'Подтвердить квалификацию',command('qualify',f=>({assessed_on:value(f,'assessed_on'),practical_id:d.practical.id,observation_state:value(f,'observation_state'),level:value(f,'observation_state')==='rated'?Number(value(f,'level')):null,valid_until:value(f,'observation_state')==='rated'?value(f,'valid_until')||null:null,evidence:value(f,'evidence'),feedback:value(f,'feedback')}))));
   }
   if(cap.admit)n.append(groups('Решение о допуске (если требуется по операции)',[dt('decided_on','Дата решения',d.day),select('decision','Решение',[['granted','Допустить'],['denied','Отказать']]),input('valid_until','Действует до','date',false),input('evidence','Основание'),input('feedback','Обратная связь')],'Зарегистрировать решение',command('admit',f=>({decided_on:value(f,'decided_on'),valid_until:value(f,'decision')==='granted'?value(f,'valid_until')||null:null,decision:value(f,'decision'),evidence:value(f,'evidence'),feedback:value(f,'feedback')}))));
  }
  if(secondary.children.length>1)n.append(secondary);
  if(d.practical?.can_task){
   const related=el('div');
   if(d.practical.conclusion==='not_meet')n.append(button('Мероприятие по результату практики',()=>taskEditor(related,{kind:'practical',id:d.practical.id,criterion_id:null})));
   for(const q of d.practical.negative)n.append(button('Мероприятие: '+q.question,()=>taskEditor(related,{kind:'practical',id:d.practical.id,criterion_id:q.id})));
   n.append(related);
  }
  if(focus==='instruction'&&!n.querySelector('details[open]'))for(const detail of n.querySelectorAll('details'))if(detail.querySelector('summary')?.textContent==='Регистрация инструктажа')detail.open=true;
   let direct=null;
   if(focus==='plan-participation'||focus==='plan-lesson-date'||focus==='instruction'){
    direct=[...n.querySelectorAll('details')].find(x=>{
     const title=x.querySelector(':scope > summary')?.textContent;
     return focus==='plan-participation'?title==='Подтвердить своё участие':focus==='plan-lesson-date'?title==='Назначить дату занятия':title==='Протокол обучения по СОП';
    });
    if(direct)direct.open=true;
   }
   appendExports(n,d);n.append(assistant({type:'training',id}));
   if(conducting){
    const lesson=panel('Провести занятие',el('p',d.operation,'lc9-lesson-operation'));
    const facts=el('dl',undefined,'lc9-twi-grid'),current=d.stages.find(s=>s.code===d.next);
    for(const [k,v] of [['Обучаемый',d.trainee],['Инструктор',d.mentor],['Рабочее место',d.workplace||'Не указано'],['Занятие по плану',d.lesson?[d.lesson.date,d.lesson.time].filter(Boolean).join(' · '):'Дата не назначена'],['Крайний срок',d.due_on],['Следующий этап',current?.label||'Нет открытого этапа']]){
     const cell=el('div');cell.append(el('dt',k),el('dd',v));facts.append(cell);
    }
    const show=el('div'),sheet=el('div');sheet.hidden=true;show.append(facts);if(focus==='plan-lesson-date'&&direct)show.append(direct);
    if(d.can_sop){
     const preview=button('Открыть СОП: '+d.standard.code+' · редакция '+d.standard.version_no,()=>{
      show.hidden=true;sheet.hidden=false;
      const back=button('← Назад к занятию',()=>{sheet.replaceChildren();sheet.hidden=true;show.hidden=false;preview.focus();preview.scrollIntoView({block:'nearest'});});
      const doc=el('div');mountSopSheet(doc,{mode:'training',id},{el,button});sheet.replaceChildren(back,doc);back.focus();
     });show.append(preview);
    }
    const twi=el('details',undefined,'lc9-assigned-twi');twi.open=true;twi.append(el('summary','План TWI из СОП назначения'));show.append(twi);
    if(d.can_sop&&d.approved&&d.cap.stage){
     const status=el('div','Загрузка плана TWI…');twi.append(status);
     const reload=()=>api('training/twi?id='+encodeURIComponent(id)).then(m=>{if(status.isConnected){status.replaceChildren();assignedTwiForm(status,m,d.standard.revision_id)}}).catch(()=>{if(status.isConnected)status.replaceChildren(el('p','Не удалось открыть план TWI. Общая памятка не подставляется.','lc81-notice'),button('Повторить загрузку',reload));});
     lesson.append(show,sheet);setContent(host,lesson);void reload();
    }else{twi.append(el('p','План недоступен: проверьте назначение и редакцию СОП.','lc81-notice'));lesson.append(show,sheet);setContent(host,lesson);}
    if(d.can_record_lesson){
     show.append(form([dt('held_on','Фактическая дата занятия','')],'Зарегистрировать проведение',async f=>{
      await api(writePath('training/protocol'),{id:d.id,expected_revision:d.rev,held_on:value(f,'held_on')});await afterSave(f,'Занятие зарегистрировано; обучаемому направлено подтверждение участия');
     }),el('p','Фиксируется проведение занятия, а не оценка навыка или допуск.','muted'));
     if(lessonProtocol){const more=el('details');more.append(el('summary','Подробный протокол (при необходимости)'),lessonProtocol);show.append(more)}
    }else if(lessonProtocol)show.append(lessonProtocol);
    else show.append(el('p','Регистрация этапа сейчас недоступна.','lc81-notice'));
    const context=el('details');context.append(el('summary','История и другие действия по назначению'),n);show.append(context);return;
   }
   setContent(host,n);
   if(direct&&host.isConnected){direct.querySelector('summary')?.focus({preventScroll:true});direct.scrollIntoView({block:'start'})}
 }
 async function sop(host,id,place=null){
  if(!discard())return;
  const n=el('div'),sheet=el('div');
  if(place)n.append(button('← Назначение TWI',()=>assignment(host,id,'instruction',place)),button('← Рабочее место',place.back));
  mountSopSheet(sheet,{mode:'training',id,workplace_id:place?.id},{el,button});n.append(sheet);setContent(host,n);
 }
 async function monthlyNeedsPanel(host,id,page=0){
  if(!discard())return;
  const d=await api('training/monthly-needs?'+new URLSearchParams({id,page:String(page)})),n=panel('Потребности месячного листа · '+d.month+' · v'+d.version,button('← Исходная матрица',()=>matrix(host,id)),button('Планы производственного обучения · приложение 6',()=>productionPlanPanel(host)),el('p','Подбор из подтверждённых ячеек этого листа. Пустой факт не равен нулю. Конфликты, общие навыки и уже открытое обучение не создают новые назначения.','muted'));
  n.append(el('p','Готово к подбору: '+d.counts.ready+' · Открыто обучение: '+d.counts.assigned+' · Конфликты: '+d.counts.conflict+' · Требуют уточнения: '+d.counts.review+' · Общие навыки: '+d.counts.general+' · Н/П: '+d.counts.excluded));
  const labels={ready:'Подбор',assigned:'Уже назначено',conflict:'Конфликт',review:'Проверить',general:'Общий навык'};
  if(d.items.length)n.append(table(['Сотрудник','Компетенция / СОП','Факт','Цель','Известный прирост','Состояние / основание'],d.items.map(r=>[r.trainee,r.sop||r.skill,r.actual??'Не подтверждено',r.target_level??'—',r.need??'—',labels[r.status]+' · '+r.reason])));else n.append(empty());
  const ready=d.items.filter(r=>r.status==='ready'),by=new Map();
  for(const r of ready){const k=[r.operation_id,r.skill_id,r.revision_id,r.scale_id,r.target_level].join(':');if(!by.has(k))by.set(k,[]);by.get(k).push(r)}
  if(ready.length){
   const group=select('monthly_group','Одна операция, редакция, шкала и цель',[...by].map(([k,rs])=>[k,rs[0].operation+' · '+rs[0].sop+' · уровень '+rs[0].target_level+' · '+rs.length])),box=el('div'),editor=el('div');
   const draw=()=>{const rs=by.get(group.querySelector('select').value)||[];editor.replaceChildren();box.replaceChildren(form([el('p','Выберите сотрудников на этой странице. Для выбранной группы задаются общий инструктор, сроки и методика.'),...rs.map((r,i)=>check('monthly_'+i,r.trainee+' · '+(r.actual??'Нет факта')+' → '+r.target_level))],'Подготовить массовое назначение',async f=>{
    const picked=rs.filter((r,i)=>checked(f,'monthly_'+i));if(!picked.length)throw Error('Выберите сотрудников');
    await assignmentEditor(editor,null,null,null,null,()=>monthlyNeedsPanel(host,id,d.page),picked[0],null,picked);
   }))};
   group.querySelector('select').addEventListener('change',()=>{if(discard())draw()});draw();n.append(group,box,editor);
  }
  n.append(el('p','Потребностей и конфликтов: '+d.total+' · страница '+(d.page+1),'muted'));
  if(d.page>0)n.append(button('Предыдущая',()=>monthlyNeedsPanel(host,id,d.page-1)));
  if((d.page+1)*d.page_size<d.total)n.append(button('Следующая',()=>monthlyNeedsPanel(host,id,d.page+1)));
  setContent(host,n);
 }
 async function matrixPlanPanel(host,unit=null,page=0){
  if(!discard())return;
  const d=await api('training/matrix-candidates?'+new URLSearchParams({unit_id:unit||'',page:String(page)})),n=panel('Подбор обучения из матрицы',el('p','Только действующие требования по операциям с доступной редакцией СОП. Неоценённое не равно нулю; назначение не создаётся автоматически. Уже открытое обучение используйте в общем плане.','muted'));
  const unitFilter=select('matrix_plan_unit','Подразделение',[['','Все доступные'],...opts(d.units)]);
  unitFilter.querySelector('select').value=d.unit_id||'';
  n.append(button('← Общий план',()=>productionPlanPanel(host)),unitFilter,button('Показать',()=>matrixPlanPanel(host,unitFilter.querySelector('select').value||null)));
  if(d.items.length)n.append(table(['Сотрудник','Операция / навык','СОП','Факт','Цель','Основание','Действие'],d.items.map(r=>[r.trainee,r.operation+' · '+r.skill,r.sop,r.actual??'Не подтверждено',r.target_level,r.reason,button('Подготовить назначение',()=>assignmentEditor(host,null,null,null,null,()=>matrixPlanPanel(host,d.unit_id,d.page),r))])));
  else n.append(el('p','Нет доступных новых кандидатов по текущим требованиям. Проверьте уже открытые назначения и матрицу.'));
  n.append(el('p','Кандидаты: '+d.total+' · страница '+(d.page+1),'muted'));
  if(d.page>0)n.append(button('Предыдущая',()=>matrixPlanPanel(host,d.unit_id,d.page-1)));
  if((d.page+1)*d.page_size<d.total)n.append(button('Следующая',()=>matrixPlanPanel(host,d.unit_id,d.page+1)));
  setContent(host,n);
 }
 async function productionOverviewPanel(host,filter){
  if(!discard())return;
  const d=await api('training/overview',filter),actual=d.filter.basis==='actual',n=panel('Свод производственного обучения',button('← Планы обучения',()=>productionPlanPanel(host)),el('p',actual?'Факты, зарегистрированные за выбранные фактические даты, независимо от срока назначения. Одна строка на назначение с фактами; попытки без наблюдения не входят в наблюдавшиеся. Сопровождение: нормативный месяц.':'Одна строка на назначение, срок в выбранном периоде. Согласование и факт выполнения считаются отдельно; составы и история не увеличивают число назначений.','muted'));
  const unit=select('unit_id','Подразделение',[['','Все доступные'],...opts(d.units)]),group=select('group','Смена / график',[['all','Все графики'],...opts(d.groups)]);
  unit.querySelector('select').required=false;unit.querySelector('select').value=d.filter.unit_id||'';
  if(d.filter.group!=='all'&&!d.groups.some(g=>g.id===d.filter.group)){const o=el('option','Выбранный график — нет записей');o.value=d.filter.group;group.querySelector('select').append(o)}
  group.querySelector('select').value=d.filter.group;
  const basis=select('basis','Основание периода',[['due','По сроку назначений'],['actual','По фактическим датам']]);basis.querySelector('select').value=d.filter.basis||'due';
  const pickFilter=(key,title,items)=>{const field=select(key,title,[['','Все доступные'],...opts(items)]),s=field.querySelector('select');s.required=false;const v=d.filter[key]||'';if(v&&!items.some(x=>x.id===v)){const o=el('option','Выбрано — нет записей');o.value=v;s.append(o)}s.value=v;return field};
  n.append(form([basis,unit,group,pickFilter('revision_id','СОП / редакция',d.choices.revisions),pickFilter('instructor_id','Инструктор',d.choices.instructors),pickFilter('method','Методика',d.choices.methods),dt('from','Период с',d.filter.from),dt('to','По',d.filter.to)],'Показать',async f=>{f.lcResetForm?.();await productionOverviewPanel(host,{unit_id:value(f,'unit_id')||null,group:value(f,'group'),basis:value(f,'basis'),revision_id:value(f,'revision_id')||null,instructor_id:value(f,'instructor_id')||null,method:value(f,'method')||null,from:value(f,'from'),to:value(f,'to'),page:0})}));
  const rowCells=(r,cols)=>cols.map(([k])=>r[k]??'—');
  const summary=[...d.summary,{unit:'Итого',regime:'',...d.totals}];
  n.append(panel(actual?'Факт по операциям, редакциям и инструкторам':'Свод по сменам / графикам',table(d.summary_columns.map(x=>x[1]),summary.map(r=>rowCells(r,d.summary_columns)),{wide:true})));
  if(actual)n.append(el('p','По СОП: '+d.totals.conforming_attempts+' / '+d.totals.observed_attempts+' наблюдавшихся попыток. '+(d.totals.observed_attempts?'Доля '+Math.round(100*d.totals.conforming_attempts/d.totals.observed_attempts)+' %.':'Нет наблюдавшихся попыток.')+' Не удалось наблюдать: '+d.totals.missed_attempts+'. Это не рейтинг инструктора.','muted'));
  if(d.can_export)n.append(button('Скачать свод XLSX',()=>downloadForm('production_overview',{filter:d.filter,token:d.token}),'primary'));
  else if(d.total)n.append(el('p','Выгрузка недоступна по полномочиям или объёму. Сузьте период / подразделение.','muted'));
  if(d.items.length)n.append(table([...d.columns.map(x=>x[1]),'Действие'],d.items.map(r=>[...rowCells(r,d.columns),button('Открыть',()=>assignment(host,r.id))]),{wide:true}));
  else n.append(empty());
  const nav=el('div',undefined,'row');nav.append(el('span','Всего '+d.total+' · страница '+(d.page+1)));
  if(d.page>0)nav.append(button('Назад',()=>productionOverviewPanel(host,{...d.filter,page:d.page-1})));
  if((d.page+1)*d.page_size<d.total)nav.append(button('Далее',()=>productionOverviewPanel(host,{...d.filter,page:d.page+1})));
  n.append(nav);setContent(host,n);
 }
 function productionPlanCard(host,p,{grantId=null,stage=null,onSaved=null}={}){
  const groupName=s=>s.kind==='blocked'?s.reason:s.unit+' · '+s.regime+(s.responsible?' · '+s.responsible:'');
  const headers=['Сотрудник','Операция','Инструктор','Начало','Срок','Дата занятия','Целевой уровень',...(!grantId?['Действие']:[])];
  const box=panel(p.title,el('p',p.from+' — '+p.to+' · '+({draft:'На согласовании',approved:'Согласован',stale:'Состав или полномочия изменились'}[p.status])),el('p',groupName(p.scope),'muted'),table(headers,p.rows.map(t=>[t.trainee,t.operation,t.instructor||'Не раскрывается',t.assigned_on,t.due_on,t.lesson_date?t.lesson_date+(t.lesson_time?' '+t.lesson_time:''):'Не назначена',t.target_level,...(!grantId?[button('Открыть назначение',()=>assignment(host,t.id))]:[])])));
  for(const kind of ['responsible','head']){
   const v=p.votes[kind],label=kind==='responsible'?'Непосредственный руководитель / ответственный':'Руководитель подразделения';
   box.append(el('p',label+': '+(v.done?'Подтверждено '+v.day:kind==='head'&&!p.votes.responsible.done?'После первого согласования':'Ожидается')));
   if(v.can&&(!stage||kind===stage)){
    const fields=[input('note','Примечание','text',false)],submit=grantId?'Согласовать состав своей смены':'Согласовать весь план',save=async f=>{
     await api(grantId?'lc9/shift-plan-approve':'training/plan-approve',grantId?{grant_id:grantId,id:p.id,note:value(f,'note')}:{id:p.id,kind,note:value(f,'note')});
     f.lcResetForm?.();note('Согласование плана зарегистрировано');if(onSaved)await onSaved();else await render();
    };
    box.append(stage?form(fields,submit,save):groups('Согласовать план: '+label,fields,submit,save));
   }
  }
  if(p.can_export&&!grantId){
   box.append(button('Скачать согласованный состав · приложение 6 XLSX',()=>downloadForm('production_plan',p.id)),button('Журнал по составу плана · приложение 8 XLSX',()=>downloadForm('production_journal',p.id)));
   const extra=el('details');extra.append(el('summary','Дополнительная выгрузка'),button('Сводная форма приложения 6 · план и реализация XLSX',()=>downloadForm('production_combined',p.id)));box.append(extra);
  }
  return box;
 }
 async function productionPlanApproval(host,r,focus){
  const p=await api('training/plan-detail?'+new URLSearchParams({id:r.id,stage:r.stage,...(r.grant_id?{grant_id:r.grant_id}:{})}));
  setContent(host,productionPlanCard(host,p,{grantId:r.grant_id||null,stage:r.stage,onSaved:focus?.onSaved}));
 }
 async function productionPlanPanel(host){
  if(!discard())return;
  const d=await api('training/plans'),n=panel('Планы производственного обучения',el('p','Согласование всего выбранного состава. При изменении строки требуется новый план; прошлые согласования остаются в истории.','muted'));
  if(d.can_overview){const day=d.day,end=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).toISOString().slice(0,10);n.append(button('Свод подразделений / смен',()=>productionOverviewPanel(host,{unit_id:null,group:'all',from:day.slice(0,8)+'01',to:end,page:0}),'primary'))}
  if(d.can_create&&d.can_matrix)n.append(button('Подобрать из матрицы',()=>matrixPlanPanel(host),'primary'));
  const groupName=s=>s.kind==='blocked'?s.reason:s.unit+' · '+s.regime+(s.responsible?' · '+s.responsible:'');
  if(d.rollup?.length)n.append(panel('Свод показанных составов по подразделениям',el('p','Только доступные планы в выдаче. Устаревшие версии исключены из числа уникальных назначений.','muted'),table(['Подразделение','Период','Группы','На согласовании','Согласовано','Устарело','Назначений'],d.rollup.map(s=>[s.unit,s.from+' — '+s.to,s.groups,s.draft,s.approved,s.stale,s.assignments]))));
  if(d.can_create&&d.candidates.length){
   const by=new Map();for(const t of d.candidates){if(!by.has(t.scope.key))by.set(t.scope.key,[]);by.get(t.scope.key).push(t)}
   const choice=select('responsibility_group','Подразделение / смена / руководитель',[...by].map(([key,v])=>[key,groupName(v[0].scope)])),editor=el('div');
   const day=d.day,end=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).toISOString().slice(0,10);
   const draw=()=>{
    const selected=by.get(choice.querySelector('select').value)||[],fields=selected.map((t,i)=>[check('row_'+i,'Включить'),t.trainee,t.operation,t.instructor,t.assigned_on,t.due_on,d.scenarios[t.scenario]||'Основание ранее не классифицировано',t.target_level]);
    editor.replaceChildren(groups('Составить план',[el('p',selected.length?groupName(selected[0].scope):'Нет состава'),input('title','Название плана'),dt('from','Начало периода',day),dt('to','Конец периода',end),table(['Выбор','Сотрудник','Операция','Инструктор','Начало','Срок','Основание','Целевой уровень'],fields)],'Зафиксировать состав плана',async f=>{
     const rows=selected.flatMap((t,i)=>checked(f,'row_'+i)?[{id:t.id,rev:t.rev}]:[]);
     await api('training/plan-create',{title:value(f,'title'),from:value(f,'from'),to:value(f,'to'),rows});note('Состав плана сохранён');await render();
    }));
   };
   choice.querySelector('select').addEventListener('change',draw);draw();n.append(choice,editor);
  }
  if(d.blocked?.length)n.append(panel('Требуется уточнить организационные связи',table(['Сотрудник','Операция','Причина'],d.blocked.map(t=>[t.trainee,t.operation,t.reason]))));

  for(const p of d.plans)n.append(productionPlanCard(host,p));
  if(!d.plans.length)n.append(empty());setContent(host,n);
 }
 function training(items,user,view='plan'){
  const host=el('div'),n=panel(view==='instruction'?'Реестр инструктажей TWI':'Назначения производственного обучения');
  if(view==='instruction')n.append(el('p','Тот же реестр назначений, без дублирования. Откройте карточку для регистрации фактического этапа; факт, практика, квалификация и допуск остаются независимыми.'));
  const search=input('training_search','Поиск по сотруднику или операции','search',false),status=select('training_state','Состояние',[['all','Все'],['planned','Запланировано'],['in_progress','Выполняется'],['completed','Завершено'],['cancelled','Отменено']]),out=el('div');
  if(view==='plan'&&user.person_id&&user.permissions.includes('training.detail'))n.append(button('Планы производственного обучения',()=>productionPlanPanel(host),'primary'));
  if(view==='plan'&&user.person_id&&user.permissions.includes('training.create'))n.append(button('Назначить обучение',()=>discard()&&assignmentEditor(host)));
  const draw=()=>{const q=search.querySelector('input').value.toLocaleLowerCase('ru'),s=status.querySelector('select').value,filtered=items.filter(r=>(s==='all'||r.state===s)&&[r.trainee_name,r.operation_name].join(' ').toLocaleLowerCase('ru').includes(q));out.replaceChildren(filtered.length?table(['Обучаемый','Операция','Срок','Состояние','Действия'],filtered.map(r=>{const b=el('div',undefined,'row');if(r.can_detail)b.append(button(view==='instruction'?'Открыть инструктаж':'Карточка обучения',()=>assignment(host,r.id,view==='instruction'?'instruction':'overview')));if(r.can_sop)b.append(button('СОП обучения',()=>sop(host,r.id)));return [r.trainee_name,r.operation_name,r.due_on,state[r.state]||r.state,b.childElementCount?b:'Только чтение']})):empty())};
  search.querySelector('input').addEventListener('input',draw);status.querySelector('select').addEventListener('change',draw);draw();n.append(search,status,out,host);return n;
 }
 // Explicit order is preserved, including when creating a revision.
 const matrixPicker=(title,items,prefix,oldKeys)=>{
  const box=el('fieldset'),list=el('div'),lookup=new Map(items.map(r=>[r.key,r])),selected=oldKeys?new Set(oldKeys):new Set(items.map(r=>r.key));
  const ordered=[...(oldKeys||[]).filter(k=>lookup.has(k)),...items.map(r=>r.key).filter(k=>!oldKeys?.includes(k))];
  box.append(el('legend',title),button('Выбрать все',()=>{for(const c of list.querySelectorAll('input[type=checkbox]')){c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))}}),button('Снять все',()=>{for(const c of list.querySelectorAll('input[type=checkbox]')){c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}))}}),list);
  for(const k of ordered){const row=el('div'),c=check(prefix+k,lookup.get(k).label,selected.has(k));row.dataset.key=k;row.append(c,button('↑',()=>{if(row.previousElementSibling)list.insertBefore(row,row.previousElementSibling)}),button('↓',()=>{if(row.nextElementSibling)list.insertBefore(row.nextElementSibling,row)}));list.append(row)}
  return {box,keys:()=>[...list.children].filter(row=>row.querySelector('input').checked).map(row=>row.dataset.key),selectKeys:keys=>{const selected=new Set(keys),byKey=new Map([...list.children].map(row=>[row.dataset.key,row]));for(const k of keys)if(byKey.has(k))list.append(byKey.get(k));for(const [k,row] of byKey)if(!selected.has(k))list.append(row);for(const row of list.children){const c=row.querySelector('input');c.checked=selected.has(row.dataset.key);c.dispatchEvent(new Event('change',{bubbles:true}))}}};
 };


 // A single constructor for draft and revision. Loading a preset only
 // changes the local picker. An explicit save is still required.
 function matrixLayoutTools(unitId,month,period,picker,host,{draft=false}={}){
  const box=el('details'),out=el('div'),selectionNote=el('p','','muted');let source=null;
  const scope={unit_id:unitId,month};
  const choose=(keys,origin=null)=>{picker.selectKeys(keys);source=origin;selectionNote.textContent=origin?'Загружен перечень: '+origin.name+' · v'+origin.rev+'. Сохраните перечень отдельно.':'Подбор загружен. Проверьте перечень и сохраните его отдельно.'};
  const matchingSource=keys=>source&&JSON.stringify(keys)===JSON.stringify(source.keys)?source:null;
  async function load(){
   const d=await api('matrix/period/layout?'+new URLSearchParams(scope));
   if(d.period_revision!==period.rev)throw Error('Период изменён. Откройте его заново');
   const p=d.profile,w=d.workplaces,active=d.templates.filter(t=>t.state==='active'),sources=[...active.map(t=>({...t,kind:'template'})),...d.legacy.map(t=>({...t,kind:'legacy'}))],usable=sources.filter(t=>t.usable);
   const fields=[el('p','Подбор на '+d.on+' · доступный состав: '+d.roster_count+' · подтверждённые доступные рабочие места: '+d.confirmed_workplace_people+'. Отсутствие связи не означает, что операция неприменима.','muted')];
   if(d.incomplete)fields.push(el('p','Состав виден не полностью. Подбор предварительный.','lc81-notice'));
   fields.push(panel('Подбор перечня',el('p','Профили: '+p.keys.length+' · отсутствуют колонки '+p.missing+' · неоднозначные '+p.ambiguous+' · без профиля '+p.unprofiled),button('Подобрать по требованиям профессий',()=>choose(p.keys)),el('p','По подтверждённым рабочим местам: '+w.keys.length+' · неоднозначные '+w.ambiguous),button('Подобрать по рабочим местам',()=>choose(w.keys)),button('Объединить оба подбора',()=>choose([...new Set([...p.keys,...w.keys])]))));
   if(d.choices.length){const basis=el('details');basis.append(el('summary','Основания подбора по компетенциям'),table(['Компетенция','По профилям, чел.','Рабочее место','Работают, чел.'],d.choices.map(c=>[c.title,c.profile_count,c.workplace??'—',c.workplace_count??'—'])));fields.push(basis)}
   if(usable.length){const selected=select('layout_source','Источник перечня',usable.map(t=>[t.kind+':'+t.id,(t.kind==='template'?'Шаблон: ':'Разовая матрица: ')+t.name+' · v'+t.rev+' · '+t.count+' комп.']));fields.push(panel('Использовать существующий перечень',selected,button('Загрузить перечень',()=>{const t=usable.find(t=>t.kind+':'+t.id===selected.querySelector('select').value);if(!t)throw Error('Выберите источник');choose(t.keys,t)})))}
   const blocked=sources.filter(t=>!t.usable);
   if(blocked.length)fields.push(panel('Источники, требующие проверки',table(['Источник','Версия','Недоступных связей','Причина'],blocked.map(t=>[t.name,t.rev,t.unresolved,t.unresolved?'Связи недоступны':'Другая шкала или неполный перечень']))));
   fields.push(groups('Сохранить текущий перечень как новый шаблон',[input('name','Название шаблона'),input('reason','Основание')],'Создать шаблон',async f=>{
    await api('matrix/layout/save',{...scope,id:null,expected_revision:0,name:value(f,'name'),keys:picker.keys(),reason:value(f,'reason')});f.lcResetForm?.();note('Шаблон сохранён');await load();
   }));
   if(active.length){const item=select('layout_id','Шаблон для изменения',active.map(t=>[t.id,t.name+' · v'+t.rev])),name=input('layout_name','Новое название'),why=input('layout_reason','Основание'),operation=select('layout_operation','Действие',[['save','Сохранить выбранный перечень новой версией'],['archive','Архивировать шаблон']]);
    const resetName=()=>{name.querySelector('input').value=active.find(t=>t.id===item.querySelector('select').value)?.name??''};item.querySelector('select').addEventListener('change',resetName);resetName();
    fields.push(groups('Управление версиями шаблонов',[item,operation,name,why],'Подтвердить действие',async f=>{
     const t=active.find(t=>t.id===value(f,'layout_id'));if(!t)throw Error('Шаблон недоступен');
     const request={...scope,id:t.id,expected_revision:t.rev,reason:value(f,'layout_reason')};
     if(value(f,'layout_operation')==='archive')await api('matrix/layout/archive',request);else await api('matrix/layout/save',{...request,name:value(f,'layout_name'),keys:picker.keys()});
     f.lcResetForm?.();note('Версия шаблона сохранена');await load();
    }));
   }
   if(d.templates.length){const history=el('details');history.append(el('summary','История шаблонов'));for(const t of d.templates)history.append(panel(t.name+' · '+(t.state==='archived'?'Архив':'Действует'),table(['Версия','Название','Состояние','Дата','Основание'],t.history.map(h=>[h.rev,h.name,h.state==='archived'?'Архив':'Действует',h.occurred_at.slice(0,10),h.reason])),...(t.history_count>t.history.length?[el('p','Показаны последние '+t.history.length+' версий из '+t.history_count,'muted')]:[])));fields.push(history)}
   out.replaceChildren(...fields);
  }
  box.append(el('summary','Подбор компетенций и шаблоны'),el('p','Шаблон хранит только перечень компетенций и порядок. Сотрудники, уровни, цели и назначения не переносятся.','muted'),button('Открыть инструменты конструктора',load),selectionNote,out);
  return {box,matchingSource};
 }
 async function matrixRulesPanel(host,unitId,month,onBack){
  if(!discard())return;
  const scope={unit_id:unitId,month},d=await api('matrix/period/rules?'+new URLSearchParams(scope)),out=el('div'),n=panel('Правила применимости компетенций',el('p','Правило закрепляется только при подтверждении или пересмотре месячного листа. Отсутствие профиля или закрепления не означает неприменимость. При конфликте с целью или открытым обучением ячейка остаётся в расчёте.','lc81-notice'),button('← К матрице',onBack));
  const names={include:'Применяется',exclude:'Не применяется',default:'Снять правило'},byKey=new Map(d.columns.map(c=>[c.key,c])),refs={profession:new Map(d.professions.map(x=>[x.id,x.name])),workplace:new Map(d.workplaces.map(x=>[x.id,x.name]))};
  if(d.rules.length)n.append(table(['Компетенция','Основание отбора','Правило','Версия','Причина'],d.rules.map(r=>[byKey.get(r.key)?.title??'Недоступно',(r.selector_kind==='profession'?'Профессия: ':'Рабочее место: ')+(refs[r.selector_kind].get(r.selector_id)??'Недоступно'),names[r.mode],r.rev,r.reason])));
  if(d.unresolved)n.append(el('p','Правил с недоступными сейчас связями: '+d.unresolved+'. Они не удаляются автоматически.','muted'));
  if(d.can_manage&&d.columns.length){
   const col=select('rule_key','Компетенция',d.columns.map(c=>[c.key,c.title])),kind=select('rule_kind','Область',[['profession','Профессия'],['workplace','Закреплённое рабочее место']]),selector=select('rule_selector','Значение области',[]),mode=select('rule_mode','Правило',Object.entries(names)),reason=input('rule_reason','Обязательное основание'),status=el('p','','muted');
   const cv=()=>col.querySelector('select').value,kv=()=>kind.querySelector('select').value,sv=()=>selector.querySelector('select').value;
   const existing=()=>d.rules.find(r=>r.key===cv()&&r.selector_kind===kv()&&r.selector_id===sv());
   const updateMode=()=>{const r=existing();mode.querySelector('select').value=r?.mode??'include';status.textContent=r?'Действующая версия v'+r.rev+' · '+r.reason:'Новое правило. Не изменяет ранее подтверждённый лист.'};
   const update=()=>{const c=byKey.get(cv()),list=kv()==='profession'?d.professions:d.workplaces.filter(x=>x.id===c?.workplace_id);selector.querySelector('select').replaceChildren(...list.map(x=>{const o=el('option',x.name);o.value=x.id;return o}));updateMode()};
   col.querySelector('select').addEventListener('change',update);kind.querySelector('select').addEventListener('change',update);selector.querySelector('select').addEventListener('change',updateMode);update();
   n.append(form([col,kind,selector,mode,reason,status],'Сохранить правило',async f=>{
    if(!sv())throw Error('Для этой компетенции нет выбранной подтверждённой области');
    await api('matrix/period/rule',{...scope,key:cv(),selector_kind:kv(),selector_id:sv(),expected_revision:existing()?.rev??0,mode:value(f,'rule_mode'),reason:value(f,'rule_reason')});
    f.lcResetForm?.();note('Правило зарегистрировано. Проверьте перечень и подтвердите новую версию листа.');await matrixRulesPanel(host,unitId,month,onBack)
   }));
  }
  setContent(host,n);
 }
 // Presentation of the same authorized monthly worksheet on desktop/mobile.
 // Never infer a level, goal or approval from a color or missing value.
 function corporateMatrixHeader(d,shift){
  const n=el('div',undefined,'lc9-matrix-passport'),left=el('div'),right=el('div');
  left.append(el('strong',d.enterprise_name||'Предприятие: не зафиксировано / недоступно'),el('p',[d.unit,shift,d.monthly||d.month].filter(Boolean).join(' · ')));
  right.append(el('p','Разработал: '+(d.author||'Не указан / недоступен')),el('p','Утверждение и подпись: не зарегистрированы'),el('p','Выписка из портала, без подписи','muted'));
  n.append(left,right);return n;
 }
 function corporateMatrixStyle(sheet,d){
  const n=d.columns.length,right=n+3,body=sheet.querySelector('tbody'),head=sheet.querySelector('thead'),columns=head.querySelector('tr'),groups=el('tr',undefined,'lc9-matrix-groups');
  const grid=sheet.querySelector('table'),cg=el('colgroup');
  // Explicit widths keep the frozen name column's offset independent of
  // long operation titles and of how many skill columns are present.
  for(const name of ['no','person','position',...Array(n).fill('skill'),'total','total','total','need']){
   cg.append(el('col',undefined,'lc9-matrix-col-'+name));
  }
  grid.prepend(cg);grid.style.setProperty('--lc9-matrix-skill-count',String(n));
  columns.classList.add('lc9-matrix-columns');
  const group=(title,span,style='')=>{const h=el('th',title,style);h.colSpan=span;h.scope='colgroup';return h};
  groups.append(group('Сотрудники',3),group('СОП / компетенции',n),group('Компетенции сотрудника',3,'lc9-matrix-totals'),group('Потребности сотрудника',1,'lc9-matrix-needs'));
  head.prepend(groups);sheet.classList.add('lc9-corporate-matrix');
  [...columns.cells].forEach((c,i)=>{if(i>=right)c.classList.add(i===right+3?'lc9-matrix-needs':'lc9-matrix-totals')});
  [...body.rows].forEach((row,i)=>{
   const cells=[...row.cells];
   if(i<d.roster.length){
    if(d.roster[i].instructor)cells[1].classList.add('lc9-matrix-instructor-name');
    d.cells[i].forEach((x,j)=>{
     const td=cells[j+3],mark=td.querySelector('.lc81-matrix-cell');
     if(x.applicability==='exclude')td.dataset.excluded='1';
     else if(x.actual!==null)td.dataset.level=String(x.actual);
     if(x.applicability!=='exclude'&&x.target_level!==null&&(x.need>0||x.actual===null)){
      td.dataset.gap='1';
      if(mark){mark.dataset.gap='1';mark.title=(mark.title?mark.title+' · ':'')+'Требуется развитие или подтверждение цели';}
     }
    });
    cells.slice(right).forEach((c,j)=>c.classList.add(j===3?'lc9-matrix-needs':'lc9-matrix-totals'));
   }else row.classList.add(i===d.roster.length+3?'lc9-matrix-process-needs':'lc9-matrix-process-total');
  });
 }
 // renderMatrixPreview: highlight the exact existing row and column.
 // Do not change values, level colors, applicability, totals or exports.
 function bindMatrixAxes(sheet,d,offset=3,targetKey='target_level'){
  const grid=sheet.querySelector('table'),columns=grid.querySelector('.lc9-matrix-columns')||grid.querySelector('thead tr'),body=grid.querySelector('tbody');
  const status=el('p','Выберите ячейку, чтобы увидеть сотрудника и компетенцию.','ux-matrix-status');status.setAttribute('role','status');
  sheet.classList.add('ux-matrix-scroll');sheet.dataset.uxMatrixAxes='1';
  const select=(row,j,control,person,skill,x)=>{
   grid.querySelectorAll('.ux-axis').forEach(n=>n.classList.remove('ux-axis'));
   grid.querySelector('[data-ux-matrix-cell][aria-pressed=true]')?.setAttribute('aria-pressed','false');
   row.cells[1].classList.add('ux-axis');columns.cells[j+offset].classList.add('ux-axis');control.setAttribute('aria-pressed','true');
   status.textContent=person.name+' · '+skill.title+' · '+(x.applicability==='exclude'?'Не применяется':x.actual===null||x.actual===undefined?'Не оценено':'Факт '+x.actual)+' · Цель '+(x[targetKey]??'не задана');
  };
  d.roster.forEach((person,i)=>d.cells[i].forEach((x,j)=>{
   const row=body.rows[i],cell=row?.cells[j+offset];let control=cell?.querySelector('.lc81-matrix-cell');
   if(!control||!columns.cells[j+offset])return;
   if(control.tagName!=='BUTTON'){
    const b=el('button',control.textContent,control.className);b.type='button';b.title=control.title;
    for(const [k,v] of Object.entries(control.dataset))b.dataset[k]=v;
    control.replaceWith(b);control=b;
   }
   control.dataset.uxMatrixCell=i+':'+j;control.setAttribute('aria-pressed','false');
   control.setAttribute('aria-label',person.name+' · '+d.columns[j].title+' · '+(x.applicability==='exclude'?'Не применяется':'факт '+(x.actual??'нет')+' · цель '+(x[targetKey]??'нет')));
   const focus=()=>select(row,j,control,person,d.columns[j],x);
   control.addEventListener('focus',focus);control.addEventListener('click',focus);
  }));
  return status;
 }
 function corporateMatrixLegend(d){
  const legend=el('div',undefined,'lc9-matrix-legend');
  for(const [k,v] of Object.entries(d.levels)){
   const item=el('span',undefined,'lc9-matrix-legend-item'),level=el('span',k,'lc81-matrix-cell');level.dataset.level=k;
   item.append(level,el('span',v));legend.append(item);
  }
  const help=el('p','Красная рамка — разрыв или цель без факта; не является назначением обучения. — нет оценки / сопоставимого факта; Н/П — не применяется. Допуск проверяется отдельно.','muted');
  const out=el('div',undefined,'lc9-matrix-legend-block');out.append(legend,help);return out;
 }
 const scopedCivil=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('.'):v??'—';
 async function scopedMatrixPanel(host,kind='self',grantId=null,onBack=null,id=null){
  if(!discard())return;
  const query=new URLSearchParams({kind,...(grantId?{grant_id:grantId}:{}),...(id?{id}:{})}),d=await api('matrix/scoped?'+query),title=kind==='self'?'Мои месячные матрицы':'Месячные матрицы моей смены';
  const n=panel(title,el('p','Разрешённый разрез исходного утверждённого листа. Только чтение, без доступа к другим сотрудникам, исходным документам и оценщикам.','muted'));
  if(id)n.append(button('← К списку',()=>scopedMatrixPanel(host,kind,grantId,onBack)));
  else if(onBack)n.append(button('← Назад',onBack));
  if(!id){n.append(d.items.length?table(['Подразделение','Месяц','Версия','Состояние',''],d.items.map(r=>[r.unit,r.month,'v'+r.version+(r.correction?' · корректировка':''),r.state==='active'?'Действует':'Архив',button('Открыть разрешённый лист',()=>scopedMatrixPanel(host,kind,grantId,onBack,r.id))])):el('p','Нет подтверждённых листов с доступными строками.','muted'),el('p','Показано до '+d.limit+' последних доступных версий.','muted'));setContent(host,n);return}
  const total=(x,k)=>x[k+'Count']?x[k]:'—';
  n.append(el('p',d.unit+' · '+d.month+' · v'+d.version+' · факт '+scopedCivil(d.day)+(d.closed_on?' · закрыто '+scopedCivil(d.closed_on):'')+(d.correction?' · архивная корректировка':'')));
  const keys=['base','actual','target','need'];
  const lines=d.roster.map((p,i)=>[i+1,el('span',p.name+(p.instructor?' · И':''),p.instructor?'lc9-matrix-instructor':''),p.position,...d.cells[i].map(x=>{const c=el('div',x.applicability==='exclude'?'Н/П':(x.actual??'—')+(x.target_level!==null?' / '+x.target_level:'')+(x.applicability==='conflict'?' ⚠':''),'lc81-matrix-cell');if(x.actual!==null)c.dataset.level=String(x.actual);c.title=x.reason+' · '+(x.admission||'Нет решения о допуске');return c}),...keys.map(k=>total(d.byPerson[i],k))]);
  const footer=[['Состояние · '+scopedCivil(d.base_on),'base'],['Фактическое состояние · '+scopedCivil(d.day),'actual'],['Целевое состояние · '+scopedCivil(d.target_on),'target'],['Потребности процесса','need']];
  for(const [label,k] of footer)lines.push(['',label,'',...d.bySkill.map(x=>total(x,k)),...keys.map(v=>v===k?total(d.totals,k):'')]);
  const sheet=table(['№','ФИО','Должность',...d.columns.map(c=>c.title),scopedCivil(d.base_on)+' · исходный',scopedCivil(d.day)+' · факт',scopedCivil(d.target_on)+' · цель','Потребности сотрудника'],lines,{wide:true});
  sheet.classList.add('lc9-full-matrix');sheet.dataset.matrixSheet='scoped';corporateMatrixStyle(sheet,d);const axes=bindMatrixAxes(sheet,d);n.append(corporateMatrixHeader(d,d.shift_label||(kind==='self'?'Личный разрез':'Своя смена')),sheet,axes,corporateMatrixLegend(d),el('p','И — инструктор. Факт / цель · Н/П — исключено по правилу · ⚠ — конфликт применимости. Целей без факта: '+d.totals.unknown+' · Исключено: '+(d.totals.excluded??0)+' · Конфликтов: '+(d.totals.applicabilityConflicts??0),'muted'),panel('Расшифровка ячеек',table(['Сотрудник','Компетенция','Факт','Цель','Основание','Допуск'],d.roster.flatMap((p,i)=>d.columns.map((c,j)=>{const x=d.cells[i][j];return [p.name,c.title,x.applicability==='exclude'?'Н/П':x.actual??'—',x.target_level??'—',x.reason||'Сопоставимая оценка',x.admission||'—']})))));
  if(d.export_token)n.append(button('Скачать разрешённый разрез XLSX',()=>downloadForm('matrix_scoped',{scope_kind:kind,grant_id:grantId,id,token:d.export_token})));
  setContent(host,n);
 }
 // A single department/month index opens the existing native worksheet.
 const periodStatus=p=>!p?'Не подготовлен':({draft:'Черновик',active:'Подтверждён',closed:'Закрыт'})[p.state]||p.state;
 async function matrixCalendarPanel(host,day){
  if(!discard())return;
  const from=dt('cal_from','С даты',day),to=dt('cal_to','По дату',new Date(Date.parse(day+'T00:00:00Z')+365*86400000).toISOString().slice(0,10)),out=el('div'),editor=el('div');
  const root=panel('Производственный календарь матриц',el('p','Базовый календарь Пн–Пт. Праздники, переносы и рабочие выходные вводятся по утверждённому календарю предприятия; автоматически не предполагаются. Календарь определяет сроки подготовки и первого рабочего дня месяца, не график конкретной смены.'),button('← К месячным периодам',()=>matrixPeriodsPanel(host)),from,to);
  const load=async()=>{if(!discard())return;const start=from.querySelector('input').value,end=to.querySelector('input').value,d=await api('matrix/calendar?'+new URLSearchParams({from:start,to:end})),names={work:'Рабочий день',rest:'Нерабочий день',default:'По графику Пн–Пт'};
   editor.replaceChildren();
   const edit=async selected=>{if(!discard())return;const v=await api('matrix/calendar?'+new URLSearchParams({from:selected,to:selected})),old=v.days[0];if(!v.can_manage)throw Error('Изменение календаря недоступно');const kind=select('kind','Режим дня',Object.entries(names));kind.querySelector('select').value=old?.kind??'default';const why=input('reason','Основание по календарю предприятия');why.querySelector('input').maxLength=500;
    editor.replaceChildren(panel('Дата '+selected,form([kind,why],'Сохранить дату',async f=>{await api('matrix/calendar',{day:selected,expected_revision:old?.rev??0,kind:value(f,'kind'),reason:value(f,'reason')});f.lcResetForm?.();note('Календарь обновлён');await load()})));
   };
   out.replaceChildren(d.days.length?table(['Дата','Режим','Версия','Основание',''],d.days.map(x=>[x.day,names[x.kind],x.rev,x.reason,d.can_manage&&x.day>=d.day?button('Изменить',()=>edit(x.day)):'—'])):el('p','Нет исключений в выбранном периоде. Действует базовый график Пн–Пт.','muted'));
   if(d.can_manage&&d.configured){const target=dt('cal_day','Добавить или изменить дату',d.day);target.querySelector('input').min=d.day;out.append(target,button('Открыть дату',()=>edit(target.querySelector('input').value),'primary'))}
   if(!d.configured)out.append(el('p','Для настройки календаря сначала закрепите часовой пояс предприятия.','lc81-notice'));
  };
  root.append(button('Показать исключения',load),out,editor);setContent(host,root);await load();
 }
 async function matrixPeriodsPanel(host,unitId=null,month=null,openSheet=false){
  if(!discard())return;
  const params=new URLSearchParams();if(unitId)params.set('unit_id',unitId);if(month)params.set('month',month);
  const d=await api('matrix/periods'+(params.size?'?'+params:''));
  if(openSheet&&d.period?.can_open){await matrix(host,d.period.matrix_id);return}
  const out=el('div'),detail=el('div');
  if(!unitId){
   const n=panel('Месячные периоды матриц',el('p','Одна матрица на подразделение и месяц. Текущий: '+d.current_month+' · следующий: '+d.next_month,'muted'),button('← К матрицам',()=>render()));
   n.append(button('Производственный календарь матриц',()=>matrixCalendarPanel(host,d.day)));
   const link=(u,m,p)=>button(periodStatus(p),()=>matrixPeriodsPanel(host,u.id,m,true));
   n.append(d.units.length?table(['Подразделение',d.current_month,d.next_month,'История'],d.units.map(u=>[u.name,link(u,d.current_month,u.current),link(u,d.next_month,u.next),button('История',()=>matrixPeriodsPanel(host,u.id,d.current_month))])):empty(),out);setContent(host,n);return;
  }
  const u=d.units.find(v=>v.id===unitId),p=d.period,q=d.draft,n=panel('Месячная матрица · '+u.name+' · '+d.month,el('p',periodStatus(p)+' · дата предприятия '+d.day,'muted'));
  n.append(button('← Подразделения',()=>matrixPeriodsPanel(host)),button('Текущий месяц',()=>matrixPeriodsPanel(host,unitId,d.current_month,true)),button('Следующий месяц',()=>matrixPeriodsPanel(host,unitId,d.next_month,true)));
  const history=el('details');history.append(el('summary','История периодов'),d.history.length?table(['Период','Состояние','Версия','Действие'],d.history.map(r=>[r.month,periodStatus(r),r.version??'—',button(r.can_open?'Открыть лист':'Открыть период',()=>matrixPeriodsPanel(host,unitId,r.month,true))])):empty());n.append(history);
  if(d.schedule)n.append(el('p','Начало подготовки: '+d.schedule.prepare_on+' · первый рабочий день и срок проверки: '+d.schedule.review_due,'muted'));
  if(d.responsible){const o=d.responsible,names={assigned:'Назначен',unassigned:'Не назначен',invalid:'Кадровое основание или доступ изменились'},owner=panel('Ответственный за месячную матрицу',el('p',names[o.state]+(o.name?' · '+o.name:'')+(o.reason?' · '+o.reason:'')));
   if(o.can_assign){const account=select('responsible_account','Сотрудник с действующим доступом',[['none','Не назначен'],...o.choices.map(x=>[x.account_id,x.name])]);account.querySelector('select').value=o.account_id??'none';
    owner.append(groups('Изменить ответственного',[account,input('responsible_reason','Основание назначения')],'Сохранить ответственного',async f=>{await api('matrix/responsible',{unit_id:unitId,expected_revision:o.rev,account_id:value(f,'responsible_account')==='none'?null:value(f,'responsible_account'),reason:value(f,'responsible_reason')});f.lcResetForm?.();note('Ответственный зарегистрирован');await matrixPeriodsPanel(host,unitId,d.month)}));
   }
   n.append(owner);
  }
  if(p?.can_open)n.append(button('Открыть рабочий лист',()=>matrix(host,p.matrix_id),'primary'));
  else if(p&&p.state!=='draft')n.append(el('p','Рабочий лист сохранён, но полный состав недоступен по текущим полномочиям.','lc81-notice'));
  if(d.versions?.length){
   const versions=el('details');versions.append(el('summary','Версии листа за месяц'),table(['Версия','Состояние','Исходный срез','Основание',''],d.versions.map(v=>['v'+v.version+(v.correction?' · корректировка':''),v.state==='superseded'?'Заменена':periodStatus(v),v.base_on,v.reason||'Ранее подтверждённая версия',button('Открыть v'+v.version,()=>matrix(host,v.id))])));n.append(versions);
  }
  if(d.revision)n.append(button('Пересмотреть состав и перечень',()=>matrixRevisionPanel(host,unitId,d.month,p,d.revision),'primary'));
  if(d.can_correct)n.append(button('Проверить поздние оценки закрытого периода',()=>matrixCorrectionPanel(host,unitId,d.month,p),'primary'));
  if(p?.state==='active'&&d.month<d.current_month)n.append(el('p','Период истёк, но лист не закрыт. Закрытие сегодня не создаёт достоверный снимок задним числом.','lc81-notice'));
  if(d.can_prepare){
   if(!d.scales.length)n.append(el('p','Корпоративная шкала 1–4 недоступна.','lc81-notice'));
   else{
    const scale=select('period_scale','Корпоративная шкала',opts(d.scales));if(d.prior_scale){scale.querySelector('select').value=d.prior_scale;scale.querySelector('select').disabled=true}
    n.append(scale,button('Подготовить черновик',async()=>{
     await api('matrix/period/prepare',{unit_id:unitId,month:d.month,scale_id:d.prior_scale??scale.querySelector('select').value});note('Черновик подготовлен; прежние назначения сохранены');await matrixPeriodsPanel(host,unitId,d.month);
    },'primary'));
   }
  }
  if(q){
   n.append(el('p','Состав на '+q.roster_on+' · фактические данные на '+q.day+' · цели до '+q.end+'. Будущие оценки не рассчитываются.','muted'));
   if(q.previous_preliminary)n.append(el('p','Предыдущий период ещё не закрыт. Исходные итоги предварительные.','lc81-notice'));
   if(q.unresolved)n.append(el('p','Сохранённых связей СОП требуют проверки: '+q.unresolved+'. Измените перечень явно; автоматическая подготовка не удаляет их.','lc81-notice'));
   if(q.incomplete)n.append(el('p','Неполный доступ или неподтверждённый состав. Подтверждение заблокировано до получения полного разрешённого листа.','lc81-notice'));
   if(!q.size_ok)n.append(el('p','Размер состава превышает предел одного листа. Требуется уточнить структуру.','lc81-notice'));
   if(!q.columns.length)n.append(el('p','Нет выбранных компетенций. Проверьте профиль профессии и действующие СОП в настройке перечня.','lc81-notice'));
   const dif=q.differences,changed=Object.entries({joining:'Добавляются',leaving:'Выбывают',changed:'Меняется смена'}).filter(([k])=>dif[k].length).map(([k,l])=>el('p',l+': '+dif[k].join(', ')));
   n.append(panel('Изменения состава',...(changed.length?changed:[el('p','Нет доступных изменений состава.','muted')])));
   const list=el('div');
   if(q.size_ok&&q.roster.length&&q.columns.length){
    const sheet=table(['№','ФИО','Должность','Смена',...q.columns.map(c=>c.title)],q.roster.map((r,i)=>[i+1,r.name+(r.instructor?' · И':''),r.position,r.shift||'Без смены',...q.cells[i].map(x=>{const cell=el('div',x.applicability==='exclude'?'Н/П':(x.actual??'—')+(x.target!==null?' / '+x.target:'')+(x.applicability==='conflict'?' ⚠':''),'lc81-matrix-cell');if(x.actual!==null)cell.dataset.level=String(x.actual);cell.title=x.reason+' · '+x.admission;return cell})]),{wide:true});sheet.classList.add('lc9-full-matrix');list.append(sheet,bindMatrixAxes(sheet,q,4,'target'));
   }else if(q.roster.length)list.append(table(['ФИО','Должность','Смена'],q.roster.map(r=>[r.name,r.position,r.shift||'Без смены'])));
   n.append(panel('Предпросмотр полного листа',list,el('p','Факт / цель; тире означает отсутствие подтверждённого значения.','muted')));
   const people=new Map(q.roster.map(r=>[r.person_id,r.name])),skills=new Map(q.columns.map(c=>[c.skill_id,c.title]));
   n.append(panel('Продолжающееся обучение',q.training.length?table(['Сотрудник','Компетенция','Исходный срок','Инструктор','Состояние',''],q.training.map(t=>[people.get(t.person_id),skills.get(t.skill_id),t.due_on,t.instructor||'—',(state[t.state]||t.state)+(t.review?' · пересмотр СОП':''),button('Открыть назначение',()=>assignment(detail,t.id))])):el('p','Нет доступных открытых назначений по выбранным компетенциям.','muted')));
   n.append(panel('Цели предыдущих периодов без открытого обучения',q.review_goals.length?table(['Сотрудник','Компетенция','Исходный срок','Цель',''],q.review_goals.map(g=>[people.get(g.person_id),skills.get(g.skill_id),g.due_on,g.target,button('Открыть план развития',()=>openLinked(detail,{type:'development',id:g.plan_id}))])):el('p','Нет доступных целей, требующих такой проверки.','muted')));
   if([d.current_month,d.next_month].includes(d.month)){
    n.append(button('Правила применимости',()=>matrixRulesPanel(host,unitId,d.month,()=>matrixPeriodsPanel(host,unitId,d.month))));
    const picker=matrixPicker('Перечень компетенций и порядок',q.choices.map(c=>({key:c.key,label:c.title+' · '+c.skill})), 'period_',q.selected);
    const tools=matrixLayoutTools(unitId,d.month,p,picker,host,{draft:true});
    n.append(tools.box,groups('Настроить перечень',[picker.box,input('reason','Основание изменения')],'Сохранить перечень',async f=>{
     const keys=picker.keys(),origin=tools.matchingSource(keys),request={unit_id:unitId,month:d.month,expected_revision:p.rev,reason:value(f,'reason')};
     if(origin)await api('matrix/layout/apply',{...request,source:origin.kind,source_id:origin.id,source_revision:origin.rev});else await api('matrix/period/selection',{...request,keys});
     f.lcResetForm?.();note('Перечень сохранён');await matrixPeriodsPanel(host,unitId,d.month);
    }));
   }
   if(q.can_confirm)n.append(button('Подтвердить месяц и открыть лист',async()=>{
    if(!discard())return;
    const saved=await api('matrix/period/confirm',{unit_id:unitId,month:d.month,expected_revision:p.rev,token:q.token});
    note('Месячный лист подтверждён');await matrix(host,saved.matrix_id);
   },'primary'));
   else n.append(el('p',d.month!==d.current_month?'Подтверждение возможно только в соответствующем текущем месяце.':'Перед подтверждением устраните замечания к составу и перечню.','muted'));
   n.append(button('Обновить предпросмотр',()=>matrixPeriodsPanel(host,unitId,d.month)));
  }
  n.append(detail);setContent(host,n);
 }

 async function matrixCorrectionPanel(host,unitId,month,period){
  if(!discard())return;
  const request={unit_id:unitId,month,expected_revision:period.rev},q=await api('matrix/period/correction-preview',request),n=panel('Архивная корректировка · '+month,el('p','Исходная закрытая версия v'+q.version+' · дата факта '+q.closed_on+'. Состав, исходные значения, цели, допуски и обучение сохраняются. Новая версия включает только подтверждённые оценки, позднее зарегистрированные за этот период.','lc81-notice'),button('← К месячному периоду',()=>matrixPeriodsPanel(host,unitId,month)),button('Открыть исходный лист',()=>matrix(host,q.matrix_id)));
  const total=(x,k)=>x[k+'Count']?x[k]:'—';
  if(q.changes.length){
   const links=el('div');n.append(table(['Сотрудник','Компетенция','Было','Стало','Дата оценки','Зарегистрировано','Источник'],q.changes.map(c=>[c.person,c.skill,c.before??'—',c.after??'—',c.assessed_on,c.recorded_at.slice(0,16).replace('T',' ')+' UTC',button('Открыть оценку',()=>openLinked(links,{type:'assessment',id:c.assessment_id}))])),links,table(['Итог','Было','Стало'],[['Факт','actual'],['Целевое состояние','target'],['Известная потребность','need']].map(([l,k])=>[l,total(q.totals_before,k),total(q.totals_after,k)])));
   if(q.can_confirm)n.append(form([input('reason','Основание архивной корректировки')],'Сохранить новую закрытую версию',async f=>{
    const v=await api('matrix/period/correct',{...request,token:q.token,reason:value(f,'reason')});f.lcResetForm?.();note('Корректировка сохранена отдельной архивной версией');await matrix(host,v.matrix_id);
   }));
  }else n.append(el('p','Нет позднее зарегистрированных сопоставимых подтверждённых оценок. Исходный лист не изменяется.','muted'));
  setContent(host,n);
 }
 async function matrixRevisionPanel(host,unitId,month,period,initial){
  if(!discard())return;
  const n=panel('Пересмотр действующей матрицы · '+month,el('p','Новая версия заменяет только рабочий лист. Прежняя версия закрывается с сохранением фактов и итогов; обучение, оценки, цели и допуски не создаются и не меняются.','lc81-notice'),button('← К месячному периоду',()=>matrixPeriodsPanel(host,unitId,month)));
  const picker=matrixPicker('Перечень компетенций и порядок',initial.choices.map(c=>({key:c.key,label:c.title+' · '+c.skill})),'revision_',initial.selected),out=el('div'),request={unit_id:unitId,month,expected_revision:period.rev};
  if(initial.unresolved)n.append(el('p','Есть недоступные прежние связи: '+initial.unresolved+'. Проверьте перечень явно.','lc81-notice'));
  const load=async()=>{const keys=picker.keys(),q=await api('matrix/period/revision-preview',{...request,keys});
   const diff=q.differences,parts=Object.entries({joining:'Добавляются',leaving:'Выбывают',changed:'Меняется кадровая связь, смена, должность или роль'}).filter(([k])=>diff[k].length).map(([k,l])=>el('p',l+': '+diff[k].join(', ')));
   if(diff.hidden_leaving)parts.push(el('p','Часть прежнего состава больше недоступна; персональные данные не раскрываются.','muted'));
   if(!q.comparison_exact)parts.push(el('p','Прежняя версия создана до фиксации кадровой связи в журнале; сравнение этой связи предварительное.','muted'));
   const fields=[panel('Изменения состава',...(parts.length?parts:[el('p','Нет видимых кадровых изменений.','muted')]))];if(q.applicability_changed)fields.push(el('p','Изменились закрепляемые правила применимости.','lc81-notice'));
   if(q.size_ok&&q.roster.length&&q.columns.length){const sheet=table(['№','ФИО','Должность','Смена',...q.columns.map(c=>c.title)],q.roster.map((r,i)=>[i+1,r.name,r.position,r.shift||'Без смены',...q.cells[i].map(x=>{const cell=el('div',x.applicability==='exclude'?'Н/П':(x.actual??'—')+(x.target!==null?' / '+x.target:'')+(x.applicability==='conflict'?' ⚠':''),'lc81-matrix-cell');if(x.actual!==null)cell.dataset.level=String(x.actual);cell.title=x.reason+' · '+x.admission;return cell})]),{wide:true});sheet.classList.add('lc9-full-matrix');fields.push(panel('Новый лист · факт / цель на '+q.day,sheet))}
   if(q.can_confirm)fields.push(form([input('reason','Основание новой версии')],'Подтвердить новую версию',async f=>{
    if(JSON.stringify(picker.keys())!==JSON.stringify(keys))throw Error('Перечень изменился. Обновите предпросмотр');
    const saved=await api('matrix/period/revise',{...request,keys,token:q.token,reason:value(f,'reason')});f.lcResetForm?.();note('Новая версия подтверждена; прежний лист сохранён');await matrix(host,saved.matrix_id);
   }));
   else fields.push(el('p',q.changed?'Неполный состав, шкала или перечень. Подтверждение недоступно.':'Нет изменений состава или перечня. Новая версия не нужна.','lc81-notice'));
   out.replaceChildren(...fields);
  };
  const tools=matrixLayoutTools(unitId,month,period,picker,host);
  n.append(button('Правила применимости',()=>matrixRulesPanel(host,unitId,month,()=>matrixPeriodsPanel(host,unitId,month))),tools.box,picker.box,button('Проверить новый состав',load,'primary'),out);setContent(host,n);
  if(!initial.unresolved)await load();
 }
 async function matrixEditor(host,previous=null){
  if(!discard())return;
  const info=await api('matrix/info'),unit=select('unit_id','Подразделение',opts(info.units)),base=dt('base_on','Дата исходного среза',previous?.base_on||info.day),out=el('div');
  if(previous){unit.querySelector('select').value=previous.unit_id;unit.querySelector('select').disabled=true}
  const shift=optional('shift_id','Смена',opts(info.shifts)),profession=optional('profession_id','Профессия',opts(info.professions)),category=optional('category_id','Категория навыков',opts(info.categories)),workplace=optional('workplace_id','Рабочее место',[]);
  if(previous)shift.querySelector('select').value=previous.shift_id||'';
  const filterFields=[shift,profession,workplace,category],names=['shift_id','profession_id','workplace_id','category_id'];
  const filters=()=>Object.fromEntries(filterFields.map((f,i)=>[names[i],f.querySelector('select').value||null]));
  async function chooseComposition(){
   if(!discard())return;
   const u=unit.querySelector('select').value,b=base.querySelector('input').value,q=filters();
   const params=new URLSearchParams({unit_id:u,base_on:b});for(const [k,v] of Object.entries(q))if(v)params.set(k,v);
   const d=await api('matrix/info?'+params);
   const ws=workplace.querySelector('select');ws.replaceChildren();for(const [v,label] of [['','— Все —'],...opts(d.workplaces)]){const o=el('option',label);o.value=v;ws.append(o)}ws.value=q.workplace_id||'';
   const roster=d.roster.map(r=>({key:r.person_id,label:r.name+' · '+r.position})),cols=d.columns.map(r=>({key:r.skill_id+':'+r.document_id,label:r.title+' · '+r.skill}));
   const people=matrixPicker('Строки · сотрудники',roster,'p_',previous?.roster.map(r=>r.person_id)),columns=matrixPicker('Столбцы · навыки и СОП',cols,'c_',previous?.columns.map(c=>c.skill_id+':'+c.document_id));
   const code=input('code','Код матрицы'),title=input('title','Название');code.querySelector('input').value=previous?.code||'';title.querySelector('input').value=previous?.title||'';if(previous)code.querySelector('input').readOnly=true;
   if(!roster.length||!cols.length||!d.scales.length){out.replaceChildren(el('p','Нужны сотрудники, навыки и корпоративная шкала 1–4. Проверьте фильтры.'));return}
   const scale=select('scale_id','Шкала',opts(d.scales));if(previous)scale.querySelector('select').value=previous.scale_id;
   const missing=(previous?.roster.filter(r=>!roster.some(x=>x.key===r.person_id)).length||0)+(previous?.columns.filter(c=>!cols.some(x=>x.key===c.skill_id+':'+c.document_id)).length||0);
   const warn=el('p',missing?'Часть прежнего состава недоступна в выбранных фильтрах: '+missing+'. Проверьте новый состав перед сохранением.':'Порядок строк и столбцов можно изменить стрелками.','muted');
   const summary=el('p','','muted'),include=check('include_sops','Дополнить всеми доступными СОП');
   const suggest=button('Подобрать по требованиям профессий',async()=>{
    if(JSON.stringify(filters())!==JSON.stringify(q)||unit.querySelector('select').value!==u||base.querySelector('input').value!==b)throw Error('Фильтры изменились. Повторно выберите состав');
    const r=await api('matrix/suggest',{unit_id:u,base_on:b,filters:q,scale_id:scale.querySelector('select').value,person_ids:people.keys(),include_sops:include.querySelector('input').checked});
    columns.selectKeys(r.keys);summary.textContent='Подобрано '+r.keys.length+' навыков · требований '+r.requirements+' · без доступной колонки '+r.missing+' · неоднозначных '+r.ambiguous+' · профессий без профиля '+r.unprofiled+'. Проверьте состав перед сохранением.';
   });
   out.replaceChildren(form([warn,code,title,scale,dt('target_on','Целевая дата',previous?.target_on||''),people.box,include,suggest,summary,columns.box],'Сохранить матрицу',async f=>{
    const current=filters();if(JSON.stringify(current)!==JSON.stringify(q)||unit.querySelector('select').value!==u||base.querySelector('input').value!==b)throw Error('Фильтры изменились. Повторно выберите состав');
    const saved=await api('matrix/save',{code:value(f,'code'),title:value(f,'title'),unit_id:u,scale_id:value(f,'scale_id'),base_on:b,target_on:value(f,'target_on'),...q,person_ids:people.keys(),columns:columns.keys().map(k=>{const r=d.columns.find(x=>x.skill_id+':'+x.document_id===k);return {skill_id:r.skill_id,document_id:r.document_id}}),previous_id:previous?.id??null,previous_rev:previous?.rev??0});
    f.lcResetForm?.();note('Матрица сохранена · уровни взяты из подтверждённых оценок');await matrix(host,saved.id);
   }));
  }
  unit.querySelector('select').addEventListener('change',()=>{workplace.querySelector('select').value=''});
  setContent(host,panel(previous?'Новая версия матрицы':'Конструктор матрицы',unit,base,shift,profession,workplace,category,button('Выбрать состав',chooseComposition,'primary'),out));
 }
 async function matrix(host,id,filters={}){
  if(!discard())return;
  const query=new URLSearchParams({id,...filters}),d=await api('matrix/detail?'+query),n=panel(d.code+' · '+d.title+' · v'+d.version_no,el('p',[d.unit,d.shift||'Все строки сохранённого состава',d.author?'Разработал: '+d.author:null].filter(Boolean).join(' · ')),el('p','Исходный срез '+d.base_on+' · факт '+d.day+' · цель '+d.target_on+(d.monthly?' · —: нет сопоставимого факта. 0 — известный нулевой итог.':' · пустая ячейка: нет сопоставимого факта.'),'muted'));
  n.append(button('← К списку матриц',()=>render()));
  if(d.monthly)n.append(button('Настроить / история периодов',()=>matrixPeriodsPanel(host,d.unit_id,d.monthly)));
  if(d.can_plan_monthly)n.append(button('Потребности и массовое обучение',()=>monthlyNeedsPanel(host,id),'primary'));
  if(d.snapshot?.state==='frozen')n.append(el('p','Закрытая версия · '+d.snapshot.closed_on+' · '+d.snapshot.reason+'. Факты, цели и итоговые значения сохранены на дату закрытия.','lc81-notice'));
  if(d.snapshot?.state==='legacy_unfrozen')n.append(el('p','Старая архивная версия без сохранённого среза. Значения пересчитаны на текущую дату; это не подтверждённая история закрытия.','lc81-notice'));
  if(d.snapshot?.correction){const c=d.snapshot.correction;n.append(el('p','Архивная корректировка · зарегистрирована '+c.registered_at.slice(0,16).replace('T',' ')+' UTC · '+c.reason+' · ячеек: '+c.changed_cells+'. Допуски и цели относятся к исходному закрытому снимку.','lc81-notice'));if(c.previous_matrix_id)n.append(button('Открыть предыдущую архивную версию',()=>matrix(host,c.previous_matrix_id)))}
  if(d.monthly&&d.snapshot?.state==='frozen'&&d.snapshot.closed_on!==d.target_on)n.append(el('p','Снимок сохранён '+d.snapshot.closed_on+', а не на последний день периода. Не использовать как точное состояние на конец месяца.','lc81-notice'));
  const v=d.view;
  if(v){const group=select('matrix_shift','Смена',[['','Все смены и сотрудники'],...v.shifts.map(s=>[s.id,s.name+' · '+s.count])]),person=select('matrix_person','Сотрудник',[['','Все сотрудники'],...v.people.map(p=>[p.id,p.name])]);
   group.querySelector('select').value=v.shift_id??'';person.querySelector('select').value=v.person_id??'';
   const apply=()=>{const s=group.querySelector('select').value,p=person.querySelector('select').value;return matrix(host,id,{...(s?{shift_id:s}:{}),...(p?{person_id:p}:{})})};
   n.append(panel('Разрез исходной матрицы',el('p',v.membership_basis==='frozen'?'Смены на дату сохранённого закрытия '+v.membership_on:v.membership_basis==='current'?'Смены по текущим кадровым данным на '+v.membership_on:'Исторический состав смен не сохранён. Доступен индивидуальный разрез.'),group,person,button('Показать выбранный разрез',apply,'primary'),...(v.filtered?[button('Вернуть полный лист',()=>matrix(host,id))]:[]),el('p','Строк '+d.roster.length+' из '+v.total_people+(v.unclassified?' · без доступной классификации по смене: '+v.unclassified:'')+(v.filtered?' · итоги пересчитаны только для выбранных строк.':''),'muted')));
  }
  const headings=['№','ФИО','Должность',...d.columns.map(c=>c.title+(c.revision_no?' · ред. '+c.revision_no:'')),d.base_on+' · исходный',d.day+' · факт',d.target_on+' · цель','Потребности сотрудника'];
  const detail=el('div'),total=(s,k)=>s[k+'Count']?s[k]:'—';
  function cellDetail(r,c,x){
   if(!discard())return;
   const box=panel(r.name+' · '+c.title,el('p','Срез: '+(x.base??'—')+' · Факт: '+(x.actual??'—')+' · Целевой уровень: '+(x.target_level??'—')+' · Известная потребность: '+(x.need??'—')),el('p',x.reason||'Сопоставимая оценка'),el('p','Допуск: '+(x.admission||'Нет доступного решения')));
   if(x.applicability==='exclude')box.append(el('p','Сохранённый исходный балл: '+(x.source_base??'—')+' · Подтверждённый факт вне расчёта: '+(x.source_actual??'—'),'muted'));
   if(x.fact){box.append(el('p','Основание оценки: '+(x.fact.date||'—')+(x.fact.evaluator?' · '+x.fact.evaluator:'')),button('Открыть оценку',()=>openLinked(detail,{type:'assessment',id:x.fact.id})));if(x.fact.revision_id)box.append(button('СОП оценки',()=>openLinked(detail,{type:'sop',id:x.fact.revision_id})))}
   else box.append(el('p','Подробное основание оценки не раскрывается или отсутствует.','muted'));
   box.append(panel(d.snapshot?.state==='frozen'?'Связанное обучение на дату закрытия':'Доступные открытые назначения обучения',x.training.length?table(['Срок','Состояние','Действие'],x.training.map(t=>[t.due_on,state[t.state]||t.state,button('Открыть назначение',()=>assignment(detail,t.id))])):empty()),button('Закрыть ячейку',()=>detail.replaceChildren()));
   setContent(detail,box);
  }
  const lines=d.roster.map((r,i)=>[i+1,r.can_card?button(r.name+(r.instructor?' · И':'') ,()=>card(detail,r.person_id)):el('span',r.name+(r.instructor?' · И':''),r.instructor?'lc9-matrix-instructor':''),r.position,...d.cells[i].map((x,j)=>{const label=x.applicability==='exclude'?'Н/П':(x.actual??'—')+(x.target_level!==null?' / '+x.target_level:'')+(x.applicability==='conflict'?' ⚠':''),cell=button(label,()=>cellDetail(r,d.columns[j],x),'lc81-matrix-cell lc9-matrix-value');if(x.actual!==null)cell.dataset.level=String(x.actual);cell.title='Факт / цель · '+(x.reason||'')+' · '+x.admission;cell.setAttribute('aria-label',r.name+' · '+d.columns[j].title+' · факт '+(x.actual??'нет')+' · цель '+(x.target_level??'нет'));return cell}),...['base','actual','target','need'].map(k=>total(d.byPerson[i],k))]);
  const footer=[['Состояние · '+d.base_on,'base'],['Фактическое состояние · '+d.day,'actual'],['Целевое состояние · '+d.target_on,'target'],['Потребности процесса','need']];
  for(const [label,k] of footer)lines.push(['',label,'',...d.bySkill.map(x=>total(x,k)),...['base','actual','target','need'].map(v=>v===k?total(d.totals,k):'')]);
  const sheet=table(headings,lines,{wide:true});sheet.classList.add('lc9-full-matrix');sheet.dataset.matrixSheet='full';
  if(d.monthly){appendExports(n,d);if(d.slice_export_token)n.append(button('Скачать выбранный разрез XLSX',()=>downloadForm('matrix_slice',{id:d.id,person_id:d.view.person_id,shift_id:d.view.shift_id,token:d.slice_export_token})))}
  if(d.monthly){
   const shift=d.view?.shift_id?d.view.shifts.find(s=>s.id===d.view.shift_id)?.name:d.shift||null;
   const scopeLabel=[d.view?.person_id?'Индивидуальный разрез':null,shift].filter(Boolean).join(' · ')||'Все строки сохранённого состава';
   corporateMatrixStyle(sheet,d);
   n.append(corporateMatrixHeader(d,scopeLabel));
  }
  n.append(el('p','И — инструктор. В ячейке факт / целевой уровень; нажмите для основания. Итоги — суммы числовых значений, не число допущенных.','muted'),sheet);
  if(d.monthly)n.append(bindMatrixAxes(sheet,d),corporateMatrixLegend(d));
  n.append(el('p',(d.monthly?'':Object.entries(d.levels).map(([k,v])=>k+' — '+v).join(' · ')+' · ')+'Цели без факта: '+d.totals.unknown+' · Н/П: '+(d.totals.excluded??0)+' · Конфликтов применимости: '+(d.totals.applicabilityConflicts??0),'muted'));
  if(d.can_develop){
   n.append(groups('Поставить персональную цель по ячейке',[pick('person_id','Сотрудник',d.roster.map(r=>[r.person_id,r.name])),pick('skill_id','Навык',d.columns.map(c=>[c.skill_id,c.title])),pick('target_level','Цель',Object.entries(d.levels)),dt('due_on','Срок',d.target_on)],'Создать план и цель',async f=>{
    await api('development/from-matrix',{matrix_id:d.id,matrix_rev:d.rev,person_id:value(f,'person_id'),skill_id:value(f,'skill_id'),target_level:Number(value(f,'target_level')),due_on:value(f,'due_on')});note('Персональная цель создана');await render()
   }));
  }
  if(d.can_revise)n.append(button('Настроить · создать новую версию матрицы',()=>matrixEditor(host,d),'primary'));
  if(d.can_retire)n.append(groups('Закрыть матрицу',[input('reason','Причина')],'Закрыть',async f=>{await api('matrix/retire',{id:d.id,expected_revision:d.rev,reason:value(f,'reason')});note('Матрица закрыта');await render()}));
  if(!d.monthly){appendExports(n,d);if(d.slice_export_token)n.append(button('Скачать выбранный разрез XLSX',()=>downloadForm('matrix_slice',{id:d.id,person_id:d.view.person_id,shift_id:d.view.shift_id,token:d.slice_export_token})))}n.append(detail,assistant({type:'matrix',id}));setContent(host,n);
 }
 async function generalMatrix(host){
  if(!discard())return;
  const d=await api('matrix/overview-options'),n=panel('Общая матрица всех навыков'),out=el('div'),detail=el('div');
  const unit=select('unit_id','Подразделение',[...(d.all?[['','Все подразделения']]:[]),...opts(d.units)]);unit.querySelector('select').value=d.default_unit;
  const fields={unit_id:unit,profession_id:optional('profession_id','Профессия',opts(d.professions)),shift_id:optional('shift_id','Смена',opts(d.shifts)),category_id:optional('category_id','Категория',opts(d.categories)),workplace_id:optional('workplace_id','Рабочее место',opts(d.workplaces)),q:input('q','Поиск сотрудника','search',false)};
  const gaps=check('gaps','Только сотрудники с выявленными разрывами'),transpose=check('transpose','Навыки строками');
  let pp=0,sp=0,historySerial=0;
  const labels={none:'Нет оценки',not_observed:'Не наблюдалось',not_applicable:'Неприменимо',expired:'Срок истёк'};
  const assessmentLabel=(state,level)=>state==='rated'?String(level):state==='expired'?String(level)+' · '+labels.expired:labels[state]||'—';
  async function history(person,skill,offset=0){
   if(!discard())return;const serial=++historySerial;
   const d=await api('matrix/history?'+new URLSearchParams({person_id:person.id,skill_id:skill.id,offset:String(offset)}));
   if(serial!==historySerial)return;
   const nested=el('div'),n=panel('История оценок навыка',el('p',d.person+' · '+d.skill+' · срез '+d.day),el('p','Только разрешённые подтверждённые записи; предыдущие оценки не заменяют последнюю.','muted'),d.items.length?table(['Дата','Результат','Действительна до','Оценщик','Состояние записи','Действия'],d.items.map(r=>[r.assessed_on,assessmentLabel(r.state,r.level),r.valid_until,r.evaluator,r.latest?'Последняя':'История',button('Открыть оценку',()=>openLinked(nested,{type:'assessment',id:r.id}))])):empty());
   if(offset)n.append(button('Предыдущие 50',()=>history(person,skill,Math.max(0,offset-50))));
   if(d.next!==null)n.append(button('Следующие 50',()=>history(person,skill,d.next)));
   n.append(nested);setContent(detail,n);
  }
  async function draw(){
   historySerial++;detail.replaceChildren();
   const request={...Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.querySelector('input,select').value])),gaps:gaps.querySelector('input').checked,person_page:pp,skill_page:sp};
   const x=await api('matrix/overview',request);pp=x.person_page;sp=x.skill_page;
   const cell=(i,j)=>{
    const z=x.cells[i][j];if(z.restricted)return el('span','Недоступно','muted');
    const label=assessmentLabel(z.assessment_state,z.actual)+(z.target===null?'':' / '+z.target),v=z.assessment_id?button(label,()=>history(x.people[i],x.skills[j])):el('span',label);
    v.classList.add('lc81-overview-cell');if(z.gap)v.classList.add('lc81-gap');if(z.assessment_state==='rated')v.dataset.level=String(z.actual);v.dataset.assessmentState=z.assessment_state;
    v.title=z.reason+(z.admission?' · '+z.admission:'');return v;
   };
   const person=p=>p.can_card?button(p.name,()=>card(detail,p.id)):p.name;
   const trans=transpose.querySelector('input').checked,headers=trans?['Навык',...x.people.map(p=>p.name)]:['Сотрудник',...x.skills.map(s=>s.name)],lines=trans?x.skills.map((s,j)=>[s.name,...x.people.map((p,i)=>cell(i,j))]):x.people.map((p,i)=>[person(p),...x.skills.map((s,j)=>cell(i,j))]);
   const pageButtons=el('div',undefined,'row');
   const prevP=button('← Сотрудники',()=>{pp--;return draw()}),nextP=button('Сотрудники →',()=>{pp++;return draw()}),prevS=button('← Навыки',()=>{sp--;return draw()}),nextS=button('Навыки →',()=>{sp++;return draw()});
   prevP.disabled=pp===0;nextP.disabled=(pp+1)*40>=x.person_count;prevS.disabled=sp===0;nextS.disabled=(sp+1)*20>=x.skill_count;
   pageButtons.append(prevP,nextP,prevS,nextS);
   out.replaceChildren(el('p','Срез '+x.day+' · доступно сотрудников: '+x.person_count+' · навыков: '+x.skill_count+' · факт / цель. Не оценено ≠ 0.','muted'),x.people.length&&x.skills.length?table(headers,lines,{wide:true}):empty(),pageButtons);
  }
  n.append(el('p','Фактические уровни и действующие требования из единой базы. Ограниченные источники не считаются нулями. Допуск проверяется отдельно.'),...Object.values(fields),gaps,transpose,button('Обновить матрицу',async()=>{if(discard()){pp=sp=0;detail.replaceChildren();await draw()}},'primary'),out,detail);
  setContent(host,n);await draw();
 }
 async function professionProfiles(host){
  if(!discard())return;const o=await api('matrix/profile-options'),n=panel('Профили компетенций профессий'),out=el('div');
  const profession=pick('profile_profession','Профессия',opts(o.professions)),scale=pick('profile_scale','Корпоративная шкала 1–4',opts(o.scales));
  const next=new Date(Date.parse(o.day+'T00:00:00Z')+86400000).toISOString().slice(0,10),effective=dt('profile_effective','Действует с',next);
  n.append(el('p','Профиль использует действующий реестр требований. При изменении прежний период закрывается предыдущим днём. Для изменения существующего требования выберите дату не раньше завтра.'),profession,scale,effective,button('Открыть профиль',async()=>{
   if(!discard())return;
   const read=()=>({profession_id:profession.querySelector('select').value,scale_id:scale.querySelector('select').value,effective:effective.querySelector('input').value});
   const query=read(),d=await api('matrix/profile?'+new URLSearchParams(query)),grid=el('div'),search=input('profile_search','Поиск навыка','search',false),bulk=optional('profile_bulk','Уровень для видимых навыков',Object.entries(o.levels)),entries=new Map(d.items.map(x=>[x.id,{level:x.level,criticality:x.criticality,dirty:false}]));
   const shown=()=>d.items.filter(x=>[x.name,x.category].join(' ').toLocaleLowerCase('ru-RU').includes(search.querySelector('input').value.trim().toLocaleLowerCase('ru-RU')));
   let holder;
   function draw(){
    const groups=new Map();for(const x of shown()){if(!groups.has(x.category))groups.set(x.category,[]);groups.get(x.category).push(x)}
    grid.replaceChildren(...[...groups].map(([category,items])=>panel(category,table(['Навык','Целевой уровень','Критичность','Прежнее требование'],items.map(x=>{
     const v=entries.get(x.id),level=optional('level_'+x.id,'Уровень',Object.entries(o.levels)),critical=select('critical_'+x.id,'Критичность',Object.entries(criticalityNames));
     level.querySelector('select').value=v.level??'';critical.querySelector('select').value=v.criticality;
     for(const f of [level,critical]){f.querySelector('select').disabled=!x.editable;f.querySelector('select').addEventListener('change',()=>{v.level=level.querySelector('select').value?Number(level.querySelector('select').value):null;v.criticality=critical.querySelector('select').value;v.dirty=true;holder.dataset.profileDirty='1'})}
     return [x.name,level,critical,x.level===null?'Нет':x.level+' · с '+x.valid_from+(x.scale_id!==d.scale_id?' · другая шкала':'')];
    })))));
   }
   holder=form([search,...(d.can_edit?[bulk,button('Применить уровень к видимым',()=>{const v=bulk.querySelector('select').value;if(!confirm('Применить уровень ко всем видимым редактируемым навыкам?'))return;for(const x of shown().filter(x=>x.editable)){const z=entries.get(x.id);z.level=v?Number(v):null;z.dirty=true}holder.dataset.profileDirty='1';draw()})]:[]),grid], 'Сохранить профиль',async()=>{
    if(JSON.stringify(query)!==JSON.stringify(read()))throw Error('Параметры изменились, откройте профиль заново');
    const selected=d.items.filter(x=>entries.get(x.id).dirty).map(x=>{const v=entries.get(x.id);return {skill_id:x.id,level:v.level,criticality:v.criticality,expected_id:x.expected_id,expected_rev:x.expected_rev}});
    if(!selected.length)throw Error('Нет изменений требований');if(selected.length>150)throw Error('Сохраните не более 150 навыков за раз');
    if(!confirm('Сохранить изменения '+selected.length+' навыков с сохранением прежних периодов?'))return;
    const r=await api('matrix/profile',{...query,entries:selected});delete holder.dataset.profileDirty;holder.lcResetForm?.();note('Сохранено событий требований: '+r.changed);await render();
   });
   // The form's normal dirty guard is augmented by edits to its paged/grouped
   // inputs; filtering never discards draft values.
   const wasDirty=holder.lcIsDirty?.bind(holder);holder.lcIsDirty=()=>holder.dataset.profileDirty==='1'||!!wasDirty?.();
   if(!d.can_edit)holder.querySelector('button[type=submit],button:not([type])')?.setAttribute('disabled','');
   search.querySelector('input').addEventListener('input',draw);out.replaceChildren(holder);draw();holder.lcResetForm?.();
  },'primary'),out);
  setContent(host,n);
 }
 function matrices(items,user){
  const host=el('div'),n=panel('Матрицы компетенций');
  if(user.person_id&&user.permissions.includes('matrix.read'))n.append(button('Мои месячные матрицы',()=>scopedMatrixPanel(host),'primary'));
  if(user.permissions.includes('org.read'))n.append(el('p','Основной конструктор: месячные листы подразделений, шаблоны, подбор компетенций, проверка и версии.','muted'),button('Месячные периоды матриц',()=>matrixPeriodsPanel(host),'primary'));
  if(user.person_id&&user.permissions.includes('matrix.create'))n.append(panel('Разовые матрицы вне месячного цикла',el('p','Сохранены для отдельных задач. Их перечень можно перенести в месячный лист через инструменты конструктора.','muted'),button('Создать матрицу',()=>matrixEditor(host))));
  if(['skill.read','requirement.read','assessment.read','assessment.detail'].every(k=>user.permissions.includes(k)))n.append(button('Общая матрица всех навыков',()=>generalMatrix(host)));
  if(user.permissions.includes('requirement.read'))n.append(button('Профили профессий',()=>professionProfiles(host)));
  const legacy=items.filter(r=>!r.code.startsWith('LC9M:'));
  n.append(panel('Матрицы вне месячного цикла',legacy.length?table(['Код','Название','Версия','Срез','Цель','Сотрудников','Навыков','Состояние','Действия'],legacy.map(r=>[r.code,r.title,r.version_no,r.base_on,r.target_on,r.people,r.skills,state[r.state]||r.state,r.can_detail?button('Открыть матрицу',()=>matrix(host,r.id)):'Только чтение'])):empty()),host);return n;
 }
 async function card(host,id,initialTab='overview'){
  if(!discard())return;
  const d=await api('person/card?id='+encodeURIComponent(id)),n=panel('Карточка сотрудника · '+d.person.display_name,el('p',[d.person.employee_code,d.person.unit,d.person.position,d.person.shift?'Смена: '+d.person.shift:null,...(d.person.roles||[])].filter(Boolean).join(' · ')));
  const tabs=el('div',undefined,'lc81-card-tabs row'),body=el('div'),search=input('person_records_search','Поиск связанных записей','search',false),quick=el('div',undefined,'row'),quickHost=el('div');
  function organisation(){
   const o=d.organisation;if(!o)return null;
   const box=panel('Рабочие назначения'),sub=el('div');
   if(o.regime)box.append(el('p',({shift:'Сменный график',day_5_2:'График 5/2 · без смены',unconfirmed:'Режим работы не подтверждён'})[o.regime]||'—'));
   const learning=links=>{const cell=el('div');for(const t of links)cell.append(el('p',t.code+' · '+t.title+' · v'+t.version_no+(t.due_on?' · срок '+t.due_on:'')),button('Открыть обучение',()=>assignment(sub,t.assignment_id)));return cell.childElementCount?cell:'—'};
   box.append(o.workplaces.length?table(['Рабочее место','Подразделение','Работаю','Обучаюсь'],o.workplaces.map(w=>[w.code+' · '+w.name,w.unit_name,w.working?'Да':'—',learning(w.studying)])):el('p','Нет подтверждённых рабочих мест или доступных назначений обучения.','muted'));
   if(o.unresolved_training.length)box.append(el('p','У этих назначений не подтверждено рабочее место. Закрепление не создаётся автоматически.','muted'),learning(o.unresolved_training));
   box.append(sub);return box;
  }
  const groups=[
   ['overview','Обзор',[]],
   ['matrix','Матрицы',['matrix.read']],
   ['training','Обучение',['training.read']],
   ['assessment','Оценки и допуски',['assessment.read','authorization.read']],
   ['mentoring','Аудиты и самооценки',['audit.read','self.read']],
   ['effect','Эффективность TWI',[]],
   ['library','СОП и ФРВ',['sop.read_history','frv.read','sop.evaluation.read','sop.familiarization']],
   ['plans','Планы и мероприятия',['development.read','task.read','calendar.read','roi.read']],
   ['roles','Назначения и роли',['employment.read','role_assignment.read']]
  ];
  const sectionFor=g=>d.sections.filter(s=>g[2].includes(s.action));
  const enabled=g=>g[0]==='overview'||g[0]==='matrix'&&Array.isArray(d.own_competences)||g[0]==='effect'&&d.can_twi_report||sectionFor(g).length>0;
  let active=groups.some(g=>g[0]===initialTab&&enabled(g))?initialTab:'overview';
  const reg=el('div');
  if(d.can_journal)quick.append(button('Журнал инструктажей сотрудника',async()=>{if(discard())quickHost.replaceChildren(await registerPanel('journal',id))}));
  if(d.familiarization_total)quick.append(button('Все ознакомления сотрудника · '+d.familiarization_total,()=>openFamiliarization(quickHost,{kind:'visible',person_id:id})));
  if(d.can_retraining)quick.append(button('Переобучение и развитие',async()=>{if(discard())quickHost.replaceChildren(await registerPanel('retraining',id))}));
  if(d.can_create_training)quick.append(button('Назначить обучение',()=>discard()&&assignmentEditor(quickHost,null,null,id),'primary'));
  if(d.can_self_plans)quick.append(button('Самооценки TWI',()=>selfPlansPanel(quickHost,id)));
  if(d.can_plan)quick.append(button('План сотрудника',async()=>{if(discard())quickHost.replaceChildren(await personCalendar('plan',id))}));
  if(d.can_calendar)quick.append(button('Календарь сотрудника',async()=>{if(discard())quickHost.replaceChildren(await personCalendar('calendar',id))}));
  if(d.can_twi_report)quick.append(button('Метрики сотрудника',()=>choose('effect')));
  function records(s,query){
   const details=panel(s.title),items=s.items.filter(r=>!query||Object.values(r).filter(v=>typeof v==='string'||typeof v==='number').join(' ').toLocaleLowerCase('ru-RU').includes(query));
   const labels={unit:'Подразделение',profession:'Профессия',position:'Должность',shift:'Смена',code:'Код',title:'Название',due_on:'Срок',state:'Состояние',start_on:'Начало',month:'Месяц',version_no:'Версия',role:'Роль',kind:'Вид',issued_on:'Выдан',valid_until:'Срок действия',order_on:'Дата приказа',valid_from:'Начало',valid_to:'Окончание',operation_name:'Операция',mentor_name:'Инструктор',sop_label:'Редакция СОП',assigned_on:'Дата назначения',confirmed_on:'Ознакомлен',revoked_at:'Отозвано',observed_at:'Дата наблюдения',category:'Категория',adaptation:'Адаптация',safety:'ОТ',internship:'Стажировка',base_on:'Срез',target_on:'Цель',evaluated_on:'Дата оценки',assessed_on:'Дата оценки',result_note:'Результат',people:'Сотрудников',skills:'Навыков'};
   const keys=Object.keys(labels).filter(k=>items.some(r=>Object.hasOwn(r,k))),sub=el('div');
   // Document states are not training/qualification states.
   const documentStates={draft:'Черновик',review:'На согласовании',approved:'Согласован',effective:'Действует',superseded:'Заменён',withdrawn:'Выведен',final:'Завершено',archived:'Архив'};
   const stateText=v=>['sop.read_history','frv.read'].includes(s.action)?documentStates[v]||v:state[v]||v;
   const rows=items.map(r=>[...keys.map(k=>k==='state'?stateText(r[k]):r[k]),s.action==='employment.read'&&r.can_transfer?button('Изменить назначение',()=>employmentEditor(sub,r.id)):s.action==='training.read'?(function(){const b=el('div',undefined,'row');if(r.can_detail)b.append(button('Открыть обучение',()=>assignment(sub,r.id)));if(r.can_sop)b.append(button('СОП обучения',()=>openLinked(sub,{type:'sop',id:r.sop_revision_id})));return b.childElementCount?b:'Только чтение'})():s.action==='sop.familiarization'?button('Открыть ознакомления',()=>openFamiliarization(sub,{kind:'visible',person_id:id,revision_id:r.revision_id})):s.action==='sop.read_history'?button('Открыть СОП',()=>openLinked(sub,{type:'sop',id:r.revision_id})):s.action==='frv.read'?button('Открыть ФРВ',()=>openLinked(sub,{type:'frv',id:r.id})):s.action==='matrix.read'&&r.can_detail?button('Открыть матрицу',()=>matrix(sub,r.id)):s.action==='authorization.read'?button('Открыть запись',()=>openRecord(sub,s.action.split('.')[0],r.id)):s.action==='development.read'&&r.can_detail?button('Открыть план',()=>developmentCard(sub,r.id)):s.action==='audit.read'&&r.can_detail?button('Открыть аудит',()=>qualityCard(sub,'audit',r.id)):s.action==='self.read'&&r.can_detail?button('Открыть самооценку',()=>qualityCard(sub,'self',r.id)):s.action==='task.read'&&r.can_detail?button('Открыть мероприятие',()=>taskCard(sub,r.id)):s.action==='assessment.read'&&r.can_detail?button('Открыть оценку',()=>assessmentCard(sub,r.id)):s.action==='sop.evaluation.read'?button('Открыть оценку СОП',()=>sopEvaluationCard(sub,r.kind,r.id)):s.action==='calendar.read'&&r.can_detail?button('Открыть плановое событие',()=>openLinked(sub,{type:'schedule',id:r.id})):s.action==='roi.read'&&r.can_detail?button('Открыть эффект',()=>openLinked(sub,{type:'roi',id:r.id})):'']);
   details.append(items.length?table([...keys.map(k=>labels[k]),'Действия'],rows):empty(),sub);return details;
  }
  function draw(){
   const query=search.querySelector('input').value.trim().toLocaleLowerCase('ru-RU'),group=groups.find(g=>g[0]===active);
   if(active==='effect'){body.replaceChildren(twiReport({person_id:id,day:d.day}));return}
   if(active==='overview'&&!query){
    const overview=el('div',undefined,'lc81-grid');for(const g of groups.filter(g=>g[0]!=='overview'&&enabled(g))){const count=sectionFor(g).reduce((n,s)=>n+s.items.length,0);overview.append(panel(g[1],el('p',g[0]==='effect'?'Отчёт по выбранному сотруднику':'Доступных записей: '+count),button('Открыть',()=>choose(g[0]))))}
    const org=organisation();body.replaceChildren(...(org?[org,overview]:[overview]));return;
   }
   const ss=active==='overview'?d.sections:sectionFor(group);
   body.replaceChildren(...(ss.length?ss.map(s=>records(s,query)):[empty()]));
   if(active==='matrix'&&Array.isArray(d.own_competences)){
    const nested=el('div'),items=d.own_competences.filter(x=>!query||x.skill.toLocaleLowerCase('ru-RU').includes(query));
    const native=items.some(x=>Object.hasOwn(x,'next_step'));
    const fact=x=>[x.skill,x.actual??'—',x.target??'—',x.state,x.assessed_on,x.assessment_id?button('Открыть оценку',()=>assessmentCard(nested,x.assessment_id)):'—'];
    const next=x=>{
     const cell=el('div');cell.append(el('p',x.next_step||'—'));
     for(const t of x.training||[])cell.append(el('p',(t.approved?'Назначено':'Ожидает согласования')+' · срок '+t.due_on+' · цель '+t.target),button('Открыть обучение',()=>assignment(nested,t.id)));
     return cell;
    };
    body.prepend(panel('Мои компетенции',el('p',native?'Факт и цель показаны отдельно. Развитие не изменяет зарегистрированный допуск.':'Только личные уровни и действующие требования моей профессии.','muted'),items.length?table(['Навык / СОП','Факт','Цель','Состояние','Дата','Основание',...(native?['Источник цели','Допуск','Следующий шаг']:[])],items.map(x=>[...fact(x),...(native?[x.target_source??'—',x.admission??'—',next(x)]:[])])):empty(),nested));
   }
  }
  function choose(key){
   if(!discard()||!groups.some(g=>g[0]===key&&enabled(g)))return;
   active=key;for(const b of tabs.querySelectorAll('button')){b.classList.toggle('active',b.dataset.tab===key);b.setAttribute('aria-pressed',String(b.dataset.tab===key))}
   search.hidden=key==='effect';draw();
  }
  for(const g of groups.filter(enabled)){const b=button(g[1],()=>choose(g[0]),'lc81-card-tab');b.dataset.tab=g[0];b.setAttribute('aria-pressed',String(g[0]===active));b.classList.toggle('active',g[0]===active);tabs.append(b)}
  search.querySelector('input').addEventListener('input',()=>{if(!body.querySelector('[data-lc-work-form]'))draw()});
  n.append(quick,quickHost,tabs,search,body,reg,assistant({type:'person',id}));draw();setContent(host,n);
 }
 function mentor(kind,items,info){
  if(kind!=='authorization')throw Error('Реестр выведен из эксплуатации');
  const host=el('div'),n=panel('Полномочия по операциям'),status=r=>r.revoked_at?'Отозван':r.valid_now?'Действует':'Не действует на текущую дату';
  n.append(items.length?table(['Сотрудник','Операция','Основание','С','По','Состояние','Действия'],items.map(r=>[
   r.person_name,r.operation_name,({external:'Внешнее подтверждение',registered_documents:'Историческое основание',unconfirmed:'Не подтверждено'})[r.basis_kind]||'—',r.valid_from,r.valid_to,
   status(r),r.can_revoke?button('Отозвать',()=>{if(!discard())return;host.replaceChildren(panel('Отзыв полномочия',form([input('reason','Основание отзыва')],'Подтвердить отзыв',async f=>{await api('mentor/change',{kind,command:'revoke',id:r.id,expected_revision:r.rev,fields:{reason:value(f,'reason')}});note('Отзыв зарегистрирован');await render()})))}):'Только чтение'])):empty());
  if(info){
   const pick=(k,l,arr)=>select(k,l,[['','Выберите'],...arr]),optionalDate=(k,l)=>input(k,l,'date',false);
   n.append(button('Подтвердить полномочие инструктора',()=>{
    if(!discard())return;
    const controls=[pick('person_id','Инструктор',opts(info.external_people||[],'display_name')),pick('operation_id','Операция',info.operations.map(r=>[r.id,r.code+' · '+r.name])),dt('valid_from','Действует с',info.day),optionalDate('valid_to','Действует до'),input('external_basis','Внешнее основание (ссылка / реквизиты / подтверждение)')];
    host.replaceChildren(panel('Право обучать операции',el('p','Фиксируется подтверждённое вне портала основание. Запись не выдаёт системных прав.','muted'),form(controls,'Подтвердить полномочие',async f=>{
     await api('mentor/change',{kind,command:'register',id:null,expected_revision:0,fields:{person_id:value(f,'person_id'),operation_id:value(f,'operation_id'),valid_from:value(f,'valid_from'),valid_to:value(f,'valid_to')||null,external_basis:value(f,'external_basis')}});note('Полномочие зарегистрировано');await render();
    })));
   },'primary'));
  }
  n.append(host);return n;
 }
 const fill=(field,val)=>{field.querySelector('input,select').value=val??'';return field};
 const pick=(k,l,items,val='',required=true)=>{const field=select(k,l,[['','Выберите'],...items]);field.querySelector('select').required=required;return fill(field,val)};
 const num=(k,l,min,max,val,step=1)=>{const field=number(k,l,min,max,val);field.querySelector('input').step=String(step);return field};
 const taskStates={open:'Открыто',in_progress:'В работе',implemented:'Ожидает проверки',verified:'Эффект подтверждён',ineffective:'Эффект не подтверждён',cancelled:'Отменено'},taskKinds={corrective:'Корректирующее мероприятие',instructor_training:'Переобучение инструктора',trainee_training:'Повторное обучение',development:'Индивидуальное развитие'};
 async function developmentEditor(host,initial=null){
  if(!discard())return;const d=await api('development/options');
  setContent(host,panel('Новый план развития',form([pick('person_id','Сотрудник',opts(initial?d.people.filter(p=>p.id===initial.person_id):d.people),initial?.person_id||''),fill(input('title','Цель плана'),initial?.title),dt('start_on','Начало',d.day),dt('due_on','Срок','')],'Создать план',async f=>{
   await api('development/create',Object.fromEntries(['person_id','title','start_on','due_on'].map(k=>[k,value(f,k)])));note('План создан');await render();
  })));
 }
 async function developmentCard(host,id){
  if(!discard())return;const d=await api('development/detail?id='+encodeURIComponent(id)),sub=el('div');
  const command=(c,get)=>async f=>{await api('development/change',{id:d.id,expected_revision:d.rev,command:c,fields:get(f)});note('Изменения сохранены');await render()};
  const n=panel(d.title+' · '+(d.person_name||''),el('p',d.start_on+' — '+d.due_on+' · '+(state[d.state]||d.state)));
  n.append(table(['Цель','Навык','Факт','Целевой уровень','Срок','Состояние','Действия'],d.goals.map(g=>{
   const actions=el('div');if(g.state==='open'){
    if(d.can_task)actions.append(button('Создать мероприятие',()=>taskEditor(sub,{kind:'development_goal',id:g.id,criterion_id:null})));
    if(d.can_close_goal){
     if(!g.skill_id||g.reached)actions.append(button('Завершить',()=>setContent(sub,panel('Фактический результат цели',form([input('reason','Результат / основание')],'Подтвердить',command('goal.finish',f=>({goal_id:g.id,goal_rev:g.rev,reason:value(f,'reason')})))))));
     actions.append(button('Отменить',()=>setContent(sub,panel('Отмена цели',form([input('reason','Основание')],'Отменить',command('goal.cancel',f=>({goal_id:g.id,goal_rev:g.rev,reason:value(f,'reason')})))))));
    }
   }
   return [g.title,g.skill,g.actual,g.target_level,g.due_on,g.state==='open'?'Открыта':state[g.state]||g.state,actions];
  })));
  if(d.can_goal){
   const skill=pick('skill_id','Навык (необязательно)',opts(d.skills),'',false),scale=pick('target','Шкала и уровень',d.scales.flatMap(s=>s.levels.map(l=>[s.id+'/'+l.value,s.name+' · '+l.value+' — '+l.label])),'',false);
   n.append(groups('Добавить цель',[input('title','Название цели'),skill,scale,dt('due_on','Срок',d.due_on)],'Добавить цель',command('goal.create',f=>{
    const skill_id=value(f,'skill_id')||null,t=value(f,'target');if(!!skill_id!==!!t)throw Error('Выберите навык и уровень либо оставьте оба поля пустыми');const [scale_id,level]=t?t.split('/'):[null,null];
    return {title:value(f,'title'),skill_id,scale_id,target_level:level===null?null:Number(level),due_on:value(f,'due_on')};
   })));
  }
  if(d.can_close){
   if(d.goals.length&&!d.goals.some(g=>g.state==='open'))n.append(groups('Завершить план',[input('reason','Результат')],'Завершить',command('finish',f=>({reason:value(f,'reason')}))));
   n.append(groups('Отменить план',[input('reason','Основание')],'Отменить',command('cancel',f=>({reason:value(f,'reason')}))));
  }
  n.append(sub);n.append(assistant({type:'development',id}));setContent(host,n);
 }
 async function bankEditor(host,previous=null){
  if(!discard())return;const d=await api('bank/options'),blocks=previous?.blocks||d.template,groupsHost=el('div'),entries=[];
  let key=0;
  for(const block of blocks){
   const section=el('fieldset'),list=el('div'),items=[],seen=new Set(block.questions.map(q=>q.id));let serial=0;
   function add(q=null){
    if(items.length>=300)throw Error('Не более 300 вопросов на блок');
    let id=q?.id;if(!id){do{id=block.id+'-extra-'+(++serial)}while(seen.has(id));seen.add(id)}
    const field='question_'+(++key),row=el('div'),entry={id,field,row};
    row.append(fill(input(field,'Вопрос'),q?.text),button('Удалить вопрос',()=>{items.splice(items.indexOf(entry),1);row.remove()}));items.push(entry);list.append(row)
   }
   block.questions.forEach(add);section.append(el('legend',block.title),list,button('Добавить вопрос',()=>add()));entries.push({block,items});groupsHost.append(section);
  }
  const profession=pick('profession_id','Профессия (пусто — общий банк)',opts(d.professions),previous?.profession_id||'',false);
  if(previous)profession.querySelector('select').disabled=true;
  setContent(host,panel(previous?'Актуализация банка вопросов':'Первичная редакция банка',el('p','Существующие номера и текст проверяются исходной методикой. Для ежегодной актуализации требуется изменение или добавление не менее 10% вопросов каждого блока.'),
   form([profession,dt('reviewed_on','Дата актуализации',d.day),input('note','Основание'),groupsHost],'Сохранить редакцию',async f=>{
    await api('bank/save',{profession_id:previous?previous.profession_id:value(f,'profession_id')||null,reviewed_on:value(f,'reviewed_on'),previous_id:previous?.id??null,note:value(f,'note'),blocks:entries.map(({block,items})=>({id:block.id,title:block.title,questions:items.map((q,i)=>({id:q.id,number:i+1,text:value(f,q.field)}))}))});note('Редакция банка сохранена');await render()
   })));
 }
 async function bankCard(host,id){
  if(!discard())return;const d=await api('bank/detail?id='+encodeURIComponent(id)),n=panel(d.profession+' · банк v'+d.version_no,el('p',d.reviewed_on+' · '+d.note));
  if(d.changes.length)n.append(table(['Блок','Прежних вопросов','Изменено','Требуется','Статус'],d.changes.map(x=>[x.title,x.previous,x.changed,x.required,x.ok?'Выполнено':'Не выполнено'])));
  for(const b of d.blocks){const det=el('details');det.append(el('summary',b.title+' · '+b.questions.length),table(['№','Вопрос'],b.questions.map(q=>[q.number,q.text])));n.append(det)}
  if(d.can_revise)n.append(button('Создать новую редакцию',()=>bankEditor(host,d),'primary'));
  appendExports(n,d);setContent(host,n);
 }
 const auditDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('.'):v??'—';
 function auditLessonCard(l){
  const n=panel('Объект аудита',el('p',l?.label||'Уточните занятие'),el('p','Инструктор: '+(l?.instructor||'ФИО недоступно')),el('p','Операция: '+(l?.operation||'—')),el('p','СОП: '+(l?.sop?[l.sop.code,l.sop.title,'ред. '+l.sop.version_no].join(' · '):'—')));
  n.dataset.auditLesson=l?.id||'';n.dataset.auditLessonState=l?.state||'needs_lesson';if(l?.session_id)n.dataset.auditSession=l.session_id;if(l?.sop)n.dataset.auditSopRevision=l.sop.revision_id;
  return n;
 }
 async function plannedAuditListPanel(host){
  if(!discard())return;
  const d=await api('quality/planned-audits'),n=panel((d.lc9?'Аудит первого уровня':'Аудит 1-го уровня')+' · Запланировано',el('p','Запланированные наблюдения не являются зарегистрированными аудитами.','muted'));
  if(!d.items.length)n.append(empty());
  else n.append(table(['Срок','Источник',...(d.lc9?['Занятие TWI']:[]),'Ответственный','Действие'],d.items.map(r=>[d.lc9?auditDate(r.date):r.date,r.title,...(d.lc9?[r.lesson?.label||'Уточните занятие']:[]),r.owner,r.can_conduct?button('Провести аудит',()=>plannedAuditEditor(host,{schedule_id:r.id,workplace_id:null,back:()=>plannedAuditListPanel(host)}),'primary'):button('Открыть план',()=>openLinked(host,{type:'schedule',id:r.id}))])));
  if(d.more)n.append(el('p','Показаны первые 100 доступных планов; остальные доступны в календаре.','muted'));
  setContent(host,n);
 }
 async function plannedAuditEditor(host,context){
  if(!discard())return;
  const query=new URLSearchParams({id:context.schedule_id,...(context.workplace_id?{workplace_id:context.workplace_id}:{})}),d=await api('quality/planned-audit?'+query),n=panel(d.lc9?'Аудит первого уровня':'Аудит 1-го уровня',...(context.queueOwnsBack?[]:[button('← Назад к плану',()=>{if(d.lc9&&n.querySelector('[data-lc9-audit-pending="1"]')&&!discard())return;return context.back()})]),el('p',d.lc9?'Ответственный за аудит: '+(d.plan.owner||'—'):d.plan.title+' · '+d.plan.owner+' · срок '+d.plan.date));
  if(context.expectedSource){const e=context.expectedSource;if(d.plan.rev!==e.rev||(d.lesson?.id??null)!==e.lesson_id||(d.lesson?.session_id??null)!==e.session_id)throw Error('Назначение или занятие изменилось. Вернитесь к списку.')}
  if(d.lc9)n.append(el('p','Срок аудита: '+auditDate(d.plan.date)));
  if(d.lc9)n.append(auditLessonCard(d.lesson));
  if(!d.method||!d.assignment){const message=d.lc9?(d.lesson?.state==='needs_lesson'?'Уточните занятие в карточке назначения.':d.lesson?.state==='planned'?'Занятие ещё не проведено.':'Проведение недоступно: требуется утверждённая методика и факт именно закреплённого занятия TWI.'):'Проведение пока недоступно: нужна утверждённая методика и зарегистрированный фактический этап инструктажа.';n.append(el('p',message+' План остаётся открытым.','lc81-notice'));setContent(host,n);return}
  const a=d.assignment,m=d.method,prior=d.draft?.audit,progress=el('p'),review=el('div'),groups=new Map(),session=d.lc9?null:pick('session_id','Фактический этап',a.sessions.map(s=>[s.id,s.stage_code+' · '+s.held_at]),prior?.session_id||''),observed=dt('observed_on','Дата наблюдения',prior?.observed_on||d.day),responses=[];
  const feedback=d.lc9?el('label','Общий вывод тренера','field'):fill(input('feedback','Обратная связь по результатам'),prior?.feedback||'');
  const feedbackText=d.lc9?el('textarea'):feedback.querySelector('input');let autoConclusion=null;
  if(d.lc9){feedbackText.name='feedback';feedbackText.rows=5;feedbackText.maxLength=2000;feedbackText.required=true;feedbackText.value=prior?.feedback||'';feedback.append(feedbackText);}
  const names={1:d.lc9?'Выполнено':'Да',0:d.lc9?'Не выполнено':'Нет',not_observed:'Не наблюдалось',not_applicable:'Не применимо'},sections=[],reviewActions=el('div'),legacyExclusions=prior?.responses?.some(r=>['not_observed','not_applicable'].includes(r?.value));
  const reviewShell=el('section');reviewShell.dataset.lc9AuditReview='1';if(d.lc9){review.tabIndex=-1;progress.setAttribute('role','status')}
  if(d.lc9){feedback.hidden=true;feedback.classList.add('audit-conclusion-field');reviewShell.append(review,feedback,reviewActions);}
  for(const [i,q] of m.criteria.entries()){
   if(!groups.has(q.section)){const det=el('details');det.open=groups.size===0;det.append(el('summary',q.section));groups.set(q.section,det);sections.push(det)}
   const block=el('fieldset'),legend=el('legend',q.position+'. '+q.question);block.dataset.lc95AuditQuestion=String(i+1);block.append(legend);
   const options=el('div',undefined,'row'),previous=prior?.responses?.[i]?.value??null,excluded=v=>v==='not_observed'||v==='not_applicable';
   const radio=(k,label)=>{
    const l=el('label'),r=el('input');r.type='radio';r.name='answer_'+i;r.value=k;r.checked=previous!==null&&String(previous)===k;l.style.padding='10px';l.append(r,el('span',label));return l;
   };
   options.append(radio('1',names[1]),radio('0',names[0]));block.append(options);
   let syncLegacy=()=>{};
   if(!d.lc9){
    const exceptions=el('div'),choices=el('div',undefined,'row'),toggle=el('button','Исключение');
    exceptions.dataset.lc95AuditExclusions='1';exceptions.id='lc95-exclusions-'+d.plan.id+'-'+i;
    toggle.type='button';toggle.setAttribute('aria-controls',exceptions.id);options.append(toggle);
    choices.append(radio('not_observed',names.not_observed),radio('not_applicable',names.not_applicable));exceptions.append(choices);block.append(exceptions);
    const show=open=>{exceptions.hidden=!open;toggle.setAttribute('aria-expanded',String(open))};
    let previousValue=previous;show(excluded(previous));
    toggle.addEventListener('click',()=>{show(exceptions.hidden);if(!exceptions.hidden)choices.querySelector('input:checked')?.focus()});
    const tip=el('p',q.recommendation||'Уточните отклонение и следующий шаг.','muted');block.append(tip);
    syncLegacy=r=>{tip.hidden=r.value!==0;if(excluded(r.value)&&r.value!==previousValue)show(true);else if(!excluded(r.value)&&r.value!==null&&r.value!==previousValue)show(false);previousValue=r.value};
   }
   const previousNote=prior?.responses?.[i]?.note||'';
   let sync=syncLegacy;
   if(d.lc9){
    // Retain a note already present in an older draft, but do not require or show per-criterion inputs.
    const preserved=el('input');preserved.type='hidden';preserved.name='note_'+i;preserved.value=previousNote;block.append(preserved);
   }else{
    const comment=fill(input('note_'+i,'Комментарий (необязательно)','text',false),previousNote),commentTitle=comment.firstChild;
    sync=r=>{
     commentTitle.textContent=excluded(r.value)?'Причина исключения (обязательно)':r.value===0?'Замечание (обязательно)':'Комментарий (необязательно)';
     comment.querySelector('input').required=r.value!==null&&r.value!==1;syncLegacy(r);
    };block.append(comment);
   }
   groups.get(q.section).append(block);responses.push({block,sync});
  }
  for(const det of sections)det.addEventListener('toggle',()=>{if(det.open&&window.matchMedia('(max-width: 700px)').matches)for(const other of sections)if(other!==det)other.open=false});
  let rev=d.draft_revision,requestId=crypto.randomUUID(),lastReview=null,pending=null,uncertainAttempts=0,locked=[];
  const audit=f=>({assignment_id:a.id,assignment_rev:a.rev,method_id:m.id,session_id:d.lc9?d.lesson.session_id:value(f,'session_id')||null,observed_on:value(f,'observed_on')||null,responses:m.criteria.map((q,i)=>{const x=f.elements.namedItem('answer_'+i).value;return {criterion_id:q.id,value:x===''?null:x==='0'||x==='1'?Number(x):x,note:value(f,'note_'+i)}}),feedback:value(f,'feedback')});
  const envelope=(f,b)=>({schedule_id:d.plan.id,expected_revision:d.plan.rev,workplace_id:context.workplace_id??null,expected_draft_revision:rev,audit:audit(f),...b});
  // R5A-02: freeze the exact reviewed submission (including both revisions
  // and receipt key) before sending. No automatic retry or second result.
  const unlock=()=>{for(const [control,disabled] of locked)control.disabled=disabled;locked=[];pending=null;uncertainAttempts=0;delete f.dataset.lc9AuditPending};
  const submitAudit=async packet=>{
   if(!d.lc9){await api('quality/planned-audit/submit',packet);f.lcResetForm?.();note('Аудит принят сервером, план завершён');await (context.onSaved||context.back)();return}
   const retry=!!pending;
   if(!retry){
    pending=structuredClone(packet);f.dataset.lc9AuditPending='1';
    locked=[...f.querySelectorAll('input,select,textarea,button')].map(control=>[control,control.disabled]);
    for(const [control] of locked)control.disabled=true;
   }
   let result;
   try{
    result=await api('quality/planned-audit/submit',pending);
    if(result?.id!==pending.schedule_id||result.state!=='done'||!result.audit_id)throw Error('Сервер не подтвердил регистрацию аудита');
   }catch(e){
    if(e.name==='AbortError'||e.status===401||(!retry&&e.status&&e.status<500)){unlock();throw e}
    uncertainAttempts++;
    const message='Не удалось подтвердить результат отправки. Возможно, аудит уже сохранён на сервере. Отметки сохранены в открытой форме; повтор отправит тот же запрос без создания второго аудита.';
    const status=el('div',undefined,'lc81-notice');status.dataset.lc9AuditUncertain=String(uncertainAttempts);status.setAttribute('role','status');status.append(el('p',message));
    if(e.status&&e.status<500)status.append(el('p','Сервер отклонил повтор: '+e.message+'. Не создавайте новую запись, пока не проверите исходный план.'));
    status.append(button('Повторить отправку',()=>submitAudit(pending),'primary'));review.replaceChildren(status);
    note('Результат регистрации аудита не подтверждён. Повторите отправку в этой форме.',true);status.scrollIntoView({block:'nearest'});return;
   }
   unlock();f.lcResetForm?.();note(result.duplicate?'Аудит уже сохранён, повторная запись не создана':'Аудит принят сервером, план завершён');await (context.onSaved||context.back)();
  };
  const reviewStamp=x=>JSON.stringify(d.lc9?{...x,feedback:undefined}:x);
  const reviewFeedbackStatus=el('p',undefined,'lc81-notice');reviewFeedbackStatus.setAttribute('role','status');reviewFeedbackStatus.hidden=true;
  const f=form([...(d.lc9?[]:[el('p',a.label)]),...(d.lc9?[el('p','Наблюдайте за занятием молча: не задавайте вопросов и не подсказывайте. Если критерий не удалось проверить, оставьте его без отметки, сохраните черновик и дополните наблюдение. Инструктору эта форма не отправляется.','lc81-notice'),...(legacyExclusions?[el('p','В старом черновике были исключения: они остались без оценки. Проверьте эти критерии, прежде чем завершить аудит.','lc81-notice')]:[])]:[]),...(session?[session]:[]),observed,progress,...sections,...(d.lc9?[reviewShell]:[feedback,review])],d.lc9?'Проверить наблюдения':'Проверить и завершить',async f=>{
   if(pending)return;
   const x=audit(f),missing=x.responses.flatMap((r,i)=>r.value===null||!d.lc9&&r.value!==1&&!r.note.trim()?[i]:[]);
   review.replaceChildren();reviewActions.replaceChildren();review.classList.remove('ux-issues');reviewShell.classList.remove('audit-review-card');reviewFeedbackStatus.hidden=true;reviewFeedbackStatus.textContent='';
   if(!x.session_id||!x.observed_on||(!d.lc9&&!x.feedback.trim())||missing.length){
    review.append(el('p',(d.lc9?'Проверьте занятие и дату. Остались без отметки критерии: ':'Проверьте фактический этап, дату, обратную связь и неотвеченные вопросы / основания: ')+missing.map(i=>i+1).join(', '),'lc81-notice'));
    const issues=d.lc9?el('ul'):review;
    if(d.lc9){
     review.classList.add('ux-issues');review.dataset.missingCount=String(missing.length);
     review.prepend(el('h3','Проверка наблюдений'));
     if(!x.session_id&&session)review.append(button('К занятию',()=>session.querySelector('select').focus()));
     if(!x.observed_on)review.append(button('К дате наблюдения',()=>observed.querySelector('input').focus()));
    }
    for(const i of missing){
     const link=button((d.lc9?'К критерию ':'К вопросу ')+(i+1),()=>{const block=responses[i].block;block.closest('details').open=true;block.scrollIntoView({block:'center'});const checked=block.querySelector('input[type=radio]:checked');if(!d.lc9&&checked&&checked.value!=='1')block.querySelector('input[name^=note_]').focus();else block.querySelector('input[type=radio]').focus({preventScroll:true})});
     if(d.lc9){const li=el('li');li.append(link);issues.append(li)}else issues.append(link);
    }
    if(d.lc9)review.append(issues);review.scrollIntoView({block:'nearest'});if(d.lc9)review.focus({preventScroll:true});return;
   }
   lastReview=reviewStamp(x);
   const deviations=x.responses.flatMap((r,i)=>r.value===0?[[i+1,m.criteria[i].question,m.criteria[i].recommendation]]:[]),count=x.responses.filter(r=>r.value===1).length;
   if(d.lc9){
    const guidance=deviations.length?el('ul',undefined,'audit-recommendations'):el('p','Невыполненных критериев нет. Дополнительные рекомендации по этому наблюдению не требуются.');
    for(const [i,criterion,advice] of deviations){const item=el('li');item.append(el('strong',i+'. '+criterion),el('p',advice));guidance.append(item);}
    reviewShell.classList.add('audit-review-card');
    review.append(el('h3','Рекомендации по развитию инструктора'),el('p','Выполнено: '+count+' из '+m.criteria.length+' · Не выполнено: '+deviations.length),guidance);
    const suggested=auditDevelopmentConclusion(deviations,m.criteria.length),setSuggested=()=>{
     autoConclusion=suggested;feedbackText.value=suggested;feedbackText.dispatchEvent(new Event('input',{bubbles:true}));
    };
    if(!feedbackText.value.trim()||feedbackText.value===autoConclusion)setSuggested();
    feedback.hidden=false;
    if(feedbackText.value!==suggested)reviewActions.append(button('Заменить вывод автотекстом',setSuggested));
   }else review.append(panel('Проверка перед регистрацией',el('p',names[1]+': '+count+' · '+names[0]+': '+deviations.length+' · Не наблюдалось: '+x.responses.filter(r=>r.value==='not_observed').length+' · Не применимо: '+x.responses.filter(r=>r.value==='not_applicable').length),table(['№','Ответ','Замечание / основание'],x.responses.map((r,i)=>[i+1,names[r.value],r.note]))));
   (d.lc9?reviewActions:review).append(el('p','После подтверждения сервер сохранит аудит и завершит именно этот план. Факт компетенции и допуск не изменятся.'),...(d.lc9?[reviewFeedbackStatus]:[]),button('Подтвердить регистрацию',async()=>{
    if(lastReview!==reviewStamp(audit(f)))throw Error((d.lc9?'Отметки изменились.':'Ответы изменились.')+' Повторите проверку.');
    if(d.lc9&&!value(f,'feedback').trim()){reviewFeedbackStatus.hidden=false;reviewFeedbackStatus.textContent='Запишите вывод тренера и дальнейшие действия.';feedbackText.focus();return}
    await submitAudit(envelope(f,{request_id:requestId}));
   },'primary'));review.scrollIntoView({block:'nearest'});
  });
  f.noValidate=true;
  if(d.lc9){const fieldChanges=f.lcIsDirty;f.lcIsDirty=()=>!!pending||fieldChanges()}
  const update=()=>{const x=audit(f),answered=x.responses.filter(r=>r.value!==null).length,observed=x.responses.filter(r=>r.value===1||r.value===0),yes=observed.filter(r=>r.value===1).length;progress.textContent='Заполнено '+answered+' из '+m.criteria.length+' · Наблюдалось '+observed.length+' · Балл '+(observed.length?(100*yes/observed.length).toFixed(1)+'%':'не определён');x.responses.forEach((r,i)=>responses[i].sync(r))};
  f.addEventListener('input',e=>{if(pending)return;requestId=crypto.randomUUID();if(d.lc9&&e.target.name==='feedback'){reviewFeedbackStatus.hidden=true;reviewFeedbackStatus.textContent='';return}lastReview=null;review.replaceChildren();reviewActions.replaceChildren();if(d.lc9){feedback.hidden=true;review.classList.remove('ux-issues');delete review.dataset.missingCount;reviewShell.classList.remove('audit-review-card')}update()});
  const save=button('Сохранить черновик',async()=>{if(pending)return;const r=await api('quality/planned-audit/draft',envelope(f,{}));rev=r.rev;f.lcResetForm?.();note('Черновик сохранён на сервере. План не завершён.')});
  const bar=el('div',undefined,'row');bar.dataset.lc9AuditActions='1';if(!d.lc9){bar.style.position='sticky';bar.style.bottom='0';bar.style.zIndex='2'}bar.append(save,f.lastElementChild);f.append(bar);
  if(d.stale_draft)n.append(el('p','Сохранённый черновик относится к изменённому источнику. Начните повторную проверку; прежние ответы не подставлены автоматически.','lc81-notice'));
  n.append(f);update();setContent(host,n);
 }
 const selfState={assigned:'Назначена',draft:'Черновик',submitted:'Отправлена',reviewed:'Обратная связь дана',returned:'Возвращена',cancelled:'Отменена'};
 const selfRoleLabel=r=>r==='internal_trainer'?'Внутренний тренер':'Инструктор';
 async function selfAssign(host,person=null){
  if(!discard())return;
  const d=await api('quality/self-plan-options'),n=panel('Назначить самооценку TWI'),sub=el('div'),choices=d.choices.filter(x=>!person||x.person_id===person);
  if(!d.method||!choices.length){n.append(el('p','Нет доступных адресатов или действующей формы приложения 14.'));setContent(host,n);return}
  const choice=pick('choice','Сотрудник и рабочая роль',choices.map((x,i)=>[String(i),x.label]));
  n.append(choice,button('Выбрать',()=>{
   if(!discard())return;
   const c=choices[Number(choice.querySelector('select').value)];if(!c||choice.querySelector('select').value==='')throw Error('Выберите адресата');
   const reviewer=pick('reviewer','Независимый проверяющий',[['none','Нет независимого проверяющего'],...c.reviewers.map(r=>[r.id,r.name])],c.default_reviewer||'none');
   sub.replaceChildren(form([el('p',c.unit+' · 16 критериев · развитие, не сертификация'),reviewer,dt('due_on','Срок',d.day)],'Назначить',async f=>{
    if(choices[Number(choice.querySelector('select').value)]!==c)throw Error('Адресат изменился. Повторите выбор.');
    const reviewer_id=value(f,'reviewer');if(!reviewer_id)throw Error('Выберите проверяющего или явно укажите его отсутствие');
    const r=await api('quality/self-plan/create',{person_id:c.person_id,role:c.role,reviewer_id:reviewer_id==='none'?null:reviewer_id,due_on:value(f,'due_on')});f.lcResetForm?.();note('Самооценка назначена');await selfPlanEditor(host,r.id);
   }));
  }),sub);setContent(host,n);
 }
 async function selfPlansPanel(host,person=null){
  if(!discard())return;const d=await api('quality/self-plans'+(person?'?person_id='+encodeURIComponent(person):'')),n=panel('Самооценки TWI',el('p','Приложение 14 · 16 критериев · развитие, без итогового балла.'));
  if(d.can_assign)n.append(button('Назначить',()=>selfAssign(host,person),'primary'));
  n.append(d.items.length?table(['Сотрудник','Роль','Подразделение','Срок','Проверяющий','Состояние','Действие'],d.items.map(r=>[r.person,selfRoleLabel(r.role),r.unit,r.due_on,r.reviewer||'Не назначен проверяющий',(r.overdue?'Просрочена · ':'')+(selfState[r.state]||r.state),button('Открыть',()=>selfPlanEditor(host,r.id,()=>selfPlansPanel(host,person)))])):empty());setContent(host,n);
 }
 async function selfPlanEditor(host,id,back=()=>selfPlansPanel(host)){
  if(!discard())return;const d=await api('quality/self-plan?id='+encodeURIComponent(id)),n=panel('Самооценка TWI',button('← Назад',back),el('p',d.person+' · '+selfRoleLabel(d.role)+' · '+d.unit+' · срок '+d.due_on),el('p','Для развития · '+(selfState[d.state]||d.state)+' · попытка '+d.attempt_no+' · '+(d.reviewer||'Не назначен проверяющий')));
  if(d.history.length)n.append(panel('История отправленных листов',table(['Попытка','Отправлена','Обратная связь','Действие'],d.history.map(x=>[x.attempt_no,x.submitted_at,x.feedback||'—',button('Открыть лист',()=>qualityCard(host,'self',x.fact_id))]))));
  if(d.result){const r=d.result;n.append(table(['№','Критерий','Уровень','Комментарий'],r.questions.map(q=>[q.position,q.question,q.value==='unassessed'?r.unassessed_label:r.levels[q.value]||'—',q.note])));if(r.review_feedback)n.append(el('p','Обратная связь: '+r.review_feedback));if(r.can_task)n.append(button('Открыть лист и связанные мероприятия',()=>qualityCard(host,'self',r.id)));
   if(d.can_review)n.append(form([input('feedback','Обратная связь / причина возврата'),pick('command','Решение',[['review','Дать обратную связь'],['return','Вернуть на доработку']],'review')],'Подтвердить',async f=>{await api('quality/self-plan/review',{id,expected_revision:d.rev,command:value(f,'command'),feedback:value(f,'feedback')});f.lcResetForm?.();note('Решение сохранено отдельно от ответов');await selfPlanEditor(host,id,back)}));
  }
  if(d.can_set_reviewer&&d.reviewer_options.length)n.append(groups('Назначить другого проверяющего',[pick('reviewer_id','Внутренний тренер',d.reviewer_options.map(x=>[x.id,x.name])),input('reason','Основание')],'Подтвердить назначение',async f=>{await api('quality/self-plan/reviewer',{id,expected_revision:d.rev,reviewer_id:value(f,'reviewer_id'),reason:value(f,'reason')});f.lcResetForm?.();note('Проверяющий изменён');await selfPlanEditor(host,id,back)}));
  if(d.can_answer&&d.method){
   const m=d.method,prior=d.draft||[],blocks=[],progress=el('p'),review=el('div'),labels=['Основы TWI','Инструктаж','Анализ операций и СОП','Рабочие отношения и планирование'];let rev=d.rev,requestId=crypto.randomUUID();
   progress.setAttribute('role','status');
   const group=i=>i<4?0:i===4?1:i<10?2:3;
   const sections=labels.map((s,i)=>{const x=el('details');x.open=i===0;x.append(el('summary',s));return x});
   for(const [i,q] of m.criteria.entries()){
    const b=el('fieldset');b.dataset.lc95SelfQuestion=String(i+1);b.append(el('legend',q.position+'. '+q.question));const row=el('div',undefined,'row');
    for(const [k,l] of [...Object.entries(m.levels),['unassessed',m.unassessed_label]]){const label=el('label'),r=el('input');r.type='radio';r.name='self_answer_'+i;r.value=k;r.checked=String(prior[i]?.value??'')===k;label.style.padding='10px';label.append(r,el('span',k==='unassessed'?l:k+' · '+l));row.append(label)}
    b.append(row,fill(input('self_note_'+i,'Комментарий / пример','text',false),prior[i]?.note||''));sections[group(i)].append(b);blocks.push(b);
   }
   for(const s of sections)s.addEventListener('toggle',()=>{if(s.open&&matchMedia('(max-width: 720px)').matches)for(const other of sections)if(other!==s)other.open=false});
   const responses=f=>m.criteria.map((q,i)=>{const v=f.elements.namedItem('self_answer_'+i).value;return {criterion_id:q.id,value:v==='unassessed'?v:v?Number(v):null,note:value(f,'self_note_'+i)}});
   const f=form([progress,...sections,review],'Проверить и отправить',async f=>{
    const x=responses(f),missing=x.flatMap((r,i)=>r.value===null?[i]:[]);review.replaceChildren(el('h3','Проверка перед отправкой'));
    if(missing.length){review.append(el('p','Не заполнено '+missing.length+' из 16'));for(const i of missing)review.append(button('К вопросу '+(i+1),()=>{blocks[i].closest('details').open=true;blocks[i].scrollIntoView({block:'center'});blocks[i].querySelector('input').focus()}));return}
    const overview=el('div');for(const [title,values] of [['Что уже получается',[3]],['Что хочу развить',[1,2]],['Что пока не оценил',['unassessed']]]){const rows=x.flatMap((r,i)=>values.includes(r.value)?[el('p',m.criteria[i].position+'. '+m.criteria[i].question+' · '+(r.value==='unassessed'?m.unassessed_label:m.levels[r.value]))]:[]);overview.append(panel(title,...(rows.length?rows:[el('p','Нет отмеченных критериев')])))}
    review.append(overview,button('Подтвердить отправку',async()=>{await api('quality/self-plan/submit',{id,expected_revision:rev,request_id:requestId,responses:x});f.lcResetForm?.();note('Самооценка отправлена. Ответы сохранены неизменяемо.');await selfPlanEditor(host,id,back)},'primary'));
   });f.noValidate=true;
   const update=()=>{const x=responses(f);progress.textContent='Заполнено '+x.filter(r=>r.value!==null).length+' из 16 · пока не могу оценить: '+x.filter(r=>r.value==='unassessed').length};
   f.addEventListener('input',()=>{review.replaceChildren();requestId=crypto.randomUUID();update()});
   const save=button('Сохранить черновик',async()=>{const r=await api('quality/self-plan/draft',{id,expected_revision:rev,responses:responses(f)});rev=r.rev;f.lcResetForm?.();note('Черновик сохранён на сервере. План не завершён.')});
   const bar=el('div',undefined,'row');bar.style.position='sticky';bar.style.bottom='0';bar.style.zIndex='2';bar.append(save,f.lastElementChild);f.append(bar);n.append(f);update();
  }else if(d.can_answer)n.append(el('p','Действующая форма изменилась. Отправка недоступна.'));
  if(d.can_reschedule)n.append(groups('Перенести назначение',[dt('due_on','Новая дата',d.due_on),input('reason','Основание переноса')],'Сохранить новую дату',async f=>{await api('calendar/change',{id,expected_revision:d.schedule_rev,command:'reschedule',fields:{due_on:value(f,'due_on'),reason:value(f,'reason')}});f.lcResetForm?.();note('Срок изменён, сохранённый черновик не потерян');await selfPlanEditor(host,id,back)}));
  if(d.moves?.length)n.append(panel('История переносов',table(['Было','Стало','Основание'],d.moves.map(x=>[x.from,x.to,x.reason]))));
  if(d.can_cancel)n.append(button('Отменить назначение',async()=>{if(!confirm('Отменить назначение? Отправленные попытки сохранятся.'))return;await api('calendar/change',{id,expected_revision:d.schedule_rev,command:'cancel',fields:{}});note('Назначение отменено');await selfPlanEditor(host,id,back)}));
  setContent(host,n);
 }
 async function qualityCard(host,kind,id){
  if(!discard())return;const d=await api('quality/detail?kind='+kind+'&id='+encodeURIComponent(id)),observation=kind==='audit'&&d.method==='TWI_L1_RC1'&&d.method_label==='Аудит первого уровня',sub=el('div'),n=panel(kind==='audit'?'Аудит · '+(d.mentor||''):'Самооценка · '+(d.person_name||''),el('p',(observation?'Дата наблюдения: '+auditDate(d.date):d.date)+' · v'+d.version+' · '+(kind==='audit'?(d.method_label||d.method)+' · '+d.operation:'Место: '+d.place)));
  if(kind==='audit'){
   if(d.lesson)n.append(auditLessonCard(d.lesson));
   n.append(el('p','Наблюдалось '+d.stats.observed+' / '+d.stats.expected+' · '+(observation?'Выполнено ':'Да ')+d.stats.yes+' · '+(observation?'Не выполнено ':'Нет ')+d.stats.no+' · Результат '+(d.stats.pct===null?'нет сопоставимого факта':d.stats.pct.toFixed(1)+'%')+' · '+(d.state==='void'?'Аннулирован':'Зарегистрирован')),table(['№','Раздел','Критерий',observation?'Отметка наблюдения':'Ответ','Комментарий',observation?'Рекомендация тренеру':'Рекомендация','Действие'],d.questions.map(q=>[q.position,q.section,q.question,(observation?{yes:'Выполнено',no:'Не выполнено'}[q.response]:null)||d.labels[q.response]||q.response,q.note,q.recommendation,d.can_task&&q.response==='no'?button(observation?'Назначить действие по развитию':'Создать мероприятие',()=>taskEditor(sub,{kind:'audit',id:d.id,criterion_id:q.id},observation?'Улучшить проведение обучения по критерию: '+q.question:'')):'—'])));if(d.summary){const conclusion=el('p',d.summary);conclusion.style.whiteSpace='pre-wrap';n.append(observation?panel('Общий вывод тренера',conclusion):conclusion);}
   if(d.can_void)n.append(groups('Аннулировать ошибочную запись',[input('reason','Основание')],'Аннулировать',async f=>{await api('quality/void',{id:d.id,expected_revision:d.rev,reason:value(f,'reason')});note('Запись аннулирована');await render()}));
   if(d.void_reason)n.append(el('p','Основание аннулирования: '+d.void_reason));
   if(d.related_tasks?.length)n.append(panel('Связанные мероприятия',table(['Мероприятие','Связь','Состояние',''],d.related_tasks.map(t=>[t.title,t.relation==='source'?'Исходное отклонение':'Повторная проверка',t.state_label,button('Открыть мероприятие',()=>openLinked(sub,{type:'task',id:t.id}))]))));
  }else n.append(table(['№','Раздел','Критерий','Уровень','Комментарий','Действие'],d.questions.map(q=>[q.position,q.section,q.question,q.value===null?'—':q.value==='unassessed'?d.unassessed_label:q.value+' · '+(d.levels[q.value]||'—'),q.note,d.can_task?button('Мероприятие',()=>taskEditor(sub,{kind:'self_eval',id:d.id,criterion_id:q.id})):'—'])),el('p',d.feedback||''));
  if(kind==='self'){if(d.review_feedback)n.append(el('p','Обратная связь: '+d.review_feedback));if(d.plan_id)n.append(button('К назначению',()=>selfPlanEditor(host,d.plan_id)))}
  n.append(sub);appendExports(n,d);n.append(assistant({type:kind,id}));setContent(host,n);
 }
 // A native select can clip a long server-issued option on a phone.
 // Keep the original value/options and show the selected authorized caption
 // as wrapping text. Do not query or infer any extra personnel attributes.
 function recipientCaption(field){
  const control=field.querySelector('select'),caption=el('small','','lc9-recipient-context');
  caption.dataset.recipientCaption=control.name;caption.setAttribute('aria-hidden','true');
  const sync=()=>{const option=control.selectedOptions[0],label=option?.value?option.textContent.trim():'';caption.textContent=label;caption.hidden=!label};
  control.addEventListener('change',sync);control.addEventListener('input',sync);
  field.append(caption);field.lcSyncRecipientCaption=sync;sync();return field;
 }
 const recipientPick=(...args)=>recipientCaption(pick(...args));
 async function taskEditor(host,source=null,suggestion=''){
  if(!discard())return;
  const d=await api('tasks/options',source),key=source?[source.kind,source.id,source.criterion_id??''].join(':'):'standalone';
  const restored=await recovery.load('task',key);
  let attempt=restored&&typeof restored.request_id==='string'&&JSON.stringify(restored.source)===JSON.stringify(source)?restored:null;
  if(!d.owners.length&&!attempt){setContent(host,panel('Мероприятие',el('p','Нет доступных исполнителей')));return}
  const status=el('p','Мероприятие ещё не зарегистрировано.','muted');status.setAttribute('role','status');
  const controls=[fill(input('title','Что необходимо выполнить'),suggestion?suggestion.slice(0,500):source?d.label.slice(0,500):''),recipientPick('owner_id','Ответственный',d.owners.map(x=>[x.id,x.label||x.name])),pick('kind','Вид',d.kinds,suggestion?'development':''),pick('priority','Приоритет',[['normal','Обычный'],['major','Значимый'],['critical','Критический']],'normal'),dt('due_on','Срок',d.day)];
  const reviewControls=el('details'),reviewer=recipientCaption(optional('reviewer_id','Проверяющий результата',[])),deadline=input('review_due_on','Срок проверки (необязательно)','date',false),instruction=input('review_instruction','Суть задачи','text',false),reviewStatus=el('p','Выберите исполнителя, затем проверяющего.','muted');
  const ownerSelect=controls[1].querySelector('select'),reviewSelect=reviewer.querySelector('select');reviewSelect.disabled=true;
  reviewControls.append(el('summary','Назначить отдельную приёмку результата'),el('p','Приёмка результата не заменяет проверку эффективности мероприятия.','muted'),reviewer,deadline,instruction,reviewStatus);
  let request=0;
  async function loadReviewers(){
   const i=++request,owner_id=ownerSelect.value,previous=reviewSelect.value;
   reviewSelect.disabled=true;reviewSelect.replaceChildren(new Option('— Не выбрано —',''));reviewer.lcSyncRecipientCaption();
   if(!owner_id){reviewStatus.textContent='Выберите исполнителя.';return}
   reviewStatus.textContent='Проверяю полномочия…';
   try{
    const options=await api('tasks/options',{source,owner_id});if(i!==request||attempt)return;
    for(const x of options.reviewers||[])reviewSelect.append(new Option(x.label||x.name,x.id));
    if((options.reviewers||[]).some(x=>x.id===previous))reviewSelect.value=previous;
    reviewer.lcSyncRecipientCaption();reviewSelect.disabled=false;reviewStatus.textContent=(options.reviewers||[]).length?'Выберите проверяющего.':'Нет доступных проверяющих с действующими полномочиями.';
   }catch(e){if(i===request)reviewStatus.textContent=e.message||'Не удалось проверить полномочия';}
  }
  if(d.can_result_review){
   reviewControls.addEventListener('toggle',()=>{if(reviewControls.open&&!attempt)loadReviewers()});
   ownerSelect.addEventListener('change',()=>{if(!attempt){request++;reviewSelect.replaceChildren(new Option('— Не выбрано —',''));reviewer.lcSyncRecipientCaption();reviewSelect.disabled=true;if(reviewControls.open)loadReviewers()}});
   reviewSelect.addEventListener('change',()=>{instruction.querySelector('input').required=!!reviewSelect.value});
  }
  const restoreFields=f=>{for(const k of ['title','owner_id','kind','priority','due_on']){
   const n=f.elements.namedItem(k);if(n.tagName==='SELECT'&&![...n.options].some(o=>o.value===attempt[k]))n.append(new Option('Ранее выбранное значение (проверяется сервером)',attempt[k]));n.value=attempt[k];
  }if(attempt.result_review){const q=attempt.result_review;reviewControls.open=true;reviewSelect.append(new Option('Ранее выбранный проверяющий',q.reviewer_id));reviewSelect.value=q.reviewer_id;deadline.querySelector('input').value=q.review_due_on||'';instruction.querySelector('input').value=q.instruction;}}
  const lock=(f,locked)=>{for(const n of f.querySelectorAll('input,select,textarea'))n.disabled=locked;f.querySelector('button.primary').textContent=locked?'Проверить, сохранилось ли':'Создать мероприятие'};
  const f=form([...controls,...(d.can_result_review?[reviewControls]:[]),status],'Создать мероприятие',async f=>{
   if(!attempt){
    const reviewer_id=d.can_result_review?reviewSelect.value:'';
    if(d.can_result_review&&reviewControls.open&&reviewSelect.disabled)throw Error('Сначала дождитесь проверки полномочий');
    if(d.can_result_review&&reviewControls.open&&!reviewer_id&&(value(f,'review_instruction').trim()||value(f,'review_due_on')))throw Error('Выберите проверяющего результата');
    if(reviewer_id&&!value(f,'review_instruction').trim())throw Error('Укажите суть задачи');
    attempt={request_id:crypto.randomUUID(),source,title:value(f,'title'),owner_id:value(f,'owner_id'),due_on:value(f,'due_on'),kind:value(f,'kind'),priority:value(f,'priority'),...(reviewer_id?{result_review:{reviewer_id,review_due_on:value(f,'review_due_on')||null,instruction:value(f,'review_instruction').trim()}}:{})};
   }
   const persisted=await recovery.save('task',key,attempt);
   lock(f,true);status.textContent='Проверяется регистрация мероприятия…'+(persisted?'':' Не закрывайте вкладку: сохранение попытки на устройстве недоступно.');
   let result;
   try{result=await api('tasks/create',attempt)}catch(e){
    if(!e.status||e.status>=500){status.textContent='Ответ не получен. Мероприятие могло быть зарегистрировано. Нажмите «Проверить, сохранилось ли» — будет проверена та же попытка, не создана новая.';note(status.textContent,true);return}
    if(e.status===429){status.textContent='Сервер занят. Повторите проверку той же попытки после разрешённого интервала.';throw e}
    // Definite validation/access errors are not an invitation to duplicate
    // an uncertain operation. Keep its identifier until explicit discard.
    status.textContent='Попытка не подтверждена: '+e.message+'. Сначала проверьте состояние в списке мероприятий.';throw e;
   }
   recovery.remove('task',key);attempt=null;f.lcResetForm?.();note(result.duplicate?'Сервер подтвердил ранее созданное мероприятие.':'Мероприятие зарегистрировано');await render()
  });
  const abandon=button('Отказаться от попытки',async()=>{
   if(!attempt||!confirm('Сначала проверьте список мероприятий. Отказ от попытки не удаляет ранее созданное мероприятие. Разрешить создание отдельной новой записи?'))return;
   recovery.remove('task',key);attempt=null;lock(f,false);if(d.can_result_review){reviewSelect.disabled=true;if(reviewControls.open)loadReviewers()}status.textContent='Можно создать отдельное мероприятие.';abandon.hidden=true;
  });
  if(attempt){restoreFields(f);controls[1].lcSyncRecipientCaption();reviewer.lcSyncRecipientCaption();lock(f,true);status.textContent='Есть незавершённая попытка из этой сессии. Проверьте, сохранилось ли мероприятие.'}
  else abandon.hidden=true;
  // The explicit abandon control is also available after an uncertain result.
  f.addEventListener('submit',()=>{abandon.hidden=false});
  setContent(host,panel('Новое мероприятие',el('p','Источник: '+d.label),f,abandon));
 }
 async function taskCard(host,id,focus=null){
  if(!discard())return;const d=await api('tasks/detail?id='+encodeURIComponent(id)),sub=el('div'),parties=el('div','','lc9-task-participants');
  parties.dataset.taskParticipants='';parties.append(...taskPartyLabels(d).map(s=>el('p',s)));
  const deadline=el('time',Object.hasOwn(d,'source_link')?d.due_on.split('-').reverse().join('.'):d.due_on);
  deadline.setAttribute('datetime',d.due_on);deadline.dataset.taskDue='';
  const caption=el('p',d.kind_label+' · '+d.state_label+' · срок ');caption.append(deadline);
  const n=panel(d.title,caption,parties,el('p','Источник: '+d.source));
  if(Object.hasOwn(d,'source_link')&&!d.result_review)n.append(panel('Что необходимо выполнить',el('p',d.title)));
  const checkedAt=v=>{
   if(!v.checked_at_local)return el('span','Дата проверки недоступна');
   const t=el('time',v.checked_at_local,'lc9-verification-time');t.setAttribute('datetime',v.checked_at);
   t.title=d.verification_time_zone?'Часовой пояс предприятия: '+d.verification_time_zone:'Часовой пояс предприятия не задан; показано UTC';
   return t;
  };
  if(d.sop_ref)n.append(button('Связанный СОП · '+d.sop_ref.label,()=>mountSopSheet(sub,{mode:'library',id:d.sop_ref.id},{el,button}),'lcux-doc-link'));
  if(d.remark_id)n.append(button('Открыть исходное замечание',()=>openLinked(sub,{type:'remark',id:d.remark_id})));
  if(d.source_link)n.append(button(d.source_link.type==='audit'?'Открыть исходный аудит':'Открыть исходную оценку СОП',()=>openLinked(sub,d.source_link)));
  const q=d.result_review;
  const after=async f=>{f?.lcResetForm?.();note('Изменения подтверждены');if(q&&focus?.onSaved)await focus.onSaved();else await render()};
  const command=(c,get)=>async f=>{await api('tasks/change',{id:d.id,expected_revision:d.rev,command:c,fields:get(f)});await after(f)};
  if(q){
   const b=panel('Суть задачи',el('p',q.instruction),el('p','Проверяющий: '+(q.reviewer||'Недоступно')),el('p','Срок проверки: '+(q.review_due_on||'Не назначен')),el('p','Приёмка: '+q.label));
   if(q.decision)b.append(el('p','Решение: '+q.decision));
   if(!q.reviewer_live&&!['accepted','cancelled'].includes(q.state))b.append(el('p','Проверяющий утратил действующие полномочия. Требуется переназначение.'));
   n.append(b);
   if(q.can_decide)n.append(button('Принять результат',command('review_accept',()=>({note:''})),'primary'),groups('Вернуть на доработку',[input('note','Что необходимо исправить')],'Вернуть на доработку',command('review_return',f=>({note:value(f,'note')}))));
   if(q.can_assign&&q.choices.length){const rd=input('review_due_on','Срок проверки (необязательно)','date',false);rd.querySelector('input').value=q.review_due_on||'';
    n.append(groups('Переназначить проверяющего',[recipientPick('reviewer_id','Проверяющий',q.choices.map(x=>[x.id,x.label||x.name])),rd,input('note','Основание')],'Сохранить назначение',command('review_assign',f=>({reviewer_id:value(f,'reviewer_id'),review_due_on:value(f,'review_due_on')||null,note:value(f,'note')}))));
   }
   const labels={assign:'Назначение',start:'Взято в работу',handoff:'Передано исполнителю',implement:'Передан результат',review_return:'Возвращено',review_accept:'Принято',review_assign:'Проверяющий изменён',cancel:'Отменено',verify:'Требуется повторная работа'};
   n.append(panel('История приёмки результата',table(['Дата','Действие','Проверяющий','Результат / основание'],q.history.map(h=>[h.at,labels[h.command]||h.command,h.reviewer||'—',h.note||'—']))));
  }
  if(d.result)n.append(el('p','Результат: '+d.result));
  if(d.followup)n.append(el('p',d.followup));
  if(d.followup_link){const l=d.followup_link;n.append(button('Открыть связанное обучение / план',()=>l.type==='assignment'?assignment(sub,l.id):developmentCard(sub,l.id)))}
  if(d.cap.link&&d.candidates.type){if(d.candidates.items.length)n.append(groups('Связать повторное обучение / план',[pick('id','Назначение / план',opts(d.candidates.items,'label'))],'Сохранить связь',command('link',f=>({type:d.candidates.type,id:value(f,'id')}))));else n.append(el('p','Сначала создайте соответствующее новое назначение обучения или план в рабочем разделе.'))}
  if(d.ownership?.length)n.append(panel('История передачи мероприятия',table(['Дата','Прежний исполнитель','Новый исполнитель','Кто передал','Основание'],d.ownership.map(h=>[h.at,h.previous||'Нет доступа к имени',h.owner||'Нет доступа к имени',h.actor||'Нет доступа к имени',h.reason]))));
  if(d.cap.handoff)n.append(groups('Передать другому исполнителю',[el('p','Срок, источник и история сохранятся. Новые права не выдаются; новый исполнитель получит уведомление.'),recipientPick('owner_id','Новый исполнитель',d.handoff.map(x=>[x.id,x.label||x.name])),input('reason','Основание передачи'),check('confirmed','Подтверждаю передачу открытого мероприятия')],'Подтвердить передачу',async f=>{
   if(!checked(f,'confirmed'))throw Error('Подтвердите передачу');
   await command('handoff',f=>({owner_id:value(f,'owner_id'),reason:value(f,'reason')}))(f);
  }));
  if(d.cap.start)n.append(button('Взять в работу',command('start',()=>({}))));
  if(d.cap.implement)n.append(groups(q?'Передача результата':'Выполнить своё мероприятие',[input('result',q?'Что выполнено':'Фактический результат')],q?'Передать на проверку':'Подтвердить выполнение',async f=>{await api('tasks/implement',{id:d.id,expected_revision:d.rev,result:value(f,'result')});if(q)await after(f);else{note('Факт выполнения подтверждён');await render()}}));
  if(d.cap.verify)n.append(groups('Независимая проверка эффекта',[pick('outcome','Результат проверки',[['effective','Эффект подтверждён'],['ineffective','Неэффективно'],['insufficient','Недостаточно данных']]),pick('audit_id','Последующий аудит',opts(d.evidence.audits,'label'),'',false),pick('assessment_id','Последующая практическая оценка',opts(d.evidence.practical,'label'),'',false),pick('sop_evaluation_id','Повторная корпоративная оценка СОП',opts((d.evidence.sop||[]).filter(x=>x.kind==='sop_evaluation'),'label'),'',false),pick('weighted_event_id','Повторный взвешенный чек-лист',opts((d.evidence.sop||[]).filter(x=>x.kind==='weighted_sop'),'label'),'',false),input('evidence','Обоснование и подтверждение')],'Зарегистрировать проверку',command('verify',f=>({outcome:value(f,'outcome'),audit_id:value(f,'audit_id')||null,assessment_id:value(f,'assessment_id')||null,sop_evaluation_id:value(f,'sop_evaluation_id')||null,weighted_event_id:value(f,'weighted_event_id')||null,evidence:value(f,'evidence')}))));
  if(d.cap.cancel)n.append(groups('Отменить мероприятие',[input('reason','Основание')],'Отменить',command('cancel',f=>({reason:value(f,'reason')}))));
  if(d.verification.length){
   const links=Object.hasOwn(d,'source_link'),outcomes={effective:'Эффект подтверждён',ineffective:'Неэффективно',insufficient:'Недостаточно данных'};
   n.append(table(['Дата проверки','Результат','Основание',...(links?['Повторное наблюдение']:[])],d.verification.map(v=>[checkedAt(v),links?(outcomes[v.outcome]||v.outcome):v.outcome,v.evidence_note,...(links?[v.evidence_link?button(v.evidence_link.type==='audit'?'Открыть повторный аудит':'Открыть повторную оценку СОП',()=>openLinked(sub,v.evidence_link)):'—']:[])])));
  }
  n.append(sub);n.append(assistant({type:'task',id}));setContent(host,n);
 }
 async function annualPanel(host,filter={year:'',person_id:'',unit_id:''}){
  if(!discard())return;
  const query=new URLSearchParams(Object.entries(filter).filter(([,v])=>v)),d=await api('quality/annual?'+query),n=panel('Годовой контроль L1',el('p','Три зачтённых аудита за календарный год для инструктора с подтверждённым внешним статусом. Показаны только записи с полным доступом к исходным фактам. Месячное планирование отдельно.'));
  const year=number('year','Календарный год',1900,Number(d.day.slice(0,4)),Number(d.filter.year)),unit=optional('unit_id','Подразделение',opts(d.units));
  unit.querySelector('select').value=d.filter.unit_id;
  n.append(year,unit,button('Применить фильтр',()=>annualPanel(host,{year:String(year.querySelector('input').value),unit_id:unit.querySelector('select').value,person_id:d.filter.person_id})));
  if(d.filter.person_id)n.append(button('Все доступные инструкторы',()=>annualPanel(host,{...d.filter,person_id:''})));
  if(d.can_export)n.append(button('Выгрузить годовой контроль XLSX',()=>downloadForm('annual_l1',d.filter)));
  if(d.people.length){const end=dt('valid_to','Окончание периода (включительно, необязательно)','');end.querySelector('input').required=false;
   n.append(groups('Подтвердить внешний статус инструктора',[el('p','Начало зачёта: '+d.day+'. Обратный зачёт не включён. Статус не выдаёт право обучать.'),select('person_id','Инструктор',opts(d.people)),end,input('basis','Внешнее основание (без загрузки документа)')],'Подтвердить',async f=>{
    await api('quality/instructor-status',{command:'confirm',person_id:value(f,'person_id'),valid_from:d.day,valid_to:value(f,'valid_to')||null,basis:value(f,'basis')});f.lcResetForm?.();note('Внешний статус зарегистрирован. Полномочия не изменены.');await annualPanel(host,d.filter);
   }));
  }
  if(!d.items.length)n.append(empty());
  for(const r of d.items){
   const b=panel(r.person,el('p',r.required===null?r.status:r.actual+' из '+r.required+' · осталось '+r.remaining+' · '+r.status),el('p','Повторные отчёты: '+r.duplicates+' · не зачтено: '+r.unlinked));
   b.append(table(['Рабочий период с','По','Подразделение'],r.periods.map(p=>[p.from,p.to,p.unit||'—'])));
   for(const c of r.confirmations){b.append(el('p',c.valid_from+' — '+(c.closed_on||c.valid_to||'без срока')+' · '+c.basis+' · '+(c.confirmed_by||'Подтвердивший недоступен')));
    if(c.closure_reason)b.append(el('p','Закрыто: '+c.closure_reason+' · '+(c.closed_by||'Ответственный недоступен')));
    if(c.can_close)b.append(groups('Закрыть период текущей датой (включительно)',[input('reason','Основание')],'Закрыть',async f=>{await api('quality/instructor-status',{command:'close',id:c.id,expected_revision:c.rev,reason:value(f,'reason')});f.lcResetForm?.();note('Период закрыт; история сохранена.');await annualPanel(host,d.filter)}));
   }
   if(r.observations.length){const nested=el('div');b.append(table(['Дата инструктажа','Дата наблюдения','Операция','Зачёт','Причина','Источник'],r.observations.map(x=>[x.date||'—',x.observed_at,x.operation||'—',x.result,x.reason||'—',button('Открыть аудит',()=>openLinked(nested,{type:'audit',id:x.id}))])),nested)}
   n.append(b);
  }
  setContent(host,n);
 }
 // The native task registry uses the same left-list/right-card geometry
 // as the accepted personal plan. Legacy contours retain their old table.
 function nativeTaskWorkspace(items,user){
  const n=panel('Задачи'),tabs=el('div',undefined,'lcux-tabs'),layout=el('div',undefined,'lcux-columns'),registry=el('div',undefined,'lcux-queue'),detail=el('section',undefined,'lcux-detail'),host=el('div');
  n.classList.add('lcux-plan','lc9-task-workspace');n.dataset.lc9TaskWorkspace='';
  let selected=null,filter='all';
  const reset=()=>{
   n.classList.remove('lcux-has-detail');host.replaceChildren(el('p',modes.find(x=>x[0]===filter)[2].length?'Выберите задачу':'Нет доступных записей','muted'));
   back.hidden=true;registry.querySelectorAll('tr[data-selected]').forEach(x=>x.removeAttribute('data-selected'));
   const old=selected;selected=null;
   if(old)Array.from(registry.querySelectorAll('button[data-task-record]')).find(x=>x.dataset.taskRecord===old)?.focus({preventScroll:true});
  };
  const back=button('← Назад к списку задач',()=>{if(discard())reset()},'lcux-quiet');back.hidden=true;
  const enter=(id=null)=>{
   if(!discard())return false;
   selected=id;registry.querySelectorAll('tr[data-selected]').forEach(x=>x.removeAttribute('data-selected'));
   if(id)Array.from(registry.querySelectorAll('button[data-task-record]')).find(x=>x.dataset.taskRecord===id)?.closest('tr')?.setAttribute('data-selected','');
   n.classList.add('lcux-has-detail');back.hidden=false;return true;
  };
  const canCreate=!!user.person_id&&user.permissions.includes('task.create');
  const modes=[['all','Все доступные',items],...(canCreate?[['mine','Поставленные мной',items.filter(r=>r.created_by_me)],['review','На проверке',items.filter(r=>r.review_for_me)]]:[])];
  const draw=()=>{
   const list=modes.find(x=>x[0]===filter)[2];
   registry.replaceChildren(list.length?table(['Мероприятие','Вид','Исполнитель','Срок','Состояние','Действия'],list.map(r=>{
    const action=r.can_detail?button('Открыть мероприятие',async()=>{if(enter(r.id))await taskCard(host,r.id)}):r.can_implement?button('Выполнить',()=>{
     if(!enter(r.id))return;setContent(host,panel(r.title,form([input('result','Фактический результат')],'Подтвердить выполнение',async f=>{await api('tasks/implement',{id:r.id,expected_revision:r.rev,result:value(f,'result')});note('Выполнение подтверждено');await render()})))
    }):null;
    if(action)action.dataset.taskRecord=r.id;
    return [r.title,taskKinds[r.kind],r.owner,r.due_on?.split('-').reverse().join('.')||'—',r.result_review_label||taskStates[r.state]||r.state,action||'—'];
   })):el('p','В этом списке нет задач','muted'));
  };
  for(const [key,label,list] of modes){
   const b=button(label+' · '+list.length,()=>{if(!discard())return;filter=key;reset();draw();for(const t of tabs.querySelectorAll('[data-task-filter]'))t.setAttribute('aria-pressed',String(t.dataset.taskFilter===key))},'lcux-tab');
   b.dataset.taskFilter=key;b.setAttribute('aria-pressed',String(key===filter));tabs.append(b);
  }
  if(canCreate)tabs.append(button('Поставить задачу',async()=>{if(enter())await taskEditor(host)},'primary'));
  detail.append(back,host);layout.append(registry,detail);n.append(tabs,layout);draw();reset();return n;
 }
 function qualityPanel(page,items,user){
  if(page==='task.read'&&user.lc9)return nativeTaskWorkspace(items,user);
  const titles={'development.read':'Планы развития','audit.read':user.lc9?'Аудит первого уровня':'Аудит 1-го уровня','self.read':'Самооценка TWI','task.read':user.lc9?'Задачи':'Задачи и корректирующие мероприятия','bank.read':'Банк вопросов'},host=el('div'),n=panel(titles[page]);
  const specs={'development.read':['development.create','Создать план',()=>developmentEditor(host)],'audit.read':['calendar.read','Запланировано',()=>plannedAuditListPanel(host)],'self.read':['self.read','Назначения и история',()=>selfPlansPanel(host)],'task.read':['task.create',user.lc9?'Поставить задачу':'Создать мероприятие',()=>taskEditor(host)],'bank.read':['bank.save','Создать редакцию',()=>bankEditor(host)]};
  const [permission,label,fn]=specs[page];if(user.person_id&&user.permissions.includes(permission))n.append(button(label,fn,'primary'));
  if(page==='audit.read'){
   n.append(el('p','Единая рабочая форма: 20 вопросов, четыре этапа TWI. Аудит проводится из назначенного события.'));
   if(['authorization.read','audit.read','audit.detail'].every(k=>user.permissions.includes(k)))n.append(button('Годовой контроль L1',()=>annualPanel(host)));
  }
  if(!items.length)n.append(empty());
  else if(page==='development.read')n.append(table(['Сотрудник','План','Начало','Срок','Состояние','Действия'],items.map(r=>[r.person_name,r.title,r.start_on,r.due_on,state[r.state]||r.state,r.can_detail?button('Открыть план',()=>developmentCard(host,r.id)):'—'])));
  else if(page==='audit.read')n.append(table(['Инструктор','Операция','Дата','Состояние','Действия'],items.map(r=>[r.mentor_name,r.operation_name,r.observed_at,r.state==='void'?'Аннулирован':r.historical?'Исторический':'Зарегистрирован',r.can_history?button('Исторический аудит',()=>openLinked(host,{type:'rc1_history',id:r.id})):r.can_detail?button('Открыть аудит',()=>qualityCard(host,'audit',r.id)):'—'])));
  else if(page==='self.read')n.append(table(['Сотрудник','Дата','Действия'],items.map(r=>[r.person_name,r.evaluated_on,r.can_detail?button('Открыть самооценку',()=>qualityCard(host,'self',r.id)):'—'])));
  else if(page==='bank.read')n.append(table(['Профессия','Версия','Дата','Действия'],items.map(r=>[r.profession,r.version_no,r.reviewed_on,r.can_detail?button('Открыть банк',()=>bankCard(host,r.id)):'—'])));
  else {
   const registry=el('div'),filters=el('div',undefined,'row');
   const draw=list=>registry.replaceChildren(table(['Мероприятие','Вид','Исполнитель','Срок','Состояние','Действия'],list.map(r=>[r.title,taskKinds[r.kind],r.owner,r.due_on,r.result_review_label||taskStates[r.state]||r.state,r.can_detail?button('Открыть мероприятие',()=>taskCard(host,r.id)):r.can_implement?button('Выполнить',()=>setContent(host,panel(r.title,form([input('result','Фактический результат')],'Подтвердить выполнение',async f=>{await api('tasks/implement',{id:r.id,expected_revision:r.rev,result:value(f,'result')});note('Выполнение подтверждено');await render()})))):'—'])));
   const modes=[['all','Все доступные',items],['mine','Поставленные мной',items.filter(r=>r.created_by_me)],['review','На проверке',items.filter(r=>r.review_for_me)]];
   const buttons=modes.map(([key,label,list])=>button(label+' · '+list.length,()=>{if(!discard())return;host.replaceChildren();draw(list);for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.taskFilter===key))}));
   buttons.forEach((b,i)=>{b.dataset.taskFilter=modes[i][0];b.setAttribute('aria-pressed',String(i===0));filters.append(b)});
   if(user.lc9&&user.permissions.includes('task.create'))n.append(filters);
   n.append(registry);draw(items);
  }
  n.append(host);return n;
 }
 const competencyStates={rated:'Подтверждённый уровень',not_observed:'Не наблюдалось',not_applicable:'Неприменимо'};
 const assessmentKinds={general_skill:'Общий навык',practical:'Практическая оценка',qualification:'Квалификация по СОП'};
 const criticalityNames={normal:'Обычная',important:'Важная',critical:'Критическая'};
 function levelChoices(scales){return scales.flatMap(s=>s.levels.map(l=>[s.id+'/'+l.value,s.name+' · '+l.value+' — '+l.label]))}
 const saveCompetency=async(command,fields,message='Запись сохранена')=>{await api('competency/change',{command,fields});note(message);await render()};
 async function skillEditor(host){
  if(!discard())return;const d=await api('competency/options?kind=skill'),n=panel('Каталог навыков');
  if(d.can_category)n.append(groups('Новая категория',[input('name','Название категории')],'Создать категорию',f=>saveCompetency('category.create',{name:value(f,'name')})));
  if(d.can_general)n.append(groups('Общий навык (без операции)',[pick('category_id','Категория',opts(d.categories)),input('name','Название навыка')],'Создать навык',f=>saveCompetency('skill.create',{category_id:value(f,'category_id'),name:value(f,'name')})));
  if(d.sops.length)n.append(groups('Создать навыки из действующих СОП',[el('p','Операции без активного навыка. Выберите одну редакцию для каждой операции.'),pick('category_id','Категория',opts(d.categories)),...d.sops.map(r=>check('sop_'+r.id,r.label))],'Создать выбранные навыки',f=>saveCompetency('skill.from_sop',{category_id:value(f,'category_id'),revisions:d.sops.filter(r=>checked(f,'sop_'+r.id)).map(({id,rev})=>({id,rev}))},'Навыки связаны с операциями')));
  if(!d.can_category&&!d.can_general&&!d.sops.length)n.append(el('p','Нет доступных команд или операций без навыка.'));
  setContent(host,n);
 }
 async function requirementEditor(host){
  if(!discard())return;const d=await api('competency/options?kind=requirement');
  if(!d.can_create){setContent(host,panel('Требование к профессии',el('p','Создание общего профиля доступно только в области предприятия.')));return}
  setContent(host,panel('Требование к профессии',form([pick('profession_id','Профессия',opts(d.professions)),pick('skill_id','Навык',opts(d.skills)),pick('target','Требуемая шкала и уровень',levelChoices(d.scales)),pick('criticality','Критичность',Object.entries(criticalityNames),'normal'),dt('valid_from','Начало действия',d.day),input('valid_to','Окончание (необязательно)','date',false)],'Создать требование',async f=>{
   const [scale_id,l]=value(f,'target').split('/');
   await saveCompetency('requirement.create',{profession_id:value(f,'profession_id'),skill_id:value(f,'skill_id'),scale_id,required_level:Number(l),criticality:value(f,'criticality'),valid_from:value(f,'valid_from'),valid_to:value(f,'valid_to')||null});
  })));
 }
 async function coverageEditor(host,previous=null){
  if(!discard())return;const d=await api('competency/options?kind=coverage');
  const u=pick('unit_id','Подразделение',opts(d.units),previous?.unit_id||''),s=pick('skill_id','Навык',opts(d.skills),previous?.skill_id||''),shift=optional('shift_code','Смена',d.shifts.map(r=>[r.code,r.name]));
  if(previous){shift.querySelector('select').value=previous.shift_code;for(const f of [u,s,shift])f.querySelector('select').disabled=true}
  setContent(host,panel(previous?'Уточнить потребность':'Потребность в покрытии',el('p','Фактическое покрытие рассчитывается по действующим оценкам и, для операционных навыков, допускам.'),form([u,s,shift,num('min_people','Необходимое число сотрудников',0,100000,previous?.min_people??1),pick('target','Шкала и требуемый уровень',levelChoices(d.scales),previous?previous.scale_id+'/'+previous.required_level:'')],'Сохранить потребность',async f=>{
   const [scale_id,l]=value(f,'target').split('/');await saveCompetency('coverage.save',{id:previous?.id??null,rev:previous?.rev??0,unit_id:previous?.unit_id||value(f,'unit_id'),skill_id:previous?.skill_id||value(f,'skill_id'),shift_code:previous?previous.shift_code:value(f,'shift_code'),min_people:Number(value(f,'min_people')),scale_id,required_level:Number(l)});
  })));
 }
 async function assessmentEditor(host,personId=null){
  if(!discard())return;const d=await api('competency/options?kind=assessment'),person=pick('person_id','Сотрудник',opts(d.people),personId||''),skill=pick('skill_id','Общий навык',opts(d.skills)),sub=el('div');
  const load=button('Выбрать сотрудника и навык',async()=>{
   if(!discard())return;
   const person_id=person.querySelector('select').value,skill_id=skill.querySelector('select').value;
   if(!person_id||!skill_id)throw Error('Выберите сотрудника и навык');
   const x=await api('competency/options?kind=assessment&person_id='+encodeURIComponent(person_id)+'&skill_id='+encodeURIComponent(skill_id));
   const observation=pick('observation_state','Состояние',Object.entries(competencyStates),'rated'),target=pick('target','Шкала и уровень',levelChoices(x.scales)),scale=pick('scale_id','Шкала',opts(x.scales)),until=input('valid_until','Действует до (необязательно)','date',false);
   const sync=()=>{const rated=observation.querySelector('select').value==='rated';target.hidden=!rated;target.querySelector('select').disabled=!rated;scale.hidden=rated;scale.querySelector('select').disabled=rated;until.hidden=!rated;until.querySelector('input').disabled=!rated};
   observation.querySelector('select').addEventListener('change',sync);sync();
   sub.replaceChildren(panel('Фактическая оценка',el('p',x.previous?'Последняя оценка '+x.previous.day+'. Новая запись сохраняет историю.':'Прежних оценок нет.'),form([dt('assessed_on','Дата оценки',x.day),observation,target,scale,until,input('evidence','Подтверждающее основание'),input('feedback','Обратная связь')],'Зарегистрировать оценку',async f=>{
    if(person.querySelector('select').value!==person_id||skill.querySelector('select').value!==skill_id)throw Error('Состав изменился. Повторно выберите сотрудника и навык');
    const observation_state=value(f,'observation_state'),rated=observation_state==='rated',[scale_id,l]=rated?value(f,'target').split('/'):[value(f,'scale_id'),null];
    await saveCompetency('assessment.general',{person_id,skill_id,scale_id,assessed_on:value(f,'assessed_on'),observation_state,level:rated?Number(l):null,valid_until:rated?value(f,'valid_until')||null:null,evidence:value(f,'evidence'),feedback:value(f,'feedback'),previous_assessment_id:x.previous?.id??null},'Оценка сохранена. Матрица использует подтверждённый факт.');
   })));
  });
  setContent(host,panel('Оценка общего навыка',el('p','Фактическая оценка, не допуск к операции. Операционные навыки подтверждаются через обучение по СОП.'),person,skill,load,sub));
 }
 async function assessmentCard(host,id){
  if(!discard())return;const d=await api('assessment/detail?id='+encodeURIComponent(id)),sub=el('div'),n=panel((assessmentKinds[d.kind]||d.kind)+' · '+(d.person||''),el('p',d.assessed_on+' · оценщик '+(d.evaluator||'—')));
  if(d.kind==='practical'){
   const p=d.practical;
   if(p?.questions.length){
    const summary=el('p','Методика: v'+(p.version_no??'—')+' · Ответов '+p.stats.rated+' / '+p.stats.total+' · Да '+p.stats.yes+' · Нет '+(p.stats.rated-p.stats.yes)+' · Результат '+(p.stats.fraction===null?'нет полного факта':(p.stats.fraction*100).toFixed(1)+'%'));
    const checklist=table(['№','Раздел','Критерий','Ответ','Комментарий'],p.questions.map(q=>[q.position,q.section,q.question,q.value===1?'Да':q.value===0?'Нет':'—',q.note]));
    checklist.dataset.lc9PracticalChecklist='registered';
    n.append(summary,checklist,el('p','Заключение: '+(p.conclusion_label||'Не зарегистрировано')),el('p','Практическая оценка не заменяет отдельное решение о квалификации и допуске.','muted'));
   }else n.append(el('p','Сохранённые критерии практической оценки недоступны. Уровень квалификации не подставляется вместо ответов.','muted'));
  }else n.append(table(['Навык','Шкала','Уровень / состояние','Действует до','Основание'],d.items.map(x=>[x.skill,x.scale,x.level??competencyStates[x.observation_state],x.valid_until,x.evidence_note])));
  n.append(el('p',d.feedback||''));
  if(d.assignment_id)n.append(button('Открыть связанное обучение',()=>assignment(sub,d.assignment_id)),sub);appendExports(n,d);n.append(assistant({type:'assessment',id}));setContent(host,n);
 }
 function competencyPanel(page,items,user){
  const host=el('div'),n=panel({'skill.read':'Каталог навыков','requirement.read':'Требования к профессиям','coverage.read':'Покрытие по участкам и сменам','assessment.read':'Оценки компетенций'}[page]);
  const can=k=>!!user.person_id&&user.permissions.includes(k);
  if(page==='skill.read'){
   if(['skill.category.create','skill.create','skill.from_sop'].some(can))n.append(button('Создать навыки',()=>skillEditor(host),'primary'));
   n.append(items.length?table(['Навык','Категория','Операция'],items.map(r=>[r.name,r.category,r.operation||(r.operation_id?'Операция':'Общий навык')])):empty());
  }else if(page==='requirement.read'){
   if(can('requirement.create'))n.append(button('Добавить требование',()=>requirementEditor(host),'primary'));
   const closeRequirement=r=>{
    if(!discard())return;
    const editor=form([dt('valid_to','Последний день действия','')],'Закрыть',f=>saveCompetency('requirement.close',{id:r.id,rev:r.rev,valid_to:value(f,'valid_to')}));
    setContent(host,panel('Закрытие требования',editor));
   };
   const records=items.map(r=>[r.profession,r.skill,r.scale,r.required_level,criticalityNames[r.criticality],r.valid_from,r.valid_to,r.can_close?button('Закрыть требование',()=>closeRequirement(r)):'—']);
   n.append(records.length?table(['Профессия','Навык','Шкала','Уровень','Критичность','Начало','Окончание','Действия'],records):empty());
  }else if(page==='coverage.read'){
   if(can('coverage.save'))n.append(button('Добавить потребность',()=>coverageEditor(host),'primary'));
   n.append(el('p','Компетенции и зарегистрированные допуски — разные показатели. Покрытие по допускам не заменяет проверку фактической безопасности.','muted'),items.length?table(['Подразделение','Навык','Смена','Уровень','Требуется','По компетенции','Дефицит компетенции','С допуском','Действия'],items.map(r=>[r.unit,r.skill,r.shift_code||'Все',r.required_level,r.min_people,r.competent,r.competence_deficit,r.requires_admission_measure?r.actual:'—',r.can_edit?button('Изменить',()=>coverageEditor(host,r)):'—'])):empty());
  }else{
   if(can('assessment.general'))n.append(button('Оценить общий навык',()=>assessmentEditor(host),'primary'));
   n.append(items.length?table(['Сотрудник','Дата','Тип оценки','Навык','Оценщик','Действия'],items.map(r=>[r.person_name,r.assessed_on,assessmentKinds[r.kind]||r.kind,r.title,r.evaluator_name,r.can_detail?button('Открыть оценку',()=>assessmentCard(host,r.id)):'—'])):empty());
  }
  n.append(host);return n;
 }
 async function openRecord(host,type,id,focus=null){
  if(type==='matrix_period'){const d=await api('matrix/period?id='+encodeURIComponent(id));return matrixPeriodsPanel(host,d.unit_id,d.month)}
  const fn={training:(h,i)=>assignment(h,i,focus?.action||'overview',null,focus),assessment:assessmentCard,audit:(h,i)=>qualityCard(h,'audit',i),self:(h,i)=>qualityCard(h,'self',i),task:(h,i)=>taskCard(h,i,focus),development:developmentCard,bank:bankCard,person:card,matrix}[type];
  if(type==='authorization'){
   if(!discard())return;const r=await api('resources?action='+type+'.read&id='+encodeURIComponent(id));
   return setContent(host,mentor(type,[r.data],null));
  }
  if(!fn)throw Error('Источник недоступен');
  return fn(host,id);
 }
 async function employmentEditor(host,id){
  if(!discard())return;
  const d=await api('employment/detail?id='+encodeURIComponent(id)),n=panel('Кадровое назначение · '+(d.person_name||'Сотрудник'),el('p',[d.unit,d.profession,d.position,d.shift,d.valid_from,d.valid_to].filter(Boolean).join(' · ')));
  if(d.can_transfer){
   const prof=optional('profession_id','Профессия',[]),pos=optional('position_id','Должность',[]);
   const unit=pick('unit_id','Новое подразделение',opts(d.units),d.unit_id),start=dt('valid_from','Дата начала нового назначения',d.earliest);
   start.querySelector('input').min=d.earliest;
   const o=d.organisation||{mode:null,reference_units:{},shift_choices:[],workplace_choices:[],review:{tasks:[],training:[]}};
   const mode=select('mode','Режим работы',[['','— Выберите режим —'],['day_5_2','График 5/2 · без смены'],['shift','Сменный график']]),shift=optional('shift_id','Смена подразделения',[]),places=el('fieldset',undefined,'lc81-form'),why=input('reason','Основание перевода'),hint=el('p',undefined,'muted');
   why.querySelector('input').maxLength=500;
   const u=unit.querySelector('select'),dateField=start.querySelector('input'),m=mode.querySelector('select'),s=shift.querySelector('select');
   m.value=o.mode||'';
   const unavailable='__unavailable__';
   const syncCatalogues=initial=>{
    for(const [key,field] of [['profession_id',prof],['position_id',pos]]){
     const control=field.querySelector('select'),old=initial?d[key]||'':control.value;
     const list=(o.reference_units?.[key]||[]).includes(u.value)?d.references[key]||[]:[];
     control.replaceChildren();
     const blank=el('option','— Не указано —');blank.value='';control.append(blank);
     for(const x of list){const option=el('option',x.name);option.value=x.id;control.append(option)}
     if(old&&!list.some(x=>x.id===old)){
      const opt=el('option','Прежняя ссылка недоступна — выберите явно');opt.value=unavailable;control.append(opt);control.value=unavailable;
     }else control.value=old;
    }
   };
   const sync=()=>{
    const old=s.value||d.shift_id,choices=o.shift_choices.filter(x=>x.unit_id===u.value&&x.valid_from<=dateField.value&&!x.valid_to);
    s.replaceChildren();const blank=el('option','— Выберите смену —');blank.value='';s.append(blank);
    for(const x of choices){const option=el('option',x.local_code+' · '+((d.references.shift_id||[]).find(r=>r.id===x.shift_id)?.name||''));option.value=x.shift_id;s.append(option)}
    s.value=choices.some(x=>x.shift_id===old)?old:'';
    shift.hidden=m.value!=='shift';s.disabled=shift.hidden;s.required=!shift.hidden;
    if(shift.hidden)s.value='';
    hint.textContent=m.value==='shift'&&!choices.length?'Нет подтверждённых бессрочных смен на эту дату. Уточните справочник смен.':'Новые рабочие места выбираются явно. Старые назначения остаются в истории.';
   };
   const syncPlaces=()=>{places.replaceChildren(el('legend','Закрепление за рабочими местами (необязательно)'));for(const w of o.workplace_choices.filter(x=>x.unit_id===u.value)){const l=el('label'),c=el('input');c.type='checkbox';c.name='new_place';c.value=w.id;l.append(c,el('span',w.code+' · '+w.name));places.append(l)}if(places.childElementCount===1)places.append(el('p','Нет доступных рабочих мест','muted'))};
   u.addEventListener('change',()=>{s.value='';syncCatalogues(false);sync();syncPlaces()});m.addEventListener('change',sync);dateField.addEventListener('change',sync);syncCatalogues(true);sync();syncPlaces();
   const review=panel('Открытые поручения и обучение',el('p','Перед переводом проверьте доступные записи. Перевод не отменяет и не переназначает их автоматически. Передача поручений оформляется отдельно.','muted'));
   const taskHost=el('div'),items=[...o.review.tasks.map(t=>['Мероприятие',t.title,t.due_on,button('Открыть',()=>openLinked(taskHost,{type:'task',id:t.id}))]),...o.review.training.map(t=>['Обучение',t.title,t.due_on,button('Открыть',()=>assignment(taskHost,t.id))])];
   review.append(items.length?table(['Вид','Запись','Срок','Действие'],items):el('p','Нет доступных открытых записей','muted'),taskHost);
   n.append(el('p','Предыдущее назначение закрывается днём перед новым. Старые кадровые полномочия перестают действовать с даты перевода; отдельно подтверждённые независимые права сохраняют исходную область и срок. Новые полномочия автоматически не выдаются.'),form([unit,prof,pos,start,mode,shift,hint,places,why],'Оформить новое назначение',async f=>{
    if([value(f,'profession_id'),value(f,'position_id')].includes(unavailable))throw Error('Выберите профессию и должность или явно оставьте поле пустым.');
    await api('employment/transfer',{id:d.id,expected_revision:d.rev,unit_id:value(f,'unit_id'),profession_id:value(f,'profession_id')||null,position_id:value(f,'position_id')||null,shift_id:value(f,'mode')==='shift'?s.value||null:null,valid_from:value(f,'valid_from'),mode:value(f,'mode'),workplace_ids:[...places.querySelectorAll('input:checked')].map(x=>x.value),reason:value(f,'reason')});note('Кадровое назначение сохранено');await render();
   }),review);
  }else n.append(el('p','Перемещение недоступно: закрытое, будущее или уже имеющее преемника назначение, либо недостаточно полномочий.'));
  setContent(host,n);
 }
 async function transferRequestsPanel(host,refresh=false){
  if(!refresh&&!discard())return;
  const d=await api('employment/requests'),n=panel('Запросы на кадровый перевод',el('p','Принимающий руководитель указывает табельный номер и новое назначение. Прежний руководитель проверяет и подтверждает его. До перевода чужие ФИО, подразделение и кадровая карточка не раскрываются.'));
  const unit=select('unit_id','Принимающее подразделение',opts(d.units)),prof=optional('profession_id','Профессия',[]),pos=optional('position_id','Должность',[]),start=dt('valid_from','Дата нового назначения',d.day),mode=select('mode','График',[['day_5_2','5/2 · без смены'],['shift','Сменный график']]),shift=optional('shift_id','Смена',[]),places=el('fieldset',undefined,'lc81-form');
  const u=unit.querySelector('select'),dateField=start.querySelector('input'),m=mode.querySelector('select'),s=shift.querySelector('select');dateField.min=d.day;
  const syncSelect=(field,list)=>{const c=field.querySelector('select'),old=c.value;c.replaceChildren(new Option('— Не выбрано —',''),...list.map(x=>new Option(x.name,x.id)));c.value=list.some(x=>x.id===old)?old:''};
  const syncShift=()=>{
   const list=d.shift_choices.filter(x=>x.unit_id===u.value&&x.valid_from<=dateField.value&&!x.valid_to).map(x=>({id:x.shift_id,name:x.local_code+' · '+(d.references.shift_id.find(r=>r.id===x.shift_id)?.name||'')}));
   syncSelect(shift,list);shift.hidden=m.value!=='shift';s.disabled=shift.hidden;s.required=!shift.hidden;if(shift.hidden)s.value='';
  };
  const syncUnit=()=>{
   for(const [key,field] of [['profession_id',prof],['position_id',pos]])syncSelect(field,d.reference_units[key].includes(u.value)?d.references[key]:[]);
   places.replaceChildren(el('legend','Рабочие места (необязательно)'));
   for(const w of d.workplace_choices.filter(w=>w.unit_id===u.value)){const l=el('label'),c=el('input');c.type='checkbox';c.name='transfer_place';c.value=w.id;l.append(c,el('span',w.code+' · '+w.name));places.append(l)}
   if(places.childElementCount===1)places.append(el('p','Нет доступных рабочих мест','muted'));
   syncShift();
  };
  u.addEventListener('change',syncUnit);dateField.addEventListener('change',syncShift);m.addEventListener('change',syncShift);syncUnit();
  n.append(groups('Запросить перевод сотрудника',[input('employee_code','Табельный номер'),unit,prof,pos,start,mode,shift,places,input('reason','Основание')],'Отправить запрос на перевод',async f=>{
   await api('employment/request',{employee_code:value(f,'employee_code'),unit_id:u.value,profession_id:value(f,'profession_id')||null,position_id:value(f,'position_id')||null,shift_id:m.value==='shift'?s.value||null:null,valid_from:dateField.value,mode:m.value,workplace_ids:[...places.querySelectorAll('input:checked')].map(x=>x.value),reason:value(f,'reason')});
   f.lcResetForm?.();note('Запрос зарегистрирован. Наличие сотрудника не подтверждается этим ответом.');await transferRequestsPanel(host,true);
  }));
  const decisions=el('div'),labels={pending:'Ожидает решения',approved:'Согласован',rejected:'Отклонён',cancelled:'Отменён'};
  const decide=(r,cmd,label)=>()=>{
   const p=panel(label,el('p',(r.person_name||r.employee_code)+' → '+r.unit+' · '+r.valid_from),el('p',[r.profession,r.position,r.mode==='day_5_2'?'5/2':r.shift,...r.workplace_names].filter(Boolean).join(' · ')));
   if(r.direction==='incoming')p.append(el('p','Поручения и обучение не отменяются и не переносятся автоматически. Проверьте записи в своей области.'),r.review.tasks.length||r.review.training.length?table(['Запись','Срок'],[...r.review.tasks,...r.review.training].map(x=>[x.title,x.due_on])):el('p','Нет доступных открытых записей','muted'));
   p.append(form([input('note','Основание решения'),check('confirmed','Подтверждаю действие')],label,async f=>{
    if(!checked(f,'confirmed'))throw Error('Подтвердите действие');
    await api('employment/request/change',{id:r.id,expected_revision:r.rev,command:cmd,note:value(f,'note')});f.lcResetForm?.();note('Решение сохранено');await transferRequestsPanel(host,true);
   }));setContent(decisions,p);
  };
  n.append(d.items.length?table(['Направление','Сотрудник / табельный номер','Новое подразделение','Начало','Состояние','Действие'],d.items.map(r=>{
   const a=el('div',undefined,'row');if(r.can_cancel)a.append(button('Отменить запрос',decide(r,'cancel','Отменить запрос')));
   if(r.can_decide){if(r.can_approve)a.append(button('Подтвердить перевод',decide(r,'approve','Подтвердить перевод')));a.append(button('Отклонить перевод',decide(r,'reject','Отклонить перевод')))}
   return [r.direction==='outgoing'?'Исходящий':'Входящий',r.person_name||r.employee_code,r.unit,r.valid_from,labels[r.state],a.childElementCount?a:'—'];
  })):empty(),decisions);
  setContent(host,n);
 }
 function personnelPanel(page,items,user=null){
  const host=el('div'),role=page==='role_assignment.read',n=panel(role?'История назначений бизнес-ролей':'Кадровые назначения');
  n.append(el('p',role?'Бизнес-роли не равны правам приложения. Управление ролями и грантами остаётся отдельной административной операцией.':'История назначения сохраняется. При перемещении нужны единые полномочия на исходное и целевое подразделения.'));
  if(role)n.append(items.length?table(['Сотрудник','Роль','Начало','Окончание','Состояние'],items.map(r=>[r.person_name,r.role,r.valid_from,r.valid_to,r.state])):empty());
  else n.append(items.length?table(['Сотрудник','Подразделение','Профессия','Должность','Смена','Начало','Окончание','Состояние','Действия'],items.map(r=>[r.person_name,r.unit,r.profession,r.position,r.shift,r.valid_from,r.valid_to,r.state,r.can_transfer?button('Изменить назначение',()=>employmentEditor(host,r.id)):'—'])):empty());
  if(!role&&user?.person_id&&user.permissions.includes('employment.transfer'))n.append(button('Запросы на кадровый перевод',()=>transferRequestsPanel(host)));
  n.append(host);return n;
 }

 const queueTypes={all:'Все основания',revision:'Изменение СОП',practical:'Практическая оценка',audit:'Аудит L1',skill:'Разрыв навыков',self_eval:'Самооценка / развитие',action:'Мероприятие'};
 const queueStates={all:'Все состояния',needs:'Требуется решение',linked:'Есть связанная запись',done:'Новое обучение завершено',reviewed:'Редакционное изменение · повторный инструктаж не требуется',blocked:'Нет действующей редакции'};
 const actualStates={completed:'Выполнено',incomplete:'Не выполнено',started:'Начато'};
 async function revisionReview(host,old_id,new_id,refresh){
  if(!discard())return;
  const d=await api('training/revision-change?'+new URLSearchParams({old_id,new_id}));
  const n=panel('Оценка влияния новой редакции СОП',el('p',d.old_label+' → '+d.new_label),el('p',d.same_work_content?'Рабочее содержание и материалы идентичны; различаются только допустимые реквизиты.':'Есть изменения рабочего содержания или материалов. Эквивалентность не подтверждена.'),el('p','Решение касается основания повторного инструктажа и матрицы компетенций. Оно не утверждает СОП и не выдаёт / не продлевает допуск.','muted'));
  if(d.prior)n.append(el('p','Ранее: '+(d.prior.decision==='editorial'?'Редакционное изменение':'Требуется обучение')+' · '+d.prior.day+' · '+d.prior.reason));
  if(d.can_review)n.append(form([select('decision','Решение',[['retrain','Требуется обучение'],...(d.same_work_content?[['editorial','Редакционное изменение — без повторного инструктажа']]:[])]),input('reason','Обоснование решения')],'Сохранить решение',async f=>{
   await api('training/revision-change',{old_id,new_id,expected_revision:d.prior?.rev??0,decision:value(f,'decision'),reason:value(f,'reason')});
   note('Оценка влияния сохранена');host.replaceChildren();await refresh();
  }));
  setContent(host,n);
 }
 async function registerPanel(page,personId=null){
  const journal=page==='journal',host=el('div'),out=el('div'),today=new Date().toISOString().slice(0,10);
  const from=dt('journal_from','С даты',today.slice(0,8)+'01'),to=dt('journal_to','По дату',today),q=input('register_search','Поиск по сотруднику, СОП, основанию','text',false);
  const type=select('queue_type','Основание',Object.entries(queueTypes)),status=select('queue_state','Состояние',Object.entries(queueStates));
  const val=x=>x.querySelector('input,select').value;
  async function load(offset=0){
   const params=new URLSearchParams({q:val(q),offset:String(offset),...(personId?{person_id:personId}:{}),...(journal?{from:val(from),to:val(to)}:{type:val(type),state:val(status)})});
   const d=await api('training/'+(journal?'journal':'retraining')+'?'+params);
   const open=(r,label)=>r?button(label,()=>openLinked(host,r)):'—';
   const headers=journal?['Дата / время','Подразделение','Инструктор','Обучаемый','СОП','Этап','Минут','Результат','Основание','Участие','Действия']:['Сотрудник','Подразделение','Основание','Содержание','Новая редакция','Срок','Состояние','Действия'];
   const lines=d.items.map(x=>{
    const actions=el('div',undefined,'row');
    if(journal){
     actions.append(button('Открыть обучение',()=>assignment(host,x.assignment_id)));
     if(x.can_export)actions.append(button('Журнал XLSX',()=>downloadForm('journal',x.assignment_id)));
     return [x.date,x.unit,x.mentor,x.trainee,x.sop,x.stage,x.minutes,x.outcome||actualStates[x.result]||x.result,[x.note,x.protocol?.step_position?'Шаг СОП '+x.protocol.step_position:'',x.protocol?.next_action||''].filter(Boolean).join(' · '),x.trainee_confirmed?'Подтверждено':'Ожидается',actions];
    }
    if(x.source)actions.append(open(x.source,'Основание'));
    if(x.review)actions.append(button(x.review.prior?'Решение по редакциям':'Оценить изменения',()=>revisionReview(host,x.review.old_id,x.review.new_id,()=>load(offset))));
    if(x.next)actions.append(open(x.next,'Связанная запись'));
    if(x.create?.type==='training')actions.append(button('Назначить переобучение',()=>assignmentEditor(host,null,x.create)));
    if(x.create?.type==='task')actions.append(button('Создать мероприятие',()=>taskEditor(host,x.create.source)));
    if(x.create?.type==='development')actions.append(button('Запланировать развитие',()=>developmentEditor(host,x.create)));
    return [x.person,x.unit,queueTypes[x.type],x.description,x.current,x.due,queueStates[x.status],actions];
   });
   const paging=el('div',undefined,'row');if(offset)paging.append(button('Предыдущие 100',()=>load(Math.max(0,offset-100))));if(d.next!==null)paging.append(button('Следующие 100',()=>load(d.next)));
   out.replaceChildren(el('p','Доступных записей по фильтру: '+d.total+(journal?' · Фактических минут: '+d.minutes:'')),d.items.length?table(headers,lines):empty(),paging);
  }
  const root=panel(journal?'Журнал заданий и проведённых инструктажей':'Единая очередь оснований для переобучения',el('p',journal?'Фактические записи из назначений. Повторения сохраняются отдельно, плановая дата не считается фактом.':'Изменения СОП, практика, аудит, дефицит навыков и мероприятия. Новые назначения не создаются автоматически. Очередь требует полной видимости исходных регистров.'),...(journal?[from,to]:[type,status]),q,button('Применить фильтр',()=>load()),out,host);
  await load();return root;
 }
 const scoreText=x=>x===null?'Нет сопоставимой оценки':(100*x).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
 async function sopEvaluationEditor(host){
  if(!discard())return;
  const d=await api('sop-evaluation/options'),n=panel('Новая корпоративная оценка СОП'),sub=el('div');
  if(d.can_install)n.append(button('Установить утверждённый чек-лист из 20 критериев',async()=>{await api('sop-evaluation/install',{kind:'builtin'});note('Методика зарегистрирована');await sopEvaluationEditor(host)}));
  if(!d.methods.length||!d.revisions.length){n.append(el('p','Нужны доступная редакция СОП и действующая методика.'));setContent(host,n);return}
  const revision=pick('revision_id','Редакция СОП',opts(d.revisions,'label')),method=pick('method_id','Методика',d.methods.map(x=>[x.id,(x.title||'Методика оценки СОП')+' · версия '+x.version+' · '+x.criteria.length+' критериев']));
  n.append(revision,method,button('Открыть чек-лист',()=>{
   const rev=d.revisions.find(x=>x.id===revision.querySelector('select').value),m=d.methods.find(x=>x.id===method.querySelector('select').value);
   if(!rev||!m)throw Error('Выберите редакцию и методику');
   const answers=m.criteria.flatMap((q,i)=>[pick('answer_'+i,q.position+'. '+q.question,[['1','1 — замечаний нет'],['0','0 — требование не выполнено']]),input('note_'+i,'Комментарий к пункту '+q.position,'text',false)]);
   sub.replaceChildren(form([el('p','Оценщик — текущий сотрудник. Все критерии требуют ответа. '+rev.label),dt('evaluated_on','Дата оценки',d.day),input('place','Место проведения'),...answers],'Зарегистрировать оценку',async f=>{
    if(revision.querySelector('select').value!==rev.id||method.querySelector('select').value!==m.id)throw Error('Выбранная редакция или методика изменилась. Откройте чек-лист заново.');
    const responses=m.criteria.map((q,i)=>{const answer=value(f,'answer_'+i);if(!['0','1'].includes(answer))throw Error('Выберите оценку пункта '+q.position);return {criterion_id:q.id,value:Number(answer),note:value(f,'note_'+i)}});
    const result=await api('sop-evaluation/create',{revision_id:rev.id,method_id:m.id,source_sha256:rev.source_sha256,evaluated_on:value(f,'evaluated_on'),place:value(f,'place'),responses});
    f.lcResetForm?.();note('Оценка зарегистрирована');await sopEvaluationCard(host,'sop_evaluation',result.id);
   }));
  }),sub);setContent(host,n);
 }
 async function sopEvaluationCard(host,kind,id){
  if(!discard())return;
  const d=await api('sop-evaluation/detail?kind='+encodeURIComponent(kind)+'&id='+encodeURIComponent(id)),weighted=kind==='weighted_sop',sub=el('div');
  const n=panel(weighted?'Исторический взвешенный чек-лист':'Корпоративная оценка СОП',el('p',[d.sop,d.date,d.actor||'Оценщик не указан',d.method,d.place,scoreText(d.score)].filter(Boolean).join(' · ')),button('Открыть редакцию СОП',()=>openLinked(sub,{type:'sop',id:d.revision_id})));
  if(!weighted){
   const meta=el('div',undefined,'lc9-sop-checklist-meta');
   meta.append(el('h3','Чек-лист оценки СОП'),el('p','Место: '+d.place),el('p','Дата: '+d.date),el('p','СОП: '+d.sop),el('p','Оценщик: '+(d.actor||'Не указан')));
   n.append(meta);
  }
  if(d.can_export)n.append(button('Печатная форма оценки СОП XLSX',()=>downloadForm('sop_evaluation',id)));
  if(d.actor===null&&weighted)n.append(el('p','Оценщик не зарегистрирован. Мероприятие по этому снимку недоступно.'));
   if(!weighted)n.append(el('p','Итого: '+d.yes+' из '+d.total+' · '+scoreText(d.score)+' · замечаний: '+(d.total-d.yes)+'. 1 — замечаний нет; 0 — требование не выполнено.','muted'));
  const checklist=table([weighted?'№':'№ п/п',weighted?'Требование':'Проверяемые требования','Оценка',...(weighted?['Вес','Источник']:[]),'Комментарий','Действие'],d.questions.map(q=>[q.position,q.question,q.value??'—',...(weighted?[q.weight,q.source]:[]),q.note,q.can_task?button('Создать мероприятие',()=>taskEditor(sub,{kind,id,criterion_id:q.id})):'—']));
  if(!weighted)checklist.dataset.sopEvaluation='corporate';
  n.append(checklist);
  if(!weighted)n.append(el('p','ИТОГО: '+d.yes+' из '+d.total+' · '+scoreText(d.score),'lc9-sop-checklist-total'));
  if(d.tasks.length)n.append(panel('Связанные мероприятия',table(['Задача','Срок','Состояние',''],d.tasks.map(t=>[t.title,t.due_on,taskStates[t.state]||t.state,button('Открыть',()=>taskCard(sub,t.id))]))));
  n.append(sub);n.append(assistant({type:kind,id}));setContent(host,n);
 }
 async function sopEvaluationPanel(){
  const host=el('div'),out=el('div'),today=new Date().toISOString().slice(0,10),kind=select('sop_eval_kind','Вид оценки',[['sop_evaluation','Корпоративная бинарная'],['weighted_sop','Взвешенный чек-лист конструктора']]),from=dt('sop_eval_from','С даты',today.slice(0,4)+'-01-01'),to=dt('sop_eval_to','По дату',today),q=input('sop_eval_search','Поиск','text',false),method=select('sop_eval_method','Методика',[['','Все версии']]),val=x=>x.querySelector('input,select').value;
  let canCreate=false,canInstall=false;
  const controls=el('div',undefined,'row');
  async function load(offset=0,reset=false){
   const k=val(kind),m=reset?'':val(method),p=new URLSearchParams({kind:k,from:val(from),to:val(to),q:val(q),method:m,offset:String(offset)});
   const d=await api('sop-evaluation?'+p);
   const sel=method.querySelector('select');sel.replaceChildren(...[['','Все версии'],...d.methods.map(x=>[x.id,x.label])].map(([id,label])=>{const o=el('option',label);o.value=id;return o}));sel.value=d.methods.some(x=>x.id===m)?m:'';
   canCreate=d.can_create;canInstall=d.can_install;controls.replaceChildren();
   if(canCreate)controls.append(button('Новая оценка СОП',()=>sopEvaluationEditor(host),'primary'));
   if(canInstall&&!canCreate)controls.append(button('Установить утверждённую методику',async()=>{await api('sop-evaluation/install',{kind:'builtin'});note('Методика зарегистрирована');await load()}));
   const paging=el('div',undefined,'row');if(offset)paging.append(button('Предыдущие 100',()=>load(Math.max(0,offset-100))));if(d.next!==null)paging.append(button('Следующие 100',()=>load(d.next)));
   out.replaceChildren(el('p','Записей: '+d.total+' · Сравнивайте только одну версию методики / одинаковый набор требований и весов.'),d.items.length?table(['Дата','СОП','Оценщик','Методика','Результат',''],d.items.map(x=>[x.date,x.sop,x.actor,x.method,scoreText(x.score),(()=>{const b=button('Открыть оценку',()=>sopEvaluationCard(host,x.kind,x.id));b.dataset.evaluationId=x.id;return b})()])):empty(),paging);
  }
  kind.querySelector('select').addEventListener('change',()=>run(()=>load(0,true)));
  const root=panel('Оценки СОП',el('p','Бинарная корпоративная оценка и взвешенная методика Stage43 не объединяются. Исторические снимки не редактируются. По подтверждённому отклонению создаётся мероприятие.'),controls,kind,from,to,method,q,button('Применить фильтр',()=>load()),out,host);
  await load();return root;
 }

 return {productionPlanApproval,sop,annualPanel,selfPlanEditor,selfPlansPanel,selfAssign,plannedAuditEditor,scopedMatrixPanel,shiftMatrixAssignmentEditor:(host,grant_id,rows,onSaved)=>assignmentEditor(host,null,null,null,null,onSaved,rows[0],{grant_id,rows}),workplaceTraining:(host,id,place)=>assignment(host,id,'instruction',place),familiarizationAssignmentEditor:(host,context,onSaved)=>context.retraining_source_id?assignmentEditor(host,null,context,null,null,onSaved):assignmentEditor(host,null,null,null,context,onSaved),rolloutAssignmentEditor:(host,context,onSaved)=>assignmentEditor(host,null,null,null,context,onSaved),training,matrices,card,mentor,qualityPanel,competencyPanel,openRecord,personnelPanel,transferRequestsPanel,registerPanel,sopEvaluationPanel,sopEvaluationCard};
}
