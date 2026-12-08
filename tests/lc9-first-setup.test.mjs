import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {PERMISSIONS,MANAGER_PERMISSIONS,LC9_PERMISSIONS,LC9_MANAGER_PERMISSIONS,LC9_RETIRED_PERMISSIONS} from '../server/lc81/access-contract.mjs';
import {COPY_PERMISSIONS} from '../server/lc81/lc9-role-templates.mjs';
import {pilotSql} from '../server/lc74-store.mjs';
import {rows,one,tx,applyEvent} from '../src/core/db.js';
import {verifyDomainEvents} from '../src/modules/library/domain.js';
import {makeSop} from './lc4-fixture.mjs';
import {assertNativeMatrixWorkbook} from './lc9-matrix-export-check.mjs';
import {assertNativeSopEvaluationWorkbook} from './lc9-sop-evaluation-export-check.mjs';
import {BUILTIN_SOP} from '../src/modules/training/builtin-forms.js';
import {ji2Stages} from '../src/modules/training/ji-v03.js';
import {progressFor} from '../src/modules/training/training-facts.js';
import {trainingAssignmentResource,enrollmentResource,preparationResource} from '../server/lc81/read-policy.mjs';
import {historyWorkspace} from '../server/lc81/workspace-scope.mjs';
import {extraReminderView,extraReminderEvidence,isRetiredExtraReminderKind} from '../server/lc81/extra-reminders.mjs';
import {roleWorkStatus} from '../server/lc81/lc9-role-dashboard.mjs';
import {RETIRED_LC9_TABLES,checkCleanLc9Schema,isCleanLc9,createCleanLc9Schema} from '../src/core/lc9-clean-schema.js';
import {trainingMethods,practicalCriteria,AUDIT_CODE,SELF_CODE,PRACTICAL_CODE,CORPORATE_SCALE_NAME,CORPORATE_SCALE_LEVELS,authorizationValid,externalAuthorizationBasis} from '../src/modules/training/domain.js';
const reject=status=>e=>e?.status===status;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
test('LC9 first setup: fresh owner gate, distinct live approval, native first responsibilities, actual HTTP logins, closure, ordinary access and owner recovery',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-first-')),dataDir=path.join(root,'new'),legacy=path.join(root,'legacy'),copy=path.join(root,'copy');
 const password=randomBytes(24).toString('base64url');
 let s,server,legacyStore,copyStore,base,origin='https://qa.invalid',nativeBrowser=null;
 const boot=async opts=>{
  s=await openSecureQA({dataDir,...opts});server=createSecureQAServer({store:s,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
 };
 const stop=async()=>{await close(server);server=null;await s?.close();s=null};
 const req=(url,cookie=null,data=undefined,other={})=>fetch(base+url,{headers:{'content-type':'application/json',origin,'x-lc81-request':'1',...(cookie?{cookie}:{}),...other},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
 async function ok(url,cookie,data=undefined){const res=await req(url,cookie,data);assert.equal(res.status,200,await res.clone().text());return res.json()}
 // Fixture secrets are rotated through the actual HTTP/browser contract,
 // not by modifying the database or disabling the security check.
 const rotated=new Map(),fixtureSecret=secret=>rotated.get(secret)??secret;
 const firstSecrets=Object.fromEntries(['first-admin','first-head','first-twi'].map(name=>[name,randomBytes(24).toString('base64url')]));
 async function rawLogin(name,secret){const res=await req('login',null,{login:name,password:secret});assert.equal(res.status,200,await res.clone().text());const b=await res.json();return {cookie:res.headers.get('set-cookie').split(';')[0],user:b.user}}
 async function login(name,secret=firstSecrets[name]??password){
  const issued=fixtureSecret(secret),a=await rawLogin(name,issued);
  if(!a.user.password_change_required)return a;
  const limited=await ok('session',a.cookie);
  assert(limited.user.password_change_required);assert.equal(limited.recovery,null);assert.deepEqual(limited.user.permissions,[]);assert.deepEqual(limited.user.workspace_actions,[]);
  assert.equal((await req('resources?action=sop.read_effective',a.cookie)).status,403);
  const next=randomBytes(24).toString('base64url');
  if(name==='ordinary'){
   const twin=await rawLogin(name,issued);assert(twin.user.password_change_required);
   for(const route of ['lc9/first-setup','calendar/view','notifications?limit=30','library/info?kind=sop','center/role-options','admin/lc9-effective-access'])assert.equal((await req(route,a.cookie)).status,403,route);
   for(const route of ['library/save','sop-approval/submit','lc9/admin-account','notifications/read'])assert.equal((await req(route,a.cookie,{})).status,403,route);
   assert.equal((await req('password/change',a.cookie,{current_password:issued,new_password:issued})).status,422);
   if(nativeBrowser)await nativeBrowser.changeTemporary({login:name,temporary:issued,newPassword:next,width:a.user.credential_revision===1?1440:390});
   else await ok('password/change',a.cookie,{current_password:issued,new_password:next});
   assert.equal((await req('session',twin.cookie)).status,401);
   assert.equal((await req('login',null,{login:name,password:issued})).status,401);
   console.log('LC95_CLEAN5_TEMPORARY_PASSWORD_HTTP_BLOCK_ROTATE_ALL_SESSIONS_OK',a.user.credential_revision);
  }else await ok('password/change',a.cookie,{current_password:issued,new_password:next});
  assert.equal((await req('session',a.cookie)).status,401);rotated.set(secret,next);
  const fresh=await rawLogin(name,next);assert(!fresh.user.password_change_required);assert.equal(fresh.user.credential_revision,a.user.credential_revision+1);
  return fresh;
 }
 const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'P001',name:'Учебное предприятие LC9'},unit:{code:'U001',name:'Участок LC9',kind:'Участок',branch:'production'},people:[
  {employee_code:'0001',display_name:'Первый администратор',login:'first-admin',password:firstSecrets['first-admin'],roles:['access_admin','reference_admin']},
  {employee_code:'0002',display_name:'Первый руководитель',login:'first-head',password:firstSecrets['first-head'],roles:['unit_head']},
  {employee_code:'0003',display_name:'Руководитель TWI',login:'first-twi',password:firstSecrets['first-twi'],roles:['twi_portal_head']}
 ]};
 try{
  if(process.env.LC9_NATIVE_BROWSER==='1'){
   const {createNativeWorkBrowser}=await import('./lc9-native-work-browser.mjs');
   nativeBrowser=await createNativeWorkBrowser(root,()=>server,fixtureSecret);origin=nativeBrowser.origin;
  }
  // Existing even if otherwise blank legacy checkpoint cannot opt into the
  // new wizard; it never receives the new marker or a new bootstrap secret.
  legacyStore=await openSecureQA({dataDir:legacy,initialize:true,login:'legacy',password,siteTimeZone:'UTC'});
  const legacyAdmin=legacyStore.authenticate('legacy',password);
  assert.deepEqual(LC9_RETIRED_PERMISSIONS,['audit.history.read','audit.history.import']);
  assert.deepEqual(PERMISSIONS.filter(k=>!LC9_PERMISSIONS.includes(k)).sort(),[...LC9_RETIRED_PERMISSIONS].sort());
  assert.deepEqual(MANAGER_PERMISSIONS.filter(k=>!LC9_MANAGER_PERMISSIONS.includes(k)).sort(),[...LC9_RETIRED_PERMISSIONS].sort());
  const legacyPolicies=legacyStore.adminData(legacyAdmin.id,legacyAdmin.credential_revision);
  for(const k of LC9_RETIRED_PERMISSIONS){
   assert(legacyPolicies.actions.includes(k));assert(legacyPolicies.policies.some(p=>p.permissions.includes(k)));
   assert(!COPY_PERMISSIONS.includes(k));
  }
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
  assert(saved.roster.every(r=>r.password_change_required&&!r.login_verified));
  const roster=()=>ok('lc9/first-setup',op.cookie);
  const cannotClose=async()=>{assert(!(await roster()).can_close);assert.equal((await req('lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true})).status,422)};
  async function firstPersonal(name,issued){
   const initial=await rawLogin(name,issued),twin=await rawLogin(name,issued);
   assert(initial.user.password_change_required);assert(twin.user.password_change_required);
   assert.deepEqual(initial.user.permissions,[]);
   assert.equal((await ok('session',initial.cookie)).recovery,null);
   assert.equal((await req('lc9/first-setup',initial.cookie)).status,403);
   assert.equal((await req('admin',initial.cookie)).status,403);
   assert.equal((await req('resources?action=person.read_directory',initial.cookie)).status,403);
   assert.equal((await roster()).roster.find(r=>r.login===name).login_verified,false);
   await cannotClose();
   // An identical password is not a personal replacement.
   assert.equal((await req('password/change',initial.cookie,{current_password:issued,new_password:issued})).status,422);
   const next=randomBytes(24).toString('base64url');
   const changed=await ok('password/change',initial.cookie,{current_password:issued,new_password:next});
   assert.equal(changed.credential_revision,initial.user.credential_revision+1);
   assert.equal((await req('session',initial.cookie)).status,401);assert.equal((await req('session',twin.cookie)).status,401);
   assert.equal((await req('login',null,{login:name,password:issued})).status,401);
   const pending=(await roster()).roster.find(r=>r.login===name);
   assert(!pending.password_change_required);assert(!pending.login_verified);await cannotClose();
   rotated.set(issued,next);
   const fresh=await rawLogin(name,next);
   assert.equal(fresh.user.first_setup,'verification');assert(!fresh.user.password_change_required);
   assert((await roster()).roster.find(r=>r.login===name).login_verified);
   return fresh;
  }
  let admin=await firstPersonal('first-admin',firstSecrets['first-admin']),head=await firstPersonal('first-head',firstSecrets['first-head']);
  const twi=await firstPersonal('first-twi',firstSecrets['first-twi']);assert((await roster()).can_close);
  // A reset invalidates exactly that verification and restores the
  // mandatory personal-password gate. Others remain verified.
  const newer=randomBytes(24).toString('base64url');
  assert.equal((await req('lc9/first-setup/reset',op.cookie,{account_id:tid.account_id,expected_revision:twi.user.credential_revision,password:fixtureSecret(firstSecrets['first-twi']),confirmed:true})).status,422);
  await ok('lc9/first-setup/reset',op.cookie,{account_id:tid.account_id,expected_revision:twi.user.credential_revision,password:newer,confirmed:true});
  assert.equal((await req('session',twi.cookie)).status,401);
  assert.equal((await req('login',null,{login:'first-twi',password:fixtureSecret(firstSecrets['first-twi'])})).status,401);
  const afterReset=await roster();
  assert(afterReset.roster.find(r=>r.login==='first-twi').password_change_required);
  assert(afterReset.roster.filter(r=>r.login!=='first-twi').every(r=>r.login_verified));
  await cannotClose();
  const twiPersonal=await firstPersonal('first-twi',newer);
  const twiRevision=twiPersonal.user.credential_revision;
  assert((await roster()).can_close);
  console.log('LC95_RELEASE5A_R1_FIRST_SETUP_PERSONAL_PASSWORD_RECEIPT_OK');
  assert.deepEqual(await ok('lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true}),{phase:'closed',rev:3});
  assert.equal((await req('session',op.cookie)).status,401);assert.equal((await req('login',null,{login:'setup',password})).status,401);
  assert.equal((await req('lc9/first-setup',admin.cookie)).status,403);
  assert.equal((await req('admin',admin.cookie)).status,403);
  const actualAdmin=(await ok('session',admin.cookie)).user,actualHead=(await ok('session',head.cookie)).user;
  assert(actualAdmin.lc9_admin.access&&actualAdmin.lc9_admin.reference);assert(!actualAdmin.permissions.includes('task.read'));assert(!actualAdmin.admin);
  assert(actualHead.lc9_admin.request&&!actualHead.lc9_admin.access);assert(actualHead.permissions.includes('person.create')&&actualHead.permissions.includes('workplace.create'));
  assert(!s.session(tid.account_id,twiRevision).permissions.includes('sop.approval.director'));assert(!s.session(tid.account_id,twiRevision).permissions.includes('roi.read'));
  assert.equal((await req('resources?action=task.read',admin.cookie)).status,404);
  const create=(actor,type,fields)=>s.changeDirectory(actor,actor===aid.account_id?admin.user.credential_revision:actor===hid.account_id?head.user.credential_revision:1,{type,operation:'create',id:null,expected_revision:0,fields});
  const prof=await create(aid.account_id,'profession',{code:'P002',name:'Профессия LC9'});
  const foreign=await create(aid.account_id,'org_unit',{code:'U002',name:'Чужой участок',kind:'Участок',parent_id:saved.site});
  assert((await s.directoryInfo(hid.account_id,'person')).refs.org_unit.some(r=>r.id===saved.unit_id));
  await assert.rejects(create(hid.account_id,'workplace',{unit_id:foreign.id,code:'W002',name:'Чужое место'}),reject(403));
  const work=await create(hid.account_id,'workplace',{unit_id:saved.unit_id,code:'W001',name:'Реальное место'});assert(work.id);
  const emp=await s.changeDirectory(hid.account_id,head.user.credential_revision,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'0004',display_name:'Обычный сотрудник',unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null},initial:{valid_from:saved.day,mode:'day_5_2',workplace_ids:[work.id],reason:'Первый штатный сотрудник'}});
  const options=await ok('lc9/access-requests?mode=mine',head.cookie);
  for(const u of [admin,head]){
   assert((await ok('session',u.cookie)).user.id);
   for(const route of ['history/options','history/list','history/detail?id='+randomUUID(),'history/archive?id='+randomUUID()])assert.equal((await req(route,u.cookie)).status,404,route);
   for(const route of ['history/preview','history/import'])assert.equal((await req(route,u.cookie,{})).status,404,route);
   assert(!(await ok('session',u.cookie)).user.workspace_actions.includes('audit.history.read'));
  }
  console.log('LC95_CLEAN6_NATIVE_RC1_HTTP_AND_MENU_ISOLATION_OK');
  const role=options.roles.find(r=>r.code==='LC81_TWI_EMPLOYEE');assert(role);
  const request=await s.lc9RequestAccess(hid.account_id,head.user.credential_revision,{person_id:emp.id,employment_id:emp.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope:{kind:'self'},valid_to:plus(saved.day,365),reason:'Штатный вход и личный план'});
  await assert.rejects(s.lc9ChangeAccessRequest(hid.account_id,head.user.credential_revision,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самосогласование'}),reject(403));
  const employee=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:request.rev,command:'create_account',login:'ordinary',note:'Отдельный вход'});
  assert.deepEqual(s.session(employee.id,1).permissions,[]);
  const pending=(await ok('lc9/access-requests?mode=manage',admin.cookie)).items.find(v=>v.id===request.id);
  const approved=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:pending.rev,command:'approve',note:'Отдельное подтверждение роли'});
  assert.equal(approved.state,'approved');const initialWorker=await login('ordinary',employee.issued_password);
  const resetWorker=await ok('lc9/admin-account',admin.cookie,{command:'reset_password',account_id:employee.id,expected_revision:initialWorker.user.credential_revision,note:'Проверка обязательной смены после сброса',confirmed:true});
  assert(resetWorker.issued_password);assert.equal((await req('session',initialWorker.cookie)).status,401);
  assert.equal((await req('login',null,{login:'ordinary',password:fixtureSecret(employee.issued_password)})).status,401);
  assert(s.session(employee.id,resetWorker.credential_revision).password_change_required);
  const worker=await login('ordinary',resetWorker.issued_password);rotated.set(employee.issued_password,fixtureSecret(resetWorker.issued_password));
  assert.equal(worker.user.credential_revision,4);
  assert(worker.user.permissions.includes('task.implement_own'));assert(!worker.user.permissions.includes('person.read_directory'));assert(!worker.user.permissions.includes('lc9.access.admin'));
  assert.equal((await req('lc9/first-setup',worker.cookie)).status,403);
  // No bootstrap or imported pilot data: issue actual ordinary TWI roles
  // through the same independent request/approval flow after closure.
  for(const key of ['DIRECTOR','SAFETY_HEAD','CHIEF_ENGINEER','INSTRUCTOR_STATUS_REGISTRAR','ACCESS_ADMIN','REFERENCE_ADMIN','UNIT_HEAD'])assert(!options.roles.some(r=>r.code==='LC81_TWI_'+key),key);
  const roleCases=[
   {key:'INSTRUCTOR',scope:{kind:'assigned'},right:'training.stage'},
   {key:'INTERNAL_TRAINER',scope:{kind:'unit_tree',unit_id:saved.unit_id},right:'audit.create'},
   {key:'LINE_MANAGER',scope:{kind:'unit_tree',unit_id:saved.unit_id},right:'training.create'}
  ];
  const issued=[];
  for(const [i,t] of roleCases.entries()){
   const profile=options.roles.find(r=>r.code==='LC81_TWI_'+t.key);assert(profile,t.key);
   assert.deepEqual(profile.scopes,[t.scope.kind]);
   const person=await s.changeDirectory(hid.account_id,head.user.credential_revision,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'TWI'+i,display_name:['Иван Петрович Соколов','Андрей Викторович Волков','Сергей Николаевич Морозов'][i],unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null},initial:{valid_from:saved.day,mode:'day_5_2',workplace_ids:[work.id],reason:'Штатный сотрудник TWI'}});
   const payload={person_id:person.id,employment_id:person.employment_id,role_id:profile.id,expected_policy_revision:profile.policy_revision,scope:t.scope,valid_to:plus(saved.day,365),reason:'Рабочая роль TWI'};
   const invalidScope=await req('lc9/access-request',head.cookie,{...payload,scope:{kind:'unit_tree',unit_id:foreign.id}});assert.equal(invalidScope.status,422,t.key+': '+await invalidScope.clone().text());assert.equal((await invalidScope.json()).error,'Роль, версия или область недоступна для запроса');
   assert.equal((await req('lc9/access-request',head.cookie,{...payload,scope:{kind:'self'}})).status,422);
   const request=await ok('lc9/access-request',head.cookie,payload);
   assert.equal((await req('lc9/access-request/change',head.cookie,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самосогласование'})).status,403);
   const loginName='ordinary-twi-'+i;
   const account=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:request.rev,command:'create_account',login:loginName,note:'Отдельный вход'});
   assert.deepEqual(s.session(account.id,1).permissions,[]);
   const pending=(await ok('lc9/access-requests?mode=manage',admin.cookie)).items.find(v=>v.id===request.id);
   const approved=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:pending.rev,command:'approve',note:'Независимое подтверждение'});
   assert.equal(approved.state,'approved');
   const actual=await login(loginName,account.issued_password);
   assert(actual.user.permissions.includes(t.right),t.key);assert(!actual.user.permissions.includes('sop.approval.director'));
   assert(!actual.user.permissions.includes('lc9.access.admin'));
   assert.equal((await req('lc9/first-setup',actual.cookie)).status,403);
   // Direct HTTP requests in a real newly configured database, even with
   // the internal trainer's working policy. Hiding navigation is not enough.
   if(t.key==='INTERNAL_TRAINER'){
    for(const action of ['program.read','training.enrollment.read','preparation.read','credential.read','appointment.read','order.read','supplement.read','internship.view']){
     assert(!actual.user.permissions.includes(action),action);
     if(action.endsWith('.read'))assert.equal((await req('resources?action='+action,actual.cookie)).status,404,action);
    }
    for(const route of ['program/options','program/detail','enrollment/options','enrollment/detail','preparation/options','preparation/fact-options','preparation/detail','order/options','supplement/options','mentor/candidate-options','mentor/options?kind=credential','mentor/options?kind=appointment']){
     assert.equal((await req(route,actual.cookie)).status,404,route);
    }
    for(const route of ['program/save','program/retire','enrollment/create','enrollment/change','preparation/fact','preparation/create','order/register','supplement/create','supplement/change']){
     assert.equal((await req(route,actual.cookie,{})).status,404,route);
    }
    // The local trainer does not receive the enterprise-wide blank catalogue.
    assert.equal((await req('forms',actual.cookie)).status,403);
    for(const kind of ['entry','adaptation','safety_program','internship_program','preparation_pack','preparation','order','supplement']){
     assert.equal((await req('forms/export',actual.cookie,{kind:'batch',items:[{kind,id:randomUUID()}]})).status,400,kind);
    }
   }
   assert.equal((await req('lc9/admin-account',admin.cookie,{command:'reset_password',account_id:account.id,expected_revision:actual.user.credential_revision,note:'Запрещённый сброс',confirmed:true})).status,403);
   issued.push({t,profile,person,account,actual,approved});
  }
  // Exercise an actual working operation and an external instructor
  // authority in the new database, without a prior SOP/pilot fixture.
  const instructor=issued.find(x=>x.t.key==='INSTRUCTOR'),trainer=issued.find(x=>x.t.key==='INTERNAL_TRAINER');
  const authorProfile=options.roles.find(r=>r.code==='LC81_TWI_SOP_AUTHOR');assert(authorProfile);assert.deepEqual(authorProfile.scopes,['self']);
  const authorPacket=person=>({person_id:person.id,employment_id:person.employment_id,role_id:authorProfile.id,expected_policy_revision:authorProfile.policy_revision,scope:{kind:'self'},valid_to:plus(saved.day,30),reason:'Отдельное полномочие разработки СОП и ФРВ'});
  async function grantAuthor(person){
   const packet=authorPacket(person);
   assert.equal((await req('lc9/access-request',head.cookie,{...packet,scope:{kind:'unit_tree',unit_id:person.unit_id||saved.unit_id}})).status,422);
   const request=await ok('lc9/access-request',head.cookie,packet);
   assert.equal((await req('lc9/access-request/change',head.cookie,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самосогласование'})).status,403);
   return ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самостоятельное подтверждение разработки'});
  }
  assert(!instructor.actual.user.workspace_actions.includes('sop.constructor'));
  assert.equal((await req('library/info?kind=sop',instructor.actual.cookie)).status,404);
  const instructorAuthor=await grantAuthor(instructor.person);
  assert((await ok('session',instructor.actual.cookie)).user.workspace_actions.includes('sop.constructor'));
  const opFields={unit_id:saved.unit_id,equipment_id:null,workplace_id:work.id,code:'LC9-TWI-OP',name:'Первая операция TWI',criticality:'normal'};
  const createOp=fields=>({type:'operation',operation:'create',id:null,expected_revision:0,fields});
  assert.equal((await req('directory/change',trainer.actual.cookie,createOp({...opFields,unit_id:foreign.id,workplace_id:null}))).status,403);
  const nativeOperation=await ok('directory/change',trainer.actual.cookie,createOp(opFields));
  const choices=await ok('mentor/options?kind=authorization',trainer.actual.cookie);
  assert(choices.external_people.some(p=>p.id===instructor.person.id));
  assert(choices.operations.some(o=>o.id===nativeOperation.id));
  const authority={kind:'authorization',command:'register',id:null,expected_revision:0,fields:{person_id:instructor.person.id,operation_id:nativeOperation.id,valid_from:saved.day,valid_to:plus(saved.day,365),external_basis:'Внешнее основание полномочия для приёмочного теста'}};
  assert.equal((await req('mentor/change',instructor.actual.cookie,authority)).status,403);
  assert.equal((await req('mentor/change',trainer.actual.cookie,{...authority,fields:{...authority.fields,person_id:trainer.person.id}})).status,403);
  const nativeAuthority=await ok('mentor/change',trainer.actual.cookie,authority);
  assert(nativeAuthority.id);
  const authorizationRows=await ok('resources?action=authorization.read',trainer.actual.cookie);
  assert(authorizationRows.items.some(x=>x.id===nativeAuthority.id));
  console.log('LC95_CLEAN_NEW_ROLE_NATIVE_OPERATION_EXTERNAL_AUTHORITY_OK');
  // Exercise shared calendar, dashboard and annual read projections under
  // native scoped roles. These must not SELECT from removed tables.
  const period='from='+saved.day.slice(0,7)+'-01&to='+saved.day;
  const calendar=await ok('calendar/view?mode=calendar&'+period,trainer.actual.cookie);
  assert(Array.isArray(calendar.items));
  const annual=await ok('quality/annual?year='+saved.day.slice(0,4)+'&unit_id='+saved.unit_id,trainer.actual.cookie);
  assert(Array.isArray(annual.items));
  const dashboard=await ok('center/view?kind=center.read&unit_id='+saved.unit_id+'&'+period,trainer.actual.cookie);
  assert(Array.isArray(dashboard.metrics));
  assert(!dashboard.metrics.some(m=>m.id.startsWith('prep_')||m.id==='supplements_draft'));
  // Protected roles are issued after real initial setup, not through the
  // ordinary access queue or a hidden bootstrap HTTP session.
  const ownerRequest=(role_key,person_id,scope_unit_id)=>({role_key,person_id,scope_unit_id,valid_to:plus(saved.day,365),reason:'Явное основание для защищённой рабочей роли',confirmed:true});
  const manager=issued.find(x=>x.t.key==='LINE_MANAGER'),directorRequest=ownerRequest('director',emp.id,saved.site);
  // A standalone registrar must have no other enterprise-wide read grant.
  // The portal head with an additional local confirmation grant is tested
  // separately: combined roles are not the same as a restricted profile.
  const registrarPerson=await s.changeDirectory(hid.account_id,head.user.credential_revision,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'TWI-REG',display_name:'Регистратор внешнего статуса',unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null},initial:{valid_from:saved.day,mode:'day_5_2',workplace_ids:[work.id],reason:'Изолированный профиль для проверки области'}});
  const registrarAccount=await ok('lc9/admin-account',admin.cookie,{command:'create',person_id:registrarPerson.id,login:'status-only',note:'Отдельный личный вход без иных прав',confirmed:true});
  assert.deepEqual(s.session(registrarAccount.id,1).permissions,[]);
  await assert.rejects(async()=>s.lc9OwnerWorkAppointment(directorRequest),reject(403));
  assert.equal((await req('lc9/owner-work-appointment',admin.cookie,directorRequest)).status,404);
  await stop();await boot({ownerMaintenance:true});
  await assert.rejects(s.lc9OwnerWorkAppointment({...directorRequest,scope_unit_id:saved.unit_id}),reject(422));
  await assert.rejects(s.lc9OwnerWorkAppointment(ownerRequest('director',aid.person_id,saved.site)),reject(403));
  await assert.rejects(s.lc9OwnerWorkAppointment(ownerRequest('director',trainer.person.id,saved.site)),reject(409));
  const directorGrant=await s.lc9OwnerWorkAppointment(directorRequest);
  await assert.rejects(s.lc9OwnerWorkAppointment(ownerRequest('director',manager.person.id,saved.site)),reject(409));
  await assert.rejects(s.lc9OwnerWorkAppointment(ownerRequest('chief_engineer',emp.id,saved.site)),reject(409));
  const safetyGrant=await s.lc9OwnerWorkAppointment(ownerRequest('safety_head',manager.person.id,saved.unit_id));
  const engineerGrant=await s.lc9OwnerWorkAppointment(ownerRequest('chief_engineer',hid.person_id,saved.unit_id));
  await assert.rejects(s.lc9OwnerWorkAppointment(ownerRequest('instructor_status_registrar',registrarPerson.id,foreign.id)),reject(422));
  const registrarGrant=await s.lc9OwnerWorkAppointment(ownerRequest('instructor_status_registrar',registrarPerson.id,saved.unit_id));
  const combinedRegistrarGrant=await s.lc9OwnerWorkAppointment(ownerRequest('instructor_status_registrar',tid.person_id,saved.unit_id));
  const protectedGrants=[directorGrant,safetyGrant,engineerGrant,registrarGrant,combinedRegistrarGrant];
  await stop();await boot({});
  admin=await login('first-admin');head=await login('first-head');
  assert(s.session(registrarAccount.id,1).password_change_required,'temporary marker survives checkpoint reopening');
  const directorLogin=await login('ordinary',employee.issued_password),safetyLogin=await login('ordinary-twi-2',manager.account.issued_password),registrarLogin=await login('status-only',registrarAccount.issued_password),combinedRegistrar=await login('first-twi',newer);
  trainer.actual=await login('ordinary-twi-1',trainer.account.issued_password);
  instructor.actual=await login('ordinary-twi-0',instructor.account.issued_password);
  assert(directorLogin.user.permissions.includes('sop.approval.director'));
  assert(directorLogin.user.permissions.includes('sop.approval.publish'));
  assert(directorLogin.user.permissions.includes('sop.approval.withdraw'));
  assert(!directorLogin.user.permissions.includes('instructor.status.confirm'));
  assert(safetyLogin.user.permissions.includes('sop.approval.safety'));
  assert(head.user.permissions.includes('sop.approval.engineering'));
  for(const u of [safetyLogin,head,registrarLogin,trainer.actual,instructor.actual,admin])assert(!u.user.permissions.includes('sop.approval.director'));
  assert(registrarLogin.user.permissions.includes('instructor.status.confirm')&&registrarLogin.user.permissions.includes('instructor.status.close'));
  assert(!registrarLogin.user.permissions.includes('authorization.register')&&!registrarLogin.user.permissions.includes('training.admit'));
  assert.equal((await req('lc9/admin-account',admin.cookie,{command:'reset_password',account_id:employee.id,expected_revision:directorLogin.user.credential_revision,note:'Запрещённый сброс подписанта',confirmed:true})).status,403);
  const protectedRevoke={grant_id:directorGrant.grant_id,expected_policy_revision:directorGrant.policy_revision,note:'Запрещённый отзыв подписанта',confirmed:true};
  assert.equal((await req('lc9/admin-revoke',admin.cookie,protectedRevoke)).status,403);
  const statusRequest={command:'confirm',person_id:instructor.person.id,valid_from:saved.day,valid_to:plus(saved.day,30),basis:'Внешнее основание годового статуса'};
  for(const u of [trainer.actual,instructor.actual,directorLogin,admin])assert.equal((await req('quality/instructor-status',u.cookie,statusRequest)).status,403);
  const status=await ok('quality/instructor-status',registrarLogin.cookie,statusRequest);
  assert(status.id);
  const annualConfirmed=await ok('quality/annual?year='+saved.day.slice(0,4)+'&unit_id='+saved.unit_id+'&person_id='+instructor.person.id,registrarLogin.cookie);
  assert.equal(annualConfirmed.items.length,1);assert.equal(annualConfirmed.items[0].required,3);
  assert(annualConfirmed.items[0].confirmations.some(x=>x.id===status.id));
  const foreignAnnual='quality/annual?year='+saved.day.slice(0,4)+'&unit_id='+foreign.id;
  assert.equal((await req(foreignAnnual,registrarLogin.cookie)).status,403);
  // An existing site-wide read grant is intentionally preserved. It must
  // not be treated as a site-wide status-confirmation grant.
  assert(combinedRegistrar.user.permissions.includes('instructor.status.confirm'));
  const otherAnnual=await ok(foreignAnnual,combinedRegistrar.cookie);
  assert(otherAnnual.units.some(x=>x.id===foreign.id));
  assert.deepEqual(otherAnnual.people,[]);
  assert.equal((await req('lc9/admin-account',admin.cookie,{command:'reset_password',account_id:registrarAccount.id,expected_revision:registrarLogin.user.credential_revision,note:'Запрещённый сброс регистратора',confirmed:true})).status,403);
  assert.equal((await req('quality/instructor-status',registrarLogin.cookie,statusRequest)).status,409);
  const closeStatus={command:'close',id:status.id,expected_revision:status.rev,reason:'Проверка отдельного права закрытия внешнего статуса'};
  assert.equal((await req('quality/instructor-status',trainer.actual.cookie,closeStatus)).status,403);
  assert.equal((await ok('quality/instructor-status',registrarLogin.cookie,closeStatus)).rev,2);
  const closedStatus=await ok('quality/annual?year='+saved.day.slice(0,4)+'&unit_id='+saved.unit_id+'&person_id='+instructor.person.id,registrarLogin.cookie);
  assert(closedStatus.items[0].confirmations.some(x=>x.id===status.id&&x.closed_on===saved.day));
  console.log('LC95_CLEAN4A_OWNER_ROLES_AND_NATIVE_EXTERNAL_STATUS_OK');
  // CLEAN-4B candidate: first SOP on the same real, fresh checkpoint.
  // Use only the synthetic SOP content builder, not the pilot data or domain
  // event writer. All business mutations and decisions use authenticated HTTP.
  const author=instructor.actual,reviewer=trainer.actual;
  // CLEAN-4C1: choose one real current role grant, not permission unions.
  const nativeDashOptions=await ok('center/role-options',reviewer.cookie);
  const trainerDash=nativeDashOptions.choices.find(x=>x.profile==='LC81_TWI_INTERNAL_TRAINER');
  assert.equal(trainerDash.grant_id,trainer.approved.grant_id);
  assert(trainerDash.units.some(x=>x.id===saved.unit_id));assert(!trainerDash.units.some(x=>x.id===foreign.id));
  const nativeDashScope={grant_id:trainerDash.grant_id,unit_id:'',from:saved.day.slice(0,7)+'-01',to:saved.day};
  const roleQuery=(endpoint,scope,extra={})=>'center/role-'+endpoint+'?'+new URLSearchParams({...scope,...extra});
  const roleView=(u=reviewer,scope={})=>ok(roleQuery('view',{...nativeDashScope,...scope}),u.cookie);
  const roleEvidence=(section,state='',u=reviewer,scope={},extra={})=>ok(roleQuery('evidence',{...nativeDashScope,...scope},{section,status:state,...extra}),u.cookie);
  const sectionState=(view,section,state)=>view.sections.find(x=>x.id===section)?.statuses.find(x=>x.key===state)?.count;
  assert.equal((await ok('center/role-options',author.cookie)).choices.length,0);
  assert(!((await ok('session',author.cookie)).user.workspace_actions.includes('center.read')));
  assert(!((await ok('session',author.cookie)).user.workspace_actions.includes('mentoring.view')));
  assert.equal((await req(roleQuery('view',nativeDashScope),author.cookie)).status,403);
  assert.equal((await req(roleQuery('view',{...nativeDashScope,unit_id:foreign.id}),reviewer.cookie)).status,403);
  assert.equal((await req(roleQuery('view',{...nativeDashScope,grant_id:directorGrant.grant_id}),reviewer.cookie)).status,404);
  assert.equal((await req(roleQuery('evidence',{...nativeDashScope,unit_id:foreign.id},{section:'sop',status:'no_fact'}),reviewer.cookie)).status,403);
  assert.equal(sectionState(await roleView(),'instructors','no_assignment'),1);
  assert.deepEqual((await roleEvidence('instructors','no_assignment')).items.map(x=>x.route),[{type:'person',id:instructor.person.id}]);
  assert((await roleEvidence('sop','no_fact')).items.some(x=>x.route?.type==='operation'&&x.route.id===nativeOperation.id));
  const uxSop=(await roleView()).sections.find(x=>x.id==='sop');
  assert(Array.isArray(uxSop.unit_breakdown));assert.equal(uxSop.unit_breakdown.reduce((n,x)=>n+x.total,0),uxSop.total);
  assert(!uxSop.unit_breakdown.some(x=>x.id===foreign.id));
  for(const u of uxSop.unit_breakdown)for(const state of u.statuses){
   const e=await roleEvidence('sop',state.key,reviewer,{}, {unit_filter:u.id});
   assert.equal(e.total,state.count);assert(e.items.every(x=>x.unit_id===u.id&&x.status===state.key));
  }
  assert.equal((await req(roleQuery('evidence',nativeDashScope,{section:'sop',status:'no_fact',unit_filter:foreign.id}),reviewer.cookie)).status,403);
  console.log('LC9_UX1_AUTHORIZED_UNIT_BREAKDOWN_AND_FILTER_OK');
  const protectedDirectorScope={grant_id:directorGrant.grant_id,unit_id:saved.unit_id};
  const protectedSafetyScope={grant_id:safetyGrant.grant_id,unit_id:saved.unit_id};
  const protectedEngineeringScope={grant_id:engineerGrant.grant_id,unit_id:saved.unit_id};
  const engineeringChoices=(await ok('center/role-options',head.cookie)).choices;
  const engineeringChoice=engineeringChoices.find(x=>x.grant_id===engineerGrant.grant_id);
  const otherHead=engineeringChoices.find(x=>x.profile==='LC81_TWI_UNIT_HEAD');
  assert(engineeringChoice&&otherHead,'Actual combined engineering and department head roles');
  assert.deepEqual(engineeringChoice.units.map(x=>x.id),[saved.unit_id]);
  assert.equal((await roleView(head,protectedEngineeringScope)).choice.grant_id,engineerGrant.grant_id);
  assert.equal((await roleView(head,{grant_id:otherHead.grant_id,unit_id:saved.unit_id})).choice.grant_id,otherHead.grant_id);
  assert.equal((await req(roleQuery('view',{...nativeDashScope,...protectedEngineeringScope,unit_id:foreign.id}),head.cookie)).status,403);
  assert.equal((await req(roleQuery('evidence',{...nativeDashScope,...protectedEngineeringScope},{section:'sop',status:'no_fact',unit_filter:foreign.id}),head.cookie)).status,403);
  console.log('LC9_CHIEF_COMBINED_EXACT_ROLE_SCOPE_OK');
  const safetyChoices=(await ok('center/role-options',safetyLogin.cookie)).choices;
  assert(safetyChoices.some(x=>x.grant_id===safetyGrant.grant_id));
  assert(safetyChoices.some(x=>x.grant_id===manager.approved.grant_id));
  assert(!((await roleView(safetyLogin,protectedSafetyScope)).sections.some(x=>x.id==='training'||x.id==='instructors')));
  assert(!((await roleView(directorLogin,protectedDirectorScope)).sections.some(x=>x.id==='training'||x.id==='instructors')));
  assert.equal((await req(roleQuery('evidence',{...nativeDashScope,...protectedSafetyScope},{section:'training',status:''}),safetyLogin.cookie)).status,404);
  assert.equal(roleWorkStatus({assigned:false,fact:false},saved.day),'no_assignment');
  assert.equal(roleWorkStatus({fact:false,due_on:saved.day},saved.day),'no_fact');
  assert.equal(roleWorkStatus({fact:false,due_on:saved.day},plus(saved.day,1)),'overdue');
  assert.equal(roleWorkStatus({fact:true,closed:true,due_on:saved.day},plus(saved.day,1)),'fact');
  assert.equal(roleWorkStatus({fact:true,closed:false,due_on:saved.day},plus(saved.day,1)),'overdue');
  console.log('LC95_CLEAN4C1_NATIVE_ROLE_SCOPE_NO_ASSIGNMENT_AND_DATE_BOUNDARY_OK');
  const authorCookie=author.cookie;
  const nativeCtx={kind:'sop',command:'create',id:null,revision_id:null,operation_id:nativeOperation.id,origin_id:null,origin_revision:null};
  const nativeSource=await makeSop('Первая инструкция LC9');
  const initialOpen=await ok('library/open',authorCookie,nativeCtx);
  assert.equal(initialOpen.expected_revision,0);
  const nativeAuthorBrowser={login:'ordinary-twi-0',password:instructor.account.issued_password};
  const nativePacket={request_id:randomUUID(),context:nativeCtx,expected_revision:initialOpen.expected_revision,title:'Первая инструкция LC9',code:'LC9-NATIVE-PROTECTED-SOP',observed_at:null,text:nativeSource.text};
  const nativeDraft=nativeBrowser?await nativeBrowser.saveImportedLibraryDraft({...nativeAuthorBrowser,width:1440,packet:nativePacket}):await ok('library/save',authorCookie,nativePacket);
  assert.equal(nativeDraft.state,'draft');
  const nativeRevision=nativeDraft.revision_id;
  assert((await roleEvidence('sop','draft')).items.some(x=>x.route?.id===nativeRevision));
  const directorDraftView=await roleEvidence('sop','',directorLogin,protectedDirectorScope);
  assert(!JSON.stringify(directorDraftView).includes(nativeRevision),'Narrow signatory cannot see hidden draft in dashboard');
  assert(directorDraftView.items.some(x=>x.route?.type==='operation'&&x.route.id===nativeOperation.id));
  const storedSource=await ok('library/open',authorCookie,{...nativeCtx,command:'save',id:nativeDraft.id,revision_id:nativeRevision});
  assert.equal(storedSource.text,nativeSource.text);assert.equal(storedSource.expected_revision,nativeDraft.rev);
  if(nativeBrowser)await nativeBrowser.saveAuthorPassport({...nativeAuthorBrowser,doc:nativeDraft,code:nativePacket.code,day:saved.day,format:'portrait'});
  else await ok('library/passport',authorCookie,{id:nativeDraft.id,revision_id:nativeRevision,expected_revision:nativeDraft.rev,print_format:'portrait',changed_on:saved.day});
  const nativeDetail=u=>ok('sop-approval/detail?id='+nativeRevision,u.cookie);
  const nativeEffective=async u=>(await ok('resources?action=sop.read_effective',u.cookie)).items.some(r=>r.revision_id===nativeRevision||r.id===nativeRevision);
  const before=await nativeDetail(author);
  assert(before.can_submit);assert.deepEqual(before.blockers,[]);
  assert.deepEqual(before.options.director.map(x=>x.account_id),[directorLogin.user.id]);
  assert.deepEqual(before.options.publish.map(x=>x.account_id),[directorLogin.user.id]);
  assert(!Object.values(before.options).flat().some(x=>x.account_id===registrarLogin.user.id||x.account_id===author.user.id));
  assert.equal(await nativeEffective(author),false);
  const routeActors={safety:safetyLogin,engineering:head,twi:reviewer,director:directorLogin,publish:directorLogin};
  const nativeRoute={revision_id:nativeRevision,expected_revision:before.document_rev,mode:'sequential',participants:Object.entries(routeActors).map(([stage,u])=>({stage,account_id:u.user.id,due_on:saved.day})),note:'Первичная публикация на новой установке'};
  const deniedRoute={...nativeRoute,participants:nativeRoute.participants.map(x=>x.stage==='director'?{...x,account_id:registrarLogin.user.id}:x)};
  assert.equal((await req('sop-approval/submit',authorCookie,deniedRoute)).status,403);
  await ok('sop-approval/submit',authorCookie,nativeRoute);
  const decisionFields=async(stage,command='approve')=>{const d=await nativeDetail(author);return {revision_id:nativeRevision,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command,stage,note:'Проверка роли '+stage}};
  const deniedDecision=await decisionFields('director');
  assert.equal((await req('sop-approval/change',directorLogin.cookie,deniedDecision)).status,403);
  for(const u of [author,registrarLogin,admin])assert([403,404].includes((await req('sop-approval/change',u.cookie,deniedDecision)).status));
  for(const stage of ['safety','engineering','twi','director']){
   const d=await nativeDetail(routeActors[stage]);assert.deepEqual(d.can_decide,[stage]);
   const selectedScope={safety:protectedSafetyScope,engineering:protectedEngineeringScope,twi:{},director:protectedDirectorScope}[stage];
   const pendingSop=await roleEvidence('approvals','no_fact',routeActors[stage],selectedScope);
   assert(pendingSop.items.some(x=>x.route?.id===nativeRevision&&x.route.round_id===d.round.id&&x.route.stage===stage),'Exact active approval in '+stage+' role');
   await ok('sop-approval/change',routeActors[stage].cookie,await decisionFields(stage));
   assert.equal(await nativeEffective(author),false);
  }
  const approvedNative=await nativeDetail(reviewer);
  assert.equal(approvedNative.document_state,'approved');
  assert(approvedNative.impact.can_review,'Scoped trainer must be able to review the first publication of an empty native operation');
  assert.deepEqual(approvedNative.impact.scope,[]);
  assert.equal((await req('sop-approval/change',directorLogin.cookie,await decisionFields('publish','publish'))).status,409);
  const firstImpact={revision_id:nativeRevision,round_id:approvedNative.round.id,expected_revision:approvedNative.document_rev,expected_round_revision:approvedNative.round.rev,expected_impact_revision:0,decision:'initial',reason:'Первая редакция без затронутых записей'};
  assert([403,404].includes((await req('sop-approval/impact',registrarLogin.cookie,firstImpact)).status));
  assert.equal((await ok('sop-approval/impact',reviewer.cookie,firstImpact)).affected,0);
  const publication=await decisionFields('publish','publish');
  for(const u of [author,reviewer,registrarLogin,head,safetyLogin,admin])assert([403,404].includes((await req('sop-approval/change',u.cookie,publication)).status));
  await ok('sop-approval/change',directorLogin.cookie,publication);
  const finalNative=await nativeDetail(author);
  assert.equal(finalNative.document_state,'effective');assert.equal(finalNative.round.state,'effective');
  assert.equal(finalNative.round.decisions.filter(x=>x.command==='approve').length,4);
  assert.equal(finalNative.round.decisions.filter(x=>x.command==='publish').length,1);
  assert(finalNative.impact.record.activated_at);assert.equal(await nativeEffective(author),true);
  assert((await roleEvidence('sop','effective')).items.some(x=>x.route?.id===nativeRevision));
  assert((await roleEvidence('sop_activity','fact')).items.some(x=>x.route?.id===nativeRevision&&x.person_id===instructor.person.id));
  assert((await roleEvidence('sop','effective',directorLogin,protectedDirectorScope)).items.some(x=>x.route?.id===nativeRevision));
  assert.equal((await roleEvidence('approvals','',directorLogin,protectedDirectorScope)).total,0);
  console.log('LC95_CLEAN4C1_NATIVE_SOP_STATES_AND_EXACT_APPROVER_SCOPE_OK');
  console.log('LC95_CLEAN4B_NATIVE_HTTP_INSTRUCTOR_SOP_SCOPED_IMPACT_DIRECTOR_PUBLISH_OK');
  // CLEAN-4B2: separate ordinary trainee, explicit direct manager, live
  // instructor and two signatures. No pilot data or domain test writes.
  const traineePerson=await ok('directory/change',head.cookie,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'TWI-LEARN',display_name:'Обучаемый новой установки',unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null},initial:{valid_from:saved.day,mode:'day_5_2',workplace_ids:[work.id],reason:'Штатное назначение на рабочее место'}});
  const traineeProfile=options.roles.find(r=>r.code==='LC81_TWI_TRAINEE');assert(traineeProfile);
  const learnerRequest=await ok('lc9/access-request',head.cookie,{person_id:traineePerson.id,employment_id:traineePerson.employment_id,role_id:traineeProfile.id,expected_policy_revision:traineeProfile.policy_revision,scope:{kind:'self'},valid_to:plus(saved.day,365),reason:'Личный доступ обучаемого'});
  const learnerAccount=await ok('lc9/access-request/change',admin.cookie,{id:learnerRequest.id,expected_revision:learnerRequest.rev,command:'create_account',login:'native-learner',note:'Личный вход'});
  const learnerPending=(await ok('lc9/access-requests?mode=manage',admin.cookie)).items.find(v=>v.id===learnerRequest.id);
  await ok('lc9/access-request/change',admin.cookie,{id:learnerRequest.id,expected_revision:learnerPending.rev,command:'approve',note:'Независимое подтверждение'});
  const learner=await login('native-learner',learnerAccount.issued_password);
  assert.equal(learner.user.lc9_navigation.start,'plan.read');assert(learner.user.lc9_navigation.learner_only);
  assert.deepEqual(learner.user.lc9_navigation.profiles,[{code:'LC81_TWI_TRAINEE',workspace:'learner'}]);
  assert.deepEqual(learner.user.lc9_navigation.menu.filter(x=>x.place==='main').map(x=>x.action),['plan.read','calendar.read','sop.read_effective']);
  // Direct requests are denied, not merely absent from the sidebar.
  const deniedLibraryActions=['sop.constructor','sop.read_history','frv.read','sop.approvals','sop.read_linked_frv'];
  assert(deniedLibraryActions.every(k=>!learner.user.workspace_actions.includes(k)));
  const libraryDenied=async(u,path,body)=>{const response=await req(path,u.cookie,body);assert([403,404].includes(response.status),path+': '+response.status+' '+await response.clone().text())};
  const deniedCreate={request_id:randomUUID(),context:nativeCtx,expected_revision:0,title:'Недопустимый черновик QA',code:'QA-DENIED-AUTHOR',observed_at:null,text:nativeSource.text};
  const deniedRevise={...nativeCtx,command:'revise',id:nativeDraft.id,revision_id:nativeRevision};
  for(const u of [learner,registrarLogin,admin]){
   const session=(await ok('session',u.cookie)).user;
   assert(!session.workspace_actions.includes('sop.constructor'));
   for(const kind of ['sop','frv']){
    const ctx={...nativeCtx,kind};
    await libraryDenied(u,'library/info?kind='+kind);
    await libraryDenied(u,'library/open',{...ctx,operation_id:null});
    await libraryDenied(u,'library/open',ctx);
   }
   await libraryDenied(u,'library/save',deniedCreate);
   await libraryDenied(u,'library/open',deniedRevise);
   await libraryDenied(u,'library/passport',{id:nativeDraft.id,revision_id:nativeRevision,expected_revision:finalNative.document_rev,print_format:'landscape',changed_on:saved.day});
   await libraryDenied(u,'sop-approval/submit',{...nativeRoute,expected_revision:finalNative.document_rev});
   await libraryDenied(u,'resources?action=sop.read_history');
   await libraryDenied(u,'resources?action=frv.read');
   assert.equal((await req('sop-approval/detail?id='+nativeRevision,u.cookie)).status,404);
   const card=await ok('library/current-card?document_id='+nativeDraft.id,u.cookie);
   assert.equal(card.revision.revision_id,nativeRevision);assert(!card.revision.can_revise);assert(!card.can_linked_frv);assert.equal(card.measured.length,0);
  }
  console.log('LC95_CLEAN4D2C2_NATIVE_PUBLIC_READ_NO_UNAUTHORIZED_EDITOR_OR_APPROVAL_OK');
  assert(!learner.user.workspace_actions.includes('center.read'));
  assert(!learner.user.permissions.includes('training.practical'));
  await ok('lc9/personnel-links',head.cookie,{command:'assign_reporting',subject_employment_id:traineePerson.employment_id,manager_employment_id:manager.person.employment_id,kind:'direct',valid_from:saved.day,valid_to:null,note:'Непосредственный руководитель нового обучаемого'});
  const skillOptions=await ok('competency/options?kind=skill',reviewer.cookie);
  const sopChoice=skillOptions.sops.find(r=>r.id===nativeRevision);assert(sopChoice);
  const nativeSkill=(await ok('competency/change',reviewer.cookie,{command:'skill.from_sop',fields:{category_id:skillOptions.categories[0].id,revisions:[{id:sopChoice.id,rev:sopChoice.rev}]}})).items[0];
  const trainOptions=await ok('training/options?operation_id='+nativeOperation.id,reviewer.cookie);
  assert(trainOptions.people.some(x=>x.id===traineePerson.id));assert(trainOptions.mentors.some(x=>x.id===nativeAuthority.id));assert(trainOptions.revisions.some(x=>x.id===nativeRevision));
  const liveConfig={followups:2,segments:[],realShow:null,realTry:null,hazardous:false};
  const liveTraining=await ok('training/create',reviewer.cookie,{operation_id:nativeOperation.id,trainee_id:traineePerson.id,authorization_id:nativeAuthority.id,revision_id:nativeRevision,skill_id:nativeSkill.id,scale_id:trainOptions.scales[0].id,target_level:2,assigned_on:saved.day,due_on:plus(saved.day,30),reason:'Обучение по действующей первой редакции',variant:'classic',method_config:liveConfig,plan_reviewed:true,scenario:'development'});
  const liveDetail=u=>ok('training/detail?id='+liveTraining.id,u.cookie);
  const trainingCommand=async(u,cmd,fields)=>ok('training/change',u.cookie,{id:liveTraining.id,expected_revision:(await liveDetail(u)).rev,command:cmd,fields});
  assert.equal((await req('training/change',head.cookie,{id:liveTraining.id,expected_revision:liveTraining.rev,command:'approve_head',fields:{note:'Преждевременно'}})).status,409);
  await trainingCommand(safetyLogin,'approve_responsible',{note:'Непосредственный руководитель'});
  await trainingCommand(head,'approve_head',{note:'Руководитель подразделения'});
  assert((await liveDetail(author)).approved);
  const noFactDash=await roleView();
  assert.equal(sectionState(noFactDash,'instructors','no_fact'),1);
  assert.equal(sectionState(noFactDash,'training','no_fact'),1);
  assert.equal(sectionState(noFactDash,'practical','no_assignment'),1);
  assert.equal(sectionState(noFactDash,'audit','no_assignment'),1);
  assert((await roleEvidence('training','no_fact')).items.some(x=>x.route.id===liveTraining.id));
  assert((await roleEvidence('practical','no_assignment')).items.some(x=>x.route.id===liveTraining.id));
  assert.equal(sectionState(await roleView(safetyLogin,{grant_id:manager.approved.grant_id,unit_id:saved.unit_id}),'training','no_fact'),1);
  const practicalOptions=await ok('calendar/options?type=practical&source_id='+liveTraining.id,reviewer.cookie);
  assert.deepEqual(practicalOptions.owners.map(x=>x.id),[instructor.person.id]);
  const livePlan=await ok('calendar/create',reviewer.cookie,{type:'practical',source_id:liveTraining.id,source_rev:(await liveDetail(reviewer)).rev,owner_id:instructor.person.id,due_on:saved.day});
  assert.equal(sectionState(await roleView(),'practical','no_fact'),1);
  assert.deepEqual((await roleEvidence('practical','no_fact')).items.map(x=>x.route),[{type:'schedule',id:livePlan.id}]);
  assert.equal((await req('calendar/create',reviewer.cookie,{type:'practical',source_id:liveTraining.id,source_rev:(await liveDetail(reviewer)).rev,owner_id:instructor.person.id,due_on:plus(saved.day,1)})).status,409);
  const planDetail=u=>ok('calendar/detail?id='+livePlan.id,u.cookie);
  const movePractical={id:livePlan.id,expected_revision:livePlan.rev,command:'reschedule',fields:{due_on:plus(saved.day,2),reason:'Учебный перенос практической оценки'}};
  assert.equal((await req('calendar/change',learner.cookie,movePractical)).status,403);
  assert((await planDetail(reviewer)).cap.reschedule);
  const movedPractical=await ok('calendar/change',reviewer.cookie,movePractical);
  assert.equal(movedPractical.id,livePlan.id);
  assert.equal((await planDetail(author)).date,movePractical.fields.due_on);
  assert.equal((await req('calendar/change',reviewer.cookie,movePractical)).status,409);
  for(const mode of ['plan','calendar']){
   const forDay=async day=>(await ok('calendar/view?mode='+mode+'&from='+day+'&to='+day,author.cookie)).items.filter(x=>x.key==='schedule:'+livePlan.id);
   assert.equal((await forDay(saved.day)).length,0);
   assert.equal((await forDay(movePractical.fields.due_on)).length,1);
  }
  const backPractical=await ok('calendar/change',reviewer.cookie,{...movePractical,expected_revision:movedPractical.rev,fields:{due_on:saved.day,reason:'Восстановление исходной даты проверки'}});
  const movedDetail=await planDetail(reviewer);assert.equal(movedDetail.rev,backPractical.rev);assert.equal(movedDetail.moves.length,2);
  assert.equal(movedDetail.moves[0].from,saved.day);assert.equal(movedDetail.moves[1].to,saved.day);
  console.log('LC95_CLEAN6L_PRACTICAL_MOVE_SAME_ID_LIVE_CALENDAR_CAS_OK');
  const ownPractical=()=>ok('quality/planned-practical?id='+livePlan.id,author.cookie);
  const instructorSession=(await ok('session',author.cookie)).user;
  assert.equal(instructorSession.lc9_navigation.start,'plan.read');assert(!instructorSession.lc9_navigation.learner_only);
  const reviewerSession=(await ok('session',reviewer.cookie)).user;
  assert.equal(reviewerSession.lc9_navigation.start,'center.read');
  const mainActions=u=>u.lc9_navigation.menu.filter(x=>x.place==='main').map(x=>x.action);
  assert.deepEqual(mainActions(instructorSession).slice(0,4),['plan.read','calendar.read','person.read_basic','sop.read_effective']);
  assert(!mainActions(instructorSession).includes('instruction.view'));assert(instructorSession.workspace_actions.includes('instruction.view'));assert(!mainActions(instructorSession).includes('center.read'));
  assert.deepEqual(mainActions(reviewerSession).slice(0,4),['center.read','plan.read','calendar.read','mentoring.view']);
  const adminSession=(await ok('session',admin.cookie)).user;
  assert.deepEqual(mainActions(adminSession).slice(0,5),['lc9.admin.overview','lc9.admin.accounts','lc9.access.manage','lc9.admin.integrations','lc9.admin.journal']);
  assert(!mainActions(adminSession).includes('sop.constructor'));
  console.log('LC95_CLEAN4D2C1_NATIVE_ROLE_MAIN_MENU_ORDER_OK');
  const ownBefore=(await ok('person/card?id='+traineePerson.id,learner.cookie)).own_competences.find(x=>x.training?.some(t=>t.id===liveTraining.id));
  assert(ownBefore);assert.equal(ownBefore.actual,null);assert.equal(ownBefore.target,2);assert.equal(ownBefore.target_source,'Цель назначения обучения');assert.equal(ownBefore.admission,'Нет решения');assert.equal(ownBefore.training[0].id,liveTraining.id);
  if(nativeBrowser)await nativeBrowser.inspectNavigation([{login:'native-learner',password:learnerAccount.issued_password,learner:true,day:saved.day,revisionId:nativeRevision},{login:'ordinary-twi-0',password:instructor.account.issued_password,learner:false,day:saved.day,revisionId:nativeRevision}]);
  console.log('LC95_CLEAN4D2A_NATIVE_PERSONAL_START_EXACT_ROLE_CROSSWALK_OK');
  {
   const menuCatalog=await ok('lc9/native-menu',admin.cookie);assert.equal(menuCatalog.roles.length,24);
   for(const u of [head,learner,reviewer])assert.equal((await req('lc9/native-menu',u.cookie)).status,403);
   const learnerCode='LC81_TWI_TRAINEE',learnerMenu=menuCatalog.roles.find(x=>x.code===learnerCode),adminMenu=menuCatalog.roles.find(x=>x.code==='LC81_TWI_ACCESS_ADMIN');
   assert.equal(learnerMenu.version,0);assert.deepEqual(learnerMenu.items.map(x=>x.action),['plan.read','calendar.read','sop.read_effective']);
   const menuPacket=(code,expected_version,items,restore_version=null)=>({code,expected_version,items,restore_version,note:'Проверка публикации штатного меню',confirmed:true});
   assert.equal((await req('lc9/native-menu',learner.cookie,menuPacket(learnerCode,0,learnerMenu.items))).status,403);
   assert.equal((await req('lc9/native-menu',admin.cookie,menuPacket(learnerCode,0,[...learnerMenu.items,{action:'sop.constructor',group:'Рабочие разделы',place:'main'}]))).status,422);
   assert.equal((await req('lc9/native-menu',admin.cookie,menuPacket(adminMenu.code,0,adminMenu.items.map(x=>x.action==='lc9.access.manage'?{...x,place:'hidden'}:x)))).status,422);
   const menuBefore=(await ok('session',learner.cookie)).user;
   const changedMenu=[learnerMenu.items[1],learnerMenu.items[0],{...learnerMenu.items[2],place:'more'}];
   const published=await ok('lc9/native-menu',admin.cookie,menuPacket(learnerCode,0,changedMenu));assert.equal(published.version,1);
   assert.equal((await req('lc9/native-menu',admin.cookie,menuPacket(learnerCode,0,learnerMenu.items))).status,409);
   const menuAfter=(await ok('session',learner.cookie)).user;
   assert.deepEqual(menuAfter.permissions,menuBefore.permissions);assert.deepEqual(menuAfter.workspace_actions,menuBefore.workspace_actions);assert.notEqual(menuAfter.access_stamp,menuBefore.access_stamp);
   assert.deepEqual(mainActions(menuAfter),['calendar.read','plan.read']);assert.equal(menuAfter.lc9_navigation.menu.find(x=>x.action==='sop.read_effective').place,'more');
   const inspected=await ok('admin/lc9-effective-access?person_id='+traineePerson.id,admin.cookie);assert.deepEqual(inspected.navigation,menuAfter.lc9_navigation);
   assert.equal((await req('admin/lc9-effective-access?person_id='+traineePerson.id,learner.cookie)).status,403);
   if(nativeBrowser)await nativeBrowser.inspectNativeMenu({adminLogin:'first-admin',adminPassword:firstSecrets['first-admin'],learnerLogin:'native-learner',learnerPassword:learnerAccount.issued_password,personId:traineePerson.id,code:learnerCode});
   const afterBrowserMenu=(await ok('lc9/native-menu',admin.cookie)).roles.find(x=>x.code===learnerCode);
   assert.equal(afterBrowserMenu.version,nativeBrowser?5:1);assert.deepEqual(afterBrowserMenu.items,changedMenu);
   const restoredMenu=await ok('lc9/native-menu',admin.cookie,menuPacket(learnerCode,afterBrowserMenu.version,null,0));assert.equal(restoredMenu.version,afterBrowserMenu.version+1);assert.equal(restoredMenu.restored_from,0);assert.deepEqual(restoredMenu.items,learnerMenu.items);
   assert.deepEqual((await ok('session',learner.cookie)).user.lc9_navigation.menu,menuBefore.lc9_navigation.menu);
   assert((await ok('lc9/admin-journal',admin.cookie)).some(x=>x.action==='menu.publish'&&x.after?.version===restoredMenu.version));
   // Two actual HTTP writers race the SAME menu version. Both changes
   // are valid; precisely one wins, the other must receive CAS 409.
   const alternatives=[changedMenu,[...learnerMenu.items].reverse()];
   const competing=await Promise.all(alternatives.map(items=>req('lc9/native-menu',admin.cookie,menuPacket(learnerCode,restoredMenu.version,items))));
   assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
   const winner=await competing.find(r=>r.status===200).json();assert.equal(winner.version,restoredMenu.version+1);
   const persisted=(await ok('lc9/native-menu',admin.cookie)).roles.find(x=>x.code===learnerCode);assert.equal(persisted.version,winner.version);assert.deepEqual(persisted.items,winner.items);
   const reset=await ok('lc9/native-menu',admin.cookie,menuPacket(learnerCode,winner.version,null,0));assert.equal(reset.version,winner.version+1);assert.deepEqual(reset.items,learnerMenu.items);
   const afterRace=(await ok('session',learner.cookie)).user;assert.deepEqual(afterRace.permissions,menuBefore.permissions);assert.deepEqual(afterRace.workspace_actions,menuBefore.workspace_actions);assert.deepEqual(afterRace.lc9_navigation.menu,menuBefore.lc9_navigation.menu);
   console.log('LC95_CLEAN6_NATIVE_MENU_CONCURRENT_CAS_RESTORE_OK');
   console.log('LC95_CLEAN4D2E_NATIVE_VERSIONED_MENU_PUBLISH_RESTORE_NO_GRANT_CHANGE_OK');
  }
  assert(instructorSession.workspace_actions.includes('plan.read'),'Native assigned instructor must have a personal plan workspace');
  assert(instructorSession.workspace_actions.includes('calendar.read'),'Native assigned instructor must have a calendar workspace');
  const liveAgenda=async(mode,u=author)=>(await ok('calendar/view?mode='+mode+'&from='+saved.day+'&to='+plus(saved.day,7),u.cookie)).items.filter(x=>x.route?.type==='schedule'&&x.route.id===livePlan.id);
  for(const mode of ['plan','calendar']){
   const entries=await liveAgenda(mode);assert.equal(entries.length,1,'Exact assessment in '+mode);assert.equal(entries[0].key,'schedule:'+livePlan.id);assert(entries[0].pending);
   assert(entries[0].title.includes((await liveDetail(author)).trainee),'Exact trainee label in '+mode);
   assert.equal((await liveAgenda(mode,learner)).length,0,'The learner does not own the instructor assessment in '+mode);
  }
  assert.equal((await req('calendar/detail?id='+livePlan.id,learner.cookie)).status,404);
  assert((await planDetail(author)).cap.conduct_practical);
  console.log('LC95_CLEAN4B2_NATIVE_ASSIGNED_INSTRUCTOR_PLAN_CALENDAR_SCOPE_OK');
  for(const u of [learner,reviewer,registrarLogin])assert.equal((await req('quality/planned-practical?id='+livePlan.id,u.cookie)).status,403);
  const earlyPractical=await ownPractical();assert(!earlyPractical.ready);assert.equal(earlyPractical.method.criteria.length,11);
  const practicalPayload=o=>({request_id:randomUUID(),schedule_id:o.plan.id,expected_revision:o.plan.rev,assignment_rev:o.assignment.rev,practical:{assessed_on:saved.day,method_id:o.method.id,responses:o.method.criteria.map((q,i)=>({criterion_id:q.id,value:1,note:i===0?'Фактическое наблюдение по первому критерию':''})),conclusion:'basic',feedback:'Фактические навыки подтверждены'}});
  assert.equal((await req('quality/planned-practical/submit',author.cookie,practicalPayload(earlyPractical))).status,422);
  assert.equal((await planDetail(author)).state,'planned');
  const liveStages=ji2Stages('classic',liveConfig);
  const stageFields=x=>({stage_code:x.code,held_at:saved.day+'T01:00',duration_minutes:10,result:'completed',notes:'Фактическое наблюдение '+x.label,witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:x.phase==='practice'?'independent':x.phase==='support'?'assigned':x.phase==='followup'?'conforms':'ready',step_position:null,next_action:'',summary:null}});
  const liveStage=async x=>trainingCommand(author,'stage',stageFields(x));
  // Reopen the exact historical notification ID, not an arbitrary newest
  // audit in a list. Pagination is intentional: unrelated events stay intact.
  const auditNotice=async(u,predicate)=>{
   let cursor=null;for(let page=0;page<20;page++){
    const feed=await ok('notifications?limit=50'+(cursor?'&cursor='+encodeURIComponent(cursor):''),u.cookie);
    const n=feed.items.find(predicate);if(n)return n;
    if(!feed.next_cursor)break;cursor=feed.next_cursor;
   }
   assert.fail('Exact audit notification not found');
  };
  const auditNoticeFor=(planId,lessonId,u=reviewer)=>auditNotice(u,n=>n.kind==='schedule_assigned'&&n.route?.id===planId&&n.audit_notice?.lesson_id===lessonId);
  const checkAuditNotice=async(n,expected,lesson,route,pending,tag)=>{
   const current=await auditNotice(reviewer,x=>x.id===n.id);
   assert.equal(current.state,expected);assert.equal(current.pending,pending);
   assert.equal(current.audit_notice.lesson_id,lesson.id);assert.equal(current.audit_notice.lesson,lesson.label);
   assert.deepEqual(current.route,route);assert.deepEqual((await ok('notifications/resolve?id='+n.id,reviewer.cookie)).route,route);
   if(nativeBrowser)await nativeBrowser.inspectAuditNotice({login:'ordinary-twi-1',password:trainer.account.issued_password,notice:current,lesson,tag});
   return current;
  };
  const {firstLesson:auditFirstLesson,secondLessonId:auditSecondLessonId}=await (async()=>{
  const optionsL1=()=>ok('calendar/options?type=audit&source_id='+liveTraining.id,reviewer.cookie);
  const moveLesson=(scheduled_on,scheduled_time)=>trainingCommand(reviewer,'schedule_lesson',{scheduled_on,scheduled_time,reason:'QA: точная привязка занятия'});
  const planL1=async(lesson_id,due_on)=>ok('calendar/create',reviewer.cookie,{type:'audit',source_id:liveTraining.id,source_rev:(await liveDetail(reviewer)).rev,owner_id:trainer.person.id,due_on,lesson_id});
  const readL1=p=>ok('quality/planned-audit?id='+p.id,reviewer.cookie);
  const cancelL1=async p=>{const d=await ok('calendar/detail?id='+p.id,reviewer.cookie);return ok('calendar/change',reviewer.cookie,{id:p.id,expected_revision:d.rev,command:'cancel',fields:{}})};
  await moveLesson(plus(saved.day,1),'09:00');
  const futureLesson=(await optionsL1()).lessons.find(x=>x.state==='planned');assert(futureLesson);
  const futureAudit=await planL1(futureLesson.id,plus(saved.day,6));
  const futureView=await readL1(futureAudit);assert.equal(futureView.lesson.id,futureLesson.id);assert.equal(futureView.lesson.state,'planned');assert.equal(futureView.assignment,null);
  const futureNotice=await auditNoticeFor(futureAudit.id,futureLesson.id);
  await checkAuditNotice(futureNotice,'Ожидает занятия',futureView.lesson,{type:'schedule',id:futureAudit.id},false,'waiting');
  const futureQueue=await roleEvidence('trainer_audit_queue','soon'),futureRow=futureQueue.items.find(x=>x.key===futureAudit.id);
  assert(futureRow);assert.equal(futureRow.lesson.id,futureLesson.id);assert.equal(futureRow.can_conduct,false);
  if(nativeBrowser)await nativeBrowser.inspectTrainerAuditQueue({login:'ordinary-twi-1',password:trainer.account.issued_password,grantId:trainerDash.grant_id,mode:'soon',planId:futureAudit.id,lessonId:futureLesson.id,sessionId:null,blocked:true});

  await moveLesson(plus(saved.day,2),'10:00');
  const transferred=await readL1(futureAudit);assert.equal(transferred.lesson.id,futureLesson.id);assert.equal(transferred.lesson.planned_on,plus(saved.day,2));assert.equal(transferred.lesson.planned_time,'10:00');assert.equal(transferred.assignment,null);
  await checkAuditNotice(futureNotice,'Занятие перенесено',transferred.lesson,{type:'schedule',id:futureAudit.id},false,'lesson-moved');
  await moveLesson(null,null);
  const cancelledLesson=await readL1(futureAudit);assert.equal(cancelledLesson.lesson.id,futureLesson.id);assert.equal(cancelledLesson.lesson.state,'cancelled');assert.equal(cancelledLesson.assignment,null);
  await checkAuditNotice(futureNotice,'Занятие отменено',cancelledLesson.lesson,{type:'schedule',id:futureAudit.id},false,'lesson-cancelled');
  await moveLesson(saved.day,'11:00');
  const nextLesson=(await optionsL1()).lessons.find(x=>x.state==='planned');assert(nextLesson&&nextLesson.id!==futureLesson.id);
  const firstLessonPlan=await planL1(nextLesson.id,plus(saved.day,8));
  const introStages=liveStages.filter(x=>x.phase!=='followup');assert(introStages.length>3);
  const recordLesson=async stages=>ok('training/protocol',author.cookie,{id:liveTraining.id,expected_revision:(await liveDetail(author)).rev,facts:stages.map(stageFields)});
  const firstProtocol=await recordLesson(introStages.slice(0,2));assert.deepEqual(firstProtocol.lesson_ids,[nextLesson.id]);
  const firstLesson=(await readL1(firstLessonPlan)).lesson;assert.equal(firstLesson.id,nextLesson.id);assert.equal(firstLesson.state,'held');assert.equal(firstLesson.fact_count,2);assert(firstLesson.session_id);
  const secondProtocol=await recordLesson(introStages.slice(2));assert.equal(secondProtocol.lesson_ids.length,1);
  const secondLessonId=secondProtocol.lesson_ids[0];assert.notEqual(secondLessonId,firstLesson.id);
  const bothLessons=(await optionsL1()).lessons.filter(x=>x.state==='held');assert.equal(bothLessons.length,2);
  assert(bothLessons.every(x=>x.held_at.slice(0,10)===saved.day));
  assert.equal((await readL1(futureAudit)).lesson.state,'cancelled');assert.equal((await readL1(futureAudit)).assignment,null);
  await cancelL1(futureAudit);await cancelL1(firstLessonPlan);
  console.log('LC9_L1_FUTURE_LESSON_MOVE_CANCEL_EXACT_FACT_AND_TWO_PROTOCOLS_OK');
   return {firstLesson,secondLessonId};
  })();
  const readyPractical=await ownPractical();assert(readyPractical.ready);
  const practicalPacket=practicalPayload(readyPractical);
  const priorTraining=await liveDetail(author);assert.equal(priorTraining.practical,null);assert.equal(priorTraining.qualification,null);
  for(const u of [author,reviewer])assert.equal((await req('training/change',u.cookie,{id:liveTraining.id,expected_revision:priorTraining.rev,command:'practical',fields:practicalPacket.practical})).status,403);
  // Moving the same schedule twice advances its revision. Check the CAS
  // conflict and the protected command denial independently, so a stale
  // version cannot accidentally stand in for the authorization test.
  const currentPracticalPlan=await planDetail(reviewer);
  assert.equal(currentPracticalPlan.rev,readyPractical.plan.rev);
  assert.equal(currentPracticalPlan.rev,livePlan.rev+2);
  const directCompletion={id:livePlan.id,expected_revision:currentPracticalPlan.rev,command:'complete',fields:{fact_id:randomUUID()}};
  assert.equal((await req('calendar/change',reviewer.cookie,{...directCompletion,expected_revision:livePlan.rev})).status,409);
  assert.equal((await req('calendar/change',reviewer.cookie,directCompletion)).status,403);
  const unchangedPracticalPlan=await planDetail(reviewer);
  assert.equal(unchangedPracticalPlan.rev,currentPracticalPlan.rev);assert.equal(unchangedPracticalPlan.state,'planned');assert.equal(unchangedPracticalPlan.fact,null);
  console.log('LC95_CLEAN6L_PRACTICAL_STALE_CAS_AND_DIRECT_COMPLETE_DENIAL_OK');
  for(const u of [reviewer,registrarLogin,learner])assert.equal((await req('quality/planned-practical/submit',u.cookie,practicalPacket)).status,403);
  assert.equal((await req('quality/planned-practical/submit',author.cookie,{...practicalPacket,practical:{...practicalPacket.practical,responses:practicalPacket.practical.responses.slice(1)}})).status,422);
  assert.equal((await planDetail(author)).state,'planned');assert.equal((await liveDetail(author)).rev,priorTraining.rev);
  const browserPractice=nativeBrowser?await nativeBrowser.submit({kind:'practical',login:instructor.account.login||'ordinary-twi-0',password:instructor.account.issued_password,id:livePlan.id,day:saved.day,packet:practicalPacket}):null;
  const acceptedPractice=browserPractice?.packet||practicalPacket;
  const recordedPractical=browserPractice?.result||await ok('quality/planned-practical/submit',author.cookie,acceptedPractice);
  assert.equal(recordedPractical.state,'done');assert.equal(recordedPractical.id,livePlan.id);
  const practicalReplay=await ok('quality/planned-practical/submit',author.cookie,acceptedPractice);assert(practicalReplay.duplicate);assert.equal(practicalReplay.practical_id,recordedPractical.practical_id);
  assert.equal((await req('quality/planned-practical/submit',author.cookie,{...acceptedPractice,practical:{...acceptedPractice.practical,feedback:'Изменённый повтор'}})).status,409);
  assert.equal((await planDetail(author)).fact.id,recordedPractical.practical_id);
  const registeredPractice=await ok('assessment/detail?id='+recordedPractical.practical_id,reviewer.cookie);
  assert.equal(registeredPractice.kind,'practical');assert.equal(registeredPractice.items.length,0);
  assert.equal(registeredPractice.practical.method_id,acceptedPractice.practical.method_id);
  assert.equal(registeredPractice.practical.questions.length,11);
  assert.deepEqual(registeredPractice.practical.questions.map(({criterion_id,value,note})=>({criterion_id,value,note})),acceptedPractice.practical.responses);
  assert.deepEqual(registeredPractice.practical.stats,{rated:11,yes:11,total:11,fraction:1});
  assert.equal(registeredPractice.conclusion,acceptedPractice.practical.conclusion);
  assert.equal(registeredPractice.feedback,acceptedPractice.practical.feedback);
  assert.equal((await req('assessment/detail?id='+recordedPractical.practical_id,registrarLogin.cookie)).status,404);
  console.log('LC95_RELEASE1B_PRACTICAL_PERSISTED_CHECKLIST_EXACT_METHOD_SCOPE_OK');
  for(const mode of ['plan','calendar']){const entries=await liveAgenda(mode);assert.equal(entries.length,1,'Completed assessment in '+mode);assert.equal(entries[0].state,'done');assert(!entries[0].pending)}
  const afterPractical=await liveDetail(learner);
  assert.equal(afterPractical.practical.id,recordedPractical.practical_id);assert.equal(afterPractical.qualification,null);assert.equal(afterPractical.admission,priorTraining.admission);
  assert.equal((await req('training/change',author.cookie,{id:liveTraining.id,expected_revision:afterPractical.rev,command:'qualify',fields:{assessed_on:saved.day,practical_id:recordedPractical.practical_id,observation_state:'rated',level:2,valid_until:null,evidence:'Не разрешено',feedback:'Не разрешено'}})).status,403);
  await trainingCommand(reviewer,'qualify',{assessed_on:saved.day,practical_id:recordedPractical.practical_id,observation_state:'rated',level:2,valid_until:null,evidence:'Отдельное подтверждение уровня',feedback:'Уровень подтверждён внутренним тренером'});
  assert.equal((await liveDetail(learner)).qualification.level,2);assert.equal((await liveDetail(learner)).admission,priorTraining.admission);
  for(const kind of ['safety','theory'])await trainingCommand(safetyLogin,'verify',{kind,evaluated_on:saved.day,result:'pass',evidence:'Отдельная проверка '+kind,feedback:'Проверено'});
  await trainingCommand(safetyLogin,'admit',{decided_on:saved.day,valid_until:null,decision:'granted',evidence:'Отдельное решение руководителя',feedback:'Допуск подтверждён'});
  for(const x of liveStages.filter(x=>x.phase==='followup'))await liveStage(x);
  const livePendingFacts=(await liveDetail(learner)).participation.pending;
  assert.equal(livePendingFacts.length,liveStages.length);
  await trainingCommand(learner,'confirm_participation',{fact_ids:livePendingFacts,note:'Подтверждаю собственное участие'});
  const completedNative=await liveDetail(learner);assert(completedNative.complete);assert.equal(completedNative.state,'completed');assert.equal(completedNative.participation.pending.length,0);
  assert.notEqual(completedNative.admission,priorTraining.admission);
  const ownAfter=(await ok('person/card?id='+traineePerson.id,learner.cookie)).own_competences.find(x=>x.skill===ownBefore.skill);
  assert(ownAfter);assert.equal(ownAfter.actual,2);assert.equal(ownAfter.target,2);assert(ownAfter.assessment_id);assert.equal(ownAfter.admission,completedNative.admission);assert.equal(ownAfter.training.length,0);
  assert.equal((await ok('person/card?id='+traineePerson.id,reviewer.cookie)).own_competences,null);
  console.log('LC95_CLEAN6F_NATIVE_PERSONAL_COMPETENCE_FACT_TARGET_TRAINING_ADMISSION_OK');
  console.log('LC95_CLEAN4B2_NATIVE_TWI_ASSIGNED_PRACTICAL_ATOMIC_SEPARATE_QUALIFICATION_ADMISSION_OK');
  // CLEAN-4B3: the SAME fresh checkpoint, working identities and real
  // instruction facts. All writes below are protected HTTP or actual browser
  // actions. No import, direct event writer or fabricated annual history.
  const auditOwner=reviewer;
  const nativeAuditOptions=await ok('calendar/options?type=audit&source_id='+liveTraining.id,auditOwner.cookie);
  assert(nativeAuditOptions.owners.some(x=>x.id===trainer.person.id));
  assert(!nativeAuditOptions.owners.some(x=>x.id===instructor.person.id||x.id===traineePerson.id));
  assert(nativeAuditOptions.lessons.some(x=>x.id===auditSecondLessonId&&x.state==='held'));
  const liveAuditPlan=await ok('calendar/create',auditOwner.cookie,{type:'audit',source_id:liveTraining.id,source_rev:(await liveDetail(auditOwner)).rev,owner_id:trainer.person.id,due_on:saved.day,lesson_id:auditSecondLessonId});
  const auditPlanDetail=u=>ok('calendar/detail?id='+liveAuditPlan.id,u.cookie);
  const openAudit=()=>ok('quality/planned-audit?id='+liveAuditPlan.id,auditOwner.cookie);
  const auditAgenda=async mode=>(await ok('calendar/view?mode='+mode+'&from='+saved.day+'&to='+plus(saved.day,7),auditOwner.cookie)).items.filter(x=>x.key==='schedule:'+liveAuditPlan.id);
  for(const mode of ['plan','calendar']){
   const entries=await auditAgenda(mode);assert.equal(entries.length,1,mode+' L1');
   assert.deepEqual(entries[0].route,{type:'schedule',id:liveAuditPlan.id});assert(entries[0].pending);
   assert.equal(entries[0].type,'Аудит первого уровня');
  }
  for(const u of [author,learner,registrarLogin])assert.equal((await req('quality/planned-audit?id='+liveAuditPlan.id,u.cookie)).status,403);
  const auditOpen=await openAudit();assert.equal(auditOpen.plan.id,liveAuditPlan.id);assert.equal(auditOpen.assignment.id,liveTraining.id);assert.equal(auditOpen.method.criteria.length,20);
  assert.equal(auditOpen.assignment.rev,completedNative.rev);
  assert(!Object.hasOwn(auditOpen.assignment,'sessions'));assert.equal(auditOpen.lesson.id,auditSecondLessonId);assert.equal(auditOpen.lesson.state,'held');assert.equal(auditOpen.lesson.instructor,completedNative.mentor);assert.equal(auditOpen.lesson.sop.revision_id,nativeRevision);
  const observedSession={id:auditOpen.lesson.session_id,held_at:auditOpen.lesson.held_at};assert.notEqual(observedSession.id,auditFirstLesson.session_id);
  assert.equal(auditOpen.lesson.label,'Занятие TWI №'+auditOpen.lesson.number+' · '+saved.day.split('-').reverse().join('.')+' · Проведено');
  assert.equal(auditOpen.lesson.instructor,'Иван Петрович Соколов');assert(auditOpen.lesson.operation);
  const activeAuditNotice=await auditNoticeFor(liveAuditPlan.id,auditSecondLessonId,auditOwner);
  assert(!activeAuditNotice.read_at);assert.equal(activeAuditNotice.due_on,saved.day);
  await checkAuditNotice(activeAuditNotice,'Назначено',auditOpen.lesson,{type:'schedule',id:liveAuditPlan.id},true,'open');
  // Reading is not completion; the same planned audit is still actionable.
  await ok('notifications/read',auditOwner.cookie,{id:activeAuditNotice.id});
  const readAuditNotice=await auditNotice(auditOwner,n=>n.id===activeAuditNotice.id);
  assert(readAuditNotice.read_at);assert(readAuditNotice.pending);
  assert.equal((await auditPlanDetail(auditOwner)).state,'planned');
  // Native LC9 observation requires all twenty binary marks, without asking
  // the instructor questions. Retain the note from an existing draft; do
  // not simulate editing a hidden legacy field in the new browser form.
  assert.equal(auditOpen.lc9,true);
  const auditAnswers=auditOpen.method.criteria.map((q,i)=>({criterion_id:q.id,value:i===0?0:1,note:i===0?'Уточнить ключевой момент':''}));
  const auditDraft={schedule_id:liveAuditPlan.id,expected_revision:auditOpen.plan.rev,workplace_id:null,expected_draft_revision:auditOpen.draft_revision,audit:{assignment_id:liveTraining.id,assignment_rev:auditOpen.assignment.rev,method_id:auditOpen.method.id,session_id:observedSession.id,observed_on:saved.day,responses:auditAnswers.map((x,i)=>i===0?x:{...x,value:null,note:''}),feedback:'Наблюдение по факту TWI'}};
  const savedAuditDraft=await ok('quality/planned-audit/draft',auditOwner.cookie,auditDraft);
  assert.equal(savedAuditDraft.state,'draft');
  const reopenedAudit=await openAudit();assert.deepEqual(reopenedAudit.draft.audit,auditDraft.audit);assert.equal(reopenedAudit.draft_revision,savedAuditDraft.rev);
  assert.equal((await auditPlanDetail(auditOwner)).state,'planned');
  const incompleteAudit={...auditDraft,expected_draft_revision:savedAuditDraft.rev,request_id:randomUUID()};
  assert.equal((await req('quality/planned-audit/submit',auditOwner.cookie,incompleteAudit)).status,422);
  assert.equal((await auditPlanDetail(auditOwner)).state,'planned');
  const finalAuditPacket={...incompleteAudit,request_id:randomUUID(),audit:{...auditDraft.audit,responses:auditAnswers}};
  const auditLessonSubstitution={...finalAuditPacket,request_id:randomUUID(),audit:{...finalAuditPacket.audit,session_id:auditFirstLesson.session_id}};
  const {request_id:ignoredSubstitution,...substitutionDraft}=auditLessonSubstitution;
  assert.equal((await req('quality/planned-audit/draft',auditOwner.cookie,substitutionDraft)).status,409);
  assert.equal((await req('quality/planned-audit/submit',auditOwner.cookie,auditLessonSubstitution)).status,409);
  assert.equal((await openAudit()).lesson.id,auditSecondLessonId);assert.deepEqual((await openAudit()).draft.audit,auditDraft.audit);
  console.log('LC9_L1_SAME_DAY_OTHER_LESSON_REJECTED_DRAFT_AND_SUBMIT');
  // Explicit negative controls: old exception answers are not legal new
  // LC9 observations. Neither an invalid draft nor submission may mutate
  // the existing plan or accepted partial draft.
  for(const value of ['not_observed','not_applicable']){
   const responses=auditAnswers.map((r,i)=>i===1?{...r,value,note:'Историческое исключение'}:r);
   const invalid={...finalAuditPacket,request_id:randomUUID(),audit:{...finalAuditPacket.audit,responses}};
   const {request_id,...invalidDraft}=invalid;
   assert.equal((await req('quality/planned-audit/draft',auditOwner.cookie,invalidDraft)).status,422);
   assert.equal((await req('quality/planned-audit/submit',auditOwner.cookie,invalid)).status,422);
  }
  const retained=await openAudit();assert.equal(retained.draft_revision,savedAuditDraft.rev);assert.deepEqual(retained.draft.audit,auditDraft.audit);
  assert.equal((await auditPlanDetail(auditOwner)).state,'planned');
  console.log('LC9_NATIVE_L1_BINARY_MARKS_AND_LEGACY_EXCEPTION_DENIAL_OK');
  for(const u of [author,registrarLogin,learner])assert.equal((await req('quality/planned-audit/submit',u.cookie,finalAuditPacket)).status,403);
  const browserAudit=nativeBrowser?await nativeBrowser.submit({kind:'audit',login:trainer.account.login||'ordinary-twi-1',password:trainer.account.issued_password,id:liveAuditPlan.id,day:saved.day,packet:finalAuditPacket,workplaceId:work.id,lesson:retained.lesson,draft:retained.draft,instructorLogin:instructor.account.login||'ordinary-twi-0',instructorPassword:instructor.account.issued_password}):null;
  const acceptedAuditPacket=browserAudit?.packet||finalAuditPacket;
  const recordedAudit=browserAudit?.result||await ok('quality/planned-audit/submit',auditOwner.cookie,acceptedAuditPacket);
  assert.equal(recordedAudit.state,'done');assert.equal(recordedAudit.id,liveAuditPlan.id);
  const auditReplay=await ok('quality/planned-audit/submit',auditOwner.cookie,acceptedAuditPacket);
  assert(auditReplay.duplicate);assert.equal(auditReplay.audit_id,recordedAudit.audit_id);
  assert.equal((await req('quality/planned-audit/submit',auditOwner.cookie,{...acceptedAuditPacket,audit:{...acceptedAuditPacket.audit,feedback:'Подмена принятого результата'}})).status,409);
  assert.equal((await auditPlanDetail(auditOwner)).fact.id,recordedAudit.audit_id);
  assert.equal((await auditPlanDetail(auditOwner)).lesson.id,auditSecondLessonId);
  const registeredLesson=await ok('quality/detail?kind=audit&id='+recordedAudit.audit_id,auditOwner.cookie);assert.equal(registeredLesson.lesson.id,auditSecondLessonId);assert.equal(registeredLesson.lesson.session_id,observedSession.id);assert.equal(registeredLesson.lesson.sop.revision_id,nativeRevision);
  await checkAuditNotice(activeAuditNotice,'Выполнено',registeredLesson.lesson,{type:'audit',id:recordedAudit.audit_id},false,'done');
  assert((await auditNotice(auditOwner,n=>n.id===activeAuditNotice.id)).read_at);
  assert.equal((await req('notifications/resolve?id='+activeAuditNotice.id,author.cookie)).status,404);
  assert.equal((await req('quality/detail?kind=audit&id='+recordedAudit.audit_id,author.cookie)).status,404);
  for(const mode of ['plan','calendar']){const entries=await auditAgenda(mode);assert.equal(entries.length,1);assert.equal(entries[0].state,'done');assert(!entries[0].pending)}
  const audited=await ok('quality/detail?kind=audit&id='+recordedAudit.audit_id,auditOwner.cookie);
  assert.equal(audited.method_label,'Аудит первого уровня');
  assert.equal(audited.questions.length,20);assert.equal(audited.stats.expected,20);assert.equal(audited.stats.recorded,20);assert.equal(audited.stats.observed,20);assert.equal(audited.stats.yes,19);assert.equal(audited.stats.no,1);assert.equal(audited.stats.not_observed,0);assert.equal(audited.stats.not_applicable,0);
  assert.equal(audited.stats.pct,95);assert.equal(audited.summary,acceptedAuditPacket.audit.feedback);
  assert.equal(audited.questions[0].note,auditAnswers[0].note);
  assert(audited.questions[0].recommendation.trim());
  assert(audited.questions.slice(1).every(q=>q.recommendation===''));
  const annualPath='quality/annual?year='+saved.day.slice(0,4)+'&unit_id='+saved.unit_id+'&person_id='+instructor.person.id;
  // The explicitly closed period includes its last civil day. The fact of
  // instruction and the observed L1 both belong to that same eligible day.
  for(const u of [auditOwner,registrarLogin]){
   const y=(await ok(annualPath,u.cookie)).items[0];assert.equal(y.required,3);assert.equal(y.actual,1);assert.equal(y.remaining,2);assert.equal(y.duplicates,0);
   assert(y.observations.some(x=>x.id===recordedAudit.audit_id&&x.result==='Зачтён'));
  }
  assert.equal((await req(foreignAnnual,registrarLogin.cookie)).status,403);
  console.log('LC95_CLEAN4B3_NATIVE_PLANNED_L1_20_DRAFT_ATOMIC_ANNUAL_3_1_2_OK');
  const cancelPlan=await ok('calendar/create',auditOwner.cookie,{type:'audit',source_id:liveTraining.id,source_rev:(await liveDetail(auditOwner)).rev,owner_id:trainer.person.id,due_on:plus(saved.day,3),lesson_id:auditSecondLessonId});
  const auditMove={id:cancelPlan.id,expected_revision:cancelPlan.rev,command:'reschedule',fields:{due_on:plus(saved.day,4),reason:'Перенос учебного аудита'}};
  const movedAudit=await ok('calendar/change',auditOwner.cookie,auditMove);assert.equal(movedAudit.id,cancelPlan.id);
  assert.equal((await ok('calendar/detail?id='+cancelPlan.id,auditOwner.cookie)).date,auditMove.fields.due_on);
  const movedSignal=await auditNotice(auditOwner,n=>n.route?.id===cancelPlan.id&&n.audit_notice?.lesson_id===auditSecondLessonId&&n.label==='Срок аудита перенесён');
  assert.equal(movedSignal.due_on,auditMove.fields.due_on);
  const movedAuditDetail=await ok('calendar/detail?id='+cancelPlan.id,auditOwner.cookie);
  await checkAuditNotice(movedSignal,'Перенесено',movedAuditDetail.lesson,{type:'schedule',id:cancelPlan.id},true,'audit-moved');
  const cancelledAudit=await ok('calendar/change',auditOwner.cookie,{id:cancelPlan.id,expected_revision:movedAudit.rev,command:'cancel',fields:{}});
  const cancelledDetail=await ok('calendar/detail?id='+cancelPlan.id,auditOwner.cookie);
  assert.equal(cancelledDetail.lesson.id,auditSecondLessonId);assert.equal(cancelledDetail.state,'cancelled');assert.equal(cancelledDetail.rev,cancelledAudit.rev);assert.equal(cancelledDetail.moves.length,1);assert(!cancelledDetail.cap.reschedule);
  for(const mode of ['plan','calendar']){
   const entries=(await ok('calendar/view?mode='+mode+'&from='+saved.day+'&to='+plus(saved.day,7),auditOwner.cookie)).items.filter(x=>x.key==='schedule:'+cancelPlan.id);
   assert(entries.every(x=>!x.pending));
  }
  await checkAuditNotice(movedSignal,'Отменено',cancelledDetail.lesson,{type:'schedule',id:cancelPlan.id},false,'audit-cancelled');
  console.log('LC9_AUDIT_NOTICE_EXACT_LESSON_STATUS_READ_INDEPENDENT_OK');
  console.log('LC95_CLEAN6L_AUDIT_MOVE_CANCEL_HISTORY_OK');
  // UX-7: run the trainer work queue on a separate checkpoint. No changes
  // to the original fixture, no synthetic event injection, no skipped rights.
  {
   const queueCopy=path.join(root,'qa-trainer-audit-queue'),sourcePath=path.join(dataDir,'secure.lc81'),originalBytes=await fs.readFile(sourcePath);
   await s.copyCheckpoint(queueCopy);
   const queueStore=await openSecureQA({dataDir:queueCopy}),args=[trainer.account.id,reviewer.user.credential_revision],liveServer=server;
   let queueServer=null;
   try{
    const first=auditFirstLesson.id,second=auditSecondLessonId,rev=(await liveDetail(reviewer)).rev;
    const days=[1,2,5,7,9,10,12,20],plans=[];
    for(const [i,n] of days.entries())plans.push(await queueStore.createSchedule(...args,{type:'audit',source_id:liveTraining.id,source_rev:rev,owner_id:trainer.person.id,due_on:plus(saved.day,n),lesson_id:i%2?second:first}));
    const day=plus(saved.day,11);
    mock.timers.enable({apis:['Date'],now:Date.parse(day+'T12:00:00Z')});
    const scope={...nativeDashScope,to:day},view=queueStore.roleDashboardView(...args,scope),evidence=status=>queueStore.roleDashboardEvidence(...args,scope,'trainer_audit_queue',status,'',0);
    assert.deepEqual(view.trainer_audits,{pending:8,late:6,soon:1,later:1,replan:0,done:1});
    assert.deepEqual(evidence('late').items.map(x=>x.key),plans.slice(0,6).map(x=>x.id));
    assert.deepEqual(evidence('soon').items.map(x=>x.key),[plans[6].id]);
    assert.deepEqual(evidence('later').items.map(x=>x.key),[plans[7].id]);
    assert.deepEqual(evidence('done').items.map(x=>x.key),[recordedAudit.audit_id]);
    const target=evidence('late').items.at(-1),firstRow=evidence('late').items[0];
    assert.equal(firstRow.lesson.id,first);assert.equal(target.lesson.id,second);assert.notEqual(firstRow.lesson.session_id,target.lesson.session_id);assert(target.can_conduct);
    const plan=queueStore.plannedAuditOptions(...args,target.key);
    assert.equal(plan.lesson.session_id,target.lesson.session_id);assert.equal(plan.method.criteria.length,20);
    assert.throws(()=>queueStore.roleDashboardEvidence(...args,{...scope,unit_id:foreign.id},'trainer_audit_queue','late','',0),reject(403));
    assert.throws(()=>queueStore.roleDashboardEvidence(...args,scope,'trainer_audit_queue','late','',0,foreign.id),reject(404));
    if(nativeBrowser){
     queueServer=createSecureQAServer({store:queueStore,origin});await new Promise(resolve=>queueServer.listen(0,'127.0.0.1',resolve));server=queueServer;
     await nativeBrowser.inspectTrainerAuditQueue({login:'ordinary-twi-1',password:trainer.account.issued_password,grantId:trainerDash.grant_id,mode:'late',planId:target.key,lessonId:second,sessionId:target.lesson.session_id,doneId:recordedAudit.audit_id,from:scope.from,expectedKeys:evidence('late').items.map(x=>x.key)});
    }
    console.log('LC9_UX7_TRAINER_AUDIT_QUEUE_NATIVE_EXACT_OK');
   }finally{server=liveServer;await close(queueServer);mock.timers.reset();await queueStore.close()}
   assert.deepEqual(await fs.readFile(sourcePath),originalBytes,'UX-7 copy must not change its source checkpoint');
  }

  // A historical open assignment can exist without a lesson binding. Create
  // only that historical event on a disposable checkpoint; never backfill
  // the source checkpoint or rewrite an accepted observation.
  {
   const oldAuditCopy=path.join(root,'qa-old-unbound-l1'),legacyPlanId=randomUUID();
   await s.copyCheckpoint(oldAuditCopy);
   const file=path.join(oldAuditCopy,'secure.lc81'),magic=Buffer.from('LC81QA1\n'),original=await fs.readFile(file),{SQL}=await pilotSql();
   const db=new SQL.Database(new Uint8Array(original.subarray(magic.length+65)));
   try{
    const originalEvent=one(db,"SELECT * FROM change_event WHERE entity_type='schedule_event' AND entity_id=? AND operation='create'",[liveAuditPlan.id]);
    const oldPayload=JSON.parse(originalEvent.payload_json);delete oldPayload.lesson_id;
    applyEvent(db,{id:randomUUID(),entity_type:'schedule_event',entity_id:legacyPlanId,operation:'create',expected_revision:0,payload:{...oldPayload,due_on:plus(saved.day,10)},occurred_at:originalEvent.occurred_at});
    const body=Buffer.from(db.export());await fs.writeFile(file,Buffer.concat([magic,Buffer.from(createHash('sha256').update(body).digest('hex')+'\n'),body]));
   }finally{db.close()}
   const oldStore=await openSecureQA({dataDir:oldAuditCopy});
   try{
    const args=[trainer.account.id,reviewer.user.credential_revision];
    const legacyDetail=oldStore.calendarDetail(...args,legacyPlanId),legacyForm=oldStore.plannedAuditOptions(...args,legacyPlanId);
    assert.equal(legacyDetail.lesson.state,'needs_lesson');assert.equal(legacyDetail.lesson.label,'Уточните занятие');assert.equal(legacyDetail.lesson.id,null);
    assert.equal(legacyDetail.cap.conduct_audit,false);assert.equal(legacyDetail.cap.bind_lesson,true);assert.equal(legacyForm.assignment,null);assert.equal(legacyForm.lesson.id,null);
    assert.deepEqual(oldStore.qualityDetail(...args,'audit',recordedAudit.audit_id).lesson,registeredLesson.lesson);
    await oldStore.changeSchedule(...args,{id:legacyPlanId,expected_revision:legacyDetail.rev,command:'bind_lesson',fields:{lesson_id:auditSecondLessonId}});
    const clarified=oldStore.plannedAuditOptions(...args,legacyPlanId);assert.equal(clarified.lesson.id,auditSecondLessonId);assert.equal(clarified.lesson.session_id,observedSession.id);assert(!Object.hasOwn(clarified.assignment,'sessions'));
    await assert.rejects(oldStore.changeSchedule(...args,{id:legacyPlanId,expected_revision:clarified.plan.rev,command:'bind_lesson',fields:{lesson_id:auditFirstLesson.id}}),e=>e?.status===403);
   }finally{await oldStore.close()}
   console.log('LC9_L1_LEGACY_UNBOUND_EXPLICIT_CLARIFICATION_ONLY_OK');
  }
  const selfChoices=await ok('quality/self-plan-options',auditOwner.cookie);
  const selfChoice=selfChoices.choices.find(x=>x.person_id===instructor.person.id&&x.role==='instructor');assert(selfChoice?.reviewers.some(x=>x.id===trainer.person.id));
  const liveSelfPlan=await ok('quality/self-plan/create',auditOwner.cookie,{person_id:instructor.person.id,role:'instructor',reviewer_id:trainer.person.id,due_on:saved.day});
  const selfDetail=u=>ok('quality/self-plan?id='+liveSelfPlan.id,u.cookie);
  const selfAgenda=async mode=>(await ok('calendar/view?mode='+mode+'&from='+saved.day+'&to='+plus(saved.day,7),author.cookie)).items.filter(x=>x.key==='schedule:'+liveSelfPlan.id);
  for(const mode of ['plan','calendar']){
   const entries=await selfAgenda(mode);assert.equal(entries.length,1);assert.deepEqual(entries[0].route,{type:'schedule',id:liveSelfPlan.id});assert(entries[0].pending);
  }
  for(const u of [learner,registrarLogin])assert.equal((await req('quality/self-plan?id='+liveSelfPlan.id,u.cookie)).status,404);
  const selfOpen=await selfDetail(author);assert(selfOpen.can_answer);assert.equal(selfOpen.method.criteria.length,16);
  const selfAnswers=selfOpen.method.criteria.map((q,i)=>({criterion_id:q.id,value:i===0?'unassessed':i===1?1:i===2?2:3,note:i===0?'Нужно дополнительное наблюдение':''}));
  const selfDraftPacket={id:liveSelfPlan.id,expected_revision:selfOpen.rev,responses:selfAnswers.map((r,i)=>i===0?r:{...r,value:null,note:''})};
  const selfDraft=await ok('quality/self-plan/draft',author.cookie,selfDraftPacket);assert.equal(selfDraft.state,'draft');
  const restoredSelf=await selfDetail(author);assert.deepEqual(restoredSelf.draft,selfDraftPacket.responses);
  const selfCal=await ok('calendar/detail?id='+liveSelfPlan.id,auditOwner.cookie);
  assert(selfCal.cap.reschedule);
  const movedSelf=await ok('calendar/change',auditOwner.cookie,{id:liveSelfPlan.id,expected_revision:selfCal.rev,command:'reschedule',fields:{due_on:plus(saved.day,1),reason:'Перенос самооценки с сохранением черновика'}});
  const afterSelfMove=await selfDetail(author);assert.equal(afterSelfMove.rev,selfDraft.rev+1);assert.deepEqual(afterSelfMove.draft,selfDraftPacket.responses);
  assert.equal((await req('quality/self-plan/submit',author.cookie,{...selfDraftPacket,expected_revision:selfDraft.rev,request_id:randomUUID()})).status,409);
  await ok('calendar/change',auditOwner.cookie,{id:liveSelfPlan.id,expected_revision:movedSelf.rev,command:'reschedule',fields:{due_on:saved.day,reason:'Возврат даты учебного сценария'}});
  const restoredSelf2=await selfDetail(author);assert.equal(restoredSelf2.rev,selfDraft.rev+2);assert.deepEqual(restoredSelf2.draft,selfDraftPacket.responses);
  console.log('LC95_CLEAN6L_SELF_MOVE_RETAIN_DRAFT_INVALIDATE_OLD_FORM_OK');
  assert.equal((await req('quality/self-plan/submit',author.cookie,{...selfDraftPacket,expected_revision:restoredSelf2.rev,request_id:randomUUID()})).status,422);
  assert.equal((await selfDetail(author)).state,'draft');
  const selfPacket={id:liveSelfPlan.id,expected_revision:restoredSelf2.rev,request_id:randomUUID(),responses:selfAnswers};
  assert.equal((await req('quality/self-plan/submit',auditOwner.cookie,selfPacket)).status,403);
  const browserSelf=nativeBrowser?await nativeBrowser.submit({kind:'self',login:instructor.account.login||'ordinary-twi-0',password:instructor.account.issued_password,id:liveSelfPlan.id,day:saved.day,packet:selfPacket}):null;
  const acceptedSelfPacket=browserSelf?.packet||selfPacket;
  const recordedSelf=browserSelf?.result||await ok('quality/self-plan/submit',author.cookie,acceptedSelfPacket);
  assert.equal(recordedSelf.state,'submitted');assert.equal(recordedSelf.id,liveSelfPlan.id);
  const selfReplay=await ok('quality/self-plan/submit',author.cookie,acceptedSelfPacket);assert(selfReplay.duplicate);assert.equal(selfReplay.fact_id,recordedSelf.fact_id);
  const submittedSelf=await selfDetail(auditOwner);assert(submittedSelf.can_review);assert.equal(submittedSelf.result.questions.length,16);assert.equal(submittedSelf.result.questions[0].value,'unassessed');
  const reviewRequest={id:liveSelfPlan.id,expected_revision:submittedSelf.rev,command:'return',feedback:'Уточнить первый критерий'};
  assert.equal((await req('quality/self-plan/review',author.cookie,reviewRequest)).status,403);
  assert.equal((await ok('quality/self-plan/review',auditOwner.cookie,reviewRequest)).state,'returned');
  const returnedSelf=await selfDetail(author);assert(returnedSelf.can_answer);assert.equal(returnedSelf.attempt_no,2);assert(returnedSelf.history.some(x=>x.fact_id===recordedSelf.fact_id&&x.disposition==='returned'));
  for(const mode of ['plan','calendar']){const entries=await selfAgenda(mode);assert.equal(entries.length,1);assert(entries[0].pending)}
  const finalSelf=await ok('quality/self-plan/submit',author.cookie,{id:liveSelfPlan.id,expected_revision:returnedSelf.rev,request_id:randomUUID(),responses:selfAnswers.map((x,i)=>i===0?{...x,value:2,note:'Дополнительное наблюдение выполнено'}:x)});
  assert.notEqual(finalSelf.fact_id,recordedSelf.fact_id);
  const finalSelfReview=await selfDetail(auditOwner);
  assert.equal((await ok('quality/self-plan/review',auditOwner.cookie,{id:liveSelfPlan.id,expected_revision:finalSelfReview.rev,command:'review',feedback:'Отдельная независимая обратная связь'})).state,'reviewed');
  const reviewedSelf=await selfDetail(author);assert.equal(reviewedSelf.state,'reviewed');assert.equal(reviewedSelf.history.length,2);assert.equal(reviewedSelf.result.id,finalSelf.fact_id);assert.equal(reviewedSelf.result.questions[0].value,2);
  assert.equal((await ok('quality/detail?kind=self&id='+recordedSelf.fact_id,author.cookie)).questions[0].value,'unassessed');
  for(const mode of ['plan','calendar']){const entries=await selfAgenda(mode);assert.equal(entries.length,1);assert.equal(entries[0].state,'done');assert(!entries[0].pending)}
  const afterQuality=await liveDetail(learner);
  assert.deepEqual([afterQuality.practical.id,afterQuality.qualification.id,afterQuality.admission],[completedNative.practical.id,completedNative.qualification.id,completedNative.admission]);
  assert.equal((await ok(annualPath,auditOwner.cookie)).items[0].actual,1,'Self-evaluation is not an L1 audit');
  console.log('LC95_CLEAN4B3_NATIVE_SELF_16_DRAFT_RETURN_REVIEW_IMMUTABLE_SEPARATE_FROM_ANNUAL_OK');
  const finalDash=await roleView(),exactUnitDash=await roleView(reviewer,{unit_id:saved.unit_id});
  for(const view of [finalDash,exactUnitDash]){
   assert.equal(sectionState(view,'instructors','fact'),1);assert.equal(sectionState(view,'training','fact'),1);
   assert.equal(sectionState(view,'practical','fact'),1);assert.equal(sectionState(view,'audit','fact'),1);
   assert.equal(sectionState(view,'sop','effective'),1);
  }
  const drillInstructor=(await roleEvidence('instructors','fact')).items[0];
  assert.equal(drillInstructor.person_id,instructor.person.id);assert.equal(drillInstructor.assignments,1);assert.equal(drillInstructor.facts,1);assert.equal(drillInstructor.sop_count,1);
  const drillTraining=await roleEvidence('training','fact',reviewer,{}, {person_id:instructor.person.id});
  assert.deepEqual(drillTraining.items.map(x=>x.route),[{type:'training',id:liveTraining.id}]);
  const drillPractical=(await roleEvidence('practical','fact')).items[0];
  assert.deepEqual(drillPractical.route,{type:'assessment',id:recordedPractical.practical_id});assert.equal(drillPractical.plan_route.id,livePlan.id);
  const drillAudit=(await roleEvidence('audit','fact')).items[0];
  assert.deepEqual(drillAudit.route,{type:'audit',id:recordedAudit.audit_id});assert.equal(drillAudit.plan_route.id,liveAuditPlan.id);
  assert((await roleEvidence('annual','')).items.some(x=>x.person_id===instructor.person.id&&x.detail.includes('зачтено 1')&&x.detail.includes('осталось 2')));
  assert.equal((await roleEvidence('training','fact',reviewer,{}, {offset:50})).items.length,0);
  assert.equal((await req(roleQuery('evidence',nativeDashScope,{section:'training',status:'fact',person_id:registrarPerson.id}),reviewer.cookie)).status,404);
  assert.equal((await req(roleQuery('evidence',nativeDashScope,{section:'training',status:'fact'}),registrarLogin.cookie)).status,403);
  assert(!((await ok('session',learner.cookie)).user.workspace_actions.includes('center.read')));
  if(nativeBrowser)await nativeBrowser.inspectDashboard({login:'ordinary-twi-1',password:trainer.account.issued_password,grantId:trainerDash.grant_id,instructorId:instructor.person.id,trainingId:liveTraining.id,revisionId:nativeRevision,day:saved.day,practicalId:recordedPractical.practical_id,auditId:recordedAudit.audit_id,personId:traineePerson.id,practicalPacket:acceptedPractice.practical});
  console.log('LC95_CLEAN4C1_NATIVE_ROLE_DASHBOARD_EXACT_FACTS_AND_DRILLDOWN_OK');
  // CLEAN-4C2A: actual separately approved leadership roles in the new
  // checkpoint. Production and commercial branches may even be nested in
  // the directory; explicit branch classification and direct reporting,
  // not a broad unit-tree grant, govern the leadership dashboard.
  const commercial=await create(aid.account_id,'org_unit',{code:'C2A-COM',name:'Коммерческий контур QA',kind:'Служба',parent_id:saved.unit_id});
  const pendingBranch=await create(aid.account_id,'org_unit',{code:'C2A-PENDING',name:'Контур с изменяемой классификацией',kind:'Участок',parent_id:saved.unit_id});
  await s.lc9ChangeOrgLinks(aid.account_id,admin.user.credential_revision,{command:'classify_branch',unit_id:commercial.id,kind:'commercial',effective_from:saved.day,expected_revision:0,note:'Явная коммерческая ветка'});
  const createShift=async(code,name,unit_id)=>{
   const sh=await create(aid.account_id,'work_shift',{code,name});
   const binding=await s.lc9ChangeOrgLinks(aid.account_id,admin.user.credential_revision,{command:'bind_shift',shift_id:sh.id,unit_id,local_code:code,valid_from:saved.day,valid_to:null,note:'Точное закрепление смены'});
   return {id:sh.id,binding:binding.id,unit_id};
  };
  const ps=await createShift('C2A-P1','Производственная смена 1',saved.unit_id),otherPs=await createShift('C2A-P2','Производственная смена 2',saved.unit_id),cs=await createShift('C2A-C1','Коммерческая смена 1',commercial.id),crossCs=await createShift('C2A-C2','Коммерческая смена 2',commercial.id);
  const leadershipPeople=async(code,display_name,unit_id,shift=null)=>ok('directory/change',head.cookie,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'C2A-'+code,display_name,unit_id,profession_id:prof.id,position_id:null,shift_id:shift?.id??null},initial:{valid_from:saved.day,mode:shift?'shift':'day_5_2',workplace_ids:unit_id===saved.unit_id?[work.id]:[],reason:'Реальное кадровое основание руководящего контура'}});
  const pd=await leadershipPeople('PD','Директор производства QA',saved.unit_id),ph=await leadershipPeople('PH','Начальник цеха QA',saved.unit_id),cd=await leadershipPeople('CD','Коммерческий директор QA',commercial.id);
  const primary=await leadershipPeople('PS1','Начальник первой производственной смены QA',saved.unit_id,ps),other=await leadershipPeople('PS2','Начальник второй производственной смены QA',saved.unit_id,otherPs),commercialHead=await leadershipPeople('CS1','Начальник коммерческой смены QA',commercial.id,cs),crossHead=await leadershipPeople('CS2','Начальник чужой ветки QA',commercial.id,crossCs);
  const shiftWorker=await leadershipPeople('PW','Работник первой производственной смены QA',saved.unit_id,ps),otherWorker=await leadershipPeople('OW','Работник другой смены QA',saved.unit_id,otherPs);
  const stalePerson=await leadershipPeople('STALE','Проверка изменения ветки QA',pendingBranch.id);
  const lcOptions=await ok('lc9/access-requests?mode=mine',head.cookie);
  const preset=key=>lcOptions.roles.find(x=>x.code==='LC81_TWI_'+key);
  for(const key of ['PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR']){
   const p=preset(key);assert(p,key);assert.deepEqual(p.permissions,['lc9.leadership.manage','lc9.leadership.read']);assert.deepEqual(p.scopes,['unit_tree']);
   assert.equal(p.leadership_branch,key==='COMMERCIAL_DIRECTOR'?'commercial':'production');
  }
  assert.equal(lcOptions.people.find(x=>x.id===cd.id).branch,'commercial');assert.equal(lcOptions.people.find(x=>x.id===ph.id).branch,'production');
  const leadPacket=(p,key,scope)=>({person_id:p.id,employment_id:p.employment_id,role_id:preset(key).id,expected_policy_revision:preset(key).policy_revision,scope,valid_to:plus(saved.day,30),reason:'Независимый штатный доступ к точному контуру'});
  const unitScope=unit_id=>({kind:'unit_tree',unit_id}),shiftScope=x=>({kind:'shift',unit_id:x.unit_id,shift_id:x.id});
  for(const packet of [leadPacket(ph,'COMMERCIAL_DIRECTOR',unitScope(saved.unit_id)),leadPacket(cd,'PRODUCTION_DIRECTOR',unitScope(commercial.id)),leadPacket(ph,'PRODUCTION_HEAD',unitScope(saved.site)),leadPacket(ph,'PRODUCTION_HEAD',{kind:'self'})]){
   assert.equal((await req('lc9/access-request',head.cookie,packet)).status,422);
  }
  const stale=await ok('lc9/access-request',head.cookie,leadPacket(stalePerson,'PRODUCTION_HEAD',unitScope(pendingBranch.id)));
  await s.lc9ChangeOrgLinks(aid.account_id,admin.user.credential_revision,{command:'classify_branch',unit_id:pendingBranch.id,kind:'commercial',effective_from:saved.day,expected_revision:0,note:'Изменение унаследованной ветки перед решением'});
  assert.equal((await req('lc9/access-request/change',admin.cookie,{id:stale.id,expected_revision:stale.rev,command:'create_account',login:'c2a-stale',note:'Устаревшее основание'})).status,409);
  await ok('lc9/access-request/change',head.cookie,{id:stale.id,expected_revision:stale.rev,command:'cancel',note:'Требуется новый запрос'});
  async function issueLead(p,key,scope,name){
   const request=await ok('lc9/access-request',head.cookie,leadPacket(p,key,scope));
   assert.equal((await req('lc9/access-request/change',head.cookie,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самосогласование'})).status,403);
   const account=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:request.rev,command:'create_account',login:name,note:'Отдельная учётная запись'});
   assert.deepEqual(s.session(account.id,1).permissions,[]);
   const approved=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:account.rev,command:'approve',note:'Независимое подтверждение точного контура'});
   const actual=await login(name,account.issued_password);
   return {p,key,scope,name,account,approved,actual};
  }
  const lp=await issueLead(ph,'PRODUCTION_HEAD',unitScope(saved.unit_id),'c2a-production-head'),ld=await issueLead(pd,'PRODUCTION_DIRECTOR',unitScope(saved.unit_id),'c2a-production-director'),lc=await issueLead(cd,'COMMERCIAL_DIRECTOR',unitScope(commercial.id),'c2a-commercial-director');
  const lh=await issueLead(primary,'SHIFT_HEAD',shiftScope(ps),'c2a-shift-primary'),lo=await issueLead(other,'SHIFT_HEAD',shiftScope(otherPs),'c2a-shift-other'),lch=await issueLead(commercialHead,'SHIFT_HEAD',shiftScope(cs),'c2a-shift-commercial'),lx=await issueLead(crossHead,'SHIFT_HEAD',shiftScope(crossCs),'c2a-shift-cross');
  const leadLink=(subject,manager)=>ok('lc9/personnel-links',head.cookie,{command:'assign_reporting',subject_employment_id:subject.employment_id,manager_employment_id:manager.employment_id,kind:'direct',valid_from:saved.day,valid_to:null,note:'Штатная цепочка руководителей'});
  const productionLink=await leadLink(ph,pd),shiftLink=await leadLink(primary,ph),commercialLink=await leadLink(commercialHead,cd);
  // A raw organizational link crossing an explicit nested branch is not
  // a leadership grant. The unrelated second production shift is excluded.
  await leadLink(crossHead,ph);
  const leadScope=x=>({grant_id:x.approved.grant_id,unit_id:'',from:saved.day.slice(0,7)+'-01',to:saved.day});
  const leadView=(x,scope={})=>ok(roleQuery('view',{...leadScope(x),...scope}),x.actual.cookie);
  const leadEvidence=(x,section,status='',scope={})=>ok(roleQuery('evidence',{...leadScope(x),...scope},{section,status}),x.actual.cookie);
  // CLEAN-4D1: every number must reconcile to its exact nonzero
  // contributions; a count of rows is not a sum of minutes or attempts.
  const checkActivity=async(x,id,metric,value,contributions=[],scope={})=>{
   const slice=(await leadView(x,scope)).activity.find(a=>a.id===id);
   assert(slice,id);assert.equal(slice.availability,'available',id);
   const item=slice.metrics.find(m=>m.key===metric);assert(item,metric);
   assert.equal(item.value,value,id+' '+metric);assert.equal(item.records,contributions.length);
   const evidence=await leadEvidence(x,id,metric,scope);
   assert.equal(evidence.value,value);assert.equal(evidence.total,contributions.length);
   assert.deepEqual(evidence.items.map(r=>[r.source.id,r.contribution]).sort(),contributions.slice().sort());
   assert(evidence.items.every(r=>r.source.type==='training'&&r.route===null&&!Object.hasOwn(r,'values')));
   return slice;
  };
  for(const x of [lp,ld,lc]){
   assert.deepEqual([...x.actual.user.permissions].sort(),['lc9.leadership.manage','lc9.leadership.read']);
   const session=(await ok('session',x.actual.cookie)).user;assert(session.workspace_actions.includes('lc9.leadership.read'));assert(!session.workspace_actions.includes('center.read'));
   assert.equal(session.lc9_navigation.start,'lc9.leadership.read');
   assert(!session.permissions.some(k=>k.startsWith('sop.approval.')||['training.admit','training.qualify','training.stage','person.read_directory','training.detail','lc9.org.manage'].includes(k)));
   assert([403,404].includes((await req('resources?action=person.read_directory',x.actual.cookie)).status));
   assert([403,404].includes((await req('training/detail?id='+liveTraining.id,x.actual.cookie)).status));
   assert.equal((await req('center/view?kind=center.read&unit_id='+saved.unit_id+'&'+period,x.actual.cookie)).status,403);
   const choices=(await ok('center/role-options',x.actual.cookie)).choices;assert.equal(choices.length,1);assert.equal(choices[0].grant_id,x.approved.grant_id);assert(choices[0].leadership);
  }
  assert.equal((await req(roleQuery('view',{...leadScope(lp),unit_id:commercial.id}),lp.actual.cookie)).status,403);
  assert.equal((await req(roleQuery('view',{...leadScope(lc),unit_id:saved.unit_id}),lc.actual.cookie)).status,403);
  assert.equal((await req(roleQuery('view',leadScope(ld)),lp.actual.cookie)).status,404);
  assert.equal((await req(roleQuery('view',leadScope(lp)),learner.cookie)).status,403);
  assert.deepEqual((await leadEvidence(ld,'production_leaders','fact')).items.map(x=>x.source),[{type:'reporting',id:productionLink.id}]);
  for(const x of [lp,ld]){
   assert.deepEqual((await leadEvidence(x,'shift_leaders','fact')).items.map(r=>r.source),[{type:'reporting',id:shiftLink.id}]);
   assert.deepEqual((await leadEvidence(x,'managed_shifts','fact')).items.map(r=>r.source),[{type:'shift',id:ps.binding}]);
   assert.deepEqual((await leadEvidence(x,'shift_staff','no_assignment')).items.map(r=>r.person_id).sort(),[primary.id,shiftWorker.id].sort());
   assert.equal((await leadEvidence(x,'shift_training')).total,0);
  }
  assert.deepEqual((await leadEvidence(lc,'shift_leaders','fact')).items.map(r=>r.source),[{type:'reporting',id:commercialLink.id}]);
  assert.deepEqual((await leadEvidence(lc,'managed_shifts','fact')).items.map(r=>r.source),[{type:'shift',id:cs.binding}]);
  assert.equal((await leadEvidence(lc,'shift_training')).total,0);
  const shiftTraining=await ok('training/create',reviewer.cookie,{operation_id:nativeOperation.id,trainee_id:shiftWorker.id,authorization_id:nativeAuthority.id,revision_id:nativeRevision,skill_id:nativeSkill.id,scale_id:trainOptions.scales[0].id,target_level:2,assigned_on:saved.day,due_on:plus(saved.day,30),reason:'Отдельное обучение работника закреплённой смены',variant:'classic',method_config:liveConfig,plan_reviewed:true,scenario:'development'});
  for(const x of [lp,ld]){
   assert.equal(sectionState(await leadView(x),'shift_training','no_fact'),1);
   assert.deepEqual((await leadEvidence(x,'shift_training','no_fact')).items.map(r=>r.source),[{type:'training',id:shiftTraining.id}]);
   assert.deepEqual((await leadEvidence(x,'shift_staff','no_fact')).items.map(r=>r.person_id),[shiftWorker.id]);
   assert.equal((await leadEvidence(x,'shift_training','no_fact',{unit_id:saved.unit_id})).total,1);
   const all=JSON.stringify(await leadEvidence(x,'shift_staff'));
   assert(!all.includes(otherWorker.id)&&!all.includes(other.id)&&!all.includes(crossHead.id)&&!all.includes(traineePerson.id));
  }
  assert.equal((await leadEvidence(lc,'shift_training')).total,0);
  for(const x of [lp,ld]){
   const activityId='activity:shift:'+ps.binding;
   const slice=await checkActivity(x,activityId,'await_approval',1,[[shiftTraining.id,1]]);
   assert.equal(slice.cohort.shift_id,ps.id);assert.equal(slice.cohort.unit_id,saved.unit_id);
   await checkActivity(x,activityId,'actual_minutes',0);
   assert.equal((await req(roleQuery('evidence',leadScope(x),{section:'activity:shift:'+otherPs.binding,status:'await_approval'}),x.actual.cookie)).status,404);
  }
  await checkActivity(lc,'activity:shift:'+cs.binding,'await_approval',0);
  if(nativeBrowser)await nativeBrowser.inspectLeadership([
   {login:ld.name,password:ld.account.issued_password,grantId:ld.approved.grant_id,title:'Дашборд директора производства',bindingId:ps.binding,trainingId:shiftTraining.id,activityCase:{id:'activity:shift:'+ps.binding,metric:'await_approval',value:1,sourceId:shiftTraining.id}},
   {login:lc.name,password:lc.account.issued_password,grantId:lc.approved.grant_id,title:'Дашборд коммерческого директора',bindingId:cs.binding,trainingId:null}
  ]);
  // CLEAN-4C2B: native managerial relationships and tasks. A separately
  // issued personal role is required to receive/execute ordinary actions.
  const mgmtPath='lc9/leadership-management';
  const mgmt=x=>ok(mgmtPath+'?grant_id='+x.approved.grant_id,x.actual.cookie);
  const mgmtPacket=(x,command,fields={})=>({grant_id:x.approved.grant_id,command,...fields});
  const manage=(x,command,fields)=>ok(mgmtPath+'/change',x.actual.cookie,mgmtPacket(x,command,fields));
  const attemptManage=(x,command,fields,actor=x.actual.cookie)=>req(mgmtPath+'/change',actor,mgmtPacket(x,command,fields));
  // Direct read first: a runtime failure must retain its JS stack in QA,
  // while the actual protected HTTP route still returns only safe errors.
  const directInitialManage=s.lc9LeadershipManagement(lp.account.id,lp.actual.user.credential_revision,lp.approved.grant_id,0);
  assert.deepEqual(directInitialManage.result_recipients.map(x=>x.person_id),[primary.id]);
  assert(directInitialManage.result_recipients[0].reviewers.some(x=>x.id===ph.id));
  assert(!directInitialManage.result_recipients[0].reviewers.some(x=>x.id===primary.id||x.id===commercialHead.id||x.id===crossHead.id));
  const initialManage=await mgmt(lp);
  assert.deepEqual(initialManage.result_recipients,directInitialManage.result_recipients);
  assert.deepEqual(initialManage.links.map(x=>x.id),[shiftLink.id]);assert.deepEqual(initialManage.candidates.map(x=>x.employment_id),[other.employment_id]);assert.equal(initialManage.recipients.length,0);
  assert.equal((await req(mgmtPath+'?grant_id='+lp.approved.grant_id,learner.cookie)).status,403);
  const attach={employment_id:other.employment_id,subject_grant_id:lo.approved.grant_id,valid_to:plus(saved.day,10),note:'Штатное закрепление второй смены'};
  assert.equal((await attemptManage(lp,'assign_direct',{...attach,employment_id:crossHead.employment_id,subject_grant_id:lx.approved.grant_id})).status,403);
  assert.equal((await attemptManage(ld,'assign_direct',attach)).status,403);
  assert.equal((await attemptManage(lp,'assign_direct',{...attach,valid_to:plus(saved.day,31)})).status,422);
  assert.equal((await attemptManage(lp,'assign_direct',attach,lh.actual.cookie)).status,403);
  const attached=nativeBrowser?(await nativeBrowser.manageLeadership({login:lp.name,password:lp.account.issued_password,grantId:lp.approved.grant_id,command:'assign_direct',fields:attach,mobile:true})).result:await manage(lp,'assign_direct',attach);
  assert.equal((await attemptManage(lp,'assign_direct',attach)).status,403);
  assert.deepEqual((await mgmt(lp)).links.map(x=>x.id).sort(),[shiftLink.id,attached.id].sort());
  assert.deepEqual((await leadEvidence(ld,'managed_shifts','fact')).items.map(x=>x.source.id).sort(),[ps.binding,otherPs.binding].sort());
  const pairs=(await mgmt(lp)).substitutions.pairs,subPair=pairs.find(x=>x.primary_employment_id===primary.employment_id&&x.replacement_employment_id===other.employment_id);
  assert(subPair);const subFields={primary_employment_id:subPair.primary_employment_id,primary_grant_id:subPair.primary_grant_id,replacement_employment_id:subPair.replacement_employment_id,replacement_grant_id:subPair.replacement_grant_id,valid_to:plus(saved.day,3),note:'Временное замещение первой смены'};
  assert.equal((await attemptManage(lp,'assign_substitute',{...subFields,replacement_employment_id:crossHead.employment_id,replacement_grant_id:lx.approved.grant_id})).status,403);
  const substitution=await manage(lp,'assign_substitute',subFields);
  assert.equal((await attemptManage(lp,'close_direct',{id:attached.id,expected_revision:attached.rev,valid_to:saved.day,note:'Нельзя оставить замещение без связи'})).status,409);
  assert.equal((await mgmt(lp)).substitutions.current.find(x=>x.id===substitution.id).effective,false,'Reporting relationship must not issue access');
  const subReq=await ok('lc9/access-request',head.cookie,{...leadPacket(other,'SHIFT_HEAD',shiftScope(ps)),valid_to:plus(saved.day,2)});
  const subGrant=await ok('lc9/access-request/change',admin.cookie,{id:subReq.id,expected_revision:subReq.rev,command:'approve',note:'Отдельное подтверждение замещающей смены'});
  assert.equal((await mgmt(lp)).substitutions.current.find(x=>x.id===substitution.id).effective,true);
  assert.deepEqual((await leadEvidence(lp,'managed_shifts','fact')).items.map(x=>x.source.id).sort(),[ps.binding,otherPs.binding].sort(),'A substitute is not a second primary shift');
  // MP-3: the same composition may be signed by the principal or a
  // separately approved substitute, never by the neighbor's own shift grant.
  await leadLink(shiftWorker,primary);
  const shiftMP3=await ok('training/plan-create',reviewer.cookie,{title:'MP-3 QA · состав производственной смены',from:saved.day,to:saved.day,rows:[{id:shiftTraining.id,rev:shiftTraining.rev}]});
  const shiftMP3Rows=async x=>(await ok('calendar/view?mode=plan&from='+saved.day.slice(0,8)+'01&to='+plus(saved.day,30),x.actual.cookie)).items.filter(t=>t.route?.id===shiftMP3.id);
  const shiftMP3Detail=(grant_id)=>'training/plan-detail?'+new URLSearchParams({id:shiftMP3.id,stage:'responsible',grant_id});
  const ownVote=await shiftMP3Rows(lh),subVote=await shiftMP3Rows(lo);
  assert.equal(ownVote.length,1);assert.equal(ownVote[0].route.grant_id,lh.approved.grant_id);
  assert.equal(subVote.length,1);assert.equal(subVote[0].route.grant_id,subGrant.grant_id);
  assert.equal((await shiftMP3Rows(lch)).length,0);
  assert.equal((await req(shiftMP3Detail(lo.approved.grant_id),lo.actual.cookie)).status,404);
  assert.deepEqual((await ok(shiftMP3Detail(subGrant.grant_id),lo.actual.cookie)).rows.map(x=>x.id),[shiftTraining.id]);
  const subClose={id:substitution.id,expected_revision:substitution.rev,valid_to:saved.day,note:'Последний день замещения'};
  await manage(lp,'close_substitute',subClose);assert.equal((await attemptManage(lp,'close_substitute',subClose)).status,409);
  assert.equal((await mgmt(lp)).substitutions.current.find(x=>x.id===substitution.id).valid_to,saved.day);
  assert.equal((await req('lc9/access-request',head.cookie,{...leadPacket(other,'SHIFT_HEAD',shiftScope(ps)),valid_to:plus(saved.day,1)})).status,422);
  mock.timers.enable({apis:['Date'],now:Date.parse(plus(saved.day,1)+'T12:00:00Z')});
  try{
   assert.equal(s.calendarWorkspace(lo.account.id,lo.actual.user.credential_revision,{mode:'plan',from:saved.day,to:plus(saved.day,30)}).items.filter(t=>t.route?.id===shiftMP3.id).length,0);
   assert.throws(()=>s.productionPlanApprovalDetail(lo.account.id,lo.actual.user.credential_revision,{id:shiftMP3.id,stage:'responsible',grant_id:subGrant.grant_id}),e=>e.status===404);
  }finally{mock.timers.reset()}
  if(nativeBrowser)await nativeBrowser.approveNativePlan({login:lh.name,password:lh.account.issued_password,id:shiftMP3.id,width:390,stage:'responsible',grantId:lh.approved.grant_id});else await ok('lc9/shift-plan-approve',lh.actual.cookie,{grant_id:lh.approved.grant_id,id:shiftMP3.id,note:'Первое согласование смены'});
  assert.equal((await shiftMP3Rows(lh)).length,0);assert.equal((await shiftMP3Rows(lo)).length,0);
  const headMP3=(await ok('calendar/view?mode=plan&from='+saved.day+'&to='+plus(saved.day,30),head.cookie)).items.filter(x=>x.route?.id===shiftMP3.id);
  assert.equal(headMP3.length,1);assert.equal(headMP3[0].route.stage,'head');
  assert.equal((await ok('training/plan-approve',head.cookie,{id:shiftMP3.id,kind:'head',note:'Второе согласование смены'})).status,'approved');
  assert((await ok('training/detail?id='+shiftTraining.id,reviewer.cookie)).approved);
  console.log('LC9_MP3_SHIFT_EXACT_PLAN_SUBSTITUTE_EXPIRY_AND_TWO_VOTES_OK');
  for(const x of [lp,lh,lo]){
   const r=await ok('lc9/access-request',head.cookie,leadPacket(x.p,'EMPLOYEE',{kind:'self'}));
   await ok('lc9/access-request/change',admin.cookie,{id:r.id,expected_revision:r.rev,command:'approve',note:'Отдельный личный доступ к собственным задачам и плану'});
  }
  assert.deepEqual((await mgmt(lp)).recipients.map(x=>x.person_id).sort(),[primary.id,other.id].sort());
  assert.deepEqual((await mgmt(ld)).recipients.map(x=>x.person_id),[ph.id]);
  const directorTaskFields={request_id:randomUUID(),owner_id:ph.id,owner_grant_id:lp.approved.grant_id,title:'Проверить обеспечение смен актуальными СОП',due_on:saved.day,priority:'normal'};
  const dTaskRecord=nativeBrowser?await nativeBrowser.manageLeadership({login:ld.name,password:ld.account.issued_password,grantId:ld.approved.grant_id,command:'create_task',fields:directorTaskFields,mobile:false}):{result:await manage(ld,'create_task',directorTaskFields),packet:mgmtPacket(ld,'create_task',directorTaskFields)};
  const directorTask=dTaskRecord.result;
  assert.equal((await ok(mgmtPath+'/change',ld.actual.cookie,dTaskRecord.packet)).duplicate,true);
  assert.equal((await req(mgmtPath+'/change',ld.actual.cookie,{...dTaskRecord.packet,title:'Другое содержание'})).status,409);
  const planTask=async(x,id,mode='plan')=>(await ok('calendar/view?mode='+mode+'&from='+saved.day+'&to='+plus(saved.day,7),x.actual.cookie)).items.filter(t=>t.route?.type==='task'&&t.route.id===id);
  const taskNotices=async(x,id)=>(await ok('notifications?limit=50',x.actual.cookie)).items.filter(n=>n.route?.id===id);
  assert.equal((await planTask(lp,directorTask.id)).length,1);assert.equal((await taskNotices(lp,directorTask.id)).length,1);
  assert.equal((await mgmt(lp)).tasks.total,0,'Received tasks are not issuer tasks');
  assert.equal((await leadEvidence(ld,'leadership_tasks','open')).items[0].source.id,directorTask.id);
  const firstTaskFields={request_id:randomUUID(),owner_id:primary.id,owner_grant_id:lh.approved.grant_id,title:'Проверить наличие действующего СОП на рабочем месте и сообщить результат',due_on:saved.day,priority:'major'};
  assert.equal((await attemptManage(lp,'create_task',{...firstTaskFields,owner_id:crossHead.id,owner_grant_id:lx.approved.grant_id})).status,403);
  assert.equal((await attemptManage(lp,'create_task',{...firstTaskFields,owner_id:ph.id,owner_grant_id:lp.approved.grant_id})).status,403);
  assert.equal((await req('tasks/create',lp.actual.cookie,{source:null,title:'Обход точного контура',owner_id:primary.id,due_on:saved.day,kind:'corrective',priority:'normal'})).status,403);
  const leadTask=await manage(lp,'create_task',firstTaskFields);
  assert.equal((await manage(lp,'create_task',firstTaskFields)).id,leadTask.id);
  assert.equal((await planTask(lh,leadTask.id)).length,1);assert.equal((await planTask(lh,leadTask.id,'calendar')).length,1);assert.equal((await taskNotices(lh,leadTask.id)).length,1);
  assert.equal((await req('tasks/detail?id='+leadTask.id,lo.actual.cookie)).status,404);
  const started=await ok('tasks/change',lh.actual.cookie,{id:leadTask.id,expected_revision:leadTask.rev,command:'start',fields:{}});
  const hand={id:leadTask.id,expected_revision:started.rev,owner_id:other.id,owner_grant_id:lo.approved.grant_id,note:'Передача исполнения второй смене'};
  assert.equal((await attemptManage(lc,'handoff_task',hand)).status,403);
  const sameOpen=await attemptManage(lp,'handoff_task',{...hand,owner_id:primary.id,owner_grant_id:lh.approved.grant_id});
  assert.equal(sameOpen.status,400,await sameOpen.clone().text());assert.equal((await sameOpen.json()).error,'Выберите другого исполнителя');
  const malformedOpen=await attemptManage(lp,'handoff_task',{...hand,owner_id:'not-an-id'});assert.equal(malformedOpen.status,400,await malformedOpen.clone().text());
  const transferred=await manage(lp,'handoff_task',hand);assert.equal(transferred.id,leadTask.id);assert.equal(transferred.rev,started.rev+1);
  assert.equal((await attemptManage(lp,'handoff_task',hand)).status,409);
  assert.equal((await planTask(lh,leadTask.id)).length,0);assert.equal((await taskNotices(lh,leadTask.id)).length,0);
  assert.equal((await req('tasks/detail?id='+leadTask.id,lh.actual.cookie)).status,404);
  assert.equal((await planTask(lo,leadTask.id)).length,1);assert.equal((await taskNotices(lo,leadTask.id))[0].label,'Передано мероприятие');
  assert.equal((await req('tasks/implement',lh.actual.cookie,{id:leadTask.id,expected_revision:transferred.rev,result:'Попытка прежнего исполнителя'})).status,403);
  const implemented=await ok('tasks/implement',lo.actual.cookie,{id:leadTask.id,expected_revision:transferred.rev,result:'Действующая редакция СОП проверена'});
  assert.equal(implemented.state,'implemented');assert.equal(sectionState(await leadView(lp),'leadership_tasks','implemented'),1);
  const verifyFields={id:leadTask.id,expected_revision:implemented.rev,outcome:'effective',note:'Результат независимо проверен начальником производства'};
  assert.equal((await attemptManage(lp,'verify_task',verifyFields,lo.actual.cookie)).status,403);
  const verified=await manage(lp,'verify_task',verifyFields);assert.equal(verified.state,'verified');assert.equal(sectionState(await leadView(lp),'leadership_tasks','verified'),1);
  const verifiedRow=(await mgmt(lp)).tasks.items.find(x=>x.id===leadTask.id);
  assert.equal(verifiedRow.owner_id,other.id);assert.equal(verifiedRow.history.length,1);assert.equal(verifiedRow.history[0].reason,hand.note);assert.equal(verifiedRow.verification.length,1);
  const closedHand={...hand,expected_revision:verified.rev};
  for(const recipient of [{owner_id:other.id,owner_grant_id:lo.approved.grant_id},{owner_id:primary.id,owner_grant_id:lh.approved.grant_id}]){
   const closed=await attemptManage(lp,'handoff_task',{...closedHand,...recipient});
   assert.equal(closed.status,409,await closed.clone().text());assert.equal((await closed.json()).error,'Передавать можно только открытое поручение');
  }
  assert.equal((await attemptManage(lc,'handoff_task',closedHand)).status,403);
  const unchanged=(await mgmt(lp)).tasks.items.find(x=>x.id===leadTask.id);assert.equal(unchanged.rev,verified.rev);assert.equal(unchanged.state,'verified');assert.equal(unchanged.owner_id,other.id);assert.equal(unchanged.history.length,1);assert.equal(unchanged.verification.length,1);
  assert.equal((await attemptManage(lc,'close_direct',{id:attached.id,expected_revision:attached.rev,valid_to:saved.day,note:'Чужая связь'})).status,403);
  const attachClose={id:attached.id,expected_revision:attached.rev,valid_to:saved.day,note:'Последний день закрепления'};
  await manage(lp,'close_direct',attachClose);assert.equal((await attemptManage(lp,'close_direct',attachClose)).status,409);
  assert.equal((await mgmt(lp)).links.find(x=>x.id===attached.id).valid_to,saved.day);
  console.log('LC95_CLEAN4C2B_NATIVE_DIRECT_SUBSTITUTE_INDEPENDENT_ACCESS_TASK_PLAN_NOTICE_HANDOFF_VERIFY_OK');
  const revokeLead=x=>ok('lc9/admin-revoke',admin.cookie,{grant_id:x.approved.grant_id,expected_policy_revision:preset(x.key).policy_revision,note:'Проверка немедленного отзыва точного контура',confirmed:true});
  // MP-2B: use a distinct managed task, not the previously accepted legacy one.
  const resultFields={request_id:randomUUID(),owner_id:primary.id,owner_grant_id:lh.approved.grant_id,title:'MP-2B QA: проверка результата руководителем',due_on:saved.day,priority:'normal',result_review:{reviewer_id:ph.id,review_due_on:saved.day,instruction:'Проверить действующую редакцию СОП'}};
  const resultTask=nativeBrowser?(await nativeBrowser.manageLeadership({login:lp.name,password:lp.account.issued_password,grantId:lp.approved.grant_id,command:'create_task',fields:resultFields,mobile:false})).result:await manage(lp,'create_task',resultFields);
  const resultDetail=x=>ok('tasks/detail?id='+resultTask.id,x.actual.cookie);
  const act=async(x,width,command,fields={})=>{
   const before=await resultDetail(x);
   if(nativeBrowser)return nativeBrowser.changeLeadershipResult({login:x.name,password:x.account.issued_password,id:resultTask.id,width,command,...fields});
   return command==='implement'?ok('tasks/implement',x.actual.cookie,{id:resultTask.id,expected_revision:before.rev,result:fields.result}):ok('tasks/change',x.actual.cookie,{id:resultTask.id,expected_revision:before.rev,command,fields});
  };
  assert.equal((await planTask(lh,resultTask.id)).length,1);assert.equal((await taskNotices(lh,resultTask.id)).length,1);
  // Active substitution is not an implicit transfer of a personal task.
  assert.equal((await mgmt(lp)).substitutions.current.find(x=>x.id===substitution.id).effective,true);
  assert.equal((await planTask(lo,resultTask.id)).length,0);
  assert.equal((await req('tasks/detail?id='+resultTask.id,lo.actual.cookie)).status,404);
  assert.equal((await req('tasks/change',lo.actual.cookie,{id:resultTask.id,expected_revision:resultTask.rev,command:'start',fields:{}})).status,403);
  const nextDay=plus(saved.day,1);
  mock.timers.enable({apis:['Date'],now:Date.parse(nextDay+'T12:00:00Z')});
  try{
   assert(!s.lc9LeadershipManagement(lp.account.id,lp.actual.user.credential_revision,lp.approved.grant_id,0).substitutions.current.some(x=>x.id===substitution.id&&x.effective));
   assert.throws(()=>s.taskDetail(lo.account.id,lo.actual.user.credential_revision,resultTask.id),e=>e.status===404);
   assert.equal(s.calendarWorkspace(lo.account.id,lo.actual.user.credential_revision,{mode:'plan',from:saved.day,to:nextDay}).items.filter(x=>x.route?.id===resultTask.id).length,0);
   assert.equal(s.calendarWorkspace(lh.account.id,lh.actual.user.credential_revision,{mode:'plan',from:nextDay,to:nextDay}).items.filter(x=>x.route?.id===resultTask.id&&x.overdue).length,1);
  }finally{mock.timers.reset()}
  await act(lh,1440,'start');await act(lh,390,'implement',{result:'Действующая редакция проверена'});
  assert.equal((await planTask(lp,resultTask.id)).length,1);assert((await resultDetail(lp)).result_review.can_decide);
  await act(lp,1440,'review_return',{note:'Указать номер редакции'});
  const beforeLeadStamp=(await ok('session',ld.actual.cookie)).user.access_stamp;
  // Revoking the current recipient must take effect even if their independent
  // employee self grant is still valid. Repair uses the original issuer only.
  const beforeResultTransfer=await resultDetail(lh);
  assert.equal((await revokeLead(lh)).state,'revoked');
  assert.equal((await req('tasks/detail?id='+resultTask.id,lh.actual.cookie)).status,404);
  assert.equal((await planTask(lh,resultTask.id)).length,0);assert.equal((await taskNotices(lh,resultTask.id)).filter(x=>x.pending).length,0);
  assert.equal((await req('tasks/implement',lh.actual.cookie,{id:resultTask.id,expected_revision:beforeResultTransfer.rev,result:'Попытка после отзыва'})).status,403);
  const resultHandoff={id:resultTask.id,expected_revision:beforeResultTransfer.rev,owner_id:other.id,owner_grant_id:lo.approved.grant_id,note:'Передача после отзыва сменного доступа'};
  await manage(lp,'handoff_task',resultHandoff);
  assert.equal((await attemptManage(lp,'handoff_task',resultHandoff)).status,409);
  assert.equal((await planTask(lo,resultTask.id)).length,1);assert.equal((await taskNotices(lo,resultTask.id)).filter(x=>x.pending).length,1);
  await act(lo,390,'implement',{result:'Номер редакции указан'});
  await act(lp,390,'review_accept',{note:''});
  const resultAccepted=await resultDetail(lo);
  assert.equal(resultAccepted.result_review.state,'accepted');assert.equal(resultAccepted.verification.length,0);
  assert.equal((await planTask(lo,resultTask.id)).filter(x=>!x.pending).length,1);
  assert.equal(resultAccepted.result_review.history.filter(x=>x.command==='implement').length,2);
  assert.equal(resultAccepted.result_review.history.filter(x=>x.command==='handoff').length,1);
  console.log('LC9_MP2B_NATIVE_SUBSTITUTE_EXPIRY_REVOKE_REPAIR_RESULT_ACCEPT_OK');
  assert.equal((await revokeLead(lo)).state,'revoked');
  assert.equal((await req('tasks/detail?id='+resultTask.id,lo.actual.cookie)).status,404);
  assert.equal((await planTask(lo,resultTask.id)).length,0);
  assert.equal((await leadEvidence(ld,'managed_shifts')).total,0);assert.equal((await leadEvidence(ld,'shift_leaders','no_fact')).total,2);
  assert.equal((await mgmt(lp)).tasks.restricted,true);
  assert.notEqual((await ok('session',ld.actual.cookie)).user.access_stamp,beforeLeadStamp);
  assert.equal((await revokeLead(lp)).state,'revoked');
  assert.equal((await leadEvidence(ld,'production_leaders','no_fact')).total,1);assert.equal((await leadEvidence(ld,'shift_leaders')).total,0);
  assert.equal((await req(roleQuery('view',leadScope(lp)),lp.actual.cookie)).status,403);
  assert.equal((await req(mgmtPath+'?grant_id='+lp.approved.grant_id,lp.actual.cookie)).status,403);
  assert.equal((await leadEvidence(lc,'managed_shifts','fact')).total,1);
  console.log('LC95_CLEAN4C2A_NATIVE_LEADERSHIP_3_PROFILES_EXACT_BRANCH_REPORTING_SHIFT_FACTS_REVOKE_OK');
  // CLEAN-4C3: one person, one account, one role assignment, two disjoint
  // production areas. Only a scoped requester + independent decision may add
  // the second grant. No duplicate employment or permission union per record.
  assert.equal(preset('PRODUCTION_HEAD').name,'Начальник цеха');
  const areaA=await create(aid.account_id,'org_unit',{code:'C3-A',name:'Учебный участок A QA',kind:'Участок',parent_id:saved.unit_id});
  const areaB=await create(aid.account_id,'org_unit',{code:'C3-B',name:'Учебный участок B QA',kind:'Участок',parent_id:saved.unit_id});
  const areaC=await create(aid.account_id,'org_unit',{code:'C3-C',name:'Чужой производственный участок QA',kind:'Участок',parent_id:saved.unit_id});
  const outsideArea=await create(aid.account_id,'org_unit',{code:'C3-OUTSIDE',name:'Производственная область вне прав заявителя QA',kind:'Участок',parent_id:saved.site});
  await s.lc9ChangeOrgLinks(aid.account_id,admin.user.credential_revision,{command:'classify_branch',unit_id:outsideArea.id,kind:'production',effective_from:saved.day,expected_revision:0,note:'Допустимая классификация за границей гранта заявителя'});
  const master=await leadershipPeople('MASTER','Мастер двух участков QA',areaA.id);
  const aWorker=await leadershipPeople('A-WORKER','Работник участка A QA',areaA.id);
  const bWorker=await leadershipPeople('B-WORKER','Работник участка B QA',areaB.id);
  const cWorker=await leadershipPeople('C-WORKER','Работник чужого участка QA',areaC.id);
  const masterLogin=await issueLead(master,'LINE_MANAGER',unitScope(areaA.id),'c3-master');
  const areaPacket=leadPacket(master,'LINE_MANAGER',unitScope(areaB.id));
  const personAreaOptions=(await ok('lc9/access-requests?mode=mine',head.cookie)).people.find(p=>p.id===master.id);
  assert(personAreaOptions.area_choices.some(x=>x.id===areaB.id));assert(!personAreaOptions.area_choices.some(x=>[saved.unit_id,commercial.id,foreign.id,outsideArea.id].includes(x.id)));
  for(const area of [saved.unit_id,commercial.id,foreign.id]){
   const invalid=await req('lc9/access-request',head.cookie,leadPacket(master,'LINE_MANAGER',unitScope(area)));
   assert.equal(invalid.status,422,await invalid.clone().text());assert.equal((await invalid.json()).error,'Роль, версия или область недоступна для запроса');
  }
  const forbiddenArea=await req('lc9/access-request',head.cookie,leadPacket(master,'LINE_MANAGER',unitScope(outsideArea.id)));
  assert.equal(forbiddenArea.status,403,await forbiddenArea.clone().text());assert.equal((await forbiddenArea.json()).error,'Дополнительная область вне полномочия заявителя');
  const extraRequest=nativeBrowser?await nativeBrowser.requestArea({login:'first-head',password:firstSecrets['first-head'],personId:master.id,roleId:preset('LINE_MANAGER').id,areaId:areaB.id,validTo:areaPacket.valid_to,reason:areaPacket.reason}):await ok('lc9/access-request',head.cookie,areaPacket);
  assert.equal((await req('lc9/access-request',head.cookie,areaPacket)).status,409);
  const requestInfo=(await ok('lc9/access-requests?mode=manage',admin.cookie)).items.find(x=>x.id===extraRequest.id);
  assert.equal(requestInfo.scope_unit,areaB.name??'Учебный участок B QA');assert.equal(requestInfo.scope.unit_id,areaB.id);assert.equal(requestInfo.account.id,masterLogin.account.id);
  assert.equal((await req('lc9/access-request/change',head.cookie,{id:extraRequest.id,expected_revision:extraRequest.rev,command:'approve',note:'Самосогласование области'})).status,403);
  const extraGrant=await ok('lc9/access-request/change',admin.cookie,{id:extraRequest.id,expected_revision:extraRequest.rev,command:'approve',note:'Отдельная явно назначенная область мастера'});
  const areaChoices=async()=> (await ok('center/role-options',masterLogin.actual.cookie)).choices;
  assert.deepEqual((await areaChoices()).map(x=>x.unit_id).sort(),[areaA.id,areaB.id].sort());
  const readPerson=(p)=>req('resources?action=person.read_directory&id='+p.id,masterLogin.actual.cookie);
  for(const p of [aWorker,bWorker])assert.equal((await readPerson(p)).status,200);
  assert.equal((await readPerson(cWorker)).status,404);
  assert.equal((await req(roleQuery('view',{...leadScope(masterLogin),unit_id:areaB.id}),masterLogin.actual.cookie)).status,403);
  // CLEAN-4C3P: fully synthetic workshop and separately managed areas.
  // The actual enterprise structure and personnel are not stored here.
  const shop=await create(aid.account_id,'org_unit',{code:'C3P-SHOP',name:'Учебный цех QA',kind:'Цех',parent_id:saved.unit_id});
  const shopS1=await createShift('C3P-S1','Учебная смена A QA',shop.id),shopS2=await createShift('C3P-S2','Учебная смена B QA',shop.id);
  const shopPerson=await leadershipPeople('C3P-H','Учебный начальник цеха QA',shop.id),shopDirector=await leadershipPeople('C3P-D','Учебный директор производства QA',shop.id);
  const shopP1=await leadershipPeople('C3P-P1','Учебный начальник смены A QA',shop.id,shopS1),shopP2=await leadershipPeople('C3P-P2','Учебный начальник смены B QA',shop.id,shopS2);
  const sh=await issueLead(shopPerson,'PRODUCTION_HEAD',unitScope(shop.id),'c3p-head'),sd=await issueLead(shopDirector,'PRODUCTION_DIRECTOR',unitScope(shop.id),'c3p-director');
  const shopShiftA=await issueLead(shopP1,'SHIFT_HEAD',shiftScope(shopS1),'c3p-shift-a');await issueLead(shopP2,'SHIFT_HEAD',shiftScope(shopS2),'c3p-shift-b');
  const shopDirectorLink=await leadLink(shopPerson,shopDirector);
  await leadLink(shopP1,shopPerson);await leadLink(shopP2,shopPerson);
  const masterRelation={command:'assign_reporting',subject_employment_id:master.employment_id,manager_employment_id:shopPerson.employment_id,kind:'direct',valid_from:saved.day,valid_to:null,note:'Учебная подтверждённая связь отдельных областей'};
  const c3pReportPairs=(await ok('lc9/personnel-links',head.cookie)).production_report_pairs;
  assert(c3pReportPairs.some(x=>x.subject_employment_id===master.employment_id&&x.manager_employment_id===shopPerson.employment_id));
  assert(!c3pReportPairs.some(x=>x.subject_employment_id===cWorker.employment_id&&x.manager_employment_id===shopPerson.employment_id));
  assert.equal((await req('lc9/personnel-links',head.cookie,{...masterRelation,subject_employment_id:cWorker.employment_id})).status,422);
  assert.equal((await req('lc9/personnel-links',sh.actual.cookie,masterRelation)).status,403);
  assert.equal((await req('lc9/personnel-links',head.cookie,{...masterRelation,manager_employment_id:cd.employment_id})).status,422);
  // A grant without the explicit reporting link cannot expand the view.
  for(const x of [sh,sd])assert.deepEqual((await leadView(x)).choice.units.map(u=>u.id),[shop.id]);
  const masterLink=await ok('lc9/personnel-links',head.cookie,masterRelation);
  assert.equal((await req('lc9/personnel-links',head.cookie,masterRelation)).status,409);
  // CLEAN-4D1: a positive SOP/TWI lifecycle in a separate synthetic area.
  // All business facts below are created through the protected HTTP API.
  const localTeacherPerson=await leadershipPeople('D1-INSTR','Учебный инструктор QA',areaB.id);
  const localResponsiblePerson=await leadershipPeople('D1-RESP','Учебный ответственный QA',areaB.id);
  const localTeacher=await issueLead(localTeacherPerson,'INSTRUCTOR',{kind:'assigned'},'d1-instructor');
  const localTeacherAuthor=await grantAuthor(localTeacherPerson);
  const localResponsible=await issueLead(localResponsiblePerson,'LINE_MANAGER',unitScope(areaB.id),'d1-responsible');
  const localLearner=await issueLead(bWorker,'TRAINEE',{kind:'self'},'d1-learner');
  await leadLink(bWorker,localResponsiblePerson);
  const localWork=await create(hid.account_id,'workplace',{unit_id:areaB.id,code:'D1-W',name:'Учебное место QA'});
  const localOp=await ok('directory/change',reviewer.cookie,createOp({...opFields,unit_id:areaB.id,workplace_id:localWork.id,code:'D1-OP',name:'Учебная операция отдельной области QA'}));
  const localAuthority=await ok('mentor/change',reviewer.cookie,{...authority,fields:{...authority.fields,person_id:localTeacherPerson.id,operation_id:localOp.id}});
  const localCtx={...nativeCtx,operation_id:localOp.id};
  const localSopTitle='Учебная инструкция отдельной области QA';
  const localSource=await makeSop(localSopTitle);
  const localOpen=await ok('library/open',localTeacher.actual.cookie,localCtx);
  const localDraft=await ok('library/save',localTeacher.actual.cookie,{request_id:randomUUID(),context:localCtx,expected_revision:localOpen.expected_revision,title:localSopTitle,code:'D1-NATIVE-SOP',observed_at:null,text:localSource.text});
  const localRevision=localDraft.revision_id;
  // The unpublished revision is not a fact or a generic leader card.
  for(const x of [sh,sd])assert.equal((await leadEvidence(x,'production_area_sop','effective',{unit_id:areaB.id})).total,0);
  await ok('library/passport',localTeacher.actual.cookie,{id:localDraft.id,revision_id:localRevision,expected_revision:localDraft.rev,print_format:'portrait',changed_on:saved.day});
  const localDetail=u=>ok('sop-approval/detail?id='+localRevision,u.cookie);
  const localBefore=await localDetail(localTeacher.actual);
  assert(localBefore.can_submit);assert.deepEqual(localBefore.blockers,[]);
  await ok('sop-approval/submit',localTeacher.actual.cookie,{...nativeRoute,revision_id:localRevision,expected_revision:localBefore.document_rev,note:'Учебная публикация отдельной области'});
  const localDecision=async(stage,command='approve')=>{const d=await localDetail(localTeacher.actual);return {revision_id:localRevision,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command,stage,note:'Учебная проверка '+stage}};
  for(const stage of ['safety','engineering','twi','director'])await ok('sop-approval/change',routeActors[stage].cookie,await localDecision(stage));
  const localApproved=await localDetail(reviewer);
  assert(localApproved.impact.can_review);assert.deepEqual(localApproved.impact.scope,[]);
  await ok('sop-approval/impact',reviewer.cookie,{...firstImpact,revision_id:localRevision,round_id:localApproved.round.id,expected_revision:localApproved.document_rev,expected_round_revision:localApproved.round.rev,reason:'Учебная первичная редакция'});
  const localPublish=await localDecision('publish','publish');
  for(const x of [sh,sd])assert([403,404].includes((await req('sop-approval/change',x.actual.cookie,localPublish)).status));
  await ok('sop-approval/change',directorLogin.cookie,localPublish);
  assert.equal((await localDetail(localTeacher.actual)).document_state,'effective');
  const localSkill=(await ok('competency/change',reviewer.cookie,{command:'skill.from_sop',fields:{category_id:skillOptions.categories[0].id,revisions:[{id:localRevision,rev:(await ok('competency/options?kind=skill',reviewer.cookie)).sops.find(r=>r.id===localRevision).rev}]}})).items[0];
  const localTraining=await ok('training/create',reviewer.cookie,{operation_id:localOp.id,trainee_id:bWorker.id,authorization_id:localAuthority.id,revision_id:localRevision,skill_id:localSkill.id,scale_id:trainOptions.scales[0].id,target_level:2,assigned_on:saved.day,due_on:saved.day,reason:'Учебное назначение по действующей инструкции',variant:'classic',method_config:liveConfig,plan_reviewed:true,scenario:'development'});
  const localTrainingDetail=u=>ok('training/detail?id='+localTraining.id,u.cookie);
  const localTrainingChange=async(u,command,fields)=>ok('training/change',u.cookie,{id:localTraining.id,expected_revision:(await localTrainingDetail(u)).rev,command,fields});
  for(const x of [sh,sd]){
   await checkActivity(x,'activity:area:'+areaB.id,'await_approval',1,[[localTraining.id,1]]);
   await checkActivity(x,'activity:area:'+areaB.id,'due_assigned',1,[[localTraining.id,1]]);
   await checkActivity(x,'activity:area:'+areaB.id,'actual_minutes',0);
  }
  // MP-3: the exact native composition owns the two votes. A draft never
  // creates an operational obligation or overdue row for its participants.
  const mp3plan=async u=>ok('calendar/view?mode=plan&from='+saved.day.slice(0,8)+'01&to='+plus(saved.day,30),u.cookie);
  const mp3rows=async(u,id)=>(await mp3plan(u)).items.filter(t=>t.route?.id===id);
  const noWork=async()=>{
   for(const [u,role] of [[localTeacher.actual,'teaching'],[localLearner.actual,'learning']]){
    const p=await mp3plan(u);assert(!p.items.some(x=>x.route?.id===localTraining.id));assert(!p.training_roles[role].items.some(x=>x.id===localTraining.id));
   }
   assert(!(await ok('notifications?limit=50',localLearner.actual.cookie)).items.some(n=>n.route?.id===localTraining.id));
  };
  await noWork();
  const mp3=await ok('training/plan-create',reviewer.cookie,{title:'MP-3 QA · общий план обучения',from:saved.day,to:saved.day,rows:[{id:localTraining.id,rev:localTraining.rev}]});
  const mp3url=(stage,grant=null)=>'training/plan-detail?'+new URLSearchParams({id:mp3.id,stage,...(grant?{grant_id:grant}:{})});
  const voteRows=async(u,stage)=>{const a=await mp3rows(u,mp3.id);assert.equal(a.length,1);assert.equal(a[0].route.stage,stage);assert(a[0].pending&&!a[0].overdue);return a[0]};
  await noWork();await voteRows(localResponsible.actual,'responsible');
  assert.equal((await mp3rows(head,mp3.id)).length,0);
  assert.equal((await req(mp3url('head'),head.cookie)).status,404);
  assert.equal((await req(mp3url('responsible'),localLearner.actual.cookie)).status,404);
  assert.equal((await req('training/plan-approve',head.cookie,{id:mp3.id,kind:'head',note:'Преждевременное решение'})).status,409);
  assert.deepEqual((await ok(mp3url('responsible'),localResponsible.actual.cookie)).rows.map(x=>x.id),[localTraining.id]);
  if(nativeBrowser)await nativeBrowser.approveNativePlan({login:localResponsible.name,password:localResponsible.account.issued_password,id:mp3.id,width:1440,stage:'responsible'});else await ok('training/plan-approve',localResponsible.actual.cookie,{id:mp3.id,kind:'responsible',note:'Первое согласование'});
  await noWork();assert.equal((await localTrainingDetail(localTeacher.actual)).rev,localTraining.rev);
  assert.equal((await mp3rows(localResponsible.actual,mp3.id)).length,0);assert.equal((await req(mp3url('responsible'),localResponsible.actual.cookie)).status,404);
  await voteRows(head,'head');
  // Verify a past due date before the second signature, without moving or
  // mutating the real clock of the test fixture.
  mock.timers.enable({apis:['Date'],now:Date.parse(plus(saved.day,1)+'T12:00:00Z')});
  try{
   for(const [x,role] of [[localTeacher,'teaching'],[localLearner,'learning']]){
    const p=s.calendarWorkspace(x.account.id,x.actual.user.credential_revision,{mode:'plan',from:saved.day.slice(0,8)+'01',to:plus(saved.day,30)});
    assert(!p.items.some(v=>v.route?.id===localTraining.id));assert(!p.training_roles[role].items.some(v=>v.id===localTraining.id));
   }
   assert(!s.notificationFeed(localLearner.account.id,localLearner.actual.user.credential_revision,{filter:'actions',limit:50}).items.some(v=>v.route?.id===localTraining.id));
  }finally{mock.timers.reset()}
  if(nativeBrowser)await nativeBrowser.approveNativePlan({login:'first-head',password:firstSecrets['first-head'],id:mp3.id,width:390,stage:'head'});else await ok('training/plan-approve',head.cookie,{id:mp3.id,kind:'head',note:'Второе согласование'});
  assert.equal((await mp3rows(head,mp3.id)).length,0);assert.equal((await req(mp3url('head'),head.cookie)).status,404);
  for(const [u,role] of [[localTeacher.actual,'teaching'],[localLearner.actual,'learning']]){
   const p=await mp3plan(u);assert.equal(p.items.filter(x=>x.route?.id===localTraining.id&&x.pending).length,1);
   assert.equal(p.training_roles[role].items.filter(x=>x.id===localTraining.id).length,1);assert((await localTrainingDetail(u)).approved);assert.equal((await localTrainingDetail(u)).rev,localTraining.rev+1);
  }
  const learningNotice=(await ok('notifications?limit=50',localLearner.actual.cookie)).items.filter(n=>n.route?.id===localTraining.id&&n.pending);
  assert.equal(learningNotice.length,1);await s.runNotificationBackground();
  assert.deepEqual((await ok('notifications?limit=50',localLearner.actual.cookie)).items.filter(n=>n.route?.id===localTraining.id&&n.pending).map(n=>n.id),[learningNotice[0].id]);
  console.log('LC9_MP3_TWO_VOTES_SAME_ASSIGNMENT_NO_DRAFT_OVERDUE_ONE_NOTICE_OK');
  // MP-4 clarified: both current scoped roles receive a signal at
  // submission, neither receives work until the first atomic claim.
  const remarkAuthor=localLearner.actual,remarkTrainer=reviewer,remarkHead=head;
  const draftRemark=await ok('remarks/begin',remarkAuthor.cookie,{id:randomUUID(),kind:'step',revision_id:localRevision,step:1,workplace_id:null});
  const mp4=await ok('remarks/submit',remarkAuthor.cookie,{id:draftRemark.id,expected_revision:draftRemark.rev,description:'MP-4 QA: уточнить контрольную метку',photo:null});
  const remarkDetail=(u,assignment=null)=>ok('remarks/detail?'+new URLSearchParams({id:mp4.id,...(assignment?{remark_assignment:assignment}:{})}),u.cookie);
  const remarkRows=async u=>(await mp3rows(u,mp4.id)).filter(x=>x.route.type==='remark');
  const remarkNotices=async u=>(await ok('notifications?limit=50',u.cookie)).items.filter(n=>n.route?.id===mp4.id);
  const remarkCommand=(d,command,note=null)=>({id:mp4.id,expected_revision:d.rev,assignment_id:d.routing?.assignment_id??null,command,note,task:null});
  const remarkAssign=(d,account_id,note='Явное назначение разбора')=>({id:mp4.id,expected_revision:d.rev,expected_assignment_id:d.routing?.assignment_id??null,account_id,note});
  const signals=[];
  for(const u of [remarkTrainer,remarkHead]){
   assert((await ok('remarks',u.cookie)).items.some(x=>x.id===mp4.id));
   const d=await remarkDetail(u);assert(d.can_take&&!d.can_assign&&!d.can_review);assert.equal(d.routing.assignment_id,null);assert.equal((await remarkRows(u)).length,0);
   const notices=await remarkNotices(u);assert.equal(notices.length,1);const signal=notices[0];assert.equal(signal.kind,'remark_received');assert(!signal.pending&&!signal.read_at);
   assert.deepEqual(signal.route,{type:'remark',id:mp4.id});signals.push(signal.id);
   assert.equal((await req('remarks/change',u.cookie,remarkCommand(d,'accept','До взятия'))).status,403);
   assert.equal((await req('remarks/assign',u.cookie,remarkAssign(d,u.user.id))).status,403);
  }
  assert.notEqual(signals[0],signals[1]);
  assert.equal((await req('remarks/change',remarkAuthor.cookie,remarkCommand(mp4,'take'))).status,403);
  assert.equal((await req('remarks/assign',remarkAuthor.cookie,remarkAssign(mp4,remarkHead.user.id))).status,403);
  assert.equal((await req('remarks/detail?id='+mp4.id,lch.actual.cookie)).status,404);
  assert(!(await ok('remarks',lch.actual.cookie)).items.some(x=>x.id===mp4.id));
  assert.equal((await remarkNotices(lch.actual)).length,0);
  assert.equal((await req('notifications/resolve?id='+signals[0],remarkHead.cookie)).status,404);
  const staleHead=await remarkDetail(remarkHead),initialTrainer=await remarkDetail(remarkTrainer);
  const takenRemark=nativeBrowser?await nativeBrowser.inspectRemarkIntake({login:'ordinary-twi-1',password:trainer.account.issued_password,id:mp4.id,width:1440,claim:true}):await ok('remarks/change',remarkTrainer.cookie,remarkCommand(initialTrainer,'take'));
  assert.equal(takenRemark.state,'review');assert.equal(takenRemark.reviewer_history.length,1);
  assert(takenRemark.routing.mine&&takenRemark.routing.assignment_id);
  assert.equal((await req('remarks/change',remarkHead.cookie,remarkCommand(staleHead,'take'))).status,409);
  const headView=await remarkDetail(remarkHead);assert(headView.routing.name&&!headView.can_take&&!headView.can_review&&!headView.can_assign);
  assert.equal((await req('remarks/assign',remarkHead.cookie,remarkAssign(headView,remarkHead.user.id))).status,403);
  assert.equal((await req('remarks/change',remarkHead.cookie,remarkCommand(headView,'accept','Чужое решение'))).status,403);
  assert.equal((await req('remarks/detail?id='+mp4.id+'&remark_assignment='+takenRemark.routing.assignment_id,remarkHead.cookie)).status,404);
  const active=(await remarkRows(remarkTrainer)).filter(x=>x.pending);assert.equal(active.length,1);assert.equal(active[0].route.remark_assignment,takenRemark.routing.assignment_id);
  assert.equal((await remarkRows(remarkHead)).length,0);assert.equal((await remarkRows(remarkAuthor)).length,0);
  for(const [i,u] of [remarkTrainer,remarkHead].entries()){const notices=await remarkNotices(u);assert.equal(notices.length,1);assert.equal(notices[0].id,signals[i]);assert(!notices[0].pending)}
  if(nativeBrowser)await nativeBrowser.inspectRemarkIntake({login:'first-head',password:firstSecrets['first-head'],id:mp4.id,width:320,state:'review',responsible:headView.routing.name});
  else await ok('notifications/read',remarkHead.cookie,{id:signals[1]});
  assert.equal((await remarkRows(remarkTrainer)).filter(x=>x.pending).length,1);assert.equal((await remarkRows(remarkHead)).length,0);
  assert.equal((await remarkDetail(remarkAuthor)).state,'review');
  const decisionReason='Уточнить изображение при плановом пересмотре';
  const decidedRemark=nativeBrowser?await nativeBrowser.resolveNativeRemark({login:'ordinary-twi-1',password:trainer.account.issued_password,id:mp4.id,width:390,command:'accept',reason:decisionReason}):await ok('remarks/change',remarkTrainer.cookie,remarkCommand(takenRemark,'accept',decisionReason));
  assert.equal(decidedRemark.state,'accepted');assert.equal(decidedRemark.task,null);
  const authorRemark=await remarkDetail(remarkAuthor);assert.equal(authorRemark.state,'accepted');assert.equal(authorRemark.revision_id,localRevision);assert.equal(authorRemark.step,1);assert(authorRemark.history.some(x=>x.command==='accept'&&x.note===decisionReason));
  const observer=await remarkDetail(remarkHead);assert.equal(observer.state,'accepted');assert.equal(observer.routing.name,headView.routing.name);assert(observer.history.some(x=>x.command==='accept'&&x.note===decisionReason));assert(!observer.can_review);
  assert.equal((await remarkRows(remarkAuthor)).filter(x=>!x.pending).length,1);assert.equal((await remarkRows(remarkTrainer)).filter(x=>x.pending).length,0);assert.equal((await remarkRows(remarkHead)).length,0);
  assert((await remarkNotices(remarkAuthor)).some(n=>n.kind==='remark_accepted'));
  if(nativeBrowser)await nativeBrowser.inspectRemarkIntake({login:'first-head',password:firstSecrets['first-head'],id:mp4.id,width:390,state:'accepted',responsible:headView.routing.name,reason:decisionReason});
  assert.equal((await localDetail(localTeacher.actual)).document_state,'effective');
  console.log('LC9_MP4_TWO_SCOPED_SIGNALS_FIRST_CLAIM_SINGLE_PLAN_OBSERVER_AUTHOR_OK');
  const localStage=liveStages[0];
  await localTrainingChange(localTeacher.actual,'stage',{stage_code:localStage.code,held_at:saved.day+'T01:00',duration_minutes:10,result:'completed',notes:'Учебная регистрация этапа',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:localStage.phase==='practice'?'independent':localStage.phase==='support'?'assigned':localStage.phase==='followup'?'conforms':'ready',step_position:null,next_action:'',summary:null}});
  const localPending=(await localTrainingDetail(localLearner.actual)).participation.pending;
  assert.equal(localPending.length,1);
  await localTrainingChange(localLearner.actual,'confirm_participation',{fact_ids:localPending,note:'Учебное подтверждение участия'});
  const localTrainingState=(await localTrainingDetail(localLearner.actual)).state;
  assert.equal(localTrainingState,'in_progress');
  for(const x of [sh,sd]){
   await checkActivity(x,'activity:area:'+areaB.id,'await_approval',0);
   await checkActivity(x,'activity:area:'+areaB.id,'actual_attempts',1,[[localTraining.id,1]]);
   await checkActivity(x,'activity:area:'+areaB.id,'actual_minutes',10,[[localTraining.id,10]]);
   await checkActivity(x,'activity:area:'+areaB.id,'due_completed',0);
   await checkActivity(x,'activity:area:'+areaA.id,'actual_minutes',0);
   assert([403,404].includes((await req('training/detail?id='+localTraining.id,x.actual.cookie)).status));
   assert([403,404].includes((await req('sop-approval/detail?id='+localRevision,x.actual.cookie)).status));
  }
  const checkProductionAreas=async(expected,absent)=>{
   for(const x of [sh,sd]){
    const view=await leadView(x);
    assert.deepEqual(view.choice.units.map(u=>u.id).sort(),[shop.id,...expected.map(a=>a.unit)].sort());
    assert.equal(sectionState(view,'production_masters','fact'),expected.length?1:0);
    const masters=(await leadEvidence(x,'production_masters','fact')).items;
    assert.deepEqual(masters.map(a=>a.person_id),expected.length?[master.id]:[]);
    if(expected.length)assert.deepEqual(masters.map(a=>a.source),[{type:'reporting',id:masterLink.id}]);
    const areas=(await leadEvidence(x,'production_areas','fact')).items;
    assert.deepEqual(areas.map(a=>[a.unit_id,a.source.id]).sort(),expected.map(a=>[a.unit,a.grant]).sort());
    assert.equal(new Set(areas.map(a=>a.unit_id)).size,expected.length);
    assert.deepEqual((await leadEvidence(x,'managed_shifts','fact')).items.map(a=>a.source.id).sort(),[shopS1.binding,shopS2.binding].sort());
    assert.deepEqual((await leadEvidence(x,'shift_staff')).items.map(a=>a.person_id).sort(),[shopP1.id,shopP2.id].sort());
    for(const a of expected){
     const rows=(await leadEvidence(x,'production_area_staff','fact',{unit_id:a.unit})).items;
     assert.deepEqual(rows.map(z=>z.person_id).sort(),a.people.slice().sort());
     assert(rows.every(z=>z.detail==='График 5/2 · без смены'&&z.source.type==='employment'&&z.route===null));
     assert.equal((await leadEvidence(x,'production_masters','fact',{unit_id:a.unit})).total,1);
     assert.equal((await leadEvidence(x,'managed_shifts','',{unit_id:a.unit})).total,0);
     assert.deepEqual((await leadEvidence(x,'production_area_sop','effective',{unit_id:a.unit})).items.map(r=>r.source.id),a.sop?[a.sop]:[],'Effective SOP must be exact');
     assert.deepEqual((await leadEvidence(x,'production_area_training','',{unit_id:a.unit})).items.map(r=>r.source.id),a.training?[a.training]:[],'Training source must be exact');
     const expectedMinutes=a.training?10:0;
     await checkActivity(x,'activity:area:'+a.unit,'actual_minutes',expectedMinutes,a.training?[[a.training,10]]:[],{unit_id:a.unit});
     assert(!(await leadView(x,{unit_id:a.unit})).activity.some(z=>z.cohort.kind==='shift'));

    }
    for(const u of absent){
     assert.equal((await req(roleQuery('view',{...leadScope(x),unit_id:u}),x.actual.cookie)).status,403);
     assert.equal((await req(roleQuery('evidence',{...leadScope(x),unit_id:u},{section:'production_area_staff',status:'fact'}),x.actual.cookie)).status,403);
     assert.equal((await req(roleQuery('evidence',leadScope(x),{section:'activity:area:'+u,status:'actual_minutes'}),x.actual.cookie)).status,404);
    }
    // Read projection cannot add generic person, training or signing access.
    assert.deepEqual((await ok('session',x.actual.cookie)).user.permissions.sort(),['lc9.leadership.manage','lc9.leadership.read']);
    assert([403,404].includes((await req('resources?action=person.read_directory&id='+aWorker.id,x.actual.cookie)).status));
    assert([403,404].includes((await req('sop-approval/detail?id='+nativeRevision,x.actual.cookie)).status));
    assert([403,404].includes((await req('sop-approval/change',x.actual.cookie,{...publication,expected_revision:finalNative.document_rev,expected_round_revision:finalNative.round.rev})).status));
   }
  };
  const expectedA={unit:areaA.id,grant:masterLogin.approved.grant_id,people:[master.id,aWorker.id]},expectedB={unit:areaB.id,grant:extraGrant.grant_id,people:[bWorker.id,localTeacherPerson.id,localResponsiblePerson.id],sop:localRevision,training:localTraining.id};
  await checkProductionAreas([expectedA,expectedB],[areaC.id,commercial.id,outsideArea.id,saved.unit_id]);
  assert.deepEqual((await leadEvidence(sd,'production_leaders','fact')).items.map(a=>a.source.id),[shopDirectorLink.id]);
  const beforeProductionStamps=await Promise.all([sh,sd].map(async x=>(await ok('session',x.actual.cookie)).user.access_stamp));
  if(nativeBrowser)await nativeBrowser.inspectLeadership([sh,sd].map((x,i)=>({login:x.name,password:x.account.issued_password,grantId:x.approved.grant_id,title:i?'Дашборд директора производства':'Дашборд начальника цеха',bindingId:shopS1.binding,bindingIds:[shopS1.binding,shopS2.binding],trainingId:null,mobile:!!i,areaUnitIds:[shop.id,areaA.id,areaB.id],areaGrantIds:[expectedA.grant,expectedB.grant],masterId:master.id,filterArea:areaB.id,areaStaffIds:expectedB.people,activityCase:{id:'activity:area:'+areaB.id,metric:'actual_minutes',value:10,sourceId:localTraining.id}})));
  const beforeMaster=(await ok('session',masterLogin.actual.cookie)).user;let masterStamp=beforeMaster.access_stamp;
  const expectedContexts=[[masterLogin.approved.grant_id,areaA.id],[extraGrant.grant_id,areaB.id]].sort();
  assert.deepEqual(beforeMaster.lc9_navigation.contexts.map(x=>[x.grant_id,x.unit_id]).sort(),expectedContexts);
  for(const x of beforeMaster.lc9_navigation.contexts)assert.deepEqual(x.actions,['center.read','mentoring.view']);
  const dashboardPacket=(id,rev)=>({person_id:beforeMaster.person_id,route:'center.read',grant_id:id,expected_revision:rev,note:'Назначение основного кабинета администратором',confirmed:true});
  assert.equal((await req('lc9/admin-dashboard-setting',masterLogin.actual.cookie,dashboardPacket(extraGrant.grant_id,0))).status,403);
  assert.equal((await req('lc9/admin-dashboard-setting',admin.cookie,dashboardPacket(sh.approved.grant_id,0))).status,422);
  const dashboardConfigured=await ok('lc9/admin-dashboard-setting',admin.cookie,dashboardPacket(extraGrant.grant_id,0));assert.equal(dashboardConfigured.rev,1);
  const dashboardChosen=(await ok('session',masterLogin.actual.cookie)).user;assert.equal(dashboardChosen.lc9_navigation.dashboard_assignments['center.read'].grant_id,extraGrant.grant_id);assert.deepEqual(dashboardChosen.permissions,beforeMaster.permissions);assert.deepEqual(dashboardChosen.workspace_actions,beforeMaster.workspace_actions);assert.notEqual(dashboardChosen.access_stamp,beforeMaster.access_stamp);
  assert.equal((await req('lc9/admin-dashboard-setting',admin.cookie,dashboardPacket(null,0))).status,409);
  const dashboardRestored=await ok('lc9/admin-dashboard-setting',admin.cookie,dashboardPacket(null,1));assert.equal(dashboardRestored.rev,2);assert.deepEqual(dashboardRestored.grants,{});masterStamp=(await ok('session',masterLogin.actual.cookie)).user.access_stamp;
  const revokeArea=async()=>assert.equal((await ok('lc9/admin-revoke',admin.cookie,{grant_id:extraGrant.grant_id,expected_policy_revision:preset('LINE_MANAGER').policy_revision,note:'Отзывается только вторая область',confirmed:true})).state,'revoked');
  if(nativeBrowser)await nativeBrowser.inspectContextSwitch({login:masterLogin.name,password:masterLogin.account.issued_password,a:{grantId:masterLogin.approved.grant_id,unit:areaA.id},b:{grantId:extraGrant.grant_id,unit:areaB.id},revoke:revokeArea});
  else await revokeArea();
  assert.deepEqual((await ok('session',masterLogin.actual.cookie)).user.lc9_navigation.contexts.map(x=>[x.grant_id,x.unit_id]),[[masterLogin.approved.grant_id,areaA.id]]);
  assert.equal((await req(roleQuery('view',{...leadScope(masterLogin),grant_id:extraGrant.grant_id}),masterLogin.actual.cookie)).status,404);
  console.log('LC95_CLEAN4D2B_NATIVE_CONTEXT_EXACT_GRANT_AND_REVOKE_OK');
  assert.deepEqual((await areaChoices()).map(x=>x.unit_id),[areaA.id]);assert.equal((await readPerson(aWorker)).status,200);assert.equal((await readPerson(bWorker)).status,404);assert.equal((await readPerson(cWorker)).status,404);
  assert.notEqual((await ok('session',masterLogin.actual.cookie)).user.access_stamp,masterStamp);
  await checkProductionAreas([expectedA],[areaB.id,areaC.id,commercial.id,outsideArea.id]);
  for(const [i,x] of [sh,sd].entries())assert.notEqual((await ok('session',x.actual.cookie)).user.access_stamp,beforeProductionStamps[i]);
  // A new disjoint area can be independently approved after the first
  // extra grant was revoked; reclassification must stop it on every read.
  const changedAreaRequest=await ok('lc9/access-request',head.cookie,leadPacket(master,'LINE_MANAGER',unitScope(areaC.id)));
  const changedAreaGrant=await ok('lc9/access-request/change',admin.cookie,{id:changedAreaRequest.id,expected_revision:changedAreaRequest.rev,command:'approve',note:'Отдельная область для проверки изменения ветки'});
  assert.equal((await readPerson(cWorker)).status,200);
  assert.deepEqual((await areaChoices()).map(x=>x.unit_id).sort(),[areaA.id,areaC.id].sort());
  const beforeBranchChange=(await ok('session',masterLogin.actual.cookie)).user.access_stamp;
  await s.lc9ChangeOrgLinks(aid.account_id,admin.user.credential_revision,{command:'classify_branch',unit_id:areaC.id,kind:'commercial',effective_from:saved.day,expected_revision:0,note:'Изменение унаследованной ветки после подтверждения области'});
  assert.equal((await readPerson(cWorker)).status,404);assert.equal((await readPerson(aWorker)).status,200);
  assert.deepEqual((await areaChoices()).map(x=>x.unit_id),[areaA.id]);
  assert.notEqual((await ok('session',masterLogin.actual.cookie)).user.access_stamp,beforeBranchChange);
  assert.equal((await ok('lc9/admin-revoke',admin.cookie,{grant_id:changedAreaGrant.grant_id,expected_policy_revision:preset('LINE_MANAGER').policy_revision,note:'Закрыть утратившую основание область',confirmed:true})).state,'revoked');
  console.log('LC95_CLEAN4C3_QA1_NATIVE_INVALID_SCOPE_FORBIDDEN_AREA_AND_CHANGED_BRANCH_OK');
  const restoredBRequest=await ok('lc9/access-request',head.cookie,areaPacket);
  const restoredB=await ok('lc9/access-request/change',admin.cookie,{id:restoredBRequest.id,expected_revision:restoredBRequest.rev,command:'approve',note:'Отдельное повторное назначение области B'});
  const expectedB2={...expectedB,grant:restoredB.grant_id};
  await checkProductionAreas([expectedA,expectedB2],[areaC.id,commercial.id,outsideArea.id]);
  const beforePrimaryStamps=await Promise.all([sh,sd].map(async x=>(await ok('session',x.actual.cookie)).user.access_stamp));
  await revokeLead(masterLogin);
  assert.equal((await readPerson(aWorker)).status,404);assert.equal((await readPerson(bWorker)).status,200);
  assert.deepEqual((await areaChoices()).map(a=>a.unit_id),[areaB.id]);
  await checkProductionAreas([expectedB2],[areaA.id,areaC.id,commercial.id,outsideArea.id]);
  for(const [i,x] of [sh,sd].entries())assert.notEqual((await ok('session',x.actual.cookie)).user.access_stamp,beforePrimaryStamps[i]);
  if(nativeBrowser)await nativeBrowser.inspectLeadership([{login:sh.name,password:sh.account.issued_password,grantId:sh.approved.grant_id,title:'Дашборд начальника цеха',bindingId:shopS1.binding,bindingIds:[shopS1.binding,shopS2.binding],trainingId:null,mobile:true,areaUnitIds:[shop.id,areaB.id],areaGrantIds:[expectedB2.grant],masterId:master.id,filterArea:areaB.id,areaStaffIds:expectedB.people,activityCase:{id:'activity:area:'+areaB.id,metric:'actual_minutes',value:10,sourceId:localTraining.id}}]);
  // Personal agenda rights are separate. A task to the workshop head cannot
  // be inherited by a master through a read-only reporting projection.
  const shopSelf=await ok('lc9/access-request',head.cookie,leadPacket(shopPerson,'EMPLOYEE',{kind:'self'}));
  await ok('lc9/access-request/change',admin.cookie,{id:shopSelf.id,expected_revision:shopSelf.rev,command:'approve',note:'Личный доступ к своим поручениям'});
  const shopTaskTitle='Учебная проверка собственного поручения QA';
  const shopTask=await manage(sd,'create_task',{request_id:randomUUID(),owner_id:shopPerson.id,owner_grant_id:sh.approved.grant_id,title:shopTaskTitle,due_on:saved.day,priority:'normal'});
  assert.equal((await planTask(sh,shopTask.id)).length,1);assert.equal((await planTask(sh,shopTask.id,'calendar')).length,1);assert.equal((await taskNotices(sh,shopTask.id)).length,1);
  assert([403,404].includes((await req('tasks/detail?id='+shopTask.id,masterLogin.actual.cookie)).status));
  assert.equal((await taskNotices(masterLogin,shopTask.id)).length,0);
  assert([403,404].includes((await req('calendar/view?mode=plan&person_id='+master.id+'&'+period,sh.actual.cookie)).status));
  if(nativeBrowser)await nativeBrowser.inspectOwnTask({login:sh.name,password:sh.account.issued_password,id:shopTask.id,title:shopTaskTitle,day:saved.day});
  console.log('LC95_CLEAN4D1_NATIVE_EXACT_AREA_PUBLISHED_SOP_TWI_FACT_CONTRIBUTIONS_AND_REVOKE_OK');
  console.log('LC95_CLEAN4C3P_NATIVE_PRODUCTION_MASTER_DEDUP_TWO_INDEPENDENT_AREA_REVOCATIONS_NO_SHIFT_OR_RIGHTS_UNION_OK');
  // Commercial director -> complex/warehouse manager -> shift head. An
  // independent line-manager grant is required at every intermediate node.
  // Keep the commercial names and hierarchy, using the existing controlled
  // organizational types (Enterprise / Workshop / Section / Service / Group).
  // Branch classification and reporting, not free-text kinds, confer access.
  const complex=await create(aid.account_id,'org_unit',{code:'C3-COMPLEX',name:'Коммерческий комплекс QA',kind:'Служба',parent_id:commercial.id});
  const warehouse=await create(aid.account_id,'org_unit',{code:'C3-WAREHOUSE',name:'Склад QA',kind:'Участок',parent_id:complex.id});
  const warehouseShift=await createShift('C3-W1','Смена склада QA',warehouse.id);
  const complexManager=await leadershipPeople('COMPLEX','Руководитель комплекса QA',complex.id);
  const warehouseManager=await leadershipPeople('WAREHOUSE','Руководитель склада QA',warehouse.id);
  const warehouseHead=await leadershipPeople('WH-SHIFT','Начальник смены склада QA',warehouse.id,warehouseShift);
  const cm=await issueLead(complexManager,'LINE_MANAGER',unitScope(complex.id),'c3-complex');
  const wm=await issueLead(warehouseManager,'LINE_MANAGER',unitScope(warehouse.id),'c3-warehouse');
  const wh=await issueLead(warehouseHead,'SHIFT_HEAD',shiftScope(warehouseShift),'c3-warehouse-shift');
  assert((await mgmt(lc)).candidates.some(x=>x.employment_id===complexManager.employment_id&&x.grant_id===cm.approved.grant_id));
  const cmLink=await manage(lc,'assign_direct',{employment_id:complexManager.employment_id,subject_grant_id:cm.approved.grant_id,valid_to:plus(saved.day,15),note:'Штатная связь коммерческого директора с комплексом'});
  const wmLink=await leadLink(warehouseManager,complexManager),whLink=await leadLink(warehouseHead,warehouseManager);
  assert.deepEqual((await leadEvidence(lc,'commercial_leaders','fact')).items.map(x=>x.source.id).sort(),[cmLink.id,wmLink.id].sort());
  assert.deepEqual((await leadEvidence(lc,'shift_leaders','fact')).items.map(x=>x.source.id).sort(),[commercialLink.id,whLink.id].sort());
  assert.deepEqual((await leadEvidence(lc,'managed_shifts','fact')).items.map(x=>x.source.id).sort(),[cs.binding,warehouseShift.binding].sort());
  assert(!((await leadEvidence(lc,'shift_staff')).items.some(x=>[complexManager.id,warehouseManager.id].includes(x.person_id))),'5/2 managers are not shift staff');
  assert(!(await mgmt(lc)).recipients.some(x=>x.person_id===warehouseManager.id),'Indirect manager is not a direct task recipient');
  const personalCM=await ok('lc9/access-request',head.cookie,leadPacket(complexManager,'EMPLOYEE',{kind:'self'}));
  await ok('lc9/access-request/change',admin.cookie,{id:personalCM.id,expected_revision:personalCM.rev,command:'approve',note:'Отдельный личный доступ руководителя комплекса'});
  const commercialTask=await manage(lc,'create_task',{request_id:randomUUID(),owner_id:complexManager.id,owner_grant_id:cm.approved.grant_id,title:'Проверить обеспечение склада действующими СОП',due_on:saved.day,priority:'normal'});
  assert.equal((await planTask(cm,commercialTask.id)).length,1);assert.equal((await taskNotices(cm,commercialTask.id)).length,1);
  assert.equal((await req(roleQuery('view',{...leadScope(lc),unit_id:areaB.id}),lc.actual.cookie)).status,403);
  if(nativeBrowser)await nativeBrowser.inspectLeadership([{login:lc.name,password:lc.account.issued_password,grantId:lc.approved.grant_id,title:'Дашборд коммерческого директора',bindingId:warehouseShift.binding,bindingIds:[cs.binding,warehouseShift.binding],trainingId:null,mobile:true}]);
  const commercialStamp=(await ok('session',lc.actual.cookie)).user.access_stamp;
  await revokeLead(wm);
  assert.deepEqual((await leadEvidence(lc,'commercial_leaders','no_fact')).items.map(x=>x.source.id),[wmLink.id]);
  assert.deepEqual((await leadEvidence(lc,'managed_shifts','fact')).items.map(x=>x.source.id),[cs.binding]);
  assert.notEqual((await ok('session',lc.actual.cookie)).user.access_stamp,commercialStamp);
  assert.equal((await leadEvidence(lc,'leadership_tasks','open')).items[0].source.id,commercialTask.id);
  console.log('LC95_CLEAN4C3_NATIVE_TWO_AREAS_INDEPENDENT_REVOKE_AND_COMMERCIAL_CHAIN_OK');
  // CLEAN-4C4: the existing portal role does not acquire ROI automatically.
  // Local owner appoints a distinct protected, finite capability to the
  // same person. All economic writes below use real authenticated HTTP.
  const roiRequest=ownerRequest('twi_effect_planner',tid.person_id,saved.site);
  const initialPortalGrant=tid.grants.find(g=>g.key==='twi_portal_head').grant_id;
  assert.equal((await req('roi/options',combinedRegistrar.cookie)).status,403);
  assert.equal((await req('lc9/owner-work-appointment',admin.cookie,roiRequest)).status,404);
  assert(!(await ok('lc9/access-requests?mode=mine',head.cookie)).roles.some(r=>r.code==='LC81_TWI_TWI_EFFECT_PLANNER'));
  await assert.rejects(async()=>s.lc9OwnerWorkAppointment(roiRequest),reject(403));
  await stop();await boot({ownerMaintenance:true});
  await assert.rejects(s.lc9OwnerWorkAppointment({...roiRequest,scope_unit_id:saved.unit_id}),reject(422));
  await assert.rejects(s.lc9OwnerWorkAppointment({...roiRequest,valid_to:null}),reject(422));
  await assert.rejects(s.lc9OwnerWorkAppointment({...roiRequest,person_id:registrarPerson.id}),reject(403));
  await assert.rejects(s.lc9OwnerWorkAppointment({...roiRequest,person_id:aid.person_id}),reject(403));
  await assert.rejects(s.lc9OwnerWorkAppointment(ownerRequest('twi_portal_head',emp.id,saved.site)),reject(409));
  const effectGrant=await s.lc9OwnerWorkAppointment(roiRequest);
  assert.equal(effectGrant.account_id,tid.account_id);
  await assert.rejects(s.lc9OwnerWorkAppointment(roiRequest),reject(409));
  await stop();await boot({});
  admin=await login('first-admin');head=await login('first-head');
  let roiUser=await login('first-twi',newer);
  assert(roiUser.user.permissions.includes('roi.create')&&roiUser.user.workspace_actions.includes('roi.read'));
  assert(!roiUser.user.permissions.some(k=>k.startsWith('roi.fact.')||k.startsWith('sop.approval.')||k==='lc9.access.admin'));
  assert.equal((await req('roi/options',admin.cookie)).status,403);
  assert.equal((await req('roi/options',head.cookie)).status,403);
  assert.equal((await req('lc9/admin-revoke',admin.cookie,{grant_id:effectGrant.grant_id,expected_policy_revision:effectGrant.policy_revision,note:'Обход защищённой выдачи',confirmed:true})).status,403);
  const roiOptions=await ok('roi/options',roiUser.cookie);
  assert(roiOptions.actions.some(x=>x.id===leadTask.id&&x.unit_id===saved.unit_id));
  const planEffect={annualGross:1000,investment:200,annualCost:100};
  const roiPacket={study_id:null,action_id:leadTask.id,owner_id:other.id,unit_id:saved.unit_id,currency:'RUB',method:'direct',title:'Учебный эффект TWI',plan:planEffect,plan_basis:'Обезличенный расчёт по мероприятию',review_due:plus(saved.day,30)};
  const effect=await ok('roi/create',roiUser.cookie,roiPacket);
  // Used sources are removed from the options before domain create, so the
  // existing protected endpoint deliberately reports unavailable source (403).
  const duplicateEffect=await req('roi/create',roiUser.cookie,roiPacket);assert.equal(duplicateEffect.status,403,await duplicateEffect.clone().text());assert.equal((await duplicateEffect.json()).error,'Источник, подразделение или ответственный недоступны');
  assert(!(await ok('roi/options',roiUser.cookie)).actions.some(x=>x.id===leadTask.id));
  const effectDetail=()=>ok('roi/detail?id='+effect.id,roiUser.cookie);
  const reportUrl='center/view?kind=analytics.read&unit_id='+saved.unit_id+'&'+period;
  const firstEffect=await effectDetail();assert.equal(firstEffect.plan.result.roi,350);assert(!firstEffect.actual);assert(firstEffect.cap.plan&&firstEffect.cap.measure&&!firstEffect.cap.fact);
  const initialReport=await ok(reportUrl,roiUser.cookie);assert.equal(initialReport.metrics.find(m=>m.id==='effect_pending').value,1);assert.deepEqual(initialReport.currencies,[]);
  const reportEvidence=await ok('center/evidence?kind=analytics.read&unit_id='+saved.unit_id+'&'+period+'&id=effect_pending&offset=0',roiUser.cookie);
  assert.deepEqual(reportEvidence.items.map(x=>x.route),[{type:'roi',id:effect.id}]);
  if(nativeBrowser)await nativeBrowser.inspectReportLink({login:'first-twi',password:newer,id:effect.id,unitId:saved.unit_id,day:saved.day});
  const changedEffect=await ok('roi/change',roiUser.cookie,{id:effect.id,expected_revision:effect.rev,command:'plan',fields:{plan:{...planEffect,annualGross:1200},plan_basis:'Уточнённый расчёт'}});
  const measured=await ok('roi/measure',roiUser.cookie,{id:effect.id,expected_revision:changedEffect.rev,inputs:{...planEffect,annualGross:1200},evidence:'Проверенное самостоятельное мероприятие',action_ids:[leadTask.id]});
  assert.equal((await req('roi/change',roiUser.cookie,{id:effect.id,expected_revision:measured.rev,command:'fact.create',fields:{period_from:saved.day,period_to:saved.day,gross_minor:120000,recurring_minor:10000,investment_minor:20000,evidence:'Запрещённая регистрация'}})).status,403);
  const target=await ok('roi/change',roiUser.cookie,{id:effect.id,expected_revision:measured.rev,command:'target',fields:{from:saved.day,to:plus(saved.day,30),target_minor:50000,basis:'Плановая цель, не денежный факт'}});
  const finalEffect=await effectDetail();assert.equal(finalEffect.rev,target.rev);assert(finalEffect.actual.current);assert.equal(finalEffect.actual.result.roi,450);assert.equal(finalEffect.targets.length,1);assert.equal(finalEffect.targets[0].actual_minor,null);assert.deepEqual(finalEffect.facts,[]);assert(!finalEffect.cap.fact);
  const finalReport=await ok(reportUrl,roiUser.cookie);assert.equal(finalReport.metrics.find(m=>m.id==='effect_pending').value,0);assert.equal(finalReport.metrics.find(m=>m.id==='effect_facts').value,0);assert.deepEqual(finalReport.currencies,[]);
  // Complete the missing catalogue profiles through the normal live queue.
  // Late issuance preserves the earlier exact cohort assertions.
  const extraCases=[];
  for(const [key,right] of [['HR','person.read_directory'],['CHANGE_AGENT','analytics.read'],['OBSERVER','center.read']]){
   const t={key,right,scope:{kind:'unit_tree',unit_id:saved.unit_id}};
   const profile=(await ok('lc9/access-requests?mode=mine',head.cookie)).roles.find(r=>r.code==='LC81_TWI_'+key);assert(profile,key);assert.deepEqual(profile.scopes,['unit_tree']);
   const person=await s.changeDirectory(hid.account_id,head.user.credential_revision,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'QA6-'+key,display_name:'Учебный профиль '+key,unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null},initial:{valid_from:saved.day,mode:'day_5_2',workplace_ids:[work.id],reason:'Изолированная проверка штатной роли'}});
   const packet={person_id:person.id,employment_id:person.employment_id,role_id:profile.id,expected_policy_revision:profile.policy_revision,scope:t.scope,valid_to:plus(saved.day,30),reason:'Приёмка точного штатного профиля'};
   assert.equal((await req('lc9/access-request',head.cookie,{...packet,scope:{kind:'unit_tree',unit_id:foreign.id}})).status,422,key);
   assert.equal((await req('lc9/access-request',head.cookie,{...packet,scope:{kind:'self'}})).status,422,key);
   const request=await ok('lc9/access-request',head.cookie,packet);
   assert.equal((await req('lc9/access-request/change',head.cookie,{id:request.id,expected_revision:request.rev,command:'approve',note:'Самосогласование'})).status,403,key);
   const name='qa6-'+key.toLowerCase().replaceAll('_','-');
   const account=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:request.rev,command:'create_account',login:name,note:'Личный вход QA'});
   const pending=(await ok('lc9/access-requests?mode=manage',admin.cookie)).items.find(v=>v.id===request.id);
   const approved=await ok('lc9/access-request/change',admin.cookie,{id:request.id,expected_revision:pending.rev,command:'approve',note:'Независимое подтверждение точной роли'});assert.equal(approved.state,'approved');
   const actual=await login(name,account.issued_password);assert(actual.user.permissions.includes(right),key);
   assert.deepEqual(actual.user.lc9_navigation.profiles.map(p=>p.code),['LC81_TWI_'+key]);
   assert(!actual.user.permissions.some(k=>k.startsWith('sop.approval.')||k.startsWith('roi.')||k==='lc9.access.admin'||k==='lc9.access.request'),key);
   assert.equal((await req('resources?action=org.read&id='+saved.unit_id,actual.cookie)).status,200,key);
   assert.equal((await req('resources?action=org.read&id='+foreign.id,actual.cookie)).status,404,key);
   assert(Array.isArray((await ok('center/view?kind=analytics.read&unit_id='+saved.unit_id+'&'+period,actual.cookie)).metrics));
   assert.equal((await req('center/view?kind=analytics.read&unit_id='+foreign.id+'&'+period,actual.cookie)).status,403,key);
   assert.equal((await req('roi/options',actual.cookie)).status,403,key);
   assert.equal((await req('lc9/native-menu',actual.cookie)).status,403,key);
   assert.equal((await req('history/options',actual.cookie)).status,404,key);
   issued.push({t,profile,person,account,actual,approved});extraCases.push({name,account,actual,key});
  }
  console.log('LC95_CLEAN6_NATIVE_HR_CHANGE_AGENT_OBSERVER_REAL_REQUEST_SCOPE_OK');
  // One-year report window on the existing clean fixture, not a fabricated
  // year of accumulated facts or a claim of production throughput.
  const annualQuery='center/view?kind=analytics.read&unit_id='+saved.unit_id+'&from='+plus(saved.day,-364)+'&to='+saved.day;
  const mixedReaders=[roiUser,...extraCases.map(x=>x.actual)],readStarted=Date.now();
  for(let i=0;i<3;i++){
   const reports=await Promise.all(mixedReaders.map(u=>ok(annualQuery,u.cookie)));
   for(const r of reports)assert(Array.isArray(r.metrics)&&!r.metrics.some(m=>m.id.startsWith('prep_')||m.id==='supplements_draft'));
  }
  console.log('LC95_CLEAN6_NATIVE_YEAR_WINDOW_MIXED_READ_SMOKE_OK',mixedReaders.length*3,Date.now()-readStarted);
  let releaseCases=null;
  if(nativeBrowser){
   await nativeBrowser.inspectEffect({login:'first-twi',password:newer,id:effect.id,title:roiPacket.title});
   const matrixCases=[
    {login:'first-admin',password:firstSecrets['first-admin'],profiles:['ACCESS_ADMIN','REFERENCE_ADMIN']},
    {login:'first-head',password:firstSecrets['first-head'],profiles:['UNIT_HEAD','CHIEF_ENGINEER']},
    {login:'first-twi',password:newer,profiles:['TWI_PORTAL_HEAD','TWI_EFFECT_PLANNER','INSTRUCTOR_STATUS_REGISTRAR']},
    {login:'ordinary',password:employee.issued_password,profiles:['EMPLOYEE','DIRECTOR']},
    {login:'ordinary-twi-0',password:instructor.account.issued_password,profiles:['INSTRUCTOR','SOP_AUTHOR']},
    {login:'ordinary-twi-1',password:trainer.account.issued_password,profiles:['INTERNAL_TRAINER']},
    {login:'ordinary-twi-2',password:manager.account.issued_password,profiles:['LINE_MANAGER','SAFETY_HEAD']},
    {login:'status-only',password:registrarAccount.issued_password,profiles:['INSTRUCTOR_STATUS_REGISTRAR']},
    {login:'native-learner',password:learnerAccount.issued_password,profiles:['TRAINEE']},
    {login:sh.name,password:sh.account.issued_password,profiles:['PRODUCTION_HEAD']},
    {login:sd.name,password:sd.account.issued_password,profiles:['PRODUCTION_DIRECTOR']},
    {login:lc.name,password:lc.account.issued_password,profiles:['COMMERCIAL_DIRECTOR']},
    {login:shopShiftA.name,password:shopShiftA.account.issued_password,profiles:['SHIFT_HEAD']},
    ...extraCases.map(x=>({login:x.name,password:x.account.issued_password,profiles:[x.key],exactProfiles:true}))
   ];
   assert.equal(new Set(matrixCases.flatMap(x=>x.profiles)).size,22);
   await nativeBrowser.inspectRoleMatrix(matrixCases);
   releaseCases=matrixCases;
  }
  // CLEAN-6K1: two separate financial roles on the genuinely new DB.
  // Existing portal planning grant remains unchanged; no money access by
  // job title, admin or general role templates.
  const cashRequest=ownerRequest('twi_fact_registrar',tid.person_id,saved.site),verifyRequest=ownerRequest('twi_fact_verifier',registrarPerson.id,saved.site);
  assert(!(await ok('lc9/access-requests?mode=mine',head.cookie)).roles.some(r=>['LC81_TWI_TWI_FACT_REGISTRAR','LC81_TWI_TWI_FACT_VERIFIER'].includes(r.code)));
  await assert.rejects(async()=>s.lc9OwnerWorkAppointment(cashRequest),reject(403));
  await stop();await boot({ownerMaintenance:true});
  await assert.rejects(s.lc9OwnerWorkAppointment({...cashRequest,scope_unit_id:saved.unit_id}),reject(422));
  await assert.rejects(s.lc9OwnerWorkAppointment({...verifyRequest,valid_to:null}),reject(422));
  await assert.rejects(s.lc9OwnerWorkAppointment({...verifyRequest,person_id:aid.person_id}),reject(403));
  const cashGrant=await s.lc9OwnerWorkAppointment(cashRequest),verifyGrant=await s.lc9OwnerWorkAppointment(verifyRequest);
  // A separately appointed dual-role user still cannot confirm their own
  // work. Test it without confusing lack of permission with independence.
  const conflictedGrant=await s.lc9OwnerWorkAppointment({...verifyRequest,person_id:tid.person_id});
  await stop();await boot({});
  roiUser=await login('first-twi',newer);
  let cashReviewer=await login('status-only',registrarAccount.issued_password);
  admin=await login('first-admin');
  await ok('session',admin.cookie);
  assert(roiUser.user.permissions.includes('roi.fact.create')&&roiUser.user.permissions.includes('roi.fact.confirm'));
  assert(cashReviewer.user.permissions.includes('roi.fact.confirm')&&!cashReviewer.user.permissions.includes('roi.fact.create'));
  assert(!cashReviewer.user.permissions.some(k=>['roi.create','roi.plan','roi.measure','sop.approval.director','lc9.access.admin'].includes(k)));
  const queueUrl=mode=>'roi/fact-queue?mode='+mode+'&offset=0';
  assert.equal((await req(queueUrl('mine'),cashReviewer.cookie)).status,403);
  assert.equal((await req(queueUrl('review'),admin.cookie)).status,403);
  assert.equal((await req('roi/fact-queue?mode=review&offset=1',cashReviewer.cookie)).status,400);
  assert.deepEqual((await ok(queueUrl('mine'),roiUser.cookie)).items,[]);
  assert.deepEqual((await ok(queueUrl('review'),cashReviewer.cookie)).items,[]);
  const cashDay=plus(saved.day,-1),cashReportUrl='center/view?kind=analytics.read&unit_id='+saved.unit_id+'&from='+plus(saved.day,-30)+'&to='+saved.day;
  const factFields={period_from:cashDay,period_to:cashDay,gross_minor:120000,recurring_minor:10000,investment_minor:20000,evidence:'Учебный первичный документ QA-ROI-01'};
  const factCommand=(command,fields)=>({id:effect.id,expected_revision:target.rev,command,fields});
  assert.equal((await req('roi/change',cashReviewer.cookie,factCommand('fact.create',factFields))).status,403);
  // This fixture uses UTC. The setup day can become yesterday during the
  // long browser regression. Pin Date only for these non-mutating rejection
  // requests, at the actual current instant (not the old setup instant).
  const moneyBoundaryInstant=Date.now();
  mock.timers.enable({apis:['Date'],now:moneyBoundaryInstant});
  try{
   const moneyToday=new Date(moneyBoundaryInstant).toISOString().slice(0,10);
   for(const openDay of [moneyToday,plus(moneyToday,1)]){
    assert.equal((await req('roi/change',roiUser.cookie,factCommand('fact.create',{...factFields,period_from:openDay,period_to:openDay}))).status,422,'Open UTC period must be rejected: '+openDay);
   }
  }finally{mock.timers.reset()}
  assert.deepEqual((await ok(queueUrl('mine'),roiUser.cookie)).items,[]);
  const moneyDraft=nativeBrowser?await nativeBrowser.submitMoneyFact({login:'first-twi',password:newer,id:effect.id,title:roiPacket.title,fields:factFields,command:'fact.create',width:1440}):await ok('roi/change',roiUser.cookie,factCommand('fact.create',factFields));
  const draftDetail=await effectDetail();assert.equal(draftDetail.facts[0].state,'draft');assert(!draftDetail.facts[0].cap.confirm);
  const ownQueue=await ok(queueUrl('mine'),roiUser.cookie),independentQueue=await ok(queueUrl('review'),cashReviewer.cookie);
  assert.equal(ownQueue.total,1);assert.equal(independentQueue.total,1);
  assert.deepEqual(ownQueue.items,independentQueue.items);assert.equal(ownQueue.items[0].id,moneyDraft.id);assert.equal(ownQueue.items[0].effect_id,effect.id);assert.equal(ownQueue.items[0].rev,moneyDraft.rev);assert.equal(ownQueue.items[0].net_minor,90000);
  assert.deepEqual((await ok(queueUrl('review'),roiUser.cookie)).items,[]);
  const nextQueue=await ok('roi/fact-queue?mode=review&offset=50',cashReviewer.cookie);assert.equal(nextQueue.total,1);assert.deepEqual(nextQueue.items,[]);
  const draftReport=await ok(cashReportUrl,roiUser.cookie);
  assert.deepEqual(draftReport.currencies,[]);assert.deepEqual(draftReport.draft_currencies,[{currency:'RUB',count:1,gross:120000,recurring:10000,investment:20000,net:90000}]);
  assert.equal((await req('roi/change',roiUser.cookie,factCommand('fact.create',factFields))).status,422);
  assert.equal((await req('roi/change',roiUser.cookie,factCommand('fact.confirm',{fact_id:moneyDraft.id,fact_rev:moneyDraft.rev,note:'Самоподтверждение'}))).status,403);
  const revisedMoney=await ok('roi/change',roiUser.cookie,factCommand('fact.save',{...factFields,fact_id:moneyDraft.id,fact_rev:moneyDraft.rev,gross_minor:130000}));
  assert.equal((await req('roi/change',cashReviewer.cookie,factCommand('fact.confirm',{fact_id:moneyDraft.id,fact_rev:moneyDraft.rev,note:'Устаревший черновик'}))).status,409);
  const confirmFields={fact_id:moneyDraft.id,fact_rev:revisedMoney.rev,note:'Учебная независимая сверка первичного документа'};
  const verifiedMoney=nativeBrowser?await nativeBrowser.submitMoneyFact({login:'status-only',password:registrarAccount.issued_password,id:effect.id,title:roiPacket.title,fields:confirmFields,command:'fact.confirm',width:390}):await ok('roi/change',cashReviewer.cookie,factCommand('fact.confirm',confirmFields));
  assert.deepEqual((await ok(queueUrl('mine'),roiUser.cookie)).items,[]);
  assert.deepEqual((await ok(queueUrl('review'),cashReviewer.cookie)).items,[]);
  const moneyReport=await ok(cashReportUrl,roiUser.cookie);
  assert.deepEqual(moneyReport.currencies,[{currency:'RUB',count:1,gross:130000,recurring:10000,investment:20000,net:100000}]);assert.deepEqual(moneyReport.draft_currencies,[]);
  assert.equal(moneyReport.metrics.find(m=>m.id==='effect_facts').value,1);
  assert.equal((await req('roi/change',roiUser.cookie,factCommand('fact.void',{fact_id:moneyDraft.id,fact_rev:verifiedMoney.rev,reason:'Собственная подтверждённая сумма'}))).status,403);
  await ok('roi/change',cashReviewer.cookie,factCommand('fact.void',{fact_id:moneyDraft.id,fact_rev:verifiedMoney.rev,reason:'Учебное исправление подтверждённого факта'}));
  assert.deepEqual((await ok(cashReportUrl,roiUser.cookie)).currencies,[]);
  const moneyReplacement=await ok('roi/change',roiUser.cookie,factCommand('fact.create',{...factFields,evidence:'Учебный первичный документ QA-ROI-02'}));
  await ok('roi/change',cashReviewer.cookie,factCommand('fact.confirm',{fact_id:moneyReplacement.id,fact_rev:moneyReplacement.rev,note:'Независимая сверка исправленного факта'}));
  // RELEASE-1A: all native profiles must actually navigate their visible
  // destinations. The monetary profiles exist at this exact point; the
  // two combined accounts retain their independently granted work roles.
  // Run on the same live fixture, without changing its business records.
  if(nativeBrowser){
   const cases=releaseCases.map(x=>({...x,profiles:[...x.profiles,...(x.login==='first-twi'?['TWI_FACT_REGISTRAR','TWI_FACT_VERIFIER']:x.login==='status-only'?['TWI_FACT_VERIFIER']:[])]}));
   assert.equal(new Set(cases.flatMap(x=>x.profiles)).size,24);
   await nativeBrowser.inspectReleaseNavigation(cases);
  }
  await stop();await boot({ownerMaintenance:true});
  const reviewerRegistrar=await s.lc9OwnerWorkAppointment({...cashRequest,person_id:registrarPerson.id});
  await stop();await boot({});
  roiUser=await login('first-twi',newer);cashReviewer=await login('status-only',registrarAccount.issued_password);
  const otherMoneyDraft=await ok('roi/change',cashReviewer.cookie,factCommand('fact.create',{...factFields,period_from:plus(saved.day,-2),period_to:plus(saved.day,-2),evidence:'Учебный документ другого регистратора'}));
  assert(!(await effectDetail()).facts.find(f=>f.id===otherMoneyDraft.id).cap.confirm);
  assert.deepEqual((await ok(queueUrl('review'),roiUser.cookie)).items,[]);
  assert.deepEqual((await ok(queueUrl('review'),cashReviewer.cookie)).items,[]);
  assert.equal((await ok(queueUrl('mine'),cashReviewer.cookie)).items[0].id,otherMoneyDraft.id);
  assert.equal((await req('roi/change',roiUser.cookie,factCommand('fact.confirm',{fact_id:otherMoneyDraft.id,fact_rev:otherMoneyDraft.rev,note:'Проверка собственного расчёта другим регистратором'}))).status,403);
  await ok('roi/change',cashReviewer.cookie,factCommand('fact.void',{fact_id:otherMoneyDraft.id,fact_rev:otherMoneyDraft.rev,reason:'Отзыв собственного черновика'}));
  const restoredMoney=await effectDetail();assert.equal(restoredMoney.facts.find(f=>f.id===moneyReplacement.id).state,'confirmed');
  assert.deepEqual((await ok(cashReportUrl,roiUser.cookie)).currencies,[{currency:'RUB',count:1,gross:120000,recurring:10000,investment:20000,net:90000}]);
  await stop();await boot({ownerMaintenance:true});
  for(const g of [cashGrant,verifyGrant,conflictedGrant,reviewerRegistrar])await s.lc9OwnerWorkRevoke({grant_id:g.grant_id,reason:'Завершение проверки финансового полномочия',confirmed:true});
  await stop();await boot({});
  roiUser=await login('first-twi',newer);cashReviewer=await login('status-only',registrarAccount.issued_password);
  assert(!roiUser.user.permissions.some(k=>k.startsWith('roi.fact.')));assert.equal((await req('roi/detail?id='+effect.id,cashReviewer.cookie)).status,404);
  assert.equal((await req('roi/change',roiUser.cookie,factCommand('fact.create',factFields))).status,403);
  assert.equal((await req(queueUrl('mine'),roiUser.cookie)).status,403);
  assert.equal((await req(queueUrl('review'),cashReviewer.cookie)).status,403);
  console.log('LC95_CLEAN6K2_NATIVE_QUEUES_LIVE_ACCESS_CONFLICTS_REVISIONS_OK');
  console.log('LC95_CLEAN6K_NATIVE_MONEY_REGISTRATION_INDEPENDENT_CONFIRM_VOID_REPORT_REOPEN_REVOKE_OK');
  const stampWithRoi=(await ok('session',roiUser.cookie)).user.access_stamp;
  await stop();await boot({ownerMaintenance:true});
  await s.lc9OwnerWorkRevoke({grant_id:effectGrant.grant_id,reason:'Снять только экономическое полномочие',confirmed:true});
  await stop();await boot({});
  roiUser=await login('first-twi',newer);
  assert(roiUser.user.permissions.includes('center.read'));assert(!roiUser.user.permissions.some(k=>k.startsWith('roi.')));assert.notEqual(roiUser.user.access_stamp,stampWithRoi);
  assert.equal((await req('roi/detail?id='+effect.id,roiUser.cookie)).status,404);
  const noRoiReport=await ok(reportUrl,roiUser.cookie);assert.equal(noRoiReport.metrics.find(m=>m.id==='effect_pending').availability,'restricted');assert.equal(noRoiReport.currencies,null);
  await stop();await boot({ownerMaintenance:true});
  const effectGrant2=await s.lc9OwnerWorkAppointment(roiRequest);
  await s.lc9OwnerWorkRevoke({grant_id:initialPortalGrant,reason:'Завершение назначения руководителя портала',confirmed:true});
  const portalGrant2=await s.lc9OwnerWorkAppointment(ownerRequest('twi_portal_head',tid.person_id,saved.site));
  // A replacement portal grant, even to the same person, is not the basis
  // of an already issued economic capability. The exact grant is required.
  await stop();await boot({});
  roiUser=await login('first-twi',newer);
  assert(roiUser.user.permissions.includes('center.read'));assert(!roiUser.user.permissions.includes('roi.read'));assert.equal((await req('roi/detail?id='+effect.id,roiUser.cookie)).status,404);
  await stop();await boot({ownerMaintenance:true});
  await s.lc9OwnerWorkRevoke({grant_id:effectGrant2.grant_id,reason:'Закрыть прежнее экономическое основание',confirmed:true});
  await stop();await boot({});
  console.log('LC95_CLEAN4C4_NATIVE_PORTAL_EFFECT_EXACT_GRANT_PLAN_TECHNICAL_REVIEW_REPORT_REVOKE_OK');



  await assert.rejects(async()=>s.lc9OwnerWorkRevoke({grant_id:directorGrant.grant_id,reason:'Не локальная процедура',confirmed:true}),reject(403));
  const replacement={grant_id:directorGrant.grant_id,expected_policy_revision:directorGrant.policy_revision,person_id:registrarPerson.id,valid_to:plus(saved.day,30),reason:'Подтверждённая замена единственного подписанта',confirmed:true};
  await assert.rejects(async()=>s.lc9OwnerWorkReplace(replacement),reject(403));
  // Server restart invalidates the previously issued HTTP cookie. Check
  // authentication separately, then prove the owner-only command is absent
  // even for a fresh, fully authorized access administrator.
  assert.equal((await req('session',admin.cookie)).status,401,'pre-restart session must be invalid');
  admin=await login('first-admin');
  const replacementAdminSession=(await ok('session',admin.cookie)).user;
  assert.equal(replacementAdminSession.id,aid.account_id);
  assert(!replacementAdminSession.password_change_required);
  assert.equal((await ok('lc9/native-menu',admin.cookie)).roles.length,24,'administrator has live authorized access');
  const unavailableReplacement=await req('lc9/owner-work-replace',admin.cookie,replacement);
  assert.equal(unavailableReplacement.status,404,await unavailableReplacement.clone().text());
  assert.equal((await ok('session',admin.cookie)).user.id,aid.account_id,'session remains valid after denied route');
  // Prepare two actual second revisions BEFORE succession. One reaches
  // director approval; another has a historical signature and future
  // planned publication. The two effective original SOPs stay in use.
  const signerLogins={
   safety:await login('ordinary-twi-2',manager.account.issued_password),
   engineering:await login('first-head'),
   twi:await login('ordinary-twi-1',trainer.account.issued_password),
   director:await login('ordinary',employee.issued_password)
  };
  signerLogins.publish=signerLogins.director;
  const openAuthor=await login('ordinary-twi-0',instructor.account.issued_password),openLocalAuthor=await login(localTeacher.name,localTeacher.account.issued_password);
  const approvals=async(u,id,round=null)=>ok('sop-approval/detail?id='+id+(round?'&round_id='+round:''),u.cookie);
  const signerPacket=(d,stage,command='approve')=>({revision_id:d.revision_id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command,stage,note:'Учебное решение о маршруте'});
  const roundPacket=(d,mode,actors)=>({revision_id:d.revision_id,expected_revision:d.document_rev,mode,participants:['safety','engineering','twi','director','publish'].map(stage=>({stage,account_id:actors[stage].user.id,due_on:saved.day})),note:'Новый учебный раунд'});
  const reviewCard=(u,id)=>ok('library/card?id='+id,u.cookie);
  const reviewPacket=(id,r,command,fields={})=>({revision_id:id,cycle_id:r.cycle.id,expected_revision:r.cycle.rev,expected_owner_revision:r.rev,command,fields});
  const changeReview=(u,id,r,command,fields={})=>ok('library/review-cycle',u.cookie,reviewPacket(id,r,command,fields));
  const scheduleReview=async(id,person)=>{const r=(await reviewCard(signerLogins.twi,id)).review_owner;assert(r.cycle.can_schedule&&r.choices.some(x=>x.id===person));return changeReview(signerLogins.twi,id,r,'schedule',{person_id:person,due_on:saved.day,note:'MP-5 QA: внеплановый контроль'});};
  const sequentialReview=await scheduleReview(nativeRevision,instructor.person.id);
  const revisionReview=await scheduleReview(localRevision,bWorker.id);
  const distinctReviewOwner=await login(localLearner.name,localLearner.account.issued_password);
  const initialDistinct=(await reviewCard(distinctReviewOwner,localRevision)).review_owner;assert.equal(initialDistinct.cycle.id,revisionReview.id);assert(initialDistinct.cycle.can_take);
  await changeReview(distinctReviewOwner,localRevision,initialDistinct,'take');
  assert(!(await reviewCard(distinctReviewOwner,localRevision)).review_owner.cycle.can_revise);
  let browserRevision=null;
  if(nativeBrowser){
   await nativeBrowser.reviewSopFromPlan({login:'ordinary-twi-0',password:instructor.account.issued_password,id:nativeRevision,cycle:sequentialReview.id,width:390,command:'cancel-editor'});
   assert(!(await reviewCard(openAuthor,nativeRevision)).review_owner.cycle.revision_in_progress);
   browserRevision=await nativeBrowser.reviewSopFromPlan({login:'ordinary-twi-0',password:instructor.account.issued_password,id:nativeRevision,cycle:sequentialReview.id,width:1440,command:'save-editor'});
  }else await changeReview(openAuthor,nativeRevision,(await reviewCard(openAuthor,nativeRevision)).review_owner,'take');
  async function prepareSignerCase(u,ctx,document,previous,title,mode,scheduled,existing=null){
   const context={...ctx,command:'revise',id:document,revision_id:previous};
   let v=existing;
   if(!v){const opened=await ok('library/open',u.cookie,context);v=await ok('library/save',u.cookie,{request_id:randomUUID(),context,expected_revision:opened.expected_revision,title,code:null,observed_at:null,text:opened.text});}
   assert.equal(v.id,document);assert.notEqual(v.revision_id,previous);
   await ok('library/passport',u.cookie,{id:document,revision_id:v.revision_id,expected_revision:v.rev,print_format:'portrait',changed_on:saved.day});
   await ok('sop-approval/submit',u.cookie,roundPacket(await approvals(u,v.revision_id),mode,signerLogins));
   for(const stage of ['safety','engineering','twi',...(scheduled?['director']:[])]){
    const d=await approvals(signerLogins[stage],v.revision_id);assert(d.can_decide.includes(stage));
    await ok('sop-approval/change',signerLogins[stage].cookie,signerPacket(d,stage));
   }
   if(scheduled){
    const d=await approvals(signerLogins.twi,v.revision_id);
    assert.equal(d.round.state,'approved');assert(d.impact.can_review,'Scoped trainer with all actual source facts must review a new revision without site-wide access');
    assert(d.impact.scope.some(x=>x.person_id===bWorker.id&&x.skill_id===localSkill.id&&x.basis.some(y=>y.kind==='training'&&y.id===localTraining.id)));
    assert(d.impact.scope.every(x=>x.unit_id===areaB.id),'Do not fabricate or silently broaden the impact roster');
    const impactPacket={revision_id:v.revision_id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,expected_impact_revision:0,decision:'editorial',reason:'Тот же проверенный исходник без изменения рабочих полей'};
    assert(!(await approvals(u,v.revision_id)).impact.can_review,'Author without the responsible scope must not evaluate impact');
    await libraryDenied(u,'sop-approval/impact',impactPacket);
    // The instructor's revision editor receives a protected projection,
    // not necessarily the complete original. A repeated title or identical
    // displayed steps do not prove complete work-content equivalence.
    const rejected=await req('sop-approval/impact',signerLogins.twi.cookie,impactPacket);
    assert.equal(rejected.status,422,await rejected.clone().text());
    assert.match((await rejected.json()).error,/редакционная эквивалентность недопустима/);
    const unchanged=await approvals(signerLogins.twi,v.revision_id);
    assert.equal(unchanged.impact.record,null);assert.equal(unchanged.round.state,'approved');assert.equal(unchanged.round.rev,d.round.rev);
    await ok('sop-approval/impact',signerLogins.twi.cookie,{...impactPacket,decision:'retrain',reason:'Полное совпадение исходников не подтверждено; требуется переобучение'});
    const approved=await approvals(signerLogins.director,v.revision_id);
    const plan=await ok('sop-approval/schedule',signerLogins.director.cookie,{revision_id:v.revision_id,round_id:approved.round.id,expected_revision:approved.document_rev,expected_round_revision:approved.round.rev,due_on:plus(saved.day,1),note:'Учебный будущий ввод'});
    assert.equal(plan.state,'pending');
   }
   const d=await approvals(u,v.revision_id);assert.equal(d.previous_version,1);assert.equal(d.round.state,scheduled?'approved':'review');
   assert.equal((await ok('library/current-card?document_id='+document,u.cookie)).revision.revision_id,previous);
   return {id:v.revision_id,document,previous,mode,scheduled,round:d.round.id,decisions:d.round.decisions,oldPacket:signerPacket(d,scheduled?'publish':'director',scheduled?'publish':'approve')};
  }
  const sequentialCase=await prepareSignerCase(openAuthor,nativeCtx,nativeDraft.id,nativeRevision,'Первая инструкция LC9','sequential',false,browserRevision);
  const plannedCase=await prepareSignerCase(openLocalAuthor,localCtx,localDraft.id,localRevision,localSopTitle,'parallel',true);
  assert.deepEqual((await approvals(signerLogins.director,sequentialCase.id)).can_decide,['director']);
  const directorPlan=await ok('calendar/view?mode=plan&'+period,signerLogins.director.cookie);
  assert(directorPlan.items.some(x=>x.route?.round_id===sequentialCase.round&&x.route.stage==='director'));
  const directorNotices=await ok('notifications?limit=50',signerLogins.director.cookie);
  assert(directorNotices.items.some(x=>x.route?.round_id===sequentialCase.round&&x.pending));
  await stop();await boot({ownerMaintenance:true});
  await assert.rejects(s.lc9OwnerWorkReplace({...replacement,expected_policy_revision:directorGrant.policy_revision+1}),reject(409));
  await assert.rejects(s.lc9OwnerWorkReplace({...replacement,person_id:aid.person_id}),reject(403));
  assert(s.session(employee.id,worker.user.credential_revision).permissions.includes('sop.approval.director'),'failed replacement rolls back revoke');
  const replacedDirector=await s.lc9OwnerWorkReplace(replacement);
  assert.equal(replacedDirector.old_grant_id,directorGrant.grant_id);assert.notEqual(replacedDirector.grant_id,directorGrant.grant_id);
  assert(!s.session(employee.id,worker.user.credential_revision).permissions.includes('sop.approval.director'));
  assert(s.session(registrarAccount.id,registrarLogin.user.credential_revision).permissions.includes('sop.approval.director'));
  await stop();await boot({ownerMaintenance:true});
  assert(s.session(registrarAccount.id,registrarLogin.user.credential_revision).permissions.includes('sop.approval.director'),'replacement survives checkpoint');
  assert(!s.session(employee.id,worker.user.credential_revision).permissions.includes('sop.approval.director'));
  const newDirector=await login('status-only',registrarAccount.issued_password);
  assert(newDirector.user.permissions.includes('sop.approval.director'));assert(!newDirector.user.password_change_required);
  const oldDirector=await login('ordinary',employee.issued_password);
  assert(!oldDirector.user.permissions.includes('sop.approval.director'));
  assert.equal((await ok('library/current-card?document_id='+nativeDraft.id,newDirector.cookie)).revision.revision_id,nativeRevision);
  console.log('LC95_CLEAN5_ATOMIC_SIGNER_REPLACEMENT_ROLLBACK_REOPEN_OK');
  const currentAuthor=await login('ordinary-twi-0',instructor.account.issued_password),currentLocalAuthor=await login(localTeacher.name,localTeacher.account.issued_password);
  const currentActors={safety:await login('ordinary-twi-2',manager.account.issued_password),engineering:await login('first-head'),twi:await login('ordinary-twi-1',trainer.account.issued_password),director:newDirector,publish:newDirector};
  for(const [x,u] of [[sequentialCase,currentAuthor],[plannedCase,currentLocalAuthor]]){
   const blocked=await approvals(u,x.id);
   assert.equal(blocked.round.id,x.round);assert.deepEqual(blocked.round.decisions,x.decisions);
   assert.deepEqual(blocked.round.blocked_stages,['director','publish']);assert(blocked.round.blocked_reason);assert(blocked.can_cancel);assert.deepEqual(blocked.can_decide,[]);
   if(x.scheduled){assert.equal(blocked.publication.record.state,'blocked');assert.equal(blocked.publication.record.outcome,'authorization_or_conditions');assert(!blocked.publication.can_schedule&&!blocked.impact.can_review);assert.equal(blocked.impact.record.activated_at,null)}
   assert.equal((await ok('library/current-card?document_id='+x.document,u.cookie)).revision.revision_id,x.previous);
   for(const signer of [oldDirector,newDirector]){
    await libraryDenied(signer,'sop-approval/change',x.oldPacket);
    const planResponse=await req('calendar/view?mode=plan&'+period,signer.cookie);
    if(planResponse.status===200)assert(!(await planResponse.json()).items.some(z=>z.route?.round_id===x.round&&z.pending));else assert.equal(planResponse.status,403);
    const noticesResponse=await req('notifications?limit=50',signer.cookie);
    if(noticesResponse.status===200)assert(!(await noticesResponse.json()).items.some(z=>z.route?.round_id===x.round&&z.pending));else assert([403,404].includes(noticesResponse.status));
   }
   const plan=await ok('calendar/view?mode=plan&'+period,u.cookie),action=plan.items.filter(z=>z.route?.round_id===x.round&&z.pending);
   assert.equal(action.length,1);assert.equal(action[0].route.stage,'rework');assert(action[0].state.includes('Маршрут заблокирован'));
   const inbox=await ok('notifications?filter=actions&limit=50',u.cookie),notice=inbox.items.filter(z=>z.kind==='route_invalidated'&&z.route?.round_id===x.round&&z.pending);
   assert.equal(notice.length,1);assert.equal(notice[0].route.id,x.id);assert.equal(notice[0].route.stage,'rework');
   if(nativeBrowser)await nativeBrowser.inspectBlockedSigner({login:x.scheduled?localTeacher.name:'ordinary-twi-0',password:x.scheduled?localTeacher.account.issued_password:instructor.account.issued_password,id:x.id,roundId:x.round,scheduled:x.scheduled});
   else await ok('sop-approval/change',u.cookie,signerPacket(blocked,null,'cancel'));
   const closed=await approvals(u,x.id);assert.equal(closed.document_state,'draft');assert.equal(closed.round.state,'returned');assert.deepEqual(closed.round.decisions.slice(0,-1),x.decisions);assert.equal(closed.round.decisions.at(-1).command,'cancel');assert(closed.can_submit);
   assert.deepEqual(closed.options.director.map(v=>v.account_id),[newDirector.user.id]);assert.deepEqual(closed.options.publish.map(v=>v.account_id),[newDirector.user.id]);
   const after=await ok('notifications?filter=actions&limit=50',u.cookie);assert(!after.items.some(z=>z.kind==='route_invalidated'&&z.route?.round_id===x.round&&z.pending));
   assert.equal((await ok('library/current-card?document_id='+x.document,u.cookie)).revision.revision_id,x.previous);
  }
  // New route has no inherited approvals. The new director personally
  // returns the sequential revision, then approves a fully fresh round.
  const resubmit=async(x,u)=>{
   const d=await approvals(u,x.id);
   if(nativeBrowser&&x===sequentialCase&&d.round.id===x.round)await nativeBrowser.restartSigner({login:'ordinary-twi-0',password:instructor.account.issued_password,id:x.id,roundId:x.round,mode:x.mode,actors:Object.fromEntries(Object.entries(currentActors).map(([stage,actor])=>[stage,actor.user.id])),day:saved.day});
   else await ok('sop-approval/submit',u.cookie,roundPacket(d,x.mode,currentActors));
   const fresh=await approvals(u,x.id);assert.notEqual(fresh.round.id,x.round);assert.equal(fresh.round.decisions.length,0);
   for(const stage of ['safety','engineering','twi'])await ok('sop-approval/change',currentActors[stage].cookie,signerPacket(await approvals(currentActors[stage],x.id),stage));
   const director=await approvals(newDirector,x.id);assert.deepEqual(director.can_decide,['director']);
   const plan=await ok('calendar/view?mode=plan&'+period,newDirector.cookie);assert(plan.items.some(z=>z.route?.round_id===director.round.id&&z.route.stage==='director'&&z.pending));
   const inbox=await ok('notifications?filter=actions&limit=50',newDirector.cookie);assert(inbox.items.some(z=>z.route?.round_id===director.round.id&&z.route.stage==='director'&&z.pending));
   await libraryDenied(oldDirector,'sop-approval/change',signerPacket(director,'director'));
   return director;
  };
  const returning=await resubmit(sequentialCase,currentAuthor);
  await ok('sop-approval/change',newDirector.cookie,signerPacket(returning,'director','return'));
  const returned=await approvals(currentAuthor,sequentialCase.id);assert.equal(returned.round.state,'returned');assert.equal(returned.round.decisions.at(-1).command,'return');
  const signing=await resubmit(sequentialCase,currentAuthor);
  await ok('sop-approval/change',newDirector.cookie,signerPacket(signing,'director'));
  const newlyApproved=await approvals(currentAuthor,sequentialCase.id);assert.equal(newlyApproved.round.state,'approved');assert.equal(newlyApproved.round.decisions.filter(z=>z.command==='approve').length,4);
  assert.equal(newlyApproved.round.decisions.find(z=>z.stage==='Директор · утверждение').actor,signing.round.participants.find(z=>z.stage==='director').name);
  assert.equal((await ok('library/current-card?document_id='+sequentialCase.document,currentAuthor.cookie)).revision.revision_id,sequentialCase.previous);
  // Do not publish a second version here: later regression scenarios
  // are intentionally attached to the original effective SOP.
  await ok('sop-approval/change',currentAuthor.cookie,signerPacket(newlyApproved,null,'cancel'));
  // Also explicitly restart the parallel route that had a blocked planned
  // publication. Never inherit its old approval or schedule.
  const parallelReturning=await resubmit(plannedCase,currentLocalAuthor);
  assert.equal(parallelReturning.round.mode,'parallel');
  const returnPacket={...signerPacket(parallelReturning,'director','return'),note:'MP-5 QA: уточнить действие оператора'};
  await ok('sop-approval/change',newDirector.cookie,returnPacket);
  const returnedParallel=await approvals(currentLocalAuthor,plannedCase.id);
  assert.equal(returnedParallel.round.state,'returned');assert.equal(returnedParallel.round.id,parallelReturning.round.id);assert.equal(returnedParallel.round.decisions.at(-1).note,returnPacket.note);
  const currentReviewOwner=await login(localLearner.name,localLearner.account.issued_password);
  const aCycle=(await reviewCard(currentReviewOwner,localRevision)).review_owner.cycle;
  assert.equal(aCycle.id,revisionReview.id);assert.equal(aCycle.state,'in_progress');assert.equal(aCycle.revision_status,'returned');assert(!aCycle.can_close&&!aCycle.can_revise&&!aCycle.draft?.can_edit);
  const aPlan=(await ok('calendar/view?mode=plan&'+period,currentReviewOwner.cookie)).items;
  const bPlan=(await ok('calendar/view?mode=plan&'+period,currentLocalAuthor.cookie)).items;
  assert.equal(aPlan.filter(x=>x.route?.review_cycle===revisionReview.id&&x.pending).length,1);
  assert(!aPlan.some(x=>x.route?.id===plannedCase.id&&x.route.stage==='rework'));
  assert.equal(bPlan.filter(x=>x.route?.id===plannedCase.id&&x.route.round_id===returnedParallel.round.id&&x.route.stage==='rework'&&x.pending).length,1);
  const revisePacket={...localCtx,command:'save',id:plannedCase.document,revision_id:plannedCase.id};
  await libraryDenied(currentReviewOwner,'library/open',revisePacket);
  const openedCorrection=await ok('library/open',currentLocalAuthor.cookie,revisePacket),correction=JSON.parse(openedCorrection.text);
  correction.constructor.steps[0].action+=' (уточнение QA)';
  const correctionPacket={request_id:randomUUID(),context:revisePacket,expected_revision:openedCorrection.expected_revision,title:localSopTitle,code:null,observed_at:null,text:JSON.stringify(correction)};
  // A modified transfer with its original checksum must fail closed.
  const tampered=await req('library/save',currentLocalAuthor.cookie,correctionPacket);
  assert.equal(tampered.status,422);assert.match((await tampered.json()).error,/Контрольная сумма переносимого СОП не совпадает/);
  const untouched=await ok('library/open',currentLocalAuthor.cookie,revisePacket);
  assert.equal(untouched.expected_revision,openedCorrection.expected_revision);assert.equal(untouched.text,openedCorrection.text);
  // Serialize the same four-field transfer base as the native constructor.
  // Never reuse a stale content digest or fabricate a new approval.
  const transferBase={schemaVersion:correction.schemaVersion,document:correction.document,constructor:correction.constructor,photoAssets:correction.photoAssets};
  const correctedText=JSON.stringify({...transferBase,integrity:{algorithm:'SHA-256',sha256:createHash('sha256').update(JSON.stringify(transferBase),'utf8').digest('hex')}});
  const corrected=await ok('library/save',currentLocalAuthor.cookie,{...correctionPacket,request_id:randomUUID(),text:correctedText});
  assert.equal(corrected.revision_id,plannedCase.id);assert.equal(corrected.id,plannedCase.document);assert.equal(corrected.rev,openedCorrection.expected_revision+1);
  const readCorrection=await ok('library/open',currentLocalAuthor.cookie,revisePacket),correctedSource=JSON.parse(readCorrection.text);
  assert.equal(correctedSource.constructor.steps[0].action,correction.constructor.steps[0].action);
  assert.equal(correctedSource.constructor.steps[0].hasPhoto,true);
  assert.equal(Object.keys(correctedSource.photoAssets).length,Object.keys(correction.photoAssets).length);
  // Native save invalidates the passport; record it again before submitting.
  const afterEditCard=await reviewCard(currentLocalAuthor,plannedCase.id);
  assert.equal(afterEditCard.revision.print_format,null);assert.equal(afterEditCard.revision.changed_on,null);
  await ok('library/passport',currentLocalAuthor.cookie,{id:plannedCase.document,revision_id:plannedCase.id,expected_revision:corrected.rev,print_format:'portrait',changed_on:saved.day});
  assert.equal((await approvals(currentLocalAuthor,plannedCase.id,returnedParallel.round.id)).round.binding_sha256,returnedParallel.round.binding_sha256);
  console.log('LC9_MP5_TAMPER_REJECT_CORRECTED_TRANSFER_PASSPORT_OK');
  const parallelSigning=await resubmit(plannedCase,currentLocalAuthor);
  assert.notEqual(parallelSigning.round.id,returnedParallel.round.id);assert.equal(parallelSigning.revision_id,plannedCase.id);
  await ok('sop-approval/change',newDirector.cookie,signerPacket(parallelSigning,'director'));
  const stillOpen=(await reviewCard(currentReviewOwner,localRevision)).review_owner.cycle;assert.equal(stillOpen.id,revisionReview.id);assert.equal(stillOpen.state,'in_progress');assert.equal(stillOpen.revision_status,'approved');
  console.log('LC9_MP5_DISTINCT_OWNER_AUTHOR_RETURN_SAME_DRAFT_OK');
  const parallelApproved=await approvals(currentLocalAuthor,plannedCase.id);
  assert.equal(parallelApproved.round.state,'approved');
  assert.equal(parallelApproved.impact.record,null);
  assert.equal(parallelApproved.publication.record,null);
  assert.equal((await ok('library/current-card?document_id='+plannedCase.document,currentLocalAuthor.cookie)).revision.revision_id,plannedCase.previous);
  // CLEAN-8A: finish actual publication on an independent checkpoint of
  // this very synthetic succession scenario. Do NOT change the accepted
  // original v1-dependent evaluation, training and matrix regressions below.
  const publicationCopy=path.join(root,'clean8-signer-publication');
  const historic=await approvals(currentLocalAuthor,plannedCase.id,plannedCase.round);
  assert.equal(historic.round.state,'returned');assert.equal(historic.publication.record.state,'blocked');
  assert.equal(historic.impact.record.activated_at,null);
  const oldHistory={decisions:historic.round.decisions,binding:historic.round.binding_sha256,impact:historic.impact.record,publication:historic.publication.record};
  const freshRound=parallelApproved.round.id;
  assert.notEqual(freshRound,plannedCase.round);
  await close(server);server=null;
  const publicationSnapshot=await s.copyCheckpoint(publicationCopy);
  const originalCheckpoint=path.join(dataDir,'secure.lc81');
  const originalDigest=()=>fs.readFile(originalCheckpoint).then(bytes=>createHash('sha256').update(bytes).digest('hex'));
  assert.equal(await originalDigest(),publicationSnapshot.sha256);
  await stop();await boot({dataDir:publicationCopy});
  const forkAuthor=await login(localTeacher.name,localTeacher.account.issued_password);
  const forkTrainer=await login('ordinary-twi-1',trainer.account.issued_password);
  const forkDirector=await login('status-only',registrarAccount.issued_password);
  const forkOldDirector=await login('ordinary',employee.issued_password);
  const forkHead=await login('first-head');
  const forkLearner=await login(localLearner.name,localLearner.account.issued_password);
  assert(forkDirector.user.permissions.includes('sop.approval.publish'));
  assert(!forkOldDirector.user.permissions.includes('sop.approval.publish'));
  const checkPublicRevision=async(u,expected,excluded)=>{
   const card=await ok('library/current-card?document_id='+plannedCase.document,u.cookie);
   assert.equal(card.revision.revision_id,expected);
   const catalog=await ok('resources?action=sop.read_effective',u.cookie);
   const has=id=>catalog.items.some(row=>row.revision_id===id||row.id===id);
   assert(has(expected),'Effective revision must appear in catalog');
   assert(!has(excluded),'Non-effective revision must not appear in active catalog');
  };
  const beforePublish=await approvals(forkDirector,plannedCase.id);
  assert.equal(beforePublish.round.id,freshRound);assert.equal(beforePublish.round.state,'approved');
  assert.equal(beforePublish.impact.record,null);assert.equal(beforePublish.publication.record,null);
  assert.equal(beforePublish.actual_effective_at,null);
  await checkPublicRevision(forkLearner,plannedCase.previous,plannedCase.id);
  const missingImpact=await req('sop-approval/change',forkDirector.cookie,signerPacket(beforePublish,'publish','publish'));
  assert.equal(missingImpact.status,409,await missingImpact.clone().text());
  const newImpactDetail=await approvals(forkTrainer,plannedCase.id);
  assert(newImpactDetail.impact.can_review);
  assert(newImpactDetail.impact.scope.some(x=>x.person_id===bWorker.id&&x.skill_id===localSkill.id&&x.basis.some(y=>y.kind==='training'&&y.id===localTraining.id)));
  const newImpactPacket={revision_id:plannedCase.id,round_id:freshRound,expected_revision:newImpactDetail.document_rev,expected_round_revision:newImpactDetail.round.rev,expected_impact_revision:0,decision:'retrain',reason:'Новая независимая оценка после возврата и смены подписанта'};
  await libraryDenied(forkAuthor,'sop-approval/impact',newImpactPacket);
  const newImpact=await ok('sop-approval/impact',forkTrainer.cookie,newImpactPacket);
  assert(newImpact.affected>0);assert.equal(newImpact.rev,1);
  const readyPublish=await approvals(forkDirector,plannedCase.id);
  assert.equal(readyPublish.round.id,freshRound);assert.deepEqual(readyPublish.can_decide,['publish']);
  assert.equal(readyPublish.impact.record.activated_at,null);
  assert.equal(readyPublish.impact.record.reason,newImpactPacket.reason);
  assert.equal(readyPublish.publication.record,null);
  await checkPublicRevision(forkLearner,plannedCase.previous,plannedCase.id);
  const finalPublication=signerPacket(readyPublish,'publish','publish');
  for(const u of [forkOldDirector,forkTrainer,forkHead,forkAuthor])await libraryDenied(u,'sop-approval/change',finalPublication);
  // Only the newly appointed director can perform the actual effect
  // transition. The real browser variant uses the same protected route.
  if(nativeBrowser)await nativeBrowser.publishSigner({login:'status-only',password:registrarAccount.issued_password,id:plannedCase.id,roundId:freshRound});
  else await ok('sop-approval/change',forkDirector.cookie,finalPublication);
  async function checkPublished(author,learner){
   await checkPublicRevision(learner,plannedCase.id,plannedCase.previous);
   const current=await approvals(author,plannedCase.id);
   assert.equal(current.document_state,'effective');assert.equal(current.round.state,'effective');
   assert.equal(current.round.id,freshRound);assert.equal(current.previous_version,1);
   assert(current.actual_effective_at);assert.equal(current.impact.record.activated_at,current.actual_effective_at);
   assert.equal(current.round.decisions.filter(z=>z.command==='approve').length,4);
   assert.equal(current.round.decisions.filter(z=>z.command==='publish').length,1);
   assert.equal(current.round.decisions.find(z=>z.command==='publish').actor,current.round.participants.find(z=>z.stage==='director').name);
   assert.equal((await approvals(author,plannedCase.previous)).document_state,'superseded');
   const activeCard=await reviewCard(learner,plannedCase.id),history=activeCard.review_history.filter(x=>x.id===revisionReview.id);
   assert.equal(history.length,1);assert.equal(history[0].revision_id,plannedCase.previous);assert.equal(history[0].published_revision_id,plannedCase.id);assert.equal(history[0].outcome,'published');
   assert.equal(activeCard.review_owner.cycle.id,plannedCase.id);assert.equal(activeCard.review_owner.cycle.state,'open');assert.equal(activeCard.review_owner.cycle.due_on,activeCard.review_owner.due_on);
   const planItems=(await ok('calendar/view?mode=plan&'+period,learner.cookie)).items;
   assert.equal(planItems.filter(x=>x.route?.review_cycle===revisionReview.id&&!x.pending).length,1);assert(!planItems.some(x=>x.route?.review_cycle===revisionReview.id&&x.pending));
   assert(!(await ok('notifications?filter=actions&limit=50',learner.cookie)).items.some(x=>x.route?.review_cycle===revisionReview.id&&x.pending));
   const old=await approvals(author,plannedCase.id,plannedCase.round);
   assert.equal(old.round.state,'returned');
   assert.deepEqual({decisions:old.round.decisions,binding:old.round.binding_sha256,impact:old.impact.record,publication:old.publication.record},oldHistory);
   return current.actual_effective_at;
  }
  const publishedAt=await checkPublished(forkAuthor,forkLearner);
  const replayPublish=await req('sop-approval/change',forkDirector.cookie,finalPublication);
  assert.equal(replayPublish.status,409,await replayPublish.clone().text());
  await stop();await boot({dataDir:publicationCopy});
  const reopenedAuthor=await login(localTeacher.name,localTeacher.account.issued_password);
  const reopenedLearner=await login(localLearner.name,localLearner.account.issued_password);
  assert.equal(await checkPublished(reopenedAuthor,reopenedLearner),publishedAt);
  await stop();
  // Read only the stopped synthetic checkpoint. Check exact actor IDs,
  // both retained rounds, old blocked plan and one effective revision.
  {
   const bytes=await fs.readFile(path.join(publicationCopy,'secure.lc81')),magic=Buffer.from('LC81QA1\n'),{SQL}=await pilotSql(),db=new SQL.Database(new Uint8Array(bytes.subarray(magic.length+65)));
   try{
    assert.deepEqual(rows(db,'SELECT id,state FROM document_revision WHERE document_id=? ORDER BY version_no',[plannedCase.document]),[{id:plannedCase.previous,state:'superseded'},{id:plannedCase.id,state:'effective'}]);
    assert.deepEqual(rows(db,"SELECT stage,command,actor_account_id FROM lc83_sop_decision WHERE round_id=? AND stage IN ('director','publish') ORDER BY stage",[freshRound]),[{stage:'director',command:'approve',actor_account_id:registrarAccount.id},{stage:'publish',command:'publish',actor_account_id:registrarAccount.id}]);
    assert.deepEqual(rows(db,"SELECT stage,command,actor_account_id FROM lc83_sop_decision WHERE round_id=? AND stage IN ('director','publish') ORDER BY stage",[plannedCase.round]),[{stage:'director',command:'approve',actor_account_id:employee.id}]);
    assert.equal(one(db,'SELECT state FROM lc83_sop_round WHERE id=?',[plannedCase.round]).state,'returned');
    assert.equal(one(db,'SELECT state FROM lc83_sop_round WHERE id=?',[freshRound]).state,'effective');
    const reviewEvents=JSON.parse(one(db,'SELECT value FROM lc81_meta WHERE key=?',['lc9.sop.review:'+plannedCase.previous]).value);
    const closedReview=reviewEvents.filter(e=>e.command==='publish');assert.equal(closedReview.length,1);assert.equal(closedReview[0].id,revisionReview.id);assert.equal(closedReview[0].draft_id,plannedCase.id);assert.equal(closedReview[0].publication_round_id,freshRound);assert.equal(closedReview[0].owner_id,bWorker.id);assert.equal(closedReview[0].actor_account_id,registrarAccount.id);
    console.log('LC9_MP5_PUBLICATION_REVIEW_HISTORY_REOPEN_OK');
    assert.deepEqual(one(db,'SELECT state,outcome FROM lc83_sop_publication WHERE round_id=?',[plannedCase.round]),{state:'blocked',outcome:'authorization_or_conditions'});
    assert.equal(one(db,'SELECT activated_at FROM lc83_sop_impact_plan WHERE round_id=?',[plannedCase.round]).activated_at,null);
    assert.deepEqual(one(db,'SELECT decision,activated_at FROM lc83_sop_impact_plan WHERE round_id=?',[freshRound]),{decision:'retrain',activated_at:publishedAt});
    assert.deepEqual(rows(db,'PRAGMA foreign_key_check'),[]);assert.equal(rows(db,'PRAGMA integrity_check')[0].integrity_check,'ok');
   }finally{db.close()}
  }
  assert.equal(await originalDigest(),publicationSnapshot.sha256,'Independent acceptance must not modify the original regression fixture');
  await boot({ownerMaintenance:true});
  const originalAuthor=await login(localTeacher.name,localTeacher.account.issued_password);
  const originalApproved=await approvals(originalAuthor,plannedCase.id);
  assert.equal(originalApproved.round.id,freshRound);assert.equal(originalApproved.round.state,'approved');assert.equal(originalApproved.impact.record,null);
  await checkPublicRevision(originalAuthor,plannedCase.previous,plannedCase.id);
  await ok('sop-approval/change',originalAuthor.cookie,signerPacket(originalApproved,null,'cancel'));
  console.log('LC95_CLEAN8A_NATIVE_SIGNER_SUCCESSION_ACTUAL_PUBLICATION_REOPEN_HISTORY_OK');
  console.log('LC95_CLEAN6J_NATIVE_OPEN_AND_APPROVED_ROUNDS_SIGNER_REPLACEMENT_BLOCK_RETURN_RESTART_OK');
  for(const g of [...protectedGrants.filter(g=>g.grant_id!==directorGrant.grant_id),replacedDirector])assert.equal((await s.lc9OwnerWorkRevoke({grant_id:g.grant_id,reason:'Завершение проверки точного рабочего доступа',confirmed:true})).state,'revoked');
  await stop();await boot({});
  admin=await login('first-admin');head=await login('first-head');
  assert(!s.session(employee.id,worker.user.credential_revision).permissions.includes('sop.approval.director'));
  assert(!s.session(tid.account_id,twiRevision).permissions.includes('instructor.status.confirm'));
  assert(!s.session(registrarAccount.id,registrarLogin.user.credential_revision).permissions.includes('instructor.status.confirm'));
  // Revoke authoring separately from instructor access; no residual floor.
  const instructorAgain=await login('ordinary-twi-0',instructor.account.issued_password);
  assert((await ok('session',instructorAgain.cookie)).user.workspace_actions.includes('sop.constructor'));
  assert.equal((await ok('lc9/admin-revoke',admin.cookie,{grant_id:instructorAuthor.grant_id,expected_policy_revision:authorProfile.policy_revision,note:'Отзыв разработки инструктора',confirmed:true})).state,'revoked');
  const instructorAfterAuthor=(await ok('session',instructorAgain.cookie)).user;
  assert(!instructorAfterAuthor.workspace_actions.includes('sop.constructor'));assert(instructorAfterAuthor.workspace_actions.includes('instruction.view'));assert(instructorAfterAuthor.permissions.includes('training.stage'));
  await libraryDenied(instructorAgain,'library/open',nativeCtx);
  await libraryDenied(instructorAgain,'sop-approval/detail?id='+nativeRevision);
  // CLEAN-6: the instructor has ONLY the assigned instructor grant now.
  // The earlier author's self grant must not mask missing own-task access.
  assert.deepEqual(instructorAfterAuthor.lc9_navigation.profiles.map(x=>x.code),['LC81_TWI_INSTRUCTOR']);
  const reviewerAgain=await login('ordinary-twi-1',trainer.account.issued_password);
  const learnerForTask=await login('native-learner',learnerAccount.issued_password);
  // The actual approved Appendix 4 must be available after fresh setup.
  const evaluationOptions=await ok('sop-evaluation/options',reviewerAgain.cookie);
  assert.equal(evaluationOptions.methods.length,1);const evaluationMethod=evaluationOptions.methods[0];
  assert.equal(evaluationMethod.source_sha256,BUILTIN_SOP.source_sha256);
  assert.deepEqual(evaluationMethod.criteria.map(q=>({code:q.position,question:q.question})),BUILTIN_SOP.criteria);
  const evaluationRevision=evaluationOptions.revisions.find(r=>r.id===nativeRevision);assert(evaluationRevision);
  assert(!evaluationOptions.can_install);assert.equal((await req('sop-evaluation/install',reviewerAgain.cookie,{kind:'builtin'})).status,403);
  const evaluationPacket={revision_id:nativeRevision,method_id:evaluationMethod.id,source_sha256:evaluationRevision.source_sha256,evaluated_on:saved.day,place:'Учебный контроль документа',responses:evaluationMethod.criteria.map((q,i)=>({criterion_id:q.id,value:i===0||i===8?0:1,note:i===0||i===8?'Учебное замечание':''}))};
  assert.equal((await req('sop-evaluation/create',reviewerAgain.cookie,{...evaluationPacket,source_sha256:'0'.repeat(64)})).status,409);
  assert.equal((await req('sop-evaluation/create',reviewerAgain.cookie,{...evaluationPacket,responses:evaluationPacket.responses.slice(0,19)})).status,422);
  assert.equal((await req('sop-evaluation/create',reviewerAgain.cookie,{...evaluationPacket,responses:evaluationPacket.responses.map((q,i)=>i===0?{...q,value:0.5}:q)})).status,422);
  assert.equal((await req('sop-evaluation/create',learnerForTask.cookie,evaluationPacket)).status,403);
  const nativeEvaluation=nativeBrowser?await nativeBrowser.submitSopEvaluation({login:'ordinary-twi-1',password:trainer.account.issued_password,packet:evaluationPacket}):await ok('sop-evaluation/create',reviewerAgain.cookie,evaluationPacket);
  const evaluationUrl='sop-evaluation/detail?kind=sop_evaluation&id='+nativeEvaluation.id;
  const nativeEvaluationDetail=await ok(evaluationUrl,reviewerAgain.cookie);
  assert.equal(nativeEvaluationDetail.revision_id,nativeRevision);assert.equal(nativeEvaluationDetail.total,20);assert.equal(nativeEvaluationDetail.yes,18);assert.equal(nativeEvaluationDetail.score,0.9);
  assert.deepEqual(nativeEvaluationDetail.questions.map(q=>q.value),evaluationPacket.responses.map(q=>q.value));assert.equal(nativeEvaluationDetail.questions.filter(q=>q.can_task).length,2);
  assert(nativeEvaluationDetail.can_export);
  const sopExport={kind:'sop_evaluation',id:nativeEvaluation.id,appendix:null};
  const sopExportResponse=await req('forms/export',reviewerAgain.cookie,sopExport);
  assert.equal(sopExportResponse.headers.get('content-disposition'),'attachment; filename="SOP-evaluation-'+nativeEvaluation.id.slice(0,8)+'.xlsx"');
  await assertNativeSopEvaluationWorkbook(sopExportResponse,nativeEvaluationDetail);
  for(const u of [learnerForTask,instructorAgain])assert.equal((await req('forms/export',u.cookie,sopExport)).status,404);
  if(nativeBrowser)await nativeBrowser.inspectSopEvaluation({login:'ordinary-twi-1',password:trainer.account.issued_password,detail:nativeEvaluationDetail});
  console.log('LC95_CLEAN6N_SOP_BINARY_PRINT_EXPORT_PERMISSIONS_OK');
  assert.equal((await req(evaluationUrl,learnerForTask.cookie)).status,404);assert.equal((await req(evaluationUrl,instructorAgain.cookie)).status,404);
  console.log('LC95_CLEAN6H_NATIVE_APP4_EXACT_BINARY_SOP_EVALUATION_OK');
  const deviation=audited.questions.find(q=>q.response==='no');assert(deviation?.response_id);
  const auditTaskSource={kind:'audit',id:recordedAudit.audit_id,criterion_id:deviation.id};
  const taskChoices=await ok('tasks/options',reviewerAgain.cookie,auditTaskSource);
  assert(taskChoices.owners.some(x=>x.id===instructor.person.id));
  const auditTaskPacket={request_id:randomUUID(),source:auditTaskSource,title:'Устранить отклонение аудита TWI',owner_id:instructor.person.id,due_on:saved.day,kind:'corrective',priority:'major'};
  // A role lacking task.create cannot request creation options or create
  // an independent task. A protected audit source deliberately returns 404
  // instead of revealing its existence to this assigned instructor.
  assert(!instructorAfterAuthor.permissions.includes('task.create'));
  assert.equal((await req('tasks/options',instructorAgain.cookie,auditTaskSource)).status,403);
  const hiddenAudit=await req('tasks/create',instructorAgain.cookie,auditTaskPacket);
  assert.equal(hiddenAudit.status,404,await hiddenAudit.clone().text());
  assert.equal((await hiddenAudit.json()).error,'Аудит недоступен');
  assert.equal((await req('tasks/create',instructorAgain.cookie,{...auditTaskPacket,request_id:randomUUID(),source:null})).status,403);
  const yesCriterion=audited.questions.find(q=>q.response==='yes');assert(yesCriterion);
  assert.equal((await req('tasks/create',reviewerAgain.cookie,{...auditTaskPacket,request_id:randomUUID(),source:{...auditTaskSource,criterion_id:yesCriterion.id}})).status,422);
  const browserAuditTask=nativeBrowser?await nativeBrowser.submitAuditTask({login:'ordinary-twi-1',password:trainer.account.issued_password,grantId:trainerDash.grant_id,day:saved.day,packet:auditTaskPacket}):null;
  const acceptedAuditTaskPacket=browserAuditTask?.packet||auditTaskPacket;
  const auditTask=browserAuditTask?.result||await ok('tasks/create',reviewerAgain.cookie,acceptedAuditTaskPacket);
  const replayTask=await ok('tasks/create',reviewerAgain.cookie,acceptedAuditTaskPacket);assert(replayTask.duplicate);assert.equal(replayTask.id,auditTask.id);
  assert.equal((await ok('resources?action=task.read&id='+auditTask.id,instructorAgain.cookie)).data.id,auditTask.id);
  const ownAuditTask=await ok('tasks/detail?id='+auditTask.id,instructorAgain.cookie);assert(ownAuditTask.cap.start&&ownAuditTask.cap.implement);assert(!ownAuditTask.cap.verify&&!ownAuditTask.cap.handoff);assert.equal(ownAuditTask.source_link,null,'own task does not grant access to its audit');
  assert.equal((await req('tasks/detail?id='+auditTask.id,learnerForTask.cookie)).status,404);
  assert.equal((await req('quality/detail?kind=audit&id='+recordedAudit.audit_id,instructorAgain.cookie)).status,404);
  const taskAgenda=(u,mode,id)=>ok('calendar/view?mode='+mode+'&from='+saved.day+'&to='+plus(saved.day,7),u.cookie).then(x=>x.items.filter(t=>t.route?.type==='task'&&t.route.id===id));
  for(const mode of ['plan','calendar']){assert.equal((await taskAgenda(instructorAgain,mode,auditTask.id)).length,1);assert.equal((await taskAgenda(learnerForTask,mode,auditTask.id)).length,0);}
  const ownNotice=await ok('notifications?limit=50',instructorAgain.cookie);
  assert.equal(ownNotice.items.filter(x=>x.route?.type==='task'&&x.route.id===auditTask.id).length,1);
  const ownCorrection={login:'ordinary-twi-0',password:instructor.account.issued_password,id:auditTask.id,title:auditTaskPacket.title};
  const startedAuditTask=nativeBrowser?await nativeBrowser.changeOwnAuditTask({...ownCorrection,expectedRevision:auditTask.rev,command:'start'}):await ok('tasks/change',instructorAgain.cookie,{id:auditTask.id,expected_revision:auditTask.rev,command:'start',fields:{}});
  assert.equal((await req('tasks/implement',reviewerAgain.cookie,{id:auditTask.id,expected_revision:startedAuditTask.rev,result:'Попытка чужого исполнения'})).status,403);
  const correctionResult='Отклонение разобрано, требуется повторное наблюдение';
  const implementedAuditTask=nativeBrowser?await nativeBrowser.changeOwnAuditTask({...ownCorrection,expectedRevision:startedAuditTask.rev,command:'implement',result:correctionResult}):await ok('tasks/implement',instructorAgain.cookie,{id:auditTask.id,expected_revision:startedAuditTask.rev,result:correctionResult});
  assert.equal(implementedAuditTask.state,'implemented');
  const pendingVerification=await ok('tasks/detail?id='+auditTask.id,reviewerAgain.cookie);
  assert(pendingVerification.cap.verify);assert.equal(pendingVerification.state,'implemented');assert(!pendingVerification.evidence.audits.some(x=>x.id===recordedAudit.audit_id));
  assert.deepEqual(pendingVerification.source_link,{type:'audit',id:recordedAudit.audit_id});
  if(nativeBrowser)await nativeBrowser.inspectAuditTaskVerification({login:'ordinary-twi-1',password:trainer.account.issued_password,id:auditTask.id,title:auditTaskPacket.title,expectedRevision:implementedAuditTask.rev,auditId:recordedAudit.audit_id,result:correctionResult});
  assert((await ok('quality/detail?kind=audit&id='+recordedAudit.audit_id,reviewerAgain.cookie)).related_tasks.some(x=>x.id===auditTask.id&&x.relation==='source'&&x.state==='implemented'));
  assert.equal((await req('tasks/change',reviewerAgain.cookie,{id:auditTask.id,expected_revision:implementedAuditTask.rev,command:'verify',fields:{outcome:'effective',evidence:'Исходный аудит не является повторной проверкой',audit_id:recordedAudit.audit_id,assessment_id:null}})).status,403);
  const transferable=await ok('tasks/create',head.cookie,{request_id:randomUUID(),source:null,title:'Проверить рабочую инструкцию после передачи',owner_id:traineePerson.id,due_on:saved.day,kind:'corrective',priority:'normal'});
  assert.equal((await req('tasks/detail?id='+transferable.id,instructorAgain.cookie)).status,404);
  assert((await ok('tasks/detail?id='+transferable.id,head.cookie)).handoff.some(x=>x.id===instructor.person.id));
  const handedToInstructor=await ok('tasks/change',head.cookie,{id:transferable.id,expected_revision:transferable.rev,command:'handoff',fields:{owner_id:instructor.person.id,reason:'Передача назначенному инструктору'}});
  assert.equal((await req('tasks/detail?id='+transferable.id,learnerForTask.cookie)).status,404);
  assert.equal((await ok('tasks/detail?id='+transferable.id,instructorAgain.cookie)).id,transferable.id);
  assert.equal((await taskAgenda(instructorAgain,'plan',transferable.id)).length,1);
  assert.equal((await taskAgenda(learnerForTask,'plan',transferable.id)).length,0);
  assert.equal((await ok('notifications?limit=50',instructorAgain.cookie)).items.filter(x=>x.route?.id===transferable.id).length,1);
  console.log('LC95_CLEAN6_NATIVE_AUDIT_TASK_ASSIGNED_INSTRUCTOR_OWN_PLAN_NOTICE_HANDOFF_OK');

  // Native monthly matrix on the SAME clean working facts. One sheet for
  // direct unit staff, exact shift/person views, actual level from recorded
  // qualification; the next month copies the layout but not facts or tasks.
  const month=saved.day.slice(0,7),matrixUnit=saved.unit_id,scale=trainOptions.scales[0].id;
  const periodQuery=m=>'matrix/periods?unit_id='+matrixUnit+'&month='+m;
  const beforePeriod=await ok(periodQuery(month),reviewerAgain.cookie);
  assert.equal(beforePeriod.period,null);
  assert.equal((await req('matrix/period/prepare',learnerForTask.cookie,{unit_id:matrixUnit,month,scale_id:scale})).status,403);
  assert.equal((await req('matrix/period/prepare',reviewerAgain.cookie,{unit_id:foreign.id,month,scale_id:scale})).status,403);
  const matrixBrowserScope={login:'ordinary-twi-1',password:trainer.account.issued_password,unitId:matrixUnit};
  const currentPeriod=nativeBrowser?await nativeBrowser.prepareMatrixDraft({...matrixBrowserScope,width:1440,month,scaleId:scale}):await ok('matrix/period/prepare',reviewerAgain.cookie,{unit_id:matrixUnit,month,scale_id:scale});
  const initialDraft=await ok(periodQuery(month),reviewerAgain.cookie);assert.equal(initialDraft.period.id,currentPeriod.id);assert(initialDraft.draft);
  const column=initialDraft.draft.choices.find(x=>x.skill_id===nativeSkill.id&&x.document_id===nativeDraft.id);assert(column);
  const selectionReason='Учебный единый лист по действующей инструкции';
  const selectedPeriod=nativeBrowser?await nativeBrowser.selectMatrixDraft({...matrixBrowserScope,month,periodId:currentPeriod.id,expectedRevision:currentPeriod.rev,keys:[column.key],reason:selectionReason}):await ok('matrix/period/selection',reviewerAgain.cookie,{unit_id:matrixUnit,month,expected_revision:currentPeriod.rev,keys:[column.key],reason:selectionReason});
  const selectedDraft=await ok(periodQuery(month),reviewerAgain.cookie);assert.deepEqual(selectedDraft.draft.selected,[column.key]);assert(selectedDraft.draft.can_confirm);
  const confirmed=nativeBrowser?await nativeBrowser.confirmMatrixDraft({...matrixBrowserScope,month,periodId:currentPeriod.id,expectedRevision:selectedPeriod.rev,keys:[column.key],token:selectedDraft.draft.token}):await ok('matrix/period/confirm',reviewerAgain.cookie,{unit_id:matrixUnit,month,expected_revision:selectedPeriod.rev,token:selectedDraft.draft.token});assert(confirmed.matrix_id);assert.equal(confirmed.state,'active');
  assert.equal((await req('matrix/period/confirm',reviewerAgain.cookie,{unit_id:matrixUnit,month,expected_revision:selectedPeriod.rev,token:selectedDraft.draft.token})).status,409);
  const matrixUrl='matrix/detail?id='+confirmed.matrix_id;
  const fullMatrix=await ok(matrixUrl,reviewerAgain.cookie);
  assert.equal(fullMatrix.monthly,month);assert.equal(fullMatrix.shift_id,null);assert.equal(fullMatrix.columns.length,1);assert.equal(fullMatrix.columns[0].skill_id,nativeSkill.id);
  assert.equal(new Set(fullMatrix.roster.map(x=>x.person_id)).size,fullMatrix.roster.length);
  const qualifiedIndex=fullMatrix.roster.findIndex(x=>x.person_id===traineePerson.id);assert(qualifiedIndex>=0);assert.equal(fullMatrix.cells[qualifiedIndex][0].actual,2);assert.equal(fullMatrix.cells[qualifiedIndex][0].base,2);
  const unknownIndex=fullMatrix.roster.findIndex(x=>x.person_id===otherWorker.id);assert(unknownIndex>=0);assert.equal(fullMatrix.cells[unknownIndex][0].actual,null);
  const personalMatrix=await ok(matrixUrl+'&person_id='+traineePerson.id,reviewerAgain.cookie);assert.deepEqual(personalMatrix.roster.map(x=>x.person_id),[traineePerson.id]);assert.deepEqual(personalMatrix.cells[0],fullMatrix.cells[qualifiedIndex]);
  const firstShiftMatrix=await ok(matrixUrl+'&shift_id='+ps.id,reviewerAgain.cookie);assert(firstShiftMatrix.roster.some(x=>x.person_id===shiftWorker.id));assert(!firstShiftMatrix.roster.some(x=>x.person_id===otherWorker.id));
  const secondShiftMatrix=await ok(matrixUrl+'&shift_id='+otherPs.id,reviewerAgain.cookie);assert(secondShiftMatrix.roster.some(x=>x.person_id===otherWorker.id));assert(!secondShiftMatrix.roster.some(x=>x.person_id===shiftWorker.id));
  assert.equal((await req(matrixUrl,learnerForTask.cookie)).status,404);
  const fullExport={kind:'matrix',id:confirmed.matrix_id,appendix:null};
  await assertNativeMatrixWorkbook(await req('forms/export',reviewerAgain.cookie,fullExport),fullMatrix);
  assert.equal((await req('forms/export',learnerForTask.cookie,fullExport)).status,404);
  for(const view of [personalMatrix,firstShiftMatrix,secondShiftMatrix]){
   assert(view.slice_export_token);
   const payload={kind:'matrix_slice',id:confirmed.matrix_id,person_id:view.view.person_id,shift_id:view.view.shift_id,token:view.slice_export_token};
   await assertNativeMatrixWorkbook(await req('forms/export',reviewerAgain.cookie,payload),view);
   assert.equal((await req('forms/export',reviewerAgain.cookie,{...payload,token:'0'.repeat(64)})).status,409);
   assert.equal((await req('forms/export',learnerForTask.cookie,payload)).status,404);
  }
  if(nativeBrowser)await nativeBrowser.inspectMonthlyMatrix({login:'ordinary-twi-1',password:trainer.account.issued_password,unitId:matrixUnit,month,view:fullMatrix,personId:traineePerson.id,shiftId:ps.id});
  console.log('LC95_CLEAN6G_NATIVE_MATRIX_REAL_XLSX_FULL_AND_FILTERED_PARITY_OK');
  const nextMonth=initialDraft.next_month;
  const nextPeriod=nativeBrowser?await nativeBrowser.prepareMatrixDraft({...matrixBrowserScope,width:390,month:nextMonth,scaleId:scale,previousMatrixId:confirmed.matrix_id}):await ok('matrix/period/prepare',reviewerAgain.cookie,{unit_id:matrixUnit,month:nextMonth,scale_id:null});
  const repeatedNext=await ok('matrix/period/prepare',reviewerAgain.cookie,{unit_id:matrixUnit,month:nextMonth,scale_id:null});assert.equal(repeatedNext.id,nextPeriod.id);assert.equal(repeatedNext.rev,nextPeriod.rev);
  const nextDraft=await ok(periodQuery(nextMonth),reviewerAgain.cookie);assert.deepEqual(nextDraft.draft.selected,[column.key]);assert.equal(nextDraft.draft.scale_id,scale);assert.equal(nextDraft.draft.previous.matrix_id,confirmed.matrix_id);assert(!nextDraft.draft.can_confirm);
  assert.equal(nextDraft.draft.training.filter(x=>x.id===shiftTraining.id).length,1);
  assert.equal((await req('matrix/period/confirm',reviewerAgain.cookie,{unit_id:matrixUnit,month:nextMonth,expected_revision:nextPeriod.rev,token:nextDraft.draft.token})).status,409);
  const layoutName='Учебный шаблон единого листа',layoutReason='Проверка конструктора матрицы';
  const savedLayout=nativeBrowser?await nativeBrowser.saveMatrixTemplate({...matrixBrowserScope,month:nextMonth,expectedRevision:nextPeriod.rev,keys:[column.key],name:layoutName,reason:layoutReason}):await ok('matrix/layout/save',reviewerAgain.cookie,{unit_id:matrixUnit,month:nextMonth,id:null,expected_revision:0,name:layoutName,keys:[column.key],reason:layoutReason});
  assert(savedLayout.usable);assert.deepEqual(savedLayout.keys,[column.key]);
  const appliedLayout=nativeBrowser?await nativeBrowser.applyMatrixTemplate({...matrixBrowserScope,month:nextMonth,periodId:nextPeriod.id,expectedRevision:nextPeriod.rev,template:savedLayout,keys:[column.key],reason:'Повторное использование структуры'}):await ok('matrix/layout/apply',reviewerAgain.cookie,{unit_id:matrixUnit,month:nextMonth,expected_revision:nextPeriod.rev,source:'template',source_id:savedLayout.id,source_revision:savedLayout.rev,reason:'Повторное использование структуры'});
  assert.equal(appliedLayout.id,nextPeriod.id);assert(appliedLayout.manual);
  assert.deepEqual((await ok(periodQuery(nextMonth),reviewerAgain.cookie)).draft.selected,[column.key]);
  console.log('LC95_CLEAN6_NATIVE_MONTHLY_MATRIX_ONE_SHEET_SHIFT_AND_PERSON_COPY_LAYOUT_NO_NEW_FACT_OK');
  for(const {profile,account,approved,t} of issued){
   const revoke={grant_id:approved.grant_id,expected_policy_revision:profile.policy_revision,note:'Отзыв штатного рабочего доступа',confirmed:true};
   assert.equal((await req('lc9/admin-revoke',head.cookie,revoke)).status,403);
   assert.equal((await ok('lc9/admin-revoke',admin.cookie,revoke)).state,'revoked');
   assert(!s.session(account.id,2).permissions.includes(t.right));
   if(t.key==='INSTRUCTOR'){
    const revokedInstructor=await login('ordinary-twi-0',instructor.account.issued_password);
    assert.equal((await req('tasks/detail?id='+auditTask.id,revokedInstructor.cookie)).status,404);
    assert.equal((await req('tasks/detail?id='+transferable.id,revokedInstructor.cookie)).status,404);
   }
   if(t.key==='INTERNAL_TRAINER'){
    const revokedTrainer=await login('ordinary-twi-1',trainer.account.issued_password);
    assert.equal((await ok('center/role-options',revokedTrainer.cookie)).choices.length,0);
    assert.equal((await req(roleQuery('view',nativeDashScope),revokedTrainer.cookie)).status,403);
   }
  }
  // A separate author grant may be added to a learner's existing account,
  // then revoked without removing their personal learning or published SOP.
  const learnerAgain=await login('native-learner',learnerAccount.issued_password);
  const learnerAuthor=await grantAuthor(traineePerson);
  const authorSession=(await ok('session',learnerAgain.cookie)).user;
  assert(authorSession.workspace_actions.includes('sop.constructor'));assert(!authorSession.lc9_navigation.learner_only);
  const temporaryRequest={...deniedCreate,request_id:randomUUID(),title:'Учебный отдельный черновик QA',code:'QA-EXPLICIT-AUTHOR'};
  let draft=await ok('library/save',learnerAgain.cookie,temporaryRequest);
  assert.equal(draft.state,'draft');
  const draftCtx={...nativeCtx,command:'save',id:draft.id,revision_id:draft.revision_id};
  const draftInfo=await ok('library/open',learnerAgain.cookie,draftCtx);assert.equal(draftInfo.expected_revision,draft.rev);
  assert((await ok('sop-approval/detail?id='+draft.revision_id,learnerAgain.cookie)).can_submit);
  if(nativeBrowser){
   const profile={login:'native-learner',password:learnerAccount.issued_password};
   const action='Уточнённый учебный шаг отдельного черновика';
   draft=await nativeBrowser.editAuthorSop({...profile,doc:draft,code:temporaryRequest.code,action});
   const persisted=await ok('library/open',learnerAgain.cookie,draftCtx);assert.equal(persisted.expected_revision,draft.rev);
   assert.equal(JSON.parse(persisted.text).constructor.steps[0].action,action);
   // Independent measured FRV and derived SOP: do this after all existing
   // training/matrix fixtures; never mutate the accepted native SOP.
   const frvTitle='Учебные замеры для приёмки ФРВ',planned=18,observed=30;
   const raw={schemaVersion:'FRV-1.3',study:{studyId:'QA-RELEASE1B-FRV',operationId:'Первая операция TWI'},cycles:[
    {id:'c1',cycleNo:1,phase:'baseline',observations:[{id:'o1',actionRaw:'Проверка',valueType:'VA',durationSec:40,standardCandidate:true}]},
    {id:'c2',cycleNo:2,phase:'improved',observations:[{id:'o2',actionRaw:'Проверка',valueType:'VA',durationSec:20,standardCandidate:true}]},
    {id:'c3',cycleNo:3,phase:'improved',observations:[{id:'o3',actionRaw:'Ожидание',valueType:'WAIT',durationSec:null}]}],
    comparisonApproved:true,standard:{outdated:false,steps:[{action:'Проверка',plannedTimeSec:planned,sourceObservationIds:['o1','o2'],keyMoment:'Учебный КМ',reason:'Учебная причина',valueType:'VA'}]}};
   const {frvSummary}=await import('../src/modules/library/frv-summary.js'),summary={...frvSummary(raw),source:'measured_frv'};
   assert.equal(summary.before,40);assert.equal(summary.after,20);assert.equal(summary.delta,20);assert.equal(summary.missing,1);
   const frvContext={...nativeCtx,kind:'frv'},frvPacket={request_id:randomUUID(),context:frvContext,expected_revision:0,title:frvTitle,code:null,observed_at:saved.day,text:JSON.stringify(raw)};
   const study=await nativeBrowser.saveImportedLibraryDraft({...profile,width:390,packet:frvPacket});
   const reopen=await ok('library/open',learnerAgain.cookie,{...frvContext,command:'save',id:study.id});
   assert.equal(reopen.text,frvPacket.text);assert.equal(reopen.expected_revision,study.rev);
   const final=await nativeBrowser.finalizeAuthorFrv({...profile,study,title:frvTitle,summary});
   const derived=await nativeBrowser.createSopFromAuthorFrv({...profile,study:final,frvTitle,title:'Учебный проект СОП из ФРВ',code:'QA-RELEASE1B-FRV-SOP',operationId:nativeOperation.id,summary,planned,observed});
   const snapshot=await ok('library/origin?id='+derived.revision_id,learnerAgain.cookie);assert.equal(snapshot.study_id,study.id);assert.deepEqual(snapshot.summary,summary);
   // A second independent research starts with an empty editor: no import,
   // AI suggestion or domain event seeding. Preserve the accepted import test.
   const manualTitle='Учебное ФРВ — ручные циклы',manualProfile={...profile,title:manualTitle,day:saved.day};
   const first=await nativeBrowser.createManualFrv({...manualProfile,operationId:nativeOperation.id});
   const edited=await nativeBrowser.changeManualFrv({...manualProfile,prior:first});
   const detail=async id=>(await ok('library/detail?action=frv.read_summary&id='+id,learnerAgain.cookie)).data;
   const pending=await detail(edited.study.id);
   assert.equal(pending.before,40);assert.equal(pending.after,24);assert.equal(pending.comparable,false);assert.equal(pending.delta,null);
   const staleContext={...nativeCtx,origin_id:edited.study.id,origin_revision:edited.study.rev};
   assert.equal((await req('library/open',learnerAgain.cookie,staleContext)).status,422,'Stale FRV candidate must not create a SOP');
   const regenerated=await nativeBrowser.changeManualFrv({...manualProfile,prior:edited,regenerate:true});
   const measured=await detail(regenerated.study.id);
   assert.deepEqual(measured,{totals:{VA:52,NVA_Necessary:0,NVA_Waste:0,WAIT:12,BREAK:0,OTHER:0},cycles:[{index:1,phase:'baseline',seconds:40,complete:true},{index:2,phase:'improved',seconds:24,complete:true}],missing:0,baselineCount:1,improvedCount:1,before:40,after:24,comparable:true,delta:16,percent:40,source:'measured_frv'});
   const manualFinal=await nativeBrowser.finalizeAuthorFrv({...manualProfile,study:regenerated.study,summary:measured});
   const manualSop=await nativeBrowser.createSopFromAuthorFrv({...profile,study:manualFinal,frvTitle:manualTitle,title:'Учебный СОП из ручных замеров',code:'QA-RELEASE1B-MANUAL-SOP',operationId:nativeOperation.id,summary:measured,planned:18,observed:26});
   const manualOrigin=await ok('library/origin?id='+manualSop.revision_id,learnerAgain.cookie);assert.equal(manualOrigin.study_id,manualFinal.id);assert.deepEqual(manualOrigin.summary,measured);
   assert.deepEqual(await detail(study.id),summary,'The separate manual FRV must not change the first investigation');
   console.log('LC95_RELEASE1B_FRV_MANUAL_STALE_REAPPROVE_TRANSFER_OK');
   assert.equal((await ok('library/current-card?document_id='+nativeDraft.id,learnerAgain.cookie)).revision.revision_id,nativeRevision);
  }
  const workerAgain=await login('ordinary',employee.issued_password);
  for(const u of [workerAgain,admin]){
   await libraryDenied(u,'library/card?id='+draft.revision_id);
   await libraryDenied(u,'library/open',nativeCtx);
   await libraryDenied(u,'library/info?kind=sop');
  }
  assert.equal((await ok('lc9/admin-revoke',admin.cookie,{grant_id:learnerAuthor.grant_id,expected_policy_revision:authorProfile.policy_revision,note:'Отзыв только разработки',confirmed:true})).state,'revoked');
  const learnerAfter=(await ok('session',learnerAgain.cookie)).user;
  assert(learnerAfter.lc9_navigation.learner_only);assert(!learnerAfter.workspace_actions.includes('sop.constructor'));assert(learnerAfter.workspace_actions.includes('plan.read'));assert.notEqual(learnerAfter.access_stamp,authorSession.access_stamp);
  await libraryDenied(learnerAgain,'library/card?id='+draft.revision_id);
  await libraryDenied(learnerAgain,'library/open',draftCtx);
  await libraryDenied(learnerAgain,'library/save',{...temporaryRequest,request_id:randomUUID(),context:draftCtx,expected_revision:draft.rev,code:null});
  await libraryDenied(learnerAgain,'library/save',temporaryRequest);
  await libraryDenied(learnerAgain,'library/passport',{id:draft.id,revision_id:draft.revision_id,expected_revision:draft.rev,print_format:'landscape',changed_on:saved.day});
  await libraryDenied(learnerAgain,'sop-approval/submit',{...nativeRoute,revision_id:draft.revision_id,expected_revision:draft.rev});
  assert.equal((await ok('library/current-card?document_id='+nativeDraft.id,learnerAgain.cookie)).revision.revision_id,nativeRevision);
  console.log('LC95_CLEAN4D2C2_NATIVE_EXPLICIT_AUTHOR_GRANT_AND_REVOKE_NO_RECEIPT_BYPASS_OK');
  // Future employment change must not strand the sole access administrator.
  const old=s.employmentDetail(hid.account_id,head.user.credential_revision,aid.employment_id);
  await assert.rejects(s.transferEmployment(hid.account_id,head.user.credential_revision,{id:aid.employment_id,expected_revision:old.rev,unit_id:saved.unit_id,profession_id:prof.id,position_id:null,shift_id:null,valid_from:plus(saved.day,1),mode:'day_5_2',workplace_ids:[],reason:'Попытка убрать кадровое основание единственного администратора'}),reject(409));
  assert.equal(s.employmentDetail(hid.account_id,head.user.credential_revision,aid.employment_id).valid_to,null);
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
  assert(!s.session(aid.account_id,admin.user.credential_revision).lc9_admin.access);assert(s.session(aid.account_id,admin.user.credential_revision).lc9_admin.reference);assert(s.session(employee.id,worker.user.credential_revision).lc9_admin.access);
  await stop();await boot({});
  const backup=await s.copyCheckpoint(copy);copyStore=await openSecureQA({dataDir:copy});assert.equal(copyStore.authenticate('setup',password),null);
  assert(/^[a-f0-9]{64}$/.test(backup.sha256));
  for(const x of extraCases){const restored=copyStore.authenticate(x.name,fixtureSecret(x.account.issued_password));assert(restored);assert(!restored.permissions.includes(issued.find(y=>y.account.id===x.account.id).t.right));assert(!restored.lc9_navigation.profiles.some(p=>p.code==='LC81_TWI_'+x.key));}
  console.log('LC95_CLEAN6_NATIVE_CLEAN_CHECKPOINT_ROLE_REVOCATIONS_REOPEN_OK');
  // Inspect the persisted new database, never seed it with a pilot fixture.
  {
   const bytes=await fs.readFile(path.join(copy,'secure.lc81')),magic=Buffer.from('LC81QA1\n'),{SQL}=await pilotSql(),db=new SQL.Database(new Uint8Array(bytes.subarray(magic.length+65)));
   try{
    const policies=rows(db,'SELECT role_id,permissions_json FROM lc81_policy');
    assert(policies.length>=24);
    const managerId=one(db,"SELECT value FROM lc81_meta WHERE key='manager_role_id'").value;
    const manager=policies.find(p=>p.role_id===managerId);assert(manager);
    assert.deepEqual(JSON.parse(manager.permissions_json),LC9_MANAGER_PERMISSIONS);
    for(const p of policies)assert(JSON.parse(p.permissions_json).every(k=>LC9_PERMISSIONS.includes(k)),p.role_id+' contains an excluded permission');
    assert.equal(one(db,'SELECT count(*) n FROM lc81_grant WHERE role_id=?',[managerId]).n,0,'Reserved technical role must never be granted');
    console.log('LC95_RELEASE2_NATIVE_PERSISTED_PERMISSION_CATALOGUE_OK',policies.length);
    for(const [code,count] of [[AUDIT_CODE,20],[SELF_CODE,16],[PRACTICAL_CODE,11]]){
     const methods=trainingMethods(db,code).filter(m=>m.state==='active');
     assert.equal(methods.length,1,code);assert.equal(practicalCriteria(db,methods[0].id).length,count,code);
    }
    const scales=rows(db,'SELECT id,name FROM rating_scale WHERE archived=0');
    assert.equal(scales.length,1);assert.equal(scales[0].name,CORPORATE_SCALE_NAME);
    assert.deepEqual(rows(db,'SELECT value,label FROM rating_level WHERE scale_id=? ORDER BY value',[scales[0].id]).map(r=>[r.value,r.label]),CORPORATE_SCALE_LEVELS);
    assert.deepEqual(rows(db,'SELECT name FROM skill_category WHERE archived=0').map(r=>r.name),['Производственные навыки']);
    assert.deepEqual(rows(db,'SELECT id,state FROM training_assignment ORDER BY id'),[{id:liveTraining.id,state:'completed'},{id:shiftTraining.id,state:'planned'},{id:localTraining.id,state:'in_progress'}].sort((a,b)=>a.id.localeCompare(b.id)));
    assert.deepEqual(one(db,'SELECT state,revision_id,step,task_id FROM lc834_remark WHERE id=?',[mp4.id]),{state:'accepted',revision_id:localRevision,step:1,task_id:null});
    assert.equal(one(db,'SELECT count(*) n FROM lc9_remark_reviewer WHERE remark_id=?',[mp4.id]).n,1);
    assert.equal(one(db,"SELECT count(*) n FROM lc835_remark_notice WHERE remark_id=? AND basis LIKE 'intake:%'",[mp4.id]).n,2);
    assert.equal(one(db,"SELECT count(*) n FROM lc835_remark_notice WHERE remark_id=? AND kind='remark_assigned'",[mp4.id]).n,0);
    assert.deepEqual(rows(db,'SELECT command FROM lc834_remark_history WHERE remark_id=? ORDER BY rev',[mp4.id]).map(x=>x.command),['begin','submit','take','accept']);
    for(const [plan,assignment] of [[shiftMP3,shiftTraining],[mp3,localTraining]]){
     assert.equal(one(db,'SELECT count(*) n FROM lc81_production_plan_row WHERE plan_id=? AND assignment_id=?',[plan.id,assignment.id]).n,1);
     assert(one(db,'SELECT approved_at FROM lc81_production_plan WHERE id=?',[plan.id]).approved_at);
     assert.equal(one(db,"SELECT count(*) n FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND json_extract(payload_json,'$.command')='approve'",[assignment.id]).n,1);
    }
    assert.deepEqual(rows(db,"SELECT code FROM business_role WHERE code LIKE 'LC81_TWI_%' ORDER BY code").map(x=>x.code),['EMPLOYEE','TRAINEE','INSTRUCTOR','INTERNAL_TRAINER','LINE_MANAGER','SHIFT_HEAD','UNIT_HEAD','HR','CHANGE_AGENT','SAFETY_HEAD','CHIEF_ENGINEER','DIRECTOR','SOP_AUTHOR','OBSERVER','INSTRUCTOR_STATUS_REGISTRAR','TWI_PORTAL_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN','PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR','TWI_EFFECT_PLANNER','TWI_FACT_REGISTRAR','TWI_FACT_VERIFIER'].map(k=>'LC81_TWI_'+k).sort());
    console.log('LC95_CLEAN6K_NATIVE_PRESET_CATALOGUE_24_OK');
    assert.equal(one(db,'SELECT count(*) n FROM economic_effect WHERE id=? AND action_id=?',[effect.id,leadTask.id]).n,1);
    assert.deepEqual(rows(db,'SELECT id,state,gross_minor,recurring_minor,investment_minor,registered_by,verifier_id FROM economic_fact ORDER BY id'),[
      {id:moneyDraft.id,state:'void',gross_minor:130000,recurring_minor:10000,investment_minor:20000,registered_by:tid.person_id,verifier_id:registrarPerson.id},
      {id:moneyReplacement.id,state:'confirmed',gross_minor:120000,recurring_minor:10000,investment_minor:20000,registered_by:tid.person_id,verifier_id:registrarPerson.id},
      {id:otherMoneyDraft.id,state:'void',gross_minor:120000,recurring_minor:10000,investment_minor:20000,registered_by:registrarPerson.id,verifier_id:null}
     ].sort((a,b)=>a.id.localeCompare(b.id)));
    assert.equal(one(db,'SELECT value FROM lc81_meta WHERE key=?',['lc9.portal_effect.basis:'+effectGrant2.grant_id]).value,initialPortalGrant);
    assert.notEqual(portalGrant2.grant_id,initialPortalGrant);assert.equal(one(db,'SELECT state FROM lc81_grant WHERE id=?',[initialPortalGrant]).state,'revoked');
    console.log('LC95_CLEAN6K_NATIVE_EFFECT_CHECKPOINT_CONFIRMED_VOID_FACTS_OK');
    assert.equal(one(db,'SELECT count(*) n FROM action_item WHERE id IN (?,?)',[directorTask.id,leadTask.id]).n,2);
    assert.deepEqual(one(db,'SELECT owner_id,state,rev FROM action_item WHERE id=?',[leadTask.id]),{owner_id:other.id,state:'verified',rev:verified.rev});
    assert.equal(one(db,'SELECT count(*) n FROM change_event WHERE entity_type=? AND entity_id=? AND operation=?',['action_item',leadTask.id,'create']).n,1);
    assert.equal(one(db,'SELECT count(*) n FROM action_verification WHERE action_id=?',[leadTask.id]).n,1);
    assert.equal(one(db,'SELECT valid_to FROM lc9_reporting_line WHERE id=?',[substitution.id]).valid_to,saved.day);
    assert.equal(one(db,'SELECT count(*) n FROM lc81_meta WHERE key LIKE ?', ['lc9.leadership.task:%']).n,5);
    assert.equal(one(db,'SELECT owner_id FROM action_item WHERE id=?',[resultTask.id]).owner_id,other.id);
    assert.equal(one(db,'SELECT count(*) n FROM change_event WHERE entity_type=? AND entity_id=? AND operation=?',['action_item',resultTask.id,'create']).n,1);
    assert.equal(one(db,'SELECT count(*) n FROM action_verification WHERE action_id=?',[resultTask.id]).n,0);
    assert.equal(one(db,'SELECT owner_id FROM action_item WHERE id=?',[shopTask.id]).owner_id,shopPerson.id);
    assert.equal(one(db,'SELECT count(*) n FROM org_unit WHERE id=? AND kind=?',[shop.id,'Цех']).n,1);
    const productionProof=JSON.parse(one(db,'SELECT value FROM lc81_meta WHERE key=?',['lc9.production_reporting.basis:'+masterLink.id]).value);
    assert.equal(productionProof.subject_employment_id,master.employment_id);assert.equal(productionProof.manager_employment_id,shopPerson.employment_id);assert.equal(productionProof.master_grant_id,masterLogin.approved.grant_id);
    assert.equal(one(db,'SELECT owner_id FROM action_item WHERE id=?',[commercialTask.id]).owner_id,complexManager.id);
    assert.equal(one(db,'SELECT count(*) n FROM person_assignment WHERE person_id=?',[master.id]).n,1);
    assert.equal(one(db,'SELECT count(*) n FROM lc81_account WHERE person_id=?',[master.id]).n,1);
    assert.equal(one(db,'SELECT count(*) n FROM role_assignment WHERE person_id=?',[master.id]).n,1);
    const areaGrants=rows(db,'SELECT state,scope_json,assignment_id FROM lc81_grant WHERE account_id=?',[masterLogin.account.id]);assert.equal(areaGrants.length,4);assert.equal(new Set(areaGrants.map(x=>x.assignment_id)).size,1);assert.deepEqual(areaGrants.map(x=>[JSON.parse(x.scope_json).unit_id,x.state]).sort(),[[areaA.id,'revoked'],[areaB.id,'revoked'],[areaC.id,'revoked'],[areaB.id,'active']].sort());
    console.log('LC95_CLEAN4C3_NATIVE_TWO_AREAS_AND_COMMERCIAL_TASK_CHECKPOINT_OK');
    console.log('LC95_CLEAN4C2B_NATIVE_TASK_AND_REPORTING_CHECKPOINT_OK');
    assert.equal(rows(db,'SELECT id FROM training_session WHERE assignment_id=?',[liveTraining.id]).length,liveStages.length);
    assert.deepEqual(one(db,'SELECT state,completed_assessment_id FROM schedule_event WHERE id=?',[livePlan.id]),{state:'done',completed_assessment_id:recordedPractical.practical_id});
    assert.equal(rows(db,"SELECT id FROM assessment_session WHERE assignment_id=? AND assessment_kind='practical' AND state='confirmed'",[liveTraining.id]).length,1);
    assert.equal(rows(db,'SELECT id FROM assessment_item WHERE session_id IN(SELECT id FROM assessment_session WHERE assignment_id=?)',[liveTraining.id]).length,1);
    assert.equal(rows(db,"SELECT id FROM admission_decision WHERE assignment_id=? AND decision='granted'",[liveTraining.id]).length,1);
    assert.deepEqual(one(db,'SELECT state,completed_audit_id FROM schedule_event WHERE id=?',[liveAuditPlan.id]),{state:'done',completed_audit_id:recordedAudit.audit_id});
    assert.equal(one(db,'SELECT training_session_id FROM audit_session WHERE id=?',[recordedAudit.audit_id]).training_session_id,observedSession.id);
    assert.equal(JSON.parse(one(db,"SELECT payload_json FROM change_event WHERE entity_type='schedule_event' AND entity_id=? AND operation='create'",[liveAuditPlan.id]).payload_json).lesson_id,auditSecondLessonId);
    assert.equal(rows(db,'SELECT id FROM audit_response WHERE audit_id=?',[recordedAudit.audit_id]).length,20);
    assert.deepEqual(one(db,'SELECT revision_id,method_id,source_sha256 FROM sop_evaluation WHERE id=?',[nativeEvaluation.id]),{revision_id:nativeRevision,method_id:evaluationMethod.id,source_sha256:evaluationRevision.source_sha256});
    assert.equal(one(db,'SELECT count(*) n FROM sop_evaluation_response WHERE evaluation_id=?',[nativeEvaluation.id]).n,20);
    assert.equal(one(db,'SELECT count(*) n FROM sop_evaluation_response WHERE evaluation_id=? AND value=0',[nativeEvaluation.id]).n,2);
    assert.deepEqual(one(db,'SELECT a.owner_id,a.state,f.audit_response_id FROM action_item a JOIN finding f ON f.id=a.finding_id WHERE a.id=?',[auditTask.id]),{owner_id:instructor.person.id,state:'implemented',audit_response_id:deviation.response_id});
    assert.equal(one(db,'SELECT owner_id FROM action_item WHERE id=?',[transferable.id]).owner_id,instructor.person.id);
    assert.equal(one(db,'SELECT count(*) n FROM action_verification WHERE action_id=?',[auditTask.id]).n,0);
    assert.deepEqual(one(db,'SELECT matrix_id,origin_id FROM lc9_matrix_period WHERE id=?',[nextPeriod.id]),{matrix_id:null,origin_id:currentPeriod.id});
    assert.equal(one(db,'SELECT matrix_id FROM lc9_matrix_period WHERE id=?',[currentPeriod.id]).matrix_id,confirmed.matrix_id);
    console.log('LC95_CLEAN6_NATIVE_AUDIT_TASK_MATRIX_COPY_REOPEN_CHECKPOINT_OK');
    assert.deepEqual(one(db,'SELECT state,completed_self_id FROM schedule_event WHERE id=?',[liveSelfPlan.id]),{state:'done',completed_self_id:finalSelf.fact_id});
    assert.equal(one(db,'SELECT state FROM lc9_self_plan WHERE schedule_id=?',[liveSelfPlan.id]).state,'reviewed');
    assert.deepEqual(rows(db,'SELECT fact_id,disposition FROM lc9_self_attempt WHERE schedule_id=? ORDER BY attempt_no',[liveSelfPlan.id]),[{fact_id:recordedSelf.fact_id,disposition:'returned'},{fact_id:finalSelf.fact_id,disposition:'reviewed'}]);
    assert.equal(rows(db,'SELECT id FROM mentor_self_evaluation WHERE person_id=?',[instructor.person.id]).length,2);
    const auth=rows(db,'SELECT id,person_id,operation_id FROM mentor_authorization');
    assert.deepEqual(auth.sort((a,b)=>a.id.localeCompare(b.id)),[{id:nativeAuthority.id,person_id:instructor.person.id,operation_id:nativeOperation.id},{id:localAuthority.id,person_id:localTeacherPerson.id,operation_id:localOp.id}].sort((a,b)=>a.id.localeCompare(b.id)));
    assert.equal(one(db,'SELECT state FROM document_revision WHERE id=?',[localRevision]).state,'effective');
    assert.equal(one(db,'SELECT count(*) n FROM training_session WHERE assignment_id=?',[localTraining.id]).n,1);
    assert.equal(one(db,'SELECT duration_minutes FROM training_session WHERE assignment_id=?',[localTraining.id]).duration_minutes,10);
    console.log('LC95_CLEAN4D1_NATIVE_AREA_FACT_CHECKPOINT_OK');
     assert(isCleanLc9(db));checkCleanLc9Schema(db);
     // Old-shaped inputs must be rejected before touching removed tables.
     assert.equal(enrollmentResource(db,{program_id:randomUUID()},saved.day),null);
     assert.equal(preparationResource(db,{adaptation_id:randomUUID()},saved.day),null);
     assert.equal(historyWorkspace(db,{scope:()=>true}),false);
     for(const kind of ['credential_due','appointment_due']){assert(isRetiredExtraReminderKind(kind));assert.equal(extraReminderView(db,{}, {kind}),null);assert.equal(extraReminderEvidence(db,{kind},{}),false);}
     assert(!isRetiredExtraReminderKind('authorization_due'));
     console.log('LC95_CLEAN6_NATIVE_RETIRED_PROJECTIONS_FAIL_CLOSED_OK');
    for(const name of RETIRED_LC9_TABLES)assert.equal(rows(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[name]).length,0,name);
    db.run('PRAGMA foreign_keys=ON');
    assert.throws(()=>db.run('UPDATE mentor_authorization SET credential_id=? WHERE id=?',[randomUUID(),nativeAuthority.id]),/no such column|has no column named/);
    const event={id:randomUUID(),entity_type:'mentor_credential',entity_id:randomUUID(),operation:'create',expected_revision:0,payload:{},occurred_at:new Date().toISOString()};
    assert.throws(()=>applyEvent(db,event),/Модуль исключён/);
    const attempt=(entity_type,payload)=>applyEvent(db,{...event,id:randomUUID(),entity_type,payload});
    assert.throws(()=>attempt('mentor_authorization',{credential_id:randomUUID()}),/не ссылается на сертификат/);
    assert.throws(()=>attempt('mentor_authorization',{credential_id:null,external_basis:'Недопустимый старый формат'}),/не ссылается на сертификат/);
    assert.throws(()=>attempt('training_assignment',{enrollment_id:null}),/не ссылается на старую программу/);
    const eventPayload=JSON.parse(rows(db,"SELECT payload_json FROM change_event WHERE entity_type='mentor_authorization' AND entity_id=? AND operation='create'",[nativeAuthority.id])[0].payload_json);
    assert(!Object.hasOwn(eventPayload,'credential_id')&&!Object.hasOwn(eventPayload,'appointment_id'));
    for(const [table,columns] of [['mentor_authorization',['credential_id','appointment_id']],['training_assignment',['enrollment_id','program_task_id']],['action_item',['followup_enrollment_id']]]){
     assert(!rows(db,'SELECT name FROM pragma_table_info(?)',[table]).some(x=>columns.includes(x.name)),table);
    }
    console.log('LC95_CLEAN3C_NO_RETIRED_COLUMNS_OR_EVENT_FIELDS_OK');
    db.run('BEGIN');
    try{
     db.run('ALTER TABLE mentor_authorization ADD COLUMN credential_id TEXT');
     assert.throws(()=>checkCleanLc9Schema(db),/исключённая колонка/);
    }finally{db.run('ROLLBACK')}
    db.run('BEGIN');
    try{
     db.run("UPDATE meta SET value='1' WHERE key='lc9.clean_schema'");
     assert.throws(()=>checkCleanLc9Schema(db),/Нужна новая база LC9/);
    }finally{db.run('ROLLBACK')}
    assert.throws(()=>attempt('training_assignment',{enrollment_id:randomUUID()}),/не ссылается на старую программу/);
    assert.throws(()=>attempt('action_item',{command:'link_followup',type:'enrollment'}),/Связь со старой программой исключена/);
    assert.throws(()=>createCleanLc9Schema(db),/только до создания данных/);
    // A reintroduced retired table or FK is not silently accepted.
    db.run('BEGIN');
    try{
     db.run('CREATE TABLE twi_supplement(id TEXT PRIMARY KEY)');
     assert.throws(()=>checkCleanLc9Schema(db),/исключённая таблица/);
    }finally{db.run('ROLLBACK')}
    db.run('BEGIN');
    try{
     db.run('CREATE TABLE clean_qa_invalid_fk(id TEXT PRIMARY KEY, ref TEXT REFERENCES training_program(id))');
     assert.throws(()=>checkCleanLc9Schema(db),/Запрещённая внешняя связь/);
    }finally{db.run('ROLLBACK')}
    // Detached copy only: archiving a free person must still work without
    // the retired enrollment registry; active links remain checked.
    const extra=randomUUID(),at=new Date().toISOString();
    assert(applyEvent(db,{id:randomUUID(),entity_type:'person',entity_id:extra,operation:'create',expected_revision:0,payload:{employee_code:'CLEAN-ARCHIVE-QA',display_name:'Проверка архива'},occurred_at:at}));
    assert(applyEvent(db,{id:randomUUID(),entity_type:'person',entity_id:extra,operation:'archive',expected_revision:1,payload:null,occurred_at:at}));
    checkCleanLc9Schema(db);
    console.log('LC95_CLEAN3B_PHYSICAL_SCHEMA_NO_RETIRED_TABLES_OR_FOREIGN_KEYS_OK');

    // Positive domain smoke on this detached copy of the real new database.
    // Reuse only the synthetic SOP content builder, NEVER its pilot fixture,
    // database, legacy facts or accounts. This is intentionally a domain test,
    // not proof of the protected director signing workflow.
    const nativeAuth=one(db,'SELECT * FROM mentor_authorization WHERE id=?',[nativeAuthority.id]);
    assert(authorizationValid(db,nativeAuth.id,saved.day));
    assert.equal(externalAuthorizationBasis(db,nativeAuth),authority.fields.external_basis);
    const sop=await makeSop('Рабочая операция новой базы');
    let clock=Date.parse(saved.day+'T12:00:00Z');
    const save=async(entity_type,payload,entity_id=randomUUID())=>{
     const prior=one(db,'SELECT * FROM '+entity_type+' WHERE id=?',[entity_id]);
     const e={id:randomUUID(),entity_type,entity_id,operation:prior?'update':'create',expected_revision:prior?.rev||0,payload,occurred_at:new Date(clock++).toISOString()};
     await verifyDomainEvents([e],async ref=>ref.sha256===sop.source.sha256?sop.text:null);
     assert(tx(db,()=>applyEvent(db,e)));return e;
    };
    const skill=nativeSkill.id;
    const document=await save('document',{command:'create',code:'LC9-CLEAN-SOP',title:'Рабочая операция новой базы',operation_id:nativeOperation.id,source:sop.source,projection:sop.projection});
    const revision_id=document.id,actor_id=trainer.person.id;
    await save('document',{command:'passport',revision_id,print_format:'portrait',changed_on:saved.day},document.entity_id);
    for(const command of ['submit','approve','effect'])await save('document',{command,revision_id,actor_id,note:''},document.entity_id);
    const config={followups:2,segments:[],realShow:null,realTry:null,hazardous:false};
    const payload={trainee_id:emp.id,mentor_id:instructor.person.id,supervisor_id:null,authorization_id:nativeAuthority.id,revision_id,source:sop.source,skill_id:skill,scale_id:scales[0].id,target_level:2,assigned_by:actor_id,assigned_on:saved.day,due_on:plus(saved.day,30),reason:'Обычное TWI на новой схеме',variant:'classic',method_version:'JI-2',method_config:config,shift_id:null,plan_reviewed:true};
    const assignment=(await save('training_assignment',payload)).entity_id;
    const record=()=>one(db,'SELECT * FROM training_assignment WHERE id=?',[assignment]);
    assert(!Object.hasOwn(record(),'enrollment_id')&&!Object.hasOwn(record(),'program_task_id'));
    assert(trainingAssignmentResource(db,assignment,saved.day).assigned.includes(instructor.person.id));
    await save('training_assignment',{command:'approve',responsible_id:actor_id,head_id:hid.person_id,approved_on:saved.day,note:'Доменная проверка согласованного назначения'},assignment);
    const stages=ji2Stages('classic',config),stage=async(code)=>save('training_session',{assignment_id:assignment,assignment_rev:record().rev,stage_code:code,held_at:saved.day+'T08:00',duration_minutes:10,result:'completed',notes:'Факт доменной проверки',witness_id:null,mentor_ack:true,trainee_ack:true});
    for(const x of stages.filter(x=>x.phase!=='followup'))await stage(x.code);
    const method=trainingMethods(db,PRACTICAL_CODE).find(m=>m.state==='active');
    const practical=await save('assessment_session',{command:'practical',assignment_id:assignment,assignment_rev:record().rev,evaluator_id:instructor.person.id,assessed_on:saved.day,method_id:method.id,responses:practicalCriteria(db,method.id).map(x=>({criterion_id:x.id,value:1,note:''})),conclusion:'basic',feedback:'Доменный результат практической оценки'});
    assert.equal(one(db,'SELECT state FROM assessment_session WHERE id=?',[practical.entity_id]).state,'confirmed');
    assert.equal(rows(db,'SELECT id FROM assessment_item WHERE session_id IN(SELECT id FROM assessment_session WHERE assignment_id=?)',[assignment]).length,0,'Практическая оценка не выставляет компетенцию автоматически');
    assert.equal(rows(db,'SELECT id FROM admission_decision WHERE assignment_id=?',[assignment]).length,0,'Практическая оценка не выдаёт допуск автоматически');
    for(const x of stages.filter(x=>x.phase==='followup'))await stage(x.code);
    assert(progressFor(db,record()).complete);assert.equal(record().state,'completed');
    checkCleanLc9Schema(db);
    console.log('LC95_CLEAN3C_NEW_SCHEMA_NATIVE_SOP_JI2_PRACTICAL_DOMAIN_OK');
   }finally{db.close()}
  }
  console.log('LC95_CLEAN_NEW_FIRST_SETUP_METHODS_AND_WORKING_ROLE_REQUESTS_OK');
  assert.throws(()=>copyStore.lc9FirstSetup(op.user.id,1),reject(403));await copyStore.close();copyStore=null;
  // On the detached synthetic copy only, give a correctly checksummed
  // checkpoint each retired permission. Opening must fail on policy
  // integrity, not a bad checksum or a missing file. Never migrate it.
  {
   const file=path.join(copy,'secure.lc81'),magic=Buffer.from('LC81QA1\n'),original=await fs.readFile(file),{SQL}=await pilotSql();
   try{
    for(const forbidden of LC9_RETIRED_PERMISSIONS){
     const db=new SQL.Database(new Uint8Array(original.subarray(magic.length+65)));
     try{
      const id=one(db,"SELECT value FROM lc81_meta WHERE key='manager_role_id'").value;
      const p=one(db,'SELECT permissions_json FROM lc81_policy WHERE role_id=?',[id]);
      db.run('UPDATE lc81_policy SET permissions_json=? WHERE role_id=?',[JSON.stringify([...JSON.parse(p.permissions_json),forbidden]),id]);
      const body=Buffer.from(db.export());
      await fs.writeFile(file,Buffer.concat([magic,Buffer.from(createHash('sha256').update(body).digest('hex')+'\n'),body]));
     }finally{db.close()}
     await assert.rejects(async()=>{const unexpected=await openSecureQA({dataDir:copy});await unexpected.close()},e=>e?.status===503&&e.lc81StorageStep==='CHECKPOINT'&&e.message==='Исключённое архивное право в чистой базе LC9',forbidden);
     await assert.rejects(fs.access(path.join(copy,'writer.lock')),e=>e?.code==='ENOENT');
    }
   }finally{await fs.writeFile(file,original)}
   copyStore=await openSecureQA({dataDir:copy});assert.equal(copyStore.authenticate('setup',password),null);
   await copyStore.close();copyStore=null;
   console.log('LC95_RELEASE2_NATIVE_RETIRED_POLICY_CHECKPOINT_FAIL_CLOSED_OK',LC9_RETIRED_PERMISSIONS.length);
  }
  // Simulate an already lost admin in an isolated checkpoint (not an API
  // path): corrupt neither history nor data, but revoke its final live grant.
  await stop();
  const file=path.join(dataDir,'secure.lc81'),magic=Buffer.from('LC81QA1\n'),packed=await fs.readFile(file),{SQL}=await pilotSql(),db=new SQL.Database(new Uint8Array(packed.subarray(magic.length+65)));
  try{db.run("UPDATE lc81_grant SET state='revoked',revoked_at=? WHERE id=?",[new Date().toISOString(),successor.grant_id]);const bytes=Buffer.from(db.export());await fs.writeFile(file,Buffer.concat([magic,Buffer.from(createHash('sha256').update(bytes).digest('hex')+'\n'),bytes]))}finally{db.close()}
  await boot({ownerMaintenance:true});assert(!s.session(employee.id,worker.user.credential_revision).lc9_admin.access);
  const recovered=await s.lc9OwnerAccessAppointment({mode:'recover',person_id:aid.person_id,login:null,password:null,reason:'Восстановление утраченного доступа владельцем',confirmed:true});
  assert.equal(recovered.account_id,aid.account_id);
  const restored=await login('first-admin');assert(restored.user.lc9_admin.access&&restored.user.lc9_admin.reference);
  assert(s.listResources(hid.account_id,'person.read_directory').some(r=>r.id===emp.id));
  assert.equal((await req('lc9/first-setup',restored.cookie)).status,403);
  assert.equal((await req('login',null,{login:'setup',password})).status,401);
  console.log('LC9_FIRST_SETUP_EMPTY_HTTP_INDEPENDENT_CLOSE_ORDINARY_ACCESS_OWNER_REPLACEMENT_RECOVERY_OK');
 }finally{await nativeBrowser?.close();await stop();await legacyStore?.close();await copyStore?.close();await fs.rm(root,{recursive:true,force:true})}
});
