// LC9.2E4b1: exact shift authorization, including explicitly approved
// time-limited replacements. A reporting link alone NEVER authorizes access.
import {one,rows,isId} from '../../src/core/primitives.js';
import {shiftUnitAt,confirmedRegime} from './lc9-org-links.mjs';
import {validShiftBoundary} from './lc9-shift-boundary.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const MAX='9999-12-31',end=r=>r.valid_to??MAX,period=(r,d)=>!!r&&r.valid_from<=d&&end(r)>=d;
const covers=(r,d,until)=>period(r,d)&&end(r)>=(until??MAX);
const table='lc9_shift_grant_basis',exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const schema="CREATE TABLE IF NOT EXISTS "+table+"(grant_id TEXT PRIMARY KEY REFERENCES lc81_grant(id),shift_binding_id TEXT NOT NULL REFERENCES lc9_shift_unit(id),kind TEXT NOT NULL CHECK(kind IN('own','substitute')),reporting_id TEXT REFERENCES lc9_reporting_line(id),principal_grant_id TEXT REFERENCES lc81_grant(id),CHECK((kind='own' AND reporting_id IS NULL AND principal_grant_id IS NULL) OR (kind='substitute' AND reporting_id IS NOT NULL AND principal_grant_id IS NOT NULL)))";
export const SHIFT_HEAD_CODE='LC81_TWI_SHIFT_HEAD';
export const SHIFT_CORE_ACTIONS=Object.freeze(['person.read_basic','person.read_directory','employment.read','employment.detail','role_assignment.read','org.read','shift.read','workplace.read','lc9.workplace.assign']);
export const SHIFT_SCOPE_ACTIONS=Object.freeze([...SHIFT_CORE_ACTIONS,'lc9.shift.read','lc9.shift.plan','lc9.shift.approve']);
const normalize=s=>String(s??'').normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().replaceAll('-','_');
export function shiftRoleCode(db,id){const r=one(db,'SELECT code,name FROM business_role WHERE id=? AND archived=0',[id]);return !!r&&[r.code,r.name].some(v=>[SHIFT_HEAD_CODE,'shift_head','Начальник смены','нс'].some(k=>normalize(v)===normalize(k)))}
export function safeShiftPolicy(db,id,permissions){
 return shiftRoleCode(db,id)&&Array.isArray(permissions)&&new Set(permissions).size===permissions.length&&SHIFT_CORE_ACTIONS.every(k=>permissions.includes(k))&&permissions.every(k=>SHIFT_SCOPE_ACTIONS.includes(k))&&(!permissions.includes('lc9.shift.plan')||permissions.includes('lc9.shift.read'))&&(!permissions.includes('lc9.shift.approve')||permissions.includes('lc9.shift.plan'));
}
export function shiftBasisRecord(db,id){return exists(db,table)?one(db,'SELECT * FROM '+table+' WHERE grant_id=?',[id]):null}
const employment=(db,id)=>isId(id)?one(db,'SELECT * FROM person_assignment WHERE id=?',[id]):null;
const current=(db,id,d)=>{if(!isId(id)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;const e=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,d,d]);return e.length===1?e[0]:null};
const exactEmployee=(db,e,d)=>!!e&&current(db,e.person_id,d)?.id===e.id;
const ownShift=(db,e,s,d)=>exactEmployee(db,e,d)&&e.unit_id===s.unit_id&&e.shift_id===s.shift_id&&confirmedRegime(db,e.id)==='shift';
const reporting=(db,id)=>exists(db,'lc9_reporting_line')&&isId(id)?one(db,'SELECT * FROM lc9_reporting_line WHERE id=? AND kind=?',[id,'substitute']):null;
function principal(db,g,subject,s,d,until,roleId=null){
 if(!g||g.state!=='active'||!covers(g,d,until)||g.employment_id!==subject?.id||!ownShift(db,subject,s,d)||!covers(subject,d,until))return false;
 const a=one(db,"SELECT person_id FROM lc81_account WHERE id=? AND state='active' AND bootstrap=0",[g.account_id]),r=one(db,'SELECT * FROM role_assignment WHERE id=?',[g.assignment_id]),p=one(db,'SELECT * FROM lc81_policy WHERE role_id=?',[g.role_id]),b=shiftBasisRecord(db,g.id),scope=JSON.parse(g.scope_json);
 if(a?.person_id!==subject.person_id||r?.person_id!==subject.person_id||r.role_id!==g.role_id||!covers(r,d,until)||p?.revision!==g.policy_revision||!safeShiftPolicy(db,g.role_id,JSON.parse(p.permissions_json))||b?.kind!=='own'||b.shift_binding_id!==shiftUnitAt(db,s.unit_id,s.shift_id,d)?.id)return false;
 const requested=roleId?one(db,'SELECT permissions_json FROM lc81_policy WHERE role_id=?',[roleId]):null;
 if(roleId&&(!requested||!JSON.parse(requested.permissions_json).every(k=>JSON.parse(p.permissions_json).includes(k))))return false;
 return scope.kind==='shift'&&scope.unit_id===s.unit_id&&scope.shift_id===s.shift_id;
}
// All authority sources are durable IDs. Never select by name, or fall back
// to the unit subtree. The exact replacement interval is finite.
export function chooseShiftBasis(db,employmentId,s,d,until,roleId=null){
 if(!validShiftBoundary(db,s,d)||until!==null&&!date(until)||until!==null&&until<d)return null;
 const e=employment(db,employmentId),b=shiftUnitAt(db,s.unit_id,s.shift_id,d);
 if(!exactEmployee(db,e,d)||e.unit_id!==s.unit_id||!covers(e,d,until)||!covers(b,d,until))return null;
 if(ownShift(db,e,s,d))return {kind:'own',shift_binding_id:b.id,reporting_id:null,principal_grant_id:null};
 if(until===null||!exists(db,'lc9_reporting_line')||!confirmedRegime(db,e.id))return null;
 const candidates=[];
 for(const link of rows(db,"SELECT * FROM lc9_reporting_line WHERE kind='substitute' AND manager_employment_id=?",[e.id])){
  if(!link.valid_to||!covers(link,d,until))continue;
  const subject=employment(db,link.subject_employment_id);
  if(!subject||subject.person_id===e.person_id||!ownShift(db,subject,s,d))continue;
  for(const g of rows(db,"SELECT * FROM lc81_grant WHERE employment_id=? AND state='active'",[subject.id])){
   if(principal(db,g,subject,s,d,until,roleId))candidates.push({kind:'substitute',shift_binding_id:b.id,reporting_id:link.id,principal_grant_id:g.id});
  }
 }
 return candidates.length===1?candidates[0]:null;
}
export function recordShiftBasis(db,id,b){
 must(b&&isId(id),422,'Нет подтверждённого основания сменного доступа');
 db.run(schema);db.run('INSERT INTO '+table+' VALUES(?,?,?,?,?)',[id,b.shift_binding_id,b.kind,b.reporting_id,b.principal_grant_id]);
}
export function shiftGrantEffective(db,g,e,d){
 const s=g.scope,b=shiftBasisRecord(db,g.id),active=shiftUnitAt(db,s?.unit_id,s?.shift_id,d);
 if(!b||!validShiftBoundary(db,s,d)||active?.id!==b.shift_binding_id||!exactEmployee(db,e,d)||e.unit_id!==s.unit_id)return false;
 if(b.kind==='own')return ownShift(db,e,s,d);
 const l=reporting(db,b.reporting_id),source=one(db,'SELECT * FROM lc81_grant WHERE id=?',[b.principal_grant_id]),subject=l&&employment(db,l.subject_employment_id);
 return !!l&&l.manager_employment_id===e.id&&!!l.valid_to&&period(l,d)&&!!g.valid_to&&!!confirmedRegime(db,e.id)&&principal(db,source,subject,s,d,d,g.role_id);
}
// Choices are computed for an already-authorized employee. Return only
// local shift labels and the last usable day, not the principal's credentials.
export function shiftChoicesFor(db,e,d){
 if(!e||!exists(db,'lc9_shift_unit'))return [];
 const candidates=rows(db,'SELECT * FROM lc9_shift_unit WHERE unit_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[e.unit_id,d,d]);
 const out=[];
 for(const b of candidates){
  const scope={kind:'shift',unit_id:e.unit_id,shift_id:b.shift_id},basis=chooseShiftBasis(db,e.id,scope,d,d);
  if(!basis)continue;
  let max=[end(e),end(b)].sort()[0];
  if(basis.kind==='substitute'){
   const link=reporting(db,basis.reporting_id),g=one(db,'SELECT * FROM lc81_grant WHERE id=?',[basis.principal_grant_id]),r=one(db,'SELECT * FROM role_assignment WHERE id=?',[g.assignment_id]),source=employment(db,g.employment_id);
   max=[max,end(link),end(g),end(r),end(source)].sort()[0];
  }
  out.push({shift_id:b.shift_id,unit_id:b.unit_id,name:one(db,'SELECT name FROM work_shift WHERE id=?',[b.shift_id])?.name??b.local_code,local_code:b.local_code,kind:basis.kind,valid_to:max===MAX?null:max});
 }
 return out.sort((a,b)=>a.local_code.localeCompare(b.local_code)||a.shift_id.localeCompare(b.shift_id));
}
export function checkShiftGrantIntegrity(db){
 const query="SELECT * FROM lc81_grant WHERE json_extract(scope_json,'$.kind')='shift'";
 for(const g of rows(db,query)){
  const s=JSON.parse(g.scope_json),b=shiftBasisRecord(db,g.id);
  if(s?.kind!=='shift'){must(!b,503,'Повреждена привязка сменного доступа');continue}
  const link=b&&one(db,'SELECT * FROM lc9_shift_unit WHERE id=?',[b.shift_binding_id]),e=employment(db,g.employment_id);
  must(b&&link&&isId(s.unit_id)&&isId(s.shift_id)&&Object.keys(s).length===3&&link.shift_id===s.shift_id&&link.unit_id===s.unit_id&&e?.unit_id===s.unit_id,503,'Повреждена область сменного доступа');
  if(b.kind==='own')must(e.shift_id===s.shift_id&&!b.reporting_id&&!b.principal_grant_id,503,'Повреждена собственная смена');
  else{
   const r=reporting(db,b.reporting_id),p=one(db,'SELECT * FROM lc81_grant WHERE id=?',[b.principal_grant_id]),pb=p&&shiftBasisRecord(db,p.id),ps=p&&JSON.parse(p.scope_json);
   must(b.kind==='substitute'&&r?.manager_employment_id===e.id&&r.subject_employment_id===p?.employment_id&&pb?.kind==='own'&&ps?.kind==='shift'&&ps.unit_id===s.unit_id&&ps.shift_id===s.shift_id&&date(g.valid_to),503,'Повреждено основание замещения');
  }
 }
 if(exists(db,table))for(const b of rows(db,'SELECT grant_id FROM '+table))must(one(db,"SELECT id FROM lc81_grant WHERE id=? AND json_extract(scope_json,'$.kind')='shift'",[b.grant_id]),503,'Нет назначения сменного доступа');
}
