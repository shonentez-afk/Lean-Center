// Checks scenario input only. Never claims to have written or observed database facts.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../tools/lc9-demo-plan.mjs';
import {timeline} from '../tools/lc9-demo-timeline.mjs';
const index=(xs,k='key')=>new Map(xs.map(x=>[x[k],x]));
const unique=(xs,k='key')=>assert.equal(index(xs,k).size,xs.length,k);
const units=index(p.units),people=index(p.people),logins=index(p.people.filter(x=>x.login),'login'),places=index(p.workplaces),ops=index(p.operations),sops=index(p.sops),revs=index(p.revisionPlan),training=index(p.trainingPlan),audits=index(p.auditPlan),tasks=index(p.tasks),remarks=index(p.remarkPlan);
const has=(login,role)=>logins.get(login)?.roles.some(x=>x.key===role);
const teachers=p.people.filter(x=>x.roles.some(r=>r.key==='instructor'));
const trainers=p.people.filter(x=>x.roles.some(r=>r.key==='internal_trainer'));
const day=p.calendar.slice;
test('Full-year scenario counts and identities',()=>{
 const counts={people:p.people.length,instructors:teachers.length,trainers:trainers.length,places:p.workplaces.length,operations:p.operations.length,sops:p.sops.length,revisions:p.revisionPlan.length,frvs:p.frvs.length,assignments:p.trainingPlan.length,audits:p.auditPlan.length,practicals:p.practicalPlan.length,selfAssessments:p.selfPlan.length,tasks:p.tasks.length};
 assert.deepEqual(counts,p.expectedCounts);
 for(const a of [p.units,p.people,p.workplaces,p.operations,p.sops,p.revisionPlan,p.frvs,p.trainingPlan,p.auditPlan,p.practicalPlan,p.selfPlan,p.tasks,p.remarkPlan])unique(a);
 unique(p.people,'employee_code');unique(p.people.filter(x=>x.login),'login');
 assert.equal(logins.size,110);
 assert.equal(p.people.filter(x=>!x.login).length,34);
 for(const [key,n] of Object.entries(p.expectedBuckets))assert.equal(p.people.filter(x=>x.bucket===key).length,n,key);
 for(const u of p.units){assert.equal(p.people.filter(x=>x.unit===u.key).length,u.headcount);assert(!u.parent||units.has(u.parent));}
 assert(teachers.every(x=>x.login));assert.deepEqual(['MECH','ENERGY','ELECTRO'].map(k=>teachers.filter(x=>x.unit===k).length),[5,2,2]);
 assert.equal(new Set(p.shifts.map(x=>x.unit+'|'+x.key)).size,5);
 for(const x of p.people){assert(units.has(x.unit));assert(x.shift?p.shifts.some(s=>s.unit===x.unit&&s.key===x.shift)&&x.mode==='shift':x.mode==='day_5_2');assert(x.roles.every(r=>!r.area||r.area==='SITE'||units.has(r.area)));}
 assert.deepEqual(logins.get('demo.master').roles.map(r=>r.area),['WASTE','INSUL']);
 assert(!p.people.some(x=>x.roles.some(r=>['hr','change_agent','mentor'].includes(r.key))));
 const two=logins.get('demo.two-workplaces');assert.equal(p.placeAssignments.filter(x=>x.person===two.key).length,2);
 for(const x of p.placeAssignments)assert.equal(places.get(x.place).unit,people.get(x.person).unit);
 assert(p.people.find(x=>x.plannedLogin==='demo.tech-admin').blocker);
});
test('SOP revisions, exact queue scenarios and coherent yearly history',()=>{
 assert.equal(p.operations.filter(x=>!p.sops.some(s=>s.operation===x.key)).length,6);
 assert.equal(ops.get('ELECTRO-OP-06').place,'ELECTRO-WP-04');
 for(const o of p.operations)assert.equal(o.unit,places.get(o.place).unit);
 for(const s of p.sops){assert.equal(ops.get(s.operation).unit,s.unit);const rs=p.revisionPlan.filter(x=>x.sop===s.key);assert.equal(rs.length,s.revisions);assert.deepEqual(rs.map(x=>x.rev),Array.from({length:s.revisions},(_,i)=>i+1));assert(rs.every((r,i)=>i===0||r.created_on>=rs[i-1].created_on));}
 assert.deepEqual(p.sops.slice(0,8).map(x=>x.final),['wait_safety','wait_engineering_overdue','wait_trainer','parallel_two_pending','wait_director','approved_future_publication','returned','withdrawn']);
 for(const x of p.approvalPlan){assert.equal(revs.get(x.revision).sop,x.sop);assert(x.sent_on<=day);}
 assert.equal(p.approvalPlan[3].mode,'parallel');assert(p.approvalPlan[5].publish_on>day);
 for(const x of p.sopAuthors){assert(has(x.author,'sop_author'));assert.equal(logins.get(x.author).unit,sops.get(x.sop).unit);assert(has(x.trainer,'internal_trainer'));assert.equal(x.director,'demo.director');}
 for(const x of p.frvs){assert.equal(sops.get(x.sop).operation,x.operation);assert(x.measured_on<=day);}
 for(const m of p.months)assert.equal(p.trainingPlan.filter(t=>t.month===m).length,10,m);
 for(const t of p.trainingPlan){assert.equal(sops.get(t.sop).operation,t.operation);assert.equal(revs.get(t.revision).sop,t.sop);assert.equal(revs.get(t.revision).state,'effective');assert(revs.get(t.revision).created_on<=t.assigned_on&&t.assigned_on<=day&&t.due_on>=t.assigned_on);assert(has(t.instructor,'instructor'));assert(has(t.learner,'trainee'));assert.notEqual(t.instructor,t.learner);assert.equal(logins.get(t.instructor).unit,t.unit);assert.equal(logins.get(t.learner).unit,t.unit);assert(has(t.trainer,'internal_trainer'));assert(logins.has(t.responsible)&&logins.has(t.head));assert(!logins.get(t.instructor).shift||logins.get(t.instructor).shift===logins.get(t.learner).shift);if(t.retrainingSource){const old=training.get(t.retrainingSource);assert.equal(t.operation,old.operation);assert.equal(t.learner,old.learner);assert(t.assigned_on>old.assigned_on);}}
 for(const a of p.auditPlan){assert(training.has(a.training));assert.equal(a.criteria,20);assert.notEqual(a.trainer,a.instructor);}
 for(const a of p.practicalPlan){assert.equal(training.get(a.training).state,'completed');assert.equal(a.criteria,11);}
 for(const a of p.selfPlan){assert(has(a.instructor,'instructor'));assert(has(a.reviewer,'internal_trainer'));assert.notEqual(a.instructor,a.reviewer);}
 for(const r of p.remarkPlan){assert.equal(revs.get(r.revision).sop,r.sop);assert(revs.get(r.revision).created_on<=r.created_on);assert(has(r.author,'trainee'));}
 for(const t of p.tasks){assert(logins.has(t.owner)&&logins.has(t.creator));assert(t.created_on<=day&&t.due_on>=t.created_on);if(t.source?.kind==='audit')assert(audits.has(t.source.key));if(t.source?.kind==='remark')assert(remarks.has(t.source.key));if(t.repeatEvidence)assert.equal(audits.get(t.repeatEvidence).negative,false);}
 const chain=p.controlChain;assert.equal(remarks.get(chain.remark).revision,chain.sop+'-R1');assert.equal(tasks.get(chain.remarkTask).source.key,chain.remark);assert.equal(training.get(chain.originTraining).revision,chain.sop+'-R2');assert.equal(training.get(chain.repeatTraining).retrainingSource,chain.originTraining);assert.equal(tasks.get(chain.action).repeatEvidence,chain.positiveAudit);
 assert.equal(p.matrixPeriods.filter(x=>x.month<'2027-01').length,84);assert.equal(p.matrixPeriods.filter(x=>x.state==='draft').length,7);
 for(const x of p.transfers){assert(people.has(x.person)&&units.has(x.fromUnit)&&units.has(x.toUnit));assert(x.effective_on<day);}
 assert(p.januaryPlans.every(x=>x.due_on>'2026-12-31'&&x.notCountedInYear));
});
test('Reference role filters and confirmed ROI are expectations, not database results',()=>{
 const source=[...p.trainingPlan,...p.januaryPlans],status=t=>t.state==='cancelled'?null:t.state==='completed'?(t.assigned_on.startsWith('2026-12')||t.due_on.startsWith('2026-12')?'fact':null):t.due_on<day?'overdue':['intro','audit_only'].includes(t.state)?'fact':'no_fact';
 const active=source.map(t=>({...t,status:status(t)})).filter(t=>t.status!==null);
 const result={};for(const login of Object.keys(p.expectedInstructors)){
  const rows=active.filter(t=>t.instructor===login);
  result[login]=!rows.length?'no_assignment':rows.some(t=>t.status==='overdue')?'overdue':rows.some(t=>t.status==='no_fact')?'no_fact':'fact';
 }
 assert.deepEqual(result,p.expectedInstructors);
 assert.deepEqual(Object.keys(p.expectedInstructors).sort(),teachers.map(x=>x.login).sort());
 for(const [key,states] of Object.entries(p.expectedShiftTraining)){
  const [unit,shift]=key.split('-'),actual=active.filter(t=>t.unit===unit&&logins.get(t.learner).shift===shift);
  assert.deepEqual(Object.fromEntries(['fact','no_fact','overdue'].map(s=>[s,actual.filter(t=>t.status===s).map(t=>t.key).sort()])),Object.fromEntries(Object.entries(states).map(([s,keys])=>[s,[...keys].sort()])),key);
 }
 const withdrawn=p.trainingPlan.filter(t=>t.cancellationReason);
 assert.equal(withdrawn.length,23);assert(withdrawn.every(t=>t.state==='cancelled'&&!p.auditPlan.some(a=>a.training===t.key)&&!p.practicalPlan.some(a=>a.training===t.key)));
 assert.deepEqual(p.januaryPlans.map(t=>t.instructor),['demo.shop-03','demo.shop-04','demo.shop-02']);
 const confirmed=p.roi.filter(r=>r.fact?.state==='confirmed');assert.equal(confirmed.length,2);assert.equal(confirmed.reduce((n,r)=>n+r.fact.gross,0),140000);assert.equal(confirmed.reduce((n,r)=>n+r.fact.cost,0),75000);assert.equal(confirmed.reduce((n,r)=>n+r.fact.gross-r.fact.cost,0),65000);assert(confirmed.some(x=>x.fact.gross<x.fact.cost));assert(p.roi.some(x=>x.fact?.state==='registered'));assert(p.roi.some(x=>x.plan?.cost===0&&x.fact===null));
});

test('Full scenario chronology and three distinct future assignments',()=>{
 const first=p.frvs.find(f=>f.remeasured_on);assert(first);assert.equal(first.measured_on,'2026-01-02');assert.equal(first.remeasured_on,'2026-09-05');
 const pairs=new Set(p.trainingPlan.map(x=>x.learner+'|'+x.operation));assert.equal(p.januaryPlans.length,3);
 for(const x of p.januaryPlans){const pair=x.learner+'|'+x.operation;assert(!pairs.has(pair));pairs.add(pair);assert(x.assigned_on.startsWith('2027-01'));assert(x.due_on>=x.assigned_on);assert.equal(revs.get(x.revision).state,'effective');assert(revs.get(x.revision).created_on<=day);}
 const handlers=Object.fromEntries(['frv','remeasure','revision','training','remark','self','task','transfer','substitute','matrix','closeMatrix','verifyRepeat','futureTraining'].map(k=>[k,()=>{}]));
 const events=timeline(p,handlers),keys=events.map(x=>x.key);
 assert.equal(new Set(keys).size,keys.length);assert(events.every(e=>e.d<=day));
 const closed=events.filter(e=>e.key.startsWith('CLOSE-MATRIX|'));assert.equal(closed.length,77);
 for(const e of closed){const [,unit,month]=e.key.split('|');const first=events.find(x=>x.key===unit+'|'+month);assert(first&&first.d<e.d);assert.equal(e.d.slice(0,7),month);assert.equal(new Date(Date.parse(e.d+'T00:00:00Z')+86400000).getUTCDate(),1);}
 for(const x of p.transfers.filter(t=>t.fromUnit!==t.toUnit))assert(closed.find(e=>e.key==='CLOSE-MATRIX|'+x.fromUnit+'|2026-07').d<x.effective_on);
 assert(keys.indexOf(first.key)<keys.indexOf(first.sop+'-R1'));assert(keys.indexOf(first.key+'-REMEASURE')<keys.indexOf(first.sop+'-R2'));
 for(const x of [...p.transfers,...p.substitutions,...p.januaryPlans])assert(keys.includes(x.key));
});

// The replay submits each self evaluation on due_on and reviews immediately
// only when state is reviewed. Mirror the native one-open-plan constraint
// in the scenario test; do not bypass or alter the actual server guard.
test('Self-assessment chronology never assigns a second open plan',()=>{
 const pending=new Map(),ordered=[...p.selfPlan].sort((a,b)=>a.due_on.localeCompare(b.due_on)||a.key.localeCompare(b.key));
 for(const s of ordered){
  assert(['submitted','reviewed'].includes(s.state),s.key);
  assert(!pending.has(s.instructor),s.key+' overlaps '+pending.get(s.instructor));
  if(s.state==='submitted')pending.set(s.instructor,s.key);
 }
 const first=p.selfPlan.find(s=>s.key==='SELF-001'),second=p.selfPlan.find(s=>s.key==='SELF-018');
 assert.equal(first.instructor,second.instructor);assert(first.due_on<second.due_on);
 assert.equal(first.state,'reviewed');assert.equal(second.state,'reviewed');
 assert.equal(ordered.length,18);
 assert.deepEqual([...pending.values()].sort(),['SELF-006','SELF-011','SELF-016']);
});
