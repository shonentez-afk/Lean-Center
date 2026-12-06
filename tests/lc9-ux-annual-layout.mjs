// Private synthetic annual copy only. No account data, keys or checkpoints
// in the evidence directory. Fixed site date matches the replay readback.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {createNativeWorkBrowser} from './lc9-native-work-browser.mjs';
import {scenarioVersion,seed,people,units,shifts,trainingPlan,operations} from '../tools/lc9-demo-plan.mjs';
import {RC1_CRITERIA} from '../src/modules/training/builtin-forms.js';
const source=path.resolve(process.argv[2]||''),dir=path.resolve(process.argv[3]||'');
assert(process.argv.length===4&&/^lc9-demo-/.test(path.basename(source))&&await fs.realpath(source)===source);
assert(path.basename(dir)==='lc9-ux-evidence'&&!dir.startsWith(source+path.sep),'Separate evidence directory required');
const report=JSON.parse(await fs.readFile(path.join(source,'INCOMPLETE.json'),'utf8'));
assert.equal(report.scenario,scenarioVersion);assert.equal(report.seed,seed);assert(report.generationComplete);
const accounts=JSON.parse(await fs.readFile(path.join(source,'private-logins.json'),'utf8'));assert.equal(accounts.length,110);assert(accounts.every(x=>x.login.startsWith('demo.')));
const cases=[
 ['INTERNAL_TRAINER','demo.trainer-engineering',true],
 ['UNIT_HEAD','demo.head-mech',true],
 ['LINE_MANAGER','demo.line',true],
 ['CHIEF_ENGINEER','demo.chief-engineer',true],
 ['SAFETY_HEAD','demo.safety',true],
 ['PRODUCTION_HEAD','demo.shop',true],
 ['PRODUCTION_DIRECTOR','demo.production',true],
 ['COMMERCIAL_DIRECTOR','demo.commercial',true],
 ['DIRECTOR','demo.director',true],
 ['TWI_PORTAL_HEAD','demo.portal-owner',true],
 ['SHIFT_HEAD','demo.shift-a',false,'lc9.shift.read'],
 ['REFERENCE_ADMIN','demo.references',false,'org.read'],
 ['ACCESS_ADMIN','demo.access',false,'lc9.admin.overview'],
 ['TRAINEE','demo.learner',false,'plan.read'],
 ['INSTRUCTOR','demo.mech-01',false,'plan.read']
].map(([profile,login,transferred,start])=>{const a=accounts.find(x=>x.login===login);assert(a,profile);return {profile,login,password:a.password,transferred,start}});
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-ux-annual-'));let store,server,visual;
mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-02T05:00:00Z')});
try{
 const original=await openSecureQA({dataDir:path.join(source,'data'),nativeOnly:true});
 try{await original.copyCheckpoint(path.join(root,'data'))}finally{await original.close()}
 store=await openSecureQA({dataDir:path.join(root,'data'),nativeOnly:true});
 visual=await createNativeWorkBrowser(root,()=>server);
 server=createSecureQAServer({store,origin:visual.origin,cloudAiEnabled:false,editorAiEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 await visual.inspectUxAnnualDashboards(cases,dir);
 // Add an exact calendar acceptance fixture AFTER the existing visual run,
 // so no previous dashboard or MP baseline is changed. All mutations are
 // through native commands on the already-disposable checkpoint.
 const auth=login=>{const p=accounts.find(a=>a.login===login);assert(p,'Missing UX-6 fixture account');const a=store.authenticate(p.login,p.password);assert(a,'UX-6 fixture authentication failed');return {login:p.login,password:p.password,person:a.person_id,args:[a.id,a.credential_revision]}};
 const trainer=auth('demo.trainer-production'),owner=auth('demo.shop-01'),foreign=auth('demo.shop-04'),outsider=auth('demo.mech-01');
 const q={mode:'calendar',from:'2026-12-01',to:'2026-12-31'};
 const calendar=a=>store.calendarWorkspace(...a.args,q).items;
 const occupied=new Set([trainer,owner,foreign].flatMap(a=>calendar(a).map(x=>x.date)));
 const day=Array.from({length:29},(_,i)=>'2026-12-'+String(i+3).padStart(2,'0')).find(d=>!occupied.has(d));
 assert(day,'No empty December date for exact UX-6 fixture');
 const choices=store.taskOptions(...trainer.args,{source:null,owner_id:owner.person});
 assert(choices.owners.some(x=>x.id===owner.person));assert(choices.owners.some(x=>x.id===foreign.person));assert(!choices.owners.some(x=>x.id===outsider.person));
 const packet=(p,i)=>({source:null,title:'UX-6 QA календарь '+i,owner_id:p,due_on:day,kind:'corrective',priority:'normal',request_id:randomUUID()});
 await assert.rejects(store.createTask(...trainer.args,packet(outsider.person,'чужая область')),e=>e.status===403);
 const ids=[];
 for(let i=1;i<=5;i++){const t=await store.createTask(...trainer.args,packet(owner.person,i));assert(t.id);ids.push(t.id)}
 const other=await store.createTask(...trainer.args,packet(foreign.person,'чужое событие'));assert(other.id);
 assert.equal(new Set([...ids,other.id]).size,6);
 const rows=a=>calendar(a).filter(x=>x.date===day);
 assert.deepEqual(new Set(rows(trainer).map(x=>x.route?.id)),new Set([...ids,other.id]));assert.equal(rows(trainer).length,6);
 assert.deepEqual(new Set(rows(owner).map(x=>x.route?.id)),new Set(ids));assert.equal(rows(owner).length,5);
 assert.equal(rows(foreign).length,1);assert.equal(rows(foreign)[0].route?.id,other.id);
 assert.throws(()=>store.taskDetail(...owner.args,other.id),e=>e.status===404);
 const exactCalendar=await visual.inspectUx6Calendar({login:owner.login,password:owner.password,day,ids,foreignId:other.id},dir);
 assert.equal(exactCalendar.length,4);
 const reportPath=path.join(dir,'ux-annual-layout.json'),summary=JSON.parse(await fs.readFile(reportPath,'utf8'));
 summary.ux6_calendar_exact=exactCalendar;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // Confirm ordinary recipient labels against the independent scenario roster
 // and actual readable employment/shift records. A missing read must not be
 // replaced by a guessed 5/2. The leadership context below must show the
 // confirmed actual shift names even if the ordinary role lacks a catalog.
 const manifest=login=>{const p=people.find(p=>p.login===login);assert(p);return p};
 const unitName=p=>units.find(u=>u.key===p.unit).name;
 const scheduleName=p=>p.shift?shifts.find(s=>s.unit===p.unit&&s.key===p.shift).name:'График 5/2';
 const expectedLabel=(a,p,person)=>{
  const session=store.session(...a.args,true);
  const assignments=session.permissions.includes('employment.read')?store.listResources(a.args[0],'employment.read').filter(e=>e.person_id===person&&e.valid_from<=q.from.slice(0,7)+'-02'&&(!e.valid_to||e.valid_to>=q.from.slice(0,7)+'-02')):[];
  const e=assignments.length===1?assignments[0]:null;
  const directory=store.readResource(a.args[0],'person.read_directory',person);
  const unit=directory?.unit||(e&&store.readResource(a.args[0],'org.read',e.unit_id)?.name)||'Подразделение недоступно';
  if(unit!=='Подразделение недоступно')assert.equal(unit,unitName(p));
  const readableShift=e?.shift_id&&store.readResource(a.args[0],'shift.read',e.shift_id);
  if(readableShift)assert.equal(readableShift.name,scheduleName(p));
  const schedule=e&&(!p.shift&&!e.shift_id||p.shift&&readableShift)?scheduleName(p):'График не подтверждён / недоступен';
  return [p.name,unit,schedule].join(' · ');
 };
 for(const x of [owner,foreign]){
  const label=choices.owners.find(p=>p.id===x.person).label;
  assert.equal(label,expectedLabel(trainer,manifest(x.login),x.person));
 }
 const leader=auth('demo.shop'),shiftA=auth('demo.shift-a'),shiftB=auth('demo.shift-b'),commercialShift=auth('demo.com-shift-a');
 const leaderGrant=store.roleDashboardOptions(...leader.args).choices.find(x=>x.profile==='LC81_TWI_PRODUCTION_HEAD'&&x.can_manage);assert(leaderGrant);
 const mgmt=store.lc9LeadershipManagement(...leader.args,leaderGrant.grant_id,0);
 for(const x of [shiftA,shiftB]){
  const entry=mgmt.result_recipients.find(p=>p.person_id===x.person);assert(entry,'Missing confirmed direct shift recipient');
  const p=manifest(x.login);assert.equal(entry.label,[p.name,unitName(p),scheduleName(p)].join(' · '));
 }
 assert(!mgmt.result_recipients.some(x=>x.person_id===commercialShift.person));
 // Choose an existing authorized ordinary actor, never issue new access.
 let transfer=null;
 for(const actor of [trainer,leader]){
  try{
   const detail=store.taskDetail(...actor.args,ids[0]);
   if(detail.cap.handoff&&detail.handoff.some(x=>x.id===foreign.person)&&store.session(...actor.args,true).workspace_actions.includes('calendar.read')){
    transfer=actor;assert(!detail.handoff.some(x=>x.id===owner.person||x.id===outsider.person));
    assert.equal(detail.handoff.find(x=>x.id===foreign.person).label,expectedLabel(actor,manifest(foreign.login),foreign.person));break;
   }
  }catch(e){if(![403,404].includes(e.status))throw e}
 }
 assert(transfer,'No authorized ordinary handoff actor for the fixture');
 const recipientResult=await visual.inspectUx6RecipientForms({creator:{login:trainer.login,password:trainer.password},transfer:{login:transfer.login,password:transfer.password},ownerId:owner.person,foreignId:foreign.person,outsiderId:outsider.person,taskId:ids[0],day},dir);
 assert.equal(store.taskDetail(...transfer.args,ids[0]).owner,manifest(foreign.login).name);
 assert.equal(store.taskDetail(...transfer.args,ids[0]).due_on,day);
 assert.throws(()=>store.taskDetail(...owner.args,ids[0]),e=>e.status===404);
 summary.ux6_recipients={creation:recipientResult.creation_options,reviewer:recipientResult.reviewer_options,handoff:recipientResult.transfer,leadership_shift_labels:2};
 await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // Import a deliberately incomplete two-step draft through the real native
 // author form. The other step carries a photo and remains unchanged. This
 // fixture never enters agreement, publication or the effective catalog.
 const author=auth('demo.mech-01');
 const allowedOperations=store.libraryInfo(author.args[0],'sop').operations;
 const op=allowedOperations.find(x=>x.code==='DEMO-MECH-OP-08')||allowedOperations.find(x=>x.code.startsWith('DEMO-MECH-'));
 assert(op,'Missing authorized synthetic SOP operation');
 const code='QA-UX6-FIVE-FIELDS',title='UX-6 QA · переходы к полям СОП';
 const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4jkAAAAASUVORK5CYII=';
 const base={schemaVersion:2,document:{id:'QA-UX6-FIELDS',status:'Черновик',number:code,version:1},constructor:{schemaVersion:4,meta:{operation:title,workplace:'Учебный стенд',tools:'Учебный инструмент',safety:'Учебные условия'},steps:[{id:1,action:'Учебный полный шаг',keyMoments:['Учебный КМ'],reason:'Учебное основание',durationSeconds:15,hasPhoto:true,photoAnnotations:[]},{id:73,action:'',keyMoments:[''],reason:'',durationSeconds:0,hasPhoto:false,photoAnnotations:[]}],twi:{enabled:false}},photoAssets:{'1':{original:img,rendered:null,ext:'png',annotations:[]}}};
 const text=JSON.stringify({...base,integrity:{algorithm:'SHA-256',sha256:createHash('sha256').update(JSON.stringify(base)).digest('hex')}});
 const ctx={kind:'sop',command:'create',id:null,revision_id:null,operation_id:op.id,origin_id:null,origin_revision:null};
 const draft=await visual.saveImportedLibraryDraft({login:author.login,password:author.password,width:1440,packet:{request_id:randomUUID(),context:ctx,expected_revision:0,title,code,observed_at:null,text}});
 assert.equal(draft.state,'draft');assert(draft.revision_id);
 const sopResult=await visual.inspectUx6SopFields({login:author.login,password:author.password,doc:draft,code,stepId:73,goodId:1},dir);
 assert.equal(sopResult.checks.length,3);assert.equal(sopResult.revision_increment,2);
 summary.ux6_sop_fields=sopResult;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // The last two UX-6 gates use the actual confirmed December sheet and
 // one actual approved instructional session from the annual scenario.
 const matrixActor=auth('demo.head-mech'),matrixIndex=store.matrixPeriods(...matrixActor.args);
 assert.equal(matrixIndex.current_month,'2026-12');
 const matrixUnit=matrixIndex.units.find(u=>u.name===units.find(v=>v.key==='MECH').name);
 assert(matrixUnit?.current?.state==='active');
 const period=store.matrixPeriods(...matrixActor.args,matrixUnit.id,matrixIndex.current_month);
 assert(period.period?.can_open&&period.period.state==='active');
 const matrixView=store.matrixDetail(...matrixActor.args,period.period.matrix_id);
 const matrixChecks=await visual.inspectUx6AnnualMatrix({login:matrixActor.login,password:matrixActor.password,unitId:matrixUnit.id,month:matrixIndex.current_month,view:matrixView},dir);
 assert.equal(matrixChecks.length,4);assert.deepEqual(store.matrixDetail(...matrixActor.args,matrixView.id).cells,matrixView.cells);
 summary.ux6_annual_matrix=matrixChecks;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 const trainingSpec=trainingPlan.find(t=>t.month==='2026-12'&&t.instructor==='demo.shop-01'&&t.state==='intro');
 assert(trainingSpec&&trainingSpec.trainer===trainer.login);
 const sourceLabel=[operations.find(o=>o.key===trainingSpec.operation).name,manifest(trainingSpec.learner).name,trainingSpec.assigned_on].join(' · ');
 const available=store.calendarOptions(...trainer.args,'audit'),matches=available.sources.filter(x=>x.label===sourceLabel);
 assert.equal(matches.length,1,'Exact December source must be visible to its trainer');
 const auditSource=matches[0],training=store.trainingDetail(...trainer.args,auditSource.id);
 assert(training.approved&&training.instruction_held&&training.facts.length>0);assert.equal(training.mentor,manifest(trainingSpec.instructor).name);assert.equal(training.trainee,manifest(trainingSpec.learner).name);
 const assignmentOptions=store.calendarOptions(...trainer.args,'audit',auditSource.id);assert(assignmentOptions.owners.some(x=>x.id===trainer.person));
 const auditPlan=await store.createSchedule(...trainer.args,{type:'audit',source_id:auditSource.id,source_rev:auditSource.rev,owner_id:trainer.person,due_on:available.day});
 assert(auditPlan.id);
 const auditOptions=store.plannedAuditOptions(...trainer.args,auditPlan.id);
 assert(auditOptions.lc9&&auditOptions.assignment?.id===auditSource.id&&auditOptions.method?.method_code==='TWI_L1_RC1');
 assert.equal(auditOptions.method.criteria.length,20);
 assert.deepEqual(auditOptions.method.criteria.map(x=>[x.position,x.question]),RC1_CRITERIA.map(x=>[x.code,x.question]));
 assert(auditOptions.assignment.sessions.length>0);
 const missing=19,session=auditOptions.assignment.sessions.at(-1);
 assert(session.held_at.slice(0,10)<=auditOptions.day);
 const partial={assignment_id:auditOptions.assignment.id,assignment_rev:auditOptions.assignment.rev,method_id:auditOptions.method.id,session_id:session.id,observed_on:auditOptions.day,responses:auditOptions.method.criteria.map((x,i)=>({criterion_id:x.id,value:i===missing?null:i%2,note:''})),feedback:''};
 const draftSaved=await store.savePlannedAuditDraft(...trainer.args,{schedule_id:auditPlan.id,expected_revision:auditOptions.plan.rev,workplace_id:null,expected_draft_revision:auditOptions.draft_revision,audit:partial});
 const persisted=store.plannedAuditOptions(...trainer.args,auditPlan.id);
 assert.equal(persisted.draft_revision,draftSaved.rev);assert.deepEqual(persisted.draft.audit,partial);
 const auditChecks=await visual.inspectUx6AnnualAudit({login:trainer.login,password:trainer.password,options:persisted,missing},dir);
 assert.equal(auditChecks.length,4);assert.equal(store.calendarDetail(...trainer.args,auditPlan.id).state,'planned');
 assert.deepEqual(store.plannedAuditOptions(...trainer.args,auditPlan.id).draft,persisted.draft);
 summary.ux6_annual_audit=auditChecks;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 console.log('LC9_UX6_ANNUAL_MATRIX_AND_AUDIT_FOUR_WIDTHS_OK');
 const combinedCases=[['demo.head-learner',['LINE_MANAGER','TRAINEE']],['demo.mech-05',['INSTRUCTOR','TRAINEE','SOP_AUTHOR']]].map(([login,profiles])=>{const x=auth(login);return {login:x.login,password:x.password,profiles}});
 const combinedChecks=await visual.inspectUx7CombinedAccounts(combinedCases,dir);
 assert.equal(combinedChecks.length,8);summary.ux7_combined_accounts=combinedChecks;
 await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 console.log('LC9_UX1_ANNUAL_FOUR_WIDTHS_LAYOUT_OK',cases.length,60);
}finally{
 if(visual)await visual.close();
 if(server?.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.()});
 if(store)await store.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true});
}
