// Explicit, offline owner appointment of exact protected working profiles.
// No web route, general role editor, password reset or new superuser.
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {PilotError} from '../lc74-store.mjs';
import {ROLE_PRESETS,LC9_EFFECT_PRESET,LC9_FINANCE_PRESETS,rolePresetStatus} from './role-presets.mjs';
import {PORTAL_HEAD_CODE,PORTAL_EFFECT_CODE,portalEffectBasis,portalEffectKey} from './lc9-portal-effect-boundary.mjs';
import {grantStatus} from './admin-commands.mjs';
import {passwordChangeRequired} from './lc9-temporary-password.mjs';

const must=(v,status,message)=>{if(!v)throw new PilotError(status,message)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const reason=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const table='lc9_owner_work_grant',headTable='lc9_owner_unit_head_grant';
const financeKeys=LC9_FINANCE_PRESETS.map(p=>p.key);
const financeCode=code=>LC9_FINANCE_PRESETS.some(p=>p.code===code);
const keys=['unit_head','safety_head','chief_engineer','director','instructor_status_registrar','twi_portal_head','twi_effect_planner',...financeKeys];
const portalKeys=['twi_portal_head','twi_effect_planner'];
const siteKeys=[...portalKeys,...financeKeys];
const portalCode=code=>[PORTAL_HEAD_CODE,PORTAL_EFFECT_CODE].includes(code);
const unitHeadCode='LC81_TWI_UNIT_HEAD';
const initialWork=(setup,id)=>(setup?.roster||[]).flatMap(r=>r.grants.map(g=>({...g,role_key:g.key,account_id:r.account_id,person_id:r.person_id}))).find(g=>['twi_portal_head','unit_head'].includes(g.key)&&g.grant_id===id)||null;
const replacementKeys=['safety_head','chief_engineer','director','unit_head'];
const protectedActions=['sop.approval.safety','sop.approval.engineering','sop.approval.director','sop.approval.publish','sop.approval.withdraw','instructor.status.confirm','instructor.status.close'];
const approvalActions=[...protectedActions.filter(k=>k.startsWith('sop.approval.')),'sop.approval.twi'];
const adminActions=['lc9.access.admin','lc9.reference.admin'];
const codeToPreset=code=>[...ROLE_PRESETS,LC9_EFFECT_PRESET,...LC9_FINANCE_PRESETS].find(p=>keys.includes(p.key)&&p.code===code);
const samePolicy=(p,v)=>!!p&&Array.isArray(v)&&p.permissions.length===v.length&&p.permissions.every(k=>v.includes(k));
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const receipt=(db,id)=>[table,headTable].flatMap(t=>exists(db,t)?rows(db,'SELECT * FROM '+t+' WHERE grant_id=?',[id]):[])[0]??null;
const schema="CREATE TABLE IF NOT EXISTS "+table+"(grant_id TEXT PRIMARY KEY REFERENCES lc81_grant(id),role_key TEXT NOT NULL CHECK(role_key IN('safety_head','chief_engineer','director','instructor_status_registrar','twi_portal_head','twi_effect_planner','twi_fact_registrar','twi_fact_verifier')),person_id TEXT NOT NULL REFERENCES person(id),unit_id TEXT NOT NULL REFERENCES org_unit(id),policy_revision INTEGER NOT NULL CHECK(policy_revision>0),valid_to TEXT,reason TEXT NOT NULL CHECK(length(trim(reason))>0 AND length(reason)<=500),issued_at TEXT NOT NULL)";
const headSchema="CREATE TABLE IF NOT EXISTS "+headTable+"(grant_id TEXT PRIMARY KEY REFERENCES lc81_grant(id),role_key TEXT NOT NULL CHECK(role_key='unit_head'),person_id TEXT NOT NULL REFERENCES person(id),unit_id TEXT NOT NULL REFERENCES org_unit(id),policy_revision INTEGER NOT NULL CHECK(policy_revision>0),valid_to TEXT,reason TEXT NOT NULL CHECK(length(trim(reason))>0 AND length(reason)<=500),issued_at TEXT NOT NULL)";
const grants=db=>rows(db,'SELECT g.*,a.person_id,r.code,p.revision current_revision,p.permissions_json FROM lc81_grant g JOIN lc81_account a ON a.id=g.account_id JOIN business_role r ON r.id=g.role_id LEFT JOIN lc81_policy p ON p.role_id=g.role_id').map(g=>({...g,scope:JSON.parse(g.scope_json),permissions:JSON.parse(g.permissions_json||'[]')}));
const live=(db,site,day)=>grants(db).filter(g=>grantStatus(db,g,day,site)==='effective');
const currentEmployment=(db,id,day)=>rows(db,"SELECT e.* FROM person_assignment e JOIN person p ON p.id=e.person_id JOIN org_unit u ON u.id=e.unit_id WHERE e.person_id=? AND p.archived=0 AND u.archived=0 AND e.valid_from<=? AND coalesce(e.valid_to,'9999-12-31')>=?",[id,day,day]);
const endsWithin=(end,limit)=>!limit||end!==null&&end<=limit;
const root=(db,id)=>{
 const seen=new Set();
 while(isId(id)&&!seen.has(id)){seen.add(id);const r=one(db,'SELECT parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(r.parent_id===null)return id;id=r.parent_id}
 return null;
};
function ready(db,c,key){
 const p=rolePresetStatus(db,c.protectedRoles).find(p=>p.key===key&&p.status==='ready');
 return p&&p.existing.length===1&&p.existing[0].code===p.code?p:null;
}
export function ownerWorkAppointment(db,f,c){
 must(isCleanLc9(db),403,'Только новая база LC9');
 must(exact(f,['role_key','person_id','scope_unit_id','valid_to','reason','confirmed'])&&keys.includes(f.role_key)&&isId(f.person_id)&&isId(f.scope_unit_id)&&f.confirmed===true&&reason(f.reason)&&(f.valid_to===null||date(f.valid_to)&&f.valid_to>=c.day),400,'Укажите точную рабочую роль, сотрудника, область, срок и основание');
 const p=ready(db,c,f.role_key);
 must(p,409,'Требуется точная готовая версия штатной роли');
 const a=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND bootstrap=0 AND state='active'",[f.person_id]),emp=currentEmployment(db,f.person_id,c.day);
 must(a&&emp.length===1&&root(db,emp[0].unit_id)===c.site&&endsWithin(f.valid_to,emp[0].valid_to),422,'Нужен существующий действующий личный вход и кадровое основание на весь срок');
 must(f.role_key==='director'||siteKeys.includes(f.role_key)?f.scope_unit_id===c.site:[c.site,emp[0].unit_id].includes(f.scope_unit_id),422,'Для директора и руководителя портала/экономики требуется область предприятия');
 if(f.role_key==='unit_head'){
  must(f.scope_unit_id===emp[0].unit_id&&f.scope_unit_id!==c.site,422,'Руководитель назначается только в своё подразделение');
  must(!passwordChangeRequired(db,a.id),422,'Руководителю необходим личный вход с установленным личным паролем');
 }
 if(siteKeys.includes(f.role_key))must(f.valid_to!==null,422,'Укажите конечный срок рабочего полномочия');
 if(financeKeys.includes(f.role_key))must(!passwordChangeRequired(db,a.id),422,'Для финансового полномочия необходим личный вход с установленным личным паролем');
 const assigned=rows(db,"SELECT * FROM role_assignment WHERE person_id=? AND role_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[f.person_id,p.role_id,c.day,c.day]);
 must(assigned.length<=1&&endsWithin(f.valid_to,assigned[0]?.valid_to),422,'Срок выходит за пределы назначения роли');
 const all=live(db,c.site,c.day),own=all.filter(g=>g.person_id===f.person_id);
 must(!own.some(g=>g.permissions.some(k=>adminActions.includes(k))),403,'Административная учётная запись не получает защищённую рабочую роль');
 must(!own.some(g=>g.role_id===p.role_id),409,'Такая рабочая роль уже действует');
 if(f.role_key!=='instructor_status_registrar'&&!financeKeys.includes(f.role_key))must(!own.some(g=>g.permissions.some(k=>approvalActions.includes(k))),409,'Согласующие и директор должны быть разными сотрудниками');
 if(['safety_head','chief_engineer','director'].includes(f.role_key))must(!own.some(g=>portalCode(g.code)),409,'Руководитель портала TWI не является подписантом СОП');
 if(f.role_key==='director')must(!all.some(g=>g.permissions.includes('sop.approval.director')),409,'В предприятии уже действует директор; сначала отзовите прежний доступ');
 if(f.role_key==='unit_head')must(!all.some(g=>g.code===unitHeadCode&&g.scope.kind==='unit_tree'&&g.scope.unit_id===f.scope_unit_id),409,'В подразделении уже действует руководитель; используйте замену');
 let basis=null;
 if(f.role_key==='twi_effect_planner'){
  const portals=own.filter(g=>g.code===PORTAL_HEAD_CODE&&g.scope.kind==='unit_tree'&&g.scope.unit_id===c.site);
  must(portals.length===1,403,'Требуется действующее назначение руководителя портала TWI');
  basis=portals[0];
  const roleEnd=one(db,'SELECT valid_to FROM role_assignment WHERE id=?',[basis.assignment_id])?.valid_to;
  must(endsWithin(f.valid_to,basis.valid_to)&&endsWithin(f.valid_to,roleEnd),422,'Срок экономического полномочия выходит за назначение руководителя портала');
 }
 const g=c.assignAccess({account_id:a.id,role_id:p.role_id,scope:{kind:'unit_tree',unit_id:f.scope_unit_id},valid_to:f.valid_to});
 const unitHead=f.role_key==='unit_head';
 db.run(unitHead?headSchema:schema);
 db.run('INSERT INTO '+(unitHead?headTable:table)+' VALUES(?,?,?,?,?,?,?,?)',[g.id,f.role_key,f.person_id,f.scope_unit_id,p.revision,f.valid_to,f.reason.trim(),c.at]);
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['reason:'+g.id,f.reason.trim()]);
 if(basis)db.run('INSERT INTO lc81_meta VALUES(?,?)',[portalEffectKey(g.id),basis.id]);
 c.audit('lc9.owner_work.appoint',g.id);
 return {grant_id:g.id,account_id:a.id,role_key:f.role_key,policy_revision:p.revision,unit_id:f.scope_unit_id,valid_to:f.valid_to};
}
export function ownerWorkRevoke(db,f,c){
 must(isCleanLc9(db)&&exact(f,['grant_id','reason','confirmed'])&&isId(f.grant_id)&&reason(f.reason)&&f.confirmed===true,400,'Подтвердите отзыв точной рабочей роли и основание');
 const r=receipt(db,f.grant_id),initial=initialWork(c.setup,f.grant_id),g=(r||initial)&&one(db,"SELECT id FROM lc81_grant WHERE id=? AND state='active'",[f.grant_id]);
 must(g,404,'Рабочее полномочие недоступно');
 db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[c.at,g.id]);
 const event=uuid();
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['reason:'+event,f.reason.trim()]);
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['lc9.owner_work.revoke_reason:'+g.id,event]);
 c.audit('lc9.owner_work.revoke',g.id);c.audit('lc9.owner_work.revoke_reason',event);
 return {id:g.id,state:'revoked'};
}
// Atomic succession: revoke the old grant and appoint its exact replacement
// in the SAME writer transaction. Any validation/checkpoint failure rolls
// back both changes. Existing approval rounds and historic signatures are
// not transferred or rewritten. Unit-head succession never changes a SOP round.
const replacementPrefix='lc9.owner_work.replacement:';
export function ownerWorkReplace(db,f,c){
 must(isCleanLc9(db)&&exact(f,['grant_id','expected_policy_revision','person_id','valid_to','reason','confirmed'])&&isId(f.grant_id)&&isId(f.person_id)&&Number.isSafeInteger(f.expected_policy_revision)&&f.confirmed===true&&reason(f.reason)&&(f.valid_to===null||date(f.valid_to)&&f.valid_to>=c.day),400,'Укажите действующее полномочие, преемника, срок и основание');
 const old=live(db,c.site,c.day).find(g=>g.id===f.grant_id),r=old&&(receipt(db,old.id)||initialWork(c.setup,old.id));
 must(old&&r&&replacementKeys.includes(r.role_key),404,'Действующее заменяемое полномочие недоступно');
 must(old.policy_revision===f.expected_policy_revision,409,'Версия полномочия изменилась');
 must(old.person_id!==f.person_id,422,'Выберите другого сотрудника');
 const successor=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND bootstrap=0 AND state='active'",[f.person_id]);
 must(successor&&!passwordChangeRequired(db,successor.id),422,'Преемнику необходим действующий личный вход с установленным личным паролем');
 ownerWorkRevoke(db,{grant_id:old.id,reason:f.reason,confirmed:true},c);
 const next=ownerWorkAppointment(db,{role_key:r.role_key,person_id:f.person_id,scope_unit_id:r.unit_id,valid_to:f.valid_to,reason:f.reason,confirmed:true},c);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',[replacementPrefix+next.grant_id,old.id]);
 c.audit('lc9.owner_work.replace',next.grant_id);
 return {...next,old_grant_id:old.id};
}
export function checkOwnerWorkRoleIntegrity(db,site,day,setup,managerRole){
 if(!isCleanLc9(db))return;
 const ownerActor=setup.actor;
 for(const p of rows(db,'SELECT r.id,r.code,p.permissions_json FROM lc81_policy p JOIN business_role r ON r.id=p.role_id')){
  const permissions=JSON.parse(p.permissions_json);
  if(permissions.some(k=>protectedActions.includes(k))||portalCode(p.code)||financeCode(p.code)||p.code===unitHeadCode)must(samePolicy(codeToPreset(p.code),permissions),503,'Защищённое право вне точного штатного профиля');
  if(p.id!==managerRole&&permissions.some(k=>k.startsWith('roi.')))must((p.code===PORTAL_EFFECT_CODE||financeCode(p.code))&&samePolicy(codeToPreset(p.code),permissions),503,'Экономическое право вне точного штатного полномочия');
 }
 const all=grants(db),recorded=[table,headTable].flatMap(t=>exists(db,t)?rows(db,'SELECT * FROM '+t):[]),byId=new Map(recorded.map(r=>[r.grant_id,r]));
 must(byId.size===recorded.length,503,'Дублирующее основание выдачи рабочего полномочия');
 must(!all.some(g=>g.role_id===managerRole),503,'Технический профиль прежнего управляющего не выдаётся в новой LC9');
 const effectIds=new Set();
 for(const g of all){
  const p=codeToPreset(g.code);
  if(!p)continue;
  const r=byId.get(g.id),initial=initialWork(setup,g.id);
  if(initial){
   must(!r&&initial.account_id===g.account_id&&initial.person_id===g.person_id&&initial.role_id===g.role_id&&initial.policy_revision===g.policy_revision&&initial.key===p.key&&initial.unit_id===(p.key==='unit_head'?setup.unit_id:site)&&g.scope.kind==='unit_tree'&&g.scope.unit_id===initial.unit_id&&g.valid_to===null&&g.issued_by===ownerActor,503,'Повреждено исходное полномочие руководителя');
  }else{
   must(r&&r.role_key===p.key&&r.person_id===g.person_id&&g.scope.kind==='unit_tree'&&r.unit_id===g.scope.unit_id&&r.policy_revision===g.policy_revision&&r.valid_to===g.valid_to&&reason(r.reason)&&Number.isFinite(Date.parse(r.issued_at))&&(!['director',...siteKeys].includes(p.key)||r.unit_id===site)&&(!siteKeys.includes(p.key)||date(r.valid_to)),503,'Нет точной записи выдачи защищённого рабочего полномочия');
  const issued=rows(db,"SELECT actor_account_id FROM lc81_audit WHERE action='lc9.owner_work.appoint' AND target_id=?",[g.id]);
  must(g.issued_by===ownerActor&&issued.length===1&&issued[0].actor_account_id===ownerActor&&one(db,'SELECT value FROM lc81_meta WHERE key=?',['reason:'+g.id])?.value===r.reason,503,'Нет подтверждённого основания выдачи защищённого полномочия');
  }
  if(p.key==='unit_head')must(g.scope.unit_id!==site&&one(db,'SELECT unit_id FROM person_assignment WHERE id=? AND person_id=?',[g.employment_id,g.person_id])?.unit_id===g.scope.unit_id,503,'Полномочие руководителя вне его кадрового подразделения');
  if(p.key==='twi_effect_planner'){must(!!portalEffectBasis(db,g,site),503,'Нет исходного точного гранта руководителя портала для экономики');effectIds.add(portalEffectKey(g.id))}
  const revoked=one(db,'SELECT value FROM lc81_meta WHERE key=?',['lc9.owner_work.revoke_reason:'+g.id]);
  if(revoked){const event=revoked.value;must(g.state==='revoked'&&isId(event)&&reason(one(db,'SELECT value FROM lc81_meta WHERE key=?',['reason:'+event])?.value)&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.owner_work.revoke' AND actor_account_id=? AND target_id=?",[ownerActor,g.id])&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.owner_work.revoke_reason' AND actor_account_id=? AND target_id=?",[ownerActor,event]),503,'Повреждён журнал отзыва защищённого полномочия')}
  byId.delete(g.id);
 }
 must(byId.size===0,503,'Повреждена запись защищённого полномочия');
 const replaced=new Set();
 for(const v of rows(db,'SELECT key,value FROM lc81_meta WHERE substr(key,1,?)=?',[replacementPrefix.length,replacementPrefix])){
  const id=v.key.slice(replacementPrefix.length),old=all.find(g=>g.id===v.value),next=all.find(g=>g.id===id),a=receipt(db,v.value)||initialWork(setup,v.value),b=receipt(db,id);
  must(isId(id)&&isId(v.value)&&old&&next&&old.state==='revoked'&&a&&b&&a.role_key===b.role_key&&replacementKeys.includes(b.role_key)&&a.unit_id===b.unit_id&&old.person_id!==next.person_id&&!replaced.has(old.id)&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.owner_work.replace' AND actor_account_id=? AND target_id=?",[ownerActor,id]),503,'Повреждена история замены рабочего полномочия');
  replaced.add(old.id);
 }
 for(const r of rows(db,"SELECT key FROM lc81_meta WHERE key LIKE 'lc9.portal_effect.basis:%'"))must(effectIds.has(r.key),503,'Нет экономического полномочия для сохранённого основания');
 const active=all.filter(g=>grantStatus(db,g,day,site)==='effective');
 must(active.filter(g=>g.permissions.includes('sop.approval.director')).length<=1,503,'Более одного действующего директора');
 const headUnits=active.filter(g=>g.code===unitHeadCode).map(g=>g.scope.unit_id);
 must(new Set(headUnits).size===headUnits.length,503,'Более одного действующего руководителя подразделения');
 for(const g of active.filter(g=>codeToPreset(g.code))){
  const others=active.filter(x=>x.id!==g.id&&x.person_id===g.person_id);
  if(!initialWork(setup,g.id))must(!others.some(x=>x.permissions.some(k=>adminActions.includes(k))),503,'Рабочее полномочие совмещено с администрированием');
  if(g.permissions.some(k=>approvalActions.includes(k)))must(!others.some(x=>portalCode(x.code)||x.permissions.some(k=>approvalActions.includes(k))),503,'Нарушена независимость согласующих');
  if(portalCode(g.code))must(!others.some(x=>x.permissions.some(k=>approvalActions.includes(k))),503,'Руководитель портала и подписант СОП должны быть разными сотрудниками');
 }
}
