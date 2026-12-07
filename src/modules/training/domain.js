import {economicEventDay,businessDay} from '../../core/business-clock.js';
import {freezeMatrixVersion,archiveCorrectionProposal,archiveCorrectionSnapshot} from './matrix-view.js';
import {storeMatrixApplicability} from './matrix-applicability.js';
import {variants,jiStages,progressFor,currentStandard,isCurrentStandard,certificateValid,latestVerification,latestAssessment,enrollmentTasks,sharedTrainingTask,preparationForEnrollment,preparationTrainingDone,within,beforeRevocation,latest,latestTaskAssignment,lessonSchedule,observationProgress,additionalObservationStages,MAX_ADDITIONAL_OBSERVATIONS,retrainingChildren} from './training-facts.js';
export {variants,jiStages,progressFor,currentStandard,isCurrentStandard,certificateValid,latestVerification,latestAssessment,enrollmentTasks} from './training-facts.js';
import {REVISION_TITLE_SQL,documentTitle} from '../library/revision-title.js';
// LC4: explicit facts, reviewed qualifications and separately recorded admission.
import {invariant,one,rows,canonical,isId,foldKey} from '../../core/primitives.js';
import {isCleanLc9} from '../../core/lc9-clean-schema.js';
import {directoryPeople} from '../master-data/people-directory.js';
import {matchesRoleKind} from '../master-data/role-matching.js';
import {linkedTwi} from '../library/linked-materials.js';
import {validDate} from '../library/sop-review.js';
import {verifyMobileContext,recordMobileMapping,mobileObservationExists} from './mobile-audit.js';
import {isRC1Import,applyRC1Event} from './rc1-import.js';
import {LC5_TYPES,applyLC5Event} from './audit-domain.js';
import {SELF_LEVELS} from './builtin-forms.js';
import {workingSelfMethod,SELF_UNASSESSED} from './self-plan.js';
import {STANDARD_TYPES,PROGRAM_DOCS,applyStandardEvent} from './standard-workflows.js';
import {PREPARATION_FACT_TYPES,applyPreparationEvent,preparationFinishAllowed,preparationProgress} from './preparation-results.js';
import {equivalentRevisions} from './revision-impact.js';
import {validateJi2,ji2Stages,jiConfig} from './ji-v03.js';
import {instructionOutcomeResult,participationFor} from './instruction-records.js';
import {validateLessonFact} from './twi-lessons.js';
export const TRAINING_TYPES=Object.freeze({...LC5_TYPES,...STANDARD_TYPES,...PREPARATION_FACT_TYPES,
 competency_matrix:'Матрица компетенций',audit_session:'Аудит инструктора',mentor_self_evaluation:'Самооценка наставника',mentor_order:'Групповой приказ',mentor_credential:'Документы о подготовке',mentor_appointment:'Приказы о назначении',mentor_authorization:'Полномочия наставника',
 training_program:'Программа обучения',training_enrollment:'Персональная программа',training_task_result:'Результат задания программы',
 training_assignment:'Назначение обучения',training_session:'Факт инструктажа',training_verification:'Проверка знаний',
 assessment_session:'Практическая оценка / квалификация',admission_decision:'Решение о допуске',
 role_requirement:'Требование к компетенции',coverage_requirement:'Потребность в покрытии',development_plan:'План развития',development_goal:'Цель развития'
});
export const isLC41Event=e=>e.entity_type==='mentor_order'||(e.entity_type==='training_enrollment'&&Object.hasOwn(e.payload||{},'internship_start'));
export const PRACTICAL_CODE='PRACTICAL_APP8';
export const AUDIT_CODE='TWI_L1_RC1',AUDIT_STANDARD_CODE='TWI_L1_APP13',SELF_CODE='TWI_SELF_APP12';
export const isLC63Event=e=>e.entity_type==='checklist_version'&&['lean-audit-checklist-v2','lean-self-checklist-v2'].includes(e.payload?.format);
const extraFormats=['lean-practical-checklist-v2','lean-audit-checklist-v1','lean-self-checklist-v1','lean-audit-checklist-v2','lean-self-checklist-v2'];
export const isLC43Event=e=>e.entity_type==='competency_matrix';
export const isLC42Event=e=>['audit_session','mentor_self_evaluation'].includes(e.entity_type)||(e.entity_type==='checklist_version'&&[...extraFormats,'lean-sop-checklist-v2'].includes(e.payload?.format));
export const isTrainingEvent=e=>Object.hasOwn(TRAINING_TYPES,e.entity_type)||(e.entity_type==='checklist_version'&&['lean-practical-checklist-v1',...extraFormats].includes(e.payload?.format));
const exact=(p,keys)=>invariant(p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k)),'Некорректные поля LC4');
const text=(x,n=2000)=>typeof x==='string'&&x.length<=n;
const required=(x,n=500)=>text(x,n)&&x.trim().length>0;
const integer=(x,min=0,max=100000)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const date=x=>validDate(x);
const period=(a,b)=>date(a)&&(b===null||date(b)&&b>=a);
const plusDays=(day,n)=>{const v=new Date(day+'T00:00:00Z');v.setUTCDate(v.getUTCDate()+n);return v.toISOString().slice(0,10)};
const sha=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const roles=['instructor','mentor','internal_trainer'];
export const programKinds={entry:'Ввод в профессию',internship:'Стажировка',production:'Производственное обучение'};
export const parts={general:'Общая часть',individual:'Индивидуальная часть',practice:'Практические навыки',knowledge:'Проверка знаний'};
export const conclusions={not_meet:'Не соответствует',basic:'Соответствует базовому уровню',exceeds:'Превосходит базовый уровень'};
const active=(db,table,id)=>{invariant(isId(id),'Выберите запись: '+table);const x=one(db,'SELECT * FROM '+table+' WHERE id=?',[id]);invariant(x&&!x.archived,'Запись недоступна: '+table);return x};
const person=(db,id)=>active(db,'person',id);
const optional=(db,table,id)=>id===null?null:active(db,table,id);
const eventDay=e=>new Date(Date.parse(e.occurred_at)+14*3600000).toISOString().slice(0,10);
function roleMatches(db,id,day,allowed){
 return directoryPeople(db,day).find(x=>x.id===id)?.roles.some(x=>allowed.some(kind=>matchesRoleKind(x,kind)))
}
function hasRole(db,id,day,allowed){person(db,id);invariant(roleMatches(db,id,day,allowed),'У сотрудника нет действующего назначения нужной роли')}
export function activeEmployment(db,id,day){
 return !!one(db,`SELECT a.id FROM person_assignment a JOIN person p ON p.id=a.person_id JOIN org_unit u ON u.id=a.unit_id
 WHERE p.id=? AND p.archived=0 AND u.archived=0 AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? LIMIT 1`,[id,day,day]);
}
function roleForCredential(role){return role==='internal_trainer'?['internal_trainer']:role==='mentor'?['mentor']:['instructor']}
function level(db,scale,levelValue){active(db,'rating_scale',scale);invariant(integer(levelValue,0,1000)&&one(db,'SELECT value FROM rating_level WHERE scale_id=? AND value=?',[scale,levelValue]),'Уровень отсутствует в выбранной шкале')}
function effective(db,revisionId){const r=currentStandard(db,revisionId);invariant(r&&r.state==='effective'&&!r.archived&&r.operation_id&&r.source?.kind==='sop','Выберите действующую редакцию СОП, привязанную к операции');active(db,'operation',r.operation_id);return r}
function names(db,ids){return Object.fromEntries(Object.entries(ids).map(([k,id])=>[k,id?person(db,id).display_name:'']))}
// An official order must use the assigned position, not a profession fallback.
export function orderPosition(db,id,day){
 return one(db,"SELECT pos.name FROM person_assignment a JOIN position pos ON pos.id=a.position_id WHERE a.person_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? ORDER BY a.valid_from DESC,a.id LIMIT 1",[id,day,day])?.name||''
}
function appointmentValid(db,id,day){
 const x=one(db,'SELECT * FROM mentor_appointment WHERE id=?',[id]);if(!x||!within(day,x.valid_from,x.valid_to)||x.acknowledged_on>day||!beforeRevocation(x.revoked_at,day))return null;
 const c=certificateValid(db,x.credential_id,day);return c&&c.person_id===x.person_id&&c.role===x.role?x:null
}
// Status of instructor for an implementation task, independent from permission
// to teach a specific operation (authorizationValid remains unchanged).
function qualifiedAppointment(db,personId,day,role){
 if(!activeEmployment(db,personId,day)||!roleMatches(db,personId,day,[role]))return null;
 return rows(db,"SELECT * FROM mentor_appointment WHERE person_id=? AND role=? ORDER BY valid_from DESC,id",[personId,role]).find(x=>appointmentValid(db,x.id,day))??null;
}
export function instructorAppointment(db,personId,day){return qualifiedAppointment(db,personId,day,'instructor')}
export function internalTrainerAppointment(db,personId,day){return qualifiedAppointment(db,personId,day,'internal_trainer')}
// LC9: an externally confirmed instructor assignment is a native operation
// authorization, not a certificate, order, access grant or training fact.
// Only an explicit instructor role qualifies; do not infer it from ВТ,
// mentoring or a manager's title. Recognize the canonical profile and aliases.
const externalInstructorKeys=new Set(['lc81_twi_instructor','instructor','twi_instructor','инструктор','инструктор twi']);
const externalRoleKey=x=>String(x??'').normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().replaceAll('-','_');
export function externalInstructorEligible(db,id,day){
 return activeEmployment(db,id,day)&&rows(db,"SELECT b.code,b.name FROM role_assignment r JOIN business_role b ON b.id=r.role_id WHERE r.person_id=? AND b.archived=0 AND r.valid_from<=? AND coalesce(r.valid_to,'9999-12-31')>=?",[id,day,day]).some(r=>[r.code,r.name].some(v=>externalInstructorKeys.has(externalRoleKey(v))));
}
export function externalAuthorizationBasis(db,a){
 const clean=isCleanLc9(db);
 if(!a||(!clean&&(a.credential_id!==null||a.appointment_id!==null)))return null;
 const e=one(db,"SELECT payload_json FROM change_event WHERE entity_type='mentor_authorization' AND entity_id=? AND operation='create' AND expected_revision=0",[a.id]);
 if(!e)return null;
 const p=JSON.parse(e.payload_json);
 return p.person_id===a.person_id&&p.operation_id===a.operation_id&&p.approved_by===a.approved_by&&p.valid_from===a.valid_from&&p.valid_to===a.valid_to&&(clean?!Object.hasOwn(p,'credential_id')&&!Object.hasOwn(p,'appointment_id'):p.credential_id===null&&p.appointment_id===null)&&required(p.external_basis,500)?p.external_basis:null;
}
export function authorizationValid(db,id,day){
 const a=one(db,'SELECT * FROM mentor_authorization WHERE id=?',[id]);if(!a||!within(day,a.valid_from,a.valid_to)||!beforeRevocation(a.revoked_at,day))return false;
 if(isCleanLc9(db)||!a.credential_id||!a.appointment_id)return !!(externalAuthorizationBasis(db,a)&&externalInstructorEligible(db,a.person_id,day)&&one(db,'SELECT id FROM operation WHERE id=? AND archived=0',[a.operation_id]));
 const o=appointmentValid(db,a.appointment_id,day),c=certificateValid(db,a.credential_id,day);
 return !!(o&&c&&o.person_id===a.person_id&&c.person_id===a.person_id&&o.credential_id===c.id&&roleMatches(db,a.person_id,day,roleForCredential(c.role))&&one(db,'SELECT id FROM operation WHERE id=? AND archived=0',[a.operation_id]))
}
export function activeAuthorizations(db,operationId,day){return rows(db,'SELECT * FROM mentor_authorization WHERE operation_id=? ORDER BY valid_from DESC,id',[operationId]).filter(x=>authorizationValid(db,x.id,day))}
export function trainingMethods(db,code){return rows(db,'SELECT v.*,c.code method_code FROM checklist_version v JOIN checklist c ON c.id=v.checklist_id WHERE c.code=? ORDER BY v.version_no DESC',[code])}
export function auditMethods(db){return [...trainingMethods(db,AUDIT_CODE),...trainingMethods(db,AUDIT_STANDARD_CODE)]}
export const selfLevels=p=>p?.format==='lean-self-checklist-v2'?p.levels:SELF_LEVELS;
export function selfLevelsForMethod(db,id){const m=one(db,'SELECT methodology_json FROM checklist_version WHERE id=?',[id]);return selfLevels(m?JSON.parse(m.methodology_json):null)}
export function methodLabel(m){return (m.method_code===AUDIT_STANDARD_CODE?'Прил. 13 · ':m.method_code===AUDIT_CODE?'RC1 · ':'')+'v'+m.version_no+' · '+(m.state==='active'?'Действует':'История')}
export function practicalMethods(db){return trainingMethods(db,PRACTICAL_CODE)}
export function practicalCriteria(db,id){return rows(db,'SELECT * FROM checklist_criterion WHERE version_id=? ORDER BY position',[id])}
export function practicalResult(responses,total=11){const rated=responses.filter(x=>x.value===0||x.value===1),yes=rated.filter(x=>x.value===1).length;return {rated:rated.length,yes,total,fraction:total>0&&responses.length===total&&rated.length===total?yes/total:null}}
export function validatePracticalMethod(p){
 exact(p,['format','title','source_sha256','criteria']);invariant(['lean-practical-checklist-v1','lean-practical-checklist-v2'].includes(p.format)&&required(p.title,200)&&sha(p.source_sha256)&&Array.isArray(p.criteria)&&(p.format==='lean-practical-checklist-v1'?p.criteria.length===11:p.criteria.length>=1&&p.criteria.length<=100),'Нужна методика практики: 11 критериев v1 либо 1–100 критериев v2');
 p.criteria.forEach((x,i)=>{exact(x,['code','section','question']);invariant(x.code===i+1&&required(x.section,100)&&required(x.question,2500),'Неверный критерий '+(i+1))});return p
}
export function verifyTrainingSource(e,source,raw){
 invariant(e.entity_type==='training_assignment'&&e.operation==='create'&&source.kind==='sop'&&canonical(source)===canonical(e.payload.source),'Некорректный исходник назначения');
 const t=linkedTwi(raw.constructor);
 invariant(t.exists&&!t.outdated&&e.payload.plan_reviewed===true,'Сформируйте и проверьте актуальный план TWI в редакции СОП');
 if(e.payload.method_version==='JI-2')validateJi2(e.payload.variant,e.payload.method_config,raw.constructor.steps.length)
}
export function validateMentorMethod(p,format){
 exact(p,['format','title','source_sha256','criteria',...(format==='lean-self-checklist-v2'?['levels']:[])]);
 if(format==='lean-self-checklist-v2')invariant(p.levels&&Object.keys(p.levels).join(',')==='0,1,2,3'&&Object.values(p.levels).every(x=>required(x,200))&&p.criteria?.length===16,'Для приложения 14 нужны 16 критериев и шкала 0–3');
 if(format==='lean-audit-checklist-v2')invariant(p.criteria?.length===17,'Для приложения 13 нужны 17 критериев');
 invariant(['lean-audit-checklist-v1','lean-self-checklist-v1','lean-audit-checklist-v2','lean-self-checklist-v2'].includes(format)&&p.format===format&&required(p.title,200)&&sha(p.source_sha256)&&Array.isArray(p.criteria)&&p.criteria.length>0&&p.criteria.length<=100,'Некорректная методика наставника');
 p.criteria.forEach((x,i)=>{exact(x,['code','section','question',...(Object.hasOwn(x,'recommendation')?['recommendation']:[])]);invariant(x.code===i+1&&required(x.section,100)&&required(x.question,2500)&&(!Object.hasOwn(x,'recommendation')||text(x.recommendation,2500)),'Некорректный критерий '+(i+1))});return p
}
function createOnly(e,old){invariant(e.operation==='create'&&!old,'Историческая запись неизменяема; создайте новое событие')}
function changeOnly(e,old){invariant(e.operation==='update'&&old,'Недопустимая операция с записью')}
function assignment(db,id){const a=one(db,'SELECT * FROM training_assignment WHERE id=? AND source_sha256 IS NOT NULL',[id]);invariant(a,'Назначение обучения не найдено');return a}
function freshAssignment(db,p){const a=assignment(db,p.assignment_id);invariant(integer(p.assignment_rev,1)&&p.assignment_rev===a.rev,'Назначение изменилось. Откройте актуальную карточку.');return a}
export function latestQualification(db,personId,skillId,day='9999-12-31'){
 return one(db,`SELECT i.*,s.person_id,s.assessed_at,s.standard_revision_id,s.evaluator_id,s.assignment_id,s.recorded_at
 FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id
 WHERE s.person_id=? AND i.skill_id=? AND s.state='confirmed' AND substr(s.assessed_at,1,10)<=? ORDER BY s.assessed_at DESC,coalesce(s.recorded_at,'') DESC,s.id DESC LIMIT 1`,[personId,skillId,day])
}
// A verification of applicability can refer to an existing formal result
// in the SAME employee's preparation bundle. Never manufacture a new exam
// or transfer a generic protocol into the pre-practice gate for hazardous work.
export function preparationVerificationBasis(db,a,kind,day){
 if(!a?.enrollment_id||!['safety','theory'].includes(kind))return null;
 if(kind==='safety'&&(a.method_variant==='hazardous'||jiConfig(a)?.hazardous))return null;
 const b=preparationForEnrollment(db,a.enrollment_id);
 if(!b||b.trainee_id!==a.trainee_id)return null;
 const n=one(db,'SELECT * FROM training_enrollment WHERE id=?',[a.enrollment_id]);
 const t=n&&one(db,'SELECT * FROM training_program_task WHERE id=? AND program_id=?',[a.program_task_id,n.program_id]);
 if(!n||n.state==='cancelled'||n.trainee_id!==a.trainee_id||!t||t.sop_revision_id!==a.sop_revision_id||t.skill_id!==a.skill_id)return null;
 if([b.adaptation_id,b.safety_id,b.internship_id].some(id=>!one(db,"SELECT id FROM training_enrollment WHERE id=? AND state<>'cancelled'",[id])))return null;
 const q=preparationProgress(db,b);
 const f=kind==='safety'?q.safety.pass&&q.safety.fact:q.current&&q.positive&&q.commission;
 return f&&f.fact_on<=day?{id:f.id,preparation_id:b.id,kind,day:f.fact_on}:null;
}
export function verificationSourceId(db,v){
 if(!v)return null;
 const e=one(db,"SELECT payload_json FROM change_event WHERE entity_type='training_verification' AND entity_id=? AND operation='create'",[v.id]);
 return e?JSON.parse(e.payload_json).source_preparation_fact_id??null:null;
}
export function verificationPass(db,a,v,day){
 if(!v||v.result!=='pass'||v.evaluated_on>day)return false;
 const source=verificationSourceId(db,v);
 return !source||preparationVerificationBasis(db,a,v.kind,day)?.id===source;
}
function admissionRecordStatus(db,a,day){
 if(!a)return {record:null,status:'Нет решения',current:false};
 if(a.decision==='denied')return {record:a,status:'Не допущен',current:false};
 if(!beforeRevocation(a.revoked_at,day))return {record:a,status:'Отозван',current:false};
 if(a.valid_until&&a.valid_until<day)return {record:a,status:'Срок истёк',current:false};
 const current=isCurrentStandard(db,a.revision_id);
 if(!current)return {record:a,status:'Допуск по прежней версии · требуется анализ',current:false};
 const item=one(db,'SELECT * FROM assessment_item WHERE session_id=?',[a.qualification_id]);
 if(item?.valid_until&&item.valid_until<day)return {record:a,status:'Срок квалификации истёк · требуется анализ',current:false};
 const q=latestAssessment(db,a.assignment_id,'qualification'),p=latestAssessment(db,a.assignment_id,'practical'),s=latestVerification(db,a.assignment_id,'safety'),t=latestVerification(db,a.assignment_id,'theory');
 const training=one(db,'SELECT * FROM training_assignment WHERE id=?',[a.assignment_id]);
 if(q?.id!==a.qualification_id||p?.id!==a.practical_id||s?.id!==a.safety_id||t?.id!==a.theory_id||!training||!verificationPass(db,training,s,day)||!verificationPass(db,training,t,day))return {record:a,status:'Подтверждения изменились · требуется решение',current:false};
 return {record:a,status:'Допуск зарегистрирован',current:true}
}
export function admissionStatus(db,personId,operationId,day){return admissionRecordStatus(db,latest(db,'admission_decision','person_id=? AND operation_id=? AND decided_on<=?',[personId,operationId,day],'decided_on'),day)}
function store(db,table,data){const ks=Object.keys(data);db.run('INSERT INTO '+table+'('+ks.join(',')+') VALUES('+ks.map(()=>'?').join(',')+')',ks.map(k=>data[k]))}
function update(db,table,id,data){const ks=Object.keys(data);db.run('UPDATE '+table+' SET '+ks.map(k=>k+'=?').join(',')+',rev=rev+1 WHERE id=?',[...ks.map(k=>data[k]),id])}
function revoke(db,table,e,old){
 changeOnly(e,old);exact(e.payload,['command','reason']);invariant(e.payload.command==='revoke'&&required(e.payload.reason)&&!old.revoked_at,'Укажите основание отзыва');
 update(db,table,old.id,{revoked_at:e.occurred_at})
}
function noFuture(day,e){invariant(date(day)&&day<=eventDay(e),'Дата события не может быть в будущем')}
function validClock(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)&&date(s.slice(0,10))}
function exactAssignmentTarget(db,p,r){const skill=active(db,'skill',p.skill_id);invariant(skill.operation_id===r.operation_id,'Навык должен относиться к операции выбранного СОП');level(db,p.scale_id,p.target_level)}
export const CORPORATE_SCALE_NAME='Производственная компетенция (1–4)';
export const CORPORATE_SCALE_LEVELS=Object.freeze([[1,'Обучен'],[2,'Выполняет работу самостоятельно'],[3,'Выполняет работу мастерски'],[4,'Инструктор-наставник']].map(Object.freeze));
export function corporateScaleValid(db,id){
 const scale=one(db,'SELECT id,name FROM rating_scale WHERE id=? AND archived=0',[id]);
 return !!scale&&scale.name===CORPORATE_SCALE_NAME&&canonical(rows(db,'SELECT value,label FROM rating_level WHERE scale_id=? ORDER BY value',[id]).map(x=>[x.value,x.label]))===canonical(CORPORATE_SCALE_LEVELS);
}
export function applyTrainingEvent(db,e,old){
 const p=e.payload,id=e.entity_id,t=e.entity_type;
 if(isRC1Import(e))return applyRC1Event(db,e,old);
 if(Object.hasOwn(LC5_TYPES,t))return applyLC5Event(db,e,old);
 if(Object.hasOwn(STANDARD_TYPES,t))return applyStandardEvent(db,e,old);
 if(Object.hasOwn(PREPARATION_FACT_TYPES,t))return applyPreparationEvent(db,e,old);
 if(t==='checklist_version'){
  createOnly(e,old);const mentor=['lean-audit-checklist-v1','lean-self-checklist-v1','lean-audit-checklist-v2','lean-self-checklist-v2'].includes(p.format);if(mentor)validateMentorMethod(p,p.format);else validatePracticalMethod(p);const code=p.format==='lean-audit-checklist-v1'?AUDIT_CODE:p.format==='lean-audit-checklist-v2'?AUDIT_STANDARD_CODE:['lean-self-checklist-v1','lean-self-checklist-v2'].includes(p.format)?SELF_CODE:PRACTICAL_CODE,methods=trainingMethods(db,code);
  invariant(!methods.some(m=>canonical(JSON.parse(m.methodology_json))===canonical(p)),'Такая методика уже зарегистрирована');
  let c=one(db,'SELECT * FROM checklist WHERE code=?',[code]);if(!c){c={id:e.id};store(db,'checklist',{id:c.id,code,name:code===AUDIT_CODE?'Аудит 1-го уровня · RC1':code===AUDIT_STANDARD_CODE?'Аудит 1-го уровня · приложение 13':code===SELF_CODE?'Самооценка наставника':'Практическая оценка'})}
  store(db,t,{id,checklist_id:c.id,version_no:(methods[0]?.version_no||0)+1,state:'draft',methodology_json:canonical(p),rev:1});
  p.criteria.forEach(q=>store(db,'checklist_criterion',{id:id+':'+q.code,version_id:id,code:String(q.code),section_code:q.section,position:q.code,question:q.question}));
  db.run("UPDATE checklist_version SET state='retired',rev=rev+1 WHERE checklist_id=? AND state='active'",[c.id]);db.run("UPDATE checklist_version SET state='active' WHERE id=?",[id]);return
 }
 if(t==='mentor_credential'){
  if(old)return revoke(db,t,e,old);
  createOnly(e,old);exact(p,['person_id','kind','role','number','issuer','issued_on','valid_until','evidence','registered_by']);
  person(db,p.person_id);person(db,p.registered_by);noFuture(p.issued_on,e);
  invariant(['certificate','attendance'].includes(p.kind)&&roles.includes(p.role)&&required(p.number,200)&&required(p.issuer)&&required(p.evidence)&&period(p.issued_on,p.valid_until),'Заполните реквизиты фактического документа о подготовке');
  store(db,t,{id,...p,rev:1});return
 }
 if(t==='competency_matrix'){
  const offset=Object.hasOwn(p,'business_offset_minutes')?['business_offset_minutes']:[];
  const closedOn=businessDay(new Date(e.occurred_at),p.business_offset_minutes??0);
  if(old){
   changeOnly(e,old);exact(p,['command','reason',...offset,...(Object.hasOwn(p,'actor_id')?['actor_id']:[])]);
   invariant(old.state==='active'&&p.command==='retire'&&required(p.reason),'Укажите основание закрытия матрицы');
   if(Object.hasOwn(p,'actor_id'))person(db,p.actor_id);
   freezeMatrixVersion(db,old,{day:closedOn,at:e.occurred_at,actorId:p.actor_id??null,eventId:e.id,reason:p.reason});
   update(db,t,id,{state:'retired'});return
  }
  if(p.command==='correct_closed'){
   createOnly(e,old);exact(p,['command','previous_id','previous_rev','actor_id','reason','assessment_ids',...offset]);
   person(db,p.actor_id);
   const previous=one(db,'SELECT * FROM competency_matrix WHERE id=?',[p.previous_id]),latest=previous&&one(db,'SELECT id FROM competency_matrix WHERE code=? ORDER BY version_no DESC LIMIT 1',[previous.code]);
   invariant(previous?.state==='retired'&&previous.rev===p.previous_rev&&latest?.id===previous.id&&!one(db,"SELECT id FROM competency_matrix WHERE code=? AND state='active'",[previous.code])&&required(p.reason,500),'Корректируется только последняя закрытая версия; укажите основание');
   invariant(closedOn>=previous.target_on,'Архивная корректировка не может предшествовать концу периода');
   const q=archiveCorrectionProposal(db,previous,e.occurred_at);
   invariant(Array.isArray(p.assessment_ids)&&canonical(p.assessment_ids)===canonical(q.changes.map(x=>x.assessment_id)),'Источники архивной корректировки изменились');
   const version=previous.version_no+1,snapshot=archiveCorrectionSnapshot(q,{id,version,actor:p.actor_id,at:e.occurred_at,reason:p.reason});
   // The new native version is closed from birth. The original slice, labels,
   // baseline, roster, targets, admissions and source training remain intact.
   store(db,t,{id,code:previous.code,title:previous.title,author_id:previous.author_id,unit_id:previous.unit_id,shift_id:previous.shift_id,scale_id:previous.scale_id,base_on:previous.base_on,target_on:previous.target_on,roster_json:previous.roster_json,columns_json:previous.columns_json,baseline_json:previous.baseline_json,created_at:e.occurred_at,state:'retired',version_no:version,rev:1});
   db.run('INSERT INTO matrix_closed_snapshot(matrix_id,event_id,payload_json) VALUES(?,?,?)',[id,e.id,canonical(snapshot)]);return
  }
  createOnly(e,old);exact(p,['code','title','author_id','unit_id','shift_id','scale_id','base_on','target_on','roster','columns','baseline','previous_id','previous_rev',...offset,...(Object.hasOwn(p,'revision_reason')?['revision_reason']:[]),...(Object.hasOwn(p,'applicability')?['applicability']:[])]);
  invariant(required(p.code,80)&&required(p.title,200)&&period(p.base_on,p.target_on)&&p.target_on&&p.base_on<=eventDay(e),'Укажите код, название, дату среза и целевую дату');
  person(db,p.author_id);if(p.unit_id)active(db,'org_unit',p.unit_id);if(p.shift_id)active(db,'work_shift',p.shift_id);
  invariant(corporateScaleValid(db,p.scale_id),'Для матрицы нужна точная корпоративная шкала 1–4');
  invariant(Array.isArray(p.roster)&&p.roster.length>0&&p.roster.length<=300&&Array.isArray(p.columns)&&p.columns.length>0&&p.columns.length<=150&&p.roster.length*p.columns.length<=12000,'Выберите 1–300 сотрудников и 1–150 навыков; до 12000 ячеек');
  const people=new Set(),skills=new Set();
  const allowedUnits=new Set(p.unit_id?rows(db,'WITH RECURSIVE scope(id) AS (SELECT ? UNION SELECT u.id FROM org_unit u JOIN scope s ON u.parent_id=s.id) SELECT id FROM scope',[p.unit_id]).map(x=>x.id):[]);
  for(const r of p.roster){exact(r,['person_id','name','position','instructor']);const who=person(db,r.person_id);
   invariant(!people.has(r.person_id)&&r.name===who.display_name&&text(r.position,500)&&typeof r.instructor==='boolean','Некорректный или повторный сотрудник');people.add(r.person_id);
   const a=one(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,\'9999-12-31\')>=? ORDER BY valid_from DESC,id LIMIT 1',[r.person_id,p.base_on,p.base_on]);
   invariant(a&&(!p.unit_id||allowedUnits.has(a.unit_id))&&(!p.shift_id||a.shift_id===p.shift_id),'Сотрудник не входит в выбранный состав на дату матрицы');
   const expected=one(db,'SELECT name FROM position WHERE id=?',[a.position_id])?.name||one(db,'SELECT name FROM profession WHERE id=?',[a.profession_id])?.name||'';
   invariant(r.position===expected&&r.instructor===roleMatches(db,r.person_id,p.base_on,['instructor','mentor','internal_trainer']),'Должность или роль сотрудника изменилась');
  }
  for(const c of p.columns){exact(c,['skill_id','document_id','title']);const s=active(db,'skill',c.skill_id);invariant(!skills.has(c.skill_id)&&required(c.title,500),'Повтор навыка или пустой заголовок');skills.add(c.skill_id);
   if(c.document_id){const doc=active(db,'document',c.document_id),current=one(db,"SELECT id FROM document_revision WHERE document_id=? AND state='effective'",[doc.id]);const titles=current?[documentTitle(db,doc.id,current.id),doc.title,documentTitle(db,doc.id,null,true)]:[];invariant(doc.kind==='sop'&&doc.operation_id===s.operation_id&&current&&titles.some(title=>c.title===doc.code+' · '+title),'СОП не соответствует навыку или не введён в действие')}
   else invariant(!s.operation_id&&c.title===s.name,'Операционный навык должен быть связан с действующим СОП');
  }
  // Baseline stores evidence-backed values as they were displayed, never future
  // or manually fabricated qualification. Later assessments do not alter it.
  const m=matrixData(db,p.base_on),n=p.roster.length*p.columns.length;
  invariant(Array.isArray(p.baseline)&&p.baseline.length===n,'Неполный исходный срез матрицы');
  let i=0;for(const r of p.roster)for(const c of p.columns){
   const b=p.baseline[i++],x=m.cells.get(r.person_id+':'+c.skill_id),fact=x?.fact,doc=fact?.standard_revision_id?one(db,'SELECT document_id FROM document_revision WHERE id=?',[fact.standard_revision_id]):null;
   const actual=x?.valid&&x.revisionCurrent&&fact.scale_id===p.scale_id&&(!c.document_id||doc?.document_id===c.document_id)&&[1,2,3,4].includes(fact.level)?fact.level:null;
   exact(b,['person_id','skill_id','value','assessment_id']);
   invariant(b.person_id===r.person_id&&b.skill_id===c.skill_id&&b.value===actual&&b.assessment_id===(actual===null?null:fact.session_id),'Исходный срез изменился. Обновите предпросмотр');
  }
  const current=one(db,"SELECT * FROM competency_matrix WHERE code=? AND state='active'",[p.code]);
  invariant(p.previous_id===(current?.id||null)&&p.previous_rev===(current?.rev||0),'Матрица уже изменена другим пользователем. Обновите данные перед сохранением');
  const prev=one(db,'SELECT MAX(version_no) n FROM competency_matrix WHERE code=?',[p.code])?.n||0;
  if(Object.hasOwn(p,'revision_reason'))invariant(current&&p.code.startsWith('LC9M:')&&required(p.revision_reason,500),'Основание пересмотра допустимо только для действующего месячного листа');
  if(current)freezeMatrixVersion(db,current,{day:closedOn,at:e.occurred_at,actorId:p.author_id,eventId:e.id,reason:p.revision_reason??'Создание следующей версии матрицы'});
  db.run("UPDATE competency_matrix SET state='retired',rev=rev+1 WHERE code=? AND state='active'",[p.code]);
  store(db,t,{id,code:p.code,title:p.title,author_id:p.author_id,unit_id:p.unit_id,shift_id:p.shift_id,scale_id:p.scale_id,base_on:p.base_on,target_on:p.target_on,roster_json:canonical(p.roster),columns_json:canonical(p.columns),baseline_json:canonical(p.baseline),created_at:e.occurred_at,state:'active',version_no:prev+1,rev:1});if(Object.hasOwn(p,'applicability')){invariant(p.code.startsWith('LC9M:'),'Применимость закрепляется только в месячной матрице');storeMatrixApplicability(db,id,e.id,p.roster,p.columns,p.applicability)}return
 }
 if(t==='mentor_self_evaluation'){
  createOnly(e,old);exact(p,['person_id','method_id','evaluated_on','place','responses','feedback']);noFuture(p.evaluated_on,e);
  const who=person(db,p.person_id);hasRole(db,p.person_id,p.evaluated_on,['mentor','instructor','internal_trainer']);
  invariant(trainingMethods(db,SELF_CODE).some(x=>x.id===p.method_id&&x.state==='active')&&required(p.place)&&text(p.feedback),'Выберите действующую методику самооценки и место');
  const criteria=practicalCriteria(db,p.method_id),levels=selfLevelsForMethod(db,p.method_id);invariant(Array.isArray(p.responses)&&criteria.length>0&&p.responses.length===criteria.length,'Оцените все критерии самооценки');
  p.responses.forEach((x,i)=>{exact(x,['criterion_id','value','note']);invariant(x.criterion_id===criteria[i].id&&(Number.isInteger(x.value)&&Object.hasOwn(levels,String(x.value))||x.value===SELF_UNASSESSED&&workingSelfMethod(db,p.method_id))&&text(x.note),'Самооценка: уровень '+Object.keys(levels)[0]+'–'+Object.keys(levels).at(-1)+', незаполненное не равно нулю')});
  store(db,t,{id,person_id:p.person_id,method_id:p.method_id,evaluated_on:p.evaluated_on,place:p.place,person_name:who.display_name,responses_json:canonical(p.responses),feedback:p.feedback,recorded_at:e.occurred_at,rev:1});return
 }
 if(t==='audit_session'){
  if(old){changeOnly(e,old);exact(p,['command','reason']);invariant(old.assignment_id&&old.state==='final'&&p.command==='void'&&required(p.reason),'Укажите основание аннулирования');update(db,t,id,{state:'void',void_reason:p.reason});return}
  createOnly(e,old);const mobile=p.command==='mobile_lc5',native=p.command==='observe_lc5';exact(p,['assignment_id','assignment_rev','method_id','auditor_id','session_id','observed_on','responses','feedback',...(mobile?['command','mobile_record','mobile_hash']:native?['command']:[])]);
  const a=freshAssignment(db,p);noFuture(p.observed_on,e);person(db,p.auditor_id);
  hasRole(db,p.auditor_id,p.observed_on,['internal_trainer']);invariant(p.auditor_id!==a.mentor_id&&p.auditor_id!==a.trainee_id,'Внутренний тренер должен отличаться от инструктора и обучаемого');
  const fact=one(db,'SELECT * FROM training_session WHERE id=? AND assignment_id=? AND stage_code IS NOT NULL',[p.session_id,a.id]);
  invariant(a.state!=='cancelled'&&a.approval_json&&fact&&fact.held_at.slice(0,10)<=p.observed_on&&p.observed_on>=a.assigned_on&&required(p.feedback),'Выберите факт этого инструктажа, дату наблюдения и обратную связь');
  if(mobile)verifyMobileContext(db,p,a);else invariant(auditMethods(db).some(x=>x.id===p.method_id&&x.state==='active'),'Выберите действующую методику аудита L1');
  if(mobile||native)invariant(!mobileObservationExists(db,p,fact.id),'Такое наблюдение этого факта уже зарегистрировано; выберите другой фактический инструктаж или аннулируйте ошибочную запись');
  const criteria=practicalCriteria(db,p.method_id);invariant(Array.isArray(p.responses)&&criteria.length>0&&p.responses.length===criteria.length,'Заполните все критерии аудита');
  p.responses.forEach((x,i)=>{exact(x,['criterion_id','value','note']);invariant(x.criterion_id===criteria[i].id&&(x.value===0||x.value===1||(['not_observed','not_applicable'].includes(x.value)&&required(x.note,2000)))&&text(x.note),'Некорректный ответ аудита: для ненаблюдавшегося / неприменимого пункта укажите основание')});
  store(db,t,{id,version_id:p.method_id,mentor_id:a.mentor_id,auditor_id:p.auditor_id,trainee_id:a.trainee_id,operation_id:a.operation_id,standard_revision_id:a.sop_revision_id,training_session_id:fact.id,observed_at:p.observed_on,state:'draft',recorded_names_json:canonical(names(db,{mentor:a.mentor_id,auditor:p.auditor_id,trainee:a.trainee_id})),assignment_id:a.id,summary:p.feedback,recorded_at:e.occurred_at,rev:1});
  p.responses.forEach(x=>store(db,'audit_response',{id:id+':'+x.criterion_id,audit_id:id,version_id:p.method_id,criterion_id:x.criterion_id,response:x.value===1?'yes':x.value===0?'no':x.value,note:x.note}));db.run("UPDATE audit_session SET state='final' WHERE id=?",[id]);if(mobile)recordMobileMapping(db,e);return
 }
 if(t==='mentor_order'){
  createOnly(e,old);exact(p,['order_number','order_on','organization','city','approved_by','valid_from','valid_to','supplement_from','instructor_amount','trainer_amount','evidence','members']);
  const approver=person(db,p.approved_by);noFuture(p.order_on,e);
  invariant(required(p.order_number,200)&&required(p.organization,300)&&required(p.city,150)&&required(p.evidence)&&period(p.valid_from,p.valid_to)&&p.order_on<=p.valid_from&&Array.isArray(p.members)&&p.members.length>0&&p.members.length<=200,'Заполните реквизиты подписанного группового приказа');
  invariant([p.instructor_amount,p.trainer_amount].every(v=>v===null||integer(v,0,10000000)),'Доплата: целая сумма рублей или не установлена');
  invariant((p.instructor_amount===null&&p.trainer_amount===null)?p.supplement_from===null:date(p.supplement_from)&&p.supplement_from>=p.order_on,'Укажите дату начала доплаты');
  invariant(!one(db,'SELECT id FROM mentor_order WHERE organization=? AND order_number=? AND order_on=?',[p.organization,p.order_number,p.order_on]),'Такой групповой приказ уже зарегистрирован');
  const seen=new Set(),ids=new Set();
  const members=p.members.map(m=>{
   exact(m,['id','credential_id','acknowledged_on']);invariant(isId(m.id)&&!ids.has(m.id),'Повтор идентификатора назначения');ids.add(m.id);
   noFuture(m.acknowledged_on,e);invariant(m.acknowledged_on>=p.order_on,'Ознакомление не может предшествовать приказу');
   const c=certificateValid(db,m.credential_id,p.valid_from);invariant(c&&roles.includes(c.role),'Нужен действующий сертификат, а не свидетельство');
   const who=person(db,c.person_id),position=orderPosition(db,who.id,p.valid_from);
   invariant(position.trim(),'Укажите действующую должность сотрудника в справочнике: '+who.display_name);
   const key=who.id+':'+(c.role==='internal_trainer'?'internal_trainer':'instructor');invariant(!seen.has(key),'Сотрудник повторяется в одной группе приказа');seen.add(key);
   return {id:m.id,person_id:who.id,credential_id:c.id,role:c.role,order_number:p.order_number,order_on:p.order_on,approved_by:p.approved_by,valid_from:p.valid_from,valid_to:p.valid_to,acknowledged_on:m.acknowledged_on,evidence:p.evidence,order_id:id,person_name:who.display_name,position_name:position,rev:1}
  });
  const {members:ignored,...header}=p;store(db,t,{id,...header,approved_name:approver.display_name,recorded_at:e.occurred_at,rev:1});
  for(const m of members)store(db,'mentor_appointment',m);return
 }
 if(t==='mentor_appointment'){
  if(old)return revoke(db,t,e,old);
  createOnly(e,old);exact(p,['person_id','credential_id','role','order_number','order_on','approved_by','valid_from','valid_to','acknowledged_on','evidence']);
  person(db,p.person_id);person(db,p.approved_by);noFuture(p.order_on,e);noFuture(p.acknowledged_on,e);
  invariant(roles.includes(p.role)&&period(p.valid_from,p.valid_to)&&p.order_on<=p.valid_from&&p.acknowledged_on>=p.order_on&&required(p.order_number,200)&&required(p.evidence),'Заполните действительный приказ и ознакомление');
  const c=certificateValid(db,p.credential_id,p.valid_from);invariant(c&&c.person_id===p.person_id&&c.role===p.role,'Нужен действующий сертификат этой роли, не свидетельство о прослушивании');
  store(db,t,{id,...p,rev:1});return
 }
 if(t==='mentor_authorization'){
  if(old)return revoke(db,t,e,old);
  createOnly(e,old);const clean=isCleanLc9(db),external=Object.hasOwn(p,'external_basis');exact(p,['person_id','operation_id','approved_by','valid_from','valid_to',...(clean?[]:['credential_id','appointment_id']),...(external?['external_basis']:[])]);
  invariant(!clean||external,'В LC9 нужно внешнее основание полномочия');
  person(db,p.approved_by);active(db,'operation',p.operation_id);invariant(period(p.valid_from,p.valid_to),'Укажите период права обучать');
  if(external){
   invariant((clean||p.credential_id===null&&p.appointment_id===null)&&required(p.external_basis,500)&&p.approved_by!==p.person_id,'Укажите подтверждённое внешнее основание без самоназначения');
   invariant(externalInstructorEligible(db,p.person_id,p.valid_from),'Нужны действующее кадровое назначение и явная роль инструктора');
  }else{
   const o=appointmentValid(db,p.appointment_id,p.valid_from),c=certificateValid(db,p.credential_id,p.valid_from);
   invariant(o&&c&&o.person_id===p.person_id&&o.credential_id===c.id,'Право обучать требует действующего сертификата и приказа');hasRole(db,p.person_id,p.valid_from,roleForCredential(c.role));
  }
  invariant(!rows(db,'SELECT * FROM mentor_authorization WHERE person_id=? AND operation_id=?',[p.person_id,p.operation_id]).some(a=>!a.revoked_at&&a.valid_from<=(p.valid_to||'9999-12-31')&&(!a.valid_to||a.valid_to>=p.valid_from)),'Есть пересекающееся полномочие по операции');
  const {external_basis:ignored,...record}=p;store(db,t,{id,...record,rev:1});return
 }
 if(t==='training_program'){
  if(old){changeOnly(e,old);exact(p,['command','reason']);invariant(p.command==='retire'&&required(p.reason)&&old.state==='active','Версия программы уже завершена');update(db,t,id,{state:'retired'});return}
  createOnly(e,old);const standard=Object.hasOwn(p,'standard_kind');exact(p,['code','kind','title','profession_id','position_id','created_by','tasks',...(standard?['standard_kind']:[])]);
  if(standard)invariant(Object.hasOwn(PROGRAM_DOCS,p.standard_kind)&&PROGRAM_DOCS[p.standard_kind].kind===p.kind,'Выберите вид документа TWI 03');
  invariant(required(p.code,100)&&required(p.title)&&Object.hasOwn(programKinds,p.kind)&&Array.isArray(p.tasks)&&p.tasks.length>0&&p.tasks.length<=100,'Заполните программу и задания');
  optional(db,'profession',p.profession_id);optional(db,'position',p.position_id);person(db,p.created_by);
  if(p.standard_kind==='adaptation'||!standard&&p.kind==='internship')invariant(Object.keys(parts).every(k=>p.tasks.some(x=>x.part===k)),'План адаптации (или прежняя программа стажировки) должен содержать все четыре части');
  p.tasks.forEach(x=>{
   exact(x,['part','title','hours','day_offset','sop_revision_id','skill_id','scale_id','target_level']);
   invariant(Object.hasOwn(parts,x.part)&&required(x.title)&&typeof x.hours==='number'&&Number.isFinite(x.hours)&&x.hours>=0&&x.hours<=1000&&integer(x.day_offset,0,3660),'Некорректное задание программы');
   if(x.sop_revision_id){invariant(p.standard_kind!=='safety','В программе ОТ регистрируйте темы и протоколы, не дублируйте производственные инструктажи');const r=effective(db,x.sop_revision_id);exactAssignmentTarget(db,x,r)}
   else invariant(x.skill_id===null&&x.scale_id===null&&x.target_level===null,'Для задания с целевой компетенцией выберите СОП')
  });
  const previous=rows(db,'SELECT * FROM training_program').filter(x=>foldKey(x.code)===foldKey(p.code));
  invariant(previous.every(x=>x.kind===p.kind&&(!standard||!x.standard_kind||x.standard_kind===p.standard_kind)),'Код уже принадлежит другому виду программы');
  const version=Math.max(0,...previous.map(x=>x.version_no))+1,code=previous[0]?.code||p.code.trim();
  for(const x of previous.filter(x=>x.state==='active'))update(db,t,x.id,{state:'retired'});
  store(db,t,{id,code,version_no:version,kind:p.kind,...(standard?{standard_kind:p.standard_kind}:{}),title:p.title.trim(),profession_id:p.profession_id,position_id:p.position_id,created_by:p.created_by,created_at:e.occurred_at,state:'active',rev:1});
  p.tasks.forEach((x,i)=>store(db,'training_program_task',{id:id+':'+(i+1),program_id:id,position:i+1,...x}));return
 }
 if(t==='training_enrollment'){
  if(!old){
   createOnly(e,old);
   const hasPeriods=Object.hasOwn(p,'internship_start'),baseKeys=['program_id','trainee_id','mentor_id','manager_id','start_on','due_on','reason'];
   exact(p,hasPeriods?[...baseKeys,'internship_start','internship_end','entry_start','entry_end']:baseKeys);
   const program=one(db,'SELECT * FROM training_program WHERE id=? AND state=?',[p.program_id,'active']);invariant(program&&period(p.start_on,p.due_on)&&p.due_on&&required(p.reason),'Выберите активную программу, сроки и причину');
   if(hasPeriods){
    for(const [a,b] of [[p.internship_start,p.internship_end],[p.entry_start,p.entry_end]])invariant(a===null&&b===null||date(a)&&date(b)&&a<=b&&a>=p.start_on&&b<=p.due_on,'Периоды стажировки и ввода должны быть указаны полностью и входить в общий срок');
    if(program.kind==='internship'&&!program.standard_kind)invariant(p.internship_start&&p.internship_end&&p.entry_start&&p.entry_end,'Укажите оба периода из формы стажировки');
   }
   invariant(rows(db,'SELECT day_offset FROM training_program_task WHERE program_id=?',[program.id]).every(x=>plusDays(p.start_on,x.day_offset)<=p.due_on),'Срок персональной программы должен включать все задания');
   invariant(activeEmployment(db,p.trainee_id,p.start_on),'У обучаемого нет действующего назначения на работу');hasRole(db,p.mentor_id,p.start_on,program.standard_kind==='internship'?['mentor','instructor','internship_mentor']:['mentor','instructor']);person(db,p.manager_id);invariant(p.trainee_id!==p.mentor_id,'Сотрудник не может обучать себя');
   const a=one(db,"SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=? ORDER BY valid_from DESC LIMIT 1",[p.trainee_id,p.start_on,p.start_on]);
   invariant((!program.profession_id||a?.profession_id===program.profession_id)&&(!program.position_id||a?.position_id===program.position_id),'Программа не соответствует действующему назначению сотрудника');
   invariant(!one(db,"SELECT id FROM training_enrollment WHERE program_id=? AND trainee_id=? AND state='active'",[p.program_id,p.trainee_id]),'Такая персональная программа уже активна');
   store(db,t,{id,...p,state:'active',rev:1});return
  }
  changeOnly(e,old);exact(p,['command','actor_id','conclusion','feedback',...(p.command==='finish'&&Object.hasOwn(p,'business_offset_minutes')?['business_offset_minutes']:[])]);person(db,p.actor_id);
  if(p.command==='finish'&&Object.hasOwn(p,'business_offset_minutes'))economicEventDay(e);
  invariant(old.state==='active'&&['finish','cancel'].includes(p.command)&&required(p.feedback),'Укажите итог и обратную связь');
  if(p.command==='finish'){invariant(Object.hasOwn(conclusions,p.conclusion)&&enrollmentTasks(db,old).every(x=>x.done),'Сначала завершите задания программы и укажите заключение');preparationFinishAllowed(db,old,p.conclusion)}
  else invariant(p.conclusion===null,'Отмена не является квалификационным заключением');
  if(p.command==='cancel')invariant(!one(db,"SELECT id FROM training_assignment WHERE enrollment_id=? AND state IN('planned','in_progress')",[id]),'Сначала отмените незавершённые назначения программы');
  update(db,t,id,{state:p.command==='finish'?'completed':'cancelled',conclusion:p.conclusion,feedback:p.feedback,finished_by:p.actor_id,finished_at:e.occurred_at});return
 }
 if(t==='training_task_result'){
  createOnly(e,old);exact(p,['enrollment_id','task_id','actor_id','held_on','result','minutes','evidence','enrollment_rev']);person(db,p.actor_id);noFuture(p.held_on,e);
  const n=one(db,'SELECT * FROM training_enrollment WHERE id=?',[p.enrollment_id]),task=one(db,'SELECT * FROM training_program_task WHERE id=?',[p.task_id]);
  invariant(n?.state==='active'&&n.rev===p.enrollment_rev&&task?.program_id===n.program_id&&!task.sop_revision_id&&p.held_on>=n.start_on&&['completed','incomplete'].includes(p.result)&&integer(p.minutes,0,1440)&&required(p.evidence),'Недопустимое задание / результат. Задания по СОП закрываются фактом инструктажа.');
  const {enrollment_rev,...data}=p;store(db,t,{id,...data,recorded_at:e.occurred_at,rev:1});update(db,'training_enrollment',n.id,{state:n.state});return
 }
 if(t==='training_assignment'){
  if(!old){
   createOnly(e,old);const clean=isCleanLc9(db),revised=Object.hasOwn(p,'method_version');exact(p,['trainee_id','mentor_id','supervisor_id','authorization_id','revision_id','source','skill_id','scale_id','target_level','assigned_by','assigned_on','due_on','reason','variant','shift_id',...(clean?[]:['enrollment_id','program_task_id']),'plan_reviewed',...(revised?['method_version','method_config']:[]),...(Object.hasOwn(p,'retraining_source_id')?['retraining_source_id']:[])]);
   if(revised){invariant(p.method_version==='JI-2','Выберите действующую методику JI-2');validateJi2(p.variant,p.method_config)}else invariant(p.variant!=='fractional','Дробный инструктаж требует JI-2');
   const r=effective(db,p.revision_id);invariant(canonical(r.source)===canonical(p.source)&&p.plan_reviewed===true,'Исходник назначения должен соответствовать действующей редакции и проверенному TWI');
   invariant(period(p.assigned_on,p.due_on)&&p.due_on&&required(p.reason)&&Object.hasOwn(variants,p.variant),'Укажите даты, вид и основание обучения');
   invariant(r.effective_at&&p.assigned_on>=r.effective_at.slice(0,10),'Начало обучения не может предшествовать вступлению СОП в действие');
   invariant(activeEmployment(db,p.trainee_id,p.assigned_on),'У обучаемого нет действующего назначения на работу');person(db,p.assigned_by);invariant(p.trainee_id!==p.mentor_id,'Инструктор и обучаемый должны различаться');
   const auth=one(db,'SELECT * FROM mentor_authorization WHERE id=?',[p.authorization_id]);invariant(auth?.person_id===p.mentor_id&&auth.operation_id===r.operation_id&&authorizationValid(db,auth.id,p.assigned_on),'Выберите инструктора с действующим правом обучать этой операции');
   if(p.supervisor_id){hasRole(db,p.supervisor_id,p.assigned_on,['mentor','instructor']);invariant(p.supervisor_id!==p.trainee_id,'Наставник и обучаемый должны различаться')}
   optional(db,'work_shift',p.shift_id);exactAssignmentTarget(db,p,r);
   if(!clean&&(p.enrollment_id!==null||p.program_task_id!==null)){
    const n=one(db,'SELECT * FROM training_enrollment WHERE id=?',[p.enrollment_id]),task=one(db,'SELECT * FROM training_program_task WHERE id=?',[p.program_task_id]);
    invariant(!sharedTrainingTask(db,p.enrollment_id,p.program_task_id),'Общая операция уже относится к программе стажировки; назначьте её там');
    invariant(n?.state==='active'&&n.trainee_id===p.trainee_id&&task?.program_id===n.program_id&&task.sop_revision_id===r.id&&task.skill_id===p.skill_id&&task.scale_id===p.scale_id&&task.target_level===p.target_level&&p.assigned_on>=n.start_on&&p.due_on<=n.due_on&&!latestTaskAssignment(db,n.id,task.id),'Назначение не соответствует заданию персональной программы')
   }
   if(Object.hasOwn(p,'retraining_source_id')){
    const prior=isId(p.retraining_source_id)&&one(db,'SELECT * FROM training_assignment WHERE id=?',[p.retraining_source_id]),standard=prior&&currentStandard(db,prior.sop_revision_id);
    invariant(prior?.source_sha256&&prior.state!=='cancelled'&&standard?.document_id===r.document_id&&prior.trainee_id===p.trainee_id&&prior.operation_id===r.operation_id&&prior.skill_id===p.skill_id&&prior.scale_id===p.scale_id&&prior.target_level===p.target_level&&(clean||p.enrollment_id===null&&p.program_task_id===null),'Исходное назначение не соответствует повторному обучению');
    if(prior.sop_revision_id===r.id){
     invariant(prior.state==='completed'&&p.assigned_on>=prior.assigned_on,'Повторное обучение по той же редакции требует завершённого исходного инструктажа');
     invariant(!retrainingChildren(db,prior.id).some(x=>x.state!=='cancelled'),'По исходному назначению уже оформлено повторное обучение; откройте его');
    }else invariant(!one(db,"SELECT id FROM training_assignment WHERE trainee_id=? AND skill_id=? AND sop_revision_id=? AND state<>'cancelled'",[p.trainee_id,p.skill_id,r.id]),'Переобучение по новой редакции уже назначено');
   }
   invariant(!one(db,"SELECT id FROM training_assignment WHERE trainee_id=? AND sop_revision_id=? AND skill_id=? AND state IN('planned','in_progress')",[p.trainee_id,r.id,p.skill_id]),'У сотрудника уже есть открытое назначение по этому навыку и редакции');
   store(db,t,{id,trainee_id:p.trainee_id,mentor_id:p.mentor_id,supervisor_id:p.supervisor_id,operation_id:r.operation_id,sop_revision_id:r.id,twi_revision_id:r.id,due_on:p.due_on,state:'planned',rev:1,source_sha256:r.source.sha256,skill_id:p.skill_id,scale_id:p.scale_id,target_level:p.target_level,assigned_by:p.assigned_by,assigned_on:p.assigned_on,reason:p.reason,method_variant:p.variant,method_version:revised?'JI-2':'JI-1',method_config_json:revised?canonical(p.method_config):null,authorization_id:p.authorization_id,shift_id:p.shift_id,...(clean?{}:{enrollment_id:p.enrollment_id,program_task_id:p.program_task_id}),recorded_names_json:canonical(names(db,{trainee:p.trainee_id,instructor:p.mentor_id,supervisor:p.supervisor_id,assignedBy:p.assigned_by}))});
   return
  }
  changeOnly(e,old);
  if(p.command==='confirm_participation'){
   exact(p,['command','actor_id','fact_ids','note']);
   invariant(old.source_sha256&&p.actor_id===old.trainee_id&&Array.isArray(p.fact_ids)&&p.fact_ids.length>=1&&p.fact_ids.length<=100&&new Set(p.fact_ids).size===p.fact_ids.length&&p.fact_ids.every(isId)&&text(p.note,500),'Участие подтверждает только сам обучаемый по конкретным фактам');
   const pending=new Set(participationFor(db,id).pending);
   invariant(p.fact_ids.every(fid=>pending.has(fid)),'Факт недоступен или участие уже подтверждено');
   // The unchanged assignment state and its new revision are persisted here.
   // applyEvent appends this acknowledgment to change_event atomically.
   // Never update a training_session, even its acknowledgment flag.
   update(db,t,id,{state:old.state});return
  }
  invariant(old.source_sha256&&(['planned','in_progress'].includes(old.state)||old.state==='completed'&&['add_observation','schedule_observation'].includes(p.command)),'Назначение закрыто или не содержит исходной редакции');
  if(p.command==='approve'){
   exact(p,['command','responsible_id','head_id','approved_on','note']);person(db,p.responsible_id);person(db,p.head_id);noFuture(p.approved_on,e);
   const r=effective(db,old.sop_revision_id);invariant(r.effective_at&&p.approved_on>=r.effective_at.slice(0,10)&&text(p.note)&&!old.approval_json,'План должен быть актуальным и ещё не согласован. Согласование допускается до планового начала обучения.');
   update(db,t,id,{approval_json:canonical({...p,names:names(db,{responsible:p.responsible_id,head:p.head_id})})});return
  }
  if(p.command==='schedule_lesson'){
   exact(p,['command','scheduled_on','scheduled_time','reason','actor_id','business_offset_minutes']);
   person(db,p.actor_id);
   invariant(p.actor_id!==old.trainee_id&&old.approval_json&&isCurrentStandard(db,old.sop_revision_id)&&!progressFor(db,old).intro,'Дата занятия назначается для согласованного актуального незавершённого инструктажа');
   const today=businessDay(new Date(e.occurred_at),p.business_offset_minutes),previous=lessonSchedule(db,old);
   invariant(required(p.reason,500),'Укажите причину назначения или переноса занятия');
   invariant(p.scheduled_on===null?p.scheduled_time===null&&!!previous:date(p.scheduled_on)&&p.scheduled_on>=today&&p.scheduled_on>=old.assigned_on&&p.scheduled_on<=old.due_on&&(p.scheduled_time===null||typeof p.scheduled_time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.scheduled_time)),'Дата занятия должна быть в пределах согласованного периода; время без даты недопустимо');
   invariant(p.scheduled_on===null||activeEmployment(db,old.trainee_id,p.scheduled_on)&&activeEmployment(db,old.mentor_id,p.scheduled_on)&&authorizationValid(db,old.authorization_id,p.scheduled_on),'На дату занятия нужны действующие назначения сотрудников и право инструктора');
   invariant(!previous||p.scheduled_on!==previous.date||p.scheduled_time!==previous.time,'Дата и время занятия не изменились');
   // The event itself is the durable schedule; increment native revision
   // for concurrency without changing approval, deadline, facts or grade.
   update(db,t,id,{state:old.state});return
  }
  if(['add_observation','schedule_observation'].includes(p.command)){
   exact(p,['command','stage_code','scheduled_on','scheduled_time','reason','actor_id','business_offset_minutes']);
   const pr=progressFor(db,old),today=businessDay(new Date(e.occurred_at),p.business_offset_minutes),v=observationProgress(db,old,today,pr).find(x=>x.code===p.stage_code),add=p.command==='add_observation',extra=add?additionalObservationStages(db,id):[];
   invariant(p.actor_id===old.mentor_id&&pr.supportOn&&old.approval_json&&isCurrentStandard(db,old.sop_revision_id)&&(add?extra.length<MAX_ADDITIONAL_OBSERVATIONS&&p.stage_code==='extra'+(extra.length+1)&&p.scheduled_on!==null:v?.pending),'Планирует назначенный инструктор после выдачи задания на самостоятельную отработку; наблюдение должно оставаться открытым (не более 10 дополнительных)');
   invariant(required(p.reason,500),'Укажите причину назначения или переноса наблюдения');
   invariant(p.scheduled_on===null?p.scheduled_time===null&&!!v?.scheduled_on:date(p.scheduled_on)&&p.scheduled_on>=today&&p.scheduled_on>=pr.supportOn&&(p.scheduled_time===null||typeof p.scheduled_time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.scheduled_time)),'Укажите действительную дату наблюдения не ранее сегодняшнего дня и начала сопровождения');
   invariant(p.scheduled_on===null||activeEmployment(db,old.trainee_id,p.scheduled_on)&&activeEmployment(db,old.mentor_id,p.scheduled_on)&&authorizationValid(db,old.authorization_id,p.scheduled_on),'На дату наблюдения нужны действующие назначения сотрудников и право инструктора');
   invariant(add||p.scheduled_on!==v.scheduled_on||p.scheduled_time!==v.scheduled_time,'Дата и время наблюдения не изменились');
   // Do not change the required month, approval, competence or admission.
   update(db,t,id,{state:old.state});return
  }
  if(p.command==='reschedule'){
   exact(p,['command','due_on','reason']);invariant(date(p.due_on)&&p.due_on>=old.assigned_on&&required(p.reason),'Укажите новый срок и причину');
   if(old.enrollment_id){const n=one(db,'SELECT * FROM training_enrollment WHERE id=?',[old.enrollment_id]);invariant(n?.state==='active'&&p.due_on<=n.due_on,'Срок назначения не может выходить за пределы персональной программы')}
   update(db,t,id,{due_on:p.due_on,change_reason:p.reason,approval_json:null});return
  }
  exact(p,['command','reason']);invariant(p.command==='cancel'&&required(p.reason),'Укажите причину отмены');update(db,t,id,{state:'cancelled',change_reason:p.reason});return
 }
 if(t==='training_session'){
  createOnly(e,old);const structured=Object.hasOwn(p,'protocol');exact(p,['assignment_id','assignment_rev','stage_code','held_at','duration_minutes','result','notes','witness_id','mentor_ack','trainee_ack',...(structured?['protocol']:[]),...(Object.hasOwn(p,'lesson_id')?['lesson_id']:[])]);
  const a=freshAssignment(db,p),day=String(p.held_at).slice(0,10),pr=progressFor(db,a),stage=pr.stages.find(x=>x.code===p.stage_code);
  if(Object.hasOwn(p,'lesson_id')){invariant(isCleanLc9(db),'Связь занятия TWI предназначена для LC9');validateLessonFact(db,a.id,p.lesson_id,p.held_at,p.stage_code)}
  invariant(a.state!=='cancelled'&&a.approval_json&&isCurrentStandard(db,a.sop_revision_id),'Сначала согласуйте актуальное назначение. Для изменённого СОП требуется пересмотр.');
  const dateOnly=structured&&isCleanLc9(db)&&date(p.held_at)&&p.duration_minutes===null;
  invariant(stage&&(dateOnly||validClock(p.held_at)&&integer(p.duration_minutes,1,1440))&&day>=a.assigned_on&&day>=JSON.parse(a.approval_json).approved_on&&day<=eventDay(e)&&['completed','incomplete'].includes(p.result)&&required(p.notes),'Укажите этап, фактическую дату и результат');
  const mixedDay=dateOnly||pr.facts.some(f=>f.held_at===day);
  invariant(!pr.facts.some(f=>f.held_at.slice(0,10)>day||!mixedDay&&f.held_at>p.held_at),'Факты должны регистрироваться в хронологическом порядке');
  invariant(stage.additional?!!pr.supportOn&&!pr.done.has(stage.code):pr.done.has(stage.code)||stage.code===pr.next?.code,'Сначала завершите предыдущий этап; повторения разрешены, закрытое дополнительное наблюдение не переписывается');
  invariant(authorizationValid(db,a.authorization_id,day),'Право инструктора обучать операции недействительно на дату факта');
  invariant(p.mentor_ack===true&&typeof p.trainee_ack==='boolean','Факт подтверждает инструктор; участие обучаемого учитывается отдельно');
  if(structured){
   const q=p.protocol;exact(q,['observation','step_position','next_action','summary']);
   invariant(p.trainee_ack===false&&instructionOutcomeResult(stage,q.observation)===p.result&&text(q.next_action,500),'Неверное наблюдение для этапа методики');
   if(q.observation==='conducted')invariant(dateOnly&&a.method_variant==='classic'&&!jiConfig(a)?.hazardous&&p.witness_id===null&&q.step_position===null&&q.summary===null&&q.next_action===''&&p.result==='completed','Нейтральный факт допустим только для обычного занятия без оценки');
   invariant(q.step_position===null||integer(q.step_position,1)&&!!one(db,'SELECT position FROM document_step WHERE revision_id=? AND position=?',[a.sop_revision_id,q.step_position]),'Выберите точный шаг закреплённой редакции СОП');
   invariant(!['with_help','needs_help'].includes(q.observation)||q.step_position!==null,'Укажите шаг СОП, на котором потребовалась помощь');
   invariant(p.result==='completed'||required(q.next_action,500),'Укажите, что повторить или сделать дальше');
   if(q.summary!==null){exact(q.summary,['worked','repeat','next']);invariant(Object.values(q.summary).every(x=>required(x,500)),'Заполните итог: что получилось, что повторить, что дальше')}
  }
  const witness=optional(db,'person',p.witness_id);
  if(a.method_variant==='special'&&stage.phase==='presentation')invariant(witness&&witness.id!==a.trainee_id&&(a.method_version!=='JI-2'||witness.id!==a.mentor_id),'Укажите отдельного демонстратора со специальными навыками');
  if((a.method_variant==='hazardous'||jiConfig(a)?.hazardous)&&stage.phase==='practice'){const safety=latestVerification(db,a.id,'safety');invariant(verificationPass(db,a,safety,day),'Сначала зарегистрируйте подтверждение обязательной проверки безопасности')}
  store(db,t,{id,assignment_id:a.id,mentor_id:a.mentor_id,held_at:p.held_at,notes:p.notes,result:p.result,steps_json:canonical({version:a.method_version,variant:a.method_variant,stage:stage.code,label:stage.label,...(stage.execution?{execution:stage.execution}:{}),...(stage.segment?{segment:stage.segment}:{}),repeat:pr.done.has(stage.code),...(structured?{protocol:p.protocol}:{})}),rev:1,stage_code:stage.code,duration_minutes:p.duration_minutes,witness_id:p.witness_id,witness_name:witness?.display_name||null,mentor_ack:1,trainee_ack:p.trainee_ack?1:0,recorded_at:e.occurred_at});
  const done=progressFor(db,a);update(db,'training_assignment',a.id,{state:done.complete?'completed':'in_progress'});
  if(a.enrollment_id){const n=one(db,'SELECT * FROM training_enrollment WHERE id=?',[a.enrollment_id]);if(n?.state==='active')update(db,'training_enrollment',n.id,{state:n.state})}return
 }
 if(t==='training_verification'){
  createOnly(e,old);const sourced=Object.hasOwn(p,'source_preparation_fact_id');
  exact(p,['assignment_id','assignment_rev','kind','evaluator_id','evaluated_on','result','evidence','feedback',...(sourced?['source_preparation_fact_id']:[])]);
  const a=freshAssignment(db,p);person(db,p.evaluator_id);noFuture(p.evaluated_on,e);
  if(sourced){const b=preparationVerificationBasis(db,a,p.kind,p.evaluated_on);invariant(b&&isId(p.source_preparation_fact_id)&&b.id===p.source_preparation_fact_id&&p.result==='pass','Исходный протокол не подтверждён или неприменим к этому назначению')}
  invariant(a.state!=='cancelled'&&a.approval_json&&isCurrentStandard(db,a.sop_revision_id)&&p.evaluator_id!==a.trainee_id&&p.evaluated_on>=a.assigned_on&&p.evaluated_on>=JSON.parse(a.approval_json).approved_on&&['safety','theory'].includes(p.kind)&&['pass','fail'].includes(p.result)&&required(p.evidence)&&required(p.feedback),'Проверка требует согласованного назначения, отдельного оценщика, даты, результата и основания');
  const prev=latestVerification(db,a.id,p.kind);invariant(!prev||p.evaluated_on>=prev.evaluated_on,'Нельзя подменить историю более ранней проверкой');
  const {assignment_rev,source_preparation_fact_id,...data}=p;store(db,t,{id,...data,recorded_at:e.occurred_at,rev:1});update(db,'training_assignment',a.id,{state:a.state});return
 }
 if(t==='assessment_session'){
  // LC8.1: a general (non-operational) skill may be evidenced independently
  // of a SOP. This is an immutable actual observation, not a qualification
  // or permission to perform an operation.
  if(p.command==='general_skill'){
   createOnly(e,old);
   exact(p,['command','person_id','evaluator_id','skill_id','scale_id','assessed_on','observation_state','level','valid_until','evidence','feedback','previous_assessment_id']);
   person(db,p.person_id);person(db,p.evaluator_id);noFuture(p.assessed_on,e);
   const s=active(db,'skill',p.skill_id);active(db,'skill_category',s.category_id);active(db,'rating_scale',p.scale_id);
   invariant(!s.operation_id&&p.person_id!==p.evaluator_id&&required(p.evidence,2000)&&required(p.feedback,2000),'Общий навык требует отдельного оценщика и подтверждения; операция оценивается через обучение по СОП');
   invariant(['rated','not_observed','not_applicable'].includes(p.observation_state),'Укажите состояние наблюдения');
   if(p.observation_state==='rated'){level(db,p.scale_id,p.level);invariant(period(p.assessed_on,p.valid_until),'Некорректный срок оценки')}
   else invariant(p.level===null&&p.valid_until===null,'Отсутствие наблюдения не является числовой оценкой');
   const previous=latestQualification(db,p.person_id,p.skill_id);
   invariant(p.previous_assessment_id===(previous?.session_id??null)&&(!previous||p.assessed_on>=previous.assessed_at.slice(0,10)),'История оценки изменилась либо дата предшествует последней оценке');
   store(db,t,{id,person_id:p.person_id,evaluator_id:p.evaluator_id,assessed_at:p.assessed_on,state:'draft',assessment_kind:'general_skill',notes:p.evidence,feedback:p.feedback,recorded_at:e.occurred_at,recorded_names_json:canonical(names(db,{trainee:p.person_id,evaluator:p.evaluator_id})),supersedes_id:p.previous_assessment_id,rev:1});
   store(db,'assessment_item',{id:e.id,session_id:id,skill_id:p.skill_id,scale_id:p.scale_id,level:p.level,observation_state:p.observation_state,valid_until:p.valid_until,evidence_note:p.evidence});
   db.run("UPDATE assessment_session SET state='confirmed' WHERE id=?",[id]);return
  }
  createOnly(e,old);
  const a=freshAssignment(db,p);person(db,p.evaluator_id);noFuture(p.assessed_on,e);
  invariant(a.state!=='cancelled'&&a.approval_json&&isCurrentStandard(db,a.sop_revision_id)&&p.evaluator_id!==a.trainee_id&&p.assessed_on>=a.assigned_on&&p.assessed_on>=JSON.parse(a.approval_json).approved_on&&required(p.feedback),'Нужна актуальная согласованная запись, отдельный оценщик и обратная связь');
  const prev=latestAssessment(db,a.id,p.command);invariant(!prev||p.assessed_on>=prev.assessed_at.slice(0,10),'Нельзя подменить историю более ранней оценкой');
  const pr=progressFor(db,a),latestTrial=pr.facts.filter(x=>x.stage_code.startsWith('try')&&x.result==='completed').at(-1);
  invariant(pr.intro&&latestTrial&&p.assessed_on>=latestTrial.held_at.slice(0,10),'Сначала завершите вводную часть инструктажа и практические пробы');
  const common={id,person_id:a.trainee_id,evaluator_id:p.evaluator_id,training_session_id:latestTrial.id,operation_id:a.operation_id,standard_revision_id:a.sop_revision_id,assessed_at:p.assessed_on,state:'draft',assignment_id:a.id,assessment_kind:p.command,feedback:p.feedback,recorded_at:e.occurred_at,recorded_names_json:canonical(names(db,{trainee:a.trainee_id,evaluator:p.evaluator_id})),rev:1};
  if(p.command==='practical'){
   exact(p,['command','assignment_id','assignment_rev','evaluator_id','assessed_on','method_id','responses','conclusion','feedback']);
   invariant(practicalMethods(db).some(x=>x.id===p.method_id&&x.state==='active')&&Object.hasOwn(conclusions,p.conclusion),'Выберите действующую методику практики и фактическое заключение');
   const c=practicalCriteria(db,p.method_id);invariant(c.length>0&&Array.isArray(p.responses)&&p.responses.length===c.length,'Необходимо ответить на все '+c.length+' критериев');
   p.responses.forEach((x,i)=>{exact(x,['criterion_id','value','note']);invariant(x.criterion_id===c[i].id&&(x.value===0||x.value===1)&&text(x.note),'Неверный ответ практической оценки')});
   store(db,t,{...common,method_id:p.method_id,responses_json:canonical(p.responses),conclusion:p.conclusion})
  }else{
   exact(p,['command','assignment_id','assignment_rev','evaluator_id','assessed_on','practical_id','observation_state','level','valid_until','evidence','feedback']);
   invariant(p.command==='qualification'&&['rated','not_observed','not_applicable'].includes(p.observation_state)&&required(p.evidence),'Укажите отдельное решение об уровне навыка');
   const practical=latestAssessment(db,a.id,'practical');invariant(practical&&practical.id===p.practical_id&&p.assessed_on>=practical.assessed_at.slice(0,10),'Выберите последнюю практическую оценку этого назначения');
   invariant(p.valid_until===null||period(p.assessed_on,p.valid_until),'Некорректный срок уровня');
   if(p.observation_state==='rated')level(db,a.scale_id,p.level);else invariant(p.level===null&&p.valid_until===null,'Не наблюдалось / неприменимо — не числовая оценка');
   store(db,t,{...common,practical_id:practical.id,notes:p.evidence});
   store(db,'assessment_item',{id:e.id,session_id:id,skill_id:a.skill_id,scale_id:a.scale_id,level:p.level,observation_state:p.observation_state,valid_until:p.valid_until,evidence_note:p.evidence})
  }
  db.run("UPDATE assessment_session SET state='confirmed' WHERE id=?",[id]);update(db,'training_assignment',a.id,{state:a.state});return
 }
 if(t==='admission_decision'){
  if(old){changeOnly(e,old);exact(p,['command','reason']);invariant(p.command==='revoke'&&old.decision==='granted'&&!old.revoked_at&&required(p.reason),'Укажите основание отзыва допуска');update(db,t,id,{revoked_at:e.occurred_at,revoke_reason:p.reason});return}
  createOnly(e,old);exact(p,['assignment_id','assignment_rev','actor_id','decided_on','valid_until','decision','evidence','feedback']);
  const a=freshAssignment(db,p);person(db,p.actor_id);noFuture(p.decided_on,e);
  invariant(a.state!=='cancelled'&&a.approval_json&&isCurrentStandard(db,a.sop_revision_id)&&p.actor_id!==a.trainee_id&&p.decided_on>=a.assigned_on&&p.decided_on>=JSON.parse(a.approval_json).approved_on&&period(p.decided_on,p.valid_until)&&['granted','denied'].includes(p.decision)&&required(p.evidence)&&required(p.feedback),'Допуск требует явного решения ответственного, даты, основания и обратной связи');
  const q=latestAssessment(db,a.id,'qualification'),pr=latestAssessment(db,a.id,'practical'),s=latestVerification(db,a.id,'safety'),th=latestVerification(db,a.id,'theory');
  const previous=latest(db,'admission_decision','person_id=? AND operation_id=?',[a.trainee_id,a.operation_id],'decided_on');
  invariant(!previous||p.decided_on>=previous.decided_on,'Нельзя подменить историю более ранним решением');
  if(p.decision==='granted'){
   const item=q&&one(db,'SELECT * FROM assessment_item WHERE session_id=?',[q.id]);
   invariant(pr&&q&&q.practical_id===pr.id&&pr.conclusion!=='not_meet'&&item?.observation_state==='rated'&&(!item.valid_until||item.valid_until>=p.decided_on)&&verificationPass(db,a,s,p.decided_on)&&verificationPass(db,a,th,p.decided_on)&&[q.assessed_at,pr.assessed_at,s.evaluated_on,th.evaluated_on].every(x=>x.slice(0,10)<=p.decided_on),'Нужны последняя практическая оценка, подтверждённый уровень, положительные проверки ОТ и теории. Процент сам по себе не выдаёт допуск.');
  }else invariant(p.valid_until===null,'Отказ не имеет срока действия');
  const {assignment_rev,...data}=p;store(db,t,{id,...data,person_id:a.trainee_id,operation_id:a.operation_id,revision_id:a.sop_revision_id,qualification_id:q?.id||null,practical_id:pr?.id||null,safety_id:s?.id||null,theory_id:th?.id||null,recorded_at:e.occurred_at,rev:1});update(db,'training_assignment',a.id,{state:a.state});return
 }
 if(t==='role_requirement'){
  if(old){changeOnly(e,old);exact(p,['command','valid_to']);invariant(p.command==='close'&&!old.valid_to&&period(old.valid_from,p.valid_to)&&p.valid_to,'Закройте действие требования датой');update(db,t,id,{valid_to:p.valid_to});return}
  createOnly(e,old);exact(p,['profession_id','skill_id','scale_id','required_level','criticality','valid_from','valid_to']);
  active(db,'profession',p.profession_id);active(db,'skill',p.skill_id);level(db,p.scale_id,p.required_level);
  invariant(period(p.valid_from,p.valid_to)&&['normal','important','critical'].includes(p.criticality)&&!one(db,"SELECT id FROM role_requirement WHERE profession_id=? AND skill_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[p.profession_id,p.skill_id,p.valid_to||'9999-12-31',p.valid_from]),'Некорректное или пересекающееся требование');
  store(db,t,{id,...p,rev:1});return
 }
 if(t==='coverage_requirement'){
  exact(p,['unit_id','skill_id','shift_code','min_people','scale_id','required_level']);active(db,'org_unit',p.unit_id);active(db,'skill',p.skill_id);level(db,p.scale_id,p.required_level);
  invariant(text(p.shift_code,100)&&(!p.shift_code||one(db,'SELECT id FROM work_shift WHERE code=? AND archived=0',[p.shift_code]))&&integer(p.min_people,0,100000),'Некорректная потребность покрытия');
  if(old){changeOnly(e,old);invariant(old.unit_id===p.unit_id&&old.skill_id===p.skill_id&&old.shift_code===p.shift_code,'Область требования неизменяема');update(db,t,id,p)}else{createOnly(e,old);store(db,t,{id,...p,rev:1})}return
 }
 if(t==='development_plan'){
  if(!old){createOnly(e,old);exact(p,['person_id','title','start_on','due_on']);person(db,p.person_id);invariant(required(p.title)&&period(p.start_on,p.due_on)&&p.due_on,'Укажите цель и период развития');store(db,t,{id,...p,state:'active',rev:1});return}
  changeOnly(e,old);exact(p,['command','reason']);invariant(old.state==='active'&&['finish','cancel'].includes(p.command)&&required(p.reason),'Укажите решение по плану');
  if(p.command==='finish')invariant(!!one(db,'SELECT id FROM development_goal WHERE plan_id=?',[id])&&!one(db,"SELECT id FROM development_goal WHERE plan_id=? AND state='open'",[id]),'Сначала завершите цели плана');
  if(p.command==='cancel')db.run("UPDATE development_goal SET state='cancelled',rev=rev+1 WHERE plan_id=? AND state='open'",[id]);
  update(db,t,id,{state:p.command==='finish'?'completed':'cancelled'});return
 }
 if(t==='development_goal'){
  if(!old){
   createOnly(e,old);exact(p,['plan_id','skill_id','scale_id','target_level','title','due_on']);
   const plan=one(db,'SELECT * FROM development_plan WHERE id=? AND state=?',[p.plan_id,'active']);invariant(plan&&required(p.title)&&period(plan.start_on,p.due_on)&&p.due_on&&p.due_on<=plan.due_on,'Выберите активный план и срок цели');
   if(p.skill_id){active(db,'skill',p.skill_id);level(db,p.scale_id,p.target_level)}else invariant(p.scale_id===null&&p.target_level===null,'Без навыка не выбирается уровень');
   store(db,t,{id,plan_id:p.plan_id,skill_id:p.skill_id,title:p.title,target_json:canonical({scale_id:p.scale_id,target_level:p.target_level}),due_on:p.due_on,state:'open',rev:1});return
  }
  changeOnly(e,old);exact(p,['command','reason']);invariant(old.state==='open'&&['finish','cancel'].includes(p.command)&&required(p.reason),'Укажите результат цели');update(db,t,id,{state:p.command==='finish'?'completed':'cancelled'});return
 }
 invariant(false,'Неизвестное событие LC4')
}
export function matrixData(db,day,{personIds=null,skillFilter=null}={}){
 const people=rows(db,`SELECT p.id,p.display_name,p.employee_code,a.profession_id,a.position_id,a.unit_id,a.shift_id,a.shift_code FROM person p LEFT JOIN person_assignment a ON a.id=(SELECT id FROM person_assignment a2 WHERE a2.person_id=p.id AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=? ORDER BY valid_from DESC,id LIMIT 1) WHERE p.archived=0 ORDER BY p.display_name,p.employee_code`,[day,day]).filter(p=>!personIds||personIds.has(p.id));
 const skills=rows(db,'SELECT s.*,c.name category FROM skill s JOIN skill_category c ON c.id=s.category_id WHERE s.archived=0 AND c.archived=0 ORDER BY c.name,s.name').filter(s=>!skillFilter||skillFilter(s));
 const requirements=rows(db,"SELECT * FROM role_requirement WHERE valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[day,day]);
 const req=new Map(requirements.map(x=>[x.profession_id+':'+x.skill_id,x]));
 const facts=rows(db,`SELECT * FROM (SELECT i.*,s.person_id,s.assessed_at,s.standard_revision_id,s.evaluator_id,s.assignment_id,s.recorded_at,s.assessment_kind,
 ROW_NUMBER() OVER(PARTITION BY s.person_id,i.skill_id ORDER BY s.assessed_at DESC,coalesce(s.recorded_at,'') DESC,s.id DESC) rn
 FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id WHERE s.state='confirmed' AND substr(s.assessed_at,1,10)<=?) WHERE rn=1`,[day]);
 const observed=new Map(facts.map(x=>[x.person_id+':'+x.skill_id,x]));
 const records=rows(db,`SELECT * FROM (SELECT a.*,ROW_NUMBER() OVER(PARTITION BY person_id,operation_id ORDER BY decided_on DESC,recorded_at DESC,id DESC) rn FROM admission_decision a WHERE decided_on<=?) WHERE rn=1`,[day]);
 const admissions=new Map(records.map(a=>[a.person_id+':'+a.operation_id,admissionRecordStatus(db,a,day)]));
 const current=new Set(rows(db,"SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.state='effective' AND d.archived=0").map(x=>x.id));
 const equivalent=equivalentRevisions(db,day);
 const cells=new Map();for(const p of people)for(const s of skills){
  const goal=req.get(p.profession_id+':'+s.id)||null,fact=observed.get(p.id+':'+s.id)||null,same=!goal||fact?.scale_id===goal.scale_id;
  const valid=!!(fact?.observation_state==='rated'&&(!fact.valid_until||fact.valid_until>=day)),revisionEquivalent=!!(s.operation_id&&fact?.standard_revision_id&&equivalent.has(fact.standard_revision_id)),revisionCurrent=!s.operation_id||!!(fact?.standard_revision_id&&(current.has(fact.standard_revision_id)||revisionEquivalent));
  const adm=s.operation_id?(admissions.get(p.id+':'+s.operation_id)||{record:null,status:'Нет решения',current:false}):null;
  cells.set(p.id+':'+s.id,{goal,fact,same,valid,revisionCurrent,revisionEquivalent,admission:adm,gap:!!(goal&&(!valid||!same||!revisionCurrent||fact.level<goal.required_level)),qualified:!!(valid&&same&&revisionCurrent&&(!goal||fact.level>=goal.required_level)&&(!adm||adm.current&&adm.record.revision_id===fact.standard_revision_id))})
 }return {people,skills,cells}
}
export function coverageData(db,day,matrix=matrixData(db,day)){
 return rows(db,'SELECT * FROM coverage_requirement ORDER BY unit_id,skill_id,shift_code').map(r=>{
  const skill=matrix.skills.find(s=>s.id===r.skill_id),scope=matrix.people.filter(p=>p.unit_id===r.unit_id&&(!r.shift_code||p.shift_code===r.shift_code||one(db,'SELECT code FROM work_shift WHERE id=?',[p.shift_id])?.code===r.shift_code));
  const sufficient=scope.filter(p=>{const c=matrix.cells.get(p.id+':'+r.skill_id);return c?.valid&&c.revisionCurrent&&c.fact.scale_id===r.scale_id&&c.fact.level>=r.required_level});
  const competent=sufficient.length,actual=sufficient.filter(p=>{const c=matrix.cells.get(p.id+':'+r.skill_id);return !skill?.operation_id||c.admission?.current&&c.admission.record.revision_id===c.fact.standard_revision_id}).length;
  return {...r,competent,competence_deficit:Math.max(0,r.min_people-competent),requires_admission_measure:!!skill?.operation_id,actual,deficit:Math.max(0,r.min_people-actual),fraction:r.min_people?actual/r.min_people:null,scope:scope.length}
 })
}
