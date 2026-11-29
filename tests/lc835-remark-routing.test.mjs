import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomUUID,randomBytes,createECDH} from 'node:crypto';
import {chromium} from 'playwright';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {copySecureCheckpoint} from '../server/lc81/maintenance.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {composeEmail,loadEmailConfig} from '../server/lc81/email-transport.mjs';
import {vapidFromPrivate} from '../server/lc81/web-push-transport.mjs';
const origin='https://qa.invalid';
const emailProfile={id:'qa',host:'smtp.example.invalid',port:465,security:'tls',from:'lean@example.invalid',auth:'plain',username:'qa@example.invalid',password:'fake-password-qa-only',recipient_domains:['example.invalid']};
const emailConfig=dir=>loadEmailConfig({LC82_EMAIL_ENABLED:'1',LC82_EMAIL_ORIGIN:origin,LC82_EMAIL_DATA_DIR:dir,LC82_EMAIL_INSTANCE:'e'.repeat(64),LC82_EMAIL_PROFILES:JSON.stringify([emailProfile])},origin,dir);
const denied=e=>[403,404].includes(e?.status);
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
const leaderRights=['task.create','task.read','task.detail','person.read_basic','org.read','operation.read','workplace.read'];
async function enableHeads(x){
 const {store,users,admin}=x,assignment=store.adminData(admin.id).assignments.find(a=>a.id===x.people.leader.assignment);
 await store.setPolicy(admin.id,{role_id:assignment.role_id,revision:1,permissions:leaderRights});
 const grants={};
 for(const n of ['leader','outsideLeader'])grants[n]=await store.grant(admin.id,{account_id:users[n].id,assignment_id:x.people[n].assignment,scope:{kind:'unit_tree',unit_id:x.people[n].unit},valid_to:null});
 return grants;
}
function plain(mime){
 const start='Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n',i=mime.indexOf(start);assert(i>=0);
 return Buffer.from(mime.slice(i+start.length).split('\r\n--')[0].replace(/\r\n/g,''),'base64').toString('utf8');
}
async function report(x,who='author',description='Замечание QA',place=x.workplacePilot.multi){
 const d=await x.store.beginRemark(x.users[who].id,1,{id:randomUUID(),kind:'workplace',revision_id:null,step:null,workplace_id:place});
 return x.store.submitRemark(x.users[who].id,1,{id:d.id,expected_revision:d.rev,description,photo:null});
}
const findNotice=(s,u,id,kind='remark_assigned')=>s.notificationFeed(u,1,{limit:50}).items.find(n=>n.kind===kind&&n.route.id===id);
test('LC835 departmental ownership, address-only consent, read-all isolation, reassignment, stale delivery and restore',async()=>{
 const ec=createECDH('prime256v1');ec.generateKeys();
 const key=Buffer.concat([Buffer.alloc(32-ec.getPrivateKey().length),ec.getPrivateKey()]).toString('base64url');
 const pushConfig={...vapidFromPrivate(key,'mailto:qa@example.invalid'),binding:'f'.repeat(64),origin};
 const emails=[],pushes=[];
 const x=await setupApproval({workplaceQr:true,pushConfig,pushSender:async(c,d,id)=>{pushes.push({account_id:d.account_id,notice_id:id});return {status:201}},emailConfig,emailSender:async(p,m,guards)=>{
  assert(guards.beforeEnvelope()&&guards.beforeData());emails.push({notice_id:m.notice_id,recipient:m.recipient,info:m.info,body:plain(composeEmail(p,m))});return {status:'accepted',code:'smtp_accepted'};
 }});
 let restored;
 try{
  const {store:s,users:u,admin:a}=x,aid=a.id,unit=x.unit,author=u.author.id,leader=u.leader.id,manager=u.manager.id,outside=u.outsideLeader.id;
  const grants=await enableHeads(x);
  const routes=()=>s.remarkRoutingAdmin(aid,1,unit),assign=(account_id,expected_revision=routes().rev)=>s.setRemarkRouting(aid,1,{unit_id:unit,expected_revision,account_id,note:'Учебное назначение'});
  assert.equal(routes().state,'unassigned');assert(routes().choices.some(r=>r.account_id===leader));assert(routes().choices.some(r=>r.account_id===manager));assert(!routes().choices.some(r=>r.account_id===outside||r.account_id===author));
  assert.throws(()=>s.remarkRoutingAdmin(author,1,unit),denied);
  await assert.rejects(s.setRemarkRouting(leader,1,{unit_id:unit,expected_revision:0,account_id:leader,note:'Самоназначение'}),denied);
  await assert.rejects(assign(outside),denied);
  const old=await report(x,'author','Старое неадресованное замечание');
  assert.equal(old.routing.state,'unassigned');assert.equal(routes().unrouted,1);
  assert(!findNotice(s,leader,old.id));assert(!findNotice(s,manager,old.id));
  const allCategories=s.emailAdminStatus(aid,1).policy.categories;assert.equal(allCategories.remarks,false);
  const categories={...allCategories,remarks:true};
  await s.setEmailPolicy(aid,1,{expected_revision:0,enabled:true,profile_id:'qa',categories,max_attempts:3,include_title:true});
  await s.setPushPolicy(aid,1,{expected_revision:0,enabled:true});
  const devices={};
  for(const name of ['leader','manager','author']){
   const account=u[name],address=name+'@example.invalid';
   await s.saveEmailContact(aid,1,{person_id:account.person_id,expected_revision:0,address,confirmed:true,test_allowed:false});
   const pref=s.emailPreferences(account.id,1);assert.equal(pref.categories.remarks,false);
   await s.saveEmailPreferences(account.id,1,{expected_revision:pref.rev,categories});
   const prefs=s.notificationPreferences(account.id,1);assert.equal(prefs.push_types.remarks,false);
   await s.saveNotificationPreferences(account.id,1,{expected_revision:prefs.rev,reminders:prefs.reminders,push_types:{...prefs.push_types,remarks:true},delivery_window:null});
   const browser=createECDH('prime256v1');browser.generateKeys();
   devices[name]=await s.registerPushDevice(account.id,1,{label:'QA '+name,confirmed:true,subscription:{endpoint:'https://fcm.googleapis.com/fcm/send/qa-remark-'+name,expirationTime:null,keys:{p256dh:browser.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}}});
  }
  assert.equal((await s.runEmailDelivery()).enqueued,0);assert.equal((await s.runPushDelivery()).enqueued,0);
  // An explicit appointment adopts only the pending queue.
  await assign(leader);
  const n1=findNotice(s,leader,old.id);assert(n1?.pending);assert.equal(n1.category,'remarks');assert.equal(n1.route.type,'remark');
  assert.equal(routes().unrouted,0);assert.equal(s.remarkDetail(leader,1,old.id).routing.mine,true);
  assert(!findNotice(s,manager,old.id));assert(!findNotice(s,outside,old.id));
  await assert.rejects(assign(manager,0),/изменён/);
  const snapshot=s.notificationFeed(leader,1,{limit:50}).snapshot;assert(snapshot.startsWith('v4.'));
  const later=await report(x,'author','КОНФИДЕНЦИАЛЬНОЕ ОПИСАНИЕ QA');
  const n2=findNotice(s,leader,later.id);assert(n2&&n2.id!==n1.id);
  await assert.rejects(s.readNotification(author,1,{id:n2.id}),denied);
  await assert.rejects(s.readAllNotifications(outside,1,{snapshot}),denied);
  await s.readAllNotifications(leader,1,{snapshot});
  assert(findNotice(s,leader,old.id).read_at);assert.equal(findNotice(s,leader,later.id).read_at,null);
  assert.equal((await s.runEmailDelivery({enqueueOnly:true})).enqueued,1);assert.equal((await s.runPushDelivery({enqueueOnly:true})).enqueued,1);
  await s.runEmailDelivery();await s.runPushDelivery();
  assert.equal(emails.length,1);assert.equal(emails[0].notice_id,n2.id);assert.equal(emails[0].recipient,'leader@example.invalid');
  assert(emails[0].body.includes(origin+'/#lc82-notice='+n2.id));assert(emails[0].body.includes('Открыть замечание'));
  assert(!emails[0].body.includes('КОНФИДЕНЦИАЛЬНОЕ'));assert.equal(emails[0].info.title,'');assert.equal(emails[0].info.due_on,null);
  assert.equal(pushes.length,1);assert.equal(pushes[0].notice_id,n2.id);
  assert.equal(findNotice(s,leader,later.id).read_at,null);
  const stale=await report(x,'author','Ожидает переназначения');
  const staleNotice=findNotice(s,leader,stale.id);
  assert.equal((await s.runEmailDelivery({enqueueOnly:true})).enqueued,1);assert.equal((await s.runPushDelivery({enqueueOnly:true})).enqueued,1);
  // Reassignment invalidates the queued delivery even before send.
  await assign(manager);assert(!findNotice(s,leader,stale.id));assert(!findNotice(s,leader,later.id));
  await assert.rejects(s.readNotification(leader,1,{id:staleNotice.id}),denied);
  const newNotice=findNotice(s,manager,stale.id);assert(newNotice&&newNotice.id!==staleNotice.id);
  // Read two adopted notices; only the selected third can be delivered.
  for(const id of [old.id,later.id])await s.readNotification(manager,1,{id:findNotice(s,manager,id).id});
  await s.runEmailDelivery();await s.runPushDelivery();
  assert(!emails.some(m=>m.notice_id===staleNotice.id));assert(!pushes.some(m=>m.notice_id===staleNotice.id));
  assert(emails.some(m=>m.notice_id===newNotice.id&&m.recipient==='manager@example.invalid'));
  assert(pushes.some(m=>m.notice_id===newNotice.id));
  const mine=await report(x,'manager','Нельзя назначать самому себе');assert.equal(mine.routing.state,'unassigned');assert(!findNotice(s,manager,mine.id));
  const decide=(d,command,note=null)=>({id:d.id,expected_revision:d.rev,command,note,task:null});
  const taken=await s.changeRemark(manager,1,decide(stale,'take'));
  const reviewing=findNotice(s,author,stale.id,'remark_review');assert(reviewing&&!reviewing.pending);
  const accepted=await s.changeRemark(manager,1,decide(taken,'accept','Рассмотреть в следующей редакции'));
  assert.equal(accepted.state,'accepted');assert(!findNotice(s,manager,stale.id));
  const result=findNotice(s,author,stale.id,'remark_accepted');assert(result?.deliverable);
  assert.equal(findNotice(s,author,stale.id,'remark_review').deliverable,false);
  await s.runEmailDelivery();await s.runPushDelivery();
  assert(emails.some(m=>m.notice_id===result.id&&m.recipient==='author@example.invalid'));
  assert(!emails.some(m=>m.notice_id===reviewing.id));
  // A role revocation is immediately checked for existing notices and new reports.
  await assign(leader);const beforeRevoke=findNotice(s,leader,later.id);assert(beforeRevoke);
  await s.revoke(aid,grants.leader.id);assert.equal(routes().state,'invalid');
  assert(!findNotice(s,leader,later.id));assert.equal(s.remarkDetail(author,1,later.id).routing.state,'unassigned');
  const afterRevoke=await report(x);assert.equal(afterRevoke.routing.state,'unassigned');
  assert(!findNotice(s,leader,afterRevoke.id));assert.equal(routes().unrouted,routes().pending);
  assert.throws(()=>s.remarkDetail(leader,1,later.id),denied);
  await assign(manager);
  const oldDeviceCount=pushes.length;
  // Consent revoked/re-enabled: no replay of the current unread remark.
  const prefs=s.notificationPreferences(manager,1);
  const off=await s.saveNotificationPreferences(manager,1,{expected_revision:prefs.rev,reminders:prefs.reminders,push_types:{...prefs.push_types,remarks:false},delivery_window:null});
  await s.saveNotificationPreferences(manager,1,{expected_revision:off.rev,reminders:off.reminders,push_types:{...off.push_types,remarks:true},delivery_window:null});
  await s.runPushDelivery();assert.equal(pushes.length,oldDeviceCount);
  // Copy preserves the notices and exact authenticated destinations, but
  // no outbound transport config is passed into the restored instance.
  const backup=path.join(x.root,'lc835-copy');await s.close();await copySecureCheckpoint(x.target,backup);restored=await openSecureQA({dataDir:backup});
  assert.equal(restored.remarkRoutingAdmin(aid,1,unit).account_id,manager);
  assert.equal((await restored.readNotification(author,1,{id:result.id})).route.id,stale.id);
  assert.equal(restored.remarkDetail(author,1,stale.id).state,'accepted');
  assert(!findNotice(restored,leader,later.id));
  assert.equal((await restored.runEmailDelivery()).enqueued,0);assert.equal((await restored.runPushDelivery()).enqueued,0);
  console.log('LC835_ROUTING_V4_EMAIL_PUSH_REVOCATION_RESTORE_OK',JSON.stringify({email:emails.length,push:pushes.length,external:false}));
 }finally{await restored?.close();await x.cleanup()}
});
test('LC835 admin appointment and mobile notification deep link after login',async()=>{
 const x=await setupApproval({workplaceQr:true});let browser,server,proxy;
 try{
  const {store:s,users:u,admin:a}=x;await enableHeads(x);
  const key=path.join(x.root,'route-key.pem'),cert=path.join(x.root,'route-cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const site='https://127.0.0.1:'+proxy.address().port;
  server=createSecureQAServer({store:s,origin:site});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});const errors=[];
  async function profile(name,fragment='',mobile=false){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),p=await ctx.newPage();
   p.on('pageerror',e=>errors.push(String(e)));p.on('dialog',d=>d.dismiss());
   const noticeResponses=[];p.on('response',r=>{if(new URL(r.url()).pathname==='/api/lc81/notifications/resolve')noticeResponses.push(r.status())});
   await p.goto(site+'/'+fragment);
   await p.locator('#login input[name=login]').waitFor();
   if(fragment){await p.reload();assert.equal(new URL(p.url()).hash,fragment)}
   await p.locator('#login input[name=login]').fill(name);await p.locator('#login input[name=password]').fill(x.password);
   await p.getByRole('button',{name:'Войти',exact:true}).click();await p.locator('#workspace').waitFor();
   const content=p.locator('#content'),ready=async()=>{await p.bringToFront();await p.locator('html:not(.lc81-access-check)').waitFor();await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await p.locator('#save-indicator[data-kind="saved"]').waitFor()};
   return {ctx,p,content,ready,noticeResponses};
  }
  const guest=await browser.newContext({ignoreHTTPSErrors:true});assert.equal((await guest.request.get(site+'/api/lc81/admin/remark-routing')).status(),401);await guest.close();
  const admin=await profile('admin');await admin.ready();
  await admin.p.locator('#nav [data-action="admin.remark-routing"]').click();await admin.ready();
  await admin.content.getByRole('heading',{name:'Ответственные за замечания',exact:true}).waitFor();
  const r=s.remarkRoutingAdmin(a.id,1,x.unit);
  const row=admin.content.getByRole('row').filter({has:admin.p.getByRole('cell',{name:r.code+' · '+r.name,exact:true})});
  await row.getByRole('button',{name:'Назначить',exact:true}).click();
  await admin.content.locator('select[name=account_id]').selectOption(u.leader.id);await admin.content.locator('input[name=reason]').fill('Назначение из интерфейса QA');
  await admin.content.getByRole('button',{name:'Сохранить ответственного',exact:true}).click();await admin.ready();
  assert.equal(s.remarkRoutingAdmin(a.id,1,x.unit).account_id,u.leader.id);
  const d=await report(x,'author','Исходное замечание из мобильного перехода QA');
  const n=findNotice(s,u.leader.id,d.id);assert(n);
  const worker=await profile('leader','#lc82-notice='+n.id,true);
  await worker.content.getByText('Исходное замечание из мобильного перехода QA',{exact:true}).waitFor();await worker.ready();
  assert.equal(new URL(worker.p.url()).hash,'');assert(findNotice(s,u.leader.id,d.id).read_at);
  assert.equal(s.remarkDetail(u.leader.id,1,d.id).state,'new','Opening is not review');
  assert.equal((await worker.ctx.request.get(site+'/api/lc81/admin/remark-routing')).status(),403);
  const ownerReadAt=findNotice(s,u.leader.id,d.id).read_at;
  const wrong=await profile('outsideLeader','#lc82-notice='+n.id,true);
  await wrong.p.locator('#status.error').filter({hasText:'Уведомление больше недоступно. Проверьте Мой план и колокольчик.'}).waitFor();await wrong.ready();
  assert.equal(wrong.noticeResponses.length,1);assert([403,404].includes(wrong.noticeResponses[0]));
  assert.equal(new URL(wrong.p.url()).hash,'');
  assert.equal(await wrong.content.getByText('Исходное замечание из мобильного перехода QA',{exact:true}).count(),0);
  assert.equal((await wrong.ctx.request.get(site+'/api/lc81/remarks/detail?id='+d.id)).status(),404);
  assert(!findNotice(s,u.outsideLeader.id,d.id));assert.equal(findNotice(s,u.leader.id,d.id).read_at,ownerReadAt);
  assert.equal(s.remarkDetail(u.leader.id,1,d.id).state,'new');
  await wrong.ctx.close();await worker.p.bringToFront();await worker.ready();
  await worker.content.getByRole('button',{name:'Взять на рассмотрение',exact:true}).click();
  await worker.content.getByText('На рассмотрении',{exact:true}).waitFor();await worker.ready();
  const status=findNotice(s,u.author.id,d.id,'remark_review');assert(status);
  const author=await profile('author','#lc82-notice='+status.id,true);
  await author.content.getByText('Исходное замечание из мобильного перехода QA',{exact:true}).waitFor();await author.ready();
  assert.equal(await author.content.getByRole('button',{name:'Взять на рассмотрение',exact:true}).count(),0);
  assert.equal(s.remarkDetail(u.author.id,1,d.id).state,'review');
  await admin.ctx.close();await worker.ctx.close();await author.ctx.close();assert.deepEqual(errors,[]);
  console.log('LC835_ADMIN_MOBILE_DIRECT_LINK_AND_SCOPE_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
