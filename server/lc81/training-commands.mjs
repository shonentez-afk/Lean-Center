// Typed protected training commands. The LC4/LC6 domain remains authoritative.
import {createHash} from 'node:crypto';
import {one,rows,isId,uuid,canonical,applyEvent} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {activeEmployment,activeAuthorizations,practicalMethods,practicalCriteria,admissionStatus,conclusions,verificationSourceId,verificationPass} from '../../src/modules/training/domain.js';
import {progressFor,currentStandard,latestVerification,latestAssessment,variants,lessonSchedule,lessonScheduleHistory,observationProgress,observationHistory,additionalObservationStages,MAX_ADDITIONAL_OBSERVATIONS,retrainingSource,retrainingChildren} from '../../src/modules/training/training-facts.js';
import {pendingTwiLesson,lessonStage,twiLessons,lessonView} from '../../src/modules/training/twi-lessons.js';
import {directoryPeople} from '../../src/modules/master-data/people-directory.js';
import {instructionOutcomes,instructionOutcomeResult,instructionMeta,instructionOutcomeLabel,participationFor} from '../../src/modules/training/instruction-records.js';
import {trainingResource,trainingAssignmentResource} from './read-policy.mjs';
import {actualMeasures,completedOn,actualMetrics} from './training-activity.mjs';
import {PilotError} from '../lc74-store.mjs';
import {assertFamiliarizationTraining} from './sop-familiarization.mjs';
import {validateMatrixTrainingBasis} from './lc9-training-planning.mjs';
import {productionScope,productionGroupKey,productionScopeView,rememberProductionScope,savedProductionScope,productionScopeCurrent,productionSigner,completeProductionSnapshot} from './lc9-production-plan-scope.mjs';
const must=(ok,status,message)=>{if(!ok)throw new PilotError(status,message)};
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(s,n=2000)=>typeof s==='string'&&s.length<=n;
const required=s=>text(s)&&s.trim().length>0;
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const approvalSchema=`CREATE TABLE IF NOT EXISTS lc81_training_approval(
 assignment_id TEXT NOT NULL REFERENCES training_assignment(id),
 assignment_rev INTEGER NOT NULL, kind TEXT NOT NULL CHECK(kind IN('responsible','head')),
 account_id TEXT NOT NULL REFERENCES lc81_account(id),person_id TEXT NOT NULL REFERENCES person(id),
 credential_revision INTEGER NOT NULL, note TEXT NOT NULL, decided_at TEXT NOT NULL,
 PRIMARY KEY(assignment_id,assignment_rev,kind));`;
const kinds={stage:'training.stage',schedule_observation:'training.stage',add_observation:'training.stage',confirm_participation:'training.confirm_participation',verify:'training.verify',practical:'training.practical',qualify:'training.qualify',admit:'training.admit',reschedule:'training.reschedule',schedule_lesson:'training.reschedule',cancel:'training.cancel',approve_responsible:'training.approve_responsible',approve_head:'training.approve_head'};
const approved=a=>!!a.approval_json;
export const TWI_SCENARIOS=Object.freeze({
 onboarding:'Новичок / перевод на другую профессию',
 development:'Повышение компетенции / разряда',
 changed_operation:'Новая операция / изменение технологии или СОП',
 rapid:'Быстрое обучение при отклонении'
});
const hasTable=(db,name)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[name]);
const scenarioFor=(db,id)=>hasTable(db,'lc81_training_context')?one(db,'SELECT scenario FROM lc81_training_context WHERE assignment_id=?',[id])?.scenario??null:null;
const contextSchema=`CREATE TABLE IF NOT EXISTS lc81_training_context(
 assignment_id TEXT PRIMARY KEY REFERENCES training_assignment(id),
 scenario TEXT NOT NULL CHECK(scenario IN('onboarding','development','changed_operation','rapid')));`;
const rapidSchema=`CREATE TABLE IF NOT EXISTS lc81_rapid_control(
 practical_id TEXT PRIMARY KEY REFERENCES assessment_session(id),
 samples_json TEXT NOT NULL CHECK(json_valid(samples_json)),note TEXT NOT NULL);`;
const rapidFor=(db,id)=>id&&hasTable(db,'lc81_rapid_control')?one(db,'SELECT samples_json,note FROM lc81_rapid_control WHERE practical_id=?',[id]):null;
const rapidValid=v=>exact(v,['samples','note'])&&Array.isArray(v.samples)&&v.samples.length>=3&&v.samples.length<=5&&required(v.note)&&v.samples.every(s=>exact(s,['seconds','quality_ok','time_ok'])&&typeof s.seconds==='number'&&Number.isFinite(s.seconds)&&s.seconds>0&&s.seconds<=86400&&typeof s.quality_ok==='boolean'&&typeof s.time_ok==='boolean');
const rapidPositive=v=>v.samples.every(s=>s.quality_ok&&s.time_ok);
const planSchema=`CREATE TABLE IF NOT EXISTS lc81_production_plan(
 id TEXT PRIMARY KEY,title TEXT NOT NULL,from_on TEXT NOT NULL,to_on TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES person(id),created_at TEXT NOT NULL,
 responsible_vote TEXT,head_vote TEXT,approved_at TEXT);
CREATE TABLE IF NOT EXISTS lc81_production_plan_row(
 plan_id TEXT NOT NULL REFERENCES lc81_production_plan(id),
 assignment_id TEXT NOT NULL REFERENCES training_assignment(id),
 expected_rev INTEGER NOT NULL,assigned_on TEXT NOT NULL,due_on TEXT NOT NULL,
 PRIMARY KEY(plan_id,assignment_id));`;
function visible(db,access,id){
 must(isId(id)&&access.read('training.read',id),404,'Назначение недоступно');
 const a=one(db,'SELECT * FROM training_assignment WHERE id=?',[id]);must(a?.source_sha256,404,'Назначение недоступно');
 return a;
}
function allowed(db,access,a,action,extra=[],on=null){
 const r=trainingAssignmentResource(db,a.id,access.day,extra,on);
 return !!r&&access.allows(action,a.id,r);
}
const allowedPerson=(db,access,id)=>!!access.read('person.read_basic',id)||!!access.read('person.read_directory',id);
const label=(db,id)=>one(db,'SELECT display_name FROM person WHERE id=?',[id])?.display_name||'';
function emit(db,access,entity_type,entity_id,operation,expected_revision,payload,action){
 const id=uuid();
 try{applyEvent(db,{id,entity_type,entity_id,operation,expected_revision,payload,occurred_at:access.at})}
 catch(e){throw new PilotError(422,'Операция не прошла проверку обучения: '+String(e.message||'ошибка').split('\n')[0].slice(0,260))}
 access.audit(action,id);return {id,entity_id};
}
function sourceRevision(db,id){
 const r=currentStandard(db,id);
 must(r?.state==='effective'&&!r.archived&&r.operation_id,422,'Нужен действующий СОП');
 return r;
}
export function trainingOptions(db,access,operationId=null){
 must(access.personId&&access.permissions.includes('training.create'),403,'Назначение обучения недоступно');
 const operations=rows(db,'SELECT id,code,name FROM operation WHERE archived=0 ORDER BY code').filter(o=>{
  const r=trainingResource(db,o.id,[access.personId],access.day);
  // Allow central managers with a different home unit via their full scope.
  return !!access.read('operation.read',o.id)&&!!r&&access.allows('training.create',o.id,{...r,units:[one(db,'SELECT unit_id FROM operation WHERE id=?',[o.id]).unit_id]});
 });
 if(operationId===null)return {operations};
 must(operations.some(o=>o.id===operationId),403,'Операция недоступна');
 const people=directoryPeople(db,access.day).filter(p=>allowedPerson(db,access,p.id)&&activeEmployment(db,p.id,access.day)&&access.allows('training.create',operationId,trainingResource(db,operationId,[p.id],access.day))).map(p=>({id:p.id,name:p.display_name}));
 const mentors=activeAuthorizations(db,operationId,access.day).filter(x=>allowedPerson(db,access,x.person_id)&&access.allows('training.create',operationId,trainingResource(db,operationId,[x.person_id],access.day))).map(x=>({id:x.id,person_id:x.person_id,name:label(db,x.person_id)}));
 const revisions=rows(db,"SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.state='effective' AND d.archived=0 AND d.operation_id=?",[operationId]).flatMap(({id})=>{
  const r=access.read('sop.read_effective',id);
  return r?[{id,title:r.data.title,steps:one(db,'SELECT count(*) n FROM document_step WHERE revision_id=?',[id]).n}]:[];
 });
 const skills=rows(db,'SELECT id,name FROM skill WHERE archived=0 AND operation_id=? ORDER BY name',[operationId]);
 const scales=rows(db,'SELECT id,name FROM rating_scale WHERE archived=0 ORDER BY name').map(x=>({...x,levels:rows(db,'SELECT value,label FROM rating_level WHERE scale_id=? ORDER BY value',[x.id])}));
 return {operations,people,mentors,revisions,skills,scales,variants,scenarios:TWI_SCENARIOS,day:access.day};
}
export const CREATE_FIELDS=Object.freeze(['operation_id','trainee_id','authorization_id','revision_id','skill_id','scale_id','target_level','assigned_on','due_on','reason','variant','method_config','plan_reviewed']);
export function resolveTrainingCreate(db,input,access){
 const familiar=Object.hasOwn(input||{},'familiarization_id');
 const fields=[...CREATE_FIELDS,...(Object.hasOwn(input||{},'scenario')?['scenario']:[]),...(Object.hasOwn(input||{},'rapid_confirm')?['rapid_confirm']:[]),...(familiar?['familiarization_id']:[]),...(Object.hasOwn(input||{},'matrix_basis')?['matrix_basis']:[]),...(Object.hasOwn(input||{},'direct_onboarding')?['direct_onboarding']:[])];
 const repeat=exact(input,[...fields,'retraining_source_id']);
 must((exact(input,fields)||repeat)&&access.personId&&isId(input.operation_id)&&isId(input.trainee_id)&&isId(input.authorization_id)&&isId(input.revision_id)&&date(input.assigned_on)&&date(input.due_on)&&input.assigned_on>=access.day&&input.plan_reviewed===true,400,'Заполните назначение и подтверждение плана');
 must(access.read('operation.read',input.operation_id)&&access.read('sop.read_effective',input.revision_id)&&allowedPerson(db,access,input.trainee_id),403,'Данные назначения недоступны');
 must(activeEmployment(db,input.trainee_id,input.assigned_on),422,'У обучаемого нет действующего назначения на работу');
 must(!Object.hasOwn(input,'scenario')||Object.hasOwn(TWI_SCENARIOS,input.scenario),400,'Укажите основание обучения по TWI 03');
 const auth=one(db,'SELECT * FROM mentor_authorization WHERE id=? AND operation_id=?',[input.authorization_id,input.operation_id]);
 must(auth&&allowedPerson(db,access,auth.person_id),403,'Инструктор недоступен');
 const resource=trainingResource(db,input.operation_id,[input.trainee_id,auth.person_id],access.day,input.assigned_on);

 must(access.allows('training.create',input.operation_id,resource)&&access.allows('training.read',input.operation_id,resource),403,'Назначение выходит за область полномочий');
 const r=sourceRevision(db,input.revision_id);
 must(r.operation_id===input.operation_id,422,'СОП относится к другой операции');
 if(familiar){must(!Object.hasOwn(input,'rapid_confirm'),422,'Некорректное основание адресного обучения');assertFamiliarizationTraining(db,access,input)}
 let repeatSame=false;
 if(repeat){
  const old=isId(input.retraining_source_id)&&one(db,'SELECT * FROM training_assignment WHERE id=?',[input.retraining_source_id]);
  must(old&&old.state!=='cancelled'&&access.read('training.read',old.id)&&allowed(db,access,old,'training.detail')&&access.read('sop.read_history',old.sop_revision_id),404,'Прежнее обучение недоступно');
  const prior=currentStandard(db,old.sop_revision_id);
  must(prior&&prior.document_id===r.document_id&&old.trainee_id===input.trainee_id&&old.operation_id===input.operation_id&&old.skill_id===input.skill_id&&old.scale_id===input.scale_id&&old.target_level===input.target_level,409,'Основание переобучения изменилось');
  repeatSame=prior.id===r.id;
  if(repeatSame){
   must(!familiar&&old.state==='completed'&&input.assigned_on>=old.assigned_on,409,'Повторное обучение по той же редакции требует завершённого исходного инструктажа');
   must(!retrainingChildren(db,old.id).some(x=>x.state!=='cancelled'),409,'По исходному назначению уже оформлено повторное обучение; откройте его');
   must(!input.scenario||['development','rapid'].includes(input.scenario),422,'Выберите обычное повторное или быстрое обучение при отклонении');
  }else must(!one(db,"SELECT id FROM training_assignment WHERE trainee_id=? AND skill_id=? AND sop_revision_id=? AND state<>'cancelled'",[old.trainee_id,old.skill_id,r.id]),409,'Переобучение по новой редакции уже назначено');
 }
 const inferred=repeatSame?(input.scenario||'development'):repeat||familiar?'changed_operation':null;
 const scenario=input.scenario??inferred;
 const fromMatrix=Object.hasOwn(input,'matrix_basis');
 must(!fromMatrix||!repeat&&!familiar&&!Object.hasOwn(input,'rapid_confirm')&&scenario==='development',422,'Некорректное основание обучения из матрицы');
 const matrixBasis=fromMatrix?validateMatrixTrainingBasis(db,access,input):null;
 must(!inferred||!input.scenario||input.scenario===inferred,422,'Основание не соответствует переобучению');
 const direct=Object.hasOwn(input,'direct_onboarding');
 must(!direct||input.direct_onboarding===true&&scenario==='onboarding'&&!repeat&&!familiar&&!fromMatrix&&!Object.hasOwn(input,'rapid_confirm'),422,'Обычное TWI нового работника требует самостоятельного назначения');
 must(scenario!=='onboarding'||!repeat&&!familiar&&!fromMatrix,422,'Новому сотруднику назначается обычное TWI по СОП');
 if(Object.hasOwn(input,'rapid_confirm')){
  must(input.rapid_confirm===true&&scenario==='rapid'&&(!repeat||repeatSame)&&input.assigned_on===access.day,422,'Оперативное согласование применяется только к самостоятельному назначению при отклонении с началом сегодня');
  must(access.personId!==input.trainee_id&&access.allows('training.approve_responsible',input.operation_id,resource),403,'Нет полномочий непосредственного руководителя / ответственного согласовать это обучение');
 }
 return {source:r.source,scenario,matrixBasis,rapidConfirm:input.rapid_confirm===true,payload:{trainee_id:input.trainee_id,mentor_id:auth.person_id,supervisor_id:null,authorization_id:auth.id,revision_id:r.id,source:r.source,skill_id:input.skill_id,scale_id:input.scale_id,target_level:input.target_level,assigned_by:access.personId,assigned_on:input.assigned_on,due_on:input.due_on,reason:input.reason,variant:input.variant,method_version:'JI-2',method_config:input.method_config,shift_id:null,...(isCleanLc9(db)?{}:{enrollment_id:null,program_task_id:null}),plan_reviewed:true,...(repeat?{retraining_source_id:input.retraining_source_id}:{})}};
}
export function createTraining(db,resolved,access){
 const id=uuid();emit(db,access,'training_assignment',id,'create',0,resolved.payload,'training.create');
 if(resolved.scenario){db.run(contextSchema);db.run('INSERT INTO lc81_training_context VALUES(?,?)',[id,resolved.scenario])}
 if(resolved.matrixBasis){
  db.run(`CREATE TABLE IF NOT EXISTS lc81_training_matrix_basis(assignment_id TEXT PRIMARY KEY REFERENCES training_assignment(id),basis_json TEXT NOT NULL CHECK(json_valid(basis_json)));`);
  db.run('INSERT INTO lc81_training_matrix_basis VALUES(?,?)',[id,canonical(resolved.matrixBasis)]);
  access.audit('training.create_from_matrix',id);
 }
 if(resolved.rapidConfirm){
  const t=visible(db,access,id);
  must(allowed(db,access,t,'training.approve_responsible'),403,'Назначение выходит за область согласования');
  const v=vote(db,t,'responsible','Оперативное согласование при создании назначения',access);
  return {...v,scenario:resolved.scenario,rapid_confirmed:true};
 }
 return {id,rev:1,state:'planned',scenario:resolved.scenario};
}
function pendingApprovals(db,a){
 if(!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc81_training_approval'"))return [];
 return rows(db,'SELECT * FROM lc81_training_approval WHERE assignment_id=? AND assignment_rev=? ORDER BY kind',[a.id,a.rev]);
}
function approvalValid(db,a,v,access){
 const other=v.shift_grant_id?access.shiftActorAccess?.(v.account_id,v.credential_revision,v.shift_grant_id):access.actorAccess(v.account_id,v.credential_revision);
 return !!other&&other.personId===v.person_id&&v.person_id!==a.trainee_id&&other.read('training.read',a.id)&&allowed(db,other,a,'training.approve_'+v.kind)&&productionSigner(db,other,a,v.kind);
}
function vote(db,a,kind,note,access){
 must(!approved(a)&&['planned','in_progress'].includes(a.state)&&text(note,900),422,'План уже согласован или недоступен');
 must(productionSigner(db,access,a,kind),403,'Нет действующей организационной связи для согласования');
 db.run(approvalSchema);
 // A stale or revoked vote never grants authority.
 for(const v of pendingApprovals(db,a))if(!approvalValid(db,a,v,access))db.run('DELETE FROM lc81_training_approval WHERE assignment_id=? AND assignment_rev=? AND kind=?',[a.id,a.rev,v.kind]);
 const votes=pendingApprovals(db,a),own=votes.find(v=>v.kind===kind),other=votes.find(v=>v.kind!==kind);
 must(kind!=='head'||other?.kind==='responsible',409,'Сначала требуется согласование непосредственного руководителя');
 must(!other||other.person_id!==access.personId,403,'Два согласующих должны быть разными сотрудниками');
 must(!own||own.account_id===access.accountId,409,'Это согласование уже зарегистрировано другим сотрудником');
 if(!own){
  db.run('INSERT INTO lc81_training_approval VALUES(?,?,?,?,?,?,?,?)',[a.id,a.rev,kind,access.accountId,access.personId,access.credentialRevision,note,access.at]);
  access.audit('training.approve_'+kind,a.id);
 }
 const v=pendingApprovals(db,a);
 if(v.length<2)return {id:a.id,rev:a.rev,state:a.state,approval_pending:true};
 const responsible=v.find(x=>x.kind==='responsible'),head=v.find(x=>x.kind==='head');
 must(responsible&&head&&v.every(x=>approvalValid(db,a,x,access)),403,'Согласование больше не действует');
 emit(db,access,'training_assignment',a.id,'update',a.rev,{command:'approve',responsible_id:responsible.person_id,head_id:head.person_id,approved_on:access.day,note:v.map(x=>x.note).filter(Boolean).join('\n')},'training.approval_committed');
 return {id:a.id,rev:a.rev+1,state:a.state,approval_pending:false};
}
const planItems=(db,id)=>rows(db,'SELECT * FROM lc81_production_plan_row WHERE plan_id=? ORDER BY assignment_id',[id]);
function planState(db,p,items,access){
 if(!completeProductionSnapshot(db,p.id,items))return 'stale';
 if(p.approved_at)return 'approved';
 // The first signature is always the designated direct manager.
 if(p.head_vote&&!p.responsible_vote)return 'stale';
 const current=items.map(x=>one(db,'SELECT * FROM training_assignment WHERE id=?',[x.assignment_id]));
 if(!items.length||current.some((a,i)=>!a||a.rev!==items[i].expected_rev||approved(a)||!['planned','in_progress'].includes(a.state)||!currentStandard(db,a.sop_revision_id)||currentStandard(db,a.sop_revision_id).state!=='effective'))return 'stale';
 if(!productionScopeCurrent(db,p,items,current,access.day))return 'stale';
 for(const key of ['responsible_vote','head_vote'])if(p[key]){
  const v=JSON.parse(p[key]);
  if(current.some(a=>!approvalValid(db,a,v,access)))return 'stale';
 }
 return 'draft';
}
function livePlan(db,assignment,access){
 if(!hasTable(db,'lc81_production_plan'))return null;
 return rows(db,'SELECT p.* FROM lc81_production_plan p JOIN lc81_production_plan_row r ON r.plan_id=p.id WHERE r.assignment_id=? AND r.expected_rev=? AND p.approved_at IS NULL',[assignment.id,assignment.rev]).find(p=>planState(db,p,planItems(db,p.id),access)==='draft')||null;
}
function planAccess(db,a,id){
 const t=one(db,'SELECT * FROM training_assignment WHERE id=?',[id]);
 return t?.source_sha256&&a.read('training.read',id)&&allowed(db,a,t,'training.detail')?t:null;
}
function planEligible(db,a,t){
 const s=currentStandard(db,t.sop_revision_id);
 return !!a.personId&&a.personId!==t.trainee_id&&['planned','in_progress'].includes(t.state)&&!approved(t)&&s?.state==='effective'&&!s.archived&&allowed(db,a,t,'training.create')&&productionScope(db,t,a.day).kind!=='blocked'&&
 !pendingApprovals(db,t).some(v=>approvalValid(db,t,v,a))&&!livePlan(db,t,a);
}
const planRow=(db,t,a)=>({id:t.id,rev:t.rev,assigned_on:t.assigned_on,due_on:t.due_on,lesson_date:lessonSchedule(db,t)?.date??null,lesson_time:lessonSchedule(db,t)?.time??null,trainee:label(db,t.trainee_id),instructor:a.shiftAuthority?(a.planInstructorVisible?.(t)?label(db,t.mentor_id):null):label(db,t.mentor_id),operation:one(db,'SELECT name FROM operation WHERE id=?',[t.operation_id])?.name??'',target_level:t.target_level,scenario:scenarioFor(db,t.id)});
function planExportRows(db,a,p,items,current){
 if(!a.personId||!p.approved_at||!completeProductionSnapshot(db,p.id,items))return null;
 const result=[];
 for(let i=0;i<items.length;i++){
  const t=current[i],item=items[i],r=t&&a.read('sop.read_history',t.sop_revision_id)?.data,op=t&&a.read('operation.read',t.operation_id)?.data;
  if(!t||!r||!op||!allowed(db,a,t,'forms.export'))return null;
  const unit=a.read('org.read',op.unit_id)?.data.name;
  if(!unit)return null;
  const names=JSON.parse(t.recorded_names_json||'{}');
  // The target and revision are immutable assignment fields; the stored
  // row dates/version are used even after a later reschedule or cancellation.
  const level=one(db,'SELECT label FROM rating_level WHERE scale_id=? AND value=?',[t.scale_id,t.target_level])?.label;
  result.push({assignment_id:t.id,assignment_rev:item.expected_rev,unit,trainee:names.trainee||label(db,t.trainee_id),instructor:names.instructor||label(db,t.mentor_id),sop:r.code+' · '+r.title+' · v'+r.version_no,target_level:t.target_level,target_label:level??'',assigned_on:item.assigned_on,due_on:item.due_on,scenario:TWI_SCENARIOS[scenarioFor(db,t.id)]??'Историческое основание не классифицировано'});
 }
 return result;
}
export function productionPlanExport(db,a,id){
 const p=isId(id)&&hasTable(db,'lc81_production_plan')&&one(db,'SELECT * FROM lc81_production_plan WHERE id=?',[id]);
 const items=p?planItems(db,id):[],current=items.map(x=>planAccess(db,a,x.assignment_id));
 const result=p&&planExportRows(db,a,p,items,current);
 must(result,404,'Согласованный состав или права на его выгрузку недоступны');
 const signer=key=>{const v=JSON.parse(p[key+'_vote']||'null');return v?{name:v.person_name??'Имя в историческом составе не сохранено',date:v.decided_at.slice(0,10)}:null};
 return {title:p.title,from:p.from_on,to:p.to_on,approved_on:p.approved_at.slice(0,10),responsible:signer('responsible'),head:signer('head'),rows:result};
}
function projectPlan(db,a,p){
 const items=planItems(db,p.id),current=items.map(x=>planAccess(db,a,x.assignment_id));
 if(!items.length||current.some(x=>!x))return null;
 if(a.shiftAuthority&&items.some(x=>{const b=savedProductionScope(db,p.id,x.assignment_id);return b?.kind!=='managed'||b.mode!=='shift'||b.unit_id!==a.shiftAuthority.unit_id||b.shift_id!==a.shiftAuthority.shift_id}))return null;
 const status=planState(db,p,items,a);
 const votes=Object.fromEntries(['responsible','head'].map(kind=>{
  const v=p[kind+'_vote']?JSON.parse(p[kind+'_vote']):null;
  return [kind,{done:!!v,day:v?.decided_at.slice(0,10)??null,can:status==='draft'&&!v&&!!a.personId&&(kind!=='head'||!!p.responsible_vote&&JSON.parse(p.responsible_vote).person_id!==a.personId)&&current.every(t=>a.personId!==t.trainee_id&&allowed(db,a,t,'training.approve_'+kind)&&productionSigner(db,a,t,kind))}];
 }));
 const scope=savedProductionScope(db,p.id,items[0].assignment_id);
 return {id:p.id,title:p.title,from:p.from_on,to:p.to_on,status,scope:productionScopeView(db,a,scope),can_export:!!planExportRows(db,a,p,items,current),rows:current.map((t,i)=>({...planRow(db,t,a),rev:items[i].expected_rev,assigned_on:items[i].assigned_on,due_on:items[i].due_on})),votes};
}
// Exact native plan approval projection. A personal obligation is derived
// from the live vote, never represented by another assignment or action_item.
export function productionPlanApprovalDetail(db,a,id,stage){
 must(isId(id)&&['responsible','head'].includes(stage),400,'Укажите состав и этап согласования');
 const p=hasTable(db,'lc81_production_plan')&&one(db,'SELECT * FROM lc81_production_plan WHERE id=?',[id]);
 const v=p&&projectPlan(db,a,p);
 must(v?.status==='draft'&&v.votes[stage].can,404,'Согласование больше недоступно');
 return v;
}
export function productionPlanApprovalItems(db,a,shiftAccesses,{mode,person_id=null}){
 if(!isCleanLc9(db)||mode!=='plan'||!a.personId||person_id&&person_id!==a.personId||!hasTable(db,'lc81_production_plan'))return [];
 const contexts=[a,...shiftAccesses].filter(x=>x.permissions.some(k=>['training.approve_responsible','training.approve_head'].includes(k)));
 if(!contexts.length)return [];
 const items=[];
 for(const p of rows(db,"SELECT * FROM lc81_production_plan WHERE approved_at IS NULL ORDER BY created_at,id")){
  const stage=p.responsible_vote?'head':'responsible',permission='training.approve_'+stage;
  for(const access of contexts){
   if(!access.permissions.includes(permission))continue;
   const v=projectPlan(db,access,p);
   if(v?.status!=='draft'||!v.votes[stage].can)continue;
   items.push({key:'training-plan:'+p.id+':'+stage,date:null,no_deadline:true,type:stage==='responsible'?'Первое согласование плана обучения':'Второе согласование плана обучения',title:p.title,owner:label(db,a.personId),state:'await_approval',state_label:'Ожидает согласования',pending:true,overdue:false,route:{type:'training_plan_approval',id:p.id,stage,...(access.shiftAuthority?{grant_id:access.shiftAuthority.grant_id}:{})}});
   break;
  }
 }
 return items;
}
export function productionPlans(db,a){
 must(a.personId&&a.permissions.includes('training.read')&&a.permissions.includes('training.detail'),403,'План обучения недоступен');
 const plans=hasTable(db,'lc81_production_plan')?rows(db,'SELECT * FROM lc81_production_plan ORDER BY created_at DESC,id').map(p=>projectPlan(db,a,p)).filter(Boolean).slice(0,100):[];
 const can_create=a.permissions.includes('training.create');
 const visibleCandidates=can_create?rows(db,"SELECT id FROM training_assignment WHERE state IN('planned','in_progress') AND approval_json IS NULL ORDER BY assigned_on,id").map(x=>planAccess(db,a,x.id)).filter(t=>t&&allowed(db,a,t,'training.create')&&a.personId!==t.trainee_id):[];
 const candidates=visibleCandidates.filter(t=>planEligible(db,a,t)).slice(0,200).map(t=>({...planRow(db,t,a),scope:productionScopeView(db,a,productionScope(db,t,a.day))}));
 const blocked=visibleCandidates.flatMap(t=>{const b=productionScope(db,t,a.day);return b.kind==='blocked'?[{...planRow(db,t,a),reason:b.reason}]:[]}).slice(0,100);
 // Only already projected plans, not hidden rows or department-wide totals.
 const summary=new Map();
 for(const p of plans.filter(p=>p.scope.kind==='managed')){
  const key=canonical([p.scope.unit_key,p.from,p.to]);
  if(!summary.has(key))summary.set(key,{unit:p.scope.unit,from:p.from,to:p.to,draft:0,approved:0,stale:0,groups:new Set(),assignments:new Set()});
  const v=summary.get(key);v[p.status]++;v.groups.add(p.scope.key);
  if(p.status!=='stale')for(const r of p.rows)v.assignments.add(r.id);
 }
 const rollup=[...summary.values()].map(({groups,assignments,...v})=>({...v,groups:groups.size,assignments:assignments.size}));
 return {day:a.day,plans,candidates,blocked,rollup,can_create,can_overview:!a.shiftAuthority&&['training.read','training.detail','org.read','operation.read'].every(k=>a.permissions.includes(k))&&(can_create||a.permissions.includes('training.approve_head')),can_matrix:!!a.personId&&['training.create','training.read','training.detail','matrix.read','skill.read','requirement.read','assessment.read','assessment.detail'].every(k=>a.permissions.includes(k)),scenarios:TWI_SCENARIOS};
}
// One row per native assignment; a plan revision is not another assignment.
// The snapshot token covers ALL filtered rows, not just the visible page.
const overviewColumns=Object.freeze([
 ['unit','Подразделение'],['regime','Смена / график'],['trainee','Обучаемый'],['operation','Операция'],['sop','СОП / редакция'],['instructor','Инструктор'],['target_level','Цель'],['assigned_on','Начало'],['due_on','Срок обучения'],['lesson','Дата занятия'],['held_on','Инструктаж проведён'],['approval','Согласование'],['execution','Выполнение'],['participation','Подтверждение участия'],['observations','Обязательные закрыто / требуется'],['additional_observations','Дополнительные закрыто / назначено'],['repeat','Повторное обучение'],['completion_on','Обязательное завершение'],['next_observation','Ближайшее наблюдение'],['attention','Требует внимания']
]);
const overviewSummary=Object.freeze([
 ['unit','Подразделение'],['regime','Смена / график'],['total','Назначений'],['approved','Согласовано'],['await_responsible','Первое согласование'],['await_head','Второе согласование'],['unplanned','Без состава / первого голоса'],['held','Инструктаж проведён'],['completed','Завершено'],['completed_on_time','Завершено в срок'],['completed_late','Завершено поздно'],['repeat_count','Повторные назначения'],['additional_required','Дополнительных назначено'],['additional_done','Дополнительных закрыто'],['overdue','Просрочено'],['blocked','Оргсвязи требуют настройки'],['participation_pending','Ожидают подтверждения'],['observations_required','Наблюдений требуется'],['observations_done','Наблюдений закрыто'],['observations_overdue','Наблюдений просрочено'],['observations_need_help','Нужна помощь'],['observations_not_observed','Попыток без наблюдения'],['cancelled','Отменено']
]);
const overviewCounts=()=>({total:0,approved:0,await_responsible:0,await_head:0,unplanned:0,held:0,completed:0,overdue:0,blocked:0,participation_pending:0,observations_required:0,observations_done:0,observations_overdue:0,observations_need_help:0,observations_not_observed:0,cancelled:0,completed_on_time:0,completed_late:0,repeat_count:0,additional_required:0,additional_done:0});
function addOverviewCount(v,t){
 v.total++;
 if(t.state==='cancelled'){v.cancelled++;return}
 v[t.approval_code]++;
 if(t.held_on)v.held++;
 if(t.state==='completed'){v.completed++;if(t.completion_on)v[t.completion_on<=t.due_on?'completed_on_time':'completed_late']++;}
 if(t.repeat==='Да')v.repeat_count++;
 v.additional_required+=t.additional_required;v.additional_done+=t.additional_done;
 if(t.overdue)v.overdue++;
 if(t.blocked)v.blocked++;
 if(t.participation_pending)v.participation_pending++;
 for(const k of ['observations_required','observations_done','observations_overdue','observations_need_help','observations_not_observed'])v[k]+=t[k];
}
const actualColumns=Object.freeze([['unit','Подразделение'],['regime','Смена / график'],['trainee','Обучаемый'],['operation','Операция'],['sop','СОП / редакция'],['instructor','Инструктор'],['method','Метод'],['execution','Состояние назначения'],['held_on','Дата проведения'],['completion_on','Обязательное завершение'],...actualMeasures,['difficulties','Затруднения по этапам / шагам']]);
const actualSummary=Object.freeze([['unit','Подразделение'],['regime','Смена / график'],['operation','Операция'],['sop','СОП / редакция'],['instructor','Инструктор'],['method','Метод'],...actualMeasures]);
const actualCounts=()=>Object.fromEntries(actualMeasures.map(([key])=>[key,0]));
function productionOverviewData(db,a,f){
 must(a.personId&&['training.read','training.detail','org.read','operation.read'].every(k=>a.permissions.includes(k))&&(a.permissions.includes('training.create')||a.permissions.includes('training.approve_head')),403,'Свод производственного обучения недоступен');
 must(exact(f,['unit_id','group','from','to','page',...['basis','revision_id','instructor_id','method'].filter(k=>Object.hasOwn(f||{},k))])&&(!Object.hasOwn(f,'basis')||['due','actual'].includes(f.basis))&&['revision_id','instructor_id'].every(k=>!Object.hasOwn(f,k)||f[k]===null||isId(f[k]))&&(!Object.hasOwn(f,'method')||f.method===null||Object.hasOwn(variants,f.method))&&(f.unit_id===null||isId(f.unit_id))&&typeof f.group==='string'&&(['all','day_5_2','unconfigured'].includes(f.group)||f.group.startsWith('shift:')&&isId(f.group.slice(6)))&&date(f.from)&&date(f.to)&&f.from<=f.to&&Date.parse(f.to)-Date.parse(f.from)<=366*86400000&&Number.isSafeInteger(f.page)&&f.page>=0&&f.page<=10000,400,'Укажите подразделение, график и период не более года');
 const units=rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(u=>a.read('org.read',u.id)&&a.scope('training.read',u.id,{data:{},self:null,assigned:[],units:[u.id]}));
 must(f.unit_id===null||units.some(u=>u.id===f.unit_id),403,'Подразделение недоступно');
 const names=new Map(units.map(u=>[u.id,u.name])),name=id=>(a.read('person.read_basic',id)||a.read('person.read_directory',id))?.data.display_name??'Не раскрывается';
 const actual=f.basis==='actual',groups=new Map(),revisions=new Map(),instructors=new Map(),methods=new Map(),matched=[],counts=new Map(),totals=actual?actualCounts():overviewCounts();
 let canExport=!!a.permissions.includes('forms.export');
 const periodSql=actual?"EXISTS(SELECT 1 FROM training_session s WHERE s.assignment_id=a.id AND s.stage_code IS NOT NULL AND substr(s.held_at,1,10) BETWEEN ? AND ?)":"a.due_on BETWEEN ? AND ?";
 for(const r of rows(db,"SELECT a.id,o.unit_id FROM training_assignment a JOIN operation o ON o.id=a.operation_id WHERE a.source_sha256 IS NOT NULL AND "+periodSql+" AND o.archived=0 ORDER BY a.due_on,a.id",[f.from,f.to])){
  if(!names.has(r.unit_id)||f.unit_id!==null&&r.unit_id!==f.unit_id)continue;
  const t=planAccess(db,a,r.id),op=t&&a.read('operation.read',t.operation_id)?.data;
  if(!t||!op)continue;
  const b=productionScope(db,t,a.day),scope=productionScopeView(db,a,b);
  const group=b.kind!=='managed'?'unconfigured':b.mode==='day_5_2'?'day_5_2':'shift:'+b.shift_id,regime=b.kind==='managed'?scope.regime:'Не настроено';
  const p=t.approval_json||t.state==='cancelled'?null:livePlan(db,t,a);
  const votes=t.approval_json||p?[]:pendingApprovals(db,t).filter(v=>approvalValid(db,t,v,a));
  const approval_code=t.approval_json?'approved':p?.responsible_vote||votes.some(v=>v.kind==='responsible')?'await_head':p?'await_responsible':'unplanned';
  const approval={approved:'Согласовано',await_head:'Ожидает руководителя подразделения',await_responsible:'Ожидает непосредственного руководителя',unplanned:'Без согласованного состава'}[approval_code];
  const pr=progressFor(db,t),intro=pr.stages.filter(s=>!['support','followup'].includes(s.phase));
  const held_on=pr.intro?intro.map(s=>pr.facts.find(v=>v.stage_code===s.code&&v.result==='completed')?.held_at.slice(0,10)).filter(Boolean).sort().at(-1)??null:null;
  const lesson=lessonSchedule(db,t),sop=a.read('sop.read_history',t.sop_revision_id)?.data||a.read('sop.read_effective',t.sop_revision_id)?.data;
  const instructorName=name(t.mentor_id),sopName=sop?sop.code+' · '+sop.title+' · v'+sop.version_no:'Не раскрывается',methodName=variants[t.method_variant]||t.method_variant;
  // Check the original fact's date, witness and full organizational scope
  // before releasing actual counts or even the filter choice for this record.
  if(actual&&!pr.facts.every(v=>allowed(db,a,t,'training.detail',[v.witness_id].filter(Boolean),v.held_at.slice(0,10))))continue;
  groups.set(group,{id:group,name:group.startsWith('shift:')?names.get(r.unit_id)+' · '+regime:regime});
  if(f.group!=='all'&&f.group!==group)continue;
  if(sop)revisions.set(t.sop_revision_id,{id:t.sop_revision_id,name:sopName});
  if(instructorName!=='Не раскрывается')instructors.set(t.mentor_id,{id:t.mentor_id,name:instructorName});
  if(Object.hasOwn(variants,t.method_variant))methods.set(t.method_variant,{id:t.method_variant,name:methodName});
  if(f.revision_id&&(!sop||t.sop_revision_id!==f.revision_id)||f.instructor_id&&(instructorName==='Не раскрывается'||t.mentor_id!==f.instructor_id)||f.method&&t.method_variant!==f.method)continue;
  const completion_on=completedOn(pr,pr.stages.filter(s=>!s.additional)),repeat=!!retrainingSource(db,t.id);
  const blocked=b.kind!=='managed',overdue=['planned','in_progress'].includes(t.state)&&t.due_on<a.day;
  const participation=participationFor(db,t.id),obs=observationProgress(db,t,a.day,pr),next=obs.filter(v=>v.pending&&v.scheduled_on).map(v=>v.scheduled_on+(v.scheduled_time?' '+v.scheduled_time:'')).sort()[0]??null;
  const mandatory=obs.filter(v=>!v.additional),additional=obs.filter(v=>v.additional);
  const observationCounts={observations_required:mandatory.length,observations_done:mandatory.filter(v=>v.done).length,additional_required:additional.length,additional_done:additional.filter(v=>v.done).length,observations_overdue:obs.filter(v=>v.overdue).length,observations_need_help:obs.filter(v=>v.needs_help).length,observations_not_observed:obs.reduce((n,v)=>n+v.not_observed,0)};
  const row={id:t.id,rev:t.rev,unit:names.get(r.unit_id),unit_id:r.unit_id,group,regime,trainee:name(t.trainee_id),operation:op.name,sop:sopName,instructor:instructorName,method:methodName,completion_on,repeat:repeat?'Да':'Нет',target_level:t.target_level,assigned_on:t.assigned_on,due_on:t.due_on,lesson:lesson?lesson.date+(lesson.time?' '+lesson.time:''):'Не назначена',held_on,approval,approval_code,state:t.state,execution:({planned:'Назначено',in_progress:pr.intro?'На сопровождении':'В работе',completed:'Завершено',cancelled:'Отменено'})[t.state]||t.state,blocked,overdue,participation:participation.total?participation.confirmed+' / '+participation.total:'Нет фактов',participation_pending:participation.pending.length>0,observations:mandatory.length?observationCounts.observations_done+' / '+mandatory.length:'Не начато',additional_observations:observationCounts.additional_done+' / '+additional.length,next_observation:next??(obs.some(v=>v.pending)?'Дата не назначена':'—'),...observationCounts,attention:[...(blocked?[b.reason]:[]),...(overdue?['Просрочено']:[]),...(participation.pending.length?['Ожидает подтверждения участия']:[]),...(observationCounts.observations_overdue?['Просрочены наблюдения: '+observationCounts.observations_overdue]:[]),...(observationCounts.observations_need_help?['Нужна помощь']:[]),...(!t.approval_json&&t.state!=='cancelled'&&!p&&!votes.length?['Нет согласуемого состава']:[])].join(' · ')};
  if(actual){
   Object.assign(row,actualMetrics(t,pr,obs,held_on,completion_on,repeat,f));
   if(!row.actual_attempts)continue;
   canExport=canExport&&pr.facts.every(v=>allowed(db,a,t,'forms.export',[v.witness_id].filter(Boolean),v.held_at.slice(0,10)));
  }
  matched.push(row);canExport=canExport&&allowed(db,a,t,'forms.export');
  const k=canonical(actual?[r.unit_id,group,op.id,sop?t.sop_revision_id:null,instructorName==='Не раскрывается'?null:t.mentor_id,t.method_variant]:[r.unit_id,group]);
  if(!counts.has(k))counts.set(k,actual?{unit:row.unit,regime,operation:row.operation,sop:row.sop,instructor:row.instructor,method:row.method,...actualCounts()}:{unit:row.unit,regime,...overviewCounts()});
  if(actual){for(const [key] of actualMeasures){counts.get(k)[key]+=row[key];totals[key]+=row[key]}}
  else {addOverviewCount(counts.get(k),row);addOverviewCount(totals,row)}
 }
 const filter={...f,page:0},summary=[...counts.values()].sort((x,y)=>x.unit.localeCompare(y.unit,'ru')||x.regime.localeCompare(y.regime,'ru')),availableGroups=[...groups.values()].sort((x,y)=>x.name.localeCompare(y.name,'ru'));
 const choices={revisions:[...revisions.values()],instructors:[...instructors.values()],methods:[...methods.values()]};
 const token=createHash('sha256').update(canonical([a.day,filter,units,availableGroups,choices,summary,matched])).digest('hex');
 return {day:a.day,filter,units,groups:availableGroups,choices,columns:actual?actualColumns:overviewColumns,summary_columns:actual?actualSummary:overviewSummary,summary,totals,total:matched.length,token,can_export:canExport&&matched.length>0&&matched.length<=5000,rows:matched};
}
export function productionOverview(db,a,f){
 const {rows:items,...d}=productionOverviewData(db,a,f),size=100,page=Math.min(f.page,Math.max(0,Math.ceil(items.length/size)-1));
 return {...d,page,page_size:size,items:items.slice(page*size,(page+1)*size)};
}
export function productionOverviewExport(db,a,f,token){
 const d=productionOverviewData(db,a,f);
 must(d.can_export,403,'Выгрузка свода недоступна для данного состава или превышает 5000 строк');
 must(typeof token==='string'&&token===d.token,409,'Свод изменился. Обновите экран перед выгрузкой');
 return d;
}
export function createProductionPlan(db,a,f){
 must(a.personId&&a.permissions.includes('training.create')&&exact(f,['title','from','to','rows'])&&required(f.title)&&f.title.length<=200&&date(f.from)&&date(f.to)&&f.from<=f.to&&Date.parse(f.to)-Date.parse(f.from)<=366*86400000&&Array.isArray(f.rows)&&f.rows.length>=1&&f.rows.length<=200&&new Set(f.rows.map(x=>x?.id)).size===f.rows.length&&f.rows.every(x=>exact(x,['id','rev'])&&isId(x.id)&&Number.isSafeInteger(x.rev)),400,'Укажите период, название и состав плана (до 200 строк)');
 const items=f.rows.map(x=>planAccess(db,a,x.id));
 must(items.every((t,i)=>t&&t.rev===f.rows[i].rev&&planEligible(db,a,t)&&t.assigned_on>=f.from&&t.assigned_on<=f.to),409,'Строка недоступна, изменена, уже согласуется или начало выходит за период плана');
 const bases=items.map(t=>productionScope(db,t,a.day));
 must(bases.every(b=>b.kind!=='blocked')&&new Set(bases.map(productionGroupKey)).size===1,422,'Один состав плана — одно подразделение, режим, смена и непосредственный руководитель; выберите одну группу');
 db.run(planSchema);const id=uuid();
 db.run('INSERT INTO lc81_production_plan(id,title,from_on,to_on,created_by,created_at) VALUES(?,?,?,?,?,?)',[id,f.title.trim(),f.from,f.to,a.personId,a.at]);
 for(const t of items)db.run('INSERT INTO lc81_production_plan_row VALUES(?,?,?,?,?)',[id,t.id,t.rev,t.assigned_on,t.due_on]);
 rememberProductionScope(db,id,items,bases);
 a.audit('training.plan_create',id);return {id,status:'draft'};
}
export function approveProductionPlan(db,a,f){
 must(a.personId&&exact(f,['id','kind','note'])&&isId(f.id)&&['responsible','head'].includes(f.kind)&&text(f.note,900),400,'Неверное согласование плана');
 const p=hasTable(db,'lc81_production_plan')&&one(db,'SELECT * FROM lc81_production_plan WHERE id=?',[f.id]),view=p&&projectPlan(db,a,p);
 must(view,404,'План недоступен');must(view.status==='draft',409,'Состав или полномочия плана изменились; сформируйте новый план');
 const key=f.kind+'_vote',otherKey=(f.kind==='head'?'responsible':'head')+'_vote',other=p[otherKey]&&JSON.parse(p[otherKey]);
 must(!other||other.person_id!==a.personId,403,'Два согласующих должны быть разными сотрудниками');
 must(f.kind!=='head'||!!p.responsible_vote,409,'Сначала требуется согласование непосредственного руководителя');
 must(view.votes[f.kind].can,403,'Согласование недоступно или уже зарегистрировано');
 const v={kind:f.kind,account_id:a.accountId,person_id:a.personId,person_name:label(db,a.personId),credential_revision:a.credentialRevision,note:f.note,decided_at:a.at,...(a.shiftAuthority?{shift_grant_id:a.shiftAuthority.grant_id,represented_manager_id:a.shiftAuthority.principal_id}: {})};
 db.run('UPDATE lc81_production_plan SET '+key+'=? WHERE id=?',[canonical(v),p.id]);a.audit('training.plan_approve_'+f.kind,p.id);
 if(!other)return {id:p.id,status:'draft'};
 const items=planItems(db,p.id),responsible=f.kind==='responsible'?v:other,head=f.kind==='head'?v:other;
 for(const x of items){
  const t=planAccess(db,a,x.assignment_id);
  must(t&&t.rev===x.expected_rev&&[responsible,head].every(z=>approvalValid(db,t,z,a)),403,'Согласование строки больше не действует');
  emit(db,a,'training_assignment',t.id,'update',t.rev,{command:'approve',responsible_id:responsible.person_id,head_id:head.person_id,approved_on:a.day,note:('План '+p.id+' · '+[responsible.note,head.note].filter(Boolean).join('\n')).slice(0,1950)},'training.approval_committed');
 }
 db.run('UPDATE lc81_production_plan SET approved_at=? WHERE id=?',[a.at,p.id]);
 return {id:p.id,status:'approved'};
}
// Atomic multi-fact operations. Each fact uses exactly the same date, witness,
// scope, sequence and actor checks as the original single-event command.
const draftSchema="CREATE TABLE IF NOT EXISTS lc9_instruction_draft(assignment_id TEXT PRIMARY KEY REFERENCES training_assignment(id),author_id TEXT NOT NULL REFERENCES person(id),assignment_rev INTEGER NOT NULL,rev INTEGER NOT NULL,content_json TEXT NOT NULL CHECK(json_valid(content_json)),updated_at TEXT NOT NULL);";
const draftRow=(db,id)=>hasTable(db,'lc9_instruction_draft')?one(db,'SELECT * FROM lc9_instruction_draft WHERE assignment_id=?',[id]):null;
const draftView=(db,a,t)=>{
 if(a.personId!==t.mentor_id||!allowed(db,a,t,'training.stage'))return null;
 const r=draftRow(db,t.id);return r&&r.author_id===a.personId?{rev:r.rev,assignment_rev:r.assignment_rev,updated_at:r.updated_at,stale:r.assignment_rev!==t.rev,...JSON.parse(r.content_json)}:null;
};
const draftAccess=(db,a,id)=>{
 const t=visible(db,a,id);
 must(a.personId===t.mentor_id&&allowed(db,a,t,'training.stage')&&allowed(db,a,t,'training.detail'),403,'Черновик доступен назначенному инструктору');
 must(t.state!=='cancelled'&&approved(t)&&currentStandard(db,t.sop_revision_id)?.state==='effective',422,'Нужно согласованное обучение по действующей редакции');
 return t;
};
const summaryFields=['worked','repeat','next'];
const draftFactFields=['stage_code','held_at','duration_minutes','observation','notes','witness_id','step_position','next_action'];
export function saveInstructionDraft(db,a,f){
 must(exact(f,['id','expected_revision','expected_draft_revision','facts','summary'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&Number.isSafeInteger(f.expected_draft_revision)&&f.expected_draft_revision>=0&&Array.isArray(f.facts)&&f.facts.length<=40&&exact(f.summary,summaryFields)&&Object.values(f.summary).every(v=>text(v,500)),400,'Неверные поля черновика');
 const t=draftAccess(db,a,f.id),pr=progressFor(db,t),old=draftRow(db,t.id);
 must(t.rev===f.expected_revision&&(!old||old.author_id===a.personId)&&(old?.rev??0)===f.expected_draft_revision,409,'Черновик или назначение изменились. Откройте актуальную карточку');
 const stages=new Map(pr.stages.map(s=>[s.code,s]));
 must(new Set(f.facts.map(v=>v?.stage_code)).size===f.facts.length&&f.facts.every(v=>exact(v,draftFactFields)&&stages.has(v.stage_code)&&text(v.held_at,16)&&(v.duration_minutes===null||Number.isSafeInteger(v.duration_minutes)&&v.duration_minutes>=1&&v.duration_minutes<=1440)&&(v.observation===''||v.observation!=='conducted'&&instructionOutcomeResult(stages.get(v.stage_code),v.observation)!==null)&&text(v.notes,500)&&(v.witness_id===null||isId(v.witness_id)&&allowedPerson(db,a,v.witness_id))&&(v.step_position===null||Number.isSafeInteger(v.step_position)&&v.step_position>0&&!!one(db,'SELECT position FROM document_step WHERE revision_id=? AND position=?',[t.sop_revision_id,v.step_position]))&&text(v.next_action,500)),400,'Неверные поля этапа черновика');
 const rev=(old?.rev??0)+1;
 db.run(draftSchema);
 db.run('INSERT INTO lc9_instruction_draft VALUES(?,?,?,?,?,?) ON CONFLICT(assignment_id) DO UPDATE SET assignment_rev=excluded.assignment_rev,rev=excluded.rev,content_json=excluded.content_json,updated_at=excluded.updated_at',[t.id,a.personId,t.rev,rev,canonical({facts:f.facts,summary:f.summary}),a.at]);
 a.audit('training.protocol_draft',t.id);return {id:t.id,rev,assignment_rev:t.rev,updated_at:a.at};
}
function submitInstructionDraft(db,a,f){
 must(exact(f,['id','expected_revision','draft_revision'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&Number.isSafeInteger(f.draft_revision),400,'Выберите сохранённый черновик');
 const t=draftAccess(db,a,f.id),r=draftRow(db,t.id);
 must(r&&r.author_id===a.personId&&r.rev===f.draft_revision&&r.assignment_rev===t.rev&&f.expected_revision===t.rev,409,'Черновик устарел. Проверьте и сохраните его заново');
 const d=JSON.parse(r.content_json),pr=progressFor(db,t);
 must(d.facts.length&&Object.values(d.summary).every(v=>required(v)),422,'Выберите фактические этапы и заполните итог');
 const facts=d.facts.map((v,i)=>{
  const stage=pr.stages.find(s=>s.code===v.stage_code),result=instructionOutcomeResult(stage,v.observation);
  must(result&&(v.held_at&&v.duration_minutes||isCleanLc9(db)&&date(v.held_at)&&v.duration_minutes===null)&&required(v.notes),422,'Заполните фактическую дату, результат и примечание этапа '+(stage?.label??v.stage_code));
  return {stage_code:v.stage_code,held_at:v.held_at,duration_minutes:v.duration_minutes,result,notes:v.notes,witness_id:v.witness_id,mentor_ack:true,trainee_ack:false,protocol:{observation:v.observation,step_position:v.step_position,next_action:v.next_action,summary:i===d.facts.length-1?d.summary:null}};
 });
 const result=recordInstructionProtocol(db,a,{id:t.id,expected_revision:t.rev,facts});
 db.run('DELETE FROM lc9_instruction_draft WHERE assignment_id=? AND rev=?',[t.id,r.rev]);
 return result;
}
function simpleLessonAvailable(db,a,t,pr){
 return isCleanLc9(db)&&!!a.personId&&a.personId===t.mentor_id&&t.state!=='cancelled'&&approved(t)&&t.method_variant==='classic'&&!JSON.parse(t.method_config_json||'null')?.hazardous&&scenarioFor(db,t.id)!=='rapid'&&currentStandard(db,t.sop_revision_id)?.state==='effective'&&!pr.facts.length&&!draftRow(db,t.id)&&pr.stages.some(s=>!s.additional&&!['support','followup'].includes(s.phase))&&allowed(db,a,t,'training.stage')&&allowed(db,a,t,'training.detail');
}
export function recordInstructionProtocol(db,a,f){
 if(exact(f,['id','expected_revision','held_on'])){
  must(isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&date(f.held_on)&&f.held_on<=a.day,400,'Укажите фактическую дату занятия');
  const t=draftAccess(db,a,f.id),pr=progressFor(db,t);
  must(t.rev===f.expected_revision,409,'Назначение изменилось');
  must(simpleLessonAvailable(db,a,t,pr),422,'Для этого назначения требуется подробный протокол');
  const stages=pr.stages.filter(s=>!s.additional&&!['support','followup'].includes(s.phase));
  must(stages.length>0&&stages.length<=40,422,'Нет этапов обычного занятия');
  let rev=t.rev,result;const lessonId=pendingTwiLesson(db,t.id)?.id??uuid();
  for(const s of stages){result=changeTraining(db,{id:t.id,expected_revision:rev,command:'stage',fields:{stage_code:s.code,held_at:f.held_on,duration_minutes:null,result:'completed',notes:'Занятие проведено; отдельная оценка навыка не выполнялась.',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:'conducted',step_position:null,next_action:'',summary:null}}},a,{lessonFact:true,lessonId});rev=result.rev}
  return {...result,recorded:stages.length,lesson_id:lessonId};
 }
 if(Object.hasOwn(f||{},'draft_revision'))return submitInstructionDraft(db,a,f);
 must(exact(f,['id','expected_revision','facts'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&Array.isArray(f.facts)&&f.facts.length>=1&&f.facts.length<=40,400,'Укажите от 1 до 40 фактических этапов');
 let rev=f.expected_revision,result,lastDay=null,lessonId=null;const lessons=[];
 // Group only within this explicit submission. Separate submissions on
 // the same date remain independent; never match a schedule by date.
 const pending=isCleanLc9(db)?pendingTwiLesson(db,f.id)?.id??null:null;
 for(const fact of f.facts){
  if(isCleanLc9(db)&&lessonStage(fact?.stage_code)){
   const day=String(fact.held_at).slice(0,10);
   if(day!==lastDay){lessonId=lessons.length?uuid():pending??uuid();lessons.push(lessonId);lastDay=day}
  }
  result=changeTraining(db,{id:f.id,expected_revision:rev,command:'stage',fields:fact},a,{lessonId:lessonStage(fact?.stage_code)?lessonId:null});rev=result.rev
 }
 return {...result,recorded:f.facts.length,...(isCleanLc9(db)?{lesson_ids:lessons}:{})};
}
export function recordAssessmentResult(db,a,f){
 must(exact(f,['id','expected_revision','practical','qualification'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&exact(f.practical,['assessed_on','method_id','responses','conclusion','feedback',...(Object.hasOwn(f.practical||{},'rapid_control')?['rapid_control']:[])])&&exact(f.qualification,['observation_state','level','valid_until','evidence']),400,'Неверный протокол оценки');
 const p=changeTraining(db,{id:f.id,expected_revision:f.expected_revision,command:'practical',fields:f.practical},a);
 const q=changeTraining(db,{id:f.id,expected_revision:p.rev,command:'qualify',fields:{...f.qualification,assessed_on:f.practical.assessed_on,practical_id:p.event_entity_id,feedback:f.practical.feedback}},a);
 return {...q,practical_id:p.event_entity_id,qualification_id:q.event_entity_id};
}
export function changeTraining(db,input,access,{practicalPlanId=null,lessonFact=false,lessonId=null}={}){
 must(exact(input,['id','expected_revision','command','fields'])&&Object.hasOwn(kinds,input.command)&&Number.isSafeInteger(input.expected_revision)&&access.personId,400,'Неверная команда обучения');
 const a=visible(db,access,input.id),p=input.fields,command=input.command,action=kinds[command];
 must(a.rev===input.expected_revision,409,'Назначение изменилось. Откройте актуальную карточку');
 if(command==='confirm_participation'){
  must(access.personId===a.trainee_id&&allowed(db,access,a,action)&&allowed(db,access,a,'training.detail'),403,'Участие подтверждает только сам обучаемый');
  must(exact(p,['fact_ids','note'])&&Array.isArray(p.fact_ids)&&p.fact_ids.length>=1&&p.fact_ids.length<=100&&new Set(p.fact_ids).size===p.fact_ids.length&&p.fact_ids.every(isId)&&text(p.note,500),400,'Выберите факты для подтверждения');
  emit(db,access,'training_assignment',a.id,'update',a.rev,{command,actor_id:access.personId,...p},action);
  return {...one(db,'SELECT id,rev,state FROM training_assignment WHERE id=?',[a.id]),confirmed:p.fact_ids.length};
 }
 must(access.personId!==a.trainee_id,403,'Нельзя подтверждать собственное обучение');
 must(!['stage','schedule_observation','add_observation'].includes(command)||access.personId===a.mentor_id,403,'Факт и наблюдение регистрирует назначенный инструктор');
 const factDay=command==='stage'?String(p?.held_at||'').slice(0,10):command==='verify'?p?.evaluated_on:['practical','qualify'].includes(command)?p?.assessed_on:command==='admit'?p?.decided_on:null;
 const witness=command==='stage'?p?.witness_id:null;
 if(factDay!==null)must(date(factDay)&&factDay<=access.day,422,'Фактическая дата не может быть в будущем');
 if(witness)must(isId(witness)&&allowedPerson(db,access,witness),403,'Демонстратор недоступен');
 if(command==='practical'&&isCleanLc9(db)){
  const plan=isId(practicalPlanId)&&one(db,"SELECT * FROM schedule_event WHERE id=? AND kind='assessment' AND source_type='practical_assignment' AND state='planned'",[practicalPlanId]);
  must(plan&&plan.source_id===a.id&&plan.owner_id===access.personId&&access.assignedPractical?.(a.id,factDay),403,'Практическая оценка выполняется назначенным инструктором из открытого плана');
 }else must(allowed(db,access,a,action,witness?[witness]:[],factDay),403,'Нет полномочий для этого назначения');
 if(command.startsWith('approve_')){
  must(exact(p,['note']),400,'Неверные поля согласования');
  must(!livePlan(db,a,access),409,'Назначение входит в общий план. Согласуйте план целиком.');
  return vote(db,a,command.slice(8),p.note,access);
 }
 let type='training_assignment',id=a.id,operation='update',expected=a.rev,payload,rapid=null;
 const common={assignment_id:a.id,assignment_rev:a.rev};
 if(command==='schedule_lesson'){
  must(exact(p,['scheduled_on','scheduled_time','reason'])&&required(p.reason)&&p.reason.length<=500&&(p.scheduled_on===null&&p.scheduled_time===null||date(p.scheduled_on)&&p.scheduled_on>=access.day&&(p.scheduled_time===null||typeof p.scheduled_time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.scheduled_time))),400,'Укажите дату, время (необязательно) и причину');
  if(p.scheduled_on!==null)must(allowed(db,access,a,action,[],p.scheduled_on),403,'Нет полномочий на дату занятия');
  payload={command,...p,actor_id:access.personId,business_offset_minutes:access.offsetMinutes??0};
 }else if(['schedule_observation','add_observation'].includes(command)){
  const add=command==='add_observation';
  must(exact(p,add?['scheduled_on','scheduled_time','reason']:['stage_code','scheduled_on','scheduled_time','reason'])&&(add?p.scheduled_on!==null:typeof p.stage_code==='string')&&required(p.reason)&&p.reason.length<=500&&(p.scheduled_on===null&&p.scheduled_time===null||date(p.scheduled_on)&&p.scheduled_on>=access.day&&(p.scheduled_time===null||typeof p.scheduled_time==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.scheduled_time))),400,'Укажите дату наблюдения, время (необязательно) и причину');
  if(p.scheduled_on!==null)must(allowed(db,access,a,action,[],p.scheduled_on),403,'Нет полномочий на дату наблюдения');
  payload={command,...p,...(add?{stage_code:'extra'+(additionalObservationStages(db,a.id).length+1)}:{}),actor_id:access.personId,business_offset_minutes:access.offsetMinutes??0};
 }else if(command==='reschedule'){must(exact(p,['due_on','reason']),400,'Неверные поля');payload={command,...p}}
 else if(command==='cancel'){must(exact(p,['reason']),400,'Неверные поля');payload={command,...p}}
 else{
  id=uuid();operation='create';expected=0;
  if(command==='stage'){
   must(exact(p,['stage_code','held_at','duration_minutes','result','notes','witness_id','mentor_ack','trainee_ack','protocol']),400,'Нужен структурированный факт с результатом наблюдения');
   must(p.mentor_ack===true&&p.trainee_ack===false,422,'Инструктор не подтверждает участие за обучаемого');
   must(p.protocol?.observation!=='conducted'||lessonFact,422,'Факт занятия регистрируется только целиком по дате');
   type='training_session';payload={...common,...p};
   if(isCleanLc9(db)&&lessonStage(p.stage_code))payload.lesson_id=lessonId??pendingTwiLesson(db,a.id)?.id??id;
  }else if(command==='verify'){
   must(exact(p,['kind','evaluated_on','result','evidence','feedback']),400,'Неверные поля проверки');
   type='training_verification';payload={...common,...p,evaluator_id:access.personId};
  }else if(command==='practical'){
   const isRapid=scenarioFor(db,a.id)==='rapid';
   must(exact(p,['assessed_on','method_id','responses','conclusion','feedback',...(isRapid?['rapid_control']:[])]),400,isRapid?'Для быстрого обучения нужен контроль качества и времени':'Неверные поля оценки');
   const {rapid_control,...fields}=p;
   if(isRapid){
    must(rapidValid(rapid_control),422,'Зафиксируйте 3–5 фактических хронометражей, качество, время и основание сравнения с СОП');
    must(rapidPositive(rapid_control)||p.conclusion==='not_meet',422,'Отклонение качества или времени требует отрицательного заключения');
    rapid=rapid_control;
   }
   type='assessment_session';payload={command:'practical',...common,...fields,evaluator_id:access.personId};
  }else if(command==='qualify'){
   must(exact(p,['assessed_on','practical_id','observation_state','level','valid_until','evidence','feedback']),400,'Неверные поля квалификации');
   if(scenarioFor(db,a.id)==='rapid'){
    const c=rapidFor(db,p.practical_id);must(c,422,'Сначала зарегистрируйте контроль быстрого обучения');
    must(rapidPositive({samples:JSON.parse(c.samples_json)})||p.observation_state!=='rated'||p.level===1,422,'Не подтверждайте самостоятельную работу при отклонении');
   }
   type='assessment_session';payload={command:'qualification',...common,...p,evaluator_id:access.personId};
  }else if(command==='admit'){
   must(exact(p,['decided_on','valid_until','decision','evidence','feedback']),400,'Неверные поля допуска');
   type='admission_decision';payload={...common,...p,actor_id:access.personId};
  }
 }
 emit(db,access,type,id,operation,expected,payload,action);
 if(rapid){db.run(rapidSchema);db.run('INSERT INTO lc81_rapid_control VALUES(?,?,?)',[id,canonical(rapid.samples),rapid.note]);access.audit('training.rapid_control',id)}
 const result=one(db,'SELECT id,rev,state FROM training_assignment WHERE id=?',[a.id]);
 return {...result,event_entity_id:id};
}
// Same authorization used by the assignment card; expose only action hints
// for the already visible personal-plan row, not detailed records.
export function planTrainingSop(db,access,a,standard=currentStandard(db,a.sop_revision_id)){
 if(!standard||a.state==='cancelled'||standard.state!=='effective'||standard.archived||
    standard.source?.sha256!==a.source_sha256||!access.read('training.read',a.id)||!allowed(db,access,a,'training.read_sop'))return null;
 return {label:standard.code+' · '+standard.title+' · редакция '+standard.version_no,route:{type:'training_sop',id:a.id}};
}
export function planTrainingActions(db,access,a,pr,standard,participation){
 const day=access.day,person=access.personId;
 return {
  confirm_participation:!!person&&person===a.trainee_id&&participation.pending.length>0&&allowed(db,access,a,'training.confirm_participation'),
  schedule_lesson:!!person&&person!==a.trainee_id&&!!a.approval_json&&['planned','in_progress'].includes(a.state)&&!pr.intro&&a.due_on>=day&&standard?.state==='effective'&&allowed(db,access,a,'training.reschedule'),
  instruction:!!person&&person===a.mentor_id&&person!==a.trainee_id&&approved(a)&&a.state!=='cancelled'&&pr.stages.some(x=>!pr.done.has(x.code))&&allowed(db,access,a,'training.stage')
 };
}
export function trainingDetail(db,access,id){
 const a=visible(db,access,id);
 must(allowed(db,access,a,'training.detail'),404,'Карточка обучения недоступна');
 const pr=progressFor(db,a),cap=Object.fromEntries(Object.entries(kinds).map(([cmd,action])=>[cmd,!!access.personId&&access.personId!==a.trainee_id&&(cmd!=='stage'||access.personId===a.mentor_id)&&allowed(db,access,a,action)]));
 const plan=livePlan(db,a,access),participation=participationFor(db,a.id),standard=currentStandard(db,a.sop_revision_id),canSop=allowed(db,access,a,'training.read_sop')&&a.state!=='cancelled'&&standard?.state==='effective';
 cap.confirm_participation=planTrainingActions(db,access,a,pr,standard,participation).confirm_participation;
 const supportEditable=access.personId===a.mentor_id&&!!pr.supportOn&&!!a.approval_json&&a.state!=='cancelled'&&standard?.state==='effective';
 cap.schedule_observation=cap.schedule_observation&&supportEditable;
 cap.add_observation=cap.add_observation&&supportEditable&&additionalObservationStages(db,a.id).length<MAX_ADDITIONAL_OBSERVATIONS;
 const origin=retrainingSource(db,a.id),children=retrainingChildren(db,a.id),link=id=>planAccess(db,access,id)?{id}:null;
 const repeatContext=a.state==='completed'&&standard?.state==='effective'&&!children.some(v=>v.state!=='cancelled')&&access.read('sop.read_history',a.sop_revision_id)&&access.read('sop.read_effective',a.sop_revision_id)&&allowedPerson(db,access,a.trainee_id)&&access.allows('training.create',a.operation_id,trainingResource(db,a.operation_id,[a.trainee_id],access.day))?{retraining_source_id:a.id,operation_id:a.operation_id,trainee_id:a.trainee_id,revision_id:a.sop_revision_id,skill_id:a.skill_id,scale_id:a.scale_id,target_level:a.target_level,same_revision:true}:null;
 cap.schedule_lesson=cap.schedule_lesson&&!!a.approval_json&&['planned','in_progress'].includes(a.state)&&!pr.intro&&currentStandard(db,a.sop_revision_id)?.state==='effective';
 if(plan){cap.approve_responsible=false;cap.approve_head=false}
 const decisions=pendingApprovals(db,a).filter(v=>approvalValid(db,a,v,access)).map(v=>({kind:v.kind,decided_at:v.decided_at}));
 for(const kind of ['responsible','head'])cap['approve_'+kind]=cap['approve_'+kind]&&productionSigner(db,access,a,kind)&&(kind!=='head'||decisions.some(v=>v.kind==='responsible'));
 const verification=['safety','theory'].map(kind=>{
  const v=latestVerification(db,a.id,kind),source=verificationSourceId(db,v);
  return {kind,result:v?.result??null,day:v?.evaluated_on??null,source:!!source,source_day:null,current:v?.result==='pass'?!source&&verificationPass(db,a,v,access.day):null,option:null};
 });
 const practical=latestAssessment(db,a.id,'practical'),q=latestAssessment(db,a.id,'qualification'),item=q&&one(db,'SELECT level,observation_state,valid_until FROM assessment_item WHERE session_id=?',[q.id]);
 const rapid=rapidFor(db,practical?.id);
 // Clean LC9 records practice only from the exact assigned schedule.
 if(isCleanLc9(db))cap.practical=false;
 const method=practicalMethods(db).find(m=>m.state==='active');
 const admission=admissionStatus(db,a.trainee_id,a.operation_id,access.day);
 const methods=cap.practical&&method?[{id:method.id,criteria:practicalCriteria(db,method.id).map(x=>({id:x.id,question:x.question,section:x.section_code}))}]:[];
 const witnesses=cap.stage?directoryPeople(db,access.day).filter(p=>allowedPerson(db,access,p.id)&&allowed(db,access,a,'training.stage',[p.id])).map(p=>({id:p.id,name:p.display_name})):[];
 return {id:a.id,rev:a.rev,can_record_lesson:simpleLessonAvailable(db,access,a,pr),date_only_protocol:isCleanLc9(db),state:a.state,retraining_source:origin?link(origin):null,retraining_children:children.flatMap(v=>{const x=link(v.id);return x?[{...x,state:v.state}]:[]}),repeat_context:repeatContext,lesson:lessonSchedule(db,a),...(isCleanLc9(db)?{twi_lessons:twiLessons(db,a.id).map(lessonView)}:{}),lesson_history:lessonScheduleHistory(db,a.id),instruction_held:pr.intro,support:{started_on:pr.supportOn,deadline:pr.followupDue,required:pr.followupRequired,done:pr.followup},observations:observationProgress(db,a,access.day,pr),observation_history:observationHistory(db,a.id),scenario:scenarioFor(db,a.id),scenario_label:TWI_SCENARIOS[scenarioFor(db,a.id)]??null,plan_pending:!!plan,safety_required:a.method_variant==='hazardous'||!!JSON.parse(a.method_config_json||'null')?.hazardous,trainee:label(db,a.trainee_id),mentor:label(db,a.mentor_id),assigned_on:a.assigned_on,due_on:a.due_on,operation:one(db,'SELECT name FROM operation WHERE id=?',[a.operation_id])?.name,method_variant:a.method_variant,method_version:a.method_version,approved:approved(a),pending_approvals:decisions,standard:standard?{revision_id:a.sop_revision_id,code:standard.code,title:standard.title,version_no:standard.version_no,current:standard.state==='effective'}:null,workplace:one(db,'SELECT w.name FROM operation o JOIN workplace w ON w.id=o.workplace_id WHERE o.id=?',[a.operation_id])?.name??null,can_sop:canSop,steps:canSop&&cap.stage?rows(db,'SELECT position,action_text FROM document_step WHERE revision_id=? ORDER BY position',[a.sop_revision_id]):[],draft:draftView(db,access,a),participation:{pending:participation.pending,total:participation.total,confirmed:participation.confirmed},stages:pr.stages.map(s=>({code:s.code,label:s.label,phase:s.phase,additional:!!s.additional,outcomes:instructionOutcomes(s),done:pr.done.has(s.code)})),next:pr.next?.code??null,completed:pr.completed,complete:pr.complete,
 facts:pr.facts.map(f=>({id:f.id,stage_code:f.stage_code,held_at:f.held_at,duration_minutes:f.duration_minutes,result:f.result,outcome:instructionOutcomeLabel(f),notes:f.notes,protocol:instructionMeta(f),trainee_confirmed:participation.confirmedIds.has(f.id),confirmed_at:participation.confirmedAt.get(f.id)??null})),
 verification,rapid_control:rapid?{samples:JSON.parse(rapid.samples_json),note:rapid.note}:null,standard_seconds:one(db,'SELECT sum(duration_seconds) n FROM document_step WHERE revision_id=?',[a.sop_revision_id])?.n??null,practical:practical?{id:practical.id,conclusion:practical.conclusion,can_task:!!access.personId&&allowed(db,access,a,'task.create'),negative:JSON.parse(practical.responses_json||'[]').filter(x=>x.value===0).map(x=>({id:x.criterion_id,question:one(db,'SELECT question FROM checklist_criterion WHERE id=?',[x.criterion_id])?.question??''}))}:null,qualification:item||null,admission:!admission.record||admission.record.assignment_id===a.id?admission.status:'По этому назначению нет текущего решения',cap,methods,witnesses,conclusions,levels:rows(db,'SELECT value,label FROM rating_level WHERE scale_id=? ORDER BY value',[a.scale_id]),day:access.day};
}
export function trainingSop(db,access,id){
 const a=visible(db,access,id);
 must(allowed(db,access,a,'training.read_sop')&&a.state!=='cancelled',404,'СОП обучения недоступен');
 const r=sourceRevision(db,a.sop_revision_id);
 must(r.operation_id===a.operation_id&&r.source.sha256===a.source_sha256,409,'Редакция назначения изменилась');
 return {title:r.title,code:r.code,version_no:r.version_no,steps:rows(db,'SELECT position,action_text,key_points_json,reason_text,duration_seconds FROM document_step WHERE revision_id=? ORDER BY position',[r.id]).map(({key_points_json,...x})=>({...x,key_points:JSON.parse(key_points_json)}))};
}
