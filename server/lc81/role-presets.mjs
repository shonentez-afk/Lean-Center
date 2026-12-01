// Editable initial access profiles. Installing the catalogue never creates
// users, assignments, grants, certificates or production facts.
import {PERMISSIONS,LC9_REFERENCE_PERMISSIONS,LC9_ACCESS_PERMISSIONS} from './access-contract.mjs';
import {rows} from '../../src/core/db.js';
import {SHIFT_SCOPE_ACTIONS} from './lc9-shift-grants.mjs';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {LEADERSHIP_PERMISSION,LEADERSHIP_MANAGE,LEADERSHIP_SPECS} from './lc9-leadership-boundary.mjs';
const unique=(...parts)=>Object.freeze([...new Set(parts.flat())].sort());
const own=['person.read_basic','person.read_card','training.read','training.detail','training.read_sop','training.confirm_participation','assessment.read','assessment.detail','development.read','development.detail','task.read','task.detail','task.start','task.implement_own','calendar.read','calendar.detail','plan.read','assistant.read'];
const teach=unique(own,['training.stage','training.practical','authorization.read','audit.read','audit.detail','self.read','self.detail','self.create','assistant.cloud']);
const org=['org.read','person.read_basic','person.read_directory','person.read_card','operation.read','workplace.read','equipment.read','employment.read','employment.detail','role_assignment.read','profession.read','position.read','shift.read','role.read','category.read','scale.read'];
const documents=['sop.read_effective','sop.read_history','sop.read_steps','sop.read_photo','sop.read_twi','sop.read_linked_frv','frv.read','frv.read_summary'];
const plans=['matrix.read','matrix.detail','skill.read','requirement.read','coverage.read','bank.read','bank.detail','authorization.read','audit.read','audit.detail','self.read','self.detail'];
const reports=['center.read','analytics.read','metrics.read','assistant.read','assistant.cloud'];
const planner=['training.create','training.reschedule','training.cancel','matrix.create','matrix.retire','requirement.create','requirement.close','coverage.save','development.create','development.from_matrix','development.goal.create','development.goal.close','development.close','task.create','task.link','task.verify','task.cancel','calendar.plan','calendar.replan','calendar.cancel','calendar.complete'];
const assess=['training.practical','training.verify','training.qualify','assessment.general'];
const profile=(key,name,scope,description,permissions,aliases=[])=>Object.freeze({key,code:'LC81_TWI_'+key.toUpperCase(),name,scope,description,permissions:unique(permissions),aliases});
export const ROLE_PRESETS=Object.freeze([
 profile('employee','Сотрудник','self','Личные записи, план, задачи и результаты обучения.',own,['worker','employee','работник']),
 profile('trainee','Обучаемый','self','Собственное обучение TWI, оценочные результаты и задачи.',own,['trainee','learner','twi_trainee','ученик']),
 profile('instructor','Инструктор','assigned','Назначенные инструктажи, обучаемые и самооценка TWI.',teach,['instructor','twi_instructor','инструктор twi']),
 profile('internal_trainer','Внутренний тренер','unit_tree','Методическое сопровождение, планы, матрицы и контроль качества TWI.',unique(own,org,documents,plans,reports,planner,assess,['training.stage','sop.approval.twi','sop.create','sop.edit_draft','sop.revise','sop.passport','sop.from_frv','frv.create','frv.edit_draft','frv.finalize','operation.create','operation.update','skill.from_sop','authorization.register','self.create','audit.create','sop.evaluation.read','sop.evaluation.create','training.approve_responsible','bank.save','forms.read','forms.export']),['internal_trainer','internal trainer','вт','внутренний тренер twi']),
 profile('line_manager','Непосредственный руководитель','unit_tree','Производственное обучение, оценка, планы и контроль в своей области.',unique(own,org,documents,plans,reports,planner,assess,['training.approve_responsible','training.admit','forms.read','forms.export','operation.create','operation.update']),['line_manager','нр']),
 profile('shift_head','Начальник смены','shift','Точная смена: сотрудники, рабочие места, обучение, мероприятия и компетенции. Подготовка состава из доступных назначений; первое согласование только по явной связи непосредственного руководителя или действующему замещению. Без второй подписи и общей аналитики предприятия.',SHIFT_SCOPE_ACTIONS,['shift_head','нс']),
 profile('unit_head','Руководитель подразделения','unit_tree','Руководство обучением, ведение сотрудников и рабочих мест, кадровые переводы и запросы доступа в своей области.',unique(own,org,documents,plans,reports,planner,assess,['training.approve_head','training.admit','forms.read','forms.export','person.create','person.update','employment.transfer','task.handoff','workplace.create','workplace.update','lc9.access.request','lc9.org.manage','lc9.workplace.assign']),['unit_head','руководитель цеха']),
 profile('hr','Сотрудник отдела персонала','unit_tree','Кадровое и организационное сопровождение без присвоения квалификации.',unique(own,org,['person.create','person.update','employment.transfer','forms.read','forms.export','center.read','analytics.read']),['hr','отдел персонала','специалист по персоналу']),
 profile('change_agent','Агент перемен','unit_tree','Анализ улучшений и участие в оценочных мероприятиях. Решения комиссии отдельно.',unique(own,['org.read','person.read_basic','operation.read','workplace.read','matrix.read','matrix.detail','skill.read','center.read','analytics.read','metrics.read','sop.evaluation.read','audit.read','audit.detail','task.create','task.link','assistant.cloud']),['change_agent']),
 profile('safety_head','Руководитель ОТ','unit_tree','Доступные материалы по безопасности и решения ОТ по назначенным СОП.',unique(['org.read','operation.read','workplace.read','equipment.read','sop.read_effective','sop.read_steps','sop.read_photo','frv.read','frv.read_summary','center.read','assistant.read','sop.approval.safety']),['safety_head','руководитель сот','руководитель службы охраны труда']),
 profile('chief_engineer','Главный инженер','unit_tree','Технические документы, ФРВ, сводки и решения по назначенным СОП.',unique(['org.read','operation.read','workplace.read','equipment.read','sop.read_effective','sop.read_steps','sop.read_photo','frv.read','frv.read_summary','center.read','analytics.read','assistant.read','sop.approval.engineering']),['chief_engineer']),
 profile('director','Директор предприятия','unit_tree','Сводные показатели, утверждение назначенных СОП и отдельное право ввода в действие.',unique(['org.read','operation.read','center.read','analytics.read','metrics.read','sop.read_effective','sop.read_steps','assistant.read','sop.approval.director','sop.approval.publish','sop.approval.withdraw']),['director','директор']),
 profile('sop_author','Разработчик СОП','self','Общая библиотека и собственные черновики СОП и ФРВ.',unique(['person.read_basic','person.read_card','task.read','task.detail','task.start','task.implement_own','plan.read','assistant.read']),['sop_author','ответственный за разработку соп']),
 profile('observer','Наблюдатель','unit_tree','Разрешённые сводки без дополнительных прав записи; общий базовый доступ сотрудника сохранён.',unique(['org.read','operation.read','center.read','analytics.read','metrics.read','assistant.read']),['observer']),
 profile('instructor_status_registrar','Регистратор внешнего статуса инструктора','unit_tree','Только подтверждение и закрытие внешнего статуса, годовой контроль в явно выданной области. Не выдаёт право обучать, оценки, допуски или подпись СОП.',unique(['org.read','person.read_basic','person.read_directory','operation.read','authorization.read','audit.read','audit.detail','instructor.status.confirm','instructor.status.close'])),
 profile('twi_portal_head','Руководитель портала TWI','unit_tree','Профиль руководителя портала TWI (должность в штатном расписании может быть агентом перемен / развитием производственной системы): сводки и разрешённые записи. Экономическое полномочие выдаётся отдельно; подписных или административных прав нет.',unique(own,org,documents,plans,['center.read','analytics.read','metrics.read','task.create','task.handoff','task.link','task.verify','task.cancel','calendar.plan']),['twi_portal_head']),
 profile('reference_admin','Администратор справочников','unit_tree','Структура, ветки, профессии, должности и смены предприятия; без управления доступом, результатами и подписями.',LC9_REFERENCE_PERMISSIONS),
 profile('access_admin','Администратор доступа и настроек','unit_tree','Отдельная очередь запросов доступа и учётные записи по подтверждённым запросам. Остальные административные функции пока у защищённого администратора.',LC9_ACCESS_PERMISSIONS)
]);
export const LC9_LEADERSHIP_PRESETS=Object.freeze(LEADERSHIP_SPECS.map(x=>profile(x.key,x.name,'unit_tree','Управление подтверждёнными прямыми подчинёнными, планирование замещения и собственные поручения в своей классифицированной ветке. Не выдаёт общих кадровых, подписных или оценочных полномочий.',[LEADERSHIP_PERMISSION,LEADERSHIP_MANAGE],x.aliases||[])));
// Separate native capability; it is not automatically issued at first setup.
export const LC9_EFFECT_PRESET=profile('twi_effect_planner','Экономический эффект TWI — планирование и отчёт','unit_tree','Отдельное полномочие действующего руководителя портала на предприятие: плановые расчёты, техническая проверка, цели, отчёт и чтение подтверждённых фактов. Без регистрации, изменения, подтверждения или аннулирования денежных фактов; без подписей СОП.',[
 'org.read','person.read_basic','person.read_directory','task.read','task.detail','audit.read','audit.detail','assessment.read','assessment.detail','training.read','training.detail','frv.read','frv.read_summary','development.read','development.detail','self.read','self.detail','sop.read_effective','roi.read','roi.detail','analytics.read','roi.create','roi.plan','roi.reschedule','roi.measure','roi.target','roi.target.cancel','roi.target.review','roi.twi_basis'
]);
// Native LC9: separately appointed, time-limited monetary capabilities.
// The source reads are the minimum existing enterprise-wide ROI boundary;
// no general write, signing or account-administration permission is implied.
const financialReads=['org.read','person.read_basic','person.read_directory','task.read','task.detail','audit.read','audit.detail','assessment.read','assessment.detail','training.read','training.detail','frv.read','frv.read_summary','development.read','development.detail','self.read','self.detail','sop.read_effective','roi.read','roi.detail','analytics.read'];
export const LC9_FINANCE_PRESETS=Object.freeze([
 profile('twi_fact_registrar','Денежный факт ROI — регистрация','unit_tree','Явное финансовое назначение на предприятие: внести факт закрытого периода, исправить или аннулировать собственный черновик. Не подтверждает факт.',[...financialReads,'roi.fact.create','roi.fact.save','roi.fact.void']),
 profile('twi_fact_verifier','Денежный факт ROI — независимая проверка','unit_tree','Явное финансовое назначение на предприятие: независимое подтверждение и аннулирование. Не регистрирует и не редактирует суммы.',[...financialReads,'roi.fact.confirm','roi.fact.void'])
]);
export const rolePresetsFor=db=>isCleanLc9(db)?[...ROLE_PRESETS,...LC9_LEADERSHIP_PRESETS,LC9_EFFECT_PRESET,...LC9_FINANCE_PRESETS]:ROLE_PRESETS;
for(const p of [...ROLE_PRESETS,...LC9_LEADERSHIP_PRESETS,LC9_EFFECT_PRESET,...LC9_FINANCE_PRESETS])if(p.permissions.some(x=>!PERMISSIONS.includes(x)))throw Error('Unknown preset permission: '+p.key);
const normalize=v=>String(v??'').normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().replaceAll('-','_');
const matches=(p,r)=>[r.name,r.code].some(v=>[p.code,p.name,...p.aliases].some(k=>normalize(k)===normalize(v)));
export function matchesApprovalRole(key,role){const p=ROLE_PRESETS.find(x=>x.key===key);return !!p&&matches(p,role)}
export function rolePresetStatus(db,protectedRoles=[]){
 const roles=rows(db,'SELECT id,code,name,archived FROM business_role'),policies=rows(db,'SELECT role_id,revision,permissions_json FROM lc81_policy');
 return rolePresetsFor(db).map(p=>{
  const found=roles.filter(r=>matches(p,r));
  const r=found.length===1&&!found[0].archived&&!protectedRoles.includes(found[0].id)?found[0]:null;
  const policy=r&&policies.find(x=>x.role_id===r.id);
  const same=policy&&JSON.stringify([...JSON.parse(policy.permissions_json)].sort())===JSON.stringify(p.permissions);
  return {...p,aliases:undefined,role_id:r?.id??null,status:found.length===0?'missing':!r?'conflict':!policy?'unconfigured':same?'ready':'custom',revision:policy?.revision??0,existing:found.map(x=>({id:x.id,name:x.name,code:x.code,archived:!!x.archived}))};
 });
}
export function installMissingRolePresets(db,protectedRoles,create,audit){
 const created=[];
 for(const p of rolePresetStatus(db,protectedRoles)){
  if(p.status!=='missing')continue;
  const id=create({code:p.code,name:p.name});
  db.run('INSERT INTO lc81_policy VALUES(?,1,?)',[id,JSON.stringify(p.permissions)]);
  audit(id);created.push(id);
 }
 return created;
}
