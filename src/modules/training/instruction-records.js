// LC9.3D. A protocol observation is not a competence grade. Native
// training_session remains the sole actual fact, including repeated attempts.
import {one,rows} from '../../core/primitives.js';
// All acknowledgments after recording are derived from immutable assignment
// events. The original training_session is never updated.
export const INSTRUCTION_OUTCOMES=Object.freeze({
 conducted:'Занятие проведено (без оценки навыка)',ready:'Выполнено',needs_work:'Требуется отработка',not_checked:'Не проверено',
 independent:'Самостоятельно',with_help:'С помощью',assigned:'Задание выдано',
 conforms:'Выполняет по СОП',needs_help:'Нужна помощь',not_observed:'Не удалось наблюдать'
});
export function instructionOutcomes(stage){
 const codes=stage?.phase==='practice'?['independent','with_help','not_checked']:stage?.phase==='followup'?['conforms','needs_help','not_observed']:stage?.phase==='support'?['assigned','needs_work']:['ready','needs_work','not_checked'];
 return codes.map(k=>[k,INSTRUCTION_OUTCOMES[k]]);
}
export function instructionOutcomeResult(stage,code){
 if(code==='conducted')return stage&&!stage.additional&&!['support','followup'].includes(stage.phase)?'completed':null;
 if(!stage||!instructionOutcomes(stage).some(([k])=>k===code))return null;
 return ['ready','independent','assigned','conforms'].includes(code)?'completed':'incomplete';
}
export const instructionMeta=f=>f?JSON.parse(f.steps_json||'{}').protocol??null:null;
export function instructionOutcomeLabel(f){
 const p=instructionMeta(f);return p?INSTRUCTION_OUTCOMES[p.observation]??f.result:f.result==='completed'?'Выполнено':'Не завершено';
}
// A batch can share both timestamps. UUIDs are identities, not sequence.
// Factual time comes first, then the native journal's registration order.
// During applyEvent the current fact is inserted before its event; place it
// after already registered facts of the same time without changing any row.
// Every caller aliases training_session as s.
export const trainingFactOrderSql=(descending=false)=>{
 const dir=descending?' DESC':' ASC';
 const ordinal="COALESCE((SELECT e.rowid FROM change_event e WHERE e.entity_type='training_session' AND e.entity_id=s.id AND e.operation='create' ORDER BY e.rowid LIMIT 1),9223372036854775807)";
 // When a recorded fact has no clock, order that assignment/day by registration order.
 const knownClock="CASE WHEN EXISTS (SELECT 1 FROM training_session d WHERE d.assignment_id=s.assignment_id AND d.stage_code IS NOT NULL AND d.held_at=substr(s.held_at,1,10)) THEN '' ELSE substr(s.held_at,12) END";
 return ['substr(s.held_at,1,10)',knownClock,ordinal,'s.recorded_at','s.rowid'].map(k=>k+dir).join(',');
};
export function participationFor(db,id){
 const fs=rows(db,'SELECT s.id,s.trainee_ack FROM training_session s WHERE s.assignment_id=? AND s.stage_code IS NOT NULL AND s.mentor_ack=1 ORDER BY '+trainingFactOrderSql(),[id]);
 const confirmed=new Map();
 for(const e of rows(db,"SELECT occurred_at,payload_json FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' AND json_extract(payload_json,'$.command')='confirm_participation' ORDER BY rowid",[id])){
  const p=JSON.parse(e.payload_json);for(const fact of p.fact_ids)confirmed.set(fact,e.occurred_at);
 }
 const confirmedIds=new Set(fs.filter(f=>f.trainee_ack===1||confirmed.has(f.id)).map(f=>f.id));
 return {pending:fs.filter(f=>!confirmedIds.has(f.id)).map(f=>f.id),total:fs.length,confirmed:confirmedIds.size,confirmedAt:confirmed,confirmedIds};
}
// Fixed internal SQL fragment: callers must alias training_session as s.
// Used for candidate selection and counts as well as notification checks.
export const pendingParticipationPredicate="s.stage_code IS NOT NULL AND s.mentor_ack=1 AND s.trainee_ack=0 AND NOT EXISTS (SELECT 1 FROM change_event e JOIN json_each(e.payload_json,'$.fact_ids') f WHERE e.entity_type='training_assignment' AND e.entity_id=s.assignment_id AND e.operation='update' AND json_extract(e.payload_json,'$.command')='confirm_participation' AND f.value=s.id)";
export function pendingParticipation(db,id){
 return !!one(db,'SELECT s.id FROM training_session s WHERE s.assignment_id=? AND '+pendingParticipationPredicate+' LIMIT 1',[id]);
}
export function participationFacts(db,id,facts){
 const p=participationFor(db,id);
 return facts.map(f=>({...f,trainee_confirmed:p.confirmedIds.has(f.id),confirmed_at:p.confirmedAt.get(f.id)??null}));
}
