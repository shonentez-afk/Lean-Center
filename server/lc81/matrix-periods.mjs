// LC9.4B: one monthly workspace per actual organizational unit.
// The only approved matrix is still competency_matrix. Drafts contain column
// identities, never invented scores, copied goals or new training assignments.
import {createHash} from 'node:crypto';
import {one,rows,isId,uuid,canonical} from '../../src/core/primitives.js';
import {matrixRoster,columnChoices,matrixProjection,matrixFromRecord,closedMatrixSnapshot,archiveCorrectionProposal} from '../../src/modules/training/matrix-view.js';
import {applyEvent} from '../../src/core/db.js';
import {matrixApplicability} from '../../src/modules/training/matrix-applicability.js';
import {matrixRulePlan,matrixRuleOptions,changeMatrixRule,matrixRuleRevisionBasis} from './matrix-rules.mjs';
import {autoMatrix} from '../../src/modules/training/matrix-assistant.js';
import {matrixResource,trainingAssignmentResource,developmentResource,assessmentResource} from './read-policy.mjs';
import {saveMatrix,matrixScaleOptions} from './matrix-commands.mjs';
import {PilotError} from '../lc74-store.mjs';
import {matrixPreparationStart,matrixReviewDue,matrixResponsibleView} from './matrix-cycle.mjs';
export {matrixPreparationStart} from './matrix-cycle.mjs';

const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const key=c=>c.skill_id+':'+c.document_id;
const monthValid=m=>typeof m==='string'&&/^[2-9]\d{3}-(0[1-9]|1[0-2])$/.test(m);
export function monthBounds(month){
 must(monthValid(month),400,'Укажите месяц в формате ГГГГ-ММ');
 const start=month+'-01',d=new Date(start+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);
 const next=d.toISOString().slice(0,7);d.setUTCDate(0);return {start,end:d.toISOString().slice(0,10),next};
}
const previousMonth=m=>{const d=new Date(m+'-01T00:00:00Z');d.setUTCDate(0);return d.toISOString().slice(0,7)};
const table='lc9_matrix_period',events='lc9_matrix_period_event',versions='lc9_matrix_period_version';
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]);
const lookup=(db,unit,month)=>exists(db)?one(db,'SELECT * FROM '+table+' WHERE unit_id=? AND month=?',[unit,month]):null;
const native=(db,id)=>id?one(db,'SELECT * FROM competency_matrix WHERE id=?',[id]):null;
const readKeys=r=>JSON.parse(r.selection_json);
const leadDays=()=>Number(process.env.LC9_MATRIX_PREPARE_WEEKDAYS??3);
export const monthlyMatrixCode=(unit,month)=>'LC9M:'+unit+':'+month;
const unitResource=id=>({data:{},self:null,units:[id],assigned:[]});
const canRead=(a,id)=>!!a.read('org.read',id)&&a.scope('matrix.read',id,unitResource(id));
const canPrepare=(a,id)=>!!a.personId&&canRead(a,id)&&a.allows('matrix.create',id,unitResource(id))&&a.allows('matrix.detail',id,unitResource(id));
const readablePerson=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
const canRevise=(a,r,m)=>!!m&&m.state==='active'&&r.month===a.day.slice(0,7)&&canPrepare(a,r.unit_id)&&a.allows('matrix.retire',r.unit_id,unitResource(r.unit_id));
const canCorrect=(db,a,r,m)=>!!m&&m.state==='retired'&&a.day>=m.target_on&&canPrepare(a,r.unit_id)&&a.allows('matrix.retire',r.unit_id,unitResource(r.unit_id))&&descriptor(db,a,r).can_open&&closedMatrixSnapshot(db,m.id)?.closed_on===m.target_on;
const hasVersions=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[versions]);
const versionRecord=(db,id)=>hasVersions(db)?one(db,'SELECT * FROM '+versions+' WHERE matrix_id=?',[id]):null;
const membershipSlice=roster=>roster.map(({person_id,membership_id,shift_id,profession_id,position_id})=>({person_id,membership_id,shift_id,profession_id,position_id}));
const scaleOptions=matrixScaleOptions;
function ensure(db){
 db.run(`CREATE TABLE IF NOT EXISTS lc9_matrix_period(
 id TEXT PRIMARY KEY, unit_id TEXT NOT NULL REFERENCES org_unit(id), month TEXT NOT NULL,
 scale_id TEXT NOT NULL REFERENCES rating_scale(id), selection_json TEXT NOT NULL CHECK(json_valid(selection_json)),
 origin_id TEXT REFERENCES lc9_matrix_period(id), matrix_id TEXT UNIQUE REFERENCES competency_matrix(id),
 rev INTEGER NOT NULL CHECK(rev>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 manual INTEGER NOT NULL CHECK(manual IN(0,1)), UNIQUE(unit_id,month));
 CREATE TABLE IF NOT EXISTS lc9_matrix_period_event(
 id TEXT PRIMARY KEY, period_id TEXT NOT NULL REFERENCES lc9_matrix_period(id), rev INTEGER NOT NULL,
 action TEXT NOT NULL CHECK(action IN('prepare','selection','confirm')),
 actor_id TEXT REFERENCES person(id), occurred_at TEXT NOT NULL, reason TEXT NOT NULL,
 selection_json TEXT NOT NULL CHECK(json_valid(selection_json)), UNIQUE(period_id,rev));
 CREATE TRIGGER IF NOT EXISTS lc9_matrix_period_event_no_update BEFORE UPDATE ON lc9_matrix_period_event BEGIN SELECT RAISE(ABORT,'immutable matrix period event'); END;
 CREATE TRIGGER IF NOT EXISTS lc9_matrix_period_event_no_delete BEFORE DELETE ON lc9_matrix_period_event BEGIN SELECT RAISE(ABORT,'immutable matrix period event'); END;
 CREATE TABLE IF NOT EXISTS lc9_matrix_period_version(
 matrix_id TEXT PRIMARY KEY REFERENCES competency_matrix(id),
 period_id TEXT NOT NULL REFERENCES lc9_matrix_period(id), period_rev INTEGER NOT NULL,
 previous_matrix_id TEXT UNIQUE REFERENCES competency_matrix(id), actor_id TEXT NOT NULL REFERENCES person(id),
 occurred_at TEXT NOT NULL, reason TEXT NOT NULL, membership_json TEXT NOT NULL CHECK(json_valid(membership_json)),
 UNIQUE(period_id,period_rev));
 CREATE TRIGGER IF NOT EXISTS lc9_matrix_period_version_no_update BEFORE UPDATE ON lc9_matrix_period_version BEGIN SELECT RAISE(ABORT,'immutable matrix period version'); END;
 CREATE TRIGGER IF NOT EXISTS lc9_matrix_period_version_no_delete BEFORE DELETE ON lc9_matrix_period_version BEGIN SELECT RAISE(ABORT,'immutable matrix period version'); END;`);
}
function log(db,r,action,actor,at,reason){
 db.run('INSERT INTO '+events+' VALUES(?,?,?,?,?,?,?,?)',[uuid(),r.id,r.rev,action,actor,at,reason,r.selection_json]);
}
function recordVersion(db,r,matrixId,previousId,a,roster,reason){
 ensure(db);db.run('INSERT INTO '+versions+' VALUES(?,?,?,?,?,?,?,?)',[matrixId,r.id,r.rev,previousId,a.personId,a.at,reason,canonical(membershipSlice(roster))]);
}
// Refresh only an unreviewed successor. An explicit manual save, including
// a save of the unchanged list, locks the human choice until further review.
function syncNextDraft(db,r,a){
 const next=lookup(db,r.unit_id,monthBounds(r.month).next);
 if(!next||next.matrix_id||next.manual||next.scale_id!==r.scale_id||next.origin_id&&next.origin_id!==r.id)return;
 if(next.selection_json===r.selection_json&&next.origin_id===r.id)return;
 db.run('UPDATE '+table+' SET selection_json=?,origin_id=?,rev=rev+1,updated_at=? WHERE id=?',[r.selection_json,r.id,a.at,next.id]);
 const v=lookup(db,next.unit_id,next.month);log(db,v,'selection',a.personId,a.at,'Обновление непроверенного черновика после подтверждения предыдущего листа');a.audit('matrix.period.refresh',v.id);
}
function createDraft(db,{unit,month,scale,keys,origin=null,actor=null,at,reason}){
 ensure(db);const old=lookup(db,unit,month);if(old)return old;
 const id=uuid(),selection=canonical(keys);
 db.run('INSERT INTO '+table+'(id,unit_id,month,scale_id,selection_json,origin_id,matrix_id,rev,created_at,updated_at,manual) VALUES(?,?,?,?,?,?,NULL,1,?,?,0)',[id,unit,month,scale,selection,origin,at,at]);
 const r=lookup(db,unit,month);log(db,r,'prepare',actor,at,reason);return r;
}
function membership(db,person,on){
 const r=rows(db,"SELECT a.id,a.unit_id,a.shift_id,a.profession_id,a.position_id FROM person_assignment a WHERE a.person_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=?",[person,on,on]);
 return r.length===1?r[0]:null;
}
// A parent is not another copy of a child's matrix. A department's sheet
// contains its directly assigned staff and operations. No synthetic shifts.
function rosterAt(db,unit,on){
 return matrixRoster(db,on,unit).filter(r=>membership(db,r.person_id,on)?.unit_id===unit);
}
function catalog(db,a,unit){
 return columnChoices(db,unit).filter(c=>{
  if(!c.skill_id)return false;
  // Shared reference labels only inside the authorized matrix workflow; this
  // does not change the generic site-level directory authorization.
  if(!c.document_id)return !!(a.read('skill.read',c.skill_id)||a.scope('skill.read',c.skill_id,unitResource(unit)));
  if(!a.read('skill.read',c.skill_id))return false;
  const op=one(db,'SELECT unit_id FROM operation WHERE id=? AND archived=0',[c.operation_id]);
  return op?.unit_id===unit&&a.read('operation.read',c.operation_id)&&rows(db,"SELECT id FROM document_revision WHERE document_id=? AND state='effective'",[c.document_id]).some(r=>a.read('sop.read_effective',r.id));
 }).map(c=>({...c,key:key(c),revision_id:c.document_id?one(db,"SELECT id FROM document_revision WHERE document_id=? AND state='effective'",[c.document_id])?.id??null:null}));
}
function descriptor(db,a,r){
 if(!r)return null;
 const m=native(db,r.matrix_id),cfg=m&&matrixFromRecord(m);
 const canOpen=!!cfg&&!!a.read('matrix.read',m.id)&&a.allows('matrix.detail',m.id,matrixResource(db,m.unit_id,cfg.roster,cfg.columns,a.day,m.base_on));
 return {id:r.id,month:r.month,rev:r.rev,state:m?(m.state==='retired'?'closed':'active'):'draft',matrix_id:canOpen?m.id:null,version:canOpen?m.version_no:null,can_open:canOpen,updated_at:r.updated_at,manual:!!r.manual};
}
function periodVersions(db,a,r){
 if(!r?.matrix_id)return [];
 return rows(db,'SELECT * FROM competency_matrix WHERE code=? AND unit_id=? ORDER BY version_no DESC',[monthlyMatrixCode(r.unit_id,r.month),r.unit_id]).flatMap(m=>{
  const d=descriptor(db,a,{...r,matrix_id:m.id});
  if(!d.can_open)return [];
  const v=versionRecord(db,m.id);
  return [{id:m.id,version:m.version_no,state:m.id===r.matrix_id?d.state:'superseded',base_on:m.base_on,created_at:m.created_at,reason:v?.reason??null,correction:!!closedMatrixSnapshot(db,m.id)?.correction}];
 });
}
function preview(db,a,r){
 must(canPrepare(a,r.unit_id),403,'Подготовка матрицы недоступна');
 const {start,end}=monthBounds(r.month),on=start>a.day?start:a.day,current=rosterAt(db,r.unit_id,a.day),future=rosterAt(db,r.unit_id,on),currentSet=new Set(current.map(x=>x.person_id));
 const visible=future.filter(x=>readablePerson(a,x.person_id));
 const roster=visible.map(x=>{
  const m=membership(db,x.person_id,on);
  const localShift=m.shift_id&&a.scope('shift.read',m.shift_id,unitResource(r.unit_id))?one(db,'SELECT name FROM work_shift WHERE id=? AND archived=0',[m.shift_id])?.name:null;
  return {...x,membership_id:m.id,shift_id:m.shift_id,profession_id:m.profession_id,position_id:m.position_id,shift:m.shift_id?(a.read('shift.read',m.shift_id)?.data.name??localShift??'Смена'):null,current:currentSet.has(x.person_id)};
 });
 const choices=catalog(db,a,r.unit_id),selectedKeys=readKeys(r),selected=selectedKeys.map(k=>choices.find(c=>c.key===k)),columns=selected.filter(Boolean);
 const currentRows=visible.filter(x=>currentSet.has(x.person_id));
 const safeResource=currentRows.length&&columns.length&&matrixResource(db,r.unit_id,currentRows,columns,a.day,a.day);
 const canProject=!!safeResource&&a.allows('matrix.detail',r.unit_id,safeResource);
 const sizeOk=roster.length<=300&&columns.length<=150&&roster.length*columns.length<=12000;
 const applicability=canProject&&sizeOk?matrixRulePlan(db,r.unit_id,currentRows,columns,a.day):[];
 const projection=canProject&&sizeOk?matrixProjection(db,{roster:currentRows,columns,scale_id:r.scale_id,target_on:end,baseline:[],applicability},a.day):null;
 const data=sizeOk?roster.map(p=>columns.map(c=>{
  const x=projection?.cells.get(p.person_id+':'+c.skill_id);
  return x?{actual:x.actual,target:x.targetLevel,reason:x.reason,admission:x.admission,...(x.applicability?{applicability:x.applicability.status}: {})}:{actual:null,target:null,reason:p.current?'Нет доступного среза':'Будущее рабочее назначение',admission:''};
 })):[];
 const previous=lookup(db,r.unit_id,previousMonth(r.month)),before=descriptor(db,a,previous);
 // Use only visible original assignments/targets. Never clone or reschedule.
 const people=new Set(roster.filter(p=>p.current).map(p=>p.person_id)),skills=new Map(columns.map(c=>[c.skill_id,c])),training=[],openPairs=new Set();
 for(const t of rows(db,"SELECT t.id,t.trainee_id,t.skill_id,t.sop_revision_id,t.due_on,t.mentor_id,t.state,t.scale_id,r.document_id,r.state revision_state FROM training_assignment t LEFT JOIN document_revision r ON r.id=t.sop_revision_id WHERE t.source_sha256 IS NOT NULL AND t.state IN('planned','in_progress') ORDER BY t.due_on,t.id")){
  const col=skills.get(t.skill_id);if(!people.has(t.trainee_id)||!col||t.scale_id!==r.scale_id||col.document_id!==t.document_id)continue;
  openPairs.add(t.trainee_id+':'+t.skill_id);
  const res=trainingAssignmentResource(db,t.id,a.day);
  if(!res||!a.read('training.read',t.id)||!a.scope('training.detail',t.id,res))continue;
  training.push({id:t.id,person_id:t.trainee_id,skill_id:t.skill_id,due_on:t.due_on,state:t.state,review:t.revision_state!=='effective',instructor:readablePerson(a,t.mentor_id)?.data.display_name??null});
 }
 const reviewGoals=[];
 for(const g of rows(db,"SELECT g.id,g.skill_id,g.due_on,g.target_json,p.id plan_id,p.person_id FROM development_goal g JOIN development_plan p ON p.id=g.plan_id WHERE p.state='active' AND g.state='open' AND g.due_on<? AND g.skill_id IS NOT NULL ORDER BY g.due_on,g.id",[start])){
  if(!people.has(g.person_id)||!skills.has(g.skill_id)||openPairs.has(g.person_id+':'+g.skill_id))continue;
  const target=JSON.parse(g.target_json),plan=one(db,'SELECT * FROM development_plan WHERE id=?',[g.plan_id]),resource=developmentResource(db,plan,a.day);
  if(target.scale_id===r.scale_id&&a.read('development.read',g.plan_id)&&resource&&a.scope('development.detail',g.plan_id,resource))reviewGoals.push({id:g.id,plan_id:g.plan_id,person_id:g.person_id,skill_id:g.skill_id,due_on:g.due_on,target:target.target_level});
 }
 const oldMatrix=before?.can_open?native(db,before.matrix_id):null,oldRoster=oldMatrix?matrixFromRecord(oldMatrix).roster:current;
 const oldIds=new Set(oldRoster.map(x=>x.person_id)),newIds=new Set(roster.map(x=>x.person_id));
 const differences={joining:roster.filter(x=>!oldIds.has(x.person_id)).map(x=>x.name),leaving:oldRoster.filter(x=>!newIds.has(x.person_id)&&readablePerson(a,x.person_id)).map(x=>x.name),changed:roster.filter(x=>x.current&&on!==a.day&&membership(db,x.person_id,a.day)?.shift_id!==x.shift_id).map(x=>x.name)};
 const canConfirm=r.month===a.day.slice(0,7)&&visible.length===future.length&&roster.length>0&&sizeOk&&selected.length===columns.length&&columns.length>0&&canProject&&scaleOptions(db,a,r.unit_id).some(s=>s.id===r.scale_id);
 const result={day:a.day,roster_on:on,end,scale_id:r.scale_id,columns,choices,selected:columns.map(c=>c.key),unresolved:selected.length-columns.length,roster,cells:data,applicability,training,review_goals:reviewGoals,differences,previous:before,previous_preliminary:!!before&&before.state!=='closed',incomplete:visible.length!==future.length||!canProject&&!!(currentRows.length&&columns.length),size_ok:sizeOk,can_confirm:!!canConfirm};
 // Review token protects the exact displayed data including current dates,
 // facts, roster/shift identity and SOP revision, not just the draft revision.
 const token=createHash('sha256').update(canonical({id:r.id,rev:r.rev,day:a.day,roster,columns,cells:data,applicability,rule_revisions:matrixRuleRevisionBasis(db,r.unit_id),training,reviewGoals,previous:before?.state??null})).digest('hex');
 return {...result,token};
}
export function matrixPeriods(db,a,unit=null,month=null){
 must(a.permissions.includes('matrix.read'),403,'Матрицы недоступны');
 const current=a.day.slice(0,7),next=monthBounds(current).next;
 const units=rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>canRead(a,x.id)).map(x=>({...x,can_prepare:canPrepare(a,x.id),current:descriptor(db,a,lookup(db,x.id,current)),next:descriptor(db,a,lookup(db,x.id,next))}));
 if(unit===null)return {day:a.day,current_month:current,next_month:next,units};
 must(isId(unit)&&units.some(x=>x.id===unit),404,'Подразделение недоступно');
 const m=month??current;monthBounds(m);
 const p=lookup(db,unit,m),may=canPrepare(a,unit),prior=lookup(db,unit,previousMonth(m));
 const history=exists(db)?rows(db,'SELECT * FROM '+table+' WHERE unit_id=? ORDER BY month DESC',[unit]).map(r=>descriptor(db,a,r)):[];
 return {day:a.day,current_month:current,next_month:next,units,unit_id:unit,month:m,period:descriptor(db,a,p),history,
  can_prepare:may&&!p&&[current,next].includes(m),scales:may?scaleOptions(db,a,unit):[],prior_scale:may?prior?.scale_id??null:null,
  draft:p&&!p.matrix_id&&may?preview(db,a,p):null,
  versions:periodVersions(db,a,p),revision:p&&canRevise(a,p,native(db,p.matrix_id))?revisionView(db,a,p,native(db,p.matrix_id),readKeys(p)):null,
  can_correct:!!p&&canCorrect(db,a,p,native(db,p.matrix_id)),responsible:matrixResponsibleView(db,a,unit),schedule:a.clockConfigured?{prepare_on:matrixPreparationStart(m,leadDays(),db),review_due:matrixReviewDue(db,m)}:null};
}
export function matrixPeriodById(db,a,id){
 must(isId(id)&&exists(db),404,'Период недоступен');
 const r=one(db,'SELECT unit_id,month FROM '+table+' WHERE id=?',[id]);
 must(r&&canRead(a,r.unit_id),404,'Период недоступен');
 return matrixPeriods(db,a,r.unit_id,r.month);
}
export function prepareMatrixPeriod(db,a,f){
 must(exact(f,['unit_id','month','scale_id'])&&isId(f.unit_id)&&(f.scale_id===null||isId(f.scale_id)),400,'Неверные реквизиты периода');
 const {start}=monthBounds(f.month),current=a.day.slice(0,7);
 must([current,monthBounds(current).next].includes(f.month),409,'Можно подготовить только текущий или следующий месяц');
 must(canPrepare(a,f.unit_id),403,'Подготовка матрицы недоступна');
 const old=lookup(db,f.unit_id,f.month);if(old)return descriptor(db,a,old);
 const prior=lookup(db,f.unit_id,previousMonth(f.month)),scale=prior?.scale_id??f.scale_id;
 must(scaleOptions(db,a,f.unit_id).some(s=>s.id===scale)&&(!prior||f.scale_id===null||f.scale_id===scale),409,'Выберите корпоративную шкалу; при переносе она сохраняется');
 const on=start>a.day?start:a.day,roster=rosterAt(db,f.unit_id,on).filter(p=>readablePerson(a,p.person_id)),choices=catalog(db,a,f.unit_id);
 // Preserve manual sequence, including temporarily unavailable columns. A
 // missing reference is a blocking review item rather than silent removal.
 const suggested=prior?readKeys(prior):autoMatrix(db,roster,choices,on,scale,{allSops:false}).keys,keys=suggested.length<=150?suggested:[];
 const r=createDraft(db,{unit:f.unit_id,month:f.month,scale,keys,origin:prior?.id??null,actor:a.personId,at:a.at,reason:prior?'Подготовка по предыдущему периоду':suggested.length>150?'Требуется ручной выбор: подбор превышает лимит':'Подбор по профилям профессий'});
 a.audit('matrix.period.prepare',r.id);return descriptor(db,a,r);
}
function requireDraft(db,a,f){
 must(isId(f.unit_id)&&monthValid(f.month)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>0,400,'Неверный период или версия');
 must(canPrepare(a,f.unit_id),403,'Подготовка матрицы недоступна');
 const r=lookup(db,f.unit_id,f.month);
 must(r&&!r.matrix_id,409,'Период уже подтверждён или не подготовлен');
 must(r.rev===f.expected_revision,409,'Черновик изменён; откройте его заново');return r;
}
export function editMatrixPeriod(db,a,f){
 must(exact(f,['unit_id','month','expected_revision','keys','reason'])&&Array.isArray(f.keys)&&f.keys.length<=150&&f.keys.every(k=>typeof k==='string'&&k.length<=80)&&new Set(f.keys).size===f.keys.length&&typeof f.reason==='string'&&f.reason.trim().length>0&&f.reason.length<=500,400,'Неверный перечень операций или причина');
 const r=requireDraft(db,a,f),current=a.day.slice(0,7);
 must([current,monthBounds(current).next].includes(r.month),409,'Истёкший черновик нельзя изменять задним числом');
 const choices=catalog(db,a,r.unit_id),keys=f.keys.map(k=>choices.find(c=>c.key===k));
 must(keys.every(Boolean)&&new Set(keys.map(c=>c.skill_id)).size===keys.length,403,'Есть недоступные или повторяющиеся навыки');
 if(canonical(f.keys)===r.selection_json&&r.manual)return descriptor(db,a,r);
 db.run('UPDATE '+table+' SET selection_json=?,rev=rev+1,updated_at=?,manual=1 WHERE id=?',[canonical(f.keys),a.at,r.id]);
 const v=lookup(db,r.unit_id,r.month);log(db,v,'selection',a.personId,a.at,f.reason.trim());a.audit('matrix.period.selection',r.id);return descriptor(db,a,v);
}
export function confirmMatrixPeriod(db,a,f){
 must(exact(f,['unit_id','month','expected_revision','token'])&&typeof f.token==='string'&&/^[0-9a-f]{64}$/.test(f.token),400,'Неверное подтверждение периода');
 const r=requireDraft(db,a,f),p=preview(db,a,r);
 must(p.can_confirm,409,'Подтверждение возможно в текущем месяце после проверки полного состава, шкалы и СОП');
 must(p.token===f.token,409,'Исходные данные изменились; повторно проверьте лист');
 const title='Матрица компетенций · '+r.month+' · '+a.read('org.read',r.unit_id).data.name;
 const matrix=saveMatrix(db,{code:monthlyMatrixCode(r.unit_id,r.month),title:title.slice(0,200),unit_id:r.unit_id,scale_id:r.scale_id,base_on:a.day,target_on:p.end,person_ids:p.roster.map(x=>x.person_id),columns:p.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})),previous_id:null,previous_rev:0},a,{monthly:true,applicability:p.applicability});
 db.run('UPDATE '+table+' SET matrix_id=?,rev=rev+1,updated_at=? WHERE id=?',[matrix.id,a.at,r.id]);
 const v=lookup(db,r.unit_id,r.month);log(db,v,'confirm',a.personId,a.at,'Подтверждение рабочего листа');recordVersion(db,v,matrix.id,null,a,p.roster,'Подтверждение рабочего листа');syncNextDraft(db,v,a);a.audit('matrix.period.confirm',r.id);
 return descriptor(db,a,v);
}
// Revising an active period creates the next native competency_matrix version.
// The approved pointer and immutable journal advance in the same mutation.
const validSelection=keys=>Array.isArray(keys)&&keys.length<=150&&keys.every(k=>typeof k==='string'&&k.length<=80)&&new Set(keys).size===keys.length;
function activeForRevision(db,a,f){
 must(isId(f.unit_id)&&monthValid(f.month)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>0,400,'Неверный период или версия');
 must(canPrepare(a,f.unit_id)&&a.allows('matrix.retire',f.unit_id,unitResource(f.unit_id)),403,'Пересмотр матрицы недоступен');
 const r=lookup(db,f.unit_id,f.month),m=native(db,r?.matrix_id);
 must(r&&canRevise(a,r,m),409,'Пересмотр возможен только для действующего листа текущего месяца; закрытый период не открывается заново');
 must(r.rev===f.expected_revision,409,'Период изменён; откройте его заново');
 return {r,m};
}
function revisionView(db,a,r,m,keys){
 const oldKeys=readKeys(r),choices=catalog(db,a,r.unit_id);
 // An inaccessible old reference may be retained only as an unresolved item.
 const selected=keys.map(k=>choices.find(c=>c.key===k));
 must(keys.every((k,i)=>!!selected[i]||oldKeys.includes(k))&&new Set(selected.filter(Boolean).map(c=>c.skill_id)).size===selected.filter(Boolean).length,403,'Есть недоступные или повторяющиеся навыки');
 const p=preview(db,a,{...r,selection_json:canonical(keys)}),old=matrixFromRecord(m),v=versionRecord(db,m.id);
 const oldMembership=v?JSON.parse(v.membership_json):old.roster.map(x=>{const h=membership(db,x.person_id,m.base_on);return {person_id:x.person_id,membership_id:h?.id??null,shift_id:h?.shift_id??null,profession_id:h?.profession_id??null,position_id:h?.position_id??null}});
 const oldByPerson=new Map(old.roster.map(x=>[x.person_id,x])),oldLinks=new Map(oldMembership.map(x=>[x.person_id,x])),newIds=new Set(p.roster.map(x=>x.person_id));
 const currentLinks=membershipSlice(p.roster),linkMap=new Map(currentLinks.map(x=>[x.person_id,x]));
 const changed=p.roster.filter(x=>{const b=oldByPerson.get(x.person_id);return b&&(b.name!==x.name||b.position!==x.position||b.instructor!==x.instructor||canonical(oldLinks.get(x.person_id)??null)!==canonical(linkMap.get(x.person_id)))});
 const joining=p.roster.filter(x=>!oldByPerson.has(x.person_id)),leaving=old.roster.filter(x=>!newIds.has(x.person_id));
 const visibleLeaving=leaving.filter(x=>readablePerson(a,x.person_id));
 const applicabilityChanged=canonical(matrixApplicability(db,m.id)??[])!==canonical(p.applicability);
 const altered=applicabilityChanged||!v||canonical(oldKeys)!==canonical(keys)||joining.length>0||leaving.length>0||changed.length>0||canonical(old.roster.map(x=>x.person_id))!==canonical(p.roster.map(x=>x.person_id));
 const token=createHash('sha256').update(canonical({preview:p.token,matrix_id:m.id,matrix_rev:m.rev,keys})).digest('hex');
 // Never disclose keys for inaccessible old columns. The unresolved count
 // and explicit selection of accessible columns are sufficient to review.
 return {...p,token,keys:keys.filter((k,i)=>!!selected[i]),comparison_exact:!!v,applicability_changed:applicabilityChanged,changed:!!altered,can_confirm:p.can_confirm&&altered,
  differences:{joining:joining.map(x=>x.name),leaving:visibleLeaving.map(x=>x.name),changed:changed.map(x=>x.name),hidden_leaving:visibleLeaving.length!==leaving.length}};
}
export function matrixPeriodRevisionPreview(db,a,f){
 must(exact(f,['unit_id','month','expected_revision','keys'])&&validSelection(f.keys),400,'Неверный перечень для пересмотра');
 const {r,m}=activeForRevision(db,a,f);
 return revisionView(db,a,r,m,f.keys);
}
export function reviseMatrixPeriod(db,a,f){
 must(exact(f,['unit_id','month','expected_revision','keys','token','reason'])&&validSelection(f.keys)&&typeof f.token==='string'&&/^[0-9a-f]{64}$/.test(f.token)&&typeof f.reason==='string'&&f.reason.trim().length>0&&f.reason.length<=500,400,'Укажите перечень, проверенный предпросмотр и основание новой версии');
 const {r,m}=activeForRevision(db,a,f),p=revisionView(db,a,r,m,f.keys),reason=f.reason.trim();
 must(p.can_confirm,409,'Нет изменений либо неполный состав, шкала или перечень');
 must(p.token===f.token,409,'Исходные данные изменились; повторно проверьте лист');
 const title='Матрица компетенций · '+r.month+' · '+a.read('org.read',r.unit_id).data.name;
 const matrix=saveMatrix(db,{code:monthlyMatrixCode(r.unit_id,r.month),title:title.slice(0,200),unit_id:r.unit_id,scale_id:r.scale_id,base_on:a.day,target_on:p.end,person_ids:p.roster.map(x=>x.person_id),columns:p.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})),previous_id:m.id,previous_rev:m.rev},a,{monthly:true,monthlyRevision:{previous_id:m.id,reason},applicability:p.applicability});
 db.run('UPDATE '+table+' SET matrix_id=?,selection_json=?,rev=rev+1,updated_at=?,manual=1 WHERE id=?',[matrix.id,canonical(f.keys),a.at,r.id]);
 const next=lookup(db,r.unit_id,r.month);log(db,next,'confirm',a.personId,a.at,reason);recordVersion(db,next,matrix.id,m.id,a,p.roster,reason);syncNextDraft(db,next,a);a.audit('matrix.period.revise',r.id);
 return descriptor(db,a,next);
}
// LC9.4C: versioned reusable column layouts. Templates never contain
// employees, assessment values, admissions, goals or training assignments.
const layoutTable='lc9_matrix_layout_version';
const hasLayouts=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[layoutTable]);
const layoutNameKey=s=>s.normalize('NFKC').trim().toLocaleLowerCase('ru-RU').replace(/\s+/g,' ');
const layoutText=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s);
const layoutKeys=keys=>validSelection(keys)&&keys.length>0&&keys.every(k=>{const parts=k.split(':');return parts.length===2&&isId(parts[0])&&(parts[1]==='null'||isId(parts[1]))})&&new Set(keys.map(k=>k.split(':')[0])).size===keys.length;
function ensureLayouts(db){
 db.run(`CREATE TABLE IF NOT EXISTS lc9_matrix_layout_version(
  id TEXT PRIMARY KEY,layout_id TEXT NOT NULL,unit_id TEXT NOT NULL REFERENCES org_unit(id),
  scale_id TEXT NOT NULL REFERENCES rating_scale(id),rev INTEGER NOT NULL CHECK(rev>0),
  name TEXT NOT NULL,name_key TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('active','archived')),
  selection_json TEXT NOT NULL CHECK(json_valid(selection_json)),actor_id TEXT NOT NULL REFERENCES person(id),
  occurred_at TEXT NOT NULL,reason TEXT NOT NULL,UNIQUE(layout_id,rev));
 CREATE INDEX IF NOT EXISTS lc9_matrix_layout_unit ON lc9_matrix_layout_version(unit_id,layout_id,rev);
 CREATE TRIGGER IF NOT EXISTS lc9_matrix_layout_no_update BEFORE UPDATE ON lc9_matrix_layout_version BEGIN SELECT RAISE(ABORT,'immutable matrix template'); END;
 CREATE TRIGGER IF NOT EXISTS lc9_matrix_layout_no_delete BEFORE DELETE ON lc9_matrix_layout_version BEGIN SELECT RAISE(ABORT,'immutable matrix template'); END;`);
}
function latestLayouts(db,unit){
 return hasLayouts(db)?rows(db,'SELECT a.* FROM '+layoutTable+' a WHERE unit_id=? AND rev=(SELECT max(b.rev) FROM '+layoutTable+' b WHERE b.layout_id=a.layout_id) ORDER BY name_key,layout_id',[unit]):[];
}
function layoutContext(db,a,unit,month){
 must(isId(unit)&&monthValid(month),400,'Укажите подразделение и месяц');
 must(canPrepare(a,unit),403,'Конструктор матрицы недоступен');
 const r=lookup(db,unit,month),current=a.day.slice(0,7);
 must(r&&[current,monthBounds(current).next].includes(month)&&(!r.matrix_id||canRevise(a,r,native(db,r.matrix_id))),409,'Нужен черновик текущего или следующего месяца либо действующий лист для пересмотра');
 const choices=catalog(db,a,unit);
 must(scaleOptions(db,a,unit).some(s=>s.id===r.scale_id),403,'Корпоративная шкала недоступна');
 return {r,choices};
}
function allowedLayout(choices,keys){
 const selected=keys.map(k=>choices.find(c=>c.key===k));
 return layoutKeys(keys)&&selected.every(Boolean);
}
function layoutView(db,r,choices,scale){
 const keys=readKeys(r),visible=keys.filter(k=>choices.some(c=>c.key===k)),usable=r.state==='active'&&r.scale_id===scale&&allowedLayout(choices,keys);
 const history=rows(db,'SELECT rev,name,state,occurred_at,reason FROM '+layoutTable+' WHERE layout_id=? ORDER BY rev DESC LIMIT 20',[r.layout_id]);
 return {id:r.layout_id,rev:r.rev,name:r.name,state:r.state,scale_id:r.scale_id,count:keys.length,unresolved:keys.length-visible.length,usable,keys:usable?keys:[],history,history_count:r.rev};
}
function legacyLayouts(db,a,r,choices){
 return rows(db,"SELECT * FROM competency_matrix WHERE unit_id=? AND code NOT LIKE 'LC9M:%' ORDER BY code,version_no DESC",[r.unit_id]).flatMap(m=>{
  if(!a.read('matrix.read',m.id))return [];
  const cfg=matrixFromRecord(m);
  if(!a.allows('matrix.detail',m.id,matrixResource(db,m.unit_id,cfg.roster,cfg.columns,a.day,m.base_on)))return [];
  const keys=cfg.columns.map(key),usable=m.scale_id===r.scale_id&&allowedLayout(choices,keys);
  return [{id:m.id,rev:m.version_no,name:m.title,code:m.code,state:m.state,count:keys.length,unresolved:keys.filter(k=>!choices.some(c=>c.key===k)).length,usable,keys:usable?keys:[]}];
 });
}
function layoutSuggestions(db,a,r,choices){
 const on=monthBounds(r.month).start>a.day?monthBounds(r.month).start:a.day,full=rosterAt(db,r.unit_id,on),roster=full.filter(p=>readablePerson(a,p.person_id)),suggested=autoMatrix(db,roster,choices,on,r.scale_id,{allSops:false});
 const memberships=roster.map(p=>membership(db,p.person_id,on)).filter(Boolean);
 const profs=new Set(memberships.map(p=>p.profession_id).filter(Boolean));
 const requirements=rows(db,"SELECT profession_id,skill_id FROM role_requirement WHERE scale_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[r.scale_id,on,on]).filter(x=>profs.has(x.profession_id));
 const bySkill=new Map();for(const q of requirements){if(!bySkill.has(q.skill_id))bySkill.set(q.skill_id,new Set());bySkill.get(q.skill_id).add(q.profession_id)}
 const placeTable=!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_place_assignment'"),byPlace=new Map(),employments=new Set(memberships.map(p=>p.id)),seenPeople=new Set();
 if(placeTable)for(const p of rows(db,"SELECT p.employment_id,p.workplace_id FROM lc9_place_assignment p JOIN workplace w ON w.id=p.workplace_id AND w.archived=0 WHERE w.unit_id=? AND p.valid_from<=? AND coalesce(p.valid_to,'9999-12-31')>=?",[r.unit_id,on,on])){
  if(!employments.has(p.employment_id)||!a.read('workplace.read',p.workplace_id))continue;
  if(!byPlace.has(p.workplace_id))byPlace.set(p.workplace_id,new Set());byPlace.get(p.workplace_id).add(p.employment_id);seenPeople.add(p.employment_id);
 }
 const annotated=choices.map(c=>{
  const op=c.operation_id?one(db,'SELECT workplace_id FROM operation WHERE id=?',[c.operation_id]):null,workplace=op?.workplace_id&&a.read('workplace.read',op.workplace_id);
  return {...c,profile_count:memberships.filter(p=>bySkill.get(c.skill_id)?.has(p.profession_id)).length,workplace:workplace?.data.name??null,workplace_count:workplace?byPlace.get(op.workplace_id)?.size??0:null};
 });
 const workplaceKeys=[],ambiguous=new Set();
 for(const c of annotated.filter(c=>c.workplace_count>0)){
  // Multiple current SOP documents for a skill require an explicit choice.
  if(choices.filter(x=>x.skill_id===c.skill_id).length!==1){ambiguous.add(c.skill_id);continue}
  workplaceKeys.push(c.key);
 }
 return {on,roster_count:roster.length,incomplete:roster.length!==full.length,confirmed_workplace_people:seenPeople.size,choices:annotated,profile:{keys:suggested.keys,missing:suggested.missing.length,ambiguous:suggested.ambiguous.length,unprofiled:suggested.unprofiled.length},workplaces:{keys:workplaceKeys,ambiguous:ambiguous.size}};
}
export function matrixLayoutOptions(db,a,unit,month){
 const {r,choices}=layoutContext(db,a,unit,month),suggestions=layoutSuggestions(db,a,r,choices);
 return {unit_id:unit,month,period_revision:r.rev,scale_id:r.scale_id,...suggestions,templates:latestLayouts(db,unit).map(x=>layoutView(db,x,choices,r.scale_id)),legacy:legacyLayouts(db,a,r,choices)};
}
export function matrixPeriodRuleOptions(db,a,unit,month){
 const {r,choices}=layoutContext(db,a,unit,month);
 return {...matrixRuleOptions(db,a,unit,a.day,choices),period_revision:r.rev};
}
export function changeMatrixPeriodRule(db,a,f){
 const {r,choices}=layoutContext(db,a,f?.unit_id,f?.month);
 return changeMatrixRule(db,a,r.unit_id,a.day,choices,f);
}
export function saveMatrixLayout(db,a,f){
 const {r,choices}=layoutContext(db,a,f?.unit_id,f?.month);
 must(exact(f,['unit_id','month','id','expected_revision','name','keys','reason'])&&(f.id===null||isId(f.id))&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0&&layoutText(f.name,100)&&layoutText(f.reason,500)&&layoutKeys(f.keys),400,'Укажите название, проверенный перечень и основание шаблона');
 must(allowedLayout(choices,f.keys),403,'Шаблон содержит недоступные или повторяющиеся компетенции');
 const all=latestLayouts(db,r.unit_id),old=f.id===null?null:all.find(x=>x.layout_id===f.id);
 must(f.id===null?f.expected_revision===0:old?.state==='active'&&old.rev===f.expected_revision&&old.scale_id===r.scale_id,409,'Шаблон изменён, архивирован или недоступен');
 const name=f.name.trim(),normalized=layoutNameKey(name);
 must(!all.some(x=>x.state==='active'&&x.layout_id!==old?.layout_id&&x.name_key===normalized),409,'Шаблон с таким названием уже существует');
 if(!old)must(all.filter(x=>x.state==='active').length<50,409,'Допустимо не более 50 действующих шаблонов подразделения');
 if(old&&old.name===name&&old.selection_json===canonical(f.keys))return layoutView(db,old,choices,r.scale_id);
 ensureLayouts(db);const id=uuid(),logical=old?.layout_id??id;
 db.run('INSERT INTO '+layoutTable+' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,logical,r.unit_id,r.scale_id,(old?.rev??0)+1,name,normalized,'active',canonical(f.keys),a.personId,a.at,f.reason.trim()]);
 a.audit('matrix.template.save',id);
 return layoutView(db,one(db,'SELECT * FROM '+layoutTable+' WHERE id=?',[id]),choices,r.scale_id);
}
export function archiveMatrixLayout(db,a,f){
 const {r,choices}=layoutContext(db,a,f?.unit_id,f?.month);
 must(exact(f,['unit_id','month','id','expected_revision','reason'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>0&&layoutText(f.reason,500),400,'Укажите шаблон, версию и основание');
 const old=latestLayouts(db,r.unit_id).find(x=>x.layout_id===f.id);
 must(old?.state==='active'&&old.rev===f.expected_revision,409,'Шаблон изменён, архивирован или недоступен');
 const id=uuid();db.run('INSERT INTO '+layoutTable+' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,old.layout_id,old.unit_id,old.scale_id,old.rev+1,old.name,old.name_key,'archived',old.selection_json,a.personId,a.at,f.reason.trim()]);
 a.audit('matrix.template.archive',id);
 return layoutView(db,one(db,'SELECT * FROM '+layoutTable+' WHERE id=?',[id]),choices,r.scale_id);
}
export function applyMatrixLayout(db,a,f){
 must(exact(f,['unit_id','month','expected_revision','source','source_id','source_revision','reason'])&&['template','legacy'].includes(f.source)&&isId(f.source_id)&&Number.isSafeInteger(f.source_revision)&&f.source_revision>0&&layoutText(f.reason,350),400,'Укажите источник перечня, его версию и основание');
 const draft=requireDraft(db,a,f),{r,choices}=layoutContext(db,a,f.unit_id,f.month);
 let source;
 if(f.source==='template'){
  const t=latestLayouts(db,r.unit_id).find(x=>x.layout_id===f.source_id);
  if(t)source=layoutView(db,t,choices,r.scale_id);
 }else source=legacyLayouts(db,a,r,choices).find(x=>x.id===f.source_id);
 must(source?.usable&&source.rev===f.source_revision,409,'Источник перечня изменён, архивирован или содержит недоступные связи');
 const provenance=(f.source==='template'?'Шаблон ':'Разовая матрица ')+source.id+' v'+source.rev+' · '+f.reason.trim();
 return editMatrixPeriod(db,a,{unit_id:r.unit_id,month:r.month,expected_revision:draft.rev,keys:source.keys,reason:provenance});
}
export function checkMatrixLayoutIntegrity(db){
 if(!hasLayouts(db))return;
 const prev=new Map(),names=new Set();
 for(const r of rows(db,'SELECT * FROM '+layoutTable+' ORDER BY layout_id,rev')){
  const p=prev.get(r.layout_id),keys=readKeys(r);
  must(isId(r.id)&&isId(r.layout_id)&&isId(r.unit_id)&&isId(r.scale_id)&&isId(r.actor_id)&&r.rev===(p?.rev??0)+1&&(!p?r.id===r.layout_id&&r.state==='active':p.state==='active'&&p.unit_id===r.unit_id&&p.scale_id===r.scale_id)&&['active','archived'].includes(r.state)&&layoutText(r.name,100)&&r.name_key===layoutNameKey(r.name)&&layoutText(r.reason,500)&&Number.isFinite(Date.parse(r.occurred_at))&&layoutKeys(keys),503,'Повреждён журнал шаблонов матриц');
  if(r.state==='archived')must(p&&p.name===r.name&&p.selection_json===r.selection_json,503,'Архивирование изменило перечень шаблона');
  for(const k of keys){const [skill,doc]=k.split(':');must(one(db,'SELECT id FROM skill WHERE id=?',[skill])&&(doc==='null'||one(db,'SELECT id FROM document WHERE id=?',[doc])),503,'Отсутствует исходная связь шаблона')}
  prev.set(r.layout_id,r);
 }
 for(const r of prev.values())if(r.state==='active'){const k=r.unit_id+':'+r.name_key;must(!names.has(k),503,'Дублируется название шаблона');names.add(k)}
}
// Archive corrections create another retired native version. No closed
// period is reopened, and a late closing date is never backdated.
function archivedForCorrection(db,a,f){
 must(isId(f.unit_id)&&monthValid(f.month)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>0,400,'Неверный период или версия');
 must(canPrepare(a,f.unit_id)&&a.allows('matrix.retire',f.unit_id,unitResource(f.unit_id)),403,'Архивная корректировка недоступна');
 const r=lookup(db,f.unit_id,f.month),m=native(db,r?.matrix_id);
 must(r&&canCorrect(db,a,r,m),409,'Нужна последняя закрытая версия с сохранённым срезом на последний день периода и полным доступом');
 must(r.rev===f.expected_revision,409,'Период изменён; откройте его заново');
 const s=closedMatrixSnapshot(db,m.id),v=versionRecord(db,m.id),members=v?JSON.parse(v.membership_json):s.roster.map(x=>({person_id:x.person_id,membership_id:x.base_membership?.id??null,shift_id:x.base_membership?.shift_id??null,profession_id:x.base_membership?.profession_id??null,position_id:x.base_membership?.position_id??null}));
 must(members.every(x=>isId(x.membership_id)),409,'Нет подтверждённого кадрового основания исходной версии');
 return {r,m,members};
}
function correctionView(db,a,r,m){
 let q;try{q=archiveCorrectionProposal(db,m,a.at)}catch(e){throw new PilotError(409,String(e.message||'Архивная корректировка недоступна'))}
 // A corrector must have the complete approved sheet and full access to
 // every late source; do not reveal the identity/value of hidden facts.
 const visible=q.changes.every(c=>{const f=one(db,'SELECT * FROM assessment_session WHERE id=?',[c.assessment_id]),resource=assessmentResource(db,f,a.day);return !!resource&&!!a.read('assessment.read',c.assessment_id)&&a.scope('assessment.detail',c.assessment_id,resource)});
 must(visible,403,'Необходим полный доступ к источникам архивной корректировки');
 const token=createHash('sha256').update(canonical({period:r.id,rev:r.rev,matrix:m.id,matrix_rev:m.rev,changes:q.changes})).digest('hex');
 const cfg=matrixFromRecord(m),people=new Map(cfg.roster.map(x=>[x.person_id,x.name])),skills=new Map(cfg.columns.map(x=>[x.skill_id,x.title]));
 return {matrix_id:m.id,version:m.version_no,closed_on:q.old.closed_on,closed_at:q.old.closed_at,changes:q.changes.map(c=>({...c,person:people.get(c.person_id),skill:skills.get(c.skill_id)})),totals_before:q.old.total,totals_after:q.total,can_confirm:q.changes.length>0,token};
}
export function matrixPeriodCorrectionPreview(db,a,f){
 must(exact(f,['unit_id','month','expected_revision']),400,'Неверный период');
 const {r,m}=archivedForCorrection(db,a,f);return correctionView(db,a,r,m);
}
export function correctMatrixPeriod(db,a,f){
 must(exact(f,['unit_id','month','expected_revision','token','reason'])&&typeof f.token==='string'&&/^[0-9a-f]{64}$/.test(f.token)&&typeof f.reason==='string'&&f.reason.trim()&&f.reason.length<=500,400,'Укажите проверенный предпросмотр и основание архивной корректировки');
 const {r,m,members}=archivedForCorrection(db,a,f),q=correctionView(db,a,r,m);
 must(q.can_confirm&&q.token===f.token,409,'Нет новых оценок либо данные изменились; обновите предпросмотр');
 const id=uuid(),eventId=uuid(),reason=f.reason.trim();
 try{applyEvent(db,{id:eventId,entity_type:'competency_matrix',entity_id:id,operation:'create',expected_revision:0,payload:{command:'correct_closed',previous_id:m.id,previous_rev:m.rev,actor_id:a.personId,reason,assessment_ids:q.changes.map(c=>c.assessment_id),business_offset_minutes:a.offsetMinutes??0},occurred_at:a.at})}catch(e){throw new PilotError(422,'Корректировка не прошла проверку: '+String(e.message||'ошибка').split('\n')[0].slice(0,220))}
 db.run('UPDATE '+table+' SET matrix_id=?,rev=rev+1,updated_at=?,manual=1 WHERE id=?',[id,a.at,r.id]);
 const next=lookup(db,r.unit_id,r.month);log(db,next,'confirm',a.personId,a.at,reason);recordVersion(db,next,id,m.id,a,members,reason);a.audit('matrix.period.correct_closed',eventId);
 return descriptor(db,a,next);
}
// Process-only preparation. No synthetic user, no approval, no copied values.
// A missed start is caught up in the current month from its immediate prior
// confirmed period. The default Mon–Fri calendar can be explicitly overridden.
export function dueMatrixPeriods(db,clock,lead=3){
 if(!clock.configured||!exists(db))return [];
 const current=clock.day.slice(0,7),next=monthBounds(current).next,out=[];
 const candidates=rows(db,'SELECT * FROM '+table+' WHERE month IN (?,?) AND matrix_id IS NOT NULL ORDER BY unit_id,month',[previousMonth(current),current]);
 for(const r of candidates){
  const month=monthBounds(r.month).next;
  if(month===next&&clock.day<matrixPreparationStart(next,lead,db)||month!==current&&month!==next)continue;
  if(!lookup(db,r.unit_id,month)&&one(db,'SELECT id FROM org_unit WHERE id=? AND archived=0',[r.unit_id]))out.push({unit_id:r.unit_id,month,origin_id:r.id});
 }
 return out.slice(0,20);
}
export function prepareDueMatrixPeriods(db,clock,candidates,lead=3){
 const allowed=dueMatrixPeriods(db,clock,lead);let prepared=0;
 for(const f of candidates){
  if(!allowed.some(x=>x.unit_id===f.unit_id&&x.month===f.month&&x.origin_id===f.origin_id)||lookup(db,f.unit_id,f.month))continue;
  const prior=one(db,'SELECT * FROM '+table+' WHERE id=?',[f.origin_id]);
  if(!prior?.matrix_id)continue;
  createDraft(db,{unit:f.unit_id,month:f.month,scale:prior.scale_id,keys:readKeys(prior),origin:prior.id,at:clock.at,reason:'Фоновая подготовка следующего периода'});prepared++;
 }
 return prepared;
}
export function checkMatrixPeriodIntegrity(db){
 if(!exists(db))return;
 for(const r of rows(db,'SELECT * FROM '+table)){
  const keys=readKeys(r),history=rows(db,'SELECT * FROM '+events+' WHERE period_id=? ORDER BY rev',[r.id]),m=native(db,r.matrix_id);
  must(isId(r.id)&&isId(r.unit_id)&&isId(r.scale_id)&&monthValid(r.month)&&Array.isArray(keys)&&keys.length<=150&&new Set(keys).size===keys.length&&keys.every(k=>typeof k==='string'&&k.length<=80)&&history.length===r.rev&&history.every((e,i)=>e.rev===i+1)&&history[0]?.action==='prepare'&&history.at(-1)?.selection_json===r.selection_json,503,'Повреждён месячный период матрицы');
  must(!r.origin_id||one(db,'SELECT id FROM '+table+' WHERE id=? AND unit_id=? AND month=?',[r.origin_id,r.unit_id,previousMonth(r.month)]),503,'Неверное происхождение периода');
  if(r.matrix_id){
   must(m&&m.code===monthlyMatrixCode(r.unit_id,r.month)&&m.unit_id===r.unit_id&&m.scale_id===r.scale_id&&!m.shift_id&&m.base_on.slice(0,7)===r.month&&m.target_on===monthBounds(r.month).end&&canonical(matrixFromRecord(m).columns.map(key))===r.selection_json&&history.at(-1)?.action==='confirm',503,'Неверная связь рабочего листа и периода');
   const nativeVersions=rows(db,'SELECT * FROM competency_matrix WHERE code=? ORDER BY version_no',[m.code]),confirmed=history.filter(e=>e.action==='confirm');
   must(nativeVersions.length===confirmed.length&&nativeVersions.at(-1)?.id===m.id,503,'Нарушена последовательность версий месячного листа');
   for(const [i,n] of nativeVersions.entries()){
    const e=confirmed[i],v=versionRecord(db,n.id),cfg=matrixFromRecord(n);
    must(n.version_no===i+1&&n.unit_id===r.unit_id&&n.scale_id===r.scale_id&&!n.shift_id&&n.base_on.slice(0,7)===r.month&&n.target_on===monthBounds(r.month).end&&canonical(cfg.columns.map(key))===e.selection_json&&(!i||!!v),503,'Повреждена версия месячной матрицы');
    if(i<nativeVersions.length-1)must(n.state==='retired'&&!!one(db,'SELECT matrix_id FROM matrix_closed_snapshot WHERE matrix_id=?',[n.id]),503,'Отсутствует закрытый срез предыдущей версии');
    const snap=closedMatrixSnapshot(db,n.id);
    if(snap?.correction){
     const prior=nativeVersions[i-1],source=prior&&closedMatrixSnapshot(db,prior.id),c=snap.correction,evt=one(db,"SELECT e.* FROM matrix_closed_snapshot s JOIN change_event e ON e.id=s.event_id WHERE s.matrix_id=?",[n.id]),payload=evt&&JSON.parse(evt.payload_json);
     must(source&&n.state==='retired'&&snap.closed_on===n.target_on&&snap.closed_on===source.closed_on&&snap.closed_at===source.closed_at&&c.previous_matrix_id===prior.id&&c.registered_at===n.created_at&&c.registered_at===(evt?.occurred_at??null)&&c.registered_by===e.actor_id&&c.reason===e.reason&&evt?.entity_type==='competency_matrix'&&evt.entity_id===n.id&&payload?.command==='correct_closed'&&payload.previous_id===prior.id&&payload.reason===c.reason&&payload.actor_id===c.registered_by&&Array.isArray(c.changes)&&c.changes.length>0&&canonical(payload.assessment_ids)===canonical(c.changes.map(x=>x.assessment_id))&&n.roster_json===prior.roster_json&&n.columns_json===prior.columns_json&&n.baseline_json===prior.baseline_json,503,'Повреждена архивная корректировка');
     // Historical integrity does not depend on new present-day evidence.
     const previousCells=new Map(source.cells),currentCells=new Map(snap.cells),changed=new Map(c.changes.map(x=>[x.person_id+':'+x.skill_id,x]));
     must(currentCells.size===previousCells.size&&changed.size===c.changes.length&&canonical(snap.roster)===canonical(source.roster)&&canonical(snap.columns)===canonical(source.columns)&&canonical(snap.assignments)===canonical(source.assignments),503,'Изменены основания архивного листа');
     for(const [k,x] of previousCells){
      const y=currentCells.get(k),change=changed.get(k);
      must(y&&(change?x.actual===change.before&&y.actual===change.after&&y.fact?.session_id===change.assessment_id&&(x.fact?.session_id??null)===change.previous_assessment_id&&['base','explicit','required','targetLevel','admission'].every(field=>x[field]===y[field])&&!!one(db,"SELECT id FROM change_event WHERE id=? AND entity_id=? AND entity_type='assessment_session' AND operation='create'",[change.source_event_id,change.assessment_id]):canonical(x)===canonical(y)),503,'Повреждена ячейка архивной корректировки');
     }
    }
    if(v){
     const members=JSON.parse(v.membership_json);
     must(v.period_id===r.id&&v.period_rev===e.rev&&v.previous_matrix_id===(nativeVersions[i-1]?.id??null)&&v.actor_id===e.actor_id&&v.reason===e.reason&&v.occurred_at===e.occurred_at&&Array.isArray(members)&&members.length===cfg.roster.length&&members.every((x,j)=>x.person_id===cfg.roster[j].person_id&&isId(x.membership_id)&&[x.shift_id,x.profession_id,x.position_id].every(id=>id===null||isId(id))),503,'Нарушен журнал версий матрицы');
    }
   }
  }else must(history.every(e=>e.action!=='confirm'),503,'Подтверждённый период потерял рабочий лист');
 }
}
