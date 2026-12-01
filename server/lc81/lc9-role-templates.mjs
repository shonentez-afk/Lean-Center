// LC9.2B: copy-on-publish role templates. Menu is presentation only.
// The authoritative permission policy and grants remain the LC81 records.
import {createHash} from 'node:crypto';
import {one,rows,isId,uuid} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {PERMISSIONS,READ_ACTIONS,SOP_APPROVAL_COMMANDS} from './access-contract.mjs';
import {ROLE_PRESETS,matchesApprovalRole} from './role-presets.mjs';
import {retiredTwiRole} from './retired-roles.mjs';
import {grantStatus} from './admin-commands.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const why=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const unique=a=>new Set(a).size===a.length;
const sorted=a=>[...a].sort();
const json=JSON.stringify;
const table='lc9_role_template',rights='lc9_template_rights',menus='lc9_template_menu';
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const schema=[
 "CREATE TABLE IF NOT EXISTS lc9_role_template(role_id TEXT PRIMARY KEY REFERENCES business_role(id),source_role_id TEXT NOT NULL REFERENCES business_role(id),source_policy_revision INTEGER NOT NULL,draft_rev INTEGER NOT NULL CHECK(draft_rev>0),draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),created_at TEXT NOT NULL,created_by TEXT NOT NULL REFERENCES lc81_account(id))",
 "CREATE TABLE IF NOT EXISTS lc9_template_rights(role_id TEXT NOT NULL REFERENCES lc9_role_template(role_id),version INTEGER NOT NULL CHECK(version>0),policy_revision INTEGER NOT NULL CHECK(policy_revision>0),data_json TEXT NOT NULL CHECK(json_valid(data_json)),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY(role_id,version))",
 "CREATE TABLE IF NOT EXISTS lc9_template_menu(role_id TEXT NOT NULL REFERENCES lc9_role_template(role_id),version INTEGER NOT NULL CHECK(version>0),data_json TEXT NOT NULL CHECK(json_valid(data_json)),restored_from INTEGER,actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY(role_id,version))"
].join(';\n');
export const COPY_PERMISSIONS=Object.freeze(PERMISSIONS.filter(k=>!SOP_APPROVAL_COMMANDS.includes(k)&&! /^(lc9\.|roi\.|audit\.history\.|assistant\.cloud$|mentor\.method\.install$|sop\.method\.install$)/.test(k)));
const scopeKinds=['self','assigned','unit_tree'];
export const MENU_GROUPS=Object.freeze(['Ежедневная работа','Люди и компетенции','СОП и улучшения','Управление центром','Справочники','Дополнительные инструменты']);
const extra={
 'plan.read':['plan.read'],'center.read':['center.read'],'analytics.read':['analytics.read'],'metrics.read':['metrics.read'],
 'instruction.view':['training.read'],'internship.view':['program.read'],'mentoring.view':['person.read_directory','authorization.read'],
 'journal.view':['training.read','training.detail','sop.read_history','operation.read','org.read'],
 'sop.constructor':['sop.read_history','sop.create'],'sop.read_twi':['sop.read_effective','sop.read_twi'],
 'sop.read_linked_frv':['sop.read_effective','sop.read_linked_frv'],'forms.read':['forms.read'],
 'sop.evaluation.read':['sop.evaluation.read'],'assistant.read':['assistant.read']
};
const requirements=Object.freeze({...Object.fromEntries(READ_ACTIONS.map(k=>[k,[k]])),...extra});
export function allowedMenuActions(permissions){
 const p=new Set(permissions);
 return Object.keys(requirements).filter(k=>requirements[k].every(x=>p.has(x))).sort();
}
const groupFor=k=>/^(org|profession|position|shift|equipment|workplace|operation|role|category|scale|employment)\./.test(k)?'Справочники':/^(sop|frv)\./.test(k)?'СОП и улучшения':/^(person|training|matrix|skill|assessment|credential|appointment|authorization|order|program|preparation|development|requirement|coverage|bank|instruction|internship|mentoring|journal|self)\./.test(k)?'Люди и компетенции':/^(center|analytics|metrics|audit|roi)\./.test(k)?'Управление центром':'Ежедневная работа';
const defaultMenu=p=>allowedMenuActions(p).map(action=>({action,group:groupFor(action),place:'main'}));
function validateRights(p,scopes){
 must(Array.isArray(p)&&p.length>0&&p.length<=COPY_PERMISSIONS.length&&unique(p)&&p.every(k=>COPY_PERMISSIONS.includes(k)),422,'В копии недопустимое или защищённое право');
 must(Array.isArray(scopes)&&scopes.length>0&&unique(scopes)&&scopes.every(x=>scopeKinds.includes(x)),422,'Выберите допустимые области');
 return {permissions:sorted(p),scopes:sorted(scopes)};
}
function validateMenu(m,p){
 const allowed=allowedMenuActions(p);
 must(Array.isArray(m)&&m.length<=allowed.length&&m.every(x=>exact(x,['action','group','place'])&&allowed.includes(x.action)&&MENU_GROUPS.includes(x.group)&&['main','more','hidden'].includes(x.place))&&unique(m.map(x=>x.action)),422,'Пункт меню недоступен, повторён или содержит неверную группу');
 // Omitted entries use the ordinary visible default, not accidental hiding.
 return m.map(({action,group,place})=>({action,group,place}));
}
const row=(db,id)=>isId(id)&&exists(db,table)?one(db,'SELECT * FROM '+table+' WHERE role_id=?',[id]):null;
export const managedTemplate=(db,id)=>!!row(db,id);
const latest=(db,t,id)=>one(db,'SELECT * FROM '+t+' WHERE role_id=? ORDER BY version DESC LIMIT 1',[id]);
const history=(db,t,id)=>rows(db,'SELECT * FROM '+t+' WHERE role_id=? ORDER BY version DESC',[id]).map(({data_json,...r})=>({...r,data:JSON.parse(data_json)}));
const policy=(db,id)=>{const p=one(db,'SELECT revision,permissions_json FROM lc81_policy WHERE role_id=?',[id]);return p?{revision:p.revision,permissions:JSON.parse(p.permissions_json)}:null};
const activeRole=(db,id)=>{const r=isId(id)&&one(db,'SELECT id,code,name FROM business_role WHERE id=? AND archived=0',[id]);return retiredTwiRole(r)?null:r};
export function templateAllowsGrant(db,id,s){
 if(!managedTemplate(db,id))return true;
 const r=latest(db,rights,id);
 return !!r&&JSON.parse(r.data_json).scopes.includes(s.kind);
}
function details(db,id){
 const t=row(db,id);must(t,404,'Шаблон не найден');
 const role=activeRole(db,id);must(role,404,'Шаблон архивирован');
 const rightHistory=history(db,rights,id),menuHistory=history(db,menus,id);
 return {...t,draft_json:undefined,role,draft:JSON.parse(t.draft_json),rights:rightHistory[0]??null,menu:menuHistory[0]??null,rights_history:rightHistory,menu_history:menuHistory};
}
export function templateCatalog(db,c){
 const sources=rows(db,'SELECT id,code,name FROM business_role WHERE archived=0 ORDER BY name,id').flatMap(r=>{
  if(c.protectedRoles.includes(r.id)||retiredTwiRole(r))return [];
  const p=policy(db,r.id);
  if(!p||!p.permissions.some(k=>COPY_PERMISSIONS.includes(k)))return [];
  return [{...r,policy_revision:p.revision,excluded:p.permissions.filter(k=>!COPY_PERMISSIONS.includes(k))}];
 });
 return {sources,permissions:COPY_PERMISSIONS,menu_catalog:Object.entries(requirements).map(([action,required])=>({action,required,group:groupFor(action)})),groups:MENU_GROUPS,scopes:scopeKinds,templates:exists(db,table)?rows(db,'SELECT role_id FROM '+table+' ORDER BY created_at,role_id').filter(r=>activeRole(db,r.role_id)).map(r=>details(db,r.role_id)):[]};
}
export function createTemplate(db,c,f,createRole){
 must(exact(f,['source_role_id','expected_policy_revision','name','reason'])&&isId(f.source_role_id)&&Number.isSafeInteger(f.expected_policy_revision)&&typeof f.name==='string'&&f.name.trim().length>=3&&f.name.length<=100&&why(f.reason),400,'Укажите источник, название и основание');
 const source=activeRole(db,f.source_role_id),p=source&&policy(db,source.id),name=f.name.trim();
 must(source&&p&&!c.protectedRoles.includes(source.id),403,'Источник недоступен');
 must(p.revision===f.expected_policy_revision,409,'Исходная политика изменилась');
 const code='LC9_COPY_'+uuid().replaceAll('-','');
 must(!retiredTwiRole({name,code})&&!ROLE_PRESETS.some(x=>matchesApprovalRole(x.key,{name,code}))&&!rows(db,'SELECT name FROM business_role WHERE archived=0').some(r=>r.name.normalize('NFKC').trim().toLocaleLowerCase('ru-RU')===name.normalize('NFKC').toLocaleLowerCase('ru-RU')),422,'Выберите уникальное название копии, не название штатной роли');
 const permissions=p.permissions.filter(k=>COPY_PERMISSIONS.includes(k));
 const sourceTemplate=managedTemplate(db,source.id)?latest(db,rights,source.id):null;
 const preset=ROLE_PRESETS.find(x=>matchesApprovalRole(x.key,source));
 const scopes=sourceTemplate?JSON.parse(sourceTemplate.data_json).scopes:preset&&scopeKinds.includes(preset.scope)?[preset.scope]:['self'];
 const draft={...validateRights(permissions,scopes),menu:defaultMenu(permissions)};
 // No policy or grant until explicit publication.
 const id=createRole({code,name});db.run(schema);
 db.run('INSERT INTO '+table+' VALUES(?,?,?,1,?,?,?)',[id,source.id,p.revision,json(draft),c.at,c.accountId]);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['reason:'+id,f.reason.trim()]);c.audit('lc9.template.copy',id);
 return details(db,id);
}
export function saveTemplateDraft(db,c,f){
 must(exact(f,['role_id','expected_draft_revision','permissions','scopes','menu'])&&isId(f.role_id)&&Number.isSafeInteger(f.expected_draft_revision),400,'Неверный черновик');
 const t=details(db,f.role_id);
 must(t.draft_rev===f.expected_draft_revision,409,'Черновик изменился');
 const v=validateRights(f.permissions,f.scopes),m=validateMenu(f.menu,v.permissions);
 const draft={...v,menu:m};
 db.run('UPDATE '+table+' SET draft_rev=draft_rev+1,draft_json=? WHERE role_id=?',[json(draft),t.role_id]);
 c.audit('lc9.template.draft.save',t.role_id);return details(db,t.role_id);
}
const hash=v=>createHash('sha256').update(json(v)).digest('hex');
function affected(db,c,id,part){
 const current=policy(db,id);
 return rows(db,'SELECT * FROM lc81_grant WHERE role_id=? ORDER BY id',[id]).map(g=>({...g,scope:JSON.parse(g.scope_json),status:null})).map(g=>({...g,status:grantStatus(db,g,c.day,c.site)})).filter(g=>part==='menu'?g.status==='effective':g.state==='active'&&g.policy_revision===current?.revision&&(!g.valid_to||g.valid_to>=c.day)).map(g=>({id:g.id,account_id:g.account_id,scope:g.scope,valid_to:g.valid_to,policy_revision:g.policy_revision,status:g.status}));
}
export function templatePreview(db,c,f){
 must(exact(f,['role_id','expected_draft_revision','part','restore_version'])&&isId(f.role_id)&&Number.isSafeInteger(f.expected_draft_revision)&&['rights','menu'].includes(f.part)&&(f.restore_version===null||f.part==='menu'&&Number.isSafeInteger(f.restore_version)&&f.restore_version>0),400,'Неверный предварительный просмотр');
 const t=details(db,f.role_id);must(t.draft_rev===f.expected_draft_revision,409,'Черновик изменился');
 const current=t.rights?.data??{permissions:[],scopes:[]},beforeMenu=t.menu?.data??defaultMenu(current.permissions),p=policy(db,t.role_id),people=affected(db,c,t.role_id,f.part);
 let result;
 if(f.part==='rights'){
  const v=validateRights(t.draft.permissions,t.draft.scopes);
  result={before:current,after:v,added:v.permissions.filter(k=>!current.permissions.includes(k)),removed:current.permissions.filter(k=>!v.permissions.includes(k)),scopes_added:v.scopes.filter(k=>!current.scopes.includes(k)),scopes_removed:current.scopes.filter(k=>!v.scopes.includes(k)),changed:json(v)!==json(current),requires_reconfirmation:true};
 }else{
  must(t.rights&&p,422,'Сначала опубликуйте права');
  const source=f.restore_version===null?t.draft.menu:t.menu_history.find(x=>x.version===f.restore_version)?.data;
  must(source,404,'Версия меню не найдена');
  const allowed=new Set(allowedMenuActions(current.permissions)),excluded=f.restore_version===null?[]:source.filter(x=>!allowed.has(x.action)).map(x=>x.action);
  const v=validateMenu(f.restore_version===null?source:source.filter(x=>allowed.has(x.action)),current.permissions);
  result={before:beforeMenu,after:v,excluded,changed:json(v)!==json(beforeMenu),requires_reconfirmation:false};
 }
 return {...result,affected_grants:people.length,effective_grants:people.filter(g=>g.status==='effective').length,affected_accounts:new Set(people.map(g=>g.account_id)).size,token:hash([f,t.draft_rev,t.rights?.version??0,t.menu?.version??0,p?.revision??0,result,people,c.day])};
}
export function publishTemplate(db,c,f){
 must(exact(f,['role_id','expected_draft_revision','part','restore_version','token','reason','confirmed'])&&typeof f.token==='string'&&why(f.reason)&&f.confirmed===true,400,'Подтвердите изменения и основание');
 const q={role_id:f.role_id,expected_draft_revision:f.expected_draft_revision,part:f.part,restore_version:f.restore_version},v=templatePreview(db,c,q);
 must(v.token===f.token,409,'Данные изменились. Выполните предварительный просмотр повторно');
 must(v.changed,422,'Нет изменений для публикации');
 const t=details(db,f.role_id),event=uuid();
 if(f.part==='rights'){
  const revision=(policy(db,t.role_id)?.revision??0)+1;
  db.run('INSERT INTO lc81_policy VALUES(?,?,?) ON CONFLICT(role_id) DO UPDATE SET revision=excluded.revision,permissions_json=excluded.permissions_json',[t.role_id,revision,json(v.after.permissions)]);
  db.run('INSERT INTO '+rights+' VALUES(?,?,?,?,?,?,?)',[t.role_id,(t.rights?.version??0)+1,revision,json(v.after),c.accountId,c.at,f.reason.trim()]);
 }else{
  db.run('INSERT INTO '+menus+' VALUES(?,?,?,?,?,?,?)',[t.role_id,(t.menu?.version??0)+1,json(v.after),f.restore_version,c.accountId,c.at,f.reason.trim()]);
 }
 // Unique publication event; grants are never rewritten to a new policy.
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?),(?,?)',['reason:'+event,f.reason.trim(),'lc9.template.event:'+event,t.role_id]);
 c.audit('lc9.template.publish.'+f.part,event);return details(db,t.role_id);
}
// Use only actual effective grants and the independently calculated workspace
// list. A menu entry cannot add permissions or a new workspace. Uncustomized
// roles retain their visible defaults; hidden never wins over another visible role.
export function effectiveTemplateMenu(db,grants,policies,available){
 if(!exists(db,table))return null;
 const choices=new Map(),enabled=new Set(available);let customized=false;
 for(const g of [...grants].sort((a,b)=>a.role_id.localeCompare(b.role_id)||a.id.localeCompare(b.id))){
  const p=policies.find(x=>x.role_id===g.role_id&&x.revision===g.policy_revision);
  if(!p)continue;
  const t=managedTemplate(db,g.role_id)?latest(db,menus,g.role_id):null;
  if(t)customized=true;
  const defined=t?JSON.parse(t.data_json):[],allowed=new Set(allowedMenuActions(p.permissions)),seen=new Set();
  for(const entry of [...defined,...defaultMenu(p.permissions)]){
   if(!enabled.has(entry.action)||!allowed.has(entry.action)||seen.has(entry.action))continue;
   seen.add(entry.action);
   const v={...entry,custom:!!t},old=choices.get(v.action),rank={hidden:0,more:1,main:2};
   if(!old||rank[v.place]>rank[old.place]||rank[v.place]===rank[old.place]&&!old.custom&&v.custom)choices.set(v.action,v);
  }
 }
 if(!customized)return null;
 // Entries without explicit customized layout retain the original nav.
 return [...choices.values()].filter(x=>x.custom||x.place!=='main').map(({custom,...x})=>x);
}
export function checkTemplateIntegrity(db){
 const present=[table,rights,menus].filter(t=>exists(db,t));if(!present.length)return;
 must(present.length===3,503,'Неполная схема шаблонов');
 for(const t of rows(db,'SELECT * FROM '+table)){
  const d=JSON.parse(t.draft_json),p=policy(db,t.role_id),r=latest(db,rights,t.role_id);
  validateRights(d.permissions,d.scopes);validateMenu(d.menu,d.permissions);
  must(r?!!p&&p.revision===r.policy_revision&&json(p.permissions)===json(JSON.parse(r.data_json).permissions):!p,503,'Политика копии не совпадает с опубликованной версией');
  for(const x of history(db,rights,t.role_id))validateRights(x.data.permissions,x.data.scopes);
  for(const x of history(db,menus,t.role_id))must(Array.isArray(x.data)&&unique(x.data.map(v=>v.action))&&x.data.every(v=>exact(v,['action','group','place'])&&Object.hasOwn(requirements,v.action)&&MENU_GROUPS.includes(v.group)&&['main','more','hidden'].includes(v.place)),503,'Повреждена версия меню');
 }
}
