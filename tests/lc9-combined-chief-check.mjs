// This test-only helper modifies a second disposable copy, not the accepted
// annual fixture. It uses only native authenticated commands and the existing
// offline owner procedure. It never serves the owner-maintenance store over HTTP.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {openSecureQA} from '../server/lc81/store.mjs';

const sorted=xs=>[...xs].sort();
export async function checkCombinedChiefCopy({sourceDataDir,accounts,from,to,until,verifyBrowser=null}){
 const sourceFile=path.join(sourceDataDir,'secure.lc81'),originalBytes=await fs.readFile(sourceFile);
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'qa-lc9-combined-chief-')),dataDir=path.join(root,'data');
 let store=null;
 const auth=login=>{
  const fixture=accounts.find(a=>a.login===login);assert(fixture,login);
  const a=store.authenticate(fixture.login,fixture.password);assert(a,login);
  return {args:[a.id,a.credential_revision],person:a.person_id,user:a};
 };
 const note='Synthetic analytics acceptance: independent managerial area';
 try{
  await fs.cp(sourceDataDir,dataDir,{recursive:true,filter:f=>path.basename(f)!=='writer.lock'});
  store=await openSecureQA({dataDir,nativeOnly:true,ownerMaintenance:true});
  const chief=auth('demo.chief-engineer'),retired=auth('demo.bootstrap-head'),admin=auth('demo.access');
  // The final yearly checkpoint deliberately has no live bootstrap-head grant.
  // A 403 here is the required production behaviour, not a bug.
  assert.deepEqual(retired.user.permissions,[]);
  assert.throws(()=>store.lc9AccessRequests(...retired.args),e=>e.status===403);
  const original=store.roleDashboardOptions(...chief.args).choices.find(x=>x.profile==='LC81_TWI_CHIEF_ENGINEER');
  assert(original);
  const expected=sorted(original.units.map(x=>x.id));assert.equal(expected.length,3);
  assert.deepEqual(sorted(original.units.map(x=>x.name)),sorted(['Отдел главного механика','Отдел главного энергетика','Отдел главного электронщика']));
  const scope={grant_id:original.grant_id,unit_id:'',from,to};
  const before=store.roleDashboardView(...chief.args,scope,true);
  const base=store.roleDashboardOptions(...auth('demo.director').args).choices.find(x=>x.profile==='LC81_TWI_DIRECTOR').units.find(x=>x.name==='ДЕМО: организационный контур');
  assert(base,'Independent requester employment unit');
  // A new, limited appointment through the existing offline owner procedure,
  // never a resurrected revoked grant or a direct database update.
  const temporary=await store.lc9OwnerWorkAppointment({role_key:'unit_head',person_id:retired.person,scope_unit_id:base.id,valid_to:until,reason:note,confirmed:true});
  try{
   const requester=auth('demo.bootstrap-head');assert(requester.user.lc9_admin.request);
   const options=store.lc9AccessRequests(...requester.args),person=options.people.find(x=>x.id===chief.person),role=options.roles.find(x=>x.code==='LC81_TWI_LINE_MANAGER');
   assert(person&&role?.additional_unit_scope);
   const outside=person.area_choices.find(x=>!expected.includes(x.id)&&x.name==='Управление и общие службы');
   assert(outside,'Independent allowed shared branch');
   const requested=await store.lc9RequestAccess(...requester.args,{person_id:chief.person,employment_id:person.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope:{kind:'unit_tree',unit_id:outside.id},valid_to:person.valid_to&&person.valid_to<until?person.valid_to:until,reason:note});
   // Requester cannot approve the additional access themselves.
   await assert.rejects(store.lc9ChangeAccessRequest(...requester.args,{id:requested.id,expected_revision:requested.rev,command:'approve',note}),e=>e.status===403);
   const approved=await store.lc9ChangeAccessRequest(...admin.args,{id:requested.id,expected_revision:requested.rev,command:'approve',note});
   assert.equal(approved.state,'approved');
   // Remove only the new temporary requester appointment, and verify that
   // the independently approved chief/line-manager combination survives reopen.
   const revoked=await store.lc9OwnerWorkRevoke({grant_id:temporary.grant_id,reason:note,confirmed:true});assert.equal(revoked.state,'revoked');
   await store.close();store=null;store=await openSecureQA({dataDir,nativeOnly:true});
   const retiredAgain=auth('demo.bootstrap-head');assert.deepEqual(retiredAgain.user.permissions,[]);
   assert.throws(()=>store.lc9AccessRequests(...retiredAgain.args),e=>e.status===403);
   const current=auth('demo.chief-engineer'),choices=store.roleDashboardOptions(...current.args).choices;
   const exact=choices.find(x=>x.grant_id===original.grant_id),extra=choices.find(x=>x.grant_id===approved.grant_id);
   assert.deepEqual(sorted(exact.units.map(x=>x.id)),expected);assert.equal(exact.unit_id,original.unit_id);
   assert(extra?.units.some(u=>u.id===outside.id));assert(!extra.units.some(u=>expected.includes(u.id)));
   const assigned=current.user.lc9_navigation.dashboard_assignments['center.read'];
   assert.equal(assigned.grant_id,original.grant_id,'The chief remains the default cabinet');
   const defaultScope=store.centerOptions(...current.args,'analytics.read').profile_scope;
   assert.equal(defaultScope.grant_id,original.grant_id);
   assert.deepEqual(sorted(defaultScope.unit_ids),expected);
   assert.deepEqual(store.roleDashboardView(...current.args,scope,true),before,'Chief projection must not union the independent grant');
   assert.throws(()=>store.roleDashboardView(...current.args,{...scope,unit_id:outside.id},true),e=>e.status===403);
   assert.throws(()=>store.roleDashboardEvidence(...current.args,scope,'sop','','',0,outside.id,true),e=>e.status===403);
   const extraView=store.roleDashboardView(...current.args,{...scope,grant_id:extra.grant_id,unit_id:outside.id},true);
   assert.equal(extraView.choice.grant_id,approved.grant_id);assert.deepEqual(extraView.period_analytics.scope.unit_ids,[outside.id]);
   assert.throws(()=>store.roleDashboardView(...current.args,{...scope,grant_id:extra.grant_id,unit_id:expected[0]},true),e=>e.status===403);
   let browserChecks=null;
   if(verifyBrowser){
    // Use the existing presentation-only administrative assignment mechanism.
    // The test changes no policy or grant to select the second live role.
    const originalSettings=current.user.lc9_navigation.dashboard_settings;
    const permissions=sorted(current.user.permissions),signing=current.user.permissions.includes('sop.approval.engineering');
    const assign=(grantId,revision)=>store.lc9AssignDashboard(...admin.args,{person_id:chief.person,route:'center.read',grant_id:grantId,expected_revision:revision,note,confirmed:true});
    const packet={person_id:chief.person,route:'center.read',grant_id:extra.grant_id,expected_revision:originalSettings.rev,note,confirmed:true};
    await assert.rejects(store.lc9AssignDashboard(...current.args,packet),e=>e.status===403);
    const chiefCredentials=accounts.find(a=>a.login==='demo.chief-engineer');
    const report=[];
    const visit=(choice,forbidden,phase)=>verifyBrowser({store,root,credentials:chiefCredentials,choice,forbidden,phase,from,to});
    report.push(...await visit(exact,outside.id,'chief-default'));
    const selected=await assign(extra.grant_id,originalSettings.rev);
    try{
     const u=auth('demo.chief-engineer').user;
     assert.deepEqual(sorted(u.permissions),permissions);
     assert.equal(u.permissions.includes('sop.approval.engineering'),signing);
     assert.equal(u.lc9_navigation.dashboard_assignments['center.read'].grant_id,extra.grant_id);
     report.push(...await visit(extra,expected[0],'independent-area'));
    }finally{
     await assign(originalSettings.grants['center.read']??null,selected.rev);
    }
    const restored=auth('demo.chief-engineer');
    assert.equal(restored.user.lc9_navigation.dashboard_assignments['center.read'].grant_id,original.grant_id);
    assert.deepEqual(sorted(restored.user.permissions),permissions);
    assert.deepEqual(store.roleDashboardView(...restored.args,scope,true),before);
    report.push(...await visit(exact,outside.id,'chief-restored'));
    browserChecks=report;
   }
   return {chiefDepartments:exact.units.map(u=>u.name),independentArea:outside.name,chiefUnchanged:true,chiefDefault:true,explicitAreaAvailable:true,crossGrantFilterDenied:true,retiredRequesterDenied:true,temporaryRequesterRevoked:true,independentApproval:true,sourceUnchanged:true,...(browserChecks?{browserChecks}: {})};
  }finally{
   // On failure the entire second copy is discarded. Never change the source.
  }
 }finally{
  await store?.close();
  try{assert((await fs.readFile(sourceFile)).equals(originalBytes),'Original annual checkpoint must not change')}
  finally{await fs.rm(root,{recursive:true,force:true})}
 }
}
