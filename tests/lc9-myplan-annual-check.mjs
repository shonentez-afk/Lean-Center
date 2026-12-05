// Run only on a newly generated, private synthetic annual demo; never upload
// the credentials or data. All changes below affect a disposable checkpoint.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mock} from 'node:test';
import {openSecureQA} from '../server/lc81/store.mjs';
import {januaryPlans,people,operations,remarkPlan} from '../tools/lc9-demo-plan.mjs';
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
 const monthQuery={...query,to:'2026-12-31'},monthPlan=a=>s.calendarWorkspace(...a.args,monthQuery).items.filter(x=>x.route?.id===id&&x.route?.review_cycle);
 assert.equal(monthPlan(owner).length,0);
 const cal=s.calendarWorkspace(...owner.args,{...query,mode:'calendar'}).items.filter(x=>x.route?.id===id&&x.route?.review_cycle);assert.equal(cal.length,1);
 await assert.rejects(change(owner,command(initial,'take')),e=>e.status===409);await s.runNotificationBackground();assert.equal(feed(owner).length,0);check('31 days: calendar only, no action and no notice');
 time('2026-12-03');const open=card(owner);assert.equal(open.cycle.can_take,true);assert.equal(plan(owner).length,1);assert.equal(monthPlan(owner).length,1);assert.equal(monthPlan(owner)[0].due_on,'2027-01-02');assert.equal(s.calendarWorkspace(...owner.args,{...monthQuery,mode:'calendar'}).items.filter(x=>x.route?.id===id&&x.route?.review_cycle).length,0);await s.runNotificationBackground();const first=feed(owner)[0];assert(first);assert.equal(feed(owner).length,1);assert.deepEqual(first.route,plan(owner)[0].route);await s.runNotificationBackground();assert.equal(feed(owner).length,1);assert.equal(feed(owner)[0].id,first.id);check('30 days: one plan item, one notice, exact route and idempotent scan');
 await change(owner,command(open,'take'));const taken=card(owner);assert.equal(taken.cycle.state,'in_progress');assert.equal(taken.cycle.can_close,true);await assert.rejects(change(owner,command(open,'take')),e=>e.status===409);await assert.rejects(change(trainer,command(taken,'close',{note:'foreign actor'})),e=>e.status===403);check('take and stale revision / foreign actor rejection');
 await change(owner,command(taken,'close',{note:'Изменений не требуется'}));const end=card(owner);assert.equal(end.cycle.state,'closed');assert.equal(end.due_on,initial.due_on);assert.equal(end.cycle.due_on,initial.cycle.due_on);assert.equal(plan(owner).length,1);assert.equal(plan(owner)[0].pending,false);assert.equal(feed(owner).length,0);assert.throws(()=>s.resolveNotification(...owner.args,first.id),e=>e.status===404);check('close without changes: signed date preserved, history recorded, old notice invalid');
 const managed=card(trainer);assert(managed.choices.some(p=>p.id===next.person));await change(trainer,command(managed,'schedule',{person_id:next.person,due_on:'2026-12-08',note:'Внеплановый контроль'}));assert.equal(plan(owner).filter(x=>x.pending).length,0);assert.equal(plan(owner).filter(x=>!x.pending).length,1);assert.equal(s.libraryCard(...owner.args,id).review_history.filter(x=>x.id===end.cycle.id&&x.outcome==='unchanged').length,1);assert.equal(plan(next).filter(x=>x.pending).length,1);assert.notEqual(plan(next)[0].route.review_cycle,managed.cycle.id);await assert.rejects(change(owner,command(managed,'take')),e=>e.status===403);await s.runNotificationBackground();assert.equal(feed(next).length,1);assert.equal(feed(owner).length,0);const second=feed(next)[0].id;assert.notEqual(second,first.id);check('new explicitly scheduled cycle, reassignment, old owner rejected');
 await s.close();s=await start();const reentered=auth('demo.shop-01');assert.equal(card(reentered).cycle.due_on,'2026-12-08');assert.equal(plan(reentered).filter(x=>x.pending).length,1);assert.equal(feed(reentered)[0].id,second);check('checkpoint restart and new login');
 // MP-2A: actual employees and permissions in the isolated annual fixture.
 const executor=auth('demo.shop-01'),reviewer=auth('demo.trainer-production'),outsider=auth('demo.trainer-engineering'),other=auth('demo.shop-04');
 const options=s.taskOptions(...reviewer.args,{source:null,owner_id:executor.person});assert(options.reviewers.some(x=>x.id===reviewer.person));assert(!options.reviewers.some(x=>x.id===executor.person||x.id===outsider.person));
 const packet={source:null,title:'MP-2 QA · приёмка результата',owner_id:executor.person,due_on:'2026-12-08',kind:'corrective',priority:'normal',request_id:randomUUID(),result_review:{reviewer_id:reviewer.person,review_due_on:'2026-12-10',instruction:'Проверить наличие действующей инструкции на рабочем месте'}};
 await assert.rejects(s.createTask(...reviewer.args,{...packet,request_id:randomUUID(),result_review:{...packet.result_review,reviewer_id:executor.person}}),e=>e.status===403);
 await assert.rejects(s.createTask(...reviewer.args,{...packet,request_id:randomUUID(),result_review:{...packet.result_review,reviewer_id:outsider.person}}),e=>e.status===403);
 const task=await s.createTask(...reviewer.args,packet);assert(task.id);assert.equal((await s.createTask(...reviewer.args,packet)).id,task.id);
 const detail=a=>s.taskDetail(...a.args,task.id);
 const taskPlan=a=>s.calendarWorkspace(...a.args,query).items.filter(x=>x.route?.id===task.id);
 const taskFeed=a=>{let cursor=null,items=[];do{const p=s.notificationFeed(...a.args,{filter:'actions',limit:50,cursor});items.push(...p.items);cursor=p.next_cursor;}while(cursor);return items.filter(x=>x.route?.id===task.id)};
 const changeTask=(a,expected_revision,command,fields={})=>s.changeTask(...a.args,{id:task.id,expected_revision,command,fields});
 const implement=(rev,result)=>s.implementOwnTask(...executor.args,{id:task.id,expected_revision:rev,result});
 assert.equal(taskPlan(executor).length,1);assert.equal(taskPlan(reviewer).length,0);assert(detail(executor).cap.start);assert(!detail(executor).cap.implement);assert.throws(()=>detail(other),e=>e.status===404);
 await assert.rejects(implement(detail(executor).rev,'До начала'),e=>e.status===409);
 await changeTask(executor,detail(executor).rev,'start');
 await implement(detail(executor).rev,'Инструкция проверена');
 const submitted=detail(executor).rev;
 assert.equal(detail(executor).result_review.state,'submitted');assert(!detail(reviewer).cap.verify);assert(detail(reviewer).result_review.can_decide);assert.equal(taskPlan(executor)[0].state,'task_review_wait');assert.equal(taskPlan(reviewer).length,1);assert.equal(taskPlan(reviewer)[0].primary_action,'task-review');assert.equal(taskPlan(reviewer)[0].date,'2026-12-10');
 assert.equal(taskFeed(reviewer).length,1);assert.equal(taskFeed(executor).length,0);
 await assert.rejects(changeTask(executor,submitted,'review_accept',{note:''}),e=>e.status===403);
 await assert.rejects(changeTask(outsider,submitted,'review_accept',{note:''}),e=>e.status===403);
 await assert.rejects(changeTask(reviewer,submitted,'review_return',{note:''}),e=>e.status===400);
 await assert.rejects(changeTask(reviewer,submitted,'verify',{outcome:'effective',evidence:'Результат проверен',audit_id:null,assessment_id:null}),e=>e.status===409);
 await changeTask(reviewer,submitted,'review_return',{note:'Указать номер редакции'});
 assert.equal(detail(executor).result_review.state,'returned');assert.equal(detail(executor).result_review.decision,'Указать номер редакции');assert.equal(taskPlan(reviewer).length,0);assert.equal(taskFeed(reviewer).length,0);assert.equal(taskFeed(executor).length,1);
 await assert.rejects(changeTask(reviewer,submitted,'review_accept',{note:''}),e=>e.status===409);
 await implement(detail(executor).rev,'Действующая редакция проверена, номер указан');
 const again=detail(reviewer).rev;assert.equal(taskFeed(reviewer).length,1);
 await changeTask(reviewer,again,'review_accept',{note:'Результат принят'});
 assert.equal(detail(executor).result_review.state,'accepted');assert(detail(reviewer).cap.verify);assert.equal(detail(reviewer).verification.length,0);assert.equal(taskPlan(executor).length,1);assert.equal(taskPlan(executor)[0].pending,false);assert.equal(taskPlan(reviewer)[0].pending,false);assert.equal(taskFeed(reviewer).length,0);assert.equal(taskFeed(executor).length,0);
 const history=detail(executor).result_review.history;assert.equal(history.filter(x=>x.command==='implement').length,2);assert.equal(history.filter(x=>x.command==='review_return').length,1);assert.equal(history.filter(x=>x.command==='review_accept').length,1);
 await assert.rejects(changeTask(reviewer,again,'review_accept',{note:''}),e=>e.status===409);
 await s.close();s=await start();assert.equal(detail(auth('demo.shop-01')).result_review.state,'accepted');assert.deepEqual(detail(auth('demo.shop-01')).result_review.history,history);
 check('MP-2A: one task, explicit reviewer, return, resubmission, acceptance, notices, rights, CAS, restart; effectiveness remains separate');
 // MP-2B: exact production-head -> own principal shift-head chain.
 const prod=auth('demo.shop'),shiftA=auth('demo.shift-a'),shiftB=auth('demo.shift-b'),commercialShift=auth('demo.com-shift-a');
 const leader=s.roleDashboardOptions(...prod.args).choices.find(x=>x.profile==='LC81_TWI_PRODUCTION_HEAD'&&x.can_manage);assert(leader,'Missing production management grant');
 const mgmt=()=>s.lc9LeadershipManagement(...prod.args,leader.grant_id,0);
 const aRecipient=mgmt().result_recipients.find(x=>x.person_id===shiftA.person),bRecipient=mgmt().result_recipients.find(x=>x.person_id===shiftB.person);
 assert(aRecipient&&bRecipient,'Missing confirmed direct shift principals');
 // MP-3: resolve a January draft from the actual native candidate list.
 // The scenario manifest identifies participants, not runtime IDs.
 const fixturePlan=januaryPlans.find(x=>x.instructor==='demo.shop-02');assert(fixturePlan&&fixturePlan.responsible==='demo.shift-b'&&fixturePlan.head==='demo.shop');
 const name=login=>people.find(p=>p.login===login)?.name;
 const learnerMP3=auth(fixturePlan.learner),teacherMP3=auth(fixturePlan.instructor);
 const candidatesMP3=s.productionPlans(...reviewer.args).candidates.filter(t=>t.assigned_on===fixturePlan.assigned_on&&t.due_on===fixturePlan.due_on&&t.trainee===name(fixturePlan.learner)&&t.instructor===name(fixturePlan.instructor)&&t.operation===operations.find(o=>o.key===fixturePlan.operation)?.name);
 assert.equal(candidatesMP3.length,1,'Exact January draft candidate');const rowMP3=candidatesMP3[0];
 const planMP3=a=>s.calendarWorkspace(...a.args,query);
 const noticesMP3=()=>{let cursor=null,items=[];do{const p=s.notificationFeed(...learnerMP3.args,{filter:'actions',limit:50,cursor});items.push(...p.items);cursor=p.next_cursor;}while(cursor);return items.filter(n=>n.route?.id===rowMP3.id)};
 const noTrainingMP3=()=>{
  for(const [a,role] of [[teacherMP3,'teaching'],[learnerMP3,'learning']]){
   const p=planMP3(a);assert(!p.items.some(v=>v.route?.id===rowMP3.id));assert(!p.training_roles[role].items.some(v=>v.id===rowMP3.id));assert(!s.trainingDetail(...a.args,rowMP3.id).approved);
  }
  assert.equal(noticesMP3().length,0);
 };
 noTrainingMP3();
 const composition=await s.createProductionPlan(...reviewer.args,{title:'MP-3 QA · январский состав смены',from:rowMP3.assigned_on,to:rowMP3.due_on,rows:[{id:rowMP3.id,rev:rowMP3.rev}]});
 const voteMP3=a=>planMP3(a).items.filter(t=>t.route?.id===composition.id);
 const detailMP3=(a,stage,grant_id=null)=>s.productionPlanApprovalDetail(...a.args,{id:composition.id,stage,grant_id});
 const firstVote=voteMP3(shiftB);assert.equal(firstVote.length,1);assert.equal(firstVote[0].route.grant_id,bRecipient.grant_id);assert(!firstVote[0].overdue);
 assert.equal(voteMP3(shiftA).length,0);assert.equal(voteMP3(prod).length,0);assert.throws(()=>detailMP3(shiftA,'responsible',aRecipient.grant_id),e=>e.status===404);
 assert.deepEqual(detailMP3(shiftB,'responsible',bRecipient.grant_id).rows.map(t=>t.id),[rowMP3.id]);
 await assert.rejects(s.approveProductionPlan(...prod.args,{id:composition.id,kind:'head',note:'Преждевременная подпись'}),e=>e.status===409);
 noTrainingMP3();await s.lc9ApproveShiftPlan(...shiftB.args,{id:composition.id,grant_id:bRecipient.grant_id,note:'Первое согласование смены'});
 noTrainingMP3();assert.equal(voteMP3(shiftB).length,0);assert.throws(()=>detailMP3(shiftB,'responsible',bRecipient.grant_id),e=>e.status===404);
 assert.equal(voteMP3(prod).length,1);assert.equal(voteMP3(prod)[0].route.stage,'head');
 assert.deepEqual(detailMP3(prod,'head').rows.map(t=>t.id),[rowMP3.id]);
 time(new Date(Date.parse(rowMP3.due_on+'T00:00:00Z')+86400000).toISOString().slice(0,10));
 try{noTrainingMP3()}finally{time('2026-12-03')}
 const signedMP3=await s.approveProductionPlan(...prod.args,{id:composition.id,kind:'head',note:'Второе согласование'});
 assert.equal(signedMP3.status,'approved');assert.equal(voteMP3(prod).length,0);
 for(const [a,role] of [[teacherMP3,'teaching'],[learnerMP3,'learning']]){
  const d=s.trainingDetail(...a.args,rowMP3.id),p=planMP3(a);assert(d.approved);assert.equal(d.rev,rowMP3.rev+1);assert.equal(p.training_roles[role].items.filter(t=>t.id===rowMP3.id).length,1);assert.equal(p.items.filter(t=>t.route?.id===rowMP3.id&&t.pending).length,1);
 }
 const noticeMP3=noticesMP3();assert.equal(noticeMP3.length,1);await s.runNotificationBackground();assert.deepEqual(noticesMP3().map(n=>n.id),[noticeMP3[0].id]);
 await s.close();s=await start();assert(s.trainingDetail(...auth(fixturePlan.learner).args,rowMP3.id).approved);assert.equal(noticesMP3().length,1);
 check('MP-3: January shift composition, exact active votes, no preapproval work even after due date, same assignment and one notice after second signature and restart');
 assert(aRecipient.reviewers.some(x=>x.id===prod.person));assert(aRecipient.reviewers.some(x=>x.id===reviewer.person));assert(!aRecipient.reviewers.some(x=>x.id===shiftA.person||x.id===commercialShift.person));
 const assign={grant_id:leader.grant_id,command:'create_task',request_id:randomUUID(),owner_id:shiftA.person,owner_grant_id:aRecipient.grant_id,title:'MP-2B QA · проверить действующую СОП смены',due_on:'2026-12-08',priority:'normal',result_review:{reviewer_id:prod.person,review_due_on:'2026-12-10',instruction:'Проверить соответствие действующей редакции'}};
 const manage=f=>s.lc9ChangeLeadershipManagement(...prod.args,f);
 await assert.rejects(manage({...assign,request_id:randomUUID(),owner_id:commercialShift.person}),e=>e.status===403);
 const leadTask=await manage(assign);assert.equal((await manage(assign)).id,leadTask.id);
 const ld=x=>s.taskDetail(...x.args,leadTask.id),lp=x=>s.calendarWorkspace(...x.args,query).items.filter(t=>t.route?.id===leadTask.id);
 const lc=(x,command,fields={})=>s.changeTask(...x.args,{id:leadTask.id,expected_revision:ld(x).rev,command,fields});
 const leadFeed=x=>{let cursor=null,items=[];do{const p=s.notificationFeed(...x.args,{filter:'actions',limit:50,cursor});items.push(...p.items);cursor=p.next_cursor;}while(cursor);return items.filter(n=>n.route?.id===leadTask.id)};
 assert.equal(lp(shiftA).length,1);assert.equal(leadFeed(shiftA).length,1);assert.equal(lp(shiftB).length,0);assert.throws(()=>ld(shiftB),e=>e.status===404);
 await assert.rejects(s.changeTask(...shiftB.args,{id:leadTask.id,expected_revision:leadTask.rev,command:'start',fields:{}}),e=>e.status===403);
 await lc(shiftA,'start');await s.implementOwnTask(...shiftA.args,{id:leadTask.id,expected_revision:ld(shiftA).rev,result:'Инструкция проверена'});
 assert.equal(lp(shiftA)[0].state,'task_review_wait');assert.equal(lp(prod).length,1);assert.equal(leadFeed(prod).length,1);assert(ld(prod).result_review.can_decide);
 await assert.rejects(lc(prod,'review_return',{note:''}),e=>e.status===400);
 await assert.rejects(manage({grant_id:leader.grant_id,command:'verify_task',id:leadTask.id,expected_revision:ld(prod).rev,note:'Нельзя засчитать эффект до приёмки',outcome:'effective'}),e=>e.status===409);
 await lc(prod,'review_return',{note:'Указать номер редакции'});assert.equal(ld(shiftA).result_review.state,'returned');assert.equal(leadFeed(prod).length,0);
 const beforeTransfer=ld(shiftA).rev;
 await manage({grant_id:leader.grant_id,command:'handoff_task',id:leadTask.id,expected_revision:beforeTransfer,owner_id:shiftB.person,owner_grant_id:bRecipient.grant_id,note:'Явная передача второй смене'});
 assert.equal(lp(shiftA).length,0);assert.equal(leadFeed(shiftA).length,0);assert.throws(()=>ld(shiftA),e=>e.status===404);
 assert.equal(lp(shiftB).length,1);assert.equal(leadFeed(shiftB).length,1);assert.equal(ld(shiftB).result_review.decision,'Указать номер редакции');
 await assert.rejects(s.implementOwnTask(...shiftA.args,{id:leadTask.id,expected_revision:beforeTransfer+1,result:'Чужой результат'}),e=>e.status===403);
 await s.implementOwnTask(...shiftB.args,{id:leadTask.id,expected_revision:ld(shiftB).rev,result:'Номер редакции указан'});
 assert.equal(lp(prod).length,1);assert.equal(leadFeed(prod).length,1);
 // Reassign the submitted result to the independently entitled production
 // trainer. The issuer has a separate UNIT_HEAD grant, which must not let
 // them decide the result after they are no longer the designated reviewer.
 const reassign={grant_id:leader.grant_id,command:'review_assign_task',id:leadTask.id,expected_revision:ld(prod).rev,reviewer_id:reviewer.person,review_due_on:'2026-12-11',note:'Независимая проверка внутренним тренером'};
 await assert.rejects(manage({...reassign,reviewer_id:outsider.person}),e=>e.status===403);
 await assert.rejects(manage({...reassign,reviewer_id:shiftA.person}),e=>e.status===403);
 const oldNotice=leadFeed(prod)[0].id;
 const reassigned=await manage(reassign);assert.equal(reassigned.id,leadTask.id);assert.equal(reassigned.rev,reassign.expected_revision+1);
 await assert.rejects(manage(reassign),e=>e.status===409);
 assert.equal(lp(prod).length,0);assert.equal(leadFeed(prod).length,0);assert.throws(()=>s.resolveNotification(...prod.args,oldNotice),e=>e.status===404);
 assert.equal(lp(reviewer).length,1);assert.equal(lp(reviewer)[0].date,'2026-12-11');assert.equal(leadFeed(reviewer).length,1);assert(ld(reviewer).result_review.can_decide);
 await assert.rejects(s.changeTask(...prod.args,{id:leadTask.id,expected_revision:reassigned.rev,command:'review_accept',fields:{note:'Прежний проверяющий'}}),e=>e.status===403);
 // Immediate revocation, with the result itself and its journal retained.
 const access=auth('demo.access'),consoleView=s.lc9Console(...access.args);
 const trainerGrant=consoleView.grants.find(g=>g.person_id===reviewer.person&&g.can_revoke&&g.state==='active'&&g.scope.kind==='unit_tree');
 assert(trainerGrant,'Missing independently revocable trainer grant');
 const revoked=await s.lc9ConsoleRevoke(...access.args,{grant_id:trainerGrant.id,expected_policy_revision:trainerGrant.policy_revision,note:'MP-2B QA: отзыв проверяющего',confirmed:true});assert.equal(revoked.state,'revoked');
 assert.throws(()=>ld(reviewer),e=>e.status===404);assert.equal(leadFeed(reviewer).length,0);
 await assert.rejects(s.changeTask(...reviewer.args,{id:leadTask.id,expected_revision:reassigned.rev,command:'review_accept',fields:{note:'После отзыва'}}),e=>e.status===403);
 assert.equal(ld(shiftB).result_review.state,'submitted');assert(!ld(shiftB).result_review.reviewer_live);
 const repaired=await manage({...reassign,expected_revision:reassigned.rev,reviewer_id:prod.person,note:'Назначение действующего проверяющего после отзыва'});
 assert.equal(repaired.id,leadTask.id);assert.equal(lp(prod).length,1);assert.equal(leadFeed(prod).length,1);assert.notEqual(leadFeed(prod)[0].id,oldNotice);
 await lc(prod,'review_accept',{note:'Принято'});
 assert.equal(ld(shiftB).result_review.state,'accepted');assert.equal(ld(prod).verification.length,0);assert.equal(lp(shiftB).length,1);assert.equal(lp(shiftB)[0].pending,false);assert.equal(lp(prod)[0].pending,false);assert.equal(leadFeed(prod).length,0);
 const leadHistory=ld(shiftB).result_review.history;
 assert.equal(leadHistory.filter(x=>x.command==='handoff').length,1);assert.equal(leadHistory.filter(x=>x.command==='implement').length,2);assert.equal(leadHistory.filter(x=>x.command==='review_assign').length,2);
 await s.close();s=await start();assert.equal(ld(auth('demo.shift-b')).result_review.state,'accepted');assert.deepEqual(ld(auth('demo.shift-b')).result_review.history,leadHistory);
 check('MP-2B: dedicated exact production/shift task, neighbor and commercial denial, return, handoff, resubmission, reviewer reassignment, revocation, repair, acceptance, no automatic effectiveness, same ID and restart');
 // MP-4 clarification on an isolated generated-year copy. Preserve the
 // seeded taken remark, and race two independently authorized recipients
 // on a second submission with identical expected revisions.
 const spec=remarkPlan.find(x=>x.state==='open');assert(spec);
 const ra=auth(spec.author),rt=auth(spec.recipient),rh=auth(spec.head),foreignReviewer=auth('demo.trainer-engineering');
 const seedRemark=s.remarkList(...rt.args).items.find(x=>x.state==='review'&&x.routing?.mine);assert(seedRemark,'Taken annual open remark');
 const activeRemark=(a,id)=>s.calendarWorkspace(...a.args,query).items.filter(t=>t.route?.type==='remark'&&t.route.id===id&&t.pending);
 const remarkFeed=(a,id,filter='all')=>{let cursor=null,items=[];do{const p=s.notificationFeed(...a.args,{filter,limit:50,cursor});items.push(...p.items);cursor=p.next_cursor;}while(cursor);return items.filter(n=>n.route?.type==='remark'&&n.route.id===id)};
 assert.equal(activeRemark(rt,seedRemark.id).length,1);assert.equal(remarkFeed(rt,seedRemark.id).filter(n=>n.kind==='remark_received').length,1);
 const draft=await s.beginRemark(...ra.args,{id:randomUUID(),kind:'step',revision_id:seedRemark.revision_id,step:seedRemark.step,workplace_id:null});
 const freshRemark=await s.submitRemark(...ra.args,{id:draft.id,expected_revision:draft.rev,description:'MP-4 QA: отдельная проверка изображения',photo:null});
 const rid=freshRemark.id,rd=a=>s.remarkDetail(...a.args,rid),assignRemark=(a,d,who,note='Явная передача разбора')=>s.assignRemark(...a.args,{id:rid,expected_revision:d.rev,expected_assignment_id:d.routing?.assignment_id??null,account_id:who,note});
 const decide=(a,d,command,note=null,task=null)=>s.changeRemark(...a.args,{id:rid,expected_revision:d.rev,assignment_id:d.routing?.assignment_id??null,command,note,task});
 const initialRemarkClaims=[rd(rt),rd(rh)],signals=[];
 for(const a of [rt,rh]){
  assert(s.remarkList(...a.args).items.some(t=>t.id===rid));assert(rd(a).can_take&&!rd(a).can_assign&&!rd(a).can_review);assert.equal(activeRemark(a,rid).length,0);
  const list=remarkFeed(a,rid);assert.equal(list.length,1);assert.equal(list[0].kind,'remark_received');assert(!list[0].pending&&!list[0].read_at);signals.push(list[0]);
  assert.deepEqual(s.resolveNotification(...a.args,list[0].id).route,{type:'remark',id:rid});assert.equal(remarkFeed(a,rid,'actions').length,0);
  await assert.rejects(assignRemark(a,rd(a),a.id),e=>e.status===403);
  await assert.rejects(decide(a,rd(a),'accept','Преждевременное решение'),e=>e.status===403);
 }
 assert.notEqual(signals[0].id,signals[1].id);
 assert.throws(()=>rd(foreignReviewer),e=>e.status===404);
 assert(!s.remarkList(...foreignReviewer.args).items.some(x=>x.id===rid));assert.equal(remarkFeed(foreignReviewer,rid).length,0);
 assert.throws(()=>s.resolveNotification(...foreignReviewer.args,signals[0].id),e=>e.status===404);
 assert.throws(()=>s.resolveNotification(...rh.args,signals[0].id),e=>e.status===404);
 await assert.rejects(assignRemark(ra,freshRemark,ra.id),e=>e.status===403);
 await assert.rejects(decide(ra,freshRemark,'take'),e=>e.status===403);
 await s.readNotification(...rt.args,{id:signals[0].id});assert(remarkFeed(rt,rid)[0].read_at);assert(!remarkFeed(rh,rid)[0].read_at);
 assert(rd(rt).can_take&&rd(rh).can_take);assert.equal(activeRemark(rt,rid).length,0);assert.equal(activeRemark(rh,rid).length,0);
 // Competing writes use the same remark revision and null assignment.
 const results=await Promise.allSettled([decide(rt,initialRemarkClaims[0],'take'),decide(rh,initialRemarkClaims[1],'take')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);const loss=results.find(x=>x.status==='rejected');assert.equal(loss.reason.status,409);
 const index=results.findIndex(x=>x.status==='fulfilled'),winner=[rt,rh][index],loser=[rt,rh][1-index],started=results[index].value;
 assert.equal(started.state,'review');assert.equal(started.rev,freshRemark.rev+1);assert.equal(started.reviewer_history.length,1);assert(started.routing.mine);
 const loserView=rd(loser);assert(!loserView.can_take&&!loserView.can_review&&!loserView.can_assign);assert(loserView.routing.name);
 assert.equal(activeRemark(winner,rid).length,1);assert.equal(activeRemark(loser,rid).length,0);
 for(const [i,a] of [rt,rh].entries()){const list=remarkFeed(a,rid);assert.equal(list.length,1);assert.equal(list[0].id,signals[i].id);assert.deepEqual(s.resolveNotification(...a.args,signals[i].id).route,{type:'remark',id:rid})}
 await s.readNotification(...loser.args,{id:signals[1-index].id});assert.equal(activeRemark(winner,rid).length,1);
 await assert.rejects(decide(loser,rd(loser),'accept','Чужое решение'),e=>e.status===403);
 await assert.rejects(assignRemark(loser,rd(loser),loser.id),e=>e.status===403);
 assert.throws(()=>s.remarkDetail(...loser.args,rid,started.routing.assignment_id),e=>e.status===404);
 // The losing reader sees the final result with the exact responsible
 // person even without transfer. No auto-revision, task or second claim.
 const reason='Проверить метку отдельным мероприятием';
 const accepted=await decide(winner,rd(winner),'accept',reason);assert.equal(accepted.state,'accepted');assert.equal(accepted.task,null);
 assert.equal(activeRemark(winner,rid).length,0);assert.equal(activeRemark(loser,rid).length,0);assert.equal(rd(loser).routing.name,loserView.routing.name);assert(rd(loser).history.some(x=>x.command==='accept'&&x.note===reason));
 assert.equal(rd(ra).state,'accepted');assert(rd(ra).history.some(x=>x.command==='accept'&&x.note===reason));assert(remarkFeed(ra,rid).some(x=>x.kind==='remark_accepted'));
 const ownerRemark=auth('demo.logistics-01');assert(accepted.owners.some(x=>x.id===ownerRemark.person));
 const action={title:'MP-4 QA: проверить контрольную метку',owner_id:ownerRemark.person,due_on:'2026-12-10',priority:'normal'};
 const linked=await decide(winner,accepted,'task','Связанная работа по замечанию',action);assert.equal(linked.state,'task');assert(linked.task.id);
 await assert.rejects(decide(winner,accepted,'task','Дублирующее мероприятие',action),e=>e.status===409);
 assert.equal(s.taskDetail(...rh.args,linked.task.id).remark_id,rid);
 assert.equal(s.calendarWorkspace(...ownerRemark.args,query).items.filter(x=>x.route?.id===linked.task.id).length,1);
 const authorView=rd(ra);assert.equal(authorView.state,'task');assert(authorView.task.linked);assert.equal(authorView.revision_id,seedRemark.revision_id);assert.equal(authorView.step,seedRemark.step);
 assert(s.listResources(ra.id,'sop.read_effective').some(x=>x.revision_id===seedRemark.revision_id));
 assert.equal(activeRemark(rt,seedRemark.id).length,1);
 // Retain the former MP-4 explicit handoff and revoked-scope recovery
 // on the separate original remark. Only the current owner can transfer.
 const seedDetail=a=>s.remarkDetail(...a.args,seedRemark.id),seedAssign=(a,d,target,note)=>s.assignRemark(...a.args,{id:seedRemark.id,expected_revision:d.rev,expected_assignment_id:d.routing.assignment_id,account_id:target.id,note});
 const oldSeed=seedDetail(rt);await assert.rejects(seedAssign(rh,seedDetail(rh),rh,'Чужое назначение'),e=>e.status===403);
 const handed=await seedAssign(rt,oldSeed,rh,'Передать руководителю склада');assert(!handed.can_review);assert(seedDetail(rh).can_review);assert.equal(handed.rev,oldSeed.rev);assert.equal(handed.reviewer_history.length,2);
 assert.equal(activeRemark(rt,seedRemark.id).length,0);assert.equal(activeRemark(rh,seedRemark.id).length,1);assert.throws(()=>s.remarkDetail(...rt.args,seedRemark.id,oldSeed.routing.assignment_id),e=>e.status===404);
 const assignmentNotice=remarkFeed(rh,seedRemark.id,'actions')[0];assert(assignmentNotice);
 const handedBack=await seedAssign(rh,seedDetail(rh),rt,'Передать обратно тренеру');assert(!handedBack.can_review);assert(seedDetail(rt).can_review);assert.equal(handedBack.reviewer_history.length,3);
 assert.throws(()=>s.resolveNotification(...rh.args,assignmentNotice.id),e=>e.status===404);
 const seedSignal=remarkFeed(rt,seedRemark.id).find(x=>x.kind==='remark_received');assert(seedSignal);
 const seedNotice=remarkFeed(rt,seedRemark.id,'actions')[0],seedCard=seedDetail(rt);assert(seedNotice);
 const commercialGrant=s.lc9Console(...access.args).grants.find(g=>g.person_id===rt.person&&g.can_revoke&&g.state==='active'&&g.scope.kind==='unit_tree');assert(commercialGrant);
 await s.lc9ConsoleRevoke(...access.args,{grant_id:commercialGrant.id,expected_policy_revision:commercialGrant.policy_revision,note:'MP-4 QA: отзыв полномочия разбора',confirmed:true});
 assert.throws(()=>s.remarkDetail(...rt.args,seedRemark.id,seedCard.routing.assignment_id),e=>e.status===404);
 assert.throws(()=>s.resolveNotification(...rt.args,seedNotice.id),e=>e.status===404);assert.throws(()=>s.resolveNotification(...rt.args,seedSignal.id),e=>e.status===404);
 const recover=seedDetail(rh);assert(recover.can_assign&&!recover.can_review);assert.equal(recover.routing.state,'unassigned');
 const reassignedSeed=await seedAssign(rh,recover,rh,'Восстановление адресного разбора после отзыва');
 assert(reassignedSeed.can_review);assert.equal(activeRemark(rh,seedRemark.id).length,1);assert.equal(remarkFeed(rh,seedRemark.id,'actions').length,1);
 await s.close();s=await start();assert.equal(rd(auth(spec.author)).state,'task');assert.equal(s.taskDetail(...auth(spec.head).args,linked.task.id).remark_id,rid);
 assert.equal(activeRemark(auth(spec.head),seedRemark.id).length,1);
 assert.equal(remarkFeed(auth(spec.head),rid).filter(n=>n.kind==='remark_received').length,1);
 check('MP-4 clarified: two distinct signals, atomic competing claims 1/2, one personal obligation, second sees result, author sees result, foreign denied, read independent, explicit owner handoff, revoke/recover and restart');
}finally{if(s)await s.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true});}
