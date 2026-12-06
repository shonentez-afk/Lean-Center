// LC9.1B: explicit, dated organisational links, stored in the protected
// checkpoint. No account, business-role, grant, qualification or signature
// is created as a side effect of any of these commands.
import {randomUUID} from 'node:crypto';
import {one,rows,isId} from '../../src/core/primitives.js';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const MAX='9999-12-31',end=r=>r.valid_to??MAX;
const overlaps=(a,b)=>a.valid_from<=end(b)&&b.valid_from<=end(a);
const covers=(a,b)=>a.valid_from<=b.valid_from&&end(b)<=end(a);
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const tableNames=['lc9_shift_unit','lc9_work_regime','lc9_place_assignment','lc9_reporting_line','lc9_link_closure'];
const schema=[
 "CREATE TABLE IF NOT EXISTS lc9_shift_unit(id TEXT PRIMARY KEY,shift_id TEXT NOT NULL REFERENCES work_shift(id),unit_id TEXT NOT NULL REFERENCES org_unit(id),local_code TEXT NOT NULL,code_key TEXT NOT NULL,valid_from TEXT NOT NULL,valid_to TEXT,rev INTEGER NOT NULL CHECK(rev>0),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,CHECK(valid_to IS NULL OR valid_to>=valid_from));",
 "CREATE INDEX IF NOT EXISTS lc9_shift_unit_dates ON lc9_shift_unit(shift_id,unit_id,valid_from,valid_to);",
 "CREATE TABLE IF NOT EXISTS lc9_work_regime(employment_id TEXT PRIMARY KEY REFERENCES person_assignment(id),mode TEXT NOT NULL CHECK(mode IN('day_5_2','shift')),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL);",
 "CREATE TABLE IF NOT EXISTS lc9_place_assignment(id TEXT PRIMARY KEY,employment_id TEXT NOT NULL REFERENCES person_assignment(id),workplace_id TEXT NOT NULL REFERENCES workplace(id),valid_from TEXT NOT NULL,valid_to TEXT,rev INTEGER NOT NULL CHECK(rev>0),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,CHECK(valid_to IS NULL OR valid_to>=valid_from));",
 "CREATE INDEX IF NOT EXISTS lc9_place_assignment_dates ON lc9_place_assignment(employment_id,workplace_id,valid_from,valid_to);",
 "CREATE TABLE IF NOT EXISTS lc9_reporting_line(id TEXT PRIMARY KEY,subject_employment_id TEXT NOT NULL REFERENCES person_assignment(id),manager_employment_id TEXT NOT NULL REFERENCES person_assignment(id),kind TEXT NOT NULL CHECK(kind IN('direct','substitute')),valid_from TEXT NOT NULL,valid_to TEXT,rev INTEGER NOT NULL CHECK(rev>0),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,CHECK(subject_employment_id<>manager_employment_id),CHECK(valid_to IS NULL OR valid_to>=valid_from));",
 "CREATE INDEX IF NOT EXISTS lc9_reporting_subject_dates ON lc9_reporting_line(subject_employment_id,kind,valid_from,valid_to);",
 "CREATE TABLE IF NOT EXISTS lc9_link_closure(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN('shift','place','reporting')),link_id TEXT NOT NULL,rev INTEGER NOT NULL CHECK(rev>1),old_valid_to TEXT,new_valid_to TEXT NOT NULL,actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,UNIQUE(kind,link_id,rev));"
].join('\n');
const list=(db,t)=>exists(db,t)?rows(db,'SELECT * FROM '+t+' ORDER BY '+(t==='lc9_work_regime'?'employment_id':t==='lc9_link_closure'?'changed_at,id':'valid_from,id')):[];
function lineage(db,id){
 const seen=new Set();
 while(isId(id)&&!seen.has(id)){
  const r=one(db,'SELECT id,parent_id FROM org_unit WHERE id=? AND archived=0',[id]);if(!r)return null;
  seen.add(id);if(r.parent_id===null)return {root:id,units:seen};id=r.parent_id;
 }
 return null;
}
const local=(db,id,site)=>lineage(db,id)?.root===site;
const employment=(db,id)=>isId(id)?one(db,'SELECT * FROM person_assignment WHERE id=?',[id]):null;
const livePerson=(db,id)=>!!one(db,'SELECT id FROM person WHERE id=? AND archived=0',[id]);
function activeEmployment(db,person,on){
 if(!isId(person)||!date(on)||!livePerson(db,person))return null;
 const a=rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[person,on,on]);
 return a.length===1?a[0]:null;
}
function interval(f){
 must(date(f.valid_from)&&(f.valid_to===null||date(f.valid_to)&&f.valid_to>=f.valid_from),422,'Укажите корректные даты действия');
 return {valid_from:f.valid_from,valid_to:f.valid_to};
}
const note=f=>{must(typeof f.note==='string'&&f.note.trim().length>0&&f.note.length<=500,422,'Укажите основание');return f.note.trim()};
const codeKey=s=>s.normalize('NFKC').trim().toLocaleUpperCase('ru-RU');
const validCode=s=>typeof s==='string'&&s.trim().length>0&&s.length<=80&&!/[\u0000-\u001f\u007f]/.test(s);
function checkedEmployment(db,id,p,site){
 const e=employment(db,id);
 must(e&&livePerson(db,e.person_id)&&local(db,e.unit_id,site)&&covers(e,p),422,'Связь выходит за границы кадрового назначения');
 must(!rows(db,'SELECT * FROM person_assignment WHERE person_id=? AND id<>?',[e.person_id,e.id]).some(x=>overlaps(x,p)),422,'Неоднозначное кадровое назначение');
 return e;
}
// Never infer ownership from a shift name, global code, or a worker's unit.
export function shiftUnitAt(db,unit,shift,on){
 if(!isId(unit)||!isId(shift)||!date(on)||!exists(db,'lc9_shift_unit'))return null;
 if(!lineage(db,unit)||!one(db,'SELECT id FROM work_shift WHERE id=? AND archived=0',[shift]))return null;
 const all=rows(db,'SELECT * FROM lc9_shift_unit WHERE shift_id=? AND valid_from<=? AND (valid_to IS NULL OR valid_to>=?)',[shift,on,on]);
 return all.length===1&&all[0].unit_id===unit?all[0]:null;
}
function shiftForInterval(db,e){
 if(!isId(e.shift_id))return null;
 const r=shiftUnitAt(db,e.unit_id,e.shift_id,e.valid_from);
 return r&&covers(r,e)?r:null;
}
export function confirmedRegime(db,id){
 return exists(db,'lc9_work_regime')?one(db,'SELECT mode FROM lc9_work_regime WHERE employment_id=?',[id])?.mode??null:null;
}
export function knownShift(db,shift){
 return !!shift&&exists(db,'lc9_shift_unit')&&!!one(db,'SELECT id FROM lc9_shift_unit WHERE shift_id=? LIMIT 1',[shift]);
}
// Legacy creation remains available for unclassified shifts during migration.
// Once classified, no alternate API may assign that shift outside its period/unit.
export function checkKnownShift(db,unit,shift,from,to=null){
 if(!knownShift(db,shift))return;
 must(!!shiftForInterval(db,{unit_id:unit,shift_id:shift,valid_from:from,valid_to:to}),422,'Смена не закреплена за этим подразделением на весь период назначения');
}
export function requireTransferRegime(db,f){
 must(['shift','day_5_2'].includes(f.mode),422,'Укажите режим работы');
 must(f.mode==='day_5_2'?f.shift_id===null:!!shiftForInterval(db,{unit_id:f.unit_id,shift_id:f.shift_id,valid_from:f.valid_from,valid_to:null}),422,'Для сменного графика выберите подтверждённую смену подразделения на весь срок; для 5/2 смена не требуется');
}
export function datedShiftChoices(db,allowedUnits,allowedShifts){
 if(!exists(db,'lc9_shift_unit'))return [];
 const u=new Set(allowedUnits),s=new Set(allowedShifts);
 return list(db,'lc9_shift_unit').filter(r=>u.has(r.unit_id)&&s.has(r.shift_id)).map(({shift_id,unit_id,local_code,valid_from,valid_to})=>({shift_id,unit_id,local_code,valid_from,valid_to}));
}
export function managedEmployment(db,e){
 if(!e)return false;
 return !!confirmedRegime(db,e.id)||knownShift(db,e.shift_id)||
  exists(db,'lc9_place_assignment')&&!!one(db,'SELECT id FROM lc9_place_assignment WHERE employment_id=? LIMIT 1',[e.id])||
  exists(db,'lc9_reporting_line')&&!!one(db,'SELECT id FROM lc9_reporting_line WHERE subject_employment_id=? OR manager_employment_id=? LIMIT 1',[e.id,e.id]);
}
function clippedPeriod(r,...es){
 if(es.some(e=>!e))return {effective_from:null,effective_to:null,effective_empty:true};
 const lo=[r.valid_from,...es.map(e=>e.valid_from)].sort().at(-1),hi=[end(r),...es.map(end)].sort()[0];
 return {effective_from:lo,effective_to:hi===MAX?null:hi,effective_empty:lo>hi};
}
function effectiveLine(db,r){
 const s=employment(db,r.subject_employment_id),m=employment(db,r.manager_employment_id);
 if(!s||!m)return null;
 const lo=[r.valid_from,s.valid_from,m.valid_from].sort().at(-1),hi=[end(r),end(s),end(m)].sort()[0];
 return lo<=hi?{...r,subject:s.person_id,manager:m.person_id,valid_from:lo,valid_to:hi}:null;
}
function noCycle(db,p,s,m,kind){
 // Intersect intervals along a path. This catches cycles introduced by
 // future assignments, and clips old links after a recorded transfer.
 const edges=list(db,'lc9_reporting_line').filter(x=>x.kind===kind).map(x=>effectiveLine(db,x)).filter(x=>x&&overlaps(x,p));
 const bySubject=new Map();for(const e of edges){if(!bySubject.has(e.subject))bySubject.set(e.subject,[]);bySubject.get(e.subject).push(e)}
 must(!edges.some(e=>e.subject===s),409,'В этот период уже есть назначенная связь');
 const stack=[{id:m,lo:p.valid_from,hi:end(p),seen:new Set()}];let steps=0;
 while(stack.length){
  const n=stack.pop();must(++steps<=20000,422,'Слишком сложная цепочка подчинённости');
  must(n.id!==s&&!n.seen.has(n.id),422,'Цикл организационных связей');
  for(const e of bySubject.get(n.id)||[]){
   const lo=n.lo>e.valid_from?n.lo:e.valid_from,hi=n.hi<end(e)?n.hi:end(e);
   if(lo<=hi)stack.push({id:e.manager,lo,hi,seen:new Set([...n.seen,n.id])});
  }
 }
}
// Classification is an explicitly versioned directory fact, not a permission.
const branchTypes=['production','commercial','shared'];
const branchTable='lc9_branch_version';
const branchSchema="CREATE TABLE IF NOT EXISTS lc9_branch_version(id TEXT PRIMARY KEY,unit_id TEXT NOT NULL REFERENCES org_unit(id),rev INTEGER NOT NULL CHECK(rev>0),effective_from TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN('production','commercial','shared')),actor_account_id TEXT NOT NULL REFERENCES lc81_account(id),changed_at TEXT NOT NULL,note TEXT NOT NULL,UNIQUE(unit_id,rev),UNIQUE(unit_id,effective_from))";
const branchHistory=db=>exists(db,branchTable)?rows(db,'SELECT * FROM lc9_branch_version ORDER BY unit_id,rev'):[];
export function branchAt(db,id,day){
 if(!date(day)||!exists(db,branchTable))return null;
 const l=lineage(db,id);if(!l)return null;
 for(const unit of l.units){
  const v=one(db,'SELECT * FROM lc9_branch_version WHERE unit_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[unit,day]);
  if(v)return {kind:v.kind,source_unit_id:unit,rev:v.rev};
 }
 return null;
}
function classifyBranch(db,a,f,why){
 must(exact(f,['command','unit_id','kind','effective_from','expected_revision','note'])&&isId(f.unit_id)&&f.unit_id!==a.site&&local(db,f.unit_id,a.site)&&branchTypes.includes(f.kind)&&date(f.effective_from)&&Number.isSafeInteger(f.expected_revision)&&f.expected_revision>=0,422,'Выберите подразделение, ветку и дату');
 const old=exists(db,branchTable)?one(db,'SELECT * FROM lc9_branch_version WHERE unit_id=? ORDER BY rev DESC LIMIT 1',[f.unit_id]):null;
 must((old?.rev??0)===f.expected_revision,409,'Классификация изменилась');
 must(!old||f.effective_from>old.effective_from&&f.effective_from>=a.day&&f.kind!==old.kind,422,'Новая классификация должна изменять ветку с новой даты');
 const id=randomUUID();db.run(branchSchema);
 db.run('INSERT INTO lc9_branch_version VALUES(?,?,?,?,?,?,?,?)',[id,f.unit_id,(old?.rev??0)+1,f.effective_from,f.kind,a.accountId,a.at,why]);
 a.audit('lc9.org.classify_branch',id);return {id,rev:(old?.rev??0)+1};
}
function checkBranchIntegrity(db){
 const byUnit=new Map();
 for(const x of branchHistory(db)){
  const prev=byUnit.get(x.unit_id);
  must(date(x.effective_from)&&branchTypes.includes(x.kind)&&x.rev===(prev?.rev??0)+1&&(!prev||x.effective_from>prev.effective_from),503,'Повреждена история классификации подразделения');
  byUnit.set(x.unit_id,x);
 }
}
const closeTables=Object.freeze({shift:'lc9_shift_unit',place:'lc9_place_assignment',reporting:'lc9_reporting_line'});
export function changeOrgLinks(db,a,f,{externalProductionReport=false}={}){
 // Trusted server context; public HTTP routes never supply the actor.
 must(a?.accountId&&isId(a.site)&&date(a.day),403,'Административный контекст недоступен');
 must(f&&typeof f==='object'&&!Array.isArray(f),400,'Неверные поля');
 const why=note(f);let id;
 if(f.command==='classify_branch')return classifyBranch(db,a,f,why);
 if(f.command==='bind_shift'){
  must(exact(f,['command','shift_id','unit_id','local_code','valid_from','valid_to','note']),400,'Неверные поля смены');
  const p=interval(f);must(isId(f.shift_id)&&isId(f.unit_id)&&validCode(f.local_code)&&local(db,f.unit_id,a.site)&&one(db,'SELECT id FROM work_shift WHERE id=? AND archived=0',[f.shift_id]),422,'Выберите смену и подразделение');
  const key=codeKey(f.local_code);
  must(!list(db,'lc9_shift_unit').some(r=>overlaps(r,p)&&(r.shift_id===f.shift_id||r.unit_id===f.unit_id&&r.code_key===key)),409,'Смена или код уже заняты в этот период');
  must(!rows(db,'SELECT * FROM person_assignment WHERE shift_id=? AND unit_id<>?',[f.shift_id,f.unit_id]).some(r=>overlaps(r,p)),422,'Существующие назначения смены относятся к другому подразделению; сначала устраните неоднозначность');
  id=randomUUID();db.run(schema);
  db.run('INSERT INTO lc9_shift_unit VALUES(?,?,?,?,?,?,?,1,?,?,?)',[id,f.shift_id,f.unit_id,f.local_code.trim(),key,p.valid_from,p.valid_to,a.accountId,a.at,why]);
 }else if(f.command==='confirm_regime'){
  must(exact(f,['command','employment_id','mode','note'])&&['day_5_2','shift'].includes(f.mode),400,'Неверные поля режима');
  const e=employment(db,f.employment_id);must(e&&local(db,e.unit_id,a.site)&&livePerson(db,e.person_id),422,'Кадровое назначение недоступно');
  must(f.mode==='day_5_2'?e.shift_id===null&&(e.shift_code===null||e.shift_code===''):!!shiftForInterval(db,e),422,'Режим не соответствует явной кадровой привязке');
  const old=exists(db,'lc9_work_regime')?one(db,'SELECT mode FROM lc9_work_regime WHERE employment_id=?',[e.id]):null;
  if(old){must(old.mode===f.mode,409,'Режим уже подтверждён; исправьте кадровое назначение явным переводом');return {id:e.id,unchanged:true}}
  id=e.id;db.run(schema);db.run('INSERT INTO lc9_work_regime VALUES(?,?,?,?,?)',[id,f.mode,a.accountId,a.at,why]);
 }else if(f.command==='assign_place'){
  must(exact(f,['command','employment_id','workplace_id','valid_from','valid_to','note'])&&isId(f.workplace_id),400,'Неверные поля рабочего места');
  const p=interval(f),e=checkedEmployment(db,f.employment_id,p,a.site),w=one(db,'SELECT unit_id FROM workplace WHERE id=? AND archived=0',[f.workplace_id]);
  must(w&&w.unit_id===e.unit_id,422,'Рабочее место другого подразделения');
  must(!list(db,'lc9_place_assignment').some(r=>r.employment_id===e.id&&r.workplace_id===f.workplace_id&&overlaps(r,p)),409,'Рабочее место уже закреплено на этот период');
  id=randomUUID();db.run(schema);
  db.run('INSERT INTO lc9_place_assignment VALUES(?,?,?,?,?,1,?,?,?)',[id,e.id,f.workplace_id,p.valid_from,p.valid_to,a.accountId,a.at,why]);
 }else if(f.command==='assign_reporting'){
  must(exact(f,['command','subject_employment_id','manager_employment_id','kind','valid_from','valid_to','note'])&&['direct','substitute'].includes(f.kind),400,'Неверные поля подчинённости');
  const p=interval(f),s=checkedEmployment(db,f.subject_employment_id,p,a.site),m=checkedEmployment(db,f.manager_employment_id,p,a.site);
  must(s.person_id!==m.person_id,422,'Нельзя назначить сотрудника самому себе');
  must(f.kind==='direct'?(lineage(db,s.unit_id)?.units.has(m.unit_id)||externalProductionReport===true&&p.valid_from===a.day):s.unit_id===m.unit_id,422,'Связь выходит за организационную область');
  if(f.kind==='substitute')must(p.valid_to!==null,422,'Для замещения нужен срок окончания');
  noCycle(db,p,s.person_id,m.person_id,f.kind);
  id=randomUUID();db.run(schema);
  db.run('INSERT INTO lc9_reporting_line VALUES(?,?,?,?,?,?,1,?,?,?)',[id,s.id,m.id,f.kind,p.valid_from,p.valid_to,a.accountId,a.at,why]);
 }else if(f.command==='close'){
  must(exact(f,['command','kind','id','expected_revision','valid_to','note'])&&Object.hasOwn(closeTables,f.kind)&&isId(f.id)&&Number.isSafeInteger(f.expected_revision)&&date(f.valid_to)&&f.valid_to>=a.day,400,'Укажите последний день и версию связи');
  const t=closeTables[f.kind],old=exists(db,t)?one(db,'SELECT * FROM '+t+' WHERE id=?',[f.id]):null;
  must(old,404,'Связь не найдена');must(old.rev===f.expected_revision,409,'Связь изменилась');
  must(f.valid_to>=old.valid_from&&f.valid_to<end(old),422,'Новая дата не сокращает период');
  if(f.kind==='shift')must(!rows(db,'SELECT * FROM person_assignment WHERE shift_id=? AND unit_id=?',[old.shift_id,old.unit_id]).some(e=>overlaps(e,old)&&end(e)>f.valid_to),422,'Сначала завершите действующие кадровые назначения смены');
  db.run('UPDATE '+t+' SET valid_to=?,rev=rev+1 WHERE id=?',[f.valid_to,old.id]);
  const event=randomUUID();
  db.run('INSERT INTO lc9_link_closure VALUES(?,?,?,?,?,?,?,?,?)',[event,f.kind,old.id,old.rev+1,old.valid_to,f.valid_to,a.accountId,a.at,why]);
  a.audit('lc9.org.close.'+f.kind,event);return {id:old.id,rev:old.rev+1};
 }else throw new PilotError(400,'Неизвестная организационная команда');
 a.audit('lc9.org.'+f.command,id);return {id,rev:1};
}
// Read-only quality review of already exposed reference records. A matching
// normalized name is a candidate for manual review, not a confirmed duplicate.
// Null catalog means unavailable (not an empty directory or a zero).
export function referenceQuality(d,{professions=null,positions=null}={}){
 const units=new Map(d.units.map(x=>[x.id,x])),shifts=new Map(d.shifts.map(x=>[x.id,x]));
 const active=d.shift_units.filter(r=>r.valid_from<=d.day&&(!r.valid_to||r.valid_to>=d.day));
 const local=active.filter(r=>units.has(r.unit_id)),blocking=[],duplicates=[];
 for(const u of d.units.filter(x=>x.parent_id&&!x.branch))blocking.push({key:'branch:'+u.id,kind:'branch',unit_id:u.id,label:u.name,reason:'Нет классификации ветки; отсутствует основание для назначения соответствующей руководящей роли.'});
 const byShift=new Map();
 for(const r of active)byShift.set(r.shift_id,(byShift.get(r.shift_id)||0)+1);
 for(const r of local){
  const shift=shifts.get(r.shift_id),count=byShift.get(r.shift_id);
  if(!shift||count!==1)blocking.push({key:'shift:'+r.id,kind:'shift',unit_id:r.unit_id,label:units.get(r.unit_id).name+' · '+(shift?.name||r.local_code),reason:!shift?'Действующая связь с отсутствующей или архивной сменой: нельзя подтвердить сменное назначение.':'Несколько действующих связей одной смены: нельзя однозначно подтвердить сменное назначение.'});
 }
 const normalize=s=>String(s||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ru-RU');
 const collect=(kind,items,scope,scopeName)=>{
  if(items===null)return;
  const groups=new Map();
  for(const x of items){const name=normalize(x.name);if(!name)continue;const key=JSON.stringify([scope(x),name]),group=groups.get(key)||new Map();group.set(x.id,x);groups.set(key,group)}
  for(const group of groups.values())if(group.size>1){
   const members=[...group.values()].sort((a,b)=>a.id.localeCompare(b.id)),first=members[0],unit_id=scope(first)||null;
   duplicates.push({key:kind+':'+members.map(x=>x.id).join(':'),kind,unit_id,label:first.name,scope:scopeName(first),members:members.map(x=>({id:x.id,code:x.code,name:x.name}))});
  }
 };
 collect('org',d.units.filter(x=>x.parent_id),x=>x.parent_id,x=>units.get(x.parent_id)?.name||'Родительское подразделение');
 collect('shift',local.flatMap(r=>{const s=shifts.get(r.shift_id);return s?[{...s,code:r.local_code+' / '+s.code,unit_id:r.unit_id}]:[]}),x=>x.unit_id,x=>units.get(x.unit_id).name);
 collect('profession',professions,()=>'',()=> 'Профессии предприятия');
 collect('position',positions,()=>'',()=> 'Должности предприятия');
 return {blocking,duplicates,missing_catalogs:[...(professions===null?['Профессии']:[]),...(positions===null?['Должности']:[])],import_history:null};
}
export function orgLinksAdmin(db,site,day){
 return {day,units:rows(db,'SELECT id,parent_id,name,code FROM org_unit WHERE archived=0 ORDER BY name,id').filter(x=>local(db,x.id,site)).map(x=>({...x,branch:branchAt(db,x.id,day)})),
  branches:branchHistory(db),people:rows(db,'SELECT id,employee_code,display_name FROM person WHERE archived=0 ORDER BY display_name,id').filter(p=>{const e=activeEmployment(db,p.id,day);return !!e&&local(db,e.unit_id,site)}),
  shifts:rows(db,'SELECT id,code,name FROM work_shift WHERE archived=0 ORDER BY name,id'),
  workplaces:rows(db,'SELECT id,unit_id,code,name FROM workplace WHERE archived=0 ORDER BY name,id').filter(x=>local(db,x.unit_id,site)),
  employment:rows(db,'SELECT id,person_id,unit_id,shift_id,shift_code,valid_from,valid_to FROM person_assignment ORDER BY valid_from,id').filter(e=>local(db,e.unit_id,site)),
  shift_units:list(db,'lc9_shift_unit'),regimes:list(db,'lc9_work_regime'),places:list(db,'lc9_place_assignment').map(r=>({...r,...clippedPeriod(r,employment(db,r.employment_id))})),reporting:list(db,'lc9_reporting_line').map(r=>({...r,...clippedPeriod(r,employment(db,r.subject_employment_id),employment(db,r.manager_employment_id))})),closures:list(db,'lc9_link_closure')};
}
export function ownOrgLinks(db,person,day,site){
 const e=activeEmployment(db,person,day);
 if(!e||!local(db,e.unit_id,site))return {day,regime:'unconfirmed',workplaces:[]};
 const stored=exists(db,'lc9_work_regime')?one(db,'SELECT mode FROM lc9_work_regime WHERE employment_id=?',[e.id])?.mode:null;
 const regime=stored==='day_5_2'&&e.shift_id===null&&!e.shift_code?'day_5_2':stored==='shift'&&shiftUnitAt(db,e.unit_id,e.shift_id,day)?'shift':'unconfirmed';
 const places=exists(db,'lc9_place_assignment')?rows(db,"SELECT p.workplace_id,w.name,w.code,w.unit_id,u.name unit_name FROM lc9_place_assignment p JOIN workplace w ON w.id=p.workplace_id JOIN org_unit u ON u.id=w.unit_id WHERE p.employment_id=? AND p.valid_from<=? AND (p.valid_to IS NULL OR p.valid_to>=?) AND w.archived=0 AND u.archived=0 AND w.unit_id=? ORDER BY w.name,w.id",[e.id,day,day,e.unit_id]):[];
 return {day,regime,workplaces:[...new Map(places.map(x=>[x.workplace_id,{...x,working:true}])).values()]};
}
export function checkOrgLinksIntegrity(db){
 checkBranchIntegrity(db);
 const present=tableNames.filter(t=>exists(db,t));if(!present.length)return;
 must(present.length===tableNames.length,503,'Неполная схема организационных связей');
 for(const t of ['lc9_shift_unit','lc9_place_assignment','lc9_reporting_line']){
  must(!list(db,t).some(r=>!date(r.valid_from)||r.valid_to!==null&&(!date(r.valid_to)||r.valid_to<r.valid_from)||!Number.isSafeInteger(r.rev)||r.rev<1),503,'Повреждён период организационной связи');
 }
 must(!list(db,'lc9_shift_unit').some(r=>!validCode(r.local_code)||codeKey(r.local_code)!==r.code_key),503,'Повреждён код смены');
 for(const c of list(db,'lc9_link_closure')){
  const t=closeTables[c.kind],r=t&&one(db,'SELECT rev FROM '+t+' WHERE id=?',[c.link_id]);
  must(r&&r.rev>=c.rev&&date(c.new_valid_to)&&(c.old_valid_to===null||date(c.old_valid_to)&&c.new_valid_to<c.old_valid_to),503,'Повреждена история закрытия связи');
 }
}

// Labels are constructed only after a recipient passed its existing scope guard.
export function confirmedWorkSchedule(db,e,day,shiftName){
 if(!e)return null;
 const mode=confirmedRegime(db,e.id);
 if(mode==='day_5_2'&&!e.shift_id)return 'График 5/2';
 if(mode==='shift'&&e.shift_id&&shiftUnitAt(db,e.unit_id,e.shift_id,day)&&typeof shiftName==='string'&&shiftName.trim()){
  const name=shiftName.trim();return /^Смена(?:\s|$)/iu.test(name)?name:'Смена '+name;
 }
 return null;
}
export function taskRecipientLabel(name,unit,schedule){return [name,unit||'Подразделение недоступно',schedule||'График не подтверждён / недоступен'].join(' · ')}
