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
 for(const b of report.blocks??[])console.log('LC95_DEMO_BLOCK',JSON.stringify({phase:safe(b.phase),key:safe(b.key),day:safe(b.day),kind:safe(b.kind)}));
 assert.equal(report.historyWritten,true,'Full native replay did not finish');
 const e=plan.expectedCounts;const expected={people:e.people,accounts:plan.people.filter(p=>p.login).length,places:e.places,operations:e.operations,sops:e.sops,revisions:e.revisions,frvs:e.frvs,assignments:e.assignments,futureAssignments:plan.januaryPlans.length,audits:e.audits,practicals:e.practicals,selfAssessments:e.selfAssessments,tasks:e.tasks,matrices:plan.matrixPeriods.filter(x=>x.month<'2027-01').length,januaryDrafts:plan.matrixPeriods.filter(x=>x.month==='2027-01').length,roi:plan.roi.length};
 assert.deepEqual(actual,expected);
 console.log('LC95_RELEASE5B_FULL_YEAR_COUNTS_OK (generation only; independent acceptance still open)');
}finally{db.close();}
