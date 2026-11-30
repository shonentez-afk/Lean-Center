// LC9.3C2A — a production plan is one responsibility group, derived from
// dated organisational records. No new assignment, role or access grant.
import {createHash} from 'node:crypto';
import {one,rows,canonical} from '../../src/core/db.js';
import {confirmedRegime,shiftUnitAt} from './lc9-org-links.mjs';
const table='lc9_production_plan_scope';
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const activeAt=(db,person,day)=>{
 const list=rows(db,"SELECT a.* FROM person_assignment a JOIN person p ON p.id=a.person_id JOIN org_unit u ON u.id=a.unit_id WHERE a.person_id=? AND p.archived=0 AND u.archived=0 AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=?",[person,day,day]);
 return list.length===1?list[0]:null;
};
const blocked=reason=>({kind:'blocked',reason});
function at(db,t,day){
 const e=activeAt(db,t.trainee_id,day);
 if(!e)return blocked('Нет однозначного действующего кадрового назначения');
 const mode=confirmedRegime(db,e.id);
 if(!mode)return blocked('Не подтверждён режим работы сотрудника');
 const op=one(db,'SELECT unit_id FROM operation WHERE id=? AND archived=0',[t.operation_id]);
 if(op?.unit_id!==e.unit_id)return blocked('Операция вне подразделения сотрудника; требуется отдельное решение');
 const shift=mode==='shift'?shiftUnitAt(db,e.unit_id,e.shift_id,day):null;
 if(mode==='shift'&&!shift||mode==='day_5_2'&&e.shift_id!==null||t.shift_id&&t.shift_id!==e.shift_id)return blocked('Не подтверждена смена сотрудника');
 const links=exists(db,'lc9_reporting_line')?rows(db,"SELECT * FROM lc9_reporting_line WHERE subject_employment_id=? AND kind='direct' AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[e.id,day,day]):[];
 if(links.length!==1)return blocked('Не назначен однозначный непосредственный руководитель');
 const link=links[0],manager=one(db,'SELECT * FROM person_assignment WHERE id=?',[link.manager_employment_id]);
 if(!manager||manager.person_id===e.person_id||activeAt(db,manager.person_id,day)?.id!==manager.id)return blocked('Кадровое назначение непосредственного руководителя недействительно');
 return {kind:'managed',unit_id:e.unit_id,employment_id:e.id,mode,shift_id:shift?.shift_id??null,shift_binding_id:shift?.id??null,shift_binding_rev:shift?.rev??null,reporting_id:link.id,reporting_rev:link.rev,manager_id:manager.person_id,manager_employment_id:manager.id};
}
export function productionScope(db,t,day){
 const now=at(db,t,day);
 // Future start cannot silently switch the responsibility group. A past
 // start is not used to resurrect a former manager's authority.
 if(now.kind!=='blocked'&&t.assigned_on>day&&canonical(now)!==canonical(at(db,t,t.assigned_on)))return blocked('До начала обучения меняется кадровая или руководящая связь');
 return now;
}
export function productionGroupKey(b){
 if(b?.kind!=='managed')return null;
 return createHash('sha256').update(canonical([b.unit_id,b.mode,b.shift_id,b.manager_id])).digest('hex');
}
export function productionScopeView(db,a,b){
 if(b?.kind!=='managed')return {kind:'blocked',reason:b?.reason??'Не зафиксировано организационное основание',unit:'Не определено',regime:'Требуется настройка',responsible:null};
 const unit=a.read('org.read',b.unit_id)?.data?.name??'Подразделение';
 // The team label is only derived for a row the caller may already read.
 const shift=b.shift_id&&one(db,'SELECT name FROM work_shift WHERE id=? AND archived=0',[b.shift_id]);
 const p=a.read('person.read_basic',b.manager_id)||a.read('person.read_directory',b.manager_id);
 return {kind:b.kind,key:productionGroupKey(b),unit,unit_key:b.unit_id,regime:b.mode==='shift'?(shift?.name??'Смена'):'5/2',responsible:p?.data?.display_name??null};
}
export function rememberProductionScope(db,id,items,bases){
 db.run("CREATE TABLE IF NOT EXISTS "+table+"(plan_id TEXT NOT NULL,assignment_id TEXT NOT NULL,basis_json TEXT NOT NULL CHECK(json_valid(basis_json)),PRIMARY KEY(plan_id,assignment_id),FOREIGN KEY(plan_id,assignment_id) REFERENCES lc81_production_plan_row(plan_id,assignment_id));");
 for(let i=0;i<items.length;i++)db.run('INSERT INTO '+table+' VALUES(?,?,?)',[id,items[i].id,canonical(bases[i])]);
}
export function savedProductionScope(db,planId,assignmentId){
 if(!exists(db,table))return null;
 const x=one(db,'SELECT basis_json FROM '+table+' WHERE plan_id=? AND assignment_id=?',[planId,assignmentId]);
 return x?JSON.parse(x.basis_json):null;
}
export function productionScopeCurrent(db,plan,items,current,day){
 const bases=current.map((t,i)=>{
  if(!t)return null;
  const b=productionScope(db,t,day),saved=savedProductionScope(db,plan.id,items[i].assignment_id);
  if(b.kind!=='managed'||saved?.kind!=='managed'||canonical(saved)!==canonical(b))return null;
  return b;
 });
 return !!bases.length&&bases.every(Boolean)&&new Set(bases.map(productionGroupKey)).size===1;
}
export function productionSigner(db,a,t,kind){
 const b=productionScope(db,t,a.day);
 if(b.kind!=='managed')return false;
 if(a.shiftAuthority){const s=a.shiftAuthority;return kind==='responsible'&&b.mode==='shift'&&b.unit_id===s.unit_id&&b.shift_id===s.shift_id&&b.manager_id===s.principal_id&&b.manager_employment_id===s.principal_employment_id;}
 return kind!=='responsible'||b.manager_id===a.personId;
}

export function completeProductionSnapshot(db,planId,items){
 const keys=items.map(x=>productionGroupKey(savedProductionScope(db,planId,x.assignment_id)));
 return keys.length>0&&keys.every(Boolean)&&new Set(keys).size===1;
}
