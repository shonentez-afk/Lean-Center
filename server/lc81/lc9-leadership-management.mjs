// CLEAN-4C2B: exact leadership management, native dated reporting links
// and native corrective actions. No generic rights are borrowed from a
// subordinate, and no appointment, substitute link or task issues a grant.
import {one,rows,isId,uuid,canonical,applyEvent} from '../../src/core/db.js';
import {createHash} from 'node:crypto';
import {PilotError} from '../lc74-store.mjs';
import {grantStatus} from './admin-commands.mjs';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {leadershipSpec,leadershipManagePolicy,leadershipUnitAllowed,leadershipGrantRecord,leadershipReportRoles,COMMERCIAL_AREA_ROLE} from './lc9-leadership-boundary.mjs';
import {leadershipTree,leadershipCurrentEmployment,leadershipPrincipalGrants,leadershipLiveGrants} from './lc9-leadership-dashboard.mjs';
import {changeOrgLinks,shiftUnitAt,confirmedWorkSchedule,taskRecipientLabel} from './lc9-org-links.mjs';
import {shiftBasisRecord} from './lc9-shift-grants.mjs';
import {personWorkResource,taskResource} from './read-policy.mjs';
import {actionRows,actionStatus} from '../../src/modules/training/audit-domain.js';
import {taskOwnershipEvents,previousTaskOwner,taskResultReview,taskReviewEmployment} from '../../src/modules/training/task-ownership.js';
import {ACTION_VERIFY_DATE_BASIS} from '../../src/modules/training/action-calendar.js';
import {getReceipt,addReceipt} from './library-receipts.mjs';

const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const text=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const links=(db,kind)=>exists(db,'lc9_reporting_line')?rows(db,'SELECT * FROM lc9_reporting_line WHERE kind=? ORDER BY valid_from,id',[kind]):[];
const end=r=>r?.valid_to??'9999-12-31';
const active=(r,d)=>r.valid_from<=d&&end(r)>=d;
const minEnd=(...xs)=>xs.map(end).sort()[0];
const metaKey=id=>'lc9.leadership.task:'+id;
const taskMeta=(db,id)=>{const r=one(db,'SELECT value FROM lc81_meta WHERE key=?',[metaKey(id)]);return r?JSON.parse(r.value):null};
const inBranch=(db,c,tree,id,day=c.day)=>leadershipUnitAllowed(db,tree.root,id,tree.spec.branch,day);
const unitsOK=(db,c,tree,r)=>!!r&&r.units.length>0&&r.units.every(id=>inBranch(db,c,tree,id));
const openStates=['open','in_progress','ineffective'];
const roleRow=(db,id)=>one(db,'SELECT id,code,name FROM business_role WHERE id=? AND archived=0',[id]);
function selectTree(db,c,grantId){
 must(isCleanLc9(db)&&c.personId&&!c.bootstrap,403,'Управление подчинёнными недоступно');
 must(isId(grantId),400,'Укажите точную рабочую роль');
 const g=c.security.grants.find(g=>g.id===grantId);
 const p=g&&c.security.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision);
 const role=g&&roleRow(db,g.role_id);
 must(g&&p&&role&&leadershipSpec(role.code)&&leadershipManagePolicy(p.permissions),403,'Нет полномочий управления выбранной ролью');
 const tree=leadershipTree(db,c,g,p,role);
 must(tree?.can_manage,403,'Рабочее полномочие изменилось');
 return tree;
}
function grantLimit(db,g,e,day){
 const r=one(db,'SELECT valid_to FROM role_assignment WHERE id=?',[g.assignment_id]),b=g.scope.kind==='shift'?shiftUnitAt(db,g.scope.unit_id,g.scope.shift_id,day):null;
 return minEnd(g,e,r,b);
}
function reportLimit(db,c,tree,e,g,link=null){
 return [grantLimit(db,tree.grant,tree.actor,c.day),grantLimit(db,g,e,c.day),end(link)].sort()[0];
}
function eligible(db,c,tree){
 const currentLinks=links(db,'direct').filter(r=>end(r)>=c.day);
 const candidates=[],roles=leadershipReportRoles(tree.spec);
 for(const a of rows(db,"SELECT DISTINCT a.person_id FROM person_assignment a JOIN role_assignment r ON r.person_id=a.person_id JOIN business_role b ON b.id=r.role_id WHERE b.code IN ("+roles.map(()=>'?').join(',')+") AND b.archived=0 AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? AND r.valid_from<=? AND coalesce(r.valid_to,'9999-12-31')>=?",[...roles,c.day,c.day,c.day,c.day])){
  const e=leadershipCurrentEmployment(db,a.person_id,c.day);
  if(!e||e.person_id===c.personId||!inBranch(db,c,tree,e.unit_id)||currentLinks.some(r=>r.subject_employment_id===e.id))continue;
  const grants=roles.flatMap(k=>leadershipPrincipalGrants(db,c,e,k));
  if(grants.length!==1)continue;
  const g=grants[0],limit=reportLimit(db,c,tree,e,g);
  if(limit<c.day||g.scope.kind==='shift'&&tree.shifts.some(s=>s.some(x=>x.grant.scope.unit_id===g.scope.unit_id&&x.grant.scope.shift_id===g.scope.shift_id)))continue;
  const unit=one(db,'SELECT name FROM org_unit WHERE id=? AND archived=0',[e.unit_id]),shift=g.scope.kind==='shift'?one(db,'SELECT name FROM work_shift WHERE id=? AND archived=0',[g.scope.shift_id]):null;
  if(!unit)continue;
  candidates.push({employment_id:e.id,grant_id:g.id,person_id:e.person_id,name:e.display_name,unit:unit.name,unit_id:e.unit_id,shift:shift?.name??null,valid_to:limit});
 }
 return candidates.sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.employment_id.localeCompare(b.employment_id));
}
function directRows(db,c,tree){
 return tree.first.map(x=>{
  const e=x.subject,shift=e.shift_id&&one(db,'SELECT name FROM work_shift WHERE id=?',[e.shift_id]),unit=one(db,'SELECT name FROM org_unit WHERE id=?',[e.unit_id]);
  return {id:x.link.id,rev:x.link.rev,employment_id:e.id,person_id:e.person_id,grant_id:x.grant?.id??null,name:e.display_name,unit_id:e.unit_id,unit:unit?.name??null,shift:shift?.name??null,valid_from:x.link.valid_from,valid_to:x.link.valid_to,can_close:end(x.link)>c.day,confirmed:!!x.grant};
 });
}
const directByPerson=(tree,id)=>tree.first.find(x=>x.subject.person_id===id&&x.grant)||null;
const directByEmployment=(tree,id)=>tree.first.find(x=>x.subject.id===id)||null;
function substitutions(db,c,tree){
 if(tree.spec.report!=='LC81_TWI_SHIFT_HEAD')return {pairs:[],current:[]};
 const heads=tree.first.filter(x=>x.grant&&tree.shifts.some(s=>s.length===1&&s[0].grant.id===x.grant.id)),existing=links(db,'substitute').filter(x=>end(x)>=c.day);
 const pairs=[];
 for(const primary of heads)for(const replacement of heads){
  if(primary===replacement||primary.subject.unit_id!==replacement.subject.unit_id||primary.grant.scope.shift_id===replacement.grant.scope.shift_id||existing.some(l=>[l.subject_employment_id,l.manager_employment_id].some(id=>id===primary.subject.id||id===replacement.subject.id)))continue;
  const valid_to=[reportLimit(db,c,tree,primary.subject,primary.grant,primary.link),reportLimit(db,c,tree,replacement.subject,replacement.grant,replacement.link)].sort()[0];
  if(valid_to<c.day)continue;
  pairs.push({primary_employment_id:primary.subject.id,primary_grant_id:primary.grant.id,replacement_employment_id:replacement.subject.id,replacement_grant_id:replacement.grant.id,label:primary.subject.display_name+' → '+replacement.subject.display_name,valid_to});
 }
 const current=existing.flatMap(l=>{
  const a=directByEmployment(tree,l.subject_employment_id),b=directByEmployment(tree,l.manager_employment_id);
  if(!a||!b||a.subject.unit_id!==b.subject.unit_id)return [];
  const effective=leadershipLiveGrants(db,c,b.subject,'LC81_TWI_SHIFT_HEAD').some(g=>shiftBasisRecord(db,g.id)?.reporting_id===l.id);
  return [{id:l.id,rev:l.rev,primary:a.subject.display_name,replacement:b.subject.display_name,valid_from:l.valid_from,valid_to:l.valid_to,effective,can_close:end(l)>c.day}];
 });
 return {pairs,current};
}
function standalone(t){
 return t&&t.kind==='corrective'&&![t.finding_id,t.goal_id,t.subject_id,t.source_assessment_id,t.source_self_id,t.comparison_self_id,t.source_criterion_id,t.source_assignment_id,t.source_evaluation_id,t.source_weighted_event_id,t.source_weighted_position,t.followup_assignment_id,t.followup_plan_id,t.followup_enrollment_id].some(Boolean);
}
function visibleTask(db,c,tree,id,{recover=false}={}){
 const m=isId(id)&&taskMeta(db,id),t=m&&actionRows(db,id)[0];
 if(!m||m.grant_id!==tree.grant.id||m.actor_id!==c.personId||m.account_id!==c.accountId||!standalone(t))return null;
 const review=taskResultReview(db,id);
 // Recovery never delegates the previous owner's right. It only permits
 // the original live issuer to repair a task while its dated direct link
 // and employment are still in the same branch.
 const owner=directByPerson(tree,t.owner_id)||(recover&&review&&tree.spec.key==='production_head'?tree.first.find(x=>x.subject.person_id===t.owner_id&&x.expected==='LC81_TWI_SHIFT_HEAD'):null);
 const r=owner&&taskResource(db,t,c.day);
 return owner&&unitsOK(db,c,tree,r)?{t,r,owner,m,review}:null;
}
function exactResultRecipient(tree,x){
 return tree.spec.key==='production_head'&&x?.expected==='LC81_TWI_SHIFT_HEAD'&&!!x.grant&&tree.shifts.some(s=>s.length===1&&s[0].grant.id===x.grant.id);
}
// Return null for legacy/general tasks; a denied managed task is distinct
// from null so an unrelated self/unit grant cannot bypass its live boundary.
export function leadershipResultTaskAccess(db,c,id){
 const m=isId(id)&&taskMeta(db,id);
 if(!m)return null;
 const q=taskResultReview(db,id);
 if(!q)return null;
 const denied={role:null};
 if(!isCleanLc9(db)||!c.personId||c.bootstrap)return denied;
 const raw=one(db,'SELECT * FROM lc81_grant WHERE id=? AND account_id=?',[m.grant_id,m.account_id]);
 const issuer=one(db,"SELECT id,person_id FROM lc81_account WHERE id=? AND state='active' AND bootstrap=0",[m.account_id]);
 if(!raw||issuer?.person_id!==m.actor_id)return denied;
 const g={...raw,scope:JSON.parse(raw.scope_json)},role=roleRow(db,g.role_id),p=one(db,'SELECT revision,permissions_json FROM lc81_policy WHERE role_id=?',[g.role_id]);
 if(role?.code!=='LC81_TWI_PRODUCTION_HEAD'||p?.revision!==g.policy_revision)return denied;
 const current={...c,accountId:m.account_id,personId:m.actor_id,bootstrap:false};
 const tree=leadershipTree(db,current,g,{permissions:JSON.parse(p.permissions_json)},role);
 if(!tree?.can_manage)return denied;
 const v=visibleTask(db,current,tree,id,{recover:true});
 if(!v)return denied;
 const {t,owner}=v;
 const labels={ownerName:owner.subject.display_name,reviewerName:one(db,'SELECT display_name FROM person WHERE id=?',[q.reviewer_id])?.display_name??null,
  data:{id:t.id,title:t.title,due_on:t.due_on,state:t.state,rev:t.rev}};
 if(c.personId===t.owner_id&&exactResultRecipient(tree,owner)&&owner.grant.account_id===c.accountId)return {...labels,role:'owner'};
 if(c.personId===q.reviewer_id&&c.personId!==t.owner_id&&taskReviewEmployment(db,c.personId,c.day)===q.reviewer_employment_id&&!previousTaskOwner(db,id,c.personId)){
  if(c.accountId===m.account_id&&c.personId===m.actor_id)return {...labels,role:'leader-reviewer'};
  const own=personWorkResource(db,[c.personId],c.day);
  if(unitsOK(db,current,tree,own))return {...labels,role:'ordinary-reviewer'};
 }
 return denied;
}
function taskRows(db,c,tree,{recover=false}={}){
 const records=rows(db,"SELECT key,value FROM lc81_meta WHERE key LIKE 'lc9.leadership.task:%' ORDER BY key").filter(r=>JSON.parse(r.value).grant_id===tree.grant.id);
 const visible=[];let restricted=false;
 for(const r of records){
  const v=visibleTask(db,c,tree,r.key.slice('lc9.leadership.task:'.length),{recover});
  if(v)visible.push(v);else restricted=true;
 }
 return {visible,restricted};
}
function prospectiveRecipient(db,c,tree,x,id,base=null,managed=false){
 if(!x?.grant||x.subject.person_id===c.personId)return null;
 const person=x.subject.person_id;
 const r=personWorkResource(db,[person],c.day,base?[]:[c.at.slice(0,10)]);
 if(!r)return null;
 const resource={...r,self:person,units:[...new Set([...(base?.units||[]),...r.units])]};
 if(!unitsOK(db,c,tree,resource)||(managed?!exactResultRecipient(tree,x):!c.recipientAllowed?.(person,id,resource)))return null;
 return resource;
}
function resultReviewerPin(db,c,tree,t,r,person,prospective=false){
 if(!isId(person)||person===t.owner_id||!prospective&&previousTaskOwner(db,t.id,person))return null;
 const employment=taskReviewEmployment(db,person,c.day),own=personWorkResource(db,[person],c.day);
 if(!employment||!unitsOK(db,c,tree,own)||!unitsOK(db,c,tree,r))return null;
 if(person!==c.personId&&!c.resultReviewerAllowed?.(person,t.id,r))return null;
 return {reviewer_id:person,reviewer_employment_id:employment};
}
// Caller has already checked the exact candidate, employment and leadership scope.
function leadershipRecipientLabel(db,c,name,e){
 const unit=e&&one(db,'SELECT name FROM org_unit WHERE id=? AND archived=0',[e.unit_id])?.name;
 const shift=e?.shift_id&&one(db,'SELECT name FROM work_shift WHERE id=? AND archived=0',[e.shift_id])?.name;
 return taskRecipientLabel(name,unit,confirmedWorkSchedule(db,e,c.day,shift));
}
function resultReviewerChoices(db,c,tree,t,r,prospective=false){
 return rows(db,'SELECT id,display_name name FROM person WHERE archived=0 ORDER BY display_name,id').filter(x=>resultReviewerPin(db,c,tree,t,r,x.id,prospective)).map(x=>({...x,label:leadershipRecipientLabel(db,c,x.name,leadershipCurrentEmployment(db,x.id,c.day))}));
}
function resultRecipientRows(db,c,tree){
 const id=uuid();
 return tree.first.flatMap(x=>{
  const r=prospectiveRecipient(db,c,tree,x,id,null,true);
  if(!r)return [];
  return [{person_id:x.subject.person_id,employment_id:x.subject.id,grant_id:x.grant.id,name:x.subject.display_name,label:leadershipRecipientLabel(db,c,x.subject.display_name,x.subject),valid_to:reportLimit(db,c,tree,x.subject,x.grant,x.link),
   reviewers:resultReviewerChoices(db,c,tree,{id,owner_id:x.subject.person_id},r,true)}];
 });
}
function taskView(db,c,tree,v,recipients,managedRecipients){
 const {t,owner,review}=v,status=actionStatus(db,t);
 const history=taskOwnershipEvents(db,t.id);
 const reviewChoices=review&&!['accepted','cancelled'].includes(review.state)?resultReviewerChoices(db,c,tree,t,v.r):[];
 const reviewLabel=review?({open:'Назначено',in_progress:'В работе',submitted:'Ждёт проверки результата',returned:'Возвращено',accepted:'Результат принят',effect_rework:'Эффект не подтверждён',cancelled:'Отменено'})[review.state]:null;
 return {id:t.id,rev:t.rev,title:t.title,owner_id:t.owner_id,owner:owner.subject.display_name,unit_id:owner.subject.unit_id,due_on:t.due_on,priority:t.priority,state:status,result:t.result_note??null,
  ...(review?{result_review:{state:review.state,label:reviewLabel,reviewer_id:review.reviewer_id,reviewer:one(db,'SELECT display_name FROM person WHERE id=?',[review.reviewer_id])?.display_name??null,review_due_on:review.review_due_on,instruction:review.instruction,choices:reviewChoices,owner_live:exactResultRecipient(tree,owner),can_decide:review.state==='submitted'&&review.reviewer_id===c.personId&&!!resultReviewerPin(db,c,tree,t,v.r,c.personId),can_assign:reviewChoices.length>0,history:review.history}}:{}),
  history:history.map(h=>{const prev=directByPerson(tree,h.previous_owner_id),next=directByPerson(tree,h.owner_id);return {at:h.at,previous:prev?.subject.display_name??'Вне текущей цепочки',owner:next?.subject.display_name??'Вне текущей цепочки',reason:prev&&next?h.reason:null}}),
  verification:rows(db,'SELECT checked_at,outcome,evidence_note FROM action_verification WHERE action_id=? ORDER BY checked_at,id',[t.id]).map(x=>({...x})),
  can_cancel:[...openStates,'implemented'].includes(status),
  can_verify:status==='implemented'&&(!review||review.state==='accepted')&&c.personId!==t.owner_id&&!previousTaskOwner(db,t.id,c.personId),
  handoff:openStates.includes(status)?(review?managedRecipients:recipients).filter(x=>{
   if(x.person_id===t.owner_id||x.person_id===review?.reviewer_id)return false;
   const next=prospectiveRecipient(db,c,tree,directByPerson(tree,x.person_id),t.id,v.r,!!review);
   return !!next&&(!review||!!resultReviewerPin(db,c,tree,{...t,owner_id:x.person_id},next,review.reviewer_id));
  }):[]};
}
export function leadershipManagement(db,c,grantId,offset=0){
 const tree=selectTree(db,c,grantId);
 must(Number.isSafeInteger(offset)&&offset>=0&&offset<=1000000,400,'Неверная страница поручений');
 const probe=uuid(),recipients=tree.first.filter(x=>!!prospectiveRecipient(db,c,tree,x,probe)).map(x=>({person_id:x.subject.person_id,employment_id:x.subject.id,grant_id:x.grant.id,name:x.subject.display_name,label:leadershipRecipientLabel(db,c,x.subject.display_name,x.subject),valid_to:reportLimit(db,c,tree,x.subject,x.grant,x.link)}));
 const result_recipients=resultRecipientRows(db,c,tree);
 const t=taskRows(db,c,tree,{recover:true}),sort=t.visible.sort((a,b)=>a.t.due_on.localeCompare(b.t.due_on)||a.t.id.localeCompare(b.t.id));
 return {day:c.day,grant_id:tree.grant.id,role:tree.spec.name,branch:tree.spec.branch,subordinate_role:tree.spec.key==='commercial_director'?'Начальник смены или руководитель подразделения':tree.spec.report==='LC81_TWI_SHIFT_HEAD'?'Начальник смены':'Начальник цеха',can_substitute:tree.spec.report==='LC81_TWI_SHIFT_HEAD',
  links:directRows(db,c,tree),candidates:eligible(db,c,tree),substitutions:substitutions(db,c,tree),recipients,result_recipients,tasks:{total:sort.length,offset,limit:50,restricted:t.restricted,items:sort.slice(offset,offset+50).map(v=>taskView(db,c,tree,v,recipients,result_recipients))}};
}
export function leadershipTaskSection(db,c,tree,f){
 const t=taskRows(db,c,tree),unitNames=new Map(tree.units.map(u=>[u.id,u.name])),items=[];
 for(const {t:r,owner} of t.visible){
  if(f.unit_id&&f.unit_id!==owner.subject.unit_id)continue;
  const state=actionStatus(db,r),date=r.created_at.slice(0,10);
  if(['verified','cancelled'].includes(state)&&!(date>=f.from&&date<=f.to)&&!(r.due_on>=f.from&&r.due_on<=f.to)&&!one(db,'SELECT id FROM action_verification WHERE action_id=? AND substr(checked_at,1,10) BETWEEN ? AND ? LIMIT 1',[r.id,f.from,f.to]))continue;
  const status=openStates.includes(state)&&r.due_on<c.day?'overdue':state;
  items.push({key:r.id,label:r.title,unit_id:owner.subject.unit_id,unit:unitNames.get(owner.subject.unit_id),person:owner.subject.display_name,date:r.due_on,deadline_open:openStates.includes(state),status,detail:'Самостоятельное поручение · '+(r.result_note?'результат зарегистрирован':'результат не зарегистрирован'),source:{type:'task',id:r.id},route:null});
 }
 return {id:'leadership_tasks',title:'Мои поручения руководителям',basis:'Только собственные поручения этого полномочия; открытые и факты выбранного периода. При изменении цепочки скрытые источники не считаются нулями.',items:t.restricted?null:items,states:['open','in_progress','overdue','implemented','verified','ineffective','cancelled']};
}
function emit(db,c,id,operation,rev,payload,action,event=uuid()){
 try{must(applyEvent(db,{id:event,entity_type:'action_item',entity_id:id,operation,expected_revision:rev,payload,occurred_at:c.at}),409,'Повторное событие')}catch(e){if(e instanceof PilotError)throw e;throw new PilotError(422,'Проверка мероприятия: '+String(e.message||'ошибка').split('\n')[0].slice(0,250))}
 c.audit(action,event);
 return one(db,'SELECT id,rev,state FROM action_item WHERE id=?',[id]);
}
export function changeLeadershipManagement(db,c,f){
 must(f&&typeof f==='object'&&!Array.isArray(f)&&typeof f.command==='string',400,'Неверная команда');
 const tree=selectTree(db,c,f.grant_id),base=['grant_id','command'];
 const validEnd=max=>must(date(f.valid_to)&&f.valid_to>=c.day&&f.valid_to<=max,422,'Срок выходит за подтверждённую область полномочий');
 if(f.command==='assign_direct'){
  must(exact(f,[...base,'employment_id','subject_grant_id','valid_to','note'])&&isId(f.employment_id)&&isId(f.subject_grant_id)&&text(f.note),400,'Укажите подчинённого, срок и основание');
  const x=eligible(db,c,tree).find(x=>x.employment_id===f.employment_id&&x.grant_id===f.subject_grant_id);
  must(x,403,'Нет доступного штатного назначения в этой ветке');validEnd(x.valid_to);
  return changeOrgLinks(db,c,{command:'assign_reporting',kind:'direct',subject_employment_id:x.employment_id,manager_employment_id:tree.actor.id,valid_from:c.day,valid_to:f.valid_to,note:f.note});
 }
 if(f.command==='assign_substitute'){
  must(exact(f,[...base,'primary_employment_id','primary_grant_id','replacement_employment_id','replacement_grant_id','valid_to','note'])&&[f.primary_employment_id,f.primary_grant_id,f.replacement_employment_id,f.replacement_grant_id].every(isId)&&text(f.note),400,'Укажите замещение, срок и основание');
  const x=substitutions(db,c,tree).pairs.find(x=>x.primary_employment_id===f.primary_employment_id&&x.primary_grant_id===f.primary_grant_id&&x.replacement_employment_id===f.replacement_employment_id&&x.replacement_grant_id===f.replacement_grant_id);
  must(x,403,'Замещение вне подтверждённой цепочки или смены');validEnd(x.valid_to);
  return changeOrgLinks(db,c,{command:'assign_reporting',kind:'substitute',subject_employment_id:x.primary_employment_id,manager_employment_id:x.replacement_employment_id,valid_from:c.day,valid_to:f.valid_to,note:f.note});
 }
 if(['close_direct','close_substitute'].includes(f.command)){
  must(exact(f,[...base,'id','expected_revision','valid_to','note'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&date(f.valid_to)&&f.valid_to>=c.day&&text(f.note),400,'Укажите связь, последний день и основание');
  const list=f.command==='close_direct'?directRows(db,c,tree):substitutions(db,c,tree).current;
  const x=list.find(x=>x.id===f.id);must(x,403,'Связь вне рабочей области');
  must(x.rev===f.expected_revision,409,'Связь изменилась');
  if(f.command==='close_direct'){
   must(!links(db,'substitute').some(l=>[l.subject_employment_id,l.manager_employment_id].includes(x.employment_id)&&end(l)>f.valid_to),409,'Сначала завершите связанные замещения');
   const unresolved=rows(db,"SELECT key,value FROM lc81_meta WHERE key LIKE 'lc9.leadership.task:%'").some(r=>{
    if(JSON.parse(r.value).grant_id!==tree.grant.id)return false;
    const t=one(db,'SELECT owner_id,state,due_on FROM action_item WHERE id=?',[r.key.slice('lc9.leadership.task:'.length)]);
    return t?.owner_id===x.person_id&&[...openStates,'implemented'].includes(t.state)&&t.due_on>f.valid_to;
   });
   must(!unresolved,409,'Сначала передайте или завершите поручения со сроком за границей связи');
  }
  return changeOrgLinks(db,c,{command:'close',kind:'reporting',id:x.id,expected_revision:f.expected_revision,valid_to:f.valid_to,note:f.note});
 }
 if(f.command==='create_task'){
  const managed=Object.hasOwn(f,'result_review');
  must(exact(f,[...base,'request_id','owner_id','owner_grant_id','title','due_on','priority',...(managed?['result_review']:[])])&&[f.request_id,f.owner_id,f.owner_grant_id].every(isId)&&text(f.title)&&date(f.due_on)&&['normal','major','critical'].includes(f.priority),400,'Укажите поручение, исполнителя, срок и приоритет');
  const digest=createHash('sha256').update(canonical({operation:'lc9.leadership.task',request:f})).digest('hex'),prior=getReceipt(db,c.accountId,f.request_id,digest);
  if(prior){must(visibleTask(db,c,tree,prior.id),404,'Ранее созданное поручение недоступно');return {...prior,duplicate:true}}
  const x=directByPerson(tree,f.owner_id),id=uuid(),r=x?.grant.id===f.owner_grant_id&&prospectiveRecipient(db,c,tree,x,id,null,managed);
  must(r,403,'Исполнитель вне подтверждённой цепочки или не имеет личного рабочего доступа');
  must(f.due_on>=c.day&&f.due_on<=reportLimit(db,c,tree,x.subject,x.grant,x.link),422,'Срок поручения выходит за подтверждённый период');
  let review=null;
  if(managed){
   const q=f.result_review;
   must(exact(q,['reviewer_id','review_due_on','instruction'])&&isId(q.reviewer_id)&&text(q.instruction,2000)&&(q.review_due_on===null||date(q.review_due_on)&&q.review_due_on>=c.day),400,'Укажите проверяющего, ожидаемый результат и срок проверки');
   const pin=resultReviewerPin(db,c,tree,{id,owner_id:f.owner_id},r,q.reviewer_id,true);
   must(pin,403,'Проверяющий вне полномочий');
   review={...pin,review_due_on:q.review_due_on,instruction:q.instruction.trim()};
  }
  const event=uuid(),saved=emit(db,c,id,'create',0,{response_id:null,title:f.title.trim(),owner_id:f.owner_id,subject_id:null,due_on:f.due_on,kind:'corrective',priority:f.priority,...(review?{result_review:review,business_offset_minutes:c.offsetMinutes}:{})},'task.create',event);
  const m={grant_id:tree.grant.id,actor_id:c.personId,account_id:c.accountId,creation_event_id:event,owner_id:f.owner_id,owner_grant_id:x.grant.id,reporting_id:x.link.id,branch:tree.spec.branch,unit_id:tree.root};
  db.run('INSERT INTO lc81_meta VALUES(?,?)',[metaKey(id),JSON.stringify(m)]);
  must(visibleTask(db,c,tree,id),422,'Поручение не прошло проверку области');
  addReceipt(db,c.accountId,f.request_id,digest,saved,c.at);return saved;
 }
 must(['handoff_task','cancel_task','verify_task','review_assign_task'].includes(f.command),400,'Неизвестная команда управления');
 const fields=f.command==='handoff_task'?['owner_id','owner_grant_id','note']:f.command==='verify_task'?['outcome','note']:f.command==='review_assign_task'?['reviewer_id','review_due_on','note']:['note'];
 must(exact(f,[...base,'id','expected_revision',...fields])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&text(f.note,500),400,'Неверные поля решения по поручению');
 const v=visibleTask(db,c,tree,f.id,{recover:true});must(v,403,'Поручение вне текущей рабочей цепочки');
 const {t,r,review}=v;must(t.rev===f.expected_revision,409,'Поручение изменилось');
 const status=actionStatus(db,t);
 if(f.command==='review_assign_task'){
  must(review&&!['accepted','cancelled'].includes(review.state),409,'Приёмка закрыта или не назначена');
  must(isId(f.reviewer_id)&&(f.review_due_on===null||date(f.review_due_on)&&f.review_due_on>=c.day),400,'Неверный проверяющий или срок');
  const pin=resultReviewerPin(db,c,tree,t,r,f.reviewer_id);must(pin,403,'Проверяющий вне полномочий');
  return emit(db,c,t.id,'update',t.rev,{command:'review_assign',actor_id:c.personId,...pin,review_due_on:f.review_due_on,note:f.note.trim(),business_offset_minutes:c.offsetMinutes},'task.create');
 }
 if(f.command==='handoff_task'){
  must(isId(f.owner_id)&&isId(f.owner_grant_id),400,'Укажите исполнителя и его точное полномочие');
  // A well-formed command against a closed task is a state conflict, even
  // if the requested recipient is already its owner. Authorization and CAS
  // above remain mandatory; recipient validation for open tasks is unchanged.
  must(openStates.includes(status),409,'Передавать можно только открытое поручение');
  must(f.owner_id!==t.owner_id,400,'Выберите другого исполнителя');
  const x=directByPerson(tree,f.owner_id),next=x?.grant.id===f.owner_grant_id&&prospectiveRecipient(db,c,tree,x,t.id,r,!!review);
  must(next&&(!review||resultReviewerPin(db,c,tree,{...t,owner_id:f.owner_id},next,review.reviewer_id)),403,'Новый исполнитель вне цепочки или проверяющий утратил право');
  must(t.due_on<=reportLimit(db,c,tree,x.subject,x.grant,x.link),422,'Срок поручения выходит за период нового исполнителя');
  return emit(db,c,t.id,'update',t.rev,{command:'handoff',previous_owner_id:t.owner_id,owner_id:f.owner_id,actor_id:c.personId,reason:f.note.trim(),scope_units:[...new Set(next.units)].sort(),business_offset_minutes:c.offsetMinutes},'task.handoff');
 }
 if(f.command==='cancel_task'){
  must([...openStates,'implemented'].includes(status),409,'Поручение уже закрыто');
  return emit(db,c,t.id,'update',t.rev,{command:'cancel',reason:f.note.trim()},'task.cancel');
 }
 must(status==='implemented'&&(!review||review.state==='accepted')&&t.owner_id!==c.personId&&!previousTaskOwner(db,t.id,c.personId),409,'Требуется независимая проверка выполненного поручения после приёмки результата');
 must(['effective','ineffective','insufficient'].includes(f.outcome),400,'Укажите результат проверки');
 return emit(db,c,t.id,'update',t.rev,{command:'verify',verifier_id:c.personId,audit_id:null,outcome:f.outcome,evidence:f.note.trim(),verification_date_basis:ACTION_VERIFY_DATE_BASIS},'task.verify');
}
export function checkLeadershipTaskIntegrity(db){
 if(!isCleanLc9(db))return;
 for(const row of rows(db,"SELECT key,value FROM lc81_meta WHERE key LIKE 'lc9.leadership.task:%'")){
  const id=row.key.slice('lc9.leadership.task:'.length),m=JSON.parse(row.value),t=isId(id)&&one(db,'SELECT * FROM action_item WHERE id=?',[id]);
  must(exact(m,['grant_id','actor_id','account_id','creation_event_id','owner_id','owner_grant_id','reporting_id','branch','unit_id'])&&[m.grant_id,m.actor_id,m.account_id,m.creation_event_id,m.owner_id,m.owner_grant_id,m.reporting_id,m.unit_id].every(isId)&&standalone(t),503,'Повреждена запись источника поручения');
  const g=one(db,'SELECT g.*,b.code,a.person_id FROM lc81_grant g JOIN business_role b ON b.id=g.role_id JOIN lc81_account a ON a.id=g.account_id WHERE g.id=?',[m.grant_id]),s=g&&leadershipSpec(g.code),basis=g&&leadershipGrantRecord(db,g.id);
  const target=one(db,'SELECT g.*,b.code,a.person_id FROM lc81_grant g JOIN business_role b ON b.id=g.role_id JOIN lc81_account a ON a.id=g.account_id WHERE g.id=?',[m.owner_grant_id]),l=exists(db,'lc9_reporting_line')&&one(db,'SELECT * FROM lc9_reporting_line WHERE id=?',[m.reporting_id]);
  const e=one(db,"SELECT * FROM change_event WHERE id=? AND entity_type='action_item' AND entity_id=? AND operation='create'",[m.creation_event_id,id]),p=e&&JSON.parse(e.payload_json);
  must(g&&s&&basis&&g.account_id===m.account_id&&g.person_id===m.actor_id&&basis.branch===m.branch&&basis.unit_id===m.unit_id&&leadershipReportRoles(s).includes(target?.code)&&target.person_id===m.owner_id&&m.owner_id!==m.actor_id&&l?.kind==='direct'&&l.manager_employment_id===g.employment_id&&l.subject_employment_id===target.employment_id&&p?.owner_id===m.owner_id&&p.title===t.title&&p.due_on===t.due_on&&p.response_id===null&&p.subject_id===null&&p.kind==='corrective'&&!!one(db,"SELECT id FROM lc81_audit WHERE action='task.create' AND actor_account_id=? AND target_id=?",[m.account_id,m.creation_event_id]),503,'Нет исходного полномочия и события поручения');
 }
}
