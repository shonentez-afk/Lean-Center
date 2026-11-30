// LC9.3D. A protocol observation is not a competence grade. Native
// training_session remains the sole actual fact, including repeated attempts.
import {one,rows} from '../../core/primitives.js';
// All acknowledgments after recording are derived from immutable assignment
// events. The original training_session is never updated.
export const INSTRUCTION_OUTCOMES=Object.freeze({
 ready:'Выполнено',needs_work:'Требуется отработка',not_checked:'Не проверено',
 independent:'Самостоятельно',with_help:'С помощью',assigned:'Задание выдано',
 conforms:'Выполняет по СОП',needs_help:'Нужна помощь',not_observed:'Не удалось наблюдать'
});
export function instructionOutcomes(stage){
 const codes=stage?.phase==='practice'?['independent','with_help','not_checked']:stage?.phase==='followup'?['conforms','needs_help','not_observed']:stage?.phase==='support'?['assigned','needs_work']:['ready','needs_work','not_checked'];
 return codes.map(k=>[k,INSTRUCTION_OUTCOMES[k]]);
}
export function instructionOutcomeResult(stage,code){
 if(!stage||!instructionOutcomes(stage).some(([k])=>k===code))return null;
 return ['ready','independent','assigned','conforms'].includes(code)?'completed':'incomplete';
}
export const instructionMeta=f=>f?JSON.parse(f.steps_json||'{}').protocol??null:null;
export function instructionOutcomeLabel(f){
 const p=instructionMeta(f);return p?INSTRUCTION_OUTCOMES[p.observation]??f.result:f.result==='completed'?'Выполнено':'Не завершено';
}
export function participationFor(db,id){
 const fs=rows(db,'SELECT id,trainee_ack FROM training_session WHERE assignment_id=? AND stage_code IS NOT NULL AND mentor_ack=1 ORDER BY held_at,recorded_at,id',[id]);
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
