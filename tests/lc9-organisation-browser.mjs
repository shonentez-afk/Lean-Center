import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
const x=await setupApproval({workplaceWork:true,lc9Org:true});
let browser,server,proxy;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
try{
 const {store:s,admin,users:u,workplacePilot:p,orgPilot:o}=x;
 const e=s.lc9OrgLinks(admin.id,1).employment.find(r=>r.person_id===u.author.person_id);
 const role=await s.createReference(admin.id,'business_role',{code:'LC9-UI-SELF',name:'Учебный личный профиль'},1);
 await s.setPolicy(admin.id,{role_id:role.id,revision:0,permissions:['person.read_basic','person.read_card','training.read','training.detail','training.read_sop']},1);
 await s.assignAccess(admin.id,{account_id:u.author.id,role_id:role.id,scope:{kind:'self'},valid_to:null},1);
 const key=path.join(x.root,'lc9-key.pem'),cert=path.join(x.root,'lc9-cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
  const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
  up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 const origin='https://127.0.0.1:'+proxy.address().port;
 server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true});const errors=[];
 async function profile(name,mobile=false){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),content=page.locator('#content');
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  await page.goto(origin);await page.locator('#login input[name=login]').fill(name);await page.locator('#login input[name=password]').fill(x.password);
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  await page.locator('#workspace').waitFor();
  const ready=async()=>{await page.bringToFront();await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await page.locator('#save-indicator[data-kind="saved"]').waitFor();assert.equal(await page.locator('#status.error').count(),0)};
  const go=async action=>{
   await ready();const nav=page.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
   await nav.waitFor({state:'attached'});
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   await nav.click();await page.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({state:'attached'});await ready();
  };
  await ready();return {ctx,page,content,ready,go};
 }
 const a=await profile('admin');await a.go('org.read');
 await a.content.getByRole('button',{name:'Организационные связи',exact:true}).click();
 const root=a.content.locator('[data-lc9-organisation="1"]');await root.waitFor();await a.ready();
 const btn=name=>root.getByRole('button',{name,exact:true});
 const field=name=>root.locator('form [name="'+name+'"]');
 const snapshot=()=>s.lc9OrgLinks(admin.id,1);
 async function submit(){
  const response=a.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/admin/lc9-organisation'&&r.request().method()==='POST');
  await btn('Сохранить').click();const res=await response;assert.equal(res.status(),200,await res.text());await root.locator('form').waitFor({state:'detached'});await a.ready();
 }
 await btn('Уточнить ветку').click();
 await field('unit_id').selectOption(x.unit);await field('kind').selectOption('production');await field('effective_from').fill('2020-01-01');await field('note').fill('Учебная ветка');await submit();
 assert.equal(snapshot().units.find(r=>r.id===x.unit).branch.kind,'production');
 await btn('Смены').click();await btn('Привязать смену').click();
 await field('unit_id').selectOption(x.unit);await field('shift_id').selectOption(e.shift_id);await field('local_code').fill('01');await field('valid_from').fill(e.valid_from);await field('note').fill('Учебная смена');await submit();
 assert.equal(snapshot().shift_units[0].local_code,'01');
 await btn('Графики').click();await btn('Подтвердить график').click();await field('employment_id').selectOption(e.id);
 assert.equal(await field('mode').inputValue(),'shift');await field('note').fill('Сменный персонал');await submit();
 await btn('Подтвердить график').click();await field('employment_id').selectOption(o.members.b.employment);
 assert.equal(await field('mode').inputValue(),'day_5_2');await field('note').fill('Дневной персонал');await submit();
 await btn('Рабочие места').click();await btn('Закрепить рабочее место').click();await field('employment_id').selectOption(e.id);
 assert.equal(await field('workplace_id').locator('option[value="'+p.other+'"]').count(),0,'foreign place omitted');
 await field('workplace_id').selectOption(p.multi);await field('valid_from').fill(e.valid_from);await field('note').fill('Подтверждённое место');await submit();
 assert.equal(snapshot().places.length,1);
 await btn('Руководители и замещения').click();await btn('Назначить руководителя или замещение').click();
 await field('subject_employment_id').selectOption(o.members.a.employment);await field('kind').selectOption('substitute');
 assert.equal(await field('valid_to').getAttribute('required'),'');
 await field('manager_employment_id').selectOption(o.members.b.employment);await field('valid_to').fill(x.day);await field('note').fill('Замещение на день');await submit();
 assert.equal(snapshot().reporting[0].kind,'substitute');
 await btn('История').click();await root.getByRole('heading',{name:'Версии классификации',exact:true}).waitFor();
 // Open the same source from the employee directory, without a second menu.
 await a.go('person.read_directory');
 const row=a.content.locator('tr').filter({hasText:snapshot().people.find(r=>r.id===u.author.person_id).display_name});
 await row.getByRole('button',{name:'Рабочие назначения',exact:true}).click();await root.waitFor();
 assert.equal(await root.locator('select[name=filter_person]').inputValue(),u.author.person_id);
 await a.ctx.close();
 const mobile=await profile('author',true);await mobile.go('person.read_basic');
 assert.equal(await mobile.content.getByRole('button',{name:'Организационные связи',exact:true}).count(),0);
 await mobile.content.getByRole('button',{name:'Карточка',exact:true}).click();
 await mobile.content.getByRole('heading',{name:'Рабочие назначения',exact:true}).waitFor();await mobile.ready();
 await mobile.content.getByText('Сменный график',{exact:true}).waitFor();
 const single=mobile.content.locator('tr').filter({hasText:'Пост одиночной операции'});
 await single.getByRole('button',{name:'Открыть обучение',exact:true}).waitFor();
 assert.equal(await single.locator('td[data-label="Работаю"]').innerText(),'—');
 const both=mobile.content.locator('tr').filter({has:mobile.page.locator('td[data-label="Работаю"]').getByText('Да',{exact:true})});
 assert.equal(await both.count(),1);await both.getByRole('button',{name:'Открыть обучение',exact:true}).waitFor();
 assert.equal(snapshot().places.length,1,'no synthetic work placement');
 assert.equal((await mobile.ctx.request.get(origin+'/api/lc81/admin/lc9-organisation')).status(),403);
 await mobile.ctx.close();
 // Transfer via the actual same employee assignment editor. The existing
 // QR/learning records and mobile card above are not modified by this test.
 for(const [shift_id,unit_id] of [[o.shiftA,x.unit],[o.shiftB,x.unitB]])await s.lc9ChangeOrgLinks(admin.id,1,{command:'bind_shift',shift_id,unit_id,local_code:'02',valid_from:'2020-01-01',valid_to:null,note:'Учебные смены перевода'});
 const manager=await profile('manager');await manager.go('employment.read');
 const member=snapshot().people.find(r=>r.id===o.members.a.person);
 assert(s.employmentDetail(u.manager.id,1,o.members.a.employment).can_transfer,'server grants transfer to fixture manager');
 // has is evaluated relative to each row, not relative to #content.
 const empRow=manager.content.getByRole('row').filter({has:manager.page.getByRole('cell',{name:member.display_name,exact:true})});
 await empRow.waitFor();assert.equal(await empRow.count(),1,'employee row in permitted registry');
 await empRow.getByRole('button',{name:'Изменить назначение',exact:true}).click();
 const edit=manager.content.locator('form').filter({has:manager.page.getByRole('button',{name:'Оформить новое назначение',exact:true})});
 await edit.waitFor();await manager.ready();
 const mf=name=>edit.locator('[name="'+name+'"]');
 await mf('mode').selectOption('shift');
 assert.equal(await mf('shift_id').locator('option[value="'+o.shiftB+'"]').count(),0);
 await mf('unit_id').selectOption(x.unitB);
 assert.equal(await mf('shift_id').locator('option[value="'+o.shiftA+'"]').count(),0);
 await mf('shift_id').selectOption(o.shiftB);
 assert.equal(await edit.locator('input[name="new_place"][value="'+p.multi+'"]').count(),0);
 await edit.locator('input[name="new_place"][value="'+p.other+'"]').check();
 await mf('reason').fill('Учебный перевод в другой участок');
 const transfer=manager.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/employment/transfer'&&r.request().method()==='POST');
 await edit.getByRole('button',{name:'Оформить новое назначение',exact:true}).click();
 const tr=await transfer;assert.equal(tr.status(),200,await tr.text());const moved=await tr.json();
 await manager.ready();
 const newRow=snapshot().employment.find(r=>r.id===moved.id);
 assert.equal(newRow.unit_id,x.unitB);assert.equal(newRow.shift_id,o.shiftB);
 assert.deepEqual(snapshot().places.filter(r=>r.employment_id===moved.id).map(r=>r.workplace_id),[p.other]);
 await manager.ctx.close();
 assert.deepEqual(errors,[]);
 console.log('LC9_ORGANISATION_DESKTOP_EDIT_MOBILE_CARD_OK');
 console.log('LC9_TRANSFER_BROWSER_FILTERED_SHIFT_AND_PLACES_OK');
}finally{await browser?.close();await close(proxy);await close(server);await x.cleanup()}
