import {mountSopSheet} from './sop-sheet-ui.js';
import {renderPushDevices,renderCompactPushDevices,leavePushDevice,reconcilePushDevice} from './push-ui.js';
// Protected workspace: reuse accepted navigation, registry controls, corporate
// CSS and unsaved-form guard. Never load SQL.js or a snapshot in the browser.
import {createTrainingUI} from '/training-ui.js';
import {createOrganisationUI} from '/lc9-org-ui.js';
import {createAccessRequestUI} from '/lc9-access-ui.js';
import {createTemplateUI} from '/lc9-template-ui.js';
import {createAdminConsoleUI} from '/lc9-admin-ui.js';
import {createCenterUI} from '/center-ui.js';
import {createAssistantUI} from '/assistant-ui.js';
import {createFinalUI} from '/final-ui.js';
import {createLibraryUI} from '/library-ui.js';
import {createRemarksUI} from '/remarks-ui.js';
import {createPrivateRecovery} from '/private-recovery.js';
import {createApprovalUI} from '/sop-approval-ui.js';
import {navGroups as baselineNavGroups} from '/shared/navigation.js';
// Keep every authorized destination reachable while taking nonessential
// tools out of the everyday TWI flow. The offline baseline is unchanged.
const optionalPages=new Set(['ai','development','metrics','roi']);
const navGroups=[...baselineNavGroups.map(([title,pages])=>[title,pages.filter(p=>!optionalPages.has(p))]),['Дополнительные инструменты',[...optionalPages]]];
import {registryFields} from '/shared/registry-fields.js';
import {protectWorkForm,hasUnsavedForms} from '/shared/form-guard.js';
import {cloudSaveState} from '/shared/cloud-save-state.js';
const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n};
let libraryUI=null,trainingUI=null,centerUI=null,assistantUI=null,finalUI=null;
let user=null,page='person.read_basic',busy=false,sequence=0,saving=false,checking=false,saveFailed=false,networkFailed=false;
let authGeneration=0,statusVersion=0,accessCheck=null,accessRefreshPending=false,provisionManager=false;
// The initial session probe owns run() until it settles. Do not expose a
// login action that would be silently ignored while that probe is busy.
let loginBootstrapDone=false;
let navigationStarted=false,historyReplay=false,navAccount=null,navOpen=new Map(),activeWorkspace='';
const scopedView=(route,a=user)=>a?.lc9_navigation?.scoped_views?.find(x=>x.action===route)||null;
const assignedDashboard=(route,a=user)=>a?.lc9_navigation?.dashboard_assignments?.[scopedView(route,a)?.base||route]??null;
const rawScopedWorkspace=()=>activeWorkspace?(user?.lc9_navigation?.contexts||[]).find(x=>x.grant_id===activeWorkspace)||null:null;
const scopedWorkspace=(route=page)=>{const x=rawScopedWorkspace();return x&&x.actions.includes(route)&&assignedDashboard(route)?.areas.includes(x.grant_id)?x:null};
let noticeCounterFetch=null,noticeCounterAt=0;
const recovery=createPrivateRecovery();
const adminPages=Object.freeze({admin:'Начало работы','admin.enterprise':'Предприятие','admin.users':'Пользователи','admin.roles':'Роли и права','admin.access':'Назначения и доступ','admin.storage':'Хранение и журнал','admin.notifications':'Фоновые уведомления','admin.email':'Электронная почта','admin.remark-routing':'Ответственные за замечания'});
const isAdminPage=key=>Object.hasOwn(adminPages,key);
const directorSopView=()=>!!user?.permissions?.includes('sop.approval.director')&&!['safety','engineering','twi'].some(k=>user.permissions.includes('sop.approval.'+k));
const titleFor=key=>{
 if(scopedView(key))return scopedView(key).label;
 if(user?.lc9){
  if(user.lc9_navigation&&key==='task.read')return 'Задачи';
  if(user.lc9_navigation&&key==='person.read_directory')return 'Сотрудники';
  if(user.lc9_navigation&&key==='org.read'&&user.lc9_navigation.profiles.every(x=>['LC81_TWI_REFERENCE_ADMIN','LC81_TWI_ACCESS_ADMIN'].includes(x.code)))return 'Справочники';
  if(user.lc9_navigation&&key==='roi.read')return 'Экономическая эффективность (ROI)';
  if(user.lc9_navigation?.learner_only&&key==='person.read_basic')return 'Мои компетенции и рабочие места';
  if(user.lc9_navigation&&key==='remarks.read')return 'Замечания по СОП';
  if(key==='sop.approvals'&&directorSopView())return 'Утверждение СОП';
  if(key==='audit.read')return 'Аудит первого уровня';
  if(key==='authorization.read')return 'Полномочия инструкторов';
  if(key==='mentoring.view')return ((scopedWorkspace(key)?.profile||assignedDashboard(key)?.profile)==='LC81_TWI_INTERNAL_TRAINER')?'Мои инструкторы':'Инструкторы подразделений';
  if(['center.read','lc9.leadership.read'].includes(key)){
   const selected=scopedWorkspace(key);if(selected?.start===key)return selected.title;
   const assigned=(user.role_dashboards||[]).find(x=>x.grant_id===assignedDashboard(key)?.grant_id);
   if(assigned)return assigned.title;
   if(user.role_dashboards?.some(x=>!!x.leadership===(key==='lc9.leadership.read')))return key==='lc9.leadership.read'?'Мой контур управления':'Дашборд';
  }
 }
 return adminPages[key]||actions[key]||'Личное рабочее пространство';
};
const landingPage=a=>a.lc9_navigation?(a.lc9_navigation.start??''):a.admin?'admin':a.lc9_admin?.access?'lc9.admin.overview':a.lc9_admin?.reference&&a.workspace_actions?.includes('org.read')?'org.read':a.workspace_actions?.includes('lc9.shift.read')?'lc9.shift.read':a.workspace_actions?.includes('center.read')?'center.read':a.workspace_actions?.includes('lc9.leadership.read')?'lc9.leadership.read':a.permissions.includes('person.read_directory')?'person.read_directory':a.workspace_actions?.includes('sop.constructor')?'sop.constructor':'person.read_basic';
const lc9AdminPages=Object.freeze({'lc9.admin.overview':'Обзор','lc9.admin.accounts':'Учётные записи','lc9.access.manage':'Доступ','lc9.admin.integrations':'Интеграции','lc9.admin.journal':'Журнал'});
const actions={...lc9AdminPages,'lc9.shift.read':'Моя смена','lc9.leadership.read':'Мой контур управления','lc9.access.request':'Мои запросы доступа','remarks.read':'Замечания сотрудников','sop.approvals':'Согласование СОП',...{'person.read_basic':'Сотрудники','sop.read_effective':'Каталог СОП','training.read':'План производственного обучения','task.read':'Мои задачи / мероприятия',"org.read":"Структура предприятия","operation.read":"Операции","sop.read_history":"Редакции и черновики СОП","sop.read_steps":"Шаги действующих СОП","frv.read":"ФРВ","development.read":"Планы развития","audit.read":"Аудиты","roi.read":"Экономический эффект","calendar.read":"Календарь","plan.read":"Мой план","center.read":"Дашборд","analytics.read":"Аналитика","metrics.read":"Дерево показателей"},'person.read_directory':'Сотрудники — справочник','equipment.read':'Оборудование','workplace.read':'Рабочие места','sop.constructor':'Конструктор СОП','sop.read_twi':'Планы инструктажа TWI','sop.read_linked_frv':'ФРВ по СОП','matrix.read':'Матрицы компетенций','authorization.read':'Полномочия инструкторов','self.read':'Самооценки TWI','bank.read':'Банк вопросов','skill.read':'Каталог навыков','requirement.read':'Требования по профессиям','coverage.read':'Покрытие компетенций','assessment.read':'Оценки компетенций','profession.read':'Профессии','position.read':'Должности','shift.read':'Смены','category.read':'Категории навыков','scale.read':'Шкалы оценивания','role.read':'Роли сотрудников','employment.read':'Кадровые назначения','role_assignment.read':'Назначения ролей','forms.read':'Бланки и методики','sop.evaluation.read':'Оценки СОП','journal.view':'Журнал инструктажей','retraining.view':'Переобучение','import.view':'Импорт XLSX','assistant.read':'ИИ-помощник','instruction.view':'Проведение инструктажей TWI','mentoring.view':'Инструкторы и ВТ','audit.history.read':'Исторический RC1'};
const directoryActions={'person.read_directory':'person','org.read':'org_unit','equipment.read':'equipment','workplace.read':'workplace','operation.read':'operation','profession.read':'profession','position.read':'position','shift.read':'work_shift','category.read':'skill_category','scale.read':'rating_scale','role.read':'business_role'};
const actionLabels={...actions,'sop.approval.safety':'СОП: согласование ОТ','sop.approval.engineering':'СОП: техническое согласование','sop.approval.twi':'СОП: методическое согласование ВТ','sop.approval.director':'СОП: утверждение директором','sop.approval.publish':'СОП: ввод в действие','sop.approval.withdraw':'СОП: вывод из действия','task.implement_own':'Выполнение собственных задач','sop.read_photo':'Просмотр фотографий СОП','sop.create':'Создание СОП','sop.edit_draft':'Редактирование черновика СОП','sop.revise':'Создание редакции СОП','sop.passport':'Паспорт СОП','sop.from_frv':'Создание СОП из ФРВ','frv.create':'Создание ФРВ','frv.edit_draft':'Редактирование ФРВ','frv.finalize':'Завершение ФРВ','frv.read_summary':'Результаты фактических замеров ФРВ','training.create':'Назначение обучения','training.approve_responsible':'Подтверждение плана ответственным','training.approve_head':'Подтверждение плана руководителем','training.reschedule':'Изменение срока обучения','training.cancel':'Отмена назначения','training.stage':'Факт инструктажа','training.verify':'Проверка знаний','training.practical':'Практическая оценка','training.qualify':'Подтверждение квалификации','training.admit':'Решение о допуске','training.detail':'Карточка обучения','training.read_sop':'СОП назначенного обучения','matrix.create':'Конструктор матриц','matrix.retire':'Закрытие матриц','matrix.detail':'Детальная матрица','person.read_card':'Карточка сотрудника','authorization.register':'Выдача права обучать','authorization.revoke':'Отзыв права обучать','development.create':'Создание планов развития','development.goal.create':'Постановка целей','development.goal.close':'Завершение целей','development.close':'Закрытие планов','development.from_matrix':'Цели из матрицы','development.detail':'Карточка плана развития','audit.create':'Регистрация аудита L1','audit.void':'Аннулирование аудита','audit.detail':'Результаты аудита','self.create':'Собственная самооценка','self.detail':'Результаты самооценки','task.create':'Создание мероприятий','task.start':'Начало выполнения своего мероприятия','task.link':'Связь с повторным обучением или развитием','task.cancel':'Отмена мероприятия','task.verify':'Независимая проверка эффекта','task.detail':'Карточка мероприятия','bank.save':'Версии банка вопросов','bank.detail':'Вопросы и история версий','mentor.method.install':'Первичная установка утверждённой методики','skill.category.create':'Создание категорий навыков','skill.create':'Создание общих навыков','skill.from_sop':'Создание навыков из действующего СОП','requirement.create':'Требования к профессии','requirement.close':'Закрытие требования','coverage.save':'Планирование покрытия','assessment.general':'Регистрация оценки общего навыка','assessment.detail':'Подробности оценки компетенции','calendar.detail':'Карточка планового события','calendar.plan':'Планирование аудитов и оценок','calendar.cancel':'Отмена плана','calendar.complete':'Завершение своего плана по факту','calendar.replan':'Перепланирование после аннулирования','roi.detail':'Финансовые данные и источники эффекта','roi.create':'Создание карточек эффекта','roi.plan':'Плановые расчёты','roi.reschedule':'Сроки контроля эффекта','roi.cancel':'Отмена карточки эффекта','roi.measure':'Независимая проверка расчёта','roi.fact.create':'Регистрация денежного факта','roi.fact.save':'Уточнение своего черновика','roi.fact.confirm':'Независимое подтверждение денег','roi.fact.void':'Аннулирование денежного факта','roi.target':'Денежные цели','roi.target.cancel':'Отмена цели','roi.target.review':'Разбор отклонения цели','roi.twi_basis':'Сопоставимые основания TWI','profession.create':'Создание профессии','profession.update':'Изменение названия профессии','position.create':'Создание должности','position.update':'Изменение названия должности','shift.create':'Создание смены','shift.update':'Изменение названия смены','scale.create':'Создание новой версии шкалы','employment.detail':'Детали кадрового назначения','employment.transfer':'Кадровое перемещение','forms.read':'Редактируемые бланки TWI 03','forms.export':'Выгрузка разрешённых записей','sop.evaluation.read':'Чтение оценок СОП','sop.evaluation.create':'Регистрация оценки СОП','sop.method.install':'Установка методики оценки СОП','assistant.read':'Локальный и контекстный помощник','assistant.cloud':'Разрешение отправки общих тем во внешний ИИ','audit.history.read':'Архив RC1 всего предприятия','audit.history.import':'Импорт неизменяемой истории RC1'};
Object.assign(actionLabels,{'lc9.leadership.manage':'Подчинённость, замещения и поручения точного руководящего контура','lc9.org.manage':'Подчинённость, режимы и замещения в своей области','lc9.workplace.assign':'Закрепление сотрудников за рабочими местами','task.handoff':'Передача открытого мероприятия другому исполнителю','lc9.reference.admin':'Администрирование структуры и смен','lc9.access.admin':'Рассмотрение запросов доступа','lc9.access.request':'Запрос доступа для сотрудников своей области'});
for(const [action,type] of Object.entries(directoryActions)){
 const prefix=action==='person.read_directory'?'person':action.split('.')[0];
 for(const [op,label] of [['create','Создание'],['update','Изменение'],['archive','Архивирование']])actionLabels[prefix+'.'+op]=label+': '+actions[action];
}
const pageActions={person:['person.read_directory','person.read_basic'],home:['lc9.shift.read','center.read','lc9.leadership.read'],ai:['assistant.read'],my_plan:['plan.read'],calendar:['calendar.read'],actions:['task.read','remarks.read'],sop:['sop.read_effective','sop.read_steps','sop.read_history','sop.approvals'],sop_constructor:['sop.constructor'],frv:['frv.read','sop.read_linked_frv'],twi_plans:['sop.read_twi'],twi:['training.read'],instruction:['instruction.view'],mentoring:['mentoring.view'],journal:['journal.view'],retraining:['retraining.view'],sop_evaluation:['sop.evaluation.read'],skills:['matrix.read','requirement.read','coverage.read'],practical:['assessment.read'],skill:['skill.read'],knowledge_bank:['bank.read'],development:['development.read'],appointments:['authorization.read'],audit:['audit.read','audit.history.read'],self_eval:['self.read'],analytics:['analytics.read'],metrics:['metrics.read'],roi:['roi.read'],org_unit:['org.read'],workplace:['workplace.read'],operation:['operation.read'],equipment:['equipment.read'],profession:['profession.read'],position:['position.read'],work_shift:['shift.read'],skill_category:['category.read'],rating_scale:['scale.read'],business_role:['role.read'],person_assignment:['employment.read'],role_assignment:['role_assignment.read'],forms:['forms.read'],import_xlsx:['import.view'],storage:['admin']};
let leaveApproved=0,hashQueued=false;
const auditPending=()=>$('content').querySelector('[data-lc9-audit-pending="1"]')!==null;
const dirty=()=>auditPending()||hasUnsavedForms($('content'))||libraryUI?.active()===true||[...document.querySelectorAll('dialog[open]')].some(hasUnsavedForms);
const discard=()=>{if(leaveApproved)return true;if(libraryUI?.active()&&!libraryUI.close())return false;if(auditPending())return confirm('Результат регистрации аудита не подтверждён. При уходе будет потерян точный запрос для безопасного повтора. Проверьте исходный план перед новой регистрацией. Покинуть форму?');return !hasUnsavedForms($('content'))||confirm('Есть несохранённые изменения. Продолжить без сохранения?')};
function refreshIndicator(){
 const login=$('login'),loginLocked=!loginBootstrapDone||busy;
 login.setAttribute('aria-busy',String(loginLocked));
 for(const control of login.elements)if(control.disabled!==loginLocked)control.disabled=loginLocked;
 document.documentElement.classList.toggle('lc840-local-offline',!!user&&navigator.onLine===false&&document.visibilityState==='visible'&&recovery.active());
 if(!user)return;
 const value=auditPending()&&!saving?{kind:'error',text:'Результат отправки аудита не подтверждён'}:cloudSaveState({dirty:dirty(),saving,checking,offline:navigator.onLine===false||networkFailed,saveFailed});
 const n=$('save-indicator'),locked=busy||checking||document.documentElement.classList.contains('lc81-access-check');
 n.dataset.kind=value.kind;
 n.textContent=value.kind==='offline'?'Нет связи · изменения не отправлены':value.text;
 if(locked&&value.kind==='saved')n.textContent='Операция выполняется…';
 n.title=locked?'Дождитесь окончания операции или проверки доступа; переходы временно недоступны.':'';
 const nav=$('nav');nav.setAttribute('aria-busy',String(locked));
 for(const b of nav.querySelectorAll('button[data-action],[data-workspace-switch]')){b.disabled=locked;b.title=locked?'Переход после завершения текущей операции':''}
 const pending=$('lc81-nav-wait');if(pending)pending.hidden=!locked;
}
const note=(text,bad=false)=>{statusVersion++;const s=$('status');s.hidden=!text;s.textContent=text;s.className='status'+(bad?' error':'');refreshIndicator()};
async function api(url,data,signal){
 const generation=authGeneration,priorSaveFailed=saveFailed;
 const options={cache:'no-store',credentials:'same-origin',...(signal?{signal}:{})},write=data!==undefined&&!['login','logout','library/open','tasks/options','matrix/suggest','matrix/overview','roi/twi-preview','import/inspect','import/preview','lc9/first-setup/preview','assistant/context','assistant/preview','assistant/cloud','editor/ai','history/preview','analytics/report','training/overview','lc9/shift-matrix-options'].includes(url);
 if(data!==undefined)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-LC81-Request':'1'},body:JSON.stringify(data)});
 if(write){saving=true;saveFailed=false;refreshIndicator()}
 try{
  const r=await fetch('/api/lc81/'+url,options),b=await r.json();
  if(generation!==authGeneration)throw new DOMException('Контекст доступа изменился','AbortError');
  networkFailed=false;if(!r.ok)throw Object.assign(Error(b.error||'Запрос отклонён'),{status:r.status,write,retryAfter:r.headers.get('Retry-After')});
  return b;
 }catch(e){if(generation===authGeneration&&e.name!=='AbortError'){if(!e.status)networkFailed=true;if(write){
   // A missing/unauthorized notice is an expected access denial, not a failed
   // form save. Preserve any pre-existing failure; all other writes/errors
   // retain their original semantics. The HTTP error still reaches the caller.
   saveFailed=url==='notifications/read'&&[403,404].includes(e.status)?priorSaveFailed:true;
  }}throw e}finally{if(generation===authGeneration&&write)saving=false;refreshIndicator()}
}
function button(text,fn,cls=''){const n=el('button',text,cls);n.type='button';n.addEventListener('click',()=>run(fn));return n}
async function run(fn){
 if(busy||user&&document.documentElement.classList.contains('lc81-access-check'))return;
 busy=true;refreshIndicator();
 try{await fn()}catch(e){
  if(e.name!=='AbortError'){
   if(e.status===401)showLogin();
   const retry=e.write&&e.status===429;
   note(retry?'Не сохранено: '+e.message+'. '+(e.retryAfter?'Повторите вручную не ранее чем через '+e.retryAfter+' сек. ':'Повторите вручную после освобождения сервера. ')+'Введённые поля не сбрасываются. Автоматического повтора записи нет.':e.message||'Ошибка',true);
  }
 }finally{busy=false;refreshIndicator();if(accessRefreshPending&&user)void checkAccess(true);queueMicrotask(drainHash)}
}
function closeProtectedViews(){if($('lc82-bell')){$('lc82-bell').textContent='🔔 Уведомления';$('lc82-bell').setAttribute('aria-label','Уведомления');noticeCounterAt=0}for(const d of document.querySelectorAll('dialog.lc81-password-dialog,dialog.lc72-context-dialog,dialog.lc82-notification-dialog')){if(d.open)d.close();else d.remove()}libraryUI?.clear();$('content').replaceChildren();$('issued').hidden=true;$('issued').replaceChildren()}
function showLogin(){recovery.clear();remarksUI?.reset();authGeneration++;sequence++;user=null;navigationStarted=false;historyReplay=false;navAccount=null;activeWorkspace='';navOpen.clear();centerUI?.resetReports();history.replaceState(null,'');accessRefreshPending=false;maskAccess(false);closeProtectedViews();saving=false;checking=false;saveFailed=false;$('shell').classList.remove('lc9-setup-mode');$('shell').classList.add('lc81-logged-out');$('workspace').hidden=true;$('nav').hidden=true;$('nav').replaceChildren();$('menu').hidden=true;$('save-indicator').hidden=true;$('content').replaceChildren();$('issued').hidden=true;$('issued').replaceChildren();$('identity').replaceChildren();$('login-panel').hidden=false;$('login').reset()}
function showUser(a){user=a;maskAccess(false);$('shell').classList.remove('lc81-logged-out');$('shell').classList.toggle('lc9-setup-mode',!!a.first_setup||!!a.password_change_required);$('login-panel').hidden=true;$('workspace').hidden=false;$('nav').hidden=false;$('menu').hidden=false;$('save-indicator').hidden=false;const identityName=el('span',a.display_name+' · '+a.login,'lc81-login-name');identityName.title=a.display_name+' · '+a.login;$('identity').replaceChildren(identityName,...(!a.first_setup&&!a.password_change_required?[button('Изменить пароль',ownPasswordDialog)]:[]),button('Выйти',async()=>{if(!discard()||!$('issued').hidden&&!confirm('Выданный пароль ещё открыт. Завершить сеанс?'))return;let pushError=false;try{if(!user?.first_setup&&!user?.password_change_required)await leavePushDevice(api)}catch{pushError=true}await api('logout',{});showLogin();note(pushError?'Выход выполнен. Проверьте отключение уведомлений в настройках браузера.':'Выход выполнен',pushError)}));if(a.notifications_enabled){const bell=button('🔔 Уведомления',openNotifications,'lc82-bell');bell.id='lc82-bell';bell.setAttribute('aria-label','Уведомления');$('identity').prepend(bell);if(a.lc9_navigation){bell.classList.add('lc82-compact-bell');bell.setAttribute('aria-haspopup','dialog');bell.setAttribute('aria-expanded','false');setNoticeCount(null)}noticeCounterAt=0;void refreshNoticeCounter(true)}refreshIndicator()}
function panel(title,...children){const n=el('section',undefined,'panel');n.append(el('h2',title),...children);return n}
function table(headers,values,{wide=false}={}){
 const wrap=el('div',undefined,'tablewrap lc81-rows'),t=el('table'),h=el('thead'),tr=el('tr');
 wrap.setAttribute('role','region');wrap.setAttribute('aria-label',wide?'Матрица — прокручивается по горизонтали':'Таблица записей');wrap.tabIndex=0;
 for(const v of headers){const th=el('th',v);th.scope='col';tr.append(th)}h.append(tr);t.append(h);
 const b=el('tbody');let interactive=false;
 for(const row of values){const r=el('tr');for(const [i,v] of row.entries()){
  const d=el('td');d.dataset.label=headers[i]??'';
  if(v instanceof Element&&(v.matches('button,a')||v.querySelector('button,a'))){interactive=true;d.classList.add('lc81-action-cell')}
  if(v instanceof Node)d.append(v);
  else{
   const span=el('span',v??'—');
   // Keep ISO calendar dates readable even in narrow mobile registries.
   if(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v))span.classList.add('lc81-date-value');
   d.append(span);
  }
  r.append(d)
 }b.append(r)}
 t.append(b);wrap.append(t);
 if(wide)wrap.classList.add('lc81-wide-table');
 else if(interactive)wrap.classList.add('lc81-action-table');
 else if(headers.length>=4)wrap.classList.add('lc81-readonly-table');
 return wrap
}
function input(name,label,type='text',required=true){const n=el('input');n.name=name;n.type=type;n.required=required;if(type==='password')n.autocomplete='new-password';const l=el('label',label,'field');l.append(n);return l}
function select(name,label,items){const s=el('select');s.name=name;s.required=true;for(const [id,title] of items){const o=el('option',title);o.value=id;s.append(o)}const l=el('label',label,'field');l.append(s);return l}
function check(name,label,checked=false){const l=el('label'),n=el('input');n.type='checkbox';n.name=name;n.checked=checked;l.append(n,el('span',label));return l}
const value=(f,k)=>f.elements.namedItem(k).value;
const emailLabels={approval:'Согласование СОП',familiarization:'Ознакомление',training:'Обучение TWI',sop_review:'Актуализация СОП',audit:'Аудиты и оценки',task:'Мероприятия',credential:'Полномочия инструкторов',admission:'Допуски к работе',information:'Информационные статусы СОП',remarks:'Замечания сотрудников'};
function form(fields,submit,fn){const f=el('form',undefined,'lc81-form');f.append(...fields,el('button',submit,'primary'));f.addEventListener('submit',e=>{e.preventDefault();run(async()=>{if(!f.closest('dialog')&&[...$('content').querySelectorAll('[data-lc-work-form]')].some(x=>x!==f&&x.lcIsDirty?.())&&!confirm('В другой форме есть изменения. Продолжить без их сохранения?'))return;await fn(f)})});return protectWorkForm(f)}
const options=items=>items.map(x=>[x.id,x.name||x.display_name||x.login||x.id]);
// Header count is an independent, read-only request; its failure must not
// change the save indicator or interfere with a domain mutation.
function setNoticeCount(n){
 const b=$('lc82-bell');if(!b)return;
 const count=Number.isSafeInteger(n)&&n>=0?n:null;
 if(b.classList.contains('lc82-compact-bell')){
  const badge=el('span',count===null?'?':count>99?'99+':count||'','lc82-bell-count');badge.hidden=count===0;badge.setAttribute('aria-hidden','true');
  b.replaceChildren(noticeIcon(['M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6','M9 17v1a3 3 0 0 0 6 0v-1']),badge);
 }else b.textContent='🔔 Уведомления'+(count?' · '+(count>99?'99+':count):count===null?' · ?':'');
 b.setAttribute('aria-label',count===null?'Уведомления, счётчик недоступен':'Уведомления, '+count+' непрочитанных');
}
async function refreshNoticeCounter(force=false){
 if(!user?.notifications_enabled||!$('lc82-bell')||document.visibilityState==='hidden'||noticeCounterFetch||!force&&Date.now()-noticeCounterAt<10000)return;
 const generation=authGeneration,account=user.id;
 noticeCounterAt=Date.now();
 const task=(async()=>{try{
  const r=await fetch('/api/lc81/notifications?limit=1',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)});
  const d=await r.json();if(generation===authGeneration&&user?.id===account)setNoticeCount(r.ok?d.unread:null);
 }catch{if(generation===authGeneration&&user?.id===account)setNoticeCount(null)}})();
 noticeCounterFetch=task;
 try{await task}finally{if(noticeCounterFetch===task)noticeCounterFetch=null}
}
// Transferred from 02-combined-preview/inbox/compact.js. Reuse the
// protected feed, opaque snapshots, exact resolve/read and preference
// operations. The older compatibility shell retains its own inbox.
function noticeIcon(paths,circle=false){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.6','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
 for(const d of paths){const p=document.createElementNS(ns,'path');p.setAttribute('d',d);svg.append(p)}
 if(circle){const c=document.createElementNS(ns,'circle');c.setAttribute('cx',12);c.setAttribute('cy',12);c.setAttribute('r',3);svg.append(c)}
 return svg;
}
async function openCompactNotifications(){
 const existing=document.querySelector('dialog.lc82-compact[open]');if(existing)return existing.lcRequestClose?.();
 const trigger=$('lc82-bell'),d=el('dialog',undefined,'lc82-notification-dialog lc82-compact'),head=el('header',undefined,'lc82-compact-head'),tabs=el('div',undefined,'lc82-compact-filters'),list=el('div',undefined,'lc82-compact-list'),settings=el('div',undefined,'lc82-compact-settings');
 d.setAttribute('aria-label','Личные уведомления');d.dataset.view='list';
 list.tabIndex=0;list.setAttribute('aria-label','Список уведомлений');settings.hidden=true;
 tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Фильтр уведомлений');
 let filter='all',snapshot=null,savedScroll=0,mode='list',restoreFocus=true,settingsSave=null,settingsDiscard=null,pendingLeave=null;
 const prompt=el('div',undefined,'lc81-settings-guard');prompt.hidden=true;prompt.setAttribute('role','alert');
 const promptText=el('p','Есть несохранённые настройки уведомлений. Что сделать?');
 function hidePrompt(){pendingLeave=null;prompt.hidden=true;refreshIndicator()}
 function guard(next){if(!hasUnsavedForms(settings)){hidePrompt();return next()}pendingLeave=next;prompt.hidden=false;promptText.textContent='Есть несохранённые настройки уведомлений. Что сделать?';prompt.querySelector('button')?.focus();refreshIndicator()}
 prompt.append(promptText,button('Сохранить',async()=>{const next=pendingLeave,f=settings.querySelector('form');if(!next||!settingsSave||!f?.reportValidity())return;try{await settingsSave(f)}catch(e){promptText.textContent=e.message||'Настройки не сохранены. Исправьте данные и повторите.';refreshIndicator();if(e.status===401)throw e;return}hidePrompt();await next()}),button('Не сохранять',async()=>{const next=pendingLeave;settingsDiscard?.();hidePrompt();if(next)await next()}),button('Остаться',()=>{hidePrompt();settings.querySelector('input,button')?.focus()}));
 const close=button('',()=>guard(()=>d.close()),'lc82-icon-button');close.setAttribute('aria-label','Закрыть уведомления');close.title='Закрыть';close.append(noticeIcon(['m6 6 12 12M18 6 6 18']));
 const heading=el('h2','Уведомления'),total=el('span','…','lc82-compact-total');total.setAttribute('role','status');
 const mark=button('Прочитать все',()=>guard(async()=>{await api('notifications/read-all',{snapshot});await load();tabs.querySelector('[aria-pressed=true]')?.focus()}),'lc82-mark-all');mark.setAttribute('aria-label','Отметить все прочитанными');mark.disabled=true;
 const gear=button('',()=>guard(()=>enterSettings('push')),'lc82-icon-button');gear.setAttribute('aria-label','Настройки уведомлений');gear.title='Настройки уведомлений';gear.append(noticeIcon(['M10 3h4l.6 2.4 2 .9 2.2-1.2 2 3.4-1.7 1.7v2.6l1.7 1.7-2 3.4-2.2-1.1-2 .9L14 21h-4l-.6-2.3-2-.9-2.2 1.1-2-3.4 1.7-1.7v-2.6L3.2 8.5l2-3.4 2.2 1.2 2-.9z'],true));
 const back=button('← Назад',()=>guard(()=>mode==='push'?returnList():enterSettings('push')),'lc82-back');back.hidden=true;back.setAttribute('aria-label','Назад');
 head.append(back,heading,total,mark,gear,close);
 const tabButtons=[['all','Все'],['unread','Непрочитанные']].map(([key,title])=>{const b=button(title,async()=>{filter=key;await load();b.focus()});b.dataset.filter=key;tabs.append(b);return [key,b]});
 const labels={...emailLabels,matrix:'Месячные матрицы компетенций',information:'Информационные события'};
 const actionLabels={sop_approval:'Открыть согласование',familiarization:'Открыть ознакомление',training:'Открыть обучение',sop:'Открыть СОП',authorization:'Открыть полномочия',schedule:'Открыть плановое событие',audit:'Открыть аудит',assessment:'Открыть оценку',task:'Открыть мероприятие',remark:'Открыть замечание',matrix_period:'Открыть месячную матрицу'};
 function settingsCapture(f,save,update=()=>{}){
  settingsSave=save;
  const values=[...f.elements].filter(n=>n.name&&['INPUT','SELECT','TEXTAREA'].includes(n.tagName)).map(n=>({n,value:n.value,checked:n.checked}));
  settingsDiscard=()=>{for(const x of values){x.n.value=x.value;if(x.n.type==='checkbox'||x.n.type==='radio')x.n.checked=x.checked}update();f.lcResetForm?.();refreshIndicator()};
  f.lcResetForm?.();refreshIndicator();
 }
 function displaySettings(on){
  d.dataset.view=on?'settings':'list';heading.textContent=on?'Настройки уведомлений':'Уведомления';
  for(const node of [total,mark,gear,tabs,list])node.hidden=on;
  settings.hidden=back.hidden=!on;
 }
 function returnList(){
  mode='list';settingsSave=settingsDiscard=null;settings.replaceChildren();displaySettings(false);list.scrollTop=savedScroll;gear.focus({preventScroll:true});refreshIndicator();
 }
 async function enterSettings(which){
  if(mode==='list')savedScroll=list.scrollTop;
  mode=which;displaySettings(true);settingsSave=settingsDiscard=null;settings.replaceChildren(el('p','Загрузка настроек…','muted'));settings.scrollTop=0;back.focus({preventScroll:true});
  try{
   if(which==='email'){
    const v=await api('notifications/email');if(!d.isConnected||mode!==which)return;
    const message=el('p','','push-msg');message.setAttribute('role','status');
    const fields=Object.keys(emailLabels).map(k=>{const l=check('mail_'+k,emailLabels[k]+(v.allowed_categories[k]?'':' · выключено предприятием'),!!(v.available&&v.allowed_categories[k]&&v.categories[k]));l.querySelector('input').disabled=!v.available||!v.allowed_categories[k];return l});
    const save=async f=>{try{const saved=await api('notifications/email',{expected_revision:v.rev,categories:Object.fromEntries(Object.keys(emailLabels).map(k=>[k,f.elements.namedItem('mail_'+k).checked]))});v.rev=saved.rev;settingsCapture(f,save);message.textContent='Предпочтения Email сохранены'}catch(e){message.textContent=e.message;throw e}};
    const f=form([el('p',v.available?'Получатель: '+v.address:v.address?'Рабочий адрес: '+v.address+' · доставка пока недоступна':'Рабочий адрес не подтверждён. Обратитесь к администратору.'),el('p','Окно доставки задаётся в общих настройках Web Push и Email. Часовой пояс: '+v.zone+'. Внутренняя лента продолжает работать.'),...fields],'Сохранить предпочтения Email',async f=>{await save(f);hidePrompt()});
    settings.replaceChildren(el('h3','Электронная почта'),f,message);settingsCapture(f,save);return;
   }
   const v=await api('notifications/preferences');if(!d.isConnected||mode!==which)return;
   const message=el('p','','push-msg');message.setAttribute('role','status');
   if(which==='internal'){
    const rkeys=Object.keys(v.reminders),save=async f=>{try{const saved=await api('notifications/preferences',{expected_revision:v.rev,reminders:Object.fromEntries(rkeys.map(k=>[k,f.elements.namedItem('reminder_'+k).checked])),push_types:v.push_types,delivery_window:v.delivery_window});v.rev=saved.rev;settingsCapture(f,save);message.textContent='Настройки сохранены'}catch(e){message.textContent=e.message;throw e}};
    const f=form([el('p','Необязательные внутренние напоминания. Обязательные события и рабочие поручения сохраняются.'),...rkeys.map(k=>check('reminder_'+k,(labels[k]||k)+(v.policy[k]===null?' · выключено предприятием':' · за '+v.policy[k]+' дн.'),v.reminders[k]))],'Сохранить напоминания',async f=>{await save(f);hidePrompt()});
    settings.replaceChildren(el('h3','Дополнительные напоминания внутри портала'),f,message);settingsCapture(f,save);return;
   }
   const thisDevice=el('section'),types=el('section'),other=el('section'),extra=el('section'),pkeys=Object.keys(v.push_types);
   thisDevice.append(el('h3','Это устройство'),el('p','Проверка состояния…','muted'));
   other.append(el('h3','Другие устройства'));
   types.append(el('h3','Что и когда присылать'),el('p','Эти категории Web Push не меняют внутренний список уведомлений.'));
   const options=el('div',undefined,'push-types');options.append(...pkeys.map(k=>check('push_'+k,labels[k]||k,v.push_types[k])));
   const schedule=el('div',undefined,'push-window'),enable=check('window_enabled','Ограничить время доставки',!!v.delivery_window),start=input('window_start','С','time',false),end=input('window_end','До','time',false),hours=el('div',undefined,'push-hours'),days=el('div',undefined,'push-days');
   start.querySelector('input').value=v.delivery_window?.start??'';end.querySelector('input').value=v.delivery_window?.end??'';
   hours.append(start,end);days.append(...['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map((l,i)=>check('day_'+(i+1),l,v.delivery_window?.days.includes(i+1)??false)));
   schedule.append(enable,hours,days,el('p','Окно применяется к Web Push и Email. Часовой пояс предприятия: '+v.zone+'. При окончании раньше начала доставка продолжается после полуночи; дни относятся к началу окна.'));
   const save=async f=>{try{
    const checked=k=>f.elements.namedItem(k).checked;
    const delivery_window=checked('window_enabled')?{days:[1,2,3,4,5,6,7].filter(n=>checked('day_'+n)),start:value(f,'window_start'),end:value(f,'window_end')}:null;
    const saved=await api('notifications/preferences',{expected_revision:v.rev,reminders:v.reminders,push_types:Object.fromEntries(pkeys.map(k=>[k,checked('push_'+k)])),delivery_window});
    v.rev=saved.rev;settingsCapture(f,save,update);message.textContent='Настройки сохранены';
   }catch(e){message.textContent=e.message;throw e}};
   const f=form([options,schedule],'Сохранить настройки',async f=>{await save(f);hidePrompt()});
   const update=()=>{const enabled=f.elements.namedItem('window_enabled').checked;hours.hidden=days.hidden=!enabled;for(const x of [...hours.querySelectorAll('input'),...days.querySelectorAll('input')])x.disabled=!enabled;for(const x of hours.querySelectorAll('input'))x.required=enabled};
   f.elements.namedItem('window_enabled').addEventListener('change',update);update();types.append(f,message);
   extra.append(el('h3','Другие настройки'),button('Внутренние напоминания',()=>guard(()=>enterSettings('internal'))),button('Электронная почта',()=>guard(()=>enterSettings('email'))));
   settings.replaceChildren(thisDevice,types,other,extra);settingsCapture(f,save,update);
   try{await renderCompactPushDevices(thisDevice,other,{api,el,button})}catch(e){if(d.isConnected){thisDevice.append(el('p','Не удалось получить состояние устройств. '+e.message,'push-msg'),button('Повторить',()=>guard(()=>enterSettings('push'))));if(e.status===401)throw e}}
  }catch(e){if(d.isConnected){settingsSave=settingsDiscard=null;settings.replaceChildren(el('p',e.message||'Настройки недоступны','status error'),button('Повторить',()=>enterSettings(which)))}if(e.status===401)throw e}
 }
 function rowIcon(n){
  const k=n.route.type,path=['training','schedule','matrix_period'].includes(k)?'M4 6h16v15H4z M8 3v6 M16 3v6 M4 11h16':k==='audit'?'M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z':['sop','sop_approval','familiarization'].includes(k)?'M6 3h8l4 4v14H6z M14 3v5h5 M9 13h6 M9 17h6':'M5 5h14v14H5z M8 12l3 3 5-6';
  const icon=el('span',undefined,'kind');icon.append(noticeIcon([path]));return icon;
 }
 async function load(cursor=null){
  if(!d.isConnected)return;
  list.replaceChildren(el('p','Загрузка…','empty'));mark.disabled=true;
  for(const [key,b] of tabButtons)b.setAttribute('aria-pressed',String(key===filter));
  try{
   const q=new URLSearchParams({filter,limit:'30',...(cursor?{cursor}:{})}),v=await api('notifications?'+q);if(!d.isConnected)return;
   snapshot=v.snapshot;setNoticeCount(v.unread);total.textContent=String(v.unread);total.setAttribute('aria-label','Непрочитанных: '+v.unread);d.dataset.unread=String(v.unread);mark.disabled=!snapshot||v.unread===0;
   list.replaceChildren();
   for(const n of v.items){
    const row=el('article',undefined,'lc82-compact-row'+(!n.read_at?' fresh':''));row.dataset.noticeId=n.id;
    const summary=el('span',undefined,'notice-summary'),side=el('span',undefined,'notice-side');
    const audit=n.audit_notice;
    if(audit){
     const active=n.pending&&audit.can_conduct,headline=active?'Назначен аудит первого уровня':'Аудит первого уровня';
     row.dataset.auditNoticeState=n.state;row.dataset.noticePending=String(!!n.pending);
     summary.append(el('strong',headline),el('span',n.title,'object'));
     if(audit.sop)summary.append(el('span',audit.sop.code+' · ред. '+audit.sop.version_no,'hint'));
     if(audit.lesson)summary.append(el('span',audit.lesson,'hint'));
     summary.append(el('span',[n.state,'Срок аудита: '+audit.due_label,n.overdue?'Просрочено':'',n.pending?'Требуется действие':''].filter(Boolean).join(' · '),'hint'));
     summary.append(el('span','Событие: '+n.label,'hint'),el('span',audit.action,'hint'));
    }else{
     summary.append(el('strong',n.label),el('span',n.title,'object'));
     const due=n.event_due_on&&!n.pending?'срок события '+n.event_due_on+(n.due_on!==n.event_due_on&&n.due_on?' · текущий '+n.due_on:''):n.due_on?'срок '+n.due_on:'';
     summary.append(el('span',[n.overdue?'Просрочено':'',n.reason,n.state,due].filter(Boolean).join(' · '),'hint'));
    }
    const date=el('span',n.occurred_at.slice(8,10)+'.'+n.occurred_at.slice(5,7));date.title=n.occurred_at.replace('T',' ').slice(0,19)+' UTC';side.append(date,el('span',n.read_at?'›':'',n.read_at?'arrow':'dot'));side.setAttribute('aria-hidden','true');
    const open=button('',async()=>{
     try{const r=await api('notifications/resolve?id='+encodeURIComponent(n.id));if(!await openNoticeRoute(r.route))return;d.close();await api('notifications/read',{id:n.id});void refreshNoticeCounter(true)}
     catch(e){if(d.isConnected){row.querySelector('.lc81-notice-open-error')?.remove();const error=el('p','Не удалось открыть карточку. Уведомление остаётся непрочитанным. '+e.message,'status error lc81-notice-open-error');row.append(error);error.tabIndex=-1;error.focus()}throw e}
    },'lc82-compact-open');
    summary.id='lc82-notice-summary-'+n.id;open.setAttribute('aria-label',audit?.action||actionLabels[n.route.type]||'Открыть поручение');open.setAttribute('aria-describedby',summary.id);open.append(rowIcon(n),summary,side);row.append(open);
    if(audit&&!n.read_at){const read=button('Прочитать',async()=>{await api('notifications/read',{id:n.id});await load()},'lc82-mark-all');row.append(read)}
    list.append(row);
   }
   if(!v.items.length)list.append(el('p',filter==='unread'?'Непрочитанных нет.':'Уведомлений пока нет.','empty'));
   if(cursor)list.append(button('К началу',()=>load()));if(v.next_cursor)list.append(button('Следующая страница',()=>load(v.next_cursor)));list.scrollTop=0;
  }catch(e){if(e.status===401){showLogin();return}if(e.name==='AbortError'||!d.isConnected)return;list.replaceChildren(el('p',e.status===409?'Лента изменилась. Обновите список.':'Не удалось получить уведомления. Проверьте связь.','status error'),button('Повторить',()=>load()));setNoticeCount(null)}
 }
 function place(){
  if(!d.open)return;const b=trigger.getBoundingClientRect(),vw=document.documentElement.clientWidth,width=Math.min(380,vw-20),top=Math.max(8,Math.min(b.bottom+7,innerHeight-155));
  d.style.width=width+'px';d.style.left=Math.max(10,Math.min(vw-width-10,b.right-width))+'px';d.style.top=top+'px';d.style.setProperty('--notice-top',top+'px');
 }
 const outside=e=>{
  if(!d.open||d.contains(e.target)||trigger.contains(e.target))return;
  if(busy||hasUnsavedForms(settings)){e.preventDefault();e.stopImmediatePropagation();if(!busy)void run(()=>guard(()=>{restoreFocus=false;d.close()}));return}
  restoreFocus=false;d.close();
 };
 const keydown=e=>{if(d.open&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();if(!busy)void run(()=>guard(()=>d.close()))}};
 d.lcRequestClose=()=>guard(()=>d.close());
 d.append(head,tabs,prompt,list,settings);document.body.append(d);
 d.addEventListener('cancel',e=>{e.preventDefault();if(!busy)void run(()=>guard(()=>d.close()))});
 d.addEventListener('close',()=>{document.removeEventListener('click',outside,true);document.removeEventListener('keydown',keydown,true);window.removeEventListener('resize',place);window.removeEventListener('scroll',place);d.remove();trigger.setAttribute('aria-expanded','false');refreshIndicator();if(restoreFocus&&trigger.isConnected)trigger.focus({preventScroll:true})},{once:true});
 d.show();trigger.setAttribute('aria-expanded','true');place();document.addEventListener('click',outside,true);document.addEventListener('keydown',keydown,true);window.addEventListener('resize',place);window.addEventListener('scroll',place,{passive:true});
 await load();if(d.open)tabs.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
}
async function openNotifications(){
 if(!user?.notifications_enabled)return;
 if(user.lc9_navigation)return openCompactNotifications();
 const trigger=$('lc82-bell'),d=el('dialog',undefined,'lc82-notification-dialog'),head=el('div',undefined,'lc82-notice-head'),body=el('div',undefined,'lc82-notice-list'),tools=el('div',undefined,'row');
 d.setAttribute('aria-label','Личные уведомления');
 let pendingLeave=null,settingsSave=null,settingsDiscard=null;
 const captureSettings=(f,update=()=>{})=>{const values=[...f.elements].filter(n=>n.name&&['INPUT','SELECT','TEXTAREA'].includes(n.tagName)).map(n=>({n,value:n.value,checked:n.checked}));return ()=>{for(const x of values){x.n.value=x.value;if(x.n.type==='checkbox'||x.n.type==='radio')x.n.checked=x.checked}update();f.lcResetForm?.();refreshIndicator()}};
 const prompt=el('div',undefined,'lc81-settings-guard');prompt.hidden=true;prompt.setAttribute('role','alert');
 const promptText=el('p','Есть несохранённые настройки уведомлений. Что сделать?');
 function hidePrompt(){pendingLeave=null;prompt.hidden=true;refreshIndicator()}
 function guard(next){if(!hasUnsavedForms(body)){hidePrompt();return next()}pendingLeave=next;prompt.hidden=false;promptText.textContent='Есть несохранённые настройки уведомлений. Что сделать?';prompt.querySelector('button')?.focus();refreshIndicator()}
 prompt.append(promptText,button('Сохранить',async()=>{const next=pendingLeave,f=body.querySelector('form');if(!next||!settingsSave||!f?.reportValidity())return;try{await settingsSave(f)}catch(e){promptText.textContent=e.message||'Настройки не сохранены. Исправьте данные и повторите.';refreshIndicator();if(e.status===401)throw e;return}hidePrompt();await next()}),button('Не сохранять',async()=>{const next=pendingLeave;settingsDiscard?.();hidePrompt();if(next)await next()}),button('Остаться',()=>{hidePrompt();body.querySelector('input,select,button')?.focus()}));
 const close=button('Закрыть',()=>guard(()=>d.close())),summary=el('p','Загрузка…','muted');
 head.append(el('h2','Уведомления'),close);
 const tabs=el('div',undefined,'row');let filter='all',snapshot=null,next=null;
 const allRead=button('Отметить все прочитанными',()=>guard(async()=>{await api('notifications/read-all',{snapshot});await load()}));
 const reload=button('Обновить',()=>guard(()=>load()));
 const tabButtons=[['actions','Требуют действия'],['unread','Непрочитанные'],['all','Все']].map(([key,title])=>{
  const b=button(title,()=>guard(async()=>{filter=key;await load()}));tabs.append(b);return [key,b];
 });
 const prefs=button('Настройки уведомлений',()=>guard(async()=>{
  const v=await api('notifications/preferences');if(!d.isConnected)return;
  const labels={approval:'Согласование СОП',familiarization:'Ознакомление',training:'Обучение TWI',sop_review:'Актуализация СОП',audit:'Аудиты и оценки',task:'Мероприятия',credential:'Полномочия инструкторов',admission:'Допуски к работе',matrix:'Месячные матрицы компетенций',information:'Информационные события',remarks:'Замечания сотрудников'};
  const rkeys=Object.keys(v.reminders),pkeys=Object.keys(v.push_types);
  const reminders=el('fieldset');reminders.append(el('legend','Дополнительные напоминания внутри портала'),...rkeys.map(k=>check('reminder_'+k,labels[k]+(v.policy[k]===null?' · выключено предприятием':' · за '+v.policy[k]+' дн.'),v.reminders[k])));
  const push=el('fieldset');push.append(el('legend','Типы Web Push'),el('p','Настройки действуют только после явного подключения личного устройства. Все категории используют общую ленту, а срок берётся из исходной записи.'),...pkeys.map(k=>check('push_'+k,labels[k],v.push_types[k])));
  const window=el('fieldset'),start=input('window_start','Начало','time',false),end=input('window_end','Окончание','time',false);
  start.querySelector('input').required=false;end.querySelector('input').required=false;
  start.querySelector('input').value=v.delivery_window?.start??'';end.querySelector('input').value=v.delivery_window?.end??'';
  window.append(el('legend','Разрешённое окно доставки Web Push и Email'),check('window_enabled','Ограничить доставку временем и днями',!!v.delivery_window),start,end,el('p','Часовой пояс предприятия: '+v.zone+'. Если окончание раньше начала, окно продолжается после полуночи. Дни относятся к началу окна. Реальный график вводится вручную.'),...[ 'Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map((l,i)=>check('day_'+(i+1),l,v.delivery_window?.days.includes(i+1)??false)));
  const save=async f=>{
   const checked=k=>f.elements.namedItem(k).checked;
   const delivery_window=checked('window_enabled')?{days:[1,2,3,4,5,6,7].filter(n=>checked('day_'+n)),start:value(f,'window_start'),end:value(f,'window_end')}:null;
   const saved=await api('notifications/preferences',{expected_revision:v.rev,reminders:Object.fromEntries(rkeys.map(k=>[k,checked('reminder_'+k)])),push_types:Object.fromEntries(pkeys.map(k=>[k,checked('push_'+k)])),delivery_window});
   v.rev=saved.rev;f.lcResetForm?.();settingsDiscard=captureSettings(f,update);summary.textContent='Настройки сохранены';refreshIndicator();
  };
  const f=form([el('p','Обязательные события и рабочие поручения остаются доступны. Можно отключить дополнительные напоминания, не закрывая задания.'),reminders,push,window],'Сохранить настройки',async f=>{await save(f);hidePrompt();await load()});settingsSave=save;
  const enable=f.elements.namedItem('window_enabled'),update=()=>{for(const n of [f.elements.namedItem('window_start'),f.elements.namedItem('window_end'),...[1,2,3,4,5,6,7].map(i=>f.elements.namedItem('day_'+i))])n.disabled=!enable.checked;f.elements.namedItem('window_start').required=enable.checked;f.elements.namedItem('window_end').required=enable.checked};
  enable.addEventListener('change',update);update();f.lcResetForm?.();settingsDiscard=captureSettings(f,update);
  body.replaceChildren(el('h3','Настройки уведомлений'),f);summary.textContent='Настройки пользователя';allRead.disabled=true;
 }));
 const devices=button('Устройства Web Push',()=>guard(async()=>{settingsSave=null;settingsDiscard=null;
  if(!d.isConnected)return;
  body.replaceChildren(el('p','Подготовка устройств…','muted'));
  allRead.disabled=true;summary.textContent='Устройства';
  await renderPushDevices(body,{api,el,button,input,table,run});
 }));
 const email=button('Электронная почта',()=>guard(async()=>{
  const v=await api('notifications/email');if(!d.isConnected)return;
  const fields=Object.keys(emailLabels).map(k=>{
   const l=check('mail_'+k,emailLabels[k]+(v.allowed_categories[k]?'':' · выключено предприятием'),!!(v.available&&v.allowed_categories[k]&&v.categories[k]));
   l.querySelector('input').disabled=!v.available||!v.allowed_categories[k];return l;
  });
  const f=form([el('p',v.available?'Получатель: '+v.address:v.address?'Рабочий адрес: '+v.address+' · доставка пока недоступна':'Рабочий адрес не подтверждён. Обратитесь к администратору.'),el('p','Письма отправляются только по выбранным категориям. Окно доставки задаётся в общих настройках уведомлений; часовой пояс '+v.zone+'. Внутренняя лента продолжает работать.'),...fields],'Сохранить предпочтения Email',async f=>{await settingsSave(f);hidePrompt();await load()});settingsSave=async f=>{const saved=await api('notifications/email',{expected_revision:v.rev,categories:Object.fromEntries(Object.keys(emailLabels).map(k=>[k,f.elements.namedItem('mail_'+k).checked]))});v.rev=saved.rev;f.lcResetForm?.();settingsDiscard=captureSettings(f);summary.textContent='Предпочтения Email сохранены';refreshIndicator()};f.lcResetForm?.();settingsDiscard=captureSettings(f);
  body.replaceChildren(el('h3','Электронная почта'),f);summary.textContent='Настройки пользователя';allRead.disabled=true;
 }));
 tools.append(reload,allRead,prefs,devices,email);d.append(head,summary,tabs,tools,prompt,body);document.body.append(d);
 d.addEventListener('cancel',e=>{e.preventDefault();if(!busy)void run(()=>guard(()=>d.close()))});
 d.addEventListener('close',()=>{d.remove();refreshIndicator();if(trigger?.isConnected)trigger.focus({preventScroll:true})},{once:true});
 d.showModal();
 async function load(cursor=null){
  if(!d.isConnected)return;
  settingsSave=null;settingsDiscard=null;hidePrompt();body.replaceChildren(el('p','Загрузка…','muted'));allRead.disabled=true;
  for(const [key,b] of tabButtons){b.setAttribute('aria-pressed',String(key===filter));b.classList.toggle('primary',key===filter)}
  try{
   const q=new URLSearchParams({filter,limit:'30',...(cursor?{cursor}:{})}),v=await api('notifications?'+q);
   if(!d.isConnected)return;
   snapshot=v.snapshot;next=v.next_cursor;setNoticeCount(v.unread);
   summary.textContent='Непрочитанных: '+v.unread+' · требуют действия: '+v.action_count+' · записей в выборке: '+v.total;
   allRead.disabled=!snapshot||v.unread===0;body.replaceChildren();
   if(!v.items.length)body.append(el('p','Нет доступных уведомлений в этой выборке.','empty'));
   for(const n of v.items){
    const c=el('article',undefined,'lc82-notice-card'),h=el('h3',n.label),row=el('div',undefined,'row');
    c.dataset.noticeId=n.id;c.classList.toggle('lc82-unread',!n.read_at);
    c.append(h,el('p',n.title),el('p',n.reason,'muted'),el('p',(n.overdue?'Просрочено · ':'')+n.state+(n.event_due_on&&!n.pending?' · срок этого события '+n.event_due_on+(n.due_on!==n.event_due_on&&n.due_on?' · текущий '+n.due_on:''):n.due_on?' · срок '+n.due_on:''),'lc83-state'),el('p',n.occurred_at.replace('T',' ').slice(0,19)+' UTC · '+(n.read_at?'Прочитано':'Не прочитано'),'muted'));
    row.append(button(({sop_approval:'Открыть согласование',familiarization:'Открыть ознакомление',training:'Открыть обучение',sop:'Открыть СОП',authorization:'Открыть полномочия',schedule:'Открыть плановое событие',audit:'Открыть аудит',assessment:'Открыть оценку',task:'Открыть мероприятие',remark:'Открыть замечание',matrix_period:'Открыть месячную матрицу'})[n.route.type]||'Открыть поручение',async()=>{
     try{
      const r=await api('notifications/resolve?id='+encodeURIComponent(n.id));
      if(!await openNoticeRoute(r.route))return;
      d.close();
      await api('notifications/read',{id:n.id});void refreshNoticeCounter(true);
     }catch(e){if(d.isConnected){c.querySelector('.lc81-notice-open-error')?.remove();const error=el('p','Не удалось открыть карточку. Уведомление остаётся непрочитанным. '+e.message,'status error lc81-notice-open-error');c.append(error);error.tabIndex=-1;error.focus()}throw e}
    },'primary'));
    if(!n.read_at)row.append(button('Отметить прочитанным',async()=>{await api('notifications/read',{id:n.id});await load()}));
    c.append(row);body.append(c);
   }
   if(cursor)body.append(button('К началу',()=>load()));
   if(next)body.append(button('Следующая страница',()=>load(next)));
  }catch(e){
   if(e.status===401){showLogin();return}
   if(e.name==='AbortError'||!d.isConnected)return;
   body.replaceChildren(el('p',e.status===409?'Лента изменилась. Обновите список.':'Не удалось получить уведомления. Проверьте связь.','status error'),button('Повторить',()=>load()));setNoticeCount(null);
  }
 }
 await load();
}
function requiredPasswordPanel(){
 const old=input('current_password','Временный пароль','password'),next=input('new_password','Новый пароль (12–128 байт)','password'),repeat=input('new_password_confirm','Повторите новый пароль','password');
 old.querySelector('input').autocomplete='current-password';next.querySelector('input').autocomplete='new-password';repeat.querySelector('input').autocomplete='new-password';
 const f=form([old,next,repeat],'Сменить временный пароль',async f=>{
  if(value(f,'new_password')!==value(f,'new_password_confirm'))throw Error('Пароли не совпадают');
  await api('password/change',{current_password:value(f,'current_password'),new_password:value(f,'new_password')});
  f.reset();f.lcResetForm?.();showLogin();note('Временный пароль заменён. Войдите с новым личным паролем.');
 });
 return panel('Обязательная смена временного пароля',el('p','Рабочие данные и действия станут доступны только после установки личного пароля и повторного входа. Прежние сеансы будут завершены.'),f);
}
function ownPasswordDialog(){
 if(!discard())return;
 if(!$('issued').hidden)throw Error('Сначала сохраните и закройте выданный пароль');
 const d=el('dialog',undefined,'lc72-context-dialog lc81-password-dialog'),head=el('div',undefined,'lc72-context-head'),body=el('div',undefined,'lc72-context-body'),trigger=document.activeElement;
 d.setAttribute('aria-label','Изменение пароля');
 const close=button('Отмена',()=>d.close());
 head.append(el('h2','Изменение пароля'),close);
 const old=input('current_password','Текущий пароль','password');old.querySelector('input').autocomplete='current-password';
 const f=form([old,input('new_password','Новый пароль (12–128 байт)','password'),input('new_password_confirm','Повторите новый пароль','password')],'Сменить пароль',async f=>{
  if(value(f,'new_password')!==value(f,'new_password_confirm'))throw Error('Пароли не совпадают');
  await api('password/change',{current_password:value(f,'current_password'),new_password:value(f,'new_password')});
  f.reset();f.lcResetForm?.();d.close();try{await leavePushDevice(api)}catch{}showLogin();note('Пароль изменён. Все прежние сеансы и прежние Push-подписки требуют повторного подключения. Войдите с новым паролем.');
 });
 body.append(el('p','После изменения пароля потребуется повторный вход на всех устройствах.'),f);d.append(head,body);document.body.append(d);
 d.addEventListener('close',()=>{f.reset();d.remove();if(trigger?.isConnected)trigger.focus()},{once:true});d.showModal();
}
function displayIssued(r){
 if(!r.issued_password)return;
 const n=$('issued');n.hidden=false;n.replaceChildren(el('p','Выданный пароль для '+r.login+': '+r.issued_password),button('Пароль записан · скрыть',()=>{n.replaceChildren();n.hidden=true}));
}
const grantLabels={effective:'Действует',revoked:'Отозван',future:'Ещё не действует',expired:'Истёк срок',blocked:'Аккаунт заблокирован',role_ended:'Роль не действует',policy_changed:'Политика изменена · требуется подтверждение',employment_changed:'Кадровое назначение изменилось',scope_changed:'Область недоступна'};
function notificationAdminPanel(v){
 const labels={approval:'Согласование СОП',familiarization:'Ознакомление с СОП',training:'Обучение TWI',sop_review:'Актуализация СОП',audit:'Аудиты и оценки',task:'Мероприятия',credential:'Полномочия инструкторов',admission:'Допуски к работе',matrix:'Месячные матрицы компетенций'},fields=Object.keys(labels).map(k=>{
  const l=select(k,labels[k],[['off','Отключено'],...Array.from({length:['approval','familiarization','training'].includes(k)?31:91},(_,i)=>[String(i),i===0?'В день срока':('За '+i+' дн.')])]);l.querySelector('select').value=v.policy[k]===null?'off':String(v.policy[k]);return l;
 });
 const settings=form(fields,'Сохранить политику напоминаний',async f=>{
  const p={expected_revision:v.policy.rev,...Object.fromEntries(Object.keys(labels).map(k=>[k,value(f,k)==='off'?null:Number(value(f,k))]))};
  await api('admin/notification-policy',p);f.lcResetForm?.();note('Политика напоминаний сохранена');await render();
 });
 settings.lcResetForm?.();
 const state={pending:'В очереди',retry:'Повторная попытка',completed:'Выполнено',cancelled:'Отменено как неактуальное',failed:'Ошибка'};
 const pv=v.push,ps={pending:'В очереди',retry:'Повтор',sending:'Передача',accepted:'Принято сервисом',cancelled:'Отменено',expired:'Истекло',failed:'Ошибка',uncertain:'Результат не подтверждён'};
 const pushBox=panel('Web Push',el('p',pv.enabled?'Доставка разрешена':pv.configured?'Транспорт настроен, доставка выключена':'Транспорт не настроен в окружении размещения'),el('p','Активных устройств текущего размещения: '+pv.active_devices),table(['Состояние доставки','Количество'],Object.keys(ps).map(k=>[ps[k],pv.counts[k]])),el('p','Принятие сервисом не является подтверждением получения или прочтения. При восстановлении копии используйте отдельное окружение без боевых ключей.','muted'));
 if(pv.enabled||pv.configured)pushBox.append(button(pv.enabled?'Отключить Web Push для всех':'Разрешить Web Push',async()=>{
  if(!confirm(pv.enabled?'Отключить внешнюю доставку? Внутренняя лента продолжит работать.':'Разрешить доставку на явно подключённых личных устройствах?'))return;
  await api('admin/push-policy',{expected_revision:pv.rev,enabled:!pv.enabled});await render();
 }));
 return panel('Фоновые уведомления',el('p',v.enabled&&!v.worker_disabled?'Внутренний обработчик разрешён':'Обработчик выключен настройкой размещения'),el('p','Часовой пояс: '+v.zone+(v.clock_configured?' · закреплён':' · не настроен')+' · лимит пакета: '+v.batch_limit),table(['Состояние задания','Количество'],Object.keys(state).map(k=>[state[k],v.counts[k]])),el('p','Готовы к обработке: '+v.ready+' · незавершённых ознакомлений без активного аккаунта: '+v.missing_accounts),el('p','СОП с контрольным сроком: '+v.sop_review.total+' · просрочено: '+v.sop_review.overdue+' · без ответственного: '+v.sop_review.unassigned+' · ответственный без доступного аккаунта: '+v.sop_review.without_account),el('p','Последнее завершение: '+(v.last_finished||'ещё нет')+' · внутренний обработчик.'),el('p','Последний проход текущего процесса: '+(v.last_scan?({running:'выполняется',ok:'завершён',deferred:'отложен из-за занятости хранилища',error:'ошибка'}[v.last_scan.state]||'—')+' · '+(v.last_scan.finished_at||v.last_scan.started_at):'ещё нет (сбрасывается при перезапуске)'),'muted'),button('Обновить состояние',()=>render()),el('h3','Политика напоминаний предприятия'),el('p','Сроки согласований, актуализации СОП, обучения, проверок, мероприятий и допусков берутся из исходных записей. По умолчанию напоминание о матрице — за 7 календарных дней при закреплённом часовом поясе и явном ответственном. Остальные настройки сохраняются. Неподтверждённые сроки не рассчитываются. Пока категория отключена, дополнительных напоминаний нет. Существующие обязательные уведомления продолжают работать.'),settings,pushBox);
}
async function remarkRoutingPanel(){
 const v=await api('admin/remark-routing'),status={active:'Назначен',unassigned:'Не назначен',invalid:'Доступ / кадровое назначение изменилось'};
 const n=panel('Ответственные за замечания',el('p','Назначьте одного ответственного на каждое подразделение. В список попадают только действующие пользователи с правом рассмотрения этого подразделения. Назначение не выдаёт новые права и не меняет маршруты согласования СОП.'),el('p','Без действующего ответственного замечание остаётся в очереди уполномоченных руководителей. Саморазбор не допускается. Переназначение адресует открытые замечания новому ответственному; старые уведомления перестают быть актуальными.','muted'));
 const sub=el('div'),edit=async id=>{
  if(!discard())return;
  const d=await api('admin/remark-routing?unit_id='+encodeURIComponent(id)),choice=select('account_id','Ответственный',[['none','Не назначен'],...d.choices.map(x=>[x.account_id,x.name])]);choice.querySelector('select').value=d.account_id??'none';
  const reason=input('reason','Основание назначения');reason.querySelector('input').maxLength=500;
  const f=form([el('p','Открытых: '+d.pending+' · без адресата: '+d.unrouted),choice,reason],'Сохранить ответственного',async f=>{
   const selected=value(f,'account_id');await api('admin/remark-routing',{unit_id:id,expected_revision:d.rev,account_id:selected==='none'?null:selected,note:value(f,'reason')});f.lcResetForm?.();note('Ответственный зарегистрирован');await render();
  });f.lcResetForm?.();sub.replaceChildren(panel(d.code+' · '+d.name,el('p','Текущее назначение: '+status[d.state]+(d.configured_name?' · '+d.configured_name:'')+(d.note?' · '+d.note:'')),f));
 };
 const search=input('remark_unit_search','Поиск подразделения','text',false),body=el('div');
 const draw=()=>{const q=search.querySelector('input').value.trim().toLocaleLowerCase('ru');body.replaceChildren(table(['Подразделение','Ответственный','Статус','Открытые','Без адресата','Действие'],v.items.filter(r=>(r.name+' '+r.code).toLocaleLowerCase('ru').includes(q)).map(r=>[r.code+' · '+r.name,r.configured_name||'—',status[r.state],r.pending,r.unrouted,button('Назначить',()=>edit(r.unit_id))])))};
 search.querySelector('input').addEventListener('input',draw);draw();n.append(search,body,sub);return n;
}
function emailAdminPanel(v){
 const p=v.policy,states={pending:'В очереди',retry:'Повтор',sending:'Передача',accepted:'Принято SMTP',cancelled:'Отменено',expired:'Истекло',failed:'Ошибка',uncertain:'Результат не подтверждён'};
 const codes={smtp_accepted:'SMTP принял письмо',smtp_temporary:'Временный отказ SMTP',smtp_permanent:'Постоянный отказ SMTP',smtp_connection:'Сбой соединения/TLS до передачи',smtp_unconfirmed:'Ответ после передачи не подтверждён',tls_required:'Требуется TLS',auth_unavailable:'Метод авторизации не поддерживается',access_changed:'Доступ изменился',stale:'Адрес, права или поручение устарели',ttl:'Истёк срок доставки',policy_changed:'Настройки изменились',interrupted:'Обработчик прерван',attempt_limit:'Лимит попыток',window_wait:'Ожидание окна доставки'};
 const profile=select('profile_id','Почтовый сервер / SMTP-профиль',[['off','Не выбран'],...v.profiles.map(q=>[q.id,q.id+' · '+q.host+':'+q.port+' · '+q.security.toUpperCase()+' · '+q.from])]);
 profile.querySelector('select').value=v.profiles.some(q=>q.id===p.profile_id)?p.profile_id:'off';
 const attempts=select('max_attempts','Максимум попыток',[1,2,3,4].map(n=>[String(n),String(n)]));attempts.querySelector('select').value=String(p.max_attempts);
 const settings=form([profile,check('enabled','Разрешить рабочую Email-рассылку',p.enabled),attempts,check('include_title','Включать название документа, операции или мероприятия в текст письма (после разрешения IT)',p.include_title),el('p','Даже в кратком режиме письмо содержит тип события, актуальное действие, срок и ссылку на конкретную карточку. Названия объектов выключены по умолчанию.'),el('h3','Категории писем предприятия'),...Object.keys(emailLabels).map(k=>check('cat_'+k,emailLabels[k],p.categories[k]))],'Сохранить настройки почты',async f=>{
  const enabled=f.elements.namedItem('enabled').checked;if(enabled&&!confirm('Разрешить рассылку только сотрудникам с подтверждёнными адресами и личным согласием?'))return;
  const include_title=f.elements.namedItem('include_title').checked;if(include_title&&!p.include_title&&!confirm('Разрешить названия рабочих объектов в корпоративных письмах? Учитывайте пересылку, уведомления на экране и требования IT.'))return;
  await api('admin/email/policy',{expected_revision:p.rev,enabled,profile_id:value(f,'profile_id')==='off'?null:value(f,'profile_id'),categories:Object.fromEntries(Object.keys(emailLabels).map(k=>[k,f.elements.namedItem('cat_'+k).checked])),max_attempts:Number(value(f,'max_attempts')),include_title});f.lcResetForm?.();note('Настройки электронной почты сохранены');await render();
 });settings.lcResetForm?.();
 const daysText=n=>n===null||n===undefined?'Отключено':n===0?'В день срока':'За '+n+' календ. дн.';
 const reminderKeys=Object.keys(v.recommended_days),timeFields=reminderKeys.map(k=>{
  const l=select('mail_reminder_'+k,emailLabels[k],[['off','Отключено'],...Array.from({length:['approval','familiarization','training'].includes(k)?31:91},(_,i)=>[String(i),daysText(i)])]);
  l.querySelector('select').value=v.reminder_policy[k]===null?'off':String(v.reminder_policy[k]);return l;
 });
 const timingForm=form(timeFields,'Сохранить общие сроки напоминаний',async f=>{
  await api('admin/notification-policy',{expected_revision:v.reminder_policy.rev,...Object.fromEntries(reminderKeys.map(k=>[k,value(f,'mail_reminder_'+k)==='off'?null:Number(value(f,'mail_reminder_'+k))]))});f.lcResetForm?.();note('Общие сроки напоминаний сохранены');await render();
 });timingForm.lcResetForm?.();
 const applyRecommended=button('Заполнить рекомендуемые сроки',()=>{
  for(const k of reminderKeys){const n=timingForm.elements.namedItem('mail_reminder_'+k);n.value=String(v.recommended_days[k]);n.dispatchEvent(new Event('change',{bubbles:true}))}
 });
 const timing=panel('Что и когда отправляется',el('p','Адресные назначения и существенные изменения поступают в очередь после события. Сроковые напоминания используют общую политику предприятия (колокольчик, Web Push и Email). Одно напоминание на действующий срок и получателя; если первое обнаружение произошло после срока, показывается просрочка. Отменённые и уже неактуальные действия не рассылаются. Нужны разрешение категории и личное согласие; прочитанное до отправки уведомление не дублируется письмом.'),
  table(['Категория','Кому','Событие','Текущий срок','Рекомендуемый срок','Куда ведёт ссылка'],v.rules.map(r=>[emailLabels[r.category],r.recipient,r.events,r.days===null?'Только событие':daysText(v.reminder_policy[r.category]),r.days===null?'—':daysText(r.days),r.destination])),
  el('p','Окно доставки задаётся сотрудником по часовому поясу предприятия; оно общее с Web Push. Вне окна письма ожидают, а затем проверяются заново. Предлагаемые сроки не включаются автоматически.'),
  applyRecommended,timingForm);
 const editor=el('div'),contacts=panel('Рабочие адреса сотрудников',el('p','Адрес назначает администратор по проверенному корпоративному справочнику. Смена адреса или кадрового назначения требует нового подтверждения. Сотрудник отдельно выбирает категории писем. Для теста отметьте только разрешённый учебный адрес.'),editor);
 const edit=c=>{
  if(!discard())return;
  const address=input('address','Рабочая электронная почта','email',false);address.querySelector('input').value=c.address||'';
  const f=form([el('p',c.name),address,check('confirmed','Адрес сверён с корпоративным справочником',false),check('test_allowed','Разрешён учебный тест на этот адрес',c.test_allowed)],'Сохранить рабочий адрес',async f=>{
   const addr=value(f,'address').trim();
   await api('admin/email/contact',{person_id:c.person_id,expected_revision:c.rev,address:addr||null,confirmed:f.elements.namedItem('confirmed').checked,test_allowed:!!addr&&f.elements.namedItem('test_allowed').checked});
   f.lcResetForm?.();note('Рабочий адрес сохранён');await render();
  });f.lcResetForm?.();editor.replaceChildren(el('h3','Рабочий адрес'),f);editor.scrollIntoView({block:'nearest'});
 };
 contacts.append(table(['Сотрудник','Рабочий адрес','Состояние','Действия'],v.contacts.map(c=>{
  const buttons=el('div',undefined,'row');
  if(c.employment_active)buttons.append(button('Изменить адрес',()=>edit(c)));
  if(c.confirmed&&c.allowed&&c.account_active&&c.test_allowed&&p.configured&&!v.worker_disabled)buttons.append(button('Отправить тест',async()=>{
   if(!confirm('Поставить тестовое письмо в очередь на подтверждённый учебный адрес '+c.address+'?'))return;
   await api('admin/email/test',{person_id:c.person_id,confirmed:true});note('Тестовое письмо поставлено в очередь, результат смотрите в журнале');await render();
  }));
  return [c.name,c.address||'—',!c.employment_active?'Нет кадрового назначения':!c.confirmed?'Требуется подтверждение':!c.allowed?'Домен не разрешён профилем':!c.account_active?'Нет активной учётной записи':'Подтверждён',buttons];
 })));
 return panel('Электронная почта',el('p',p.enabled?'Рабочая рассылка разрешена':p.configured?'SMTP-профиль выбран; рабочая рассылка выключена':'SMTP-профиль не настроен или требует повторного выбора'),el('p','Почтовый пароль и перечень разрешённых серверов настраиваются в защищённом окружении VPS. Здесь администратор выбирает профиль, включение, категории, попытки и рабочие адреса. Окно доставки общее с Web Push. Изменение политики прекращает старую очередь, историческая рассылка не запускается.'),settings,
  panel('Подключения SMTP',table(['Профиль','Сервер / порт','TLS','Отправитель','Авторизация','Разрешённые домены'],v.profiles.map(q=>[q.id,q.host+':'+q.port,q.security.toUpperCase(),q.from,q.auth,q.recipient_domains.join(', ')])),el('p','Секреты не отображаются в браузере. SMTP 250 означает принятие почтовым сервером, а не прочтение или гарантированную доставку.','muted')),
  timing,contacts,panel('Журнал почтовой доставки',button('Обновить журнал',()=>render()),table(['Состояние','Количество'],Object.keys(states).map(k=>[states[k],v.counts[k]])),el('p','Последние 100 записей. Неопределённый результат не повторяется автоматически.'),table(['Сотрудник','Тип','Создано','Состояние','Попытки','Результат'],v.journal.map(j=>[j.person,j.kind==='test'?'Тест':emailLabels[j.category]||j.category,j.created_at,states[j.state],j.attempts,codes[j.last_code]||'—']))));
}
function adminPanel(d){
 const people=new Map(d.people.map(x=>[x.id,x.display_name])),roles=new Map(d.roles.map(x=>[x.id,x.name])),units=new Map(d.units.map(x=>[x.id,x.name])),accounts=new Map(d.accounts.map(x=>[x.id,x.login]));
 const renew=async(text)=>{note(text);await render()};
 const post=async(route,data,msg)=>{await api('admin/'+route,data);await renew(msg)};
 const grid=el('div');grid.className='lc81-grid';
 const addRef=(title,type,fields,make)=>panel(title,form(fields,'Добавить',f=>post('reference',{type,payload:make(f)},'Запись сохранена')));
 grid.append(
  addRef('Сотрудник','person',[input('employee_code','Табельный номер'),input('display_name','ФИО / имя')],f=>({employee_code:value(f,'employee_code'),display_name:value(f,'display_name')})),
  addRef('Подразделение','org_unit',[input('code','Код'),input('name','Название'),select('parent_id','В составе',options(d.units)),select('kind','Тип',[['Цех','Цех'],['Участок','Участок'],['Служба','Служба'],['Группа','Группа']])],f=>({code:value(f,'code'),name:value(f,'name'),kind:value(f,'kind'),parent_id:value(f,'parent_id')})),
  addRef('Назначение сотрудника','person_assignment',[select('person_id','Сотрудник',options(d.people)),select('unit_id','Подразделение',options(d.units)),input('valid_from','С','date')],f=>({person_id:value(f,'person_id'),unit_id:value(f,'unit_id'),profession_id:null,position_id:null,shift_id:null,shift_code:null,valid_from:value(f,'valid_from'),valid_to:null})),
  addRef('Создать роль сотрудников','business_role',[input('code','Код'),input('name','Название')],f=>({code:value(f,'code'),name:value(f,'name')})),
  addRef('Назначение роли','role_assignment',[select('person_id','Сотрудник',options(d.people)),select('role_id','Роль',options(d.roles.filter(r=>r.id!==d.protectedRoles[0]))),input('valid_from','С','date')],f=>({person_id:value(f,'person_id'),role_id:value(f,'role_id'),valid_from:value(f,'valid_from'),valid_to:null}))
 );
 const employed=id=>d.employment.filter(x=>x.person_id===id&&x.valid_from<=d.clock.day&&(!x.valid_to||x.valid_to>=d.clock.day)).length===1;
 const eligible=d.people.filter(p=>employed(p.id)&&!d.accounts.some(a=>a.person_id===p.id));
 const picker=select('person_id','Сотрудник',[['new','Создать нового сотрудника'],...options(eligible)]);
 const personFields=el('div',undefined,'lc81-form'),unit=select('unit_id','Подразделение',options(d.units));
 unit.querySelector('select').value=d.site;
 personFields.append(input('employee_code','Табельный номер'),input('display_name','ФИО сотрудника'),unit);
 const presetList=d.rolePresets||[],readyPresets=presetList.filter(p=>p.role_id&&p.scope!=='shift'&&['ready','custom'].includes(p.status));
 const mode=select('access_mode','Доступ при создании',[['employee','Базовый доступ — общая библиотека и свои СОП/ФРВ'],['manager','Управляющий центром TWI — всё предприятие'],...readyPresets.map(p=>[p.role_id,p.name])]);
 const accessUnit=select('access_unit','Область рабочей роли',[['','— Выберите подразделение —'],...options(d.units)]);
 const ownAlso=check('own_also','Дополнительно собственные записи',true);
 const accessDetails=el('div',undefined,'lc81-form');accessDetails.append(accessUnit,ownAlso);
 mode.querySelector('select').value=provisionManager?'manager':'employee';
 const passwordFields=el('div',undefined,'lc81-form'),generateField=check('generate','Сгенерировать надёжный пароль',true);
 passwordFields.append(input('password','Пароль (12–128 байт)','password',false),input('password_confirm','Повторите пароль','password',false));
 const explanation=el('p','','muted');
 const userForm=form([picker,personFields,input('login','Рабочая почта или логин'),mode,explanation,accessDetails,generateField,passwordFields,check('confirmed','Подтверждаю создание пользователя и выбранный доступ')],'Создать пользователя',async f=>{
  if(!f.elements.confirmed.checked)throw Error('Подтвердите создание пользователя и выбранный доступ');
  const generate=f.elements.generate.checked,password=value(f,'password');
  if(!generate&&password!==value(f,'password_confirm'))throw Error('Пароли не совпадают');
  if(!$('issued').hidden)throw Error('Сначала сохраните и закройте ранее выданный пароль');
  const id=value(f,'person_id'),manager=value(f,'access_mode')==='manager',preset=readyPresets.find(p=>p.role_id===value(f,'access_mode'));
  const scopes=preset?[preset.scope==='unit_tree'?{kind:'unit_tree',unit_id:value(f,'access_unit')}:{kind:preset.scope},...(preset.scope==='assigned'&&f.elements.own_also.checked?[{kind:'self'}]:[])]:null;
  const r=await api('admin/provision',{person_id:id==='new'?null:id,new_person:id==='new'?{employee_code:value(f,'employee_code'),display_name:value(f,'display_name'),unit_id:value(f,'unit_id')}:null,login:value(f,'login'),password:generate?null:password,generate,manager,...(preset?{access:{role_id:preset.role_id,scopes}}:{})});
  f.reset();f.lcResetForm?.();provisionManager=false;displayIssued(r);
  await renew(manager?'Управляющий создан. Доступ ко всему предприятию подтверждён.':preset?'Пользователь создан. Назначен профиль '+preset.name+'.':'Пользователь создан. Базовый доступ к СОП и ФРВ уже действует.');
 });
 const syncUserForm=()=>{
  const show=userForm.elements.person_id.value==='new',manual=!userForm.elements.generate.checked;
  personFields.hidden=!show;for(const n of personFields.querySelectorAll('input,select'))n.disabled=!show;
  passwordFields.hidden=!manual;for(const n of passwordFields.querySelectorAll('input')){n.disabled=!manual;n.required=manual}
  const preset=readyPresets.find(p=>p.role_id===userForm.elements.access_mode.value);
  accessDetails.hidden=!preset;accessUnit.hidden=preset?.scope!=='unit_tree';userForm.elements.access_unit.disabled=preset?.scope!=='unit_tree';ownAlso.hidden=preset?.scope!=='assigned';userForm.elements.own_also.disabled=preset?.scope!=='assigned';
  if(preset&&['reference_admin','access_admin'].includes(preset.key))userForm.elements.access_unit.value=d.site;
  if(preset?.scope==='unit_tree'&&!userForm.elements.access_unit.value){
   const id=userForm.elements.person_id.value,emp=d.employment.find(x=>x.person_id===id&&x.valid_from<=d.clock.day&&(!x.valid_to||x.valid_to>=d.clock.day));
   userForm.elements.access_unit.value=id==='new'?userForm.elements.unit_id.value:emp?.unit_id||'';
  }
  if(preset){explanation.textContent=preset.description+' · '+(preset.scope==='self'?'Свои записи':preset.scope==='assigned'?'Назначенные записи':'Выбранное подразделение и его дочерние')+(preset.status==='custom'?' · Права этой роли изменены администратором.':'');return}
  explanation.textContent=userForm.elements.access_mode.value==='manager'?'Будут связаны сотрудник, учётная запись, роль управляющего и действующий доступ ко всему предприятию. Административные права не выдаются.':'Сотрудник сможет работать со своими черновиками и общей библиотекой. Дополнительные рабочие права можно назначить позже.';
 };
 for(const key of ['person_id','access_mode','generate','unit_id'])userForm.elements[key].addEventListener('change',()=>{if(key!=='generate')userForm.elements.access_unit.value='';syncUserForm()});syncUserForm();userForm.lcResetForm?.();
 const accountEditor=el('div'),accountTable=table(['Логин','Сотрудник','Состояние','Действующий доступ','Действия'],d.accounts.map(a=>{
  const controls=el('div',undefined,'row');
  if(a.admin)controls.append(el('span','Защищённый администратор. Пароль меняется в личном меню.'));
  else{
   controls.append(button(a.state==='active'?'Заблокировать':'Разблокировать',async()=>{
    if(!discard()||!confirm(a.state==='active'?'Заблокировать вход и завершить все сеансы пользователя?':'Разрешить вход? Доступны только действующие ранее подтверждённые полномочия.'))return;
    await post('state',{id:a.id,state:a.state==='active'?'blocked':'active',expected_revision:a.credential_revision},'Состояние изменено; старые сеансы не возобновляются');
   }),button('Сбросить пароль',()=>{
    if(!discard())return;if(!$('issued').hidden)throw Error('Сначала сохраните и закройте выданный пароль');
    const f=form([input('password','Новый пароль','password',false),input('password_confirm','Повторите пароль','password',false),check('generate','Сгенерировать пароль на сервере')],'Подтвердить сброс',async f=>{
     const generate=f.elements.generate.checked,password=value(f,'password');
     if(!generate&&password!==value(f,'password_confirm'))throw Error('Пароли не совпадают');
     if(!$('issued').hidden)throw Error('Сначала сохраните и закройте выданный пароль');
     if(!confirm('Сбросить пароль? Все сеансы этого аккаунта завершатся; блокировка и роли не меняются.'))return;
     const r=await api('admin/password-reset',{id:a.id,expected_revision:a.credential_revision,password:generate?null:password,generate});
     f.reset();f.lcResetForm?.();displayIssued(r);await renew('Пароль сброшен; старые сеансы завершены');
    });
    accountEditor.replaceChildren(panel('Сброс пароля · '+a.login,f));accountEditor.scrollIntoView({block:'nearest'});
   }),button('Изменить логин',()=>{
    if(!discard())return;
    const login=input('login','Новый логин или рабочая почта');login.querySelector('input').value=a.login;
    accountEditor.replaceChildren(panel('Изменение логина · '+a.login,form([login],'Сохранить новый логин',async f=>{
     if(!confirm('Изменить логин и завершить все текущие сеансы?'))return;
     await post('login-change',{id:a.id,expected_revision:a.credential_revision,login:value(f,'login')},'Логин изменён; требуется повторный вход');
    })));accountEditor.scrollIntoView({block:'nearest'});
   }));
  }
  const effective=d.grants.filter(g=>g.account_id===a.id&&g.status==='effective').map(g=>roles.get(g.role_id));
  const access=a.admin?'Системный администратор':a.state==='blocked'||!a.employment_active?'Нет доступа':effective.length?[...new Set(effective)].join(', '):'Базовый доступ сотрудника';
  return [a.login,a.display_name,a.state==='blocked'?'Заблокирован':!a.employment_active?'Нет действующего кадрового назначения':'Активен',access,controls];
 }));
 const policyForms=d.roles.map(r=>{
  const p=d.policies.find(x=>x.role_id===r.id),preset=presetList.find(x=>x.role_id===r.id);
  if(d.lc9_managed_roles?.includes(r.id)){const detail=el('details',undefined,'lc81-policy');detail.append(el('summary',r.name),el('p','Версионная копия: редактируйте права и меню в конструкторе шаблонов.'));return detail}
  if(d.protectedRoles.includes(r.id)){
   const detail=el('details');detail.className='lc81-policy';detail.append(el('summary',r.name),el('p','Защищённая системная политика.'));
   if(r.id===d.protectedRoles[1]&&p){detail.append(el('p','Разрешений: '+p.permissions.length+' из '+d.actions.length+' · версия '+p.revision));if(d.actions.some(a=>!p.permissions.includes(a)))detail.append(button('Принять новые возможности управляющего',async()=>{if(!confirm('Обновить рабочие полномочия управляющего? Прежние назначения доступа нужно будет подтвердить заново.'))return;await post('manager-policy',{revision:p.revision},'Права обновлены; подтвердите назначения заново.')}))}
   return detail;
  }
  const checks=el('div',undefined,'lc81-policy-groups'),groups=new Map();
  const areas=[['Сотрудники и структура',['person','org','profession','position','shift','employment','role','role_assignment','equipment','workplace','operation']],['СОП, ФРВ и методики',['sop','frv','forms']],['Обучение TWI',['training','authorization','mentor','bank']],['Компетенции и развитие',['matrix','skill','requirement','coverage','assessment','category','scale','development']],['Аудит и задачи',['audit','self','task']],['Планирование и аналитика',['calendar','plan','center','analytics','metrics','roi','assistant']]];
  for(const a of d.actions){const name=areas.find(([,prefixes])=>prefixes.includes(a.split('.')[0]))?.[0]||'Прочее';if(!groups.has(name))groups.set(name,[]);groups.get(name).push(a)}
  for(const [name,items] of groups){
   const details=el('details',undefined,'lc81-policy'),body=el('div',undefined,'lc81-checks');
   details.append(el('summary',name+' · '+items.filter(a=>p?.permissions.includes(a)).length+' / '+items.length));
   for(const a of items)body.append(check(a,actionLabels[a]||a,p?.permissions.includes(a)));
   details.append(body);checks.append(details);
  }
  const detail=el('details');detail.className='lc81-policy';detail.append(el('summary',r.name+' · '+(p?.permissions.length||0)+' разрешений'),...(preset?[el('p',preset.description,'muted'),button('Выбрать рекомендуемые права',()=>{if(!confirm('Заполнить форму рекомендованными правами? Сохранение прав потребует повторного подтверждения доступа.'))return;for(const input of checks.querySelectorAll('input[type=checkbox]')){input.checked=preset.permissions.includes(input.name);input.dispatchEvent(new Event('change',{bubbles:true}))}})]:[]),form([checks],'Сохранить права',f=>post('policy',{role_id:r.id,revision:p?.revision||0,permissions:d.actions.filter(a=>f.elements.namedItem(a).checked)},'Права сохранены; прежние гранты требуют подтверждения')));return detail;
 });
 const usableAccounts=d.accounts.filter(a=>!a.admin&&a.state==='active'&&a.employment_active);
 const roleOptions=d.roles.filter(r=>r.id!==d.protectedRoles[0]&&!presetList.some(p=>p.scope==='shift'&&p.role_id===r.id)&&d.policies.some(p=>p.role_id===r.id));
 const grantForm=form([
  select('account_id','Пользователь',[['','— Выберите пользователя —'],...usableAccounts.map(a=>[a.id,a.display_name+' · '+a.login])]),
  select('role_id','Рабочая роль',[['','— Выберите роль —'],...options(roleOptions)]),
  select('scope','Где действует доступ',[['self','Только собственные записи'],['assigned','Назначенное обучение'],['unit_tree','Подразделение и его дочерние подразделения']]),
  select('unit_id','Подразделение',[['','— Выберите подразделение —'],...options(d.units)]),input('valid_to','До (необязательно)','date',false),check('confirmed','Подтверждаю выбранную роль и область доступа')
 ],'Назначить доступ',async f=>{
  if(!f.elements.confirmed.checked)throw Error('Подтвердите роль и область доступа');
  await post('access',{account_id:value(f,'account_id'),role_id:value(f,'role_id'),scope:value(f,'scope')==='unit_tree'?{kind:'unit_tree',unit_id:value(f,'unit_id')}:{kind:value(f,'scope')},valid_to:value(f,'valid_to')||null},'Роль и доступ назначены');
 });
 const roleField=grantForm.elements.role_id,scopeField=grantForm.elements.scope,unitField=grantForm.elements.unit_id;let wasManager=false;
 const updateScope=()=>{
  const manager=roleField.value===d.protectedRoles[1];
  scopeField.disabled=manager;if(manager){scopeField.value='unit_tree';unitField.value=d.site}else if(wasManager){scopeField.value='self';unitField.value=''}
  wasManager=manager;unitField.disabled=manager||scopeField.value!=='unit_tree';
 };
 roleField.addEventListener('change',()=>{
  const preset=readyPresets.find(p=>p.role_id===roleField.value);
  if(preset){scopeField.value=preset.scope;unitField.value='';if(preset.scope==='unit_tree'){const a=usableAccounts.find(x=>x.id===grantForm.elements.account_id.value),emp=d.employment.find(x=>x.person_id===a?.person_id&&x.valid_from<=d.clock.day&&(!x.valid_to||x.valid_to>=d.clock.day));unitField.value=['reference_admin','access_admin'].includes(preset.key)?d.site:emp?.unit_id||''}wasManager=false}
  updateScope();
 });scopeField.addEventListener('change',updateScope);updateScope();grantForm.lcResetForm?.();
 const bindingEditor=el('div');
 const grantButtons=g=>{
  if(g.state!=='active')return '—';
  const actions=el('div',undefined,'row');actions.append(button('Отозвать',async()=>{if(discard()&&confirm('Немедленно отозвать этот доступ?'))await post('revoke',{id:g.id},'Доступ отозван')}));
  if(g.can_confirm_independent)actions.append(button('Независимая привязка',()=>{
   if(!discard())return;
   const why=input('reason','Основание независимого полномочия');why.querySelector('input').maxLength=500;
   const f=form([why,check('confirmed','Подтверждаю сохранение именно этой области и срока при кадровом переводе')],'Подтвердить привязку',async f=>{
    if(!f.elements.confirmed.checked)throw Error('Подтвердите основание и область');
    await post('lc9-grant-binding',{grant_id:g.id,expected_policy_revision:g.policy_revision,expected_employment_id:g.employment_id,reason:value(f,'reason'),confirmed:true},'Независимое полномочие подтверждено');
   });
   f.append(button('Отмена',()=>{if(discard())bindingEditor.replaceChildren()}));
   bindingEditor.replaceChildren(panel('Независимое полномочие',el('p',accounts.get(g.account_id)+' · '+roles.get(g.role_id)+' · '+units.get(g.scope.unit_id)+' · до '+g.valid_to),el('p','Только действующие срочные права чтения справочников; область, срок и набор действий не расширяются. При завершении роли, отзыве или изменении политики доступ прекращается.','muted'),f));refreshIndicator();
  }));
  return actions;
 };
 const grants=table(['Пользователь','Роль','Область','Период','Версия прав','Привязка','Состояние доступа','Действие'],d.grants.map(g=>[accounts.get(g.account_id),roles.get(g.role_id),g.scope.kind==='shift'?(units.get(g.scope.unit_id)||'')+' · Смена (точная область)':g.scope.kind==='unit_tree'?units.get(g.scope.unit_id):g.scope.kind==='self'?'Своё':'Назначенное обучение',g.valid_from+' — '+(g.valid_to||'без срока'),g.policy_revision,g.binding==='independent'?'Независимая · '+g.binding_reason:'Кадровое назначение',grantLabels[g.status]||'Проверить',grantButtons(g)]));
 const history=el('div'),endForm=(type,x)=>{
  if(!discard())return;
  const dateField=input('valid_to',type==='role'?'Последний день действия роли':'Последний рабочий день','date');dateField.querySelector('input').min=x.valid_from>d.clock.day?x.valid_from:d.clock.day;dateField.querySelector('input').value=dateField.querySelector('input').min;
  const flag=type==='role'?'revoke_now':'block_now';
  history.replaceChildren(panel((type==='role'?'Завершить роль · ':'Завершить кадровое назначение · ')+(people.get(x.person_id)||''),el('p','Дата включается в период действия. История сохраняется; закрытую запись нельзя переписать.'),form([dateField,input('reason','Основание'),check(flag,type==='role'?'Отозвать связанные доступы немедленно':'Немедленно заблокировать аккаунт и отозвать доступы',true)],'Подтвердить завершение',async f=>{
   if(!confirm('Завершить назначение без удаления истории?'))return;
   await post(type==='role'?'role-end':'employment-end',{id:x.id,expected_revision:x.rev,valid_to:value(f,'valid_to'),reason:value(f,'reason'),[flag]:f.elements[flag].checked},'Назначение завершено');
  })));history.scrollIntoView({block:'nearest'});
 };
 const periodText=x=>x.valid_from+' — '+(x.valid_to||'без срока');
 const peopleHistory=panel('Кадровая история и роли',el('p','Перевод выполняется в кадровом реестре. Здесь — окончание действующей роли и последнего кадрового назначения. Сначала урегулируйте открытое обучение, задачи, планы и роли.'),table(['Сотрудник','Роль','Период','Действие'],d.assignments.map(x=>[people.get(x.person_id),roles.get(x.role_id),periodText(x),x.valid_to===null&&x.role_id!==d.protectedRoles[0]?button('Завершить роль',()=>endForm('role',x)):'—'])),table(['Сотрудник','Подразделение','Период','Действие'],d.employment.map(x=>[people.get(x.person_id),units.get(x.unit_id),periodText(x),x.valid_to===null&&x.valid_from<=d.clock.day?button('Завершить назначение',()=>endForm('employment',x)):'—'])),history);
 const clock=panel('Календарь предприятия',el('p','Текущий часовой пояс: '+d.clock.zone+' · рабочая дата '+d.clock.day+' · смещение '+d.clock.offset_minutes+' мин.'),el('p',d.clock.configured?'Часовой пояс закреплён в хранилище. Старые события не пересчитываются.':'Пока используется UTC. Укажите фактический IANA часовой пояс предприятия; он будет зафиксирован один раз. Не определяется по компьютеру пользователя.'));
 if(!d.clock.configured)clock.append(form([input('zone','IANA часовой пояс (например Asia/Novokuznetsk)'),check('confirmed','Подтверждаю календарь предприятия; текущие сеансы сотрудников завершатся')],'Закрепить часовой пояс',async f=>{
  if(!f.elements.confirmed.checked)throw Error('Подтвердите часовой пояс');
  await post('clock',{zone:value(f,'zone').trim(),confirmed:true},'Календарь предприятия закреплён');
 }));
 for(const field of grid.querySelectorAll('input[type=date][name=valid_from]'))field.value=d.clock.day;
 for(const f of grid.querySelectorAll('form'))f.lcResetForm?.();
 const openPage=act=>async()=>{if(!discard())return;page=act;await render()};
 const activeManager=d.grants.some(g=>g.role_id===d.protectedRoles[1]&&g.status==='effective'),root=d.units.find(u=>u.id===d.site);
 const goManager=async()=>{if(!discard())return;provisionManager=true;page='admin.users';await render()};
 const statusCard=(title,description,done,links)=>{
  const card=el('section',undefined,'lc81-start-card');card.append(el('span',done?'Готово':'Настроить',done?'lc81-start-ready':'lc81-start-next'),el('h3',title),el('p',description,'muted'));
  const row=el('div',undefined,'row');row.append(...links);card.append(row);return card;
 };
 const cards=el('div',undefined,'lc81-start-grid');
 cards.append(
  statusCard('1. Предприятие и календарь',(root?.name||'Предприятие')+' · '+d.units.length+' подразделений (включая предприятие). Часовой пояс: '+d.clock.zone,d.clock.configured&&(root?.code!=='LC81-QA'||root?.name!=='Учебное предприятие'),[button('Настроить предприятие',openPage('admin.enterprise'))]),
  statusCard('2. Сотрудники','В справочнике: '+d.people.length+'. Добавьте сотрудников вручную или импортируйте XLSX.',d.people.length>0,[button('Справочник сотрудников',openPage('person.read_directory')),button('Импорт сотрудников',openPage('import.view'))]),
  statusCard('3. Рабочие пользователи','Учётных записей сотрудников: '+d.accounts.filter(a=>!a.admin).length+'. '+(activeManager?'Доступ управляющего действует.':'Назначьте управляющего, чтобы открыть рабочие разделы центра.'),activeManager,[button('Создать управляющего',goManager,'primary'),button('Пользователи',openPage('admin.users')),button('Роли и права',openPage('admin.roles')),button('Назначить доступ',openPage('admin.access'))]),
  statusCard('4. Начать работу','Операций: '+d.setup.operations+' · СОП: '+d.setup.sop+' · ФРВ: '+d.setup.frv+'. Можно начать без заполнения всех справочников.',d.setup.operations>0||d.setup.sop>0||d.setup.frv>0,[button('Конструктор СОП',openPage('sop.constructor'),'primary'),button('ФРВ',openPage('frv.read')),button('Операции',openPage('operation.read'))])
 );
 const guide=panel('Настройка центра',el('p',activeManager?'Доступ управляющего настроен. Откройте нужный рабочий раздел или продолжите настройки предприятия.':'Добро пожаловать в Центр TWI. Настройте предприятие и создайте рабочий аккаунт управляющего — система сама свяжет сотрудника, роль и доступ.'),cards,el('p','Системный администратор отвечает за пользователей и права. Производственные решения выполняются под рабочими учётными записями.','muted'));
 const storage=panel('Хранение и восстановление',el('p','Резервная копия выполняется только администратором сервера на остановленном экземпляре в отдельную новую папку. Копия содержит закрытые учётные записи, права и исходники; её нельзя передавать в браузер или хранить в общей папке.'),el('pre','LC81_QA=1 node server/lc81-maintenance.mjs backup /abs/source /abs/new-backup\nLC81_QA=1 node server/lc81-maintenance.mjs restore-new /abs/new-backup /abs/new-restored'),el('p','После аварийного завершения не удаляйте writer.lock. Остановите сервис и его автозапуск, подтвердите отсутствие писателя; создайте отдельную изолированную копию с сохранённой блокировкой.'),el('pre','LC81_QA=1 LC81_RECOVERY_OFFLINE=1 node server/lc81-maintenance.mjs recover-copy /abs/stopped-copy /abs/new-recovered'),el('p','Восстановление не перезаписывает исходное хранилище и не снимает исходную блокировку. Сначала проверьте копию в изолированном QA; только после приёмки переключайте размещение. Рабочий Amvera этим экраном не изменяется.'));
 const auditPanel=panel('Журнал управления доступом',table(['Время (UTC)','Кто','Действие','Цель','Основание'],d.audit.map(a=>[a.occurred_at,accounts.get(a.actor_account_id)||a.actor_account_id,a.action,a.target_id,a.reason])));
 const [personRef,unitRef,employmentRef,roleRef,assignmentRef]=[...grid.children];
 if(page==='admin.enterprise')return [panel('Данные предприятия',el('p',root?.name||'Предприятие'),el('p','Измените название и код корневого предприятия в справочнике структуры. Дочерние подразделения создаются там же.'),button('Структура предприятия',openPage('org.read'),'primary'),button('Справочник сотрудников',openPage('person.read_directory')),button('Импорт XLSX',openPage('import.view'))),clock,panel('ИИ и интеграции',el('p','ИИ конструктора: '+(d.integrations?.editor_ai?'Включён':'Отключён')),el('p','Помощник центра: '+(d.integrations?.center_ai?'Включён':'Отключён')),el('p','ИИ конструктора и помощник центра включаются отдельно в настройках размещения. Внешняя отправка содержимого СОП требует разрешения организации и подтверждения запроса. При отключении ИИ ручная работа сохраняется.','muted')),panel('Справочники',unitRef,personRef,employmentRef)];
 if(page==='admin.users')return [panel('Создание пользователя',el('p','Выберите существующего сотрудника или создайте нового. Для управляющего роль и доступ назначаются автоматически после вашего подтверждения. Если существующий сотрудник не отображается, проверьте его кадровое назначение или уже созданную учётную запись.'),userForm),panel('Пользователи',accountTable,accountEditor),button('Рабочие адреса электронной почты',openPage('admin.email'))];
 const presetLabels={ready:'Готовая роль',missing:'Не установлена',unconfigured:'Нет прав — требуется настройка',custom:'Настроена вручную',conflict:'Проверьте совпадающие роли'};
 const presetPanel=panel('Предустановленные роли TWI',el('p','Рекомендуемые системные права для рабочих ролей. Область действия назначается отдельно; сертификат, приказ и допуск к операциям не создаются автоматически.'),table(['Роль','Назначение и рекомендуемая область','Состояние','Права'],presetList.map(p=>{
  const details=el('details');details.append(el('summary',p.permissions.length+' разрешений'),...p.permissions.map(a=>el('div',actionLabels[a]||a)));
  return [p.name,p.description+' · '+({self:'Свои записи',assigned:'Назначенные записи',unit_tree:'Подразделение',shift:'Точная смена'}[p.scope]),presetLabels[p.status]||p.status,details];
 })));
 if(presetList.some(p=>p.status==='missing'))presetPanel.append(button('Добавить недостающие роли TWI',async()=>{if(!discard()||!confirm('Добавить недостающие роли и начальные настройки прав? Существующие роли и доступы останутся прежними.'))return;const r=await api('admin/role-presets',{confirmed:true});await renew('Добавлено ролей: '+r.created)},'primary'));
 if(page==='admin.roles')return [presetPanel,panel('Роли и права',el('p','Роль — набор разрешённых действий. Выберите роль, чтобы настроить права. Системные роли защищены. Изменение прав требует подтверждения доступа в разделе «Назначения и доступ».'),roleRef,...policyForms),button('Справочник ролей',openPage('role.read'))];
 if(page==='admin.access')return [panel('Назначение доступа',el('p','Выберите пользователя, рабочую роль и область. Система создаст недостающее назначение роли и подтвердит доступ одной операцией. Роль без настроенных прав здесь не появляется.'),grantForm),panel('Действующие и завершённые доступы',grants,bindingEditor),peopleHistory, panel('Дополнительные кадровые назначения',assignmentRef,employmentRef)];
 if(page==='admin.storage')return [storage,auditPanel];
 return [guide];

}

const organisationUI=createOrganisationUI({api,button,panel,table,el,input,select,form,value,note,discard,refresh:refreshIndicator});
const accessRequestUI=createAccessRequestUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh:refreshIndicator,render,displayIssued,canIssueSecret:()=>$('issued').hidden,actionLabels});
const templateUI=createTemplateUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh:refreshIndicator,render,actionLabels,labels:actions});
const consoleUI=createAdminConsoleUI({api,button,panel,table,el,input,select,form,value,note,discard,check,refresh:refreshIndicator,render,displayIssued,canIssueSecret:()=>$('issued').hidden,accessRequestUI,actionTitle:titleFor,openPage:act=>async()=>{if(discard()){page=act;await render()}},grantLabels});
function directoryPanel(info,items,pagination=null){
 const type=info.type,d=info.definition,section=panel(actions[page]),editor=el('div',undefined,'lc81-editor'),wrap=el('div'),search=el('input');
 search.type='search';search.placeholder='Поиск по справочнику';search.maxLength=120;search.setAttribute('aria-label','Поиск по справочнику');const row=el('div',undefined,'row');row.append(search);
 let unit=null;
 if(pagination){
  unit=el('select');unit.setAttribute('aria-label','Подразделение сотрудников');
  for(const [id,title] of [['','Все доступные подразделения'],...(info.refs.org_unit||[]).map(x=>[x.id,x.label])]){const opt=el('option',title);opt.value=id;unit.append(opt)}
  row.append(unit,button('Найти',()=>load(1)),button('Сбросить фильтр',()=>{search.value='';unit.value='';return load(1)}));
  search.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();void run(()=>load(1))}});
  unit.addEventListener('change',()=>void run(()=>load(1)));
 }
 async function load(pageNo){
  if(!pagination||!discard())return;
  close();
  const args=new URLSearchParams({action:'person.read_directory',page:String(pageNo),limit:String(pagination.limit),q:search.value.trim(),unit:unit.value});
  wrap.replaceChildren(el('p','Загрузка страницы…','muted'));
  try{
   const next=await api('resources?'+args);pagination=next;items=next.items;draw();
  }catch(e){
   wrap.replaceChildren(el('p','Страница не получена. Проверьте права или связь.','empty'),button('Повторить чтение',()=>load(pageNo)));throw e;
  }
 }
 const close=()=>{editor.replaceChildren();refreshIndicator()};
 function open(v){
  if(!discard())return;
  const creating=!v,defs={label:d.label,fields:creating?d.createFields:d.fields},locked=creating?[]:d.lockedFields;
  const opts=(ref,k)=>{let records=info.refs[ref]||[];if(creating&&ref==='org_unit')records=records.filter(x=>x.can_create);const out=records.map(x=>[x.id,x.label]);if(v?.[k]&&!out.some(x=>x[0]===v[k]))out.push([v[k],'Существующая ссылка (без доступа к справочнику)']);return out};
  const {grid,controls,values}=registryFields(defs,v,{optionsFor:opts,today:()=>info.day,lockedFields:locked});
  if(creating&&type==='org_unit')for(const o of [...controls.kind.options])if(o.value==='Предприятие')o.remove();
  // Keep the existing ref if it is not among the user's readable choices.
  if(v)for(const [k,x] of Object.entries(defs.fields))if(x.ref&&v[k]&&!(info.refs[x.ref]||[]).some(r=>r.id===v[k]))controls[k].disabled=true;
  let initial=null,extraFields=[];
  if(creating&&type==='person'&&info.initial_personnel){
   const data=info.initial_personnel,mode=select('initial_mode','Режим работы',[['','— Выберите —'],['day_5_2','Дневной график 5/2'],['shift','Сменный график']]),start=input('initial_from','Дата начала назначения','date'),reason=input('initial_reason','Основание создания'),places=el('fieldset'),hint=el('p',undefined,'muted');
   const m=mode.querySelector('select'),date=start.querySelector('input');date.value=info.day;date.max=info.day;reason.querySelector('input').maxLength=500;
   const remember=new Set();
   function fill(ctrl,opts){
    const old=ctrl.value;ctrl.replaceChildren(new Option('—',''),...opts.map(([id,label])=>new Option(label,id)));
    ctrl.value=opts.some(([id])=>id===old)?old:'';
   }
   function sync(){
    const unit=controls.unit_id.value,on=date.value,shiftMode=m.value==='shift';
    for(const [key,t] of [['profession_id','profession'],['position_id','position']]){
     const allowed=data.allowed[t].includes(unit);fill(controls[key],allowed?data.lists[t].map(x=>[x.id,x.code+' · '+x.name]):[]);controls[key].disabled=!allowed;
    }
    const shifts=data.shifts.filter(s=>s.unit_id===unit&&s.valid_from<=on&&s.valid_to===null);
    fill(controls.shift_id,shiftMode?shifts.map(s=>[s.shift_id,s.local_code+' · '+data.lists.work_shift.find(x=>x.id===s.shift_id)?.name]):[]);
    controls.shift_id.required=shiftMode;controls.shift_id.disabled=!shiftMode;
    if(!shiftMode)controls.shift_id.value='';
    hint.textContent=shiftMode&&!shifts.length?'Нет подтверждённых бессрочных смен на выбранную дату. Администратор справочников должен оформить связь смены.':'Создаётся карточка и первое назначение; вход и роли оформляются отдельно.';
    const available=data.workplaces.filter(w=>w.unit_id===unit);
    for(const id of [...remember])if(!available.some(w=>w.id===id))remember.delete(id);
    places.replaceChildren(el('legend','Закрепление за рабочими местами (необязательно)'));
    for(const w of available){
     const x=check('initial_workplace_'+w.id,w.code+' · '+w.name,remember.has(w.id));
     x.querySelector('input').addEventListener('change',e=>e.target.checked?remember.add(w.id):remember.delete(w.id));places.append(x);
    }
    if(!available.length)places.append(el('p','Нет доступных рабочих мест в подразделении.','muted'));
   }
   for(const n of [controls.unit_id,m,date])n.addEventListener('change',sync);sync();
   extraFields=[mode,start,reason,hint,places];
   initial=()=>({mode:m.value,valid_from:date.value,reason:reason.querySelector('input').value,workplace_ids:[...remember]});
  }
  const f=form([grid,...extraFields],'Сохранить',async()=>{await api('directory/change',{type,operation:creating?'create':'update',id:v?.id??null,expected_revision:v?.rev??0,fields:values(),...(initial?{initial:initial()}: {})});note('Запись сохранена на сервере');await render()});
  f.append(button('Отмена',()=>{if(discard())close()}));
  editor.replaceChildren(panel(creating?'Новая запись':'Редактирование',f));
  refreshIndicator();
 }
 if(type==='business_role'){
  if(user.admin)row.append(button('Создать роль',()=>{
   if(!discard())return;
   editor.replaceChildren(panel('Новая роль сотрудников',el('p','Создаётся роль справочника. Права и назначения подтверждаются отдельно.'),form([input('code','Код'),input('name','Название')],'Сохранить роль',async f=>{
    await api('admin/reference',{type:'business_role',payload:{code:value(f,'code'),name:value(f,'name')}});note('Роль создана. Настройте её права в разделе пользователей.');await render();
   })));
  },'primary'),button('Права и назначения',async()=>{if(!discard())return;page='admin.roles';await render()}));
  else section.append(el('p','Создание ролей и выдача прав выполняются администратором; управляющий использует подтверждённые роли.','muted'));
 }
 if(info.can_create)row.append(button('Добавить',()=>open(null),'primary'));
 if(type==='person'&&info.can_transfer_requests)row.append(button('Запросы на кадровый перевод',()=>trainingUI.transferRequestsPanel(editor)));
 if(info.personnel_links?.manage||info.personnel_links?.place)row.append(button('Рабочие связи сотрудников',()=>organisationUI.open(editor,{personnel:true,tab:info.personnel_links.manage?'reporting':'places'})));
 if((user.admin&&['org_unit','work_shift','workplace','person'].includes(type)||user.lc9_admin?.reference&&['org_unit','work_shift'].includes(type)))row.append(button('Организационные связи',()=>organisationUI.open(editor,{tab:({org_unit:'branches',work_shift:'shifts',workplace:'places',person:'regimes'})[type]})));
 const display=(k,field,r)=>{
  if(field.ref)return (info.refs[field.ref]||[]).find(x=>x.id===r[k])?.label??(r[k]?'Связанная запись':'—');
  if(k==='criticality')return {normal:'Обычная',important:'Важная',critical:'Критическая'}[r[k]]||r[k];
  return r[k]??'—';
 };
 const fields=Object.entries(d.fields);
 function draw(){
  const q=search.value.trim().toLocaleLowerCase('ru-RU'),visible=pagination?items:items.filter(r=>!q||fields.some(([k,f])=>String(display(k,f,r)).toLocaleLowerCase('ru-RU').includes(q))||String(r.unit||'').toLocaleLowerCase('ru-RU').includes(q));
  const headers=fields.map(([,f])=>f.label);
  if(type==='person')headers.push('Подразделение','Должность');
  headers.push('Версия','Действия');
  const summary=pagination?'Показано '+(pagination.total?(pagination.page-1)*pagination.limit+1:0)+'–'+Math.min(pagination.page*pagination.limit,pagination.total)+' из '+pagination.total+' · доступно всего: '+pagination.accessible:'Показано '+visible.length+' из '+items.length;
  wrap.replaceChildren(el('p',summary,'muted'),visible.length?table(headers,visible.map(r=>{
   const cells=fields.map(([k,f])=>display(k,f,r));if(type==='person')cells.push(r.unit,r.position);
   const buttons=el('div',undefined,'row');
   if(type==='person'&&r.can_card)buttons.append(button('Карточка',()=>trainingUI.card(editor,r.id)));
   if(user.admin&&type==='person')buttons.append(button('Рабочие назначения',()=>organisationUI.open(editor,{tab:'places',person_id:r.id})));
   if(type==='person'&&(info.personnel_links?.manage||info.personnel_links?.place))buttons.append(button('Рабочие связи',()=>organisationUI.open(editor,{personnel:true,tab:info.personnel_links.place?'places':'reporting',person_id:r.id})));
   if((user.admin||user.lc9_admin?.reference)&&type==='org_unit')buttons.append(button('Связи подразделения',()=>organisationUI.open(editor,{tab:'shifts',unit_id:r.id})));
   if(type==='person'&&r.can_request_access)buttons.append(button('Запросить доступ',async()=>{if(!discard())return;const show=async()=>{editor.replaceChildren(await accessRequestUI.screen(false,r.id,show));refreshIndicator()};await show()}));
   if(r.can_update)buttons.append(button('Изменить',()=>open(r)));
   if(r.can_archive)buttons.append(button('Архив',async()=>{if(!discard()||!confirm('Архивировать запись? История сохранится.'))return;await api('directory/change',{type,operation:'archive',id:r.id,expected_revision:r.rev,fields:null});note('Запись архивирована на сервере');await render()},'danger'));
   cells.push('v'+r.rev,buttons.childElementCount?buttons:'Только чтение');return cells;
  })):el('p','Нет доступных записей','empty'));
  if(pagination){
   const paging=el('div',undefined,'row lc81-paging'),prev=button('← Назад',()=>load(pagination.page-1)),next=button('Вперёд →',()=>load(pagination.page+1));
   prev.disabled=pagination.page<=1;next.disabled=pagination.page>=pagination.page_count;
   paging.append(prev,el('span','Страница '+pagination.page+' из '+pagination.page_count),next);wrap.append(paging);
  }
 }
 if(!pagination)search.addEventListener('input',draw);draw();section.append(row,editor,wrap);return section;
}
const labels={id:'ID',display_name:'Сотрудник',revision_id:'Редакция',version_no:'Версия',state:'Состояние',document_id:'Документ',code:'Код',title:'Название',operation_id:'Операция',trainee_id:'Обучаемый',sop_revision_id:'Версия СОП',due_on:'Срок',created_at:'Создано',effective_at:'Введено в действие',review_due:'Пересмотр',start_on:'Начало',kind:'Тип',role:'Роль',issued_on:'Выдано',valid_until:'Действует до',valid_from:'Начало',valid_to:'Окончание',observed_at:'Дата',category:'Категория',safety:'ОТ',month:'Месяц',currency:'Валюта',method:'Метод',owner_id:'Ответственный',person_id:'Сотрудник',mentor_id:'Наставник'};
const states={draft:'Черновик',review:'На согласовании',approved:'Согласован (старый статус)',effective:'Действует',superseded:'Заменён',withdrawn:'Выведен',planned:'Запланировано',in_progress:'В работе',completed:'Завершено',active:'Активно',cancelled:'Отменено',implemented:'Выполнено',verified:'Проверено',ineffective:'Неэффективно',open:'Открыто',final:'Завершено',retired:'Архив',void:'Аннулировано',declined:'Отклонено'};
function resourcePanel(items){
 // IDs are internal navigation anchors, not useful visible table columns.
 const cols=items.length?Object.keys(items[0]).filter(k=>!['steps','rev','id','document_rev','document_archived'].includes(k)&&!k.startsWith('can_')&&!k.endsWith('_id')):[];
 const content=panel(actions[page],items.length?table(cols.map(k=>labels[k]||k),items.map(r=>cols.map(k=>k==='state'?states[r[k]]||r[k]:r[k]))):el('p','Нет доступных записей','empty'));
 if(page==='sop.read_steps')for(const r of items){
  const details=el('details');details.append(el('summary',r.title+' · v'+r.version_no));
  const rows=r.steps.map(s=>{
   const cell=el('div');
   if(r.can_read_photo){const b=button('Показать фото',()=>{
    if(cell.querySelector('img'))return;
    const image=el('img',undefined,'lc81-image');image.alt='Фото шага '+s.position;image.loading='lazy';
    image.addEventListener('error',()=>{image.remove();cell.append(el('span','Фото отсутствует или недоступно','muted'));b.disabled=false},{once:true});
    image.src='/api/lc81/sop/photo?revision_id='+encodeURIComponent(r.revision_id)+'&position='+s.position;cell.append(image);b.disabled=true
   });cell.append(b)}
   else cell.append(el('span','Нет разрешения','muted'));
   return [s.position,s.action_text,s.key_points.join(' · '),s.reason_text,s.duration_seconds,cell];
  });details.append(table(['Шаг','Действие','Ключевые моменты','Причина','Секунды','Фото'],rows));content.append(details);
 }
 if(page==='task.read'&&user.permissions.includes('task.implement_own')&&user.person_id){
  const candidates=items.filter(r=>r.can_implement===true);
  if(candidates.length)content.append(el('h3','Выполнить своё мероприятие'),form([select('id','Мероприятие',candidates.map(r=>[r.id,r.title])),input('result','Фактический результат')],'Подтвердить выполнение',async f=>{const r=candidates.find(x=>x.id===value(f,'id'));await api('tasks/implement',{id:r.id,expected_revision:r.rev,result:value(f,'result')});note('Выполнение подтверждено сервером');await render()}));
 }
 return content;
}
const approvalUI=createApprovalUI({nativeLinks:()=>!!user?.lc9_navigation,api,button,panel,table,el,input,select,form,value,note,discard,render,refresh:refreshIndicator,directorView:directorSopView,openSop:(host,id)=>openLinked(host,{type:'sop',id}),openTraining:(host,id)=>openLinked(host,{type:'training',id}),assignFamiliarization:(host,context,onSaved)=>trainingUI.familiarizationAssignmentEditor(host,context,onSaved),openDraftIssue:(context,focus,onSaved)=>libraryUI.launch(context,null,null,onSaved,focus)});
async function openFamiliarization(host,filter){if(discard())host.replaceChildren(await approvalUI.familiarizationPanel(filter))}
function remarksSection(host){
 if(host!==$('content')||!user)return;
 page='remarks.read';buildNav();rememberPage();
 const h=$('page-heading').querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
}
const remarksUI=createRemarksUI({api,button,panel,table,el,input,select,form,value,note,discard,openLinked,recovery,refresh:refreshIndicator,section:remarksSection});
libraryUI=createLibraryUI({nativeLinks:()=>!!user?.lc9_navigation,api,run,button,panel,table,el,input,select,form,value,note,refresh:refreshIndicator,render,discard,check,assistant:(ctx,label)=>assistantUI.contextButton(ctx,label),openLinked,twiReport:context=>finalUI.twiReport(context),assignRollout:(host,context,onSaved)=>trainingUI.rolloutAssignmentEditor(host,context,onSaved),downloadForm,openApproval:id=>approvalUI.detail($('content'),id),openFamiliarization,beginRemark:(host,source,back)=>{const previous=page;return remarksUI.begin(host,source,back?async()=>{const before=host.firstElementChild;await back();if(host===$('content')&&before!==host.firstElementChild){page=previous;buildNav();rememberPage()}}:null)},canRemark:()=>!!user?.person_id,openWork:(host,item,place)=>item.type==='audit'?centerUI.workplaceAudit(host,item.id,place):trainingUI.workplaceTraining(host,item.id,place)});
async function downloadForm(kind,id=null,appendix=null,version=null){
 const generation=authGeneration;
 const r=await fetch('/api/lc81/forms/export',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json','X-LC81-Request':'1'},body:JSON.stringify(kind==='batch'?{kind,items:id}:kind==='rollout_report'?{kind,id,version}:kind==='production_overview'?{kind,filter:id.filter,token:id.token}:['matrix_slice','matrix_scoped','annual_l1'].includes(kind)?{kind,...id}:{kind,id,appendix})});
 if(!r.ok){const b=await r.json().catch(()=>({}));throw Object.assign(Error(b.error||'Выгрузка не подтверждена'),{status:r.status})}
 const disposition=r.headers.get('Content-Disposition');
 // The SOP checklist is not appendix 4 of TWI-03. Accept its neutral
 // filename only on that export route, and only for the selected record.
 // Keep the existing restricted filename policy for every other form.
 const filename=kind==='sop_evaluation'
  ?disposition?.match(/^attachment; filename="(SOP-evaluation-[A-Za-z0-9-]{8}\.xlsx)"$/)?.[1]
  :disposition?.match(/filename="(TWI-03-[A-Za-z0-9-]+\.(?:xlsx|docx|zip))"/)?.[1];
 if(kind==='sop_evaluation'&&filename!=='SOP-evaluation-'+String(id).slice(0,8)+'.xlsx')throw Error('Сервер не подтвердил имя документа');
 if(!filename)throw Error('Сервер не подтвердил имя документа');
 const blob=await r.blob();if(generation!==authGeneration)throw new DOMException('Контекст доступа изменился','AbortError');const url=URL.createObjectURL(blob),link=el('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 note('Документ сформирован без подписей');
}
function formsPanel(d){
 const root=panel('Бланки и методики TWI · редакция '+d.version,el('p','Доступно бланков: '+d.forms.length+'. Редактируемые формы без заполненных подписей. Выписки из зарегистрированных записей доступны непосредственно в соответствующих карточках.'),table(['№','Приложение','Применение','Файл'],d.forms.map(f=>[f.id,f.title,f.notes,button('Скачать '+f.format,()=>downloadForm('blank',null,f.id))])));
 if(d.batch_types?.length){
  const types=d.batch_types,labels=Object.fromEntries(types.map(x=>[x.kind,x.label||('Приложение '+x.appendix+' · '+(d.forms.find(f=>f.id===x.appendix)?.title||x.kind))]));
  const kind=select('kind','Документ',types.map(x=>[x.kind,labels[x.kind]])),selected=kind.querySelector('select'),records=el('div'),queue=el('div'),items=[];
  const label=x=>[x.trainee_name||x.person_name||x.mentor_name||x.display_name,x.operation_name||x.title||x.name||x.code,x.start_on||x.assigned_on||x.assessed_on||x.observed_on||x.month,x.state,x.id.slice(0,8)].filter(Boolean).join(' · ');
  const draw=()=>{queue.replaceChildren(el('p','Выбрано '+items.length+' / 20'),table(['Документ','Запись',''],items.map((x,i)=>[labels[x.kind],x.label,button('Убрать',()=>{items.splice(i,1);draw()})])));};
  const load=async()=>{
   const k=selected.value,t=types.find(x=>x.kind===k),result=await api('resources?action='+encodeURIComponent(t.read));
   if(selected.value!==k)return;
   const filter=input('batch_filter','Поиск по записи'),out=el('div');
   const list=result.items.filter(x=>x.can_detail!==false&&(k!=='entry'||x.kind==='entry')&&(k!=='practical'||x.kind==='practical'));
   const update=()=>{const q=filter.querySelector('input').value.trim().toLocaleLowerCase('ru-RU'),matches=list.filter(x=>label(x).toLocaleLowerCase('ru-RU').includes(q));out.replaceChildren(el('p','Найдено '+matches.length+' · показано не более 100. Доступ проверяется при формировании.'),table(['Запись',''],matches.slice(0,100).map(x=>[label(x),button('Добавить',()=>{if(items.some(i=>i.kind===k&&i.id===x.id))return;if(items.length>=20)throw Error('Не более 20 документов');items.push({kind:k,id:x.id,label:label(x)});draw()})])));};
   filter.querySelector('input').addEventListener('input',update);records.replaceChildren(filter,out);update();
  };
  selected.addEventListener('change',()=>records.replaceChildren());draw();
  root.append(panel('Пакетная выгрузка ZIP',el('p','Выберите до 20 записей из разрешённых разделов. При недоступности хотя бы одного источника архив не формируется. Подписи остаются пустыми.'),kind,button('Показать записи',load),records,queue,button('Скачать выбранные документы',async()=>{if(!items.length)throw Error('Добавьте документы');await downloadForm('batch',items.map(({kind,id})=>({kind,id})));})));
 }
 return root;
}
function wholeWorkbookPanel(d){
 const host=el('div'),out=el('div'),file=input('whole_file','Книга XLSX до 2 МБ','file'),fi=file.querySelector('input'),reason=input('whole_reason','Основание импорта'),updates=check('whole_updates','Разрешить обновление существующих записей');
 fi.accept='.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';reason.querySelector('input').maxLength=500;
 let preview=null,epoch=0;
 const invalidate=()=>{preview=null;epoch++;out.replaceChildren()};
 for(const n of [fi,reason.querySelector('input'),updates.querySelector('input')]){n.addEventListener('change',invalidate);n.addEventListener('input',invalidate)}
 const download=async()=>{
  const generation=authGeneration,r=await api('import/whole-template');
  if(generation!==authGeneration)return;
  const bytes=Uint8Array.from(atob(r.file),c=>c.charCodeAt(0)),blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download=r.name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 };
 const fields=[file,reason,updates];
 const f=form(fields,'Проверить всю книгу',async f=>{
  const selected=fi.files?.[0],generation=epoch;
  if(!selected||selected.size>d.max_bytes||!selected.name.toLowerCase().endsWith('.xlsx'))throw Error('Выберите XLSX до 2 МБ');
  const bytes=new Uint8Array(await selected.arrayBuffer());let bin='';for(let i=0;i<bytes.length;i+=8192)bin+=String.fromCharCode(...bytes.subarray(i,i+8192));
  const body={file:btoa(bin),allow_updates:f.elements.whole_updates.checked,reason:value(f,'whole_reason')},r=await api('import/whole-preview',body);
  if(generation!==epoch)return;
  const names={create:'Создать',update:'Обновить',same:'Без изменений',error:'Ошибка'};
  const controls=el('div');
  preview=r.can_commit?{...body,token:r.token}:null;
  if(preview)controls.append(button('Подтвердить всю книгу',async()=>{
   if(!preview||generation!==epoch||!confirm('Подтвердить весь пакет: создать '+r.counts.create+', обновить '+r.counts.update+'? При конфликте ничего не будет записано.'))return;
   const result=await api('import/whole-commit',preview);invalidate();f.reset();f.lcResetForm?.();
   out.replaceChildren(el('p','Вся книга сохранена: '+Object.entries(result.counts).map(([k,v])=>names[k]+': '+v).join(' · ')));note('Первичное заполнение подтверждено сервером');
  },'primary'));
  const filter=select('whole_result_filter','Результат',[['all','Все'],...Object.entries(names)]),filterSelect=filter.querySelector('select'),rowsHost=el('div');
  function draw(){rowsHost.replaceChildren(table(['Лист','Строка','Результат','Проверка','Было → станет'],r.results.filter(x=>filterSelect.value==='all'||x.status===filterSelect.value).map(x=>[x.sheet,x.row,names[x.status],x.message,x.changes.map(c=>c.field+': '+(c.before??'—')+' → '+(c.after??'—')).join(' ; ')])))}
  filterSelect.addEventListener('change',draw);draw();
  out.replaceChildren(el('p',Object.entries(r.counts).map(([k,v])=>names[k]+': '+v).join(' · ')),el('p',r.counts.error?'Есть ошибки. Вся книга заблокирована до исправления.':r.can_commit?'Предпросмотр не записал данные. Подтвердите проверенный пакет.':'Все записи совпадают; повторный импорт не нужен.'),filter,rowsHost,controls);
  f.lcResetForm?.();refreshIndicator();
 });
 host.append(panel('Первичное заполнение · одна книга XLSX',el('p',d.reference_only?'Ваш шаблон содержит подразделения, профессии, должности и смены. Сотрудники и рабочие связи требуют отдельного полномочия.':'Заполните все необходимые листы одной книги. Сервер сам упорядочит зависимости. Даты и ведущие нули сохраняются; пароли и права доступа не импортируются.'),button('Скачать шаблон',download),el('p','До 200 строк на лист, 600 строк во всей книге. Переводы и закрытие прежних связей оформляются отдельно. Отсутствие строки ничего не удаляет.','muted'),f,out));
 return host;
}
async function importPanel(){
 const d=await api('import/types'),host=el('div'),out=el('div');
 if(!d.types.length)return d.whole_book?wholeWorkbookPanel(d):panel('Импорт XLSX',el('p','Нет доступных для импорта справочников.'));
 const type=select('import_type','Справочник',d.types.map(x=>[x.type,x.label])),file=input('import_file','Файл XLSX до 2 МБ','file'),fi=file.querySelector('input');
 fi.accept='.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
 const sheet=select('import_sheet','Лист',[['0','Первый лист']]),header=input('import_header','Строка заголовков','number'),hr=header.querySelector('input');hr.value='1';hr.min=1;hr.max=20;hr.step=1;
 const updates=el('input');updates.type='checkbox';const ul=el('label','Разрешить обновление существующих записей','field');ul.append(updates);
 const val=x=>x.querySelector('input,select').value;
 let base64=null,inspected=null,preview=null;
 const invalidate=()=>{preview=null;out.replaceChildren()};
 const reset=()=>{inspected=null;invalidate();host.replaceChildren()};
 fi.addEventListener('change',()=>{base64=null;sheet.querySelector('select').replaceChildren(new Option('Первый лист','0'));reset()});
 type.querySelector('select').addEventListener('change',reset);sheet.querySelector('select').addEventListener('change',reset);hr.addEventListener('change',reset);updates.addEventListener('change',invalidate);
 async function encoded(){
  const file=fi.files?.[0];if(!file||file.size>d.max_bytes||!file.name.toLowerCase().endsWith('.xlsx'))throw Error('Выберите XLSX до 2 МБ');
  if(base64!==null)return base64;
  const bytes=new Uint8Array(await file.arrayBuffer());let bin='';for(let i=0;i<bytes.length;i+=8192)bin+=String.fromCharCode(...bytes.subarray(i,i+8192));base64=btoa(bin);return base64;
 }
 const inspect=async()=>{
  if(!discard())return;
  const body={type:val(type),file:await encoded(),sheet:Number(val(sheet)),header_row:Number(val(header))},res=await api('import/inspect',body);
  const ss=sheet.querySelector('select');ss.replaceChildren(...res.sheets.map(x=>new Option(x.name,String(x.index))));ss.value=String(body.sheet);
  inspected=body;invalidate();const selectors=[];
  for(const f of res.fields){const ctrl=select('map_'+f.key,f.label+(f.required?' *':''),[['','— Не импортировать —'],...res.headers.map(x=>[String(x.col),x.name])]),n=ctrl.querySelector('select');n.value=f.col?String(f.col):'';n.required=f.required;n.addEventListener('change',invalidate);selectors.push([f.key,n]);}
  const fields=el('div',undefined,'row');fields.append(...selectors.map(([k,n])=>n.parentNode));
  host.replaceChildren(el('p','Сопоставьте колонки. Коды и табельные номера должны быть текстом; ссылки — кодами справочников.'),fields,button('Предварительная проверка',async()=>{
   const mapping=Object.fromEntries(selectors.filter(([,n])=>n.value).map(([k,n])=>[k,Number(n.value)])),body={...inspected,mapping,allow_updates:updates.checked};
   const result=await api('import/preview',body);preview=result.can_commit?{...body,token:result.token}:null;
   const labels={create:'Создать',update:'Обновить',same:'Без изменений',error:'Конфликт / ошибка'};
   const controls=el('div');if(preview)controls.append(button('Подтвердить импорт',async()=>{
    if(!preview||!confirm('Подтвердить создание/обновление '+(result.counts.create+result.counts.update)+' записей? Все изменения будут сохранены одним пакетом.'))return;
    const r=await api('import/commit',preview);preview=null;host.replaceChildren();out.replaceChildren(el('p','Импорт подтверждён сервером: создано '+r.counts.create+', обновлено '+r.counts.update+', без изменений '+r.counts.same));note('Импорт XLSX сохранён');
   },'primary'));
   out.replaceChildren(el('p',Object.entries(result.counts).map(([k,v])=>labels[k]+': '+v).join(' · ')),table(['Строка','Результат','Проверка','Изменения (было → станет)'],result.results.map(r=>[r.row,labels[r.status],r.message,r.changes.map(c=>c.field+': '+(c.before??'—')+' → '+(c.after??'—')).join(' ; ')])),controls);
  },'primary'));
 };
 const single=panel('Импорт справочников XLSX',el('p','Создание и явно разрешённое обновление записей. До 200 строк за пакет. Формулы, макросы, внешние ссылки и неизвестные ключи отклоняются. Кадровые перемещения, бизнес-роли, права доступа и исторические оценки здесь не импортируются.'),type,file,sheet,header,ul,button('Прочитать заголовки',inspect),host,out);
 if(!d.whole_book)return single;
 const root=el('div'),tabs=el('div',undefined,'row'),body=el('div');
 const switchMode=mode=>{if(!discard())return;body.replaceChildren(mode==='whole'?wholeWorkbookPanel(d):single);refreshIndicator()};
 tabs.append(button('Первичное заполнение',()=>switchMode('whole')),button('Один справочник',()=>switchMode('single')));
 body.append(wholeWorkbookPanel(d));root.append(tabs,body);return root;
}

assistantUI=createAssistantUI({api,button,panel,table,el,input,select,note,openLinked,permitted:()=>!!user?.permissions.includes('assistant.read')});
finalUI=createFinalUI({api,button,panel,table,el,input,select,note,discard,openLinked});
trainingUI=createTrainingUI({api,run,button,panel,table,el,input,select,form,value,note,render,discard,check,openLinked,downloadForm,assistant:(ctx,label)=>assistantUI.contextButton(ctx,label),personCalendar:(mode,id)=>centerUI.calendar(mode,id),twiReport:context=>finalUI.twiReport(context),openFamiliarization,recovery});
// Focus can return from the read-only iframe during the permission check.
 // Queue only its Back button; the same session and still-mounted view are required.
function returnFromSheet(text,fn,cls){
 const b=el('button',text,cls);b.type='button';
 b.addEventListener('click',async()=>{
  const generation=authGeneration,account=user?.id;
  if(accessCheck)await accessCheck;
  if(!account||generation!==authGeneration||account!==user?.id||!b.isConnected)return;
  void run(fn);
 });
 return b;
}
centerUI=createCenterUI({api,run,button,returnFromSheet,panel,table,el,input,select,form,value,note,render,discard,check,openLinked,plannedAuditEditor:(host,context)=>trainingUI.plannedAuditEditor(host,context),selfPlanEditor:(host,id,back)=>trainingUI.selfPlanEditor(host,id,back),selfAssign:(host,person)=>trainingUI.selfAssign(host,person),selfPlansPanel:(host,person)=>trainingUI.selfPlansPanel(host,person),nativeLinks:()=>!!user?.lc9_navigation,roiDetailedReport:shared=>finalUI.analytics(shared,'effect'),assistant:(ctx,label)=>assistantUI.contextButton(ctx,label),goMetric:async(id,scope,fallback)=>{
 if(!user?.workspace_actions.includes('metrics.read'))return fallback();
 if(!discard())return;centerUI.focusMetric(id,scope);page='metrics.read';await render();
}});
async function openLinked(host,r,focus=null){
 if(!discard())return false;
 const before=[...host.childNodes],generation=authGeneration;
 leaveApproved++;try{await openLinkedRecord(host,r,focus);const live=host.querySelector('[data-lc833-state]');return generation===authGeneration&&host.isConnected&&(!live||live.dataset.lc833State==='current')&&(before.length!==host.childNodes.length||before.some((n,i)=>n!==host.childNodes[i]))}finally{leaveApproved--}
}
// A personal notice is not a row of the previously selected role dashboard.
 // Keep its account-wide origin explicit; return through a fresh session read.
async function openNoticeRoute(r){
 if(!user?.lc9_navigation)return openLinked($('content'),r);
 const originPage=page,originWorkspace=activeWorkspace,generation=authGeneration;
 const decorate=()=>{
  activeWorkspace='';buildNav();
  $('page-heading').replaceChildren(el('div',undefined,'eyebrow'),el('h1','Уведомление · связанная запись'));
  $('content').prepend(panel('Личное уведомление',el('p','Запись открыта по действующим правам аккаунта, не по фильтру выбранного ранее дашборда.','muted'),button('Вернуться к рабочему разделу',async()=>{
   if(!discard()||generation!==authGeneration)return;page=originPage;activeWorkspace=originWorkspace;await render();
  })));
 };
 // After taking or deciding a remark, keep the same authorized record and
 // return destination. An obsolete assignment URL is not reused.
 const focus=r.type==='remark'?{onSaved:async()=>{
  if(generation!==authGeneration)return;
  if(await openLinked($('content'),{type:'remark',id:r.id},focus)&&generation===authGeneration)decorate();
 }}:null;
 if(!await openLinked($('content'),r,focus)||generation!==authGeneration)return false;
 decorate();return true;
}
async function openLinkedRecord(host,r,focus=null){
 if(r.type==='training_plan_approval')return trainingUI.productionPlanApproval(host,r,focus);
 if(r.type==='annual_l1')return trainingUI.annualPanel(host,{year:r.year||'',person_id:r.id,unit_id:r.unit_id||''});
 if(r.type==='rc1_history')return finalUI.historyDetail(host,r.id);
 if(r.type==='frv_report')return finalUI.frvDetail(host,r.id);
 if(['sop_evaluation','weighted_sop'].includes(r.type))return trainingUI.sopEvaluationCard(host,r.type,r.id);
 if(['schedule','roi'].includes(r.type))return centerUI.open(host,r.type,r.id,r.type==='roi'&&(r.fact_id||r.target_id)?{fact_id:r.fact_id,target_id:r.target_id}:r.type==='schedule'?focus:null);
 if(r.type==='sop'&&focus?.documentView)return mountSopSheet(host,{mode:'library',id:r.id},{el,button});
 if(r.type==='sop'&&r.review_cycle)return libraryUI.card(host,r.id,'passport',[],false,null,false,r.review_cycle,focus?.onSaved??null,r.review_source_revision??null);
 if(r.type==='sop')return libraryUI.card(host,r.id);
 if(r.type==='sop_snapshot')return libraryUI.card(host,r.id,'steps',[],false,null,true);
 if(r.type==='training_sop')return trainingUI.sop(host,r.id);
 if(r.type==='approval_source')return approvalUI.sourceCard(host,r.id,r.round_id,r.side);
 if(r.type==='operation'){
  const {data}=await api('resources?action=operation.read&id='+encodeURIComponent(r.id));
  const n=panel('Операция · '+data.code,el('h3',data.name),el('p','Исходная запись операции · критичность: '+data.criticality));
  host.replaceChildren(n);host.scrollIntoView({block:'nearest'});return;
 }
 if(r.type==='remark')return remarksUI.detail(host,r.id,null,{assignment:r.remark_assignment??null,onSaved:focus?.onSaved});
 if(r.type==='sop_approval')return approvalUI.detail(host,r.id,r.round_id,null,false,focus);
 if(r.type==='familiarization')return openFamiliarization(host,{kind:'visible',revision_id:r.id,...(r.person_id?{person_id:r.person_id}:{})});
 if(r.type==='frv'){
  const action='frv.read',result=await api('resources?action='+encodeURIComponent(action));
  const matches=result.items.filter(x=>x.id===r.id);
  if(!matches.length)throw Error('Источник больше недоступен');
  host.replaceChildren(libraryUI.frv(matches));host.scrollIntoView({block:'nearest'});return;
 }
 if(r.type==='person'&&!user.permissions.includes('person.read_card')){
  const action=user.permissions.includes('person.read_directory')?'person.read_directory':'person.read_basic',result=await api('resources?action='+encodeURIComponent(action)),person=result.items.find(x=>x.id===r.id);
  if(!person)throw Error('Сотрудник недоступен');host.replaceChildren(panel('Сотрудник',el('p',person.display_name)));return;
 }
 return trainingUI.openRecord(host,r.type,r.id,focus);
}
const assistantSections=Object.freeze({
 'person.read_basic':['person'],'person.read_directory':['person'],'mentoring.view':['person'],'training.read':['training'],'instruction.view':['training'],'journal.view':['training'],'retraining.view':['training'],'matrix.read':['matrix'],'audit.read':['audit'],'self.read':['self'],'assessment.read':['assessment'],'development.read':['development'],'task.read':['task'],'sop.read_effective':['sop'],'sop.read_history':['sop'],'sop.read_steps':['sop'],'sop.read_twi':['sop'],'sop.read_linked_frv':['sop'],'sop.constructor':['sop'],'frv.read':['frv'],'sop.evaluation.read':['sop_evaluation','weighted_sop'],'roi.read':['roi'],'plan.read':['training','task','development'],'calendar.read':['training','audit','self','assessment']
});
function buildNav(){
 const nav=$('nav'),native=!!user.lc9_navigation,navScroll=nav.scrollTop;
 const groupNode=(name,open)=>{const group=el(native?'section':'details',undefined,'nav-section'+(native?' lc9-nav-flat':''));group.dataset.group=name;if(native){group.setAttribute('aria-label',name);group.append(el('div',name,'navgroup'))}else{group.open=open;group.append(el('summary',name,'navgroup'))}return group};
 nav.classList.toggle('lc9-nav-native',native);if(navAccount===user.id){for(const group of nav.querySelectorAll('details[data-group]'))navOpen.set(group.dataset.group,group.open)}else{navAccount=user.id;navOpen.clear()}
 // A revoked context must not silently fall back to another grant. Explicit
 // return to the account mode is required. Other permitted cross-page links
 // leave the scoped dashboard and return to the account's normal mode.
 const allContexts=user.lc9_navigation?.contexts||[];
 let context=rawScopedWorkspace();
 if(activeWorkspace&&!context)page='';
 else if(context&&(!context.actions.includes(page)||!assignedDashboard(page)?.areas.includes(context.grant_id))){activeWorkspace='';context=null}
 const assignment=assignedDashboard(page||landingPage(user)),contexts=allContexts.filter(x=>assignment?.areas.includes(x.grant_id));
 nav.replaceChildren();const available=new Set((user.workspace_actions||[]).filter(k=>(k==='admin'&&user.admin||Object.hasOwn(actions,k)||scopedView(k))&&(!activeWorkspace||context?.actions.includes(k)&&assignedDashboard(k)?.areas.includes(activeWorkspace))));
 if(contexts.length>1||activeWorkspace){
  const box=el('div',undefined,'lc9-context-switcher'),caption=el('label','Закреплённая область');
  caption.htmlFor='lc9-workspace-choice';
  const picker=el('select');picker.id='lc9-workspace-choice';picker.dataset.workspaceSwitch='1';
  picker.append(new Option('Основной кабинет',''),...contexts.map(c=>new Option(c.area_label||c.unit_id,c.grant_id)));
  if(activeWorkspace&&!context){const missing=new Option('Область больше недоступна',activeWorkspace);missing.disabled=true;picker.append(missing)}
  picker.value=activeWorkspace;
  const open=button('Открыть пространство',async()=>{
   if(!discard())return;
   const key=picker.value;
   if(key&&!contexts.some(c=>c.grant_id===key)){note('Закреплённая область недоступна. Обратитесь к администратору.',true);return}
   activeWorkspace=key;const chosen=contexts.find(c=>c.grant_id===key);page=key?(chosen.actions.includes(page)?page:chosen.start):landingPage(user);
   setMobileMenu(false);await render();
  });
  open.dataset.workspaceSwitch='1';
  box.append(caption,picker,open,el('p',activeWorkspace?(context?'Закреплённая область: '+(context.area_label||context.unit_id):'Полномочие больше не действует. Вернитесь в основной кабинет.'):'Только области назначенной роли.','muted'));
  nav.append(box);
 }
 const selected=[];
 const layout=new Map([...(user.lc9_navigation?.menu||[]),...(user.lc9_menu||[])].filter(x=>available.has(x.action)).map(x=>[x.action,x]));
 const groups=user.lc9_navigation?navGroups.map(([name,keys])=>[name==='Наставники и ВТ'?'Качество обучения TWI':name,keys]):navGroups;
 if(user.admin){
  const group=groupNode('Администрирование',navOpen.get('Администрирование')??true);
  for(const act of Object.keys(adminPages)){available.add(act);selected.push(act);group.append(navButton(act,available))}nav.append(group);
 }
 if(!activeWorkspace&&user.lc9_admin?.access&&!user.lc9_navigation){
  const name=user.admin?'Администрирование LC9':'Администрирование',group=groupNode(name,navOpen.get(name)??true);
  for(const act of Object.keys(lc9AdminPages))if(available.has(act)){selected.push(act);group.append(navButton(act,available))}nav.append(group);
 }
 const groupFor=act=>isAdminPage(act)||Object.hasOwn(lc9AdminPages,act)?'Администрирование':layout.get(act)?.place==='more'?'Ещё':layout.get(act)?.group||groups.find(([,keys])=>keys.some(k=>(pageActions[k]||[]).includes(act)))?.[0]||'Рабочие разделы';
 // Custom order and default sections share one group, not parallel menus.
 const orderedGroups=[...new Set([...layout.values()].filter(x=>x.place==='main').map(x=>x.group).concat(groups.map(([name])=>name)))];
 for(const name of orderedGroups){
  const keys=groups.find(([n])=>n===name)?.[1]||[];
  const custom=[...layout.values()].filter(x=>x.place==='main'&&x.group===name).map(x=>x.action);
  const list=[...new Set([...custom,...keys.flatMap(k=>pageActions[k]||[]).filter(a=>!layout.has(a))])].filter(a=>available.has(a)&&!selected.includes(a));
  if(!list.length)continue;
  const group=groupNode(name,navOpen.get(name)??(list.includes(page)||!user.admin&&['Ежедневная работа','Люди и компетенции','Управление центром'].includes(name)));
  for(const act of list){selected.push(act);group.append(navButton(act,available))}
  nav.append(group);
 }
 const more=[...layout.values()].filter(x=>x.place==='more'&&!selected.includes(x.action));
 if(more.length){const group=groupNode('Ещё',navOpen.get('Ещё')??more.some(x=>x.action===page));for(const x of more){selected.push(x.action);group.append(navButton(x.action,available))}nav.append(group)}
 for(const act of available)if(!selected.includes(act)&&layout.get(act)?.place!=='hidden'){selected.push(act);nav.append(navButton(act,available))}
 // Keep all authorized actions in available, even hidden ones: Back/Forward,
 // plan links and notifications still reauthorize and open those sections.
 if(!available.has(page))page=activeWorkspace?(context&&available.has(context.start)?context.start:''):user.lc9_navigation?(available.has(user.lc9_navigation.start)?user.lc9_navigation.start:selected[0]||''):user.admin?'admin':selected.includes('person.read_directory')?'person.read_directory':selected.includes('sop.constructor')?'sop.constructor':selected[0]||'';
 const wait=el('p','Выполняется операция. Переходы временно недоступны.','lc81-nav-wait');wait.id='lc81-nav-wait';wait.hidden=true;nav.prepend(wait);
 const current=nav.querySelector('[data-action="'+page+'"]');if(current){current.classList.add('active');current.setAttribute('aria-current','page');if(current.closest('details'))current.closest('details').open=true}
 if(native)nav.scrollTop=navScroll;
 const head=$('page-heading'),left=el('div');left.append(el('div',groupFor(page),'eyebrow'),el('h1',titleFor(page)));const tools=el('div',undefined,'row');if(user.permissions.includes('assistant.read')&&assistantSections[page])tools.append(button('ИИ-помощник раздела',()=>assistantUI.section(assistantSections[page])));tools.append(el('span','Подтверждение сервером','pill'));head.replaceChildren(left,tools);refreshIndicator();
}
// Only page keys in history, no personal identifiers or content. Back/Forward
// reauthorize through render() just like menu navigation.
// Context links do not enlarge workspace permissions or the main menu.
const contextRoutes={'plan.read':[['task.read','Реестр моих задач']],'sop.constructor':[['sop.read_history','Мои редакции и черновики'],['sop.approvals','Отправленные СОП и возвраты']],'org.read':[['lc9.access.request','Запросы доступа'],['workplace.read','Рабочие места'],['profession.read','Профессии'],['position.read','Должности'],['shift.read','Смены']],'audit.read':[['sop.evaluation.read','Оценка СОП']],'analytics.read':[['metrics.read','Дерево показателей'],['roi.read','Экономическая эффективность (ROI)']],'training.read':[['journal.view','Журнал инструктажей'],['retraining.view','Повторное обучение'],['assessment.read','Оценки компетенций']],'mentoring.view':[['authorization.read','Полномочия инструкторов']],'matrix.read':[['coverage.read','Покрытие компетенций'],['skill.read','Навыки'],['requirement.read','Требования по профессиям']]};
function appendContextLinks(){
 if(!user?.lc9_navigation||activeWorkspace||page==='plan.read'&&user.lc9_navigation.learner_only)return;
 const narrow=(user.lc9_navigation.scoped_views||[]).filter(x=>x.context===page&&!(x.view==='analytics'&&$('content').querySelector('[data-scoped-work-view=analytics]'))).map(x=>[x.action,x.label+' · закреплённая область']);
 const links=[...(contextRoutes[page]||[]),...narrow].filter(([act])=>user.workspace_actions.includes(act)&&!$('nav').querySelector('[data-action="'+act+'"]')&&(page!=='mentoring.view'||user.role_dashboards?.some(x=>x.instructors)));
 if(!links.length)return;
 const bar=el('div',undefined,'row');
 for(const [act,label] of links){const b=button(label,async()=>{if(!discard())return;page=act;setMobileMenu(false);await render()});b.dataset.contextAction=act;bar.append(b)}
 $('content').prepend(bar);
}
function rememberPage(){
 const state={lc81Page:page};
 if(!navigationStarted||historyReplay){history.replaceState(state,'');navigationStarted=true;historyReplay=false}
 else if(history.state?.lc81Page!==page)history.pushState(state,'');
}
window.addEventListener('popstate',e=>{
 if(!user)return;
 const target=e.state?.lc81Page;
 if(!target||target===page)return;
 if(busy||document.documentElement.classList.contains('lc81-access-check')||!discard()){
  history.pushState({lc81Page:page},'');return;
 }
 historyReplay=true;activeWorkspace='';page=target;void run(()=>render());
});
function setMobileMenu(open,returnFocus=false){
 $('nav').classList.toggle('lc53-menu-open',open);$('menu').setAttribute('aria-expanded',String(open));
 if(returnFocus&&$('menu').getClientRects().length)$('menu').focus();
}
function navButton(act,available){
 const n=button(titleFor(act),async()=>{
  if(!discard())return;
  const mobile=$('nav').classList.contains('lc53-menu-open');page=act;setMobileMenu(false);
  await render();
  if(mobile&&user){const h=$('page-heading').querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true})}}
 },'nav');
 n.dataset.action=act;n.disabled=busy||checking||document.documentElement.classList.contains('lc81-access-check');return n;
}
async function firstSetupPanel(){
 if(user.first_setup==='verification')return panel('Вход первого ответственного подтверждён',el('p','Вход зарегистрирован сервером. Выйдите и вернитесь к техническому входу, чтобы проверить остальных ответственных и завершить мастер. Рабочие разделы откроются после закрытия.'));
 const d=await api('lc9/first-setup'),n=panel('Первичная настройка',el('p','Одноразовый мастер новой базы. Технический вход не получает рабочие роли; после закрытия он перестанет действовать.'));
 if(d.phase==='configured'){
  n.append(el('h3',d.enterprise.name+' · '+d.unit.name),table(['Сотрудник','Логин','Полномочия','Проверка входа'],d.roster.map(r=>[r.display_name,r.login,r.grants.map(g=>(d.roles.find(p=>p.key===g.key)?.name||g.key)+' · '+(g.unit_id===d.site?'Предприятие':d.unit.name)+(g.effective?'':' (недействует)')).join('; '),r.password_change_required?'Требуется смена временного пароля':r.login_verified?'Подтверждён':'Требуется повторный вход'])),el('p',d.independent?'Есть разные заявитель и согласующий.':'Назначьте другого согласующего или руководителя подразделения.'),el('p','Каждый ответственный должен войти самостоятельно, сменить выданный временный пароль на личный и повторно войти. Затем вернитесь сюда. Только повторный вход после смены пароля засчитывается. Пароли не отображаются и не выдаются повторно.'),button('Обновить проверку входов',render));
  const reset=el('details');reset.append(el('summary','Сбросить пароль первого ответственного'),el('p','Только пока мастер не закрыт. Прежний вход и подтверждение этого ответственного будут аннулированы.'),form([select('account_id','Ответственный',d.roster.map(r=>[r.account_id,r.display_name+' · '+r.login])),input('password','Новый пароль (не менее 12 байт)','password'),check('confirmed','Подтверждаю сброс начального пароля')],'Сбросить начальный пароль',async f=>{
   if(!f.elements.namedItem('confirmed').checked)throw Error('Подтвердите сброс');const r=d.roster.find(r=>r.account_id===value(f,'account_id'));
   await api('lc9/first-setup/reset',{account_id:r.account_id,expected_revision:r.credential_revision,password:value(f,'password'),confirmed:true});f.reset();f.lcResetForm?.();note('Выдан новый временный пароль. Ответственный должен сменить его и повторно войти.');await render();
  }));n.append(reset);
  if(d.can_close)n.append(form([check('confirmed','Проверены все входы, роли и области. Закрыть мастер навсегда.')],'Завершить первичную настройку',async f=>{
   if(!f.elements.namedItem('confirmed').checked)throw Error('Подтвердите закрытие');
   await api('lc9/first-setup/finish',{expected_revision:d.rev,confirmed:true});f.lcResetForm?.();showLogin();note('Первичная настройка завершена. Войдите под своим рабочим логином.');
  }));
  return n;
 }
 const fields=[input('enterprise_code','Код предприятия'),input('enterprise_name','Название предприятия'),input('unit_code','Код подразделения'),input('unit_name','Название подразделения'),select('unit_kind','Тип подразделения',[['Цех','Цех'],['Участок','Участок'],['Служба','Служба'],['Группа','Группа']]),select('unit_branch','Ветка',[['production','Производство'],['commercial','Коммерческая служба'],['shared','Общая служба']])],people=el('div'),rows=[];
 const addPerson=()=>{
  const i=rows.length;if(i>=4)return;
  const p=el('fieldset');p.append(el('legend','Ответственный '+(i+1)),input('code_'+i,'Табельный номер'),input('name_'+i,'ФИО'),input('login_'+i,'Логин'),input('pass_'+i,'Временный пароль (не менее 12 байт)','password'));
  for(const role of d.roles)p.append(check('role_'+i+'_'+role.key,role.name+(role.key==='unit_head'?' · подразделение':' · предприятие')));
  rows.push(p);people.append(p);
  add.disabled=rows.length>=4;
 };
 const add=button('Добавить отдельного ответственного',()=>{addPerson();remove.disabled=rows.length<=2});
 const remove=button('Убрать последнего ответственного',()=>{if(rows.length<=2)return;rows.pop().remove();add.disabled=false;remove.disabled=rows.length<=2});
 addPerson();addPerson();remove.disabled=true;
 const request_id=crypto.randomUUID(),review=el('div');
 const f=form([...fields,people,add,remove],'Проверить план настройки',async f=>{
  const plan={request_id,expected_revision:d.rev,enterprise:{code:value(f,'enterprise_code'),name:value(f,'enterprise_name')},unit:{code:value(f,'unit_code'),name:value(f,'unit_name'),kind:value(f,'unit_kind'),branch:value(f,'unit_branch')},people:rows.map((_,i)=>({employee_code:value(f,'code_'+i),display_name:value(f,'name_'+i),login:value(f,'login_'+i),password:value(f,'pass_'+i),roles:d.roles.filter(r=>f.elements.namedItem('role_'+i+'_'+r.key).checked).map(r=>r.key)}))};
  const preview=await api('lc9/first-setup/preview',plan);
  const summary=table(['Сотрудник','Логин','Роль и область'],preview.people.map(p=>[p.display_name,p.login,p.roles.map(k=>{const r=preview.roles.find(x=>x.key===k);return r.name+' · '+(r.scope==='unit'?preview.unit.name:preview.enterprise.name)+' · версия '+r.revision}).join('; ')]));
  const rights=el('details');rights.append(el('summary','Просмотреть точные права выбранных ролей'));
  for(const role of preview.roles.filter(r=>preview.people.some(p=>p.roles.includes(r.key)))){const ul=el('ul');for(const k of role.permissions)ul.append(el('li',actionLabels[k]||k));rights.append(el('h3',role.name),ul)}
  const confirmation=check('setup_confirm','Подтверждаю карточки, входы, версии ролей и области');
  review.replaceChildren(panel('Проверьте первые назначения',el('p',preview.enterprise.name+' → '+preview.unit.name),summary,rights,confirmation,button('Создать первых ответственных',async()=>{
   if(!confirmation.querySelector('input').checked)throw Error('Подтвердите план');
   // Changes made after preview require a fresh preview.
   const now=rows.map((_,i)=>({employee_code:value(f,'code_'+i),display_name:value(f,'name_'+i),login:value(f,'login_'+i),password:value(f,'pass_'+i),roles:d.roles.filter(r=>f.elements.namedItem('role_'+i+'_'+r.key).checked).map(r=>r.key)}));
   if(JSON.stringify(now)!==JSON.stringify(plan.people)||['enterprise_code','enterprise_name','unit_code','unit_name','unit_kind','unit_branch'].some((k,i)=>value(f,k)!==[plan.enterprise.code,plan.enterprise.name,plan.unit.code,plan.unit.name,plan.unit.kind,plan.unit.branch][i]))throw Error('Данные изменились. Повторите проверку плана.');
   await api('lc9/first-setup/configure',{plan,confirmation:preview.confirmation,confirmed:true});f.reset();f.lcResetForm?.();note('Первые ответственные созданы. Проверьте их входы.');await render();
  },'primary')));
 });
 n.append(el('p','Укажите не менее двух разных людей. При совмещении отметьте несколько ролей в одной карточке. Начальное кадровое назначение: дневной график 5/2, без смены. Импорт XLSX не требуется.'),f,review);return n;
}
async function shiftMatrixPanel(grantId,onBack,page=0){
 const d=await api('lc9/shift-matrix-candidates?'+new URLSearchParams({grant_id:grantId,page:String(page)})),root=el('div');
 const refresh=async(next=0)=>{if(!root.isConnected)return;const n=await shiftMatrixPanel(grantId,onBack,next);root.replaceWith(n);refreshIndicator()};
 root.append(panel('Подбор обучения из матрицы смены',button('← Планы смены',onBack),el('p','Только подтверждённый состав выбранной смены, актуальные требования и СОП. Неоценённое не равно нулю. Выберите сотрудников с одинаковой операцией, целью и методикой, затем укажите инструктора. Из другой смены доступны только имена действующих инструкторов этой операции своего подразделения, без их карточек.','muted')));
 if(d.matrix_id){
  root.append(panel('Подтверждённый месячный лист · '+d.month+' · v'+d.version,el('p','Готово: '+d.counts.ready+' · Открыто обучение: '+d.counts.assigned+' · Конфликты: '+d.counts.conflict+' · Требуют уточнения: '+d.counts.review+' · Общие навыки: '+d.counts.general+' · Н/П: '+d.counts.excluded)));
  const blocked=d.items.filter(r=>r.status!=='ready');
  if(blocked.length)root.append(panel('Требуют проверки / уже назначены',table(['Сотрудник','Компетенция','Факт','Цель','Основание'],blocked.map(r=>[r.trainee,r.skill,r.actual??'Не подтверждено',r.target_level??'—',r.reason]))));
 }
 const by=new Map();for(const r of d.items){if(r.status&&r.status!=='ready')continue;const k=JSON.stringify([r.operation_id,r.skill_id,r.scale_id,r.revision_id,r.target_level]);if(!by.has(k))by.set(k,[]);by.get(k).push(r)}
 for(const rs of by.values()){
  const first=rs[0];
  const choices=table(['Выбор','Сотрудник','Факт','Цель','Основание'],rs.map((r,i)=>[check('row_'+i,'Включить'),r.trainee,r.actual??'Не подтверждено',r.target_level,r.reason]));
  root.append(panel(first.operation+' · '+first.skill,el('p',first.sop,'muted'),form([choices],'Подготовить назначения',async f=>{
   const selected=rs.filter((r,i)=>f.elements.namedItem('row_'+i).checked);
   if(!selected.length)throw Error('Выберите сотрудников');
   f.lcResetForm?.();
   const editor=el('div');root.replaceChildren(button('← Подбор из матрицы',async()=>{if(discard())await refresh(d.page)}),editor);
   await trainingUI.shiftMatrixAssignmentEditor(editor,grantId,selected,()=>refresh(d.page));
  })));
 }
 if(!by.size)root.append(panel('Нет новых кандидатов',el('p','Проверьте требования, открытые назначения, организационные связи и действующие редакции СОП.')));
 const nav=el('div',undefined,'row');nav.append(el('span',(d.matrix_id?'Потребностей и конфликтов: ':'Кандидатов: ')+d.total+' · страница '+(d.page+1)));
 if(d.page>0)nav.append(button('Назад',async()=>{if(discard())await refresh(d.page-1)}));
 if((d.page+1)*d.page_size<d.total)nav.append(button('Далее',async()=>{if(discard())await refresh(d.page+1)}));
 root.append(nav);return root;
}
async function shiftProductionPlansPanel(grantId,from,to,onBack){
 const data=await api('lc9/shift-plans?'+new URLSearchParams({grant_id:grantId})),root=el('div');
 const refresh=async()=>{if(!root.isConnected)return;const next=await shiftProductionPlansPanel(grantId,from,to,onBack);root.replaceWith(next);refreshIndicator()};
 root.append(panel('Планы производственного обучения смены',button('← Моя смена',onBack),button('Подобрать из матрицы смены',async()=>{if(!discard())return;const n=await shiftMatrixPanel(grantId,async()=>{if(!discard())return;const p=await shiftProductionPlansPanel(grantId,from,to,onBack);root.replaceChildren(p);refreshIndicator()});root.replaceChildren(n)},'primary'),el('p',(data.scope==='substitute'?'Временное замещение · ':'Собственная смена · ')+'Составы из существующих назначений. Подпись доступна только назначенному непосредственному руководителю или его уполномоченному заместителю; руководитель подразделения согласует отдельно.','muted')));
 const tableRows=rs=>rs.map(t=>[t.trainee,t.operation,t.instructor||'Не раскрывается',t.assigned_on,t.due_on,t.target_level??'—']);
 const headers=['Обучаемый','Операция','Инструктор','Начало','Срок','Цель'];
 if(data.candidates.length){
  const by=new Map();for(const t of data.candidates){if(!by.has(t.scope.key))by.set(t.scope.key,[]);by.get(t.scope.key).push(t)}
  for(const rs of by.values()){
   const name=rs[0].scope.responsible||'Назначенный руководитель',title=input('title','Название состава'),start=input('from','Начало периода','date'),end=input('to','Конец периода','date');
   start.querySelector('input').value=rs.reduce((v,t)=>t.assigned_on<v?t.assigned_on:v,from||data.day);
   end.querySelector('input').value=rs.reduce((v,t)=>t.assigned_on>v?t.assigned_on:v,to||data.day);
   const fields=table(['Выбор',...headers],tableRows(rs).map((row,i)=>[check('row_'+i,'Включить'),...row]));
   root.append(panel('Подготовить состав · '+name,form([title,start,end,fields],'Сохранить состав',async f=>{
    const rows=rs.flatMap((t,i)=>f.elements.namedItem('row_'+i).checked?[{id:t.id,rev:t.rev}]:[]);
    await api('lc9/shift-plan-create',{grant_id:grantId,plan:{title:value(f,'title'),from:value(f,'from'),to:value(f,'to'),rows}});f.lcResetForm?.();note('Состав плана сохранён');await refresh();
   })));
  }
 }else root.append(panel('Подготовка состава',el('p','Нет свободных доступных назначений для включения в план.')));
 if(data.blocked.length)root.append(panel('Требуется настройка оргсвязей',table(['Сотрудник','Операция','Причина'],data.blocked.map(t=>[t.trainee,t.operation,t.reason]))));
 for(const p of data.plans){
  const v=p.votes.responsible,box=panel(p.title,el('p',p.from+' — '+p.to+' · '+({draft:'На согласовании',approved:'Согласован',stale:'Состав или полномочия изменились'}[p.status])),table(headers,tableRows(p.rows)),el('p','Непосредственный руководитель: '+(v.done?'Подтверждено '+v.day:'Ожидается')),el('p','Руководитель подразделения: '+(p.votes.head.done?'Подтверждено '+p.votes.head.day:'Ожидается')));
  if(v.can)box.append(form([input('note','Примечание','text',false)],'Согласовать состав своей смены',async f=>{await api('lc9/shift-plan-approve',{grant_id:grantId,id:p.id,note:value(f,'note')});f.lcResetForm?.();note('Первое согласование зарегистрировано');await refresh()}));
  root.append(box);
 }
 return root;
}
async function shiftWorkspacePanel(fixedGrantId=null,assignedGrantId=null,viewKey=null){
 const root=el('div'),query={grant_id:fixedGrantId||assignedGrantId||'',from:'',to:'',training_page:0,task_page:0,calendar_page:0,person_page:0,skill_page:0};
 const states={planned:'Запланировано',in_progress:'В работе',completed:'Завершено',cancelled:'Отменено',open:'Открыто',implemented:'Ожидает проверки',verified:'Проверено',ineffective:'Неэффективно',done:'Выполнено',needs_replan:'Требуется перепланирование'};
 const types={training:'Срок обучения',lesson:'Занятие TWI',observation:'Контрольное наблюдение',observation_fact:'Наблюдение · факт',observation_due:'Срок наблюдения · без даты',task:'Мероприятие',audit:'Аудит L1',practical:'Практическая оценка',self_eval:'Самооценка'};
 const label=(x)=>states[x]||x;
 const civil=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('.'):v??'—';
 const shownDate=(v,t=null)=>{if(!v)return 'Не назначена';const n=el('time',civil(v),'lc9-shift-date');n.dateTime=v;if(t)n.append(el('span',' · '+t,'lc9-shift-date-clock'));return n};
 const get=()=>api('lc9/shift-workspace?'+new URLSearchParams(Object.entries(query).map(([k,v])=>[k,String(v)])));
 let d=await get();
 if(viewKey==='analytics'){query.from=d.day.slice(0,4)+'-'+String(Math.floor((Number(d.day.slice(5,7))-1)/3)*3+1).padStart(2,'0')+'-01';query.to=d.day;d=await get()}
 const reset=()=>{for(const k of ['training_page','task_page','calendar_page','person_page','skill_page'])query[k]=0};
 async function reload(){d=await get();draw();refreshIndicator()}
 function pager(p,k){
  const n=el('div',undefined,'row');n.append(el('span','Показано '+(p.total?p.page*p.size+1:0)+'–'+Math.min(p.total,(p.page+1)*p.size)+' из '+p.total));
  const prev=button('Назад',async()=>{query[k]=p.page-1;await reload()}),next=button('Далее',async()=>{query[k]=p.page+1;await reload()});
  prev.disabled=p.page===0;next.disabled=(p.page+1)*p.size>=p.total;n.append(prev,next);return n;
 }
 function draw(){
  Object.assign(query,{grant_id:d.scope.grant_id,from:d.from,to:d.to,training_page:d.training.page,task_page:d.tasks.page,calendar_page:d.calendar.page,person_page:d.matrix.people.page,skill_page:d.matrix.skills.page});
  const scope=select('grant_id','Смена',d.grants.filter(g=>!fixedGrantId||g.grant_id===fixedGrantId).map(g=>[g.grant_id,g.unit+' · '+g.shift+(g.basis==='substitute'?' · замещение':'')]));
  scope.querySelector('select').value=query.grant_id;
  const from=input('from','Сроки с','date'),to=input('to','По','date');from.querySelector('input').value=d.from;to.querySelector('input').value=d.to;
  const filter=form([scope,from,to],'Показать',async f=>{query.grant_id=value(f,'grant_id');query.from=value(f,'from');query.to=value(f,'to');reset();f.lcResetForm?.();await reload()});
  const kpis=[['Сотрудников в смене',d.totals.people],['Открытые мероприятия',d.totals.tasks_open],['Просроченные мероприятия',d.totals.tasks_overdue],['Событий со сроком сегодня',d.totals.calendar_today],['Известные дефициты',d.totals.competency_gaps],['Цели без сопоставимой оценки',d.totals.competency_unconfirmed]];
  const cards=el('div',undefined,'lc81-grid');for(const [k,v] of kpis)cards.append(panel(k,el('strong',v)));
  const list=(p,k,headers,mapper)=>[p.total?table(headers,p.items.map(mapper)):el('p','Нет доступных записей в периоде.','empty'),pager(p,k)];
  const matrix=d.matrix,rows=matrix.people.items.map((p,i)=>[p.display_name,(p.position||'—')+(p.in_sheet===false?' · вне утверждённого листа':''),...matrix.cells[i].map((c,j)=>{
   const n=el('div');n.dataset.shiftCell=p.id+':'+matrix.skills.items[j].id;n.dataset.actual=c.actual??'';n.dataset.target=c.target??'';n.dataset.state=c.state;
   if(c.state==='not_applicable')n.append(el('strong','Н/П'));else if(c.state==='conflict')n.append(el('strong','Конфликт применимости'),el('p',(c.actual??'—')+' / '+(c.target??'—'),'muted'));
   else if(c.actual===null&&c.target===null)n.append(el('span','—'));
   else n.append(el('strong',(c.actual??'—')+' / '+(c.target??'—')),el('p',c.gap===true?'Дефицит':c.state==='not_comparable'?'Несопоставимая оценка':c.actual===null?'Нет доступной оценки':'Подтверждённый факт','muted'));
   if(c.admission)n.append(el('p','Допуск: '+c.admission));return n;
  })]);
  const planButton=d.scope.can_plan?button('Подготовить / согласовать план смены',async()=>{if(!discard())return;const p=await shiftProductionPlansPanel(d.scope.grant_id,d.from,d.to,async()=>{if(discard())await reload()});root.replaceChildren(p)},'primary'):el('span');
  root.classList.add('lc9-ux-dash','exec-dash','compact-dash');root.dataset.uxShift='';
  const hero=el('section','','dash-top exec-hero'),intro=el('div'),stats=el('div','','exec-kpis'),detail=el('div'),filters=el('div');
  intro.append(el('span','Состояние на '+d.day,'dash-eyebrow'),el('h2','Моя смена · '+d.scope.unit+' · '+d.scope.shift),el('p',d.scope.basis==='substitute'?'Временное замещение':'Собственная смена'));
  const showRows=async(key,title,record=null)=>{
   if(!discard())return;
   const fresh=await get(),list=key.startsWith('day:')?fresh.dashboard.week.find(x=>x.date===key.slice(4))?.items:fresh.dashboard[key];
   if(!list){detail.replaceChildren(panel(title,el('p','Нет данных в выбранном периоде.')));return}
   const same=(x,y)=>['id','kind','date','time','person_id','title'].every(k=>x[k]===y[k]);
   const selected=record?list.filter(x=>same(x,record)):list;
   detail.replaceChildren(panel(title,selected.length?table(['Сотрудник','Запись','Дата','Состояние'],selected.map(x=>[x.person,x.title||x.operation,x.date||x.lesson_date||x.due_on,label(x.state)+(x.overdue?' · просрочено':'')])):el('p',record?'Исходная запись изменилась. Обновите сводку.':'Нет записей.')));
   if(detail.isConnected)detail.scrollIntoView({block:'nearest'});
  };
  for(const [key,title] of [['late','Просрочено'],['soon','В ближайшие 7 дней'],['actual','Проведено к дате']]){
   const rows=d.dashboard[key],b=button('',()=>showRows(key,title),'exec-kpi');b.disabled=rows===null;b.dataset.count=rows?.length??'';b.append(el('span',title,'exec-kpi-label'),el('strong',rows?.length??'—'));stats.append(b);
  }
  filters.hidden=true;filters.append(filter);const toggle=button('Область и период',()=>{filters.hidden=!filters.hidden;toggle.setAttribute('aria-expanded',String(!filters.hidden))},'dash-filter-toggle');toggle.setAttribute('aria-expanded','false');
  hero.append(intro,toggle,filters,stats);
  const grid=el('div','','compact-main'),main=el('div','','compact-primary'),side=el('div','','compact-side');grid.append(main,side);
  const queue=panel('Что требует внимания');queue.classList.add('dash-panel','exec-queue');
  const pending=[...(d.dashboard.late||[]).map(r=>['late',r]),...(d.dashboard.soon||[]).map(r=>['soon',r])];
  for(const [key,r] of pending.slice(0,4)){const b=button('',()=>showRows(key,r.title,r),'exec-q-row'),name=el('span','','exec-q-main'),tag=el('span','','exec-q-tag');name.append(el('strong',r.title),el('small',r.person+' · '+(types[r.kind]||r.kind)));tag.append(el('span',r.overdue?'Просрочено':'Предстоит','dash-pill '+(r.overdue?'urgent':'')),el('small',r.date));b.append(name,tag);queue.append(b)}
  if(!pending.length)queue.append(el('p',d.dashboard.late===null||d.dashboard.soon===null?'Нет полной выборки сроков.':'Нет срочных записей в доступной выборке.','muted'));
  const tracker=el('section','','tremor-tracker'),days=el('div','','tremor-tracker-grid');tracker.append(el('h3','Сроки на 7 дней'),days);
  for(const w of d.dashboard.week){
   const b=button('',()=>showRows('day:'+w.date,'Сроки на '+w.date),'tremor-day');b.dataset.shiftDay=w.date;b.dataset.count=w.items?.length??'';b.disabled=w.items===null||w.items.length===0;b.classList.toggle('has-work',!!w.items?.length);
   b.append(el('small',w.date===d.day?'Сегодня':w.date.slice(8)+'.'+w.date.slice(5,7)),el('strong',w.items?.length??'—'));b.setAttribute('aria-label',w.date+': '+(w.items?.length??'Нет данных'));days.append(b);
  }
  queue.append(tracker);
  side.append(queue);
  const plan=panel('План и факт обучения к дате');plan.classList.add('dash-panel');
  const count=d.dashboard.cut?.length,done=d.dashboard.actual?.length;
  if(count===undefined||done===undefined)plan.append(el('p','Нет полной выборки текущего месяца.','muted'));
  else{const b=button(count?done+' из '+count:'Нет плана к дате',()=>showRows('cut','План к дате'),'exec-chart-row'),track=el('span','','exec-chart-track tremor-paired-track');if(count){const pp=el('i','','tremor-paired-plan'),ff=el('i','','tremor-paired-actual');pp.style.width='100%';ff.style.width=100*done/count+'%';track.append(pp,ff);b.append(track)}plan.append(b,button('Факт · '+done,()=>showRows('actual','Проведённые занятия'),'dash-all'))}
  const future=d.dashboard.future?.length,b=button('Предстоит в этом месяце: '+(future??'Нет данных'),()=>showRows('future','Будущие назначения месяца'),'exec-future');b.dataset.shiftFuture='';b.dataset.count=future??'';b.disabled=future===undefined;plan.append(b);
  plan.append(el('p','Плановая дата занятия или срок обучения. Факт — проведение вводной части.','muted'),planButton,button('Утверждённые месячные матрицы смены',()=>trainingUI.scopedMatrixPanel(root,'shift',d.scope.grant_id,()=>reload())));main.append(plan);
  const activity=centerUI.trainingActivityPanel(d.training_activity,'Обучение по СОП · моя смена',el('div'),viewKey==='analytics');
  const trainingPanel=panel('Производственное обучение',...list(d.training,'training_page',['Сотрудник','Операция / редакция','Инструктор','Срок','Дата занятия','Состояние','Цель'],t=>[t.person,t.operation+' · ред. '+t.revision+(t.revision_state!=='effective'?' · прежняя':''),t.instructor||'Не раскрывается',shownDate(t.date),shownDate(t.lesson_date,t.lesson_time),label(t.state)+(t.approved?'':' · без согласования')+(t.overdue?' · просрочено':'')+(t.participation_pending?' · ожидает подтверждения участия':'')+(t.observations_open?' · наблюдений открыто '+t.observations_open:''),t.target??'—']));
  const tasksPanel=panel('Задачи и мероприятия',...list(d.tasks,'task_page',['Исполнитель','Мероприятие','Срок','Состояние'],t=>[t.person,t.title,shownDate(t.date),label(t.state)+(t.overdue?' · просрочено':'')]));
  const calendarPanel=panel('Календарь смены',...list(d.calendar,'calendar_page',['Дата','Вид','Сотрудник','Событие','Состояние'],t=>[shownDate(t.date,t.time),types[t.kind],t.person,t.title.replace(/ · факт (\d{4}-\d{2}-\d{2})$/,(m,v)=>' · факт '+civil(v)),label(t.state)+(t.overdue?' · просрочено':'')]));
  const basis=matrix.basis,summary=el('div','','lc81-grid lc9-shift-matrix-summary');summary.dataset.shiftMatrixBasis=basis.kind;
  for(const [k,title] of [['required','Целей'],['met','Достигнуто'],['gaps','Дефицит'],['unconfirmed','Без сопоставимой оценки'],['conflicts','Конфликт применимости'],['excluded','Н/П']]){const n=el('strong',basis[k]);n.dataset.shiftMatrixMetric=k;n.dataset.value=basis[k];summary.append(panel(title,n))}
  const coverage=panel('Квалификационное покрытие смены',el('p','Квалификационный резерв не означает доступную подмену. Доступность по графику не проверена.','muted'));coverage.dataset.shiftCoverage='';
  const metric=(r,k)=>{const n=el('span',r[k]);n.dataset.coverageMetric=k;n.dataset.value=r[k];return n};
  coverage.append(d.qualification_coverage.length?table(['Навык / смена','Минимум','Подтверждённый уровень','С допуском','Без оценки','Недостача','Резерв'],d.qualification_coverage.map(r=>{const label=el('span',r.label);label.dataset.coverageKey=r.key;return [label,...['minimum','competent','qualified','unconfirmed','qualification_shortfall','qualification_reserve'].map(k=>metric(r,k))]})):el('p','Нормы покрытия этой смены не зарегистрированы. Готовность не рассчитана.','muted'));
  const shiftSheet=matrix.skills.total?table(['Сотрудник','Должность',...matrix.skills.items.map(s=>s.name)],rows,{wide:true}):null;
  if(shiftSheet){shiftSheet.classList.add('lc9-shift-worksheet');shiftSheet.dataset.shiftMatrixTable='';shiftSheet.style.setProperty('--lc9-shift-columns',String(matrix.skills.items.length+1));}
  const matrixPanel=panel('Матрица компетенций смены',el('p',basis.kind==='monthly'?'Утверждённый лист текущего месяца · v'+basis.version+' · в листе '+basis.in_sheet+' из '+basis.people+' сотрудников смены':'Нет утверждённого листа текущего месяца. Показаны требования профессий.','muted'),summary,el('p','Срез на '+civil(d.day),'muted'),el('p','В ячейке: подтверждённый факт / целевой уровень. Пустая ячейка не равна нулю. Допуск показан отдельно.','muted'),shiftSheet||el('p','Нет доступных требований или подтверждённых оценок.','empty'),pager(matrix.people,'person_page'),pager(matrix.skills,'skill_page'),coverage);
  if(!viewKey){root.replaceChildren(hero,grid,detail,cards,activity,trainingPanel,tasksPanel,calendarPanel,matrixPanel);return}
  if(viewKey==='analytics'){
   const heading=panel('Аналитика смены',el('p',d.scope.unit+' · '+d.scope.shift+(d.scope.basis==='substitute'?' · замещение':''),'lc9-analysis-question'),filter);
   const area=el('section','','lc9-analysis-workspace'),nav=el('div','','lc9-analysis-nav'),body=el('div','','lc9-analysis-body');
   area.dataset.lc9ShiftAnalytics='';nav.setAttribute('aria-label','Разделы аналитики смены');
   const matrixLink=button('Открыть матрицу своей смены',async()=>{if(!discard())return;root.replaceChildren(await shiftWorkspacePanel(fixedGrantId,d.scope.grant_id,'matrix'));});
   const skills=panel('Что мешает покрытию смены',el('p','Текущая проверка на '+civil(d.day)+', не исторический ряд.','muted'),summary,coverage,matrixLink);
   for(const [id,title,n] of [['training','Обучение',activity],['skills','Компетенции',skills]]){
    const b=button(title,()=>{if(!discard())return;for(const x of nav.children)x.setAttribute('aria-pressed',String(x===b));body.replaceChildren(n)},'lc9-analysis-tab');b.dataset.topic=id;b.setAttribute('aria-pressed',String(id==='training'));nav.append(b);
   }
   body.append(activity);area.append(nav,body);root.dataset.scopedWorkView='analytics';
   root.classList.add('lc9-ux-analytics');root.replaceChildren(heading,area);return;
  }
  const pages={calendar:calendarPanel,training:trainingPanel,tasks:tasksPanel,matrix:matrixPanel,analytics:activity,people:panel('Сотрудники смены',...list(matrix.people,'person_page',['Сотрудник','Табельный номер','Должность'],p=>[p.display_name,p.employee_code,p.position||'—']))};
  const heading=panel('Закреплённая смена',el('p',d.scope.unit+' · '+d.scope.shift+(d.scope.basis==='substitute'?' · замещение':'')),filter);heading.classList.add('lc9-shift-narrow-filters');
  const back=button('← Моя смена',async()=>{if(discard()){page='lc9.shift.read';await render()}});
  if(viewKey==='training')trainingPanel.prepend(planButton);
  if(viewKey==='matrix')matrixPanel.prepend(button('Утверждённые месячные матрицы смены',()=>trainingUI.scopedMatrixPanel(root,'shift',d.scope.grant_id,()=>reload())));
  if(viewKey==='tasks')tasksPanel.prepend(el('p','Только разрешённая сводка смены. Исполнение личного поручения — в «Моём плане».','muted'));
  if(viewKey==='calendar')calendarPanel.prepend(el('p','Сроки и занятия имеют самостоятельные исходные записи. Здесь только рабочая область смены.','muted'));
  root.dataset.scopedWorkView=viewKey;root.replaceChildren(heading,back,pages[viewKey]||panel('Раздел недоступен'));
 }
 draw();return root;
}
// Original admin summary layout; reference scope excludes staff and workplaces.
function referenceDashboard(d,directory){
 const root=el('div','','lc9-ux-dash exec-dash compact-dash admin-dash');root.dataset.adminKind='referenceAdmin';
 const hero=el('section','','dash-top exec-hero'),intro=el('div'),stats=el('div','','exec-kpis'),q=d.reference_quality;
 intro.append(el('span','Состояние на '+d.day,'dash-eyebrow'),el('h2','Качество справочников'),el('p','Подразделения, смены, профессии, должности и организационные связи'));
 const grid=el('div','','admin-grid'),queue=panel('Что проверить в справочниках'),context=panel('Состояние справочников'),editor=el('div');queue.classList.add('dash-panel');context.classList.add('dash-panel');
 const blocking=el('section'),duplicates=el('section'),imports=el('section');
 blocking.dataset.referenceQuality='blocking';duplicates.dataset.referenceQuality='duplicates';imports.dataset.referenceQuality='imports';
 for(const [key,title,count,target] of [['blocking','Мешают назначениям',q?.blocking?.length??null,blocking],['duplicates','Возможные дубли',q?.duplicates?.length??null,duplicates],['imports','Отклонённые импорты',null,imports]]){
  const b=button('',()=>target.scrollIntoView({block:'start'}),'exec-kpi');b.disabled=count===null;b.dataset.referenceKpi=key;b.dataset.count=count??'';
  b.append(el('span',title,'exec-kpi-label'),el('strong',count??'—'));b.setAttribute('aria-label',title+': '+(count===null?'Нет доступных данных':count));stats.append(b);
 }
 hero.append(intro,stats);
 blocking.append(el('h3','Блокирующие основания в доступных справочниках'));
 for(const item of q?.blocking||[]){
  const b=button('',()=>organisationUI.open(editor,{tab:item.kind==='branch'?'branches':'shifts',unit_id:item.unit_id}),'admin-queue-row'),name=el('span','','admin-record-name');
  b.dataset.referenceIssue=item.key;name.append(el('strong',item.label),el('small',item.reason));b.append(name,el('span','Проверить','dash-pill'));blocking.append(b);
 }
 if(!q?.blocking?.length)blocking.append(el('p',q?'В доступных подразделениях и связях смен таких оснований нет.':'Нет доступных данных.','muted'));
 blocking.append(el('p','Кадровые назначения, графики сотрудников и их ошибки не раскрываются этому профилю.','muted'));
 duplicates.append(el('h3','Возможные дубли'),el('p','Совпадение нормализованного названия в одном справочнике или области — повод для проверки, не доказанный дубль.','muted'));
 for(const item of q?.duplicates||[]){
  const open=async()=>{if(!discard())return;if(item.kind==='profession'||item.kind==='position'){page=item.kind+'.read';await render()}else await organisationUI.open(editor,{tab:item.kind==='shift'?'shifts':'branches',unit_id:item.unit_id})};
  const b=button('',open,'admin-queue-row'),name=el('span','','admin-record-name');b.dataset.referenceIssue=item.key;
  name.append(el('strong',item.label),el('small',item.scope+' · '+item.members.map(x=>x.code+' — '+x.name).join('; ')));b.append(name,el('span','Сравнить','dash-pill'));duplicates.append(b);
 }
 if(!q?.duplicates?.length)duplicates.append(el('p',q?'В проверенной доступной части совпадений нет.':'Нет доступных данных.','muted'));
 if(q?.missing_catalogs?.length)duplicates.append(el('p','Нет полной выборки: '+q.missing_catalogs.join(', ')+'.','muted'));
 imports.append(el('h3','Отклонённые импорты и история'),el('p','Нет доступных данных: предпросмотр XLSX возвращает ошибки строк, но отклонённые попытки не сохраняются в доступном журнале. История успешного импорта не является историей отклонений.','muted'));
 queue.append(blocking,duplicates,imports);
 for(const [title,count,tab] of [['Подразделения',d.units.length,'branches'],['Смены',d.shifts.length,'shifts'],['Связи подразделений и смен',d.shift_units.length,'shifts']]){const b=button('',()=>organisationUI.open(editor,{tab}),'admin-context-row');b.append(el('strong',title),el('span',count,'dash-pill'));context.append(b)}
 const history=[...d.branches.map(r=>({id:r.id,unit_id:r.unit_id,date:r.changed_at,label:'Классификация ветки · версия '+r.rev})),...d.closures.filter(r=>r.kind==='shift').flatMap(r=>{const link=d.shift_units.find(x=>x.id===r.link_id);return link?[{id:r.id,unit_id:link.unit_id,date:r.changed_at,label:'Завершение связи со сменой · версия '+r.rev}]:[]})].filter(r=>d.units.some(x=>x.id===r.unit_id)).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
 context.append(el('h3','Последние изменения связей'));
 for(const r of history.slice(0,3)){const b=button('',()=>organisationUI.open(editor,{tab:'history',unit_id:r.unit_id,record_id:r.id}),'admin-context-row'),name=el('span','','admin-record-name');name.append(el('strong',r.label),el('small',d.units.find(x=>x.id===r.unit_id).name+' · '+r.date.slice(0,10)));b.append(name,el('span','История','dash-pill'));context.append(b)}
 if(!history.length)context.append(el('p','Нет записей в доступной истории связей.','muted'));
 context.append(el('p','ФИО автора и качество кадровых данных: нет отдельной разрешённой проекции.','muted'));
 grid.append(queue,context);
 const links=panel('Справочники и история');links.classList.add('dash-panel');links.dataset.referenceCatalogs='';const bar=el('div','','admin-links');bar.append(button('Подразделения и смены',()=>organisationUI.open(editor,{tab:'shifts'}),'admin-link'),button('Классификация веток',()=>organisationUI.open(editor,{tab:'branches'}),'admin-link'),button('Справочник подразделений',()=>directory.scrollIntoView({block:'start'}),'admin-link'),button('История справочных связей',()=>organisationUI.open(editor,{tab:'history'}),'admin-link'));for(const [act,label] of [['profession.read','Профессии'],['position.read','Должности'],['shift.read','Смены'],['import.view','Импорт XLSX']])if(user.workspace_actions.includes(act))bar.append(button(label,async()=>{if(discard()){page=act;await render()}},'admin-link'));links.append(bar);
 root.append(hero,grid,links,editor,directory);return root;
}
async function render(){
 const serial=++sequence,oldStatus=statusVersion,clearOldError=$('status').classList.contains('error')&&!saveFailed;let succeeded=false;checking=true;refreshIndicator();
 try{
  const fresh=await api('session');if(serial!==sequence)return;
  if(user&&user.access_stamp!==fresh.user.access_stamp){authGeneration++;closeProtectedViews();}
  if(user?.lc9_navigation?.dashboard_settings?.rev!==fresh.user.lc9_navigation?.dashboard_settings?.rev)activeWorkspace='';
  if(user?.first_setup==='verification'&&!fresh.user.first_setup){showUser(fresh.user);page=landingPage(fresh.user)}else user=fresh.user;
  if(user.password_change_required)recovery.clear();else recovery.configure(fresh.recovery,fresh.user.id);succeeded=true;
  const version=document.querySelector('.header-meta .version'),qa=fresh.mode==='LC8.1-QA';
  if(version){const sha=/^[a-f0-9]{40}$/.test(fresh.sourceCommit||'')?fresh.sourceCommit:null;version.textContent=(user.lc9?'LC9':'LC8.1')+(qa?' · QA':'')+(sha?' · '+sha.slice(0,7):'');version.title=sha?'Исходный коммит: '+sha:qa?'Испытательный контур':'Центр TWI'}
  const contour=document.querySelector('.main>.lc81-notice');if(contour)contour.hidden=!qa;
  document.title=qa?'Центр TWI — испытательный контур':'Центр TWI';
  if(user.password_change_required){$('nav').replaceChildren();$('nav').hidden=true;$('menu').hidden=true;$('page-heading').replaceChildren(el('h1','Безопасность учётной записи'));$('content').replaceChildren(requiredPasswordPanel());return}
  if(user.first_setup){$('nav').replaceChildren();$('nav').hidden=true;$('menu').hidden=true;$('page-heading').replaceChildren(el('h1','Первичная настройка'));const n=await firstSetupPanel();if(serial===sequence)$('content').replaceChildren(n);return}
  $('nav').hidden=false;$('menu').hidden=false;buildNav();rememberPage();$('content').replaceChildren(); // do not retain stale authorized rows
  if(isAdminPage(page)&&user.admin){if(page==='admin.notifications'){const v=await api('admin/notification-background');if(serial===sequence)$('content').replaceChildren(notificationAdminPanel(v));return}if(page==='admin.remark-routing'){const n=await remarkRoutingPanel();if(serial===sequence)$('content').replaceChildren(n);return}if(page==='admin.email'){const v=await api('admin/email');if(serial===sequence)$('content').replaceChildren(emailAdminPanel(v));return}const data=await api('admin');const templates=page==='admin.roles'?await templateUI.screen(data.people):null;if(serial===sequence)$('content').replaceChildren(...(templates?[templates]:[]),...adminPanel(data));return}
  if(!page){$('content').replaceChildren(activeWorkspace?panel('Рабочее пространство недоступно',el('p','Выбранное полномочие больше не действует. Выберите другое рабочее пространство или вернитесь к общим разделам.')):panel('Личное рабочее пространство',el('p','Вам пока не назначены права на рабочие разделы. Обратитесь к администратору.')));return}
  if(Object.hasOwn(lc9AdminPages,page)&&user.lc9_admin?.access){const methods={'lc9.admin.overview':'overview','lc9.admin.accounts':'accounts','lc9.access.manage':'access','lc9.admin.integrations':'integrations','lc9.admin.journal':'journal'},n=await consoleUI[methods[page]]();if(serial===sequence)$('content').replaceChildren(n);return}
  const scoped=scopedView(page);
  if(scoped){
   const assigned=assignedDashboard(page),fixed=scopedWorkspace()?.grant_id;
   const n=scoped.base==='lc9.shift.read'?await shiftWorkspacePanel(fixed,assigned?.grant_id,scoped.view):await centerUI.roleDashboard('leadership',fixed,assigned,scoped.view);
   if(serial===sequence)$('content').replaceChildren(n);return;
  }
  if(page==='lc9.shift.read'){const assigned=assignedDashboard(page);const n=assigned?.status==='unavailable'?panel('Кабинет не настроен',el('p','Назначенная смена больше недоступна. Обратитесь к администратору.')):await shiftWorkspacePanel(scopedWorkspace()?.grant_id,assigned?.grant_id);if(serial===sequence)$('content').replaceChildren(n);return}
  if(page==='lc9.leadership.read'){const n=await centerUI.roleDashboard('leadership',scopedWorkspace()?.grant_id,assignedDashboard(page));if(serial===sequence)$('content').replaceChildren(n);return}
  if(page==='lc9.access.request'){const n=await accessRequestUI.screen(false);if(serial===sequence)$('content').replaceChildren(n);return}
  if(page==='remarks.read'){await remarksUI.list($('content'));return;}
  if(page==='instruction.view'){
   const d=await api('resources?action=training.read');if(serial===sequence)$('content').replaceChildren(trainingUI.training(d.items,user,'instruction'));return;
  }
  if(page==='mentoring.view'){
   if(user.lc9&&user.role_dashboards?.some(x=>x.instructors)){const n=await centerUI.roleDashboard('instructors',scopedWorkspace()?.grant_id,assignedDashboard(page));if(serial===sequence){if(!scopedWorkspace()&&(user.permissions.includes('self.read')||user.permissions.includes('calendar.plan'))){const host=el('div');n.append(panel('Самооценки TWI',button('Открыть самооценки',()=>trainingUI.selfPlansPanel(host),'primary'),host));} $('content').replaceChildren(n);}return}
   const d=await api('mentor/workspace'),host=el('div'),root=panel('Инструкторы и внутренние тренеры',el('p','Роли, полномочия по операциям и открытые обучения по доступным данным. Количества не включают скрытые записи.'),
    table(['Сотрудник','Подразделение','Доступные роли','Действующие права обучать','Открытые обучения','Действия'],d.items.map(x=>[x.name,x.unit,x.roles.join(', '),x.authorizations.filter(r=>r.valid).length,x.training,x.can_card?button('Карточка сотрудника',()=>trainingUI.card(host,x.id)):'—'])),host);
   const links=el('div',undefined,'row');
   if(user.permissions.includes('self.read')||user.permissions.includes('calendar.plan'))links.append(button('Самооценки TWI',()=>trainingUI.selfPlansPanel(host),'primary'));
   for(const [action,label] of [['authorization.read','Полномочия по операциям'],['role_assignment.read','Роли сотрудников']])if(user.permissions.includes(action))links.append(button(label,async()=>{if(!discard())return;page=action;await render()}));
   root.append(links);if(serial===sequence)$('content').replaceChildren(root);return;
  }
  if(page==='audit.history.read'){const n=await finalUI.history();if(serial===sequence)$('content').replaceChildren(n);return}
  if(page==='assistant.read'){const n=await assistantUI.workspace();if(serial===sequence)$('content').replaceChildren(n);return}
  if(page==='sop.approvals'){const n=await approvalUI.list();if(serial===sequence)$('content').replaceChildren(n);return}
  if(page==='sop.constructor'){
   const info=await api('library/info?kind=sop');
   if(serial===sequence){const n=libraryUI.createPanel('sop',info);if(!user.admin&&!user.permissions.length)n.prepend(el('p','У вас базовый доступ сотрудника. Для управления центром администратор должен подтвердить назначение роли и область доступа.','muted'));$('content').replaceChildren(n)}return;
  }
  if(['sop.read_twi','sop.read_linked_frv'].includes(page)){
   const data=await api('resources?action=sop.read_effective');if(serial===sequence)$('content').replaceChildren(libraryUI.linked(data.items,page));return;
  }
  if(page==='analytics.read'){
   const own=(user.lc9_navigation?.scoped_views||[]).find(x=>x.context===page&&x.view==='analytics');
   if(own){
    const assigned=assignedDashboard(own.action),fixed=scopedWorkspace(own.action)?.grant_id;
    const n=own.base==='lc9.shift.read'?await shiftWorkspacePanel(fixed,assigned?.grant_id,'analytics'):await centerUI.roleDashboard('leadership',fixed,assigned,'analytics');
    if(serial===sequence)$('content').replaceChildren(n);return;
   }
  }
  if(['center.read','analytics.read','metrics.read'].includes(page)){
   const content=page==='center.read'&&user.lc9&&user.role_dashboards?.some(x=>!x.leadership)?await centerUI.roleDashboard('dashboard',scopedWorkspace()?.grant_id,assignedDashboard(page)):await centerUI.report(page);if(page==='analytics.read'&&!Object.hasOwn(content.dataset,'profileAnalytics')){const detailed=await finalUI.analytics(content.lc81ReportScope,null,!!user.lc9);if(user.lc9)content.append(detailed);else content.firstElementChild.after(detailed)}
   if(page==='center.read'&&user.permissions.includes('operation.create')&&user.workspace_actions.includes('sop.constructor')){
    const info=await api('library/info?kind=sop');
    if(!info.operations.length){
     const links=el('div',undefined,'row'),start=panel('Начало работы в центре',el('p','Пока нет доступных операций. Добавьте сотрудников и производственные операции или начните с первого СОП — операцию можно создать при сохранении.'),links);
     for(const [act,label] of [['org.read','Структура предприятия'],['person.read_directory','Сотрудники'],['import.view','Импорт XLSX'],['operation.read','Операции'],['sop.constructor','Новый СОП'],['frv.read','Новое ФРВ']])if(user.workspace_actions.includes(act))links.append(button(label,async()=>{if(!discard())return;page=act;await render()}));
     content.prepend(start);
    }
   }
   if(serial===sequence)$('content').replaceChildren(content);return;
  }
  if(['calendar.read','plan.read'].includes(page)){
   const content=await centerUI.calendar(page==='plan.read'?'plan':'calendar');if(serial!==sequence)return;
   if(page==='plan.read'&&user.lc9_navigation?.profiles.some(x=>['LC81_TWI_TRAINEE','LC81_TWI_EMPLOYEE'].includes(x.code))&&user.person_id){
    const links=el('div',undefined,'row'),host=el('div'),id=user.person_id;
    if(user.workspace_actions.includes('person.read_basic')&&user.permissions.includes('person.read_card')){
     links.append(button('История и результаты',()=>trainingUI.card(host,id,'training')),
      button('Мои компетенции',()=>trainingUI.card(host,id,'matrix')),
      button('Мои рабочие места',()=>trainingUI.card(host,id,'overview')));
     if(['person.read_basic','assessment.read','development.read'].every(k=>user.permissions.includes(k)))links.append(button('Мои месячные матрицы',()=>trainingUI.scopedMatrixPanel(host)));
    }
    if(content.lcSelectPlanGroup)links.append(button('Мои поручения',()=>content.lcSelectPlanGroup('tasks')));
    if(links.childElementCount)content.prepend(panel('Мои записи',links,host));
   }
   $('content').replaceChildren(content);return;
  }
  if(['journal.view','retraining.view'].includes(page)){const n=await trainingUI.registerPanel(page==='journal.view'?'journal':'retraining');if(serial===sequence)$('content').replaceChildren(n);return}
   if(page==='sop.evaluation.read'){const n=await trainingUI.sopEvaluationPanel();if(serial===sequence)$('content').replaceChildren(n);return}
   if(page==='import.view'){const n=await importPanel();if(serial===sequence)$('content').replaceChildren(n);return}
   if(page==='forms.read'){const d=await api('forms');if(serial===sequence)$('content').replaceChildren(formsPanel(d));return}
  const data=await api('resources?action='+encodeURIComponent(page)+(page==='person.read_directory'?'&page=1&limit=50':''));if(serial!==sequence)return;
  if(['employment.read','role_assignment.read'].includes(page)){$('content').replaceChildren(trainingUI.personnelPanel(page,data.items,user));return}
  if(page==='roi.read'){$('content').replaceChildren(centerUI.roiPanel(data.items,user));return}
  if(['development.read','audit.read','self.read','bank.read'].includes(page)||page==='task.read'&&(user.permissions.includes('task.detail')||user.permissions.includes('task.create'))){
   const view=trainingUI.qualityPanel(page,data.items,user);
   if(user.lc9&&page==='audit.read'&&user.permissions.includes('calendar.plan')){const host=el('div');view.prepend(panel('Назначение аудита',button('Назначить аудит',()=>centerUI.scheduleEditor(host,'audit',true),'primary'),host));}
   $('content').replaceChildren(view);return;
  }
  if(page==='authorization.read'){
   const kind=page.split('.')[0],info=user.person_id&&user.permissions.includes(kind+'.register')?await api('mentor/options?kind='+kind):null;
   if(serial===sequence)$('content').replaceChildren(trainingUI.mentor(kind,data.items,info));return;
  }
  if(['skill.read','requirement.read','coverage.read','assessment.read'].includes(page)){
   $('content').replaceChildren(trainingUI.competencyPanel(page,data.items,user));return;
  }
  if(page==='training.read'||page==='matrix.read'){
   const view=page==='training.read'?trainingUI.training(data.items,user):trainingUI.matrices(data.items,user);
   if(user.lc9&&page==='training.read'&&user.permissions.includes('calendar.plan')){const host=el('div');view.prepend(panel('Практическая оценка',button('Назначить оценку',()=>centerUI.scheduleEditor(host,'practical',true),'primary'),host));}
   $('content').replaceChildren(view);return;
  }
  if(page==='person.read_basic'){
   const host=el('div'),content=panel(titleFor('person.read_basic'),data.items.length?table(['Сотрудник','Действия'],data.items.map(r=>[r.display_name,r.can_card?button('Карточка',()=>trainingUI.card(host,r.id)):'Только чтение'])):el('p','Нет доступных записей'),host);
   if(user.person_id&&(user.permissions.includes('matrix.read')||['person.read_basic','assessment.read','development.read'].every(k=>user.permissions.includes(k))))content.prepend(button('Мои месячные матрицы',()=>trainingUI.scopedMatrixPanel(host),'primary'));
   $('content').replaceChildren(content);return;
  }
  if(page==='sop.read_effective'){
   const content=libraryUI.effective(data.items);
   if(user.lc9_navigation?.learner_only&&user.workspace_actions.includes('remarks.read'))content.prepend(button('Мои замечания',async()=>{if(discard()){page='remarks.read';await render()}}));
   $('content').replaceChildren(content);return;
  }
   if(page==='sop.read_history'||page==='frv.read'){
   const kind=page==='sop.read_history'?'sop':'frv',info=await api('library/info?kind='+kind);
   if(serial!==sequence)return;
   $('content').replaceChildren(libraryUI.createPanel(kind,info),kind==='sop'?libraryUI.history(data.items):libraryUI.frv(data.items));return;
  }
  if(directoryActions[page]){
   const info=await api('directory/info?type='+encodeURIComponent(directoryActions[page]));if(serial!==sequence)return;
   const directory=directoryPanel(info,data.items,page==='person.read_directory'?data:null);
   if(page==='org.read'&&user.lc9_admin?.reference&&!user.lc9_admin?.access&&!user.admin){const model=await api('admin/lc9-organisation');if(serial!==sequence)return;$('content').replaceChildren(referenceDashboard(model,directory));return}
   $('content').replaceChildren(directory);return;
  }
  $('content').replaceChildren(resourcePanel(data.items));
 }catch(e){succeeded=false;if(serial===sequence)$('content').replaceChildren();throw e}finally{if(serial===sequence){checking=false;if(succeeded&&user&&!user.first_setup&&!user.password_change_required)appendContextLinks();if(succeeded&&clearOldError&&oldStatus===statusVersion&&!saveFailed)note('');refreshIndicator()}}
}
// Hide cached protected views while a returning tab is being checked.
// A successful unchanged check preserves dirty forms and local editor state.
function maskAccess(on){
 on=on||!!user&&document.visibilityState==='hidden';
 document.documentElement.classList.toggle('lc81-access-check',on);
 $('access-check-notice').hidden=!on;refreshIndicator();
}
async function checkAccess(mask=false){
 if(!user)return;
 if(mask)maskAccess(true);
 if(accessCheck)return accessCheck;
 const generation=authGeneration,account=user.id;
 accessCheck=(async()=>{
  try{
   const r=await fetch('/api/lc81/session',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)});
   const data=await r.json();
   if(generation!==authGeneration||user?.id!==account){if(user?.id===account)accessRefreshPending=true;return}
   if(r.status===401){showLogin();note('Сеанс завершён. Для доступа войдите снова.',true);return}
   if(!r.ok||!data.user||typeof data.user.access_stamp!=='string')throw Error('Проверка доступа недоступна');
   networkFailed=false;
   const fresh=data.user;
   if(fresh.id!==account||fresh.credential_revision!==user.credential_revision){showLogin();note('Учётная запись изменилась. Войдите снова.',true);return}
   if(fresh.password_change_required)recovery.clear();else recovery.configure(data.recovery,fresh.id);
   if(fresh.access_stamp!==user.access_stamp||JSON.stringify(fresh.workspace_actions)!==JSON.stringify(user.workspace_actions)){
    const unsaved=dirty()||saving||saveFailed||!$('issued').hidden;
    authGeneration++;sequence++;closeProtectedViews();checking=false;saving=false;saveFailed=false;
    if(user.lc9_navigation?.dashboard_settings?.rev!==fresh.lc9_navigation?.dashboard_settings?.rev)activeWorkspace='';
    if(user.first_setup==='verification'&&!fresh.first_setup){showUser(fresh);page=landingPage(fresh)}else user=fresh;
    if(!user.first_setup&&!user.password_change_required)buildNav();accessRefreshPending=true;
    maskAccess(false);
    note(unsaved?'Полномочия изменились. Прежние данные и неподтверждённые формы закрыты. Проверьте результаты сохранения в разрешённых разделах.':'Полномочия изменились. Прежние данные закрыты.');
    if(!busy){accessRefreshPending=false;try{await render()}catch(e){if(e.status===401)showLogin();if(e.name!=='AbortError')note(e.message||'Ошибка',true)}}
   }else if(accessRefreshPending&&!busy){
    accessRefreshPending=false;maskAccess(false);try{await render()}catch(e){if(e.status===401)showLogin();if(e.name!=='AbortError')note(e.message||'Ошибка',true)}
   }else{
    // Verify live SOP cards before returning to cached instructions. The
    // same 10-second session poll also checks current revision/placement.
    if(!accessRefreshPending){
     await libraryUI?.checkCurrentViews();
     if(generation!==authGeneration||user?.id!==account)return;
     maskAccess(false);
    }
    refreshIndicator();
   }
  }catch(e){
   if(generation!==authGeneration||user?.id!==account)return;
   if(e.status===401){showLogin();note('Сеанс завершён. Для доступа войдите снова.',true);return}
   networkFailed=true;maskAccess(true);refreshIndicator();
   // Keep unsaved data in memory, but do not display or allow interaction
   // until the same live session has been verified.
   $('access-check-notice').textContent='Не удалось подтвердить права доступа. Данные скрыты до восстановления связи. Если открыт черновик замечания, без сети доступен только локальный ввод текста и фото.';
  }
 })();
 try{await accessCheck}finally{accessCheck=null;if(accessRefreshPending&&user&&!busy)queueMicrotask(()=>{if(!accessCheck&&!busy&&accessRefreshPending)void checkAccess(true)});if(!accessRefreshPending&&user&&!document.documentElement.classList.contains('lc81-access-check')){$('access-check-notice').textContent='Проверка действующих прав доступа…';void refreshNoticeCounter()}queueMicrotask(drainHash)}
}

$('menu').addEventListener('click',()=>setMobileMenu(!$('nav').classList.contains('lc53-menu-open'),$('nav').classList.contains('lc53-menu-open')));
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&$('nav').classList.contains('lc53-menu-open')&&!document.querySelector('dialog[open]')){e.preventDefault();setMobileMenu(false,true)}
});
document.addEventListener('input',refreshIndicator,true);document.addEventListener('change',refreshIndicator,true);
window.addEventListener('offline',()=>{if(user)maskAccess(true);refreshIndicator()});window.addEventListener('online',()=>{if(user)void checkAccess(true);else refreshIndicator()});
// Timers in background tabs may be throttled. Visibility/focus and BFCache
// restoration always trigger verification before cached data become visible.
setInterval(()=>{if(user)void checkAccess()},10000);
document.addEventListener('visibilitychange',()=>{if(!user)return;if(document.visibilityState==='hidden')maskAccess(true);else void checkAccess(true)});
window.addEventListener('focus',()=>{if(user)void checkAccess(true)});
window.addEventListener('pagehide',()=>{if(user)maskAccess(true)});
window.addEventListener('pageshow',e=>{if(e.persisted&&user)void checkAccess(true)});
window.addEventListener('beforeunload',e=>{if(user&&(dirty()||saving||!$('issued').hidden)){e.preventDefault();e.returnValue=''}});
// Opaque notification deep link, held only in this page until login. Never
// trust a URL for access; the same read endpoint and domain detail recheck it.
const noticeFromHash=()=>/^#lc82-notice=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(location.hash)?.[1]??null;
// Keep only the opaque notice UUID in the URL until login and resolution.
// Refreshing the login page must not lose the original mail destination.
let clickedNotice=noticeFromHash();
function clearClickedNotice(id){
 if(clickedNotice!==id)return;clickedNotice=null;
 if(noticeFromHash()===id)history.replaceState(history.state,'',location.pathname+location.search);
}
async function openClickedNotice(){
 if(!clickedNotice||!user)return;
 // Do not discard an active editor or unsaved form on same-tab links.
 if(dirty()){note('Ссылка сохранена в адресной строке. Сохраните изменения и откройте ссылку повторно.',true);return}
 const id=clickedNotice;
 try{const r=await api('notifications/resolve?id='+encodeURIComponent(id));if(!await openNoticeRoute(r.route))return;await api('notifications/read',{id});clearClickedNotice(id);void refreshNoticeCounter(true)}
 catch(e){
  if(e.status===401)throw e;
  if(e.name==='AbortError')return;
  if([403,404].includes(e.status)){clearClickedNotice(id);note('Уведомление больше недоступно. Проверьте Мой план и колокольчик.',true)}
  else{note('Не удалось открыть уведомление. Ссылка сохранена; повторите переход.',true)}
 }
}
// The QR contains only a document UUID, not a revision or a session.
const scannedSopFromHash=()=>/^#lc-sop=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(location.hash)?.[1]??null;
let scannedSop=scannedSopFromHash();
function clearScannedSop(id){
 if(scannedSop!==id)return;scannedSop=null;
 if(scannedSopFromHash()===id)history.replaceState(history.state,'',location.pathname+location.search);
}
async function openScannedSop(){
 if(!scannedSop||!user)return;
 if(dirty()){note('Ссылка на СОП сохранена. Сохраните изменения и откройте её повторно.',true);return}
 const id=scannedSop;
 try{
  // Resolve only the effective revision; never fall back to history.
  await libraryUI.card($('content'),id,user.lc9_navigation?'sheet':'steps',[],true);
  clearScannedSop(id);
 }catch(e){
  if(e.status===401)throw e;
  if(e.name==='AbortError')return;
  if([403,404].includes(e.status)){clearScannedSop(id);$('content').replaceChildren(panel('Действующий СОП недоступен',el('p','Проверьте ссылку или обратитесь к ответственному. Не используйте ранее сохранённую инструкцию как действующую.')));note('Действующий СОП недоступен. Проверьте ссылку или обратитесь к ответственному.',true)}
  else note('Не удалось открыть СОП. Ссылка сохранена; повторите переход.',true);
 }
}
const workplaceFromHash=()=>/^#lc-workplace=([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.exec(location.hash)?.[1]??null;
let scannedWorkplace=workplaceFromHash();
function clearScannedWorkplace(id){
 if(scannedWorkplace!==id)return;scannedWorkplace=null;
 if(workplaceFromHash()===id)history.replaceState(history.state,'',location.pathname+location.search);
}
async function openScannedWorkplace(){
 if(!scannedWorkplace||!user)return;
 if(dirty()){note('Ссылка на рабочее место сохранена. Сохраните изменения и откройте её повторно.',true);return}
 const id=scannedWorkplace;
 try{await libraryUI.workplace($('content'),id,{autoOpen:true});clearScannedWorkplace(id)}
 catch(e){
  if(e.status===401)throw e;
  if(e.name==='AbortError')return;
  if([403,404].includes(e.status)){clearScannedWorkplace(id);$('content').replaceChildren(panel('Рабочее место недоступно',el('p','Проверьте ссылку или обратитесь к ответственному.')));note('Рабочее место недоступно. Проверьте ссылку или обратитесь к ответственному.',true)}
  else note('Не удалось открыть рабочее место. Ссылка сохранена; повторите переход.',true);
 }
}
async function afterNotificationLogin(){
 if(user?.first_setup||user?.password_change_required)return;
 try{await reconcilePushDevice(api,user?.notifications_enabled===true)}catch(e){if(e.name!=='AbortError')note('Не удалось проверить подключённое устройство. Откройте настройки Web Push.',true)}
 if(scannedWorkplace)await openScannedWorkplace();else if(scannedSop)await openScannedSop();else await openClickedNotice();
}
const pendingHash=el('div',undefined,'lc81-pending-hash');pendingHash.hidden=true;pendingHash.append(el('span','Есть ожидающая ссылка. Сохраните изменения, затем откройте её.'),button('Открыть ожидающую ссылку',()=>{if(dirty()){note('Сначала сохраните или закройте текущую форму.',true);return}hashQueued=true;queueMicrotask(drainHash)}));$('status').after(pendingHash);
function drainHash(){
 if(!user||user.first_setup||user.password_change_required){pendingHash.hidden=true;return}
 if(!hashQueued)return;
 if(busy||checking||accessCheck||accessRefreshPending||document.documentElement.classList.contains('lc81-access-check'))return;
 const fn=scannedWorkplace?openScannedWorkplace:scannedSop?openScannedSop:clickedNotice?openClickedNotice:null;
 if(!fn){hashQueued=false;pendingHash.hidden=true;return}
 if(dirty()){pendingHash.hidden=false;return}
 hashQueued=false;pendingHash.hidden=true;
 void run(async()=>{await fn();if(scannedWorkplace||scannedSop||clickedNotice)pendingHash.hidden=false});
}
window.addEventListener('hashchange',()=>{clickedNotice=noticeFromHash();scannedSop=scannedSopFromHash();scannedWorkplace=workplaceFromHash();hashQueued=!!(clickedNotice||scannedSop||scannedWorkplace);if(!hashQueued)pendingHash.hidden=true;drainHash()});
$('login').addEventListener('submit',e=>{e.preventDefault();if(!loginBootstrapDone||busy)return;run(async()=>{const f=e.currentTarget;const b=await api('login',{login:value(f,'login'),password:value(f,'password')});f.reset();showUser(b.user);page=landingPage(b.user);provisionManager=false;note('');await render();await afterNotificationLogin()})});
run(async()=>{try{const b=await api('session');showUser(b.user);page=landingPage(b.user);provisionManager=false;await render();await afterNotificationLogin()}catch(e){if(e.status!==401)throw e;showLogin()}}).finally(()=>{loginBootstrapDone=true;refreshIndicator()});
