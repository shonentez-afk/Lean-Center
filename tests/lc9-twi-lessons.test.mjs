import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uid} from 'node:crypto';
import {pilotSql} from '../server/lc74-store.mjs';
import {twiLessons,pendingTwiLesson,validateLessonFact,auditLessonId,boundAuditLesson,availableAuditLesson,lessonView,lessonCaption,auditCivilDate} from '../src/modules/training/twi-lessons.js';

test('TWI durable lesson identity, two same-day protocols, historical ambiguity and explicit audit binding',async()=>{
 const {SQL}=await pilotSql(),db=new SQL.Database();
 try{
  db.run('CREATE TABLE change_event(id TEXT PRIMARY KEY,entity_type TEXT,entity_id TEXT,operation TEXT,payload_json TEXT);CREATE TABLE training_session(id TEXT PRIMARY KEY,assignment_id TEXT,held_at TEXT,stage_code TEXT)');
  const assignment=uid(),foreign=uid();
  const event=(type,id,operation,payload,eid=uid())=>{db.run('INSERT INTO change_event VALUES(?,?,?,?,?)',[eid,type,id,operation,JSON.stringify(payload)]);return eid};
  const move=(on,time=null)=>event('training_assignment',assignment,'update',{command:'schedule_lesson',scheduled_on:on,scheduled_time:time});
  const fact=(lesson,code,at='2026-12-07',a=assignment)=>{
   const id=uid();if(lesson)validateLessonFact(db,a,lesson,at,code);
   db.run('INSERT INTO training_session VALUES(?,?,?,?)',[id,a,at,code]);event('training_session',id,'create',lesson?{lesson_id:lesson}:{});return id;
  };
  const bind=(plan,lesson)=>event('schedule_event',plan,'create',{assignment_id:assignment,...(lesson?{lesson_id:lesson}:{})});
  const first=move('2026-12-08','08:00'),audit=uid();bind(audit,first);
  assert.equal(pendingTwiLesson(db,assignment).id,first);
  move('2026-12-09','09:00');
  const plan={id:audit,source_id:assignment};
  assert.equal(boundAuditLesson(db,plan).planned_on,'2026-12-09');assert.equal(boundAuditLesson(db,plan).id,first);
  move(null);assert.equal(boundAuditLesson(db,plan).state,'cancelled');assert.equal(availableAuditLesson(db,assignment,first),null);
  assert.throws(()=>validateLessonFact(db,assignment,first,'2026-12-07','show1'));
  const scheduled=move('2026-12-08','10:00'),scheduledAudit=uid();bind(scheduledAudit,scheduled);
  const a=fact(scheduled,'show1'),b=fact(scheduled,'show2');
  const second=uid(),c=fact(second,'try1');fact(second,'try2');fact(null,'support');
  const held=twiLessons(db,assignment).filter(x=>x.state==='held');
  assert.equal(held.length,2);assert.deepEqual(held[0].fact_ids,[a,b]);assert.equal(held[1].session_id,c);
  assert.equal(boundAuditLesson(db,{id:scheduledAudit,source_id:assignment}).session_id,a);assert.equal(boundAuditLesson(db,plan).state,'cancelled');
  assert.throws(()=>validateLessonFact(db,foreign,scheduled,'2026-12-07','show1'));
  assert.throws(()=>validateLessonFact(db,assignment,second,'2026-12-08','try3'));
  const old=uid();bind(old,null);assert.equal(auditLessonId(db,old),null);
  event('schedule_event',old,'update',{command:'bind_lesson',lesson_id:second});assert.equal(auditLessonId(db,old),second);
  event('schedule_event',old,'update',{command:'reschedule',due_on:'2026-12-11'});assert.equal(auditLessonId(db,old),second);
  const legacy=move('2026-12-07');const oldFact=fact(null,'try4');assert.equal(twiLessons(db,assignment).find(x=>x.id===legacy).state,'unresolved');assert.equal(pendingTwiLesson(db,assignment),null);
  assert.equal(lessonView(twiLessons(db,assignment).find(x=>x.id===oldFact)).legacy,true);
  console.log('LC9_L1_DURABLE_LESSON_PROJECTION_OK');
 }finally{db.close()}
});

test('audit captions preserve portal civil dates and never expose an ISO clock',()=>{
 assert.equal(auditCivilDate('2026-12-07'),'07.12.2026');
 assert.equal(auditCivilDate('2026-12-07T01:00'),'07.12.2026');
 assert.equal(lessonCaption({number:3,held_at:'2026-12-07T01:00',state:'held'}),'Занятие TWI №3 · 07.12.2026 · Проведено');
 assert.equal(lessonCaption({number:3,held_at:'2026-12-07',state:'held'}),'Занятие TWI №3 · 07.12.2026 · Проведено');
 assert.equal(lessonCaption({number:4,planned_on:'2026-12-08',planned_time:'23:55',state:'planned'}),'Занятие TWI №4 · 08.12.2026 · Запланировано');
 assert.equal(lessonCaption({number:4,planned_on:'2026-12-08',planned_time:'23:55',state:'cancelled'}),'Занятие TWI №4 · 08.12.2026 · Отменено');
});
