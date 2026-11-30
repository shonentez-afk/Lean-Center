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
 const author=await enable('author',[...core,'training.confirm_participation'],{kind:'self'});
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
  const complete={id:w.audit,expected_revision:after.rev,command:'complete',fields:{fact_id:fact.id}};
  await assert.rejects(s.changeSchedule(u.twi.id,1,complete,p.single),denied);
  await s.changeSchedule(u.twi.id,1,complete,p.multi);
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
  // Native TWI fact from the actual mobile form.
  const instructor=await profile('mentor',p.single);
  await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await instructor.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await instructor.ready();
  const protocol=instructor.content.locator('form').filter({has:instructor.page.getByRole('button',{name:'Проверить и записать',exact:true})});
  await protocol.locator('input[name=include_0]').check();
  await protocol.locator('input[name=time_0]').fill('2026-01-20T08:00');
  await protocol.locator('input[name=minutes_0]').fill('10');
  await protocol.locator('select[name=result_0]').selectOption('ready');
  await protocol.locator('input[name=note_0]').fill('QA мобильный факт TWI');
  await protocol.locator('input[name=worked]').fill('Подготовка выполнена');await protocol.locator('input[name=repeat]').fill('Не требуется');await protocol.locator('input[name=next]').fill('Показ операции');
  await protocol.locator('input[name=mentor_ack]').check();
  const recorded=instructor.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/training/protocol?workplace_id='+p.single));
  await protocol.getByRole('button',{name:'Проверить и записать',exact:true}).click();
  const saved=await recorded;assert.equal(saved.status(),200,await saved.text());
  await instructor.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await instructor.ready();
  const taught=s.trainingDetail(u.author.id,1,w.singleAssignment);
  assert.equal(taught.facts.length,before.facts.length+1);assert(taught.facts.some(f=>f.notes==='QA мобильный факт TWI'));
  // Complete the remaining required stages through the same protected API.
  // The additional observation and learner confirmation below use the phone UI.
  const lessonId=w.singleAssignment,read=()=>s.trainingDetail(u.mentor.id,1,lessonId),d=read();
  const facts=d.stages.filter(v=>!v.done).map(v=>({stage_code:v.code,held_at:'2026-01-20T08:01',duration_minutes:5,result:'completed',notes:'QA обязательный этап',witness_id:null,mentor_ack:true,trainee_ack:false,protocol:{observation:v.outcomes[0][0],step_position:null,next_action:'',summary:null}}));
  await s.recordInstructionProtocol(u.mentor.id,1,{id:lessonId,expected_revision:d.rev,facts});
  assert.equal(read().state,'completed');
  // No QR listing of completed work for the instructor until there is work;
  // create a follow-up through the native command and return to it on mobile.
  await s.changeTraining(u.mentor.id,1,{id:lessonId,expected_revision:read().rev,command:'add_observation',fields:{scheduled_on:x.day,scheduled_time:null,reason:'QA дополнительная проверка'}});
  await instructor.page.reload();await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).waitFor();await instructor.ready();
  await instructor.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await instructor.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await instructor.ready();
  const extraProtocol=instructor.content.locator('form').filter({has:instructor.page.getByRole('button',{name:'Проверить и записать',exact:true})});
  await extraProtocol.locator('input[name=include_0]').check();
  await extraProtocol.locator('input[name=time_0]').fill(x.day+'T09:00');
  await extraProtocol.locator('input[name=minutes_0]').fill('5');
  await extraProtocol.locator('select[name=result_0]').selectOption('conforms');
  await extraProtocol.locator('input[name=note_0]').fill('QA мобильное дополнительное наблюдение');
  await extraProtocol.locator('input[name=worked]').fill('Выполнено по СОП');await extraProtocol.locator('input[name=repeat]').fill('Не требуется');await extraProtocol.locator('input[name=next]').fill('Самостоятельная работа в рамках допуска');
  await extraProtocol.locator('input[name=mentor_ack]').check();
  const extraRecorded=instructor.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/training/protocol?workplace_id='+p.single));
  await extraProtocol.getByRole('button',{name:'Проверить и записать',exact:true}).click();
  const extraSaved=await extraRecorded;assert.equal(extraSaved.status(),200,await extraSaved.text());
  await instructor.ready();assert.equal(read().state,'completed');assert(read().observations.find(v=>v.additional)?.done);
  await instructor.ctx.close();
  const learner=await profile('author',p.single);
  await learner.content.getByRole('button',{name:'Открыть обучение TWI',exact:true}).click();
  await learner.content.getByRole('heading',{name:/Карточка обучения/}).waitFor();await learner.ready();
  await learner.content.getByText('Подтвердить своё участие',{exact:true}).click();
  const ack=learner.content.locator('form').filter({has:learner.page.getByRole('button',{name:'Подтвердить моё участие',exact:true})});
  await ack.locator('input[type=checkbox]').first().check();
  const confirmed=learner.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/training/change?workplace_id='+p.single));
  await ack.getByRole('button',{name:'Подтвердить моё участие',exact:true}).click();
  const response=await confirmed;assert.equal(response.status(),200,await response.text());await learner.ready();
  assert.equal(read().participation.confirmed,1);
  await learner.ctx.close();
  console.log('LC93E2_MOBILE_QR_COMPLETED_EXTRA_AND_PERSONAL_ACK_OK');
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
  await auditor.content.locator('select[name=session_id]').selectOption(w.session);
  await auditor.content.locator('input[name=observed_on]').fill(x.day);
  for(let i=0;i<20;i++)await auditor.content.locator('select[name=answer_'+i+']').selectOption(i===0?'0':'1');
  await auditor.content.locator('input[name=note_0]').fill('QA наблюдение отклонения');
  await auditor.content.locator('input[name=feedback]').fill('QA мобильный аудит L1');
  const observed=auditor.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quality/workplace-audit'));
  await auditor.content.getByRole('button',{name:'Зарегистрировать аудит',exact:true}).click();
  const auditResponse=await observed;assert.equal(auditResponse.status(),200,await auditResponse.text());const fact=await auditResponse.json();
  await auditor.content.getByText('Подтвердить выполнение',{exact:true}).waitFor();await auditor.ready();
  const actual=s.qualityDetail(u.twi.id,1,'audit',fact.id);assert.equal(actual.questions.length,20);assert.equal(actual.stats.no,1);assert.equal(actual.summary,'QA мобильный аудит L1');
  const planned=s.calendarDetail(u.twi.id,1,w.audit,p.multi);assert.equal(planned.state,'planned');assert(planned.candidates.some(c=>c.id===fact.id));
  await auditor.content.getByText('Подтвердить выполнение',{exact:true}).click();
  await auditor.content.locator('select[name=fact_id]').selectOption(fact.id);
  const completed=auditor.page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/calendar/change?workplace_id='+p.multi));
  await auditor.content.getByRole('button',{name:'Связать факт и завершить',exact:true}).click();
  const done=await completed;assert.equal(done.status(),200,await done.text());
  await auditor.content.getByRole('heading',{name:'Назначения рабочего места',exact:true}).waitFor();await auditor.ready();
  assert.equal(s.calendarDetail(u.twi.id,1,w.audit).state,'done');
  assert.equal(await auditor.content.getByRole('button',{name:'Открыть назначенный аудит L1',exact:true}).count(),1);
  assert.equal(await auditor.content.locator('.lc836-work-row').filter({hasText:'Срок 2026-01-21'}).count(),0);
  await auditor.ctx.close();assert.deepEqual(errors,[]);
  console.log('LC836_WORKPLACE_MOBILE_TWI_L1_EXACT_20_QUESTIONS_OK');
  console.log('LC836_MOBILE_NATIVE_TWI_AND_L1_EXPLICIT_COMPLETION_OK');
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
  const oldOptions=s.qualityOptions(u.twi.id,1,'audit',p.multi,w.secondAudit);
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
  assert.throws(()=>s.qualityOptions(u.twi.id,1,'audit',p.multi,w.secondAudit),denied);
  await assert.rejects(s.recordInstructionProtocol(u.mentor.id,1,protocol,p.multi),denied);
  await assert.rejects(s.changeSchedule(u.twi.id,1,{id:w.secondAudit,expected_revision:oldPlan.rev,command:'cancel',fields:{}},p.multi),denied);
  const staleAudit={assignment_id:w.assignment,assignment_rev:oldOptions.assignments[0].rev,method_id:w.method,session_id:w.session,observed_on:x.day,responses:oldOptions.methods[0].criteria.map(c=>({criterion_id:c.id,value:1,note:''})),feedback:'QA stale workplace'};
  await assert.rejects(s.createWorkplaceAudit(u.twi.id,1,{workplace_id:p.multi,schedule_id:w.secondAudit,expected_revision:oldPlan.rev,audit:staleAudit}),denied);
  assert.equal(s.calendarDetail(u.twi.id,1,w.secondAudit).state,'planned');
  assert.deepEqual(s.trainingDetail(u.mentor.id,1,w.assignment).facts,previous.facts);
  console.log('LC836_REPLACED_REVISION_FORBIDDEN_MOVE_AND_WITHDRAWAL_FAIL_CLOSED_OK');
 }finally{await x.cleanup()}
});
