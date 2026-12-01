// LC9.5 — native assigned practice, one schedule and one accepted fact.
// Submit is called in the same checkpoint transaction as both events.
import {createHash} from 'node:crypto';
import {one,isId,uuid,canonical,applyEvent} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {practicalMethods,practicalCriteria,conclusions} from '../../src/modules/training/domain.js';
import {calendarDetail} from './center-commands.mjs';
import {trainingDetail,changeTraining} from './training-commands.mjs';
import {getReceipt,addReceipt} from './library-receipts.mjs';
import {PilotError} from '../lc74-store.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
function schedule(db,a,id){
 must(isCleanLc9(db)&&a.personId&&isId(id),403,'Назначенная практическая оценка недоступна');
 const s=one(db,"SELECT * FROM schedule_event WHERE id=? AND kind='assessment' AND source_type='practical_assignment'",[id]);
 must(s&&s.owner_id===a.personId,403,'Назначенная практическая оценка недоступна');
 return {s,d:calendarDetail(db,a,id)};
}
export function plannedPracticalOptions(db,a,id){
 const {s,d}=schedule(db,a,id);
 must(d.cap.conduct_practical&&s.state==='planned',403,'План оценки не открыт или полномочия изменились');
 const t=trainingDetail(db,a,s.source_id),m=practicalMethods(db).find(x=>x.state==='active');
 return {day:a.day,plan:{id:s.id,rev:s.rev,date:s.due_on,title:d.title},assignment:{id:t.id,rev:t.rev},ready:t.instruction_held,rapid:t.scenario==='rapid',standard_seconds:t.standard_seconds,method:m?{id:m.id,criteria:practicalCriteria(db,m.id).map(q=>({id:q.id,section:q.section_code,question:q.question}))}:null,conclusions};
}
export function submitPlannedPractical(db,a,f){
 must(exact(f,['request_id','schedule_id','expected_revision','assignment_rev','practical'])&&isId(f.request_id)&&isId(f.schedule_id)&&Number.isSafeInteger(f.expected_revision)&&Number.isSafeInteger(f.assignment_rev),400,'Неверный запрос назначенной оценки');
 const {s,d}=schedule(db,a,f.schedule_id),digest=createHash('sha256').update(canonical({operation:'practical.plan.submit',request:f})).digest('hex');
 const old=getReceipt(db,a.accountId,f.request_id,digest);
 if(old){
  must(s.state==='done'&&s.completed_assessment_id===old.practical_id&&d.fact?.id===old.practical_id,409,'Ранее принятый результат больше не доступен');
  return {...old,duplicate:true};
 }
 const o=plannedPracticalOptions(db,a,s.id);
 must(o.plan.rev===f.expected_revision&&o.assignment.rev===f.assignment_rev,409,'План или инструктаж изменился; откройте форму заново');
 must(o.ready&&o.method,422,'Сначала завершите вводную часть и практические пробы');
 const p=f.practical;
 must(p?.method_id===o.method.id,409,'Методика оценки изменилась');
 const result=changeTraining(db,{id:s.source_id,expected_revision:f.assignment_rev,command:'practical',fields:p},a,{practicalPlanId:s.id});
 const event=uuid();
 try{
  applyEvent(db,{id:event,entity_type:'schedule_event',entity_id:s.id,operation:'update',expected_revision:s.rev,payload:{command:'complete_assessment',fact_id:result.event_entity_id},occurred_at:a.at});
 }catch(e){throw new PilotError(422,'Не удалось завершить назначение: '+String(e.message||'ошибка').split('\n')[0].slice(0,250))}
 a.audit('calendar.complete',event);
 const stored=one(db,'SELECT rev,state,completed_assessment_id FROM schedule_event WHERE id=?',[s.id]);
 must(stored?.state==='done'&&stored.completed_assessment_id===result.event_entity_id,503,'Не подтверждена связь оценки и назначения');
 const response={id:s.id,rev:stored.rev,state:'done',practical_id:result.event_entity_id,assignment_rev:result.rev};
 addReceipt(db,a.accountId,f.request_id,digest,response,a.at);return response;
}
