import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {setupShiftAccess,plus} from './lc9-shift-access-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const q=await setupShiftAccess({workspace:true}),{x,s,c,m,day,until,same,other,role,createLogin,approve}=q;
let proxy,server,browser;
const close=s=>s?.listening?new Promise(r=>{s.close(r);s.closeAllConnections?.()}):Promise.resolve();
try{
 const key=path.join(x.root,'shift-key.pem'),cert=path.join(x.root,'shift-cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
  const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
  up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
 });
 await new Promise(r=>proxy.listen(0,'127.0.0.1',r));const origin='https://127.0.0.1:'+proxy.address().port;
 server=createSecureQAServer({store:s,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 browser=await chromium.launch({headless:true});const errors=[];
 async function profile(login,password=x.password){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),content=page.locator('#content');
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  await page.goto(origin);await page.locator('#login input[name=login]').fill(login);await page.locator('#login input[name=password]').fill(password);await page.getByRole('button',{name:'Войти',exact:true}).click();
  await page.locator('#workspace').waitFor();
  const ready=async()=>{await page.bringToFront();await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});assert.equal(await page.locator('#status.error').count(),0)};
  const go=async action=>{await ready();const nav=page.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');await nav.waitFor({state:'attached'});if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();await nav.click();await page.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({state:'attached'});await ready()};
  const submit=async(form,label,route)=>{const waiter=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/'+route&&r.request().method()==='POST');await form.getByRole('button',{name:label,exact:true}).click();const res=await waiter;assert.equal(res.status(),200,await res.text());const data=await res.json();await ready();return data};
  await ready();return {ctx,page,content,ready,go,submit};
 }
 const head=await profile('leader');
 async function request(name,expected,valid_to){
  await head.go('person.read_directory');
  await head.content.locator('tbody tr').filter({has:head.page.getByText(name,{exact:true})}).getByRole('button',{name:'Запросить доступ',exact:true}).click();
  const form=head.content.locator('form').filter({has:head.page.getByRole('button',{name:'Отправить запрос',exact:true})});
  await form.locator('[name=role_id]').selectOption(role.role_id);
  assert.equal(await form.locator('[name=scope]').inputValue(),'shift');assert.equal(await form.locator('[name=shift_id]').inputValue(),q.shift);
  assert((await form.locator('[name=shift_id] option:checked').innerText()).includes(expected));
  assert.equal(await form.locator('[name=shift_id] option[value="'+q.foreignShift+'"]').count(),0);
  assert.equal(await form.locator('[name=shift_id] option[value="'+q.localShift+'"]').count(),0);
  await form.locator('[name=valid_to]').fill(valid_to);await form.locator('[name=reason]').fill('Явное сменное назначение');await form.locator('[name=confirmed]').check();
  return head.submit(form,'Отправить запрос','lc9/access-request');
 }
 const r=await request('Учебный LC9 a','своя смена',until),a=await createLogin(r,'shift-browser-primary'),g=await approve(r,a.rev);
 const primary=await profile('shift-browser-primary',a.issued_password);await primary.content.getByRole('heading',{name:/Моя смена ·/}).waitFor();
 await primary.content.getByRole('heading',{name:'Матрица компетенций смены',exact:true}).waitFor();
 assert(await primary.content.getByText('Работник матрицы LC9',{exact:true}).count()>0);assert.equal(await primary.content.getByText('Ученик Тестовый',{exact:true}).count(),0);
 await primary.go('person.read_directory');
 await primary.content.getByText('Работник своей смены LC9',{exact:true}).waitFor();
 for(const forbidden of ['Работник другой смены LC9','Учебный LC9 b','Учебный LC9 c','Учебный LC9 d'])assert.equal(await primary.content.getByText(forbidden,{exact:true}).count(),0);
 assert.equal(await primary.page.locator('#nav [data-action="analytics.read"]').count(),0);
 await primary.content.locator('tbody tr').filter({has:primary.page.getByText('Работник своей смены LC9',{exact:true})}).getByRole('button',{name:'Рабочие связи',exact:true}).click();
 const org=primary.content.locator('[data-lc9-organisation="1"]');await org.waitFor();assert.equal(await org.getByRole('button',{name:'Руководители и замещения',exact:true}).count(),0);
 await org.getByRole('button',{name:'Закрепить рабочее место',exact:true}).click();
 const pf=org.locator('form');await pf.locator('[name=employment_id]').selectOption(same.employment_id);assert.equal(await pf.locator('[name=employment_id] option[value="'+other.employment_id+'"]').count(),0);
 assert.equal(await pf.locator('[name=workplace_id] option[value="'+x.workplacePilot.other+'"]').count(),0);
 await pf.locator('[name=workplace_id]').selectOption(x.workplacePilot.multi);await pf.locator('[name=valid_from]').fill(day);await pf.locator('[name=note]').fill('Закрепление в своей смене');
 const p=await primary.submit(pf,'Сохранить','lc9/personnel-links');assert(s.lc9PersonnelLinks(a.id,1).places.some(v=>v.id===p.id));
 await primary.ctx.close();await head.go('person.read_directory');
 await head.content.getByRole('button',{name:'Рабочие связи сотрудников',exact:true}).click();
 const ho=head.content.locator('[data-lc9-organisation="1"]');await ho.getByRole('button',{name:'Назначить руководителя или замещение',exact:true}).click();
 const hf=ho.locator('form');await hf.locator('[name=subject_employment_id]').selectOption(m.a.employment);await hf.locator('[name=kind]').selectOption('substitute');await hf.locator('[name=manager_employment_id]').selectOption(m.d.employment);
 await hf.locator('[name=valid_from]').fill(day);await hf.locator('[name=valid_to]').fill(plus(day,4));await hf.locator('[name=note]').fill('Срочное организационное замещение');
 const link=await head.submit(hf,'Сохранить','lc9/personnel-links');assert(link.id);
 const rr=await request('Учебный LC9 d','замещение',plus(day,4)),b=await createLogin(rr,'shift-browser-replacement'),sub=await approve(rr,b.rev);
 await head.ctx.close();
 const replacement=await profile('shift-browser-replacement',b.issued_password);await replacement.go('person.read_directory');
 await replacement.content.getByText('Работник своей смены LC9',{exact:true}).waitFor();assert.equal(await replacement.content.getByText('Учебный LC9 d',{exact:true}).count(),0);
 await s.lc9ConsoleRevoke(c.access.id,1,{grant_id:g.grant_id,expected_policy_revision:role.revision,note:'Прекращение исходного полномочия',confirmed:true});
 assert.equal(s.adminData(c.admin,1).grants.find(v=>v.id===sub.grant_id).status,'scope_changed');
 const denied=await replacement.page.evaluate(async()=>{const r=await fetch('/api/lc81/lc9/personnel-links',{cache:'no-store'});return r.status});assert.equal(denied,403);
 await replacement.ctx.close();assert.deepEqual(errors,[]);
 console.log('LC9_SHIFT_REQUEST_MOBILE_PERSONNEL_PLACE_SUBSTITUTE_REVOKE_OK');
}finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
