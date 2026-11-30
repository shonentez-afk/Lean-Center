// LC9.2E3. A receiving manager cannot read a foreign employee by tab number.
// Two independent, live unit grants authorize only this particular transfer.
import {one,rows,isId,uuid,foldKey} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {requireTransferRegime,datedShiftChoices} from './lc9-org-links.mjs';
import {canReleaseEmployment,transferReview,commitAuthorizedEmploymentTransfer} from './personnel-commands.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const note=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
const refs=[['profession_id','profession','profession.read'],['position_id','position','position.read'],['shift_id','work_shift','shift.read']];
const fields=['employee_code','unit_id','profession_id','position_id','shift_id','valid_from','mode','workplace_ids','reason'];
const schema="CREATE TABLE IF NOT EXISTS lc9_transfer_request(id TEXT PRIMARY KEY,requester_account_id TEXT NOT NULL REFERENCES lc81_account(id),target_grant_id TEXT NOT NULL REFERENCES lc81_grant(id),target_policy_revision INTEGER NOT NULL,unit_id TEXT NOT NULL REFERENCES org_unit(id),payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),source_employment_id TEXT REFERENCES person_assignment(id),source_revision INTEGER,created_at TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('pending','approved','rejected','cancelled')),rev INTEGER NOT NULL CHECK(rev>0),decided_by TEXT REFERENCES lc81_account(id),decided_at TEXT,decision_note TEXT,new_employment_id TEXT REFERENCES person_assignment(id))";
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_transfer_request'");
const all=db=>exists(db)?rows(db,'SELECT * FROM lc9_transfer_request ORDER BY created_at DESC,id'):[];
const find=(db,id)=>isId(id)&&exists(db)?one(db,'SELECT * FROM lc9_transfer_request WHERE id=?',[id]):null;
const live=(db,t,id)=>isId(id)&&one(db,'SELECT id FROM '+t+' WHERE id=? AND archived=0',[id]);
const name=(db,t,id)=>id?one(db,'SELECT name FROM '+t+' WHERE id=?',[id])?.name??null:null;
function validPayload(f){
 return exact(f,fields)&&note(f.employee_code)&&isId(f.unit_id)&&refs.every(([k])=>f[k]===null||isId(f[k]))&&date(f.valid_from)&&['day_5_2','shift'].includes(f.mode)&&Array.isArray(f.workplace_ids)&&f.workplace_ids.length<=32&&f.workplace_ids.every(isId)&&new Set(f.workplace_ids).size===f.workplace_ids.length&&note(f.reason);
}
function payload(f){return {employee_code:f.employee_code.trim(),unit_id:f.unit_id,profession_id:f.profession_id,position_id:f.position_id,shift_id:f.shift_id,valid_from:f.valid_from,mode:f.mode,workplace_ids:[...f.workplace_ids].sort(),reason:f.reason.trim()}}
function verifyTarget(db,a,f,pinned=null){
 must(a?.personId&&f.valid_from>=a.day,409,'Проверьте срок и действующие полномочия принимающего руководителя');
 const extra=refs.filter(([k])=>f[k]!==null).map(v=>v[2]);
 if(f.workplace_ids.length)extra.push('workplace.read');
 const g=a.receivingGrant(f.unit_id,extra,pinned?.target_grant_id??null);
 must(g&&(!pinned||g.policyRevision===pinned.target_policy_revision),403,'Нет действующего единого полномочия на принимающее подразделение и выбранные справочники');
 for(const [k,t] of refs)must(f[k]===null||live(db,t,f[k]),422,'Кадровый справочник недоступен');
 requireTransferRegime(db,f);
 for(const id of f.workplace_ids){
  const w=a.read('workplace.read',id)?.data;
  must(w&&w.unit_id===f.unit_id,403,'Рабочее место недоступно в выбранном подразделении');
 }
 return g;
}
function sourceAtRequest(db,a,f){
 const matching=rows(db,'SELECT id,employee_code FROM person WHERE archived=0').filter(p=>foldKey(p.employee_code)===foldKey(f.employee_code));
 if(matching.length!==1||matching[0].id===a.personId)return null;
 const e=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[matching[0].id,a.day,a.day]);
 if(e.length!==1||e[0].unit_id===f.unit_id||e[0].valid_to!==null||one(db,'SELECT id FROM person_assignment WHERE person_id=? AND valid_from>?',[e[0].person_id,e[0].valid_from]))return null;
 return e[0];
}
function release(db,a,r){
 if(!a.personId||r.requester_account_id===a.accountId||!r.source_employment_id)return null;
 const old=one(db,'SELECT * FROM person_assignment WHERE id=?',[r.source_employment_id]);
 return old&&old.unit_id!==r.unit_id&&canReleaseEmployment(db,a,old)?old:null;
}
export function receivingUnits(db,a){
 return a.personId?rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>a.receivingGrant(x.id)):[];
}
export function transferRequests(db,a){
 const units=receivingUnits(db,a);
 must(units.length,403,'Кадровые запросы недоступны');
 const unitIds=units.map(u=>u.id),references={},reference_units={},shift_choices=[];
 for(const [key,t,action] of refs){
  reference_units[key]=unitIds.filter(u=>a.receivingGrant(u,[action]));
  let choices=reference_units[key].length?rows(db,'SELECT id,name FROM '+t+' WHERE archived=0 ORDER BY name,id'):[];
  if(key==='shift_id'){
   shift_choices.push(...datedShiftChoices(db,reference_units[key],choices.map(x=>x.id)));
   const ids=new Set(shift_choices.map(x=>x.shift_id));choices=choices.filter(x=>ids.has(x.id));
  }
  references[key]=choices;
 }
 const workplace_choices=rows(db,'SELECT id,unit_id FROM workplace WHERE archived=0 ORDER BY name,id').flatMap(w=>{
  const v=unitIds.includes(w.unit_id)&&a.receivingGrant(w.unit_id,['workplace.read'])&&a.read('workplace.read',w.id);
  return v?[{id:w.id,unit_id:w.unit_id,name:v.data.name,code:v.data.code}]:[];
 });
 const items=all(db).flatMap(r=>{
  const p=JSON.parse(r.payload_json),out=r.requester_account_id===a.accountId&&unitIds.includes(r.unit_id),old=!out&&r.state==='pending'?release(db,a,r):null;
  if(!out&&!old)return [];
  // The receiving side only sees its own submitted fields and the decision
  // state. Never return the old card, old unit, match flag or review to it.
  const allowed=action=>!out||!!a.receivingGrant(p.unit_id,[action]);
  const v={id:r.id,rev:r.rev,direction:out?'outgoing':'incoming',state:r.state,created_at:r.created_at,employee_code:p.employee_code,unit_id:p.unit_id,unit:name(db,'org_unit',p.unit_id),profession:allowed('profession.read')?name(db,'profession',p.profession_id):null,position:allowed('position.read')?name(db,'position',p.position_id):null,shift:allowed('shift.read')?name(db,'work_shift',p.shift_id):null,mode:p.mode,valid_from:p.valid_from,workplace_names:allowed('workplace.read')?p.workplace_ids.map(id=>name(db,'workplace',id)).filter(Boolean):[],reason:p.reason,can_cancel:out&&r.state==='pending'};
  if(!old)return [v];
  const person=one(db,'SELECT display_name FROM person WHERE id=?',[old.person_id]);
  return [{...v,person_name:person.display_name,source_unit:name(db,'org_unit',old.unit_id),can_decide:true,can_approve:old.rev===r.source_revision&&p.valid_from>=a.day&&p.valid_from>old.valid_from,review:transferReview(db,a,old.person_id)}];
 });
 return {day:a.day,units,references,reference_units,shift_choices,workplace_choices,items};
}
export function requestEmploymentTransfer(db,a,f){
 must(validPayload(f),400,'Укажите табельный номер, принимающее подразделение, график, дату и основание');
 const p=payload(f),g=verifyTarget(db,a,p),json=JSON.stringify(p);
 const prior=all(db).find(r=>r.state==='pending'&&r.requester_account_id===a.accountId&&r.unit_id===p.unit_id&&foldKey(JSON.parse(r.payload_json).employee_code)===foldKey(p.employee_code));
 if(prior){must(prior.payload_json===json,409,'Запрос уже существует; отмените его перед изменением');return {id:prior.id,rev:prior.rev,state:'pending'}}
 const source=sourceAtRequest(db,a,p),id=uuid();db.run(schema);
 db.run("INSERT INTO lc9_transfer_request(id,requester_account_id,target_grant_id,target_policy_revision,unit_id,payload_json,source_employment_id,source_revision,created_at,state,rev) VALUES(?,?,?,?,?,?,?,?,?,'pending',1)",[id,a.accountId,g.grantId,g.policyRevision,p.unit_id,json,source?.id??null,source?.rev??null,a.at]);
 a.audit('lc9.employment.request',id);
 return {id,rev:1,state:'pending'};
}
export function changeEmploymentRequest(db,a,f,{contextFor,site}){
 must(exact(f,['id','expected_revision','command','note'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>0&&['approve','reject','cancel'].includes(f.command)&&note(f.note),400,'Неверные поля решения');
 const r=find(db,f.id);
 if(f.command==='cancel')must(r&&r.requester_account_id===a.accountId&&a.receivingGrant(r.unit_id),404,'Запрос недоступен');
 else must(r&&r.state==='pending'&&release(db,a,r),404,'Запрос недоступен');
 must(r.state==='pending'&&r.rev===f.expected_revision,409,'Запрос изменился');
 let moved=null;
 if(f.command==='approve'){
  const old=release(db,a,r),p=JSON.parse(r.payload_json),target=contextFor(r.requester_account_id);
  must(old&&old.rev===r.source_revision&&p.valid_from>old.valid_from&&p.valid_from>=a.day,409,'Кадровое основание или дата изменились');
  must(target?.personId&&target.personId!==old.person_id&&target.personId!==a.personId,403,'Нужны два независимых ответственных');
  verifyTarget(db,target,p,r);
  moved=commitAuthorizedEmploymentTransfer(db,a,old,p,site,true);
 }
 const state={approve:'approved',reject:'rejected',cancel:'cancelled'}[f.command];
 db.run('UPDATE lc9_transfer_request SET state=?,rev=rev+1,decided_by=?,decided_at=?,decision_note=?,new_employment_id=? WHERE id=?',[state,a.accountId,a.at,f.note.trim(),moved?.id??null,r.id]);
 a.audit('lc9.employment.request.'+f.command,r.id);
 return {id:r.id,rev:r.rev+1,state};
}
export function checkTransferRequestsIntegrity(db){
 for(const r of all(db)){
  const p=JSON.parse(r.payload_json);
  must(validPayload(p)&&p.unit_id===r.unit_id&&Number.isSafeInteger(r.target_policy_revision)&&r.target_policy_revision>0&&Number.isSafeInteger(r.rev)&&r.rev>=1&&((r.source_employment_id===null&&r.source_revision===null)||(isId(r.source_employment_id)&&Number.isSafeInteger(r.source_revision)&&r.source_revision>0)),503,'Повреждён кадровый запрос');
  must(r.state==='pending'?r.rev===1&&!r.decided_by&&!r.decided_at&&!r.new_employment_id:r.rev===2&&!!r.decided_by&&!!r.decided_at&&note(r.decision_note)&&((r.state==='approved')===!!r.new_employment_id),503,'Повреждено решение кадрового запроса');
  if(r.state==='approved'){
   const source=one(db,'SELECT * FROM person_assignment WHERE id=?',[r.source_employment_id]),dest=one(db,'SELECT * FROM person_assignment WHERE id=?',[r.new_employment_id]);
   must(source&&dest&&source.person_id===dest.person_id&&dest.unit_id===p.unit_id&&dest.valid_from===p.valid_from&&source.unit_id!==dest.unit_id&&r.decided_by!==r.requester_account_id,503,'Повреждена история согласованного перевода');
  }
 }
}
