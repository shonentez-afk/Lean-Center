// Private synthetic annual copy only. No account data, keys or checkpoints
// in the evidence directory. Fixed site date matches the replay readback.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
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
 console.log('LC9_UX1_ANNUAL_FOUR_WIDTHS_LAYOUT_OK',cases.length,60);
}finally{
 if(visual)await visual.close();
 if(server?.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.()});
 if(store)await store.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true});
}
