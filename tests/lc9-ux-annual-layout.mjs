// Private synthetic annual copy only. No account data, keys or checkpoints
// in the evidence directory. Fixed site date matches the replay readback.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {randomUUID} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {createNativeWorkBrowser} from './lc9-native-work-browser.mjs';
import {scenarioVersion,seed} from '../tools/lc9-demo-plan.mjs';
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
 console.log('LC9_UX1_ANNUAL_FOUR_WIDTHS_LAYOUT_OK',cases.length,60);
}finally{
 if(visual)await visual.close();
 if(server?.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.()});
 if(store)await store.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true});
}
