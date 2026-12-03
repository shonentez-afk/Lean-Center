// Calendar helpers for the synthetic release fixture. No storage writes here.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sopTwiSignature,twiFields} from '../src/modules/library/linked-materials.js';
import {sameWorkContent} from '../src/modules/training/revision-impact.js';
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4jkAAAAASUVORK5CYII=';
const sha=s=>createHash('sha256').update(s).digest('hex');
export const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function frvText(f,note,after=60){
 assert(Number.isSafeInteger(after)&&after>0&&after<120);
 return JSON.stringify({schemaVersion:'FRV-1.3',study:{studyId:f.key,operationId:f.operation,workplace:'DEMO'},comparisonApproved:true,cycles:[{phase:'baseline',cycleNo:1,observations:[{id:'o1',actionRaw:note,valueType:'VA',durationSec:120}]},{phase:'improved',cycleNo:2,observations:[{id:'o2',actionRaw:note,valueType:'VA',durationSec:after,standardCandidate:true}]}],standard:{outdated:false,steps:[{action:note,plannedTimeSec:after,sourceObservationIds:['o2'],keyMoment:'DEMO sample',reason:'DEMO only',safety:note,valueType:'VA'}]}});
}
// Start from the actual editor response; never synthesize measurement provenance.
// A normal revision retains the exact previous work content. A measured draft
// is completed with the same safe synthetic photo, tools and TWI fields.
export function composeSop(s,rev,op,note,editorText=null,measured=false){
 const prior=editorText?JSON.parse(editorText):null;
 assert(!measured||prior?.constructor?.steps?.length===1&&prior.constructor.steps[0].frvSource,'Missing native measured draft');
 const c=prior?structuredClone(prior.constructor):{schemaVersion:4,meta:{operation:op.name,workplace:op.place,tools:'DEMO only',safety:note},steps:[{id:1,action:note,keyMoments:['DEMO: check the sample record'],reason:'Training fixture only',durationSeconds:15,hasPhoto:true,photoAnnotations:[]}],twi:{enabled:true}};
 const photos=prior?structuredClone(prior.photoAssets):{'1':{original:image,rendered:null,ext:'png',annotations:[]}};
 if(measured){c.meta={...c.meta,operation:op.name,workplace:op.place,tools:'DEMO only',safety:note};for(const st of c.steps){st.hasPhoto=true;photos[String(st.id)]={original:image,rendered:null,ext:'png',annotations:[]};}c.twi={enabled:true};}
 if(!prior||measured){for(const [section,key] of twiFields){c.twi[section]??={};c.twi[section][key]='DEMO: '+section+' '+key;}c.twi.sourceSignature=sopTwiSignature(c);}
 const p={schemaVersion:2,document:{...(prior?.document??{}),id:s.key,status:'\u0427\u0435\u0440\u043d\u043e\u0432\u0438\u043a',number:s.code,version:rev.rev},constructor:c,photoAssets:photos};
 return JSON.stringify({...p,integrity:{algorithm:'SHA-256',sha256:sha(JSON.stringify(p))}});
}
export function impactDecision(priorText,nextText){return priorText?sameWorkContent(JSON.parse(priorText),JSON.parse(nextText))?'editorial':'retrain':'initial';}
// Close exactly the historical month on its last local business day.
// No clock rewind and no guessing a closed snapshot from an active sheet.
export function matrixMonthEnd(month){
 assert(/^2026-(0[1-9]|1[0-2])$/.test(month),'Invalid synthetic history month');
 const d=new Date(month+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);d.setUTCDate(0);return d.toISOString().slice(0,10);
}
export async function closeDemoMatrix({ok,actor,unit,period,month,on,note}){
 assert.equal(on,matrixMonthEnd(month));assert.equal(period.state,'active');assert(period.matrix_id);
 const route='matrix/detail?id='+period.matrix_id,v=await ok(route,actor);
 assert.equal(v.id,period.matrix_id);assert.equal(v.unit_id,unit);assert.equal(v.monthly,month);assert.equal(v.state,'active');assert.equal(v.target_on,on);assert(v.can_retire);
 const r=await ok('matrix/retire',actor,{id:v.id,expected_revision:v.rev,reason:note+'; month-end closure '+month});
 assert.equal(r.id,v.id);assert.equal(r.state,'retired');assert.equal(r.rev,v.rev+1);
 const archived=await ok(route,actor);
 assert.equal(archived.state,'retired');assert.equal(archived.snapshot?.state,'frozen');assert.equal(archived.snapshot.closed_on,on);assert.equal(archived.day,on);
 assert.deepEqual(archived.roster,v.roster);assert.deepEqual(archived.columns.map(c=>[c.skill_id,c.document_id,c.title]),v.columns.map(c=>[c.skill_id,c.document_id,c.title]));
 // Fact visibility can be redacted, but closure must not rewrite score cells.
 const levels=x=>x.cells.map(row=>row.map(c=>[c.base,c.actual,c.target,c.target_level,c.need,c.applicability??null]));
 assert.deepEqual(levels(archived),levels(v));assert.deepEqual(archived.totals,v.totals);
 return {...period,state:'closed',closed_on:on};
}
export function timeline(plan,handlers){
 const events=[],seen=new Set();
 const add=(day,priority,key,run)=>{assert(/^\d{4}-\d{2}-\d{2}$/.test(day)&&day>=plan.calendar.from&&day<=plan.calendar.slice,'Event outside replay: '+key);assert(!seen.has(key),'Duplicate event: '+key);seen.add(key);events.push({d:day,priority,key,fn:run});};
 for(const f of plan.frvs){add(f.measured_on,0,f.key,()=>handlers.frv(f));if(f.remeasured_on)add(f.remeasured_on,0,f.key+'-REMEASURE',()=>handlers.remeasure(f));}
 for(const r of plan.revisionPlan)add(r.created_on,1,r.key,()=>handlers.revision(r));
 for(const t of plan.trainingPlan)add(t.assigned_on,2,t.key,()=>handlers.training(t));
 for(const r of plan.remarkPlan)add(r.created_on,3,r.key,()=>handlers.remark(r));
 for(const s of plan.selfPlan)add(s.due_on,4,s.key,()=>handlers.self(s));
 for(const t of plan.tasks)add(t.created_on,5,t.key,()=>handlers.task(t));
 for(const t of plan.transfers)add(t.effective_on,0,t.key,()=>handlers.transfer(t));
 for(const s of plan.substitutions)add(s.from,0,s.key,()=>handlers.substitute(s));
 for(const m of plan.matrixPeriods){
  const d=m.month===plan.calendar.next||m.month===plan.calendar.slice.slice(0,7)?plan.calendar.slice:plus(m.month+'-01',24);
  add(d,8,m.unit+'|'+m.month,()=>handlers.matrix(m));
  if(m.month<plan.calendar.slice.slice(0,7))add(matrixMonthEnd(m.month),10,'CLOSE-MATRIX|'+m.unit+'|'+m.month,()=>handlers.closeMatrix(m));
 }
 const chain=plan.controlChain,repeat=plan.auditPlan.find(a=>a.key===chain.positiveAudit);assert(repeat);add(repeat.observed_on,7,'VERIFY-'+chain.action,()=>handlers.verifyRepeat(chain));
 for(const t of plan.januaryPlans)add(plan.calendar.slice,9,t.key,()=>handlers.futureTraining(t));
 return events.sort((a,b)=>a.d.localeCompare(b.d)||a.priority-b.priority||a.key.localeCompare(b.key));
}
