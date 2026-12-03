// RELEASE-5B: native QR and actual XLSX exports from one synthetic year.
// The source and checkpoint remain immutable. No data leaves this private run.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {mock} from 'node:test';
import {openSecureQA} from '../../server/lc81/store.mjs';
import {createSecureQAServer} from '../../server/lc81/http.mjs';
import {pilotSql} from '../../server/lc74-store.mjs';
import {one,rows} from '../../src/core/primitives.js';
import {closedMatrixSnapshot} from '../../src/modules/training/matrix-view.js';
import {assertAnnualMatrixWorkbook} from '../../tests/lc9-demo-matrix-materials-check.mjs';
import * as plan from '../../tools/lc9-demo-plan.mjs';
const root=process.argv[2];assert(root&&path.isAbsolute(root)&&/^lc9-demo-[a-zA-Z0-9_-]+$/.test(path.basename(root))&&await fs.realpath(root)===root);
const report=JSON.parse(await fs.readFile(path.join(root,'INCOMPLETE.json'),'utf8'));
assert.equal(report.scenario,plan.scenarioVersion);assert.equal(report.seed,plan.seed);
assert(report.generationComplete&&report.roleReadbackComplete&&report.ownerCleanupComplete&&report.checkpoint?.reopened);
const digest=b=>createHash('sha256').update(b).digest('hex'),hash=async p=>digest(await fs.readFile(p));
const backup=path.join(root,'backup'),backupFile=path.join(backup,'secure.lc81'),original=path.join(root,'data','secure.lc81'),copy=path.join(root,'materials-qa-copy'),resultFile=path.join(root,'materials-qa-result.json');
const bytes=await fs.readFile(backupFile),backupHash=digest(bytes),originalHash=await hash(original);
assert.equal(backupHash,report.checkpoint.sha256);
const magic=Buffer.from('LC81QA1\n'),off=magic.length+65;
assert(bytes.subarray(0,magic.length).equals(magic));assert.equal(bytes.subarray(magic.length,off).toString(),digest(bytes.subarray(off))+'\n');
const {SQL}=await pilotSql(),db=new SQL.Database(bytes.subarray(off)),units=new Map(),samples=new Map();
try{
 assert.equal(one(db,'PRAGMA quick_check').quick_check,'ok');
 assert(one(db,"SELECT id FROM org_unit WHERE parent_id IS NULL AND code='LC9-DEMO' AND archived=0"));
 for(const u of plan.units.filter(x=>x.operations)){
  const r=one(db,'SELECT id FROM org_unit WHERE code=? AND archived=0',[u.code]);assert(r,u.key);units.set(u.key,r.id);
 }
 // Read only: establish exactly which historical matrices contain the two
 // known cross-department transfers. Do not treat arbitrary 404s as PASS.
 const currentUnit=person=>{const e=rows(db,"SELECT unit_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[person,plan.calendar.slice,plan.calendar.slice]);assert.equal(e.length,1,'Expected one current employment');return e[0].unit_id};
 for(const [key,unit] of units){
  for(const month of ['2026-01','2026-09','2026-12']){
   const m=one(db,'SELECT m.id,m.unit_id,m.state,m.base_on,m.target_on,m.roster_json,p.id period_id FROM lc9_matrix_period p JOIN competency_matrix m ON m.id=p.matrix_id WHERE p.unit_id=? AND p.month=?',[unit,month]);
   assert(m,key+' '+month+' missing stored period');assert.equal(m.unit_id,unit);assert.equal(m.base_on.slice(0,7),month);assert.equal(m.target_on.slice(0,7),month);
   assert.equal(m.state,month==='2026-12'?'active':'retired');
   const roster=JSON.parse(m.roster_json),snapshot=closedMatrixSnapshot(db,m.id);
   assert(roster.length>0);
   if(m.state==='retired'){assert(snapshot&&snapshot.format==='matrix-close-v1');assert.equal(snapshot.matrix_id,m.id);assert.equal(snapshot.closed_on,m.target_on);assert.deepEqual(snapshot.roster.map(x=>x.person_id),roster.map(x=>x.person_id));}
   else assert.equal(snapshot,null);
   const expected=plan.transfers.filter(t=>t.fromUnit===key&&t.toUnit!==key&&t.effective_on>m.base_on&&t.effective_on<=plan.calendar.slice).map(t=>{
    const p=plan.people.find(x=>x.key===t.person);assert(p,t.key);
    const person=one(db,'SELECT id FROM person WHERE employee_code=?',[p.employee_code]);assert(person,t.key);
    const saved=snapshot?.roster.find(x=>x.person_id===person.id);
    assert(saved,t.key+' original historical row lost');assert.equal(saved.base_membership?.unit_id,unit);
    assert.equal(saved.closing_membership?.unit_id,unit);
    assert.equal(currentUnit(person.id),units.get(t.toUnit),t.key+' transfer not recorded');
    return person.id;
   });
   const outside=roster.filter(x=>currentUnit(x.person_id)!==unit).map(x=>x.person_id);
   assert.deepEqual(outside.sort(),expected.sort(),key+' '+month+' unexpected cross-unit membership');
   samples.set(key+'|'+month,{id:m.id,period_id:m.period_id,blocked:expected.length>0,month});
  }
 }
 assert.deepEqual([...samples].filter(([,m])=>m.blocked).map(([k])=>k).sort(),['ENERGY|2026-01','MECH|2026-01']);
}finally{db.close()}
const credentials=new Map(JSON.parse(await fs.readFile(path.join(root,'private-logins.json'),'utf8')).map(x=>[x.login,x]));
assert.equal(credentials.size,110);
await fs.cp(backup,copy,{recursive:true,force:false,errorOnExist:true});
assert.equal(await hash(path.join(copy,'secure.lc81')),backupHash);
let clock=Date.parse(plan.calendar.slice+'T08:00:00Z');mock.timers.enable({apis:['Date'],now:clock});
const origin='https://demo-materials-qa.invalid',cookies=new Map(),evidence={scenario:plan.scenarioVersion,day:plan.calendar.slice,complete:false,qr:{active:0,withoutEffective:0,svg:0,stableOldEdition:0,deniedAnonymous:0},matrix:{full:0,historical:0,blockedHistorical:0,substituteHistorical:0,shift:0,individual:0,drafts:0,cells:0,denied:0},requests:0};
let server,store,base,phase='open',failed=false;
const qs=x=>new URLSearchParams(x).toString();
async function request(route,login,body,status=200){
 mock.timers.setTime(++clock);
 const res=await fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(login?{cookie:cookies.get(login)}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(90000)});
 evidence.requests++;assert.equal(res.status,status,phase+' '+route.split('?')[0]+' '+(login??'anonymous'));return res;
}
const ok=async(...args)=>(await request(...args)).json();
async function signIn(login){
 if(cookies.has(login))return;const c=credentials.get(login);assert(c,login);
 const res=await request('login',null,{login:c.login,password:c.password}),v=await res.json();assert(!v.user.password_change_required);
 const cookie=res.headers.get('set-cookie');assert(cookie);cookies.set(login,cookie.split(';')[0]);
}
async function checkWorkbook(actor,view,fields){
 const r=await request('forms/export',actor,fields);
 evidence.matrix.cells+=await assertAnnualMatrixWorkbook(r,view,fields.kind==='matrix_slice');
}
async function inspectPeriod(key,unit,actor,month){
 const stored=samples.get(key+'|'+month);assert(stored,key+' '+month);
 const q=await ok('matrix/periods?'+qs({unit_id:unit,month}),actor);
 assert.equal(q.month,month);assert.equal(q.unit_id,unit);assert.equal(q.period.id,stored.period_id);
 assert.equal(q.period.state,month==='2026-12'?'active':'closed');
 if(stored.blocked){
  assert.equal(q.period.can_open,false);assert.equal(q.period.matrix_id,null);assert.equal(q.period.version,null);assert.deepEqual(q.versions,[]);
  assert.equal(q.can_correct,false);
  // ID from the private checkpoint is used only to test direct-route denial.
  // Never publish the protected record or try to grant access to it.
  await request('matrix/detail?id='+stored.id,actor,undefined,404);
  await request('forms/export',actor,{kind:'matrix',id:stored.id,appendix:null},404);
  evidence.matrix.blockedHistorical++;evidence.matrix.denied+=2;
  console.log('LC95_DEMO_MATRIX_HISTORICAL_SCOPE_DENIAL_OK',key,month);
  return null;
 }
 assert.equal(q.period.can_open,true,key+' '+month+' expected accessible sheet');
 assert.equal(q.period.matrix_id,stored.id);
 const view=await ok('matrix/detail?id='+stored.id,actor);
 assert.equal(view.id,stored.id);assert.equal(view.unit_id,unit);assert.equal(view.monthly,month);assert.equal(view.state,month==='2026-12'?'active':'retired');
 if(month!=='2026-12'){assert.equal(view.snapshot?.state,'frozen');assert.equal(view.snapshot.closed_on,view.target_on);evidence.matrix.historical++;}
 await checkWorkbook(actor,view,{kind:'matrix',id:stored.id,appendix:null});evidence.matrix.full++;
 console.log('LC95_DEMO_MATRIX_FULL_EXPORT_OK',key,month);
 return view;
}

try{
 store=await openSecureQA({dataDir:copy,nativeOnly:true});
 server=createSecureQAServer({store,origin,cloudAiEnabled:false,editorAiEnabled:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
 const learner='demo.learner';await signIn(learner);
 for(const sop of plan.sops){
  phase='QR '+sop.key;
  const rs=plan.revisionPlan.filter(x=>x.sop===sop.key),current=rs.filter(x=>x.state==='effective').at(-1),latest=report.receipts[rs.at(-1).key],doc=latest.document_id;
  assert(doc);
  const targetRoute='library/qr?document_id='+doc;
  if(!current){await request(targetRoute,learner,undefined,404);await request('library/current-card?document_id='+doc,learner,undefined,404);evidence.qr.withoutEffective++;continue}
  const expected=report.receipts[current.key],q=await ok(targetRoute,learner);
  assert.equal(q.document_id,doc);assert.equal(q.version_no,current.rev);assert.equal(q.url,origin+'/#lc-sop='+doc);
  const c=await ok('library/current-card?document_id='+doc,learner);assert.equal(c.revision.revision_id,expected.revision_id);assert.equal(c.revision.version_no,current.rev);
  assert.equal(c.revision.state,'effective');assert(c.versions.every(v=>v.revision_id===expected.revision_id),'Draft or obsolete edition exposed');
  for(const format of ['label','code']){
   const svg=await request('library/qr-svg?'+qs({document_id:doc,format,download:1}),learner);
   assert.match(svg.headers.get('content-type'),/image\/svg\+xml/);
   assert.equal(svg.headers.get('content-disposition'),'attachment; filename="SOP-QR-'+doc+'.svg"');
   const xml=await svg.text();assert(xml.includes('<svg')&&xml.includes('shape-rendering="crispEdges"')&&!xml.includes('<script')&&!xml.includes(expected.revision_id));evidence.qr.svg++;
  }
  await request('library/qr?document_id='+expected.revision_id,learner,undefined,404);
  if(current.key!==rs.at(-1).key){assert.notEqual(expected.revision_id,latest.revision_id);evidence.qr.stableOldEdition++}
  evidence.qr.active++;
 }
 await request('library/qr?document_id='+report.receipts[plan.revisionPlan[0].key].document_id,null,undefined,401);evidence.qr.deniedAnonymous++;
 assert.equal(evidence.qr.active+evidence.qr.withoutEffective,42);assert.equal(evidence.qr.active,39);assert.equal(evidence.qr.withoutEffective,3);assert.equal(evidence.qr.stableOldEdition,5);
 console.log('LC95_DEMO_QR_ALL_DOCUMENT_TARGETS_OK',JSON.stringify(evidence.qr));
 for(const u of plan.units.filter(x=>x.operations)){
  const actor=plan.trainerOf(u.key),unit=units.get(u.key);await signIn(actor);
  for(const month of ['2026-01','2026-12']){
   phase='matrix '+u.key+' '+month;
   let view=await inspectPeriod(u.key,unit,actor,month);
   if(!view){
    // Known MECH/ENERGY January archives remain frozen but unavailable
    // as a whole after August transfers. Export the September sheet of
    // the same department as an additional positive historical control.
    assert.equal(month,'2026-01');assert(['MECH','ENERGY'].includes(u.key));
    phase='matrix '+u.key+' 2026-09';view=await inspectPeriod(u.key,unit,actor,'2026-09');assert(view);
    evidence.matrix.substituteHistorical++;
   }
   const id=view.id;
   if(u.key==='SHOP'){
    for(const shift of view.view.shifts.filter(s=>s.id!=='none')){
     const filtered=await ok('matrix/detail?'+qs({id,shift_id:shift.id}),actor);assert.equal(filtered.roster.length,shift.count);assert(filtered.slice_export_token);
     await checkWorkbook(actor,filtered,{kind:'matrix_slice',id,shift_id:shift.id,person_id:null,token:filtered.slice_export_token});evidence.matrix.shift++;
    }
    const p=view.roster[0],filtered=await ok('matrix/detail?'+qs({id,person_id:p.person_id}),actor);
    assert.deepEqual(filtered.roster.map(x=>x.person_id),[p.person_id]);assert(filtered.slice_export_token);
    await checkWorkbook(actor,filtered,{kind:'matrix_slice',id,shift_id:null,person_id:p.person_id,token:filtered.slice_export_token});evidence.matrix.individual++;
    if(month==='2026-12'){
     const stale={kind:'matrix_slice',id,shift_id:null,person_id:p.person_id,token:'0'.repeat(64)};
     await request('forms/export',actor,stale,409);evidence.matrix.denied++;
     await request('forms/export',learner,{kind:'matrix',id,appendix:null},404);evidence.matrix.denied++;
    }
   }
  }
  phase='January '+u.key;const jan=await ok('matrix/periods?'+qs({unit_id:unit,month:'2027-01'}),actor);
  assert.equal(jan.period.state,'draft');assert.equal(jan.period.matrix_id,null);assert(jan.draft);evidence.matrix.drafts++;
 }
 assert.equal(evidence.matrix.full,14);assert.equal(evidence.matrix.historical,7);assert.equal(evidence.matrix.drafts,7);
 assert.equal(evidence.matrix.shift,6);assert.equal(evidence.matrix.individual,2);assert.equal(evidence.matrix.blockedHistorical,2);assert.equal(evidence.matrix.substituteHistorical,2);assert.equal(evidence.matrix.denied,6);
 evidence.complete=true;console.log('LC95_RELEASE5B_DEMO_MATERIALS_OK',JSON.stringify({qr:evidence.qr,matrix:evidence.matrix,requests:evidence.requests}));
}catch(e){failed=true;evidence.failure={phase,error:e.name};console.error('LC95_DEMO_MATERIALS_FAILED',phase,String(e.message).slice(0,400));console.error('LC95_DEMO_MATERIALS_LOCATION',String(e.stack??'').split('\n').filter(l=>l.trim().startsWith('at ')).slice(0,5).join('\n'))}
finally{
 if(server)await new Promise(r=>{server.close(r);server.closeAllConnections?.()});await store?.close();mock.timers.reset();
 assert.equal(await hash(original),originalHash,'Original changed');assert.equal(await hash(backupFile),backupHash,'Checkpoint changed');
 await fs.rm(copy,{recursive:true,force:true});await fs.writeFile(resultFile,JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});
 process.exitCode=failed?1:0;
}
