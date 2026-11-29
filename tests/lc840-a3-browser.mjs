import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const x=await setupApproval();let browser,server,proxy;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
try{
 await x.draft('Проверка XLSX A3');
 const key=path.join(x.root,'key.pem'),cert=path.join(x.root,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
  const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
  up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 const origin='https://127.0.0.1:'+proxy.address().port,ai=process.env.TEST_EDITOR_AI==='1';let cloudCalls=0;
 server=createSecureQAServer({store:x.store,origin,editorAiEnabled:ai,cloudFetcher:()=>{cloudCalls++;throw Error('No external requests in this test')}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true});
 const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:{width:1440,height:900}}),p=await ctx.newPage(),errors=[];
 p.setDefaultTimeout(20000);p.on('pageerror',e=>errors.push(String(e)));p.on('dialog',d=>d.dismiss());
 await p.goto(origin);await p.locator('#login input[name=login]').fill('manager');await p.locator('#login input[name=password]').fill(x.password);await p.getByRole('button',{name:'Войти',exact:true}).click();
 const c=p.locator('#content'),ready=async()=>{await p.bringToFront();await p.locator('html:not(.lc81-access-check) #nav[aria-busy=false]').waitFor({state:'attached'})};
 await p.locator('#workspace').waitFor();await ready();
 const nav=p.locator('#nav [data-action="sop.read_history"]'),group=nav.locator('xpath=ancestor::details');if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();await nav.click();await ready();
 const row=c.locator('tr').filter({hasText:'Проверка XLSX A3'});
 await row.getByRole('button',{name:'Карточка СОП',exact:true}).click();await c.getByRole('button',{name:'Версии',exact:true}).click();
 const response=p.waitForResponse(r=>r.request().resourceType()==='document'&&r.frame().parentFrame()!==null);
 await row.getByRole('button',{name:'Открыть редактор',exact:true}).click();const headers=(await response).headers();
 const frame=p.locator('#lc81-editor-frame');assert.equal(await frame.getAttribute('sandbox'),'allow-scripts allow-modals');assert.match(headers['content-security-policy'],/sandbox allow-scripts allow-modals(?:;|$)/);
 const editor=await (await frame.elementHandle()).contentFrame();await editor.locator('#lc-editor-status').filter({hasText:'Рабочая копия готова'}).waitFor({timeout:40000});
 assert(await editor.evaluate(()=>window.origin==='null'));assert(await editor.evaluate(()=>!!state.steps[0].imageData));
 await editor.evaluate(()=>{const create=URL.createObjectURL.bind(URL);window.testBlobs=[];URL.createObjectURL=b=>{if(b.type==='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')window.testBlobs.push(b);return create(b)}});
 for(const orientation of ['portrait','landscape']){
  const download=p.waitForEvent('download',{timeout:30000});
  await editor.locator('#stage43EditorExportFormat [data-stage43-export-format="'+orientation+'"]').click();
  assert.equal(await editor.locator('#generateBtn').getAttribute('inert'),null);
  await editor.locator('#generateBtn').click();
  const file=await download;assert.match(file.suggestedFilename(),/\.xlsx$/i);assert.equal(await file.failure(),null);
  const bytes=await fs.readFile(await file.path());assert(bytes.length>1000);
  const result=await editor.evaluate(async()=>{
   const blob=window.testBlobs.at(-1),buffer=await blob.arrayBuffer(),wb=new ExcelJS.Workbook();await wb.xlsx.load(buffer);const ws=wb.getWorksheet('СОП');
   return {bytes:[...new Uint8Array(buffer)],orientation:ws.pageSetup.orientation,paperSize:ws.pageSetup.paperSize,images:ws.getImages().length,sheets:wb.worksheets.map(w=>w.name)};
  });
  assert.equal(createHash('sha256').update(bytes).digest('hex'),createHash('sha256').update(Buffer.from(result.bytes)).digest('hex'));
  assert.equal(result.orientation,orientation);assert.equal(result.paperSize,8);assert(result.images>=1);assert.deepEqual(result.sheets,['СОП','ФРВ','Чек-лист оценки СОП']);
  await editor.locator('#generateStatus').filter({hasText:'передан браузеру'}).waitFor();
  console.log('LC840_A3_DOWNLOAD_OK',JSON.stringify({ai,orientation,bytes:bytes.length,images:result.images}));
 }
 assert.equal(cloudCalls,0);assert.deepEqual(errors,[]);
}finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
