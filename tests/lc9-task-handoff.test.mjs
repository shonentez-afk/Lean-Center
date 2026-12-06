import test from 'node:test';
import assert from 'node:assert/strict';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {ROLE_PRESETS} from '../server/lc81/role-presets.mjs';
import {MANAGER_PERMISSIONS} from '../server/lc81/access-contract.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {taskParticipants,formatTaskVerificationTime} from '../server/lc81/quality-commands.mjs';
const reject=status=>e=>e?.status===status;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
test('LC9 task handoff: native history, single scoped grant, new owner plan and notice, no duplicate, stale and closed rejection',async()=>{
 const x=await setupApproval({lc9Org:true});let s=x.store,server,reopened;
 try{
  const admin=x.admin.id,manager=x.users.leader.id,other=x.users.outsideLeader.id,m=x.orgPilot.members,day=x.day,site=s.adminData(admin,1).site;
  const role=async(code,permissions)=>{const r=await s.createReference(admin,'business_role',{code,name:code},1);await s.setPolicy(admin,{role_id:r.id,revision:0,permissions},1);return r.id};
  const hp=ROLE_PRESETS.find(r=>r.key==='unit_head').permissions;
  assert(hp.includes('task.handoff'));assert(!MANAGER_PERMISSIONS.includes('task.handoff'));
  const head=await role('LC9-HANDOFF-HEAD',hp),personal=await role('LC9-HANDOFF-SELF',['person.read_basic','task.read','task.detail','task.implement_own','task.start','plan.read','calendar.read','calendar.detail']);
  const bind=(a,role_id,scope)=>s.assignAccess(admin,{account_id:a,role_id,scope,valid_to:null},1);
  await bind(manager,head,{kind:'unit_tree',unit_id:x.unit});await bind(other,head,{kind:'unit_tree',unit_id:x.unitB});
  const accounts={};
  for(const name of ['a','b','c','d']){
   const created=await s.createAccount(admin,{person_id:m[name].person,login:'lc9-task-'+name,password:x.password,generate:false},1);accounts[name]=created.id;
   if(name!=='d')await bind(created.id,personal,{kind:'self'});
  }
  const task=await s.createTask(manager,1,{source:null,title:'Передача открытого поручения',owner_id:m.a.person,due_on:day,kind:'corrective',priority:'normal'});
  const feed=a=>s.notificationFeed(a,1,{limit:50}).items.filter(v=>v.route.id===task.id);
  const plan=a=>s.calendarWorkspace(a,1,{mode:'plan',from:day,to:day}).items.filter(v=>v.route?.id===task.id);
  const before=feed(accounts.a);assert.equal(before.length,1);assert(before[0].pending);assert.equal(plan(accounts.a).length,1);assert.equal(feed(accounts.b).length,0);
  await s.readNotification(accounts.a,1,{id:before[0].id});
  await s.changeTask(accounts.a,1,{id:task.id,expected_revision:task.rev,command:'start',fields:{}});
  const d=s.taskDetail(manager,1,task.id),change=(owner_id,actor=manager,rev=d.rev)=>s.changeTask(actor,1,{id:task.id,expected_revision:rev,command:'handoff',fields:{owner_id,reason:'Передача обязанностей'}});
  assert.equal(d.state,'in_progress');assert(d.cap.handoff);assert(d.handoff.some(v=>v.id===m.b.person));assert(!d.handoff.some(v=>v.id===m.c.person||v.id===m.d.person||v.id===m.a.person));
  await assert.rejects(change(m.c.person),reject(403));await assert.rejects(change(m.d.person),reject(403));await assert.rejects(change(m.b.person,accounts.a),reject(403));await assert.rejects(change(m.b.person,other),reject(403));
  await assert.rejects(change(m.b.person,manager,task.rev),reject(409));
  const beforeAdmin=s.adminData(admin,1);
  const origin='https://qa.invalid';server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/lc81/',headers={'content-type':'application/json',origin,'x-lc81-request':'1'};
  async function login(name){const v=await fetch(url+'login',{method:'POST',headers,body:JSON.stringify({login:name,password:x.password})});assert.equal(v.status,200);return v.headers.get('set-cookie').split(';')[0]}
  const mc=await login('leader'),wc=await login('lc9-task-a');
  const body=JSON.stringify({id:task.id,expected_revision:d.rev,command:'handoff',fields:{owner_id:m.b.person,reason:'Передача обязанностей'}});
  const post=(cookie,extra={})=>fetch(url+'tasks/change',{method:'POST',headers:{...headers,cookie,...extra},body});
  assert.equal((await post(wc)).status,403);assert.equal((await post(mc,{origin:'https://other.invalid'})).status,403);
  const changed=await post(mc);assert.equal(changed.status,200,await changed.clone().text());const saved=await changed.json();assert.equal(saved.id,task.id);assert.equal(saved.rev,d.rev+1);
  assert.equal((await post(mc)).status,409);
  const after=s.taskDetail(manager,1,task.id);assert.equal(after.owner,'Учебный LC9 b');assert.equal(after.state,d.state);assert.equal(after.due_on,d.due_on);assert.equal(after.source,d.source);assert.equal(after.title,d.title);
  assert.equal(after.ownership.length,1);assert.equal(after.ownership[0].previous,'Учебный LC9 a');assert.equal(after.ownership[0].owner,'Учебный LC9 b');assert.equal(after.ownership[0].reason,'Передача обязанностей');
  assert.throws(()=>s.taskDetail(accounts.a,1,task.id),reject(404));assert.equal(plan(accounts.a).length,0);assert.equal(feed(accounts.a).length,0);
  assert.equal(plan(accounts.b).length,1);assert.equal(feed(accounts.b).length,1);assert.equal(feed(accounts.b)[0].label,'Передано мероприятие');assert(feed(accounts.b)[0].pending);
  assert.equal(s.taskDetail(accounts.b,1,task.id).ownership.length,0);
  await assert.rejects(s.implementOwnTask(accounts.a,1,{id:task.id,expected_revision:saved.rev,result:'Попытка старого исполнителя'}),reject(403));
  assert.deepEqual(s.adminData(admin,1).grants,beforeAdmin.grants);assert.deepEqual(s.adminData(admin,1).accounts,beforeAdmin.accounts);
  assert.equal(s.listResources(manager,'task.read').filter(v=>v.id===task.id).length,1);
  // Two separate scopes cannot be combined. Only a genuinely broader single
  // grant can approve the second transfer; the preserved history is retained.
  await bind(manager,head,{kind:'unit_tree',unit_id:x.unitB});
  await assert.rejects(change(m.c.person,manager,saved.rev),reject(403));
  await bind(manager,head,{kind:'unit_tree',unit_id:site});
  const second=await change(m.c.person,manager,saved.rev);
  assert.equal(s.taskDetail(manager,1,task.id).ownership.length,2);
  assert.throws(()=>s.taskDetail(other,1,task.id),reject(404),'new unit alone does not read the historic composite');
  assert.equal(plan(accounts.b).length,0);assert.equal(feed(accounts.b).length,0);assert.equal(plan(accounts.c).length,1);assert(feed(accounts.c)[0].pending);
  const done=await s.implementOwnTask(accounts.c,1,{id:task.id,expected_revision:second.rev,result:'Фактический результат'});
  const reviewed=s.taskDetail(manager,1,task.id);assert.equal(reviewed.state,'implemented');assert(!reviewed.cap.handoff);assert.equal(reviewed.result,'Фактический результат');
  await assert.rejects(change(m.b.person,manager,reviewed.rev),reject(409));
  const persisted=reviewed.ownership;await close(server);server=null;await s.close();reopened=await openSecureQA({dataDir:x.target});s=reopened;
  assert.deepEqual(s.taskDetail(manager,1,task.id).ownership,persisted);assert.equal(s.taskDetail(accounts.c,1,task.id).result,'Фактический результат');
  assert.equal(feed(accounts.a).length,0);assert.equal(feed(accounts.b).length,0);assert(feed(accounts.c).some(v=>v.kind==='task_assigned'&&!v.pending));
  console.log('LC9_TASK_HANDOFF_ATOMIC_HISTORY_SCOPE_PLAN_NOTICE_AND_RESTART_OK');
 }finally{await close(server);if(reopened)await reopened.close();await x.cleanup()}
});

test('UX-7f: task identity equality, exact local timestamp and explicit unconfigured clock',()=>{
 const a='a',b='b',same='Учебный Тёзка';
 assert.deepEqual(taskParticipants(a,a,same,same),{owner:same,subject:same,same_participant:true});
 assert.deepEqual(taskParticipants(a,b,same,same),{owner:same,subject:same,same_participant:false});
 assert.equal(taskParticipants(a,a,same,null).same_participant,false);
 assert.equal(taskParticipants(null,null,same,same).same_participant,false);
 const t='2026-11-05T02:00:01.450Z';
 assert.equal(formatTaskVerificationTime(t,'Asia/Novokuznetsk',true),'05.11.2026 09:00');
 assert.equal(formatTaskVerificationTime(t,'UTC',false),'05.11.2026 02:00 UTC');
 assert.equal(formatTaskVerificationTime('2026-11-04T22:30:59.999Z','Asia/Novokuznetsk',true),'05.11.2026 05:30');
 assert.equal(formatTaskVerificationTime('2026-01-01T04:30:00Z','America/New_York',true),'31.12.2025 23:30');
 assert.equal(formatTaskVerificationTime('2026-07-01T04:30:00Z','America/New_York',true),'01.07.2026 00:30');
 assert.equal(formatTaskVerificationTime('bad','UTC',true),null);
 console.log('LC9_UX7F_TASK_IDENTITY_AND_SITE_CLOCK_OK');
});
