// LC9.3A: candidates from the canonical matrix, not a second plan or fact.
import {createHash} from 'node:crypto';
import {one,rows,isId,canonical} from '../../src/core/db.js';
import {matrixFromRecord,matrixProjection,sliceMatrixProjection} from '../../src/modules/training/matrix-view.js';
import {matrixData} from '../../src/modules/training/domain.js';
import {currentStandard} from '../../src/modules/training/training-facts.js';
import {trainingResource,assessmentResource,matrixResource,developmentResource,trainingAssignmentResource} from './read-policy.mjs';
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
// Monthly planning always uses a single approved native sheet. Its current
// facts and goals are projected by the same calculation used on screen.
const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
function monthlyEmployment(db,id,on){
 if(!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;
 const r=rows(db,"SELECT id,rev,unit_id,profession_id,position_id,shift_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[id,on,on]);
 return r.length===1?r[0]:null;
}
export function canPlanMonthly(a,v){
 return eligibleAccess(a)&&a.permissions.includes('matrix.detail')&&!v.view?.filtered&&v.state==='active'&&v.monthly===a.day.slice(0,7)&&canUnit(a,v.unit_id);
}
export function currentMonthlyMatrixId(db,unit,day){
 return exists(db,'lc9_matrix_period')?one(db,"SELECT p.matrix_id FROM lc9_matrix_period p JOIN competency_matrix m ON m.id=p.matrix_id WHERE p.unit_id=? AND p.month=? AND m.unit_id=p.unit_id AND m.state='active' AND substr(m.code,1,5)='LC9M:'",[unit,day.slice(0,7)])?.matrix_id??null:null;
}
export function monthlyMatrixTrainingContext(db,a,id){
 const restricted=typeof a.monthlySelection==='function';
 must(eligibleAccess(a)&&(restricted||a.permissions.includes('matrix.detail')),403,'Потребности месячной матрицы недоступны');
 must(isId(id)&&exists(db,'lc9_matrix_period')&&exists(db,'lc9_matrix_period_version')&&(restricted||a.read('matrix.read',id)),404,'Месячная матрица недоступна');
 const raw=one(db,"SELECT * FROM competency_matrix WHERE id=? AND state='active' AND substr(code,1,5)='LC9M:'",[id]);
 const period=raw&&one(db,'SELECT id,unit_id,month,rev FROM lc9_matrix_period WHERE matrix_id=?',[id]),version=period&&one(db,'SELECT membership_json FROM lc9_matrix_period_version WHERE matrix_id=? AND period_id=?',[id,period.id]);
 must(raw&&period&&version&&period.month===a.day.slice(0,7)&&period.unit_id===raw.unit_id,409,'Выберите действующую матрицу текущего месяца');
 const full=matrixFromRecord(raw);
 const selected=restricted?a.monthlySelection(id):null;
 if(!restricted){
  const resource=matrixResource(db,full.unit_id,full.roster,full.columns,a.day,full.base_on);
  must(resource&&canUnit(a,full.unit_id)&&a.allows('matrix.detail',id,resource),403,'Месячная матрица недоступна');
 }else must(selected?.m.id===id&&selected.m.unit_id===a.shiftAuthority?.unit_id,404,'Месячная матрица недоступна в выбранной смене');
 const m=restricted?{...full,roster:selected.people,columns:selected.columns}:full;
 const pinned=new Map(JSON.parse(version.membership_json).map(r=>[r.person_id,r]));
 const people=new Set(m.roster.map(r=>r.person_id)),skills=new Set(m.columns.map(c=>c.skill_id));
 const domain=matrixData(db,a.day,{personIds:people,skillFilter:s=>skills.has(s.id)}),skillsById=new Map(domain.skills.map(s=>[s.id,s]));
 const fullProjection=matrixProjection(db,full,a.day),projection=restricted?sliceMatrixProjection(m,fullProjection,people):fullProjection,employment=new Map(m.roster.map(r=>[r.person_id,monthlyEmployment(db,r.person_id,a.day)]));
 const open=new Map();
 for(const r of rows(db,"SELECT id,trainee_id,skill_id FROM training_assignment WHERE state IN('planned','in_progress')")){
  if(!people.has(r.trainee_id)||!skills.has(r.skill_id))continue;
  const key=r.trainee_id+':'+r.skill_id;if(!open.has(key))open.set(key,[]);open.get(key).push(r.id);
 }
 const goals=new Map();
 for(const r of rows(db,"SELECT g.id,g.skill_id,g.target_json,g.due_on,p.id plan_id,p.rev plan_rev,p.person_id FROM development_goal g JOIN development_plan p ON p.id=g.plan_id WHERE p.state='active' AND g.state='open' AND p.start_on<=? AND g.due_on<=? AND g.skill_id IS NOT NULL ORDER BY g.id",[a.day,m.target_on])){
  if(!people.has(r.person_id)||!skills.has(r.skill_id))continue;
  const target=JSON.parse(r.target_json);if(target.scale_id!==m.scale_id||![1,2,3,4].includes(target.target_level))continue;
  const key=r.person_id+':'+r.skill_id;if(!goals.has(key))goals.set(key,[]);goals.get(key).push({id:r.id,plan_id:r.plan_id,plan_rev:r.plan_rev,due_on:r.due_on,target_level:target.target_level});
 }
 return {m,period,pinned,domain,skillsById,projection,employment,open,goals};
}
function monthlyRow(db,a,ctx,p,col){
 const {m,period,projection,domain}=ctx,key=p.person_id+':'+col.skill_id,x=projection.cells.get(key);
 if(!x||x.applicability?.status==='exclude'||x.applicability?.status!=='conflict'&&(x.targetLevel===null||x.actual!==null&&x.actual>=x.targetLevel))return null;
 const pRead=person(a,p.person_id);if(!pRead)return null;
 const s=ctx.skillsById.get(col.skill_id),current=ctx.employment.get(p.person_id),pin=ctx.pinned.get(p.person_id),raw=domain.cells.get(key);
 const base={trainee_id:p.person_id,trainee:pRead.data.display_name,unit_id:m.unit_id,shift_id:current?.shift_id??null,skill_id:col.skill_id,skill:col.title,scale_id:m.scale_id,target_level:x.targetLevel,actual:x.actual,need:x.need,applicability:x.applicability?.status??null};
 const blocked=(status,reason)=>({...base,status,reason});
 if(x.applicability?.status==='conflict')return blocked('conflict','Конфликт применимости: пересмотрите правила, цель и открытое обучение');
 if(ctx.open.has(key)){
  const readable=ctx.open.get(key).some(id=>{const r=trainingAssignmentResource(db,id,a.day);return r&&(a.shiftAuthority?a.shiftLocalAssignment?.(id):a.read('training.read',id)&&a.scope('training.detail',id,r))});
  return readable?blocked('assigned','Уже есть открытое назначение; используйте существующий план'):blocked('review','Нет доступного основания для нового назначения');
 }
 if(!current||current.unit_id!==m.unit_id||pin?.membership_id!==current.id||pin.profession_id!==current.profession_id||pin.position_id!==current.position_id||pin.shift_id!==current.shift_id)return blocked('review','Изменился кадровый состав; пересмотрите месячный лист');
 if(!s?.operation_id||!col.document_id)return blocked('general','Общий навык: требуется отдельный способ развития, не назначение TWI по СОП');
 if(p.person_id===a.personId)return blocked('review','Собственное обучение назначает другой уполномоченный сотрудник');
 if(a.matrixCandidateAllowed&&!a.matrixCandidateAllowed({id:p.person_id},s))return blocked('review','Не подтверждена организационная область планирования');
 const r=trainingResource(db,s.operation_id,[p.person_id],a.day),op=a.read('operation.read',s.operation_id);
 if(!r||!op||op.data.unit_id!==m.unit_id||!a.scope('matrix.read',p.person_id,r)||!a.allows('training.create',s.operation_id,r)||!a.allows('training.read',s.operation_id,r)||!a.read('skill.read',s.id)||!a.read('scale.read',m.scale_id))return blocked('review','Недостаточно доступных оснований для назначения');
 const requirement=x.required!==null?raw?.goal:null,personal=ctx.goals.get(key)||[];
 if(x.required!==null&&(!requirement||!a.read('requirement.read',requirement.id)))return blocked('review','Нормативное основание недоступно');
 if(personal.some(g=>{const plan=one(db,'SELECT * FROM development_plan WHERE id=?',[g.plan_id]),resource=developmentResource(db,plan,a.day);return !resource||!(a.monthlyGoalAllowed?a.monthlyGoalAllowed(plan,resource):a.read('development.read',g.plan_id)&&a.scope('development.detail',g.plan_id,resource))}))return blocked('review','Персональная цель недоступна');
 const fact=x.fact;
 if(fact){
  const session=one(db,'SELECT * FROM assessment_session WHERE id=?',[fact.session_id]),resource=session&&assessmentResource(db,session,a.day);
  if(!resource||!a.read('assessment.read',fact.session_id)||!a.scope('assessment.detail',fact.session_id,resource))return blocked('review','Источник оценки недоступен');
  if(fact.observation_state==='not_applicable')return blocked('review','Последняя оценка: неприменимо; уточните основание перед назначением');
 }
 const revisions=rows(db,"SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE d.id=? AND d.kind='sop' AND d.operation_id=? AND d.archived=0 AND o.unit_id=? AND o.archived=0 AND r.state='effective'",[col.document_id,s.operation_id,m.unit_id]);
 const standard=revisions.length===1&&currentStandard(db,revisions[0].id),sop=standard&&a.read('sop.read_effective',standard.id);
 if(!standard?.source?.sha256||standard.state!=='effective'||standard.archived||!sop)return blocked('review','Нет однозначной доступной действующей редакции выбранного СОП');
 const basis={kind:'monthly',day:a.day,matrix_id:m.id,matrix_rev:m.rev,period_id:period.id,period_rev:period.rev,token:digest({scope:a.shiftAuthority?.grant_id??null,person:p.person_id,employment:current,column:[col.skill_id,col.document_id],revision:standard.id,source:standard.source.sha256,actual:x.actual,target:x.targetLevel,need:x.need,applicability:x.applicability??null,requirement:requirement?[requirement.id,requirement.rev]:null,personal,fact:fact?[fact.session_id,fact.observation_state,fact.level,fact.scale_id,fact.standard_revision_id,fact.valid_until,fact.recorded_at]:null})};
 return {...base,status:'ready',operation_id:s.operation_id,operation:op.data.name,skill:s.name,revision_id:standard.id,sop:sop.data.code+' · '+sop.data.title+' · v'+sop.data.version_no,reason:x.actual===null?'Нет сопоставимого подтверждённого факта: '+(x.reason||'не оценено'):'Факт ниже цели месячного листа',basis};
}
export function monthlyMatrixNeeds(db,a,id,page=0){
 must(Number.isSafeInteger(page)&&page>=0&&page<=10000,400,'Неверная страница потребностей');
 const ctx=monthlyMatrixTrainingContext(db,a,id),items=[],counts={ready:0,assigned:0,conflict:0,review:0,general:0,excluded:ctx.projection.total.excluded??0};
 for(const p of ctx.m.roster)for(const col of ctx.m.columns){const r=monthlyRow(db,a,ctx,p,col);if(r){items.push(r);counts[r.status]++}}
 const index=Math.min(page,Math.max(0,Math.ceil(items.length/PAGE)-1));
 return {matrix_id:id,month:ctx.period.month,version:ctx.m.version_no,unit_id:ctx.m.unit_id,day:a.day,counts,page:index,page_size:PAGE,total:items.length,items:items.slice(index*PAGE,(index+1)*PAGE)};
}
function validateMonthlyBasis(db,a,input){
 const b=input.matrix_basis;
 must(exact(b,['kind','day','matrix_id','matrix_rev','period_id','period_rev','token'])&&b.kind==='monthly'&&b.day===a.day&&isId(b.matrix_id)&&isId(b.period_id)&&Number.isSafeInteger(b.matrix_rev)&&Number.isSafeInteger(b.period_rev)&&typeof b.token==='string'&&/^[0-9a-f]{64}$/.test(b.token),409,'Основание месячной матрицы изменилось; обновите подбор');
 const ctx=a.monthlyTrainingContext?.m.id===b.matrix_id?a.monthlyTrainingContext:monthlyMatrixTrainingContext(db,a,b.matrix_id),p=ctx.m.roster.find(r=>r.person_id===input.trainee_id),c=ctx.m.columns.find(r=>r.skill_id===input.skill_id);
 const on=input.assigned_on??a.day,row=p&&c&&monthlyRow(db,a,ctx,p,c),start=monthlyEmployment(db,input.trainee_id,on);
 must(row?.status==='ready'&&canonical(row.basis)===canonical(b)&&row.operation_id===input.operation_id&&row.revision_id===input.revision_id&&row.scale_id===input.scale_id&&row.target_level===input.target_level&&on>=a.day&&on<=ctx.m.target_on&&start?.id===ctx.employment.get(input.trainee_id)?.id&&start?.unit_id===ctx.m.unit_id,409,'Основание месячной матрицы изменилось или недоступно; обновите подбор');
 const key=p.person_id+':'+c.skill_id,x=ctx.projection.cells.get(key),g=x.required!==null?ctx.domain.cells.get(key)?.goal:null;
 return {...row.basis,actual:row.actual,reason:row.reason,target_level:row.target_level,revision_id:row.revision_id,assessment_id:x.fact?.session_id??null,requirement_id:g?.id??null,personal_goal_ids:(ctx.goals.get(key)||[]).map(g=>g.id)};
}
export function validateMatrixTrainingBasis(db,a,input){
 if(input?.matrix_basis?.kind==='monthly')return validateMonthlyBasis(db,a,input);
 must(eligibleAccess(a),403,'Подбор обучения из матрицы недоступен');
 const b=input.matrix_basis;
 must(exact(b,['day','requirement_id','requirement_rev','assessment_id'])&&b.day===a.day&&isId(b.requirement_id)&&Number.isSafeInteger(b.requirement_rev)&&b.requirement_rev>0&&(b.assessment_id===null||isId(b.assessment_id))&&isId(input.trainee_id)&&isId(input.skill_id),409,'Основание матрицы изменилось; обновите подбор');
 const m=matrixData(db,a.day,{personIds:new Set([input.trainee_id]),skillFilter:s=>s.id===input.skill_id});
 const p=m.people[0],s=m.skills[0],row=p&&s&&canUnit(a,p.unit_id)&&candidate(db,a,p,s,m.cells.get(p.id+':'+s.id));
 must(row&&row.basis.requirement_id===b.requirement_id&&row.basis.requirement_rev===b.requirement_rev&&row.basis.assessment_id===b.assessment_id&&row.operation_id===input.operation_id&&row.revision_id===input.revision_id&&row.scale_id===input.scale_id&&row.target_level===input.target_level,409,'Основание матрицы изменилось или недоступно; обновите подбор');
 return { ...row.basis, reason:row.reason, actual:row.actual };
}
