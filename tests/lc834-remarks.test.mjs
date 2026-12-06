import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {copySecureCheckpoint} from '../server/lc81/maintenance.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {sanitizeRemarkPhoto} from '../server/lc81/remark-photo.mjs';
const pngSignature=Buffer.from('89504e470d0a1a0a','hex');
function chunk(type,data){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');data.copy(b,8);
 let c=0xffffffff;
 for(const x of b.subarray(4,b.length-4)){c^=x;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1}
 b.writeUInt32BE((c^0xffffffff)>>>0,b.length-4);return b;
}
function makePhoto(width=4,height=4,{filter=0,extra=true}={}){
 const head=Buffer.alloc(13);head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;
 const raw=Buffer.alloc(height*(width*3+1),127);
 for(let i=0;i<raw.length;i+=width*3+1)raw[i]=filter;
 return Buffer.concat([pngSignature,chunk('IHDR',head),...(extra?[chunk('tEXt',Buffer.from('Private metadata\0not for storage'))]:[]),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const denied=e=>[403,404].includes(e?.status);
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
test('LC834 validated photo strips metadata and rejects malformed/oversize/active payload',()=>{
 const original=makePhoto(),safe=sanitizeRemarkPhoto(original.toString('base64'));
 assert.equal(safe.bytes.subarray(0,8).toString('hex'),pngSignature.toString('hex'));
 assert(!safe.bytes.includes(Buffer.from('Private metadata')));assert(!safe.bytes.includes(Buffer.from('tEXt')));
 assert.deepEqual(sanitizeRemarkPhoto(safe.bytes.toString('base64')),safe);
 assert.equal(sanitizeRemarkPhoto(null),null);
 for(const b of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),Buffer.concat([original,Buffer.from('extra')]),makePhoto(641,1),makePhoto(1,1,{filter:5}),Buffer.from(original.subarray(0,-2))]){
  assert.throws(()=>sanitizeRemarkPhoto(b.toString('base64')),/Фото не подтверждено/);
 }
 const damaged=Buffer.from(original);damaged[20]^=1;assert.throws(()=>sanitizeRemarkPhoto(damaged.toString('base64')),/Фото не подтверждено/);
 assert.throws(()=>sanitizeRemarkPhoto(Buffer.alloc(256*1024+1).toString('base64')),/Фото не подтверждено/);
 console.log('LC834_PHOTO_BOUNDED_CANONICAL_OK');
});
test('LC834 exact old step, workplace-only feedback, unit review, native task, restore',async()=>{
 const x=await setupApproval({workplaceQr:true});let restored;
 const {store,users,admin,day,workplacePilot:p}=x,uid=users.author.id,other=users.observer.id,manager=users.manager.id,leader=users.leader.id,outside=users.outsideLeader.id,aid=admin.id;
 try{
  // Unit heads use the existing scoped task-create/read rights. No
  // enterprise library permission implies review rights.
  const assignment=store.adminData(aid).assignments.find(a=>a.id===x.people.leader.assignment);
  const permissions=['task.create','task.read','task.detail','person.read_basic','org.read','operation.read','workplace.read'];
  await store.setPolicy(aid,{role_id:assignment.role_id,revision:1,permissions});
  for(const name of ['leader','outsideLeader'])await store.grant(aid,{account_id:users[name].id,assignment_id:x.people[name].assignment,scope:{kind:'unit_tree',unit_id:x.people[name].unit},valid_to:null});
  const directory=store.adminData(aid),ownerRole=directory.roles.find(r=>r.code==='QA-OBSERVER');
  assert(ownerRole,'Independent ordinary employee, not a retired mentor');
  const owner=directory.assignments.find(a=>a.person_id===users.observer.person_id&&a.role_id===ownerRole.id);
  assert(owner);
  await store.setPolicy(aid,{role_id:owner.role_id,revision:0,permissions:['task.read','task.detail','task.implement_own','task.start','plan.read']});
  await store.grant(aid,{account_id:other,assignment_id:owner.id,scope:{kind:'self'},valid_to:null});
  const original={id:randomUUID(),kind:'step',revision_id:x.old,step:1,workplace_id:p.multi};
  const before=store.familiarizationList(uid,1,{kind:'mine',revision_id:x.old}).items;
  await assert.rejects(store.beginRemark(aid,1,original),denied);
  await assert.rejects(store.beginRemark(uid,1,{...original,id:randomUUID(),step:999}),denied);
  await assert.rejects(store.beginRemark(uid,1,{...original,id:randomUUID(),workplace_id:p.single}),denied);
  const draft=await store.beginRemark(uid,1,original);
  assert.equal(draft.state,'draft');assert.equal(draft.revision_id,x.old);assert.equal(draft.step,1);
  assert.equal((await store.beginRemark(uid,1,original)).id,draft.id);
  assert.throws(()=>store.remarkDetail(other,1,draft.id),denied);assert.throws(()=>store.remarkDetail(leader,1,draft.id),denied);
  assert.equal(store.remarkList(manager,1).items.length,0);
  const invalid={id:draft.id,expected_revision:draft.rev,description:'Описание',photo:'abcd'};
  await assert.rejects(store.submitRemark(uid,1,invalid),/Фото не подтверждено/);
  assert.equal(store.remarkDetail(uid,1,draft.id).state,'draft');
  const next=(await x.passport(await x.draft('Редакция после начала замечания'))).revision_id;
  await x.submit(next);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,next,stage);
  await x.impact(next);await x.change('director',next,'publish','publish');
  assert.equal(store.sopQrTarget(uid,1,x.document).revision_id,next);
  await assert.rejects(store.beginRemark(uid,1,{...original,id:randomUUID()}),denied);
  const photo=makePhoto().toString('base64'),body={id:draft.id,expected_revision:1,description:'Учебное замечание к старому шагу',photo};
  const sent=await store.submitRemark(uid,1,body);assert.equal(sent.state,'new');assert.equal(sent.revision_id,x.old);assert.equal(sent.version_no,1);assert.equal(sent.step,1);assert(sent.has_photo);
  assert.deepEqual(store.remarkPhoto(uid,1,draft.id),sanitizeRemarkPhoto(photo).bytes);
  assert.equal((await store.submitRemark(uid,1,body)).rev,2);
  await assert.rejects(store.submitRemark(uid,1,{...body,description:'Подмена'}),/уже отправлено/);
  assert.deepEqual(store.familiarizationList(uid,1,{kind:'mine',revision_id:x.old}).items,before);
  assert.throws(()=>store.remarkDetail(outside,1,draft.id),denied);assert.throws(()=>store.remarkPhoto(other,1,draft.id),denied);
  assert.equal(store.remarkList(outside,1).items.length,0);
  assert.equal(store.remarkDetail(leader,1,draft.id).can_review,true);
  const command=(d,command,note=null,task=null)=>({id:d.id,expected_revision:d.rev,command,note,task});
  await assert.rejects(store.changeRemark(uid,1,command(sent,'take')),denied);
  const taken=await store.changeRemark(leader,1,command(sent,'take'));assert.equal(taken.state,'review');
  await assert.rejects(store.changeRemark(manager,1,command(sent,'take')),/изменилось/);
  const accepted=await store.changeRemark(leader,1,command(taken,'accept','Рассмотреть изменение при актуализации'));assert.equal(accepted.state,'accepted');
  const task={title:'Проверить предложение по шагу',owner_id:users.observer.person_id,due_on:day,priority:'normal'};
  await assert.rejects(store.changeRemark(leader,1,command(accepted,'task','Чужой участок',{...task,owner_id:users.outsideLeader.person_id})),denied);
  const count=store.listResources(manager,'task.read').length;
  const results=await Promise.allSettled([store.changeRemark(leader,1,command(accepted,'task','Проверить на месте',task)),store.changeRemark(manager,1,command(accepted,'task','Дублирующее решение',task))]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===409).length,1);
  assert.equal(store.listResources(manager,'task.read').length,count+1);
  const linked=store.remarkDetail(leader,1,draft.id);assert.equal(linked.state,'task');assert(linked.task.id);
  const taskCard=store.taskDetail(other,1,linked.task.id);assert.equal(taskCard.remark_id,draft.id);assert.equal(taskCard.source,'Замечание сотрудника');
  assert.equal(store.remarkDetail(other,1,draft.id).description,body.description);
  assert.deepEqual(store.remarkPhoto(other,1,draft.id),sanitizeRemarkPhoto(photo).bytes);
  const notices=store.notificationFeed(other,1,{limit:50}).items;
  assert.equal(notices.filter(n=>n.kind==='task_assigned'&&n.route.id===linked.task.id).length,1);
  assert.equal(store.sopQrTarget(uid,1,x.document).revision_id,next);
  const wp=await store.beginRemark(uid,1,{id:randomUUID(),kind:'workplace',revision_id:null,step:null,workplace_id:p.multi});
  const wSent=await store.submitRemark(uid,1,{id:wp.id,expected_revision:wp.rev,description:'Учебная проблема рабочего места',photo:null});
  assert.equal(wSent.revision_id,null);assert.equal(wSent.step,null);assert.equal(wSent.kind,'workplace');
  const rejected=await store.changeRemark(leader,1,command(wSent,'reject','Не подтверждено при проверке'));assert.equal(rejected.state,'rejected');
  assert.equal(store.remarkDetail(uid,1,wp.id).state,'rejected');
  const discard=await store.beginRemark(uid,1,{id:randomUUID(),kind:'workplace',revision_id:null,step:null,workplace_id:p.single});
  await store.changeRemark(uid,1,command(discard,'discard'));assert.throws(()=>store.remarkDetail(uid,1,discard.id),denied);
  const backup=path.join(x.root,'lc834-copy');
  await store.close();await copySecureCheckpoint(x.target,backup);restored=await openSecureQA({dataDir:backup});
  assert.equal(restored.remarkDetail(leader,1,draft.id).task.id,linked.task.id);
  assert.deepEqual(restored.remarkPhoto(uid,1,draft.id),sanitizeRemarkPhoto(photo).bytes);
  assert.equal(restored.taskDetail(other,1,linked.task.id).remark_id,draft.id);
  assert.throws(()=>restored.remarkDetail(outside,1,draft.id),denied);
  console.log('LC834_EXACT_REVISION_UNIT_TASK_CAS_RECEIPT_RESTORE_OK');
 }finally{await restored?.close();await x.cleanup()}
});
test('LC834 mobile feedback from QR and actual protected PNG endpoint',async()=>{
 const x=await setupApproval({workplaceQr:true});let browser,server,proxy;
 try{
  const {store,users,workplacePilot:p}=x;
  const key=path.join(x.root,'remarks-key.pem'),cert=path.join(x.root,'remarks-cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+proxy.address().port;
  server=createSecureQAServer({store,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});const errors=[];
  async function profile(name,fragment=''){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage();
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   const login=page.locator('#login'),userField=login.locator('[name=login]'),passwordField=login.locator('[name=password]'),submit=login.getByRole('button',{name:'Войти',exact:true});
   const isSession=r=>new URL(r.url()).pathname==='/api/lc81/session'&&r.method()==='GET';
   if(name==='author'){
    // Deterministically hold the genuine first session probe. Previously the
    // visible form could submit while run() was busy and silently lose login.
    // Do not mock session results, inject cookies, or retry an authentication.
    let release;const gate=new Promise(resolve=>{release=resolve});
    await page.route('**/api/lc81/session',async route=>{await gate;await route.continue()},{times:1});
    try{
     await Promise.all([page.waitForRequest(isSession),page.goto(origin+'/'+fragment)]);
     assert.equal(await login.getAttribute('aria-busy'),'true');
     assert(await userField.isDisabled());assert(await passwordField.isDisabled());assert(await submit.isDisabled());
     assert.equal(await page.locator('#workspace').isVisible(),false);
    }finally{release()}
    console.log('LC834_LOGIN_INITIAL_SESSION_PENDING_CONTROLS_LOCKED_OK');
   }else await page.goto(origin+'/'+fragment);
   await login.locator('input[name=login]:enabled').waitFor();
   assert.equal(await login.getAttribute('aria-busy'),'false');
   await userField.fill(name);await passwordField.fill(x.password);
   const [logged]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/login'&&r.request().method()==='POST'),submit.click()]);
   assert.equal(logged.status(),200,'The real login POST must succeed exactly once');
   await page.locator('#workspace').waitFor();
   const content=page.locator('#content'),ready=async()=>{await page.bringToFront();await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'})};
   return {ctx,page,content,ready};
  }
  const author=await profile('author','#lc-workplace='+p.single);
  await author.content.getByRole('button',{name:'Замечание к шагу 1',exact:true}).waitFor();await author.ready();
  await author.content.getByRole('button',{name:'Замечание к шагу 1',exact:true}).click();
  await author.content.getByRole('heading',{name:'Замечание к шагу СОП',exact:true}).waitFor();
  await author.content.locator('textarea[name=description]').fill('Мобильное замечание QA');
  await author.content.locator('input[name=photo_file]').setInputFiles({name:'training.png',mimeType:'image/png',buffer:makePhoto(12,12)});
  await author.content.getByRole('button',{name:'Отправить замечание',exact:true}).click();
  await author.content.getByText('Мобильное замечание QA',{exact:true}).waitFor();
  await author.ready();const report=store.remarkList(users.author.id,1).items.find(r=>r.state==='new');
  assert(report);assert.equal(report.revision_id,p.docs[2].revision_id);assert.equal(report.step,1);assert(report.has_photo);
  const url=origin+'/api/lc81/remarks/photo?id='+report.id;
  const guest=await browser.newContext({ignoreHTTPSErrors:true});assert.equal((await guest.request.get(url)).status(),401);await guest.close();
  const foreign=await profile('observer');assert.equal((await foreign.ctx.request.get(url)).status(),404);await foreign.ctx.close();
  const manager=await profile('manager','#lc-workplace='+p.multi);
  await manager.ready();const result=await manager.ctx.request.get(url);assert.equal(result.status(),200);assert.equal(result.headers()['content-type'],'image/png');assert.equal(result.headers()['cache-control'],'no-store');
  assert.deepEqual(await result.body(),store.remarkPhoto(users.manager.id,1,report.id));
  await manager.ctx.close();
  await author.page.bringToFront();await author.ready();
  await author.content.getByRole('button',{name:'Показать фото замечания',exact:true}).click();
  const img=author.content.locator('img.lc834-photo');await img.waitFor({state:'visible'});
  await author.page.waitForFunction(()=>{const i=document.querySelector('img.lc834-photo');return i?.complete&&i.naturalWidth>0});
  await author.page.goto(origin+'/#lc-workplace='+p.multi);
  await author.content.getByRole('button',{name:'Сообщить о проблеме рабочего места',exact:true}).waitFor();await author.ready();
  await author.content.getByRole('button',{name:'Сообщить о проблеме рабочего места',exact:true}).click();
  await author.content.getByRole('heading',{name:'Замечание к рабочему месту',exact:true}).waitFor();
  await author.content.locator('textarea[name=description]').fill('Проблема на рабочем месте QA');
  await author.content.getByRole('button',{name:'Отправить замечание',exact:true}).click();
  await author.content.getByText('Проблема на рабочем месте QA',{exact:true}).waitFor();await author.ready();
  assert(store.remarkList(users.author.id,1).items.some(r=>r.kind==='workplace'&&r.state==='new'&&r.revision_id===null));
  await author.content.getByRole('button',{name:'Все замечания',exact:true}).click();
  await author.content.getByRole('heading',{name:'Замечания сотрудников',exact:true}).waitFor();
  assert.equal(await author.content.getByRole('button',{name:'Открыть замечание',exact:true}).count(),2);
  await author.ctx.close();assert.deepEqual(errors,[]);
  console.log('LC834_MOBILE_QR_STEP_WORKPLACE_PHOTO_HTTP_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
