// Shared read-only facts and progress: no imports from command handlers.
import {invariant,one,rows} from '../../core/primitives.js';
import {REVISION_TITLE_SQL} from '../library/revision-title.js';
import {ji2Stages,jiConfig} from './ji-v03.js';
import {instructionMeta,instructionOutcomeLabel,trainingFactOrderSql} from './instruction-records.js';
export const within=(x,a,b)=>a<=x&&(!b||b>=x);
export const beforeRevocation=(x,d)=>!x||x.slice(0,10)>d;
export const variants={classic:'Классический',special:'Специальные навыки',smed:'Сложность повтора / SMED',hazardous:'По опасным операциям',fractional:'Дробный инструктаж'};
const prepare=[['prepare','Подготовка']];
const show=[['show1','Показ: действия'],['show2','Показ: действия и ключевые моменты'],['show3','Показ: действия, ключевые моменты и причины']];
const practice=[['try1','Проба: выполнение'],['try2','Проба: объяснение действий'],['try3','Проба: действия и ключевые моменты'],['try4','Проба: действия, ключевые моменты и причины']];
const support=[['support','Самостоятельное задание и последующая поддержка'],...Array.from({length:5},(_,i)=>['follow'+(i+1),'Контрольная проверка '+(i+1)])];
export function jiStages(variant,config=null){
 if(config)return ji2Stages(variant,config);
 // JI-1 remains read/replay only for published historical packages and regression fixtures.
 invariant(Object.hasOwn(variants,variant),'Выберите вид инструктажа');
 let middle;
 if(variant==='classic')middle=[...show,...practice];
 if(variant==='special')middle=[...show.map(([k,v])=>[k,v+' · демонстратор и инструктор']),...practice];
 if(variant==='smed')middle=[...Array.from({length:3},(_,i)=>['show_sim'+(i+1),'Показ: имитация '+(i+1)]),['show_real','Показ: реальное выполнение'],...Array.from({length:3},(_,i)=>['try_sim'+(i+1),'Проба: имитация '+(i+1)]),['try_real','Проба: реальное выполнение']];
 if(variant==='hazardous')middle=[['show_explanation','Показ / видеоматериал с объяснением'],['try_preparatory','Подготовительные работы / тренажёр'],['try_individual','Практика: самостоятельное выполнение по разрешённым условиям'],['try_team','Практика в команде']];
 return [...prepare,...middle,...support].map(([code,label])=>({code,label,phase:code.startsWith('follow')?'followup':code==='support'?'support':code.startsWith('try')?'practice':code.startsWith('show')?'presentation':'prepare'}))
}
// LC9.3E2: optional checks are native stages of the same assignment.
// Their creation and date are immutable events, not a second plan or fact.
export const MAX_ADDITIONAL_OBSERVATIONS=10;
export function additionalObservationStages(db,id){
 return rows(db,"SELECT payload_json FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' AND json_extract(payload_json,'$.command')='add_observation' ORDER BY rowid",[id]).map((e,i)=>({code:JSON.parse(e.payload_json).stage_code,label:'Дополнительное наблюдение '+(i+1),phase:'followup',additional:true}));
}
export function retrainingSource(db,id){
 return one(db,"SELECT json_extract(payload_json,'$.retraining_source_id') source_id FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='create' LIMIT 1",[id])?.source_id??null;
}
export function retrainingChildren(db,id){
 return rows(db,"SELECT t.id,t.state FROM change_event e JOIN training_assignment t ON t.id=e.entity_id WHERE e.entity_type='training_assignment' AND e.operation='create' AND json_extract(e.payload_json,'$.retraining_source_id')=? ORDER BY e.rowid",[id]);
}
export function progressFor(db,a){
 const requiredStages=jiStages(a.method_variant,jiConfig(a)),stages=[...requiredStages,...additionalObservationStages(db,a.id)],facts=rows(db,'SELECT s.* FROM training_session s WHERE s.assignment_id=? AND s.stage_code IS NOT NULL ORDER BY '+trainingFactOrderSql(),[a.id]);
 const done=new Set(facts.filter(x=>x.result==='completed').map(x=>x.stage_code)),requiredNext=requiredStages.find(x=>!done.has(x.code))||null,next=requiredNext||stages.find(x=>!done.has(x.code))||null;
 const intro=stages.filter(x=>!['support','followup'].includes(x.phase)).every(x=>done.has(x.code));
 const followup=requiredStages.filter(x=>x.phase==='followup'&&done.has(x.code)).length;
 const supportOn=facts.find(x=>x.stage_code==='support'&&x.result==='completed')?.held_at.slice(0,10)||null;
 let followupDue=null;if(supportOn){const [y,m,d]=supportOn.split('-').map(Number);const end=new Date(Date.UTC(y,m,Math.min(d,new Date(Date.UTC(y,m+1,0)).getUTCDate())));followupDue=end.toISOString().slice(0,10)}
 return {stages,facts,done,next,intro,followup,supportOn,followupRequired:requiredStages.filter(x=>x.phase==='followup').length,followupDue,complete:!requiredNext,completed:stages.filter(x=>done.has(x.code)).length}
}
// LC9.3C: planned lesson and final due date are separate attributes of the
// existing assignment. Replay the native journal; never create a second
// schedule row, alter due_on, or infer a lesson date from it.
export function lessonSchedule(db,a){
 if(!a?.source_sha256||!a.approval_json||a.state==='cancelled')return null;
 const e=one(db,"SELECT id,payload_json,occurred_at FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' AND json_extract(payload_json,'$.command') IN('schedule_lesson','reschedule','cancel') ORDER BY rowid DESC LIMIT 1",[a.id]);
 if(!e)return null;
 const p=JSON.parse(e.payload_json);
 if(p.command!=='schedule_lesson'||!p.scheduled_on||p.scheduled_on<a.assigned_on||p.scheduled_on>a.due_on)return null;
 const held=progressFor(db,a).intro,current=isCurrentStandard(db,a.sop_revision_id);
 return {date:p.scheduled_on,time:p.scheduled_time,reason:p.reason,event_id:e.id,changed_at:e.occurred_at,pending:current&&!held&&['planned','in_progress'].includes(a.state),held,current};
}
// This subquery is a candidate filter only. The current authorized source,
// including newer moves/clears, must be resolved again before projection.
export const lessonCandidatesSql=overdue=>"SELECT DISTINCT entity_id FROM change_event WHERE entity_type='training_assignment' AND operation='update' AND json_extract(payload_json,'$.command')='schedule_lesson' AND json_extract(payload_json,'$.scheduled_on')<=?"+(overdue?"":" AND json_extract(payload_json,'$.scheduled_on')>=?");
export function lessonScheduleHistory(db,id){
 return rows(db,"SELECT id,payload_json,occurred_at FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' AND json_extract(payload_json,'$.command') IN('schedule_lesson','reschedule','cancel') ORDER BY rowid DESC LIMIT 30",[id]).flatMap(e=>{
  const p=JSON.parse(e.payload_json);
  return [{id:e.id,command:p.command,date:p.scheduled_on??null,time:p.scheduled_time??null,due_on:p.due_on??null,reason:p.reason,at:e.occurred_at}];
 });
}
// LC9.3E: each required observation is a stage of the same assignment.
// Its schedule is replayed from the change journal; actual attempts remain
// training_session rows. The last planned date at completion is preserved.
function observationPlan(db,id,stage,before=null){
 const e=one(db,"SELECT id,payload_json,occurred_at FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' AND (json_extract(payload_json,'$.command') IN('reschedule','cancel') OR (json_extract(payload_json,'$.command') IN('schedule_observation','add_observation') AND json_extract(payload_json,'$.stage_code')=?))"+(before===null?"":" AND rowid<?")+" ORDER BY rowid DESC LIMIT 1",[id,stage,...(before===null?[]:[before])]);
 if(!e)return null;
 const p=JSON.parse(e.payload_json);
 return ['schedule_observation','add_observation'].includes(p.command)?{event_id:e.id,date:p.scheduled_on,time:p.scheduled_time,reason:p.reason,changed_at:e.occurred_at}:null;
}
export function observationProgress(db,a,day,pr=progressFor(db,a)){
 if(!pr.supportOn)return [];
 const current=!!a.approval_json&&a.state!=='cancelled'&&isCurrentStandard(db,a.sop_revision_id);
 return pr.stages.filter(s=>s.phase==='followup').map(s=>{
  const attempts=pr.facts.filter(f=>f.stage_code===s.code),first=attempts.find(f=>f.result==='completed'),last=attempts.at(-1),done=!!first;
  const factEvent=first&&one(db,"SELECT rowid ordinal FROM change_event WHERE entity_type='training_session' AND entity_id=? AND operation='create' ORDER BY rowid LIMIT 1",[first.id]);
  const plan=done?(factEvent?observationPlan(db,a.id,s.code,factEvent.ordinal):null):observationPlan(db,a.id,s.code);
  const completed_on=first?.held_at.slice(0,10)??null,pending=current&&!done;
  const deadline=pr.followupDue,scheduled_on=plan?.date??null,last_outcome=last?instructionMeta(last)?.observation??null:null;
  return {code:s.code,label:s.label,additional:!!s.additional,deadline,scheduled_on,scheduled_time:plan?.time??null,event_id:plan?.event_id??null,reason:plan?.reason??null,changed_at:plan?.changed_at??null,pending,done,completed_on,last_at:last?.held_at??null,last_outcome,last_label:last?instructionOutcomeLabel(last):null,attempts:attempts.length,not_observed:attempts.filter(f=>instructionMeta(f)?.observation==='not_observed').length,needs_help:!done&&last_outcome==='needs_help',overdue:pending&&!!(scheduled_on&&scheduled_on<day||deadline&&deadline<day),planned_late:!!(scheduled_on&&deadline&&scheduled_on>deadline),completed_late:!!(completed_on&&(scheduled_on&&completed_on>scheduled_on||deadline&&completed_on>deadline))};
 });
}
export function observationHistory(db,id){
 return rows(db,"SELECT id,payload_json,occurred_at FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' AND json_extract(payload_json,'$.command') IN('schedule_observation','add_observation') ORDER BY rowid DESC LIMIT 100",[id]).map(e=>{const p=JSON.parse(e.payload_json);return {id:e.id,command:p.command,code:p.stage_code,date:p.scheduled_on,time:p.scheduled_time,reason:p.reason,at:e.occurred_at}});
}
export const supportCandidatesSql="SELECT DISTINCT assignment_id FROM training_session WHERE stage_code='support' AND result='completed' AND substr(held_at,1,10)<=?";
export function currentStandard(db,revisionId){
 const r=one(db,`SELECT r.*,d.operation_id,d.code,${REVISION_TITLE_SQL} title,d.archived FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=? AND d.kind=?`,[revisionId,'sop']);
 if(!r)return null;return {...r,source:JSON.parse(r.payload_json).source}
}
export function isCurrentStandard(db,revisionId){const r=currentStandard(db,revisionId);return !!(r&&r.state==='effective'&&!r.archived)}
export function certificateValid(db,id,day){const x=one(db,'SELECT * FROM mentor_credential WHERE id=?',[id]);return x&&x.kind==='certificate'&&within(day,x.issued_on,x.valid_until)&&beforeRevocation(x.revoked_at,day)?x:null}
export function latest(db,table,where,args,dayColumn){
 return one(db,'SELECT * FROM '+table+' WHERE '+where+' ORDER BY '+dayColumn+' DESC,recorded_at DESC,id DESC LIMIT 1',args)
}
export function latestVerification(db,id,kind){return latest(db,'training_verification','assignment_id=? AND kind=?',[id,kind],'evaluated_on')}
export function latestAssessment(db,id,kind){return latest(db,'assessment_session',"assignment_id=? AND assessment_kind=? AND state='confirmed'",[id,kind],'assessed_at')}
export function enrollmentTasks(db,enrollment){
 return rows(db,'SELECT * FROM training_program_task WHERE program_id=? ORDER BY position',[enrollment.program_id]).map(task=>{
  const shared=sharedTrainingTask(db,enrollment.id,task.id),a=latestTaskAssignment(db,shared?.enrollmentId||enrollment.id,shared?.taskId||task.id),result=latest(db,'training_task_result','enrollment_id=? AND task_id=?',[enrollment.id,task.id],'held_on');
  return {...task,assignment:a,result,shared,done:task.sop_revision_id?(preparationForEnrollment(db,enrollment.id)?preparationTrainingDone(db,a):a?.state==='completed'):result?.result==='completed'}
 })
}
export function latestTaskAssignment(db,enrollmentId,taskId){return one(db,"SELECT * FROM training_assignment WHERE enrollment_id=? AND program_task_id=? AND state<>'cancelled' ORDER BY assigned_on DESC,id DESC LIMIT 1",[enrollmentId,taskId])}
export function sharedTrainingTask(db,enrollmentId,taskId){
 const x=one(db,'SELECT p.internship_id enrollmentId,s.internship_task_id taskId FROM twi_preparation_shared s JOIN twi_preparation p ON p.id=s.preparation_id WHERE p.adaptation_id=? AND s.adaptation_task_id=?',[enrollmentId,taskId]);return x||null
}
export function preparationForEnrollment(db,id){return one(db,'SELECT * FROM twi_preparation WHERE adaptation_id=? OR safety_id=? OR internship_id=?',[id,id,id])}
export function preparationTrainingDone(db,a){
 if(!a||a.state==='cancelled')return false;const p=progressFor(db,a);return p.intro&&p.done.has('support')
}
