// Read-only composition of existing personnel and training records. Never
// create a work placement from a training assignment or vice versa.
import {one,rows} from '../../src/core/primitives.js';
import {ownOrgLinks} from './lc9-org-links.mjs';
import {employmentResource,trainingAssignmentResource} from './read-policy.mjs';
import {currentStandard} from '../../src/modules/training/training-facts.js';
import {resolvePlacement} from './workplace-qr.mjs';

export function personOrganisation(db,a,person,site,siteRead){
 const own=a.personId===person,es=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,a.day,a.day]);
 if(es.length!==1)return null;
 const e=es[0],r=employmentResource(db,e,a.day);
 // The surrounding employee card is already authorized. For someone else's
 // work regime/placements require a readable current employment detail too.
 const workAllowed=own||!!r&&!!a.read('employment.read',e.id)&&a.allows('employment.detail',e.id,r);
 const work=workAllowed?ownOrgLinks(db,person,a.day,site):null,places=new Map(),unresolved=[];
 for(const p of work?.workplaces||[]){
  if(own||a.read('workplace.read',p.workplace_id))places.set(p.workplace_id,{...p,studying:[]});
 }
 for(const t of rows(db,"SELECT * FROM training_assignment WHERE trainee_id=? AND state IN('planned','in_progress') AND approval_json IS NOT NULL AND source_sha256 IS NOT NULL ORDER BY due_on,id",[person])){
  const visible=a.read('training.read',t.id),resource=visible&&trainingAssignmentResource(db,t.id,a.day);
  if(!resource||!a.allows('training.detail',t.id,resource))continue;
  const rev=currentStandard(db,t.sop_revision_id);
  if(!rev||rev.archived||!['effective','superseded'].includes(rev.state)||rev.source?.sha256!==t.source_sha256||rev.operation_id!==t.operation_id)continue;
  const op=siteRead('operation.read',t.operation_id)?.data;
  if(!op)continue;
  const link={assignment_id:t.id,revision_id:rev.id,version_no:rev.version_no,code:rev.code,title:rev.title,due_on:t.due_on};
  // For a superseded revision only its frozen explicit place is accepted;
  // a mutable operation's current placement is not evidence of old placement.
  const p=resolvePlacement({effective_count:1,passport_place:rev.workplace_id,operation_place:rev.state==='effective'?op.workplace_id:null,unit_id:op.unit_id},siteRead);
  const w=!p.reason&&(own?siteRead('workplace.read',p.id):a.read('workplace.read',p.id))?.data;
  if(!w){if(own)unresolved.push(link);continue}
  const unit=own?siteRead('org.read',w.unit_id)?.data:a.read('org.read',w.unit_id)?.data;
  if(!unit){if(own)unresolved.push(link);continue}
  if(!places.has(w.id))places.set(w.id,{workplace_id:w.id,name:w.name,code:w.code,unit_id:w.unit_id,unit_name:unit.name,working:false,studying:[]});
  places.get(w.id).studying.push(link);
 }
 if(!workAllowed&&!places.size)return null;
 return {regime:work?.regime??null,workplaces:[...places.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.workplace_id.localeCompare(b.workplace_id)),unresolved_training:unresolved};
}
