// Native LC9: explicit additional managerial areas. This predicate is
// used at request, independent decision, grant issuance and every live read.
import {one,isId} from '../../src/core/primitives.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {branchAt} from './lc9-org-links.mjs';
function lineage(db,id){
 const seen=new Set();
 while(isId(id)&&!seen.has(id)){
  seen.add(id);
  const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);
  if(!r)return null;
  if(r.parent_id===null)return {root:r.id,ids:seen};
  id=r.parent_id;
 }
 return null;
}
export function additionalManagerAreaAllowed(db,e,unit,day){
 if(!isCleanLc9(db)||!e||!isId(unit)||unit===e.unit_id)return false;
 const a=lineage(db,e.unit_id),b=lineage(db,unit),branch=branchAt(db,e.unit_id,day);
 return !!a&&!!b&&a.root===b.root&&!a.ids.has(unit)&&!b.ids.has(e.unit_id)&&!!branch&&branchAt(db,unit,day)?.kind===branch.kind;
}
export const nativeManagerAreaRole=(db,code)=>code==='LC81_TWI_LINE_MANAGER'&&isCleanLc9(db);
