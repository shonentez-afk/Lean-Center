import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {chromium} from 'playwright';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-first-browser-')),dataDir=path.join(root,'data'),password=randomBytes(24).toString('base64url'),nextPassword=randomBytes(24).toString('base64url');
const firstAdminTemporary=randomBytes(24).toString('base64url'),firstHeadTemporary=randomBytes(24).toString('base64url'),firstAdminPersonal=randomBytes(24).toString('base64url'),firstHeadPersonal=randomBytes(24).toString('base64url');
let s,proxy,server,browser;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
try{
 s=await openSecureQA({dataDir,initialize:true,firstSetup:true,login:'setup',password,siteTimeZone:'UTC'});
 const key=path.join(root,'key.pem'),cert=path.join(root,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
  const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
  up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 const origin='https://127.0.0.1:'+proxy.address().port;
 server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true});
 const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),content=page.locator('#content'),errors=[];
 page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
 await page.goto(origin);
 const ready=async()=>{await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'})};
 const response=async(path,fn)=>{const waiter=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/'+path&&r.request().method()==='POST');await fn();const r=await waiter;assert.equal(r.status(),200,await r.text());return r.json()};
 const login=async(name,secret=password)=>{await page.locator('#login input[name=login]').fill(name);await page.locator('#login input[name=password]').fill(secret);await response('login',()=>page.getByRole('button',{name:'Войти',exact:true}).click());await page.locator('#workspace').waitFor();await ready()};
 const logout=async()=>{await ready();await response('logout',()=>page.getByRole('button',{name:'Выйти',exact:true}).click());await page.locator('#login-panel').waitFor()};
 await login('setup');await content.getByRole('heading',{name:'Первичная настройка',exact:true}).waitFor();assert(!await page.locator('#nav').isVisible());assert.equal(await page.getByRole('button',{name:'Изменить пароль',exact:true}).count(),0);
 const form=content.locator('form').filter({has:page.getByRole('button',{name:'Проверить план настройки',exact:true})});
 for(const [name,value] of Object.entries({enterprise_code:'P',enterprise_name:'Предприятие браузер LC9',unit_code:'U',unit_name:'Первый участок',code_0:'0001',name_0:'Первый администратор браузер',login_0:'first-admin',pass_0:firstAdminTemporary,code_1:'0002',name_1:'Первый руководитель браузер',login_1:'first-head',pass_1:firstHeadTemporary}))await form.locator('[name="'+name+'"]').fill(value);
 await form.locator('[name=unit_kind]').selectOption('Участок');
 await form.locator('[name=unit_branch]').selectOption('production');
 await form.locator('[name=role_0_access_admin]').check();await form.locator('[name=role_0_reference_admin]').check();await form.locator('[name=role_1_unit_head]').check();
 const preview=await response('lc9/first-setup/preview',()=>form.getByRole('button',{name:'Проверить план настройки',exact:true}).click());
 assert.equal(preview.people.length,2);assert(!JSON.stringify(preview).includes(password));await ready();
 await content.getByText('Просмотреть точные права выбранных ролей',{exact:true}).click();await content.getByText('Подтверждаю карточки, входы, версии ролей и области',{exact:true}).click();
 const saved=await response('lc9/first-setup/configure',()=>content.getByRole('button',{name:'Создать первых ответственных',exact:true}).click());
 assert.equal(saved.roster.length,2);assert(saved.independent);await ready();
 await content.getByText('Есть разные заявитель и согласующий.',{exact:true}).waitFor();
 assert.equal(await content.getByRole('button',{name:'Завершить первичную настройку',exact:true}).count(),0);
 await content.getByText('Сбросить пароль первого ответственного',{exact:true}).click();
 const reset=content.locator('form').filter({has:page.getByRole('button',{name:'Сбросить начальный пароль',exact:true})});
 await reset.locator('[name=account_id]').selectOption(saved.roster.find(r=>r.login==='first-head').account_id);await reset.locator('[name=password]').fill(nextPassword);await reset.locator('[name=confirmed]').check();
 await response('lc9/first-setup/reset',()=>reset.getByRole('button',{name:'Сбросить начальный пароль',exact:true}).click());await ready();
 async function changeFirst(name,issued,personal){
  await login(name,issued);
  await content.getByRole('heading',{name:'Обязательная смена временного пароля',exact:true}).waitFor();
  assert(!await page.locator('#nav').isVisible());
  assert.equal(await content.getByRole('heading',{name:'Вход первого ответственного подтверждён',exact:true}).count(),0);
  const stale=await browser.newContext({ignoreHTTPSErrors:true});
  try{
   await stale.addCookies(await ctx.cookies());
   const f=content.locator('form').filter({has:page.getByRole('button',{name:'Сменить временный пароль',exact:true})});
   assert.equal(await f.count(),1,'One mandatory password form');
   await f.locator('[name=current_password]').fill(issued);await f.locator('[name=new_password]').fill(personal);await f.locator('[name=new_password_confirm]').fill(personal);
   await response('password/change',()=>f.getByRole('button',{name:'Сменить временный пароль',exact:true}).click());
   await page.locator('#login-panel').waitFor();
   assert.equal(s.authenticate(name,issued),null);
   assert.equal((await stale.request.get(origin+'/api/lc81/session')).status(),401);
   await login(name,personal);
   await content.getByRole('heading',{name:'Вход первого ответственного подтверждён',exact:true}).waitFor();assert(!await page.locator('#nav').isVisible());
  }finally{await stale.close()}
 }
 await logout();await changeFirst('first-head',nextPassword,firstHeadPersonal);
 await logout();await changeFirst('first-admin',firstAdminTemporary,firstAdminPersonal);
 console.log('LC95_RELEASE5A_R1_BROWSER_REQUIRED_FIRST_PASSWORD_390_OK');
 await logout();await login('setup');const finish=content.locator('form').filter({has:page.getByRole('button',{name:'Завершить первичную настройку',exact:true})});
 await finish.waitFor();await finish.locator('[name=confirmed]').check();await response('lc9/first-setup/finish',()=>finish.getByRole('button',{name:'Завершить первичную настройку',exact:true}).click());await page.locator('#login-panel').waitFor();
 assert.equal(s.authenticate('setup',password),null);
 await login('first-admin',firstAdminPersonal);await page.locator('#nav [data-action="lc9.access.manage"]').waitFor({state:'attached'});assert.equal(await page.locator('#nav [data-action="admin"]').count(),0);
 // First operational login of the real administrator, after the wizard.
 const adminNewPassword=randomBytes(24).toString('base64url');
 const stale=await browser.newContext({ignoreHTTPSErrors:true});
 try{
  await stale.addCookies(await ctx.cookies());
  assert.equal((await stale.request.get(origin+'/api/lc81/session')).status(),200);
  await page.getByRole('button',{name:'Изменить пароль',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Изменение пароля'});await dialog.waitFor();
  await dialog.locator('[name=current_password]').fill(firstAdminPersonal);
  await dialog.locator('[name=new_password]').fill(adminNewPassword);
  await dialog.locator('[name=new_password_confirm]').fill(adminNewPassword);
  await response('password/change',()=>dialog.getByRole('button',{name:'Сменить пароль',exact:true}).click());
  await page.locator('#login-panel').waitFor();
  assert.equal(s.authenticate('first-admin',firstAdminPersonal),null);
  assert.equal((await stale.request.get(origin+'/api/lc81/session')).status(),401);
  await login('first-admin',adminNewPassword);
  await page.locator('#nav [data-action="lc9.access.manage"]').waitFor({state:'attached'});
  assert.equal(await page.locator('#nav [data-action="admin"]').count(),0);
 }finally{await stale.close()}
 console.log('LC95_CLEAN4B_BROWSER_FIRST_ADMIN_OWN_PASSWORD_AND_STALE_SESSION_OK');
 await logout();await page.setViewportSize({width:1440,height:900});await login('first-head',firstHeadPersonal);await page.locator('#nav [data-action="person.read_directory"]').waitFor({state:'attached'});assert.equal(await page.locator('#nav [data-action="lc9.access.manage"]').count(),0);
 assert.deepEqual(errors,[]);await ctx.close();
 console.log('LC9_FIRST_SETUP_MOBILE_PREVIEW_PASSWORD_REAL_LOGINS_CLOSE_WORKSPACES_OK');
}finally{await browser?.close();await close(proxy);await close(server);await s?.close();await fs.rm(root,{recursive:true,force:true})}
