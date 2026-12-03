// Separate full-year acceptance of the eight approval cases. Run ONLY on
// a verified synthetic replay directory, and mutate a disposable COPY.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {mock} from 'node:test';
import {openSecureQA} from '../../server/lc81/store.mjs';
import {createSecureQAServer} from '../../server/lc81/http.mjs';
import * as plan from '../../tools/lc9-demo-plan.mjs';
const root=process.argv[2],out=process.argv[3];
assert(root&&path.isAbsolute(root)&&/^lc9-demo-[a-zA-Z0-9_-]+$/.test(path.basename(root))&&await fs.realpath(root)===root);
assert(out&&path.isAbsolute(out)&&path.dirname(out)===root);
const report=JSON.parse(await fs.readFile(path.join(root,'INCOMPLETE.json'),'utf8'));
assert.equal(report.scenario,plan.scenarioVersion);assert.equal(report.seed,plan.seed);assert.equal(plan.scenarioVersion,'LC9-DEMO-2026-v2');
assert(report.generationComplete&&report.roleReadbackComplete&&report.ownerCleanupComplete&&report.checkpoint?.reopened);
const sha=async file=>createHash('sha256').update(await fs.readFile(file)).digest('hex');
const original=path.join(root,'data','secure.lc81'),backup=path.join(root,'backup'),backupFile=path.join(backup,'secure.lc81'),copy=path.join(root,'approval-qa-copy');
const originalHash=await sha(original),backupHash=await sha(backupFile);assert.equal(backupHash,report.checkpoint.sha256);
const credentials=new Map(JSON.parse(await fs.readFile(path.join(root,'private-logins.json'),'utf8')).map(x=>[x.login,x]));
assert.equal(credentials.size,110);
await fs.cp(backup,copy,{recursive:true,force:false,errorOnExist:true});
assert.equal(await sha(path.join(copy,'secure.lc81')),backupHash);
const clockStart=Date.parse(plan.calendar.slice+'T12:00:00Z');let clock=clockStart;
mock.timers.enable({apis:['Date'],now:clock});
const origin='https://demo-approval-qa.invalid',cookies=new Map(),evidence={scenario:plan.scenarioVersion,day:plan.calendar.slice,complete:false,cases:[],actorsChecked:0,requests:0,readChecks:0,crossAccountDenials:0};
let server,store,base,phase='open',failed=false;
const qs=x=>new URLSearchParams(x).toString();
async function request(route,login,body,status=200){
 mock.timers.setTime(++clock);
 const res=await fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(login?{cookie:cookies.get(login)}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});
 evidence.requests++;assert.equal(res.status,status,phase+' '+route.split('?')[0]+' '+(login??'login'));
 const data=await res.json();return {data,res};
}
const ok=async(...args)=>(await request(...args)).data;
async function signIn(login){
 const c=credentials.get(login);assert(c,login);
 const {data,res}=await request('login',null,{login:c.login,password:c.password});
 assert(!data.user.password_change_required,login);const cookie=res.headers.get('set-cookie');assert(cookie);cookies.set(login,cookie.split(';')[0]);
}
async function feed(login,filter){
 let cursor=null;const items=[],seen=new Set();let total;
 do{
  const v=await ok('notifications?'+qs({filter,limit:50,...(cursor?{cursor}:{})}),login);
  if(total===undefined)total=v.total;else assert.equal(v.total,total,login+' feed changed');
  for(const n of v.items){assert(!seen.has(n.id),'Duplicate notification cursor');seen.add(n.id);items.push(n);}
  cursor=v.next_cursor;if(cursor)assert(v.items.length>0&&items.length<=total,'Invalid cursor');
 }while(cursor);
 assert.equal(items.length,total,login+' feed total');return items;
}
const planFor=login=>ok('calendar/view?'+qs({mode:'plan',from:'2026-12-01',to:'2026-12-31'}),login);
// The source scenario uses "withdrawn" for organizer recall BEFORE
// publication. Its actual round must be returned and document draft.
const contract={
 wait_safety:{reviewers:['safety'],round:'review',doc:'review'},
 wait_engineering_overdue:{reviewers:['engineering'],round:'review',doc:'review',overdue:true},
 wait_trainer:{reviewers:['twi'],round:'review',doc:'review'},
 parallel_two_pending:{reviewers:['engineering','twi'],round:'review',doc:'review'},
 wait_director:{reviewers:['director'],round:'review',doc:'review'},
 approved_future_publication:{reviewers:[],round:'approved',doc:'approved',scheduled:true},
 returned:{reviewers:[],round:'returned',doc:'draft',rework:true,command:'return'},
 withdrawn:{reviewers:[],round:'returned',doc:'draft',rework:true,command:'cancel'}
};
try{
 store=await openSecureQA({dataDir:copy,nativeOnly:true});
 server=createSecureQAServer({store,origin,cloudAiEnabled:false,editorAiEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
 const cases=plan.approvalPlan.map(q=>{
  const sop=plan.sops.find(s=>s.key===q.sop),author=plan.sopAuthors.find(a=>a.sop===q.sop),receipt=report.receipts[q.revision],expected=contract[sop.final];
  assert(sop&&author&&receipt?.revision_id&&expected,q.sop);
  const reviewers={safety:author.safety,engineering:author.engineering,twi:author.trainer,director:author.director};
  return {q,sop,author,receipt,expected,reviewers};
 });
 assert.equal(cases.length,8);
 const actors=[...new Set(cases.flatMap(x=>[x.author.author,...Object.values(x.reviewers)]))];
 for(const login of [...actors,'demo.learner']){phase='login '+login;await signIn(login);}
 const plans=new Map(),actions=new Map();
 for(const login of [...actors,'demo.learner']){
  phase='initial queues '+login;
  const p=await planFor(login);assert.equal(p.day,plan.calendar.slice);
  plans.set(login,p.items);actions.set(login,await feed(login,'actions'));
 }
 evidence.actorsChecked=actors.length+1;
 for(const x of cases){
  phase='case '+x.sop.key;
  const id=x.receipt.revision_id,author=x.author.author,expected=x.expected;
  const route=await ok('sop-approval/detail?id='+id,author);
  assert.equal(route.document_id,x.receipt.document_id);assert.equal(route.revision_id,id);assert.equal(route.code,x.sop.code);
  assert.equal(route.version_no,x.sop.revisions);assert.equal(route.document_state,expected.doc);assert.equal(route.round.state,expected.round);
  assert.equal(route.round.mode,x.q.mode);assert.equal(route.round.participants.length,5);const round=route.round.id;assert(round);
  const approvalCount=x.q.decisions.length;
  assert.equal(route.round.decisions.filter(d=>d.command==='approve').length,approvalCount);
  if(expected.command)assert.equal(route.round.decisions.filter(d=>d.command===expected.command).length,1);
  if(expected.scheduled){assert.equal(route.publication.record.state,'pending');assert.equal(route.publication.record.due_on,x.q.publish_on);}
  const expectedPlan=new Map(),expectedAction=new Map();
  for(const stage of expected.reviewers){
   const login=x.reviewers[stage];expectedPlan.set(login,{stage,pending:true,due:x.q.due_on,overdue:!!expected.overdue});
   expectedAction.set(login,stage);
  }
  if(expected.scheduled)expectedPlan.set(x.author.publisher,{stage:'publish',pending:false,due:x.q.publish_on,overdue:false});
  if(expected.rework){expectedPlan.set(author,{stage:'rework',pending:true,due:null,overdue:false});expectedAction.set(author,'rework');}
  const match=n=>n.route?.type==='sop_approval'&&n.route.id===id;
  for(const login of [...actors,'demo.learner']){
   const pp=plans.get(login).filter(match),nn=actions.get(login).filter(match),p=expectedPlan.get(login),stage=expectedAction.get(login);
   assert.equal(pp.length,p?1:0,x.sop.key+' '+login+' plan count');
   if(p){
    assert.deepEqual(pp[0].route,{type:'sop_approval',id,round_id:round,stage:p.stage});
    assert.equal(pp[0].pending,p.pending);assert.equal(pp[0].date,p.due);assert.equal(pp[0].overdue,p.overdue);
   }
   assert.deepEqual([...new Set(nn.map(n=>n.route.stage))],stage?[stage]:[],x.sop.key+' '+login+' action stages');
   for(const n of nn){assert(n.pending);assert.equal(n.route.round_id,round);assert.equal(n.overdue,!!expected.overdue);}
   if(stage){
    const primary=nn.find(n=>n.kind===(stage==='rework'?'returned':'action_required'));
    assert(primary,'Missing primary approval notice '+x.sop.key+' '+login);
    assert.equal(primary.read_at,null,'New demo notification already read');
    const resolved=await ok('notifications/resolve?id='+primary.id,login);assert.deepEqual(resolved.route,primary.route);
    const exact=await ok('sop-approval/detail?'+qs({id,round_id:round}),login);
    assert.equal(exact.revision_id,id);assert.equal(exact.round.id,round);
    if(stage==='rework'){assert(exact.can_submit);assert.deepEqual(exact.can_decide,[]);}
    else assert.deepEqual(exact.can_decide,[stage]);
    const read=await ok('notifications/read',login,{id:primary.id});assert(read.read_at);assert.deepEqual(read.route,primary.route);
    const still=await feed(login,'actions');assert(still.some(n=>n.id===primary.id&&n.pending&&n.read_at),'Reading must not complete an action');
    const unread=await feed(login,'unread');assert(!unread.some(n=>n.id===primary.id),'Read notice still unread');
    const after=await planFor(login);assert(after.items.some(n=>n.route?.id===id&&n.route.round_id===round&&n.route.stage===stage&&n.pending));
    await request('notifications/resolve?id='+primary.id,'demo.learner',undefined,404);evidence.crossAccountDenials++;evidence.readChecks++;
   }
  }
  for(const [stage,login] of Object.entries(x.reviewers)){
   const d=await ok('sop-approval/detail?'+qs({id,round_id:round}),login);
   assert.equal(d.round.id,round);assert.equal(d.revision_id,id);
   const wanted=expected.reviewers.includes(stage)?[stage]:expected.scheduled&&stage==='director'?['publish']:[];
   assert.deepEqual(d.can_decide,wanted,x.sop.key+' '+stage+' decision availability');
  }
  await request('sop-approval/detail?'+qs({id,round_id:round}),'demo.learner',undefined,404);evidence.crossAccountDenials++;
  evidence.cases.push({sop:x.sop.key,scenario:x.sop.final,round:expected.round,mode:x.q.mode,reviewerActions:expected.reviewers,authorRework:!!expected.rework,scheduled:!!expected.scheduled,overdue:!!expected.overdue,status:'PASS'});
  console.log('LC95_DEMO_APPROVAL_CASE_OK',x.sop.key,x.sop.final);
 }
 assert.equal(evidence.cases.length,8);assert.equal(evidence.readChecks,8);
 evidence.complete=true;console.log('LC95_RELEASE5B_EIGHT_APPROVAL_QUEUES_OK',JSON.stringify({cases:evidence.cases.length,actors:evidence.actorsChecked,readChecks:evidence.readChecks,crossAccountDenials:evidence.crossAccountDenials,requests:evidence.requests}));
}catch(e){failed=true;evidence.failure={phase,error:e.name};console.error('LC95_DEMO_APPROVAL_QA_FAILED',phase,String(e.message).slice(0,250));}
finally{
 if(server)await new Promise(r=>{server.close(r);server.closeAllConnections?.()});await store?.close();mock.timers.reset();
 assert.equal(await sha(original),originalHash,'Original demo changed');assert.equal(await sha(backupFile),backupHash,'Original backup changed');
 await fs.rm(copy,{recursive:true,force:true});await fs.writeFile(out,JSON.stringify(evidence,null,2)+'\n',{mode:0o600,flag:'wx'});
 process.exitCode=failed?1:0;
}
