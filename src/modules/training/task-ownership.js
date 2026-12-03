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

// Explicit result acceptance is a projection of the native task journal.
// A task without result_review retains the legacy effectiveness workflow.
export function taskReviewEmployment(db,id,on){
 if(!isId(id)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;
 const matches=rows(db,"SELECT id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[id,on,on]);
 return matches.length===1?matches[0].id:null;
}
export function reviewedTaskIds(db){
 return rows(db,"SELECT DISTINCT entity_id id FROM change_event WHERE entity_type='action_item' AND operation='create' AND json_type(payload_json,'$.result_review')='object'").map(x=>x.id);
}
export function taskResultReview(db,id){
 if(!isId(id))return null;
 const first=one(db,"SELECT id,occurred_at,payload_json FROM change_event WHERE entity_type='action_item' AND entity_id=? AND operation='create' AND json_type(payload_json,'$.result_review')='object' LIMIT 1",[id]);
 if(!first)return null;
 const initial=JSON.parse(first.payload_json);
 const v={...initial.result_review,state:'open',event_id:first.id,day:economicEventDay({occurred_at:first.occurred_at,payload:initial}),owner_id:initial.owner_id,submitted_at:null,result:null,decision:null,history:[{command:'assign',at:first.occurred_at,actor_id:null,reviewer_id:initial.result_review.reviewer_id,note:initial.result_review.instruction,revision:1}]};
 for(const e of rows(db,"SELECT id,expected_revision,occurred_at,payload_json FROM change_event WHERE entity_type='action_item' AND entity_id=? AND operation='update' ORDER BY expected_revision,id",[id])){
  const p=JSON.parse(e.payload_json),day=economicEventDay({occurred_at:e.occurred_at,payload:p});
  if(p.command==='review_assign')Object.assign(v,{reviewer_id:p.reviewer_id,reviewer_employment_id:p.reviewer_employment_id,review_due_on:p.review_due_on,event_id:e.id});
  else if(p.command==='start')Object.assign(v,{state:'in_progress',event_id:e.id,day,decision:null});
  else if(p.command==='handoff')Object.assign(v,{owner_id:p.owner_id,event_id:e.id});
  else if(p.command==='implement')Object.assign(v,{state:'submitted',event_id:e.id,day,submitted_at:e.occurred_at,result:p.result,decision:null});
  else if(p.command==='review_accept'||p.command==='review_return')Object.assign(v,{state:p.command==='review_accept'?'accepted':'returned',event_id:e.id,day,decision:p.note});
  else if(p.command==='cancel')Object.assign(v,{state:'cancelled',event_id:e.id,day,decision:p.reason});
  else if(p.command==='verify'&&p.outcome==='ineffective')Object.assign(v,{state:'effect_rework',event_id:e.id,day,decision:null});
  else continue;
  v.history.push({command:p.command,at:e.occurred_at,actor_id:p.actor_id??p.reviewer_id??null,reviewer_id:v.reviewer_id,note:p.note??p.result??p.reason??null,revision:e.expected_revision+1});
 }
 return v;
}
