// Shared read-only competency projection. Each caller supplies its own
// already-authorized current roster and dated membership predicate.
// No generic matrix or assessment grants are created here.
import {one,rows} from '../../src/core/primitives.js';
import {trainingAssignmentResource,assessmentResource} from './read-policy.mjs';
import {matrixData} from '../../src/modules/training/domain.js';
import {matrixFromRecord,matrixProjection} from '../../src/modules/training/matrix-view.js';
import {currentMonthlyMatrixId} from './lc9-training-planning.mjs';
const section=(id,title,basis,items,states)=>({id,title,basis,items,states});
const allLocal=(r,unit)=>!!r&&r.units.length>0&&r.units.every(x=>x===unit)&&(!r.participantUnits||r.participantUnits.length>0&&r.participantUnits.every(x=>x===unit));
export function shiftCompetency(db,c,cohort,binding,people,member,trainingAllowed=null){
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
  const ok=!!t&&t.trainee_id===person&&operations.has(t.operation_id)&&!!revision&&(!t.enrollment_id||enrollment?.trainee_id===person)&&!!member(person,t.assigned_on)&&(!t.shift_id||t.shift_id===shift_id)&&!!t.source_sha256&&allLocal(trainingAssignmentResource(db,t.id,day),unit_id)&&(!trainingAllowed||trainingAllowed(t.id,person));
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
   skill_id:skill.id,person_code:p.employee_code,actual,target,admission,fact_visible:visible,applicability,goal_basis:sheet?'monthly':'profession',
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
 return {summary,cells,coverage,evidence,skills:native.skills.filter(k=>cells.some(x=>x.skill_id===k.id)),sheetPeople:sheetPeople.map(r=>r.person_id)};
}
