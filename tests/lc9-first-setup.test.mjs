import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {pilotSql} from '../server/lc74-store.mjs';
const reject=status=>e=>e?.status===status;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
test('LC9 first setup: fresh owner gate, distinct live approval, native first responsibilities, actual HTTP logins, closure, ordinary access and owner recovery',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-first-')),dataDir=path.join(root,'new'),legacy=path.join(root,'legacy'),copy=path.join(root,'copy');
 const password=randomBytes(24).toString('base64url'),origin='https://qa.invalid';
 let s,server,legacyStore,copyStore,base;
 const boot=async opts=>{
  s=await openSecureQA({dataDir,...opts});server=createSecureQAServer({store:s,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
 };
 const stop=async()=>{await close(server);server=null;await s?.close();s=null};
 const req=(url,cookie=null,data=undefined,other={})=>fetch(base+url,{headers:{'content-type':'application/json',origin,'x-lc81-request':'1',...(cookie?{cookie}:{}),...other},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 async function ok(url,cookie,data=undefined){const res=await req(url,cookie,data);assert.equal(res.status,200,await res.clone().text());return res.json()}
 async function login(name,secret=password){const res=await req('login',null,{login:name,password:secret});assert.equal(res.status,200,await res.clone().text());const b=await res.json();return {cookie:res.headers.get('set-cookie').split(';')[0],user:b.user}}
 const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'P001',name:'Учебное предприятие LC9'},unit:{code:'U001',name:'Участок LC9',kind:'Участок',branch:'production'},people:[
  {employee_code:'0001',display_name:'Первый администратор',login:'first-admin',password,roles:['access_admin','reference_admin']},
  {employee_code:'0002',display_name:'Первый руководитель',login:'first-head',password,roles:['unit_head']},
  {employee_code:'0003',display_name:'Руководитель TWI',login:'first-twi',password,roles:['twi_portal_head']}
 ]};
 try{
  // Existing even if otherwise blank legacy checkpoint cannot opt into the
  // new wizard; it never receives the new marker or a new bootstrap secret.
  legacyStore=await openSecureQA({dataDir:legacy,initialize:true,login:'legacy',password,siteTimeZone:'UTC'});
  const legacyAdmin=legacyStore.authenticate('legacy',password);
  assert.throws(()=>legacyStore.lc9FirstSetup(legacyAdmin.id,1),reject(403));await legacyStore.close();legacyStore=null;
  await assert.rejects(openSecureQA({dataDir:legacy,firstSetup:true}),reject(409));
  await boot({initialize:true,firstSetup:true,login:'setup',password,siteTimeZone:'UTC'});
  let op=await login('setup'),initial=await ok('lc9/first-setup',op.cookie);
  assert.equal(op.user.admin,false);assert.deepEqual(op.user.permissions,[]);assert.equal(op.user.first_setup,'operator');
  assert.equal(initial.phase,'authorized');assert.equal(initial.roster.length,0);
  assert.equal((await req('admin',op.cookie)).status,403);assert.equal((await req('resources?action=person.read_directory',op.cookie)).status,403);
  assert.throws(()=>s.adminData(op.user.id,1),reject(403));await assert.rejects(s.createReference(op.user.id,'person',{employee_code:'X',display_name:'Обход'},1),reject(403));
  await assert.rejects(s.copyCheckpoint(copy),reject(409));
  assert.equal((await req('lc9/first-setup/preview',op.cookie,{...plan,people:[{...plan.people[0],roles:['access_admin','unit_head']},{...plan.people[1],roles:['reference_admin']}] })).status,422);
  assert.equal((await req('lc9/first-setup/preview',op.cookie,{...plan,people:[plan.people[0],{...plan.people[1],employee_code:'0001'}]})).status,422);
  assert.equal((await req('lc9/first-setup/preview',op.cookie,plan,{origin:'https://other.invalid'})).status,403);
  const preview=await ok('lc9/first-setup/preview',op.cookie,plan);
  assert(!JSON.stringify(preview).includes(password));assert.equal(preview.roles.find(r=>r.key==='unit_head').scope,'unit');
  const cmd={plan,confirmation:preview.confirmation,confirmed:true};
  assert.equal((await req('lc9/first-setup/configure',op.cookie,{...cmd,confirmation:'0'.repeat(64)})).status,409);
  assert.equal((await ok('lc9/first-setup',op.cookie)).phase,'authorized');
  const saved=await ok('lc9/first-setup/configure',op.cookie,cmd);assert.equal(saved.phase,'configured');assert(saved.independent);assert(!saved.can_close);assert.equal(saved.roster.length,3);
  assert.equal(new Set(saved.roster.map(r=>r.account_id)).size,3);
  assert.equal(saved.roster.find(r=>r.login==='first-admin').grants.length,2);
  assert.equal(saved.roster.flatMap(r=>r.grants).length,4);assert(!JSON.stringify(saved).includes(password));
  assert.deepEqual((await ok('lc9/first-setup/configure',op.cookie,cmd)).roster,saved.roster);
  assert.equal((await req('lc9/first-setup/configure',op.cookie,{...cmd,plan:{...plan,request_id:randomUUID()}})).status,409);
  assert.equal((await req('lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true})).status,422);
  const aid=saved.roster.find(r=>r.login==='first-admin'),hid=saved.roster.find(r=>r.login==='first-head'),tid=saved.roster.find(r=>r.login==='first-twi');
  // Interrupted setup resumes without passing the first-run flag or secret
  // again; actual password checks, not account creation, unlock closure.
  await stop();await boot({});op=await login('setup');
  assert.deepEqual((await ok('lc9/first-setup',op.cookie)).roster,saved.roster);
  let admin=await login('first-admin'),head=await login('first-head');
  assert.equal(admin.user.first_setup,'verification');assert.equal((await req('lc9/first-setup',admin.cookie)).status,403);
  assert.equal((await req('admin',admin.cookie)).status,403);assert.equal((await req('lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true})).status,422);
  const twi=await login('first-twi');assert.equal(twi.user.first_setup,'verification');
  assert((await ok('lc9/first-setup',op.cookie)).can_close);
  // A reset invalidates exactly that verification, no duplicate login.
  const newer=randomBytes(24).toString('base64url');
  await ok('lc9/first-setup/reset',op.cookie,{account_id:tid.account_id,expected_revision:1,password:newer,confirmed:true});
  assert.equal((await req('session',twi.cookie)).status,401);assert(!(await ok('lc9/first-setup',op.cookie)).can_close);
  await login('first-twi',newer);
  assert((await ok('lc9/first-setup',op.cookie)).can_close);
  assert.deepEqual(await ok('lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true}),{phase:'closed',rev:3});
  assert.equal((await req('session',op.cookie)).status,401);assert.equal((await req('login',null,{login:'setup',password})).status,401);
  assert.equal((await req('lc9/first-setup',admin.cookie)).status,403);
  assert.equal((await req('admin',admin.cookie)).status,403);
  const actualAdmin=(await ok('session',admin.cookie)).user,actualHead=(await ok('session',head.cookie)).user;
  assert(actualAdmin.lc9_admin.access&&actualAdmin.lc9_admin.reference);assert(!actualAdmin.permissions.includes('task.read'));assert(!actualAdmin.admin);
  assert(actualHead.lc9_admin.request&&!actualHead.lc9_admin.access);assert(actualHead.permissions.includes('person.create')&&actualHead.permissions.includes('workplace.create'));
  assert(!s.session(tid.account_id,2).permissions.includes('sop.approval.director'));assert(!s.session(tid.account_id,2).permissions.includes('roi.read'));
  assert.equal((await req('resources?action=task.read',admin.cookie)).status,404);
  const create=(actor,type,fields)=>s.changeDirectory(actor,1,{type,operation:'create',id:null,expected_revision:0,fields});
  const prof=await create(aid.account_id,'profession',{code:'P002',name:'Профессия LC9'});
  const foreign=await create(aid.account_id,'org_unit',{code:'U002',name:'Чужой участок',kind:'Участок',parent_id:saved.site});
  assert((await s.directoryInfo(hid.account_id,'person')).refs.org_unit.some(r=>r.id===saved.unit_id));
  await assert.rejects(create(hid.account_id,'workplace',{unit_id:foreign.id,code:'W002',name:'Чужое место'}),reject(403));
  const work=await create(hid.account_id,'workplace',{unit_id:saved.unit_id,code:'W001',name:'Реальное место'});assert(work.id);
  const emp=await s.changeDirectory(hid.account_id,1,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'0004',display_name:'Обычный сотрудник',unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null},initial:{valid_from:saved.day,mode:'day_5_2',workplace_ids:[work.id],reason:'Первый штатный сотрудник'}});
  const options=await ok('lc9/access-requests?mode=mine',head.cookie);
  const role=options.roles.find(r=>r.code==='LC81_TWI_EMPLOYEE');assert(role);
  const request=await s.lc9RequestAccess(hid.account_id,1,{person_id:emp.id,employment_id:emp.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope:{kind:'self'},valid_to:plus(saved.day,365),reason:'Штатный вход и личный план'});
  await assert.rejects(s.lc9ChangeAccessRequest(hid.account_id,1,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самосогласование'}),reject(403));
  const employee=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:request.rev,command:'create_account',login:'ordinary',note:'Отдельный вход'});
  assert.deepEqual(s.session(employee.id,1).permissions,[]);
  const pending=(await ok('lc9/access-requests?mode=manage',admin.cookie)).items.find(v=>v.id===request.id);
  const approved=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:pending.rev,command:'approve',note:'Отдельное подтверждение роли'});
  assert.equal(approved.state,'approved');const worker=await login('ordinary',employee.issued_password);
  assert(worker.user.permissions.includes('task.implement_own'));assert(!worker.user.permissions.includes('person.read_directory'));assert(!worker.user.permissions.includes('lc9.access.admin'));
  assert.equal((await req('lc9/first-setup',worker.cookie)).status,403);
  // Future employment change must not strand the sole access administrator.
  const old=s.employmentDetail(hid.account_id,1,aid.employment_id);
  await assert.rejects(s.transferEmployment(hid.account_id,1,{id:aid.employment_id,expected_revision:old.rev,unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null,valid_from:plus(saved.day,1),mode:'day_5_2',workplace_ids:[],reason:'Попытка убрать кадровое основание единственного администратора'}),reject(409));
  assert.equal(s.employmentDetail(hid.account_id,1,aid.employment_id).valid_to,null);
  await assert.rejects(async()=>s.lc9OwnerAccessAppointment({mode:'appoint',person_id:emp.id,login:null,password:null,reason:'Не HTTP',confirmed:true}),reject(403));
  await stop();await boot({firstSetup:true,ownerMaintenance:true});
  const accessGrant=aid.grants.find(g=>g.key==='access_admin').grant_id;
  assert.equal((await req('login',null,{login:'setup',password})).status,401);
  await assert.rejects(s.lc9OwnerAccessRevoke({grant_id:accessGrant,reason:'Без замены',confirmed:true}),reject(409));
  await assert.rejects(s.lc9OwnerAccessAppointment({mode:'recover',person_id:emp.id,login:null,password:null,reason:'Доступ ещё есть',confirmed:true}),reject(409));
  const successor=await s.lc9OwnerAccessAppointment({mode:'appoint',person_id:emp.id,login:null,password:null,reason:'Назначение преемника',confirmed:true});
  assert.equal(successor.account_id,employee.id);
  await assert.rejects(s.lc9OwnerAccessRevoke({grant_id:accessGrant,reason:'Вход не проверен',confirmed:true}),reject(409));
  await login('ordinary',employee.issued_password);
  await s.lc9OwnerAccessRevoke({grant_id:accessGrant,reason:'Преемник проверил вход',confirmed:true});
  assert(!s.session(aid.account_id,1).lc9_admin.access);assert(s.session(aid.account_id,1).lc9_admin.reference);assert(s.session(employee.id,1).lc9_admin.access);
  await stop();await boot({});
  await s.copyCheckpoint(copy);copyStore=await openSecureQA({dataDir:copy});assert.equal(copyStore.authenticate('setup',password),null);
  assert.throws(()=>copyStore.lc9FirstSetup(op.user.id,1),reject(403));await copyStore.close();copyStore=null;
  // Simulate an already lost admin in an isolated checkpoint (not an API
  // path): corrupt neither history nor data, but revoke its final live grant.
  await stop();
  const file=path.join(dataDir,'secure.lc81'),magic=Buffer.from('LC81QA1\n'),packed=await fs.readFile(file),{SQL}=await pilotSql(),db=new SQL.Database(new Uint8Array(packed.subarray(magic.length+65)));
  try{db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[new Date().toISOString(),successor.grant_id]);const bytes=Buffer.from(db.export());await fs.writeFile(file,Buffer.concat([magic,Buffer.from(createHash('sha256').update(bytes).digest('hex')+'\n'),bytes]))}finally{db.close()}
  await boot({ownerMaintenance:true});assert(!s.session(employee.id,1).lc9_admin.access);
  const recovered=await s.lc9OwnerAccessAppointment({mode:'recover',person_id:aid.person_id,login:null,password:null,reason:'Восстановление утраченного доступа владельцем',confirmed:true});
  assert.equal(recovered.account_id,aid.account_id);
  const restored=await login('first-admin');assert(restored.user.lc9_admin.access&&restored.user.lc9_admin.reference);
  assert(s.listResources(hid.account_id,'person.read_directory').some(r=>r.id===emp.id));
  assert.equal((await req('lc9/first-setup',restored.cookie)).status,403);
  assert.equal((await req('login',null,{login:'setup',password})).status,401);
  console.log('LC9_FIRST_SETUP_EMPTY_HTTP_INDEPENDENT_CLOSE_ORDINARY_ACCESS_OWNER_REPLACEMENT_RECOVERY_OK');
 }finally{await stop();await legacyStore?.close();await copyStore?.close();await fs.rm(root,{recursive:true,force:true})}
});
