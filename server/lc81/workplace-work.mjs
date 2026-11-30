// E3.3: a QR is navigation, never a new grant, assignment or fact.
// Use only the already authorized placement and native domain record access.
import {one,rows,isId} from '../../src/core/primitives.js';
import {currentStandard,observationProgress} from '../../src/modules/training/training-facts.js';
import {pendingParticipation} from '../../src/modules/training/instruction-records.js';
import {AUDIT_CODE} from '../../src/modules/training/domain.js';
import {PilotError} from '../lc74-store.mjs';
import {recordAccess} from './center-commands.mjs';
import {qualityOptions} from './quality-commands.mjs';
import {workplaceQrView,resolvePlacement} from './workplace-qr.mjs';
const unavailable=()=>new PilotError(404,'Назначение рабочего места недоступно. Обновите список.');
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const name=(a,id)=>(a.read('person.read_basic',id)||a.read('person.read_directory',id))?.data.display_name??null;
function authorizedSource(db,wa,a,view,t){
 if(!t?.source_sha256||!t.approval_json||t.state==='cancelled'||!recordAccess(db,a,'training',t.id))return null;
 const r=currentStandard(db,t.sop_revision_id),op=wa.siteRead('operation.read',t.operation_id)?.data;
 if(!r||r.archived||!['effective','superseded'].includes(r.state)||r.operation_id!==t.operation_id||r.source?.sha256!==t.source_sha256||!op)return null;
 // Require the SAME document and operation in the authorized current
 // workplace list. Another SOP of the same operation is not a substitute.
 const g=view.groups.find(g=>g.id===t.operation_id),doc=g?.items.find(d=>d.document_id===r.document_id);
 if(!doc||op.unit_id!==view.workplace.unit.id)return null;
 const placement=resolvePlacement({effective_count:1,passport_place:r.workplace_id,operation_place:op.workplace_id,unit_id:op.unit_id},wa.siteRead);
 if(placement.reason||placement.id!==view.workplace.id)return null;
 return {assignment_id:t.id,assignment_rev:t.rev,revision_id:r.id,version_no:r.version_no,current_revision_id:doc.revision_id,current:r.id===doc.revision_id&&r.state==='effective',operation:g.name,code:doc.code,trainee:name(a,t.trainee_id),mentor:name(a,t.mentor_id)};
}
function trainingItem(db,wa,a,v,t){
 if(!a.personId||![t?.trainee_id,t?.mentor_id].includes(a.personId)||t.state==='cancelled')return null;
 if(t.state==='completed'&&!observationProgress(db,t,a.day).some(o=>o.pending)&&!(a.personId===t.trainee_id&&pendingParticipation(db,t.id)))return null;
 const source=authorizedSource(db,wa,a,v,t);
 return source?{type:'training',id:t.id,date:t.due_on,state:t.state,...source,can_sop:source.current&&a.allows('training.read_sop',t.id,recordAccess(db,a,'training',t.id).resource)}:null;
}
function auditItem(db,wa,a,v,s){
 if(!a.personId||!s||s.owner_id!==a.personId||s.kind!=='audit'||s.source_type!=='training_assignment'||s.state!=='planned'||!recordAccess(db,a,'schedule',s.id))return null;
 const t=one(db,'SELECT * FROM training_assignment WHERE id=?',[s.source_id]),source=authorizedSource(db,wa,a,v,t);
 if(!source)return null;
 return {type:'audit',id:s.id,rev:s.rev,date:s.due_on,state:s.state,...source,can_record:a.permissions.includes('audit.read')&&a.permissions.includes('audit.create')};
}
export function workplaceWork(db,wa,a,place,view=null){
 const v=view??workplaceQrView(db,wa,place),out={training:[],audits:[]};
 if(!a.personId||!v.groups.length)return out;
 // Narrow by personal responsibility before expensive scoped record checks.
 if(a.permissions.includes('training.read')&&a.permissions.includes('training.detail')){
  for(const t of rows(db,"SELECT * FROM training_assignment WHERE state IN('planned','in_progress','completed') AND approval_json IS NOT NULL AND source_sha256 IS NOT NULL AND (trainee_id=? OR mentor_id=?) ORDER BY due_on,id",[a.personId,a.personId])){
   if(!v.groups.some(g=>g.id===t.operation_id))continue;
   const item=trainingItem(db,wa,a,v,t);if(item)out.training.push(item);
  }
  if(a.permissions.includes('calendar.read')&&a.permissions.includes('calendar.detail')){
   for(const s of rows(db,"SELECT * FROM schedule_event WHERE kind='audit' AND source_type='training_assignment' AND state='planned' AND owner_id=? ORDER BY due_on,id",[a.personId])){
    const item=auditItem(db,wa,a,v,s);if(item)out.audits.push(item);
   }
  }
 }
 return out;
}
export function requireWorkplaceWork(db,wa,a,place,type,id){
 if(!isId(place)||!isId(id)||!['training','audit'].includes(type))throw unavailable();
 const v=workplaceQrView(db,wa,place),item=type==='training'?trainingItem(db,wa,a,v,one(db,'SELECT * FROM training_assignment WHERE id=?',[id])):auditItem(db,wa,a,v,one(db,'SELECT * FROM schedule_event WHERE id=?',[id]));
 if(!item)throw unavailable();
 return item;
}
export function workplaceAuditOptions(db,wa,a,place,id){
 const item=requireWorkplaceWork(db,wa,a,place,'audit',id);
 must(item.can_record,403,'Регистрация аудита недоступна');
 const d=qualityOptions(db,a,'audit',{assignmentId:item.assignment_id,rc1Only:true});
 return {...d,workplace_work:item};
}
export function requireWorkplaceAuditCommand(db,wa,a,f){
 must(exact(f,['workplace_id','schedule_id','expected_revision','audit'])&&Number.isSafeInteger(f.expected_revision),400,'Неверный контекст планового аудита');
 const o=workplaceAuditOptions(db,wa,a,f.workplace_id,f.schedule_id),item=o.workplace_work;
 must(item.rev===f.expected_revision,409,'План аудита изменился');
 const b=f.audit,x=o.assignments.find(t=>t.id===item.assignment_id);
 must(b&&x&&b.assignment_id===x.id&&x.sessions.some(s=>s.id===b.session_id)&&o.methods.some(m=>m.id===b.method_id&&m.method_code===AUDIT_CODE&&m.criteria.length===20),403,'Источник или методика планового аудита недоступны');
 // No implicit completion; the existing native calendar command links the fact.
 return b;
}
