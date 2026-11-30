// Explicit unit-local applicability. Absence of a rule, profession, or
// workplace link is never interpreted as an exclusion.
import {one,rows,isId,uuid,canonical} from '../../src/core/primitives.js';
import {matrixApplicability} from '../../src/modules/training/matrix-applicability.js';
import {PilotError} from '../lc74-store.mjs';
const table='lc9_matrix_rule_version';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const exact=(f,k)=>f&&typeof f==='object'&&!Array.isArray(f)&&Object.keys(f).length===k.length&&k.every(x=>Object.hasOwn(f,x));
const resource=id=>({data:{},self:null,units:[id],assigned:[]});
const mode=v=>['include','exclude','default'].includes(v);
const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=500;
const columnKey=r=>r.skill_id+':'+r.document_id;
const identity=r=>[r.unit_id,r.skill_id,r.document_id,r.selector_kind,r.selector_id].join(':');
function latest(db,unit){
 return exists(db,table)?rows(db,'SELECT a.* FROM '+table+' a WHERE unit_id=? AND rev=(SELECT max(b.rev) FROM '+table+' b WHERE b.rule_id=a.rule_id) ORDER BY rule_id',[unit]):[];
}
// Bind the review token to the complete current set of rule revisions,
 // including changes that do not alter a displayed numeric value.
export function matrixRuleRevisionBasis(db,unit){
 return latest(db,unit).map(r=>[r.rule_id,r.id,r.rev,r.mode]);
}
function ensure(db){
 db.run("CREATE TABLE IF NOT EXISTS "+table+"(id TEXT PRIMARY KEY,rule_id TEXT NOT NULL,unit_id TEXT NOT NULL REFERENCES org_unit(id),skill_id TEXT NOT NULL REFERENCES skill(id),document_id TEXT REFERENCES document(id),selector_kind TEXT NOT NULL CHECK(selector_kind IN('profession','workplace')),selector_id TEXT NOT NULL,rev INTEGER NOT NULL CHECK(rev>0),mode TEXT NOT NULL CHECK(mode IN('include','exclude','default')),reason TEXT NOT NULL,actor_id TEXT NOT NULL REFERENCES person(id),occurred_at TEXT NOT NULL,UNIQUE(rule_id,rev));"+
 "CREATE INDEX IF NOT EXISTS lc9_matrix_rule_unit ON "+table+"(unit_id,rule_id,rev);"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_rule_no_update BEFORE UPDATE ON "+table+" BEGIN SELECT RAISE(ABORT,'immutable matrix rule'); END;"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_rule_no_delete BEFORE DELETE ON "+table+" BEGIN SELECT RAISE(ABORT,'immutable matrix rule'); END;");
}
function management(a,unit){
 return !!a.personId&&!!a.read('org.read',unit)&&a.scope('matrix.read',unit,resource(unit))&&a.allows('matrix.create',unit,resource(unit))&&a.allows('matrix.detail',unit,resource(unit))&&a.allows('matrix.retire',unit,resource(unit));
}
function refs(db,a,unit,on,choices){
 const professions=rows(db,'SELECT DISTINCT p.id,p.name FROM profession p JOIN person_assignment e ON e.profession_id=p.id WHERE p.archived=0 AND e.unit_id=? AND e.valid_from<=? AND coalesce(e.valid_to,\'9999-12-31\')>=? ORDER BY p.name,p.id',[unit,on,on]).filter(p=>a.read('profession.read',p.id)||a.scope('profession.read',p.id,resource(unit)));
 const places=rows(db,'SELECT id,name FROM workplace WHERE unit_id=? AND archived=0 ORDER BY name,id',[unit]).filter(p=>a.read('workplace.read',p.id));
 const columns=choices.map(c=>({...c,workplace_id:c.operation_id?one(db,'SELECT workplace_id FROM operation WHERE id=? AND unit_id=? AND archived=0',[c.operation_id,unit])?.workplace_id??null:null}));
 return {professions,places,columns};
}
function allowed(r,options){
 const c=options.columns.find(x=>x.key===columnKey(r));
 return !!c&&(r.selector_kind==='profession'?options.professions.some(x=>x.id===r.selector_id):r.selector_kind==='workplace'&&c.workplace_id===r.selector_id&&options.places.some(x=>x.id===r.selector_id));
}
export function matrixRuleOptions(db,a,unit,on,choices){
 const o=refs(db,a,unit,on,choices),all=latest(db,unit),visible=all.filter(x=>allowed(x,o));
 return {can_manage:management(a,unit),columns:o.columns,professions:o.professions,workplaces:o.places,rules:visible.map(x=>({id:x.rule_id,rev:x.rev,key:columnKey(x),selector_kind:x.selector_kind,selector_id:x.selector_id,mode:x.mode,reason:x.reason,occurred_at:x.occurred_at})),unresolved:all.length-visible.length};
}
export function changeMatrixRule(db,a,unit,on,choices,f){
 must(management(a,unit),403,'Настройка применимости недоступна');
 must(exact(f,['unit_id','month','key','selector_kind','selector_id','expected_revision','mode','reason'])&&f.unit_id===unit&&typeof f.key==='string'&&f.key.length<=80&&['profession','workplace'].includes(f.selector_kind)&&isId(f.selector_id)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0&&mode(f.mode)&&text(f.reason),400,'Укажите компетенцию, область, решение и основание');
 const c=choices.find(x=>x.key===f.key),proposal=c&&{unit_id:unit,skill_id:c.skill_id,document_id:c.document_id,selector_kind:f.selector_kind,selector_id:f.selector_id};
 must(proposal&&allowed(proposal,refs(db,a,unit,on,choices)),403,'Компетенция или область применимости недоступна');
 const all=latest(db,unit),old=all.find(x=>identity(x)===identity(proposal));
 must((old?.rev??0)===f.expected_revision,409,'Правило изменено; обновите конструктор');
 if(!old)must(all.length<500,409,'Достигнут предел правил подразделения');
 if((old?.mode??'default')===f.mode)return {rev:old?.rev??0};
 ensure(db);const id=uuid(),rev=(old?.rev??0)+1;
 db.run('INSERT INTO '+table+' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,old?.rule_id??id,unit,c.skill_id,c.document_id,f.selector_kind,f.selector_id,rev,f.mode,f.reason.trim(),a.personId,a.at]);
 a.audit('matrix.applicability.change',id);return {rev};
}
export function matrixRulePlan(db,unit,roster,columns,on){
 const selected=new Set(columns.map(columnKey));
 const rules=latest(db,unit).filter(x=>x.mode!=='default'&&selected.has(columnKey(x)));
 if(!rules.length)return [];
 const byColumn=new Map();for(const r of rules){const k=columnKey(r);if(!byColumn.has(k))byColumn.set(k,[]);byColumn.get(k).push(r)}
 const hasPlaces=exists(db,'lc9_place_assignment'),people=new Map(),places=new Map(),out=[];
 for(const p of roster){
  const found=rows(db,"SELECT id,profession_id FROM person_assignment WHERE person_id=? AND unit_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[p.person_id,unit,on,on]);
  if(found.length!==1)continue;const e=found[0];people.set(p.person_id,e);
  places.set(p.person_id,new Set(hasPlaces?rows(db,"SELECT a.workplace_id FROM lc9_place_assignment a JOIN workplace w ON w.id=a.workplace_id AND w.archived=0 WHERE a.employment_id=? AND w.unit_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=?",[e.id,unit,on,on]).map(x=>x.workplace_id):[]));
 }
 const work=new Map(columns.map(c=>[c.skill_id,c.document_id?one(db,'SELECT o.workplace_id FROM document d JOIN operation o ON o.id=d.operation_id AND o.archived=0 WHERE d.id=? AND o.unit_id=?',[c.document_id,unit])?.workplace_id??null:null]));
 for(const p of roster)for(const c of columns){
  const e=people.get(p.person_id);if(!e)continue;
  const matches=(byColumn.get(columnKey(c))||[]).filter(r=>r.selector_kind==='profession'?e.profession_id===r.selector_id:work.get(c.skill_id)===r.selector_id&&places.get(p.person_id).has(r.selector_id));
  if(!matches.length)continue;
  const modes=new Set(matches.map(x=>x.mode));
  out.push({person_id:p.person_id,skill_id:c.skill_id,decision:modes.size>1?'conflict':matches[0].mode,rule_ids:matches.map(x=>x.id).sort()});
 }
 return out;
}
export function checkMatrixRuleIntegrity(db){
 const known=new Map(),previous=new Map(),identities=new Set();
 if(exists(db,table))for(const r of rows(db,'SELECT * FROM '+table+' ORDER BY rule_id,rev')){
  const p=previous.get(r.rule_id),skill=one(db,'SELECT operation_id FROM skill WHERE id=?',[r.skill_id]),doc=r.document_id&&one(db,'SELECT operation_id FROM document WHERE id=?',[r.document_id]);
  must(isId(r.id)&&isId(r.rule_id)&&isId(r.unit_id)&&isId(r.actor_id)&&isId(r.selector_id)&&mode(r.mode)&&text(r.reason)&&Number.isFinite(Date.parse(r.occurred_at))&&r.rev===(p?.rev??0)+1&&(p?identity(p)===identity(r):r.id===r.rule_id&&!identities.has(identity(r)))&&skill&&(r.document_id?doc&&doc.operation_id===skill.operation_id:!skill.operation_id)&&['profession','workplace'].includes(r.selector_kind),503,'Повреждён журнал применимости матриц');
  must(r.selector_kind==='profession'?!!one(db,'SELECT id FROM profession WHERE id=?',[r.selector_id]):!!r.document_id&&!!one(db,'SELECT id FROM workplace WHERE id=?',[r.selector_id]),503,'Отсутствует область применимости');
  known.set(r.id,r);previous.set(r.rule_id,r);identities.add(identity(r));
 }
 const snap='lc9_matrix_applicability_snapshot';
 if(!exists(db,snap))return;
 for(const r of rows(db,'SELECT s.matrix_id,s.event_id,m.unit_id,m.code,m.roster_json,m.columns_json,e.entity_id,e.entity_type,e.operation,e.payload_json FROM '+snap+' s JOIN competency_matrix m ON m.id=s.matrix_id JOIN change_event e ON e.id=s.event_id')){
  const entries=matrixApplicability(db,r.matrix_id),payload=JSON.parse(r.payload_json),people=new Set(JSON.parse(r.roster_json).map(x=>x.person_id)),cols=new Map(JSON.parse(r.columns_json).map(x=>[x.skill_id,x])),seen=new Set();
  must(r.code.startsWith('LC9M:')&&r.entity_id===r.matrix_id&&r.entity_type==='competency_matrix'&&r.operation==='create'&&Array.isArray(entries)&&canonical(payload.applicability)===canonical(entries),503,'Повреждён срез применимости матрицы');
  for(const x of entries){
   const col=cols.get(x.skill_id),rules=x.rule_ids.map(id=>known.get(id)),k=x.person_id+':'+x.skill_id;
   must(people.has(x.person_id)&&col&&!seen.has(k)&&rules.length>=1&&rules.length<=2&&rules.every(v=>v&&v.unit_id===r.unit_id&&v.skill_id===col.skill_id&&v.document_id===col.document_id&&v.mode!=='default')&&new Set(rules.map(v=>v.selector_kind)).size===rules.length&&x.decision===(new Set(rules.map(v=>v.mode)).size>1?'conflict':rules[0].mode),503,'Не подтверждено правило применимости');
   seen.add(k);
  }
 }
 must(one(db,'SELECT count(*) n FROM '+snap).n===one(db,'SELECT count(*) n FROM '+snap+' s JOIN competency_matrix m ON m.id=s.matrix_id JOIN change_event e ON e.id=s.event_id').n,503,'Отсутствует событие среза применимости');
}
