import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {sanitizeRemarkPhoto} from '../server/lc81/remark-photo.mjs';
import {chromium} from 'playwright';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const close=s=>s?.listening?new Promise(ok=>{s.close(ok);s.closeAllConnections?.()}):Promise.resolve();
const denied=e=>[403,404].includes(e?.status);
test('E4-03 and E4-12: one familiarization action, durable event history and read-only resolution',async t=>{
 const x=await setupApproval();t.after(x.cleanup);const {store:s,users:u}=x;
 const id=(await x.passport(await x.draft('QA one familiarization action'))).revision_id;
 await x.submit(id);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,id,stage);
 await x.impact(id);await x.change('director',id,'publish','publish');
 const mine=()=>s.familiarizationList(u.author.id,1,{kind:'mine',revision_id:id}).items[0];
 const feed=filter=>s.notificationFeed(u.author.id,1,{filter,limit:50}).items.filter(n=>n.route.type==='familiarization'&&n.route.id===id);
 assert.equal(feed('actions').length,1);const original=feed('actions')[0].id;
 for(let i=0;i<3;i++){const due_on=new Date(Date.parse(x.day)+(i+1)*86400000).toISOString().slice(0,10),r=mine();
  await s.setSopFamiliarizationDeadline(u.manager.id,1,{id:r.id,expected_revision:r.rev,due_on,note:'QA перенос '+i});
  assert.equal(feed('actions').length,1);assert.equal(feed('actions')[0].due_on,due_on);assert.equal(feed('all').length,i+2);assert.equal(feed('unread').length,i+2);
  assert(feed('all').some(n=>n.kind==='familiarization_deadline'&&n.event_due_on===due_on));assert.equal(new Set(feed('all').filter(n=>n.kind==='familiarization_deadline').map(n=>n.event_due_on)).size,i+1);
 }
 const n=feed('all').find(n=>n.id===original);assert.equal(n.read_at,null);assert.equal(s.resolveNotification(u.author.id,1,original).route.id,id);
 assert.equal(feed('unread').length,4);assert.throws(()=>s.resolveNotification(u.observer.id,1,original),denied);
 await s.readNotification(u.author.id,1,{id:original});assert.equal(feed('unread').length,3);assert.equal(feed('actions').length,1);
 const r=mine();await s.confirmSopFamiliarization(u.author.id,1,{id:r.id,expected_revision:r.rev,source_sha256:r.source_sha256,confirmed:true});
 assert.equal(feed('actions').length,0);assert.equal(feed('all').length,4);
 console.log('LC840_FAMILIARIZATION_SINGLE_ACTION_HISTORY_OK');
});
test('E4-02: new SOP revision offers the old draft without rebinding or creating another',async t=>{
 const x=await setupApproval({workplaceQr:true});t.after(x.cleanup);
 const {store:s,users:u,workplacePilot:w}=x;
 const original={id:randomUUID(),kind:'step',revision_id:x.old,step:1,workplace_id:w.multi};
 const old=await s.beginRemark(u.author.id,1,original,true);
 const next=(await x.passport(await x.draft('QA revision changed during offline draft'))).revision_id;
 await x.submit(next);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,next,stage);
 await x.impact(next);await x.change('director',next,'publish','publish');
 const newContext={...original,id:randomUUID(),revision_id:next};
 const choice=await s.beginRemark(u.author.id,1,newContext,true);
 assert.equal(choice.resume_choice[0].id,old.id);assert.equal(choice.resume_choice[0].version_no,1);
 assert.equal(s.remarkList(u.author.id,1).items.filter(r=>r.state==='draft').length,1);
 const resumed=s.remarkDetail(u.author.id,1,old.id);assert.equal(resumed.revision_id,x.old);assert.equal(resumed.step,1);
 const submitted=await s.submitRemark(u.author.id,1,{id:old.id,expected_revision:old.rev,description:'QA old exact step',photo:null});
 assert.equal(submitted.revision_id,x.old);assert.equal(submitted.state,'new');
 const fresh=await s.beginRemark(u.author.id,1,newContext,false);assert.equal(fresh.revision_id,next);assert.notEqual(fresh.id,old.id);
 console.log('LC840_REVISION_CHANGED_DRAFT_EXPLICIT_CHOICE_OK');
});
test('E4-07: stable task request receipt, same title is not a deduplication key',async t=>{
 const x=await setupApproval();t.after(x.cleanup);const {store:s,users:u}=x;
 const f={request_id:randomUUID(),source:null,title:'QA one exact operation',owner_id:u.author.person_id,due_on:x.day,kind:'corrective',priority:'normal'};
 const a=await s.createTask(u.manager.id,1,f),b=await s.createTask(u.manager.id,1,f);
 assert.equal(a.id,b.id);assert.equal(b.duplicate,true);
 await assert.rejects(s.createTask(u.manager.id,1,{...f,title:'different payload'}),e=>e.status===409);
 const c=await s.createTask(u.manager.id,1,{...f,request_id:randomUUID()});assert.notEqual(c.id,a.id);
 assert.equal(s.listResources(u.manager.id,'task.read').filter(q=>q.title===f.title).length,2);
 console.log('LC840_TASK_RECEIPT_EXACT_REPLAY_OK');
});
test('E4-02/04/05/06/07/08/09/10/11/12: protected browser recovery, mobile layout and notification flow', {timeout:180000},async()=>{
 const x=await setupApproval({workplaceWork:true,workplaceQr:true});let server,proxy,browser;
 try{
  const {store:s,users:u,workplacePilot:w}=x,qr='/#lc-workplace='+w.multi;
  const key=path.join(x.root,'key.pem'),cert=path.join(x.root,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(ok=>proxy.listen(0,'127.0.0.1',ok));const origin='https://127.0.0.1:'+proxy.address().port;
  const role=s.adminData(x.admin.id).assignments.find(v=>v.person_id===u.author.person_id);
  await s.setPolicy(x.admin.id,{role_id:role.role_id,revision:0,permissions:['task.read','task.detail','plan.read','calendar.read']});
  await s.grant(x.admin.id,{account_id:u.author.id,assignment_id:role.id,scope:{kind:'self'},valid_to:null});
  server=createSecureQAServer({store:s,origin});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));browser=await chromium.launch({headless:true});
  async function profile(login,fragment='/',width=390,ctx=null){
   ctx??=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}});const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('dialog',d=>d.accept());
   await p.goto(origin+fragment);
   if(login){await p.locator('#login input[name=login]').fill(login);await p.locator('#login input[name=password]').fill(x.password);await p.getByRole('button',{name:'Войти',exact:true}).click()}
   await p.locator('#workspace').waitFor();
   const c=p.locator('#content'),b=(name,root=c)=>root.getByRole('button',{name,exact:true}),h=name=>c.getByRole('heading',{name,exact:true});
   const ready=async()=>{await p.bringToFront();await p.locator('html:not(.lc81-access-check) #nav[aria-busy=false]').waitFor({state:'attached'})};
   const go=async action=>{await ready();const menu=p.locator('#menu'),link=p.locator('#nav [data-action="'+action+'"]'),group=link.locator('xpath=ancestor::details');
    if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await menu.click();if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();await link.click();await ready()};
   await ready();return {p,ctx,c,b,h,ready,go};
  }
  const begin=async a=>{await a.b('Сообщить о проблеме рабочего места').click();await a.h('Замечание к рабочему месту').waitFor()};
  const text=a=>a.c.locator('textarea[name=description]'),own=()=>s.remarkList(u.author.id,1).items.filter(r=>r.state==='draft');
  let a=await profile('author',qr);await begin(a);

  const id=own()[0].id,description='QA: текст после закрытия вкладки';
  // Real valid RGB PNG; expected bytes normalized with the same production
  // function before disabling the network. Test never sends a photo early.
  const makePhoto=async color=>a.p.evaluate(async color=>{
   const {photoPayload}=await import('/remarks-ui.js'),canvas=document.createElement('canvas');canvas.width=48;canvas.height=32;
   const c=canvas.getContext('2d',{alpha:false});c.fillStyle=color;c.fillRect(0,0,48,32);c.fillStyle='#ffcc33';c.fillRect(8,8,12,12);
   const blob=await new Promise(ok=>canvas.toBlob(ok,'image/png')),bytes=Array.from(new Uint8Array(await blob.arrayBuffer())),normalized=await photoPayload(new File([blob],'qa.png',{type:'image/png'}));
   return {bytes,normalized};
  },color);
  const originalPhoto=await makePhoto('#2266aa'),replacement=await makePhoto('#bb2244');
  const file=img=>({name:'qa.png',mimeType:'image/png',buffer:Buffer.from(img.bytes)});
  const preview=a=>a.c.locator('canvas[aria-label="Превью фотографии черновика"]');
  const pixel=async a=>preview(a).evaluate(c=>Array.from(c.getContext('2d').getImageData(1,1,1,1).data));
  const rows=async a=>a.p.evaluate(()=>new Promise((resolve,reject)=>{
   const q=indexedDB.open('lc81-private-attachments-v1',1);q.onerror=()=>reject(q.error);q.onsuccess=()=>{const db=q.result,r=db.transaction('attachments','readonly').objectStore('attachments').getAll();r.onsuccess=()=>{resolve(r.result.map(v=>({id:v.id,fields:Object.keys(v).sort(),bytes:v.cipher.byteLength,signature:Array.from(new Uint8Array(v.cipher).slice(0,8))})));db.close()};r.onerror=()=>reject(r.error)};
  }));
  await a.ctx.setOffline(true);await a.p.locator('html.lc81-access-check.lc840-local-offline').waitFor({state:'attached'});
  assert(!await a.b('Отправить замечание').isVisible());assert(!await a.p.locator('#nav').isVisible());
  await text(a).fill(description);await a.c.locator('input[name=photo_file]').setInputFiles(file(originalPhoto));
  await a.c.getByText('Фото защищённо сохранено',{exact:false}).waitFor();
  await a.c.getByText('Текст защищённо сохранён',{exact:false}).waitFor();const ciphertext=await a.p.evaluate(()=>JSON.stringify(Object.entries(localStorage)));
  assert(!ciphertext.includes(description));assert(!ciphertext.includes(originalPhoto.normalized));assert(ciphertext.includes('lc81-private-recovery-v1:'));
  const encrypted=await rows(a);assert.equal(encrypted.length,1);assert.deepEqual(encrypted[0].fields,['cipher','expires','id','iv']);assert.notDeepEqual(encrypted[0].signature,[137,80,78,71,13,10,26,10]);assert(encrypted[0].id.endsWith(':'+id));assert.equal(s.remarkDetail(u.author.id,1,id).has_photo,false);
  await a.p.close();await a.ctx.setOffline(false);
  a=await profile(null,qr,390,a.ctx);await begin(a);assert.equal(await text(a).inputValue(),description);assert.deepEqual(own().map(r=>r.id),[id]);
  await a.c.getByText('Фото восстановлено',{exact:false}).waitFor();assert(await preview(a).isVisible());assert.deepEqual(await pixel(a),[34,102,170,255]);assert.equal(await a.c.locator('input[name=photo_file]').evaluate(e=>e.files.length),0);
  // Force an earlier normalization to finish AFTER the replacement.
  // Its completion must not publish the older payload or its text pointer.
  await a.p.evaluate(()=>{
   const real=window.createImageBitmap.bind(window);let gate,entered=false,finished=false;
   window.lc840Race={get entered(){return entered},get finished(){return finished},release:()=>gate?.()};
   window.createImageBitmap=async (...args)=>{
    if(!entered&&args[0] instanceof File){
     entered=true;await new Promise(ok=>gate=ok);const b=await real(...args);finished=true;return b;
    }
    return real(...args);
   };
  });
  // waitForFunction internally evaluates a string in the page; on some
  // Chromium runs strict CSP (script-src 'self') rejects that evaluation.
  // Keep the actual browser and CSP intact: poll the real race flags from
  // Node using ordinary page.evaluate, with a bounded assertion deadline.
  const waitRace=async flag=>{
   const end=Date.now()+15000;
   while(Date.now()<end){
    if(await a.p.evaluate(key=>window.lc840Race?.[key]===true,flag))return;
    await delay(25);
   }
   assert.fail('Timed out waiting for photo race flag: '+flag);
  }
  await a.c.locator('input[name=photo_file]').setInputFiles(file(originalPhoto));await waitRace('entered');
  await a.c.locator('input[name=photo_file]').setInputFiles(file(replacement));await a.c.getByText('Фото защищённо сохранено',{exact:false}).waitFor();
  assert.deepEqual(await pixel(a),[187,34,68,255]);
  await a.p.evaluate(()=>window.lc840Race.release());await waitRace('finished');
  assert.deepEqual(await pixel(a),[187,34,68,255]);
  // Replace, close/reopen, delete, close/reopen. The older attachment must
  // not reappear and the draft ID must stay fixed.
  await a.p.close();a=await profile(null,qr,390,a.ctx);await begin(a);
  await a.c.getByText('Фото восстановлено',{exact:false}).waitFor();assert.deepEqual(await pixel(a),[187,34,68,255]);assert.deepEqual(own().map(r=>r.id),[id]);
  await a.b('Удалить').click();await a.c.getByText('Фото удалено из черновика.',{exact:true}).waitFor();assert.equal((await rows(a)).length,0);
  await a.p.close();a=await profile(null,qr,390,a.ctx);await begin(a);assert.equal(await text(a).inputValue(),description);assert(!await preview(a).isVisible());assert.deepEqual(own().map(r=>r.id),[id]);
  // Reject the attachment store, while retaining the text and visible photo
  // in memory. An explicit warning, not a false save confirmation.
  await a.p.evaluate(()=>{window.lc840Open=indexedDB.open;indexedDB.open=()=>{throw new DOMException('QA storage denied','SecurityError')}});
  await a.c.locator('input[name=photo_file]').setInputFiles(file(originalPhoto));await a.c.getByText('Фото осталось только в открытой вкладке',{exact:false}).waitFor();assert(await preview(a).isVisible());
  await a.p.close();a=await profile(null,qr,390,a.ctx);await begin(a);await a.c.getByText('Фото не восстановлено',{exact:false}).waitFor();assert.equal(await text(a).inputValue(),description);assert(!await preview(a).isVisible());
  await a.c.locator('input[name=photo_file]').setInputFiles(file(originalPhoto));await a.c.getByText('Фото защищённо сохранено',{exact:false}).waitFor();
  await a.p.close();a=await profile(null,qr,390,a.ctx);await begin(a);await a.c.getByText('Фото восстановлено',{exact:false}).waitFor();
  console.log('LC840_OFFLINE_PHOTO_SAME_DRAFT_REPLACE_DELETE_STORAGE_DENIAL_OK');
  await a.b('Все замечания').click();await a.h('Замечания сотрудников').waitFor();assert.match(await a.p.locator('#page-heading h1').textContent(),/Замечан/);
  for(const width of [320,390,768]){await a.p.setViewportSize({width,height:844});const button=a.b('Продолжить черновик').first();await button.waitFor();const box=await button.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=width+1,'remark action visible at '+width)}
  await a.b('Продолжить черновик').first().click();await a.h('Замечание к рабочему месту').waitFor();
  const b=await profile('author');await b.go('remarks.read');await b.b('Продолжить черновик').first().click();await b.h('Замечание к рабочему месту').waitFor();await text(b).fill('QA conflicting text');
  await a.ready();await text(a).fill(description);const submitted=a.p.waitForRequest(r=>r.url().endsWith('/api/lc81/remarks/submit')&&r.method()==='POST');await a.b('Отправить замечание').click();const payload=(await submitted).postDataJSON();assert.equal(payload.id,id);assert.equal(payload.photo,originalPhoto.normalized);await a.c.getByText(description,{exact:true}).waitFor();
  const expected=sanitizeRemarkPhoto(originalPhoto.normalized),actual=s.remarkPhoto(u.author.id,1,id);assert.equal(createHash('sha256').update(actual).digest('hex'),expected.sha256);assert.deepEqual(actual,expected.bytes);assert.equal(s.remarkList(u.author.id,1).items.filter(r=>r.id===id&&r.state==='new').length,1);assert.equal((await rows(a)).length,0);console.log('LC840_EXPLICIT_RESTORED_PHOTO_HASH_OK',expected.sha256);
  await b.ready();await b.b('Отправить замечание').click();await b.c.getByRole('alert').filter({hasText:'Черновик уже изменён'}).waitFor();assert.equal(await text(b).inputValue(),'QA conflicting text');assert(await b.b('Отправить замечание').isDisabled());assert(await b.b('Отменить черновик').isDisabled());assert(await b.b('Скопировать мой текст').isVisible());assert(await b.b('Начать новое с моим текстом').isVisible());
  await b.b('Открыть отправленное замечание').click();await b.c.getByText(description,{exact:true}).waitFor();
  assert.equal(s.remarkDetail(u.author.id,1,id).description,description);
  // A revision is immutable even in the device cache. Start a step draft
  // on the old published document, publish the next version, then explicitly
  // choose a new draft and verify no photo/text crosses the revision boundary.
  const openStep=async a=>{
   const row=a.c.locator('.lc832-sop-row').filter({hasText:'QA-LC4 · Редакция'});
   await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
   await a.b('Замечание к шагу 1').click();
  };
  await a.p.evaluate(h=>location.hash=h,qr.split('#')[1]);await a.h('СОП рабочего места').waitFor();
  await openStep(a);await a.h('Замечание к шагу СОП').waitFor();
  const oldStep=own().find(r=>r.revision_id===x.old);assert(oldStep);
  await text(a).fill('QA exact historical photo');await a.c.locator('input[name=photo_file]').setInputFiles(file(replacement));await a.c.getByText('Фото защищённо сохранено',{exact:false}).waitFor();
  await a.p.close();
  const next=(await x.passport(await x.draft('QA revision changed with local photo'))).revision_id;
  await x.submit(next);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,next,stage);
  await x.impact(next);await x.change('director',next,'publish','publish');
  a=await profile(null,qr,390,a.ctx);await openStep(a);await a.h('Есть черновики к прежней редакции').waitFor();
  await a.b('Продолжить прежний черновик').click();await a.h('Замечание к шагу СОП').waitFor();
  assert.equal(await text(a).inputValue(),'QA exact historical photo');await a.c.getByText('Фото восстановлено',{exact:false}).waitFor();assert.deepEqual(await pixel(a),[187,34,68,255]);
  await a.p.close();a=await profile(null,qr,390,a.ctx);await openStep(a);await a.h('Есть черновики к прежней редакции').waitFor();
  await a.b('Новый черновик для текущей редакции').click();await a.h('Замечание к шагу СОП').waitFor();assert.equal(await text(a).inputValue(),'');assert(!await preview(a).isVisible());
  assert(own().some(r=>r.revision_id===next&&r.id!==oldStep.id));assert(own().some(r=>r.id===oldStep.id&&r.revision_id===x.old));
  await a.b('Отменить черновик').click();await a.h('Замечания сотрудников').waitFor();
  // Explicit cancellation of the old photo draft deletes its cached bytes.
  await a.b('Продолжить черновик').first().click();await a.c.getByText('Фото восстановлено',{exact:false}).waitFor();
  await a.b('Отменить черновик').click();await a.h('Замечания сотрудников').waitFor();assert.equal((await rows(a)).length,0);
  console.log('LC840_REVISION_PHOTO_ISOLATION_AND_CANCEL_OK');
  // A new login in the same browser cannot recover an earlier session's
  // draft photo or text, even when it opens the very same QR.
  await a.p.evaluate(h=>location.hash=h,qr.split('#')[1]);await a.h('СОП рабочего места').waitFor();await begin(a);
  const privateId=own()[0].id;await text(a).fill('QA private session text');await a.c.locator('input[name=photo_file]').setInputFiles(file(replacement));await a.c.getByText('Фото защищённо сохранено',{exact:false}).waitFor();
  await a.p.getByRole('button',{name:'Выйти',exact:true}).click();await a.p.locator('#login').waitFor();
  await a.p.close();a=await profile('observer',qr,390,a.ctx);await begin(a);
  assert.equal(await text(a).inputValue(),'');assert(!await preview(a).isVisible());
  assert.equal((await a.ctx.request.get(origin+'/api/lc81/remarks/detail?id='+privateId)).status(),404);
  assert.equal((await rows(a)).length,0);
  await a.b('Отменить черновик').click();await a.h('Замечания сотрудников').waitFor();
  await a.ctx.close();await b.ctx.close();console.log('LC840_REMARK_RESUME_CONFLICT_HEADER_MOBILE_OK');
  const admin=await profile('admin');await admin.go('admin.users');
  for(const width of [320,390,768]){await admin.p.setViewportSize({width,height:844});await admin.ready();const sizes=await admin.p.evaluate(()=>({vw:document.documentElement.clientWidth,sw:document.documentElement.scrollWidth,right:Math.max(...[...document.querySelectorAll('#content form input,#content form select')].filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect().right))}));assert(sizes.sw<=sizes.vw+1&&sizes.right<=sizes.vw+1,JSON.stringify({width,...sizes}))}
  await admin.ctx.close();console.log('LC840_ADMIN_RESPONSIVE_OK');
  const m=await profile('manager','/',1440);await m.go('remarks.read');await m.b('Мои замечания').click();assert.equal(await m.b('Мои замечания').getAttribute('aria-pressed'),'true');await m.b('Обновить').click();await m.ready();assert.equal(await m.b('Мои замечания').getAttribute('aria-pressed'),'true');assert.equal(await m.c.locator('tbody tr').count(),0);
  await m.go('task.read');await m.b('Создать мероприятие').first().click();await m.h('Новое мероприятие').waitFor();const title='QA after lost response';
  await m.c.locator('input[name=title]').fill(title);await m.c.locator('select[name=owner_id]').selectOption({index:1});await m.c.locator('select[name=kind]').selectOption('corrective');
  let committed;await m.p.route('**/api/lc81/tasks/create',async route=>{committed=(await route.fetch()).status();await route.abort('failed')},{times:1});
  await m.b('Создать мероприятие',m.c.locator('form')).click();await m.b('Проверить, сохранилось ли').waitFor();await m.ready();assert.equal(committed,200);
  const count=()=>s.listResources(u.manager.id,'task.read').filter(q=>q.title===title).length;assert.equal(count(),1);
  await m.p.reload();await m.p.locator('#workspace').waitFor();await m.go('task.read');await m.b('Создать мероприятие').first().click();await m.b('Проверить, сохранилось ли').click();await m.ready();await m.c.getByText(title,{exact:true}).first().waitFor();assert.equal(count(),1);
  // Before commit and explicit 429: same request ID, no record until a successful retry.
  for(const mode of ['before','429']){
   await m.go('task.read');await m.b('Создать мероприятие').first().click();await m.h('Новое мероприятие').waitFor();
   const title2='QA '+mode+' exact retry';await m.c.locator('input[name=title]').fill(title2);await m.c.locator('select[name=owner_id]').selectOption({index:1});await m.c.locator('select[name=kind]').selectOption('corrective');
   let firstId=null,retryId=null;
   await m.p.route('**/api/lc81/tasks/create',async route=>{firstId=route.request().postDataJSON().request_id;if(mode==='429')await route.fulfill({status:429,contentType:'application/json',headers:{'Retry-After':'1'},body:JSON.stringify({error:'QA очередь заполнена'})});else await route.abort('failed')},{times:1});
   await m.b('Создать мероприятие',m.c.locator('form')).click();await m.b('Проверить, сохранилось ли').waitFor();await m.ready();assert(firstId);
   assert.equal(s.listResources(u.manager.id,'task.read').filter(q=>q.title===title2).length,0);
   await m.p.route('**/api/lc81/tasks/create',async route=>{retryId=route.request().postDataJSON().request_id;await route.continue()},{times:1});
   await m.b('Проверить, сохранилось ли').click();await m.ready();assert.equal(retryId,firstId);assert.equal(s.listResources(u.manager.id,'task.read').filter(q=>q.title===title2).length,1);
  }
  let release,hit;const started=new Promise(r=>hit=r),gate=new Promise(r=>release=r);
  await m.p.route('**/api/lc81/session',async route=>{hit();await gate;await route.continue()},{times:1});
  const nav=m.p.locator('#nav [data-action="task.read"]');await nav.click();await started;await m.p.evaluate(([one,last])=>{location.hash=one;location.hash=last},['lc-workplace='+randomUUID(),qr.split('#')[1]]);release();
  await m.h('СОП рабочего места').waitFor();await m.ready();await m.ctx.close();console.log('LC840_TASK_LOST_RESPONSE_FILTER_QR_QUEUE_OK');
  const t=await s.createTask(u.manager.id,1,{source:null,title:'QA notice detail',owner_id:u.author.person_id,due_on:x.day,kind:'corrective',priority:'normal'});
  const feed=()=>s.notificationFeed(u.author.id,1,{filter:'unread',limit:50}).items,notice=feed().find(n=>n.route.id===t.id);assert(notice);
  const n=await profile('author','/',390);await n.p.locator('#lc82-bell').click();const d=n.p.getByRole('dialog',{name:'Личные уведомления'});
  await n.b('Настройки уведомлений',d).click();const field=d.locator('input[name=window_enabled]'),original=await field.isChecked();await field.setChecked(!original);
  assert.notEqual(await n.p.locator('#save-indicator').getAttribute('data-kind'),'saved');
  await n.b('Все',d).click();await n.b('Остаться',d).click();assert.equal(await field.isChecked(),!original);
  await n.p.keyboard.press('Escape');await n.b('Не сохранять',d).click();await d.waitFor({state:'detached'});
  await n.p.locator('#lc82-bell').click();await n.b('Настройки уведомлений',d).click();assert.equal(await field.isChecked(),original);
  await field.setChecked(true);
  await d.locator('input[name=window_start]').fill('');await d.locator('input[name=window_end]').fill('');
  await n.b('Все',d).click();await n.b('Сохранить',d).click();assert(await field.isVisible());assert(await field.evaluate(e=>e.closest('form').lcIsDirty()));
  await d.locator('input[name=window_start]').fill('08:00');await d.locator('input[name=window_end]').fill('16:00');await d.locator('input[name=day_1]').check();
  await n.b('Сохранить',d).click();await field.waitFor({state:'detached'});
  await n.b('Настройки уведомлений',d).click();assert(await field.isChecked());assert.equal(await d.locator('input[name=window_start]').inputValue(),'08:00');
  await n.b('Непрочитанные',d).click();const item=d.locator('[data-notice-id="'+notice.id+'"]');await item.waitFor();
  await n.p.route('**/api/lc81/tasks/detail?*',route=>route.abort('failed'),{times:1});
  await n.b('Открыть мероприятие',item).click();await item.getByText('Не удалось открыть карточку',{exact:false}).waitFor();assert(feed().some(v=>v.id===notice.id));
  await n.b('Открыть мероприятие',item).click();await d.waitFor({state:'detached'});await n.c.getByText('QA notice detail',{exact:true}).first().waitFor();await n.ready();assert(!feed().some(v=>v.id===notice.id));
  const other=await s.createTask(u.manager.id,1,{source:null,title:'QA cancel notice',owner_id:u.author.person_id,due_on:x.day,kind:'corrective',priority:'normal'});
  const notice2=feed().find(v=>v.route.id===other.id);assert(notice2);
  await n.p.evaluate(h=>location.hash=h,qr.split('#')[1]);await n.h('СОП рабочего места').waitFor();await begin(n);await text(n).fill('QA stay in unsaved form');
  n.p.removeAllListeners('dialog');let cancelled=0;n.p.on('dialog',async dialog=>{cancelled++;await dialog.dismiss()});
  await n.p.locator('#lc82-bell').click();const dlg=n.p.getByRole('dialog',{name:'Личные уведомления'});await n.b('Непрочитанные',dlg).click();const card=dlg.locator('[data-notice-id="'+notice2.id+'"]');await card.waitFor();
  await n.b('Открыть мероприятие',card).click();await n.ready();assert.equal(cancelled,1);assert.equal(await text(n).inputValue(),'QA stay in unsaved form');assert(feed().some(v=>v.id===notice2.id));
  await n.b('Отметить прочитанным',card).click();await card.waitFor({state:'detached'});assert(!feed().some(v=>v.id===notice2.id));
  await n.ctx.close();console.log('LC840_NOTICE_SETTINGS_AND_READ_AFTER_OPEN_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
