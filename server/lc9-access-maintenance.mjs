// Owner-only local operation. Never routed through the web portal.
import path from 'node:path';
import {openSecureQA} from './lc81/store.mjs';
let store;
try{
 const [mode,dataDir,id,...rest]=process.argv.slice(2);
 if(process.env.LC81_QA!=='1'||process.env.LC9_OWNER_MAINTENANCE!=='1'||!['appoint','recover','revoke'].includes(mode)||!dataDir||!path.isAbsolute(dataDir)||!id||rest.length)throw Error('Explicit offline owner authorization required');
 const reason=process.env.LC9_OWNER_REASON;
 store=await openSecureQA({dataDir,ownerMaintenance:true});
 const result=mode==='revoke'?await store.lc9OwnerAccessRevoke({grant_id:id,reason,confirmed:true}):await store.lc9OwnerAccessAppointment({mode,person_id:id,login:process.env.LC9_SUCCESSOR_LOGIN||null,password:process.env.LC9_SUCCESSOR_PASSWORD||null,reason,confirmed:true});
 console.log(JSON.stringify(result));
}catch{console.error('LC9 owner maintenance refused: verify stopped storage, explicit authorization, successor and independent login. No secrets logged.');process.exitCode=1}
finally{await store?.close()}
