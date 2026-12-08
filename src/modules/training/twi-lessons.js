// Durable lesson identity reconstructed from the native journal. The ID
// of the first scheduling event survives moves; cancellation ends it.
// Recording explicitly names a lesson; no date-based matching.
import {one,rows,isId,invariant} from '../../core/primitives.js';
export const lessonStage=code=>typeof code==='string'&&code!=='support'&&!/^(follow|extra)/.test(code);
export function twiLessons(db,assignmentId){
 if(!isId(assignmentId))return [];
 const events=rows(db,`SELECT e.rowid ordinal,e.id,e.entity_type,e.entity_id,e.payload_json,NULL held_at,NULL stage_code
 FROM change_event e WHERE e.entity_type='training_assignment' AND e.entity_id=? AND e.operation='update' AND json_extract(e.payload_json,'$.command') IN('schedule_lesson','reschedule','cancel')
 UNION ALL
 SELECT e.rowid ordinal,e.id,e.entity_type,e.entity_id,e.payload_json,s.held_at,s.stage_code FROM training_session s JOIN change_event e ON e.entity_type='training_session' AND e.entity_id=s.id AND e.operation='create' WHERE s.assignment_id=? AND s.stage_code IS NOT NULL
 ORDER BY ordinal`,[assignmentId,assignmentId]);
 const result=new Map();let active=null,sequence=0;
 const create=(id,legacy=false)=>{const r={id,assignment_id:assignmentId,number:++sequence,state:'planned',planned_on:null,planned_time:null,session_id:null,held_at:null,fact_ids:[],legacy};result.set(id,r);return r};
 const close=()=>{if(active&&active.state==='planned')active.state='cancelled';active=null};
 for(const e of events){
  const p=JSON.parse(e.payload_json);
  if(e.entity_type==='training_assignment'){
   if(p.command!=='schedule_lesson'||!p.scheduled_on){close();continue}
   if(!active||active.state!=='planned')active=create(e.id);
   active.planned_on=p.scheduled_on;active.planned_time=p.scheduled_time??null;continue;
  }
  if(!lessonStage(e.stage_code))continue;
  const explicit=isId(p.lesson_id),id=explicit?p.lesson_id:e.entity_id;
  // Old entries had no explicit linkage. Never match their dates to plans.
  if(!explicit&&active?.state==='planned'){active.state='unresolved';active=null}
  const r=result.get(id)||create(id,!explicit);
  if(r.state==='cancelled'||r.state==='unresolved')continue;
  if(!r.session_id){r.session_id=e.entity_id;r.held_at=e.held_at;r.state='held'}
  r.fact_ids.push(e.entity_id);
  if(active?.id===id)active=null;
 }
 return [...result.values()];
}
export const pendingTwiLesson=(db,id)=>twiLessons(db,id).find(x=>x.state==='planned')??null;
export function validateLessonFact(db,assignmentId,lessonId,heldAt,stageCode){
 invariant(isId(lessonId)&&lessonStage(stageCode)&&typeof heldAt==='string','Неверная связь факта занятия TWI');
 const r=twiLessons(db,assignmentId).find(x=>x.id===lessonId);
 if(r){
  invariant(!r.legacy&&(r.state==='planned'||r.state==='held'&&r.held_at.slice(0,10)===heldAt.slice(0,10)),'Занятие отменено, не определено или относится к другой дате протокола');
 }else{
  invariant(!one(db,"SELECT id FROM change_event WHERE id=? OR (entity_type='training_session' AND json_extract(payload_json,'$.lesson_id')=?) LIMIT 1",[lessonId,lessonId]),'ID занятия принадлежит другому источнику');
 }
}
export function auditLessonId(db,scheduleId){
 // A replan creates the replacement schedule with the journal event ID.
 const event=one(db,`SELECT payload_json FROM change_event WHERE entity_type='schedule_event' AND ((entity_id=? AND (operation='create' OR json_extract(payload_json,'$.command')='bind_lesson')) OR (id=? AND json_extract(payload_json,'$.command')='replan')) AND json_type(payload_json,'$.lesson_id')='text' ORDER BY rowid DESC LIMIT 1`,[scheduleId,scheduleId]);
 const id=event&&JSON.parse(event.payload_json).lesson_id;return isId(id)?id:null;
}
export function boundAuditLesson(db,s){
 const id=auditLessonId(db,s.id);return id?twiLessons(db,s.source_id).find(x=>x.id===id)??null:null;
}
export function availableAuditLesson(db,assignmentId,id){
 const r=twiLessons(db,assignmentId).find(x=>x.id===id);return r&&['planned','held'].includes(r.state)?r:null;
}
// held_at is a date or portal-local datetime (no UTC suffix), not an
// instant. Preserve its civil day; do not guess an offset or manufacture time.
export const auditCivilDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}(?:$|T\d{2}:\d{2}$)/.test(value)?value.slice(0,10).split('-').reverse().join('.'):'—';
export const lessonCaption=r=>[r.legacy?'Архивная запись TWI №'+r.number:'Занятие TWI №'+r.number,auditCivilDate(r.held_at||r.planned_on),r.legacy?'Границы занятия не зафиксированы':({held:'Проведено',planned:'Запланировано',cancelled:'Отменено',unresolved:'Связь с фактом не подтверждена'}[r.state]||'Недоступно')].join(' · ');
export function lessonView(r){
 if(!r)return null;
 const {fact_ids,...v}=r;return {...v,fact_count:fact_ids.length,label:lessonCaption(r)};
}
