// Native LC9: an economic-effect capability is dependent on one exact
// site-wide TWI portal-head grant, never on a job title or a permission union.
import {one,isId} from '../../src/core/primitives.js';
export const PORTAL_HEAD_CODE='LC81_TWI_TWI_PORTAL_HEAD';
export const PORTAL_EFFECT_CODE='LC81_TWI_TWI_EFFECT_PLANNER';
export const portalEffectKey=id=>'lc9.portal_effect.basis:'+id;
export function portalEffectBasis(db,g,site){
 if(g.scope?.kind!=='unit_tree'||g.scope.unit_id!==site||!g.valid_to)return null;
 const id=one(db,'SELECT value FROM lc81_meta WHERE key=?',[portalEffectKey(g.id)])?.value;
 if(!isId(id)||id===g.id)return null;
 const row=one(db,'SELECT g.*,b.code FROM lc81_grant g JOIN business_role b ON b.id=g.role_id WHERE g.id=?',[id]);
 if(!row||row.code!==PORTAL_HEAD_CODE||row.account_id!==g.account_id||row.valid_from>g.valid_from||row.valid_to&&row.valid_to<g.valid_to)return null;
 const scope=JSON.parse(row.scope_json);
 return scope.kind==='unit_tree'&&scope.unit_id===site&&Object.keys(scope).length===2?{...row,scope}:null;
}
