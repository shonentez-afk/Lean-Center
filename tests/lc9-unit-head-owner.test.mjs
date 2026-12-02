// Real clean-LC9 first setup, accounts, scoped owner appointment and succession.
// Local isolated fresh storage only. No business SQL, secrets in logs or site deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,randomUUID} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {ROLE_PRESETS} from '../server/lc81/role-presets.mjs';
const secret=()=>randomBytes(24).toString('base64url');
const refusal=status=>e=>e?.status===status;
const profile=ROLE_PRESETS.find(p=>p.key==='unit_head');

test('clean LC9: isolated UNIT_HEAD owner appointment and atomic succession',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-head-'));
 const dataDir=path.join(root,'data'),origin='https://qa.invalid';
 let store,server,base;
 const account=name=>({name,password:secret(),cookie:null,user:null});
 const owner=account('qa.setup'),access=account('qa.access'),ref=account('qa.references'),head=account('qa.initial-head');
 async function open(opts={}){store=await openSecureQA({dataDir,nativeOnly:true,...opts});}
 async function serve(){server=createSecureQAServer({store,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';}
 async function stop(){if(server){await new Promise(r=>{server.close(r);server.closeAllConnections?.()});server=null;}await store?.close();store=null;}
 async function req(route,u,body){return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});}
 async function expect(status,route,u,body){const r=await req(route,u,body);assert.equal(r.status,status,route+': '+r.status);return r.json();}
 const ok=(route,u,body)=>expect(200,route,u,body);
 async function login(u){const r=await req('login',null,{login:u.name,password:u.password});assert.equal(r.status,200,'login '+u.name);u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=(await r.json()).user;return u;}
 async function personal(u){await login(u);if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await login(u);}assert(!u.user.password_change_required);return u;}
 const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
 const personnel=(code,unit)=>directory(head,'person',{employee_code:code,display_name:'QA '+code,unit_id:unit,profession_id:null,position_id:null,shift_id:null});
 async function createLogin(p,name){const u=account(name);const a=await ok('lc9/admin-account',access,{command:'create',person_id:p.id,login:u.name,note:'Synthetic QA personal account',confirmed:true});u.password=a.issued_password;await personal(u);return u;}
 try{
  await open({initialize:true,firstSetup:true,login:owner.name,password:owner.password,siteTimeZone:'Asia/Novokuznetsk'});await serve();await login(owner);
  const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'QA-HEAD',name:'QA plant'},unit:{code:'QA-AREA',name:'QA initial area',kind:'Служба',branch:'shared'},people:[
   {employee_code:'Q-A',display_name:'QA access',login:access.name,password:access.password,roles:['access_admin']},
   {employee_code:'Q-R',display_name:'QA references',login:ref.name,password:ref.password,roles:['reference_admin']},
   {employee_code:'Q-H',display_name:'QA head',login:head.name,password:head.password,roles:['unit_head']}]};
  const preview=await ok('lc9/first-setup/preview',owner,plan);
  const initial=await ok('lc9/first-setup/configure',owner,{plan,confirmation:preview.confirmation,confirmed:true});
  for(const u of [access,ref,head])await personal(u);
  await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});
  await expect(401,'session',owner);
  const a=await directory(ref,'org_unit',{code:'QA-A',name:'QA A',kind:'Участок',parent_id:initial.unit_id});
  const b=await directory(ref,'org_unit',{code:'QA-B',name:'QA B',kind:'Участок',parent_id:initial.unit_id});
  const pa=await personnel('Q-HA',a.id),pb=await personnel('Q-HB',b.id),pc=await personnel('Q-HC',a.id),pd=await personnel('Q-HD',initial.unit_id);
  const wa=await personnel('Q-WA',a.id),wb=await personnel('Q-WB',b.id),pe=await personnel('Q-HE',a.id);
  const pending=await ok('lc9/admin-account',access,{command:'create',person_id:pe.id,login:'qa.pending-head',note:'Synthetic QA pending password',confirmed:true});assert(pending.issued_password);
  const ha=await createLogin(pa,'qa.head-a'),hb=await createLogin(pb,'qa.head-b'),hc=await createLogin(pc,'qa.head-c'),hd=await createLogin(pd,'qa.head-d');
  const initialGrant=initial.roster.flatMap(r=>r.grants).find(g=>g.key==='unit_head');assert(initialGrant);
  const opts=await ok('lc9/access-requests',head);assert(!opts.roles.some(r=>r.code===profile.code));
  const payload=(p,unit)=>({role_key:'unit_head',person_id:p.id,scope_unit_id:unit,valid_to:null,reason:'Synthetic QA exact head appointment',confirmed:true});
  await expect(403,'admin/access',access,{account_id:ha.user.id,role_id:initialGrant.role_id,scope:{kind:'unit_tree',unit_id:a.id},valid_to:null});
  await assert.rejects(async()=>store.lc9OwnerWorkAppointment(payload(pa,a.id)),refusal(403));
  await stop();await open({ownerMaintenance:true});
  await assert.rejects(store.lc9OwnerWorkAppointment(payload(pe,a.id)),refusal(422));
  await assert.rejects(store.lc9OwnerWorkAppointment(payload(pa,b.id)),refusal(422));
  await assert.rejects(store.lc9OwnerWorkAppointment(payload(pa,initial.site)),refusal(422));
  const accessPerson=initial.roster.find(r=>r.grants.some(g=>g.key==='access_admin'));
  await assert.rejects(store.lc9OwnerWorkAppointment(payload({id:accessPerson.person_id},initial.unit_id)),refusal(403));
  const ga=await store.lc9OwnerWorkAppointment(payload(pa,a.id));
  const gb=await store.lc9OwnerWorkAppointment(payload(pb,b.id));
  await assert.rejects(store.lc9OwnerWorkAppointment(payload(pc,a.id)),refusal(409));
  await assert.rejects(store.lc9OwnerWorkAppointment(payload(pa,a.id)),refusal(409));
  await stop();await open();await serve();
  for(const u of [access,ha,hb,hc,hd])await login(u);
  for(const u of [ha,hb])assert.deepEqual([...u.user.permissions].sort(),[...profile.permissions].sort());
  for(const u of [hc,hd])assert.deepEqual(u.user.permissions,[]);
  const view=p=>'resources?action=person.read_directory&id='+p.id;
  await ok(view(wa),ha);await expect(404,view(wb),ha);
  await ok(view(wb),hb);await expect(404,view(wa),hb);
  await expect(403,'lc9/admin-console',ha);await expect(403,'lc9/admin-console',hb);
  await expect(403,'lc9/admin-revoke',access,{grant_id:ga.grant_id,expected_policy_revision:ga.policy_revision,note:'QA forbidden administrator revoke',confirmed:true});
  await expect(403,'lc9/admin-account',access,{command:'reset_password',account_id:ha.user.id,expected_revision:ha.user.credential_revision,note:'QA forbidden administrator reset',confirmed:true});
  const replace=(old,p,revision=old.policy_revision)=>({grant_id:old.grant_id,expected_policy_revision:revision,person_id:p.id,valid_to:null,reason:'Synthetic QA atomic succession',confirmed:true});
  await stop();await open({ownerMaintenance:true});
  await assert.rejects(store.lc9OwnerWorkReplace(replace(ga,pc,ga.policy_revision+1)),refusal(409));
  await assert.rejects(store.lc9OwnerWorkReplace(replace(ga,pb)),refusal(422));
  await stop();await open();await serve();await login(ha);await ok(view(wa),ha);
  await stop();await open({ownerMaintenance:true});
  const gc=await store.lc9OwnerWorkReplace(replace(ga,pc));
  const gd=await store.lc9OwnerWorkReplace(replace(initialGrant,pd));
  assert.equal(gc.old_grant_id,ga.grant_id);assert.equal(gd.old_grant_id,initialGrant.grant_id);
  assert.equal(gc.unit_id,a.id);assert.equal(gd.unit_id,initial.unit_id);
  await assert.rejects(store.lc9OwnerWorkReplace(replace(ga,pc)),refusal(404));
  await stop();await open();await serve();
  for(const u of [access,ha,hb,hc,hd,head])await login(u);
  for(const u of [hc,hb,hd])assert.deepEqual([...u.user.permissions].sort(),[...profile.permissions].sort());
  for(const u of [ha,head])assert.deepEqual(u.user.permissions,[]);
  await expect(404,view(wa),ha);await expect(404,view(wb),head);
  await ok(view(wa),hc);await expect(404,view(wb),hc);
  await ok(view(wb),hb);await expect(404,view(wa),hb);
  await ok(view(wa),hd);await ok(view(wb),hd);
  await expect(403,'lc9/admin-console',hc);
  assert((await ok('lc9/access-requests',hc)).people.some(p=>p.id===wa.id));
  await expect(403,'lc9/access-requests',ha);
  const journal=await ok('lc9/admin-console',access);
  for(const g of [ga,initialGrant])assert.equal(journal.grants.find(x=>x.id===g.grant_id)?.status,'revoked');
  for(const g of [gb,gc,gd])assert.equal(journal.grants.find(x=>x.id===g.grant_id)?.status,'effective');
  console.log('LC95_RELEASE5B_UNIT_HEAD_OWNER_SCOPED_ATOMIC_SUCCESSION_OK');
 }finally{await stop();await fs.rm(root,{recursive:true,force:true});}
});
