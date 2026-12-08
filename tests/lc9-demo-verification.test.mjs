import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {expectedDashboardChoiceKeys,chiefServiceReadback,dashboardScope,instructorReadback,shiftTrainingReadback,roiReadback} from '../tools/lc9-demo-verification.mjs';
const secret=()=>randomBytes(24).toString('base64url'),origin='https://qa.invalid';
test('Native as-of dashboard, initial head revoke and offline checkpoint reopen',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-demo-final-')),dataDir=path.join(root,'data'),backup=path.join(root,'backup');
 let store,server,base;const account=login=>({login,password:secret()}),owner=account('qa.setup'),head=account('qa.head'),access=account('qa.access'),ref=account('qa.ref');
 async function open(opts={}){store=await openSecureQA({dataDir,nativeOnly:true,...opts});}
 async function serve(){server=createSecureQAServer({store,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';}
 async function stop(){if(server){await new Promise(r=>{server.close(r);server.closeAllConnections?.()});server=null;}await store?.close();store=null;}
 async function request(route,u,body){return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});}
 async function expect(status,route,u,body){const r=await request(route,u,body),v=await r.json();assert.equal(r.status,status,route+': '+(v.error??r.status));return {r,v};}
 const ok=async(...a)=>(await expect(200,...a)).v;
 async function login(u){const {r,v}=await expect(200,'login',null,{login:u.login,password:u.password});u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=v.user;if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await login(u);}}
 try{
  await open({initialize:true,firstSetup:true,login:owner.login,password:owner.password,siteTimeZone:'UTC'});await serve();await login(owner);
  const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'QA-DEMO',name:'QA plant'},unit:{code:'QA-UNIT',name:'QA unit',kind:'\u0421\u043b\u0443\u0436\u0431\u0430',branch:'shared'},people:[{employee_code:'Q-A',display_name:'QA access',login:access.login,password:access.password,roles:['access_admin']},{employee_code:'Q-R',display_name:'QA reference',login:ref.login,password:ref.password,roles:['reference_admin']},{employee_code:'Q-H',display_name:'QA head',login:head.login,password:head.password,roles:['unit_head']}]};
  const preview=await ok('lc9/first-setup/preview',owner,plan),initial=await ok('lc9/first-setup/configure',owner,{plan,confirmation:preview.confirmation,confirmed:true});for(const u of [head,access,ref])await login(u);await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});
  const opts=await ok('center/role-options',head),choice=opts.choices.find(x=>x.profile==='LC81_TWI_UNIT_HEAD');assert(choice);
  const scope=dashboardScope(choice,opts.day),query=s=>'center/role-view?'+new URLSearchParams(s);
  assert.equal((await ok(query(scope),head)).day,opts.day);
  const future=new Date(Date.parse(opts.day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  await expect(400,query({...scope,to:future}),head);
  assert.throws(()=>dashboardScope(choice,'2026-02-31'));
  const grant=initial.roster.flatMap(x=>x.grants).find(g=>g.key==='unit_head');assert.equal(grant.grant_id,choice.grant_id);
  await assert.rejects(async()=>store.lc9OwnerWorkRevoke({grant_id:grant.grant_id,reason:'Synthetic QA cleanup',confirmed:true}),e=>e.status===403);
  await stop();await open({ownerMaintenance:true});const revoked=await store.lc9OwnerWorkRevoke({grant_id:grant.grant_id,reason:'Synthetic QA cleanup',confirmed:true});assert.equal(revoked.state,'revoked');await stop();await open();await serve();await login(head);
  assert.deepEqual(head.user.permissions,[]);assert.deepEqual((await ok('center/role-options',head)).choices,[]);await expect(403,query(scope),head);
  await stop();await open();const copied=await store.copyCheckpoint(backup);await stop();
  const bytes=await fs.readFile(path.join(backup,'secure.lc81'));assert.equal(createHash('sha256').update(bytes).digest('hex'),copied.sha256);
  const reopened=await openSecureQA({dataDir:backup,nativeOnly:true});try{const u=reopened.authenticate(head.login,head.password);assert(u);assert.deepEqual(u.permissions,[]);assert.deepEqual(reopened.roleDashboardOptions(u.id,u.credential_revision).choices,[]);}finally{await reopened.close();}
  console.log('LC95_RELEASE5B_ASOF_ROLE_AND_INITIAL_HEAD_REVOKE_COPY_OK');
 }finally{await stop();await fs.rm(root,{recursive:true,force:true});}
});
test('Readback checks exact cohorts, independently confirmed money and pending queue',()=>{
 const expected=[{person_id:'a',login:'demo.a',status:'overdue'},{person_id:'b',login:'demo.b',status:'no_fact'}],items=expected.map(x=>({...x})),statuses=['overdue','no_fact','no_assignment','fact'].map(key=>({key,count:items.filter(i=>i.status===key).length})),view={sections:[{id:'instructors',availability:'available',total:2,statuses}]};
 assert.equal(instructorReadback(view,{total:2,items},expected).total,2);assert.throws(()=>instructorReadback(view,{total:2,items:[items[0],items[0]]},expected));assert.throws(()=>instructorReadback(view,{total:2,items},[{...expected[0],status:'fact'},expected[1]]));
 const report={currencies:[{currency:'RUB',count:2,gross:14000000,recurring:0,investment:7500000,net:6500000}],draft_currencies:[{currency:'RUB',count:1,gross:7000000,recurring:0,investment:2500000,net:4500000}]},q={total:1,items:[{id:'x',effect_id:'r',net_minor:4500000}]};
 assert.equal(roiReadback(report,q,q,'r').confirmed_net_minor,6500000);assert.throws(()=>roiReadback({...report,currencies:[{...report.currencies[0],net:11000000}]},q,q,'r'));assert.throws(()=>roiReadback(report,q,{total:0,items:[]},'r'));
});


test('Shift contrast compares exact sources, scope, status, and contributions',()=>{
 const expected={'SHOP-A':{unit_id:'u',shift_id:'a',rows:[{key:'T1',id:'1',person_id:'p1',status:'fact'}]},'SHOP-B':{unit_id:'u',shift_id:'b',rows:[{key:'T2',id:'2',person_id:'p2',status:'overdue'}]},'SHOP-C':{unit_id:'u',shift_id:'c',rows:[{key:'T3',id:'3',person_id:'p3',status:'no_fact'}]}};
 const rows=Object.values(expected).flatMap(g=>g.rows.map(r=>({key:r.id,source:{type:'training',id:r.id},unit_id:g.unit_id,person_id:r.person_id,status:r.status})));
 const evidence={total:rows.length,items:rows};
 const view={sections:[{id:'shift_training',availability:'available',total:3,statuses:['overdue','no_fact','fact'].map(key=>({key,count:1}))}],activity:Object.values(expected).map(g=>({cohort:{kind:'shift',unit_id:g.unit_id,shift_id:g.shift_id},availability:'available',metrics:[['actual_instructions','fact'],['training_late','overdue']].map(([key,status])=>({key,value:g.rows.filter(x=>x.status===status).length,records:g.rows.filter(x=>x.status===status).length}))}))};
 assert.equal(shiftTrainingReadback(view,evidence,expected)['SHOP-A'].actual_instructions,1);
 for(const patch of [{status:'overdue'},{person_id:'other'},{unit_id:'other'},{source:{type:'training',id:'other'}}])assert.throws(()=>shiftTrainingReadback(view,{...evidence,items:[{...rows[0],...patch},...rows.slice(1)]},expected));
 const wrong=structuredClone(view);wrong.activity[0].metrics[0].value=0;assert.throws(()=>shiftTrainingReadback(wrong,evidence,expected));
 const restricted=structuredClone(view);restricted.activity[0].availability='restricted';assert.throws(()=>shiftTrainingReadback(restricted,evidence,expected));
 assert.throws(()=>shiftTrainingReadback(view,{total:3,items:[rows[0],rows[0],rows[2]]},expected));
});

// Fast synthetic contract: catches an obsolete factory-root expectation
// without waiting for the full year's replay.
test('Chief dashboard readback distinguishes service root from signing grant and combined roles',()=>{
 const unitId=key=>({ENG:'eng',SHOP:'shop',MECH:'mech',ENERGY:'energy',ELECTRO:'electro',WASTE:'waste'}[key]);
 const chief={unit:'ENG',roles:[{key:'chief_engineer',area:'SITE'}]};
 const combined={...chief,roles:[...chief.roles,{key:'line_manager',area:'SHOP'}]};
 const expected=['LC81_TWI_CHIEF_ENGINEER|eng'];
 assert.deepEqual(expectedDashboardChoiceKeys(chief,unitId,'site'),expected);
 assert.deepEqual(expectedDashboardChoiceKeys(combined,unitId,'site'),[...expected,'LC81_TWI_LINE_MANAGER|shop']);
 assert.deepEqual(expectedDashboardChoiceKeys({unit:'ENG',roles:[{key:'director',area:'SITE'},{key:'unit_head',area:'MECH'}]},unitId,'site'),['LC81_TWI_DIRECTOR|site','LC81_TWI_UNIT_HEAD|mech']);
 const choice={profile:'LC81_TWI_CHIEF_ENGINEER',unit_id:'eng',grant_id:'original-signing',units:['mech','energy','electro'].map(id=>({id}))};
 const verify=c=>chiefServiceReadback(c,'eng',['mech','energy','electro'],'original-signing');
 assert.deepEqual(verify(choice),{total:3,signingGrantPreserved:true});
 for(const patch of [{unit_id:'site'},{grant_id:'other'},{units:[...choice.units,{id:'shop'}]},{units:choice.units.slice(1)},{units:[...choice.units,{id:'waste'}]}])assert.throws(()=>verify({...choice,...patch}));
});
