// Calendar replay for lc9-demo-replay. Uses only receipts from the native API.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {frvText,composeSop,impactDecision,timeline,plus,closeDemoMatrix} from './lc9-demo-timeline.mjs';
import {ji2Stages} from '../src/modules/training/ji-v03.js';
import {expectedDashboardChoiceKeys,chiefServiceReadback,dashboardScope,instructorReadback,shiftTrainingReadback,roiReadback} from './lc9-demo-verification.mjs';
const idx=(xs,k='key')=>new Map(xs.map(p=>[p[k],p]));
const config={followups:2,segments:[],realShow:null,realTry:null,hazardous:false};
const qs=o=>new URLSearchParams(o).toString();
export async function replayHistory(c){
 const {plan,report,setDay,label,phaseTo,site,ok,user,person,loginPerson,unitIds,placeIds,opIds,staff,grants,professionIds,positionIds,shiftIds,reporting,bootstrapHead,portal,access,grant,getId,personnelLink,note,say}=c;
 const people=idx(plan.people.filter(p=>p.login),'login'),ops=idx(plan.operations),sops=idx(plan.sops),authors=idx(plan.sopAuthors,'sop'),auditPlan=idx(plan.auditPlan,'training'),practicalPlan=idx(plan.practicalPlan,'training'),approvals=idx(plan.approvalPlan,'sop');
 const docs=new Map(),revisions=new Map(),revisionTexts=new Map(),skills=new Map(),frvs=new Map(),auths=new Map(),trainings=new Map(),futureTrainings=new Map(),audits=new Map(),practicals=new Map(),tasks=new Map(),remarks=new Map(),selfs=new Map(),matrices=new Map(),effects=new Map(),transfers=new Map(),substitutions=new Map();
 const remember=(key,value)=>report.receipts[key]=value;
 const counts=()=>Object.assign(report.counts,{sops:docs.size,revisions:revisions.size,frvs:frvs.size,assignments:trainings.size,audits:audits.size,practicals:practicals.size,selfAssessments:selfs.size,tasks:tasks.size,matrices:matrices.size,closedMatrices:[...matrices.values()].filter(x=>x.state==='closed').length,currentMatrices:[...matrices.values()].filter(x=>x.state==='active').length,roi:effects.size,remarks:remarks.size,futureAssignments:futureTrainings.size,transfers:transfers.size,substitutions:substitutions.size});
 async function save(actor,ctx,text,title,code,observed_at){const o=await ok('library/open',actor,ctx);return ok('library/save',actor,{request_id:randomUUID(),context:ctx,expected_revision:o.expected_revision,title,code,observed_at,text});}
 async function frv(f){
  const a=authors.get(f.sop),ctx={kind:'frv',command:'create',id:null,revision_id:null,operation_id:getId(opIds,f.operation),origin_id:null,origin_revision:null},after=f.remeasured_on?90:60,v=await save(a.author,ctx,frvText(f,note,after),'DEMO '+f.key,null,c.day);
  const summary=(await ok('library/detail?action=frv.read_summary&id='+v.id,a.trainer)).data;assert.equal(summary.after,after);
  let result=v;if(f.state==='final')result={...v,...await ok('library/finalize',a.author,{id:v.id,expected_revision:v.rev,note})};frvs.set(f.key,result);remember(f.key,{id:v.id,state:result.state,source_sha256:result.source_sha256,summary});
 }
 async function remeasure(f){
  const a=authors.get(f.sop),old=frvs.get(f.key),doc=docs.get(f.sop);assert(old?.state==='draft'&&doc,'Missing measured baseline');const ctx={kind:'frv',command:'save',id:old.id,revision_id:null,operation_id:getId(opIds,f.operation),origin_id:null,origin_revision:null};
  const v=await save(a.author,ctx,frvText(f,note,60),'DEMO '+f.key,null,c.day);assert.notEqual(v.source_sha256,old.source_sha256);
  const summary=(await ok('library/detail?action=frv.read_summary&id='+v.id,a.trainer)).data,origin=await ok('library/origin?id='+doc.revision_id,a.trainer);assert.equal(summary.after,60);assert.equal(origin.current,false);assert.equal(origin.summary.after,90);
  const result={...v,...await ok('library/finalize',a.author,{id:v.id,expected_revision:v.rev,note})};frvs.set(f.key,result);remember(f.key+'-REMEASURE',{id:v.id,state:result.state,old_sha256:old.source_sha256,new_sha256:v.source_sha256,summary,historical:{revision_id:doc.revision_id,summary:origin.summary,current:origin.current}});
 }
 async function revision(r){
  const s=sops.get(r.sop),a=authors.get(r.sop),old=docs.get(s.key),study=plan.frvs.find(f=>f.sop===s.key),measured=study&&frvs.get(study.key),priorText=revisionTexts.get(s.key)??null;
  const remeasured=!!old&&!!study?.remeasured_on&&study.remeasured_on<=c.day&&measured?.state==='final'&&r.key===s.key+'-R2';
  // An explicit new origin is bound atomically to the new revision. Do not
  // replace the previous revision's historical source or manufacture a row.
  const bindOrigin=!!measured&&(!old||remeasured);
  const ctx={kind:'sop',command:old?'revise':'create',id:old?.id??null,revision_id:old?.revision_id??null,operation_id:getId(opIds,s.operation),origin_id:bindOrigin?measured.id:null,origin_revision:bindOrigin?measured.rev:null};
  const opened=await ok('library/open',a.author,ctx),generated=bindOrigin?opened.text:null;
  const text=composeSop(s,r,ops.get(s.operation),note,generated??priorText,!!generated),impact=impactDecision(priorText,text);
  const draft=await ok('library/save',a.author,{request_id:randomUUID(),context:ctx,expected_revision:opened.expected_revision,title:ops.get(s.operation).name,code:old?null:s.code,observed_at:null,text});docs.set(s.key,draft);revisions.set(r.key,draft);revisionTexts.set(s.key,text);
  if(bindOrigin){
   const origin=await ok('library/origin?id='+draft.revision_id,a.trainer);assert.equal(origin.study_id,measured.id);assert.equal(origin.current,true);
   assert.equal(origin.summary.after,study.remeasured_on&&!remeasured?90:60);
   if(remeasured){const historical=await ok('library/origin?id='+old.revision_id,a.trainer);assert.equal(historical.study_id,measured.id);assert.equal(historical.summary.after,90);assert.equal(historical.current,false);}
  }
  await ok('library/passport',a.author,{id:draft.id,revision_id:draft.revision_id,expected_revision:draft.rev,print_format:'portrait',changed_on:c.day});
  const detail=u=>ok('sop-approval/detail?id='+draft.revision_id,u),initial=await detail(a.author),q=r.state==='effective'?null:approvals.get(r.sop),actors={safety:a.safety,engineering:a.engineering,twi:a.trainer,director:a.director,publish:a.publisher};
  for(const login of Object.values(actors))await ok('session',login);
  await ok('sop-approval/submit',a.author,{revision_id:draft.revision_id,expected_revision:initial.document_rev,mode:q?.mode??'sequential',participants:Object.entries(actors).map(([stage,login])=>({stage,account_id:user(login).id,due_on:q?.due_on??c.day})),note});
  async function decision(stage,command='approve',actor=actors[stage]??a.author){const d=await detail(a.author);return ok('sop-approval/change',actor,{revision_id:draft.revision_id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command,stage,note});}
  for(const stage of q?q.decisions.map(k=>k==='trainer'?'twi':k):['safety','engineering','twi','director'])await decision(stage);
  if(q?.return_by)await decision(q.return_by,'return');if(q?.withdrawn)await decision(null,'cancel',a.author);
  if(!q||q.publish_on){const d=await detail(a.trainer);assert(d.impact.can_review,r.key);await ok('sop-approval/impact',a.trainer,{revision_id:draft.revision_id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,expected_impact_revision:0,decision:impact,reason:note});if(q?.publish_on){const v=await detail(a.director);await ok('sop-approval/schedule',a.director,{revision_id:draft.revision_id,round_id:v.round.id,expected_revision:v.document_rev,expected_round_revision:v.round.rev,due_on:q.publish_on,note});}else await decision('publish','publish');}
  const final=await detail(a.author);remember(r.key,{document_id:draft.id,revision_id:draft.revision_id,state:final.document_state,round:final.round?.state,impact,origin_linked:!!ctx.origin_id,...(generated&&measured?{derived_from:{study_id:measured.id,source_sha256:measured.source_sha256}}:{})});
  if(r.state==='effective'){assert.equal(final.document_state,'effective');if(!skills.has(s.operation)){const opt=await ok('competency/options?kind=skill',a.trainer),choice=opt.sops.find(x=>x.id===draft.revision_id);assert(choice,r.key+' skill source');const result=await ok('competency/change',a.trainer,{command:'skill.from_sop',fields:{category_id:opt.categories[0].id,revisions:[{id:choice.id,rev:choice.rev}]}});skills.set(s.operation,result.items[0]);}}
 }
 async function authFor(t){const key=t.instructor+'|'+t.operation;if(!auths.has(key)){const r=await ok('mentor/change',t.trainer,{kind:'authorization',command:'register',id:null,expected_revision:0,fields:{person_id:loginPerson(t.instructor).id,operation_id:getId(opIds,t.operation),valid_from:c.day,valid_to:plan.calendar.grantEnd,external_basis:note}});auths.set(key,r);}return auths.get(key).id;}
 async function training(t,future=false){
  const authority=await authFor(t),r=revisions.get(t.revision),options=await ok('training/options?operation_id='+getId(opIds,t.operation),t.trainer),scale=options.scales[0].id;
  const x=await ok('training/create',t.trainer,{operation_id:getId(opIds,t.operation),trainee_id:loginPerson(t.learner).id,authorization_id:authority,revision_id:r.revision_id,skill_id:getId(skills,t.operation),scale_id:scale,target_level:t.targetLevel,assigned_on:t.assigned_on,due_on:t.due_on,reason:note,variant:'classic',method_config:config,plan_reviewed:true,scenario:'development',...(t.retrainingSource?{retraining_source_id:getId(trainings,t.retrainingSource)}:{})});(future?futureTrainings:trainings).set(t.key,x);if(future){const d=await ok('training/detail?id='+x.id,t.trainer);assert.equal(d.state,'planned');remember(t.key,{id:x.id,assigned_on:t.assigned_on,due_on:t.due_on,state:d.state});return;}
  const detail=u=>ok('training/detail?id='+x.id,u),command=async(u,command,fields)=>ok('training/change',u,{id:x.id,expected_revision:(await detail(u)).rev,command,fields});
  if(t.state==='cancelled'){await command(t.trainer,'cancel',{reason:t.cancellationReason??note});assert.equal((await detail(t.trainer)).state,'cancelled');return;}
  if(t.state==='open')return;
  const p=people.get(t.responsible),shift=p.roles.find(r=>r.key==='shift_head');
  if(shift){const d=await detail(t.trainer),pr=await ok('training/plan-create',t.trainer,{title:'DEMO '+t.key,from:c.day,to:c.day,rows:[{id:x.id,rev:d.rev}]});await ok('lc9/shift-plan-approve',t.responsible,{grant_id:getId(grants,t.responsible+'|shift_head|'+shift.area+'|'+shift.shift),id:pr.id,note});await ok('training/plan-approve',t.head,{id:pr.id,kind:'head',note});}
  else{await command(t.responsible,'approve_responsible',{note});await command(t.head,'approve_head',{note});}
  if(['no_fact','overdue'].includes(t.state))return;
  const stages=ji2Stages('classic',config),stage=x=>command(t.instructor,'stage',{stage_code:x.code,held_at:c.day+'T08:00',duration_minutes:10,result:'completed',notes:note,witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:x.phase==='practice'?'independent':x.phase==='support'?'assigned':x.phase==='followup'?'conforms':'ready',step_position:null,next_action:'',summary:null}});
  if(t.state==='intro'){for(const s of stages.filter(s=>!['support','followup'].includes(s.phase)))await stage(s);return;}
  let pp;if(t.state==='completed')pp=await ok('calendar/create',t.trainer,{type:'practical',source_id:x.id,source_rev:(await detail(t.trainer)).rev,owner_id:loginPerson(t.instructor).id,due_on:c.day});
  for(const s of stages.filter(s=>s.phase!=='followup'))await stage(s);
  if(pp){const q=await ok('quality/planned-practical?id='+pp.id,t.instructor),p=await ok('quality/planned-practical/submit',t.instructor,{request_id:randomUUID(),schedule_id:pp.id,expected_revision:q.plan.rev,assignment_rev:q.assignment.rev,practical:{assessed_on:c.day,method_id:q.method.id,responses:q.method.criteria.map(v=>({criterion_id:v.id,value:1,note:''})),conclusion:'basic',feedback:note}});practicals.set(practicalPlan.get(t.key).key,{id:p.practical_id});await command(t.trainer,'qualify',{assessed_on:c.day,practical_id:p.practical_id,observation_state:'rated',level:2,valid_until:null,evidence:note,feedback:note});for(const kind of ['safety','theory'])await command(t.head,'verify',{kind,evaluated_on:c.day,result:'pass',evidence:note,feedback:note});await command(t.head,'admit',{decided_on:c.day,valid_until:null,decision:'granted',evidence:note,feedback:note});for(const s of stages.filter(s=>s.phase==='followup'))await stage(s);const pending=(await detail(t.learner)).participation.pending;await command(t.learner,'confirm_participation',{fact_ids:pending,note});assert.equal((await detail(t.learner)).state,'completed');}
  const ap=auditPlan.get(t.key);if(ap){const source=await detail(t.trainer),actual=source.facts.find(x=>x.stage_code==='try4'),lesson=(await ok('calendar/options?type=audit&source_id='+x.id,t.trainer)).lessons.find(l=>l.session_id===actual?.id);assert(lesson);const p=await ok('calendar/create',t.trainer,{type:'audit',source_id:x.id,source_rev:source.rev,owner_id:loginPerson(t.trainer).id,due_on:c.day,lesson_id:lesson.id}),q=await ok('quality/planned-audit?id='+p.id,t.trainer),s={id:q.lesson.session_id};assert.equal(q.lesson.id,lesson.id);assert(s.id&&q.method.criteria.length===20);const payload={schedule_id:p.id,expected_revision:q.plan.rev,workplace_id:null,expected_draft_revision:q.draft_revision,audit:{assignment_id:x.id,assignment_rev:q.assignment.rev,method_id:q.method.id,session_id:s.id,observed_on:c.day,responses:q.method.criteria.map((v,i)=>({criterion_id:v.id,value:ap.negative&&i===0?0:1,note:ap.negative&&i===0?note:''})),feedback:note}};const saved=await ok('quality/planned-audit/draft',t.trainer,payload),a=await ok('quality/planned-audit/submit',t.trainer,{...payload,expected_draft_revision:saved.rev,request_id:randomUUID()});audits.set(ap.key,{id:a.audit_id});}
 }
 async function self(s){const p=await ok('quality/self-plan/create',s.reviewer,{person_id:loginPerson(s.instructor).id,role:'instructor',reviewer_id:loginPerson(s.reviewer).id,due_on:c.day}),v=await ok('quality/self-plan?id='+p.id,s.instructor),r=await ok('quality/self-plan/submit',s.instructor,{id:p.id,expected_revision:v.rev,request_id:randomUUID(),responses:v.method.criteria.map(q=>({criterion_id:q.id,value:2,note:''}))});if(s.state==='reviewed'){const v2=await ok('quality/self-plan?id='+p.id,s.reviewer);await ok('quality/self-plan/review',s.reviewer,{id:p.id,expected_revision:v2.rev,command:'review',feedback:note});}selfs.set(s.key,{id:r.fact_id});}
 async function remark(r){const rev=revisions.get(r.revision),d=await ok('remarks/begin',r.author,{id:randomUUID(),kind:'step',revision_id:rev.revision_id,step:1,workplace_id:null});const submitted=await ok('remarks/submit',r.author,{id:d.id,expected_revision:d.rev,description:note,photo:null});const routed=await ok('remarks/change',r.recipient,{id:submitted.id,expected_revision:submitted.rev,assignment_id:null,command:'take',note:null,task:null});remarks.set(r.key,routed);}
 async function task(t){let x;if(t.source?.kind==='remark'){const v=remarks.get(t.source.key);assert(v,'No remark');const r=await ok('remarks/change',t.creator,{id:v.id,expected_revision:v.rev,assignment_id:v.routing.assignment_id,command:'task',note,task:{title:'DEMO '+t.key,owner_id:loginPerson(t.owner).id,due_on:t.due_on,priority:'normal'}});assert(r.task?.id,'Missing linked task receipt');x=await ok('tasks/detail?id='+r.task.id,t.creator);}else{let source=null;if(t.source?.kind==='audit'){const id=getId(audits,t.source.key),a=await ok('quality/detail?kind=audit&id='+id,t.creator),q=a.questions.find(v=>v.response==='no');source={kind:'audit',id,criterion_id:q.id};}x=await ok('tasks/create',t.creator,{request_id:randomUUID(),source,title:'DEMO '+t.key+(t.relatedSop?' · '+sops.get(t.relatedSop).code:''),owner_id:loginPerson(t.owner).id,due_on:t.due_on,kind:'corrective',priority:'normal'});}
  if(['verified','implemented'].includes(t.state)){x=await ok('tasks/implement',t.owner,{id:x.id,expected_revision:x.rev,result:note});if(t.state==='verified'&&!t.repeatEvidence)x=await ok('tasks/change',t.creator,{id:x.id,expected_revision:x.rev,command:'verify',fields:{outcome:'effective',evidence:note,audit_id:null,assessment_id:null}});}tasks.set(t.key,x);
 }
 async function matrix(m){const actor=plan.trainerOf(m.unit),id=getId(unitIds,m.unit),query='matrix/periods?'+qs({unit_id:id,month:m.month}),options=await ok('training/options?operation_id='+getId(opIds,plan.operations.find(x=>x.unit===m.unit).key),actor),scale=options.scales[0].id,p=await ok('matrix/period/prepare',actor,{unit_id:id,month:m.month,scale_id:scale}),v=await ok(query,actor),keys=v.draft.choices.filter(q=>[...skills.values()].some(s=>s.id===q.skill_id)).map(q=>q.key),sel=await ok('matrix/period/selection',actor,{unit_id:id,month:m.month,expected_revision:p.rev,keys,reason:note});if(m.state==='draft'){matrices.set(m.unit+'|'+m.month,{state:'draft',rev:sel.rev});return;}const q=await ok(query,actor),r=await ok('matrix/period/confirm',actor,{unit_id:id,month:m.month,expected_revision:sel.rev,token:q.draft.token});matrices.set(m.unit+'|'+m.month,r);}
 async function closeMatrix(m){
  const key=m.unit+'|'+m.month,previous=matrices.get(key);assert(previous,key);
  const closed=await closeDemoMatrix({ok,actor:plan.trainerOf(m.unit),unit:getId(unitIds,m.unit),period:previous,month:m.month,on:c.day,note});
  matrices.set(key,closed);
 }
 async function transfer(t){
  const p=person(t.person),before=await ok('employment/detail?id='+p.employment_id,bootstrapHead),prof=plan.professions.find(x=>x.key==='PROF-'+t.toUnit),pos=plan.positionPlan.find(x=>x.person===t.person),w=plan.workplaces.find(x=>x.unit===t.toUnit);
  assert.equal(before.unit_id,getId(unitIds,t.fromUnit));const e=await ok('employment/transfer',bootstrapHead,{id:p.employment_id,expected_revision:before.rev,unit_id:getId(unitIds,t.toUnit),profession_id:prof?getId(professionIds,prof.key):null,position_id:getId(positionIds,pos.position),shift_id:t.toShift?getId(shiftIds,t.toUnit+'-'+t.toShift):null,valid_from:c.day,mode:t.toShift?'shift':'day_5_2',workplace_ids:w?[getId(placeIds,w.key)]:[],reason:note});
  const old=await ok('employment/detail?id='+p.employment_id,bootstrapHead),next=await ok('employment/detail?id='+e.id,bootstrapHead);assert.equal(old.valid_to,plus(c.day,-1));assert.equal(next.valid_from,c.day);assert.equal(next.unit_id,getId(unitIds,t.toUnit));assert.equal(next.person_id,p.id);
  const manager=t.toUnit==='SHOP'?'demo.shift-'+t.toShift.toLowerCase():t.toUnit==='ENERGY'?'demo.energy-line':t.toUnit==='MECH'?'demo.line':null;assert(manager,'Unknown receiving manager');
  const link=await personnelLink({command:'assign_reporting',subject_employment_id:e.id,manager_employment_id:loginPerson(manager).employment_id,kind:'direct',valid_from:c.day,valid_to:null,note});
  staff.set(t.person,{...p,employment_id:e.id,unit:t.toUnit});reporting.set(t.person,link);transfers.set(t.key,e);remember(t.key,{...e,reporting_id:link.id});
 }
 async function substitute(s){
  const actor='demo.shop',gid=getId(grants,actor+'|production_head|SHOP|'),primary=loginPerson(s.subject),replacement=loginPerson(s.manager),query='lc9/leadership-management?grant_id='+gid;
  const view=await ok(query,actor),pair=view.substitutions.pairs.find(p=>p.primary_employment_id===primary.employment_id&&p.replacement_employment_id===replacement.employment_id);assert(pair,'Missing eligible substitute pair');
  const link=await ok('lc9/leadership-management/change',actor,{grant_id:gid,command:'assign_substitute',primary_employment_id:pair.primary_employment_id,primary_grant_id:pair.primary_grant_id,replacement_employment_id:pair.replacement_employment_id,replacement_grant_id:pair.replacement_grant_id,valid_to:s.to,note});
  assert.equal((await ok(query,actor)).substitutions.current.find(x=>x.id===link.id).effective,false,'Reporting must not grant access');
  const scope=people.get(s.subject).roles.find(r=>r.key==='shift_head'),g=await grant(people.get(s.manager),scope,s.to);
  assert.equal((await ok(query,actor)).substitutions.current.find(x=>x.id===link.id).effective,true);
  substitutions.set(s.key,link);remember(s.key,{id:link.id,grant_id:g.grant_id,valid_from:s.from,valid_to:s.to});
 }
 async function verifyRepeat(chain){const t=plan.tasks.find(x=>x.key===chain.action),x=tasks.get(t.key);assert(x);const v=await ok('tasks/change',t.creator,{id:x.id,expected_revision:x.rev,command:'verify',fields:{outcome:'effective',evidence:note,audit_id:getId(audits,chain.positiveAudit),assessment_id:null}});tasks.set(t.key,v);}
 const events=timeline(plan,{frv,remeasure,revision,training,remark,self,task,transfer,substitute,matrix,closeMatrix,verifyRepeat,futureTraining:t=>training(t,true)});
 for(const e of events){setDay(e.d);label(e.key);try{await e.fn();}finally{counts();}if(report.lastMonth!==c.day.slice(0,7)){report.lastMonth=c.day.slice(0,7);say('month',report.lastMonth);}}
 setDay(plan.calendar.slice);
 for(const p of plan.roi){label(p.key);const opts=await ok('roi/options',portal),available=opts.actions.filter(a=>a.unit_id===getId(unitIds,p.unit)),source=plan.tasks.find(t=>t.unit===p.unit&&(p.key!=='ROI-03'||t.state==='implemented')&&(!p.fact||t.state==='verified'&&t.created_on<'2026-11-01')&&available.some(x=>x.id===tasks.get(t.key)?.id));assert(source,'ROI requires available source '+p.key);const inputs={annualGross:p.plan?.gross??p.fact?.gross??1000,investment:p.plan?.cost??p.fact?.cost??0,annualCost:0},r=await ok('roi/create',portal,{study_id:null,action_id:getId(tasks,source.key),owner_id:loginPerson(plan.trainerOf(p.unit)).id,unit_id:getId(unitIds,p.unit),currency:'RUB',method:'direct',title:p.title,plan:inputs,plan_basis:note,review_due:'2026-12-20'});effects.set(p.key,r);if(p.fact){await ok('roi/measure',portal,{id:r.id,expected_revision:r.rev,inputs:{annualGross:p.fact.gross,investment:p.fact.cost,annualCost:0},evidence:note,action_ids:[getId(tasks,source.key)]});const v=await ok('roi/detail?id='+r.id,'demo.roi-register'),f=await ok('roi/change','demo.roi-register',{id:r.id,expected_revision:v.rev,command:'fact.create',fields:{period_from:'2026-11-01',period_to:'2026-11-30',gross_minor:p.fact.gross*100,recurring_minor:0,investment_minor:p.fact.cost*100,evidence:note}});if(p.fact.state==='confirmed'){const w=await ok('roi/detail?id='+r.id,'demo.roi-verify');await ok('roi/change','demo.roi-verify',{id:r.id,expected_revision:w.rev,command:'fact.confirm',fields:{fact_id:f.id,fact_rev:f.rev,note}});}}counts();}
 // Separate successful domain writes from readback. A failure below must
 // never misrepresent a complete write phase as a completed acceptance.
 counts();
 for(const key of ['sops','revisions','frvs','assignments','audits','practicals','selfAssessments','tasks'])assert.equal(report.counts[key],plan.expectedCounts[key],key);
 for(const [key,n] of Object.entries({matrices:plan.matrixPeriods.length,roi:plan.roi.length,remarks:plan.remarkPlan.length,futureAssignments:plan.januaryPlans.length,transfers:plan.transfers.length,substitutions:plan.substitutions.length}))assert.equal(report.counts[key],n,key);
 assert.equal(report.counts.closedMatrices,77,'Historical monthly sheets must be frozen at month end');assert.equal(report.counts.currentMatrices,7,'Current monthly sheets remain active');
 report.historyWritten=true;
 phaseTo('role-readback');
 report.verification={trainers:{},shifts:{},roi:null,accountsChecked:0,dashboardsChecked:0};
 for(const p of plan.people.filter(p=>p.login)){
  label(p.login);
  const opts=await ok('center/role-options',p.login);assert.equal(opts.day,plan.calendar.slice,'Server as-of date');
  const expected=expectedDashboardChoiceKeys(p,key=>getId(unitIds,key),site);
  const actual=opts.choices.map(ch=>ch.profile+'|'+ch.unit_id).sort();
  assert.deepEqual(actual,expected,'Unexpected dashboard choices for '+p.login);
  report.verification.accountsChecked++;
  report.roleChecks[p.login]=[];
  for(const choice of opts.choices){
   label(p.login+'|'+choice.profile);
   const scope=dashboardScope(choice,opts.day),view=await ok('center/role-view?'+qs(scope),p.login);
   assert.equal(view.day,opts.day);assert.equal(view.choice.grant_id,choice.grant_id);
   report.roleChecks[p.login].push({profile:choice.profile,sections:view.sections,activity:view.activity??null});
   report.verification.dashboardsChecked++;
   if(choice.profile==='LC81_TWI_CHIEF_ENGINEER'){
    // The scenario independently declares the service and its three
    // departments. The factory-level signing grant still has its original ID.
    const appointment=p.roles.find(r=>r.key==='chief_engineer');
    assert.equal(appointment.area,'SITE');
    assert.equal(p.unit,'ENG');
    const expectedUnits=['MECH','ENERGY','ELECTRO'].map(key=>getId(unitIds,key));
    const signingGrant=grants.get(p.login+'|chief_engineer|SITE|');
    assert(signingGrant,'Original engineering appointment missing');
    report.verification.chief=chiefServiceReadback(choice,getId(unitIds,'ENG'),expectedUnits,signingGrant);
    chiefServiceReadback(view.choice,getId(unitIds,'ENG'),expectedUnits,signingGrant);
    console.log('LC9_DEMO_CHIEF_SERVICE_SCOPE_AND_SIGNING_GRANT_OK',report.verification.chief.total);
   }
   if(choice.profile==='LC81_TWI_INTERNAL_TRAINER'){
    const expected=plan.people.filter(x=>x.roles.some(r=>r.key==='instructor')&&plan.trainerOf(x.unit)===p.login).map(x=>({person_id:loginPerson(x.login).id,login:x.login,status:plan.expectedInstructors[x.login]}));
    const evidence=await ok('center/role-evidence?'+qs({...scope,section:'instructors',status:''}),p.login);
    // Record actual non-personal counts first for diagnostics even on mismatch.
    const s=view.sections.find(x=>x.id==='instructors');
    report.verification.trainers[p.login]={total:s?.total??null,statuses:Object.fromEntries((s?.statuses??[]).map(x=>[x.key,x.count]))};
    report.verification.trainers[p.login]=instructorReadback(view,evidence,expected);
   }
   if((p.login==='demo.shop'&&choice.profile==='LC81_TWI_PRODUCTION_HEAD')||(p.login==='demo.production'&&choice.profile==='LC81_TWI_PRODUCTION_DIRECTOR')||(p.login==='demo.commercial'&&choice.profile==='LC81_TWI_COMMERCIAL_DIRECTOR')){
    const scopePrefix=p.login==='demo.commercial'?'WAREHOUSE-':'SHOP-';
    const allPlans=idx([...plan.trainingPlan,...plan.januaryPlans]);
    const expected=Object.fromEntries(Object.entries(plan.expectedShiftTraining).filter(([k])=>k.startsWith(scopePrefix)).map(([k,states])=>{
     const unit=k.slice(0,k.lastIndexOf('-'));
     return [k,{unit_id:getId(unitIds,unit),shift_id:getId(shiftIds,k),rows:Object.entries(states).flatMap(([status,keys])=>keys.map(key=>{
      const t=allPlans.get(key);assert(t,key);
      return {key,id:getId(t.notCountedInYear?futureTrainings:trainings,key),person_id:loginPerson(t.learner).id,status};
     }))}];
    }));
    const firstPage=await ok('center/role-evidence?'+qs({...scope,section:'shift_training',status:'',offset:0}),p.login);
    const evidence={...firstPage,items:[...firstPage.items]};
    for(let offset=firstPage.items.length;offset<firstPage.total;){
     const page=await ok('center/role-evidence?'+qs({...scope,section:'shift_training',status:'',offset}),p.login);
     assert.equal(page.total,firstPage.total);assert(page.items.length>0,'Missing shift evidence page');evidence.items.push(...page.items);offset+=page.items.length;
    }
    report.verification.shifts[p.login]=shiftTrainingReadback(view,evidence,expected);
   }
  }
 }
 phaseTo('roi-readback');label('ROI-REPORT');
 const money=await ok('center/view?'+qs({kind:'analytics.read',unit_id:'',from:plan.calendar.from,to:plan.calendar.slice}),portal);
 const mine=await ok('roi/fact-queue?mode=mine&offset=0','demo.roi-register'),review=await ok('roi/fact-queue?mode=review&offset=0','demo.roi-verify');
 report.verification.roi=roiReadback(money,mine,review,getId(effects,'ROI-02'));
 const nonFinancial=await ok('center/view?'+qs({kind:'analytics.read',unit_id:'',from:plan.calendar.from,to:plan.calendar.slice}),'demo.director');
 assert.equal(nonFinancial.currencies,null,'Money must not leak to director without finance scope');
 await assert.rejects(ok('roi/fact-queue?mode=review&offset=0','demo.roi-register'),e=>e.status===403);
 await assert.rejects(ok('roi/fact-queue?mode=mine&offset=0','demo.roi-verify'),e=>e.status===403);
 report.roleReadbackComplete=true;

}
