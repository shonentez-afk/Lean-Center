import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {fixture,SQL,makeSop} from './lc4-fixture.mjs';
import {prepareSnapshot,readSnapshot,openDb,one,rows,uuid,meta,applyEvent,tx} from '../src/core/db.js';
import {openPilot,copyPilotCheckpoint,PILOT_STATE} from '../server/lc74-store.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {migratePilotCopy,copySecureCheckpoint} from '../server/lc81/maintenance.mjs';
import {readZip} from '../src/modules/training/local-docx.js';
import {excelJS} from '../server/lc81/form-commands.mjs';
import {builtinRC1Method} from '../src/modules/training/rc1-import.js';
import {QUESTION_BANK_V03} from '../src/modules/training/question-bank-v03.js';
import {READ_ACTIONS,PERMISSIONS,LC9_ADMIN_ACTIONS} from '../server/lc81/access-contract.mjs';
import {readManagerProjection} from '../server/lc81/read-policy.mjs';
import {monthBounds,matrixPreparationStart,dueMatrixPeriods,prepareDueMatrixPeriods,checkMatrixPeriodIntegrity,matrixPeriodCorrectionPreview,correctMatrixPeriod,checkMatrixLayoutIntegrity} from '../server/lc81/matrix-periods.mjs';
import {closedMatrixSnapshot,matrixFromRecord,matrixProjection,matrixWorkbook} from '../src/modules/training/matrix-view.js';
import {latestQualification} from '../src/modules/training/domain.js';
import {matrixWorkingDay,matrixReviewDue,changeMatrixCalendar,checkMatrixCycleIntegrity} from '../server/lc81/matrix-cycle.mjs';
import {checkMatrixRuleIntegrity,matrixRulePlan} from '../server/lc81/matrix-rules.mjs';
const password=()=>randomBytes(24).toString('base64url');
const sha=b=>createHash('sha256').update(b).digest('hex');
async function synthetic(t,{twiR2=false,lc93Plan=false,sameTrainingGroup=false,retiredDocuments=false}={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc81-migrate-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const f=await fixture();t.after(()=>f.w.close());const w=f.w;
 const site=w.edit('org_unit',null,{code:'QA-SITE',name:'Учебное предприятие',kind:'Предприятие',parent_id:null});
 w.edit('org_unit',f.unit,{code:'QA',name:'Учебный участок',kind:'Участок',parent_id:site});
 const unitB=w.edit('org_unit',null,{code:'QA-B',name:'Учебный участок Б',kind:'Участок',parent_id:site});
 const personB=w.edit('person',null,{employee_code:'QA-B',display_name:'Учебный Б'});
 w.edit('person_assignment',null,{person_id:personB,unit_id:sameTrainingGroup?f.unit:unitB,profession_id:null,position_id:null,shift_id:sameTrainingGroup?f.shift:null,shift_code:null,valid_from:'2020-01-01',valid_to:null});
 const adminRole=w.edit('business_role',null,{code:'EXISTING-ADMIN',name:'Администратор'}),managerRole=w.edit('business_role',null,{code:'EXISTING-MANAGER',name:'Управляющий центром TWI'});
 const managerAssignment=w.edit('role_assignment',null,{person_id:f.actor,role_id:managerRole,valid_from:'2020-01-01',valid_to:null});
 const trainerRole=w.edit('business_role',null,{code:'INTERNAL_TRAINER',name:'Внутренний тренер'});
 w.edit('role_assignment',null,{person_id:f.actor,role_id:trainerRole,valid_from:'2020-01-01',valid_to:null});
 if(twiR2)await f.save('mentor_credential',{person_id:f.actor,kind:'certificate',role:'internal_trainer',number:'QA-VT-R2',issuer:'Учебный центр',issued_on:'2020-01-01',valid_until:null,evidence:'Синтетический документ ВТ',registered_by:f.mentor});
 const workerRole=one(w.working,"SELECT id FROM business_role WHERE code='TRAINEE'").id,workerAssignment=one(w.working,'SELECT id FROM role_assignment WHERE person_id=? AND role_id=?',[f.trainee,workerRole]).id;
 const matrixScale=w.edit('rating_scale',null,{name:'Производственная компетенция (1–4)',version_no:'1',levels:'1: Обучен\n2: Выполняет работу самостоятельно\n3: Выполняет работу мастерски\n4: Инструктор-наставник'});
 const badMatrixScale=w.edit('rating_scale',null,{name:'Производственная компетенция (1–4)',version_no:'2',levels:'1: Первый\n2: Второй\n3: Третий\n4: Четвёртый'});
 const category=one(w.working,'SELECT category_id FROM skill WHERE id=?',[f.skill]).category_id;
 const generalSkill=w.edit('skill',null,{category_id:category,operation_id:null,name:'Учебный общий навык'});
 const position=w.edit('position',null,{code:'QA-INSTR-POS',name:'Учебная должность инструктора'});
 const old=one(w.working,'SELECT * FROM person_assignment WHERE person_id=?',[f.mentor]);
 const fields={person_id:old.person_id,unit_id:old.unit_id,profession_id:old.profession_id,position_id:old.position_id,shift_id:old.shift_id,shift_code:old.shift_code,valid_from:old.valid_from,valid_to:'2025-12-31'};
 w.edit('person_assignment',old.id,fields);
 w.edit('person_assignment',null,{...fields,position_id:position,valid_from:'2026-01-01',valid_to:null});
 const bank=(await f.save('twi_knowledge_bank',{profession_id:f.profession,author_id:f.actor,reviewed_on:'2026-01-20',previous_id:null,note:'Учебный банк',blocks:QUESTION_BANK_V03.blocks})).entity_id;
 const assignment=await f.addAssignment();
 const task=async (owner,due_on='2027-01-31')=>(await f.save('action_item',{response_id:null,title:'Учебное мероприятие',owner_id:owner,subject_id:null,due_on,kind:'corrective',priority:'normal'})).entity_id;
 const ownTask=await task(f.trainee,'2026-01-31'),otherTask=await task(personB),instructorTask=twiR2?await task(f.mentor):null;
 const bareOperation=w.edit('operation',null,{unit_id:f.unit,workplace_id:f.workplace,equipment_id:null,code:'QA-NO-SKILL',name:'Учебная операция без навыка',criticality:'normal'});
 const bareSource=await makeSop('Операция без навыка');f.sources.set(bareSource.source.sha256,bareSource);
 const bareDoc=await f.save('document',{command:'create',code:'QA-NO-SKILL-SOP',title:'Учебная операция без навыка',operation_id:bareOperation,source:bareSource.source,projection:bareSource.projection});
 await f.save('document',{command:'passport',revision_id:bareDoc.id,print_format:'portrait',changed_on:'2026-01-20'},bareDoc.entity_id);
 for(const command of ['submit','approve','effect'])await f.save('document',{command,revision_id:bareDoc.id,actor_id:f.actor,note:''},bareDoc.entity_id);
 let daily=null;
 if(lc93Plan){
  daily=w.edit('person',null,{employee_code:'QA-LC93-DAILY',display_name:'QA сотрудник 5/2'});
  w.edit('person_assignment',null,{person_id:daily,unit_id:f.unit,profession_id:f.profession,position_id:null,shift_id:null,shift_code:null,valid_from:'2020-01-01',valid_to:null});
 }
 let retiredDocs=null;
 if(retiredDocuments){
  const valid_until=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  const c=(await f.save('mentor_credential',{person_id:f.mentor,kind:'certificate',role:'instructor',number:'QA-RETIRED-EXPIRING',issuer:'QA',issued_on:'2020-01-01',valid_until,evidence:'QA retired fixture',registered_by:f.actor})).entity_id;
  const a=(await f.save('mentor_appointment',{person_id:f.mentor,credential_id:c,role:'instructor',order_number:'QA-RETIRED-EXPIRING',order_on:'2020-01-01',approved_by:f.actor,valid_from:'2020-01-01',valid_to:valid_until,acknowledged_on:'2020-01-01',evidence:'QA retired fixture'})).entity_id;
  retiredDocs={credential:c,appointment:a};
 }
 const revision=await f.revise();
 await w.acceptOwn(f.readContent);
 const snapshot=await prepareSnapshot(w);
 const source=path.join(root,'legacy-copy'),target=path.join(root,'secure-copy');
 await copyPilotCheckpoint({SQL,snapshot,readSource:f.readContent,target:source});
 const sourceHash=sha(await fs.readFile(path.join(source,PILOT_STATE)));
 return {root,source,target,sourceHash,snapshot,site,unitB,personB,adminRole,managerRole,managerAssignment,workerRole,workerAssignment,assignment,ownTask,otherTask,instructorTask,revision,matrixScale,badMatrixScale,generalSkill,category,bank,bareOperation,bareRevision:bareDoc.id,daily,retiredDocs,f};
}
// Production plan tests must use the same explicit organisation as a new
// LC9 site. Test fixtures never get a special legacy approval exception.
async function setupPlanOrg(store,admin,x,people){
 const org=f=>store.lc9ChangeOrgLinks(admin.id,1,{note:'QA настройка нового предприятия',...f});
 const data=store.lc9OrgLinks(admin.id,1),day=store.adminData(admin.id).clock.day;
 const employment=id=>data.employment.find(e=>e.person_id===id&&e.valid_from<=day&&(!e.valid_to||e.valid_to>=day));
 await org({command:'bind_shift',shift_id:x.f.shift,unit_id:x.f.unit,local_code:'QA-A',valid_from:'2020-01-01',valid_to:null});
 for(const id of people){
  const e=employment(id);assert(e&&e.shift_id===x.f.shift&&e.unit_id===x.f.unit);
  await org({command:'confirm_regime',employment_id:e.id,mode:'shift'});
  await org({command:'assign_reporting',subject_employment_id:e.id,manager_employment_id:employment(x.f.actor).id,kind:'direct',valid_from:day,valid_to:null});
 }
}
test('migration keeps all existing v17 records and referenced sources, reuses role IDs and copies authenticated state',async t=>{
 const x=await synthetic(t,{retiredDocuments:true}),pass=password();
 const mapping={source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass,siteTimeZone:'UTC'};
 await assert.rejects(migratePilotCopy({...mapping,target:x.source}));
 await assert.rejects(migratePilotCopy({...mapping,target:path.join(x.source,'nested')}));
 await assert.rejects(migratePilotCopy({...mapping,target:path.join(x.root,'bad-role'),adminRoleId:null}));
 const result=await migratePilotCopy(mapping);
 assert.equal(result.source_sha256,x.snapshot.manifest.snapshot_sha256);
 assert.equal(sha(await fs.readFile(path.join(x.source,PILOT_STATE))),x.sourceHash);
 const legacy=await readSnapshot(SQL,x.snapshot.manifest,x.snapshot.bytes);
 const checkpoint=await fs.readFile(path.join(x.target,'secure.lc81'));
 const secured=openDb(SQL,new Uint8Array(checkpoint.subarray('LC81QA1\n'.length+65)),{upgrade:false});
 try{
  for(const {name} of rows(legacy,"SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")){
   assert.match(name,/^[a-z0-9_]+$/);
   const canonical=db=>rows(db,'SELECT * FROM '+name).map(v=>JSON.stringify(v)).sort();
   assert.deepEqual(canonical(secured),canonical(legacy),'domain table '+name);
  }
  assert.equal(meta(secured,'database_id'),meta(legacy,'database_id'));
  assert.equal(one(secured,"SELECT count(*) n FROM lc81_account").n,1);
  assert.equal(one(secured,"SELECT count(*) n FROM lc81_grant").n,0);
 }finally{legacy.close();secured.close()}
 for(const [hash,src] of x.f.sources){assert.equal(await fs.readFile(path.join(x.target,'documents',hash+'.json'),'utf8'),src.text)}
 let store=await openSecureQA({dataDir:x.target});
 let manager,worker,workerPass=password(),savedDraft,savedRequest,fromFrv,newTraining,finalMatrix;
 try{
  const admin=store.authenticate('admin',pass);assert(admin?.admin);
  const d=store.adminData(admin.id);assert.deepEqual(d.protectedRoles,[x.adminRole,x.managerRole]);assert.equal(d.site,x.site);
  assert.equal(d.roles.filter(r=>r.name==='Управляющий центром TWI').length,1);
  // Exercise every projection against the actual migrated schema, without
  // assuming that every register already contains records.
  for(const action of READ_ACTIONS)assert(Array.isArray(store.listResources(admin.id,action)),action);
  const revisions=store.listResources(admin.id,'sop.read_history');assert(revisions.length>=2);
  assert.equal(store.listResources(admin.id,'sop.read_effective').length,2);
  assert.equal(store.listResources(admin.id,'sop.read_steps').find(r=>r.revision_id===x.revision.revision).steps[0].action_text,'Новая учебная редакция');
  for(const [kind,id] of [['credential',x.f.certificate],['appointment',x.f.appointment]]){
   assert.throws(()=>store.listResources(admin.id,kind+'.read'),/Раздел недоступен/);
   assert.equal(store.readResource(admin.id,kind+'.read',id),null);
  }
  manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  assert.equal(store.listResources(manager.id,'person.read_basic').length,5);
  assert.equal(store.listResources(manager.id,'sop.read_history').length,revisions.length);
  assert.throws(()=>store.adminData(manager.id),/администратора/);
  const ms=store.session(manager.id,1);assert(ms);
  assert(ms.permissions.includes('person.create'));
  const mentorCmd=(kind,fields,id=null,rev=0)=>({kind,command:id?'revoke':'register',id,expected_revision:rev,fields});
  const mentorDay=new Date().toISOString().slice(0,10);
  const retiredDocumentsRights=['credential.read','credential.register','credential.revoke','appointment.read','appointment.register','appointment.revoke'];
  for(const right of retiredDocumentsRights){assert(!PERMISSIONS.includes(right),right);assert(!ms.permissions.includes(right),right);}
  for(const [kind,id] of [['credential',x.f.certificate],['appointment',x.f.appointment]]){
   assert.throws(()=>store.mentorOptions(manager.id,1,kind),/выведен из эксплуатации/);
   assert.throws(()=>store.listResources(manager.id,kind+'.read'),/Раздел недоступен/);
   assert.equal(store.readResource(manager.id,kind+'.read',id),null);
   await assert.rejects(store.changeMentor(manager.id,1,mentorCmd(kind,{})),/выведен из эксплуатации/);
   await assert.rejects(store.changeMentor(manager.id,1,mentorCmd(kind,{reason:'QA'},id,1)),/выведен из эксплуатации/);
  }
  assert(!store.personCard(manager.id,1,x.f.mentor).sections.some(s=>retiredDocumentsRights.includes(s.action)));
  console.log('LC95_CLEAN2C_RETIRED_DOCUMENT_READ_WRITE_SCOPE_OK');
  // CLEAN-2B: removed protected grouped orders and supplements, not hidden menus.
  const retiredRights=['order.read','order.detail','order.register','supplement.read','supplement.detail','supplement.create','supplement.revise','supplement.decide'];
  for(const name of ['orderOptions','registerOrder','orderDetail','supplementOptions','createSupplement','supplementDetail','changeSupplement'])assert.equal(typeof store[name],'undefined',name);
  for(const right of retiredRights){assert(!PERMISSIONS.includes(right),right);assert(!ms.permissions.includes(right),right);}
  for(const action of ['order.read','supplement.read']){
   assert.throws(()=>store.listResources(manager.id,action),/Раздел недоступен/);
   assert.equal(store.readResource(manager.id,action,x.f.mentor),null);
  }
  assert(!store.personCard(manager.id,1,x.f.mentor).sections.some(s=>retiredRights.includes(s.action)));
  const cleanForms=store.formsCatalog(manager.id,1);
  assert(!cleanForms.forms.some(f=>[1,2,3,4,12,13,15,16,17].includes(f.id)));
  assert(!cleanForms.batch_types.some(f=>['order','supplement'].includes(f.kind)));
  for(const appendix of [15,16])await assert.rejects(store.exportForm(manager.id,1,{kind:'blank',id:null,appendix}),/доступный бланк/);
  for(const kind of ['order','supplement']){
   await assert.rejects(store.exportForm(manager.id,1,{kind,appendix:null,id:x.f.mentor}),/Выберите запись/);
   await assert.rejects(store.exportForm(manager.id,1,{kind:'batch',items:[{kind,id:x.f.mentor}]}),/Выберите от 1 до 20 документов/);
  }
  console.log('LC95_CLEAN2B_NO_ORDER_SUPPLEMENT_COMMANDS_RIGHTS_FORMS_OK');
  await assert.rejects(store.changeMentor(manager.id,1,mentorCmd('authorization',{appointment_id:x.f.appointment,operation_id:x.f.operation,valid_from:mentorDay,valid_to:null})),/регистрация по приказу исключена/);
  const externalAuthorityFields={person_id:x.f.mentor,operation_id:x.f.operation,valid_from:mentorDay,valid_to:null,external_basis:'QA внешнее подтверждение права обучать'};
  await assert.rejects(store.changeMentor(manager.id,1,mentorCmd('authorization',externalAuthorityFields)),/пересекающееся/);
  assert(!Object.hasOwn(store.mentorOptions(manager.id,1,'authorization'),'appointments'));

  const command=(type,operation,id,expected_revision,fields)=>({type,operation,id,expected_revision,fields});
  const person=await store.changeDirectory(manager.id,1,command('person','create',null,0,{employee_code:'LC81-NEW',display_name:'Новый учебный сотрудник',unit_id:x.unitB}));
  assert.equal(store.readResource(manager.id,'person.read_directory',person.id).unit,'Учебный участок Б');
  assert.equal(store.readResource(manager.id,'person.read_directory',person.id).can_update,true);
  const update=await store.changeDirectory(manager.id,1,command('person','update',person.id,person.rev,{employee_code:'LC81-NEW',display_name:'Изменённый учебный сотрудник'}));
  assert.equal(update.rev,person.rev+1);
  await assert.rejects(store.changeDirectory(manager.id,1,command('person','update',person.id,person.rev,{employee_code:'LC81-NEW',display_name:'Устаревшая версия'})),/изменилась/);
  assert.equal(store.readResource(manager.id,'person.read_directory',person.id).display_name,'Изменённый учебный сотрудник');
  const equipment=await store.changeDirectory(manager.id,1,command('equipment','create',null,0,{unit_id:x.unitB,code:'LC81-EQ',name:'Учебное оборудование'}));
  const workplace=await store.changeDirectory(manager.id,1,command('workplace','create',null,0,{unit_id:x.unitB,code:'LC81-WP',name:'Учебное рабочее место'}));
  const operation=await store.changeDirectory(manager.id,1,command('operation','create',null,0,{unit_id:x.unitB,code:'LC81-OP',name:'Учебная операция',equipment_id:equipment.id,workplace_id:workplace.id,criticality:'normal'}));
  const mentorAuthorization=await store.changeMentor(manager.id,1,mentorCmd('authorization',{...externalAuthorityFields,operation_id:operation.id}));
  const externalRow=store.listResources(manager.id,'authorization.read').find(r=>r.id===mentorAuthorization.id);
  // mentorView derives external only after validating that both native
  // document IDs are null and that the create event contains the matching
  // external basis. The protected projection must not expose document IDs.
  assert.equal(externalRow.basis_kind,'external');
  assert(!Object.hasOwn(externalRow,'credential_id'));assert(!Object.hasOwn(externalRow,'appointment_id'));
  assert.equal(store.listResources(manager.id,'authorization.read').find(r=>r.id===mentorAuthorization.id).valid_now,true);
  assert(store.personCard(manager.id,1,x.f.mentor).sections.find(s=>s.action==='authorization.read').items.some(r=>r.id===mentorAuthorization.id));
  // Retired document mutations cannot affect a separately confirmed authority.
  for(const [kind,id] of [['appointment',x.retiredDocs.appointment],['credential',x.retiredDocs.credential]]){
   await assert.rejects(store.changeMentor(manager.id,1,mentorCmd(kind,{reason:'QA'},id,1)),/выведен из эксплуатации/);
   assert.equal(store.listResources(manager.id,'authorization.read').find(r=>r.id===mentorAuthorization.id).valid_now,true);
  }
  await store.changeMentor(manager.id,1,mentorCmd('authorization',{reason:'Синтетический отзыв'},mentorAuthorization.id,mentorAuthorization.rev));
  assert.equal(store.listResources(manager.id,'authorization.read').find(r=>r.id===mentorAuthorization.id).valid_now,false);
  console.log('LC95_CLEAN2C_EXTERNAL_AUTHORITY_INDEPENDENT_OF_RETIRED_DOCUMENTS_OK');
  assert(store.listResources(manager.id,'authorization.read').find(r=>r.id===x.f.auth).valid_now);
  await assert.rejects(store.changeDirectory(manager.id,1,command('equipment','archive',equipment.id,equipment.rev,null)),/проверку/);
  await assert.rejects(store.changeDirectory(manager.id,1,command('operation','update',operation.id,operation.rev,{unit_id:x.f.unit,code:'LC81-OP',name:'Перенос',equipment_id:null,workplace_id:null,criticality:'normal'})),/Перенос/);
  await assert.rejects(store.changeDirectory(manager.id,1,command('business_role','create',null,0,{code:'ADMIN',name:'Подмена'})),/недоступ/);
  await assert.rejects(store.changeDirectory(manager.id,1,{...command('person','update',person.id,update.rev,{employee_code:'LC81-NEW',display_name:'Подмена'}),actor_id:admin.id}),/Неизвестный/);
  const sopCard=store.libraryCard(manager.id,1,x.revision.revision);assert.equal(sopCard.revision.revision_id,x.revision.revision);assert(sopCard.versions.some(r=>r.revision_id===x.f.doc.id));assert(sopCard.can_steps&&sopCard.can_twi&&sopCard.can_linked_frv);
  const photo=await store.sopPhoto(manager.id,1,x.revision.revision,1);
  assert.equal(photo.type,'image/png');assert.equal(photo.bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  await assert.rejects(store.sopPhoto(manager.id,1,x.f.doc.id,1),/недоступно/,'superseded revision must not disclose its photo');
  await assert.rejects(store.sopPhoto(manager.id,1,x.revision.revision,2),/недоступно/);

  // Real LC3 commands and verified source bytes, not a parallel document model.
  const ctx=(kind,command,operation_id,id=null,revision_id=null,origin_id=null,origin_revision=null)=>({kind,command,id,revision_id,operation_id,origin_id,origin_revision});
  const req=(context,expected_revision,title,code,observed_at,text)=>({request_id:uuid(),context,expected_revision,title,code,observed_at,text});
  const op=x.f.operation,editContext=ctx('sop','revise',op,x.f.doc.entity_id,x.revision.revision);
  const original=await store.openLibrary(manager.id,1,editContext);
  assert.equal(original.text,x.revision.source.text);
  assert.equal((await store.libraryDetail(manager.id,1,'sop.read_twi',x.revision.revision)).exists,true);
  assert.equal((await store.libraryDetail(manager.id,1,'sop.read_linked_frv',x.revision.revision)).source,'linked_sop_not_measured');
  const draftSource=await makeSop('Учебная новая редакция LC81');
  const revised=await store.saveLibrary(manager.id,1,req(editContext,original.expected_revision,'Новая редакция',null,null,draftSource.text));
  assert.equal(store.readResource(manager.id,'sop.read_history',revised.revision_id).state,'draft');
  assert.equal(store.readResource(manager.id,'sop.read_effective',x.revision.revision).state,'effective');
  await assert.rejects(store.openLibrary(manager.id,1,editContext),/текущую редакцию/);
  const passport=await store.passportLibrary(manager.id,1,{id:revised.id,revision_id:revised.revision_id,expected_revision:revised.rev,print_format:'portrait',changed_on:'2026-01-20'});
  assert.equal(store.readResource(manager.id,'sop.read_history',revised.revision_id).print_format,'portrait');
  const saveContext=ctx('sop','save',op,revised.id,revised.revision_id);
  const editSource=await makeSop('Учебный изменённый шаг LC81');
  const edited=await store.saveLibrary(manager.id,1,req(saveContext,passport.rev,'Новая редакция',null,null,editSource.text));
  assert.equal(edited.revision_id,revised.revision_id);
  assert.equal(store.readResource(manager.id,'sop.read_history',edited.revision_id).print_format,null,'source edit resets passport');
  await assert.rejects(store.saveLibrary(manager.id,1,req(saveContext,passport.rev,'Устаревшее',null,null,editSource.text)),/изменился/);
  const createContext=ctx('sop','create',op);
  savedRequest=req(createContext,0,'Учебный новый СОП','LC81-NEW-SOP',null,draftSource.text);
  savedDraft=await store.saveLibrary(manager.id,1,savedRequest);
  const retry=await store.saveLibrary(manager.id,1,savedRequest);assert.equal(retry.id,savedDraft.id);assert.equal(retry.revision_id,savedDraft.revision_id);assert.equal(retry.duplicate,true);
  await assert.rejects(store.saveLibrary(manager.id,1,{...savedRequest,title:'Подмена'}),/ID уже использован/);
  await assert.rejects(store.saveLibrary(manager.id,1,{...req(createContext,0,'Плохой исходник','LC81-BAD',null,'{}')}),/не прошёл проверку/);
  await assert.rejects(store.openLibrary(manager.id,1,{...createContext,command:'approve'}),/Неверный контекст/);
  await assert.rejects(store.saveLibrary(manager.id,1,{...savedRequest,actor_id:admin.id}),/Неверные поля/);
  const frvRaw=JSON.stringify({schemaVersion:'FRV-1.3',study:{studyId:'QA-LC81-FRV',operationId:'Учебная операция',status:'Draft'},cycles:[{id:'c1',cycleNo:1,phase:'baseline',observations:[{id:'o1',actionRaw:'Учебный замер',valueType:'VA',durationSec:12,standardCandidate:true}]}],standard:{outdated:false,steps:[{action:'Учебный замер',plannedTimeSec:10,sourceObservationIds:['o1'],keyMoment:'КМ',reason:'Причина',valueType:'VA'}]}});
  const frvRequest=req(ctx('frv','create',op),0,'Учебное ФРВ',null,'2026-01-20',frvRaw);
  const frv=await store.saveLibrary(manager.id,1,frvRequest);
  assert.equal((await store.saveLibrary(manager.id,1,frvRequest)).id,frv.id);
  const frvContext=ctx('frv','save',op,frv.id);
  assert.equal((await store.openLibrary(manager.id,1,frvContext)).text,frvRaw);
  const finalized=await store.finalizeLibrary(manager.id,1,{id:frv.id,expected_revision:frv.rev,note:'Учебное завершение'});
  assert.equal(finalized.state,'final');
  assert.equal((await store.libraryDetail(manager.id,1,'frv.read_summary',frv.id)).baselineCount,1);
  await assert.rejects(store.openLibrary(manager.id,1,frvContext),/только черновик/);
  const originCtx=ctx('sop','create',op,null,null,frv.id,finalized.rev),origin=await store.openLibrary(manager.id,1,originCtx);
  assert.equal(JSON.parse(origin.text).constructor.steps[0].frvSource.observedTimeSec,12);
  fromFrv=await store.saveLibrary(manager.id,1,req(originCtx,0,'Проект из замеров','LC81-FRV-SOP',null,origin.text));
  assert.equal(store.readResource(manager.id,'sop.read_history',fromFrv.revision_id).state,'draft');
  assert.equal(store.libraryCard(manager.id,1,fromFrv.revision_id).origin.study_id,frv.id);
  const originalSnapshot=await store.libraryOrigin(manager.id,1,fromFrv.revision_id);
  assert.equal(originalSnapshot.current,true);assert.equal(originalSnapshot.summary.cycles[0].seconds,12);
  const draftStudy=await store.saveLibrary(manager.id,1,req(ctx('frv','create',op),0,'Учебный изменяемый ФРВ',null,'2026-01-20',frvRaw));
  const draftOriginCtx=ctx('sop','create',op,null,null,draftStudy.id,draftStudy.rev),draftOrigin=await store.openLibrary(manager.id,1,draftOriginCtx);
  const fromDraft=await store.saveLibrary(manager.id,1,req(draftOriginCtx,0,'Проект из прежних замеров','LC81-FRV-ORIGINAL',null,draftOrigin.text));
  const changedRaw=JSON.parse(frvRaw);changedRaw.cycles[0].observations[0].durationSec=24;
  await store.saveLibrary(manager.id,1,req(ctx('frv','save',op,draftStudy.id),draftStudy.rev,'Учебный изменяемый ФРВ',null,'2026-01-20',JSON.stringify(changedRaw)));
  const oldSnapshot=await store.libraryOrigin(manager.id,1,fromDraft.revision_id);
  assert.equal(oldSnapshot.current,false);assert.equal(oldSnapshot.summary.cycles[0].seconds,12);
  assert.equal((await store.libraryDetail(manager.id,1,'frv.read_summary',draftStudy.id)).cycles[0].seconds,24);
  // Shared enterprise authoring is independent of scoped management rights.
  const editorRole=(await store.createReference(admin.id,'business_role',{code:'LC81-OTHER-EDITOR',name:'Редактор другого участка'})).id;
  const editorAssignment=(await store.createReference(admin.id,'role_assignment',{person_id:x.personB,role_id:editorRole,valid_from:'2020-01-01',valid_to:null})).id;
  const otherEditor=await store.createAccount(admin.id,{person_id:x.personB,login:'other-editor',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:editorRole,revision:0,permissions:['operation.read','sop.read_history','sop.create','sop.edit_draft','sop.revise','frv.read','sop.from_frv','person.read_basic','org.read','center.read','analytics.read','metrics.read','training.read','training.detail','person.read_directory','employment.read','employment.detail','employment.transfer','forms.export','assistant.read','assistant.cloud']});
  await store.grant(admin.id,{account_id:otherEditor.id,assignment_id:editorAssignment,scope:{kind:'unit_tree',unit_id:x.unitB},valid_to:null});
  await assert.rejects(store.changeMentor(otherEditor.id,1,mentorCmd('credential',{})),/выведен из эксплуатации/);
  assert.throws(()=>store.mentorOptions(otherEditor.id,1,'credential'),/выведен из эксплуатации/);
  assert.equal((await store.openLibrary(otherEditor.id,1,createContext)).expected_revision,0);
  await assert.rejects(store.openLibrary(otherEditor.id,1,saveContext),/Редакция недоступна|Нет права/);
  const sharedDraft=await store.saveLibrary(otherEditor.id,1,req(createContext,0,'Собственный проект','LC81-SHARED-OWN',null,draftSource.text));
  assert(store.readResource(otherEditor.id,'sop.read_history',sharedDraft.revision_id).can_edit);
  assert.equal(store.readResource(otherEditor.id,'sop.read_history',savedDraft.revision_id),null);
  assert.equal(store.readResource(otherEditor.id,'operation.read',op),null,'library options must not widen directory rights');
  worker=await store.createAccount(admin.id,{person_id:x.f.trainee,login:'worker@example.invalid',password:workerPass,generate:false});
  const rights=['person.read_basic','task.read','task.implement_own','training.read','training.detail','training.read_sop','person.read_card','development.read','development.detail','task.detail','task.start','assessment.read','assessment.detail','plan.read','calendar.read','calendar.detail'];
  await store.setPolicy(admin.id,{role_id:x.workerRole,revision:0,permissions:rights});
  await store.grant(admin.id,{account_id:worker.id,assignment_id:x.workerAssignment,scope:{kind:'self'},valid_to:null});
  const user=store.authenticate('worker@example.invalid',workerPass);assert.equal(user.id,worker.id);
  assert.equal(store.listResources(worker.id,'person.read_basic').length,1);
  assert.equal(store.listResources(worker.id,'training.read')[0].id,x.assignment);
  const tasks=store.listResources(worker.id,'task.read');
  assert.deepEqual(tasks.map(r=>r.id),[x.ownTask]);assert.equal(tasks[0].can_implement,true);
  assert.equal(store.readResource(worker.id,'task.read',x.otherTask),null);
  const planDay=store.adminData(admin.id).clock.day,planTo=new Date(Date.parse(planDay+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
  assert(planDay>'2026-01-31');
  const planScope={from:planDay,to:planTo,person_id:x.f.trainee};
  const overdue=store.calendarWorkspace(manager.id,1,{mode:'plan',...planScope}).items.find(q=>q.route?.id===x.ownTask);
  assert(overdue?.overdue&&overdue.pending&&overdue.date==='2026-01-31');
  assert(store.calendarWorkspace(worker.id,1,{mode:'plan',from:planDay,to:planTo}).items.some(q=>q.route?.id===x.ownTask&&q.overdue));
  assert(!store.calendarWorkspace(manager.id,1,{mode:'calendar',...planScope}).items.some(q=>q.route?.id===x.ownTask));
  assert.throws(()=>store.calendarWorkspace(worker.id,1,{mode:'plan',...planScope,person_id:x.personB}),/недоступ/);
  await assert.rejects(store.libraryOrigin(worker.id,1,fromDraft.revision_id),/недоступны/);
  await assert.rejects(store.libraryOrigin(otherEditor.id,1,fromFrv.revision_id),/недоступны/);
  assert.equal((await store.sopPhoto(worker.id,user.credential_revision,x.revision.revision,1)).type,'image/png');
  assert(store.listResources(worker.id,'sop.read_effective').some(r=>r.revision_id===x.revision.revision));
  assert.equal(store.readResource(worker.id,'sop.read_history',sharedDraft.revision_id),null);
  assert.equal(store.readResource(worker.id,'sop.read_history',savedDraft.revision_id),null);
  assert.equal((await store.libraryDetail(worker.id,1,'frv.read_summary',frv.id)).baselineCount,1);
  assert.equal((await store.libraryDetail(worker.id,1,'sop.read_public',x.revision.revision)).meta.operation!==undefined,true);
  const visibleSop=store.readResource(worker.id,'sop.read_effective',x.bareRevision);
  const proposal=await store.openLibrary(worker.id,1,ctx('sop','revise',x.bareOperation,visibleSop.document_id,x.bareRevision));
  const publicCopy=JSON.parse(proposal.text);assert.equal(publicCopy.constructor.meta.approverName,'');assert.equal(publicCopy.constructor.twi.enabled,false);assert(!publicCopy.constructor.leanCenterPeople);
  await assert.rejects(store.openLibrary(worker.id,1,ctx('sop','save',op,sharedDraft.id,sharedDraft.revision_id)),/Редакция недоступна|Нет права/);
  await assert.rejects(store.sopPhoto(worker.id,1,x.f.doc.id,1),/недоступно/);
  await assert.rejects(store.changeDirectory(worker.id,user.credential_revision,{type:'person',operation:'update',id:x.personB,expected_revision:1,fields:{employee_code:'QA-B',display_name:'Чужая запись'}}),/недоступен/);

  await assert.rejects(store.implementOwnTask(worker.id,user.credential_revision,{id:x.otherTask,expected_revision:1,result:'Чужое'}),/своё/);
  await assert.rejects(store.implementOwnTask(admin.id,admin.credential_revision,{id:x.ownTask,expected_revision:tasks[0].rev,result:'От администратора'}),/своё/);
  const done=await store.implementOwnTask(worker.id,user.credential_revision,{id:x.ownTask,expected_revision:tasks[0].rev,result:'Учебное выполнено'});
  assert.equal(done.state,'implemented');assert.equal(store.readResource(worker.id,'task.read',x.ownTask).can_implement,false);
  await assert.rejects(store.implementOwnTask(worker.id,user.credential_revision,{id:x.ownTask,expected_revision:tasks[0].rev,result:'Повтор'}),/изменилась|проверки/);
  const log=store.adminData(admin.id).audit.find(r=>r.action==='task.implement_own');assert.equal(log.actor_account_id,worker.id);
  // New secure training follows the real JI-2 progression, with actual
  // session identities. Training facts and matrix scores use one domain.
  const today=new Date().toISOString().slice(0,10),due=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
  const aData=store.adminData(admin.id),instructorRole=aData.roles.find(r=>r.code==='INSTRUCTOR').id;
  const instructorAssignment=aData.assignments.find(r=>r.person_id===x.f.mentor&&r.role_id===instructorRole).id;
  const instructor=await store.createAccount(admin.id,{person_id:x.f.mentor,login:'secure-instructor',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:instructorRole,revision:0,permissions:['training.read','training.detail','training.stage','training.read_sop','self.read','self.detail','self.create','audit.read','audit.detail','person.read_basic','calendar.read','calendar.detail','calendar.complete','plan.read','authorization.read']});
  await store.grant(admin.id,{account_id:instructor.id,assignment_id:instructorAssignment,scope:{kind:'assigned'},valid_to:null});
  await store.grant(admin.id,{account_id:instructor.id,assignment_id:instructorAssignment,scope:{kind:'self'},valid_to:null});
  const reminder=(actor,kind,id)=>store.notificationFeed(actor.id,1,{filter:'actions',limit:50}).items.find(n=>n.kind===kind&&n.route.id===id);
  await store.setNotificationPolicy(admin.id,1,{expected_revision:0,approval:null,familiarization:null,training:null,sop_review:null,audit:90,task:null,credential:90,admission:90});
  const expiringAuth=await store.changeMentor(manager.id,1,mentorCmd('authorization',{person_id:x.f.mentor,operation_id:operation.id,valid_from:today,valid_to:due,external_basis:'QA внешнее основание срочного полномочия'}));
  await store.runNotificationBackground();
  for(const [kind,id] of [['credential_due',x.retiredDocs.credential],['appointment_due',x.retiredDocs.appointment]]){
   assert.equal(reminder(instructor,kind,id),undefined,kind);assert.equal(reminder(worker,kind,id),undefined,kind);
  }
  assert(reminder(instructor,'authorization_due',expiringAuth.id)?.pending);
  assert.equal(reminder(worker,'authorization_due',expiringAuth.id),undefined);
  const externalNotice=reminder(instructor,'authorization_due',expiringAuth.id);
  assert.equal(externalNotice.due_on,due);assert.deepEqual(externalNotice.route,{type:'authorization',id:expiringAuth.id});
  assert(reminder(instructor,'authorization_due',expiringAuth.id)?.pending,'external authority reminder does not require legacy documents');
  assert.equal(reminder(worker,'authorization_due',expiringAuth.id),undefined);
  await store.changeMentor(manager.id,1,mentorCmd('authorization',{reason:'Учебный отзыв'},expiringAuth.id,expiringAuth.rev));
  assert.equal(reminder(instructor,'authorization_due',expiringAuth.id),undefined);
  console.log('LC95_CLEAN2C_EXTERNAL_AUTHORITY_REMINDER_NO_RETIRED_DOCUMENTS_OK');
  const headRole=(await store.createReference(admin.id,'business_role',{code:'QA-HEAD-LC81',name:'Руководитель обучения QA'})).id;
  const headAssignment=(await store.createReference(admin.id,'role_assignment',{person_id:x.f.other,role_id:headRole,valid_from:'2020-01-01',valid_to:null})).id;
  const head=await store.createAccount(admin.id,{person_id:x.f.other,login:'secure-head',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:headRole,revision:0,permissions:['training.read','training.detail','training.approve_head']});
  const headGrant=await store.grant(admin.id,{account_id:head.id,assignment_id:headAssignment,scope:{kind:'unit_tree',unit_id:x.f.unit},valid_to:null});
  const create={operation_id:x.f.operation,trainee_id:x.f.trainee,authorization_id:x.f.auth,revision_id:x.revision.revision,skill_id:x.f.skill,scale_id:x.matrixScale,target_level:2,assigned_on:today,due_on:due,reason:'Учебная программа LC81',variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true};
  const options=store.trainingOptions(manager.id,1,x.f.operation);assert(options.people.some(x=>x.id===create.trainee_id));assert(options.mentors.some(x=>x.id===create.authorization_id));
  await assert.rejects(store.createTraining(otherEditor.id,1,create),/недоступны|полномочий/);
  await assert.rejects(store.createTraining(manager.id,1,{...create,assigned_by:x.f.mentor}),/Заполните/);
  const retiredProgramRights=["program.read","program.detail","program.create","program.retire","training.enrollment.read","training.enrollment.detail","training.enrollment.create","training.enrollment.result","training.enrollment.finish","training.enrollment.cancel","preparation.read","preparation.detail","preparation.create","preparation.shift","preparation.safety","preparation.internship","preparation.questions","preparation.commission"];
  for(const right of retiredProgramRights){assert(!PERMISSIONS.includes(right),right);assert(!ms.permissions.includes(right),right)}
  for(const method of ["programOptions","programDetail","saveProgram","retireProgram","enrollmentOptions","enrollmentDetail","createEnrollment","changeEnrollment","preparationOptions","preparationFactOptions","recordPreparationFact","preparationDetail","createPreparation"])assert.equal(typeof store[method],'undefined',method);
  for(const right of ['program.read','training.enrollment.read','preparation.read']){
   assert.throws(()=>store.listResources(manager.id,right),/Раздел недоступен/);
   assert.equal(store.readResource(manager.id,right,x.f.trainee),null);
  }
  await assert.rejects(store.createTraining(manager.id,1,{...create,enrollment_id:uuid(),program_task_id:'retired',enrollment_rev:1}),/Заполните/);
  newTraining=await store.createTraining(manager.id,1,{...create,scenario:'onboarding'});
  assert.equal(store.trainingDetail(manager.id,1,newTraining.id).scenario,'onboarding');
  console.log('LC95_CLEAN2D_RETIRED_PROGRAM_CONTRACT_AND_NATIVE_ONBOARDING_OK');
  const cmd=(actor,command,fields,rev=store.trainingDetail(manager.id,1,newTraining.id).rev)=>store.changeTraining(actor,1,{id:newTraining.id,expected_revision:rev,command,fields});
  const own=store.trainingDetail(worker.id,1,newTraining.id);assert.equal(own.approved,false);assert.equal(own.cap.admit,false);
  assert.equal(store.trainingSop(worker.id,1,newTraining.id).steps.length,1);
  assert.throws(()=>store.trainingDetail(otherEditor.id,1,newTraining.id),/недоступно/);
  const domainFeed=(actor,kind,id)=>store.notificationFeed(actor.id,1,{limit:50}).items.filter(n=>n.kind===kind&&n.route.id===id);
  assert.equal(domainFeed(worker,'task_assigned',x.ownTask).length,0,'legacy history must not be replayed');
  assert.equal(domainFeed(worker,'training_assigned',newTraining.id).length,0,'draft training is not a confirmed instruction');
  await assert.rejects(cmd(manager.id,'approve_responsible',{note:'Нельзя без оргсвязей'}),/организационной связи/);
  await setupPlanOrg(store,admin,x,[x.f.trainee]);
  const first=await cmd(manager.id,'approve_responsible',{note:'Подтверждение ответственного'});
  assert(first.approval_pending);
  await assert.rejects(cmd(manager.id,'approve_head',{note:'Не второй сотрудник'}),/разными/);
  await assert.rejects(cmd(worker.id,'approve_head',{note:'Самосогласование'}),/собственное/);
  // Revoked approval rights must not be accepted as a second vote.
  await store.revoke(admin.id,headGrant.id);
  await assert.rejects(cmd(head.id,'approve_head',{note:'Отозванный доступ'}),/недоступно|полномочий/);
  await store.grant(admin.id,{account_id:head.id,assignment_id:headAssignment,scope:{kind:'unit_tree',unit_id:x.f.unit},valid_to:null});
  const second=await cmd(head.id,'approve_head',{note:'Подтверждение руководителя'});
  assert.equal(second.approval_pending,false);assert(store.trainingDetail(manager.id,1,newTraining.id).approved);
  const trainingNotice=domainFeed(worker,'training_assigned',newTraining.id)[0];assert(trainingNotice?.pending);assert.equal(trainingNotice.category,'training');
  assert.equal(domainFeed(manager,'training_assigned',newTraining.id).length,0);
  await store.readNotification(worker.id,1,{id:trainingNotice.id});
  assert.equal(domainFeed(worker,'training_assigned',newTraining.id)[0].pending,true);
  const firstStage=store.trainingDetail(manager.id,1,newTraining.id).stages[0].code;
  const fact=stage_code=>({stage_code,held_at:today+'T08:00',duration_minutes:10,result:'completed',notes:'Учебный факт',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:stage_code==='support'?'assigned':stage_code.startsWith('follow')?'conforms':stage_code.startsWith('try')?'independent':'ready',step_position:null,next_action:'',summary:null}});
  await assert.rejects(cmd(manager.id,'stage',fact(firstStage)),/назначенный инструктор/);
  await assert.rejects(cmd(instructor.id,'stage',fact('try1')),/предыдущий этап/);
  for(const stage of store.trainingDetail(manager.id,1,newTraining.id).stages)await cmd(instructor.id,'stage',fact(stage.code));
  const doneTraining=store.trainingDetail(manager.id,1,newTraining.id);assert(doneTraining.complete);assert.equal(doneTraining.state,'completed');
  assert.equal(domainFeed(worker,'training_assigned',newTraining.id)[0].pending,false);
  for(const kind of ['safety','theory'])await cmd(manager.id,'verify',{kind,evaluated_on:today,result:'pass',evidence:'Учебная проверка',feedback:'Результат подтверждён'});
  const method=store.trainingDetail(manager.id,1,newTraining.id).methods[0];
  await cmd(manager.id,'practical',{assessed_on:today,method_id:method.id,responses:method.criteria.map(q=>({criterion_id:q.id,value:1,note:''})),conclusion:'basic',feedback:'Практика подтверждена'});
  const practical=store.trainingDetail(manager.id,1,newTraining.id).practical;
  assert.equal(domainFeed(worker,'practical_result',practical.id)[0].category,'audit');
  assert.equal(domainFeed(instructor,'practical_result',practical.id).length,0);
  await cmd(manager.id,'qualify',{assessed_on:today,practical_id:practical.id,observation_state:'rated',level:2,valid_until:null,evidence:'Учебное решение',feedback:'Уровень подтверждён'});
  await cmd(manager.id,'admit',{decided_on:today,valid_until:due,decision:'granted',evidence:'Учебное основание допуска',feedback:'Допуск зарегистрирован'});
  await store.runNotificationBackground();assert(reminder(worker,'admission_due',newTraining.id)?.pending);assert.equal(reminder(instructor,'admission_due',newTraining.id),undefined);
  assert(!store.personCard(manager.id,1,x.f.trainee).sections.some(s=>retiredProgramRights.includes(s.action)));
  assert(store.personCard(manager.id,1,x.f.trainee).sections.some(s=>s.action==='training.read'&&s.items.some(r=>r.id===newTraining.id)));
  const qualified=store.trainingDetail(manager.id,1,newTraining.id);assert.equal(qualified.qualification.level,2);assert.equal(qualified.admission,'Допуск зарегистрирован');
  // Matrix constructor uses the actual assessment; the second employee is
  // deliberately unassessed, so their cell must be null, never zero.
  const matrixRequest={code:'QA-LC81-MATRIX',title:'Учебная матрица',unit_id:x.f.unit,scale_id:x.matrixScale,base_on:today,target_on:due,person_ids:[x.f.trainee,x.f.other],columns:[{skill_id:x.f.skill,document_id:x.f.doc.entity_id}],previous_id:null,previous_rev:0};
  const filtered=store.matrixInfo(manager.id,1,x.f.unit,today,{shift_id:x.f.shift,profession_id:x.f.profession,category_id:x.category,workplace_id:null});
  assert(filtered.columns.some(c=>c.skill_id===x.generalSkill&&c.document_id===null));
  assert(filtered.roster.some(p=>p.person_id===x.f.trainee));
  assert(filtered.scales.some(s=>s.id===x.matrixScale));assert(!filtered.scales.some(s=>s.id===x.badMatrixScale));
  assert(!store.profileOptions(manager.id,1).scales.some(s=>s.id===x.badMatrixScale));
  await assert.rejects(store.saveMatrix(manager.id,1,{...matrixRequest,code:'R61-BAD-SCALE',scale_id:x.badMatrixScale}),/недоступны/);
  console.log('R61_QA07_SCALE_LIST_AND_SAVE_OK');
  const mixed=await store.saveMatrix(manager.id,1,{...matrixRequest,code:'QA-LC81-MIXED',shift_id:x.f.shift,profession_id:x.f.profession,category_id:x.category,workplace_id:null,person_ids:[x.f.other,x.f.trainee],columns:[{skill_id:x.generalSkill,document_id:null},...matrixRequest.columns]});
  const mixedView=store.matrixDetail(manager.id,1,mixed.id);
  assert.equal(mixedView.shift_id,x.f.shift);assert.equal(mixedView.columns[0].skill_id,x.generalSkill);assert.equal(mixedView.roster[0].person_id,x.f.other);assert.equal(mixedView.cells[1][0].actual,null);assert.equal(mixedView.cells[1][1].actual,2);
  await assert.rejects(store.saveMatrix(manager.id,1,{...matrixRequest,code:'QA-MALFORMED-SKILL',columns:[{skill_id:x.f.skill,document_id:null}]}),/недоступны/);
  const createdMatrix=await store.saveMatrix(manager.id,1,matrixRequest);
  const matrix=store.matrixDetail(manager.id,1,createdMatrix.id);assert.equal(matrix.cells[0][0].base,2);assert.equal(matrix.cells[0][0].actual,2);assert.equal(matrix.cells[1][0].actual,null);
  assert.throws(()=>store.matrixDetail(worker.id,1,createdMatrix.id),/недоступна/);
  await assert.rejects(store.saveMatrix(manager.id,1,{...matrixRequest,person_ids:[x.personB],code:'QA-DENIED-MATRIX'}),/недоступны/);
  finalMatrix=await store.saveMatrix(manager.id,1,{...matrixRequest,previous_id:createdMatrix.id,previous_rev:createdMatrix.rev,title:'Учебная матрица v2'});
  assert.equal(finalMatrix.version_no,2);
  const closedMatrix=store.matrixDetail(manager.id,1,createdMatrix.id);
  assert.equal(closedMatrix.state,'retired');assert.equal(closedMatrix.snapshot.state,'frozen');assert.equal(closedMatrix.day,today);
  const closedExport=await store.exportForm(manager.id,1,{kind:'matrix',appendix:null,id:createdMatrix.id}),closedBook=new (excelJS().Workbook)();await closedBook.xlsx.load(closedExport.bytes);
  const closedSheet=closedBook.getWorksheet('Матрица компетенций');
  assert.equal(closedSheet.getCell('D7').value,closedMatrix.cells[0][0].actual);
  assert(closedSheet.getCell('A2').text.includes('Закрытая версия'));
  assert(closedSheet.getCell('A2').text.includes(today));
  // Development: a real skill objective cannot be closed by assertion alone.
  const goalPlan=await store.developmentFromMatrix(manager.id,1,{matrix_id:finalMatrix.id,matrix_rev:finalMatrix.rev,person_id:x.f.trainee,skill_id:x.f.skill,target_level:3,due_on:due});
  let dp=store.developmentDetail(manager.id,1,goalPlan.id);
  assert.deepEqual(store.matrixDetail(manager.id,1,createdMatrix.id).totals,closedMatrix.totals);
  assert.equal(store.matrixDetail(manager.id,1,createdMatrix.id).cells[0][0].target_level,closedMatrix.cells[0][0].target_level);
  assert.equal(dp.goals[0].actual,2);assert.equal(dp.goals[0].reached,false);
  assert.equal(store.developmentDetail(worker.id,1,goalPlan.id).can_goal,false);
  const goalFields={goal_id:dp.goals[0].id,goal_rev:dp.goals[0].rev,reason:'Учебная проверка'};
  await assert.rejects(store.changeDevelopment(manager.id,1,{id:dp.id,expected_revision:dp.rev,command:'goal.finish',fields:goalFields}),/ещё не подтверждён/);
  await assert.rejects(store.changeDevelopment(worker.id,1,{id:dp.id,expected_revision:dp.rev,command:'goal.cancel',fields:goalFields}),/недоступен|полномочий/);
  await assert.rejects(store.developmentFromMatrix(manager.id,1,{matrix_id:finalMatrix.id,matrix_rev:finalMatrix.rev,person_id:x.f.trainee,skill_id:x.f.skill,target_level:3,due_on:due}),/Уже есть/);
  await store.changeDevelopment(manager.id,1,{id:dp.id,expected_revision:dp.rev,command:'goal.cancel',fields:goalFields});
  dp=store.developmentDetail(manager.id,1,goalPlan.id);
  await store.changeDevelopment(manager.id,1,{id:dp.id,expected_revision:dp.rev,command:'goal.create',fields:{skill_id:null,scale_id:null,target_level:null,title:'Обсудить развитие',due_on:due}});
  dp=store.developmentDetail(manager.id,1,goalPlan.id);
  const ordinaryGoal=dp.goals.find(g=>g.state==='open');
  await store.changeDevelopment(manager.id,1,{id:dp.id,expected_revision:dp.rev,command:'goal.finish',fields:{goal_id:ordinaryGoal.id,goal_rev:ordinaryGoal.rev,reason:'Факт обсуждения подтверждён'}});
  dp=store.developmentDetail(manager.id,1,goalPlan.id);
  await store.changeDevelopment(manager.id,1,{id:dp.id,expected_revision:dp.rev,command:'finish',fields:{reason:'Цели рассмотрены'}});
  assert.equal(store.developmentDetail(manager.id,1,goalPlan.id).state,'completed');
  // LC9 uses one working method even on synthetic fixtures.
  await store.installMentorMethod(manager.id,1,{kind:'rc1'});
  await assert.rejects(store.installMentorMethod(manager.id,1,{kind:'corporate'}),/недоступна/);
  await store.installMentorMethod(manager.id,1,{kind:'self'});
  await assert.rejects(store.installMentorMethod(manager.id,1,{kind:'rc1'}),/уже зарегистрирована/);
  const trainingRev=store.trainingDetail(manager.id,1,newTraining.id).rev;
  const auditScheduleOptions=store.calendarOptions(manager.id,1,'audit',newTraining.id);
  assert(auditScheduleOptions.owners.some(o=>o.id===x.f.actor),'Internal trainer grouped as instructor by directory must remain selectable');
  assert(!auditScheduleOptions.owners.some(o=>[x.f.trainee,x.f.mentor,x.f.other,x.personB].includes(o.id)),'Neither an ordinary mentor/instructor nor the trainee can be substituted for the independent internal trainer');
  await assert.rejects(store.createSchedule(manager.id,1,{type:'audit',source_id:newTraining.id,source_rev:trainingRev,owner_id:x.f.other,due_on:today}),/ответственный недоступен/);
  const scheduled=await store.createSchedule(manager.id,1,{type:'audit',source_id:newTraining.id,source_rev:trainingRev,owner_id:x.f.actor,due_on:today});
  const auditOpts=store.plannedAuditOptions(manager.id,1,scheduled.id),rc=auditOpts.method,observation=auditOpts.assignment;
  assert.equal(rc.method_code,'TWI_L1_RC1');assert.equal(rc.criteria.length,20);assert.equal(observation.id,newTraining.id);
  assert.equal(typeof store.qualityOptions,'undefined');
  const auditInput={assignment_id:newTraining.id,assignment_rev:observation.rev,method_id:rc.id,session_id:observation.sessions[0].id,observed_on:today,responses:rc.criteria.map((q,i)=>({criterion_id:q.id,value:i===0?0:1,note:i===0?'Учебное отклонение':''})),feedback:'Учебная обратная связь'};
  assert.equal(store.calendarDetail(manager.id,1,scheduled.id).candidates.length,0);
  assert.equal(domainFeed(manager,'schedule_assigned',scheduled.id)[0].pending,true);
  await store.runNotificationBackground();assert(reminder(manager,'schedule_due',scheduled.id)?.pending);
  assert.equal(domainFeed(worker,'schedule_assigned',scheduled.id).length,0);
  assert.throws(()=>store.calendarDetail(worker.id,1,scheduled.id),/недоступен/);
  await assert.rejects(store.changeSchedule(manager.id,1,{id:scheduled.id,expected_revision:scheduled.rev,command:'complete',fields:{fact_id:newTraining.id}}),/доступный факт/);
  // A second independent plan exercises exceptions and draft revisions.
  const secondSession=observation.sessions.find(s=>s.id!==auditInput.session_id);
  assert(secondSession,'QA needs two actual native training stages');
  const extraDate=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  const planned=await store.createSchedule(manager.id,1,{type:'audit',source_id:newTraining.id,source_rev:observation.rev,owner_id:x.f.actor,due_on:extraDate});
  const plannedView=store.plannedAuditOptions(manager.id,1,planned.id);
  assert.equal(plannedView.method.id,rc.id);assert.equal(plannedView.method.criteria.length,20);assert.equal(plannedView.assignment.id,newTraining.id);
  assert(store.plannedAuditList(manager.id,1).items.some(p=>p.id===planned.id&&p.can_conduct));
  assert.throws(()=>store.plannedAuditOptions(worker.id,1,planned.id),/недоступен/);
  const plannedPayload={schedule_id:planned.id,expected_revision:planned.rev,workplace_id:null,expected_draft_revision:0,audit:{...auditInput,session_id:secondSession.id,responses:auditInput.responses.map((r,i)=>({...r,value:i===0?null:i%2?'not_observed':'not_applicable',note:i<3?'':'QA основание исключения '+i}))}};
  const beforeAudit=store.listResources(manager.id,'audit.read').length;
  const draft=await store.savePlannedAuditDraft(manager.id,1,plannedPayload);assert.equal(draft.rev,1);
  assert.deepEqual(store.plannedAuditOptions(manager.id,1,planned.id).draft.audit,plannedPayload.audit);
  assert.equal(store.calendarDetail(manager.id,1,planned.id).state,'planned');assert.equal(store.listResources(manager.id,'audit.read').length,beforeAudit);
  await assert.rejects(store.savePlannedAuditDraft(manager.id,1,plannedPayload),/черновик изменился/);
  const submission={...plannedPayload,expected_draft_revision:1,request_id:uuid()};
  await assert.rejects(store.submitPlannedAudit(manager.id,1,submission),/ответ и основание/);
  assert.equal(store.listResources(manager.id,'audit.read').length,beforeAudit);
  assert.equal(store.calendarDetail(manager.id,1,planned.id).state,'planned');
  const completedResponses=submission.audit.responses.map((r,i)=>({...r,value:i%2?'not_observed':'not_applicable',note:'QA причина исключения '+i}));
  for(const i of [1,2]){
   await assert.rejects(store.submitPlannedAudit(manager.id,1,{...submission,audit:{...submission.audit,responses:completedResponses.map((r,j)=>j===i?{...r,note:''}:r)}}),/ответ и основание/);
   assert.equal(store.calendarDetail(manager.id,1,planned.id).state,'planned');
   assert.equal(store.listResources(manager.id,'audit.read').length,beforeAudit);
  }
  const completedPayload={...submission,audit:{...submission.audit,responses:completedResponses}};
  const complete=await store.submitPlannedAudit(manager.id,1,completedPayload);
  assert.equal(complete.state,'done');assert.equal(store.calendarDetail(manager.id,1,planned.id).fact.id,complete.audit_id);
  const excludedResult=store.qualityDetail(manager.id,1,'audit',complete.audit_id);
  assert.equal(excludedResult.stats.observed,0);assert.equal(excludedResult.stats.pct,null);
  assert.equal(excludedResult.stats.not_observed,10);assert.equal(excludedResult.stats.not_applicable,10);
  assert.deepEqual(excludedResult.questions.map(q=>({response:q.response,note:q.note})),completedResponses.map(r=>({response:r.value,note:r.note})));
  assert.equal(store.listResources(manager.id,'audit.read').length,beforeAudit+1);
  assert.equal((await store.submitPlannedAudit(manager.id,1,completedPayload)).duplicate,true);
  await assert.rejects(store.submitPlannedAudit(manager.id,1,{...completedPayload,audit:{...completedPayload.audit,feedback:'Изменённый повтор'}}),/другим содержимым/);
  assert.equal(store.listResources(manager.id,'audit.read').length,beforeAudit+1);
  assert.throws(()=>store.plannedAuditOptions(manager.id,1,planned.id),/не открыт/);
  console.log('LC95_PLANNED_AUDIT_EXACT_METHOD_DRAFT_ATOMIC_COMPLETION_IDEMPOTENT_OK');
  const auditRequest={schedule_id:scheduled.id,expected_revision:scheduled.rev,workplace_id:null,expected_draft_revision:0,audit:auditInput,request_id:uuid()};
  const auditSaved=await store.submitPlannedAudit(manager.id,1,auditRequest),recordedAudit={id:auditSaved.audit_id};
  assert.equal(domainFeed(instructor,'audit_result',recordedAudit.id).length,1);
  assert.equal(domainFeed(worker,'audit_result',recordedAudit.id).length,0);
  assert.equal(store.calendarDetail(manager.id,1,scheduled.id).state,'done');
  assert.equal(domainFeed(manager,'schedule_assigned',scheduled.id)[0].pending,false);
  assert.equal(reminder(manager,'schedule_due',scheduled.id),undefined);
  assert.equal(store.calendarDetail(manager.id,1,scheduled.id).fact.id,recordedAudit.id);
  const cancelSchedule=await store.createSchedule(manager.id,1,{type:'practical',source_id:newTraining.id,source_rev:observation.rev,owner_id:x.f.actor,due_on:due});
  await store.changeSchedule(manager.id,1,{id:cancelSchedule.id,expected_revision:cancelSchedule.rev,command:'cancel',fields:{}});
  assert.equal(store.calendarDetail(manager.id,1,cancelSchedule.id).state,'cancelled');
  assert.equal(domainFeed(manager,'schedule_cancelled',cancelSchedule.id).length,1);
  assert.equal(domainFeed(manager,'schedule_assigned',cancelSchedule.id)[0].pending,false);
  assert.equal(store.qualityDetail(manager.id,1,'audit',recordedAudit.id).stats.no,1);
  assert.equal(store.qualityDetail(instructor.id,1,'audit',recordedAudit.id).stats.expected,20);
  assert.equal((await store.submitPlannedAudit(manager.id,1,auditRequest)).audit_id,recordedAudit.id);
  await assert.rejects(store.submitPlannedAudit(manager.id,1,{...auditRequest,request_id:uuid()}),/не открыт/);
  // External status is never inferred from old documents or working role.
  const annualFilter={year:today.slice(0,4),person_id:x.f.mentor,unit_id:x.f.unit};
  const beforeStatus=store.instructorAnnual(manager.id,1,annualFilter).items[0];
  assert.equal(beforeStatus.required,null);assert.equal(beforeStatus.actual,null);assert.equal(beforeStatus.remaining,null);
  const externalStatus={command:'confirm',person_id:x.f.mentor,valid_from:today,valid_to:null,basis:'QA подтверждено вне портала'};
  await assert.rejects(store.changeInstructorStatus(manager.id,1,externalStatus),/полномочий/);
  await assert.rejects(store.changeInstructorStatus(admin.id,1,externalStatus),/недоступно/);
  await assert.rejects(store.changeInstructorStatus(instructor.id,1,externalStatus),/полномочий/);
  assert.throws(()=>store.instructorAnnual(otherEditor.id,1,annualFilter));
  const statusRole=(await store.createReference(admin.id,'business_role',{code:'QA-L1-STATUS',name:'QA подтверждение внешнего статуса'})).id;
  const statusAssignment=(await store.createReference(admin.id,'role_assignment',{person_id:x.f.actor,role_id:statusRole,valid_from:today,valid_to:null})).id;
  await store.setPolicy(admin.id,{role_id:statusRole,revision:0,permissions:['instructor.status.confirm','instructor.status.close']});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:statusAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  await assert.rejects(store.changeInstructorStatus(manager.id,1,{...externalStatus,valid_from:new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10)}),/текущей даты/);
  const documentCounts=async()=>{
   const checkpoint=await fs.readFile(path.join(x.target,'secure.lc81'));
   const db=openDb(SQL,new Uint8Array(checkpoint.subarray('LC81QA1\n'.length+65)),{upgrade:false});
   try{return ['mentor_credential','mentor_appointment','mentor_authorization'].map(table=>one(db,'SELECT count(*) n FROM '+table).n)}finally{db.close()}
  };
  const documentsBefore=await documentCounts();
  const statusReceipt=await store.changeInstructorStatus(manager.id,1,externalStatus);
  assert.deepEqual(await documentCounts(),documentsBefore);
  await assert.rejects(store.changeInstructorStatus(manager.id,1,externalStatus),/пересекающийся/);
  const annualAfter=store.instructorAnnual(manager.id,1,annualFilter).items[0];
  assert.equal(annualAfter.required,3);assert.equal(annualAfter.actual,1);assert.equal(annualAfter.remaining,2);
  assert(annualAfter.observations.some(q=>q.id===recordedAudit.id&&q.result==='Зачтён'));
  assert(annualAfter.observations.some(q=>q.id===complete.audit_id&&q.result==='Не зачтён'&&q.reason==='Нет бинарных наблюдений'));
  assert.equal(annualAfter.confirmations[0].id,statusReceipt.id);
  const selfOptions=store.selfPlanOptions(manager.id,1),choice=selfOptions.choices.find(q=>q.person_id===x.f.mentor&&q.role==='instructor');
  assert(choice);assert.equal(choice.default_reviewer,x.f.actor);
  assert(!selfOptions.choices.some(q=>q.person_id===x.f.trainee));
  const ownSchedule=await store.createSelfPlan(manager.id,1,{person_id:x.f.mentor,role:'instructor',reviewer_id:x.f.actor,due_on:today});
  assert.equal(typeof store.createSelf,'undefined');
  await assert.rejects(store.createSchedule(manager.id,1,{type:'self_eval',source_id:x.f.mentor,source_rev:null,owner_id:x.f.mentor,due_on:today}),/Неверный план/);
  const selfOwn=store.selfPlanDetail(instructor.id,1,ownSchedule.id),sm=selfOwn.method;
  assert.equal(sm.criteria.length,16);assert.deepEqual(Object.keys(sm.levels),['1','2','3']);
  assert.equal(store.selfPlanDetail(manager.id,1,ownSchedule.id).draft,null);
  assert.throws(()=>store.selfPlanDetail(worker.id,1,ownSchedule.id),/недоступна/);
  const selfResponses=sm.criteria.map(q=>({criterion_id:q.id,value:q.position===5?'unassessed':2,note:''})),selfIncomplete=selfResponses.map((r,i)=>i===0?{...r,value:null,note:'Личный черновик'}:r);
  const draftSelf=await store.saveSelfDraft(instructor.id,1,{id:ownSchedule.id,expected_revision:selfOwn.rev,responses:selfIncomplete});
  assert.deepEqual(store.selfPlanDetail(instructor.id,1,ownSchedule.id).draft,selfIncomplete);
  assert.equal(store.selfPlanDetail(manager.id,1,ownSchedule.id).draft,null);
  const selfRequest={id:ownSchedule.id,expected_revision:draftSelf.rev,request_id:uuid(),responses:selfResponses};
  await assert.rejects(store.submitSelfPlan(manager.id,1,selfRequest),/недоступна/);
  await assert.rejects(store.submitSelfPlan(instructor.id,1,{...selfRequest,responses:selfIncomplete}),/16 вопросов/);
  await assert.rejects(store.submitSelfPlan(instructor.id,1,{...selfRequest,responses:selfResponses.map((r,i)=>i?r:{...r,value:0})}),/16 вопросов/);
  const firstSelfSaved=await store.submitSelfPlan(instructor.id,1,selfRequest);
  assert.equal(store.qualityDetail(instructor.id,1,'self',firstSelfSaved.fact_id).questions[4].value,'unassessed');
  const returnedSelf=await store.reviewSelf(manager.id,1,{id:ownSchedule.id,expected_revision:firstSelfSaved.rev,command:'return',feedback:'Уточнить пример'});
  assert.equal(returnedSelf.state,'returned');assert.equal(store.calendarDetail(instructor.id,1,ownSchedule.id).state,'planned');
  const reopenedSelf=store.selfPlanDetail(instructor.id,1,ownSchedule.id);assert.equal(reopenedSelf.attempt_no,2);assert.equal(reopenedSelf.history[0].fact_id,firstSelfSaved.fact_id);
  const secondSelfRequest={...selfRequest,expected_revision:reopenedSelf.rev,request_id:uuid()};
  const selfSaved=await store.submitSelfPlan(instructor.id,1,secondSelfRequest),selfResult={id:selfSaved.fact_id};
  assert.notEqual(selfResult.id,firstSelfSaved.fact_id);assert.equal(store.qualityDetail(instructor.id,1,'self',firstSelfSaved.fact_id).review_feedback,'Уточнить пример');
  assert.equal((await store.submitSelfPlan(instructor.id,1,secondSelfRequest)).duplicate,true);
  assert.equal(store.calendarDetail(manager.id,1,ownSchedule.id).state,'done');
  await assert.rejects(store.reviewSelf(instructor.id,1,{id:ownSchedule.id,expected_revision:selfSaved.rev,command:'review',feedback:'Самопроверка'}),/независимому/);
  const reviewedSelf=await store.reviewSelf(manager.id,1,{id:ownSchedule.id,expected_revision:selfSaved.rev,command:'review',feedback:'Независимая обратная связь QA'});
  assert.equal(reviewedSelf.state,'reviewed');
  assert.equal(store.selfPlanDetail(instructor.id,1,ownSchedule.id).result.review_feedback,'Независимая обратная связь QA');
  assert(store.calendarWorkspace(instructor.id,1,{mode:'plan',from:today,to:due}).items.some(q=>q.route?.id===ownSchedule.id));
  assert.equal(store.qualityDetail(manager.id,1,'self',selfResult.id).questions.length,16);
  assert.throws(()=>store.qualityDetail(worker.id,1,'self',selfResult.id),/недоступна/);
  console.log('LC95_SELF_PLAN_PRIVATE_DRAFT_NATIVE_FACT_INDEPENDENT_FEEDBACK_OK');
  const source={kind:'audit',id:recordedAudit.id,criterion_id:rc.criteria[0].id};
  const actionInput={source,title:'Устранить учебное отклонение',owner_id:x.f.trainee,due_on:due,kind:'corrective',priority:'normal'};
  const action=await store.createTask(manager.id,1,actionInput);
  const taskNotice=domainFeed(worker,'task_assigned',action.id)[0];assert(taskNotice?.pending);assert.equal(taskNotice.category,'task');
  assert.equal(domainFeed(manager,'task_assigned',action.id).length,0);
  await store.readNotification(worker.id,1,{id:taskNotice.id});assert.equal(domainFeed(worker,'task_assigned',action.id)[0].pending,true);
  assert(store.calendarWorkspace(worker.id,1,{mode:'plan',from:today,to:due}).items.some(q=>q.route?.id===action.id&&q.pending));
  await assert.rejects(store.createTask(manager.id,1,actionInput),/уже есть/);
  await store.changeTask(worker.id,1,{id:action.id,expected_revision:action.rev,command:'start',fields:{}});
  const started=store.taskDetail(worker.id,1,action.id);assert.equal(started.state,'in_progress');
  const implemented=await store.implementOwnTask(worker.id,1,{id:action.id,expected_revision:started.rev,result:'Учебное исполнение'});
  const verifyFields={outcome:'effective',audit_id:null,assessment_id:null,evidence:'Без повторного аудита'};
  await assert.rejects(store.changeTask(manager.id,1,{id:action.id,expected_revision:implemented.rev,command:'verify',fields:verifyFields}),/Эффект не подтверждён/);
  const checked=await store.changeTask(manager.id,1,{id:action.id,expected_revision:implemented.rev,command:'verify',fields:{...verifyFields,outcome:'insufficient'}});
  assert.equal(store.taskDetail(manager.id,1,action.id).state,'implemented');
  assert.equal(store.taskDetail(manager.id,1,action.id).rev,checked.rev);
  assert.equal(domainFeed(worker,'task_assigned',action.id).length,1);assert.equal(domainFeed(worker,'task_assigned',action.id)[0].pending,false);
  assert.equal(domainFeed(worker,'task_result',action.id).length,1);
  console.log('LC824_DOMAIN_TRAINING_AUDIT_ASSESSMENT_TASK_OK');
  console.log('LC825_CERTIFICATE_APPOINTMENT_AUTHORIZATION_ADMISSION_SCHEDULE_OK');
  // Question-bank revisions are immutable; previous-id CAS is mandatory.
  const oldBank=store.bankDetail(manager.id,1,x.bank);
  const editedBlocks=oldBank.blocks.map(b=>({...b,questions:b.questions.map((q,i)=>i<Math.ceil(b.questions.length*0.1)?{...q,text:q.text+' (учебное уточнение)'}:q)}));
  const newBank=await store.saveBank(manager.id,1,{profession_id:oldBank.profession_id,reviewed_on:today,previous_id:oldBank.id,note:'Учебная актуализация',blocks:editedBlocks});
  assert.equal(store.bankDetail(manager.id,1,newBank.id).version_no,oldBank.version_no+1);
  assert.equal(store.bankDetail(manager.id,1,oldBank.id).can_revise,false);
  // A general skill is an evidenced observation, not a fabricated SOP
  // qualification or a manual matrix override.
  const competence=(actor,command,fields)=>store.competencyChange(actor,1,{command,fields});
  const skillOpts=store.competencyOptions(manager.id,1,'skill'),candidate=skillOpts.sops.find(s=>s.id===x.bareRevision);assert(candidate);
  assert(Number.isSafeInteger(candidate.rev)&&candidate.rev>0);
  await assert.rejects(competence(manager.id,'skill.from_sop',{category_id:x.category,revisions:[{id:candidate.id,rev:candidate.rev-1}]}),/Редакция СОП изменилась/);
  assert(store.competencyOptions(manager.id,1,'skill').sops.some(s=>s.id===x.bareRevision),'stale request must not create a skill');
  const newSkill=await competence(manager.id,'skill.from_sop',{category_id:x.category,revisions:[{id:candidate.id,rev:candidate.rev}]});
  assert.equal(store.readResource(manager.id,'skill.read',newSkill.items[0].id).operation_id,x.bareOperation);
  assert(!store.competencyOptions(manager.id,1,'skill').sops.some(s=>s.id===x.bareRevision));
  await assert.rejects(competence(manager.id,'skill.from_sop',{category_id:x.category,revisions:[{id:candidate.id,rev:candidate.rev}]}),/уже существует/);
  const profile={profession_id:x.f.profession,skill_id:x.generalSkill,scale_id:x.matrixScale,required_level:3,criticality:'important',valid_from:today,valid_to:null};
  const requirement=await competence(manager.id,'requirement.create',profile);
  const nextProfileDay=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  const profileView=store.professionProfile(manager.id,1,x.f.profession,x.matrixScale,nextProfileDay),profileItem=profileView.items.find(s=>s.id===x.generalSkill);assert.equal(profileItem.level,3);assert.equal(profileItem.expected_id,requirement.id);assert(profileItem.editable);
  const noChange={profession_id:x.f.profession,scale_id:x.matrixScale,effective:nextProfileDay,entries:[{skill_id:x.generalSkill,level:3,criticality:'important',expected_id:profileItem.expected_id,expected_rev:profileItem.expected_rev}]};
  await assert.rejects(store.saveProfessionProfile(manager.id,1,{...noChange,entries:[{...noChange.entries[0],expected_rev:profileItem.expected_rev+1}]}),/изменён/);
  assert.throws(()=>store.professionProfile(worker.id,1,x.f.profession,x.matrixScale,nextProfileDay),/недоступны/);
  const suggestion=store.suggestMatrix(manager.id,1,{unit_id:x.f.unit,base_on:today,filters:{shift_id:null,profession_id:null,workplace_id:null,category_id:null},scale_id:x.matrixScale,person_ids:[x.f.trainee],include_sops:false});
  assert(suggestion.keys.includes(x.generalSkill+':null'));assert.equal(suggestion.missing,0);
  assert.throws(()=>store.suggestMatrix(manager.id,1,{unit_id:x.f.unit,base_on:today,filters:{shift_id:null,profession_id:null,workplace_id:null,category_id:null},scale_id:x.matrixScale,person_ids:[x.personB],include_sops:false}),/недоступны/);
  await assert.rejects(competence(manager.id,'requirement.create',profile),/пересекающееся/);
  const coverage={id:null,rev:0,unit_id:x.f.unit,skill_id:x.generalSkill,shift_code:'',min_people:2,scale_id:x.matrixScale,required_level:2};
  const need=await competence(manager.id,'coverage.save',coverage);
  assert.equal(store.readResource(manager.id,'coverage.read',need.id).actual,0);
  const baseGeneral={person_id:x.f.trainee,skill_id:x.generalSkill,scale_id:x.matrixScale,assessed_on:today,observation_state:'rated',level:2,valid_until:null,evidence:'Учебное подтверждение общего навыка',feedback:'Наблюдение подтверждено',previous_assessment_id:null};
  await assert.rejects(competence(worker.id,'assessment.general',baseGeneral),/Неверная оценка|недоступна/);
  await assert.rejects(competence(manager.id,'assessment.general',{...baseGeneral,skill_id:x.f.skill}),/операции оцениваются/);
  assert.equal(store.competencyOptions(manager.id,1,'assessment',x.f.trainee,x.generalSkill).previous,null);
  const general=await competence(manager.id,'assessment.general',baseGeneral);
  assert.equal(store.assessmentDetail(worker.id,1,general.id).items[0].level,2);
  assert.equal(store.readResource(manager.id,'coverage.read',need.id).actual,1);
  assert.equal(store.readResource(manager.id,'coverage.read',need.id).deficit,1);
  const matrixQuery={unit_id:x.f.unit,profession_id:'',shift_id:'',category_id:'',workplace_id:'',q:'',gaps:false,person_page:0,skill_page:0};
  const whole=store.matrixOverview(manager.id,1,matrixQuery),row=whole.people.findIndex(p=>p.id===x.f.trainee),col=whole.skills.findIndex(s=>s.id===x.generalSkill);assert(row>=0&&col>=0);assert.equal(whole.cells[row][col].actual,2);assert.equal(whole.cells[row][col].target,3);assert.equal(whole.cells[row][col].gap,true);
  assert.throws(()=>store.matrixOverview(worker.id,1,matrixQuery),/необходим доступ|недоступ/);
  const assessedMatrix=store.matrixDetail(manager.id,1,mixed.id);
  assert.equal(assessedMatrix.cells[1][0].actual,2);assert.equal(assessedMatrix.cells[1][0].target,3);assert.equal(assessedMatrix.cells[1][1].actual,2);
  await assert.rejects(competence(manager.id,'assessment.general',baseGeneral),/История оценки изменилась/);
  const unobserved=await competence(manager.id,'assessment.general',{...baseGeneral,previous_assessment_id:general.id,observation_state:'not_observed',level:null});
  assert.equal(store.assessmentDetail(manager.id,1,unobserved.id).items[0].level,null);
  assert.equal(store.matrixDetail(manager.id,1,mixed.id).cells[1][0].actual,null);
  assert.equal(store.readResource(manager.id,'coverage.read',need.id).actual,0);
  assert.equal(store.assessmentDetail(manager.id,1,general.id).items[0].level,2);
  const cellFor=(person,skill,filters=matrixQuery)=>{
   const m=store.matrixOverview(manager.id,1,filters);return m.cells[m.people.findIndex(p=>p.id===person)][m.skills.findIndex(s=>s.id===skill)];
  };
  assert.equal(cellFor(x.f.trainee,x.generalSkill).assessment_state,'not_observed');
  const skillHistory=store.matrixAssessmentHistory(manager.id,1,x.f.trainee,x.generalSkill,0);
  assert.deepEqual(skillHistory.items.map(r=>r.id),[unobserved.id,general.id]);
  assert.deepEqual(skillHistory.items.map(r=>r.state),['not_observed','rated']);
  assert.throws(()=>store.matrixAssessmentHistory(worker.id,1,x.f.trainee,x.generalSkill,0),/доступ/);
  await competence(manager.id,'requirement.close',{id:requirement.id,rev:requirement.rev,valid_to:today});
  const revisedCoverage=await competence(manager.id,'coverage.save',{...coverage,id:need.id,rev:need.rev,min_people:1});
  assert.equal(revisedCoverage.rev,need.rev+1);
  // Financial evidence: only verified corrective actions, separate
  // scenarios and closed-period facts, independently confirmed.
  const economicTask=await store.createTask(manager.id,1,{source:null,title:'Учебная экономия',owner_id:x.f.trainee,due_on:due,kind:'corrective',priority:'normal'});
  const effectPlan={study_id:null,action_id:economicTask.id,owner_id:x.f.trainee,unit_id:x.f.unit,currency:'RUB',method:'direct',title:'Учебный эффект LC81',plan:{annualGross:1000,investment:50,annualCost:100},plan_basis:'Учебный плановый расчёт',review_due:due};
  const effect=await store.createRoi(manager.id,1,effectPlan);
  assert.equal(store.roiDetail(manager.id,1,effect.id).plan.result.annualNet,900);
  await assert.rejects(store.measureRoi(manager.id,1,{id:effect.id,expected_revision:effect.rev,inputs:effectPlan.plan,evidence:'Рано',action_ids:[economicTask.id]}),/проверкой эффективности/);
  const implementedEconomics=await store.implementOwnTask(worker.id,1,{id:economicTask.id,expected_revision:economicTask.rev,result:'Синтетическое исполнение'});
  await store.changeTask(manager.id,1,{id:economicTask.id,expected_revision:implementedEconomics.rev,command:'verify',fields:{outcome:'effective',audit_id:null,assessment_id:null,evidence:'Независимая проверка исполнения'}});
  const measured=await store.measureRoi(manager.id,1,{id:effect.id,expected_revision:effect.rev,inputs:{annualGross:800,investment:50,annualCost:100},evidence:'Синтетическое проверенное основание',action_ids:[economicTask.id]});
  assert.equal(store.roiDetail(manager.id,1,effect.id).actual.result.annualNet,700);
  assert(store.roiDetail(manager.id,1,effect.id).actual.current);
  const rcmd=(actor,command,fields,rev=measured.rev)=>store.changeRoi(actor,1,{id:effect.id,expected_revision:rev,command,fields});
  const yesterday=new Date(Date.now()-86400000).toISOString().slice(0,10);
  const moneyFields={period_from:yesterday,period_to:yesterday,gross_minor:50000,recurring_minor:10000,investment_minor:5000,evidence:'Синтетичный первичный документ'};
  await assert.rejects(rcmd(manager.id,'fact.create',{...moneyFields,period_to:today}),/завершённый период/);
  const monetary=await rcmd(manager.id,'fact.create',moneyFields);
  await assert.rejects(rcmd(manager.id,'fact.create',moneyFields),/пересекается/);
  await assert.rejects(rcmd(manager.id,'fact.confirm',{fact_id:monetary.id,fact_rev:monetary.rev,note:'Самоподтверждение'}),/независимый/);
  await assert.rejects(store.setPolicy(admin.id,{role_id:headRole,revision:1,permissions:PERMISSIONS.slice()}),/Административный профиль нельзя смешивать/);
  await store.setPolicy(admin.id,{role_id:headRole,revision:1,permissions:PERMISSIONS.filter(k=>!LC9_ADMIN_ACTIONS.includes(k))});
  await store.grant(admin.id,{account_id:head.id,assignment_id:headAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const confirmed=await rcmd(head.id,'fact.confirm',{fact_id:monetary.id,fact_rev:monetary.rev,note:'Независимое подтверждение'});
  const rdetail=store.roiDetail(manager.id,1,effect.id);
  assert.equal(rdetail.facts[0].state,'confirmed');assert.equal(rdetail.facts[0].net_minor,35000);assert(rdetail.facts[0].current);
  assert.throws(()=>store.roiDetail(worker.id,1,effect.id),/недоступна/);
  assert.throws(()=>store.roiDetail(otherEditor.id,1,effect.id),/недоступна/);
  await rcmd(manager.id,'target',{from:today,to:due,target_minor:10000,basis:'Учебная цель'});
  const targeted=store.roiDetail(manager.id,1,effect.id);
  assert.equal(targeted.targets[0].actual_minor,null);assert.equal(targeted.targets[0].complete,false);
  // One calculation registry, authorized exact-unit slice and reconciled
  // evidence; no fake zeros for unavailable source permissions.
  const scope={unit_id:x.f.unit,from:yesterday,to:today};
  const overview=store.centerWorkspace(manager.id,1,'analytics.read',scope),dashboard=store.centerWorkspace(manager.id,1,'center.read',scope);
  assert.deepEqual(dashboard.cohortMonths,overview.cohortMonths);assert.deepEqual(dashboard.auditMonths,overview.auditMonths);
  assert.deepEqual(dashboard.annual,overview.annual);
  const annualView=store.instructorAnnual(manager.id,1,annualFilter),annualFact=annualView.items[0],annualSummary=dashboard.annual.find(q=>q.person_id===x.f.mentor);
  for(const k of ['year','required','actual','remaining','status','duplicates','unlinked'])assert.equal(annualSummary[k],annualFact[k],k);
  const exportAnnual={kind:'annual_l1',...annualFilter},annualBook=new (excelJS().Workbook)();
  await annualBook.xlsx.load((await store.exportForm(manager.id,1,exportAnnual)).bytes);
  const annualCells=annualBook.getWorksheet('Годовой контроль').getRow(2).values;
  assert.deepEqual(annualCells.slice(4,8),[annualFact.required,annualFact.actual,annualFact.remaining,annualFact.status]);
  assert(annualBook.getWorksheet('Факты и исключения').getSheetValues().some(r=>r?.includes(recordedAudit.id)));
  await assert.rejects(store.exportForm(otherEditor.id,1,exportAnnual));
  const closeStatus={command:'close',id:statusReceipt.id,expected_revision:statusReceipt.rev,reason:'QA закрытие периода'};
  await assert.rejects(store.changeInstructorStatus(instructor.id,1,closeStatus));
  await store.changeInstructorStatus(manager.id,1,closeStatus);
  await assert.rejects(store.changeInstructorStatus(manager.id,1,closeStatus),/изменено|закрыто/);
  const closedStatus=store.instructorAnnual(manager.id,1,annualFilter).items[0];
  assert.equal(closedStatus.actual,annualFact.actual);assert.equal(closedStatus.confirmations[0].closure_reason,closeStatus.reason);
  console.log('LC95D2_EXTERNAL_STATUS_SCOPED_EXPLICIT_GRANT_ANNUAL_UI_XLSX_CLOSE_OK');
  assert(dashboard.auditMonths.some(m=>m.count>0));
  for(const month of dashboard.auditMonths){
   const end=new Date(Date.UTC(Number(month.id.slice(0,4)),Number(month.id.slice(5,7)),0)).toISOString().slice(0,10),start=month.id+'-01';
   const r=store.metricEvidence(manager.id,1,'center.read',{...scope,from:start>scope.from?start:scope.from,to:end<scope.to?end:scope.to},'audit_count',0);
   assert.equal(r.value,month.count);assert(r.items.every(q=>q.route?.type==='audit'));
  }
  const ma=overview.metrics.find(m=>m.id==='training_assigned');
  assert.notEqual(ma.availability,'restricted');assert(ma.value>0);
  const detailMetrics=store.metricEvidence(manager.id,1,'metrics.read',scope,'training_assigned',0);
  assert.equal(detailMetrics.total,ma.value);assert(detailMetrics.items.every(q=>q.route?.type==='training'));
  // The graph click and its evidence use the intersection of the displayed
  // month and the selected period, not the whole calendar month.
  assert(overview.cohortMonths.some(q=>q.assignments>0));
  for(const month of overview.cohortMonths){
   const monthFrom=month.id+'-01',monthTo=new Date(Date.UTC(Number(month.id.slice(0,4)),Number(month.id.slice(5,7)),0)).toISOString().slice(0,10);
   const monthly={...scope,from:monthFrom>scope.from?monthFrom:scope.from,to:monthTo<scope.to?monthTo:scope.to};
   for(const [id,count] of [['training_assigned',month.assignments],['training_completed',month.completed]]){
    const evidence=store.metricEvidence(manager.id,1,'analytics.read',monthly,id,0);
    assert.equal(evidence.value,count,id+' '+month.id);
    assert.deepEqual(store.metricEvidence(manager.id,1,'center.read',monthly,id,0),evidence);
    assert(evidence.items.every(q=>q.route?.type==='training'));
   }
  }
  assert.notEqual(overview.metrics.find(m=>m.id==='sop_evaluations').availability,'restricted');

  assert(overview.currencies.some(x=>x.currency==='RUB'&&x.net===35000));
  const other=store.centerWorkspace(otherEditor.id,1,'analytics.read',{...scope,unit_id:x.unitB});
  assert.equal(other.metrics.find(m=>m.id==='sop_evaluations').availability,'restricted');
  assert.equal(other.metrics.find(m=>m.id==='effect_facts').availability,'restricted');
  assert.equal(other.metrics.find(m=>m.id==='effect_facts').value,null);
  assert.equal(other.currencies,null);
  assert.throws(()=>store.centerWorkspace(otherEditor.id,1,'analytics.read',scope),/недоступна/);
  assert.throws(()=>store.centerWorkspace(otherEditor.id,1,'analytics.read',{...scope,unit_id:''}),/недоступна/);
  assert.throws(()=>store.metricEvidence(otherEditor.id,1,'metrics.read',{...scope,unit_id:x.unitB},'effect_facts',0),/недоступен/);
  assert(store.calendarWorkspace(manager.id,1,{mode:'calendar',from:today,to:due}).items.some(q=>q.route?.type==='roi'&&q.route.id===effect.id));
  // Global dictionaries use existing registry events. A scale is immutable;
  // changing its definition must create a new version.
  const profession=await store.changeDirectory(manager.id,1,command('profession','create',null,0,{code:'QA-NEW-PROF',name:'Учебная новая профессия'}));
  const position=await store.changeDirectory(manager.id,1,command('position','create',null,0,{code:'QA-NEW-POS',name:'Учебная должность'}));
  const shift=await store.changeDirectory(manager.id,1,command('work_shift','create',null,0,{code:'QA-NEW-SHIFT',name:'Учебная смена'}));
  const scale=await store.changeDirectory(manager.id,1,command('rating_scale','create',null,0,{name:'QA дополнительная шкала',version_no:'1',levels:'1: Начальный\n2: Подтверждённый'}));
  assert.equal(store.readResource(manager.id,'scale.read',scale.id).levels,'1: Начальный\n2: Подтверждённый');
  await assert.rejects(store.changeDirectory(manager.id,1,command('work_shift','update',shift.id,shift.rev,{code:'QA-CHANGED',name:'Смена'})),/Перенос/);
  await assert.rejects(store.changeDirectory(manager.id,1,command('rating_scale','update',scale.id,scale.rev,{name:'Подмена',version_no:'1',levels:'1: А\n2: Б'})),/недоступ/);
  const employee=await store.changeDirectory(manager.id,1,command('person','create',null,0,{employee_code:'QA-HR-LC81',display_name:'Учебное кадровое назначение',unit_id:x.unitB,profession_id:profession.id,position_id:position.id,shift_id:shift.id}));
  const initial=store.listResources(manager.id,'employment.read').find(q=>q.person_id===employee.id);
  assert.equal(initial.profession_id,profession.id);assert.equal(initial.shift_id,shift.id);
  const details=store.employmentDetail(manager.id,1,initial.id);
  assert(details.can_transfer&&details.units.some(q=>q.id===x.f.unit));
  const move={id:initial.id,expected_revision:initial.rev,unit_id:x.f.unit,profession_id:profession.id,position_id:position.id,shift_id:shift.id,valid_from:details.earliest};
  await assert.rejects(store.transferEmployment(otherEditor.id,1,{...move,profession_id:null,position_id:null,shift_id:null}),/недоступно|недоступен|полномочие/);
  await assert.rejects(store.transferEmployment(manager.id,1,{...move,valid_from:initial.valid_from}),/позже начала/);
  await assert.rejects(store.transferEmployment(manager.id,1,{...move,expected_revision:initial.rev+1}),/изменилось/);
  assert.equal(store.readResource(manager.id,'employment.read',initial.id).valid_to,null);
  const moved=await store.transferEmployment(manager.id,1,move);
  assert.equal(store.readResource(manager.id,'employment.read',initial.id).valid_to,today);
  assert.equal(store.readResource(manager.id,'employment.read',moved.id).unit_id,x.f.unit);
  assert.equal(store.readResource(otherEditor.id,'employment.read',moved.id),null);
  assert.equal(store.personCard(manager.id,1,employee.id).sections.find(s=>s.action==='employment.read').items.length,2);
  await assert.rejects(store.transferEmployment(manager.id,1,move),/недоступно/);
  // Download real original workbook layouts and check the actual Office ZIP
  // parts, rather than asserting just a filename or a successful response.
  const exports=[['audit',recordedAudit.id,'L1','xl/workbook.xml'],['self',selfResult.id,'14','xl/workbook.xml'],['practical',practical.id,'practice','xl/workbook.xml'],['bank',newBank.id,'10','xl/workbook.xml'],['matrix',finalMatrix.id,'7','xl/workbook.xml'],['training_plan',newTraining.id,'6','xl/workbook.xml'],['journal',newTraining.id,'8','xl/workbook.xml']];
  for(const [kind,id,tag,part] of exports){
   const file=await store.exportForm(manager.id,1,{kind,appendix:null,id});
   assert(file.filename.startsWith('TWI-03-'+tag+'-'),kind);
   const entries=await readZip(file.bytes),text=new TextDecoder().decode(entries.find(x=>x.name===part).bytes);
   assert(text.length>100,kind);
   if(kind==='audit')assert(text.includes('Аудит 1-го уровня')&&!text.includes('RC1 - 20'));
   if(kind==='matrix')assert(text.includes('Исходный срез')&&text.includes('Расшифровка'));
  }
  // Registers are projections of actual records, not new writable journals.
  const journal=store.journalWorkspace(manager.id,1,{from:today,to:today,person_id:x.f.trainee,q:'',offset:0});
  const journalFacts=journal.items.filter(q=>q.assignment_id===newTraining.id);
  assert.equal(journalFacts.length,doneTraining.facts.length);assert(journalFacts.every(q=>q.minutes===10&&q.note==='Учебный факт'));
  assert.equal(store.journalWorkspace(otherEditor.id,1,{from:today,to:today,q:'',offset:0}).items.length,0);
  assert.throws(()=>store.journalWorkspace(manager.id,1,{from:today,to:'2026-02-30',q:'',offset:0}),/Проверьте/);
  const queue=store.retrainingWorkspace(manager.id,1,{type:'all',state:'all',person_id:null,q:'',offset:0});
  assert(queue.items.some(q=>q.type==='audit'&&q.next?.id===action.id));
  assert.throws(()=>store.retrainingWorkspace(otherEditor.id,1,{type:'all',state:'all',person_id:null,q:'',offset:0}),/права/);
  // The binary method is separate from historical weighted snapshots.
  let sopOptions=store.sopEvaluationOptions(manager.id,1);
  if(!sopOptions.methods.length){await store.installSopMethod(manager.id,1,{kind:'builtin'});sopOptions=store.sopEvaluationOptions(manager.id,1)}
  const sopMethod=sopOptions.methods[0],sopRev=sopOptions.revisions.find(q=>q.id===x.revision.revision);
  assert(sopRev&&sopMethod.criteria.length===20);
  const sopInput={revision_id:sopRev.id,method_id:sopMethod.id,source_sha256:sopRev.source_sha256,evaluated_on:today,place:'Учебное место',responses:sopMethod.criteria.map((q,i)=>({criterion_id:q.id,value:i===0?0:1,note:i===0?'Учебное отклонение':''}))};
  await assert.rejects(store.createSopEvaluation(manager.id,1,{...sopInput,source_sha256:'0'.repeat(64)}),/изменился/);
  await assert.rejects(store.createSopEvaluation(otherEditor.id,1,sopInput),/недоступна/);
  await assert.rejects(store.createSopEvaluation(manager.id,1,{...sopInput,responses:sopInput.responses.slice(1)}),/критериев/);
  const evaluation=await store.createSopEvaluation(manager.id,1,sopInput);
  const sopDetail=store.sopEvaluationDetail(manager.id,1,'sop_evaluation',evaluation.id);
  assert.equal(sopDetail.score,19/20);assert.equal(sopDetail.questions.length,20);assert(sopDetail.questions[0].can_task);
  assert.throws(()=>store.sopEvaluationDetail(otherEditor.id,1,'sop_evaluation',evaluation.id),/недоступна/);
  const sopList=store.sopEvaluationWorkspace(manager.id,1,{kind:'sop_evaluation',from:today,to:today,q:'',method:null,offset:0});
  assert(sopList.items.some(x=>x.id===evaluation.id));assert(store.personCard(manager.id,1,x.f.actor).sections.some(s=>s.action==='sop.evaluation.read'&&s.items.some(x=>x.id===evaluation.id)));
  const sopTaskInput={source:{kind:'sop_evaluation',id:evaluation.id,criterion_id:sopMethod.criteria[0].id},title:'Устранение отклонения СОП',owner_id:x.f.trainee,due_on:due,kind:'corrective',priority:'normal'};
  const sopCorrectiveTask=await store.createTask(manager.id,1,sopTaskInput);
  await assert.rejects(store.createTask(manager.id,1,sopTaskInput),/уже есть/);
  assert(store.sopEvaluationDetail(manager.id,1,'sop_evaluation',evaluation.id).tasks.some(x=>x.id===sopCorrectiveTask.id));
  const completedSop=await store.implementOwnTask(worker.id,1,{id:sopCorrectiveTask.id,expected_revision:sopCorrectiveTask.rev,result:'Учебная коррекция'});
  await assert.rejects(store.changeTask(manager.id,1,{id:sopCorrectiveTask.id,expected_revision:completedSop.rev,command:'verify',fields:{outcome:'effective',evidence:'Не подтверждено повторной оценкой',audit_id:null,assessment_id:null,sop_evaluation_id:null,weighted_event_id:null}}),/Эффект не подтверждён/);
  const metric=store.metricEvidence(manager.id,1,'metrics.read',scope,'sop_evaluations',0);
  assert(metric.items.some(q=>q.route?.type==='sop_evaluation'&&q.route.id===evaluation.id));
  for(const kind of ['entry','preparation','preparation_pack','adaptation','safety_program','internship_program']){
   await assert.rejects(store.exportForm(manager.id,1,{kind,appendix:null,id:newTraining.id}),/Выберите запись/);
   await assert.rejects(store.exportForm(manager.id,1,{kind:'batch',items:[{kind,id:newTraining.id}]}),/Выберите от 1 до 20 документов/);
  }
  const batchItems=[{kind:'journal',id:newTraining.id},{kind:'audit',id:recordedAudit.id},{kind:'matrix',id:finalMatrix.id}];
  const batch=await store.exportForm(manager.id,1,{kind:'batch',items:batchItems});
  assert.equal(batch.filename,'TWI-03-BATCH.zip');assert.equal(batch.mime,'application/zip');
  const batchParts=await readZip(batch.bytes);assert.equal(batchParts.length,3);
  assert(batchParts[0].name.endsWith('.xlsx')&&batchParts[1].name.endsWith('.xlsx')&&batchParts[2].name.endsWith('.xlsx'));
  assert((await readZip(batchParts[1].bytes)).some(x=>x.name==='xl/workbook.xml'));
  await assert.rejects(store.exportForm(manager.id,1,{kind:'batch',items:[batchItems[0],batchItems[0]]}),/Повторяющиеся/);
  await assert.rejects(store.exportForm(manager.id,1,{kind:'batch',items:[batchItems[0],{kind:'matrix',id:x.personB}]}),/недоступна/);
  await assert.rejects(store.exportForm(worker.id,1,{kind:'batch',items:batchItems}),/недоступна/);
  await assert.rejects(store.exportForm(worker.id,1,{kind:'matrix',appendix:null,id:finalMatrix.id}),/недоступна/);
  await assert.rejects(store.exportForm(otherEditor.id,1,{kind:'journal',appendix:null,id:newTraining.id}),/недоступна/);
  await assert.rejects(store.exportForm(admin.id,1,{kind:'matrix',appendix:null,id:finalMatrix.id}),/недоступна/);

  // Import previews are side-effect free and commit requires an unchanged,
  // signed, account-bound preview of the same file and mapping.
  {
   const X=excelJS();
   const toFile=async records=>{const w=new X.Workbook(),sheet=w.addWorksheet('Импорт');records.forEach(row=>sheet.addRow(row));return Buffer.from(await w.xlsx.writeBuffer()).toString('base64')};
   const headers=['Табельный номер','ФИО','Код подразделения','Код профессии'];
   const req={type:'person',file:await toFile([headers,['QA-IMPORT-001','Учебный импорт','QA','QA-NEW-PROF']]),sheet:0,header_row:1};
   const inspected=await store.inspectDirectoryFile(manager.id,1,req);
   const mapping=Object.fromEntries(inspected.fields.filter(x=>x.col).map(x=>[x.key,x.col]));
   assert.equal(mapping.unit_id,3);assert.equal(mapping.profession_id,4);
   const input={...req,mapping,allow_updates:false};
   const count=store.listResources(manager.id,'person.read_directory').length;
   const preview=await store.previewDirectoryFile(manager.id,1,input);
   assert.equal(preview.counts.create,1);assert(preview.token);
   assert.equal(store.listResources(manager.id,'person.read_directory').length,count);
   await assert.rejects(store.previewDirectoryFile(otherEditor.id,1,input));
   const committed=await store.commitDirectoryFile(manager.id,1,{...input,token:preview.token});
   assert.equal(committed.counts.create,1);
   const created=store.listResources(manager.id,'person.read_directory').find(x=>x.employee_code==='QA-IMPORT-001');
   assert(created);assert.equal(store.listResources(manager.id,'person.read_directory').length,count+1);
   assert(store.listResources(manager.id,'employment.read').some(q=>q.person_id===created.id&&q.unit_id===x.f.unit&&q.profession_id===profession.id));
   await assert.rejects(store.commitDirectoryFile(manager.id,1,{...input,token:preview.token}));
   const duplicates=await store.previewDirectoryFile(manager.id,1,{...input,file:await toFile([headers,['QA-DUP','Первый','QA','QA-NEW-PROF'],['QA-DUP','Второй','QA','QA-NEW-PROF']])});
   assert(duplicates.counts.error>0);assert.equal(duplicates.token,null);
   const formula=await store.previewDirectoryFile(manager.id,1,{...input,file:await toFile([headers,['QA-FORMULA',{formula:'1+1',result:2},'QA','QA-NEW-PROF']])});
   assert(formula.counts.error>0);assert.equal(formula.token,null);
   const changed={...input,file:await toFile([headers,['QA-IMPORT-001','Учебный импорт изменён','QA','QA-NEW-PROF']])};
   assert((await store.previewDirectoryFile(manager.id,1,changed)).counts.error>0);
   const allowed={...changed,allow_updates:true},updated=await store.previewDirectoryFile(manager.id,1,allowed);
   assert.equal(updated.counts.update,1);assert(updated.token);
   await store.commitDirectoryFile(manager.id,1,{...allowed,token:updated.token});
   const movedFile=await store.previewDirectoryFile(manager.id,1,{...allowed,file:await toFile([headers,['QA-IMPORT-001','Учебный импорт изменён','QA-B','QA-NEW-PROF']])});
   assert(movedFile.counts.error>0);assert.equal(movedFile.token,null);
  }
  // All observations now enter through a real planned audit. Check
  // duplicate fact protection independently from request-id replay.
  {
   const rev=store.trainingDetail(manager.id,1,newTraining.id).rev;
   const dueOn=new Date(Date.parse(today+'T00:00:00Z')+37*86400000).toISOString().slice(0,10);
   const p=await store.createSchedule(manager.id,1,{type:'audit',source_id:newTraining.id,source_rev:rev,owner_id:x.f.actor,due_on:dueOn});
   const opt=store.plannedAuditOptions(manager.id,1,p.id),method=opt.method,assignment=opt.assignment;
   assert.equal(method.id,rc.id);assert.equal(method.criteria.length,20);
   const unused=assignment.sessions.find(s=>s.id!==auditInput.session_id&&s.id!==secondSession.id);assert(unused);
   const record={assignment_id:assignment.id,assignment_rev:assignment.rev,method_id:method.id,session_id:unused.id,observed_on:today,responses:method.criteria.map(q=>({criterion_id:q.id,value:1,note:''})),feedback:'Учебный назначенный аудит'};
   const request={schedule_id:p.id,expected_revision:p.rev,workplace_id:null,expected_draft_revision:0,audit:record,request_id:uuid()};
   const count=store.listResources(manager.id,'audit.read').length;
   await assert.rejects(store.submitPlannedAudit(otherEditor.id,1,request),/недоступен|полномоч|область/);
   await assert.rejects(store.submitPlannedAudit(manager.id,1,{...request,audit:{...record,assignment_rev:record.assignment_rev+1}}),/изменились/);
   await assert.rejects(store.submitPlannedAudit(manager.id,1,{...request,audit:{...record,session_id:uuid()}}),/фактическое наблюдение/);
   await assert.rejects(store.submitPlannedAudit(manager.id,1,{...request,audit:{...record,session_id:secondSession.id}}),/уже зарегистрировано/);
   assert.equal(store.calendarDetail(manager.id,1,p.id).state,'planned');
   assert.equal(store.listResources(manager.id,'audit.read').length,count);
   const saved=await store.submitPlannedAudit(manager.id,1,request);
   assert.equal(store.qualityDetail(manager.id,1,'audit',saved.audit_id).stats.yes,20);
   assert.equal(store.calendarDetail(manager.id,1,p.id).fact.id,saved.audit_id);
   assert.equal(store.listResources(manager.id,'audit.read').length,count+1);
   assert.equal((await store.submitPlannedAudit(manager.id,1,request)).duplicate,true);
   await assert.rejects(store.submitPlannedAudit(manager.id,1,{...request,audit:{...record,feedback:'Подмена'}}),/другим содержимым/);
   assert.equal(store.listResources(manager.id,'audit.read').length,count+1);
   assert.equal(typeof store.mobileOptions,'undefined');assert.equal(typeof store.commitMobile,'undefined');
  }
  // Assistant is a read-only projection, bound to the current scope.
  {
   const context={type:'audit',id:recordedAudit.id},local=store.assistantContext(manager.id,1,context);
   assert(local.checks.some(q=>q.id==='ctx_audit_no'&&q.count===1));
   assert(local.can_cloud);
   assert.throws(()=>store.assistantContext(otherEditor.id,1,context),/недоступен/);
   assert.throws(()=>store.assistantContext(worker.id,1,context),/недоступен/);
   const req={context,ids:['ctx_audit_no'],model:'yandexgpt-lite'};
   const payload=store.assistantRequest(manager.id,1,req);
   assert.equal(payload.model,'yandexgpt-lite');
   const outbound=JSON.stringify(payload);
   for(const forbidden of [recordedAudit.id,x.f.actor,x.f.mentor,x.f.trainee,'Учебное отклонение','Учебная обратная связь',today])assert(!outbound.includes(forbidden));
   assert.throws(()=>store.assistantRequest(manager.id,1,{...req,ids:['ctx_roi_period']}),/Сигналы изменились/);
   assert.throws(()=>store.assistantRequest(manager.id,1,{...req,context:{...context,prompt:'send names'}}),/Выберите/);
   const report=store.assistantContext(manager.id,1,{type:'report',kind:'analytics.read',scope,group:'all'});
   assert(report.metrics.length>0);assert(report.metrics.some(m=>m.id==='training_assigned'));
   assert.throws(()=>store.assistantContext(otherEditor.id,1,{type:'report',kind:'analytics.read',scope,group:'all'}),/Область помощника недоступна/);
  }
  const mentors=store.mentorWorkspace(manager.id,1);assert(mentors.items.some(p=>p.id===x.f.mentor&&p.can_card));
  assert(!mentors.items.some(p=>p.id===x.personB&&!p.roles.length&&!p.credentials&&!p.appointments&&!p.authorizations.length));
  // Final LC8.1: all original subject reports, same domain facts, restricted scope, immutable archive.
  {
  const reportOpts=store.subjectOptions(manager.id,1);
  assert.equal(reportOpts.reports.length,10);assert(!reportOpts.reports.some(r=>r.id==='preparation'));
  const reportScope={from:yesterday,to:today,unit_id:x.f.unit,person_id:'',shift_id:'',operation_id:'',revision_id:'',program_id:'',method_id:'',self_id:'',role:'all',state:'all',sop_kind:'sop_evaluation'};
  const reports={};
  for(const {id:kind} of reportOpts.reports){
   const options=store.subjectOptions(manager.id,1,kind);
   const method_id=kind==='audit'||kind==='comparison'?rc.id:kind==='self_eval'?sm.id:kind==='sop'?sopMethod.id:options.methods[0]?.id||'';
   const f={...reportScope,kind,method_id,self_id:kind==='comparison'?selfResult.id:''};
   const q=store.subjectReport(manager.id,1,f);
   assert.equal(q.scope.kind,kind);assert(Array.isArray(q.tables));assert(q.notes.length,kind);
   reports[kind]=q;
  }
  assert(reports.audit.tables.some(t=>t.items.some(r=>r.route?.id===recordedAudit.id)));
  assert(reports.self_eval.tables.some(t=>t.items.some(r=>r.route?.id===selfResult.id)));
  assert(reports.comparison.tables.some(t=>t.items.some(r=>r.route?.id===selfResult.id)));
  // App14 + the one working L1 form: each observation is an exact,
  // authorized source, including both nonbinary exceptions. Returned
  // attempts remain in personal history, never in the current comparison.
  const comparisonScope=reports.comparison.scope,comparisonOptions=store.subjectOptions(manager.id,1,'comparison');
  assert(comparisonOptions.selves.some(r=>r.id===selfResult.id));
  assert(!comparisonOptions.selves.some(r=>r.id===firstSelfSaved.fact_id));
  assert.throws(()=>store.subjectReport(manager.id,1,{...comparisonScope,self_id:firstSelfSaved.fact_id}));
  assert.throws(()=>store.subjectReport(otherEditor.id,1,comparisonScope));
  assert.throws(()=>store.subjectReport(worker.id,1,comparisonScope));
  const comparison=reports.comparison,unmapped=comparison.tables.find(t=>t.title==='Критерии без сопоставления с L1');
  assert.equal(unmapped.items.length,9);assert(unmapped.items.some(r=>r.cells[0]===4));
  const summaryRows=comparison.tables.filter(t=>t.title.endsWith(' · сопоставление')).flatMap(t=>t.items);
  assert(summaryRows.length>0&&summaryRows.every(r=>[5,7,8,9,11,15,16].includes(r.cells[0])));
  assert(summaryRows.some(r=>r.cells[0]===7&&r.cells[4]==='Частичное'));
  const evidence=comparison.tables.filter(t=>t.title.endsWith(' · основания по критериям')).flatMap(t=>t.items);
  const observed=evidence.find(r=>r.route?.id===recordedAudit.id&&r.cells[0]===5&&r.cells[2]===1);
  assert(observed);assert.equal(observed.cells[1],'Пока не могу оценить');assert.equal(observed.cells[5],'Нет');assert.equal(observed.cells[6],'Учебное отклонение');assert.equal(observed.cells[7],recordedAudit.id);assert.equal(observed.cells[4].slice(0,10),today);
  const exceptions=evidence.filter(r=>r.route?.id===complete.audit_id&&r.cells[0]===5);
  assert.equal(exceptions.length,20);
  assert.equal(exceptions.filter(r=>r.cells[5]==='Не наблюдалось').length,10);
  assert.equal(exceptions.filter(r=>r.cells[5]==='Не применимо').length,10);
  assert(exceptions.every(r=>r.cells[6].startsWith('QA причина исключения')));
  const absent=store.subjectReport(manager.id,1,{...comparisonScope,from:yesterday,to:yesterday});
  const noEvidence=absent.tables.find(t=>t.title==='Сопоставление без наблюдений');
  assert.equal(noEvidence.items.length,7);
  assert(noEvidence.items.every(r=>r.cells[5]===null&&r.cells[6]===null&&r.cells[7]===null&&r.cells[8]==='Нет бинарных наблюдений'));
  assert(noEvidence.items.some(r=>r.cells[0]===5&&r.cells[2]==='Пока не могу оценить'));
  console.log('LC95B_APP14_L1_EXACT_EVIDENCE_EXCEPTIONS_NO_OBSERVATIONS_RETURNED_AND_SCOPE_OK');
  assert(reports.sop.tables.some(t=>t.items.some(r=>r.route?.id===evaluation.id)));
  assert.throws(()=>store.subjectReport(worker.id,1,{...reportScope,kind:'audit',method_id:rc.id}));
  assert.throws(()=>store.subjectReport(otherEditor.id,1,{...reportScope,kind:'audit',method_id:rc.id}));
  const exportReport=await store.exportSubject(manager.id,1,{...reportScope,kind:'audit',method_id:rc.id});
  assert(exportReport.bytes.length>1000);assert.match(exportReport.filename,/\.xlsx$/);
  // Known non-empty facts from the same transactional fixture, independent
  // of whether the report panel happened to render.
  const sourceRow=(report,id)=>report.tables.flatMap(t=>t.items).find(r=>r.route?.id===id);
  assert.deepEqual(sourceRow(reports.audit,recordedAudit.id).cells.slice(-2),[19,20]);
  assert(sourceRow(reports.practical,practical.id),'Missing actual practical assessment');
  assert(!Object.hasOwn(reports,'preparation'));
  assert(sourceRow(reports.twi_effect,newTraining.id),'Missing completed assignment');
  assert.equal(sourceRow(reports.sop,evaluation.id).cells.at(-1),95);
  assert(reports.effect.tables.find(t=>t.title==='Деньги по валютам').items.some(r=>r.cells[0]==='RUB'&&r.cells.at(-1)===350),'Confirmed monetary fact differs');
  assert(sourceRow(reports.actions,economicTask.id)||reports.actions.tables.some(t=>t.items.length>0),'Missing action records');
  // Exercise all eleven reports on a 365-day synthetic slice and load every
  // generated workbook. Compare sheet titles, headers and every data cell
  // with the report's returned projection, including null versus zero.
  // This is export parity, not an independent LC7 numerical comparison.
  const yearFrom=new Date(Date.parse(today+'T00:00:00Z')-364*86400000).toISOString().slice(0,10);
  const X=excelJS(),normalize=v=>v===null||v===undefined||v===''?null:v;
  for(const [kind,short] of Object.entries(reports)){
   const request={...short.scope,from:yearFrom};
   const report=store.subjectReport(manager.id,1,request);
   const file=await store.exportSubject(manager.id,1,request),book=new X.Workbook();
   await book.xlsx.load(Buffer.from(file.bytes));
   assert.equal(book.worksheets.length,report.tables.length+1,kind);
   const info=book.getWorksheet('Основания');
   assert(info);assert.equal(info.getCell('A3').value,'Период');
   assert.equal(info.getCell('B3').value,yearFrom);assert.equal(info.getCell('C3').value,today);
   for(const [index,table] of report.tables.entries()){
    const sheet=book.worksheets[index+1];
    assert.equal(sheet.getRow(1).cellCount,table.headers.length,kind+' headers');
    for(const [col,header] of table.headers.entries())assert.equal(sheet.getCell(1,col+1).value,header,kind+' header');
    for(const [row,item] of table.items.entries())for(const [col,cell] of item.cells.entries()){
     assert.equal(normalize(sheet.getCell(row+2,col+1).value),normalize(cell),kind+' '+table.title+' row '+(row+1)+' col '+(col+1));
    }
   }
   assert.match(file.filename,/\.xlsx$/);
   if(kind==='frv'&&yearFrom<='2026-01-20'&&today>='2026-01-20'){
    const measured=sourceRow(report,frv.id);
    assert(measured,'Missing historical FRV source');assert.equal(measured.cells[4],12);
   }
  }
  const method=builtinRC1Method(),raw={schemaVersion:3,audits:[{id:'QA-RC1-ARCHIVE-001',date:today,instructor:{name:'Исторический инструктор'},trainer:{name:'Исторический ВТ'},trainee:{name:''},job:{name:'Историческая операция'},checklistVersion:method.id,responses:{[method.keys[0]]:{value:0.5,note:'Исходная оценка'},[method.keys[1]]:{value:0,note:''}},improvementComment:'Архивный факт'}],correctiveActions:[{id:'QA-HIST-ACTION',problem:'Историческое отклонение'}],auditCycles:[],auditChangeLog:[],mobileImportLog:[]};
  const before=store.historyList(manager.id,1,0).total;
  const preview=await store.previewHistory(manager.id,1,{raw,offset:0});
  assert.equal(preview.counts.ready,1);assert.equal(store.historyList(manager.id,1,0).total,before);
  await assert.rejects(store.previewHistory(otherEditor.id,1,{raw,offset:0}));
  const selected=[{id:preview.items[0].id,hash:preview.items[0].hash,mentor_id:x.f.mentor,auditor_id:x.f.actor,trainee_id:null,revision_id:null}];
  const payload={raw,token:preview.token,selected,metadata:[],archive_hash:preview.archive[0]?.hash??null};
  const accepted=await store.importHistory(manager.id,1,payload);assert.equal(accepted.imported,1);
  const history=store.historyList(manager.id,1,0);assert.equal(history.total,before+1);
  const historical=history.items.find(v=>v.source_id===raw.audits[0].id);assert(historical);
  const detail=store.historyDetail(manager.id,1,historical.id);
  assert.equal(detail.questions[0].value,0.5);assert.equal(detail.questions[1].value,0);
  assert.throws(()=>store.historyDetail(worker.id,1,historical.id));
  assert.throws(()=>store.qualityDetail(manager.id,1,'audit',historical.id));
  const again=await store.previewHistory(manager.id,1,{raw,offset:0});assert.equal(again.counts.duplicate,1);
  await assert.rejects(store.importHistory(manager.id,1,payload));
  const changed=structuredClone(raw);changed.audits[0].responses[method.keys[0]].value=1;
  assert.equal((await store.previewHistory(manager.id,1,{raw:changed,offset:0})).counts.conflict,1);
  }
  const card=store.personCard(manager.id,1,x.f.trainee);
  assert(card.sections.some(s=>s.action==='employment.read'));
  assert(card.sections.some(s=>s.action==='role_assignment.read'));
  assert(card.sections.some(s=>s.action==='roi.read'&&s.items.some(x=>x.id===effect.id&&x.can_detail)));
  assert(card.sections.some(s=>s.action==='assessment.read'&&s.items.some(r=>r.id===general.id&&r.can_detail)));
  assert(card.sections.find(s=>s.action==='training.read').items.some(r=>r.id===newTraining.id&&r.operation_name&&r.mentor_name&&r.sop_label));
  assert(card.can_calendar&&card.can_plan&&card.can_twi_report);
  const personalPlan=store.calendarWorkspace(manager.id,1,{mode:'plan',from:yesterday,to:today,person_id:x.f.trainee});assert(Array.isArray(personalPlan.items));
  assert(card.sections.find(s=>s.action==='matrix.read').items.some(r=>r.id===finalMatrix.id));
  const ownCard=store.personCard(worker.id,1,x.f.trainee);assert(!ownCard.sections.some(s=>s.action==='matrix.read'));
  assert.throws(()=>store.personCard(worker.id,1,x.personB),/недоступна/);
  const secondScope={...matrixQuery,unit_id:x.unitB},matrixPerson=x.personB;
  assert.equal(cellFor(matrixPerson,x.generalSkill,secondScope).assessment_state,'none');
  const expired=await competence(manager.id,'assessment.general',{...baseGeneral,person_id:matrixPerson,assessed_on:yesterday,valid_until:yesterday});
  const expiredCell=cellFor(matrixPerson,x.generalSkill,secondScope);
  assert.equal(expiredCell.assessment_state,'expired');assert.equal(expiredCell.actual,2);assert.equal(expiredCell.valid_until,yesterday);
  const na=await competence(manager.id,'assessment.general',{...baseGeneral,person_id:matrixPerson,previous_assessment_id:expired.id,observation_state:'not_applicable',level:null});
  assert.equal(cellFor(matrixPerson,x.generalSkill,secondScope).assessment_state,'not_applicable');
  assert.deepEqual(store.matrixAssessmentHistory(manager.id,1,matrixPerson,x.generalSkill,0).items.map(x=>x.state),['not_applicable','expired']);
  // Reference permission and the local matrix/assessment grant are separate.
  const scopedMatrixRole=(await store.createReference(admin.id,'business_role',{code:'LC81-MATRIX-LOCAL',name:'Локальная матрица'})).id;
  const refsRole=(await store.createReference(admin.id,'business_role',{code:'LC81-MATRIX-REFS',name:'Справочные требования'})).id;
  const localAssign=(await store.createReference(admin.id,'role_assignment',{person_id:x.personB,role_id:scopedMatrixRole,valid_from:'2020-01-01',valid_to:null})).id;
  const refAssign=(await store.createReference(admin.id,'role_assignment',{person_id:x.personB,role_id:refsRole,valid_from:'2020-01-01',valid_to:null})).id;
  await store.setPolicy(admin.id,{role_id:scopedMatrixRole,revision:0,permissions:['matrix.read','assessment.read','assessment.detail','org.read','person.read_basic']});
  await store.setPolicy(admin.id,{role_id:refsRole,revision:0,permissions:['skill.read','requirement.read']});
  await store.grant(admin.id,{account_id:otherEditor.id,assignment_id:localAssign,scope:{kind:'unit_tree',unit_id:x.unitB},valid_to:null});
  await store.grant(admin.id,{account_id:otherEditor.id,assignment_id:refAssign,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const localMatrix=store.matrixOverview(otherEditor.id,1,secondScope);
  assert(localMatrix.people.length>0&&localMatrix.people.every(p=>p.id!==x.f.trainee));
  assert.throws(()=>store.matrixAssessmentHistory(otherEditor.id,1,x.f.trainee,x.generalSkill,0),/недоступна/);
  const lr=localMatrix.people.findIndex(p=>p.id===matrixPerson),lc=localMatrix.skills.findIndex(s=>s.id===x.generalSkill);
  assert(lr>=0&&lc>=0);assert.equal(localMatrix.cells[lr][lc].restricted,true);
  assert.throws(()=>store.matrixAssessmentHistory(otherEditor.id,1,matrixPerson,x.generalSkill,0),/недоступна/);

 }finally{await store.close()}
 const backup=path.join(x.root,'backup'),restored=path.join(x.root,'restored');
 await copySecureCheckpoint(x.target,backup);await copySecureCheckpoint(backup,restored);
 assert.deepEqual(await fs.readFile(path.join(restored,'secure.lc81')),await fs.readFile(path.join(backup,'secure.lc81')));
 await assert.rejects(copySecureCheckpoint(x.target,restored));
 store=await openSecureQA({dataDir:restored});
 try{
  assert.equal(store.authenticate('worker@example.invalid',workerPass).id,worker.id);
  assert.equal(store.readResource(worker.id,'task.read',x.ownTask).state,'implemented');
  assert.equal(store.readResource(worker.id,'task.read',x.otherTask),null);
  assert.equal((await store.saveLibrary(manager.id,1,savedRequest)).id,savedDraft.id,'receipt survives restore');
  assert.equal(store.trainingDetail(manager.id,1,newTraining.id).qualification.level,2);
  const restoredAnnual=store.instructorAnnual(manager.id,1,{year:new Date().toISOString().slice(0,4),person_id:x.f.mentor,unit_id:x.f.unit}).items[0];
  assert.equal(restoredAnnual.required,3);assert.equal(restoredAnnual.confirmations[0].closure_reason,'QA закрытие периода');assert.equal(restoredAnnual.confirmations[0].rev,2);
  const archived=store.historyList(manager.id,1,0).items.find(v=>v.source_id==='QA-RC1-ARCHIVE-001');assert(archived);assert.equal(store.historyDetail(manager.id,1,archived.id).questions[0].value,0.5);
  assert.equal(store.matrixDetail(manager.id,1,finalMatrix.id).cells[0][0].actual,2);
  const imported=await store.openLibrary(manager.id,1,{kind:'sop',command:'save',operation_id:x.f.operation,id:fromFrv.id,revision_id:fromFrv.revision_id,origin_id:null,origin_revision:null});
  assert.equal(JSON.parse(imported.text).constructor.steps[0].frvSource.observedTimeSec,12);
 }finally{await store.close()}
 const privateCopy=await fs.readFile(path.join(restored,'secure.lc81'));
 const verified=openDb(SQL,new Uint8Array(privateCopy.subarray('LC81QA1\n'.length+65)),{upgrade:false});
 try{assert(one(verified,'SELECT study_id FROM sop_frv_origin WHERE revision_id=?',[fromFrv.revision_id]));assert(one(verified,'SELECT count(*) n FROM lc81_library_receipt').n>=5)}finally{verified.close()}
 const srcFile=path.join(restored,'documents',x.f.source.source.sha256+'.json');
 await fs.writeFile(srcFile,'corrupted');
 await assert.rejects(openSecureQA({dataDir:restored}));
 await assert.rejects(copySecureCheckpoint(restored,path.join(x.root,'broken-backup')));
 assert.equal(sha(await fs.readFile(path.join(x.source,PILOT_STATE))),x.sourceHash);
});

test('TWI03 R1–R6: shared plan, atomic JI, competence, rapid control, candidate evidence, rollout and journals',async t=>{
 const x=await synthetic(t,{twiR2:true,sameTrainingGroup:true}),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass});
 let store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'twi-manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const day=store.adminData(admin.id).clock.day,due=new Date(Date.parse(day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
  const aData=store.adminData(admin.id),instructorRole=aData.roles.find(r=>r.code==='INSTRUCTOR').id;
  const instructorAssignment=aData.assignments.find(r=>r.person_id===x.f.mentor&&r.role_id===instructorRole).id;
  const instructor=await store.createAccount(admin.id,{person_id:x.f.mentor,login:'twi-instructor',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:instructorRole,revision:0,permissions:['training.read','training.detail','training.stage','person.read_basic']});
  await store.grant(admin.id,{account_id:instructor.id,assignment_id:instructorAssignment,scope:{kind:'assigned'},valid_to:null});
  const headRole=(await store.createReference(admin.id,'business_role',{code:'TWI-PLAN-HEAD',name:'Руководитель согласования плана'})).id;
  const headAssignment=(await store.createReference(admin.id,'role_assignment',{person_id:x.f.other,role_id:headRole,valid_from:'2020-01-01',valid_to:null})).id;
  const head=await store.createAccount(admin.id,{person_id:x.f.other,login:'twi-head',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:headRole,revision:0,permissions:['training.read','training.detail','training.approve_head']});
  const localGrant=await store.grant(admin.id,{account_id:head.id,assignment_id:headAssignment,scope:{kind:'unit_tree',unit_id:x.unitB},valid_to:null});
  const workerPass=password(),worker=await store.createAccount(admin.id,{person_id:x.f.trainee,login:'twi-worker',password:workerPass,generate:false});
  await store.setPolicy(admin.id,{role_id:x.workerRole,revision:0,permissions:['person.read_basic','person.read_card','training.read','training.detail','training.confirm_participation','assessment.read','assessment.detail']});
  await store.grant(admin.id,{account_id:worker.id,assignment_id:x.workerAssignment,scope:{kind:'self'},valid_to:null});
  const create={operation_id:x.f.operation,trainee_id:x.f.trainee,authorization_id:x.f.auth,revision_id:x.revision.revision,skill_id:x.f.skill,scale_id:x.matrixScale,target_level:2,assigned_on:day,due_on:due,reason:'Учебный производственный план',variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development'};
  const options=store.trainingOptions(manager.id,1,x.f.operation);
  assert(options.people.some(p=>p.id===x.personB),'An active employee without a trainee role must be selectable');
  assert.equal(Object.keys(options.scenarios).length,4);
  await assert.rejects(store.createTraining(manager.id,1,{...create,scenario:'invented'}),/основание/i);
  await assert.rejects(store.createTraining(manager.id,1,{...create,scenario:'onboarding',direct_onboarding:false}),/самостоятельного назначения/);
  await assert.rejects(store.createTraining(manager.id,1,{...create,rapid_confirm:true}),/Оперативное согласование/);
  const first=await store.createTraining(manager.id,1,create),second=await store.createTraining(manager.id,1,{...create,trainee_id:x.personB,scenario:'rapid'});
  assert.equal(store.trainingDetail(manager.id,1,second.id).scenario,'rapid');
  await setupPlanOrg(store,admin,x,[x.f.trainee,x.personB]);
  const stalePlan=await store.createProductionPlan(manager.id,1,{title:'Версия до уточнения',from:day,to:due,rows:[{id:first.id,rev:first.rev}]});
  assert.equal(store.productionPlans(manager.id,1).plans.find(z=>z.id===stalePlan.id).votes.head.can,false);
  await assert.rejects(store.approveProductionPlan(manager.id,1,{id:stalePlan.id,kind:'head',note:'Нельзя раньше первого согласования'}),/Сначала требуется/);
  await store.approveProductionPlan(manager.id,1,{id:stalePlan.id,kind:'responsible',note:'Первоначально'});
  await store.changeTraining(manager.id,1,{id:first.id,expected_revision:first.rev,command:'reschedule',fields:{due_on:due,reason:'Уточнение плана'}});
  assert.equal(store.productionPlans(manager.id,1).plans.find(p=>p.id===stalePlan.id).status,'stale');
  // Staleness is disclosed only to a caller already authorized to see the plan.
  await assert.rejects(store.approveProductionPlan(head.id,1,{id:stalePlan.id,kind:'head',note:'Чужой состав'}),e=>e?.status===404);
  await assert.rejects(store.approveProductionPlan(manager.id,1,{id:stalePlan.id,kind:'head',note:'Устаревший доступный состав'}),e=>e?.status===409&&/изменились/.test(e.message));
  const row=store.trainingDetail(manager.id,1,first.id),p=await store.createProductionPlan(manager.id,1,{title:'План двух сотрудников',from:day,to:due,rows:[{id:first.id,rev:row.rev},{id:second.id,rev:second.rev}]});
  assert.equal(store.productionPlans(head.id,1).plans.some(z=>z.id===p.id),false,'An out-of-scope plan must not disclose rows');
  assert.equal(store.productionPlans(worker.id,1).plans.some(z=>z.id===p.id),false);
  await assert.rejects(store.changeTraining(manager.id,1,{id:first.id,expected_revision:row.rev,command:'approve_responsible',fields:{note:'В обход общего плана'}}),/общий план/);
  await store.approveProductionPlan(manager.id,1,{id:p.id,kind:'responsible',note:'Согласован весь состав'});
  await assert.rejects(store.approveProductionPlan(manager.id,1,{id:p.id,kind:'head',note:'Второй голос тем же лицом'}),/разными/);
  await assert.rejects(store.approveProductionPlan(head.id,1,{id:p.id,kind:'head',note:'Недостаточная область'}),/недоступен/);
  assert(!store.trainingDetail(manager.id,1,first.id).approved&&!store.trainingDetail(manager.id,1,second.id).approved);
  await store.revoke(admin.id,localGrant.id);
  await store.grant(admin.id,{account_id:head.id,assignment_id:headAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const complete=await store.approveProductionPlan(head.id,1,{id:p.id,kind:'head',note:'Весь план согласован'});
  assert.equal(complete.status,'approved');
  assert(store.trainingDetail(manager.id,1,first.id).approved&&store.trainingDetail(manager.id,1,second.id).approved);
  const planFile=await store.exportForm(manager.id,1,{kind:'production_plan',appendix:null,id:p.id});
  const planBook=new (excelJS().Workbook)();await planBook.xlsx.load(planFile.bytes);
  const ps=planBook.getWorksheet('Согласованный план'),trace=planBook.getWorksheet('Основания строк');
  assert.equal(ps.getCell('A7').value,1);assert.equal(ps.getCell('A8').value,2);
  assert.match(ps.getCell('E7').text,/^2/);assert.match(ps.getCell('E8').text,/^2/);
  assert.deepEqual(new Set([trace.getCell('B2').text,trace.getCell('B3').text]),new Set([first.id,second.id]));
  await assert.rejects(store.exportForm(worker.id,1,{kind:'production_plan',appendix:null,id:p.id}),/недоступны/);
  await assert.rejects(store.exportForm(manager.id,1,{kind:'production_plan',appendix:null,id:stalePlan.id}),/недоступны/);
  const journalBook=async id=>{const file=await store.exportForm(manager.id,1,{kind:'production_journal',appendix:null,id});const b=new (excelJS().Workbook)();await b.xlsx.load(file.bytes);return b};
  const emptyJournal=await journalBook(p.id);assert.equal(emptyJournal.getWorksheet('План и реализация').getCell('F7').value,null);assert.equal(emptyJournal.getWorksheet('План и реализация').getCell('F8').value,null);
  await assert.rejects(store.exportForm(worker.id,1,{kind:'production_journal',appendix:null,id:p.id}),/недоступны/);
  await assert.rejects(store.exportForm(manager.id,1,{kind:'production_journal',appendix:null,id:stalePlan.id}),/недоступны/);
  // A report joins the existing records; it never manufactures training,
  // competence, permission to work or task completion.
  const rolloutRev=x.revision.revision;
  const makeStudy=async(phase,seconds,title,op=x.f.operation,finalize=true)=>{
   const raw={schemaVersion:'FRV-1.3',study:{studyId:'QA-ROLLOUT-'+uuid(),operationId:'Учебная операция',status:'Draft'},cycles:[{id:'c1',cycleNo:1,phase,observations:[{id:'o1',actionRaw:'Учебный замер',valueType:'VA',durationSec:seconds,standardCandidate:true}]}],standard:{outdated:false,steps:[{action:'Учебный замер',plannedTimeSec:seconds,sourceObservationIds:['o1'],keyMoment:'КМ',reason:'Причина',valueType:'VA'}]}};
   const v=await store.saveLibrary(manager.id,1,{request_id:uuid(),context:{kind:'frv',command:'create',id:null,revision_id:null,operation_id:op,origin_id:null,origin_revision:null},expected_revision:0,title,code:null,observed_at:day,text:JSON.stringify(raw)});
   if(finalize)await store.finalizeLibrary(manager.id,1,{id:v.id,expected_revision:v.rev,note:'QA'});
   return v.id;
  };
  const initialFrv=await makeStudy('baseline',20,'QA ФРВ до'),controlFrv=await makeStudy('improved',15,'QA ФРВ после'),draftFrv=await makeStudy('baseline',21,'QA ФРВ черновик',x.f.operation,false);
  const draftRollout={revision_id:rolloutRev,expected_version:0,task_id:x.instructorTask,baseline_id:initialFrv,control_id:null,trial_on:day,trial_reference:'QA: документ апробации',skill_id:x.f.skill,scale_id:x.matrixScale,roster:[{person_id:x.f.trainee,target_level:2},{person_id:x.personB,target_level:2}],roster_confirmed:true,roster_note:'QA полный состав двух исполнителей',change_reason:'QA внедрение'};
  assert(store.libraryCard(manager.id,1,rolloutRev).can_rollout);
  assert(store.rolloutDetail(manager.id,1,rolloutRev).options.people.some(x=>x.id===draftRollout.roster[1].person_id));
  assert.throws(()=>store.rolloutDetail(worker.id,1,rolloutRev),/недоступен/);
  await assert.rejects(store.saveRollout(worker.id,1,draftRollout),/полномочий/);
  await assert.rejects(store.saveRollout(manager.id,1,{...draftRollout,roster_confirmed:false}),/полный состав/);
  await assert.rejects(store.saveRollout(manager.id,1,{...draftRollout,baseline_id:draftFrv}),/недоступны/);
  await assert.rejects(store.saveRollout(manager.id,1,{...draftRollout,baseline_id:controlFrv}),/циклов «до»/);
  assert(store.rolloutDetail(manager.id,1,rolloutRev).options.tasks.some(t=>t.id===x.instructorTask));
  assert(!store.rolloutDetail(manager.id,1,rolloutRev).options.tasks.some(t=>t.id===x.ownTask));
  await assert.rejects(store.saveRollout(manager.id,1,{...draftRollout,task_id:x.ownTask}),/статус инструктора/);
  const savedRollout=await store.saveRollout(manager.id,1,draftRollout);
  assert.equal(savedRollout.version,1);
  const rolloutBook=async version=>{const file=await store.exportForm(manager.id,1,{kind:'rollout_report',id:rolloutRev,version});const b=new (excelJS().Workbook)();await b.xlsx.load(file.bytes);return b};
  const firstRolloutBook=await rolloutBook(1);
  assert.equal(firstRolloutBook.getWorksheet('Состав и текущие факты').rowCount,3);
  assert.equal(firstRolloutBook.getWorksheet('Решение руководителя').getCell('B2').text,'Решение не зарегистрировано');
  await assert.rejects(store.exportForm(worker.id,1,{kind:'rollout_report',id:rolloutRev,version:1}),/недоступен|недоступны/);
  await assert.rejects(store.exportForm(manager.id,1,{kind:'rollout_report',id:rolloutRev,version:999}),/недоступна/);
  const allForms=store.formsCatalog(manager.id,1).forms;
  assert.deepEqual(allForms.map(x=>x.id),Array.from({length:17},(_,i)=>i+1).filter(id=>![1,2,3,4,12,13,15,16,17].includes(id)));
  for(const appendix of [1,2,3,4,12,13,15,16,17])await assert.rejects(store.exportForm(manager.id,1,{kind:'blank',id:null,appendix}),/доступный бланк/);
  for(const form of allForms){
   const file=await store.exportForm(manager.id,1,{kind:'blank',id:null,appendix:form.id});assert(file.bytes.length>100,'Appendix '+form.id);
   {const book=new (excelJS().Workbook)();await book.xlsx.load(file.bytes);assert(book.worksheets.length,'Appendix '+form.id);if(form.id===6){assert(book.getWorksheet('План обучения'));assert(book.getWorksheet('План и реализация'));assert(!book.getWorksheet('План и реализация').getCell('F7').value);}}
  }
  const pendingRollout=store.rolloutDetail(manager.id,1,rolloutRev).report;
  assert.equal(pendingRollout.baseline.mean_seconds,20);assert(!pendingRollout.ready);
  assert.equal(pendingRollout.participants.filter(x=>x.ready).length,0);
  const acceptRequest={revision_id:rolloutRev,expected_version:1,roster_confirmed:true,quality:'QA контроль качества',report:'QA фактическое исполнение соответствует СОП'};
  await assert.rejects(store.acceptRollout(manager.id,1,acceptRequest),/не готов/);
  await assert.rejects(store.saveRollout(manager.id,1,draftRollout),/изменился/);
  const d=store.trainingDetail(manager.id,1,first.id),fact=stage_code=>({stage_code,held_at:day+'T08:00',duration_minutes:10,result:'completed',notes:'Учебный факт',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:stage_code==='support'?'assigned':stage_code.startsWith('follow')?'conforms':stage_code.startsWith('try')?'independent':'ready',step_position:null,next_action:'',summary:null}});
  await assert.rejects(store.recordInstructionProtocol(manager.id,1,{id:first.id,expected_revision:d.rev,facts:[fact('prepare')]}),/назначенный инструктор/);
  await assert.rejects(store.recordInstructionProtocol(instructor.id,1,{id:first.id,expected_revision:d.rev,facts:[fact('prepare'),fact('try1')]}),/предыдущий этап/);
  assert.equal(store.trainingDetail(manager.id,1,first.id).facts.length,0,'The earlier valid fact must roll back together with the bad one');
  assert.equal(store.trainingDetail(manager.id,1,first.id).rev,d.rev);
  await assert.rejects(store.recordInstructionProtocol(instructor.id,1,{id:first.id,expected_revision:d.rev,facts:[{...fact('prepare'),trainee_ack:true}]}),/за обучаемого/);
  const draft={id:first.id,expected_revision:d.rev,expected_draft_revision:0,facts:d.stages.map(s=>({stage_code:s.code,held_at:day+'T08:00',duration_minutes:10,observation:s.outcomes[0][0],notes:'Учебный факт',witness_id:null,step_position:null,next_action:''})),summary:{worked:'Показ и пробы выполнены',repeat:'Не требуется',next:'Наблюдение на рабочем месте'}};
  await assert.rejects(store.saveInstructionDraft(manager.id,1,draft),/назначенному инструктору/);
  const partial=await store.saveInstructionDraft(instructor.id,1,{...draft,facts:[{...draft.facts[0],held_at:'',duration_minutes:null,observation:''}]});
  assert.equal(store.trainingDetail(instructor.id,1,first.id).draft.rev,partial.rev);
  assert.equal(store.trainingDetail(worker.id,1,first.id).draft,null);
  assert.equal(store.trainingDetail(manager.id,1,first.id).facts.length,0);
  await assert.rejects(store.recordInstructionProtocol(instructor.id,1,{id:first.id,expected_revision:d.rev,draft_revision:partial.rev}),/Заполните/);
  assert(store.trainingDetail(instructor.id,1,first.id).draft);
  const finalDraft=await store.saveInstructionDraft(instructor.id,1,{...draft,expected_draft_revision:partial.rev});
  await assert.rejects(store.saveInstructionDraft(instructor.id,1,{...draft,expected_draft_revision:partial.rev}),/изменились/);
  const protocol=await store.recordInstructionProtocol(instructor.id,1,{id:first.id,expected_revision:d.rev,draft_revision:finalDraft.rev});
  assert.equal(protocol.recorded,d.stages.length);assert.equal(store.trainingDetail(manager.id,1,first.id).state,'completed');
  const pending=store.trainingDetail(worker.id,1,first.id);
  assert.equal(pending.participation.pending.length,d.stages.length);assert(pending.cap.confirm_participation);assert.equal(pending.qualification,null);
  assert.equal(store.trainingDetail(instructor.id,1,first.id).draft,null);
  assert.deepEqual(pending.facts.map(f=>f.stage_code),draft.facts.map(f=>f.stage_code),'A same-time protocol must retain the exact sequence of its registered stages');
  assert.deepEqual(pending.facts.at(-1).protocol.summary,draft.summary);
  const confirm={id:first.id,expected_revision:pending.rev,command:'confirm_participation',fields:{fact_ids:pending.participation.pending,note:'Участвовал лично'}};
  await assert.rejects(store.changeTraining(instructor.id,1,confirm),/только сам обучаемый/);
  await assert.rejects(store.changeTraining(worker.id,1,{...confirm,fields:{...confirm.fields,fact_ids:[uuid()]}}),/недоступен/);
  const rawFacts=async()=>{const checkpoint=await fs.readFile(path.join(x.target,'secure.lc81')),db=openDb(SQL,new Uint8Array(checkpoint.subarray('LC81QA1\n'.length+65)),{upgrade:false});try{
   const facts=rows(db,'SELECT * FROM training_session WHERE assignment_id=? ORDER BY id',[first.id]);
   assert(facts.length&&facts.every(f=>f.trainee_ack===0));
   assert.throws(()=>db.run('UPDATE training_session SET trainee_ack=1 WHERE id=?',[facts[0].id]),/immutable training fact/);
   return facts;
  }finally{db.close()}};
  const originalFacts=await rawFacts();
  const firstAck={...confirm,fields:{...confirm.fields,fact_ids:[pending.participation.pending[0]]}};
  await store.changeTraining(worker.id,1,firstAck);
  const partialAck=store.trainingDetail(worker.id,1,first.id);
  assert.equal(partialAck.participation.confirmed,1);
  assert.equal(partialAck.participation.pending.length,d.stages.length-1);
  assert.equal(partialAck.facts.filter(f=>f.trainee_confirmed).length,1);
  await assert.rejects(store.changeTraining(worker.id,1,{...firstAck,expected_revision:partialAck.rev}),/уже подтверждено/);
  await store.changeTraining(worker.id,1,{...confirm,expected_revision:partialAck.rev,fields:{...confirm.fields,fact_ids:partialAck.participation.pending}});
  assert.deepEqual(await rawFacts(),originalFacts,'Independent participation must never modify original training_session rows');
  const acknowledged=store.trainingDetail(worker.id,1,first.id);
  const instructorHistory=store.trainingDetail(instructor.id,1,first.id);
  assert.equal(instructorHistory.state,'completed');assert.equal(instructorHistory.participation.pending.length,0);
  assert.equal(instructorHistory.cap.confirm_participation,false);
  assert.equal(acknowledged.participation.pending.length,0);assert(acknowledged.facts.every(f=>f.trainee_confirmed&&f.confirmed_at));assert.equal(acknowledged.qualification,null);assert.equal(acknowledged.state,'completed');
  await assert.rejects(store.changeTraining(worker.id,1,{...confirm,expected_revision:acknowledged.rev}),/уже подтверждено/);
  console.log('LC93_PROTOCOL_DRAFT_ACTUAL_FACTS_INDEPENDENT_PARTICIPATION_OK');
  const ready=store.trainingDetail(manager.id,1,first.id),method=ready.methods[0],evaluation={id:first.id,expected_revision:ready.rev,practical:{assessed_on:day,method_id:method.id,responses:method.criteria.map(q=>({criterion_id:q.id,value:1,note:''})),conclusion:'basic',feedback:'Учебная рекомендация'},qualification:{observation_state:'rated',level:2,valid_until:null,evidence:'Учебное наблюдение'}};
  await assert.rejects(store.recordAssessmentResult(manager.id,1,{...evaluation,qualification:{...evaluation.qualification,level:999}}),/Уровень/);
  assert.equal(store.trainingDetail(manager.id,1,first.id).practical,null);
  assert.equal(store.trainingDetail(manager.id,1,first.id).rev,ready.rev);
  await assert.rejects(store.recordAssessmentResult(worker.id,1,evaluation),/собственное/);
  const assessed=await store.recordAssessmentResult(manager.id,1,evaluation);
  assert(assessed.practical_id&&assessed.qualification_id);
  const done=store.trainingDetail(manager.id,1,first.id);
  assert.equal(done.qualification.level,2);assert.equal(done.admission,'Нет решения');assert(done.verification.every(v=>v.result===null));
  // Existing real permission-to-work safeguards must not be bypassed.
  await assert.rejects(store.changeTraining(manager.id,1,{id:first.id,expected_revision:done.rev,command:'admit',fields:{decided_on:day,valid_until:null,decision:'granted',evidence:'Без проверки',feedback:'Учебный отказ'}}),/проверки ОТ и теории/);
  const own=store.personCard(worker.id,1,x.f.trainee);
  assert(own.own_competences.some(c=>c.actual===2&&c.assessment_id===assessed.qualification_id));
  assert.equal(store.personCard(manager.id,1,x.f.trainee).own_competences,null);
  assert.throws(()=>store.personCard(worker.id,1,x.personB),/недоступна/);
  assert.throws(()=>store.listResources(worker.id,'matrix.read'),/Раздел недоступен/);

  await assert.rejects(store.changeTraining(manager.id,1,{id:first.id,expected_revision:done.rev,command:'verify_source',fields:{kind:'safety',source_id:uuid(),applicability:'Без связанного комплекта',feedback:'QA'}}),/команд|недоступ|полномоч|Неверн/i);
  const sd=store.trainingDetail(manager.id,1,second.id);
  await store.recordInstructionProtocol(instructor.id,1,{id:second.id,expected_revision:sd.rev,facts:sd.stages.map(s=>fact(s.code))});
  const rd=store.trainingDetail(manager.id,1,second.id);
  const re={...evaluation,id:second.id,expected_revision:rd.rev};
  const samples=[12,13,14].map(seconds=>({seconds,quality_ok:true,time_ok:true}));
  const control={samples,note:'QA: сравнение качества и времени с СОП'};
  await assert.rejects(store.recordAssessmentResult(manager.id,1,re),/контроль качества и времени/);
  await assert.rejects(store.recordAssessmentResult(manager.id,1,{...re,practical:{...re.practical,rapid_control:{...control,samples:samples.slice(0,2)}}}),/3–5/);
  const negative={...control,samples:[{...samples[0],quality_ok:false},...samples.slice(1)]};
  await assert.rejects(store.recordAssessmentResult(manager.id,1,{...re,practical:{...re.practical,rapid_control:negative}}),/отклонение/i);
  await assert.rejects(store.recordAssessmentResult(manager.id,1,{...re,practical:{...re.practical,conclusion:'not_meet',rapid_control:negative}}),/самостоятельную/);
  assert.equal(store.trainingDetail(manager.id,1,second.id).practical,null);
  assert.equal(store.trainingDetail(manager.id,1,second.id).rev,rd.rev);
  await store.recordAssessmentResult(manager.id,1,{...re,practical:{...re.practical,rapid_control:control}});
  assert.deepEqual(store.trainingDetail(manager.id,1,second.id).rapid_control,control);
  assert.equal(store.trainingDetail(manager.id,1,second.id).admission,'Нет решения');
  const actualJournal=await journalBook(p.id),js=actualJournal.getWorksheet('План и реализация'),jd=actualJournal.getWorksheet('Назначения и факты');
  assert.equal(js.getCell('F7').text,day);assert.equal(js.getCell('F8').text,day);
  const duration=v=>v instanceof Date?(v.getTime()-Date.UTC(1899,11,30))/86400000:Number(v);
  assert(Math.abs(duration(js.getCell('H7').value)+duration(js.getCell('H8').value)-(d.stages.length+sd.stages.length)*10/1440)<1e-8);
  assert(!js.getCell('I7').value&&!js.getCell('J7').value);assert.equal(jd.rowCount,1+d.stages.length+sd.stages.length);
  const ackColumn=Array.from({length:jd.rowCount-1},(_,i)=>jd.getCell(i+2,12).text);
  assert.equal(ackColumn.filter(v=>v==='Да').length,d.stages.length);
  assert.equal(ackColumn.filter(v=>v==='Ожидается').length,sd.stages.length);
  const journal=store.journalWorkspace(manager.id,1,{from:day,to:day,q:'',offset:0});
  assert.equal(journal.items.filter(v=>v.assignment_id===first.id&&v.trainee_confirmed).length,d.stages.length);
  assert.equal(journal.items.filter(v=>v.assignment_id===second.id&&v.trainee_confirmed).length,0);
  const combinedFile=await store.exportForm(manager.id,1,{kind:'production_combined',appendix:null,id:p.id}),combinedBook=new (excelJS().Workbook)();await combinedBook.xlsx.load(combinedFile.bytes);
  assert(combinedBook.getWorksheet('Согласованный план'));assert(combinedBook.getWorksheet('Основания строк'));
  const cs=combinedBook.getWorksheet('План и реализация'),cd=combinedBook.getWorksheet('Назначения и факты');
  assert.equal(cs.getCell('F7').text,day);assert.equal(cs.getCell('F8').text,day);assert(!cs.getCell('I7').value&&!cs.getCell('J7').value);assert.equal(cd.rowCount,jd.rowCount);
  await assert.rejects(store.exportForm(worker.id,1,{kind:'production_combined',appendix:null,id:p.id}),/недоступны/);
  const beforeAccept=store.rolloutDetail(manager.id,1,rolloutRev).report;
  assert.equal(beforeAccept.participants.filter(x=>x.ready).length,2);
  assert(!beforeAccept.ready&&beforeAccept.blockers.some(x=>x.includes('ФРВ')));
  const updatedRollout=await store.saveRollout(manager.id,1,{...draftRollout,expected_version:1,control_id:controlFrv,change_reason:'QA контрольные замеры'});
  assert.equal(updatedRollout.version,2);
  const readyRollout=store.rolloutDetail(manager.id,1,rolloutRev).report;
  assert(readyRollout.ready&&readyRollout.can_accept);assert.equal(readyRollout.control.mean_seconds,15);
  await assert.rejects(store.acceptRollout(manager.id,1,acceptRequest),/изменился/);
  const acceptance=await store.acceptRollout(manager.id,1,{...acceptRequest,expected_version:2});
  assert(acceptance.accepted);
  const acceptedRollout=store.rolloutDetail(manager.id,1,rolloutRev);
  assert(acceptedRollout.report.acceptance.current);assert.equal(acceptedRollout.versions.length,2);
  const acceptedBook=await rolloutBook(2);
  assert.equal(acceptedBook.getWorksheet('Решение руководителя').getCell('B2').text,'Решение актуально');
  assert.equal(acceptedBook.getWorksheet('Факты на дату решения').rowCount,3);
  const archivedBook=await rolloutBook(1);
  assert.equal(archivedBook.getWorksheet('Решение руководителя').getCell('B2').text,'Решение не зарегистрировано');
  await assert.rejects(store.acceptRollout(manager.id,1,{...acceptRequest,expected_version:2}),/не готов/);
  assert.equal(store.trainingDetail(manager.id,1,first.id).admission,'Нет решения');
  assert.equal(store.taskDetail(manager.id,1,x.instructorTask).state,'open');
  const rv=await store.revisionChange(manager.id,1,x.f.doc.id,x.revision.revision);
  assert.equal(rv.same_work_content,false);
  const review={old_id:x.f.doc.id,new_id:x.revision.revision,expected_revision:0,decision:'editorial',reason:'QA проверка'};
  await assert.rejects(store.saveRevisionChange(manager.id,1,review),/рабочее содержание/);
  await store.saveRevisionChange(manager.id,1,{...review,decision:'retrain'});
  await assert.rejects(store.saveRevisionChange(manager.id,1,{...review,decision:'retrain'}),/изменились/);
  await assert.rejects(store.revisionChange(worker.id,1,x.f.doc.id,x.revision.revision),/недоступ|прав/);
  // Removed candidate/exam service must not be callable even by a site manager.
  for(const name of ['candidateOptions','candidateEvidence','recordCandidateEvidence','voidCandidateEvidence'])assert.equal(typeof store[name],'undefined',name);
  const expedited=await store.createTraining(manager.id,1,{...create,trainee_id:x.personB,scenario:'rapid',rapid_confirm:true});
  assert.equal(expedited.rapid_confirmed,true);
  const ed=store.trainingDetail(manager.id,1,expedited.id);
  assert.equal(ed.approved,false);assert(ed.pending_approvals.some(v=>v.kind==='responsible'));
  assert(!store.productionPlans(manager.id,1).candidates.some(z=>z.id===expedited.id));
  await assert.rejects(store.recordInstructionProtocol(instructor.id,1,{id:ed.id,expected_revision:ed.rev,facts:[fact('prepare')]}),/согласуйте/);
  await assert.rejects(store.changeTraining(manager.id,1,{id:ed.id,expected_revision:ed.rev,command:'approve_head',fields:{note:'QA'}}),/разными/);
  await store.changeTraining(head.id,1,{id:ed.id,expected_revision:ed.rev,command:'approve_head',fields:{note:'QA оперативное согласование'}});
  assert(store.trainingDetail(manager.id,1,ed.id).approved);
  // A rescheduled row may enter a new approved plan. The two journals
  // must partition real facts by approval revision, not by the date alone.
  const updateDue=async()=>{const q=store.trainingDetail(manager.id,1,ed.id);return store.changeTraining(manager.id,1,{id:ed.id,expected_revision:q.rev,command:'reschedule',fields:{due_on:due,reason:'QA новый состав'}})};
  const approveNewPlan=async title=>{const q=store.trainingDetail(manager.id,1,ed.id),np=await store.createProductionPlan(manager.id,1,{title,from:day,to:due,rows:[{id:ed.id,rev:q.rev}]});await store.approveProductionPlan(manager.id,1,{id:np.id,kind:'responsible',note:'QA'});await store.approveProductionPlan(head.id,1,{id:np.id,kind:'head',note:'QA'});return np.id};
  await updateDue();const oldJournalPlan=await approveNewPlan('Первая версия журнала');let qj=store.trainingDetail(manager.id,1,ed.id);
  await store.recordInstructionProtocol(instructor.id,1,{id:ed.id,expected_revision:qj.rev,facts:[fact(qj.next)]});
  await updateDue();const newJournalPlan=await approveNewPlan('Новая версия журнала');qj=store.trainingDetail(manager.id,1,ed.id);
  await store.recordInstructionProtocol(instructor.id,1,{id:ed.id,expected_revision:qj.rev,facts:[{...fact(qj.next),duration_minutes:15}]});
  const jo=(await journalBook(oldJournalPlan)).getWorksheet('Назначения и факты'),jn=(await journalBook(newJournalPlan)).getWorksheet('Назначения и факты');assert.equal(jo.rowCount,2);assert.equal(jn.rowCount,2);assert.equal(jo.getCell('I2').value,10);assert.equal(jn.getCell('I2').value,15);
  const staleRollout=store.rolloutDetail(manager.id,1,rolloutRev).report;
  assert(!staleRollout.acceptance.current&&staleRollout.blockers.length>0);
  const staleBook=await rolloutBook(2);assert.equal(staleBook.getWorksheet('Решение руководителя').getCell('B2').text,'Историческое решение; не текущая приёмка');assert.equal(staleBook.getWorksheet('Факты на дату решения').rowCount,3);
  const before=store.productionPlans(manager.id,1).plans.find(z=>z.id===p.id);
  await store.close();store=await openSecureQA({dataDir:x.target});
  assert.deepEqual(store.productionPlans(manager.id,1).plans.find(z=>z.id===p.id),before);
  assert.equal(store.personCard(worker.id,1,x.f.trainee).own_competences.find(c=>c.assessment_id===assessed.qualification_id).actual,2);
  assert.equal(store.trainingDetail(manager.id,1,second.id).scenario,'rapid');
  assert.deepEqual(store.trainingDetail(manager.id,1,second.id).rapid_control,control);
  for(const name of ['candidateOptions','candidateEvidence','recordCandidateEvidence','voidCandidateEvidence'])assert.equal(typeof store[name],'undefined',name);
  const reopenedRollout=store.rolloutDetail(manager.id,1,rolloutRev);
  assert.deepEqual(reopenedRollout.report,staleRollout);assert.equal(reopenedRollout.versions.length,2);
 }finally{await store.close()}
});

test('LC9.3A: canonical matrix candidate, unknown not zero, stale basis and duplicate prevention',async t=>{
 const x=await synthetic(t,{twiR2:true}),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass});
 const store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'lc93-manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const day=store.adminData(admin.id).clock.day,due=new Date(Date.parse(day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
  const worker=await store.createAccount(admin.id,{person_id:x.f.trainee,login:'lc93-worker',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:x.workerRole,revision:0,permissions:['person.read_basic','training.read','training.detail']});
  await store.grant(admin.id,{account_id:worker.id,assignment_id:x.workerAssignment,scope:{kind:'self'},valid_to:null});
  await store.competencyChange(manager.id,1,{command:'requirement.create',fields:{profession_id:x.f.profession,skill_id:x.f.skill,scale_id:x.matrixScale,required_level:3,criticality:'important',valid_from:day,valid_to:null}});
  const list=()=>store.matrixTrainingCandidates(manager.id,1,x.f.unit,0);
  const d=list(),row=d.items.find(r=>r.trainee_id===x.f.other&&r.skill_id===x.f.skill);
  assert(row,'The active employee without a qualification is a candidate');
  assert.equal(row.actual,null);assert.equal(row.target_level,3);assert.equal(row.revision_id,x.revision.revision);
  assert(!d.items.some(r=>r.trainee_id===x.f.trainee&&r.skill_id===x.f.skill),'Existing active assignment is not duplicated');
  assert.throws(()=>store.matrixTrainingCandidates(worker.id,1,null,0),/недоступен/);
  const request={operation_id:row.operation_id,trainee_id:row.trainee_id,authorization_id:x.f.auth,revision_id:row.revision_id,skill_id:row.skill_id,scale_id:row.scale_id,target_level:row.target_level,assigned_on:day,due_on:due,reason:row.reason,variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development',matrix_basis:row.basis};
  await assert.rejects(store.createTraining(manager.id,1,{...request,target_level:2}),/Основание матрицы/);
  await assert.rejects(store.createTraining(manager.id,1,{...request,matrix_basis:{...row.basis,requirement_rev:row.basis.requirement_rev+1}}),/Основание матрицы/);
  const created=await store.createTraining(manager.id,1,request);
  assert(store.productionPlans(manager.id,1).blocked.some(z=>z.id===created.id));
  await setupPlanOrg(store,admin,x,[x.f.other]);
  assert(store.productionPlans(manager.id,1).candidates.some(z=>z.id===created.id));
  assert(!list().items.some(r=>r.trainee_id===row.trainee_id&&r.skill_id===row.skill_id));
  await assert.rejects(store.createTraining(manager.id,1,request),/Основание матрицы/);
  assert.equal(store.trainingDetail(manager.id,1,created.id).approved,false);
  console.log('LC93_MATRIX_CANDIDATE_CURRENT_BASIS_NO_DUPLICATE_NATIVE_PLAN_OK');
 }finally{await store.close()}
});

test('LC9.4E-F: confirmed monthly needs, native atomic batch, exact basis and XLSX slice',async t=>{
 const x=await synthetic(t,{twiR2:true,lc93Plan:true}),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass,siteTimeZone:'UTC'});
 let store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'lc94e-manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const day=store.adminData(admin.id).clock.day,month=day.slice(0,7),unit_id=x.f.unit,scope={unit_id,month},due=new Date(Date.parse(day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
  const worker=await store.createAccount(admin.id,{person_id:x.f.trainee,login:'lc94e-worker',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:x.workerRole,revision:0,permissions:['person.read_basic','matrix.read']});
  await store.grant(admin.id,{account_id:worker.id,assignment_id:x.workerAssignment,scope:{kind:'self'},valid_to:null});
  await store.competencyChange(manager.id,1,{command:'requirement.create',fields:{profession_id:x.f.profession,skill_id:x.f.skill,scale_id:x.matrixScale,required_level:3,criticality:'important',valid_from:day,valid_to:null}});
  await store.prepareMatrixPeriod(manager.id,1,{...scope,scale_id:x.matrixScale});
  const get=()=>store.matrixPeriods(manager.id,1,unit_id,month);
  await store.editMatrixPeriod(manager.id,1,{...scope,expected_revision:get().period.rev,keys:[x.f.skill+':'+x.f.doc.entity_id,x.generalSkill+':null'],reason:'QA конкретный перечень'});
  const mentorEmployment=store.lc9OrgLinks(admin.id,1).employment.find(e=>e.person_id===x.f.mentor&&e.valid_from<=day&&(!e.valid_to||e.valid_to>=day));
  assert(mentorEmployment);
  await store.lc9ChangeOrgLinks(admin.id,1,{command:'assign_place',employment_id:mentorEmployment.id,workplace_id:x.f.workplace,valid_from:day,valid_to:null,note:'QA закреплено место'});
  await store.changeMatrixPeriodRule(manager.id,1,{...scope,key:x.generalSkill+':null',selector_kind:'profession',selector_id:x.f.profession,expected_revision:0,mode:'exclude',reason:'QA общий навык вне профиля'});
  await store.changeMatrixPeriodRule(manager.id,1,{...scope,key:x.f.skill+':'+x.f.doc.entity_id,selector_kind:'workplace',selector_id:x.f.workplace,expected_revision:0,mode:'exclude',reason:'QA конфликт с действующей целью'});
  const draft=get();assert(draft.draft.can_confirm);
  const confirmed=await store.confirmMatrixPeriod(manager.id,1,{...scope,expected_revision:draft.period.rev,token:draft.draft.token}),id=confirmed.matrix_id;
  assert.throws(()=>store.monthlyMatrixNeeds(worker.id,1,id),/недоступны/);
  const list=()=>store.monthlyMatrixNeeds(manager.id,1,id),initial=list();
  assert(initial.counts.assigned>0);assert(initial.items.some(r=>r.trainee_id===x.f.trainee&&r.status==='assigned'));
  assert(initial.counts.excluded>0);assert(initial.items.every(r=>r.skill_id!==x.generalSkill));
  assert(initial.items.some(r=>r.trainee_id===x.f.mentor&&r.status==='conflict'));
  const ready=initial.items.filter(r=>r.status==='ready'&&[x.f.other,x.daily].includes(r.trainee_id));
  assert.equal(ready.length,2);assert(ready.every(r=>r.actual===null&&r.need===null&&r.target_level===3&&r.basis.matrix_id===id&&r.revision_id===x.revision.revision));
  const requests=ready.map(row=>({operation_id:row.operation_id,trainee_id:row.trainee_id,authorization_id:x.f.auth,revision_id:row.revision_id,skill_id:row.skill_id,scale_id:row.scale_id,target_level:row.target_level,assigned_on:day,due_on:due,reason:row.reason,variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development',matrix_basis:row.basis}));
  const count=()=>store.listResources(manager.id,'training.read').length,before=count();
  await assert.rejects(store.createMonthlyMatrixBatch(worker.id,1,{inputs:requests}),/недоступны/);
  await assert.rejects(store.createMonthlyMatrixBatch(manager.id,1,{inputs:[requests[0],requests[0]]}),/уникальных/);
  await assert.rejects(store.createMonthlyMatrixBatch(manager.id,1,{inputs:[requests[0],{...requests[1],matrix_basis:{...requests[1].matrix_basis,token:'0'.repeat(64)}}]}),/Основание месячной матрицы/);
  assert.equal(count(),before);assert.equal(list().counts.ready,initial.counts.ready);
  await assert.rejects(store.createMonthlyMatrixBatch(manager.id,1,{inputs:[requests[0],{...requests[1],target_level:2}]}),/Основание месячной матрицы/);
  assert.equal(count(),before);
  const created=await store.createMonthlyMatrixBatch(manager.id,1,{inputs:requests});assert.equal(created.items.length,2);assert.equal(count(),before+2);
  assert(ready.every(r=>list().items.some(z=>z.trainee_id===r.trainee_id&&z.status==='assigned')));
  await assert.rejects(store.createMonthlyMatrixBatch(manager.id,1,{inputs:requests}),/Основание месячной матрицы/);
  await setupPlanOrg(store,admin,x,[x.f.other]);
  const planned=store.productionPlans(manager.id,1).candidates.find(r=>r.id===created.items[ready.findIndex(r=>r.trainee_id===x.f.other)].id);
  assert(planned);const plan=await store.createProductionPlan(manager.id,1,{title:'QA из месячного листа',from:day,to:due,rows:[{id:planned.id,rev:planned.rev}]});assert.equal(plan.status,'draft');
  assert.equal(store.trainingDetail(manager.id,1,planned.id).approved,false);
  const own=store.scopedMatrix(manager.id,1,{kind:'self',grant_id:null,id});assert.equal(own.roster.length,1);assert(own.export_token);
  const ownRequest={kind:'matrix_scoped',scope_kind:'self',grant_id:null,id,token:own.export_token},ownBook=new (excelJS().Workbook)();await ownBook.xlsx.load((await store.exportForm(manager.id,1,ownRequest)).bytes);
  assert.equal(ownBook.getWorksheet('Исходный срез').rowCount,2);assert.equal(ownBook.getWorksheet('Матрица компетенций').getCell('B7').text,own.roster[0].name);assert(ownBook.getWorksheet('Основание разреза'));
  const workerOwn=store.scopedMatrix(worker.id,1,{kind:'self',grant_id:null,id});assert.equal(workerOwn.export_token,null);
  await assert.rejects(store.exportForm(worker.id,1,{...ownRequest,token:'0'.repeat(64)}),/Выгрузка разреза недоступна/);
  await assert.rejects(store.exportForm(manager.id,1,{...ownRequest,token:'0'.repeat(64)}),/Разрез изменился/);
  const slice=store.matrixDetail(manager.id,1,id,{person_id:x.f.other});
  assert(slice.slice_export_token);
  const file=await store.exportForm(manager.id,1,{kind:'matrix_slice',id,person_id:x.f.other,shift_id:null,token:slice.slice_export_token});
  const book=new (excelJS().Workbook)();await book.xlsx.load(file.bytes);
  assert.equal(book.getWorksheet('Исходный срез').rowCount,2);assert.equal(book.getWorksheet('Матрица компетенций').getCell('B7').text,slice.roster[0].name);assert(book.getWorksheet('Основание разреза'));
  const shiftView=store.matrixDetail(manager.id,1,id,{shift_id:x.f.shift});
  assert(shiftView.slice_export_token);
  const shiftBook=new (excelJS().Workbook)();await shiftBook.xlsx.load((await store.exportForm(manager.id,1,{kind:'matrix_slice',id,person_id:null,shift_id:x.f.shift,token:shiftView.slice_export_token})).bytes);
  assert.equal(shiftBook.getWorksheet('Исходный срез').rowCount,shiftView.roster.length+1);
  await assert.rejects(store.exportForm(worker.id,1,{kind:'matrix_slice',id,person_id:x.f.other,shift_id:null,token:slice.slice_export_token}),/недоступна/);
  await assert.rejects(store.exportForm(manager.id,1,{kind:'matrix_slice',id,person_id:x.f.other,shift_id:null,token:'0'.repeat(64)}),/Разрез изменился/);
  const checkpoint=await fs.readFile(path.join(x.target,'secure.lc81')),db=openDb(SQL,new Uint8Array(checkpoint.subarray('LC81QA1\n'.length+65)),{upgrade:false});
  try{for(const t of created.items){const b=JSON.parse(one(db,'SELECT basis_json FROM lc81_training_matrix_basis WHERE assignment_id=?',[t.id]).basis_json);assert.equal(b.matrix_id,id);assert.equal(b.target_level,3);assert.equal(b.actual,null);assert(b.requirement_id)}}finally{db.close()}
  await store.close();store=await openSecureQA({dataDir:x.target});
  assert.equal(count(),before+2);assert(list().counts.assigned>=initial.counts.assigned+2);
  console.log('LC94E_MONTHLY_NEEDS_ATOMIC_NATIVE_BATCH_PLAN_AND_SLICE_OK');
 }finally{await store.close()}
});

test('LC9.3B: external instructor authority without certificate/order, explicit role, direct onboarding and revocation',async t=>{
 const x=await synthetic(t,{twiR2:true}),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass});
 let store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'lc93b-manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const day=store.adminData(admin.id).clock.day,due=new Date(Date.parse(day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
  const fields={person_id:x.f.other,operation_id:x.f.operation,valid_from:day,valid_to:null,external_basis:'QA: подтверждено вне портала уполномоченным руководителем'};
  const register=f=>store.changeMentor(manager.id,1,{kind:'authorization',command:'register',id:null,expected_revision:0,fields:f});
  await assert.rejects(register({...fields,person_id:x.f.actor}),/Самоназначение/);
  await assert.rejects(register(fields),/явная роль инструктора/);
  const instructorRole=store.adminData(admin.id).roles.find(r=>r.code==='INSTRUCTOR').id;
  await store.createReference(admin.id,'role_assignment',{person_id:x.f.other,role_id:instructorRole,valid_from:day,valid_to:null});
  assert(store.mentorOptions(manager.id,1,'authorization').external_people.some(p=>p.id===x.f.other));
  assert(!store.trainingOptions(manager.id,1,x.f.operation).mentors.some(p=>p.person_id===x.f.other));
  await assert.rejects(register({...fields,external_basis:''}),/внешнее основание/);
  const auth=await register(fields);
  await assert.rejects(register(fields),/пересекающееся/);
  assert(store.trainingOptions(manager.id,1,x.f.operation).mentors.some(p=>p.id===auth.id&&p.person_id===x.f.other));
  const req={operation_id:x.f.operation,trainee_id:x.f.mentor,authorization_id:auth.id,revision_id:x.revision.revision,skill_id:x.f.skill,scale_id:x.matrixScale,target_level:2,assigned_on:day,due_on:due,reason:'QA обычное TWI',variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'onboarding',direct_onboarding:true};
  await assert.rejects(store.createTraining(manager.id,1,{...req,trainee_id:x.f.other}),/различаться/);
  await assert.rejects(store.createTraining(manager.id,1,{...req,direct_onboarding:false}),/Обычное TWI/);
  const created=await store.createTraining(manager.id,1,req);
  assert.equal(store.trainingDetail(manager.id,1,created.id).scenario,'onboarding');
  assert.equal(store.trainingDetail(manager.id,1,created.id).approved,false);
  // A registered external basis is replayed from the native event, not
  // a fake credential or order, and remains valid after checkpoint reopen.
  await store.close();store=await openSecureQA({dataDir:x.target});
  assert(store.trainingOptions(manager.id,1,x.f.operation).mentors.some(p=>p.id===auth.id));
  await store.changeMentor(manager.id,1,{kind:'authorization',command:'revoke',id:auth.id,expected_revision:auth.rev,fields:{reason:'QA: внешнее полномочие отозвано'}});
  assert(!store.trainingOptions(manager.id,1,x.f.operation).mentors.some(p=>p.id===auth.id));
  assert.equal(store.trainingDetail(manager.id,1,created.id).scenario,'onboarding');
  await assert.rejects(store.createTraining(manager.id,1,{...req,trainee_id:x.f.trainee}),/действующим правом|инструктора/);
  console.log('LC93_EXTERNAL_INSTRUCTOR_NO_DOCUMENTS_DIRECT_ONBOARDING_REVOKE_OK');
 }finally{await store.close()}
});

test('LC9.3C1: native lesson schedule separate from deadline, scoped calendar, transfer, notices and history',async t=>{
 const x=await synthetic(t,{twiR2:true}),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass});
 let store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'lc93c-manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const day=store.adminData(admin.id).clock.day,plus=n=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10),due=plus(30);
  const worker=await store.createAccount(admin.id,{person_id:x.f.trainee,login:'lc93c-worker',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:x.workerRole,revision:0,permissions:['person.read_basic','training.read','training.detail','training.confirm_participation','plan.read','calendar.read']});
  await store.grant(admin.id,{account_id:worker.id,assignment_id:x.workerAssignment,scope:{kind:'self'},valid_to:null});
  const data=store.adminData(admin.id),instructorRole=data.roles.find(r=>r.code==='INSTRUCTOR').id,instructorAssignment=data.assignments.find(r=>r.person_id===x.f.mentor&&r.role_id===instructorRole).id;
  const instructor=await store.createAccount(admin.id,{person_id:x.f.mentor,login:'lc93c-instructor',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:instructorRole,revision:0,permissions:['training.read','training.detail','training.stage','person.read_basic','calendar.read','plan.read']});
  const instructorGrant=await store.grant(admin.id,{account_id:instructor.id,assignment_id:instructorAssignment,scope:{kind:'assigned'},valid_to:null});
  await store.grant(admin.id,{account_id:instructor.id,assignment_id:instructorAssignment,scope:{kind:'self'},valid_to:null});
  const headRole=(await store.createReference(admin.id,'business_role',{code:'LC93C-HEAD',name:'QA руководитель'})).id,headAssignment=(await store.createReference(admin.id,'role_assignment',{person_id:x.f.other,role_id:headRole,valid_from:'2020-01-01',valid_to:null})).id;
  const head=await store.createAccount(admin.id,{person_id:x.f.other,login:'lc93c-head',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:headRole,revision:0,permissions:['training.read','training.detail','training.approve_head']});
  await store.grant(admin.id,{account_id:head.id,assignment_id:headAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const req={operation_id:x.f.operation,trainee_id:x.f.trainee,authorization_id:x.f.auth,revision_id:x.revision.revision,skill_id:x.f.skill,scale_id:x.matrixScale,target_level:2,assigned_on:day,due_on:due,reason:'QA расписание TWI',variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development'};
  const created=await store.createTraining(manager.id,1,req),id=created.id;
  const detail=()=>store.trainingDetail(manager.id,1,id),cmd=(actor,command,fields,rev=detail().rev)=>store.changeTraining(actor.id,1,{id,expected_revision:rev,command,fields});
  const fields={scheduled_on:plus(3),scheduled_time:'09:15',reason:'QA время занятия'};
  await assert.rejects(cmd(manager,'schedule_lesson',fields),/согласованного/);
  await setupPlanOrg(store,admin,x,[x.f.trainee]);
  const plan=await store.createProductionPlan(manager.id,1,{title:'QA общий план',from:day,to:due,rows:[{id,rev:detail().rev}]});
  await store.approveProductionPlan(manager.id,1,{id:plan.id,kind:'responsible',note:'QA'});
  await store.approveProductionPlan(head.id,1,{id:plan.id,kind:'head',note:'QA'});
  assert.equal(detail().lesson,null);
  await assert.rejects(cmd(worker,'schedule_lesson',fields),/собственное/);
  await assert.rejects(cmd(instructor,'schedule_lesson',fields),/полномочий/);
  await assert.rejects(cmd(manager,'schedule_lesson',{...fields,scheduled_on:plus(31)}),/пределах/);
  await assert.rejects(cmd(manager,'schedule_lesson',{...fields,scheduled_time:'25:00'}),/дату, время/);
  const before=detail().rev;
  await cmd(manager,'schedule_lesson',fields);
  const initial=detail();
  assert.equal(initial.rev,before+1);assert(initial.approved);assert.equal(initial.due_on,due);assert.equal(initial.lesson.date,plus(3));assert.equal(initial.lesson.time,'09:15');assert.equal(initial.facts.length,0);
  assert.equal(store.productionPlans(manager.id,1).plans.find(p=>p.id===plan.id).status,'approved');
  const calendar=(actor,from,to,mode='plan')=>store.calendarWorkspace(actor.id,1,{mode,from,to}).items.filter(q=>q.route?.id===id);
  for(const actor of [worker,instructor]){
   const items=calendar(actor,day,plus(4));assert.equal(items.length,1);assert.equal(items[0].key,'lesson:'+id);assert.equal(items[0].time,'09:15');
   const full=calendar(actor,day,due);assert.equal(full.length,2);assert(full.some(q=>q.key==='training:'+id&&q.date===due));
   const notice=store.notificationFeed(actor.id,1,{limit:50}).items.find(n=>n.kind==='training_changed'&&n.route.id===id);assert(notice?.pending);assert.equal(notice.due_on,plus(3));
  }
  await assert.rejects(cmd(manager,'schedule_lesson',{...fields,scheduled_on:plus(5)},before),/Назначение изменилось/);
  await cmd(manager,'schedule_lesson',{...fields,scheduled_on:plus(5),scheduled_time:null,reason:'QA перенос'});
  assert.equal(calendar(worker,plus(3),plus(3),'calendar').length,0);
  assert.equal(calendar(worker,plus(5),plus(5),'calendar')[0].date,plus(5));
  assert.equal(detail().lesson_history.length,2);
  await store.close();store=await openSecureQA({dataDir:x.target});
  assert.equal(detail().lesson.date,plus(5));
  await cmd(manager,'schedule_lesson',{scheduled_on:null,scheduled_time:null,reason:'QA дата снята'});
  assert.equal(detail().lesson,null);assert.equal(detail().due_on,due);assert(detail().approved);
  assert.equal(calendar(worker,day,due).length,1);
  await cmd(manager,'schedule_lesson',fields);
  await cmd(manager,'reschedule',{due_on:plus(25),reason:'QA новый срок требует согласования'});
  assert.equal(detail().lesson,null);assert.equal(detail().approved,false);assert.equal(detail().due_on,plus(25));
  assert(detail().lesson_history.some(h=>h.command==='reschedule'));
  console.log('LC93_LESSON_NATIVE_SCHEDULE_CALENDAR_NOTICE_HISTORY_OK');
  const second=await store.createProductionPlan(manager.id,1,{title:'QA сопровождение',from:day,to:plus(25),rows:[{id,rev:detail().rev}]});
  await store.approveProductionPlan(manager.id,1,{id:second.id,kind:'responsible',note:'QA'});await store.approveProductionPlan(head.id,1,{id:second.id,kind:'head',note:'QA'});
  const fact=(stage_code,observation,step_position=null,next_action='')=>({stage_code,held_at:day+'T08:00',duration_minutes:5,result:['ready','independent','assigned','conforms'].includes(observation)?'completed':'incomplete',notes:'QA наблюдение TWI',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation,step_position,next_action,summary:null}});
  const beforeSupport=detail(),schedule=(stage_code,scheduled_on,reason='QA дата')=>({stage_code,scheduled_on,scheduled_time:null,reason});
  await assert.rejects(cmd(instructor,'schedule_observation',schedule('follow1',plus(3))),/после выдачи/);
  await assert.rejects(cmd(instructor,'add_observation',{scheduled_on:plus(3),scheduled_time:null,reason:'QA до выдачи'}),/после выдачи/);
  await assert.rejects(store.createTraining(manager.id,1,{...req,retraining_source_id:id,reason:'QA преждевременный повтор'}),/завершённого исходного инструктажа/);
  const initialFacts=beforeSupport.stages.filter(s=>s.phase!=='followup').map(s=>fact(s.code,s.outcomes[0][0]));
  await store.recordInstructionProtocol(instructor.id,1,{id,expected_revision:beforeSupport.rev,facts:initialFacts});
  assert.equal(detail().support.started_on,day);assert.equal(detail().observations.length,2);
  assert(detail().observations.every(v=>v.pending&&!v.scheduled_on));
  assert.equal(detail().qualification,null);
  await assert.rejects(cmd(manager,'schedule_observation',schedule('follow1',plus(3))),/назначенный инструктор/);
  await assert.rejects(cmd(worker,'schedule_observation',schedule('follow1',plus(3))),/собственное/);
  await cmd(instructor,'schedule_observation',schedule('follow1',plus(3)));
  await cmd(instructor,'schedule_observation',schedule('follow2',plus(7)));
  const firstKey='observation:'+id+':follow1',secondKey='observation:'+id+':follow2';
  for(const actor of [worker,instructor]){
   assert(calendar(actor,day,plus(8)).some(v=>v.key===firstKey&&v.date===plus(3)));
   assert(calendar(actor,day,plus(8)).some(v=>v.key===secondKey&&v.date===plus(7)));
  }
  await cmd(instructor,'schedule_observation',schedule('follow1',plus(5),'QA перенос наблюдения'));
  assert(!calendar(worker,plus(3),plus(3),'calendar').some(v=>v.key===firstKey));
  assert(calendar(worker,plus(5),plus(5),'calendar').some(v=>v.key===firstKey));
  assert.equal(detail().due_on,plus(25));
  assert(detail().approved);
  const notices=()=>store.notificationFeed(worker.id,1,{limit:50}).items.filter(v=>v.kind==='training_observation'&&v.route.id===id);
  assert(notices().some(v=>v.pending&&v.due_on===plus(5)));assert(notices().some(v=>v.pending&&v.due_on===plus(7)));assert(!notices().some(v=>v.pending&&v.due_on===plus(3)));
  const action=calendar(worker,day,plus(8)).find(v=>v.key==='participation:'+id);assert(action?.pending&&!action.overdue);
  await cmd(instructor,'stage',fact('follow1','not_observed',null,'Наблюдать при следующем выполнении'));
  assert.equal(detail().observations[0].not_observed,1);assert(detail().observations[0].pending);
  assert.equal(detail().next,'follow1');
  await cmd(instructor,'stage',fact('follow1','needs_help',1,'Повторить первый шаг'));
  assert(detail().observations[0].needs_help);assert.equal(detail().next,'follow1');
  await cmd(instructor,'schedule_observation',schedule('follow1',day,'QA наблюдение сегодня'));
  await cmd(instructor,'stage',fact('follow1','conforms'));
  assert(detail().observations[0].done);assert.equal(detail().observations[0].attempts,3);
  assert.equal(detail().observations[0].last_outcome,'conforms');
  assert.deepEqual(detail().facts.filter(f=>f.stage_code==='follow1').map(f=>f.protocol.observation),['not_observed','needs_help','conforms']);
  assert(!notices().some(v=>v.pending&&v.due_on===day));
  await assert.rejects(cmd(instructor,'schedule_observation',schedule('follow1',plus(8))),/открытым/);
  await cmd(instructor,'schedule_observation',schedule('follow2',day,'QA второй контроль'));
  await cmd(instructor,'stage',fact('follow2','conforms'));
  assert.equal(detail().state,'completed');assert.equal(detail().support.done,2);assert.equal(detail().qualification,null);
  const extra={scheduled_on:plus(4),scheduled_time:'10:00',reason:'QA дополнительная отработка'};
  await assert.rejects(cmd(manager,'add_observation',extra),/назначенный инструктор/);
  await assert.rejects(cmd(worker,'add_observation',extra),/собственное/);
  await assert.rejects(cmd(instructor,'add_observation',{...extra,scheduled_on:null,scheduled_time:null}),/дату наблюдения/);
  const completedBefore=detail();
  assert(store.trainingDetail(instructor.id,1,id).cap.add_observation);
  await cmd(instructor,'add_observation',extra);
  const added=detail(),ek='observation:'+id+':extra1';
  assert.equal(added.state,'completed');assert(added.complete);assert.deepEqual(added.support,completedBefore.support);
  assert.deepEqual(added.facts,completedBefore.facts);assert.equal(added.observations.length,3);
  assert(added.observations[2].additional&&added.observations[2].pending);
  const ownActivity=(actor,role,from=day,to=day)=>store.calendarWorkspace(actor.id,1,{mode:'plan',from,to}).training_roles[role];
  const evidence=(view,key)=>view.items.filter(v=>v.values[key]>0);
  const verifyTotals=view=>{for(const group of view.groups)for(const [key] of group.metrics)assert.equal(view.totals[key],view.items.reduce((n,v)=>n+v.values[key],0),key)};
  const learnerNow=ownActivity(worker,'learning'),teacherNow=ownActivity(instructor,'teaching');
  for(const view of [learnerNow,teacherNow]){
   verifyTotals(view);
   const item=view.items.find(v=>v.id===id);
   assert(item&&item.route?.id===id);
   assert.equal(item.values.observation_open,1,'Extra observation remains an action after mandatory completion');
   assert.equal(item.values.due_assigned,0,'Current action outside selected deadline cohort');
   assert.equal(item.values.participation_wait,1);
   assert(evidence(view,'observation_open').some(v=>v.id===id));
   assert(item.actions.some(v=>v.stage==='extra1'&&v.date===plus(4)));
  }
  assert.equal(ownActivity(worker,'teaching'),null,'A learner does not obtain an instructor workspace');
  assert(!ownActivity(instructor,'learning').items.some(v=>v.id===id),'Own study and assigned teaching are separate');
  for(const actor of [worker,instructor])assert(calendar(actor,day,plus(8)).some(v=>v.key===ek&&v.date===plus(4)));
  assert(notices().some(v=>v.pending&&v.due_on===plus(4)));
  await cmd(instructor,'schedule_observation',schedule('extra1',plus(6),'QA перенос дополнительного'));
  assert(!calendar(worker,plus(4),plus(4),'calendar').some(v=>v.key===ek));
  assert(calendar(worker,plus(6),plus(6),'calendar').some(v=>v.key===ek));
  await cmd(instructor,'stage',fact('extra1','not_observed',null,'QA повторить наблюдение'));
  assert(detail().observations[2].pending);assert.equal(detail().state,'completed');
  await cmd(instructor,'schedule_observation',schedule('extra1',day,'QA дополнительное сегодня'));
  await cmd(instructor,'stage',fact('extra1','conforms'));
  assert.equal(detail().state,'completed');assert.equal(detail().support.required,2);assert.equal(detail().support.done,2);
  assert(detail().observations[2].done);assert.equal(detail().observations[2].attempts,2);assert.equal(detail().qualification,null);
  assert.deepEqual(detail().facts.slice(0,completedBefore.facts.length),completedBefore.facts);
  await assert.rejects(cmd(instructor,'stage',fact('extra1','conforms')),/закрытое дополнительное/);
  const factPeriod={unit_id:null,group:'all',from:day,to:day,page:0,revision_id:req.revision_id,instructor_id:x.f.mentor,method:'classic'};
  const actual=store.productionOverview(manager.id,1,{...factPeriod,basis:'actual'}),ar=actual.items.find(v=>v.id===id);
  assert(ar,'Facts must be found even if the assignment deadline is outside the period');
  assert.equal(ar.actual_instructions,1);assert.equal(ar.actual_attempts,initialFacts.length+6);assert.equal(ar.actual_minutes,5*ar.actual_attempts);
  assert.equal(ar.support_on_time,1);assert.equal(ar.observations_closed,3);assert.equal(ar.observed_attempts,4);
  assert.equal(ar.conforming_attempts,3);assert.equal(ar.help_attempts,1);assert.equal(ar.missed_attempts,2);
  assert(ar.difficulties.includes('шаг 1'));
  const dashboard=store.centerWorkspace(manager.id,1,'center.read',{unit_id:x.f.unit,from:day,to:day}).training_activity;
  assert(dashboard,'Full unit access can open the training activity dashboard');
  verifyTotals(dashboard);
  const dashRow=dashboard.items.find(v=>v.id===id);
  assert(dashRow&&dashRow.group?.id.startsWith(x.f.unit+':'));
  for(const view of [dashboard,ownActivity(worker,'learning'),ownActivity(instructor,'teaching')]){
   verifyTotals(view);const item=view.items.find(v=>v.id===id);assert(item);
   for(const key of ['actual_instructions','actual_attempts','actual_minutes','support_on_time','observations_closed','observed_attempts','conforming_attempts','help_attempts','missed_attempts'])assert.equal(item.values[key],ar[key],key+' agrees with production overview');
   assert.equal(item.values.observation_open,0);assert.equal(item.values.repeat_practice,0);
   assert.equal(item.values.due_assigned,0);
  }
  assert(!store.productionOverview(manager.id,1,{...factPeriod,basis:'due'}).items.some(v=>v.id===id));
  assert.throws(()=>store.productionOverview(worker.id,1,{...factPeriod,basis:'actual'}),/недоступен/);
  assert.throws(()=>store.productionOverview(instructor.id,1,{...factPeriod,basis:'actual'}),/недоступен/);
  assert(actual.can_export);
  const actualFile=await store.exportForm(manager.id,1,{kind:'production_overview',filter:actual.filter,token:actual.token}),actualBook=new (excelJS().Workbook)();await actualBook.xlsx.load(actualFile.bytes);
  const sheet=actualBook.getWorksheet('Назначения'),ids=sheet.getColumn(actual.columns.length+1).values.slice(2);
  assert.deepEqual(ids,actual.items.map(v=>v.id));assert(actualBook.getWorksheet('Фильтры').getColumn(1).values.includes('Период по фактической дате'));
  assert(detail().repeat_context);
  assert.equal(store.trainingDetail(instructor.id,1,id).repeat_context,null);
  const repeatReq={...req,retraining_source_id:id,reason:'QA повтор по той же редакции'};
  await assert.rejects(store.createTraining(manager.id,1,{...repeatReq,trainee_id:x.f.other}),/Основание переобучения изменилось|недоступн|полномочий/);
  await assert.rejects(store.createTraining(worker.id,1,repeatReq),/недоступн|полномочий/);
  const again=await store.createTraining(manager.id,1,repeatReq);
  const repeatDetail=store.trainingDetail(manager.id,1,again.id);
  assert.equal(repeatDetail.retraining_source.id,id);assert.equal(repeatDetail.state,'planned');assert(!repeatDetail.approved);
  assert.equal(repeatDetail.facts.length,0);assert.equal(repeatDetail.qualification,null);
  assert(detail().retraining_children.some(v=>v.id===again.id));assert.equal(detail().repeat_context,null);
  await assert.rejects(store.createTraining(manager.id,1,repeatReq),/уже оформлено повторное обучение/);
  const dueCohort=store.productionOverview(manager.id,1,{...factPeriod,basis:'due',to:due});
  assert.equal(dueCohort.items.find(v=>v.id===id).observations,'2 / 2');
  assert.equal(dueCohort.items.find(v=>v.id===id).additional_observations,'1 / 1');
  assert.equal(dueCohort.items.find(v=>v.id===again.id).repeat,'Да');
  const ownDue=ownActivity(worker,'learning',day,due);
  assert.equal(ownDue.items.find(v=>v.id===again.id).values.due_repeat,1);
  assert.equal(ownDue.items.find(v=>v.id===id).values.required_done,2);
  assert.equal(ownDue.items.find(v=>v.id===id).values.extra_done,1);
  const pending=store.trainingDetail(worker.id,1,id).participation.pending;
  await cmd(worker,'confirm_participation',{fact_ids:pending,note:'QA личное участие'});
  assert(!calendar(worker,day,plus(8)).some(v=>v.key==='participation:'+id));
  assert.equal(ownActivity(worker,'learning').items.find(v=>v.id===id).values.participation_wait,0);
  assert.equal(ownActivity(instructor,'teaching').items.find(v=>v.id===id).values.participation_wait,0);
  await store.close();store=await openSecureQA({dataDir:x.target});
  assert.equal(detail().state,'completed');assert.equal(detail().observations[0].attempts,3);assert.equal(detail().observations[0].not_observed,1);
  assert.equal(detail().observations[0].last_outcome,'conforms');
  assert.deepEqual(detail().facts.filter(f=>f.stage_code==='follow1').map(f=>f.protocol.observation),['not_observed','needs_help','conforms']);
  assert.equal(detail().observations[0].scheduled_on,day);assert(detail().observation_history.some(v=>v.date===plus(5)));
  assert.equal(detail().participation.pending.length,0);
  assert.equal(detail().observations[2].last_outcome,'conforms');
  assert.equal(detail().support.required,2);assert.equal(detail().observations[2].attempts,2);
  assert.equal(store.trainingDetail(manager.id,1,again.id).retraining_source.id,id);
  assert.equal(store.trainingDetail(instructor.id,1,id).participation.pending.length,0);
  assert(store.notificationFeed(instructor.id,1,{limit:50}).items.some(v=>v.kind==='training_confirmed'&&v.route.id===id));
  await store.revoke(admin.id,instructorGrant.id);
  assert.throws(()=>store.trainingDetail(instructor.id,1,id),/Назначение недоступно/);
  assert(!store.notificationFeed(instructor.id,1,{limit:50}).items.some(v=>v.kind==='training_confirmed'&&v.route.id===id));
  console.log('LC93_FOLLOWUP_NATIVE_SCHEDULE_TRANSFER_MISSED_ATTEMPT_PARTICIPATION_OK');
  assert(!ownActivity(instructor,'teaching').items.some(v=>v.id===id),'Revocation removes the summary source as well as its card');
  console.log('LC93E2_ADDITIONAL_OBSERVATION_REPEAT_SOURCE_ACTUAL_PERIOD_XLSX_RESTART_OK');
  console.log('LC93E2B_PERSONAL_AND_DASHBOARD_NATIVE_DRILL_TOTALS_PERIOD_REVOKE_OK');
 }finally{await store.close()}
});

test('LC9.3C2A: one responsibility group, dated direct manager, no mixed shift/day and stale org snapshot',async t=>{
 const x=await synthetic(t,{twiR2:true,lc93Plan:true}),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass});
 let store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'lc93c2-manager',password:password(),generate:false});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.site},valid_to:null});
  const day=store.adminData(admin.id).clock.day,due=new Date(Date.parse(day+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
  const ref=(type,fields)=>store.createReference(admin.id,type,fields,1);
  const role=(await ref('business_role',{code:'LC93C2-HEAD',name:'QA руководитель подразделения'})).id,ra=(await ref('role_assignment',{person_id:x.f.other,role_id:role,valid_from:'2020-01-01',valid_to:null})).id;
  const head=await store.createAccount(admin.id,{person_id:x.f.other,login:'lc93c2-head',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:role,revision:0,permissions:['training.read','training.detail','training.approve_head','training.approve_responsible']});
  await store.grant(admin.id,{account_id:head.id,assignment_id:ra,scope:{kind:'unit_tree',unit_id:x.f.unit},valid_to:null});
  const org=f=>store.lc9ChangeOrgLinks(admin.id,1,{note:'QA явная оргсвязь',...f});
  const es=store.lc9OrgLinks(admin.id,1).employment;
  const employment=person=>es.find(e=>e.person_id===person&&e.valid_from<=day&&(!e.valid_to||e.valid_to>=day)).id;
  const traineeE=employment(x.f.trainee),dailyE=employment(x.daily),managerE=employment(x.f.actor),headE=employment(x.f.other);
  await org({command:'bind_shift',shift_id:x.f.shift,unit_id:x.f.unit,local_code:'QA-A',valid_from:'2020-01-01',valid_to:null});
  await org({command:'confirm_regime',employment_id:traineeE,mode:'shift'});
  await org({command:'confirm_regime',employment_id:dailyE,mode:'day_5_2'});
  const request={operation_id:x.f.operation,trainee_id:x.f.trainee,authorization_id:x.f.auth,revision_id:x.revision.revision,skill_id:x.f.skill,scale_id:x.matrixScale,target_level:2,assigned_on:day,due_on:due,reason:'QA сменный план',variant:'classic',method_config:{followups:2,segments:[],realShow:null,realTry:null,hazardous:false},plan_reviewed:true,scenario:'development'};
  const a=await store.createTraining(manager.id,1,request),b=await store.createTraining(manager.id,1,{...request,trainee_id:x.daily});
  const listing=()=>store.productionPlans(manager.id,1),row=id=>({id,rev:store.trainingDetail(manager.id,1,id).rev});
  // The missing-organisation case is also tested before setupPlanOrg above.
  assert(listing().blocked.some(x=>x.id===a.id&&/руководитель/.test(x.reason)));
  assert(!listing().candidates.some(x=>x.id===a.id));
  const report=(subject,manager)=>org({command:'assign_reporting',subject_employment_id:subject,manager_employment_id:manager,kind:'direct',valid_from:day,valid_to:null});
  const link=await report(traineeE,managerE);await report(dailyE,headE);
  const ca=listing().candidates.find(x=>x.id===a.id),cb=listing().candidates.find(x=>x.id===b.id);
  assert(ca&&cb);assert.notEqual(ca.scope.key,cb.scope.key);assert.equal(cb.scope.regime,'5/2');
  const make=rs=>store.createProductionPlan(manager.id,1,{title:'QA общий план',from:day,to:due,rows:rs});
  await assert.rejects(make([row(a.id),row(b.id)]),/одну группу/);
  const directVote=(actor,id,kind)=>store.changeTraining(actor.id,1,{id,expected_revision:row(id).rev,command:'approve_'+kind,fields:{note:'QA'}});
  await assert.rejects(directVote(manager,b.id,'responsible'),/организационной связи/);
  await assert.rejects(directVote(head,a.id,'head'),/Сначала требуется/);
  const p=await make([row(a.id)]),q=await make([row(b.id)]);
  const approve=(actor,id,kind)=>store.approveProductionPlan(actor.id,1,{id,kind,note:'QA'});
  assert.equal(listing().plans.find(x=>x.id===q.id).votes.responsible.can,false);
  await assert.rejects(approve(manager,q.id,'responsible'),/недоступно/);
  await assert.rejects(approve(head,p.id,'responsible'),/недоступно/);
  await approve(manager,p.id,'responsible');
  await org({command:'close',kind:'reporting',id:link.id,expected_revision:1,valid_to:day});
  assert.equal(listing().plans.find(x=>x.id===p.id).status,'stale');
  await assert.rejects(approve(head,p.id,'head'),/изменились/);
  const fresh=await make([row(a.id)]);
  await approve(manager,fresh.id,'responsible');await approve(head,fresh.id,'head');
  assert(store.trainingDetail(manager.id,1,a.id).approved);
  const total=listing().rollup.find(v=>v.from===day&&v.to===due);
  assert.equal(total.draft,1);assert.equal(total.approved,1);assert.equal(total.stale,1);assert.equal(total.assignments,2);
  await store.close();store=await openSecureQA({dataDir:x.target});
  assert.equal(listing().plans.find(x=>x.id===fresh.id).status,'approved');
  assert.equal(listing().plans.find(x=>x.id===p.id).status,'stale');
  console.log('LC93_GROUP_SCOPE_DIRECT_SIGNER_SNAPSHOT_ROLLUP_OK');
 }finally{await store.close()}
});


test('LC9.4C2: applicability resolves only actual dated employment and workplace links',()=>{
 const db=new SQL.Database(),day='2026-11-30';
 try{
  db.run(`CREATE TABLE person_assignment(id TEXT,person_id TEXT,unit_id TEXT,profession_id TEXT,valid_from TEXT,valid_to TEXT);
   CREATE TABLE lc9_matrix_rule_version(id TEXT,rule_id TEXT,unit_id TEXT,skill_id TEXT,document_id TEXT,selector_kind TEXT,selector_id TEXT,rev INTEGER,mode TEXT);
   CREATE TABLE lc9_place_assignment(employment_id TEXT,workplace_id TEXT,valid_from TEXT,valid_to TEXT);
   CREATE TABLE workplace(id TEXT,unit_id TEXT,archived INTEGER);
   CREATE TABLE operation(id TEXT,unit_id TEXT,workplace_id TEXT,archived INTEGER);
   CREATE TABLE document(id TEXT,operation_id TEXT);
   INSERT INTO workplace VALUES('w','u',0);
   INSERT INTO operation VALUES('o','u','w',0);
   INSERT INTO document VALUES('d','o');
   INSERT INTO lc9_matrix_rule_version VALUES('r1','r1','u','g',NULL,'profession','pr',1,'exclude'),('r2','r2','u','s','d','profession','pr',1,'exclude'),('r3','r3','u','s','d','workplace','w',1,'include'),('r4','r4','u','unused',NULL,'profession','pr',1,'exclude');`);
  for(const [id,p,u,pr,from,to] of [
   ['e1','current','u','pr','2020-01-01',null],['e2','boundary','u','pr',day,day],
   ['e3','expired','u','pr','2020-01-01','2026-11-29'],['e4','future','u','pr','2026-12-01',null],
   ['e5','foreign','other','pr','2020-01-01',null],['e6','ambiguous','u','pr','2020-01-01',null],
   ['e7','ambiguous','u','pr','2020-01-01',null],['e8','unknown','u',null,'2020-01-01',null]
  ])db.run('INSERT INTO person_assignment VALUES(?,?,?,?,?,?)',[id,p,u,pr,from,to]);
  db.run("INSERT INTO lc9_place_assignment VALUES('e1','w','2020-01-01',NULL),('e2','w','2020-01-01','2026-11-29'),('e5','w','2020-01-01',NULL)");
  const roster=['current','boundary','expired','future','foreign','ambiguous','unknown'].map(person_id=>({person_id}));
  const columns=[{skill_id:'g',document_id:null},{skill_id:'s',document_id:'d'}];
  assert.deepEqual(matrixRulePlan(db,'u',roster,columns,day),[
   {person_id:'current',skill_id:'g',decision:'exclude',rule_ids:['r1']},
   {person_id:'current',skill_id:'s',decision:'conflict',rule_ids:['r2','r3']},
   {person_id:'boundary',skill_id:'g',decision:'exclude',rule_ids:['r1']},
   {person_id:'boundary',skill_id:'s',decision:'exclude',rule_ids:['r2']}
  ]);
  assert.deepEqual(matrixRulePlan(db,'u',roster,[],day),[]);
 }finally{db.close()}
});
test('LC9.4B: one monthly draft, explicit review, stable native sheet, next-month preparation and restart',async t=>{
 const x=await synthetic(t),pass=password();
 await migratePilotCopy({source:x.source,target:x.target,siteId:x.site,adminRoleId:x.adminRole,managerRoleId:x.managerRole,password:pass,siteTimeZone:'UTC'});
 let store=await openSecureQA({dataDir:x.target});
 try{
  const admin=store.authenticate('admin',pass),managerPass=password(),manager=await store.createAccount(admin.id,{person_id:x.f.actor,login:'lc94b-manager',password:managerPass,generate:false});
  // The center manager is a site-wide role. Verify that rule, then use an
  // independent, explicitly scoped matrix coordinator for the unit test.
  await assert.rejects(store.grant(admin.id,{account_id:manager.id,assignment_id:x.managerAssignment,scope:{kind:'unit_tree',unit_id:x.f.unit},valid_to:null}),/Управляющий назначается на площадку/);
  const localRole=(await store.createReference(admin.id,'business_role',{code:'LC94B-MATRIX-COORDINATOR',name:'QA ответственный за матрицу участка'})).id;
  const localAssignment=(await store.createReference(admin.id,'role_assignment',{person_id:x.f.actor,role_id:localRole,valid_from:'2020-01-01',valid_to:null})).id;
  await store.setPolicy(admin.id,{role_id:localRole,revision:0,permissions:['org.read','person.read_basic','person.read_directory','matrix.read','matrix.detail','matrix.create','matrix.retire','scale.read','skill.read','operation.read','sop.read_effective','shift.read','workplace.read','profession.read','training.read','training.detail','development.read','development.detail','assessment.read','assessment.detail','person.create']});
  await store.grant(admin.id,{account_id:manager.id,assignment_id:localAssignment,scope:{kind:'unit_tree',unit_id:x.f.unit},valid_to:null});
  const worker=await store.createAccount(admin.id,{person_id:x.f.trainee,login:'lc94b-worker',password:password(),generate:false});
  await store.setPolicy(admin.id,{role_id:x.workerRole,revision:0,permissions:['person.read_basic','matrix.read']});
  await store.grant(admin.id,{account_id:worker.id,assignment_id:x.workerAssignment,scope:{kind:'self'},valid_to:null});
  const day=store.adminData(admin.id).clock.day,month=day.slice(0,7),next=monthBounds(month).next,unit_id=x.f.unit,scope={unit_id,month};
  assert.deepEqual(monthBounds('2028-02'),{start:'2028-02-01',end:'2028-02-29',next:'2028-03'});
  assert.equal(matrixPreparationStart('2026-12',3),'2026-11-26');
  const get=(m=month)=>store.matrixPeriods(manager.id,1,unit_id,m);
  const prepare=(m=month,scale=x.matrixScale)=>store.prepareMatrixPeriod(manager.id,1,{unit_id,month:m,scale_id:scale});
  // The actual enterprise calendar and accountable recipient use the same
  // protected monthly period. No extra task or training is created.
  const dueBefore=get(next).schedule.review_due,calendarInput={day:dueBefore,expected_revision:0,kind:'rest',reason:'QA утверждённый нерабочий день'};
  await assert.rejects(store.changeMatrixCalendar(manager.id,1,calendarInput),/администратора/);
  const cal=await store.changeMatrixCalendar(admin.id,1,calendarInput);
  assert.equal(cal.rev,1);assert(get(next).schedule.review_due>dueBefore);
  await assert.rejects(store.changeMatrixCalendar(admin.id,1,{...calendarInput,kind:'work'}),/изменена/);
  const calendar=store.matrixCalendar(manager.id,1,monthBounds(next).start,monthBounds(next).end);
  assert(!calendar.can_manage);assert.equal(calendar.days.find(x=>x.day===dueBefore).kind,'rest');
  assert.throws(()=>store.matrixCalendar(worker.id,1,monthBounds(next).start,monthBounds(next).end),/недоступен/);
  const ownerReq={unit_id,expected_revision:0,account_id:manager.id,reason:'QA назначен ответственный за участок'};
  await assert.rejects(store.changeMatrixResponsible(manager.id,1,{...ownerReq,account_id:worker.id}),/полномочий/);
  const owner=await store.changeMatrixResponsible(manager.id,1,ownerReq);
  assert.equal(owner.state,'assigned');assert.equal(owner.account_id,manager.id);
  await assert.rejects(store.changeMatrixResponsible(manager.id,1,{...ownerReq,account_id:null}),/изменён/);
  await store.setNotificationPolicy(admin.id,1,{expected_revision:0,approval:null,familiarization:null,training:null,sop_review:null,audit:null,task:null,credential:null,admission:null,matrix:90});
  const personalItems=()=>store.calendarWorkspace(manager.id,1,{mode:'plan',from:day,to:monthBounds(next).end,person_id:null}).items.filter(q=>q.route?.type==='matrix_period');
  const matrixNotices=(actor,id)=>store.notificationFeed(actor.id,1,{filter:'actions',limit:50}).items.filter(q=>q.kind==='matrix_period_due'&&q.route.id===id);
  const overview=store.matrixPeriods(manager.id,1);
  assert(overview.units.some(u=>u.id===unit_id));assert(!overview.units.some(u=>u.id===x.unitB));
  assert.throws(()=>store.matrixPeriods(manager.id,1,x.unitB,month),/недоступно/);
  await assert.rejects(store.prepareMatrixPeriod(worker.id,1,{unit_id,month,scale_id:x.matrixScale}),/недоступна/);
  const beforeTraining=store.listResources(manager.id,'training.read').map(r=>r.id).sort(),beforeMatrices=store.listResources(manager.id,'matrix.read').length;
  const drafts=await Promise.all([prepare(),prepare()]);
  assert.equal(drafts[0].id,drafts[1].id);assert.equal(drafts[0].rev,drafts[1].rev);
  let d=get();assert.equal(d.period.state,'draft');assert(!d.period.matrix_id);
  assert.equal(store.matrixPeriodById(manager.id,1,d.period.id).unit_id,unit_id);
  assert.throws(()=>store.matrixPeriodById(worker.id,1,d.period.id),/недоступен/);
  assert(personalItems().some(q=>q.route.id===d.period.id&&q.date===d.schedule.review_due));
  await store.runNotificationBackground();await store.runNotificationBackground();
  assert.equal(matrixNotices(manager,d.period.id).length,1);assert.equal(matrixNotices(worker,d.period.id).length,0);
  const notice=matrixNotices(manager,d.period.id)[0];assert.equal(notice.deliverable,false);
  assert.deepEqual(store.resolveNotification(manager.id,1,notice.id).route,{type:'matrix_period',id:d.period.id});
  assert(!d.draft.roster.some(r=>r.person_id===x.personB));
  assert.equal(new Set(d.draft.roster.map(r=>r.person_id)).size,d.draft.roster.length);
  assert.equal(store.listResources(manager.id,'matrix.read').length,beforeMatrices);
  const keys=[x.generalSkill+':null',x.f.skill+':'+x.f.doc.entity_id],oldRev=d.period.rev;
  // The reusable constructor uses actual employment/workplace links and
  // stores the ordered column identities, never matrix facts or people.
  const employee=store.lc9OrgLinks(admin.id,1).employment.find(e=>e.person_id===x.f.trainee&&e.valid_from<=day&&(!e.valid_to||e.valid_to>=day));
  assert(employee);
  const options=()=>store.matrixLayoutOptions(manager.id,1,unit_id,month);
  assert.equal(options().confirmed_workplace_people,0);
  await store.lc9ChangeOrgLinks(admin.id,1,{command:'assign_place',employment_id:employee.id,workplace_id:x.f.workplace,valid_from:day,valid_to:null,note:'QA закреплено рабочее место'});
  const constructor=options();assert.equal(constructor.confirmed_workplace_people,1);
  assert(constructor.workplaces.keys.includes(keys[1]));
  assert.equal(constructor.choices.find(c=>c.key===keys[1]).workplace_count,1);
  assert.equal(constructor.choices.find(c=>c.key===keys[0]).workplace_count,null);
  assert.equal(constructor.period_revision,oldRev);
  assert.throws(()=>store.matrixLayoutOptions(worker.id,1,unit_id,month),/недоступен/);
  assert.throws(()=>store.matrixLayoutOptions(manager.id,1,x.unitB,month),/недоступен/);
  const templateInput={...scope,id:null,expected_revision:0,name:'QA основной перечень',keys:[...keys].reverse(),reason:'QA шаблон'};
  await assert.rejects(store.saveMatrixLayout(worker.id,1,templateInput),/недоступен/);
  await assert.rejects(store.saveMatrixLayout(manager.id,1,{...templateInput,keys:[uuid()+':null']}),/недоступные/);
  const template=await store.saveMatrixLayout(manager.id,1,templateInput);
  assert.equal(template.rev,1);assert.deepEqual(template.keys,[...keys].reverse());assert(template.usable);
  await assert.rejects(store.saveMatrixLayout(manager.id,1,{...templateInput,name:'qa   основной перечень'}),/названием/);
  const templateV2=await store.saveMatrixLayout(manager.id,1,{...templateInput,id:template.id,expected_revision:1,keys,reason:'QA изменение порядка'});
  assert.equal(templateV2.id,template.id);assert.equal(templateV2.rev,2);assert.deepEqual(templateV2.keys,keys);
  assert.equal(options().templates.find(t=>t.id===template.id).history.length,2);
  assert.equal(get().period.rev,oldRev);
  assert.equal(store.listResources(manager.id,'matrix.read').length,beforeMatrices);
  const apply={...scope,expected_revision:oldRev,source:'template',source_id:template.id,source_revision:templateV2.rev,reason:'QA явное применение шаблона'};
  await assert.rejects(store.applyMatrixLayout(manager.id,1,{...apply,source_revision:1}),/Источник перечня изменён/);
  await store.applyMatrixLayout(manager.id,1,apply);
  const archive=await store.archiveMatrixLayout(manager.id,1,{...scope,id:template.id,expected_revision:templateV2.rev,reason:'QA архив шаблона'});
  assert.equal(archive.rev,3);assert.equal(archive.state,'archived');assert(!archive.usable);assert.deepEqual(archive.keys,[]);
  assert.deepEqual(get().draft.selected,keys);
  await assert.rejects(store.applyMatrixLayout(manager.id,1,{...apply,expected_revision:get().period.rev,source_revision:archive.rev}),/Источник перечня изменён/);
  assert.equal(options().templates.find(t=>t.id===template.id).history_count,3);
  await assert.rejects(store.editMatrixPeriod(manager.id,1,{...scope,expected_revision:oldRev,keys:[...keys].reverse(),reason:'Устаревший черновик'}),/изменён/);
  d=get();assert.deepEqual(d.draft.selected,keys);assert(d.period.manual);assert(d.draft.can_confirm);
  await assert.rejects(store.confirmMatrixPeriod(manager.id,1,{...scope,expected_revision:d.period.rev,token:'0'.repeat(64)}),/изменились/);
  // Applicability has its own immutable rules; only an explicit matrix
  // confirmation pins them. The original source facts are never edited.
  const ruleOptions=()=>store.matrixPeriodRuleOptions(manager.id,1,unit_id,month);
  assert(ruleOptions().professions.some(p=>p.id===x.f.profession));
  const rule={...scope,key:keys[0],selector_kind:'profession',selector_id:x.f.profession,expected_revision:0,mode:'exclude',reason:'QA общий навык вне рабочего профиля'};
  const byPlace={...scope,key:keys[1],selector_kind:'workplace',selector_id:x.f.workplace,expected_revision:0,mode:'include',reason:'QA операция рабочего места'};
  const opRule={...rule,key:keys[1],reason:'QA противоречивое правило профессии'};
  const stale={...scope,expected_revision:d.period.rev,token:d.draft.token};
  await assert.rejects(store.changeMatrixPeriodRule(worker.id,1,rule),/недоступен/);
  assert.throws(()=>store.matrixPeriodRuleOptions(worker.id,1,unit_id,month),/недоступен/);
  await assert.rejects(store.changeMatrixPeriodRule(manager.id,1,{...byPlace,selector_id:uuid()}),/недоступна/);
  const ruleSaved=await store.changeMatrixPeriodRule(manager.id,1,rule);assert.equal(ruleSaved.rev,1);
  await store.changeMatrixPeriodRule(manager.id,1,byPlace);
  await store.changeMatrixPeriodRule(manager.id,1,opRule);
  const registered=ruleOptions().rules;assert.equal(registered.length,3,'all three rule versions must persist');
  assert(registered.every(r=>r.rev===1));
  assert.equal(registered.find(r=>r.key===keys[0]).mode,'exclude');
  await assert.rejects(store.changeMatrixPeriodRule(manager.id,1,{...rule,mode:'include'}),/изменено/);
  const revised=get();
  assert.notEqual(revised.draft.token,stale.token,'rule revisions must invalidate an old review token independently of the visible values');
  assert(revised.draft.applicability.some(r=>r.person_id===x.f.trainee&&r.skill_id===x.generalSkill&&r.decision==='exclude'),'profession rule must resolve against actual employment');
  assert(revised.draft.applicability.some(r=>r.person_id===x.f.trainee&&r.skill_id===x.f.skill&&r.decision==='conflict'),'workplace and profession conflict must resolve against confirmed links');
  await assert.rejects(store.confirmMatrixPeriod(manager.id,1,stale),/изменились/);
  d=get();const ti=d.draft.roster.findIndex(r=>r.person_id===x.f.trainee);
  assert(ti>=0);assert.equal(d.draft.cells[ti][0].applicability,'exclude');assert.equal(d.draft.cells[ti][0].actual,null);
  assert.equal(d.draft.cells[ti][1].applicability,'conflict');
  const request={...scope,expected_revision:d.period.rev,token:d.draft.token};
  const confirmed=await store.confirmMatrixPeriod(manager.id,1,request);
  assert.equal(confirmed.state,'active');assert(confirmed.matrix_id);
  assert.equal(matrixNotices(manager,d.period.id).length,0);assert(!store.session(manager.id,1).workspace_actions.includes('plan.read')||!personalItems().some(q=>q.route.id===d.period.id));
  await assert.rejects(store.confirmMatrixPeriod(manager.id,1,request),/подтверждён/);
  const sheet=store.matrixDetail(manager.id,1,confirmed.matrix_id);
  assert.equal(sheet.monthly,month);assert.equal(sheet.shift_id,null);assert.equal(sheet.target_on,monthBounds(month).end);assert.equal(sheet.base_on,day);
  assert.deepEqual(sheet.columns.map(c=>c.skill_id+':'+c.document_id),keys);
  // Individual and shift slices use the same source ID and exact rows.
  const traineeIndex=sheet.roster.findIndex(r=>r.person_id===x.f.trainee);
  assert(traineeIndex>=0);
  assert.equal(sheet.cells[traineeIndex][0].applicability,'exclude');assert.equal(sheet.cells[traineeIndex][0].actual,null);
  assert.equal(sheet.cells[traineeIndex][1].applicability,'conflict');assert(sheet.totals.excluded>0);assert(sheet.totals.applicabilityConflicts>0);
  const ownParams={kind:'self',grant_id:null,id:null},ownList=store.scopedMatrix(worker.id,1,ownParams);
  assert(ownList.items.some(x=>x.id===sheet.id));assert(!ownList.items.some(x=>x.state==='draft'));
  const selfView=store.scopedMatrix(worker.id,1,{...ownParams,id:sheet.id});
  assert.equal(selfView.roster.length,1);assert.equal(selfView.roster[0].name,sheet.roster[traineeIndex].name);
  assert.deepEqual(selfView.totals,sheet.byPerson[traineeIndex]);assert.equal(selfView.cells[0][0].applicability,'exclude');
  assert(!Object.hasOwn(selfView.cells[0][0],'fact'));assert(!Object.hasOwn(selfView.cells[0][1],'training'));assert(!Object.hasOwn(selfView,'view'));
  assert.throws(()=>store.scopedMatrix(worker.id,1,{...ownParams,id:uuid()}),/недоступна/);
  assert.throws(()=>store.scopedMatrix(worker.id,1,{kind:'shift',grant_id:uuid(),id:sheet.id}),/Нет полномочий/);
  for(const old of [rule,opRule,byPlace])await store.changeMatrixPeriodRule(manager.id,1,{...old,expected_revision:1,mode:'default',reason:'QA возвращён стандартный расчёт'});
  assert.equal(store.matrixDetail(manager.id,1,sheet.id).cells[traineeIndex][0].applicability,'exclude','rules never rewrite an approved version');
  assert(get().revision.applicability_changed);assert(get().revision.can_confirm);
  const individual=store.matrixDetail(manager.id,1,sheet.id,{person_id:x.f.trainee});
  assert.equal(individual.id,sheet.id);assert.equal(individual.roster.length,1);assert.deepEqual(individual.cells[0],sheet.cells[traineeIndex]);
  assert.deepEqual(individual.totals,sheet.byPerson[traineeIndex]);assert.deepEqual(individual.forms,[]);
  assert(individual.view.filtered);assert.equal(individual.view.membership_basis,'current');
  assert.throws(()=>store.matrixDetail(manager.id,1,sheet.id,{person_id:x.personB}),/отсутствует/);
  assert.throws(()=>store.matrixDetail(worker.id,1,sheet.id,{person_id:x.f.trainee}),/недоступна/);
  const shift=sheet.view.shifts.find(s=>s.id===x.f.shift);
  assert(shift);const shiftView=store.matrixDetail(manager.id,1,sheet.id,{shift_id:shift.id});
  assert.equal(shiftView.roster.length,shift.count);assert.equal(shiftView.id,sheet.id);
  for(const [i,r] of shiftView.roster.entries())assert.deepEqual(shiftView.cells[i],sheet.cells[sheet.roster.findIndex(p=>p.person_id===r.person_id)]);
  assert.throws(()=>store.matrixPeriodCorrectionPreview(manager.id,1,{...scope,expected_revision:confirmed.rev}),/последняя закрытая версия/);
  assert.throws(()=>store.matrixPeriodCorrectionPreview(worker.id,1,{...scope,expected_revision:confirmed.rev}),/недоступна/);
  assert.equal((await prepare()).matrix_id,sheet.id);
  if(day<sheet.target_on)await assert.rejects(store.retireMatrix(manager.id,1,{id:sheet.id,expected_revision:sheet.rev,reason:'Слишком рано'}),/последнего дня/);
  await assert.rejects(store.saveMatrix(manager.id,1,{code:sheet.code,title:'Подмена',unit_id,scale_id:x.matrixScale,base_on:day,target_on:sheet.target_on,person_ids:sheet.roster.map(r=>r.person_id),columns:sheet.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})),previous_id:sheet.id,previous_rev:sheet.rev}),/месячный период/);
  // A live monthly revision is a native replacement, not a second period.
  const revInput=(expected_revision,keys)=>({...scope,expected_revision,keys});
  const newPerson=await store.changeDirectory(manager.id,1,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'LC94B-NEW',display_name:'QA новый сотрудник матрицы',unit_id}});
  let review=get();
  assert(review.revision.differences.joining.includes('QA новый сотрудник матрицы'));assert(review.revision.comparison_exact);
  const input=revInput(review.period.rev,keys);
  assert.throws(()=>store.matrixPeriodRevisionPreview(worker.id,1,input),/недоступен/);
  const preview=store.matrixPeriodRevisionPreview(manager.id,1,input);
  assert(preview.can_confirm);assert(preview.roster.some(r=>r.person_id===newPerson.id));
  await assert.rejects(store.reviseMatrixPeriod(manager.id,1,{...input,token:preview.token,reason:''}),/основание/);
  await assert.rejects(store.reviseMatrixPeriod(manager.id,1,{...input,token:'0'.repeat(64),reason:'Новый состав'}),/изменились/);
  const attempts=await Promise.allSettled([store.reviseMatrixPeriod(manager.id,1,{...input,token:preview.token,reason:'Приём нового сотрудника'}),store.reviseMatrixPeriod(manager.id,1,{...input,token:preview.token,reason:'Повтор того же пересмотра'})]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.equal(attempts.filter(x=>x.status==='rejected').length,1);
  review=get();assert.equal(review.period.id,confirmed.id);assert.equal(review.period.version,2);assert.notEqual(review.period.matrix_id,sheet.id);assert.equal(review.versions.length,2);
  const firstClosed=store.matrixDetail(manager.id,1,sheet.id),second=store.matrixDetail(manager.id,1,review.period.matrix_id);
  assert.equal(firstClosed.snapshot.reason,'Приём нового сотрудника');assert.equal(firstClosed.state,'retired');assert(!firstClosed.roster.some(r=>r.person_id===newPerson.id));assert(second.roster.some(r=>r.person_id===newPerson.id));assert.equal(second.code,sheet.code);
  assert.equal(second.cells[second.roster.findIndex(r=>r.person_id===newPerson.id)][0].actual,null);
  assert(!review.revision.can_confirm);assert(!review.revision.changed);
  const archiveSlice=store.matrixDetail(manager.id,1,sheet.id,{person_id:x.f.trainee});
  assert.equal(archiveSlice.view.membership_basis,'frozen');assert.equal(archiveSlice.view.membership_on,firstClosed.snapshot.closed_on);
  assert.deepEqual(archiveSlice.cells[0],firstClosed.cells[firstClosed.roster.findIndex(r=>r.person_id===x.f.trainee)]);
  const selfArchive=store.scopedMatrix(worker.id,1,{...ownParams,id:sheet.id});
  assert.equal(selfArchive.state,'retired');assert.equal(selfArchive.cells[0][0].applicability,'exclude');assert.equal(selfArchive.roster.length,1);
  assert.equal(second.cells[second.roster.findIndex(r=>r.person_id===x.f.trainee)][0].applicability,undefined);
  assert.equal(store.scopedMatrix(worker.id,1,{...ownParams,id:second.id}).cells[0][0].applicability,null);
  await assert.rejects(store.reviseMatrixPeriod(manager.id,1,{...revInput(review.period.rev,keys),token:review.revision.token,reason:'Без изменений'}),/Нет изменений/);
  // A prepared future period has no native matrix or cloned training. The
  // worker is tested on an isolated private checkpoint with a fixed clock.
  const bytes=await fs.readFile(path.join(x.target,'secure.lc81')),db=openDb(SQL,new Uint8Array(bytes.subarray('LC81QA1\n'.length+65)),{upgrade:false});
  try{
   const clock={configured:true,day:matrixPreparationStart(next,3,db),at:matrixPreparationStart(next,3,db)+'T12:00:00.000Z'};
   const due=dueMatrixPeriods(db,clock,3);assert.equal(due.length,1);assert.equal(due[0].month,next);
   assert.equal(prepareDueMatrixPeriods(db,clock,due,3),1);
   assert.equal(prepareDueMatrixPeriods(db,clock,due,3),0);
   assert.deepEqual(JSON.parse(one(db,'SELECT selection_json FROM lc9_matrix_period WHERE unit_id=? AND month=?',[unit_id,next]).selection_json),keys);
   assert.equal(one(db,'SELECT matrix_id FROM lc9_matrix_period WHERE unit_id=? AND month=?',[unit_id,next]).matrix_id,null);
   assert(!matrixWorkingDay(db,dueBefore));assert(matrixReviewDue(db,next)>dueBefore);
   // A dated production calendar may move preparation in both directions.
   // Use a fixed private QA calendar well outside the live test's dates.
   const fixed={configured:true,day:'2030-10-01',at:'2030-10-01T12:00:00.000Z'},audit=()=>{};
   const m='2030-11',original=matrixPreparationStart(m,3,db);
   changeMatrixCalendar(db,fixed,admin.id,{day:original,expected_revision:0,kind:'rest',reason:'QA перенос рабочего дня'},audit);
   const earlier=matrixPreparationStart(m,3,db);assert(earlier<original);
   changeMatrixCalendar(db,fixed,admin.id,{day:original,expected_revision:1,kind:'work',reason:'QA рабочий день восстановлен'},audit);
   assert.equal(matrixPreparationStart(m,3,db),original);
   changeMatrixCalendar(db,fixed,admin.id,{day:'2030-10-26',expected_revision:0,kind:'work',reason:'QA рабочая суббота'},audit);
   assert(matrixWorkingDay(db,'2030-10-26'));
   checkMatrixPeriodIntegrity(db);checkMatrixCycleIntegrity(db);checkMatrixLayoutIntegrity(db);checkMatrixRuleIntegrity(db);
   assert.throws(()=>db.run('UPDATE lc9_matrix_rule_version SET reason=reason'),/immutable matrix rule/);
   assert.throws(()=>db.run('UPDATE lc9_matrix_applicability_snapshot SET payload_json=payload_json'),/immutable applicability snapshot/);
   assert.throws(()=>db.run('UPDATE lc9_matrix_layout_version SET reason=reason'),/immutable matrix template/);
   assert.equal(one(db,'SELECT count(*) n FROM lc9_matrix_layout_version WHERE layout_id=?',[template.id]).n,3);
   assert.deepEqual(JSON.parse(one(db,'SELECT selection_json FROM lc9_matrix_layout_version WHERE layout_id=? AND rev=1',[template.id]).selection_json),[...keys].reverse());
   // An isolated persisted copy allows testing the actual month-end and late
   // recording, independent of the runner's current calendar date.
   const before=one(db,'SELECT * FROM competency_matrix WHERE id=?',[review.period.matrix_id]),end=monthBounds(month).end;
   const closedAt=end+'T23:59:59.999Z',after=next+'-01T10:00:00.000Z',correctedAt=next+'-01T12:00:00.000Z';
   assert.equal(before.state,'active');
   const write=(entity_type,entity_id,operation,expected_revision,payload,occurred_at)=>{const id=uuid();applyEvent(db,{id,entity_type,entity_id,operation,expected_revision,payload,occurred_at});return id};
   write('competency_matrix',before.id,'update',before.rev,{command:'retire',reason:'QA закрытие последним днём',actor_id:x.f.actor,business_offset_minutes:0},closedAt);
   const frozen=closedMatrixSnapshot(db,before.id),cellKey=x.f.trainee+':'+x.generalSkill,originalCell=new Map(frozen.cells).get(cellKey);
   assert.equal(frozen.closed_on,end);assert(originalCell);
   const assessment=uuid();
   const payload={command:'general_skill',person_id:x.f.trainee,evaluator_id:x.f.actor,skill_id:x.generalSkill,scale_id:x.matrixScale,assessed_on:end,observation_state:'rated',level:4,valid_until:null,evidence:'QA подтверждённая оценка последним днём периода',feedback:'QA поздняя регистрация',previous_assessment_id:latestQualification(db,x.f.trainee,x.generalSkill)?.session_id??null};
   const event=write('assessment_session',assessment,'create',0,payload,after);
   // A real assessment performed the following month is not a late fact.
   write('assessment_session',uuid(),'create',0,{...payload,person_id:newPerson.id,assessed_on:next+'-01',level:3,previous_assessment_id:null},after);
   const actor={personId:x.f.actor,accountId:manager.id,day:next+'-01',at:correctedAt,offsetMinutes:0,permissions:['matrix.read','matrix.create','matrix.detail','matrix.retire','org.read','assessment.read','assessment.detail'],read:(action,id)=>readManagerProjection(db,x.site,action,id,next+'-01'),allows:()=>true,scope:()=>true,audit:()=>{}};
   const archived=one(db,'SELECT * FROM lc9_matrix_period WHERE unit_id=? AND month=?',[unit_id,month]),req={...scope,expected_revision:archived.rev};
   const restricted={...actor,scope:(action)=>action!=='assessment.detail'};
   assert.throws(()=>matrixPeriodCorrectionPreview(db,restricted,req),/полный доступ/);
   const proposal=matrixPeriodCorrectionPreview(db,actor,req);
   assert(proposal.can_confirm);assert.equal(proposal.changes.length,1);
   assert.equal(proposal.changes[0].assessment_id,assessment);assert.equal(proposal.changes[0].source_event_id,event);
   assert.equal(proposal.changes[0].before,originalCell.actual);assert.equal(proposal.changes[0].after,4);
   assert.throws(()=>correctMatrixPeriod(db,actor,{...req,token:'0'.repeat(64),reason:'QA устаревший предпросмотр'}),/данные изменились/);
   const countsBefore=one(db,'SELECT count(*) n FROM assessment_session').n;
   const corrected=tx(db,()=>correctMatrixPeriod(db,actor,{...req,token:proposal.token,reason:'QA зарегистрирована оценка за закрытый период'}));
   assert.equal(corrected.version,before.version_no+1);assert.equal(corrected.state,'closed');assert.equal(corrected.id,archived.id);
   assert.equal(one(db,'SELECT count(*) n FROM assessment_session').n,countsBefore);
   const correctedRow=one(db,'SELECT * FROM competency_matrix WHERE id=?',[corrected.matrix_id]),snap=closedMatrixSnapshot(db,correctedRow.id);
   assert.deepEqual(closedMatrixSnapshot(db,before.id),frozen);assert.equal(snap.closed_on,frozen.closed_on);assert.equal(snap.closed_at,frozen.closed_at);assert.equal(snap.correction.registered_at,correctedAt);
   assert.deepEqual(snap.roster,frozen.roster);assert.deepEqual(snap.columns,frozen.columns);assert.deepEqual(snap.assignments,frozen.assignments);
   const value=new Map(snap.cells).get(cellKey);assert.equal(value.actual,4);assert.equal(value.targetLevel,originalCell.targetLevel);assert.equal(value.admission,originalCell.admission);assert.equal(value.base,originalCell.base);
   assert.equal(one(db,"SELECT count(*) n FROM competency_matrix WHERE code=? AND state='active'",[before.code]).n,0);
   assert.throws(()=>correctMatrixPeriod(db,actor,{...req,token:proposal.token,reason:'QA повтор'}),/изменён/);
   const repeat=matrixPeriodCorrectionPreview(db,actor,{...scope,expected_revision:corrected.rev});assert(!repeat.can_confirm);
   checkMatrixPeriodIntegrity(db);
   const config=matrixFromRecord(correctedRow),projection=matrixProjection(db,config,next+'-10');
   assert.equal(projection.day,end);assert.equal(projection.cells.get(cellKey).actual,4);
   const book=matrixWorkbook(await excelJS(),config,projection,next+'-10');
   const auditSheet=book.getWorksheet('Архивная корректировка');assert(auditSheet);assert.equal(auditSheet.getCell('D6').value,4);assert.equal(auditSheet.getCell('B2').value,correctedAt);
   assert.throws(()=>db.run('UPDATE matrix_closed_snapshot SET payload_json=payload_json WHERE matrix_id=?',[correctedRow.id]),/immutable matrix snapshot/);
   assert.throws(()=>db.run('UPDATE lc9_matrix_period_event SET reason=reason'),/immutable matrix period event/);
   assert.throws(()=>db.run('UPDATE lc9_matrix_period_version SET reason=reason'),/immutable matrix period version/);
   assert.throws(()=>db.run('UPDATE lc9_matrix_calendar_day SET reason=reason'),/immutable calendar event/);
   assert.throws(()=>db.run('UPDATE lc9_matrix_responsible SET reason=reason'),/immutable matrix responsible/);
  }finally{db.close()}
  const future=await prepare(next,null);assert.equal(future.state,'draft');
  const beforeNext=get(next);assert.deepEqual(beforeNext.draft.selected,keys);
  assert(!beforeNext.period.manual);
  const reorder=revInput(review.period.rev,[...keys].reverse()),reordered=store.matrixPeriodRevisionPreview(manager.id,1,reorder);
  const third=await store.reviseMatrixPeriod(manager.id,1,{...reorder,token:reordered.token,reason:'Уточнён порядок компетенций'});
  assert.equal(third.version,3);assert.deepEqual(store.matrixDetail(manager.id,1,sheet.id).totals,firstClosed.totals);
  const finalKeys=[...keys].reverse(),afterNext=get(next);
  assert.equal(afterNext.period.id,future.id);assert.equal(afterNext.period.rev,beforeNext.period.rev+1);assert.deepEqual(afterNext.draft.selected,finalKeys);
  // A manual save of the unchanged list must lock it against later refresh.
  await store.editMatrixPeriod(manager.id,1,{unit_id,month:next,expected_revision:afterNext.period.rev,keys:finalKeys,reason:'QA перечень проверен без изменений'});
  const locked=get(next);assert(locked.period.manual);
  const fourthInput=revInput(get().period.rev,keys),fourthReview=store.matrixPeriodRevisionPreview(manager.id,1,fourthInput);
  const fourth=await store.reviseMatrixPeriod(manager.id,1,{...fourthInput,token:fourthReview.token,reason:'QA повторный пересмотр текущего листа'});
  assert.equal(fourth.version,4);const latest=store.matrixDetail(manager.id,1,fourth.matrix_id);
  assert.deepEqual(latest.columns.map(c=>c.skill_id+':'+c.document_id),keys);
  assert.deepEqual(get(next).draft.selected,finalKeys);assert.equal(get(next).period.rev,locked.period.rev);
  await store.runNotificationBackground();await store.runNotificationBackground();
  assert.equal(matrixNotices(manager,future.id).length,1);const futureNotice=matrixNotices(manager,future.id)[0];
  assert.equal(futureNotice.due_on,get(next).schedule.review_due);assert(personalItems().some(q=>q.route.id===future.id));
  const cleared=await store.changeMatrixResponsible(manager.id,1,{...ownerReq,expected_revision:owner.rev,account_id:null,reason:'QA снятие ответственного'});
  assert.equal(matrixNotices(manager,future.id).length,0);
  await store.changeMatrixResponsible(manager.id,1,{...ownerReq,expected_revision:cleared.rev,reason:'QA восстановлен ответственный'});
  await store.runNotificationBackground();assert.equal(matrixNotices(manager,future.id).length,1);assert.equal(matrixNotices(manager,future.id)[0].id,futureNotice.id);
  const n=get(next);assert.deepEqual(n.draft.selected,finalKeys);assert(n.draft.previous_preliminary);assert(!n.draft.can_confirm);
  await assert.rejects(store.confirmMatrixPeriod(manager.id,1,{unit_id,month:next,expected_revision:n.period.rev,token:n.draft.token}),/текущем месяце/);
  assert.deepEqual(store.listResources(manager.id,'training.read').map(r=>r.id).sort(),beforeTraining);
  await store.close();store=await openSecureQA({dataDir:x.target});
  const again=store.authenticate('lc94b-manager',managerPass);
  assert.equal(store.matrixPeriods(again.id,1,unit_id,month).period.matrix_id,latest.id);
  assert.equal(store.matrixPeriods(again.id,1,unit_id,month).versions.length,4);
  assert.deepEqual(store.matrixDetail(again.id,1,sheet.id).totals,firstClosed.totals);
  assert.equal(store.matrixPeriods(again.id,1,unit_id,next).period.id,future.id);
  assert.deepEqual(store.matrixPeriods(again.id,1,unit_id,next).draft.selected,finalKeys);
  assert.equal(store.matrixPeriods(again.id,1,unit_id,next).responsible.state,'assigned');
  assert.equal(matrixNotices(again,future.id).length,1);
  const persisted=store.matrixLayoutOptions(again.id,1,unit_id,month).templates.find(t=>t.id===template.id);
  assert.equal(persisted.state,'archived');assert.equal(persisted.history_count,3);
  assert.equal(store.matrixPeriodRuleOptions(again.id,1,unit_id,month).rules.filter(r=>r.mode==='default').length,3);
  assert.equal(store.matrixDetail(again.id,1,sheet.id).cells[traineeIndex][0].applicability,'exclude');
  console.log('LC94C2_D2_PINNED_APPLICABILITY_CONFLICT_AND_SELF_ARCHIVE_OK');
  console.log('LC94C_VERSIONED_TEMPLATE_EXPLICIT_SELECTION_WORKPLACE_BASIS_RESTART_OK');
  console.log('LC94B2B_ARCHIVE_CORRECTION_PINNED_LATE_FACT_AND_SCOPED_VIEWS_OK');
  console.log('LC94B3_PRODUCTION_CALENDAR_OWNER_SINGLE_NOTICE_SUCCESSOR_LOCK_RESTART_OK');
  console.log('LC94B2A_MONTH_REVISION_NATIVE_VERSION_FROZEN_SNAPSHOT_CONCURRENT_ROSTER_OK');
  console.log('LC94B_MONTH_UNIQUE_EXPLICIT_REVIEW_BACKGROUND_NO_CLONING_RESTART_OK');
 }finally{await store.close()}
});
