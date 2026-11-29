import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {workplaceQrLink} from '../server/lc81/sop-qr.mjs';
const denied=e=>[403,404].includes(e?.status);
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
async function grants(x){
 const {store:s,admin:a,users:u}=x;
 const data=s.adminData(a.id);
 async function enable(who,permissions,scope){
  const ass=data.assignments.find(r=>r.person_id===u[who].person_id);
  assert(ass,who+' role');
  const policy=data.policies.find(r=>r.role_id===ass.role_id);
  await s.setPolicy(a.id,{role_id:ass.role_id,revision:policy?.revision??0,permissions});
  return s.grant(a.id,{account_id:u[who].id,assignment_id:ass.id,scope,valid_to:null});
 }
 const core=['person.read_basic','training.read','training.detail','training.read_sop','calendar.read','calendar.detail','plan.read'];
 const author=await enable('author',core,{kind:'self'});
 const mentor=await enable('mentor',[...core,'training.stage'],{kind:'assigned'});
 const twi=await enable('twi',[...core,'operation.read','org.read','workplace.read','sop.read_effective','audit.read','audit.detail','audit.create','calendar.complete','calendar.cancel','sop.approval.twi'],{kind:'unit_tree',unit_id:x.unit});
 return {author,mentor,twi};
}
test('LC836 QR scopes existing training and L1 plan; native fact and explicit completion',async()=>{
 const x=await setupApproval({workplaceWork:true});
 const {store:s,users:u,admin:a,workplacePilot:p,workplaceWorkPilot:w}=x;
 try{
  const g=await grants(x),view=(who,id)=>s.workplaceQrView(u[who].id,1,id,true).work;
  const author=view('author',p.multi),mentor=view('mentor',p.multi),auditor=view('twi',p.multi);
  assert.deepEqual(author.training.map(i=>i.id),[w.assignment]);assert.equal(author.training[0].revision_id,x.old);
  assert.deepEqual(mentor.training.map(i=>i.id),[w.assignment]);assert.equal(mentor.training[0].revision_id,x.old);
  assert.deepEqual(auditor.audits.map(i=>i.id),[w.audit,w.secondAudit]);assert.equal(auditor.training.length,0);
  assert.deepEqual(view('author',p.single).training.map(i=>i.id),[w.singleAssignment]);
  assert.deepEqual(view('twi',p.single).audits.map(i=>i.id),[w.singleAudit]);
  assert.deepEqual(view('observer',p.multi),{training:[],audits:[]});
  assert.deepEqual(view('outsideLeader',p.multi),{training:[],audits:[]});
  assert.deepEqual(view('author',p.other),{training:[],audits:[]});
  assert.throws(()=>s.trainingDetail(u.author.id,1,w.assignment,p.single),denied);
  assert.throws(()=>s.trainingDetail(u.observer.id,1,w.assignment,p.multi),denied);
  assert.throws(()=>s.calendarDetail(u.twi.id,1,w.audit,p.single),denied);
  assert.throws(()=>s.calendarDetail(u.author.id,1,w.audit,p.multi),denied);
  assert.equal(s.trainingDetail(u.author.id,1,w.assignment,p.multi).workplace_work.revision_id,x.old);
  assert.equal(s.trainingSop(u.author.id,1,w.singleAssignment,p.single).version_no,1);
  const initial=s.calendarDetail(u.twi.id,1,w.audit,p.multi);assert.equal(initial.state,'planned');assert.equal(initial.candidates.length,0);
  const o=s.qualityOptions(u.twi.id,1,'audit',p.multi,w.audit);
  assert.equal(o.methods.length,1);assert.equal(o.methods[0].criteria.length,20);assert.equal(o.methods[0].id,w.method);
  assert.deepEqual(o.assignments.map(i=>i.id),[w.assignment]);assert.deepEqual(o.assignments[0].sessions.map(i=>i.id),[w.session]);
  assert.equal(s.qualityOptions(u.twi.id,1,'audit',p.single,w.singleAudit).assignments.length,0);
  assert.throws(()=>s.qualityOptions(u.twi.id,1,'audit',p.single,w.audit),denied);
  const audit={assignment_id:w.assignment,assignment_rev:o.assignments[0].rev,method_id:w.method,session_id:w.session,observed_on:x.day,responses:o.methods[0].criteria.map(c=>({criterion_id:c.id,value:1,note:''})),feedback:'QA наблюдение назначенного обучения'};
  const command={workplace_id:p.multi,schedule_id:w.audit,expected_revision:initial.rev,audit};
  await assert.rejects(s.createWorkplaceAudit(u.twi.id,1,{...command,workplace_id:p.single}),denied);
  await assert.rejects(s.createWorkplaceAudit(u.twi.id,1,{...command,audit:{...audit,assignment_id:w.singleAssignment}}),denied);
  await assert.rejects(s.createWorkplaceAudit(u.twi.id,1,{...command,expected_revision:initial.rev+1}),e=>e.status===409);
  const fact=await s.createWorkplaceAudit(u.twi.id,1,command);
  const after=s.calendarDetail(u.twi.id,1,w.audit,p.multi);
  assert.equal(after.state,'planned');assert(after.candidates.some(c=>c.id===fact.id),'native fact should be selectable, not auto-completed');
  await s.changeSchedule(u.twi.id,1,{id:w.audit,expected_revision:after.rev,command:'complete',fields:{fact_id:fact.id}});
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit).state,'done');assert.deepEqual(view('twi',p.multi).audits.map(i=>i.id),[w.secondAudit]);
  await assert.rejects(s.createWorkplaceAudit(u.twi.id,1,command),denied);
  await s.revoke(a.id,g.author.id);
  assert.equal(view('author',p.multi).training.length,0);
  assert.throws(()=>s.trainingDetail(u.author.id,1,w.assignment,p.multi),denied);
  console.log('LC836_WORKPLACE_EXACT_ASSIGNMENT_NATIVE_AUDIT_AND_DENIAL_OK');
 }finally{await x.cleanup()}
});
test('LC836 mobile single-SOP QR does not skip existing work; fixed L1 method and source',async()=>{
 const x=await setupApproval({workplaceWork:true});let browser,server,proxy;
 const {store:s,users:u,workplacePilot:p,workplaceWorkPilot:w}=x;
 try{
  await grants(x);
  const key=path.join(x.root,'work-key.pem'),cert=path.join(x.root,'work-cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+proxy.address().port;
  server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});const errors=[];
  async function profile(name,place){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),content=page.locator('#content');
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   await page.goto(workplaceQrLink(origin,place));await page.locator('#login input[name=login]').waitFor();
   await page.reload();assert.equal(new URL(page.url()).hash,'#lc-workplace='+place);
   await page.locator('#login input[name=login]').fill(name);await page.locator('#login input[name=password]').fill(x.password);
   await page.getByRole('button',{name:'Войти',exact:true}).click();
   await content.getByRole('heading',{name:'СОП рабочего места',exact:true}).waitFor();
   const ready=async()=>{await page.bringToFront();await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await page.locator('#save-indicator[data-kind="saved"]').waitFor()};
   await ready();return {ctx,page,content,ready};
  }
  const guest=await browser.newContext({ignoreHTTPSErrors:true});assert.equal((await guest.request.get(origin+'/api/lc81/library/workplace?workplace_id='+p.multi)).status(),401);await guest.close();
  const author=await profile('author',p.single),before=s.trainingDetail(u.author.id,1,w.singleAssignment);
  assert.equal(await author.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).count(),1);
  assert.equal(await author.content.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).count(),0);
  await author.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();await author.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await author.ready();
  await author.content.getByRole('button',{name:'СОП назначения',exact:true}).click();await author.content.getByRole('heading',{name:/QR-SOP-C.*v1/}).waitFor();await author.ready();
  await author.content.getByRole('button',{name:'← Рабочее место',exact:true}).click();await author.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await author.ready();
  const after=s.trainingDetail(u.author.id,1,w.singleAssignment);assert.equal(after.rev,before.rev);assert.deepEqual(after.facts,before.facts);
  assert.equal((await author.ctx.request.get(origin+'/api/lc81/training/detail?id='+w.assignment+'&workplace_id='+p.single)).status(),404);
  await author.ctx.close();
  const auditor=await profile('twi',p.multi);
  assert.equal(await auditor.content.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).count(),2);
  const row=auditor.content.locator('.lc836-work-row').filter({hasText:'Срок 2026-01-21'});
  await row.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).click();
  await auditor.content.getByRole('button',{name:'Провести назначенный аудит L1',exact:true}).waitFor();await auditor.ready();
  await auditor.content.getByRole('button',{name:'Провести назначенный аудит L1',exact:true}).click();
  await auditor.content.getByRole('heading',{name:'Новый аудит первого уровня',exact:true}).waitFor();await auditor.ready();
  assert.equal(await auditor.content.locator('select[name=method_id]').isDisabled(),true);
  assert.equal(await auditor.content.locator('select[name=method_id]').inputValue(),w.method);
  await auditor.content.getByRole('button',{name:'Открыть чек-лист',exact:true}).click();
  const fixed=auditor.content.locator('select[name=assignment_id]');
  await fixed.waitFor();assert.equal(await fixed.isDisabled(),true);assert.equal(await fixed.inputValue(),w.assignment);
  assert.equal(await auditor.content.locator('select[name^=answer_]').count(),20);
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit,p.multi).state,'planned');
  assert.equal((await auditor.ctx.request.get(origin+'/api/lc81/quality/options?kind=audit&workplace_id='+p.single+'&schedule_id='+w.audit)).status(),404);
  await auditor.ctx.close();assert.deepEqual(errors,[]);
  console.log('LC836_WORKPLACE_MOBILE_TWI_L1_EXACT_20_QUESTIONS_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
