// LC9.1D: an explicit, limited opt-in for already-issued directory-read
// grants. All pre-existing grants default to their original employment
// binding. No role, policy, scope, validity period or grant is created here.
import {one,rows,isId} from '../../src/core/primitives.js';
import {randomUUID} from 'node:crypto';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const table='lc9_independent_grant';
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]);
const safe=new Set(['org.read','equipment.read','workplace.read','operation.read','profession.read','position.read','shift.read','person.read_basic','person.read_directory','person.read_card','employment.read','employment.detail']);
const schema="CREATE TABLE IF NOT EXISTS lc9_independent_grant(id TEXT PRIMARY KEY,grant_id TEXT NOT NULL UNIQUE REFERENCES lc81_grant(id),policy_revision INTEGER NOT NULL,employment_id TEXT NOT NULL REFERENCES person_assignment(id),scope_json TEXT NOT NULL CHECK(json_valid(scope_json)),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL)";
export function bindingRecord(db,id){return exists(db)?one(db,'SELECT * FROM lc9_independent_grant WHERE grant_id=?',[id]):null}
const same=(g,b)=>g.policy_revision===b.policy_revision&&g.employment_id===b.employment_id&&JSON.stringify(g.scope)===b.scope_json;
function root(db,id){
 const seen=new Set();while(isId(id)&&!seen.has(id)){seen.add(id);const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(r.parent_id===null)return r.id;id=r.parent_id}return null;
}
export function eligibleIndependent(db,g,site,protectedRoles=[]){
 if(!g||protectedRoles.includes(g.role_id)||!exact(g.scope,['kind','unit_id'])||g.scope.kind!=='unit_tree'||root(db,g.scope.unit_id)!==site||!date(g.valid_to))return false;
 const policy=one(db,'SELECT revision,permissions_json FROM lc81_policy WHERE role_id=?',[g.role_id]);
 if(!policy||policy.revision!==g.policy_revision)return false;
 const permissions=JSON.parse(policy.permissions_json);
 return Array.isArray(permissions)&&permissions.length>0&&permissions.every(p=>safe.has(p));
}
// The current employee must still have a unique live assignment inside the
// same enterprise. Original role and grant period are checked by grantStatus.
export function isIndependent(db,g,site,currentEmployment){
 const b=bindingRecord(db,g.id);
 if(!b||!same(g,b)||!currentEmployment||root(db,currentEmployment.unit_id)!==site)return false;
 return eligibleIndependent(db,g,site);
}
export function confirmIndependent(db,a,f){
 must(exact(f,['grant_id','expected_policy_revision','expected_employment_id','reason','confirmed'])&&isId(f.grant_id)&&Number.isSafeInteger(f.expected_policy_revision)&&isId(f.expected_employment_id)&&f.confirmed===true&&typeof f.reason==='string'&&f.reason.trim().length>0&&f.reason.length<=500,400,'Укажите доступ, основание и подтверждение');
 const raw=one(db,'SELECT * FROM lc81_grant WHERE id=?',[f.grant_id]),g=raw&&{...raw,scope:JSON.parse(raw.scope_json)};
 must(g&&a.status(g)==='effective',422,'Доступ не действует');
 must(g.policy_revision===f.expected_policy_revision&&g.employment_id===f.expected_employment_id,409,'Доступ изменился');
 must(!bindingRecord(db,g.id),409,'Независимая привязка уже подтверждена');
 must(eligibleIndependent(db,g,a.site,a.protectedRoles),422,'Независимый доступ пока разрешён только для срочных областных прав чтения справочников без подписей, изменения данных и финансовых полномочий');
 const id=randomUUID();db.run(schema);
 db.run('INSERT INTO lc9_independent_grant VALUES(?,?,?,?,?,?,?,?)',[id,g.id,g.policy_revision,g.employment_id,JSON.stringify(g.scope),a.accountId,a.at,f.reason.trim()]);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['reason:'+id,f.reason.trim()]);
 a.audit('lc9.grant.independent.confirm',id);return {id:g.id,binding:'independent'};
}
export function grantBindingView(db,g,site,protectedRoles,status){
 const b=bindingRecord(db,g.id);
 return {binding:b?'independent':'employment',binding_reason:b?.note??null,can_confirm_independent:!b&&status==='effective'&&eligibleIndependent(db,g,site,protectedRoles)};
}
export function checkGrantBindingIntegrity(db,protectedRoles){
 if(!exists(db))return;
 for(const b of rows(db,'SELECT * FROM lc9_independent_grant')){
  const raw=one(db,'SELECT * FROM lc81_grant WHERE id=?',[b.grant_id]),g=raw&&{...raw,scope:JSON.parse(raw.scope_json)};
  // Policy updates/revocations are legitimate history, not corruption. A
  // new policy must not reactivate this binding on a replacement grant.
  must(g&&!protectedRoles.includes(g.role_id)&&same(g,b)&&g.scope?.kind==='unit_tree'&&date(g.valid_to)&&typeof b.note==='string'&&b.note.trim().length>0,503,'Повреждена независимая привязка доступа');
 }
}
