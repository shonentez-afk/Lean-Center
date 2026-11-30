// Personnel history is immutable. Change employment with two native events in
// the same checkpoint transaction, never with a direct SQL overwrite.
import {one,rows,uuid,isId,applyEvent,recordPayload} from '../../src/core/db.js';
import {employmentResource,taskResource,trainingAssignmentResource} from './read-policy.mjs';
import {confirmedRegime,datedShiftChoices,knownShift,managedEmployment,checkKnownShift,requireTransferRegime,changeOrgLinks} from './lc9-org-links.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(ok,status,message)=>{if(!ok)throw new PilotError(status,message)};
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const previousDay=d=>new Date(Date.parse(d+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const refs=[['profession_id','profession','profession.read'],['position_id','position','position.read'],['shift_id','work_shift','shift.read']];
const scope=(a,action,id,r)=>!!r&&a.scope(action,id,r);
const label=(a,action,id)=>id?a.read(action,id)?.data.name??null:null;
const personName=(a,id)=>a.read('person.read_directory',id)?.data.display_name??a.read('person.read_basic',id)?.data.display_name??null;
function current(db,id,day){const x=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[id,day,day]);return x.length===1?x[0]:null}
function canTransfer(db,a,x){
 if(!a.personId||!x||x.person_id===a.personId||x.valid_to!==null)return false;
 if(one(db,'SELECT id FROM person_assignment WHERE person_id=? AND valid_from>?',[x.person_id,x.valid_from]))return false;
 const r=employmentResource(db,x,a.day);
 return !!a.read('employment.read',x.id)&&!!a.read('person.read_directory',x.person_id)&&scope(a,'employment.detail',x.id,r)&&scope(a,'employment.transfer',x.id,r);
}
export function canReleaseEmployment(db,a,x){
 return !!x&&x.valid_from<=a.day&&canTransfer(db,a,x)&&a.transferAllowed(x.id,x.unit_id);
}
export function personnelView(db,a,action,x){
 const p=personName(a,x.person_id);
 const state=x.valid_from>a.day?'Запланировано':x.valid_to&&x.valid_to<a.day?'Завершено':'Действует';
 if(action==='role_assignment.read')return {...x,person_name:p,role:label(a,'role.read',x.role_id),state};
 const r=one(db,'SELECT * FROM person_assignment WHERE id=?',[x.id]);
 return {...x,person_name:p,unit:label(a,'org.read',x.unit_id),profession:label(a,'profession.read',x.profession_id),position:label(a,'position.read',x.position_id),shift:label(a,'shift.read',x.shift_id)??x.shift_code,state,can_transfer:canReleaseEmployment(db,a,r)};
}
// No counts or titles from unreadable tasks/assignments. A transfer does
// not silently cancel training, duplicate records or reassign a task owner.
export function transferReview(db,a,person){
 const tasks=rows(db,"SELECT * FROM action_item WHERE owner_id=? AND state IN('open','in_progress','implemented','ineffective') ORDER BY due_on,id",[person]).flatMap(t=>{
  const v=a.read('task.read',t.id),r=v&&taskResource(db,t,a.day);
  return r&&scope(a,'task.detail',t.id,r)?[{id:t.id,title:v.data.title,due_on:t.due_on,state:t.state}]:[];
 });
 const training=rows(db,"SELECT * FROM training_assignment WHERE (trainee_id=? OR mentor_id=? OR supervisor_id=?) AND state IN('planned','in_progress') ORDER BY due_on,id",[person,person,person]).flatMap(t=>{
  const v=a.read('training.read',t.id),r=v&&trainingAssignmentResource(db,t.id,a.day);
  return r&&scope(a,'training.detail',t.id,r)?[{id:t.id,title:a.read('operation.read',t.operation_id)?.data.name??'Назначение обучения',due_on:t.due_on,state:t.state}]:[];
 });
 return {tasks,training};
}
export function employmentDetail(db,a,id){
 const old=isId(id)&&one(db,'SELECT * FROM person_assignment WHERE id=?',[id]),r=employmentResource(db,old,a.day);
 must(old&&a.read('employment.read',id)&&scope(a,'employment.detail',id,r),404,'Назначение недоступно');
 const d=personnelView(db,a,'employment.read',old),can=canReleaseEmployment(db,a,old);
 const result={...d,day:a.day,earliest:old.valid_from>=a.day?new Date(Date.parse(old.valid_from+'T00:00:00Z')+86400000).toISOString().slice(0,10):a.day,can_transfer:can,units:[],references:{}};
 if(!can)return result;
 result.units=rows(db,'SELECT id FROM org_unit WHERE archived=0 ORDER BY name,id').flatMap(({id})=>{
  const v=a.read('org.read',id),joined={...r,units:[...new Set([...r.units,id])]};
  return v&&a.transferAllowed(old.id,id)&&scope(a,'employment.transfer',old.id,joined)&&scope(a,'employment.read',old.id,joined)&&scope(a,'employment.detail',old.id,joined)?[{id,name:v.data.name}]:[];
 });
 const visibleUnits=result.units.map(x=>x.id);
 result.can_transfer=visibleUnits.length>0;
 if(!result.can_transfer)return result;
 // Shared catalogue names are scoped to this form, not the general API.
 const reference_units={},shiftChoices=[];
 for(const [key,t,action] of refs){
  const units=visibleUnits.filter(unit=>a.transferAllowed(old.id,unit,[action]));
  reference_units[key]=units;
  let choices=units.length?rows(db,'SELECT id,name FROM '+t+' WHERE archived=0 ORDER BY name,id'):[];
  if(key==='shift_id'){
   shiftChoices.push(...datedShiftChoices(db,units,choices.map(v=>v.id)));
   const ids=new Set(shiftChoices.map(v=>v.shift_id));choices=choices.filter(v=>ids.has(v.id));
  }
  result.references[key]=choices;
 }
 result.organisation={mode:confirmedRegime(db,old.id),reference_units,shift_choices:shiftChoices,workplace_choices:rows(db,'SELECT id,unit_id FROM workplace WHERE archived=0 ORDER BY name,id').flatMap(w=>{
  const v=visibleUnits.includes(w.unit_id)&&a.transferAllowed(old.id,w.unit_id,['workplace.read'])&&a.read('workplace.read',w.id);
  return v?[{id:w.id,unit_id:w.unit_id,name:v.data.name,code:v.data.code}]:[];
 }),review:transferReview(db,a,old.person_id)};
 if(reference_units.profession_id.includes(old.unit_id))result.profession=result.references.profession_id.find(v=>v.id===old.profession_id)?.name??result.profession;
 if(reference_units.position_id.includes(old.unit_id))result.position=result.references.position_id.find(v=>v.id===old.position_id)?.name??result.position;
 if(reference_units.shift_id.includes(old.unit_id)&&shiftChoices.some(v=>v.unit_id===old.unit_id&&v.shift_id===old.shift_id))result.shift=result.references.shift_id.find(v=>v.id===old.shift_id)?.name??result.shift;
 return result;
}
export function transferEmployment(db,a,f,site){
 const fields=['id','expected_revision','unit_id','profession_id','position_id','shift_id','valid_from'],extended=exact(f,[...fields,'mode','workplace_ids','reason']);
 must((extended||exact(f,fields))&&isId(f.id)&&isId(f.unit_id)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>0&&date(f.valid_from)&&f.valid_from>=a.day,400,'Неверные параметры назначения');
 if(extended)must(typeof f.reason==='string'&&f.reason.trim().length>0&&f.reason.length<=500&&Array.isArray(f.workplace_ids)&&f.workplace_ids.length<=32&&f.workplace_ids.every(isId)&&new Set(f.workplace_ids).size===f.workplace_ids.length,422,'Укажите основание и корректный список мест');
 const old=one(db,'SELECT * FROM person_assignment WHERE id=?',[f.id]),r=employmentResource(db,old,a.day);
 must(old&&old.valid_from<=a.day&&canTransfer(db,a,old),403,'Перемещение недоступно');
 must(old.rev===f.expected_revision,409,'Назначение изменилось');
 must(f.valid_from>old.valid_from,422,'Начало нового назначения должно быть позже начала предыдущего');
 must(a.read('org.read',f.unit_id),403,'Подразделение недоступно');
 const joined={...r,units:[...new Set([...r.units,f.unit_id])]};
 must(['employment.transfer','employment.read','employment.detail'].every(k=>scope(a,k,old.id,joined)),403,'Нужно единое полномочие на исходное и целевое подразделения');
 if(extended){
  const actions=refs.filter(([key])=>f[key]!==null).map(v=>v[2]);
  if(f.workplace_ids.length)actions.push('workplace.read');
  must(a.transferAllowed(old.id,f.unit_id,actions),403,'Нужно единое полномочие на кадровый перевод, оба подразделения и выбранные справочники');
  for(const [key,t] of refs)must(f[key]===null||isId(f[key])&&one(db,'SELECT id FROM '+t+' WHERE id=? AND archived=0',[f[key]]),403,'Кадровый справочник недоступен');
 }else{
  for(const [key,t,action] of refs)must(f[key]===null||isId(f[key])&&a.read(action,f[key]),403,'Кадровый справочник недоступен');
 }
 // Never bypass the dated organisation model with the old request shape.
 must(extended||!managedEmployment(db,old)&&!knownShift(db,f.shift_id),422,'Для подтверждённых организационных связей используйте новый кадровый перевод');
 checkKnownShift(db,f.unit_id,f.shift_id,f.valid_from);
 if(extended){
  requireTransferRegime(db,f);
  for(const id of f.workplace_ids){
   const w=a.read('workplace.read',id)?.data;
   must(w&&w.unit_id===f.unit_id,403,'Рабочее место недоступно в выбранном подразделении');
  }
 }
 must(['unit_id','profession_id','position_id','shift_id'].some(k=>old[k]!==f[k])||old.shift_code,422,'Назначение не изменилось');
 return commitAuthorizedEmploymentTransfer(db,a,old,f,site,extended);
}
// Internal shared write path, never exposed as a store or HTTP command.
// Call only after all single-grant or two-party checks in the same mutation.
export function commitAuthorizedEmploymentTransfer(db,a,old,f,site,extended){
 // All references are checked before either event. A failing second event
 // rolls back both through store.mutate; the old row is never deleted.
 const id=uuid(),close=uuid(),create=uuid();
 try{
  applyEvent(db,{id:close,entity_type:'person_assignment',entity_id:old.id,operation:'update',expected_revision:old.rev,payload:{...recordPayload('person_assignment',old),valid_to:previousDay(f.valid_from)},occurred_at:a.at});
  applyEvent(db,{id:create,entity_type:'person_assignment',entity_id:id,operation:'create',expected_revision:0,payload:{person_id:old.person_id,unit_id:f.unit_id,profession_id:f.profession_id,position_id:f.position_id,shift_id:f.shift_id,shift_code:null,valid_from:f.valid_from,valid_to:null},occurred_at:a.at});
 }catch(e){throw new PilotError(422,'Перемещение: '+String(e.message||'ошибка').split('\n')[0].slice(0,240))}
 if(extended){
  // The trusted transfer capability already covers source+destination and
  // every requested workplace. No separate bootstrap role is inferred.
  const ctx={accountId:a.accountId,site,day:a.day,at:a.at,audit:a.audit};
  changeOrgLinks(db,ctx,{command:'confirm_regime',employment_id:id,mode:f.mode,note:f.reason});
  for(const workplace_id of f.workplace_ids)changeOrgLinks(db,ctx,{command:'assign_place',employment_id:id,workplace_id,valid_from:f.valid_from,valid_to:null,note:f.reason});
  db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?),(?,?)',['reason:'+close,f.reason.trim(),'reason:'+create,f.reason.trim()]);
 }
 a.audit('employment.transfer.close',close);a.audit('employment.transfer.create',create);
 return {id,rev:1,closed_id:old.id,closed_revision:old.rev+1};
}
