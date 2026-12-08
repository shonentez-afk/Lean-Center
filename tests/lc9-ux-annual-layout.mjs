// Private synthetic annual copy only. No account data, keys or checkpoints
// in the evidence directory. Fixed site date matches the replay readback.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {randomUUID,createHash} from 'node:crypto';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {createNativeWorkBrowser} from './lc9-native-work-browser.mjs';
import {scenarioVersion,seed,people,units,shifts,trainingPlan,operations,controlChain,tasks} from '../tools/lc9-demo-plan.mjs';
import {pilotSql} from '../server/lc74-store.mjs';
import {one as sqlOne,rows as sqlRows} from '../src/core/primitives.js';
import {auditDetails,actionRows} from '../src/modules/training/audit-domain.js';
import {auditRegistry} from '../src/modules/training/audit-analytics.js';
import {RC1_CRITERIA} from '../src/modules/training/builtin-forms.js';
import {inspectUx15Nonzero} from './lc9-ux15-nonzero.mjs';
const source=path.resolve(process.argv[2]||''),dir=path.resolve(process.argv[3]||'');
assert(process.argv.length===4&&/^lc9-demo-/.test(path.basename(source))&&await fs.realpath(source)===source);
assert(path.basename(dir)==='lc9-ux-evidence'&&!dir.startsWith(source+path.sep),'Separate evidence directory required');
const report=JSON.parse(await fs.readFile(path.join(source,'INCOMPLETE.json'),'utf8'));
assert.equal(report.scenario,scenarioVersion);assert.equal(report.seed,seed);assert(report.generationComplete);
const accounts=JSON.parse(await fs.readFile(path.join(source,'private-logins.json'),'utf8'));assert.equal(accounts.length,110);assert(accounts.every(x=>x.login.startsWith('demo.')));
const cases=[
 ['INTERNAL_TRAINER','demo.trainer-engineering',true],
 ['UNIT_HEAD','demo.head-mech',true],
 ['LINE_MANAGER','demo.line',true],
 ['CHIEF_ENGINEER','demo.chief-engineer',true],
 ['SAFETY_HEAD','demo.safety',true],
 ['PRODUCTION_HEAD','demo.shop',true],
 ['PRODUCTION_DIRECTOR','demo.production',true],
 ['COMMERCIAL_DIRECTOR','demo.commercial',true],
 ['DIRECTOR','demo.director',true],
 ['TWI_PORTAL_HEAD','demo.portal-owner',true],
 ['SHIFT_HEAD','demo.shift-a',false,'lc9.shift.read'],
 ['REFERENCE_ADMIN','demo.references',false,'org.read'],
 ['ACCESS_ADMIN','demo.access',false,'lc9.admin.overview'],
 ['TRAINEE','demo.learner',false,'plan.read'],
 ['INSTRUCTOR','demo.mech-01',false,'plan.read']
].map(([profile,login,transferred,start])=>{const a=accounts.find(x=>x.login===login);assert(a,profile);return {profile,login,password:a.password,transferred,start}});
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-ux-annual-'));let store,server,visual,summaryPeriodChecks=[];
mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-02T05:00:00Z')});
try{
 const original=await openSecureQA({dataDir:path.join(source,'data'),nativeOnly:true});
 try{await original.copyCheckpoint(path.join(root,'data'))}finally{await original.close()}
 store=await openSecureQA({dataDir:path.join(root,'data'),nativeOnly:true});
 visual=await createNativeWorkBrowser(root,()=>server);
 server=createSecureQAServer({store,origin:visual.origin,cloudAiEnabled:false,editorAiEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 await visual.inspectUxAnnualDashboards(cases,dir);
 // Add an exact calendar acceptance fixture AFTER the existing visual run,
 // so no previous dashboard or MP baseline is changed. All mutations are
 // through native commands on the already-disposable checkpoint.
 const auth=login=>{const p=accounts.find(a=>a.login===login);assert(p,'Missing UX-6 fixture account');const a=store.authenticate(p.login,p.password);assert(a,'UX-6 fixture authentication failed');return {login:p.login,password:p.password,person:a.person_id,args:[a.id,a.credential_revision]}};
 // Independently reconcile each visible watch row against the persisted
 // completed native L1 facts, exact auditor + operation unit. The selected
 // scope must not be widened by a row or a forged unit filter.
 {
  const {SQL}=await pilotSql(),bytes=await fs.readFile(path.join(root,'data','secure.lc81')),magic=Buffer.from('LC81QA1\n'),off=magic.length+65;
  assert(bytes.subarray(0,magic.length).equals(magic));assert.equal(bytes.subarray(magic.length,off).toString(),createHash('sha256').update(bytes.subarray(off)).digest('hex')+'\n');
  const db=new SQL.Database(bytes.subarray(off));
  try{
   const audits=auditRegistry(db).filter(x=>x.state==='final'&&!x.legacy_context_json&&['TWI_L1_RC1','TWI_L1_APP13'].includes(x.method_code)&&x.observed_at.slice(0,10)<='2026-12-02');
   const checks=[];
   for(const x of cases.filter(x=>['UNIT_HEAD','LINE_MANAGER','CHIEF_ENGINEER','PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR','TWI_PORTAL_HEAD'].includes(x.profile))){
    const a=auth(x.login),opts=store.roleDashboardOptions(...a.args),choice=opts.choices.find(v=>v.profile==='LC81_TWI_'+x.profile);
    assert(choice);const scope={grant_id:choice.grant_id,unit_id:'',from:'2026-12-01',to:'2026-12-02'},view=store.roleDashboardView(...a.args,scope),watch=view.sections.find(s=>s.id==='trainer_audit_watch');assert(watch);
    const outside=sqlRows(db,'SELECT id FROM org_unit WHERE archived=0').find(u=>!choice.units.some(v=>v.id===u.id));
    if(outside)assert.throws(()=>store.roleDashboardView(...a.args,{...scope,unit_id:outside.id}),e=>e.status===403);
    assert.equal(watch.availability,'available',x.profile+' · сводка в точной области');
    const e=store.roleDashboardEvidence(...a.args,scope,watch.id,'','',0);assert.equal(e.total,watch.total);assert.equal(e.items.length,e.total);
    for(const row of e.items){
     assert(choice.units.some(u=>u.id===row.unit_id));
     const expected=audits.filter(q=>q.auditor_id===row.person_id&&q.unit_id===row.unit_id);
     const last=expected.map(q=>q.observed_at.slice(0,10)).sort().at(-1)??null;
     assert.equal(row.date,last);assert.equal(row.status,last?'fact':'no_fact');
     if(last&&row.route)assert(expected.some(q=>q.id===row.route.id&&q.observed_at.slice(0,10)===last));else assert.equal(row.route,null);
     if(choice.leadership)assert.equal(row.route,null,'Management-only summary cannot expose audit IDs');
    }
    checks.push({profile:x.profile,availability:'available',total:e.total,facts:e.items.filter(r=>r.status==='fact').length});
   }
   assert(checks.some(x=>x.availability==='available'&&x.facts>0),'At least one permitted real L1 date must be independently verified');
   await fs.writeFile(path.join(dir,'ux7f-trainer-watch-readback.json'),JSON.stringify(checks,null,2)+'\n');
   console.log('LC9_UX7F_TRAINER_WATCH_INDEPENDENT_ANNUAL_READBACK_OK',checks.length);
   // Exact expected year structure from the scenario, independent of dashboard choices.
   const byUnit=key=>{const u=sqlOne(db,'SELECT id FROM org_unit WHERE code=? AND archived=0',['DEMO-'+key]);assert(u,key);return u.id};
   const byShift=key=>{const s=sqlOne(db,'SELECT id FROM work_shift WHERE code=? AND archived=0',['DEMO-SHOP-'+key]);assert(s,key);return s.id};
   const sorted=xs=>[...xs].sort();
   const shiftA=auth('demo.shift-a'),shiftB=auth('demo.shift-b');
   const shiftFilter={grant_id:'',from:'2026-01-01',to:'2026-12-02',training_page:0,task_page:0,calendar_page:0,person_page:0,skill_page:0};
   const shiftView=store.lc9ShiftWorkspace(...shiftA.args,shiftFilter),otherShiftView=store.lc9ShiftWorkspace(...shiftB.args,shiftFilter);
   assert.equal(shiftView.scope.unit_id,byUnit('SHOP'));assert.equal(shiftView.scope.shift_id,byShift('A'));
   assert.equal(otherShiftView.scope.shift_id,byShift('B'));
   assert(shiftView.grants.every(g=>g.unit_id===byUnit('SHOP')&&g.shift_id===byShift('A')));
   assert.throws(()=>store.lc9ShiftWorkspace(...shiftA.args,{...shiftFilter,grant_id:otherShiftView.scope.grant_id}),e=>e.status===404);
   const expectedShiftPeople=sqlRows(db,"SELECT DISTINCT a.person_id FROM person_assignment a JOIN person p ON p.id=a.person_id JOIN lc9_work_regime r ON r.employment_id=a.id WHERE a.unit_id=? AND a.shift_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? AND p.archived=0 AND r.mode='shift'",[byUnit('SHOP'),byShift('A'),shiftView.day,shiftView.day]).map(r=>r.person_id);
   assert(expectedShiftPeople.length>0);
   const personIds=[];
   for(let p=0;p<Math.ceil(shiftView.matrix.people.total/shiftView.matrix.people.size);p++)personIds.push(...store.lc9ShiftWorkspace(...shiftA.args,{...shiftFilter,person_page:p}).matrix.people.items.map(x=>x.id));
   assert.deepEqual(sorted(personIds),sorted(expectedShiftPeople));assert.equal(shiftView.totals.people,expectedShiftPeople.length);
   for(const [key,field] of [['training','training_page'],['tasks','task_page'],['calendar','calendar_page']]){
    const first=shiftView[key];for(let p=0;p<Math.ceil(first.total/first.size);p++){
     const chunk=store.lc9ShiftWorkspace(...shiftA.args,{...shiftFilter,[field]:p})[key];
     assert(chunk.items.every(x=>!x.person_id||expectedShiftPeople.includes(x.person_id)),key+' must not reveal other shifts');
    }
   }
   // Period analytics starts from exact role / service, and every displayed
   // count has a paged, independently reauthorized contribution list.
   const chief=auth('demo.chief-engineer'),chiefOptions=store.centerOptions(...chief.args,'analytics.read');
   assert.equal(chiefOptions.default_unit,byUnit('ENG'));assert.equal(chiefOptions.profile_scope.profile,'LC81_TWI_CHIEF_ENGINEER');
   const chiefScope={grant_id:chiefOptions.profile_scope.grant_id,unit_id:'',from:'2026-01-01',to:'2026-12-02'};
   const chiefView=store.roleDashboardView(...chief.args,chiefScope),chiefModel=chiefView.period_analytics;
   const departments=['MECH','ENERGY','ELECTRO'].map(byUnit);
   assert.equal(chiefView.choice.unit_id,byUnit('ENG'));
   assert.deepEqual(sorted(chiefView.choice.units.map(x=>x.id)),sorted(departments));
   assert.deepEqual(sorted(chiefModel.scope.unit_ids),sorted(departments));
   // Reconcile the chart with independent published revisions and operations
   // without one, from the isolated persisted annual checkpoint.
   const chiefOps=sqlRows(db,'SELECT id,unit_id FROM operation WHERE archived=0').filter(o=>departments.includes(o.unit_id));
   const effective=sqlRows(db,"SELECT r.id,d.operation_id FROM document_revision r JOIN document d ON d.id=r.document_id WHERE d.kind='sop' AND d.archived=0 AND r.state='effective'").filter(r=>chiefOps.some(o=>o.id===r.operation_id));
   const expectedKeys=[...effective.map(r=>r.id),...chiefOps.filter(o=>!effective.some(r=>r.operation_id===o.id)).map(o=>'operation:'+o.id)];
   const chiefSop=chiefView.sections.find(x=>x.id==='sop');
   assert.equal(chiefSop.total,expectedKeys.length);
   assert.deepEqual(sorted(chiefSop.unit_breakdown.map(u=>u.id)),sorted(departments));
   assert.equal(chiefSop.unit_breakdown.reduce((n,u)=>n+u.total,0),expectedKeys.length);
   let chiefEvidence=[],chiefOffset=0;
   do{const e=store.roleDashboardEvidence(...chief.args,chiefScope,'sop','','',chiefOffset);assert.equal(e.total,expectedKeys.length);chiefEvidence.push(...e.items);chiefOffset+=e.limit}while(chiefOffset<expectedKeys.length);
   assert.deepEqual(sorted(chiefEvidence.map(x=>x.key)),sorted(expectedKeys));assert(chiefEvidence.every(x=>departments.includes(x.unit_id)));
   for(const u of chiefSop.unit_breakdown)for(const state of u.statuses){
    const e=store.roleDashboardEvidence(...chief.args,chiefScope,'sop',state.key,'',0,u.id);
    assert.equal(e.total,state.count);assert(e.items.every(x=>x.unit_id===u.id&&x.status===state.key));
   }
   for(const outside of ['SHOP','WASTE'].map(byUnit)){
    assert.throws(()=>store.roleDashboardView(...chief.args,{...chiefScope,unit_id:outside}),e=>e.status===403);
    assert.throws(()=>store.roleDashboardEvidence(...chief.args,chiefScope,'sop','','',0,outside),e=>e.status===403);
   }
   const director=auth('demo.director'),production=auth('demo.shop');
   for(const [a,profile] of [[director,'LC81_TWI_DIRECTOR'],[production,'LC81_TWI_PRODUCTION_HEAD']]){
    const choice=store.roleDashboardOptions(...a.args).choices.find(x=>x.profile===profile);assert(choice);
    assert(choice.units.some(x=>x.id===byUnit('SHOP'))&&choice.units.some(x=>x.id===byUnit('WASTE')),profile+' own production scope preserved');
   }
   await fs.writeFile(path.join(dir,'chief-service-sop-readback.json'),JSON.stringify({departments:chiefSop.unit_breakdown.map(u=>({name:u.name,total:u.total})),total:expectedKeys.length,effective:effective.length,missing:expectedKeys.length-effective.length,outside_denied:['SHOP','WASTE'],director_and_production_scope_preserved:true},null,2)+'\n');
   console.log('LC9_CHIEF_SERVICE_INDEPENDENT_SOP_READBACK_OK',expectedKeys.length,effective.length);
   const periodChecks=[];
   for(const x of cases.filter(x=>['CHIEF_ENGINEER','INTERNAL_TRAINER','PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR','TWI_PORTAL_HEAD'].includes(x.profile))){
    const a=auth(x.login),choice=store.roleDashboardOptions(...a.args).choices.find(v=>v.profile==='LC81_TWI_'+x.profile);assert(choice);
    const scope={grant_id:choice.grant_id,unit_id:'',from:'2026-01-01',to:'2026-12-02'},model=store.roleDashboardView(...a.args,scope).period_analytics;
    let checked=0;
    for(const series of model.series.filter(s=>s.availability==='available'))for(const r of series.months)for(const [kind,v] of Object.entries(r.values)){
     // Verify all nonzero cells (and the first empty cell) against the exact
     // authorized evidence; dates must be inside the actual month.
     if(!v.count&&r!==series.months[0])continue;
     let offset=0,all=[];
     do{const e=store.roleDashboardEvidence(...a.args,scope,v.id,'','',offset);assert.equal(e.total,v.count);all.push(...e.items);offset+=e.limit}while(offset<v.count);
     assert.equal(all.length,v.count);assert.equal(new Set(all.map(x=>x.key)).size,all.length);
     assert(all.every(x=>x.date.startsWith(r.key.slice(-7))&&model.scope.unit_ids.includes(x.unit_id)));
     if(kind==='fact'&&series.id==='sop')for(const row of all){const v=sqlOne(db,'SELECT state,effective_at FROM document_revision WHERE id=?',[row.key]);assert.equal(v?.state,'effective');assert.equal(v.effective_at.slice(0,10),row.date)}
     checked++;
    }
    periodChecks.push({profile:x.profile,checked});
   }
   assert(periodChecks.some(x=>x.checked>0));
   summaryPeriodChecks=periodChecks;
   const competencyChecks=[];
   for(const x of cases.filter(x=>['PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR'].includes(x.profile))){
    const a=auth(x.login),opts=store.roleDashboardOptions(...a.args),choice=opts.choices.find(v=>v.profile==='LC81_TWI_'+x.profile);
    assert(choice);
    const scope={grant_id:choice.grant_id,unit_id:'',from:'2026-12-01',to:'2026-12-02'},view=store.roleDashboardView(...a.args,scope);
    const matrix=view.sections.find(s=>s.id==='shift_matrix_summary'),coverage=view.sections.find(s=>s.id==='shift_coverage');
    assert(matrix&&coverage);
    const collect=(section,scopeFilter=scope)=>{
     let offset=0,result=[],total;
     do{const page=store.roleDashboardEvidence(...a.args,scopeFilter,section,'','',offset);total=page.total;result.push(...page.items);offset+=page.limit;}while(offset<total);
     assert.equal(result.length,total);assert.equal(new Set(result.map(r=>r.key)).size,result.length);return result;
    };
    if(x.profile==='PRODUCTION_HEAD'){
     const shop=byUnit('SHOP'),areas=[byUnit('WASTE'),byUnit('INSUL')];
     assert.deepEqual(sorted(choice.units.map(u=>u.id)),sorted([shop,...areas]));
     const managed=collect('managed_shifts'),productionAreas=collect('production_areas');
     assert.deepEqual(sorted(productionAreas.map(r=>r.unit_id)),sorted(areas));
     assert.equal(managed.length,3);assert(managed.every(r=>r.unit_id===shop));
     const shiftIds=managed.map(r=>sqlOne(db,'SELECT shift_id FROM lc9_shift_unit WHERE id=?',[r.source.id])?.shift_id);
     assert.deepEqual(sorted(shiftIds),sorted(['A','B','C'].map(byShift)));
     assert.equal(matrix.availability,'available','The confirmed shop shifts must not be masked in this synthetic year');
    }
    if(matrix.availability==='restricted'){assert.equal(matrix.total,null);continue}
    const summaries=collect(matrix.id),covered=collect(coverage.id);
    assert.equal(matrix.total,summaries.length);assert.equal(coverage.total,covered.length);
    for(const row of summaries){
     const binding=sqlOne(db,'SELECT * FROM lc9_shift_unit WHERE id=?',[row.source.id]);assert(binding&&binding.unit_id===row.unit_id&&choice.units.some(u=>u.id===binding.unit_id));
     const members=sqlRows(db,"SELECT DISTINCT a.person_id FROM person_assignment a JOIN person p ON p.id=a.person_id JOIN lc9_work_regime r ON r.employment_id=a.id WHERE a.unit_id=? AND a.shift_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? AND p.archived=0 AND r.mode='shift'",[binding.unit_id,binding.shift_id,view.day,view.day]);
     const memberIds=new Set(members.map(p=>p.person_id)),cells=collect('shift_matrix:'+binding.id),required=cells.filter(r=>r.target!==null&&!['conflict','not_applicable'].includes(r.status));
     assert.equal(row.people,memberIds.size);assert(cells.every(r=>memberIds.has(r.person_id)&&r.unit_id===binding.unit_id&&r.route===null));
     assert.equal(row.required,required.length);assert.equal(row.met,required.filter(r=>r.actual!==null&&r.actual>=r.target).length);assert.equal(row.gaps,required.filter(r=>r.actual!==null&&r.actual<r.target).length);assert.equal(row.unconfirmed,required.filter(r=>r.actual===null).length);
     assert.equal(row.required,row.met+row.gaps+row.unconfirmed);
     for(const cell of cells){
      const target=sqlOne(db,"SELECT r.* FROM role_requirement r JOIN person_assignment a ON a.profession_id=r.profession_id WHERE a.person_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? AND r.skill_id=? AND r.valid_from<=? AND coalesce(r.valid_to,'9999-12-31')>=?",[cell.person_id,view.day,view.day,cell.skill_id,view.day,view.day]);
      if(row.goal_basis==='monthly'){
       const sheet=sqlOne(db,'SELECT * FROM competency_matrix WHERE id=?',[row.sheet_id]);assert(sheet&&sheet.state==='active'&&sheet.unit_id===row.unit_id);
       assert(JSON.parse(sheet.roster_json).some(r=>r.person_id===cell.person_id));assert(JSON.parse(sheet.columns_json).some(c=>c.skill_id===cell.skill_id));
       const explicit=sqlRows(db,"SELECT g.target_json FROM development_goal g JOIN development_plan p ON p.id=g.plan_id WHERE p.person_id=? AND g.skill_id=? AND p.state='active' AND g.state='open' AND p.start_on<=? AND g.due_on<=?",[cell.person_id,cell.skill_id,view.day,sheet.target_on]).map(x=>JSON.parse(x.target_json)).filter(x=>x.scale_id===sheet.scale_id&&[1,2,3,4].includes(x.target_level)).map(x=>x.target_level);
       const levels=[...explicit,...(target?.scale_id===sheet.scale_id&&[1,2,3,4].includes(target.required_level)?[target.required_level]:[])];
       assert.equal(cell.target,cell.applicability==='exclude'?null:levels.length?Math.max(...levels):null);
      }else assert.equal(cell.target,target?.required_level??null);
      if(cell.actual!==null){
       const fact=sqlOne(db,"SELECT i.*,s.standard_revision_id,s.assessed_at FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id WHERE s.person_id=? AND i.skill_id=? AND s.state='confirmed' AND substr(s.assessed_at,1,10)<=? ORDER BY s.assessed_at DESC,coalesce(s.recorded_at,'') DESC,s.id DESC LIMIT 1",[cell.person_id,cell.skill_id,view.day]);
       assert(fact);assert.equal(cell.actual,fact.level);assert.equal(fact.observation_state,'rated');assert(!fact.valid_until||fact.valid_until>=view.day);
       if(row.goal_basis==='monthly')assert.equal(fact.scale_id,sqlOne(db,'SELECT scale_id FROM competency_matrix WHERE id=?',[row.sheet_id]).scale_id);
       else if(target)assert.equal(fact.scale_id,target.scale_id);
      }
     }
     const outside=choice.units.find(u=>u.id!==binding.unit_id);
     if(outside)assert.throws(()=>collect('shift_matrix:'+binding.id,{...scope,unit_id:outside.id}),e=>e.status===404);
    }
    for(const row of covered){
     const req=sqlOne(db,'SELECT * FROM coverage_requirement WHERE id=?',[row.source.id]),evidence=collect('shift_coverage:'+row.source.id);
     assert(req&&req.unit_id===row.unit_id&&req.shift_code);
     assert.equal(row.minimum,req.min_people);assert.equal(row.competent,evidence.filter(r=>r.meets).length);assert.equal(row.qualified,evidence.filter(r=>r.qualified).length);assert.equal(row.unconfirmed,evidence.filter(r=>r.actual===null).length);assert(row.qualified<=row.competent);
     assert.equal(row.qualification_shortfall,Math.max(0,req.min_people-row.qualified));
     assert.equal(row.qualification_reserve,Math.max(0,row.qualified-req.min_people));
     const shift=sqlOne(db,'SELECT id FROM work_shift WHERE code=? AND archived=0',[req.shift_code]);assert(shift);
     const expected=sqlRows(db,"SELECT DISTINCT a.person_id FROM person_assignment a JOIN person p ON p.id=a.person_id JOIN lc9_work_regime r ON r.employment_id=a.id WHERE a.unit_id=? AND a.shift_id=? AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=? AND p.archived=0 AND r.mode='shift'",[req.unit_id,shift.id,view.day,view.day]).map(r=>r.person_id);
     assert.deepEqual(sorted(evidence.map(r=>r.person_id)),sorted(expected));
     const skill=sqlOne(db,'SELECT operation_id FROM skill WHERE id=?',[req.skill_id]);assert(skill);
     for(const cell of evidence){
      assert.equal(cell.target,req.required_level);
      assert.equal(cell.meets,cell.actual!==null&&cell.actual>=req.required_level);
      if(cell.actual!==null){
       const fact=sqlOne(db,"SELECT i.*,s.standard_revision_id FROM assessment_item i JOIN assessment_session s ON s.id=i.session_id WHERE s.person_id=? AND i.skill_id=? AND s.state='confirmed' AND substr(s.assessed_at,1,10)<=? ORDER BY s.assessed_at DESC,coalesce(s.recorded_at,'') DESC,s.id DESC LIMIT 1",[cell.person_id,req.skill_id,view.day]);
       assert(fact);assert.equal(cell.actual,fact.level);assert.equal(fact.scale_id,req.scale_id);assert.equal(fact.observation_state,'rated');assert(!fact.valid_until||fact.valid_until>=view.day);
       if(cell.qualified&&skill.operation_id){
        const adm=sqlOne(db,"SELECT * FROM admission_decision WHERE person_id=? AND operation_id=? AND decided_on<=? ORDER BY decided_on DESC,recorded_at DESC,id DESC LIMIT 1",[cell.person_id,skill.operation_id,view.day]);
        assert(adm);assert.equal(adm.decision,'granted');assert.equal(adm.revision_id,fact.standard_revision_id);assert(!adm.valid_until||adm.valid_until>=view.day);
       }
      }
      if(cell.qualified)assert(cell.meets);
     }
    }
    const foreign=sqlRows(db,'SELECT id FROM lc9_shift_unit').find(b=>!summaries.some(s=>s.source.id===b.id));
    if(foreign)assert.throws(()=>collect('shift_matrix:'+foreign.id),e=>e.status===404);
    competencyChecks.push({profile:x.profile,shifts:summaries.length,requirements:covered.length,cells:summaries.reduce((n,x)=>n+x.required,0)});
   }
   assert(competencyChecks.some(x=>x.shifts>0),'Need actual confirmed shift matrix evidence');
   await fs.writeFile(path.join(dir,'ux12-scoped-competency-readback.json'),JSON.stringify(competencyChecks,null,2)+'\n');
   await fs.writeFile(path.join(dir,'ux13-period-readback.json'),JSON.stringify(summaryPeriodChecks,null,2)+'\n');
   console.log('LC9_UX12_SCOPED_SHIFT_MATRIX_COVERAGE_READBACK_OK',competencyChecks.length);
  }finally{db.close()}
 }
 const trainer=auth('demo.trainer-production'),owner=auth('demo.shop-01'),foreign=auth('demo.shop-04'),outsider=auth('demo.mech-01');
 const q={mode:'calendar',from:'2026-12-01',to:'2026-12-31'};
 const calendar=a=>store.calendarWorkspace(...a.args,q).items;
 const occupied=new Set([trainer,owner,foreign].flatMap(a=>calendar(a).map(x=>x.date)));
 const day=Array.from({length:29},(_,i)=>'2026-12-'+String(i+3).padStart(2,'0')).find(d=>!occupied.has(d));
 assert(day,'No empty December date for exact UX-6 fixture');
 const choices=store.taskOptions(...trainer.args,{source:null,owner_id:owner.person});
 assert(choices.owners.some(x=>x.id===owner.person));assert(choices.owners.some(x=>x.id===foreign.person));assert(!choices.owners.some(x=>x.id===outsider.person));
 const packet=(p,i)=>({source:null,title:'UX-6 QA календарь '+i,owner_id:p,due_on:day,kind:'corrective',priority:'normal',request_id:randomUUID()});
 await assert.rejects(store.createTask(...trainer.args,packet(outsider.person,'чужая область')),e=>e.status===403);
 const ids=[];
 for(let i=1;i<=5;i++){const t=await store.createTask(...trainer.args,packet(owner.person,i));assert(t.id);ids.push(t.id)}
 const other=await store.createTask(...trainer.args,packet(foreign.person,'чужое событие'));assert(other.id);
 assert.equal(new Set([...ids,other.id]).size,6);
 const calendarRowsOnDay=a=>calendar(a).filter(x=>x.date===day);
 assert.deepEqual(new Set(calendarRowsOnDay(trainer).map(x=>x.route?.id)),new Set([...ids,other.id]));assert.equal(calendarRowsOnDay(trainer).length,6);
 assert.deepEqual(new Set(calendarRowsOnDay(owner).map(x=>x.route?.id)),new Set(ids));assert.equal(calendarRowsOnDay(owner).length,5);
 assert.equal(calendarRowsOnDay(foreign).length,1);assert.equal(calendarRowsOnDay(foreign)[0].route?.id,other.id);
 const trainerCalendar=store.calendarWorkspace(...trainer.args,q),ownerCalendar=store.calendarWorkspace(...owner.args,q),trainerChoices=trainerCalendar.calendar_contexts;
 assert(Array.isArray(trainerChoices)&&trainerChoices.length>0);
 const productionGrant=store.roleDashboardOptions(...trainer.args).choices.find(x=>x.profile==='LC81_TWI_INTERNAL_TRAINER');assert(productionGrant);
 assert(trainerChoices.some(x=>x.id===productionGrant.grant_id));
 assert(calendarRowsOnDay(trainer).every(x=>x.calendar_filter.mine===false&&x.calendar_filter.contexts.includes(productionGrant.grant_id)));
 assert(calendarRowsOnDay(owner).every(x=>x.calendar_filter.mine===true));
 for(const a of [trainerCalendar,ownerCalendar])for(const x of a.items){assert.equal(typeof x.calendar_filter?.mine,'boolean',x.key);assert(x.calendar_filter.contexts.every(g=>a.calendar_contexts.some(c=>c.id===g)));}
 console.log('LC9_UX11_CALENDAR_PERSONAL_AND_EXACT_GRANT_PROJECTION_OK');
 assert.throws(()=>store.taskDetail(...owner.args,other.id),e=>e.status===404);
 const exactCalendar=await visual.inspectUx6Calendar({login:owner.login,password:owner.password,day,ids,foreignId:other.id},dir);
 assert.equal(exactCalendar.length,4);
 const reportPath=path.join(dir,'ux-annual-layout.json'),summary=JSON.parse(await fs.readFile(reportPath,'utf8'));
 summary.ux6_calendar_exact=exactCalendar;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // Confirm ordinary recipient labels against the independent scenario roster
 // and actual readable employment/shift records. A missing read must not be
 // replaced by a guessed 5/2. The leadership context below must show the
 // confirmed actual shift names even if the ordinary role lacks a catalog.
 const manifest=login=>{const p=people.find(p=>p.login===login);assert(p);return p};
 const unitName=p=>units.find(u=>u.key===p.unit).name;
 const scheduleName=p=>p.shift?shifts.find(s=>s.unit===p.unit&&s.key===p.shift).name:'График 5/2';
 const expectedLabel=(a,p,person)=>{
  const session=store.session(...a.args,true);
  const assignments=session.permissions.includes('employment.read')?store.listResources(a.args[0],'employment.read').filter(e=>e.person_id===person&&e.valid_from<=q.from.slice(0,7)+'-02'&&(!e.valid_to||e.valid_to>=q.from.slice(0,7)+'-02')):[];
  const e=assignments.length===1?assignments[0]:null;
  const directory=store.readResource(a.args[0],'person.read_directory',person);
  const unit=directory?.unit||(e&&store.readResource(a.args[0],'org.read',e.unit_id)?.name)||'Подразделение недоступно';
  if(unit!=='Подразделение недоступно')assert.equal(unit,unitName(p));
  const readableShift=e?.shift_id&&store.readResource(a.args[0],'shift.read',e.shift_id);
  if(readableShift)assert.equal(readableShift.name,scheduleName(p));
  const schedule=e&&(!p.shift&&!e.shift_id||p.shift&&readableShift)?scheduleName(p):'График не подтверждён / недоступен';
  return [p.name,unit,schedule].join(' · ');
 };
 for(const x of [owner,foreign]){
  const label=choices.owners.find(p=>p.id===x.person).label;
  assert.equal(label,expectedLabel(trainer,manifest(x.login),x.person));
 }
 const leader=auth('demo.shop'),shiftA=auth('demo.shift-a'),shiftB=auth('demo.shift-b'),commercialShift=auth('demo.com-shift-a');
 const leaderGrant=store.roleDashboardOptions(...leader.args).choices.find(x=>x.profile==='LC81_TWI_PRODUCTION_HEAD'&&x.can_manage);assert(leaderGrant);
 const mgmt=store.lc9LeadershipManagement(...leader.args,leaderGrant.grant_id,0);
 for(const x of [shiftA,shiftB]){
  const entry=mgmt.result_recipients.find(p=>p.person_id===x.person);assert(entry,'Missing confirmed direct shift recipient');
  const p=manifest(x.login);assert.equal(entry.label,[p.name,unitName(p),scheduleName(p)].join(' · '));
 }
 assert(!mgmt.result_recipients.some(x=>x.person_id===commercialShift.person));
 // Choose an existing authorized ordinary actor, never issue new access.
 let transfer=null;
 for(const actor of [trainer,leader]){
  try{
   const detail=store.taskDetail(...actor.args,ids[0]);
   if(detail.cap.handoff&&detail.handoff.some(x=>x.id===foreign.person)&&store.session(...actor.args,true).workspace_actions.includes('calendar.read')){
    transfer=actor;assert(!detail.handoff.some(x=>x.id===owner.person||x.id===outsider.person));
    assert.equal(detail.handoff.find(x=>x.id===foreign.person).label,expectedLabel(actor,manifest(foreign.login),foreign.person));break;
   }
  }catch(e){if(![403,404].includes(e.status))throw e}
 }
 assert(transfer,'No authorized ordinary handoff actor for the fixture');
 const recipientResult=await visual.inspectUx6RecipientForms({creator:{login:trainer.login,password:trainer.password},transfer:{login:transfer.login,password:transfer.password},ownerId:owner.person,foreignId:foreign.person,outsiderId:outsider.person,taskId:ids[0],day},dir);
 assert.equal(store.taskDetail(...transfer.args,ids[0]).owner,manifest(foreign.login).name);
 assert.equal(store.taskDetail(...transfer.args,ids[0]).due_on,day);
 assert.throws(()=>store.taskDetail(...owner.args,ids[0]),e=>e.status===404);
 summary.ux6_recipients={creation:recipientResult.creation_options,reviewer:recipientResult.reviewer_options,handoff:recipientResult.transfer,leadership_shift_labels:2};
 await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // Import a deliberately incomplete two-step draft through the real native
 // author form. The other step carries a photo and remains unchanged. This
 // fixture never enters agreement, publication or the effective catalog.
 const author=auth('demo.mech-01');
 const allowedOperations=store.libraryInfo(author.args[0],'sop').operations;
 const op=allowedOperations.find(x=>x.code==='DEMO-MECH-OP-08')||allowedOperations.find(x=>x.code.startsWith('DEMO-MECH-'));
 assert(op,'Missing authorized synthetic SOP operation');
 const code='QA-UX6-FIVE-FIELDS',title='UX-6 QA · переходы к полям СОП';
 const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4jkAAAAASUVORK5CYII=';
 const base={schemaVersion:2,document:{id:'QA-UX6-FIELDS',status:'Черновик',number:code,version:1},constructor:{schemaVersion:4,meta:{operation:title,workplace:'Учебный стенд',tools:'Учебный инструмент',safety:'Учебные условия'},steps:[{id:1,action:'Учебный полный шаг',keyMoments:['Учебный КМ'],reason:'Учебное основание',durationSeconds:15,hasPhoto:true,photoAnnotations:[]},{id:73,action:'',keyMoments:[''],reason:'',durationSeconds:0,hasPhoto:false,photoAnnotations:[]}],twi:{enabled:false}},photoAssets:{'1':{original:img,rendered:null,ext:'png',annotations:[]}}};
 const text=JSON.stringify({...base,integrity:{algorithm:'SHA-256',sha256:createHash('sha256').update(JSON.stringify(base)).digest('hex')}});
 const ctx={kind:'sop',command:'create',id:null,revision_id:null,operation_id:op.id,origin_id:null,origin_revision:null};
 const draft=await visual.saveImportedLibraryDraft({login:author.login,password:author.password,width:1440,packet:{request_id:randomUUID(),context:ctx,expected_revision:0,title,code,observed_at:null,text}});
 assert.equal(draft.state,'draft');assert(draft.revision_id);
 const sopResult=await visual.inspectUx6SopFields({login:author.login,password:author.password,doc:draft,code,stepId:73,goodId:1},dir);
 assert.equal(sopResult.checks.length,3);assert.equal(sopResult.revision_increment,2);
 summary.ux6_sop_fields=sopResult;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // The last two UX-6 gates use the actual confirmed December sheet and
 // one actual approved instructional session from the annual scenario.
 const matrixActor=auth('demo.head-mech'),matrixIndex=store.matrixPeriods(...matrixActor.args);
 assert.equal(matrixIndex.current_month,'2026-12');
 const matrixUnit=matrixIndex.units.find(u=>u.name===units.find(v=>v.key==='MECH').name);
 assert(matrixUnit?.current?.state==='active');
 const period=store.matrixPeriods(...matrixActor.args,matrixUnit.id,matrixIndex.current_month);
 assert(period.period?.can_open&&period.period.state==='active');
 const matrixView=store.matrixDetail(...matrixActor.args,period.period.matrix_id);
 const matrixChecks=await visual.inspectUx6AnnualMatrix({login:matrixActor.login,password:matrixActor.password,unitId:matrixUnit.id,month:matrixIndex.current_month,view:matrixView},dir);
 assert.equal(matrixChecks.length,4);assert.deepEqual(store.matrixDetail(...matrixActor.args,matrixView.id).cells,matrixView.cells);
 summary.ux6_annual_matrix=matrixChecks;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 const trainingSpec=trainingPlan.find(t=>t.month==='2026-12'&&t.instructor==='demo.shop-01'&&t.state==='intro');
 assert(trainingSpec&&trainingSpec.trainer===trainer.login);
 const sourceLabel=[operations.find(o=>o.key===trainingSpec.operation).name,manifest(trainingSpec.learner).name,trainingSpec.assigned_on].join(' · ');
 const available=store.calendarOptions(...trainer.args,'audit'),matches=available.sources.filter(x=>x.label===sourceLabel);
 assert.equal(matches.length,1,'Exact December source must be visible to its trainer');
 const auditSource=matches[0],training=store.trainingDetail(...trainer.args,auditSource.id);
 assert(training.approved&&training.instruction_held&&training.facts.length>0);assert.equal(training.mentor,manifest(trainingSpec.instructor).name);assert.equal(training.trainee,manifest(trainingSpec.learner).name);
 const assignmentOptions=store.calendarOptions(...trainer.args,'audit',auditSource.id);assert(assignmentOptions.owners.some(x=>x.id===trainer.person));
 const selectedLesson=assignmentOptions.lessons.find(x=>x.state==='held'&&x.session_id===training.facts.find(v=>v.stage_code==='try4')?.id);assert(selectedLesson);
 const auditPlan=await store.createSchedule(...trainer.args,{type:'audit',source_id:auditSource.id,source_rev:auditSource.rev,owner_id:trainer.person,due_on:available.day,lesson_id:selectedLesson.id});
 assert(auditPlan.id);
 const auditOptions=store.plannedAuditOptions(...trainer.args,auditPlan.id);
 assert(auditOptions.lc9&&auditOptions.assignment?.id===auditSource.id&&auditOptions.method?.method_code==='TWI_L1_RC1');
 assert.equal(auditOptions.method.criteria.length,20);
 assert.deepEqual(auditOptions.method.criteria.map(x=>[x.position,x.question]),RC1_CRITERIA.map(x=>[x.code,x.question]));
 assert(!Object.hasOwn(auditOptions.assignment,'sessions'));assert.equal(auditOptions.lesson.id,selectedLesson.id);
 const missing=19,session={id:auditOptions.lesson.session_id,held_at:auditOptions.lesson.held_at};
 assert(session.held_at.slice(0,10)<=auditOptions.day);
 const partial={assignment_id:auditOptions.assignment.id,assignment_rev:auditOptions.assignment.rev,method_id:auditOptions.method.id,session_id:session.id,observed_on:auditOptions.day,responses:auditOptions.method.criteria.map((x,i)=>({criterion_id:x.id,value:i===missing?null:i%2,note:''})),feedback:''};
 const draftSaved=await store.savePlannedAuditDraft(...trainer.args,{schedule_id:auditPlan.id,expected_revision:auditOptions.plan.rev,workplace_id:null,expected_draft_revision:auditOptions.draft_revision,audit:partial});
 const persisted=store.plannedAuditOptions(...trainer.args,auditPlan.id);
 assert.equal(persisted.draft_revision,draftSaved.rev);assert.deepEqual(persisted.draft.audit,partial);
 const auditChecks=await visual.inspectUx6AnnualAudit({login:trainer.login,password:trainer.password,options:persisted,missing},dir);
 assert.equal(auditChecks.length,4);assert.equal(store.calendarDetail(...trainer.args,auditPlan.id).state,'planned');
 assert.deepEqual(store.plannedAuditOptions(...trainer.args,auditPlan.id).draft,persisted.draft);
 summary.ux6_annual_audit=auditChecks;await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 console.log('LC9_UX6_ANNUAL_MATRIX_AND_AUDIT_FOUR_WIDTHS_OK');
 const combinedCases=[['demo.head-learner',['LINE_MANAGER','TRAINEE']],['demo.mech-05',['INSTRUCTOR','TRAINEE','SOP_AUTHOR']]].map(([login,profiles])=>{const x=auth(login);return {login:x.login,password:x.password,profiles}});
 const combinedChecks=await visual.inspectUx7CombinedAccounts(combinedCases,dir);
 assert.equal(combinedChecks.length,8);summary.ux7_combined_accounts=combinedChecks;
 await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 // UX-7: use the actual native annual corrective measure whose independent
 // verification names the exact later positive L1 report. Read the persisted
 // checkpoint independently to prove criterion and actual session identities.
 const engineeringTrainer=auth('demo.trainer-engineering'),taskSpec=tasks.find(t=>t.key===controlChain.action);
 assert(taskSpec&&taskSpec.creator===engineeringTrainer.login&&taskSpec.state==='verified'&&taskSpec.repeatEvidence===controlChain.positiveAudit);
 const measureRows=store.listResources(engineeringTrainer.args[0],'task.read').filter(t=>t.title==='DEMO '+taskSpec.key);
 assert.equal(measureRows.length,1);
 const task=store.taskDetail(...engineeringTrainer.args,measureRows[0].id);
 assert.equal(task.kind,'corrective');assert.equal(task.state,'verified');assert.equal(task.source_link?.type,'audit');
 const verifications=task.verification.filter(v=>v.outcome==='effective'&&v.evidence_link?.type==='audit');assert.equal(verifications.length,1);
 const initialId=task.source_link.id,laterId=verifications[0].evidence_link.id;assert.notEqual(initialId,laterId);
 const initial=store.qualityDetail(...engineeringTrainer.args,'audit',initialId),subsequent=store.qualityDetail(...engineeringTrainer.args,'audit',laterId);
 const readFacts=async fn=>{
  const bytes=await fs.readFile(path.join(root,'data','secure.lc81')),magic=Buffer.from('LC81QA1\n'),off=magic.length+65;
  assert(bytes.subarray(0,magic.length).equals(magic));assert.equal(bytes.subarray(magic.length,off).toString(),createHash('sha256').update(bytes.subarray(off)).digest('hex')+'\n');
  const {SQL}=await pilotSql(),db=new SQL.Database(bytes.subarray(off));
  try{assert(sqlOne(db,"SELECT id FROM org_unit WHERE parent_id IS NULL AND code='LC9-DEMO' AND archived=0"),'Not synthetic enterprise');return fn(db)}finally{db.close()}
 };
 const basis=await readFacts(db=>{
  const action=actionRows(db,task.id)[0],negative=auditDetails(db,initialId),positive=auditDetails(db,laterId);
  assert.equal(action.audit_id,initialId);assert.equal(action.kind,'corrective');assert.equal(action.response,'no');
  assert(action.owner_id&&action.owner_id===action.subject_id,'Exact same-person task fixture is required');
  assert.equal(task.same_participant,true);
  assert(negative&&positive&&action.criterion_id&&negative.training_session_id&&positive.training_session_id);
  for(const key of ['mentor_id','operation_id','standard_revision_id','version_id'])assert.equal(negative[key],positive[key],key);
  assert.notEqual(negative.training_session_id,positive.training_session_id);assert.notEqual(negative.assignment_id,positive.assignment_id);
  const q=negative.questions.find(x=>x.id===action.criterion_id);assert.equal(q.position,taskSpec.source.criterion);assert.equal(q.response,'no');
  assert.equal(positive.questions.find(x=>x.id===q.id).response,'yes');
  const originalFact=sqlOne(db,'SELECT * FROM training_session WHERE id=?',[negative.training_session_id]),repeatFact=sqlOne(db,'SELECT * FROM training_session WHERE id=?',[positive.training_session_id]);
  assert(originalFact&&repeatFact&&action.implemented_at);assert.equal(originalFact.assignment_id,negative.assignment_id);assert.equal(repeatFact.assignment_id,positive.assignment_id);
  assert(originalFact.held_at.slice(0,10)<repeatFact.held_at.slice(0,10));
  // Prefer a separate pre-correction assignment if present; otherwise the
  // approved recurrence contract counts distinct actual session IDs.
  // Never create a link to a made-up session or to a later positive fact.
  const candidates=sqlRows(db,"SELECT s.id,s.assignment_id,s.stage_code,s.held_at FROM training_session s JOIN training_assignment t ON t.id=s.assignment_id WHERE t.mentor_id=? AND t.operation_id=? AND t.sop_revision_id=? AND t.state<>'cancelled' AND t.approval_json IS NOT NULL AND s.stage_code IS NOT NULL AND substr(s.held_at,1,10)<=? AND s.id<>? ORDER BY CASE WHEN t.id=? THEN 1 ELSE 0 END,CASE WHEN s.stage_code='try4' THEN 0 ELSE 1 END,s.held_at,s.id",[negative.mentor_id,negative.operation_id,negative.standard_revision_id,originalFact.held_at.slice(0,10),negative.training_session_id,negative.assignment_id]);
  return {criterionId:q.id,versionId:negative.version_id,initialFact:negative.training_session_id,positiveFact:positive.training_session_id,assignmentId:negative.assignment_id,candidates};
 });
 assert.equal(initial.method,'TWI_L1_RC1');assert.equal(initial.version,1);assert.equal(subsequent.method,initial.method);assert.equal(subsequent.version,initial.version);
 const repeatScope={unit_id:matrixUnit.id,from:initial.date.slice(0,10),to:'2026-12-02'};
 const findRepeat=()=>{
  const model=store.centerWorkspace(...engineeringTrainer.args,'analytics.read',repeatScope).audit_insights;
  assert.equal(model.availability,'available');const group=model.groups.find(g=>g.version_id===basis.versionId);assert(group?.availability==='available');
  const matches=(group.repeated||[]).flatMap(repeat=>{
   const evidence=store.metricEvidence(...engineeringTrainer.args,'analytics.read',repeatScope,repeat.id,0);
   assert.equal(evidence.items.length,evidence.total,'Unexpected recurrence pagination in the exact QA scope');
   return evidence.items.some(x=>x.route?.type==='audit'&&x.route.id===initialId&&x.criterion_id===basis.criterionId)?[{repeat,evidence}]:[];
  });
  assert(matches.length<=1);return matches[0]||null;
 };
 let recurrence=findRepeat(),addedObservation=false,separateAssignment=false;
 if(!recurrence){
  // The annual baseline has a negative and a later successful audit; it
  // need not have a second negative for this exact criterion/context.
  // On the disposable copy only, record one explicit QA observation of
  // another pre-correction instruction fact with ordinary native commands.
  const options=store.calendarOptions(...engineeringTrainer.args,'audit'),candidate=basis.candidates.find(x=>options.sources.some(s=>s.id===x.assignment_id)&&store.calendarOptions(...engineeringTrainer.args,'audit',x.assignment_id).lessons.some(l=>l.session_id===x.id));
  assert(candidate,'No genuine additional pre-correction instruction fact available');assert.notEqual(candidate.id,basis.initialFact);assert.notEqual(candidate.id,basis.positiveFact);
  const source=options.sources.find(x=>x.id===candidate.assignment_id),chosen=store.calendarOptions(...engineeringTrainer.args,'audit',source.id),lesson=chosen.lessons.find(l=>l.session_id===candidate.id);
  assert(chosen.owners.some(x=>x.id===engineeringTrainer.person)&&lesson);
  const planned=await store.createSchedule(...engineeringTrainer.args,{type:'audit',source_id:source.id,source_rev:source.rev,owner_id:engineeringTrainer.person,due_on:options.day,lesson_id:lesson.id});
  const form=store.plannedAuditOptions(...engineeringTrainer.args,planned.id);
  assert.equal(form.assignment.id,source.id);assert.equal(form.method.id,basis.versionId);assert.equal(form.method.criteria.length,20);
  assert.equal(form.lesson.id,lesson.id);assert.equal(form.lesson.session_id,candidate.id);assert.equal(form.lesson.held_at,candidate.held_at);
  const feedback='UX-7 QA: отдельное синтетическое наблюдение ранее зарегистрированного факта; не производственная запись';
  const payload={schedule_id:planned.id,expected_revision:form.plan.rev,workplace_id:null,expected_draft_revision:form.draft_revision,audit:{assignment_id:form.assignment.id,assignment_rev:form.assignment.rev,method_id:form.method.id,session_id:candidate.id,observed_on:form.day,responses:form.method.criteria.map(q=>({criterion_id:q.id,value:q.id===basis.criterionId?0:1,note:''})),feedback}};
  const draft=await store.savePlannedAuditDraft(...engineeringTrainer.args,payload);
  const recorded=await store.submitPlannedAudit(...engineeringTrainer.args,{...payload,expected_draft_revision:draft.rev,request_id:randomUUID()});
  assert.equal(recorded.state,'done');assert(recorded.audit_id);
  assert.equal(store.qualityDetail(...engineeringTrainer.args,'audit',recorded.audit_id).questions.find(q=>q.id===basis.criterionId).response,'no');
  recurrence=findRepeat();assert(recurrence,'Exact original audit must now be in the recurrence group');
  assert(recurrence.evidence.items.some(x=>x.route?.id===recorded.audit_id&&x.criterion_id===basis.criterionId));
  addedObservation=true;separateAssignment=candidate.assignment_id!==basis.assignmentId;
 }
 assert(recurrence&&recurrence.repeat.fact_count>=2&&recurrence.repeat.count===recurrence.evidence.total);
 const facts=await readFacts(db=>{
  const original=auditDetails(db,initialId),selected=recurrence.evidence.items.map(x=>{
   assert.equal(x.route?.type,'audit');assert.equal(x.criterion_id,basis.criterionId);
   const audit=auditDetails(db,x.route.id);assert(audit&&audit.state==='final');
   for(const key of ['mentor_id','operation_id','standard_revision_id','version_id'])assert.equal(audit[key],original[key],key);
   assert.equal(audit.questions.find(q=>q.id===basis.criterionId).response,'no');
   return audit.training_session_id;
  });
  return new Set(selected.filter(Boolean)).size;
 });
 assert.equal(facts,recurrence.repeat.fact_count);assert(facts>=2);
 assert.deepEqual(store.taskDetail(...engineeringTrainer.args,task.id),task,'Earlier held QA fact must not replace the independently verified later result');
 assert.deepEqual(store.qualityDetail(...engineeringTrainer.args,'audit',initialId),initial);
 assert.deepEqual(store.qualityDetail(...engineeringTrainer.args,'audit',laterId),subsequent);
 const chainChecks=await visual.inspectUx7RepeatChain({login:engineeringTrainer.login,password:engineeringTrainer.password,scope:repeatScope,versionId:basis.versionId,repeat:recurrence.repeat,evidence:recurrence.evidence,initial,task,subsequent,criterionId:basis.criterionId},dir);
 assert.equal(chainChecks.length,4);assert.deepEqual(store.taskDetail(...engineeringTrainer.args,task.id),task);
 assert.deepEqual(store.qualityDetail(...engineeringTrainer.args,'audit',initialId),initial);assert.deepEqual(store.qualityDetail(...engineeringTrainer.args,'audit',laterId),subsequent);
 summary.ux7_repeat_chain={checks:chainChecks,distinctNegativeFacts:facts,addedSyntheticObservation:addedObservation,addedOnSeparateAssignment:addedObservation?separateAssignment:null};
 await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 summary.ux15=await inspectUx15Nonzero({store,auth,readFacts,visual,dir});
 await fs.writeFile(reportPath,JSON.stringify(summary,null,2)+'\n');
 await fs.writeFile(path.join(dir,'ux15-nonzero-readback.json'),JSON.stringify(summary.ux15,null,2)+'\n');
 console.log('LC9_UX1_ANNUAL_FOUR_WIDTHS_LAYOUT_OK',cases.length,60);
}finally{
 if(visual)await visual.close();
 if(server?.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.()});
 if(store)await store.close();mock.timers.reset();await fs.rm(root,{recursive:true,force:true});
}
