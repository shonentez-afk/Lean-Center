// Read-only views of the approved monthly sheet. No synthetic generic
// matrix.read grant, no full-sheet metadata, no hidden evaluator/mentor links.
import {createHash} from 'node:crypto';
import {one,rows,isId,canonical} from '../../src/core/primitives.js';
import {matrixFromRecord,matrixProjection,closedMatrixSnapshot,sliceMatrixProjection,matrixEnterpriseLabel,LEVEL_TEXT} from '../../src/modules/training/matrix-view.js';
import {shiftWorkspaceGrants} from './lc9-shift-workspace.mjs';
import {shiftDirectoryAllows} from './lc9-shift-boundary.mjs';
import {confirmedRegime} from './lc9-org-links.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(f,k)=>f&&typeof f==='object'&&!Array.isArray(f)&&Object.keys(f).length===k.length&&k.every(x=>Object.hasOwn(f,x));
function employment(db,id,on){
 if(!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]))return null;
 const matches=rows(db,"SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[id,on,on]);
 return matches.length===1?matches[0]:null;
}
// Existing self-role profiles deliberately have no aggregate matrix.read.
// Their own assessment + development + basic-person permissions authorize
// only this personal summary, not an original document or another row.
function ownAccess(a,id,units){
 const res={data:{},self:id,units:[...new Set(units)],assigned:[]};
 return a.scope('matrix.read',id,res)||['person.read_basic','assessment.read','development.read'].every(k=>a.scope(k,id,res));
}
function scope(db,c,a,f){
 must(a.personId&&!c.bootstrap,403,'Личный или сменный лист недоступен');
 if(f.kind==='self'){
  must(f.grant_id===null,400,'Личный лист не принимает полномочие смены');
  const current=employment(db,a.personId,a.day);
  must(current&&ownAccess(a,a.personId,[current.unit_id]),403,'Личная матрица недоступна');
  return {kind:'self',current,person_id:a.personId};
 }
 must(f.kind==='shift'&&isId(f.grant_id),400,'Укажите точное полномочие смены');
 const grants=shiftWorkspaceGrants(db,c);
 must(grants.length,403,'Нет полномочий на матрицу смены');
 const g=grants.find(x=>x.grant_id===f.grant_id);must(g,404,'Область смены недоступна');
 return {kind:'shift',...g};
}
function rowsFor(db,a,s,m,snap){
 if(m.base_on>a.day||m.state!=='active'&&!snap)return [];
 if(s.kind==='self'){
  const self=m.roster.find(r=>r.person_id===s.person_id);if(!self)return [];
  const base=snap?snap.roster.find(r=>r.person_id===s.person_id)?.base_membership:employment(db,s.person_id,m.base_on);
  if(base?.unit_id!==m.unit_id||!snap&&s.current.unit_id!==m.unit_id)return [];
  if(!ownAccess(a,s.person_id,[s.current.unit_id,m.unit_id]))return [];
  return [self];
 }
 if(m.unit_id!==s.unit_id)return [];
 const boundary={kind:'shift',unit_id:s.unit_id,shift_id:s.shift_id},member=(id,day)=>{
  const e=employment(db,id,day);
  return !!e&&confirmedRegime(db,e.id)==='shift'&&shiftDirectoryAllows(db,boundary,'person.read_directory',id,day);
 };
 const pinned=new Map((snap?.roster??[]).map(r=>[r.person_id,r]));
 return m.roster.filter(r=>{
  if(!member(r.person_id,a.day)||!member(r.person_id,m.base_on))return false;
  if(!snap)return true;
  const p=pinned.get(r.person_id),match=x=>x?.unit_id===s.unit_id&&x.shift_id===s.shift_id&&x.regime==='shift';
  return match(p?.base_membership)&&match(p?.closing_membership)&&member(r.person_id,snap.closed_on);
 });
}
function columnsFor(db,m,snap){
 return m.columns.flatMap((c,i)=>{
  const skill=one(db,'SELECT operation_id,archived FROM skill WHERE id=?',[c.skill_id]);
  if(!skill||(!snap&&skill.archived))return [];
  if(!c.document_id)return skill.operation_id?[]:[c];
  const d=one(db,"SELECT d.operation_id,d.archived,o.unit_id,o.archived op_archived FROM document d JOIN operation o ON o.id=d.operation_id WHERE d.id=? AND d.kind='sop'",[c.document_id]);
  if(!d||d.unit_id!==m.unit_id||d.operation_id!==skill.operation_id||!snap&&(d.archived||d.op_archived))return [];
  // Archived columns are only exposed with the operation recorded at closure.
  if(snap&&snap.columns[i]?.operation_id!==d.operation_id)return [];
  return [c];
 });
}
function info(db,a,s,raw){
 const m=matrixFromRecord(raw),snap=m.state==='retired'?closedMatrixSnapshot(db,m.id):null;
 if(snap&&snap.closed_on>a.day)return null;
 const people=rowsFor(db,a,s,m,snap);if(!people.length)return null;
 const columns=columnsFor(db,m,snap);if(!columns.length)return null;
 const unit=snap?.unit??one(db,'SELECT name FROM org_unit WHERE id=? AND archived=0',[m.unit_id])?.name;
 if(!unit)return null;
 return {m,snap,people,columns,summary:{id:m.id,unit,month:m.target_on.slice(0,7),version:m.version_no,state:m.state,base_on:m.base_on,closed_on:snap?.closed_on??null,correction:!!snap?.correction}};
}
function selection(db,a,s,id){
 const raw=one(db,"SELECT * FROM competency_matrix WHERE substr(code,1,5)='LC9M:' AND id=?",[id]),v=raw&&info(db,a,s,raw);
 must(v,404,'Матрица недоступна в выбранной области');
 return {...v,scope:s};
}
// Internal server selection, never returned as an API response.
export function scopedMatrixSelection(db,c,a,f){
 must(exact(f,['kind','grant_id','id'])&&['self','shift'].includes(f.kind)&&isId(f.id),400,'Неверный разрез матрицы');
 return selection(db,a,scope(db,c,a,f),f.id);
}
export function scopedMatrix(db,c,a,f){
 must(exact(f,['kind','grant_id','id'])&&['self','shift'].includes(f.kind)&&(f.id===null||isId(f.id)),400,'Неверный разрез матрицы');
 const s=scope(db,c,a,f),prefix="SELECT * FROM competency_matrix WHERE substr(code,1,5)='LC9M:'";
 if(f.id===null){
  const found=s.kind==='self'?rows(db,prefix+" AND EXISTS (SELECT 1 FROM json_each(roster_json) r WHERE json_extract(r.value,'$.person_id')=?) ORDER BY target_on DESC,created_at DESC,version_no DESC LIMIT 300",[s.person_id]):rows(db,prefix+" AND unit_id=? ORDER BY target_on DESC,created_at DESC,version_no DESC LIMIT 300",[s.unit_id]);
  const items=found.flatMap(r=>{const x=info(db,a,s,r);return x?[x.summary]:[]}).slice(0,60);
  return {kind:s.kind,day:a.day,items,limit:60};
 }
 const v=selection(db,a,s,f.id);
 const {m,snap,people,columns,summary}=v,selected=new Set(people.map(r=>r.person_id)),p=sliceMatrixProjection({...m,columns},matrixProjection(db,m,a.day),selected);
 const shift_label=s.kind==='shift'?(snap?snap.roster.find(r=>r.closing_membership?.shift_id===s.shift_id)?.closing_membership?.shift??null:s.shift):null;
 const result={kind:s.kind,day:p.day, ...summary,target_on:m.target_on,enterprise_name:matrixEnterpriseLabel(db,m,p.snapshot,id=>!!a.read('org.read',id)),shift_label,levels:LEVEL_TEXT,columns:columns.map(c=>({title:c.title})),roster:people.map(r=>({name:r.name,position:r.position,instructor:r.instructor})),cells:people.map(r=>columns.map(c=>{
  const x=p.cells.get(r.person_id+':'+c.skill_id);return {base:x.base,actual:x.actual,target:x.target,target_level:x.targetLevel,need:x.need,reason:x.reason,admission:x.admission,applicability:x.applicability?.status??null};
 })),byPerson:people.map(r=>p.byPerson.get(r.person_id)),bySkill:columns.map(c=>p.bySkill.get(c.skill_id)),totals:p.total};
 // Reading a scoped matrix does not automatically grant export. Check a
 // separate existing export permission against only the authorized slice.
 const resource={data:{},self:s.kind==='self'?s.person_id:null,units:[...new Set([m.unit_id,...(s.current?[s.current.unit_id]:[])])],assigned:[]};
 const export_token=a.scope('forms.export',m.id,resource)?createHash('sha256').update(canonical({actor:a.accountId,grant:f.grant_id,rev:m.rev,rows:people.map(r=>r.person_id),columns:columns.map(r=>[r.skill_id,r.document_id]),result})).digest('hex'):null;
 return {...result,export_token};
}
