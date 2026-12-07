// LC9.4B3: one production-calendar policy and one explicitly assigned
// accountable recipient per unit. Reminders are projections, not extra tasks.
import {one,rows,isId,uuid} from '../../src/core/primitives.js';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=v=>typeof v==='string'&&/^[2-9]\d{3}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const monthValid=m=>typeof m==='string'&&/^[2-9]\d{3}-(0[1-9]|1[0-2])$/.test(m);
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const nextMonth=m=>{const d=new Date(m+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);return d.toISOString().slice(0,7)};
const cal='lc9_matrix_calendar_day',owners='lc9_matrix_responsible',period='lc9_matrix_period';
const exists=(db,t)=>!!db&&!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const unitResource=id=>({data:{},self:null,units:[id],assigned:[]});
const readUnit=(a,id)=>!!a?.read('org.read',id)&&a.scope('matrix.read',id,unitResource(id));
export const canPrepareMatrixUnit=(a,id)=>!!a?.personId&&readUnit(a,id)&&a.allows('matrix.create',id,unitResource(id))&&a.allows('matrix.detail',id,unitResource(id));
const canManageOwner=(a,id)=>canPrepareMatrixUnit(a,id)&&a.allows('matrix.retire',id,unitResource(id));
const readablePerson=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
const latestDay=(db,d)=>exists(db,cal)?one(db,'SELECT * FROM '+cal+' WHERE day=? ORDER BY rev DESC LIMIT 1',[d]):null;
const latestOwner=(db,id)=>exists(db,owners)?one(db,'SELECT * FROM '+owners+' WHERE unit_id=? ORDER BY rev DESC LIMIT 1',[id]):null;
function ensureCalendar(db){
 db.run("CREATE TABLE IF NOT EXISTS "+cal+"(id TEXT PRIMARY KEY,day TEXT NOT NULL,rev INTEGER NOT NULL CHECK(rev>0),kind TEXT NOT NULL CHECK(kind IN('work','rest','default')),reason TEXT NOT NULL,actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,UNIQUE(day,rev));"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_calendar_no_update BEFORE UPDATE ON "+cal+" BEGIN SELECT RAISE(ABORT,'immutable calendar event'); END;"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_calendar_no_delete BEFORE DELETE ON "+cal+" BEGIN SELECT RAISE(ABORT,'immutable calendar event'); END;");
}
function ensureOwners(db){
 db.run("CREATE TABLE IF NOT EXISTS "+owners+"(id TEXT PRIMARY KEY,unit_id TEXT NOT NULL REFERENCES org_unit(id),rev INTEGER NOT NULL CHECK(rev>0),account_id TEXT REFERENCES lc81_account(id),person_id TEXT REFERENCES person(id),employment_id TEXT REFERENCES person_assignment(id),reason TEXT NOT NULL,actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,CHECK((account_id IS NULL AND person_id IS NULL AND employment_id IS NULL) OR (account_id IS NOT NULL AND person_id IS NOT NULL AND employment_id IS NOT NULL)),UNIQUE(unit_id,rev));"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_owner_no_update BEFORE UPDATE ON "+owners+" BEGIN SELECT RAISE(ABORT,'immutable matrix responsible'); END;"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_owner_no_delete BEFORE DELETE ON "+owners+" BEGIN SELECT RAISE(ABORT,'immutable matrix responsible'); END;");
}
export function matrixWorkingDay(db,day){
 must(date(day),400,'Некорректная дата календаря');
 const row=latestDay(db,day),weekday=new Date(day+'T00:00:00Z').getUTCDay();
 return row?.kind==='work'||row?.kind!=='rest'&&weekday!==0&&weekday!==6;
}
// Keep the previous public signature used by B1 tests; db is optional.
export function matrixPreparationStart(month,weekdays=3,db=null){
 must(monthValid(month)&&Number.isSafeInteger(weekdays)&&weekdays>=0&&weekdays<=15,400,'Неверный месяц или срок подготовки матрицы');
 let d=month+'-01',steps=0;
 while(weekdays){must(++steps<=550,409,'Не хватает рабочих дней для подготовки матрицы');d=plus(d,-1);if(matrixWorkingDay(db,d))weekdays--}
 return d;
}
export function matrixReviewDue(db,month){
 must(monthValid(month),400,'Некорректный месяц');
 let d=month+'-01';
 while(d.slice(0,7)===month){if(matrixWorkingDay(db,d))return d;d=plus(d,1)}
 throw new PilotError(409,'В месяце отсутствуют рабочие дни');
}
export function matrixCalendarView(db,clock,from,to,canManage){
 must(date(from)&&date(to)&&from<=to&&Date.parse(to)-Date.parse(from)<=366*86400000,400,'Выберите период календаря не более года');
 const days=exists(db,cal)?rows(db,'SELECT c.day,c.rev,c.kind,c.reason,c.changed_at FROM '+cal+' c WHERE c.day BETWEEN ? AND ? AND c.rev=(SELECT max(x.rev) FROM '+cal+' x WHERE x.day=c.day) ORDER BY c.day',[from,to]):[];
 return {day:clock.day,from,to,configured:clock.configured,can_manage:!!canManage,default_week:'Пн–Пт',days};
}
export function changeMatrixCalendar(db,clock,actor,f,audit){
 must(clock.configured,409,'Сначала закрепите часовой пояс предприятия');
 must(exact(f,['day','expected_revision','kind','reason'])&&date(f.day)&&f.day>=clock.day&&f.day<=plus(clock.day,730)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0&&['work','rest','default'].includes(f.kind)&&typeof f.reason==='string'&&f.reason.trim()&&f.reason.length<=500,400,'Укажите текущую или будущую дату (до двух лет), режим и основание');
 const old=latestDay(db,f.day);
 must((old?.rev??0)===f.expected_revision,409,'Дата изменена; обновите календарь');
 if((old?.kind??'default')===f.kind)return {rev:old?.rev??0};
 ensureCalendar(db);const id=uuid(),rev=(old?.rev??0)+1;
 db.run('INSERT INTO '+cal+' VALUES(?,?,?,?,?,?,?)',[id,f.day,rev,f.kind,f.reason.trim(),actor,clock.at]);
 // Reject a calendar with no working day in the affected month; the whole
 // command is transactional. Do not silently invent holidays or shift work.
 matrixReviewDue(db,f.day.slice(0,7));
 audit('matrix.calendar.change',id);return {rev};
}
function activeEmployment(db,person,day){
 const p=one(db,'SELECT id FROM person WHERE id=? AND archived=0',[person]);if(!p)return null;
 const all=rows(db,'SELECT id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,\'9999-12-31\')>=?',[person,day,day]);
 return all.length===1?all[0].id:null;
}
function candidate(db,a,unit,id){
 const q=one(db,"SELECT id,person_id,credential_revision FROM lc81_account WHERE id=? AND state='active' AND bootstrap=0",[id]);
 if(!q||!q.person_id)return null;
 const e=activeEmployment(db,q.person_id,a.day),p=readablePerson(a,q.person_id);
 const other=a.actorAccess?.(q.id,q.credential_revision);
 return e&&p&&canPrepareMatrixUnit(other,unit)?{account_id:q.id,person_id:q.person_id,employment_id:e,name:p.data.display_name}:null;
}
function liveOwner(db,unit,day){
 const o=latestOwner(db,unit);if(!o?.account_id)return null;
 const q=one(db,"SELECT id,person_id,credential_revision FROM lc81_account WHERE id=? AND state='active' AND bootstrap=0",[o.account_id]);
 return q?.person_id===o.person_id&&activeEmployment(db,o.person_id,day)===o.employment_id?{...o,credential_revision:q.credential_revision}:null;
}
const currentOwner=(db,a,unit)=>{const o=liveOwner(db,unit,a.day);return o&&canPrepareMatrixUnit(a.actorAccess?.(o.account_id,o.credential_revision),unit)?o:null};
export function matrixResponsibleView(db,a,unit){
 must(isId(unit)&&readUnit(a,unit),404,'Подразделение недоступно');
 const old=latestOwner(db,unit),o=currentOwner(db,a,unit),manage=canManageOwner(a,unit),mine=o?.person_id===a.personId&&!!a.personId;
 const name=o&&(mine||manage)?readablePerson(a,o.person_id)?.data.display_name??null:null;
 const choices=manage?rows(db,"SELECT id FROM lc81_account WHERE state='active' AND bootstrap=0 ORDER BY id").flatMap(x=>{const v=candidate(db,a,unit,x.id);return v?[{account_id:v.account_id,name:v.name}]:[]}):[];
 choices.sort((x,y)=>x.name.localeCompare(y.name,'ru')||x.account_id.localeCompare(y.account_id));
 return {rev:old?.rev??0,state:o?'assigned':old?.account_id?'invalid':'unassigned',name,account_id:(mine||manage&&choices.some(c=>c.account_id===o?.account_id))?o?.account_id??null:null,can_assign:manage,choices,reason:manage?old?.reason??null:null};
}
export function changeMatrixResponsible(db,a,f){
 must(exact(f,['unit_id','expected_revision','account_id','reason'])&&isId(f.unit_id)&&(f.account_id===null||isId(f.account_id))&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0&&typeof f.reason==='string'&&f.reason.trim()&&f.reason.length<=500,400,'Укажите подразделение, ответственного и основание');
 must(canManageOwner(a,f.unit_id),403,'Назначение ответственного за матрицу недоступно');
 const old=latestOwner(db,f.unit_id);
 must((old?.rev??0)===f.expected_revision,409,'Ответственный изменён; откройте период заново');
 const c=f.account_id&&candidate(db,a,f.unit_id,f.account_id);
 must(f.account_id===null||c,403,'У пользователя нет действующих полномочий на подготовку полного листа подразделения');
 if((old?.account_id??null)===f.account_id&&(old?.employment_id??null)===(c?.employment_id??null))return matrixResponsibleView(db,a,f.unit_id);
 ensureOwners(db);const id=uuid();
 db.run('INSERT INTO '+owners+' VALUES(?,?,?,?,?,?,?,?,?)',[id,f.unit_id,(old?.rev??0)+1,c?.account_id??null,c?.person_id??null,c?.employment_id??null,f.reason.trim(),a.accountId,a.at]);
 a.audit('matrix.responsible.assign',id);return matrixResponsibleView(db,a,f.unit_id);
}
const pending=(db,day)=>exists(db,period)?rows(db,'SELECT p.* FROM '+period+' p JOIN org_unit u ON u.id=p.unit_id AND u.archived=0 WHERE p.matrix_id IS NULL AND p.month IN (?,?) ORDER BY p.month,p.unit_id',[day.slice(0,7),nextMonth(day.slice(0,7))]):[];
function ownPending(db,a,r){
 if(!a?.personId||!canPrepareMatrixUnit(a,r.unit_id))return false;
 const o=liveOwner(db,r.unit_id,a.day);return o?.account_id===a.accountId&&o.person_id===a.personId;
}
export function ownMatrixPlanAvailable(db,a){return !!a?.clockConfigured&&pending(db,a.day).some(r=>ownPending(db,a,r))}
export function matrixPlanItems(db,a,q,personal){
 if(!a?.clockConfigured)return [];
 return pending(db,a.day).flatMap(r=>{
  const due=matrixReviewDue(db,r.month),o=currentOwner(db,a,r.unit_id);
  if(due>q.to||due<q.from&&!(q.mode==='plan'&&due<a.day)||q.person_id&&q.person_id!==o?.person_id)return [];
  if(personal?!ownPending(db,a,r):!readUnit(a,r.unit_id)||!a.scope('calendar.read',r.unit_id,unitResource(r.unit_id)))return [];
  const title=a.read('org.read',r.unit_id)?.data.name;if(!title)return [];
  return [{key:'matrix_period:'+r.id,date:due,type:'Месячная матрица',title:title+' · '+r.month,owner:o?readablePerson(a,o.person_id)?.data.display_name??null:null,state:o?'Требуется проверка и подтверждение':'Нет действующего ответственного',pending:true,overdue:due<a.day,route:{type:'matrix_period',id:r.id},...(a.calendarFilter?{calendar_filter:a.calendarFilter(r.unit_id,unitResource(r.unit_id),[o?.person_id])}:{})}];
 });
}
export function matrixReminderTargets(db,clock,until){
 if(!clock.configured||!until)return [];
 return pending(db,clock.day).flatMap(r=>{
  const o=liveOwner(db,r.unit_id,clock.day),due=matrixReviewDue(db,r.month);
  return o&&due<=until?[{kind:'matrix_period_due',target_id:r.id,stage:o.employment_id,basis:due,person_id:o.person_id,account_id:o.account_id}]:[];
 });
}
export function matrixReminderView(db,a,j){
 if(!a?.clockConfigured||!a.personId||j.person_id!==a.personId||j.account_id!==a.accountId)return null;
 const r=pending(db,a.day).find(p=>p.id===j.target_id),o=r&&liveOwner(db,r.unit_id,a.day);
 if(!r||!o||o.employment_id!==j.stage||!ownPending(db,a,r)||matrixReviewDue(db,r.month)!==j.basis)return null;
 const unit=a.read('org.read',r.unit_id)?.data.name;if(!unit)return null;
 const overdue=j.basis<a.day;
 // Internal inbox only: external transport requires a separate policy review.
 return {label:overdue?'Просрочена проверка матрицы':'Требуется проверка месячной матрицы',title:unit+' · '+r.month,reason:'Вы назначены ответственным за месячный лист. Подтверждение возможно в соответствующем месяце.',due_on:j.basis,pending:true,overdue,state:overdue?'Просрочено':'Черновик',category:'matrix',deliverable:false,route:{type:'matrix_period',id:r.id}};
}
export function matrixReminderEvidence(db,j,r){
 return !!r&&exists(db,owners)&&!!one(db,'SELECT id FROM '+owners+' WHERE unit_id=? AND account_id=? AND person_id=? AND employment_id=?',[r.unit_id,j.account_id,j.person_id,j.stage]);
}
export function checkMatrixCycleIntegrity(db){
 if(exists(db,cal)){
  const prev=new Map();for(const r of rows(db,'SELECT * FROM '+cal+' ORDER BY day,rev')){
   must(isId(r.id)&&date(r.day)&&['work','rest','default'].includes(r.kind)&&r.rev===(prev.get(r.day)??0)+1&&r.reason.trim()&&r.reason.length<=500&&Number.isFinite(Date.parse(r.changed_at)),503,'Повреждён календарь матриц');
   prev.set(r.day,r.rev);
  }
  for(const m of new Set([...prev.keys()].map(d=>d.slice(0,7))))matrixReviewDue(db,m);
 }
 if(exists(db,owners)){
  const prev=new Map();for(const r of rows(db,'SELECT * FROM '+owners+' ORDER BY unit_id,rev')){
   const p=r.account_id&&one(db,'SELECT person_id FROM lc81_account WHERE id=?',[r.account_id]),e=r.employment_id&&one(db,'SELECT person_id FROM person_assignment WHERE id=?',[r.employment_id]);
   must(isId(r.id)&&isId(r.unit_id)&&r.rev===(prev.get(r.unit_id)??0)+1&&r.reason.trim()&&r.reason.length<=500&&Number.isFinite(Date.parse(r.changed_at))&&(r.account_id===null?r.person_id===null&&r.employment_id===null:p?.person_id===r.person_id&&e?.person_id===r.person_id),503,'Повреждён журнал ответственных за матрицу');
   prev.set(r.unit_id,r.rev);
  }
 }
}
