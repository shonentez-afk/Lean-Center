import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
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
 const author=await enable('author',[...core,'training.confirm_participation'],{kind:'self'});
 const mentor=await enable('mentor',[...core,'training.stage'],{kind:'assigned'});
 const twi=await enable('twi',[...core,'operation.read','org.read','workplace.read','sop.read_effective','audit.read','audit.detail','audit.create','calendar.complete','calendar.cancel','sop.approval.twi'],{kind:'unit_tree',unit_id:x.unit});
 return {author,mentor,twi};
}
test('LC836 QR scopes existing training and L1 plan; native fact and atomic completion',async()=>{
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
  const o=s.plannedAuditOptions(u.twi.id,1,w.audit,p.multi);
  assert.equal(o.method.criteria.length,20);assert.equal(o.method.id,w.method);
  assert.equal(o.assignment.id,w.assignment);assert.deepEqual(o.assignment.sessions.map(i=>i.id),[w.session]);
  assert.equal(s.plannedAuditOptions(u.twi.id,1,w.singleAudit,p.single).assignment,null);
  assert.throws(()=>s.plannedAuditOptions(u.twi.id,1,w.audit,p.single),denied);
  const audit={assignment_id:w.assignment,assignment_rev:o.assignment.rev,method_id:w.method,session_id:w.session,observed_on:x.day,responses:o.method.criteria.map(c=>({criterion_id:c.id,value:1,note:''})),feedback:'QA наблюдение назначенного обучения'};
  const command={workplace_id:p.multi,schedule_id:w.audit,expected_revision:initial.rev,expected_draft_revision:0,request_id:randomUUID(),audit};
  await assert.rejects(s.submitPlannedAudit(u.twi.id,1,{...command,workplace_id:p.single}),denied);
  await assert.rejects(s.submitPlannedAudit(u.twi.id,1,{...command,audit:{...audit,assignment_id:w.singleAssignment}}),e=>e.status===409);
  await assert.rejects(s.submitPlannedAudit(u.twi.id,1,{...command,expected_revision:initial.rev+1}),e=>e.status===409);
  const fact=await s.submitPlannedAudit(u.twi.id,1,command);
  const after=s.calendarDetail(u.twi.id,1,w.audit);
  assert.equal(after.state,'done');assert.equal(after.fact.id,fact.audit_id);
  assert.deepEqual(view('twi',p.multi).audits.map(i=>i.id),[w.secondAudit]);
  assert.equal((await s.submitPlannedAudit(u.twi.id,1,command)).duplicate,true);
  await assert.rejects(s.submitPlannedAudit(u.twi.id,1,{...command,request_id:randomUUID()}),denied);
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
  // The actual assigned SOP now uses the shared read-only sheet rather
  // than the former outer card heading. Verify its protected request,
  // exact workplace/assignment, rendered revision and sandbox.
  const [sheetResponse]=await Promise.all([
   author.page.waitForResponse(r=>{const url=new URL(r.url());return r.request().method()==='GET'&&url.pathname==='/sop/preview'&&url.searchParams.get('mode')==='training'}),
   author.content.getByRole('button',{name:'СОП назначения',exact:true}).click()
  ]);
  assert.equal(sheetResponse.status(),200);
  const sheetUrl=new URL(sheetResponse.url());assert.equal(sheetUrl.origin,origin);assert.equal(sheetUrl.searchParams.get('id'),w.singleAssignment);assert.equal(sheetUrl.searchParams.get('workplace_id'),p.single);assert.equal(sheetUrl.searchParams.get('side'),'current');
  assert.match(sheetResponse.headers()['content-type'],/^text\/html/);assert.match(sheetResponse.headers()['content-security-policy'],/sandbox allow-scripts/);
  const frame=author.content.locator('iframe.lcux-sop-frame');await frame.waitFor({state:'visible'});assert.equal(await frame.count(),1);assert.equal(await frame.getAttribute('sandbox'),'allow-scripts');
  const sheet=author.content.frameLocator('iframe.lcux-sop-frame');
  await sheet.getByRole('heading',{name:'Предпросмотр СОП',exact:true}).waitFor();
  const identity=sheet.locator('header.bar p').first();await identity.waitFor({state:'visible'});assert.match(await identity.innerText(),/^QR-SOP-C · .+ · Редакция 1$/);
  await sheet.locator('#previewContainer .sop-preview').waitFor({state:'visible'});
  assert.equal((await author.ctx.request.get(origin+'/sop/preview?'+new URLSearchParams({mode:'training',id:w.assignment,workplace_id:p.single,side:'current'}))).status(),404);
  await author.ready();
  console.log('LC9_MP6_MOBILE_QR_ASSIGNED_SOP_PROTECTED_SHEET_OK');
  await author.content.getByRole('button',{name:'← Рабочее место',exact:true}).click();await author.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await author.ready();
  const after=s.trainingDetail(u.author.id,1,w.singleAssignment);assert.equal(after.rev,before.rev);assert.deepEqual(after.facts,before.facts);
  assert.equal((await author.ctx.request.get(origin+'/api/lc81/training/detail?id='+w.assignment+'&workplace_id='+p.single)).status(),404);
  await author.ctx.close();
  // Native TWI fact from the actual mobile form. The legacy fixture still
  // records minutes and time, unlike clean LC9's date-only protocol.
  const instructor=await profile('mentor',p.single);
  async function fillFactTime(form,detail,stamp,minutes){
   assert.equal(detail.date_only_protocol,false,'This QR fixture uses dated and timed facts');
   assert.equal(await form.locator('input[name=time_0]').count(),0);
   const date=form.locator('input[name=time_0_date]'),clock=form.locator('input[name=time_0_clock]');
   assert.equal(await date.count(),1);assert.equal(await clock.count(),1);
   await date.fill(stamp.slice(0,10));await clock.fill(stamp.slice(11,16));
   await form.locator('input[name=minutes_0]').fill(String(minutes));
   assert.equal(await date.inputValue(),stamp.slice(0,10));assert.equal(await clock.inputValue(),stamp.slice(11,16));
  }
  async function submitFact(form,detail,stageCode,stamp,minutes,outcome,notes){
   const responseFor=endpoint=>instructor.page.waitForResponse(r=>{
    const url=new URL(r.url());return r.request().method()==='POST'&&url.pathname==='/api/lc81/training/'+endpoint&&url.searchParams.get('workplace_id')===p.single;
   });
   const [draftResponse,recordResponse]=await Promise.all([responseFor('protocol-draft'),responseFor('protocol'),form.getByRole('button',{name:'Проверить и записать',exact:true}).click()]);
   assert.equal(draftResponse.status(),200,await draftResponse.text());
   const draft=draftResponse.request().postDataJSON(),draftReceipt=await draftResponse.json();
   assert.equal(draft.id,w.singleAssignment);assert.equal(draft.expected_revision,detail.rev);assert.equal(draft.expected_draft_revision,detail.draft?.rev??0);
   assert.deepEqual(draft.facts,[{stage_code:stageCode,held_at:stamp,duration_minutes:minutes,observation:outcome,notes,witness_id:null,step_position:null,next_action:''}]);
   assert.equal(draftReceipt.id,w.singleAssignment);assert.equal(draftReceipt.assignment_rev,detail.rev);
   assert.deepEqual(recordResponse.request().postDataJSON(),{id:w.singleAssignment,expected_revision:detail.rev,draft_revision:draftReceipt.rev});
   assert.equal(recordResponse.status(),200,await recordResponse.text());
   const receipt=await recordResponse.json();assert.equal(receipt.id,w.singleAssignment);assert.equal(receipt.rev,detail.rev+1);assert.equal(receipt.recorded,1);
   const saved=s.trainingDetail(u.mentor.id,1,w.singleAssignment);
   assert.equal(saved.draft,null);assert(saved.facts.some(f=>f.stage_code===stageCode&&f.held_at===stamp&&f.notes===notes));
  }
  await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await instructor.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await instructor.ready();
  const protocol=instructor.content.locator('form').filter({has:instructor.page.getByRole('button',{name:'Проверить и записать',exact:true})});
  const firstProtocol=s.trainingDetail(u.mentor.id,1,w.singleAssignment);
  assert.equal(firstProtocol.stages.find(v=>!v.done).code,'prepare');
  await protocol.locator('input[name=include_0]').check();
  await fillFactTime(protocol,firstProtocol,'2026-01-20T08:00',10);
  await protocol.locator('select[name=result_0]').selectOption('ready');
  await protocol.locator('input[name=note_0]').fill('QA мобильный факт TWI');
  await protocol.locator('input[name=worked]').fill('Подготовка выполнена');await protocol.locator('input[name=repeat]').fill('Не требуется');await protocol.locator('input[name=next]').fill('Показ операции');
  await protocol.locator('input[name=mentor_ack]').check();
  await submitFact(protocol,firstProtocol,'prepare','2026-01-20T08:00',10,'ready','QA мобильный факт TWI');
  await instructor.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await instructor.ready();
  const taught=s.trainingDetail(u.author.id,1,w.singleAssignment);
  assert.equal(taught.facts.length,before.facts.length+1);assert(taught.facts.some(f=>f.notes==='QA мобильный факт TWI'));
  // Complete the remaining required stages through the same protected API.
  // The additional observation and learner confirmation below use the phone UI.
  const lessonId=w.singleAssignment,read=()=>s.trainingDetail(u.mentor.id,1,lessonId),d=read();
  const facts=d.stages.filter(v=>!v.done).map(v=>({stage_code:v.code,held_at:'2026-01-20T08:01',duration_minutes:5,result:'completed',notes:'QA обязательный этап',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:v.outcomes[0][0],step_position:null,next_action:'',summary:null}}));
  await s.recordInstructionProtocol(u.mentor.id,1,{id:lessonId,expected_revision:d.rev,facts});
  assert.equal(read().state,'completed');
  const qrWork=who=>s.workplaceQrView(u[who].id,1,p.single,true).work.training;
  assert(!qrWork('mentor').some(v=>v.id===lessonId),'Mandatory training completed; no further instructor work yet');
  assert(qrWork('author').some(v=>v.id===lessonId),'Learner still has independent confirmations');
  // Create a follow-up through the native command and reopen the same QR.
  await s.changeTraining(u.mentor.id,1,{id:lessonId,expected_revision:read().rev,command:'add_observation',fields:{scheduled_on:x.day,scheduled_time:null,reason:'QA дополнительная проверка'}});
  const plannedExtra=read().observations.find(v=>v.additional);
  assert(plannedExtra?.pending&&plannedExtra.scheduled_on===x.day,'Additional observation must be open on the server');
  assert(qrWork('mentor').some(v=>v.id===lessonId&&v.current),'Instructor must see completed training with a new open observation at the exact workplace');
  assert(qrWork('author').some(v=>v.id===lessonId));
  assert.throws(()=>s.trainingDetail(u.mentor.id,1,lessonId,p.multi),denied);
  // Successful QR navigation intentionally consumes the hash. Reloading the
  // current URL starts the role landing page, not the previously scanned QR.
  // Refresh from the workplace and then exercise a real repeat scan.
  await instructor.content.getByRole('button',{name:'Обновить список',exact:true}).click();
  await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).waitFor();await instructor.ready();
  assert.equal(new URL(instructor.page.url()).hash,'');
  const openedAgain=instructor.page.waitForResponse(r=>r.request().method()==='GET'&&r.url().includes('/library/workplace?workplace_id='+p.single));
  await instructor.page.goto(workplaceQrLink(origin,p.single));
  const reopened=await openedAgain;assert.equal(reopened.status(),200,await reopened.text());
  await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).waitFor();await instructor.ready();
  await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await instructor.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await instructor.ready();
  const extraProtocol=instructor.content.locator('form').filter({has:instructor.page.getByRole('button',{name:'Проверить и записать',exact:true})});
  const extraBefore=read();assert.equal(extraBefore.stages.find(v=>!v.done).code,plannedExtra.code);
  await extraProtocol.locator('input[name=include_0]').check();
  await fillFactTime(extraProtocol,extraBefore,x.day+'T09:00',5);
  await extraProtocol.locator('select[name=result_0]').selectOption('conforms');
  await extraProtocol.locator('input[name=note_0]').fill('QA мобильное дополнительное наблюдение');
  await extraProtocol.locator('input[name=worked]').fill('Выполнено по СОП');await extraProtocol.locator('input[name=repeat]').fill('Не требуется');await extraProtocol.locator('input[name=next]').fill('Самостоятельная работа в рамках допуска');
  await extraProtocol.locator('input[name=mentor_ack]').check();
  await submitFact(extraProtocol,extraBefore,plannedExtra.code,x.day+'T09:00',5,'conforms','QA мобильное дополнительное наблюдение');
  console.log('LC9_MP6_MOBILE_QR_TWI_SPLIT_DATE_TIME_DRAFT_AND_FACT_OK');
  await instructor.content.getByRole('heading',{name:'СОП рабочего места',exact:true}).waitFor();await instructor.ready();
  assert.equal(read().state,'completed');assert(read().observations.find(v=>v.additional)?.done);
  assert(!qrWork('mentor').some(v=>v.id===lessonId),'Completed extra observation must disappear from instructor work');
  assert.equal(await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).count(),0);
  assert(qrWork('author').some(v=>v.id===lessonId),'Confirmation is still the learner’s own pending action');
  await instructor.ctx.close();
  const learner=await profile('author',p.single);
  await learner.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await learner.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await learner.ready();
  await learner.content.getByText('Подтвердить своё участие',{exact:true}).click();
  const ack=learner.content.locator('form').filter({has:learner.page.getByRole('button',{name:'Подтвердить моё участие',exact:true})});
  const beforeAck=read().participation;
  assert(beforeAck.pending.length>1);
  await ack.locator('input[name=fact_0]').check();
  const confirmed=learner.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/training/change?workplace_id='+p.single));
  await ack.getByRole('button',{name:'Подтвердить моё участие',exact:true}).click();
  const response=await confirmed;assert.equal(response.status(),200,await response.text());
  await learner.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await learner.ready();
  const afterAck=read().participation;
  assert.equal(afterAck.confirmed,beforeAck.confirmed+1);assert.equal(afterAck.pending.length,beforeAck.pending.length-1);
  assert(qrWork('author').some(v=>v.id===lessonId),'Partial confirmation must not close the remaining action');
  await learner.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await learner.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await learner.ready();
  await learner.content.getByText('Подтвердить своё участие',{exact:true}).click();
  const remaining=learner.content.locator('form').filter({has:learner.page.getByRole('button',{name:'Подтвердить моё участие',exact:true})});
  const checks=remaining.locator('input[name^=fact_]');assert.equal(await checks.count(),afterAck.pending.length);
  for(const checkbox of await checks.all())await checkbox.check();
  const confirmedAll=learner.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/training/change?workplace_id='+p.single));
  await remaining.getByRole('button',{name:'Подтвердить моё участие',exact:true}).click();
  const finalAck=await confirmedAll;assert.equal(finalAck.status(),200,await finalAck.text());
  await learner.content.getByRole('heading',{name:'СОП рабочего места',exact:true}).waitFor();await learner.ready();
  assert.equal(read().participation.pending.length,0);
  assert(!qrWork('author').some(v=>v.id===lessonId),'No pending work remains after all confirmations');
  assert.equal(await learner.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).count(),0);
  await learner.ctx.close();
  console.log('LC93E2_MOBILE_QR_COMPLETED_EXTRA_AND_PERSONAL_ACK_OK');
  const auditor=await profile('twi',p.multi);
  assert.equal(await auditor.content.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).count(),2);
  const row=auditor.content.locator('.lc836-work-row').filter({hasText:'Срок 2026-01-21'});
  await row.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).click();
  await auditor.content.getByRole('button',{name:'Провести аудит 1-го уровня',exact:true}).waitFor();await auditor.ready();
  await auditor.content.getByRole('button',{name:'Провести аудит 1-го уровня',exact:true}).click();
  await auditor.content.getByRole('heading',{name:'Аудит 1-го уровня',exact:true}).waitFor();await auditor.ready();
  assert.equal(await auditor.content.locator('[data-lc95-audit-question]').count(),20);
  assert.equal(await auditor.content.locator('select[name=method_id],select[name=assignment_id]').count(),0);
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit,p.multi).state,'planned');
  assert.equal((await auditor.ctx.request.get(origin+'/api/lc81/quality/planned-audit?id='+w.audit+'&workplace_id='+p.single)).status(),404);
  assert.equal((await auditor.ctx.request.get(origin+'/api/lc81/quality/options?kind=audit')).status(),404);
  await auditor.content.locator('select[name=session_id]').selectOption(w.session);
  await auditor.content.locator('input[name=observed_on]').fill(x.day);
  for(let i=0;i<20;i++){const q=auditor.content.locator('[data-lc95-audit-question="'+(i+1)+'"]');await q.evaluate(n=>{n.closest('details').open=true});await q.locator('input[value="'+(i===0?'0':'1')+'"]').check();}
  await auditor.content.locator('[data-lc95-audit-question="1"]').evaluate(n=>{n.closest('details').open=true});
  await auditor.content.locator('input[name=note_0]').fill('QA наблюдение отклонения');
  await auditor.content.locator('input[name=feedback]').fill('QA мобильный аудит L1');
  await auditor.content.getByRole('button',{name:'Проверить и завершить',exact:true}).click();
  const observed=auditor.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quality/planned-audit/submit'));
  await auditor.content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).click();
  const auditResponse=await observed;assert.equal(auditResponse.status(),200,await auditResponse.text());const fact=await auditResponse.json();
  await auditor.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await auditor.ready();
  const actual=s.qualityDetail(u.twi.id,1,'audit',fact.audit_id);assert.equal(actual.questions.length,20);assert.equal(actual.stats.no,1);assert.equal(actual.summary,'QA мобильный аудит L1');
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit).state,'done');
  // Use explicit same-origin headers, not Playwright's filtered
  // request.headers() snapshot. First prove these cookies and headers
  // reach the actual current command, then prove old paths do not exist.
  const headers={origin,'x-lc81-request':'1','content-type':'application/json'},request=JSON.parse(auditResponse.request().postData()),oldBody=request.audit;
  const acceptedCount=s.listResources(u.twi.id,'audit.read').length;
  const replay=await auditor.ctx.request.post(origin+'/api/lc81/quality/planned-audit/submit',{headers,data:request});
  assert.equal(replay.status(),200,await replay.text());const repeated=await replay.json();
  assert.equal(repeated.duplicate,true);assert.equal(repeated.audit_id,fact.audit_id);
  for(const route of ['quality/audit','quality/workplace-audit','mobile-audit/export','mobile-audit/preview','mobile-audit/commit','mobile-audit/receipt']){
   const denied=await auditor.ctx.request.post(origin+'/api/lc81/'+route,{headers,data:oldBody});
   assert.equal(denied.status(),404,'removed route '+route+' status '+denied.status()+': '+await denied.text());
  }
  assert.equal((await auditor.ctx.request.get(origin+'/api/lc81/mobile-audit/options')).status(),404);
  assert.equal((await auditor.ctx.request.get(origin+'/mobile-audit-ui.js')).status(),404);
  assert.equal(s.listResources(u.twi.id,'audit.read').length,acceptedCount);
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit).fact.id,fact.audit_id);
  assert.equal(await auditor.content.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).count(),1);
  assert.equal(await auditor.content.locator('.lc836-work-row').filter({hasText:'Срок 2026-01-21'}).count(),0);
  await auditor.ctx.close();assert.deepEqual(errors,[]);
  console.log('LC836_WORKPLACE_MOBILE_TWI_L1_EXACT_20_QUESTIONS_OK');
  console.log('LC836_MOBILE_NATIVE_TWI_AND_L1_ATOMIC_COMPLETION_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});

test('LC836 source revision replacement, forbidden operation move and withdrawal invalidate stale QR writes',async()=>{
 const x=await setupApproval({workplaceWork:true});
 const {store:s,users:u,admin:a,workplacePilot:p,workplaceWorkPilot:w}=x;
 try{
  await grants(x);
  const view=(who,id)=>s.workplaceQrView(u[who].id,1,id,true).work;
  const previous=s.trainingDetail(u.mentor.id,1,w.assignment,p.multi);
  const oldPlan=s.calendarDetail(u.twi.id,1,w.secondAudit,p.multi);
  const oldOptions=s.plannedAuditOptions(u.twi.id,1,w.secondAudit,p.multi);
  const protocol={id:w.assignment,expected_revision:previous.rev,facts:[{stage_code:previous.next,held_at:'2026-01-20T09:00',duration_minutes:10,result:'completed',notes:'QA stale QR',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:previous.next==='support'?'assigned':previous.next.startsWith('follow')?'conforms':previous.next.startsWith('try')?'independent':'ready',step_position:null,next_action:'',summary:null}}]};
  const next=(await x.passport(await x.draft('QA изменённая рабочая инструкция'))).revision_id;
  await x.submit(next);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,next,stage);
  await x.impact(next);await x.change('director',next,'publish','publish');
  const item=view('mentor',p.multi).training.find(i=>i.id===w.assignment);
  assert(item,'historical assignment remains visible for explicit review');assert.equal(item.revision_id,x.old);assert.equal(item.current_revision_id,next);assert.equal(item.current,false);assert.equal(item.can_sop,false);
  assert.equal(s.trainingDetail(u.author.id,1,w.assignment,p.multi).workplace_work.revision_id,x.old);
  assert.throws(()=>s.trainingSop(u.mentor.id,1,w.assignment,p.multi),e=>[409,422].includes(e.status));
  await assert.rejects(s.recordInstructionProtocol(u.mentor.id,1,protocol,p.multi),e=>e.status===409);
  assert.deepEqual(s.trainingDetail(u.mentor.id,1,w.assignment).facts,previous.facts);
  assert.equal(s.calendarDetail(u.twi.id,1,w.secondAudit,p.multi).workplace_work.revision_id,x.old);
  const op=s.readResource(a.id,'operation.read',x.operation);
  const move={type:'operation',operation:'update',id:op.id,expected_revision:op.rev,fields:{unit_id:op.unit_id,code:op.code,name:op.name,criticality:op.criticality,equipment_id:op.equipment_id,workplace_id:p.empty}};
  // An operation with an approved SOP cannot be relocated in place.
  // Preserve the actual domain guard; do not corrupt the fixture to bypass it.
  await assert.rejects(s.changeDirectory(a.id,1,move),e=>e.status===422&&/Нельзя менять контекст операции с согласованными СОП/.test(e.message));
  const unchanged=s.readResource(a.id,'operation.read',x.operation);
  assert.equal(unchanged.rev,op.rev);assert.equal(unchanged.workplace_id,p.multi);
  assert.equal(view('mentor',p.multi).training.find(i=>i.id===w.assignment).revision_id,x.old);
  // A native withdrawal removes the effective SOP of this exact document.
  // Other current SOPs at the same operation must not substitute for it.
  await x.change('director',next,null,'withdraw','QA вывод инструкции из действия');
  assert.equal(x.detail('director',next).document_state,'withdrawn');
  const remaining=s.workplaceQrView(u.mentor.id,1,p.multi,true);
  assert(remaining.groups.find(g=>g.id===x.operation)?.items.length>0);
  assert(!remaining.groups.flatMap(g=>g.items).some(d=>d.document_id===x.document));
  assert(!view('mentor',p.multi).training.some(i=>i.id===w.assignment));
  assert(!view('twi',p.multi).audits.some(i=>i.id===w.secondAudit));
  assert.equal(s.workplaceQrView(a.id,1,p.empty,true).total,0);
  assert.deepEqual(s.workplaceQrView(a.id,1,p.empty,true).work,{training:[],audits:[]});
  assert.throws(()=>s.trainingDetail(u.mentor.id,1,w.assignment,p.multi),denied);
  assert.throws(()=>s.calendarDetail(u.twi.id,1,w.secondAudit,p.multi),denied);
  assert.throws(()=>s.plannedAuditOptions(u.twi.id,1,w.secondAudit,p.multi),denied);
  await assert.rejects(s.recordInstructionProtocol(u.mentor.id,1,protocol,p.multi),denied);
  await assert.rejects(s.changeSchedule(u.twi.id,1,{id:w.secondAudit,expected_revision:oldPlan.rev,command:'cancel',fields:{}},p.multi),denied);
  const staleAudit={assignment_id:w.assignment,assignment_rev:oldOptions.assignment.rev,method_id:w.method,session_id:w.session,observed_on:x.day,responses:oldOptions.method.criteria.map(c=>({criterion_id:c.id,value:1,note:''})),feedback:'QA stale workplace'};
  await assert.rejects(s.submitPlannedAudit(u.twi.id,1,{workplace_id:p.multi,schedule_id:w.secondAudit,expected_revision:oldPlan.rev,expected_draft_revision:0,request_id:randomUUID(),audit:staleAudit}),denied);
  assert.equal(s.calendarDetail(u.twi.id,1,w.secondAudit).state,'planned');
  assert.deepEqual(s.trainingDetail(u.mentor.id,1,w.assignment).facts,previous.facts);
  console.log('LC836_REPLACED_REVISION_FORBIDDEN_MOVE_AND_WITHDRAWAL_FAIL_CLOSED_OK');
 }finally{await x.cleanup()}
});


test('LC9.5 L1 planned audit from My plan: primary answers, hidden exceptions, draft reopen desktop/mobile, atomic completion',async()=>{
 const x=await setupApproval({workplaceWork:true});let browser,server,proxy;
 const {store:s,users:u,workplaceWorkPilot:w}=x;
 try{
  await grants(x);
  const key=path.join(x.root,'lc95-key.pem'),cert=path.join(x.root,'lc95-cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+proxy.address().port;
  server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});const errors=[],initial=s.calendarDetail(u.twi.id,1,w.audit),before=s.listResources(u.twi.id,'audit.read').length;
  async function profile(mobile){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),content=page.locator('#content');
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   await page.goto(origin);await page.locator('#login input[name=login]').fill('twi');await page.locator('#login input[name=password]').fill(x.password);
   await page.getByRole('button',{name:'Войти',exact:true}).click();
   await page.locator('#workspace').waitFor();
   const ready=async()=>{await page.bringToFront();await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await page.locator('#save-indicator[data-kind="saved"]').waitFor();assert.equal(await page.locator('#status.error').count(),0)};
   await ready();
   const nav=page.locator('#nav [data-action="plan.read"]'),group=nav.locator('xpath=ancestor::details');
   await nav.waitFor({state:'attached'});
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   await nav.click();await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await ready();
   const row=content.getByRole('row').filter({hasText:initial.date}).filter({has:page.getByRole('button',{name:'Открыть событие',exact:true})});
   assert.equal(await row.count(),1);
   await row.getByRole('button',{name:'Открыть событие',exact:true}).click();
   await content.getByRole('button',{name:'Провести аудит 1-го уровня',exact:true}).click();
   await content.getByRole('heading',{name:'Аудит 1-го уровня',exact:true}).waitFor();await ready();
   const q=i=>content.locator('[data-lc95-audit-question="'+i+'"]');
   const open=async i=>{const f=q(i);await f.evaluate(e=>{e.closest('details').open=true});await f.locator('input[value="1"]').waitFor();return f};
   const check=async(i,val)=>{const f=await open(i);if(val==='not_observed'||val==='not_applicable'){if(await f.locator('[data-lc95-audit-exclusions]').isHidden())await f.getByRole('button',{name:'Исключение',exact:true}).click()}await f.locator('input[type=radio][value="'+val+'"]').check();assert.equal(await f.locator('input[type=radio]:checked').count(),1);return f};
   const reason=(i,value)=>q(i).locator('input[name="note_'+(i-1)+'"]').fill(value);
   const request=(suffix)=>page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quality/planned-audit/'+suffix));
   return {ctx,page,content,q,open,check,reason,request,ready};
  }
  const desk=await profile(false),q1=await desk.open(1);
  assert.equal(await desk.content.locator('[data-lc95-audit-question]').count(),20);
  assert.equal(await q1.locator('input[type=radio]:checked').count(),0);
  assert(await q1.locator('input[value="1"]').isVisible());assert(await q1.locator('input[value="0"]').isVisible());
  assert(await q1.locator('[data-lc95-audit-exclusions]').isHidden());
  await desk.check(1,'1');await desk.check(1,'not_observed');await desk.reason(1,'QA причина наблюдения');
  await desk.check(1,'0');assert(await q1.locator('[data-lc95-audit-exclusions]').isHidden());
  await desk.check(1,'not_applicable');await desk.reason(1,'QA критерий неприменим');
  await desk.check(2,'not_observed');await desk.reason(2,'');
  await desk.content.locator('select[name=session_id]').selectOption(w.session);
  await desk.content.locator('input[name=feedback]').fill('QA обратная связь аудита');
  const save1=desk.request('draft');await desk.content.getByRole('button',{name:'Сохранить черновик',exact:true}).click();const saved=await save1;assert.equal(saved.status(),200,await saved.text());await desk.ready();
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit).state,'planned');assert.equal(s.listResources(u.twi.id,'audit.read').length,before);
  const persisted=s.plannedAuditOptions(u.twi.id,1,w.audit).draft.audit;
  assert.equal(persisted.responses[0].value,'not_applicable');assert.equal(persisted.responses[0].note,'QA критерий неприменим');
  assert.equal(persisted.responses[1].value,'not_observed');assert.equal(persisted.responses[1].note,'');
  await desk.ctx.close();
  const phone=await profile(true),first=await phone.open(1);
  assert(await first.locator('input[value=not_applicable]').isChecked());assert(await first.locator('[data-lc95-audit-exclusions]').isVisible());
  assert.equal(await first.locator('input[name=note_0]').inputValue(),'QA критерий неприменим');
  await phone.open(2);assert(await phone.q(2).locator('input[value=not_observed]').isChecked());
  assert(await phone.q(2).locator('[data-lc95-audit-exclusions]').isVisible());
  await phone.check(3,'0');await phone.reason(3,'QA замечание');
  for(let i=4;i<=20;i++)await phone.check(i,'1');
  await phone.content.getByRole('button',{name:'Проверить и завершить',exact:true}).click();
  await phone.content.getByRole('button',{name:'К вопросу 2',exact:true}).waitFor();
  assert.equal(await phone.content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).count(),0);
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit).state,'planned');
  await phone.content.getByRole('button',{name:'К вопросу 2',exact:true}).click();await phone.reason(2,'QA этап не наблюдался');
  await phone.content.getByRole('button',{name:'Проверить и завершить',exact:true}).click();
  await phone.content.getByRole('heading',{name:'Проверка перед регистрацией',exact:true}).waitFor();
  const submit=phone.request('submit');await phone.content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).click();
  const response=await submit;assert.equal(response.status(),200,await response.text());const data=await response.json();await phone.ready();
  const finished=s.calendarDetail(u.twi.id,1,w.audit);
  assert.equal(finished.state,'done');assert.equal(finished.fact.id,data.audit_id);
  const result=s.qualityDetail(u.twi.id,1,'audit',data.audit_id);assert.equal(result.stats.observed,18);assert.equal(result.stats.yes,17);assert.equal(result.stats.no,1);assert.equal(result.stats.not_observed,1);assert.equal(result.stats.not_applicable,1);assert.equal(result.stats.pct,100*17/18);
  assert.deepEqual(result.questions.slice(0,3).map(q=>[q.response,q.note]),[['not_applicable','QA критерий неприменим'],['not_observed','QA этап не наблюдался'],['no','QA замечание']]);
  assert.equal(s.listResources(u.twi.id,'audit.read').length,before+1);
  // Repeat the exact browser request; the same authorized receipt is returned.
  const body=JSON.parse(response.request().postData()),repeat=await s.submitPlannedAudit(u.twi.id,1,body);assert.equal(repeat.audit_id,data.audit_id);assert.equal(repeat.duplicate,true);
  await phone.content.getByRole('button',{name:'Открыть зарегистрированный факт',exact:true}).click();
  await phone.content.getByText('QA критерий неприменим',{exact:true}).waitFor();await phone.content.getByText('QA этап не наблюдался',{exact:true}).waitFor();
  assert.equal(s.listResources(u.twi.id,'audit.read').length,before+1);assert.deepEqual(errors,[]);
  await phone.ctx.close();console.log('LC95_MY_PLAN_DESKTOP_MOBILE_EXCLUSION_REOPEN_NATIVE_COMPLETION_OK');
 }finally{if(browser)await browser.close();await close(proxy);await close(server);await x.cleanup()}
});
