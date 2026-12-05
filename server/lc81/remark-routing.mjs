// E3.2. Explicit departmental ownership, without expanding task or
// document authority. Notice recipients are fixed in the transaction;
// every read/delivery resolves their current employment and permissions.
import {one,rows,isId,uuid} from '../../src/core/primitives.js';
import {PilotError} from '../lc74-store.mjs';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
const O='lc835_remark_owner',N='lc835_remark_notice',R='lc834_remark',H='lc834_remark_history',I='lc9_remark_reviewer',Q='lc9_remark_intake';
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v);
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const ownerSchema=[
 "CREATE TABLE IF NOT EXISTS "+O+"(id TEXT PRIMARY KEY,unit_id TEXT NOT NULL REFERENCES org_unit(id),rev INTEGER NOT NULL CHECK(rev>0),account_id TEXT REFERENCES lc81_account(id),person_id TEXT REFERENCES person(id),employment_id TEXT REFERENCES person_assignment(id),actor_id TEXT NOT NULL REFERENCES lc81_account(id),note TEXT NOT NULL,changed_at TEXT NOT NULL,UNIQUE(unit_id,rev),CHECK((account_id IS NULL)=(person_id IS NULL)),CHECK((person_id IS NULL)=(employment_id IS NULL)));",
 "CREATE INDEX IF NOT EXISTS lc835_remark_owner_unit ON "+O+"(unit_id,rev DESC);"
].join('\n');
// Do not create the notice foreign keys until the remark schema exists.
const noticeSchema=[
 "CREATE TABLE IF NOT EXISTS "+N+"(id TEXT PRIMARY KEY,remark_id TEXT NOT NULL REFERENCES "+R+"(id),kind TEXT NOT NULL CHECK(kind IN('remark_assigned','remark_review','remark_accepted','remark_rejected','remark_task')),assignment_id TEXT REFERENCES "+O+"(id),history_id TEXT REFERENCES "+H+"(id),account_id TEXT NOT NULL REFERENCES lc81_account(id),person_id TEXT NOT NULL REFERENCES person(id),employment_id TEXT NOT NULL REFERENCES person_assignment(id),basis TEXT NOT NULL UNIQUE,occurred_at TEXT NOT NULL,read_at TEXT,CHECK((kind='remark_assigned')=(assignment_id IS NOT NULL)),CHECK((history_id IS NULL)=(assignment_id IS NOT NULL)));",
 "CREATE INDEX IF NOT EXISTS lc835_remark_notice_account ON "+N+"(account_id,occurred_at,id);",
 "CREATE INDEX IF NOT EXISTS lc835_remark_notice_target ON "+N+"(remark_id,account_id);"
].join('\n');
const resource=unit=>({data:{},self:null,units:[unit],assigned:[]});
export function remarkReviewer(a,unit){
 return !!a?.personId&&!!a.read('org.read',unit)&&a.allows('task.create',unit,resource(unit))&&a.allows('task.read',unit,resource(unit));
}
const latest=(db,unit)=>exists(db,O)?one(db,'SELECT * FROM '+O+' o WHERE unit_id=?'+(exists(db,I)?' AND NOT EXISTS(SELECT 1 FROM '+I+' i WHERE i.assignment_id=o.id)':'')+' ORDER BY rev DESC LIMIT 1',[unit]):null;
const nextOwnerRev=(db,unit)=>one(db,'SELECT coalesce(max(rev),0)+1 n FROM '+O+' WHERE unit_id=?',[unit]).n;
const individual=(db,id)=>exists(db,I)?one(db,'SELECT o.* FROM '+I+' i JOIN '+O+' o ON o.id=i.assignment_id WHERE i.remark_id=? ORDER BY o.rev DESC LIMIT 1',[id]):null;
const individualRows=(db,id)=>exists(db,I)?rows(db,'SELECT o.* FROM '+I+' i JOIN '+O+' o ON o.id=i.assignment_id WHERE i.remark_id=? ORDER BY o.rev',[id]):[];
// New submissions are marked independently of any old departmental default.
// No backfill or replacement of historical remark, assignment, or notice IDs.
export const remarkIntake=(db,r)=>exists(db,Q)&&one(db,'SELECT * FROM '+Q+' WHERE remark_id=?',[r.id]);
const current=(db,r)=>individual(db,r.id)||(remarkIntake(db,r)?null:latest(db,r.unit_id));
const pending=r=>['new','review'].includes(r.state);
const fields='id,unit_id,kind,account_id,person_id,employment_id,context_label,state,rev';
const getRemark=(db,id)=>exists(db,R)&&isId(id)?one(db,'SELECT '+fields+' FROM '+R+' WHERE id=?',[id]):null;
function liveOwner(o,unit,accessFor,intake=false){
 const a=o?.account_id&&accessFor(o.account_id);
 return o&&a&&a.personId===o.person_id&&a.employmentId===o.employment_id&&remarkReviewer(a,unit)&&(!intake||a.intakeEligible?.(unit))?o:null;
}
const live=(db,unit,accessFor)=>liveOwner(latest(db,unit),unit,accessFor);
const liveRemark=(db,r,accessFor)=>liveOwner(current(db,r),r.unit_id,accessFor,!!remarkIntake(db,r));
const intakeEligible=(a,r)=>r.person_id!==a.personId&&remarkReviewer(a,r.unit_id)&&!!a.intakeEligible?.(r.unit_id);
export function canTakeRemark(db,a,r){
 return !!remarkIntake(db,r)&&r.state==='new'&&!current(db,r)&&intakeEligible(a,r);
}
export function canAssignRemark(db,a,r){
 if(!isCleanLc9(db)||!pending(r)||r.person_id===a.personId||!remarkReviewer(a,r.unit_id))return false;
 if(!remarkIntake(db,r))return true;
 // The initial decision is a claim, not a unilateral assignment. Only
 // the current claimant may explicitly hand off, or an eligible reviewer
 // may recover a recorded but no longer valid assignment.
 const o=current(db,r),live=liveRemark(db,r,a.accessFor);
 return !!o&&r.state==='review'&&intakeEligible(a,r)&&(!live||live.account_id===a.accountId&&live.person_id===a.personId&&live.employment_id===a.employmentId);
}
export function assignedRemarkReviewer(db,a,r){
 const o=liveRemark(db,r,a.accessFor);
 return o&&o.account_id===a.accountId&&o.person_id===a.personId&&o.employment_id===a.employmentId&&r.person_id!==a.personId?o:null;
}
export function remarkRoutingInfo(db,a,r){
 const clean=isCleanLc9(db),intake=!!remarkIntake(db,r),closed=['accepted','rejected','task'].includes(r.state);
 if(!pending(r)&&!(clean&&r.state==='accepted')&&!(intake&&closed))return null;
 const recorded=current(db,r),live=liveRemark(db,r,a.accessFor),o=intake&&closed?recorded:live;
 const mine=!!o?.account_id&&o.account_id===a.accountId&&o.person_id===a.personId&&o.employment_id===a.employmentId;
 const extra=clean?{assignment_id:recorded?.id??null,...(intake?{intake:true}:{})}:{};
 if(!o?.account_id||o.person_id===r.person_id)return {state:'unassigned',mine:false,name:null,...extra};
 const p=a.read('person.read_basic',o.person_id)||a.read('person.read_directory',o.person_id);
 // The reviewer's name is part of the already authorized remark, not an
 // additional directory permission. Restrict the fallback to reviewers.
 const name=p?.data.display_name??(intake&&remarkReviewer(a,r.unit_id)?one(db,'SELECT display_name FROM person WHERE id=?',[o.person_id])?.display_name:null);
 return {state:'assigned',mine,name:mine?'Вы':name??null,...extra};
}
export function remarkReviewerChoices(db,a,r){
 if(!canAssignRemark(db,a,r))return [];
 return candidates(db,a,r.unit_id,!!remarkIntake(db,r)).filter(x=>x.person_id!==r.person_id).map(({account_id,name})=>({account_id,name}));
}
export function remarkReviewerHistory(db,a,r){
 const name=id=>id===a.personId?'Вы':(a.read('person.read_basic',id)||a.read('person.read_directory',id))?.data.display_name??'Уполномоченный сотрудник';
 return individualRows(db,r.id).map(o=>({at:o.changed_at,actor:name(one(db,'SELECT person_id FROM lc81_account WHERE id=?',[o.actor_id])?.person_id),recipient:o.person_id?name(o.person_id):'Не назначен',note:o.note}));
}
export function assignRemarkReviewer(db,a,r,f){
 must(r&&canAssignRemark(db,a,r),403,'Назначение разбора недоступно');
 must(exact(f,['id','expected_revision','expected_assignment_id','account_id','note'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&(f.expected_assignment_id===null||isId(f.expected_assignment_id))&&(f.account_id===null||isId(f.account_id))&&text(f.note,500),400,'Укажите адресата и основание назначения');
 const old=current(db,r);
 must(r.rev===f.expected_revision&&(old?.id??null)===f.expected_assignment_id,409,'Замечание или назначение изменилось');
 const c=f.account_id===null?null:candidates(db,a,r.unit_id,!!remarkIntake(db,r)).find(x=>x.account_id===f.account_id&&x.person_id!==r.person_id);
 must(f.account_id===null||c,403,'У адресата нет действующего права на разбор этого замечания');
 must((old?.account_id??null)!==f.account_id||(old?.employment_id??null)!==(c?.employment_id??null),409,'Это назначение уже зарегистрировано');
 return writeIndividual(db,a,r,c,f.note.trim(),true);
}
function writeIndividual(db,a,r,c,note,notify){
 db.run(ownerSchema);db.run('CREATE TABLE IF NOT EXISTS '+I+'(assignment_id TEXT PRIMARY KEY REFERENCES '+O+'(id),remark_id TEXT NOT NULL REFERENCES '+R+'(id)); CREATE INDEX IF NOT EXISTS lc9_remark_reviewer_target ON '+I+'(remark_id);');
 const o={id:uuid(),unit_id:r.unit_id,rev:nextOwnerRev(db,r.unit_id),account_id:c?.account_id??null,person_id:c?.person_id??null,employment_id:c?.employment_id??null};
 db.run('INSERT INTO '+O+' VALUES(?,?,?,?,?,?,?,?,?)',[o.id,o.unit_id,o.rev,o.account_id,o.person_id,o.employment_id,a.accountId,note,a.at]);
 db.run('INSERT INTO '+I+' VALUES(?,?)',[o.id,r.id]);a.audit('remark.reviewer.assign',o.id);
 if(notify)assignNotice(db,r,o,a.at);return o.id;
}
export function claimRemarkReviewer(db,a,r){
 must(canTakeRemark(db,a,r),409,'Замечание уже взято или полномочия изменились');
 const intake=remarkIntake(db,r);
 const notified=exists(db,N)&&one(db,'SELECT id FROM '+N+' WHERE basis=?',['intake:'+intake.history_id+':'+a.accountId]);
 // Reuse the initial signal for this claimant; a newly eligible reviewer
 // without a signal receives the ordinary assignment notice.
 return writeIndividual(db,a,r,{account_id:a.accountId,person_id:a.personId,employment_id:a.employmentId},'Первое взятие замечания в рассмотрение',!notified);
}
function insert(db,r,kind,recipient,at,assignment=null,history=null,explicitBasis=null){
 db.run(ownerSchema);db.run(noticeSchema);
 const basis=explicitBasis??(assignment?'assignment:'+assignment+':'+r.id:'history:'+history);
 db.run('INSERT OR IGNORE INTO '+N+'(id,remark_id,kind,assignment_id,history_id,account_id,person_id,employment_id,basis,occurred_at,read_at) VALUES(?,?,?,?,?,?,?,?,?,?,NULL)',[uuid(),r.id,kind,assignment,history,recipient.account_id,recipient.person_id,recipient.employment_id,basis,at]);
}
function assignNotice(db,r,o,at){
 if(o?.account_id&&pending(r)&&o.person_id!==r.person_id)insert(db,r,'remark_assigned',o,at,o.id);
}
export function captureRemarkTransition(db,a,r,command,historyId){
 if(command==='submit'){
  if(!isCleanLc9(db)){assignNotice(db,r,liveRemark(db,r,a.accessFor),a.at);return}
  // The existing journal keeps its IDs, read flags, watermarks and
  // snapshot semantics. Its history-kind storage is reused with a
  // distinct intake basis, projected as remark_received (not a task).
  db.run('CREATE TABLE IF NOT EXISTS '+Q+'(remark_id TEXT PRIMARY KEY REFERENCES '+R+'(id),history_id TEXT NOT NULL UNIQUE REFERENCES '+H+'(id));');
  db.run('INSERT INTO '+Q+' VALUES(?,?)',[r.id,historyId]);
  for(const c of candidates(db,a,r.unit_id,true))if(c.person_id!==r.person_id)insert(db,r,'remark_review',c,a.at,null,historyId,'intake:'+historyId+':'+c.account_id);
  return;
 }
 const kind={take:'remark_review',accept:'remark_accepted',reject:'remark_rejected',task:'remark_task'}[command];
 if(kind)insert(db,r,kind,r,a.at,null,historyId);
}
function unitView(db,admin,unit){
 const u=admin.siteRead('org.read',unit)?.data;
 must(u,404,'Подразделение недоступно');return u;
}
function candidates(db,admin,unit,intake=false){
 return rows(db,"SELECT a.id,a.person_id,p.display_name name FROM lc81_account a JOIN person p ON p.id=a.person_id WHERE a.state='active' AND a.bootstrap=0 AND p.archived=0 ORDER BY p.display_name,a.id").flatMap(c=>{
  const a=admin.accessFor(c.id);
  return a?.employmentId&&remarkReviewer(a,unit)&&(!intake||a.intakeEligible?.(unit))?[{account_id:c.id,person_id:c.person_id,employment_id:a.employmentId,name:c.name}]:[];
 });
}
function status(db,admin,unit){
 const u=unitView(db,admin,unit),o=latest(db,unit),v=live(db,unit,admin.accessFor);
 const pendingRows=exists(db,R)?rows(db,"SELECT "+fields+" FROM "+R+" WHERE unit_id=? AND state IN('new','review')",[unit]):[];
 const name=o?.person_id?one(db,'SELECT display_name FROM person WHERE id=?',[o.person_id])?.display_name:null;
 return {unit_id:u.id,code:u.code,name:u.name,rev:o?.rev??0,account_id:v?.account_id??null,configured_name:name??null,state:v?'active':o?.account_id?'invalid':'unassigned',pending:pendingRows.length,unrouted:pendingRows.filter(r=>{const assigned=liveRemark(db,r,admin.accessFor);return !assigned||r.person_id===assigned.person_id}).length,note:o?.note??null};
}
export function remarkRoutingAdmin(db,admin,unit=null){
 if(unit!==null){must(isId(unit),400,'Выберите подразделение');return {...status(db,admin,unit),choices:candidates(db,admin,unit).map(({account_id,name})=>({account_id,name}))}}
 return {items:rows(db,'SELECT id FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>admin.siteRead('org.read',x.id)).map(x=>status(db,admin,x.id))};
}
export function setRemarkRouting(db,admin,f){
 must(exact(f,['unit_id','expected_revision','account_id','note'])&&isId(f.unit_id)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0&&(f.account_id===null||isId(f.account_id))&&text(f.note,500),400,'Укажите подразделение и основание назначения');
 unitView(db,admin,f.unit_id);
 const old=latest(db,f.unit_id);
 must((old?.rev??0)===f.expected_revision,409,'Ответственный изменён, обновите карточку');
 const c=f.account_id===null?null:candidates(db,admin,f.unit_id).find(x=>x.account_id===f.account_id);
 must(f.account_id===null||c,403,'У сотрудника нет действующих полномочий на рассмотрение этого подразделения');
 must(!old||old.account_id!==f.account_id||old.employment_id!==(c?.employment_id??null),409,'Это назначение уже зарегистрировано');
 db.run(ownerSchema);
 const o={id:uuid(),unit_id:f.unit_id,rev:nextOwnerRev(db,f.unit_id),account_id:c?.account_id??null,person_id:c?.person_id??null,employment_id:c?.employment_id??null};
 db.run('INSERT INTO '+O+' VALUES(?,?,?,?,?,?,?,?,?)',[o.id,o.unit_id,o.rev,o.account_id,o.person_id,o.employment_id,admin.accountId,f.note.trim(),admin.at]);
 admin.audit('remark.routing.assign',o.id);
 // Explicit adoption of the current open queue, not a periodic replay
 // of historic decisions. Old assignment notices become invisible.
 if(c&&exists(db,R))for(const r of rows(db,"SELECT "+fields+" FROM "+R+" WHERE unit_id=? AND state IN('new','review') ORDER BY submitted_at,id",[o.unit_id]))if(!individual(db,r.id)&&!remarkIntake(db,r))assignNotice(db,r,o,admin.at);
 return status(db,admin,f.unit_id);
}
export function remarkNoticeRows(db,a,id=null){
 return exists(db,N)&&a.personId?rows(db,"SELECT *,rowid ordinal,'remark' source FROM "+N+" WHERE account_id=?"+(id?' AND id=?':'')+' ORDER BY occurred_at DESC,id DESC',[a.accountId,...(id?[id]:[])]):[];
}
export function remarkNoticeWatermark(db){return exists(db,N)?one(db,'SELECT coalesce(max(rowid),0) n FROM '+N).n:0}
export function remarkNoticeAnchor(db,a,id){return exists(db,N)?one(db,'SELECT rowid ordinal FROM '+N+' WHERE id=? AND account_id=?',[id,a.accountId]):null}
export function markRemarkRead(db,a,id){db.run('UPDATE '+N+' SET read_at=coalesce(read_at,?) WHERE id=? AND account_id=?',[a.at,id,a.accountId])}
export function remarkNoticeOwner(db,id){return exists(db,N)?one(db,'SELECT account_id,person_id FROM '+N+' WHERE id=?',[id]):null}
const labels={remark_assigned:'Поступило замечание на рассмотрение',remark_review:'Замечание взято в рассмотрение',remark_accepted:'Замечание принято к улучшению',remark_rejected:'Замечание отклонено',remark_task:'По замечанию создано мероприятие'};
const states={new:'Новое',review:'На рассмотрении',accepted:'Принято к улучшению',rejected:'Отклонено',task:'Создано мероприятие'};
const commands={remark_review:'take',remark_accepted:'accept',remark_rejected:'reject',remark_task:'task'};
export function remarkNoticeView(db,a,n){
 if(!a.personId||n.account_id!==a.accountId||n.person_id!==a.personId||a.employmentFor(a.personId)!==n.employment_id)return null;
 const r=getRemark(db,n.remark_id);if(!r||!states[r.state])return null;
 if(n.basis.startsWith('intake:')){
  const q=remarkIntake(db,r),recipient=a.remarkActor(a.accountId);
  if(!q||n.kind!=='remark_review'||n.history_id!==q.history_id||n.basis!=='intake:'+q.history_id+':'+a.accountId||!recipient||recipient.employmentId!==n.employment_id||!intakeEligible(recipient,r))return null;
  const waiting=r.state==='new'&&!current(db,r),owner=liveRemark(db,r,a.remarkActor);
  const name=owner?.person_id?one(db,'SELECT display_name FROM person WHERE id=?',[owner.person_id])?.display_name:null;
  return {kind:'remark_received',label:'Поступило замечание к СОП / рабочему месту',title:r.context_label,reason:waiting?'Откройте замечание. Ответственный — тот, кто первым возьмёт его в рассмотрение.':name?'Ответственный: '+name:'Состояние и итог доступны в карточке замечания',due_on:null,overdue:false,pending:false,state:states[r.state],route:{type:'remark',id:r.id},category:'remarks',deliverable:waiting,email_current:waiting};
 }
 let action=false,deliverable=false;
 if(n.kind==='remark_assigned'){
  const o=liveRemark(db,r,a.remarkActor);
  if(!o||o.id!==n.assignment_id||o.account_id!==a.accountId||r.person_id===a.personId||!pending(r))return null;
  action=deliverable=true;
 }else{
  if(r.person_id!==a.personId||r.account_id!==a.accountId||r.employment_id!==n.employment_id)return null;
  const h=one(db,'SELECT remark_id,command,rev FROM '+H+' WHERE id=?',[n.history_id]);
  if(!h||h.remark_id!==r.id||h.command!==commands[n.kind])return null;
  deliverable=h.rev===r.rev;
 }
 return {label:labels[n.kind],title:r.context_label,reason:action?'Вы назначены ответственным за рассмотрение замечаний подразделения':'Решение по вашему замечанию зарегистрировано',due_on:null,overdue:false,pending:action,state:states[r.state],route:{type:'remark',id:r.id,...(action&&isCleanLc9(db)?{remark_assignment:n.assignment_id}:{})},category:'remarks',deliverable,email_current:deliverable};
}
export function checkRemarkRoutingIntegrity(db){
 if(exists(db,O))for(const o of rows(db,'SELECT * FROM '+O)){
  const a=one(db,'SELECT person_id FROM lc81_account WHERE id=?',[o.account_id]),e=one(db,'SELECT person_id FROM person_assignment WHERE id=?',[o.employment_id]),actor=one(db,'SELECT bootstrap FROM lc81_account WHERE id=?',[o.actor_id]);
  const i=exists(db,I)?one(db,'SELECT remark_id FROM '+I+' WHERE assignment_id=?',[o.id]):null,r=i&&getRemark(db,i.remark_id);
  must(isId(o.id)&&(i?actor?.bootstrap===0&&r?.unit_id===o.unit_id&&(!o.person_id||r.person_id!==o.person_id):actor?.bootstrap===1)&&instant(o.changed_at)&&text(o.note,500)&&(!o.account_id||a?.person_id===o.person_id&&e?.person_id===o.person_id),503,'Повреждено назначение ответственного за замечания');
 }
 if(exists(db,Q))for(const q of rows(db,'SELECT * FROM '+Q)){
  const r=getRemark(db,q.remark_id),h=one(db,'SELECT * FROM '+H+' WHERE id=?',[q.history_id]);
  must(isCleanLc9(db)&&r&&h?.remark_id===r.id&&h.command==='submit'&&h.actor_id===r.account_id&&h.rev===2,503,'Повреждён исходный сигнал замечания');
 }
 if(!exists(db,N))return;
 for(const n of rows(db,'SELECT * FROM '+N)){
  const r=getRemark(db,n.remark_id),a=one(db,'SELECT person_id FROM lc81_account WHERE id=?',[n.account_id]),e=one(db,'SELECT person_id FROM person_assignment WHERE id=?',[n.employment_id]);
  let valid=false;
  if(n.basis.startsWith('intake:')){
   const q=r&&remarkIntake(db,r),h=one(db,'SELECT * FROM '+H+' WHERE id=?',[n.history_id]);
   valid=!!q&&n.kind==='remark_review'&&n.assignment_id===null&&n.person_id!==r.person_id&&q.history_id===n.history_id&&h?.remark_id===r.id&&h.command==='submit'&&h.actor_id===r.account_id&&n.basis==='intake:'+h.id+':'+n.account_id;
  }else if(n.kind==='remark_assigned'){
   const o=one(db,'SELECT * FROM '+O+' WHERE id=?',[n.assignment_id]);
   const i=exists(db,I)?one(db,'SELECT remark_id FROM '+I+' WHERE assignment_id=?',[n.assignment_id]):null;
   valid=!!r&&(!i||i.remark_id===r.id)&&o?.unit_id===r.unit_id&&o.account_id===n.account_id&&o.person_id===n.person_id&&o.employment_id===n.employment_id&&r.person_id!==n.person_id&&n.basis==='assignment:'+o.id+':'+r.id;
  }else{
   const h=one(db,'SELECT * FROM '+H+' WHERE id=?',[n.history_id]);
   valid=!!r&&r.account_id===n.account_id&&r.person_id===n.person_id&&r.employment_id===n.employment_id&&h?.remark_id===r.id&&h.command===commands[n.kind]&&n.basis==='history:'+h.id;
  }
  must(valid&&a?.person_id===n.person_id&&e?.person_id===n.person_id&&isId(n.id)&&instant(n.occurred_at)&&(!n.read_at||instant(n.read_at)&&n.read_at>=n.occurred_at),503,'Повреждено уведомление о замечании');
 }
}
