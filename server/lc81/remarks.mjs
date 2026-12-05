// E3 workplace feedback, private to the protected checkpoint. The report
// references the actually viewed revision; it is not a document edit or a fact
// of training, familiarization, audit, admission or completed work.
import {one,rows,isId,uuid} from '../../src/core/primitives.js';
import {PilotError} from '../lc74-store.mjs';
import {currentSopRevision} from './sop-qr.mjs';
import {workplaceQrView,requireWorkplaceDocument,resolvePlacement} from './workplace-qr.mjs';
import {taskOptions,createTask} from './quality-commands.mjs';
import {taskResource,personWorkResource} from './read-policy.mjs';
import {sanitizeRemarkPhoto,photoDigest,REMARK_PHOTO_MAX,REMARK_PHOTO_TOTAL} from './remark-photo.mjs';
import {externalRemarkPhotos} from './remark-photo-store.mjs';
import {remarkRoutingInfo,captureRemarkTransition,remarkReviewer,assignedRemarkReviewer,remarkReviewerChoices,remarkReviewerHistory,assignRemarkReviewer,remarkIntake,canTakeRemark,canAssignRemark,claimRemarkReviewer} from './remark-routing.mjs';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
const T='lc834_remark',H='lc834_remark_history';
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[T]);
const schema=[
 "CREATE TABLE IF NOT EXISTS "+T+"(id TEXT PRIMARY KEY,rev INTEGER NOT NULL CHECK(rev>0),kind TEXT NOT NULL CHECK(kind IN('step','workplace')),person_id TEXT NOT NULL REFERENCES person(id),employment_id TEXT NOT NULL REFERENCES person_assignment(id),account_id TEXT NOT NULL REFERENCES lc81_account(id),unit_id TEXT NOT NULL REFERENCES org_unit(id),workplace_id TEXT REFERENCES workplace(id),requested_place TEXT REFERENCES workplace(id),operation_id TEXT REFERENCES operation(id),document_id TEXT REFERENCES document(id),revision_id TEXT REFERENCES document_revision(id),version_no INTEGER,step INTEGER,context_label TEXT NOT NULL,place_label TEXT,description TEXT,photo BLOB,photo_sha256 TEXT,photo_size INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,submitted_at TEXT,state TEXT NOT NULL CHECK(state IN('draft','new','review','accepted','rejected','task','discarded')),task_id TEXT UNIQUE REFERENCES action_item(id),CHECK((photo IS NULL)=(photo_sha256 IS NULL)),CHECK((photo IS NULL)=(photo_size=0)),CHECK((state='task')=(task_id IS NOT NULL)),CHECK((state IN('draft','discarded'))=(submitted_at IS NULL)),CHECK((submitted_at IS NULL)=(description IS NULL)),CHECK((kind='step' AND revision_id IS NOT NULL AND document_id IS NOT NULL AND operation_id IS NOT NULL AND version_no>0 AND step>0) OR (kind='workplace' AND workplace_id IS NOT NULL AND revision_id IS NULL AND document_id IS NULL AND operation_id IS NULL AND version_no IS NULL AND step IS NULL)));",
 "CREATE INDEX IF NOT EXISTS lc834_remark_owner ON "+T+"(account_id,employment_id,state,created_at,id);",
 "CREATE INDEX IF NOT EXISTS lc834_remark_unit ON "+T+"(unit_id,state,created_at,id);",
 "CREATE TABLE IF NOT EXISTS "+H+"(id TEXT PRIMARY KEY,remark_id TEXT NOT NULL REFERENCES "+T+"(id),rev INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES lc81_account(id),command TEXT NOT NULL CHECK(command IN('begin','submit','discard','take','accept','reject','task')),note TEXT,at TEXT NOT NULL,UNIQUE(remark_id,rev));"
].join('\n');
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v);
const when=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const missing=()=>new PilotError(404,'Замечание недоступно');
const cols='id,rev,kind,person_id,employment_id,account_id,unit_id,workplace_id,requested_place,operation_id,document_id,revision_id,version_no,step,context_label,place_label,description,photo_sha256,photo_size,created_at,submitted_at,state,task_id';
const record=(db,id)=>exists(db)&&isId(id)?one(db,'SELECT '+cols+' FROM '+T+' WHERE id=?',[id]):null;
const own=(a,r)=>!!a.personId&&r.account_id===a.accountId&&r.person_id===a.personId&&r.employment_id===a.employmentId;
const review=(a,r)=>remarkReviewer(a,r.unit_id);
const mayDecide=(db,a,r)=>r.person_id!==a.personId&&review(a,r)&&(!isCleanLc9(db)||!!assignedRemarkReviewer(db,a,r));
const mayAssign=(db,a,r)=>canAssignRemark(db,a,r);
function nativeTask(db,a,id){
 if(!id)return null;
 const t=one(db,'SELECT * FROM action_item WHERE id=?',[id]),v=t&&a.read('task.read',id);
 return t&&v&&a.allows('task.detail',id,taskResource(db,t,a.day))?{id:t.id,title:t.title,state:v.data.state,due_on:t.due_on,owner_id:t.owner_id}:null;
}
function canSee(db,a,r){
 if(!r||r.state==='discarded')return false;
 if(own(a,r))return true;
 if(r.state==='draft')return false;
 if(review(a,r))return true;
 return !!a.personId&&a.employmentUnit===r.unit_id&&nativeTask(db,a,r.task_id)?.owner_id===a.personId;
}
function history(db,a,r){
 return rows(db,'SELECT rev,actor_id,command,note,at FROM '+H+' WHERE remark_id=? ORDER BY rev',[r.id]).map(e=>{
  const p=one(db,'SELECT person_id FROM lc81_account WHERE id=?',[e.actor_id])?.person_id;
  return {rev:e.rev,command:e.command,note:e.note,at:e.at,actor:e.actor_id===a.accountId?'Вы':p?(a.read('person.read_basic',p)||a.read('person.read_directory',p))?.data.display_name??'Уполномоченный сотрудник':'Администратор'};
 });
}
function summary(db,a,r){
 return {id:r.id,rev:r.rev,kind:r.kind,context:r.context_label,place:r.place_label,revision_id:r.revision_id,version_no:r.version_no,step:r.step,state:r.state,created_at:r.created_at,submitted_at:r.submitted_at,mine:own(a,r),has_photo:r.photo_size>0,routing:remarkRoutingInfo(db,a,r),can_review:r.state!=='draft'&&mayDecide(db,a,r),...(isCleanLc9(db)?{can_assign:mayAssign(db,a,r),can_take:canTakeRemark(db,a,r)}:{})};
}
function owners(db,a,r){
 if(!mayDecide(db,a,r)||!['new','review','accepted'].includes(r.state))return [];
 return taskOptions(db,a,null).owners.filter(p=>{
  const w=personWorkResource(db,[p.id],a.day);if(!w||!w.units.includes(r.unit_id))return false;
  const composite={...w,units:[...new Set([...w.units,r.unit_id])]};
  return a.allows('task.create',p.id,composite)&&a.allows('task.read',p.id,composite);
 });
}
function detail(db,a,r){
 if(!canSee(db,a,r))throw missing();
 const s=summary(db,a,r),p=a.read('person.read_basic',r.person_id)||a.read('person.read_directory',r.person_id),t=nativeTask(db,a,r.task_id);
 return {...s,...(s.mine?{source:{kind:r.kind,revision_id:r.revision_id,step:r.step,workplace_id:r.requested_place}}:{}),description:r.description,author:s.mine?'Вы':p?.data.display_name??'Сотрудник',history:history(db,a,r),task:r.task_id?{linked:true,...(t?{id:t.id,title:t.title,state:t.state,due_on:t.due_on}:{})}:null,owners:s.can_review?owners(db,a,r):[],...(isCleanLc9(db)?{reviewer_choices:s.can_assign?remarkReviewerChoices(db,a,r):[],reviewer_history:remarkReviewerHistory(db,a,r)}:{}),day:a.day};
}
function event(db,a,r,command,note=null){
 const historyId=uuid();db.run('INSERT INTO '+H+' VALUES(?,?,?,?,?,?,?)',[historyId,r.id,r.rev,a.accountId,command,note,a.at]);a.audit('remark.'+command,r.id);captureRemarkTransition(db,a,r,command,historyId);
}
function startContext(db,a,f){
 if(f.kind==='workplace'){
  must(f.revision_id===null&&f.step===null&&isId(f.workplace_id),400,'Выберите рабочее место');
  const w=workplaceQrView(db,a.workplace,f.workplace_id).workplace;
  return {unit_id:w.unit.id,workplace_id:w.id,operation_id:null,document_id:null,revision_id:null,version_no:null,step:null,context_label:w.code+' · '+w.name,place_label:w.unit.name+' · '+w.name};
 }
 must(isId(f.revision_id)&&Number.isSafeInteger(f.step)&&f.step>0&&(f.workplace_id===null||isId(f.workplace_id)),400,'Выберите шаг действующего СОП');
 const read=a.workplace.read('sop.read_steps',f.revision_id)?.data;
 must(read&&read.steps.some(s=>s.position===f.step),404,'Шаг СОП недоступен');
 const current=currentSopRevision(db,a.workplace,read.document_id);
 must(current.revision_id===f.revision_id,409,'Редакция изменилась');
 const r=one(db,"SELECT r.workplace_id passport_place,o.workplace_id operation_place,o.unit_id,o.id operation_id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE r.id=?",[f.revision_id]);
 must(r,404,'Шаг СОП недоступен');
 const placement=resolvePlacement({...r,effective_count:1},a.workplace.siteRead);
 if(f.workplace_id!==null)must(requireWorkplaceDocument(db,a.workplace,f.workplace_id,read.document_id)===f.revision_id,409,'Привязка СОП изменилась');
 const place=placement.id||null,w=place?a.workplace.siteRead('workplace.read',place)?.data:null,u=a.workplace.siteRead('org.read',r.unit_id)?.data;
 must(u,404,'Подразделение недоступно');
 return {unit_id:r.unit_id,workplace_id:place,operation_id:r.operation_id,document_id:read.document_id,revision_id:f.revision_id,version_no:current.version_no,step:f.step,context_label:current.code+' · v'+current.version_no+' · '+current.title+' · шаг '+f.step,place_label:w?u.name+' · '+w.name:null};
}
export function beginRemark(db,a,f,resume=false){
 must(a.personId&&a.employmentId,403,'Для замечания нужен действующий сотрудник');
 must(exact(f,['id','kind','revision_id','step','workplace_id'])&&isId(f.id)&&['step','workplace'].includes(f.kind),400,'Неверный контекст замечания');
 const old=record(db,f.id);
 if(old){
  must(own(a,old)&&old.kind===f.kind&&old.revision_id===f.revision_id&&old.step===f.step&&old.requested_place===f.workplace_id&&old.state!=='discarded',409,'Идентификатор замечания уже использован');
  return detail(db,a,old);
 }
 const c=startContext(db,a,f);db.run(schema);
 if(resume){
  // Never reuse a draft across people, employment, place, revision or step.
  const existing=one(db,'SELECT '+cols+' FROM '+T+" WHERE account_id=? AND person_id=? AND employment_id=? AND state='draft' AND kind=? AND revision_id IS ? AND step IS ? AND requested_place IS ? AND unit_id=? AND workplace_id IS ? ORDER BY created_at DESC,id LIMIT 1",[a.accountId,a.personId,a.employmentId,f.kind,f.revision_id,f.step,f.workplace_id,c.unit_id,c.workplace_id]);
  if(existing)return detail(db,a,existing);
  // A new revision may renumber or replace steps. Do not silently attach
  // an old draft to the new instruction or create an empty duplicate.
  if(f.kind==='step'){
   const older=rows(db,'SELECT '+cols+' FROM '+T+" WHERE account_id=? AND person_id=? AND employment_id=? AND state='draft' AND kind='step' AND document_id=? AND revision_id<>? AND unit_id=? AND workplace_id IS ? AND requested_place IS ? ORDER BY created_at DESC,id LIMIT 20",[a.accountId,a.personId,a.employmentId,c.document_id,f.revision_id,c.unit_id,c.workplace_id,f.workplace_id]);
   if(older.length)return {resume_choice:older.map(r=>({id:r.id,context:r.context_label,version_no:r.version_no,step:r.step})),current_context:c.context_label};
  }
 }
 must(one(db,'SELECT count(*) n FROM '+T).n<5000,413,'Лимит реестра замечаний; обратитесь к администратору');
 must(one(db,"SELECT count(*) n FROM "+T+" WHERE account_id=? AND employment_id=? AND state='draft'",[a.accountId,a.employmentId]).n<20,409,'Сначала отправьте или отмените открытые черновики замечаний');
 const data={id:f.id,rev:1,kind:f.kind,person_id:a.personId,employment_id:a.employmentId,account_id:a.accountId,...c,requested_place:f.workplace_id,created_at:a.at,state:'draft'};
 db.run('INSERT INTO '+T+'('+Object.keys(data).join(',')+') VALUES('+Object.keys(data).map(()=>'?').join(',')+')',Object.values(data));
 event(db,a,data,'begin');return detail(db,a,record(db,f.id));
}
function validateSubmission(db,a,r){
 if(r.kind==='workplace'){
  const w=workplaceQrView(db,a.workplace,r.workplace_id).workplace;must(w.unit.id===r.unit_id,409,'Рабочее место перенесено; уточните замечание');return;
 }
 const current=currentSopRevision(db,a.workplace,r.document_id);
 must(a.workplace.read('sop.read_steps',current.revision_id),404,'Доступ к шагам СОП закрыт');
 const source=one(db,'SELECT r.document_id,r.version_no,d.operation_id,o.unit_id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE r.id=?',[r.revision_id]);
 must(source&&source.document_id===r.document_id&&source.operation_id===r.operation_id&&source.version_no===r.version_no&&source.unit_id===r.unit_id&&one(db,'SELECT position FROM document_step WHERE revision_id=? AND position=?',[r.revision_id,r.step]),409,'Исходный шаг не подтверждён');
 if(r.workplace_id)requireWorkplaceDocument(db,a.workplace,r.workplace_id,r.document_id);
}
export function submitRemark(db,a,f,stagePhoto=null){
 must(exact(f,['id','expected_revision','description','photo'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&text(f.description,3000)&&(f.photo===null||typeof f.photo==='string'),400,'Укажите описание замечания (до 3000 символов)');
 const r=record(db,f.id);if(!r||!own(a,r)||r.state==='discarded')throw missing();
 const photo=sanitizeRemarkPhoto(f.photo),description=f.description.trim();
 if(r.state!=='draft'){
  must(r.submitted_at&&f.expected_revision===1&&r.description===description&&r.photo_sha256===(photo?.sha256??null),409,'Замечание уже отправлено; изменения не внесены');
  if(photo&&externalRemarkPhotos(db)){must(typeof stagePhoto==='function',503,'Хранилище фотографий недоступно');stagePhoto(photo,true)}
  return detail(db,a,r);
 }
 must(r.rev===f.expected_revision,409,'Черновик изменился');validateSubmission(db,a,r);
 must(one(db,'SELECT coalesce(sum(photo_size),0) n FROM '+T).n+(photo?.size??0)<=REMARK_PHOTO_TOTAL,413,'Лимит фотографий QA; отправьте без фото или обратитесь к администратору');
 const external=!!photo&&externalRemarkPhotos(db);
 if(external){must(typeof stagePhoto==='function',503,'Хранилище фотографий недоступно');stagePhoto(photo,false)}
 // The legacy BLOB constraint is preserved. An empty BLOB is only valid
 // with the explicit private files-v1 storage marker and a checked ref.
 db.run("UPDATE "+T+" SET rev=rev+1,state='new',description=?,photo="+(external?"zeroblob(0)":"?")+",photo_sha256=?,photo_size=?,submitted_at=? WHERE id=?",[description,...(external?[]:[photo?.bytes??null]),photo?.sha256??null,photo?.size??0,a.at,r.id]);
 const next=record(db,r.id);event(db,a,next,'submit');return detail(db,a,next);
}
export function changeRemark(db,a,f){
 const clean=isCleanLc9(db),addressed=clean&&f?.command!=='discard';
 must(exact(f,['id','expected_revision','command','note','task',...(addressed?['assignment_id']:[])])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&['discard','take','accept','reject','task'].includes(f.command),400,'Неверная команда замечания');
 const r=record(db,f.id);if(!canSee(db,a,r))throw missing();
 must(r.rev===f.expected_revision,409,'Замечание изменилось');
 if(f.command==='discard'){
  must(own(a,r)&&r.state==='draft'&&f.note===null&&f.task===null,403,'Можно отменить только свой черновик');
  db.run("UPDATE "+T+" SET rev=rev+1,state='discarded' WHERE id=?",[r.id]);event(db,a,record(db,r.id),'discard');return {id:r.id,state:'discarded'};
 }
 const firstClaim=clean&&f.command==='take'&&!!remarkIntake(db,r)&&r.state==='new';
 must((firstClaim?canTakeRemark(db,a,r):mayDecide(db,a,r))&&['new','review','accepted'].includes(r.state),403,'Рассмотрение замечания недоступно');
 if(addressed)must(f.assignment_id===(firstClaim?null:assignedRemarkReviewer(db,a,r)?.id),409,'Назначение разбора изменилось');
 must(f.command==='take'?f.note===null&&f.task===null:text(f.note,2000),400,'Укажите обоснование решения');
 // Store.mutate serializes candidate writes in one transaction. Claim and
 // state/revision update are atomic; the second caller sees a stale rev.
 if(firstClaim)claimRemarkReviewer(db,a,r);
 const state=f.command==='take'?'review':f.command==='accept'?'accepted':f.command==='reject'?'rejected':'task';let taskId=null;
 if(f.command==='task'){
  const t=f.task;
  must(exact(t,['title','owner_id','due_on','priority'])&&owners(db,a,r).some(o=>o.id===t.owner_id),403,'Выберите доступного исполнителя участка');
  const task=createTask(db,a,{source:null,title:t.title,owner_id:t.owner_id,due_on:t.due_on,kind:'corrective',priority:t.priority});taskId=task.id;
 }else must(f.task===null,400,'Неверные поля решения');
 if(f.command==='take')must(r.state==='new',409,'Замечание уже рассмотрено');
 if(f.command==='accept'||f.command==='reject')must(['new','review'].includes(r.state),409,'Решение уже зарегистрировано');
 db.run('UPDATE '+T+' SET rev=rev+1,state=?,task_id=? WHERE id=?',[state,taskId,r.id]);
 const next=record(db,r.id);event(db,a,next,f.command,f.note);return detail(db,a,next);
}
export function remarkList(db,a){
 if(!exists(db)||!a.personId)return {items:[]};
 const items=rows(db,'SELECT '+cols+' FROM '+T+" WHERE state<>'discarded' ORDER BY created_at DESC,id").filter(r=>canSee(db,a,r)).map(r=>summary(db,a,r));return {items};
}
export function remarkDetail(db,a,id,assignment=null){
 const r=record(db,id);
 if(assignment!==null)must(r&&['new','review'].includes(r.state)&&assignedRemarkReviewer(db,a,r)?.id===assignment,404,'Назначенный разбор недоступен');
 return detail(db,a,r);
}
export function assignRemark(db,a,f){
 const r=record(db,f?.id);if(!canSee(db,a,r))throw missing();
 assignRemarkReviewer(db,a,r,f);return detail(db,a,record(db,r.id));
}
export function remarkPlanItems(db,a,{mode,from,to,person_id=null}){
 if(!isCleanLc9(db)||mode!=='plan'||!a.personId||person_id&&person_id!==a.personId||!exists(db))return [];
 const out=[];
 for(const r of rows(db,"SELECT "+cols+" FROM "+T+" WHERE state IN('new','review','accepted','rejected','task') ORDER BY submitted_at,id")){
  const pending=['new','review'].includes(r.state),appointed=review(a,r)&&assignedRemarkReviewer(db,a,r);
  if(pending&&!appointed||!pending&&!appointed&&!own(a,r))continue;
  const h=!pending&&one(db,'SELECT at FROM '+H+' WHERE remark_id=? AND rev=?',[r.id,r.rev]);
  const date=h?new Date(Date.parse(h.at)+(a.offsetMinutes??0)*60000).toISOString().slice(0,10):null;
  if(date&&(date<from||date>to))continue;
  out.push({key:'remark:'+r.id,date,no_deadline:pending,type:'Разбор замечания',title:r.context_label,owner:one(db,'SELECT display_name FROM person WHERE id=?',[pending?appointed.person_id:a.personId])?.display_name??null,state:r.state,state_label:({new:'Новое замечание',review:'На рассмотрении',accepted:'Принято к улучшению',rejected:'Отклонено',task:'Создано мероприятие'})[r.state],pending,overdue:false,route:{type:'remark',id:r.id,...(pending?{remark_assignment:appointed.id}:{})}});
 }
 return out;
}
export function remarkPhoto(db,a,id,readFile=null){
 const r=record(db,id);if(!canSee(db,a,r)||!r.photo_size)throw missing();
 const external=externalRemarkPhotos(db);
 must(!external||typeof readFile==='function',503,'Хранилище фотографий недоступно');
 const bytes=external?readFile({sha256:r.photo_sha256,size:r.photo_size}):Buffer.from(one(db,'SELECT photo FROM '+T+' WHERE id=?',[id]).photo);
 must(bytes.length===r.photo_size&&photoDigest(bytes)===r.photo_sha256,503,'Фотография не подтверждена');return bytes;
}
export function remarkForTask(db,a,id){
 if(!exists(db))return null;
 const r=one(db,'SELECT '+cols+' FROM '+T+' WHERE task_id=?',[id]);return canSee(db,a,r)?r.id:null;
}
export function checkRemarkIntegrity(db){
 const external=externalRemarkPhotos(db);
 if(!exists(db))return;
 const bad=()=>new PilotError(503,'Нарушена целостность замечаний'),all=rows(db,'SELECT '+cols+',photo FROM '+T);let size=0;
 if(all.length>5000)throw bad();
 for(const r of all){
  const author=one(db,'SELECT person_id FROM lc81_account WHERE id=?',[r.account_id]),emp=one(db,'SELECT person_id FROM person_assignment WHERE id=?',[r.employment_id]),events=rows(db,'SELECT rev,actor_id,command,note,at FROM '+H+' WHERE remark_id=? ORDER BY rev',[r.id]);
  if(!isId(r.id)||author?.person_id!==r.person_id||emp?.person_id!==r.person_id||!when(r.created_at)||events.length!==r.rev||events[0]?.command!=='begin'||events[0]?.actor_id!==r.account_id||events.some((e,i)=>e.rev!==i+1||!when(e.at)))throw bad();
  if(r.kind==='step'&&!one(db,'SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN document_step s ON s.revision_id=r.id WHERE r.id=? AND d.id=? AND d.operation_id=? AND r.version_no=? AND s.position=?',[r.revision_id,r.document_id,r.operation_id,r.version_no,r.step]))throw bad();
  if(r.submitted_at&&(!when(r.submitted_at)||!text(r.description,3000)||events[1]?.command!=='submit'||events[1]?.actor_id!==r.account_id))throw bad();
  const expected={begin:'draft',submit:'new',discard:'discarded',take:'review',accept:'accepted',reject:'rejected',task:'task'}[events.at(-1)?.command];if(r.state!==expected)throw bad();
  if(!Number.isSafeInteger(r.photo_size)||r.photo_size<0||r.photo_size>REMARK_PHOTO_MAX)throw bad();
  if(r.photo_size){
   if(!r.submitted_at||typeof r.photo_sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.photo_sha256)||r.photo===null)throw bad();
   const b=Buffer.from(r.photo);size+=r.photo_size;
   if(external?b.length!==0:b.length!==r.photo_size||photoDigest(b)!==r.photo_sha256)throw bad();
  }else if(r.photo!==null||r.photo_sha256!==null)throw bad();
  if(r.task_id&&!one(db,"SELECT id FROM action_item WHERE id=? AND kind='corrective'",[r.task_id]))throw bad();
 }
 if(size>REMARK_PHOTO_TOTAL)throw bad();
}
