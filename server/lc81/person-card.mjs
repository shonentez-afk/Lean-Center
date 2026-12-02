// Every section is independently authorized using existing projections.
import {rows,one,isId} from '../../src/core/db.js';
import {trainingAssignmentResource,matrixResource,assessmentResource} from './read-policy.mjs';
import {competenceRevisionCurrent} from '../../src/modules/training/revision-impact.js';
import {latestQualification,isCurrentStandard,admissionStatus} from '../../src/modules/training/domain.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {personnelView} from './personnel-commands.mjs';
import {scheduleView} from './center-commands.mjs';
import {roiView} from './roi-commands.mjs';
import {competencyView} from './competency-commands.mjs';
import {developmentView} from './development-commands.mjs';
import {qualityView} from './quality-commands.mjs';
import {mentorView} from './mentor-commands.mjs';
import {canReadRetraining} from './training-registers.mjs';
import {evaluationAccess} from './sop-evaluation-commands.mjs';
import {PilotError} from '../lc74-store.mjs';
const sections=[
 ['employment.read','person_assignment','person_id','Кадровые назначения'],
 ['role_assignment.read','role_assignment','person_id','История бизнес-ролей'],
 ['training.read','training_assignment','trainee_id','Назначения обучения'],
 ['training.read','training_assignment','mentor_id','Проведение обучения'],
 ['authorization.read','mentor_authorization','person_id','Полномочия по операциям'],
 ['development.read','development_plan','person_id','Планы развития'],
 ['assessment.read','assessment_session','person_id','Оценки компетенций и практики'],
 ['assessment.read','assessment_session','evaluator_id','Проведённые оценки'],
 ['task.read','action_item','owner_id','Задачи и мероприятия'],
 ['task.read','action_item','subject_id','Мероприятия по развитию сотрудника'],
 ['audit.read','audit_session','mentor_id','Аудиты'],
 ['audit.read','audit_session','auditor_id','Проведённые аудиты'],
 ['self.read','mentor_self_evaluation','person_id','Самооценки инструктора'],
 ['calendar.read','schedule_event','owner_id','Плановые аудиты и оценки'],
 ['roi.read','economic_effect','owner_id','Карточки экономического эффекта']
];
// A dedicated self projection, not permission to read a department matrix.
function ownCompetences(db,a,id){
 if(a.personId!==id||!a.permissions.includes('person.read_card'))return null;
 const employment=one(db,"SELECT profession_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=? ORDER BY valid_from DESC,id LIMIT 1",[id,a.day,a.day]);
 if(!employment)return [];
 const goals=rows(db,"SELECT r.* FROM role_requirement r JOIN skill s ON s.id=r.skill_id WHERE r.profession_id=? AND r.valid_from<=? AND coalesce(r.valid_to,'9999-12-31')>=? AND s.archived=0",[employment.profession_id,a.day,a.day]);
 const known=rows(db,"SELECT DISTINCT i.skill_id FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id WHERE s.person_id=? AND s.state='confirmed' AND substr(s.assessed_at,1,10)<=?",[id,a.day]);
 const targets=new Map(goals.map(g=>[g.skill_id,g])),native=isCleanLc9(db);
 // Exact own training links, checked independently of assessment access.
 const visibleTraining=t=>{
  const r=trainingAssignmentResource(db,t.id,a.day);
  return !!r&&!!a.read('training.read',t.id)&&a.allows('training.detail',t.id,r);
 };
 const planned=native?rows(db,"SELECT id,skill_id,state,target_level,scale_id,due_on,approval_json FROM training_assignment WHERE trainee_id=? AND source_sha256 IS NOT NULL AND state IN('planned','in_progress') AND assigned_on<=? ORDER BY due_on,id",[id,a.day]).filter(visibleTraining):[];
 const result=[];
 for(const skillId of new Set([...targets.keys(),...known.map(x=>x.skill_id),...planned.map(x=>x.skill_id)])){
  const s=one(db,'SELECT name,operation_id FROM skill WHERE id=? AND archived=0',[skillId]);if(!s)continue;
  const goal=targets.get(skillId),fact=latestQualification(db,id,skillId,a.day),session=fact&&one(db,'SELECT * FROM assessment_session WHERE id=?',[fact.session_id]),resource=session&&assessmentResource(db,session,a.day);
  const visible=fact&&resource&&a.read('assessment.read',fact.session_id)&&a.allows('assessment.detail',fact.session_id,resource);
  const active=planned.filter(x=>x.skill_id===skillId);
  if(!goal&&!visible&&!active.length)continue;
  const state=!fact?'Нет оценки':!visible?'Оценка недоступна':fact.observation_state==='not_observed'?'Не наблюдалось':fact.observation_state==='not_applicable'?'Неприменимо':fact.valid_until&&fact.valid_until<a.day?'Срок оценки истёк':goal&&goal.scale_id!==fact.scale_id?'Другая шкала':s.operation_id&&!competenceRevisionCurrent(db,fact.standard_revision_id,a.day)?'Прежняя редакция СОП':s.operation_id&&!isCurrentStandard(db,fact.standard_revision_id)?'Подтверждён · эквивалентная редакция':'Подтверждён';
  const row={skill:s.name,target:goal?.required_level??null,actual:visible&&fact.observation_state==='rated'?fact.level:null,state,assessed_on:visible?fact.assessed_at.slice(0,10):null,assessment_id:visible?fact.session_id:null};
  if(native){
   // A professional requirement takes precedence. Do not select one
   // of several conflicting training goals as though it were authoritative.
   const approved=active.filter(t=>t.approval_json),plans=approved.length?approved:active;
   const uniqueTargets=new Set(plans.map(t=>t.scale_id+':'+t.target_level));
   const previous=!active.length&&visible&&fact.assignment_id?one(db,"SELECT id,target_level,scale_id FROM training_assignment WHERE id=? AND trainee_id=? AND skill_id=?",[fact.assignment_id,id,skillId]):null;
   const planTarget=goal?null:uniqueTargets.size===1?plans[0]:previous&&visibleTraining(previous)?previous:null;
   row.target=goal?.required_level??planTarget?.target_level??null;
   row.target_source=goal?'Требование профессии':planTarget?'Цель назначения обучения':null;
   const scale=goal?.scale_id??planTarget?.scale_id??null;
   const applicable=visible&&fact.observation_state==='not_applicable';
   const current=visible&&fact.observation_state==='rated'&&(!fact.valid_until||fact.valid_until>=a.day)&&(!s.operation_id||competenceRevisionCurrent(db,fact.standard_revision_id,a.day))&&(!scale||fact.scale_id===scale);
   row.training=active.map(t=>({id:t.id,due_on:t.due_on,target:t.target_level,approved:!!t.approval_json}));
   row.next_step=active.length?'Открыть назначенное обучение':applicable?'Не применяется':row.target===null?'Цель не установлена':!current||row.actual<row.target?'Требуется развитие · в доступных записях обучение не назначено':goal?'Требование выполнено':'Цель достигнута';
   // An independent admission decision is never recalculated from a target gap.
   row.admission=null;
   if(s.operation_id&&a.permissions.includes('training.detail')){
    const ad=admissionStatus(db,id,s.operation_id,a.day);
    row.admission=ad.record?(visibleTraining({id:ad.record.assignment_id})?ad.status:null):ad.status;
   }
  }
  result.push(row);
 }
 return result.sort((x,y)=>x.skill.localeCompare(y.skill,'ru'));
}
export function personCard(db,a,id,canRead,{libraryRead=(action,id)=>a.read(action,id),canTwiReport=false,canPlan=false}={}){
 const person=isId(id)&&canRead(id)&&(a.read('person.read_directory',id)||a.read('person.read_basic',id));
 if(!person)throw new PilotError(404,'Карточка сотрудника недоступна');
 const result=[];
 const relatedRevisions=new Set();
 for(const [action,table,key,title] of sections){
  if(!a.permissions.includes(action))continue;
  const items=rows(db,'SELECT id FROM '+table+' WHERE '+key+'=? ORDER BY id',[id]).flatMap(({id})=>{const v=a.read(action,id);if(!v)return [];
   if(action==='training.read'){
    const row=one(db,'SELECT mentor_id,operation_id,sop_revision_id,assigned_on FROM training_assignment WHERE id=?',[id]),resource=trainingAssignmentResource(db,id,a.day);
    const can_detail=!!resource&&a.allows('training.detail',id,resource),mentor=row&&(a.read('person.read_directory',row.mentor_id)||a.read('person.read_basic',row.mentor_id))?.data.display_name;
    const sop=row&&(libraryRead('sop.read_history',row.sop_revision_id)||libraryRead('sop.read_effective',row.sop_revision_id))?.data;
    if(sop)relatedRevisions.add(sop.revision_id);
    return [{...v.data,assigned_on:row?.assigned_on,operation_name:a.read('operation.read',v.data.operation_id)?.data.name??(can_detail?one(db,'SELECT name FROM operation WHERE id=?',[v.data.operation_id])?.name:null),mentor_name:mentor??(can_detail?one(db,'SELECT display_name FROM person WHERE id=?',[row?.mentor_id])?.display_name:null),sop_label:sop?sop.code+' · '+sop.title+' · v'+sop.version_no:null,can_detail,can_sop:!!sop}];
   }
   return [['employment.read','role_assignment.read'].includes(action)?personnelView(db,a,action,v.data):action==='calendar.read'?scheduleView(db,a,v.data):action==='roi.read'?roiView(db,a,v.data):action==='assessment.read'?competencyView(db,a,action,v.data):action==='development.read'?developmentView(db,a,action,v.data):['audit.read','self.read','task.read'].includes(action)?qualityView(db,a,action,v.data):action==='authorization.read'?mentorView(db,a,action.split('.')[0],v.data):v.data]});
  result.push({action,title,items});
 }
 if(a.permissions.includes('matrix.read')){
  const matrices=rows(db,'SELECT id,roster_json,columns_json,unit_id,base_on FROM competency_matrix ORDER BY code,version_no DESC').filter(x=>JSON.parse(x.roster_json).some(r=>r.person_id===id)).flatMap(x=>{const v=a.read('matrix.read',x.id);return v?[{...v.data,can_detail:a.allows('matrix.detail',x.id,matrixResource(db,x.unit_id,JSON.parse(x.roster_json),JSON.parse(x.columns_json),a.day,x.base_on))}]:[]});
  result.push({action:'matrix.read',title:'Матрицы компетенций',items:matrices});
 }
 if(a.permissions.includes('sop.evaluation.read')){
  const items=rows(db,'SELECT id,evaluated_on FROM sop_evaluation WHERE actor_id=? ORDER BY evaluated_on DESC,id',[id]).filter(x=>evaluationAccess(db,a,'sop_evaluation',x.id)).map(x=>({...x,kind:'sop_evaluation'}));
  const weighted=rows(db,"SELECT id,substr(occurred_at,1,10) evaluated_on FROM change_event WHERE entity_type='sop_stage43_checklist' AND json_extract(payload_json,'$.actor_id')=? ORDER BY occurred_at DESC,id",[id]).filter(x=>evaluationAccess(db,a,'weighted_sop',x.id)).map(x=>({...x,kind:'weighted_sop'}));
  result.push({action:'sop.evaluation.read',title:'Проведённые оценки СОП',items:[...items,...weighted]});
 }
 // Author links and training-source links use the same individually
 // authorized library projection; no hidden revision IDs or counts.
 for(const x of rows(db,'SELECT id FROM document_revision WHERE author_id=?',[id]))relatedRevisions.add(x.id);
 const sopItems=[...relatedRevisions].flatMap(rid=>{const s=libraryRead('sop.read_history',rid)||libraryRead('sop.read_effective',rid);return s?[s.data]:[]});
 const frvItems=rows(db,'SELECT id FROM frv_study WHERE author_id=? ORDER BY observed_at DESC,id',[id]).flatMap(x=>{const f=libraryRead('frv.read',x.id);return f?[f.data]:[]});
 if(sopItems.length)result.push({action:'sop.read_history',title:'Связанные редакции СОП',items:sopItems});
 if(frvItems.length)result.push({action:'frv.read',title:'Исследования ФРВ сотрудника',items:frvItems});
 const current=result.find(s=>s.action==='employment.read')?.items.find(x=>x.state==='Действует'),roles=(result.find(s=>s.action==='role_assignment.read')?.items||[]).filter(x=>x.state==='Действует'&&x.role).map(x=>x.role);
 return {person:{...person.data,...(current?.shift?{shift:current.shift}:{}),roles:[...new Set(roles)]},sections:result,own_competences:ownCompetences(db,a,id),day:a.day,can_create_training:!!a.personId&&a.personId!==id&&a.permissions.includes('training.create'),can_calendar:a.permissions.includes('calendar.read'),can_plan:canPlan,can_twi_report:canTwiReport,can_journal:['training.read','training.detail','sop.read_history','operation.read','org.read'].every(k=>a.permissions.includes(k)),can_retraining:canReadRetraining(db,a)};
}
