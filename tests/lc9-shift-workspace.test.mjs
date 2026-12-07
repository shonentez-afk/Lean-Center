import test from 'node:test';
import assert from 'node:assert/strict';
import {setupShiftAccess,plus} from './lc9-shift-access-fixture.mjs';
import {SHIFT_CORE_ACTIONS} from '../server/lc81/lc9-shift-grants.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {excelJS} from '../server/lc81/form-commands.mjs';
import {SQL} from './lc4-fixture.mjs';
import {currentMonthlyMatrixId} from '../server/lc81/lc9-training-planning.mjs';
const reject=status=>e=>e?.status===status;
const close=s=>s?.listening?new Promise(r=>{s.close(r);s.closeAllConnections?.()}):Promise.resolve();
test('LC9.4EF: current month follows the approved native pointer, not a nonexistent period state',()=>{
 const db=new SQL.Database();
 try{
  assert.equal(currentMonthlyMatrixId(db,'u','2026-11-15'),null);
  db.run("CREATE TABLE lc9_matrix_period(id TEXT,unit_id TEXT,month TEXT,matrix_id TEXT); CREATE TABLE competency_matrix(id TEXT,unit_id TEXT,code TEXT,state TEXT);");
  db.run("INSERT INTO lc9_matrix_period VALUES('draft','u','2026-11',NULL),('other','v','2026-11','foreign'),('next','u','2026-12','future')");
  db.run("INSERT INTO competency_matrix VALUES('active','u','LC9M:u:2026-11','active'),('closed','u','LC9M:u:2026-11','retired'),('foreign','v','LC9M:v:2026-11','active'),('future','u','LC9M:u:2026-12','active'),('nonmonthly','u','manual','active')");
  assert.equal(currentMonthlyMatrixId(db,'u','2026-11-15'),null);
  assert.equal(currentMonthlyMatrixId(db,'v','2026-11-15'),'foreign');
  assert.equal(currentMonthlyMatrixId(db,'u','2026-12-01'),'future');
  for(const [id,expected] of [['closed',null],['nonmonthly',null],['foreign',null],['active','active']]){
   db.run("UPDATE lc9_matrix_period SET matrix_id=? WHERE id='draft'",[id]);
   assert.equal(currentMonthlyMatrixId(db,'u','2026-11-15'),expected);
  }
  console.log('LC94EF_MONTH_POINTER_REAL_SCHEMA_OK');
 }finally{db.close()}
});

test('LC9 shift workbench: native records, scoped counts, masked cross-shift mentor, fact versus target, old role and revocation',async()=>{
 const q=await setupShiftAccess({workspace:true}),{x,s,c,m,day,until,same,other,role,request,createLogin,approve,replacement}=q;
 let server;
 try{
  const actor=c.requester.id,admin=c.admin,access=c.access.id,work=x.orgPilot.work;
  const r=await request(m.a.person,m.a.employment),a=await createLogin(r,'shift-work-primary'),issued=await approve(r,a.rev);
  assert(s.session(a.id,1).workspace_actions.includes('lc9.shift.read'));
  assert(!s.session(a.id,1).permissions.some(k=>['training.read','matrix.read','calendar.read','task.read','training.approve_head','training.admit'].includes(k)));
  const params={grant_id:issued.grant_id,from:day,to:day,training_page:0,task_page:0,calendar_page:0,person_page:0,skill_page:0};
  const get=(id=a.id,override={})=>s.lc9ShiftWorkspace(id,1,{...params,...override});
  const task=(owner_id,title,account=actor)=>s.createTask(account,1,{source:null,title,owner_id,due_on:day,kind:'corrective',priority:'normal'});
  const own=await task(same.id,'Мероприятие только своей смены'),foreign=await task(other.id,'Скрытое мероприятие другой смены'),daily=await task(m.d.person,'Скрытое дневное мероприятие'),outside=await task(m.c.person,'Скрытое мероприятие другого участка',x.users.manager.id);
  const d=get();
  assert.equal(d.scope.shift_id,q.shift);
  assert.equal(d.scope.unit_id,x.unit);
  assert.equal(d.totals.people,4);
  assert.equal(d.training.total,2);
  assert.deepEqual(d.training.items.map(t=>t.id).sort(),[work.assignment,work.planned].sort());
  assert(d.training.items.every(t=>t.instructor===null),'the same-unit out-of-shift instructor is never identified');
  const activity=d.training_activity;
  assert.equal(activity.totals.due_assigned,2);
  assert.deepEqual(activity.items.filter(v=>v.values.due_assigned).map(v=>v.id).sort(),[work.assignment,work.planned].sort());
  assert(activity.items.every(v=>v.route===null&&v.instructor===null),'Shift summary must not grant generic detail or reveal a cross-shift instructor');
  assert(!activity.items.some(v=>v.id===x.assignment));
  assert.equal(activity.totals.await_approval,1);
  for(const group of activity.groups)for(const [key] of group.metrics)assert.equal(activity.totals[key],activity.items.reduce((n,v)=>n+v.values[key],0),key);
  assert.equal(d.tasks.total,1);
  assert.deepEqual(d.tasks.items.map(t=>t.id),[own.id]);
  assert(d.calendar.items.some(t=>t.id===work.schedule&&t.kind==='audit'));
  assert(!d.calendar.items.some(t=>[work.foreignSchedule,x.assignment,foreign.id,daily.id,outside.id].includes(t.id)));
  assert.equal(d.totals.calendar_today,4);
  // One-day period cannot prove a seven-day queue. The full view includes
  // precisely the same authorized events as its seven day cells.
  assert.equal(d.dashboard.soon,null);assert(d.dashboard.week.every(w=>w.items===null));
  const week=get(a.id,{to:plus(day,7)}).dashboard;
  assert.equal(week.week.length,7);assert.equal(week.week[0].date,day);assert.equal(week.week[6].date,plus(day,6));
  assert.deepEqual(week.week.flatMap(w=>w.items),week.soon);
  assert(week.soon.every(r=>![work.foreignSchedule,x.assignment,foreign.id,daily.id,outside.id].includes(r.id)));
  if(week.future!==null)assert(week.future.every(r=>!r.held_on&&(r.lesson_date||r.due_on)>day&&(r.lesson_date||r.due_on).startsWith(day.slice(0,7))));
  assert.equal(d.matrix.basis.kind,'profession');
  assert.equal(d.totals.competency_gaps,1);
  assert.equal(d.totals.competency_unconfirmed,1);
  const people=d.matrix.people.items.map(p=>p.id),skills=d.matrix.skills.items.map(k=>k.id);
  assert.deepEqual([...people].sort(),[m.a.person,m.ws.person,m.ws2.person,same.id].sort());
  const i=skills.indexOf(x.skill);
  assert(i>=0);
  const scored=d.matrix.cells[people.indexOf(m.ws.person)][i],unknown=d.matrix.cells[people.indexOf(m.ws2.person)][i];
  assert.equal(scored.actual,2);assert.equal(scored.target,3);assert.equal(scored.gap,true);assert(scored.admission);
  assert.equal(unknown.actual,null);assert.equal(unknown.target,3);assert.equal(unknown.gap,null);assert.equal(unknown.admission,null);
  assert(!JSON.stringify(d).includes('Ученик Тестовый'));assert(!JSON.stringify(d).includes('Инструктор Тестовый'));
  assert(!JSON.stringify(d).includes('Скрытое мероприятие'));
  // An approved monthly worksheet contains more people than this shift.
  // The restricted endpoint must not confer the native full-sheet right.
  const manager=x.users.manager.id,month=day.slice(0,7),unit_id=x.unit;
  const scale=await s.changeDirectory(manager,1,{type:'rating_scale',operation:'create',id:null,expected_revision:0,fields:{name:'Производственная компетенция (1–4)',version_no:'1',levels:'1: Обучен\n2: Выполняет работу самостоятельно\n3: Выполняет работу мастерски\n4: Инструктор-наставник'}});
  await s.prepareMatrixPeriod(manager,1,{unit_id,month,scale_id:scale.id});
  const prepared=s.matrixPeriods(manager,1,unit_id,month);
  const selected=prepared.draft.choices.find(v=>v.skill_id===x.skill&&v.document_id===x.document);
  assert(selected);
  await s.editMatrixPeriod(manager,1,{unit_id,month,expected_revision:prepared.period.rev,keys:[selected.key],reason:'QA один навык рабочего участка'});
  const reviewed=s.matrixPeriods(manager,1,unit_id,month);assert(reviewed.draft.can_confirm);
  const confirmed=await s.confirmMatrixPeriod(manager,1,{unit_id,month,expected_revision:reviewed.period.rev,token:reviewed.draft.token});
  const sheet=s.matrixDetail(manager,1,confirmed.matrix_id);assert(sheet.roster.length>d.totals.people);
  const scoped={kind:'shift',grant_id:issued.grant_id,id:null},summary=s.scopedMatrix(a.id,1,scoped);
  assert(summary.items.some(v=>v.id===sheet.id));
  const monthly=s.scopedMatrix(a.id,1,{...scoped,id:sheet.id});
  assert.equal(monthly.roster.length,d.totals.people);
  assert.deepEqual(monthly.roster.map(p=>p.name).sort(),d.matrix.people.items.map(p=>p.display_name).sort());
  assert.equal(monthly.columns.length,1);assert.equal(monthly.cells.length,d.totals.people);
  for(const [i,p] of monthly.roster.entries()){
   const j=sheet.roster.findIndex(r=>r.name===p.name);assert(j>=0);
   assert.equal(monthly.cells[i][0].actual,sheet.cells[j][0].actual);
   assert.equal(monthly.cells[i][0].target_level,sheet.cells[j][0].target_level);
  }
  // The monthly worksheet was approved AFTER the initial workbench read.
  // Its newly created scale differs from the original assessment/requirement
  // scale; the old 1+1 counters must not be copied into the approved sheet.
  const approved=get();
  assert.equal(approved.matrix.basis.kind,'monthly');
  assert.equal(approved.matrix.basis.sheet_id,sheet.id);
  assert.equal(approved.matrix.basis.version,sheet.version_no);
  assert.equal(approved.matrix.basis.in_sheet,monthly.roster.length);
  assert.equal(approved.matrix.skills.items.length,monthly.columns.length);
  assert.equal(approved.matrix.skills.items[0].id,x.skill);
  for(const [i,p] of approved.matrix.people.items.entries()){
   const j=monthly.roster.findIndex(r=>r.name===p.display_name);assert(j>=0);
   assert.equal(p.in_sheet,true);
   const v=approved.matrix.cells[i][0],m=monthly.cells[j][0];
   assert.equal(v.actual,m.actual);
   assert.equal(v.target,m.target_level);
   assert.equal(v.applicability,m.applicability);
   // No numeric fact or target from an incompatible scale may migrate.
   assert.equal(m.actual,null);
   assert.equal(m.target_level,null);
  }
  const eligible=monthly.cells.flat().filter(c=>c.target_level!==null&&!['exclude','conflict'].includes(c.applicability));
  const met=eligible.filter(c=>c.actual!==null&&c.actual>=c.target_level).length;
  const gaps=eligible.filter(c=>c.actual!==null&&c.actual<c.target_level).length;
  const unknownCount=eligible.filter(c=>c.actual===null).length;
  const conflicts=monthly.cells.flat().filter(c=>c.applicability==='conflict').length;
  const excluded=monthly.cells.flat().filter(c=>c.applicability==='exclude').length;
  assert.equal(eligible.length,0,'The new incompatible scale has no explicit target');
  assert.equal(approved.matrix.basis.required,eligible.length);
  assert.equal(approved.matrix.basis.met,met);
  assert.equal(approved.matrix.basis.gaps,gaps);
  assert.equal(approved.matrix.basis.unconfirmed,unknownCount);
  assert.equal(approved.matrix.basis.conflicts,conflicts);
  assert.equal(approved.matrix.basis.excluded,excluded);
  // Every unrelated count must still match the original full workbench.
  const expectedTotals={...d.totals,competency_gaps:gaps,competency_unconfirmed:unknownCount,competency_conflicts:conflicts,competency_excluded:excluded};
  assert.deepEqual(approved.totals,expectedTotals);
  assert.deepEqual(approved.training_activity,d.training_activity);
  assert(!Object.hasOwn(monthly,'view'));assert(!Object.hasOwn(monthly.cells[0][0],'fact'));
  assert.throws(()=>s.matrixDetail(a.id,1,sheet.id),reject(404));
  assert.equal(monthly.export_token,null,'shift read/plan does not automatically grant export');
  await assert.rejects(s.exportForm(a.id,1,{kind:'matrix_scoped',scope_kind:'shift',grant_id:issued.grant_id,id:sheet.id,token:'0'.repeat(64)}),reject(403));
  assert.throws(()=>s.scopedMatrix(a.id,1,{...scoped,grant_id:q.foreignShift}),reject(404));
  assert.throws(()=>s.scopedMatrix(c.access.id,1,scoped),reject(403));
  assert.equal(s.readResource(a.id,'training.read',work.assignment),null);
  assert.equal(s.readResource(a.id,'task.read',own.id),null);
  assert.throws(()=>get(a.id,{grant_id:q.foreignShift}),reject(404));
  assert.throws(()=>get(a.id,{from:'2020-01-01'}),reject(400));
  assert.throws(()=>get(a.id,{person_page:-1}),reject(400));
  assert.throws(()=>get(c.access.id),reject(403));assert.throws(()=>get(c.reference.id),reject(403));
  const later=get(a.id,{from:plus(day,1),to:plus(day,1)});
  assert.equal(later.training.total,0,'today is not overdue; due date range excludes it');
  assert.equal(later.training_activity.totals.due_assigned,0);
  assert.equal(later.training_activity.totals.await_approval,activity.totals.await_approval,'Current work is independent of historical deadline filters');
  assert.equal(later.tasks.total,0);assert.equal(later.matrix.people.total,4,'matrix is as-of today, not due-date filter');
  assert.deepEqual(later.matrix,approved.matrix,'Deadline filters cannot change an approved monthly matrix');
  assert.deepEqual(later.qualification_coverage,approved.qualification_coverage);
  // Replacement sees the same exact shift only after separate approval.
  await replacement();
  const rr=await request(m.d.person,m.d.employment,plus(day,5)),b=await createLogin(rr,'shift-work-replacement'),sub=await approve(rr,b.rev);
  const temporary=get(b.id,{grant_id:sub.grant_id});
  assert.equal(temporary.scope.basis,'substitute');
  const currentPrimary=get();
  assert.deepEqual(currentPrimary.totals,expectedTotals);
  assert.deepEqual(temporary.totals,expectedTotals);
  assert.deepEqual(currentPrimary.matrix,approved.matrix);
  assert.deepEqual(temporary.matrix,currentPrimary.matrix);
  assert.deepEqual(temporary.qualification_coverage,currentPrimary.qualification_coverage);
  assert.deepEqual(temporary.training_activity,d.training_activity);
  assert.deepEqual(s.scopedMatrix(b.id,1,{...scoped,grant_id:sub.grant_id,id:sheet.id}),monthly);
  assert.throws(()=>s.scopedMatrix(b.id,1,{...scoped,id:sheet.id}),reject(404));
  // A core-only earlier profile must remain useful without obtaining the new
  // workbench authority implicitly. It cannot confer that extra authority.
  const legacy=await s.createReference(admin,'business_role',{code:'LC9-OLD-SHIFT-CORE',name:'НС'},1);
  await s.setPolicy(admin,{role_id:legacy.id,revision:0,permissions:SHIFT_CORE_ACTIONS},1);
  const old=await s.createAccount(admin,{person_id:same.id,login:'shift-old-core',password:x.password,generate:false},1);
  await s.assignAccess(admin,{account_id:old.id,role_id:legacy.id,scope:q.scope,valid_to:until},1);
  assert(s.session(old.id,1).permissions.includes('person.read_directory'));
  assert(!s.session(old.id,1).workspace_actions.includes('lc9.shift.read'));assert.throws(()=>get(old.id),reject(403));
  const origin='https://qa.invalid';server=createSecureQAServer({store:s,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port+'/api/lc81/',headers={'content-type':'application/json',origin,'x-lc81-request':'1'};
  async function login(name,password){const v=await fetch(base+'login',{method:'POST',headers,body:JSON.stringify({login:name,password})});assert.equal(v.status,200);return v.headers.get('set-cookie').split(';')[0]}
  const ac=await login('shift-work-primary',a.issued_password),bc=await login('shift-work-replacement',b.issued_password),url='lc9/shift-workspace?'+new URLSearchParams(Object.entries(params).map(([k,v])=>[k,String(v)]));
  const good=await fetch(base+url,{headers:{...headers,cookie:ac}});assert.equal(good.status,200);const body=await good.json();
  assert.deepEqual(body.totals,expectedTotals);assert.deepEqual(body.matrix,currentPrimary.matrix);
  assert.deepEqual(body.qualification_coverage,currentPrimary.qualification_coverage);
  const foreignResponse=await fetch(base+url,{headers:{...headers,cookie:bc}});assert.equal(foreignResponse.status,404);
  await s.lc9ConsoleRevoke(access,1,{grant_id:issued.grant_id,expected_policy_revision:role.revision,note:'Отозвано исходное полномочие',confirmed:true});
  for(const cookie of [ac,bc])assert.equal((await fetch(base+'lc9/shift-workspace',{headers:{...headers,cookie}})).status,403);
  for(const [cookie,grant_id] of [[ac,issued.grant_id],[bc,sub.grant_id]])assert.equal((await fetch(base+'matrix/scoped?'+new URLSearchParams({kind:'shift',grant_id,id:sheet.id}),{headers:{...headers,cookie}})).status,403);
  console.log('LC94D2_MONTHLY_SHIFT_EXACT_ROWS_SUBSTITUTE_AND_REVOCATION_OK');
  await s.lc9ChangePersonnelLinks(actor,1,{command:'assign_reporting',subject_employment_id:same.employment_id,manager_employment_id:m.d.employment,kind:'substitute',valid_from:day,valid_to:plus(day,4),note:'Замещение начальника старого профиля'});
  await assert.rejects(request(m.d.person,m.d.employment,plus(day,4)),reject(422),'old core cannot delegate new workspace authority');
  console.log('LC9_SHIFT_WORKSPACE_NATIVE_TRAINING_TASK_CALENDAR_MATRIX_MASKED_COUNTS_CORE_AND_REVOKE_OK');
 }finally{await close(server);await x.cleanup()}
});

test('LC9.3C2B: exact shift plan preparation and explicit replacement signature, no generic grant or foreign plan',async()=>{
 const q=await setupShiftAccess({workspace:true}),{x,s,c,m,day,request,createLogin,approve,replacement,role}=q;
 try{
  const actor=c.requester.id,work=x.orgPilot.work;
  const r=await request(m.a.person,m.a.employment),primary=await createLogin(r,'shift-plan-primary'),issued=await approve(r,primary.rev);
  const grant_id=issued.grant_id;
  assert(s.session(primary.id,1).permissions.includes('lc9.shift.plan'));
  assert(!s.session(primary.id,1).permissions.includes('training.create'));
  assert.throws(()=>s.productionPlans(primary.id,1),reject(403));
  const view=()=>s.lc9ShiftPlans(primary.id,1,grant_id);
  assert(view().blocked.some(t=>t.id===work.planned&&/руководитель/.test(t.reason)));
  await s.lc9ChangePersonnelLinks(actor,1,{command:'assign_reporting',subject_employment_id:m.ws2.employment,manager_employment_id:m.a.employment,kind:'direct',valid_from:day,valid_to:null,note:'Явное назначение непосредственного руководителя'});
  const row=view().candidates.find(t=>t.id===work.planned);assert(row);assert.equal(row.instructor,null);
  assert(!view().candidates.some(t=>t.id===x.assignment));
  assert.throws(()=>s.lc9ShiftPlans(primary.id,1,q.foreignShift),reject(403));
  const body={grant_id,plan:{title:'План смены QA',from:row.assigned_on,to:row.due_on,rows:[{id:row.id,rev:row.rev}]}};
  await assert.rejects(s.lc9CreateShiftPlan(primary.id,1,{...body,plan:{...body.plan,rows:[{id:x.assignment,rev:1}]}}),reject(409));
  const p=await s.lc9CreateShiftPlan(primary.id,1,body);
  await assert.rejects(s.lc9CreateShiftPlan(primary.id,1,body),reject(409));
  assert(view().plans.find(v=>v.id===p.id).votes.responsible.can);
  assert(!view().plans.find(v=>v.id===p.id).votes.head.can);
  await assert.rejects(s.lc9ApproveShiftPlan(primary.id,1,{grant_id,id:p.id,note:'QA',kind:'head'}),reject(400));
  await assert.rejects(s.approveProductionPlan(x.users.manager.id,1,{id:p.id,kind:'responsible',note:'Не непосредственный руководитель'}),reject(403));
  await replacement();
  const rr=await request(m.d.person,m.d.employment,plus(day,5)),deputy=await createLogin(rr,'shift-plan-replacement'),sub=await approve(rr,deputy.rev);
  assert.throws(()=>s.lc9ShiftPlans(deputy.id,1,grant_id),reject(403));
  assert(s.lc9ShiftPlans(deputy.id,1,sub.grant_id).plans.find(v=>v.id===p.id).votes.responsible.can);
  await s.lc9ApproveShiftPlan(deputy.id,1,{grant_id:sub.grant_id,id:p.id,note:'Согласовано при замещении'});
  const leader=x.users.leader.id;
  assert(s.productionPlans(leader,1).plans.find(v=>v.id===p.id).votes.head.can);
  await s.lc9ConsoleRevoke(c.access.id,1,{grant_id:sub.grant_id,expected_policy_revision:role.revision,note:'Отозвано замещение',confirmed:true});
  assert.equal(s.productionPlans(leader,1).plans.find(v=>v.id===p.id).status,'stale');
  await assert.rejects(s.approveProductionPlan(leader,1,{id:p.id,kind:'head',note:'Отозвано'}),reject(409));
  const fresh=await s.lc9CreateShiftPlan(primary.id,1,body);
  await s.lc9ApproveShiftPlan(primary.id,1,{grant_id,id:fresh.id,note:'Собственная смена'});
  await s.approveProductionPlan(leader,1,{id:fresh.id,kind:'head',note:'Второе согласование'});
  assert.equal(view().plans.find(v=>v.id===fresh.id).status,'approved');
  assert(s.trainingDetail(leader,1,row.id).approved);
  assert.equal(s.readResource(primary.id,'training.read',row.id),null);
  await s.lc9ConsoleRevoke(c.access.id,1,{grant_id,expected_policy_revision:role.revision,note:'Отозвано полномочие',confirmed:true});
  assert.throws(view,reject(403));
  assert.equal(s.productionPlans(leader,1).plans.find(v=>v.id===fresh.id).status,'approved');
  console.log('LC93_SHIFT_PLAN_EXACT_GRANT_DIRECT_MANAGER_DEPUTY_REVOCATION_OK');
 }finally{await x.cleanup()}
});

test('LC9.3C2B2: matrix batch in exact shift, source checks, atomic validation, no generic write or duplicate',async()=>{
 const q=await setupShiftAccess({workspace:true,matrixOnly:true}),{x,s,c,m,day,request,createLogin,approve}=q;
 try{
  const actor=c.requester.id,admin=c.admin;
  const r=await request(m.a.person,m.a.employment),primary=await createLogin(r,'shift-matrix-primary'),issued=await approve(r,primary.rev),grant_id=issued.grant_id;
  const profession=s.listResources(admin,'profession.read').find(e=>e.code==='QA-PR')?.id;
  assert(profession);
  const create=(code,shift_id)=>s.changeDirectory(actor,1,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:code,display_name:code,unit_id:x.unit,profession_id:profession,position_id:null,shift_id},initial:{valid_from:'2020-01-02',mode:'shift',workplace_ids:[],reason:'QA новый сотрудник'}});
  const one=await create('LC93-MATRIX-ONE',q.shift),two=await create('LC93-MATRIX-TWO',q.shift),foreign=await create('LC93-MATRIX-OTHER',q.localShift);
  for(const person of [one,two])await s.lc9ChangePersonnelLinks(actor,1,{command:'assign_reporting',subject_employment_id:person.employment_id,manager_employment_id:m.a.employment,kind:'direct',valid_from:day,valid_to:null,note:'QA непосредственный руководитель'});
  const view=()=>s.lc9ShiftMatrixCandidates(primary.id,1,grant_id,0),d=view();
  const a=d.items.find(t=>t.trainee_id===one.id),b=d.items.find(t=>t.trainee_id===two.id);
  assert(a&&b);assert.equal(a.actual,null);assert.equal(a.target_level,3);assert.equal(a.revision_id,x.old);
  assert(!d.items.some(t=>t.trainee_id===foreign.id||t.trainee_id===m.ws2.person));
  assert.throws(()=>s.lc9ShiftMatrixCandidates(primary.id,1,q.foreignShift,0),reject(403));
  const select=r=>({trainee_id:r.trainee_id,operation_id:r.operation_id,revision_id:r.revision_id,skill_id:r.skill_id,scale_id:r.scale_id,target_level:r.target_level,matrix_basis:r.basis});
  const opts=s.lc9ShiftMatrixOptions(primary.id,1,{grant_id,selection:select(a)});
  assert(opts.mentors.length);
  const input=r=>({...select(r),authorization_id:opts.mentors[0].id,assigned_on:day,due_on:plus(day,30),reason:r.reason,variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development'});
  const batch={grant_id,inputs:[input(a),input(b)]};
  await assert.rejects(s.createTraining(primary.id,1,input(a)),reject(403));
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,{...batch,inputs:[input(a),{...input(b),target_level:2}]}),reject(409));
  assert(view().items.some(t=>t.trainee_id===one.id));
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,{...batch,inputs:[input(a),{...input(b),trainee_id:foreign.id}]}),reject(403));
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,{...batch,inputs:[input(a),input(a)]}),reject(400));
  const saved=await s.lc9CreateShiftMatrixBatch(primary.id,1,batch);assert.equal(saved.items.length,2);
  assert(saved.items.every(t=>t.rev===1));
  assert(!view().items.some(t=>[one.id,two.id].includes(t.trainee_id)));
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,batch),reject(409));
  const plans=s.lc9ShiftPlans(primary.id,1,grant_id),items=saved.items.map(t=>plans.candidates.find(r=>r.id===t.id));assert(items.every(Boolean));
  const plan=await s.lc9CreateShiftPlan(primary.id,1,{grant_id,plan:{title:'QA из матрицы',from:day,to:plus(day,30),rows:items.map(r=>({id:r.id,rev:r.rev}))}});
  await s.lc9ApproveShiftPlan(primary.id,1,{grant_id,id:plan.id,note:'QA первый голос'});
  await s.approveProductionPlan(x.users.leader.id,1,{id:plan.id,kind:'head',note:'QA второй голос'});
  assert(saved.items.every(t=>s.trainingDetail(x.users.leader.id,1,t.id).approved));
  const filter={unit_id:x.unit,group:'shift:'+q.shift,from:day,to:plus(day,30),page:0},manager=x.users.manager.id,overview=()=>s.productionOverview(manager,1,filter);
  const o=overview();assert(o.can_export);
  assert(saved.items.every(t=>o.items.some(r=>r.id===t.id&&r.approval_code==='approved')));
  assert.equal(o.total,o.items.length);assert.equal(new Set(o.items.map(r=>r.id)).size,o.total);
  assert.equal(o.totals.approved,o.items.filter(r=>r.approval_code==='approved'&&r.state!=='cancelled').length);
  assert(o.items.every(r=>r.group==='shift:'+q.shift));
  assert.throws(()=>s.productionOverview(primary.id,1,filter),reject(403));
  assert.throws(()=>s.productionOverview(x.users.outsideLeader.id,1,filter),reject(403));
  const exportRequest={kind:'production_overview',filter:o.filter,token:o.token};
  const result=await s.exportForm(manager,1,exportRequest),book=new (excelJS().Workbook)();await book.xlsx.load(result.bytes);
  const w=book.getWorksheet('Назначения'),ids=w.getColumn(o.columns.length+1).values.slice(2);
  assert.deepEqual(ids,o.items.map(r=>r.id));
  const id=saved.items[0].id,detail=s.trainingDetail(manager,1,id);
  await s.changeTraining(manager,1,{id,expected_revision:detail.rev,command:'schedule_lesson',fields:{scheduled_on:plus(day,1),scheduled_time:'10:00',reason:'QA актуализация свода'}});
  await assert.rejects(s.exportForm(manager,1,exportRequest),reject(409));
  assert.notEqual(overview().token,o.token);
  console.log('LC93_SHIFT_MATRIX_ATOMIC_BATCH_NATIVE_PLAN_TWO_SIGNATURES_OVERVIEW_XLSX_OK');
 }finally{await x.cleanup()}
});


test('LC9.4E-F: shift candidates from approved month, personal goals, exact grant, two signatures and appendix 6',async()=>{
 const q=await setupShiftAccess({workspace:true,matrixOnly:true}),{x,s,c,m,day,request,createLogin,approve,role}=q;
 try{
  const actor=c.requester.id,admin=c.admin,manager=x.users.manager.id,month=day.slice(0,7),unit_id=x.unit;
  const r=await request(m.a.person,m.a.employment),primary=await createLogin(r,'shift-monthly-primary'),issued=await approve(r,primary.rev),grant_id=issued.grant_id;
  const profession=s.listResources(admin,'profession.read').find(e=>e.code==='QA-PR')?.id;
  assert(profession);
  const create=(code,shift_id)=>s.changeDirectory(actor,1,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:code,display_name:code,unit_id,profession_id:profession,position_id:null,shift_id},initial:{valid_from:'2020-01-02',mode:'shift',workplace_ids:[],reason:'QA новый сотрудник'}});
  const first=await create('LC94-MONTH-ONE',q.shift),second=await create('LC94-MONTH-TWO',q.shift),foreign=await create('LC94-MONTH-OTHER',q.localShift);
  for(const person of [first,second])await s.lc9ChangePersonnelLinks(actor,1,{command:'assign_reporting',subject_employment_id:person.employment_id,manager_employment_id:m.a.employment,kind:'direct',valid_from:day,valid_to:null,note:'QA непосредственный руководитель'});
  const view=()=>s.lc9ShiftMatrixCandidates(primary.id,1,grant_id,0),legacy=view(),old=legacy.items.find(t=>t.trainee_id===first.id);
  assert(old);assert(!legacy.matrix_id);
  const select=r=>({trainee_id:r.trainee_id,operation_id:r.operation_id,revision_id:r.revision_id,skill_id:r.skill_id,scale_id:r.scale_id,target_level:r.target_level,matrix_basis:r.basis});
  const scale=await s.changeDirectory(manager,1,{type:'rating_scale',operation:'create',id:null,expected_revision:0,fields:{name:'Производственная компетенция (1–4)',version_no:'1',levels:'1: Обучен\n2: Выполняет работу самостоятельно\n3: Выполняет работу мастерски\n4: Инструктор-наставник'}});
  await s.prepareMatrixPeriod(manager,1,{unit_id,month,scale_id:scale.id});
  const draft=s.matrixPeriods(manager,1,unit_id,month),column=draft.draft.choices.find(v=>v.skill_id===x.skill&&v.document_id===x.document);assert(column);
  await s.editMatrixPeriod(manager,1,{unit_id,month,expected_revision:draft.period.rev,keys:[column.key],reason:'QA выбран СОП смены'});
  const reviewed=s.matrixPeriods(manager,1,unit_id,month);assert(reviewed.draft.can_confirm);
  const confirmed=await s.confirmMatrixPeriod(manager,1,{unit_id,month,expected_revision:reviewed.period.rev,token:reviewed.draft.token}),id=confirmed.matrix_id,sheet=s.matrixDetail(manager,1,id);
  await s.developmentFromMatrix(manager,1,{matrix_id:id,matrix_rev:sheet.rev,person_id:first.id,skill_id:x.skill,target_level:3,due_on:day});
  await s.developmentFromMatrix(manager,1,{matrix_id:id,matrix_rev:sheet.rev,person_id:second.id,skill_id:x.skill,target_level:3,due_on:day});
  await s.developmentFromMatrix(manager,1,{matrix_id:id,matrix_rev:sheet.rev,person_id:foreign.id,skill_id:x.skill,target_level:3,due_on:day});
  assert.throws(()=>s.lc9ShiftMatrixOptions(primary.id,1,{grant_id,selection:select(old)}),reject(409));
  const d=view(),a=d.items.find(t=>t.trainee_id===first.id),b=d.items.find(t=>t.trainee_id===second.id);
  assert.equal(d.matrix_id,id);assert(a&&b);assert.equal(a.status,'ready');assert.equal(b.status,'ready');assert.equal(a.actual,null);assert.equal(a.need,null);assert.equal(a.target_level,3);assert.equal(a.scale_id,scale.id);assert.equal(a.basis.kind,'monthly');
  assert(!d.items.some(t=>t.trainee_id===foreign.id||t.trainee_id===m.d.person));assert(!JSON.stringify(d).includes('LC94-MONTH-OTHER'));
  const opts=s.lc9ShiftMatrixOptions(primary.id,1,{grant_id,selection:select(a)});assert(opts.mentors.length);
  const input=r=>({...select(r),authorization_id:opts.mentors[0].id,assigned_on:day,due_on:plus(day,30),reason:r.reason,variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development'});
  const batch={grant_id,inputs:[input(a),input(b)]};
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,{...batch,inputs:[input(a),{...input(b),target_level:2}]}),reject(409));
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,{...batch,inputs:[input(a),{...input(b),trainee_id:foreign.id}]}),reject(403));
  assert.equal(view().items.find(t=>t.trainee_id===first.id).status,'ready');
  const saved=await s.lc9CreateShiftMatrixBatch(primary.id,1,batch);assert.equal(saved.items.length,2);
  assert([first.id,second.id].every(id=>view().items.some(t=>t.trainee_id===id&&t.status==='assigned')));
  await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,batch),reject(409));
  const plans=s.lc9ShiftPlans(primary.id,1,grant_id),items=saved.items.map(t=>plans.candidates.find(r=>r.id===t.id));assert(items.every(Boolean));
  const plan=await s.lc9CreateShiftPlan(primary.id,1,{grant_id,plan:{title:'QA месячная матрица',from:day,to:plus(day,30),rows:items.map(r=>({id:r.id,rev:r.rev}))}});
  await s.lc9ApproveShiftPlan(primary.id,1,{grant_id,id:plan.id,note:'QA первый голос'});
  await s.approveProductionPlan(x.users.leader.id,1,{id:plan.id,kind:'head',note:'QA второй голос'});
  assert(saved.items.every(t=>s.trainingDetail(manager,1,t.id).approved));
  const file=await s.exportForm(manager,1,{kind:'production_plan',appendix:null,id:plan.id}),book=new (excelJS().Workbook)();await book.xlsx.load(file.bytes);assert(book.getWorksheet('Согласованный план'));assert(book.getWorksheet('Основания строк'));
  assert.throws(()=>s.matrixDetail(primary.id,1,id),reject(404));assert.throws(()=>s.lc9ShiftMatrixCandidates(primary.id,1,q.foreignShift,0),reject(403));
  await s.lc9ConsoleRevoke(c.access.id,1,{grant_id,expected_policy_revision:role.revision,note:'QA отзыв',confirmed:true});
  assert.throws(view,reject(403));await assert.rejects(s.lc9CreateShiftMatrixBatch(primary.id,1,batch),reject(403));
  console.log('LC94EF_MONTHLY_SHIFT_PERSONAL_GOALS_NO_LEGACY_BYPASS_NATIVE_PLAN_APPENDIX6_OK');
 }finally{await x.cleanup()}
});
