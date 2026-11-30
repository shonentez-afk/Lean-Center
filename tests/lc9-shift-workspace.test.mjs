import test from 'node:test';
import assert from 'node:assert/strict';
import {setupShiftAccess,plus} from './lc9-shift-access-fixture.mjs';
import {SHIFT_CORE_ACTIONS} from '../server/lc81/lc9-shift-grants.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const reject=status=>e=>e?.status===status;
const close=s=>s?.listening?new Promise(r=>{s.close(r);s.closeAllConnections?.()}):Promise.resolve();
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
  assert.equal(d.tasks.total,1);
  assert.deepEqual(d.tasks.items.map(t=>t.id),[own.id]);
  assert(d.calendar.items.some(t=>t.id===work.schedule&&t.kind==='audit'));
  assert(!d.calendar.items.some(t=>[work.foreignSchedule,x.assignment,foreign.id,daily.id,outside.id].includes(t.id)));
  assert.equal(d.totals.calendar_today,4);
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
  assert.equal(s.readResource(a.id,'training.read',work.assignment),null);
  assert.equal(s.readResource(a.id,'task.read',own.id),null);
  assert.throws(()=>get(a.id,{grant_id:q.foreignShift}),reject(404));
  assert.throws(()=>get(a.id,{from:'2020-01-01'}),reject(400));
  assert.throws(()=>get(a.id,{person_page:-1}),reject(400));
  assert.throws(()=>get(c.access.id),reject(403));assert.throws(()=>get(c.reference.id),reject(403));
  const later=get(a.id,{from:plus(day,1),to:plus(day,1)});
  assert.equal(later.training.total,0,'today is not overdue; due date range excludes it');
  assert.equal(later.tasks.total,0);assert.equal(later.matrix.people.total,4,'matrix is as-of today, not due-date filter');
  // Replacement sees the same exact shift only after separate approval.
  await replacement();
  const rr=await request(m.d.person,m.d.employment,plus(day,5)),b=await createLogin(rr,'shift-work-replacement'),sub=await approve(rr,b.rev);
  const temporary=get(b.id,{grant_id:sub.grant_id});
  assert.equal(temporary.scope.basis,'substitute');assert.deepEqual(temporary.totals,d.totals);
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
  const good=await fetch(base+url,{headers:{...headers,cookie:ac}});assert.equal(good.status,200);assert.deepEqual((await good.json()).totals,d.totals);
  const foreignResponse=await fetch(base+url,{headers:{...headers,cookie:bc}});assert.equal(foreignResponse.status,404);
  await s.lc9ConsoleRevoke(access,1,{grant_id:issued.grant_id,expected_policy_revision:role.revision,note:'Отозвано исходное полномочие',confirmed:true});
  for(const cookie of [ac,bc])assert.equal((await fetch(base+'lc9/shift-workspace',{headers:{...headers,cookie}})).status,403);
  await s.lc9ChangePersonnelLinks(actor,1,{command:'assign_reporting',subject_employment_id:same.employment_id,manager_employment_id:m.d.employment,kind:'substitute',valid_from:day,valid_to:plus(day,4),note:'Замещение начальника старого профиля'});
  await assert.rejects(request(m.d.person,m.d.employment,plus(day,4)),reject(422),'old core cannot delegate new workspace authority');
  console.log('LC9_SHIFT_WORKSPACE_NATIVE_TRAINING_TASK_CALENDAR_MATRIX_MASKED_COUNTS_CORE_AND_REVOKE_OK');
 }finally{await close(server);await x.cleanup()}
});
