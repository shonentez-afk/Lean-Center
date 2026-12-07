import {automaticPushLabel} from '../server/lc81/push-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LC9_PROFILES,composeLc9Navigation,LC9_NATIVE_PROFILES,LC9_NATIVE_MENUS,nativeMenuDefinition,validNativeMenu,nativeNavigationPlan,dashboardAssignments,nativeScopedViews,nativeScopedMenuEntries} from '../server/lc81/lc9-navigation.mjs';
test('LC9 target profiles have distinct starts, no duplicated sections and no legacy workflow',()=>{
 assert.equal(Object.keys(LC9_PROFILES).length,14);
 for(const p of Object.values(LC9_PROFILES)){
  assert.equal(new Set([...p.menu,...p.optional]).size,p.menu.length+p.optional.length);
  assert(!p.menu.some(s=>['internship','certification','orders','supplements'].includes(s)));
 }
 assert.deepEqual(LC9_PROFILES.learner.menu,['my_plan','calendar','sop']);
 assert.equal(LC9_PROFILES.shift_head.scope,'shift');
 assert.deepEqual(LC9_PROFILES.access_admin.menu,['admin_overview','accounts','access','integrations','admin_history']);
 assert.deepEqual(LC9_PROFILES.reference_admin.menu,['references','import_xlsx','reference_requests','reference_history']);
 assert.deepEqual(LC9_PROFILES.twi_portal_head.menu,['portal_dashboard','tasks','analytics_twi','units','my_plan','calendar']);
 assert.deepEqual(LC9_PROFILES.twi_portal_head.optional,['roi']);
 assert.equal(LC9_PROFILES.production_head.title,'Начальник цеха');
});
test('LC9 menu composition cannot borrow an authorized section from another workspace',()=>{
 const workspaces=[{key:'teach',profile:'instructor',authorizedSections:['my_plan','calendar','people','sop']},{key:'train',profile:'internal_trainer',authorizedSections:['twi_dashboard','my_plan','calendar','sop','sop_constructor','frv','audit']}];
 assert.deepEqual(composeLc9Navigation(workspaces,'teach'),{start:'my_plan',sections:['my_plan','calendar','people','sop']});
 assert.deepEqual(composeLc9Navigation(workspaces,'train'),{start:'twi_dashboard',sections:['twi_dashboard','my_plan','calendar','audit','sop','sop_constructor','frv']});
 assert.deepEqual(composeLc9Navigation(workspaces,'unknown'),{start:null,sections:[]});
 assert.deepEqual(composeLc9Navigation([...workspaces,workspaces[0]],'teach'),{start:null,sections:[]});
 assert.deepEqual(composeLc9Navigation([{key:'admin',profile:'access_admin',authorizedSections:['roi','matrix','accounts']}],'admin'),{start:'accounts',sections:['accounts']});
});

import {ROLE_PRESETS,LC9_LEADERSHIP_PRESETS,LC9_EFFECT_PRESET,LC9_FINANCE_PRESETS} from '../server/lc81/role-presets.mjs';
test('CLEAN-4D2A native crosswalk covers all canonical presets, not aliases or an economic workspace',()=>{
 const presets=[...ROLE_PRESETS,...LC9_LEADERSHIP_PRESETS,LC9_EFFECT_PRESET,...LC9_FINANCE_PRESETS];
 assert.equal(presets.length,24);
 assert.deepEqual(Object.keys(LC9_NATIVE_PROFILES).sort(),presets.map(p=>p.code).sort());
 assert.deepEqual(LC9_NATIVE_PROFILES.LC81_TWI_TWI_EFFECT_PLANNER.starts,['roi.read']);
 for(const p of presets){
  const g={id:p.code,code:p.code,scope:p.scope};
  const nav=nativeNavigationPlan({grants:[g],available:[]});
  assert.equal(nav.start,null,p.code);assert.equal(nav.profiles[0].code,p.code);assert.deepEqual(nav.menu,[]);
 }
 assert.deepEqual(nativeNavigationPlan({grants:[{id:'a',code:'Начальник цеха',scope:'unit_tree'}],available:['plan.read']}).profiles,[]);
});
const grant=(key,scope='self',id=key)=>({id,code:'LC81_TWI_'+key,scope});
test('CLEAN-4D2A learner menu and personal start only for exact self grants',()=>{
 const available=['person.read_basic','plan.read','calendar.read','sop.read_effective','remarks.read','sop.constructor','sop.read_history','frv.read','instruction.view'];
 const g=grant('TRAINEE'),v=nativeNavigationPlan({grants:[g],available});
 assert.equal(v.start,'plan.read');assert(v.learner_only);
 assert.deepEqual(v.menu.filter(x=>x.place==='main').map(x=>x.action),['plan.read','calendar.read','sop.read_effective']);
 assert.deepEqual(v.menu.filter(x=>x.place==='hidden').map(x=>x.action),['person.read_basic','remarks.read','sop.constructor','sop.read_history','frv.read','instruction.view']);
 assert(v.menu.every(x=>available.includes(x.action)));
 assert(!nativeNavigationPlan({grants:[g,grant('INSTRUCTOR','assigned')],available}).learner_only);
 assert(!nativeNavigationPlan({grants:[g,{id:'custom',code:'custom',scope:'self'}],available}).learner_only);
 assert.equal(nativeNavigationPlan({grants:[g],available,menu:[{action:'plan.read',place:'hidden'}]}).start,'calendar.read');
 assert.equal(nativeNavigationPlan({grants:[grant('INSTRUCTOR','assigned')],available}).start,'plan.read');
});
test('CLEAN-4D2A landing checks live dashboard grant, shift and visible routes',()=>{
 const a=grant('INTERNAL_TRAINER','unit_tree','trainer'),b=grant('PRODUCTION_HEAD','unit_tree','head'),c=grant('SHIFT_HEAD','shift','shift');
 const available=['center.read','lc9.leadership.read','lc9.shift.read','plan.read','person.read_basic'];
 const choices=[{grant_id:a.id,profile:a.code,leadership:false},{grant_id:b.id,profile:b.code,leadership:true}];
 assert.equal(nativeNavigationPlan({grants:[a,b,c],available,dashboardChoices:choices}).start,'lc9.shift.read');
 assert.equal(nativeNavigationPlan({grants:[a,b],available,dashboardChoices:choices}).start,'center.read');
 assert.equal(nativeNavigationPlan({grants:[b],available,dashboardChoices:choices}).start,'lc9.leadership.read');
 assert.equal(nativeNavigationPlan({grants:[b],available,dashboardChoices:[{grant_id:'wrong',profile:b.code,leadership:true}]}).start,'plan.read');
 assert.equal(nativeNavigationPlan({grants:[a],available,dashboardChoices:[]}).start,'plan.read');
 assert.equal(nativeNavigationPlan({grants:[a],available:available.filter(k=>k!=='center.read'),dashboardChoices:choices}).start,'plan.read');
 assert.equal(nativeNavigationPlan({grants:[grant('ACCESS_ADMIN','unit_tree')],available:['lc9.admin.overview','plan.read']}).start,'lc9.admin.overview');
 assert.equal(nativeNavigationPlan({grants:[grant('REFERENCE_ADMIN','unit_tree')],available:['org.read','import.view']}).start,'org.read');
 assert.equal(nativeNavigationPlan({grants:[grant('TWI_PORTAL_HEAD','unit_tree'),grant('TWI_EFFECT_PLANNER','unit_tree')],available:['plan.read','roi.read']}).start,'plan.read');
 assert.equal(nativeNavigationPlan({grants:[],available:['admin'],admin:true}).start,'admin');
});

test('CLEAN-4D2B exact contexts require a live matching grant and an existing protected view',()=>{
 const a=grant('LINE_MANAGER','unit_tree','area-a'),b=grant('LINE_MANAGER','unit_tree','area-b'),s=grant('SHIFT_HEAD','shift','shift-a'),l=grant('PRODUCTION_HEAD','unit_tree','shop');
 const choice=(g,unit_id,leadership=false)=>({grant_id:g.id,profile:g.code,title:'Дашборд',role:'Рабочая роль',unit:unit_id,unit_id,leadership,instructors:!leadership});
 const ca=choice(a,'A'),cb=choice(b,'B'),cl=choice(l,'Shop',true),cs={grant_id:s.id,unit_id:'Shop',shift_id:'S1',unit:'Цех',shift:'Смена 1',basis:'substitute'};
 const available=['center.read','mentoring.view','lc9.shift.read','lc9.leadership.read','analytics.read','person.read_directory','plan.read'];
 const v=nativeNavigationPlan({grants:[a,b,s,l],available,dashboardChoices:[ca,cb,cl],shiftChoices:[cs]});
 assert.equal(v.contexts.length,4);
 assert.deepEqual(v.contexts.find(x=>x.grant_id===a.id).actions,['center.read','mentoring.view']);
 assert.deepEqual(v.contexts.find(x=>x.grant_id===s.id).actions,['lc9.shift.read']);
 assert.equal(v.contexts.find(x=>x.grant_id===s.id).shift_id,'S1');
 assert.deepEqual(v.contexts.find(x=>x.grant_id===l.id).actions,['lc9.leadership.read']);
 assert(v.contexts.every(x=>!x.actions.includes('analytics.read')&&!x.actions.includes('person.read_directory')&&!x.actions.includes('plan.read')));
 const removed=nativeNavigationPlan({grants:[a,s,l],available,dashboardChoices:[ca,cb,cl],shiftChoices:[cs]});
 assert(!removed.contexts.some(x=>x.grant_id===b.id));
 assert.equal(nativeNavigationPlan({grants:[a],available,dashboardChoices:[{...ca,profile:l.code}]}).contexts.length,0);
 assert.equal(nativeNavigationPlan({grants:[a],available,dashboardChoices:[ca,ca]}).contexts.length,0);
 assert.equal(nativeNavigationPlan({grants:[s],available:available.filter(k=>k!=='lc9.shift.read'),shiftChoices:[cs]}).contexts.length,0);
 assert.equal(nativeNavigationPlan({grants:[a],available,dashboardChoices:[ca],menu:[{action:'center.read',place:'hidden'}]}).contexts.length,0);
});

test('CLEAN-4D2C1 all native menus have unique known destinations and use only available actions',()=>{
 assert.deepEqual(Object.keys(LC9_NATIVE_MENUS).sort(),Object.keys(LC9_NATIVE_PROFILES).sort());
 for(const [code,primary] of Object.entries(LC9_NATIVE_MENUS)){
  assert(primary.length,code);assert.equal(new Set(primary).size,primary.length,code);
  const preset=[...ROLE_PRESETS,...LC9_LEADERSHIP_PRESETS,LC9_EFFECT_PRESET,...LC9_FINANCE_PRESETS].find(p=>p.code===code),g=grant(preset.key.toUpperCase(),preset.scope);
  const available=[...primary.filter((_,i)=>i%2===0),'assistant.read'].filter((a,i,x)=>x.indexOf(a)===i);
  const v=nativeNavigationPlan({grants:[g],available});
  assert.equal(new Set(v.menu.map(x=>x.action)).size,v.menu.length,code);
  assert.deepEqual(v.menu.map(x=>x.action).sort(),available.sort(),code);
  assert(v.menu.every(x=>['main','more','hidden'].includes(x.place)),code);
 }
 const available=['plan.read','calendar.read','person.read_basic','sop.read_effective','sop.constructor','frv.read','instruction.view','center.read','roi.read','analytics.read','org.read','task.read','matrix.read','sop.approvals','lc9.admin.overview','lc9.admin.accounts','lc9.access.manage','lc9.admin.integrations','lc9.admin.journal','profession.read','position.read','shift.read','import.view'];
 const v=keys=>nativeNavigationPlan({grants:keys.map(k=>grant(k,k==='TRAINEE'||k==='EMPLOYEE'?'self':k==='INSTRUCTOR'?'assigned':'unit_tree')),available});
 const main=x=>x.menu.filter(y=>y.place==='main').map(y=>y.action);
 assert.deepEqual(main(v(['TRAINEE','EMPLOYEE'])),['plan.read','calendar.read','sop.read_effective']);
 assert(main(v(['TRAINEE','INSTRUCTOR'])).includes('sop.constructor'));
 assert.equal(main(v(['TRAINEE','INSTRUCTOR'])).filter(a=>a==='plan.read').length,1);
 assert.deepEqual(main(v(['ACCESS_ADMIN'])),['lc9.admin.overview','lc9.admin.accounts','lc9.access.manage','lc9.admin.integrations','lc9.admin.journal']);
 assert(v(['ACCESS_ADMIN']).menu.filter(x=>!main(v(['ACCESS_ADMIN'])).includes(x.action)).every(x=>x.place==='hidden'));
 assert.deepEqual(main(v(['REFERENCE_ADMIN'])),['org.read','import.view']);
 assert.deepEqual(main(v(['TWI_PORTAL_HEAD'])),['center.read','task.read','analytics.read','org.read','plan.read','calendar.read']);
 assert.deepEqual(main(v(['TWI_PORTAL_HEAD','TWI_EFFECT_PLANNER'])),['center.read','roi.read','task.read','analytics.read','org.read','plan.read','calendar.read']);
 assert(!main(v(['INSTRUCTOR'])).includes('center.read'));
 assert.deepEqual(nativeNavigationPlan({grants:[grant('TRAINEE'),{id:'copy',code:'CUSTOM',scope:'self'}],available}).menu,[]);
 assert.equal(nativeNavigationPlan({grants:[grant('TRAINEE')],available,menu:[{action:'plan.read',place:'hidden'}]}).start,'calendar.read');
});

test('native published layouts are a presentation ceiling and merge without duplicate routes',()=>{
 const code='LC81_TWI_TRAINEE',items=nativeMenuDefinition(code);
 assert(validNativeMenu(code,items));assert(!validNativeMenu(code,[...items,{action:'sop.constructor',group:'Рабочие разделы',place:'main'}]));
 const admin=nativeMenuDefinition('LC81_TWI_ACCESS_ADMIN');
 assert(!validNativeMenu('LC81_TWI_ACCESS_ADMIN',admin.map(x=>x.action==='lc9.access.manage'?{...x,place:'hidden'}:x)));
 const edited=[items[1],{...items[0],place:'hidden'},items[2]],available=['plan.read','calendar.read','sop.read_effective','person.read_basic'];
 const v=nativeNavigationPlan({grants:[grant('TRAINEE')],available,roleMenus:{[code]:edited}});
 assert.equal(v.start,'calendar.read');assert.deepEqual(v.menu.filter(x=>x.place==='main').map(x=>x.action),['calendar.read','sop.read_effective']);
 const combined=nativeNavigationPlan({grants:[grant('TRAINEE'),grant('INSTRUCTOR','assigned')],available,roleMenus:{[code]:edited}});
 assert.equal(combined.menu.find(x=>x.action==='plan.read').place,'main');assert.equal(new Set(combined.menu.map(x=>x.action)).size,combined.menu.length);
});

test('CLEAN-6K explicit financial profiles expose ROI, without inheriting planning or confirmation',()=>{
 for(const k of ['TWI_FACT_REGISTRAR','TWI_FACT_VERIFIER']){
  const nav=nativeNavigationPlan({grants:[grant(k,'unit_tree')],available:['roi.read']});
  assert.equal(nav.start,'roi.read');assert.deepEqual(nav.menu.filter(x=>x.place==='main').map(x=>x.action),['roi.read']);
 }
 const [r,v]=LC9_FINANCE_PRESETS;
 assert(r.permissions.includes('roi.fact.create')&&!r.permissions.includes('roi.fact.confirm'));
 assert(v.permissions.includes('roi.fact.confirm')&&!v.permissions.includes('roi.fact.create')&&!v.permissions.includes('roi.fact.save'));
 for(const p of [r,v])assert(!p.permissions.some(k=>k.startsWith('sop.approval.')||k.startsWith('lc9.')||['roi.create','roi.plan','roi.measure'].includes(k)));
});

test('Assigned dashboards: one role automatically, distinct profiles only by administrator, exact same-profile areas',()=>{
 const ctx=(grant_id,profile,route='center.read')=>({grant_id,profile,actions:[route]});
 const a=ctx('a','LC81_TWI_LINE_MANAGER'),b=ctx('b',a.profile),c=ctx('c','LC81_TWI_INTERNAL_TRAINER'),d=ctx('d','LC81_TWI_SHIFT_HEAD','lc9.shift.read');
 const all=[a,b,c,d],auto=dashboardAssignments(all);
 assert.equal(auto['center.read'].status,'requires_admin');assert.equal(auto['center.read'].grant_id,null);assert.deepEqual(auto['center.read'].areas,[]);
 assert.equal(auto['lc9.shift.read'].grant_id,'d');
 const same=dashboardAssignments([a,b]);assert.equal(same['center.read'].grant_id,'a');assert.deepEqual(same['center.read'].areas,['a','b']);
 const chosen=dashboardAssignments(all,{rev:1,grants:{'center.read':'b'}});assert.equal(chosen['center.read'].grant_id,'b');assert.deepEqual(chosen['center.read'].areas,['a','b']);
 const revoked=dashboardAssignments([a,c,d],{rev:1,grants:{'center.read':'b'}});assert.equal(revoked['center.read'].status,'unavailable');assert.deepEqual(revoked['center.read'].areas,[]);
 assert.equal(dashboardAssignments(all,{rev:1,grants:{'center.read':'d'}})['center.read'].status,'unavailable');
});

test('LC9 Push automatic labels are human descriptions, not identity keys',()=>{
 assert.equal(automaticPushLabel('Mozilla/5.0 (Linux; Android 16) Chrome/150'),'Android · Chrome');
 assert.equal(automaticPushLabel('Mozilla/5.0 (Windows NT 10.0) Edg/150'),'ПК · Edge');
 assert.equal(automaticPushLabel('Mozilla/5.0 (iPhone) Version/18 Safari/605'),'iPhone / iPad · Safari');
 assert.equal(automaticPushLabel('Mozilla/5.0 (Macintosh) Firefox/145'),'Mac · Firefox');
});

import {sopStepIssues,hasSopKeyMomentsAndReason} from '../src/modules/library/sop-step-quality.js';
test('UX-6 SOP issue fields retain stable identities and reflect the current order',()=>{
 const good={source_id:'42',action:'Проверить',key_points:['Зафиксировать'],reason:'Безопасность',seconds:10,photo:true};
 const bad={...good,source_id:'73',action:' ',key_points:[' '],reason:'',seconds:0,photo:false};
 assert(hasSopKeyMomentsAndReason(good));assert(!hasSopKeyMomentsAndReason(bad));assert.deepEqual(sopStepIssues([good]),[]);
 const a=sopStepIssues([good,bad]),b=sopStepIssues([bad,good]);
 assert.deepEqual(a.map(x=>x.field),['action','key_points','reason','duration','photo']);assert(a.every(x=>x.step_id==='73'&&x.position===2));assert.deepEqual(b,a.map(x=>({...x,position:1})));
 assert.equal(sopStepIssues([{...bad,source_id:null}])[0].step_id,null);assert(sopStepIssues([bad,bad]).every(x=>x.step_id===null));
});

import {taskRecipientLabel} from '../server/lc81/lc9-org-links.mjs';
test('UX-6 recipient label distinguishes confirmed schedule from unavailable data',()=>{
 assert.equal(taskRecipientLabel('Иванов И.И.','Механики','График 5/2'),'Иванов И.И. · Механики · График 5/2');
 assert.equal(taskRecipientLabel('Иванов И.И.',null,null),'Иванов И.И. · Подразделение недоступно · График не подтверждён / недоступен');
});

test('UX-8 native defaults do not promote incidental authorized routes to More',()=>{
 const available=['plan.read','calendar.read','sop.read_effective','person.read_basic','task.read','instruction.view','assistant.read','audit.history.read','sop.constructor','frv.read'];
 const v=nativeNavigationPlan({grants:[grant('INSTRUCTOR','assigned')],available});
 assert.deepEqual(v.menu.filter(x=>x.place!=='hidden').map(x=>x.action),['plan.read','calendar.read','person.read_basic','sop.read_effective','sop.constructor','frv.read']);
 assert.deepEqual(v.menu.filter(x=>x.place==='hidden').map(x=>x.action).sort(),['assistant.read','audit.history.read','instruction.view','task.read'].sort());
 assert.equal(v.start,'plan.read');
 for(const code of Object.keys(LC9_NATIVE_MENUS)){
  const a=Object.keys(LC9_NATIVE_PROFILES).includes(code);
  assert(a);
  const x=nativeNavigationPlan({grants:[{id:code,code,scope:'unit_tree'}],available:[...new Set([...LC9_NATIVE_MENUS[code],'assistant.read','audit.history.read'])]});
  assert.equal(x.menu.find(m=>m.action==='assistant.read').place,'hidden',code);
  assert(!x.menu.some(m=>m.place==='more'),code);
 }
});
test('UX-8 shop and chief engineer combined starts preserve the exact grants',()=>{
 const head=grant('PRODUCTION_HEAD','unit_tree','shop'),unit=grant('UNIT_HEAD','unit_tree','unit'),chief=grant('CHIEF_ENGINEER','unit_tree','chief');
 const choice=(g,leadership)=>({grant_id:g.id,profile:g.code,role:g.code,title:g.code,unit:g.id,unit_id:g.id,leadership,instructors:false});
 const available=['plan.read','center.read','lc9.leadership.read','calendar.read','org.read','sop.read_effective','analytics.read','task.read'];
 const shop=nativeNavigationPlan({grants:[unit,head],available,dashboardChoices:[choice(unit,false),choice(head,true)]});
 assert.equal(shop.start,'lc9.leadership.read');
 assert.equal(shop.menu.find(x=>x.action==='center.read').place,'hidden');
 assert.equal(shop.contexts.length,2);
 const engineering=nativeNavigationPlan({grants:[unit,chief],available,dashboardChoices:[choice(unit,false),choice(chief,false)]});
 assert.equal(engineering.start,'center.read');
 assert.equal(dashboardAssignments(engineering.contexts)['center.read'].grant_id,'chief');
 assert.equal(dashboardAssignments(engineering.contexts,{rev:1,grants:{'center.read':'unit'}})['center.read'].grant_id,'unit');
 assert.equal(dashboardAssignments(engineering.contexts,{rev:2,grants:{'center.read':'revoked'}})['center.read'].status,'unavailable');
});

test('UX-11 combined native menus separate task creation, author returns and staff directory',()=>{
 const available=['plan.read','calendar.read','sop.read_effective','person.read_basic','person.read_directory','task.read','sop.constructor','sop.approvals','frv.read','center.read','org.read','analytics.read'];
 const main=x=>x.menu.filter(m=>m.place==='main').map(m=>m.action);
 const instruction=grant('INSTRUCTOR','assigned'),author=grant('SOP_AUTHOR','unit_tree'),head=grant('UNIT_HEAD','unit_tree');
 const own=nativeNavigationPlan({grants:[instruction],available});
 assert(!main(own).includes('task.read'));assert(own.menu.some(x=>x.action==='task.read'&&x.place==='hidden'));
 const setter=nativeNavigationPlan({grants:[instruction],available,permissions:['task.create']});
 assert(main(setter).includes('task.read'));
 const draft=nativeNavigationPlan({grants:[author],available});assert(!main(draft).includes('sop.approvals'));assert(draft.menu.some(x=>x.action==='sop.approvals'&&x.place==='hidden'));
 const combined=nativeNavigationPlan({grants:[instruction,head],available});
 assert(main(combined).includes('person.read_directory'));assert(!main(combined).includes('person.read_basic'));assert(combined.menu.some(x=>x.action==='person.read_basic'&&x.place==='hidden'));
 assert.equal(main(combined).filter(x=>x==='plan.read').length,1);
});
test('UX-11 safety head combined with line manager keeps the exact safety dashboard by default',()=>{
 const a={grant_id:'safety',profile:'LC81_TWI_SAFETY_HEAD',actions:['center.read']},b={grant_id:'line',profile:'LC81_TWI_LINE_MANAGER',actions:['center.read']};
 assert.equal(dashboardAssignments([a,b])['center.read'].grant_id,'safety');
 assert.equal(dashboardAssignments([a,b],{rev:1,grants:{'center.read':'line'}})['center.read'].grant_id,'line');
 assert.equal(dashboardAssignments([a,b],{rev:2,grants:{'center.read':'revoked'}})['center.read'].status,'unavailable');
});

test('UX-12 narrow work views are presentation-only, scoped to assigned live cabinet',()=>{
 const shift={start:'lc9.shift.read',menu:[{action:'lc9.shift.read',place:'main'},{action:'calendar.read',place:'main'},{action:'matrix.read',place:'hidden'}]};
 const a={'lc9.shift.read':{grant_id:'s',profile:'LC81_TWI_SHIFT_HEAD',areas:['s']}};
 const views=nativeScopedViews(shift,a);
 assert.deepEqual(views.map(x=>x.view),['calendar','people','training','matrix','tasks','analytics']);
 assert.equal(views[0].place,'hidden');assert.equal(views[0].context,'calendar.read');
 assert.equal(views.find(x=>x.view==='matrix').place,'main');
 assert(views.every(x=>x.base==='lc9.shift.read'&&x.action.startsWith('lc9.shift.view.')));
 assert.deepEqual(nativeScopedViews(shift,{}),[]);
 assert.deepEqual(nativeScopedViews(shift,a,{'LC81_TWI_SHIFT_HEAD':[]}),[]);
 const leader={start:'lc9.leadership.read',menu:[{action:'lc9.leadership.read',place:'main'}]};
 for(const [role,wanted] of [['PRODUCTION_HEAD',['calendar','shifts','units','tasks','analytics']],['PRODUCTION_DIRECTOR',['calendar','leaders','units','tasks','analytics']],['COMMERCIAL_DIRECTOR',['calendar','shifts','units','tasks','analytics']]]){
  const v=nativeScopedViews(leader,{'lc9.leadership.read':{grant_id:'l',profile:'LC81_TWI_'+role,areas:['l']}});
  assert.deepEqual(v.map(x=>x.view),wanted);assert(v.every(x=>x.base==='lc9.leadership.read'&&x.place==='main'));
 }
});

test('UX-14 scoped menu extensions are validated, role-bound and preserve old publications',()=>{
 const code='LC81_TWI_SHIFT_HEAD',base=nativeMenuDefinition(code),ext=nativeScopedMenuEntries(code);
 const items=[...base,...ext.map(({action,group,place})=>({action,group,place:action.endsWith('.matrix')?'main':place}))];
 assert.equal(validNativeMenu(code,base),true);assert.equal(validNativeMenu(code,items),true);
 assert.equal(validNativeMenu(code,items.slice(0,-1)),false);
 assert.equal(validNativeMenu(code,[...items.slice(0,-1),{action:'lc9.leadership.view.units',group:'Рабочие разделы',place:'main'}]),false);
 const nav={start:'lc9.shift.read',menu:[{action:'lc9.shift.read',place:'main'}]},a={'lc9.shift.read':{grant_id:'s',profile:code,areas:['s']}};
 assert.deepEqual(nativeScopedViews(nav,a,{[code]:base}),[]);
 const views=nativeScopedViews(nav,a,{[code]:items});
 assert.equal(views.length,ext.length);assert.equal(views.find(v=>v.view==='matrix').place,'main');assert.equal(views.filter(v=>v.place==='main').length,1);
 assert.deepEqual(nativeScopedViews(nav,{}, {[code]:items}),[]);
 assert.deepEqual(nativeScopedViews(nav,{'lc9.shift.read':{grant_id:'x',profile:'LC81_TWI_PRODUCTION_HEAD'}}, {[code]:items}),[]);
 assert.equal(nativeScopedMenuEntries('LC81_TWI_TRAINEE').length,0);
 const auto=[...base,...nativeScopedMenuEntries(code,{defaultLayout:true}).map(({action,group,place})=>({action,group,place}))];
 assert(validNativeMenu(code,auto));assert.deepEqual(nativeScopedViews(nav,a,{[code]:auto}).map(({action,place})=>({action,place})),nativeScopedViews(nav,a).map(({action,place})=>({action,place})));
});

test('UX final trainer approval is configurable, legacy menus keep previously automatic route, no permission change',()=>{
 const code='LC81_TWI_INTERNAL_TRAINER',base=nativeMenuDefinition(code),legacy=base.filter(x=>x.action!=='sop.approvals');
 assert(validNativeMenu(code,base));assert(validNativeMenu(code,legacy));
 assert(!validNativeMenu(code,base.filter(x=>x.action!=='audit.read')));
 const hidden=base.map(x=>x.action==='sop.approvals'?{...x,place:'hidden'}:x);
 const available=base.map(x=>x.action),grants=[grant('INTERNAL_TRAINER','unit_tree')];
 const get=(items,allowed=available)=>nativeNavigationPlan({grants,available:allowed,roleMenus:items?{[code]:items}:{}});
 for(const items of [null,legacy,base])assert.equal(get(items).menu.filter(x=>x.action==='sop.approvals'&&x.place==='main').length,1);
 assert.equal(get(hidden).menu.find(x=>x.action==='sop.approvals').place,'hidden');
 assert(!get(base,available.filter(x=>x!=='sop.approvals')).menu.some(x=>x.action==='sop.approvals'));
 const combined=nativeNavigationPlan({grants:[...grants,grant('SOP_AUTHOR')],available,roleMenus:{[code]:legacy}});
 assert.equal(combined.menu.filter(x=>x.action==='sop.approvals'&&x.place==='main').length,1);
 assert.deepEqual(legacy,base.filter(x=>x.action!=='sop.approvals'),'Legacy input must not be mutated');
});
