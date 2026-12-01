// Actual domain and navigation inventory. Not a security audit or a grant.
import fs from 'node:fs/promises';
import {parse} from 'acorn';
import {pilotSql} from '../server/lc74-store.mjs';
import {createDb,definitions,rows} from '../src/core/db.js';
import {DOMAIN_TYPES} from '../src/modules/library/domain.js';
import {READ_ACTIONS,RESOURCE_TABLES,REFERENCE_CREATE_TYPES,COMMAND_ACTIONS,DIRECTORIES,DETAIL_ACTIONS,LIBRARY_COMMANDS} from '../server/lc81/access-contract.mjs';
const {SQL,schema,migration}=await pilotSql(),db=createDb(SQL,schema,migration);
try{
 const source=await fs.readFile('src/ui/navigation.js','utf8'),ast=parse(source,{ecmaVersion:'latest',sourceType:'module'});
 const nav=ast.body.map(n=>n.type==='ExportNamedDeclaration'?n.declaration:n).flatMap(n=>n?.type==='VariableDeclaration'?n.declarations:[]).find(n=>n.id.name==='navGroups')?.init;
 if(nav?.type!=='ArrayExpression')throw Error('Missing navGroups');
 const pageSupport={instruction:'training.read + training.detail / stage',internship:'program.read + training.enrollment.read (internship filter)',mentoring:'scoped mentor workspace + person card',storage:'bootstrap admin; verified offline backup / restore',ai:'assistant.read + authorized source, assistant.cloud optional',profession:'profession.read',position:'position.read',work_shift:'shift.read',skill_category:'category.read',rating_scale:'scale.read',business_role:'role.read',person_assignment:'employment.read, employment.detail',role_assignment:'role_assignment.read',forms:'forms.read, forms.export',import_xlsx:'directory read/create/update + conflict preview',journal:'training.read, training.detail',retraining:'training.read, training.detail + source rights',sop_evaluation:'sop.evaluation.read, sop.evaluation.create',home:'center.read',my_plan:'plan.read',analytics:'analytics.read + 11 detailed subject reports, protected source cohort and XLSX',metrics:'metrics.read',person:'person.read_directory',org_unit:'org.read',equipment:'equipment.read',workplace:'workplace.read',operation:'operation.read',sop:'sop.read_effective',sop_constructor:'sop.create',twi_plans:'sop.read_twi',twi:'training.read',skills:'matrix.read, requirement.read, coverage.read',skill:'skill.read',practical:'assessment.read',actions:'task.read',calendar:'calendar.read, calendar.detail',frv:'frv.read',programs:'program.read, training.enrollment.read',preparation:'preparation.read',appointments:'authorization.read',development:'development.read',knowledge_bank:'bank.read',self_eval:'self.read',audit:'audit.read; audit.history.read / audit.history.import; native mobile exchange',roi:'roi.read, roi.detail'};
 const sections=nav.elements.map(g=>({group:g.elements[0].value,pages:g.elements[1].elements.map(p=>({id:p.value,qa:['person','org_unit','equipment','workplace','operation','profession','position','work_shift','rating_scale'].includes(p.value)?'shared field controls + scoped read/write':['sop','sop_constructor','twi_plans','frv'].includes(p.value)?'scoped draft/editor, linked materials and LC8.3 fixed approval routes':['twi','skills','appointments','programs','preparation','development','knowledge_bank','self_eval','audit','actions','skill','practical','calendar','roi','home','my_plan','analytics','metrics','person_assignment','forms','journal','retraining','sop_evaluation','import_xlsx','ai','instruction','internship','mentoring','storage'].includes(p.value)?'scoped typed work commands and detailed projections':pageSupport[p.value]?'limited projection only':'not connected; deny'}))}));
 // Inspect the actual protected navigation, not an assumed page count.
 const portal=parse(await fs.readFile('server/lc81/portal.js','utf8'),{ecmaVersion:'latest',sourceType:'module'});
 const mapped=portal.body.filter(n=>n.type==='VariableDeclaration').flatMap(n=>n.declarations).find(n=>n.id.name==='pageActions')?.init;
 if(mapped?.type!=='ObjectExpression')throw Error('Missing protected pageActions');
 const actual=new Map(mapped.properties.map(p=>[p.key.name||p.key.value,p.value.elements.map(x=>x.value)]));
 // Explicit retirement in the LC9 protected server; keep the standalone
 // navigation inventory and never mistake a removed page for a missing mapping.
 const retiredPages={supplements:'LC9.5 CLEAN-2B: protected supplement workflow removed',certification:'LC9.5 CLEAN-2C: protected certificate and appointment registers removed'};
 const retiredActions=['order.read','order.detail','order.register','supplement.read','supplement.detail','supplement.create','supplement.revise','supplement.decide','credential.read','credential.register','credential.revoke','appointment.read','appointment.register','appointment.revoke'];
 const declaredActions=new Set([...READ_ACTIONS,...COMMAND_ACTIONS,...DETAIL_ACTIONS]);
 for(const action of retiredActions){
  if(declaredActions.has(action)||[...actual.values()].some(list=>list.includes(action)))throw Error('Retired protected action restored: '+action);
 }
 for(const id of Object.keys(retiredPages)){
  if(actual.has(id)||Object.hasOwn(pageSupport,id))throw Error('Retired protected page restored: '+id);
  if(!sections.some(group=>group.pages.some(page=>page.id===id)))throw Error('Retirement inventory changed; review page: '+id);
 }
 for(const section of sections)for(const page of section.pages){
  page.destinations=actual.get(page.id)||[];
  if(Object.hasOwn(retiredPages,page.id)){
   page.contract=retiredPages[page.id];
   page.qa='retired; protected access denied';
   page.status='retired';
   continue;
  }
  page.contract=pageSupport[page.id]||null;
  if(!page.destinations.length||!page.contract)throw Error('Unmapped original page: '+page.id);
  page.status='mapped';
 }
 if(sections.reduce((n,s)=>n+s.pages.length,0)!==47)throw Error('Original navigation changed; review mapping');
 const entities=[...new Set([...Object.keys(definitions),...Object.keys(DOMAIN_TYPES)])].sort().map(type=>({type,qaCreate:type==='person_assignment'?'employment.transfer / person.create':type==='schedule_event'?'calendar.plan':type==='economic_effect'?'roi.create':type==='economic_fact'?'roi.fact.create':type==='skill_category'?'skill.category.create':type==='skill'?'skill.create/from_sop':type==='role_requirement'?'requirement.create':type==='coverage_requirement'?'coverage.save':type==='development_plan'?'development.create/from_matrix':type==='development_goal'?'development.goal.create':type==='audit_session'?'audit.create':type==='mentor_self_evaluation'?'self.create':type==='twi_knowledge_bank'?'bank.save':type==='action_item'?'task.create':type==='checklist_version'?'mentor.method.install':type==='mentor_order'||type==='twi_supplement'?'retired; denied':type==='twi_preparation_fact'?'preparation.shift/safety/internship/questions/commission':type==='training_program'?'program.create':type==='training_enrollment'?'training.enrollment.create':type==='training_task_result'?'training.enrollment.result':type==='twi_preparation'?'preparation.create':type==='mentor_credential'||type==='mentor_appointment'?'retired; denied':type==='mentor_authorization'?'authorization.register':type==='training_assignment'?'training.create':type==='training_session'?'training.stage':type==='training_verification'?'training.verify':type==='assessment_session'?'training.practical, training.qualify, assessment.general':type==='admission_decision'?'training.admit':type==='competency_matrix'?'matrix.create':type==='document'?'sop.create':type==='frv_study'?'frv.create':Object.hasOwn(DIRECTORIES,type)&&DIRECTORIES[type].create?DIRECTORIES[type].create:REFERENCE_CREATE_TYPES.includes(type)?'bootstrap admin only; synthetic reference':'denied',qaUpdate:type==='person_assignment'?'employment.transfer (close + create), admin.employment-end':type==='role_assignment'?'admin.role-end':type==='schedule_event'?'calendar.complete/cancel/replan':type==='economic_effect'?'roi.plan/measure/reschedule/cancel/target/twi_basis':type==='economic_fact'?'roi.fact.save/confirm/void':type==='role_requirement'?'requirement.close':type==='coverage_requirement'?'coverage.save':type==='development_plan'?'development.close':type==='development_goal'?'development.goal.close':type==='audit_session'?'audit.void':type==='mentor_order'||type==='twi_supplement'?'retired; denied':type==='training_program'?'program.retire':type==='training_enrollment'?'training.enrollment.finish/cancel':type==='mentor_credential'||type==='mentor_appointment'?'retired; denied':type==='mentor_authorization'?'authorization.revoke':type==='training_assignment'?'two-person approval, reschedule, cancel':type==='competency_matrix'?'matrix.retire':type==='document'?'sop.edit_draft, sop.revise, sop.passport, sop.from_frv':type==='frv_study'?'frv.edit_draft, frv.finalize':Object.hasOwn(DIRECTORIES,type)&&DIRECTORIES[type].update?DIRECTORIES[type].update:type==='action_item'?'task.start/link/cancel/verify, task.implement_own; scoped server and domain checks':'denied',qaArchive:Object.hasOwn(DIRECTORIES,type)?DIRECTORIES[type].archive||'denied':'denied'}));
 const tables=rows(db,"SELECT name,type FROM sqlite_master WHERE type IN('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name").map(t=>({...t,qaDirectAccess:'denied'}));
 for(const t of REFERENCE_CREATE_TYPES)if(!Object.hasOwn(definitions,t))throw Error('Missing existing directory '+t);
 for(const t of Object.values(RESOURCE_TABLES))if(!tables.some(x=>x.name===t))throw Error('Missing projection table '+t);
 const inventory={mode:'LC8.1 QA, default deny',readActions:READ_ACTIONS,commandActions:COMMAND_ACTIONS,detailActions:DETAIL_ACTIONS,counts:{pages:sections.reduce((n,g)=>n+g.pages.length,0),mappedPages:sections.flatMap(g=>g.pages).filter(p=>p.status==='mapped').length,retiredPages:sections.flatMap(g=>g.pages).filter(p=>p.status==='retired').length,eventTypes:entities.length,tablesAndViews:tables.length},sections,entities,tables};
 await fs.mkdir('artifacts',{recursive:true});await fs.writeFile('artifacts/lc81-access-inventory.json',JSON.stringify(inventory,null,2)+'\n');
 console.log('LC8.1 inventory '+JSON.stringify(inventory.counts));
}finally{db.close()}
