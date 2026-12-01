// LC9.2E4b1: personnel relationships are separate from dictionary and
// access administration. The same live grant must cover every anchor.
import {one,rows,isId} from '../../src/core/primitives.js';
import {grantStatus} from './admin-commands.mjs';
import {orgLinksAdmin,changeOrgLinks} from './lc9-org-links.mjs';
import {shiftDirectoryAllows} from './lc9-shift-boundary.mjs';
import {PilotError} from '../lc74-store.mjs';
import {productionReportProof,productionReportPairs,recordProductionReport} from './lc9-production-areas.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const inside=(db,root,id)=>{const seen=new Set();while(isId(id)&&!seen.has(id)){if(id===root)return !!one(db,'SELECT id FROM org_unit WHERE id=? AND archived=0',[id]);seen.add(id);id=one(db,'SELECT parent_id FROM org_unit WHERE id=? AND archived=0',[id])?.parent_id}return false};
const active=(r,d)=>r&&r.valid_from<=d&&(!r.valid_to||r.valid_to>=d);
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const tableRow=(db,t,id)=>isId(id)&&exists(db,t)?one(db,'SELECT * FROM '+t+' WHERE id=?',[id]):null;
const current=(db,id,d)=>{if(!isId(id)||!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;const e=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,d,d]);return e.length===1?e[0]:null};
const required=['person.read_directory','employment.read','employment.detail','org.read'];
function grants(db,c){
 if(!c.personId||c.bootstrap)return [];
 return (c.security?.grants||[]).flatMap(g=>{
  const p=c.security.policies.find(p=>p.role_id===g.role_id&&p.revision===g.policy_revision);
  if(!p||!required.every(k=>p.permissions.includes(k))||grantStatus(db,g,c.day,c.site)!=='effective')return [];
  const manage=g.scope.kind==='unit_tree'&&p.permissions.includes('lc9.org.manage'),place=['unit_tree','shift'].includes(g.scope.kind)&&['lc9.workplace.assign','workplace.read'].every(k=>p.permissions.includes(k));
  return manage||place?[{g,manage,place}]:[];
 });
}
export function personnelLinkCapabilities(db,c){const gs=grants(db,c);return {manage:gs.some(g=>g.manage),place:gs.some(g=>g.place)}}
function unitAllowed(db,g,id){return g.scope.kind==='shift'?g.scope.unit_id===id:inside(db,g.scope.unit_id,id)}
function employeeAllowed(db,c,g,e,{live=false}={}){
 const now=e&&current(db,e.person_id,c.day);
 if(!now||e.valid_from>c.day||live&&now.id!==e.id||!unitAllowed(db,g,e.unit_id)||!unitAllowed(db,g,now.unit_id))return false;
 return g.scope.kind!=='shift'||shiftDirectoryAllows(db,g.scope,'employment.read',e.id,c.day);
}
function placeAllowed(db,c,g,e,w,live=false){
 return !!w&&w.unit_id===e?.unit_id&&unitAllowed(db,g,w.unit_id)&&employeeAllowed(db,c,g,e,{live});
}
export function personnelLinksView(db,c){
 const gs=grants(db,c);must(gs.length,403,'Нет полномочий на организационные связи сотрудников');
 const d=orgLinksAdmin(db,c.site,c.day),emp=new Map(d.employment.map(e=>[e.id,e])),work=new Map(d.workplaces.map(w=>[w.id,w]));
 const allows=e=>gs.some(x=>employeeAllowed(db,c,x.g,e));
 const employment=d.employment.filter(allows),people=new Set(employment.map(e=>e.person_id));
 const units=d.units.filter(u=>gs.some(x=>unitAllowed(db,x.g,u.id)));
 const shift_units=d.shift_units.filter(s=>gs.some(x=>unitAllowed(db,x.g,s.unit_id)&&(x.g.scope.kind!=='shift'||x.g.scope.shift_id===s.shift_id))),shifts=new Set(shift_units.map(s=>s.shift_id));
 const workplaces=d.workplaces.filter(w=>gs.some(x=>x.place&&unitAllowed(db,x.g,w.unit_id)));
 const regimes=d.regimes.filter(r=>gs.some(x=>x.manage&&employeeAllowed(db,c,x.g,emp.get(r.employment_id))));
 const places=d.places.filter(r=>gs.some(x=>x.place&&placeAllowed(db,c,x.g,emp.get(r.employment_id),work.get(r.workplace_id))));
 const reporting=d.reporting.filter(r=>gs.some(x=>x.manage&&employeeAllowed(db,c,x.g,emp.get(r.subject_employment_id))&&employeeAllowed(db,c,x.g,emp.get(r.manager_employment_id))));
 const pi=new Set(places.map(r=>r.id)),ri=new Set(reporting.map(r=>r.id)),canManage=gs.some(x=>x.manage);
 const production_report_pairs=productionReportPairs(db,c,employment,gs.filter(x=>x.manage),(x,s,m)=>employeeAllowed(db,c,x.g,s,{live:true})&&employeeAllowed(db,c,x.g,m,{live:true}));
 return {day:c.day,mode:canManage?'personnel':'shift',units,branches:[],people:d.people.filter(p=>people.has(p.id)),shifts:d.shifts.filter(s=>shifts.has(s.id)),workplaces,employment,shift_units,regimes,places,reporting,production_report_pairs,closures:d.closures.filter(r=>r.kind==='place'?pi.has(r.link_id):r.kind==='reporting'&&ri.has(r.link_id)),can_manage:canManage,can_place:gs.some(x=>x.place)};
}
export function changePersonnelLinks(db,c,f){
 const gs=grants(db,c);must(gs.length,403,'Нет полномочий на организационные связи сотрудников');
 must(f&&typeof f==='object'&&!Array.isArray(f),400,'Неверная команда');
 const e=id=>tableRow(db,'person_assignment',id),w=id=>isId(id)?one(db,'SELECT * FROM workplace WHERE id=? AND archived=0',[id]):null;
 const allowed=(entry,es,place=null)=>es.every(x=>employeeAllowed(db,c,entry.g,x,{live:true}))&&(!place||placeAllowed(db,c,entry.g,es[0],place,true));
 const notBackdated=()=>must(typeof f.valid_from==='string'&&f.valid_from>=c.day,422,'Новая связь действует не ранее текущего дня');
 if(f.command==='confirm_regime'){
  must(gs.some(x=>x.manage&&allowed(x,[e(f.employment_id)])),403,'Кадровое назначение недоступно');
 }else if(f.command==='assign_place'){
  notBackdated();const p=w(f.workplace_id);must(p&&gs.some(x=>x.place&&allowed(x,[e(f.employment_id)],p)&&active(x.g,f.valid_from)),403,'Сотрудник или рабочее место вне действующей области');
 }else if(f.command==='assign_reporting'){
  notBackdated();const subject=e(f.subject_employment_id),manager=e(f.manager_employment_id),authority=gs.find(x=>x.manage&&allowed(x,[subject,manager])&&active(x.g,f.valid_from));
  must(authority,403,'Обе стороны связи должны входить в одну область руководителя');
  if(f.kind==='direct'&&!inside(db,manager.unit_id,subject.unit_id)){
   const proof=productionReportProof(db,c,subject,manager,authority.g);
   must(proof&&f.valid_from===c.day,422,'Для межподразделенческой производственной связи нужны подтверждённые назначения обеих сторон и начало сегодня');
   const result=changeOrgLinks(db,c,f,{externalProductionReport:true});recordProductionReport(db,c,result.id,proof);return result;
  }
 }else if(f.command==='close'&&f.kind==='place'){
  const r=tableRow(db,'lc9_place_assignment',f.id),p=r&&w(r.workplace_id);
  must(r&&p&&gs.some(x=>x.place&&allowed(x,[e(r.employment_id)],p)),403,'Связь рабочего места недоступна');
 }else if(f.command==='close'&&f.kind==='reporting'){
  const r=tableRow(db,'lc9_reporting_line',f.id);
  must(r&&gs.some(x=>x.manage&&allowed(x,[e(r.subject_employment_id),e(r.manager_employment_id)])),403,'Связь подчинённости недоступна');
 }else throw new PilotError(403,'Команда не входит в полномочия руководителя');
 return changeOrgLinks(db,c,f);
}
