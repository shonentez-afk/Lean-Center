import assert from 'node:assert/strict';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {accessFixture} from './lc9-access-fixture.mjs';
import {ROLE_PRESETS} from '../server/lc81/role-presets.mjs';
export const plus=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export async function setupShiftAccess({workspace=false,matrixOnly=false}={}){
 const x=await setupApproval({lc9Org:true,workplaceQr:!matrixOnly,lc9ShiftWork:workspace});const s=x.store;
 try{
  const c=await accessFixture(x),m=c.m,day=x.day,until=plus(day,30),shift=x.orgPilot.shiftA,foreignShift=x.orgPilot.shiftB;
  const presets=s.adminData(c.admin,1).rolePresets;
  const head=ROLE_PRESETS.find(p=>p.key==='unit_head'),role=presets.find(p=>p.key==='shift_head'&&p.status==='ready');
  assert(head&&role,JSON.stringify(presets.filter(p=>['unit_head','shift_head'].includes(p.key)).map(p=>({key:p.key,status:p.status,code:p.code}))));assert.equal(role.scope,'shift');
  // Imported approval fixture already has UNIT_HEAD with its own policy.
  // Test an explicit new assignment; never silently republish that role.
  const scoped=await s.createReference(c.admin,'business_role',{code:'LC9-SHIFT-TEST-UNIT-HEAD',name:'Учебный руководитель сменного контура'},1);
  await s.setPolicy(c.admin,{role_id:scoped.id,revision:0,permissions:head.permissions},1);
  await s.assignAccess(c.admin,{account_id:c.requester.id,role_id:scoped.id,scope:{kind:'unit_tree',unit_id:x.unit},valid_to:null},1);
  const localShift=await s.changeDirectory(c.reference.id,1,{type:'work_shift',operation:'create',id:null,expected_revision:0,fields:{code:'LC9-SECOND',name:'Смена №2'}});
  for(const [shift_id,unit_id,local_code] of [[shift,x.unit,'01'],[foreignShift,x.unitB,'01'],[localShift.id,x.unit,'02']]){
   await s.lc9ChangeOrgLinks(c.reference.id,1,{command:'bind_shift',shift_id,unit_id,local_code,valid_from:'2020-01-01',valid_to:null,note:'Учебная принадлежность смены'});
  }
  for(const [employment_id,mode] of [[m.a.employment,'shift'],[m.d.employment,'day_5_2'],...(workspace?[[m.ws.employment,'shift'],[m.ws2.employment,'shift']]:[])])await s.lc9ChangePersonnelLinks(c.requester.id,1,{command:'confirm_regime',employment_id,mode,note:'Подтверждённый режим'});
  const create=(employee_code,display_name,shift_id)=>s.changeDirectory(c.requester.id,1,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code,display_name,unit_id:x.unit,profession_id:null,position_id:null,shift_id},initial:{valid_from:'2020-01-02',mode:'shift',workplace_ids:[],reason:'Учебный работник смены'}});
  const same=await create('LC9-SAME-SHIFT','Работник своей смены LC9',shift),other=await create('LC9-OTHER-SHIFT','Работник другой смены LC9',localShift.id);
  const scope={kind:'shift',unit_id:x.unit,shift_id:shift};
  const request=(person,employment_id,valid_to=until,over={})=>s.lc9RequestAccess(c.requester.id,1,{person_id:person,employment_id,role_id:role.role_id,expected_policy_revision:role.revision,scope,valid_to,reason:'Проверенное основание смены',...over});
  const createLogin=(r,login)=>s.lc9ChangeAccessRequest(c.access.id,1,{id:r.id,expected_revision:r.rev,command:'create_account',login,note:'Отдельный вход'});
  const approve=(r,rev=r.rev)=>s.lc9ChangeAccessRequest(c.access.id,1,{id:r.id,expected_revision:rev,command:'approve',note:'Независимое подтверждение сменной роли'});
  const replacement=()=>s.lc9ChangePersonnelLinks(c.requester.id,1,{command:'assign_reporting',subject_employment_id:m.a.employment,manager_employment_id:m.d.employment,kind:'substitute',valid_from:day,valid_to:plus(day,5),note:'Плановое замещение начальника смены'});
  return {x,s,c,m,day,until,shift,foreignShift,localShift:localShift.id,same,other,scope,request,createLogin,approve,replacement,role};
 }catch(e){await x.cleanup();throw e}
}
