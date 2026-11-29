import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {chromium} from 'playwright';
import {setupApproval,context,request} from './lc83-approval-fixture.mjs';
import {SQL,makeSop} from './lc4-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {sopQrLink,sopQrSvg,currentSopRevision} from '../server/lc81/sop-qr.mjs';
const unavailable=e=>e?.status===404&&/Действующий СОП недоступен/.test(e.message);
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
test('LC831 stable URL, safe SVG and fail-closed current revision lookup',()=>{
 const document=randomUUID(),revision=randomUUID(),another=randomUUID(),operation=randomUUID();
 const url='https://lean.example.invalid/#lc-sop='+document;
 assert.equal(sopQrLink('https://lean.example.invalid',document),url);
 assert.throws(()=>sopQrLink('http://lean.example.invalid',document),/HTTPS/);
 assert.throws(()=>sopQrLink('https://lean.example.invalid/untrusted',document),/HTTPS/);
 assert.throws(()=>sopQrLink('https://lean.example.invalid','bad id'),unavailable);
 const svg=sopQrSvg('https://lean.example.invalid',document,'СОП <script>alert(1)</script>');
 assert(svg.includes('width="60mm"'));assert(svg.includes('shape-rendering="crispEdges"'));assert(svg.includes('&lt;script&gt;'));
 assert(!svg.includes('<script>'));assert(!svg.includes('href='));assert(!svg.includes(revision));
 assert.equal(sopQrSvg('https://lean.example.invalid',document,'СОП <script>alert(1)</script>'),svg);
 assert.notEqual(sopQrSvg('https://lean.example.invalid',another,'СОП <script>alert(1)</script>'),svg);
 const db=new SQL.Database();
 try{
  db.run("CREATE TABLE document(id TEXT,kind TEXT,archived INTEGER,operation_id TEXT); CREATE TABLE operation(id TEXT,archived INTEGER); CREATE TABLE document_revision(id TEXT,document_id TEXT,state TEXT);");
  db.run("INSERT INTO operation VALUES(?,0);",[operation]);db.run("INSERT INTO document VALUES(?,'sop',0,?);",[document,operation]);
  db.run("INSERT INTO document_revision VALUES(?,?,'effective');",[revision,document]);
  const access={read:(a,id)=>a==='sop.read_effective'&&id===revision?{data:{document_id:document,revision_id:id,state:'effective'}}:null};
  assert.equal(currentSopRevision(db,access,document).revision_id,revision);
  assert.throws(()=>currentSopRevision(db,{read:()=>null},document),unavailable);
  assert.throws(()=>currentSopRevision(db,access,revision),unavailable);
  db.run("INSERT INTO document_revision VALUES(?,?,'effective');",[another,document]);assert.throws(()=>currentSopRevision(db,access,document),unavailable);
  db.run("DELETE FROM document_revision WHERE id=?",[another]);db.run("UPDATE operation SET archived=1");assert.throws(()=>currentSopRevision(db,access,document),unavailable);
  db.run("UPDATE operation SET archived=0; UPDATE document SET archived=1;");assert.throws(()=>currentSopRevision(db,access,document),unavailable);
  db.run("UPDATE document SET archived=0,kind='frv'");assert.throws(()=>currentSopRevision(db,access,document),unavailable);
  db.run("UPDATE document SET kind='sop'; UPDATE document_revision SET state='withdrawn';");assert.throws(()=>currentSopRevision(db,access,document),unavailable);
 }finally{db.close()}
 console.log('LC831_QR_LOOKUP_FAIL_CLOSED_AND_SVG_OK');
});
test('LC831 one independently decoded printable QR across SOP publication, login and withdrawal',async()=>{
 const x=await setupApproval();let browser,server,proxy;
 const {store,users,document,old}=x,uid=users.observer.id;
 try{
  const key=path.join(x.root,'qr-key.pem'),cert=path.join(x.root,'qr-cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+proxy.address().port;
  server=createSecureQAServer({store,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});const errors=[];
  const qrApi='/api/lc81/library/qr?document_id=',svgApi='/api/lc81/library/qr-svg?document_id=',currentApi='/api/lc81/library/current-card?document_id=',statusApi='/api/lc81/library/current-status?document_id=';
  const target=store.sopQrTarget(uid,1,document);
  assert.equal(target.revision_id,old);assert.equal(target.document_id,document);
  const initialStatus=store.sopCurrentStatus(uid,1,document);assert.equal(initialStatus.revision_id,old);assert.equal(initialStatus.can_steps,true);
  assert.deepEqual(Object.keys(initialStatus).sort(),['can_steps','checked_at','document_id','revision_id','version_no'].sort());
  assert.throws(()=>store.sopCurrentStatus(uid,1,old),unavailable);
  const oldCard=store.libraryCard(uid,1,document,{currentDocument:true});
  assert.equal(oldCard.revision.revision_id,old);
  assert.throws(()=>store.sopQrTarget(uid,1,old),unavailable);
  assert.throws(()=>store.sopQrTarget(uid,1,randomUUID()),unavailable);
  // A new document that has only a draft must never produce a working QR.
  const source=await makeSop('D42 QR черновик без действующей редакции'),ctx=context('create',x.operation);
  const d=await store.saveLibrary(users.author.id,1,{...request(ctx,0,'QR черновик',source.text),code:'QA-QR-DRAFT'});
  assert.throws(()=>store.sopQrTarget(users.author.id,1,d.id),unavailable);
  assert.throws(()=>store.libraryCard(users.author.id,1,d.id,{currentDocument:true}),unavailable);
  async function profile(name,fragment='',mobile=false){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),p=await ctx.newPage();
   p.on('pageerror',e=>errors.push(String(e)));p.on('dialog',d=>d.dismiss());
   await p.goto(origin+'/'+fragment);
   await p.locator('#login input[name=login]').waitFor();
   if(fragment){assert.equal(new URL(p.url()).hash,fragment);await p.reload();assert.equal(new URL(p.url()).hash,fragment)}
   await p.locator('#login input[name=login]').fill(name);await p.locator('#login input[name=password]').fill(x.password);
   await p.getByRole('button',{name:'Войти',exact:true}).click();await p.locator('#workspace').waitFor();
   const content=p.locator('#content');
   const ready=async()=>{
    await p.bringToFront();await p.locator('html:not(.lc81-access-check)').waitFor();
    await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});
    await p.locator('#save-indicator[data-kind="saved"]').waitFor();
   };
   const go=async action=>{
    await ready();const nav=p.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
    await nav.waitFor({state:'attached'});
    if(await p.locator('#menu').isVisible()&&await p.locator('#menu').getAttribute('aria-expanded')!=='true')await p.locator('#menu').click();
    if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();
    await nav.click();await p.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({state:'attached'});await ready();
   };
   return {ctx,p,content,ready,go};
  }
  const guest=await browser.newContext({ignoreHTTPSErrors:true});
  for(const endpoint of [qrApi,svgApi,currentApi,statusApi]){
   const r=await guest.request.get(origin+endpoint+document);assert.equal(r.status(),401);assert.equal(r.headers()['cache-control'],'no-store');
   assert(!(await r.text()).includes(target.code));
  }
  await guest.close();
  const worker=await profile('observer');await worker.go('sop.read_effective');
  // Playwright evaluates the inner has locator relative to each row.
  // A locator rooted at #content searches for a nested #content INSIDE
  // the row, so the former selector could not match even a correct UI.
  await worker.content.getByRole('heading',{name:'Каталог действующих СОП предприятия',exact:true}).waitFor();
  const row=worker.content.getByRole('row').filter({has:worker.p.getByRole('cell',{name:target.code,exact:true})});
  await row.waitFor({state:'visible'});
  assert.equal(await row.count(),1,'The fixture must have exactly one effective row for the known SOP code');
  const qrButton=row.getByRole('button',{name:'QR-код',exact:true});
  await qrButton.waitFor({state:'visible'});assert.equal(await qrButton.count(),1);
  console.log('LC831_QR_CATALOG_EXACT_ROW_OK',target.code);
  await qrButton.click();
  const img=worker.content.locator('img.lc831-qr-preview'),field=worker.content.locator('input[name=sop_qr_link]');
  await img.waitFor({state:'visible'});await field.waitFor();
  const deadline=Date.now()+15000;
  while(!(await img.evaluate(e=>e.complete&&e.naturalWidth>0))){assert(Date.now()<deadline,'QR image failed to load');await new Promise(r=>setTimeout(r,80))}
  const link=await field.inputValue();assert.equal(link,sopQrLink(origin,document));
  assert.equal(new URL(link).hash,'#lc-sop='+document);
  const png=path.join(x.root,'qr-label.png');await img.screenshot({path:png});
  // Decode the pixels of the actual rendered label with an independent library.
  const decoded=execFileSync('zbarimg',['--quiet','--raw',png],{encoding:'utf8'}).trim();assert.equal(decoded,link);
  const dl=worker.p.waitForEvent('download');await worker.content.getByRole('link',{name:'Скачать этикетку SVG',exact:true}).click();const download=await dl;
  assert.equal(download.suggestedFilename(),'SOP-QR-'+document+'.svg');
  const saved=path.join(x.root,'qr-label.svg');await download.saveAs(saved);const beforeSvg=await fs.readFile(saved,'utf8');
  assert.equal(beforeSvg,sopQrSvg(origin,document,target.code));assert(!beforeSvg.includes(old));
  const response=await worker.ctx.request.get(origin+qrApi+document,{headers:{'X-Forwarded-Host':'evil.invalid'}});
  assert.equal(response.status(),200);assert.equal((await response.json()).url,link);assert.equal(response.headers()['cache-control'],'no-store');
  for(const id of [old,d.id,randomUUID()])assert.equal((await worker.ctx.request.get(origin+qrApi+id)).status(),404);
  const plainSvg=await worker.ctx.request.get(origin+svgApi+document+'&format=code');assert.equal(plainSvg.status(),200);assert.equal(await plainSvg.text(),sopQrSvg(origin,document));
  console.log('LC831_QR_CATALOG_DOWNLOAD_INDEPENDENT_DECODE_OK');
  // Scan on a mobile viewport from a different unit. The enterprise library
  // floor grants the same effective SOP, not its draft or protected history.
  const mobile=await profile('outsideLeader',new URL(decoded).hash,true);
  const heading=v=>mobile.content.getByRole('heading',{name:'Карточка СОП · '+target.code+' · v'+v,exact:true});
  await heading(target.version_no).waitFor();await mobile.ready();
  await mobile.content.getByRole('button',{name:'Шаги',exact:true}).waitFor();
  assert.equal(new URL(mobile.p.url()).hash,'');
  const live=mobile.content.locator('.lc833-current-view');
  await live.locator('[role=status]').getByRole('heading',{name:'Действующая редакция v'+target.version_no+' подтверждена',exact:true}).waitFor();
  assert.equal(await live.getAttribute('data-lc833-revision'),old);
  const check=()=>mobile.content.getByRole('button',{name:'Проверить актуальность',exact:true}).click();
  const status=async state=>mobile.content.locator('.lc833-current-view[data-lc833-state='+state+']').waitFor({state:'visible',timeout:22000});
  const readyNav=()=>mobile.p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});
  const apiStatus=await mobile.ctx.request.get(origin+statusApi+document);
  assert.equal(apiStatus.status(),200);assert.equal(apiStatus.headers()['cache-control'],'no-store');assert.equal((await apiStatus.json()).revision_id,old);
  // A working session does not prove that the document-status request
  // succeeded. Fail just that endpoint; the old work instruction is hidden.
  const statusRoute='**/api/lc81/library/current-status?*';
  await mobile.p.route(statusRoute,route=>route.abort('failed'));
  await check();await status('unconfirmed');await readyNav();
  assert.equal(await heading(target.version_no).count(),0);
  assert.equal(await mobile.content.getByRole('button',{name:'Шаги',exact:true}).count(),0);
  await mobile.p.unroute(statusRoute);await check();await status('current');await mobile.ready();await heading(target.version_no).waitFor();
  // True network loss, not an archived-cache fallback. The established
  // session mask prevents interaction until both live checks succeed.
  await mobile.ctx.setOffline(true);
  await mobile.p.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await mobile.p.locator('html.lc81-access-check').waitFor({state:'attached'});
  assert.equal(await heading(target.version_no).count(),0);
  await mobile.ctx.setOffline(false);
  await mobile.p.evaluate(()=>window.dispatchEvent(new Event('online')));
  await mobile.ready();await status('current');await heading(target.version_no).waitFor();
  console.log('LC833_STATUS_FAILURE_OFFLINE_RECOVERY_OK');
  const title='QR новая редакция после утверждения',next=(await x.passport(await x.draft(title))).revision_id;
  assert.equal(store.sopQrTarget(uid,1,document).revision_id,old);
  await x.submit(next);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,next,stage);
  assert.equal(store.sopQrTarget(uid,1,document).revision_id,old,'Approved is not yet effective');
  assert.equal(store.libraryCard(uid,1,document,{currentDocument:true}).revision.revision_id,old);
  await check();await status('current');await mobile.ready();assert.equal(await live.getAttribute('data-lc833-revision'),old);
  // A real unsaved form must survive a failed/changed live check in memory.
  // This is the existing responsible-owner form, not a future E3 remark.
  const manager=await profile('manager',new URL(decoded).hash);
  await manager.content.getByRole('heading',{name:'Карточка СОП · '+target.code+' · v'+target.version_no,exact:true}).waitFor();await manager.ready();
  await manager.content.getByRole('button',{name:'Паспорт',exact:true}).click();
  const note=manager.content.locator('input[name=review_note]');await note.waitFor({state:'visible'});
  await note.fill('Несохранённое учебное замечание E2.3');
  assert.equal(await note.inputValue(),'Несохранённое учебное замечание E2.3');
  await manager.p.locator('#save-indicator[data-kind="dirty"]').waitFor();
  await mobile.p.bringToFront();await mobile.ready();
  await x.impact(next);await x.change('director',next,'publish','publish');
  const current=store.sopQrTarget(uid,1,document);assert.equal(current.revision_id,next);assert.notEqual(current.version_no,target.version_no);
  assert.equal(sopQrLink(origin,current.document_id),decoded);
  const afterSvg=await mobile.ctx.request.get(origin+svgApi+document+'&format=label');assert.equal(afterSvg.status(),200);assert.equal(await afterSvg.text(),beforeSvg,'No replacement label needed');
  // No rescan, reload or manual status request here: the active visible tab
  // must detect publication on its existing periodic session check.
  await status('changed');await readyNav();
  assert.equal(await live.getAttribute('data-lc833-revision'),old);
  assert.equal(await heading(target.version_no).count(),0);
  assert.equal(await heading(current.version_no).count(),0);
  assert.match(await live.locator('[role=status]').innerText(),/Открыта v1, действует v2/);
  await mobile.content.getByRole('button',{name:'Открыть действующую редакцию',exact:true}).click();
  await status('current');await heading(current.version_no).waitFor();await mobile.content.getByRole('heading',{name:title,exact:true}).waitFor();await mobile.ready();
  assert.equal(await live.getAttribute('data-lc833-revision'),next);
  assert.equal(store.sopCurrentStatus(uid,1,document).revision_id,next);
  // Returning to a different authenticated tab verifies BEFORE unmasking.
  await manager.p.bringToFront();await manager.p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await manager.content.locator('.lc833-current-view[data-lc833-state=changed]').waitFor({state:'visible',timeout:22000});
  await manager.p.locator('html:not(.lc81-access-check)').waitFor({state:'attached'});
  assert.equal(await note.isVisible(),false);assert.equal(await note.inputValue(),'Несохранённое учебное замечание E2.3');
  assert.equal(await manager.content.getByRole('button',{name:'Сохранить ответственного',exact:true}).count(),0);
  await manager.p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});
  // Dialog handler dismisses the discard confirmation; old values stay
  // hidden, never copied into a new revision or silently saved.
  await manager.content.getByRole('button',{name:'Открыть действующую редакцию',exact:true}).click();
  assert.equal(await manager.content.locator('.lc833-current-view').getAttribute('data-lc833-revision'),old);
  assert.equal(await note.inputValue(),'Несохранённое учебное замечание E2.3');
  await manager.ctx.close();
  await mobile.p.bringToFront();await mobile.ready();
  console.log('LC833_PUBLICATION_NO_SILENT_SWITCH_DIRTY_FORM_OK');
  assert.equal((await (await mobile.ctx.request.get(origin+currentApi+document)).json()).revision.revision_id,next);
  // Merely opening a QR is not a familiarization acknowledgement.
  const receiptBefore=store.familiarizationList(users.author.id,1,{kind:'mine',revision_id:next}).items;
  const author=await profile('author',new URL(decoded).hash,true);
  await author.content.getByRole('heading',{name:title,exact:true}).waitFor();await author.ready();
  assert.deepEqual(store.familiarizationList(users.author.id,1,{kind:'mine',revision_id:next}).items,receiptBefore);
  await author.ctx.close();
  await store.setState(x.admin.id,uid,'blocked');
  assert.equal((await worker.ctx.request.get(origin+currentApi+document)).status(),401);
  assert.equal((await worker.ctx.request.get(origin+svgApi+document)).status(),401);
  await worker.ctx.close();
  await x.change('director',next,null,'withdraw','Учебный вывод из действия QR');
  for(const endpoint of [qrApi,svgApi,currentApi,statusApi])assert.equal((await mobile.ctx.request.get(origin+endpoint+document)).status(),404);
  assert.throws(()=>store.sopQrTarget(users.outsideLeader.id,1,document),unavailable);
  // Withdrawal while already open is detected on return/focus as well.
  await mobile.p.bringToFront();await mobile.p.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await status('unavailable');await readyNav();
  assert.equal(await heading(current.version_no).count(),0);
  assert.equal(await mobile.content.getByRole('button',{name:'Открыть действующую редакцию',exact:true}).count(),0);
  console.log('LC833_WITHDRAWAL_WHILE_OPEN_OK');
  await mobile.p.goto(decoded);
  await mobile.content.getByRole('heading',{name:'Действующий СОП недоступен',exact:true}).waitFor();
  assert.equal(await mobile.content.getByRole('heading',{name:title,exact:true}).count(),0);
  assert.equal(await heading(target.version_no).count(),0);
  await mobile.ctx.close();
  assert.deepEqual(errors,[]);
  console.log('LC831_QR_STABLE_MOBILE_LOGIN_PUBLICATION_WITHDRAWAL_OK');
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
