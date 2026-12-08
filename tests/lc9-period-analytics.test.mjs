import test from 'node:test';
import assert from 'node:assert/strict';
import {periodAnalytics,cohortOutcome} from '../server/lc81/lc9-period-analytics.mjs';
test('period analytics: exact date, authorized unit, unique source and zero vs restricted',()=>{
 const scope={unit_ids:['u'],units:[{id:'u',name:'Unit'}]},filter={from:'2026-01-01',to:'2026-03-15'};
 const metrics=[{key:'plan',label:'Plan',field:'plan_on'},{key:'fact',label:'Fact',field:'fact_on'}];
 const row={key:'r',unit_id:'u',plan_on:'2026-01-04',fact_on:'2026-02-01',route:null};
 const source={id:'training',title:'Training',basis:'Exact dates',metrics,items:[row,{...row,key:'foreign',unit_id:'v'},{...row,key:'late',plan_on:'2026-03-16',fact_on:null}]};
 const result=periodAnalytics([source],scope,filter),m=result.view.series[0].months;
 assert.deepEqual(m.map(x=>[x.values.plan.count,x.values.fact.count]),[[1,0],[0,1],[0,0]]);
 const e=result.sections.find(s=>s.id===m[1].values.fact.id);
 assert.deepEqual(e.items.map(r=>[r.key,r.date]),[['r','2026-02-01']]);
 assert.equal(periodAnalytics([{...source,items:null}],scope,filter).view.series[0].availability,'restricted');
 assert.equal(periodAnalytics([{...source,items:[row,row]}],scope,filter).view.series[0].availability,'restricted');
 assert.equal(periodAnalytics([source],null,filter).view.scope,null);
});

test('deadline cohort partitions due rows without passing future plans or future facts',()=>{
 const day='2026-03-10';
 assert.equal(cohortOutcome({plan_on:'2026-03-02',fact_on:'2026-03-01'},day),'on_time');
 assert.equal(cohortOutcome({plan_on:'2026-03-02',fact_on:'2026-03-04'},day),'late');
 assert.equal(cohortOutcome({plan_on:'2026-03-02',fact_on:'2026-03-13'},day),'no_fact');
 assert.equal(cohortOutcome({plan_on:'2026-03-11',fact_on:null},day),null);
 assert.equal(cohortOutcome({plan_on:null,fact_on:'2026-03-01'},day),null);
});

test('all published period points reconcile unique exact source rows and unavailable is not zero',()=>{
 const scope={unit_ids:['u','v'],units:[{id:'u',name:'U'},{id:'v',name:'V'}]},f={from:'2026-09-01',to:'2026-11-30'};
 const metrics=[{key:'plan',label:'Plan',field:'plan_on'},{key:'fact',label:'Fact',field:'fact_on'}];
 const items=[{key:'a',unit_id:'u',plan_on:'2026-09-03',fact_on:'2026-10-02'},{key:'b',unit_id:'v',plan_on:'2026-11-03',fact_on:null},{key:'c',unit_id:'u',plan_on:'2026-08-03',fact_on:'2026-09-05'},{key:'foreign',unit_id:'w',plan_on:'2026-10-01',fact_on:'2026-11-01'}];
 const spec={id:'training',title:'Training',basis:'Exact dates',metrics,items};
 const {view,sections}=periodAnalytics([spec,{...spec,id:'hidden',items:null},{...spec,id:'empty',items:[]}],scope,f);
 const by=new Map(sections.map(s=>[s.id,s.items]));
 for(const s of view.series.filter(x=>x.availability==='available'))for(const m of metrics){
  const rows=by.get(s.total[m.key].id);
  assert.equal(rows.length,s.total[m.key].count);
  for(const r of [...s.months,...s.units])assert.equal(by.get(r.values[m.key].id).length,r.values[m.key].count);
  assert.deepEqual(s.months.flatMap(r=>by.get(r.values[m.key].id)).map(r=>r.key).sort(),rows.map(r=>r.key).sort());
  assert.deepEqual(s.units.flatMap(r=>by.get(r.values[m.key].id)).map(r=>r.key).sort(),rows.map(r=>r.key).sort());
  assert(rows.every(x=>scope.unit_ids.includes(x.unit_id)));
 }
 const hidden=view.series.find(x=>x.id==='hidden'),empty=view.series.find(x=>x.id==='empty');
 assert.equal(hidden.availability,'restricted');assert.equal(hidden.total,undefined);
 assert.equal(empty.availability,'available');assert.equal(empty.total.plan.count,0);
 assert.equal(empty.total.fact.count,0);assert.equal(view.series[0].months[1].values.plan.count,0);
});
