// Native LC9: a branch classification is a versioned ceiling, not a grant.
// The three leadership profiles have dedicated read/management actions.
// A previously issued read-only policy does not acquire management authority.
// Neither action implies generic personnel, assessments, mutation or signing.
import {one,rows,isId} from '../../src/core/primitives.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {branchAt} from './lc9-org-links.mjs';
import {PilotError} from '../lc74-store.mjs';
export const LEADERSHIP_PERMISSION='lc9.leadership.read';
export const LEADERSHIP_MANAGE='lc9.leadership.manage';
export const LEADERSHIP_SPECS=Object.freeze([
 {key:'production_head',code:'LC81_TWI_PRODUCTION_HEAD',name:'Начальник цеха',title:'Дашборд начальника цеха',aliases:['Начальник производства'],branch:'production',report:'LC81_TWI_SHIFT_HEAD'},
 {key:'production_director',code:'LC81_TWI_PRODUCTION_DIRECTOR',name:'Директор производства',title:'Дашборд директора производства',branch:'production',report:'LC81_TWI_PRODUCTION_HEAD'},
 {key:'commercial_director',code:'LC81_TWI_COMMERCIAL_DIRECTOR',name:'Коммерческий директор',title:'Дашборд коммерческого директора',branch:'commercial',report:'LC81_TWI_SHIFT_HEAD'}
].map(Object.freeze));
export const leadershipSpec=code=>LEADERSHIP_SPECS.find(x=>x.code===code)||null;
export const COMMERCIAL_AREA_ROLE='LC81_TWI_LINE_MANAGER';
export const leadershipReportRoles=spec=>spec.key==='commercial_director'?[spec.report,COMMERCIAL_AREA_ROLE]:[spec.report];
export const leadershipPolicy=p=>Array.isArray(p)&&p.includes(LEADERSHIP_PERMISSION)&&(p.length===1||p.length===2&&p.includes(LEADERSHIP_MANAGE));
export const leadershipManagePolicy=p=>leadershipPolicy(p)&&p.includes(LEADERSHIP_MANAGE);
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const meta=(db,k)=>{const v=one(db,'SELECT value FROM lc81_meta WHERE key=?',[k]);return v?JSON.parse(v.value):null};
const requestKey=id=>'lc9.leadership.request:'+id,grantKey=id=>'lc9.leadership.grant:'+id;
export const leadershipRequestRecord=(db,id)=>meta(db,requestKey(id));
export const leadershipGrantRecord=(db,id)=>meta(db,grantKey(id));
export const sameLeadershipBasis=(a,b)=>!!a&&!!b&&a.branch===b.branch&&a.unit_id===b.unit_id&&a.source_unit_id===b.source_unit_id&&a.classification_revision===b.classification_revision;
export function leadershipBasis(db,code,scope,e,day){
 const spec=leadershipSpec(code);
 if(!spec||!isCleanLc9(db)||scope?.kind!=='unit_tree'||Object.keys(scope).length!==2||!isId(scope.unit_id)||scope.unit_id!==e?.unit_id)return null;
 const branch=branchAt(db,scope.unit_id,day);
 return branch?.kind===spec.branch?{branch:spec.branch,unit_id:scope.unit_id,source_unit_id:branch.source_unit_id,classification_revision:branch.rev}:null;
}
export function recordLeadershipRequest(db,id,basis){must(basis,422,'Требуется подтверждённая классификация ветки');db.run('INSERT INTO lc81_meta VALUES(?,?)',[requestKey(id),JSON.stringify(basis)])}
export function recordLeadershipGrant(db,id,basis){must(basis,422,'Нет действующего основания руководящей роли');db.run('INSERT INTO lc81_meta VALUES(?,?)',[grantKey(id),JSON.stringify(basis)])}
export function leadershipGrantEffective(db,g,e,day,code,permissions){
 return g.employment_id===e?.id&&leadershipPolicy(permissions)&&sameLeadershipBasis(leadershipGrantRecord(db,g.id),leadershipBasis(db,code,g.scope,e,day));
}
export function leadershipUnitAllowed(db,root,id,branch,day){
 const seen=new Set();let cur=id;
 while(isId(cur)&&!seen.has(cur)){
  seen.add(cur);
  const u=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[cur]);
  if(!u||branchAt(db,cur,day)?.kind!==branch)return false;
  if(cur===root)return true;cur=u.parent_id;
 }
 return false;
}
export function checkLeadershipIntegrity(db){
 if(!isCleanLc9(db))return;
 for(const p of rows(db,'SELECT r.code,p.permissions_json FROM lc81_policy p JOIN business_role r ON r.id=p.role_id')){
  const ps=JSON.parse(p.permissions_json),spec=leadershipSpec(p.code);
  if(spec||ps.some(k=>[LEADERSHIP_PERMISSION,LEADERSHIP_MANAGE].includes(k)))must(spec&&leadershipPolicy(ps),503,'Недопустимая политика руководящей роли');
 }
 const expected=new Set(),requests=new Set();
 const hasRequests=!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_access_request'");
 for(const g of rows(db,'SELECT g.*,r.code,a.person_id,e.unit_id FROM lc81_grant g JOIN business_role r ON r.id=g.role_id JOIN lc81_account a ON a.id=g.account_id JOIN person_assignment e ON e.id=g.employment_id')){
  const spec=leadershipSpec(g.code);if(!spec)continue;
  const s=JSON.parse(g.scope_json),b=leadershipGrantRecord(db,g.id);
  const r=hasRequests&&one(db,"SELECT * FROM lc9_access_request WHERE grant_id=? AND state='approved'",[g.id]),rb=r&&leadershipRequestRecord(db,r.id);
  must(b&&b.branch===spec.branch&&s.kind==='unit_tree'&&Object.keys(s).length===2&&s.unit_id===b.unit_id&&s.unit_id===g.unit_id&&isId(b.source_unit_id)&&Number.isSafeInteger(b.classification_revision)&&b.classification_revision>0&&r&&r.role_id===g.role_id&&r.person_id===g.person_id&&r.employment_id===g.employment_id&&r.policy_revision===g.policy_revision&&r.scope_json===g.scope_json&&r.valid_to===g.valid_to&&sameLeadershipBasis(b,rb),503,'Нет независимого подтверждения руководящего доступа');
  expected.add(grantKey(g.id));
 }
 if(hasRequests)for(const r of rows(db,'SELECT q.*,b.code FROM lc9_access_request q JOIN business_role b ON b.id=q.role_id')){
  const spec=leadershipSpec(r.code);if(!spec)continue;
  const b=leadershipRequestRecord(db,r.id),s=JSON.parse(r.scope_json);
  must(b&&b.branch===spec.branch&&b.unit_id===s.unit_id&&s.kind==='unit_tree'&&isId(b.source_unit_id)&&Number.isSafeInteger(b.classification_revision)&&b.classification_revision>0,503,'Повреждена область запроса руководящей роли');
  requests.add(requestKey(r.id));
 }
 for(const r of rows(db,"SELECT key FROM lc81_meta WHERE key LIKE 'lc9.leadership.grant:%' OR key LIKE 'lc9.leadership.request:%'"))must(expected.has(r.key)||requests.has(r.key),503,'Нет исходного запроса или гранта руководящей роли');
}
