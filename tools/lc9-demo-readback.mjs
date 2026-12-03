// Independent read-only count gate. Synthetic demo checkpoint only; no secrets or business rows printed.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {pilotSql} from '../server/lc74-store.mjs';
import {one} from '../src/core/primitives.js';
import * as plan from './lc9-demo-plan.mjs';
const root=process.argv[2];assert(root&&path.isAbsolute(root)&&/^lc9-demo-[a-zA-Z0-9_-]+$/.test(path.basename(root))&&await fs.realpath(root)===root,'Synthetic demo only');
const report=JSON.parse(await fs.readFile(path.join(root,'INCOMPLETE.json'),'utf8'));
assert.equal(report.scenario,plan.scenarioVersion);assert.equal(report.seed,plan.seed);
const bytes=await fs.readFile(path.join(root,'data','secure.lc81')),magic=Buffer.from('LC81QA1\n'),off=magic.length+65;
assert(bytes.subarray(0,magic.length).equals(magic));assert.equal(bytes.subarray(magic.length,off).toString(),createHash('sha256').update(bytes.subarray(off)).digest('hex')+'\n');
const {SQL}=await pilotSql(),db=new SQL.Database(bytes.subarray(off));
try{
 assert.equal(one(db,'PRAGMA quick_check').quick_check,'ok');
 assert(one(db,"SELECT id FROM org_unit WHERE parent_id IS NULL AND code='LC9-DEMO' AND archived=0"),'Not synthetic enterprise');
 const count=(table,where='1')=>one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table])?one(db,'SELECT count(*) n FROM '+table+' WHERE '+where).n:0;
 const actual={people:count('person','archived=0'),accounts:count('lc81_account',"bootstrap=0 AND state='active'"),places:count('workplace','archived=0'),operations:count('operation','archived=0'),sops:count('document',"kind='sop' AND archived=0"),revisions:count('document_revision',"document_id IN (SELECT id FROM document WHERE kind='sop' AND archived=0)"),frvs:count('frv_study',"state<>'archived'"),assignments:count('training_assignment',"assigned_on LIKE '2026-%'"),futureAssignments:count('training_assignment',"assigned_on LIKE '2027-01-%' AND state='planned'"),audits:count('audit_session',"state='final'"),practicals:count('assessment_session',"assessment_kind='practical' AND state='confirmed'"),selfAssessments:count('mentor_self_evaluation'),tasks:count('action_item'),matrices:count('lc9_matrix_period',"month LIKE '2026-%' AND matrix_id IS NOT NULL"),januaryDrafts:count('lc9_matrix_period',"month='2027-01' AND matrix_id IS NULL"),roi:count('economic_effect')};
 console.log('LC95_DEMO_SQLITE_READBACK',JSON.stringify(actual));
 // The replay log and credentials stay private. Only whitelisted phase/date/key/status
 // fields are surfaced. Error reasons can contain arbitrary HTTP response text.
 const safe=v=>typeof v==='string'&&/^[a-zA-Z0-9_.| -]{1,100}$/.test(v)?v:null;
 for(const b of report.blocks??[])console.log('LC95_DEMO_BLOCK',JSON.stringify({phase:safe(b.phase),key:safe(b.key),day:safe(b.day),kind:safe(b.kind),route:typeof b.route==='string'&&/^[a-z0-9/-]{1,80}$/.test(b.route)?b.route:null,httpStatus:Number.isInteger(b.httpStatus)?b.httpStatus:null,code:safe(b.code)}));
 const e=plan.expectedCounts;const expected={people:e.people,accounts:plan.people.filter(p=>p.login).length,places:e.places,operations:e.operations,sops:e.sops,revisions:e.revisions,frvs:e.frvs,assignments:e.assignments,futureAssignments:plan.januaryPlans.length,audits:e.audits,practicals:e.practicals,selfAssessments:e.selfAssessments,tasks:e.tasks,matrices:plan.matrixPeriods.filter(x=>x.month<'2027-01').length,januaryDrafts:plan.matrixPeriods.filter(x=>x.month==='2027-01').length,roi:plan.roi.length};
 assert.deepEqual(actual,expected);
 console.log('LC95_RELEASE5B_FULL_YEAR_COUNTS_OK (generation only; independent acceptance still open)');
 assert.equal(report.historyWritten,true,'Full native replay did not finish');
 const self={reviewed:count('lc9_self_plan',"state='reviewed'"),submitted:count('lc9_self_plan',"state='submitted'")};assert.deepEqual(self,{reviewed:15,submitted:3});
 const money=state=>one(db,"SELECT count(*) n,coalesce(sum(gross_minor),0) gross,coalesce(sum(recurring_minor+investment_minor),0) cost,coalesce(sum(gross_minor-recurring_minor-investment_minor),0) net FROM economic_fact WHERE state=?",[state]);
 const confirmed=money('confirmed'),pending=money('draft');console.log('LC95_DEMO_SEMANTIC_SQLITE',JSON.stringify({self,confirmed,pending}));
 assert.deepEqual(confirmed,{n:2,gross:14000000,cost:7500000,net:6500000});assert.deepEqual(pending,{n:1,gross:7000000,cost:2500000,net:4500000});
 const v=report.verification??{};console.log('LC95_DEMO_ROLE_READBACK',JSON.stringify({accountsChecked:Number.isInteger(v.accountsChecked)?v.accountsChecked:null,dashboardsChecked:Number.isInteger(v.dashboardsChecked)?v.dashboardsChecked:null,trainers:v.trainers??{},roi:v.roi??null}));
 assert.equal(report.roleReadbackComplete,true,'Role and ROI readback did not finish');
 assert.equal(v.accountsChecked,expected.accounts);
 const retired=one(db,"SELECT count(*) n FROM lc81_grant g JOIN lc81_account a ON a.id=g.account_id JOIN business_role r ON r.id=g.role_id WHERE a.login='demo.bootstrap-head' AND r.code='LC81_TWI_UNIT_HEAD' AND g.state='revoked'").n;
 assert.equal(retired,1);assert.equal(one(db,"SELECT count(*) n FROM lc81_grant g JOIN lc81_account a ON a.id=g.account_id WHERE a.login='demo.bootstrap-head' AND g.state='active'").n,0);
 assert.equal(report.ownerCleanupComplete,true);assert.equal(report.generationComplete,true);
 assert.equal(report.checkpoint?.reopened,true);
 const backup=await fs.readFile(path.join(root,'backup','secure.lc81'));assert.equal(createHash('sha256').update(backup).digest('hex'),report.checkpoint.sha256);
 console.log('LC95_RELEASE5B_GENERATED_CANDIDATE_OK (manual acceptance remains open)');
}finally{db.close();}
