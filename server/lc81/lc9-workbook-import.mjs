// LC9 whole-workbook initial directory import. Reuses the bounded XLSX
// parser, typed directory writes and dated organisational-link commands.
// Preview and commit use the same planner, never arbitrary client events.
import {createHash} from 'node:crypto';
import {one,rows,list,definitions,recordPayload,identityKey,foldKey,canonical} from '../../src/core/db.js';
import {cellText} from '../../src/modules/master-data/import-xlsx.js';
import {parseBook} from './import-commands.mjs';
import {applyDirectoryCommand} from './directory-commands.mjs';
import {DIRECTORIES} from './access-contract.mjs';
import {changeOrgLinks,confirmedRegime,requireTransferRegime} from './lc9-org-links.mjs';
import {excelJS} from './form-commands.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const MAX_ROWS=200,MAX_TOTAL=600;
const field=(key,label,required=true,date=false)=>({key,label,required,date});
const code=field('code','Код'),name=field('name','Название'),unit=field('unit','Код подразделения');
const from=field('from','Дата начала',true,true),to=field('to','Дата окончания',false,true);
const employee=field('employee','Табельный номер');
const specs=[
 ['org','Подразделения',[code,name,field('kind','Тип'),field('parent','Код родителя'),field('branch','Ветка'),field('branch_from','Дата ветки',true,true)]],
 ['profession','Профессии',[code,name]],
 ['position','Должности',[code,name]],
 ['shift','Смены',[unit,code,name,from,to]],
 ['equipment','Оборудование',[unit,code,name]],
 ['workplace','Рабочие места',[unit,code,name]],
 ['person','Сотрудники',[employee,field('name','ФИО'),unit,field('profession','Код профессии',false),field('position','Код должности',false),field('mode','Режим работы'),field('shift','Код смены',false),from]],
 ['operation','Операции',[unit,code,name,field('criticality','Критичность'),field('equipment','Код оборудования',false),field('workplace','Код рабочего места',false)]],
 ['place','Закрепления за местами',[employee,unit,field('workplace','Код рабочего места'),from,to]],
 ['reporting','Руководители и замещения',[employee,field('manager','Табельный номер руководителя'),field('kind','Вид связи'),from,to]]
];
const referenceSheets=new Set(['org','profession','position','shift']);
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const end=x=>x.valid_to??'9999-12-31';
const covers=(a,b)=>a.valid_from<=b.valid_from&&end(a)>=end(b);
const overlaps=(a,b)=>a.valid_from<=end(b)&&b.valid_from<=end(a);
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const linkRows=(db,t)=>exists(db,t)?rows(db,'SELECT * FROM '+t):[];
const root=(db,id)=>{const seen=new Set();while(id&&!seen.has(id)){seen.add(id);const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;if(r.parent_id===null)return id;id=r.parent_id}return null};
const labels={production:'Производство',commercial:'Коммерческая служба',shared:'Общая ветка',day_5_2:'5/2',shift:'Сменный',direct:'Непосредственный руководитель',substitute:'Замещение',normal:'Обычная',important:'Важная',critical:'Критическая'};
const aliases={
 branch:{'производство':'production','коммерческая служба':'commercial','общая ветка':'shared'},
 mode:{'5/2':'day_5_2','сменный':'shift'},
 kind:{'непосредственный руководитель':'direct','замещение':'substitute'},
 criticality:{'обычная':'normal','важная':'important','критическая':'critical'}
};
const enumValue=(value,key,allowed)=>{const v=aliases[key]?.[foldKey(value)]??value;must(allowed.includes(v),422,'Недопустимое значение: '+(value??'—'));return v};
export async function makeWholeWorkbook(siteCode,referenceOnly=false){
 const book=new (excelJS().Workbook)();
 for(const [key,title,fields] of specs){
  if(referenceOnly&&!referenceSheets.has(key))continue;
  const s=book.addWorksheet(title);s.columns=fields.map(f=>({header:f.label,key:f.key,width:f.date?20:f.key==='name'?35:27,style:{numFmt:'@'}}));
  s.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};s.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFB71923'}};s.views=[{state:'frozen',ySplit:1}];
 }
 const g=book.addWorksheet('Инструкция');g.getColumn(1).width=112;
 for(const t of ['Lean Center · первичное заполнение · LC9','Код уже созданного корневого предприятия: '+siteCode,'Корневое предприятие в книгу не добавляйте; используйте его код как родитель.','Коды и табельные номера — текст, включая ведущие нули. Даты: ГГГГ-ММ-ДД или дата Excel.','Не меняйте заголовки. Пустые листы разрешены; отсутствующие записи не удаляются.','Тип подразделения: Цех / Участок / Служба / Группа. Ветка: Производство / Коммерческая служба / Общая ветка. Дата ветки обязательна.','Смены: локальный код уникален в подразделении на период. Для 5/2 код смены оставьте пустым. Для бессрочного сотрудника нужна бессрочная связь смены.','Сотрудники: первое назначение — явная дата не позднее рабочего дня портала. Переводы и закрытие кадровых назначений оформляются отдельно.','Операции: критичность Обычная / Важная / Критическая. Оборудование и место могут быть пустыми.','Вид связи: Непосредственный руководитель / Замещение. Для замещения обязательна дата окончания.','Изменения существующих записей требуют разрешения. Закрытие/переписывание связей отдельной командой.','До 200 строк на лист, 600 всего, 2 МБ. Нет формул, макросов, внешних ссылок, ролей, паролей, оценок или финансов.'])g.addRow([t]);
 return Buffer.from(await book.xlsx.writeBuffer()).toString('base64');
}
export async function parseWholeWorkbook(f,commit=false){
 must(exact(f,['file','allow_updates','reason',...(commit?['token']:[])])&&typeof f.allow_updates==='boolean'&&typeof f.reason==='string'&&f.reason.trim().length>0&&f.reason.length<=500,400,'Укажите XLSX, разрешение обновления и основание');
 const {book,sha}=await parseBook(f.file),data=[],names=new Set();
 for(const sheet of book.worksheets){
  must(!names.has(sheet.name),422,'Повтор листа');names.add(sheet.name);
  if(sheet.name==='Инструкция')continue;
  const spec=specs.find(x=>x[1]===sheet.name);
  must(spec,422,'Неизвестный лист: '+sheet.name.slice(0,40));
  const [key,title,fields]=spec;
  must(sheet.rowCount-1<=MAX_ROWS&&sheet.columnCount===fields.length,422,'Лист '+title+': проверьте число колонок и лимит 200 строк');
  for(const [i,v] of fields.entries())must(sheet.getRow(1).getCell(i+1).value===v.label,422,'Лист '+title+': используйте заголовки шаблона');
  for(let n=2;n<=sheet.rowCount;n++){
   const raw=fields.map((_,i)=>sheet.getRow(n).getCell(i+1).value);
   if(raw.every(x=>x===null||x===undefined||x===''))continue;
   const item={key,sheet:title,row:n,values:{}};
   try{
    for(const [i,v] of fields.entries()){
     const x=cellText(raw[i],v,v.key);
     must(!v.required||x!==null,422,'Заполните '+v.label);must(x===null||x.length<=500,422,'Слишком длинное поле');
     must(!v.date||x===null||date(x),422,'Некорректная дата: '+v.label);item.values[v.key]=x;
    }
   }catch(e){item.error=String(e.message).slice(0,240)}
   data.push(item);must(data.length<=MAX_TOTAL,413,'Не более 600 строк во всей книге');
  }
 }
 must(data.length>0,422,'Нет строк данных');
 // Existing token contract binds the full file digest, update toggle and
 // reason (not row UUIDs, which are generated during each validation).
 return {type:'lc9-whole-book',sha,sheet:0,header_row:1,mapping:{reason:f.reason.trim()},allow_updates:f.allow_updates,reason:f.reason.trim(),data};
}
export function checkWholeScope(p,referenceOnly){
 must(!referenceOnly||p.data.every(x=>referenceSheets.has(x.key)),403,'Администратор справочников может импортировать только структуру, профессии, должности и смены. Остальные листы должны быть пустыми');
}
export function planWholeWorkbook(db,c,p,access){
 checkWholeScope(p,!c.bootstrap);
 const results=[],seen=new Set();
 function find(type,value,unitId=null,optional=false){
  if(!value){must(optional,422,'Не заполнена ссылка');return null}
  const a=list(db,type).filter(x=>foldKey(type==='person'?x.employee_code:x.code)===foldKey(value)&&(!unitId||x.unit_id===unitId));
  must(a.length===1&&!a[0].archived,422,'Ссылка отсутствует, неоднозначна или недоступна: '+value);
  const x=a[0],localUnit=type==='org_unit'?x.id:x.unit_id;
  must((!localUnit||root(db,localUnit)===c.site)&&!!access.read(DIRECTORIES[type].read,x.id),422,'Ссылка отсутствует, неоднозначна или недоступна: '+value);
  return x;
 }
 const ref=(type,v,u=null,optional=false)=>find(type,v,u,optional)?.id??null;
 const desc=(type,id)=>id?one(db,'SELECT * FROM '+type+' WHERE id=?',[id]):null;
 const show=(type,k,v)=>{
  if(v==null)return null;const f=definitions[type].fields[k],x=f?.ref&&desc(f.ref,v);
  return x?[x.employee_code||x.code,x.display_name||x.name].filter(Boolean).join(' · '):labels[v]||v;
 };
 function change(r,field,before,after){if(before!==after)r.changes.push({field,before,after})}
 function updated(r){if(r.status!=='create')r.status='update'}
 function allowUpdate(){must(p.allow_updates,422,'Изменение существующей записи требует явного разрешения')}
 function keyOnce(key){must(!seen.has(key),422,'Дубликат ключа внутри книги');seen.add(key)}
 function directory(type,v,r,{initialDate=null}={}){
  const key=identityKey(type,v),hits=list(db,type).filter(x=>identityKey(type,x)===key);
  must(key&&hits.length<=1&&hits.every(x=>!x.archived&&access.read(DIRECTORIES[type].read,x.id)),422,'Ключ конфликтует с существующей, архивной или недоступной записью');
  const old=hits[0]??null,fields=Object.keys(definitions[type].fields),prior=old?recordPayload(type,old):null;
  const next=Object.fromEntries(fields.map(k=>[k,v[k]??null]));
  if(old){if(type==='person')next.employee_code=old.employee_code;else next.code=old.code}
  if(old&&canonical(prior)===canonical(next))return old.id;
  if(old)allowUpdate();
  for(const k of fields)change(r,definitions[type].fields[k].label,show(type,k,prior?.[k]),show(type,k,next[k]));
  if(type==='person'&&!old)for(const k of ['unit_id','profession_id','position_id','shift_id'])next[k]=v[k]??null;
  const result=applyDirectoryCommand(db,{type,operation:old?'update':'create',id:old?.id??null,expected_revision:old?.rev??0,fields:next},{...access,...(initialDate?{initialDate}:{})});
  if(old)updated(r);else r.status='create';
  return result.id;
 }
 const link=(f)=>changeOrgLinks(db,c,{...f,note:p.reason});
 function datedEmployment(person,on,until){
  const personRow=find('person',person),all=rows(db,'SELECT * FROM person_assignment WHERE person_id=?',[personRow.id]),period={valid_from:on,valid_to:until};
  const hit=all.filter(x=>covers(x,period));
  must(hit.length===1&&!all.some(x=>x.id!==hit[0].id&&overlaps(x,period))&&root(db,hit[0].unit_id)===c.site,422,'Нет однозначного кадрового назначения на весь период');
  return hit[0];
 }
 function sameOrNewLink(r,table,match,f,description){
  const all=linkRows(db,table).filter(match);
  if(all.some(x=>x.valid_from===f.valid_from&&x.valid_to===f.valid_to))return;
  link(f);r.status='create';change(r,description,null,f.valid_from+' — '+(f.valid_to||'бессрочно'));
 }
 function run(item,r){
  const v=item.values,k=item.key,period={valid_from:v.from,valid_to:v.to??null};
  if(v.from)must(!v.to||v.to>=v.from,422,'Окончание раньше начала');
  if(k==='org'){
   keyOnce(k+'|'+foldKey(v.code));const parent=ref('org_unit',v.parent);
   const id=directory('org_unit',{code:v.code,name:v.name,kind:v.kind,parent_id:parent},r);
   must(id!==c.site,422,'Корневое предприятие меняется отдельно');
   const kind=enumValue(v.branch,'branch',['production','commercial','shared']),old=linkRows(db,'lc9_branch_version').filter(x=>x.unit_id===id).sort((a,b)=>b.rev-a.rev)[0];
   if(old?.kind===kind&&old.effective_from===v.branch_from)return;
   if(old||r.status==='same')allowUpdate();
   link({command:'classify_branch',unit_id:id,kind,effective_from:v.branch_from,expected_revision:old?.rev??0});updated(r);
   change(r,'Ветка / дата',old?labels[old.kind]+' · '+old.effective_from:null,labels[kind]+' · '+v.branch_from);
  }else if(['profession','position'].includes(k)){
   keyOnce(k+'|'+foldKey(v.code));directory(k,{code:v.code,name:v.name},r);
  }else if(k==='shift'){
   const u=ref('org_unit',v.unit);keyOnce(k+'|'+u+'|'+foldKey(v.code)+'|'+v.from);
   const hits=linkRows(db,'lc9_shift_unit').filter(x=>x.unit_id===u&&foldKey(x.local_code)===foldKey(v.code)&&overlaps(x,period));
   must(hits.length<=1&&hits.every(x=>x.valid_from===v.from&&x.valid_to===period.valid_to),422,'Пересечение периодов смены; изменение связи оформляется отдельно');
   // The legacy global shift code is internal; the actual key is unit/local
   // code. Distinct units may use the same local name and code.
   const old=hits[0]&&desc('work_shift',hits[0].shift_id);
   const internal=old?.code??'LC9S-'+createHash('sha256').update(canonical([foldKey(v.unit),foldKey(v.code),v.from])).digest('hex').slice(0,32);
   must(old||!list(db,'work_shift').some(x=>foldKey(x.code)===foldKey(internal)),422,'Конфликт внутреннего кода смены; уточните связь отдельно');
   const start=r.changes.length,id=directory('work_shift',{code:internal,name:v.name},r);
   // Show the actual user-facing key; not the compatibility identifier.
   for(const change of r.changes.slice(start))if(change.field==='Код')change.after=v.unit+'/'+v.code;
   if(!hits.length){link({command:'bind_shift',shift_id:id,unit_id:u,local_code:v.code,...period});r.status='create';change(r,'Смена подразделения',null,v.unit+'/'+v.code+' · '+v.from+' — '+(v.to||'бессрочно'))}
  }else if(['equipment','workplace','operation'].includes(k)){
   const u=ref('org_unit',v.unit);keyOnce(k+'|'+u+'|'+foldKey(v.code));
   const payload={unit_id:u,code:v.code,name:v.name};
   if(k==='operation')Object.assign(payload,{equipment_id:ref('equipment',v.equipment,u,true),workplace_id:ref('workplace',v.workplace,u,true),criticality:enumValue(v.criticality,'criticality',['normal','important','critical'])});
   directory(k,payload,r);
  }else if(k==='person'){
   keyOnce(k+'|'+foldKey(v.employee));must(v.from<=c.day,422,'Первое назначение не может начинаться позже рабочего дня портала');
   const u=ref('org_unit',v.unit),profession=ref('profession',v.profession,null,true),position=ref('position',v.position,null,true),mode=enumValue(v.mode,'mode',['day_5_2','shift']);
   const hit=linkRows(db,'lc9_shift_unit').filter(x=>x.unit_id===u&&v.shift&&foldKey(x.local_code)===foldKey(v.shift)&&covers(x,{valid_from:v.from,valid_to:null}));
   must(mode==='day_5_2'?!v.shift:!!v.shift&&hit.length===1,422,'Выберите бессрочную смену своего подразделения или режим 5/2 без смены');
   const shift=hit[0]?.shift_id??null;if(shift)must(access.read('shift.read',shift),422,'Смена недоступна');
   requireTransferRegime(db,{unit_id:u,shift_id:shift,mode,valid_from:v.from});
   const old=list(db,'person').filter(x=>foldKey(x.employee_code)===foldKey(v.employee));
   must(old.length<=1&&old.every(x=>!x.archived&&access.read('person.read_directory',x.id)),422,'Табельный номер конфликтует с существующей или недоступной записью');
   let e;
   if(old.length){
    const all=rows(db,'SELECT * FROM person_assignment WHERE person_id=?',[old[0].id]),matching=all.filter(x=>x.valid_from===v.from&&x.valid_to===null);
    must(matching.length===1&&matching[0].unit_id===u&&matching[0].profession_id===profession&&matching[0].position_id===position&&matching[0].shift_id===shift&&!matching[0].shift_code&&!all.some(x=>x.id!==matching[0].id&&overlaps(x,matching[0])),422,'Кадровое назначение отличается; оформите перевод или изменение отдельно');
    e=matching[0];
   }
   const id=directory('person',{employee_code:v.employee,display_name:v.name,unit_id:u,profession_id:profession,position_id:position,shift_id:shift},r,{initialDate:v.from});
   if(!e){e=one(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from=?',[id,v.from]);change(r,'Первое кадровое назначение',null,[v.unit,v.profession,v.position,labels[mode],v.shift,v.from].filter(Boolean).join(' · '))}
   must(e,422,'Кадровое назначение не создано');
   const previous=confirmedRegime(db,e.id);
   if(previous!==mode){if(old.length)allowUpdate();link({command:'confirm_regime',employment_id:e.id,mode});updated(r);change(r,'Режим работы',labels[previous]??null,labels[mode])}
  }else if(k==='place'){
   const e=datedEmployment(v.employee,v.from,period.valid_to),u=ref('org_unit',v.unit),w=ref('workplace',v.workplace,u);
   must(e.unit_id===u,422,'Рабочее место другого подразделения');
   keyOnce(k+'|'+e.id+'|'+w+'|'+v.from);
   sameOrNewLink(r,'lc9_place_assignment',x=>x.employment_id===e.id&&x.workplace_id===w,{command:'assign_place',employment_id:e.id,workplace_id:w,...period},'Закрепление '+v.unit+'/'+v.workplace);
  }else if(k==='reporting'){
   const s=datedEmployment(v.employee,v.from,period.valid_to),m=datedEmployment(v.manager,v.from,period.valid_to),kind=enumValue(v.kind,'kind',['direct','substitute']);
   keyOnce(k+'|'+s.id+'|'+kind+'|'+v.from);
   sameOrNewLink(r,'lc9_reporting_line',x=>x.subject_employment_id===s.id&&x.manager_employment_id===m.id&&x.kind===kind,{command:'assign_reporting',subject_employment_id:s.id,manager_employment_id:m.id,kind,...period},labels[kind]+' · '+v.manager);
  }
 }
 function row(item){
  const r={sheet:item.sheet,row:item.row,status:'same',message:'',changes:[]};results.push(r);
  if(item.error){r.status='error';r.message=item.error;return}
  db.run('SAVEPOINT lc9_book_row');
  try{run(item,r);db.run('RELEASE lc9_book_row');r.message={same:'Без изменений',create:'Проверено создание',update:'Проверено обновление'}[r.status]}
  catch(e){db.run('ROLLBACK TO lc9_book_row');db.run('RELEASE lc9_book_row');r.status='error';r.changes=[];r.message=e instanceof PilotError&&e.status===403?'Запись или действие недоступны':String(e.message||'Ошибка').split('\n')[0].slice(0,240)}
 }
 for(const [k] of specs){
  const items=p.data.filter(x=>x.key===k);
  if(k==='org'){
   // Resolve dependencies in the workbook, not the physical sheet order.
   const left=[...items];while(left.length){
    const i=left.findIndex(x=>x.error||!left.some(y=>y!==x&&foldKey(y.values?.code)===foldKey(x.values?.parent))||list(db,'org_unit').some(u=>!u.archived&&foldKey(u.code)===foldKey(x.values?.parent)));
    if(i<0){for(const x of left)row({...x,error:'Цикл или неразрешённая зависимость подразделений'});break}
    row(left.splice(i,1)[0]);
   }
  }else for(const x of items)row(x);
 }
 results.sort((a,b)=>specs.findIndex(x=>x[1]===a.sheet)-specs.findIndex(x=>x[1]===b.sheet)||a.row-b.row);
 const counts=Object.fromEntries(['create','update','same','error'].map(k=>[k,results.filter(x=>x.status===k).length]));
 return {results,counts,can_commit:counts.error===0&&counts.create+counts.update>0};
}
