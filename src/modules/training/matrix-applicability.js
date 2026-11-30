// Monthly matrix applicability is a versioned layout decision, NOT an
// assessment or admission. A native event pins it for reproducible archives.
import {one,rows,canonical,invariant} from '../../core/primitives.js';
const table='lc9_matrix_applicability_snapshot';
const has=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]);
export function matrixApplicability(db,id){
 if(!id||!has(db))return null;
 const r=one(db,'SELECT payload_json FROM '+table+' WHERE matrix_id=?',[id]);
 return r?JSON.parse(r.payload_json):null;
}
export function storeMatrixApplicability(db,id,eventId,roster,columns,entries){
 const people=new Set(roster.map(x=>x.person_id)),skills=new Set(columns.map(x=>x.skill_id)),seen=new Set();
 const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
 invariant(Array.isArray(entries)&&entries.length<=people.size*skills.size,'Некорректный срез применимости');
 for(const x of entries){
  invariant(x&&Object.keys(x).length===4&&people.has(x.person_id)&&skills.has(x.skill_id)&&!seen.has(x.person_id+':'+x.skill_id)&&['include','exclude','conflict'].includes(x.decision)&&Array.isArray(x.rule_ids)&&x.rule_ids.length>=1&&x.rule_ids.length<=2&&x.rule_ids.every(uuid)&&new Set(x.rule_ids).size===x.rule_ids.length&&(x.decision!=='conflict'||x.rule_ids.length===2),'Некорректное основание применимости');
  seen.add(x.person_id+':'+x.skill_id);
 }
 db.run("CREATE TABLE IF NOT EXISTS "+table+"(matrix_id TEXT PRIMARY KEY REFERENCES competency_matrix(id),event_id TEXT NOT NULL UNIQUE,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)));"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_applicability_snapshot_no_update BEFORE UPDATE ON "+table+" BEGIN SELECT RAISE(ABORT,'immutable applicability snapshot'); END;"+
 "CREATE TRIGGER IF NOT EXISTS lc9_matrix_applicability_snapshot_no_delete BEFORE DELETE ON "+table+" BEGIN SELECT RAISE(ABORT,'immutable applicability snapshot'); END;");
 db.run('INSERT INTO '+table+' VALUES(?,?,?)',[id,eventId,canonical(entries)]);
}
export function activeTrainingPairs(db,roster,columns){
 const people=new Set(roster.map(x=>x.person_id)),skills=new Set(columns.map(x=>x.skill_id));
 return new Set(rows(db,"SELECT trainee_id,skill_id FROM training_assignment WHERE state IN('planned','in_progress')").filter(x=>people.has(x.trainee_id)&&skills.has(x.skill_id)).map(x=>x.trainee_id+':'+x.skill_id));
}
export function applyCellApplicability(cell,decision,hasTraining){
 if(!decision)return cell;
 const status=decision.decision==='conflict'||decision.decision==='exclude'&&(cell.targetLevel!==null||hasTraining)?'conflict':decision.decision;
 if(status==='exclude')return {...cell,base:null,actual:null,target:null,need:null,explicit:null,required:null,targetLevel:null,source_actual:cell.actual,source_base:cell.base,reason:'Не применяется по утверждённому перечню',applicability:{status,rule_ids:decision.rule_ids}};
 return {...cell,applicability:{status,rule_ids:decision.rule_ids},...(status==='conflict'?{reason:'Конфликт применимости: проверьте правило, цель и открытое обучение. '+(cell.reason||'')}:{} )};
}
