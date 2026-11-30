// LC8.2 E1: durable transport outbox over the existing authorized inbox.
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {pushNoticeWatermarks,pushNoticeCandidates} from './notifications.mjs';
import {notificationPreferences,backgroundEnabled,notificationReminderPolicy} from './notification-background.mjs';
import {emailNoticeRule,emailNoticeInfo,EMAIL_TIMING_RULES,RECOMMENDED_REMINDER_DAYS} from './email-notice-policy.mjs';
import {deliverySeconds} from './web-push.mjs';
import {normalizeEmail,recipientAllowed,publicEmailProfiles} from './email-transport.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const P='lc829_email_policy',C='lc829_email_contact',F='lc829_email_preference',J='lc829_email_job';
const previousCategories=['approval','familiarization','training','sop_review','audit','task','credential','admission','information'];
const categories=[...previousCategories,'remarks'];
const states=['pending','retry','sending','accepted','cancelled','expired','failed','uncertain'];
const codes=['smtp_accepted','smtp_temporary','smtp_permanent','smtp_connection','smtp_unconfirmed','tls_required','auth_unavailable','access_changed','stale','ttl','policy_changed','interrupted','attempt_limit','window_wait'];
const MAX_AGE=7*86400000,BATCH=24;
const blank=()=>Object.fromEntries(categories.map(k=>[k,false]));
const bools=o=>(exact(o,categories)||exact(o,previousCategories))&&Object.values(o).every(v=>typeof v==='boolean');
const normalized=o=>({...blank(),...o});
const instant=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const plus=(at,ms)=>new Date(Date.parse(at)+ms).toISOString();
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const schema=[
 "CREATE TABLE IF NOT EXISTS "+P+"(id INTEGER PRIMARY KEY CHECK(id=1),rev INTEGER NOT NULL CHECK(rev>0),enabled INTEGER NOT NULL CHECK(enabled IN(0,1)),profile_id TEXT,binding TEXT,categories_json TEXT NOT NULL CHECK(json_valid(categories_json)),max_attempts INTEGER NOT NULL CHECK(max_attempts BETWEEN 1 AND 4),original_after INTEGER NOT NULL,background_after INTEGER NOT NULL,domain_after INTEGER NOT NULL,updated_at TEXT NOT NULL,updated_by TEXT NOT NULL REFERENCES lc81_account(id),include_title INTEGER NOT NULL DEFAULT 0 CHECK(include_title IN(0,1)));",
 "CREATE TABLE IF NOT EXISTS "+C+"(person_id TEXT PRIMARY KEY REFERENCES person(id),rev INTEGER NOT NULL CHECK(rev>0),employment_id TEXT NOT NULL REFERENCES person_assignment(id),address TEXT COLLATE NOCASE UNIQUE,test_allowed INTEGER NOT NULL CHECK(test_allowed IN(0,1)),updated_by TEXT NOT NULL REFERENCES lc81_account(id),updated_at TEXT NOT NULL);",
 "CREATE TABLE IF NOT EXISTS "+F+"(account_id TEXT PRIMARY KEY REFERENCES lc81_account(id),rev INTEGER NOT NULL CHECK(rev>0),person_id TEXT NOT NULL REFERENCES person(id),employment_id TEXT NOT NULL REFERENCES person_assignment(id),contact_rev INTEGER NOT NULL,credential_revision INTEGER NOT NULL,categories_json TEXT NOT NULL CHECK(json_valid(categories_json)),original_after INTEGER NOT NULL,background_after INTEGER NOT NULL,domain_after INTEGER NOT NULL,updated_at TEXT NOT NULL);",
 "CREATE TABLE IF NOT EXISTS "+J+"(id TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES lc81_account(id),person_id TEXT NOT NULL REFERENCES person(id),employment_id TEXT NOT NULL REFERENCES person_assignment(id),contact_rev INTEGER NOT NULL,credential_revision INTEGER NOT NULL,policy_rev INTEGER NOT NULL,binding TEXT NOT NULL,notice_id TEXT,kind TEXT NOT NULL CHECK(kind IN('notice','test')),category TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL,next_attempt_at TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('pending','retry','sending','accepted','cancelled','expired','failed','uncertain')),attempts INTEGER NOT NULL CHECK(attempts BETWEEN 0 AND 4),claim_id TEXT,finished_at TEXT,last_code TEXT,CHECK((kind='test')=(notice_id IS NULL)),CHECK((state='sending')=(claim_id IS NOT NULL)),CHECK((state IN('accepted','cancelled','expired','failed','uncertain'))=(finished_at IS NOT NULL)));",
 "CREATE UNIQUE INDEX IF NOT EXISTS lc829_email_notice_once ON "+J+"(account_id,notice_id) WHERE notice_id IS NOT NULL;",
 "CREATE INDEX IF NOT EXISTS lc829_email_ready ON "+J+"(state,next_attempt_at,id);",
 "CREATE INDEX IF NOT EXISTS lc829_email_account ON "+J+"(account_id,created_at,id);"
].join('\n');
function ensure(db){
 db.run(schema);
 // E1.1 databases are valid without this optional column. Migrate only
 // inside the existing checkpoint transaction, defaulting to privacy.
 if(!rows(db,'PRAGMA table_info('+P+')').some(c=>c.name==='include_title'))db.run('ALTER TABLE '+P+' ADD COLUMN include_title INTEGER NOT NULL DEFAULT 0 CHECK(include_title IN(0,1))');
 for(const t of [P,F])if(!rows(db,'PRAGMA table_info('+t+')').some(c=>c.name==='remark_after'))db.run('ALTER TABLE '+t+' ADD COLUMN remark_after INTEGER NOT NULL DEFAULT 0 CHECK(remark_after>=0)');
}
function marks(db){const m=pushNoticeWatermarks(db);return [m.original,m.background,m.domain??0,m.remark??0]}
function policy(db,config){
 const p=exists(db,P)&&one(db,'SELECT * FROM '+P+' WHERE id=1'),profile=config?.profiles.find(x=>x.id===p?.profile_id&&x.binding===p?.binding)??null;
 return {rev:p?.rev??0,enabled:!!profile&&p.enabled===1,profile_id:p?.profile_id??null,profile,categories:p?normalized(JSON.parse(p.categories_json)):blank(),max_attempts:p?.max_attempts??3,include_title:p?.include_title===1,original_after:p?.original_after??0,background_after:p?.background_after??0,domain_after:p?.domain_after??0,remark_after:p?.remark_after??0};
}
const publicPolicy=p=>({rev:p.rev,enabled:p.enabled,profile_id:p.profile_id,configured:!!p.profile,categories:p.categories,max_attempts:p.max_attempts,include_title:p.include_title});
const contact=(db,person)=>exists(db,C)&&one(db,'SELECT * FROM '+C+' WHERE person_id=?',[person])||null;
const pref=(db,account)=>exists(db,F)&&one(db,'SELECT * FROM '+F+' WHERE account_id=?',[account])||null;
function employment(db,person,day){
 if(!isId(person)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[person]))return null;
 const r=rows(db,'SELECT id FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,day,day]);
 return r.length===1?r[0].id:null;
}
function currentContact(db,a,p){
 const c=a?.personId&&contact(db,a.personId);
 return c?.address&&c.employment_id===a.employmentFor(a.personId)&&recipientAllowed(p.profile,c.address)?c:null;
}
function currentPreference(db,a,c){
 const f=a&&pref(db,a.accountId);
 return f&&c&&f.person_id===a.personId&&f.employment_id===c.employment_id&&f.contact_rev===c.rev&&f.credential_revision===a.credentialRevision?f:null;
}
const currentMarks=(p,f)=>Object.fromEntries(['original_after','background_after','domain_after','remark_after'].map(k=>[k,Math.max(p[k]??0,f[k]??0)]));
const category=n=>emailNoticeRule(n)?.category??null;
function candidates(db,a,p,f,at){
 if(!p.enabled||!f)return [];
 const selected=normalized(JSON.parse(f.categories_json));
 return pushNoticeCandidates(db,a,currentMarks(p,f)).filter(n=>instant(n.occurred_at)&&n.occurred_at<=at&&Date.parse(at)-Date.parse(n.occurred_at)<MAX_AGE&&category(n)!==null&&p.categories[category(n)]&&selected[category(n)]);
}
function terminate(db,j,at,state,code){
 db.run('UPDATE '+J+' SET state=?,finished_at=?,last_code=?,claim_id=NULL WHERE id=?',[state,at,code,j.id]);
}
function cancelWaiting(db,at,clause='',args=[]){
 if(exists(db,J))db.run("UPDATE "+J+" SET state='cancelled',finished_at=?,last_code='policy_changed' WHERE state IN('pending','retry')"+clause,[at,...args]);
}
export function emailAdminStatus(db,config,clock){
 const p=policy(db,config),counts=Object.fromEntries(states.map(s=>[s,0]));
 if(exists(db,J))for(const r of rows(db,'SELECT state,count(*) n FROM '+J+' GROUP BY state'))counts[r.state]=r.n;
 const contacts=rows(db,"SELECT id,display_name FROM person WHERE archived=0 ORDER BY display_name,id").map(person=>{
  const c=contact(db,person.id),emp=employment(db,person.id,clock.day),account=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND state='active' AND bootstrap=0",[person.id]);
  return {person_id:person.id,name:person.display_name,rev:c?.rev??0,address:c?.address??null,test_allowed:!!c?.test_allowed,employment_active:!!emp,confirmed:!!(c?.address&&emp===c.employment_id),account_active:!!account,allowed:!!c?.address&&recipientAllowed(p.profile,c.address)};
 });
 const names=new Map(contacts.map(c=>[c.person_id,c.name]));
 const journal=exists(db,J)?rows(db,'SELECT id,person_id,kind,category,created_at,finished_at,next_attempt_at,state,attempts,last_code FROM '+J+' ORDER BY created_at DESC,id DESC LIMIT 100').map(j=>({...j,person:names.get(j.person_id)??'Сотрудник недоступен'})):[];
 return {policy:publicPolicy(p),profiles:publicEmailProfiles(config),contacts,counts,journal,rules:EMAIL_TIMING_RULES,reminder_policy:notificationReminderPolicy(db),recommended_days:RECOMMENDED_REMINDER_DAYS,clock_configured:clock.configured,zone:clock.zone,worker_disabled:process.env.LC81_SCHEDULER_DISABLED==='1'||!backgroundEnabled()};
}
export function setEmailPolicy(db,actor,clock,config,f,audit){
 must((exact(f,['expected_revision','enabled','profile_id','categories','max_attempts'])||exact(f,['expected_revision','enabled','profile_id','categories','max_attempts','include_title'])&&typeof f.include_title==='boolean')&&integer(f.expected_revision)&&typeof f.enabled==='boolean'&&(f.profile_id===null||typeof f.profile_id==='string')&&bools(f.categories)&&Number.isInteger(f.max_attempts)&&f.max_attempts>=1&&f.max_attempts<=4,400,'Неверные настройки почты');
 const p=policy(db,config),profile=config?.profiles.find(q=>q.id===f.profile_id)??null;
 must(p.rev===f.expected_revision,409,'Настройки почты изменились');
 must((f.profile_id===null||profile)&&(!f.enabled||profile&&clock.configured&&backgroundEnabled()&&process.env.LC81_SCHEDULER_DISABLED!=='1'),422,'Выберите разрешённый SMTP-профиль и настройте календарь');
 ensure(db);
 db.run("INSERT INTO "+P+"(id,rev,enabled,profile_id,binding,categories_json,max_attempts,original_after,background_after,domain_after,remark_after,updated_at,updated_by,include_title) VALUES(1,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET rev=excluded.rev,enabled=excluded.enabled,profile_id=excluded.profile_id,binding=excluded.binding,categories_json=excluded.categories_json,max_attempts=excluded.max_attempts,original_after=excluded.original_after,background_after=excluded.background_after,domain_after=excluded.domain_after,remark_after=excluded.remark_after,updated_at=excluded.updated_at,updated_by=excluded.updated_by,include_title=excluded.include_title",[p.rev+1,Number(f.enabled),profile?.id??null,profile?.binding??null,JSON.stringify(normalized(f.categories)),f.max_attempts,...marks(db),clock.at,actor,Number(f.include_title??p.include_title)]);
 cancelWaiting(db,clock.at);audit('notification.email.policy',actor);return publicPolicy(policy(db,config));
}
export function saveEmailContact(db,actor,clock,f,audit){
 must(exact(f,['person_id','expected_revision','address','confirmed','test_allowed'])&&isId(f.person_id)&&integer(f.expected_revision)&&typeof f.confirmed==='boolean'&&typeof f.test_allowed==='boolean',400,'Неверные поля рабочего адреса');
 const address=f.address===null?null:normalizeEmail(f.address),old=contact(db,f.person_id),emp=employment(db,f.person_id,clock.day)||(f.address===null?old?.employment_id:null);
 must(emp&&(f.address===null||clock.configured),422,'Нужно действующее кадровое назначение и настроенный календарь');
 must(f.expected_revision===(old?.rev??0),409,'Рабочий адрес изменился');
 must(f.address===null?!f.test_allowed:!!address&&f.confirmed,422,'Проверьте рабочий адрес по корпоративному справочнику и подтвердите');
 must(!address||!exists(db,C)||!one(db,'SELECT person_id FROM '+C+' WHERE address=? COLLATE NOCASE AND person_id<>?',[address,f.person_id]),409,'Адрес уже закреплён за другим сотрудником');
 ensure(db);
 db.run('INSERT INTO '+C+' VALUES(?,?,?,?,?,?,?) ON CONFLICT(person_id) DO UPDATE SET rev=excluded.rev,employment_id=excluded.employment_id,address=excluded.address,test_allowed=excluded.test_allowed,updated_by=excluded.updated_by,updated_at=excluded.updated_at',[f.person_id,(old?.rev??0)+1,emp,address,Number(f.test_allowed),actor,clock.at]);
 cancelWaiting(db,clock.at,' AND person_id=?',[f.person_id]);audit('notification.email.contact',f.person_id);return {rev:(old?.rev??0)+1};
}
function requireUser(a){must(a?.personId&&process.env.LC82_INBOX_ENABLED!=='0',404,'Настройки почты недоступны')}
export function emailPreferences(db,a,config){
 requireUser(a);const p=policy(db,config),c=currentContact(db,a,p),old=pref(db,a.accountId),f=currentPreference(db,a,c);
 const original=contact(db,a.personId);
 return {rev:old?.rev??0,address:original?.employment_id===a.employmentFor(a.personId)?original.address:null,available:!!(p.enabled&&a.clockConfigured&&c),confirmed:!!c,categories:f?normalized(JSON.parse(f.categories_json)):blank(),allowed_categories:p.categories,zone:a.zone,delivery_window:notificationPreferences(db,a).delivery_window};
}
export function saveEmailPreferences(db,a,config,f){
 requireUser(a);must(exact(f,['expected_revision','categories'])&&integer(f.expected_revision)&&bools(f.categories),400,'Неверные настройки электронной почты');
 const p=policy(db,config),c=currentContact(db,a,p),old=pref(db,a.accountId);
 must((old?.rev??0)===f.expected_revision,409,'Настройки почты изменились');
 const opted=Object.values(f.categories).some(Boolean);
 // Opt-out must remain available when the transport, address or employment
 // binding has become invalid; it never creates consent for a new address.
 if(!c||!a.clockConfigured){
  must(!opted,422,'Администратор должен подтвердить рабочий адрес для разрешённого профиля');
  if(old){ensure(db);db.run('UPDATE '+F+' SET rev=rev+1,categories_json=?,original_after=?,background_after=?,domain_after=?,remark_after=?,updated_at=? WHERE account_id=?',[JSON.stringify(blank()),...marks(db),a.at,a.accountId]);cancelWaiting(db,a.at,' AND account_id=? AND kind=?',[a.accountId,'notice']);a.audit('notification.email.preferences',a.accountId)}
  return emailPreferences(db,a,config);
 }
 must(!opted||p.enabled,409,'Почта выключена администратором');
 must(categories.every(k=>!f.categories[k]||p.categories[k]),422,'Категория отключена предприятием');
 ensure(db);
 db.run('INSERT INTO '+F+'(account_id,rev,person_id,employment_id,contact_rev,credential_revision,categories_json,original_after,background_after,domain_after,remark_after,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET rev=excluded.rev,person_id=excluded.person_id,employment_id=excluded.employment_id,contact_rev=excluded.contact_rev,credential_revision=excluded.credential_revision,categories_json=excluded.categories_json,original_after=excluded.original_after,background_after=excluded.background_after,domain_after=excluded.domain_after,remark_after=excluded.remark_after,updated_at=excluded.updated_at',[a.accountId,(old?.rev??0)+1,a.personId,c.employment_id,c.rev,a.credentialRevision,JSON.stringify(normalized(f.categories)),...marks(db),a.at]);
 cancelWaiting(db,a.at,' AND account_id=? AND kind=?',[a.accountId,'notice']);a.audit('notification.email.preferences',a.accountId);
 return emailPreferences(db,a,config);
}
function insertJob(db,clock,p,a,c,n){
 const id=uuid();db.run("INSERT INTO "+J+" VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',0,NULL,NULL,NULL)",[id,a.accountId,a.personId,c.employment_id,c.rev,a.credentialRevision,p.rev,p.profile.binding,n?.id??null,n?'notice':'test',n?category(n):'information',clock.at,plus(n?.occurred_at??clock.at,n?MAX_AGE:3600000),clock.at]);return id;
}
export function queueEmailTest(db,actor,clock,config,f,audit,accessFor){
 must(exact(f,['person_id','confirmed'])&&isId(f.person_id)&&f.confirmed===true,400,'Подтвердите проверочное письмо на учебный адрес');
 const p=policy(db,config),id=one(db,"SELECT id FROM lc81_account WHERE person_id=? AND state='active' AND bootstrap=0",[f.person_id])?.id,a=id&&accessFor(id),c=currentContact(db,a,p);
 must(p.profile&&clock.configured&&backgroundEnabled()&&process.env.LC81_SCHEDULER_DISABLED!=='1'&&c?.test_allowed,422,'Выберите подтверждённый учебный адрес и SMTP-профиль');
 must(!exists(db,J)||!one(db,"SELECT id FROM "+J+" WHERE kind='test' AND person_id=? AND (created_at>=? OR state IN('pending','retry','sending'))",[f.person_id,plus(clock.at,-300000)]),429,'Проверка уже в очереди или выполнена недавно');
 ensure(db);const job=insertJob(db,clock,p,a,c,null);audit('notification.email.test',job);return {id:job};
}
export function discoverEmail(db,clock,config,accessFor){
 const p=policy(db,config);if(!p.enabled||!clock.configured||!exists(db,F))return [];
 const result=[];
 for(const {account_id} of rows(db,'SELECT account_id FROM '+F+' ORDER BY account_id')){
  const a=accessFor(account_id),c=currentContact(db,a,p),f=currentPreference(db,a,c);if(!f)continue;
  const known=new Set(rows(db,'SELECT notice_id FROM '+J+' WHERE account_id=? AND notice_id IS NOT NULL',[account_id]).map(x=>x.notice_id));
  for(const n of candidates(db,a,p,f,clock.at)){if(known.has(n.id))continue;result.push({account_id,notice_id:n.id});if(result.length>=BATCH)return result}
 }
 return result;
}
export function enqueueEmail(db,clock,config,accessFor,input){
 const p=policy(db,config);if(!p.enabled||!clock.configured)return 0;
 let count=0;const cache=new Map();
 for(const x of input.slice(0,BATCH)){
  const a=accessFor(x.account_id),c=currentContact(db,a,p),f=currentPreference(db,a,c);if(!f)continue;
  if(!cache.has(a.accountId))cache.set(a.accountId,candidates(db,a,p,f,clock.at));
  const n=cache.get(a.accountId).find(n=>n.id===x.notice_id);
  if(!n||one(db,'SELECT id FROM '+J+' WHERE account_id=? AND notice_id=?',[a.accountId,n.id]))continue;
  insertJob(db,clock,p,a,c,n);count++;
 }
 return count;
}
function context(db,clock,config,accessFor,j){
 if(j.expires_at<=clock.at)return {terminal:'expired',code:'ttl'};
 const p=policy(db,config),a=accessFor(j.account_id),c=currentContact(db,a,p);
 if(!clock.configured||!p.profile||p.rev!==j.policy_rev||p.profile.binding!==j.binding||!a||!c||a.personId!==j.person_id||a.credentialRevision!==j.credential_revision||c.employment_id!==j.employment_id||c.rev!==j.contact_rev)return {terminal:'cancelled',code:'stale'};
 let info=null;
 if(j.kind==='test'){if(!c.test_allowed)return {terminal:'cancelled',code:'stale'}}
 else{
  const f=currentPreference(db,a,c),n=candidates(db,a,p,f,clock.at).find(n=>n.id===j.notice_id&&category(n)===j.category);
  if(!n)return {terminal:'cancelled',code:'stale'};
  info=emailNoticeInfo(n,clock.day,p.include_title);if(!info)return {terminal:'cancelled',code:'stale'};
  if(deliverySeconds(notificationPreferences(db,a).delivery_window,clock)<1)return {wait:true};
 }
 return {profile:p.profile,recipient:c.address,job:j,max_attempts:p.max_attempts,info};
}
const ready=(db,clock)=>exists(db,J)?rows(db,"SELECT * FROM "+J+" WHERE state IN('pending','retry') AND next_attempt_at<=? ORDER BY next_attempt_at,created_at,id LIMIT ?",[clock.at,BATCH]):[];
// Explicit retry may only expedite a pending retry of the SAME job. It
// cannot reset an attempt budget, revive terminal mail, or bypass a window.
export function expediteEmailRetry(db,clock,config,accessFor,f){
 must(exact(f,['id','expected_attempts','expected_next_attempt_at'])&&isId(f.id)&&integer(f.expected_attempts)&&instant(f.expected_next_attempt_at),400,'Неверные поля повторной доставки');
 const j=exists(db,J)&&one(db,'SELECT * FROM '+J+' WHERE id=?',[f.id]);
 must(j,404,'Запись доставки недоступна');
 must(j.state==='retry'&&['smtp_temporary','smtp_connection'].includes(j.last_code)&&j.attempts===f.expected_attempts&&j.next_attempt_at===f.expected_next_attempt_at&&j.next_attempt_at>clock.at,409,'Повтор уже запланирован или запись изменилась');
 must(config&&backgroundEnabled()&&process.env.LC81_SCHEDULER_DISABLED!=='1',422,'Обработчик почты отключён');
 const c=context(db,clock,config,accessFor,j);
 must(c.profile&&!c.wait&&!c.terminal&&j.attempts<c.max_attempts,422,'Повтор недоступен: срок, адрес, права, событие или окно доставки изменились');
 db.run('UPDATE '+J+' SET next_attempt_at=? WHERE id=?',[clock.at,j.id]);
 return {id:j.id,person_id:j.person_id,before:{state:j.state,attempts:j.attempts,next_attempt_at:j.next_attempt_at,last_code:j.last_code},after:{state:j.state,attempts:j.attempts,next_attempt_at:clock.at,last_code:j.last_code}};
}
export const emailReady=(db,clock)=>ready(db,clock).length>0;
export const emailNeedsRecovery=db=>exists(db,J)&&!!one(db,"SELECT id FROM "+J+" WHERE state='sending' LIMIT 1");
export function recoverEmail(db,clock){
 if(exists(db,J))db.run("UPDATE "+J+" SET state='uncertain',claim_id=NULL,finished_at=?,last_code='interrupted' WHERE state='sending'",[clock.at]);
}
export function claimEmail(db,clock,config,accessFor){
 for(const j of ready(db,clock)){
  const c=context(db,clock,config,accessFor,j);
  if(c.terminal){terminate(db,j,clock.at,c.terminal,c.code);continue}
  if(c.wait){db.run("UPDATE "+J+" SET next_attempt_at=?,last_code='window_wait' WHERE id=?",[plus(clock.at,60000),j.id]);continue}
  if(j.attempts>=c.max_attempts){terminate(db,j,clock.at,'failed','attempt_limit');continue}
  const id=uuid();db.run("UPDATE "+J+" SET state='sending',attempts=attempts+1,claim_id=? WHERE id=?",[id,j.id]);return {id,job_id:j.id};
 }
 return null;
}
export function recheckEmail(db,clock,config,accessFor,claim){
 const j=exists(db,J)&&one(db,"SELECT * FROM "+J+" WHERE id=? AND claim_id=? AND state='sending'",[claim.job_id,claim.id]);if(!j)return null;
 const c=context(db,clock,config,accessFor,j);
 if(!c.profile)return null;
 return {profile:c.profile,message:{id:j.id,recipient:c.recipient,notice_id:j.notice_id,category:j.category,origin:config.origin,created_at:j.created_at,info:c.info}};
}
export function releaseEmail(db,clock,config,accessFor,claim){
 const j=one(db,"SELECT * FROM "+J+" WHERE id=? AND claim_id=? AND state='sending'",[claim.job_id,claim.id]);if(!j)return 0;
 const c=context(db,clock,config,accessFor,j);
 if(c.terminal)terminate(db,j,clock.at,c.terminal,c.code);
 else if(c.wait)db.run("UPDATE "+J+" SET state='retry',attempts=attempts-1,claim_id=NULL,next_attempt_at=?,last_code='window_wait' WHERE id=?",[plus(clock.at,60000),j.id]);
 else terminate(db,j,clock.at,'cancelled','access_changed');
 return 1;
}
export function finishEmail(db,clock,config,claim,result){
 const j=one(db,"SELECT * FROM "+J+" WHERE id=? AND claim_id=? AND state='sending'",[claim.job_id,claim.id]);if(!j)return 0;
 const status=result?.status,code=codes.includes(result?.code)?result.code:'smtp_unconfirmed';
 if(status==='accepted')terminate(db,j,clock.at,'accepted','smtp_accepted');
 else if(status==='cancelled')terminate(db,j,clock.at,'cancelled','access_changed');
 else if(status==='failed')terminate(db,j,clock.at,'failed',code);
 else if(status==='retry'){
  const p=policy(db,config),next=plus(clock.at,[60000,300000,900000,1800000][Math.min(j.attempts-1,3)]);
  if(p.rev!==j.policy_rev)terminate(db,j,clock.at,'cancelled','policy_changed');
  else if(j.attempts>=p.max_attempts)terminate(db,j,clock.at,'failed','attempt_limit');
  else if(next>=j.expires_at)terminate(db,j,clock.at,'expired','ttl');
  else db.run("UPDATE "+J+" SET state='retry',claim_id=NULL,next_attempt_at=?,last_code=? WHERE id=?",[next,code,j.id]);
 }else terminate(db,j,clock.at,'uncertain','smtp_unconfirmed');
 return 1;
}
export function checkEmailIntegrity(db){
 const tables=[P,C,F,J].filter(t=>exists(db,t));if(!tables.length)return;
 must(tables.length===4,503,'Неполная схема электронной почты');
 for(const p of rows(db,'SELECT * FROM '+P))must((p.include_title===undefined||[0,1].includes(p.include_title))&&bools(JSON.parse(p.categories_json))&&instant(p.updated_at)&&[p.original_after,p.background_after,p.domain_after,p.remark_after??0].every(integer)&&(p.profile_id===null?p.binding===null&&!p.enabled:hex(p.binding)),503,'Повреждена политика электронной почты');
 for(const c of rows(db,'SELECT c.*,e.person_id AS employment_person FROM '+C+' c LEFT JOIN person_assignment e ON e.id=c.employment_id'))must(instant(c.updated_at)&&(c.address===null?!c.test_allowed:normalizeEmail(c.address)===c.address)&&c.employment_person===c.person_id,503,'Повреждён рабочий адрес');
 for(const f of rows(db,'SELECT f.*,a.person_id AS account_person,e.person_id AS employment_person FROM '+F+' f LEFT JOIN lc81_account a ON a.id=f.account_id LEFT JOIN person_assignment e ON e.id=f.employment_id'))must(bools(JSON.parse(f.categories_json))&&instant(f.updated_at)&&[f.original_after,f.background_after,f.domain_after,f.remark_after??0].every(integer)&&f.account_person===f.person_id&&f.employment_person===f.person_id,503,'Повреждены настройки электронной почты');
 for(const j of rows(db,'SELECT j.*,a.person_id AS account_person,e.person_id AS employment_person FROM '+J+' j LEFT JOIN lc81_account a ON a.id=j.account_id LEFT JOIN person_assignment e ON e.id=j.employment_id'))must(isId(j.id)&&categories.includes(j.category)&&hex(j.binding)&&instant(j.created_at)&&instant(j.expires_at)&&instant(j.next_attempt_at)&&j.created_at<j.expires_at&&(!j.notice_id||isId(j.notice_id))&&(!j.claim_id||isId(j.claim_id))&&(!j.finished_at||instant(j.finished_at))&&(!j.last_code||codes.includes(j.last_code))&&j.account_person===j.person_id&&j.employment_person===j.person_id,503,'Повреждена очередь электронной почты');
}
