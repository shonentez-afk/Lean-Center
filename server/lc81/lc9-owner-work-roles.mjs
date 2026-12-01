// Explicit, offline owner appointment of exact protected working profiles.
// No web route, general role editor, password reset or new superuser.
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {PilotError} from '../lc74-store.mjs';
import {ROLE_PRESETS,rolePresetStatus} from './role-presets.mjs';
import {grantStatus} from './admin-commands.mjs';

const must=(v,status,message)=>{if(!v)throw new PilotError(status,message)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const reason=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const table='lc9_owner_work_grant';
const keys=['safety_head','chief_engineer','director','instructor_status_registrar'];
const protectedActions=['sop.approval.safety','sop.approval.engineering','sop.approval.director','sop.approval.publish','sop.approval.withdraw','instructor.status.confirm','instructor.status.close'];
const approvalActions=[...protectedActions.filter(k=>k.startsWith('sop.approval.')),'sop.approval.twi'];
const adminActions=['lc9.access.admin','lc9.reference.admin'];
const codeToPreset=code=>ROLE_PRESETS.find(p=>keys.includes(p.key)&&p.code===code);
const samePolicy=(p,v)=>!!p&&Array.isArray(v)&&p.permissions.length===v.length&&p.permissions.every(k=>v.includes(k));
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]);
const receipt=(db,id)=>exists(db)?one(db,'SELECT * FROM '+table+' WHERE grant_id=?',[id]):null;
const schema="CREATE TABLE IF NOT EXISTS "+table+"(grant_id TEXT PRIMARY KEY REFERENCES lc81_grant(id),role_key TEXT NOT NULL CHECK(role_key IN('safety_head','chief_engineer','director','instructor_status_registrar')),person_id TEXT NOT NULL REFERENCES person(id),unit_id TEXT NOT NULL REFERENCES org_unit(id),policy_revision INTEGER NOT NULL CHECK(policy_revision>0),valid_to TEXT,reason TEXT NOT NULL CHECK(length(trim(reason))>0 AND length(reason)<=500),issued_at TEXT NOT NULL)";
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
 must(f.role_key==='director'?f.scope_unit_id===c.site:[c.site,emp[0].unit_id].includes(f.scope_unit_id),422,'Область должна быть предприятием или собственным подразделением; директор — только предприятие');
 const assigned=rows(db,"SELECT * FROM role_assignment WHERE person_id=? AND role_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[f.person_id,p.role_id,c.day,c.day]);
 must(assigned.length<=1&&endsWithin(f.valid_to,assigned[0]?.valid_to),422,'Срок выходит за пределы назначения роли');
 const all=live(db,c.site,c.day),own=all.filter(g=>g.person_id===f.person_id);
 must(!own.some(g=>g.permissions.some(k=>adminActions.includes(k))),403,'Административная учётная запись не получает защищённую рабочую роль');
 must(!own.some(g=>g.role_id===p.role_id),409,'Такая рабочая роль уже действует');
 if(f.role_key!=='instructor_status_registrar')must(!own.some(g=>g.permissions.some(k=>approvalActions.includes(k))),409,'Согласующие и директор должны быть разными сотрудниками');
 if(f.role_key==='director')must(!all.some(g=>g.permissions.includes('sop.approval.director')),409,'В предприятии уже действует директор; сначала отзовите прежний доступ');
 const g=c.assignAccess({account_id:a.id,role_id:p.role_id,scope:{kind:'unit_tree',unit_id:f.scope_unit_id},valid_to:f.valid_to});
 db.run(schema);
 db.run('INSERT INTO '+table+' VALUES(?,?,?,?,?,?,?,?)',[g.id,f.role_key,f.person_id,f.scope_unit_id,p.revision,f.valid_to,f.reason.trim(),c.at]);
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['reason:'+g.id,f.reason.trim()]);
 c.audit('lc9.owner_work.appoint',g.id);
 return {grant_id:g.id,account_id:a.id,role_key:f.role_key,policy_revision:p.revision,unit_id:f.scope_unit_id,valid_to:f.valid_to};
}
export function ownerWorkRevoke(db,f,c){
 must(isCleanLc9(db)&&exact(f,['grant_id','reason','confirmed'])&&isId(f.grant_id)&&reason(f.reason)&&f.confirmed===true,400,'Подтвердите отзыв точной рабочей роли и основание');
 const r=receipt(db,f.grant_id),g=r&&one(db,"SELECT id FROM lc81_grant WHERE id=? AND state='active'",[r.grant_id]);
 must(g,404,'Рабочее полномочие недоступно');
 db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[c.at,g.id]);
 const event=uuid();
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['reason:'+event,f.reason.trim()]);
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['lc9.owner_work.revoke_reason:'+g.id,event]);
 c.audit('lc9.owner_work.revoke',g.id);c.audit('lc9.owner_work.revoke_reason',event);
 return {id:g.id,state:'revoked'};
}
export function checkOwnerWorkRoleIntegrity(db,site,day,ownerActor){
 if(!isCleanLc9(db))return;
 for(const p of rows(db,'SELECT r.code,p.permissions_json FROM lc81_policy p JOIN business_role r ON r.id=p.role_id')){
  const permissions=JSON.parse(p.permissions_json);
  if(permissions.some(k=>protectedActions.includes(k)))must(samePolicy(codeToPreset(p.code),permissions),503,'Защищённое право вне точного штатного профиля');
 }
 const all=grants(db),recorded=exists(db)?rows(db,'SELECT * FROM '+table):[],byId=new Map(recorded.map(r=>[r.grant_id,r]));
 for(const g of all){
  const p=codeToPreset(g.code);
  if(!p)continue;
  const r=byId.get(g.id);
  must(r&&r.role_key===p.key&&r.person_id===g.person_id&&g.scope.kind==='unit_tree'&&r.unit_id===g.scope.unit_id&&r.policy_revision===g.policy_revision&&r.valid_to===g.valid_to&&reason(r.reason)&&Number.isFinite(Date.parse(r.issued_at))&&(p.key!=='director'||r.unit_id===site),503,'Нет точной записи выдачи защищённого рабочего полномочия');
  const issued=rows(db,"SELECT actor_account_id FROM lc81_audit WHERE action='lc9.owner_work.appoint' AND target_id=?",[g.id]);
  must(g.issued_by===ownerActor&&issued.length===1&&issued[0].actor_account_id===ownerActor&&one(db,'SELECT value FROM lc81_meta WHERE key=?',['reason:'+g.id])?.value===r.reason,503,'Нет подтверждённого основания выдачи защищённого полномочия');
  const revoked=one(db,'SELECT value FROM lc81_meta WHERE key=?',['lc9.owner_work.revoke_reason:'+g.id]);
  if(revoked){const event=revoked.value;must(g.state==='revoked'&&isId(event)&&reason(one(db,'SELECT value FROM lc81_meta WHERE key=?',['reason:'+event])?.value)&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.owner_work.revoke' AND actor_account_id=? AND target_id=?",[ownerActor,g.id])&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.owner_work.revoke_reason' AND actor_account_id=? AND target_id=?",[ownerActor,event]),503,'Повреждён журнал отзыва защищённого полномочия')}
  byId.delete(g.id);
 }
 must(byId.size===0,503,'Повреждена запись защищённого полномочия');
 const active=all.filter(g=>grantStatus(db,g,day,site)==='effective');
 must(active.filter(g=>g.permissions.includes('sop.approval.director')).length<=1,503,'Более одного действующего директора');
 for(const g of active.filter(g=>codeToPreset(g.code))){
  const others=active.filter(x=>x.id!==g.id&&x.person_id===g.person_id);
  must(!others.some(x=>x.permissions.some(k=>adminActions.includes(k))),503,'Рабочее полномочие совмещено с администрированием');
  if(g.permissions.some(k=>approvalActions.includes(k)))must(!others.some(x=>x.permissions.some(k=>approvalActions.includes(k))),503,'Нарушена независимость согласующих');
 }
}
