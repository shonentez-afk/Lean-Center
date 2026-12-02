import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {makeSop,SQL} from './lc4-fixture.mjs';
import {openDb,one} from '../src/core/db.js';
import {openSecureQA,MANAGER_ROLE} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {excelJS} from '../server/lc81/form-commands.mjs';
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc81-browser-'));
const pass=()=>randomBytes(24).toString('base64url'),adminPassword=pass(),managerPassword=pass(),readerPassword=pass();
const day=new Date().toISOString().slice(0,10);
let browser,server,proxy,store;
const close=s=>s?new Promise(resolve=>s.close(resolve)):Promise.resolve();
try{
 const key=path.join(root,'key.pem'),cert=path.join(root,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 store=await openSecureQA({dataDir:path.join(root,'store'),initialize:true,password:adminPassword});
 const admin=store.authenticate('admin',adminPassword),site=store.adminData(admin.id).site;
 const ref=async(type,payload)=>(await store.createReference(admin.id,type,payload)).id;
 const a=await ref('org_unit',{code:'QA-A',name:'Учебный участок А',kind:'Участок',parent_id:site}),b=await ref('org_unit',{code:'QA-B',name:'Учебный участок Б',kind:'Участок',parent_id:site});
 const createPerson=async(unit,code,name)=>(await store.changeDirectory(admin.id,1,{type:'person',operation:'create',id:null,expected_revision:0,fields:{unit_id:unit,employee_code:code,display_name:name}})).id;
 const p1=await createPerson(a,'BROWSER-A','Учебный управляющий'),p2=await createPerson(b,'BROWSER-B','Учебный сотрудник Б');
 const am=await ref('role_assignment',{person_id:p1,role_id:MANAGER_ROLE,valid_from:day,valid_to:null}),readerRole=await ref('business_role',{code:'QA-READER',name:'Чтение участка'}),ar=await ref('role_assignment',{person_id:p2,role_id:readerRole,valid_from:day,valid_to:null});
 await store.setPolicy(admin.id,{role_id:readerRole,revision:0,permissions:['person.read_directory','org.read','audit.read','audit.detail','audit.history.read','forms.read','plan.read']});
 const manager=await store.createAccount(admin.id,{person_id:p1,login:'manager',password:managerPassword,generate:false}),reader=await store.createAccount(admin.id,{person_id:p2,login:'reader',password:readerPassword,generate:false});
 await store.grant(admin.id,{account_id:manager.id,assignment_id:am,scope:{kind:'unit_tree',unit_id:site},valid_to:null});
 const readerGrant=await store.grant(admin.id,{account_id:reader.id,assignment_id:ar,scope:{kind:'unit_tree',unit_id:b},valid_to:null});
 proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
  const upstream=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
  upstream.on('error',()=>{res.writeHead(502);res.end()});req.pipe(upstream);
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 const url='https://127.0.0.1:'+proxy.address().port;
 const editorCalls=[];
 server=createSecureQAServer({store,origin:url,editorAiEnabled:true,cloudFetcher:async(url,options)=>{editorCalls.push({url,payload:JSON.parse(options.body)});return new Response(JSON.stringify({choices:[{message:{content:'OK'}}]}),{status:200})}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch({headless:true});const errors=[];
 const button=(p,name)=>p.getByRole('button',{name,exact:true}),indicator=(p,kind)=>p.locator('#save-indicator[data-kind="'+kind+'"]');
 // The mobile registry includes its data-label in the accessible name.
 // Use the exact value in the personnel-number column for BOTH presence
 // and absence assertions; a hidden record must not look detached.
 const personNumber=(p,code)=>p.locator('td[data-label="Табельный номер"]').filter({has:p.getByText(code,{exact:true})});
 async function profile(login,password,viewport){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport}),p=await ctx.newPage();
  const initialErrors=errors.length;
  p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.dismiss());
  const checkPage=()=>assert.deepEqual(errors.slice(initialErrors),[], 'Browser script error during login: '+login);
  await p.goto(url);checkPage();
  try{
   await p.locator('#login input[name=login]').fill(login);await p.locator('#login input[name=password]').fill(password);
   await button(p,'Войти').click();await p.locator('#workspace').waitFor();await indicator(p,'saved').waitFor({timeout:30000});
   checkPage();
  }catch(e){
   checkPage();
   const status=await p.locator('#status').textContent().catch(()=>null);
   throw new Error('Browser login failed for '+login+'; status: '+(status||'—'),{cause:e});
  }
  return {ctx,p};
 }
 const m=await profile('manager',managerPassword,{width:1440,height:900});
 await m.p.locator('#nav [data-action="person.read_directory"]').click();
 await personNumber(m.p,'BROWSER-A').waitFor();
 await personNumber(m.p,'BROWSER-B').waitFor();
 const staffSearch=m.p.getByRole('searchbox',{name:'Поиск по справочнику'});
 await staffSearch.fill('browser-b');await button(m.p,'Найти').click();
 await personNumber(m.p,'BROWSER-A').waitFor({state:'detached'});
 await personNumber(m.p,'BROWSER-B').waitFor();
 await button(m.p,'Сбросить фильтр').click();await personNumber(m.p,'BROWSER-A').waitFor();
 await m.p.getByRole('combobox',{name:'Подразделение сотрудников'}).selectOption(b);
 await personNumber(m.p,'BROWSER-A').waitFor({state:'detached'});
 await personNumber(m.p,'BROWSER-B').waitFor();
 await button(m.p,'Сбросить фильтр').click();await personNumber(m.p,'BROWSER-A').waitFor();
 await indicator(m.p,'saved').waitFor();
 await m.p.getByRole('row').filter({has:personNumber(m.p,'BROWSER-B')}).getByRole('button',{name:'Карточка',exact:true}).click();
 await m.p.getByRole('heading',{name:'Карточка сотрудника · Учебный сотрудник Б',exact:true}).waitFor();
 await button(m.p,'Назначения и роли').click();
 await m.p.getByRole('heading',{name:'Кадровые назначения',exact:true}).waitFor();
 await m.p.locator('#page-heading').getByRole('button',{name:'ИИ-помощник раздела',exact:true}).click();
 const sectionAI=m.p.getByRole('dialog',{name:'ИИ-помощник раздела'});await sectionAI.waitFor();
 await sectionAI.locator('[name=assistant_record] option').first().waitFor({state:'attached'});
 assert((await sectionAI.locator('[name=assistant_record]').textContent()).includes('BROWSER')||await sectionAI.locator('[name=assistant_record] option').count()>=2);
 await sectionAI.getByRole('button',{name:'Проверить выбранную запись',exact:true}).click();
 await m.p.getByRole('dialog',{name:'Контекстный помощник'}).waitFor();
 await m.p.getByRole('dialog',{name:'Контекстный помощник'}).getByRole('button',{name:'Закрыть помощник',exact:true}).click();
 assert.equal(await m.p.locator('#nav [data-action=admin]').count(),0);
 await button(m.p,'Добавить').click();
 await m.p.locator('.lc81-editor input[name=employee_code]').fill('BROWSER-C');
 await m.p.locator('.lc81-editor input[name=display_name]').fill('Учебный созданный');
 await m.p.locator('.lc81-editor select[name=unit_id]').selectOption(a);
 await m.p.locator('.lc81-editor select[name=initial_mode]').selectOption('day_5_2');
 await m.p.locator('.lc81-editor input[name=initial_reason]').fill('Проверка первого назначения');
 await indicator(m.p,'dirty').waitFor();
 assert(await m.p.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}));
 await m.p.route('**/api/lc81/directory/change',route=>route.fulfill({status:429,contentType:'application/json',headers:{'Retry-After':'1'},body:JSON.stringify({error:'Очередь сохранения занята'})}),{times:1});
 await button(m.p,'Сохранить').click();
 await m.p.locator('#status.error').filter({hasText:'Не сохранено: Очередь сохранения занята'}).waitFor();
 assert.equal(await m.p.locator('.lc81-editor input[name=employee_code]').inputValue(),'BROWSER-C');
 assert.equal(await m.p.locator('.lc81-editor input[name=display_name]').inputValue(),'Учебный созданный');
 assert(!store.listResources(manager.id,'person.read_directory').some(x=>x.employee_code==='BROWSER-C'));
 await button(m.p,'Сохранить').click();await personNumber(m.p,'BROWSER-C').waitFor();await indicator(m.p,'saved').waitFor();
 console.log('R61_QA03_BROWSER_FORM_RETRY_OK');
 assert.equal(await m.p.evaluate(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}),false);
 await m.p.getByRole('row').filter({has:personNumber(m.p,'BROWSER-C')}).getByRole('button',{name:'Изменить',exact:true}).click();
 await m.p.locator('.lc81-editor input[name=display_name]').fill('Учебный исправленный');
 await button(m.p,'Сохранить').click();await m.p.getByRole('cell',{name:'Учебный исправленный',exact:true}).waitFor();
 // The old individual document registers are absent even for a site manager.
 for(const action of ['credential.read','appointment.read'])assert.equal(await m.p.locator('#nav [data-action="'+action+'"]').count(),0);
 // Test the actual HTTPS dispatcher with a fully authorized manager, not
 // an unauthenticated request or a hidden button. Old endpoints must be gone.
 const removedCandidateRoutes=await m.p.evaluate(async()=>{
  const requests=[['GET','mentor/candidate-options'],['GET','mentor/candidate'],['POST','mentor/candidate'],['POST','mentor/candidate-void']];
  const result=[];
  for(const [method,path] of requests){const r=await fetch('/api/lc81/'+path,{method,credentials:'same-origin',cache:'no-store',...(method==='POST'?{headers:{'Content-Type':'application/json','X-LC81-Request':'1'},body:'{}'}:{})});result.push({path,method,status:r.status,body:await r.json()})}
  return result;
 });
 assert(removedCandidateRoutes.every(r=>r.status===404&&r.body.error==='Маршрут не найден'),JSON.stringify(removedCandidateRoutes));
 console.log('LC95_CLEAN_CANDIDATE_EXAM_ROUTES_ABSENT_MANAGER_OK');
 const retiredDocs=await m.p.evaluate(async()=>{
  const results=[];
  for(const kind of ['credential','appointment']){
   for(const [method,path,body] of [['GET','resources?action='+kind+'.read'],['GET','mentor/options?kind='+kind],['POST','mentor/change',{kind,command:'register',id:null,expected_revision:0,fields:{}}],['POST','mentor/change',{kind,command:'revoke',id:'retired',expected_revision:1,fields:{reason:'QA'}}]]){
    const r=await fetch('/api/lc81/'+path,{method,headers:{'Content-Type':'application/json','X-LC81-Request':'1'},...(body?{body:JSON.stringify(body)}:{})});
    results.push({path,kind,status:r.status});
   }
  }
  return results;
 });
 for(const entry of retiredDocs)assert.equal(entry.status,404,entry.kind+' '+entry.path);
 console.log('LC95_CLEAN2C_BROWSER_RETIRED_DOCUMENT_ROUTES_OK');
 // All retired program routes must be absent, even for the site manager.
 for(const a of ['program.read','training.enrollment.read','preparation.read','internship.view'])assert.equal(await m.p.locator('#nav [data-action="'+a+'"]').count(),0,a);
 const retiredPrograms=await m.p.evaluate(async routes=>{
  const results=[];for(const [method,path] of routes){const r=await fetch('/api/lc81/'+path,{method,headers:method==='POST'?{'Content-Type':'application/json','X-LC81-Request':'1'}:{},...(method==='POST'?{body:'{}'}:{})});results.push({path,status:r.status})}return results;
 },[["GET","program/options"],["GET","program/detail"],["POST","program/save"],["POST","program/retire"],["GET","enrollment/options"],["GET","enrollment/detail"],["POST","enrollment/create"],["POST","enrollment/change"],["GET","preparation/options"],["GET","preparation/fact-options"],["POST","preparation/fact"],["GET","preparation/detail"],["POST","preparation/create"],["GET","resources?action=program.read"],["GET","resources?action=training.enrollment.read"],["GET","resources?action=preparation.read"]]);
 for(const r of retiredPrograms)assert.equal(r.status,404,r.path);
 console.log('LC95_CLEAN2D_BROWSER_RETIRED_PROGRAM_ROUTES_OK');
 const matrixNav=m.p.locator('#nav [data-action="matrix.read"]'),matrixGroup=m.p.locator('#nav details').filter({has:m.p.locator('[data-action="matrix.read"]')});
 if(!await matrixGroup.evaluate(e=>e.open))await matrixGroup.locator('summary').click();
 await matrixNav.click();await button(m.p,'Общая матрица всех навыков').click();
 await m.p.getByRole('heading',{name:'Общая матрица всех навыков',exact:true}).waitFor();
 await m.p.locator('#content input[name=q]').waitFor();
 await button(m.p,'Профили профессий').click();await m.p.getByRole('heading',{name:'Профили компетенций профессий',exact:true}).waitFor();
 await button(m.p,'Создать матрицу').click();
 await m.p.locator('#content select[name=shift_id]').waitFor();
 await m.p.locator('#content select[name=profession_id]').waitFor();
 await m.p.locator('#content select[name=category_id]').waitFor();
 await m.p.locator('#content select[name=workplace_id]').waitFor();
 // Development plan through the protected workspace.
 const developmentNav=m.p.locator('#nav [data-action="development.read"]'),developmentGroup=m.p.locator('#nav details').filter({has:m.p.locator('[data-action="development.read"]')});
 if(!await developmentGroup.evaluate(e=>e.open))await developmentGroup.locator('summary').click();
 await developmentNav.click();await button(m.p,'Создать план').click();
 await m.p.locator('#content select[name=person_id]').selectOption(p2);
 await m.p.locator('#content input[name=title]').fill('Учебный план развития');
 await m.p.locator('#content input[name=due_on]').fill(day);
 await button(m.p,'Создать план').last().click();
 await m.p.getByRole('cell',{name:'Учебный план развития',exact:true}).waitFor();
 await button(m.p,'Открыть план').click();
 await m.p.locator('#content details summary').filter({hasText:'Добавить цель'}).click();
 await m.p.locator('#content input[name=title]').fill('Учебная цель');
 await button(m.p,'Добавить цель').click();
 await m.p.locator('#content input[name=title]').waitFor({state:'detached'});
 await m.p.getByRole('cell',{name:'Учебный план развития',exact:true}).waitFor();
 const planId=store.listResources(manager.id,'development.read')[0].id;assert.equal(store.developmentDetail(manager.id,1,planId).goals[0].title,'Учебная цель');
 const skillNav=m.p.locator('#nav [data-action="skill.read"]'),skillGroup=m.p.locator('#nav details').filter({has:m.p.locator('[data-action="skill.read"]')});
 if(!await skillGroup.evaluate(e=>e.open))await skillGroup.locator('summary').click();
 await skillNav.click();await button(m.p,'Создать навыки').click();
 await m.p.locator('#content details summary').filter({hasText:'Новая категория'}).click();
 await m.p.locator('#content details').filter({has:m.p.getByText('Новая категория',{exact:true})}).locator('input[name=name]').fill('Учебная категория');
 await button(m.p,'Создать категорию').click();
 await m.p.locator('#content details summary').filter({hasText:'Новая категория'}).waitFor({state:'detached'});
 await button(m.p,'Создать навыки').click();
 await m.p.locator('#content details summary').filter({hasText:'Общий навык (без операции)'}).click();
 const newSkillForm=m.p.locator('#content details').filter({has:m.p.getByText('Общий навык (без операции)',{exact:true})});
 await newSkillForm.locator('select[name=category_id]').selectOption({label:'Учебная категория'});
 await newSkillForm.locator('input[name=name]').fill('Учебный общий навык');await button(m.p,'Создать навык').click();
 await m.p.getByRole('cell',{name:'Учебный общий навык',exact:true}).waitFor();
 // The protected calendar and report must boot using the new modules.
 const goSection=async (action,p=m.p)=>{
  const nav=p.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
  await p.bringToFront();
  // Wait for live access and the protected navigation state. On mobile,
  // successful navigation closes the sidebar, so the active button must
  // remain attached, not visible. No forced clicks or repeated writes.
  for(let attempt=0;attempt<5;attempt++){
   await p.locator('html:not(.lc81-access-check)').waitFor();
   await indicator(p,'saved').waitFor();
   await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached',timeout:30000});
   await nav.waitFor({state:'attached'});
   const mobile=await p.locator('#menu').isVisible();
   if(mobile&&await p.locator('#menu').getAttribute('aria-expanded')!=='true')await p.locator('#menu').click();
   if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();
   const title=(await nav.textContent()).trim();
   try{
    await nav.click({timeout:3000});
    await p.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({state:'attached',timeout:30000});
    await indicator(p,'saved').waitFor({timeout:30000});
    await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached',timeout:30000});
    await p.locator('#content > *').first().waitFor({state:'attached',timeout:30000});
    const heading=p.locator('#page-heading h1');
    await heading.waitFor({state:'visible'});
    assert.equal((await heading.textContent()).trim(),title,'Wrong page: '+action);
    assert.equal(await p.locator('#status.error').count(),0,'Navigation failed: '+action);
    if(mobile){
     assert.equal(await p.locator('#menu').getAttribute('aria-expanded'),'false','Mobile menu did not close: '+action);
     await p.locator('#nav').waitFor({state:'hidden'});
     assert(await heading.evaluate(e=>document.activeElement===e),'Mobile focus did not reach page heading: '+action);
    }
    return;
   }catch(e){
    // Retry only an intercepted/idempotent click, never a failed assertion
    // about the rendered section, or an operation that changes data.
    if(e instanceof assert.AssertionError||attempt===4)throw new Error('Navigation did not settle: '+action+'; status: '+(await p.locator('#status').textContent()),{cause:e})
   }
  }
 };
 await goSection('profession.read');
 await button(m.p,'Добавить').click();
 await m.p.locator('.lc81-editor input[name=code]').fill('BROWSER-PROF');
 await m.p.locator('.lc81-editor input[name=name]').fill('Учебная профессия браузера');
 await button(m.p,'Сохранить').click();
 await m.p.getByRole('cell',{name:'Учебная профессия браузера',exact:true}).waitFor();
 await goSection('employment.read');
 const employeeRow=m.p.getByRole('row').filter({has:m.p.getByRole('cell',{name:'Учебный сотрудник Б',exact:true})});
 await employeeRow.getByRole('button',{name:'Изменить назначение',exact:true}).click();
 await m.p.locator('#content select[name=profession_id]').selectOption({label:'Учебная профессия браузера'});
 await m.p.locator('#content select[name=mode]').selectOption('day_5_2');
 await m.p.locator('#content input[name=reason]').fill('Учебное изменение профессии');
 assert(await m.p.locator('#content select[name=shift_id]').isDisabled());
 await button(m.p,'Оформить новое назначение').click();
 await m.p.getByRole('cell',{name:'Учебная профессия браузера',exact:true}).waitFor();
 await goSection('authorization.read');
 await m.p.getByRole('heading',{name:'Полномочия по операциям',exact:true}).waitFor();
 assert.equal(await button(m.p,'По ранее зарегистрированным документам').count(),0);
 await button(m.p,'Подтвердить полномочие инструктора').waitFor();
 const oldAuthorityRoute=await m.p.evaluate(async()=>{
  const r=await fetch('/api/lc81/mentor/change',{method:'POST',headers:{'Content-Type':'application/json','X-LC81-Request':'1'},body:JSON.stringify({kind:'authorization',command:'register',id:null,expected_revision:0,fields:{appointment_id:'retired-order',operation_id:'operation',valid_from:'2026-01-01',valid_to:null}})});
  return {status:r.status,...await r.json()};
 });
 assert.equal(oldAuthorityRoute.status,400);assert.match(oldAuthorityRoute.error,/регистрация по приказу исключена/);
 console.log('LC95_CLEAN2A_OLD_AUTHORITY_FORM_AND_COMMAND_REJECTED_OK');
 const retired=await m.p.evaluate(async()=>{
  const results=[];
  for(const [method,path,body] of [
   ['GET','order/options'],['GET','order/detail?id=retired'],['POST','order/register',{}],
   ['GET','supplement/options'],['GET','supplement/detail?id=retired'],['POST','supplement/create',{}],['POST','supplement/change',{}],
   ['GET','resources?action=order.read'],['GET','resources?action=supplement.read'],
   ['POST','forms/export',{kind:'blank',id:null,appendix:15}],['POST','forms/export',{kind:'blank',id:null,appendix:16}]
  ]){
   const response=await fetch('/api/lc81/'+path,{method,headers:{'Content-Type':'application/json','X-LC81-Request':'1'},...(body?{body:JSON.stringify(body)}:{})});
   results.push({path,status:response.status});
  }
  const forms=await fetch('/api/lc81/forms',{headers:{'X-LC81-Request':'1'}});
  return {results,formsStatus:forms.status,forms:await forms.json()};
 });
 assert.equal(retired.formsStatus,200);
 for(const entry of retired.results)assert.equal(entry.status,entry.path==='forms/export'?400:404,entry.path);
 assert(!retired.forms.forms.some(f=>[1,2,3,4,12,13,15,16,17].includes(f.id)));
 assert(!retired.forms.batch_types.some(f=>['order','supplement','entry','adaptation','safety_program','internship_program','preparation_pack','preparation'].includes(f.kind)));
 console.log('LC95_CLEAN2B_BROWSER_RETIRED_HTTP_AND_FORMS_OK');
 await goSection('instruction.view');await m.p.getByRole('heading',{name:'Реестр инструктажей TWI',exact:true}).waitFor();
 // CLEAN-2D removed internship navigation and its preparation endpoints.
 // Recheck the live menu after the ordinary instruction workspace opens;
 // the authenticated direct HTTP 404 checks above must also stay in place.
 assert.equal(await m.p.locator('#nav [data-action="internship.view"]').count(),0,'Retired internship navigation returned');
 assert.equal(await m.p.getByRole('heading',{name:'Шаблоны стажировки',exact:true}).count(),0,'Retired internship workspace returned');
 await goSection('mentoring.view');await m.p.getByRole('heading',{name:'Инструкторы и внутренние тренеры',exact:true}).waitFor();
 await goSection('journal.view');await m.p.getByRole('heading',{name:'Журнал заданий и проведённых инструктажей',exact:true}).waitFor();
 await goSection('retraining.view');await m.p.getByRole('heading',{name:'Единая очередь оснований для переобучения',exact:true}).waitFor();
 await goSection('sop.evaluation.read');await m.p.getByRole('heading',{name:'Оценки СОП',exact:true}).last().waitFor();
 await button(m.p,'Новая оценка СОП').click();await button(m.p,'Установить утверждённый чек-лист из 20 критериев').click();
 await m.p.getByText('Нужны доступная редакция СОП и действующая методика.',{exact:true}).waitFor();
 let releaseSlow,markSlow;const slowGate=new Promise(resolve=>releaseSlow=resolve),slowStarted=new Promise(resolve=>markSlow=resolve);
 await m.p.route('**/api/lc81/resources?action=audit.read',async route=>{markSlow();await slowGate;await route.continue()},{times:1});
 const slowNavigation=goSection('audit.read');
 try{
  await Promise.race([slowStarted,slowNavigation.then(()=>{throw Error('Slow read not intercepted')})]);
  assert(await m.p.locator('#nav [data-action="sop.read_effective"]').isDisabled());
  assert.equal(await m.p.locator('#nav').getAttribute('aria-busy'),'true');
  await m.p.locator('#lc81-nav-wait').waitFor();
 }finally{releaseSlow()}
 await slowNavigation;
 assert.equal(await m.p.locator('#nav').getAttribute('aria-busy'),'false');
 assert(!await m.p.locator('#nav [data-action="sop.read_effective"]').isDisabled());
 console.log('R61_QA04_NAVIGATION_BUSY_OK');
 assert.equal(await m.p.getByRole('button',{name:'Мобильный аудит · выгрузка и приём',exact:true}).count(),0);
 await button(m.p,'Запланировано').click();
 await m.p.getByRole('heading',{name:'Аудит 1-го уровня · Запланировано',exact:true}).waitFor();
 await goSection('assistant.read');await m.p.locator('#content').getByRole('heading',{name:'ИИ-помощник',exact:true}).waitFor();
 await m.p.getByRole('heading',{name:'Что требует внимания',exact:true}).waitFor();
 await m.p.getByText('Внешний ИИ отключён настройкой сервера или не разрешён для этой области. Локальные рекомендации доступны.',{exact:true}).waitFor();
 await goSection('forms.read');
 assert.equal(await m.p.getByRole('row').filter({has:m.p.getByRole('cell',{name:'13',exact:true})}).count(),0);
 const formRow=m.p.getByRole('row').filter({has:m.p.getByRole('cell',{name:'14',exact:true})});
 const downloaded=m.p.waitForEvent('download');await formRow.getByRole('button',{name:'Скачать XLSX',exact:true}).click();
 const document=await downloaded;assert.equal(document.suggestedFilename(),'TWI-03-14.xlsx');
 assert.equal((await fs.readFile(await document.path())).subarray(0,4).toString('hex'),'504b0304');
 await m.p.getByRole('heading',{name:'Пакетная выгрузка ZIP',exact:true}).waitFor();
 const batchKinds=m.p.locator('#content select[name=kind]');
 const availableBatchKinds=await batchKinds.locator('option').evaluateAll(options=>options.map(option=>option.value));
 assert(availableBatchKinds.includes('training_plan'),'working training plan export must remain selectable');
 assert(!availableBatchKinds.some(kind=>['entry','adaptation','safety_program','internship_program','preparation_pack','preparation','order','supplement'].includes(kind)),'retired batch form is selectable');
 await batchKinds.selectOption('training_plan');
 await button(m.p,'Показать записи').click();await m.p.locator('#content input[name=batch_filter]').waitFor();
 await m.p.getByText('Выбрано 0 / 20',{exact:true}).waitFor();
 // The old generic calendar self-evaluation route must not be used.
 const roleData=store.adminData(admin.id),instructorRole=roleData.rolePresets.find(r=>r.key==='instructor'&&r.status==='ready').role_id;
 const trainerRole=roleData.rolePresets.find(r=>r.key==='internal_trainer'&&r.status==='ready').role_id;
 const selfAssignment=await ref('role_assignment',{person_id:p2,role_id:instructorRole,valid_from:day,valid_to:null});
 await ref('role_assignment',{person_id:p1,role_id:trainerRole,valid_from:day,valid_to:null});
 await store.installMentorMethod(manager.id,1,{kind:'self'});
 await goSection('calendar.read');await m.p.locator('#content .lc81-calendar').waitFor();
 await button(m.p,'Запланировать самооценку').click();
 await m.p.getByRole('heading',{name:'Назначить самооценку TWI',exact:true}).waitFor();
 await m.p.locator('#content select[name=choice]').selectOption({label:'Учебный сотрудник Б · Инструктор'});
 await button(m.p,'Выбрать').click();
 await m.p.locator('#content input[name=due_on]').last().fill(day);
 await button(m.p,'Назначить').click();
 await m.p.getByRole('heading',{name:'Самооценка TWI',exact:true}).waitFor();
 assert.equal(await m.p.locator('[data-lc95-self-question]').count(),0);
 // Real HTTPS acceptance: the same assigned form, desktop and mobile.
 const selfPlans=store.listSelfPlans(manager.id,1,p2).items;
 assert.equal(selfPlans.length,1);const selfPlanId=selfPlans[0].id;
 assert.equal(selfPlans[0].role,'instructor');assert.equal(selfPlans[0].reviewer,'Учебный управляющий');assert.equal(selfPlans[0].due_on,day);
 const instructorGrant=await store.grant(admin.id,{account_id:reader.id,assignment_id:selfAssignment,scope:{kind:'self'},valid_to:null});
 const selfReady=async(p)=>{
  await p.bringToFront();await p.locator('html:not(.lc81-access-check)').waitFor();
  await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await indicator(p,'saved').waitFor();
  assert.equal(await p.locator('#status.error').count(),0);
 };
 const selfOpenPlan=async(p,action)=>{
  await selfReady(p);
  const nav=p.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
  if(await p.locator('#menu').isVisible()&&await p.locator('#menu').getAttribute('aria-expanded')!=='true')await button(p,'Меню').click();
  if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
  const mode=action==='plan.read'?'plan':'calendar';
  const viewResponse=p.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/lc81/calendar/view'&&u.searchParams.get('mode')===mode});
  await nav.click();
  const viewRes=await viewResponse;assert.equal(viewRes.status(),200,await viewRes.text());
  const view=await viewRes.json(),expected=view.items.filter(x=>x.key==='schedule:'+selfPlanId);
  assert.equal(expected.length,1,mode+': assigned self-evaluation must appear once in the authorized calendar response');
  assert.equal(expected[0].type,'Самооценка TWI');assert.equal(expected[0].date,day);assert.equal(expected[0].pending,true);
  assert.deepEqual(expected[0].route,{type:'schedule',id:selfPlanId});
  await p.locator('#content').getByRole('heading',{name:mode==='plan'?'Мой план работы':'Календарь · '+day.slice(0,7),exact:true}).waitFor();await selfReady(p);
  // Mobile card CSS adds td::before from data-label ("Вид") to the
  // accessible cell name. Match the actual value, not that combined name.
  const row=p.locator('#content tbody tr').filter({has:p.locator('td[data-label="Вид"] > span').filter({hasText:/^Самооценка TWI$/})});
  await row.first().waitFor({state:'visible'});
  assert.equal(await row.count(),1,mode+': exactly one rendered self-evaluation row');
  assert.equal(await row.locator('td[data-label="Дата"] > span').textContent(),day);
  const detailResponse=p.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()==='GET'&&u.pathname==='/api/lc81/quality/self-plan'&&u.searchParams.get('id')===selfPlanId});
  await row.getByRole('button',{name:'Открыть событие',exact:true}).click();
  const detailRes=await detailResponse;assert.equal(detailRes.status(),200,await detailRes.text());
  const detail=await detailRes.json();assert.equal(detail.id,selfPlanId);assert.equal(detail.person_id,p2);assert.equal(detail.role,'instructor');assert.equal(detail.due_on,day);assert.equal(detail.can_answer,true);
  await p.getByRole('heading',{name:'Самооценка TWI',exact:true}).waitFor();await selfReady(p);
  console.log('LC95B_SELF_PLAN_ENTRY_OK',mode,p.viewportSize()?.width);
 };
 const selfBell=async(p,account,label,pending=null)=>{
  await selfReady(p);
  const notices=store.notificationFeed(account.id,1,{filter:'all',limit:50}).items.filter(n=>n.route?.id===selfPlanId&&n.label===label&&(pending===null||n.pending===pending));
  assert(notices.length,'Expected notification: '+label);const notice=notices[0];
  await p.locator('#lc82-bell').click();
  const dialog=p.getByRole('dialog',{name:'Личные уведомления'}),card=dialog.locator('[data-notice-id="'+notice.id+'"]');
  await card.getByRole('button',{name:'Открыть плановое событие',exact:true}).click();
  await dialog.waitFor({state:'detached'});
  await p.getByRole('heading',{name:'Самооценка TWI',exact:true}).waitFor();await selfReady(p);
 };
 const selfQ=(p,i)=>p.locator('#content [data-lc95-self-question="'+i+'"]');
 const selfOpenQuestion=async(p,i)=>{const q=selfQ(p,i);await q.evaluate(n=>{n.closest('details').open=true});await q.locator('input[value="1"]').waitFor();return q};
 const selfAnswer=async(p,i,v)=>{const q=await selfOpenQuestion(p,i);await q.locator('input[type=radio][value="'+v+'"]').check();assert.equal(await q.locator('input[type=radio]:checked').count(),1);return q};
 const selfPost=async(p,op,caption)=>{const response=p.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quality/self-plan/'+op));await button(p,caption).click();const res=await response;assert.equal(res.status(),200,await res.text());const data=await res.json();await selfReady(p);return {data,request:JSON.parse(res.request().postData())}};
 const desktopSelf=await profile('reader',readerPassword,{width:1440,height:900});
 await selfOpenPlan(desktopSelf.p,'plan.read');
 assert.equal(await desktopSelf.p.locator('[data-lc95-self-question]').count(),16);
 const sq1=await selfAnswer(desktopSelf.p,1,'2');await sq1.locator('input[name=self_note_0]').fill('QA личный пример');
 const sq2=await selfAnswer(desktopSelf.p,2,'unassessed');await sq2.locator('input[name=self_note_1]').fill('QA осознанно не оценено');
 await selfOpenQuestion(desktopSelf.p,3);assert.equal(await selfQ(desktopSelf.p,3).locator('input[type=radio]:checked').count(),0);
 await selfPost(desktopSelf.p,'draft','Сохранить черновик');
 const nativeDraft=store.selfPlanDetail(reader.id,1,selfPlanId);
 assert.deepEqual(nativeDraft.draft.slice(0,3).map(x=>[x.value,x.note]),[[2,'QA личный пример'],['unassessed','QA осознанно не оценено'],[null,'']]);
 assert.equal(store.selfPlanDetail(manager.id,1,selfPlanId).draft,null);
 assert.equal(store.selfPlanDetail(manager.id,1,selfPlanId).result,null);
 assert.equal(store.listResources(manager.id,'self.read').length,0);
 await desktopSelf.ctx.close();
 const mobileSelf=await profile('reader',readerPassword,{width:390,height:844}),mp=mobileSelf.p;
 const verifyDraft=async()=>{
  assert.equal(await mp.locator('[data-lc95-self-question]').count(),16);
  await selfOpenQuestion(mp,1);assert(await selfQ(mp,1).locator('input[value="2"]').isChecked());assert.equal(await selfQ(mp,1).locator('input[name=self_note_0]').inputValue(),'QA личный пример');
  await selfOpenQuestion(mp,2);assert(await selfQ(mp,2).locator('input[value="unassessed"]').isChecked());assert.equal(await selfQ(mp,2).locator('input[name=self_note_1]').inputValue(),'QA осознанно не оценено');
  await selfOpenQuestion(mp,3);assert.equal(await selfQ(mp,3).locator('input[type=radio]:checked').count(),0);
 };
 await selfOpenPlan(mp,'calendar.read');await verifyDraft();
 await selfBell(mp,reader,'Самооценка TWI: назначено',true);await verifyDraft();
 assert.equal(store.listSelfPlans(reader.id,1).items.filter(x=>x.id===selfPlanId).length,1);
 for(let i=4;i<=16;i++)await selfAnswer(mp,i,'3');
 await button(mp,'Проверить и отправить').click();
 await button(mp,'К вопросу 3').waitFor();assert.equal(await button(mp,'Подтвердить отправку').count(),0);
 assert.equal(store.calendarDetail(reader.id,1,selfPlanId).state,'planned');
 await button(mp,'К вопросу 3').click();await selfAnswer(mp,3,'1');
 await button(mp,'Проверить и отправить').click();await mp.getByRole('heading',{name:'Что пока не оценил',exact:true}).waitFor();
 const firstAttempt=await selfPost(mp,'submit','Подтвердить отправку');
 const firstFact=firstAttempt.data.fact_id;assert.equal(store.calendarDetail(reader.id,1,selfPlanId).fact.id,firstFact);
 assert.equal((await store.submitSelfPlan(reader.id,1,firstAttempt.request)).duplicate,true);
 assert.equal(store.listResources(manager.id,'self.read').length,1);
 await selfBell(m.p,manager,'Самооценка TWI: требуется обратная связь',true);
 assert.equal(await m.p.locator('[data-lc95-self-question]').count(),0);
 await m.p.getByRole('cell',{name:'Пока не могу оценить',exact:true}).waitFor();
 await m.p.locator('#content input[name=feedback]').fill('QA возврат: уточнить пример');
 await m.p.locator('#content select[name=command]').selectOption('return');
 await selfPost(m.p,'review','Подтвердить');
 assert.equal(store.selfPlanDetail(reader.id,1,selfPlanId).state,'returned');
 await selfBell(mp,reader,'Самооценка TWI: возвращена',true);
 await mp.getByText('QA возврат: уточнить пример',{exact:true}).waitFor();
 assert.equal(store.selfPlanDetail(reader.id,1,selfPlanId).attempt_no,2);
 for(let i=1;i<=16;i++)await selfAnswer(mp,i,i===2?'unassessed':'2');
 await selfOpenQuestion(mp,2);await selfQ(mp,2).locator('input[name=self_note_1]').fill('QA уточнённый пример');
 await button(mp,'Проверить и отправить').click();
 const secondAttempt=await selfPost(mp,'submit','Подтвердить отправку'),secondFact=secondAttempt.data.fact_id;
 assert.notEqual(firstFact,secondFact);
 assert.equal(store.qualityDetail(reader.id,1,'self',firstFact).review_feedback,'QA возврат: уточнить пример');
 assert.equal(store.qualityDetail(reader.id,1,'self',firstFact).questions[1].note,'QA осознанно не оценено');
 assert.equal((await store.submitSelfPlan(reader.id,1,secondAttempt.request)).duplicate,true);
 await selfBell(m.p,manager,'Самооценка TWI: требуется обратная связь',true);
 await m.p.locator('#content input[name=feedback]').fill('QA независимая обратная связь');
 await m.p.locator('#content select[name=command]').selectOption('review');await selfPost(m.p,'review','Подтвердить');
 assert.equal(store.selfPlanDetail(reader.id,1,selfPlanId).state,'reviewed');
 assert.equal(store.selfPlanDetail(reader.id,1,selfPlanId).history.length,2);
 await selfBell(mp,reader,'Самооценка TWI: обратная связь дана',false);
 await mp.getByText('Обратная связь: QA независимая обратная связь',{exact:true}).waitFor();
 assert.equal(await mp.locator('[data-lc95-self-question]').count(),0);
 await m.p.bringToFront();await button(m.p,'Открыть лист').last().click();await button(m.p,'Самооценка XLSX').waitFor();
 const selfDownload=m.p.waitForEvent('download');await button(m.p,'Самооценка XLSX').click();
 const selfDoc=await selfDownload;assert.match(selfDoc.suggestedFilename(),/^TWI-03-14-.*\.xlsx$/);
 const X=excelJS(),selfBook=new X.Workbook();await selfBook.xlsx.load(await fs.readFile(await selfDoc.path()));
 const selfSheet=selfBook.getWorksheet('Самооценка TWI');assert(selfSheet);
 assert.equal(selfSheet.getCell('C6').value,'Пока не могу оценить');assert.equal(selfSheet.getCell('D6').value,'QA уточнённый пример');
 assert.equal(selfSheet.getCell('D21').value,'QA независимая обратная связь');
 assert.equal(store.listResources(manager.id,'self.read').length,2);
 await mobileSelf.ctx.close();await store.revoke(admin.id,instructorGrant.id);
 console.log('LC95B_DESKTOP_MOBILE_PLAN_CALENDAR_BELL_MIXED_DRAFT_RETURN_REPLAY_XLSX_OK');
 await goSection('plan.read');await m.p.locator('#content').getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();
 await goSection('center.read');await m.p.locator('#content').getByRole('heading',{name:'Оперативный обзор',exact:true}).waitFor();
 await button(m.p,'Квартал').click();
 await indicator(m.p,'saved').waitFor();
 const siteDay=store.adminData(admin.id).clock.day;
 const quarterStart=siteDay.slice(0,4)+'-'+String(Math.floor((Number(siteDay.slice(5,7))-1)/3)*3+1).padStart(2,'0')+'-01';
 assert.equal(await m.p.locator('#content input[name=from]').inputValue(),quarterStart);
 assert.equal(await m.p.locator('#content input[name=to]').inputValue(),siteDay);
 const analyticsGroup=m.p.locator('#nav details[data-group="Аналитика"]');
 if(!await analyticsGroup.evaluate(e=>e.open))await analyticsGroup.locator('summary').click();
 const prevDate=day.slice(0,4)+'-01-01';
 await m.p.locator('#content input[name=from]').fill(prevDate);await m.p.locator('#content input[name=from]').dispatchEvent('change');
 await button(m.p,'Обновить').click();await m.p.getByRole('heading',{name:'Оперативный обзор',exact:true}).waitFor();
 await goSection('sop.read_effective');await m.p.getByRole('heading',{name:'Каталог действующих СОП предприятия',exact:true}).waitFor();
 assert(await analyticsGroup.evaluate(e=>e.open),'Analytics menu group must stay open');
 await m.p.evaluate(()=>history.back());await m.p.getByRole('heading',{name:'Оперативный обзор',exact:true}).waitFor();assert.equal(await m.p.locator('#content input[name=from]').inputValue(),prevDate);
 await indicator(m.p,'saved').waitFor();
 await m.p.evaluate(()=>history.forward());await m.p.getByRole('heading',{name:'Каталог действующих СОП предприятия',exact:true}).waitFor();
 await indicator(m.p,'saved').waitFor();
 await m.p.evaluate(()=>history.back());await m.p.getByRole('heading',{name:'Оперативный обзор',exact:true}).waitFor();
 assert.equal(await m.p.locator('#content input[name=from]').inputValue(),prevDate);
 assert(await analyticsGroup.evaluate(e=>e.open),'Analytics menu group must survive back/forward');
 await indicator(m.p,'saved').waitFor();
 await button(m.p,'ИИ-помощник отчёта').click();await m.p.getByRole('dialog',{name:'Контекстный помощник'}).waitFor();await button(m.p,'Закрыть помощник').click();
 await goSection('analytics.read');await m.p.locator('#content').getByRole('heading',{name:'Аналитика за период',exact:true}).waitFor();
 await m.p.getByRole('heading',{name:'Расширенные отчёты LC7',exact:true}).waitFor();
 assert.equal(await m.p.locator('#content input[name=from]').count(),1);assert.equal(await m.p.locator('#content input[name=from]').inputValue(),prevDate);
 await button(m.p,'Компетенции и обеспеченность').click();await button(m.p,'Сформировать подробный отчёт').click();await m.p.getByRole('heading',{name:'Покрытие по подразделениям',exact:true}).waitFor();
 assert.equal(await button(m.p,'Подготовка сотрудников').count(),0);
 await button(m.p,'Эффективность TWI').click();
 await button(m.p,'Сформировать подробный отчёт').click();
 await button(m.p,'Скачать полный отчёт XLSX').waitFor();
 await goSection('audit.history.read');
 await m.p.getByRole('heading',{name:'Историческая база RC1',exact:true}).waitFor();
 await m.p.locator('input[name=rc1_history_file]').waitFor();
 assert(await m.p.evaluate(()=>typeof globalThis.echarts?.init==='function'));
 await goSection('metrics.read');await m.p.locator('#content').getByRole('heading',{name:'Дерево показателей',exact:true}).waitFor();
 const metricRow=m.p.getByRole('row').filter({has:m.p.getByRole('cell',{name:'Назначено обучения',exact:true})});
 await metricRow.getByRole('button',{name:'Раскрыть расчёт',exact:true}).click();
 await m.p.locator('#content').getByRole('heading',{name:'Назначено обучения',exact:true}).waitFor();
 await goSection('roi.read');await m.p.locator('#content').getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
 // Real pinned Stage43 working copy in a sandboxed HTTPS iframe.
 const op=(await store.changeDirectory(admin.id,1,{type:'operation',operation:'create',id:null,expected_revision:0,fields:{unit_id:a,equipment_id:null,workplace_id:null,code:'QA-EDIT-SOP',name:'Учебная операция',criticality:'normal'}})).id;
 const source=await makeSop('Учебный шаг с фото');
 const group=m.p.locator('#nav details').filter({has:m.p.locator('[data-action="sop.constructor"]')});
 if(!await group.evaluate(e=>e.open))await group.locator('summary').click();
 await m.p.locator('#nav [data-action="sop.constructor"]').click();
 await m.p.locator('select[name=create_operation]').selectOption(op);
 await m.p.locator('#content input[type=file]').setInputFiles({name:'qa-sop.json',mimeType:'application/json',buffer:Buffer.from(source.text)});
 await m.p.getByRole('heading',{name:'Проверка исходного файла'}).waitFor();
 await m.p.locator('input[name=library_code]').fill('QA-BROWSER-SOP');
 await button(m.p,'Сохранить новый черновик').click();
 await m.p.locator('#lc81-library-host').waitFor({state:'detached'});
 await m.p.locator('#nav [data-action="sop.read_history"]').click();
 const docRow=m.p.getByRole('row').filter({has:m.p.getByRole('cell',{name:'QA-BROWSER-SOP',exact:true})});
 await docRow.getByRole('button',{name:'Карточка СОП',exact:true}).click();
 await m.p.getByRole('heading',{name:/Карточка СОП · QA-BROWSER-SOP/}).waitFor();
 await button(m.p,'Версии').click();await m.p.getByRole('heading',{name:'Версии',exact:true}).waitFor();
 await docRow.getByRole('button',{name:'Открыть редактор',exact:true}).click();
 const frame=await m.p.locator('#lc81-editor-frame').elementHandle();assert(frame);
 const editor=await frame.contentFrame();assert(editor);
 await editor.locator('#lc-editor-status').filter({hasText:'Рабочая копия готова'}).waitFor({timeout:40000});
 assert.equal(await editor.locator('#meta-operation').inputValue(),'Учебная операция');
 assert.equal(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData),true);
 const isolation=await editor.evaluate(async()=>{
  let parentDenied=false,apiDenied=false;
  try{void parent.document.body}catch{parentDenied=true}
  try{await fetch('/api/lc81/admin')}catch{apiDenied=true}
  localStorage.setItem('lc81-ephemeral-test','working copy');
  return {parentDenied,apiDenied,opaque:window.origin==='null',memory:localStorage.getItem('lc81-ephemeral-test')};
 });
 assert.deepEqual(isolation,{parentDenied:true,apiDenied:true,opaque:true,memory:'working copy'});
 assert.equal(await m.p.evaluate(()=>localStorage.getItem('lc81-ephemeral-test')),null);
 await editor.locator('[data-step-field=action]').first().fill('Учебный шаг после редактирования');
 await editor.locator('[data-step-field=action]').first().blur();
 await editor.locator('#lc-editor-send').click();
 await m.p.getByRole('heading',{name:'Проверка исходного файла'}).waitFor();
 await button(m.p,'Сохранить изменения черновика').click();
 await m.p.locator('#lc81-library-host').waitFor({state:'detached'});
 const doc=store.listResources(manager.id,'sop.read_history').find(r=>r.code==='QA-BROWSER-SOP');
 const reopened=await store.openLibrary(manager.id,1,{kind:'sop',command:'save',id:doc.document_id,revision_id:doc.revision_id,operation_id:op,origin_id:null,origin_revision:null});
 const saved=JSON.parse(reopened.text);
 assert.equal(saved.constructor.steps[0].action,'Учебный шаг после редактирования');
 assert.equal(saved.constructor.steps[0].hasPhoto,true);
 assert(Object.keys(saved.photoAssets).length>0);
 assert.equal((await m.ctx.storageState({indexedDB:true})).origins.length,0,'no persistent editor storage');
 // Visit every exposed working destination under the enterprise manager.
 const destinations=await m.p.locator('#nav [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action));
 for(const dest of destinations){
  await goSection(dest);await indicator(m.p,'saved').waitFor({timeout:30000});
  assert(await m.p.locator('#content').evaluate(e=>e.childElementCount>0),'Empty destination: '+dest);
  assert.equal(await m.p.locator('#status.error').count(),0,'Route failed: '+dest);
 }
 const responsive=['center.read','sop.read_effective','instruction.view','mentoring.view','journal.view','audit.read','calendar.read','assistant.read','matrix.read','analytics.read'];
 let mobileOpenings=0;
 for(const width of [360,390,768,1024]){
  await m.p.setViewportSize({width,height:844});
  for(const action of responsive){await goSection(action);assert(await m.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page overflow '+width+' '+action);mobileOpenings++}
 }
 assert.equal(mobileOpenings,40,'Every responsive opening must be completed');
 await m.p.setViewportSize({width:1440,height:900});
 console.log('R61_QA05_RESPONSIVE_OPENINGS '+mobileOpenings);
 const r=await profile('reader',readerPassword,{width:390,height:844});await personNumber(r.p,'BROWSER-B').waitFor();
 assert.equal(await personNumber(r.p,'BROWSER-B').count(),1,'One exact authorized employee');
 assert.equal(await personNumber(r.p,'BROWSER-A').count(),0);assert.equal(await personNumber(r.p,'BROWSER-C').count(),0);
 assert.equal(await button(r.p,'Добавить').count(),0);assert.equal(await button(r.p,'Изменить').count(),0);
 await button(r.p,'Меню').click();await r.p.locator('#nav').waitFor();
 assert.equal(await r.p.locator('#nav [data-action=admin]').count(),0);
 assert.equal(await r.p.locator('#nav [data-action="sop.constructor"]').count(),1);
 assert.equal(await r.p.locator('#nav [data-action="sop.read_effective"]').count(),1);
 assert.equal(await r.p.locator('#nav [data-action="frv.read"]').count(),1);
 assert(await r.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'mobile page overflow');
 await r.p.keyboard.press('Escape');
 assert.equal(await r.p.locator('#menu').getAttribute('aria-expanded'),'false');
 assert(await r.p.locator('#menu').evaluate(e=>document.activeElement===e));
 await r.p.locator('#menu').press('Enter');assert.equal(await r.p.locator('#menu').getAttribute('aria-expanded'),'true');
 const blocked=await r.p.evaluate(async()=>{const x=await fetch('/api/lc81/admin');return x.status});assert.equal(blocked,403);
 // QA-01: names of rights alone are insufficient to expose a workspace.
 assert.equal(await r.p.locator('#nav [data-action="audit.history.read"]').count(),0);
 assert.equal(await r.p.locator('#nav [data-action="forms.read"]').count(),0);
 assert.equal(await r.p.locator('#nav [data-action="plan.read"]').count(),1);
 // QA-04: inject one failed read, then open a working section. This tests
 // banner lifecycle without weakening the real server's policy decisions.
 const failUrl='**/api/lc81/resources?action=org.read';
 await r.p.route(failUrl,route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:'QA: отказ предыдущего раздела'})}),{times:1});
 const goReader=async(p,k)=>{
  await p.locator('html:not(.lc81-access-check)').waitFor();
  await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached',timeout:30000});
  if(await p.locator('#menu').isVisible()&&await p.locator('#menu').getAttribute('aria-expanded')!=='true')await button(p,'Меню').click();
  const nav=p.locator('#nav [data-action="'+k+'"]'),group=nav.locator('xpath=ancestor::details');
  if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();
  await nav.click();
  await p.locator('#nav [data-action="'+k+'"][aria-current="page"]').waitFor({state:'attached',timeout:30000});
  await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached',timeout:30000});
 };
 await goReader(r.p,'org.read');await r.p.locator('#status.error').filter({hasText:'QA: отказ предыдущего раздела'}).waitFor();
 await goReader(r.p,'person.read_directory');await personNumber(r.p,'BROWSER-B').waitFor();await r.p.locator('#status.error').waitFor({state:'detached'});
 await r.p.waitForFunction(()=>document.activeElement===document.querySelector('#page-heading h1'));
 assert.equal(await r.p.locator('#menu').getAttribute('aria-expanded'),'false');
 console.log('R61_QA05_MENU_ESCAPE_FOCUS_OK');
 // QA-03: no navigation/reload is needed to invalidate already shown data.
 const second=await r.ctx.newPage();second.on('pageerror',e=>errors.push(e.message));await second.goto(url);
 await personNumber(second,'BROWSER-B').waitFor();
 for(const p of [r.p,second]){
  assert.equal(await personNumber(p,'BROWSER-B').count(),1,'Authorized row must exist before revocation');
  assert.equal(await personNumber(p,'BROWSER-A').count(),0);
  assert.equal(await personNumber(p,'BROWSER-C').count(),0);
 }
 await store.revoke(admin.id,readerGrant.id);
 for(const p of [r.p,second]){
  await p.bringToFront();await personNumber(p,'BROWSER-B').waitFor({state:'detached',timeout:20000});
  await p.locator('#nav [data-action="person.read_directory"]').waitFor({state:'detached'});
  assert.equal(await p.locator('#nav [data-action="sop.constructor"]').count(),1);
 }
 console.log('LC95_RELEASE1B_RESPONSIVE_DIRECTORY_SCOPE_REVOKE_OK');
 await second.close();
 const aa=await profile('admin',adminPassword,{width:1440,height:900});
 await aa.p.getByRole('heading',{name:'Начало работы',exact:true}).waitFor();
 assert(await aa.p.locator('#nav [data-action=admin]').count());
 await aa.p.getByRole('heading',{name:'Настройка центра',exact:true}).waitFor();
 for(const [key,title] of [['admin.enterprise','Календарь предприятия'],['admin.access','Кадровая история и роли'],['admin.storage','Хранение и восстановление'],['admin.roles','Роли и права']]){
  await aa.p.locator('#nav [data-action="'+key+'"]').click();
  await aa.p.locator('#content').getByRole('heading',{name:title,exact:true}).waitFor();
 }
 await aa.p.locator('#nav [data-action=admin]').click();
 await aa.p.locator('#content').getByRole('button',{name:'Создать управляющего',exact:true}).click();
 const firstForm=aa.p.locator('#content form').first();
 await firstForm.locator('[name=employee_code]').fill('QA-UI-MANAGER');
 await firstForm.locator('[name=display_name]').fill('Управляющий из мастера');
 await firstForm.locator('[name=login]').fill('qa-ui-manager');
 assert.equal(await firstForm.locator('[name=access_mode]').inputValue(),'manager');
 await firstForm.locator('[name=generate]').uncheck();
 await firstForm.locator('[name=password]').fill(managerPassword);
 await firstForm.locator('[name=password_confirm]').fill(managerPassword);
 await firstForm.locator('[name=confirmed]').check();
 await button(aa.p,'Создать пользователя').click();
 await aa.p.getByRole('cell',{name:'qa-ui-manager',exact:true}).waitFor();
 const wizardManager=store.authenticate('qa-ui-manager',managerPassword);
 assert(wizardManager?.workspace_actions.includes('center.read'));assert(!wizardManager.admin);
 await aa.p.locator('#nav [data-action="admin.roles"]').click();
 await aa.p.getByRole('heading',{name:'Предустановленные роли TWI',exact:true}).waitFor();
 assert(await aa.p.getByRole('cell',{name:'Внутренний тренер',exact:true}).count()>0);
 assert.equal(await aa.p.getByRole('cell',{name:'Наставник стажировки',exact:true}).count(),0);
 assert.equal(await aa.p.getByRole('cell',{name:'Наставник',exact:true}).count(),0);
 await button(aa.p,'Справочник ролей').click();
 await button(aa.p,'Создать роль').click();
 await aa.p.locator('.lc81-editor input[name=code]').fill('QA-UI-ROLE');
 await aa.p.locator('.lc81-editor input[name=name]').fill('Учебная роль из справочника');
 await button(aa.p,'Сохранить роль').click();
 await aa.p.getByRole('cell',{name:'QA-UI-ROLE',exact:true}).waitFor();
 const adminNav=aa.p.locator('#nav [data-action=admin]'),adminGroup=adminNav.locator('xpath=ancestor::details');
 if(await adminGroup.count()&&!await adminGroup.evaluate(e=>e.open))await adminGroup.locator('summary').click();
 await adminNav.click();
 await aa.p.locator('#content').getByRole('button',{name:'Конструктор СОП',exact:true}).click();
 await aa.p.locator('#content select[name=create_operation]').selectOption('');
 await button(aa.p,'Открыть конструктор').click();
 const blankFrame=await aa.p.locator('#lc81-editor-frame').elementHandle(),blankEditor=await blankFrame.contentFrame();
 await blankEditor.locator('#lc-editor-status').filter({hasText:'Рабочая копия готова'}).waitFor({timeout:40000});
 assert.equal(await blankEditor.locator('#meta-operation').inputValue(),'');
 // The accepted health button is unchanged. All provider calls are mocked;
 // no external service is contacted by CI or by the opaque iframe.
 await blankEditor.locator('#aiTestBtn').click();
 await blankEditor.locator('#aiConnectivityBadge').filter({hasText:'AI: доступен'}).waitFor();
 assert.equal(editorCalls.length,1);assert.equal(editorCalls[0].payload.task,'healthcheck');
 const ask=()=>blankEditor.evaluate(async()=>{try{return {text:await aiAsk('Учебное правило','Учебный текст',{task:'edit_action',model:'yandexgpt-lite',temperature:.2,maxTokens:400})}}catch(e){return {error:e.message}}});
 let pending=ask();
 const consent=aa.p.getByRole('dialog',{name:'Подтверждение запроса ИИ'});
 await consent.waitFor();assert((await consent.textContent()).includes('Учебный текст'));assert.equal(editorCalls.length,1);
 await consent.getByRole('button',{name:'Отмена',exact:true}).click();assert.match((await pending).error,/отменена/);assert.equal(editorCalls.length,1);
 pending=ask();await consent.waitFor();await consent.getByRole('button',{name:'Отправить запрос',exact:true}).click();
 assert.equal((await pending).text,'OK');assert.equal(editorCalls.length,2);assert.equal(editorCalls[1].payload.task,'edit_action');
 // Close the blank working copy via an explicit confirmed action.
 // Existing profile() installs a dismiss handler, so remove it for this one confirmation.
 aa.p.removeAllListeners('dialog');
 aa.p.once('dialog',d=>d.accept());
 await button(aa.p,'Закрыть редактор').click();
 await aa.p.locator('#lc81-library-host').waitFor({state:'detached'});
 aa.p.on('dialog',d=>d.dismiss());
 const firstSource=await makeSop('Учебный шаг новой операции');
 await aa.p.locator('#content input[type=file]').setInputFiles({name:'first-sop.json',mimeType:'application/json',buffer:Buffer.from(firstSource.text)});
 await aa.p.getByRole('heading',{name:'Проверка исходного файла'}).waitFor();
 await aa.p.locator('#lc81-library-host select[name=library_operation]').selectOption('new');
 await aa.p.locator('#lc81-library-host select[name=library_unit]').selectOption(site);
 await aa.p.locator('#lc81-library-host input[name=library_operation_code]').fill('QA-UI-FIRST-OP');
 await aa.p.locator('#lc81-library-host input[name=library_operation_name]').fill('Учебная новая операция');
 await aa.p.locator('#lc81-library-host input[name=library_title]').fill('Учебный СОП');
 await aa.p.locator('#lc81-library-host input[name=library_code]').fill('QA-UI-FIRST-SOP');
 await button(aa.p,'Сохранить новый черновик').click();
 await aa.p.locator('#lc81-library-host').waitFor({state:'detached'});
 assert(store.listResources(admin.id,'operation.read').some(x=>x.code==='QA-UI-FIRST-OP'));
 assert(store.listResources(admin.id,'sop.read_history').some(x=>x.code==='QA-UI-FIRST-SOP'));
 await adminNav.click();
 await aa.p.getByRole('heading',{name:'Настройка центра',exact:true}).waitFor();
 await button(aa.p,'Изменить пароль').click();await aa.p.getByRole('dialog',{name:'Изменение пароля'}).waitFor();await aa.p.getByRole('dialog').getByRole('button',{name:'Отмена',exact:true}).click();
 assert.equal(await aa.p.evaluate(()=>Object.keys(localStorage).length),0);
 const cookie=(await aa.ctx.cookies()).find(x=>x.name==='__Host-lc81');assert(cookie?.httpOnly&&cookie.secure&&cookie.sameSite==='Strict');
 for(const p of [m.p,r.p,aa.p])assert.equal(await p.evaluate(()=>document.querySelector('script[src*="sql"]')!==null),false);
 await store.setState(admin.id,reader.id,'blocked');
 await r.p.reload();await r.p.locator('#login-panel').waitFor();
 assert.equal(await r.p.locator('#workspace').isVisible(),false);

 // PARITY-R1: check every editable work-role profile in the actual HTTPS
 // portal. Unit-tree roles get one local unit; p2 in the other unit is a
 // negative control. Existing scenarios cover the two system roles.
 const allPresets=store.adminData(admin.id).rolePresets;
 const expectedPresetKeys=['employee','trainee','instructor','internal_trainer','line_manager','shift_head','unit_head','hr','change_agent','safety_head','chief_engineer','director','sop_author','observer','instructor_status_registrar','twi_portal_head','reference_admin','access_admin'];
 const registrarPermissions=['org.read','person.read_basic','person.read_directory','operation.read','authorization.read','audit.read','audit.detail','instructor.status.confirm','instructor.status.close'].sort();
 assert.deepEqual(allPresets.map(x=>x.key).sort(),expectedPresetKeys.sort());
 assert(allPresets.every(x=>x.status==='ready'));
 const registrarPreset=allPresets.find(x=>x.key==='instructor_status_registrar');
 assert.equal(registrarPreset.scope,'unit_tree');
 assert.deepEqual([...registrarPreset.permissions].sort(),registrarPermissions);
 for(const p of allPresets){
  if(p.key!=='instructor_status_registrar')assert(!p.permissions.includes('instructor.status.confirm')&&!p.permissions.includes('instructor.status.close'),p.key);
  if(p.key!=='director')assert(!['sop.approval.director','sop.approval.publish','sop.approval.withdraw'].some(k=>p.permissions.includes(k)),p.key);
 }
 console.log('LC95_CLEAN4A_BROWSER_EXACT_PRESET_CATALOGUE_18_OK');
 assert(!allPresets.some(x=>['mentor','internship_mentor'].includes(x.key)));
 console.log('LC95_CLEAN2D1_BROWSER_NO_RETIRED_ROLE_PRESETS_OK');
 assert.deepEqual(allPresets.filter(x=>['reference_admin','access_admin'].includes(x.key)).map(x=>x.key).sort(),['access_admin','reference_admin']);
 // The two enterprise administrative profiles have separate actual browser
 // and HTTP acceptance in lc9-access-browser and lc9-admin-console.
 assert.equal(allPresets.find(x=>x.key==='shift_head').scope,'shift');
 // The exact-shift role has its own real browser fixture with two same-name
 // shifts and a replacement, not a fictional unit-tree grant in this loop.
 const rolePresets=allPresets.filter(x=>!['reference_admin','access_admin','shift_head'].includes(x.key));
 assert.equal(rolePresets.length,15);assert(rolePresets.every(x=>x.status==='ready'));
 const roleResults=[];
 for(const preset of rolePresets){
  const result={role:preset.key,scope:preset.scope,opened:[],failures:[],checks:[]};
  roleResults.push(result);
  let current;
  try{
   const login='parity-'+preset.key.replaceAll('_','-'),password=pass();
   const scopes=preset.scope==='unit_tree'?[{kind:'unit_tree',unit_id:a}]:preset.scope==='assigned'?[{kind:'assigned'},{kind:'self'}]:[{kind:'self'}];
   const saved=await store.provisionAccount(admin.id,{person_id:null,new_person:{employee_code:'PARITY-'+preset.key.toUpperCase(),display_name:'Учебный профиль '+preset.name,unit_id:a},login,password,generate:false,manager:false,access:{role_id:preset.role_id,scopes}});
   current=await profile(login,password,{width:1440,height:900});
   const {p}=current;
   await p.bringToFront();await p.locator('html:not(.lc81-access-check)').waitFor();
   const session=await p.evaluate(async()=>{const r=await fetch('/api/lc81/session',{cache:'no-store'});return {status:r.status,...await r.json()}});
   assert.equal(session.status,200);assert.equal(session.user.person_id,saved.person_id);assert.equal(session.user.admin,false);
   const actions=session.user.workspace_actions,permissions=session.user.permissions;
   if(preset.key==='instructor_status_registrar'){
    assert.deepEqual([...permissions].sort(),registrarPermissions,'Registrar effective permissions');
    result.checks.push('exact registrar permissions; no training, assessment, admission or SOP signature grant');
   }else assert(!permissions.includes('instructor.status.confirm')&&!permissions.includes('instructor.status.close'),preset.key);
   if(preset.key!=='director')assert(!['sop.approval.director','sop.approval.publish','sop.approval.withdraw'].some(k=>permissions.includes(k)),preset.key);
   const navActions=await p.locator('#nav [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action));
   assert.equal(new Set(navActions).size,navActions.length,'Duplicate menu destinations');
   assert.deepEqual([...navActions].sort(),[...actions].sort(),'Menu differs from authorized workspaces');
   for(const action of ['sop.constructor','sop.read_effective','frv.read'])assert(navActions.includes(action),'Shared library missing: '+action);
   for(const action of ['admin','forms.read','audit.history.read','program.read'])assert(!navActions.includes(action),'Unapproved site-wide workspace: '+action);
   assert.equal(await p.locator('#status.error').count(),0,'Landing page failed');
   for(const action of navActions){
    try{
     await p.locator('html:not(.lc81-access-check)').waitFor({timeout:8000});
     const nav=p.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
     if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click({timeout:8000});
     await nav.click({timeout:8000});
     await p.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({timeout:8000});
     await indicator(p,'saved').waitFor({timeout:8000});
     assert(await p.locator('#content').evaluate(e=>e.childElementCount>0),'Empty destination');
     assert.equal(await p.locator('#status.error').count(),0,'Workspace error: '+(await p.locator('#status').textContent()));
     assert(!['program.read','training.enrollment.read','preparation.read','internship.view'].includes(action));
     result.opened.push(action);
    }catch(e){result.failures.push({action,message:String(e.message||e).slice(0,400)})}
   }
   const statuses=await p.evaluate(async({own,foreign})=>{
    const get=async path=>(await fetch('/api/lc81/'+path,{cache:'no-store'})).status;
    return {admin:await get('admin'),forms:await get('forms'),foreignBasic:await get('resources?action=person.read_basic&id='+foreign),foreignDirectory:await get('resources?action=person.read_directory&id='+foreign),foreignCard:await get('person/card?id='+foreign),ownCard:await get('person/card?id='+own)};
   },{own:saved.person_id,foreign:p2});
   assert.equal(statuses.admin,403);assert.equal(statuses.forms,403);
   for(const key of ['foreignBasic','foreignDirectory','foreignCard'])assert.equal(statuses[key],404,key);
   assert.equal(statuses.ownCard,permissions.includes('person.read_card')?200:404,'Own card permission');
   result.checks.push('admin denied','site forms denied','foreign basic/directory/card denied','own card matches permission');
  }catch(e){result.failures.push({action:'profile',message:String(e.message||e).slice(0,600)})}
  finally{if(current){
   await current.p.evaluate(async()=>{await fetch('/api/lc81/logout',{method:'POST',headers:{'Content-Type':'application/json','X-LC81-Request':'1'},body:'{}'})}).catch(()=>{});
   await current.ctx.close();
  }}
 }
 await fs.mkdir('artifacts',{recursive:true});
 await fs.writeFile('artifacts/lc81-role-parity.json',JSON.stringify({kind:'synthetic role workspace regression',profiles:roleResults,notes:'15 non-shift configurable profiles including TWI portal head and external status registrar; the exact-shift and administrative profiles have their dedicated scenarios; bootstrap and site manager covered by existing scenarios. Entry and record checks are not complete business-operation parity.'},null,2)+'\n');
 console.log('LC8.1 role parity '+JSON.stringify({profiles:roleResults.length,opened:roleResults.reduce((n,r)=>n+r.opened.length,0),failed:roleResults.flatMap(r=>r.failures.map(f=>({role:r.role,...f})))}));
 assert.equal(roleResults.flatMap(r=>r.failures).length,0,'Role workspace regression: see lc81-role-parity.json');

 // LC9.5D2 browser acceptance on the real protected server, from a newly
 // created instructor without any old certificate/order/operation authority.
 const annualDay=store.adminData(admin.id).clock.day,annualYear=annualDay.slice(0,4);
 const annualPerson=await createPerson(b,'BROWSER-L1','Учебный инструктор L1');
 await ref('role_assignment',{person_id:annualPerson,role_id:instructorRole,valid_from:annualDay,valid_to:null});
 const annualFilter={year:annualYear,person_id:annualPerson,unit_id:b};
 const annualBefore=store.instructorAnnual(manager.id,1,annualFilter).items[0];
 assert.equal(annualBefore.required,null);assert.equal(annualBefore.actual,null);assert.equal(annualBefore.remaining,null);
 const statusFields={command:'confirm',person_id:annualPerson,valid_from:annualDay,valid_to:null,basis:'QA внешнее подтверждение L1'};
 const annualDesktop=await profile('manager',managerPassword,{width:1440,height:900}),ap=annualDesktop.p;
 const annualOpen=async p=>{
  await goSection('audit.read',p);
  const response=p.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/lc81/quality/annual');
  await button(p,'Годовой контроль L1').click();
  const res=await response;assert.equal(res.status(),200,await res.text());
  await p.getByRole('heading',{name:'Годовой контроль L1',exact:true}).waitFor();await selfReady(p);
  return res.json();
 };
 const initialAnnual=await annualOpen(ap);
 assert(initialAnnual.items.some(q=>q.person_id===annualPerson&&q.required===null));
 assert(!initialAnnual.people.some(q=>q.id===annualPerson));
 assert.equal(await ap.getByText('Подтвердить внешний статус инструктора',{exact:true}).count(),0);
 const refused=await ap.evaluate(async f=>{const r=await fetch('/api/lc81/quality/instructor-status',{method:'POST',headers:{'Content-Type':'application/json','X-LC81-Request':'1'},body:JSON.stringify(f)});return r.status},statusFields);
 assert.equal(refused,403);
 await annualDesktop.ctx.close();
 const annualStatusRole=await ref('business_role',{code:'QA-ANNUAL-STATUS',name:'QA внешние статусы'});
 const annualStatusAssignment=await ref('role_assignment',{person_id:p1,role_id:annualStatusRole,valid_from:annualDay,valid_to:null});
 await store.setPolicy(admin.id,{role_id:annualStatusRole,revision:0,permissions:['instructor.status.confirm','instructor.status.close']});
 const annualStatusGrant=await store.grant(admin.id,{account_id:manager.id,assignment_id:annualStatusAssignment,scope:{kind:'unit_tree',unit_id:site},valid_to:null});
 const annualEditor=await profile('manager',managerPassword,{width:1440,height:900}),ae=annualEditor.p;
 const eligibleAnnual=await annualOpen(ae);
 assert(eligibleAnnual.people.some(q=>q.id===annualPerson));
 await ae.getByText('Подтвердить внешний статус инструктора',{exact:true}).click();
 await ae.locator('#content select[name=person_id]').selectOption(annualPerson);
 await ae.locator('#content input[name=basis]').fill(statusFields.basis);
 const statusPost=ae.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quality/instructor-status'));
 await button(ae,'Подтвердить').click();
 const statusRes=await statusPost;assert.equal(statusRes.status(),200,await statusRes.text());
 const annualReceipt=await statusRes.json();await selfReady(ae);
 const annualLabel='0 из 3 · осталось 3 · Осталось до конца года';
 await ae.getByText(annualLabel,{exact:true}).waitFor();
 const annualFact=store.instructorAnnual(manager.id,1,annualFilter).items[0];
 assert.deepEqual([annualFact.required,annualFact.actual,annualFact.remaining],[3,0,3]);
 assert.equal(annualFact.confirmations[0].id,annualReceipt.id);
 assert.equal(annualFact.observations.length,0);
 // The annual status must not silently create a legacy document or an
 // operation authority. Read the persisted test checkpoint, not a retired API.
 {const checkpoint=await fs.readFile(path.join(root,'store','secure.lc81')),db=openDb(SQL,new Uint8Array(checkpoint.subarray('LC81QA1\n'.length+65)),{upgrade:false});
  try{for(const table of ['mentor_credential','mentor_appointment','mentor_authorization'])assert.equal(one(db,'SELECT count(*) n FROM '+table+' WHERE person_id=?',[annualPerson]).n,0,table)}finally{db.close()}
 }
 await ae.screenshot({path:'artifacts/lc95d-annual-desktop.png',fullPage:true});
 // Open the same source through the operational dashboard.
 await goSection('center.read',ae);
 const annualSummaryButton=ae.locator('#content tbody tr').filter({has:ae.locator('td[data-label="Инструктор"] button').filter({hasText:/^Учебный инструктор L1$/})}).getByRole('button',{name:'Учебный инструктор L1',exact:true});
 await annualSummaryButton.waitFor({state:'visible'});
 const dashboardSource=ae.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/lc81/quality/annual'&&u.searchParams.get('person_id')===annualPerson});
 await annualSummaryButton.click();const dashboardRes=await dashboardSource;assert.equal(dashboardRes.status(),200,await dashboardRes.text());
 assert.equal((await dashboardRes.json()).items[0].confirmations[0].id,annualReceipt.id);
 await ae.getByText(annualLabel,{exact:true}).waitFor();await selfReady(ae);
 await annualEditor.ctx.close();
 // Mobile calendar drilldown opens the same person/year, without relying
 // on CSS-generated accessible cell labels (the QA2 regression).
 const annualMobile=await profile('manager',managerPassword,{width:390,height:844}),amob=annualMobile.p;
 const mobileAnnual=await annualOpen(amob);
 assert(mobileAnnual.items.some(q=>q.person_id===annualPerson&&q.confirmations[0]?.id===annualReceipt.id));
 await amob.getByText(annualLabel,{exact:true}).waitFor();
 await goSection('calendar.read',amob);
 await amob.locator('#content input[name=month]').fill(annualYear+'-12');
 const calendarReply=amob.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/lc81/calendar/view'&&u.searchParams.get('mode')==='calendar'&&u.searchParams.get('from')===annualYear+'-12-01'});
 await button(amob,'Обновить').click();
 const cr=await calendarReply;assert.equal(cr.status(),200,await cr.text());
 const calendarData=await cr.json(),annualEvent=calendarData.items.filter(q=>q.route?.type==='annual_l1'&&q.route.id===annualPerson);
 assert.equal(annualEvent.length,1);assert.equal(annualEvent[0].date,annualYear+'-12-31');assert.equal(annualEvent[0].route.year,annualYear);
 const annualCalendarRow=amob.locator('#content tbody tr').filter({has:amob.locator('td[data-label="Содержание"] > span').filter({hasText:/^Учебный инструктор L1$/})}).filter({has:amob.locator('td[data-label="Вид"] > span').filter({hasText:/^Годовой контроль L1$/})});
 await annualCalendarRow.first().waitFor({state:'visible'});assert.equal(await annualCalendarRow.count(),1);
 const calendarSource=amob.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/lc81/quality/annual'&&u.searchParams.get('person_id')===annualPerson});
 await annualCalendarRow.getByRole('button',{name:'Годовой контроль L1',exact:true}).click();
 const csr=await calendarSource;assert.equal(csr.status(),200,await csr.text());
 assert.equal((await csr.json()).items[0].confirmations[0].id,annualReceipt.id);
 await amob.getByText(annualLabel,{exact:true}).waitFor();await selfReady(amob);
 const annualDownload=amob.waitForEvent('download');await button(amob,'Выгрузить годовой контроль XLSX').click();
 const annualDoc=await annualDownload;assert.equal(annualDoc.suggestedFilename(),'TWI-03-L1-ANNUAL-'+annualYear+'.xlsx');
 const annualBook=new X.Workbook();await annualBook.xlsx.load(await fs.readFile(await annualDoc.path()));
 const annualSheet=annualBook.getWorksheet('Годовой контроль');assert.equal(annualSheet.rowCount,2);
 assert.equal(annualSheet.getCell('C2').value,annualPerson);assert.deepEqual(annualSheet.getRow(2).values.slice(4,7),[3,0,3]);
 assert.equal(annualBook.getWorksheet('Внешние подтверждения').getCell('C2').value,annualReceipt.id);
 await amob.screenshot({path:'artifacts/lc95d-annual-mobile.png',fullPage:true});
 await amob.getByText('Закрыть период текущей датой (включительно)',{exact:true}).click();
 await amob.locator('#content input[name=reason]').fill('QA закрытие с телефона');
 const statusClose=amob.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/quality/instructor-status'));
 await button(amob,'Закрыть').click();
 const closeResponse=await statusClose;assert.equal(closeResponse.status(),200,await closeResponse.text());await selfReady(amob);
 await amob.getByText(/Закрыто: QA закрытие с телефона/).waitFor();
 const closedAnnual=store.instructorAnnual(manager.id,1,annualFilter).items[0];
 assert.equal(closedAnnual.confirmations[0].id,annualReceipt.id);assert.equal(closedAnnual.confirmations[0].rev,2);assert.equal(closedAnnual.confirmations[0].closure_reason,'QA закрытие с телефона');
 assert.deepEqual([closedAnnual.required,closedAnnual.actual,closedAnnual.remaining],[3,0,3]);
 assert.equal(await amob.getByText('Закрыть период текущей датой (включительно)',{exact:true}).count(),0);
 await annualMobile.ctx.close();await store.revoke(admin.id,annualStatusGrant.id);
 console.log('LC95D2_BROWSER_DESKTOP_MOBILE_STATUS_DASHBOARD_CALENDAR_XLSX_CLOSE_NO_LEGACY_DOCS_OK');
 assert.deepEqual(errors,[]);
 await fs.mkdir('artifacts',{recursive:true});
 await m.p.bringToFront();await m.p.locator('html:not(.lc81-access-check)').waitFor();
 await m.p.screenshot({path:'artifacts/lc81-manager.png',fullPage:true});
 await aa.p.bringToFront();await aa.p.locator('html:not(.lc81-access-check)').waitFor();
 await aa.p.screenshot({path:'artifacts/lc81-admin.png',fullPage:true});
 console.log('LC8.1 HTTPS browser: corporate shell, scoped UI edits, dirty guard, mobile and revocation PASS');
}finally{
 await browser?.close();await close(proxy);await close(server);await store?.close();await fs.rm(root,{recursive:true,force:true});
}
