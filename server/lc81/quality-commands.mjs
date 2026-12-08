// LC8.1: actual observations, self-evaluation and corrective work.
// All scoring, duplicate detection and effectiveness rules are from LC4/LC5.
import {createHash} from 'node:crypto';
import {one,rows,isId,uuid,canonical,applyEvent} from '../../src/core/db.js';
import {auditMethods,trainingMethods,practicalMethods,practicalCriteria,selfLevelsForMethod,AUDIT_CODE,AUDIT_STANDARD_CODE,SELF_CODE,methodLabel} from '../../src/modules/training/domain.js';
import {RC1_CRITERIA} from '../../src/modules/training/builtin-forms.js';
import {SELF_V03,PRACTICAL_V03} from '../../src/modules/training/standard-v03.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {workingSelfMethod,selfLevels as lc9SelfLevels,selfAttempt,validSelfValue} from '../../src/modules/training/self-plan.js';
import {auditDetails,actionRows,instructorRetrainingCandidate,actionStatus,actionSource,actionSourceOf,evidenceForAction,practicalEvidenceForAction,ACTION_KINDS,ACTION_STATES,RESPONSE_LABELS} from '../../src/modules/training/audit-domain.js';
import {sopEvidence} from '../../src/modules/library/sop-assessment-review.js';
import {historyAllowed,isHistoricalRC1} from './rc1-history.mjs';
import {evaluationAccess} from './sop-evaluation-commands.mjs';
import {ACTION_VERIFY_DATE_BASIS} from '../../src/modules/training/action-calendar.js';
import {auditResource,selfResource,developmentResource,practicalResource,taskResource,trainingAssignmentResource,personWorkResource,programResource} from './read-policy.mjs';
import {PilotError} from '../lc74-store.mjs';
import {getReceipt,addReceipt} from './library-receipts.mjs';
import {confirmedWorkSchedule,taskRecipientLabel} from './lc9-org-links.mjs';
import {siteClock,zoneOffset} from './site-clock.mjs';
import {taskOwnershipEvents,previousTaskOwner,taskReviewEmployment,taskResultReview} from '../../src/modules/training/task-ownership.js';
import {boundAuditLesson,lessonView} from '../../src/modules/training/twi-lessons.js';
import {currentStandard} from '../../src/modules/training/training-facts.js';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const txt=(s,n=2000)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const string=(s,n=2000)=>typeof s==='string'&&s.length<=n;
const who=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
const name=(a,id)=>who(a,id)?.data.display_name??null;
const allowed=(a,k,id,r)=>!!r&&a.allows(k,id,r);
const site=(db,a,k)=>{const r=programResource(db);return !!r&&allowed(a,k,r.units[0],r)};
const find=(db,t,id)=>isId(id)?one(db,'SELECT * FROM '+t+' WHERE id=?',[id]):null;
const join=(r,extra)=>r&&extra?{...r,units:[...new Set([...r.units,...extra.units])]}:null;
// Presentation guidance for the trainer; the approved checklist and scores are unchanged.
const trainerObservationTips = [
 "После занятия разберите с инструктором, чего не хватало на рабочем месте. На следующем занятии проверьте готовность до начала показа.",
 "Сверьте с инструктором назначение и срок в плане обучения. Если срок не определён, договоритесь, когда его внести.",
 "После занятия обсудите, как инструктор может помочь обучаемому освоиться. На следующем наблюдении обратите внимание на начало занятия.",
 "После занятия предложите инструктору начинать с названия процедуры и короткого объяснения, где она применяется.",
 "После занятия обсудите с инструктором, как он может выяснить исходный опыт обучаемого до показа. Самостоятельно опрашивать участников в ходе аудита не нужно.",
 "Разберите, что закрывало обзор. С инструктором выберите безопасную позицию, с которой видны руки и рабочая зона.",
 "Попросите инструктора подготовить короткое вступление: зачем нужна операция, какой результат ожидается и как будет устроено обучение.",
 "Сверьте показ с СОП. Предложите инструктору отрепетировать полный показ с проговариванием этапов.",
 "Отметьте пропущенные ключевые моменты по СОП. После занятия разберите с инструктором, в каком месте показа их выделить.",
 "Запишите, для каких ключевых моментов не прозвучала причина. После занятия разберите эти места с инструктором по СОП.",
 "Отметьте, где показ прервался или темп мешал наблюдать. Согласуйте с инструктором повторный показ полного цикла.",
 "Если обучаемому не дали выполнить операцию, согласуйте с инструктором пробу под его наблюдением на следующем занятии.",
 "Запишите, какие этапы обучаемый не проговорил. После занятия предложите инструктору проверить это на следующей практике.",
 "Сверьте, какие ключевые моменты не прозвучали. Согласуйте с инструктором их проверку при следующем выполнении.",
 "Отметьте, какие причины не прозвучали. Согласуйте с инструктором, когда он проверит понимание этих причин в ходе обучения.",
 "После занятия обсудите с инструктором, как давать короткую обратную связь и отмечать конкретные успехи обучаемого.",
 "После занятия обсудите, как выделить время на вопросы обучаемого в конце занятия. При аудите не подсказывайте и не вмешивайтесь.",
 "Уточните с инструктором, кто действительно доступен для помощи. Договоритесь, чтобы на следующем занятии обучаемому назвали этого человека.",
 "Сверьте, есть ли дата контроля в плане. Если её нет, согласуйте с инструктором срок и способ проверки.",
 "Если нужна дополнительная отработка, согласуйте с инструктором конкретный шаг, срок и повторную проверку."
];
export const trainerAuditTip=(position,question)=>RC1_CRITERIA[position-1]?.question===question ? trainerObservationTips[position-1] : 'Зафиксируйте факт и определите, что обсудить с инструктором после занятия.';
const METHODS=Object.freeze({rc1:{code:AUDIT_CODE,payload:{format:'lean-audit-checklist-v1',title:'Аудит 1-го уровня',source_sha256:createHash('sha256').update(canonical(RC1_CRITERIA)).digest('hex'),criteria:RC1_CRITERIA.map(({rc1_id,...q})=>q)}},self:{code:SELF_CODE,payload:SELF_V03}});
function emit(db,a,t,id,operation,rev,payload,action){
 const e=uuid();try{applyEvent(db,{id:e,entity_type:t,entity_id:id,operation,expected_revision:rev,payload,occurred_at:a.at})}
 catch(err){throw new PilotError(422,'Проверка: '+String(err.message||'ошибка').split('\n')[0].slice(0,300))}
 a.audit(action,e);return {id,rev:one(db,'SELECT rev FROM '+t+' WHERE id=?',[id]).rev};
}
const activeMethods=(db,kind)=>(kind==='audit'?auditMethods(db):trainingMethods(db,SELF_CODE)).filter(m=>m.state==='active');
const auditTitle=db=>isCleanLc9(db)?'Аудит первого уровня':'Аудит 1-го уровня';
const methodView=(db,m)=>({id:m.id,label:m.method_code===AUDIT_CODE?auditTitle(db)+' · версия '+m.version_no:methodLabel(m),method_code:m.method_code,criteria:practicalCriteria(db,m.id).map(q=>({id:q.id,position:q.position,section:q.section_code,question:q.question})),...(m.method_code===SELF_CODE?{levels:selfLevelsForMethod(db,m.id)}:{})});
// Match the approved twenty questions, their order and the original sections.
// Titles and internal codes are not a reason to migrate historical methods.
export function workingAuditMethod(db,m){
 if(!m||m.method_code!==AUDIT_CODE||m.state!=='active'||m.legacy_context_json)return false;
 const c=practicalCriteria(db,m.id);
 return c.length===RC1_CRITERIA.length&&c.every((q,i)=>q.position===RC1_CRITERIA[i].code&&q.section_code===RC1_CRITERIA[i].section&&q.question===RC1_CRITERIA[i].question);
}
export function seedWorkingAudit(db,at){
 if(activeMethods(db,'audit').some(m=>workingAuditMethod(db,m)))return;
 must(!activeMethods(db,'audit').some(m=>m.method_code===AUDIT_CODE),409,'Действующая методика аудита не совпадает с утверждёнными 20 вопросами');
 const p={...METHODS.rc1.payload,title:auditTitle(db),source_sha256:createHash('sha256').update(canonical(METHODS.rc1.payload.criteria)).digest('hex')};
 applyEvent(db,{id:uuid(),entity_type:'checklist_version',entity_id:uuid(),operation:'create',expected_revision:0,payload:p,occurred_at:at});
}
export function seedWorkingPractical(db,at){
 const methods=practicalMethods(db).filter(m=>m.state==='active');
 if(methods.length){
  const c=methods.length===1?practicalCriteria(db,methods[0].id):[];
  must(methods.length===1&&!methods[0].legacy_context_json&&canonical(JSON.parse(methods[0].methodology_json))===canonical(PRACTICAL_V03)&&c.length===PRACTICAL_V03.criteria.length&&c.every((q,i)=>q.position===PRACTICAL_V03.criteria[i].code&&q.section_code===PRACTICAL_V03.criteria[i].section&&q.question===PRACTICAL_V03.criteria[i].question),409,'Действующая практическая оценка не совпадает с утверждённым чек-листом');
  return;
 }
 applyEvent(db,{id:uuid(),entity_type:'checklist_version',entity_id:uuid(),operation:'create',expected_revision:0,payload:PRACTICAL_V03,occurred_at:at});
}
export function seedWorkingSelf(db,at){
 const methods=activeMethods(db,'self');if(methods.length===1&&workingSelfMethod(db,methods[0].id))return;
 must(!methods.length,409,'Действующая самооценка не совпадает с приложением 14');
 applyEvent(db,{id:uuid(),entity_type:'checklist_version',entity_id:uuid(),operation:'create',expected_revision:0,payload:SELF_V03,occurred_at:at});
}
export function installMentorMethod(db,a,f){
 must(a.personId&&site(db,a,'mentor.method.install')&&exact(f,['kind'])&&Object.hasOwn(METHODS,f.kind),403,'Установка методики недоступна');
 const m=METHODS[f.kind];must(!trainingMethods(db,m.code).some(x=>x.state==='active'),409,'Действующая методика уже зарегистрирована; замена отдельно');
 const payload=f.kind==='rc1'?{...m.payload,source_sha256:createHash('sha256').update(canonical(m.payload.criteria)).digest('hex')}:m.payload;
 return emit(db,a,'checklist_version',uuid(),'create',0,payload,'mentor.method.install');
}
function auditCreateResource(db,a,t,on){
 if(!t||!a.personId||a.personId===t.mentor_id||a.personId===t.trainee_id)return null;
 return trainingAssignmentResource(db,t.id,a.day,[a.personId],on);
}
export function qualityOptions(db,a,kind,{assignmentId=null}={}){
 must(['audit','self'].includes(kind),400,'Неизвестный раздел');
 const methods=activeMethods(db,kind).filter(m=>kind!=='audit'||workingAuditMethod(db,m)).map(m=>methodView(db,m)),missing=kind==='self'&&!methods.length?['self']:[];
 const out={day:a.day,methods,installable:a.personId&&site(db,a,'mentor.method.install')?missing:[]};
 if(kind==='audit'){
  must(isId(assignmentId)&&a.permissions.includes('audit.read'),403,'Аудиты недоступны вне назначения');
  out.assignments=a.personId&&a.permissions.includes('audit.create')?rows(db,"SELECT * FROM training_assignment WHERE state<>'cancelled' AND approval_json IS NOT NULL"+(assignmentId?" AND id=?":"")+" ORDER BY assigned_on DESC,id",assignmentId?[assignmentId]:[]).filter(t=>a.read('training.read',t.id)&&allowed(a,'audit.create',t.id,auditCreateResource(db,a,t,a.day))&&allowed(a,'audit.read',t.id,auditCreateResource(db,a,t,a.day))).flatMap(t=>{
   const sessions=rows(db,'SELECT id,stage_code,held_at FROM training_session WHERE assignment_id=? AND stage_code IS NOT NULL ORDER BY held_at,id',[t.id]);return sessions.length?[{id:t.id,rev:t.rev,label:(name(a,t.mentor_id)||'Инструктор')+' · '+(a.read('operation.read',t.operation_id)?.data.name||'Операция')+' · '+t.assigned_on,sessions}]:[];
  }):[];
 }else{
  must(a.permissions.includes('self.read'),403,'Самооценка недоступна');
  out.can_create=!!a.personId&&allowed(a,'self.create',a.personId,selfResource(db,{person_id:a.personId,evaluated_on:a.day},a.day));
 }
 return out;
}
export function createAudit(db,a,f){
 must(a.personId&&exact(f,['assignment_id','assignment_rev','method_id','session_id','observed_on','responses','feedback'])&&[f.assignment_id,f.method_id,f.session_id].every(isId)&&Number.isSafeInteger(f.assignment_rev)&&date(f.observed_on)&&f.observed_on<=a.day&&Array.isArray(f.responses)&&f.responses.length<=100&&txt(f.feedback),400,'Неверный аудит');
 const t=find(db,'training_assignment',f.assignment_id),r=auditCreateResource(db,a,t,f.observed_on);
 must(t&&a.read('training.read',t.id)&&allowed(a,'audit.create',t.id,r)&&allowed(a,'audit.read',t.id,r),403,'Аудит выходит за область полномочий');
 must(t.rev===f.assignment_rev,409,'Назначение изменилось');
 must(activeMethods(db,'audit').some(x=>x.id===f.method_id&&workingAuditMethod(db,x)),422,'Методика недоступна');
 // Native event preserves exact ordered responses and deduplicates an observation.
 return emit(db,a,'audit_session',uuid(),'create',0,{...f,command:'observe_lc5',auditor_id:a.personId},'audit.create');
}
export function createSelf(db,a,f){
 must(a.personId&&exact(f,['method_id','evaluated_on','place','responses','feedback'])&&isId(f.method_id)&&date(f.evaluated_on)&&f.evaluated_on<=a.day&&txt(f.place)&&string(f.feedback)&&Array.isArray(f.responses)&&f.responses.length<=100,400,'Неверная самооценка');
 must(workingSelfMethod(db,f.method_id)&&f.responses.length===16&&f.responses.every(x=>validSelfValue(x.value)),422,'Самооценка TWI: все 16 ответов, уровень 1–3 или «Пока не могу оценить»');
 const r=selfResource(db,{person_id:a.personId,evaluated_on:f.evaluated_on},a.day);
 must(allowed(a,'self.create',a.personId,r)&&allowed(a,'self.read',a.personId,r),403,'Самооценка недоступна');
 return emit(db,a,'mentor_self_evaluation',uuid(),'create',0,{...f,person_id:a.personId},'self.create');
}
export function voidAudit(db,a,f){
 must(a.personId&&exact(f,['id','expected_revision','reason'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&txt(f.reason),400,'Укажите основание аннулирования');
 const t=find(db,'audit_session',f.id),r=auditResource(db,t,a.day);
 must(t&&!isHistoricalRC1(db,t.id)&&a.read('audit.read',t.id)&&a.personId!==t.mentor_id&&a.personId!==t.trainee_id&&allowed(a,'audit.void',t.id,r),403,'Аудит недоступен');
 must(t.rev===f.expected_revision&&t.state==='final',409,'Аудит изменён');
 return emit(db,a,'audit_session',t.id,'update',t.rev,{command:'void',reason:f.reason},'audit.void');
}
// Links are read projections, not delegated authority. Recheck both the
// audit/assessment and the independently scoped task for every direction.
function visibleAuditRoute(db,a,id){
 if(!id)return null;
 const t=find(db,'audit_session',id),r=auditResource(db,t,a.day);
 return t&&!isHistoricalRC1(db,id)&&a.read('audit.read',id)&&allowed(a,'audit.detail',id,r)?{type:'audit',id}:null;
}
function visibleSopEvaluationRoute(db,a,kind,id){
 return id&&evaluationAccess(db,a,kind,id)?{type:kind,id}:null;
}
function auditRelatedTasks(db,a,id){
 const ids=rows(db,`SELECT a.id FROM action_item a JOIN finding f ON f.id=a.finding_id JOIN audit_response ar ON ar.id=f.audit_response_id WHERE ar.audit_id=?
 UNION SELECT action_id AS id FROM action_verification WHERE audit_id=? ORDER BY id`,[id,id]);
 return ids.flatMap(({id:taskId})=>{
  const task=actionRows(db,taskId)[0],r=taskResource(db,task,a.day);
  if(!task||!a.read('task.read',taskId)||!allowed(a,'task.detail',taskId,r))return [];
  const state=actionStatus(db,task);
  return [{id:taskId,title:task.title,state,state_label:ACTION_STATES[state],relation:task.audit_id===id?'source':'verification'}];
 });
}
export function qualityDetail(db,a,kind,id){
 if(kind==='audit'){
  const t=find(db,'audit_session',id),r=auditResource(db,t,a.day);
  must(t&&!isHistoricalRC1(db,t.id)&&a.read('audit.read',id)&&allowed(a,'audit.detail',id,r),404,'Аудит недоступен; исторический RC1 открывается в архиве');
  const d=auditDetails(db,id);
  // Only new bound plans get the extra display projection. Never rewrite a
  // historical audit or infer an earlier lesson from a matching date.
  const plan=isCleanLc9(db)&&one(db,'SELECT * FROM schedule_event WHERE completed_audit_id=?',[id]),bound=plan&&boundAuditLesson(db,plan),standard=bound&&currentStandard(db,t.standard_revision_id);
  const lesson=bound&&bound.session_id===t.training_session_id&&bound.state==='held'?{...lessonView(bound),instructor:name(a,t.mentor_id),operation:a.read('operation.read',t.operation_id)?.data.name??null,sop:standard?{revision_id:t.standard_revision_id,code:standard.code,title:standard.title,version_no:standard.version_no}:null}:null;
  return {id,rev:t.rev,state:t.state,date:t.observed_at,...(lesson?{lesson}:{}),mentor:name(a,t.mentor_id),auditor:name(a,t.auditor_id),operation:a.read('operation.read',t.operation_id)?.data.name??null,method:d.method_code,method_label:d.method_code===AUDIT_CODE?auditTitle(db):d.method_code===AUDIT_STANDARD_CODE?'Историческая оценка · приложение 13':'Историческая методика',version:d.version_no,summary:t.summary,void_reason:t.void_reason,stats:d.stats,questions:d.questions.map(q=>({id:q.id,position:q.position,section:q.section_code,question:q.question,response:q.response,note:q.note,recommendation:isCleanLc9(db)&&d.method_code===AUDIT_CODE?(q.response==='no'?trainerAuditTip(q.position,q.question):''):q.recommendation,response_id:q.response_id})),labels:RESPONSE_LABELS,can_void:!!a.personId&&t.state==='final'&&a.personId!==t.mentor_id&&a.personId!==t.trainee_id&&allowed(a,'audit.void',id,r),can_task:!!a.personId&&t.state==='final'&&allowed(a,'task.create',id,r),...(isCleanLc9(db)?{related_tasks:auditRelatedTasks(db,a,id)}:{})};
 }
 must(kind==='self',400,'Неизвестный вид');
 const s=find(db,'mentor_self_evaluation',id),r=selfResource(db,s,a.day);
 must(s&&a.read('self.read',id)&&allowed(a,'self.detail',id,r),404,'Самооценка недоступна');
 const answers=JSON.parse(s.responses_json),method=one(db,'SELECT version_no FROM checklist_version WHERE id=?',[s.method_id]),attempt=selfAttempt(db,id);
 must(attempt,404,'Самооценка недоступна вне назначения');
 return {id,date:s.evaluated_on,person_name:s.person_name,place:s.place,feedback:s.feedback,review_feedback:attempt.feedback,reviewed_at:attempt.reviewed_at,disposition:attempt.disposition,plan_id:attempt.schedule_id,attempt_no:attempt.attempt_no,role:attempt.role,version:method.version_no,levels:lc9SelfLevels,unassessed_label:'Пока не могу оценить',questions:practicalCriteria(db,s.method_id).map(q=>({id:q.id,position:q.position,section:q.section_code,question:q.question,value:answers.find(x=>x.criterion_id===q.id)?.value??null,note:answers.find(x=>x.criterion_id===q.id)?.note??''})),can_task:!!a.personId&&allowed(a,'task.create',id,r)};
}
// Source references are resolved server-side, not accepted as display labels,
// person identities or permission attributes from the browser.
function sourceFor(db,a,s){
 if(s===null)return {resource:null,subject_id:null,response_id:null,link:null,label:'Самостоятельная задача',kinds:['corrective']};
 must(exact(s,['kind','id','criterion_id'])&&isId(s.id)&&(s.criterion_id===null||string(s.criterion_id,150)),400,'Неверный источник');
 if(s.kind==='audit'){
  const t=find(db,'audit_session',s.id),r=auditResource(db,t,a.day);
  must(t&&!isHistoricalRC1(db,t.id)&&t.state==='final'&&a.read('audit.read',t.id)&&allowed(a,'audit.detail',t.id,r),404,'Аудит недоступен');
  const q=one(db,"SELECT r.id,c.question FROM audit_response r JOIN checklist_criterion c ON c.id=r.criterion_id WHERE r.audit_id=? AND r.criterion_id=? AND r.response='no'",[t.id,s.criterion_id]);
  must(q,422,'Выберите подтверждённое отклонение');
  return {resource:r,subject_id:t.mentor_id,response_id:q.id,link:null,label:q.question,kinds:['corrective','instructor_training','development']};
 }
 let r=null,kinds=['corrective','development'],subject=null;
 if(s.kind==='self_eval'){
  const x=find(db,'mentor_self_evaluation',s.id);r=selfResource(db,x,a.day);
  must(x&&a.read('self.read',x.id)&&allowed(a,'self.detail',x.id,r),404,'Самооценка недоступна');subject=x.person_id;
 }else if(s.kind==='practical'){
  const x=find(db,'assessment_session',s.id);r=practicalResource(db,x,a.day);
  must(x&&x.assessment_kind==='practical'&&a.read('training.read',x.assignment_id)&&allowed(a,'training.detail',x.assignment_id,r),404,'Практическая оценка недоступна');
  subject=x.person_id;if(x.conclusion==='not_meet')kinds.push('trainee_training');
 }else if(['sop_evaluation','weighted_sop'].includes(s.kind)){
  r=evaluationAccess(db,a,s.kind,s.id);must(r&&s.criterion_id!==null,404,'Оценка СОП недоступна');kinds=['corrective'];
 }else if(s.kind==='development_goal'){
  const g=find(db,'development_goal',s.id),p=g&&find(db,'development_plan',g.plan_id);r=developmentResource(db,p,a.day);
  must(p&&g.state==='open'&&a.read('development.read',p.id)&&allowed(a,'development.detail',p.id,r),404,'Цель недоступна');subject=p.person_id;
 }else throw new PilotError(400,'Источник не подключён');
 const x=actionSource(db,s.kind,s.id,s.criterion_id);
 must(x,422,'Критерий источника недоступен');
 return {resource:r,subject_id:subject,response_id:null,link:{kind:s.kind,id:s.id,...(s.criterion_id===null?{}:{criterion_id:s.criterion_id})},label:x.label,kinds};
}
function taskCreateResource(db,a,s,owner){
 const r=personWorkResource(db,[owner,...(s.subject_id?[s.subject_id]:[])],a.day);
 return s.resource?join(r,s.resource):r;
}
// Acceptance is not verification of effectiveness. Both use the current
// scoped task rights; an assignment is never a grant.
const reviewLabels={open:'Назначено',in_progress:'В работе',submitted:'Ждёт проверки результата',returned:'Возвращено на доработку',accepted:'Результат принят',effect_rework:'Эффект не подтверждён',cancelled:'Отменено'};
function reviewResource(r,owner){return r?{...r,self:owner,assigned:[owner]}:null}
export function taskReviewReviewerAuthorized(db,a,t,r,q=taskResultReview(db,t?.id),prospective=false){
 if(!a?.personId||!q||!t||a.personId!==q.reviewer_id||a.personId===t.owner_id||taskReviewEmployment(db,a.personId,a.day)!==q.reviewer_employment_id||!prospective&&previousTaskOwner(db,t.id,a.personId))return false;
 const scoped=a.leadershipResultAccess?.(t.id);
 if(scoped&&scoped.role!=='ordinary-reviewer')return !prospective&&scoped.role==='leader-reviewer'&&!!r&&!!a.read('task.read',t.id);
 if(scoped?.role==='ordinary-reviewer'&&!prospective&&!a.read('task.read',t.id))return false;
 const own=personWorkResource(db,[a.personId],a.day);
 return !!own&&!!r&&(prospective||!!a.read('task.read',t.id))&&['task.read','task.detail','task.verify'].every(k=>allowed(a,k,t.id,r))&&allowed(a,'plan.read',a.personId,{...own,self:a.personId,assigned:[a.personId]});
}
export function taskReviewCanDecide(db,a,t,r,q=taskResultReview(db,t?.id)){
 return q?.state==='submitted'&&taskReviewReviewerAuthorized(db,a,t,r,q);
}
function choiceFor(db,a,t,r,person,prospective=false){
 if(!isCleanLc9(db)||!isId(person)||person===t.owner_id||!who(a,person)||!prospective&&previousTaskOwner(db,t.id,person))return null;
 const employment=taskReviewEmployment(db,person,a.day),other=a.personAccess?.(person),joint=join(r,personWorkResource(db,[person],a.day));
 if(!employment||!other||!joint||!allowed(a,'task.create',t.id,joint)||!allowed(a,'task.read',t.id,joint))return null;
 const q={reviewer_id:person,reviewer_employment_id:employment};
 return taskReviewReviewerAuthorized(db,other,t,r,q,prospective)?q:null;
}
function recipientChoice(db,a,p){
 if(!isCleanLc9(db))return p;
 const assignments=rows(db,"SELECT id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[p.id,a.day,a.day]);
 const e=assignments.length===1?a.read('employment.read',assignments[0].id)?.data:null;
 const unit=a.read('person.read_directory',p.id)?.data?.unit||(e&&a.read('org.read',e.unit_id)?.data?.name)||null;
 const shift=e?.shift_id?a.read('shift.read',e.shift_id)?.data?.name:null;
 return {...p,label:taskRecipientLabel(p.name,unit,confirmedWorkSchedule(db,e,a.day,shift))};
}
function reviewerChoices(db,a,t,r,prospective=false){
 return rows(db,'SELECT id,display_name name FROM person WHERE archived=0 ORDER BY display_name,id').filter(p=>choiceFor(db,a,t,r,p.id,prospective)).map(p=>recipientChoice(db,a,p));
}
function managedRecipientAllowed(a,person,id,r){
 const other=a.personAccess?.(person);
 return !!other&&a.taskRecipientAllowed(person,id,r)&&allowed(other,'task.start',id,r);
}
export function taskReviewSubmitFields(db,a,t,r){
 const q=taskResultReview(db,t.id);if(!q)return {};
 must(['in_progress','returned','effect_rework'].includes(q.state),409,'Сначала примите поручение в работу');
 must(taskReviewReviewerAuthorized(db,a.personAccess?.(q.reviewer_id),t,r,q),409,'Проверяющий утратил полномочия; требуется переназначение');
 return {actor_id:a.personId,result_reviewer_id:q.reviewer_id,result_reviewer_employment_id:q.reviewer_employment_id};
}
export function taskOptions(db,a,source){
 must(a.personId&&a.permissions.includes('task.create')&&a.permissions.includes('task.read'),403,'Создание задач недоступно');
 const extended=exact(source,['source','owner_id']),selected=extended?source.owner_id:null;
 const s=sourceFor(db,a,extended?source.source:source);
 const owners=rows(db,'SELECT id,display_name name FROM person WHERE archived=0 ORDER BY display_name,id').filter(p=>who(a,p.id)&&allowed(a,'task.create',p.id,taskCreateResource(db,a,s,p.id))&&allowed(a,'task.read',p.id,taskCreateResource(db,a,s,p.id)));
 if(extended)must(isId(selected)&&owners.some(o=>o.id===selected),403,'Исполнитель недоступен');
 const r=selected?reviewResource(taskCreateResource(db,a,s,selected),selected):null;
 const reviewers=selected&&r&&managedRecipientAllowed(a,selected,selected,r)?reviewerChoices(db,a,{id:selected,owner_id:selected},r,true):[];
 return {day:a.day,owners:owners.map(p=>recipientChoice(db,a,p)),label:s.label,kinds:s.kinds.map(k=>[k,ACTION_KINDS[k]]),can_result_review:isCleanLc9(db),...(extended?{reviewers}:{})};
}
export function createTask(db,a,f){
 const fields=['source','title','owner_id','due_on','kind','priority'],hasId=!!f&&Object.hasOwn(f,'request_id'),managed=!!f&&Object.hasOwn(f,'result_review');
 must(a.personId&&exact(f,[...fields,...(hasId?['request_id']:[]),...(managed?['result_review']:[])])&&(!hasId||isId(f.request_id))&&txt(f.title,500)&&isId(f.owner_id)&&date(f.due_on)&&Object.hasOwn(ACTION_KINDS,f.kind)&&['normal','major','critical'].includes(f.priority),400,'Неверная задача');
 // Stable operation receipt, committed in the same transaction as the native
 // event. The hash is domain-separated; identical titles are NOT duplicates.
 const digest=hasId?createHash('sha256').update(canonical({operation:'task.create',request:f})).digest('hex'):null;
 if(hasId){
  const previous=getReceipt(db,a.accountId,f.request_id,digest);
  if(previous){
   const t=find(db,'action_item',previous.id),r=t&&taskResource(db,t,a.day);
   must(t&&r&&a.read('task.read',t.id)&&allowed(a,'task.read',t.id,r),404,'Ранее созданное мероприятие недоступно');
   return {...previous,duplicate:true};
  }
 }
 must(f.due_on>=a.day,400,'Срок мероприятия уже прошёл');
 const s=sourceFor(db,a,f.source),r=taskCreateResource(db,a,s,f.owner_id);
 must(s.kinds.includes(f.kind)&&who(a,f.owner_id)&&allowed(a,'task.create',f.owner_id,r)&&allowed(a,'task.read',f.owner_id,r),403,'Задача выходит за область полномочий');
 let review=null;
 if(managed){
  const q=f.result_review;
  must(isCleanLc9(db)&&hasId&&exact(q,['reviewer_id','review_due_on','instruction'])&&isId(q.reviewer_id)&&txt(q.instruction)&&(q.review_due_on===null||date(q.review_due_on)&&q.review_due_on>=a.day),400,'Укажите проверяющего, содержание задачи и допустимый срок проверки');
  const scope=reviewResource(r,f.owner_id);
  must(scope&&managedRecipientAllowed(a,f.owner_id,f.owner_id,scope),403,'Исполнитель не имеет необходимых действующих прав');
  const pin=choiceFor(db,a,{id:f.owner_id,owner_id:f.owner_id},scope,q.reviewer_id,true);
  must(pin,403,'Проверяющий недоступен или не имеет полномочий');
  review={...pin,review_due_on:q.review_due_on,instruction:q.instruction.trim()};
 }
 const result=emit(db,a,'action_item',uuid(),'create',0,{response_id:s.response_id,title:f.title,owner_id:f.owner_id,subject_id:s.subject_id,due_on:f.due_on,kind:f.kind,priority:f.priority,...(s.link?{source_link:s.link}:{}),...(review?{result_review:review,business_offset_minutes:a.offsetMinutes}:{})},'task.create');
 if(hasId)addReceipt(db,a.accountId,f.request_id,digest,result,a.at);
 return result;
}
function linkedCandidates(db,a,t,r){
 const typ={trainee_training:'assignment',instructor_training:'assignment',development:'plan'}[t.kind];if(!typ||!t.subject_id)return {type:null,items:[]};
 const newer=(type,id,sourceAt)=>{const e=one(db,"SELECT occurred_at FROM change_event WHERE entity_type=? AND entity_id=? AND operation='create' ORDER BY occurred_at,id LIMIT 1",[type,id]);return !!(e&&sourceAt&&e.occurred_at>sourceAt)};
 let items=[];
 if(t.kind==='instructor_training'){
  items=rows(db,"SELECT id FROM training_assignment WHERE trainee_id=? AND operation_id=? AND state<>'cancelled' ORDER BY assigned_on DESC,id",[t.subject_id,t.operation_id]).map(x=>instructorRetrainingCandidate(db,t,x.id)).filter(x=>x&&a.read('training.read',x.id)&&allowed(a,'training.detail',x.id,trainingAssignmentResource(db,x.id,a.day))&&allowed(a,'task.link',t.id,join(r,trainingAssignmentResource(db,x.id,a.day)))).map(x=>({id:x.id,label:'Обучение · '+x.assigned_on+' · '+x.state}));
 }else if(typ==='assignment'){
  const p=find(db,'assessment_session',t.source_assessment_id);
  if(p)items=rows(db,"SELECT * FROM training_assignment WHERE trainee_id=? AND operation_id=? AND id<>? AND state<>'cancelled' ORDER BY assigned_on DESC,id",[t.subject_id,p.operation_id,t.source_assignment_id]).filter(x=>newer('training_assignment',x.id,p.recorded_at||p.assessed_at)&&a.read('training.read',x.id)&&allowed(a,'task.link',t.id,join(r,trainingAssignmentResource(db,x.id,a.day)))).map(x=>({id:x.id,label:'Обучение · '+x.assigned_on+' · '+x.state}));
 }else items=rows(db,"SELECT * FROM development_plan WHERE person_id=? AND state<>'cancelled' ORDER BY due_on,id",[t.subject_id]).filter(x=>a.read('development.read',x.id)&&allowed(a,'task.link',t.id,join(r,developmentResource(db,x,a.day)))).map(x=>({id:x.id,label:x.title+' · '+x.state}));
 return {type:typ,items};
}
function taskEvidence(db,a,t,r){
 const audits=evidenceForAction(db,t,ACTION_VERIFY_DATE_BASIS).filter(x=>x.observed_at.slice(0,10)<=a.day&&a.read('audit.read',x.id)&&allowed(a,'audit.detail',x.id,auditResource(db,find(db,'audit_session',x.id),a.day))&&allowed(a,'task.verify',t.id,join(r,auditResource(db,find(db,'audit_session',x.id),a.day)))).map(x=>({id:x.id,label:x.observed_at+' · '+(RESPONSE_LABELS[x.response]||x.response)}));
 const practical=practicalEvidenceForAction(db,t,ACTION_VERIFY_DATE_BASIS).filter(x=>{
  const p=find(db,'assessment_session',x.id),v=practicalResource(db,p,a.day);return x.assessed_at.slice(0,10)<=a.day&&a.read('training.read',x.assignment_id)&&allowed(a,'training.detail',x.assignment_id,v)&&allowed(a,'task.verify',t.id,join(r,v))
 }).map(x=>({id:x.id,label:x.assessed_at+' · '+x.conclusion}));
 const sopKind=t.source_weighted_event_id?'weighted_sop':t.source_evaluation_id&&t.source_criterion_id?'sop_evaluation':null;
 const candidates=sopKind?sopEvidence(db,t,ACTION_VERIFY_DATE_BASIS).filter(x=>x.date<=a.day):[];
 const authorized=candidates.map(x=>{const v=evaluationAccess(db,a,sopKind,x.id);return v&&allowed(a,'task.verify',t.id,join(r,v))?{id:x.id,kind:sopKind,label:x.date+' · '+x.code+' · v'+x.revision_no+' · '+(x.value??'Нет оценки')}:null});
 // No effective decision on a partial history.
 const sop=authorized.every(Boolean)?authorized:[];
 return {audits,practical,sop};
}
function taskSourceLabel(db,a,t){
 const x=actionSourceOf(db,t);if(!x)return 'Самостоятельная задача';
 if(x.kind==='audit')return a.read('audit.read',x.id)&&allowed(a,'audit.detail',x.id,auditResource(db,find(db,'audit_session',x.id),a.day))?x.label:'Связанное отклонение';
 if(x.kind==='self_eval')return a.read('self.read',x.id)&&allowed(a,'self.detail',x.id,selfResource(db,find(db,'mentor_self_evaluation',x.id),a.day))?x.label:'Связанная самооценка';
 if(x.kind==='practical'||x.kind==='assignment')return x.assignment_id&&a.read('training.read',x.assignment_id)&&allowed(a,'training.detail',x.assignment_id,trainingAssignmentResource(db,x.assignment_id,a.day))?x.label:'Связанное обучение';
 if(x.kind==='development_goal'){const g=find(db,'development_goal',x.id);return g&&a.read('development.read',g.plan_id)&&allowed(a,'development.detail',g.plan_id,developmentResource(db,find(db,'development_plan',g.plan_id),a.day))?x.label:'Связанная цель'}
 if(['sop_evaluation','weighted_sop'].includes(x.kind))return evaluationAccess(db,a,x.kind,x.id)?x.label:'Связанная оценка СОП';
 return 'Связанный документ';
}
function handoffResource(db,a,t,r,person){
 if(!r||!a.personId||a.personId===t.owner_id||a.personId===person||t.owner_id===person||!a.read('person.read_directory',person))return null;
 const recipient=personWorkResource(db,[person],a.day),next=join(r,recipient);
 if(!next)return null;
 next.self=person;
 // Check the prospective owner, not the old assigned participant. Keep
 // the full source and unit boundary for the independent handoff grant.
 if(isCleanLc9(db))next.assigned=[person];
 const review=taskResultReview(db,t.id);
 if(review&&(person===review.reviewer_id||!managedRecipientAllowed(a,person,t.id,next)||!taskReviewReviewerAuthorized(db,a.personAccess?.(review.reviewer_id),{...t,owner_id:person},next,review)))return null;
 // The new owner must already be able to read and complete their own task
 // and see it in the personal plan. Assignment is not permission issuance.
 return a.handoffAllowed(t.id,next)&&a.taskRecipientAllowed(person,t.id,next)?next:null;
}
function handoffOptions(db,a,t,r,open){
 if(!open||!a.personId||a.personId===t.owner_id||!a.handoffAllowed(t.id,r))return [];
 return rows(db,'SELECT id,display_name name FROM person WHERE archived=0 ORDER BY display_name,id').filter(p=>handoffResource(db,a,t,r,p.id)).map(p=>recipientChoice(db,a,p));
}
// An equal display name is not evidence that the two people are the same.
 // Only compare the stored participant IDs and do not expose hidden IDs/names.
export function taskParticipants(ownerId,subjectId,owner,subject){
 return {owner,subject,same_participant:!!ownerId&&ownerId===subjectId&&!!owner&&!!subject};
}
export function formatTaskVerificationTime(stamp,zone,configured){
 const instant=new Date(stamp);
 if(typeof stamp!=='string'||!Number.isFinite(instant.getTime()))return null;
 const local=new Date(instant.getTime()+zoneOffset(configured?zone:'UTC',instant)*60000).toISOString();
 return local.slice(8,10)+'.'+local.slice(5,7)+'.'+local.slice(0,4)+' '+local.slice(11,16)+(configured?'':' UTC');
}
export function taskDetail(db,a,id){
 const t=isId(id)?actionRows(db,id)[0]:null,r=taskResource(db,t,a.day);
 must(t&&a.read('task.read',id)&&allowed(a,'task.detail',id,r),404,'Карточка задачи недоступна');
 const status=actionStatus(db,t),open=['open','in_progress','ineffective'].includes(status),cap=k=>!!a.personId&&allowed(a,k,id,r);
 const follow=t.followup_assignment_id||t.followup_plan_id||null;
 const link=t.followup_assignment_id&&a.read('training.read',follow)&&allowed(a,'training.detail',follow,trainingAssignmentResource(db,follow,a.day))?{type:'assignment',id:follow}:t.followup_plan_id&&a.read('development.read',follow)&&allowed(a,'development.detail',follow,developmentResource(db,find(db,'development_plan',follow),a.day))?{type:'plan',id:follow}:null;
 const review=taskResultReview(db,id),reviewerLive=review?taskReviewReviewerAuthorized(db,a.personAccess?.(review.reviewer_id),t,r,review):false;
 const canVerify=(!review||review.state==='accepted')&&cap('task.verify')&&a.personId!==t.owner_id&&!previousTaskOwner(db,id,a.personId)&&status==='implemented';
 const handoff=handoffOptions(db,a,t,r,open);
 const canAssignReview=!!review&&!['accepted','cancelled'].includes(review.state)&&a.personId!==t.owner_id&&cap('task.create')&&cap('task.detail');
 const participantName=person=>person?name(a,person)??([t.owner_id,review?.reviewer_id].includes(person)?one(db,'SELECT display_name FROM person WHERE id=?',[person])?.display_name:null):null;
 const result_review=review?{state:review.state,label:reviewLabels[review.state],reviewer:participantName(review.reviewer_id),review_due_on:review.review_due_on,instruction:review.instruction,decision:review.decision,reviewer_live:reviewerLive,can_decide:taskReviewCanDecide(db,a,t,r,review),can_assign:canAssignReview,choices:canAssignReview?reviewerChoices(db,a,t,r):[],history:review.history.map(h=>({command:h.command,at:h.at,actor:participantName(h.actor_id),reviewer:participantName(h.reviewer_id),note:h.note,revision:h.revision}))}:null;
 const ownership=a.personId&&a.handoffAllowed(id,r)?taskOwnershipEvents(db,id).map(h=>({at:h.at,previous:name(a,h.previous_owner_id),owner:name(a,h.owner_id),actor:name(a,h.actor_id),reason:h.reason})):[];
 const native=isCleanLc9(db);
 const source_link=native?(visibleAuditRoute(db,a,t.audit_id)||visibleSopEvaluationRoute(db,a,'sop_evaluation',t.source_evaluation_id)||visibleSopEvaluationRoute(db,a,'weighted_sop',t.source_weighted_event_id)):null;
 const verification=native?rows(db,'SELECT checked_at,outcome,evidence_note,audit_id,sop_evaluation_id,weighted_event_id FROM action_verification WHERE action_id=? ORDER BY checked_at,id',[id]).map(v=>({checked_at:v.checked_at,outcome:v.outcome,evidence_note:v.evidence_note,evidence_link:visibleAuditRoute(db,a,v.audit_id)||visibleSopEvaluationRoute(db,a,'sop_evaluation',v.sop_evaluation_id)||visibleSopEvaluationRoute(db,a,'weighted_sop',v.weighted_event_id)})):rows(db,'SELECT checked_at,outcome,evidence_note FROM action_verification WHERE action_id=? ORDER BY checked_at,id',[id]);

 const sourceRevision=t.standard_revision_id||actionSourceOf(db,t)?.revision_id||null;
 const sourceSop=native&&sourceRevision?(a.read('sop.read_effective',sourceRevision)||a.read('sop.read_history',sourceRevision)||a.read('sop.read_steps',sourceRevision)):null;
 const sop_ref=sourceSop?{id:sourceRevision,label:[sourceSop.data.code,sourceSop.data.title,sourceSop.data.version_no!=null?'редакция '+sourceSop.data.version_no:null].filter(Boolean).join(' · ')||'СОП назначения'}:null;
 const clock=siteClock(db),participants=taskParticipants(t.owner_id,t.subject_id,participantName(t.owner_id),name(a,t.subject_id));
 return {id,rev:t.rev,title:t.title,...participants,verification_time_zone:clock.configured?clock.zone:null,kind:t.kind,kind_label:ACTION_KINDS[t.kind],state:status,state_label:status==='verified'?ACTION_STATES[status]:result_review?.label||ACTION_STATES[status],priority:t.priority,due_on:t.due_on,result:t.result_note,source:taskSourceLabel(db,a,t),followup:follow?'Связь зарегистрирована':null,followup_link:link,
  cap:{start:cap('task.start')&&a.personId===t.owner_id&&['open','ineffective'].includes(status),implement:a.personId===t.owner_id&&open&&cap('task.implement_own')&&(!review||reviewerLive&&['in_progress','returned','effect_rework'].includes(review.state))&&(!['trainee_training','instructor_training'].includes(t.kind)||!!t.followup_assignment_id),link:cap('task.link')&&open,cancel:cap('task.cancel')&&[...['open','in_progress','ineffective'],'implemented'].includes(status),verify:canVerify,handoff:handoff.length>0},
  handoff,ownership,
  candidates:cap('task.link')&&open?linkedCandidates(db,a,t,r):{type:null,items:[]},evidence:canVerify?taskEvidence(db,a,t,r):{audits:[],practical:[]},
  verification:verification.map(v=>({...v,checked_at_local:formatTaskVerificationTime(v.checked_at,clock.zone,clock.configured)})),...(result_review?{result_review}:{}),...(native?{source_link,sop_ref}:{})};
}
export function changeTask(db,a,f){
 must(a.personId&&exact(f,['id','expected_revision','command','fields'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&['start','link','cancel','verify','handoff','review_assign','review_accept','review_return'].includes(f.command),400,'Неверная команда задачи');
 const t=actionRows(db,f.id)[0],r=taskResource(db,t,a.day),review=taskResultReview(db,f.id),action='task.'+(['review_accept','review_return'].includes(f.command)?'verify':f.command==='review_assign'?'create':f.command);
 const decision=['review_accept','review_return'].includes(f.command);
 const scopedReview=decision&&a.leadershipResultAccess?.(f.id)?.role==='leader-reviewer'&&taskReviewReviewerAuthorized(db,a,t,r,review);
 must(t&&a.read('task.read',t.id)&&(allowed(a,action,t.id,r)||scopedReview),403,'Задача недоступна');
 must(t.rev===f.expected_revision,409,'Задача изменилась');
 if(['review_accept','review_return'].includes(f.command)){
  must(review&&taskReviewCanDecide(db,a,t,r,review),403,'Решение доступно только назначенному действующему проверяющему');
  must(exact(f.fields,['note'])&&string(f.fields.note)&&(f.command==='review_accept'||txt(f.fields.note)),400,'Укажите основание возврата');
  return emit(db,a,'action_item',t.id,'update',t.rev,{command:f.command,reviewer_id:a.personId,reviewer_employment_id:review.reviewer_employment_id,note:f.fields.note.trim(),business_offset_minutes:a.offsetMinutes},'task.verify');
 }
 if(f.command==='review_assign'){
  must(review&&a.personId!==t.owner_id&&allowed(a,'task.detail',t.id,r),403,'Нет полномочий переназначения');
  must(!['accepted','cancelled'].includes(review.state),409,'Приёмка закрыта');
  must(exact(f.fields,['reviewer_id','review_due_on','note'])&&isId(f.fields.reviewer_id)&&txt(f.fields.note)&&(f.fields.review_due_on===null||date(f.fields.review_due_on)&&f.fields.review_due_on>=a.day),400,'Укажите проверяющего, срок и основание');
  const pin=choiceFor(db,a,t,r,f.fields.reviewer_id);must(pin,403,'Проверяющий недоступен');
  return emit(db,a,'action_item',t.id,'update',t.rev,{command:f.command,actor_id:a.personId,...pin,review_due_on:f.fields.review_due_on,note:f.fields.note.trim(),business_offset_minutes:a.offsetMinutes},'task.create');
 }
 if(f.command==='verify'&&review)must(review.state==='accepted',409,'Сначала примите результат задачи');
 let p;
 if(f.command==='handoff'){
  must(exact(f.fields,['owner_id','reason'])&&isId(f.fields.owner_id)&&txt(f.fields.reason,500),400,'Укажите нового исполнителя и основание передачи');
  must(['open','in_progress','ineffective'].includes(actionStatus(db,t)),409,'Передавать можно только открытое мероприятие, не ожидающее проверки');
  const next=handoffResource(db,a,t,r,f.fields.owner_id);
  must(next,403,'Нет единого полномочия на передачу или у нового исполнителя нет действующего доступа');
  return emit(db,a,'action_item',t.id,'update',t.rev,{command:'handoff',previous_owner_id:t.owner_id,owner_id:f.fields.owner_id,actor_id:a.personId,reason:f.fields.reason.trim(),scope_units:[...new Set(next.units)].sort(),business_offset_minutes:a.offsetMinutes},'task.handoff');
 }
 if(f.command==='start'){must(a.personId===t.owner_id&&exact(f.fields,[]),403,'Начало работы регистрирует исполнитель');p={command:'start'}}
 else if(f.command==='link'){
  const c=linkedCandidates(db,a,t,r);must(exact(f.fields,['type','id'])&&f.fields.type===c.type&&c.items.some(x=>x.id===f.fields.id),422,'Связанное обучение или план недоступны');p={command:'link_followup',...f.fields};
 }else if(f.command==='cancel'){must(exact(f.fields,['reason'])&&txt(f.fields.reason),400,'Укажите причину');p={command:'cancel',...f.fields}}
 else{
  const v=f.fields,extended=exact(v,['outcome','evidence','audit_id','assessment_id','sop_evaluation_id','weighted_event_id']);must(a.personId!==t.owner_id&&!previousTaskOwner(db,t.id,a.personId)&&(extended||exact(v,['outcome','evidence','audit_id','assessment_id']))&&['effective','ineffective','insufficient'].includes(v.outcome)&&txt(v.evidence)&&(v.audit_id===null||isId(v.audit_id))&&(v.assessment_id===null||isId(v.assessment_id)),403,'Нужна независимая проверка');
  const e=taskEvidence(db,a,t,r);
  must((v.audit_id===null||e.audits.some(x=>x.id===v.audit_id))&&(v.assessment_id===null||e.practical.some(x=>x.id===v.assessment_id)),403,'Доказательство недоступно');
  if(extended)must((v.sop_evaluation_id===null||isId(v.sop_evaluation_id)&&e.sop.some(x=>x.kind==='sop_evaluation'&&x.id===v.sop_evaluation_id))&&(v.weighted_event_id===null||isId(v.weighted_event_id)&&e.sop.some(x=>x.kind==='weighted_sop'&&x.id===v.weighted_event_id))&&!(v.sop_evaluation_id&&v.weighted_event_id),403,'Повторная оценка СОП недоступна');
  p={command:'verify',verifier_id:a.personId,...v,verification_date_basis:ACTION_VERIFY_DATE_BASIS};
 }
 return emit(db,a,'action_item',t.id,'update',t.rev,p,action);
}
export function qualityView(db,a,action,data){
 if(action==='task.read'){
  const t=find(db,'action_item',data.id),r=taskResource(db,t,a.day);
  const full=actionRows(db,t.id)[0];
  const can_detail=allowed(a,'task.detail',data.id,r),review=can_detail?taskResultReview(db,t.id):null,status=full?actionStatus(db,full):data.state;
  const origin=can_detail&&isCleanLc9(db)?one(db,"SELECT ac.person_id FROM change_event e JOIN lc81_audit l ON l.target_id=e.id AND l.action='task.create' JOIN lc81_account ac ON ac.id=l.actor_account_id WHERE e.entity_type='action_item' AND e.entity_id=? AND e.operation='create' LIMIT 1",[t.id]):null;
  const canReview=can_detail&&!!a.personId&&(review&&taskReviewCanDecide(db,a,t,r,review)||(!review||review.state==='accepted')&&allowed(a,'task.verify',t.id,r)&&a.personId!==t.owner_id&&!previousTaskOwner(db,t.id,a.personId)&&status==='implemented');
  return {...data,state:status,kind:t.kind,owner:name(a,t.owner_id),subject:name(a,t.subject_id),can_detail,created_by_me:!!a.personId&&origin?.person_id===a.personId,review_for_me:!!canReview,...(review?{result_review_state:review.state,result_review_label:status==='verified'?ACTION_STATES[status]:reviewLabels[review.state]}:{})};
 }
 if(action==='audit.read'){const t=find(db,'audit_session',data.id);return {...data,mentor_name:name(a,t.mentor_id),operation_name:a.read('operation.read',t.operation_id)?.data.name??null,historical:!!isHistoricalRC1(db,t.id),can_history:historyAllowed(db,a,t.id),can_detail:!isHistoricalRC1(db,t.id)&&allowed(a,'audit.detail',t.id,auditResource(db,t,a.day))}}
 const s=find(db,'mentor_self_evaluation',data.id);return {...data,person_name:s.person_name,can_detail:allowed(a,'self.detail',s.id,selfResource(db,s,a.day))};
}
