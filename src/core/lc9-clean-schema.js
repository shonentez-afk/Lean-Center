// LC9 clean-install schema. Applied once to a NEW, in-memory database,
// before creation of any protected accounts, directory records or facts.
// This is not a migration of a stored checkpoint or an imported snapshot.
import {meta,setMeta,one,rows,tx,invariant} from './primitives.js';

const key='lc9.clean_schema';
const version='1';
export const RETIRED_LC9_TABLES=Object.freeze([
 'twi_preparation_fact','twi_preparation_shared','twi_preparation','twi_supplement',
 'training_task_result','training_enrollment','training_program_task','training_program',
 'mentor_appointment','mentor_order','mentor_credential'
]);
// Existing ordinary event and projection contracts still name these five
// slots. Keep them temporarily as NULL-only fields, with NO legacy FK or
// ability to reference a retired object. Their final removal is a separate
// contract simplification, not a way to read old data.
const reserved=Object.freeze([
 ['mentor_authorization','credential_id'],
 ['mentor_authorization','appointment_id'],
 ['training_assignment','enrollment_id'],
 ['training_assignment','program_task_id'],
 ['action_item','followup_enrollment_id']
]);
export const isCleanLc9=db=>meta(db,key)===version;
export function checkCleanLc9Schema(db){
 invariant(isCleanLc9(db),'Нужна новая база LC9; преобразование старого хранилища не поддерживается');
 const tables=new Map(rows(db,"SELECT name,sql FROM sqlite_master WHERE type='table'").map(r=>[r.name,r.sql]));
 for(const name of RETIRED_LC9_TABLES)invariant(!tables.has(name),'В схеме LC9 осталась исключённая таблица: '+name);
 for(const [table,column] of reserved){
  const sql=tables.get(table)||'';
  invariant(sql.includes(column+' TEXT CHECK('+column+' IS NULL)'),'Нарушена схема запрещённой связи '+table+'.'+column);
  invariant(!one(db,'SELECT 1 FROM '+table+' WHERE '+column+' IS NOT NULL LIMIT 1'),'Обнаружена запрещённая связь '+table+'.'+column);
 }
 // Check all declared FKs against the retired names, not just the five
 // known slots. A future migration must not silently reintroduce a link.
 const fks=rows(db,`SELECT m.name child, f."table" parent FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type='table' AND f."table" IN (${RETIRED_LC9_TABLES.map(()=>'?').join(',')})`,RETIRED_LC9_TABLES);
 invariant(!fks.length,'Запрещённая внешняя связь '+(fks[0]?.child||'')+' → '+(fks[0]?.parent||''));
 invariant(!one(db,'SELECT id FROM change_event WHERE entity_type IN ('+RETIRED_LC9_TABLES.map(()=>'?').join(',')+') LIMIT 1',RETIRED_LC9_TABLES),'В новой базе обнаружена история исключённого модуля');
 invariant(rows(db,'PRAGMA foreign_key_check').length===0,'Нарушены связи чистой базы LC9');
}
export function assertCleanLc9Event(db,e){
 if(!isCleanLc9(db))return;
 invariant(!RETIRED_LC9_TABLES.includes(e.entity_type),'Модуль исключён из новой LC9');
 const p=e.payload||{};
 if(e.entity_type==='mentor_authorization'&&e.operation==='create')invariant(p.credential_id==null&&p.appointment_id==null,'Полномочие в LC9 не ссылается на сертификат или приказ');
 if(e.entity_type==='training_assignment'&&e.operation==='create')invariant(p.enrollment_id==null&&p.program_task_id==null,'Назначение TWI в LC9 не ссылается на старую программу');
 if(e.entity_type==='action_item'&&p.command==='link_followup')invariant(p.type!=='enrollment','Связь со старой программой исключена из LC9');
}
export function createCleanLc9Schema(db){
 invariant(!meta(db,key)&&!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'lc81_%' LIMIT 1")&&!one(db,'SELECT id FROM change_event LIMIT 1'),'Очистка схемы разрешена только до создания данных новой LC9');
 invariant(one(db,'PRAGMA foreign_keys')?.foreign_keys===1,'Нельзя создавать схему LC9 без проверки внешних ключей');
 return tx(db,()=>{
  // The shared domain SQL is used to assemble an empty database. Never
  // open an existing checkpoint here; assert all affected tables are empty.
  for(const table of new Set([...RETIRED_LC9_TABLES,...reserved.map(([table])=>table)])){
   invariant(!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]),'Неожиданная исходная схема: '+table);
   invariant(!one(db,'SELECT 1 FROM '+table+' LIMIT 1'),'Нельзя удалять данные: '+table);
  }
  for(const [table,column] of reserved){
   db.run('ALTER TABLE '+table+' DROP COLUMN '+column);
   db.run('ALTER TABLE '+table+' ADD COLUMN '+column+' TEXT CHECK('+column+' IS NULL)');
  }
  // Foreign key enforcement remains on. Children are removed before parents.
  for(const table of RETIRED_LC9_TABLES)db.run('DROP TABLE '+table);
  setMeta(db,key,version);
  checkCleanLc9Schema(db);
  return db;
 });
}
