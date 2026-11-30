// LC9.3C2B2: dedicated, least-privilege matrix planning context.
// No generic directory/assessment/training grant is added to the account.
// Selected instructor names are a minimal operation-specific choice, not
// permission to read that instructor's personnel card or other assignments.
import {one,rows,isId} from '../../src/core/primitives.js';
import {activeAuthorizations,authorizationValid} from '../../src/modules/training/domain.js';
import {variants} from '../../src/modules/training/training-facts.js';
import {readManagerProjection,assessmentResource,trainingResource} from './read-policy.mjs';
import {matrixTrainingCandidates,validateMatrixTrainingBasis,currentMonthlyMatrixId,monthlyMatrixNeeds,monthlyMatrixTrainingContext} from './lc9-training-planning.mjs';
import {scopedMatrixSelection} from './matrix-scoped.mjs';
import {shiftPlanAccess} from './lc9-shift-plan-access.mjs';
import {productionScope} from './lc9-production-plan-scope.mjs';
import {CREATE_FIELDS,resolveTrainingCreate} from './training-commands.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const keys=['trainee_id','operation_id','revision_id','skill_id','scale_id','target_level','matrix_basis'];
export const SHIFT_BATCH_MAX=40;
function context(db,c,base,grantId,chosen=null){
 const a=shiftPlanAccess(db,c,base,grantId);must(a,403,'Нет действующего полномочия на план выбранной смены');
 const s=a.shiftAuthority,day=a.day,member=(id,d=day)=>a.shiftMember(id,d);
 const op=id=>isId(id)&&!!one(db,'SELECT id FROM operation WHERE id=? AND unit_id=? AND archived=0',[id,s.unit_id]);
 const skill=id=>isId(id)&&!!one(db,'SELECT s.id FROM skill s JOIN operation o ON o.id=s.operation_id WHERE s.id=? AND s.archived=0 AND o.archived=0 AND o.unit_id=?',[id,s.unit_id]);
 const inUnit=r=>!!r&&r.units?.length>0&&r.units.every(u=>u===s.unit_id)&&(!r.participantUnits||r.participantUnits.length>0&&r.participantUnits.every(u=>u===s.unit_id));
 const validAssessment=id=>{
  const v=isId(id)&&one(db,'SELECT * FROM assessment_session WHERE id=?',[id]);
  return !!v&&member(v.person_id)&&member(v.person_id,String(v.assessed_at||'').slice(0,10))&&inUnit(assessmentResource(db,v,day))&&(!v.assignment_id||a.shiftLocalAssignment(v.assignment_id));
 };
 const teacher=(id,operationId,on=day)=>isId(id)&&op(operationId)&&inUnit(trainingResource(db,operationId,[id],day,on));
 const organization=(id,operationId,on=day)=>{
  if(id===a.personId||!member(id)||!member(id,on)||!op(operationId))return false;
  const b=productionScope(db,{trainee_id:id,operation_id:operationId,assigned_on:on,shift_id:s.shift_id},day);
  return b.kind==='managed'&&b.mode==='shift'&&b.unit_id===s.unit_id&&b.shift_id===s.shift_id;
 };
 const project=(action,id)=>readManagerProjection(db,c.site,action,id,day);
 const read=(action,id)=>{
  if(action==='person.read_basic'||action==='person.read_directory'){
   if(member(id)||chosen?.person_id===id&&teacher(id,chosen.operation_id))return {data:one(db,'SELECT id,display_name FROM person WHERE id=?',[id])};
   return null;
  }
  if(action==='org.read')return a.read(action,id);
  if(action==='operation.read')return op(id)?project(action,id):null;
  if(action==='skill.read')return skill(id)?project(action,id):null;
  if(action==='requirement.read'){
   const r=isId(id)&&one(db,'SELECT skill_id FROM role_requirement WHERE id=?',[id]);
   return r&&skill(r.skill_id)?project(action,id):null;
  }
  if(action==='scale.read')return project(action,id);
  if(action==='sop.read_effective'){
   const r=isId(id)&&one(db,"SELECT d.operation_id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=? AND r.state='effective' AND d.kind='sop' AND d.archived=0",[id]);
   return r&&op(r.operation_id)?project(action,id):null;
  }
  if(action==='assessment.read')return validAssessment(id)?project(action,id):null;
  return null;
 };
 const allows=(action,id,r)=>{
  if(!inUnit(r))return false;
  if(action==='matrix.read')return id===s.unit_id||member(id);
  if(action==='assessment.detail')return validAssessment(id);
  if(action==='training.create'||action==='training.read')return id===s.unit_id||op(id);
  return false;
 };
 return {...a,permissions:['training.create','training.read','training.detail','matrix.read','skill.read','requirement.read','assessment.read','assessment.detail'],read,allows,scope:allows,teacher,organization,matrixCandidateAllowed:(p,skill)=>organization(p.id,skill.operation_id),
  monthlySelection:id=>scopedMatrixSelection(db,c,base,{kind:'shift',grant_id:grantId,id}),
  monthlyGoalAllowed:(plan,resource)=>!!plan&&member(plan.person_id)&&member(plan.person_id,plan.start_on)&&inUnit(resource)};

}
export function shiftMatrixCandidates(db,c,base,grantId,page){
 const a=context(db,c,base,grantId);
 const id=currentMonthlyMatrixId(db,a.shiftAuthority.unit_id,a.day);
 return id?monthlyMatrixNeeds(db,a,id,page):matrixTrainingCandidates(db,a,a.shiftAuthority.unit_id,page);
}
export function shiftMatrixOptions(db,c,base,f){
 must(exact(f,['grant_id','selection'])&&exact(f.selection,keys),400,'Неверный выбор из матрицы');
 const a=context(db,c,base,f.grant_id),r=f.selection;
 must(a.organization(r.trainee_id,r.operation_id),403,'Сотрудник не входит в подтверждённый состав смены');
 must(!currentMonthlyMatrixId(db,a.shiftAuthority.unit_id,a.day)||r.matrix_basis?.kind==='monthly',409,'Утверждён месячный лист; обновите подбор из него');
 validateMatrixTrainingBasis(db,a,r);
 const operation=a.read('operation.read',r.operation_id).data,sop=a.read('sop.read_effective',r.revision_id).data,skill=a.read('skill.read',r.skill_id).data,scale=a.read('scale.read',r.scale_id).data;
 const mentors=activeAuthorizations(db,r.operation_id,a.day).filter(x=>x.person_id!==r.trainee_id&&a.teacher(x.person_id,r.operation_id)).map(x=>({id:x.id,person_id:x.person_id,name:one(db,'SELECT display_name FROM person WHERE id=?',[x.person_id]).display_name}));
 return {day:a.day,operations:[operation],people:[{id:r.trainee_id,name:a.read('person.read_basic',r.trainee_id).data.display_name}],mentors,revisions:[{id:r.revision_id,title:sop.title,steps:one(db,'SELECT count(*) n FROM document_step WHERE revision_id=?',[r.revision_id]).n}],skills:[skill],scales:[{id:r.scale_id,name:scale.name,levels:rows(db,'SELECT value,label FROM rating_level WHERE scale_id=? AND value=?',[r.scale_id,r.target_level])}],variants,scenarios:{}};
}
export function resolveShiftMatrixBatch(db,c,base,f){
 must(exact(f,['grant_id','inputs'])&&Array.isArray(f.inputs)&&f.inputs.length>=1&&f.inputs.length<=SHIFT_BATCH_MAX&&f.inputs.every(i=>exact(i,[...CREATE_FIELDS,'scenario','matrix_basis'])&&i.scenario==='development'&&isId(i.trainee_id)&&isId(i.skill_id)&&isId(i.authorization_id)&&isId(i.operation_id)),400,'Укажите от 1 до 40 назначений из матрицы');
 must(new Set(f.inputs.map(i=>i.trainee_id+':'+i.skill_id)).size===f.inputs.length,400,'Один сотрудник и навык повторяются в составе');
 const preliminary=context(db,c,base,f.grant_id);
 const current=currentMonthlyMatrixId(db,preliminary.shiftAuthority.unit_id,preliminary.day),monthly=f.inputs.filter(i=>i.matrix_basis?.kind==='monthly');
 must(!current&&!monthly.length||current&&monthly.length===f.inputs.length&&monthly.every(i=>i.matrix_basis.matrix_id===current),409,'Утверждён месячный лист; обновите подбор из него');
 const shared=current?monthlyMatrixTrainingContext(db,preliminary,current):null;
 return f.inputs.map(i=>{
  must(preliminary.organization(i.trainee_id,i.operation_id,i.assigned_on),403,'Сотрудник вне подтверждённой области смены на дату начала');
  const auth=one(db,'SELECT * FROM mentor_authorization WHERE id=? AND operation_id=?',[i.authorization_id,i.operation_id]);
  must(auth&&auth.person_id!==i.trainee_id&&authorizationValid(db,auth.id,preliminary.day)&&preliminary.teacher(auth.person_id,i.operation_id,i.assigned_on),403,'Инструктор недоступен для этой операции');
  const a=context(db,c,base,f.grant_id,auth);if(shared)a.monthlyTrainingContext=shared;
  const resolved=resolveTrainingCreate(db,i,a);
  resolved.payload.shift_id=a.shiftAuthority.shift_id;
  return {resolved,access:a};
 });
}
