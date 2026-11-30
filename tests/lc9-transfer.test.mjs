import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
const datePlus=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const reject=status=>e=>e?.status===status;
test('LC9 dated transfer is atomic; work and reporting links clipped; no grant expansion',async()=>{
 const x=await setupApproval({workplaceQr:true,lc9Org:true});
 let s=x.store,reopened;
 try{
  const {shiftA,shiftB,members:m}=x.orgPilot,p=x.workplacePilot,admin=x.admin.id,manager=x.users.manager.id,day=x.day,from='2020-01-01',tomorrow=datePlus(day,1),until=datePlus(day,30);
  const snapshot=()=>s.lc9OrgLinks(admin,1),all=()=>s.adminData(admin,1);
  const change=f=>s.lc9ChangeOrgLinks(admin,1,{note:'Учебное основание',...f});
  for(const [shift_id,unit_id] of [[shiftA,x.unit],[shiftB,x.unitB]])await change({command:'bind_shift',shift_id,unit_id,local_code:'01',valid_from:from,valid_to:null});
  await change({command:'confirm_regime',employment_id:m.a.employment,mode:'shift'});
  await change({command:'confirm_regime',employment_id:m.b.employment,mode:'day_5_2'});
  const oldPlace=await change({command:'assign_place',employment_id:m.a.employment,workplace_id:p.multi,valid_from:from,valid_to:null});
  const oldLine=await change({command:'assign_reporting',subject_employment_id:m.a.employment,manager_employment_id:m.b.employment,kind:'direct',valid_from:from,valid_to:null});
  const futurePlace=await change({command:'assign_place',employment_id:m.a.employment,workplace_id:p.single,valid_from:tomorrow,valid_to:null});
  const account=await s.createAccount(admin,{person_id:m.a.person,login:'lc9-transfer',password:x.password,generate:false},1);
  const role=async(code,permissions)=>{
   const r=await s.createReference(admin,'business_role',{code,name:code},1);
   await s.setPolicy(admin,{role_id:r.id,revision:0,permissions},1);return r.id;
  };
  const dependentRole=await role('LC9-DEP',['person.read_basic','person.read_card']);
  const independentRole=await role('LC9-IND',['org.read','workplace.read','person.read_directory']);
  const dependent=await s.assignAccess(admin,{account_id:account.id,role_id:dependentRole,scope:{kind:'self'},valid_to:null},1);
  const independent=await s.assignAccess(admin,{account_id:account.id,role_id:independentRole,scope:{kind:'unit_tree',unit_id:x.unit},valid_to:until},1);
  const grant=id=>all().grants.find(g=>g.id===id);
  const confirm=(g,actor=admin)=>s.lc9ConfirmIndependent(actor,1,{grant_id:g.id,expected_policy_revision:g.policy_revision,expected_employment_id:g.employment_id,confirmed:true,reason:'Дополнительная область чтения'});
  assert.equal(grant(dependent.id).binding,'employment');
  assert.equal(grant(independent.id).can_confirm_independent,true);
  await assert.rejects(confirm(grant(independent.id),manager),reject(403));
  await assert.rejects(confirm(grant(dependent.id)),reject(422));
  const signatureRole=await role('LC9-SIGN-DENY',['sop.approval.director']);
  const sig=await s.assignAccess(admin,{account_id:account.id,role_id:signatureRole,scope:{kind:'unit_tree',unit_id:x.unit},valid_to:until},1);
  await assert.rejects(confirm(grant(sig.id)),reject(422),'signature grant cannot become independent');
  await confirm(grant(independent.id));await assert.rejects(confirm(grant(independent.id)),reject(409));
  const originalSession=s.session(account.id,1);
  assert.equal(grant(independent.id).binding,'independent');
  assert(originalSession.permissions.includes('person.read_card'));
  assert(originalSession.permissions.includes('org.read'));
  assert(s.listResources(account.id,'org.read').some(r=>r.id===x.unit));
  assert(!s.listResources(account.id,'org.read').some(r=>r.id===x.unitB));
  const detail=s.employmentDetail(manager,1,m.a.employment);
  assert.equal(detail.organisation.mode,'shift');
  assert(detail.organisation.shift_choices.some(r=>r.shift_id===shiftB&&r.unit_id===x.unitB));
  assert(detail.organisation.workplace_choices.some(r=>r.id===p.other&&r.unit_id===x.unitB));
  const legacy={id:m.a.employment,expected_revision:detail.rev,unit_id:x.unitB,profession_id:null,position_id:null,shift_id:shiftB,valid_from:day};
  const move={...legacy,mode:'shift',workplace_ids:[p.other],reason:'Перевод по учебному основанию'};
  const before=snapshot();
  await assert.rejects(s.transferEmployment(manager,1,legacy),reject(422),'old endpoint shape cannot bypass confirmed organisation');
  await assert.rejects(s.transferEmployment(manager,1,{...move,shift_id:shiftA}),reject(422));
  await assert.rejects(s.transferEmployment(manager,1,{...move,mode:'day_5_2'}),reject(422));
  await assert.rejects(s.transferEmployment(manager,1,{...move,workplace_ids:[p.multi]}),reject(403));
  assert.deepEqual(snapshot(),before,'rejected transaction leaves all organisational records unchanged');
  const moved=await s.transferEmployment(manager,1,move);
  assert.equal(moved.closed_id,m.a.employment);
  const post=snapshot(),newE=post.employment.find(r=>r.id===moved.id);
  assert.equal(newE.person_id,m.a.person);assert.equal(newE.unit_id,x.unitB);assert.equal(newE.shift_id,shiftB);
  assert.equal(post.employment.find(r=>r.id===m.a.employment).valid_to,datePlus(day,-1));
  assert.equal(post.regimes.find(r=>r.employment_id===moved.id).mode,'shift');
  assert.equal(post.places.find(r=>r.id===oldPlace.id).valid_to,null,'original planned dates remain in history');
  assert.equal(post.places.find(r=>r.id===oldPlace.id).effective_to,datePlus(day,-1));
  assert.equal(post.places.find(r=>r.id===futurePlace.id).effective_empty,true);
  assert.equal(post.reporting.find(r=>r.id===oldLine.id).effective_to,datePlus(day,-1));
  assert.deepEqual(post.places.filter(r=>r.employment_id===moved.id).map(r=>r.workplace_id),[p.other]);
  assert.equal(all().accounts.find(r=>r.id===account.id).login,'lc9-transfer');
  assert.equal(grant(dependent.id).status,'employment_changed');
  assert.equal(grant(sig.id).status,'employment_changed');
  assert.equal(grant(independent.id).status,'effective');
  assert(!s.session(account.id,1).permissions.includes('person.read_card'));
  assert.notEqual(s.session(account.id,1).access_stamp,originalSession.access_stamp);
  assert(s.listResources(account.id,'org.read').some(r=>r.id===x.unit));
  assert(!s.listResources(account.id,'org.read').some(r=>r.id===x.unitB));
  await assert.rejects(s.assignAccess(admin,{account_id:account.id,role_id:independentRole,scope:{kind:'unit_tree',unit_id:x.unit},valid_to:until},1),reject(409),'no duplicate independent grant after transfer');
  assert.throws(()=>s.lc9OwnOrgLinks(account.id,1),reject(403));
  await s.assignAccess(admin,{account_id:account.id,role_id:dependentRole,scope:{kind:'self'},valid_to:null},1);
  assert.deepEqual(s.lc9OwnOrgLinks(account.id,1).workplaces.map(r=>r.workplace_id),[p.other]);
  const bAccount=await s.createAccount(admin,{person_id:m.b.person,login:'lc9-future',password:x.password,generate:false},1);
  const bg=await s.assignAccess(admin,{account_id:bAccount.id,role_id:dependentRole,scope:{kind:'self'},valid_to:null},1);
  const bd=s.employmentDetail(manager,1,m.b.employment);
  const future=await s.transferEmployment(manager,1,{id:bd.id,expected_revision:bd.rev,unit_id:x.unitB,profession_id:null,position_id:null,shift_id:null,valid_from:tomorrow,mode:'day_5_2',workplace_ids:[p.other],reason:'Будущий перевод'});
  assert.equal(grant(bg.id).status,'effective','future transfer keeps old grant through today');
  assert.equal(s.lc9OwnOrgLinks(bAccount.id,1).regime,'day_5_2');
  assert.equal(s.lc9OwnOrgLinks(bAccount.id,1).workplaces.length,0);
  assert.equal(snapshot().employment.find(r=>r.id===future.id).valid_from,tomorrow);
  // An old generic command cannot use a now-classified shift in a different unit.
  const unassigned=await s.createReference(admin,'person',{employee_code:'LC9-NEW',display_name:'Учебный новый сотрудник'},1);
  await assert.rejects(s.createReference(admin,'person_assignment',{person_id:unassigned.id,unit_id:x.unitB,profession_id:null,position_id:null,shift_id:shiftA,shift_code:null,valid_from:day,valid_to:null},1),reject(422));
  const persisted=snapshot();
  await s.close();reopened=await openSecureQA({dataDir:x.target});s=reopened;
  assert.deepEqual(snapshot(),persisted);
  assert.equal(grant(independent.id).status,'effective');
  assert(s.listResources(account.id,'org.read').some(r=>r.id===x.unit));
  await s.setPolicy(admin,{role_id:independentRole,revision:1,permissions:['org.read']},1);
  assert.equal(grant(independent.id).status,'policy_changed');
  assert(!s.session(account.id,1).permissions.includes('org.read'));
  console.log('LC9_TRANSFER_ATOMIC_SCOPE_AND_INDEPENDENT_GRANT_OK');
 }finally{if(reopened)await reopened.close();await x.cleanup()}
});


// Exact cross-unit transfer, including a same-day transfer after approval.
// No aggregate matrix permission on the employee; only the standard
// self-role basis, renewed explicitly on the new employment.
test('LC9.4F: transferred employee sees own pinned archive and new unit, never old live or other rows',async()=>{
 const x=await setupApproval({workplaceQr:true,lc9Org:true});let s=x.store,reopened;
 try{
  const {shiftA,shiftB,members:m}=x.orgPilot,p=x.workplacePilot,admin=x.admin.id,manager=x.users.manager.id,day=x.day,month=day.slice(0,7);
  for(const [shift_id,unit_id] of [[shiftA,x.unit],[shiftB,x.unitB]])await s.lc9ChangeOrgLinks(admin,1,{command:'bind_shift',shift_id,unit_id,local_code:'01',valid_from:'2020-01-01',valid_to:null,note:'QA смены подразделений'});
  await s.lc9ChangeOrgLinks(admin,1,{command:'confirm_regime',employment_id:m.a.employment,mode:'shift',note:'QA исходный режим'});
  const employee=await s.createAccount(admin,{person_id:m.a.person,login:'lc94-transfer-own',password:x.password,generate:false},1);
  const role=await s.createReference(admin,'business_role',{code:'LC94-SELF',name:'QA обучаемый TWI'},1);
  await s.setPolicy(admin,{role_id:role.id,revision:0,permissions:['person.read_basic','assessment.read','development.read']},1);
  const grant=()=>s.assignAccess(admin,{account_id:employee.id,role_id:role.id,scope:{kind:'self'},valid_to:null},1);
  const original=await grant(),own={kind:'self',grant_id:null,id:null},get=(id=null)=>s.scopedMatrix(employee.id,1,{...own,id});
  assert(!s.session(employee.id,1).permissions.includes('matrix.read'));
  const scale=await s.changeDirectory(manager,1,{type:'rating_scale',operation:'create',id:null,expected_revision:0,fields:{name:'Производственная компетенция (1–4)',version_no:'1',levels:'1: Обучен\n2: Выполняет работу самостоятельно\n3: Выполняет работу мастерски\n4: Инструктор-наставник'}});
  const category=await s.competencyChange(manager,1,{command:'category.create',fields:{name:'QA общая категория переноса'}}),skill=await s.competencyChange(manager,1,{command:'skill.create',fields:{category_id:category.id,name:'QA общий навык переноса'}});
  const make=async(unit_id,key)=>{
   const q={unit_id,month};
   await s.prepareMatrixPeriod(manager,1,{...q,scale_id:scale.id});
   const draft=s.matrixPeriods(manager,1,unit_id,month);
   assert(draft.draft.choices.some(c=>c.key===key));
   await s.editMatrixPeriod(manager,1,{...q,expected_revision:draft.period.rev,keys:[key],reason:'QA выбран перечень'});
   const reviewed=s.matrixPeriods(manager,1,unit_id,month);
   assert(reviewed.draft.can_confirm);
   return s.confirmMatrixPeriod(manager,1,{...q,expected_revision:reviewed.period.rev,token:reviewed.draft.token});
  };
  const old=await make(x.unit,x.skill+':'+x.document),source=s.matrixDetail(manager,1,old.matrix_id);
  assert(source.roster.some(r=>r.person_id===m.a.person));assert(source.roster.length>1);
  const ownBefore=get(old.matrix_id);assert.equal(ownBefore.roster.length,1);assert.equal(ownBefore.export_token,null);
  assert.throws(()=>s.matrixDetail(employee.id,1,old.matrix_id),reject(404));
  const e=s.employmentDetail(manager,1,m.a.employment);
  const moved=await s.transferEmployment(manager,1,{id:e.id,expected_revision:e.rev,unit_id:x.unitB,profession_id:null,position_id:null,shift_id:shiftB,valid_from:day,mode:'shift',workplace_ids:[p.other],reason:'QA перевод после подтверждения месячного листа'});
  assert.equal(moved.closed_id,m.a.employment);
  assert.equal(s.adminData(admin,1).grants.find(g=>g.id===original.id).status,'employment_changed');
  assert.throws(()=>get(),reject(403));
  await grant();
  assert(!get().items.some(r=>r.id===old.matrix_id));
  assert.throws(()=>get(old.matrix_id),reject(404),'old live row is not a current competence view after transfer');
  assert.throws(()=>s.matrixDetail(manager,1,old.matrix_id),reject(404),'old full live sheet fails closed until an explicit revision');
  const current=s.matrixPeriods(manager,1,x.unit,month),change={unit_id:x.unit,month,expected_revision:current.period.rev,keys:[x.skill+':'+x.document]};
  const preview=s.matrixPeriodRevisionPreview(manager,1,change);
  assert(preview.can_confirm);assert(!preview.roster.some(r=>r.person_id===m.a.person));
  const next=await s.reviseMatrixPeriod(manager,1,{...change,token:preview.token,reason:'QA новый состав после перевода'});
  assert(!s.matrixDetail(manager,1,next.matrix_id).roster.some(r=>r.person_id===m.a.person));
  const archive=get(old.matrix_id);
  assert.equal(archive.state,'retired');assert.equal(archive.roster.length,1);
  assert.deepEqual(archive.roster,ownBefore.roster);assert.deepEqual(archive.columns,ownBefore.columns);
  assert.equal(archive.export_token,null);
  assert.throws(()=>get(next.matrix_id),reject(404));
  const receiver=await make(x.unitB,skill.id+':null'),received=get(receiver.matrix_id);
  assert.equal(received.roster.length,1);assert.equal(received.unit,'Другой участок');assert.equal(received.state,'active');assert.equal(received.columns[0].title,'QA общий навык переноса');
  assert.deepEqual(new Set(get().items.map(r=>r.id)),new Set([old.matrix_id,receiver.matrix_id]));
  assert.throws(()=>s.matrixDetail(employee.id,1,receiver.matrix_id),reject(404));
  await s.close();reopened=await openSecureQA({dataDir:x.target});s=reopened;
  assert.deepEqual(get(old.matrix_id),archive);assert.deepEqual(get(receiver.matrix_id),received);
  console.log('LC94F_SAME_DAY_CROSS_UNIT_TRANSFER_PINNED_OWN_ARCHIVE_REGRANT_NEW_UNIT_RESTART_OK');
 }finally{if(reopened)await reopened.close();await x.cleanup()}
});


// LC9.5B: exact participant privacy, cross-unit reviewer, and same-day
// transfer. Exercise the actual protected store, not mock SQL or UI flags.
test('LC9.5B: self-evaluation keeps its original unit and private history after a same-day transfer',async()=>{
 const x=await setupApproval({workplaceQr:true,lc9Org:true});let s=x.store,reopened;
 try{
  const {shiftA,shiftB,members:m}=x.orgPilot,p=x.workplacePilot,admin=x.admin.id,manager=x.users.manager.id,day=x.day,due=datePlus(day,1);
  for(const [shift_id,unit_id] of [[shiftA,x.unit],[shiftB,x.unitB]])await s.lc9ChangeOrgLinks(admin,1,{command:'bind_shift',shift_id,unit_id,local_code:'01',valid_from:'2020-01-01',valid_to:null,note:'QA смены самооценки'});
  await s.lc9ChangeOrgLinks(admin,1,{command:'confirm_regime',employment_id:m.a.employment,mode:'shift',note:'QA исходный режим'});
  const data=()=>s.adminData(admin,1);
  const role=code=>{const r=data().roles.find(r=>r.code===code);assert(r,'Missing role '+code);return r.id};
  const instructorRole=role('INSTRUCTOR'),trainerRole=role('INTERNAL_TRAINER'),headRole=role('UNIT_HEAD');
  const personal=['person.read_basic','calendar.read','calendar.detail','plan.read','self.read','self.detail','self.create','forms.export'];
  const policy=async(role_id,permissions)=>s.setPolicy(admin,{role_id,revision:data().policies.find(p=>p.role_id===role_id)?.revision??0,permissions},1);
  await policy(instructorRole,personal);await policy(trainerRole,personal);
  await policy(headRole,[...personal,'person.read_directory','org.read','calendar.plan','calendar.cancel']);
  const account=async(name,person_id)=>s.createAccount(admin,{person_id,login:name,password:x.password,generate:false},1);
  const author=await account('lc95-self-author',m.a.person),peer=await account('lc95-self-peer',m.b.person),reviewer=await account('lc95-self-reviewer',m.c.person);
  const grant=(account_id,role_id,scope)=>s.assignAccess(admin,{account_id,role_id,scope,valid_to:null},1);
  const authorGrant=await grant(author.id,instructorRole,{kind:'self'});
  await grant(peer.id,instructorRole,{kind:'self'});
  await grant(reviewer.id,trainerRole,{kind:'self'});
  const oldHead=x.users.leader.id,newHead=x.users.outsideLeader.id;
  await grant(oldHead,headRole,{kind:'unit_tree',unit_id:x.unit});
  await grant(newHead,headRole,{kind:'unit_tree',unit_id:x.unitB});
  await s.installMentorMethod(manager,1,{kind:'self'});
  const plans=id=>s.listSelfPlans(id,1).items;
  const detail=(actor,id)=>s.selfPlanDetail(actor,1,id);
  const calendar=(actor,mode='calendar')=>s.calendarWorkspace(actor,1,{mode,from:day,to:due}).items;
  const rowsFor=(actor,id,mode='calendar')=>calendar(actor,mode).filter(r=>r.route?.id===id);
  const fact=(actor,id)=>s.qualityDetail(actor,1,'self',id);
  const exportFact=(actor,id)=>s.exportForm(actor,1,{kind:'self',appendix:null,id});
  const create=due_on=>s.createSelfPlan(manager,1,{person_id:m.a.person,role:'instructor',reviewer_id:m.c.person,due_on});
  // Site management permissions do not replace the required working role.
  // Keep the rejection test, then explicitly assign the trainer role in
  // this isolated fixture. The designated reviewer is still a different VT.
  await assert.rejects(create(day),reject(403));
  await grant(manager,trainerRole,{kind:'self'});
  const choice=s.selfPlanOptions(manager,1).choices.find(q=>q.person_id===m.a.person&&q.role==='instructor');
  assert(choice,'Explicit VT role must allow instructor self-evaluation planning');
  assert(choice.reviewers.some(q=>q.id===m.c.person),'Independent cross-unit VT must be eligible');
  const first=await create(day),initial=detail(author.id,first.id);
  assert(initial.can_answer);assert.equal(initial.method.criteria.length,16);
  assert.equal(rowsFor(author.id,first.id).length,1);assert.equal(rowsFor(author.id,first.id,'plan').length,1);
  assert.equal(detail(reviewer.id,first.id).draft,null);
  assert.equal(detail(oldHead,first.id).draft,null);assert.equal(detail(oldHead,first.id).can_read_answers,false);
  assert.throws(()=>detail(newHead,first.id),reject(404));assert.throws(()=>detail(peer.id,first.id),reject(404));
  assert.equal(rowsFor(newHead,first.id).length,0);assert.equal(rowsFor(peer.id,first.id,'plan').length,0);
  const responses=initial.method.criteria.map((q,i)=>({criterion_id:q.id,value:i===1?'unassessed':2,note:i===1?'QA личный пример':''}));
  const receipt=await s.submitSelfPlan(author.id,1,{id:first.id,expected_revision:initial.rev,request_id:randomUUID(),responses});
  const firstFact=receipt.fact_id;
  assert.equal(detail(reviewer.id,first.id).can_review,true);
  assert.equal(fact(reviewer.id,firstFact).questions[1].note,'QA личный пример');
  assert.equal(detail(oldHead,first.id).result,null);
  for(const actor of [peer.id,oldHead,newHead]){assert.throws(()=>fact(actor,firstFact),reject(404));await assert.rejects(exportFact(actor,firstFact),reject(404));}
  assert.match((await exportFact(reviewer.id,firstFact)).filename,/^TWI-03-14-/);
  await s.reviewSelf(reviewer.id,1,{id:first.id,expected_revision:receipt.rev,command:'review',feedback:'QA независимая межучастковая обратная связь'});
  const archived=fact(author.id,firstFact);
  assert.equal(archived.review_feedback,'QA независимая межучастковая обратная связь');
  const second=await create(due),before=detail(author.id,second.id);
  const draft=responses.map((r,i)=>i===0?{...r,value:null,note:'QA закрытый черновик'}:r);
  const saved=await s.saveSelfDraft(author.id,1,{id:second.id,expected_revision:before.rev,responses:draft});
  assert.deepEqual(detail(author.id,second.id).draft,draft);
  for(const actor of [oldHead,reviewer.id])assert.equal(detail(actor,second.id).draft,null);
  assert.equal(rowsFor(oldHead,second.id).length,1);assert.equal(rowsFor(newHead,second.id).length,0);
  const e=s.employmentDetail(manager,1,m.a.employment);
  await s.transferEmployment(manager,1,{id:e.id,expected_revision:e.rev,unit_id:x.unitB,profession_id:null,position_id:null,shift_id:shiftB,valid_from:day,mode:'shift',workplace_ids:[p.other],reason:'QA перевод автора самооценки'});
  assert.equal(data().grants.find(g=>g.id===authorGrant.id).status,'employment_changed');
  assert.throws(()=>detail(author.id,second.id),reject(404));
  assert.throws(()=>fact(author.id,firstFact),reject(404));
  await grant(author.id,instructorRole,{kind:'self'});
  const blocked=detail(author.id,second.id);
  assert.equal(blocked.state,'draft');assert.equal(blocked.rev,saved.rev);assert.equal(blocked.can_answer,false);assert.equal(blocked.draft,null);
  assert.equal(rowsFor(author.id,second.id,'plan').length,1);
  assert.equal(fact(author.id,firstFact).review_feedback,archived.review_feedback);
  assert.deepEqual(fact(author.id,firstFact).questions,archived.questions);
  assert.match((await exportFact(author.id,firstFact)).filename,/^TWI-03-14-/);
  assert.throws(()=>fact(reviewer.id,firstFact),reject(404));
  await assert.rejects(exportFact(reviewer.id,firstFact),reject(404));
  for(const actor of [oldHead,newHead,peer.id,reviewer.id]){
   for(const id of [first.id,second.id]){
    assert(!plans(actor).some(r=>r.id===id));
    assert.equal(rowsFor(actor,id).length,0);
    assert.throws(()=>s.calendarDetail(actor,1,id),reject(404));
    assert.throws(()=>detail(actor,id),reject(404));
   }
  }
  await assert.rejects(s.changeSchedule(newHead,1,{id:second.id,expected_revision:blocked.schedule_rev,command:'cancel',fields:{}}),reject(403));
  await assert.rejects(s.submitSelfPlan(author.id,1,{id:second.id,expected_revision:saved.rev,request_id:randomUUID(),responses}),reject(403));
  const managerView=detail(manager,second.id);assert.equal(managerView.state,'draft');assert.equal(managerView.rev,saved.rev);assert.equal(managerView.draft,null);assert.equal(managerView.can_set_reviewer,false);
  await s.close();reopened=await openSecureQA({dataDir:x.target});s=reopened;
  assert.equal(detail(author.id,second.id).rev,saved.rev);
  assert.deepEqual(fact(author.id,firstFact).questions,archived.questions);
  assert.equal(rowsFor(newHead,second.id).length,0);
  assert.throws(()=>detail(newHead,second.id),reject(404));
  console.log('LC95B_SELF_EXACT_CROSS_UNIT_REVIEW_FROZEN_SCOPE_SAME_DAY_TRANSFER_OWN_ARCHIVE_OK');
 }finally{if(reopened)await reopened.close();await x.cleanup()}
});
