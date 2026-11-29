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
 }
 const n=feed('all').find(n=>n.id===original);assert.equal(n.read_at,null);assert.equal(s.resolveNotification(u.author.id,1,original).route.id,id);
 assert.equal(feed('unread').length,4);assert.throws(()=>s.resolveNotification(u.observer.id,1,original),denied);
 await s.readNotification(u.author.id,1,{id:original});assert.equal(feed('unread').length,3);assert.equal(feed('actions').length,1);
 const r=mine();await s.confirmSopFamiliarization(u.author.id,1,{id:r.id,expected_revision:r.rev,source_sha256:r.source_sha256,confirmed:true});
 assert.equal(feed('actions').length,0);assert.equal(feed('all').length,4);
 console.log('LC840_FAMILIARIZATION_SINGLE_ACTION_HISTORY_OK');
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
  const id=own()[0].id,description='QA: текст после закрытия вкладки';await text(a).fill(description);
  await a.c.locator('input[name=photo_file]').setInputFiles({name:'qa.png',mimeType:'image/png',buffer:Buffer.from('89504e470d0a1a0a','hex')});
  await a.c.getByText('Текст защищённо сохранён',{exact:false}).waitFor();const ciphertext=await a.p.evaluate(()=>JSON.stringify(Object.entries(localStorage)));
  assert(!ciphertext.includes(description));assert(ciphertext.includes('lc81-private-recovery-v1:'));
  await a.ctx.setOffline(true);await a.p.locator('html.lc81-access-check').waitFor({state:'attached'});await a.p.close();await a.ctx.setOffline(false);
  a=await profile(null,qr,390,a.ctx);await begin(a);assert.equal(await text(a).inputValue(),description);assert.deepEqual(own().map(r=>r.id),[id]);
  await a.c.getByText('Фото из закрытой вкладки не сохранено',{exact:false}).waitFor();
  await a.b('Все замечания').click();await a.h('Замечания сотрудников').waitFor();assert.match(await a.p.locator('#page-heading h1').textContent(),/Замечан/);
  for(const width of [320,390,768]){await a.p.setViewportSize({width,height:844});const button=a.b('Продолжить черновик').first();await button.waitFor();const box=await button.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=width+1,'remark action visible at '+width)}
  await a.b('Продолжить черновик').first().click();await a.h('Замечание к рабочему месту').waitFor();
  const b=await profile('author');await b.go('remarks.read');await b.b('Продолжить черновик').first().click();await b.h('Замечание к рабочему месту').waitFor();await text(b).fill('QA conflicting text');
  await a.ready();await text(a).fill(description);await a.b('Отправить замечание').click();await a.c.getByText(description,{exact:true}).waitFor();
  await b.ready();await b.b('Отправить замечание').click();await b.c.getByRole('alert').filter({hasText:'Черновик уже изменён'}).waitFor();assert.equal(await text(b).inputValue(),'QA conflicting text');assert(await b.b('Отправить замечание').isDisabled());assert(await b.b('Отменить черновик').isDisabled());assert(await b.b('Скопировать мой текст').isVisible());assert(await b.b('Начать новое с моим текстом').isVisible());
  await b.b('Открыть отправленное замечание').click();await b.c.getByText(description,{exact:true}).waitFor();
  assert.equal(s.remarkDetail(u.author.id,1,id).description,description);await a.ctx.close();await b.ctx.close();console.log('LC840_REMARK_RESUME_CONFLICT_HEADER_MOBILE_OK');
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
  let release,hit;const started=new Promise(r=>hit=r),gate=new Promise(r=>release=r);
  await m.p.route('**/api/lc81/session',async route=>{hit();await gate;await route.continue()},{times:1});
  const nav=m.p.locator('#nav [data-action="task.read"]');await nav.click();await started;await m.p.evaluate(h=>location.hash=h,qr.split('#')[1]);release();
  await m.h('СОП рабочего места').waitFor();await m.ready();await m.ctx.close();console.log('LC840_TASK_LOST_RESPONSE_FILTER_QR_QUEUE_OK');
  const t=await s.createTask(u.manager.id,1,{source:null,title:'QA notice detail',owner_id:u.author.person_id,due_on:x.day,kind:'corrective',priority:'normal'});
  const feed=()=>s.notificationFeed(u.author.id,1,{filter:'unread',limit:50}).items,notice=feed().find(n=>n.route.id===t.id);assert(notice);
  const n=await profile('author','/',390);await n.p.locator('#lc82-bell').click();const d=n.p.getByRole('dialog',{name:'Личные уведомления'});
  await n.b('Настройки уведомлений',d).click();const field=d.locator('input[name=window_enabled]'),original=await field.isChecked();await field.setChecked(!original);
  assert.notEqual(await n.p.locator('#save-indicator').getAttribute('data-kind'),'saved');
  await n.b('Все',d).click();await n.b('Остаться',d).click();assert.equal(await field.isChecked(),!original);
  await n.p.keyboard.press('Escape');await n.b('Не сохранять',d).click();await d.waitFor({state:'detached'});
  await n.p.locator('#lc82-bell').click();await n.b('Настройки уведомлений',d).click();assert.equal(await field.isChecked(),original);
  await n.b('Непрочитанные',d).click();const item=d.locator('[data-notice-id="'+notice.id+'"]');await item.waitFor();
  await n.p.route('**/api/lc81/tasks/detail?*',route=>route.abort('failed'),{times:1});
  await n.b('Открыть мероприятие',item).click();await item.getByText('Не удалось открыть карточку',{exact:false}).waitFor();assert(feed().some(v=>v.id===notice.id));
  await n.b('Открыть мероприятие',item).click();await d.waitFor({state:'detached'});await n.c.getByText('QA notice detail',{exact:true}).first().waitFor();await n.ready();assert(!feed().some(v=>v.id===notice.id));
  await n.ctx.close();console.log('LC840_NOTICE_SETTINGS_AND_READ_AFTER_OPEN_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
