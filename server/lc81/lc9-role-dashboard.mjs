// LC9 CLEAN-4C1: native role dashboard, a complete cohort within ONE live
// canonical grant. Read-only projections of existing business facts, never
// a second task, person, document, assessment, or KPI registry.
import {one,rows,isId} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {instructorWorkPeriods} from '../../src/modules/training/instructor-status.js';
import {authorizationValid} from '../../src/modules/training/domain.js';
import {progressFor,lessonSchedule} from '../../src/modules/training/training-facts.js';
import {scheduleDisplayState} from '../../src/modules/training/center-planning.js';
import {metricScopeValid} from '../../src/modules/training/metric-catalog.js';
import {actionStatus} from '../../src/modules/training/audit-domain.js';
import {readAuthorized,canReadPersonCard,canUseTrainingResource,trainingAssignmentResource} from './read-policy.mjs';
import {grantStatus} from './admin-commands.mjs';
import {recordAccess,financialScope,auditInsightProjection,calendarDetail} from './center-commands.mjs';
import {effectFacts,effectRows,factCurrent,factNet,calculateEffect,effectPending} from '../../src/modules/effect/domain.js';
import {auditRegistry} from '../../src/modules/training/audit-analytics.js';
import {PORTAL_EFFECT_CODE,portalEffectBasis} from './lc9-portal-effect-boundary.mjs';
import {taskReviewCanDecide,qualityDetail} from './quality-commands.mjs';
import {taskResultReview} from '../../src/modules/training/task-ownership.js';
import {annualCohort,annualReadable,annualRow} from './lc9-annual-coverage.mjs';
import {currentSopReviewRows,sopReviewOwner} from './sop-review-owner.mjs';
import {approvalPlanItems} from './sop-approval.mjs';
import {PilotError} from '../lc74-store.mjs';
import {createHash} from 'node:crypto';
import {leadershipSpec} from './lc9-leadership-boundary.mjs';
import {leadershipTree,leadershipSections} from './lc9-leadership-dashboard.mjs';
import {leadershipTaskSection} from './lc9-leadership-management.mjs';
import {completedOn} from './training-activity.mjs';
import {matrixDetail} from './matrix-commands.mjs';
import {closedMatrixSnapshot} from '../../src/modules/training/matrix-view.js';
import {periodAnalytics,cohortOutcome} from './lc9-period-analytics.mjs';

const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const profile=(title,instructors=false,stages=[])=>({title,instructors,stages});
const PROFILES=Object.freeze({
 LC81_TWI_INTERNAL_TRAINER:profile('Дашборд внутреннего тренера',true,['twi']),
 LC81_TWI_UNIT_HEAD:profile('Дашборд руководителя подразделения',true),
 LC81_TWI_LINE_MANAGER:profile('Дашборд непосредственного руководителя',true),
 LC81_TWI_TWI_PORTAL_HEAD:profile('Дашборд руководителя портала TWI',true),
 LC81_TWI_CHIEF_ENGINEER:profile('Дашборд главного инженера',false,['engineering']),
 LC81_TWI_SAFETY_HEAD:profile('Дашборд охраны труда',false,['safety']),
 LC81_TWI_DIRECTOR:profile('Дашборд директора предприятия',false,['director','publish'])
});
const STATUS=Object.freeze({gap:'Дефицит',unavailable:'Нет данных',no_assignment:'Нет назначения',no_fact:'Нет факта',overdue:'Просрочено',fact:'Факт зарегистрирован',effective:'Действует',draft:'Черновик',review:'На согласовании',approved:'Утверждён',director_wait:'На утверждении',publication_wait:'Ожидает ввода',planned:'Запланировано',open:'В работе',unconfirmed:'Внешний статус не подтверждён',remaining:'Норма ещё не выполнена',in_progress:'В работе',implemented:'Ожидает проверки',verified:'Проверено',ineffective:'Неэффективно',cancelled:'Отменено'});
const WORK=['no_assignment','no_fact','overdue','fact'];
const unitResource=id=>({data:{},self:null,units:[id],assigned:[]});
const route=(type,id)=>({type,id});
const scopedRoute=x=>x?route(x.type,x.id):null;
const inPeriod=(d,f)=>typeof d==='string'&&d.slice(0,10)>=f.from&&d.slice(0,10)<=f.to;
// A fact, an assignment and a missed deadline are different conditions.
// The date of the current enterprise snapshot is explicit, never browser time.
export function roleWorkStatus({assigned=true,fact=false,due_on=null,closed=false},day){
 if(!assigned)return 'no_assignment';
 if(!closed&&due_on&&due_on<day)return 'overdue';
 return fact?'fact':'no_fact';
}
// A financial extension is a separately effective, explicitly linked grant.
 // Do not union permissions of the selected grant with arbitrary other roles.
 function grantRead(db,c,g,p){
  const security={...c.security,grants:[g]};
  return {day:c.day,personId:c.personId,accountId:c.accountId,permissions:p.permissions,
   read:(k,id)=>readAuthorized(db,security,c.accountId,k,id,c.day),
   scope:(k,id,resource)=>canUseTrainingResource(db,security,c.accountId,k,id,c.day,resource),
   allows:(k,id,resource)=>canUseTrainingResource(db,security,c.accountId,k,id,c.day,resource),
   canCard:id=>canReadPersonCard(db,security,c.accountId,id,c.day)};
 }
 function linkedFinancialRead(db,c,selected){
  const matches=(c.security?.grants||[]).flatMap(g=>{
   const role=one(db,'SELECT code FROM business_role WHERE id=? AND archived=0',[g.role_id]);
   const p=c.security.policies.find(x=>x.role_id===g.role_id&&x.revision===g.policy_revision);
   return role?.code===PORTAL_EFFECT_CODE&&p&&portalEffectBasis(db,g,c.site)?.id===selected.id&&grantStatus(db,g,c.day,c.site)==='effective'?[grantRead(db,c,g,p)]:[];
  });
  return matches.length===1&&financialScope(db,matches[0])?matches[0]:null;
 }
 function liveChoices(db,c){
 if(!isCleanLc9(db)||!c.personId||c.bootstrap)return [];
 const all=[];
 for(const g of c.security?.grants||[]){
  const r=one(db,'SELECT code,name FROM business_role WHERE id=? AND archived=0',[g.role_id]),cfg=r&&Object.hasOwn(PROFILES,r.code)?PROFILES[r.code]:null;
  const p=c.security.policies.find(x=>x.role_id===g.role_id&&x.revision===g.policy_revision);
  const leader=r&&p&&leadershipSpec(r.code)?leadershipTree(db,c,g,p,r):null;
  if(leader){
   const {spec,root,units,subordinateHeads,commercialHeads,shiftHeads,productionMasters}=leader,rootName=units.find(x=>x.id===root)?.name;
   if(!rootName)continue;
   const scope_revision=createHash('sha256').update(JSON.stringify([units,...[...subordinateHeads,...commercialHeads,...shiftHeads].map(x=>[x.link.id,x.link.rev,x.subject.id,x.grant?.id??null]),...productionMasters.map(x=>[x.link.id,x.link.rev,x.subject.id,x.areas.map(g=>[g.id,g.scope.unit_id,g.valid_to])])])).digest('hex');
   all.push({choice:{grant_id:g.id,profile:r.code,role:r.name,title:spec.title,unit_id:root,unit:rootName,units,instructors:false,leadership:true,can_manage:leader.can_manage,branch:spec.branch,scope_revision},leader,g});continue;
  }
  if(!cfg||g.scope?.kind!=='unit_tree'||!p||!['center.read','org.read'].every(k=>p.permissions.includes(k))||grantStatus(db,g,c.day,c.site)!=='effective')continue;
  const a=grantRead(db,c,g,p);
  const root=a.read('org.read',g.scope.unit_id);
  if(!root||!a.scope('center.read',g.scope.unit_id,unitResource(g.scope.unit_id)))continue;
  let units=rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(u=>a.read('org.read',u.id)&&a.scope('center.read',u.id,unitResource(u.id)));
  let scopeRoot=g.scope.unit_id,scopeName=root.data.name;
  if(r.code==='LC81_TWI_CHIEF_ENGINEER'){
   const employment=rows(db,"SELECT unit_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[c.personId,c.day,c.day]);
   if(employment.length!==1||employment[0].unit_id===c.site)continue;
   scopeRoot=employment[0].unit_id;
   const service=units.find(u=>u.id===scopeRoot);if(!service)continue;
   scopeName=service.name;
   const parents=new Map(rows(db,'SELECT id,parent_id FROM org_unit WHERE archived=0').map(u=>[u.id,u.parent_id]));
   const contains=id=>{const seen=new Set();while(id&&!seen.has(id)){if(id===scopeRoot)return true;seen.add(id);id=parents.get(id)}return false};
   const descendants=units.filter(u=>u.id!==scopeRoot&&contains(u.id));
   // The service container itself is not a department; a leaf appointment
   // remains a legitimate scope. Keep direct operations at a service root
   // only when there really are such operations, never an empty parent row.
   units=descendants.length&&!one(db,'SELECT id FROM operation WHERE unit_id=? AND archived=0 LIMIT 1',[scopeRoot])?descendants:units.filter(u=>contains(u.id));
  }
  const choice={grant_id:g.id,profile:r.code,role:r.name,title:cfg.title,unit_id:scopeRoot,unit:scopeName,units,instructors:cfg.instructors,analytics:p.permissions.includes('analytics.read')};
  all.push({choice,cfg,a,g});
 }
 return all.sort((x,y)=>x.choice.title.localeCompare(y.choice.title,'ru')||x.choice.unit.localeCompare(y.choice.unit,'ru')||x.g.id.localeCompare(y.g.id));
}
export function roleDashboardOptions(db,c){return {day:c.day,choices:liveChoices(db,c).map(x=>x.choice)}}
 // The cabinet choice is already the intersection of exact live grant and
 // service scope. Use it for every count, filter and evidence, not just
 // for the periodic series. The service container label remains available.
 export function roleAnalyticsScope(db,c,choice,unitId=''){
  if(!choice)return null;
  const root=unitId||choice.unit_id,rootUnit=unitId?choice.units.find(u=>u.id===unitId):{id:root,name:choice.unit};
  if(!rootUnit)return null;
  const units=unitId?choice.units.filter(u=>u.id===unitId):choice.units;
  return {root_id:root,label:rootUnit.name,unit_ids:units.map(u=>u.id),units};
 }
 function rolePeriodModel(db,c,b){
  const scope=roleAnalyticsScope(db,c,b.choice,b.scope.unit_id);
  const planFact=[{key:'plan',label:'План по дате',field:'plan_on'},{key:'fact',label:'Факт проведения',field:'fact_on'}];
  const specs=[];
  const add=(id,title,basis,metrics)=>{const s=b.sections.find(x=>x.id===id);if(s)specs.push({id,title,basis,metrics,items:s.items,comparable:!['sop','sop_review_dates','sop_activity'].includes(id)})};
  // The due-date cohort is independent from event-date volume. Do not
  // count not-yet-due rows or a fact recorded after the snapshot.
  const dueMetrics=[['on_time','В срок'],['late','С опозданием'],['no_fact','Не проведено']].map(([key,label])=>({key,label,field:'plan_on',test:r=>cohortOutcome(r,b.day)===key}));
  const cohort=(id,items,title)=>specs.push({id,title,basis:'Одна когорта по текущей плановой дате. Только наступившие сроки. Факт по дате регистрации проведения; отложенные сроки и отменённые назначения не входят. Это не снимок исходного плана.',metrics:dueMetrics,items,comparable:false});
  if(b.choice.leadership){
   for(const s of b.sections.filter(x=>x.measures)){
    const title=s.cohort.kind==='shift'?s.cohort.label+' · '+s.cohort.unit:s.cohort.label;
    specs.push({id:s.id,title,basis:'Отдельная подтверждённая смена или область. Дата плана — занятие либо срок обучения, дата факта — зарегистрированное проведение. Не исторический снимок плана.',metrics:planFact,items:s.items,comparable:true});
    cohort('training_due:'+s.id,s.items,title+' · сроки');
   }
  }else{
   add('training','Обучение: план и проведение','Текущая плановая дата занятия или срок обучения; факт по дате завершения вводной части. Факт может относиться к назначению другого месяца.',planFact);
   const training=b.sections.find(s=>s.id==='training');if(training)cohort('training_due',training.items,'Выполнение назначений по срокам');
   add('audit','Назначенные аудиты L1','Только планы по доступным назначениям обучения и принятый факт по дате наблюдения; это не весь реестр аудитов.',[{key:'plan',label:'Назначено',field:'plan_on'},{key:'fact',label:'Принятый аудит',field:'fact_on'}]);
   add('sop_activity','Новые редакции СОП','Зарегистрированные события создания редакции, не её согласование или ввод.',[{key:'fact',label:'Создано',field:'date',state:'fact'}]);
   add('audit_completed_period','Завершённые аудиты первого уровня','Зарегистрированные наблюдения в точном ролевом срезе. Оценки по разным версиям — отдельно.',[{key:'fact',label:'Завершено аудитов',field:'date'}]);
   add('sop','Действующие СОП по дате ввода','Распределение только действующих на дату среза редакций по дате ввода. Прежние редакции и полная историческая динамика не включены.',[{key:'fact',label:'Действующие редакции',field:'published_on'}]);
   add('sop_review_dates','Сроки пересмотра СОП','Текущие сроки актуализации действующих редакций в выбранном периоде; не факт выполнения пересмотра.',[{key:'plan',label:'Срок пересмотра',field:'date'}]);
  }
  return periodAnalytics(specs,scope,b.scope);
 }
const sec=(id,title,basis,items,states=WORK)=>({id,title,basis,items,states});
const chartSections=new Set(['shift_matrix_summary','shift_coverage','sop','training','audit','practical','tasks','shift_training','production_area_training','production_area_sop','leadership_tasks','director_approvals','director_publications','sop_review_dates','training_plan_cut','training_plan_fact','training_plan_future','audit_plan_cut','audit_plan_fact','audit_plan_future']);
// Monetary facts stay in minor units until formatting. Never add currencies.
 function moneyGroups(items){
  const groups=new Map();
  for(const x of items){const v=groups.get(x.currency)||{currency:x.currency,count:0,negative_count:0,net_minor:0,gross_minor:0,cost_minor:0};v.count++;if(x.amount_minor<0)v.negative_count++;
   v.net_minor+=x.amount_minor;v.gross_minor+=x.gross_minor;v.cost_minor+=x.cost_minor;
   if(![v.net_minor,v.gross_minor,v.cost_minor].every(Number.isSafeInteger))return null;
   groups.set(x.currency,v);
  }
  return [...groups.values()].sort((a,b)=>a.currency.localeCompare(b.currency));
 }
 const statusLabel=(s,k)=>s.id.startsWith('shift_matrix')?({no_assignment:'Нет цели',no_fact:'Нет сопоставимого факта',gap:'Есть дефицит',fact:'Цель достигнута',not_applicable:'Н/П',conflict:'Конфликт применимости'}[k]||STATUS[k]):s.id.startsWith('shift_coverage')?({no_fact:'Не все основания подтверждены',gap:'Недостаточно подтверждённых оснований',fact:'Минимум подтверждён'}[k]||STATUS[k]):s.id==='trainer_audit_watch'?({no_fact:'Аудитов ещё не было',fact:'Завершённый аудит'}[k]||STATUS[k]):STATUS[k];
 const counts=(s,items)=>s.states.map(k=>({key:k,label:statusLabel(s,k),count:items===null?null:items.filter(x=>x.status===k).length}));
function summarize(s,b){
 const summary={id:s.id,title:s.title,basis:s.basis,availability:s.items===null?'restricted':'available',total:s.items===null?null:s.items.length,statuses:counts(s,s.items)};
 if(s.items!==null&&(['instructors','director_approvals','director_publications','trainer_audit_watch'].includes(s.id)||s.id.startsWith('priority_')))summary.preview=s.items.slice(0,4).map(x=>({...x,status_label:statusLabel(s,x.status)}));
 if(s.id==='instructors')summary.history_gaps=Object.fromEntries(['training','submission'].map(k=>{
  const rows=s.items,history=b.sections.find(x=>x.id==='instructor_'+(k==='training'?'training':'submission')+'_history');
  const gaps=rows===null||history?.items==null?null:rows.filter(r=>r['last_'+k].availability==='available'&&r['last_'+k].date===null).length;
  return [k,gaps];
 }));
 if(s.id==='roi_confirmed'){
  const ids=['roi_pending_calculation','roi_pending_facts','roi_negative_facts'];
  summary.review_counts=Object.fromEntries(ids.map(id=>[id,b.sections.find(x=>x.id===id)?.items?.length??null]));
  summary.review_amounts=Object.fromEntries(ids.map(id=>{const items=b.sections.find(x=>x.id===id)?.items;return [id,items==null||items.some(x=>![x.amount_minor,x.gross_minor,x.cost_minor].every(Number.isSafeInteger))?null:moneyGroups(items)]}));
 }
 if(s.matrix_summary)summary.matrix_rows=s.items?.slice(0,8).map(({key,unit,month,targets,met,gaps,unconfirmed})=>({key,unit,month,targets,met,gaps,unconfirmed}))??null;
 if(s.money)summary.money=s.items===null?null:moneyGroups(s.items);
 if(s.quality)summary.quality=s.items===null?null:s.items.reduce((v,r)=>({passed:v.passed+r.passed,observed:v.observed+r.observed}),{passed:0,observed:0});
 if(!chartSections.has(s.id))return summary;
 const units=new Map(b.choice.units.filter(u=>!b.scope.unit_id||b.scope.unit_id===u.id).map(u=>[u.id,u.name]));
 // A partial/unattributed cohort is not a zero or an invented unit.
 const breakdown=s.items===null||s.items.some(x=>!units.has(x.unit_id))?null:[...units].flatMap(([id,name])=>{
  const items=s.items.filter(x=>x.unit_id===id);
  return items.length?[{id,name,total:items.length,statuses:counts(s,items)}]:[];
 });
 return {...summary,unit_breakdown:breakdown};
}
// Narrow leadership read model; only the currently authorized choice units.
function trainerWatch(db,c,choice,f,a=null){
 const units=new Map(choice.units.filter(x=>!f.unit_id||f.unit_id===x.id).map(x=>[x.id,x.name]));
 const ancestors=new Map(rows(db,'SELECT id,parent_id FROM org_unit WHERE archived=0').map(x=>[x.id,x.parent_id]));
 const contains=(root,id)=>{const seen=new Set();while(id&&!seen.has(id)){if(id===root)return true;seen.add(id);id=ancestors.get(id)}return false};
 const operationUnits=new Set(rows(db,'SELECT DISTINCT unit_id FROM operation WHERE archived=0').filter(x=>units.has(x.unit_id)).map(x=>x.unit_id));
 const roster=new Map();
 for(const r of rows(db,"SELECT r.id,r.person_id,p.display_name FROM role_assignment r JOIN business_role b ON b.id=r.role_id JOIN person p ON p.id=r.person_id WHERE p.archived=0 AND b.code='LC81_TWI_INTERNAL_TRAINER' AND b.archived=0 AND r.valid_from<=? AND (r.valid_to IS NULL OR r.valid_to>=?)",[c.day,c.day])){
  const grants=rows(db,"SELECT g.* FROM lc81_grant g JOIN lc81_account ac ON ac.id=g.account_id WHERE ac.person_id=? AND g.assignment_id=? AND g.state='active'",[r.person_id,r.id]).map(g=>({...g,scope:JSON.parse(g.scope_json)})).filter(g=>g.scope.kind==='unit_tree'&&grantStatus(db,g,c.day,c.site)==='effective');
  for(const grant of grants){const root=grant.scope.unit_id,covered=[...units.keys()].filter(id=>contains(root,id)&&operationUnits.has(id));
   if(!covered.length&&units.has(root))covered.push(root);
   for(const id of covered){const key=r.person_id+':'+id;if(!roster.has(key))roster.set(key,{key,person_id:r.person_id,person:r.display_name,unit_id:id,unit:units.get(id)})}
  }
 }
 const latest=new Map();
 for(const q of auditRegistry(db).filter(x=>x.state==='final'&&!x.legacy_context_json&&['TWI_L1_RC1','TWI_L1_APP13'].includes(x.method_code)&&x.observed_at.slice(0,10)<=c.day)){
  const key=q.auditor_id+':'+q.unit_id;if(!roster.has(key))continue;
  const prev=latest.get(key);if(!prev||q.observed_at>prev.observed_at||q.observed_at===prev.observed_at&&q.id<prev.id)latest.set(key,q);
 }
 const watch=[...roster.values()].map(r=>{const last=latest.get(r.key),date=last?.observed_at.slice(0,10)??null,v=last&&a?recordAccess(db,a,'audit',last.id):null;
  return {...r,label:r.person,date,status:last?'fact':'no_fact',detail:last?'Последний завершённый L1 · '+Math.round((Date.parse(c.day)-Date.parse(date))/86400000)+' дн. назад':'Аудитов ещё не было; это не просрочка.',route:v?.type==='audit'?scopedRoute(v):null};
 }).sort((x,y)=>(x.date||'').localeCompare(y.date||'')||x.label.localeCompare(y.label,'ru')||x.unit.localeCompare(y.unit,'ru'));
 return sec('trainer_audit_watch','Внутренние тренеры · давность аудитов L1','Только закреплённые области выбранной роли и дата последнего завершённого L1. Карточка открывается лишь при отдельном праве чтения.',watch,['no_fact','fact']);
}
function build(db,c,f,analysis=false){
 const list=liveChoices(db,c);
 must(list.length,403,'Ролевой дашборд недоступен');
 must(exact(f,['grant_id','unit_id','from','to'])&&isId(f.grant_id)&&(f.unit_id===''||isId(f.unit_id))&&typeof f.from==='string'&&f.from&&metricScopeValid({...f,day:c.day}),400,'Неверная область или период ролевого дашборда');
 const found=list.find(x=>x.g.id===f.grant_id);
 must(found,404,'Рабочая роль недоступна');
 const {choice,cfg,a,g}=found;
 must(!f.unit_id||choice.units.some(x=>x.id===f.unit_id),403,'Подразделение вне выбранной рабочей роли');
 if(found.leader)return {day:c.day,choice,scope:f,sections:[...leadershipSections(db,c,found.leader,f),...(found.leader.can_manage?[leadershipTaskSection(db,c,found.leader,f)]:[]),trainerWatch(db,c,choice,f)]};
 const units=new Map(choice.units.filter(x=>!f.unit_id||x.id===f.unit_id).map(x=>[x.id,x.name])),unit=id=>units.get(id)??null;
 const rights=(...ks)=>ks.every(k=>a.permissions.includes(k)&&[...units.keys()].every(id=>a.scope(k,id,unitResource(id))));
 const person=id=>a.read('person.read_directory',id)?.data||a.read('person.read_basic',id)?.data||null;
 const card=id=>a.canCard(id)?route('person',id):null;
 const ops=rows(db,'SELECT id,unit_id,code,name FROM operation WHERE archived=0 ORDER BY name,id').filter(o=>units.has(o.unit_id));
 const opMap=new Map(ops.map(o=>[o.id,o])),opsOK=rights('operation.read')&&ops.every(o=>a.read('operation.read',o.id));
 const sections=[];
 const labelFor=(t,op)=>[person(t.trainee_id)?.display_name,op?.name].filter(Boolean).join(' · ');
 const relevant=t=>t.state!=='cancelled'&&(t.state!=='completed'||inPeriod(t.assigned_on,f)||inPeriod(t.due_on,f)||analysis&&inPeriod(lessonSchedule(db,t)?.date,f)||one(db,"SELECT id FROM training_session WHERE assignment_id=? AND substr(held_at,1,10) BETWEEN ? AND ? LIMIT 1",[t.id,f.from,f.to]));
 const candidates=opsOK&&rights('training.read','training.detail')?rows(db,"SELECT * FROM training_assignment WHERE source_sha256 IS NOT NULL AND state<>'cancelled' ORDER BY due_on,id").filter(t=>opMap.has(t.operation_id)&&relevant(t)):null;
 let training=null;
 if(candidates){
  training=[];
  for(const t of candidates){
   const op=opMap.get(t.operation_id),pr=progressFor(db,t),lesson=lessonSchedule(db,t);
   const v=recordAccess(db,a,'training',t.id),learner=person(t.trainee_id),teacher=person(t.mentor_id);
   if(!v||!learner||!teacher||!pr.facts.every(q=>a.scope('training.detail',t.id,trainingAssignmentResource(db,t.id,a.day,[q.witness_id].filter(Boolean),q.held_at.slice(0,10))))){training=null;break}
   const closed=t.state==='completed',due=lesson?.pending&&lesson.date<t.due_on?lesson.date:t.due_on;
   const held_on=pr.intro?completedOn(pr,pr.stages.filter(q=>!['support','followup'].includes(q.phase))):null;
   training.push({key:t.id,label:labelFor(t,op),unit_id:op.unit_id,unit:unit(op.unit_id),date:due,person_id:t.mentor_id,person:teacher.display_name,deadline_open:!closed,plan_on:lesson?.date||t.due_on,fact_on:held_on,plan_closed:closed||!!held_on,has_fact:pr.intro,status:roleWorkStatus({fact:pr.intro,due_on:due,closed},a.day),
    detail:(closed?'Обучение завершено':!t.approval_json?'Ожидает согласования':pr.intro?'Вводная часть проведена':'Вводная часть не завершена')+' · этапов '+pr.completed+'/'+pr.stages.length,route:scopedRoute(v)});
  }
 }
 if(cfg.instructors){
  let roster=rights('person.read_directory','role_assignment.read')?[]:null;
  if(roster){
   const cohort=instructorWorkPeriods(db,a.day,a.day).filter(x=>x.periods.some(p=>units.has(p.unit_id)));
   for(const p of cohort){
    const who=person(p.personId),emp=p.periods.filter(x=>units.has(x.unit_id)),roleRows=rows(db,"SELECT r.id FROM role_assignment r JOIN business_role b ON b.id=r.role_id WHERE r.person_id=? AND b.archived=0 AND r.valid_from<=? AND (r.valid_to IS NULL OR r.valid_to>=?)",[p.personId,a.day,a.day]);
    if(!who||new Set(emp.map(x=>x.unit_id)).size!==1||!roleRows.length||!roleRows.every(x=>a.read('role_assignment.read',x.id))){roster=null;break}
    roster.push({id:p.personId,name:who.display_name,unit_id:emp[0].unit_id});
   }
  }
  let authored=roster&&opsOK&&rights('sop.read_history')?[]:null;
  if(authored){
   // Author of a revision is the actor of its registered create/revise event,
   // not its approver, editor, publication signer, or review owner.
   const byId=new Map(roster.map(x=>[x.id,x]));
   const records=rows(db,"SELECT DISTINCT r.id,r.created_at,r.state,d.operation_id,ac.person_id FROM lc81_audit la JOIN lc81_account ac ON ac.id=la.actor_account_id JOIN document_revision r ON r.id=la.target_id JOIN document d ON d.id=r.document_id WHERE la.action IN('sop.create','sop.revise') AND d.kind='sop' AND substr(r.created_at,1,10) BETWEEN ? AND ? ORDER BY r.created_at,r.id",[f.from,f.to]).filter(x=>opMap.has(x.operation_id)&&byId.has(x.person_id));
   for(const x of records){
    const v=a.read('sop.read_history',x.id),p=byId.get(x.person_id),op=opMap.get(x.operation_id);
    if(!v){authored=null;break}
    authored.push({key:x.id,label:v.data.code+' · '+v.data.title,person:p.name,person_id:p.id,unit_id:op.unit_id,unit:unit(op.unit_id),date:x.created_at.slice(0,10),status:'fact',detail:'Редакция '+v.data.version_no+' · '+(STATUS[x.state]||x.state),route:route('sop',x.id)});
   }
   if(authored)for(const p of roster)if(!authored.some(x=>x.person_id===p.id))authored.push({key:'sop:'+p.id,label:p.name,person:p.name,person_id:p.id,unit_id:p.unit_id,unit:unit(p.unit_id),date:null,status:'no_fact',detail:'Нет зарегистрированных новых редакций в выбранном периоде. Это не отсутствие задания и не просрочка.',route:card(p.id)});
  }
  // Read the same registered introductory completion as trainingActivity. The
  // history is not restricted to the display month and cannot borrow another
  // grant. Missing history and an inaccessible history are distinct.
  let lessonHistory=roster&&opsOK&&rights('training.read','training.detail')?[]:null;
  if(lessonHistory){
   const people=new Map(roster.map(p=>[p.id,p]));
   for(const t of rows(db,"SELECT * FROM training_assignment WHERE source_sha256 IS NOT NULL AND state<>'cancelled' ORDER BY id").filter(t=>opMap.has(t.operation_id)&&people.has(t.mentor_id))){
    const pr=progressFor(db,t),held_on=pr.intro?completedOn(pr,pr.stages.filter(q=>!['support','followup'].includes(q.phase))):null;
    if(!held_on||held_on>a.day)continue;
    const v=recordAccess(db,a,'training',t.id),learner=person(t.trainee_id),p=people.get(t.mentor_id),op=opMap.get(t.operation_id);
    if(!v||!learner||!pr.facts.every(q=>a.scope('training.detail',t.id,trainingAssignmentResource(db,t.id,a.day,[q.witness_id].filter(Boolean),q.held_at.slice(0,10))))){lessonHistory=null;break}
    lessonHistory.push({key:t.id,label:labelFor(t,op),person:p.name,person_id:p.id,unit_id:op.unit_id,unit:unit(op.unit_id),date:held_on,status:'fact',detail:'Зарегистрированное проведение вводной части JI',route:scopedRoute(v)});
   }
  }
  let submissionHistory=roster&&opsOK&&rights('sop.read_history')?[]:null;
  if(submissionHistory&&one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc83_sop_round'")){
   const people=new Map(roster.map(p=>[p.id,p]));
   const rounds=rows(db,"SELECT rr.id,rr.revision_id,rr.round_no,rr.submitted_person_id,rr.submitted_at,d.operation_id FROM lc83_sop_round rr JOIN document_revision r ON r.id=rr.revision_id JOIN document d ON d.id=r.document_id WHERE d.kind='sop' AND d.archived=0 ORDER BY rr.submitted_at DESC,rr.id").filter(r=>opMap.has(r.operation_id)&&people.has(r.submitted_person_id));
   for(const r of rounds){
    const stamp=Date.parse(r.submitted_at),day=Number.isFinite(stamp)?new Date(stamp+(c.offsetMinutes??0)*60000).toISOString().slice(0,10):null;
    if(!day||day>a.day)continue;
    const v=a.read('sop.read_history',r.revision_id),p=people.get(r.submitted_person_id),op=opMap.get(r.operation_id);
    if(!v){submissionHistory=null;break}
    submissionHistory.push({key:r.id,label:v.data.code+' · '+v.data.title,person:p.name,person_id:p.id,unit_id:op.unit_id,unit:unit(op.unit_id),date:day,status:'fact',detail:'Фактическая передача на согласование · редакция '+v.data.version_no+' · раунд '+r.round_no,route:route('sop',r.revision_id)});
   }
  }
  const recent=(history,p)=>{
   if(history===null)return {availability:'restricted'};
   const last=history.filter(x=>x.person_id===p.id).sort((a,b)=>b.date.localeCompare(a.date)||a.key.localeCompare(b.key))[0];
   return {availability:'available',date:last?.date??null,key:last?.key??null,days:last?Math.round((Date.parse(a.day)-Date.parse(last.date))/86400000):null};
  };
  if(lessonHistory)lessonHistory.sort((a,b)=>b.date.localeCompare(a.date)||a.key.localeCompare(b.key));
  if(submissionHistory)submissionHistory.sort((a,b)=>b.date.localeCompare(a.date)||a.key.localeCompare(b.key));
  const instructors=roster?roster.map(p=>{
   const list=training===null?null:training.filter(x=>x.person_id===p.id),status=list===null?'unavailable':!list.length?'no_assignment':list.some(x=>x.status==='overdue')?'overdue':list.some(x=>x.status==='no_fact')?'no_fact':'fact';
   let auth=null;
   if(opsOK&&rights('authorization.read')){
    const q=rows(db,'SELECT id,operation_id FROM mentor_authorization WHERE person_id=?',[p.id]).filter(x=>opMap.has(x.operation_id));
    if(q.every(x=>a.read('authorization.read',x.id)))auth=q.filter(x=>authorizationValid(db,x.id,a.day)).length;
   }
   const sopCount=authored===null?null:authored.filter(x=>x.person_id===p.id&&x.status==='fact').length;
   return {key:p.id,label:p.name,person:p.name,person_id:p.id,unit_id:p.unit_id,unit:unit(p.unit_id),date:null,status,detail:(list===null?'Нет доступных данных о назначениях':'Назначений: '+list.length+' · вводная часть проведена: '+list.filter(x=>x.has_fact).length+' · просрочено: '+list.filter(x=>x.status==='overdue').length)+' · действующих полномочий по операциям: '+(auth??'недоступно')+' · новых редакций СОП за период: '+(sopCount??'недоступно'),
    assignments:list?.length??null,facts:list===null?null:list.filter(x=>x.has_fact).length,missing:list===null?null:list.filter(x=>x.status==='no_fact').length,late:list===null?null:list.filter(x=>x.status==='overdue').length,sop_count:sopCount,last_training:recent(lessonHistory,p),last_submission:recent(submissionHistory,p),route:card(p.id)};
  }).sort((a,b)=>Number(b.late>0)-Number(a.late>0)||(['last_training','last_submission'].filter(k=>b[k].availability==='available'&&b[k].date===null).length-['last_training','last_submission'].filter(k=>a[k].availability==='available'&&a[k].date===null).length)||Math.max(b.last_training.days??-1,b.last_submission.days??-1)-Math.max(a.last_training.days??-1,a.last_submission.days??-1)||a.label.localeCompare(b.label,'ru')):null;
  sections.push({...sec('instructor_training_history','Проведённые занятия инструктора','Зарегистрированный факт проведения, вся доступная история до даты среза.',lessonHistory,['fact']),auxiliary:true});
  sections.push({...sec('instructor_submission_history','Передача СОП на согласование','Фактический отправитель раунда, вся доступная история до даты среза.',submissionHistory,['fact']),auxiliary:true});
  for(const [kind,h,label] of [['training',lessonHistory,'Инструкторы без факта проведения занятия'],['submission',submissionHistory,'Инструкторы без факта передачи СОП']]){
   const gap=instructors===null||h===null?null:instructors.filter(r=>r['last_'+kind].availability==='available'&&r['last_'+kind].date===null);
   sections.push({...sec('instructor_gap_'+kind,label,'Вся разрешённая история до даты среза; отсутствие зарегистрированного факта не означает просрочку.',gap,WORK),auxiliary:true});
  }
  sections.push(sec('instructors',choice.profile==='LC81_TWI_INTERNAL_TRAINER'?'Мои инструкторы':'Инструкторы подразделений','Действующие роли и кадровые назначения на сегодня; приоритет: просрочка, нет факта, нет назначения, факт. Только выбранные подразделения. Недоступные назначения не считаются отсутствующими.',instructors,training===null?[...WORK,'unavailable']:WORK));
  sections.push(sec('training','Обучение по СОП','Все открытые обучения плюс завершённые с назначением, сроком или фактом в выбранном периоде. Факт — завершённая вводная часть JI; срок — занятия или всего обучения.',training,['no_fact','overdue','fact']));
  for(const [id,title,sourceType,kind,factType,factColumn,required] of [
   ['practical','Практическая оценка','practical_assignment','assessment','assessment','completed_assessment_id',['assessment.read','assessment.detail']],
   ['audit','Аудит первого уровня','training_assignment','audit','audit','completed_audit_id',['audit.read','audit.detail']]
  ]){
   let items=training&&rights('calendar.read','calendar.detail',...required)?[]:null;
   if(items)for(const t of candidates){
    const source=training.find(x=>x.key===t.id),plans=rows(db,'SELECT * FROM schedule_event WHERE kind=? AND source_type=? AND source_id=? ORDER BY due_on,id',[kind,sourceType,t.id]).filter(s=>!['cancelled','replanned'].includes(scheduleDisplayState(db,s)));
    if(!plans.length){items.push({...source,key:id+':'+t.id,date:null,deadline_open:false,plan_on:null,fact_on:null,plan_closed:false,status:'no_assignment',detail:'Нет действующего назначения оценки / аудита. Источник — обучение.',route:source.route});continue}
    for(const s of plans){
     const v=recordAccess(db,a,'schedule',s.id),state=scheduleDisplayState(db,s);
     const fact=state==='done'&&s[factColumn]?recordAccess(db,a,factType,s[factColumn]):null;
     if(!v||state==='done'&&!fact){items=null;break}
     const factOn=id==='audit'&&fact?a.read('audit.read',s[factColumn])?.data?.observed_at?.slice(0,10)??null:null;
     items.push({...source,key:s.id,date:s.due_on,deadline_open:state!=='done',plan_on:s.due_on,fact_on:factOn,plan_closed:state==='done',status:roleWorkStatus({fact:!!fact,due_on:s.due_on,closed:state==='done'},a.day),
      detail:state==='needs_replan'?'Факт аннулирован · требуется перепланирование':fact?'Принятый сервером результат':s.due_on<a.day?'Срок прошёл, принятого результата нет':'Назначение открыто, принятого результата нет',route:scopedRoute(fact||v),plan_route:scopedRoute(v)});
    }
    if(!items)break;
   }
   sections.push(sec(id,title,'По тем же назначениям обучения: нет плана, открытый план без принятого результата, просроченный план, принятый факт. Отменённые планы не считаются назначениями.',items));
  }
  sections.push(sec('sop_activity','Разработка СОП инструкторами','Точные события создания / новой редакции за период. Отсутствие такой записи не означает невыполненное задание.',authored,['no_fact','fact']));
  const year=a.day.slice(0,4);
  const annual=rights('authorization.read','audit.read','audit.detail','person.read_basic')?annualCohort(db,a,year).filter(x=>x.periods.some(p=>units.has(p.unit_id))):null;
  const annualItems=annual&&annual.every(x=>annualReadable(db,a,x))?annual.map(g=>{
   const y=annualRow(a,g);
   return {key:y.person_id,label:y.person,person:y.person,person_id:y.person_id,unit_id:null,unit:null,date:year+'-12-31',status:y.required===null?'unconfirmed':y.remaining===0?'fact':y.actual>0?'remaining':'no_fact',
    detail:y.required===null?y.status:'Норма '+y.required+' · зачтено '+y.actual+' · осталось '+y.remaining,route:{type:'annual_l1',id:y.person_id,year,unit_id:f.unit_id}};
  }):null;
  sections.push(sec('annual','Годовой контроль L1','Текущий календарный год, независимо от выбранного периода. Только полная доступная история по сотруднику, без частичного знаменателя.',annualItems,['unconfirmed','no_fact','remaining','fact']));
 }
 if(analysis&&a.permissions.includes('matrix.read')&&a.permissions.includes('matrix.detail')&&one(db,"SELECT 1 FROM sqlite_master WHERE name='lc9_matrix_period' AND type='table'")){
  const current=[],archive=[];
  const selected=rows(db,`SELECT p.month,m.id,m.title,m.state,m.target_on,m.unit_id
   FROM lc9_matrix_period p JOIN competency_matrix m ON m.id=p.matrix_id
   WHERE p.unit_id=m.unit_id AND ((p.month=? AND m.state='active') OR (m.state='retired' AND m.target_on BETWEEN ? AND ?))
   ORDER BY p.month DESC,m.unit_id,m.id`,[a.day.slice(0,7),f.from,f.to]).filter(m=>units.has(m.unit_id));
  for(const m of selected){
   // Use only the published period pointer and an authoritative snapshot.
   // Legacy retired sheets and intermediate versions are not history.
   if(m.state==='retired'&&closedMatrixSnapshot(db,m.id)?.closed_on!==m.target_on)continue;
   if(!a.read('matrix.read',m.id))continue;
   let sheet;
   try{sheet=matrixDetail(db,a,m.id)}catch(error){if([403,404].includes(error.status))continue;throw error}
   const applicable=sheet.cells.flat().filter(x=>x.target_level!==null&&!['exclude','conflict'].includes(x.applicability));
   const gaps=applicable.filter(x=>x.actual!==null&&x.actual<x.target_level).length,unconfirmed=applicable.filter(x=>x.actual===null).length;
   const targets=applicable.length,met=targets-gaps-unconfirmed;
   const hasBasis=targets>0;
   (m.state==='active'?current:archive).push({key:m.id,label:m.title,month:m.month,unit_id:m.unit_id,unit:unit(m.unit_id),date:sheet.snapshot?.closed_on??a.day,targets,met,gaps,unconfirmed,
    status:!hasBasis?'no_assignment':gaps?'gap':unconfirmed?'no_fact':'fact',
    detail:'Цели: '+targets+' · достигнуто: '+met+' · ниже цели: '+gaps+' · без оценки: '+unconfirmed,
    route:route('matrix',m.id)});
  }
  for(const [id,title,basis,items] of [
   ['skills_matrix_current','Дефицит компетенций на дату среза','Только действующие утверждённые листы месяца, доступные выбранной роли. Это не история периода.',current],
   ['skills_matrix_closed','Компетенции по закрытым месяцам','Только доступные неизменяемые срезы на конец месяца. Неприменимые и конфликтные ячейки исключены; отсутствие оценки не равно нулю. Состав и цели по месяцам могут отличаться.',archive]
  ])sections.push({...sec(id,title,basis,items,['gap','no_fact','fact','no_assignment']),analysisOnly:true,matrix_summary:true});
 }
 // Full revision history is available only under the selected role. Narrow
 // signatories get current published revisions, never hidden draft counts.
 const history=rights('sop.read_history'),published=rights('sop.read_effective');
 let sop=opsOK&&(history||published)?[]:null;
 if(sop){
  const current=new Map(currentSopReviewRows(db).filter(r=>units.has(r.unit_id)).map(r=>[r.id,r]));
  const versions=rows(db,"SELECT r.id,r.state,r.version_no,r.effective_at,d.operation_id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE d.kind='sop' AND d.archived=0 AND r.state IN('effective','draft','review','approved') ORDER BY d.code,r.version_no DESC").filter(x=>opMap.has(x.operation_id)&&(history||x.state==='effective'));
  for(const r of versions){
   const op=opMap.get(r.operation_id),v=a.read(history?'sop.read_history':'sop.read_effective',r.id);
   if(!v){sop=null;break}
   const cr=current.get(r.id),owner=history&&cr?sopReviewOwner(db,cr,a.day):null,ownerName=owner?.person_id?person(owner.person_id)?.display_name:null;
   if(owner?.person_id&&!ownerName){sop=null;break}
   let status=r.state,detail=op.name+' · редакция '+r.version_no,date=null;
   if(history&&cr){
    date=cr.review_due;
    status=date&&date<a.day?'overdue':!owner?.person_id?'no_assignment':!date?'no_fact':'effective';
    detail+=' · '+(ownerName?'Ответственный: '+ownerName:'Ответственный не назначен')+' · '+(date?'Актуализация до '+date:'Нет основания срока актуализации');
   }else if(!history)detail+=' · только действующие редакции; черновики и ответственность не входят в область прав';
   sop.push({key:r.id,label:v.data.code+' · '+v.data.title,unit_id:op.unit_id,unit:unit(op.unit_id),date,published_on:r.state==='effective'?r.effective_at?.slice(0,10)??null:null,deadline_open:!!(history&&cr&&date),status,detail,route:route('sop',r.id)});
  }
  if(sop)for(const op of ops)if(!versions.some(r=>r.operation_id===op.id)){
   sop.push({key:'operation:'+op.id,label:op.code+' · '+op.name,unit_id:op.unit_id,unit:unit(op.unit_id),date:null,status:'no_fact',detail:history?'Нет действующей или открытой редакции СОП':'Нет действующей СОП; состояние черновиков не раскрывается',route:route('operation',op.id)});
  }
 }
 sections.push(sec('sop',choice.profile==='LC81_TWI_CHIEF_ENGINEER'?'СОП по подразделениям':'Состояние СОП в закреплённых подразделениях',history?'Действующие и открытые редакции; срок пересмотра, ответственный и операции без СОП. Действующая и новая открытая редакция учитываются отдельно.':'Только опубликованные СОП и операции без действующей СОП. Не выводятся сведения о закрытых черновиках и подписантах.',sop,history?['no_assignment','no_fact','overdue','effective','draft','review','approved']:['no_fact','effective']));
 if(choice.profile==='LC81_TWI_CHIEF_ENGINEER'){
  const dates=history&&sop!==null?sop.filter(x=>x.route?.type==='sop'&&x.date!==null):null;
  sections.push(sec('sop_review_dates','Сроки пересмотра СОП','Сроки действующих редакций из того же разрешённого реестра. Действующая редакция не отменяется при просрочке.',dates,['no_assignment','no_fact','overdue','effective']));
 }
 if(cfg.stages.length){
  const list=c.approval?approvalPlanItems(db,c.approval,{mode:'plan',from:'0001-01-01',to:'9999-12-31'}):[];
  const approvals=list.flatMap(x=>{
   const stage=x.route?.stage;if(!cfg.stages.includes(stage))return [];
   const r=one(db,'SELECT d.operation_id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=?',[x.route.id]),op=r&&opMap.get(r.operation_id);
   if(!op||!a.read('operation.read',op.id)||c.approval.eligible(stage,c.accountId,op.id)?.grant_id!==g.id)return [];
   return [{key:x.key,label:x.title,unit_id:op.unit_id,unit:unit(op.unit_id),date:x.date,person:x.owner,deadline_open:!!x.pending,my_decision:!!x.pending,status:x.overdue?'overdue':x.pending?'no_fact':'planned',detail:[x.approval_context,x.type,x.state].filter(Boolean).join(' · '),route:x.route}];
  }).sort((x,y)=>Number(y.status==='overdue')-Number(x.status==='overdue')||(x.date||'9999-12-31').localeCompare(y.date||'9999-12-31')||x.key.localeCompare(y.key));
  sections.push(sec('approvals','Мои решения по СОП','Только активный этап и точный подписной грант выбранной рабочей роли.',approvals,['no_fact','overdue','planned']));
  if(choice.profile==='LC81_TWI_DIRECTOR'){
   sections.push(sec('director_approvals','Утверждение СОП','Только СОП на моём активном этапе утверждения; точная редакция и раунд.',approvals.filter(x=>x.route.stage==='director'),['no_fact','overdue','planned']));
   sections.push(sec('director_publications','Утверждены, но ещё не введены','Отдельный этап ввода, только в подтверждённом подписном контуре. Плановый серверный ввод не является личной задачей.',approvals.filter(x=>x.route.stage==='publish'),['no_fact','overdue','planned']));
   // The director can see only his exact active signed stages. Count revisions
   // once, and never include published revisions, review deadlines or drafts
   // from a wider account grant. Ambiguous source is unavailable, not zero.
   const queue=approvals.filter(x=>['director','publish'].includes(x.route.stage)),unique=new Set(queue.map(x=>x.route.id));
   const mix=c.approval&&unique.size===queue.length?queue.map(x=>({...x,status:x.route.stage==='director'?'director_wait':'publication_wait'})):null;
   sections.push(sec('director_queue_mix','Состав доступной очереди СОП','Только разрешённые активные этапы утверждения и ввода; действующие СОП, пересмотр и чужие этапы не входят.',mix,['director_wait','publication_wait']));
  }
 }
 if(cfg.instructors){
  let tasks=rights('task.read','task.detail')?[]:null;
  if(tasks)for(const t of rows(db,"SELECT * FROM action_item WHERE state IN('open','in_progress','implemented','ineffective') ORDER BY due_on,id")){
   const e=rows(db,'SELECT unit_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[t.owner_id,a.day,a.day]);
   if(e.length!==1||!units.has(e[0].unit_id))continue;
   const v=recordAccess(db,a,'task',t.id),p=person(t.owner_id);if(!v||!p){tasks=null;break}
   const review=taskResultReview(db,t.id),mine=taskReviewCanDecide(db,a,t,v.resource,review),state=actionStatus(db,t);
   // A submitted result has its own optional review deadline. Do not treat
   // the executor's earlier deadline as an overdue review decision.
   const awaiting=review?.state==='submitted',due=awaiting?review.review_due_on??null:t.due_on;
   tasks.push({key:t.id,label:t.title,person:p.display_name,person_id:t.owner_id,unit_id:e[0].unit_id,unit:unit(e[0].unit_id),date:due,deadline_open:!!due,my_decision:mine,status:due&&due<a.day?'overdue':'open',detail:state+(awaiting?' · результат передан на проверку':''),route:scopedRoute(v)});
  }
  sections.push(sec('tasks','Открытые мероприятия','Ответственные по текущим кадровым назначениям выбранных подразделений; без скрытых источников.',tasks,['open','overdue']));
 }
 // L1 watch: one row per readable trainer AND covered operation unit.
 // A completed audit in a sibling department cannot reset the age here.
 // Restrict both the personnel/role projection and the exact auditor fact.
 if(['LC81_TWI_UNIT_HEAD','LC81_TWI_LINE_MANAGER','LC81_TWI_TWI_PORTAL_HEAD','LC81_TWI_CHIEF_ENGINEER'].includes(choice.profile))sections.push(trainerWatch(db,c,choice,f,a));
 if(cfg.instructors){
  // Quality is a sum of the actual checked criteria, never an average of
  // percentages or an assumed 20/20 for an empty slice.
  const auditRows=(from,to,nativeOnly=false)=>{
   const items=rights('audit.read','audit.detail')&&opsOK?[]:null;
   if(!items)return null;
   for(const q of auditRegistry(db).filter(x=>x.state==='final'&&(!nativeOnly||x.method_code==='TWI_L1_APP13')&&units.has(x.unit_id)&&inPeriod(x.observed_at,{from,to})&&x.observed_at.slice(0,10)<=a.day)){
   const v=recordAccess(db,a,'audit',q.id),who=person(q.mentor_id);
   if(v?.type!=='audit'||!who)return null;
   const observed=Number(q.observed),passed=Number(q.passed);
   if(!Number.isSafeInteger(observed)||!Number.isSafeInteger(passed)||observed<0||passed<0||passed>observed)return null;
   if(nativeOnly&&!observed)continue;
   items.push({key:q.id,label:opMap.get(q.operation_id)?.name||'Аудит L1',person:who.display_name,unit_id:q.unit_id,unit:unit(q.unit_id),date:q.observed_at.slice(0,10),status:'fact',passed,observed,detail:'Соответствуют: '+passed+' из '+observed+' проверенных критериев',route:scopedRoute(v)});
  }
   return items;
  };
  sections.push({...sec('audit_quality','Качество завершённых аудитов L1','Текущий месяц до рабочей даты; только проверенные критерии доступных завершённых L1.',auditRows(a.day.slice(0,7)+'-01',a.day,true),['fact']),quality:true});
  if(analysis)sections.push({...sec('audit_completed_period','Завершённые аудиты','Точный срез роли и даты наблюдения. Итоги проверки критериев показываются отдельно по версиям.',auditRows(f.from,f.to),['fact']),analysisOnly:true});
 }
 if(choice.profile==='LC81_TWI_TWI_PORTAL_HEAD'){
  const moneyAccess=linkedFinancialRead(db,c,g);
  const effects=moneyAccess?effectRows(db).filter(x=>units.has(x.unit_id)&&x.state==='active'):null;
  let actual=effects?[]:null,forecast=effects?[]:null,pending=effects?[]:null,draftFacts=effects?[]:null;
  if(effects)for(const e of effects){
   const v=recordAccess(db,moneyAccess,'roi',e.id),who=(moneyAccess.read('person.read_directory',e.owner_id)||moneyAccess.read('person.read_basic',e.owner_id))?.data;
   if(!v||!who){actual=null;forecast=null;pending=null;draftFacts=null;break}
   const base={label:e.title,unit_id:e.unit_id,unit:unit(e.unit_id),person:who.display_name,person_id:e.owner_id,currency:e.currency,route:scopedRoute(v)};
   const inputs=JSON.parse(e.plan_json),plan=calculateEffect(e.method,inputs);
   const gross=Math.round(plan.annualBenefit*100),cost=Math.round((inputs.annualCost+inputs.investment)*100);
   if(![gross,cost,gross-cost].every(Number.isSafeInteger)){forecast=null}
   if(forecast)forecast.push({...base,key:e.id,date:null,status:'planned',gross_minor:gross,cost_minor:cost,amount_minor:gross-cost,detail:'Годовой сценарий · чистый эффект первого года: '+((gross-cost)/100).toLocaleString('ru-RU')+' '+e.currency});
   if(effectPending(db,e))pending.push({...base,key:e.id,date:e.review_due,status:'implemented',gross_minor:gross,cost_minor:cost,amount_minor:gross-cost,detail:'Расчёт ожидает проверки или повторной проверки; плановый чистый эффект первого года, не подтверждённый факт.'});
   for(const q of effectFacts(db,e.id)){
    if(q.state==='draft')draftFacts.push({...base,key:q.id,date:q.period_to,status:'implemented',gross_minor:q.gross_minor,cost_minor:q.recurring_minor+q.investment_minor,amount_minor:factNet(q),detail:'Денежный факт ожидает независимого подтверждения · '+q.period_from+' — '+q.period_to+'; сумма не включена в подтверждённый факт.'});
    if(q.state==='confirmed'&&q.period_from>=a.day.slice(0,4)+'-01-01'&&q.period_to<a.day&&factCurrent(db,e,q)){
     const net=factNet(q);actual.push({...base,key:q.id,date:q.period_to,status:'fact',gross_minor:q.gross_minor,cost_minor:q.recurring_minor+q.investment_minor,amount_minor:net,detail:'Подтверждённый чистый факт · '+q.period_from+' — '+q.period_to+' · '+(net/100).toLocaleString('ru-RU')+' '+e.currency});
    }
   }
  }
  sections.push({...sec('roi_pending_calculation','Расчёты на проверке','Действующие карточки с неподтверждённым либо устаревшим расчётом; без сумм в подтверждённом эффекте.',pending,['implemented']),auxiliary:true});
  sections.push({...sec('roi_pending_facts','Денежные факты на подтверждении','Зарегистрированные черновики денежных фактов; без сумм в подтверждённом эффекте.',draftFacts,['implemented']),auxiliary:true});
  sections.push({...sec('roi_negative_facts','Отрицательные подтверждённые денежные факты','Тот же подтверждённый срез с отрицательным чистым эффектом.',actual===null?null:actual.filter(x=>x.amount_minor<0),['fact']),auxiliary:true});
  for(const [id,title,basis,items,state] of [
   ['roi_confirmed','Подтверждённый экономический эффект','Только действующие подтверждённые денежные факты завершённых периодов текущего года; чистый факт, без прогнозов.',actual,'fact'],
   ['roi_forecast','Ожидаемый экономический эффект','Плановый чистый эффект первого года по действующим карточкам; сценарий, не подтверждённая экономия.',forecast,'planned']
  ]){
   sections.push({...sec(id,title,basis,items,[state]),money:true});
   if(items)for(const currency of new Set(items.map(x=>x.currency)))sections.push({...sec(id+':'+currency,title+' · '+currency,basis,items.filter(x=>x.currency===currency),[state]),auxiliary:true,money:true});
  }
 }
 return {day:a.day,choice,scope:f,sections,a};
}
// UX-1: the source of every queue, count and drill-down is the same scoped
// rows. No union of account-wide grants, no synthetic deadline or decision.
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
function prioritySections(b){
 const eligible=b.sections.filter(s=>['training','practical','audit','sop','approvals','tasks','shift_training','production_area_training','leadership_tasks'].includes(s.id));
 const permitted=eligible.filter(s=>s.items!==null),partial=eligible.some(s=>s.items===null);
 const unique=items=>[...new Map(items.map(x=>[x.key,x])).values()];
 const ordered=xs=>unique(xs).sort((a,b)=>(a.date||'9999-12-31').localeCompare(b.date||'9999-12-31')||a.key.localeCompare(b.key));
 const rows=ordered(permitted.flatMap(s=>s.items)),due=rows.filter(x=>x.deadline_open&&x.date);
 const late=due.filter(x=>x.date<b.day),soon=due.filter(x=>x.date>=b.day&&x.date<=plus(b.day,6));
 const decisionSections=permitted.filter(s=>['approvals','tasks','leadership_tasks'].includes(s.id)),mine=decisionSections.length?ordered(decisionSections.flatMap(s=>s.items).filter(x=>x.my_decision)):null;
 const basis='Только доступные источники выбранной роли.'+(partial?' Часть источников недоступна.':'');
 const stateKeys=Object.keys(STATUS);
 const p=(id,title,items,sub=basis)=>sec(id,title,sub,items,stateKeys);
 const all=permitted.length?unique([...late,...(mine||[]),...soon]):null;
 return [p('priority_late','Просрочено',permitted.length?late:null),p('priority_soon','В ближайшие 7 дней',permitted.length?soon:null),
 p('priority_mine','Ждёт моего решения',mine,'Только разрешённые активные подписные этапы СОП и собственные подтверждённые решения по результатам поручений. Иные решения этой проекцией пока не подтверждены.'),
 p('priority_all','Что требует внимания',all),
 ...Array.from({length:7},(_,i)=>{const day=plus(b.day,i);return p('priority_day_'+day,'Сроки на '+day,permitted.length?soon.filter(x=>x.date===day):null)})];
}
function planSections(b){
 const out=[],month=b.day.slice(0,7),full=b.scope.from<=month+'-01'&&b.scope.to>=b.day;
 for(const [kind,ids] of [['training',['training','shift_training','production_area_training']],['audit',['audit']]]){
  const sections=b.sections.filter(x=>ids.includes(x.id));
  if(!sections.length)continue;
  const items=full&&sections.every(s=>s.items!==null)?[...new Map(sections.flatMap(s=>s.items).map(r=>[r.key,r])).values()]:null;
  const atCut=items?.filter(x=>x.plan_on&&x.plan_on<=b.day&&(x.plan_on.startsWith(month)||!x.plan_closed))??null;
  const fact=atCut?.filter(x=>x.fact_on&&x.fact_on<=b.day)??null;
  const future=items?.filter(x=>x.plan_on&&x.plan_on.startsWith(month)&&x.plan_on>b.day&&!x.plan_closed)??null;
  const basis=(kind==='training'?'Плановая дата занятия или срок назначения; факт — зарегистрированное проведение вводной части.':'Аудиты по доступным назначениям обучения; факт — зарегистрированное наблюдение принятого аудита.')+' Текущий месяц и незакрытые прошлые сроки. '+(!full?'Период не покрывает текущий месяц до даты среза.':'');
  for(const [suffix,title,rows] of [['cut','План к дате',atCut],['fact','Факт к дате',fact],['future','Будущие назначения',future]])out.push(sec(kind+'_plan_'+suffix,title,basis,rows,Object.keys(STATUS)));
 }
 return out;
}
function scopedAuditInsights(db,b){
 const s=b.sections.find(x=>x.id==='audit_completed_period');
 if(!b.a||s?.items==null)return {view:{availability:'restricted',groups:[]},details:new Map()};
 return auditInsightProjection(db,b.a,{scope:b.scope,metrics:[{id:'audit_count',availability:'available',value:s.items.length,evidence:s.items.map(r=>({...r,options:{auditId:r.key},included:true}))}]},{exactAuditIds:true});
}
// Trainer-only work queue. Plans use the operational day, not the report
// period; accepted observations use the selected period. No inferred lessons.
function trainerAuditQueue(db,b){
 const {a,choice,scope,day}=b;
 if(choice.profile!=='LC81_TWI_INTERNAL_TRAINER'||!a?.personId)return null;
 const units=new Map(choice.units.filter(u=>!scope.unit_id||u.id===scope.unit_id).map(u=>[u.id,u.name]));
 const permitted=(...ks)=>ks.every(k=>a.permissions.includes(k));
 let pending=permitted('calendar.read','calendar.detail','audit.read','audit.detail')?[]:null;
 let done=permitted('audit.read','audit.detail')?[]:null;
 const lessonInfo=l=>l?{id:l.id??null,session_id:l.session_id??null,state:l.state,label:l.label,number:l.number??null,sop:l.sop??null}:null;
 if(pending)for(const p of rows(db,"SELECT s.*,o.unit_id FROM schedule_event s JOIN training_assignment t ON t.id=s.source_id JOIN operation o ON o.id=t.operation_id WHERE s.kind='audit' AND s.source_type='training_assignment' AND s.owner_id=? ORDER BY s.due_on,s.id",[a.personId])){
  if(!units.has(p.unit_id)||!['planned','needs_replan'].includes(scheduleDisplayState(db,p)))continue;
  if(!recordAccess(db,a,'schedule',p.id)){pending=null;break}
  const d=calendarDetail(db,a,p.id),l=d.lesson,can=!!d.cap.conduct_audit&&!d.candidates.length;
  pending.push({key:p.id,route:{type:'schedule',id:p.id},rev:d.rev,date:d.date,unit_id:p.unit_id,unit:units.get(p.unit_id),operation:l?.operation||d.title,person:l?.instructor??null,lesson:lessonInfo(l),can_conduct:can,state:d.state,
   status:d.state==='needs_replan'?'replan':d.date<day?'late':d.date<=plus(day,6)?'soon':'later',
   detail:d.state==='needs_replan'?'Требует перепланирования':l?.state==='planned'?'Занятие ещё не проведено':l?.state==='cancelled'?'Занятие отменено':l?.state==='needs_lesson'?'Требуется уточнить занятие':l?.state!=='held'?'Закреплённое занятие недоступно':can?'Можно провести аудит':'Откройте назначение'});
 }
 if(done)for(const q of auditRegistry(db)){
  if(q.state!=='final'||q.method_code!=='TWI_L1_RC1'||q.legacy_context_json||q.auditor_id!==a.personId||!units.has(q.unit_id)||!inPeriod(q.observed_at,scope)||q.observed_at.slice(0,10)>day)continue;
  const v=recordAccess(db,a,'audit',q.id);if(!v){done=null;break}
  const d=v.type==='audit'?qualityDetail(db,a,'audit',q.id):null;
  done.push({key:q.id,route:scopedRoute(v),rev:q.rev,date:q.observed_at.slice(0,10),unit_id:q.unit_id,unit:units.get(q.unit_id),operation:d?.operation||'Аудит L1',person:d?.mentor??null,lesson:lessonInfo(d?.lesson),can_conduct:false,state:'final',status:'done',detail:d?.lesson?'Зарегистрированный результат':'Историческая запись / без точной связи с занятием'});
 }
 const counts={pending:pending?.length??null,...Object.fromEntries(['late','soon','later','replan'].map(k=>[k,pending?.filter(x=>x.status===k).length??null])),done:done?.length??null};
 return {counts,pending,done};
}

export function roleDashboardView(db,c,f,analysis=false){
 const b=build(db,c,f,analysis);
 const queue=!analysis?trainerAuditQueue(db,b):null;
 return {day:b.day,choice:b.choice,scope:b.scope,...(queue?{trainer_audits:queue.counts}:{}),period_analytics:rolePeriodModel(db,c,b).view,...(analysis?{audit_insights:scopedAuditInsights(db,b).view}:{}),sections:b.sections.filter(s=>!s.measures&&!s.auxiliary&&(analysis||!s.analysisOnly)).map(s=>summarize(s,b)),priority:prioritySections(b).map(s=>summarize(s,b)),plan_fact:planSections(b).map(s=>summarize(s,b)),...(b.choice.leadership?{activity:b.sections.filter(s=>s.measures).map(s=>({id:s.id,title:s.title,basis:s.basis,cohort:s.cohort,availability:s.items===null?'restricted':'available',metrics:s.measures.map(m=>({...m,value:s.items===null?null:s.items.reduce((n,x)=>n+x.values[m.key],0),records:s.items===null?null:s.items.filter(x=>x.values[m.key]>0).length}))}))}: {})};
}
export function roleDashboardEvidence(db,c,f,section,status,personId='',offset=0,unitFilter='',analysis=false){
 must(typeof section==='string'&&typeof status==='string'&&typeof personId==='string'&&(!personId||isId(personId))&&Number.isSafeInteger(offset)&&offset>=0&&offset<=1000000&&(unitFilter===''||isId(unitFilter)),400,'Неверный фильтр источников');
 const b=build(db,c,f,analysis||section.startsWith('audit_ux:')||section==='audit_completed_period'||section.startsWith('skills_matrix_')||section.startsWith('period:audit_completed_period:'));
 if(section==='trainer_audit_queue'){
  const queue=!analysis?trainerAuditQueue(db,b):null;
  must(queue&&!personId&&!unitFilter&&Object.hasOwn(queue.counts,status),404,'Очередь аудитов недоступна');
  const items=status==='done'?queue.done:status==='pending'?queue.pending:queue.pending?.filter(x=>x.status===status)??null;
  return {day:b.day,section,status,total:items?.length??null,counts:queue.counts,offset,limit:20,items:items?.slice(offset,offset+20)??[]};
 }
 if(section.startsWith('audit_ux:')){
  const entry=scopedAuditInsights(db,b).details.get(section);
  must(entry&&!status&&!personId&&!unitFilter,404,'Источники показателя недоступны');
  const {evidence,...result}=entry;
  return {...result,section,day:b.day,title:entry.label,basis:entry.definition,total:evidence.length,offset,limit:50,items:evidence.slice(offset,offset+50).map(r=>({...r,detail:r.reason,status_label:'Завершён'}))};
 }
 const s=[...b.sections,...prioritySections(b),...planSections(b),...(section.startsWith('period:')?rolePeriodModel(db,c,b).sections:[])].find(x=>x.id===section);
 if(unitFilter)must(chartSections.has(section)&&b.choice.units.some(u=>u.id===unitFilter)&&(!f.unit_id||f.unit_id===unitFilter),403,'Подразделение вне выбранного среза');
 if(s?.measures){
  const m=s.measures.find(x=>x.key===status);
  must(s.items!==null&&m&&!personId,404,'Источники показателя недоступны');
  const items=s.items.filter(x=>x.values[status]>0),value=items.reduce((n,x)=>n+x.values[status],0);
  return {day:b.day,section:s.id,title:s.title+' · '+m.label,basis:m.basis+' · '+s.basis,status,person_id:'',total:items.length,value,offset,limit:50,items:items.slice(offset,offset+50).map(({values,...x})=>({...x,contribution:values[status],status_label:'Вклад: '+values[status]}))};
 }
 must(s&&s.items!==null&&(status===''||s.states.includes(status)),404,'Источники показателя недоступны');
 if(personId)must(b.sections.find(x=>x.id==='instructors')?.items?.some(x=>x.person_id===personId),404,'Инструктор вне рабочей области');
 const items=s.items.filter(x=>(!status||x.status===status)&&(!personId||x.person_id===personId)&&(!unitFilter||x.unit_id===unitFilter));
 return {day:b.day,section:s.id,title:s.title,basis:s.basis,status,person_id:personId,...(unitFilter?{unit_filter:unitFilter}:{}),total:items.length,offset,limit:50,items:items.slice(offset,offset+50).map(x=>({...x,status_label:statusLabel(s,x.status)}))};
}
