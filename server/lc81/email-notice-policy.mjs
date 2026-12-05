// E1.2: explicit mail contract over live inbox projections. Never infer
// recipients or due dates from mail categories, and never send unknown kinds.
export const RECOMMENDED_REMINDER_DAYS=Object.freeze({approval:2,familiarization:2,training:3,sop_review:30,audit:3,task:3,credential:30,admission:30});
export const EMAIL_TIMING_RULES=Object.freeze([
 {category:'approval',recipient:'Назначенный согласующий, директор, ответственный за ввод; автор при возврате',events:'Открыт ваш этап согласования/утверждения/ввода или возвращено на доработку',days:2,destination:'Карточка СОП · раунд согласования'},
 {category:'familiarization',recipient:'Сотрудник; ответственному за оценку влияния — факт подтверждения',events:'Назначение, уточнение срока/состава, подтверждение',days:2,destination:'Персональное ознакомление с нужной редакцией'},
 {category:'training',recipient:'Назначенный обучаемый',events:'Согласованное назначение, перенос срока, отмена',days:3,destination:'Карточка назначения обучения TWI'},
 {category:'sop_review',recipient:'Ответственный за актуализацию действующей редакции',events:'Одно напоминание при входе в установленный горизонт; срок от утверждения',days:30,destination:'Карточка действующего СОП'},
 {category:'audit',recipient:'Ответственный за плановое событие; наставник по аудиту L1; оценённый сотрудник',events:'Назначение/отмена аудита или оценки, зарегистрированный результат',days:3,destination:'Плановое событие, аудит либо практическая оценка'},
 {category:'task',recipient:'Исполнитель мероприятия',events:'Назначение, результат проверки (в том числе доработка), отмена',days:3,destination:'Карточка мероприятия'},
 {category:'credential',recipient:'Владелец сертификата, приказа или полномочия',events:'Приближение окончания явно указанного срока',days:30,destination:'Карточка сертификата, приказа или полномочия'},
 {category:'admission',recipient:'Сотрудник с действующим решением о допуске',events:'Приближение окончания явно указанного срока; письмо не продлевает допуск',days:30,destination:'Карточка обучения и решения о допуске'},
 {category:'remarks',recipient:'Тренер и руководитель в области замечания; ответственный за разбор; автор замечания',events:'Новое открытое замечание, взято в рассмотрение, решение или создано мероприятие',days:null,destination:'Карточка исходного замечания; текст и фото только внутри портала'},
 {category:'information',recipient:'Автор и участники, которым адресовано событие',events:'Возврат для сведения, ввод/вывод СОП, планирование/отмена/блокировка ввода без личного поручения',days:null,destination:'Карточка СОП · соответствующий раунд'}
]);
const rule=(category,type,trigger,action,cta)=>({category,type,trigger,action,cta});
const rules=Object.freeze({
 remark_received:rule('remarks','remark','info','Откройте замечание. Если оно ещё свободно, возьмите его в рассмотрение.','Открыть замечание'),
 remark_assigned:rule('remarks','remark','action','Откройте замечание, проверьте его и зарегистрируйте решение.','Открыть замечание'),
 remark_review:rule('remarks','remark','info','Ваше замечание принято на рассмотрение. Проверьте состояние в портале.','Открыть замечание'),
 remark_accepted:rule('remarks','remark','info','По вашему замечанию зарегистрировано решение.','Открыть замечание'),
 remark_rejected:rule('remarks','remark','info','Решение и обоснование доступны в карточке замечания.','Открыть замечание'),
 remark_task:rule('remarks','remark','info','По вашему замечанию зарегистрировано мероприятие.','Открыть замечание'),
 action_required:rule('approval','sop_approval','action','Откройте СОП, проверьте редакцию и выполните свой этап маршрута.','Открыть согласование СОП'),
 route_invalidated:rule('approval','sop_approval','action','Подписант заменён. Верните СОП на доработку и направьте по новому маршруту.','Открыть заблокированный раунд'),
 approval_due:rule('approval','sop_approval','reminder','Проверьте срок и выполните назначенный этап маршрута.','Открыть согласование СОП'),
 returned:rule('approval','sop_approval','conditional','Откройте раунд и ознакомьтесь с решением.','Открыть карточку СОП'),
 effective:rule('information','sop_approval','info','Ознакомьтесь со статусом и действующей редакцией в портале.','Открыть карточку СОП'),
 withdrawn:rule('information','sop_approval','info','Проверьте состояние документа в портале.','Открыть карточку СОП'),
 publication_scheduled:rule('information','sop_approval','info','Ознакомьтесь с плановой датой ввода.','Открыть плановый ввод'),
 publication_cancelled:rule('approval','sop_approval','conditional','Проверьте состояние планового ввода.','Открыть карточку СОП'),
 publication_blocked:rule('approval','sop_approval','conditional','Проверьте причину блокировки и доступные действия.','Открыть карточку СОП'),
 familiarization_required:rule('familiarization','familiarization','action','Изучите действующую редакцию и подтвердите ознакомление в портале.','Открыть ознакомление'),
 familiarization_deadline:rule('familiarization','familiarization','action','Проверьте установленный срок и подтвердите ознакомление после изучения СОП.','Открыть ознакомление'),
 familiarization_scope_changed:rule('familiarization','familiarization','action','Проверьте уточнённое назначение ознакомления.','Открыть ознакомление'),
 familiarization_due:rule('familiarization','familiarization','reminder','Изучите СОП и подтвердите ознакомление.','Открыть ознакомление'),
 familiarization_confirmed:rule('familiarization','familiarization','info','Просмотрите зарегистрированный факт ознакомления.','Открыть ознакомление'),
 training_assigned:rule('training','training','action','Откройте назначение, проверьте план и согласованный срок обучения.','Открыть обучение TWI'),
 training_changed:rule('training','training','info','Проверьте обновлённое состояние или срок назначения.','Открыть обучение TWI'),
 training_due:rule('training','training','reminder','Проверьте оставшиеся этапы обучения и срок.','Открыть обучение TWI'),
 sop_review_due:rule('sop_review','sop','reminder','Проверьте необходимость изменений, откройте действующий СОП и выполните актуализацию по принятому маршруту. Просрочка не отменяет действующую редакцию.','Открыть СОП для актуализации'),
 schedule_assigned:rule('audit','schedule','action','Откройте плановое событие и выполните назначенную проверку.','Открыть плановое событие'),
 schedule_cancelled:rule('audit','schedule','info','Проверьте отмену планового события.','Открыть плановое событие'),
 schedule_due:rule('audit','schedule','reminder','Проверьте срок назначенной проверки.','Открыть плановое событие'),
 audit_result:rule('audit','audit','info','Ознакомьтесь с результатом аудита L1 в портале.','Открыть аудит L1'),
 practical_result:rule('audit','assessment','info','Ознакомьтесь с результатом практической оценки в портале.','Открыть практическую оценку'),
 task_assigned:rule('task','task','action','Выполните мероприятие и зарегистрируйте результат в карточке.','Открыть мероприятие'),
 task_result:rule('task','task','info','Ознакомьтесь с результатом проверки; если нужна доработка, выполните её.','Открыть мероприятие'),
 task_cancelled:rule('task','task','info','Проверьте отмену мероприятия.','Открыть мероприятие'),
 task_due:rule('task','task','reminder','Проверьте срок и зарегистрируйте результат выполнения.','Открыть мероприятие'),
 authorization_due:rule('credential','authorization','reminder','Проверьте срок полномочия по операции.','Открыть полномочие'),
 admission_due:rule('admission','training','reminder','Проверьте срок допуска; необходимо отдельное решение уполномоченного лица.','Открыть решение о допуске')
});
export function emailNoticeRule(n){
 if(!n||!Object.hasOwn(rules,n.kind)||n.email_current===false||n.deliverable===false)return null;
 const r=rules[n.kind];
 if(n.route?.type!==r.type||(['action','reminder'].includes(r.trigger)&&!n.pending))return null;
 const category=r.trigger==='conditional'?(n.pending?'approval':'information'):r.category;
 let action=r.action,cta=r.cta;
 if(n.kind==='returned'&&n.pending){action='Ознакомьтесь с замечаниями, доработайте СОП и повторно направьте его на согласование.';cta='Открыть СОП для доработки'}
 if(n.kind==='action_required'||n.kind==='approval_due'){
  if(n.route.stage==='director'){action='Проверьте согласованную редакцию и примите решение об утверждении.';cta='Открыть утверждение СОП'}
  else if(n.route.stage==='publish'){action='Проверьте условия и выполните ввод СОП в действие.';cta='Открыть ввод СОП'}
 }
 return {...r,category,action,cta};
}
const clean=(v,max)=>typeof v==='string'?Array.from(v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim()).slice(0,max).join(''):'';
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function emailNoticeInfo(n,day,includeTitle=false){
 const r=emailNoticeRule(n);if(!r)return null;
 const showDue=!!n.pending||n.kind==='publication_scheduled'||n.kind==='training_changed'&&n.state!=='Отменено';
 const due=showDue&&date(n.due_on)?n.due_on:null;
 return {label:clean(n.label,120),action:r.action,cta:r.cta,title:includeTitle&&r.category!=='remarks'?clean(n.title,180):'',due_on:due,day:due&&date(day)?day:null,pending:!!n.pending,planned:n.kind==='publication_scheduled',stage:['action_required','approval_due'].includes(n.kind)?clean(n.reason,100):''};
}
