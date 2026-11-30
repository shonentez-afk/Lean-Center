// LC9.2E4a. Ownership is a native revisioned event, not a second task.
// Keep historical owners and scope anchors independent of the current row.
import {one,rows,isId} from '../../core/primitives.js';
import {economicEventDay} from '../../core/business-clock.js';
const query="SELECT id,entity_id,expected_revision,occurred_at,payload_json FROM change_event WHERE entity_type='action_item' AND operation='update' AND json_extract(payload_json,'$.command')='handoff'";
export function taskOwnershipEvents(db,id=null){
 return rows(db,query+(id?' AND entity_id=?':'')+' ORDER BY entity_id,expected_revision,id',id?[id]:[]).map(e=>{
  const p=JSON.parse(e.payload_json);
  return {...p,id:e.id,task_id:e.entity_id,revision:e.expected_revision+1,at:e.occurred_at,day:economicEventDay({occurred_at:e.occurred_at,payload:p})};
 });
}
export function taskOwnerAtEvent(db,t,e,p){
 // Creation and transfer have an explicit recipient. Older decisions use
 // the ownership at their revision, never the latest owner of the record.
 if(e.operation==='create'||p.command==='handoff')return p.owner_id;
 const history=taskOwnershipEvents(db,t.id);
 let owner=history[0]?.previous_owner_id??t.owner_id;
 for(const h of history){if(h.revision>e.expected_revision+1)break;owner=h.owner_id}
 return owner;
}
export function previousTaskOwner(db,id,person){
 return taskOwnershipEvents(db,id).some(h=>h.previous_owner_id===person);
}
export function validTaskOwnershipPayload(p){
 return !!p&&p.command==='handoff'&&isId(p.previous_owner_id)&&isId(p.owner_id)&&isId(p.actor_id)&&p.owner_id!==p.previous_owner_id&&p.actor_id!==p.previous_owner_id&&p.actor_id!==p.owner_id&&typeof p.reason==='string'&&p.reason.trim().length>0&&p.reason.length<=500&&Array.isArray(p.scope_units)&&p.scope_units.length>0&&p.scope_units.length<=128&&p.scope_units.every(isId)&&new Set(p.scope_units).size===p.scope_units.length;
}
export function taskOwnershipIntegrity(db){
 const byTask=new Map();
 for(const h of taskOwnershipEvents(db)){
  if(!validTaskOwnershipPayload(h)||!Number.isSafeInteger(h.revision)||h.revision<2||![h.previous_owner_id,h.owner_id,h.actor_id].every(id=>one(db,'SELECT id FROM person WHERE id=?',[id]))||!h.scope_units.every(id=>one(db,'SELECT id FROM org_unit WHERE id=?',[id])))return false;
  const prev=byTask.get(h.task_id);
  if(prev){
   if(prev.owner_id!==h.previous_owner_id||prev.revision>=h.revision||prev.scope_units.some(id=>!h.scope_units.includes(id)))return false;
  }else{
   const created=one(db,"SELECT payload_json FROM change_event WHERE entity_type='action_item' AND entity_id=? AND operation='create' ORDER BY expected_revision,id LIMIT 1",[h.task_id]);
   if(created&&JSON.parse(created.payload_json).owner_id!==h.previous_owner_id)return false;
  }
  byTask.set(h.task_id,h);
 }
 for(const [id,h] of byTask){
  const t=one(db,'SELECT owner_id,rev FROM action_item WHERE id=?',[id]);
  if(!t||t.owner_id!==h.owner_id||t.rev<h.revision)return false;
 }
 return true;
}
