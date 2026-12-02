import {REVISION_TITLE_SQL} from '../library/revision-title.js';
// Corporate appendix 7: roster rows, ordered SOP columns and dated totals.
// Blank/unconfirmed is not a zero. Planning never grants a qualification.
import {rows,one,canonical,invariant} from '../../core/db.js';
import {matrixData} from './domain.js';
import {matrixApplicability,activeTrainingPairs,applyCellApplicability} from './matrix-applicability.js';
import {directoryPeople} from '../master-data/people-directory.js';
import {personalTargets} from './corporate-forms.js';
import {configureMatrixPrint,printTextHeight} from './print-layout.js';
export const LEVEL_COLORS={1:'D9E2F3',2:'FFFF00',3:'FFD966',4:'FF7C80'};
export const LEVEL_TEXT={1:'Обучен',2:'Выполняет работу самостоятельно',3:'Выполняет работу мастерски',4:'Инструктор-наставник'};
export const matrixKey=(p,s)=>p+':'+s;
function matrixEnterpriseRef(db,unitId){
 const roots=rows(db,`WITH RECURSIVE parents(id,parent_id,kind,name) AS (
  SELECT id,parent_id,kind,name FROM org_unit WHERE id=?
  UNION SELECT u.id,u.parent_id,u.kind,u.name FROM org_unit u JOIN parents p ON u.id=p.parent_id
 ) SELECT id,name FROM parents WHERE parent_id IS NULL AND kind='Предприятие'`,[unitId]);
 return roots.length===1?roots[0]:null;
}
// Archived metadata is only taken from the frozen slice. Never infer the
// historic enterprise name from a later organization rename or move.
export function matrixEnterpriseLabel(db,config,snapshot,canRead){
 if(!config.code?.startsWith('LC9M:'))return null;
 const ref=config.state==='retired'?snapshot?.enterprise:matrixEnterpriseRef(db,config.unit_id);
 return ref&&canRead(ref.id)?ref.name:null;
}
export function matrixRoster(db,day,unit='',shift='',profession=''){
 const units=new Set(unit?rows(db,'WITH RECURSIVE scope(id) AS (SELECT ? UNION SELECT u.id FROM org_unit u JOIN scope s ON u.parent_id=s.id) SELECT id FROM scope',[unit]).map(x=>x.id):[]);
 const assigned=rows(db,"SELECT a.* FROM person_assignment a WHERE a.id=(SELECT id FROM person_assignment b WHERE b.person_id=a.person_id AND b.valid_from<=? AND coalesce(b.valid_to,'9999-12-31')>=? ORDER BY b.valid_from DESC,b.id LIMIT 1)",[day,day]);
 const assignments=new Map(assigned.map(a=>[a.person_id,a]));
 return directoryPeople(db,day).filter(p=>{const a=assignments.get(p.id);return a&&(!unit||units.has(a.unit_id))&&(!shift||a.shift_id===shift)&&(!profession||a.profession_id===profession)}).map(p=>({person_id:p.id,name:p.display_name,position:p.position,instructor:p.roles.some(x=>['instructor','mentor'].includes(x.kind)||[x.code,x.name].some(v=>['internal_trainer','internal trainer','внутренний тренер','вт'].includes(String(v).toLocaleLowerCase('ru-RU').trim().replaceAll('-','_'))))}));
}
export function columnChoices(db,unit='',workplace='',category=''){
 const units=new Set(unit?rows(db,'WITH RECURSIVE scope(id) AS (SELECT ? UNION SELECT u.id FROM org_unit u JOIN scope s ON u.parent_id=s.id) SELECT id FROM scope',[unit]).map(x=>x.id):[]);
 const ops=new Map(rows(db,'SELECT * FROM operation WHERE archived=0').filter(o=>(!unit||units.has(o.unit_id))&&(!workplace||o.workplace_id===workplace)).map(o=>[o.id,o]));
 const docs=rows(db,`SELECT d.id,d.code,${REVISION_TITLE_SQL} title,d.operation_id FROM document d JOIN document_revision r ON r.document_id=d.id WHERE d.kind='sop' AND d.archived=0 AND r.state='effective' ORDER BY d.code,title`).filter(d=>ops.has(d.operation_id));
 const skills=rows(db,'SELECT s.*,c.name category FROM skill s JOIN skill_category c ON c.id=s.category_id WHERE s.archived=0 AND c.archived=0 ORDER BY c.name,s.name');
 const out=[];
 for(const d of docs){
  const all=skills.filter(s=>s.operation_id===d.operation_id),matching=all.filter(s=>!category||s.category_id===category);
  for(const s of matching)out.push({key:s.id+':'+d.id,skill_id:s.id,document_id:d.id,title:d.code+' · '+d.title,skill:s.name,operation_id:d.operation_id});
  if(!all.length&&!category)out.push({key:'new:'+d.id,skill_id:null,document_id:d.id,title:d.code+' · '+d.title,skill:'Будет создан навык из СОП',operation_id:d.operation_id});
 }
 if(!workplace)for(const s of skills.filter(s=>!s.operation_id&&(!category||s.category_id===category)))out.push({key:s.id,skill_id:s.id,document_id:null,title:s.name,skill:s.category,operation_id:null});
 return out
}
function factValue(db,m,p,c,scaleId){
 const x=m.cells.get(matrixKey(p,c.skill_id)),fact=x?.fact;
 const doc=fact?.standard_revision_id?one(db,'SELECT document_id FROM document_revision WHERE id=?',[fact.standard_revision_id]):null;
 const matches=!c.document_id||doc?.document_id===c.document_id;
 const value=x?.valid&&x.revisionCurrent&&fact.scale_id===scaleId&&matches&&[1,2,3,4].includes(fact.level)?fact.level:null;
 let reason=!fact?'Не оценено':fact.observation_state==='not_applicable'?'Неприменимо':fact.observation_state==='not_observed'?'Не наблюдалось':fact.scale_id!==scaleId?'Другая шкала':!matches?'Другой СОП':!x.valid?'Истёк срок оценки':!x.revisionCurrent?'Прежняя редакция СОП':value===null?'Уровень вне шкалы':x.revisionEquivalent?'Подтверждена редакционная эквивалентность СОП':'';
 return {value,reason,fact,x}
}
export function matrixBaseline(db,roster,columns,scaleId,day){
 const m=matrixData(db,day);
 return roster.flatMap(r=>columns.map(c=>{const x=factValue(db,m,r.person_id,c,scaleId);return {person_id:r.person_id,skill_id:c.skill_id,value:x.value,assessment_id:x.value===null?null:x.fact.session_id}}))
}
const empty=()=>({base:0,baseCount:0,actual:0,actualCount:0,target:0,targetCount:0,need:0,needCount:0,unknown:0,planned:0});
function aggregate(a,x){
 if(x.applicability?.status==='exclude')a.excluded=(a.excluded??0)+1;
 if(x.applicability?.status==='conflict')a.applicabilityConflicts=(a.applicabilityConflicts??0)+1;
 for(const [k,count] of [['base','baseCount'],['actual','actualCount'],['target','targetCount'],['need','needCount']])if(x[k]!==null){a[k]+=x[k];a[count]++}
 if(x.targetLevel!==null&&x.actual===null)a.unknown++;
 if(x.explicit!==null)a.planned++;
}
const snapshotTable='matrix_closed_snapshot';
const hasSnapshotTable=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[snapshotTable]);
export function closedMatrixSnapshot(db,id){
 if(!id||!hasSnapshotTable(db))return null;
 const r=one(db,'SELECT payload_json FROM '+snapshotTable+' WHERE matrix_id=?',[id]);
 return r?JSON.parse(r.payload_json):null;
}
const fromSnapshot=s=>({cells:new Map(s.cells),byPerson:new Map(s.byPerson),bySkill:new Map(s.bySkill),total:s.total,day:s.closed_on,snapshot:s});
export function matrixProjection(db,config,day){
 // Frozen records always use the closure slice. Active records and legacy
 // archives without a slice retain the earlier calculation contract.
 const s=config.state==='retired'&&closedMatrixSnapshot(db,config.id);
 if(s)return fromSnapshot(s);
 return liveMatrixProjection(db,config,day);
}
function liveMatrixProjection(db,config,day){
 const {roster,columns,scale_id,target_on,baseline=[]}=config,m=matrixData(db,day),base=new Map(baseline.map(x=>[matrixKey(x.person_id,x.skill_id),x.value])),goals=new Map();
 for(const g of personalTargets(db,day,target_on))if(g.scale_id===scale_id&&[1,2,3,4].includes(g.target_level)){const k=matrixKey(g.person_id,g.skill_id);goals.set(k,Math.max(goals.get(k)||0,g.target_level))}
 const cells=new Map(),byPerson=new Map(roster.map(r=>[r.person_id,empty()])),bySkill=new Map(columns.map(c=>[c.skill_id,empty()])),total=empty();
 const plan=config.applicability??matrixApplicability(db,config.id)??[],decisions=new Map(plan.map(x=>[matrixKey(x.person_id,x.skill_id),x])),training=plan.length?activeTrainingPairs(db,roster,columns):new Set();
 for(const r of roster)for(const c of columns){
  const k=matrixKey(r.person_id,c.skill_id),v=factValue(db,m,r.person_id,c,scale_id),actual=v.value;
  const explicit=goals.get(k)??null,required=v.x?.goal?.scale_id===scale_id&&[1,2,3,4].includes(v.x.goal.required_level)?v.x.goal.required_level:null;
  const targetLevel=explicit===null?required:required===null?explicit:Math.max(explicit,required);
  const target=actual===null?targetLevel:targetLevel===null?actual:Math.max(actual,targetLevel),need=actual===null?null:Math.max(0,(targetLevel??actual)-actual);
  const x=applyCellApplicability({base:base.get(k)??null,actual,target,need,explicit,required,targetLevel,reason:v.reason,admission:v.x?.admission?.status||'',fact:v.fact},decisions.get(k),training.has(k));
  cells.set(k,x);aggregate(byPerson.get(r.person_id),x);aggregate(bySkill.get(c.skill_id),x);aggregate(total,x)
 }
 return {cells,byPerson,bySkill,total,day}
}
// Freeze in the same transaction as the native event retiring the version.
// No new values or assessment events are created. The closure actor/date and
// source identities are captured before any subsequent evaluation or revision.
export function freezeMatrixVersion(db,row,{day,at,actorId=null,eventId,reason}){
 invariant(row?.state==='active'&&typeof day==='string','Закрывается только действующая версия матрицы');
 db.run(`CREATE TABLE IF NOT EXISTS matrix_closed_snapshot(
  matrix_id TEXT PRIMARY KEY REFERENCES competency_matrix(id),
  event_id TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json))
 );
 CREATE TRIGGER IF NOT EXISTS matrix_closed_snapshot_no_update BEFORE UPDATE ON matrix_closed_snapshot BEGIN SELECT RAISE(ABORT,'immutable matrix snapshot'); END;
 CREATE TRIGGER IF NOT EXISTS matrix_closed_snapshot_no_delete BEFORE DELETE ON matrix_closed_snapshot BEGIN SELECT RAISE(ABORT,'immutable matrix snapshot'); END;`);
 const cfg=matrixFromRecord(row),p=liveMatrixProjection(db,cfg,day);
 const personName=id=>id?one(db,'SELECT display_name FROM person WHERE id=?',[id])?.display_name??null:null;
 const unitName=id=>id?one(db,'SELECT name FROM org_unit WHERE id=?',[id])?.name??null:null;
 const shiftName=id=>id?one(db,'SELECT name FROM work_shift WHERE id=?',[id])?.name??null:null;
 const hasRegime=!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_work_regime'");
 const membershipLabels=r=>({...r,unit:unitName(r.unit_id),shift:shiftName(r.shift_id),regime:hasRegime?one(db,'SELECT mode FROM lc9_work_regime WHERE employment_id=?',[r.id])?.mode??null:null});
 const employment=(id,on)=>{
  const a=rows(db,"SELECT id,unit_id,shift_id,profession_id,position_id FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[id,on,on]);
  return a.length===1?membershipLabels(a[0]):null;
 };
 // Confirmation pinned the actual employment ID and attributes. An effective
 // same-day transfer can shorten that employment BEFORE base_on in the live
 // directory. Do not replace the approved historical basis with the receiver.
 // Legacy non-monthly records and earlier databases retain their old fallback.
 const pinnedRecord=cfg.code?.startsWith('LC9M:')&&one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_matrix_period_version'")?one(db,'SELECT membership_json FROM lc9_matrix_period_version WHERE matrix_id=?',[cfg.id]):null;
 const pinned=pinnedRecord?new Map(JSON.parse(pinnedRecord.membership_json).map(r=>[r.person_id,r])):null;
 const baseMembership=id=>{
  if(!pinned)return employment(id,cfg.base_on);
  const x=pinned.get(id),e=x&&one(db,'SELECT id,unit_id FROM person_assignment WHERE id=? AND person_id=?',[x.membership_id,id]);
  invariant(e&&e.unit_id===cfg.unit_id,'Нарушена закреплённая кадровая связь месячной матрицы');
  return membershipLabels({id:e.id,unit_id:e.unit_id,shift_id:x.shift_id,profession_id:x.profession_id,position_id:x.position_id});
 };
 const people=cfg.roster.map(r=>({...r,base_membership:baseMembership(r.person_id),closing_membership:employment(r.person_id,day)}));
 const columns=cfg.columns.map(c=>{
  const r=c.document_id?one(db,"SELECT r.id,r.version_no,d.operation_id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE r.document_id=? AND r.state='effective' AND d.archived=0",[c.document_id]):null;
  return {...c,revision_id:r?.id??null,revision_no:r?.version_no??null,operation_id:r?.operation_id??null};
 });
 const byPerson=new Set(people.map(r=>r.person_id)),bySkill=new Map(columns.map(c=>[c.skill_id,c]));
 const assignments=rows(db,"SELECT a.id,a.trainee_id,a.skill_id,a.sop_revision_id,a.mentor_id,a.assigned_on,a.due_on,a.state,a.approval_json,r.document_id,r.state revision_state FROM training_assignment a LEFT JOIN document_revision r ON r.id=a.sop_revision_id WHERE a.source_sha256 IS NOT NULL AND a.assigned_on<=? AND a.scale_id=? ORDER BY a.due_on,a.id",[day,cfg.scale_id]).filter(t=>byPerson.has(t.trainee_id)&&bySkill.has(t.skill_id)&&(!bySkill.get(t.skill_id).document_id||bySkill.get(t.skill_id).document_id===t.document_id)).map(({approval_json,...t})=>({...t,instructor:personName(t.mentor_id),approved:!!approval_json}));
 const cells=[...p.cells].map(([key,x])=>[key,{...x,fact:x.fact?{session_id:x.fact.session_id,assessed_at:x.fact.assessed_at,evaluator_id:x.fact.evaluator_id??null,evaluator_name:personName(x.fact.evaluator_id),standard_revision_id:x.fact.standard_revision_id??null,assignment_id:x.fact.assignment_id??null,scale_id:x.fact.scale_id,observation_state:x.fact.observation_state,level:x.fact.level??null,valid_until:x.fact.valid_until??null}:null}]);
 const s={format:'matrix-close-v1',matrix_id:row.id,version_no:row.version_no,closed_on:day,closed_at:at,closed_by:actorId,closed_by_name:personName(actorId),reason,...(cfg.code?.startsWith('LC9M:')?{enterprise:matrixEnterpriseRef(db,row.unit_id)}:{}),unit:unitName(row.unit_id),shift:shiftName(row.shift_id),author_name:personName(row.author_id),roster:people,columns,assignments,cells,byPerson:[...p.byPerson],bySkill:[...p.bySkill],total:p.total};
 db.run('INSERT INTO '+snapshotTable+'(matrix_id,event_id,payload_json) VALUES(?,?,?)',[row.id,eventId,canonical(s)]);
 return s;
}
// Late evidence must be an actual, immutable assessment recorded after the
// original closing slice, not a reconstruction from today's live matrixData.
// A late close is NOT represented as a month-end slice.
export function archiveCorrectionProposal(db,row,at){
 const cfg=row&&matrixFromRecord(row),old=cfg&&closedMatrixSnapshot(db,cfg.id);
 invariant(cfg?.state==='retired'&&cfg.code.startsWith('LC9M:')&&old?.format==='matrix-close-v1'&&old.closed_on===cfg.target_on&&old.closed_at<=at,'Нужен закрытый месячный лист с сохранённым срезом на последний день периода');
 const floor=old.correction?.registered_at??old.closed_at;
 invariant(floor<=at,'Дата регистрации предшествует архивной версии');
 const late=new Map(rows(db,`SELECT * FROM (
  SELECT i.*,s.person_id,s.assessed_at,s.standard_revision_id,s.evaluator_id,s.assignment_id,s.operation_id,s.recorded_at,s.assessment_kind,s.recorded_names_json,
  ROW_NUMBER() OVER(PARTITION BY s.person_id,i.skill_id ORDER BY s.assessed_at DESC,coalesce(s.recorded_at,'') DESC,s.id DESC) rn
  FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id
  WHERE s.state='confirmed' AND substr(s.assessed_at,1,10)<=? AND (s.recorded_at IS NULL OR s.recorded_at<=?)
 ) WHERE rn=1 AND recorded_at>?`,[old.closed_on,at,floor]).map(x=>[matrixKey(x.person_id,x.skill_id),x]));
 const before=new Map(old.cells),columns=new Map(old.columns.map(c=>[c.skill_id,c])),changes=[],cells=[];
 const byPerson=new Map(cfg.roster.map(r=>[r.person_id,empty()])),bySkill=new Map(cfg.columns.map(c=>[c.skill_id,empty()])),total=empty();
 for(const r of cfg.roster)for(const col of cfg.columns){
  const k=matrixKey(r.person_id,col.skill_id),x=before.get(k),f=late.get(k),c=columns.get(col.skill_id);
  invariant(x&&c,'Повреждён исходный архивный срез');
  let v=x;
  // Do not infer cross-revision equivalence, or convert an assessment made
  // before the current frozen baseline into a newly invented baseline.
  const source=f&&one(db,"SELECT id FROM change_event WHERE entity_type='assessment_session' AND entity_id=? AND operation='create' AND occurred_at=?",[f.session_id,f.recorded_at]);
  const comparable=!!source&&f.scale_id===cfg.scale_id&&f.assessed_at.slice(0,10)>=cfg.base_on&&(!col.document_id?f.assessment_kind==='general_skill'&&!f.standard_revision_id&&!f.operation_id:f.assessment_kind==='qualification'&&!!c.revision_id&&f.standard_revision_id===c.revision_id&&f.operation_id===c.operation_id);
  if(x.applicability?.status!=='exclude'&&comparable&&f.session_id!==x.fact?.session_id&&['rated','not_observed','not_applicable'].includes(f.observation_state)){
   const actual=f.observation_state==='rated'&&(!f.valid_until||f.valid_until>=old.closed_on)&&[1,2,3,4].includes(f.level)?f.level:null;
   const why=actual!==null?'':f.observation_state==='not_applicable'?'Неприменимо':f.observation_state==='not_observed'?'Не наблюдалось':'Истёк срок оценки';
   const target=actual===null?x.targetLevel:x.targetLevel===null?actual:Math.max(actual,x.targetLevel),need=actual===null?null:Math.max(0,(x.targetLevel??actual)-actual);
   let evaluator=null;try{evaluator=JSON.parse(f.recorded_names_json??'{}').evaluator??null}catch{}
   v={...x,actual,target,need,reason:x.applicability?.status==='conflict'?'Конфликт применимости: проверьте правило, цель и открытое обучение. '+why:why,fact:{session_id:f.session_id,assessed_at:f.assessed_at,evaluator_id:f.evaluator_id??null,evaluator_name:typeof evaluator==='string'?evaluator:null,standard_revision_id:f.standard_revision_id??null,assignment_id:f.assignment_id??null,scale_id:f.scale_id,observation_state:f.observation_state,level:f.level??null,valid_until:f.valid_until??null,recorded_at:f.recorded_at}};
   changes.push({person_id:r.person_id,skill_id:col.skill_id,before:x.actual,after:v.actual,previous_assessment_id:x.fact?.session_id??null,assessment_id:f.session_id,source_event_id:source.id,assessed_on:f.assessed_at.slice(0,10),recorded_at:f.recorded_at,revision_id:f.standard_revision_id??null});
  }
  cells.push([k,v]);aggregate(byPerson.get(r.person_id),v);aggregate(bySkill.get(col.skill_id),v);aggregate(total,v);
 }
 return {old,changes,cells,byPerson:[...byPerson],bySkill:[...bySkill],total};
}
export function archiveCorrectionSnapshot(proposal,{id,version,actor,at,reason}){
 const {old,changes,cells,byPerson,bySkill,total}=proposal;
 invariant(changes.length>0,'Нет новых сопоставимых подтверждённых оценок для архивной корректировки');
 return {...old,matrix_id:id,version_no:version,cells,byPerson,bySkill,total,correction:{previous_matrix_id:old.matrix_id,registered_by:actor,registered_at:at,reason,changes}};
}
// A slice is a projection of the SAME cells, not another matrix or a
// new set of training facts. Recompute all four totals from visible rows.
export function sliceMatrixProjection(config,p,personIds){
 const roster=config.roster.filter(r=>personIds.has(r.person_id)),columns=config.columns;
 const cells=new Map(),byPerson=new Map(roster.map(r=>[r.person_id,empty()])),bySkill=new Map(columns.map(c=>[c.skill_id,empty()])),total=empty();
 for(const r of roster)for(const c of columns){const k=matrixKey(r.person_id,c.skill_id),x=p.cells.get(k);invariant(x,'Нет ячейки исходного листа');cells.set(k,x);aggregate(byPerson.get(r.person_id),x);aggregate(bySkill.get(c.skill_id),x);aggregate(total,x)}
 return {...p,cells,byPerson,bySkill,total};
}
export function matrixFromRecord(row){return {...row,roster:JSON.parse(row.roster_json),columns:JSON.parse(row.columns_json),baseline:JSON.parse(row.baseline_json)}}
export function matrixWorkbook(ExcelJS,config,projection,day,{nativeHeader=null}={}){
 day=projection.day??day;
 const frozen=projection.snapshot;
 if(frozen&&!nativeHeader)config={...config,author_name:frozen.author_name};
 const {roster,columns}=config,n=columns.length,right=n+4,last=right+3;
 const w=new ExcelJS.Workbook(),s=w.addWorksheet('Матрица компетенций',{pageSetup:{paperSize:8,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}});
 s.columns=[{width:6},{width:30},{width:26},...columns.map(()=>({width:nativeHeader?14:8})),...Array.from({length:4},()=>({width:14}))];
 const set=(sheet,r,c,value,fill=null,bold=false)=>{const x=sheet.getCell(r,c);x.value=value??null;x.font={name:'Arial',size:10,bold};x.alignment={vertical:'middle',horizontal:'center',wrapText:true};const b={style:'thin',color:{argb:'FFB4B4B4'}};x.border={top:b,bottom:b,left:b,right:b};if(fill)x.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF'+fill}};return x};
 const merge=(r,a,b,v)=>{s.mergeCells(r,a,r,b);set(s,r,a,v,'E7E9EC',true)};
 merge(1,1,last,nativeHeader?['Матрица компетенций',nativeHeader.unit,nativeHeader.shift,config.target_on.slice(0,7)].filter(Boolean).join(' · '):(config.title||'Матрица компетенций')+(frozen?.unit?' · '+frozen.unit:''));merge(2,1,last,'Версия '+(config.version_no||'предпросмотр')+' · Исходный срез '+config.base_on+' · Факт '+day+' · Цель '+config.target_on+(frozen?.correction?' · Архивная корректировка '+frozen.correction.registered_at.slice(0,10):frozen?' · Закрытая версия':config.state==='retired'?' · Архив без сохранённого среза':''));

 if(nativeHeader){
  merge(3,1,last,'Предприятие: '+(nativeHeader.enterprise||'Не зафиксировано / недоступно')+' · Разработал: '+(nativeHeader.author||'Не указан / недоступен')+' · Утверждение и подпись: не зарегистрированы. Выписка из портала.');
  s.getRow(1).height=24;s.getRow(2).height=24;s.getRow(3).height=42;s.getRow(4).height=30;
  s.pageSetup.margins={left:.4,right:.4,top:.4,bottom:.4,header:.2,footer:.2};
 }
 else merge(3,1,last,'Утверждаю: ____________________     Разработал: '+(config.author_name||'____________________')+'     Подписи: ____________________');
 merge(4,1,last,(nativeHeader?'Факт / цель. — нет сопоставимого факта или цели; Н/П — исключено по правилу; ⚠ — конфликт применимости. Потребность — известный прирост баллов, не назначение и не допуск.':'Оценки только подтверждённые, пустая ячейка — нет сопоставимого факта. Потребность — известный прирост баллов, отдельно отмечены цели без факта.')+(frozen?.correction?' Допуски и цели сохранены из исходного закрытого листа; поздние оценки не изменяют решение о допуске.':'')+(frozen&&config.code?.startsWith('LC9M:')&&frozen.closed_on!==config.target_on?' Снимок не на последний день периода.':''));
 for(const [i,h] of ['№','ФИО','Должность'].entries()){s.mergeCells(5,i+1,6,i+1);set(s,5,i+1,h,'E7E9EC',true)}
 columns.forEach((c,i)=>{s.mergeCells(5,i+4,6,i+4);const x=set(s,5,i+4,c.title+((nativeHeader?c.revision_no:frozen?.columns[i]?.revision_no)?' · ред. '+(nativeHeader?c.revision_no:frozen.columns[i].revision_no):''),'F2F2F2',true);x.alignment={vertical:'middle',horizontal:'center',textRotation:90,wrapText:true}});
 merge(5,right,right+2,'Компетенции сотрудника');if(nativeHeader)s.getCell(5,right).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFCCCC'}};s.mergeCells(5,last,6,last);set(s,5,last,'Потребности сотрудника','FFCCFF',true);
 [config.base_on,day,config.target_on].forEach((d,i)=>set(s,6,right+i,nativeHeader?['Исходный','Факт','Цель'][i]+'\n'+d:d,'FFCCCC',true));
 s.getRow(5).height=nativeHeader?Math.max(100,Math.min(300,Math.max(...columns.map(c=>Math.ceil(String(c.title).length/17)*17+50)))):125;s.getRow(6).height=nativeHeader?32:27;
 const sheets={base:w.addWorksheet('Исходный срез'),target:w.addWorksheet('Целевые уровни'),need:w.addWorksheet('Потребности'),details:w.addWorksheet('Расшифровка')};
 for(const [k,a] of Object.entries(sheets).filter(([k])=>k!=='details')){a.columns=[{width:30},...columns.map(()=>({width:18}))];a.addRow(['Сотрудник',...columns.map(c=>c.title)]);a.views=[{state:'frozen',xSplit:1,ySplit:1}]}
 sheets.details.columns=[{width:28},{width:45},{width:14},{width:14},{width:14},{width:18},{width:28},{width:30}];sheets.details.addRow(['Сотрудник','СОП / навык','Исходный','Факт','Цель','Известный прирост','Причина отсутствия факта','Допуск']);
 function sumCell(row,col,range,summary,k,fill=null){const count=summary[k==='base'?'baseCount':k==='actual'?'actualCount':k==='target'?'targetCount':'needCount'],unknown=nativeHeader?'—':'';return set(s,row,col,{formula:'IF(COUNT('+range+')=0,"'+unknown+'",SUM('+range+'))',result:count?summary[k]:unknown},fill,true)}
 const start=7,end=start+roster.length-1;
 roster.forEach((r,i)=>{
  const rr=start+i,aux=i+2,a=projection.byPerson.get(r.person_id);set(s,rr,1,i+1);set(s,rr,2,r.name,null,r.instructor).alignment={vertical:'middle',horizontal:'left',wrapText:true};set(s,rr,3,r.position).alignment={vertical:'middle',horizontal:'left',wrapText:true};
  for(const sh of [sheets.base,sheets.target,sheets.need])set(sh,aux,1,r.name);
  columns.forEach((c,j)=>{const x=projection.cells.get(matrixKey(r.person_id,c.skill_id));const cell=set(s,rr,j+4,x.applicability?.status==='exclude'?'Н/П':x.actual,x.applicability?.status==='exclude'?'E7E9EC':x.actual===null?null:LEVEL_COLORS[x.actual]);if(x.applicability?.status==='exclude'||x.applicability?.status==='conflict')cell.note=x.reason;if(x.targetLevel!==null&&(x.need>0||x.actual===null)){cell.border={top:{style:'medium',color:{argb:'FFD02020'}},bottom:{style:'medium',color:{argb:'FFD02020'}},left:{style:'medium',color:{argb:'FFD02020'}},right:{style:'medium',color:{argb:'FFD02020'}}};cell.note='Целевой уровень: '+x.targetLevel}if(nativeHeader){
    // Retain a numerical actual level for COUNT/SUM. Excel number formats
    // display the target next to that level; unknowns remain text, not zero.
    const excluded=x.applicability?.status==='exclude',warning=x.applicability?.status==='conflict'?' ⚠':'',target=[1,2,3,4].includes(x.targetLevel)?' / '+x.targetLevel:'';
    if(excluded)cell.value='Н/П';
    else if(x.actual===null)cell.value='—'+target+warning;
    else if(target||warning)cell.numFmt='0"'+target+warning+'"';
    cell.note=['Факт: '+(excluded?'Н/П':x.actual??'—'),'Цель: '+(x.targetLevel??'—'),x.reason||'Сопоставимая оценка','Допуск: '+(x.admission||'—')].join('\n');
   }set(sheets.base,aux,j+2,x.base);set(sheets.target,aux,j+2,x.target);set(sheets.need,aux,j+2,x.need);sheets.details.addRow([r.name,c.title,x.base,x.actual,x.targetLevel,x.need,x.reason,x.admission])});
  const aa=sh=>"'"+sh.name+"'!"+sh.getCell(aux,2).address+':'+sh.getCell(aux,n+1).address;
  sumCell(rr,right,aa(sheets.base),a,'base',nativeHeader?'FFCCCC':null);sumCell(rr,right+1,s.getCell(rr,4).address+':'+s.getCell(rr,n+3).address,a,'actual',nativeHeader?'FFCCCC':null);sumCell(rr,right+2,aa(sheets.target),a,'target',nativeHeader?'FFCCCC':null);const c=sumCell(rr,last,aa(sheets.need),a,'need','FFCCFF');if(a.unknown)c.note='Целей без подтверждённого факта: '+a.unknown;
  s.getRow(rr).height=nativeHeader?Math.max(20,Math.ceil(String(r.name||'').length/27)*13+5,Math.ceil(String(r.position||'').length/23)*13+5):32
 });
 const footer=[[nativeHeader?'Исходное состояние · '+config.base_on:'Состояние подразделения · '+config.base_on,'base',sheets.base],[nativeHeader?'Фактическое состояние · '+day:'Состояние подразделения · '+day,'actual',null],['Целевое состояние · '+config.target_on,'target',sheets.target],['Потребности процесса (баллы)','need',sheets.need]];
 footer.forEach(([label,k,sh],i)=>{const rr=end+i+1,fill=i===3?'FFCCFF':nativeHeader?'FFCCCC':'E7E9EC';s.mergeCells(rr,1,rr,3);set(s,rr,1,label,fill,true);columns.forEach((c,j)=>{const a=projection.bySkill.get(c.skill_id),range=sh?"'"+sh.name+"'!"+sh.getCell(2,j+2).address+':'+sh.getCell(roster.length+1,j+2).address:s.getCell(start,j+4).address+':'+s.getCell(end,j+4).address;const cell=sumCell(rr,j+4,range,a,k,fill);if(i===3&&a.unknown)cell.note='Целей без подтверждённого факта: '+a.unknown});if(nativeHeader)for(let c=right;c<=last;c++)set(s,rr,c,null,fill);sumCell(rr,right+Math.min(i,3),s.getCell(rr,4).address+':'+s.getCell(rr,n+3).address,projection.total,k,fill)});
 const legend=end+6;Object.entries(LEVEL_TEXT).forEach(([v,label],i)=>{set(s,legend+i,1,Number(v),LEVEL_COLORS[v]);s.mergeCells(legend+i,2,legend+i,Math.min(last,8));set(s,legend+i,2,label)});
 merge(legend+4,1,last,(nativeHeader?'Красная рамка — разрыв или цель без факта, не назначение обучения. Целей без факта: ':'Красная рамка — требуется обучение. Целей без факта: ')+projection.total.unknown+'. Баллы не равны числу допущенных сотрудников.'+(projection.total.excluded?' Н/П — исключено по правилу: '+projection.total.excluded+'.':'')+(projection.total.applicabilityConflicts?' Конфликтов применимости: '+projection.total.applicabilityConflicts+'.':''));
 s.views=[{state:'frozen',xSplit:3,ySplit:6}];s.pageSetup.printTitlesRow='5:6';s.pageSetup.printArea='A1:'+s.getCell(legend+4,last).address;
 if(nativeHeader){
  // The actual totals and formulas stay in the same cells. Give long
  // footer labels and dated totals enough room in the printed sheet.
  for(let rr=end+1;rr<=end+4;rr++)s.getRow(rr).height=Math.max(22,printTextHeight(s.getCell(rr,1).value,48,22));
  for(let rr=legend;rr<legend+4;rr++)s.getRow(rr).height=18;
  s.getRow(legend+4).height=printTextHeight(s.getCell(legend+4,1).value,Math.min(96,Math.floor((62+(n+4)*14)*.72)),24);
  configureMatrixPrint(s,config,nativeHeader,legend+4);
 }
 if(frozen?.correction){
  const c=frozen.correction,a=w.addWorksheet('Архивная корректировка'),people=new Map(roster.map(r=>[r.person_id,r.name])),skills=new Map(columns.map(r=>[r.skill_id,r.title]));
  a.columns=[{width:32},{width:60},{width:14},{width:14}];
  a.addRow(['Дата исходного закрытия',frozen.closed_on]);a.addRow(['Дата регистрации корректировки',c.registered_at]);a.addRow(['Основание',c.reason]);a.addRow(['Состав, цели и допуски','Сохранены из предыдущего архивного листа']);a.addRow(['Сотрудник','Компетенция','Было','Стало']);
  for(const x of c.changes)a.addRow([people.get(x.person_id),skills.get(x.skill_id),x.before,x.after]);
  a.views=[{state:'frozen',ySplit:5}];
 }
 return w
}
