// RELEASE-5B full-year fictional scenario input, not a database or seed bypass.
// IDs below identify scenarios; actual domain IDs are returned by validated commands.
// No passwords, credentials, real people or runtime effects in this module.
export const scenarioVersion='LC9-DEMO-2026-v3';
export const seed=20261202;
export const calendar=Object.freeze({from:'2026-01-01',slice:'2026-12-02',next:'2027-01',zone:'Asia/Novokuznetsk',grantEnd:'2027-12-31'});
const unit=(key,parent,name,kind,branch,bucket,headcount=0,places=0,operations=0)=>({key,parent,code:'DEMO-'+key,name,kind,branch,bucket,headcount,places,operations});
// BASE is the one first-setup group, not an extra production department.
// Parent groups allow exact existing unit_tree scopes instead of extra grants.
export const units=[
 unit('BASE',null,'ДЕМО: организационный контур','Группа','shared','management',5),
 unit('ENG','BASE','Служба главного инженера','Служба','shared','management',2),
 unit('MECH','ENG','Отдел главного механика','Участок','shared','mechanical',18,6,8),
 unit('ENERGY','ENG','Отдел главного энергетика','Участок','shared','energy',12,4,6),
 unit('ELECTRO','ENG','Отдел главного электронщика','Участок','shared','electronics',10,4,6),
 unit('PROD','BASE','Производство','Служба','production','management',1),
 unit('SHOP','PROD','Производственный цех','Цех','production','shop',52,10,16),
 unit('WASTE','SHOP','Переработка отходов','Участок','production','waste',8,3,4),
 unit('INSUL','SHOP','Техническая изоляция','Участок','production','insulation',7,2,3),
 unit('COMM','BASE','Коммерческая служба','Служба','commercial','commercial',2),
 unit('WAREHOUSE','COMM','Склад и отгрузка','Участок','commercial','commercial',16,3,5),
 unit('OFFICE','COMM','Коммерческий офис','Группа','commercial','commercial',4),
 unit('MGT','BASE','Управление и общие службы','Группа','shared','management',7)
];
export const expectedBuckets=Object.freeze({mechanical:18,energy:12,electronics:10,shop:52,waste:8,insulation:7,commercial:22,management:15});
export const shifts=[['SHOP','A','Смена А'],['SHOP','B','Смена Б'],['SHOP','C','Смена В'],['WAREHOUSE','A','Склад А'],['WAREHOUSE','B','Склад Б']].map(([unit,key,name])=>({unit,key,code:'DEMO-'+unit+'-'+key,name}));
const role=(key,area=null,shift=null)=>({key,area,shift});
const personal=key=>role(key);
const head=u=>role('unit_head',u);
const manager=u=>role('line_manager',u);
const teach=author=>[personal('instructor'),...(author?[personal('sop_author')]:[])];
const initial=(key,name,roles)=>({unit:'BASE',login:'demo.'+key,name,roles,shift:null,initial:true});
const named=(unit,key,name,roles=[],shift=null,extra={})=>({unit,login:'demo.'+key,name,roles,shift,...extra});
const given=[
 initial('access','Семён Фёдоров',[role('access_admin','SITE')]),
 initial('references','Юлия Попова',[role('reference_admin','SITE')]),
 initial('bootstrap-head','Василий Мирный',[head('BASE')]),
 initial('portal-owner','Елена Миронова',[role('twi_portal_head','SITE'),role('twi_effect_planner','SITE')]),
 named('ENG','chief-engineer','Сергей Маркин',[role('chief_engineer','SITE')]),
 named('ENG','trainer-engineering','Андрей Ветров',[role('internal_trainer','ENG')]),
 named('MECH','head-mech','Фёдор Громов',[head('MECH')]),
 named('MECH','mech-01','Константин Дёмин',teach(true)),
 named('MECH','mech-02','Илья Сафонов',teach(true)),
 named('MECH','mech-03','Роман Крылов',teach(false)),
 named('MECH','mech-04','Денис Щукин',teach(true)),
 named('MECH','mech-05','Валерия Панина',[...teach(true),personal('trainee')]),
 named('MECH','learner','Алина Титова',[personal('trainee')]),
 named('MECH','worker','Кирилл Буров',[personal('employee')]),
 named('MECH','two-workplaces','Евгения Фролова',[personal('trainee')],null,{twoPlaces:true}),
 named('MECH','author','Кира Рудина',[personal('sop_author')]),
 named('MECH','line','Семён Данилов',[manager('MECH')]),
 named('MECH','observer','Михаил Павлов',[role('observer','MECH')]),
 named('ENERGY','head-energy','Ольга Жарова',[head('ENERGY')]),
 named('ENERGY','energy-01','Иван Сомов',teach(true)),
 named('ENERGY','energy-02','Лариса Гущина',teach(true)),
 named('ENERGY','head-learner','Инна Гурова',[manager('ENERGY'),personal('trainee')]),
 named('ENERGY','energy-line','Алексей Блинов',[manager('ENERGY')]),
 named('ELECTRO','head-electro','Максим Устинов',[head('ELECTRO')]),
 named('ELECTRO','electro-01','Никита Егоров',teach(true)),
 named('ELECTRO','electro-02','Полина Фомина',teach(true)),
 named('ELECTRO','electro-line','Антон Лунин',[manager('ELECTRO')]),
 named('PROD','production','Олег Власов',[role('production_director','PROD')]),
 named('SHOP','shop','Артём Лавров',[head('SHOP'),role('production_head','SHOP')]),
 named('SHOP','shift-a','Борис Зорин',[role('shift_head','SHOP','A')],'A'),
 named('SHOP','shift-b','Николай Белов',[role('shift_head','SHOP','B')],'B'),
 named('SHOP','shift-c','Денис Орлов',[role('shift_head','SHOP','C')],'C'),
 named('SHOP','trainer-production','Светлана Лукина',[role('internal_trainer','SHOP')]),
 named('SHOP','shop-01','Алексей Романов',teach(true),'A'),
 named('SHOP','shop-02','Зоя Данилова',teach(true),'B'),
 named('SHOP','shop-03','Михаил Шестаков',teach(true),'C'),
 named('SHOP','shop-04','Дмитрий Новиков',teach(true)),
 named('SHOP','shop-day-line','Владимир Гущин',[manager('SHOP')]),
 named('WASTE','master','Глеб Нестеров',[manager('WASTE'),manager('INSUL')]),
 named('WASTE','waste-01','Юрий Лапин',teach(true)),
 named('INSUL','insulation-01','Елена Яшина',teach(true)),
 named('COMM','commercial','Ирина Мельникова',[role('commercial_director','COMM')]),
 named('COMM','trainer-commercial','Марина Белова',[role('internal_trainer','COMM')]),
 named('WAREHOUSE','warehouse','Анна Рябова',[head('WAREHOUSE'),manager('WAREHOUSE')]),
 named('WAREHOUSE','com-shift-a','Виктор Ким',[role('shift_head','WAREHOUSE','A')],'A'),
 named('WAREHOUSE','com-shift-b','Лидия Галкина',[role('shift_head','WAREHOUSE','B')],'B'),
 named('WAREHOUSE','logistics-01','Евгения Волкова',teach(true),'A'),
 named('WAREHOUSE','logistics-02','Ринат Юдин',teach(true),'B'),
 named('BASE','director','Павел Серов',[role('director','SITE')]),
 named('MGT','safety','Наталья Корнеева',[role('safety_head','SITE')]),
 named('MGT','roi-register','Мария Трошина',[role('twi_fact_registrar','SITE')]),
 named('MGT','roi-verify','Дарья Семёнова',[role('twi_fact_verifier','SITE')]),
 named('MGT','status-register','Галина Синицына',[role('instructor_status_registrar','SITE')]),
 {unit:'MGT',login:null,plannedLogin:'demo.tech-admin',name:'Игорь Минин',roles:[],shift:null,blocker:'No separate canonical technical administrator after first-setup closure; do not impersonate bootstrap.'}
];
const surnames=['Берестов','Волгин','Горин','Доронин','Ершов','Зимин','Ильин','Калинин','Лесков','Морозов','Никифоров','Озеров','Петров','Родин','Савин','Терехов','Уваров','Фомин','Холин','Чистов','Шилов','Юдин'];
const firstNames=['Александр','Артём','Богдан','Вадим','Виктор','Геннадий','Дмитрий','Егор','Иван','Кирилл','Леонид','Максим','Николай','Олег','Павел','Роман','Сергей','Тимур','Фёдор','Юрий'];
const number=(n,w=2)=>String(n).padStart(w,'0');
let fill=0;
export const people=units.flatMap(u=>{
 const p=given.filter(x=>x.unit===u.key);
 const missing=u.headcount-p.length;if(missing<0)throw Error('Named roster exceeds '+u.key);
 for(let i=0;i<missing;i++){
  const n=fill++,withAccount=!!u.operations&&i%3!==2,shift=u.key==='SHOP'?(['A','B','C',null][i%4]):u.key==='WAREHOUSE'?(['A','B'][i%2]):null;
  p.push({unit:u.key,login:withAccount?'demo.'+u.key.toLowerCase()+'-learner-'+number(i+1):null,name:firstNames[(n+seed)%firstNames.length]+' '+surnames[(Math.floor(n/firstNames.length)+n*7+seed)%surnames.length],roles:withAccount?[personal('trainee')]:[],shift});
 }
 return p.map((x,i)=>({...x,key:u.key+'-'+number(i+1),employee_code:'DEMO-'+u.key+'-'+number(i+1),bucket:u.bucket,mode:x.shift?'shift':'day_5_2'}));
});
const placeLabels={MECH:['Стенд привода','Стенд муфты','Верстак сборки','Зона подшипников','Стенд условной диагностики','Участок учебного контроля'],ENERGY:['Учебный шкаф','Стенд измерения','Щит условных показаний','Контрольный стол'],ELECTRO:['Стенд сигналов','Учебный контроллер','Стенд датчиков','Резервный учебный пост'],SHOP:['Пост 1','Пост 2','Пост 3','Пост 4','Пост 5','Пост 6','Пост 7','Пост 8','Пост 9','Пост 10'],WASTE:['Сортировочный пост','Учебный контроль тары','Зона регистрации'],INSUL:['Учебный пост изоляции','Контрольный пост'],WAREHOUSE:['Зона приёмки','Зона отгрузки','Учебный стол маркировки']};
export const workplaces=units.flatMap(u=>Array.from({length:u.places},(_,i)=>({key:u.key+'-WP-'+number(i+1),unit:u.key,code:'DEMO-'+u.key+'-WP-'+number(i+1),name:'ДЕМО: '+placeLabels[u.key][i]})));
const opLabels={MECH:['Визуальная проверка условного привода','Сверка маркировки муфты','Учебная фиксация состояния узла','Сверка учебной комплектности','Проверка условного подшипникового узла','Регистрация условных показаний','Проверка учебной карты осмотра','Учебное оформление дефекта'],ENERGY:['Сверка условных показаний','Визуальный осмотр учебного шкафа','Регистрация контрольной записи','Сверка обозначений учебного щита','Учебная проверка перечня','Проверка учебного журнала'],ELECTRO:['Сверка учебного сигнала','Регистрация условной диагностики','Проверка учебного датчика','Сверка маркировки кабеля на макете','Учебная проверка записи','Новая операция без действующей СОП'],SHOP:['Учебный осмотр поста','Сверка макета изделия','Проверка условного параметра','Учебная отметка контроля','Сверка комплектности','Учебная проверка маркировки','Регистрация условного замера','Сверка учебной карты','Учебное описание отклонения','Проверка макета на посту','Сверка учебной партии','Проверка учебной записи','Учебная регистрация результата','Сверка контрольного листа','Учебная проверка готовности','Учебная проверка передачи смены'],WASTE:['Учебная сверка тары','Учебная регистрация сортировки','Сверка условного обозначения','Проверка учебной записи'],INSUL:['Учебная сверка макета изоляции','Контроль условной маркировки','Регистрация учебного замечания'],WAREHOUSE:['Учебная проверка приёмки','Сверка условной отгрузки','Учебная проверка маркировки','Учебная сверка комплекта','Учебная проверка реестра']};
export const operations=units.flatMap(u=>Array.from({length:u.operations},(_,i)=>({key:u.key+'-OP-'+number(i+1),unit:u.key,code:'DEMO-'+u.key+'-OP-'+number(i+1),name:'ДЕМО: '+opLabels[u.key][i],place:u.key+'-WP-'+number(u.key==='ELECTRO'&&i===5?4:1+i%(u.key==='ELECTRO'?3:u.places)),criticality:'normal'})));
const queue=[
 ['MECH-OP-01',2,'wait_safety'],['ENERGY-OP-01',1,'wait_engineering_overdue'],['ELECTRO-OP-01',2,'wait_trainer'],['SHOP-OP-01',1,'parallel_two_pending'],['WAREHOUSE-OP-01',2,'wait_director'],['WASTE-OP-01',3,'approved_future_publication'],['INSUL-OP-01',2,'returned'],['WAREHOUSE-OP-02',1,'withdrawn']
];
// Six operations intentionally lack a card. Eight exact live approval cases.
const noSop=new Set(['MECH-OP-08','ENERGY-OP-06','ELECTRO-OP-06','SHOP-OP-16','WASTE-OP-04','WAREHOUSE-OP-05']);
const byOperation=new Map(operations.map(o=>[o.key,o]));
const queued=new Set(queue.map(x=>x[0]));
const rest=operations.filter(o=>!queued.has(o.key)&&!noSop.has(o.key));
export const sops=[...queue.map(([operation,revisions,final])=>({operation,revisions,final})),...rest.map((o,i)=>({operation:o.key,revisions:i<15?2:1,final:'effective'}))].map((x,i)=>({...x,key:'SOP-'+number(i+1,3),code:'DEMO-СОП-'+number(i+1,3),unit:byOperation.get(x.operation).unit}));
export const frvs=units.filter(u=>u.operations).flatMap(u=>sops.filter(s=>s.unit===u.key&&s.final==='effective').slice(0,2)).map((s,i)=>({key:'FRV-'+number(i+1,3),operation:s.operation,sop:s.key,state:i===0?'remeasured':i===1?'draft':'final',measured_on:'2026-01-02',...(i===0?{remeasured_on:'2026-09-05'}:{})}));
export const trainerOf=unit=>['MECH','ENERGY','ELECTRO'].includes(unit)?'demo.trainer-engineering':['SHOP','WASTE','INSUL'].includes(unit)?'demo.trainer-production':unit==='WAREHOUSE'?'demo.trainer-commercial':null;
export const expectedEngineering=Object.freeze({'demo.mech-01':'overdue','demo.mech-02':'no_fact','demo.mech-03':'no_assignment','demo.mech-04':'fact','demo.mech-05':'fact','demo.energy-01':'fact','demo.energy-02':'no_fact','demo.electro-01':'overdue','demo.electro-02':'no_assignment'});
// Deliberate as-of contrast. A fact is registered introductory training,
// not qualification, a permit, or successful completion of the whole cycle.
export const expectedProduction=Object.freeze({'demo.shop-01':'fact','demo.shop-02':'overdue','demo.shop-03':'no_fact','demo.shop-04':'overdue','demo.waste-01':'no_assignment','demo.insulation-01':'overdue'});
export const expectedCommercial=Object.freeze({'demo.logistics-01':'fact','demo.logistics-02':'overdue'});
export const expectedInstructors=Object.freeze({...expectedEngineering,...expectedProduction,...expectedCommercial});
// Exact December source scenarios in each current shift. The shift heads'
 // superiors must receive these real assignments, not fabricated KPI values.
export const expectedShiftTraining=Object.freeze({
 'SHOP-A':{fact:['TWI-119'],no_fact:[],overdue:['TWI-026','TWI-074']},
 'SHOP-B':{fact:[],no_fact:['TWI-120','JAN-PLAN-003'],overdue:['TWI-008','TWI-016','TWI-024','TWI-048','TWI-056','TWI-064','TWI-088','TWI-096']},
 'SHOP-C':{fact:[],no_fact:['TWI-116','JAN-PLAN-001'],overdue:[]},
 'WAREHOUSE-A':{fact:['TWI-117'],no_fact:[],overdue:[]},
 'WAREHOUSE-B':{fact:[],no_fact:['TWI-118'],overdue:['TWI-006','TWI-038','TWI-046','TWI-054','TWI-078','TWI-086','TWI-094']}
});
export const months=Array.from({length:12},(_,i)=>'2026-'+number(i+1));
export const matrixPeriods=units.filter(u=>u.operations).flatMap(u=>[...months,calendar.next].map(month=>({unit:u.key,month,state:month===calendar.next?'draft':month===months[11]?'current':'historical'})));
export const roi=[
 {key:'ROI-01',unit:'MECH',title:'Сокращение повторной переналадки',plan:{gross:180000,cost:60000},fact:{gross:120000,cost:45000,state:'confirmed'}},
 {key:'ROI-02',unit:'ENERGY',title:'Стандартизация обхода',fact:{gross:70000,cost:25000,state:'registered'}},
 {key:'ROI-03',unit:'WAREHOUSE',title:'Выполненное мероприятие склада',fact:null,observation:'awaiting_repeat_audit'},
 {key:'ROI-04',unit:'SHOP',title:'Неокупившееся улучшение',fact:{gross:20000,cost:30000,state:'confirmed'}},
 {key:'ROI-05',unit:'ELECTRO',title:'Учебный расчёт без затрат',plan:{gross:20000,cost:0},fact:null,state:'draft'}
];
export const statusPlan=teachersStatus();
function teachersStatus(){return people.filter(p=>p.roles.some(r=>r.key==='instructor')).map(p=>({login:p.login,registrar:'demo.status-register',valid_from:calendar.from,valid_to:calendar.grantEnd,basis:'DEMO: external qualification evidence only',confirmed:p.login!=='demo.electro-02'}))}
export const expectedCounts=Object.freeze({people:144,instructors:17,trainers:3,places:32,operations:48,sops:42,revisions:63,frvs:14,assignments:120,audits:40,practicals:32,selfAssessments:18,tasks:70});

// A real replay schedule: every planned fact points to its source scenario.
// A future writer must resolve these keys using actual command receipts.
const dayPlus=(on,n)=>new Date(Date.parse(on+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const lookup=new Map(people.filter(p=>p.login).map(p=>[p.login,p]));
const teachers=people.filter(p=>p.roles.some(r=>r.key==='instructor'));
const engineering=p=>trainerOf(p.unit)==='demo.trainer-engineering';
const activeSops=sops.filter(s=>s.final==='effective'||s.revisions>1);
export const revisionPlan=sops.flatMap(s=>Array.from({length:s.revisions},(_,i)=>{
 const rev=i+1,last=rev===s.revisions;
 if(last&&s.final!=='effective')return {key:s.key+'-R'+rev,sop:s.key,rev,created_on:'2026-11-25',state:s.final};
 const created_on=rev===1?'2026-01-02':s.operation==='MECH-OP-02'?'2026-09-10':'2026-'+number(rev===3?10:4+(Number(s.key.slice(-3))%7))+'-10';
 return {key:s.key+'-R'+rev,sop:s.key,rev,created_on,state:'effective'};
}));
const revisionOn=(s,on)=>revisionPlan.filter(r=>r.sop===s.key&&r.state==='effective'&&r.created_on<=on).at(-1)?.key??null;
const responsible=(u,shift)=>u==='MECH'?'demo.line':u==='ENERGY'?'demo.energy-line':u==='ELECTRO'?'demo.electro-line':u==='SHOP'?(shift?'demo.shift-'+shift.toLowerCase():'demo.shop-day-line'):['WASTE','INSUL'].includes(u)?'demo.master':u==='WAREHOUSE'?'demo.com-shift-'+shift.toLowerCase():null;
const approver=u=>u==='MECH'?'demo.head-mech':u==='ENERGY'?'demo.head-energy':u==='ELECTRO'?'demo.head-electro':['SHOP','WASTE','INSUL'].includes(u)?'demo.shop':u==='WAREHOUSE'?'demo.warehouse':null;
const used=new Set();
const selection=(teacher,on,preferredOperation=null)=>{
 const ps=people.filter(p=>p.unit===teacher.unit&&p.login!==teacher.login&&p.roles.some(r=>r.key==='trainee')&&(!teacher.shift||teacher.shift===p.shift));
 const ss=activeSops.filter(s=>s.unit===teacher.unit&&revisionOn(s,on)&&(!preferredOperation||s.operation===preferredOperation));
 for(const s of ss)for(const p of ps){const pair=p.key+'|'+s.operation;if(!used.has(pair)){used.add(pair);return {p,s}}}
 return null;
};
export const trainingPlan=[];
function add({on,state,teacher,teachersPool=teachers,operation=null,repeat=null,due_on=null,month=on.slice(0,7)}){
 let selected=null,chosen=teacher;
 if(repeat){chosen=lookup.get(repeat.instructor);selected={p:lookup.get(repeat.learner),s:sops.find(s=>s.key===repeat.sop)}}
 else{
  const pool=teacher?[teacher]:Array.from({length:teachersPool.length},(_,i)=>teachersPool[(trainingPlan.length+i+seed)%teachersPool.length]);
  for(const t of pool){const q=selection(t,on,operation);if(q){chosen=t;selected=q;break}}
 }
 if(!selected)throw Error('No unused trainee/operation pair: '+on+' '+state+' '+(teacher?.login??''));
 const {p,s}=selected,revision=revisionOn(s,on);
 if(!revision)throw Error('SOP not yet effective for '+s.key+' '+on);
 // Resolve only the synthetic unstarted historical plans for the contrast
 // cohort. Leave all registered sessions, audits and assessments untouched.
 const resolved=state==='open'&&['fact','no_fact','no_assignment'].includes(expectedInstructors[chosen.login]);
 if(resolved)state='cancelled';
 const key='TWI-'+number(trainingPlan.length+1,3);
 const entry={key,month,assigned_on:on,due_on:due_on??dayPlus(on,state==='intro'||state==='no_fact'?18:10),state,unit:chosen.unit,operation:s.operation,sop:s.key,revision,instructor:chosen.login,learner:p.login,trainer:trainerOf(chosen.unit),responsible:responsible(p.unit,p.shift),head:approver(p.unit),targetLevel:p.login==='demo.head-learner'?3:2,...(repeat?{retrainingSource:repeat.key}:{})};
 if(resolved)entry.cancellationReason='DEMO: unstarted assignment withdrawn after shift plan adjustment';
 trainingPlan.push(entry);return entry;
}
const nonEngineering=teachers.filter(p=>!engineering(p));
let original,positiveRepeat;
for(const [i,month] of months.entries()){
 const on=month+(i===11?'-02':'-05');
 const planned=i<10?3:i===10?2:0;
 let n=0;
 if(i===9){original=add({on,state:'completed',teacher:lookup.get('demo.mech-04'),operation:'MECH-OP-02'});n++}
 if(i===10){positiveRepeat=add({on,state:'completed',repeat:original});n++}
 for(;n<planned;n++)add({on,state:'completed'});
 if(i>=2&&i<=9){add({on,state:'audit_only',teachersPool:nonEngineering});n++}
 if(i===10){
  for(;n<8;n++)add({on,state:n%3===0?'cancelled':'open',teachersPool:nonEngineering});
  for(const login of ['demo.mech-01','demo.electro-01'])add({on:'2026-11-25',state:'overdue',teacher:lookup.get(login),due_on:'2026-12-01',month});
 }else if(i===11){
  for(const [login,status] of Object.entries(expectedEngineering))if(['no_fact','fact'].includes(status))add({on,state:status==='fact'?'intro':'no_fact',teacher:lookup.get(login),due_on:status==='fact'?'2026-12-20':'2026-12-10'});
  for(const [login,state] of [['demo.shop-03','no_fact'],['demo.logistics-01','intro'],['demo.logistics-02','no_fact'],['demo.shop-01','intro'],['demo.shop-02','no_fact']])add({on,state,teacher:lookup.get(login)});
 }else{
  for(;n<10;n++)add({on,state:n%3===0?'cancelled':'open',teachersPool:nonEngineering});
 }
}
export const auditPlan=trainingPlan.filter(t=>['completed','audit_only'].includes(t.state)).map((t,i)=>({key:'L1-'+number(i+1,3),training:t.key,trainer:t.trainer,instructor:t.instructor,unit:t.unit,observed_on:t.assigned_on,criteria:20,negative:t.key!==positiveRepeat.key,repeatOf:t.key===positiveRepeat.key?original.key:null}));
export const practicalPlan=trainingPlan.filter(t=>t.state==='completed').map((t,i)=>({key:'PRACT-'+number(i+1,3),training:t.key,evaluator:t.instructor,observed_on:t.assigned_on,criteria:11,level:2}));
// SELF-001 and SELF-018 intentionally assess the same instructor twice.
// Close the first cycle via the independent trainer before the July cycle.
// Other submitted evaluations remain open to exercise the review queue.
export const selfPlan=Array.from({length:18},(_,i)=>{const t=teachers[i%teachers.length];return {key:'SELF-'+number(i+1,3),instructor:t.login,reviewer:trainerOf(t.unit),due_on:months[i%11]+'-12',criteria:16,state:i>0&&i%5===0?'submitted':'reviewed'}});
export const tasks=auditPlan.filter(a=>a.negative).map((a,i)=>({key:'TASK-'+number(i+1,3),unit:a.unit,owner:a.instructor,creator:a.trainer,source:{kind:'audit',key:a.key,criterion:1},created_on:a.observed_on,due_on:dayPlus(a.observed_on,7),state:a.training===original.key?'verified':i%3===0?'implemented':'open',repeatEvidence:a.training===original.key?auditPlan.find(x=>x.training===positiveRepeat.key).key:null}));
export const remarkPlan=[{key:'REMARK-001',sop:sops.find(s=>s.operation==='MECH-OP-02').key,revision:'SOP-009-R1',author:'demo.learner',recipient:'demo.trainer-engineering',head:'demo.head-mech',created_on:'2026-02-15',state:'task'},...['ELECTRO','WAREHOUSE'].map((unit,i)=>{const s=sops.find(s=>s.unit===unit&&s.final==='effective'),p=people.find(p=>p.unit===unit&&p.roles.some(r=>r.key==='trainee'));return {key:'REMARK-00'+(i+2),sop:s.key,revision:revisionOn(s,'2026-11-26'),author:p.login,recipient:trainerOf(unit),head:approver(unit),created_on:'2026-11-26',state:i===0?'task':'open'}})];
tasks.push({key:'TASK-'+number(tasks.length+1,3),unit:'MECH',owner:'demo.mech-04',creator:'demo.trainer-engineering',source:{kind:'remark',key:'REMARK-001'},created_on:'2026-02-15',due_on:'2026-09-10',state:'implemented'});
tasks.push({key:'TASK-041',unit:'ELECTRO',owner:'demo.electro-02',creator:'demo.trainer-engineering',source:{kind:'remark',key:'REMARK-002'},created_on:'2026-11-26',due_on:'2026-12-01',state:'open'});
tasks.push({key:'TASK-042',unit:'MECH',owner:'demo.mech-01',creator:'demo.head-mech',source:null,relatedSop:'SOP-001',kind:'author_assignment',created_on:'2026-11-24',due_on:'2026-12-01',state:'open'});
for(let i=tasks.length;i<70;i++){
 const t=trainingPlan[(i*7+seed)%trainingPlan.length];
 tasks.push({key:'TASK-'+number(i+1,3),unit:t.unit,owner:t.instructor,creator:t.trainer,source:null,created_on:t.assigned_on,due_on:dayPlus(t.assigned_on,10),state:i%4===0?'verified':i%4===1?'implemented':'open'});
}
// A monetary fact still requires a genuine independently verified technical measure.
const energyEffectBasis=tasks.find(t=>t.key==='TASK-051');if(energyEffectBasis?.unit!=='ENERGY'||energyEffectBasis.source!==null)throw Error('Missing ROI technical basis');energyEffectBasis.state='verified';
export const controlChain={operation:'MECH-OP-02',sop:sops.find(s=>s.operation==='MECH-OP-02').key,remark:'REMARK-001',remarkTask:tasks.find(x=>x.source?.kind==='remark').key,remark_on:'2026-02-15',revision_on:'2026-09-10',originTraining:original.key,repeatTraining:positiveRepeat.key,positiveAudit:auditPlan.find(a=>a.training===positiveRepeat.key).key,action:tasks.find(x=>x.repeatEvidence).key};
export const sopAuthors=sops.map((s,i)=>{
 const pool=teachers.filter(p=>p.unit===s.unit&&p.roles.some(r=>r.key==='sop_author'));
 return {sop:s.key,author:s.operation==='MECH-OP-02'?'demo.mech-04':s.operation==='MECH-OP-03'?'demo.author':pool[i%pool.length].login,trainer:trainerOf(s.unit),safety:'demo.safety',engineering:'demo.chief-engineer',director:'demo.director',publisher:'demo.director'};
});
export const placeAssignments=people.filter(p=>units.find(u=>u.key===p.unit).places>0).flatMap(p=>{
 const available=workplaces.filter(w=>w.unit===p.unit),i=Number(p.key.slice(-2))-1;
 return Array.from({length:p.twoPlaces?2:1},(_,n)=>({person:p.key,place:available[(i+n)%available.length].key,from:calendar.from,to:null}));
});
export const reportingPlan=people.flatMap(p=>{
 const special={'demo.shop':'demo.production','demo.shift-a':'demo.shop','demo.shift-b':'demo.shop','demo.shift-c':'demo.shop','demo.master':'demo.shop','demo.warehouse':'demo.commercial','demo.com-shift-a':'demo.commercial','demo.com-shift-b':'demo.commercial','demo.head-mech':'demo.chief-engineer','demo.head-energy':'demo.chief-engineer','demo.head-electro':'demo.chief-engineer','demo.trainer-engineering':'demo.chief-engineer','demo.trainer-production':'demo.shop','demo.trainer-commercial':'demo.commercial','demo.chief-engineer':'demo.director','demo.production':'demo.director','demo.commercial':'demo.director','demo.safety':'demo.director','demo.portal-owner':'demo.director','demo.line':'demo.head-mech','demo.energy-line':'demo.head-energy','demo.electro-line':'demo.head-electro','demo.shop-day-line':'demo.shop','demo.head-learner':'demo.energy-line'};
 let m=special[p.login];
 if(!m&&p.login!=='demo.director')m=p.unit==='BASE'||p.unit==='MGT'?'demo.director':p.unit==='ENG'?'demo.chief-engineer':p.unit==='PROD'?'demo.production':p.unit==='COMM'||p.unit==='OFFICE'?'demo.commercial':responsible(p.unit,p.shift);
 if(!m||m===p.login||p.unit==='INSUL')return []; // cross-sibling master requires explicit native production reporting command
 return [{person:p.key,manager:lookup.get(m).key,kind:'direct',from:calendar.from,to:null}];
});
const cardOnly=(unit,filter=()=>true)=>people.find(p=>p.unit===unit&&!p.login&&filter(p));
const shiftMove=cardOnly('SHOP',p=>p.shift==='A'),mechMove=cardOnly('MECH'),energyMove=cardOnly('ENERGY');
export const transfers=[{key:'TRANSFER-001',person:shiftMove.key,fromUnit:'SHOP',toUnit:'SHOP',fromShift:'A',toShift:'B',effective_on:'2026-07-15'},{key:'TRANSFER-002',person:mechMove.key,fromUnit:'MECH',toUnit:'ENERGY',fromShift:null,toShift:null,effective_on:'2026-08-15'},{key:'TRANSFER-003',person:energyMove.key,fromUnit:'ENERGY',toUnit:'MECH',fromShift:null,toShift:null,effective_on:'2026-08-15'}];
export const substitutions=[{key:'SUBSTITUTE-001',unit:'SHOP',subject:'demo.shift-a',manager:'demo.shift-b',from:'2026-07-01',to:'2026-07-10'}];

// The requested status of queues is declarative; actual round state must be observed after commands.
export const approvalPlan=sops.slice(0,8).map((s,i)=>({sop:s.key,revision:s.key+'-R'+s.revisions,mode:i===3?'parallel':'sequential',sent_on:'2026-11-25',decisions:[[],['safety'],['safety','engineering'],['safety'],['safety','engineering','trainer'],['safety','engineering','trainer','director'],['safety'],[]][i],due_on:i===1?'2026-12-01':'2026-12-10',...(i===5?{publish_on:'2026-12-15'}:{}),...(i===6?{return_by:'engineering',reason:'DEMO: clarify the training description'}:{}),...(i===7?{withdrawn:true}:{})}));
export const professions=units.filter(u=>u.operations).map(u=>({key:'PROF-'+u.key,code:'DEMO-PROF-'+u.key,name:'Учебный специалист: '+u.name}));
export const positionPlan=people.map(p=>({person:p.key,profession:professions.find(x=>x.key==='PROF-'+p.unit)?.key??null,position:p.roles.length?p.roles[0].key:'employee'}));
// Future work is entered on the December cut-off, never by advancing the clock.
export const januaryPlans=Array.from({length:3},(_,i)=>{
 {
  const t=lookup.get(['demo.shop-03','demo.shop-04','demo.shop-02'][i]),q=selection(t,calendar.slice);
  if(!q)throw Error('No unused January trainee/operation pair: '+t.login);
  const {p,s}=q,assigned_on='2027-01-'+number(8+i*3);
  return {key:'JAN-PLAN-'+number(i+1,3),unit:t.unit,learner:p.login,instructor:t.login,operation:s.operation,sop:s.key,revision:revisionOn(s,calendar.slice),trainer:trainerOf(t.unit),responsible:responsible(p.unit,p.shift),head:approver(p.unit),targetLevel:2,assigned_on,due_on:dayPlus(assigned_on,10),state:'planned',notCountedInYear:true};
 }
});
