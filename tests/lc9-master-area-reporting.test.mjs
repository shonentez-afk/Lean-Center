// Native clean-LC9: exact sibling production reporting, independent grants and reopen.
// Local isolated fresh storage only. No business SQL, secrets in logs or site deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const secret=()=>randomBytes(24).toString('base64url');

test('native master reporting: exact sibling production areas and independent grants',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-master-report-'));
 const dataDir=path.join(root,'data'),origin='https://qa.invalid';
 let store,server,base,day;
 const account=name=>({name,password:secret(),cookie:null,user:null});
 const owner=account('qa.setup'),access=account('qa.access'),ref=account('qa.references'),head=account('qa.initial-head');
 async function open(opts={}){store=await openSecureQA({dataDir,nativeOnly:true,...opts});}
 async function serve(){server=createSecureQAServer({store,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';}
 async function stop(){if(server){await new Promise(r=>{server.close(r);server.closeAllConnections?.()});server=null;}await store?.close();store=null;}
 async function req(route,u,body){return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});}
 async function expect(status,route,u,body){const r=await req(route,u,body);assert.equal(r.status,status,route+': '+r.status+(r.status!==status?' '+await r.text():''));return r.json();}
 const ok=(route,u,body)=>expect(200,route,u,body);
 async function login(u){const r=await req('login',null,{login:u.name,password:u.password});assert.equal(r.status,200,'login '+u.name);u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=(await r.json()).user;return u;}
 async function personal(u){await login(u);if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await login(u);}assert(!u.user.password_change_required);return u;}
 const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
 const personnel=(code,unit)=>ok('directory/change',head,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:code,display_name:'QA '+code,unit_id:unit,profession_id:null,position_id:null,shift_id:null},initial:{valid_from:day,mode:'day_5_2',workplace_ids:[],reason:'QA reporting'}});
 async function createLogin(p,name){const u=account(name);const a=await ok('lc9/admin-account',access,{command:'create',person_id:p.id,login:u.name,note:'Synthetic QA personal account',confirmed:true});u.password=a.issued_password;await personal(u);return u;}
 try{
  await open({initialize:true,firstSetup:true,login:owner.name,password:owner.password,siteTimeZone:'Asia/Novokuznetsk'});await serve();await login(owner);
  const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'QA-MASTER',name:'QA plant'},unit:{code:'QA-AREA',name:'QA initial area',kind:'Служба',branch:'shared'},people:[
   {employee_code:'Q-A',display_name:'QA access',login:access.name,password:access.password,roles:['access_admin']},
   {employee_code:'Q-R',display_name:'QA references',login:ref.name,password:ref.password,roles:['reference_admin']},
   {employee_code:'Q-H',display_name:'QA head',login:head.name,password:head.password,roles:['unit_head']}]};
  const preview=await ok('lc9/first-setup/preview',owner,plan);
  const initial=await ok('lc9/first-setup/configure',owner,{plan,confirmation:preview.confirmation,confirmed:true});
  for(const u of [access,ref,head])await personal(u);
  await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});
  await expect(401,'session',owner);
  day=initial.day;const until=new Date(Date.parse(day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10),note='QA synthetic reporting';
  async function unit(code,parent,kind,branch='production'){const u=await directory(ref,'org_unit',{code:'QA-'+code,name:'QA '+code,kind,parent_id:parent});await ok('admin/lc9-organisation',ref,{command:'classify_branch',unit_id:u.id,kind:branch,effective_from:day,expected_revision:0,note});return u;}
  const prod=await unit('PROD',initial.unit_id,'\u0421\u043b\u0443\u0436\u0431\u0430');
  const shop=await unit('SHOP',prod.id,'\u0426\u0435\u0445'),a=await unit('A',shop.id,'\u0423\u0447\u0430\u0441\u0442\u043e\u043a'),b=await unit('B',shop.id,'\u0423\u0447\u0430\u0441\u0442\u043e\u043a'),c=await unit('C',shop.id,'\u0423\u0447\u0430\u0441\u0442\u043e\u043a');
  const otherShop=await unit('OTHER',prod.id,'\u0426\u0435\u0445'),outside=await unit('OUT',otherShop.id,'\u0423\u0447\u0430\u0441\u0442\u043e\u043a'),commercial=await unit('COMM',initial.unit_id,'\u0423\u0447\u0430\u0441\u0442\u043e\u043a','commercial');
  const master=await personnel('Q-M',a.id),aWorker=await personnel('Q-WA',a.id),bWorker=await personnel('Q-WB',b.id),b2=await personnel('Q-WB2',b.id),cWorker=await personnel('Q-WC',c.id),outWorker=await personnel('Q-WOUT',outside.id),comWorker=await personnel('Q-WCOMM',commercial.id),shopPerson=await personnel('Q-SHOP',shop.id);
  const m=await createLogin(master,'qa.master'),sh=await createLogin(shopPerson,'qa.shop');
  const roles=(await ok('lc9/access-requests',head)).roles;
  async function grant(p,key,u){const role=roles.find(r=>r.code==='LC81_TWI_'+key);assert(role,key);const req=await ok('lc9/access-request',head,{person_id:p.id,employment_id:p.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope:{kind:'unit_tree',unit_id:u.id},valid_to:until,reason:note});const r=await ok('lc9/access-request/change',access,{id:req.id,expected_revision:req.rev,command:'approve',note});return {...r,policy_revision:role.policy_revision};}
  const primary=await grant(master,'LINE_MANAGER',a),shopGrant=await grant(shopPerson,'PRODUCTION_HEAD',shop);await login(m);await login(sh);
  const payload=(p,manager=master)=>({command:'assign_reporting',subject_employment_id:p.employment_id,manager_employment_id:manager.employment_id,kind:'direct',valid_from:day,valid_to:null,note});
  const link=(p,manager)=>ok('lc9/personnel-links',head,payload(p,manager));
  const pairs=async()=> (await ok('lc9/personnel-links',head)).production_report_pairs;
  const has=(ps,p,manager=master)=>ps.some(v=>v.subject_employment_id===p.employment_id&&v.manager_employment_id===manager.employment_id);
  assert(!has(await pairs(),bWorker));await expect(422,'lc9/personnel-links',head,payload(bWorker));
  const extra=await grant(master,'LINE_MANAGER',b);await login(m);
  const unrelated=await grant(master,'LINE_MANAGER',outside);await login(m); // a separate tree is not a sibling reporting area
  const found=await pairs();assert(has(found,bWorker));assert(has(found,b2));for(const p of [cWorker,outWorker,comWorker]){assert(!has(found,p));await expect(422,'lc9/personnel-links',head,payload(p));}
  await expect(403,'lc9/personnel-links',m,payload(bWorker));await expect(403,'lc9/personnel-links',access,payload(bWorker));
  await expect(422,'lc9/personnel-links',head,{...payload(bWorker),valid_from:until});
  const aLink=await link(aWorker),bLink=await link(bWorker),masterLink=await link(master,shopPerson);assert(aLink.id&&bLink.id&&masterLink.id);
  await expect(409,'lc9/personnel-links',head,payload(bWorker));
  const read=p=>'resources?action=person.read_directory&id='+p.id;
  await ok(read(aWorker),m);await ok(read(bWorker),m);await expect(404,read(cWorker),m);await expect(404,read(comWorker),m);
  const options=await ok('center/role-options',sh),choice=options.choices.find(x=>x.grant_id===shopGrant.grant_id);assert(choice);
  const view=await ok('center/role-view?'+new URLSearchParams({grant_id:choice.grant_id,unit_id:"",from:day.slice(0,7)+"-01",to:day}),sh);
  assert(view.choice.units.some(u=>u.id===a.id));assert(view.choice.units.some(u=>u.id===b.id));assert(!view.choice.units.some(u=>u.id===outside.id||u.id===commercial.id));
  await ok('lc9/admin-revoke',access,{grant_id:extra.grant_id,expected_policy_revision:extra.policy_revision,note,confirmed:true});await login(m);
  await ok(read(aWorker),m);await expect(404,read(bWorker),m);assert(!has(await pairs(),b2));await expect(422,'lc9/personnel-links',head,payload(b2));
  const after=await ok('center/role-view?'+new URLSearchParams({grant_id:choice.grant_id,unit_id:"",from:day.slice(0,7)+"-01",to:day}),sh);assert(after.choice.units.some(u=>u.id===a.id));assert(!after.choice.units.some(u=>u.id===b.id));
  await stop();await open();await serve();await login(head);await login(m);await ok(read(aWorker),m);await expect(404,read(bWorker),m);assert((await ok('lc9/personnel-links',head)).reporting.some(r=>r.id===bLink.id));assert(!has(await pairs(),b2));
  console.log('LC95_RELEASE5B_MASTER_EXACT_SIBLING_REPORTING_REVOKE_OK');
 }finally{await stop();await fs.rm(root,{recursive:true,force:true});}
});
