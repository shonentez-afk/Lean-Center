import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {frvText,composeSop} from '../tools/lc9-demo-timeline.mjs';
const secret=()=>randomBytes(24).toString('base64url'),origin='https://qa.invalid',note='DEMO only - synthetic evidence';
test('Native editor: edit a measured draft without changing a linked historical FRV snapshot',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-frv-demo-'));let store,server,base;
 const user=login=>({login,password:secret()});const setup=user('qa.setup'),head=user('qa.head'),access=user('qa.access'),ref=user('qa.ref'),trainer=user('qa.trainer');
 const req=(route,u,body)=>fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});
 async function expect(status,route,u,body){const r=await req(route,u,body),v=await r.json();assert.equal(r.status,status,route+': '+(v.error??r.status));return {r,v};}
 const ok=async(...a)=>(await expect(200,...a)).v;
 async function login(u){const {r,v}=await expect(200,'login',null,{login:u.login,password:u.password});u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=v.user;if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await login(u);}}
 const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
 try{
  store=await openSecureQA({dataDir:path.join(root,'data'),initialize:true,firstSetup:true,login:setup.login,password:setup.password,siteTimeZone:'UTC',nativeOnly:true});server=createSecureQAServer({store,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
  await login(setup);const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'FRV-QA',name:'QA plant'},unit:{code:'FRV-UNIT',name:'QA unit',kind:'\u0421\u043b\u0443\u0436\u0431\u0430',branch:'shared'},people:[{employee_code:'Q-A',display_name:'QA access',login:access.login,password:access.password,roles:['access_admin']},{employee_code:'Q-R',display_name:'QA reference',login:ref.login,password:ref.password,roles:['reference_admin']},{employee_code:'Q-H',display_name:'QA head',login:head.login,password:head.password,roles:['unit_head']}]};
  const preview=await ok('lc9/first-setup/preview',setup,plan),initial=await ok('lc9/first-setup/configure',setup,{plan,confirmation:preview.confirmation,confirmed:true});for(const u of [head,access,ref])await login(u);await ok('lc9/first-setup/finish',setup,{expected_revision:2,confirmed:true});
  const p=await ok('directory/change',head,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'Q-T',display_name:'QA trainer',unit_id:initial.unit_id,profession_id:null,position_id:null,shift_id:null},initial:{valid_from:initial.day,mode:'day_5_2',workplace_ids:[],reason:note}});
  const role=(await ok('lc9/access-requests',head)).roles.find(r=>r.code==='LC81_TWI_INTERNAL_TRAINER'),until=new Date(Date.parse(initial.day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10),r=await ok('lc9/access-request',head,{person_id:p.id,employment_id:p.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope:{kind:'unit_tree',unit_id:initial.unit_id},valid_to:until,reason:note});
  const a=await ok('lc9/access-request/change',access,{id:r.id,expected_revision:r.rev,command:'create_account',login:trainer.login,note});trainer.password=a.issued_password;await ok('lc9/access-request/change',access,{id:r.id,expected_revision:a.rev,command:'approve',note});await login(trainer);
  const work=await directory(head,'workplace',{unit_id:initial.unit_id,code:'Q-W',name:'QA place'}),op=await directory(trainer,'operation',{unit_id:initial.unit_id,workplace_id:work.id,equipment_id:null,code:'Q-O',name:'QA operation',criticality:'normal'});
  const context=(kind,command='create',id=null,revision_id=null,origin_id=null,origin_revision=null)=>({kind,command,id,revision_id,operation_id:op.id,origin_id,origin_revision});
  const save=async(ctx,text,title,code,observed_at)=>{const o=await ok('library/open',trainer,ctx);return ok('library/save',trainer,{request_id:randomUUID(),context:ctx,expected_revision:o.expected_revision,title,code,observed_at,text});};
  const fixture={key:'FRV-001',operation:'OP-1'},doc={key:'SOP-001',code:'QA-SOP'},operation={name:'QA operation',place:'QA place'};
  const f=await save(context('frv'),frvText(fixture,note,90),'QA FRV',null,initial.day);
  const ctx=context('sop','create',null,null,f.id,f.rev),opened=await ok('library/open',trainer,ctx),text=composeSop(doc,{rev:1},operation,note,opened.text,true);
  const sop=await save(ctx,text,'QA SOP',doc.code,null);
  const originRoute='library/origin?id='+sop.revision_id,summaryRoute='library/detail?action=frv.read_summary&id='+f.id;
  const before=await ok(originRoute,trainer);assert.equal(before.current,true);assert.equal(before.summary.after,90);
  const edited=await save(context('frv','save',f.id),frvText(fixture,note,60),'QA FRV',null,initial.day);assert.notEqual(edited.source_sha256,f.source_sha256);
  const summary=(await ok(summaryRoute,trainer)).data;assert.equal(summary.after,60);assert.equal(summary.delta,60);
  const historical=await ok(originRoute,trainer);assert.equal(historical.current,false);assert.equal(historical.summary.after,90);assert.equal(historical.summary.delta,30);
  await expect(409,'library/open',trainer,context('sop','create',null,null,f.id,f.rev));
  const final=await ok('library/finalize',trainer,{id:f.id,expected_revision:edited.rev,note});assert.equal(final.state,'final');await expect(409,'library/open',trainer,context('frv','save',f.id));
  console.log('LC95_RELEASE5B_FRV_CURRENT_AND_HISTORICAL_ORIGIN_OK');
 }finally{if(server)await new Promise(r=>{server.close(r);server.closeAllConnections?.()});await store?.close();await fs.rm(root,{recursive:true,force:true});}
});
