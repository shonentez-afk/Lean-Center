// Explicit nonzero scenario on the already-disposable annual QA copy.
// All additional facts, goals and staffing norms are recorded via native
// validated commands; source checkpoint is never altered.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {one,rows} from '../src/core/primitives.js';
import {ji2Stages} from '../src/modules/training/ji-v03.js';
export async function inspectUx15Nonzero({store,auth,readFacts,visual,dir}){
 const day='2026-12-02',due='2026-12-31',note='QA UX-15: synthetic nonzero shift evidence';
 const trainer=auth('demo.trainer-production'),mentor=auth('demo.shop-01'),chief=auth('demo.shop'),shift=auth('demo.shift-a'),otherShift=auth('demo.shift-b');
 const original=auth('demo.shop-learner-41'),learner=auth('demo.shop-learner-05'),unknown=auth('demo.shop-learner-13'),old=auth('demo.shop-learner-01');
 const basis=await readFacts(db=>{
  const unit=one(db,"SELECT id FROM org_unit WHERE code='DEMO-SHOP' AND archived=0");
  const sh=one(db,"SELECT id,code FROM work_shift WHERE code='DEMO-SHOP-A' AND archived=0");
  const binding=one(db,"SELECT id FROM lc9_shift_unit WHERE unit_id=? AND shift_id=? AND valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?",[unit.id,sh.id,day,day]);
  const op=one(db,"SELECT id FROM operation WHERE code='DEMO-SHOP-OP-02' AND unit_id=? AND archived=0",[unit.id]);
  assert(binding&&op);
  const source=one(db,"SELECT t.* FROM training_assignment t JOIN document_revision r ON r.id=t.sop_revision_id WHERE t.trainee_id=? AND t.operation_id=? AND t.state='completed' AND r.state='effective'",[original.person,op.id]);
  assert(source&&source.mentor_id===mentor.person);
  const older=one(db,"SELECT t.* FROM training_assignment t WHERE t.trainee_id=? AND t.operation_id=? AND t.state='completed'",[old.person,op.id]);assert(older&&older.sop_revision_id!==source.sop_revision_id);
  const member=id=>one(db,"SELECT a.id FROM person_assignment a JOIN lc9_work_regime r ON r.employment_id=a.id WHERE a.person_id=? AND a.unit_id=? AND a.shift_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? AND r.mode='shift'",[id,unit.id,sh.id,day,day]);
  for(const p of [original,learner,unknown,old])assert(member(p.person));
  return {unit:unit.id,shift:sh.id,code:sh.code,binding:binding.id,source,older};
 });
 const source=basis.source,opts=store.trainingOptions(...trainer.args,source.operation_id);
 const authority=opts.mentors.find(x=>x.person_id===mentor.person);assert(authority);
 assert(opts.revisions.some(r=>r.id===source.sop_revision_id));assert(opts.people.some(p=>p.id===learner.person));
 const config={followups:2,segments:[],realShow:null,realTry:null,hazardous:false};
 const assignment=await store.createTraining(...trainer.args,{operation_id:source.operation_id,trainee_id:learner.person,authorization_id:authority.id,revision_id:source.sop_revision_id,skill_id:source.skill_id,scale_id:source.scale_id,target_level:2,assigned_on:day,due_on:due,reason:note,variant:'classic',method_config:config,plan_reviewed:true,scenario:'development'});
 const detail=a=>store.trainingDetail(...a.args,assignment.id);
 const command=(a,command,fields)=>store.changeTraining(...a.args,{id:assignment.id,expected_revision:detail(a).rev,command,fields});
 const plan=await store.createProductionPlan(...trainer.args,{title:note,from:day,to:day,rows:[{id:assignment.id,rev:detail(trainer).rev}]});
 const filters={grant_id:'',from:day,to:day,training_page:0,task_page:0,calendar_page:0,person_page:0,skill_page:0};
 const grant=store.lc9ShiftWorkspace(...shift.args,filters).scope.grant_id;
 await store.lc9ApproveShiftPlan(...shift.args,{grant_id:grant,id:plan.id,note});
 await store.approveProductionPlan(...chief.args,{id:plan.id,kind:'head',note});
 const before=detail(mentor);assert(before.approved&&before.cap.stage);assert.equal(before.standard.revision_id,source.sop_revision_id);
 const sop=await store.libraryDetail(...trainer.args,'sop.read_twi',source.sop_revision_id);
 const twi=await store.readSopSheet(...mentor.args,assignment.id,{mode:'training',material:'twi'});
 assert.equal(sop.revision_id,source.sop_revision_id);assert.equal(twi.revision_id,sop.revision_id);assert.equal(sop.fields.length,15);assert(sop.exists);assert.deepEqual(twi.fields,sop.fields);
 await assert.rejects(store.readSopSheet(...auth('demo.shop-02').args,assignment.id,{mode:'training',material:'twi'}),e=>e.status===404);
 const twiChecks=await visual.inspectUx15TwiRoutes({trainer:{login:trainer.login,password:trainer.password},mentor:{login:mentor.login,password:mentor.password},revisionId:source.sop_revision_id,assignmentId:assignment.id,fields:sop.fields},dir);
 assert.equal(twiChecks.length,4);
 // The extra completed qualification must be backed by all training stages,
 // practical observation, numeric assessment, safety/theory and admission.
 const stages=ji2Stages('classic',config),stage=x=>command(mentor,'stage',{stage_code:x.code,held_at:day+'T08:00',duration_minutes:10,result:'completed',notes:note,witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:x.phase==='practice'?'independent':x.phase==='support'?'assigned':x.phase==='followup'?'conforms':'ready',step_position:null,next_action:'',summary:null}});
 const practicalPlan=await store.createSchedule(...trainer.args,{type:'practical',source_id:assignment.id,source_rev:detail(trainer).rev,owner_id:mentor.person,due_on:day});
 for(const s of stages.filter(s=>s.phase!=='followup'))await stage(s);
 const p=store.plannedPracticalOptions(...mentor.args,practicalPlan.id);
 const result=await store.submitPlannedPractical(...mentor.args,{request_id:randomUUID(),schedule_id:practicalPlan.id,expected_revision:p.plan.rev,assignment_rev:p.assignment.rev,practical:{assessed_on:day,method_id:p.method.id,responses:p.method.criteria.map(v=>({criterion_id:v.id,value:1,note:''})),conclusion:'basic',feedback:note}});
 await command(trainer,'qualify',{assessed_on:day,practical_id:result.practical_id,observation_state:'rated',level:2,valid_until:null,evidence:note,feedback:note});
 for(const kind of ['safety','theory'])await command(chief,'verify',{kind,evaluated_on:day,result:'pass',evidence:note,feedback:note});
 await command(chief,'admit',{decided_on:day,valid_until:null,decision:'granted',evidence:note,feedback:note});
 for(const s of stages.filter(s=>s.phase==='followup'))await stage(s);
 await command(learner,'confirm_participation',{fact_ids:detail(learner).participation.pending,note});
 assert.equal(detail(learner).state,'completed');
 // Real open personal targets, within the approved December sheet horizon.
 for(const [person,level] of [[original,3],[unknown,2]]){
  const p=await store.createDevelopment(...trainer.args,{person_id:person.person,title:note,start_on:day,due_on:due});
  await store.changeDevelopment(...trainer.args,{id:p.id,expected_revision:p.rev,command:'goal.create',fields:{skill_id:source.skill_id,scale_id:source.scale_id,target_level:level,title:note,due_on:due}});
 }
 const packet={id:null,rev:0,unit_id:basis.unit,skill_id:source.skill_id,shift_code:basis.code,min_people:3,scale_id:source.scale_id,required_level:2};
 const requirement=await store.competencyChange(...trainer.args,{command:'coverage.save',fields:packet});
 const role=store.roleDashboardOptions(...chief.args).choices.find(x=>x.profile==='LC81_TWI_PRODUCTION_HEAD');assert(role);
 const scope={grant_id:role.grant_id,unit_id:basis.unit,from:day,to:day};
 const collect=(section,actor=chief,f=scope)=>{
  const all=[];let offset=0,total;
  do{const e=store.roleDashboardEvidence(...actor.args,f,section,'','',offset);total=e.total;all.push(...e.items);offset+=e.limit}while(offset<total);
  assert.equal(all.length,total);assert.equal(new Set(all.map(x=>x.key)).size,total);return all;
 };
 const findCoverage=()=>collect('shift_coverage').find(x=>x.source.id===requirement.id);
 const initial=findCoverage();assert(initial);assert.equal(initial.minimum,3);assert.equal(initial.qualified,2);assert.equal(initial.qualification_shortfall,1);assert.equal(initial.qualification_reserve,0);
 const proof=collect('shift_coverage:'+requirement.id),passed=proof.filter(x=>x.qualified);
 assert.deepEqual(passed.map(x=>x.person_id).sort(),[original.person,learner.person].sort());
 assert(proof.some(x=>x.person_id===old.person&&!x.qualified));assert(proof.some(x=>x.person_id===unknown.person&&x.actual===null));
 const matrix=collect('shift_matrix_summary').find(x=>x.source.id===basis.binding);assert(matrix?.sheet_id&&matrix.goal_basis==='monthly');
 const cells=collect('shift_matrix:'+basis.binding),gap=cells.find(x=>x.person_id===original.person&&x.skill_id===source.skill_id),missing=cells.find(x=>x.person_id===unknown.person&&x.skill_id===source.skill_id);
 assert.equal(gap?.actual,2);assert.equal(gap.target,3);assert.equal(gap.status,'gap');
 assert.equal(missing?.actual,null);assert.equal(missing.target,2);assert.equal(missing.status,'no_fact');
 assert(matrix.gaps>0&&matrix.unconfirmed>0&&matrix.required>=2);
 const sheet=store.matrixDetail(...trainer.args,matrix.sheet_id),col=sheet.columns.findIndex(x=>x.skill_id===source.skill_id);assert(col>=0);
 for(const cell of [gap,missing]){
  const i=sheet.roster.findIndex(r=>r.person_id===cell.person_id);assert(i>=0);assert.equal(sheet.cells[i][col].target_level,cell.target);assert.equal(sheet.cells[i][col].actual,cell.actual);
 }
 const compareShift=coverage=>{
  const d=store.lc9ShiftWorkspace(...shift.args,{...filters,grant_id:grant});assert.equal(d.matrix.basis.kind,'monthly');assert.equal(d.matrix.basis.sheet_id,matrix.sheet_id);
  for(const k of ['required','met','gaps','unconfirmed','conflicts','excluded'])assert.equal(d.matrix.basis[k],matrix[k],k);
  const c=d.qualification_coverage.find(x=>x.key===coverage.key);assert(c);for(const k of ['minimum','competent','qualified','unconfirmed','qualification_shortfall','qualification_reserve'])assert.equal(c[k],coverage[k],k);
  for(const x of [gap,missing]){const i=d.matrix.people.items.findIndex(p=>p.id===x.person_id),j=d.matrix.skills.items.findIndex(s=>s.id===x.skill_id);assert(i>=0&&j>=0);assert.equal(d.matrix.cells[i][j].actual,x.actual);assert.equal(d.matrix.cells[i][j].target,x.target)}
 };
 const browserArgs={chief:{login:chief.login,password:chief.password},shift:{login:shift.login,password:shift.password},grantId:grant,bindingId:basis.binding,matrix,gap,missing};
 compareShift(initial);const screens=await visual.inspectUx16Competency({...browserArgs,coverage:initial},dir,'deficit');
 const reserveReq=await store.competencyChange(...trainer.args,{command:'coverage.save',fields:{...packet,id:requirement.id,rev:requirement.rev,min_people:1}});
 assert.equal(reserveReq.id,requirement.id);
 const reserve=findCoverage();assert.equal(reserve.minimum,1);assert.equal(reserve.qualified,2);assert.equal(reserve.qualification_shortfall,0);assert.equal(reserve.qualification_reserve,1);assert(reserve.detail.includes('доступность по графику не проверена'));
 await readFacts(db=>{
  const req=one(db,'SELECT * FROM coverage_requirement WHERE id=?',[requirement.id]);assert.equal(req.min_people,1);
  for(const row of passed){
   const q=one(db,"SELECT i.*,s.standard_revision_id FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id WHERE s.person_id=? AND i.skill_id=? AND s.state='confirmed' ORDER BY s.assessed_at DESC,coalesce(s.recorded_at,'') DESC,s.id DESC LIMIT 1",[row.person_id,source.skill_id]);
   assert.equal(q.level,2);assert.equal(q.standard_revision_id,source.sop_revision_id);assert.equal(q.scale_id,source.scale_id);
   const a=one(db,"SELECT * FROM admission_decision WHERE person_id=? AND operation_id=? ORDER BY decided_on DESC,recorded_at DESC,id DESC LIMIT 1",[row.person_id,source.operation_id]);assert(a&&a.decision==='granted'&&a.revision_id===q.standard_revision_id&&!a.revoked_at);
  }
  const oldAdm=one(db,"SELECT revision_id FROM admission_decision WHERE person_id=? AND operation_id=? ORDER BY decided_on DESC,recorded_at DESC,id DESC LIMIT 1",[old.person,source.operation_id]);assert(oldAdm&&oldAdm.revision_id!==source.sop_revision_id);
  assert.equal(one(db,"SELECT state FROM document_revision WHERE id=?",[oldAdm.revision_id]).state,'superseded');
 });
 compareShift(reserve);screens.push(...await visual.inspectUx16Competency({...browserArgs,coverage:reserve},dir,'reserve'));assert.equal(screens.length,8);
 const admin=auth('demo.access'),menuChecks=await visual.inspectUx16MenuCycle({admin:{login:admin.login,password:admin.password},shift:{login:shift.login,password:shift.password},personId:shift.person},dir);assert.equal(menuChecks.length,4);
 const foreign=store.lc9ShiftWorkspace(...otherShift.args,filters);
 assert.throws(()=>store.lc9ShiftWorkspace(...otherShift.args,{...filters,grant_id:grant}),e=>e.status===404);
 assert(!foreign.matrix.people.items.some(x=>x.id===learner.person));
 console.log('LC9_UX15_NONZERO_MONTHLY_GAP_ADMISSION_AND_RESERVE_OK',matrix.required,matrix.gaps,matrix.unconfirmed,reserve.qualified,reserve.qualification_reserve);
 return {twi:twiChecks,ux16_screens:screens,ux16_menu:menuChecks,monthly:{required:matrix.required,gaps:matrix.gaps,unconfirmed:matrix.unconfirmed},coverage:{minimum_before:3,qualified:2,shortfall:1,minimum_after:1,qualification_reserve:1,old_revision_excluded:true},foreign_shift_denied:true};
}
