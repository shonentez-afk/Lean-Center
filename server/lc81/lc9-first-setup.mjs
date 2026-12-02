// LC9.2F: opt-in, owner-authorized setup for a NEW protected checkpoint.
// The bootstrap credential is a setup-only identity, not a working role.
// A durable marker, native directory records and the existing grants are
// committed in one transaction. No password is stored in the setup receipt.
import {createHash} from 'node:crypto';
import {one,rows,isId,uuid,foldKey,canonical,applyEvent} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {normalizeLogin,validPassword,verifyPassword,hashPassword} from './credentials.mjs';
import {passwordChangeRequired,requirePasswordChange} from './lc9-temporary-password.mjs';
import {rolePresetStatus} from './role-presets.mjs';
import {grantStatus} from './admin-commands.mjs';
import {administrativeCapabilities,canRequestAccessAtUnit} from './lc9-access-requests.mjs';
import {changeOrgLinks} from './lc9-org-links.mjs';
import {seedWorkingAudit,seedWorkingSelf,seedWorkingPractical} from './quality-commands.mjs';
import {seedWorkingSop} from './sop-evaluation-commands.mjs';
import {CORPORATE_SCALE_NAME,CORPORATE_SCALE_LEVELS} from '../../src/modules/training/domain.js';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const txt=(v,n=500)=>typeof v==='string'&&v.trim().length>0&&v.length<=n;
const date=s=>typeof s==='string'&&Number.isFinite(Date.parse(s));
const KEY='lc9.first_setup.v1',REQUIRED=['access_admin','reference_admin','unit_head'],OPTIONAL='twi_portal_head';
const schema="CREATE TABLE IF NOT EXISTS lc9_first_setup_login(account_id TEXT PRIMARY KEY REFERENCES lc81_account(id),credential_revision INTEGER NOT NULL CHECK(credential_revision>0),verified_at TEXT NOT NULL)";
const tableExists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_first_setup_login'");
export function firstSetupState(db){
 const r=one(db,'SELECT value FROM lc81_meta WHERE key=?',[KEY]);
 return r?JSON.parse(r.value):null;
}
export function firstSetupPending(db){const s=firstSetupState(db);return !!s&&s.phase!=='closed'}
const save=(db,s)=>db.run('UPDATE lc81_meta SET value=? WHERE key=?',[JSON.stringify(s),KEY]);
export function initializeFirstSetup(db,site,actor,at){
 must(!firstSetupState(db)&&isId(site)&&isId(actor)&&!one(db,'SELECT id FROM person LIMIT 1')&&!one(db,'SELECT id FROM lc81_grant LIMIT 1'),409,'Первичная настройка разрешена только на новой базе');
 db.run(schema);db.run('INSERT INTO lc81_meta VALUES(?,?)',[KEY,JSON.stringify({version:1,phase:'authorized',rev:1,site,actor,authorized_at:at})]);
}
export function setupActor(db,id,revision=undefined){
 const s=firstSetupState(db);
 if(!s||s.phase==='closed'||s.actor!==id)return null;
 const a=one(db,"SELECT * FROM lc81_account WHERE id=? AND bootstrap=1 AND state='active'",[id]);
 return a&&(revision===undefined||a.credential_revision===revision)?a:null;
}
export function setupSession(db,a){
 const s=firstSetupState(db);
 return {id:a.id,person_id:null,login:a.login,display_name:'Первичная настройка',state:'active',admin:false,credential_revision:a.credential_revision,permissions:[],workspace_actions:[],lc9_menu:[],lc9_admin:{access:false,reference:false,request:false},notifications_enabled:false,first_setup:'operator',access_stamp:'lc9-setup:'+s.rev};
}
function requireSetup(db,actor,revision){
 const s=firstSetupState(db);
 must(s&&s.phase!=='closed',403,'Первичная настройка недоступна на этой базе');
 must(setupActor(db,actor,revision),403,'Требуется авторизованный технический вход');
 return s;
}
const currentLogin=(db,id)=>one(db,'SELECT * FROM lc9_first_setup_login WHERE account_id=?',[id]);
const accountById=(db,id)=>one(db,"SELECT * FROM lc81_account WHERE id=? AND bootstrap=0 AND state='active'",[id]);
// RELEASE-5A-R1: the startup operator issues only a temporary secret.
// A genuine own-password event after issuance/reset is required in
// addition to the normal pending marker and a fresh login receipt.
// This also fails closed for an unfinished earlier LC9 candidate with
// a missing marker; no storage migration or secret is introduced.
export function setupPasswordChangeRequired(db,id,state=firstSetupState(db)){
 if(state?.phase!=='configured'||!state.roster.some(r=>r.account_id===id))return false;
 const a=accountById(db,id);
 if(!a||a.credential_revision<2||passwordChangeRequired(db,id))return true;
 const last=one(db,"SELECT action,actor_account_id FROM lc81_audit WHERE target_id=? AND action IN('account.create','lc9.first_setup.password_reset','account.password.change') ORDER BY rowid DESC LIMIT 1",[id]);
 return last?.action!=='account.password.change'||last.actor_account_id!==id;
}
const readPreset=(db,key,protectedRoles)=>rolePresetStatus(db,protectedRoles).find(p=>p.key===key&&p.status==='ready');
function roles(db,ctx){
 return [...REQUIRED,OPTIONAL].map(key=>{
  const r=readPreset(db,key,ctx.protectedRoles);return r?{key,name:r.name,id:r.role_id,revision:r.revision,permissions:r.permissions,scope:key==='unit_head'?'unit':'site'}:null;
 });
}
function normalized(db,s,ctx,f){
 must(exact(f,['request_id','expected_revision','enterprise','unit','people'])&&isId(f.request_id)&&f.expected_revision===1&&exact(f.enterprise,['code','name'])&&exact(f.unit,['code','name','kind','branch'])&&Array.isArray(f.people)&&f.people.length>=2&&f.people.length<=4,400,'Заполните предприятие, подразделение и первых ответственных');
 must(txt(f.enterprise.code,120)&&txt(f.enterprise.name)&&txt(f.unit.code,120)&&txt(f.unit.name)&&foldKey(f.enterprise.code)!==foldKey(f.unit.code)&&['Цех','Участок','Служба','Группа'].includes(f.unit.kind)&&['production','commercial','shared'].includes(f.unit.branch),422,'Укажите реальную структуру и ветку');
 const raw=one(db,'SELECT login FROM lc81_account WHERE id=?',[s.actor]),available=roles(db,ctx),people=[],seenCodes=new Set(),seenLogins=new Set(),assigned=new Map();
 for(const [i,p] of f.people.entries()){
  must(exact(p,['employee_code','display_name','login','password','roles'])&&txt(p.employee_code,120)&&txt(p.display_name)&&normalizeLogin(p.login)&&validPassword(p.password)&&Array.isArray(p.roles)&&p.roles.length>0&&p.roles.length<=4&&new Set(p.roles).size===p.roles.length,422,'Укажите табельный номер, ФИО, уникальный вход, стойкий пароль и роли');
  const login=normalizeLogin(p.login),code=foldKey(p.employee_code);
  must(login!==raw.login&&!seenLogins.has(login)&&!seenCodes.has(code),422,'Одна карточка и один вход на сотрудника; объедините совмещаемые роли');
  seenCodes.add(code);seenLogins.add(login);
  for(const key of p.roles){must(available.some(r=>r?.key===key)&&!assigned.has(key),422,'Выберите одну готовую версию каждой стартовой роли');assigned.set(key,i)}
  people.push({employee_code:p.employee_code.trim(),display_name:p.display_name.trim(),login,password:p.password,roles:[...p.roles].sort()});
 }
 must(REQUIRED.every(k=>assigned.has(k)),422,'Назначьте администратора доступа, администратора справочников и руководителя подразделения');
 must(assigned.get('access_admin')!==assigned.get('unit_head'),422,'Назначьте другого согласующего или руководителя подразделения');
 const enterprise={code:f.enterprise.code.trim(),name:f.enterprise.name.trim()},unit={code:f.unit.code.trim(),name:f.unit.name.trim(),kind:f.unit.kind,branch:f.unit.branch};
 const safe={enterprise,unit,people:people.map(({password,...p})=>p),role_versions:available.filter(r=>r&&assigned.has(r.key)).map(r=>[r.key,r.id,r.revision])};
 const digest=createHash('sha256').update(canonical(safe)).digest('hex');
 return {enterprise,unit,people,available,digest,safe};
}
function blank(db,s){
 return !one(db,'SELECT id FROM person LIMIT 1')&&!one(db,'SELECT id FROM person_assignment LIMIT 1')&&!one(db,'SELECT id FROM role_assignment LIMIT 1')&&!one(db,'SELECT id FROM lc81_grant LIMIT 1')&&!one(db,'SELECT id FROM lc81_account WHERE bootstrap=0 LIMIT 1')&&!one(db,'SELECT id FROM org_unit WHERE id<>? LIMIT 1',[s.site])&&!one(db,'SELECT id FROM operation LIMIT 1')&&!one(db,'SELECT id FROM document LIMIT 1');
}
export function previewFirstSetup(db,actor,revision,f,ctx){
 const s=requireSetup(db,actor,revision);must(s.phase==='authorized'&&blank(db,s),409,'Начальное заполнение уже выполнено');
 const p=normalized(db,s,ctx,f);
 return {...p.safe,roles:p.available.filter(Boolean),confirmation:p.digest,day:ctx.day};
}
function effectiveRole(db,r,g,ctx){
 const grant=one(db,'SELECT * FROM lc81_grant WHERE id=?',[g.grant_id]),p=grant&&readPreset(db,g.key,ctx.protectedRoles);
 if(!grant||!p||grant.account_id!==r.account_id||grant.role_id!==p.role_id||grant.policy_revision!==g.policy_revision||p.revision!==g.policy_revision)return false;
 const scope=JSON.parse(grant.scope_json);
 return scope.kind==='unit_tree'&&scope.unit_id===g.unit_id&&grantStatus(db,{...grant,scope},ctx.day,ctx.site)==='effective';
}
function rosterView(db,s,ctx){
 return (s.roster||[]).map(r=>{
  const a=accountById(db,r.account_id),p=one(db,'SELECT display_name,employee_code FROM person WHERE id=?',[r.person_id]),login=currentLogin(db,r.account_id),grants=r.grants.map(g=>({...g,effective:effectiveRole(db,r,g,ctx)}));
  const password_change_required=setupPasswordChangeRequired(db,r.account_id,s);
  return {...r,display_name:p?.display_name??null,employee_code:p?.employee_code??null,login:a?.login??null,credential_revision:a?.credential_revision??null,password_change_required,login_verified:!!a&&a.person_id===r.person_id&&!password_change_required&&login?.credential_revision===a.credential_revision,grants};
 });
}
function independent(db,s,roster,ctx){
 const people=roster.map(r=>({r,c:ctx.contextFor(r.account_id)})).filter(x=>x.c?.personId===x.r.person_id);
 const admins=people.filter(x=>x.r.grants.some(g=>g.key==='access_admin'&&g.effective)&&administrativeCapabilities(db,x.c).access);
 const heads=people.filter(x=>x.r.grants.some(g=>g.key==='unit_head'&&g.effective)&&canRequestAccessAtUnit(db,x.c,s.unit_id));
 return admins.some(a=>heads.some(h=>a.c.personId!==h.c.personId));
}
export function viewFirstSetup(db,actor,revision,ctx){
 const s=requireSetup(db,actor,revision),roster=rosterView(db,s,ctx),ind=s.phase==='configured'&&independent(db,s,roster,ctx);
 return {phase:s.phase,rev:s.rev,day:ctx.day,roles:roles(db,ctx).filter(Boolean),site:s.site,unit_id:s.unit_id??null,enterprise:s.enterprise??null,unit:s.unit??null,roster,independent:ind,can_close:!!ind&&roster.length>=2&&roster.every(r=>r.login_verified&&r.grants.every(g=>g.effective))};
}
export function configureFirstSetup(db,actor,revision,f,ctx){
 const s=requireSetup(db,actor,revision);
 must(exact(f,['plan','confirmation','confirmed'])&&f.confirmed===true&&typeof f.confirmation==='string',400,'Подтвердите проверенный план');
 const p=normalized(db,s,ctx,f.plan);
 must(p.digest===f.confirmation,409,'План изменился; повторите предварительный просмотр');
 if(s.phase==='configured'){
  must(s.request_id===f.plan.request_id&&s.digest===p.digest&&p.people.every((v,i)=>verifyPassword(v.password,accountById(db,s.roster[i].account_id)?.password_hash)),409,'Начальное заполнение уже выполнено; не создавайте дубли');
  return viewFirstSetup(db,actor,revision,ctx);
 }
 must(s.phase==='authorized'&&blank(db,s),409,'Первичная настройка требует пустую базу');
 const site=one(db,'SELECT * FROM org_unit WHERE id=? AND archived=0',[s.site]);
 must(site&&site.parent_id===null&&site.kind==='Предприятие',503,'Корень предприятия недоступен');
 let unit,roster=[];
 try{
  applyEvent(db,{id:uuid(),entity_type:'org_unit',entity_id:site.id,operation:'update',expected_revision:site.rev,payload:{...p.enterprise,kind:'Предприятие',parent_id:null},occurred_at:ctx.at});
  unit=ctx.create('org_unit',{code:p.unit.code,name:p.unit.name,kind:p.unit.kind,parent_id:site.id});
  const orgCtx={accountId:actor,site:s.site,day:ctx.day,at:ctx.at,audit:ctx.audit};
  changeOrgLinks(db,orgCtx,{command:'classify_branch',unit_id:unit,kind:p.unit.branch,effective_from:ctx.day,expected_revision:0,note:'Первичная настройка'});
  for(const v of p.people){
   const person_id=ctx.create('person',{employee_code:v.employee_code,display_name:v.display_name});
   const employment_id=ctx.create('person_assignment',{person_id,unit_id:unit,profession_id:null,position_id:null,shift_id:null,shift_code:null,valid_from:ctx.day,valid_to:null});
   changeOrgLinks(db,orgCtx,{command:'confirm_regime',employment_id,mode:'day_5_2',note:'Первичное дневное назначение'});
   const a=ctx.createAccount({person_id,login:v.login,password:v.password,generate:false}),grants=[];
   requirePasswordChange(db,a.id);
   for(const key of v.roles){
    const role=p.available.find(r=>r.key===key),unit_id=key==='unit_head'?unit:s.site;
    const g=ctx.assignAccess({account_id:a.id,role_id:role.id,scope:{kind:'unit_tree',unit_id},valid_to:null});
    grants.push({key,grant_id:g.id,role_id:role.id,policy_revision:role.revision,unit_id});
   }
   roster.push({person_id,employment_id,account_id:a.id,grants});
  }
 }catch(e){if(e instanceof PilotError)throw e;throw new PilotError(422,'Структура или первый ответственный не прошли проверку; ничего не сохранено')}
 const next={...s,phase:'configured',rev:2,unit_id:unit,enterprise:p.enterprise,unit:p.unit,roster,request_id:f.plan.request_id,digest:p.digest,configured_at:ctx.at};
 save(db,next);ctx.audit('lc9.first_setup.configure',s.site);
 const result=viewFirstSetup(db,actor,revision,ctx);
 must(result.independent&&result.roster.every(r=>r.grants.every(g=>g.effective)),422,'Первое назначение не обеспечивает независимое согласование или рабочие права');
 return result;
}
export function finishFirstSetup(db,actor,revision,f,ctx){
 const s=requireSetup(db,actor,revision);must(exact(f,['expected_revision','confirmed'])&&f.confirmed===true,400,'Подтвердите окончательное закрытие');
 must(s.phase==='configured'&&f.expected_revision===s.rev,409,'Состояние настройки изменилось');
 const v=viewFirstSetup(db,actor,revision,ctx);
 must(v.independent,422,'Назначьте другого согласующего или руководителя подразделения');
 must(v.can_close,422,'Все ответственные должны сменить временный пароль, повторно войти и подтвердить действующие полномочия');
 // A fresh start needs reference data and approved methods, not example
 // employees, training facts, qualifications, admissions or old programs.
 seedWorkingAudit(db,ctx.at);seedWorkingSelf(db,ctx.at);seedWorkingPractical(db,ctx.at);seedWorkingSop(db,ctx.at);
 must(!one(db,'SELECT id FROM rating_scale LIMIT 1')&&!one(db,'SELECT id FROM skill_category LIMIT 1'),409,'На новой базе обнаружены ранее созданные шкалы или категории');
 ctx.create('rating_scale',{name:CORPORATE_SCALE_NAME,version_no:'1',levels:CORPORATE_SCALE_LEVELS.map(([n,label])=>n+': '+label).join('\n')});
 ctx.create('skill_category',{name:'Производственные навыки'});
 save(db,{...s,phase:'closed',rev:3,closed_at:ctx.at});ctx.audit('lc9.first_setup.close',s.site);
 return {phase:'closed',rev:3};
}
export function resetFirstSetupLogin(db,actor,revision,f,ctx){
 const s=requireSetup(db,actor,revision);
 must(s.phase==='configured'&&exact(f,['account_id','expected_revision','password','confirmed'])&&f.confirmed===true&&validPassword(f.password)&&s.roster.some(r=>r.account_id===f.account_id),400,'Укажите первого ответственного и новый пароль');
 const a=accountById(db,f.account_id);must(a?.credential_revision===f.expected_revision,409,'Учётная запись изменилась');
 must(!verifyPassword(f.password,a.password_hash),422,'Новый временный пароль должен отличаться от текущего');
 db.run('UPDATE lc81_account SET password_hash=?,credential_revision=credential_revision+1 WHERE id=?',[hashPassword(f.password),a.id]);
 requirePasswordChange(db,a.id);
 db.run('DELETE FROM lc9_first_setup_login WHERE account_id=?',[a.id]);ctx.audit('lc9.first_setup.password_reset',a.id);
 return {id:a.id,credential_revision:a.credential_revision+1};
}
export function effectiveAccessAdmins(db,site,day,{durable=false}={}){
 if(!firstSetupState(db))return [];
 const all=rows(db,"SELECT g.*,a.person_id,a.credential_revision,a.state account_state,r.valid_to role_end,e.valid_to employment_end,p.permissions_json FROM lc81_grant g JOIN lc81_account a ON a.id=g.account_id JOIN role_assignment r ON r.id=g.assignment_id JOIN person_assignment e ON e.id=g.employment_id JOIN lc81_policy p ON p.role_id=g.role_id WHERE a.bootstrap=0 AND a.state='active' AND g.state='active'");
 return all.flatMap(g=>{
  const scope=JSON.parse(g.scope_json),ps=JSON.parse(g.permissions_json);
  if(scope.kind!=='unit_tree'||scope.unit_id!==site||!ps.includes('lc9.access.admin')||grantStatus(db,{...g,scope},day,site)!=='effective'||durable&&(g.valid_to!==null||g.role_end!==null||g.employment_end!==null))return [];
  const login=currentLogin(db,g.account_id);
  return [{id:g.id,account_id:g.account_id,person_id:g.person_id,verified:login?.credential_revision===g.credential_revision&&login.verified_at>=g.issued_at}];
 });
}
export function needsSetupLoginReceipt(db,id,revision,ctx){
 const s=firstSetupState(db);if(!s)return false;
 if(passwordChangeRequired(db,id))return false;
 if(s.phase==='configured'&&(!s.roster.some(r=>r.account_id===id)||setupPasswordChangeRequired(db,id,s)))return false;
 if(s.phase==='authorized')return false;
 if(s.phase==='closed'&&!effectiveAccessAdmins(db,ctx.site,ctx.day).some(g=>g.account_id===id&&!g.verified))return false;
 const old=currentLogin(db,id);
 return s.phase==='closed'||old?.credential_revision!==revision;
}
export function confirmSetupLogin(db,id,revision,ctx){
 const a=accountById(db,id);
 if(!a||a.credential_revision!==revision||!needsSetupLoginReceipt(db,id,revision,ctx))return;
 db.run('INSERT INTO lc9_first_setup_login VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET credential_revision=excluded.credential_revision,verified_at=excluded.verified_at',[id,revision,ctx.at]);
 ctx.audit('lc9.first_setup.login_verified',id);
}
export function protectLastAccessAdmin(before,after,site,day){
 if(firstSetupState(before)?.phase!=='closed')return;
 const prev=effectiveAccessAdmins(before,site,day,{durable:true}),next=effectiveAccessAdmins(after,site,day,{durable:true});
 if(prev.length)must(next.length,409,'Сначала назначьте и проверьте замену последнего администратора доступа');
 const verified=new Set(prev.filter(g=>g.verified).map(g=>g.account_id));
 if(verified.size&&!next.some(g=>verified.has(g.account_id)))must(next.some(g=>g.verified),409,'Сначала проверьте вход нового администратора доступа');
}
export function ownerAccessAppointment(db,f,ctx){
 const s=firstSetupState(db);must(s?.phase==='closed',403,'Операторское восстановление доступно только после закрытия мастера');
 must(exact(f,['mode','person_id','login','password','reason','confirmed'])&&['appoint','recover'].includes(f.mode)&&isId(f.person_id)&&txt(f.reason)&&f.confirmed===true,400,'Подтвердите конкретного преемника и основание');
 const active=effectiveAccessAdmins(db,ctx.site,ctx.day);
 if(f.mode==='recover')must(!active.length,409,'Действующий административный доступ есть; используйте назначение преемника');
 const person=one(db,'SELECT id FROM person WHERE id=? AND archived=0',[f.person_id]),emp=person&&rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[f.person_id,ctx.day,ctx.day]);
 must(emp?.length===1&&emp[0].valid_to===null,422,'Выберите действующего сотрудника с бессрочным назначением');
 const role=readPreset(db,'access_admin',ctx.protectedRoles);must(role,409,'Требуется готовая версия администратора доступа');
 let a=one(db,'SELECT * FROM lc81_account WHERE person_id=?',[f.person_id]);
 if(a){must(a.bootstrap===0&&a.state==='active'&&f.login===null&&f.password===null,422,'Существующий вход не заменяется; выберите действующую учётную запись')}
 else{must(normalizeLogin(f.login)&&validPassword(f.password),422,'Для сотрудника без входа укажите новый логин и пароль');a={id:ctx.createAccount({person_id:f.person_id,login:f.login,password:f.password,generate:false}).id}}
 const already=active.find(g=>g.account_id===a.id);must(!already,409,'У сотрудника уже есть действующее административное полномочие');
 const g=ctx.assignAccess({account_id:a.id,role_id:role.role_id,scope:{kind:'unit_tree',unit_id:ctx.site},valid_to:null});
 db.run('INSERT INTO lc81_meta VALUES(?,?)',['reason:'+g.id,f.reason.trim()]);ctx.audit('lc9.first_setup.owner.'+f.mode,g.id);
 return {account_id:a.id,grant_id:g.id,verification_required:true};
}
export function ownerAccessRevoke(db,f,ctx){
 must(firstSetupState(db)?.phase==='closed'&&exact(f,['grant_id','reason','confirmed'])&&isId(f.grant_id)&&txt(f.reason)&&f.confirmed===true,400,'Подтвердите отзыв и основание');
 const live=effectiveAccessAdmins(db,ctx.site,ctx.day),old=live.find(g=>g.id===f.grant_id);
 must(old,404,'Действующее административное полномочие недоступно');
 must(effectiveAccessAdmins(db,ctx.site,ctx.day,{durable:true}).some(g=>g.account_id!==old.account_id&&g.verified),409,'Сначала назначьте другого администратора и проверьте его вход');
 db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[ctx.at,old.id]);
 const event=uuid();db.run('INSERT INTO lc81_meta VALUES(?,?)',['reason:'+event,f.reason.trim()]);ctx.audit('lc9.first_setup.owner.revoke',old.id);ctx.audit('lc9.first_setup.owner.revoke_reason',event);
 return {id:old.id};
}
export function checkFirstSetupIntegrity(db){
 const s=firstSetupState(db);if(!s){must(!tableExists(db),503,'Повреждён маркер первичной настройки');return}
 must(s.version===1&&tableExists(db)&&isId(s.site)&&isId(s.actor)&&date(s.authorized_at)&&['authorized','configured','closed'].includes(s.phase)&&s.rev===({authorized:1,configured:2,closed:3})[s.phase]&&!!one(db,'SELECT id FROM lc81_account WHERE id=? AND bootstrap=1',[s.actor])&&!!one(db,'SELECT id FROM org_unit WHERE id=?',[s.site]),503,'Повреждён маркер первичной настройки');
 if(s.phase==='authorized'){must(blank(db,s)&&!one(db,'SELECT account_id FROM lc9_first_setup_login LIMIT 1'),503,'Незавершённое начальное заполнение');return}
 must(isId(s.request_id)&&/^[a-f0-9]{64}$/.test(s.digest)&&date(s.configured_at)&&isId(s.unit_id)&&s.unit_id!==s.site&&!!one(db,'SELECT id FROM org_unit WHERE id=?',[s.unit_id])&&Array.isArray(s.roster)&&s.roster.length>=2&&s.roster.length<=4&&(s.phase==='closed'?date(s.closed_at):s.closed_at===undefined),503,'Повреждена запись первых ответственных');
 const keys=[],ids=new Set(),people=new Set();
 for(const r of s.roster){
  const a=one(db,'SELECT person_id FROM lc81_account WHERE id=? AND bootstrap=0',[r.account_id]),e=one(db,'SELECT person_id FROM person_assignment WHERE id=?',[r.employment_id]);
  must(a?.person_id===r.person_id&&e?.person_id===r.person_id&&!ids.has(r.account_id)&&!people.has(r.person_id)&&Array.isArray(r.grants)&&r.grants.length,503,'Повреждена карточка первого ответственного');
  ids.add(r.account_id);people.add(r.person_id);
  for(const g of r.grants){
   const stored=one(db,'SELECT account_id,role_id,policy_revision,scope_json FROM lc81_grant WHERE id=?',[g.grant_id]);
   must([...REQUIRED,OPTIONAL].includes(g.key)&&!keys.includes(g.key)&&stored?.account_id===r.account_id&&stored.role_id===g.role_id&&stored.policy_revision===g.policy_revision&&JSON.parse(stored.scope_json).unit_id===g.unit_id&&g.unit_id===(g.key==='unit_head'?s.unit_id:s.site),503,'Повреждена история первого назначения');
   keys.push(g.key);
  }
 }
 must(REQUIRED.every(k=>keys.includes(k))&&s.roster.find(r=>r.grants.some(g=>g.key==='access_admin'))?.person_id!==s.roster.find(r=>r.grants.some(g=>g.key==='unit_head'))?.person_id,503,'Нет независимого первого согласования');
 for(const r of rows(db,'SELECT * FROM lc9_first_setup_login'))must(Number.isSafeInteger(r.credential_revision)&&r.credential_revision>0&&date(r.verified_at)&&!!one(db,'SELECT id FROM lc81_account WHERE id=? AND bootstrap=0 AND credential_revision>=?',[r.account_id,r.credential_revision]),503,'Повреждена проверка входа');
}
