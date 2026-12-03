// RELEASE-5B: native QR and actual XLSX exports from one synthetic year.
// The source and checkpoint remain immutable. No data leaves this private run.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {mock} from 'node:test';
import {openSecureQA} from '../../server/lc81/store.mjs';
import {createSecureQAServer} from '../../server/lc81/http.mjs';
import {pilotSql} from '../../server/lc74-store.mjs';
import {one} from '../../src/core/primitives.js';
import {excelJS} from '../../server/lc81/form-commands.mjs';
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
const {SQL}=await pilotSql(),db=new SQL.Database(bytes.subarray(off)),units=new Map();
try{
 assert.equal(one(db,'PRAGMA quick_check').quick_check,'ok');
 assert(one(db,"SELECT id FROM org_unit WHERE parent_id IS NULL AND code='LC9-DEMO' AND archived=0"));
 for(const u of plan.units.filter(x=>x.operations)){
  const r=one(db,'SELECT id FROM org_unit WHERE code=? AND archived=0',[u.code]);assert(r,u.key);units.set(u.key,r.id);
 }
}finally{db.close()}
const credentials=new Map(JSON.parse(await fs.readFile(path.join(root,'private-logins.json'),'utf8')).map(x=>[x.login,x]));
assert.equal(credentials.size,110);
await fs.cp(backup,copy,{recursive:true,force:false,errorOnExist:true});
assert.equal(await hash(path.join(copy,'secure.lc81')),backupHash);
let clock=Date.parse(plan.calendar.slice+'T08:00:00Z');mock.timers.enable({apis:['Date'],now:clock});
const origin='https://demo-materials-qa.invalid',cookies=new Map(),evidence={scenario:plan.scenarioVersion,day:plan.calendar.slice,complete:false,qr:{active:0,withoutEffective:0,svg:0,stableOldEdition:0,deniedAnonymous:0},matrix:{full:0,historical:0,shift:0,individual:0,drafts:0,cells:0,denied:0},requests:0};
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
 assert.match(r.headers.get('content-type'),/spreadsheetml\.sheet/);
 assert.match(r.headers.get('content-disposition'),/\.xlsx"/);
 const data=Buffer.from(await r.arrayBuffer());assert.equal(data.subarray(0,2).toString(),'PK');
 const X=excelJS(),book=new X.Workbook();await book.xlsx.load(data);
 const main=book.getWorksheet('Матрица компетенций'),baseSheet=book.getWorksheet('Исходный срез'),target=book.getWorksheet('Целевые уровни'),need=book.getWorksheet('Потребности'),details=book.getWorksheet('Расшифровка');
 assert(main&&baseSheet&&target&&need&&details,'Missing matrix sheets');
 assert(main.getCell('A1').value.includes(view.target_on.slice(0,7)));
 assert.equal(main.pageSetup.orientation,'landscape');assert.equal(main.pageSetup.paperSize,8);
 assert.equal(main.views[0].xSplit,3);assert.equal(main.views[0].ySplit,6);
 assert.equal(baseSheet.rowCount,view.roster.length+1);assert.equal(target.rowCount,view.roster.length+1);assert.equal(need.rowCount,view.roster.length+1);
 assert.equal(details.rowCount,view.roster.length*view.columns.length+1);
 assert(view.roster.length>0&&view.columns.length>0);
 const totalStart=view.columns.length+4;
 for(const [i,p] of view.roster.entries()){
  assert.equal(main.getCell(i+7,2).value,p.name,'Workbook employee mismatch');
  for(const sheet of [baseSheet,target,need])assert.equal(sheet.getCell(i+2,1).value,p.name);
  for(const [j,col] of view.columns.entries()){
   const c=view.cells[i][j],val=main.getCell(i+7,j+4).value;
   if(c.applicability==='exclude')assert.equal(val,'Н/П');
   else if(c.actual===null)assert.equal(typeof val==='string'&&val.startsWith('—'),true,'Missing fact must not become zero');
   else assert.equal(val,c.actual,'Actual competence value');
   assert.equal(baseSheet.getCell(i+2,j+2).value??null,c.base??null);
   assert.equal(target.getCell(i+2,j+2).value??null,c.target??null);
   assert.equal(need.getCell(i+2,j+2).value??null,c.need??null);
   assert.equal(details.getCell(2+i*view.columns.length+j,1).value,p.name);
   assert.equal(details.getCell(2+i*view.columns.length+j,2).value,col.title);
   evidence.matrix.cells++;
  }
  for(const [j,key] of ['base','actual','target','need'].entries()){
   const v=main.getCell(i+7,totalStart+j).value,x=view.byPerson[i];
   assert(v&&typeof v.formula==='string'&&v.formula.includes('SUM('),'Expected formula');
   assert.equal(v.result,x[key+'Count']?x[key]:'—','Cached total');
  }
 }
 if(fields.kind==='matrix_slice'){
  const basis=book.getWorksheet('Основание разреза');assert(basis);
  assert.equal(basis.getCell('B10').value,view.roster.length); // exact exported row count
 }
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
   const period=await ok('matrix/periods?'+qs({unit_id:unit,month}),actor);assert.equal(period.month,month);assert(period.period.can_open);
   const id=period.period.matrix_id,view=await ok('matrix/detail?id='+id,actor);
   assert.equal(view.unit_id,unit);assert.equal(view.monthly,month);assert.equal(view.state,month==='2026-01'?'retired':'active');
   if(month==='2026-01'){assert.equal(view.snapshot?.state,'frozen');evidence.matrix.historical++}
   await checkWorkbook(actor,view,{kind:'matrix',id,appendix:null});evidence.matrix.full++;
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
 assert.equal(evidence.matrix.shift,6);assert.equal(evidence.matrix.individual,2);
 evidence.complete=true;console.log('LC95_RELEASE5B_DEMO_MATERIALS_OK',JSON.stringify({qr:evidence.qr,matrix:evidence.matrix,requests:evidence.requests}));
}catch(e){failed=true;evidence.failure={phase,error:e.name};console.error('LC95_DEMO_MATERIALS_FAILED',phase,String(e.message).slice(0,240))}
finally{
 if(server)await new Promise(r=>{server.close(r);server.closeAllConnections?.()});await store?.close();mock.timers.reset();
 assert.equal(await hash(original),originalHash,'Original changed');assert.equal(await hash(backupFile),backupHash,'Checkpoint changed');
 await fs.rm(copy,{recursive:true,force:true});await fs.writeFile(resultFile,JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});
 process.exitCode=failed?1:0;
}
