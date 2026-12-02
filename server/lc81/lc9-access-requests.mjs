// LC9.2A: separate, fail-closed administrative responsibilities and a
// scoped request/decision record. Legacy bootstrap administration is unchanged.
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {grantStatus} from './admin-commands.mjs';
import {templateAllowsGrant} from './lc9-role-templates.mjs';
import {LC9_REFERENCE_PERMISSIONS,LC9_ACCESS_PERMISSIONS} from './access-contract.mjs';
import {ROLE_PRESETS,LC9_LEADERSHIP_PRESETS,rolePresetStatus} from './role-presets.mjs';
import {leadershipSpec,leadershipBasis,recordLeadershipRequest,leadershipRequestRecord,sameLeadershipBasis} from './lc9-leadership-boundary.mjs';
import {branchAt} from './lc9-org-links.mjs';
import {additionalManagerAreaAllowed} from './lc9-manager-area.mjs';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {retiredTwiRole} from './retired-roles.mjs';
import {safeShiftPolicy,chooseShiftBasis,shiftChoicesFor} from './lc9-shift-grants.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const reason=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const table='lc9_access_request';
const schema="CREATE TABLE IF NOT EXISTS lc9_access_request(id TEXT PRIMARY KEY,person_id TEXT NOT NULL REFERENCES person(id),employment_id TEXT NOT NULL REFERENCES person_assignment(id),role_id TEXT NOT NULL REFERENCES business_role(id),policy_revision INTEGER NOT NULL,scope_json TEXT NOT NULL CHECK(json_valid(scope_json)),requested_on TEXT NOT NULL,valid_to TEXT NOT NULL,reason TEXT NOT NULL,requester_account_id TEXT NOT NULL REFERENCES lc81_account(id),requester_grant_id TEXT NOT NULL REFERENCES lc81_grant(id),created_at TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('pending','approved','rejected','cancelled')),rev INTEGER NOT NULL CHECK(rev>0),decided_by TEXT REFERENCES lc81_account(id),decided_at TEXT,decision_note TEXT,grant_id TEXT REFERENCES lc81_grant(id))";
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]);
const all=db=>exists(db)?rows(db,'SELECT * FROM '+table+' ORDER BY created_at DESC,id'):[];
const find=(db,id)=>isId(id)&&exists(db)?one(db,'SELECT * FROM '+table+' WHERE id=?',[id]):null;
const current=(db,id,day)=>{
 if(!isId(id)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;
 const r=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,day,day]);
 return r.length===1?r[0]:null;
};
function lineage(db,id){
 const seen=new Set();while(isId(id)&&!seen.has(id)){seen.add(id);const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(r.parent_id===null)return {root:r.id,ids:seen};id=r.parent_id}return null;
}
const local=(db,unit,site)=>lineage(db,unit)?.root===site;
const shiftRequestBasis=(db,id)=>{const r=one(db,'SELECT value FROM lc81_meta WHERE key=?',['lc9.shift.request:'+id]);return r?JSON.parse(r.value):null};
const readPolicy=(db,id)=>{
 const p=one(db,'SELECT revision,permissions_json FROM lc81_policy WHERE role_id=?',[id]);
 return p?{revision:p.revision,permissions:JSON.parse(p.permissions_json)}:null;
};
const subset=(p,allowed)=>Array.isArray(p)&&p.length>0&&p.every(x=>allowed.includes(x));
const reference='lc9.reference.admin',access='lc9.access.admin',request='lc9.access.request';
const requesterPermissions=[request,'person.read_directory','employment.read','employment.detail','org.read'];
export function validAdministrativePolicy(permissions){
 if(permissions.includes(reference))return subset(permissions,LC9_REFERENCE_PERMISSIONS);
 if(permissions.includes(access))return subset(permissions,LC9_ACCESS_PERMISSIONS);
 return true;
}
export function validAdministrativeScope(permissions,s,site){
 if(!validAdministrativePolicy(permissions))return false;
 if(permissions.includes(reference)||permissions.includes(access))return exact(s,['kind','unit_id'])&&s.kind==='unit_tree'&&s.unit_id===site;
 if(permissions.includes(request))return s?.kind==='unit_tree';
 return true;
}
function activeGrants(db,c){
 return (c.security?.grants||[]).map(g=>({g,p:c.security.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision)})).filter(x=>x.p?.permissions.some(k=>[reference,access,request].includes(k))&&validAdministrativeScope(x.p.permissions,x.g.scope,c.site)&&grantStatus(db,x.g,c.day,c.site)==='effective');
}
export function administrativeCapabilities(db,c){
 const effective=activeGrants(db,c);
 return {reference:c.bootstrap||effective.some(x=>x.p.permissions.includes(reference)),access:c.bootstrap||effective.some(x=>x.p.permissions.includes(access)),request:!c.bootstrap&&effective.some(x=>requesterPermissions.every(k=>x.p.permissions.includes(k))&&x.g.scope.kind==='unit_tree')};
}
function requestGrant(db,c,person,employmentId=null,grantId=null,scopeUnitId=null){
 if(!c.personId||c.personId===person)return null;
 const e=current(db,person,c.day),l=e&&lineage(db,e.unit_id);
 if(!e||!l||l.root!==c.site||employmentId&&e.id!==employmentId)return null;
 const target=scopeUnitId&&lineage(db,scopeUnitId);
 if(scopeUnitId&&target?.root!==c.site)return null;
 const found=activeGrants(db,c).find(({g,p})=>(!grantId||grantId===g.id)&&g.scope.kind==='unit_tree'&&l.ids.has(g.scope.unit_id)&&(!target||target.ids.has(g.scope.unit_id))&&requesterPermissions.every(k=>p.permissions.includes(k)));
 return found?{employment:e,grant:found.g}:null;
}
export function canRequestAccessFor(db,c,person){return !!requestGrant(db,c,person)}
// One requester grant must cover both the employee and the proposed area.
const isAreaRole=code=>code==='LC81_TWI_LINE_MANAGER';
function requestVisible(db,c,r){
 const s=JSON.parse(r.scope_json),role=one(db,'SELECT code FROM business_role WHERE id=?',[r.role_id]);
 return !!requestGrant(db,c,r.person_id,null,null,isCleanLc9(db)&&isAreaRole(role?.code)&&s.kind==='unit_tree'?s.unit_id:null);
}
// Used by initial setup before a first ordinary employee exists. Evaluate
// the same live requester policy and scope, also require creation authority.
export function canRequestAccessAtUnit(db,c,unit){
 const l=lineage(db,unit);
 return !!c.personId&&!!l&&l.root===c.site&&activeGrants(db,c).some(({g,p})=>g.scope.kind==='unit_tree'&&l.ids.has(g.scope.unit_id)&&[...requesterPermissions,'person.create','workplace.create'].every(k=>p.permissions.includes(k)));
}
// Exact штатный personal profiles only, not a configurable write allowlist.
export function safePersonalPreset(db,roleId,permissions){
 const role=one(db,'SELECT code FROM business_role WHERE id=? AND archived=0',[roleId]);
 return !!role&&ROLE_PRESETS.filter(r=>['employee','trainee'].includes(r.key)).some(r=>r.code===role.code&&r.permissions.length===permissions.length&&r.permissions.every(k=>permissions.includes(k)));
}
// Ordinary TWI roles may be requested after the setup operator is closed.
// Only exact, ready canonical policies are eligible; custom permissions,
// signing roles for the director and protected administration are not.
const workingKeys=['instructor','internal_trainer','line_manager',...LC9_LEADERSHIP_PRESETS.map(x=>x.key)];
// Exact canonical policies and the employee's unit scope only. No protected
// signature, access administration or portal economic capability.
const nativeWorkingKeys=['sop_author','hr','change_agent','observer'];
const workingKey=(db,key)=>workingKeys.includes(key)||isCleanLc9(db)&&nativeWorkingKeys.includes(key);
const workingPresetByCode=(db,code)=>[...ROLE_PRESETS,...LC9_LEADERSHIP_PRESETS].find(r=>workingKey(db,r.key)&&r.code===code);
function workingPresetOptions(db,protectedRoles){
 return rolePresetStatus(db,protectedRoles).filter(r=>workingKey(db,r.key)&&r.status==='ready');
}
// A grant approved by this queue can be revoked without granting the
// administrator the ability to impersonate its holder or change the policy.
export function isRequestedWorkingGrant(db,g,personId){
 if(!exists(db)||!g||!personId)return false;
 const role=one(db,'SELECT code FROM business_role WHERE id=?',[g.role_id]),preset=role&&workingPresetByCode(db,role.code),scope=JSON.parse(g.scope_json);
 if(!preset||scope.kind!==preset.scope)return false;
 return !!one(db,"SELECT id FROM "+table+" WHERE state='approved' AND grant_id=? AND role_id=? AND person_id=? AND employment_id=? AND policy_revision=? AND scope_json=?",[g.id,g.role_id,personId,g.employment_id,g.policy_revision,g.scope_json]);
}
// RELEASE-3B: revoking one previously approved native personal grant is
// not account maintenance. A mixed working account must remain protected
// against password reset, block/rename and protected-role revocation.
export function isRequestedNativePersonalGrant(db,g,personId,protectedRoles){
 if(!g||g.state!=='active'||!personId||protectedRoles.includes(g.role_id)||!isCleanLc9(db)||!exists(db))return false;
 const scope=JSON.parse(g.scope_json),p=readPolicy(db,g.role_id);
 if(!exact(scope,['kind'])||scope.kind!=='self'||p?.revision!==g.policy_revision||!Array.isArray(p?.permissions)||!safePersonalPreset(db,g.role_id,p.permissions))return false;
 return !!one(db,"SELECT id FROM "+table+" WHERE state='approved' AND grant_id=? AND role_id=? AND person_id=? AND employment_id=? AND policy_revision=? AND scope_json=? AND valid_to=?",[g.id,g.role_id,personId,g.employment_id,g.policy_revision,g.scope_json,g.valid_to]);
}
// Other delegated issuance remains limited to read/personal templates.
const personal=['person.read_basic','person.read_card','training.read','training.detail','training.read_sop','calendar.read','calendar.detail','plan.read','task.read','task.detail','assessment.read','assessment.detail','development.read','development.detail'];
const directory=['person.read_basic','person.read_directory','person.read_card','employment.read','employment.detail','org.read','profession.read','position.read','shift.read','operation.read','workplace.read','equipment.read'];
function roleOptions(db,c){
 const working=workingPresetOptions(db,c.protectedRoles);
 return rows(db,'SELECT id,code,name FROM business_role WHERE archived=0 ORDER BY name,id').flatMap(r=>{
  if(c.protectedRoles.includes(r.id)||retiredTwiRole(r))return [];
  const p=readPolicy(db,r.id);if(!p)return [];
  const preset=workingPresetByCode(db,r.code);
  if(preset){
   const ready=working.find(x=>x.role_id===r.id&&x.key===preset.key);
   const scope={kind:preset.scope};
   return ready&&templateAllowsGrant(db,r.id,scope)?[{...r,policy_revision:p.revision,scopes:[preset.scope],permissions:p.permissions,...(leadershipSpec(r.code)?{leadership_branch:leadershipSpec(r.code).branch}:{}),...(isCleanLc9(db)&&isAreaRole(r.code)?{additional_unit_scope:true}:{})}]:[];
  }
  const scopes=[];
  if(safeShiftPolicy(db,r.id,p.permissions))scopes.push('shift');
  if((subset(p.permissions,personal)||safePersonalPreset(db,r.id,p.permissions))&&templateAllowsGrant(db,r.id,{kind:'self'}))scopes.push('self');
  if(subset(p.permissions,directory)&&p.permissions.some(k=>!personal.includes(k))&&templateAllowsGrant(db,r.id,{kind:'unit_tree'}))scopes.push('unit_tree');
  return scopes.length?[{...r,policy_revision:p.revision,scopes,permissions:p.permissions}]:[];
 });
}
function requestScope(db,s,role,e,d,until){
 if(leadershipSpec(role.code))return role.scopes.includes('unit_tree')&&!!leadershipBasis(db,role.code,s,e,d);
 if(s?.kind==='shift')return role.scopes.includes('shift')&&!!chooseShiftBasis(db,e.id,s,d,until,role.id);
 if(s?.kind==='self'||s?.kind==='assigned')return exact(s,['kind'])&&role.scopes.includes(s.kind);
 return exact(s,['kind','unit_id'])&&s.kind==='unit_tree'&&role.scopes.includes('unit_tree')&&(s.unit_id===e.unit_id||role.additional_unit_scope===true&&additionalManagerAreaAllowed(db,e,s.unit_id,d));
}
function rolePeriod(db,person,role,day,until){
 const active=rows(db,'SELECT * FROM role_assignment WHERE person_id=? AND role_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,role,day,day]);
 return active.length<=1&&(!active[0]?.valid_to||until<=active[0].valid_to);
}
export function requestAccess(db,c,f){
 must(exact(f,['person_id','employment_id','role_id','expected_policy_revision','scope','valid_to','reason'])&&isId(f.person_id)&&isId(f.employment_id)&&isId(f.role_id)&&Number.isSafeInteger(f.expected_policy_revision)&&date(f.valid_to)&&f.valid_to>=c.day&&reason(f.reason),400,'Укажите сотрудника, роль, область, срок и основание');
 const own=requestGrant(db,c,f.person_id,f.employment_id);
 must(own,403,'Запрос для сотрудника вне доступной области');
 const role=roleOptions(db,c).find(r=>r.id===f.role_id);
 // First require the requester to cover the employee (above), then validate
 // the exact role and the admissible scope. Only a genuinely admissible
 // additional area can reach the separate cross-area authorization check.
 // Preserve the established 422 for a malformed/invalid scope and 403
 // for a valid scope that the requester is not entitled to request.
 must(role&&role.policy_revision===f.expected_policy_revision&&requestScope(db,f.scope,role,own.employment,c.day,f.valid_to),422,'Роль, версия или область недоступна для запроса');
 const extra=role.additional_unit_scope&&f.scope.kind==='unit_tree'&&f.scope.unit_id!==own.employment.unit_id;
 const g=extra?requestGrant(db,c,f.person_id,f.employment_id,null,f.scope.unit_id):own;
 must(g,403,'Дополнительная область вне полномочия заявителя');
 must((!g.employment.valid_to||f.valid_to<=g.employment.valid_to)&&rolePeriod(db,f.person_id,f.role_id,c.day,f.valid_to),422,'Срок выходит за границы кадрового или ролевого назначения');
 must(!all(db).some(r=>r.state==='pending'&&r.person_id===f.person_id&&r.role_id===f.role_id&&JSON.parse(r.scope_json).kind===f.scope.kind&&JSON.parse(r.scope_json).unit_id===f.scope.unit_id&&JSON.parse(r.scope_json).shift_id===f.scope.shift_id),409,'Такой запрос уже рассматривается');
 const id=uuid();db.run(schema);
 db.run("INSERT INTO "+table+"(id,person_id,employment_id,role_id,policy_revision,scope_json,requested_on,valid_to,reason,requester_account_id,requester_grant_id,created_at,state,rev) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'pending',1)",[id,f.person_id,f.employment_id,f.role_id,role.policy_revision,JSON.stringify(f.scope),c.day,f.valid_to,f.reason.trim(),c.accountId,g.grant.id,c.at]);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['reason:'+id,f.reason.trim()]);
 if(f.scope.kind==='shift')db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['lc9.shift.request:'+id,JSON.stringify(chooseShiftBasis(db,g.employment.id,f.scope,c.day,f.valid_to,role.id))]);
 if(leadershipSpec(role.code))recordLeadershipRequest(db,id,leadershipBasis(db,role.code,f.scope,g.employment,c.day));
 c.audit('lc9.access.request',id);return {id,rev:1};
}
function requestView(db,c,r,manage){
 const p=one(db,'SELECT display_name,employee_code FROM person WHERE id=?',[r.person_id]),role=one(db,'SELECT name FROM business_role WHERE id=?',[r.role_id]),e=one(db,'SELECT unit_id,shift_id FROM person_assignment WHERE id=?',[r.employment_id]),u=e&&one(db,'SELECT name FROM org_unit WHERE id=?',[e.unit_id]),shift=e?.shift_id&&one(db,'SELECT name FROM work_shift WHERE id=?',[e.shift_id]),account=one(db,'SELECT id,login,state FROM lc81_account WHERE person_id=? AND bootstrap=0',[r.person_id]);
 const result={id:r.id,rev:r.rev,person_id:r.person_id,person_name:p?.display_name??'Архивная карточка',employee_code:p?.employee_code??null,employment_id:r.employment_id,unit:u?.name??null,shift:shift?.name??null,role_id:r.role_id,role:role?.name??'Архивная роль',policy_revision:r.policy_revision,scope:JSON.parse(r.scope_json),scope_unit:JSON.parse(r.scope_json).kind==='unit_tree'?one(db,'SELECT name FROM org_unit WHERE id=?',[JSON.parse(r.scope_json).unit_id])?.name??null:null,scope_basis:shiftRequestBasis(db,r.id)?.kind??null,scope_shift:JSON.parse(r.scope_json).kind==='shift'?one(db,'SELECT name FROM work_shift WHERE id=?',[JSON.parse(r.scope_json).shift_id])?.name??null:null,requested_on:r.requested_on,valid_to:r.valid_to,reason:r.reason,state:r.state,decision_note:r.decision_note,decided_at:r.decided_at};
 if(manage){
  const requester=one(db,'SELECT person_id FROM lc81_account WHERE id=?',[r.requester_account_id]),name=requester?.person_id&&one(db,'SELECT display_name FROM person WHERE id=?',[requester.person_id]);
  return {...result,requester:name?.display_name??'Сотрудник',account:account||null,can_decide:r.state==='pending'&&c.accountId!==r.requester_account_id&&c.personId!==r.person_id};
 }
 return {...result,can_cancel:r.state==='pending'};
}
export function accessRequests(db,c,manage){
 const cap=administrativeCapabilities(db,c);
 must(manage?cap.access:cap.request,403,'Очередь доступа недоступна');
 const items=all(db).filter(r=>manage||r.requester_account_id===c.accountId&&requestVisible(db,c,r)).map(r=>requestView(db,c,r,manage));
 const people=manage?[]:rows(db,'SELECT id,display_name,employee_code FROM person WHERE archived=0 ORDER BY display_name,id').flatMap(p=>{
  const g=requestGrant(db,c,p.id);
  if(!g)return [];
  const e=g.employment,u=one(db,'SELECT name FROM org_unit WHERE id=?',[e.unit_id]),shift=e.shift_id&&one(db,'SELECT name FROM work_shift WHERE id=?',[e.shift_id]);
  const area_choices=isCleanLc9(db)?rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>additionalManagerAreaAllowed(db,e,x.id,c.day)&&requestGrant(db,c,p.id,e.id,null,x.id)):[];
  return [{...p,employment_id:e.id,unit_id:e.unit_id,unit:u?.name??null,shift:shift?.name??null,valid_to:e.valid_to,branch:branchAt(db,e.unit_id,c.day)?.kind??null,shift_choices:shiftChoicesFor(db,e,c.day),area_choices}];
 });
 return {day:c.day,manage,people,roles:manage?[]:roleOptions(db,c),items};
}
function liveRequest(db,c,r,contextFor){
 const requester=contextFor(r.requester_account_id),role=roleOptions(db,c).find(x=>x.id===r.role_id),requestedScope=JSON.parse(r.scope_json);
 const g=requester&&requestGrant(db,requester,r.person_id,r.employment_id,r.requester_grant_id,role?.additional_unit_scope&&requestedScope.kind==='unit_tree'?requestedScope.unit_id:null);
 must(g&&role&&role.policy_revision===r.policy_revision&&requestScope(db,JSON.parse(r.scope_json),role,g.employment,c.day,r.valid_to)&&r.valid_to>=c.day&&(!g.employment.valid_to||r.valid_to<=g.employment.valid_to)&&rolePeriod(db,r.person_id,r.role_id,c.day,r.valid_to),409,'Основание запроса, назначение или версия роли изменились. Требуется новый запрос.');
 const scope=JSON.parse(r.scope_json);
 if(scope.kind==='shift')must(JSON.stringify(shiftRequestBasis(db,r.id))===JSON.stringify(chooseShiftBasis(db,g.employment.id,scope,c.day,r.valid_to,role.id)),409,'Основание смены или замещения изменилось. Требуется новый запрос.');
 if(leadershipSpec(role.code))must(sameLeadershipBasis(leadershipRequestRecord(db,r.id),leadershipBasis(db,role.code,scope,g.employment,c.day)),409,'Классификация руководящей ветки изменилась. Требуется новый запрос.');
 return g;
}
export function changeAccessRequest(db,c,f,{contextFor,createAccount,assignAccess}){
 const base=['id','expected_revision','command','note'];
 const create=f?.command==='create_account';
 must(exact(f,create?[...base,'login']:[...base])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&reason(f.note)&&['approve','reject','cancel','create_account'].includes(f.command),400,'Неверные поля решения');
 const r=find(db,f.id),cap=administrativeCapabilities(db,c);
 if(f.command==='cancel'){
  must(cap.request&&r?.requester_account_id===c.accountId&&requestVisible(db,c,r),404,'Запрос недоступен');
 }else{
  must(cap.access,403,'Нет полномочия администратора доступа');
  must(r,404,'Запрос недоступен');
  must(r.requester_account_id!==c.accountId&&r.person_id!==c.personId,403,'Нельзя подтвердить собственный запрос или собственный доступ');
 }
 must(r.rev===f.expected_revision&&r.state==='pending',409,'Запрос изменился');
 if(create||f.command==='approve')liveRequest(db,c,r,contextFor);
 if(create){
  // Separate confirmation: creating a login never issues a grant. No
  // password or secret is saved in the request or audit.
  must(typeof f.login==='string',400,'Укажите логин');
  const result=createAccount({person_id:r.person_id,login:f.login,password:null,generate:true});
  db.run('UPDATE '+table+' SET rev=rev+1 WHERE id=?',[r.id]);
  const event=uuid();db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?),(?,?)',['reason:'+event,f.note.trim(),'lc9.access.request.account:'+event,r.id]);
  c.audit('lc9.access.request.account',event);return {...result,request_id:r.id,rev:r.rev+1};
 }
 let grantId=null;
 if(f.command==='approve'){
  const account=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND state='active' AND bootstrap=0",[r.person_id]);
  must(account,422,'Сначала создайте или разблокируйте учётную запись');
  grantId=assignAccess({account_id:account.id,role_id:r.role_id,scope:JSON.parse(r.scope_json),valid_to:r.valid_to}).id;
 }
 const state={approve:'approved',reject:'rejected',cancel:'cancelled'}[f.command];
 db.run('UPDATE '+table+' SET state=?,rev=rev+1,decided_by=?,decided_at=?,decision_note=?,grant_id=? WHERE id=?',[state,c.accountId,c.at,f.note.trim(),grantId,r.id]);
 const event=uuid();db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?),(?,?)',['reason:'+event,f.note.trim(),'lc9.access.request.decision:'+event,r.id]);
 c.audit('lc9.access.request.'+f.command,event);return {id:r.id,rev:r.rev+1,state,grant_id:grantId};
}
export function checkAccessRequestsIntegrity(db){
 const records=all(db);
 if(isCleanLc9(db))for(const g of rows(db,"SELECT g.*,a.person_id,e.unit_id FROM lc81_grant g JOIN business_role b ON b.id=g.role_id JOIN lc81_account a ON a.id=g.account_id JOIN person_assignment e ON e.id=g.employment_id WHERE b.code='LC81_TWI_LINE_MANAGER'")){
  const s=JSON.parse(g.scope_json);if(s.kind!=='unit_tree'||s.unit_id===g.unit_id)continue;
  const q=records.find(r=>r.state==='approved'&&r.grant_id===g.id);
  must(q&&q.person_id===g.person_id&&q.employment_id===g.employment_id&&q.role_id===g.role_id&&q.policy_revision===g.policy_revision&&q.scope_json===g.scope_json&&q.valid_to===g.valid_to,503,'Нет независимого подтверждения дополнительной области руководителя');
 }
 for(const r of records){
  const s=JSON.parse(r.scope_json);
  must(date(r.requested_on)&&date(r.valid_to)&&r.valid_to>=r.requested_on&&reason(r.reason)&&Number.isSafeInteger(r.rev)&&r.rev>=1&&(exact(s,['kind'])&&['self','assigned'].includes(s.kind)||exact(s,['kind','unit_id'])&&s.kind==='unit_tree'&&isId(s.unit_id)||exact(s,['kind','unit_id','shift_id'])&&s.kind==='shift'&&isId(s.unit_id)&&isId(s.shift_id)),503,'Повреждён запрос доступа');
  const basis=shiftRequestBasis(db,r.id);
  must(s.kind==='shift'?basis&&isId(basis.shift_binding_id)&&['own','substitute'].includes(basis.kind)&&(basis.kind==='own'?basis.reporting_id===null&&basis.principal_grant_id===null:isId(basis.reporting_id)&&isId(basis.principal_grant_id)):!basis,503,'Повреждено основание запроса сменного доступа');
  must(r.state==='pending'?!r.decided_by&&!r.decided_at&&!r.grant_id:!!r.decided_by&&!!r.decided_at&&reason(r.decision_note)&&((r.state==='approved')===!!r.grant_id),503,'Повреждено решение по запросу доступа');
 }
}
