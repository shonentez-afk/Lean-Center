// D4.2: twelve months of ordinary TWI, independent personnel histories,
// real native training facts and planned L1 audits. No preparation documents.
import assert from 'node:assert/strict';
import {one,rows} from '../src/core/db.js';
import {makeSop,assertNoLegacyTwi} from './lc4-fixture.mjs';
import {progressFor,CORPORATE_SCALE_NAME,CORPORATE_SCALE_LEVELS} from '../src/modules/training/domain.js';
import {PRACTICAL_V03} from '../src/modules/training/standard-v03.js';
import {RC1_CRITERIA} from '../src/modules/training/builtin-forms.js';
const plus=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
export async function seedAnnualTwi(f,months,{unitB}){
 const db=f.w.working,save=f.save,items=[];
 assertNoLegacyTwi(db);
 f.advanceTo(months[0]);
 const practicalMethod=(await save('checklist_version',PRACTICAL_V03)).entity_id;
 const auditMethod=(await save('checklist_version',{format:'lean-audit-checklist-v1',title:'Аудит 1-го уровня',source_sha256:'d'.repeat(64),criteria:RC1_CRITERIA.map(({rc1_id,...q})=>q)})).entity_id;
 const scale=f.w.edit('rating_scale',null,{name:CORPORATE_SCALE_NAME,version_no:'1',levels:CORPORATE_SCALE_LEVELS.map(([n,s])=>n+': '+s).join('\n')});
 const category=one(db,'SELECT category_id FROM skill WHERE id=?',[f.skill]).category_id;
 const operation=f.w.edit('operation',null,{unit_id:f.unit,workplace_id:f.workplace,equipment_id:null,code:'D42-MAIN',name:'Вторая операция D4.2',criticality:'normal'});
 const skill=f.w.edit('skill',null,{category_id:category,operation_id:operation,name:'Второй навык D4.2'});
 const src=await makeSop('Вторая операция D4.2');f.sources.set(src.source.sha256,src);
 const doc=await save('document',{command:'create',code:'D42-MAIN-SOP',title:'Вторая операция D4.2',operation_id:operation,source:src.source,projection:src.projection});
 await save('document',{command:'passport',revision_id:doc.id,print_format:'portrait',changed_on:months[0]},doc.entity_id);
 for(const command of ['submit','approve','effect'])await save('document',{command,revision_id:doc.id,actor_id:f.actor,note:''},doc.entity_id);
 const auth=(await save('mentor_authorization',{person_id:f.mentor,operation_id:operation,approved_by:f.actor,valid_from:'2020-01-01',valid_to:null,...f.authorityBasis})).entity_id;
 const employment=(person_id,unit_id,valid_from,valid_to=null)=>({person_id,unit_id,profession_id:f.profession,position_id:null,shift_id:f.shift,shift_code:null,valid_from,valid_to});
 const traineeRole=one(db,"SELECT id FROM business_role WHERE code='TRAINEE'").id;
 const criteria=rows(db,'SELECT id FROM checklist_criterion WHERE version_id=? ORDER BY position',[practicalMethod]);
 assert.equal(criteria.length,11);
 assert.equal(rows(db,'SELECT id FROM checklist_criterion WHERE version_id=?',[auditMethod]).length,20);
 for(let i=0;i<months.length;i++){
  const month=months[i],day=plus(month,4),next=plus(day,1),suffix=month.slice(0,7);
  f.advanceTo(day);
  const trainee=f.w.edit('person',null,{employee_code:'D42-'+suffix,display_name:'Обучаемый '+suffix});
  let former=null;
  if(i%2){
   const oldStart=plus(day,-180);former=f.w.edit('person_assignment',null,employment(trainee,unitB,oldStart));
   f.w.edit('person_assignment',former,employment(trainee,unitB,oldStart,plus(day,-1)));
  }
  const employmentId=f.w.edit('person_assignment',null,employment(trainee,f.unit,day));
  const roleAssignment=f.w.edit('role_assignment',null,{person_id:trainee,role_id:traineeRole,valid_from:day,valid_to:null});
  const train=async(on,extra={})=>{
   const aid=await f.addAssignment({trainee_id:trainee,assigned_on:on,due_on:plus(day,5),scale_id:scale,method_version:'JI-2',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},...extra});
   await save('training_assignment',{command:'approve',responsible_id:f.actor,head_id:f.actor,approved_on:on,note:'Учебное согласование'},aid);
   const stages=progressFor(db,f.getAssignment(aid)).stages;
   for(const stage of stages.filter(q=>q.phase!=='followup'))await f.stage(aid,stage.code,{held_at:on+'T08:00'});
   const practical=(await f.assess(aid,{assessed_on:on,method_id:practicalMethod,responses:criteria.map(q=>({criterion_id:q.id,value:1,note:''}))})).entity_id;
   await f.qualify(aid,practical,{assessed_on:on});
   for(const stage of stages.filter(q=>q.phase==='followup'))await f.stage(aid,stage.code,{held_at:on+'T09:00'});
   assert.equal(f.getAssignment(aid).state,'completed');
   return aid;
  };
  let primaryAssignment=null,mainAssignment=null,auditSchedule=null;
  if(i<10){
   primaryAssignment=await train(day);
   auditSchedule=(await save('schedule_event',{assignment_id:primaryAssignment,owner_id:f.actor,due_on:day})).entity_id;
   f.advanceTo(next);
   mainAssignment=await train(next,{revision_id:doc.id,source:src.source,skill_id:skill,authorization_id:auth});
  }
  // An accepted training and competence fact do not grant admission.
  assert.equal(one(db,'SELECT count(*) n FROM admission_decision WHERE person_id=?',[trainee]).n,0);
  items.push({month,day,next,trainee,roleAssignment,employmentId,former,primaryAssignment,mainAssignment,auditSchedule});
 }
 assert.deepEqual(rows(db,'PRAGMA foreign_key_check'),[]);
 assertNoLegacyTwi(db);
 assert.equal(items.filter(x=>x.primaryAssignment&&x.mainAssignment).length,10);
 return {items,months,from:months[0],to:plus(new Date(Date.UTC(Number(months.at(-1).slice(0,4)),Number(months.at(-1).slice(5,7)),1)).toISOString().slice(0,10),-1),traineeRole,auditMethod,practicalMethod,scale,profession:f.profession,shift:f.shift,baseRevision:f.doc.id,mainRevision:doc.id};
}
