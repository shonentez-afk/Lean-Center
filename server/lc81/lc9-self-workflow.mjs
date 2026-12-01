// One assigned self-evaluation, immutable native facts, independent feedback.
import {createHash} from 'node:crypto';
import {one,rows,isId,uuid,canonical,applyEvent} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {directoryPeople} from '../../src/modules/master-data/people-directory.js';
import {selfPlan,selfPlans,selfAttempts,selfRole,selfUnit,selfRoot,workingSelfMethod,selfLevels,SELF_UNASSESSED,validSelfValue,selfCoordinatorRole} from '../../src/modules/training/self-plan.js';
import {personWorkResource} from './read-policy.mjs';
import {createSelf,qualityDetail} from './quality-commands.mjs';
import {getReceipt,addReceipt} from './library-receipts.mjs';
import {civilPayload} from './site-clock.mjs';
import {scheduleMoveAllowed} from './center-commands.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,n)=>typeof v==='string'&&v.length<=n;
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const name=(db,id)=>id?one(db,'SELECT display_name FROM person WHERE id=?',[id])?.display_name??null:null;
const unitName=(db,id)=>one(db,'SELECT name FROM org_unit WHERE id=?',[id])?.name??null;
const own=(db,a)=>a?.personId&&personWorkResource(db,[a.personId],a.day);
const personal=(db,a,rights)=>{const r=own(db,a);return !!r&&rights.every(k=>a.permissions.includes(k)&&a.scope(k,a.personId,{...r,self:a.personId,assigned:[a.personId]}))};
const directory=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
function planningRole(db,a,role){
 const p=directoryPeople(db,a.day).find(x=>x.id===a.personId);
 return !!p&&(role==='instructor'?selfRole(db,a.personId,'internal_trainer',a.day):selfCoordinatorRole(db,a.personId,role,a.day));
}
export function selfPlanVisibility(db,a,id=null){
 if(!a.personId)return {can_self_plans:false,can_self_assign:false};
 const targets=id?[id]:directoryPeople(db,a.day).map(x=>x.id);
 const can_self_assign=a.permissions.includes('calendar.plan')&&targets.some(id=>['instructor','internal_trainer'].some(k=>assignable(db,a,id,k)));
 const can_self_plans=can_self_assign||(!id||id===a.personId)&&personal(db,a,['self.read','self.detail'])&&['instructor','internal_trainer'].some(k=>selfRole(db,a.personId,k,a.day))||selfPlans(db).some(p=>(!id||p.person_id===id)&&(author(db,a,p)||reviewer(db,a,p)||coordinator(db,a,p)));
 return {can_self_plans:!!can_self_plans,can_self_assign:!!can_self_assign};
}
function assignable(db,a,id,role){
 const r=personWorkResource(db,[id],a.day);
 return a.personId&&id!==a.personId&&['calendar.plan','calendar.read'].every(k=>a.permissions.includes(k)&&r&&a.scope(k,id,r))&&directory(a,id)&&planningRole(db,a,role)&&selfRole(db,id,role,a.day);
}
function availableReviewer(db,a,id,person,unit){
 const u=selfUnit(db,id,a.day),r=id===a.personId?a:a.personAccess(id);
 return id!==person&&!!u&&!!selfRoot(db,u)&&selfRoot(db,u)===selfRoot(db,unit)&&selfRole(db,id,'internal_trainer',a.day)&&(id===a.personId||!!directory(a,id))&&personal(db,r,['self.read','self.detail','calendar.read','calendar.detail']);
}
function method(db){
 const active=rows(db,"SELECT v.id,v.version_no FROM checklist_version v JOIN checklist c ON c.id=v.checklist_id WHERE c.code='TWI_SELF_APP12' AND v.state='active'").filter(x=>workingSelfMethod(db,x.id));
 if(active.length!==1)return null;const m=active[0];
 return {...m,levels:selfLevels,unassessed_label:'Пока не могу оценить',criteria:rows(db,'SELECT id,position,question FROM checklist_criterion WHERE version_id=? ORDER BY position',[m.id])};
}
function reviewer(db,a,p){return a.personId===p.reviewer_id&&p.person_id!==a.personId&&selfRole(db,a.personId,'internal_trainer',a.day)&&selfUnit(db,a.personId,a.day)===p.reviewer_unit_id&&selfUnit(db,p.person_id,a.day)===p.unit_id&&personal(db,a,['self.read','self.detail'])}
function author(db,a,p){return a.personId===p.person_id&&personal(db,a,['self.read','self.detail'])}
function canAnswer(db,a,p){return author(db,a,p)&&selfUnit(db,a.personId,a.day)===p.unit_id&&selfRole(db,a.personId,p.role,a.day)&&personal(db,a,['self.create'])&&['assigned','draft','returned'].includes(p.state)}
function coordinator(db,a,p){const r=personWorkResource(db,[p.person_id],a.day);return !!a.personId&&!!r&&selfCoordinatorRole(db,a.personId,p.role,a.day)&&!!directory(a,p.person_id)&&a.permissions.includes('calendar.read')&&a.scope('calendar.read',p.schedule_id,{...r,units:[...new Set([...r.units,p.unit_id])]})}
function canCoordinate(db,a,p,right){const r=personWorkResource(db,[p.person_id],a.day);return !!r&&coordinator(db,a,p)&&a.permissions.includes(right)&&a.scope(right,p.schedule_id,{...r,units:[...new Set([...r.units,p.unit_id])]})}
function access(db,a,id){
 const p=isId(id)&&selfPlan(db,id),s=p&&one(db,'SELECT * FROM schedule_event WHERE id=?',[id]);
 must(p&&s&&(author(db,a,p)||reviewer(db,a,p)||coordinator(db,a,p)),404,'Самооценка недоступна');
 return {p,s};
}
function canSetReviewer(db,a,p){return canCoordinate(db,a,p,'calendar.plan')&&planningRole(db,a,p.role)&&selfUnit(db,p.person_id,a.day)===p.unit_id&&['assigned','draft','returned','submitted'].includes(p.state)}
function view(db,a,p,s){
 const mine=author(db,a,p),checking=reviewer(db,a,p),answer=canAnswer(db,a,p);
 return {id:s.id,rev:p.rev,schedule_rev:s.rev,person_id:p.person_id,person:name(db,p.person_id),role:p.role,unit:unitName(db,p.unit_id),due_on:s.due_on,reviewer:name(db,p.reviewer_id),assigned_by:name(db,p.assigned_by),state:p.state,attempt_no:p.attempt_no,overdue:['assigned','draft','returned'].includes(p.state)&&s.due_on<a.day,can_answer:answer,can_review:checking&&p.state==='submitted',can_cancel:canCoordinate(db,a,p,'calendar.cancel')&&['assigned','draft','returned'].includes(p.state),can_read_answers:mine||checking,can_set_reviewer:canSetReviewer(db,a,p)};
}
export function selfPlanOptions(db,a){
 must(a.personId&&a.permissions.includes('calendar.plan'),403,'Назначение самооценки недоступно');
 const people=directoryPeople(db,a.day);
 const choices=people.flatMap(p=>['instructor','internal_trainer'].filter(role=>assignable(db,a,p.id,role)).map(role=>{
  const unit=selfUnit(db,p.id,a.day);
  return {person_id:p.id,role,label:p.display_name+' · '+(role==='instructor'?'Инструктор':'Внутренний тренер'),unit_id:unit,unit:unitName(db,unit),reviewers:people.filter(x=>availableReviewer(db,a,x.id,p.id,unit)).map(x=>({id:x.id,name:x.display_name})),default_reviewer:availableReviewer(db,a,a.personId,p.id,unit)?a.personId:null};
 }));
 return {day:a.day,method:method(db)?'Приложение 14 · 16 критериев':null,choices};
}
function emit(db,a,id,rev,p,action){
 const e=uuid();try{applyEvent(db,{id:e,entity_type:'schedule_event',entity_id:id,operation:rev?'update':'create',expected_revision:rev,payload:civilPayload('schedule_event',p,a.offsetMinutes??0),occurred_at:a.at})}catch(err){throw new PilotError(422,'Самооценка: '+String(err.message||'ошибка').split('\n')[0].slice(0,300))}
 a.audit(action,e);
}
export function createSelfPlan(db,a,f){
 must(exact(f,['person_id','role','reviewer_id','due_on'])&&isId(f.person_id)&&['instructor','internal_trainer'].includes(f.role)&&(f.reviewer_id===null||isId(f.reviewer_id))&&date(f.due_on)&&f.due_on>=a.day,400,'Неверное назначение самооценки');
 must(assignable(db,a,f.person_id,f.role),403,'Адресат или рабочая роль недоступны');
 const unit=selfUnit(db,f.person_id,a.day),m=method(db);must(unit&&m,422,'Нет действующей формы приложения 14 или рабочего подразделения');
 must(f.reviewer_id===null||availableReviewer(db,a,f.reviewer_id,f.person_id,unit),403,'Нужен независимый внутренний тренер');
 const id=uuid(),meta={role:f.role,unit_id:unit,assigned_by:a.personId,reviewer_id:f.reviewer_id,reviewer_unit_id:f.reviewer_id?selfUnit(db,f.reviewer_id,a.day):null,method_id:m.id};
 emit(db,a,id,0,{command:'plan_assessment',type:'self_eval',source_id:f.person_id,owner_id:f.person_id,due_on:f.due_on,self_plan:meta},'self.plan.create');
 return {id,rev:1};
}
export function listSelfPlans(db,a,person=null){
 must(a.personId&&a.permissions.some(k=>['calendar.read','self.read'].includes(k))&&(person===null||isId(person)),403,'Самооценки недоступны');
 return {day:a.day,can_assign:selfPlanVisibility(db,a,person).can_self_assign,items:selfPlans(db).filter(p=>(person===null||p.person_id===person)&&(author(db,a,p)||reviewer(db,a,p)||coordinator(db,a,p))).map(p=>view(db,a,p,{id:p.schedule_id,due_on:p.due_on,rev:p.schedule_rev}))};
}
export function selfPlanDetail(db,a,id){
 const {p,s}=access(db,a,id),d=view(db,a,p,s),m=method(db);
 const history=(d.can_read_answers||p.person_id===a.personId)?selfAttempts(db,id).filter(x=>a.read('self.read',x.fact_id)).map(x=>({attempt_no:x.attempt_no,fact_id:x.fact_id,submitted_at:x.submitted_at,reviewed_at:x.reviewed_at,disposition:x.disposition,feedback:x.feedback})):[];
 return {...d,can_reschedule:scheduleMoveAllowed(db,a,s),moves:rows(db,"SELECT occurred_at,payload_json FROM change_event WHERE entity_type='schedule_event' AND entity_id=? AND json_extract(payload_json,'$.command')='reschedule' ORDER BY expected_revision,id",[s.id]).map(e=>{const p=JSON.parse(e.payload_json);return {from:p.previous_due_on,to:p.due_on,reason:p.reason,at:e.occurred_at}}),method:d.can_answer&&m?.id===p.method_id?m:null,draft:d.can_answer&&p.draft_json?JSON.parse(p.draft_json):null,history,
  result:d.can_read_answers&&s.completed_self_id&&a.read('self.read',s.completed_self_id)?qualityDetail(db,a,'self',s.completed_self_id):null,
  reviewer_options:d.can_set_reviewer?directoryPeople(db,a.day).filter(x=>x.id!==p.reviewer_id&&availableReviewer(db,a,x.id,p.person_id,p.unit_id)).map(x=>({id:x.id,name:x.display_name})):[]};
}
function validated(db,a,f,submit){
 must(exact(f,submit?['id','expected_revision','request_id','responses']:['id','expected_revision','responses'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&(!submit||isId(f.request_id)),400,'Неверный запрос самооценки');
 const {p,s}=access(db,a,f.id);must(canAnswer(db,a,p)&&s.state==='planned',403,'Самооценка не открыта для заполнения');
 must(p.rev===f.expected_revision,409,'Самооценка изменилась');
 const m=method(db);must(m&&m.id===p.method_id,409,'Методика изменилась');
 must(Array.isArray(f.responses)&&f.responses.length===16&&f.responses.every((r,i)=>exact(r,['criterion_id','value','note'])&&r.criterion_id===m.criteria[i].id&&validSelfValue(r.value,!submit)&&text(r.note,2000)),422,'Ответьте на все 16 вопросов: уровень 1–3 или «Пока не могу оценить»');
 return {p,s,m};
}
export function saveSelfDraft(db,a,f){
 const {p}=validated(db,a,f,false);
 db.run("UPDATE lc9_self_plan SET state='draft',rev=rev+1,draft_json=?,updated_at=? WHERE schedule_id=?",[canonical(f.responses),a.at,p.schedule_id]);a.audit('self.plan.draft',p.schedule_id);
 return {id:p.schedule_id,rev:p.rev+1,state:'draft'};
}
export function submitSelfPlan(db,a,f){
 must(isId(f?.id)&&isId(f?.request_id),400,'Неверный запрос самооценки');
 const {p,s}=access(db,a,f.id);must(author(db,a,p),403,'Самооценка недоступна');
 const digest=createHash('sha256').update(canonical({operation:'self.plan.submit',request:f})).digest('hex'),old=getReceipt(db,a.accountId,f.request_id,digest);
 if(old){must(selfAttempts(db,f.id).some(x=>x.fact_id===old.fact_id),409,'Результат не найден');return {...old,duplicate:true}}
 const {m}=validated(db,a,f,true);
 const result=createSelf(db,a,{method_id:m.id,evaluated_on:a.day,place:unitName(db,p.unit_id)||'Подразделение',responses:f.responses,feedback:''});
 emit(db,a,s.id,s.rev,{command:'complete_assessment',fact_id:result.id,reviewer_id:p.reviewer_id},'self.plan.submit');
 const receipt={id:s.id,rev:p.rev+1,fact_id:result.id,state:'submitted'};addReceipt(db,a.accountId,f.request_id,digest,receipt,a.at);return receipt;
}
export function reviewSelf(db,a,f){
 must(exact(f,['id','expected_revision','command','feedback'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&['review','return'].includes(f.command)&&text(f.feedback,4000)&&f.feedback.trim(),400,'Укажите обратную связь или причину возврата');
 const {p,s}=access(db,a,f.id);must(reviewer(db,a,p)&&p.state==='submitted'&&s.state==='done',403,'Обратная связь доступна только назначенному независимому проверяющему');
 must(p.rev===f.expected_revision,409,'Самооценка изменилась');
 emit(db,a,s.id,s.rev,{command:f.command==='return'?'return_self':'review_self',reviewer_id:a.personId,feedback:f.feedback},'self.plan.'+f.command);
 return {id:s.id,rev:p.rev+1,state:f.command==='return'?'returned':'reviewed'};
}
export function setSelfReviewer(db,a,f){
 must(exact(f,['id','expected_revision','reviewer_id','reason'])&&isId(f.id)&&isId(f.reviewer_id)&&Number.isSafeInteger(f.expected_revision)&&text(f.reason,500)&&f.reason.trim(),400,'Укажите проверяющего и основание');
 const {p,s}=access(db,a,f.id);must(canSetReviewer(db,a,p)&&f.reviewer_id!==p.reviewer_id&&availableReviewer(db,a,f.reviewer_id,p.person_id,p.unit_id),403,'Назначение проверяющего недоступно');
 must(p.rev===f.expected_revision,409,'Самооценка изменилась');
 emit(db,a,s.id,s.rev,{command:'assign_self_reviewer',reviewer_id:f.reviewer_id,reviewer_unit_id:selfUnit(db,f.reviewer_id,a.day),reason:f.reason},'self.plan.reviewer');
 return {id:s.id,rev:p.rev+1};
}
