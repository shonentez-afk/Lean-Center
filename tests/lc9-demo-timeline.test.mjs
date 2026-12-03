import test from 'node:test';
import assert from 'node:assert/strict';
import {frvText,composeSop,impactDecision,timeline,closeDemoMatrix} from '../tools/lc9-demo-timeline.mjs';
import {frvSummary,draftFromFrv} from '../src/modules/library/frv-summary.js';
import {inspectSource} from '../src/modules/library/source-validation.js';
import {linkedTwi} from '../src/modules/library/linked-materials.js';
const note='DEMO only, not for performing work',sop={key:'SOP-009',code:'DEMO-009'},op={name:'DEMO operation',place:'DEMO-WP'},study={key:'FRV-001',operation:'OP-1'};
test('Native FRV measured content, recalculation and generated SOP revision',async()=>{
 const original=frvText(study,note,90),fresh=frvText(study,note,60);
 const a=await inspectSource(original,'frv'),b=await inspectSource(fresh,'frv');assert.notEqual(a.source.sha256,b.source.sha256);
 assert.equal(frvSummary(JSON.parse(original)).delta,30);assert.equal(frvSummary(JSON.parse(fresh)).delta,60);
 const first=composeSop(sop,{rev:1},op,note,(await draftFromFrv(original)).text,true);
 const next=composeSop(sop,{rev:2},op,note,(await draftFromFrv(fresh)).text,true);
 for(const [text,sec] of [[first,90],[next,60]]){await inspectSource(text,'sop');const raw=JSON.parse(text);assert.equal(raw.constructor.steps[0].frvSource.observedTimeSec,sec);assert.equal(raw.constructor.steps[0].durationSeconds,sec);assert.equal(linkedTwi(raw.constructor).outdated,false);}
 assert.equal(impactDecision(null,first),'initial');assert.equal(impactDecision(first,next),'retrain');
 const third=composeSop(sop,{rev:3},op,note,next);await inspectSource(third,'sop');assert.equal(impactDecision(next,third),'editorial');
});
test('Timeline runs within the fixed as-of date and preserves dependency order',async()=>{
 const plan={calendar:{from:'2026-01-01',slice:'2026-12-02',next:'2027-01'},frvs:[{key:'F',measured_on:'2026-01-02',remeasured_on:'2026-09-05'}],revisionPlan:[{key:'R',created_on:'2026-01-02'}],trainingPlan:[{key:'T',assigned_on:'2026-10-05'}],remarkPlan:[],selfPlan:[],tasks:[{key:'TASK',created_on:'2026-10-05'}],transfers:[{key:'MOVE',effective_on:'2026-07-15'}],substitutions:[{key:'SUB',from:'2026-07-01'}],matrixPeriods:[{unit:'U',month:'2026-01'},{unit:'U',month:'2027-01'}],controlChain:{action:'TASK',positiveAudit:'A'},auditPlan:[{key:'A',observed_on:'2026-11-05'}],januaryPlans:[{key:'JAN',assigned_on:'2027-01-08'}]};
 const calls=[],handlers=Object.fromEntries(['frv','remeasure','revision','training','remark','self','task','transfer','substitute','matrix','closeMatrix','verifyRepeat','futureTraining'].map(k=>[k,x=>calls.push(k)]));
 const events=timeline(plan,handlers);assert.deepEqual(events.map(x=>x.key),['F','R','U|2026-01','CLOSE-MATRIX|U|2026-01','SUB','MOVE','F-REMEASURE','T','TASK','VERIFY-TASK','U|2027-01','JAN']);for(const e of events)await e.fn();assert.equal(calls.at(-1),'futureTraining');
 assert.throws(()=>timeline({...plan,januaryPlans:[{key:'R'}]},handlers),/Duplicate event/);assert.throws(()=>timeline({...plan,transfers:[{key:'LATE',effective_on:'2026-12-03'}]},handlers),/Event outside replay/);
});

test('Month-end close uses exact live revision, native retire, immutable readback and no early closure',async()=>{
 const period={matrix_id:'M',state:'active'},on='2026-01-31',v={id:'M',rev:3,unit_id:'U',monthly:'2026-01',state:'active',target_on:on,can_retire:true,roster:[{person_id:'P'}],columns:[{skill_id:'S',document_id:'D',title:'QA',revision_no:null}],cells:[[{actual:2,target_level:3,base:1,target:3,need:1}]],totals:{actual:2}},archived={...v,rev:4,state:'retired',day:on,snapshot:{state:'frozen',closed_on:on},columns:[{...v.columns[0],revision_no:2}]};
 const calls=[];let reads=0;
 const ok=async(route,actor,body)=>{calls.push([route,actor,body]);return route==='matrix/retire'?{id:'M',rev:4,state:'retired'}:reads++?archived:v};
 const args={ok,actor:'trainer',unit:'U',period,month:'2026-01',on,note:'DEMO'};
 assert.deepEqual(await closeDemoMatrix(args),{...period,state:'closed',closed_on:on});
 assert.deepEqual(calls[1],['matrix/retire','trainer',{id:'M',expected_revision:3,reason:'DEMO; month-end closure 2026-01'}]);
 await assert.rejects(closeDemoMatrix({...args,on:'2026-01-30'}));assert.equal(calls.length,3);
 reads=0;archived.cells=[[{...v.cells[0][0],actual:4}]];await assert.rejects(closeDemoMatrix(args));
 console.log('LC95_DEMO_MATRIX_CLOSE_COMMAND_ORDER_AND_NEGATIVE_CONTROL_OK');
});
