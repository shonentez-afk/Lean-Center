// LC9.3A: candidates from the canonical matrix, not a second plan or fact.
import {one,rows,isId} from '../../src/core/db.js';
import {matrixData} from '../../src/modules/training/domain.js';
import {currentStandard} from '../../src/modules/training/training-facts.js';
import {trainingResource,assessmentResource} from './read-policy.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,status,message)=>{if(!v)throw new PilotError(status,message)};
const required=['training.create','training.read','training.detail','matrix.read','skill.read','requirement.read','assessment.read','assessment.detail'];
const eligibleAccess=a=>!!a.personId&&required.every(k=>a.permissions.includes(k));
const unitResource=unit=>({data:{},self:null,units:[unit],assigned:[]});
const canUnit=(a,id)=>!!a.read('org.read',id)&&a.scope('matrix.read',id,unitResource(id))&&a.allows('training.create',id,unitResource(id));
const person=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
const PAGE=40;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
function candidate(db,a,p,s,c){
 if(!p.unit_id||p.id===a.personId||!s.operation_id||!c?.goal||!c.gap||c.fact?.observation_state==='not_applicable')return null;
 const goal=c.goal,fact=c.fact,r=trainingResource(db,s.operation_id,[p.id],a.day),pRead=person(a,p.id);
 if(!r||!pRead||!a.scope('matrix.read',p.id,r)||!a.allows('training.create',s.operation_id,r)||!a.allows('training.read',s.operation_id,r)||!a.read('skill.read',s.id)||!a.read('requirement.read',goal.id)||!a.read('scale.read',goal.scale_id))return null;
 const operation=a.read('operation.read',s.operation_id);
 if(!operation)return null;
 if(fact){
  const session=one(db,'SELECT * FROM assessment_session WHERE id=?',[fact.session_id]),resource=assessmentResource(db,session,a.day);
  // A restricted observation must not be reinterpreted as a missing one.
  if(!resource||!a.read('assessment.read',fact.session_id)||!a.scope('assessment.detail',fact.session_id,resource))return null;
 }
 const current=rows(db,"SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE d.kind='sop' AND d.operation_id=? AND d.archived=0 AND r.state='effective'",[s.operation_id]);
 if(current.length!==1)return null;
 const standard=currentStandard(db,current[0].id),sop=a.read('sop.read_effective',current[0].id);
 if(!standard?.source?.sha256||standard.state!=='effective'||standard.archived||!sop)return null;
 // Do not create a second active assignment, including one for an earlier
 // revision. If its details are outside the current scope, do not disclose it.
 if(one(db,"SELECT id FROM training_assignment WHERE trainee_id=? AND skill_id=? AND state IN('planned','in_progress')",[p.id,s.id]))return null;
 const actual=c.valid&&c.same&&c.revisionCurrent?fact.level:null;
 const reason=actual!==null?'Факт ниже цели':!fact?'Нет подтверждённой оценки':fact.observation_state!=='rated'?'Нет подтверждённого уровня':!c.valid?'Срок оценки истёк':!c.same?'Другая шкала оценки':'Требуется подтверждение по актуальной редакции СОП';
 if(a.matrixCandidateAllowed&&!a.matrixCandidateAllowed(p,s))return null;
 return {trainee_id:p.id,trainee:pRead.data.display_name,unit_id:p.unit_id,shift_id:p.shift_id??null,operation_id:s.operation_id,operation:operation.data.name,skill_id:s.id,skill:s.name,scale_id:goal.scale_id,target_level:goal.required_level,actual,reason,revision_id:standard.id,sop:sop.data.code+' · '+sop.data.title+' · v'+sop.data.version_no,basis:{day:a.day,requirement_id:goal.id,requirement_rev:goal.rev,assessment_id:fact?.session_id??null}};
}
export function matrixTrainingCandidates(db,a,unit=null,page=0){
 must(eligibleAccess(a),403,'Подбор обучения из матрицы недоступен');
 must((unit===null||isId(unit))&&Number.isSafeInteger(page)&&page>=0&&page<=10000,400,'Неверный фильтр матрицы');
 const units=rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>canUnit(a,x.id));
 must(units.length&&(!unit||units.some(x=>x.id===unit)),403,'Подразделение недоступно');
 const permitted=new Set(units.map(x=>x.id));
 const people=new Set(rows(db,"SELECT p.id,a.unit_id FROM person p JOIN person_assignment a ON a.id=(SELECT id FROM person_assignment x WHERE x.person_id=p.id AND x.valid_from<=? AND coalesce(x.valid_to,'9999-12-31')>=? ORDER BY x.valid_from DESC,id LIMIT 1) WHERE p.archived=0",[a.day,a.day]).filter(p=>permitted.has(p.unit_id)&&(!unit||p.unit_id===unit)&&p.id!==a.personId&&person(a,p.id)).map(p=>p.id));
 const m=matrixData(db,a.day,{personIds:people,skillFilter:s=>!!s.operation_id&&!!a.read('skill.read',s.id)});
 const candidates=[];
 for(const p of m.people)for(const s of m.skills){
  const row=candidate(db,a,p,s,m.cells.get(p.id+':'+s.id));if(row)candidates.push(row);
 }
 const index=Math.min(page,Math.max(0,Math.ceil(candidates.length/PAGE)-1));
 return {day:a.day,units,unit_id:unit,page:index,page_size:PAGE,total:candidates.length,items:candidates.slice(index*PAGE,(index+1)*PAGE)};
}
export function validateMatrixTrainingBasis(db,a,input){
 must(eligibleAccess(a),403,'Подбор обучения из матрицы недоступен');
 const b=input.matrix_basis;
 must(exact(b,['day','requirement_id','requirement_rev','assessment_id'])&&b.day===a.day&&isId(b.requirement_id)&&Number.isSafeInteger(b.requirement_rev)&&b.requirement_rev>0&&(b.assessment_id===null||isId(b.assessment_id))&&isId(input.trainee_id)&&isId(input.skill_id),409,'Основание матрицы изменилось; обновите подбор');
 const m=matrixData(db,a.day,{personIds:new Set([input.trainee_id]),skillFilter:s=>s.id===input.skill_id});
 const p=m.people[0],s=m.skills[0],row=p&&s&&canUnit(a,p.unit_id)&&candidate(db,a,p,s,m.cells.get(p.id+':'+s.id));
 must(row&&row.basis.requirement_id===b.requirement_id&&row.basis.requirement_rev===b.requirement_rev&&row.basis.assessment_id===b.assessment_id&&row.operation_id===input.operation_id&&row.revision_id===input.revision_id&&row.scale_id===input.scale_id&&row.target_level===input.target_level,409,'Основание матрицы изменилось или недоступно; обновите подбор');
 return { ...row.basis, reason:row.reason, actual:row.actual };
}
