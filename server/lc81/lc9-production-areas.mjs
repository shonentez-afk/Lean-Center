// Native LC9: explicit production-area reporting, not inherited edit rights.
// A personnel link and independently issued exact area grants are different
// facts. This projection never returns the subordinate's security context.
import {one,rows,isId} from '../../src/core/primitives.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {grantStatus} from './admin-commands.mjs';
import {branchAt} from './lc9-org-links.mjs';
import {leadershipPolicy,leadershipUnitAllowed} from './lc9-leadership-boundary.mjs';
import {ROLE_PRESETS} from './role-presets.mjs';
import {isRequestedWorkingGrant} from './lc9-access-requests.mjs';
import {PilotError} from '../lc74-store.mjs';
const MASTER='LC81_TWI_LINE_MANAGER',HEAD='LC81_TWI_PRODUCTION_HEAD';
const prefix='lc9.production_reporting.basis:';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const active=(r,d)=>r&&r.valid_from<=d&&(!r.valid_to||r.valid_to>=d);
function within(db,root,id,history=false){
 const seen=new Set();
 while(isId(id)&&!seen.has(id)){
  seen.add(id);
  const u=one(db,'SELECT id,parent_id FROM org_unit WHERE id=?'+(history?'':' AND archived=0'),[id]);
  if(!u)return false;if(u.id===root)return true;id=u.parent_id;
 }
 return false;
}
function productionBranch(db,site,id,day){
 if(id===site||branchAt(db,id,day)?.kind!=='production')return false;
 const seen=new Set();
 while(isId(id)&&!seen.has(id)){
  if(id===site)return true;
  seen.add(id);
  const u=one(db,'SELECT parent_id FROM org_unit WHERE id=? AND archived=0',[id]),b=branchAt(db,id,day);
  if(!u||b&&b.kind!=='production')return false;
  id=u.parent_id;
 }
 return false;
}
// A shared organisational wrapper above a continuous production tree is
// not itself a production area. Never traverse it to join another tree.
function productionRoot(db,site,id,day){
 let root=null,wrapper=false;const seen=new Set();
 while(isId(id)&&id!==site&&!seen.has(id)){
  seen.add(id);
  const u=one(db,'SELECT parent_id FROM org_unit WHERE id=? AND archived=0',[id]),kind=branchAt(db,id,day)?.kind;
  if(!u)return null;
  if(!wrapper&&kind==='production')root=id;
  else if(root&&kind==='shared')wrapper=true;
  else return null;
  id=u.parent_id;
 }
 return id===site?root:null;
}
function sameProductionRoot(db,site,a,b,day){
 const root=productionRoot(db,site,a,day);return !!root&&root===productionRoot(db,site,b,day);
}
function productionAreaPair(db,c,a,b,day=c.day){
 return productionBranch(db,c.site,a,day)&&productionBranch(db,c.site,b,day)||within(db,a,b)&&sameProductionRoot(db,c.site,a,b,day);
}
function areaAllowed(db,c,shop,id,day=c.day){
 const u=one(db,'SELECT kind FROM org_unit WHERE id=? AND archived=0',[id]);
 // No other workshop or common ancestor may become a subordinate area.
 // Use the exact area roots, never their implicit descendants.
 return !!u&&['Участок','Служба','Группа'].includes(u.kind)&&!within(db,id,shop)&&productionAreaPair(db,c,shop,id,day);
}
function employment(db,personId,day){
 const e=rows(db,"SELECT e.*,p.display_name FROM person_assignment e JOIN person p ON p.id=e.person_id WHERE p.archived=0 AND p.id=? AND e.valid_from<=? AND coalesce(e.valid_to,'9999-12-31')>=?",[personId,day,day]);
 return e.length===1?e[0]:null;
}
function exactGrants(db,c,e,code){
 const grants=rows(db,"SELECT g.*,p.permissions_json FROM lc81_grant g JOIN business_role b ON b.id=g.role_id JOIN lc81_policy p ON p.role_id=g.role_id JOIN lc81_account a ON a.id=g.account_id WHERE a.person_id=? AND b.code=? AND b.archived=0 AND g.employment_id=? AND g.state='active'",[e.person_id,code,e.id]);
 const expected=code===MASTER?ROLE_PRESETS.find(p=>p.code===MASTER).permissions:null;
 return grants.map(g=>({...g,scope:JSON.parse(g.scope_json),permissions:JSON.parse(g.permissions_json)})).filter(g=>
  g.scope.kind==='unit_tree'&&Object.keys(g.scope).length===2&&
  (expected?g.permissions.length===expected.length&&expected.every(k=>g.permissions.includes(k)):leadershipPolicy(g.permissions))&&
  grantStatus(db,g,c.day,c.site)==='effective'&&isRequestedWorkingGrant(db,g,e.person_id));
}
export function productionMasterAreas(db,c,subject,shop){
 if(!isCleanLc9(db)||!productionAreaPair(db,c,shop,subject.unit_id))return [];
 const groups=new Map();
 for(const g of exactGrants(db,c,subject,MASTER)){
  if(!areaAllowed(db,c,shop,g.scope.unit_id))continue;
  const a=groups.get(g.scope.unit_id)||[];a.push(g);groups.set(g.scope.unit_id,a);
 }
 // An ambiguous duplicate is not a second or wider area.
 return [...groups.values()].filter(a=>a.length===1).map(a=>a[0]).sort((a,b)=>a.scope.unit_id.localeCompare(b.scope.unit_id));
}
function basis(db,id){
 const r=one(db,'SELECT value FROM lc81_meta WHERE key=?',[prefix+id]);
 return r?JSON.parse(r.value):null;
}
// Employee -> master in a sibling production area of the same workshop.
// A title or a single area grant never supplies this link's authority.
function siblingParent(db,subject,manager,history=false){
 if(subject.unit_id===manager.unit_id)return null;
 const a=one(db,'SELECT kind,parent_id FROM org_unit WHERE id=?'+(history?'':' AND archived=0'),[subject.unit_id]);
 const b=one(db,'SELECT kind,parent_id FROM org_unit WHERE id=?'+(history?'':' AND archived=0'),[manager.unit_id]);
 const kinds=['Участок','Служба','Группа'];
 return a&&b&&kinds.includes(a.kind)&&kinds.includes(b.kind)&&isId(a.parent_id)&&a.parent_id===b.parent_id?a.parent_id:null;
}
function siblingProduction(db,c,subject,manager){
 const parent=siblingParent(db,subject,manager);
 return !!parent&&parent!==c.site&&branchAt(db,parent,c.day)?.kind==='production'&&sameProductionRoot(db,c.site,subject.unit_id,manager.unit_id,c.day);
}
function additionalMasterProof(db,c,subject,manager,authority){
 if(!siblingProduction(db,c,subject,manager))return null;
 const grants=exactGrants(db,c,manager,MASTER),primary=grants.filter(g=>g.scope.unit_id===manager.unit_id),additional=grants.filter(g=>g.scope.unit_id===subject.unit_id);
 return primary.length===1&&additional.length===1?{kind:'additional_master_area',primary_grant_id:primary[0].id,area_grant_id:additional[0].id,authority_grant_id:authority.id,subject_employment_id:subject.id,manager_employment_id:manager.id}:null;
}
export function productionReportProof(db,c,subject,manager,authority){
 if(!isCleanLc9(db)||!subject||!manager||!authority||[subject.person_id,manager.person_id].includes(c.personId)||authority.account_id!==c.accountId||authority.scope?.kind!=='unit_tree'||!within(db,authority.scope.unit_id,subject.unit_id)||!within(db,authority.scope.unit_id,manager.unit_id))return null;
 if(within(db,manager.unit_id,subject.unit_id))return null;
 const additional=additionalMasterProof(db,c,subject,manager,authority);if(additional)return additional;
 if(!areaAllowed(db,c,manager.unit_id,subject.unit_id))return null;
 const heads=exactGrants(db,c,manager,HEAD).filter(g=>g.scope.unit_id===manager.unit_id);
 const primary=productionMasterAreas(db,c,subject,manager.unit_id).filter(g=>g.scope.unit_id===subject.unit_id);
 return heads.length===1&&primary.length===1?{head_grant_id:heads[0].id,master_grant_id:primary[0].id,authority_grant_id:authority.id,subject_employment_id:subject.id,manager_employment_id:manager.id}:null;
}
export function recordProductionReport(db,c,link,proof){
 db.run('INSERT INTO lc81_meta VALUES(?,?)',[prefix+link,JSON.stringify(proof)]);
 c.audit('lc9.production_reporting.confirm',link);
}
export function productionReportPairs(db,c,employmentRows,authorities,allows){
 if(!isCleanLc9(db)||!authorities.length)return [];
 const candidates=new Map(employmentRows.filter(e=>employment(db,e.person_id,c.day)?.id===e.id).map(e=>[e.id,e]));
 const marked=rows(db,"SELECT DISTINCT g.employment_id,b.code FROM lc81_grant g JOIN business_role b ON b.id=g.role_id WHERE g.state='active' AND b.code IN (?,?)",[MASTER,HEAD]);
 const masters=marked.filter(r=>r.code===MASTER&&candidates.has(r.employment_id)),heads=marked.filter(r=>r.code===HEAD&&candidates.has(r.employment_id));
 const pairs=[];
 for(const a of masters)for(const b of heads){
  const s=candidates.get(a.employment_id),m=candidates.get(b.employment_id),authority=authorities.find(x=>allows(x,s,m));
  if(authority&&productionReportProof(db,c,s,m,authority.g))pairs.push({subject_employment_id:s.id,manager_employment_id:m.id});
 }
 // The same server predicate supplies the UI's permitted pairs. Group by
 // employment and de-duplicate the possible head/master path.
 const seen=new Set(pairs.map(p=>p.subject_employment_id+':'+p.manager_employment_id)),byUnit=new Map();
 for(const e of candidates.values()){const a=byUnit.get(e.unit_id)||[];a.push(e);byUnit.set(e.unit_id,a);}
 for(const a of masters){
  const m=candidates.get(a.employment_id),gs=exactGrants(db,c,m,MASTER);
  if(gs.filter(g=>g.scope.unit_id===m.unit_id).length!==1)continue;
  const extra=new Set(gs.map(g=>g.scope.unit_id).filter(id=>id!==m.unit_id));
  for(const id of extra)for(const s of byUnit.get(id)||[]){
   const key=s.id+':'+m.id;if(seen.has(key))continue;
   const authority=authorities.find(x=>allows(x,s,m));
   if(authority&&productionReportProof(db,c,s,m,authority.g)){pairs.push({subject_employment_id:s.id,manager_employment_id:m.id});seen.add(key);}
  }
 }
 return pairs;
}
export function productionMasterLinks(db,c,head,shop){
 if(!isCleanLc9(db)||!exists(db,'lc9_reporting_line'))return [];
 const out=[];
 for(const link of rows(db,"SELECT l.*,a.person_id FROM lc9_reporting_line l JOIN person_assignment a ON a.id=l.subject_employment_id WHERE l.manager_employment_id=? AND l.kind='direct' AND l.valid_from<=? AND coalesce(l.valid_to,'9999-12-31')>=? ORDER BY l.id",[head.id,c.day,c.day])){
  const subject=employment(db,link.person_id,c.day);
  if(!subject||subject.id!==link.subject_employment_id)continue;
  const proof=basis(db,link.id);
  if(!leadershipUnitAllowed(db,shop,subject.unit_id,'production',c.day)&&!(proof&&!Object.hasOwn(proof,'kind')&&proof.subject_employment_id===subject.id&&proof.manager_employment_id===head.id))continue;
  const areas=productionMasterAreas(db,c,subject,shop);
  if(areas.length)out.push({link,subject,areas});
 }
 return out;
}
export function checkProductionReportingIntegrity(db){
 if(!isCleanLc9(db))return;
 const historical=id=>isId(id)&&one(db,'SELECT g.*,b.code,a.person_id FROM lc81_grant g JOIN business_role b ON b.id=g.role_id JOIN lc81_account a ON a.id=g.account_id WHERE g.id=?',[id]);
 const scope=g=>g&&JSON.parse(g.scope_json);
 for(const r of rows(db,"SELECT key,value FROM lc81_meta WHERE key LIKE '"+prefix+"%'")){
  const id=r.key.slice(prefix.length),p=JSON.parse(r.value),link=isId(id)&&exists(db,'lc9_reporting_line')&&one(db,'SELECT * FROM lc9_reporting_line WHERE id=?',[id]);
  if(p?.kind==='additional_master_area'){
   const keys=['primary_grant_id','area_grant_id','authority_grant_id','subject_employment_id','manager_employment_id'];
   must(Object.keys(p).length===keys.length+1&&keys.every(k=>isId(p[k]))&&link?.kind==='direct'&&link.subject_employment_id===p.subject_employment_id&&link.manager_employment_id===p.manager_employment_id,503,'Повреждена запись подчинённости мастеру двух участков');
   const primary=historical(p.primary_grant_id),area=historical(p.area_grant_id),a=historical(p.authority_grant_id);
   const me=one(db,'SELECT * FROM person_assignment WHERE id=?',[p.manager_employment_id]),se=one(db,'SELECT * FROM person_assignment WHERE id=?',[p.subject_employment_id]);
   const validGrant=(g,unit)=>g?.code===MASTER&&me&&g.employment_id===me.id&&g.person_id===me.person_id&&scope(g)?.kind==='unit_tree'&&Object.keys(scope(g)).length===2&&scope(g).unit_id===unit&&active(g,link.valid_from)&&isRequestedWorkingGrant(db,g,me.person_id);
   must(me&&se&&me.person_id!==se.person_id&&me.unit_id!==se.unit_id&&!!siblingParent(db,se,me,true)&&primary?.id!==area?.id&&validGrant(primary,me.unit_id)&&validGrant(area,se.unit_id)&&scope(a)?.kind==='unit_tree'&&a.account_id===link.actor_account_id&&a.person_id!==me.person_id&&a.person_id!==se.person_id&&within(db,scope(a).unit_id,me.unit_id,true)&&within(db,scope(a).unit_id,se.unit_id,true)&&active(a,link.valid_from)&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.production_reporting.confirm' AND actor_account_id=? AND target_id=?",[link.actor_account_id,id]),503,'Нет точного основания подчинённости мастеру');
   continue;
  }
  const keys=['head_grant_id','master_grant_id','authority_grant_id','subject_employment_id','manager_employment_id'];
  must(p&&Object.keys(p).length===keys.length&&keys.every(k=>isId(p[k]))&&link?.kind==='direct'&&link.subject_employment_id===p.subject_employment_id&&link.manager_employment_id===p.manager_employment_id,503,'Повреждена подтверждённая межподразделенческая связь');
  const h=historical(p.head_grant_id),m=historical(p.master_grant_id),a=historical(p.authority_grant_id);
  const he=one(db,'SELECT * FROM person_assignment WHERE id=?',[p.manager_employment_id]),me=one(db,'SELECT * FROM person_assignment WHERE id=?',[p.subject_employment_id]);
  must(h?.code===HEAD&&m?.code===MASTER&&he&&me&&h.employment_id===he.id&&m.employment_id===me.id&&h.person_id===he.person_id&&m.person_id===me.person_id&&scope(h)?.kind==='unit_tree'&&scope(h).unit_id===he.unit_id&&scope(m)?.kind==='unit_tree'&&scope(m).unit_id===me.unit_id&&scope(a)?.kind==='unit_tree'&&a.account_id===link.actor_account_id&&a.person_id!==he.person_id&&a.person_id!==me.person_id&&within(db,scope(a).unit_id,he.unit_id,true)&&within(db,scope(a).unit_id,me.unit_id,true)&&active(h,link.valid_from)&&active(m,link.valid_from)&&active(a,link.valid_from)&&isRequestedWorkingGrant(db,h,he.person_id)&&isRequestedWorkingGrant(db,m,me.person_id)&&!!one(db,"SELECT id FROM lc81_audit WHERE action='lc9.production_reporting.confirm' AND actor_account_id=? AND target_id=?",[link.actor_account_id,id]),503,'Нет проверяемого основания межподразделенческой связи');
 }
}
