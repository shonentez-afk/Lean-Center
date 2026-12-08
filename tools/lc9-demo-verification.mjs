// Readback scopes must use the synthetic enterprise's as-of date, not the end of its month.
import assert from 'node:assert/strict';
import {metricScopeValid} from '../src/modules/training/metric-catalog.js';
export const dashboardRoles=Object.freeze(['unit_head','line_manager','internal_trainer','production_head','production_director','commercial_director','director','twi_portal_head','chief_engineer','safety_head']);
// Cabinet roots are presentation/readback scopes, not the underlying grants.
// Chief engineer retains the factory signing appointment. Only the dashboard
// starts at the employee's engineering service, independently of other roles.
export function expectedDashboardChoiceKeys(person,unitId,site){
 return person.roles.filter(r=>dashboardRoles.includes(r.key)).map(r=>{
  const root=r.key==='chief_engineer'?unitId(person.unit):r.area==='SITE'?site:unitId(r.area);
  assert(root,'Missing synthetic dashboard root');
  return 'LC81_TWI_'+r.key.toUpperCase()+'|'+root;
 }).sort();
}
export function chiefServiceReadback(choice,expectedRoot,expectedUnits,expectedGrant){
 assert.equal(choice.profile,'LC81_TWI_CHIEF_ENGINEER','Chief service profile');
 assert.equal(choice.unit_id,expectedRoot,'Chief dashboard service root');
 assert.equal(choice.grant_id,expectedGrant,'Original engineering signing grant identity');
 assert.deepEqual(choice.units.map(u=>u.id).sort(),[...expectedUnits].sort(),'Chief dashboard exact departments');
 return {total:choice.units.length,signingGrantPreserved:true};
}
export function dashboardScope(choice,day){
 const scope={grant_id:choice.grant_id,unit_id:'',from:day.slice(0,7)+'-01',to:day};
 assert(choice.grant_id&&metricScopeValid({...scope,day}),'Invalid demo readback scope');
 return scope;
}
export function instructorReadback(view,evidence,expected){
 const section=view.sections.find(s=>s.id==='instructors');
 assert(section?.availability==='available','Instructor cohort not fully readable');
 assert.equal(section.total,expected.length,'Instructor cohort total');
 assert.equal(evidence.total,expected.length,'Instructor evidence total');
 assert.equal(evidence.items.length,expected.length,'Instructor evidence rows');
 const byId=new Map(evidence.items.map(x=>[x.person_id,x]));
 assert.equal(byId.size,expected.length,'Duplicate instructor evidence');
 for(const row of expected){const actual=byId.get(row.person_id);assert(actual,'Expected instructor missing');if(row.status)assert.equal(actual.status,row.status,row.login+' status');}
 const statuses=Object.fromEntries(['overdue','no_fact','no_assignment','fact'].map(k=>[k,evidence.items.filter(x=>x.status===k).length]));
 for(const [k,n] of Object.entries(statuses))assert.equal(section.statuses.find(s=>s.key===k)?.count,n,k+' summary/evidence');
 return {total:section.total,statuses};
}
export function roiReadback(view,mine,review,registered){
 assert.deepEqual(view.currencies,[{currency:'RUB',count:2,gross:14000000,recurring:0,investment:7500000,net:6500000}]);
 assert.deepEqual(view.draft_currencies,[{currency:'RUB',count:1,gross:7000000,recurring:0,investment:2500000,net:4500000}]);
 for(const q of [mine,review]){assert.equal(q.total,1);assert.equal(q.items.length,1);assert.equal(q.items[0].effect_id,registered);assert.equal(q.items[0].net_minor,4500000);}
 assert.equal(mine.items[0].id,review.items[0].id);
 return {confirmed_count:2,confirmed_net_minor:6500000,pending_count:1,pending_net_minor:4500000};
}


// Actual leadership evidence on the five named shifts. Join by domain IDs
// returned by the writer; no identity/name guessing or browser-time filtering.
export function shiftTrainingReadback(view,evidence,expected){
 const section=view.sections.find(s=>s.id==='shift_training');
 assert(section?.availability==='available','Shift training section restricted');
 const rows=Object.values(expected).flatMap(x=>x.rows);
 const byId=new Map(evidence.items.map(x=>[x.key,x]));
 assert.equal(section.total,rows.length,'Shift training total');
 assert.equal(evidence.total,rows.length,'Shift evidence total');
 assert.equal(evidence.items.length,rows.length,'Shift evidence rows');
 assert.equal(byId.size,rows.length,'Duplicate shift training evidence');
 assert.equal(new Set(rows.map(x=>x.id)).size,rows.length,'Duplicate expected shift assignment');
 for(const [key,group] of Object.entries(expected)){
  for(const row of group.rows){
   const actual=byId.get(row.id);
   assert(actual,key+' expected assignment missing: '+row.key);
   assert.equal(actual.source?.type,'training',row.key);
   assert.equal(actual.source?.id,row.id,row.key);
   assert.equal(actual.unit_id,group.unit_id,row.key+' unit');
   assert.equal(actual.person_id,row.person_id,row.key+' learner');
   assert.equal(actual.status,row.status,row.key+' status');
  }
 }
 for(const k of ['fact','no_fact','overdue'])assert.equal(section.statuses.find(s=>s.key===k)?.count,rows.filter(x=>x.status===k).length,k+' shift total');
 const activities=view.activity.filter(x=>x.cohort.kind==='shift');
 assert.equal(activities.length,Object.keys(expected).length,'Unexpected number of shift activity cohorts');
 const result={};
 for(const [key,group] of Object.entries(expected)){
  const a=activities.filter(x=>x.cohort.shift_id===group.shift_id&&x.cohort.unit_id===group.unit_id);
  assert.equal(a.length,1,key+' activity cohort');
  assert.equal(a[0].availability,'available',key+' activity restricted');
  const statuses=Object.fromEntries(['overdue','no_fact','fact'].map(k=>[k,group.rows.filter(x=>x.status===k).length]));
  for(const [k,n] of [['training_late',statuses.overdue],['actual_instructions',statuses.fact]]){
   const m=a[0].metrics.find(x=>x.key===k);assert(m,key+' missing '+k);assert.equal(m.value,n,key+' '+k);assert.equal(m.records,n,key+' '+k+' record count');
  }
  result[key]={statuses,actual_instructions:statuses.fact,training_late:statuses.overdue};
 }
 return result;
}
