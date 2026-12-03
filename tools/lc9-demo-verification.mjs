// Readback scopes must use the synthetic enterprise's as-of date, not the end of its month.
import assert from 'node:assert/strict';
import {metricScopeValid} from '../src/modules/training/metric-catalog.js';
export const dashboardRoles=Object.freeze(['unit_head','line_manager','internal_trainer','production_head','production_director','commercial_director','director','twi_portal_head','chief_engineer','safety_head']);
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
