import {economicEventDay} from '../../core/business-clock.js';
import {actionCompletionDate,actionCompletionDates,actionEvidenceDay,actionVerificationBasis,ACTION_VERIFY_DATE_BASIS} from './action-calendar.js';
export {actionCompletionDate,actionCompletionDates} from './action-calendar.js';
import {REVISION_TITLE_SQL} from '../library/revision-title.js';
// LC5: one audit, explicit decisions and independently verified corrective actions.
import {rows,one,invariant,isId} from '../../core/primitives.js';
import {isCleanLc9} from '../../core/lc9-clean-schema.js';
import {sopCriterionSource,sopEvidence,sopEffect} from '../library/sop-assessment-review.js';
import {rc1Annulment} from './rc1-import.js';
import {matchedComparison} from './mentor-comparison.js';
import {applyPlannedAssessment,scheduleKind,plannedAuditFacts,scheduleDisplayState} from './center-planning.js';
import {auditLessonId,boundAuditLesson,availableAuditLesson} from './twi-lessons.js';
import {selfPlan,selfRole,selfUnit} from './self-plan.js';
import {validDate} from '../library/sop-review.js';
import {taskOwnershipEvents,validTaskOwnershipPayload,previousTaskOwner,taskReviewEmployment,taskResultReview} from './task-ownership.js';
export const ACTION_KINDS={corrective:'Корректирующее мероприятие',instructor_training:'Переобучение инструктора TWI',trainee_training:'Повторное производственное обучение',development:'Индивидуальное развитие'};
export const ACTION_STATES={open:'Открыто',in_progress:'В работе',implemented:'Ожидает проверки',verified:'Эффект подтверждён',ineffective:'Эффект не подтверждён',cancelled:'Отменено'};
export const RESPONSE_LABELS={yes:'Да',no:'Нет',not_observed:'Не наблюдалось',not_applicable:'Не применимо',legacy:'Историческая доля'};
export const LC5_TYPES={action_item:'Задача / мероприятие',schedule_event:'Календарное событие',rc1_archive:'Архив RC1'};
export const isLC5Event=e=>['import_rc1','import_rc1_method','mobile_lc5','observe_lc5'].includes(e.payload?.command)||Object.hasOwn(LC5_TYPES,e.entity_type)||(e.entity_type==='audit_session'&&e.payload?.responses?.some(r=>typeof r.value==='string'));
export const isLC52Event=e=>(e.entity_type==='schedule_event'&&['plan_assessment','complete_assessment','review_self','return_self','assign_self_reviewer'].includes(e.payload?.command))||(e.entity_type==='action_item'&&(Object.hasOwn(e.payload||{},'comparison_self_id')||e.payload?.source_link?.kind==='weighted_sop'||(e.payload?.source_link?.kind==='sop_evaluation'&&Object.hasOwn(e.payload.source_link,'criterion_id'))||Object.hasOwn(e.payload||{},'sop_evaluation_id')||Object.hasOwn(e.payload||{},'weighted_event_id')));
export const isLC51Event=e=>e.entity_type==='action_item'&&!!e.payload?.source_link&&(e.payload.source_link.kind==='self_eval'||Object.hasOwn(e.payload.source_link,'criterion_id'));
const required=(v,n=2000)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const exact=(p,k)=>invariant(p&&Object.keys(p).length===k.length&&k.every(x=>Object.hasOwn(p,x)),'Некорректные поля LC5');
const insert=(db,t,p)=>db.run('INSERT INTO '+t+'('+Object.keys(p).join(',')+') VALUES('+Object.keys(p).map(()=>'?').join(',')+')',Object.values(p));
const update=(db,t,id,p)=>db.run('UPDATE '+t+' SET '+Object.keys(p).map(k=>k+'=?').join(',')+',rev=rev+1 WHERE id=?',[...Object.values(p),id]);
const person=(db,id)=>invariant(isId(id)&&one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]),'Выберите действующего сотрудника');
// Event timestamps are UTC. The latest civil day is appropriate for an upper
// bound on observations, never as the earliest due date. Replay is timezone-independent.
const civilDay=(e,offset)=>new Date(Date.parse(e.occurred_at)+offset*3600000).toISOString().slice(0,10);
const day=e=>civilDay(e,14);
const earliestDay=e=>civilDay(e,-12);
function validateDueDate(e,value){
 invariant(validDate(value),'Укажите корректный срок');
 invariant(value>=(Object.hasOwn(e.payload||{},'business_offset_minutes')?economicEventDay(e):earliestDay(e)),'Срок не может предшествовать дате создания');
}
export function auditDetails(db,id){
 const a=one(db,'SELECT a.*,v.version_no,v.methodology_json,c.code method_code FROM audit_session a JOIN checklist_version v ON v.id=a.version_id JOIN checklist c ON c.id=v.checklist_id WHERE a.id=?',[id]);if(!a)return null;
 let method={};try{method=JSON.parse(a.methodology_json)}catch{}
 const questions=rows(db,'SELECT c.*,r.id response_id,r.response,r.legacy_score,r.note FROM checklist_criterion c LEFT JOIN audit_response r ON r.criterion_id=c.id AND r.audit_id=? WHERE c.version_id=? ORDER BY c.position',[id,a.version_id]).map(q=>({...q,recommendation:(Array.isArray(method.criteria)?method.criteria.find(x=>String(x.code)===q.code)?.recommendation:'')||''}));
 return {...a,questions,stats:scoreQuestions(questions),legacyAnnulment:rc1Annulment(db,a)};
}
export function scoreQuestions(qs){
 const counts={yes:0,no:0,not_observed:0,not_applicable:0,legacy:0,missing:0,critical:0};let legacySum=0;
 for(const q of qs){if(q.response==='legacy'&&typeof q.legacy_score==='number'&&q.legacy_score>=0&&q.legacy_score<=1){counts.legacy++;legacySum+=q.legacy_score}else if(['yes','no','not_observed','not_applicable'].includes(q.response)){counts[q.response]++;if(q.response==='no'&&q.critical===1)counts.critical++}else counts.missing++}
 const observed=counts.yes+counts.no;return {...counts,observed,expected:qs.length,recorded:qs.length-counts.missing,pct:observed?100*counts.yes/observed:null,legacySum};
}
export function actionSource(db,kind,id,criterionId=null){
 if(kind==='practical'||kind==='self_eval'){
  const practical=kind==='practical',p=practical?one(db,"SELECT * FROM assessment_session WHERE id=? AND assessment_kind='practical' AND state='confirmed'",[id]):one(db,'SELECT * FROM mentor_self_evaluation WHERE id=?',[id]);if(!p)return null;
  const q=criterionId?one(db,'SELECT * FROM checklist_criterion WHERE id=? AND version_id=?',[criterionId,p.method_id]):null,answer=q?JSON.parse(p.responses_json).find(x=>x.criterion_id===q.id):null;
  if(criterionId&&(!q||!answer||(practical&&answer.value!==0)))return null;
  return {kind,id,label:(practical?'Практическая оценка · '+p.assessed_at:'Самооценка · '+p.evaluated_on)+(q?' · '+q.question:''),question:q?.question||'',criterion_id:q?.id||null,subject_id:p.person_id,assignment_id:p.assignment_id||null,revision_id:p.standard_revision_id||null,assessment_id:practical?id:null,self_id:practical?null:id,conclusion:p.conclusion||null,answer:answer?.value??null}
 }
 if(['sop_evaluation','weighted_sop'].includes(kind))return sopCriterionSource(db,kind,id,criterionId);
 if(criterionId)return null;
 if(kind==='assignment'){const a=one(db,"SELECT * FROM training_assignment WHERE id=? AND state<>'cancelled' AND source_sha256 IS NOT NULL",[id]);return a?{kind,id,label:'Назначение обучения · '+a.assigned_on,subject_id:a.trainee_id,assignment_id:id,revision_id:a.sop_revision_id}:null}

 if(kind==='document_revision'){const x=one(db,`SELECT r.id,r.version_no,d.code,${REVISION_TITLE_SQL} title FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=?`,[id]);return x?{kind,id,label:'СОП · '+x.code+' · '+x.title+' · v'+x.version_no,revision_id:id}:null}
 if(kind==='frv_study'){const x=one(db,'SELECT id,title,state FROM frv_study WHERE id=?',[id]);return x?{kind,id,label:'ФРВ · '+x.title,study_id:id}:null}
 if(kind==='development_goal'){const x=one(db,'SELECT g.*,p.person_id FROM development_goal g JOIN development_plan p ON p.id=g.plan_id WHERE g.id=?',[id]);return x?{kind,id,label:'Цель развития · '+x.title,subject_id:x.person_id,goal_id:id}:null}
 return null
}
export function actionSourceOf(db,a){
 if(a.audit_id)return {kind:'audit',id:a.audit_id,label:a.question||'Аудит L1'};
 for(const [k,id] of [['practical',a.source_assessment_id],['self_eval',a.source_self_id],['sop_evaluation',a.source_evaluation_id],['weighted_sop',a.source_weighted_event_id],['assignment',a.source_assignment_id],['development_goal',a.goal_id],['frv_study',a.study_id],['document_revision',a.document_revision_id]])if(id){const x=actionSource(db,k,id,a.source_criterion_id||a.source_weighted_position||null);if(x)return x}
 return null
}
export function practicalEvidenceForAction(db,a,basis=ACTION_VERIFY_DATE_BASIS){
 if(!a.source_assessment_id||!a.implemented_at)return [];
 const s=one(db,"SELECT * FROM assessment_session WHERE id=? AND state='confirmed' AND assessment_kind='practical'",[a.source_assessment_id]);if(!s)return [];
 return rows(db,"SELECT id,assessed_at,conclusion,assignment_id,responses_json FROM assessment_session WHERE state='confirmed' AND assessment_kind='practical' AND person_id=? AND operation_id=? AND standard_revision_id=? AND method_id=? AND substr(assessed_at,1,10)>? ORDER BY assessed_at,id",[s.person_id,s.operation_id,s.standard_revision_id,s.method_id,actionEvidenceDay(db,a,basis)])
}
function practicalEffect(db,a,id,basis=ACTION_VERIFY_DATE_BASIS){const e=practicalEvidenceForAction(db,a,basis),value=x=>a.source_criterion_id?JSON.parse(x.responses_json).find(r=>r.criterion_id===a.source_criterion_id)?.value:null;return e.some(x=>x.id===id&&['basic','exceeds'].includes(x.conclusion)&&(!a.source_criterion_id||value(x)===1))&&!e.some(x=>x.conclusion==='not_meet'||(a.source_criterion_id&&value(x)===0))}
export function actionRows(db,id=null,{ownerId=null,dueThrough=null,dueFrom=null}={}){
 const clauses=[],args=[];
 if(id!==null){clauses.push('a.id=?');args.push(id)}
 if(ownerId!==null){clauses.push('a.owner_id=?');args.push(ownerId)}
 if(dueThrough!==null){clauses.push('a.due_on<=?');args.push(dueThrough)}
 if(dueFrom!==null){clauses.push('a.due_on>=?');args.push(dueFrom)}
 return rows(db,`SELECT a.*,f.audit_response_id,f.study_id,f.document_revision_id,f.state finding_state,r.criterion_id,r.response,c.question,c.section_code,s.id audit_id,s.state audit_state,s.mentor_id,s.auditor_id,s.trainee_id,s.operation_id,s.standard_revision_id,s.version_id,s.observed_at,ps.person_id assessed_person_id,ps.evaluator_id assessment_evaluator_id,ms.person_id self_person_id,ta.mentor_id assessment_mentor_id,se.actor_id sop_evaluator_id,json_extract(we.payload_json,'$.actor_id') weighted_evaluator_id FROM action_item a LEFT JOIN finding f ON f.id=a.finding_id LEFT JOIN audit_response r ON r.id=f.audit_response_id LEFT JOIN checklist_criterion c ON c.id=r.criterion_id LEFT JOIN audit_session s ON s.id=r.audit_id LEFT JOIN assessment_session ps ON ps.id=a.source_assessment_id LEFT JOIN mentor_self_evaluation ms ON ms.id=a.source_self_id LEFT JOIN training_assignment ta ON ta.id=a.source_assignment_id LEFT JOIN sop_evaluation se ON se.id=a.source_evaluation_id LEFT JOIN change_event we ON we.id=a.source_weighted_event_id ${clauses.length?'WHERE '+clauses.join(' AND '):''} ORDER BY a.due_on,a.id`,args);
}
// Protected LC9 instructor retraining uses a newly recorded ordinary TWI assignment.
export function instructorRetrainingCandidate(db,t,id){
 if(t.kind!=='instructor_training'||!t.audit_id||t.audit_state!=='final'||!t.subject_id||t.subject_id!==t.mentor_id||!t.operation_id)return null;
 const x=one(db,"SELECT * FROM training_assignment WHERE id=? AND trainee_id=? AND operation_id=? AND mentor_id<>trainee_id AND state<>'cancelled' AND source_sha256 IS NOT NULL"+(isCleanLc9(db)?'':' AND enrollment_id IS NULL AND program_task_id IS NULL'),[id,t.subject_id,t.operation_id]);
 if(!x||!t.observed_at||x.assigned_on<t.observed_at.slice(0,10))return null;
 const created=(type,id)=>one(db,"SELECT occurred_at FROM change_event WHERE entity_type=? AND entity_id=? AND operation='create' ORDER BY occurred_at,id LIMIT 1",[type,id])?.occurred_at;
 const auditAt=created('audit_session',t.audit_id),assignmentAt=created('training_assignment',id);
 return auditAt&&assignmentAt&&assignmentAt>auditAt?x:null;
}
export const actionPeople=a=>[...new Set([a.owner_id,a.subject_id,a.mentor_id,a.auditor_id,a.trainee_id,a.assessed_person_id,a.assessment_evaluator_id,a.self_person_id,a.assessment_mentor_id,a.sop_evaluator_id,a.weighted_evaluator_id].filter(Boolean))];
export function evidenceForAction(db,a,basis=ACTION_VERIFY_DATE_BASIS){
 if(!a.audit_id||!a.implemented_at||!a.operation_id||!a.standard_revision_id||a.audit_state!=='final')return [];
 // Day precision: a same-day record cannot prove it was after implementation.
 return rows(db,`SELECT s.id,s.observed_at,r.response,r.note FROM audit_session s JOIN training_session t ON t.id=s.training_session_id LEFT JOIN audit_response r ON r.audit_id=s.id AND r.criterion_id=? WHERE s.state='final' AND s.mentor_id=? AND s.operation_id=? AND s.standard_revision_id=? AND s.version_id=? AND substr(s.observed_at,1,10)>? AND substr(t.held_at,1,10)>? ORDER BY s.observed_at,s.id`,[a.criterion_id,a.mentor_id,a.operation_id,a.standard_revision_id,a.version_id,actionEvidenceDay(db,a,basis),actionEvidenceDay(db,a,basis)]);
}
export function effectiveEvidence(db,a,auditId,basis=ACTION_VERIFY_DATE_BASIS){
 const evidence=evidenceForAction(db,a,basis),selected=evidence.find(x=>x.id===auditId);
 return !!selected&&selected.response==='yes'&&!evidence.some(x=>x.response==='no');
}
export function actionStatus(db,a){
 if(a.state==='verified'&&a.audit_id){const v=one(db,"SELECT id,audit_id FROM action_verification WHERE action_id=? AND outcome='effective' ORDER BY checked_at DESC,id DESC LIMIT 1",[a.id]);if(!v||!effectiveEvidence(db,a,v.audit_id,actionVerificationBasis(db,v.id)))return 'ineffective'}
 if(a.state==='verified'&&a.source_assessment_id&&(a.kind==='trainee_training'||a.source_criterion_id)){const v=one(db,"SELECT id,assessment_session_id FROM action_verification WHERE action_id=? AND outcome='effective' ORDER BY checked_at DESC,id DESC LIMIT 1",[a.id]);if(!v||!practicalEffect(db,a,v.assessment_session_id,actionVerificationBasis(db,v.id)))return 'ineffective'}
 if(a.state==='verified'&&(a.source_weighted_event_id||a.source_evaluation_id&&a.source_criterion_id)){const v=one(db,"SELECT id,sop_evaluation_id,weighted_event_id FROM action_verification WHERE action_id=? AND outcome='effective' ORDER BY checked_at DESC,id DESC LIMIT 1",[a.id]);if(!v||!sopEffect(db,a,v.sop_evaluation_id||v.weighted_event_id,actionVerificationBasis(db,v.id)))return 'ineffective'}
 return a.state;
}
export function applyLC5Event(db,e,old){
 const p=e.payload,id=e.entity_id,t=e.entity_type;
 if(t==='action_item'){
  if(!old){
   invariant(e.operation==='create','Требуется создание мероприятия');exact(p,['response_id','title','owner_id','subject_id','due_on','kind','priority',...(Object.hasOwn(p,'source_link')?['source_link']:[]),...(Object.hasOwn(p,'comparison_self_id')?['comparison_self_id']:[]),...(Object.hasOwn(p,'result_review')?['result_review','business_offset_minutes']:[])]);
   person(db,p.owner_id);if(p.subject_id!==null)person(db,p.subject_id);
   if(Object.hasOwn(p,'result_review')){
    const q=p.result_review,on=economicEventDay(e);exact(q,['reviewer_id','reviewer_employment_id','review_due_on','instruction']);
    invariant(isCleanLc9(db)&&isId(q.reviewer_id)&&q.reviewer_id!==p.owner_id&&isId(q.reviewer_employment_id)&&taskReviewEmployment(db,q.reviewer_id,on)===q.reviewer_employment_id&&required(q.instruction,2000)&&(q.review_due_on===null||validDate(q.review_due_on)&&q.review_due_on>=on),'Неверное назначение проверки результата');
   }
   invariant(required(p.title,500),'Укажите название мероприятия');validateDueDate(e,p.due_on);invariant(Object.hasOwn(ACTION_KINDS,p.kind)&&['normal','major','critical'].includes(p.priority),'Выберите тип и приоритет мероприятия');
   let finding=null,generic=null;
   if(p.comparison_self_id)invariant(p.response_id&&p.subject_id&&matchedComparison(db,p.comparison_self_id,p.response_id)&&one(db,'SELECT person_id FROM mentor_self_evaluation WHERE id=?',[p.comparison_self_id])?.person_id===p.subject_id,'Сопоставление не подтверждено исходными критериями и сотрудником');
   if(p.source_link){exact(p.source_link,['kind','id',...(Object.hasOwn(p.source_link,'criterion_id')?['criterion_id']:[])]);invariant(p.response_id===null,'Выберите один источник');generic=actionSource(db,p.source_link.kind,p.source_link.id,p.source_link.criterion_id||null);invariant(generic,'Источник мероприятия недоступен');if(p.kind==='trainee_training')invariant(generic.kind==='practical'&&generic.conclusion==='not_meet'&&p.subject_id===generic.subject_id,'Переобучение обучаемого требует отрицательного заключения практической оценки');else invariant(['corrective','development'].includes(p.kind),'Недопустимый тип для этого источника');if(generic.kind==='self_eval'||generic.kind==='practical'){invariant(p.subject_id===generic.subject_id,'Субъект мероприятия должен совпадать с сотрудником исходной оценки');invariant(!actionRows(db).some(a=>((generic.self_id&&a.source_self_id===generic.self_id)||(generic.assessment_id&&a.source_assessment_id===generic.assessment_id))&&(a.source_criterion_id||null)===(generic.criterion_id||null)&&a.kind===p.kind&&!['verified','cancelled'].includes(actionStatus(db,a))),'По этой оценке и критерию уже есть незавершённое мероприятие')}if(generic.kind==='sop_evaluation'&&generic.criterion_id||generic.kind==='weighted_sop'){invariant(!actionRows(db).some(a=>(generic.evaluation_id?a.source_evaluation_id===generic.evaluation_id&&a.source_criterion_id===generic.criterion_id:a.source_weighted_event_id===generic.weighted_event_id&&a.source_weighted_position===generic.weighted_position)&&a.kind===p.kind&&!['verified','cancelled'].includes(actionStatus(db,a))),'По этому критерию СОП уже есть незавершённое мероприятие')}if(generic.revision_id||generic.study_id){finding=id;insert(db,'finding',{id:finding,document_revision_id:generic.revision_id||null,study_id:generic.study_id||null,title:generic.label,severity:p.priority,created_at:e.occurred_at,state:'open'})}}
   if(p.response_id!==null){
    const r=one(db,"SELECT r.*,a.state,c.question FROM audit_response r JOIN audit_session a ON a.id=r.audit_id JOIN checklist_criterion c ON c.id=r.criterion_id WHERE r.id=?",[p.response_id]);
    invariant(r?.state==='final'&&r.response==='no','Источник — подтверждённое отклонение действующего аудита');
    const a=one(db,'SELECT mentor_id,trainee_id FROM audit_session WHERE id=?',[r.audit_id]);
    if(p.kind==='instructor_training')invariant(p.subject_id===a.mentor_id,'Переобучение относится к инструктору');
    if(p.kind==='trainee_training')throw Error('Аудит инструктора не подтверждает дефицит навыка обучаемого; используйте практическую оценку');
    finding=one(db,'SELECT id FROM finding WHERE audit_response_id=? AND state<>\'void\' ORDER BY id LIMIT 1',[r.id])?.id;
    if(!finding){finding=id;insert(db,'finding',{id:finding,audit_response_id:r.id,title:r.question,severity:p.priority,created_at:e.occurred_at,state:'open'})}
    invariant(!one(db,"SELECT id FROM action_item WHERE finding_id=? AND kind=? AND state NOT IN('cancelled','verified')",[finding,p.kind]),'Для замечания уже есть незавершённое мероприятие этого типа');
    db.run("UPDATE finding SET state='open' WHERE id=?",[finding]);
   }else if(!generic)invariant(p.kind==='corrective','Для обучения или развития требуется подтверждённое основание');
   insert(db,t,{id,finding_id:finding||null,goal_id:generic?.goal_id||null,source_assessment_id:generic?.assessment_id||null,source_self_id:generic?.self_id||null,comparison_self_id:p.comparison_self_id||null,source_criterion_id:generic?.criterion_id||null,source_assignment_id:generic?.assignment_id||null,source_evaluation_id:generic?.evaluation_id||null,source_weighted_event_id:generic?.weighted_event_id||null,source_weighted_position:generic?.weighted_position||null,owner_id:p.owner_id,title:p.title.trim(),due_on:p.due_on,state:'open',rev:1,kind:p.kind,subject_id:p.subject_id,priority:p.priority,created_at:e.occurred_at});return
  }
  invariant(e.operation==='update','Недопустимая операция');const a=actionRows(db,id)[0],review=taskResultReview(db,id);
  if(p.command==='review_assign'){
   exact(p,['command','actor_id','reviewer_id','reviewer_employment_id','review_due_on','note','business_offset_minutes']);const on=economicEventDay(e);
   invariant(review&&!['accepted','cancelled'].includes(review.state)&&old.state!=='cancelled'&&p.actor_id!==old.owner_id&&p.reviewer_id!==old.owner_id&&!previousTaskOwner(db,id,p.reviewer_id)&&isId(p.reviewer_employment_id)&&taskReviewEmployment(db,p.reviewer_id,on)===p.reviewer_employment_id&&(p.review_due_on===null||validDate(p.review_due_on)&&p.review_due_on>=on)&&required(p.note,2000),'Неверное переназначение проверяющего');
   person(db,p.actor_id);update(db,t,id,{state:old.state});return;
  }
  if(['review_accept','review_return'].includes(p.command)){
   exact(p,['command','reviewer_id','reviewer_employment_id','note','business_offset_minutes']);const on=economicEventDay(e);
   invariant(review?.state==='submitted'&&old.state==='implemented'&&p.reviewer_id===review.reviewer_id&&p.reviewer_employment_id===review.reviewer_employment_id&&taskReviewEmployment(db,p.reviewer_id,on)===p.reviewer_employment_id&&p.reviewer_id!==old.owner_id&&!previousTaskOwner(db,id,p.reviewer_id)&&typeof p.note==='string'&&p.note.length<=2000&&(p.command==='review_accept'||required(p.note,2000)),'Решение проверки недоступно');
   update(db,t,id,p.command==='review_return'?{state:'in_progress',result_note:null,implemented_at:null}:{state:'implemented'});return;
  }
  if(p.command==='handoff'){
   exact(p,['command','previous_owner_id','owner_id','actor_id','reason','scope_units','business_offset_minutes']);
   invariant(validTaskOwnershipPayload(p)&&p.previous_owner_id===old.owner_id&&(!review||p.owner_id!==review.reviewer_id)&&['open','in_progress','ineffective'].includes(actionStatus(db,a)),'Неверный исполнитель или состояние передачи');
   const on=economicEventDay(e);
   person(db,p.actor_id);person(db,p.owner_id);person(db,p.previous_owner_id);
   for(const id of [p.previous_owner_id,p.owner_id]){
    const current=rows(db,'SELECT unit_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,on,on]);
    invariant(current.length===1&&p.scope_units.includes(current[0].unit_id),'Нет однозначного кадрового основания для передачи');
   }
   invariant(p.scope_units.every(id=>one(db,'SELECT id FROM org_unit WHERE id=? AND archived=0',[id])),'Область передачи недоступна');
   const last=taskOwnershipEvents(db,id).at(-1);
   invariant(!last||last.owner_id===old.owner_id&&last.scope_units.every(x=>p.scope_units.includes(x)),'Нельзя потерять историческую область мероприятия');
   // Do not rewrite the author, deadline, source, status, result or prior
   // verification. The surrounding native change_event records all facts.
   update(db,t,id,{owner_id:p.owner_id});return;
  }
  if(p.command==='link_followup'){exact(p,['command','type','id']);invariant(['open','in_progress','ineffective'].includes(actionStatus(db,a))&&a.subject_id,'Связь добавляется до выполнения и только для определённого сотрудника');let x=null,column=null;if(p.type==='assignment'&&a.kind==='trainee_training'){x=one(db,"SELECT * FROM training_assignment WHERE id=? AND trainee_id=? AND state<>'cancelled'",[p.id,a.subject_id]);const src=a.source_assessment_id?one(db,'SELECT operation_id FROM assessment_session WHERE id=?',[a.source_assessment_id]):null;invariant(x&&x.id!==a.source_assignment_id&&x.operation_id===src?.operation_id,'Выберите новое обучение того же сотрудника по операции');column='followup_assignment_id'}else if(p.type==='assignment'&&a.kind==='instructor_training'){x=instructorRetrainingCandidate(db,a,p.id);invariant(x,'Выберите новое обучение инструктора по операции исходного аудита');column='followup_assignment_id'}else if(p.type==='enrollment'&&a.kind==='instructor_training'){x=one(db,"SELECT * FROM training_enrollment WHERE id=? AND trainee_id=? AND state<>'cancelled'",[p.id,a.subject_id]);column='followup_enrollment_id'}else if(p.type==='plan'&&a.kind==='development'){x=one(db,"SELECT * FROM development_plan WHERE id=? AND person_id=? AND state<>'cancelled'",[p.id,a.subject_id]);column='followup_plan_id'}invariant(x&&column,'Связанная программа / план недоступны');update(db,t,id,{[column]:p.id,...(!isCleanLc9(db)&&p.type==='assignment'&&a.kind==='instructor_training'?{followup_enrollment_id:null}:{})});return}
  if(p.command==='start'){exact(p,['command']);invariant(['open','ineffective'].includes(actionStatus(db,a)),'Мероприятие уже в работе или закрыто');update(db,t,id,{state:'in_progress',result_note:null,implemented_at:null});if(a.finding_id)db.run("UPDATE finding SET state='open' WHERE id=?",[a.finding_id]);return}
  if(p.command==='implement'){exact(p,['command','result',...(Object.hasOwn(p,'business_offset_minutes')?['business_offset_minutes']:[]),...(review?['actor_id','result_reviewer_id','result_reviewer_employment_id']:[])]);const on=economicEventDay(e);if(review)invariant(p.actor_id===old.owner_id&&p.result_reviewer_id===review.reviewer_id&&p.result_reviewer_employment_id===review.reviewer_employment_id&&taskReviewEmployment(db,review.reviewer_id,on)===review.reviewer_employment_id&&review.reviewer_id!==old.owner_id&&['in_progress','returned','effect_rework'].includes(review.state),'Сначала примите поручение в работу и проверьте назначенного проверяющего');invariant(['open','in_progress','ineffective'].includes(actionStatus(db,a))&&required(p.result),'Укажите фактический результат выполнения');for(const [table,id] of [['training_assignment',a.followup_assignment_id],['training_enrollment',a.followup_enrollment_id],['development_plan',a.followup_plan_id]])if(id)invariant(one(db,'SELECT state FROM '+table+' WHERE id=?',[id])?.state==='completed','Связанное обучение / план ещё не завершены');update(db,t,id,{state:'implemented',result_note:p.result,implemented_at:e.occurred_at});return}
  if(p.command==='cancel'){exact(p,['command','reason']);invariant(['open','in_progress','ineffective','implemented'].includes(actionStatus(db,a))&&required(p.reason),'Укажите основание отмены');update(db,t,id,{state:'cancelled',result_note:p.reason});return}
  exact(p,['command','verifier_id','audit_id','outcome','evidence',...(Object.hasOwn(p,'assessment_id')?['assessment_id']:[]),...(Object.hasOwn(p,'sop_evaluation_id')?['sop_evaluation_id']:[]),...(Object.hasOwn(p,'weighted_event_id')?['weighted_event_id']:[]),...(Object.hasOwn(p,'verification_date_basis')?['verification_date_basis']:[])]);invariant(!Object.hasOwn(p,'verification_date_basis')||p.verification_date_basis===ACTION_VERIFY_DATE_BASIS,'Неизвестное правило календаря проверки');const basis=p.verification_date_basis||'legacy-utc';invariant(p.command==='verify'&&old.state==='implemented'&&(!review||review.state==='accepted')&&['effective','ineffective','insufficient'].includes(p.outcome)&&required(p.evidence),'Требуется выполненное мероприятие и результат проверки');
  person(db,p.verifier_id);invariant(p.verifier_id!==old.owner_id&&!previousTaskOwner(db,id,p.verifier_id),'Проверяющий должен отличаться от текущего и прежних исполнителей');
  if(p.audit_id!==null)invariant(evidenceForAction(db,a,basis).some(x=>x.id===p.audit_id&&x.observed_at.slice(0,10)<=day(e)),'Нужен последующий аудит того же инструктора, операции, СОП и версии методики');
  if(p.outcome==='effective'&&a.audit_id)invariant(effectiveEvidence(db,a,p.audit_id,basis),'Эффект не подтверждён: нет положительного повторного аудита или нарушение повторилось');
  if(p.assessment_id)invariant(a.source_assessment_id&&practicalEvidenceForAction(db,a,basis).some(x=>x.id===p.assessment_id&&x.assessed_at.slice(0,10)<=day(e)),'Требуется последующая практическая оценка того же сотрудника и операции');
  if(p.outcome==='effective'&&a.source_assessment_id&&(a.kind==='trainee_training'||a.source_criterion_id))invariant(practicalEffect(db,a,p.assessment_id,basis),'Эффект переобучения не подтверждён последующей практической оценкой');
  if(p.sop_evaluation_id||p.weighted_event_id)invariant(!(p.sop_evaluation_id&&p.weighted_event_id)&&!!(p.sop_evaluation_id?a.source_evaluation_id&&a.source_criterion_id:a.source_weighted_event_id)&&sopEvidence(db,a,basis).some(x=>x.id===(p.sop_evaluation_id||p.weighted_event_id)&&x.date<=day(e)),'Выберите сопоставимую повторную оценку того же СОП и методики');
  if(p.outcome==='effective'&&(a.source_weighted_event_id||a.source_evaluation_id&&a.source_criterion_id))invariant(sopEffect(db,a,p.sop_evaluation_id||p.weighted_event_id,basis),'Эффект не подтверждён повторной оценкой конкретного критерия СОП');
  insert(db,'action_verification',{id:e.id,action_id:id,verifier_id:p.verifier_id,checked_at:e.occurred_at,outcome:p.outcome,audit_id:p.audit_id,assessment_session_id:p.assessment_id||null,sop_evaluation_id:p.sop_evaluation_id||null,weighted_event_id:p.weighted_event_id||null,evidence_note:p.evidence});
  update(db,t,id,{state:p.outcome==='effective'?'verified':p.outcome==='ineffective'?'ineffective':'implemented'});
  if(a.finding_id){const unresolved=one(db,"SELECT id FROM action_item WHERE finding_id=? AND state<>'verified' AND state<>'cancelled'",[a.finding_id]);if(!unresolved&&p.outcome==='effective')db.run("UPDATE finding SET state='resolved' WHERE id=?",[a.finding_id])}return
 }
 if(t==='schedule_event'){
  if(p.command==='reschedule'){
   exact(p,['command','previous_due_on','due_on','reason',...(Object.hasOwn(p,'business_offset_minutes')?['business_offset_minutes']:[])]);
   invariant(isCleanLc9(db)&&e.operation==='update'&&old?.state==='planned'&&['audit','practical','self_eval'].includes(scheduleKind(old))&&old.due_on===p.previous_due_on&&p.due_on!==old.due_on&&typeof p.reason==='string'&&p.reason.trim().length>0&&p.reason.length<=1000,'Переносится только открытое назначение с указанием прежней даты и основания');
   validateDueDate(e,p.due_on);
   invariant(!one(db,"SELECT id FROM schedule_event WHERE kind=? AND source_id=? AND due_on=? AND id<>?",[old.kind,old.source_id,p.due_on,id]),'На выбранную дату уже существует план этого источника');
   if(scheduleKind(old)==='self_eval'){
    const v=selfPlan(db,id);invariant(v&&['assigned','draft','returned'].includes(v.state)&&selfUnit(db,v.person_id,p.due_on)===v.unit_id&&selfRole(db,v.person_id,v.role,p.due_on),'Самооценка или назначение рабочей роли изменились');
    // Keep saved answers and attempt history; invalidate an old open form.
    db.run('UPDATE lc9_self_plan SET rev=rev+1,updated_at=? WHERE schedule_id=?',[e.occurred_at,id]);
   }else invariant(one(db,"SELECT id FROM training_assignment WHERE id=? AND state<>'cancelled' AND approval_json IS NOT NULL AND source_sha256 IS NOT NULL",[old.source_id]),'Исходное обучение больше недоступно');
   update(db,t,id,{due_on:p.due_on});return;
  }
  if(p.command==='plan_assessment'||old&&['practical','self_eval'].includes(scheduleKind(old)))return applyPlannedAssessment(db,e,old,{validateDueDate,day,person,exact,insert,update});
  if(!old){exact(p,['assignment_id','owner_id','due_on',...(Object.hasOwn(p,'lesson_id')?['lesson_id']:[]),...(Object.hasOwn(p,'business_offset_minutes')?['business_offset_minutes']:[])]);if(Object.hasOwn(p,'lesson_id'))invariant(isCleanLc9(db)&&isId(p.lesson_id)&&availableAuditLesson(db,p.assignment_id,p.lesson_id),'Выберите точное занятие TWI');person(db,p.owner_id);validateDueDate(e,p.due_on);invariant(e.operation==='create'&&one(db,"SELECT id FROM training_assignment WHERE id=? AND state<>'cancelled' AND source_sha256 IS NOT NULL",[p.assignment_id]),'Укажите назначение, ответственного и дату аудита');const previous=one(db,"SELECT * FROM schedule_event WHERE kind='audit' AND source_id=? AND due_on=?",[p.assignment_id,p.due_on]);invariant(!previous,previous?.state==='cancelled'?'На эту дату сохранён отменённый план аудита. История не перезаписывается; выберите другую дату.':previous?.state==='done'?'На эту дату уже есть завершённый план аудита или план с аннулированным подтверждением. Откройте его историю или выберите другую дату.':'Аудит этого назначения на выбранную дату уже запланирован');insert(db,t,{id,kind:'audit',owner_id:p.owner_id,source_id:p.assignment_id,due_on:p.due_on,state:'planned',source_type:'training_assignment',created_at:e.occurred_at,rev:1});return}
  if(p.command==='bind_lesson'){
   exact(p,['command','lesson_id']);invariant(isCleanLc9(db)&&e.operation==='update'&&old?.kind==='audit'&&old.source_type==='training_assignment'&&old.state==='planned'&&!auditLessonId(db,id)&&isId(p.lesson_id)&&availableAuditLesson(db,old.source_id,p.lesson_id),'Уточнить можно только открытый аудит без связи с занятием');update(db,t,id,{state:old.state});return;
  }
  if(p.command==='replan'){
   exact(p,['command','due_on',...(Object.hasOwn(p,'lesson_id')?['lesson_id']:[]),...(Object.hasOwn(p,'business_offset_minutes')?['business_offset_minutes']:[])]);
   if(Object.hasOwn(p,'lesson_id'))invariant(isCleanLc9(db)&&p.lesson_id===auditLessonId(db,id)&&availableAuditLesson(db,old.source_id,p.lesson_id),'При перепланировании сохраняется точное занятие TWI');invariant(e.operation==='update'&&old.kind==='audit'&&old.source_type==='training_assignment'&&scheduleDisplayState(db,old)==='needs_replan','Перепланировать можно аудит с аннулированным подтверждением');
   validateDueDate(e,p.due_on);invariant(one(db,"SELECT id FROM training_assignment WHERE id=? AND state<>'cancelled' AND source_sha256 IS NOT NULL",[old.source_id]),'Назначение обучения больше недоступно');person(db,old.owner_id);
   invariant(!one(db,"SELECT id FROM schedule_event WHERE kind='audit' AND source_id=? AND due_on=?",[old.source_id,p.due_on]),'Выберите другую дату: на эту дату уже существует план аудита');
   update(db,t,id,{state:'cancelled'});insert(db,t,{id:e.id,kind:'audit',owner_id:old.owner_id,source_id:old.source_id,due_on:p.due_on,state:'planned',source_type:'training_assignment',created_at:e.occurred_at,rev:1});return
  }
  invariant(e.operation==='update'&&old.state==='planned'&&old.kind==='audit'&&old.source_type==='training_assignment','Событие не доступно для изменения');
  if(p.command==='cancel'){exact(p,['command']);update(db,t,id,{state:'cancelled'});return}
  exact(p,['command','audit_id']);const a=plannedAuditFacts(db,old,day(e)).find(x=>x.id===p.audit_id);const lessonId=auditLessonId(db,id),lesson=lessonId&&boundAuditLesson(db,old);invariant(!lessonId||lesson?.state==='held'&&a?.training_session_id===lesson.session_id,'Аудит относится к другому занятию TWI');invariant(p.command==='complete'&&a,'Выберите ещё не использованный аудит того же назначения и ответственного, проведённый и зарегистрированный после планирования');update(db,t,id,{state:'done',completed_audit_id:a.id});return
 }
 throw Error('Неизвестное событие LC5')
}
