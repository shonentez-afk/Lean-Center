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
 production_head:profile('Начальник производства','reporting_tree',['production_summary',...common,'my_shifts','units','tasks','analytics_production']),
 chief_engineer:profile('Главный инженер','unit_tree',['technical_summary',...common,'sop','units','tasks','analytics_technical']),
 production_director:profile('Директор производства','production_tree',['production_summary',...common,'production_leaders','units','tasks','analytics_production']),
 safety_head:profile('Охрана труда','unit_tree',['safety_summary',...common,'sop','workplaces','tasks','analytics_safety']),
 director:profile('Директор предприятия','unit_tree',['enterprise_dashboard',...common,'units','sop','tasks','analytics_enterprise']),
 commercial_director:profile('Коммерческий директор','commercial_tree',['commercial_summary',...common,'units','tasks','analytics_commercial']),
 twi_portal_head:profile('Руководитель портала TWI','unit_tree',['portal_dashboard','roi','tasks','analytics_twi','units',...common]),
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
