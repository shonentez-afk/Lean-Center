// Owner-only local operation. Never routed through the web portal.
import path from 'node:path';
import {verifyInstalledNativePackage,checkNativeDataPath} from './lc9-package-verify.mjs';
let store;
try{
 const [mode,dataDir,id,...rest]=process.argv.slice(2);
 if(process.env.LC81_QA!=='1'||process.env.LC9_OWNER_MAINTENANCE!=='1'||!['appoint','recover','revoke','work-appoint','work-revoke','work-replace'].includes(mode)||!dataDir||!path.isAbsolute(dataDir)||!id||(['work-appoint','work-replace'].includes(mode)?rest.length!==2:rest.length!==0))throw Error('Explicit offline owner authorization required');
 if(verifyInstalledNativePackage())checkNativeDataPath(dataDir);
 const {openSecureQA}=await import('./lc81/store.mjs');
 const reason=process.env.LC9_OWNER_REASON;
 store=await openSecureQA({dataDir,ownerMaintenance:true,nativeOnly:true});
 const result=mode==='work-replace'?await store.lc9OwnerWorkReplace({grant_id:id,person_id:rest[0],expected_policy_revision:Number(rest[1]),valid_to:process.env.LC9_OWNER_VALID_TO==='unlimited'?null:process.env.LC9_OWNER_VALID_TO,reason,confirmed:true}):mode==='work-appoint'?await store.lc9OwnerWorkAppointment({person_id:id,role_key:rest[0],scope_unit_id:rest[1],valid_to:process.env.LC9_OWNER_VALID_TO==='unlimited'?null:process.env.LC9_OWNER_VALID_TO,reason,confirmed:true}):
 mode==='work-revoke'?await store.lc9OwnerWorkRevoke({grant_id:id,reason,confirmed:true}):
 mode==='revoke'?await store.lc9OwnerAccessRevoke({grant_id:id,reason,confirmed:true}):await store.lc9OwnerAccessAppointment({mode,person_id:id,login:process.env.LC9_SUCCESSOR_LOGIN||null,password:process.env.LC9_SUCCESSOR_PASSWORD||null,reason,confirmed:true});
 console.log(JSON.stringify(result));
}catch{console.error('LC9 owner maintenance refused: verify stopped storage, explicit authorization, successor and independent login. No secrets logged.');process.exitCode=1}
finally{await store?.close()}
