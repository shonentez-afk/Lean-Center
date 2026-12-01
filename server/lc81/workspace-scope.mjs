import {rows} from '../../src/core/primitives.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {programResource,personWorkResource} from './read-policy.mjs';
export const siteWorkspace=(db,a,k)=>{const r=programResource(db);return !!r&&a.scope(k,r.units[0],r)};
// The native personal workspace belongs only to its authenticated actor.
// An assigned instructor can open this shell; every listed record must
// independently pass its existing read/detail/scope and owner checks.
// Do not change the authorization of the generic person resource or
// give an assigned grant unit-wide access.
export const personalPlanWorkspace=(db,a)=>{
 const id=a.personId,r=id&&personWorkResource(db,[id],a.day);
 return !!r&&a.scope('plan.read',id,{...r,self:id,assigned:isCleanLc9(db)?[id]:r.assigned});
};
// RC1 is not the archive of native LC9 SOPs.
export const historyWorkspace=(db,a)=>!isCleanLc9(db)&&['audit.history.read','audit.read','audit.detail'].every(k=>siteWorkspace(db,a,k));
export const formsWorkspace=(db,a)=>siteWorkspace(db,a,'forms.read');
export function reportScope(db,a,k){
 const root=programResource(db);
 const all=!!root&&a.scope(k,root.units[0],root);
 const units=rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(u=>a.read('org.read',u.id)&&a.scope(k,u.id,{data:{},self:null,assigned:[],units:[u.id]}));
 return {all,units};
}
