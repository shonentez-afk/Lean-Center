// Protected planning and centre projections. No SQL.js or raw journal is
// sent to the browser. Calculation and date semantics stay in LC5/LC7.
import {one,rows,uuid,isId,applyEvent} from '../../src/core/db.js';
import {scheduleKind,scheduleLabels,scheduleDisplayState,schedulePending,schedulePeople,plannedAuditFacts,plannedAssessmentFacts} from '../../src/modules/training/center-planning.js';
import {selfPlans,selfPlan,selfRole,selfUnit,selfCoordinatorRole} from '../../src/modules/training/self-plan.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {standardCalendar} from '../../src/modules/training/standard-overview.js';
import {progressFor,lessonSchedule,lessonCandidatesSql,observationProgress,supportCandidatesSql} from '../../src/modules/training/training-facts.js';
import {pendingParticipationPredicate} from '../../src/modules/training/instruction-records.js';
import {planTrainingActions,planTrainingSop} from './training-commands.mjs';
import {trainingActivity,activityAssignments,activityLabels} from './training-activity.mjs';
import {productionScope,productionScopeView} from './lc9-production-plan-scope.mjs';
import {actionRows,actionStatus,actionSourceOf} from '../../src/modules/training/audit-domain.js';
import {directoryPeople} from '../../src/modules/master-data/people-directory.js';
import {matchesRoleKind} from '../../src/modules/master-data/role-matching.js';
import {centerProjection,personUnit} from '../../src/modules/training/center-overview.js';
import {centerAttention,scopedAttention} from '../../src/modules/training/center-attention.js';
import {metricScopeValid,METRIC_RELATIONS,RELATION_LABELS} from '../../src/modules/training/metric-catalog.js';
import {annualAuditCoverage,auditRegistry,summarizeAudits} from '../../src/modules/training/audit-analytics.js';
import {annualReadable,annualCohort,annualRow} from './lc9-annual-coverage.mjs';
import {isCurrentStandard,currentStandard,practicalMethods} from '../../src/modules/training/domain.js';
import {qualityOptions,taskReviewCanDecide,taskReviewReviewerAuthorized} from './quality-commands.mjs';
import {taskResultReview,reviewedTaskIds} from '../../src/modules/training/task-ownership.js';
import {effectOverview,effectFacts,twiBasis,effectPending,effectStatus,calculateEffect,factNet} from '../../src/modules/effect/domain.js';
import {draftCurrencyTotals,economicReport} from '../../src/modules/effect/reporting.js';
import {historyAllowed,isHistoricalRC1} from './rc1-history.mjs';
import {evaluationAccess} from './sop-evaluation-commands.mjs';
import {programResource,personWorkResource,scheduleResource,trainingAssignmentResource,assessmentResource,auditResource,selfResource,developmentResource,taskResource} from './read-policy.mjs';
import {PilotError} from '../lc74-store.mjs';
import {civilPayload} from './site-clock.mjs';
import {personalPlanWorkspace,reportScope} from './workspace-scope.mjs';
import {currentSopReviewRow,sopReviewOwner} from './sop-review-owner.mjs';
import {twiLessons,lessonView,auditLessonId,boundAuditLesson,auditCivilDate} from '../../src/modules/training/twi-lessons.js';
const must=(x,s,m)=>{if(!x)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const find=(db,t,id)=>isId(id)?one(db,'SELECT * FROM '+t+' WHERE id=?',[id]):null;
const who=(a,id)=>id&&(a.read('person.read_directory',id)||a.read('person.read_basic',id));
const name=(a,id)=>who(a,id)?.data.display_name??null;
const allowed=(a,k,id,r)=>!!r&&a.scope(k,id,r);
const unitResource=id=>({data:{},self:null,units:[id],assigned:[]});
const detail=(a,read,k,id,r)=>!!r&&!!a.read(read,id)&&allowed(a,k,id,r);
const site=(db,a,k)=>{const r=programResource(db);return !!r&&allowed(a,k,r.units[0],r)};
const has=(a,k)=>a.permissions.includes(k);
function emit(db,a,t,id,operation,rev,payload,action){
 const event=uuid();try{applyEvent(db,{id:event,entity_type:t,entity_id:id,operation,expected_revision:rev,payload:civilPayload(t,payload,a.offsetMinutes??0),occurred_at:a.at})}
 catch(e){throw new PilotError(422,'Планирование: '+String(e.message||'ошибка').split('\n')[0].slice(0,250))}
 a.audit(action,event);return {id,rev:one(db,'SELECT rev FROM '+t+' WHERE id=?',[id]).rev};
}
// Only a resolved source and its own separate read/detail grant can produce
// a link. Source ids and labels of a generic historic plan remain hidden.
export function recordAccess(db,a,type,id){
 const day=a.day;let r=null,read=null,permission=null;
 switch(type){
 case 'training':r=trainingAssignmentResource(db,id,day);read='training.read';permission='training.detail';break;
 case 'assessment':r=assessmentResource(db,find(db,'assessment_session',id),day);read='assessment.read';permission='assessment.detail';break;
 case 'audit':{const v=find(db,'audit_session',id);if(v&&isHistoricalRC1(db,id))return historyAllowed(db,a,id)?{type:'rc1_history',id,resource:programResource(db)}:null;r=auditResource(db,v,day);read='audit.read';permission='audit.detail';break}
 case 'self':r=selfResource(db,find(db,'mentor_self_evaluation',id),day);read='self.read';permission='self.detail';break;
 case 'task':r=taskResource(db,find(db,'action_item',id),day);read='task.read';permission='task.detail';break;
 case 'development':r=developmentResource(db,find(db,'development_plan',id),day);read='development.read';permission='development.detail';break;
 case 'schedule':r=scheduleResource(db,find(db,'schedule_event',id),day);read='calendar.read';permission='calendar.detail';break;
 case 'bank':r=programResource(db);read='bank.read';permission='bank.detail';break;
 case 'person':return who(a,id)?{type,id,resource:personWorkResource(db,[id],day)}:null;
 case 'sop':return a.read('sop.read_history',id)?{type,id,resource:null}:null;
 case 'sop_evaluation':case 'weighted_sop':r=evaluationAccess(db,a,type,id);return r?{type,id,resource:r}:null;
 case 'frv':return a.read('frv.read',id)?{type,id,resource:null}:null;
 case 'roi':return financialRecordAllowed(db,a,id)?{type,id,resource:null}:null;
 default:return null;
 }
 return detail(a,read,permission,id,r)?{type,id,resource:r}:null;
}
const routeOf=x=>x?{type:x.type,id:x.id}:null;
// Reuse the exact protected card and historic participant/date checks.
// No role can gain additional visibility merely by selecting a summary.
function nativeActivity(db,a,from,to,assignments,strict=false,personalActions=false){
 return trainingActivity(db,{day:a.day,from,to,assignments:personalActions&&isCleanLc9(db)?assignments.filter(t=>!!t.approval_json):assignments,strict,planActions:personalActions?(...args)=>planTrainingActions(db,a,...args):null,
  describe:(t,s)=>{
   if(!recordAccess(db,a,'training',t.id))return null;
   const labels=activityLabels(db,t,s);
   if(!strict)return {...labels,...(personalActions?{sop_ref:planTrainingSop(db,a,t,s)}:{})};
   // This is the current organizational slice, not a reconstruction of past shifts.
   const b=productionScope(db,t,a.day),v=productionScopeView(db,a,b);
   const op=one(db,'SELECT unit_id FROM operation WHERE id=?',[t.operation_id]),unit=op&&a.read('org.read',op.unit_id)?.data?.name;
   return {...labels,group:unit?{id:op.unit_id+':'+(b.kind==='managed'?(b.shift_id||'5_2'):'unconfigured'),label:unit+' · '+v.regime}:null};
  },
  allowFact:(t,f)=>allowed(a,'training.detail',t.id,trainingAssignmentResource(db,t.id,a.day,[f.witness_id].filter(Boolean),f.held_at.slice(0,10)))});
}
const sourceOf=s=>scheduleKind(s)==='self_eval'?['person',s.source_id]:['audit','practical'].includes(scheduleKind(s))?['training',s.source_id]:[];
const factOf=s=>s.completed_audit_id?['audit',s.completed_audit_id]:s.completed_assessment_id?['assessment',s.completed_assessment_id]:s.completed_self_id?['self',s.completed_self_id]:[];
function sourceLink(db,a,s){const q=sourceOf(s);return q.length?recordAccess(db,a,...q):null}
function factLink(db,a,s){const q=factOf(s);return q.length?recordAccess(db,a,...q):null}
function scheduleCandidates(db,a,s){
 const type=scheduleKind(s);
 const bound=type==='audit'&&isCleanLc9(db)?boundAuditLesson(db,s):null;
 const list=type==='audit'?plannedAuditFacts(db,s,a.day).filter(x=>!isCleanLc9(db)||bound?.state==='held'&&x.training_session_id===bound.session_id):plannedAssessmentFacts(db,s,a.day);
 return list.flatMap(f=>{
  const link=recordAccess(db,a,type==='audit'?'audit':type==='practical'?'assessment':'self',f.id);
  if(!link)return [];
  const r=scheduleResource(db,s,a.day),joined={...r,units:[...new Set([...r.units,...link.resource.units])]};
  return allowed(a,'calendar.complete',s.id,joined)?[{id:f.id,label:(f.observed_at||f.date||'').slice(0,10)+' · '+scheduleLabel(db,s)}]:[];
 });
}
const scheduleLabel=(db,s)=>isCleanLc9(db)&&scheduleKind(s)==='audit'?'Аудит первого уровня':scheduleLabels[scheduleKind(s)];
function scheduleTitle(db,a,s,source){
 if(!source)return scheduleLabel(db,s);
 if(source.type==='person')return name(a,s.source_id)||scheduleLabel(db,s);
 const t=find(db,'training_assignment',s.source_id),op=t&&a.read('operation.read',t.operation_id);
 // The protected source card already exposes these two labels to its
 // assigned instructor. Reuse that exact record's projection, not a
 // broader directory grant, when rendering the native assessment.
 if(t&&isCleanLc9(db)&&scheduleKind(s)==='practical'&&s.owner_id===a.personId&&t.mentor_id===a.personId){
  const v=activityLabels(db,t,null);return [v.operation,v.person].filter(Boolean).join(' · ')||scheduleLabel(db,s);
 }
 return [op?.data.name,name(a,t?.trainee_id)].filter(Boolean).join(' · ')||scheduleLabel(db,s);
}
export function scheduleView(db,a,data){
 const s=find(db,'schedule_event',data.id),r=scheduleResource(db,s,a.day);
 if(!r||!allowed(a,'calendar.detail',s.id,r))return {...data,type:'other',title:'Плановое событие',can_detail:false};
 const source=sourceLink(db,a,s);
 return {...data,state:scheduleDisplayState(db,s),type:scheduleKind(s),title:scheduleTitle(db,a,s,source),owner:name(a,s.owner_id),can_detail:true};
}
// A move is a planning action, not an assignment of a new fact or role.
 // Resolve current and destination-date scope independently. Do not combine
 // a self or assigned read grant with planning rights in another unit.
export function scheduleMoveAllowed(db,a,s,on=a.day){
 if(!a.lc9||!a.personId||!s||s.state!=='planned'||!validDate(on)||on<a.day)return false;
 const r=scheduleResource(db,s,a.day),k=scheduleKind(s),plan=resource=>!!resource&&['calendar.plan','calendar.read'].every(right=>allowed(a,right,s.id,{...resource,self:null,assigned:[]}));
 if(!detail(a,'calendar.read','calendar.detail',s.id,r)||!plan(r)||!sourceLink(db,a,s))return false;
 if(k==='self_eval'){
  const p=selfPlan(db,s.id);
  if(!p||!['assigned','draft','returned'].includes(p.state)||p.person_id===a.personId||!selfCoordinatorRole(db,a.personId,p.role,a.day)||!selfRole(db,p.person_id,p.role,a.day)||!selfRole(db,p.person_id,p.role,on)||selfUnit(db,p.person_id,a.day)!==p.unit_id||selfUnit(db,p.person_id,on)!==p.unit_id)return false;
  return plan(personWorkResource(db,[p.person_id],a.day,[on]));
 }
 if(!['audit','practical'].includes(k))return false;
 const t=find(db,'training_assignment',s.source_id);
 if(!t||t.state==='cancelled'||!t.approval_json||!t.source_sha256||!isCurrentStandard(db,t.sop_revision_id))return false;
 const p=directoryPeople(db,on).find(x=>x.id===s.owner_id),current=directoryPeople(db,a.day).find(x=>x.id===s.owner_id);
 if(!p||!current||!ownerRole(k,p)||!ownerRole(k,current)||!practicalOwner(db,a,k,t,p,on)||!practicalOwner(db,a,k,t,current,a.day))return false;
 return plan(trainingAssignmentResource(db,t.id,a.day,[s.owner_id],on));
}
function readableLesson(db,a,t,r){
 if(!t||!r||!recordAccess(db,a,'training',t.id))return false;
 if(r.state==='planned')return allowed(a,'training.detail',t.id,trainingAssignmentResource(db,t.id,a.day,[],r.planned_on));
 if(r.state==='held')return r.fact_ids.length>0&&r.fact_ids.every(id=>{const f=find(db,'training_session',id);return !!f&&f.assignment_id===t.id&&allowed(a,'training.detail',t.id,trainingAssignmentResource(db,t.id,a.day,[f.witness_id].filter(Boolean),f.held_at.slice(0,10)))});
 return true;
}
function lessonOptions(db,a,t){return t?twiLessons(db,t.id).filter(r=>['held','planned'].includes(r.state)&&readableLesson(db,a,t,r)).map(lessonView):[]}
function auditLessonContext(db,a,s,source){
 const id=auditLessonId(db,s.id),t=source&&find(db,'training_assignment',s.source_id),r=id&&t?boundAuditLesson(db,s):null;
 if(!t)return {id,state:'unavailable',label:'Занятие недоступно'};
 const revision=currentStandard(db,t.sop_revision_id);
 const labels=activityLabels(db,t,revision),info={instructor:labels.instructor,operation:labels.operation,sop:revision?{revision_id:t.sop_revision_id,code:revision.code,title:revision.title,version_no:revision.version_no}:null};
 if(!id){if(s.completed_audit_id){const fact=one(db,'SELECT training_session_id,observed_at FROM audit_session WHERE id=?',[s.completed_audit_id]);return {...info,id:null,state:'historical',label:'Исторический аудит · исходный факт сохранён',session_id:fact?.training_session_id??null}}return {...info,id:null,state:'needs_lesson',label:'Уточните занятие'};}
 if(!r||!readableLesson(db,a,t,r))return {...info,id,state:'unavailable',label:'Закреплённое занятие недоступно'};
 return {...lessonView(r),...info};
}
export function calendarDetail(db,a,id){
 const s=find(db,'schedule_event',id),r=scheduleResource(db,s,a.day);
 must(s&&detail(a,'calendar.read','calendar.detail',id,r),404,'План недоступен');
 const source=sourceLink(db,a,s),fact=factLink(db,a,s),state=scheduleDisplayState(db,s),cap=k=>!!a.personId&&allowed(a,k,id,r);
 const nativePractical=scheduleKind(s)==='practical'&&isCleanLc9(db);
 const conductPractical=nativePractical&&state==='planned'&&a.personId===s.owner_id&&!!source&&!!a.assignedPractical?.(s.source_id);
 const nativeAudit=isCleanLc9(db)&&scheduleKind(s)==='audit',lesson=nativeAudit?auditLessonContext(db,a,s,source):null;
 const owner=state==='planned'&&!nativePractical&&scheduleKind(s)!=='self_eval'&&cap('calendar.complete')&&a.personId===s.owner_id&&!!source;
 const participants=nativeAudit&&find(db,'training_assignment',s.source_id);
 const auditOwner=nativeAudit&&owner&&participants&&a.personId!==participants.mentor_id&&a.personId!==participants.trainee_id&&has(a,'audit.create')&&has(a,'audit.read')&&has(a,'audit.detail');
 const complete=owner&&(!nativeAudit||auditOwner&&lesson?.state==='held');
 const bindLesson=nativeAudit&&state==='planned'&&!auditLessonId(db,s.id)&&!!source&&scheduleMoveAllowed(db,a,s);
 const moves=a.lc9?rows(db,"SELECT occurred_at,payload_json FROM change_event WHERE entity_type='schedule_event' AND entity_id=? AND json_extract(payload_json,'$.command')='reschedule' ORDER BY expected_revision,id",[s.id]).map(e=>{const p=JSON.parse(e.payload_json);return {from:p.previous_due_on,to:p.due_on,reason:p.reason,at:e.occurred_at}}):[];
 return {id,rev:s.rev,title:scheduleTitle(db,a,s,source),type:scheduleKind(s),label:scheduleLabel(db,s),owner:name(a,s.owner_id),date:s.due_on,state,day:a.day,source:routeOf(source),fact:routeOf(fact),moves,...(nativeAudit?{lesson,lesson_options:bindLesson?lessonOptions(db,a,find(db,'training_assignment',s.source_id)):[]}:{}),candidates:complete?scheduleCandidates(db,a,s):[],cap:{bind_lesson:!!bindLesson,audit_owner:!!auditOwner,reschedule:scheduleMoveAllowed(db,a,s),complete,conduct_practical:conductPractical,conduct_audit:complete&&scheduleKind(s)==='audit'&&has(a,'audit.create')&&has(a,'audit.read')&&has(a,'audit.detail'),cancel:state==='planned'&&cap('calendar.cancel'),replan:state==='needs_replan'&&cap('calendar.replan')&&!!source},lc9:!!a.lc9};
}
// Current notice projection, not a new event or obligation. Resolve exactly
// the stored schedule and its bound lesson using the same protected detail.
export function auditNoticeState(db,a,s){
 if(!isCleanLc9(db)||scheduleKind(s)!=='audit'||s.owner_id!==a.personId||!recordAccess(db,a,'schedule',s.id))return null;
 const d=calendarDetail(db,a,s.id),l=d.lesson,live=d.state==='planned',held=l?.state==='held';
 let state=d.state==='done'?'Выполнено':d.state==='cancelled'?'Отменено':d.state==='replanned'?'Перепланировано':d.state==='needs_replan'?'Требует перепланирования':'Запланировано';
 let pending=false,action='Открыть назначение',route={type:'schedule',id:d.id};
 if(d.state==='done'){
  // Do not link to a filling form or disclose a result without read rights.
  if(d.fact?.type!=='audit')return null;
  route=d.fact;action='Открыть результат аудита';
 }else if(d.state==='needs_replan'){pending=!!d.cap.replan;action='Открыть назначение';}
 else if(live){
  if(l?.state==='cancelled')state='Занятие отменено';
  else if(l?.state==='planned'){
   const first=l.id&&one(db,"SELECT payload_json FROM change_event WHERE id=? AND entity_type='training_assignment'",[l.id]);
   const original=first?JSON.parse(first.payload_json):null;
   const moved=original&&original.command==='schedule_lesson'&&(original.scheduled_on!==l.planned_on||(original.scheduled_time??null)!==l.planned_time);
   state=moved?'Занятие перенесено':'Ожидает занятия';
  }else if(held){pending=!!d.cap.conduct_audit;state=d.moves.length?'Перенесено':'Назначено';action=pending?'Открыть аудит':'Открыть назначение';}
  else if(l?.state==='needs_lesson'){pending=!!d.cap.bind_lesson;state='Требуется уточнить занятие';}
  else state='Закреплённое занятие недоступно';
 }
 return {state,pending,due_on:d.date,overdue:!!(pending&&d.date<a.day),route,audit_notice:{action,lesson:l?.label??null,lesson_id:l?.id??null,operation:l?.operation??null,sop:l?.sop??null,due_label:auditCivilDate(d.date),open:live&&['held','planned','needs_lesson'].includes(l?.state),can_conduct:!!d.cap.conduct_audit},title:l?.operation||d.title};
}
const makePlan=(type,source,owner,due)=>({kind:type==='audit'?'audit':'assessment',source_type:type==='audit'?'training_assignment':'practical_assignment',source_id:source,owner_id:owner,due_on:due,state:'planned'});
function planResource(db,a,type,source,owner,due){return scheduleResource(db,makePlan(type,source,owner,due),a.day)}
const planAllowed=(a,id,r)=>allowed(a,'calendar.plan',id,r)&&allowed(a,'calendar.read',id,r);
// Directory kind intentionally groups internal trainers with instructors.
// Use the same stricter matcher as the original L1 fact registration.
function ownerRole(type,p){return type==='audit'?p.roles.some(r=>matchesRoleKind(r,'internal_trainer')):true}
const practicalOwner=(db,a,type,t,p,on=a.day)=>type!=='practical'||!isCleanLc9(db)||p.id===t.mentor_id&&!!a.personAccess?.(p.id)?.assignedPractical?.(t.id,on);
export function calendarOptions(db,a,type,sourceId=null){
 must(a.personId&&has(a,'calendar.plan')&&has(a,'calendar.read')&&['audit','practical'].includes(type),403,'Планирование недоступно');
 const people=directoryPeople(db,a.day).filter(p=>who(a,p.id)&&ownerRole(type,p)&&planAllowed(a,p.id,personWorkResource(db,[p.id],a.day)));
 const assignments=rows(db,"SELECT * FROM training_assignment WHERE state<>'cancelled' AND approval_json IS NOT NULL AND source_sha256 IS NOT NULL ORDER BY assigned_on DESC,id").filter(t=>recordAccess(db,a,'training',t.id)&&people.some(p=>p.id!==t.trainee_id&&(type!=='audit'||p.id!==t.mentor_id)&&practicalOwner(db,a,type,t,p)&&planAllowed(a,t.id,planResource(db,a,type,t.id,p.id,a.day))));
 if(sourceId!==null)must(assignments.some(t=>t.id===sourceId),404,'Назначение недоступно');
 const t=assignments.find(x=>x.id===sourceId);
 return {day:a.day,type,lc9:isCleanLc9(db),...(type==='audit'&&isCleanLc9(db)?{lessons:lessonOptions(db,a,t),source_meta:t?activityLabels(db,t,currentStandard(db,t.sop_revision_id)):null}:{}),sources:assignments.map(x=>({id:x.id,rev:x.rev,label:[a.read('operation.read',x.operation_id)?.data.name||'Операция',name(a,x.trainee_id)||'Обучаемый',x.assigned_on].join(' · ')})),owners:t?people.filter(p=>p.id!==t.trainee_id&&(type!=='audit'||p.id!==t.mentor_id)&&practicalOwner(db,a,type,t,p)&&planAllowed(a,t.id,planResource(db,a,type,t.id,p.id,a.day))).map(p=>({id:p.id,name:p.display_name})):[]};
}
export function createSchedule(db,a,f){
 const bound=isCleanLc9(db)&&f?.type==='audit';
 must(a.personId&&exact(f,['type','source_id','source_rev','owner_id','due_on',...(bound?['lesson_id']:[])])&&['audit','practical'].includes(f.type)&&isId(f.source_id)&&isId(f.owner_id)&&validDate(f.due_on)&&f.due_on>=a.day,400,'Неверный план');
 const options=calendarOptions(db,a,f.type,f.source_id);
 const source=options.sources.find(x=>x.id===f.source_id);
 must(source&&options.owners.some(x=>x.id===f.owner_id),403,'Источник или ответственный недоступен');
 if(bound)must(isId(f.lesson_id)&&options.lessons.some(x=>x.id===f.lesson_id&&f.due_on>=(x.held_at?.slice(0,10)||x.planned_on)),422,'Выберите конкретное доступное занятие TWI и срок не ранее занятия');
 must(source.rev===f.source_rev,409,'Назначение изменилось');
 const owner=directoryPeople(db,f.due_on).find(p=>p.id===f.owner_id);
 must(owner&&ownerRole(f.type,owner),422,'На плановую дату у ответственного нет действующего назначения нужной роли');
 if(f.type==='practical'&&isCleanLc9(db)){
  const t=find(db,'training_assignment',f.source_id);
  must(t&&practicalOwner(db,a,f.type,t,owner,f.due_on),403,'На дату оценки требуется действующее право назначенного инструктора');
  must(!one(db,"SELECT id FROM schedule_event WHERE kind='assessment' AND source_type='practical_assignment' AND source_id=? AND state='planned'",[f.source_id]),409,'Открытая практическая оценка уже назначена');
 }
 must(planAllowed(a,f.source_id,planResource(db,a,f.type,f.source_id,f.owner_id,f.due_on)),403,'План выходит за область полномочий');
 const p=f.type==='audit'?{assignment_id:f.source_id,owner_id:f.owner_id,due_on:f.due_on,...(bound?{lesson_id:f.lesson_id}:{})}:{command:'plan_assessment',type:f.type,source_id:f.source_id,owner_id:f.owner_id,due_on:f.due_on};
 return emit(db,a,'schedule_event',uuid(),'create',0,p,'calendar.plan');
}
export function changeSchedule(db,a,f){
 must(a.personId&&exact(f,['id','expected_revision','command','fields'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&['complete','cancel','replan','reschedule','bind_lesson'].includes(f.command),400,'Неверная команда плана');
 const s=find(db,'schedule_event',f.id),r=scheduleResource(db,s,a.day),k='calendar.'+(['reschedule','bind_lesson'].includes(f.command)?'plan':f.command);
 must(s&&detail(a,'calendar.read','calendar.detail',s.id,r)&&allowed(a,k,s.id,r),403,'План недоступен');
 must(s.rev===f.expected_revision,409,'План изменился');
 must(scheduleKind(s)!=='self_eval'||['cancel','reschedule'].includes(f.command),403,'Самооценка завершается только из назначенной формы');
 must(!(isCleanLc9(db)&&scheduleKind(s)==='practical'&&f.command==='complete'),403,'Практическая оценка завершается только из назначенной формы');
 let p;
 if(f.command==='bind_lesson'){
  must(isCleanLc9(db)&&scheduleKind(s)==='audit'&&s.state==='planned'&&!auditLessonId(db,s.id)&&scheduleMoveAllowed(db,a,s),403,'Уточнение занятия недоступно');
  must(exact(f.fields,['lesson_id'])&&isId(f.fields.lesson_id)&&lessonOptions(db,a,find(db,'training_assignment',s.source_id)).some(x=>x.id===f.fields.lesson_id),422,'Выберите точное занятие TWI');
  p={command:'bind_lesson',lesson_id:f.fields.lesson_id};
 }else if(f.command==='reschedule'){
  must(a.lc9===true&&scheduleMoveAllowed(db,a,s),403,'Перенос назначения недоступен');
  must(exact(f.fields,['due_on','reason'])&&validDate(f.fields.due_on)&&f.fields.due_on>=a.day&&f.fields.due_on!==s.due_on&&typeof f.fields.reason==='string'&&f.fields.reason.trim().length>0&&f.fields.reason.length<=1000,422,'Укажите новую дату и основание переноса');
  must(scheduleMoveAllowed(db,a,s,f.fields.due_on),403,'На новую дату изменились роль, источник или область полномочий');
  p={command:'reschedule',previous_due_on:s.due_on,due_on:f.fields.due_on,reason:f.fields.reason.trim()};
 }else if(f.command==='cancel'){must(exact(f.fields,[])&&s.state==='planned',422,'Отменяется только открытый план');p={command:'cancel'}}
 else if(f.command==='replan'){must(exact(f.fields,['due_on'])&&validDate(f.fields.due_on)&&f.fields.due_on>=a.day&&scheduleDisplayState(db,s)==='needs_replan'&&sourceLink(db,a,s),422,'Требуется новая дата аннулированного плана');p={command:'replan',due_on:f.fields.due_on,...(isCleanLc9(db)&&auditLessonId(db,s.id)?{lesson_id:auditLessonId(db,s.id)}:{})}}
 else{
  must(a.personId===s.owner_id&&exact(f.fields,['fact_id'])&&sourceLink(db,a,s)&&scheduleCandidates(db,a,s).some(x=>x.id===f.fields.fact_id),403,'Выберите доступный факт того же ответственного и источника');
  p=scheduleKind(s)==='audit'?{command:'complete',audit_id:f.fields.fact_id}:{command:'complete_assessment',fact_id:f.fields.fact_id};
 }
 return emit(db,a,'schedule_event',s.id,'update',s.rev,p,k);
}
export function calendarWorkspace(db,a,{mode,from,to,person_id=null}){
 must(['calendar','plan'].includes(mode)&&validDate(from)&&validDate(to)&&from<=to&&Date.parse(to)-Date.parse(from)<=366*86400000,400,'Выберите период не более года');
 const personal=mode==='plan'&&(!person_id||person_id===a.personId)&&(personalPlanWorkspace(db,a)||a.personalTaskPlan===true),self=personal?a.personId:null;
 // Explicit personnel context is checked by the store before entering this
 // projection. It still uses each record's calendar permission, not self.
 if(!personal)must((mode==='calendar'||person_id)&&has(a,'calendar.read'),403,'Календарь или план недоступен');
 const includeOverdue=mode==='plan',wanted=person_id||self||null,items=[];
 const relevant=(date,pending,people)=>!!date&&date<=to&&(date>=from||includeOverdue&&pending&&date<a.day)&&(!wanted||people.includes(wanted));
 // SQL only narrows candidates. All existing record/scope checks remain.
 const dateWhere=column=>[column+'<=?',...(includeOverdue?[]:[column+'>=?'])];
 const dateArgs=()=>[to,...(includeOverdue?[]:[from])];
 const add=(x,r,people)=>{
  if(!x.date||x.date>to||x.date<from&&!(includeOverdue&&x.pending&&x.date<a.day))return;
  if(person_id&&!people.includes(person_id))return;
  if(personal){if(!people.includes(self))return}
  else if(!r||!allowed(a,'calendar.read',x.anchor,r))return;
  const {anchor,...item}=x;items.push({...item,...(a.calendarFilter?{calendar_filter:a.calendarFilter(anchor,r,people)}:{}),overdue:!!x.pending&&!x.no_deadline&&(x.date<a.day||!!x.observation_overdue)});
 };
 for(const s of rows(db,'SELECT * FROM schedule_event WHERE '+[...dateWhere('due_on'),...(wanted?['owner_id=?']:[])].join(' AND ')+' ORDER BY due_on,id',[...dateArgs(),...(wanted?[wanted]:[])])){
  const v=a.read('calendar.read',s.id);if(!v||personal&&s.owner_id!==self||person_id&&s.owner_id!==person_id)continue;
  if(personal&&isCleanLc9(db)&&['audit','practical'].includes(scheduleKind(s))&&!find(db,'training_assignment',s.source_id)?.approval_json)continue;
  const r=scheduleResource(db,s,a.day);
  if(!r){
   // A legacy self row already passed the original owner-only projection.
   if(s.owner_id===a.personId&&s.due_on<=to&&(s.due_on>=from||personal&&s.state==='planned'))items.push({key:'schedule:'+s.id,date:s.due_on,type:'Исторический план',title:'Плановое событие',owner:name(a,s.owner_id),state:s.state,pending:s.state==='planned',overdue:s.state==='planned'&&s.due_on<a.day,route:null,...(a.calendarFilter?{calendar_filter:a.calendarFilter(s.id,null,[s.owner_id])}:{})});
   continue;
  }
  const view=scheduleView(db,a,v.data);
  const exactTraining=personal&&view.can_detail&&sourceLink(db,a,s)?.type==='training'?find(db,'training_assignment',s.source_id):null;
  const sop_ref=exactTraining?planTrainingSop(db,a,exactTraining):null;
  add({anchor:s.id,key:'schedule:'+s.id,date:s.due_on,type:scheduleLabel(db,s),title:view.title,owner:view.owner??null,state:view.state,pending:schedulePending(db,s),...(sop_ref?{sop_ref}:{}),route:view.can_detail?{type:'schedule',id:s.id}:null},r,[s.owner_id]);
 }
 // Independent review is an exact assigned obligation, not a second plan.
 for(const p of selfPlans(db).filter(p=>p.reviewer_id===a.personId&&p.state==='submitted'&&(!wanted||wanted===a.personId))){
  const link=recordAccess(db,a,'schedule',p.schedule_id);if(!link)continue;
  const on=p.updated_at.slice(0,10);add({anchor:p.schedule_id,key:'self-review:'+p.schedule_id,date:on,type:'Обратная связь по самооценке TWI',title:'Назначенная самооценка',owner:name(a,a.personId),state:'planned',pending:true,no_deadline:true,route:routeOf(link)},link.resource,[a.personId]);
 }
 const addRecord=(type,id,date,title,owner,people,state,pending,key=null,extra={})=>{
  // Reject out-of-range and other-person rows before costly composite
  // authorization. The add() check remains unchanged as a second guard.
  if(!relevant(date,pending,people))return;
  const link=recordAccess(db,a,type,id);if(!link)return;
  add({anchor:id,key:key||type+':'+id,date,type:({training:'Инструктаж TWI',task:'Мероприятие',development:'Цель развития'})[type],title:typeof title==='function'?title():title,owner:name(a,owner),state,pending,route:routeOf(link),...extra},link.resource,people);
 };
 for(const t of rows(db,"SELECT * FROM training_assignment WHERE source_sha256 IS NOT NULL AND (state<>'cancelled' OR (?=1 AND id IN(SELECT s.assignment_id FROM training_session s WHERE "+pendingParticipationPredicate+"))) AND (("+dateWhere('due_on').join(' AND ')+") OR id IN ("+lessonCandidatesSql(includeOverdue)+") OR id IN ("+supportCandidatesSql+")"+(includeOverdue?" OR id IN(SELECT s.assignment_id FROM training_session s WHERE "+pendingParticipationPredicate+")":"")+")"+(wanted?' AND (trainee_id=? OR mentor_id=? OR supervisor_id=?)':''),[includeOverdue?1:0,...dateArgs(),...dateArgs(),to,...(wanted?[wanted,wanted,wanted]:[])])){
  // Draft assignments remain in the native planning registry, not a
  // learner's/instructor's active personal work or overdue queue.
  if(personal&&isCleanLc9(db)&&!t.approval_json)continue;
  const p=['planned','in_progress'].includes(t.state),lesson=lessonSchedule(db,t),people=[t.trainee_id,t.mentor_id,t.supervisor_id],title=()=>a.read('operation.read',t.operation_id)?.data.name||'Назначение обучения';
  if(t.state!=='cancelled')addRecord('training',t.id,t.due_on,title,t.mentor_id,people,t.state,p,null,{type:'Срок обучения TWI',lesson_date:lesson?.date??null,lesson_time:lesson?.time??null});
  if(lesson&&(lesson.pending||lesson.held))addRecord('training',t.id,lesson.date,title,t.mentor_id,people,lesson.held?'done':'planned',lesson.pending,'lesson:'+t.id,{type:'Занятие TWI',time:lesson.time,due_on:t.due_on});
  if(t.state!=='cancelled')for(const v of observationProgress(db,t,a.day)){
   const when=v.scheduled_on||v.completed_on||(includeOverdue&&v.pending?v.deadline:null);
   if(!when||!v.pending&&!v.done)continue;
   addRecord('training',t.id,when,()=>title()+' · '+v.label+(v.completed_on?' · факт '+v.completed_on:'')+(v.last_label&&!v.done?' · '+v.last_label:''),t.mentor_id,people,v.done?'done':'planned',v.pending,'observation:'+t.id+':'+v.code,{type:v.scheduled_on?'Контрольное наблюдение TWI':v.done?'Контрольное наблюдение · факт':'Срок наблюдения · дата не назначена',time:v.scheduled_time,due_on:v.deadline,observation_overdue:v.overdue});
  }
  if(includeOverdue){const ack=one(db,'SELECT count(*) n,max(substr(s.held_at,1,10)) day FROM training_session s WHERE s.assignment_id=? AND '+pendingParticipationPredicate,[t.id]);if(ack.n)addRecord('training',t.id,ack.day,()=>title()+' · '+ack.n+' фактов',t.trainee_id,[t.trainee_id,t.mentor_id],'awaiting_participation',true,'participation:'+t.id,{type:'Подтверждение участия TWI',no_deadline:true});}
 }
 const managedIds=new Set(isCleanLc9(db)?reviewedTaskIds(db):[]);
 for(const t of actionRows(db,null,{ownerId:wanted,dueThrough:to,dueFrom:includeOverdue?null:from})){
  if(managedIds.has(t.id)||personal&&t.owner_id!==self||person_id&&t.owner_id!==person_id)continue;
  const s=actionStatus(db,t);if(s==='cancelled')continue;
  const rev=personal?(t.document_revision_id||t.standard_revision_id||actionSourceOf(db,t)?.revision_id):null;
  const entry=rev&&(a.read('sop.read_history',rev)||a.read('sop.read_effective',rev))?.data;
  const sop_ref=entry?{label:entry.code+' · '+entry.title+' · редакция '+entry.version_no,route:{type:'sop',id:rev}}:null;
  addRecord('task',t.id,t.due_on,t.title,t.owner_id,[t.owner_id],s,['open','in_progress','implemented','ineffective'].includes(s),null,sop_ref?{sop_ref}:{});
 }
 // One native task, distinct personal views; no extra schedule or task.
 for(const id of managedIds){
  const t=actionRows(db,id)[0],q=taskResultReview(db,id);
  if(!t||!q||t.state==='cancelled')continue;
  const r=taskResource(db,t,a.day),mine=personal&&self===q.reviewer_id,owner=personal&&self===t.owner_id;
  if(personal&&!mine&&!owner||person_id&&![t.owner_id,q.reviewer_id].includes(person_id))continue;
  if(mine&&(!['submitted','accepted'].includes(q.state)||!taskReviewReviewerAuthorized(db,a,t,r,q)))continue;
  const checking=q.state==='submitted'&&(mine||!personal&&person_id!==t.owner_id);
  const reviewLive=checking&&taskReviewCanDecide(db,a,t,r,q);
  const status=actionStatus(db,t),accepted=q.state==='accepted'&&status!=='ineffective',waiting=q.state==='submitted'&&!checking;
  const state=checking?'task_review_due':waiting?'task_review_wait':accepted?'task_result_accepted':q.state==='returned'?'task_result_returned':status;
  const when=accepted?q.day:checking?q.review_due_on||q.day:waiting?q.day:t.due_on;
  const responsible=checking?q.reviewer_id:t.owner_id;
  const rev=personal?(t.document_revision_id||t.standard_revision_id||actionSourceOf(db,t)?.revision_id):null;
  const entry=rev&&(a.read('sop.read_history',rev)||a.read('sop.read_effective',rev))?.data;
  const sop_ref=entry?{label:entry.code+' · '+entry.title+' · редакция '+entry.version_no,route:{type:'sop',id:rev}}:null;
  const scoped=a.leadershipResultAccess?.(id);
  const extra={state_label:checking?'Проверить результат':waiting?'Ждёт проверки':accepted?'Результат принят':q.state==='returned'?'Возвращено на доработку':null,primary_action:checking&&reviewLive?'task-review':null,no_deadline:waiting||checking&&!q.review_due_on,due_on:checking?q.review_due_on:waiting?null:t.due_on,...(scoped?.role?{owner:checking?scoped.reviewerName:scoped.ownerName}:{}),...(sop_ref?{sop_ref}:{})};
  addRecord('task',id,when,t.title,responsible,personal?[self]:[t.owner_id,q.reviewer_id],state,!accepted,null,extra);
 }
 for(const g of rows(db,"SELECT g.*,p.person_id FROM development_goal g JOIN development_plan p ON p.id=g.plan_id WHERE p.state<>'cancelled' AND g.state<>'cancelled' AND "+[...dateWhere('g.due_on'),...(wanted?['p.person_id=?']:[])].join(' AND '),[...dateArgs(),...(wanted?[wanted]:[])]))addRecord('development',g.plan_id,g.due_on,g.title,g.person_id,[g.person_id],g.state,g.state==='open','goal:'+g.id);
 // Annual milestones are derived from the original corporate rules.
 const annualByPerson=new Map(annualAuditCoverage(db,a.day.slice(0,4),a.day).map(x=>[x.personId,x]));
 for(const x of standardCalendar(db,a.day,{kind:'normative',personId:wanted||''})){
  if(!relevant(x.date,true,x.people))continue;
  if(x.page==='audit'){
   const p=annualByPerson.get(x.options.personId);
   if(!p||!annualReadable(db,a,p))continue;
   const r=personWorkResource(db,[p.personId],a.day);
   if(!r)continue;
   add({anchor:p.personId,key:x.key,date:x.date,type:x.type,title:name(a,p.personId),owner:name(a,x.ownerId),state:x.state,pending:true,route:{type:'annual_l1',id:p.personId,year:p.year}},{...r,self:p.personId},x.people);
  }else if(x.page==='knowledge_bank'){
   const link=recordAccess(db,a,'bank',x.options.id);if(!link)continue;
   add({anchor:link.id,key:x.key,date:x.date,type:x.type,title:x.title,owner:name(a,x.ownerId),state:x.state,pending:true,route:routeOf(link)},link.resource,x.people);
  }
 }
 // Derived deadlines keep the original reference, never duplicate schedules.
 // SOP reviews are appended once by the shared review-owner projection in store.
 for(const r of rows(db,"SELECT * FROM economic_effect WHERE state='active' AND "+[...dateWhere('review_due'),...(wanted?['owner_id=?']:[])].join(' AND '),[...dateArgs(),...(wanted?[wanted]:[])])){
  if(!financialRecordAllowed(db,a,r.id))continue;
  const state=effectStatus(db,r);
  add({anchor:r.id,key:'roi:'+r.id,date:r.review_due,type:'Контроль экономического эффекта',title:r.title,owner:name(a,r.owner_id),state,pending:effectPending(db,r),route:{type:'roi',id:r.id}},unitResource(r.unit_id),[r.owner_id]);
 }
 items.sort((x,y)=>Number(y.overdue)-Number(x.overdue)||x.date.localeCompare(y.date)||x.key.localeCompare(y.key));
 if(personal)for(const x of items){
  if(x.route?.type!=='schedule'||!x.pending||!x.key.startsWith('schedule:'))continue;
  const event=find(db,'schedule_event',x.route.id);
  if(event?.owner_id!==a.personId||!['audit','practical'].includes(scheduleKind(event)))continue;
  const d=calendarDetail(db,a,x.route.id);
  if(d.cap.conduct_audit&&!d.candidates.length){
   const q=qualityOptions(db,a,'audit',{assignmentId:event.source_id});
   if(q.methods.length===1&&q.assignments.some(v=>v.id===event.source_id&&v.sessions.length))x.primary_action='plan-audit';
  }else if(d.cap.conduct_practical){
   const t=find(db,'training_assignment',event.source_id);
   if(t&&progressFor(db,t).intro&&practicalMethods(db).some(m=>m.state==='active'))x.primary_action='plan-practical';
  }
 }
 const training_roles=personal&&has(a,'training.read')&&has(a,'training.detail')?{
  learning:nativeActivity(db,a,from,to,activityAssignments(db,'a.trainee_id=?',[self]),false,true),
  teaching:has(a,'training.stage')?nativeActivity(db,a,from,to,activityAssignments(db,'a.mentor_id=?',[self]),false,true):null
 }:null;
 return {day:a.day,from,to,mode,items,training_roles,can_plan:!person_id&&!!a.personId&&has(a,'calendar.plan')&&has(a,'calendar.read')};
}

// Authorization is a separate layer over the existing calculation registry.
// Never recompute ratios from a partially visible numerator or denominator.
const scopePermissions=['center.read','analytics.read','metrics.read'];
const scopes=(db,a,k)=>rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(u=>a.read('org.read',u.id)&&allowed(a,k,u.id,unitResource(u.id)));
export function centerOptions(db,a,k){
 must(scopePermissions.includes(k)&&has(a,k),403,'Раздел недоступен');
 const {units,all}=reportScope(db,a,k);
 must(all||units.length,403,'Нет области аналитики');
 return {day:a.day,units,all,default_unit:all?'':units[0].id};
}
const PER_SOURCE={
 training:['training.read','training.detail'],
 twi:['training.read','training.detail','assessment.read','assessment.detail','sop.read_effective'],
 audit:['audit.read','audit.detail'],
 self:['self.read','self.detail'],
 schedule:['calendar.read','calendar.detail'],
 practice:['assessment.read','assessment.detail','training.read','training.detail'],
 skill:['person.read_basic','skill.read','requirement.read','assessment.read','assessment.detail'],
 sop:['sop.read_history'],
 sop_eval:['sop.read_history','sop.evaluation.read'],
 frv:['frv.read'],
 task:['task.read','task.detail','audit.read','audit.detail','assessment.read','assessment.detail','training.read','training.detail','development.read','development.detail'],
 roi:['roi.read','roi.detail','task.read','task.detail','audit.read','audit.detail','assessment.read','assessment.detail','training.read','training.detail','frv.read','frv.read_summary','development.read','development.detail']
};
// Financial details are deliberately site-wide in this QA release. A
// unit-only grant can read the old registry but not amounts or evidence.
export function financialScope(db,a){
 return [...PER_SOURCE.roi,'person.read_basic','self.read','self.detail'].every(k=>site(db,a,k));
}
export function comparisonAllowed(db,a,scope,c){
 if(scope.kind!=='assignment'||!financialScope(db,a))return false;
 const source=recordAccess(db,a,'training',scope.source_id);
 if(!source)return false;
 return [...c.before,...c.after].every(x=>who(a,x.person)&&recordAccess(db,a,'training',x.id)&&(x.assignmentIds||[]).every(id=>recordAccess(db,a,'training',id)));
}
export function financialRecordAllowed(db,a,id){
 if(!financialScope(db,a)||!a.read('roi.read',id))return false;
 const r=find(db,'economic_effect',id);
 if(!r||!who(a,r.owner_id))return false;
 if(r.study_id?!recordAccess(db,a,'frv',r.study_id):!recordAccess(db,a,'task',r.action_id))return false;
 const actual=JSON.parse(r.actual_json||'null');
 if(actual&&(!who(a,actual.reviewer_id)||!actual.actions.every(x=>recordAccess(db,a,'task',x.id))))return false;
 const basis=twiBasis(db,id);
 if(basis&&(!who(a,basis.p.actor_id)||!comparisonAllowed(db,a,basis.p.scope,basis.p.comparison)))return false;
 if(!effectFacts(db,id).every(f=>[f.registered_by,f.verifier_id,f.void_by].filter(Boolean).every(p=>who(a,p))))return false;
 // Period-target reviews may link other work. Do not expose its evidence if
 // it is outside the explicitly resolved task scope.
 for(const e of rows(db,"SELECT payload_json FROM change_event WHERE entity_type='economic_effect' AND entity_id=? AND json_extract(payload_json,'$.command') IN('period_target','period_target_cancel','period_review')",[id])){
  const p=JSON.parse(e.payload_json);if(p.actor_id&&!who(a,p.actor_id)||p.action_id&&!recordAccess(db,a,'task',p.action_id))return false;
 }
 return true;
}
const groupFor=id=>id.startsWith('training_')?'training':id.startsWith('twi_')?'twi':id==='audit_count'?'audit':id==='self_count'?'self':id==='assessment_planned'?'schedule':id.startsWith('practice_')?'practice':id==='skill_coverage'?'skill':id==='sop_review'?'sop':['sop_evaluations','sop_weighted'].includes(id)?'sop_eval':id==='frv_final'?'frv':id.startsWith('actions_')?'task':id.startsWith('effect_')?'roi':null;
function evidenceLink(db,a,e){
 const o=e.options||{};
 if(e.page==='sop_review')return recordAccess(db,a,o.kind,o.id);
 if(e.page==='audit'&&o.mode==='annual')return recordAccess(db,a,'person',o.personId);
 const pair=({twi:['training',o.id],audit:['audit',o.auditId],practical:['assessment',o.assessmentId],self_eval:['self',o.id],calendar:['schedule',o.id],person:['person',o.personId],sop:['sop',o.revisionId],frv:['frv',o.studyId],actions:['task',o.id],roi:['roi',o.id],knowledge_bank:['bank',o.id]})[e.page];
 return pair&&pair[1]?recordAccess(db,a,...pair):null;
}
function evidenceOK(db,a,e){
 if(!evidenceLink(db,a,e))return false;
 if(e.requirementId&&(!a.read('requirement.read',e.requirementId)||!a.read('skill.read',e.skillId)))return false;
 if(e.sourceAssessmentId&&!recordAccess(db,a,'assessment',e.sourceAssessmentId))return false;
 return true;
}
function safeEvidence(db,a,e){
 const link=evidenceLink(db,a,e),revision=e.page==='sop'&&currentSopReviewRow(db,e.options?.revisionId),owner=revision?sopReviewOwner(db,revision,a.day):null;
 return {key:e.key,label:e.label,date:e.date,state:e.state,included:e.included!==false,person:name(a,owner?owner.person_id:e.personId),method:e.method||null,reason:e.reason||null,required_level:e.requiredLevel??null,observed_level:e.observedLevel??null,route:routeOf(link)};
}
function buildProjection(db,a,k,scope){
 const options=centerOptions(db,a,k);
 must(exact(scope,['unit_id','from','to'])&&(scope.unit_id===''||isId(scope.unit_id))&&metricScopeValid({day:a.day,from:scope.from,to:scope.to})&&validDate(scope.from),400,'Неверный период');
 must(scope.unit_id?options.units.some(u=>u.id===scope.unit_id):options.all,403,'Область аналитики недоступна');
 const root=programResource(db),unit=scope.unit_id||root?.units[0],r=unitResource(unit);
 const can=keys=>keys.every(x=>allowed(a,x,unit,r));
 const full=keys=>keys.every(x=>site(db,a,x));
 const p=centerProjection(db,{day:a.day,from:scope.from,to:scope.to,unitId:scope.unit_id},{withEvidence:true,ordinaryTwi:true});
 const training=p.metrics.find(m=>m.id==='training_assigned');
 const cohortOK=can(PER_SOURCE.training)&&training.evidence.every(e=>evidenceOK(db,a,e));
 const permitted=m=>{
  const g=groupFor(m.id);if(!g)return false;
  if(['twi','skill','roi'].includes(g)&&!full(PER_SOURCE[g]))return false;
  if(g==='roi'&&(!financialScope(db,a)||!rows(db,'SELECT id FROM economic_effect WHERE (?=\'\' OR unit_id=?)',[scope.unit_id,scope.unit_id]).every(x=>financialRecordAllowed(db,a,x.id))))return false;
  if(!can(PER_SOURCE[g]))return false;
  if(g==='twi'){
   if(!cohortOK)return false;
   // Cohort members can depend on subsequent practical and qualification
   // facts. They are separately protected, not inferred from a roster.
   for(const e of training.evidence){
    const id=e.options?.id;
    if(!rows(db,"SELECT id FROM assessment_session WHERE assignment_id=? AND state='confirmed'",[id]).every(q=>recordAccess(db,a,'assessment',q.id)))return false;
   }
  }
  return m.evidence.every(e=>evidenceOK(db,a,e));
 };
 const metrics=p.metrics.map(m=>{
  const ok=permitted(m);
  const {evidence,options,scope:unused,...data}=m;
  return {...data,...(m.id==='sop_review'?{definition:'Действующие редакции со сроком пересмотра до текущей даты; в карточке — ответственный за актуализацию.'}:{}),dimensions:ok?m.dimensions:[],value:ok?m.value:null,denominator:ok?m.denominator:null,availability:ok?m.availability:'restricted',evidence:ok?evidence:[]};
 });
 return {options,p,metrics,can,full,scope};
}
// UX-3: visual reports are projections of the existing authorized cohort.
// Evidence keys are rebuilt from live groups on every drill-down.
const insightKey=(prefix,...parts)=>prefix+':'+parts.map(x=>encodeURIComponent(String(x??''))).join(':');
function insightDetail(catalog,id,label,definition,source,evidence,extra={}){
 const row={id,label,definition,rules:definition,basis:'event',source,value:evidence.length,denominator:null,evidence,...extra};
 catalog.set(id,row);
 return {id,count:evidence.length,value:row.value,denominator:row.denominator,...(row.money?{money:row.money}:{})};
}
function monthKeys(from,to){
 const start=Number(from.slice(0,4))*12+Number(from.slice(5,7))-1,end=Number(to.slice(0,4))*12+Number(to.slice(5,7))-1;
 if(end-start>=24)return null;
 return Array.from({length:end-start+1},(_,i)=>{const n=start+i;return String(Math.floor(n/12)).padStart(4,'0')+'-'+String(n%12+1).padStart(2,'0')});
}
export function auditInsightProjection(db,a,b,{exactAuditIds=false}={}){
 const details=new Map(),unavailable=(availability,reason)=>({view:{availability,reason,groups:[]},details});
 const metric=b.metrics.find(x=>x.id==='audit_count');
 if(!metric||metric.availability==='restricted')return unavailable('restricted','Нет полной области чтения источников аудитов.');
 const months=monthKeys(b.scope.from,b.scope.to);if(!months)return unavailable('range','Для графика выберите период не более 24 календарных месяцев. Полный отчёт остаётся доступен.');
 const source=new Map(metric.evidence.map(e=>[e.options?.auditId,e]));
 const registry=auditRegistry(db).filter(r=>source.has(r.id));
 if(source.size!==metric.value||registry.length!==source.size)return unavailable('restricted','Состав исходной выборки не подтверждён.');
 const groups=[];
 for(const versionId of new Set(registry.map(x=>x.version_id))){
  const audits=registry.filter(x=>x.version_id===versionId),method=audits[0].method_code,version=audits[0].version_no;
  const group={version_id:versionId,method,version,availability:'restricted'};groups.push(group);
  // A legacy archive route does not authorize the native response register.
  if(audits.some(x=>recordAccess(db,a,'audit',x.id)?.type!=='audit'))continue;
  const result=summarizeAudits(db,{versionId,from:b.scope.from,to:b.scope.to,unitId:b.scope.unit_id,auditIds:exactAuditIds?new Set(audits.map(x=>x.id)):null});
  const ids=new Set(audits.map(x=>x.id));
  if(result.audits.length!==ids.size||result.audits.some(x=>!ids.has(x.id)))continue;
  const scores=new Map(audits.map(r=>[r.id,{observed:Number(r.observed??0),passed:Number(r.passed??0)}]));
  if([...scores.values()].some(q=>!Number.isSafeInteger(q.observed)||!Number.isSafeInteger(q.passed)||q.observed<0||q.passed<0||q.passed>q.observed))continue;
  const sum=(rs,k)=>rs.reduce((n,r)=>n+scores.get(r.id)[k],0);
  if(sum(audits,'observed')!==result.stats.observed||sum(audits,'passed')!==result.stats.yes)continue;
  const checked=audits.filter(x=>scores.get(x.id).observed>0),byId=new Map(checked.map(r=>[r.id,r]));
  const criteria=new Map(result.criteria.map(q=>[q.id,q]));
  const negative=rows(db,`SELECT r.audit_id,r.criterion_id FROM audit_response r JOIN audit_session a ON a.id=r.audit_id WHERE a.state='final' AND a.version_id=? AND substr(a.observed_at,1,10) BETWEEN ? AND ? AND r.response='no'`,[versionId,b.scope.from,b.scope.to]).filter(q=>byId.has(q.audit_id)&&criteria.has(q.criterion_id));
  const evidenceFor=(rs,criterion=null)=>rs.map(r=>{const q=scores.get(r.id);return {...source.get(r.id),observed:q.observed,passed:q.passed,criterion_id:criterion,reason:(criterion?'Не выполнен критерий: '+criteria.get(criterion).question+' · ':'')+'Соответствуют '+q.passed+' из '+q.observed+' проверенных критериев'}});
  const item=(kind,key,label,rs,definition,extra={},criterion=null)=>insightDetail(details,insightKey('audit_ux',versionId,kind,key),label,definition,'auditRegistry → summarizeAudits',evidenceFor(rs,criterion),extra);
  const monthly=months.map(month=>{
   const rs=checked.filter(r=>r.observed_at.slice(0,7)===month),observed=sum(rs,'observed'),passed=sum(rs,'passed');
   return {month,observed,passed,score:observed?100*passed/observed:null,...item('month',month,'Аудиты L1 · '+month,rs,'Числитель — соответствующие критерии, знаменатель — все фактически проверенные критерии той же версии.',{value:passed,denominator:observed})};
  });
  const forCriterion=id=>[...new Set(negative.filter(q=>q.criterion_id===id).map(q=>q.audit_id))].map(id=>byId.get(id));
  const pareto=result.criteria.map(q=>({criterion_id:q.id,position:q.position,label:q.question,rs:forCriterion(q.id)})).filter(q=>q.rs.length).sort((a,b)=>b.rs.length-a.rs.length||a.position-b.position).slice(0,5).map(q=>({criterion_id:q.criterion_id,label:q.label,position:q.position,total:checked.length,...item('criterion',q.criterion_id,q.label,q.rs,'Число отдельных завершённых аудитов с ответом «Нет» на этот критерий, из '+checked.length+' аудитов с бинарными наблюдениями.',{},q.criterion_id)}));
  const names=new Map([...new Set(checked.map(r=>r.mentor_id))].map(id=>[id,name(a,id)])),readableNames=[...names.values()].every(Boolean);
  const people=readableNames?[...names].sort((a,b)=>a[1].localeCompare(b[1],'ru')||a[0].localeCompare(b[0])).map(([person_id,label])=>({person_id,label,months:months.map(month=>{
   const rs=checked.filter(r=>r.mentor_id===person_id&&r.observed_at.slice(0,7)===month);
   return {month,...item('person_month',person_id+':'+month,label+' · '+month,rs,'Завершённые аудиты с зарегистрированными бинарными наблюдениями, не число проведённых инструктажей.')};
  })})):null;
  // Preserve the approved recurrence definition, at least two DIFFERENT
  // linked instruction facts, same mentor/operation/revision/criterion.
  const repeated=readableNames?result.repeated.slice(0,6).map(x=>{
   const [personId,operationId,revisionId,criterionId]=x.context;
   const rs=forCriterion(criterionId).filter(r=>r.mentor_id===personId&&r.operation_id===operationId&&r.standard_revision_id===revisionId);
   if(!criteria.has(criterionId)||!names.has(personId)||rs.length!==x.negativeReports)return null;
   const label=names.get(personId)+' · '+criteria.get(criterionId).question;
   return {label,person:names.get(personId),criterion:criteria.get(criterionId).question,context:rs[0]?.sop_title||'СОП',fact_count:x.factCount,unlinked:x.unlinked,...item('repeat',x.key,label,rs,'Повтор по одному инструктору, операции, редакции и критерию: '+x.factCount+' разных связанных фактов инструктажа. Отчётов: '+rs.length+'; без точной связи: '+x.unlinked+'.',{},criterionId)};
  }).filter(Boolean):null;
  Object.assign(group,{availability:'available',count:checked.length,total:audits.length,observed:result.stats.observed,passed:result.stats.yes,months:monthly,pareto,people,repeated});
 }
 return {view:{availability:'available',groups},details};
}
const safeMinor=n=>Number.isSafeInteger(n);
function moneyGroup(entries,currency){
 const total={currency,count:entries.length,gross_minor:0,cost_minor:0,net_minor:0,negative_count:0};
 for(const r of entries){if(r.currency!==currency||![r.gross_minor,r.cost_minor,r.amount_minor].every(safeMinor)||r.gross_minor-r.cost_minor!==r.amount_minor)return null;
  total.gross_minor+=r.gross_minor;total.cost_minor+=r.cost_minor;total.net_minor+=r.amount_minor;if(r.amount_minor<0)total.negative_count++;
  if(![total.gross_minor,total.cost_minor,total.net_minor].every(safeMinor))return null;
 }
 return total;
}
function roiInsightProjection(db,a,b,economics=null){
 const details=new Map(),unavailable=()=>({view:null,details:new Map()});
 const permitted=id=>b.metrics.some(m=>m.id===id&&m.availability!=='restricted');
 if(!b.full(PER_SOURCE.roi)||!['effect_facts','effect_pending','effect_drafts'].every(permitted))return unavailable();
 economics=economics||effectOverview(db,{day:a.day,from:b.scope.from,to:b.scope.to,unitId:b.scope.unit_id});
 if(!economics.effects.every(e=>recordAccess(db,a,'roi',e.id)))return unavailable();
 const byMetric=id=>new Map(b.metrics.find(m=>m.id===id).evidence.map(e=>[e.key,e]));
 const confirmedSource=byMetric('effect_facts'),draftSource=byMetric('effect_drafts'),pendingSource=byMetric('effect_pending');
 const facts=economics.facts.filter(f=>f.eligible),drafts=economics.draftRows.filter(f=>f.period_from>=b.scope.from&&f.period_to<=b.scope.to);
 const exactFact=(f,source)=>source.get(f.id)?.options?.id===f.effect.id;
 if(facts.length!==confirmedSource.size||facts.some(f=>!exactFact(f,confirmedSource))||drafts.some(f=>!exactFact(f,draftSource)))return unavailable();
 const factRow=(f,source)=>({...source.get(f.id),currency:f.effect.currency,gross_minor:f.gross_minor,cost_minor:f.recurring_minor+f.investment_minor,amount_minor:factNet(f),reason:'Денежный факт · '+f.period_from+' — '+f.period_to});
 const confirmed=facts.map(f=>factRow(f,confirmedSource)),pending=drafts.map(f=>factRow(f,draftSource));
 const forecast=economics.effects.filter(e=>e.state==='active').map(e=>{
  const input=JSON.parse(e.plan_json),plan=calculateEffect(e.method,input),gross=Math.round(plan.annualBenefit*100),cost=Math.round((input.annualCost+input.investment)*100);
  return {key:e.id,label:e.title,unitId:e.unit_id,personId:e.owner_id,date:e.review_due,state:'Плановый сценарий',included:true,page:'roi',options:{id:e.id},currency:e.currency,gross_minor:gross,cost_minor:cost,amount_minor:gross-cost,reason:'Сценарий первого года, не денежный факт'};
 });
 const pendingIds=new Set(economics.pendingRows.map(e=>e.id));
 if(pendingIds.size!==pendingSource.size||economics.pendingRows.some(e=>pendingSource.get(e.id)?.options?.id!==e.id))return unavailable();
 const calculations=forecast.filter(e=>pendingIds.has(e.key)).map(e=>({...e,state:'Расчёт на проверке',reason:'Текущий плановый сценарий первого года; расчёт требует проверки или повторной проверки. Входит в прогноз, не прибавляется к нему.'}));
 if(calculations.length!==pendingIds.size)return unavailable();
 const groups=(entries,kind,label,definition,keyFn=()=>'',labelFn=()=>label)=>{
  const by=new Map();
  for(const r of entries){const key=JSON.stringify([r.currency,keyFn(r)]);if(!by.has(key))by.set(key,[]);by.get(key).push(r)}
  const out=[],local=new Map();
  for(const [key,rs] of by){
   const [currency,k]=JSON.parse(key),money=moneyGroup(rs,currency),title=labelFn(k);
   if(!money||!title||rs.some(r=>!evidenceOK(db,a,r)))return null;
   out.push({currency,key:k,label:title,...insightDetail(local,insightKey('roi_ux',kind,currency,k),title+' · '+currency,definition,'effectOverview → '+kind,rs,{money})});
  }
  for(const [id,value] of local)details.set(id,value);
  return out.sort((a,b)=>a.currency.localeCompare(b.currency)||a.key.localeCompare(b.key));
 };
 const actual=groups(confirmed,'confirmed','Подтверждённые денежные факты','Действующие независимо подтверждённые факты целиком в выбранном завершённом периоде. Валюты не суммируются.');
 const waiting=groups(pending,'draft','Денежные факты на подтверждении','Черновики денежных фактов целиком в фильтре. Не входят в подтверждённый итог.');
 const planned=groups(forecast,'forecast','Ожидаемый эффект первого года','Текущие действующие годовые сценарии; суммы округлены до сотых долей валюты. Это не прогноз на выбранный закрытый период и не подтверждённая экономия.');
 const pendingCalculations=groups(calculations,'calculation_review','Расчёты на проверке','Подмножество текущих годовых сценариев. Не прибавляется к прогнозу, подтверждённому факту или черновикам денежных фактов.');
 const reconciles=(xs,ys)=>xs!==null&&xs.length===ys.length&&ys.every(v=>xs.some(x=>x.currency===v.currency&&x.money.count===v.count&&x.money.gross_minor===v.gross&&x.money.cost_minor===v.recurring+v.investment&&x.money.net_minor===v.net));
 if(!reconciles(actual,economics.currencies)||!reconciles(waiting,draftCurrencyTotals(economics,b.scope)))return unavailable();
 const timeline=groups(confirmed,'month','Динамика чистого факта','Факты группируются по последнему дню их закрытого периода; не распределяются между месяцами.',r=>r.date.slice(0,7),k=>k);
 const units=groups(confirmed,'unit','Чистый факт по подразделениям','Точные подразделения карточек подтверждённых фактов.',r=>r.unitId,k=>a.read('org.read',k)?.data?.name??null);
 const canonical=economicReport(economics),causes=[];
 for(const v of canonical.causes){
  const targets=economics.targets.filter(t=>!t.cancel&&t.record.state==='active'&&t.shortfall&&t.record.currency===v.currency&&(t.currentReview?t.review.p.cause:'unreviewed')===v.cause);
  if(targets.length!==v.count||targets.reduce((n,t)=>n-t.delta,0)!==v.shortfall)return unavailable();
  const rs=targets.map(t=>({key:t.id,label:t.record.title,unitId:t.record.unit_id,personId:t.record.owner_id,date:t.to,state:t.status,included:true,page:'roi',options:{id:t.record.id,targetId:t.id},reason:v.label+' · период '+t.from+' — '+t.to+' · недостижение '+(-t.delta/100).toLocaleString('ru-RU')+' '+v.currency}));
  if(rs.some(r=>!evidenceOK(db,a,r)))return unavailable();
  causes.push({currency:v.currency,label:v.label,shortfall_minor:v.shortfall,...insightDetail(details,insightKey('roi_ux','cause',v.currency,v.cause),v.label+' · '+v.currency,'Только сопоставимые цели с установленным недостижением; неразобранные причины отдельно.','economicReport → periodTargets',rs)});
 }
 return {view:{confirmed:actual,drafts:waiting,forecast:planned,pending_calculations:pendingCalculations,timeline,units,causes},details};
}
export function centerWorkspace(db,a,k,scope){
 const b=buildProjection(db,a,k,scope),{p,metrics,can,full}=b,available=id=>metrics.some(m=>m.id===id&&m.availability!=='restricted');
 const out={day:a.day,scope,metrics:metrics.map(({evidence,...m})=>m),relations:METRIC_RELATIONS.filter(([from,to])=>metrics.some(m=>m.id===from)&&metrics.some(m=>m.id===to)).map(([from,to,kind])=>({from,to,kind,label:RELATION_LABELS[kind]})),cohortMonths:available('training_assigned')&&available('training_completed')?p.cohortMonths:null,auditMonths:available('audit_count')?p.auditMonths:null,auditGroups:available('audit_count')?p.auditGroups:null,currencies:null,draft_currencies:null,annual:null,attention:[]};
 if(k==='analytics.read'&&isCleanLc9(db))out.audit_insights=auditInsightProjection(db,a,b).view;
 if(k!=='metrics.read'&&can(PER_SOURCE.training)){
  const candidates=activityAssignments(db,scope.unit_id?'o.unit_id=?':'',scope.unit_id?[scope.unit_id]:[]);
  out.training_activity=nativeActivity(db,a,scope.from,scope.to,candidates,true);
 }
 // Monetary totals are shown only when every effect card in the slice is
 // readable under a dedicated site-wide financial and source grant.
 if(full(PER_SOURCE.roi)&&['effect_facts','effect_pending','effect_drafts'].every(available)){
  const economics=effectOverview(db,{day:a.day,from:scope.from,to:scope.to,unitId:scope.unit_id});
  if(economics.effects.every(e=>recordAccess(db,a,'roi',e.id))){
   out.currencies=p.currencies;
   try{out.draft_currencies=draftCurrencyTotals(economics,scope);if(k==='analytics.read'&&isCleanLc9(db))out.roi_insights=roiInsightProjection(db,a,b,economics).view}catch(e){throw new PilotError(422,String(e.message))}
  }
 }
 if(can(['authorization.read','audit.read','audit.detail','person.read_basic'])){
  const year=a.day.slice(0,4),annual=annualCohort(db,a,year,scope.unit_id);
  // A filter selects the cohort, not a subset of its source facts. Fail
  // closed for incomplete rights rather than publishing an understated total.
  if(annual.every(x=>annualReadable(db,a,x)))out.annual=annual.map(x=>annualRow(a,x));
 }
 if(k==='center.read'){
  const attention=scopedAttention(db,a.day,scope.unit_id,centerAttention(db,a.day,{ordinaryTwi:true}),null);
  const ids={sop_overdue:'sop_review',training_overdue:'training_overdue',action_overdue:'actions_overdue',action_verify:'actions_open',audit_planned:'assessment_planned',practical_planned:'assessment_planned',self_planned:'assessment_planned',roi_pending:'effect_pending',roi_overdue:'effect_overdue',roi_drafts:'effect_drafts',roi_targets:'effect_targets',roi_deviations:'effect_deviations'};
  const extra={sop_passport:PER_SOURCE.sop,training_revision:PER_SOURCE.training,bank_stale:['bank.read','bank.detail'],bank_unregistered:['bank.read','bank.detail']};
  for(const x of attention.items){
   let ok=ids[x.id]?available(ids[x.id]):extra[x.id]?can(extra[x.id]):false;
   if(x.id==='annual_l1'){
    if(out.annual!==null){const affected=out.annual.filter(p=>p.remaining>0);if(affected.length)out.attention.push({id:x.id,group:x.group,priority:x.priority,label:x.label,basis:x.basis,advice:x.advice,count:affected.length,records:affected.slice(0,20).map(p=>({key:p.person_id,label:p.person,date:p.year+'-12-31',route:{type:'annual_l1',id:p.person_id,year:p.year,unit_id:scope.unit_id}})),scope:x.scope})}
    continue;
   }
   if(['bank_stale','bank_unregistered'].includes(x.id))ok=full(extra[x.id]);
   if(x.evidenceMismatch)ok=false;
   const records=Array.isArray(x.records)?x.records:[];
   if(x.id!=='bank_unregistered'&&x.count!==records.length)ok=false;
   if(ok&&records.every(e=>evidenceOK(db,a,e)))out.attention.push({id:x.id,group:x.group,priority:x.priority,label:x.label,basis:x.basis,advice:x.advice,count:x.count,records:records.slice(0,20).map(e=>safeEvidence(db,a,e)),scope:x.scope});
  }
 }
 return out;
}
export function metricEvidence(db,a,k,scope,id,offset=0){
 must(Number.isSafeInteger(offset)&&offset>=0,400,'Неверная страница');
 const b=buildProjection(db,a,k,scope);
 if(k==='analytics.read'&&isCleanLc9(db)&&typeof id==='string'&&(id.startsWith('audit_ux:')||id.startsWith('roi_ux:'))){
  const p=id.startsWith('audit_ux:')?auditInsightProjection(db,a,b):roiInsightProjection(db,a,b),m=p.details.get(id);
  must(p.view&&m,404,'Источники показателя недоступны');
  const {evidence,...meta}=m;
  return {...meta,total:evidence.length,offset,items:evidence.slice(offset,offset+50).map(e=>{
   const row=safeEvidence(db,a,e);
   if(row.route?.type==='roi'&&e.options.factId)row.route={...row.route,fact_id:e.options.factId};
   if(row.route?.type==='roi'&&e.options.targetId)row.route={...row.route,target_id:e.options.targetId};
   return {...row,...(Object.hasOwn(e,'observed')?{observed:e.observed,passed:e.passed,criterion_id:e.criterion_id}:{}),...(e.currency&&Object.hasOwn(e,'amount_minor')?{currency:e.currency,gross_minor:e.gross_minor,cost_minor:e.cost_minor,amount_minor:e.amount_minor}:{})};
  })};
 }
 const m=b.metrics.find(x=>x.id===id);
 must(m&&m.availability!=='restricted',404,'Показатель недоступен');
 return {id:m.id,label:m.label,definition:m.definition,rules:m.rules,basis:m.basis,source:m.source,value:m.value,denominator:m.denominator,total:m.evidence.length,offset,items:m.evidence.slice(offset,offset+50).map(e=>safeEvidence(db,a,e))};
}
