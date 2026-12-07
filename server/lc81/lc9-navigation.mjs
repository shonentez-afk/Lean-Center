// Target navigation contract for LC9, rev.7 sections 9 and 15.
// The role keys describe workspaces, not grants; the learning context is
// independent of role assignment. This module does not modify existing
// accounts or authorize an endpoint. Only caller-verified sections render.
const profile=(title,scope,menu,optional=[])=>Object.freeze({title,scope,menu:Object.freeze(menu),optional:Object.freeze(optional)});
const common=['my_plan','calendar'],author=['sop_constructor','frv'];
const lead=['people','units','training','matrix','sop','remarks','tasks','analytics_twi'];
export const LC9_PROFILES=Object.freeze({
 learner:profile('Обучаемый','self',[...common,'sop']),
 instructor:profile('Инструктор','assigned',[...common,'people','sop'],author),
 internal_trainer:profile('Внутренний тренер','unit_tree',['twi_dashboard',...common,'instructors',...lead.slice(0,4),'audit','sop','remarks','tasks','analytics_twi'],author),
 shift_head:profile('Начальник смены','shift',['my_shift',...common,'people','units','training','matrix','sop','tasks','analytics_shift']),
 unit_head:profile('Руководитель подразделения','unit_tree',['unit_dashboard',...common,...lead]),
 production_head:profile('Начальник цеха','reporting_tree',['production_summary',...common,'my_shifts','units','tasks','analytics_production']),
 chief_engineer:profile('Главный инженер','unit_tree',['technical_summary',...common,'sop','units','tasks','analytics_technical']),
 production_director:profile('Директор производства','production_tree',['production_summary',...common,'production_leaders','units','tasks','analytics_production']),
 safety_head:profile('Охрана труда','unit_tree',['safety_summary',...common,'sop','workplaces','tasks','analytics_safety']),
 director:profile('Директор предприятия','unit_tree',['enterprise_dashboard',...common,'units','sop','tasks','analytics_enterprise']),
 commercial_director:profile('Коммерческий директор','commercial_tree',['commercial_summary',...common,'units','tasks','analytics_commercial']),
 twi_portal_head:profile('Руководитель портала TWI','unit_tree',['portal_dashboard','tasks','analytics_twi','units',...common],['roi']),
 reference_admin:profile('Администратор справочников','reference_scope',['references','import_xlsx','reference_requests','reference_history']),
 access_admin:profile('Администратор доступа и настроек','access_scope',['admin_overview','accounts','access','integrations','admin_history'])
});
export const LC9_SECTION_IDS=Object.freeze([...new Set(Object.values(LC9_PROFILES).flatMap(p=>[...p.menu,...p.optional]))]);
// Filtering must use an independently authorized set per workspace, not a
// union of permission flags from all grants. No authorized section => no
// entry. Hidden menu items do not change the underlying authorization.
export function composeLc9Navigation(workspaces,activeKey){
 if(!Array.isArray(workspaces))return {start:null,sections:[]};
 const valid=workspaces.filter(w=>w&&Object.hasOwn(LC9_PROFILES,w.profile)&&typeof w.key==='string'&&w.key.length>0&&Array.isArray(w.authorizedSections));
 if(new Set(valid.map(w=>w.key)).size!==valid.length)return {start:null,sections:[]};
 const active=valid.find(w=>w.key===activeKey);
 if(!active)return {start:null,sections:[]};
 const get=w=>{const p=LC9_PROFILES[w.profile],allowed=new Set(w.authorizedSections);return [...p.menu,...p.optional].filter(id=>allowed.has(id))};
 // Keep shared navigation once. Shared actions still resolve a concrete
 // authorized workspace on entry; no cross-grant combination occurs.
 const primary=get(active),others=valid.filter(w=>w!==active);
 const shared=new Set(['my_plan','calendar','sop']);
 const sections=[...new Set([...primary,...others.flatMap(w=>get(w).filter(id=>shared.has(id)))])];
 return {start:primary[0]??null,sections};
}

// CLEAN-4D2A. The earlier symbolic contract is not the live list of grants.
// This exact-code crosswalk covers all native presets, including auxiliary
// profiles and the independent economic capability. Presentation only:
// a profile name, a landing route or a hidden entry grants no access.
const native=(workspace,priority,starts)=>Object.freeze({workspace,priority,starts:Object.freeze(starts)});
export const LC9_NATIVE_PROFILES=Object.freeze(Object.fromEntries(Object.entries({
 EMPLOYEE:native('employee',80,['plan.read','person.read_basic']),
 TRAINEE:native('learner',70,['plan.read','person.read_basic']),
 INSTRUCTOR:native('instructor',60,['plan.read','instruction.view','person.read_basic']),
 INTERNAL_TRAINER:native('internal_trainer',18,['center.read','plan.read']),
 LINE_MANAGER:native('line_manager',20,['center.read','plan.read']),
 SHIFT_HEAD:native('shift_head',10,['lc9.shift.read','plan.read']),
 UNIT_HEAD:native('unit_head',20,['center.read','plan.read']),
 HR:native('hr',45,['person.read_directory','org.read']),
 CHANGE_AGENT:native('change_agent',45,['analytics.read','center.read']),
 SAFETY_HEAD:native('safety_head',20,['center.read','plan.read','sop.approvals']),
 CHIEF_ENGINEER:native('chief_engineer',15,['center.read','plan.read','sop.approvals']),
 DIRECTOR:native('director',20,['center.read','plan.read','sop.approvals']),
 SOP_AUTHOR:native('sop_author',75,['sop.constructor','plan.read']),
 OBSERVER:native('observer',45,['center.read','analytics.read']),
 INSTRUCTOR_STATUS_REGISTRAR:native('instructor_status_registrar',45,['authorization.read','person.read_directory']),
 TWI_PORTAL_HEAD:native('twi_portal_head',20,['center.read','plan.read']),
 REFERENCE_ADMIN:native('reference_admin',5,['org.read','import.view']),
 ACCESS_ADMIN:native('access_admin',0,['lc9.admin.overview']),
 PRODUCTION_HEAD:native('production_head',19,['lc9.leadership.read','plan.read']),
 PRODUCTION_DIRECTOR:native('production_director',30,['lc9.leadership.read','plan.read']),
 COMMERCIAL_DIRECTOR:native('commercial_director',30,['lc9.leadership.read','plan.read']),
 TWI_EFFECT_PLANNER:native('economic_capability',90,['roi.read']),
 TWI_FACT_REGISTRAR:native('economic_capability',91,['roi.read']),
 TWI_FACT_VERIFIER:native('economic_capability',92,['roi.read'])
}).map(([code,p])=>['LC81_TWI_'+code,p])));
const nativeDashboardProfiles=new Set(['INTERNAL_TRAINER','LINE_MANAGER','UNIT_HEAD','SAFETY_HEAD','CHIEF_ENGINEER','DIRECTOR','TWI_PORTAL_HEAD'].map(k=>'LC81_TWI_'+k));
// CLEAN-4D2C1: main-menu order uses existing live route IDs, not imaginary
// modules. These are account-mode presentation defaults, not permissions.
// The exact grant contexts below still have their own narrower action list.
const agenda=['plan.read','calendar.read'],sop=['sop.read_effective'];
const authorRoutes=['sop.constructor','frv.read'];
const managerRoutes=['center.read',...agenda,'person.read_directory','org.read','training.read','matrix.read',...sop,'remarks.read','task.read','analytics.read'];
const leadershipRoutes=['lc9.leadership.read',...agenda,'task.read'];
const adminRoutes=['lc9.admin.overview','lc9.admin.accounts','lc9.access.manage','lc9.admin.integrations','lc9.admin.journal'];
export const LC9_NATIVE_MENUS=Object.freeze(Object.fromEntries(Object.entries({
 EMPLOYEE:[...agenda,...sop,'person.read_basic','task.read','remarks.read'],
 TRAINEE:[...agenda,...sop],
 INSTRUCTOR:[...agenda,'person.read_basic',...sop,...authorRoutes,'instruction.view','task.read'],
 INTERNAL_TRAINER:['center.read',...agenda,'mentoring.view','person.read_directory','org.read','training.read','matrix.read','audit.read',...sop,'remarks.read','task.read','analytics.read',...authorRoutes,'sop.approvals'],
 LINE_MANAGER:[...managerRoutes,'mentoring.view'],
 SHIFT_HEAD:['lc9.shift.read',...agenda,'person.read_directory','org.read','workplace.read','training.read','matrix.read',...sop,'task.read'],
 UNIT_HEAD:[...managerRoutes,'lc9.access.request','workplace.read'],
 HR:['person.read_directory','org.read','employment.read','profession.read','position.read','shift.read'],
 CHANGE_AGENT:['analytics.read','center.read','task.read','matrix.read','audit.read','sop.evaluation.read'],
 SAFETY_HEAD:['center.read',...agenda,...sop,'workplace.read','task.read','analytics.read','sop.approvals'],
 CHIEF_ENGINEER:['center.read',...agenda,...sop,'org.read','workplace.read','task.read','analytics.read','sop.approvals'],
 DIRECTOR:['center.read',...agenda,'org.read',...sop,'task.read','analytics.read','sop.approvals'],
 SOP_AUTHOR:['sop.constructor',...agenda,...sop,'sop.read_history','sop.approvals','frv.read','task.read'],
 OBSERVER:['center.read','analytics.read','org.read'],
 INSTRUCTOR_STATUS_REGISTRAR:['authorization.read','person.read_directory','org.read','audit.read'],
 TWI_PORTAL_HEAD:['center.read','roi.read','task.read','analytics.read','org.read',...agenda],
 REFERENCE_ADMIN:['org.read','profession.read','position.read','shift.read','import.view'],
 ACCESS_ADMIN:adminRoutes,
 PRODUCTION_HEAD:leadershipRoutes,
 PRODUCTION_DIRECTOR:leadershipRoutes,
 COMMERCIAL_DIRECTOR:leadershipRoutes,
 TWI_EFFECT_PLANNER:['roi.read'],
 TWI_FACT_REGISTRAR:['roi.read'],
 TWI_FACT_VERIFIER:['roi.read']
}).map(([code,items])=>['LC81_TWI_'+code,Object.freeze([...items])])));
// Native menu publication changes presentation only. The catalog is deliberately
// restricted to existing primary routes; independent workspace_actions are
// still the authorization ceiling for every rendered item.
export const LC9_NATIVE_MENU_GROUPS=Object.freeze(['Рабочие разделы','Ежедневная работа','Люди и компетенции','СОП и улучшения','Управление центром','Справочники','Дополнительные инструменты','Администрирование']);
export function nativeMenuDefinition(code){
 if(!Object.hasOwn(LC9_NATIVE_MENUS,code))return [];
 const group=code==='LC81_TWI_TRAINEE'?'Ежедневная работа':code==='LC81_TWI_ACCESS_ADMIN'?'Администрирование':'Рабочие разделы';
 return LC9_NATIVE_MENUS[code].map(action=>({action,group,place:({LC81_TWI_EMPLOYEE:['person.read_basic','task.read','remarks.read'],LC81_TWI_INSTRUCTOR:['instruction.view','task.read'],LC81_TWI_UNIT_HEAD:['lc9.access.request','workplace.read'],LC81_TWI_CHIEF_ENGINEER:['workplace.read'],LC81_TWI_SOP_AUTHOR:['sop.read_history','sop.approvals'],LC81_TWI_REFERENCE_ADMIN:['profession.read','position.read','shift.read']}[code]||[]).includes(action)?'hidden':'main'}));
}
export function validNativeMenu(code,items){
 if(!Object.hasOwn(LC9_NATIVE_MENUS,code)||!Array.isArray(items))return false;
 const base=LC9_NATIVE_MENUS[code],extension=nativeScopedMenuEntries(code).map(x=>x.action);
 // Old layouts remain valid. New layouts enumerate all approved narrow entries.
 const legacyTrainer=code==='LC81_TWI_INTERNAL_TRAINER'&&items.length===base.length-1;
 const allowed=legacyTrainer?base.filter(x=>x!=='sop.approvals'):items.length===base.length?base:[...base,...extension];
 return items.length===allowed.length&&new Set(items.map(x=>x?.action)).size===allowed.length&&items.every(x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===3&&['action','group','place'].every(k=>Object.hasOwn(x,k))&&allowed.includes(x.action)&&LC9_NATIVE_MENU_GROUPS.includes(x.group)&&(['main','more','hidden'].includes(x.place)||extension.includes(x.action)&&x.place==='auto'))&&items.some(x=>x.place==='main')&&(code!=='LC81_TWI_ACCESS_ADMIN'||items.some(x=>x.action==='lc9.access.manage'&&x.place==='main'));
}
// Only use the native compact layout when all live grants are known. A
// configured copy or unknown role retains the previous layout and may
// still override presentation via its separately published menu.
function nativeDefaultMenu(known,grants,available,admin,learnerOnly,roleMenus,permissions){
 if(admin||!known.length||known.length!==grants.length)return [];
 const codes=new Set(known.map(g=>g.code)),ordered=[...codes].sort((a,b)=>LC9_NATIVE_PROFILES[a].priority-LC9_NATIVE_PROFILES[b].priority||a.localeCompare(b));
 const effectiveCodes=learnerOnly?['LC81_TWI_TRAINEE']:ordered,allowed=new Set(available),primary=new Map(),rank={hidden:0,more:1,main:2};
 for(const code of effectiveCodes){
  const customized=Object.hasOwn(roleMenus,code)&&validNativeMenu(code,roleMenus[code]);
  const entries=customized?roleMenus[code].map(x=>({...x})):nativeMenuDefinition(code).map(x=>({...x,group:learnerOnly?'Ежедневная работа':code==='LC81_TWI_ACCESS_ADMIN'?'Администрирование':'Рабочие разделы'}));
  if(code==='LC81_TWI_INTERNAL_TRAINER'&&allowed.has('sop.approvals')&&!entries.some(x=>x.action==='sop.approvals'))entries.push({action:'sop.approvals',group:'Рабочие разделы',place:'main'});
  if(!customized&&code==='LC81_TWI_INSTRUCTOR'&&permissions.includes('task.create')){
   const task=entries.find(x=>x.action==='task.read');if(task)task.place='main';
  }
  for(const entry of entries){
   if(!allowed.has(entry.action)||entry.action==='roi.read'&&!['TWI_EFFECT_PLANNER','TWI_FACT_REGISTRAR','TWI_FACT_VERIFIER'].some(k=>codes.has('LC81_TWI_'+k)))continue;
   const old=primary.get(entry.action);
   if(!old||rank[entry.place]>rank[old.place])primary.set(entry.action,entry);
  }
 }
 // Authorization is not a request to publish a menu item. Explicitly published
 // menus may still place an allowed item in More; never generate that group.
 return [...primary.values(),...available.filter(action=>!primary.has(action)).map(action=>({action,group:'Дополнительные инструменты',place:'hidden'}))];
}
// Inputs are produced by sessionView from live grants and the actual
// server-computed workspace list. Never use profile aliases or HR positions.
// No per-grant action/scope union is constructed here. The exact dashboard
// choice must exist for that grant before it becomes a proposed landing.
export function nativeNavigationPlan({grants=[],available=[],dashboardChoices=[],shiftChoices=[],admin=false,menu=[],roleMenus={},permissions=[]}={}){
 const actions=new Set(available),custom=new Map((menu||[]).map(x=>[x.action,x]));
 const known=grants.filter(g=>Object.hasOwn(LC9_NATIVE_PROFILES,g.code));
 const learnerOnly=!admin&&grants.length>0&&grants.some(g=>g.code==='LC81_TWI_TRAINEE')&&grants.every(g=>g.scope==='self'&&['LC81_TWI_TRAINEE','LC81_TWI_EMPLOYEE'].includes(g.code));
 const defaults=nativeDefaultMenu(known,grants,available,admin,learnerOnly,roleMenus,permissions);
 // Both personnel registries remain authorized, but the wider readable
 // directory already supplies the staff entry. Personal records remain in
 // the plan. Preserve deliberately published role/account overrides.
 const explicit=act=>custom.has(act)||known.some(g=>Object.hasOwn(roleMenus,g.code)&&validNativeMenu(g.code,roleMenus[g.code])&&roleMenus[g.code].some(x=>x.action===act));
 const basic=defaults.find(x=>x.action==='person.read_basic'),directory=defaults.find(x=>x.action==='person.read_directory');
 if(basic?.place==='main'&&directory?.place==='main'&&!explicit('person.read_basic')&&!explicit('person.read_directory'))basic.place='hidden';
 const hidden=new Set([...defaults,...(menu||[])].filter(x=>x.place==='hidden'&&(custom.get(x.action)?.place??x.place)==='hidden').map(x=>x.action));
 const visible=a=>actions.has(a)&&!hidden.has(a);
 const choices=[...known].sort((a,b)=>LC9_NATIVE_PROFILES[a.code].priority-LC9_NATIVE_PROFILES[b.code].priority||a.code.localeCompare(b.code)||a.id.localeCompare(b.id));
 const profiles=[...new Set(choices.map(g=>g.code))].map(code=>({code,workspace:LC9_NATIVE_PROFILES[code].workspace}));
 let start=admin&&visible('admin')?'admin':null;
 for(const g of choices){
  if(start)break;
  const p=LC9_NATIVE_PROFILES[g.code];
  start=p.starts.find(a=>visible(a)&&(!(a==='center.read'&&nativeDashboardProfiles.has(g.code)||a==='lc9.leadership.read')||dashboardChoices.some(x=>x.grant_id===g.id&&x.profile===g.code&&!!x.leadership===(a==='lc9.leadership.read'))))??null;
 }
 if(!start)start=['plan.read','calendar.read','person.read_directory','person.read_basic','sop.read_effective',...available].find(visible)??null;
 // A selectable context is an independently authorized, exact read model.
 // Do not infer a context from a generic action or expose account-wide
 // registry reads as though they belonged to one grant. Common destinations
 // remain in the explicitly named account-wide mode.
 const live=new Map(known.map(g=>[g.id,g])),contexts=[];
 for(const x of dashboardChoices){
  const g=live.get(x.grant_id),route=x.leadership?'lc9.leadership.read':'center.read';
  if(!g||g.code!==x.profile||g.scope!=='unit_tree'||!visible(route))continue;
  if(x.leadership?!['LC81_TWI_PRODUCTION_HEAD','LC81_TWI_PRODUCTION_DIRECTOR','LC81_TWI_COMMERCIAL_DIRECTOR'].includes(g.code):!nativeDashboardProfiles.has(g.code))continue;
  const actions=[route,...(!x.leadership&&x.instructors&&visible('mentoring.view')?['mentoring.view']:[])];
  contexts.push({grant_id:g.id,profile:g.code,title:x.title,label:x.role+' · '+x.unit,area_label:x.unit,start:route,actions,unit_id:x.unit_id});
 }
 for(const x of shiftChoices){
  const g=live.get(x.grant_id);
  if(!g||g.code!=='LC81_TWI_SHIFT_HEAD'||g.scope!=='shift'||!visible('lc9.shift.read'))continue;
  contexts.push({grant_id:g.id,profile:g.code,title:'Моя смена',label:'Начальник смены · '+x.unit+' · '+x.shift+(x.basis==='substitute'?' · замещение':''),area_label:x.unit+' · '+x.shift+(x.basis==='substitute'?' · замещение':''),start:'lc9.shift.read',actions:['lc9.shift.read'],unit_id:x.unit_id,shift_id:x.shift_id});
 }
 // Keep exact secondary contexts for links, but show just the shop dashboard
 // for a shop head with an additional department/line manager grant.
 if(start==='lc9.leadership.read'&&choices.some(g=>g.code==='LC81_TWI_PRODUCTION_HEAD')){
  const secondary=defaults.find(x=>x.action==='center.read');if(secondary&&!custom.has('center.read'))defaults[defaults.indexOf(secondary)]={...secondary,place:'hidden'};
 }
 const counts=new Map();
 for(const x of contexts)counts.set(x.grant_id,(counts.get(x.grant_id)||0)+1);
 return {profiles,start,learner_only:learnerOnly,menu:defaults,contexts:contexts.filter(x=>counts.get(x.grant_id)===1).sort((a,b)=>a.label.localeCompare(b.label,'ru')||a.grant_id.localeCompare(b.grant_id))};
}

// Dashboard presentation is assigned, not an employee role picker.
// Each displayed read model still resolves one exact, independently live grant.
// Same-profile area navigation is permitted; distinct profiles require an
// administrative decision. An expired configured grant never falls back.
export const DASHBOARD_ROUTES=Object.freeze(['center.read','lc9.leadership.read','lc9.shift.read','mentoring.view']);
export function dashboardAssignments(contexts=[],settings={rev:0,grants:{}}){
 return Object.fromEntries(DASHBOARD_ROUTES.map(route=>{
  const candidates=contexts.filter(x=>x.actions.includes(route));
  const configured=settings.grants?.[route]??null;
  const profiles=new Set(candidates.map(x=>x.profile));
  // The explicitly specified chief engineer + department/line manager
  // combination has a chief-engineer default. A published assignment still
  // takes precedence, and a revoked assignment must never fall back.
  const priorityProfile=['LC81_TWI_CHIEF_ENGINEER','LC81_TWI_SAFETY_HEAD'].find(code=>route==='center.read'&&profiles.has(code)&&[...profiles].every(k=>[code,'LC81_TWI_UNIT_HEAD','LC81_TWI_LINE_MANAGER'].includes(k)));
  const selected=configured?candidates.find(x=>x.grant_id===configured):profiles.size===1?candidates[0]:priorityProfile?candidates.find(x=>x.profile===priorityProfile):null;
  return [route,{status:selected?(configured?'configured':'automatic'):configured?'unavailable':profiles.size>1?'requires_admin':'none',
   grant_id:selected?.grant_id??null,profile:selected?.profile??null,
   areas:selected?candidates.filter(x=>x.profile===selected.profile).map(x=>x.grant_id):[]}];
 }));
}

const SHIFT_VIEWS=[
 ['calendar','Календарь смены','calendar.read'],
 ['people','Сотрудники смены','person.read_directory'],
 ['training','Производственное обучение','training.read'],
 ['matrix','Матрица компетенций','matrix.read'],
 ['tasks','Задачи смены','task.read'],
 ['analytics','Аналитика смены','analytics.read']
];
const leadershipViews=profile=>[
 ['calendar','Календарь сроков','calendar.read'],
 ...(profile==='LC81_TWI_PRODUCTION_DIRECTOR'?[['leaders','Руководители производства',null]]:[]),
 ...(profile==='LC81_TWI_PRODUCTION_HEAD'?[['shifts','Мои смены',null]]:profile==='LC81_TWI_COMMERCIAL_DIRECTOR'?[['shifts','Смены службы',null]]:[]),
 ['units','Подразделения','org.read'],
 ['tasks','Задачи руководителя','task.read'],
 ['analytics',profile==='LC81_TWI_COMMERCIAL_DIRECTOR'?'Аналитика службы':'Аналитика производства','analytics.read']
];
// Preserve explicitly published layouts, including deliberate omissions.
// The default missing business entries become views, and where a generic
// entry is already visible the exact narrow view is reached from it.
export function nativeScopedMenuEntries(profile,{defaultLayout=false}={}){
 const shift=profile==='LC81_TWI_SHIFT_HEAD',lead=['LC81_TWI_PRODUCTION_HEAD','LC81_TWI_PRODUCTION_DIRECTOR','LC81_TWI_COMMERCIAL_DIRECTOR'].includes(profile);
 if(!shift&&!lead)return [];
 const base=shift?'lc9.shift.read':'lc9.leadership.read';
 return (shift?SHIFT_VIEWS:leadershipViews(profile)).map(([view,label])=>({action:base.replace('.read','.view.')+view,label,group:'Рабочие разделы',place:defaultLayout?'auto':'hidden'}));
}
export function nativeScopedViews(nav,assignments,roleMenus={},menu=[]){
 if(!nav.menu?.length)return [];
 const base=nav.start;
 if(!['lc9.shift.read','lc9.leadership.read'].includes(base))return [];
 const selected=assignments[base];
 if(!selected?.grant_id||!selected.profile)return [];
 const allowed=nativeScopedMenuEntries(selected.profile);
 if(!allowed.length||allowed.some(x=>!x.action.startsWith(base.replace('.read','.view.'))))return [];
 const published=Object.hasOwn(roleMenus,selected.profile)?roleMenus[selected.profile]:null;
 if(published&&(!validNativeMenu(selected.profile,published)||!published.some(x=>allowed.some(a=>a.action===x.action))))return [];
 const layout=new Map([...nav.menu,...menu].map(x=>[x.action,x]));
 if(layout.get(base)?.place==='hidden')return [];
 const entries=base==='lc9.shift.read'?SHIFT_VIEWS:leadershipViews(selected.profile);
 const views=entries.map(([view,label,context])=>{
  const action=base.replace('.read','.view.')+view,existing=context&&layout.get(context)?.place,item=published?.find(x=>x.action===action);
  return {action,base,view,label,context:existing&&existing!=='hidden'?context:null,place:item?.place&&item.place!=='auto'?item.place:(existing&&existing!=='hidden'?'hidden':'main'),...(item?{group:item.group}:{})};
 });
 return published?published.flatMap(x=>views.filter(v=>v.action===x.action)):views;
}
