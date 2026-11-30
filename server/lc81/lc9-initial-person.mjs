// LC9.2E: first personnel assignment from the ordinary directory editor.
// Account creation and access assignment are deliberately not dependencies.
import {one,rows,isId,foldKey} from '../../src/core/db.js';
import {applyDirectoryCommand} from './directory-commands.mjs';
import {changeOrgLinks,requireTransferRegime,datedShiftChoices} from './lc9-org-links.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const catalog=Object.freeze({'profession.read':'profession','position.read':'position','shift.read':'work_shift'});
const fieldActions=Object.freeze({profession_id:'profession.read',position_id:'position.read',shift_id:'shift.read'});
const live=(db,t,id)=>isId(id)?one(db,'SELECT id,code,name FROM '+t+' WHERE id=? AND archived=0',[id]):null;
const canCreate=(a,id)=>isId(id)&&!!a.read('org.read',id)&&a.allows('person.create','org.read',id);
function catalogRead(db,a,action,id,unit){
 if(!Object.hasOwn(catalog,action)||!a.catalogAllowed(action,unit))return null;
 const x=live(db,catalog[action],id);
 return x?{data:x}:null;
}
// The visible unit choices and catalog eligibility use the same authority as
// create. Shared profession/position names do not expose personnel or facts.
// Shift choices additionally come from dated local ownership.
export function initialPersonnelOptions(db,a){
 const units=rows(db,'SELECT id FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>canCreate(a,x.id)).map(x=>x.id);
 const allowed={};
 const lists={};
 for(const [action,t] of Object.entries(catalog)){
  allowed[t]=units.filter(id=>a.catalogAllowed(action,id));
  lists[t]=allowed[t].length?rows(db,'SELECT id,code,name FROM '+t+' WHERE archived=0 ORDER BY name,id'):[];
 }
 const shifts=datedShiftChoices(db,allowed.work_shift,lists.work_shift.map(x=>x.id));
 const shiftIds=new Set(shifts.map(x=>x.shift_id));
 lists.work_shift=lists.work_shift.filter(x=>shiftIds.has(x.id));
 const unitSet=new Set(units);
 const workplaces=rows(db,'SELECT id,unit_id,code,name FROM workplace WHERE archived=0 ORDER BY name,id').filter(w=>unitSet.has(w.unit_id)&&a.read('workplace.read',w.id));
 return {allowed,lists,shifts,workplaces};
}
export function createInitialEmployee(db,a,f){
 must(exact(f,['type','operation','id','expected_revision','fields','initial'])&&f.type==='person'&&f.operation==='create'&&f.id===null&&f.expected_revision===0,400,'Неверная команда первого назначения');
 const v=f.fields,x=f.initial;
 must(exact(v,['employee_code','display_name','unit_id','profession_id','position_id','shift_id'])&&typeof v.employee_code==='string'&&v.employee_code.trim().length>0&&v.employee_code.length<=500&&typeof v.display_name==='string'&&v.display_name.trim().length>0&&v.display_name.length<=500&&isId(v.unit_id)&&Object.keys(fieldActions).every(k=>v[k]===null||isId(v[k])),400,'Заполните карточку и кадровые справочники');
 must(exact(x,['valid_from','mode','workplace_ids','reason'])&&date(x.valid_from)&&x.valid_from<=a.day&&['day_5_2','shift'].includes(x.mode)&&Array.isArray(x.workplace_ids)&&x.workplace_ids.length<=32&&x.workplace_ids.every(isId)&&new Set(x.workplace_ids).size===x.workplace_ids.length&&typeof x.reason==='string'&&x.reason.trim().length>0&&x.reason.length<=500,422,'Укажите режим, дату начала, места и основание');
 must(canCreate(a,v.unit_id),403,'Нет полномочия создавать сотрудника в подразделении');
 // No existence oracle about a matching employee outside the caller's area.
 must(!rows(db,'SELECT employee_code FROM person').some(p=>foldKey(p.employee_code)===foldKey(v.employee_code)),409,'Табельный номер конфликтует с существующей или недоступной записью. Если это перевод, оформите кадровый запрос.');
 for(const [k,action] of Object.entries(fieldActions))if(v[k]!==null)must(catalogRead(db,a,action,v[k],v.unit_id),403,'Кадровый справочник недоступен');
 requireTransferRegime(db,{unit_id:v.unit_id,shift_id:v.shift_id,mode:x.mode,valid_from:x.valid_from});
 for(const id of x.workplace_ids){const w=a.read('workplace.read',id)?.data;must(w&&w.unit_id===v.unit_id,403,'Рабочее место недоступно в выбранном подразделении')}
 const scopedRead=(action,id)=>Object.hasOwn(catalog,action)?catalogRead(db,a,action,id,v.unit_id):a.read(action,id);
 const {initial,...command}=f;
 const r=applyDirectoryCommand(db,command,{...a,read:scopedRead,initialDate:x.valid_from});
 const e=one(db,'SELECT id FROM person_assignment WHERE person_id=? AND valid_from=?',[r.id,x.valid_from]);must(e,503,'Первое назначение не создано');
 const ctx={accountId:a.accountId,site:a.site,day:a.day,at:a.at,audit:a.audit};
 changeOrgLinks(db,ctx,{command:'confirm_regime',employment_id:e.id,mode:x.mode,note:x.reason});
 for(const workplace_id of x.workplace_ids)changeOrgLinks(db,ctx,{command:'assign_place',employment_id:e.id,workplace_id,valid_from:x.valid_from,valid_to:null,note:x.reason});
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',['reason:'+e.id,x.reason.trim()]);
 a.audit('lc9.person.initial',e.id);
 return {...r,employment_id:e.id};
}
