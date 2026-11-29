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
import {SQL} from './lc4-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {workplaceQrLink,workplaceQrSvg} from '../server/lc81/sop-qr.mjs';
import {resolvePlacement,workplaceQrView,workplaceQrCatalog,requireWorkplaceDocument} from '../server/lc81/workplace-qr.mjs';
const unavailable=e=>e?.status===404&&/Рабочее место недоступно/.test(e.message);
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
test('LC832 placement rules and projection do not disclose unavailable SOPs',()=>{
 const db=new SQL.Database(),a=randomUUID(),b=randomUUID(),c=randomUUID(),foreign=randomUUID(),unit=randomUUID(),unit2=randomUUID(),op=randomUUID(),op2=randomUUID(),doc=randomUUID(),rev=randomUUID(),rev2=randomUUID();
 const places=new Map([[a,{id:a,unit_id:unit,code:'A',name:'Стенд'}],[b,{id:b,unit_id:unit,code:'B',name:'Стол'}],[c,{id:c,unit_id:unit,code:'C',name:'Пустой'}],[foreign,{id:foreign,unit_id:unit2,code:'A',name:'Стенд'}]]);
 const siteRead=(action,id)=>action==='workplace.read'&&places.has(id)?{data:places.get(id)}:action==='org.read'&&[unit,unit2].includes(id)?{data:{id,code:id===unit?'U1':'U2',name:id===unit?'Участок 1':'Участок 2'}}:null;
 const r={effective_count:1,passport_place:a,operation_place:a,unit_id:unit};
 assert.deepEqual(resolvePlacement(r,siteRead),{id:a,basis:'passport'});
 assert.deepEqual(resolvePlacement({...r,passport_place:null},siteRead),{id:a,basis:'operation'});
 assert.deepEqual(resolvePlacement({...r,operation_place:null},siteRead),{id:a,basis:'passport'});
 assert.equal(resolvePlacement({...r,operation_place:b},siteRead).reason,'conflicting_places');
 assert.equal(resolvePlacement({...r,passport_place:null,operation_place:null},siteRead).reason,'unassigned');
 assert.equal(resolvePlacement({...r,passport_place:foreign,operation_place:foreign},siteRead).reason,'invalid_place');
 assert.equal(resolvePlacement({...r,effective_count:2},siteRead).reason,'multiple_effective');
 const read=(action,id)=>action==='sop.read_effective'&&id===rev?{data:{document_id:doc,revision_id:rev,code:'D',title:'Доступный СОП',version_no:1,operation_id:op,state:'effective'}}:null;
 const limited={read,directory:()=>null,siteRead},manager={read,directory:(action,id)=>action==='workplace.read'?siteRead(action,id):['sop.read_history','operation.read'].includes(action)?{data:{id}}:null,siteRead};
 try{
  db.run("CREATE TABLE workplace(id TEXT,archived INTEGER); CREATE TABLE operation(id TEXT,name TEXT,workplace_id TEXT,unit_id TEXT,archived INTEGER); CREATE TABLE document(id TEXT,code TEXT,kind TEXT,operation_id TEXT,archived INTEGER); CREATE TABLE document_revision(id TEXT,document_id TEXT,workplace_id TEXT,version_no INTEGER,state TEXT);");
  for(const id of places.keys())db.run('INSERT INTO workplace VALUES(?,0)',[id]);
  db.run('INSERT INTO operation VALUES(?,?,?,?,0)',[op,'Операция',a,unit]);db.run('INSERT INTO operation VALUES(?,?,?,?,0)',[op2,'Закрытая операция',a,unit]);
  db.run("INSERT INTO document VALUES(?,'D','sop',?,0)",[doc,op]);db.run("INSERT INTO document_revision VALUES(?,?,?,1,'effective')",[rev,doc,a]);
  const hidden=randomUUID();db.run("INSERT INTO document VALUES(?,'SECRET','sop',?,0)",[hidden,op2]);db.run("INSERT INTO document_revision VALUES(?,?,?,1,'effective')",[rev2,hidden,a]);
  const v=workplaceQrView(db,limited,a);assert.equal(v.total,1);assert.equal(v.groups[0].items[0].document_id,doc);assert(!JSON.stringify(v).includes('SECRET'));
  assert.equal(requireWorkplaceDocument(db,limited,a,doc),rev);assert.throws(()=>requireWorkplaceDocument(db,limited,a,hidden),unavailable);
  assert.throws(()=>workplaceQrView(db,limited,c),unavailable);assert.equal(workplaceQrView(db,manager,c).total,0);
  assert.deepEqual(workplaceQrCatalog(db,limited).items.map(x=>x.id),[a]);assert.equal(workplaceQrCatalog(db,limited).diagnostics.length,0);
  db.run('UPDATE document_revision SET workplace_id=NULL WHERE id=?',[rev]);
  assert.equal(workplaceQrView(db,limited,a).total,1);assert.equal(workplaceQrCatalog(db,manager).diagnostics[0].reason,'legacy_fallback');
  db.run('UPDATE document_revision SET workplace_id=? WHERE id=?',[b,rev]);
  assert.throws(()=>workplaceQrView(db,limited,a),unavailable);assert.throws(()=>workplaceQrView(db,limited,b),unavailable);
  const diag=workplaceQrCatalog(db,manager).diagnostics.find(x=>x.document_id===doc);
  assert.equal(diag.reason,'conflicting_places');assert.equal(diag.passport_place.id,b);assert.equal(diag.operation_place.id,a);
  assert.equal(workplaceQrView(db,manager,a).total,0);assert.equal(workplaceQrView(db,manager,b).total,0);
  db.run('UPDATE operation SET workplace_id=? WHERE id=?',[b,op]);
  assert.equal(workplaceQrView(db,limited,b).total,1);assert.throws(()=>requireWorkplaceDocument(db,manager,a,doc),unavailable);
  places.delete(b);db.run('UPDATE workplace SET archived=1 WHERE id=?',[b]);assert.throws(()=>workplaceQrView(db,manager,b),unavailable);
  assert.equal(workplaceQrCatalog(db,manager).diagnostics.find(x=>x.document_id===doc).reason,'invalid_place');
 }finally{db.close()}
 const origin='https://lean.example.invalid',w={...places.get(a),name:'Стенд <script>',unit:{name:'Участок & 1'}};
 assert.equal(workplaceQrLink(origin,a),origin+'/#lc-workplace='+a);
 const svg=workplaceQrSvg(origin,a,w);assert(svg.includes('СОП рабочего места')&&svg.includes('&lt;script&gt;')&&svg.includes('&amp;'));assert(!svg.includes('<script>'));
 console.log('LC832_PLACEMENT_SCOPE_CONFLICT_FALLBACK_OK');
});
test('LC832 workplace pilot: 5 native SOPs, 4 locations, independent label decode and mobile navigation',async()=>{
 const x=await setupApproval({workplaceQr:true});let browser,server,proxy;
 const {store,users,admin,workplacePilot:p}=x,uid=users.observer.id,aid=admin.id;
 try{
  const catalog=store.workplaceQrCatalog(uid,1),multi=store.workplaceQrView(uid,1,p.multi),single=store.workplaceQrView(uid,1,p.single),other=store.workplaceQrView(uid,1,p.other);
  assert.equal(catalog.items.length,3);assert.equal(multi.total,3);assert.equal(multi.groups.length,2);
  assert.deepEqual(multi.groups.flatMap(g=>g.items).map(r=>r.document_id).sort(),[x.document,p.docs[0].document_id,p.docs[1].document_id].sort());
  assert.equal(single.total,1);assert.equal(other.total,1);assert.equal(other.workplace.name,multi.workplace.name);assert.notEqual(other.workplace.unit.id,multi.workplace.unit.id);assert.notEqual(other.workplace.id,multi.workplace.id);
  assert.equal(store.workplaceQrView(aid,1,p.empty).total,0);assert.throws(()=>store.workplaceQrView(uid,1,p.empty),unavailable);
  assert.throws(()=>store.libraryCard(uid,1,p.docs[2].document_id,{currentDocument:true,workplaceId:p.multi}),unavailable);
  assert.equal(store.libraryCard(uid,1,x.document,{currentDocument:true,workplaceId:p.multi}).revision.revision_id,x.old);
  assert.equal(store.sopCurrentStatus(uid,1,x.document,p.multi).revision_id,x.old);
  assert.throws(()=>store.sopCurrentStatus(uid,1,p.docs[2].document_id,p.multi),unavailable);
  assert.throws(()=>store.sopCurrentStatus(uid,1,x.document,p.other),unavailable);
  const key=path.join(x.root,'wp-key.pem'),cert=path.join(x.root,'wp-cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
   const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
   up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
  });
  await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
  const origin='https://127.0.0.1:'+proxy.address().port;
  server=createSecureQAServer({store,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({headless:true});const errors=[];
  async function profile(name,fragment='',mobile=false){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),p=await ctx.newPage();
   p.on('pageerror',e=>errors.push(String(e)));p.on('dialog',d=>d.dismiss());
   await p.goto(origin+'/'+fragment);await p.locator('#login input[name=login]').waitFor();
   if(fragment){assert.equal(new URL(p.url()).hash,fragment);await p.reload();assert.equal(new URL(p.url()).hash,fragment);assert.equal(await p.getByText('Стенд',{exact:true}).count(),0)}
   await p.locator('#login input[name=login]').fill(name);await p.locator('#login input[name=password]').fill(x.password);
   await p.getByRole('button',{name:'Войти',exact:true}).click();await p.locator('#workspace').waitFor();
   const content=p.locator('#content');
   const ready=async()=>{
    await p.bringToFront();await p.locator('html:not(.lc81-access-check)').waitFor();
    await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await p.locator('#save-indicator[data-kind="saved"]').waitFor();
   };
   const go=async action=>{
    await ready();const nav=p.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
    await nav.waitFor({state:'attached'});
    if(await p.locator('#menu').isVisible()&&await p.locator('#menu').getAttribute('aria-expanded')!=='true')await p.locator('#menu').click();
    if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();
    await nav.click();await p.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({state:'attached'});await ready();
   };return {ctx,p,content,ready,go};
  }
  const api='/api/lc81/library/',guest=await browser.newContext({ignoreHTTPSErrors:true});
  for(const suffix of ['workplaces','workplace?workplace_id='+p.multi,'workplace-qr?workplace_id='+p.multi,'workplace-qr-svg?workplace_id='+p.multi]){
   const r=await guest.request.get(origin+api+suffix);assert.equal(r.status(),401);assert.equal(r.headers()['cache-control'],'no-store');assert(!(await r.text()).includes('Стенд'));
  }await guest.close();
  const worker=await profile('observer');await worker.go('sop.read_effective');
  await worker.content.getByRole('button',{name:'СОП по рабочим местам',exact:true}).click();
  await worker.content.getByRole('heading',{name:'СОП по рабочим местам',exact:true}).waitFor();await worker.ready();
  const row=worker.content.getByRole('row').filter({has:worker.p.getByRole('cell',{name:multi.workplace.unit.name,exact:true})}).filter({has:worker.p.getByRole('cell',{name:multi.workplace.code,exact:true})});
  await row.getByRole('button',{name:'QR рабочего места',exact:true}).click();
  const img=worker.content.locator('img.lc832-qr-preview'),field=worker.content.locator('input[name=workplace_qr_link]');await img.waitFor({state:'visible'});await field.waitFor();
  const deadline=Date.now()+15000;while(!(await img.evaluate(e=>e.complete&&e.naturalWidth>0))){assert(Date.now()<deadline,'QR image failed to load');await new Promise(r=>setTimeout(r,80))}
  const link=await field.inputValue(),png=path.join(x.root,'workplace.png');await img.screenshot({path:png});
  const decoded=execFileSync('zbarimg',['--quiet','--raw',png],{encoding:'utf8'}).trim();assert.equal(decoded,link);assert.equal(link,workplaceQrLink(origin,p.multi));
  const pending=worker.p.waitForEvent('download');await worker.content.getByRole('link',{name:'Скачать этикетку рабочего места SVG',exact:true}).click();const dl=await pending;
  assert.equal(dl.suggestedFilename(),'WORKPLACE-QR-'+p.multi+'.svg');const file=path.join(x.root,'workplace.svg');await dl.saveAs(file);assert.equal(await fs.readFile(file,'utf8'),workplaceQrSvg(origin,p.multi,multi.workplace));
  const mobile=await profile('outsideLeader',new URL(decoded).hash,true);
  await mobile.content.getByRole('heading',{name:'СОП рабочего места',exact:true}).waitFor();await mobile.ready();
  assert.equal(await mobile.content.locator('.lc832-sop-row').count(),3);assert.equal(await mobile.content.locator('.lc832-operation').count(),2);
  assert.equal(await mobile.content.getByRole('heading',{name:'Карточка СОП · QA-LC4 · v1',exact:true}).count(),0);
  const before=store.familiarizationList(users.outsideLeader.id,1,{kind:'mine',revision_id:x.old}).items;
  await mobile.content.locator('.lc832-sop-row').filter({hasText:'QA-LC4'}).getByRole('button',{name:'Открыть СОП',exact:true}).click();
  await mobile.content.getByRole('heading',{name:'Карточка СОП · QA-LC4 · v1',exact:true}).waitFor();await mobile.ready();
  assert.deepEqual(store.familiarizationList(users.outsideLeader.id,1,{kind:'mine',revision_id:x.old}).items,before);
  const oldLive=mobile.content.locator('.lc833-current-view[data-lc833-state=current]');
  await oldLive.waitFor();assert.equal(await oldLive.getAttribute('data-lc833-revision'),x.old);
  // A native publication on one of three SOPs does not select another
  // document in the workplace. Re-open only the successor of this document.
  const title='Актуализированная инструкция рабочего места',next=(await x.passport(await x.draft(title))).revision_id;
  await x.submit(next);for(const stage of ['safety','engineering','twi','director'])await x.change(stage,next,stage);
  assert.equal(store.sopCurrentStatus(uid,1,x.document,p.multi).revision_id,x.old);
  await x.impact(next);await x.change('director',next,'publish','publish');
  const response=mobile.p.waitForResponse(r=>r.url().includes('/library/current-status?')&&r.url().includes('workplace_id='+p.multi));
  await mobile.p.evaluate(()=>window.dispatchEvent(new Event('focus')));assert.equal((await response).status(),200);
  await mobile.content.locator('.lc833-current-view[data-lc833-state=changed]').waitFor({state:'visible',timeout:22000});
  await mobile.p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});
  assert.equal(await mobile.content.getByRole('heading',{name:'Карточка СОП · QA-LC4 · v1',exact:true}).count(),0);
  await mobile.content.getByRole('button',{name:'Открыть действующую редакцию',exact:true}).click();
  await mobile.content.getByRole('heading',{name:title,exact:true}).waitFor();await mobile.ready();
  assert.equal(await mobile.content.locator('.lc833-current-view').getAttribute('data-lc833-revision'),next);
  assert.equal(store.sopCurrentStatus(uid,1,x.document,p.multi).revision_id,next);
  assert.equal(store.workplaceQrView(uid,1,p.multi).total,3);
  assert.equal(store.workplaceQrView(uid,1,p.multi).groups.flatMap(g=>g.items).find(r=>r.document_id===x.document).revision_id,next);
  console.log('LC833_WORKPLACE_RECHECK_CURRENT_REVISION_OK');
  await mobile.content.getByRole('button',{name:'← Все СОП рабочего места',exact:true}).click();await mobile.content.locator('.lc832-sop-row').first().waitFor();assert.equal(await mobile.content.locator('.lc832-sop-row').count(),3);
  await mobile.p.goto(workplaceQrLink(origin,p.single));await mobile.content.getByRole('heading',{name:'Карточка СОП · QR-SOP-C · v1',exact:true}).waitFor();await mobile.ready();
  await mobile.content.getByRole('button',{name:'← Все СОП рабочего места',exact:true}).click();await mobile.content.locator('.lc832-sop-row').waitFor();assert.equal(await mobile.content.locator('.lc832-sop-row').count(),1);
  await mobile.p.goto(workplaceQrLink(origin,p.other));await mobile.content.getByRole('heading',{name:'Карточка СОП · QR-SOP-D · v1',exact:true}).waitFor();await mobile.ready();
  await mobile.p.goto(workplaceQrLink(origin,p.empty));await mobile.content.getByRole('heading',{name:'Рабочее место недоступно',exact:true}).waitFor();assert.equal(await mobile.content.locator('.lc832-sop-row').count(),0);
  const ad=await profile('admin',new URL(workplaceQrLink(origin,p.empty)).hash,true);
  await ad.content.getByText('Нет доступных действующих СОП для этого рабочего места. Обратитесь к ответственному.',{exact:true}).waitFor();await ad.ready();
  // Native directory edit, no changing identifiers, no new label link.
  const w=store.readResource(aid,'workplace.read',p.multi);
  await store.changeDirectory(aid,1,{type:'workplace',operation:'update',id:w.id,expected_revision:w.rev,fields:{unit_id:w.unit_id,code:w.code,name:'Переименованный учебный стенд'}});
  assert.equal(store.workplaceQrView(uid,1,p.multi).workplace.name,'Переименованный учебный стенд');
  assert.equal(workplaceQrLink(origin,p.multi),decoded);
  // Archive an unused place through the existing guarded directory command.
  const empty=store.readResource(aid,'workplace.read',p.empty);
  await store.changeDirectory(aid,1,{type:'workplace',operation:'archive',id:empty.id,expected_revision:empty.rev,fields:null});
  assert.throws(()=>store.workplaceQrView(aid,1,p.empty),unavailable);
  await ad.p.goto(workplaceQrLink(origin,p.empty));await ad.content.getByRole('heading',{name:'Рабочее место недоступно',exact:true}).waitFor();
  await store.setState(aid,uid,'blocked');
  assert.equal((await worker.ctx.request.get(origin+api+'workplace?workplace_id='+p.multi)).status(),401);
  assert.equal((await worker.ctx.request.get(origin+api+'workplace-qr-svg?workplace_id='+p.multi)).status(),401);
  await worker.ctx.close();await mobile.ctx.close();await ad.ctx.close();assert.deepEqual(errors,[]);
  console.log('LC832_WORKPLACE_PILOT_MOBILE_DECODE_RENAME_ARCHIVE_OK',JSON.stringify({sops:5,places:4,equipment:false}));
 }finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
});
