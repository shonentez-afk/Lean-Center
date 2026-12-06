// LC9.2E4b2: read-only shift workbench. Native records, one exact grant,
// no department-wide aggregate or generic training/matrix permission.
import {one,rows,isId} from '../../src/core/primitives.js';
import {grantStatus} from './admin-commands.mjs';
import {safeShiftPolicy,shiftBasisRecord} from './lc9-shift-grants.mjs';
import {shiftDirectoryAllows} from './lc9-shift-boundary.mjs';
import {confirmedRegime} from './lc9-org-links.mjs';
import {trainingAssignmentResource,assessmentResource,taskResource,scheduleResource} from './read-policy.mjs';
import {matrixData} from '../../src/modules/training/domain.js';
import {lessonSchedule,lessonCandidatesSql,observationProgress,supportCandidatesSql} from '../../src/modules/training/training-facts.js';
import {participationFor} from '../../src/modules/training/instruction-records.js';
import {trainingActivity,activityAssignments} from './training-activity.mjs';
import {taskOwnershipEvents} from '../../src/modules/training/task-ownership.js';
import {actionStatus} from '../../src/modules/training/audit-domain.js';
import {scheduleKind,scheduleLabels,scheduleDisplayState} from '../../src/modules/training/center-planning.js';
import {PilotError} from '../lc74-store.mjs';

const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const allLocal=(r,s)=>!!r&&r.units.length>0&&r.units.every(u=>u===s.unit_id)&&(!r.participantUnits||r.participantUnits.length>0&&r.participantUnits.every(u=>u===s.unit_id));
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const byDate=(a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id);
const dayOf=s=>typeof s==='string'?s.slice(0,10):null;
const trainingOpen=s=>['planned','in_progress'].includes(s);
const taskOpen=s=>['open','in_progress','ineffective','implemented'].includes(s);
const PAGE=100,PEOPLE=40,SKILLS=20;
export function shiftWorkspaceGrants(db,c){
 if(!c.personId||c.bootstrap)return [];
 const out=[];
 for(const g of c.security?.grants||[]){
  const p=c.security.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision);
  if(g.scope?.kind!=='shift'||!p?.permissions.includes('lc9.shift.read')||!safeShiftPolicy(db,g.role_id,p.permissions)||grantStatus(db,g,c.day,c.site)!=='effective')continue;
  const unit=one(db,'SELECT name FROM org_unit WHERE id=? AND archived=0',[g.scope.unit_id]),shift=one(db,'SELECT name FROM work_shift WHERE id=? AND archived=0',[g.scope.shift_id]);
  if(unit&&shift)out.push({grant_id:g.id,unit_id:g.scope.unit_id,shift_id:g.scope.shift_id,unit:unit.name,shift:shift.name,basis:shiftBasisRecord(db,g.id).kind,valid_to:g.valid_to,can_plan:p.permissions.includes('lc9.shift.plan')});
 }
 return out.sort((a,b)=>a.unit.localeCompare(b.unit,'ru')||a.shift.localeCompare(b.shift,'ru')||a.grant_id.localeCompare(b.grant_id));
}
export function shiftWorkspace(db,c,f){
 const grants=shiftWorkspaceGrants(db,c);
 must(grants.length,403,'Нет полномочий на рабочие данные смены');
 must(exact(f,['grant_id','from','to','training_page','task_page','calendar_page','person_page','skill_page'])&&typeof f.grant_id==='string'&&typeof f.from==='string'&&typeof f.to==='string'&&['training_page','task_page','calendar_page','person_page','skill_page'].every(k=>Number.isSafeInteger(f[k])&&f[k]>=0&&f[k]<=10000),400,'Неверные фильтры смены');
 const g=f.grant_id?grants.find(x=>x.grant_id===f.grant_id):grants[0];
 must(g,404,'Область смены недоступна');
 const from=f.from||c.day.slice(0,8)+'01',to=f.to||plus(c.day,30);
 must(date(from)&&date(to)&&from<=to&&Date.parse(to)-Date.parse(from)<=366*86400000,400,'Выберите период не более года');
 const s={kind:'shift',unit_id:g.unit_id,shift_id:g.shift_id},day=c.day;
 // Both today's actual assignment and the fact date must belong to this
 // exact shift. Do not infer the schedule from a label or shift_code.
 const membership=new Map();
 function member(id,on=day){
  if(!isId(id)||!date(on)||on>day)return false;
  const k=id+':'+on;if(membership.has(k))return membership.get(k);
  const a=one(db,'SELECT id FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,on,on]);
  const result=!!a&&shiftDirectoryAllows(db,s,'person.read_directory',id,on)&&confirmedRegime(db,a.id)==='shift';
  membership.set(k,result);return result;
 }
 const people=rows(db,'SELECT p.id,p.employee_code,p.display_name,a.profession_id,coalesce(pos.name,prof.name,\'\') position FROM person p JOIN person_assignment a ON a.person_id=p.id LEFT JOIN profession prof ON prof.id=a.profession_id LEFT JOIN position pos ON pos.id=a.position_id WHERE p.archived=0 AND a.unit_id=? AND a.shift_id=? AND a.valid_from<=? AND (a.valid_to IS NULL OR a.valid_to>=?) ORDER BY p.display_name,p.id',[s.unit_id,s.shift_id,day,day]).filter(p=>member(p.id));
 const persons=new Map(people.map(p=>[p.id,p]));
 const currentMember=(id,on=day)=>persons.has(id)&&member(id,on);
 const name=id=>persons.get(id)?.display_name??null;
 const operation=new Map(rows(db,'SELECT id,code,name FROM operation WHERE unit_id=? AND archived=0',[s.unit_id]).map(x=>[x.id,x]));
 const trainingCache=new Map();
 function training(t){
  if(!t||!isId(t.id))return null;if(trainingCache.has(t.id))return trainingCache.get(t.id);
  let result=null;
  const op=operation.get(t.operation_id),revision=t.sop_revision_id&&one(db,"SELECT r.id,r.version_no,r.state FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=? AND d.operation_id=? AND d.kind='sop' AND d.archived=0",[t.sop_revision_id,t.operation_id]);
  const enrollment=t.enrollment_id&&one(db,'SELECT trainee_id FROM training_enrollment WHERE id=?',[t.enrollment_id]);
  if(op&&revision&&t.source_sha256&&date(t.assigned_on)&&date(t.due_on)&&currentMember(t.trainee_id,t.assigned_on)&&(!t.shift_id||t.shift_id===s.shift_id)&&(!t.enrollment_id||enrollment?.trainee_id===t.trainee_id)&&allLocal(trainingAssignmentResource(db,t.id,day),s)){
   const lesson=lessonSchedule(db,t),ack=participationFor(db,t.id),observations=observationProgress(db,t,day);
   result={id:t.id,date:t.due_on,participation_pending:ack.pending.length,observations_open:observations.filter(v=>v.pending).length,observations_overdue:observations.filter(v=>v.overdue).length,lesson_date:lesson?.date??null,lesson_time:lesson?.time??null,lesson_pending:lesson?.pending??false,lesson_held:lesson?.held??false,person_id:t.trainee_id,person:name(t.trainee_id),operation:op.code+' · '+op.name,revision:revision.version_no,revision_state:revision.state,state:t.state,approved:!!t.approval_json,target:t.target_level??null,
    // Participants from another shift/day schedule may teach this worker.
    // Their identity, notes, approvals and linked source IDs are not sent.
    instructor:currentMember(t.mentor_id,t.assigned_on)?name(t.mentor_id):null,overdue:trainingOpen(t.state)&&t.due_on<day};
  }
  trainingCache.set(t.id,result);return result;
 }
 const trainingById=id=>isId(id)?training(one(db,'SELECT * FROM training_assignment WHERE id=?',[id])):null;
 const window=(d,open)=>date(d)&&d<=to&&(d>=from||open&&d<day);
 const trainingRows=rows(db,'SELECT * FROM training_assignment WHERE due_on<=? ORDER BY due_on,id',[to]).flatMap(t=>{const v=training(t);return v&&window(v.date,trainingOpen(v.state))?[v]:[]});
 const lessons=rows(db,'SELECT * FROM training_assignment WHERE id IN ('+lessonCandidatesSql(true)+')',[to]).flatMap(t=>{const v=training(t);return v&&(v.lesson_pending||v.lesson_held)&&window(v.lesson_date,v.lesson_pending)?[{...v,date:v.lesson_date,time:v.lesson_time,title:v.operation,kind:'lesson',state:v.lesson_held?'done':'planned',overdue:v.lesson_pending&&v.lesson_date<day}]:[]});
 const observations=rows(db,'SELECT * FROM training_assignment WHERE id IN ('+supportCandidatesSql+') AND state<>\'cancelled\'',[to]).flatMap(t=>{const v=training(t);if(!v)return [];return observationProgress(db,t,day).flatMap(o=>{const date=o.scheduled_on||o.completed_on||(o.pending?o.deadline:null);return (o.pending||o.done)&&window(date,o.pending)?[{id:t.id,date,time:o.scheduled_time,person_id:v.person_id,person:v.person,title:v.operation+' · '+o.label+(o.completed_on?' · факт '+o.completed_on:''),kind:o.scheduled_on?'observation':o.done?'observation_fact':'observation_due',state:o.done?'done':'planned',overdue:o.overdue,needs_help:o.needs_help}]:[]})});
 // Task source types which have not been independently scoped are denied.
 // No history/evidence/result notes and no generic task detail are granted.
 const taskRows=rows(db,'SELECT * FROM action_item WHERE due_on<=? ORDER BY due_on,id',[to]).flatMap(t=>{
  const on=dayOf(t.created_at);
  if(!date(on)||!currentMember(t.owner_id,on)||t.subject_id&&!currentMember(t.subject_id,on)||taskOwnershipEvents(db,t.id).length)return [];
  if([t.finding_id,t.goal_id,t.source_self_id,t.comparison_self_id,t.source_assessment_id,t.source_evaluation_id,t.source_weighted_event_id,t.source_weighted_position,t.source_criterion_id,t.followup_enrollment_id,t.followup_plan_id].some(Boolean))return [];
  if(exists(db,'lc834_remark')&&one(db,'SELECT id FROM lc834_remark WHERE task_id=?',[t.id]))return [];
  if([t.source_assignment_id,t.followup_assignment_id].filter(Boolean).some(id=>!trainingById(id)))return [];
  if(!allLocal(taskResource(db,t,day),s))return [];
  const state=actionStatus(db,t);
  return window(t.due_on,taskOpen(state))?[{id:t.id,date:t.due_on,person_id:t.owner_id,person:name(t.owner_id),title:t.title,state,priority:t.priority,overdue:taskOpen(state)&&t.due_on<day}]:[];
 });
 const scheduled=rows(db,'SELECT * FROM schedule_event WHERE due_on<=? ORDER BY due_on,id',[to]).flatMap(e=>{
  const on=dayOf(e.created_at),kind=scheduleKind(e);
  if(!date(on)||!currentMember(e.owner_id,on)||!['audit','practical','self_eval'].includes(kind)||!allLocal(scheduleResource(db,e,day),s))return [];
  const source=kind==='self_eval'?null:trainingById(e.source_id);
  if(kind==='self_eval'?e.source_id!==e.owner_id:!source)return [];
  const state=scheduleDisplayState(db,e),open=state==='planned'||state==='needs_replan';
  return window(e.due_on,open)?[{id:e.id,date:e.due_on,person_id:e.owner_id,person:name(e.owner_id),title:scheduleLabels[kind]+(source?' · '+source.operation:''),state,kind,overdue:open&&e.due_on<day}]:[];
 });
 // The same native deadline is used in each view; do not generate or save
 // shadow calendar rows. Count calendar entries by distinct type + ID.
 const calendar=[...trainingRows.filter(x=>x.state!=='cancelled').map(x=>({...x,title:x.operation,kind:'training'})),...lessons,...observations,...taskRows.filter(x=>x.state!=='cancelled').map(x=>({...x,kind:'task'})),...scheduled].map(({id,date,time,person_id,person,title,state,kind,overdue})=>({id,date,...(time?{time}:{}),person_id,person,title,state,kind,overdue})).sort(byDate);
 // Reuse canonical LC7 fact/target calculations, then apply shift evidence
 // authorization per cell. A hidden or non-comparable fact is NEVER zero.
 const native=matrixData(db,day,{personIds:new Set(persons.keys()),skillFilter:k=>!k.operation_id||operation.has(k.operation_id)});
 const facts=new Map(),cells=new Map(),usedSkills=new Set();
 function visibleFact(f,person){
  if(!f||!date(dayOf(f.assessed_at))||!currentMember(person,dayOf(f.assessed_at)))return false;
  const k=f.session_id+':'+person;if(facts.has(k))return facts.get(k);
  const v=one(db,'SELECT * FROM assessment_session WHERE id=?',[f.session_id]);
  const ok=!!v&&v.person_id===person&&(!v.assignment_id||trainingById(v.assignment_id)?.person_id===person)&&allLocal(assessmentResource(db,v,day),s);
  facts.set(k,ok);return ok;
 }
 for(const p of people)for(const k of native.skills){
  const c=native.cells.get(p.id+':'+k.id);
  if(!c)continue;
  const goal=c.goal,visible=visibleFact(c.fact,p.id);
  if(!goal&&!visible)continue;
  usedSkills.add(k.id);
  const actual=visible&&c.valid&&c.revisionCurrent&&c.same?c.fact.level:null,target=goal?.required_level??null;
  const adm=c.admission?.record;
  const admission=adm&&adm.person_id===p.id&&adm.operation_id===k.operation_id&&currentMember(p.id,adm.decided_on)&&trainingById(adm.assignment_id)?.person_id===p.id?c.admission.status:null;
  cells.set(p.id+':'+k.id,{actual,target,gap:actual!==null&&target!==null?actual<target:null,state:actual!==null?'rated':visible?'not_comparable':'unconfirmed',admission});
 }
 // Exact shift authorization remains separate from generic training grants.
 // A historical fact needs current and dated membership of the learner;
 // names and evidence outside the shift remain masked.
 const training_activity=trainingActivity(db,{day,from,to,assignments:activityAssignments(db,'o.unit_id=?',[s.unit_id]),
  describe:(t,standard)=>{const v=training(t);return v?{person:v.person,instructor:v.instructor,operation:v.operation,workplace:null,sop:'Редакция '+v.revision,route:null}:null},
  allowFact:(t,f)=>currentMember(t.trainee_id,dayOf(f.held_at))&&allLocal(trainingAssignmentResource(db,t.id,day,[f.witness_id].filter(Boolean),dayOf(f.held_at)),s),
  showDifficulties:false});
 const skills=native.skills.filter(k=>usedSkills.has(k.id));
 const totals={people:people.length,training:trainingRows.length,training_completed:trainingRows.filter(x=>x.state==='completed').length,training_open:trainingRows.filter(x=>trainingOpen(x.state)).length,training_overdue:trainingRows.filter(x=>x.overdue).length,participation_pending:trainingRows.filter(x=>x.participation_pending>0).length,observations_open:observations.filter(x=>x.state==='planned').length,observations_overdue:observations.filter(x=>x.overdue).length,observations_need_help:observations.filter(x=>x.needs_help).length,tasks_open:taskRows.filter(x=>taskOpen(x.state)).length,tasks_overdue:taskRows.filter(x=>x.overdue).length,calendar_today:calendar.filter(x=>x.date===day).length,competency_gaps:[...cells.values()].filter(x=>x.gap===true).length,competency_unconfirmed:[...cells.values()].filter(x=>x.target!==null&&x.actual===null).length};
 function page(list,n,size){const index=Math.min(n,Math.max(0,Math.ceil(list.length/size)-1));return {page:index,total:list.length,items:list.slice(index*size,index*size+size),size}}
 // The compact dashboard uses the same restricted shift projection, never
 // the broad calendar/detail endpoints. A truncated time window is not zero.
 const openCalendar=calendar.filter(x=>x.kind==='training'?trainingOpen(x.state):x.kind==='task'?taskOpen(x.state):['planned','needs_replan'].includes(x.state));
 const horizon=plus(day,6),covered=from<=day&&to>=horizon;
 const late=to>=day?openCalendar.filter(x=>x.overdue):null,soon=covered?openCalendar.filter(x=>x.date>=day&&x.date<=horizon):null;
 const month=day.slice(0,7),monthCovered=from<=month+'-01'&&to>=day;
 const cut=monthCovered?training_activity.items.filter(x=>{const d=x.lesson_date||x.due_on;return x.state!=='cancelled'&&d&&d<=day&&(d.startsWith(month)||(!x.held_on&&x.state!=='completed'))}):null;
 const actual=cut?.filter(x=>x.held_on&&x.held_on<=day)??null;
 // trainingActivity already contains all allowed open assignments regardless
 // of their eventual due date. Use its same safe labels and exclude held work.
 const future=monthCovered?training_activity.items.filter(x=>{const d=x.lesson_date||x.due_on;return trainingOpen(x.state)&&!x.held_on&&d&&d>day&&d.startsWith(month)}):null;
 const week=Array.from({length:7},(_,i)=>{const date=plus(day,i);return {date,items:soon?.filter(x=>x.date===date)??null}});
 const dashboard={late,soon,cut,actual,future,week};
 const pp=page(people,f.person_page,PEOPLE),sp=page(skills,f.skill_page,SKILLS);
 return {day,from,to,scope:g,grants,totals,training_activity,dashboard,training:page(trainingRows,f.training_page,PAGE),tasks:page(taskRows,f.task_page,PAGE),calendar:page(calendar,f.calendar_page,PAGE),
  matrix:{people:{...pp,items:pp.items.map(({id,employee_code,display_name,position})=>({id,employee_code,display_name,position}))},skills:{...sp,items:sp.items.map(({id,name,category})=>({id,name,category}))},cells:pp.items.map(p=>sp.items.map(k=>cells.get(p.id+':'+k.id)||{actual:null,target:null,gap:null,state:'unconfirmed',admission:null}))}};
}
