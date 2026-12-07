// Dedicated read-only scope for production and commercial leaders.
// Never impersonate a subordinate or use their grant to open a generic card.
import {one,rows} from '../../src/core/primitives.js';
import {grantStatus} from './admin-commands.mjs';
import {LEADERSHIP_PERMISSION,leadershipSpec,leadershipPolicy,leadershipManagePolicy,leadershipUnitAllowed,leadershipReportRoles,COMMERCIAL_AREA_ROLE} from './lc9-leadership-boundary.mjs';
import {shiftBasisRecord,safeShiftPolicy} from './lc9-shift-grants.mjs';
import {confirmedRegime,shiftUnitAt} from './lc9-org-links.mjs';
import {progressFor,lessonSchedule} from '../../src/modules/training/training-facts.js';
import {trainingAssignmentResource,assessmentResource} from './read-policy.mjs';
import {matrixData} from '../../src/modules/training/domain.js';
import {matrixFromRecord,matrixProjection} from '../../src/modules/training/matrix-view.js';
import {currentMonthlyMatrixId} from './lc9-training-planning.mjs';
import {activityAssignments,trainingActivity,completedOn} from './training-activity.mjs';
import {ROLE_PRESETS} from './role-presets.mjs';
import {isRequestedWorkingGrant} from './lc9-access-requests.mjs';
import {productionMasterLinks} from './lc9-production-areas.mjs';
import {branchAt} from './lc9-org-links.mjs';
const commercialAreaPolicy=ROLE_PRESETS.find(p=>p.code===COMMERCIAL_AREA_ROLE).permissions;
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
export const leadershipCurrentEmployment=(db,id,day)=>{
 const e=rows(db,"SELECT a.*,p.display_name FROM person_assignment a JOIN person p ON p.id=a.person_id WHERE p.archived=0 AND p.id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=?",[id,day,day]);
 return e.length===1?e[0]:null;
};
const current=leadershipCurrentEmployment;
export const leadershipLiveGrants=(db,c,e,code)=>{
 const gs=rows(db,"SELECT g.*,p.permissions_json FROM lc81_grant g JOIN business_role b ON b.id=g.role_id JOIN lc81_policy p ON p.role_id=g.role_id JOIN lc81_account a ON a.id=g.account_id WHERE a.person_id=? AND b.code=? AND b.archived=0 AND g.employment_id=? AND g.state='active'",[e.person_id,code,e.id]);
 return gs.map(g=>({...g,scope:JSON.parse(g.scope_json),permissions:JSON.parse(g.permissions_json)})).filter(g=>grantStatus(db,g,c.day,c.site)==='effective');
};
export function leadershipPrincipalGrants(db,c,subject,expected){
 return leadershipLiveGrants(db,c,subject,expected).filter(g=>expected==='LC81_TWI_SHIFT_HEAD'?
   g.scope.kind==='shift'&&g.scope.unit_id===subject.unit_id&&g.scope.shift_id===subject.shift_id&&safeShiftPolicy(db,g.role_id,g.permissions)&&g.permissions.includes('lc9.shift.read')&&shiftBasisRecord(db,g.id)?.kind==='own':
   g.scope.kind==='unit_tree'&&g.scope.unit_id===subject.unit_id&&(expected===COMMERCIAL_AREA_ROLE?g.permissions.length===commercialAreaPolicy.length&&commercialAreaPolicy.every(k=>g.permissions.includes(k))&&isRequestedWorkingGrant(db,g,subject.person_id):leadershipPolicy(g.permissions)));
}
function direct(db,c,e,expected,root,branch){
 if(!exists(db,'lc9_reporting_line'))return [];
 const out=[];
 for(const link of rows(db,"SELECT l.*,a.person_id FROM lc9_reporting_line l JOIN person_assignment a ON a.id=l.subject_employment_id WHERE l.manager_employment_id=? AND l.kind='direct' AND l.valid_from<=? AND coalesce(l.valid_to,'9999-12-31')>=? ORDER BY l.id",[e.id,c.day,c.day])){
  const subject=current(db,link.person_id,c.day);
  if(!subject||subject.id!==link.subject_employment_id||!leadershipUnitAllowed(db,root,subject.unit_id,branch,c.day))continue;
  if(!one(db,"SELECT r.id FROM role_assignment r JOIN business_role b ON b.id=r.role_id WHERE r.person_id=? AND b.code=? AND b.archived=0 AND r.valid_from<=? AND coalesce(r.valid_to,'9999-12-31')>=?",[subject.person_id,expected,c.day,c.day]))continue;
  const grants=leadershipPrincipalGrants(db,c,subject,expected);
  out.push({link,subject,grant:grants.length===1?grants[0]:null,expected});
 }
 return out;
}
// Commercial intermediaries use the existing exact line-manager role. A
// reporting link alone, a job title, or another grant in a sibling unit
// cannot open its descendants. Ambiguous dual-role links are not traversed.
function directReports(db,c,e,roles,root,branch){
 const groups=new Map();
 for(const x of roles.flatMap(k=>direct(db,c,e,k,root,branch))){
  const a=groups.get(x.link.id)||[];a.push(x);groups.set(x.link.id,a);
 }
 return [...groups.values()].map(a=>{
  const confirmed=a.filter(x=>x.grant);
  return confirmed.length===1?confirmed[0]:a.length===1?a[0]:{...a[0],grant:null,ambiguous:true};
 });
}
export function leadershipTree(db,c,g,p,role){
 const spec=leadershipSpec(role.code),e=current(db,c.personId,c.day);
 if(!spec||!e||g.employment_id!==e.id||!leadershipPolicy(p.permissions)||!p.permissions.includes(LEADERSHIP_PERMISSION)||grantStatus(db,g,c.day,c.site)!=='effective')return null;
 const root=g.scope.unit_id;
 const first=directReports(db,c,e,leadershipReportRoles(spec),root,spec.branch);
 const subordinateHeads=spec.report==='LC81_TWI_PRODUCTION_HEAD'?first:[],commercialHeads=[];
 let shiftHeads=spec.report==='LC81_TWI_SHIFT_HEAD'?first.filter(x=>x.expected==='LC81_TWI_SHIFT_HEAD'):first.flatMap(x=>x.grant?direct(db,c,x.subject,'LC81_TWI_SHIFT_HEAD',x.grant.scope.unit_id,spec.branch):[]);
 if(spec.key==='commercial_director'){
  const queue=first.filter(x=>x.expected===COMMERCIAL_AREA_ROLE),seen=new Set([e.id]);
  while(queue.length){
   const x=queue.shift();if(seen.has(x.subject.id))continue;seen.add(x.subject.id);commercialHeads.push(x);
   if(!x.grant)continue;
   for(const child of directReports(db,c,x.subject,leadershipReportRoles(spec),x.grant.scope.unit_id,spec.branch)){
    if(child.expected===COMMERCIAL_AREA_ROLE)queue.push(child);else if(!seen.has(child.subject.id)){seen.add(child.subject.id);shiftHeads.push(child)}
   }
  }
  shiftHeads=[...new Map(shiftHeads.map(x=>[x.link.id,x])).values()];
 }
 const validShifts=new Map();
 for(const x of shiftHeads){
  const s=x.grant?.scope;if(!s||!leadershipUnitAllowed(db,root,s.unit_id,spec.branch,c.day))continue;
  const key=s.unit_id+':'+s.shift_id,items=validShifts.get(key)||[];
  items.push(x);validShifts.set(key,items);
 }
 // A separate read projection, never part of first (management targets),
 // generic security, or the real shift cohort.
 const masters=spec.key==='production_head'?productionMasterLinks(db,c,e,root):spec.key==='production_director'?subordinateHeads.flatMap(x=>x.grant?productionMasterLinks(db,c,x.subject,x.grant.scope.unit_id):[]):[];
 const productionMasters=[...new Map(masters.map(x=>[x.subject.person_id,x])).values()];
 const areaGroups=new Map();
 for(const x of productionMasters)for(const grant of x.areas){
  const id=grant.scope.unit_id,a=areaGroups.get(id)||[];a.push({master:x,grant});areaGroups.set(id,a);
 }
 const productionAreas=[...areaGroups].sort(([a],[b])=>a.localeCompare(b));
 const units=new Set([root,...first.map(x=>x.subject.unit_id),...commercialHeads.map(x=>x.subject.unit_id),...shiftHeads.map(x=>x.subject.unit_id)]);
 return {spec,root,actor:e,grant:g,first,can_manage:leadershipManagePolicy(p.permissions),subordinateHeads,commercialHeads,shiftHeads,productionMasters,productionAreas,shifts:[...validShifts.values()],units:rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>areaGroups.has(x.id)||units.has(x.id)&&leadershipUnitAllowed(db,root,x.id,spec.branch,c.day))};
}
const section=(id,title,basis,items,states)=>({id,title,basis,items,states});
const inPeriod=(d,f)=>typeof d==='string'&&d.slice(0,10)>=f.from&&d.slice(0,10)<=f.to;
const allLocal=(r,unit)=>!!r&&r.units.length>0&&r.units.every(x=>x===unit)&&(!r.participantUnits||r.participantUnits.length>0&&r.participantUnits.every(x=>x===unit));
// The existing TWI activity registry is the sole calculation engine. The
// caller passes only assignments already proven to be in this cohort, never
// a subordinate's security or an arbitrary unit_tree search.
const activityMeasures=Object.freeze([
 {key:'await_approval',label:'Ожидают согласования',basis:'Текущее состояние'},
 {key:'training_late',label:'Просрочены сроки обучения',basis:'Текущее состояние'},
 {key:'due_assigned',label:'Назначения со сроком в периоде',basis:'План по сроку'},
 {key:'due_completed',label:'Из них завершены',basis:'План / факт'},
 {key:'due_on_time',label:'Завершены в срок',basis:'План / факт'},
 {key:'actual_instructions',label:'Инструктажей проведено',basis:'Факт за период'},
 {key:'actual_attempts',label:'Этапы / попытки',basis:'Факт за период'},
 {key:'actual_minutes',label:'Минут факта',basis:'Факт за период'},
 {key:'observed_attempts',label:'Наблюдавшиеся попытки',basis:'Факт за период'},
 {key:'conforming_attempts',label:'Из них по СОП',basis:'Факт за период'}
].map(Object.freeze));
function activitySlice(db,c,f,cohort,accepted,complete){
 const base={id:'activity:'+cohort.kind+':'+cohort.id,title:cohort.label+' · план и факт TWI',basis:'Текущий подтверждённый состав. План по сроку назначения, факты по дате регистрации занятия. Разрезы самостоятельны; общая сумма между сменой и её областью не вычисляется.',cohort,measures:activityMeasures,states:[]};
 if(!complete)return {...base,items:null};
 const records=new Map(accepted.map(x=>[x.assignment.id,x.record]));
 if(records.size!==accepted.length)return {...base,items:null};
 const d=trainingActivity(db,{day:c.day,from:f.from,to:f.to,assignments:accepted.map(x=>x.assignment),describe:t=>records.has(t.id)?{label:records.get(t.id).label}:null,
  // Every fact was checked with the current and dated employment and
  // allLocal(trainingAssignmentResource(...)), in the loops below.
  allowFact:()=>true,strict:true,showDifficulties:false});
 if(!d)return {...base,items:null};
 return {...base,items:d.items.map(x=>({...records.get(x.id),values:Object.fromEntries(activityMeasures.map(m=>[m.key,x.values[m.key]]))}))};
}
function shiftCompetency(db,c,cohort,binding,people,member){
 const {unit_id,shift_id,unit,label}=cohort,day=c.day;
 const operations=new Set(rows(db,'SELECT id FROM operation WHERE unit_id=? AND archived=0',[unit_id]).map(x=>x.id));
 const persons=new Map(people.map(p=>[p.person_id,p]));
 const native=matrixData(db,day,{personIds:new Set(persons.keys()),skillFilter:k=>!k.operation_id||operations.has(k.operation_id)});
 // A current approved monthly sheet includes actual personal development
 // targets and applicability, not just the global profession requirements.
 // The leadership boundary is still the exact current AND dated shift.
 const sheetId=currentMonthlyMatrixId(db,unit_id,day),raw=sheetId&&one(db,"SELECT * FROM competency_matrix WHERE id=? AND unit_id=? AND state='active' AND base_on<=?",[sheetId,unit_id,day]);
 const sheet=raw?matrixFromRecord(raw):null;
 const skillsById=new Map(native.skills.map(k=>[k.id,k]));
 const sheetPeople=sheet?sheet.roster.filter(r=>persons.has(r.person_id)&&member(r.person_id,sheet.base_on)):[];
 const sheetColumns=sheet?sheet.columns.filter(col=>{
  const skill=skillsById.get(col.skill_id);
  if(!skill)return false;
  if(!col.document_id)return !skill.operation_id;
  const doc=one(db,"SELECT operation_id FROM document WHERE id=? AND kind='sop' AND archived=0",[col.document_id]);
  return !!doc&&doc.operation_id===skill.operation_id&&operations.has(skill.operation_id);
 }):[];
 const sheetCells=sheet?matrixProjection(db,{...sheet,roster:sheetPeople,columns:sheetColumns},day).cells:null;
 const trainingCache=new Map(),factCache=new Map();
 const localTraining=(id,person)=>{
  const key=id+':'+person;if(trainingCache.has(key))return trainingCache.get(key);
  const t=one(db,'SELECT * FROM training_assignment WHERE id=?',[id]);
  const revision=t?.sop_revision_id&&one(db,"SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.id=? AND d.operation_id=? AND d.kind='sop' AND d.archived=0",[t.sop_revision_id,t.operation_id]);
  const enrollment=t?.enrollment_id&&one(db,'SELECT trainee_id FROM training_enrollment WHERE id=?',[t.enrollment_id]);
  const ok=!!t&&t.trainee_id===person&&operations.has(t.operation_id)&&!!revision&&(!t.enrollment_id||enrollment?.trainee_id===person)&&!!member(person,t.assigned_on)&&(!t.shift_id||t.shift_id===shift_id)&&!!t.source_sha256&&allLocal(trainingAssignmentResource(db,t.id,day),unit_id);
  trainingCache.set(key,ok);return ok;
 };
 const factAllowed=(fact,person)=>{
  if(!fact||!member(person,fact.assessed_at?.slice(0,10)))return false;
  const key=fact.session_id+':'+person;if(factCache.has(key))return factCache.get(key);
  const session=one(db,'SELECT * FROM assessment_session WHERE id=?',[fact.session_id]);
  const ok=!!session&&session.person_id===person&&(!session.assignment_id||localTraining(session.assignment_id,person))&&allLocal(assessmentResource(db,session,day),unit_id);
  factCache.set(key,ok);return ok;
 };
 const cells=[],proof=new Map(),scopeText=label+' · '+unit;
 for(const p of native.people)for(const skill of native.skills){
  const cell=native.cells.get(p.id+':'+skill.id);if(!cell)continue;
  const goal=cell.goal,visible=factAllowed(cell.fact,p.id);
  const comparable=visible&&cell.valid&&cell.revisionCurrent&&cell.same;
  const adm=cell.admission?.record,admissionVisible=!!adm&&adm.person_id===p.id&&adm.operation_id===skill.operation_id&&!!member(p.id,adm.decided_on)&&localTraining(adm.assignment_id,p.id);
  const admission=admissionVisible?cell.admission.status:null;
  const qualified=!!(visible&&cell.valid&&cell.revisionCurrent&&(!skill.operation_id||admissionVisible&&cell.admission.current&&adm.revision_id===cell.fact.standard_revision_id));
  proof.set(p.id+':'+skill.id,{fact:visible&&cell.valid&&cell.revisionCurrent?cell.fact:null,qualified,admission});
  const key=p.id+':'+skill.id,m=sheetCells?.get(key),applicability=m?.applicability?.status??null;
  // A monthly cell is counted only in the approved roster and column set.
  // Never reinterpret the displayed target (= max of fact and goal) as a
  // prescribed target. targetLevel is the explicit approved-sheet goal.
  if(sheet&&!m||!sheet&&!goal&&!visible)continue;
  const actual=sheet?visible&&m.fact?.session_id===cell.fact?.session_id?m.actual:null:comparable?cell.fact.level:null;
  const target=sheet?m.targetLevel:goal?.required_level??null;
  const state=applicability==='exclude'?'not_applicable':applicability==='conflict'?'conflict':target===null?'no_assignment':actual===null?'no_fact':actual<target?'gap':'fact';
  cells.push({key,label:skill.name,person:persons.get(p.id)?.display_name,person_id:p.id,unit_id,unit,date:null,status:state,
   skill_id:skill.id,person_code:p.employee_code,actual,target,admission,applicability,goal_basis:sheet?'monthly':'profession',
   detail:scopeText+' · '+(sheet?'Лист '+sheet.target_on.slice(0,7)+' v'+sheet.version_no:'Требования профессии')+' · факт '+(actual??'—')+' / цель '+(target??'—')+' · допуск: '+(admission??'Нет подтверждённых данных'),route:null});
 }
 const required=cells.filter(x=>x.target!==null&&!['conflict','not_applicable'].includes(x.status)),gaps=required.filter(x=>x.status==='gap').length,unconfirmed=required.filter(x=>x.status==='no_fact').length;
 const conflicts=cells.filter(x=>x.status==='conflict').length,excluded=cells.filter(x=>x.status==='not_applicable').length,met=required.filter(x=>x.status==='fact').length;
 const summary={key:binding.id,label,unit_id,unit,person:null,date:null,status:gaps?'gap':unconfirmed||conflicts?'no_fact':!required.length?'no_assignment':'fact',
  people:people.length,matrix_people:sheet?sheetPeople.length:people.length,sheet_id:sheet?.id??null,sheet_version:sheet?.version_no??null,goal_basis:sheet?'monthly':'profession',required:required.length,met,gaps,unconfirmed,conflicts,excluded,
  detail:(sheet?'Утверждённый лист '+sheet.target_on.slice(0,7)+' · v'+sheet.version_no+' · в листе '+sheetPeople.length+' из '+people.length+' сотрудников смены':'Нет утверждённого листа месяца · требования профессий · сотрудников '+people.length)+' · целей: '+required.length+' · достигнуто: '+met+' · дефицит: '+gaps+' · без сопоставимого факта: '+unconfirmed+' · конфликты применимости: '+conflicts+' · Н/П: '+excluded,
  source:{type:'shift_matrix',id:binding.id},route:null};
 const code=one(db,'SELECT code FROM work_shift WHERE id=? AND archived=0',[shift_id])?.code;
 const coverage=[],evidence=[];
 // Only a published requirement for this exact shift is a minimum staffing
 // criterion. Unit-wide requirements are not arbitrarily split by shifts.
 if(code)for(const r of rows(db,'SELECT * FROM coverage_requirement WHERE unit_id=? AND shift_code=? ORDER BY skill_id,id',[unit_id,code])){
  const skill=native.skills.find(s=>s.id===r.skill_id);if(!skill)continue;
  const workerRows=native.people.map(p=>{
   const v=proof.get(p.id+':'+skill.id),fact=v?.fact,actual=fact?.scale_id===r.scale_id?fact.level:null;
   const meets=actual!==null&&actual>=r.required_level,qualified=meets&&v.qualified;
   return {key:p.id+':'+r.id,label:skill.name,person:persons.get(p.id)?.display_name,person_id:p.id,unit_id,unit,date:null,status:qualified?'fact':actual===null?'no_fact':'gap',actual,target:r.required_level,admission:v?.admission??null,meets,qualified,
    detail:scopeText+' · оценка '+(actual??'—')+' / требование '+r.required_level+' · '+(qualified?'Подтверждённое основание':actual===null?'Нет сопоставимого факта':meets?'Не подтверждён действующий допуск':'Уровень ниже требования'),route:null};
  });
  const competent=workerRows.filter(x=>x.meets).length,actual=workerRows.filter(x=>x.qualified).length,unknown=workerRows.filter(x=>x.actual===null).length;
  const qualificationShortfall=Math.max(0,r.min_people-actual),qualificationReserve=Math.max(0,actual-r.min_people);
  coverage.push({key:r.id,label:skill.name+' · '+label,unit_id,unit,person:null,date:null,status:actual>=r.min_people?'fact':unknown?'no_fact':'gap',minimum:r.min_people,competent,qualified:actual,unconfirmed:unknown,qualification_shortfall:qualificationShortfall,qualification_reserve:qualificationReserve,
   detail:'Минимум '+r.min_people+' · подтверждённый уровень '+competent+' · с необходимым допуском '+actual+' · без сопоставимого факта '+unknown+' · недостача подтверждённых квалификаций '+qualificationShortfall+' · квалификационный резерв '+qualificationReserve+' (доступность по графику не проверена)',
   source:{type:'shift_coverage',id:r.id},route:null});
  evidence.push({...section('shift_coverage:'+r.id,'Основания покрытия · '+skill.name+' · '+label,'Действующая норма покрытия этой смены, уровень и допуск проверены отдельно. Это не назначение подмены.',workerRows,['no_fact','gap','fact']),auxiliary:true});
 }
 return {summary,cells,coverage,evidence};
}
export function leadershipSections(db,c,tree,f){
 const units=new Map(tree.units.filter(x=>!f.unit_id||f.unit_id===x.id).map(x=>[x.id,x.name])),sections=[];
 const row=(x,sub)=>({key:x.link.id,label:x.subject.display_name,person:x.subject.display_name,person_id:x.subject.person_id,unit_id:x.subject.unit_id,unit:units.get(x.subject.unit_id),date:x.link.valid_to,status:x.grant?'fact':'no_fact',
  detail:(x.expected===COMMERCIAL_AREA_ROLE?'Руководитель коммерческого подразделения':sub?'Начальник цеха':'Начальник смены')+' · '+(x.grant?'Подчинённость и рабочий доступ подтверждены':x.ambiguous?'Несколько ролей без единственного подтверждённого основания':'Подчинённость есть; нет единственного действующего рабочего доступа'),source:{type:'reporting',id:x.link.id},route:null});
 if(tree.spec.report==='LC81_TWI_PRODUCTION_HEAD')sections.push(section('production_leaders','Мои начальники цехов','Действующие прямые кадровые связи и штатный профиль. Только подтверждённый доступ открывает нижестоящие смены и отдельные области мастеров.',tree.subordinateHeads.filter(x=>units.has(x.subject.unit_id)).map(x=>row(x,true)),['no_fact','fact']));
 if(tree.spec.key==='commercial_director')sections.push(section('commercial_leaders','Руководители коммерческих подразделений','Явные связи через руководителей комплекса, склада или транспортного участка с отдельным подтверждённым рабочим доступом. График 5/2 не создаёт смену.',tree.commercialHeads.filter(x=>units.has(x.subject.unit_id)).map(x=>row(x,false)),['no_fact','fact']));
 if(tree.spec.branch==='production'){
  const masterRows=[],areaRows=[],areaStaff=[],areaSop=[],areaTraining=[];let complete=true,trainingComplete=true;
  for(const x of tree.productionMasters){
   const selected=x.areas.filter(g=>units.has(g.scope.unit_id));
   if(!selected.length)continue;
   const unit_id=selected[0].scope.unit_id;
   masterRows.push({key:x.subject.person_id,label:x.subject.display_name,person:x.subject.display_name,person_id:x.subject.person_id,unit_id,unit:units.get(unit_id),date:x.link.valid_to,status:'fact',detail:'Подтверждённая связь · отдельных областей в срезе: '+selected.length,source:{type:'reporting',id:x.link.id},route:null});
  }
  for(const [unit_id,group] of tree.productionAreas){
   if(!units.has(unit_id))continue;
   const unit=units.get(unit_id),entry=group[0],x=entry.master,grant=entry.grant;
   const cohort={kind:'area',id:unit_id,unit_id,label:unit,unit},accepted=[];let cohortComplete=true;
   if(group.length!==1){
    areaRows.push({key:unit_id,label:unit,unit_id,unit,person:null,date:null,status:'no_fact',detail:'Неоднозначное назначение руководителей участка; детализация ограничена',source:null,route:null});complete=false;trainingComplete=false;sections.push(activitySlice(db,c,f,cohort,[],false));continue;
   }
   areaRows.push({key:unit_id,label:unit,unit_id,unit,person:x.subject.display_name,person_id:x.subject.person_id,date:grant.valid_to,status:'fact',detail:'Самостоятельная область · подтверждённое назначение мастера; не смена цеха',source:{type:'area_grant',id:grant.id},route:null});
   const member=(id,on)=>{
    const p=current(db,id,on);
    if(!p||p.unit_id!==unit_id||branchAt(db,unit_id,on)?.kind!=='production')return null;
    const regime=confirmedRegime(db,p.id);
    return regime==='day_5_2'&&p.shift_id===null&&!p.shift_code||regime==='shift'&&shiftUnitAt(db,p.unit_id,p.shift_id,on)?{p,regime}:null;
   };
   const people=rows(db,"SELECT DISTINCT person_id FROM person_assignment WHERE unit_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[unit_id,c.day,c.day]);
   for(const r of people){
    const p=current(db,r.person_id,c.day);if(!p||p.unit_id!==unit_id){complete=false;trainingComplete=false;cohortComplete=false;continue}
    const m=member(p.person_id,c.day);if(!m)cohortComplete=false;
    areaStaff.push({key:p.id,label:p.display_name,person:p.display_name,person_id:p.person_id,unit_id,unit,date:null,status:m?'fact':'no_fact',detail:m?.regime==='day_5_2'?'График 5/2 · без смены':m?.regime==='shift'?'Подтверждённая смена участка':'Режим работы не подтверждён',source:{type:'employment',id:p.id},route:null});
   }
   // Only effective revisions in this exact area. Drafts, approval notes,
   // photos and step editing are not part of this management projection.
   for(const r of rows(db,"SELECT d.title,d.code,r.id,r.version_no,r.review_due FROM document d JOIN document_revision r ON r.document_id=d.id JOIN operation o ON o.id=d.operation_id WHERE d.kind='sop' AND d.archived=0 AND o.archived=0 AND o.unit_id=? AND r.state='effective' ORDER BY d.code,r.id",[unit_id])){
    areaSop.push({key:r.id,label:r.code+' · '+r.title,unit_id,unit,person:null,date:r.review_due,status:'effective',detail:'Действующая редакция '+r.version_no,source:{type:'sop',id:r.id},route:null});
   }
   for(const t of activityAssignments(db,'o.unit_id=?',[unit_id])){
    if(t.state==='cancelled'||t.state==='completed'&&!inPeriod(t.assigned_on,f)&&!inPeriod(t.due_on,f)&&!one(db,"SELECT id FROM training_session WHERE assignment_id=? AND substr(held_at,1,10) BETWEEN ? AND ? LIMIT 1",[t.id,f.from,f.to]))continue;
    const m=member(t.trainee_id,c.day),old=member(t.trainee_id,t.assigned_on);
    if(!m||!old||t.shift_id&&t.shift_id!==old.p.shift_id){trainingComplete=false;cohortComplete=false;continue}
    const pr=progressFor(db,t),resource=trainingAssignmentResource(db,t.id,c.day),op=one(db,'SELECT code,name FROM operation WHERE id=? AND unit_id=? AND archived=0',[t.operation_id,unit_id]);
    if(!op||!allLocal(resource,unit_id)||!pr.facts.every(q=>member(t.trainee_id,q.held_at.slice(0,10))&&allLocal(trainingAssignmentResource(db,t.id,c.day,[q.witness_id].filter(Boolean),q.held_at.slice(0,10)),unit_id))){trainingComplete=false;cohortComplete=false;continue}
    const lesson=lessonSchedule(db,t),due=lesson?.pending&&lesson.date<t.due_on?lesson.date:t.due_on,status=t.state!=='completed'&&due<c.day?'overdue':pr.intro?'fact':'no_fact';
    const record={key:t.id,label:op.code+' · '+op.name,unit_id,unit,person:m.p.display_name,person_id:m.p.person_id,date:due,deadline_open:t.state!=='completed',plan_on:lesson?.date||t.due_on,fact_on:pr.intro?completedOn(pr,pr.stages.filter(q=>!['support','followup'].includes(q.phase))):null,plan_closed:t.state==='completed'||pr.intro,status,detail:'Отдельная область · этапов '+pr.completed+'/'+pr.stages.length,source:{type:'training',id:t.id},route:null};
    areaTraining.push(record);accepted.push({assignment:t,record});
   }
   sections.push(activitySlice(db,c,f,cohort,accepted,cohortComplete));
  }
  sections.push(section('production_masters','Подчинённые мастера','Каждый человек учитывается один раз, независимо от количества подтверждённых областей; фильтр действует по доступным областям.',masterRows,['fact']));
  sections.push(section('production_areas','Закреплённые производственные области','Только действующие независимые назначения мастера через подтверждённую кадровую цепочку; отзыв не переносит доступ на другие подразделения.',areaRows,['no_fact','fact']));
  sections.push(section('production_area_staff','Сотрудники закреплённых областей','Точное текущее кадровое подразделение; режим 5/2 не создаёт смену. Только краткая проекция.',complete?areaStaff:null,['no_fact','fact']));
  sections.push(section('production_area_sop','Действующие СОП закреплённых областей','Только действующие редакции по точному подразделению, без черновиков, подписей и редактора.',complete?areaSop:null,['effective']));
  sections.push(section('production_area_training','Обучение закреплённых областей','Отдельно от сменной аналитики; только полные локальные основания, без личных оценок и заметок.',trainingComplete?areaTraining:null,['no_fact','overdue','fact']));
 }
 sections.push(section('shift_leaders','Мои начальники смен','Явные связи напрямую либо через подтверждённых руководителей в своей ветке. Замещение не подменяет штатное назначение.',tree.shiftHeads.filter(x=>units.has(x.subject.unit_id)).map(x=>row(x,false)),['no_fact','fact']));
 const shifts=[],training=[],members=[],matrixSummary=[],coverageSummary=[];let complete=true,matrixComplete=true;
 for(const group of tree.shifts){
  const scope=group[0].grant.scope;
  if(!units.has(scope.unit_id))continue;
  const shift=one(db,'SELECT id,name FROM work_shift WHERE id=? AND archived=0',[scope.shift_id]),binding=shiftUnitAt(db,scope.unit_id,scope.shift_id,c.day);
  if(!shift||!binding)continue;
  const unit=units.get(scope.unit_id),label=shift.name;
  const cohort={kind:'shift',id:binding.id,unit_id:scope.unit_id,shift_id:scope.shift_id,label,unit},accepted=[];let cohortComplete=true;
  if(group.length!==1){
   shifts.push({key:binding.id,label,unit_id:scope.unit_id,unit,person:null,date:binding.valid_to,status:'no_fact',detail:'Несколько действующих штатных начальников в выбранной цепочке; сводка смены ограничена',source:{type:'shift',id:binding.id},route:null});
   complete=false;matrixComplete=false;sections.push(activitySlice(db,c,f,cohort,[],false));continue;
  }
  const member=(id,on)=>{
   const p=current(db,id,on);
   return p&&p.unit_id===scope.unit_id&&p.shift_id===scope.shift_id&&confirmedRegime(db,p.id)==='shift'&&shiftUnitAt(db,p.unit_id,p.shift_id,on)?.id===binding.id&&leadershipUnitAllowed(db,tree.root,p.unit_id,tree.spec.branch,on)?p:null;
  };
  const people=rows(db,'SELECT DISTINCT person_id FROM person_assignment WHERE unit_id=? AND shift_id=? AND valid_from<=? AND coalesce(valid_to,\'9999-12-31\')>=?',[scope.unit_id,scope.shift_id,c.day,c.day]).flatMap(x=>{const p=member(x.person_id,c.day);if(!p)cohortComplete=false;return p?[p]:[]});
  shifts.push({key:binding.id,label,unit_id:scope.unit_id,unit,person:group[0].subject.display_name,date:binding.valid_to,status:'fact',detail:'Подтверждённая смена · сотрудников: '+people.length,source:{type:'shift',id:binding.id},route:null});
  if(cohortComplete){
   const matrix=shiftCompetency(db,c,cohort,binding,people,member);
   matrixSummary.push(matrix.summary);coverageSummary.push(...matrix.coverage);
   sections.push({...section('shift_matrix:'+binding.id,'Матрица компетенций · '+label+' · '+unit,'Утверждённый лист текущего месяца в точном составе смены либо явно обозначенные требования профессий при отсутствии листа. Цели, факты, Н/П, конфликты и допуски раздельно.',matrix.cells,['no_assignment','no_fact','gap','fact','not_applicable','conflict']),auxiliary:true});
   sections.push(...matrix.evidence);
  }else matrixComplete=false;
  const candidate=activityAssignments(db,'o.unit_id=?',[scope.unit_id]);
  for(const p of people){
   const records=candidate.filter(t=>t.trainee_id===p.person_id&&t.state!=='cancelled'&&(t.state!=='completed'||inPeriod(t.assigned_on,f)||inPeriod(t.due_on,f)||one(db,"SELECT id FROM training_session WHERE assignment_id=? AND substr(held_at,1,10) BETWEEN ? AND ? LIMIT 1",[t.id,f.from,f.to])));
   const included=[];
   for(const t of records){
    // Historical records in another shift or classification are not part of
    // this current shift cohort; never silently show their source data.
    if(!member(p.person_id,t.assigned_on)||t.shift_id&&t.shift_id!==scope.shift_id)continue;
    const pr=progressFor(db,t),resource=trainingAssignmentResource(db,t.id,c.day);
    if(!allLocal(resource,scope.unit_id)||!pr.facts.every(q=>member(p.person_id,q.held_at.slice(0,10))&&allLocal(trainingAssignmentResource(db,t.id,c.day,[q.witness_id].filter(Boolean),q.held_at.slice(0,10)),scope.unit_id))){complete=false;cohortComplete=false;continue}
    const op=one(db,'SELECT code,name FROM operation WHERE id=? AND unit_id=? AND archived=0',[t.operation_id,scope.unit_id]);
    if(!op){complete=false;cohortComplete=false;continue}
    const lesson=lessonSchedule(db,t),due=lesson?.pending&&lesson.date<t.due_on?lesson.date:t.due_on;
    const status=t.state!=='completed'&&due<c.day?'overdue':pr.intro?'fact':'no_fact';
    const record={key:t.id,label:op.code+' · '+op.name,unit_id:scope.unit_id,unit,person:p.display_name,person_id:p.person_id,date:due,deadline_open:t.state!=='completed',plan_on:lesson?.date||t.due_on,fact_on:pr.intro?completedOn(pr,pr.stages.filter(q=>!['support','followup'].includes(q.phase))):null,plan_closed:t.state==='completed'||pr.intro,status,detail:label+' · '+(pr.intro?'Вводная часть проведена':'Вводная часть не завершена')+' · этапов '+pr.completed+'/'+pr.stages.length,source:{type:'training',id:t.id},route:null};
    included.push(record);accepted.push({assignment:t,record});
   }
   training.push(...included);
   const state=!included.length?'no_assignment':included.some(x=>x.status==='overdue')?'overdue':included.some(x=>x.status==='no_fact')?'no_fact':'fact';
   members.push({key:p.id,label:p.display_name,person:p.display_name,person_id:p.person_id,unit_id:scope.unit_id,unit,date:null,status:state,detail:label+' · назначений в срезе: '+included.length,source:{type:'employment',id:p.id},route:null});
  }
  sections.push(activitySlice(db,c,f,cohort,accepted,cohortComplete));
 }
 sections.push(section('managed_shifts','Закреплённые смены','Только штатные сменные гранты подтверждённых подчинённых, один источник на смену. Не все смены подразделения.',shifts,['no_fact','fact']));
 sections.push(section('shift_staff','Сотрудники закреплённых смен','Текущая и датированная принадлежность к той же смене; отсутствие назначения только в выбранном срезе, не отсутствие навыка.',complete?members:null,['no_assignment','no_fact','overdue','fact']));
 sections.push(section('shift_training','Обучение по СОП в закреплённых сменах','Текущие открытые назначения и завершённые с основанием в периоде. Только точные источники, без личных оценок, заметок, подписей и чужих смен.',complete?training:null,['no_fact','overdue','fact']));
 sections.push(section('shift_matrix_summary','Свод матриц закреплённых смен','Цели и факты утверждённого месячного листа по каждой подтверждённой смене; без листа — требования профессии. Состав на дату листа и сегодня; участки 5/2 не включены.',matrixComplete?matrixSummary:null,['no_assignment','no_fact','gap','fact']));
 sections.push(section('shift_coverage','Квалификационное покрытие и резерв','Только зарегистрированные минимумы покрытия для точной смены. Подтверждённый резерв не означает назначенного или доступного по графику заместителя. Если норм нет, готовность не вычисляется.',matrixComplete?coverageSummary:null,['no_fact','gap','fact']));
 return sections;
}
