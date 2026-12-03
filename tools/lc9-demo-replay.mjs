// Full-year synthetic replay through native commands only; never portal startup.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {mock} from 'node:test';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import * as plan from './lc9-demo-plan.mjs';
import {replayHistory} from './lc9-demo-history.mjs';
import {pilotSql} from '../server/lc74-store.mjs';
import {one,rows} from '../src/core/primitives.js';
const secret=()=>randomBytes(24).toString('base64url'),note='DEMO: synthetic scenario; not for performing work',origin='https://demo.invalid';
const idx=(xs,k='key')=>new Map(xs.map(p=>[p[k],p]));
const peopleByLogin=idx(plan.people.filter(p=>p.login),'login'),unitIndex=idx(plan.units),protectedKeys=new Set(['unit_head','director','safety_head','chief_engineer','twi_effect_planner','twi_fact_registrar','twi_fact_verifier','instructor_status_registrar']);
const args=process.argv.slice(2);assert((args.length===2||args.length===4&&args[2]==='--from-roster')&&args[0]==='--new-demo','Usage: node tools/lc9-demo-replay.mjs --new-demo /absolute/lc9-demo-unique [--from-roster /absolute/lc9-demo-roster]');
const root=args[1];assert(path.isAbsolute(root)&&/^lc9-demo-[a-zA-Z0-9_-]+$/.test(path.basename(root))&&path.normalize(root)===root,'Explicit new lc9-demo-* directory required');assert.equal(await fs.realpath(path.dirname(root)),path.dirname(root),'Parent must be a real canonical directory');
const source=args[3]??null;
if(source){assert(path.isAbsolute(source)&&/^lc9-demo-[a-zA-Z0-9_-]+$/.test(path.basename(source))&&path.normalize(source)===source&&await fs.realpath(source)===source&&source!==root&&!root.startsWith(source+path.sep)&&!source.startsWith(root+path.sep),'Explicit separate canonical demo roster required');}
process.umask(0o077);await fs.mkdir(root,{mode:0o700}); // exclusive, no overwrite or existing data
const dataDir=path.join(root,'data'),writePrivate=(name,value)=>fs.writeFile(path.join(root,name),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});
const report={scenario:plan.scenarioVersion,seed:plan.seed,calendar:plan.calendar,status:'INCOMPLETE',expected:plan.expectedCounts,counts:{},blocks:[],receipts:{},roleChecks:{}};
let interrupted=false;process.once('SIGINT',()=>{interrupted=true;});process.once('SIGTERM',()=>{interrupted=true;});
let store,server,base,epoch=0,phase='setup',day=plan.calendar.from,operationLabel='',clock=Date.parse(day+'T02:00:00Z');mock.timers.enable({apis:['Date'],now:clock});
function setDay(d){assert(d>=day,'Replay cannot run backwards');if(d!==day){day=d;clock=Date.parse(d+'T02:00:00Z');mock.timers.setTime(clock);}}
function tick(){clock+=10;mock.timers.setTime(clock);}
const users=new Map(),unitIds=new Map(),placeIds=new Map(),opIds=new Map(),professionIds=new Map(),positionIds=new Map(),shiftIds=new Map(),staff=new Map(),grants=new Map(),reporting=new Map();
const identity=login=>({login,password:secret(),cookie:null,epoch:-1,day:null,id:null});for(const p of plan.people)if(p.login)users.set(p.login,identity(p.login));
const owner=identity('demo.setup-operator'),access=users.get('demo.access'),ref=users.get('demo.references'),bootstrapHead=users.get('demo.bootstrap-head'),portal=users.get('demo.portal-owner');
const user=login=>{const u=users.get(login);assert(u,'Missing actor '+login);return u;};
const person=key=>{const p=staff.get(key);assert(p,'Missing employee '+key);return p;};
const loginPerson=login=>person(peopleByLogin.get(login).key);
const getId=(m,key)=>{const x=m.get(key);assert(x,'Missing receipt '+key);return typeof x==='string'?x:x.id;};
const say=(label,n)=>console.log('LC9_DEMO',label,n??'');
async function open(opts={}){store=await openSecureQA({dataDir,nativeOnly:true,...opts});}
async function serve(){server=createSecureQAServer({store,origin,cloudAiEnabled:false,editorAiEnabled:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';epoch++;}
async function stop(){if(server){await new Promise(r=>{server.close(r);server.closeAllConnections?.()});server=null;}await store?.close();store=null;}
async function request(route,u,body){assert(!interrupted,'Interrupted at command boundary');tick();return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(120000)});}
async function checked(r,route,login){if(r.status!==200){const data=await r.json().catch(()=>({}));const e=new Error(route+' '+(login??'')+' '+r.status+' '+String(data.error??'').slice(0,220));e.status=r.status;e.route=route.split('?')[0];throw e;}return r.json();}
async function authenticate(u){u.cookie=null;const r=await request('login',null,{login:u.login,password:u.password});u.user=(await checked(r,'login',u.login)).user;u.cookie=r.headers.get('set-cookie').split(';')[0];u.epoch=epoch;u.day=day;u.id=u.user.id;}
async function login(u){await authenticate(u);if(u.user.password_change_required){const next=secret();await checked(await request('password/change',u,{current_password:u.password,new_password:next}),'password/change',u.login);u.password=next;await authenticate(u);}assert(!u.user.password_change_required,u.login);}
async function ok(route,u,body){if(typeof u==='string')u=user(u);if(u&&(u.epoch!==epoch||u.day!==day))await login(u);return checked(await request(route,u,body),route,u?.login);}
const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
const orgLink=f=>ok('admin/lc9-organisation',ref,f),personnelLink=f=>ok('lc9/personnel-links',bootstrapHead,f);
let site,initialGrant,roleOptions;
async function setup(){
 await open({initialize:true,firstSetup:true,login:owner.login,password:owner.password,siteTimeZone:plan.calendar.zone});await serve();await login(owner);
 const b=unitIndex.get('BASE'),initial=plan.people.filter(p=>p.initial),setupPlan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'LC9-DEMO',name:'DEMO: LC9 synthetic plant'},unit:{code:b.code,name:b.name,kind:b.kind,branch:b.branch},people:initial.map(p=>({employee_code:p.employee_code,display_name:p.name,login:p.login,password:user(p.login).password,roles:p.roles.filter(r=>r.key!=='twi_effect_planner').map(r=>r.key)}))};
 const preview=await ok('lc9/first-setup/preview',owner,setupPlan),result=await ok('lc9/first-setup/configure',owner,{plan:setupPlan,confirmation:preview.confirmation,confirmed:true});
 site=result.site;unitIds.set('BASE',result.unit_id);initialGrant=result.roster.flatMap(r=>r.grants).find(g=>g.key==='unit_head');
 for(const p of initial){const r=result.roster.find(r=>r.login===p.login);assert(r);staff.set(p.key,{id:r.person_id,employment_id:r.employment_id,rev:1,unit:p.unit});await login(user(p.login));}
 assert((await ok('lc9/first-setup',owner)).can_close);await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});say('first-setup',initial.length);
}
async function grant(p,r,until=plan.calendar.grantEnd){const role=roleOptions.find(x=>x.code==='LC81_TWI_'+r.key.toUpperCase());assert(role,'No exact role '+r.key);const scope=r.shift?{kind:'shift',unit_id:getId(unitIds,r.area),shift_id:getId(shiftIds,r.area+'-'+r.shift)}:r.area?{kind:'unit_tree',unit_id:getId(unitIds,r.area)}:{kind:role.scopes[0]};const e=person(p.key);const req=await ok('lc9/access-request',bootstrapHead,{person_id:e.id,employment_id:e.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope,valid_to:until,reason:note});const receipt=await ok('lc9/access-request/change',access,{id:req.id,expected_revision:req.rev,command:'approve',note});assert.equal(receipt.state,'approved');grants.set(p.login+'|'+r.key+'|'+(r.area??'')+'|'+(r.shift??''),receipt.grant_id);return receipt;}
async function roster(){
 for(const u of plan.units.filter(u=>u.parent)){operationLabel=u.key;const r=await directory(ref,'org_unit',{code:u.code,name:u.name,kind:u.kind,parent_id:getId(unitIds,u.parent)});unitIds.set(u.key,r.id);await orgLink({command:'classify_branch',unit_id:r.id,kind:u.branch,effective_from:day,expected_revision:0,note});}
 for(const p of plan.professions){const r=await directory(ref,'profession',{code:p.code,name:p.name});professionIds.set(p.key,r.id);}
 for(const p of new Set(plan.positionPlan.map(p=>p.position))){const r=await directory(ref,'position',{code:'DEMO-POS-'+p.toUpperCase(),name:'DEMO: '+p});positionIds.set(p,r.id);}
 for(const s of plan.shifts){const r=await directory(ref,'work_shift',{code:s.code,name:s.name});shiftIds.set(s.unit+'-'+s.key,r.id);await orgLink({command:'bind_shift',shift_id:r.id,unit_id:getId(unitIds,s.unit),local_code:s.code,valid_from:day,valid_to:null,note});}
 for(const w of plan.workplaces){const r=await directory(bootstrapHead,'workplace',{unit_id:getId(unitIds,w.unit),code:w.code,name:w.name});placeIds.set(w.key,r.id);}
 for(const p of plan.people.filter(p=>!p.initial)){
  operationLabel=p.key;const pos=plan.positionPlan.find(x=>x.person===p.key),places=plan.placeAssignments.filter(x=>x.person===p.key).map(x=>getId(placeIds,x.place));
  const r=await ok('directory/change',bootstrapHead,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:p.employee_code,display_name:p.name,unit_id:getId(unitIds,p.unit),profession_id:pos.profession?getId(professionIds,pos.profession):null,position_id:getId(positionIds,pos.position),shift_id:p.shift?getId(shiftIds,p.unit+'-'+p.shift):null},initial:{valid_from:day,mode:p.mode,workplace_ids:places,reason:note}});staff.set(p.key,{...r,unit:p.unit});if(staff.size%20===0)say('staff',staff.size);
 }
 assert.equal(staff.size,plan.expectedCounts.people);say('staff',staff.size);
 for(const p of plan.people.filter(p=>p.login&&!p.initial)){operationLabel=p.key;const u=user(p.login),r=await ok('lc9/admin-account',access,{command:'create',person_id:person(p.key).id,login:p.login,note,confirmed:true});assert(r.issued_password);u.password=r.issued_password;await login(u);assert.equal(u.user.permissions.length,0);if([...users.values()].filter(x=>x.id).length%20===0)say('accounts',[...users.values()].filter(x=>x.id).length);}
 roleOptions=(await ok('lc9/access-requests',bootstrapHead)).roles;
 for(const p of plan.people.filter(p=>p.login&&!p.initial)){operationLabel=p.key;for(const r of p.roles.filter(r=>!protectedKeys.has(r.key)))await grant(p,r);if(grants.size%20===0)say('ordinary-grants',grants.size);}
 await stop();await open({ownerMaintenance:true});
 for(const p of plan.people.filter(p=>p.login))for(const r of p.roles.filter(r=>protectedKeys.has(r.key)&&!(p.initial&&r.key==='unit_head'))){operationLabel=p.key+' '+r.key;const g=await store.lc9OwnerWorkAppointment({role_key:r.key,person_id:person(p.key).id,scope_unit_id:r.area==='SITE'?site:getId(unitIds,r.area),valid_to:plan.calendar.grantEnd,reason:note,confirmed:true});grants.set(p.login+'|'+r.key+'|'+(r.area??'')+'|'+(r.shift??''),g.grant_id);}
 await stop();await open();await serve();
 for(const p of plan.people.filter(p=>p.login)){operationLabel=p.key;const u=user(p.login);await login(u);if(p.roles.length)assert(u.user.permissions.length||u.user.workspace_actions.length,p.login);}
 for(const link of plan.reportingPlan){operationLabel=link.person;const s=person(link.person),m=person(link.manager);const r=await personnelLink({command:'assign_reporting',subject_employment_id:s.employment_id,manager_employment_id:m.employment_id,kind:link.kind,valid_from:day,valid_to:link.to,note});reporting.set(link.person,r);}
 // Exercise the real validation for staff of the master's additional area.
 // Do not fabricate a reporting link or quietly substitute another manager.
 await completeMasterReporting();
 for(const op of plan.operations){operationLabel=op.key;const r=await directory(plan.trainerOf(op.unit),'operation',{unit_id:getId(unitIds,op.unit),equipment_id:null,workplace_id:getId(placeIds,op.place),code:op.code,name:op.name,criticality:op.criticality});opIds.set(op.key,r.id);}
 for(const s of plan.statusPlan.filter(s=>s.confirmed)){operationLabel=s.login;await ok('quality/instructor-status',s.registrar,{command:'confirm',person_id:loginPerson(s.login).id,valid_from:day,valid_to:s.valid_to,basis:s.basis});}
 report.counts={people:staff.size,accounts:[...users.values()].filter(u=>u.id).length,workplaces:placeIds.size,operations:opIds.size,reporting:reporting.size};say('roster complete',JSON.stringify(report.counts));
}
async function completeMasterReporting(){
 const master=loginPerson('demo.master'),view=await ok('lc9/personnel-links',bootstrapHead);
 for(const p of plan.people.filter(p=>p.unit==='INSUL')){
  operationLabel=p.key;const e=person(p.key),existing=view.reporting.filter(x=>x.subject_employment_id===e.employment_id&&x.kind==='direct'&&x.valid_from<=day&&(!x.valid_to||x.valid_to>=day));
  if(existing.length){assert(existing.length===1&&existing[0].manager_employment_id===master.employment_id,'Unexpected existing reporting '+p.key);reporting.set(p.key,existing[0]);continue;}
  assert(view.production_report_pairs.some(x=>x.subject_employment_id===e.employment_id&&x.manager_employment_id===master.employment_id),'No exact eligible reporting '+p.key);
  const r=await personnelLink({command:'assign_reporting',subject_employment_id:e.employment_id,manager_employment_id:master.employment_id,kind:'direct',valid_from:day,valid_to:null,note});reporting.set(p.key,r);
 }
 assert.equal([...reporting.keys()].filter(k=>k.startsWith('INSUL-')).length,7);
 say('master-reporting',7);
}
const accountSecrets=()=>[...users.values()].filter(u=>u.id).map(({login,password})=>({login,password}));
async function restoreRoster(){
 // This reads the synthetic fixture only, and writes exclusively through a
 // verified copy and native commands. It is not a migration or general import.
 const input=path.join(source,'data'),file=path.join(input,'secure.lc81');
 assert.equal(await fs.realpath(input),input);assert.equal(await fs.realpath(file),file);
 for(const name of ['INCOMPLETE.json','private-logins.json']){const f=path.join(source,name);assert.equal(await fs.realpath(f),f);const st=await fs.stat(f);assert(st.isFile()&&(st.mode&0o077)===0,'Private roster files must be regular and private');}
 const marker=JSON.parse(await fs.readFile(path.join(source,'INCOMPLETE.json'),'utf8'));
 assert(marker.scenario===plan.scenarioVersion&&marker.seed===plan.seed&&marker.status==='INCOMPLETE'&&marker.counts.people===plan.expectedCounts.people&&marker.counts.accounts===users.size,'Not the exact synthetic roster');
 const saved=JSON.parse(await fs.readFile(path.join(source,'private-logins.json'),'utf8'));
 assert(Array.isArray(saved)&&saved.length===users.size&&new Set(saved.map(u=>u.login)).size===users.size&&saved.every(u=>users.has(u.login)&&typeof u.password==='string'&&u.password.length>=12),'Invalid private synthetic logins');
 const bytes=await fs.readFile(file),header=Buffer.from('LC81QA1\n'),off=header.length+65;
 if(marker.roster_sha256)assert.equal(createHash('sha256').update(bytes).digest('hex'),marker.roster_sha256,'Roster checkpoint hash changed');
 assert(bytes.subarray(0,header.length).equals(header)&&bytes.subarray(header.length,off).toString()===createHash('sha256').update(bytes.subarray(off)).digest('hex')+'\n','Invalid checkpoint digest');
 const {SQL}=await pilotSql(),db=new SQL.Database(bytes.subarray(off));
 try{
  assert.equal(one(db,'PRAGMA quick_check').quick_check,'ok');
  for(const table of ['document','document_revision','training_assignment','frv_study','action_item','audit_session','assessment_session','competency_matrix'])assert.equal(one(db,'SELECT count(*) n FROM '+table).n,0,'Only a roster-only snapshot may be reused: '+table);
  site=one(db,"SELECT id FROM org_unit WHERE parent_id IS NULL AND code='LC9-DEMO' AND archived=0")?.id;assert(site);
  const exact=(table,items,code,key=x=>x.key)=>{const actual=rows(db,'SELECT * FROM '+table+' WHERE archived=0');assert.equal(actual.length,items.length+(table==='org_unit'?1:0),table);const m=new Map();for(const item of items){const matches=actual.filter(x=>x.code===code(item));assert.equal(matches.length,1,table+' '+key(item));m.set(key(item),matches[0]);}return m;};
  for(const [k,v] of exact('org_unit',plan.units,x=>x.code)){const u=unitIndex.get(k);assert.equal(v.name,u.name);unitIds.set(k,v.id);}
  for(const u of plan.units){const actual=one(db,'SELECT parent_id FROM org_unit WHERE id=?',[getId(unitIds,u.key)]);assert.equal(actual.parent_id,u.parent?getId(unitIds,u.parent):site);}
  for(const [k,v] of exact('workplace',plan.workplaces,x=>x.code)){assert.equal(v.unit_id,getId(unitIds,plan.workplaces.find(x=>x.key===k).unit));placeIds.set(k,v.id);}
  for(const [k,v] of exact('operation',plan.operations,x=>x.code)){const op=plan.operations.find(x=>x.key===k);assert.equal(v.unit_id,getId(unitIds,op.unit));assert.equal(v.workplace_id,getId(placeIds,op.place));opIds.set(k,v.id);}
  for(const [k,v] of exact('profession',plan.professions,x=>x.code))professionIds.set(k,v.id);
  for(const [k,v] of exact('position',[...new Set(plan.positionPlan.map(p=>p.position))].map(key=>({key})),x=>'DEMO-POS-'+x.key.toUpperCase()))positionIds.set(k,v.id);
  for(const [k,v] of exact('work_shift',plan.shifts,x=>x.code,x=>x.unit+'-'+x.key))shiftIds.set(k,v.id);
  assert.equal(one(db,'SELECT count(*) n FROM person').n,plan.people.length);
  for(const p of plan.people){const person=one(db,'SELECT * FROM person WHERE employee_code=? AND archived=0',[p.employee_code]);assert(person&&person.display_name===p.name,p.key);const emp=rows(db,'SELECT * FROM person_assignment WHERE person_id=?',[person.id]);assert(emp.length===1&&emp[0].valid_from===day&&emp[0].valid_to===null&&emp[0].unit_id===getId(unitIds,p.unit),p.key);staff.set(p.key,{id:person.id,employment_id:emp[0].id,rev:person.rev,unit:p.unit});}
  const live=rows(db,"SELECT id,login,person_id FROM lc81_account WHERE bootstrap=0 AND state='active'");assert.equal(live.length,users.size);
  for(const a of saved){const u=user(a.login),p=loginPerson(a.login),v=live.find(x=>x.login===a.login);assert(v&&v.person_id===p.id);u.password=a.password;u.id=v.id;}
  for(const g of rows(db,"SELECT g.id,g.scope_json,a.login,b.code FROM lc81_grant g JOIN lc81_account a ON a.id=g.account_id JOIN business_role b ON b.id=g.role_id WHERE g.state='active'")){
   const r=JSON.parse(g.scope_json),area=r.unit_id===site?'SITE':r.unit_id?[...unitIds].find(([,id])=>id===r.unit_id)?.[0]:null,shift=r.shift_id?plan.shifts.find(s=>getId(shiftIds,s.unit+'-'+s.key)===r.shift_id)?.key:null;
   const k=g.login+'|'+g.code.replace('LC81_TWI_','').toLowerCase()+'|'+(area??'')+'|'+(shift??'');assert(!grants.has(k),k);grants.set(k,g.id);
  }
  assert.equal(grants.size,plan.people.reduce((sum,p)=>sum+p.roles.length,0),'Unexpected active roster grants');
  for(const p of plan.people.filter(p=>p.login))for(const r of p.roles){assert(grants.has(p.login+'|'+r.key+'|'+(r.area??'')+'|'+(r.shift??'')),'Missing exact roster role '+p.login+' '+r.key);}
  for(const r of rows(db,'SELECT * FROM lc9_reporting_line')){const key=[...staff].find(([,v])=>v.employment_id===r.subject_employment_id)?.[0];assert(key&&!reporting.has(key));reporting.set(key,r);}
  const wanted=new Map(plan.reportingPlan.map(r=>[r.person,r]));
  for(const p of plan.people.filter(p=>p.unit==='INSUL'))wanted.set(p.key,{manager:peopleByLogin.get('demo.master').key,kind:'direct',from:day,to:null});
  for(const [key,r] of reporting){const w=wanted.get(key);assert(w&&r.manager_employment_id===person(w.manager).employment_id&&r.kind===w.kind&&r.valid_from===w.from&&r.valid_to===w.to,'Unexpected roster reporting '+key);}
  for(const r of plan.reportingPlan)assert(reporting.has(r.person),'Missing roster reporting '+r.person);
  const latest=one(db,'SELECT max(occurred_at) latest FROM lc81_audit').latest;assert(latest.slice(0,10)===day);clock=Math.max(clock,Date.parse(latest)+10);mock.timers.setTime(clock);
 }finally{db.close();}
 const previous=await openSecureQA({dataDir:input,nativeOnly:true});try{await previous.copyCheckpoint(dataDir);}finally{await previous.close();}
 assert((await fs.readFile(file)).equals(bytes),'Source roster changed during copy');
 await open();await serve();for(const u of users.values())await login(u);
 roleOptions=(await ok('lc9/access-requests',bootstrapHead)).roles;await completeMasterReporting();
 report.counts={people:staff.size,accounts:users.size,workplaces:placeIds.size,operations:opIds.size,reporting:reporting.size};say('restored roster',JSON.stringify(report.counts));
}
async function verifyMasterRoster(){
 for(const [login,profile] of [['demo.shop','LC81_TWI_PRODUCTION_HEAD'],['demo.production','LC81_TWI_PRODUCTION_DIRECTOR']]){
  operationLabel=login;const opts=await ok('center/role-options',login),choice=opts.choices.find(x=>x.profile===profile);assert(choice,profile);
  const view=await ok('center/role-view?'+new URLSearchParams({grant_id:choice.grant_id,unit_id:'',from:day,to:day}),login);
  const totals={};for(const [id,n] of [['production_masters',1],['production_areas',2],['production_area_staff',15]]){const section=view.sections.find(x=>x.id===id);assert(section&&section.availability==='available'&&section.total===n,id+' '+login);totals[id]=section.total;}
  report.roleChecks[login]=[{profile,roster:totals}];
 }
 say('master-roster-role-checks',2);
}
async function checkpointRoster(){
 // The roster is an internal restart point, not a second deployed stand.
 const snapshot=path.join(root,'lc9-demo-roster-checkpoint');await fs.mkdir(snapshot,{mode:0o700});
 await stop();await open();const copied=await store.copyCheckpoint(path.join(snapshot,'data'));await stop();
 await fs.writeFile(path.join(snapshot,'INCOMPLETE.json'),JSON.stringify({...report,roster_sha256:copied.sha256},null,2)+'\n',{mode:0o600,flag:'wx'});
 await fs.writeFile(path.join(snapshot,'private-logins.json'),JSON.stringify(accountSecrets(),null,2)+'\n',{mode:0o600,flag:'wx'});
 await open();await serve();
}
async function finalizeCandidate(){
 // The broad initial unit-head grant is a fixture-only write authority.
 // Resolve its exact grant through the live account, even after roster restore.
 phase='owner-cleanup';operationLabel='demo.bootstrap-head';
 const opts=await ok('center/role-options',bootstrapHead),choices=opts.choices;
 assert.equal(choices.length,1);const choice=choices[0];
 assert.equal(choice.profile,'LC81_TWI_UNIT_HEAD');assert.equal(choice.unit_id,getId(unitIds,'BASE'));
 await stop();await open({ownerMaintenance:true});
 const revoked=await store.lc9OwnerWorkRevoke({grant_id:choice.grant_id,reason:'DEMO: completed initial fixture responsibilities',confirmed:true});
 assert.equal(revoked.id,choice.grant_id);assert.equal(revoked.state,'revoked');
 await stop();await open();await serve();await login(bootstrapHead);
 assert.deepEqual(bootstrapHead.user.permissions,[]);
 assert.deepEqual((await ok('center/role-options',bootstrapHead)).choices,[]);
 await assert.rejects(ok('center/role-view?'+new URLSearchParams({grant_id:choice.grant_id,unit_id:'',from:day.slice(0,7)+'-01',to:day}),bootstrapHead),e=>e.status===403);
 report.ownerCleanupComplete=true;
 // A private checkpoint, not a second stand. Verify reopen and exact SHA.
 phase='checkpoint';operationLabel='FINAL-COPY';
 await stop();await open();const backup=path.join(root,'backup');const copied=await store.copyCheckpoint(backup);await stop();
 const bytes=await fs.readFile(path.join(backup,'secure.lc81'));assert.equal(createHash('sha256').update(bytes).digest('hex'),copied.sha256);
 const restored=await openSecureQA({dataDir:backup,nativeOnly:true});
 try{
  const retired=restored.authenticate(bootstrapHead.login,bootstrapHead.password);assert(retired);assert.deepEqual(retired.permissions,[]);
  assert.deepEqual(restored.roleDashboardOptions(retired.id,retired.credential_revision).choices,[]);
  const live=restored.authenticate(portal.login,portal.password);assert(live&&!live.password_change_required);
  assert(restored.roleDashboardOptions(live.id,live.credential_revision).choices.some(ch=>ch.profile==='LC81_TWI_TWI_PORTAL_HEAD'));
 }finally{await restored.close();}
 report.checkpoint={sha256:copied.sha256,reopened:true};report.generationComplete=true;
 report.blocks.push({kind:'acceptance',reason:'Independent UI/export acceptance and the manual FRV-to-new-revision editor path remain open'});
}
try{
 if(source){phase='restore-roster';await restoreRoster();}else{phase='setup';await setup();phase='roster';await roster();}
 phase='roster-role-check';await verifyMasterRoster();phase='roster-checkpoint';await checkpointRoster();phase='timeline';await replayHistory({plan,report,setDay,get day(){return day},phaseTo:value=>phase=value,site,label:key=>operationLabel=key,ok,user,person,loginPerson,unitIds,placeIds,opIds,staff,grants,professionIds,positionIds,shiftIds,reporting,bootstrapHead,portal,access,grant,getId,personnelLink,note,say});
 await finalizeCandidate();
}catch(e){report.blocks.push({phase,key:operationLabel,day,route:e.route??null,httpStatus:e.status??null,code:e.code??null,reason:String(e.message).slice(0,500)});console.error('LC9_DEMO_INCOMPLETE',phase,operationLabel,day,String(e.message).slice(0,500));}
finally{await stop();mock.timers.reset();report.counts={...report.counts,people:staff.size,accounts:[...users.values()].filter(u=>u.id).length,workplaces:placeIds.size,operations:opIds.size};await writePrivate('private-logins.json',accountSecrets());await writePrivate('INCOMPLETE.json',report);process.exitCode=report.generationComplete?0:1;}
