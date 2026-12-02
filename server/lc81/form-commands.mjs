// Native corporate TWI 03 generators on the protected server.
// No full database, raw journal or user-supplied executable code is exported.
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';
import {createHash} from 'node:crypto';
import {one,rows,isId,canonical} from '../../src/core/db.js';
import {SELF_V03,STANDARD_FORMS,standardWorkbook} from '../../src/modules/training/standard-v03.js';
import {finalBlankWorkbook} from '../../src/modules/training/standard-final-prints.js';
import {assessmentMatrixWorkbook,originalChecklistMatch} from '../../src/modules/training/standard-prints.js';
import {productionRows,productionWorkbook,productionPlanWorkbook,practicalWorkbook} from '../../src/modules/training/corporate-forms.js';
import {participationFacts,trainingFactOrderSql} from '../../src/modules/training/instruction-records.js';
import {zipStored} from '../../src/modules/training/local-docx.js';
import {matrixFromRecord,matrixProjection,matrixWorkbook,sliceMatrixProjection} from '../../src/modules/training/matrix-view.js';
import {assessmentAnswers} from '../../src/modules/training/assessment-review.js';
import {programResource,trainingAssignmentResource,matrixResource,assessmentResource,auditResource,selfResource} from './read-policy.mjs';
import {qualityDetail} from './quality-commands.mjs';
import {selfLevels as lc9SelfLevels} from '../../src/modules/training/self-plan.js';
import {bankDetail} from './development-commands.mjs';
import {trainingDetail,productionPlanExport,productionOverviewExport} from './training-commands.mjs';
import {matrixDetail} from './matrix-commands.mjs';
import {scopedMatrix} from './matrix-scoped.mjs';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {assessmentDetail} from './competency-commands.mjs';
import {PilotError} from '../lc74-store.mjs';
import {formsWorkspace} from './workspace-scope.mjs';
import {rolloutExport,rolloutWorkbook} from './operation-rollout.mjs';
import {sopEvaluationDetail} from './sop-evaluation-commands.mjs';
import {BUILTIN_SOP} from '../../src/modules/training/builtin-forms.js';
const must=(x,s,m)=>{if(!x)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const allowed=(a,k,id,r)=>!!r&&a.scope(k,id,r);
const name=(a,id)=>a.read('person.read_directory',id)?.data.display_name??a.read('person.read_basic',id)?.data.display_name??'';
const find=(db,t,id)=>one(db,'SELECT * FROM '+t+' WHERE id=?',[id]);
let excel;
export function excelJS(){
 if(!excel){
  // This is the existing pinned ExcelJS browser distribution, not a
  // downloaded script, and not any content uploaded by a user.
  const url=new URL('../../baselines/sop-stage43/src/vendor/exceljs.min.js',import.meta.url);
  const module={exports:{}};
  compileFunction(readFileSync(url,'utf8'),['module','exports'],{filename:'pinned-exceljs.min.js'})(module,module.exports);
  must(typeof module.exports.Workbook==='function',503,'Генератор XLSX недоступен');excel=module.exports;
 }
 return excel;
}
const forms=STANDARD_FORMS.filter(f=>![1,2,3,4,12,13,15,16,17].includes(f.id)).map(({id,title,notes,page})=>({id,title:id===14?'Самооценка TWI':title,notes:id===14?'16 требований приложения 14, шкала 1–3. Не сертификация.':notes,page,format:'XLSX'}));
export function formsCatalog(db,a){
 must(formsWorkspace(db,a),403,'Бланки недоступны');
 return {version:'03',forms,batch_types:a.personId&&a.permissions.includes('forms.export')?Object.entries(recordTypes).filter(([kind,t])=>a.permissions.includes(t.read)&&a.permissions.includes(t.detail)).map(([kind,t])=>({kind,read:t.read,appendix:t.appendix,...(kind==='audit'?{label:'Аудит 1-го уровня'}:{})})):[]};
}
function blank(db,form){
 const X=excelJS(),id=form.id;
 const blankJournal=()=>Array.from({length:12},()=>({values:Array(9).fill(''),facts:[],assignment:{assigned_on:'',due_on:'',state:''}}));
 const book=id===14?selfWorkbook(X):id===9?assessmentMatrixWorkbook(X,id):id===6?productionPlanWorkbook(X,{blank:true,rows:Array.from({length:12},()=>({}))}):id===8?productionWorkbook(X,blankJournal(),{title:form.title}):finalBlankWorkbook(X,id)||standardWorkbook(X,form);
 if(id===6)productionWorkbook(X,blankJournal(),{book,title:'Приложение 6 · План и реализация',includeDetails:false});
 return {book,extension:'xlsx'};
}
const recordTypes=Object.freeze({
 training_plan:{table:'training_assignment',read:'training.read',detail:'training.detail',appendix:6},
 journal:{table:'training_assignment',read:'training.read',detail:'training.detail',appendix:8},
 matrix:{table:'competency_matrix',read:'matrix.read',detail:'matrix.detail',appendix:7},
 practical:{table:'assessment_session',read:'assessment.read',detail:'assessment.detail',appendix:9},
 bank:{table:'twi_knowledge_bank',read:'bank.read',detail:'bank.detail',appendix:10},
 audit:{table:'audit_session',read:'audit.read',detail:'audit.detail',appendix:null},
 self:{table:'mentor_self_evaluation',read:'self.read',detail:'self.detail',appendix:14},
});
function resource(db,a,kind,id){
 const d=recordTypes[kind],r=find(db,d.table,id);
 if(!r)return null;
 const day=a.day;
 switch(kind){
 case 'training_plan':case 'journal':return trainingAssignmentResource(db,id,day);
 case 'matrix':return matrixResource(db,r.unit_id,JSON.parse(r.roster_json),JSON.parse(r.columns_json),day,r.base_on);
 case 'practical':return r.assessment_kind==='practical'?assessmentResource(db,r,day):null;
 case 'bank':return programResource(db);
 case 'audit':return auditResource(db,r,day);
 case 'self':return selfResource(db,r,day);
 }
 return null;
}
export function canExportForm(db,a,kind,id){
 if(!a.personId||!Object.hasOwn(recordTypes,kind)||!isId(id))return false;
 const t=recordTypes[kind],r=resource(db,a,kind,id);
 return !!r&&!!a.read(t.read,id)&&allowed(a,t.detail,id,r)&&allowed(a,'forms.export',id,r);
}
function selfWorkbook(X,d=null){
 const w=new X.Workbook(),s=w.addWorksheet('Самооценка TWI',{pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0}});
 s.columns=[{width:7},{width:78},{width:27},{width:50}];s.mergeCells('A1:D1');s.getCell('A1').value='Самооценка TWI · приложение 14';s.getCell('A1').font={bold:true,size:14};
 s.mergeCells('A2:D2');s.getCell('A2').value=d?[d.person_name,d.role==='internal_trainer'?'Внутренний тренер':'Инструктор',d.place,d.date,'Попытка '+d.attempt_no].join(' · '):'ФИО / роль / подразделение / дата';
 s.mergeCells('A3:D3');s.getCell('A3').value=Object.entries(lc9SelfLevels).map(([k,l])=>k+' — '+l).join('; ')+'; Пока не могу оценить — отдельная отметка';s.getRow(3).height=30;
 s.addRow(['№','Критерий','Уровень','Комментарий / пример']).font={bold:true};
 for(const [i,q] of SELF_V03.criteria.entries()){const answer=d?.questions[i];const row=s.addRow([q.code,q.question,answer?.value==='unassessed'?'Пока не могу оценить':answer?.value??null,answer?.note??'']);row.height=37;row.alignment={wrapText:true,vertical:'middle'}}
 s.addRow(['','Независимая обратная связь',d?.reviewed_at??'',d?.review_feedback??'']);s.getRow(s.rowCount).alignment={wrapText:true};
 s.addRow(['','Назначение: развитие, не сертификация. Общий балл не рассчитывается.']);
 return w;
}
function methodOf(db,id){return JSON.parse(one(db,'SELECT methodology_json FROM checklist_version WHERE id=?',[id])?.methodology_json||'{}')}
function l1Workbook(X,d){
 const w=new X.Workbook(),s=w.addWorksheet('Аудит 1-го уровня',{pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0}});
 s.columns=[{width:8},{width:26},{width:75},{width:24},{width:48},{width:48}];
 s.mergeCells('A1:F1');s.getCell('A1').value='АУДИТ 1-ГО УРОВНЯ (20 вопросов) · выписка без подписи';s.getCell('A1').font={bold:true,size:14};
 s.mergeCells('A2:F2');s.getCell('A2').value=[d.mentor,d.auditor,d.operation,d.date,'v'+d.version,d.state].filter(Boolean).join(' · ');
 s.mergeCells('A3:F3');s.getCell('A3').value='Наблюдалось '+d.stats.observed+' / '+d.stats.expected+' · Да '+d.stats.yes+' · Нет '+d.stats.no;
 s.addRow(['№','Раздел','Критерий','Ответ','Комментарий','Рекомендация']);
 for(const q of d.questions)s.addRow([q.position,q.section,q.question,d.labels[q.response]||q.response,q.note||'',q.recommendation||'']);
 s.addRow(['','','Обратная связь / основание',d.summary||'',d.void_reason||'','']);
 s.eachRow((r,i)=>{r.height=i===1?30:42;r.eachCell(c=>{c.alignment={vertical:'middle',wrapText:true};if(i===4)c.font={bold:true}})});
 s.views=[{state:'frozen',ySplit:4}];return w;
}
// Native workbook labels come from the SAME authorized screen projection.
function nativeMatrixHeader(db,v){
 if(!isCleanLc9(db)||!v.monthly)return null;
 const shift=v.view?.shift_id?v.view.shifts.find(s=>s.id===v.view.shift_id)?.name:v.shift||null;
 return {unit:v.unit,enterprise:v.enterprise_name,shift:[v.view?.person_id?'Индивидуальный разрез':null,shift].filter(Boolean).join(' · ')||'Все строки сохранённого состава',author:v.author};
}
function populated(db,a,kind,id){
 must(canExportForm(db,a,kind,id),404,'Выгрузка недоступна');
 const t=recordTypes[kind],r=find(db,t.table,id);
 const X=excelJS();let book,tag=String(t.appendix);
 if(kind==='audit'){
  const d=qualityDetail(db,a,'audit',id);
  must(d.method==='TWI_L1_RC1'&&d.questions.length===20,422,'Выгружается только утверждённый аудит 1-го уровня');
  book=l1Workbook(X,d);tag='L1';
 }else if(kind==='self'){
  const d=qualityDetail(db,a,'self',id),method=methodOf(db,r.method_id);
  must(originalChecklistMatch(method,14),422,'Методика не соответствует приложению 14');
  book=selfWorkbook(X,d);
 }else if(kind==='practical'){
  const d=assessmentDetail(db,a,id),method=methodOf(db,r.method_id),answers=assessmentAnswers(db,r,'practical'),op=a.read('operation.read',r.operation_id)?.data.name||'Операция';
  const rec={label:d.person+' · '+op,operation:op,date:d.assessed_on,evaluator:d.evaluator,feedback:d.feedback,conclusion:d.conclusion,responses:answers.map(q=>({value:q.value,note:q.note}))};
  if(originalChecklistMatch(method,9))book=assessmentMatrixWorkbook(X,9,[rec],{method,trainee:d.person,date:d.assessed_on});
  else{book=practicalWorkbook(X,method,[rec],{trainee:d.person});tag='practice'}
 }else if(kind==='bank'){
  const d=bankDetail(db,a,id);
  book=standardWorkbook(X,STANDARD_FORMS.find(x=>x.id===10),{fields:{'Профессия':d.profession,'Версия':d.version_no,'Дата утверждения':d.reviewed_on},rows:d.blocks.flatMap(b=>b.questions.map(q=>[q.number,b.title,q.text]))});
 }else if(kind==='matrix'){
  const view=matrixDetail(db,a,id),cfg=matrixFromRecord(r),nativeHeader=nativeMatrixHeader(db,view);
  must(cfg.roster.length*cfg.columns.length<=30000,413,'Матрица слишком велика для одной выгрузки');
  const projection=matrixProjection(db,cfg,a.day);book=matrixWorkbook(X,nativeHeader?{...cfg,columns:view.columns}:cfg,projection,projection.day??a.day,{nativeHeader});
 }else if(kind==='training_plan'||kind==='journal'){
  trainingDetail(db,a,id);const rev=a.read('sop.read_history',r.sop_revision_id),op=a.read('operation.read',r.operation_id);
  must(rev&&op,403,'Для выписки требуется доступ к редакции СОП и операции');
  const facts=rows(db,'SELECT s.* FROM training_session s WHERE s.assignment_id=? AND s.stage_code IS NOT NULL ORDER BY '+trainingFactOrderSql(),[id]);
  must(facts.length<=2000,413,'Слишком много фактов для одной выгрузки');
  for(const x of facts){const v=trainingAssignmentResource(db,id,a.day,[x.mentor_id,x.witness_id].filter(Boolean),x.held_at.slice(0,10));must(v&&a.scope('training.detail',id,{...v,self:null,assigned:[]})&&a.scope('forms.export',id,{...v,self:null,assigned:[]}),403,'Исторический факт недоступен');}
  const data=productionRows([r],participationFacts(db,id,facts),{unit:()=>a.read('org.read',op.data.unit_id)?.data.name||'',person:p=>name(a,p),revision:()=>rev.data.code+' · '+rev.data.title+' · v'+rev.data.version_no});
  book=productionWorkbook(X,data,{title:STANDARD_FORMS.find(x=>x.id===t.appendix).title,date:a.day});
 }
 must(book,422,'Форма не сформирована');return {book,extension:'xlsx',tag};
}
// Appendix 8 is the factual projection of an approved plan version, not
// a second set of manually entered dates. Facts belong to the approval
// interval identified by the assignment revision in their immutable event.
function productionJournal(db,a,plan,{book=null,title=STANDARD_FORMS.find(x=>x.id===8).title}={}){
 const data=[];let total=0;
 for(const row of plan.rows){
  const r=find(db,'training_assignment',row.assignment_id);
  const changes=rows(db,"SELECT expected_revision,payload_json FROM change_event WHERE entity_type='training_assignment' AND entity_id=? AND operation='update' ORDER BY expected_revision",[r.id]).map(e=>({...e,command:JSON.parse(e.payload_json).command}));
  must(changes.some(e=>e.expected_revision===row.assignment_rev&&e.command==='approve'),409,'Нет подтверждения версии плана');
  const end=changes.find(e=>e.expected_revision>row.assignment_rev&&['reschedule','cancel','approve'].includes(e.command));
  const all=rows(db,"SELECT s.*,e.payload_json AS event_payload FROM training_session s LEFT JOIN change_event e ON e.entity_type='training_session' AND e.entity_id=s.id AND e.operation='create' WHERE s.assignment_id=? AND s.stage_code IS NOT NULL ORDER BY "+trainingFactOrderSql(),[r.id]);
  must(all.length<=2000,413,'Слишком много фактов для одной выгрузки');
  const facts=[];
  for(const x of all){
   const event=x.event_payload?JSON.parse(x.event_payload):null;
   must(event&&event.assignment_id===r.id&&Number.isSafeInteger(event.assignment_rev),409,'Не подтверждена принадлежность факта к версии плана');
   if(event.assignment_rev<=row.assignment_rev||end&&event.assignment_rev>=end.expected_revision)continue;
   const v=trainingAssignmentResource(db,r.id,a.day,[x.mentor_id,x.witness_id].filter(Boolean),x.held_at.slice(0,10));
   must(v&&a.scope('training.detail',r.id,{...v,self:null,assigned:[]})&&a.scope('forms.export',r.id,{...v,self:null,assigned:[]}),403,'Исторический факт недоступен');
   const {event_payload,...fact}=x;facts.push(fact);
  }
  total+=facts.length;must(total<=2000,413,'Слишком много фактов для одной выгрузки');
  data.push(...productionRows([{...r,assigned_on:row.assigned_on,due_on:row.due_on,state:end?'Исторический состав':r.state}],participationFacts(db,r.id,facts),{unit:()=>row.unit,person:p=>p===r.mentor_id?row.instructor:row.trainee,revision:()=>row.sop}));
 }
 return productionWorkbook(excelJS(),data,{book,title,scope:plan.title+' · '+plan.from+' — '+plan.to,date:a.day});
}
function productionOverviewWorkbook(d){
 const book=new (excelJS().Workbook)();
 book.creator='Lean Center';book.created=new Date();
 const header=row=>{row.font={bold:true,color:{argb:'FFFFFFFF'}};row.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFB71928'}};row.alignment={vertical:'middle',wrapText:true};row.height=30};
 const sheet=(title,cols,items)=>{
  const w=book.addWorksheet(title,{views:[{state:'frozen',ySplit:1}]});
  w.columns=cols.map(([key,label])=>({key,header:label,width:Math.min(48,Math.max(16,label.length+4))}));header(w.getRow(1));
  for(const item of items){const row=w.addRow(Object.fromEntries(cols.map(([k])=>[k,item[k]??null])));row.alignment={vertical:'top',wrapText:true}}
  w.autoFilter={from:{row:1,column:1},to:{row:1,column:cols.length}};
  return w;
 };
 const unit=d.units.find(u=>u.id===d.filter.unit_id)?.name??'Все доступные',group=d.filter.group==='all'?'Все графики':d.groups.find(g=>g.id===d.filter.group)?.name??d.filter.group;
 const f=book.addWorksheet('Фильтры');f.columns=[{width:32},{width:85}];
 f.addRows([['Свод производственного обучения','Оперативная выгрузка; не заменяет подписанный состав приложения 6'],['Дата состояния',d.day],[d.filter.basis==='actual'?'Период по фактической дате':'Период по сроку обучения',d.filter.from+' — '+d.filter.to],['СОП / редакция',d.choices.revisions.find(x=>x.id===d.filter.revision_id)?.name??(d.filter.revision_id?'Нет записей':'Все доступные')],['Инструктор',d.choices.instructors.find(x=>x.id===d.filter.instructor_id)?.name??(d.filter.instructor_id?'Нет записей':'Все доступные')],['Методика',d.choices.methods.find(x=>x.id===d.filter.method)?.name??(d.filter.method?'Нет записей':'Все доступные')],['Подразделение',unit],['Смена / график',group],['Уникальных назначений',d.total],['Примечание',d.filter.basis==='actual'?'Фактические этапы в выбранных датах. Не удалось наблюдать не входит в наблюдавшиеся попытки. Срок обучения не ограничивает выборку.':'Согласование, выполнение и оргсвязи — отдельные признаки. Отменённые исключены из рабочих показателей.']]);header(f.getRow(1));f.getColumn(2).alignment={wrapText:true,vertical:'top'};
 sheet('Свод',d.summary_columns,[...d.summary,{unit:'ИТОГО',regime:'',...d.totals}]);
 sheet('Назначения',[...d.columns,['id','ID назначения'],['rev','Ревизия записи']],d.rows);
 return book;
}
export function matrixSliceToken(db,a,v){
 if(!v.view?.filtered||!canExportForm(db,a,'matrix',v.id))return null;
 return createHash('sha256').update(canonical({id:v.id,rev:v.rev,day:v.day,enterprise_name:v.enterprise_name,view:v.view,roster:v.roster,columns:v.columns,cells:v.cells,totals:v.totals,byPerson:v.byPerson,bySkill:v.bySkill,snapshot:v.snapshot})).digest('hex');
}
function scopedMatrixBook(v,native=false){
 const roster=v.roster.map((r,i)=>({...r,person_id:'row'+i})),columns=v.columns.map((c,i)=>({...c,skill_id:'column'+i})),cells=new Map();
 for(let i=0;i<roster.length;i++)for(let j=0;j<columns.length;j++){
  const x=v.cells[i][j];cells.set(roster[i].person_id+':'+columns[j].skill_id,{...x,targetLevel:x.target_level,applicability:x.applicability?{status:x.applicability}:null});
 }
 const title=v.kind==='self'?'Личный разрез':'Разрез смены';
 const config={code:'LC9M:SCOPED',title:'Месячная матрица · '+title+' · '+v.unit+(v.correction?' · архивная корректировка':''),version_no:v.version,state:v.state,base_on:v.base_on,target_on:v.target_on,author_name:null,roster,columns};
 const projection={day:v.day,cells,byPerson:new Map(roster.map((r,i)=>[r.person_id,v.byPerson[i]])),bySkill:new Map(columns.map((c,i)=>[c.skill_id,v.bySkill[i]])),total:v.totals,snapshot:v.closed_on?{closed_on:v.closed_on,unit:v.unit,author_name:null,columns:columns.map(()=>({revision_no:null})),correction:null}:null};
 const book=matrixWorkbook(excelJS(),config,projection,v.day,{nativeHeader:native?{unit:v.unit,enterprise:v.enterprise_name,shift:v.shift_label||title,author:null}:null}),basis=book.addWorksheet('Основание разреза');basis.columns=[{width:32},{width:80}];
 basis.addRows([['Вид выписки',title],['Подразделение',v.unit],['Период',v.month],['Версия',v.version],['Дата состояния',v.day],['Закрыто',v.closed_on],['Строк',roster.length],['Примечание','Только разрешённая проекция; без сведений об оценщиках, инструкторах других смен, других строках и внутренних идентификаторах.']]);
 return book;
}
// Print-ready registered corporate checklist. The source criteria and
// values are the same immutable authorized record displayed in the portal;
// no manufactured signature or re-scoring of an old version.
function sopEvaluationWorkbook(db,a,id){
 const d=sopEvaluationDetail(db,a,'sop_evaluation',id);
 must(d.can_export,404,'Выгрузка оценки СОП недоступна');
 const raw=find(db,'sop_evaluation',id),method=methodOf(db,raw.method_id);
 must(method.source_sha256===BUILTIN_SOP.source_sha256&&d.questions.length===20&&d.questions.every((q,i)=>q.position===BUILTIN_SOP.criteria[i].code&&q.question===BUILTIN_SOP.criteria[i].question&&[0,1].includes(q.value)),422,'Методика не соответствует зарегистрированному приложению 4');
 const X=excelJS(),book=new X.Workbook(),s=book.addWorksheet('Оценка СОП',{pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}});
 s.columns=[{width:7},{width:76},{width:11},{width:50}];
 const line=(i,t,bold=false)=>{s.mergeCells(i,1,i,4);const x=s.getCell(i,1);x.value=t;x.font={name:'Arial',size:i===1?14:10,bold};x.alignment={wrapText:true,vertical:'middle'};s.getRow(i).height=Math.max(i===1?24:18,Math.ceil(String(t).length/115)*13+5)};
 line(1,'Чек-лист оценки СОП',true);
 line(2,'СОП: '+d.sop);line(3,'Оценщик: '+(d.actor||'—')+' · Дата: '+d.date);line(4,'Место: '+d.place+' · '+d.method);
 line(5,'Форма приложения 4 (СБЕ ПИ, 2023). 1 — замечаний нет; 0 — требование не выполнено. Выписка без подписи.');
 s.pageSetup.margins={left:.35,right:.35,top:.4,bottom:.4,header:.2,footer:.2};
 s.addRow(['№ п/п','Проверяемые требования','Оценка','Комментарий']);
 for(const q of d.questions){const row=s.addRow([q.position,q.question,q.value,q.note||'']);const lines=(text,width)=>String(text||'').split('\n').reduce((n,line)=>n+Math.max(1,Math.ceil(line.length/width)),0);row.height=Math.max(18,lines(q.question,69)*13+5,lines(q.note,45)*13+5);}
 s.addRow(['','ИТОГО',d.yes,'из '+d.total+' · замечаний: '+(d.total-d.yes)]);
 s.addRow(['','Результат',d.score,'Доля выполненных требований']);s.getCell(s.rowCount,3).numFmt='0%';
 s.addRow(['','Подпись оценщика','','']);s.getRow(s.rowCount).height=27;
 for(let i=6;i<=s.rowCount;i++){const row=s.getRow(i);row.eachCell({includeEmpty:true},c=>{c.font={name:'Arial',size:10,bold:i===6||i>=27};c.alignment={vertical:'middle',wrapText:true,horizontal:c.col===1||c.col===3?'center':'left'};const b={style:'thin',color:{argb:'FFB4B4B4'}};c.border={top:b,bottom:b,left:b,right:b};if(i===6)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE7E9EC'}}})}
 s.views=[{state:'frozen',ySplit:6}];s.pageSetup.printTitlesRow='6:6';s.pageSetup.printArea='A1:D'+s.rowCount;
 const basis=book.addWorksheet('Основание');basis.columns=[{width:35},{width:95}];basis.addRows([['ID оценки',id],['ID редакции',d.revision_id],['SHA256 редакции',raw.source_sha256],['ID методики',raw.method_id],['SHA256 формы',method.source_sha256],['Статус','Зарегистрированный факт; подпись не сформирована']]);
 return book;
}
export function prepareForm(db,a,f,c=null){
 if(f?.kind==='sop_evaluation'){
  must(exact(f,['kind','id','appendix'])&&f.appendix===null&&isId(f.id),400,'Выберите зарегистрированную оценку СОП');
  const book=sopEvaluationWorkbook(db,a,f.id);a.audit('forms.export.sop_evaluation',f.id);
  return {book,extension:'xlsx',filename:'SOP-evaluation-'+f.id.slice(0,8)+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 }
 if(f?.kind==='matrix_scoped'){
  must(c&&exact(f,['kind','scope_kind','grant_id','id','token'])&&['self','shift'].includes(f.scope_kind)&&isId(f.id)&&(f.scope_kind==='self'?f.grant_id===null:isId(f.grant_id))&&typeof f.token==='string'&&/^[0-9a-f]{64}$/.test(f.token),400,'Выберите разрешённый разрез и его актуальный снимок');
  const view=scopedMatrix(db,c,a,{kind:f.scope_kind,grant_id:f.grant_id,id:f.id});
  must(view.export_token,403,'Выгрузка разреза недоступна');
  must(view.export_token===f.token,409,'Разрез изменился; обновите лист перед выгрузкой');
  must(view.roster.length*view.columns.length<=30000,413,'Матрица слишком велика для одной выгрузки');
  const book=scopedMatrixBook(view,isCleanLc9(db));a.audit('forms.export.matrix_scoped',f.id);
  return {book,extension:'xlsx',filename:'TWI-03-7-SCOPED-'+f.id.slice(0,8)+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 }
 if(f?.kind==='matrix_slice'){
  must(exact(f,['kind','id','person_id','shift_id','token'])&&isId(f.id)&&(f.person_id===null||isId(f.person_id))&&(f.shift_id===null||f.shift_id==='none'||isId(f.shift_id))&&(f.person_id!==null||f.shift_id!==null)&&typeof f.token==='string'&&/^[0-9a-f]{64}$/.test(f.token),400,'Выберите разрез и его актуальный снимок');
  must(canExportForm(db,a,'matrix',f.id),404,'Выгрузка недоступна');
  const view=matrixDetail(db,a,f.id,{person_id:f.person_id,shift_id:f.shift_id});
  must(matrixSliceToken(db,a,view)===f.token,409,'Разрез изменился; обновите лист перед выгрузкой');
  const cfg=matrixFromRecord(one(db,'SELECT * FROM competency_matrix WHERE id=?',[f.id])),selected=new Set(view.roster.map(r=>r.person_id));
  must(view.roster.length*cfg.columns.length<=30000,413,'Матрица слишком велика для одной выгрузки');
  const p=sliceMatrixProjection(cfg,matrixProjection(db,cfg,a.day),selected);
  if(p.snapshot){const s=p.snapshot;p.snapshot={...s,author_name:view.author,correction:s.correction?{...s.correction,changes:s.correction.changes.filter(x=>selected.has(x.person_id))}:null}}
  const title=f.person_id&&f.shift_id?'Индивидуальный разрез смены':f.person_id?'Индивидуальный разрез':'Сменный разрез';
  const nativeHeader=nativeMatrixHeader(db,view),book=matrixWorkbook(excelJS(),{...cfg,columns:nativeHeader?view.columns:cfg.columns,roster:cfg.roster.filter(r=>selected.has(r.person_id)),author_name:view.author,title:cfg.title+' · '+title},p,p.day??a.day,{nativeHeader});
  const basis=book.addWorksheet('Основание разреза');basis.columns=[{width:32},{width:80}];
  basis.addRows([['Вид выписки',title],['Исходный лист',cfg.code],['ID исходного листа',cfg.id],['Версия',cfg.version_no],['Дата состояния',view.day],['Кадровое основание',view.view.membership_basis],['Дата состава смен',view.view.membership_on],['Сотрудник',f.person_id?view.roster.find(r=>r.person_id===f.person_id)?.name:null],['Смена',f.shift_id?view.view.shifts.find(s=>s.id===f.shift_id)?.name:null],['Строк',view.roster.length],['Примечание','Итоги только выбранных строк; исходный лист не изменён.']]);
  a.audit('forms.export.matrix_slice',f.id);
  return {book,extension:'xlsx',filename:'TWI-03-7-SLICE-'+f.id.slice(0,8)+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 }

 if(f?.kind==='production_overview'){
  must(exact(f,['kind','filter','token']),400,'Выберите фильтры свода и его актуальный снимок');
  const d=productionOverviewExport(db,a,f.filter,f.token),book=productionOverviewWorkbook(d);
  a.audit('forms.export.production_overview',d.filter.unit_id??a.personId);
  return {book,extension:'xlsx',filename:'TWI-03-PRODUCTION-OVERVIEW-'+d.filter.from+'-'+d.filter.to+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 }
 if(f?.kind==='rollout_report'){
  must(exact(f,['kind','id','version'])&&isId(f.id)&&Number.isSafeInteger(f.version)&&f.version>0,400,'Выберите версию отчёта о внедрении');
  const d=rolloutExport(db,a,f.id,f.version),book=rolloutWorkbook(excelJS(),d);
  a.audit('forms.export.rollout_report',f.id);
  return {book,extension:'xlsx',filename:'TWI-03-ROLLOUT-'+f.id.slice(0,8)+'-V'+f.version+'.xlsx',mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
 }
 if(f?.kind==='batch'){
  must(exact(f,['kind','items'])&&Array.isArray(f.items)&&f.items.length>=1&&f.items.length<=20&&f.items.every(x=>exact(x,['kind','id'])&&Object.hasOwn(recordTypes,x.kind)&&isId(x.id)),400,'Выберите от 1 до 20 документов');
  must(new Set(f.items.map(x=>x.kind+':'+x.id)).size===f.items.length,400,'Повторяющиеся документы');
  // Validate every selected record before constructing any workbook.
  must(f.items.every(x=>canExportForm(db,a,x.kind,x.id)),404,'Выгрузка недоступна для одной или нескольких записей');
  const parts=f.items.map(({kind,id},i)=>{const r=populated(db,a,kind,id);a.audit('forms.export.'+kind,id);return {...r,filename:String(i+1).padStart(2,'0')+'-TWI-03-'+r.tag+'-'+id+'.'+r.extension}});
  return {parts,extension:'zip',filename:'TWI-03-BATCH.zip',mime:'application/zip'};
 }
 must(exact(f,['kind','appendix','id'])&&typeof f.kind==='string',400,'Неверная форма');
 let result,target,tag;
 if(f.kind==='blank'){
  formsCatalog(db,a);const form=STANDARD_FORMS.find(x=>x.id===f.appendix);
  must(form&&forms.some(x=>x.id===form.id)&&f.id===null,400,'Выберите доступный бланк');result=blank(db,form);target=programResource(db).units[0];tag=String(form.id);
 }else if(['production_plan','production_journal','production_combined'].includes(f.kind)){
  must(f.appendix===null&&isId(f.id),400,'Выберите согласованный план');
  const plan=productionPlanExport(db,a,f.id),isPlan=f.kind!=='production_journal';
  let book=isPlan?productionPlanWorkbook(excelJS(),plan):null;
  if(f.kind!=='production_plan')book=productionJournal(db,a,plan,{book,...(isPlan?{title:'Приложение 6 · План и реализация'}:{})});
  result={book,extension:'xlsx',tag:f.kind==='production_combined'?'6-COMBINED':isPlan?'6':'8'};target=f.id;tag=result.tag+'-PLAN-'+target.slice(0,8);
 }else{
  must(f.appendix===null&&isId(f.id)&&Object.hasOwn(recordTypes,f.kind),400,'Выберите запись');
  result=populated(db,a,f.kind,f.id);target=f.id;tag=result.tag+'-'+target.slice(0,8);
 }
 a.audit(f.kind==='blank'?'forms.blank':'forms.export.'+f.kind,target);
 return {...result,filename:'TWI-03-'+tag+'.'+result.extension,mime:result.extension==='zip'?'application/zip':result.extension==='docx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
}
export async function serializeForm(result){
 try{
  if(result.parts){const entries=[];let total=0;for(const part of result.parts){const bytes=part.bytes||Buffer.from(await part.book.xlsx.writeBuffer());total+=bytes.length;must(total<=30*1024*1024,413,'Комплект документов слишком велик');entries.push({name:part.filename,bytes})}result.bytes=Buffer.from(zipStored(entries));delete result.parts}
  else if(result.book){result.bytes=Buffer.from(await result.book.xlsx.writeBuffer());delete result.book}
 }
 catch(e){if(e instanceof PilotError)throw e;throw new PilotError(422,'Не удалось сформировать документ: '+String(e.message||'ошибка').slice(0,180))}
 must(Buffer.isBuffer(result.bytes)&&result.bytes.length>0&&result.bytes.length<=32*1024*1024,413,'Размер документа превышает допустимый');return result;
}
