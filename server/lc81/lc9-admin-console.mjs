// LC9.2C administrative console: narrowly scoped identity maintenance.
// No work records, secret hashes, session tokens or AI payloads are returned.
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {grantStatus,resetAccountPassword,renameAccount} from './admin-commands.mjs';
import {safePersonalPreset,administrativeCapabilities,isRequestedWorkingGrant,isRequestedNativePersonalGrant} from './lc9-access-requests.mjs';
import {shiftRoleCode,shiftBasisRecord} from './lc9-shift-grants.mjs';
import {DASHBOARD_ROUTES} from './lc9-navigation.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const reason=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const table='lc9_admin_event',aiTable='lc9_ai_setting';
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const eventSchema="CREATE TABLE IF NOT EXISTS lc9_admin_event(id TEXT PRIMARY KEY,actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),person_id TEXT REFERENCES person(id),account_id TEXT REFERENCES lc81_account(id),unit_id TEXT REFERENCES org_unit(id),action TEXT NOT NULL,before_json TEXT NOT NULL CHECK(json_valid(before_json)),after_json TEXT NOT NULL CHECK(json_valid(after_json)),note TEXT NOT NULL,changed_at TEXT NOT NULL)";
const aiSchema="CREATE TABLE IF NOT EXISTS lc9_ai_setting(channel TEXT PRIMARY KEY CHECK(channel IN('center','editor')),rev INTEGER NOT NULL CHECK(rev>0),enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL)";
const allowedRead=new Set(['org.read','equipment.read','workplace.read','operation.read','profession.read','position.read','shift.read','person.read_basic','person.read_directory','person.read_card','employment.read','employment.detail','training.read','training.detail','training.read_sop','calendar.read','calendar.detail','plan.read','task.read','task.detail','assessment.read','assessment.detail','development.read','development.detail']);
const events=['account.create','account.block','account.unblock','account.sessions.end','account.password.reset','account.login.change','grant.revoke','integration.ai.center','integration.ai.editor','integration.email.policy','integration.email.retry','menu.publish','dashboard.assign'];
const root=(db,id)=>{const seen=new Set();while(isId(id)&&!seen.has(id)){seen.add(id);const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(r.parent_id===null)return r.id;id=r.parent_id}return null};
const activeEmployment=(db,person,d)=>{const es=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,d,d]);return es.length===1?es[0]:null};
function siteEmployment(db,c,person){
 const current=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,c.day,c.day]);
 if(current.length>1)return null;
 const e=current[0];if(e)return root(db,e.unit_id)===c.site?e:null;
 // Former employees remain visible for session termination; ambiguity never
 // authorizes an identity change. Do not select another enterprise.
 const history=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? ORDER BY valid_from DESC,id',[person,c.day]);
 return history.length&&history.every(x=>root(db,x.unit_id)===c.site)?history[0]:null;
}
export function requireConsole(db,c){must(administrativeCapabilities(db,c).access,403,'Требуются полномочия администратора доступа');return c}
function safeRole(db,c,id){
 if(c.protectedRoles.includes(id))return false;
 const p=one(db,'SELECT permissions_json FROM lc81_policy WHERE role_id=?',[id]);
 if(!p)return false;
 const permissions=JSON.parse(p.permissions_json);return Array.isArray(permissions)&&(permissions.every(k=>allowedRead.has(k))||safePersonalPreset(db,id,permissions));
}
function safeAccount(db,c,a){
 if(!a||a.bootstrap||a.id===c.accountId||a.person_id===c.personId||!siteEmployment(db,c,a.person_id))return false;
 if(c.bootstrap)return true;
 // Check even future grants and assignments, and historical privileged grants:
 // credential reset is an impersonation capability, not merely a read action.
 return rows(db,'SELECT role_id FROM lc81_grant WHERE account_id=?',[a.id]).every(g=>safeRole(db,c,g.role_id))&&rows(db,'SELECT role_id FROM role_assignment WHERE person_id=? AND (valid_to IS NULL OR valid_to>=?)',[a.person_id,c.day]).every(r=>safeRole(db,c,r.role_id));
}
export function canCreateConsoleLogin(db,c,person){
 const e=activeEmployment(db,person,c.day);
 return person!==c.personId&&activePerson(db,person)&&!!e&&root(db,e.unit_id)===c.site&&!one(db,'SELECT id FROM lc81_account WHERE person_id=?',[person])&&rows(db,'SELECT role_id FROM role_assignment WHERE person_id=? AND (valid_to IS NULL OR valid_to>=?)',[person,c.day]).every(r=>c.bootstrap||safeRole(db,c,r.role_id));
}
function activePerson(db,id){return !!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id])}
const publicAccount=a=>a?{id:a.id,login:a.login,state:a.state,credential_revision:a.credential_revision}:null;
function event(db,c,action,{person=null,account=null,unit=null,before={},after={},note}){
 must(events.includes(action)&&reason(note),422,'Укажите основание административного действия');
 const id=uuid();db.run(eventSchema);
 db.run('INSERT INTO '+table+' VALUES(?,?,?,?,?,?,?,?,?,?)',[id,c.accountId,person,account,unit,action,JSON.stringify(before),JSON.stringify(after),note.trim(),c.at]);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['reason:'+id,note.trim()]);
 c.audit('lc9.console.'+action,id);return id;
}
function grantView(db,c,g){
 const s=JSON.parse(g.scope_json),status=grantStatus(db,{...g,scope:s},c.day,c.site);
 const a=one(db,'SELECT * FROM lc81_account WHERE id=?',[g.account_id]),p=a&&one(db,'SELECT display_name,employee_code FROM person WHERE id=?',[a.person_id]);
 return {id:g.id,account_id:g.account_id,person_id:a?.person_id??null,person_name:p?.display_name??'Архивная карточка',employee_code:p?.employee_code??null,role_id:g.role_id,role:one(db,'SELECT name FROM business_role WHERE id=?',[g.role_id])?.name??'Архивная роль',scope:s,unit:s.unit_id?one(db,'SELECT name FROM org_unit WHERE id=?',[s.unit_id])?.name??null:null,shift:s.shift_id?one(db,'SELECT name FROM work_shift WHERE id=?',[s.shift_id])?.name??null:null,shift_basis:shiftBasisRecord(db,g.id)?.kind??null,valid_from:g.valid_from,valid_to:g.valid_to,policy_revision:g.policy_revision,state:g.state,status,can_revoke:g.state==='active'&&(safeAccount(db,c,a)&&(c.bootstrap||safeRole(db,c,g.role_id))||(s.kind==='shift'&&shiftRoleCode(db,g.role_id)||isRequestedWorkingGrant(db,g,a?.person_id)||isRequestedNativePersonalGrant(db,g,a?.person_id,c.protectedRoles))&&!!a&&a.bootstrap===0&&a.id!==c.accountId&&a.person_id!==c.personId&&!!siteEmployment(db,c,a.person_id))};
}
export function consoleView(db,c){
 requireConsole(db,c);
 const accounts=rows(db,'SELECT id,display_name,employee_code,archived FROM person ORDER BY display_name,id').flatMap(p=>{
  const e=siteEmployment(db,c,p.id);
  if(!e)return [];
  const a=one(db,'SELECT * FROM lc81_account WHERE person_id=? AND bootstrap=0',[p.id]);
  if(p.archived&&!a)return [];
  const current=activeEmployment(db,p.id,c.day),unit=one(db,'SELECT name FROM org_unit WHERE id=?',[e.unit_id]),shift=e.shift_id&&one(db,'SELECT name FROM work_shift WHERE id=?',[e.shift_id]);
  const regime=exists(db,'lc9_work_regime')?one(db,'SELECT mode FROM lc9_work_regime WHERE employment_id=?',[e.id])?.mode:null;
  return [{person_id:p.id,display_name:p.display_name,employee_code:p.employee_code,unit_id:e.unit_id,unit:unit?.name??null,shift:shift?.name??e.shift_code??null,regime:regime??'unconfirmed',employment_active:!!current&&!p.archived,account:publicAccount(a),can_manage:safeAccount(db,c,a),can_manage_dashboard:!!a&&a.state==='active'&&a.id!==c.accountId&&a.person_id!==c.personId&&!!current&&!p.archived,can_create:!a&&canCreateConsoleLogin(db,c,p.id)}];
 });
 const ids=new Set(accounts.map(x=>x.account?.id).filter(Boolean));
 const grants=rows(db,'SELECT * FROM lc81_grant ORDER BY issued_at DESC,id').filter(g=>ids.has(g.account_id)).map(g=>grantView(db,c,g));
 const pending=exists(db,'lc9_access_request')?one(db,"SELECT count(*) n FROM lc9_access_request WHERE state='pending'").n:0;
 const soon=new Date(Date.parse(c.day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
 return {day:c.day,site:one(db,'SELECT id,name,code FROM org_unit WHERE id=?',[c.site]),accounts,grants,pending,expiring:grants.filter(g=>g.status==='effective'&&g.valid_to&&g.valid_to<=soon).length,protected_roles:c.protectedRoles};
}
const dashboardKey=id=>'lc9.dashboard.presentation:'+id;
export function dashboardSettings(db,id){
 const raw=one(db,'SELECT value FROM lc81_meta WHERE key=?',[dashboardKey(id)])?.value;
 if(!raw)return {rev:0,grants:{}};
 let data;try{data=JSON.parse(raw)}catch{throw new PilotError(503,'Повреждена настройка кабинета')}
 must(exact(data,['rev','grants'])&&Number.isSafeInteger(data.rev)&&data.rev>0&&data.grants&&typeof data.grants==='object'&&!Array.isArray(data.grants)&&Object.entries(data.grants).every(([k,v])=>DASHBOARD_ROUTES.includes(k)&&isId(v)),503,'Повреждена настройка кабинета');
 return data;
}
// Presentation only, within the already authorized administrative console.
// Unlike a grant/credential change, this can neither issue rights nor sign work.
export function assignDashboard(db,c,f,contextFor){
 requireConsole(db,c);
 must(exact(f,['person_id','route','grant_id','expected_revision','note','confirmed'])&&isId(f.person_id)&&DASHBOARD_ROUTES.includes(f.route)&&(f.grant_id===null||isId(f.grant_id))&&Number.isSafeInteger(f.expected_revision)&&reason(f.note)&&f.confirmed===true,400,'Укажите сотрудника, кабинет и основание');
 const target=consoleView(db,c).accounts.find(x=>x.person_id===f.person_id);
 must(target?.can_manage_dashboard&&target.account,403,'Настройка кабинета недоступна');
 const old=dashboardSettings(db,target.account.id);must(old.rev===f.expected_revision,409,'Настройка кабинета изменилась');
 const nav=contextFor(target.account.id);
 must(nav&&(!f.grant_id||nav.contexts.some(x=>x.grant_id===f.grant_id&&x.actions.includes(f.route))),422,'Кабинет должен соответствовать действующему назначенному полномочию сотрудника');
 const grants={...old.grants};
 if(f.grant_id)grants[f.route]=f.grant_id;else delete grants[f.route];
 const next={rev:old.rev+1,grants};
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',[dashboardKey(target.account.id),JSON.stringify(next)]);
 event(db,c,'dashboard.assign',{person:target.person_id,account:target.account.id,unit:target.unit_id,before:old,after:next,note:f.note});return next;
}
export function changeConsoleAccount(db,c,f,createAccount){
 requireConsole(db,c);
 must(f&&typeof f==='object'&&reason(f.note)&&f.confirmed===true,400,'Подтвердите действие и основание');
 if(f.command==='create'){
  must(exact(f,['command','person_id','login','note','confirmed'])&&isId(f.person_id)&&typeof f.login==='string',400,'Неверные поля входа');
  must(canCreateConsoleLogin(db,c,f.person_id),403,'Создание входа недоступно для этого сотрудника');
  const p=activeEmployment(db,f.person_id,c.day);
  const r=createAccount({person_id:f.person_id,login:f.login,password:null,generate:true}),a=one(db,'SELECT * FROM lc81_account WHERE id=?',[r.id]);
  event(db,c,'account.create',{person:f.person_id,account:r.id,unit:p.unit_id,after:publicAccount(a),note:f.note});return r;
 }
 const keys=['command','account_id','expected_revision','note','confirmed'],rename=f.command==='rename';
 must(exact(f,rename?[...keys,'login']:keys)&&isId(f.account_id)&&Number.isSafeInteger(f.expected_revision)&&['block','unblock','end_sessions','reset_password','rename'].includes(f.command),400,'Неверное административное действие');
 const a=one(db,'SELECT * FROM lc81_account WHERE id=?',[f.account_id]);
 must(safeAccount(db,c,a),403,'Учётная запись защищена или вне области администрирования');
 must(a.credential_revision===f.expected_revision,409,'Учётная запись изменилась');
 const before=publicAccount(a),e=siteEmployment(db,c,a.person_id);let result;
 if(f.command==='reset_password')result=resetAccountPassword(db,{id:a.id,expected_revision:a.credential_revision,password:null,generate:true},c.audit);
 else if(rename)result=renameAccount(db,{id:a.id,expected_revision:a.credential_revision,login:f.login},c.audit);
 else{
  const state=f.command==='block'?'blocked':f.command==='unblock'?'active':a.state;
  if(f.command==='block'||f.command==='unblock')must(state!==a.state,409,'Состояние уже изменено');
  if(f.command==='unblock')must(activePerson(db,a.person_id)&&!!activeEmployment(db,a.person_id,c.day),422,'Нет действующего кадрового назначения');
  db.run('UPDATE lc81_account SET state=?,credential_revision=credential_revision+1 WHERE id=?',[state,a.id]);
  result={id:a.id,state,credential_revision:a.credential_revision+1};
 }
 const action={block:'account.block',unblock:'account.unblock',end_sessions:'account.sessions.end',reset_password:'account.password.reset',rename:'account.login.change'}[f.command];
 event(db,c,action,{person:a.person_id,account:a.id,unit:e.unit_id,before,after:publicAccount(one(db,'SELECT * FROM lc81_account WHERE id=?',[a.id])),note:f.note});
 return result;
}
export function revokeConsoleGrant(db,c,f){
 requireConsole(db,c);
 must(exact(f,['grant_id','expected_policy_revision','note','confirmed'])&&isId(f.grant_id)&&Number.isSafeInteger(f.expected_policy_revision)&&reason(f.note)&&f.confirmed===true,400,'Подтвердите отзыв и основание');
 const g=one(db,'SELECT * FROM lc81_grant WHERE id=?',[f.grant_id]);
 must(g,404,'Доступ недоступен');const v=grantView(db,c,g);
 must(v.can_revoke,403,'Доступ защищён или вне области администрирования');
 must(g.policy_revision===f.expected_policy_revision&&g.state==='active',409,'Доступ изменился');
 const before={state:g.state,status:v.status,role_id:g.role_id,scope:v.scope,valid_to:g.valid_to,policy_revision:g.policy_revision};
 db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[c.at,g.id]);
 event(db,c,'grant.revoke',{person:v.person_id,account:g.account_id,unit:siteEmployment(db,c,v.person_id)?.unit_id??null,before,after:{...before,state:'revoked',status:'revoked'},note:f.note});return {id:g.id,state:'revoked'};
}
export function aiSettings(db){
 return Object.fromEntries(['center','editor'].map(channel=>{const r=exists(db,aiTable)?one(db,'SELECT rev,enabled FROM '+aiTable+' WHERE channel=?',[channel]):null;return [channel,{rev:r?.rev??0,enabled:r?!!r.enabled:true}]}));
}
export function changeAiSetting(db,c,f,infrastructure){
 requireConsole(db,c);
 must(exact(f,['channel','expected_revision','enabled','note','confirmed'])&&['center','editor'].includes(f.channel)&&Number.isSafeInteger(f.expected_revision)&&typeof f.enabled==='boolean'&&reason(f.note)&&f.confirmed===true,400,'Подтвердите переключатель и основание');
 const old=aiSettings(db)[f.channel];
 must(old.rev===f.expected_revision,409,'Настройка изменилась');
 must(!f.enabled||infrastructure[f.channel]===true,422,'ИИ запрещён настройкой размещения');
 must(old.enabled!==f.enabled,422,'Настройка не изменилась');
 const next={rev:old.rev+1,enabled:f.enabled};db.run(aiSchema);
 db.run('INSERT INTO '+aiTable+' VALUES(?,?,?,?,?) ON CONFLICT(channel) DO UPDATE SET rev=excluded.rev,enabled=excluded.enabled,actor_account_id=excluded.actor_account_id,changed_at=excluded.changed_at',[f.channel,next.rev,Number(next.enabled),c.accountId,c.at]);
 event(db,c,'integration.ai.'+f.channel,{before:old,after:next,note:f.note});return next;
}
export function recordIntegrationChange(db,c,action,before,after,note,person=null){requireConsole(db,c);return event(db,c,action,{person,unit:person?siteEmployment(db,c,person)?.unit_id??null:null,before,after,note})}
export function consoleJournal(db,c){
 requireConsole(db,c);
 // Only a fixed administrative action set; never expose arbitrary audit
 // targets, business record contents, mail bodies or assistant requests.
 const structured=exists(db,table)?rows(db,'SELECT * FROM '+table+' ORDER BY changed_at DESC,id DESC LIMIT 1000').map(r=>({id:r.id,actor_account_id:r.actor_account_id,person_id:r.person_id,unit_id:r.unit_id,action:r.action,before:JSON.parse(r.before_json),after:JSON.parse(r.after_json),note:r.note,changed_at:r.changed_at})):[];
 const legacy=rows(db,"SELECT a.id,a.actor_account_id,a.action,a.target_id,a.occurred_at,m.value note FROM lc81_audit a LEFT JOIN lc81_meta m ON m.key='reason:'||a.target_id WHERE a.action LIKE 'lc9.access.request%' OR a.action LIKE 'lc9.first_setup.%' OR a.action LIKE 'lc9.template.%' OR a.action IN('notification.email.policy','notification.email.contact','notification.policy','notification.push.policy') ORDER BY a.occurred_at DESC,a.id DESC LIMIT 1000").map(r=>({id:r.id,actor_account_id:r.actor_account_id,person_id:null,unit_id:null,action:r.action,before:null,after:r.action.startsWith('lc9.first_setup.')?{target_id:r.target_id}:null,note:r.note,changed_at:r.occurred_at}));
 return [...structured,...legacy].sort((a,b)=>b.changed_at.localeCompare(a.changed_at)||b.id.localeCompare(a.id)).slice(0,1000).map(r=>({...r,actor:one(db,'SELECT login FROM lc81_account WHERE id=?',[r.actor_account_id])?.login??'—',person:r.person_id?one(db,'SELECT display_name FROM person WHERE id=?',[r.person_id])?.display_name??null:null,unit:r.unit_id?one(db,'SELECT name FROM org_unit WHERE id=?',[r.unit_id])?.name??null:null}));
}
export function checkConsoleIntegrity(db){
 if(exists(db,aiTable))for(const r of rows(db,'SELECT * FROM '+aiTable))must(['center','editor'].includes(r.channel)&&Number.isSafeInteger(r.rev)&&r.rev>0&&[0,1].includes(r.enabled),503,'Повреждена настройка ИИ');
 if(exists(db,table))for(const r of rows(db,'SELECT * FROM '+table))must(events.includes(r.action)&&reason(r.note)&&typeof r.changed_at==='string'&&Number.isFinite(Date.parse(r.changed_at)),503,'Повреждено административное событие');
}
