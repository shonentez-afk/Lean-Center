import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {fixture,SQL,makeSop} from './lc4-fixture.mjs';
import {completedMonths,seedAnnualModules} from './lc826-annual-modules-fixture.mjs';
import {seedAnnualPreparations} from './lc828-annual-preparation-fixture.mjs';
import {prepareSnapshot,uuid} from '../src/core/db.js';
import {copyPilotCheckpoint} from '../server/lc74-store.mjs';
import {migratePilotCopy} from '../server/lc81/maintenance.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {RC1_CRITERIA} from '../src/modules/training/builtin-forms.js';
import {currentStandard} from '../src/modules/training/training-facts.js';
import {jiStages} from '../src/modules/training/domain.js';
export const context=(command,operation_id,id=null,revision_id=null)=>({kind:'sop',command,id,revision_id,operation_id,origin_id:null,origin_revision:null});
export const request=(context,expected_revision,title,text)=>({request_id:uuid(),context,expected_revision,title,code:null,observed_at:null,text});
export async function setupApproval({pushConfig=null,pushSender=undefined,emailConfig=null,emailSender=undefined,annualHistory=false,annualModules=false,annualPreparation=false,workplaceQr=false,workplaceWork=false,lc9Org=false,lc9ShiftWork=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc83-approval-'));
 let f,store;
 try{
  const months=annualModules||annualPreparation?completedMonths():null;
  f=await fixture(months?{startOn:months[0]}:{});const w=f.w,site=w.edit('org_unit',null,{code:'LC83-SITE',name:'Учебный завод',kind:'Предприятие',parent_id:null});
  w.edit('org_unit',f.unit,{code:'QA',name:'Учебный участок',kind:'Участок',parent_id:site});
  const unitB=w.edit('org_unit',null,{code:'LC83-B',name:'Другой участок',kind:'Участок',parent_id:site});
  const adminRole=w.edit('business_role',null,{code:'LC83-ADMIN',name:'Администратор'}),managerRole=w.edit('business_role',null,{code:'LC83-MANAGER',name:'Управляющий центром TWI'});
  const assign=(person_id,role_id)=>w.edit('role_assignment',null,{person_id,role_id,valid_from:'2020-01-01',valid_to:null});
  const managerAssignment=assign(f.actor,managerRole);
  const defs={safety:['SAFETY_HEAD','Руководитель ОТ',['safety']],engineering:['CHIEF_ENGINEER','Главный инженер',['engineering']],twi:['INTERNAL_TRAINER','Внутренний тренер',['twi']],director:['DIRECTOR','Директор предприятия',['director','publish','withdraw']],leader:['UNIT_HEAD','Руководитель участка',[]]};
  const roles={},people={};
  for(const [k,[code,name]] of Object.entries(defs))roles[k]=w.edit('business_role',null,{code,name});
  for(const [name,role,unit] of [['safety','safety',f.unit],['safety2','safety',f.unit],['outside','safety',unitB],['engineering','engineering',f.unit],['twi','twi',f.unit],['uncertified','twi',f.unit],['director','director',site],['leader','leader',f.unit],['outsideLeader','leader',unitB]]){
   const person=w.edit('person',null,{employee_code:'LC83-'+name,display_name:'Учебный '+name});
   w.edit('person_assignment',null,{person_id:person,unit_id:unit,profession_id:null,position_id:null,shift_id:null,shift_code:null,valid_from:'2020-01-01',valid_to:null});
   people[name]={person,assignment:assign(person,roles[role]),unit};
  }
  let orgPilot=null;
  if(lc9Org){
   const shiftA=w.edit('work_shift',null,{code:'LC9-A',name:'Смена №1'}),shiftB=w.edit('work_shift',null,{code:'LC9-B',name:'Смена №1'});
   const members={};
   for(const [name,unit,shift] of [['a',f.unit,shiftA],['b',f.unit,null],['c',unitB,shiftB],['d',f.unit,null]]){
    const person=w.edit('person',null,{employee_code:'LC9-'+name,display_name:'Учебный LC9 '+name});
    const employment=w.edit('person_assignment',null,{person_id:person,unit_id:unit,profession_id:null,position_id:null,shift_id:shift,shift_code:null,valid_from:'2020-01-01',valid_to:null});
    members[name]={person,employment};
   }
   if(lc9ShiftWork)for(const [k,label] of [['ws','Работник матрицы LC9'],['ws2','Работник без оценки LC9']]){
    const person=w.edit('person',null,{employee_code:'LC9-'+k,display_name:label});
    const employment=w.edit('person_assignment',null,{person_id:person,unit_id:f.unit,profession_id:f.profession,position_id:null,shift_id:shiftA,shift_code:null,valid_from:'2020-01-01',valid_to:null});members[k]={person,employment};
   }
   orgPilot={shiftA,shiftB,members};
  }
  const cert=(await f.save('mentor_credential',{person_id:people.twi.person,kind:'certificate',role:'internal_trainer',number:'LC83-VT',issuer:'Учебный центр',issued_on:'2020-01-01',valid_until:null,evidence:'Учебный сертификат',registered_by:f.actor})).entity_id;
  await f.save('mentor_appointment',{person_id:people.twi.person,credential_id:cert,role:'internal_trainer',order_number:'LC83-ORDER',order_on:'2020-01-01',approved_by:f.actor,valid_from:'2020-01-01',valid_to:null,acknowledged_on:'2020-01-01',evidence:'Учебный приказ'});
  const assignment=await f.addAssignment();
  if(lc9ShiftWork&&orgPilot){
   const {members,shiftA}=orgPilot,due_on=new Date().toISOString().slice(0,10);
   const id=await f.addAssignment({trainee_id:members.ws.person,shift_id:shiftA,due_on});await f.approve(id);
   for(const stage of jiStages('classic').filter(x=>!['support','followup'].includes(x.phase)))await f.stage(id,stage.code);
   const practical=(await f.assess(id)).entity_id;await f.qualify(id,practical);await f.verify(id,'safety');await f.verify(id,'theory');await f.admit(id);
   const planned=await f.addAssignment({trainee_id:members.ws2.person,shift_id:shiftA,due_on});
   const requirement=(await f.save('role_requirement',{profession_id:f.profession,skill_id:f.skill,scale_id:f.scale,required_level:3,criticality:'normal',valid_from:'2020-01-01',valid_to:null})).entity_id;
   const schedule=(await f.save('schedule_event',{assignment_id:planned,owner_id:members.a.person,due_on})).entity_id;
   const foreignSchedule=(await f.save('schedule_event',{assignment_id:assignment,owner_id:members.a.person,due_on})).entity_id;
   orgPilot.work={assignment:id,planned,requirement,schedule,foreignSchedule};
  }
  const workplacePilot=workplaceQr||workplaceWork?await seedWorkplaceQr(f,unitB):null;
  const workplaceWorkPilot=workplaceWork?await seedWorkplaceWork(f,assignment,workplacePilot,people.twi.person):null;
  let history=null,modules=null,preparations=null;
  if(annualModules||annualPreparation)assign(f.actor,roles.twi);
  if(annualModules)modules=await seedAnnualModules(f,months);
  if(annualPreparation)preparations=await seedAnnualPreparations(f,months,{unitB,trainer:people.twi.person});
  if(annualHistory){
   // Twelve completed calendar months of valid native task events, not
   // directly inserted fake SQL rows. No notification journal exists yet.
   const now=new Date(),events=[],months=[],owners=[f.trainee,f.mentor,f.other];
   for(let m=12;m>=1;m--){
    const day=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-m,1)).toISOString().slice(0,10);months.push(day);
    for(let i=0;i<50;i++){
     const id=uuid(),owner_id=owners[(i+months.length)%3],event=(operation,expected_revision,payload,hour)=>({id:uuid(),entity_type:'action_item',entity_id:id,operation,expected_revision,payload,occurred_at:day+'T'+hour+':00:00.000Z'});
     events.push(event('create',0,{response_id:null,title:'Год QA '+day+' · '+i,owner_id,subject_id:null,due_on:day,kind:'corrective',priority:'normal'},'08'));
     if(i%2===0){
      events.push(event('update',1,{command:'implement',result:'Учебный факт'},'09'));
      events.push(event('update',2,{command:'verify',verifier_id:f.actor,audit_id:null,outcome:'effective',evidence:'Учебная независимая проверка'},'10'));
     }
    }
   }
   await w.applyContentEvents(events,f.readContent);
   history={months,tasks:600,events:events.length,perAuthor:events.filter(e=>e.operation==='create'&&e.payload.owner_id===f.trainee).length};
  }
  await w.acceptOwn(f.readContent);
  const source=path.join(root,'legacy'),target=path.join(root,'secure');
  await copyPilotCheckpoint({SQL,snapshot:await prepareSnapshot(w),readSource:f.readContent,target:source});
  const password=randomBytes(24).toString('base64url');
  await migratePilotCopy({source,target,siteId:site,adminRoleId:adminRole,managerRoleId:managerRole,login:'admin',password,siteTimeZone:'UTC'});
  store=await openSecureQA({dataDir:target,pushConfig,...(pushSender?{pushSender}:{}),emailConfig:typeof emailConfig==='function'?emailConfig(target):emailConfig,...(emailSender?{emailSender}:{})});
  const admin=store.authenticate('admin',password),users={};
  const account=async(name,person_id)=>users[name]={...await store.createAccount(admin.id,{person_id,login:name,password,generate:false}),person_id};
  const grant=async(name,assignment_id,unit_id)=>store.grant(admin.id,{account_id:users[name].id,assignment_id,scope:{kind:'unit_tree',unit_id},valid_to:null});
  await account('author',f.trainee);await account('observer',f.other);if(workplaceWork)await account('mentor',f.mentor);await account('manager',f.actor);await grant('manager',managerAssignment,site);
  for(const [k,def] of Object.entries(defs))await store.setPolicy(admin.id,{role_id:roles[k],revision:0,permissions:k==='leader'?['training.approve_head','training.read','training.detail','sop.read_history','sop.read_effective','person.read_basic','org.read','operation.read','skill.read','calendar.read','center.read','analytics.read','metrics.read']:def[2].map(x=>'sop.approval.'+x)});
  for(const [name,p] of Object.entries(people)){await account(name,p.person);p.grant=await grant(name,p.assignment,p.unit)}
  const day=store.adminData(admin.id).clock.day;
  const old=f.doc.id,document=f.doc.entity_id,operation=f.operation;
  const detail=(name,id,round=null)=>store.approvalDetail(users[name].id,1,id,round);
  const draft=async (action='Новая учебная операция',from=old)=>{
   const ctx=context('revise',operation,document,from),original=await store.openLibrary(users.author.id,1,ctx),src=await makeSop(action);
   return store.saveLibrary(users.author.id,1,request(ctx,original.expected_revision,action,src.text));
  };
  const passport=async d=>store.passportLibrary(users.author.id,1,{id:d.id,revision_id:d.revision_id,expected_revision:d.rev,print_format:'portrait',changed_on:day});
  const edit=async(d,action)=>{
   const ctx=context('save',operation,document,d.revision_id),src=await makeSop(action),info=detail('author',d.revision_id);
   return store.saveLibrary(users.author.id,1,request(ctx,info.document_rev,action,src.text));
  };
  const route=(id,mode='parallel',overrides={})=>({revision_id:id,expected_revision:detail('author',id).document_rev,mode,participants:['safety','engineering','twi','director','publish'].map(stage=>({stage,account_id:users[overrides[stage]||(stage==='publish'?'director':stage)].id,due_on:day})),note:'Учебный маршрут'});
  const submit=(id,mode='parallel',overrides={})=>store.submitSopApproval(users.author.id,1,route(id,mode,overrides));
  const decision=(name,id,stage,command='approve',note='')=>{
   const d=detail(name,id);return {revision_id:id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command,stage,note};
  };
  const change=(name,id,stage,command='approve',note='')=>store.changeSopApproval(users[name].id,1,decision(name,id,stage,command,note));
  const impact=(id,decision='retrain',reason='Учебная оценка последствий')=>{
   const d=detail('manager',id);return store.saveSopApprovalImpact(users.manager.id,1,{revision_id:id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,expected_impact_revision:d.impact.record?.rev??0,decision,reason});
  };
  const effective=(name='observer')=>store.listResources(users[name].id,'sop.read_effective').map(x=>x.revision_id);
  const cleanup=async()=>{await store.close();f.w.close();await fs.rm(root,{recursive:true,force:true})};
  return {root,target,store,admin,users,people,password,day,history,modules,preparations,workplacePilot,workplaceWorkPilot,orgPilot,old,document,operation,assignment,skill:f.skill,scale:f.scale,unit:f.unit,unitB,detail,draft,passport,edit,route,submit,decision,change,impact,effective,cleanup};
 }catch(e){if(store)await store.close();if(f)f.w.close();await fs.rm(root,{recursive:true,force:true});throw e}
}

// Isolated opt-in native-event fixture; no modifications to normal regression data.
async function seedWorkplaceQr(f,unitB){
 const w=f.w,place=(unit_id,code,name)=>w.edit('workplace',null,{unit_id,code,name}),
  op=(unit_id,workplace_id,code,name)=>w.edit('operation',null,{unit_id,workplace_id,equipment_id:null,code,name,criticality:'normal'});
 const multi=f.workplace,single=place(f.unit,'QR-ONE','Пост одиночной операции'),empty=place(f.unit,'QR-EMPTY','Свободный стол'),other=place(unitB,'QA-WP','Стенд');
 const secondOp=op(f.unit,multi,'QR-OP-2','Вторая операция стенда'),singleOp=op(f.unit,single,'QR-OP-3','Одиночная операция'),otherOp=op(unitB,other,'QR-OP-4','Операция другого участка');
 async function publish(operation_id,code,title){
  const s=await makeSop(title);f.sources.set(s.source.sha256,s);
  const e=await f.save('document',{command:'create',code,title,operation_id,source:s.source,projection:s.projection});
  await f.save('document',{command:'passport',revision_id:e.id,print_format:'portrait',changed_on:'2026-01-20'},e.entity_id);
  for(const command of ['submit','approve','effect'])await f.save('document',{command,revision_id:e.id,actor_id:f.actor,note:''},e.entity_id);
  return {document_id:e.entity_id,revision_id:e.id,operation_id,code,title};
 }
 const a=await publish(f.operation,'QR-SOP-A','Вторая инструкция первой операции'),b=await publish(secondOp,'QR-SOP-B','Инструкция второй операции'),c=await publish(singleOp,'QR-SOP-C','Инструкция одиночного поста'),d=await publish(otherOp,'QR-SOP-D','Инструкция другого участка');
 return {multi,single,empty,other,secondOp,singleOp,otherOp,docs:[a,b,c,d]};
}

async function seedWorkplaceWork(f,assignment,p,auditor){
 const method=(await f.save('checklist_version',{format:'lean-audit-checklist-v1',title:'QA RC1 · 20 критериев',source_sha256:'d'.repeat(64),criteria:RC1_CRITERIA.map(({rc1_id,...q})=>q)})).entity_id;
 await f.approve(assignment);
 const plan=async(id,due_on)=>(await f.save('schedule_event',{assignment_id:id,owner_id:auditor,due_on})).entity_id;
 const audit=await plan(assignment,'2026-01-21'),secondAudit=await plan(assignment,'2026-01-22');
 const session=(await f.stage(assignment,'prepare')).entity_id;
 const category=f.w.edit('skill_category',null,{name:'QA навыки одиночного поста'}),skill=f.w.edit('skill',null,{category_id:category,operation_id:p.singleOp,name:'QA навык одиночного поста'});
 const authorization=(await f.save('mentor_authorization',{person_id:f.mentor,operation_id:p.singleOp,approved_by:f.actor,valid_from:'2020-01-01',valid_to:null,credential_id:f.certificate,appointment_id:f.appointment})).entity_id;
 const revision=p.docs[2].revision_id,source=currentStandard(f.w.working,revision).source;
 const singleAssignment=await f.addAssignment({revision_id:revision,source,authorization_id:authorization,skill_id:skill});
 await f.approve(singleAssignment);
 const singleAudit=await plan(singleAssignment,'2026-01-23');
 return {method,assignment,audit,secondAudit,session,singleAssignment,singleAudit,singleRevision:revision};
}
