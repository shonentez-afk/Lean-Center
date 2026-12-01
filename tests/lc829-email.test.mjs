import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import tls from 'node:tls';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {copySecureCheckpoint} from '../server/lc81/maintenance.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {composeEmail,loadEmailConfig,normalizeEmail,publicEmailProfiles,sendSmtp} from '../server/lc81/email-transport.mjs';
import {emailNoticeRule,emailNoticeInfo,EMAIL_TIMING_RULES,RECOMMENDED_REMINDER_DAYS} from '../server/lc81/email-notice-policy.mjs';
const origin='https://qa.invalid',password='qa-only-fake-smtp-password';
const profile={id:'qa',host:'smtp.example.invalid',port:465,security:'tls',from:'lean@example.invalid',auth:'plain',username:'qa@example.invalid',password,recipient_domains:['example.invalid']};
const env=dir=>({LC82_EMAIL_ENABLED:'1',LC82_EMAIL_ORIGIN:origin,LC82_EMAIL_DATA_DIR:dir,LC82_EMAIL_INSTANCE:'d'.repeat(64),LC82_EMAIL_PROFILES:JSON.stringify([profile])});
const cfg=dir=>loadEmailConfig(env(dir),origin,dir);
const denied=/администратор|недоступ|полномоч|доступ/i;
function part(mime,type='plain'){
 const start='Content-Type: text/'+type+'; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n',i=mime.indexOf(start);assert(i>=0);
 const value=mime.slice(i+start.length).split('\r\n--')[0].replace(/\r\n/g,'');
 return Buffer.from(value,'base64').toString('utf8');
}
const expectedLink=(n,site=origin)=>site+'/#lc82-notice='+n;
test('LC829 deployment binding, address syntax, only safe profile and MIME projection',()=>{
 const dir='/tmp/lc829-isolated';
 assert.equal(loadEmailConfig({},origin,dir),null);
 assert.equal(loadEmailConfig({...env(dir),LC81_SCHEDULER_DISABLED:'1'},origin,dir),null);
 assert.throws(()=>loadEmailConfig(env(dir),origin,dir+'-copy'),/DEPLOYMENT/);
 assert.throws(()=>loadEmailConfig({...env(dir),LC82_EMAIL_PROFILES:JSON.stringify([{...profile,security:'plaintext'}])},origin,dir),/PROFILE/);
 assert.throws(()=>loadEmailConfig({...env(dir),LC82_EMAIL_PROFILES:JSON.stringify([{...profile,host:'127.0.0.1'}])},origin,dir),/PROFILE/);
 assert.notEqual(cfg(dir).profiles[0].binding,cfg(dir+'-copy').profiles[0].binding);
 for(const a of ['a@example.invalid\r\nBcc: other@example.invalid','a,b@example.invalid','a@localhost','a..b@example.invalid','a@example.invalid '])assert.equal(normalizeEmail(a),null);
 assert.equal(normalizeEmail('worker+qa@EXAMPLE.INVALID'),'worker+qa@example.invalid');
 const p=cfg(dir).profiles[0],publicView=publicEmailProfiles(cfg(dir));
 assert(!JSON.stringify(publicView).includes(password));assert(!('username' in publicView[0]));
 const id=randomUUID(),n=randomUUID(),message={id,notice_id:n,recipient:'worker@example.invalid',category:'sop_review',origin,created_at:'2026-11-29T10:00:00.000Z'};
 const mime=composeEmail(p,message),body=part(mime),html=part(mime,'html');
 assert(mime.includes('Message-ID: <'+id+'@example.invalid>'));assert(body.includes(expectedLink(n)));assert(body.includes('Актуализация СОП'));assert(html.includes('href="'+expectedLink(n)+'"'));
 assert(!mime.includes(password));assert(!body.includes(password));assert.throws(()=>composeEmail(p,{...message,recipient:'x@outside.invalid'}),/INVALID/);
 console.log('LC829_EMAIL_SAFE_CONFIG_MIME_OK');
});
test('LC829 E1.2 explicit event routing, actual deadline, actionable text and private or detailed HTML',()=>{
 assert.deepEqual(RECOMMENDED_REMINDER_DAYS,{approval:2,familiarization:2,training:3,sop_review:30,audit:3,task:3,credential:30,admission:30});
 assert.equal(EMAIL_TIMING_RULES.length,10);
 const cases=[
 ['action_required','sop_approval','approval',true],['approval_due','sop_approval','approval',true],['returned','sop_approval','approval',true],['returned','sop_approval','information',false],
 ['effective','sop_approval','information',false],['withdrawn','sop_approval','information',false],['publication_scheduled','sop_approval','information',false],['publication_cancelled','sop_approval','approval',true],['publication_blocked','sop_approval','information',false],
 ['familiarization_required','familiarization','familiarization',true],['familiarization_deadline','familiarization','familiarization',true],['familiarization_scope_changed','familiarization','familiarization',true],['familiarization_confirmed','familiarization','familiarization',false],['familiarization_due','familiarization','familiarization',true],
 ['training_assigned','training','training',true],['training_changed','training','training',false],['training_due','training','training',true],['sop_review_due','sop','sop_review',true],
 ['schedule_assigned','schedule','audit',true],['schedule_cancelled','schedule','audit',false],['schedule_due','schedule','audit',true],['audit_result','audit','audit',false],['practical_result','assessment','audit',false],
 ['task_assigned','task','task',true],['task_result','task','task',true],['task_cancelled','task','task',false],['task_due','task','task',true],
 ['authorization_due','authorization','credential',true],['admission_due','training','admission',true],['remark_assigned','remark','remarks',true],['remark_review','remark','remarks',false],['remark_accepted','remark','remarks',false],['remark_rejected','remark','remarks',false],['remark_task','remark','remarks',false]];
 const notice={kind:'sop_review_due',label:'Приближается срок: актуализация СОП',title:'Учебный СОП <script>alert(1)</script>',reason:'Учебный',due_on:'2026-12-29',state:'Требуется пересмотр',pending:true,route:{type:'sop',id:randomUUID()}};
 for(const [kind,type,category,pending] of cases){
  const n={...notice,kind,pending,route:{type,id:randomUUID()}},r=emailNoticeRule(n);assert.equal(r?.category,category,kind);assert(r.action&&r.cta,kind);
  assert.equal(emailNoticeRule({...n,route:{type:'person'}}),null,kind);
  assert.equal(emailNoticeRule({...n,email_current:false}),null,kind);
  assert.equal(emailNoticeRule({...n,deliverable:false}),null,kind);
 }
 assert.equal(emailNoticeRule({...notice,pending:false}),null);
 assert.equal(emailNoticeRule({...notice,kind:'unknown_event'}),null);
 for(const [kind,type] of [['credential_due','credential'],['appointment_due','appointment']])assert.equal(emailNoticeRule({...notice,kind,pending:true,route:{type,id:randomUUID()}}),null,kind);
 const approval={...notice,kind:'action_required',route:{type:'sop_approval',stage:'director'}};
 assert.equal(emailNoticeInfo(approval,'2026-11-29').cta,'Открыть утверждение СОП');
 const base={id:randomUUID(),recipient:'worker@example.invalid',notice_id:randomUUID(),category:'sop_review',origin,created_at:'2026-11-29T10:00:00.000Z'};
 const privateMime=composeEmail(profile,{...base,info:emailNoticeInfo(notice,'2026-11-29',false)});
 assert(part(privateMime).includes('29.12.2026 · осталось 30 календ. дн.'));
 assert(part(privateMime).includes('Открыть СОП для актуализации: '+expectedLink(base.notice_id)));
 assert(!part(privateMime).includes(notice.title));assert(!part(privateMime,'html').includes(notice.title));
 const detailed=composeEmail(profile,{...base,info:emailNoticeInfo(notice,'2026-12-30',true)});
 assert(part(detailed).includes('просрочено на 1 календ. дн.'));assert(part(detailed).includes(notice.title));
 const html=part(detailed,'html');assert(html.includes('&lt;script&gt;'));assert(!html.includes('<script>'));assert(html.includes('href="'+expectedLink(base.notice_id)+'"'));assert(html.includes('Переход не подтверждает выполнение'));
 const dueToday=composeEmail(profile,{...base,info:emailNoticeInfo(notice,'2026-12-29')});assert(part(dueToday).includes('· сегодня'));
 const cancelled=composeEmail(profile,{...base,info:emailNoticeInfo({...notice,kind:'task_cancelled',pending:false,route:{type:'task'}},'2026-11-29')});assert(!part(cancelled).includes('29.12.2026'));
 const malformed=composeEmail(profile,{...base,info:emailNoticeInfo({...notice,due_on:'2026-02-31'},'2026-11-29')});assert(!part(malformed).includes('Срок:'));
 console.log('LC829_E12_RULES_MIME_DEADLINE_PRIVACY_OK',cases.length);
});
test('LC829 local encrypted SMTP: accepted, explicit refusal, lost ACK, access recheck, no plaintext fallback',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lc829-tls-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const keyFile=path.join(dir,'key.pem'),certFile=path.join(dir,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',keyFile,'-out',certFile],{stdio:'ignore'});
 const key=await fs.readFile(keyFile),cert=await fs.readFile(certFile),received=[],commands=[],sockets=new Set();
 let mode='accepted';
 function dialogue(s,greeting=true){
  sockets.add(s);s.on('error',()=>{});s.once('close',()=>sockets.delete(s));
  if(greeting)s.write('220 local QA\r\n');
  let buf='',data=false,content=[];
  s.on('data',chunk=>{
   buf+=chunk.toString();let i;
   while((i=buf.indexOf('\r\n'))>=0){
    const line=buf.slice(0,i);buf=buf.slice(i+2);
    if(data){
     if(line!=='.'){content.push(line);continue}
     data=false;received.push(content.join('\r\n'));
     if(mode==='lost')s.destroy();else s.write(mode==='temporary'?'451 local temporary\r\n':mode==='permanent'?'550 local permanent\r\n':'250 local accepted\r\n');
     continue;
    }
    commands.push(line.startsWith('AUTH')?'AUTH':line);
    if(line.startsWith('EHLO '))s.write('250-local QA\r\n250 AUTH PLAIN\r\n');
    else if(line==='AUTH PLAIN '+Buffer.from('\0'+profile.username+'\0'+profile.password).toString('base64'))s.write('235 accepted\r\n');
    else if(line==='MAIL FROM:<'+profile.from+'>'||line==='RCPT TO:<worker@example.invalid>')s.write('250 ok\r\n');
    else if(line==='DATA'){data=true;s.write('354 go ahead\r\n')}
    else s.write('500 invalid\r\n');
   }
  });
 }
 const server=tls.createServer({key,cert},s=>dialogue(s));server.on('tlsClientError',()=>{});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve))});
 const p={...profile,host:'localhost',port:server.address().port},msg={id:randomUUID(),notice_id:randomUUID(),recipient:'worker@example.invalid',category:'task',origin,created_at:new Date().toISOString()};
 assert.deepEqual(await sendSmtp(p,msg,{ca:cert}),{status:'accepted',code:'smtp_accepted'});
 mode='temporary';assert.equal((await sendSmtp(p,msg,{ca:cert})).status,'retry');
 mode='permanent';assert.equal((await sendSmtp(p,msg,{ca:cert})).status,'failed');
 mode='lost';assert.equal((await sendSmtp(p,msg,{ca:cert})).status,'uncertain');
 const count=received.length;
 assert.equal((await sendSmtp(p,msg,{ca:cert,beforeData:()=>false})).status,'cancelled');assert.equal(received.length,count);
 assert.notEqual((await sendSmtp(p,msg)).status,'accepted');assert.equal(received.length,count,'untrusted cert cannot send');
 assert.equal(commands.filter(c=>c==='AUTH').length,5);
 // STARTTLS must never fall back to plaintext if the relay does not advertise it.
 const clear=net.createServer(s=>{
  sockets.add(s);s.on('error',()=>{});s.once('close',()=>sockets.delete(s));s.write('220 local clear\r\n');
  s.on('data',b=>{commands.push('clear:'+b.toString().trim());s.write('250 local clear\r\n')});
 });
 await new Promise(resolve=>clear.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>clear.close(resolve))});
 assert.deepEqual(await sendSmtp({...p,port:clear.address().port,security:'starttls'},msg),{status:'failed',code:'tls_required'});
 assert(commands.filter(c=>c.startsWith('clear:')).every(c=>c.startsWith('clear:EHLO ')));
 assert.equal(received.length,count);
 console.log('LC829_LOCAL_SMTP_TLS_NO_EXTERNAL_MAIL_OK');
});
test('LC829 durable email consent, authorized inbox, SOP deadline, retries and restart isolation',async t=>{
 const sent=[];let outcome={status:'accepted',code:'smtp_accepted'};
 const transport=async(p,m,guards)=>{
  assert(guards.beforeEnvelope());assert(guards.beforeData());
  sent.push({recipient:m.recipient,notice_id:m.notice_id,id:m.id,category:m.category,mime:composeEmail(p,m)});return outcome;
 };
 const x=await setupApproval({emailConfig:cfg,emailSender:transport});t.after(x.cleanup);
 const {store,users,admin,day}=x,uid=users.author.id,aid=admin.id,person=users.author.person_id,manager=users.manager.id;
 const status=()=>store.emailAdminStatus(aid,1),personal=()=>store.emailPreferences(uid,1),feed=()=>store.notificationFeed(uid,1,{limit:50}).items;
 const categories={...status().policy.categories,task:true,sop_review:true};
 const policy=(revision,enabled)=>({expected_revision:revision,enabled,profile_id:'qa',categories,max_attempts:3});
 assert.equal(status().policy.enabled,false);assert.equal(personal().available,false);
 assert.throws(()=>store.emailAdminStatus(uid,1),denied);
 await assert.rejects(store.setEmailPolicy(uid,1,policy(0,true)),denied);
 await store.setEmailPolicy(aid,1,policy(0,false));
 const contact={person_id:person,expected_revision:0,address:'worker@example.invalid',confirmed:true,test_allowed:true};
 await assert.rejects(store.saveEmailContact(uid,1,contact),denied);
 await assert.rejects(store.saveEmailContact(aid,1,{...contact,confirmed:false}),/подтвердите/);
 await store.saveEmailContact(aid,1,contact);
 await assert.rejects(store.saveEmailContact(aid,1,{...contact,person_id:users.observer.person_id}),/закреплён/);
 assert.equal(personal().address,contact.address);assert.equal(personal().available,false);
 assert(!JSON.stringify(status()).includes(password));assert(!JSON.stringify(status()).includes(cfg(x.target).profiles[0].binding));
 await assert.rejects(store.queueEmailTest(uid,1,{person_id:person,confirmed:true}),denied);
 await store.queueEmailTest(aid,1,{person_id:person,confirmed:true});assert.equal(sent.length,0);
 assert.equal((await store.runEmailDelivery()).finished,1);assert.equal(sent[0].notice_id,null);assert.equal(status().counts.accepted,1);
 await assert.rejects(store.queueEmailTest(aid,1,{person_id:person,confirmed:true}),/недавно/);
 const role=store.adminData(aid).assignments.find(a=>a.person_id===person);assert(role);
 await store.setPolicy(aid,{role_id:role.role_id,revision:0,permissions:['task.read','task.detail','task.implement_own','task.start','plan.read','training.read','training.detail','operation.read']});
 let grant=await store.grant(aid,{account_id:uid,assignment_id:role.id,scope:{kind:'self'},valid_to:null});
 const make=title=>store.createTask(manager,1,{source:null,title,owner_id:person,due_on:day,kind:'corrective',priority:'normal'});
 const notice=id=>feed().find(n=>n.kind==='task_assigned'&&n.route.id===id);
 const early=await make('Учебное поручение до включения');assert(notice(early.id)?.pending);
 await store.setEmailPolicy(aid,1,policy(1,true));
 const pre=await make('Учебное поручение до согласия');assert(notice(pre.id)?.pending);
 await store.saveEmailPreferences(uid,1,{expected_revision:0,categories});
 assert(personal().available);assert.equal((await store.runEmailDelivery()).enqueued,0);
 const task=await make('Секретное название учебной задачи');const n=notice(task.id);assert(n?.pending);
 assert.equal((await store.runEmailDelivery({enqueueOnly:true})).enqueued,1);assert.equal(sent.length,1);
 assert.equal((await store.runEmailDelivery()).finished,1);assert.equal(sent.at(-1).notice_id,n.id);assert.equal(sent.at(-1).recipient,contact.address);
 assert.equal(notice(task.id).read_at,null);assert.equal(store.taskDetail(uid,1,task.id).state,'open');
 assert(!part(sent.at(-1).mime).includes(task.title));assert(part(sent.at(-1).mime).includes('Назначено мероприятие'));assert(part(sent.at(-1).mime).includes('· сегодня'));assert(part(sent.at(-1).mime,'html').includes('href="'+expectedLink(n.id)+'"'));assert.equal((await store.runEmailDelivery()).enqueued,0);
 const read=await make('Прочитано до отправки'),readNotice=notice(read.id);await store.runEmailDelivery({enqueueOnly:true});
 const calls=sent.length;await store.readNotification(uid,1,{id:readNotice.id});assert(notice(read.id).pending);
 await store.runEmailDelivery();assert.equal(sent.length,calls);
 const stale=await make('Отзыв права до письма');assert(notice(stale.id));await store.runEmailDelivery({enqueueOnly:true});
 await store.revoke(aid,grant.id);await store.runEmailDelivery();assert.equal(sent.length,calls);
 grant=await store.grant(aid,{account_id:uid,assignment_id:role.id,scope:{kind:'self'},valid_to:null});
 // The existing annual-review logic creates a single native reminder.
 const old=x.old,owner=store.libraryCard(manager,1,old).review_owner;
 await store.assignSopReviewOwner(manager,1,{revision_id:old,expected_revision:owner.rev,person_id:person,note:'Учебный ответственный E1'});
 const settings={approval:null,familiarization:null,training:null,sop_review:90,audit:null,task:null,credential:null,admission:null};
 await store.setNotificationPolicy(aid,1,{expected_revision:0,...settings});
 const until=new Date(Date.parse(day)+90*86400000).toISOString().slice(0,10);
 // A future CI date is permitted, but the fixture's annual deadline must
 // actually be inside this horizon to create the expected reminder.
 assert(store.libraryCard(manager,1,old).review_owner.due_on<=until);
 await store.runNotificationBackground();
 const sop=feed().find(n=>n.kind==='sop_review_due'&&n.route.id===old);assert(sop?.pending);
 assert.equal((await store.runEmailDelivery()).finished,1);assert.equal(sent.at(-1).notice_id,sop.id);assert.equal(sent.at(-1).category,'sop_review');
 assert.equal(feed().find(n=>n.id===sop.id).read_at,null);
 assert(part(sent.at(-1).mime).includes(sop.due_on.split('-').reverse().join('.')));assert(part(sent.at(-1).mime).includes('Открыть СОП для актуализации'));assert(part(sent.at(-1).mime,'html').includes('href="'+expectedLink(sop.id)+'"'));
 assert.equal(status().reminder_policy.sop_review,90);assert.equal(status().recommended_days.sop_review,30);
 const temp=await make('Учебная временная ошибка'),tempNotice=notice(temp.id);
 outcome={status:'retry',code:'smtp_temporary'};await store.runEmailDelivery();assert.equal(sent.at(-1).notice_id,tempNotice.id);assert.equal(status().counts.retry,1);
 const attempts=sent.length;await store.runEmailDelivery();assert.equal(sent.length,attempts);assert.equal(status().journal.find(j=>j.state==='retry').attempts,1);
 // A claim persisted before network IO becomes uncertain on restart.
 const crash=await make('Учебная остановка обработчика');assert(notice(crash.id));
 assert.equal((await store.runEmailDelivery({claimOnly:true})).claimed,1);
 assert.equal(status().counts.sending,1);assert.equal(sent.length,attempts);
 // Test the actual HTTP protection rather than merely hiding admin buttons.
 const server=createSecureQAServer({store,origin});
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/lc81/';
  async function login(name){const r=await fetch(url+'login',{method:'POST',headers:{Origin:origin,'X-LC81-Request':'1','Content-Type':'application/json'},body:JSON.stringify({login:name,password:x.password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
  const worker=await login('author'),ad=await login('admin');
  assert.equal((await fetch(url+'admin/email',{headers:{Cookie:worker}})).status,403);
  const own=await fetch(url+'notifications/email',{headers:{Cookie:worker}});assert.equal(own.status,200);assert.equal((await own.json()).address,contact.address);
  const view=await fetch(url+'admin/email',{headers:{Cookie:ad}});assert.equal(view.status,200);assert(!(await view.text()).includes(password));
  assert.equal((await fetch(url+'admin/email/policy',{method:'POST',headers:{Cookie:worker,Origin:origin,'X-LC81-Request':'1','Content-Type':'application/json'},body:JSON.stringify(policy(2,false))})).status,403);
 }finally{if(server.listening)await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.()})}
 await store.close();const backup=path.join(x.root,'lc829-email-copy');await copySecureCheckpoint(x.target,backup);
 const isolated=await openSecureQA({dataDir:backup,emailSender:transport});
 try{assert.equal(isolated.emailAdminStatus(aid,1).policy.enabled,false);assert.equal((await isolated.runEmailDelivery()).claimed,0);assert.equal(sent.length,attempts)}finally{await isolated.close()}
 const restored=await openSecureQA({dataDir:x.target,emailConfig:cfg(x.target),emailSender:transport});
 try{
  await restored.runEmailDelivery();assert.equal(restored.emailAdminStatus(aid,1).counts.uncertain,1);assert.equal(sent.length,attempts);
  await restored.setEmailPolicy(aid,1,policy(2,false));assert.equal(restored.emailAdminStatus(aid,1).counts.retry,0);
  const saved=restored.emailPreferences(uid,1);await restored.saveEmailPreferences(uid,1,{expected_revision:saved.rev,categories:Object.fromEntries(Object.keys(categories).map(k=>[k,false]))});
  assert.equal(restored.emailAdminStatus(aid,1).policy.enabled,false);assert.equal((await restored.runEmailDelivery()).enqueued,0);
  assert(restored.notificationFeed(uid,1,{limit:50}).items.some(n=>n.id===sop.id&&n.pending));
  // Detailed mode is an explicit admin policy, not a caller-supplied payload.
  await assert.rejects(restored.setEmailPolicy(uid,1,{...policy(3,true),include_title:true}),denied);
  await restored.setEmailPolicy(aid,1,{...policy(3,true),include_title:true});assert.equal(restored.emailAdminStatus(aid,1).policy.include_title,true);
  const freshPrefs=restored.emailPreferences(uid,1);await restored.saveEmailPreferences(uid,1,{expected_revision:freshPrefs.rev,categories});
  outcome={status:'accepted',code:'smtp_accepted'};assert.equal((await restored.runEmailDelivery()).enqueued,0);
  // createTask returns {id,rev}; the title belongs to the saved card.
  // Use an independent expected value and compare every authorized projection.
  const expectedTitle='Учебное подробное письмо <метка>';
  const detailed=await restored.createTask(manager,1,{source:null,title:expectedTitle,owner_id:person,due_on:day,kind:'corrective',priority:'normal'});
  const card=restored.taskDetail(uid,1,detailed.id);
  assert.equal(card.title,expectedTitle);
  const live=restored.notificationFeed(uid,1,{limit:50}).items.find(n=>n.kind==='task_assigned'&&n.route.id===detailed.id);assert(live);
  assert.equal(live.title,expectedTitle);
  assert.equal((await restored.runEmailDelivery()).finished,1);
  const delivered=sent.at(-1);assert.equal(delivered.notice_id,live.id);
  const plain=part(delivered.mime),html=part(delivered.mime,'html');
  assert(plain.includes('Объект: '+expectedTitle),'Detailed text must contain the saved task title');
  assert(html.includes('Учебное подробное письмо &lt;метка&gt;'),'Detailed HTML must contain the escaped saved title');
  assert(!html.includes('<метка>'),'Raw markup must not appear in HTML');
  assert(html.includes('href="'+expectedLink(live.id)+'"'));
  assert(plain.includes(expectedLink(live.id)));
  assert(!restored.notificationFeed(uid,1,{limit:50}).items.find(n=>n.id===live.id).read_at);
  assert.equal(restored.taskDetail(uid,1,detailed.id).state,'open');
  // Return to the private mode: do not disclose the next title in either
  // MIME alternative, while preserving the exact route and actionable text.
  await restored.setEmailPolicy(aid,1,{...policy(4,true),include_title:false});
  assert.equal(restored.emailAdminStatus(aid,1).policy.include_title,false);
  const privateTitle='Учебное скрытое название <конфиденциально>';
  const privateTask=await restored.createTask(manager,1,{source:null,title:privateTitle,owner_id:person,due_on:day,kind:'corrective',priority:'normal'});
  assert.equal(restored.taskDetail(uid,1,privateTask.id).title,privateTitle);
  const privateNotice=restored.notificationFeed(uid,1,{limit:50}).items.find(n=>n.kind==='task_assigned'&&n.route.id===privateTask.id);assert(privateNotice);
  assert.equal(privateNotice.title,privateTitle);
  assert.equal((await restored.runEmailDelivery()).finished,1);
  const privateMail=sent.at(-1);assert.equal(privateMail.notice_id,privateNotice.id);
  for(const type of ['plain','html']){
   const content=part(privateMail.mime,type);
   assert(!content.includes('Учебное скрытое название'));
   assert(content.includes(expectedLink(privateNotice.id)));
   assert(content.includes('Открыть мероприятие'));
  }
  assert.equal(restored.taskDetail(uid,1,privateTask.id).state,'open');
  assert.equal((await restored.runEmailDelivery()).enqueued,0);
  console.log('LC829_E121_PERSISTED_TITLE_AND_PRIVACY_SWITCH_OK');
 }finally{await restored.close()}
 console.log('LC829_EMAIL_OUTBOX_SOP_SECURITY_RESTORE_OK',JSON.stringify({accepted:5,uncertain:1,external:false}));
});

test('LC9 manual email retry preserves job identity and attempt limit; no terminal replay',async t=>{
 const sent=[];let outcome={status:'retry',code:'smtp_temporary'};
 const x=await setupApproval({emailConfig:cfg,emailSender:async(p,m,guards)=>{
  assert(guards.beforeEnvelope());assert(guards.beforeData());sent.push(m.id);return outcome;
 }});t.after(x.cleanup);
 const s=x.store,admin=x.admin.id,person=x.users.author.person_id,uid=x.users.author.id;
 const status=()=>s.emailAdminStatus(admin,1);
 await s.setEmailPolicy(admin,1,{expected_revision:0,enabled:false,profile_id:'qa',categories:status().policy.categories,max_attempts:3});
 await s.saveEmailContact(admin,1,{person_id:person,expected_revision:0,address:'lc9@example.invalid',confirmed:true,test_allowed:true});
 await s.queueEmailTest(admin,1,{person_id:person,confirmed:true});
 await s.runEmailDelivery();const j=status().journal.find(j=>j.state==='retry');
 assert(j);assert.equal(j.attempts,1);assert.equal(sent.length,1);
 const f={id:j.id,expected_attempts:j.attempts,expected_next_attempt_at:j.next_attempt_at,note:'Учебный повтор временной ошибки',confirmed:true};
 await assert.rejects(s.lc9EmailRetry(uid,1,f),denied);
 assert.equal((await s.lc9EmailRetry(admin,1,f)).id,j.id);
 await assert.rejects(s.lc9EmailRetry(admin,1,f),/изменил|запланирован/);
 assert.equal(status().journal.length,1);assert.equal(status().journal[0].attempts,1);
 outcome={status:'accepted',code:'smtp_accepted'};
 await s.runEmailDelivery();assert.deepEqual(sent,[j.id,j.id]);assert.equal(status().journal[0].state,'accepted');
 assert.equal(status().journal[0].attempts,2);assert.equal(status().journal.length,1);
 await assert.rejects(s.lc9EmailRetry(admin,1,f),/изменил|запланирован/);
 const enabled=await s.lc9EmailSwitch(admin,1,{expected_revision:1,enabled:true,note:'Учебное включение',confirmed:true});
 assert.equal(enabled.enabled,true);assert.equal(enabled.profile_id,'qa');
 assert.equal(enabled.max_attempts,3);
 await s.lc9EmailSwitch(admin,1,{expected_revision:2,enabled:false,note:'Учебное отключение',confirmed:true});
 assert.equal(status().policy.enabled,false);assert.equal(status().journal.length,1);
 assert(s.lc9ConsoleJournal(admin,1).some(r=>r.action==='integration.email.retry'));
 console.log('LC9_EMAIL_MANUAL_RETRY_SAME_JOB_AND_POLICY_OK');
});
