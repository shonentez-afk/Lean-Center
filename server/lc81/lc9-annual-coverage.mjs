// Canonical protected projection of the one domain calculation. Never
// compute annual totals by filtering away inaccessible source audits.
import {annualAuditCoverage} from '../../src/modules/training/audit-analytics.js';
import {personWorkResource} from './read-policy.mjs';
import {recordAccess} from './center-commands.mjs';
import {isId} from '../../src/core/db.js';

export const annualPerson=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
export function annualResource(db,a,id,units=[],dates=[]){
 const r=personWorkResource(db,[id],a.day,dates);
 return r?{...r,self:id,assigned:[id],units:[...new Set([...r.units,...units])]}:null;
}
export function annualAllowed(a,k,id,r){
 return !!r&&a.permissions.includes(k)&&a.scope(k,id,r);
}
export function annualStatusReadable(db,a,s){
 const r=annualResource(db,a,s.person_id,[s.unit_id],[s.valid_from]);
 return !!annualPerson(a,s.person_id)&&annualAllowed(a,'authorization.read',s.id,r);
}
export function annualReadable(db,a,g){
 const r=annualResource(db,a,g.personId,[...g.periods.map(p=>p.unit_id),...g.confirmations.map(s=>s.unit_id)]);
 return !!annualPerson(a,g.personId)&&['authorization.read','audit.read','audit.detail'].every(k=>annualAllowed(a,k,g.personId,r))&&
  g.confirmations.every(s=>annualStatusReadable(db,a,s))&&[...g.audits,...g.unlinked,...g.duplicates].every(q=>recordAccess(db,a,'audit',q.id)?.type==='audit');
}
export function annualRow(a,g){
 return {person:annualPerson(a,g.personId)?.data.display_name??null,person_id:g.personId,year:g.year,required:g.required,actual:g.required===null?null:g.audits.length,remaining:g.remaining,status:g.status,duplicates:g.duplicates.length,unlinked:g.unlinked.length};
}
export function annualCohort(db,a,year,unit=''){
 const all=annualAuditCoverage(db,year,a.day);
 return unit&&isId(unit)?all.filter(g=>g.periods.some(p=>p.unit_id===unit)):all;
}
