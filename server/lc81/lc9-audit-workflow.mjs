// LC9.5 — one protected planned audit, one immutable observation.
import {createHash} from 'node:crypto';
import {one,rows,isId,canonical} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {trainerAuditTip,qualityOptions,createAudit} from './quality-commands.mjs';
import {calendarDetail,changeSchedule} from './center-commands.mjs';
import {getReceipt,addReceipt} from './library-receipts.mjs';
import {RC1_CRITERIA} from '../../src/modules/training/builtin-forms.js';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const table='lc9_planned_audit_draft';
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]);
const lookup=(db,id)=>exists(db)?one(db,'SELECT * FROM '+table+' WHERE schedule_id=?',[id]):null;
const text=(v,max)=>typeof v==='string'&&v.length<=max;
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const formKeys=['schedule_id','expected_revision','workplace_id','expected_draft_revision','audit'];
const auditKeys=['assignment_id','assignment_rev','method_id','session_id','observed_on','responses','feedback'];
function schedule(db,a,id){
 must(a.personId&&isId(id),400,'Укажите назначенный аудит');
 const s=one(db,"SELECT * FROM schedule_event WHERE id=? AND kind='audit' AND source_type='training_assignment'",[id]);
 must(s&&s.owner_id===a.personId,403,'Назначенный аудит недоступен');
 const d=calendarDetail(db,a,id);return {s,d};
}
export function plannedAuditList(db,a){
 must(a.personId&&a.permissions.includes('audit.read')&&a.permissions.includes('calendar.read'),403,'Планы аудитов недоступны');
 const items=[];
 for(const s of rows(db,"SELECT id FROM schedule_event WHERE kind='audit' AND source_type='training_assignment' AND state='planned' ORDER BY due_on,id")){
  try{const d=calendarDetail(db,a,s.id);items.push({id:d.id,date:d.date,title:d.title,owner:d.owner,can_conduct:d.cap.conduct_audit,...(d.lc9?{lesson:d.lesson}: {})})}
  catch(e){if(!(e instanceof PilotError)||e.status!==404)throw e}
  if(items.length>100)break;
 }
 return {items:items.slice(0,100),more:items.length>100,lc9:!!a.lc9};
}
export function plannedAuditOptions(db,a,id){
 const {s,d}=schedule(db,a,id);
 must((a.lc9?d.cap.audit_owner:d.cap.conduct_audit)&&d.state==='planned',403,'План не открыт для проведения аудита');
 const o=qualityOptions(db,a,'audit',{assignmentId:s.source_id}),base=o.assignments.find(t=>t.id===s.source_id)??null,m=o.methods.length===1?o.methods[0]:null;
 let assignment=base;
 if(a.lc9){
  const fact=d.lesson?.state==='held'&&base?.sessions.find(v=>v.id===d.lesson.session_id);
  if(fact){const {sessions,...rest}=base;assignment={...rest};}else assignment=null;
 }
 const method=m?{...m,criteria:m.criteria.map((q,i)=>({...q,recommendation:a.lc9?trainerAuditTip(q.position,q.question):RC1_CRITERIA[i]?.recommendation??''}))}:null;
 const old=lookup(db,id),draft=old&&old.person_id===a.personId&&old.schedule_rev===s.rev&&old.assignment_rev===assignment?.rev&&old.method_id===method?.id&&(!a.lc9||JSON.parse(old.payload_json).session_id===d.lesson?.session_id)?{rev:old.rev,audit:JSON.parse(old.payload_json),updated_at:old.updated_at}:null;
 return {day:a.day,lc9:!!a.lc9,plan:{id:s.id,rev:s.rev,date:s.due_on,title:d.title,owner:d.owner},method,assignment,...(a.lc9?{lesson:d.lesson}:{}),draft,draft_revision:old?.rev??0,stale_draft:!!old&&!draft};
}
function fields(f,submit){
 must(exact(f,submit?[...formKeys,'request_id']:formKeys)&&isId(f.schedule_id)&&(f.workplace_id===null||isId(f.workplace_id))&&Number.isSafeInteger(f.expected_revision)&&Number.isSafeInteger(f.expected_draft_revision)&&f.expected_draft_revision>=0&&(!submit||isId(f.request_id)),400,'Неверный запрос назначенного аудита');
}
function validated(db,a,f,submit){
 const o=plannedAuditOptions(db,a,f.schedule_id),x=f.audit,m=o.method,t=o.assignment;
 must(o.plan.rev===f.expected_revision&&o.draft_revision===f.expected_draft_revision,409,'План или черновик изменился; откройте его заново');
 must(t&&m&&exact(x,auditKeys)&&x.assignment_id===t.id&&x.assignment_rev===t.rev&&x.method_id===m.id,409,'Исходный инструктаж или методика изменились');
 if(a.lc9)must(o.lesson?.state==='held'&&isId(o.lesson.session_id)&&x.session_id===o.lesson.session_id,409,'Назначение аудита закреплено за другим занятием TWI');
 must((a.lc9||x.session_id===null&&!submit||t.sessions.some(s=>s.id===x.session_id))&&(x.observed_on===null&&!submit||date(x.observed_on)&&x.observed_on<=a.day)&&text(x.feedback,2000)&&(!submit||x.feedback.trim())&&Array.isArray(x.responses)&&x.responses.length===m.criteria.length,422,'Заполните дату, фактическое наблюдение и обратную связь');
 if(x.session_id&&x.observed_on)must((a.lc9?o.lesson.held_at:t.sessions.find(s=>s.id===x.session_id).held_at).slice(0,10)<=x.observed_on,422,'Наблюдение не может предшествовать фактическому этапу');
 for(const [i,r] of x.responses.entries())must(exact(r,['criterion_id','value','note'])&&r.criterion_id===m.criteria[i].id&&(a.lc9?[null,0,1]:[null,0,1,'not_observed','not_applicable']).includes(r.value)&&text(r.note,2000)&&(!submit||r.value!==null&&(a.lc9||r.value===1||r.note.trim())),422,a.lc9?'Проверьте отметку и пояснение по критерию '+(i+1):'Проверьте ответ и основание вопроса '+(i+1));
 return {o,x};
}
export function savePlannedAuditDraft(db,a,f){
 fields(f,false);const {o,x}=validated(db,a,f,false);
 db.run("CREATE TABLE IF NOT EXISTS "+table+"(schedule_id TEXT PRIMARY KEY REFERENCES schedule_event(id),person_id TEXT NOT NULL REFERENCES person(id),schedule_rev INTEGER NOT NULL CHECK(schedule_rev>0),assignment_rev INTEGER NOT NULL CHECK(assignment_rev>0),method_id TEXT NOT NULL REFERENCES checklist_version(id),rev INTEGER NOT NULL CHECK(rev>0),payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),updated_at TEXT NOT NULL)");
 const rev=o.draft_revision+1;
 db.run("INSERT INTO "+table+" VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(schedule_id) DO UPDATE SET person_id=excluded.person_id,schedule_rev=excluded.schedule_rev,assignment_rev=excluded.assignment_rev,method_id=excluded.method_id,rev=excluded.rev,payload_json=excluded.payload_json,updated_at=excluded.updated_at",[f.schedule_id,a.personId,o.plan.rev,x.assignment_rev,x.method_id,rev,canonical(x),a.at]);
 a.audit('audit.plan.draft',f.schedule_id);return {id:f.schedule_id,rev,state:'draft'};
}
export function submitPlannedAudit(db,a,f,checkPlace=()=>{}){
 fields(f,true);const {s,d}=schedule(db,a,f.schedule_id),digest=createHash('sha256').update(canonical({operation:'audit.plan.submit',request:f})).digest('hex'),old=getReceipt(db,a.accountId,f.request_id,digest);
 if(old){
  must(s.completed_audit_id===old.audit_id&&d.fact?.id===old.audit_id&&d.state==='done',409,'Ранее принятый аудит больше не является действующим результатом плана');
  return {...old,duplicate:true};
 }
 checkPlace();
 const {o,x}=validated(db,a,f,true);
 const recorded=createAudit(db,a,x);
 const completed=changeSchedule(db,a,{id:s.id,expected_revision:o.plan.rev,command:'complete',fields:{fact_id:recorded.id}});
 if(exists(db))db.run('DELETE FROM '+table+' WHERE schedule_id=?',[s.id]);
 const result={id:s.id,rev:completed.rev,audit_id:recorded.id,state:'done'};
 addReceipt(db,a.accountId,f.request_id,digest,result,a.at);
 return result;
}
