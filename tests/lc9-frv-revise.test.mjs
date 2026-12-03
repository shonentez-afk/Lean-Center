// Isolated native HTTP regression for explicit FRV-derived SOP revisions.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {sopTwiSignature,twiFields} from '../src/modules/library/linked-materials.js';
test('Native FRV revise binds a new immutable origin without rewriting the effective SOP',async()=>{
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-frv-revise-')),dataDir=path.join(root,'data'),origin='https://qa.invalid',note='Synthetic FRV revision QA; not for work';
const secret=()=>randomBytes(24).toString('base64url'),account=login=>({login,password:secret()}),owner=account('qa.setup'),head=account('qa.head'),access=account('qa.access'),ref=account('qa.ref');
let store,server,base,day;
async function open(opts={}){store=await openSecureQA({dataDir,nativeOnly:true,...opts})}
async function serve(){server=createSecureQAServer({store,origin,cloudAiEnabled:false,editorAiEnabled:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';}
async function stop(){if(server){await new Promise(r=>{server.close(r);server.closeAllConnections?.()});server=null;}await store?.close();store=null;}
async function request(route,u,body){return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});}
async function expect(status,route,u,body){const r=await request(route,u,body),v=await r.json();assert.equal(r.status,status,route+': '+(v.error??r.status));return {r,v};}
const ok=async(...a)=>(await expect(200,...a)).v;
async function login(u){const {r,v}=await expect(200,'login',null,{login:u.login,password:u.password});u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=v.user;if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await login(u);}}
const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
try{
 await open({initialize:true,firstSetup:true,login:owner.login,password:owner.password,siteTimeZone:'UTC'});await serve();await login(owner);
 const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'FRV-REVISE-QA',name:'QA plant'},unit:{code:'QA-U',name:'QA unit',kind:'\u0423\u0447\u0430\u0441\u0442\u043e\u043a',branch:'production'},people:[{employee_code:'Q-A',display_name:'QA access',login:access.login,password:access.password,roles:['access_admin']},{employee_code:'Q-R',display_name:'QA reference',login:ref.login,password:ref.password,roles:['reference_admin']},{employee_code:'Q-H',display_name:'QA head',login:head.login,password:head.password,roles:['unit_head']}]};
 const preview=await ok('lc9/first-setup/preview',owner,plan),initial=await ok('lc9/first-setup/configure',owner,{plan,confirmation:preview.confirmation,confirmed:true});day=initial.day;const until=plus(day,30),unit=initial.unit_id;
 for(const u of [head,access,ref])await login(u);await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});
 const work=await directory(head,'workplace',{unit_id:unit,code:'FRV-W',name:'QA place'}),roles=(await ok('lc9/access-requests',head)).roles;
 async function create(name,keys){const u=account('qa.'+name),p=await ok('directory/change',head,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'Q-'+name,display_name:'QA '+name,unit_id:unit,profession_id:null,position_id:null,shift_id:null},initial:{valid_from:day,mode:'day_5_2',workplace_ids:[work.id],reason:note}});u.person=p;
 const a=await ok('lc9/admin-account',access,{command:'create',person_id:p.id,login:u.login,note,confirmed:true});u.password=a.issued_password;await login(u);
 for(const key of keys){const role=roles.find(r=>r.code==='LC81_TWI_'+key.toUpperCase());assert(role,key);const scope=role.scopes[0]==='unit_tree'?{kind:'unit_tree',unit_id:unit}:{kind:role.scopes[0]};const req=await ok('lc9/access-request',head,{person_id:p.id,employment_id:p.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope,valid_to:until,reason:note});await ok('lc9/access-request/change',access,{id:req.id,expected_revision:req.rev,command:'approve',note});}await login(u);return u;}
 const teacher=await create('teacher',['instructor','sop_author']),trainer=await create('trainer',['internal_trainer']),learner=await create('learner',['trainee']),safety=await create('safety',[]),engineer=await create('engineer',[]),director=await create('director',[]);

 await stop();await open({ownerMaintenance:true});for(const [u,key,scope] of [[safety,'safety_head',unit],[engineer,'chief_engineer',unit],[director,'director',initial.site]])await store.lc9OwnerWorkAppointment({role_key:key,person_id:u.person.id,scope_unit_id:scope,valid_to:until,reason:note,confirmed:true});await stop();await open();await serve();for(const u of [head,access,teacher,trainer,learner,safety,engineer,director])await login(u);
 const op=await directory(trainer,'operation',{unit_id:unit,equipment_id:null,workplace_id:work.id,code:'FRV-OP',name:'QA operation',criticality:'normal'});
 const context=(kind,command='create',id=null,revision_id=null,origin_id=null,origin_revision=null,operation_id=op.id)=>({kind,command,id,revision_id,operation_id,origin_id,origin_revision});
 const frvText=after=>JSON.stringify({schemaVersion:'FRV-1.3',study:{studyId:'QA-FRV',operationId:op.id,workplace:'QA'},comparisonApproved:true,cycles:[{phase:'baseline',cycleNo:1,observations:[{id:'o1',actionRaw:note,valueType:'VA',durationSec:120}]},{phase:'improved',cycleNo:2,observations:[{id:'o2',actionRaw:note,valueType:'VA',durationSec:after,standardCandidate:true}]}],standard:{outdated:false,steps:[{action:note,plannedTimeSec:after,sourceObservationIds:['o2'],keyMoment:'QA sample',reason:'QA only',safety:note,valueType:'VA'}]}});
 const save=async(ctx,text,title,code,observed_at,actor=teacher)=>{const o=await ok('library/open',actor,ctx);return ok('library/save',actor,{request_id:randomUUID(),context:ctx,expected_revision:o.expected_revision,title,code,observed_at,text});};
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4jkAAAAASUVORK5CYII=';
 const compose=(text,version)=>{const raw=JSON.parse(text),c=raw.constructor;assert.equal(c.steps.length,1);c.meta={...c.meta,operation:op.name,workplace:work.name,tools:'QA only',safety:note};for(const st of c.steps){st.hasPhoto=true;raw.photoAssets[String(st.id)]={original:image,rendered:null,ext:'png',annotations:[]};}c.twi={enabled:true};for(const [section,key] of twiFields){c.twi[section]??={};c.twi[section][key]='QA '+section+' '+key;}c.twi.sourceSignature=sopTwiSignature(c);const base={schemaVersion:2,document:{...raw.document,number:'QA-FRV-SOP',version},constructor:c,photoAssets:raw.photoAssets};return JSON.stringify({...base,integrity:{algorithm:'SHA-256',sha256:createHash('sha256').update(JSON.stringify(base)).digest('hex')}});};
 const f=await save(context('frv'),frvText(90),'QA FRV',null,day);
 const initialCtx=context('sop','create',null,null,f.id,f.rev),initialOpen=await ok('library/open',teacher,initialCtx);
 const first=await save(initialCtx,compose(initialOpen.text,1),'QA SOP','QA-FRV-SOP',null);
 const actors={safety,engineering:engineer,twi:trainer,director,publish:director};
 const detail=(s,u=teacher)=>ok('sop-approval/detail?id='+s.revision_id,u);
 async function queue(s,round,stage){
  const match=x=>x.route?.type==='sop_approval'&&x.route.id===s.revision_id&&x.route.round_id===round;
  for(const u of [safety,engineer,trainer,director]){
   const expected=stage&&actors[stage]===u?[stage]:[];
   const actions=(await ok('notifications?filter=actions&limit=50',u)).items.filter(match);
   assert.deepEqual(actions.map(x=>x.route.stage),expected,u.login+' notification queue');
   const personal=(await ok('calendar/view?mode=plan&from='+day+'&to='+day,u)).items.filter(match);
   assert.deepEqual(personal.map(x=>x.route.stage),expected,u.login+' personal plan');
   if(expected.length){
    const n=actions[0];assert.equal(n.pending,true);
    const read=await ok('notifications/read',u,{id:n.id});assert.deepEqual(read.route,n.route);
    assert(read.read_at);await expect(404,'notifications/resolve?id='+n.id,learner);
    const pending=(await ok('notifications?filter=actions&limit=50',u)).items.filter(match);
    assert.deepEqual(pending.map(x=>x.id),[n.id]);assert(pending[0].read_at);
   }
  }
 }
 async function publish(s,impact){
  await ok('library/passport',teacher,{id:s.id,revision_id:s.revision_id,expected_revision:s.rev,print_format:'portrait',changed_on:day});const d=await detail(s);
  await ok('sop-approval/submit',teacher,{revision_id:s.revision_id,expected_revision:d.document_rev,mode:'sequential',participants:Object.entries(actors).map(([stage,u])=>({stage,account_id:u.user.id,due_on:day})),note});
  for(const stage of ['safety','engineering','twi','director']){const d=await detail(s);if(impact==='retrain')await queue(s,d.round.id,stage);await ok('sop-approval/change',actors[stage],{revision_id:s.revision_id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command:'approve',stage,note});}
  const v=await detail(s,trainer);await ok('sop-approval/impact',trainer,{revision_id:s.revision_id,round_id:v.round.id,expected_revision:v.document_rev,expected_round_revision:v.round.rev,expected_impact_revision:0,decision:impact,reason:note});const dv=await detail(s);if(impact==='retrain')await queue(s,dv.round.id,'publish');await ok('sop-approval/change',director,{revision_id:s.revision_id,round_id:dv.round.id,expected_revision:dv.document_rev,expected_round_revision:dv.round.rev,command:'publish',stage:'publish',note});assert.equal((await detail(s)).document_state,'effective');if(impact==='retrain')await queue(s,dv.round.id,null);
 }
 await publish(first,'initial');
 const origin=s=>ok('library/origin?id='+s.revision_id,trainer),checkOrigin=async(s,after,current)=>{const v=await origin(s);assert.equal(v.study_id,f.id);assert.equal(v.summary.after,after);assert.equal(v.current,current);};
 await checkOrigin(first,90,true);
 const choicesRoute='library/revision-frv-options?id='+first.revision_id;
 const choices=()=>ok(choicesRoute,teacher);
 assert.deepEqual(await choices(),{revision_id:first.revision_id,document_id:first.id,operation_id:op.id,items:[{id:f.id,rev:f.rev,title:'QA FRV',observed_at:day,state:'draft'}]});
 await expect(403,choicesRoute,learner);await expect(403,choicesRoute,access);
 await expect(403,'library/revision-frv-options?id='+randomUUID(),teacher);
 const stale=context('sop','revise',first.id,first.revision_id,f.id,f.rev),before=await ok('library/open',teacher,stale);
 const edited=await save(context('frv','save',f.id),frvText(60),'QA FRV',null,day);assert.notEqual(edited.source_sha256,f.source_sha256);
 await checkOrigin(first,90,false);
 await expect(409,'library/open',teacher,stale);
 await expect(409,'library/save',teacher,{request_id:randomUUID(),context:stale,expected_revision:before.expected_revision,title:'QA stale',code:null,observed_at:null,text:compose(before.text,2)});
 const other=await directory(trainer,'operation',{unit_id:unit,equipment_id:null,workplace_id:work.id,code:'FRV-OTHER',name:'QA other operation',criticality:'normal'}),unrelated=await save(context('frv','create',null,null,null,null,other.id),frvText(40),'QA other FRV',null,day);
 const current=context('sop','revise',first.id,first.revision_id,f.id,edited.rev);
 await expect(409,'library/open',teacher,{...current,origin_id:unrelated.id,origin_revision:unrelated.rev});
 await expect(403,'library/open',learner,current);await expect(403,'library/open',access,current);
 const finalized=await ok('library/finalize',teacher,{id:f.id,expected_revision:edited.rev,note});current.origin_revision=finalized.rev;
 assert.deepEqual((await choices()).items,[{id:f.id,rev:finalized.rev,title:'QA FRV',observed_at:day,state:'final'}]);
 const opened=await ok('library/open',teacher,current);assert.equal(JSON.parse(opened.text).constructor.steps[0].frvSource.observedTimeSec,60);
 const packet={request_id:randomUUID(),context:current,expected_revision:opened.expected_revision,title:'QA new SOP revision',code:null,observed_at:null,text:compose(opened.text,2)};
 await expect(409,'library/save',teacher,{...packet,request_id:randomUUID(),expected_revision:packet.expected_revision-1});
 const second=await ok('library/save',teacher,packet);assert.equal(second.id,first.id);assert.notEqual(second.revision_id,first.revision_id);assert.equal(second.rev,opened.expected_revision+2);
 await expect(409,choicesRoute,teacher);
 await expect(403,'library/revision-frv-options?id='+second.revision_id,teacher);
 const retry=await ok('library/save',teacher,packet);assert.equal(retry.duplicate,true);assert.equal(retry.revision_id,second.revision_id);assert.equal(retry.rev,second.rev);
 await expect(409,'library/open',teacher,current);
 await expect(400,'library/open',teacher,{...current,command:'save',revision_id:second.revision_id});
 await checkOrigin(first,90,false);await checkOrigin(second,60,true);
 const card=()=>ok('library/current-card?document_id='+first.id,learner);assert.equal((await card()).revision.revision_id,first.revision_id);
 await publish(second,'retrain');assert.equal((await card()).revision.revision_id,second.revision_id);await checkOrigin(first,90,false);await checkOrigin(second,60,true);
 await stop();await open();await serve();for(const u of [teacher,trainer,learner])await login(u);assert.equal((await card()).revision.revision_id,second.revision_id);await checkOrigin(first,90,false);await checkOrigin(second,60,true);
 assert.deepEqual((await ok('library/revision-frv-options?id='+second.revision_id,teacher)).items,[{id:f.id,rev:finalized.rev,title:'QA FRV',observed_at:day,state:'final'}]);
 console.log('LC95_RELEASE5B_FRV_REVISE_EXACT_ORIGIN_OK');
 console.log('LC95_RELEASE5B_FRV_REVISION_CHOICES_OK');
 console.log('LC95_RELEASE5B_APPROVAL_PLAN_NOTICE_ROUTE_OK');
}finally{await stop();await fs.rm(root,{recursive:true,force:true});}
});
