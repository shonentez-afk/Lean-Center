import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes,randomUUID} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {checkCombinedChiefCopy} from './lc9-combined-chief-check.mjs';

test('Retired initial head cannot request access; isolated owner appointment and independent chief combined role',async()=>{
 const day='2026-12-02',note='Synthetic analytics acceptance: independent managerial area';
 mock.timers.enable({apis:['Date'],now:Date.parse(day+'T05:00:00Z')});
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-combined-small-')),dataDir=path.join(root,'data');
 let store;
 const secret=()=>randomBytes(24).toString('base64url');
 const users=['demo.setup-operator','demo.access','demo.references','demo.bootstrap-head','demo.chief-engineer','demo.director'];
 const passwords=new Map(users.map(u=>[u,secret()]));
 const auth=login=>{const a=store.authenticate(login,passwords.get(login));assert(a,login);return {args:[a.id,a.credential_revision],person:a.person_id,user:a}};
 async function personal(login){
  const a=auth(login);
  if(a.user.password_change_required){const next=secret();await store.changePassword(...a.args,{current_password:passwords.get(login),new_password:next});passwords.set(login,next)}
  await store.lc9ConfirmLogin(...auth(login).args);return auth(login);
 }
 try{
  store=await openSecureQA({dataDir,initialize:true,firstSetup:true,ownerMaintenance:true,nativeOnly:true,login:users[0],password:passwords.get(users[0]),siteTimeZone:'Asia/Novokuznetsk'});
  const owner=auth(users[0]);
  const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'LC9-DEMO',name:'DEMO: LC9 synthetic plant'},unit:{code:'DEMO-BASE',name:'ДЕМО: организационный контур',kind:'Группа',branch:'shared'},people:[['demo.access','access_admin'],['demo.references','reference_admin'],['demo.bootstrap-head','unit_head']].map(([login,role],i)=>({employee_code:'P'+i,display_name:'Учебный сотрудник '+i,login,password:passwords.get(login),roles:[role]}))};
  const preview=store.lc9FirstSetupPreview(...owner.args,plan);
  const result=await store.lc9FirstSetupConfigure(...owner.args,{plan,confirmation:preview.confirmation,confirmed:true});
  for(const u of users.slice(1,4))await personal(u);
  await store.lc9FirstSetupFinish(...owner.args,{expected_revision:2,confirmed:true});
  const ref=auth('demo.references'),admin=auth('demo.access'),requester=auth('demo.bootstrap-head');
  const create=(a,type,fields,initial)=>store.changeDirectory(...a.args,{type,operation:'create',id:null,expected_revision:0,fields,...(initial?{initial}:{})});
  const units={BASE:result.unit_id};
  for(const [key,parent,name] of [['ENG','BASE','Служба главного инженера'],['MECH','ENG','Отдел главного механика'],['ENERGY','ENG','Отдел главного энергетика'],['ELECTRO','ENG','Отдел главного электронщика'],['MGT','BASE','Управление и общие службы']]){
   const u=await create(ref,'org_unit',{code:'DEMO-'+key,name,kind:'Группа',parent_id:units[parent]});units[key]=u.id;
   await store.lc9ChangeOrgLinks(...ref.args,{command:'classify_branch',unit_id:u.id,kind:'shared',effective_from:day,expected_revision:0,note});
  }
  for(const [login,unit,role] of [['demo.chief-engineer','ENG','chief_engineer'],['demo.director','BASE','director']]){
   const p=await create(requester,'person',{employee_code:role,display_name:'Учебный '+role,unit_id:units[unit],profession_id:null,position_id:null,shift_id:null},{valid_from:day,mode:'day_5_2',workplace_ids:[],reason:note});
   const a=await store.lc9ConsoleAccount(...admin.args,{command:'create',person_id:p.id,login,note,confirmed:true});passwords.set(login,a.issued_password);await personal(login);
   await store.lc9OwnerWorkAppointment({role_key:role,person_id:p.id,scope_unit_id:result.site,valid_to:'2027-12-31',reason:note,confirmed:true});
  }
  const old=result.roster.flatMap(r=>r.grants).find(g=>g.key==='unit_head');
  await store.lc9OwnerWorkRevoke({grant_id:old.grant_id,reason:note,confirmed:true});
  await store.close();store=null;
  const verifyBrowser=process.env.LC9_COMBINED_BROWSER==='1'?(await import('./lc9-combined-chief-browser.mjs')).combinedChiefBrowser():null;
  const report=await checkCombinedChiefCopy({sourceDataDir:dataDir,accounts:users.map(login=>({login,password:passwords.get(login)})),from:'2026-09-01',to:'2026-11-30',until:'2026-12-31',verifyBrowser});
  if(verifyBrowser)assert.equal(report.browserChecks.length,6);
  assert.equal(report.chiefDepartments.length,3);assert.equal(report.independentArea,'Управление и общие службы');assert(report.sourceUnchanged&&report.chiefDefault&&report.independentApproval);
  console.log('LC9_COMBINED_CHIEF_MINIATURE_OK');
 }finally{await store?.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true})}
});
