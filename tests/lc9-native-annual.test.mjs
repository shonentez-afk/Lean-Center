// CLEAN-6D: a calendar year of real clean-LC9 HTTP writes.
// A test-process Date clock only. No seed, migration, business-table INSERT,
// production clock override, disabled authentication or artificial balances.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {checkDomainNoticeIntegrity} from '../server/lc81/domain-notices.mjs';
import {pilotSql,atomicReplace} from '../server/lc74-store.mjs';
import {one,rows} from '../src/core/db.js';
import {checkCleanLc9Schema,isCleanLc9} from '../src/core/lc9-clean-schema.js';
import {ji2Stages} from '../src/modules/training/ji-v03.js';
import {makeSop} from './lc4-fixture.mjs';
import {assertNativeMatrixWorkbook} from './lc9-matrix-export-check.mjs';
import {assertNativeEffectWorkbook} from './lc9-effect-export-check.mjs';
import {BUILTIN_SOP} from '../src/modules/training/builtin-forms.js';
import {sopTwiSignature} from '../src/modules/library/linked-materials.js';

const year=2025,from=year+'-01-01',to=year+'-12-31',endGrant='2026-01-05';
const months=Array.from({length:12},(_,i)=>year+'-'+String(i+1).padStart(2,'0'));
// Default is the previously accepted exact fixture. Expanded run is isolated
// in a parallel CI job, with only native HTTP writes and a forward test clock.
const largeYear=process.env.LC9_YEAR_SCALE==='1';
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const monthEnd=m=>{const d=new Date(m+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1,0);return d.toISOString().slice(0,10)};
const secret=()=>randomBytes(24).toString('base64url');
const qs=o=>new URLSearchParams(o).toString();
const digest=b=>createHash('sha256').update(b).digest('hex');
const close=async server=>{if(server?.listening)await new Promise(r=>{server.close(r);server.closeAllConnections?.()})};

test('LC9 CLEAN-6D: twelve real monthly histories, scoped mixed HTTP load and clean checkpoint reopen',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-year-')),dataDir=path.join(root,'clean'),copy=path.join(root,'recovered');
 const origin='https://qa.invalid',password=secret(),items=[],people=[],scaleRows=[],scalePeople=[];
 let store,server,base;
 // RELEASE-4A: measure the real accepted store write path, using monotonic
 // performance.now despite the simulated calendar. No record data logged.
 const writeProfile=[],profileStages=['queue_ms','clone_ms','transaction_ms','candidate_check_ms','source_write_ms','pack_ms','durable_write_ms','readback_check_ms','byte_compare_ms','publish_ms'];
 const observeWrite=sample=>{
  writeProfile.push(sample);
  // A deliberately failing observer cannot fail an already committed write.
  if(writeProfile.length===1)throw Error('QA observer isolation probe');
 };
 const openYear=opts=>openSecureQA({...opts,mutationProfile:largeYear?observeWrite:null});
 const profileStart=performance.now(),cpuStart=process.cpuUsage();
 let raceProfile=null,raceCheckProfile=null;
 const checkNames=["sqlite","clean_schema","first_setup","temporary_password","shift_grants","account_policy_config","sop_approval","familiarization","notifications","background","push","email","task_ownership","domain_notices","sop_review_owner","remarks","remark_photo_refs","remark_routing","org_links","instructor_status","matrix_period","matrix_layout","matrix_rule","matrix_cycle","grant_binding","access_requests","leadership","production_reporting","leadership_task","transfer_requests","role_templates","admin_console","owner_work_roles"];
 const checkDetailStages=[['candidate_checks_ms','candidate_check_ms'],['readback_checks_ms','readback_check_ms']];
 function summarizeProfile(samples){
  assert(samples.length>0);
  const keys=['queue_depth','checkpoint_bytes','total_ms','rss_bytes','heap_used_bytes','external_bytes','array_buffer_bytes',...profileStages];
  for(const sample of samples){
   assert.deepEqual(Object.keys(sample).sort(),[...keys,...checkDetailStages.map(([k])=>k)].sort());
   assert(Object.isFrozen(sample));
   for(const k of keys)assert(Number.isFinite(sample[k])&&sample[k]>=0,k);
   for(const [detail,parent] of checkDetailStages){
    const checks=sample[detail];assert(Object.isFrozen(checks),detail);
    assert.deepEqual(Object.keys(checks).sort(),checkNames.slice().sort(),detail);
    for(const k of checkNames)assert(Number.isFinite(checks[k])&&checks[k]>=0,detail+'.'+k);
    assert(checkNames.reduce((n,k)=>n+checks[k],0)<=sample[parent]+0.01,'Nested timings exceed parent: '+parent);
   }
   assert(Number.isSafeInteger(sample.queue_depth)&&sample.queue_depth>=1&&sample.queue_depth<=8);
   assert(sample.checkpoint_bytes>100);
   assert(Math.abs(profileStages.reduce((n,k)=>n+sample[k],0)-sample.total_ms)<0.01,'Monotonic stage accounting');
  }
  const stat=k=>{const values=samples.map(v=>v[k]).sort((a,b)=>a-b),sum=values.reduce((n,x)=>n+x,0),round=x=>Math.round(x*10)/10;
   return {p50:round(values[Math.ceil(values.length*.5)-1]),p95:round(values[Math.ceil(values.length*.95)-1]),max:round(values.at(-1)),mean:round(sum/values.length)};
  };
  const phases=Object.fromEntries(profileStages.map(k=>[k,stat(k)]));
  const serviceTotal=samples.reduce((n,v)=>n+v.total_ms-v.queue_ms,0);
  const shares=Object.fromEntries(profileStages.filter(k=>k!=='queue_ms').map(k=>[k,serviceTotal?Math.round(samples.reduce((n,v)=>n+v[k],0)/serviceTotal*1000)/10:0]));
  const peak=Object.fromEntries(['rss_bytes','heap_used_bytes','external_bytes','array_buffer_bytes'].map(k=>[k,Math.max(...samples.map(v=>v[k]))]));
  return {commits:samples.length,queue_depth:stat('queue_depth'),checkpoint_bytes:stat('checkpoint_bytes'),total_ms:stat('total_ms'),phases,service_time_share_pct:shares,peak_sampled_memory_bytes:peak};
 }
 // Preserve the 4A summary contract; report detailed checks separately.
 function summarizeChecks(samples){
  assert(samples.length>0);
  const sum=values=>values.reduce((n,v)=>n+v,0),round=v=>Math.round(v*100)/100;
  const stats=values=>{
   const sorted=values.slice().sort((a,b)=>a-b),total=sum(sorted);
   return {p50:round(sorted[Math.ceil(sorted.length*.5)-1]),p95:round(sorted[Math.ceil(sorted.length*.95)-1]),max:round(sorted.at(-1)),mean:round(total/sorted.length),total:round(total)};
  };
  const totalService=sum(samples.map(v=>v.total_ms-v.queue_ms));
  const parts=samples.map(v=>checkNames.map(k=>[v.candidate_checks_ms[k],v.readback_checks_ms[k]]));
  const totalChecks=sum(parts.map(x=>sum(x.map(([a,b])=>a+b))));
  const ranked=checkNames.map((name,i)=>{
   const a=parts.map(p=>p[i][0]),b=parts.map(p=>p[i][1]),both=a.map((v,j)=>v+b[j]),total=sum(both);
   return {name,candidate_ms:stats(a),readback_ms:stats(b),combined_ms:stats(both),share_of_checks_pct:round(totalChecks?total/totalChecks*100:0),share_of_service_pct:round(totalService?total/totalService*100:0)};
  }).sort((a,b)=>b.combined_ms.total-a.combined_ms.total||a.name.localeCompare(b.name));
  const outside=Object.fromEntries(checkDetailStages.map(([detail,parent])=>[parent,stats(samples.map(v=>Math.max(0,v[parent]-sum(checkNames.map(k=>v[detail][k])))))]));
  const serviceTotal=round(totalService),checksTotal=round(totalChecks);
  assert(totalChecks<=totalService+0.01);
  return {commits:samples.length,check_count:checkNames.length,service_total_ms:serviceTotal,checks_total_ms:checksTotal,checks_share_of_service_pct:round(totalService?totalChecks/totalService*100:0),outside_check_ms:outside,ranked};
 }
 t.mock.timers.enable({apis:['Date'],now:Date.parse(from+'T10:00:00Z')});
 const day=()=>new Date().toISOString().slice(0,10);
 function advance(d){const n=Date.parse(d+'T10:00:00Z');assert(n>Date.now(),'Only forward test time: '+d);t.mock.timers.setTime(n)}
 async function openServer(){server=createSecureQAServer({store,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/'}
 async function boot(opts={}){store=await openYear({dataDir,...opts});await openServer()}
 async function stop(){await close(server);server=null;await store?.close();store=null}
 function req(route,u=null,body=undefined,{tick=true}={}){
  if(tick)t.mock.timers.setTime(Date.now()+1000);
  return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(120000)});
 }
 async function ok(route,u=null,body=undefined){const r=await req(route,u,body);assert.equal(r.status,200,route+' '+await r.clone().text());return r.json()}
 async function deny(route,u,code,body=undefined){const r=await req(route,u,body);assert.equal(r.status,code,route+' '+await r.clone().text());return r.json()}
 const identity=(name,pw=password)=>({name,password:pw,cookie:null,user:null});
 async function login(u){
  const read=async()=>{const r=await req('login',null,{login:u.name,password:u.password});assert.equal(r.status,200,'Login '+u.name+' '+await r.clone().text());u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=(await r.json()).user};
  await read();
  if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await read()}
  assert(!u.user.password_change_required,u.name);return u;
 }
 const owner=identity('year-setup'),admin=identity('year-admin'),head=identity('year-head'),portal=identity('year-portal');
 try{
  // Exactly the fresh-install wizard and three independently verified logins.
  await boot({initialize:true,firstSetup:true,login:owner.name,password,siteTimeZone:'UTC'});
  await login(owner);
  const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'YEAR-QA',name:'Обезличенное предприятие годовой LC9'},unit:{code:'YEAR-U',name:'Учебный производственный участок',kind:'Участок',branch:'production'},people:[
   {employee_code:'YEAR-A',display_name:'Учебный администратор',login:admin.name,password,roles:['access_admin','reference_admin']},
   {employee_code:'YEAR-H',display_name:'Учебный руководитель участка',login:head.name,password,roles:['unit_head']},
   {employee_code:'YEAR-P',display_name:'Учебный руководитель TWI',login:portal.name,password,roles:['twi_portal_head']}
  ]};
  const preview=await ok('lc9/first-setup/preview',owner,plan);
  const setup=await ok('lc9/first-setup/configure',owner,{plan,confirmation:preview.confirmation,confirmed:true});
  assert.equal(setup.day,from);assert.equal(setup.roster.length,3);
  const site=setup.site,unit=setup.unit_id;
  await login(admin);await login(head);await login(portal);
  assert((await ok('lc9/first-setup',owner)).can_close);
  await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});
  await deny('session',owner,401);
  const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
  const profession=await directory(admin,'profession',{code:'YEAR-PROF',name:'Учебная профессия'});
  const work=await directory(head,'workplace',{unit_id:unit,code:'YEAR-W',name:'Рабочее место стенда'});
  const outside=await directory(admin,'org_unit',{code:'YEAR-OTHER',name:'Отдельная область наблюдателя',kind:'Участок',parent_id:unit});
  const shifts=[];
  for(const n of [1,2]){
   const shift=await directory(admin,'work_shift',{code:'YEAR-S'+n,name:'Учебная смена '+n});
   await store.lc9ChangeOrgLinks(admin.user.id,admin.user.credential_revision,{command:'bind_shift',shift_id:shift.id,unit_id:unit,local_code:'YEAR-S'+n,valid_from:day(),valid_to:null,note:'Штатная смена годовой фикстуры'});
   shifts.push(shift);
  }
  async function person(name,unit_id=unit,shift=null){
   const p=await ok('directory/change',head,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:name.toUpperCase(),display_name:'Учебный сотрудник '+name,unit_id,profession_id:profession.id,position_id:null,shift_id:shift?.id??null},initial:{valid_from:day(),mode:shift?'shift':'day_5_2',workplace_ids:unit_id===unit?[work.id]:[],reason:'Обезличенный штат QA'}});
   people.push(p.id);return p;
  }
  async function grant(p,key,scope,account=null){
   const role=(await ok('lc9/access-requests?mode=mine',head)).roles.find(x=>x.code==='LC81_TWI_'+key);assert(role,key);
   const request=await ok('lc9/access-request',head,{person_id:p.id,employment_id:p.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope,valid_to:endGrant,reason:'Годовой сценарий · независимое рабочее полномочие'});
   if(account){
    const receipt=await ok('lc9/access-request/change',admin,{id:request.id,expected_revision:request.rev,command:'create_account',login:account.name,note:'Отдельный вход сотрудника'});
    account.password=receipt.issued_password;
   }
   const pending=(await ok('lc9/access-requests?mode=manage',admin)).items.find(v=>v.id===request.id);assert(pending);
   const approved=await ok('lc9/access-request/change',admin,{id:request.id,expected_revision:pending.rev,command:'approve',note:'Независимое подтверждение точного профиля'});assert.equal(approved.state,'approved');return approved;
  }
  async function issue(name,key,scope,unit_id=unit,shift=null){
   const p=await person(name,unit_id,shift),u=identity(name);u.person=p;
   u.grant=await grant(p,key,scope,u);await login(u);return u;
  }
  const scope={kind:'unit_tree',unit_id:unit};
  const instructor=await issue('year-instr','INSTRUCTOR',{kind:'assigned'});
  const trainer=await issue('year-trainer','INTERNAL_TRAINER',scope);
  const manager=await issue('year-manager','LINE_MANAGER',scope);
  const director=await issue('year-director','EMPLOYEE',{kind:'self'});
  const observer=await issue('year-observer','OBSERVER',{kind:'unit_tree',unit_id:outside.id},outside.id);
  await grant(instructor.person,'SOP_AUTHOR',{kind:'self'});
  // Only the documented stopped-owner procedure issues protected signatures
  // and economic planning. The HTTP server is absent during this operation.
  await stop();
  store=await openYear({dataDir,ownerMaintenance:true});
  const appoint=(role_key,person_id,scope_unit_id)=>store.lc9OwnerWorkAppointment({role_key,person_id,scope_unit_id,valid_to:endGrant,reason:'Обезличенное защищённое назначение на год',confirmed:true});
  await appoint('director',director.person.id,site);
  await appoint('safety_head',manager.person.id,unit);
  await appoint('chief_engineer',setup.roster.find(x=>x.login===head.name).person_id,unit);
  const portalPerson=setup.roster.find(x=>x.login===portal.name).person_id;
  await appoint('instructor_status_registrar',portalPerson,unit);
  await appoint('twi_effect_planner',portalPerson,site);
  await store.close();store=null;await boot();
  const staff=[admin,head,portal,instructor,trainer,manager,director,observer];
  const refresh=async()=>{for(const u of staff)await login(u)};
  await refresh();
  assert(instructor.user.workspace_actions.includes('sop.constructor'));
  assert(portal.user.permissions.includes('roi.create'));
  assert(!portal.user.permissions.some(k=>k.startsWith('roi.fact.')));
  await ok('quality/instructor-status',portal,{command:'confirm',person_id:instructor.person.id,valid_from:day(),valid_to:to,basis:'Учебное внешнее основание годового статуса'});
  const config={followups:2,segments:[],realShow:null,realTry:null,hazardous:false};
  const keys=[];
  const started=performance.now();
  for(const [i,month] of months.entries()){
   advance(month+'-05');await refresh();
   const on=day(),suffix=month.replace('-',''),title='Учебная операция '+month;
   const learner=await issue('year-l'+String(i+1).padStart(2,'0'),'TRAINEE',{kind:'self'},unit,shifts[i%2]);
   const p=learner.person;
   await ok('lc9/personnel-links',head,{command:'assign_reporting',subject_employment_id:p.employment_id,manager_employment_id:manager.person.employment_id,kind:'direct',valid_from:on,valid_to:null,note:'Явное непосредственное руководство'});
   const op=await directory(trainer,'operation',{unit_id:unit,equipment_id:null,workplace_id:work.id,code:'YEAR-OP-'+suffix,name:title,criticality:'normal'});
   const authority=await ok('mentor/change',trainer,{kind:'authorization',command:'register',id:null,expected_revision:0,fields:{person_id:instructor.person.id,operation_id:op.id,valid_from:on,valid_to:endGrant,external_basis:'Учебное внешнее подтверждение по конкретной операции'}});
   // Measured FRV is saved and finalized through the real library; the SOP
   // is then explicitly linked to its exact source revision.
   const frvText=JSON.stringify({schemaVersion:'FRV-1.3',study:{studyId:'YEAR-'+suffix,operationId:'YEAR-OP-'+suffix,workplace:'Учебный стенд'},comparisonApproved:true,cycles:[
    {phase:'baseline',cycleNo:1,observations:[{id:'o1',actionRaw:title,valueType:'VA',durationSec:120}]},
    {phase:'improved',cycleNo:2,observations:[{id:'o2',actionRaw:title,valueType:'VA',durationSec:60,standardCandidate:true}]}
   ],standard:{outdated:false,steps:[{action:title,plannedTimeSec:60,sourceObservationIds:['o2'],keyMoment:'Контролировать учебный параметр',reason:'Обеспечение качества',safety:'Соблюдать инструкцию',valueType:'VA'}]}});
   const context=(kind,origin_id=null,origin_revision=null)=>({kind,command:'create',id:null,revision_id:null,operation_id:op.id,origin_id,origin_revision});
   async function saveLibrary(ctx,text,title,code,observed_at){
    const open=await ok('library/open',instructor,ctx);
    return ok('library/save',instructor,{request_id:randomUUID(),context:ctx,expected_revision:open.expected_revision,title,code,observed_at,text});
   }
   const frv=await saveLibrary(context('frv'),frvText,'ФРВ '+title,null,on);
   const finalFrv=await ok('library/finalize',instructor,{id:frv.id,expected_revision:frv.rev,note:'Учебные замеры до и после'});assert.equal(finalFrv.state,'final');
   // Start with the actual server-generated draft and preserve its measured
   // provenance. Complete the photo, tools and TWI plan, then re-sign.
   const sopContext=context('sop',frv.id,finalFrv.rev);
   const fromFrv=await ok('library/open',instructor,sopContext);assert.equal(fromFrv.expected_revision,0);
   const generated=JSON.parse(fromFrv.text),supplement=JSON.parse((await makeSop(title)).text);
   const sourceStep=generated.constructor.steps[0];assert.equal(generated.constructor.steps.length,1);
   assert.deepEqual(sourceStep.frvSource.observationIds,['o2']);assert.equal(sourceStep.frvSource.observedTimeSec,60);assert.equal(sourceStep.durationSeconds,60);
   generated.constructor.meta={...generated.constructor.meta,safety:supplement.constructor.meta.safety,tools:supplement.constructor.meta.tools};
   sourceStep.hasPhoto=true;generated.photoAssets=supplement.photoAssets;
   generated.constructor.twi=supplement.constructor.twi;generated.constructor.twi.sourceSignature=sopTwiSignature(generated.constructor);
   const payload={schemaVersion:generated.schemaVersion,document:generated.document,constructor:generated.constructor,photoAssets:generated.photoAssets};
   const text=JSON.stringify({...payload,integrity:{algorithm:'SHA-256',sha256:digest(Buffer.from(JSON.stringify(payload)))}});
   const draft=await ok('library/save',instructor,{request_id:randomUUID(),context:sopContext,expected_revision:fromFrv.expected_revision,title:'СОП '+title,code:'YEAR-SOP-'+suffix,text,observed_at:null});
   console.log('LC95_CLEAN6D_FRV_REAL_EDITOR_DRAFT_OK',month);
   const revision=draft.revision_id;
   await ok('library/passport',instructor,{id:draft.id,revision_id:revision,expected_revision:draft.rev,print_format:'portrait',changed_on:on});
   const detail=u=>ok('sop-approval/detail?id='+revision,u);
   const pre=await detail(instructor);assert(pre.can_submit);assert.deepEqual(pre.blockers,[]);
   const actors={safety:manager,engineering:head,twi:trainer,director,publish:director};
   const route={revision_id:revision,expected_revision:pre.document_rev,mode:'sequential',participants:Object.entries(actors).map(([stage,u])=>({stage,account_id:u.user.id,due_on:on})),note:'Годовой штатный маршрут '+month};
   // RELEASE-3B: a real second working role must not let an author
   // approve his own standard, or let an instructor audit his own lesson.
   const combinedTrainer=!largeYear&&i===0?await grant(instructor.person,'INTERNAL_TRAINER',scope):null;
   if(combinedTrainer){
    const live=(await ok('session',instructor)).user;
    assert(live.permissions.includes('sop.approval.twi'));assert(live.permissions.includes('training.stage'));
    const selfRoute={...route,participants:route.participants.map(p=>p.stage==='twi'?{...p,account_id:instructor.user.id}:p)};
    await deny('sop-approval/submit',instructor,403,selfRoute);
    const unchanged=await detail(instructor);
    assert.equal(unchanged.document_rev,pre.document_rev);assert.deepEqual(unchanged.round,pre.round);
   }
   await ok('sop-approval/submit',instructor,route);
   const decision=async(stage,command='approve')=>{const d=await detail(instructor);return {revision_id:revision,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command,stage,note:'Штатное решение '+stage}};
   if(combinedTrainer){
    const original=await detail(instructor),packet=await decision('safety');
    await deny('sop-approval/change',instructor,403,packet);
    await deny('sop-approval/change',trainer,403,packet);
    await deny('sop-approval/change',manager,403,await decision('publish','publish'));
    const after=await detail(instructor);
    assert.equal(after.document_rev,original.document_rev);
    assert.equal(after.round.rev,original.round.rev);
    assert.deepEqual(after.round.decisions,original.round.decisions);
    console.log('LC95_RELEASE3B_NATIVE_SOP_STAGE_ISOLATION_OK');
   }
   for(const stage of ['safety','engineering','twi','director']){const d=await detail(actors[stage]);assert.deepEqual(d.can_decide,[stage]);await ok('sop-approval/change',actors[stage],await decision(stage))}
   const approved=await detail(trainer);assert(approved.impact.can_review);assert.deepEqual(approved.impact.scope,[]);
   await ok('sop-approval/impact',trainer,{revision_id:revision,round_id:approved.round.id,expected_revision:approved.document_rev,expected_round_revision:approved.round.rev,expected_impact_revision:0,decision:'initial',reason:'Первая редакция новой операции'});
   await ok('sop-approval/change',director,await decision('publish','publish'));
   const effective=await detail(instructor);assert.equal(effective.document_state,'effective');assert.equal(effective.round.state,'effective');
   assert.equal(effective.round.decisions.filter(q=>q.command==='approve').length,4);
   const skillOptions=await ok('competency/options?kind=skill',trainer),choice=skillOptions.sops.find(x=>x.id===revision);assert(choice);
   const skill=(await ok('competency/change',trainer,{command:'skill.from_sop',fields:{category_id:skillOptions.categories[0].id,revisions:[{id:choice.id,rev:choice.rev}]}})).items[0];
   const options=await ok('training/options?operation_id='+op.id,trainer),scale=options.scales[0].id;
   const training=await ok('training/create',trainer,{operation_id:op.id,trainee_id:p.id,authorization_id:authority.id,revision_id:revision,skill_id:skill.id,scale_id:scale,target_level:2,assigned_on:on,due_on:plus(on,10),reason:'Учебное развитие компетенции',variant:'classic',method_config:config,plan_reviewed:true,scenario:'development'});
   const tr=u=>ok('training/detail?id='+training.id,u);
   const command=async(u,cmd,fields)=>ok('training/change',u,{id:training.id,expected_revision:(await tr(u)).rev,command:cmd,fields});
   await command(manager,'approve_responsible',{note:'Непосредственный руководитель'});
   await command(head,'approve_head',{note:'Руководитель подразделения'});
   const practicalPlan=await ok('calendar/create',trainer,{type:'practical',source_id:training.id,source_rev:(await tr(trainer)).rev,owner_id:instructor.person.id,due_on:on});
   const stages=ji2Stages('classic',config);
   const stage=x=>command(instructor,'stage',{stage_code:x.code,held_at:on+'T08:00',duration_minutes:10,result:'completed',notes:'Учебное наблюдение '+x.label,witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:x.phase==='practice'?'independent':x.phase==='support'?'assigned':x.phase==='followup'?'conforms':'ready',step_position:null,next_action:'',summary:null}});
   for(const x of stages.filter(x=>x.phase!=='followup'))await stage(x);
   const practicalOpen=await ok('quality/planned-practical?id='+practicalPlan.id,instructor);assert(practicalOpen.ready);assert.equal(practicalOpen.method.criteria.length,11);
   const practical=await ok('quality/planned-practical/submit',instructor,{request_id:randomUUID(),schedule_id:practicalPlan.id,expected_revision:practicalOpen.plan.rev,assignment_rev:practicalOpen.assignment.rev,practical:{assessed_on:on,method_id:practicalOpen.method.id,responses:practicalOpen.method.criteria.map(q=>({criterion_id:q.id,value:1,note:''})),conclusion:'basic',feedback:'Учебное подтверждение навыка'}});
   await command(trainer,'qualify',{assessed_on:on,practical_id:practical.practical_id,observation_state:'rated',level:2,valid_until:null,evidence:'Самостоятельная работа',feedback:'Уровень подтверждён отдельно'});
   for(const kind of ['safety','theory'])await command(manager,'verify',{kind,evaluated_on:on,result:'pass',evidence:'Учебная проверка '+kind,feedback:'Проверено'});
   await command(manager,'admit',{decided_on:on,valid_until:null,decision:'granted',evidence:'Отдельное решение руководителя',feedback:'Допуск подтверждён'});
   for(const x of stages.filter(x=>x.phase==='followup'))await stage(x);
   const pending=(await tr(learner)).participation.pending;assert.equal(pending.length,stages.length);
   await command(learner,'confirm_participation',{fact_ids:pending,note:'Подтверждаю собственное участие'});
   const trained=await tr(learner);assert.equal(trained.state,'completed');assert.equal(trained.qualification.level,2);assert.equal(trained.practical.id,practical.practical_id);assert(trained.complete);
   const auditLesson=(await ok('calendar/options?type=audit&source_id='+training.id,trainer)).lessons.find(x=>x.session_id===trained.facts.find(v=>v.stage_code==='try4')?.id);assert(auditLesson);
   const auditPlan=await ok('calendar/create',trainer,{type:'audit',source_id:training.id,source_rev:(await tr(trainer)).rev,owner_id:trainer.person.id,due_on:on,lesson_id:auditLesson.id});
   const auditOpen=await ok('quality/planned-audit?id='+auditPlan.id,trainer);assert.equal(auditOpen.method.criteria.length,20);
   assert(!Object.hasOwn(auditOpen.assignment,'sessions'));assert.equal(auditOpen.lesson.id,auditLesson.id);const observation={id:auditOpen.lesson.session_id,held_at:auditOpen.lesson.held_at};
   const answers=auditOpen.method.criteria.map((q,j)=>({criterion_id:q.id,value:j===0?0:1,note:j===0?'Учебное отклонение':''}));
   const auditDraft={schedule_id:auditPlan.id,expected_revision:auditOpen.plan.rev,workplace_id:null,expected_draft_revision:auditOpen.draft_revision,audit:{assignment_id:training.id,assignment_rev:auditOpen.assignment.rev,method_id:auditOpen.method.id,session_id:observation.id,observed_on:on,responses:answers,feedback:'Аудит первого уровня '+month}};
   const savedDraft=await ok('quality/planned-audit/draft',trainer,auditDraft);
   if(combinedTrainer){
    const url='quality/planned-audit?id='+auditPlan.id;
    const packet={...auditDraft,expected_draft_revision:savedDraft.rev,request_id:randomUUID()};
    const original=await ok(url,trainer);
    const live=(await ok('session',instructor)).user;
    assert(live.permissions.includes('audit.create'));
    await deny('calendar/create',instructor,403,{type:'audit',source_id:training.id,source_rev:(await tr(instructor)).rev,owner_id:instructor.person.id,due_on:on,lesson_id:auditLesson.id});
    for(const actor of [instructor,manager,director]){
     await deny(url,actor,403);
     await deny('quality/planned-audit/submit',actor,403,packet);
    }
    const after=await ok(url,trainer);
    assert.deepEqual(after.draft,original.draft);
    assert.deepEqual(after.plan,original.plan);
    const extra=(await ok('lc9/admin-console',admin)).grants.find(g=>g.id===combinedTrainer.grant_id);assert(extra);
    assert.equal((await ok('lc9/admin-revoke',admin,{grant_id:extra.id,expected_policy_revision:extra.policy_revision,note:'Завершение проверки совмещения инструктора и ВТ',confirmed:true})).state,'revoked');
    const without=(await ok('session',instructor)).user;
    assert(!without.permissions.includes('audit.create'));assert(!without.permissions.includes('sop.approval.twi'));
    assert(without.permissions.includes('training.stage'));assert(without.workspace_actions.includes('sop.constructor'));
    assert.notEqual(without.access_stamp,live.access_stamp);
    console.log('LC95_RELEASE3B_NATIVE_AUDIT_ACTOR_ISOLATION_OK');
   }
   const audit=await ok('quality/planned-audit/submit',trainer,{...auditDraft,expected_draft_revision:savedDraft.rev,request_id:randomUUID()});
   const audited=await ok('quality/detail?kind=audit&id='+audit.audit_id,trainer);assert.equal(audited.questions.length,20);assert.equal(audited.stats.no,1);assert.equal(audited.stats.yes,19);
   const deviation=audited.questions.find(q=>q.response==='no');assert(deviation?.response_id);
   const corrective=await ok('tasks/create',trainer,{request_id:randomUUID(),source:{kind:'audit',id:audit.audit_id,criterion_id:deviation.id},title:'Устранить отклонение '+month,owner_id:instructor.person.id,due_on:plus(on,7),kind:'corrective',priority:'major'});
   assert.equal((await ok('notifications?limit=50',instructor)).items.filter(x=>x.route?.id===corrective.id).length,1);
   if(i%2===0){const start=await ok('tasks/change',instructor,{id:corrective.id,expected_revision:corrective.rev,command:'start',fields:{}});await ok('tasks/implement',instructor,{id:corrective.id,expected_revision:start.rev,result:'Выполнено, необходим повторный аудит'})}
   // Do not falsely close a linked audit deviation without subsequent
   // evidence. A separate independent task can be genuinely verified.
   const standalone=await ok('tasks/create',head,{request_id:randomUUID(),source:null,title:'Проверить комплект рабочего места '+month,owner_id:p.id,due_on:on,kind:'corrective',priority:'normal'});
   const implemented=await ok('tasks/implement',learner,{id:standalone.id,expected_revision:standalone.rev,result:'Учебный комплект проверен'});
   await ok('tasks/change',trainer,{id:standalone.id,expected_revision:implemented.rev,command:'verify',fields:{outcome:'effective',evidence:'Независимая проверка комплекта рабочего места',audit_id:null,assessment_id:null}});
   assert.equal((await ok('tasks/detail?id='+standalone.id,trainer)).state,'verified');
   if(largeYear){
    // Fifteen additional employees per month: three with individual
    // trainee grants and twelve real directory/workplace memberships.
    // These are not synthetic journal rows or invented credentials.
    for(let n=0;n<12;n++){
     const x=await person('scale-'+suffix+'-p'+String(n+1).padStart(2,'0'),unit,shifts[n%2]);
     scalePeople.push(x.id);
    }
    for(let n=0;n<3;n++){
     const extra=await issue('scale-'+suffix+'-l'+(n+1),'TRAINEE',{kind:'self'},unit,shifts[(i+n)%2]);
     const ep=extra.person;scalePeople.push(ep.id);
     await ok('lc9/personnel-links',head,{command:'assign_reporting',subject_employment_id:ep.employment_id,manager_employment_id:manager.person.employment_id,kind:'direct',valid_from:on,valid_to:null,note:'Учебное непосредственное руководство'});
     const et=await ok('training/create',trainer,{operation_id:op.id,trainee_id:ep.id,authorization_id:authority.id,revision_id:revision,skill_id:skill.id,scale_id:scale,target_level:2,assigned_on:on,due_on:plus(on,10),reason:'Масштабный годовой контур',variant:'classic',method_config:config,plan_reviewed:true,scenario:'development'});
     const etr=u=>ok('training/detail?id='+et.id,u);
     const ecmd=async(u,cmd,fields)=>ok('training/change',u,{id:et.id,expected_revision:(await etr(u)).rev,command:cmd,fields});
     await ecmd(manager,'approve_responsible',{note:'Независимое согласование'});
     await ecmd(head,'approve_head',{note:'Согласование руководителя'});
     const recordStage=x=>ecmd(instructor,'stage',{stage_code:x.code,held_at:on+'T08:00',duration_minutes:10,result:'completed',notes:'Учебное наблюдение '+x.label,witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:x.phase==='practice'?'independent':x.phase==='support'?'assigned':x.phase==='followup'?'conforms':'ready',step_position:null,next_action:'',summary:null}});
     let practical_id=null,audit_id=null;
     if(n===0){
      const plan=await ok('calendar/create',trainer,{type:'practical',source_id:et.id,source_rev:(await etr(trainer)).rev,owner_id:instructor.person.id,due_on:on});
      for(const x of stages.filter(x=>x.phase!=='followup'))await recordStage(x);
      const q=await ok('quality/planned-practical?id='+plan.id,instructor);assert(q.ready);
      const pr=await ok('quality/planned-practical/submit',instructor,{request_id:randomUUID(),schedule_id:plan.id,expected_revision:q.plan.rev,assignment_rev:q.assignment.rev,practical:{assessed_on:on,method_id:q.method.id,responses:q.method.criteria.map(c=>({criterion_id:c.id,value:1,note:''})),conclusion:'basic',feedback:'Учебное подтверждение навыка'}});
      practical_id=pr.practical_id;
      await ecmd(trainer,'qualify',{assessed_on:on,practical_id,observation_state:'rated',level:2,valid_until:null,evidence:'Учебное самостоятельное выполнение',feedback:'Уровень подтверждён отдельно'});
      for(const kind of ['safety','theory'])await ecmd(manager,'verify',{kind,evaluated_on:on,result:'pass',evidence:'Учебная проверка '+kind,feedback:'Проверено'});
      await ecmd(manager,'admit',{decided_on:on,valid_until:null,decision:'granted',evidence:'Отдельное решение руководителя',feedback:'Допуск подтверждён'});
      for(const x of stages.filter(x=>x.phase==='followup'))await recordStage(x);
      const pending=(await etr(extra)).participation.pending;assert.equal(pending.length,stages.length);
      await ecmd(extra,'confirm_participation',{fact_ids:pending,note:'Подтверждаю собственное участие'});
      const done=await etr(extra);assert.equal(done.state,'completed');assert.equal(done.qualification.level,2);assert.equal(done.practical.id,practical_id);
      const extraLesson=(await ok('calendar/options?type=audit&source_id='+et.id,trainer)).lessons.find(x=>x.session_id===done.facts.find(v=>v.stage_code==='try4')?.id);assert(extraLesson);
      const ap=await ok('calendar/create',trainer,{type:'audit',source_id:et.id,source_rev:(await etr(trainer)).rev,owner_id:trainer.person.id,due_on:on,lesson_id:extraLesson.id});
      const ao=await ok('quality/planned-audit?id='+ap.id,trainer),observed={id:ao.lesson.session_id};assert.equal(ao.lesson.id,extraLesson.id);
      assert(observed);assert.equal(ao.method.criteria.length,20);
      const packet={schedule_id:ap.id,expected_revision:ao.plan.rev,workplace_id:null,expected_draft_revision:ao.draft_revision,audit:{assignment_id:et.id,assignment_rev:ao.assignment.rev,method_id:ao.method.id,session_id:observed.id,observed_on:on,responses:ao.method.criteria.map(c=>({criterion_id:c.id,value:1,note:''})),feedback:'Дополнительное учебное наблюдение '+month}};
      const ad=await ok('quality/planned-audit/draft',trainer,packet);
      audit_id=(await ok('quality/planned-audit/submit',trainer,{...packet,expected_draft_revision:ad.rev,request_id:randomUUID()})).audit_id;
      assert.equal((await ok('quality/detail?kind=audit&id='+audit_id,trainer)).stats.yes,20);
     }else{
      // Open training must have actual stages but no invented completion,
      // qualification, assessment or admission.
      await recordStage(stages[0]);
      const open=await etr(extra);assert.equal(open.state,'in_progress');assert(!open.practical);assert(!open.qualification);
     }
     const tasks=[];
     for(let k=0;k<5;k++){
      const task=await ok('tasks/create',head,{request_id:randomUUID(),source:null,title:'Учебное мероприятие '+suffix+'-'+(n+1)+'-'+(k+1),owner_id:ep.id,due_on:plus(on,7),kind:'corrective',priority:'normal'});
      if(k===0){
       const implemented=await ok('tasks/implement',extra,{id:task.id,expected_revision:task.rev,result:'Выполнена отдельная проверка комплекта'});
       await ok('tasks/change',trainer,{id:task.id,expected_revision:implemented.rev,command:'verify',fields:{outcome:'effective',evidence:'Независимая учебная проверка',audit_id:null,assessment_id:null}});
      }
      const state=k===0?'verified':'open';
      const detail=await ok('tasks/detail?id='+task.id,extra);assert.equal(detail.state,state);
      tasks.push({id:task.id,rev:detail.rev,state});
     }
     scaleRows.push({month,learner:extra,training:et.id,practical:practical_id,audit:audit_id,tasks});
    }
    console.log('LC95_CLEAN7_MONTH_SCALE_COMMITTED',month,JSON.stringify({extra_people:scalePeople.length,extra_accounts:scaleRows.length,extra_training:scaleRows.length,extra_tasks:scaleRows.length*5}));
   }
   const selfPlan=await ok('quality/self-plan/create',trainer,{person_id:instructor.person.id,role:'instructor',reviewer_id:trainer.person.id,due_on:on});
   const selfOpen=await ok('quality/self-plan?id='+selfPlan.id,instructor);assert(selfOpen.can_answer);assert.equal(selfOpen.method.criteria.length,16);
   const self=await ok('quality/self-plan/submit',instructor,{id:selfPlan.id,expected_revision:selfOpen.rev,request_id:randomUUID(),responses:selfOpen.method.criteria.map(q=>({criterion_id:q.id,value:2,note:''}))});
   const submitted=await ok('quality/self-plan?id='+selfPlan.id,trainer);assert(submitted.can_review);
   await ok('quality/self-plan/review',trainer,{id:selfPlan.id,expected_revision:submitted.rev,command:'review',feedback:'Учебная независимая обратная связь'});
   const reviewed=await ok('quality/self-plan?id='+selfPlan.id,instructor);assert.equal(reviewed.state,'reviewed');assert.equal(reviewed.result.id,self.fact_id);
   // Native planning capability, never monetary registration/confirmation.
   const planEffect={annualGross:1000,investment:200,annualCost:100};
   const roi=await ok('roi/create',portal,{study_id:null,action_id:standalone.id,owner_id:p.id,unit_id:unit,currency:i===2?'EUR':'RUB',method:'direct',title:'Учебный расчёт '+month,plan:planEffect,plan_basis:'Обезличенное предположение, не денежный факт',review_due:plus(on,20)});
   if(i%2===0)await ok('roi/measure',portal,{id:roi.id,expected_revision:roi.rev,inputs:planEffect,evidence:'Проверенное самостоятельное мероприятие',action_ids:[standalone.id]});
   const effect=await ok('roi/detail?id='+roi.id,portal);assert.deepEqual(effect.facts,[]);assert(!effect.cap.fact);
   // Targets are recorded while their actual period is still open; later
   // financial confirmations use only closed periods and live accounts.
   if(i===0||i===2)await ok('roi/change',portal,{id:roi.id,expected_revision:effect.rev,command:'target',fields:{from:on,to:monthEnd(month),target_minor:i===0?100000:0,basis:'Учебная денежная цель, зафиксирована до закрытия периода'}});
   const periodQuery='matrix/periods?'+qs({unit_id:unit,month});
   const prepared=await ok('matrix/period/prepare',trainer,{unit_id:unit,month,scale_id:i===0?scale:null});
   const initial=await ok(periodQuery,trainer);
   if(i>0)assert.deepEqual(initial.draft.selected,keys,'Only prior column identities are carried forward');
   const column=initial.draft.choices.find(x=>x.skill_id===skill.id&&x.document_id===draft.id);assert(column);keys.push(column.key);
   const selected=await ok('matrix/period/selection',trainer,{unit_id:unit,month,expected_revision:prepared.rev,keys:[...keys],reason:'Новый месячный перечень после фактического обучения'});
   const matrixDraft=await ok(periodQuery,trainer);assert(matrixDraft.draft.can_confirm);assert.deepEqual(matrixDraft.draft.selected,keys);
   const confirmed=await ok('matrix/period/confirm',trainer,{unit_id:unit,month,expected_revision:selected.rev,token:matrixDraft.draft.token});
   const matrixUrl='matrix/detail?id='+confirmed.matrix_id,matrix=await ok(matrixUrl,trainer);
   assert.equal(matrix.columns.length,i+1);assert.equal(matrix.shift_id,null);
   if(largeYear){
    const members=new Map(matrix.roster.map((p,j)=>[p.person_id,j]));
    assert(scalePeople.every(id=>members.has(id)),'All active scale employees must be in the confirmed unit roster');
    const columnIndex=matrix.columns.findIndex(x=>x.skill_id===skill.id);
    for(const x of scaleRows.filter(x=>x.month===month&&x.practical))assert.equal(matrix.cells[members.get(x.learner.person.id)][columnIndex].actual,2);
   }
   const row=matrix.roster.findIndex(x=>x.person_id===p.id),col=matrix.columns.findIndex(x=>x.skill_id===skill.id);assert(row>=0&&col>=0);assert.equal(matrix.cells[row][col].actual,2);
   const shift=await ok(matrixUrl+'&shift_id='+shifts[i%2].id,trainer);assert(shift.roster.some(x=>x.person_id===p.id));
   await deny(matrixUrl,learner,404);await deny('training/detail?id='+training.id,observer,404);
   await deny('quality/detail?kind=audit&id='+audit.audit_id,observer,404);
   await deny('tasks/detail?id='+corrective.id,learner,404);
   // Each month records the separate Appendix 4 SOP evaluation. In January
   // use two independent criterion-linked tasks and a real next-day review
   // to prove both successful and unsuccessful effectiveness.
   const eo=await ok('sop-evaluation/options',trainer),em=eo.methods[0],er=eo.revisions.find(r=>r.id===revision);
   assert.equal(eo.methods.length,1);assert(er);assert.equal(em.source_sha256,BUILTIN_SOP.source_sha256);
   assert.deepEqual(em.criteria.map(q=>({code:q.position,question:q.question})),BUILTIN_SOP.criteria);
   const ep={revision_id:revision,method_id:em.id,source_sha256:er.source_sha256,evaluated_on:on,place:'Учебное рабочее место',responses:em.criteria.map((q,j)=>({criterion_id:q.id,value:j===0||j===1?0:1,note:j===0||j===1?'Учебное замечание':''}))};
   const evaluation=await ok('sop-evaluation/create',trainer,ep),evalUrl=id=>'sop-evaluation/detail?kind=sop_evaluation&id='+id;
   const sourceEvaluation=await ok(evalUrl(evaluation.id),trainer);
   assert.equal(sourceEvaluation.yes,18);assert.equal(sourceEvaluation.total,20);assert.equal(sourceEvaluation.score,0.9);
   await deny(evalUrl(evaluation.id),learner,404);await deny(evalUrl(evaluation.id),observer,404);
   const sopTasks=[];let repeatEvaluation=null;
   if(i===0){
    for(const q of sourceEvaluation.questions.filter(q=>q.value===0)){
     const task=await ok('tasks/create',trainer,{request_id:randomUUID(),source:{kind:'sop_evaluation',id:evaluation.id,criterion_id:q.id},title:'Уточнить требование СОП '+q.position,owner_id:instructor.person.id,due_on:plus(on,7),kind:'corrective',priority:'major'});
     const implemented=await ok('tasks/implement',instructor,{id:task.id,expected_revision:task.rev,result:'Выполнена мера, требуется независимая оценка'});
     const current=await ok('tasks/detail?id='+task.id,trainer);assert(current.cap.verify);assert.equal(current.state,'implemented');assert.deepEqual(current.evidence.sop,[]);
     const verify=(u,evidence_id,outcome)=>req('tasks/change',u,{id:task.id,expected_revision:implemented.rev,command:'verify',fields:{outcome,evidence:'Учебная повторная проверка',audit_id:null,assessment_id:null,sop_evaluation_id:evidence_id,weighted_event_id:null}});
     assert.equal((await verify(trainer,evaluation.id,'effective')).status,403);
     assert.equal((await verify(instructor,null,'effective')).status,403);
     sopTasks.push({id:task.id,rev:implemented.rev,criterion:q.id,position:q.position});
    }
    advance(plus(on,1));await login(trainer);await login(instructor);
    repeatEvaluation=await ok('sop-evaluation/create',trainer,{...ep,evaluated_on:day(),responses:ep.responses.map((q,j)=>({...q,value:j===1?0:1,note:j===1?'Отклонение сохраняется':''}))});
    assert.equal((await ok(evalUrl(repeatEvaluation.id),trainer)).score,0.95);
    for(const task of sopTasks){
     const current=await ok('tasks/detail?id='+task.id,trainer);
     assert(current.evidence.sop.some(x=>x.id===repeatEvaluation.id));assert(!current.evidence.sop.some(x=>x.id===evaluation.id));
     const packet={id:task.id,expected_revision:task.rev,command:'verify',fields:{outcome:'effective',evidence:'Повторная оценка конкретного критерия',audit_id:null,assessment_id:null,sop_evaluation_id:repeatEvaluation.id,weighted_event_id:null}};
     if(task.position===2){await deny('tasks/change',trainer,422,packet);packet.fields.outcome='ineffective'}
     await ok('tasks/change',trainer,packet);task.expected=task.position===1?'verified':'ineffective';
     assert.equal((await ok('tasks/detail?id='+task.id,trainer)).state,task.expected);
    }
    console.log('LC95_CLEAN6H_NATIVE_SOP_ACTION_POSITIVE_NEGATIVE_REPEAT_EVIDENCE_OK');
   }
   // Real repeat L1 observation: a new approved training and newly
   // registered stages, NOT another audit of yesterday's session. January
   // demonstrates effectiveness; March demonstrates a persisting deviation.
   let auditRepeat=null,repeatedTraining=null,auditTaskState=i%2===0?'implemented':'open';
   if(i===0||i===2){
    if(day()===on)advance(plus(on,1));
    await refresh();await login(learner);
    const repeatOn=day(),taskUrl='tasks/detail?id='+corrective.id;
    const pendingTask=await ok(taskUrl,trainer);
    assert.equal(pendingTask.state,'implemented');assert.deepEqual(pendingTask.source_link,{type:'audit',id:audit.audit_id});assert.deepEqual(pendingTask.evidence.audits,[]);
    const checkPacket=(audit_id,outcome='effective')=>({id:corrective.id,expected_revision:pendingTask.rev,command:'verify',fields:{outcome,evidence:'Учебная независимая проверка после выполнения меры',audit_id,assessment_id:null}});
    await deny('tasks/change',trainer,403,checkPacket(audit.audit_id));
    await deny('tasks/change',trainer,422,checkPacket(null));
    await deny('tasks/change',instructor,403,checkPacket(null));
    assert.equal((await ok(taskUrl,instructor)).source_link,null);
    repeatedTraining=await ok('training/create',trainer,{operation_id:op.id,trainee_id:p.id,authorization_id:authority.id,revision_id:revision,skill_id:skill.id,scale_id:scale,target_level:2,assigned_on:repeatOn,due_on:plus(repeatOn,10),reason:'Повторное обучение и фактическое наблюдение после меры',variant:'classic',method_config:config,plan_reviewed:true,scenario:'development',retraining_source_id:training.id});
    const rt=u=>ok('training/detail?id='+repeatedTraining.id,u);
    const rcmd=async(u,cmd,fields)=>ok('training/change',u,{id:repeatedTraining.id,expected_revision:(await rt(u)).rev,command:cmd,fields});
    await rcmd(manager,'approve_responsible',{note:'Согласован повторный инструктаж'});
    await rcmd(head,'approve_head',{note:'Согласован руководителем'});
    // Stop at the observed fourth trial. Do not mark the second training
    // complete or invent qualification, practical evaluation or admission.
    for(const x of stages){
     await rcmd(instructor,'stage',{stage_code:x.code,held_at:repeatOn+'T08:00',duration_minutes:10,result:'completed',notes:'Повторное учебное наблюдение '+x.label,witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:x.phase==='practice'?'independent':'ready',step_position:null,next_action:'',summary:null}});
     if(x.code==='try4')break;
    }
    const repeated=await rt(trainer);assert.equal(repeated.state,'in_progress');
    const repeatLesson=(await ok('calendar/options?type=audit&source_id='+repeatedTraining.id,trainer)).lessons.find(x=>x.session_id===repeated.facts.find(v=>v.stage_code==='try4')?.id);assert(repeatLesson);
    const repeatPlan=await ok('calendar/create',trainer,{type:'audit',source_id:repeatedTraining.id,source_rev:repeated.rev,owner_id:trainer.person.id,due_on:repeatOn,lesson_id:repeatLesson.id});
    const repeatOpen=await ok('quality/planned-audit?id='+repeatPlan.id,trainer),repeatSession={id:repeatOpen.lesson.session_id,held_at:repeatOpen.lesson.held_at};assert.equal(repeatOpen.lesson.id,repeatLesson.id);
    assert(repeatSession&&repeatSession.id!==observation.id);assert.equal(repeatSession.held_at.slice(0,10),repeatOn);assert.equal(repeatOpen.method.id,auditOpen.method.id);
    const repeatPacket={schedule_id:repeatPlan.id,expected_revision:repeatOpen.plan.rev,workplace_id:null,expected_draft_revision:repeatOpen.draft_revision,audit:{assignment_id:repeatedTraining.id,assignment_rev:repeatOpen.assignment.rev,method_id:repeatOpen.method.id,session_id:repeatSession.id,observed_on:repeatOn,responses:repeatOpen.method.criteria.map((q,j)=>({criterion_id:q.id,value:i===2&&j===0?0:1,note:i===2&&j===0?'Отклонение сохраняется':''})),feedback:'Новое независимое наблюдение после меры'}};
    const repeatDraft=await ok('quality/planned-audit/draft',trainer,repeatPacket);
    auditRepeat=await ok('quality/planned-audit/submit',trainer,{...repeatPacket,expected_draft_revision:repeatDraft.rev,request_id:randomUUID()});
    const repeatUrl='quality/detail?kind=audit&id='+auditRepeat.audit_id,observed=await ok(repeatUrl,trainer);
    assert.equal(observed.questions.length,20);assert.equal(observed.stats.no,i===2?1:0);
    const evidenceTask=await ok(taskUrl,trainer);assert.deepEqual(evidenceTask.evidence.audits.map(x=>x.id),[auditRepeat.audit_id]);
    if(i===2)await deny('tasks/change',trainer,422,checkPacket(auditRepeat.audit_id));
    await ok('tasks/change',trainer,checkPacket(auditRepeat.audit_id,i===0?'effective':'ineffective'));
    auditTaskState=i===0?'verified':'ineffective';
    const result=await ok(taskUrl,trainer);assert.equal(result.state,auditTaskState);assert.equal(result.verification.length,1);assert.deepEqual(result.verification[0].evidence_link,{type:'audit',id:auditRepeat.audit_id});
    assert((await ok(repeatUrl,trainer)).related_tasks.some(x=>x.id===corrective.id&&x.relation==='verification'&&x.state===auditTaskState));
    assert((await ok('quality/detail?kind=audit&id='+audit.audit_id,trainer)).related_tasks.some(x=>x.id===corrective.id&&x.relation==='source'&&x.state===auditTaskState));
    const ownerView=await ok(taskUrl,instructor);assert.equal(ownerView.state,auditTaskState);assert.equal(ownerView.source_link,null);assert.equal(ownerView.verification[0].evidence_link,null);
    await deny(repeatUrl,observer,404);await deny(repeatUrl,learner,404);
    console.log('LC95_CLEAN6I_NATIVE_L1_REPEAT_EFFECT',month,auditTaskState);
   }
   // Close each month on its real simulated last day. Credentials and
   // timestamps are not extended in SQL or by client-supplied headers.
   advance(monthEnd(month));await login(trainer);
   const closing=await ok(matrixUrl,trainer);assert(closing.can_retire);
   await ok('matrix/retire',trainer,{id:confirmed.matrix_id,expected_revision:closing.rev,reason:'Закрытие учебного месяца'});
   const frozen=await ok(matrixUrl,trainer);assert.equal(frozen.state,'retired');assert.equal(frozen.snapshot.state,'frozen');assert.equal(frozen.snapshot.closed_on,monthEnd(month));
   // Check both ends of the year's real archive, including after recovery.
   if(i===0||i===11)await assertNativeMatrixWorkbook(await req('forms/export',trainer,{kind:'matrix',id:confirmed.matrix_id,appendix:null}),frozen);
   items.push({month,on,op:op.id,document:draft.id,revision,frv:frv.id,skill:skill.id,learner,training:training.id,practical:practical.practical_id,audit:audit.audit_id,auditResponse:deviation.response_id,auditRepeat:auditRepeat?.audit_id??null,repeatedTraining:repeatedTraining?.id??null,auditTaskState,self:self.fact_id,task:corrective.id,standalone:standalone.id,roi:roi.id,evaluation:evaluation.id,sopTasks,repeatEvaluation:repeatEvaluation?.id??null,matrix:confirmed.matrix_id,cells:frozen.cells,columns:frozen.columns.map(c=>c.skill_id),roster:frozen.roster.map(r=>r.person_id)});
   console.log('LC95_CLEAN6D_MONTH_COMMITTED',month,JSON.stringify({sop:1,frv:1,training:auditRepeat?2:1,completed:1,practical:1,audit:auditRepeat?2:1,sopEvaluation:repeatEvaluation?2:1,self:1,tasks:2+sopTasks.length,roi:1,matrix:1,columns:i+1}));
  }
  console.log('LC95_CLEAN6D_NATIVE_YEAR_WRITE_MS',Math.round(performance.now()-started));
  advance('2026-01-01');await refresh();
  for(const x of items)await login(x.learner);
  // Separate, explicitly granted financial work on the same clean yearly
  // history. No clock rewind or SQL insert of a monetary fact.
  await stop();store=await openYear({dataDir,ownerMaintenance:true});
  const moneyRegistrar=await appoint('twi_fact_registrar',portalPerson,site),moneyVerifier=await appoint('twi_fact_verifier',manager.person.id,site);
  const selfVerifier=!largeYear?await appoint('twi_fact_verifier',portalPerson,site):null;
  await store.close();store=null;await boot();await refresh();
  for(const x of items)await login(x.learner);
  const jan=items[0],mar=items[2],moneyDetail=(id,u=portal)=>ok('roi/detail?id='+id,u);
  const changeMoney=async(u,id,command,fields)=>ok('roi/change',u,{id,expected_revision:(await moneyDetail(id,u)).rev,command,fields});
  const addMoney=(x,start,end,gross,cost,evidence)=>changeMoney(portal,x.roi,'fact.create',{period_from:start,period_to:end,gross_minor:gross,recurring_minor:cost,investment_minor:0,evidence});
  const confirmMoney=(x,m)=>changeMoney(manager,x.roi,'fact.confirm',{fact_id:m.id,fact_rev:m.rev,note:'Независимая сверка учебных первичных документов'});
  const reportQuery='center/view?'+qs({kind:'analytics.read',unit_id:unit,from,to});
  const moneyRequest={kind:'effect',from,to,unit_id:unit,person_id:'',shift_id:'',operation_id:'',revision_id:'',program_id:'',method_id:'',self_id:'',role:'all',state:'all',sop_kind:'sop_evaluation'};
  const moneyReport=()=>ok('analytics/report',portal,moneyRequest);
  const targetOf=async x=>(await moneyDetail(x.roi)).targets[0];
  const split=plus(jan.on,10);
  const firstMoney=await addMoney(jan,jan.on,split,40000,10000,'Учебный первичный документ JAN-1');
  const secondMoney=await addMoney(jan,plus(split,1),monthEnd(jan.month),60000,10000,'Учебный первичный документ JAN-2');
  const zeroMoney=await addMoney(mar,mar.on,monthEnd(mar.month),10000,10000,'Учебный первичный документ MAR-0');
  const draftView=await ok(reportQuery,portal);
  assert.deepEqual(draftView.currencies,[]);assert.deepEqual(draftView.draft_currencies.map(x=>[x.currency,x.count,x.net]),[['EUR',1,0],['RUB',2,80000]]);
  assert.equal((await ok('roi/fact-queue?mode=mine&offset=0',portal)).total,3);assert.equal((await ok('roi/fact-queue?mode=review&offset=0',manager)).total,3);
  assert.equal((await targetOf(jan)).actual_minor,null);
  if(selfVerifier){
   assert((await ok('session',portal)).user.permissions.includes('roi.fact.confirm'));
   const original=await moneyDetail(jan.roi),fact=original.facts.find(x=>x.id===firstMoney.id);
   assert.equal(fact.state,'draft');assert.equal(fact.cap.confirm,false);
   await deny('roi/change',portal,403,{id:jan.roi,expected_revision:original.rev,command:'fact.confirm',fields:{fact_id:firstMoney.id,fact_rev:firstMoney.rev,note:'Запрещённое самоподтверждение'}});
   const after=await moneyDetail(jan.roi);
   assert.equal(after.rev,original.rev);assert.deepEqual(after.facts,original.facts);
   console.log('LC95_RELEASE3B_NATIVE_ROI_SELF_CONFIRM_DENIED_OK');
  }
  await confirmMoney(jan,firstMoney);
  const incomplete=await targetOf(jan);assert(!incomplete.complete);assert.equal(incomplete.actual_minor,null);assert.equal(incomplete.partial_minor,30000);assert.equal(incomplete.delta_minor,null);
  const confirmedSecond=await confirmMoney(jan,secondMoney);await confirmMoney(mar,zeroMoney);
  const full=await targetOf(jan);assert(full.complete);assert.equal(full.actual_minor,80000);assert.equal(full.delta_minor,-20000);assert(full.cap.review);
  const knownZero=await targetOf(mar);assert(knownZero.complete);assert.equal(knownZero.actual_minor,0);assert.equal(knownZero.delta_minor,0);
  await changeMoney(portal,jan.roi,'target.review',{target_id:full.id,signature:full.signature,cause:'volume',note:'Учебное отклонение объёма',action_id:jan.standalone});
  assert((await targetOf(jan)).review.current);
  await changeMoney(manager,jan.roi,'fact.void',{fact_id:secondMoney.id,fact_rev:confirmedSecond.rev,reason:'Исправлен первичный документ'});
  const invalid=await targetOf(jan);assert(!invalid.complete);assert.equal(invalid.actual_minor,null);assert.equal(invalid.delta_minor,null);assert(!invalid.review.current);
  const replacement=await addMoney(jan,plus(split,1),monthEnd(jan.month),60000,10000,'Учебный первичный документ JAN-2R');
  await confirmMoney(jan,replacement);
  const freshTarget=await targetOf(jan);assert(freshTarget.complete);assert.equal(freshTarget.actual_minor,80000);assert(!freshTarget.review.current);assert.notEqual(freshTarget.signature,full.signature);
  await deny('roi/change',portal,409,{id:jan.roi,expected_revision:(await moneyDetail(jan.roi)).rev,command:'target.review',fields:{target_id:full.id,signature:full.signature,cause:'volume',note:'Устаревший разбор',action_id:jan.standalone}});
  await changeMoney(portal,jan.roi,'target.review',{target_id:freshTarget.id,signature:freshTarget.signature,cause:'volume',note:'Повторная сверка после исправления факта',action_id:jan.standalone});
  assert((await targetOf(jan)).review.current);
  const moneyShape=d=>d.facts.map(x=>({id:x.id,state:x.state,rev:x.rev,net_minor:x.net_minor})).sort((a,b)=>a.id.localeCompare(b.id));
  jan.moneyFacts=moneyShape(await moneyDetail(jan.roi));mar.moneyFacts=moneyShape(await moneyDetail(mar.roi));
  assert.deepEqual(jan.moneyFacts.map(x=>x.state).sort(),['confirmed','confirmed','void']);assert.deepEqual(mar.moneyFacts.map(x=>[x.state,x.net_minor]),[['confirmed',0]]);
  await stop();store=await openYear({dataDir,ownerMaintenance:true});
  for(const g of [moneyRegistrar,moneyVerifier,...(selfVerifier?[selfVerifier]:[])])await store.lc9OwnerWorkRevoke({grant_id:g.grant_id,reason:'Завершение независимой годовой финансовой проверки',confirmed:true});
  await store.close();store=null;await boot();await refresh();
  for(const x of items)await login(x.learner);
  async function verifyMoneyYear(){
   assert.equal((await req('roi/fact-queue?mode=mine&offset=0',portal)).status,403);
   assert.equal((await req('roi/fact-queue?mode=review&offset=0',manager)).status,403);
   const overview=await ok(reportQuery,portal);
   assert.deepEqual(overview.currencies.map(v=>[v.currency,v.count,v.net]),[['EUR',1,0],['RUB',2,80000]]);assert.deepEqual(overview.draft_currencies,[]);
   const d=await moneyReport();assert(d.can_export);
   const tab=title=>d.tables.find(v=>v.title===title);
   assert.deepEqual(tab('Деньги по валютам').items.map(v=>v.cells),[['EUR',1,100,100,0,0],['RUB',2,1000,200,0,800]]);
   assert.equal(tab('История денежных фактов').items.length,4);assert.equal(tab('История денежных фактов').items.filter(v=>v.cells[6]==='Аннулирован').length,1);
   assert.deepEqual(tab('Динамика').items.map(v=>v.cells.slice(0,5)),[['EUR','2025-03',1,0,0],['RUB','2025-01',2,800,800]]);
   assert.equal(tab('Цели периода').items.find(v=>v.cells[0]==='Учебный расчёт 2025-01').cells[5],-200);
   assert.equal(tab('Цели периода').items.find(v=>v.cells[0]==='Учебный расчёт 2025-03').cells[4],0);
   assert.deepEqual(tab('Причины').items.map(v=>v.cells),[['RUB','Объём / загрузка',1,200]]);
   await assertNativeEffectWorkbook(await req('analytics/export',portal,moneyRequest),d);
   for(const u of [admin,observer,manager]){const r=await req('analytics/export',u,moneyRequest);assert([400,403].includes(r.status),u.name);}
   console.log('LC95_CLEAN6K2_NATIVE_YEAR_MONEY_GOALS_DEVIATION_EXPORT_OK');
   return {currencies:overview.currencies,tables:d.tables};
  }
  // Re-login each expanded identity after the protected financial role
  // appointments and server restart. Concurrent writes are real protected
  // commands on the expanded, year-end checkpoint, not SQL updates.
  const scaleRace=[];
  let scaleWriteSummary=null;
  if(largeYear){
   assert.equal(people.length+3,200);assert.equal(scalePeople.length,180);assert.equal(new Set(scalePeople).size,180);assert.equal(scaleRows.length,36);
   for(const x of scaleRows)await login(x.learner);
   const startedRace=performance.now(),raceProfileStart=writeProfile.length;
   // The production checkpoint queue deliberately admits at most eight
   // mutations (R6.1 QA-03). A burst of 12 writes plus 8 reads can return
   // explicit, pre-admission 429. Keep the 20-request burst, measure every
   // attempt, prove the rejected writes had no effect and replay only those
   // exact payloads after draining the wave and honoring Retry-After.
   // Never retry conflicts, timeouts, 503 or ambiguous network failures.
   const writeStats={concurrent:20,waves:0,logical_writes:0,write_attempts:0,queue_rejected:0,retried:0,committed:0,conflicts:0,parallel_reads:0,verification_reads:0,scope_reads:0,scope_writes:0,first_statuses:{},retry_statuses:{}};
   const attemptMs=[],logicalMs=[];
   async function attempt(w,retry=false){
    const began=performance.now();
    if(!retry)w.started=began;
    const r=await req('tasks/change',w.user,w.payload,{tick:false});
    const body=await r.json(),ms=performance.now()-began;
    // The observer exists only in the QA process; protected HTTP responses
    // must not expose detailed timing maps or the in-process sample.
    const wire=JSON.stringify(body);
    for(const key of ['candidate_checks_ms','readback_checks_ms','rss_bytes','checkpoint_bytes'])assert(!wire.includes('"'+key+'"'),'Unexpected diagnostic data in protected response');
    attemptMs.push(ms);writeStats.write_attempts++;
    const counts=retry?writeStats.retry_statuses:writeStats.first_statuses;
    counts[r.status]=(counts[r.status]||0)+1;
    assert([200,409,429].includes(r.status),'Unexpected concurrent write '+r.status+' '+JSON.stringify(body));
    if(r.status===429){
     assert.equal(body.error,'Очередь сохранения занята');
     const retryAfter=Number(r.headers.get('Retry-After'));
     assert(Number.isSafeInteger(retryAfter)&&retryAfter>=1&&retryAfter<=60,'Explicit bounded Retry-After required');
     assert(!retry,'Queue still busy after drained wave and bounded replay');
     writeStats.queue_rejected++;w.retryAfter=retryAfter;
    }else{
     w.finalStatus=r.status;
     logicalMs.push(performance.now()-w.started);
    }
    if(!retry)w.firstStatus=r.status;
   }
   for(let i=0;i<12;i+=4){
    const batch=scaleRows.slice(i,i+4);
    const groups=batch.flatMap(x=>[1,2].map(k=>{
     const task=x.tasks[k],user=x.learner;
     const payload={id:task.id,expected_revision:task.rev,command:'start',fields:{}};
     return {task,user,jobs:Array.from({length:k===1?2:1},()=>({user,payload}))};
    }));
    const writes=groups.flatMap(g=>g.jobs);
    assert.equal(writes.length,12);
    writeStats.waves++;writeStats.logical_writes+=writes.length;
    const parallelRead=async(user,route)=>{
     const r=await req(route,user,undefined,{tick:false}),body=await r.json();
     assert.equal(r.status,200,route+' '+JSON.stringify(body).slice(0,300));writeStats.parallel_reads++;
    };
    await Promise.all([...writes.map(w=>attempt(w)),...batch.flatMap(x=>[
     parallelRead(x.learner,'tasks/detail?id='+x.tasks[0].id),
     parallelRead(x.learner,'training/detail?id='+x.training)
    ])]);
    // Check the actual committed state BEFORE retry. An explicitly rejected
    // write must not increment the revision; even a same-ID pair commits
    // at most once. A 409 must correspond to the one accepted mutation.
    for(const g of groups){
     const n=g.jobs.filter(w=>w.firstStatus===200).length;
     assert(n<=1,'Duplicate commit in first wave');
     if(g.jobs.some(w=>w.firstStatus===409))assert.equal(n,1,'CAS without a winning write');
     const live=await ok('tasks/detail?id='+g.task.id,g.user);writeStats.verification_reads++;
     assert.equal(live.state,n?'in_progress':g.task.state);
     assert.equal(live.rev,g.task.rev+n,'Rejected write or conflict changed the revision');
    }
    const rejected=writes.filter(w=>w.firstStatus===429);
    if(rejected.length){
     await new Promise(resolve=>setTimeout(resolve,1000*Math.max(...rejected.map(w=>w.retryAfter))));
     // Bounded retry only; keep the ORIGINAL expected_revision even if its
     // competing request succeeded. The server must decide 200 versus 409.
     for(let offset=0;offset<rejected.length;offset+=4){
      const part=rejected.slice(offset,offset+4);
      writeStats.retried+=part.length;
      await Promise.all(part.map(w=>attempt(w,true)));
     }
    }
    for(const g of groups){
     const statuses=g.jobs.map(w=>w.finalStatus).sort();
     assert.deepEqual(statuses,g.jobs.length===2?[200,409]:[200],'Exactly one original-revision write must commit');
     writeStats.committed+=statuses.filter(s=>s===200).length;
     writeStats.conflicts+=statuses.filter(s=>s===409).length;
     const live=await ok('tasks/detail?id='+g.task.id,g.user);writeStats.verification_reads++;
     assert.equal(live.state,'in_progress');assert.equal(live.rev,g.task.rev+1);
     g.task.rev=live.rev;g.task.state=live.state;
     if(g.jobs.length===2)scaleRace.push({id:g.task.id,expected_conflict:1});
    }
   }
   assert.equal(scaleRace.length,12);assert.equal(writeStats.logical_writes,36);
   assert.equal(writeStats.committed,24);assert.equal(writeStats.conflicts,12);
   assert.equal(writeStats.parallel_reads,24);assert.equal(writeStats.verification_reads,48);
   assert.equal(writeStats.retried,writeStats.queue_rejected);
   assert.equal(writeStats.write_attempts,writeStats.logical_writes+writeStats.retried);
   assert.equal(logicalMs.length,writeStats.logical_writes);
   // Cross-employee reads and writes remain forbidden with live sessions.
   for(let i=0;i<scaleRows.length;i++){
    const x=scaleRows[i],other=scaleRows[(i+1)%scaleRows.length];
    await deny('tasks/detail?id='+other.tasks[3].id,x.learner,404);
    await deny('training/detail?id='+other.training,x.learner,404);writeStats.scope_reads+=2;
    await deny('tasks/change',x.learner,403,{id:other.tasks[3].id,expected_revision:other.tasks[3].rev,command:'start',fields:{}});writeStats.scope_writes++;
   }
   const p95=xs=>Math.round(xs.sort((a,b)=>a-b)[Math.ceil(xs.length*.95)-1]);
   scaleWriteSummary={...writeStats,races:scaleRace.length,http_requests:writeStats.write_attempts+writeStats.parallel_reads+writeStats.verification_reads+writeStats.scope_reads+writeStats.scope_writes,attempt_p95_ms:p95(attemptMs),logical_write_p95_ms:p95(logicalMs),elapsed_ms:Math.round(performance.now()-startedRace)};
   console.log('LC95_CLEAN7_CONCURRENT_WRITE_CAS_SCOPE_OK',JSON.stringify(scaleWriteSummary));
   // Rejected conflicts, forbidden writes, queue refusals and reads
   // cannot be counted as a durable commit by the profiling observer.
   const measuredRace=writeProfile.slice(raceProfileStart);
   assert.equal(measuredRace.length,writeStats.committed,'Profile exactly the accepted durable CAS writes');
   raceProfile=summarizeProfile(measuredRace);
   raceCheckProfile=summarizeChecks(measuredRace);
  }
  const beforeMoney=await verifyMoneyYear();
  const periodQuery='matrix/periods?'+qs({unit_id:unit,month:months.at(-1)});
  const stats=p=>p.metrics.map(m=>[m.id,m.value,m.denominator,m.availability]);
  async function verifyYear(){
   const report=await ok(reportQuery,trainer);
   assert(!report.metrics.some(m=>m.id.startsWith('prep_')||m.id==='supplements_draft'));
   const extraDone=scaleRows.filter(x=>x.practical).length;
   for(const [id,count] of [['training_assigned',14+scaleRows.length],['training_completed',12+extraDone],['audit_count',14+extraDone],['practice_count',12+extraDone],['self_count',12],['frv_final',12]]){
    const m=report.metrics.find(q=>q.id===id);assert(m,id);assert.notEqual(m.availability,'restricted',id);assert.equal(m.value,count,id);
    const readEvidence=offset=>ok('center/evidence?'+qs({kind:'analytics.read',unit_id:unit,from,to,id,offset}),trainer);
    const e=await readEvidence(0),all=[...e.items];assert.equal(e.value,count,id);
    for(let offset=50;offset<e.total;offset+=50){const more=await readEvidence(offset);assert.equal(more.value,e.value);assert.equal(more.total,e.total);all.push(...more.items)}
    assert.equal(all.length,e.total,id);assert.equal(all.filter(q=>q.included).length,count,id);assert(all.every(q=>q.route),id);
   }
   const actionMetric=report.metrics.find(q=>q.id==='actions_verified');assert.equal(actionMetric.value,14+scaleRows.length);assert.equal(actionMetric.denominator,20+scaleRows.length);
   const readActionEvidence=offset=>ok('center/evidence?'+qs({kind:'analytics.read',unit_id:unit,from,to,id:'actions_verified',offset}),trainer);
   const actionEvidence=await readActionEvidence(0);
   for(let offset=50;offset<actionEvidence.total;offset+=50){const page=await readActionEvidence(offset);assert.equal(page.total,actionEvidence.total);actionEvidence.items.push(...page.items)}
   assert.equal(actionEvidence.items.length,actionEvidence.total);
   assert.equal(actionEvidence.items.filter(q=>q.included).length,14+scaleRows.length);
   for(const x of items.filter(x=>x.auditRepeat)){
    const row=actionEvidence.items.find(q=>q.route?.type==='task'&&q.route.id===x.task);assert(row);assert.equal(row.included,x.auditTaskState==='verified');
   }
   const sopMetric=report.metrics.find(q=>q.id==='sop_evaluations');assert.equal(sopMetric.value,13);
   const evalEvidence=await ok('center/evidence?'+qs({kind:'analytics.read',unit_id:unit,from,to,id:'sop_evaluations',offset:0}),trainer);
   assert.equal(evalEvidence.value,13);assert.equal(evalEvidence.items.filter(q=>q.included).length,13);
   assert.deepEqual(report.cohortMonths.map(m=>[m.id,m.assignments,m.completed]),items.map(x=>[x.month,(x.auditRepeat?2:1)+scaleRows.filter(q=>q.month===x.month).length,1+scaleRows.filter(q=>q.month===x.month&&q.practical).length]));
   assert.deepEqual(report.auditMonths.map(m=>[m.id,m.count]),items.map(x=>[x.month,(x.auditRepeat?2:1)+scaleRows.filter(q=>q.month===x.month&&q.audit).length]));
   const periods=await ok(periodQuery,trainer);assert.equal(periods.history.filter(q=>q.state==='closed').length,12);
   for(const [i,x] of items.entries()){
    const doc=await ok('library/current-card?document_id='+x.document,trainer);assert.equal(doc.revision.revision_id,x.revision);
    const frv=(await ok('library/detail?'+qs({action:'frv.read_summary',id:x.frv}),trainer)).data;assert.equal(frv.delta,60);
    const twi=(await ok('library/detail?'+qs({action:'sop.read_twi',id:x.revision}),trainer)).data;assert(twi.exists&&!twi.outdated);
    const tr=await ok('training/detail?id='+x.training,x.learner);assert.equal(tr.state,'completed');assert.equal(tr.qualification.level,2);assert.equal(tr.practical.id,x.practical);
    assert.equal((await ok('quality/detail?kind=audit&id='+x.audit,trainer)).stats.no,1);
    assert.equal((await ok('quality/detail?kind=self&id='+x.self,instructor)).id,x.self);
    const task=await ok('tasks/detail?id='+x.task,instructor);assert.equal(task.state,x.auditTaskState);
    if(x.auditRepeat){
     const verified=await ok('tasks/detail?id='+x.task,trainer),repeat=await ok('quality/detail?kind=audit&id='+x.auditRepeat,trainer);
     assert.deepEqual(verified.source_link,{type:'audit',id:x.audit});assert.deepEqual(verified.verification[0].evidence_link,{type:'audit',id:x.auditRepeat});
     assert.equal(repeat.stats.no,x.auditTaskState==='verified'?0:1);assert(repeat.related_tasks.some(t=>t.id===x.task&&t.relation==='verification'&&t.state===x.auditTaskState));
     assert.equal((await ok('training/detail?id='+x.repeatedTraining,x.learner)).state,'in_progress');
     assert.equal(task.source_link,null);assert.equal(task.verification[0].evidence_link,null);
    }
    assert.equal((await ok('tasks/detail?id='+x.standalone,trainer)).state,'verified');
    const evaluation=await ok('sop-evaluation/detail?kind=sop_evaluation&id='+x.evaluation,trainer);
    assert.equal(evaluation.revision_id,x.revision);assert.equal(evaluation.total,20);assert.equal(evaluation.score,0.9);
    for(const t of x.sopTasks){const task=await ok('tasks/detail?id='+t.id,trainer);assert.equal(task.state,t.expected);assert.equal(task.verification.length,1);assert(evaluation.tasks.some(v=>v.id===t.id))}
    if(x.repeatEvaluation)assert.equal((await ok('sop-evaluation/detail?kind=sop_evaluation&id='+x.repeatEvaluation,trainer)).score,0.95);
    const roi=await ok('roi/detail?id='+x.roi,portal);assert.deepEqual(moneyShape(roi),x.moneyFacts||[]);assert(!roi.cap.fact);
    const matrix=await ok('matrix/detail?id='+x.matrix,trainer);
    assert.deepEqual(matrix.roster.map(q=>q.person_id),x.roster);assert.deepEqual(matrix.columns.map(q=>q.skill_id),x.columns);assert.deepEqual(matrix.cells,x.cells);
    if(i===0||i===11)await assertNativeMatrixWorkbook(await req('forms/export',trainer,{kind:'matrix',id:x.matrix,appendix:null}),matrix);
    // Shared effective SOP is readable by other units, not protected facts.
    assert.equal((await ok('library/current-card?document_id='+x.document,observer)).revision.revision_id,x.revision);
    await deny('training/detail?id='+x.training,observer,404);await deny('matrix/detail?id='+x.matrix,observer,404);
    await deny('tasks/detail?id='+x.task,x.learner,404);
   }
   for(const x of scaleRows){
    const training=await ok('training/detail?id='+x.training,x.learner);
    assert.equal(training.state,x.practical?'completed':'in_progress');
    if(x.practical){assert.equal(training.practical.id,x.practical);assert.equal(training.qualification.level,2);assert.equal((await ok('quality/detail?kind=audit&id='+x.audit,trainer)).stats.yes,20)}
    else{assert(!training.practical);assert(!training.qualification)}
    for(const q of x.tasks){const t=await ok('tasks/detail?id='+q.id,x.learner);assert.equal(t.state,q.state);assert.equal(t.rev,q.rev)}
    await deny('training/detail?id='+x.training,observer,404);
   }
   await deny(reportQuery,observer,403);
   return stats(report);
  }
  const before=await verifyYear();
  // Measured mixed HTTP traffic through the real server. Include deliberate
  // negative requests; do not count expected 403/404 as unexpected failures.
  // Never exceed the documented 24 simultaneous request admission limit.
  const routes=[];
  for(const x of items){
   routes.push([trainer,reportQuery,200],[trainer,'matrix/detail?id='+x.matrix,200],[trainer,'quality/detail?kind=audit&id='+x.audit,200],[x.learner,'training/detail?id='+x.training,200],[instructor,'tasks/detail?id='+x.task,200],[portal,'roi/detail?id='+x.roi,200],[x.learner,'calendar/view?'+qs({mode:'plan',from,to}),200],[x.learner,'notifications?limit=50',200],[observer,'training/detail?id='+x.training,404],[observer,reportQuery,403]);
  }
  for(const x of scaleRows){
   const other=scaleRows[(scaleRows.indexOf(x)+1)%scaleRows.length];
   routes.push([x.learner,'training/detail?id='+x.training,200],[x.learner,'tasks/detail?id='+x.tasks[0].id,200],[x.learner,'calendar/view?'+qs({mode:'plan',from,to}),200],[x.learner,'notifications?limit=50',200],[other.learner,'training/detail?id='+x.training,404]);
  }
  const results=[];
  for(const concurrent of [1,5,12,20]){
   const samples=[],personal=[],aggregate=[],statuses={},time=performance.now();
   for(let offset=0;offset<routes.length;offset+=concurrent){
    await Promise.all(routes.slice(offset,offset+concurrent).map(async([u,route,expected])=>{
     const start=performance.now(),res=await req(route,u,undefined,{tick:false});const body=await res.json();
     assert.equal(res.status,expected,u.name+' '+route+' '+JSON.stringify(body).slice(0,300));const ms=performance.now()-start;samples.push(ms);if(expected===200)(route.startsWith('center/view')||route.startsWith('matrix/detail')?aggregate:personal).push(ms);statuses[res.status]=(statuses[res.status]||0)+1;
    }));
   }
   samples.sort((a,b)=>a-b);const percentile=p=>Math.round(samples[Math.ceil(samples.length*p)-1]);
   const p95=xs=>xs.length?Math.round(xs.sort((a,b)=>a-b)[Math.ceil(xs.length*.95)-1]):null;
   const result={concurrent,requests:samples.length,statuses,p50_ms:percentile(.5),p95_ms:percentile(.95),p99_ms:percentile(.99),max_ms:percentile(1),elapsed_ms:Math.round(performance.now()-time)};
   if(largeYear){result.personal_p95_ms=p95(personal);result.aggregate_p95_ms=p95(aggregate);result.performance_review=result.personal_p95_ms>5000||result.aggregate_p95_ms>15000?'needs_review':'within_provisional_lab_target'}
   results.push(result);
  }
  console.log('LC95_CLEAN6D_NATIVE_YEAR_HTTP_LOAD',JSON.stringify(results));
  // Stop the HTTP endpoint, copy the exact checkpoint with all source files,
  // then reopen without initialize or seed. Verify the complete same year.
  await close(server);server=null;
  const backupStarted=performance.now(),backup=await store.copyCheckpoint(copy);
  const original=await fs.readFile(path.join(dataDir,'secure.lc81')),bytes=await fs.readFile(path.join(copy,'secure.lc81'));
  assert.equal(digest(original),backup.sha256);assert.equal(digest(bytes),backup.sha256);assert(bytes.equals(original));
  await store.close();store=null;
  // Read only a detached copy. Assert the real dated facts, not just totals
  // from a dashboard. No business mutations are performed through SQL.
  const {SQL}=await pilotSql(),magic=Buffer.from('LC81QA1\n');assert(bytes.subarray(0,magic.length).equals(magic));
  const db=new SQL.Database(new Uint8Array(bytes.subarray(magic.length+65)));
  try{
   assert(isCleanLc9(db));checkCleanLc9Schema(db);
   assert.equal(one(db,"SELECT value FROM lc81_meta WHERE key='migrated_snapshot_sha256'"),null);
   for(const [table,where,n] of [['document',"kind='sop'",12],['document_revision',"state='effective'",12],['frv_study',"state='final'",12],['training_assignment',"state='completed'",12+scaleRows.filter(x=>x.practical).length],['training_assignment',"state='in_progress'",2+scaleRows.filter(x=>!x.practical).length],['assessment_session',"assessment_kind='practical' AND state='confirmed'",12+scaleRows.filter(x=>x.practical).length],['audit_session',"state='final'",14+scaleRows.filter(x=>x.audit).length],['audit_response','1=1',280+20*scaleRows.filter(x=>x.audit).length],['mentor_self_evaluation','1=1',12],['action_item','1=1',26+5*scaleRows.length],['sop_evaluation','1=1',13],['sop_evaluation_response','1=1',260],['competency_matrix',"state='retired'",12],['lc9_matrix_period','1=1',12],['economic_effect','1=1',12],['economic_fact','1=1',4],['economic_fact',"state='confirmed'",3],['economic_fact',"state='void'",1]])assert.equal(one(db,'SELECT count(*) n FROM '+table+' WHERE '+where).n,n,table);
   for(const [type,count] of [['training_assignment',1],['audit_session',1],['assessment_session',2],['action_item',2],['sop_evaluation',1],['competency_matrix',1],['frv_study',1],['document',1],['mentor_self_evaluation',1],['economic_effect',1]]){
    const dated=rows(db,"SELECT substr(occurred_at,1,7) month,count(*) n FROM change_event WHERE entity_type=? AND operation='create' GROUP BY month ORDER BY month",[type]);
    assert.deepEqual(dated.map(x=>x.month),months,type);assert(dated.every((x,i)=>x.n===count+(i===0?(type==='action_item'?2:type==='sop_evaluation'?1:0):0)+((i===0||i===2)&&['training_assignment','audit_session'].includes(type)?1:0)+(largeYear?({training_assignment:3,audit_session:1,assessment_session:2,action_item:15}[type]||0):0)),type+': '+JSON.stringify(dated));
   }
   for(const x of items.filter(x=>x.auditRepeat)){
    const v=one(db,'SELECT audit_id,outcome,verifier_id FROM action_verification WHERE action_id=?',[x.task]);
    assert.deepEqual(v,{audit_id:x.auditRepeat,outcome:x.auditTaskState==='verified'?'effective':'ineffective',verifier_id:trainer.person.id});
    assert.equal(one(db,'SELECT f.state FROM finding f JOIN action_item a ON a.finding_id=f.id WHERE a.id=?',[x.task]).state,x.auditTaskState==='verified'?'resolved':'open');
   }
   if(largeYear){
    assert.equal(one(db,'SELECT count(*) n FROM person').n,200);
    for(const x of scaleRows){
     const t=one(db,'SELECT state FROM training_assignment WHERE id=?',[x.training]);assert.equal(t.state,x.practical?'completed':'in_progress');
     for(const task of x.tasks)assert.deepEqual(one(db,'SELECT state,rev FROM action_item WHERE id=?',[task.id]),{state:task.state,rev:task.rev});
    }
   }
   assert.deepEqual(rows(db,'PRAGMA foreign_key_check'),[]);
   assert.equal(rows(db,'PRAGMA integrity_check')[0].integrity_check,'ok');
  }finally{db.close()}
  store=await openYear({dataDir:copy});await openServer();await refresh();
  for(const x of items)await login(x.learner);
  for(const x of scaleRows)await login(x.learner);
  assert.deepEqual(await verifyYear(),before);assert.deepEqual(await verifyMoneyYear(),beforeMoney);
  await deny('login',null,401,{login:owner.name,password});
  const restored={months:months.length,employees:people.length+3,shifts:shifts.length,bytes:bytes.length,sha256:backup.sha256,copy_reopen_verify_ms:Math.round(performance.now()-backupStarted)};
  console.log('LC95_CLEAN6D_NATIVE_YEAR_CHECKPOINT_REOPEN_OK',JSON.stringify(restored));
  // Mutate only this already verified recovered synthetic DB. The earlier
  // year fixture and the expanded scale-year run keep all original assertions.
  if(!largeYear){
   const actor=jan.learner,oldEmployment=actor.person.employment_id,liveCookie=actor.cookie;
   const session=async()=>(await ok('session',actor)).user;
   const resource=id=>'resources?'+qs({action:'person.read_directory',id});
   const shiftUrl=id=>'lc9/shift-workspace?'+qs({grant_id:id,from:day(),to:day()});
   const same=items[2].learner.person.id,other=items[1].learner.person.id;
   const personal=await grant(actor.person,'EMPLOYEE',{kind:'self'});
   const shiftGrant=await grant(actor.person,'SHIFT_HEAD',{kind:'shift',unit_id:unit,shift_id:shifts[0].id});
   const initial=await session();
   assert(initial.permissions.includes('lc9.workplace.assign'));
   assert(initial.permissions.includes('training.detail'));
   assert.equal((await ok(resource(same),actor)).data.id,same);
   await deny(resource(other),actor,404);
   await deny('training/detail?id='+items[2].training,actor,404);
   await ok(shiftUrl(shiftGrant.grant_id),actor);
   const getConsole=()=>ok('lc9/admin-console',admin);
   const grants=async()=>(await getConsole()).grants;
   const consoleBefore=await getConsole(),extra=consoleBefore.grants.find(g=>g.id===personal.grant_id);assert(extra?.can_revoke);
   assert.equal(consoleBefore.accounts.find(a=>a.account?.id===initial.id).can_manage,false);
   await deny('lc9/admin-account',admin,403,{command:'reset_password',account_id:initial.id,expected_revision:initial.credential_revision,note:'Попытка захвата смешанной учётной записи',confirmed:true});
   const revoke={grant_id:extra.id,expected_policy_revision:extra.policy_revision,note:'Отзыв только дополнительного личного назначения',confirmed:true};
   await deny('lc9/admin-revoke',head,403,revoke);
   await deny('lc9/admin-revoke',admin,409,{...revoke,expected_policy_revision:extra.policy_revision+1});
   assert.equal((await ok('lc9/admin-revoke',admin,revoke)).state,'revoked');
   const revoked=await session();
   assert.deepEqual(revoked.permissions.slice().sort(),initial.permissions.slice().sort());
   assert.notEqual(revoked.access_stamp,initial.access_stamp);
   assert.equal(revoked.credential_revision,initial.credential_revision);
   assert.equal((await ok('training/detail?id='+jan.training,actor)).state,'completed');
   assert.equal((await ok(resource(same),actor)).data.id,same);
   await deny(resource(other),actor,404);
   assert.equal(actor.cookie,liveCookie);
   assert.equal((await getConsole()).accounts.find(a=>a.account?.id===initial.id).can_manage,false);
   console.log('LC95_RELEASE3B_NATIVE_COMBINED_GRANTS_SELECTIVE_REVOKE_OK');
   const destShift=await directory(admin,'work_shift',{code:'YEAR-R3B-S',name:'Учебная смена перевода'});
   await ok('admin/lc9-organisation',admin,{command:'bind_shift',shift_id:destShift.id,unit_id:outside.id,local_code:'03',valid_from:day(),valid_to:null,note:'Изолированная область перевода'});
   const destPlace=await directory(head,'workplace',{unit_id:outside.id,code:'YEAR-R3B-W',name:'Учебное место перевода'});
   const old=await ok('employment/detail?id='+oldEmployment,head);assert(old.can_transfer);
   const move={id:old.id,expected_revision:old.rev,unit_id:outside.id,profession_id:profession.id,position_id:null,shift_id:destShift.id,valid_from:day(),mode:'shift',workplace_ids:[destPlace.id],reason:'Штатный перевод в другую область и смену'};
   await deny('employment/transfer',actor,403,move);
   await deny('employment/transfer',head,422,{...move,shift_id:shifts[0].id});
   const untouched=await ok('employment/detail?id='+oldEmployment,head);
   assert.equal(untouched.rev,old.rev);assert.equal(untouched.valid_to,null);
   const competing=await Promise.all([req('employment/transfer',head,move,{tick:false}),req('employment/transfer',head,{...move,reason:'Параллельная конкурирующая запись'},{tick:false})]);
   const outcomes=await Promise.all(competing.map(async r=>({status:r.status,data:await r.json()})));
   assert.equal(outcomes.filter(r=>r.status===200).length,1,JSON.stringify(outcomes));
   assert.equal(outcomes.filter(r=>[403,409].includes(r.status)).length,1,JSON.stringify(outcomes));
   const moved=outcomes.find(r=>r.status===200).data;
   assert.equal(moved.closed_id,old.id);assert.equal(moved.closed_revision,old.rev+1);
   const transferred=await session();
   assert.deepEqual(transferred.permissions,[]);
   assert.equal(transferred.id,initial.id);assert.notEqual(transferred.access_stamp,revoked.access_stamp);
   await deny('training/detail?id='+jan.training,actor,404);
   await deny(resource(same),actor,404);
   await deny('lc9/own-organisation',actor,403);
   await deny(shiftUrl(shiftGrant.grant_id),actor,403);
   const newPerson={...actor.person,employment_id:moved.id};
   const newPersonal=await grant(newPerson,'TRAINEE',{kind:'self'});
   const newShift=await grant(newPerson,'SHIFT_HEAD',{kind:'shift',unit_id:outside.id,shift_id:destShift.id});
   const verifySecurity=async()=>{
    const view=await session();assert.equal(view.id,initial.id);
    assert(view.permissions.includes('training.detail'));assert(view.permissions.includes('lc9.workplace.assign'));
    await deny(resource(same),actor,404);await deny(resource(other),actor,404);
    await deny('training/detail?id='+items[2].training,actor,404);
    await deny(shiftUrl(shiftGrant.grant_id),actor,404);
    await ok(shiftUrl(newShift.grant_id),actor);
    const own=await ok('lc9/own-organisation',actor);
    assert.equal(own.regime,'shift');assert.deepEqual(own.workplaces.map(w=>w.workplace_id),[destPlace.id]);
    const training=await ok('training/detail?id='+jan.training,actor);
    assert.equal(training.id,jan.training);assert.equal(training.state,'completed');assert.equal(training.practical.id,jan.practical);
    // The global reference administrator is intentionally not a personnel
    // administrator. Keep this negative boundary; use the existing unit
    // head's grant covering both old and new employment for the history.
    const references=await ok('admin/lc9-organisation',admin);
    assert.equal(references.mode,'reference');
    for(const key of ['people','employment','workplaces','regimes','places','reporting'])assert.deepEqual(references[key],[],key);
    await deny('lc9/personnel-links',admin,403);
    const org=await ok('lc9/personnel-links',head);
    assert.equal(org.mode,'personnel');assert(org.can_manage);
    const history=org.employment.filter(e=>e.person_id===actor.person.id);
    assert.equal(history.length,2);
    const shiftHistory=(await ok('lc9/personnel-links',actor)).employment.filter(e=>e.person_id===actor.person.id);
    assert.deepEqual(shiftHistory.map(e=>e.id),[moved.id],'New shift must not expose old employment');
    const oldPlaces=org.places.filter(p=>p.employment_id===old.id);
    assert.equal(oldPlaces.length,1);assert.equal(oldPlaces[0].workplace_id,work.id);
    assert.equal(oldPlaces[0].effective_to,plus(day(),-1));
    const newPlaces=org.places.filter(p=>p.employment_id===moved.id);
    assert.equal(newPlaces.length,1);assert.equal(newPlaces[0].workplace_id,destPlace.id);assert.equal(newPlaces[0].effective_to,null);
    assert.equal(history.find(e=>e.id===old.id).valid_to,plus(day(),-1));
    const current=history.find(e=>e.id===moved.id);
    assert.equal(current.unit_id,outside.id);assert.equal(current.shift_id,destShift.id);assert.equal(current.valid_to,null);
    const statuses=(await grants()).filter(g=>g.account_id===initial.id).map(g=>[g.id,g.status]).sort();
    assert.deepEqual(statuses,[[actor.grant.grant_id,'employment_changed'],[personal.grant_id,'revoked'],[shiftGrant.grant_id,'employment_changed'],[newPersonal.grant_id,'effective'],[newShift.grant_id,'effective']].sort());
    return {history:history.slice().sort((a,b)=>a.id.localeCompare(b.id)),places:[...oldPlaces,...newPlaces].sort((a,b)=>a.id.localeCompare(b.id)),statuses,own,training:{id:training.id,state:training.state,practical:training.practical.id}};
   };
   const expected=await verifySecurity();
   assert.equal(actor.cookie,liveCookie,'No re-login before all scope/revocation checks');
   console.log('LC95_RELEASE3B_NATIVE_TRANSFER_LIVE_SESSION_OK',JSON.stringify({statuses:outcomes.map(r=>r.status),prior:old.id,current:moved.id}));
   await close(server);server=null;
   const securityCopy=path.join(root,'security-recovered'),snapshot=await store.copyCheckpoint(securityCopy);
   const sourceBytes=await fs.readFile(path.join(copy,'secure.lc81')),targetBytes=await fs.readFile(path.join(securityCopy,'secure.lc81'));
   assert.equal(digest(sourceBytes),snapshot.sha256);assert(targetBytes.equals(sourceBytes));
   await store.close();store=null;store=await openYear({dataDir:securityCopy});await openServer();
   await deny('session',actor,401);
   await login(actor);await login(admin);await login(head);
   assert.deepEqual(await verifySecurity(),expected);
   console.log('LC95_RELEASE3B_NATIVE_TRANSFER_CONCURRENT_RECOVERY_OK',snapshot.sha256);
   const restoredTransferDay=day();
   // RELEASE-3B2: two non-overlapping, independently issued native HR
   // scopes. The initial UNIT_HEAD profile is setup-only; do not forge
   // another unit head or enlarge a role to manufacture this test.
   const commercial=await directory(admin,'org_unit',{code:'YEAR-R3B-C',name:'Учебный коммерческий участок',kind:'Участок',parent_id:unit});
   await ok('admin/lc9-organisation',admin,{command:'classify_branch',unit_id:commercial.id,kind:'commercial',effective_from:day(),expected_revision:0,note:'Отдельная коммерческая ветка QA'});
   const commercialShift=await directory(admin,'work_shift',{code:'YEAR-R3B-CS',name:'Учебная коммерческая смена'});
   await ok('admin/lc9-organisation',admin,{command:'bind_shift',shift_id:commercialShift.id,unit_id:commercial.id,local_code:'01',valid_from:day(),valid_to:null,note:'Независимая принимающая смена'});
   const commercialPlace=await directory(head,'workplace',{unit_id:commercial.id,code:'YEAR-R3B-CW',name:'Учебное коммерческое место'});
   const sourceHR=await issue('year-r3b-source-hr','HR',{kind:'unit_tree',unit_id:outside.id},outside.id);
   const targetHR=await issue('year-r3b-target-hr','HR',{kind:'unit_tree',unit_id:commercial.id},commercial.id);
   const queue=u=>ok('employment/requests',u);
   assert.deepEqual((await queue(sourceHR)).units.map(u=>u.id),[outside.id]);
   assert.deepEqual((await queue(targetHR)).units.map(u=>u.id),[commercial.id]);
   assert.equal((await ok(resource(actor.person.id),sourceHR)).data.id,actor.person.id);
   await deny(resource(actor.person.id),targetHR,404);
   await deny('employment/detail?id='+moved.id,targetHR,404);
   await deny(resource(targetHR.person.id),sourceHR,404);
   await deny(resource(sourceHR.person.id),targetHR,404);
   await deny('employment/requests',admin,403);
   const plannedDate=plus(day(),2);
   assert(plannedDate<endGrant);
   const transferPacket={employee_code:actor.name.toUpperCase(),unit_id:commercial.id,profession_id:profession.id,position_id:null,shift_id:commercialShift.id,valid_from:plannedDate,mode:'shift',workplace_ids:[commercialPlace.id],reason:'Независимый плановый межветочный перевод'};
   const decision=(r,command='approve')=>({id:r.id,expected_revision:r.rev,command,note:'Независимое решение кадрового ответственного'});
   const startMove=await ok('employment/detail?id='+moved.id,sourceHR);assert(startMove.can_transfer);assert.deepEqual(startMove.units.map(u=>u.id),[outside.id]);
   const direct={id:moved.id,expected_revision:startMove.rev,unit_id:commercial.id,profession_id:profession.id,position_id:null,shift_id:commercialShift.id,valid_from:plannedDate,mode:'shift',workplace_ids:[commercialPlace.id],reason:transferPacket.reason};
   await deny('employment/transfer',sourceHR,403,direct);
   await deny('employment/transfer',targetHR,403,direct);
   await deny('employment/request',targetHR,403,{...transferPacket,unit_id:outside.id});
   await deny('employment/request',targetHR,422,{...transferPacket,shift_id:destShift.id});
   await deny('employment/request',targetHR,403,{...transferPacket,workplace_ids:[destPlace.id]});
   const unknown=await ok('employment/request',targetHR,{...transferPacket,employee_code:'YEAR-R3B-NOT-FOUND'});
   const stale=await ok('employment/request',targetHR,transferPacket);
   assert.deepEqual(await ok('employment/request',targetHR,transferPacket),stale);
   assert.deepEqual(Object.keys(unknown).sort(),Object.keys(stale).sort());assert.equal(unknown.state,stale.state);
   const out=(await queue(targetHR)).items.find(v=>v.id===stale.id);
   const incoming=(await queue(sourceHR)).items.find(v=>v.id===stale.id);
   assert.equal(out.direction,'outgoing');assert.equal(incoming.direction,'incoming');assert(incoming.can_approve);
   for(const k of ['person_id','person_name','source_employment_id','source_unit','source_revision','review','matched'])assert(!Object.hasOwn(out,k),k);
   assert(!JSON.stringify(out).includes(actor.person.id));assert(!JSON.stringify(out).includes(moved.id));
   assert(!(await queue(sourceHR)).items.some(v=>v.id===unknown.id));
   await deny('employment/request/change',targetHR,404,decision(stale));
   await deny('employment/request/change',sourceHR,404,decision(unknown));
   await deny('employment/request/change',admin,404,decision(stale));
   await deny('employment/request/change',sourceHR,409,{...decision(stale),expected_revision:stale.rev+1});
   await ok('employment/request/change',targetHR,decision(unknown,'cancel'));
   const receivingGrant=(await grants()).find(g=>g.id===targetHR.grant.grant_id);assert(receivingGrant?.can_revoke);
   await ok('lc9/admin-revoke',admin,{grant_id:receivingGrant.id,expected_policy_revision:receivingGrant.policy_revision,note:'Отзыв принимающего основания до решения',confirmed:true});
   await deny('employment/requests',targetHR,403);
   await deny('employment/request/change',sourceHR,403,decision(stale));
   const replacementHR=await grant(targetHR.person,'HR',{kind:'unit_tree',unit_id:commercial.id});
   assert.notEqual(replacementHR.grant_id,receivingGrant.id);
   await deny('employment/request/change',sourceHR,403,decision(stale));
   assert.equal((await ok('employment/detail?id='+moved.id,sourceHR)).rev,startMove.rev);
   assert.equal((await ok('employment/detail?id='+moved.id,sourceHR)).valid_to,null);
   assert.equal((await ok('employment/request/change',targetHR,decision(stale,'cancel'))).state,'cancelled');
   const pendingMove=await ok('employment/request',targetHR,transferPacket);assert.notEqual(pendingMove.id,stale.id);
   assert.equal((await ok('employment/request/change',sourceHR,decision(pendingMove))).state,'approved');
   assert.equal((await queue(targetHR)).items.find(v=>v.id===pendingMove.id).state,'approved');
   await deny('employment/request/change',sourceHR,404,decision(pendingMove));
   const futureRows=(await ok('resources?action=employment.read',head)).items.filter(e=>e.person_id===actor.person.id);
   assert.equal(futureRows.length,3);
   const future=futureRows.find(e=>e.unit_id===commercial.id);assert(future);assert.equal(future.valid_from,plannedDate);assert.equal(future.shift_id,commercialShift.id);
   const scheduled=await ok('employment/detail?id='+moved.id,sourceHR);
   assert.equal(scheduled.valid_to,plus(plannedDate,-1));assert.equal(scheduled.rev,startMove.rev+1);assert(!scheduled.can_transfer);
   await deny('employment/detail?id='+future.id,sourceHR,404);await deny('employment/detail?id='+future.id,targetHR,404);
   await deny(resource(actor.person.id),targetHR,404);
   assert.equal((await session()).permissions.includes('training.detail'),true);
   assert.deepEqual((await ok('lc9/own-organisation',actor)).workplaces.map(w=>w.workplace_id),[destPlace.id]);
   console.log('LC95_RELEASE3B2_NATIVE_INDEPENDENT_TRANSFER_REQUEST_AND_PINNED_REVOKE_OK');
   // Fresh cookies just before midnight; cross the date boundary in the
   // SAME live HTTP sessions (not beyond the ordinary session TTL).
   const beforeMidnight=Date.parse(plus(plannedDate,-1)+'T23:50:00Z');
   assert(beforeMidnight>Date.now());t.mock.timers.setTime(beforeMidnight);
   for(const u of [actor,sourceHR,targetHR,admin,head])await login(u);
   assert.equal(day(),plus(plannedDate,-1));
   const priorSession=await session(),cutoverCookie=actor.cookie,sourceCookie=sourceHR.cookie,targetCookie=targetHR.cookie;
   assert(priorSession.permissions.includes('training.detail'));assert(priorSession.permissions.includes('lc9.workplace.assign'));
   assert.equal((await ok(resource(actor.person.id),sourceHR)).data.id,actor.person.id);
   await deny(resource(actor.person.id),targetHR,404);
   assert.deepEqual((await ok('lc9/own-organisation',actor)).workplaces.map(w=>w.workplace_id),[destPlace.id]);
   t.mock.timers.setTime(Date.parse(plannedDate+'T00:01:00Z'));assert.equal(day(),plannedDate);
   assert.deepEqual((await session()).permissions,[]);
   assert.notEqual((await session()).access_stamp,priorSession.access_stamp);
   await deny('lc9/own-organisation',actor,403);
   await deny('training/detail?id='+jan.training,actor,404);
   await deny(resource(actor.person.id),sourceHR,404);
   await deny('employment/detail?id='+moved.id,sourceHR,404);
   await deny('employment/detail?id='+moved.id,targetHR,404);
   assert.equal((await ok(resource(actor.person.id),targetHR)).data.id,actor.person.id);
   const received=await ok('employment/detail?id='+future.id,targetHR);
   assert.equal(received.unit_id,commercial.id);assert.equal(received.shift_id,commercialShift.id);
   const commercialPerson={...actor.person,employment_id:future.id};
   const commercialPersonal=await grant(commercialPerson,'TRAINEE',{kind:'self'});
   const commercialHead=await grant(commercialPerson,'SHIFT_HEAD',{kind:'shift',unit_id:commercial.id,shift_id:commercialShift.id});
   async function verifyFuture(){
    const a=await session();assert(a.permissions.includes('training.detail'));assert(a.permissions.includes('lc9.workplace.assign'));
    await deny(shiftUrl(newShift.grant_id),actor,404);await ok(shiftUrl(commercialHead.grant_id),actor);
    await deny(resource(actor.person.id),sourceHR,404);await deny('employment/detail?id='+moved.id,targetHR,404);
    assert.equal((await ok(resource(actor.person.id),targetHR)).data.id,actor.person.id);
    const own=await ok('lc9/own-organisation',actor);assert.deepEqual(own.workplaces.map(w=>w.workplace_id),[commercialPlace.id]);
    const training=await ok('training/detail?id='+jan.training,actor);assert.equal(training.state,'completed');assert.equal(training.practical.id,jan.practical);
    await deny('training/detail?id='+items[1].training,actor,404);
    const o=await ok('lc9/personnel-links',head),history=o.employment.filter(e=>e.person_id===actor.person.id).sort((a,b)=>a.valid_from.localeCompare(b.valid_from));
    assert.deepEqual(history.map(e=>e.id),[old.id,moved.id,future.id]);
    assert.deepEqual(history.map(e=>e.valid_to),[plus(restoredTransferDay,-1),plus(plannedDate,-1),null]);
    const places=o.places.filter(p=>history.some(e=>e.id===p.employment_id)).sort((a,b)=>a.effective_from.localeCompare(b.effective_from));
    assert.deepEqual(places.map(p=>[p.workplace_id,p.effective_to]),[[work.id,plus(restoredTransferDay,-1)],[destPlace.id,plus(plannedDate,-1)],[commercialPlace.id,null]]);
    const statuses=(await grants()).filter(g=>g.account_id===a.id).map(g=>[g.id,g.status]).sort();
    assert.deepEqual(statuses,[[actor.grant.grant_id,'employment_changed'],[personal.grant_id,'revoked'],[shiftGrant.grant_id,'employment_changed'],[newPersonal.grant_id,'employment_changed'],[newShift.grant_id,'employment_changed'],[commercialPersonal.grant_id,'effective'],[commercialHead.grant_id,'effective']].sort());
    return {history,places,statuses,own,training:{id:training.id,state:training.state,practical:training.practical.id}};
   }
   const futureState=await verifyFuture();
   assert.equal(actor.cookie,cutoverCookie);assert.equal(sourceHR.cookie,sourceCookie);assert.equal(targetHR.cookie,targetCookie);
   console.log('LC95_RELEASE3B2_NATIVE_FUTURE_CUTOVER_LIVE_SESSIONS_OK');
   // Compare the entire original business-fact tables, not just totals.
   // Business state is deliberately read-only here: only кадровые events,
   // org records, identities and grants may have been added during 3B.
   function businessSnapshot(checkpoint){
    assert(checkpoint.subarray(0,magic.length).equals(magic));
    const copyDb=new SQL.Database(new Uint8Array(checkpoint.subarray(magic.length+65)));
    try{
     checkCleanLc9Schema(copyDb);assert.deepEqual(rows(copyDb,'PRAGMA foreign_key_check'),[]);assert.equal(one(copyDb,'PRAGMA integrity_check').integrity_check,'ok');
     const tables=rows(copyDb,"SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r=>r.name).filter(n=>/^(document(?:_|$)|frv(?:_|$)|training(?:_|$)|assessment(?:_|$)|audit(?:_|$)|mentor_authorization$|mentor_self_evaluation$|competency_matrix(?:_|$)|matrix(?:_|$)|lc9_matrix(?:_|$)|skill(?:_|$)|requirement(?:_|$)|economic(?:_|$)|action(?:_|$)|finding(?:_|$)|schedule_event$|sop_evaluation(?:_|$)|lc83_sop(?:_|$)|development(?:_|$)|checklist(?:_|$)|rating(?:_|$))/.test(n));
     for(const name of ['document','document_revision','frv_study','training_assignment','training_session','assessment_session','audit_session','audit_response','mentor_self_evaluation','action_item','sop_evaluation','competency_matrix','lc9_matrix_period','economic_effect','economic_fact'])assert(tables.includes(name),name);
     const fingerprint=records=>({count:records.length,sha256:digest(Buffer.from(JSON.stringify(records.map(r=>JSON.stringify(r)).sort())))});
     const data=Object.fromEntries(tables.map(name=>{assert(/^[a-zA-Z0-9_]+$/.test(name));return [name,fingerprint(rows(copyDb,'SELECT * FROM "'+name+'"'))]}));
     const events=rows(copyDb,'SELECT * FROM change_event').filter(e=>tables.includes(e.entity_type));
     return {data,events:fingerprint(events)};
    }finally{copyDb.close()}
   }
   await close(server);server=null;
   const finalCopy=path.join(root,'future-recovered'),finalBackup=await store.copyCheckpoint(finalCopy);
   const finalBytes=await fs.readFile(path.join(finalCopy,'secure.lc81')),liveBytes=await fs.readFile(path.join(securityCopy,'secure.lc81'));
   assert.equal(digest(finalBytes),finalBackup.sha256);assert(finalBytes.equals(liveBytes));
   const originalBusiness=businessSnapshot(bytes),finalBusiness=businessSnapshot(finalBytes);
   assert.deepEqual(finalBusiness,originalBusiness,'All original business records and their events must survive both transfers');
   await store.close();store=null;store=await openYear({dataDir:finalCopy});await openServer();
   for(const u of [actor,sourceHR,targetHR])await deny('session',u,401);
   for(const u of [actor,sourceHR,targetHR,admin,head])await login(u);
   assert.deepEqual(await verifyFuture(),futureState);
   assert.equal((await queue(targetHR)).items.find(v=>v.id===pendingMove.id).state,'approved');
   assert.equal((await queue(targetHR)).items.find(v=>v.id===stale.id).state,'cancelled');
   console.log('LC95_RELEASE3B2_NATIVE_BUSINESS_FACTS_AND_FUTURE_RECOVERY_OK',JSON.stringify({tables:Object.keys(finalBusiness.data).length,events:finalBusiness.events.count,sha256:finalBackup.sha256}));
   // RELEASE-4B1: the reader now verifies each newly opened checkpoint
   // once, against the required schema (not the version claimed by it).
   // Tamper with detached synthetic copies only. Recompute the checksum
   // so these cases prove the deeper checks, not just the envelope check.
   const detached=async(name)=>{
    const dir=path.join(root,'r4b-'+name);
    await fs.cp(finalCopy,dir,{recursive:true,filter:src=>path.basename(src)!=='writer.lock'});
    assert((await fs.readFile(path.join(dir,'secure.lc81'))).equals(finalBytes));
    return dir;
   };
   const corruptCases=[
    {name:'version',message:'Версия базы не поддерживается',edit:db=>{db.run("UPDATE meta SET value='16' WHERE key='schema_version'");db.run('PRAGMA user_version=16')}},
    {name:'identity',message:'Некорректный ID базы',edit:db=>db.run("UPDATE meta SET value='not-a-uuid' WHERE key='database_id'")},
    {name:'foreign-key',message:'Нарушены связи базы',edit:db=>{
     db.run('PRAGMA foreign_keys=OFF');
     db.run('CREATE TABLE qa_corrupt_reference(person_id TEXT NOT NULL REFERENCES person(id))');
     db.run('INSERT INTO qa_corrupt_reference VALUES(?)',[randomUUID()]);
     assert(rows(db,'PRAGMA foreign_key_check').length>0);
    }},
    {name:'private-schema',message:'Неизвестная схема авторизации',edit:db=>db.run("UPDATE lc81_meta SET value='0' WHERE key='service_schema'")},
    {name:'native-schema',message:'Несовместимая схема: требуется новая база LC9',edit:db=>db.run("DELETE FROM meta WHERE key='lc9.clean_schema'")}
   ];
   for(const c of corruptCases){
    const dir=await detached(c.name),file=path.join(dir,'secure.lc81');
    const damaged=new SQL.Database(new Uint8Array(finalBytes.subarray(magic.length+65)));
    let packed;
    try{
     c.edit(damaged);
     // These are valid SQLite files but invalid protected checkpoints.
     assert.equal(one(damaged,'PRAGMA integrity_check').integrity_check,'ok',c.name);
     const body=Buffer.from(damaged.export());
     packed=Buffer.concat([magic,Buffer.from(digest(body)+'\n'),body]);
     assert(!packed.equals(finalBytes),c.name);
    }finally{damaged.close()}
    await atomicReplace(file,packed);
    await assert.rejects(async()=>{const unexpected=await openYear({dataDir:dir,nativeOnly:true});await unexpected.close()},e=>e?.lc81StorageStep==='CHECKPOINT'&&e.message===c.message,c.name);
    await assert.rejects(fs.access(path.join(dir,'writer.lock')),e=>e?.code==='ENOENT',c.name);
    assert((await fs.readFile(file)).equals(packed),'Rejected checkpoint must not be rewritten');
   }
   const mismatchDir=await detached('valid-but-stale-write'),mismatchFile=path.join(mismatchDir,'secure.lc81');
   let writes=0,stalePersisted=false,faultStore;
   try{
    faultStore=await openYear({dataDir:mismatchDir,nativeOnly:true,write:async(file,packed)=>{
     assert.equal(file,mismatchFile);assert(!packed.equals(finalBytes));
     writes++;await atomicReplace(file,finalBytes);stalePersisted=true;
    }});
    assert(faultStore.healthy);
    await assert.rejects(faultStore.changeDirectory(admin.user.id,admin.user.credential_revision,{type:'work_shift',operation:'create',id:null,expected_revision:0,fields:{code:'YEAR-R4B-FAULT',name:'Запись, которую нельзя подтвердить'}}),e=>e?.status===503&&e.message==='Запись не подтверждена; требуется проверка хранилища');
    assert.equal(writes,1);assert(stalePersisted);assert.equal(faultStore.healthy,false);
    assert((await fs.readFile(mismatchFile)).equals(finalBytes));
   }finally{await faultStore?.close()}
   // The previous, valid checkpoint survives the failed commit. The real
   // copy also remains unchanged and readable via the authenticated API.
   faultStore=await openYear({dataDir:mismatchDir,nativeOnly:true});
   try{
    assert(faultStore.healthy);
    assert(!faultStore.listResources(admin.user.id,'shift.read').some(x=>x.code==='YEAR-R4B-FAULT'));
   }finally{await faultStore.close()}
   assert.deepEqual(await verifyFuture(),futureState);
   assert((await fs.readFile(path.join(finalCopy,'secure.lc81'))).equals(finalBytes));
   console.log('LC95_RELEASE4B1_STRICT_CHECKPOINT_AND_STALE_WRITE_FAIL_CLOSED_OK',JSON.stringify({rehashed_rejects:corruptCases.length,valid_stale_write_rejected:true}));
   // RELEASE-4B2B: validate the optimized checker on the already recovered
   // native yearly snapshot, without changing its business history.
   const noticeDb=new SQL.Database(new Uint8Array(finalBytes.subarray(magic.length+65)));
   const errorMessage='Нарушена целостность адресного события';
   const rejectedNotice=e=>e?.status===503&&e.message===errorMessage;
   let noticeCount=0,prepareStats=null,noticeRejects=0,checkpointRejects=0;
   try{
    noticeDb.run('PRAGMA foreign_keys=ON');
    noticeCount=one(noticeDb,'SELECT count(*) n FROM lc824_domain_notice').n;
    assert(noticeCount>20);
    const n=one(noticeDb,"SELECT * FROM lc824_domain_notice WHERE kind='training_assigned' AND initial_account_id IS NOT NULL ORDER BY rowid LIMIT 1");
    assert(n&&n.family==='training');
    const otherEmployment=one(noticeDb,'SELECT id,person_id FROM person_assignment WHERE person_id<>? ORDER BY id LIMIT 1',[n.person_id]);
    const otherAccount=one(noticeDb,'SELECT id,person_id FROM lc81_account WHERE person_id IS NOT NULL AND person_id<>? ORDER BY id LIMIT 1',[n.person_id]);
    const otherEvent=one(noticeDb,"SELECT id FROM change_event WHERE entity_type NOT IN('training_assignment','training_session','schedule_event','audit_session','assessment_session','action_item') ORDER BY rowid LIMIT 1");
    assert(otherEmployment&&otherAccount&&otherEvent);
    const counts=new Map();
    const counted={prepare(sql){
     let info=counts.get(sql);if(!info){info={prepared:0,freed:0,binds:0};counts.set(sql,info)}
     const st=noticeDb.prepare(sql);info.prepared++;
     return {bind(...args){info.binds++;return st.bind(...args)},step(){return st.step()},getAsObject(){return st.getAsObject()},reset(){return st.reset()},free(){info.freed++;return st.free()}};
    }};
    const balanced=()=>{for(const c of counts.values())assert.equal(c.freed,c.prepared,'Every statement must be freed')};
    checkDomainNoticeIntegrity(counted);balanced();
    const lookups=[...counts].filter(([sql])=>/^SELECT \* FROM [a-z0-9_]+ WHERE id=\?$/.test(sql));
    assert(lookups.length>=5);
    for(const [sql,c] of lookups)assert.equal(c.prepared,1,'One prepared lookup per table: '+sql);
    for(const table of ['person_assignment','lc81_account']){
     const c=counts.get('SELECT * FROM '+table+' WHERE id=?');
     assert(c&&c.binds<noticeCount,'Repeated identity lookups must be reused: '+table);
    }
    prepareStats={lookup_tables:lookups.length,lookup_prepares:lookups.reduce((a,[,c])=>a+c.prepared,0),lookup_binds:lookups.reduce((a,[,c])=>a+c.binds,0),employment_binds:counts.get('SELECT * FROM person_assignment WHERE id=?').binds,account_binds:counts.get('SELECT * FROM lc81_account WHERE id=?').binds};
    const cases=[
     ['target',"UPDATE lc824_domain_notice SET target_id=? WHERE id=?",[randomUUID(),n.id]],
     ['kind',"UPDATE lc824_domain_notice SET kind='training_changed' WHERE id=?",[n.id]],
     ['family',"UPDATE lc824_domain_notice SET family='task' WHERE id=?",[n.id]],
     ['recipient',"UPDATE lc824_domain_notice SET person_id=?,employment_id=?,initial_account_id=NULL,read_at=NULL,read_account_id=NULL WHERE id=?",[otherEmployment.person_id,otherEmployment.id,n.id]],
     ['employment',"UPDATE lc824_domain_notice SET employment_id=? WHERE id=?",[otherEmployment.id,n.id]],
     ['initial-account',"UPDATE lc824_domain_notice SET initial_account_id=? WHERE id=?",[otherAccount.id,n.id]],
     ['reader',"UPDATE lc824_domain_notice SET read_at=occurred_at,read_account_id=? WHERE id=?",[otherAccount.id,n.id]],
     ['occurred-at',"UPDATE lc824_domain_notice SET occurred_at='invalid-date',read_at=NULL,read_account_id=NULL WHERE id=?",[n.id]],
     ['read-at',"UPDATE lc824_domain_notice SET read_at='1900-01-01T00:00:00Z',read_account_id=initial_account_id WHERE id=?",[n.id]],
     ['event',"UPDATE lc824_domain_notice SET event_id=? WHERE id=?",[otherEvent.id,n.id]]
    ];
    // Each mutation is a well-formed SQLite row with valid foreign keys.
    // Reuse the SAME db object across calls, so a stale cache would be
    // caught. Check statement cleanup on both rejection and recovery.
    for(const [name,sql,args] of cases){
     noticeDb.run('BEGIN');
     try{
      noticeDb.run(sql,args);
      assert.deepEqual(rows(noticeDb,'PRAGMA foreign_key_check'),[],name);
      counts.clear();assert.throws(()=>checkDomainNoticeIntegrity(counted),rejectedNotice,name);balanced();noticeRejects++;
     }finally{noticeDb.run('ROLLBACK')}
     counts.clear();checkDomainNoticeIntegrity(counted);balanced();
    }
    // Full checkpoint rejection, not just an isolated predicate, using
    // detached copies with correct SHA and otherwise valid SQLite.
    for(const name of ['target','employment','initial-account']){
     const [,sql,args]=cases.find(c=>c[0]===name);
     const dir=await detached('notice-'+name),file=path.join(dir,'secure.lc81');
     const badDb=new SQL.Database(new Uint8Array(finalBytes.subarray(magic.length+65)));
     let packed;
     try{
      badDb.run('PRAGMA foreign_keys=ON');badDb.run(sql,args);
      assert.deepEqual(rows(badDb,'PRAGMA foreign_key_check'),[],name);
      assert.equal(one(badDb,'PRAGMA integrity_check').integrity_check,'ok',name);
      const body=Buffer.from(badDb.export());packed=Buffer.concat([magic,Buffer.from(digest(body)+'\n'),body]);
     }finally{badDb.close()}
     await atomicReplace(file,packed);
     await assert.rejects(async()=>{const unexpected=await openYear({dataDir:dir,nativeOnly:true});await unexpected.close()},e=>e?.lc81StorageStep==='CHECKPOINT'&&rejectedNotice(e),name);
     await assert.rejects(fs.access(path.join(dir,'writer.lock')),e=>e?.code==='ENOENT',name);
     assert((await fs.readFile(file)).equals(packed),'Rejected checkpoint must not be rewritten');checkpointRejects++;
    }
   }finally{noticeDb.close()}
   assert.equal(noticeRejects,10);assert.equal(checkpointRejects,3);
   assert.deepEqual(await verifyFuture(),futureState);
   assert((await fs.readFile(path.join(finalCopy,'secure.lc81'))).equals(finalBytes));
   console.log('LC95_RELEASE4B2B_DOMAIN_NOTICE_LOOKUPS_AND_REJECTION_OK',JSON.stringify({notices:noticeCount,...prepareStats,notice_rejects:noticeRejects,rehashed_checkpoint_rejects:checkpointRejects}));



  }
  if(largeYear){
   const summary={...restored,working_accounts:staff.length+items.length+scaleRows.length,training:14+scaleRows.length,completed_training:12+scaleRows.filter(x=>x.practical).length,l1_audits:14+scaleRows.filter(x=>x.audit).length,tasks:26+scaleRows.length*5,monthly_matrices:items.length,read_requests:results.reduce((n,r)=>n+r.requests,0),same_revision_conflicts:scaleRace.length,concurrent_writes:scaleWriteSummary,results};
   console.log('LC95_CLEAN7_SCALE_CHECKPOINT_AND_LOAD_OK',JSON.stringify(summary));
   assert(raceProfile&&raceProfile.commits===24);
   assert(writeProfile.length>raceProfile.commits+100);
   const usage=process.cpuUsage(cpuStart),mem=process.memoryUsage();
   const diagnostics={version:1,runner:{node:process.version,platform:process.platform,arch:process.arch,logical_cpus:os.cpus().length,available_parallelism:os.availableParallelism(),cpu_model:os.cpus()[0]?.model??null,total_memory_bytes:os.totalmem()},fixture:{employees:summary.employees,months:summary.months,read_requests:summary.read_requests,checkpoint_bytes:summary.bytes},process:{wall_ms:Math.round(performance.now()-profileStart),cpu_user_ms:Math.round(usage.user/1000),cpu_system_ms:Math.round(usage.system/1000),max_rss_kib:process.resourceUsage().maxRSS,final_rss_bytes:mem.rss},all_commits:summarizeProfile(writeProfile),first_100:summarizeProfile(writeProfile.slice(0,100)),last_100:summarizeProfile(writeProfile.slice(-100)),concurrent_24_commits:raceProfile,http:{concurrent_writes:scaleWriteSummary,results}};
   console.log('LC95_RELEASE4A_NATIVE_DURABLE_WRITE_PROFILE_OK',JSON.stringify(diagnostics));
   assert(raceCheckProfile&&raceCheckProfile.commits===24);
   const detail={version:1,fixture:diagnostics.fixture,all_commits:summarizeChecks(writeProfile),concurrent_24_commits:raceCheckProfile};
   assert.equal(detail.all_commits.commits,diagnostics.all_commits.commits);
   for(const [window,data] of Object.entries({all_commits:detail.all_commits,concurrent_24_commits:detail.concurrent_24_commits})){
    assert.equal(data.check_count,checkNames.length);
    assert.equal(new Set(data.ranked.map(r=>r.name)).size,checkNames.length);
    console.log('LC95_RELEASE4B2_PRIVATE_CHECK_PROFILE_DETAIL',JSON.stringify({window,...data}));
   }
   console.log('LC95_RELEASE4B2_PRIVATE_CHECK_PROFILE_OK',JSON.stringify({commits:detail.all_commits.commits,concurrent:raceCheckProfile.commits,checks:checkNames.length,top5:raceCheckProfile.ranked.slice(0,5).map(x=>({name:x.name,combined_mean_ms:x.combined_ms.mean,share_of_service_pct:x.share_of_service_pct})),outside_check_ms:raceCheckProfile.outside_check_ms}));
   if(process.env.GITHUB_STEP_SUMMARY)await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,'## RELEASE-4B2 — internal integrity check timings (lab, not VPS SLA)\n\n```json\n'+JSON.stringify(detail,null,2)+'\n```\n');
   if(process.env.GITHUB_STEP_SUMMARY)await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,'## RELEASE-4A — durable write profile (lab, not VPS SLA)\n\n```json\n'+JSON.stringify(diagnostics,null,2)+'\n```\n');
   if(process.env.GITHUB_STEP_SUMMARY)await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,'## CLEAN-7 — native scale year\n\n```json\n'+JSON.stringify(summary,null,2)+'\n```\n');
  }
 }finally{
  await stop();t.mock.timers.reset();await fs.rm(root,{recursive:true,force:true});
 }
});
