import {schedulePending} from './center-planning.js';
import {REVISION_TITLE_SQL} from '../library/revision-title.js';
import {rows} from '../../core/primitives.js';
import {TWI_POLICY} from './standard-v03.js';
import {instructorStatuses,instructorWorkPeriods,statusWorkIntersection,statusActive,validStatusDate} from './instructor-status.js';
import {scoreQuestions,actionRows,actionStatus} from './audit-domain.js';
export const pctText=v=>v===null?'—':(Math.round(v*10)/10).toLocaleString('ru-RU')+'%';
export function auditRegistry(db){
 return rows(db,`SELECT a.*,v.version_no,c.code method_code,s.passed,s.observed,s.recorded,s.expected,s.critical_failures,s.score_pct,d.code sop_code,${REVISION_TITLE_SQL} sop_title,o.unit_id,t.shift_id FROM audit_session a JOIN checklist_version v ON v.id=a.version_id JOIN checklist c ON c.id=v.checklist_id LEFT JOIN v_audit_scores s ON s.id=a.id LEFT JOIN document_revision r ON r.id=a.standard_revision_id LEFT JOIN document d ON d.id=r.document_id LEFT JOIN operation o ON o.id=a.operation_id LEFT JOIN training_assignment t ON t.id=a.assignment_id WHERE c.code IN('TWI_L1_RC1','TWI_L1_APP13') ORDER BY substr(a.observed_at,1,10) DESC,julianday(a.recorded_at) DESC,a.id DESC`);
}
export function summarizeAudits(db,{versionId,from='',to='',mentorId='',unitId='',shiftId='',auditIds=null}={}){
 const all=auditRegistry(db).filter(a=>a.state==='final'&&a.version_id===versionId&&(!auditIds||auditIds.has(a.id))&&(!from||a.observed_at.slice(0,10)>=from)&&(!to||a.observed_at.slice(0,10)<=to)&&(!mentorId||a.mentor_id===mentorId)&&(!unitId||a.unit_id===unitId)&&(!shiftId||a.shift_id===shiftId));
 const ids=new Map(all.map(a=>[a.id,a])),criteria=versionId?rows(db,'SELECT * FROM checklist_criterion WHERE version_id=? ORDER BY position',[versionId]):[];
 const selected=versionId?rows(db,`SELECT a.id audit_id,c.id criterion_id,c.position,c.question,c.section_code,c.critical,r.response,r.legacy_score FROM audit_session a JOIN checklist_criterion c ON c.version_id=a.version_id LEFT JOIN audit_response r ON r.audit_id=a.id AND r.criterion_id=c.id WHERE a.state='final' AND a.version_id=?`,[versionId]).filter(q=>ids.has(q.audit_id)):[];
 const aggregate=(key,keys=[])=>{const m=new Map(keys.map(k=>[k,[]]));for(const q of selected){const k=key(q,ids.get(q.audit_id));if(!m.has(k))m.set(k,[]);m.get(k).push(q)}return [...m].map(([key,qs])=>({key,audits:new Set(qs.map(q=>q.audit_id)).size,...scoreQuestions(qs)}))};
 const groups=aggregate(q=>q.section_code,[...new Set(criteria.map(c=>c.section_code))]);
 const byCriterion=aggregate(q=>q.criterion_id,criteria.map(c=>c.id)).map(x=>({...x,criterion:criteria.find(c=>c.id===x.key)}));
 // Reports by different trainers are separate observations, not different instruction facts.
 const recurrence=new Map();
 for(const q of selected.filter(q=>q.response==='no')){const a=ids.get(q.audit_id),key=JSON.stringify([a.mentor_id,a.operation_id,a.standard_revision_id,q.criterion_id]),x=recurrence.get(key)||{key,context:JSON.parse(key),facts:new Set(),reports:new Set(),historical:new Set(),no:0};x.no++;x.reports.add(a.id);if(a.training_session_id)x.facts.add(a.training_session_id);else x.historical.add(a.id);recurrence.set(key,x)}
 const contexts=[...recurrence.values()].map(x=>({key:x.key,context:x.context,factCount:x.facts.size,negativeReports:x.reports.size,negativeAnswers:x.no,unlinked:x.historical.size}));
 const repeated=contexts.filter(x=>x.factCount>=2).sort((a,b)=>b.factCount-a.factCount||b.negativeAnswers-a.negativeAnswers),unlinked=contexts.filter(x=>x.unlinked>0);
 const heat=aggregate((q,a)=>JSON.stringify([a.mentor_id,q.criterion_id])),heatmap=new Map(heat.map(x=>[x.key,x]));
 return {audits:all,criteria,stats:scoreQuestions(selected),groups,byCriterion,byMonth:aggregate((q,a)=>a.observed_at.slice(0,7)).sort((a,b)=>a.key.localeCompare(b.key)),byMentor:aggregate((q,a)=>a.mentor_id),byUnit:aggregate((q,a)=>a.unit_id||''),byShift:aggregate((q,a)=>a.shift_id||''),repeated,unlinked,heatmap};
}
export function centerAuditIndicators(db,day){
 const audits=auditRegistry(db).filter(a=>a.state==='final'&&a.observed_at.slice(0,7)===day.slice(0,7)&&a.observed_at.slice(0,10)<=day),actions=actionRows(db).map(a=>({...a,displayState:actionStatus(db,a)})),open=actions.filter(a=>['open','in_progress','ineffective','implemented'].includes(a.displayState)),versions=[...new Set(audits.map(a=>a.version_id))];
 const month=versions.length===1?summarizeAudits(db,{versionId:versions[0],from:day.slice(0,7)+'-01',to:day}):null;
 return {auditCount:audits.length,month,versionId:versions.length===1?versions[0]:null,methodCount:versions.length,overdue:open.filter(a=>a.due_on&&a.due_on<day).length,verification:open.filter(a=>a.displayState==='implemented').length,retraining:open.filter(a=>['instructor_training','trainee_training'].includes(a.kind)).length,scheduled:rows(db,"SELECT * FROM schedule_event WHERE kind='audit' AND state IN('planned','done')").filter(x=>schedulePending(db,x)).length,repeated:month?.repeated.length??null};
}

// One annual L1 calculation. The external status intersects actual role
// and employment, independently from authorization to teach an operation.
// The existing conservative unit is one assignment per actual instruction day.
export function annualAuditCoverage(db,year,asOf){
 if(!/^\d{4}$/.test(String(year))||!validStatusDate(asOf))return [];
 const from=String(year)+'-01-01',end=String(year)+'-12-31',to=end<asOf?end:asOf;
 if(to<from||!validStatusDate(from))return [];
 const statuses=instructorStatuses(db),grouped=new Map(instructorWorkPeriods(db,from,to).map(g=>{
  const confirmations=statuses.filter(s=>s.person_id===g.personId&&g.periods.some(p=>statusWorkIntersection(s,p)));
  return [g.personId,{...g,confirmations,audits:[],unlinked:[],duplicates:[],seen:new Set()}];
 }));
 const working=(g,date)=>g.periods.some(p=>p.from<=date&&p.to>=date)&&g.confirmations.some(s=>statusActive(s,date));
 const facts=new Map(rows(db,'SELECT id,assignment_id,held_at FROM training_session WHERE stage_code IS NOT NULL').map(x=>[x.id,x]));
 for(const a of auditRegistry(db).sort((a,b)=>a.observed_at.localeCompare(b.observed_at)||a.id.localeCompare(b.id))){
  const report=a.observed_at.slice(0,10),g=grouped.get(a.mentor_id);
  if(!g||a.state!=='final'||a.method_code!=='TWI_L1_RC1'||a.legacy_context_json||a.expected!==20||report>asOf)continue;
  const fact=facts.get(a.training_session_id),date=fact?.held_at?.slice(0,10);
  const linked=!!(a.assignment_id&&fact&&fact.assignment_id===a.assignment_id&&date&&date<=report);
  const on=linked?date:report;
  if(on<from||on>to)continue;
  const entry={...a,fact_on:linked?date:null};
  if(!linked||!a.observed||!working(g,date)){
   g.unlinked.push({...entry,reason:!linked?'Нет точного факта инструктажа':!a.observed?'Нет бинарных наблюдений':!g.confirmations.length?'Внешний статус не подтверждён':'Факт вне подтверждённого рабочего периода'});continue;
  }
  const k=fact.assignment_id+':'+date;
  if(g.seen.has(k)){g.duplicates.push({...entry,reason:'Повтор того же назначения за день'});continue}
  g.seen.add(k);g.audits.push(entry);
 }
 return [...grouped.values()].map(({seen,...g})=>{
  const required=g.confirmations.length?TWI_POLICY.auditsPerCalendarYear:null,remaining=required===null?null:Math.max(0,required-g.audits.length),closed=end<asOf;
  return {...g,year:String(year),remaining,required,closed,status:required===null?'Внешний статус не подтверждён':remaining?(closed?'Не выполнено за год':'Осталось до конца года'):'Норма выполнена'};
 });
}
