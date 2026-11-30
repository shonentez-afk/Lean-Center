// LC9.1: conservative first boundary for employee directory projections.
// A shift is a pair (unit_id, shift_id), never a shift label or a unit subtree.
// No new grant issuance or aggregate/write authorization is enabled here.
import {one,rows,isId} from '../../src/core/primitives.js';
import {shiftUnitAt} from './lc9-org-links.mjs';

const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const exact=(v,ks)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
export function validShiftBoundary(db,s,day){
 return exact(s,['kind','unit_id','shift_id'])&&s.kind==='shift'&&isId(s.unit_id)&&isId(s.shift_id)&&
  !!one(db,'SELECT id FROM org_unit WHERE id=? AND archived=0',[s.unit_id])&&
  !!shiftUnitAt(db,s.unit_id,s.shift_id,day);
}
function activeAssignment(db,person,on){
 if(!isId(person)||!date(on)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[person]))return null;
 const matches=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,on,on]);
 return matches.length===1?matches[0]:null;
}
const matches=(s,x)=>!!x&&x.unit_id===s.unit_id&&x.shift_id===s.shift_id;
// Both the current employee assignment and the historical record must be
// in the shift. Legacy shift_code alone and daytime staff never match.
// Unknown, composite, aggregate, and mutation actions are denied by design.
// The caller supplies the action/id from the protected policy, not from a
// client-controlled resource descriptor.
export function shiftDirectoryAllows(db,s,action,id,day){
 if(!validShiftBoundary(db,s,day)||!isId(id)||!date(day))return false;
 if(action==='org.read')return id===s.unit_id;
 if(action==='shift.read')return id===s.shift_id;
 if(action==='workplace.read')return !!one(db,'SELECT id FROM workplace WHERE id=? AND unit_id=? AND archived=0',[id,s.unit_id]);
 if(action==='person.read_basic'||action==='person.read_directory'){
  return matches(s,activeAssignment(db,id,day));
 }
 if(action==='employment.read'||action==='employment.detail'){
  const x=one(db,'SELECT * FROM person_assignment WHERE id=?',[id]);
  return matches(s,x)&&date(x.valid_from)&&x.valid_from<=day&&!!shiftUnitAt(db,s.unit_id,s.shift_id,x.valid_from)&&matches(s,activeAssignment(db,x.person_id,day))&&activeAssignment(db,x.person_id,x.valid_from)?.id===x.id;
 }
 if(action==='role_assignment.read'){
  const x=one(db,'SELECT * FROM role_assignment WHERE id=?',[id]);
  return !!x&&date(x.valid_from)&&x.valid_from<=day&&!!shiftUnitAt(db,s.unit_id,s.shift_id,x.valid_from)&&matches(s,activeAssignment(db,x.person_id,day))&&matches(s,activeAssignment(db,x.person_id,x.valid_from));
 }
 return false;
}
