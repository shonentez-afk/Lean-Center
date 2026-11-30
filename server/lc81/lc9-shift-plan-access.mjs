// LC9.3C2B: restricted adapter for the three shift-plan endpoints ONLY.
// Never publish these internal capabilities in the session or reuse this
// adapter for assignment creation, generic detail, assessment or export.
import {one,rows,isId} from '../../src/core/primitives.js';
import {shiftWorkspaceGrants} from './lc9-shift-workspace.mjs';
import {shiftBasisRecord} from './lc9-shift-grants.mjs';
import {shiftDirectoryAllows} from './lc9-shift-boundary.mjs';
import {confirmedRegime} from './lc9-org-links.mjs';
import {trainingAssignmentResource} from './read-policy.mjs';
import {PilotError} from '../lc74-store.mjs';
import {productionPlans,createProductionPlan,approveProductionPlan} from './training-commands.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export function shiftPlanAccess(db,c,base,grantId){
 if(!isId(grantId)||!c.personId||c.bootstrap)return null;
 const scope=shiftWorkspaceGrants(db,c).find(x=>x.grant_id===grantId);
 const grant=c.security.grants.find(x=>x.id===grantId);
 const policy=grant&&c.security.policies.find(x=>x.role_id===grant.role_id&&x.revision===grant.policy_revision);
 if(!scope||!grant||!policy?.permissions.includes('lc9.shift.plan'))return null;
 const binding=shiftBasisRecord(db,grantId),principalGrant=binding?.kind==='substitute'?one(db,'SELECT * FROM lc81_grant WHERE id=?',[binding.principal_grant_id]):grant;
 const principal=principalGrant&&one(db,'SELECT person_id FROM person_assignment WHERE id=?',[principalGrant.employment_id]);
 if(!principal)return null;
 const boundary={kind:'shift',unit_id:scope.unit_id,shift_id:scope.shift_id},canSign=policy.permissions.includes('lc9.shift.approve');
 function member(id,day=c.day){
  if(!shiftDirectoryAllows(db,boundary,'person.read_directory',id,day))return false;
  const es=rows(db,"SELECT id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[id,day,day]);
  return es.length===1&&confirmedRegime(db,es[0].id)==='shift';
 }
 function local(id){
  if(!isId(id))return false;
  const t=one(db,'SELECT * FROM training_assignment WHERE id=?',[id]);
  if(!t?.source_sha256||!member(t.trainee_id)||!member(t.trainee_id,t.assigned_on)||t.shift_id&&t.shift_id!==scope.shift_id)return false;
  const op=one(db,'SELECT unit_id FROM operation WHERE id=? AND archived=0',[t.operation_id]),r=trainingAssignmentResource(db,t.id,c.day,[],t.assigned_on);
  return op?.unit_id===scope.unit_id&&!!r&&r.units.length>0&&r.units.every(u=>u===scope.unit_id)&&(!r.participantUnits||r.participantUnits.length>0&&r.participantUnits.every(u=>u===scope.unit_id));
 }
 const read=(action,id)=>{
  if(action==='training.read')return local(id)?{data:{id}}:null;
  if(['person.read_basic','person.read_directory'].includes(action))return member(id)?{data:one(db,'SELECT id,display_name FROM person WHERE id=?',[id])}:null;
  if(action==='org.read'&&id===scope.unit_id)return {data:{name:scope.unit}};
  return null;
 };
 const allows=(action,id)=>local(id)&&(['training.detail','training.create'].includes(action)||action==='training.approve_responsible'&&canSign);
 return {...base,permissions:['training.read','training.detail','training.create',...(canSign?['training.approve_responsible']:[])],read,allows,scope:allows,shiftMember:member,shiftLocalAssignment:local,planInstructorVisible:t=>member(t.mentor_id)&&member(t.mentor_id,t.assigned_on),shiftAuthority:{grant_id:grantId,unit_id:scope.unit_id,shift_id:scope.shift_id,principal_id:principal.person_id,principal_employment_id:principalGrant.employment_id,basis:binding.kind}};
}
function authorized(db,c,base,grantId){
 const a=shiftPlanAccess(db,c,base,grantId);must(a,403,'Нет действующего полномочия на план выбранной смены');return a;
}
export function shiftPlanView(db,c,base,grantId){
 const a=authorized(db,c,base,grantId),v=productionPlans(db,a);
 return {...v,scope:a.shiftAuthority.basis,can_sign:a.permissions.includes('training.approve_responsible')};
}
export function shiftPlanCreate(db,c,base,f){
 must(exact(f,['grant_id','plan']),400,'Неверные поля сменного плана');
 return createProductionPlan(db,authorized(db,c,base,f.grant_id),f.plan);
}
export function shiftPlanApprove(db,c,base,f){
 must(exact(f,['grant_id','id','note']),400,'Неверные поля согласования смены');
 return approveProductionPlan(db,authorized(db,c,base,f.grant_id),{id:f.id,kind:'responsible',note:f.note});
}
