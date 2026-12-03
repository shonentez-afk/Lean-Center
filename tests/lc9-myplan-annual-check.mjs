// Run only on a newly generated, private synthetic annual demo; never upload
// the credentials or data. All changes below affect a disposable checkpoint.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {openSecureQA} from '../server/lc81/store.mjs';
const source=path.resolve(process.argv[2]||'');
assert(process.argv.length===3&&/^lc9-demo-/.test(path.basename(source)),'Use a fresh synthetic demo directory');
const accounts=JSON.parse(await fs.readFile(path.join(source,'private-logins.json'),'utf8'));
assert.equal(accounts.length,110);assert(accounts.every(x=>typeof x.login==='string'&&x.login.startsWith('demo.')));
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-myplan-check-'));let s;
mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-02T05:00:00Z')});
const time=day=>mock.timers.setTime(Date.parse(day+'T05:00:00Z'));
const check=(label)=>console.log('PASS',label);
const start=async()=>openSecureQA({dataDir:path.join(root,'data'),nativeOnly:true});
const auth=login=>{const p=accounts.find(a=>a.login===login);assert(p,'Missing fixture account');const a=s.authenticate(p.login,p.password);assert(a,'Fixture login failed');return {id:a.id,rev:a.credential_revision,person:a.person_id,args:[a.id,a.credential_revision]};};
const query={mode:'plan',from:'2026-12-01',to:'2027-01-31'};
try{
 const input=await openSecureQA({dataDir:path.join(source,'data'),nativeOnly:true});try{await input.copyCheckpoint(path.join(root,'data'));}finally{await input.close()}
 s=await start();
 const leadership=['demo.production','demo.shift-a','demo.shift-b','demo.shift-c','demo.commercial','demo.com-shift-a','demo.com-shift-b'];
 for(const login of leadership){const a=auth(login),v=s.session(...a.args,true);assert(v.workspace_actions.includes('plan.read'));assert(v.lc9_navigation.menu.some(x=>x.action==='plan.read'));assert(['lc9.leadership.read','lc9.shift.read'].includes(v.lc9_navigation.start));assert(!v.permissions.includes('plan.read'));assert(!v.permissions.includes('calendar.read'));assert.equal(s.calendarWorkspace(...a.args,query).mode,'plan');assert.throws(()=>s.calendarWorkspace(...a.args,{...query,mode:'calendar'}),e=>e.status===403);}
 check('seven leadership profiles: personal plan and unchanged home; no general calendar right');
 const owner=auth('demo.shop-04'),trainer=auth('demo.trainer-production'),next=auth('demo.shop-01');
 const id=s.listResources(owner.id,'sop.read_effective').find(x=>x.code==='DEMO-СОП-024')?.revision_id;assert(id,'Missing reference SOP');
 const card=a=>s.libraryCard(...a.args,id).review_owner;
 const plan=a=>s.calendarWorkspace(...a.args,query).items.filter(x=>x.route?.id===id&&x.route?.review_cycle);
 const feed=a=>{let cursor=null,items=[];do{const p=s.notificationFeed(...a.args,{filter:'actions',limit:50,cursor});items.push(...p.items);cursor=p.next_cursor;}while(cursor);return items.filter(x=>x.route?.id===id&&x.route?.review_cycle);};
 const command=(x,command,fields={})=>({revision_id:id,cycle_id:x.cycle.id,expected_revision:x.cycle.rev,expected_owner_revision:x.rev,command,fields});
 const change=(a,f)=>s.changeSopReviewCycle(...a.args,f);
 const initial=card(owner);assert.equal(initial.cycle.due_on,'2027-01-02');assert.equal(initial.cycle.can_take,false);assert.equal(initial.cycle.revision_in_progress,false);assert.equal(plan(owner).length,0);
 const cal=s.calendarWorkspace(...owner.args,{...query,mode:'calendar'}).items.filter(x=>x.route?.id===id&&x.route?.review_cycle);assert.equal(cal.length,1);
 await assert.rejects(change(owner,command(initial,'take')),e=>e.status===409);await s.runNotificationBackground();assert.equal(feed(owner).length,0);check('31 days: calendar only, no action and no notice');
 time('2026-12-03');const open=card(owner);assert.equal(open.cycle.can_take,true);assert.equal(plan(owner).length,1);await s.runNotificationBackground();const first=feed(owner)[0];assert(first);assert.equal(feed(owner).length,1);assert.deepEqual(first.route,plan(owner)[0].route);await s.runNotificationBackground();assert.equal(feed(owner).length,1);assert.equal(feed(owner)[0].id,first.id);check('30 days: one plan item, one notice, exact route and idempotent scan');
 await change(owner,command(open,'take'));const taken=card(owner);assert.equal(taken.cycle.state,'in_progress');assert.equal(taken.cycle.can_close,true);await assert.rejects(change(owner,command(open,'take')),e=>e.status===409);await assert.rejects(change(trainer,command(taken,'close',{note:'foreign actor'})),e=>e.status===403);check('take and stale revision / foreign actor rejection');
 await change(owner,command(taken,'close',{note:'Изменений не требуется'}));const end=card(owner);assert.equal(end.cycle.state,'closed');assert.equal(end.due_on,initial.due_on);assert.equal(end.cycle.due_on,initial.cycle.due_on);assert.equal(plan(owner).length,1);assert.equal(plan(owner)[0].pending,false);assert.equal(feed(owner).length,0);assert.throws(()=>s.resolveNotification(...owner.args,first.id),e=>e.status===404);check('close without changes: signed date preserved, history recorded, old notice invalid');
 const managed=card(trainer);assert(managed.choices.some(p=>p.id===next.person));await change(trainer,command(managed,'schedule',{person_id:next.person,due_on:'2026-12-08',note:'Внеплановый контроль'}));assert.equal(plan(owner).filter(x=>x.pending).length,0);assert.equal(plan(next).filter(x=>x.pending).length,1);assert.notEqual(plan(next)[0].route.review_cycle,managed.cycle.id);await assert.rejects(change(owner,command(managed,'take')),e=>e.status===403);await s.runNotificationBackground();assert.equal(feed(next).length,1);assert.equal(feed(owner).length,0);const second=feed(next)[0].id;assert.notEqual(second,first.id);check('new explicitly scheduled cycle, reassignment, old owner rejected');
 await s.close();s=await start();const reentered=auth('demo.shop-01');assert.equal(card(reentered).cycle.due_on,'2026-12-08');assert.equal(plan(reentered).filter(x=>x.pending).length,1);assert.equal(feed(reentered)[0].id,second);check('checkpoint restart and new login');
}finally{if(s)await s.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true});}
