import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotSql} from '../server/lc74-store.mjs';
import {createDb,uuid,rows} from '../src/core/db.js';
import {trainingFactOrderSql,participationFor,instructionMeta} from '../src/modules/training/instruction-records.js';
import {progressFor} from '../src/modules/training/training-facts.js';
import {readAuthorized,READ_ACTIONS,canReadPersonCard,canUseTrainingResource} from '../server/lc81/read-policy.mjs';
import {retiredTwiRole} from '../server/lc81/retired-roles.mjs';
const {SQL,schema,migration}=await pilotSql();
const day='2026-11-27';
function fixture(t){
 const db=createDb(SQL,schema,migration);t.after(()=>db.close());
 const ids=Object.fromEntries(['site','unitA','unitB','personA','personB','roleA','roleB','assignmentA','assignmentB','account','grantA','grantB','opA','docA','revisionA','trainA','taskA'].map(k=>[k,uuid()]));
 const i=ids;
 for(const [id,parent,code,kind] of [[i.site,null,'SITE','Предприятие'],[i.unitA,i.site,'A','Участок'],[i.unitB,i.site,'B','Участок']])db.run('INSERT INTO org_unit(id,parent_id,code,name,kind) VALUES(?,?,?,?,?)',[id,parent,code,code,kind]);
 for(const [id,unit,code] of [[i.personA,i.unitA,'A'],[i.personB,i.unitB,'B']]){
  db.run('INSERT INTO person(id,employee_code,display_name) VALUES(?,?,?)',[id,code,'Учебный '+code]);
  db.run('INSERT INTO person_assignment(id,person_id,unit_id,valid_from) VALUES(?,?,?,?)',[uuid(),id,unit,'2020-01-01']);
 }
 for(const [role,assignment,code] of [[i.roleA,i.assignmentA,'ROLE-A'],[i.roleB,i.assignmentB,'ROLE-B']]){
  db.run('INSERT INTO business_role(id,code,name) VALUES(?,?,?)',[role,code,code]);
  db.run('INSERT INTO role_assignment(id,person_id,role_id,valid_from) VALUES(?,?,?,?)',[assignment,i.personA,role,'2020-01-01']);
 }
 db.run('INSERT INTO operation(id,unit_id,code,name) VALUES(?,?,?,?)',[i.opA,i.unitA,'OP','Учебная операция']);
 db.run("INSERT INTO document(id,code,kind,operation_id,title) VALUES(?,?,'sop',?,?)",[i.docA,'SOP',i.opA,'Учебный СОП']);
 db.run("INSERT INTO document_revision(id,document_id,version_no,state,payload_json,created_at,effective_at) VALUES(?,?,1,'effective',?,?,?)",[i.revisionA,i.docA,'{"private":"not returned"}',day+'T00:00:00Z',day+'T00:00:00Z']);
 db.run("INSERT INTO training_assignment(id,trainee_id,mentor_id,operation_id,sop_revision_id,due_on,state) VALUES(?,?,?,?,?,?,'planned')",[i.trainA,i.personB,i.personA,i.opA,i.revisionA,day]);
 db.run("INSERT INTO action_item(id,owner_id,title,due_on,state) VALUES(?,?,?,?,'open')",[i.taskA,i.personA,'Учебная задача',day]);
 const grant=(id,role,assignment,scope)=>({id,account_id:i.account,role_id:role,assignment_id:assignment,scope,policy_revision:1,state:'active',revoked_at:null,valid_from:'2020-01-01',valid_to:null});
 const security={accounts:[{id:i.account,person_id:i.personA,state:'active'}],policies:[{role_id:i.roleA,revision:1,permissions:['person.read_basic','sop.read_effective']},{role_id:i.roleB,revision:1,permissions:['training.read','task.read']}],grants:[grant(i.grantA,i.roleA,i.assignmentA,{kind:'unit_tree',unit_id:i.unitA}),grant(i.grantB,i.roleB,i.assignmentB,{kind:'assigned'})]};
 const read=(action,id,asOf=day,account=i.account)=>readAuthorized(db,security,account,action,id,asOf);
 return {db,i,security,read};
}
test('existing role assignments plus explicit grants and unit hierarchy; no scope mixing',t=>{
 const {i,security,read}=fixture(t);
 assert.deepEqual(read('person.read_basic',i.personA).data,{id:i.personA,display_name:'Учебный A'});
 assert.equal(read('person.read_basic',i.personB),null);
 security.grants[1].scope={kind:'unit_tree',unit_id:i.site};
 assert.equal(read('person.read_basic',i.personB),null,'scope of a different role is not borrowed');
 security.grants[0].scope={kind:'unit_tree',unit_id:i.site};
 assert.equal(read('person.read_basic',i.personB).data.id,i.personB);
 security.grants=[];assert.equal(read('person.read_basic',i.personA),null,'domain roles alone grant nothing');
});
test('archive, revocation, expiry, policy revision and identity are checked on each read',t=>{
 const {db,i,security,read}=fixture(t);
 const allowed=()=>assert(read('person.read_basic',i.personA));
 const denied=()=>assert.equal(read('person.read_basic',i.personA),null);
 allowed();
 security.accounts[0].state='blocked';denied();security.accounts[0].state='active';
 security.grants[0].revoked_at=day;denied();security.grants[0].revoked_at=null;
 security.grants[0].valid_to='2026-11-26';denied();security.grants[0].valid_to=day;allowed();
 security.policies[0].revision=2;denied();security.grants[0].policy_revision=2;allowed();
 security.grants[0].assignment_id=i.assignmentB;denied();security.grants[0].assignment_id=i.assignmentA;
 db.run('UPDATE role_assignment SET valid_to=? WHERE id=?',['2026-11-26',i.assignmentA]);denied();
 db.run('UPDATE role_assignment SET valid_to=NULL WHERE id=?',[i.assignmentA]);allowed();
 db.run('UPDATE business_role SET archived=1 WHERE id=?',[i.roleA]);denied();
 db.run('UPDATE business_role SET archived=0 WHERE id=?',[i.roleA]);allowed();
 db.run('UPDATE person SET archived=1 WHERE id=?',[i.personA]);denied();
 db.run('UPDATE person SET archived=0 WHERE id=?',[i.personA]);allowed();
 db.run('UPDATE org_unit SET archived=1 WHERE id=?',[i.site]);denied();
});
test('LC95 CLEAN-2D.1 retired mentor role grants are denied even with a matching stored policy and scope',t=>{
 const {db,i,security,read}=fixture(t);
 assert(read('person.read_basic',i.personA));
 for(const [code,name] of [['MENTOR','QA'],['LC81_TWI_MENTOR','QA'],['QA','Наставник'],['INTERNSHIP-MENTOR','QA'],['LC81_TWI_INTERNSHIP_MENTOR','QA'],['QA','Наставник стажировки'],['QA','Наставник программы стажировки']]){
  assert(retiredTwiRole({code,name}));
  db.run('UPDATE business_role SET code=?,name=? WHERE id=?',[code,name,i.roleA]);
  assert.equal(read('person.read_basic',i.personA),null,code+' '+name);
  // A standalone task is personal, not assigned instruction. Exercise both
  // valid scopes independently, without borrowing the retired role's scope.
  assert.equal(read('training.read',i.trainA)?.data.id,i.trainA,'independent assigned instructor grant survives');
  assert.equal(read('task.read',i.taskA),null,'assigned scope does not become personal task scope');
  security.grants[1].scope={kind:'self'};
  assert.equal(read('task.read',i.taskA)?.data.id,i.taskA,'independent personal grant survives');
  assert.equal(read('training.read',i.trainA),null,'personal scope does not become instructor scope');
  assert.equal(read('person.read_basic',i.personA),null,'no borrowing retired permissions');
  security.grants[1].scope={kind:'assigned'};
 }
 db.run('UPDATE business_role SET code=?,name=? WHERE id=?',['INSTRUCTOR','Инструктор',i.roleA]);
 assert(!retiredTwiRole({code:'INSTRUCTOR',name:'Инструктор'}));
 assert(read('person.read_basic',i.personA));
 assert(!retiredTwiRole({code:'INTERNAL_TRAINER',name:'Внутренний тренер'}));
 assert(!retiredTwiRole({code:'TRAINING_SUPPORT',name:'Поддержка обучения'}));
 console.log('LC95_CLEAN2D1_RETIRED_GRANTS_DENIED_INDEPENDENT_GRANT_OK');
});
test('limited projections, own vs assigned work, no unpublished SOP or raw data',t=>{
 const {db,i,security,read}=fixture(t);
 const sop=read('sop.read_effective',i.revisionA).data;
 assert.equal(sop.state,'effective');assert.equal(sop.document_id,i.docA);
 assert(!Object.hasOwn(sop,'payload_json'));assert(!JSON.stringify(sop).includes('not returned'));
 db.run("UPDATE document_revision SET state='draft' WHERE id=?",[i.revisionA]);assert.equal(read('sop.read_effective',i.revisionA),null);
 assert.equal(read('training.read',i.trainA).data.id,i.trainA);
 security.grants[1].scope={kind:'self'};assert.equal(read('training.read',i.trainA),null);assert.equal(read('task.read',i.taskA).data.id,i.taskA);
 security.grants[1].scope={kind:'unit_tree',unit_id:i.unitA};assert.equal(read('training.read',i.trainA),null,'trainee outside scope');assert.equal(read('task.read',i.taskA).data.id,i.taskA,'standalone task follows owner scope');
 security.grants[1].scope={kind:'assigned'};db.run("UPDATE training_assignment SET state='cancelled' WHERE id=?",[i.trainA]);assert.equal(read('training.read',i.trainA),null);
});
test('LC9.3D completed native instruction remains visible only to its assigned instructor with a live grant',t=>{
 const {db,i,security,read}=fixture(t);
 db.run("UPDATE training_assignment SET state='completed' WHERE id=?",[i.trainA]);
 assert.equal(read('training.read',i.trainA),null,'No history access for a non-native assignment');
 db.run('INSERT INTO attachment(sha256,mime,byte_size,original_name) VALUES(?,?,?,?)',['a'.repeat(64),'application/json',1,'qa.json']);
 db.run('UPDATE training_assignment SET source_sha256=? WHERE id=?',['a'.repeat(64),i.trainA]);
 assert.equal(read('training.read',i.trainA)?.data.id,i.trainA);
 const another=uuid();
 db.run('INSERT INTO person(id,employee_code,display_name) VALUES(?,?,?)',[another,'C','Учебный C']);
 db.run('INSERT INTO person_assignment(id,person_id,unit_id,valid_from) VALUES(?,?,?,?)',[uuid(),another,i.unitA,'2020-01-01']);
 db.run('UPDATE training_assignment SET mentor_id=? WHERE id=?',[another,i.trainA]);
 assert.equal(read('training.read',i.trainA),null,'A different instructor cannot see the record');
 db.run('UPDATE training_assignment SET mentor_id=? WHERE id=?',[i.personA,i.trainA]);
 security.grants[1].revoked_at=day;
 assert.equal(read('training.read',i.trainA),null,'Revocation still closes access');
 security.grants[1].revoked_at=null;
 security.grants[1].scope={kind:'self'};
 assert.equal(read('training.read',i.trainA),null,'Self scope does not become instructor scope');
 security.grants[1].scope={kind:'assigned'};
 db.run("UPDATE training_assignment SET state='cancelled' WHERE id=?",[i.trainA]);
 assert.equal(read('training.read',i.trainA),null,'Cancelled training remains excluded');
});
test('LC9.3E fact chronology follows event registration, not UUIDs, even at identical timestamps',t=>{
 const {db,i}=fixture(t),held=day+'T08:00',at=day+'T08:01:00Z';
 const ids=[uuid(),uuid(),uuid()].sort().reverse();
 const a={id:i.trainA,method_variant:'classic',method_version:'JI-1'};
 const insert=(id,code,outcome,when=held,summary=null)=>db.run("INSERT INTO training_session(id,assignment_id,mentor_id,held_at,result,steps_json,stage_code,duration_minutes,mentor_ack,trainee_ack,recorded_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",[id,i.trainA,i.personA,when,outcome==='conforms'?'completed':'incomplete',JSON.stringify({protocol:{observation:outcome,summary}}),code,5,1,0,at]);
 const event=(id,rev)=>db.run("INSERT INTO change_event(id,entity_type,entity_id,operation,expected_revision,payload_json,occurred_at) VALUES(?,'training_session',?,'create',0,?,?)",[uuid(),id,JSON.stringify({assignment_id:i.trainA,assignment_rev:rev}),at]);
 const summary={worked:'QA',repeat:'QA',next:'QA next'};
 const stages=['not_observed','needs_help','conforms'];
 for(let j=0;j<ids.length;j++){insert(ids[j],'follow1',stages[j],held,j===2?summary:null);event(ids[j],j+1)}
 const list=(desc=false)=>rows(db,'SELECT s.* FROM training_session s WHERE s.assignment_id=? ORDER BY '+trainingFactOrderSql(desc),[i.trainA]);
 assert.deepEqual(list().map(f=>f.id),ids);
 assert.deepEqual(list(true).map(f=>f.id),[...ids].reverse());
 assert.deepEqual(progressFor(db,a).facts.map(f=>f.id),ids);
 assert.deepEqual(participationFor(db,i.trainA).pending,ids);
 assert.deepEqual(instructionMeta(progressFor(db,a).facts.at(-1)).summary,summary);
 const current=uuid();insert(current,'follow1','conforms');
 assert.equal(list().at(-1).id,current,'A fact being applied precedes its journal event, but must follow committed ties');
 event(current,4);
 assert.equal(list().at(-1).id,current);
 const earlier=uuid();insert(earlier,'prepare','needs_work',day+'T07:59');event(earlier,5);
 assert.equal(list()[0].id,earlier,'Factual time remains the primary order');
});
test('unknown actions, invalid IDs, duplicate policies, ambiguous accounts and corrupt hierarchy deny',t=>{
 const {db,i,security,read}=fixture(t);
 for(const action of ['sop.approve_final','sop.review_ot','sop.publish','account.manage','snapshot','__proto__','person.write'])assert.equal(read(action,i.personA),null);
 // CLEAN-2B removes the two protected registers from the closed contract.
 assert.equal(READ_ACTIONS.length,32);
 for(const action of ['order.read','supplement.read','credential.read','appointment.read','program.read','training.enrollment.read','preparation.read']){
  assert(!READ_ACTIONS.includes(action),action);
  security.policies[0].permissions.push(action);
  assert.equal(read(action,i.personA),null,'retired permission must remain denied even in a stale policy: '+action);
  security.policies[0].permissions.pop();
 }
 assert(read('person.read_basic',i.personA),'ordinary scoped reads still work');
 assert.equal(read('person.read_basic',i.personA,'2026-02-30'),null);
 assert.equal(read('person.read_basic',i.personA,day,uuid()),null);
 security.policies.push({...security.policies[0]});assert.equal(read('person.read_basic',i.personA),null);security.policies.pop();
 security.accounts.push({id:uuid(),person_id:i.personA,state:'active'});assert.equal(read('person.read_basic',i.personA),null);security.accounts.pop();
 db.run('UPDATE org_unit SET parent_id=? WHERE id=?',[i.unitA,i.site]);assert.equal(read('person.read_basic',i.personA),null);
});

test('LC9 shift directory is isolated by exact unit and shift, not by labels or other grants',t=>{
 const {db,i,security,read}=fixture(t);
 const shiftA=uuid(),shiftB=uuid(),sameShiftOtherUnit=uuid(),dayWorker=uuid(),legacyWorker=uuid(),ownShiftWorker=uuid(),otherShiftWorker=uuid();
 for(const [id,code] of [[shiftA,'S-A'],[shiftB,'S-B']])db.run('INSERT INTO work_shift(id,code,name) VALUES(?,?,?)',[id,code,'Смена №1']);
 db.run('UPDATE person_assignment SET shift_id=? WHERE person_id=?',[shiftA,i.personA]);
 const people=[[ownShiftWorker,i.unitA,shiftA,null],[otherShiftWorker,i.unitA,shiftB,null],[sameShiftOtherUnit,i.unitB,shiftA,null],[dayWorker,i.unitA,null,null],[legacyWorker,i.unitA,null,'S-A']];
 const employment={};
 for(const [person,unit,shift,legacy] of people){
  db.run('INSERT INTO person(id,employee_code,display_name) VALUES(?,?,?)',[person,person,'Учебный сотрудник']);
  employment[person]=uuid();
  db.run('INSERT INTO person_assignment(id,person_id,unit_id,shift_id,shift_code,valid_from) VALUES(?,?,?,?,?,?)',[employment[person],person,unit,shift,legacy,'2020-01-01']);
 }
 security.policies[0].permissions.push('person.read_directory','employment.read','role_assignment.read','person.read_card','matrix.detail','analytics.read');
 security.grants[0].scope={kind:'shift',unit_id:i.unitA,shift_id:shiftA};
 assert.equal(read('person.read_basic',i.personA),null,'legacy shift ID alone is not ownership');
 // Minimal mapping fixture; full schema and commands are covered through
 // the real checkpoint and protected HTTP in lc9-org-links.test.
 db.run('CREATE TABLE lc9_shift_unit(shift_id TEXT,unit_id TEXT,valid_from TEXT,valid_to TEXT)');
 db.run('INSERT INTO lc9_shift_unit VALUES(?,?,?,NULL)',[shiftA,i.unitA,'2020-01-01']);
 assert(read('person.read_basic',i.personA));
 assert(read('person.read_directory',ownShiftWorker));
 assert(read('employment.read',employment[ownShiftWorker]));
 assert(read('role_assignment.read',i.assignmentA));
 for(const person of [otherShiftWorker,sameShiftOtherUnit,dayWorker,legacyWorker]){
  assert.equal(read('person.read_basic',person),null);
  assert.equal(read('person.read_directory',person),null);
  assert.equal(read('employment.read',employment[person]),null);
 }
 security.grants[1].scope={kind:'unit_tree',unit_id:i.site};
 assert.equal(read('person.read_directory',sameShiftOtherUnit),null,'scope of other role is not borrowed');
 assert.equal(read('sop.read_effective',i.revisionA),null,'unsupported scope actions deny');
 assert.equal(canReadPersonCard(db,security,i.account,ownShiftWorker,day),false,'composite card not enabled');
 assert.equal(canUseTrainingResource(db,security,i.account,'analytics.read',i.unitA,day,{data:{},self:null,units:[i.unitA],assigned:[]}),false,'unit aggregate not authorized by shift grant');
 db.run('UPDATE person_assignment SET valid_to=? WHERE id=?',['2026-11-26',employment[ownShiftWorker]]);
 db.run('INSERT INTO person_assignment(id,person_id,unit_id,shift_id,valid_from) VALUES(?,?,?,?,?)',[uuid(),ownShiftWorker,i.unitA,shiftB,day]);
 assert.equal(read('person.read_directory',ownShiftWorker),null,'transfer closes access');
 assert.equal(read('employment.read',employment[ownShiftWorker]),null,'old link cannot bypass transfer');
 db.run('UPDATE work_shift SET archived=1 WHERE id=?',[shiftA]);
 assert.equal(read('person.read_basic',i.personA),null,'archived shift denies');
 db.run('UPDATE work_shift SET archived=0 WHERE id=?',[shiftA]);
 security.grants[0].scope={kind:'shift',unit_id:i.unitA,shift_id:shiftA,extra:true};
 assert.equal(read('person.read_basic',i.personA),null,'invalid scope shape denies');
 security.grants[0].scope={kind:'shift',unit_id:i.unitA,shift_id:shiftA};
 db.run('INSERT INTO person_assignment(id,person_id,unit_id,shift_id,valid_from) VALUES(?,?,?,?,?)',[uuid(),i.personA,i.unitA,shiftA,day]);
 assert.equal(read('person.read_basic',i.personA),null,'ambiguous employment denies');
});
