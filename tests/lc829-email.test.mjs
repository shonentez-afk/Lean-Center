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
const origin='https://qa.invalid',password='qa-only-fake-smtp-password';
const profile={id:'qa',host:'smtp.example.invalid',port:465,security:'tls',from:'lean@example.invalid',auth:'plain',username:'qa@example.invalid',password,recipient_domains:['example.invalid']};
const env=dir=>({LC82_EMAIL_ENABLED:'1',LC82_EMAIL_ORIGIN:origin,LC82_EMAIL_DATA_DIR:dir,LC82_EMAIL_INSTANCE:'d'.repeat(64),LC82_EMAIL_PROFILES:JSON.stringify([profile])});
const cfg=dir=>loadEmailConfig(env(dir),origin,dir);
const denied=/администратор|недоступ|полномоч|доступ/i;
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
 const mime=composeEmail(p,message),body=Buffer.from(mime.split('\r\n\r\n')[1].replace(/\r\n/g,''),'base64').toString('utf8');
 assert(mime.includes('Message-ID: <'+id+'@example.invalid>'));assert(body.includes(origin+'/#lc82-notice='+n));assert(body.includes('Актуализация СОП'));
 assert(!mime.includes(password));assert(!body.includes(password));assert.throws(()=>composeEmail(p,{...message,recipient:'x@outside.invalid'}),/INVALID/);
 console.log('LC829_EMAIL_SAFE_CONFIG_MIME_OK');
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
 assert(!sent.at(-1).mime.includes(task.title));assert.equal((await store.runEmailDelivery()).enqueued,0);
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
 }finally{await restored.close()}
 console.log('LC829_EMAIL_OUTBOX_SOP_SECURITY_RESTORE_OK',JSON.stringify({accepted:3,uncertain:1,external:false}));
});
