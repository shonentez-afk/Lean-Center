import assert from 'node:assert/strict';
const reject=status=>e=>e?.status===status;
export async function accessFixture(x){
 const s=x.store,admin=x.admin.id,{members:m}=x.orgPilot,site=s.adminData(admin,1).site;
 await s.installRolePresets(admin,{confirmed:true},1);
 const presets=s.adminData(admin,1).rolePresets;
 const refRole=presets.find(p=>p.key==='reference_admin').role_id,accessRole=presets.find(p=>p.key==='access_admin').role_id;
 const role=async(code,permissions)=>{
  const r=await s.createReference(admin,'business_role',{code,name:code},1);
  await s.setPolicy(admin,{role_id:r.id,revision:0,permissions},1);return r.id;
 };
 const requesterRole=await role('LC9-REQUEST',['lc9.access.request','person.read_directory','employment.read','employment.detail','org.read']);
 const personalRole=await role('LC9-PERSONAL-READ',['person.read_basic','person.read_card','training.read','training.detail']);
 const directoryRole=await role('LC9-DIRECTORY-READ',['org.read','person.read_directory']);
 const privilegedRole=await role('LC9-FINANCE-DENY',['roi.read','roi.detail']);
 const reference=await s.createAccount(admin,{person_id:m.b.person,login:'lc9-reference',password:x.password,generate:false},1);
 const access=await s.createAccount(admin,{person_id:m.c.person,login:'lc9-access',password:x.password,generate:false},1);
 const bind=(a,role_id,unit_id)=>s.assignAccess(admin,{account_id:a.id,role_id,scope:{kind:'unit_tree',unit_id},valid_to:null},1);
 await assert.rejects(bind(reference,refRole,x.unit),reject(422));
 await assert.rejects(s.assignAccess(admin,{account_id:access.id,role_id:accessRole,scope:{kind:'self'},valid_to:null},1),reject(422));
 const refGrant=await bind(reference,refRole,site),accessGrant=await bind(access,accessRole,site);
 const requester=x.users.leader,outside=x.users.outsideLeader;
 const requestGrant=await bind(requester,requesterRole,x.unit);
 await bind(outside,requesterRole,x.unitB);
 return {admin,site,m,refRole,accessRole,requesterRole,personalRole,directoryRole,privilegedRole,reference,access,requester,outside,refGrant,accessGrant,requestGrant};
}
