import {memoRead} from './read-memo.mjs';
import {projectSopReviewRows,projectSopReviewRow} from '../../src/modules/library/sop-review.js';
// LC8.2 D2: one responsibility record per SOP document, shared by the
// existing calendar, card, inbox and transport. No new task registry.
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {PilotError} from '../lc74-store.mjs';
import {personWorkResource} from './read-policy.mjs';
const table='lc825_sop_review_owner';
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const schema=[
 "CREATE TABLE IF NOT EXISTS lc825_sop_review_owner(id TEXT PRIMARY KEY,document_id TEXT NOT NULL REFERENCES document(id),rev INTEGER NOT NULL CHECK(rev>0),revision_id TEXT NOT NULL REFERENCES document_revision(id),person_id TEXT NOT NULL REFERENCES person(id),employment_id TEXT NOT NULL REFERENCES person_assignment(id),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,UNIQUE(document_id,rev));",
 "CREATE INDEX IF NOT EXISTS lc825_review_owner_document ON lc825_sop_review_owner(document_id,rev DESC);"
].join('\n');
export const currentSopReviewRows=db=>memoRead(db,'review.rows',[],()=>projectSopReviewRows(db,rows(db,"SELECT r.id,r.document_id,r.version_no,r.state,r.effective_at,r.author_id,r.review_due,r.changed_on,d.code,d.operation_id,o.unit_id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE r.state='effective' AND d.kind='sop' AND d.archived=0 AND o.archived=0")).sort((a,b)=>(a.review_due??'9999-12-31').localeCompare(b.review_due??'9999-12-31')||a.id.localeCompare(b.id)));
export const currentSopReviewRow=(db,id)=>isId(id)?projectSopReviewRow(db,one(db,"SELECT r.id,r.document_id,r.version_no,r.state,r.effective_at,r.author_id,r.review_due,r.changed_on,d.code,d.operation_id,o.unit_id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE r.id=? AND r.state='effective' AND d.kind='sop' AND d.archived=0 AND o.archived=0",[id])):null;
const latest=(db,id)=>exists(db,table)?one(db,'SELECT * FROM lc825_sop_review_owner WHERE document_id=? ORDER BY rev DESC LIMIT 1',[id]):null;
function inSite(db,id,site){
 const seen=new Set();while(id&&!seen.has(id)){if(id===site)return true;seen.add(id);const r=one(db,'SELECT parent_id FROM org_unit WHERE id=? AND archived=0',[id]);id=r?.parent_id??null}return false;
}
export function localReviewEmployment(db,id,day){return memoRead(db,'review.employment',[id,day],()=>loadReviewEmployment(db,id,day))}
function loadReviewEmployment(db,id,day){
 if(!isId(id)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;
 const site=one(db,"SELECT value FROM lc81_meta WHERE key='site_id'")?.value;
 const es=rows(db,'SELECT id,unit_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,day,day]);
 return site&&es.length===1&&inSite(db,es[0].unit_id,site)?es[0].id:null;
}
export function sopReviewOwner(db,r,day){
 if(!r)return {rev:0,person_id:null,employment_id:null,origin:'unassigned',note:null};
 const saved=latest(db,r.document_id);
 if(saved){
  const valid=localReviewEmployment(db,saved.person_id,day)===saved.employment_id;
  return {rev:saved.rev,person_id:valid?saved.person_id:null,employment_id:valid?saved.employment_id:null,origin:valid?'assigned':'employment_changed',note:saved.note};
 }
 // The submitted organizer is a proposed default, not an additional
 // approval right. An explicit assignment always supersedes the default.
 const published=exists(db,'lc83_sop_round')?one(db,"SELECT submitted_person_id FROM lc83_sop_round WHERE revision_id=? AND state='effective' ORDER BY round_no DESC LIMIT 1",[r.id]):null;
 const person=published?.submitted_person_id??r.author_id??null,employment=localReviewEmployment(db,person,day);
 return {rev:0,person_id:employment?person:null,employment_id:employment,origin:employment?(published?'organizer':'recorded_author'):'unassigned',note:null};
}
// A review is an operational cycle of one exact effective revision. The
// default cycle is deterministic; a new explicit cycle gets a new identity.
// Closing without changes never alters the signed passport or invents a date.
const cycleKey=id=>'lc9.sop.review:'+id;
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
const noteOk=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
function reviewLog(db,id){const x=one(db,'SELECT value FROM lc81_meta WHERE key=?',[cycleKey(id)]);return x?JSON.parse(x.value):[];}
export function sopReviewCycle(db,r){
 if(!r)return null;
 const events=reviewLog(db,r.id);
 return events.at(-1)??{id:r.id,rev:0,state:'open',due_on:r.review_due,manual:false,reason:null,started_at:null,closed_on:null,closed_at:null,decision:null,draft_id:null,notice_stage:null};
}
function appendCycle(db,r,a,owner,patch,command){
 const events=reviewLog(db,r.id),prior=sopReviewCycle(db,r),next={...prior,...patch,rev:prior.rev+1,command,at:a.at,actor_account_id:a.accountId,actor_person_id:a.personId,owner_id:owner.person_id,owner_employment_id:owner.employment_id,owner_rev:owner.rev};
 events.push(next);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',[cycleKey(r.id),JSON.stringify(events)]);
 a.audit('sop.review.'+command,r.id);return {id:next.id,rev:next.rev,state:next.state,due_on:next.due_on};
}
const activeDraft=(db,r)=>one(db,"SELECT id,state,version_no FROM document_revision WHERE document_id=? AND state IN('draft','review','approved')",[r.document_id]);
function revisionStatus(db,d){
 if(!d)return null;
 const round=exists(db,'lc83_sop_round')&&one(db,'SELECT state FROM lc83_sop_round WHERE revision_id=? ORDER BY round_no DESC LIMIT 1',[d.id]);
 return d.state==='draft'&&round?.state==='returned'?'returned':d.state;
}
const reviewStatusLabel={draft:'Черновик новой редакции',returned:'Редакция возвращена на доработку',review:'Новая редакция на согласовании',approved:'Редакция утверждена, ожидается ввод'};
const closedCycles=(db,id)=>[...new Map(reviewLog(db,id).filter(e=>e.state==='closed').map(e=>[e.id,e])).values()];
const ownsClosed=(db,a,approval,c)=>!!approval.personId&&c.owner_id===approval.personId&&localReviewEmployment(db,c.owner_id,a.day)===c.owner_employment_id;
const closureLabel=c=>c.command==='publish'?'Пересмотр завершён новой редакцией':'Пересмотр завершён без новой редакции';
// The actual publication transition, including scheduled publication, is the
// only event allowed to complete a linked revision-producing review.
export function closePublishedSopReview(db,a,previousId,newId,roundId){
 if(!isCleanLc9(db)||!isId(previousId))return;
 const old=one(db,'SELECT id,document_id,review_due,state FROM document_revision WHERE id=?',[previousId]),next=one(db,'SELECT id,document_id,state FROM document_revision WHERE id=?',[newId]);
 if(!old||old.state!=='superseded'||next?.state!=='effective'||next.document_id!==old.document_id)return;
 const c=sopReviewCycle(db,old);
 if(c.state!=='in_progress'||c.draft_id!==newId)return;
 appendCycle(db,old,a,{person_id:c.owner_id,employment_id:c.owner_employment_id,rev:c.owner_rev},{state:'closed',closed_on:a.day,closed_at:a.at,decision:'Новая редакция введена в действие',outcome:'published',publication_round_id:roundId},'publish');
}
const near=(cycle,day)=>cycle.manual||cycle.state==='in_progress'||!!cycle.due_on&&cycle.due_on<=plus(day,30);
export function sopReviewNoticeStage(cycle,owner){return cycle.notice_stage??owner.employment_id;}
export function sopReviewNoticeEvidence(db,j,r){
 // A historical notice token is evidence, not current authority. The
 // employment and actor are pinned when an explicit cycle is written.
 return reviewLog(db,r.id).some(e=>e.notice_stage===j.stage&&e.due_on===j.basis&&e.owner_id===j.person_id&&isId(e.owner_employment_id)&&one(db,'SELECT id FROM person_assignment WHERE id=? AND person_id=?',[e.owner_employment_id,j.person_id]));
}
function reviewCycleView(db,a,library,approval,r,owner,manage){
 if(!isCleanLc9(db))return null;
 const c=sopReviewCycle(db,r),mine=!!approval.personId&&owner.person_id===approval.personId&&approval.effective(r.id),draft=activeDraft(db,r);
 if(!mine&&!manage)return null;
 const visibleDraft=draft&&(library.read('sop.read_history',draft.id)||library.read('sop.read_effective',draft.id));
 return {id:c.id,rev:c.rev,state:c.state,due_on:c.due_on,manual:c.manual,reason:c.reason,started_at:c.started_at,closed_on:c.closed_on,decision:c.decision,
  can_take:mine&&c.state==='open'&&near(c,a.day),can_close:mine&&c.state==='in_progress'&&!draft,can_schedule:manage,
  can_revise:mine&&c.state==='in_progress'&&!draft&&library.allows('sop.revise','sop.read_history',r.id),
  revision_status:revisionStatus(db,draft),revision_status_label:reviewStatusLabel[revisionStatus(db,draft)]??null,
  draft:visibleDraft?{id:draft.id,state:draft.state,version_no:draft.version_no,can_edit:library.allows('sop.edit_draft','sop.read_history',draft.id)&&draft.state==='draft'}:null,
  revision_in_progress:!!draft};
}
export function changeSopReviewCycle(db,a,library,approval,f){
 must(isCleanLc9(db),404,'Цикл пересмотра недоступен');
 const common=['revision_id','cycle_id','expected_revision','expected_owner_revision','command','fields'];
 must(exact(f,common)&&isId(f.revision_id)&&isId(f.cycle_id)&&Number.isSafeInteger(f.expected_revision)&&Number.isSafeInteger(f.expected_owner_revision)&&['take','close','schedule'].includes(f.command),400,'Неверная команда пересмотра');
 const r=currentSopReviewRow(db,f.revision_id);must(r&&approval.personId&&approval.effective(r.id),404,'Пересмотр недоступен');
 let owner=sopReviewOwner(db,r,a.day);const c=sopReviewCycle(db,r),manage=canManage(db,a,library,r);
 const mine=owner.person_id===approval.personId&&!!owner.person_id;
 must(f.command==='schedule'?manage:mine,403,'Нет полномочий на этот цикл пересмотра');
 must(c.id===f.cycle_id&&c.rev===f.expected_revision&&owner.rev===f.expected_owner_revision,409,'Цикл или ответственный изменился');
 if(f.command==='take'){
  must(exact(f.fields,[]),400,'Неверные поля');must(c.state==='open'&&near(c,a.day),409,'Пересмотр ещё не открыт или уже принят');
  return appendCycle(db,r,a,owner,{state:'in_progress',started_at:a.at,draft_id:activeDraft(db,r)?.id??null},'take');
 }
 if(f.command==='close'){
  must(exact(f.fields,['note'])&&noteOk(f.fields.note),400,'Укажите обоснование решения');
  must(c.state==='in_progress'&&!activeDraft(db,r),409,'Сначала завершите открытый черновик или маршрут');
  return appendCycle(db,r,a,owner,{state:'closed',closed_on:a.day,closed_at:a.at,decision:f.fields.note.trim(),outcome:'unchanged'},'close');
 }
 must(exact(f.fields,['person_id','due_on','note'])&&isId(f.fields.person_id)&&date(f.fields.due_on)&&f.fields.due_on>=a.day&&noteOk(f.fields.note),400,'Укажите ответственного, срок и основание');
 must(choice(db,a,r,f.fields.person_id),403,'Сотрудник выходит за область полномочий');
 if(owner.person_id!==f.fields.person_id){assignSopReviewOwner(db,a,library,{revision_id:r.id,expected_revision:owner.rev,person_id:f.fields.person_id,note:f.fields.note},false);owner=sopReviewOwner(db,r,a.day);}
 const fresh=c.state==='closed',patch={id:fresh?uuid():c.id,state:fresh?'open':c.state,manual:true,due_on:f.fields.due_on,reason:f.fields.note.trim(),notice_stage:uuid(),...(fresh?{started_at:null,closed_on:null,closed_at:null,decision:null,draft_id:null,outcome:null,publication_round_id:null}:{})};
 return appendCycle(db,r,a,owner,patch,'schedule');
}
export function linkSopReviewDraft(db,a,revision,draft){
 if(!isCleanLc9(db)||!a.personId)return;
 const r=currentSopReviewRow(db,revision),c=sopReviewCycle(db,r);if(!r||c.state!=='in_progress')return;
 const d=activeDraft(db,r);must(d?.id===draft,409,'Черновик пересмотра изменился');
 if(c.draft_id===draft)return;
 appendCycle(db,r,a,sopReviewOwner(db,r,a.day),{draft_id:draft},'draft');
}
const unitResource=r=>({data:{},self:null,units:[r.unit_id],assigned:[]});
function canManage(db,a,library,r){
 return !!a.personId&&!!library.fullAllows('sop.revise','sop.read_history',r.id)&&!!a.scope('calendar.plan',r.id,unitResource(r));
}
function choice(db,a,r,id){
 const employ=localReviewEmployment(db,id,a.day),p=a.read('person.read_directory',id)||a.read('person.read_basic',id);
 const resource=employ&&personWorkResource(db,[id],a.day,[],[r.operation_id]);
 return p&&resource&&a.scope('calendar.plan',r.id,resource)?{id,name:p.data.display_name,employment_id:employ}:null;
}
const visibleName=(a,id)=>id?(a.read('person.read_directory',id)||a.read('person.read_basic',id))?.data.display_name??null:null;
export function sopReviewOwnerInfo(db,a,library,approval,id){
 const r=currentSopReviewRow(db,id);if(!r)return null;
 const owner=sopReviewOwner(db,r,a.day),manage=canManage(db,a,library,r),mine=owner.person_id===approval.personId&&!!owner.person_id;
 const opts=manage?rows(db,'SELECT id FROM person WHERE archived=0 ORDER BY display_name,id').flatMap(p=>{const c=choice(db,a,r,p.id);return c?[{id:c.id,name:c.name}]:[]}):[];
 return {rev:owner.rev,assigned:!!owner.person_id,origin:owner.origin,person_id:manage||mine?owner.person_id:null,name:mine?approval.name:manage?visibleName(a,owner.person_id):null,can_assign:manage,choices:opts,due_on:r.review_due,approval_on:r.approval_on,review_basis:r.review_basis,passport_due_on:r.passport_review_due,overdue:sopReviewCycle(db,r).state!=='closed'&&!!sopReviewCycle(db,r).due_on&&sopReviewCycle(db,r).due_on<a.day,note:manage?owner.note:null,cycle:reviewCycleView(db,a,library,approval,r,owner,manage)};
}
// History is evidence of the review, not authority to read a prior
// instruction or edit a new draft. The current effective source is still
// independently checked; historical content links require native rights.
export function sopReviewHistory(db,a,library,approval,id){
 if(!isCleanLc9(db)||!approval.personId)return [];
 const source=one(db,'SELECT document_id FROM document_revision WHERE id=?',[id]);if(!source)return [];
 const active=currentSopReviewRows(db).find(r=>r.document_id===source.document_id);
 const manage=active&&canManage(db,a,library,active),canCurrent=active&&approval.effective(active.id);
 const versions=rows(db,'SELECT id,version_no FROM document_revision WHERE document_id=? ORDER BY version_no DESC',[source.document_id]);
 return versions.flatMap(r=>closedCycles(db,r.id).filter(c=>manage||ownsClosed(db,a,approval,c)&&(canCurrent||!!library.read('sop.read_history',r.id))).map(c=>({
  id:c.id,revision_id:r.id,version_no:r.version_no,due_on:c.due_on,closed_on:c.closed_on,decision:c.decision,outcome:c.command==='publish'?'published':'unchanged',
  can_open_source:!!(library.read('sop.read_history',r.id)||library.read('sop.read_effective',r.id)),
  ...(c.command==='publish'&&(library.read('sop.read_history',c.draft_id)||library.read('sop.read_effective',c.draft_id))?{published_revision_id:c.draft_id}:{})
 }))).sort((x,y)=>y.closed_on.localeCompare(x.closed_on)||y.version_no-x.version_no);
}
export function assignSopReviewOwner(db,a,library,f,updateCycle=true){
 must(exact(f,['revision_id','expected_revision','person_id','note'])&&isId(f.revision_id)&&isId(f.person_id)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0&&typeof f.note==='string'&&f.note.trim().length>0&&f.note.length<=500,400,'Укажите сотрудника и основание назначения');
 const r=currentSopReviewRow(db,f.revision_id);
 must(r&&canManage(db,a,library,r),403,'Назначение ответственного за актуализацию недоступно');
 const old=sopReviewOwner(db,r,a.day);must(old.rev===f.expected_revision,409,'Ответственный изменён, обновите карточку');
 const c=choice(db,a,r,f.person_id);must(c,403,'Сотрудник выходит за область полномочий');
 const id=uuid();db.run(schema);
 db.run('INSERT INTO lc825_sop_review_owner VALUES(?,?,?,?,?,?,?,?,?)',[id,r.document_id,old.rev+1,r.id,c.id,c.employment_id,a.accountId,a.at,f.note.trim()]);
 a.audit('sop.review_owner.assign',id);
 const cycle=sopReviewCycle(db,r);if(updateCycle&&cycle.rev&&cycle.state!=='closed')appendCycle(db,r,a,{rev:old.rev+1,person_id:c.id,employment_id:c.employment_id},{notice_stage:uuid()},'owner_changed');
 return {rev:old.rev+1,person_id:c.id};
}
export function ownSopReviewAvailable(db,approval){
 return !!approval.personId&&currentSopReviewRows(db).some(r=>sopReviewOwner(db,r,approval.day).person_id===approval.personId&&approval.effective(r.id));
}
function legacyReviewCalendar(db,a,approval,q,personal){
 return currentSopReviewRows(db).flatMap(r=>{
  if(!r.review_due||r.review_due>q.to||r.review_due<q.from&&!(q.mode==='plan'&&r.review_due<a.day))return [];
  const owner=sopReviewOwner(db,r,a.day);
  if(q.person_id&&owner.person_id!==q.person_id)return [];
  if(personal){if(!approval.personId||owner.person_id!==approval.personId||!approval.effective(r.id))return []}
  else if(!a.read('sop.read_history',r.id)||!a.scope('calendar.read',r.id,unitResource(r)))return [];
  const v=a.read('sop.read_history',r.id),title=v?.data.title??approval.reviewTitle?.(r.id)??r.code;
  return [{key:'sop:'+r.id,date:r.review_due,type:'Актуализация СОП',title,owner:owner.person_id===approval.personId?approval.name:visibleName(a,owner.person_id),state:owner.person_id?'Действует · требуется пересмотр':'Не назначен ответственный',pending:true,overdue:r.review_due<a.day,route:{type:'sop',id:r.id}}];
 });
}
export function sopReviewCalendar(db,a,approval,q,personal){
 if(!isCleanLc9(db))return legacyReviewCalendar(db,a,approval,q,personal);
 const current=currentSopReviewRows(db),currentByDocument=new Map(current.map(r=>[r.document_id,r]));
 // The calendar retains the actual due date. A personal current-month
 // queue must not suppress a newly activated 30-day obligation at a month
 // boundary (e.g. Dec 3 for a Jan 2 review). Other periods remain explicit.
 const monthFrom=a.day.slice(0,8)+'01',monthTo=new Date(Date.UTC(Number(a.day.slice(0,4)),Number(a.day.slice(5,7)),0)).toISOString().slice(0,10);
 const currentMonth=personal&&q.mode==='plan'&&q.from===monthFrom&&q.to===monthTo;
 const active=current.flatMap(r=>{
  const owner=sopReviewOwner(db,r,a.day),c=sopReviewCycle(db,r),closed=c.state==='closed',on=closed?c.closed_on:c.due_on;
  if(closed&&personal)return []; // closed cycles below use their original pinned owner
  const crossMonth=currentMonth&&!closed&&!!on&&on<=plus(a.day,30)&&near(c,a.day);
  if(!on||on>q.to&&!crossMonth||on<q.from&&!(q.mode==='plan'&&!closed&&on<a.day))return [];
  if(q.person_id&&owner.person_id!==q.person_id)return [];
  if(personal){if(!approval.personId||owner.person_id!==approval.personId||!approval.effective(r.id))return [];if(q.mode==='plan'&&!near(c,a.day))return []}
  else{
   const mine=q.mode==='calendar'&&approval.personId&&owner.person_id===approval.personId&&approval.effective(r.id),person=mine&&personWorkResource(db,[owner.person_id],a.day);
   const ownCalendar=person&&a.scope('calendar.read',owner.person_id,{...person,self:owner.person_id,assigned:[owner.person_id]});
   if(!ownCalendar&&(!a.read('sop.read_history',r.id)||!a.scope('calendar.read',r.id,unitResource(r))))return [];
  }
  const v=a.read('sop.read_history',r.id),title=v?.data.title??approval.reviewTitle?.(r.id)??r.code,draft=activeDraft(db,r);
  return [{key:'sop:'+c.id,date:on,due_on:c.due_on,type:'Актуализация СОП',title:r.code+' · '+title,owner:owner.person_id===approval.personId?approval.name:visibleName(a,owner.person_id),state:closed?closureLabel(c):c.state==='in_progress'?(reviewStatusLabel[revisionStatus(db,draft)]||'Пересмотр в работе'):owner.person_id?'Требуется пересмотр':'Не назначен ответственный',pending:!closed,overdue:!closed&&on<a.day,...(a.calendarFilter?{calendar_filter:a.calendarFilter(r.id,unitResource(r),[owner.person_id])}:{}),primary_action:'sop-review',route:{type:'sop',id:r.id,review_cycle:c.id},sop_ref:{label:'Действующая редакция v'+r.version_no,route:{type:'sop',id:r.id}}}];
 });
 if(!personal||q.mode!=='plan'||!approval.personId)return active;
 const history=[];
 for(const m of rows(db,"SELECT key FROM lc81_meta WHERE key LIKE 'lc9.sop.review:%'")){
  const id=m.key.slice('lc9.sop.review:'.length),r=isId(id)&&one(db,'SELECT id,document_id,version_no FROM document_revision WHERE id=?',[id]);
  const now=r&&currentByDocument.get(r.document_id);if(!now)continue;
  const sourceReadable=approval.history(id)||approval.effective(id),nowReadable=approval.effective(now.id);
  if(!sourceReadable&&!nowReadable)continue;
  const target=sourceReadable?id:now.id;
  const v=a.read('sop.read_history',id),title=v?.data.title??approval.reviewTitle?.(target)??now.code;
  for(const c of closedCycles(db,id)){
   if(!ownsClosed(db,a,approval,c)||c.closed_on<q.from||c.closed_on>q.to)continue;
   history.push({key:'sop:'+c.id,date:c.closed_on,due_on:c.due_on,type:'Актуализация СОП',title:now.code+' · '+title,owner:approval.name,state:closureLabel(c),pending:false,overdue:false,primary_action:'sop-review',
    route:{type:'sop',id:target,review_cycle:c.id,...(target!==id?{review_source_revision:id}:{})},
    ...(sourceReadable?{sop_ref:{label:'Исходная редакция v'+r.version_no,route:{type:'sop',id}}}:{})});
  }
 }
 return [...active,...history];
}
export function sopReviewStatus(db,day,accessFor){
 const status={total:0,overdue:0,unassigned:0,without_account:0};
 for(const r of currentSopReviewRows(db)){
  const c=sopReviewCycle(db,r);if(c.state==='closed')continue;
  status.total++;if(c.due_on&&c.due_on<day)status.overdue++;
  const o=sopReviewOwner(db,r,day);
  if(!o.person_id){status.unassigned++;continue}
  const a=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND state='active' AND bootstrap=0",[o.person_id]);
  if(!a||!accessFor(a.id)?.effective(r.id))status.without_account++;
 }
 return status;
}
export function checkSopReviewOwnerIntegrity(db){
 // Existing checkpoints have no cycle keys. Inspect the append-only cycle
 // sequence and all identity links before accepting a new checkpoint.
 for(const row of rows(db,"SELECT key,value FROM lc81_meta WHERE key LIKE 'lc9.sop.review:%'")){
  const id=row.key.slice('lc9.sop.review:'.length),r=isId(id)&&one(db,'SELECT id,document_id FROM document_revision WHERE id=?',[id]),events=JSON.parse(row.value);
  must(r&&Array.isArray(events)&&events.length>0,503,'Повреждён цикл пересмотра');
  for(const [i,e] of events.entries()){
   const actor=isId(e.actor_account_id)&&one(db,'SELECT person_id FROM lc81_account WHERE id=?',[e.actor_account_id]);
   must(e.rev===i+1&&isId(e.id)&&['open','in_progress','closed'].includes(e.state)&&['take','close','schedule','owner_changed','draft','publish'].includes(e.command)&&actor?.person_id===e.actor_person_id&&Number.isFinite(Date.parse(e.at))&&(e.due_on===null||date(e.due_on))&&(e.notice_stage===null||isId(e.notice_stage)),503,'Повреждена история пересмотра');
   if(e.owner_id)must(isId(e.owner_id)&&isId(e.owner_employment_id)&&one(db,'SELECT id FROM person_assignment WHERE id=? AND person_id=?',[e.owner_employment_id,e.owner_id]),503,'Повреждён ответственный цикла');
   if(e.state==='closed')must(date(e.closed_on)&&noteOk(e.decision)&&Number.isFinite(Date.parse(e.closed_at)),503,'Повреждено решение пересмотра');
   if(e.draft_id)must(one(db,'SELECT id FROM document_revision WHERE id=? AND document_id=?',[e.draft_id,r.document_id]),503,'Повреждена связь черновика');
   if(e.command==='publish')must(e.state==='closed'&&e.outcome==='published'&&isId(e.publication_round_id)&&events[i-1]?.state==='in_progress'&&events[i-1]?.draft_id===e.draft_id&&one(db,"SELECT d.id FROM lc83_sop_decision d JOIN lc83_sop_round rr ON rr.id=d.round_id WHERE rr.id=? AND rr.revision_id=? AND d.command='publish' AND d.actor_account_id=? AND d.occurred_at=?",[e.publication_round_id,e.draft_id,e.actor_account_id,e.at]),503,'Повреждено подтверждение ввода редакции пересмотра');
  }
 }
 if(!exists(db,table))return;
 for(const r of rows(db,'SELECT o.*,v.document_id actual_document,e.person_id employment_person,a.person_id actor_person FROM lc825_sop_review_owner o JOIN document_revision v ON v.id=o.revision_id JOIN person_assignment e ON e.id=o.employment_id JOIN lc81_account a ON a.id=o.actor_account_id')){
  must(isId(r.id)&&r.actual_document===r.document_id&&r.employment_person===r.person_id&&r.actor_person&&Number.isSafeInteger(r.rev)&&r.rev>=1&&typeof r.note==='string'&&r.note.trim()&&r.note.length<=500&&Number.isFinite(Date.parse(r.changed_at)),503,'Повреждено назначение ответственного за СОП');
 }
}
