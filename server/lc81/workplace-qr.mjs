// E2.2 workplace-first navigation. No changes to SOP identity, permissions,
// passport, employment or training. Only a scoped current read projection.
import {rows,isId} from '../../src/core/primitives.js';
import {PilotError} from '../lc74-store.mjs';
export const WORKPLACE_UNAVAILABLE='Рабочее место недоступно. Проверьте ссылку или обратитесь к ответственному.';
const unavailable=()=>new PilotError(404,WORKPLACE_UNAVAILABLE);
const cmp=(a,b)=>String(a).localeCompare(String(b),'ru-RU');
const candidates=(db,place=null,doc=null)=>rows(db,"SELECT r.id AS revision_id,r.workplace_id AS passport_place,r.version_no,d.id AS document_id,o.id AS operation_id,o.workplace_id AS operation_place,o.unit_id,o.name AS operation_name,(SELECT count(*) FROM document_revision v WHERE v.document_id=d.id AND v.state='effective') AS effective_count FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE r.state='effective' AND d.kind='sop' AND d.archived=0 AND o.archived=0"+(place?" AND (r.workplace_id=? OR o.workplace_id=?)":"")+(doc?" AND d.id=?":"")+" ORDER BY o.name,o.id,d.code,d.id,r.id",[...(place?[place,place]:[]),...(doc?[doc]:[])]);

// siteRead is a trusted active-site projection, not a user-supplied scope.
// A mismatch is never resolved by choosing whichever place happens to exist.
export function resolvePlacement(r,siteRead){
 if(r.effective_count!==1)return {reason:'multiple_effective'};
 if(r.passport_place&&r.operation_place&&r.passport_place!==r.operation_place)return {reason:'conflicting_places'};
 const id=r.passport_place||r.operation_place;
 if(!id)return {reason:'unassigned'};
 const w=siteRead('workplace.read',id)?.data;
 if(!w||w.id!==id||w.unit_id!==r.unit_id)return {reason:'invalid_place'};
 return {id,basis:r.passport_place?'passport':'operation'};
}
function collect(db,a,place=null){
 const byPlace=new Map(),diagnostics=[];
 const label=id=>{
  if(!id)return null;
  const w=a.directory('workplace.read',id)?.data;
  return w?{id:w.id,code:w.code,name:w.name}: {unavailable:true};
 };
 for(const r of candidates(db,place)){
  const permitted=a.read('sop.read_effective',r.revision_id)?.data;
  if(!permitted||permitted.state!=='effective'||permitted.document_id!==r.document_id||permitted.revision_id!==r.revision_id||permitted.operation_id!==r.operation_id)continue;
  const p=resolvePlacement(r,a.siteRead);
  if(p.reason||p.basis==='operation'){
   // An enterprise-library reader does not automatically gain access to
   // placement diagnostics. Require explicitly scoped history AND operation.
   if(a.directory('sop.read_history',r.revision_id)&&a.directory('operation.read',r.operation_id)){
    diagnostics.push({document_id:r.document_id,revision_id:r.revision_id,code:permitted.code,title:permitted.title,version_no:r.version_no,operation:r.operation_name,reason:p.reason||'legacy_fallback',passport_place:label(r.passport_place),operation_place:label(r.operation_place)});
   }
  }
  if(p.reason||place&&p.id!==place)continue;
  if(!byPlace.has(p.id))byPlace.set(p.id,[]);
  byPlace.get(p.id).push({document_id:r.document_id,revision_id:r.revision_id,code:permitted.code,title:permitted.title,version_no:permitted.version_no,operation_id:r.operation_id,operation_name:r.operation_name});
 }
 return {byPlace,diagnostics};
}
function context(a,id,items){
 if(!isId(id))return null;
 const w=a.siteRead('workplace.read',id)?.data;
 if(!w||!items.length&&!a.directory('workplace.read',id))return null;
 const u=a.siteRead('org.read',w.unit_id)?.data;
 if(!u)return null;
 // Only name/code/department and authorized items. No directory expansion,
 // hidden-document counts, equipment or employee information.
 return {id:w.id,name:w.name,code:w.code,unit:{id:u.id,name:u.name,code:u.code}};
}
function groups(items){
 const g=new Map();
 for(const {operation_id,operation_name,...doc} of items){
  if(!g.has(operation_id))g.set(operation_id,{id:operation_id,name:operation_name,items:[]});
  g.get(operation_id).items.push(doc);
 }
 return [...g.values()].sort((a,b)=>cmp(a.name,b.name)||a.id.localeCompare(b.id));
}
export function workplaceQrView(db,a,id){
 if(!isId(id))throw unavailable();
 const {byPlace}=collect(db,a,id),items=byPlace.get(id)||[],workplace=context(a,id,items);
 if(!workplace)throw unavailable();
 return {workplace,total:items.length,groups:groups(items)};
}
export function workplaceQrCatalog(db,a){
 const {byPlace,diagnostics}=collect(db,a);
 const items=rows(db,'SELECT id FROM workplace WHERE archived=0 ORDER BY id').flatMap(({id})=>{
  const docs=byPlace.get(id)||[],w=context(a,id,docs);
  return w?[{...w,total:docs.length}]:[];
 }).sort((a,b)=>cmp(a.unit.name,b.unit.name)||cmp(a.name,b.name)||cmp(a.code,b.code)||a.id.localeCompare(b.id));
 return {items,diagnostics};
}
export function requireWorkplaceDocument(db,a,place,doc){
 if(!isId(place)||!isId(doc))throw unavailable();
 // Frequent live-status checks only inspect the requested document, not
 // every SOP at the workplace. Same placement and authorization contract.
 const matches=candidates(db,place,doc);
 if(matches.length!==1)throw unavailable();
 const r=matches[0],permitted=a.read('sop.read_effective',r.revision_id)?.data;
 if(!permitted||permitted.state!=='effective'||permitted.document_id!==doc||permitted.revision_id!==r.revision_id||permitted.operation_id!==r.operation_id)throw unavailable();
 const p=resolvePlacement(r,a.siteRead);
 if(p.reason||p.id!==place||!context(a,place,[permitted]))throw unavailable();
 return r.revision_id;
}
