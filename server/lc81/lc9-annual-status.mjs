// LC9 annual control: external confirmation is a scoped, separately
// authorized decision. It never issues a role or operation permission.
import {rows,uuid,isId} from '../../src/core/db.js';
import {instructorStatuses,instructorWorkPeriods,registerInstructorStatus,closeInstructorStatus,statusActive,statusEnd,validStatusDate} from '../../src/modules/training/instructor-status.js';
import {annualResource,annualAllowed,annualPerson,annualStatusReadable,annualReadable,annualCohort,annualRow} from './lc9-annual-coverage.mjs';
import {excelJS} from './form-commands.mjs';
import {programResource} from './read-policy.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(f,k)=>f&&typeof f==='object'&&!Array.isArray(f)&&Object.keys(f).length===k.length&&k.every(x=>Object.hasOwn(f,x));
const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<=500;
const rights=['authorization.read','audit.read','audit.detail'];
const name=(a,id)=>annualPerson(a,id)?.data.display_name??null;
const unitName=(a,id)=>a.read('org.read',id)?.data.name??null;
const unitResource=id=>({data:{},self:null,units:[id],assigned:[]});
const cohortResource=(db,a,g)=>annualResource(db,a,g.personId,[...g.periods.map(p=>p.unit_id),...g.confirmations.map(s=>s.unit_id)]);
const currentResource=(db,a,p)=>annualResource(db,a,p.personId,p.periods.map(q=>q.unit_id));
const canConfirm=(db,a,p)=>!!a.personId&&p.personId!==a.personId&&!!annualPerson(a,p.personId)&&rights.every(k=>annualAllowed(a,k,p.personId,currentResource(db,a,p)))&&annualAllowed(a,'instructor.status.confirm',p.personId,currentResource(db,a,p));
const canClose=(db,a,s)=>!!a.personId&&s.person_id!==a.personId&&s.rev===1&&statusActive(s,a.day)&&annualStatusReadable(db,a,s)&&annualAllowed(a,'instructor.status.close',s.id,annualResource(db,a,s.person_id,[s.unit_id],[s.valid_from]));
function checkedFilter(db,a,f){
 must(exact(f,['year','person_id','unit_id']),400,'Неверный фильтр годового контроля');
 const year=f.year??a.day.slice(0,4),person_id=f.person_id??'',unit_id=f.unit_id??'';
 must(typeof year==='string'&&/^\d{4}$/.test(year)&&validStatusDate(year+'-01-01')&&year<=a.day.slice(0,4)&&(!person_id||isId(person_id))&&(!unit_id||isId(unit_id)),400,'Выберите календарный год и доступную область');
 must(rights.every(k=>a.permissions.includes(k)),403,'Годовой контроль недоступен');
 if(unit_id)must(!!a.read('org.read',unit_id)&&rights.every(k=>annualAllowed(a,k,unit_id,unitResource(unit_id))),403,'Область годового контроля недоступна');
 return {year,person_id,unit_id};
}
const observation=(a,q,result)=>({id:q.id,date:q.fact_on,observed_at:q.observed_at,operation:a.read('operation.read',q.operation_id)?.data.name??null,result,reason:q.reason??null});
export function instructorAnnualView(db,a,f){
 const filter=checkedFilter(db,a,f),{year,person_id,unit_id}=filter;
 const cohort=annualCohort(db,a,year,unit_id).filter(g=>!person_id||g.personId===person_id);
 const readable=cohort.filter(g=>annualReadable(db,a,g));
 if(person_id)must(readable.length===1,404,'Годовой контроль сотрудника недоступен');
 const items=readable.map(g=>({...annualRow(a,g),
  periods:g.periods.map(p=>({from:p.from,to:p.to,unit:unitName(a,p.unit_id)})),
  confirmations:g.confirmations.map(s=>({id:s.id,rev:s.rev,valid_from:s.valid_from,valid_to:s.valid_to,unit:unitName(a,s.unit_id),basis:s.basis,confirmed_at:s.confirmed_at,confirmed_by:name(a,s.confirmed_by),closed_on:s.closed_on,closed_by:s.closed_by?name(a,s.closed_by):null,closure_reason:s.closure_reason,can_close:canClose(db,a,s)})),
  observations:[...g.audits.map(q=>observation(a,q,'Зачтён')),...g.duplicates.map(q=>observation(a,q,'Дубль')),...g.unlinked.map(q=>observation(a,q,'Не зачтён'))].sort((x,y)=>String(x.date??x.observed_at).localeCompare(String(y.date??y.observed_at))||x.id.localeCompare(y.id))
 }));
 const units=rows(db,'SELECT id,name FROM org_unit WHERE archived=0 ORDER BY name,id').filter(u=>!!a.read('org.read',u.id)&&rights.every(k=>annualAllowed(a,k,u.id,unitResource(u.id))));
 const people=year===a.day.slice(0,4)?instructorWorkPeriods(db,a.day,a.day).filter(p=>(!person_id||p.personId===person_id)&&(!unit_id||p.periods.some(q=>q.unit_id===unit_id))&&canConfirm(db,a,p)&&!instructorStatuses(db,p.personId).some(s=>statusActive(s,a.day))).map(p=>({id:p.personId,name:name(a,p.personId)})):[];
 const can_export=!!a.personId&&readable.length>0&&readable.every(g=>annualAllowed(a,'forms.export',g.personId,cohortResource(db,a,g)));
 return {day:a.day,filter,items,units,people,can_export};
}
export function changeInstructorStatus(db,a,f){
 must(a.personId&&f&&['confirm','close'].includes(f.command),403,'Подтверждение внешнего статуса недоступно');
 if(f.command==='confirm'){
  must(exact(f,['command','person_id','valid_from','valid_to','basis'])&&isId(f.person_id)&&f.valid_from===a.day&&(f.valid_to===null||validStatusDate(f.valid_to)&&f.valid_to>=f.valid_from)&&text(f.basis),400,'Укажите сотрудника, основание и период с текущей даты предприятия; обратный зачёт не включён');
  const p=instructorWorkPeriods(db,a.day,a.day).find(q=>q.personId===f.person_id);
  must(p&&canConfirm(db,a,p),403,'Самоподтверждение или внешнее подтверждение вне полномочий');
  const units=[...new Set(p.periods.map(q=>q.unit_id))];must(units.length===1,422,'Неоднозначное подразделение инструктора');
  const id=uuid();let out;try{out=registerInstructorStatus(db,{id,person_id:f.person_id,unit_id:units[0],valid_from:f.valid_from,valid_to:f.valid_to,basis:f.basis,confirmed_by:a.personId,confirmed_at:a.at})}catch(e){throw new PilotError(409,String(e.message))}
  a.audit('instructor.status.confirm',id);return out;
 }
 must(exact(f,['command','id','expected_revision','reason'])&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&text(f.reason),400,'Укажите основание закрытия периода');
 const s=instructorStatuses(db).find(q=>q.id===f.id);
 must(s&&annualStatusReadable(db,a,s),404,'Подтверждение недоступно');
 must(s.rev===f.expected_revision&&s.rev===1,409,'Подтверждение изменено или закрыто');
 must(canClose(db,a,s),403,'Закрытие периода недоступно');
 let out;try{out=closeInstructorStatus(db,s.id,{expected_revision:s.rev,closed_on:a.day,closed_by:a.personId,closure_reason:f.reason,closed_at:a.at})}catch(e){throw new PilotError(422,String(e.message))}
 a.audit('instructor.status.close',s.id);return out;
}
export function checkInstructorStatusIntegrity(db){
 const list=instructorStatuses(db),previous=new Map();
 for(const s of list){
  must(validStatusDate(s.valid_from)&&(s.valid_to===null||validStatusDate(s.valid_to)&&s.valid_to>=s.valid_from)&&text(s.basis)&&s.person_id!==s.confirmed_by&&Number.isFinite(Date.parse(s.confirmed_at)),503,'Повреждён внешний статус инструктора');
  if(s.rev===2)must(validStatusDate(s.closed_on)&&s.closed_on>=s.valid_from&&(!s.valid_to||s.closed_on<=s.valid_to)&&s.closed_by!==s.person_id&&text(s.closure_reason)&&Number.isFinite(Date.parse(s.closed_at)),503,'Повреждена история закрытия статуса');
  const log=rows(db,"SELECT a.action,u.person_id FROM lc81_audit a JOIN lc81_account u ON u.id=a.actor_account_id WHERE a.target_id=? AND a.action IN('instructor.status.confirm','instructor.status.close')",[s.id]);
  must(log.length===s.rev&&log.some(l=>l.action==='instructor.status.confirm'&&l.person_id===s.confirmed_by)&&(s.rev===1||log.some(l=>l.action==='instructor.status.close'&&l.person_id===s.closed_by)),503,'Нет подтверждённой истории статуса инструктора');
  must(!previous.has(s.person_id)||previous.get(s.person_id)<s.valid_from,503,'Пересекающиеся периоды внешнего статуса');previous.set(s.person_id,statusEnd(s));
 }
}
export function annualWorkbook(db,a,f){
 must(exact(f,['kind','year','person_id','unit_id'])&&f.kind==='annual_l1',400,'Неверный запрос выгрузки');
 const d=instructorAnnualView(db,a,{year:f.year,person_id:f.person_id,unit_id:f.unit_id});
 must(d.can_export,403,'Выгрузка годового контроля недоступна');
 const X=excelJS(),book=new X.Workbook();
 const sheet=(title,headers,data)=>{const s=book.addWorksheet(title);s.addRow(headers);for(const r of data)s.addRow(r.map(v=>v??''));s.columns.forEach(c=>{c.width=24});s.getRow(1).font={bold:true};s.views=[{state:'frozen',ySplit:1}];return s};
 const y=d.filter.year;
 sheet('Годовой контроль',['Год','Инструктор','ID сотрудника','Норма','Зачтено','Осталось','Состояние','Дубли','Не зачтено'],d.items.map(r=>[y,r.person,r.person_id,r.required,r.actual,r.remaining,r.status,r.duplicates,r.unlinked]));
 sheet('Внешние подтверждения',['Год','Инструктор','ID','Начало','До','Закрыто','Подразделение','Основание','Кто подтвердил','Когда','Кто закрыл','Причина закрытия'],d.items.flatMap(r=>r.confirmations.map(s=>[y,r.person,s.id,s.valid_from,s.valid_to,s.closed_on,s.unit,s.basis,s.confirmed_by,s.confirmed_at,s.closed_by,s.closure_reason])));
 sheet('Рабочие периоды',['Год','Инструктор','Начало','До','Подразделение'],d.items.flatMap(r=>r.periods.map(p=>[y,r.person,p.from,p.to,p.unit])));
 sheet('Факты и исключения',['Год','Инструктор','Дата инструктажа','Дата наблюдения','Операция','Результат зачёта','Причина','ID аудита'],d.items.flatMap(r=>r.observations.map(q=>[y,r.person,q.date,q.observed_at,q.operation,q.result,q.reason,q.id])));
 sheet('Основания',['Параметр','Значение'],[['Дата предприятия',d.day],['Год',y],['Область',d.filter.unit_id||'Все доступные записи'],['Сотрудник',d.filter.person_id||'Все доступные записи'],['Правило','Одно назначение на дату связанного инструктажа; только L1 на 20 вопросов с наблюдением, внешним статусом и рабочим периодом.'],['Примечание','Неподтверждённым норма не назначается. Отображаются только записи с полным доступом к исходным фактам.']]);
 a.audit('instructor.annual.export',d.filter.person_id||d.filter.unit_id||programResource(db).units[0]);
 return {book,filename:'TWI-03-L1-ANNUAL-'+y+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
}
