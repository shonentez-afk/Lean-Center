// LC9.5: assignment metadata and immutable attempt history, attached to
// existing schedule_event and mentor_self_evaluation records.
import {one,rows,isId,invariant} from '../../core/primitives.js';
import {directoryPeople} from '../master-data/people-directory.js';
import {matchesRoleKind} from '../master-data/role-matching.js';
import {SELF_V03} from './standard-v03.js';
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
export const selfPlan=(db,id)=>exists(db,'lc9_self_plan')?one(db,'SELECT * FROM lc9_self_plan WHERE schedule_id=?',[id]):null;
export const selfPlans=db=>exists(db,'lc9_self_plan')?rows(db,'SELECT p.*,s.due_on,s.state schedule_state,s.rev schedule_rev FROM lc9_self_plan p JOIN schedule_event s ON s.id=p.schedule_id ORDER BY s.due_on,p.schedule_id'):[];
export const selfAttempts=(db,id)=>exists(db,'lc9_self_attempt')?rows(db,'SELECT * FROM lc9_self_attempt WHERE schedule_id=? ORDER BY attempt_no',[id]):[];
export const selfAttempt=(db,fact)=>exists(db,'lc9_self_attempt')?one(db,'SELECT a.*,p.person_id,p.role,p.unit_id,p.assigned_by,p.method_id,p.state plan_state FROM lc9_self_attempt a JOIN lc9_self_plan p ON p.schedule_id=a.schedule_id WHERE a.fact_id=?',[fact]):null;
export function selfUnit(db,id,day){
 const p=rows(db,'SELECT unit_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,day,day]);
 return p.length===1?p[0].unit_id:null;
}
export function selfRole(db,id,role,day){
 const p=directoryPeople(db,day).find(x=>x.id===id);
 return !!p&&p.roles.some(r=>role==='internal_trainer'?matchesRoleKind(r,'internal_trainer'):role==='instructor'&&r.kind==='instructor'&&!matchesRoleKind(r,'internal_trainer'));
}
export function selfRoot(db,id){
 const seen=new Set();while(id){if(seen.has(id))return null;seen.add(id);const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(!r.parent_id)return r.id;id=r.parent_id}return null;
}
export function workingSelfMethod(db,id){
 const m=one(db,"SELECT v.*,c.code FROM checklist_version v JOIN checklist c ON c.id=v.checklist_id WHERE v.id=?",[id]);
 if(!m||m.code!=='TWI_SELF_APP12'||m.state!=='active')return false;
 const q=rows(db,'SELECT * FROM checklist_criterion WHERE version_id=? ORDER BY position',[id]);
 return q.length===16&&q.every((r,i)=>r.position===SELF_V03.criteria[i].code&&r.question===SELF_V03.criteria[i].question&&r.section_code===SELF_V03.criteria[i].section);
}
export const selfLevels=Object.freeze({1:'Знает, понимает',2:'Умеет',3:'Делает постоянно'});
// Null means unanswered draft, never a submitted answer. A deliberate
// inability to evaluate is its own enum, not the undefined zero in App14.
export const SELF_UNASSESSED='unassessed';
export const validSelfValue=(v,draft=false)=>[1,2,3,SELF_UNASSESSED].includes(v)||draft&&v===null;
export function selfCoordinatorRole(db,id,role,day){
 const p=directoryPeople(db,day).find(x=>x.id===id);if(!p)return false;
 const norm=v=>String(v||'').normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().replaceAll('-','_');
 const head=new Set(['twi_portal_head','lc81_twi_twi_portal_head','руководитель портала twi','lc81_center_manager','управляющий центром twi','unit_head','lc81_twi_unit_head','руководитель подразделения','руководитель участка','руководитель цеха','line_manager','lc81_twi_line_manager','непосредственный руководитель','нр']);
 return p.roles.some(r=>[r.code,r.name].some(v=>head.has(norm(v)))||role==='instructor'&&matchesRoleKind(r,'internal_trainer'));
}
// Returned attempts remain addressable by ID for personal history; they are
// not new cycles or valid comparison baselines.
export function currentSelfAttempt(db,id){const a=selfAttempt(db,id);return !!a&&a.disposition!=='returned';}
export function initializeSelfPlan(db,s,p,at,day){
 const keys=['role','unit_id','assigned_by','reviewer_id','reviewer_unit_id','method_id'];
 invariant(p&&Object.keys(p).length===keys.length&&keys.every(k=>Object.hasOwn(p,k))&&['instructor','internal_trainer'].includes(p.role)&&[p.unit_id,p.assigned_by,p.method_id].every(isId)&&(p.reviewer_id===null?p.reviewer_unit_id===null:isId(p.reviewer_id)&&isId(p.reviewer_unit_id)),'Некорректное назначение самооценки');
 invariant(p.assigned_by!==s.owner_id&&selfCoordinatorRole(db,p.assigned_by,p.role,day)&&selfRole(db,s.owner_id,p.role,day)&&selfRole(db,s.owner_id,p.role,s.due_on)&&selfUnit(db,s.owner_id,day)===p.unit_id&&selfUnit(db,s.owner_id,s.due_on)===p.unit_id&&workingSelfMethod(db,p.method_id),'Роль, подразделение или методика самооценки изменились');
 if(p.reviewer_id!==null)invariant(p.reviewer_id!==s.owner_id&&selfRole(db,p.reviewer_id,'internal_trainer',day)&&selfUnit(db,p.reviewer_id,day)===p.reviewer_unit_id&&selfRoot(db,p.unit_id)&&selfRoot(db,p.unit_id)===selfRoot(db,p.reviewer_unit_id),'Нужен другой внутренний тренер той же площадки');
 db.run("CREATE TABLE IF NOT EXISTS lc9_self_plan(schedule_id TEXT PRIMARY KEY REFERENCES schedule_event(id),person_id TEXT NOT NULL REFERENCES person(id),role TEXT NOT NULL CHECK(role IN('instructor','internal_trainer')),unit_id TEXT NOT NULL REFERENCES org_unit(id),assigned_by TEXT NOT NULL REFERENCES person(id),reviewer_id TEXT REFERENCES person(id),reviewer_unit_id TEXT REFERENCES org_unit(id),method_id TEXT NOT NULL REFERENCES checklist_version(id),state TEXT NOT NULL CHECK(state IN('assigned','draft','submitted','reviewed','returned','cancelled')),rev INTEGER NOT NULL CHECK(rev>0),attempt_no INTEGER NOT NULL CHECK(attempt_no>0),draft_json TEXT CHECK(draft_json IS NULL OR json_valid(draft_json)),updated_at TEXT NOT NULL)");
 db.run("CREATE TABLE IF NOT EXISTS lc9_self_attempt(schedule_id TEXT NOT NULL REFERENCES lc9_self_plan(schedule_id),attempt_no INTEGER NOT NULL CHECK(attempt_no>0),fact_id TEXT NOT NULL UNIQUE REFERENCES mentor_self_evaluation(id),submitted_at TEXT NOT NULL,reviewer_id TEXT REFERENCES person(id),reviewer_unit_id TEXT REFERENCES org_unit(id),reviewed_at TEXT,disposition TEXT CHECK(disposition IN('reviewed','returned')),feedback TEXT,PRIMARY KEY(schedule_id,attempt_no))");
 invariant(!one(db,"SELECT schedule_id FROM lc9_self_plan WHERE person_id=? AND state IN('assigned','draft','returned','submitted')",[s.owner_id]),'У сотрудника уже есть незакрытая самооценка');
 db.run("INSERT INTO lc9_self_plan VALUES(?,?,?,?,?,?,?,?,'assigned',1,1,NULL,?)",[s.id,s.owner_id,p.role,p.unit_id,p.assigned_by,p.reviewer_id,p.reviewer_unit_id,p.method_id,at]);
}
export function finishSelfPlan(db,s,fact,at){
 const p=selfPlan(db,s.id);if(!p)return;
 const r=one(db,'SELECT * FROM mentor_self_evaluation WHERE id=?',[fact]);
 invariant(['assigned','draft','returned'].includes(p.state)&&r?.person_id===p.person_id&&r.method_id===p.method_id&&JSON.parse(r.responses_json).every(x=>validSelfValue(x.value))&&!selfAttempt(db,fact),'Некорректный результат назначенной самооценки');
 db.run('INSERT INTO lc9_self_attempt VALUES(?,?,?,?,?,?,NULL,NULL,NULL)',[s.id,p.attempt_no,fact,at,p.reviewer_id,p.reviewer_unit_id]);
 db.run("UPDATE lc9_self_plan SET state='submitted',rev=rev+1,draft_json=NULL,updated_at=? WHERE schedule_id=?",[at,s.id]);
}
export function reviewSelfPlan(db,s,p,at){
 const plan=selfPlan(db,s.id),attempt=plan&&selfAttempts(db,s.id).at(-1);
 invariant(plan&&s.state==='done'&&plan.state==='submitted'&&attempt?.fact_id===s.completed_self_id&&p.reviewer_id===plan.reviewer_id&&p.reviewer_id!==plan.person_id&&typeof p.feedback==='string'&&p.feedback.trim()&&p.feedback.length<=4000,'Самооценка недоступна для независимой обратной связи');
 const result=p.command==='return_self'?'returned':'reviewed';
 db.run('UPDATE lc9_self_attempt SET reviewed_at=?,disposition=?,feedback=? WHERE schedule_id=? AND attempt_no=?',[at,result,p.feedback,s.id,plan.attempt_no]);
 db.run('UPDATE lc9_self_plan SET state=?,rev=rev+1,attempt_no=attempt_no+?,draft_json=NULL,updated_at=? WHERE schedule_id=?',[result,result==='returned'?1:0,at,s.id]);
 return result;
}
// A reviewer can be supplied later; never silently grant another person
// access or overwrite feedback already given.
export function assignSelfReviewer(db,s,p,at,day){
 const plan=selfPlan(db,s.id);
 invariant(plan&&['assigned','draft','returned','submitted'].includes(plan.state)&&isId(p.reviewer_id)&&p.reviewer_id!==plan.person_id&&selfRole(db,p.reviewer_id,'internal_trainer',day)&&selfUnit(db,p.reviewer_id,day)===p.reviewer_unit_id&&!!selfRoot(db,plan.unit_id)&&selfRoot(db,p.reviewer_unit_id)===selfRoot(db,plan.unit_id)&&typeof p.reason==='string'&&p.reason.trim()&&p.reason.length<=500,'Неверное назначение проверяющего');
 db.run('UPDATE lc9_self_plan SET reviewer_id=?,reviewer_unit_id=?,rev=rev+1,updated_at=? WHERE schedule_id=?',[p.reviewer_id,p.reviewer_unit_id,at,s.id]);
 if(plan.state==='submitted')db.run('UPDATE lc9_self_attempt SET reviewer_id=?,reviewer_unit_id=? WHERE schedule_id=? AND attempt_no=? AND reviewed_at IS NULL',[p.reviewer_id,p.reviewer_unit_id,s.id,plan.attempt_no]);
}
