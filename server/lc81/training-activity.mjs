// LC9.3E2B: native training activity, one contribution row per assignment.
// The caller supplies its existing authorization boundary and safe labels.
// No new grant, task, schedule, journal or assessment is created.
import {one,rows} from '../../src/core/primitives.js';
import {progressFor,currentStandard,lessonSchedule,observationProgress,retrainingSource} from '../../src/modules/training/training-facts.js';
import {instructionMeta,participationFor} from '../../src/modules/training/instruction-records.js';
export const actualMeasures=Object.freeze([
 ['actual_instructions','Инструктажей проведено'],['actual_minutes','Минут факта'],['actual_attempts','Фактических этапов / попыток'],['support_on_time','Сопровождение завершено в месяц'],['support_late','Сопровождение завершено позднее'],['observations_closed','Наблюдений впервые закрыто'],['observed_attempts','Наблюдалось (попыток)'],['conforming_attempts','Из них по СОП'],['help_attempts','Из них нужна помощь'],['missed_attempts','Не удалось наблюдать'],['practice_help','Пробы с помощью'],['repeats_held','Повторных инструктажей проведено']
]);

const inPeriod=(value,f)=>!!value&&value>=f.from&&value<=f.to;
export function completedOn(pr,stages){
 if(!stages.length)return null;
 const first=stages.map(s=>pr.facts.find(v=>v.stage_code===s.code&&v.result==='completed')?.held_at.slice(0,10));
 return first.every(Boolean)?first.sort().at(-1):null;
}
export function actualMetrics(t,pr,obs,held,completion,repeat,f){
 const facts=pr.facts.filter(v=>inPeriod(v.held_at.slice(0,10),f)),stages=new Map(pr.stages.map(s=>[s.code,s]));
 const observation=facts.filter(v=>stages.get(v.stage_code)?.phase==='followup'),outcome=v=>instructionMeta(v)?.observation;
 const conforms=observation.filter(v=>outcome(v)==='conforms').length,help=observation.filter(v=>outcome(v)==='needs_help').length;
 const problems=new Map();
 for(const v of facts.filter(v=>['with_help','needs_help','needs_work'].includes(outcome(v)))){
  const s=stages.get(v.stage_code),step=instructionMeta(v)?.step_position,key=(s?.label||v.stage_code)+(step?' · шаг '+step:'');
  problems.set(key,(problems.get(key)||0)+1);
 }
 const close=inPeriod(completion,f)&&pr.followupDue;
 return {actual_instructions:Number(inPeriod(held,f)),actual_minutes:facts.reduce((n,v)=>n+(v.duration_minutes||0),0),actual_attempts:facts.length,support_on_time:Number(!!close&&completion<=pr.followupDue),support_late:Number(!!close&&completion>pr.followupDue),observations_closed:obs.filter(v=>inPeriod(v.completed_on,f)).length,observed_attempts:conforms+help,conforming_attempts:conforms,help_attempts:help,missed_attempts:observation.filter(v=>outcome(v)==='not_observed').length,practice_help:facts.filter(v=>outcome(v)==='with_help').length,repeats_held:Number(!!repeat&&inPeriod(held,f)),difficulties:[...problems].map(([label,n])=>label+' ('+n+')').join('; ')};
}

const openMeasures=Object.freeze([
 ['lesson_soon','Занятия сегодня и в ближайшие 7 дней'],['lesson_future','Занятия позднее 7 дней'],['lesson_late','Просроченные занятия'],['lesson_undated','Занятия без назначенной даты'],['await_approval','Ожидают согласования'],['revision_review','Требуется пересмотр редакции'],['training_late','Просроченные сроки обучения'],['participation_wait','Назначений ожидают подтверждения'],['observation_open','Открытых наблюдений'],['observation_late','Просроченных наблюдений'],['observation_help','Наблюдений: нужна помощь'],['repeat_practice','Этапов требуют повторной отработки']
]);
const dueMeasures=Object.freeze([
 ['due_assigned','Назначений со сроком в периоде'],['due_completed','Из них завершено'],['due_on_time','Из них завершено в срок'],['due_completed_late','Из них завершено поздно'],['due_repeat','Повторных назначений'],['required_total','Обязательных наблюдений после начала сопровождения'],['required_done','Обязательных закрыто'],['extra_total','Дополнительных наблюдений'],['extra_done','Дополнительных закрыто']
]);
const allMeasures=[...openMeasures,...dueMeasures,...actualMeasures];
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function trainingActivity(db,{day,from,to,assignments,describe,allowFact,planActions=null,strict=false,showDifficulties=true}){
 const horizon=plus(day,7),period={from,to},items=[],totals=Object.fromEntries(allMeasures.map(([k])=>[k,0]));
 for(const t of assignments){
  const pr=progressFor(db,t),standard=currentStandard(db,t.sop_revision_id),obs=observationProgress(db,t,day,pr),ack=participationFor(db,t.id),lesson=lessonSchedule(db,t);
  const held=pr.intro?completedOn(pr,pr.stages.filter(s=>!['support','followup'].includes(s.phase))):null;
  const completion=completedOn(pr,pr.stages.filter(s=>!s.additional)),repeat=!!retrainingSource(db,t.id),due=t.state!=='cancelled'&&inPeriod(t.due_on,period);
  const pending=t.state!=='cancelled'&&['planned','in_progress'].includes(t.state),eligible=pending&&!!t.approval_json&&standard?.state==='effective'&&!standard.archived&&!pr.intro;
  const actions=[];
  const action=(key,label,date=null,time=null,stage=null)=>actions.push({key,label,date,time,stage});
  if(eligible){
   if(!lesson?.date)action('lesson_undated','Дата занятия не назначена');
   else if(lesson.date<day)action('lesson_late','Занятие просрочено',lesson.date,lesson.time);
   else if(lesson.date<=horizon)action('lesson_soon','Ближайшее занятие',lesson.date,lesson.time);
   else action('lesson_future','Запланированное занятие',lesson.date,lesson.time);
  }
  if(pending&&!t.approval_json)action('await_approval','Требуется согласование');
  if(pending&&(!standard||standard.state!=='effective'||standard.archived))action('revision_review','Требуется пересмотр исходной редакции СОП');
  if(pending&&t.due_on<day)action('training_late','Срок обучения просрочен',t.due_on);
  if(ack.pending.length)action('participation_wait','Ожидает подтверждения участия: '+ack.pending.length+' фактов');
  for(const o of obs.filter(o=>o.pending)){
   const d=o.scheduled_on||o.deadline;
   action('observation_open',o.label+(o.scheduled_on?'':' · дата не назначена'),d,o.scheduled_time,o.code);
   if(o.overdue)action('observation_late',o.label+' · просрочено',d,o.scheduled_time,o.code);
   if(o.needs_help)action('observation_help',o.label+' · нужна помощь',d,o.scheduled_time,o.code);
  }
  if(pending||obs.some(o=>o.pending)){
   for(const stage of pr.stages.filter(s=>!pr.done.has(s.code))){
    const last=pr.facts.filter(f=>f.stage_code===stage.code).at(-1);
    if(last&&['with_help','needs_help','needs_work'].includes(instructionMeta(last)?.observation))action('repeat_practice',stage.label+' · повторная отработка',null,null,stage.code);
   }
  }
  const actual=actualMetrics(t,pr,obs,held,completion,repeat,period);
  if(!due&&!actual.actual_attempts&&!actions.length)continue;
  const safe=describe(t,standard);
  if(!safe||!pr.facts.every(f=>allowFact(t,f))){if(strict)return null;continue}
  const mandatory=obs.filter(o=>!o.additional),extra=obs.filter(o=>o.additional);
  const values=Object.fromEntries(allMeasures.map(([k])=>[k,0]));
  for(const a of actions)values[a.key]++;
  if(due)Object.assign(values,{due_assigned:1,due_completed:Number(t.state==='completed'),due_on_time:Number(t.state==='completed'&&!!completion&&completion<=t.due_on),due_completed_late:Number(t.state==='completed'&&!!completion&&completion>t.due_on),due_repeat:Number(repeat),required_total:mandatory.length,required_done:mandatory.filter(o=>o.done).length,extra_total:extra.length,extra_done:extra.filter(o=>o.done).length});
  for(const [k] of actualMeasures)values[k]=actual[k];
  for(const [k] of allMeasures)totals[k]+=values[k];
  actions.sort((a,b)=>String(a.date??'9999-12-31').localeCompare(String(b.date??'9999-12-31'))||a.key.localeCompare(b.key));
  items.push({id:t.id,...safe,state:t.state,due_on:t.due_on,lesson_date:lesson?.date??null,lesson_time:lesson?.time??null,held_on:held,completion_on:completion,repeat,actions,...(planActions?{plan_actions:planActions(t,pr,standard,ack)}:{}),values,difficulties:showDifficulties?actual.difficulties:''});
 }
 const nearest=x=>x.actions[0]?.date??'9999-12-31';
 items.sort((a,b)=>Number(b.actions.length>0)-Number(a.actions.length>0)||nearest(a).localeCompare(nearest(b))||a.due_on.localeCompare(b.due_on)||a.id.localeCompare(b.id));
 return {day,from,to,horizon,groups:[{label:'Текущие действия · на сегодня',metrics:openMeasures},{label:'План / факт по сроку назначения',metrics:dueMeasures},{label:'Факты за выбранные даты',metrics:actualMeasures}],totals,items};
}
export function activityAssignments(db,where='',params=[]){
 return rows(db,'SELECT a.* FROM training_assignment a JOIN operation o ON o.id=a.operation_id WHERE a.source_sha256 IS NOT NULL AND o.archived=0'+(where?' AND ('+where+')':''),params);
}
export function activityLabels(db,t,standard){
 const op=one(db,'SELECT o.name,w.name workplace FROM operation o LEFT JOIN workplace w ON w.id=o.workplace_id WHERE o.id=?',[t.operation_id]),name=id=>one(db,'SELECT display_name FROM person WHERE id=?',[id])?.display_name??null;
 return {person:name(t.trainee_id),instructor:name(t.mentor_id),operation:op?.name??'Операция',workplace:op?.workplace??null,sop:standard?standard.code+' · '+standard.title+' · ред. '+standard.version_no:'Редакция назначения',route:{type:'training',id:t.id}};
}
