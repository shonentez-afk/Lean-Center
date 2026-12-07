// Desktop read + mobile submit on the SAME genuinely new protected DB.
// Real TLS origin and UI logins; no injected sessions or database writes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {assertNativeMatrixWorkbook,matrixCellText} from './lc9-matrix-export-check.mjs';
import {assertNativeEffectWorkbook} from './lc9-effect-export-check.mjs';
import {assertNativeSopEvaluationWorkbook} from './lc9-sop-evaluation-export-check.mjs';
import {inspectReleaseNavigation as inspectReleaseNavigationMatrix} from './lc9-release-navigation.mjs';
import {sopTabs,personTabs,inspectCardTabs,captureReleaseCard} from './lc9-release-cards.mjs';
// Check both the canonical server date and its exact visible LC9 format.
// Shared by personal plan, calendar and the independent task registry.
async function assertTaskDeadline(card,task){
 assert(/^\d{4}-\d{2}-\d{2}$/.test(task.due_on),'Canonical task deadline');
 const due=card.locator('time[data-task-due]');
 assert.equal(await due.count(),1,'One task deadline');
 assert.equal(await due.getAttribute('datetime'),task.due_on);
 assert.equal(await due.innerText(),task.due_on.split('-').reverse().join('.'));
 assert(await due.isVisible(),'Task deadline is visible');
}
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
const specs={
 practical:{label:'Практическая оценка',heading:'Назначенная практическая оценка',trigger:'Провести назначенную практическую оценку',options:'quality/planned-practical',submit:'quality/planned-practical/submit'},
 audit:{label:'Аудит первого уровня',heading:'Аудит первого уровня',trigger:'Провести аудит первого уровня',options:'quality/planned-audit',submit:'quality/planned-audit/submit'},
 self:{label:'Самооценка TWI',heading:'Самооценка TWI',trigger:null,options:'quality/self-plan',submit:'quality/self-plan/submit'}
};
export async function createNativeWorkBrowser(root,getServer,fixtureSecret=secret=>secret){
 const key=path.join(root,'native-work-key.pem'),cert=path.join(root,'native-work-cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
 const proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{
  const port=getServer()?.address()?.port;
  if(!port){res.writeHead(503);res.end();return}
  const up=http.request({hostname:'127.0.0.1',port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
  up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up);
 });
 await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
 let browser;
 try{browser=await chromium.launch({headless:true})}catch(e){await close(proxy);throw e}
 const origin='https://127.0.0.1:'+proxy.address().port;
 const wait=(page,endpoint,method='GET',query={})=>page.waitForResponse(r=>{const u=new URL(r.url());return r.request().method()===method&&u.pathname==='/api/lc81/'+endpoint&&Object.entries(query).every(([k,v])=>u.searchParams.get(k)===v)});
 const checked=async res=>{assert.equal(res.status(),200,await res.text());return res.json()};
 // APIRequestContext may encounter a transient TLS socket reset in the
 // test proxy. Retry ONLY a transport reset on a read, once; never retry a
 // write, a failing HTTP status, a UI action or a failed business assertion.
 async function qaRead(request,url){
  try{return await request.get(url)}
  catch(e){
   if(!/apiRequestContext\.get:.*\bECONNRESET\b/.test(String(e?.message||e)))throw e;
   console.warn('LC9_QA_READ_TRANSPORT_RETRY_ONCE',new URL(url).pathname);
   return request.get(url);
  }
 }
 const ready=async page=>{await page.locator('html:not(.lc81-access-check)').waitFor();await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'})};
 const field=(root,name)=>root.locator('[name="'+name+'"]');
 // Save only explicit synthetic browser evidence, never cookies, tokens,
 // private reference documents, the checkpoint or debug/session storage.
 const evidenceDir=process.env.LC9_QA_EVIDENCE_DIR;
 async function evidenceScreenshot(page,name){
  if(!evidenceDir)return;
  await fs.mkdir(evidenceDir,{recursive:true});
  await page.screenshot({path:path.join(evidenceDir,name+'.png'),fullPage:true,animations:'disabled'});
 }
 async function evidenceElement(locator,name){
  if(!evidenceDir)return;
  await fs.mkdir(evidenceDir,{recursive:true});
  await locator.screenshot({path:path.join(evidenceDir,name+'.png'),animations:'disabled'});
 }
 async function evidenceWorkbook(download,name){
  if(!evidenceDir)return;
  await fs.mkdir(evidenceDir,{recursive:true});
  await download.saveAs(path.join(evidenceDir,name+'.xlsx'));
 }
 // Follow the normal catalog entry, never invoke internal UI functions or
 // inject session state. Verify the selected exact effective revision.
 async function inspectCatalogCard(page,revisionId,tag){
  const nav=page.locator('#nav [data-action="sop.read_effective"]'),content=page.locator('#content');
  if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
  await openSection(nav);
  const loaded=wait(page,'resources','GET',{action:'sop.read_effective'});await nav.click();
  const catalog=await checked(await loaded);await ready(page);
  const r=catalog.items.find(x=>(x.revision_id??x.id)===revisionId);assert(r,'Expected effective SOP is not in this role catalog');
  // Mobile record cards include the CSS field label in the accessible
  // cell name (e.g. "Код LC9-..."). Match the exact data value in its
  // declared column, not the presentation-dependent accessible name.
  const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Код"]').filter({has:page.getByText(r.code,{exact:true})})});
  await row.first().waitFor({state:'visible'});
  assert.equal(await row.count(),1,'One current catalog row per SOP');
  const opened=wait(page,'library/current-card','GET',{document_id:r.document_id});
  await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
  const d=await checked(await opened);
  assert.equal(d.revision.revision_id,revisionId);
  assert.equal(d.revision.state,'effective');
  const root=content.getByRole('heading',{name:'Карточка СОП · '+r.code+' · v'+d.revision.version_no,exact:true}).locator('xpath=..');
  await root.waitFor();await ready(page);
  await inspectCardTabs({page,root,expected:sopTabs(d),ready,evidenceDir,tag:'sop-'+tag+'-'+page.viewportSize().width});
  // A read-only tab sweep must preserve the exact live card revision.
  const again=await checked(await qaRead(page.request,origin+'/api/lc81/library/current-card?document_id='+encodeURIComponent(r.document_id)));
  assert.equal(again.revision.revision_id,revisionId);
 }
 const openSection=async block=>{
  const section=block.locator('xpath=ancestor::details[1]');
  if(await section.count()&&!await section.evaluate(e=>e.open))await section.locator('summary').click();
 };
 // Resolve the documented visible entry or its authorized contextual link.
 async function nativeRoute(page,action){
  const showMenu=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
  await showMenu();
  const nav=page.locator('#nav [data-action="'+action+'"]');
  if(await nav.count()){await openSection(nav);return nav}
  const parents={'task.read':'plan.read','sop.read_history':'sop.constructor','sop.approvals':'sop.constructor','lc9.access.request':'org.read','workplace.read':'org.read','profession.read':'org.read','position.read':'org.read','shift.read':'org.read','sop.evaluation.read':'audit.read','metrics.read':'analytics.read'};
  const parent=parents[action];assert(parent,'Missing visible or contextual route: '+action);
  const entry=page.locator('#nav [data-action="'+parent+'"]');await openSection(entry);await entry.click();await ready(page);
  const contextual=page.locator('#content [data-context-action="'+action+'"]');await contextual.waitFor();return contextual;
 }
 // Select an exact server-projected personal plan item and its action.
 async function selectPlanItem(content,item,tab='Поручения'){
  const plan=content.locator('.lcux-plan');await plan.waitFor({state:'visible'});
  const tabButton=plan.locator('.lcux-tabs').getByRole('button',{name:new RegExp('^'+tab+' · [0-9]+$')});
  await tabButton.click();assert.equal(await tabButton.getAttribute('aria-pressed'),'true');
  const row=plan.locator('.lcux-queue .lcux-row[data-key="'+item.key+'"]');
  await row.waitFor({state:'visible'});assert.equal(await row.count(),1,'One exact plan key '+item.key);
  assert.equal(await row.locator('strong').innerText(),item.title);
  await row.locator('button.lcux-row-info').click();
  const summary=plan.locator('.lcux-detail .lcux-summary');
  await summary.getByRole('heading',{name:item.title,exact:true}).waitFor();
  assert.equal(await plan.locator('.lcux-queue .lcux-row[data-selected="1"]').getAttribute('data-key'),item.key);
  return summary;
 }
 async function run({kind,login,password,id,day,packet},mode,mobile){
  const spec=specs[kind],ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);
   await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();
   await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
   const action=mode==='plan'?'plan.read':'calendar.read',nav=page.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   const v=wait(page,'calendar/view','GET',{mode});await nav.click();const view=await checked(await v);
   const item=view.items.filter(x=>x.key==='schedule:'+id);
   assert.equal(item.length,1,kind+' '+mode);assert.deepEqual(item[0].route,{type:'schedule',id});assert(item[0].pending);assert.equal(item[0].type,spec.label);
   const content=page.locator('#content');
   await content.getByRole('heading',{name:mode==='plan'?'Мой план работы':'Календарь · '+day.slice(0,7),exact:true}).waitFor();await ready(page);
   let opened;
   if(mode==='plan'){
    const selected=item[0],primary=kind==='audit'?'plan-audit':kind==='practical'?'plan-practical':null;
    const direct=primary!==null&&selected.primary_action===primary;
    if(selected.primary_action)assert.equal(selected.primary_action,primary);
    const label=direct?(kind==='audit'?'Заполнить аудит':'Заполнить оценку'):'Открыть событие';
    const open=async summary=>{
     const action=summary.locator('button.lcux-open');assert.equal(await action.innerText(),label);
     const refresh=wait(page,'calendar/view','GET',{mode,from:view.from,to:view.to}),detail=wait(page,'calendar/detail','GET',{id}),options=direct||kind==='self'?wait(page,spec.options,'GET',{id}):null;
     await action.click();
     const f=await checked(await refresh),d=await checked(await detail);assert(f.items.some(x=>x.key===selected.key&&x.route?.id===id&&x.pending));assert.equal(d.id,id);
     await content.locator('.lcux-full-record .lcux-record').waitFor({state:'visible'});
     if(options)return checked(await options);
     const response=wait(page,spec.options,'GET',{id});await content.getByRole('button',{name:spec.trigger,exact:true}).click();return checked(await response);
    };
    opened=await open(await selectPlanItem(content,selected));
    if(kind==='practical'&&!mobile){
     await content.getByRole('button',{name:'← Назад к поручению',exact:true}).click();
     const preview=content.locator('.lcux-summary');await preview.getByRole('heading',{name:selected.title,exact:true}).waitFor();
     opened=await open(preview);
    }
    console.log('LC9_NATIVE_MYPLAN_TWO_PANEL_SOURCE_AND_FORM_OK',kind,page.viewportSize().width);
   }else{
    let row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Вид"] > span').filter({hasText:new RegExp('^'+spec.label+'
    await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1,kind+' rendered row in '+mode);
    const refresh=wait(page,'calendar/view','GET',{mode}),detail=wait(page,'calendar/detail','GET',{id}),options=kind==='self'?wait(page,spec.options,'GET',{id}):null;
    await row.getByRole('button',{name:'Открыть событие',exact:true}).click();
    const fresh=await checked(await refresh);assert(fresh.items.some(x=>x.key==='schedule:'+id&&x.route?.id===id));
    const d=await checked(await detail);assert.equal(d.id,id);
    await content.locator('[data-lc9-linked-record]').waitFor();
    if(kind==='self')opened=await checked(await options);
    else{
     const w=wait(page,spec.options,'GET',{id});await content.getByRole('button',{name:spec.trigger,exact:true}).click();opened=await checked(await w);
    }
   }
   console.log('LC95_CLEAN4D2D2_NATIVE_CALENDAR_SOURCE_RECHECK_OK',kind,mode,page.viewportSize().width);
   assert.equal(kind==='self'?opened.id:opened.plan.id,id);
   await content.getByRole('heading',{name:spec.heading,exact:true}).waitFor();
   const count=kind==='practical'?11:kind==='audit'?20:16;
   const selector=kind==='practical'?'select[name^="answer_"]':kind==='audit'?'fieldset[data-lc95-audit-question]':'fieldset[data-lc95-self-question]';
   assert.equal(await content.locator(selector).count(),count);
   if(kind==='practical')assert.equal(await content.locator('[name="level"],[name="decision"],[name="valid_until"]').count(),0);
   if(kind==='audit'){
    assert.equal(opened.lc9,true);
    assert.equal(opened.draft_revision,packet.expected_draft_revision);
    const questions=content.locator(selector);
    for(const block of await questions.all()){
     assert.deepEqual(await block.locator('input[type="radio"]').evaluateAll(ns=>ns.map(n=>n.value)),['1','0']);
     assert.equal(await block.locator('input[type="hidden"][name^="note_"]').count(),1);
     assert.equal(await block.locator('[name^="note_"]:visible').count(),0);
    }
    assert.equal(await content.getByRole('button',{name:'Исключение',exact:true}).count(),0);
    assert.equal(await content.locator('textarea[name="feedback"]:visible').count(),0);
    assert((await content.innerText()).includes('не задавайте вопросов и не подсказывайте'));
    assert(!Object.hasOwn(opened.assignment,'sessions'));assert.equal(opened.lesson.session_id,packet.audit.session_id);
    const lesson=content.locator('[data-audit-lesson="'+opened.lesson.id+'"][data-audit-session]');
    assert.equal(await lesson.count(),1);assert.equal(await lesson.getAttribute('data-audit-session'),packet.audit.session_id);
    assert.equal(await lesson.getAttribute('data-audit-sop-revision'),opened.lesson.sop.revision_id);
    assert((await lesson.innerText()).includes(opened.lesson.instructor));assert((await lesson.innerText()).includes(opened.lesson.sop.code));
    assert.equal(await content.locator('[name="session_id"],[name="lesson_id"]').count(),0);
    assert(!['sticky','fixed'].includes(await content.locator('[data-lc9-audit-actions]').evaluate(x=>getComputedStyle(x).position)));
    console.log('LC95_RELEASE5A_R3_AUDIT_STAGE_LABELS_AND_INLINE_ACTIONS_OK',page.viewportSize().width);
   }
   if(kind==='self')assert.equal(opened.rev,packet.expected_revision);
   console.log('LC95_NATIVE_BROWSER_FORM_OK',kind,mode,page.viewportSize().width,id);
   // Save the actual authorized form BEFORE entering responses. The
   // existing submit and exact persisted packet assertions stay intact.
   if((!mobile&&mode==='plan')||(mobile&&mode==='calendar')){
    await ready(page);
    const formRoot=content.getByRole('heading',{name:spec.heading,exact:true}).locator('xpath=..');
    await captureReleaseCard(page,formRoot,evidenceDir,'form-'+kind+'-'+page.viewportSize().width);
   }
   if(!mobile){
    if(kind==='audit'){
     const auditNav=await nativeRoute(page,'audit.read');const loaded=wait(page,'resources','GET',{action:'audit.read'});await auditNav.click();await checked(await loaded);await ready(page);
     const listed=wait(page,'quality/planned-audits');await content.getByRole('button',{name:'Запланировано',exact:true}).click();const list=await checked(await listed);await ready(page);
     const entry=list.items.find(x=>x.id===id);assert(entry?.can_conduct);assert.equal(entry.lesson.id,opened.lesson.id);
     const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Источник"]').filter({has:page.getByText(entry.title,{exact:true})})}).filter({has:page.locator('td[data-label="Срок"]').filter({has:page.getByText(entry.date,{exact:true})})});
     assert.equal(await row.count(),1);const response=wait(page,'quality/planned-audit','GET',{id});await row.getByRole('button',{name:'Провести аудит',exact:true}).click();const actual=await checked(await response);await ready(page);
     assert.deepEqual(actual.lesson,opened.lesson);assert.equal(actual.plan.id,id);assert.deepEqual(actual.draft,opened.draft);assert.equal(await content.locator('[name="session_id"],[name="lesson_id"]').count(),0);assert.equal(await content.locator('[data-audit-lesson="'+opened.lesson.id+'"][data-audit-session="'+packet.audit.session_id+'"]').count(),1);
     await captureReleaseCard(page,content.getByRole('heading',{name:spec.heading,exact:true}).locator('xpath=..'),evidenceDir,'audit-bound-registry-'+page.viewportSize().width);
     console.log('LC9_L1_SAME_LESSON_FROM_REGISTRY_AND_MYPLAN_OK');
    }
    assert.deepEqual(errors,[]);return null
   }
   const primary=kind==='practical'?'Записать оценку и завершить назначение':kind==='audit'?'Проверить наблюдения':'Проверить и отправить';
   const form=content.locator('form').filter({has:page.getByRole('button',{name:primary,exact:true})});
   if(kind==='practical'){
    await field(form,'assessed_on').fill(packet.practical.assessed_on);
    for(const [i,x] of packet.practical.responses.entries()){
     await field(form,'answer_'+i).selectOption(String(x.value));if(x.note)await field(form,'note_'+i).fill(x.note);
    }
    await field(form,'conclusion').selectOption(packet.practical.conclusion);await field(form,'feedback').fill(packet.practical.feedback);
   }else if(kind==='audit'){
    assert.equal(await form.count(),1);
    assert.equal(await form.locator('[name="session_id"],[name="lesson_id"]').count(),0);assert.equal(opened.lesson.session_id,packet.audit.session_id);
    await field(form,'observed_on').fill(packet.audit.observed_on);
    // The existing draft is incomplete. Native review must refuse to
    // register an unobserved criterion rather than invent a binary mark.
    await form.getByRole('button',{name:primary,exact:true}).click();
    await content.getByText('Проверьте занятие и дату. Остались без отметки критерии:',{exact:false}).waitFor();
    const issues=content.locator('[data-lc9-audit-review] .ux-issues');await issues.waitFor();assert(await issues.evaluate(n=>n===document.activeElement));
    const missing=await form.locator('fieldset[data-lc95-audit-question]').evaluateAll(xs=>xs.flatMap((f,i)=>f.querySelector('input[type=radio]:checked')?[]:[i+1]));
    assert.equal(await issues.getAttribute('data-missing-count'),String(missing.length));
    assert.deepEqual(await issues.locator('ul button').allTextContents(),missing.map(i=>'К критерию '+i));
    if(missing.length){const prior=await form.locator('input[type=radio]:checked').evaluateAll(xs=>xs.map(n=>[n.name,n.value]));await issues.getByRole('button',{name:'К критерию '+missing[0],exact:true}).click();assert.equal(await page.evaluate(()=>document.activeElement?.name),'answer_'+(missing[0]-1));assert.deepEqual(await form.locator('input[type=radio]:checked').evaluateAll(xs=>xs.map(n=>[n.name,n.value])),prior)}
    assert.equal(await content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).count(),0);
    assert.equal(await field(form,'feedback').isVisible(),false);
    for(const [i,x] of packet.audit.responses.entries()){
     assert([0,1].includes(x.value));
     const block=content.locator(selector).nth(i);await openSection(block);
     await block.locator('input[type="radio"][name="answer_'+i+'"][value="'+x.value+'"]').check();
     const legacyNote=field(block,'note_'+i);assert.equal(await legacyNote.getAttribute('type'),'hidden');
     assert.equal(await legacyNote.inputValue(),x.note,'Retain old note without exposing its edit control');
    }
    await form.getByRole('button',{name:primary,exact:true}).click();
    const review=content.locator('[data-lc9-audit-review="1"]');
    await review.getByRole('heading',{name:'Рекомендации по развитию инструктора',exact:true}).waitFor();
    const deviations=packet.audit.responses.flatMap((r,i)=>r.value===0?[i]:[]);
    assert.equal(await review.locator('.audit-recommendations li').count(),deviations.length);
    for(const [j,i] of deviations.entries()){
     const item=review.locator('.audit-recommendations li').nth(j),q=opened.method.criteria[i];
     assert((await item.innerText()).includes(q.question));
     assert.equal(await item.locator('p').innerText(),q.recommendation);
    }
    const feedback=field(form,'feedback');await feedback.waitFor({state:'visible'});
    assert.equal(await feedback.evaluate(e=>e.tagName),'TEXTAREA');
    await review.getByRole('button',{name:'Заменить вывод автотекстом',exact:true}).click();
    assert((await feedback.inputValue()).includes('Критерий 1: '+opened.method.criteria[0].recommendation));
    await feedback.fill(packet.audit.feedback);
    console.log('LC9_NATIVE_L1_OBSERVATION_RECOMMENDATIONS_AND_EDITABLE_CONCLUSION_OK',page.viewportSize().width);
    // Reproduce the important edge case: all form fields are already saved.
    const draftResponse=wait(page,'quality/planned-audit/draft','POST');
    await form.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
    const draftReply=await draftResponse;
    assert.deepEqual(draftReply.request().postDataJSON().audit,packet.audit);
    const fullDraft=await checked(draftReply);await ready(page);
    assert.equal(fullDraft.rev,packet.expected_draft_revision+1);
    assert.equal(await form.evaluate(f=>f.lcIsDirty()),false);
   }else{
    for(const [i,x] of packet.responses.entries()){
     const block=content.locator(selector).nth(i);await openSection(block);
     await block.locator('input[type="radio"][name="self_answer_'+i+'"][value="'+x.value+'"]').check();
     if(x.note)await field(block,'self_note_'+i).fill(x.note);
    }
   }
   let accepted=kind==='practical'?wait(page,spec.submit,'POST'):null;
   await form.getByRole('button',{name:primary,exact:true}).click();
   let firstPacket=null,committed=null,attempts=0;
   if(kind==='audit'){
    const pattern='**/api/lc81/quality/planned-audit/submit';
    await page.route(pattern,async route=>{
     attempts++;const body=route.request().postDataJSON();
     if(!firstPacket)firstPacket=body;else assert.deepEqual(body,firstPacket);
     if(attempts===1){await route.abort('failed');return}
     if(attempts===2){const r=await route.fetch({timeout:60000});assert.equal(r.status(),200);committed=await r.json();await route.abort('failed');return}
     await route.continue();
    });
    await content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).click();
    await content.locator('[data-lc9-audit-uncertain="1"]').waitFor();await ready(page);
    const readback=async()=>checked(await qaRead(page.request,origin+'/api/lc81/calendar/detail?id='+encodeURIComponent(id)));
    assert.equal((await readback()).state,'planned');assert.equal(await field(form,'feedback').inputValue(),packet.audit.feedback);
    assert(await field(form,'feedback').isDisabled());
    assert.equal(await form.evaluate(f=>f.lcIsDirty()),true,'Pending receipt must protect an otherwise saved draft');
    assert.equal(await page.locator('#save-indicator').innerText(),'Результат отправки аудита не подтверждён');
    const leave=page.waitForEvent('dialog');
    await content.getByRole('button',{name:'← Назад к плану',exact:true}).click();
    const warning=await leave;assert.match(warning.message(),/точный запрос для безопасного повтора/);
    await content.locator('[data-lc9-audit-uncertain="1"]').waitFor();await ready(page);
    console.log('LC95_RELEASE5A_R2_PENDING_RECEIPT_GUARDS_SAVED_DRAFT_OK');
    await content.getByRole('button',{name:'Повторить отправку',exact:true}).click();
    await content.locator('[data-lc9-audit-uncertain="2"]').waitFor();await ready(page);
    const stored=await readback();assert.equal(stored.state,'done');assert.equal(stored.fact.id,committed.audit_id);
    assert.equal(await field(form,'feedback').inputValue(),packet.audit.feedback);
    assert.equal(await page.locator('#save-indicator').innerText(),'Результат отправки аудита не подтверждён');
    accepted=wait(page,spec.submit,'POST');await content.getByRole('button',{name:'Повторить отправку',exact:true}).click();
   }else if(kind==='self'){
    accepted=wait(page,spec.submit,'POST');await content.getByRole('button',{name:'Подтвердить отправку',exact:true}).click();
   }
   const response=await accepted,result=await checked(response),submitted=response.request().postDataJSON();
   if(kind==='audit'){assert.equal(attempts,3);assert.deepEqual(submitted,firstPacket);assert.equal(result.audit_id,committed.audit_id);assert.equal(result.duplicate,true);console.log('LC95_RELEASE5A_R2_AUDIT_LOST_REQUEST_AND_RESPONSE_RETRY_OK')}
   assert.equal(result.id,id);assert.equal(result.state,kind==='self'?'submitted':'done');
   assert.deepEqual(kind==='audit'?submitted.audit:kind==='self'?submitted.responses:submitted.practical,kind==='audit'?packet.audit:kind==='self'?packet.responses:packet.practical);
   assert.deepEqual(errors,[]);
   console.log('LC95_NATIVE_BROWSER_MOBILE_SUBMIT_OK',kind,id);
   return {packet:submitted,result};
  }finally{await ctx.close()}
 }
 // RELEASE-1B: the completed facts must remain reachable through their
 // exact live source rows, not just exist in the database or menu.
 async function inspectRegisteredDashboardCards(page,{grantId,day,trainingId,practicalId,auditId,practicalPacket}){
  const content=page.locator('#content'),width=page.viewportSize().width;
  const cases=[
   {section:'training',type:'training',id:trainingId,endpoint:'training/detail',query:{id:trainingId},label:'Открыть обучение'},
   {section:'practical',type:'assessment',id:practicalId,endpoint:'assessment/detail',query:{id:practicalId},label:'Открыть оценку'},
   {section:'audit',type:'audit',id:auditId,endpoint:'quality/detail',query:{kind:'audit',id:auditId},label:'Открыть аудит'}
  ];
  for(const x of cases){
   const scope={grant_id:grantId,section:x.section,status:'fact',person_id:'',offset:'0',unit_id:'',from:day.slice(0,7)+'-01',to:day};
   const [source]=await Promise.all([wait(page,'center/role-evidence','GET',scope),content.locator('[data-lc9-role-section="'+x.section+'"] [data-lc9-role-status="fact"]').click()]);
   const e=await checked(source);await ready(page);
   const item=e.items.find(v=>v.route?.type===x.type&&v.route.id===x.id);assert(item,'Missing exact registered '+x.section+' fact');
   const row=content.locator('[data-lc9-role-evidence="'+x.section+'"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+item.key+'"]')});
   await row.first().waitFor({state:'visible'});
   assert.equal(await row.count(),1);
   const [refresh,response]=await Promise.all([wait(page,'center/role-evidence','GET',scope),wait(page,x.endpoint,'GET',x.query),row.getByRole('button',{name:x.label,exact:true}).click()]);
   assert((await checked(refresh)).items.some(v=>v.key===item.key&&v.route?.type===x.type&&v.route.id===x.id));
   const d=await checked(response);assert.equal(d.id,x.id);
   const card=content.locator('[data-lc9-linked-record] > section.panel');await card.waitFor();await ready(page);
   const tables=card.locator(':scope > .lc81-rows');
   if(x.type==='training'){
    assert.equal(d.state,'completed');assert.equal(d.complete,true);assert.equal(d.participation.pending.length,0);
    assert.equal(await card.getByRole('heading',{name:'Карточка обучения · '+d.trainee,exact:true}).count(),1);
    assert.equal(await tables.nth(0).locator('tbody tr').count(),d.stages.length);
    assert.equal(await tables.nth(1).locator('tbody tr').count(),d.facts.length);
    assert.equal(await tables.nth(2).locator('tbody tr').count(),d.verification.length);
    assert((await card.innerText()).includes('Квалификация: '+d.qualification.level));
    assert((await card.innerText()).includes(d.admission));
   }else if(x.type==='assessment'){
    assert.equal(d.kind,'practical');assert.equal(d.items.length,0,'Practical fact must not be a qualification item');
    assert.equal(d.assignment_id,trainingId);assert.equal(d.conclusion,practicalPacket.conclusion);assert.equal(d.feedback,practicalPacket.feedback);
    const p=d.practical;assert(p);assert.equal(p.method_id,practicalPacket.method_id);assert(Number.isInteger(p.version_no)&&p.version_no>0);
    assert.equal(p.questions.length,11);
    assert.deepEqual(p.questions.map(({criterion_id,value,note})=>({criterion_id,value,note})),practicalPacket.responses);
    assert.equal(p.stats.total,11);assert.equal(p.stats.rated,11);assert.equal(p.stats.yes,practicalPacket.responses.filter(q=>q.value===1).length);
    assert.equal(p.stats.fraction,p.stats.yes/11);
    const checklist=card.locator('[data-lc9-practical-checklist="registered"]');await checklist.waitFor();
    assert.deepEqual(await checklist.locator('thead th').allTextContents(),['№','Раздел','Критерий','Ответ','Комментарий']);
    const rows=checklist.locator('tbody tr');assert.equal(await rows.count(),11);
    for(const [i,q] of p.questions.entries()){
     const cells=await rows.nth(i).locator('td').allTextContents();
     assert.deepEqual(cells,[String(q.position),q.section,q.question,q.value===1?'Да':q.value===0?'Нет':'—',q.note]);
    }
    const shown=await card.innerText();assert(shown.includes(d.assessed_on));assert(shown.includes('Методика: v'+p.version_no));assert(shown.includes('Заключение: '+p.conclusion_label));assert(shown.includes(d.feedback));
    assert(shown.includes('Результат '+(p.stats.fraction*100).toFixed(1)+'%'));
    await captureReleaseCard(page,card,evidenceDir,'registered-practical-'+width);
    const [linked]=await Promise.all([wait(page,'training/detail','GET',{id:trainingId}),card.getByRole('button',{name:'Открыть связанное обучение',exact:true}).click()]);
    assert.equal((await checked(linked)).id,trainingId);
    await card.getByRole('heading',{name:/Карточка обучения ·/}).waitFor();await ready(page);
   }else{
    // LC9 L1 uses observation terminology, not the legacy audit answer
    // dictionary. Keep exact verification of all twenty persisted rows.
    assert.equal(d.method,'TWI_L1_RC1');assert.equal(d.method_label,'Аудит первого уровня');
    assert.equal(d.questions.length,20);
    const checklist=tables.first();
    assert.deepEqual(await checklist.locator('thead th').allTextContents(),['№','Раздел','Критерий','Отметка наблюдения','Комментарий','Рекомендация тренеру','Действие']);
    const rows=checklist.locator('tbody tr');assert.equal(await rows.count(),20);
    const labels={yes:'Выполнено',no:'Не выполнено'};
    for(const [i,q] of d.questions.entries()){
     assert(Object.hasOwn(labels,q.response),'Unexpected registered native L1 answer '+q.response);
     const cells=await rows.nth(i).locator('td').allTextContents();
     assert.equal(cells[0],String(q.position));assert.equal(cells[2],q.question);
     assert.equal(cells[3],labels[q.response]);
     assert.equal(cells[4],q.note??'—');assert.equal(cells[5],q.recommendation);
     assert.equal(await rows.nth(i).getByRole('button',{name:'Назначить действие по развитию',exact:true}).count(),Number(d.can_task&&q.response==='no'));
     assert.equal(await rows.nth(i).getByRole('button',{name:'Создать мероприятие',exact:true}).count(),0);
    }
    const conclusion=card.getByRole('heading',{name:'Общий вывод тренера',exact:true}).locator('xpath=..');
    await conclusion.waitFor();assert.equal(await conclusion.locator('p').textContent(),d.summary);
    assert((await card.innerText()).includes('Результат '+d.stats.pct.toFixed(1)+'%'));
    console.log('LC9_NATIVE_REGISTERED_L1_EXACT_OBSERVATION_AND_CONCLUSION_OK',width);
   }
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),x.section+' card overflow');
   assert.equal(await page.locator('#status.error:visible').count(),0);
   if(x.type!=='assessment')await captureReleaseCard(page,card,evidenceDir,'registered-'+x.section+'-'+width);
   const [back]=await Promise.all([wait(page,'center/role-evidence','GET',scope),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
   assert((await checked(back)).items.some(v=>v.key===item.key));await ready(page);
   assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);await row.waitFor();
   const after=await checked(await qaRead(page.request,origin+'/api/lc81/'+x.endpoint+'?'+new URLSearchParams(x.query)));
   assert.equal(after.id,d.id);
   // No revision or registered facts can be changed by opening and returning.
   for(const key of ['rev','state','stages','facts','verification','qualification','admission','items','questions','stats','practical'])if(Object.hasOwn(d,key))assert.deepEqual(after[key],d[key],x.section+' changed '+key);
   console.log('LC95_RELEASE1B_REGISTERED_CARD_RETURN_OK',width,x.section);
  }
 }

 // RELEASE-1B: perform the existing corrective-task transaction through
 // the actual registered L1 criterion on mobile. No extra business fact.
 // Use the browser's real receipt for the subsequent HTTP replay contract.
 async function submitAuditTask({login,password,grantId,day,packet}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content');
   const go=async(action,endpoint,query)=>{
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    const nav=page.locator('#nav [data-action="'+action+'"]');await openSection(nav);
    const [response]=await Promise.all([wait(page,endpoint,'GET',query),nav.click()]);
    const d=await checked(response);await ready(page);return d;
   };
   const view=await go('mentoring.view','center/role-view',{});
   assert.equal(view.day,day);
   assert.equal(view.choice.grant_id,grantId);assert.equal(await content.locator('[name=role_grant_id]').count(),0);
   const unit=field(content,'role_unit_id');await unit.selectOption('');
   const period=content.locator('[data-dash-period]');
   if(!await field(content,'role_from').isVisible()){await period.click();assert.equal(await period.getAttribute('aria-expanded'),'true')}
   await field(content,'role_from').fill(day.slice(0,7)+'-01');await field(content,'role_to').fill(day);
   const scope={grant_id:grantId,unit_id:'',from:day.slice(0,7)+'-01',to:day};
   const [refreshed]=await Promise.all([wait(page,'center/role-view','GET',scope),content.getByRole('button',{name:'Обновить ролевой дашборд',exact:true}).click()]);
   assert.equal((await checked(refreshed)).choice.grant_id,grantId);
   const filter={...scope,section:'audit',status:'fact',person_id:'',offset:'0'};
   const [evidence]=await Promise.all([wait(page,'center/role-evidence','GET',filter),content.locator('[data-lc9-role-section="audit"] [data-lc9-role-status="fact"]').click()]);
   const e=await checked(evidence),item=e.items.find(x=>x.route?.type==='audit'&&x.route.id===packet.source.id);
   assert(item,'Exact registered audit must appear in this role and period');
   const row=content.locator('[data-lc9-role-evidence="audit"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+item.key+'"]')});
   await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);
   const [projection,response]=await Promise.all([wait(page,'center/role-evidence','GET',filter),wait(page,'quality/detail','GET',{kind:'audit',id:packet.source.id}),row.getByRole('button',{name:'Открыть аудит',exact:true}).click()]);
   assert((await checked(projection)).items.some(x=>x.key===item.key&&x.route?.id===packet.source.id));
   const audit=await checked(response);assert.equal(audit.id,packet.source.id);assert(audit.can_task);
   const criterion=audit.questions.find(q=>q.id===packet.source.criterion_id);assert(criterion?.response==='no');
   const card=content.locator('[data-lc9-linked-record] > section.panel');await card.waitFor();
   const criterionRow=card.locator(':scope > .lc81-rows tbody tr').filter({has:page.locator('td[data-label="№"]').filter({has:page.getByText(String(criterion.position),{exact:true})})});
   assert.equal(await criterionRow.count(),1);
   assert.equal((await criterionRow.locator('td[data-label="Критерий"]').textContent()),criterion.question);
   assert.equal(audit.method_label,'Аудит первого уровня');
   assert.equal(await criterionRow.locator('td[data-label="Отметка наблюдения"]').textContent(),'Не выполнено');
   assert.equal(await criterionRow.locator('td[data-label="Рекомендация тренеру"]').textContent(),criterion.recommendation);
   const [options]=await Promise.all([wait(page,'tasks/options','POST'),criterionRow.getByRole('button',{name:'Назначить действие по развитию',exact:true}).click()]);
   assert.deepEqual(options.request().postDataJSON(),packet.source);
   const choices=await checked(options);assert(choices.owners.some(x=>x.id===packet.owner_id));assert(choices.kinds.some(x=>x[0]===packet.kind));
   const editor=card.getByRole('heading',{name:'Новое мероприятие',exact:true}).locator('xpath=..');await editor.waitFor();
   assert.equal(await field(editor,'title').inputValue(),('Улучшить проведение обучения по критерию: '+criterion.question).slice(0,500));
   assert.equal(await field(editor,'kind').inputValue(),'development');
   for(const name of ['title','due_on'])await field(editor,name).fill(packet[name]);
   for(const name of ['owner_id','kind','priority'])await field(editor,name).selectOption(packet[name]);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   await captureReleaseCard(page,editor,evidenceDir,'audit-corrective-task-filled-390');
   const [saved]=await Promise.all([wait(page,'tasks/create','POST'),editor.getByRole('button',{name:'Создать мероприятие',exact:true}).click()]);
   const sent=saved.request().postDataJSON(),{request_id:browserId,...actual}=sent,{request_id:fixtureId,...expected}=packet;
   assert(typeof browserId==='string'&&browserId.length>0);assert.deepEqual(actual,expected);
   const result=await checked(saved);assert(result.id);assert(!result.duplicate);
   // The successful save rerenders the current section. Reopen through a
   // fresh navigation and verify the actual linked record, not a local draft.
   await editor.waitFor({state:'detached'});await ready(page);
   const list=await go('task.read','resources',{action:'task.read'});
   assert.equal(list.items.filter(t=>t.id===result.id&&t.title===packet.title).length,1);
   const taskRow=content.locator('tbody tr').filter({has:page.locator('td[data-label="Мероприятие"]').filter({has:page.getByText(packet.title,{exact:true})})});
   await taskRow.first().waitFor({state:'visible'});assert.equal(await taskRow.count(),1);
   const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id:result.id}),taskRow.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
   const d=await checked(opened);
   assert.equal(d.id,result.id);
   for(const k of ['title','due_on','kind','priority'])assert.equal(d[k],packet[k]);
   assert.deepEqual(d.source_link,{type:'audit',id:packet.source.id});
   const task=content.getByRole('heading',{name:packet.title,exact:true}).locator('xpath=..');await task.waitFor();
   await captureReleaseCard(page,task,evidenceDir,'audit-corrective-task-registered-390');
   const [back]=await Promise.all([wait(page,'quality/detail','GET',{kind:'audit',id:packet.source.id}),task.getByRole('button',{name:'Открыть исходный аудит',exact:true}).click()]);
   const related=await checked(back);assert.equal(related.id,audit.id);assert.deepEqual(related.questions,audit.questions);
   assert.equal(related.related_tasks.filter(t=>t.id===result.id&&t.relation==='source').length,1);
   const linked=task.getByRole('heading',{name:'Связанные мероприятия',exact:true}).locator('xpath=..');await linked.waitFor();
   assert.equal(await linked.getByText(packet.title,{exact:true}).count(),1);
   await captureReleaseCard(page,linked,evidenceDir,'audit-corrective-task-reciprocal-link-390');
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   assert.deepEqual(errors,[]);
   console.log('LC95_RELEASE1B_AUDIT_CRITERION_TASK_BROWSER_CREATE_REOPEN_LINK_OK',390);
   return {packet:sent,result};
  }finally{await ctx.close()}
 }

 // RELEASE-1B: independent real sessions for the executor and the reviewer.
 // Reuse the same registered L1 correction, not another fixture or a mock.
 async function withAuditTaskCard({login,password,id,title,width},fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=await nativeRoute(page,'task.read');
   const [listed]=await Promise.all([wait(page,'resources','GET',{action:'task.read'}),nav.click()]);
   const registry=await checked(listed);
   const checkRegistry=(d,state)=>{
    const found=d.items.filter(x=>x.id===id);
    assert.equal(found.length,1);assert.equal(found[0].title,title);assert(found[0].can_detail);
    if(state)assert.equal(found[0].state,state);
   };
   checkRegistry(registry);await ready(page);
   const idleTask=content.locator('[data-lc9-task-workspace] .lcux-detail');
   assert.equal(await idleTask.getByText('Выберите задачу',{exact:true}).count(),1);
   assert.equal(await idleTask.getByText('Нет доступных записей',{exact:true}).count(),0);
   const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Мероприятие"]').filter({has:page.getByText(title,{exact:true})})});
   const card=content.getByRole('heading',{name:title,exact:true}).locator('xpath=..');
   const open=async()=>{
    await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);
    const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id}),row.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
    const d=await checked(opened);assert.equal(d.id,id);assert.equal(d.title,title);
    await card.waitFor();await ready(page);
    const shown=await card.innerText();assert(shown.includes(d.state_label));await assertTaskDeadline(card,d);
    if(d.result)assert(shown.includes('Результат: '+d.result));
    assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    return d;
   };
   const before=await open();
   if(width===390){
    const back=content.getByRole('button',{name:'← Назад к списку задач',exact:true});await back.click();await ready(page);
    assert(await row.isVisible());assert.equal(await row.getByRole('button',{name:'Открыть мероприятие',exact:true}).getAttribute('data-task-record'),id);
    assert.equal(await idleTask.getByText('Выберите задачу',{exact:true}).count(),1);
    const same=await open();assert.equal(same.rev,before.rev);assert.equal(same.id,before.id);
   }
   const result=await fn({page,card,before,open,checkRegistry});
   assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   return result;
  }finally{await ctx.close()}
 }
 async function changeOwnAuditTask({login,password,id,title,expectedRevision,command,result}){
  assert(['start','implement'].includes(command));
  const width=command==='start'?1440:390;
  return withAuditTaskCard({login,password,id,title,width},async({page,card,before,open,checkRegistry})=>{
   assert.equal(before.rev,expectedRevision);assert.equal(before.state,command==='start'?'open':'in_progress');
   assert.equal(before.source_link,null,'Assigned correction cannot disclose the original audit');
   assert(!before.cap.verify&&!before.cap.handoff);assert(before.cap.implement);
   assert.equal(await card.getByRole('button',{name:'Открыть исходный аудит',exact:true}).count(),0);
   assert.equal(await card.getByRole('button',{name:'Зарегистрировать проверку',exact:true}).count(),0);
   const endpoint=command==='start'?'tasks/change':'tasks/implement';
   const expected=command==='start'?{id,expected_revision:before.rev,command:'start',fields:{}}:{id,expected_revision:before.rev,result};
   let submit;
   if(command==='start'){
    assert(before.cap.start);submit=card.getByRole('button',{name:'Взять в работу',exact:true});
   }else{
    assert(!before.cap.start);assert.equal(await card.getByRole('button',{name:'Взять в работу',exact:true}).count(),0);
    const section=card.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Выполнить своё мероприятие$/})});
    assert.equal(await section.count(),1);await section.locator('summary').click();
    await field(section,'result').fill(result);submit=section.getByRole('button',{name:'Подтвердить выполнение',exact:true});
   }
   await captureReleaseCard(page,card,evidenceDir,'audit-task-'+command+'-before-'+width);
   const [response,listed]=await Promise.all([wait(page,endpoint,'POST'),wait(page,'resources','GET',{action:'task.read'}),submit.click()]);
   assert.deepEqual(response.request().postDataJSON(),expected);
   const saved=await checked(response);assert.equal(saved.id,id);assert.equal(saved.rev,before.rev+1);
   const state=command==='start'?'in_progress':'implemented';
   checkRegistry(await checked(listed),state);
   await card.waitFor({state:'detached'});await ready(page);
   const after=await open();assert.equal(after.rev,saved.rev);assert.equal(after.state,state);
   for(const k of ['id','title','owner','subject','kind','priority','due_on','source','source_link'])assert.deepEqual(after[k],before[k],k+' unexpectedly changed');
   assert.equal(after.cap.start,false);assert.equal(after.cap.implement,command==='start');assert.equal(after.cap.verify,false);
   assert.equal(after.result,command==='start'?before.result:result);assert.deepEqual(after.verification,before.verification);
   await captureReleaseCard(page,card,evidenceDir,'audit-task-'+command+'-persisted-'+width);
   console.log('LC95_RELEASE1B_AUDIT_TASK_OWNER_BROWSER_CHANGE_REOPEN_OK',width,command);
   return saved;
  });
 }
 async function inspectAuditTaskVerification({login,password,id,title,expectedRevision,auditId,result}){
  for(const width of [1440,390])await withAuditTaskCard({login,password,id,title,width},async({page,card,before})=>{
   assert.equal(before.rev,expectedRevision);assert.equal(before.state,'implemented');assert.equal(before.result,result);
   assert(before.cap.verify);assert(!before.cap.implement&&!before.cap.start);
   assert.equal(await card.getByRole('button',{name:'Взять в работу',exact:true}).count(),0);
   assert.equal(await card.getByRole('button',{name:'Подтвердить выполнение',exact:true}).count(),0);
   assert.deepEqual(before.source_link,{type:'audit',id:auditId});
   assert(!before.evidence.audits.some(x=>x.id===auditId),'Original audit must not be its own follow-up');
   const verify=card.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Независимая проверка эффекта$/})});
   assert.equal(await verify.count(),1);await verify.locator('summary').click();
   const values=await field(verify,'audit_id').locator('option').evaluateAll(ns=>ns.map(n=>n.value).filter(Boolean));
   assert.deepEqual(values,before.evidence.audits.map(x=>x.id));assert(!values.includes(auditId));
   await verify.getByRole('button',{name:'Зарегистрировать проверку',exact:true}).waitFor();
   await captureReleaseCard(page,card,evidenceDir,'audit-task-independent-verification-'+width);
   const [linked]=await Promise.all([wait(page,'quality/detail','GET',{kind:'audit',id:auditId}),card.getByRole('button',{name:'Открыть исходный аудит',exact:true}).click()]);
   const audit=await checked(linked);assert.equal(audit.id,auditId);
   assert.equal(audit.related_tasks.filter(x=>x.id===id&&x.relation==='source'&&x.state==='implemented').length,1);
   const relation=card.getByRole('heading',{name:'Связанные мероприятия',exact:true}).locator('xpath=..');
   await relation.waitFor();assert.equal(await relation.getByText(title,{exact:true}).count(),1);
   const after=await checked(await qaRead(page.request,origin+'/api/lc81/tasks/detail?id='+encodeURIComponent(id)));
   assert.deepEqual(after,before,'Opening the verification form must not close the correction');
   console.log('LC95_RELEASE1B_AUDIT_TASK_INDEPENDENT_VERIFICATION_FORM_OK',width);
  });
 }
 async function inspectStaffCard(page,personId){
  const content=page.locator('#content'),nav=page.locator('#nav [data-action="person.read_directory"]');
  if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
  await openSection(nav);
  const loaded=wait(page,'resources','GET',{action:'person.read_directory'});await nav.click();
  const data=await checked(await loaded);await ready(page);
  const p=data.items.find(x=>x.id===personId);assert(p?.can_card,'Fixture employee card must be available to trainer');
  // Match the exact personnel number, not the responsive accessible name.
  // Names may coincide; mobile ::before includes the column caption.
  assert(typeof p.employee_code==='string'&&p.employee_code.length>0,'Missing authorized personnel number');
  const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Табельный номер"]').filter({has:page.getByText(p.employee_code,{exact:true})})});
  await row.first().waitFor({state:'visible'});
  assert.equal(await row.count(),1,'One exact personnel number');
  const opened=wait(page,'person/card','GET',{id:personId});
  await row.getByRole('button',{name:'Карточка',exact:true}).click();
  const d=await checked(await opened);assert.equal(d.person.id,personId);assert.equal(d.own_competences,null);
  const card=content.getByRole('heading',{name:'Карточка сотрудника · '+d.person.display_name,exact:true}).locator('xpath=..');
  await card.waitFor();await ready(page);
  await inspectCardTabs({page,root:card,expected:personTabs(d),bodyOffset:2,ready,evidenceDir,tag:'person-trainer-'+page.viewportSize().width});
  // Search must not silently return another record; a unique absent
  // query on the training tab gives the actual empty state, then restores.
  const tabs=card.locator(':scope > .lc81-card-tabs'),training=tabs.locator('button[data-tab="training"]');
  const selfSection=d.sections.find(s=>s.action==='self.read');
  assert(selfSection&&selfSection.title==='Самооценки инструктора');
  await tabs.locator('button[data-tab="mentoring"]').click();await ready(page);
  await card.getByRole('heading',{name:'Самооценки инструктора',exact:true}).waitFor();
  assert.equal(await card.getByRole('heading',{name:'Самооценки наставника',exact:true}).count(),0);
  assert.equal(await training.count(),1,'Trainer must see the fixture training tab');
  await training.click();await ready(page);
  const search=card.locator('[name=person_records_search]');
  const body=tabs.locator('xpath=following-sibling::*[2]'),rows=body.locator('tbody tr');
  const before=await rows.count();
  assert(before>0,'Fixture training records must not be empty before search');
  // Mobile card-style tables intentionally hide the desktop thead.
  assert(await body.locator('thead th').filter({hasText:/^Инструктор$/}).count()>0);
  assert.equal(await body.locator('thead th').filter({hasText:/^Инструктор \/ наставник$/}).count(),0);
  const instructorCells=body.locator('td[data-label="Инструктор"]');
  await instructorCells.first().waitFor({state:'visible'});
  assert.equal(await body.locator('td[data-label="Инструктор / наставник"]').count(),0);
  await search.fill('LC9-QA-NO-SUCH-RECORD-999999');
  await body.getByText('Нет доступных записей',{exact:true}).first().waitFor();
  assert.equal(await rows.count(),0,'Absent query must not display unrelated records');
  await captureReleaseCard(page,card,evidenceDir,'person-trainer-empty-'+page.viewportSize().width);
  await search.fill('');await ready(page);
  assert.equal(await rows.count(),before,'Clearing search must restore the original rows');
  const same=await checked(await qaRead(page.request,origin+'/api/lc81/person/card?id='+encodeURIComponent(personId)));
  assert.equal(same.person.id,personId);assert.equal(same.person.employee_code,p.employee_code);
  console.log('LC95_RELEASE1B_SCOPED_EMPLOYEE_CARD_OK',page.viewportSize().width);
 }
 async function inspectDashboard({login,password,grantId,instructorId,trainingId,revisionId,day,practicalId,auditId,personId,practicalPacket}){
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();
    await checked(await logged);
    await page.locator('#workspace').waitFor();await ready(page);
    const session=await checked(await qaRead(ctx.request,origin+'/api/lc81/session'));assert(session.user.role_dashboards.some(x=>x.grant_id===grantId));
    const action=mobile?'mentoring.view':'center.read',nav=page.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
    if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
    if(mobile)assert.equal(await nav.textContent(),'Мои инструкторы');
    const opened=wait(page,'center/role-view','GET',{grant_id:grantId});
    await nav.click();const view=await checked(await opened);
    assert.equal(view.choice.grant_id,grantId);assert.equal(view.day,day);
    const content=page.locator('#content');
    await content.getByRole('heading',{name:mobile?'Мои инструкторы':'Сводка внутреннего тренера',exact:true}).waitFor();
    await ready(page);
    const instructorSection=content.locator('[data-lc9-role-section="instructors"]');
    if(mobile){assert.equal(await content.getByRole('heading',{name:'Мои инструкторы',exact:true}).count(),1);await instructorSection.getByRole('heading',{name:'Состояние работы инструкторов',exact:true}).waitFor();}
    assert.equal(await instructorSection.locator('[data-lc9-role-status="no_assignment"]').textContent(),'Нет назначения · 0');
    assert.equal(await instructorSection.locator('[data-lc9-role-status="no_fact"]').textContent(),'Нет факта · 0');
    assert.equal(await instructorSection.locator('[data-lc9-role-status="overdue"]').textContent(),'Просрочено · 0');
    assert.equal(await instructorSection.locator('[data-lc9-role-status="fact"]').textContent(),'Факт зарегистрирован · 1');
    if(!mobile){
     const sopSection=view.sections.find(x=>x.id==='sop'),unit=sopSection.unit_breakdown.find(x=>x.statuses.some(t=>t.key==='effective'&&t.count));
     assert(unit,'Expected a real SOP chart cohort');const expected=unit.statuses.find(t=>t.key==='effective').count;
     const segment=content.locator('[data-lc9-role-section="sop"] [data-lc9-ux-unit="'+unit.id+'"][data-lc9-ux-state="effective"]');
     assert.equal(await segment.count(),1);assert.equal(await segment.getAttribute('data-count'),String(expected));assert.equal(await segment.getAttribute('aria-label'),unit.name+' · Действует: '+expected);
     const [unitEvidence]=await Promise.all([wait(page,'center/role-evidence','GET',{section:'sop',status:'effective',unit_filter:unit.id}),segment.click()]);
     const unitRows=await checked(unitEvidence);assert.equal(unitRows.total,expected);assert.equal(unitRows.unit_filter,unit.id);assert(unitRows.items.every(x=>x.unit_id===unit.id&&x.status==='effective'));
     await ready(page);console.log('LC9_UX1_REAL_UNIT_CHART_EXACT_EVIDENCE_OK');
     const w=wait(page,'center/role-evidence','GET',{section:'sop',status:'effective'});
     await content.locator('[data-lc9-role-section="sop"] [data-lc9-role-status="effective"]').click();
     const e=await checked(await w);assert(e.items.some(x=>x.route?.id===revisionId));
     const row=content.locator('[data-lc9-role-evidence="sop"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+revisionId+'"]')});
     const checkedScope={grant_id:grantId,section:'sop',status:'effective',person_id:'',offset:'0',unit_id:'',from:day.slice(0,7)+'-01',to:day};
     const refresh=wait(page,'center/role-evidence','GET',checkedScope),card=wait(page,'library/card','GET',{id:revisionId});
     await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
     assert((await checked(await refresh)).items.some(x=>x.route?.id===revisionId));
     assert.equal((await checked(await card)).revision.revision_id,revisionId);
     await content.locator('[data-lc9-linked-record]').getByRole('heading',{name:/Карточка СОП ·/}).waitFor();await ready(page);
     const back=wait(page,'center/role-evidence','GET',checkedScope);
     await content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click();await checked(await back);await ready(page);
     assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);await row.waitFor();
     // Controlled stale browser projection: the real HTTP evidence endpoint
     // is queried, then the selected record is removed from the response.
     // Its card remains independently readable. The browser must not request it.
     let cardRequests=0,intercepted=0;
     const countCard=req=>{if(new URL(req.url()).pathname==='/api/lc81/library/card')cardRequests++};
     page.on('request',countCard);
     const pattern='**/api/lc81/center/role-evidence?*';
     await page.route(pattern,async route=>{
      const response=await route.fetch(),body=await response.json();
      assert.equal(response.status(),200);
      assert(body.items.some(x=>x.route?.id===revisionId));
      body.items=body.items.filter(x=>x.route?.id!==revisionId);body.total=body.items.length;
      intercepted++;await route.fulfill({response,json:body});
     });
     try{
      await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
      await content.getByText('Запись или основание изменились. Обновите ролевой дашборд.',{exact:true}).waitFor();await ready(page);
      assert.equal(intercepted,1);assert.equal(cardRequests,0);assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);
      assert.equal((await qaRead(ctx.request,origin+'/api/lc81/library/card?id='+revisionId)).status(),200);
     }finally{await page.unroute(pattern);page.off('request',countCard)}
     console.log('LC95_CLEAN4D2D1_NATIVE_EXACT_SOURCE_RECHECK_STALE_BROWSER_OK',1440);
    }else{
     const row=content.locator('[data-lc9-role-evidence="instructors"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+instructorId+'"]')});
     await row.waitFor();const evidence=wait(page,'center/role-evidence','GET',{section:'training',person_id:instructorId});
     await row.getByRole('button',{name:'Назначения (1)',exact:true}).click();const e=await checked(await evidence);
     assert.deepEqual(e.items.map(x=>x.route),[{type:'training',id:trainingId}]);
     const tr=content.locator('[data-lc9-role-evidence="training"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+trainingId+'"]')});
     const checkedScope={grant_id:grantId,section:'training',status:'',person_id:instructorId,offset:'0',unit_id:'',from:day.slice(0,7)+'-01',to:day};
     const refresh=wait(page,'center/role-evidence','GET',checkedScope),detail=wait(page,'training/detail','GET',{id:trainingId});
     await tr.getByRole('button',{name:'Открыть обучение',exact:true}).click();
     assert((await checked(await refresh)).items.some(x=>x.route?.id===trainingId));assert.equal((await checked(await detail)).id,trainingId);await ready(page);
     await content.locator('[data-lc9-linked-record]').waitFor();
     const back=wait(page,'center/role-evidence','GET',checkedScope);await content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click();await checked(await back);await ready(page);
     assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);await tr.waitFor();
     console.log('LC95_CLEAN4D2D1_NATIVE_EXACT_SOURCE_RETURN_BROWSER_OK',390);
    }
    await ready(page);assert.deepEqual(errors,[]);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
    assert(!overflow,'Role dashboard overflows viewport '+page.viewportSize().width);
    console.log('LC95_CLEAN4C1_NATIVE_BROWSER_ROLE_DASHBOARD_OK',page.viewportSize().width,mobile?'instructor-training':'sop-revision');
    await inspectRegisteredDashboardCards(page,{grantId,day,trainingId,practicalId,auditId,practicalPacket});
    await inspectStaffCard(page,personId);
    await inspectCatalogCard(page,revisionId,'trainer');
    assert.deepEqual(errors,[]);
   }finally{await ctx.close()}
  }
 }
 async function inspectLeadership(cases){
  for(const [i,x] of cases.entries()){
   const mobile=x.mobile??(i===1),ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(x.login);await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
    const logged=wait(page,'login','POST'),opened=wait(page,'center/role-view','GET',{grant_id:x.grantId});
    await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);
    const view=await checked(await opened);assert.equal(view.choice.grant_id,x.grantId);assert(view.choice.leadership);
    await ready(page);const content=page.locator('#content');
    await content.getByRole('heading',{name:({'Дашборд начальника цеха':'Сводка цеха','Дашборд директора производства':'Сводка директора производства','Дашборд коммерческого директора':'Сводка коммерческой службы'}[x.title]||x.title),exact:true}).waitFor();
    assert.equal(await page.locator('#nav [data-action="center.read"]').count(),0);
    assert.equal(await page.locator('#nav [data-action="lc9.leadership.read"]').count(),1);
    const evidence=wait(page,'center/role-evidence','GET',{section:'managed_shifts',status:'fact'});
    await content.locator('[data-lc9-role-section="managed_shifts"] [data-lc9-role-status="fact"]').click();
    const e=await checked(await evidence);assert.deepEqual(e.items.map(r=>r.source.id).sort(),(x.bindingIds||[x.bindingId]).slice().sort());assert(e.items.every(r=>r.source.type==='shift'));
    const row=content.locator('[data-lc9-role-evidence="managed_shifts"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+x.bindingId+'"]')});
    await row.getByRole('button',{name:'Исходная запись',exact:true}).click();
    await content.getByRole('heading',{name:'Основание показателя',exact:true}).waitFor();
    assert((await content.innerText()).includes(x.bindingId));
    const q=wait(page,'center/role-evidence','GET',{section:'shift_training',status:'no_fact'});
    await content.locator('[data-lc9-role-section="shift_training"] [data-lc9-role-status="no_fact"]').click();
    const training=await checked(await q);assert.deepEqual(training.items.map(r=>r.source),x.trainingId?[{type:'training',id:x.trainingId}]:[]);
    await content.getByRole('heading',{name:'Обучение по СОП в закреплённых сменах · исходные записи',exact:true}).waitFor();
    if(x.areaUnitIds){
     assert.deepEqual(view.choice.units.map(u=>u.id).sort(),x.areaUnitIds.slice().sort());
     const a=wait(page,'center/role-evidence','GET',{section:'production_areas',status:'fact'});
     await content.locator('[data-lc9-role-section="production_areas"] [data-lc9-role-status="fact"]').click();
     const areas=await checked(await a);assert.deepEqual(areas.items.map(r=>r.source.id).sort(),x.areaGrantIds.slice().sort());assert(areas.items.every(r=>r.source.type==='area_grant'&&!r.route));
     const area=content.locator('[data-lc9-role-evidence="production_areas"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+x.filterArea+'"]')});
     await area.getByRole('button',{name:'Исходная запись',exact:true}).click();
     await content.getByRole('heading',{name:'Основание показателя',exact:true}).waitFor();
     assert((await content.innerText()).includes(areas.items.find(r=>r.unit_id===x.filterArea).source.id));
     const masters=wait(page,'center/role-evidence','GET',{section:'production_masters',status:'fact'});
     await content.locator('[data-lc9-role-section="production_masters"] [data-lc9-role-status="fact"]').click();
     assert.deepEqual((await checked(await masters)).items.map(r=>r.person_id),[x.masterId]);
     await field(content,'role_unit_id').selectOption(x.filterArea);
     const filtered=wait(page,'center/role-view','GET',{grant_id:x.grantId,unit_id:x.filterArea});
     await content.getByRole('button',{name:'Обновить ролевой дашборд',exact:true}).click();await checked(await filtered);
     const staff=wait(page,'center/role-evidence','GET',{section:'production_area_staff',status:'fact',unit_id:x.filterArea});
     await content.locator('[data-lc9-role-section="production_area_staff"] [data-lc9-role-status="fact"]').click();
     const sr=await checked(await staff);assert.deepEqual(sr.items.map(r=>r.person_id).sort(),x.areaStaffIds.slice().sort());
     assert(sr.items.every(r=>r.detail==='График 5/2 · без смены'&&!r.route));
     console.log('LC95_CLEAN4C3P_NATIVE_AREA_DASHBOARD_BROWSER_OK',page.viewportSize().width,x.areaGrantIds.length);
    }
    if(x.activityCase){
     const m=x.activityCase,section=content.locator('[data-lc9-role-section="'+m.id+'"]');
     await section.waitFor();const evidence=wait(page,'center/role-evidence','GET',{section:m.id,status:m.metric});
     await section.locator('[data-lc9-role-status="'+m.metric+'"]').click();
     const v=await checked(await evidence);assert.equal(v.value,m.value);assert.equal(v.total,1);assert.deepEqual(v.items.map(r=>[r.source.id,r.contribution]),[[m.sourceId,m.value]]);
     const row=content.locator('[data-lc9-role-evidence="'+m.id+'"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+m.sourceId+'"]')});
     const refreshed=wait(page,'center/role-evidence','GET',{section:m.id,status:m.metric});
     await row.getByRole('button',{name:'Исходная запись',exact:true}).click();await checked(await refreshed);
     await content.getByRole('heading',{name:'Основание показателя',exact:true}).waitFor();
     assert((await content.innerText()).includes('Вклад в показатель: '+m.value));assert((await content.innerText()).includes(m.sourceId));
     console.log('LC95_CLEAN4D1_NATIVE_ACTIVITY_CONTRIBUTION_BROWSER_OK',page.viewportSize().width,m.metric);
    }
    await ready(page);assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4C2A_NATIVE_BROWSER_LEADERSHIP_OK',page.viewportSize().width,x.title);
   }finally{await ctx.close()}
  }
 }
 async function manageLeadership({login,password,grantId,command,fields,mobile}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST'),opened=wait(page,'center/role-view','GET',{grant_id:grantId});
   await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);assert((await checked(await opened)).choice.can_manage);
   await ready(page);const content=page.locator('#content');
   const m=wait(page,'lc9/leadership-management','GET',{grant_id:grantId});
   await content.getByRole('button',{name:'Управление подчинёнными и поручениями',exact:true}).click();const management=await checked(await m);
   const editor=content.locator('[data-lc9-leadership-management="1"]');await editor.waitFor();
   let form;
   if(command==='assign_direct'){
    const index=management.candidates.findIndex(x=>x.employment_id===fields.employment_id&&x.grant_id===fields.subject_grant_id);assert(index>=0);
    form=editor.locator('form').filter({has:page.locator('[name="candidate"]')});
    await field(form,'candidate').selectOption(String(index));await field(form,'valid_to').fill(fields.valid_to);await field(form,'note').fill(fields.note);
   }else if(command==='create_task'){
    if(fields.result_review){
     const x=management.result_recipients.find(x=>x.person_id===fields.owner_id&&x.grant_id===fields.owner_grant_id);assert(x&&x.reviewers.some(y=>y.id===fields.result_review.reviewer_id));
     form=editor.locator('form').filter({has:page.locator('[name="result_owner"]')});
     await field(form,'result_title').fill(fields.title);await field(form,'result_owner').selectOption(fields.owner_id);await field(form,'result_due').fill(fields.due_on);await field(form,'result_priority').selectOption(fields.priority);
     await field(form,'result_reviewer').selectOption(fields.result_review.reviewer_id);await field(form,'result_review_due').fill(fields.result_review.review_due_on||'');await field(form,'result_instruction').fill(fields.result_review.instruction);
    }else{
     assert(management.recipients.some(x=>x.person_id===fields.owner_id&&x.grant_id===fields.owner_grant_id));
     form=editor.locator('form').filter({has:page.locator('[name="owner"]')});
     await field(form,'title').fill(fields.title);await field(form,'owner').selectOption(fields.owner_id);await field(form,'due_on').fill(fields.due_on);await field(form,'priority').selectOption(fields.priority);
    }
   }else throw Error('Unsupported browser command '+command);
   await field(form,'confirmed').check();
   const save=wait(page,'lc9/leadership-management/change','POST'),refresh=wait(page,'lc9/leadership-management','GET',{grant_id:grantId});
   await form.getByRole('button',{name:command==='assign_direct'?'Закрепить подчинённого':fields.result_review?'Назначить с проверкой результата':'Назначить поручение',exact:true}).click();
   const response=await save,packet=response.request().postDataJSON(),result=await checked(response),after=await checked(await refresh);
   assert.equal(packet.command,command);assert.equal(packet.grant_id,grantId);
   if(command==='assign_direct')assert(after.links.some(x=>x.id===result.id));else assert(after.tasks.items.some(x=>x.id===result.id&&x.title===fields.title));
   await ready(page);await editor.waitFor();
   assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC95_CLEAN4C2B_NATIVE_BROWSER_MANAGEMENT_OK',page.viewportSize().width,command);
   return {packet,result};
  }finally{await ctx.close()}
 }
 async function requestArea({login,password,personId,roleId,areaId,validTo,reason}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
   const nav=await nativeRoute(page,'lc9.access.request');
   const opened=wait(page,'lc9/access-requests','GET');await nav.click();await checked(await opened);
   const form=page.locator('#content form').filter({has:page.getByRole('button',{name:'Отправить запрос',exact:true})});
   await field(form,'person_id').selectOption(personId);await field(form,'role_id').selectOption(roleId);
   assert.equal(await field(form,'scope').inputValue(),'unit_tree');await field(form,'scope_unit_id').selectOption(areaId);
   await field(form,'valid_to').fill(validTo);await field(form,'reason').fill(reason);await field(form,'confirmed').check();
   const posted=wait(page,'lc9/access-request','POST');await form.getByRole('button',{name:'Отправить запрос',exact:true}).click();
   const res=await posted;assert.deepEqual(res.request().postDataJSON().scope,{kind:'unit_tree',unit_id:areaId});const result=await checked(res);
   await ready(page);assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC95_CLEAN4C3_NATIVE_BROWSER_ADDITIONAL_AREA_OK',page.viewportSize().width);return result;
  }finally{await ctx.close()}
 }
 async function inspectEffect({login,password,id,title}){
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
    const nav=page.locator('#nav [data-action="roi.read"]'),group=nav.locator('xpath=ancestor::details');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
    await nav.click();const content=page.locator('#content');await content.getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
    const row=content.locator('tbody tr').filter({hasText:title});await row.waitFor();
    const opened=wait(page,'roi/detail','GET',{id});await row.getByRole('button',{name:'Открыть эффект',exact:true}).click();const detail=await checked(await opened);assert.equal(detail.id,id);assert(!detail.cap.fact);
    await content.getByRole('heading',{name:title,exact:true}).waitFor();
    assert.equal(await content.getByRole('button',{name:'Зарегистрировать денежный факт',exact:true}).count(),0);
    const reported=wait(page,'center/view','GET',{kind:'analytics.read'});await content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).click();const report=await checked(await reported);assert.deepEqual(report.currencies,[]);
    await content.getByRole('heading',{name:'Отчёт по экономическому эффекту',exact:true}).waitFor();await ready(page);
    await content.getByRole('heading',{name:'Подробный отчёт ROI',exact:true}).waitFor();
    const [full]=await Promise.all([wait(page,'analytics/report','POST'),content.getByRole('button',{name:'Сформировать подробный отчёт',exact:true}).click()]);
    const detailReport=await checked(full);assert(detailReport.can_export);assert(detailReport.tables.some(x=>x.title==='Годовые сценарии'&&x.items.some(y=>y.cells[0]===title)));
    const [exported,download]=await Promise.all([wait(page,'analytics/export','POST'),page.waitForEvent('download'),content.getByRole('button',{name:'Скачать полный отчёт XLSX',exact:true}).click()]);
    assert.equal(exported.status(),200);assert.equal(download.suggestedFilename(),'TWI-03-REPORT-effect.xlsx');await assertNativeEffectWorkbook(await download.path(),detailReport);
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN6K2_NATIVE_EFFECT_REPORT_XLSX_BROWSER_OK',page.viewportSize().width);
    console.log('LC95_CLEAN4C4_NATIVE_EFFECT_REPORT_BROWSER_OK',page.viewportSize().width);
   }finally{await ctx.close()}
  }
 }
 async function submitMoneyFact({login,password,id,title,fields,command,width}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   const {user}=await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   assert(user.lc9_navigation.profiles.some(x=>x.code==='LC81_TWI_TWI_FACT_'+(command==='fact.create'?'REGISTRAR':'VERIFIER')));
   const nav=page.locator('#nav [data-action="roi.read"]'),group=nav.locator('xpath=ancestor::details');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   await nav.click();const content=page.locator('#content');await content.getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
   let opened;
   if(command==='fact.confirm'){
    const [q]=await Promise.all([wait(page,'roi/fact-queue','GET',{mode:'review'}),content.getByRole('button',{name:'На моей проверке',exact:true}).click()]);
    const queue=await checked(q);assert(queue.items.some(x=>x.id===fields.fact_id&&x.rev===fields.fact_rev&&x.effect_id===id));
    const selected=content.locator('[data-fact-id="'+fields.fact_id+'"]');await selected.waitFor();
    [opened]=await Promise.all([wait(page,'roi/detail','GET',{id}),selected.click()]);
    await content.getByRole('button',{name:'Вернуться к очереди',exact:true}).waitFor();
    console.log('LC95_CLEAN6K2_NATIVE_EXACT_FACT_QUEUE_BROWSER_OK',width);
   }else{
    const row=content.locator('tbody tr').filter({has:page.getByText(title,{exact:true})});await row.waitFor();assert.equal(await row.count(),1);
    [opened]=await Promise.all([wait(page,'roi/detail','GET',{id}),row.getByRole('button',{name:'Открыть эффект',exact:true}).click()]);
   }
   const d=await checked(opened);assert.equal(d.id,id);
   await content.getByRole('heading',{name:title,exact:true}).waitFor();
   let form,caption;
   if(command==='fact.create'){
    assert(d.cap.fact);
    await content.getByRole('button',{name:'Зарегистрировать денежный факт',exact:true}).click();
    caption='Сохранить черновик факта';form=content.locator('form').filter({has:page.getByRole('button',{name:caption,exact:true})});
    for(const [k,v] of Object.entries({period_from:fields.period_from,period_to:fields.period_to,gross:String(fields.gross_minor/100),recurring:String(fields.recurring_minor/100),investment:String(fields.investment_minor/100),evidence:fields.evidence}))await field(form,k).fill(v);
   }else{
    assert(!d.cap.fact);const fact=d.facts.find(x=>x.id===fields.fact_id);assert(fact?.cap.confirm);assert.equal(fact.rev,fields.fact_rev);
    const factRow=content.locator('tbody tr').filter({has:page.getByText(fact.period_from+' — '+fact.period_to,{exact:true})}).filter({has:page.getByRole('button',{name:'Подтвердить факт',exact:true})});
    await factRow.getByRole('button',{name:'Подтвердить факт',exact:true}).click();caption='Подтвердить';
    form=content.locator('form').filter({has:page.getByRole('button',{name:caption,exact:true})});await field(form,'note').fill(fields.note);
   }
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   const [response]=await Promise.all([wait(page,'roi/change','POST'),form.getByRole('button',{name:caption,exact:true}).click()]);
   const packet=response.request().postDataJSON();assert.equal(packet.command,command);assert.deepEqual(packet.fields,fields);
   const result=await checked(response);assert.deepEqual(errors,[]);console.log('LC95_CLEAN6K_NATIVE_MONEY_BROWSER_OK',width,command);return result;
  }finally{await ctx.close()}
 }
 async function inspectOwnTask({login,password,id,title,day}){
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
    const content=page.locator('#content');
    for(const mode of ['plan','calendar']){
     const nav=page.locator('#nav [data-action="'+(mode==='plan'?'plan.read':'calendar.read')+'"]'),group=nav.locator('xpath=ancestor::details');
     if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
     if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
     const opened=wait(page,'calendar/view','GET',{mode});await nav.click();const view=await checked(await opened);
     assert.equal(view.items.filter(x=>x.route?.type==='task'&&x.route.id===id).length,1);
     await content.getByRole('heading',{name:mode==='plan'?'Мой план работы':'Календарь · '+day.slice(0,7),exact:true}).waitFor();
     if(mode==='plan'){
      const item=view.items.find(x=>x.route?.type==='task'&&x.route.id===id);
      assert.equal(item.title,title);const summary=await selectPlanItem(content,item);
      const [fresh,detail]=await Promise.all([wait(page,'calendar/view','GET',{mode,from:view.from,to:view.to}),wait(page,'tasks/detail','GET',{id}),summary.getByRole('button',{name:'Открыть задачу',exact:true}).click()]);
      assert((await checked(fresh)).items.some(x=>x.key===item.key&&x.route.id===id));
      const d=await checked(detail);assert.equal(d.id,id);assert.equal(d.title,title);
      const card=content.locator('.lcux-record').getByRole('heading',{name:title,exact:true}).locator('xpath=..');
      await card.waitFor();const t=await card.innerText();assert(t.includes(d.state_label));await assertTaskDeadline(card,d);
      await content.getByRole('button',{name:'← Назад к поручению',exact:true}).click();
      await content.locator('.lcux-summary').getByRole('heading',{name:title,exact:true}).waitFor();
      console.log('LC9_MYPLAN_OWN_TASK_EXACT_SOURCE_OK',page.viewportSize().width);
     }else{
      const row=content.locator('tbody tr').filter({hasText:title});await row.waitFor();assert.equal(await row.count(),1);
      const event=view.items.find(x=>x.route?.id===id&&x.route?.type==='task'),dayCell=content.locator('button[data-calendar-day="'+event.date+'"]'),expected=view.items.filter(x=>x.date===event.date);
      assert.equal(await dayCell.getAttribute('data-count'),String(expected.length));
      assert.deepEqual(await dayCell.locator('[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),expected.slice(0,2).map(x=>x.key));
      if(expected.length>2)assert.equal(await dayCell.locator('.ux-cal-extra').textContent(),'Ещё '+(expected.length-2));
      await dayCell.click();assert.equal(await dayCell.getAttribute('aria-pressed'),'true');
      const agenda=content.locator('[data-calendar-agenda]');assert.equal(await agenda.getAttribute('data-calendar-day'),event.date);
      assert.deepEqual(await agenda.locator('[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),expected.map(x=>x.key));
      const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id}),agenda.locator('tr[data-calendar-key="'+event.key+'"]').getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);assert.equal((await checked(opened)).id,id);await ready(page);
      const [returned]=await Promise.all([wait(page,'calendar/view','GET',{mode,from:view.from,to:view.to}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);await checked(returned);await ready(page);
      assert.equal(await dayCell.getAttribute('aria-pressed'),'true');assert.equal(await agenda.getAttribute('data-calendar-day'),event.date);
      await evidenceScreenshot(page,'calendar-selected-'+page.viewportSize().width);
      await content.getByRole('button',{name:'Все события месяца',exact:true}).click();
     }
     if(mode==='calendar'){
      const date=new Date(day+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));
      const from=date.toISOString().slice(0,10);date.setUTCDate(date.getUTCDate()+6);const to=date.toISOString().slice(0,10);
      const [weeklyResponse]=await Promise.all([wait(page,'calendar/view','GET',{mode,from,to}),content.getByRole('button',{name:'Неделя',exact:true}).click()]);
      const weekly=await checked(weeklyResponse);assert.equal(weekly.items.filter(x=>x.route?.id===id&&x.route?.type==='task').length,1);
      const weekPanel=content.locator('[data-calendar-view=week]');await weekPanel.waitFor();assert.equal(await weekPanel.locator('.lc81-cal-day').count(),7);
      assert.equal(await weekPanel.locator('.lc81-cal-day[data-date="'+day+'"]').count(),1);
      const weekRow=weekPanel.locator('tbody tr').filter({hasText:title});await weekRow.waitFor();assert.equal(await weekRow.count(),1);
      const opened=wait(page,'tasks/detail','GET',{id});await weekRow.getByRole('button',{name:'Открыть мероприятие',exact:true}).click();
      const task=await checked(await opened);assert.equal(task.id,id);assert.equal(task.title,title);
      const taskRoot=content.locator('[data-lc9-linked-record] > section.panel');
      await taskRoot.waitFor();await ready(page);
      assert.equal(await taskRoot.getByRole('heading',{name:title,exact:true}).count(),1);
      const taskText=await taskRoot.innerText();assert(taskText.includes(task.state_label));await assertTaskDeadline(taskRoot,task);
      assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
      await captureReleaseCard(page,taskRoot,evidenceDir,'task-week-'+page.viewportSize().width);
      const [returned]=await Promise.all([wait(page,'calendar/view','GET',{mode,from,to}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);await checked(returned);
      await weekPanel.waitFor();assert.equal(await content.getByRole('button',{name:'Неделя',exact:true}).getAttribute('aria-pressed'),'true');
      const [listResponse]=await Promise.all([wait(page,'calendar/view','GET',{mode}),content.getByRole('button',{name:'Список',exact:true}).click()]);
      const list=await checked(listResponse);assert.equal(list.items.filter(x=>x.route?.id===id&&x.route?.type==='task').length,1);
      const listPanel=content.locator('[data-calendar-view=list]');await listPanel.waitFor();assert.equal(await listPanel.locator('.lc81-calendar').count(),0);
      assert.equal(await listPanel.locator('tbody tr').filter({hasText:title}).count(),1);
      assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
      const [monthlyResponse]=await Promise.all([wait(page,'calendar/view','GET',{mode}),content.getByRole('button',{name:'Месяц',exact:true}).click()]);await checked(monthlyResponse);
      await content.locator('[data-calendar-view=month]').waitFor();console.log('LC95_CLEAN6E_NATIVE_CALENDAR_WEEK_LIST_EXACT_SOURCE_OK',page.viewportSize().width);
     }
    }
    const notified=wait(page,'notifications','GET',{limit:'30'});
    await page.locator('#lc82-bell').click();const notices=await checked(await notified);const matching=notices.items.filter(n=>n.route?.id===id);assert.equal(matching.length,1);
    await ready(page);
    const read=wait(page,'notifications/read','POST');
    await page.locator('[data-notice-id="'+matching[0].id+'"]').getByRole('button',{name:'Открыть мероприятие',exact:true}).click();await checked(await read);await ready(page);
    await page.locator('#page-heading').getByRole('heading',{name:'Уведомление · связанная запись',exact:true}).waitFor();
    const back=wait(page,'calendar/view','GET',{mode:'calendar'});await content.getByRole('button',{name:'Вернуться к рабочему разделу',exact:true}).click();await checked(await back);await ready(page);
    await content.getByRole('heading',{name:'Календарь · '+day.slice(0,7),exact:true}).waitFor();
    console.log('LC95_CLEAN4D2D2_NATIVE_NOTICE_EXACT_RETURN_BROWSER_OK',page.viewportSize().width);
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4C3P_NATIVE_OWN_PLAN_CALENDAR_NOTICE_BROWSER_OK',page.viewportSize().width);
   }finally{await ctx.close()}
  }
 }

 async function inspectNavigation(people){
  for(const person of people)for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);
    await page.locator('#login [name=login]').fill(person.login);await page.locator('#login [name=password]').fill(fixtureSecret(person.password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();
    const session=(await checked(await logged)).user;
    assert.equal(session.lc9_navigation.start,'plan.read');assert.equal(session.lc9_navigation.learner_only,person.learner);
    await page.locator('#content').getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await ready(page);
    const nav=page.locator('#nav');
    assert.equal(await nav.locator('[data-action="plan.read"][aria-current="page"]').count(),1);
    assert.equal(await nav.locator('[data-action="center.read"],[data-action="lc9.leadership.read"],[data-action="mentoring.view"]').count(),0);
    const keys=await nav.locator('[data-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.action));
    assert.equal(keys.length,new Set(keys).size);assert(keys.every(a=>session.workspace_actions.includes(a)));
    assert(!((await nav.textContent()).includes('Наставники и ВТ')));
    const content=page.locator('#content');
    const period=key=>{
     const d=new Date(person.day+'T00:00:00Z'),y=d.getUTCFullYear(),m=d.getUTCMonth();
     if(key==='upcoming')return {from:person.day,to:new Date(d.getTime()+30*86400000).toISOString().slice(0,10)};
     const start=key==='year'?0:key==='quarter'?Math.floor(m/3)*3:m,span=key==='year'?12:key==='quarter'?3:1;
     return {from:new Date(Date.UTC(y,start,1)).toISOString().slice(0,10),to:new Date(Date.UTC(y,start+span,0)).toISOString().slice(0,10)};
    };
    const assertPeriod=key=>{const p=period(key);return Promise.all([field(content,'from').evaluate(e=>e.value).then(v=>assert.equal(v,p.from)),field(content,'to').evaluate(e=>e.value).then(v=>assert.equal(v,p.to))])};
    await assertPeriod('month');
    for(const [key,label] of [['quarter','Квартал'],['year','Год'],['month','Месяц'],['upcoming','Ближайшие 30 дней']]){
     const [response]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',...period(key)}),content.getByRole('button',{name:label,exact:true}).click()]);
     const d=await checked(response);assert.equal(d.mode,'plan');assert.equal(d.from,period(key).from);assert.equal(d.to,period(key).to);await assertPeriod(key);
    }
    await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();
    console.log('LC9_MYPLAN_DEFAULT_CALENDAR_MONTH_AND_FULL_PERIODS_OK',width,person.learner?'learner':'instructor');
    console.log('LC95_CLEAN6F_NATIVE_PERSONAL_FULL_PERIODS_OK',width,person.learner?'learner':'instructor');
    if(person.learner){
     for(const a of ['sop.constructor','sop.read_history','frv.read','instruction.view'])assert.equal(await nav.locator('[data-action="'+a+'"]').count(),0,a);
     assert.deepEqual(keys,['plan.read','calendar.read','sop.read_effective']);
     const ownCard=async(label,heading)=>{
      const response=wait(page,'person/card','GET',{id:session.person_id});
      await content.getByRole('button',{name:label,exact:true}).click();
      const d=await checked(await response);assert.equal(d.person.id,session.person_id);
      await content.getByRole('heading',{name:heading,exact:true}).waitFor();await ready(page);return d;
     };
     await ownCard('Мои компетенции','Мои компетенции');
     const own=content.getByRole('heading',{name:'Мои компетенции',exact:true}).locator('xpath=..');
     for(const label of ['Факт','Цель','Источник цели','Допуск','Следующий шаг'])assert.equal(await own.locator('thead th').filter({hasText:new RegExp('^'+label+'$')}).count(),1);
     const personal=await ownCard('Мои рабочие места','Рабочие назначения');
     const personRoot=content.getByRole('heading',{name:'Карточка сотрудника · '+personal.person.display_name,exact:true}).locator('xpath=..');
     await inspectCardTabs({page,root:personRoot,expected:personTabs(personal),bodyOffset:2,ready,evidenceDir,tag:'person-learner-'+width});
     await personRoot.locator('button[data-tab="library"]').click();await ready(page);
     const related=personal.sections.find(s=>s.action==='sop.read_history');
     assert(related&&related.items.some(x=>x.state==='effective'));
     const sopRecords=personRoot.getByRole('heading',{name:'Связанные редакции СОП',exact:true}).locator('xpath=..');
     await sopRecords.waitFor();
     const documentStates=await sopRecords.locator('td[data-label="Состояние"]').allTextContents();
     assert.equal(documentStates.filter(x=>x==='Действует').length,related.items.filter(x=>x.state==='effective').length);
     assert(!documentStates.includes('effective'));
     console.log('LC95_RELEASE1B_NATIVE_PERSON_CARD_TERMINOLOGY_OK',width);
     const catalog=nav.locator('[data-action="sop.read_effective"]'),group=catalog.locator('xpath=ancestor::details');
     if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
     if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
     await catalog.click();await content.getByRole('button',{name:'Мои замечания',exact:true}).waitFor();await ready(page);
     assert.equal(await nav.locator('[data-action="remarks.read"]').count(),0);
     console.log('LC95_CLEAN4D2C1_NATIVE_LEARNER_PERSONAL_PLAN_AND_CATALOG_BROWSER_OK',width);
    }else{
     assert.equal(await nav.locator('[data-action="instruction.view"]').count(),0);assert(session.workspace_actions.includes('instruction.view'));
     assert.equal(await nav.locator('[data-action="sop.constructor"]').count(),1);
    }
    await inspectCatalogCard(page,person.revisionId,person.learner?'learner':'instructor');
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4D2A_NATIVE_PERSONAL_NAV_BROWSER_OK',width,person.learner?'learner':'instructor');
   }finally{await ctx.close()}
  }
 }

 async function inspectContextSwitch({login,password,a,b,revoke}){
  for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);
    await page.locator('#content [data-dash-grant]').waitFor();await ready(page);assert.equal(await page.locator('#content [name="role_grant_id"]').count(),0);
    const nav=page.locator('#nav'),picker=nav.locator('#lc9-workspace-choice'),open=nav.getByRole('button',{name:'Открыть пространство',exact:true}),content=page.locator('#content');
    const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
    const switchTo=async x=>{
     await ready(page);await showNav();await picker.selectOption(x.grantId);
     const view=wait(page,'center/role-view','GET',{grant_id:x.grantId});await open.click();const d=await checked(await view);
     assert.equal(d.choice.grant_id,x.grantId);assert.equal(d.choice.unit_id,x.unit);assert.deepEqual(d.choice.units.map(u=>u.id),[x.unit]);
     await content.locator('[data-dash-grant="'+x.grantId+'"]').waitFor();await ready(page);
     assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
     assert.equal(await content.getByRole('button',{name:'Открыть общие показатели',exact:true}).count(),0);
     assert.deepEqual((await nav.locator('[data-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.action))).sort(),['center.read','mentoring.view'].sort());
     assert.equal(await picker.inputValue(),x.grantId);
    };
    await switchTo(b);await switchTo(a);await switchTo(b);
    if(width===390){
     await revoke();
     // Session polling must close the former scope, not replace it with A.
     await content.getByRole('heading',{name:'Рабочее пространство недоступно',exact:true}).waitFor({timeout:30000});await ready(page);
     assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
     assert.equal(await nav.locator('[data-action]').count(),0);
     assert.equal(await picker.locator('option[value="'+b.grantId+'"]:disabled').count(),1);
     await showNav();await picker.selectOption('');
     const back=wait(page,'center/role-view','GET',{grant_id:a.grantId});await open.click();await checked(await back);await ready(page);
     assert.equal(await picker.count(),0);assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
     assert(await nav.locator('[data-action="plan.read"]').count());
    }
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4D2B_NATIVE_CONTEXT_SWITCH_BROWSER_OK',width);
   }finally{await ctx.close()}
  }
 }
 async function inspectNativeMenu({adminLogin,adminPassword,learnerLogin,learnerPassword,personId,code}){
  for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
   const verifyLearnerMenu=async expected=>{
   const other=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),p=await other.newPage();
   try{
    await p.goto(origin);await p.locator('#login [name=login]').fill(learnerLogin);await p.locator('#login [name=password]').fill(fixtureSecret(learnerPassword));
    const w=wait(p,'login','POST');await p.getByRole('button',{name:'Войти',exact:true}).click();const session=(await checked(await w)).user;await ready(p);
    assert.deepEqual(await p.locator('#nav [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action)),expected.map(x=>x.action));
    assert.equal(await p.locator('#nav [data-group="Ещё"] [data-action="sop.read_effective"]').count(),1);
    assert.deepEqual(session.lc9_navigation.menu.filter(x=>x.place!=='hidden'),expected);
    return session;
   }finally{await other.close()}
   };
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(adminLogin);await page.locator('#login [name=password]').fill(fixtureSecret(adminPassword));
    const w=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await w);await page.locator('#workspace').waitFor();await ready(page);
    const nav=page.locator('#nav'),content=page.locator('#content'),link=nav.locator('[data-action="lc9.access.manage"]');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    await openSection(link);await link.click();
    await content.getByRole('button',{name:'Настройка штатных меню',exact:true}).click();await ready(page);
    await content.locator('[name="native_menu_code"]').selectOption(code);await content.getByRole('button',{name:'Открыть меню',exact:true}).click();
    const rows=content.locator('.lc81-menu-editor-row');await rows.first().waitFor();
    assert.deepEqual(await rows.evaluateAll(ns=>ns.map(n=>n.dataset.action)),['calendar.read','plan.read','sop.read_effective']);
    await rows.nth(1).getByRole('button',{name:'Выше',exact:true}).click();
    assert.deepEqual(await rows.evaluateAll(ns=>ns.map(n=>n.dataset.action)),['plan.read','calendar.read','sop.read_effective']);
    if(width===1440)await rows.first().locator('[draggable=true]').dragTo(rows.nth(1));else await rows.first().getByRole('button',{name:'Ниже',exact:true}).click();
    assert.deepEqual(await rows.evaluateAll(ns=>ns.map(n=>n.dataset.action)),['calendar.read','plan.read','sop.read_effective']);
    const readCatalog=async()=>checked(await qaRead(ctx.request,origin+'/api/lc81/lc9/native-menu'));
    const originalMenu=(await readCatalog()).roles.find(r=>r.code===code);assert(originalMenu);
    const changed=[originalMenu.items[1],originalMenu.items[0],originalMenu.items[2]];
    await rows.nth(1).getByRole('button',{name:'Выше',exact:true}).click();
    const publish=content.locator('form').filter({has:page.getByRole('button',{name:'Опубликовать меню',exact:true})});
    await publish.locator('[name=note]').fill('Публикация через UI QA '+width);
    await publish.locator('[name=confirmed]').check();
    const [publishedResponse]=await Promise.all([wait(page,'lc9/native-menu','POST'),publish.getByRole('button',{name:'Опубликовать меню',exact:true}).click()]);
    const published=await checked(publishedResponse);
    assert.equal(published.version,originalMenu.version+1);assert.deepEqual(published.items,changed);
    await content.getByRole('heading',{name:originalMenu.title+' · версия '+published.version,exact:true}).waitFor();await ready(page);
    const afterPublish=await verifyLearnerMenu(changed);
    await content.getByRole('button',{name:'Вернуть версию '+originalMenu.version,exact:true}).click();
    const restore=content.locator('form').filter({has:page.getByRole('button',{name:'Опубликовать восстановление',exact:true})});
    await restore.locator('[name=note]').fill('Восстановление через UI QA '+width);
    await restore.locator('[name=confirmed]').check();
    const [restoredResponse]=await Promise.all([wait(page,'lc9/native-menu','POST'),restore.getByRole('button',{name:'Опубликовать восстановление',exact:true}).click()]);
    const restored=await checked(restoredResponse);assert.equal(restored.version,published.version+1);assert.equal(restored.restored_from,originalMenu.version);assert.deepEqual(restored.items,originalMenu.items);
    await content.getByRole('heading',{name:originalMenu.title+' · версия '+restored.version,exact:true}).waitFor();await ready(page);
    const afterRestore=await verifyLearnerMenu(originalMenu.items);
    assert.deepEqual(afterRestore.permissions,afterPublish.permissions);assert.deepEqual(afterRestore.workspace_actions,afterPublish.workspace_actions);assert.notEqual(afterRestore.access_stamp,afterPublish.access_stamp);
    console.log('LC95_CLEAN6E_NATIVE_MENU_BROWSER_PUBLISH_FRESH_LOGIN_RESTORE_OK',width);
    await content.getByRole('button',{name:'Телефон',exact:true}).click();await content.locator('[data-preview=mobile]').waitFor();
    await content.locator('[name="person_id"]').selectOption(personId);
    const inspected=wait(page,'admin/lc9-effective-access','GET',{person_id:personId});await content.getByRole('button',{name:'Проверить фактическое меню',exact:true}).click();await checked(await inspected);
    const actual=content.getByRole('heading',{name:'Фактическое меню сотрудника',exact:true}).locator('xpath=..');await actual.waitFor();
    assert.deepEqual(await actual.locator('[data-preview=desktop] [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action)),['calendar.read','plan.read','sop.read_effective']);
    assert.deepEqual(errors,[]);
   }finally{await ctx.close()}

  }
 }
 async function inspectReportLink({login,password,id,unitId,day}){
  for(const width of [1440,390]){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const w=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await w);await page.locator('#workspace').waitFor();await ready(page);
   const link=page.locator('#nav [data-action="analytics.read"]'),content=page.locator('#content');
   // Mobile navigation is collapsed after login. Open it before waiting
   // for the report request, as in the other native work scenarios.
   const menu=page.locator('#menu');
   if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   await openSection(link);await link.waitFor({state:'visible'});
   const [loaded]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),link.click()]);
   const operational=await checked(loaded);await ready(page);
   await content.getByRole('heading',{name:'Аналитика за период',exact:true}).waitFor();
   assert(operational.audit_insights);assert.equal(await content.locator('[data-ux-audit-analytics]').count(),1);assert.equal(await content.locator('[data-ux-roi-analytics]').count(),0);
   // LC9 financial detail has exactly one entry point, ROI. The protected
   // shared projection may still serve authorized aggregates and ROI,
   // but the general analytics UI must not expose the financial report.
   const hiddenMetric=operational.metrics.find(m=>m.id==='effect_pending');assert(hiddenMetric);
   assert.equal(await content.getByText(hiddenMetric.label,{exact:true}).count(),0);
   assert.equal(await content.getByRole('button',{name:'Экономическая эффективность',exact:true}).count(),0);
   assert.equal(await content.getByRole('heading',{name:'Подробный отчёт ROI',exact:true}).count(),0);
   assert.equal(await content.getByRole('heading',{name:'Подтверждённые денежные факты · валюты не суммируются',exact:true}).count(),0);
   const roiLink=page.locator('#nav [data-action="roi.read"]');
   if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   await openSection(roiLink);await roiLink.waitFor({state:'visible'});await roiLink.click();
   await content.getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
   const [roiLoaded]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).click()]);
   await checked(roiLoaded);await content.getByRole('heading',{name:'Подробный отчёт ROI',exact:true}).waitFor();await ready(page);
   const controls=content.getByRole('heading',{name:'Область и период',exact:true}).locator('xpath=..');await controls.waitFor();
   await field(controls,'unit_id').selectOption(unitId);await field(controls,'from').fill(day.slice(0,7)+'-01');await field(controls,'to').fill(day);
   const scope={kind:'analytics.read',unit_id:unitId,from:day.slice(0,7)+'-01',to:day},view=wait(page,'center/view','GET',scope);
   await controls.getByRole('button',{name:'Обновить',exact:true}).click();const report=await checked(await view);await ready(page);
   const metric=report.metrics.find(m=>m.id==='effect_pending');assert.equal(metric.value,1);
   // Exact DOM text, not the responsive ARIA name with data-label prefix.
   const metricRow=content.locator('tbody tr').filter({has:page.getByText(metric.label,{exact:true})});
   await metricRow.waitFor({state:'visible'});assert.equal(await metricRow.count(),1);
   const query={...scope,id:'effect_pending',offset:'0'};
   const [e]=await Promise.all([wait(page,'center/evidence','GET',query),metricRow.getByRole('button',{name:'Раскрыть расчёт',exact:true}).click()]);
   assert((await checked(e)).items.some(x=>x.route?.id===id));await ready(page);
   const evidence=content.getByRole('heading',{name:metric.label,exact:true}).locator('xpath=..');
   const check=wait(page,'center/evidence','GET',query),card=wait(page,'roi/detail','GET',{id});
   await evidence.getByRole('button',{name:'Открыть эффект',exact:true}).click();await checked(await check);assert.equal((await checked(await card)).id,id);await ready(page);
   const back=wait(page,'center/evidence','GET',query);await content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click();await checked(await back);await ready(page);
   assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);assert.deepEqual(errors,[]);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),width+' report overflow');
   console.log('LC95_CLEAN6K2_NATIVE_ROI_SINGLE_ENTRY_EXACT_SOURCE_RETURN_BROWSER_OK',width);
   // Preserve the established CI marker for protected source drill-down.
   console.log('LC95_CLEAN4D2D2_NATIVE_ANALYTICS_EXACT_SOURCE_RETURN_BROWSER_OK',width);
  }finally{await ctx.close()}
  }
 }
 async function changeTemporary({login,temporary,newPassword,width}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(temporary);
   const [response]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);assert((await checked(response)).user.password_change_required);
   const heading=page.getByRole('heading',{name:'Обязательная смена временного пароля',exact:true});
   await heading.waitFor();await ready(page);assert(!await page.locator('#nav').isVisible());assert.equal(await page.locator('#lc82-bell').count(),0);
   assert.equal((await qaRead(ctx.request,origin+'/api/lc81/resources?action=sop.read_effective')).status(),403);
   await page.reload();await heading.waitFor();await ready(page);
   const content=page.locator('#content');await field(content,'current_password').fill(temporary);await field(content,'new_password').fill(newPassword);await field(content,'new_password_confirm').fill(newPassword);
   const [changed]=await Promise.all([wait(page,'password/change','POST'),content.getByRole('button',{name:'Сменить временный пароль',exact:true}).click()]);await checked(changed);
   await page.locator('#login-panel').waitFor();
   await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(newPassword);
   const [relogged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);assert(!(await checked(relogged)).user.password_change_required);
   await page.locator('#workspace').waitFor();await ready(page);assert(await page.locator('#nav [data-action]').count()>0);assert.deepEqual(errors,[]);
   console.log('LC95_CLEAN5_TEMPORARY_PASSWORD_BROWSER_OK',width);
  }finally{await ctx.close()}
 }
 // UX-6: exactly five permitted records and one actual foreign record on
 // the same date, seeded by ordinary commands on the private annual copy.
 async function inspectUx6Calendar({login,password,day,ids,foreignId},dir){
  assert.equal(ids.length,5);assert.equal(new Set([...ids,foreignId]).size,6);
  const from=day.slice(0,7)+'-01',to=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).toISOString().slice(0,10);
  const report=[];
  for(const width of [1440,1024,390,320]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<=390?844:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(String(e.message||e).slice(0,200)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
    const {user}=await checked(logged);assert(user.workspace_actions.includes('calendar.read'));
    await page.locator('#workspace').waitFor();await ready(page);
    const content=page.locator('#content'),nav=page.locator('#nav [data-action="calendar.read"]');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    await openSection(nav);
    const [initial]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar'}),nav.click()]);await checked(initial);
    await content.locator('[data-calendar-view=month]').waitFor();await ready(page);
    await field(content,'month').fill(day.slice(0,7));
    const [opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),content.getByRole('button',{name:'Обновить',exact:true}).click()]);
    const view=await checked(opened);await ready(page);
    const rows=view.items.filter(x=>x.date===day);assert.equal(rows.length,5);
    assert.deepEqual(new Set(rows.map(x=>x.route?.id)),new Set(ids));assert(rows.every(x=>x.route?.type==='task'));
    assert(!view.items.some(x=>x.route?.id===foreignId));
    assert.equal((await qaRead(ctx.request,origin+'/api/lc81/tasks/detail?id='+encodeURIComponent(foreignId))).status(),404);
    const cell=content.locator('button[data-calendar-day="'+day+'"]');await cell.waitFor();assert.equal(await cell.count(),1);
    assert.equal(await cell.getAttribute('data-count'),'5');
    assert.deepEqual(await cell.locator('.ux-cal-event').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),rows.slice(0,2).map(x=>x.key));
    assert.equal(await cell.locator('.ux-cal-extra').textContent(),'Ещё 3');
    const scope=field(content,'calendar_scope');
    const selectScope=async value=>{const [r]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),scope.selectOption(value)]);await checked(r);await ready(page);};
    assert(rows.every(x=>x.calendar_filter.mine));
    await selectScope('service');await cell.waitFor();assert.equal(await cell.getAttribute('data-count'),'0');
    await selectScope('mine');await cell.waitFor();assert.equal(await cell.getAttribute('data-count'),'5');
    const kind=field(content,'calendar_type');const [filtered]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),kind.selectOption(rows[0].type)]);await checked(filtered);await ready(page);
    assert.equal(await cell.getAttribute('data-count'),'5');
    assert.equal(await cell.locator('.ux-cal-event').first().isVisible(),width>390);
    if(width<=390){assert(await cell.locator('.ux-cal-count').isVisible());assert.equal(await cell.locator('.ux-cal-count').textContent(),'5')}
    await cell.click();assert.equal(await cell.getAttribute('aria-pressed'),'true');
    const agenda=content.locator('[data-calendar-agenda]');assert.equal(await agenda.getAttribute('data-calendar-day'),day);
    const keys=()=>agenda.locator('tr[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey));
    assert.deepEqual(await keys(),rows.map(x=>x.key));assert.equal(await agenda.locator('tr[data-calendar-key]').count(),5);
    await cell.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux6-calendar-5plus1-'+width+'.png'),animations:'disabled'});
    await agenda.screenshot({path:path.join(dir,'ux6-calendar-agenda-'+width+'.png'),animations:'disabled'});
    // Follow a record hidden behind the desktop "Ещё 3", not the first badge.
    const event=rows[4],row=agenda.locator('tr[data-calendar-key="'+event.key+'"]');
    const [fresh,detail]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),wait(page,'tasks/detail','GET',{id:event.route.id}),row.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
    assert((await checked(fresh)).items.some(x=>x.key===event.key&&x.route?.id===event.route.id));
    const d=await checked(detail);assert.equal(d.id,event.route.id);assert.equal(d.title,event.title);
    const record=content.locator('[data-lc9-linked-record]');await record.getByRole('heading',{name:event.title,exact:true}).waitFor();await ready(page);
    await record.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux6-calendar-record-'+width+'.png'),animations:'disabled'});
    const [returned]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
    const after=await checked(returned);await ready(page);await content.locator('button[data-calendar-day="'+day+'"][aria-pressed="true"]').waitFor();
    assert.equal(await agenda.getAttribute('data-calendar-day'),day);assert.deepEqual(await keys(),rows.map(x=>x.key));
    assert.deepEqual(after.items.filter(x=>x.date===day).map(x=>x.key),rows.map(x=>x.key));
    assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);
    assert(await cell.evaluate(n=>n===document.activeElement),'Calendar day focus must be restored');
    assert.equal(await scope.inputValue(),'mine');assert.equal(await kind.inputValue(),rows[0].type);
    assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));assert.deepEqual(errors,[]);
    await cell.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux6-calendar-return-'+width+'.png'),animations:'disabled'});
    report.push({width,day,visible:5,foreignDenied:true,openedHiddenRecord:true,returnedToDay:true});
    console.log('LC9_UX6_CALENDAR_EXACT_FIVE_PLUS_FOREIGN_RETURN_OK',width);
   }finally{await ctx.close()}
  }
  return report;
 }
 // Close by the real UI confirmation, never dismiss it implicitly or retry
 // a failed click. Exercise the access mask without altering any session result.
 async function closeUx6Editor(page,host,{accept=true,masked=false}={}){
  const button=host.getByRole('button',{name:'Закрыть редактор',exact:true});
  if(!masked)await ready(page);
  assert(await button.isVisible());assert(await button.isEnabled());
  page.removeAllListeners('dialog');
  try{
   const confirmation=page.waitForEvent('dialog').then(async dialog=>{
    const type=dialog.type(),message=dialog.message();
    const expected=type==='confirm'&&message==='Закрыть рабочую копию без сохранения в каталог?';
    if(expected&&accept)await dialog.accept();else await dialog.dismiss();
    assert(expected,'Expected the ordinary local draft confirmation, received '+type+': '+message);
   });
   await Promise.all([confirmation,button.click()]);
   await host.waitFor({state:accept?'detached':'attached'});
  }finally{page.on('dialog',d=>d.dismiss())}
  if(!masked)await ready(page);
 }
 async function inspectUx6MaskedClose(page,host,frame){
  // Hold a genuine session request at the transport, not a mocked result.
  // Emit the same focus event as returning from an iframe to the parent.
  // This isolates the race deterministically without changing credentials.
  await ready(page);
  let release;const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/api/lc81/session',async route=>{await gate;await route.continue()},{times:1});
  try{
   const requested=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/lc81/session'&&r.method()==='GET');
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await requested;
   // If a periodic probe supplied the held request, focus still masks it.
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.locator('html.lc81-access-check').waitFor();
   assert.equal(await frame.isVisible(),false);
   assert.equal(await host.locator('.lc81-library-preview').isVisible(),false);
   assert.equal(await host.locator('.editor-host-note').isVisible(),false);
   assert.equal(await host.locator('.editor-host-bar strong').isVisible(),false);
   assert.equal(await page.locator('#workspace').isVisible(),false);
   await closeUx6Editor(page,host,{accept:false,masked:true});
   assert.equal(await host.count(),1);assert.equal(await frame.isVisible(),false);
   await closeUx6Editor(page,host,{accept:true,masked:true});
   assert.equal(await host.count(),0);assert.equal(await page.locator('#workspace').isVisible(),false);
   console.log('LC9_UX6_LOCAL_CLOSE_WITH_ACCESS_MASK_CONFIRM_CANCEL_OK');
  }finally{release()}
  await ready(page);
 }
 // UX-6 annual checkpoint: use the real, already confirmed monthly sheet.
 // Verify two distinct row/column selections, not just class counts.
 // UX-7: real combined annual accounts; no fabricated role/grant switch.
 // UX-7: one exact recurrence -> original audit -> existing corrective
 // action -> actual verified subsequent audit, through ordinary controls.
 // The fixture is fixed by server-issued identities, not labels or guesses.
 async function inspectUx7RepeatChain({login,password,scope,versionId,repeat,evidence,initial,task,subsequent,criterionId},dir){
  const results=[],source=evidence.items.find(x=>x.route?.type==='audit'&&x.route.id===initial.id);
  assert(source&&source.criterion_id===criterionId);
  const initialQuestion=initial.questions.find(q=>q.id===criterionId),laterQuestion=subsequent.questions.find(q=>q.id===criterionId);
  assert.equal(initialQuestion.response,'no');assert.equal(laterQuestion.response,'yes');
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({login,password,width},async({page,content,go})=>{
    const writes=[];
    page.on('request',r=>{if(r.method()==='POST'&&/\/(?:tasks\/(?:create|change|implement)|quality\/(?:planned-audit\/(?:draft|submit)|void))$/.test(new URL(r.url()).pathname))writes.push(new URL(r.url()).pathname)});
    const snap=async(locator,step)=>{
     await locator.scrollIntoViewIfNeeded();await ready(page);
     await page.screenshot({path:path.join(dir,'ux7-repeat-'+step+'-'+width+'.png'),animations:'disabled'});
    };
    await go('analytics.read','center/view',{kind:'analytics.read'});
    const filters=content.locator('.ux-analysis-scope');await filters.waitFor();
    await field(filters,'unit_id').selectOption(scope.unit_id);
    await field(filters,'from').fill(scope.from);await field(filters,'to').fill(scope.to);
    const [filtered]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read',...scope}),filters.getByRole('button',{name:'Обновить',exact:true}).click()]);
    const analysis=await checked(filtered);await ready(page);assert.deepEqual(analysis.scope,scope);
    const group=analysis.audit_insights.groups.find(x=>x.version_id===versionId);assert(group?.availability==='available');
    const chart=content.locator('[data-ux-audit-analytics]'),tab=chart.locator('button[data-version="'+versionId+'"]');
    assert.equal(await tab.innerText(),'Аудит первого уровня · версия '+group.version);
    if(await tab.getAttribute('aria-pressed')!=='true')await tab.click();
    await ready(page);
    const row=group.repeated.find(x=>x.id===repeat.id);assert.deepEqual(row,repeat);assert(row.fact_count>=2);
    const repeatControl=chart.locator('button[data-ux-insight-id="'+row.id+'"]');
    assert.equal(await repeatControl.count(),1);assert.equal(await repeatControl.getAttribute('data-count'),String(evidence.total));
    await snap(repeatControl,'recurrence');
    const query={kind:'analytics.read',...scope,id:row.id};
    const [loaded]=await Promise.all([wait(page,'center/evidence','GET',query),repeatControl.click()]);
    assert.deepEqual(await checked(loaded),evidence);await ready(page);
    const list=content.locator('[data-ux-insight-evidence="'+row.id+'"]');await list.waitFor();
    assert.equal(evidence.source,'auditRegistry → summarizeAudits');
    assert(evidence.items.every(x=>x.state==='final'));
    assert.equal(await list.getByText('Реестр аудитов · расчёт по критериям',{exact:false}).count(),1);
    assert.deepEqual(await list.locator('td[data-label="Состояние"]').allTextContents(),evidence.items.map(()=> 'Зарегистрировано'));
    assert(!(await list.innerText()).includes('auditRegistry'));
    assert(!(await list.innerText()).includes('summarizeAudits'));
    if(evidence.definition===evidence.rules)assert.equal(await list.getByText(evidence.definition,{exact:true}).count(),1);
    const sourceControl=list.locator('button[data-ux-source-key="'+source.key+'"]');
    assert.equal(await sourceControl.count(),1);assert.equal(await sourceControl.innerText(),'Открыть аудит');
    await snap(sourceControl,'evidence');
    const [refreshed,opened]=await Promise.all([wait(page,'center/evidence','GET',query),wait(page,'quality/detail','GET',{kind:'audit',id:initial.id}),sourceControl.click()]);
    assert.deepEqual(await checked(refreshed),evidence);assert.deepEqual(await checked(opened),initial);await ready(page);
    const record=content.locator('[data-lc9-linked-record]');await record.waitFor();
    const originCard=record.getByRole('heading',{name:'Аудит · '+initial.mentor,exact:true}).locator('xpath=..');
    await originCard.waitFor();assert.equal(initial.related_tasks.filter(x=>x.id===task.id&&x.relation==='source'&&x.state==='verified').length,1);
    const related=originCard.getByRole('heading',{name:'Связанные мероприятия',exact:true}).locator('xpath=..');
    const taskRow=related.locator('tbody tr').filter({has:page.getByText(task.title,{exact:true})});assert.equal(await taskRow.count(),1);
    assert.equal(await taskRow.getByText('Исходное отклонение',{exact:true}).count(),1);
    await snap(taskRow,'original-audit');
    const [taskOpened]=await Promise.all([wait(page,'tasks/detail','GET',{id:task.id}),taskRow.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
    const actualTask=await checked(taskOpened);assert.deepEqual(actualTask,task);await ready(page);
    assert.equal(actualTask.state,'verified');assert.deepEqual(actualTask.source_link,{type:'audit',id:initial.id});
    const taskCard=record.getByRole('heading',{name:task.title,exact:true}).locator('xpath=..');await taskCard.waitFor();
    const verified=actualTask.verification.filter(x=>x.outcome==='effective'&&x.evidence_link?.type==='audit'&&x.evidence_link.id===subsequent.id);assert.equal(verified.length,1);
    const verificationRow=taskCard.locator('tbody tr').filter({has:page.getByRole('button',{name:'Открыть повторный аудит',exact:true})}).filter({has:page.locator('time[datetime="'+verified[0].checked_at+'"]')});
    assert.equal(await verificationRow.count(),1);assert.equal(await verificationRow.getByText('Эффект подтверждён',{exact:true}).count(),1);
    const time=verificationRow.locator('time.lc9-verification-time');
    assert.equal(actualTask.verification_time_zone,'Asia/Novokuznetsk');
    assert.equal(verified[0].checked_at_local,'05.11.2026 09:00');
    assert.equal(await time.getAttribute('datetime'),verified[0].checked_at);
    assert.equal(await time.innerText(),'05.11.2026 09:00');
    const party=taskCard.locator('[data-task-participants]');
    assert.equal(actualTask.same_participant,true);assert.deepEqual(await party.locator('p').allTextContents(),['Ответственный / сотрудник: '+task.owner]);
    const twins=await page.evaluate(async()=>{const {taskPartyLabels}=await import('/training-ui.js');return taskPartyLabels({owner:'Учебный Тёзка',subject:'Учебный Тёзка',same_participant:false})});
    assert.deepEqual(twins,['Ответственный: Учебный Тёзка','Сотрудник: Учебный Тёзка']);
    await time.scrollIntoViewIfNeeded();
    assert(await time.evaluate(n=>{const r=document.createRange();r.selectNodeContents(n);const a=[...r.getClientRects()],cell=n.closest('td').getBoundingClientRect();return a.length===1&&a[0].width>0&&a[0].left>=cell.left-1&&a[0].right<=cell.right+1&&a[0].right<=innerWidth+1}),'Verification time must fit as one line in the actual cell');
    await snap(verificationRow,'corrective-action');
    await snap(time,'verification-time');
    console.log('LC9_UX7F_TASK_DATE_PARTICIPANTS_OK',width);
    const [auditOpened]=await Promise.all([wait(page,'quality/detail','GET',{kind:'audit',id:subsequent.id}),verificationRow.getByRole('button',{name:'Открыть повторный аудит',exact:true}).click()]);
    const after=await checked(auditOpened);assert.deepEqual(after,subsequent);assert.equal(after.state,'final');await ready(page);
    const followup=taskCard.getByRole('heading',{name:'Аудит · '+subsequent.mentor,exact:true}).locator('xpath=..');await followup.waitFor();
    assert.equal(after.related_tasks.filter(x=>x.id===task.id&&x.relation==='verification').length,1);
    const questionRow=followup.locator('tbody tr').filter({has:page.getByText(laterQuestion.question,{exact:true})});
    assert.equal(await questionRow.count(),1);assert.equal(await questionRow.getByText('Выполнено',{exact:true}).count(),1);
    await snap(questionRow,'subsequent-audit');
    const [returned]=await Promise.all([wait(page,'center/evidence','GET',query),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
    assert.deepEqual(await checked(returned),evidence);await ready(page);
    await list.waitFor();assert.equal(await record.count(),0);assert.equal(await sourceControl.count(),1);assert.deepEqual(writes,[]);
    const still=await checked(await qaRead(page.request,origin+'/api/lc81/tasks/detail?id='+encodeURIComponent(task.id)));assert.deepEqual(still,task);
    await snap(sourceControl,'returned');
    results.push({width,negativeFacts:row.fact_count,sourceResponse:'no',outcome:'effective',subsequentResponse:'yes',returned:true,unchanged:true});
    console.log('LC9_UX7_REPEAT_DEVIATION_CORRECTION_VERIFIED_AUDIT_OK',width,row.fact_count);
   });
  }
  return results;
 }
 async function inspectUx7CombinedAccounts(cases,dir){
  const results=[];
  for(const width of [1440,1024,390,320])for(const x of cases){
   await withLibraryProfile({...x,width},async({page,content,go,user:u})=>{
    const nav=page.locator('#nav'),profileCodes=u.lc9_navigation.profiles.map(p=>p.code);
    for(const role of x.profiles)assert(profileCodes.includes('LC81_TWI_'+role),x.login+' '+role);
    const keys=await nav.locator('[data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action));
    assert.equal(new Set(keys).size,keys.length);assert(keys.every(k=>u.workspace_actions.includes(k)));
    const layout=new Map([...(u.lc9_navigation.menu||[]),...(u.lc9_menu||[])].map(m=>[m.action,m]));
    assert(keys.every(k=>layout.get(k)?.place!=='hidden'));
    assert.equal(await nav.locator('details[data-group]').count(),0);
    assert.equal(await nav.locator('[aria-current="page"]').getAttribute('data-action'),u.lc9_navigation.start);
    assert(keys.includes('plan.read')&&keys.includes('calendar.read')&&keys.includes('sop.read_effective'));
    assert(!keys.includes('audit.history.read'));
    assert(!u.permissions.includes('sop.approval.director')&&!u.permissions.includes('sop.approval.publish'));
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    assert(!(await nav.innerText()).match(/Стажировка|Наставничество/i));
    const tag=x.login.replace('demo.','')+'-'+width;
    await page.screenshot({path:path.join(dir,'ux7-combined-menu-'+tag+'.png'),animations:'disabled'});
    const plan=await go('plan.read','calendar/view',{mode:'plan'});
    assert.equal(plan.mode,'plan');assert.equal(await nav.locator('[data-action="plan.read"][aria-current="page"]').count(),1);
    await content.locator('.lcux-plan').waitFor();
    assert(plan.training_roles?.learning);
    if(x.profiles.includes('INSTRUCTOR'))assert(plan.training_roles.teaching);
    await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(dir,'ux7-combined-plan-'+tag+'.png'),animations:'disabled'});
    const cal=await go('calendar.read','calendar/view',{mode:'calendar'});assert.equal(cal.mode,'calendar');
    await content.locator('[data-calendar-view="month"]').waitFor();await ready(page);
    await go('plan.read','calendar/view',{mode:'plan'});await content.locator('.lcux-plan').waitFor();
    assert.equal(await nav.locator('[data-action="plan.read"][aria-current="page"]').count(),1);
    results.push({width,profiles:x.profiles,menu:keys.length,plan:true,calendar:true,returned:true});
    console.log('LC9_UX7_COMBINED_NATIVE_MENU_PLAN_CALENDAR_OK',tag);
   });
  }
  return results;
 }
 async function inspectUx6AnnualMatrix({login,password,unitId,month,view},dir){
  assert(view.roster.length>=2&&view.columns.length>=2&&view.monthly===month&&!view.view.filtered);
  const results=[];
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({login,password,width},async({page,content,go,valueRow})=>{
    await go('matrix.read','resources',{action:'matrix.read'});
    const [index]=await Promise.all([wait(page,'matrix/periods'),content.getByRole('button',{name:'Месячные периоды матриц',exact:true}).click()]);
    const list=await checked(index);await ready(page);
    assert.equal(list.current_month,month);assert(list.units.some(x=>x.id===unitId&&x.current?.state==='active'));
    const row=await valueRow('Подразделение',view.unit);
    const [period,opened]=await Promise.all([wait(page,'matrix/periods','GET',{unit_id:unitId,month}),wait(page,'matrix/detail','GET',{id:view.id}),row.locator('td[data-label="'+month+'"]').getByRole('button',{name:'Подтверждён',exact:true}).click()]);
    assert.equal((await checked(period)).period.matrix_id,view.id);
    const actual=await checked(opened);assert.equal(actual.id,view.id);assert.equal(actual.monthly,month);assert(!actual.view.filtered);
    assert.deepEqual(actual.roster,view.roster);assert.deepEqual(actual.columns,view.columns);assert.deepEqual(actual.cells,view.cells);
    const sheet=content.locator('[data-matrix-sheet="full"]');await sheet.waitFor();await ready(page);
    assert.equal(await sheet.locator('tbody tr').count(),view.roster.length+4);
    const controls=sheet.locator('[data-ux-matrix-cell]');
    assert.equal(await controls.count(),view.roster.length*view.columns.length);
    const values=()=>controls.evaluateAll(xs=>xs.map(n=>[n.dataset.uxMatrixCell,n.textContent.trim(),n.getAttribute('data-level'),n.getAttribute('data-gap')]));
    const before=await values();
    const cell=(i,j)=>sheet.locator('[data-ux-matrix-cell="'+i+':'+j+'"]');
    const verify=async(i,j)=>{
     const p=view.roster[i],k=view.columns[j],x=view.cells[i][j],selected=cell(i,j);
     assert.equal(await selected.getAttribute('aria-pressed'),'true');
     assert.equal(await controls.and(sheet.locator('[aria-pressed="true"]')).count(),1);
     assert.equal(await sheet.locator('.ux-axis').count(),2);
     const name=sheet.locator('tbody tr').nth(i).locator('td').nth(1),header=sheet.locator('.lc9-matrix-columns th').nth(j+3);
     assert(await name.evaluate(n=>n.classList.contains('ux-axis')));
     assert(await header.evaluate(n=>n.classList.contains('ux-axis')));
     assert.equal((await name.innerText()).trim(),p.name+(p.instructor?' · И':''));
     assert.equal((await header.innerText()).trim(),k.title+(k.revision_no?' · ред. '+k.revision_no:''));
     assert.equal((await selected.innerText()).trim(),matrixCellText(x));
     const status=p.name+' · '+k.title+' · '+(x.applicability==='exclude'?'Не применяется':x.actual===null||x.actual===undefined?'Не оценено':'Факт '+x.actual)+' · Цель '+(x.target_level??'не задана');
     assert.equal(await content.locator('.ux-matrix-status').innerText(),status);
     assert.deepEqual(await values(),before,'Axis selection must not change matrix values or level/gap attributes');
    };
    // Element screenshots may scroll a sticky worksheet underneath the
    // corporate sticky page header. Settle the actual viewport below it
    // first, then verify the visible and hit-tested identity and skill.
    async function captureAxes(i,j,filename){
     await sheet.evaluate(n=>{
      const header=document.querySelector('.corp-header');
      // Desktop header is sticky, mobile header is static and may already
      // have a negative bottom. Do not scroll the sheet above the viewport.
      const top=Math.max(0,header?.getBoundingClientRect().bottom??0)+6;
      window.scrollBy(0,n.getBoundingClientRect().top-top);
     });
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     const paint=await sheet.evaluate((n,{i,j})=>{
      const r=n.getBoundingClientRect(),header=document.querySelector('.corp-header'),top=Math.max(r.top,header?.getBoundingClientRect().bottom??0,0),bottom=Math.min(r.bottom,innerHeight);
      const table=n.querySelector('table'),rows=table.tBodies[0].rows,head=table.querySelector('.lc9-matrix-columns');
      const pin=rows[i].cells[1],skill=head.cells[j+3],pinRight=pin.getBoundingClientRect().right;
      const hit=(cell,left=r.left)=>{const a=cell.getBoundingClientRect(),l=Math.max(a.left,left,r.left,0),rr=Math.min(a.right,r.right,innerWidth),tt=Math.max(a.top,top),bb=Math.min(a.bottom,bottom);if(rr-l<2||bb-tt<2)return false;const e=document.elementFromPoint((l+rr)/2,(tt+bb)/2);return e?.closest('td,th')===cell};
      return {clearOfHeader:r.top>=Math.max(0,header?.getBoundingClientRect().bottom??0)-1,identity:hit(pin),firstTwo:[hit(rows[0].cells[1]),hit(rows[1].cells[1])],skill:hit(skill,pinRight),cell:hit(rows[i].cells[j+3],pinRight),scrollLeft:n.scrollLeft,scrollTop:n.scrollTop,viewportTop:r.top};
     },{i,j});
     // Save the genuine viewport before the assertion as failure evidence.
     await page.screenshot({path:path.join(dir,filename.replace('.png','-viewport.png')),animations:'disabled'});
     assert(paint.clearOfHeader&&paint.identity&&paint.firstTwo.every(Boolean)&&paint.skill&&paint.cell,'Matrix sticky axes and selected cell must be visible and topmost: '+JSON.stringify(paint));
     await sheet.screenshot({path:path.join(dir,filename),animations:'disabled'});
    }
    const first=cell(1,1),second=cell(0,0);
    await first.scrollIntoViewIfNeeded();await first.focus();
    await verify(1,1);assert(await first.evaluate(n=>n===document.activeElement));
    await captureAxes(1,1,'ux6-annual-matrix-axis-first-'+width+'.png');
    await ready(page);await second.scrollIntoViewIfNeeded();await second.click();await ready(page);
    await verify(0,0);assert.equal(await first.getAttribute('aria-pressed'),'false');
    await captureAxes(0,0,'ux6-annual-matrix-axis-second-'+width+'.png');
    results.push({width,rows:view.roster.length,columns:view.columns.length,first:[1,1],second:[0,0],unchanged:true});
    console.log('LC9_UX6_ANNUAL_MATRIX_EXACT_AXES_OK',width,view.roster.length,view.columns.length);
   });
  }
  return results;
 }
 // UX-6 annual checkpoint: one exact native scheduled audit with a real
 // persisted incomplete draft. Check all twenty criteria and both answers.
 // The jump is presentation-only; never fill the missing criterion or submit.
 async function inspectUx6AnnualAudit({login,password,options,missing},dir){
  const results=[],draft=options.draft.audit;
  assert.equal(options.method.criteria.length,20);
  assert.equal(draft.responses.filter(x=>x.value===null).length,1);assert.equal(draft.responses[missing].value,null);
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({login,password,width},async({page,content,go})=>{
    const writes=[];page.on('request',r=>{if(r.method()==='POST'&&/\/quality\/planned-audit\/(?:draft|submit)$/.test(new URL(r.url()).pathname))writes.push(new URL(r.url()).pathname)});
    await go('audit.read','resources',{action:'audit.read'});
    const [listed]=await Promise.all([wait(page,'quality/planned-audits'),content.getByRole('button',{name:'Запланировано',exact:true}).click()]);
    const list=await checked(listed);await ready(page);
    const entry=list.items.find(x=>x.id===options.plan.id);assert(entry?.can_conduct);
    const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Источник"]').filter({has:page.getByText(entry.title,{exact:true})})}).filter({has:page.locator('td[data-label="Срок"]').filter({has:page.getByText(entry.date,{exact:true})})});
    assert.equal(await row.count(),1,'Exact scheduled audit must be uniquely reachable');
    const [opened]=await Promise.all([wait(page,'quality/planned-audit','GET',{id:options.plan.id}),row.getByRole('button',{name:'Провести аудит',exact:true}).click()]);
    const actual=await checked(opened);await ready(page);
    assert.equal(actual.plan.id,options.plan.id);assert.equal(actual.plan.rev,options.plan.rev);assert.equal(actual.draft_revision,options.draft_revision);assert.deepEqual(actual.draft.audit,draft);assert.deepEqual(actual.method.criteria,options.method.criteria);
    const primary='Проверить наблюдения',form=content.locator('form').filter({has:page.getByRole('button',{name:primary,exact:true})});
    await form.waitFor();assert.equal(await form.count(),1);
    const blocks=form.locator('fieldset[data-lc95-audit-question]');assert.equal(await blocks.count(),20);
    for(const [i,q] of actual.method.criteria.entries()){
     const block=blocks.nth(i);
     // A collapsed details section has no rendered innerText. Open the
     // actual section through its summary, including the mobile accordion,
     // and verify that each exact criterion and both options are visible.
     await openSection(block);
     const legend=block.locator('legend');await legend.waitFor({state:'visible'});
     assert.equal(await block.getAttribute('data-lc95-audit-question'),String(i+1));
     assert.equal(await legend.innerText(),q.position+'. '+q.question);
     assert.equal(await block.locator('input[type="radio"]:visible').count(),2);
     assert.deepEqual(await block.locator('input[type="radio"]').evaluateAll(xs=>xs.map(n=>[n.name,n.value,n.closest('label').textContent.trim()])),[['answer_'+i,'1','Выполнено'],['answer_'+i,'0','Не выполнено']]);
     assert.equal(await block.locator('input[type="hidden"][name="note_'+i+'"]').count(),1);
    }
    const marks=()=>form.locator('input[type="radio"]:checked').evaluateAll(xs=>xs.map(n=>[n.name,n.value]));
    const expected=draft.responses.flatMap((x,i)=>x.value===null?[]:[['answer_'+i,String(x.value)]]);
    assert.deepEqual(await marks(),expected);assert.deepEqual(actual.lesson,options.lesson);assert.equal(actual.lesson.session_id,draft.session_id);assert.equal(await content.locator('[data-audit-lesson="'+actual.lesson.id+'"][data-audit-session="'+draft.session_id+'"]').count(),1);assert.equal(await form.locator('[name="session_id"],[name="lesson_id"]').count(),0);assert.equal(await field(form,'observed_on').inputValue(),draft.observed_on);
    assert.equal(await form.getByRole('button',{name:'Исключение',exact:true}).count(),0);
    // The target must start inside a genuinely closed section: following
    // the missing-criterion link must itself reopen it and focus the radio.
    const missingSection=blocks.nth(missing).locator('xpath=ancestor::details[1]');
    assert.equal(await missingSection.count(),1);
    if(await missingSection.evaluate(n=>n.open))await missingSection.locator('summary').click();
    assert.equal(await missingSection.evaluate(n=>n.open),false);
    assert.deepEqual(await marks(),expected);
    await form.getByRole('button',{name:primary,exact:true}).click();
    const issues=content.locator('[data-lc9-audit-review] .ux-issues');await issues.waitFor();await ready(page);
    assert.equal(await issues.getAttribute('data-missing-count'),'1');assert.deepEqual(await issues.locator('ul button').allTextContents(),['К критерию '+(missing+1)]);
    assert(await issues.evaluate(n=>n===document.activeElement));assert.equal(await content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).count(),0);assert.equal(await field(form,'feedback').isVisible(),false);
    await issues.screenshot({path:path.join(dir,'ux6-annual-audit-missing-'+width+'.png'),animations:'disabled'});
    assert.equal(await missingSection.evaluate(n=>n.open),false);
    await issues.getByRole('button',{name:'К критерию '+(missing+1),exact:true}).click();
    const target=blocks.nth(missing).locator('input[type="radio"][value="1"]:focus');await target.waitFor({state:'visible'});await ready(page);
    assert.equal(await target.count(),1);assert(await target.evaluate(n=>n===document.activeElement&&n.closest('details').open));
    assert.deepEqual(await marks(),expected);assert.equal(await blocks.nth(missing).locator('input:checked').count(),0);assert.deepEqual(writes,[]);
    await blocks.nth(missing).screenshot({path:path.join(dir,'ux6-annual-audit-target-'+width+'.png'),animations:'disabled'});
    results.push({width,criteria:20,answersPerCriterion:2,missing:missing+1,previousMarksUnchanged:true,submitted:false});
    console.log('LC9_UX6_ANNUAL_AUDIT_EXACT_MISSING_CRITERION_OK',width,missing+1);
   });
  }
  return results;
 }
 // UX-6: real issue controls, the protected isolated editor and persistent
 // source-step identities, before and after the normal reorder/save operation.
 async function inspectUx6SopFields({login,password,doc,code,stepId,goodId},dir){
  const fields=['action','key_points','reason','duration','photo'],results=[];
  let current=doc;
  const phase=async(width,position,saveMode)=>{
   await withLibraryProfile({login,password,width},async session=>{
    const {page,content}=session,{row}=await openAuthorSop({...session,doc:current,code});
    const [opened]=await Promise.all([wait(page,'sop-approval/detail','GET',{id:current.revision_id}),row.getByRole('button',{name:'Согласование СОП',exact:true}).click()]);
    let detail=await checked(opened);
    const issues=content.locator('.ux-issues[aria-label="Что исправить в шагах СОП"]');
    const verify=async(pos)=>{
     await issues.waitFor();assert(detail.can_submit);assert.equal(detail.document_rev,current.rev);
     assert.deepEqual(detail.step_issues.map(x=>[x.step_id,x.position,x.field]),fields.map(f=>[String(stepId),pos,f]));
     assert.equal(await issues.locator('[data-sop-issue-field]').count(),5);
     assert.deepEqual(await issues.locator('[data-sop-issue-step]').evaluateAll(xs=>xs.map(n=>[n.dataset.sopIssueStep,n.dataset.sopIssueField])),fields.map(f=>[String(stepId),f]));
     assert(await content.getByRole('button',{name:'Отправить на согласование',exact:true}).isDisabled());
    };
    await verify(position);
    await issues.screenshot({path:path.join(dir,'ux6-sop-issues-'+position+'-'+width+'.png'),animations:'disabled'});
    for(const f of fields){
     const control=issues.locator('[data-sop-issue-step="'+stepId+'"][data-sop-issue-field="'+f+'"]');
     assert.equal(await control.count(),1);assert((await control.getAttribute('aria-label')).startsWith('Шаг '+position+':'));
     const [checkedDetail,openedEditor]=await Promise.all([wait(page,'sop-approval/detail','GET',{id:current.revision_id}),wait(page,'library/open','POST'),control.click()]);
     assert.equal((await checked(checkedDetail)).document_rev,current.rev);
     const source=await checked(openedEditor);
     assert.equal(source.context.command,'save');assert.equal(source.context.id,current.id);assert.equal(source.context.revision_id,current.revision_id);assert.equal(source.expected_revision,current.rev);
     const raw=JSON.parse(source.text);assert.equal(raw.constructor.steps[position-1].id,stepId);
     assert.equal(raw.constructor.steps.find(x=>x.id===goodId).hasPhoto,true);
     assert.equal(raw.constructor.steps.find(x=>x.id===stepId).hasPhoto,false);
     const host=page.locator('#lc81-library-host'),frame=host.locator('#lc81-editor-frame');await frame.waitFor();
     assert.equal(await frame.getAttribute('sandbox'),'allow-scripts allow-modals');
     const editor=await (await frame.elementHandle()).contentFrame();assert(editor);
     // The focus message may arrive before the normal "ready" status can be
     // observed. Wait for the actual focused field, not a transient string.
     const id=String(stepId),selector=f==='key_points'?'[data-km="'+id+'"],[data-add-km="'+id+'"]':f==='photo'?'[data-photo="'+id+'"]':'[data-step-field="'+f+'"][data-id="'+id+'"]';
     // Use browser-native selector polling. Frame.waitForFunction compiles
     // a string through eval and is forbidden by the editor's deliberate CSP.
     // Neither focus nor any application state is set by the test.
     const card=editor.locator('.step-card').filter({has:editor.locator('[data-step-field="action"][data-id="'+id+'"]')});
     const focused=card.locator(':is('+selector+'):focus');
     await focused.waitFor({state:'visible',timeout:40000});
     assert.equal(await card.count(),1);
     assert.equal(await focused.count(),1);
     assert(await focused.evaluate((node,{selector,id})=>node===document.activeElement&&node.matches(selector)&&!!node.closest('.step-card')?.querySelector('[data-step-field="action"][data-id="'+id+'"]'),{selector,id}),'Expected actual focus on the exact step and field');
     assert.equal(await editor.evaluate(()=>window.origin),'null');
     assert.deepEqual(await editor.locator('#stepsContainer [data-step-field="action"]').evaluateAll(xs=>xs.map(n=>Number(n.dataset.id))),position===2?[goodId,stepId]:[stepId,goodId]);
     await page.screenshot({path:path.join(dir,'ux6-sop-field-'+position+'-'+f+'-'+width+'.png'),animations:'disabled'});
     console.log('LC9_UX6_SOP_EXACT_FIELD_FOCUS_OK',width,position,f);
     // On the last exact issue, use the actual editor controls. Preserve the
     // five missing fields deliberately; this is a draft, never a submission.
     if(f==='photo'&&saveMode){
      if(saveMode==='reorder'){
       const up=editor.locator('[data-stage39="up"][data-id="'+stepId+'"]');assert(await up.isEnabled());await up.click();
       assert.deepEqual(await editor.locator('#stepsContainer [data-step-field="action"]').evaluateAll(xs=>xs.map(n=>Number(n.dataset.id))),[stepId,goodId]);
      }
      await editor.locator('#lc-editor-send').click();
      const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
      const [saved,reloaded]=await Promise.all([wait(page,'library/save','POST'),wait(page,'sop-approval/detail','GET',{id:current.revision_id}),preview.getByRole('button',{name:'Сохранить изменения черновика',exact:true}).click()]);
      const sent=saved.request().postDataJSON();assert.equal(sent.expected_revision,current.rev);assert.equal(sent.context.revision_id,current.revision_id);
      const next=JSON.parse(sent.text);assert.deepEqual(next.constructor.steps.map(x=>x.id),[stepId,goodId]);
      const bad=next.constructor.steps[0];assert.equal(bad.action.trim(),'');assert(!bad.keyMoments.some(x=>x.trim()));assert.equal(bad.reason.trim(),'');assert.equal(bad.durationSeconds,0);assert.equal(bad.hasPhoto,false);assert(next.photoAssets[String(goodId)]);
      const result=await checked(saved);assert.equal(result.id,current.id);assert.equal(result.revision_id,current.revision_id);assert.equal(result.rev,current.rev+1);assert.equal(result.state,'draft');
      current=result;detail=await checked(reloaded);await host.waitFor({state:'detached'});await ready(page);await verify(1);
     }else{
      if(position===2&&f==='action')await inspectUx6MaskedClose(page,host,frame);
      else await closeUx6Editor(page,host);
      console.log('LC9_UX6_SOP_FIELD_EDITOR_CLOSE_OK',width,position,f);
     }
    }
    results.push({width,position,fields:[...fields],save:saveMode||null});
    console.log('LC9_UX6_SOP_FIVE_EXACT_FIELDS_OK',width,position,saveMode||'reopen');
   });
  };
  await phase(1440,2,'reorder');
  await phase(390,1,'resave');
  await phase(1440,1,null);
  assert.equal(current.rev,doc.rev+2);
  return {checks:results,revision_increment:2};
 }
 // Native recipient forms reconcile option values and visible labels against
 // the exact API choices; actual transfer is on the isolated fixture only.
 async function inspectUx6RecipientForms({creator,transfer,ownerId,foreignId,outsiderId,taskId,day},dir){
  const selectRows=select=>select.locator('option').evaluateAll(xs=>xs.filter(n=>n.value).map(n=>[n.value,n.textContent.trim()]));
  const expected=xs=>xs.map(x=>[x.id,x.label||x.name]);
  await withLibraryProfile({...creator,width:1440},async({page,content,go})=>{
   await go('task.read','resources',{action:'task.read'});
   const [options]=await Promise.all([wait(page,'tasks/options','POST'),content.getByRole('button',{name:'Поставить задачу',exact:true}).click()]);
   const d=await checked(options),form=content.locator('form').filter({has:page.locator('[name=owner_id]')});await form.waitFor();
   const select=field(form,'owner_id');assert.deepEqual(await selectRows(select),expected(d.owners));
   assert(d.owners.some(x=>x.id===ownerId)&&d.owners.some(x=>x.id===foreignId));assert(!d.owners.some(x=>x.id===outsiderId));
   await select.selectOption(ownerId);
   assert.equal(await form.locator('[data-recipient-caption="owner_id"]').textContent(),d.owners.find(x=>x.id===ownerId).label||d.owners.find(x=>x.id===ownerId).name);
   await form.screenshot({path:path.join(dir,'ux6-recipient-create-1440.png'),animations:'disabled'});
   const [review]=await Promise.all([wait(page,'tasks/options','POST'),form.getByText('Назначить отдельную приёмку результата',{exact:true}).click()]);
   const rd=await checked(review);assert.deepEqual(review.request().postDataJSON(),{source:null,owner_id:ownerId});
   const reviewer=field(form,'reviewer_id');assert(rd.reviewers.length>0);
   await form.locator('select[name="reviewer_id"]:enabled').waitFor({state:'visible'});
   await reviewer.locator('option[value]:not([value=""])').first().waitFor({state:'attached'});
   assert.deepEqual(await selectRows(reviewer),expected(rd.reviewers));assert(!rd.reviewers.some(x=>x.id===ownerId||x.id===outsiderId));
   await form.screenshot({path:path.join(dir,'ux6-recipient-reviewer-1440.png'),animations:'disabled'});
  });
  const result=await withLibraryProfile({...transfer,width:390},async({page,content,go})=>{
   let view=await go('calendar.read','calendar/view',{mode:'calendar'});
   if(view.from!==day.slice(0,7)+'-01'){
    await field(content,'month').fill(day.slice(0,7));
    const [r]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from:day.slice(0,7)+'-01'}),content.getByRole('button',{name:'Обновить',exact:true}).click()]);view=await checked(r);await ready(page);
   }
   const event=view.items.find(x=>x.route?.type==='task'&&x.route.id===taskId);assert(event);assert.equal(event.date,day);
   await content.locator('button[data-calendar-day="'+day+'"]').click();
   const row=content.locator('[data-calendar-agenda] tr[data-calendar-key="'+event.key+'"]');
   const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id:taskId}),row.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.id,taskId);assert(d.cap.handoff);
   const record=content.locator('[data-lc9-linked-record]');await record.getByText('Передать другому исполнителю',{exact:true}).click();
   const form=record.locator('form').filter({has:page.locator('[name=owner_id]')});await form.waitFor();
   const select=field(form,'owner_id');assert.deepEqual(await selectRows(select),expected(d.handoff));
   assert(d.handoff.some(x=>x.id===foreignId));assert(!d.handoff.some(x=>x.id===ownerId||x.id===outsiderId));
   await select.selectOption(foreignId);
   const fullCaption=form.locator('[data-recipient-caption="owner_id"]');
   await fullCaption.waitFor({state:'visible'});
   assert.equal(await fullCaption.innerText(),d.handoff.find(x=>x.id===foreignId).label||d.handoff.find(x=>x.id===foreignId).name);
   assert(await fullCaption.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&getComputedStyle(n).whiteSpace==='normal'));
   await field(form,'reason').fill('UX-6 QA: проверка точной передачи');await field(form,'confirmed').check();
   await form.screenshot({path:path.join(dir,'ux6-recipient-handoff-390.png'),animations:'disabled'});
   const [saved]=await Promise.all([wait(page,'tasks/change','POST'),form.getByRole('button',{name:'Подтвердить передачу',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{id:taskId,expected_revision:d.rev,command:'handoff',fields:{owner_id:foreignId,reason:'UX-6 QA: проверка точной передачи'}});
   const result=await checked(saved);await ready(page);return result;
  });
  console.log('LC9_UX6_RECIPIENT_FORMS_EXACT_OPTIONS_HANDOFF_OK',1440,390);
  return {creation_options:true,reviewer_options:true,transfer:true,result};
 }
 // UX-1a: separate annual-fixture visual evidence, with live login,
 // actual exact grant selection and every chart value reconciled to its
 // source. Baseline-only roles are deliberately not marked transferred.
 async function inspectUxAnnualDashboards(cases,dir){
  assert(dir);await fs.mkdir(dir,{recursive:true});
  const report={widths:[1440,1024,390,320],screens:[],analytics:[],inbox:[],calendar:[],role_audit_watch:[],reference_quality:[],login_presentation:[],issues:[]};
  const save=()=>fs.writeFile(path.join(dir,'ux-annual-layout.json'),JSON.stringify(report,null,2)+'\n');
  try{
   for(const width of report.widths)for(const x of cases){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<=390?844:900}}),page=await ctx.newPage(),errors=[];
    const tag=x.profile.toLowerCase()+'-'+width;
    // Do not save failure images of the login form or raw HTTP bodies.
    page.on('pageerror',e=>errors.push(String(e.message||e).slice(0,200)));page.on('dialog',d=>d.dismiss());
    try{
     await page.goto(origin);
     await page.locator('#login [name=login]:enabled').waitFor();
     assert.equal(await page.locator('.main>.lc81-notice').isVisible(),true);assert.equal(await page.locator('.header-meta .version').innerText(),'QA');
     if(x.profile==='TRAINEE'){
      await page.locator('#login [name=login]').fill('qa-ux7f-no-such-user-'+width);await page.locator('#login [name=password]').fill('QA-invalid-login-test');
      const [bad]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
      assert.equal(bad.status(),401);await page.locator('#status.error:visible').waitFor();
      assert.equal(await page.locator('#status').innerText(),'Неверный логин или пароль');
      assert.equal(await page.locator('#workspace').isVisible(),false);await page.locator('#login [name=login]:enabled').waitFor();
     }
     await page.locator('#login [name=login]').fill(x.login);await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
     const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);const {user:u}=await checked(logged);
     await page.locator('#workspace').waitFor();await ready(page);
     assert.equal(await page.getByText('Вход выполнен',{exact:true}).count(),0);
     assert.equal(await page.locator('#status:not(.error):visible').count(),0);
     assert((await page.locator('.header-meta .version').innerText()).includes(' · QA'));
     assert.equal(await page.title(),'Центр TWI — испытательный контур');
     if(x.profile==='TRAINEE'||x.profile==='INSTRUCTOR')assert.equal(await page.locator('.main>.lc81-notice').isVisible(),true);
     report.login_presentation.push({profile:x.profile,width,receipt:false,qa_mark:true,bad_login_checked:x.profile==='TRAINEE'});
     console.log('LC9_UX7F_LOGIN_WITHOUT_RECEIPT_QA_MARK_OK',tag);
     const profile='LC81_TWI_'+x.profile,content=page.locator('#content'),nav=page.locator('#nav');
     assert(u.lc9_navigation.profiles.some(p=>p.code===profile),'Requested actual profile is missing');
     assert.equal(await nav.locator('details[data-group]').count(),0,'Native menu groups must not collapse');
     assert.equal(await nav.locator('[data-action]').evaluateAll(xs=>new Set(xs.map(x=>x.dataset.action)).size),await nav.locator('[data-action]').count());
     const expectedStart=x.start??(x.profile==='SHIFT_HEAD'?'lc9.shift.read':'center.read');
     const initialStart=u.lc9_navigation.start;
     let view=null;
     if(x.transferred){
      const choice=u.role_dashboards.find(d=>d.profile===profile);assert(choice,'Live dashboard grant missing');
      const picker=nav.locator('#lc9-workspace-choice');
      const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
      // Use the ordinary menu or the exact workspace switcher for combined
      // roles; never fabricate the account mode or grant.
      await showNav();
      if(await picker.count()&&await picker.locator('option[value="'+choice.grant_id+'"]').count()){
       await picker.selectOption(choice.grant_id);
       const opened=wait(page,'center/role-view','GET',{grant_id:choice.grant_id});
       await nav.getByRole('button',{name:'Открыть пространство',exact:true}).click();view=await checked(await opened);
      }else{
       const route=choice.leadership?'lc9.leadership.read':'center.read',action=nav.locator('[data-action="'+route+'"]');
       await openSection(action);
       const opened=wait(page,'center/role-view','GET',{grant_id:choice.grant_id});
       await action.click();view=await checked(await opened);
      }
      assert.equal(view.choice.grant_id,choice.grant_id);assert.equal(view.choice.profile,profile);
      await content.locator('.lc9-ux-dash [data-lc9-role-dashboard]').waitFor();await ready(page);
      assert.equal(await content.locator('[data-dash-role="'+profile+'"]').count(),1);assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
      assert.equal(await content.locator('.exec-kpis [data-kpi]').count(),3);
      for(const [key,id] of [['late','priority_late'],['soon','priority_soon'],['mine','priority_mine']]){
       const expected=view.priority.find(p=>p.id===id),b=content.locator('[data-kpi="'+key+'"]');assert(expected);assert.equal(await b.getAttribute('data-count'),expected.total===null?'':String(expected.total));
      }
      const days=view.priority.filter(x=>x.id.startsWith('priority_day_')),soon=view.priority.find(x=>x.id==='priority_soon');assert.equal(days.length,7);if(soon.total!==null)assert.equal(days.reduce((n,x)=>n+x.total,0),soon.total);
      for(const p of view.plan_fact||[]){if(p.availability==='available'&&p.unit_breakdown!==null)assert.equal(p.unit_breakdown.reduce((n,u)=>n+u.total,0),p.total)}
      const people=view.sections.find(x=>x.id==='instructors');if(people?.availability==='available'){
       assert.equal(await content.locator('[data-instructor-watch] .instructor-row:not(.instructor-head)').count(),Math.min(4,people.total));
       for(const kind of ['training','submission']){const k=content.locator('[data-history-gap="'+kind+'"]'),count=people.history_gaps[kind];assert.equal(await k.getAttribute('data-count'),count==null?'':String(count));if(count!=null)assert(count<=people.total)}
      }
      const chartRows=view.sections.filter(s=>s.unit_breakdown!==undefined&&s.unit_breakdown!==null);
      for(const section of chartRows){
       assert.equal(section.unit_breakdown.reduce((n,r)=>n+r.total,0),section.total);
       for(const st of section.statuses)assert.equal(section.unit_breakdown.reduce((n,r)=>n+r.statuses.find(t=>t.key===st.key).count,0),st.count);
      }
      // Reconcile one actual plotted nonzero segment per dashboard.
      const candidate=chartRows.flatMap(s=>s.unit_breakdown.flatMap(u=>u.statuses.filter(t=>t.count>0).map(t=>({section:s.id,unit:u.id,state:t.key,count:t.count})))).find(r=>!['approvals','director_approvals','director_publications'].includes(r.section));
      if(candidate){
       const seg=content.locator('[data-lc9-role-section="'+candidate.section+'"] [data-lc9-ux-unit="'+candidate.unit+'"][data-lc9-ux-state="'+candidate.state+'"]');
       assert.equal(await seg.count(),1);assert.equal(await seg.getAttribute('data-count'),String(candidate.count));
      }
      if(x.profile==='DIRECTOR'){
       const first=content.locator('.compact-main .compact-primary [data-lc9-role-section]').first();assert.equal(await first.getAttribute('data-lc9-role-section'),'director_approvals');
       assert.equal(await content.getByRole('heading',{name:'Утверждены, но ещё не введены',exact:true}).count(),1);
       assert.equal(await content.getByRole('heading',{name:'СОП на моём утверждении',exact:true}).count(),1);
       const section=view.sections.find(x=>x.id==='director_approvals');
       if(section.availability==='available')assert.equal(await first.locator('[data-lc9-ux-record]').count(),Math.min(4,section.total));
       for(const key of ['director_approvals','director_publications'])assert.equal(await content.locator('[data-lc9-role-section="'+key+'"] .dash-segment').count(),0,'Director queue must not be repeated as a generic graph');
       const mix=view.sections.find(x=>x.id==='director_queue_mix');
       assert(mix);
       const lower=content.locator('.compact-bottom'),mixPanel=lower.locator('[data-lc9-role-section="director_queue_mix"]'),sopPanel=lower.locator('[data-lc9-role-section="sop"]');
       assert.equal(await mixPanel.count(),1);assert.equal(await sopPanel.count(),1);
       const widths=await lower.evaluate(n=>{
        const ring=n.querySelector('[data-lc9-role-section="director_queue_mix"]'),sop=n.querySelector('[data-lc9-role-section="sop"]'),a=ring.getBoundingClientRect(),b=sop.getBoundingClientRect();
        return {full:n.clientWidth,ring:a.width,sop:b.width,ringBottom:a.bottom,sopTop:b.top,ringSiblings:ring.parentElement.childElementCount,sopSiblings:sop.parentElement.childElementCount};
       });
       assert(Math.abs(widths.full-widths.ring)<=2&&Math.abs(widths.full-widths.sop)<=2&&widths.sopTop>=widths.ringBottom&&widths.ringSiblings===1&&widths.sopSiblings===1,'Director sections must occupy separate full rows: '+JSON.stringify(widths));
       await mixPanel.scrollIntoViewIfNeeded();await ready(page);
       await page.screenshot({path:path.join(dir,'ux7-director-queue-'+tag+'.png'),animations:'disabled'});
       console.log('LC9_UX7_DIRECTOR_FULL_ROWS_OK',tag);
       if(mix.availability==='available'){
        assert.equal(mix.total,view.sections.find(x=>x.id==='director_approvals').total+view.sections.find(x=>x.id==='director_publications').total);
        for(const st of mix.statuses.filter(x=>x.count))assert.equal(await content.locator('[data-queue-stage="'+st.key+'"]').getAttribute('data-stage-count'),String(st.count));
       }
      }
      if(x.profile==='CHIEF_ENGINEER'){
       for(const title of ['Сводка главного инженера','СОП по подразделениям','Сроки пересмотра СОП'])assert.equal(await content.getByRole('heading',{name:title,exact:true}).count(),1);
      }
      const watch=view.sections.find(v=>v.id==='trainer_audit_watch');
      if(watch){
       const box=content.locator('[data-lc9-role-section="trainer_audit_watch"]');assert.equal(await box.count(),1);
       assert.deepEqual(watch.statuses.map(s=>s.key),['no_fact','fact']);
       assert.equal(watch.statuses[0].label,'Аудитов ещё не было');
       assert.equal(await box.getByText('Просрочено',{exact:true}).count(),0);
       if(watch.availability==='restricted'){
        assert.equal(watch.total,null);assert(watch.statuses.every(s=>s.count===null));
        assert.equal(await box.getByText('Нет доступных данных',{exact:true}).count(),1);
       }else{
        assert.equal(watch.availability,'available');
        const q=new URLSearchParams({...view.scope,section:watch.id,status:'',person_id:'',offset:'0'});
        const evidence=await checked(await qaRead(page.request,origin+'/api/lc81/center/role-evidence?'+q));
        assert.equal(evidence.total,watch.total);assert.equal(evidence.items.length,watch.total);
        assert.equal(new Set(evidence.items.map(r=>r.person_id+':'+r.unit_id)).size,evidence.total);
        for(const row of evidence.items){
         assert(view.choice.units.some(u=>u.id===row.unit_id&&u.name===row.unit));assert(!view.scope.unit_id||view.scope.unit_id===row.unit_id);
         assert(row.status==='no_fact'||row.status==='fact');assert(!row.deadline_open);
         if(row.status==='no_fact'){assert.equal(row.date,null);assert.equal(row.route,null);assert.equal(row.status_label,'Аудитов ещё не было')}
         else{
          assert(row.date<=view.day);
          if(view.choice.leadership)assert.equal(row.route,null,'Leadership date summary cannot expose audit detail route');
          if(row.route){
           assert.equal(row.route.type,'audit');
           const audit=await checked(await qaRead(page.request,origin+'/api/lc81/quality/detail?kind=audit&id='+encodeURIComponent(row.route.id)));
           assert.equal(audit.id,row.route.id);assert.equal(audit.state,'final');assert(['TWI_L1_RC1','TWI_L1_APP13'].includes(audit.method));assert.equal(audit.date.slice(0,10),row.date);
          }else assert.equal(row.route,null);
         }
        }
        assert.deepEqual(watch.preview,evidence.items.slice(0,4));
       }
       await box.scrollIntoViewIfNeeded();await ready(page);
       await page.screenshot({path:path.join(dir,'ux7f-trainer-watch-'+tag+'.png'),animations:'disabled'});
       report.role_audit_watch.push({profile:x.profile,width,availability:watch.availability,total:watch.total,statuses:watch.statuses.map(s=>({key:s.key,count:s.count}))});
       console.log('LC9_UX7F_SCOPED_TRAINER_L1_WATCH_OK',tag,watch.availability,watch.total);
      }
     }else{
      assert.equal(initialStart,expectedStart);
      await nav.locator('[data-action="'+expectedStart+'"][aria-current="page"]').waitFor({state:'attached'});
      await content.locator(':scope > *').first().waitFor({state:'visible'});
      if(x.profile==='SHIFT_HEAD')await content.locator('[data-ux-shift] .exec-kpis').waitFor();
      if(x.profile==='REFERENCE_ADMIN'){
       const panel=content.locator('[data-admin-kind="referenceAdmin"]');await panel.locator('.exec-kpis').waitFor();
       const d=await checked(await qaRead(page.request,origin+'/api/lc81/admin/lc9-organisation'));
       assert.equal(d.mode,'reference');assert.deepEqual(d.people,[]);assert.deepEqual(d.employment,[]);assert.deepEqual(d.workplaces,[]);
       const q=d.reference_quality;assert(q);assert.equal(q.import_history,null);
       for(const key of ['blocking','duplicates']){
        const kpi=panel.locator('[data-reference-kpi="'+key+'"]'),box=panel.locator('[data-reference-quality="'+key+'"]');
        assert.equal(await kpi.getAttribute('data-count'),String(q[key].length));
        assert.deepEqual(await box.locator('[data-reference-issue]').evaluateAll(xs=>xs.map(n=>n.dataset.referenceIssue)),q[key].map(r=>r.key));
       }
       const imports=panel.locator('[data-reference-kpi="imports"]');assert.equal(await imports.getAttribute('data-count'),'');assert(await imports.isDisabled());
       assert((await panel.locator('[data-reference-quality="imports"]').innerText()).includes('Нет доступных данных'));
       await panel.locator('[data-reference-quality="duplicates"]').scrollIntoViewIfNeeded();
       await page.screenshot({path:path.join(dir,'ux7f-reference-quality-'+tag+'.png'),animations:'disabled'});
       report.reference_quality.push({width,blocking:q.blocking.length,duplicates:q.duplicates.length,missing_catalogs:q.missing_catalogs,import_history:null});
       console.log('LC9_UX7F_REFERENCE_DASHBOARD_EXACT_ISSUES_OK',tag,q.blocking.length,q.duplicates.length);
      }
      if(x.profile==='ACCESS_ADMIN'){
       const panel=content.locator('[data-admin-kind="sysAdmin"]');await panel.locator('.exec-kpis').waitFor();
       const backup=panel.locator('.admin-context-row').filter({has:page.getByText('Последняя успешная резервная копия',{exact:true})}),restore=panel.locator('.admin-context-row').filter({has:page.getByText('Последняя проверка восстановления',{exact:true})});
       for(const row of [backup,restore]){assert.equal(await row.count(),1);assert.equal(await row.getByText('Нет доступных данных',{exact:true}).count(),1)}
       await backup.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux7f-backup-restore-'+tag+'.png'),animations:'disabled'});
       console.log('LC9_UX7F_BACKUP_RESTORE_SEPARATE_UNKNOWN_OK',tag);
      }
     }
     await ready(page);
     const layout=await page.evaluate(()=>{
      const r=document.documentElement,c=document.querySelector('#content'),bounds=c.getBoundingClientRect(),hero=c.querySelector('.exec-hero'),first=c.querySelector('.dash-panel'),kpis=c.querySelector('.exec-kpis');
      const rect=e=>e?Math.round(e.getBoundingClientRect().bottom+scrollY):null;
      return {overflow:Math.max(0,r.scrollWidth-innerWidth),contentWidth:Math.round(bounds.width),documentHeight:r.scrollHeight,heading:document.querySelector('#page-heading h1')?.textContent?.trim()??'',panels:c.querySelectorAll('.dash-panel').length,heroBottom:rect(hero),kpiBottom:rect(kpis),firstPanelTop:first?Math.round(first.getBoundingClientRect().top+scrollY):null,viewportHeight:innerHeight};
     });
     assert(layout.overflow<=2,'Page overflow: '+tag);assert(layout.contentWidth>0);assert(layout.heading);
     assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
     if(x.transferred||['SHIFT_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN'].includes(x.profile)){
      assert(layout.panels>0);assert(layout.kpiBottom!==null&&layout.kpiBottom<=layout.viewportHeight*.66,'Priority strip below first-screen threshold: '+tag);assert(layout.firstPanelTop!==null&&layout.firstPanelTop<=layout.viewportHeight*.72,'First working panel too low: '+tag);
     }
     await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(dir,'top-'+tag+'.png'),animations:'disabled'});
     await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await page.screenshot({path:path.join(dir,'bottom-'+tag+'.png'),animations:'disabled'});
     if(x.profile==='ACCESS_ADMIN'){
      const kpi=content.locator('[data-admin-kpi="access"]'),count=Number(await kpi.getAttribute('data-count'));await kpi.click();const evidence=content.locator('[data-admin-evidence="access"]');await evidence.waitFor();assert.equal(await evidence.locator('[data-admin-record]').count(),count);
      if(count){const first=evidence.locator('[data-admin-record]').first(),id=await first.getAttribute('data-admin-record');await first.getByRole('button',{name:'Открыть запись',exact:true}).click();await content.locator('[data-admin-request-id="'+id+'"]').waitFor();assert.equal(await content.locator('[data-admin-request-id]').count(),1)}
     }
     if(x.profile==='SHIFT_HEAD'){
      const week=content.locator('[data-shift-day]');assert.equal(await week.count(),7);
      const numbers=await week.evaluateAll(xs=>xs.map(x=>x.dataset.count));
      if(numbers.every(n=>n!=='')){const soon=content.locator('.exec-kpis button').nth(1);assert.equal(numbers.reduce((n,x)=>n+Number(x),0),Number(await soon.getAttribute('data-count')))}
      const future=content.locator('[data-shift-future]');assert.equal(await future.count(),1);
     }
     if(view){
      const kpi=content.locator('[data-kpi="soon"]');const soon=view.priority.find(x=>x.id==='priority_soon');
      if(soon.availability==='available'){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:'priority_soon'}),kpi.click()]);const e=await checked(r);assert.equal(e.total,soon.total);assert(e.items.every(x=>x.date>=view.day&&x.deadline_open));await ready(page)}
      const progress=content.locator('[data-exec-progress]');if(await progress.count()){
       const chart=await progress.locator('[data-plan-unit]').evaluateAll(xs=>xs.map(x=>[Number(x.dataset.planCount),Number(x.dataset.planDone)]));
       if(chart.length){await progress.getByRole('button',{name:'Карта состояния',exact:true}).click();const map=await progress.locator('[data-map-total]').evaluateAll(xs=>xs.map(x=>[Number(x.dataset.mapTotal),Number(x.dataset.mapDone)]));assert.deepEqual(map,chart);await progress.getByRole('button',{name:'Графики',exact:true}).click()}
      }
      if(x.profile==='TWI_PORTAL_HEAD')for(const section of view.sections.filter(x=>x.id==='roi_confirmed'||x.id==='roi_forecast'))if(section.money?.length){const v=section.money[0],b=content.locator('[data-lc9-role-section="'+section.id+'"] [data-roi-currency="'+v.currency+'"]');assert.equal(await b.getAttribute('data-roi-minor'),String(v.net_minor));const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:section.id+':'+v.currency}),b.click()]);const e=await checked(r);assert.equal(e.total,v.count);assert(e.items.every(x=>x.currency===v.currency));if(e.total<=e.limit)assert.equal(e.items.reduce((n,x)=>n+x.amount_minor,0),v.net_minor);await ready(page)}
      if(x.profile==='DIRECTOR'){
       const mix=view.sections.find(x=>x.id==='director_queue_mix'),stage=mix.statuses.find(x=>x.count>0);
       if(mix.availability==='available'&&stage){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:mix.id,status:stage.key}),content.locator('[data-queue-stage="'+stage.key+'"]').click()]);const e=await checked(r);assert.equal(e.total,stage.count);assert(e.items.every(x=>x.route.stage===(stage.key==='director_wait'?'director':'publish')));assert.equal(new Set(e.items.map(x=>x.route.id)).size,e.items.length);await ready(page)}
      }
      if(view.activity?.length){
       const tabs=content.locator('.leadership-cohorts [data-cohort]');assert.equal(await tabs.count(),view.activity.length);assert.equal(await content.locator('.leadership-cohort-body [data-lc9-role-section]').count(),1);
       const a=view.activity.at(-1);await tabs.last().click();assert.equal(await content.locator('.leadership-cohort-body [data-lc9-role-section]').getAttribute('data-lc9-role-section'),a.id);
       if(a.availability==='available'){
        const m=a.metrics.find(m=>m.value>0);if(m){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:a.id,status:m.key}),content.locator('.leadership-cohort-body [data-lc9-role-status="'+m.key+'"]').click()]);const e=await checked(r);assert.equal(e.value,m.value);assert.equal(e.total,m.records);await ready(page)}
       }
      }
      const people=view.sections.find(x=>x.id==='instructors');
      if(people?.availability==='available')for(const kind of ['training','submission'])if(people.history_gaps[kind]){
       const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:'instructor_gap_'+kind}),content.locator('[data-history-gap="'+kind+'"]').click()]);const e=await checked(r);assert.equal(e.total,people.history_gaps[kind]);assert(e.items.every(x=>x['last_'+kind].availability==='available'&&x['last_'+kind].date===null));await ready(page);
      }
      if(x.profile==='TWI_PORTAL_HEAD'){
       const section=view.sections.find(x=>x.id==='roi_confirmed');
       for(const v of section.money||[])for(const [kind,value] of [['effect',v.gross_minor],['cost',-v.cost_minor],['net',v.net_minor]]){
        const b=content.locator('.tremor-water-step[data-currency="'+v.currency+'"][data-roi="'+kind+'"]');assert.equal(await b.getAttribute('data-value'),String(value));
       }
       if(section.availability==='available')for(const [id,count] of Object.entries(section.review_counts)){
        const b=content.locator('[data-roi-review="'+id+'"]');assert.equal(await b.getAttribute('data-count'),count==null?'':String(count));
         const amounts=section.review_amounts[id];
         for(const v of amounts||[]){const loc=content.locator('[data-roi-review-amount="'+id+'"][data-currency="'+v.currency+'"]');assert.equal(await loc.count(),1);assert.equal(await loc.getAttribute('data-minor'),String(v.net_minor));}
         if(count!=null&&amounts!==null)assert.equal(amounts.reduce((n,x)=>n+x.count,0),count);
        if(count){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:id}),b.click()]);const e=await checked(r);assert.equal(e.total,count);if(id==='roi_negative_facts')assert(e.items.every(r=>r.amount_minor<0));await ready(page)}
       }
      }
      const seg=content.locator('[data-lc9-ux-unit][data-lc9-ux-state]').first();
      if(await seg.count()){
       const unit=await seg.getAttribute('data-lc9-ux-unit'),state=await seg.getAttribute('data-lc9-ux-state'),count=Number(await seg.getAttribute('data-count')),section=await seg.locator('xpath=ancestor::section[@data-lc9-role-section]').getAttribute('data-lc9-role-section');
       const [opened]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section,status:state,unit_filter:unit}),seg.click()]);
       const e=await checked(opened);assert.equal(e.total,count);assert.equal(e.unit_filter,unit);assert(e.items.every(r=>r.unit_id===unit&&r.status===state));
       await content.locator('[data-lc9-role-evidence="'+section+'"]').waitFor();await ready(page);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
      }
     }
     report.screens.push({profile:x.profile,width,transferred:!!x.transferred||['SHIFT_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN'].includes(x.profile),initialStart,layout});await save();
     // UX-3: exercise the transferred analytics against the same annual
     // fixture, separately from the 60 dashboard screens and MP baselines.
     if(['INTERNAL_TRAINER','TWI_PORTAL_HEAD'].includes(x.profile)&&u.workspace_actions.includes('analytics.read')){
      const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
      const openPage=async route=>{await showNav();const action=nav.locator('[data-action="'+route+'"]');await openSection(action);await action.click()};
      const openReport=wait(page,'center/view','GET',{kind:'analytics.read'});await openPage('analytics.read');await checked(await openReport);await ready(page);
      const load=wait(page,'center/view','GET',{kind:'analytics.read'});await content.locator('.ux-analysis-tabs [data-period=year]').click();const analysis=await checked(await load);await ready(page);
      const periodChart=content.locator('[data-lc9-period-analytics]');await periodChart.waitFor();
      await periodChart.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux13-period-'+tag+'.png'),animations:'disabled'});
      const pbar=periodChart.locator('[data-period-evidence]').first();if(await pbar.count()){const section=await pbar.getAttribute('data-period-evidence'),count=Number(await pbar.getAttribute('data-count'));const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{section}),pbar.click()]);const e=await checked(r);assert.equal(e.total,count);await content.locator('[data-period-evidence-list="'+section+'"]').waitFor();await ready(page)}
      const model=analysis.audit_insights;assert(model);assert.equal(await content.locator('[data-ux-audit-analytics]').count(),1);assert.equal(await content.locator('[data-ux-roi-analytics]').count(),0);
      const versionTabs=content.locator('[data-ux-audit-analytics] button[data-version]');
      assert.deepEqual(await versionTabs.evaluateAll(xs=>xs.map(n=>[n.dataset.version,n.textContent.trim()])),model.groups.map(v=>[v.version_id,(v.method==='TWI_L1_RC1'?'Аудит первого уровня':v.method)+' · версия '+v.version]));
      if(model.groups.some(v=>v.method==='TWI_L1_RC1')){
       assert(!(await content.innerText()).includes('TWI_L1_RC1'),'Native analytics must not display the technical RC1 method code in any visible panel');
       console.log('LC9_UX7_AUDIT_METHOD_RUSSIAN_CAPTION_OK',tag);
      }
      const methods=content.locator('[data-ux-audit-methods]');
      assert.equal(await methods.count(),analysis.auditGroups?.length?1:0);
      if(analysis.auditGroups?.length){
       const rendered=await methods.locator('tbody tr').evaluateAll(rs=>rs.map(r=>[...r.cells].map(c=>c.textContent.trim())));
       const fmt=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
       assert.deepEqual(rendered,analysis.auditGroups.map(x=>[(x.methodCode==='TWI_L1_RC1'?'Аудит первого уровня':x.methodCode),String(x.version),String(x.count),String(x.observed),String(x.passed),x.observed?fmt(100*x.passed/x.observed)+'%':'—']));
       await methods.scrollIntoViewIfNeeded();
       await page.screenshot({path:path.join(dir,'ux7-methods-'+tag+'.png'),animations:'disabled'});
       console.log('LC9_UX7_ALL_AUDIT_METHOD_TABLE_CAPTIONS_OK',tag);
      }
      assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' analytics overflow');
      await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'analytics-'+tag+'.png'),animations:'disabled'});
      await content.locator('[data-ux-audit-analytics]').evaluate(n=>n.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(dir,'analytics-charts-'+tag+'.png'),animations:'disabled'});
      const group=model.groups.find(g=>g.availability==='available'&&g.method==='TWI_L1_APP13')||model.groups.find(g=>g.availability==='available');
      if(group){
       assert.equal(group.months.reduce((n,x)=>n+x.observed,0),group.observed);assert.equal(group.months.reduce((n,x)=>n+x.passed,0),group.passed);assert.equal(group.months.reduce((n,x)=>n+x.count,0),group.count);
       if(group.people)for(const m of group.months)assert.equal(group.people.reduce((n,p)=>n+(p.months.find(q=>q.month===m.month)?.count||0),0),m.count);
       const selected=[group.months.find(q=>q.count),group.pareto[0],group.people?.flatMap(p=>p.months).find(q=>q.count),group.repeated?.[0]].filter(Boolean);
       for(const q of selected){
        const b=content.locator('[data-ux-insight-id="'+q.id+'"]');assert.equal(await b.getAttribute('data-count'),String(q.count));
        const [r]=await Promise.all([wait(page,'center/evidence','GET',{kind:'analytics.read',id:q.id}),b.click()]);const e=await checked(r);assert.equal(e.total,q.count);assert.equal(e.value,q.value);assert.equal(e.denominator,q.denominator);
        if(e.total<=50&&q.denominator!==null){assert.equal(e.items.reduce((n,x)=>n+x.observed,0),q.denominator);assert.equal(e.items.reduce((n,x)=>n+x.passed,0),q.value)}
        if(q.criterion_id)assert(e.items.every(r=>r.criterion_id===q.criterion_id));await ready(page);
       }
      }
      report.analytics.push({profile:x.profile,width,mode:'operational',availability:model.availability,version_count:model.groups.length,observed:group?.observed??null});await save();
      if(x.profile==='TWI_PORTAL_HEAD'&&u.workspace_actions.includes('roi.read')){
       await openPage('roi.read');await ready(page);
       const [reportRequest]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).click()]);await checked(reportRequest);await ready(page);
       assert.equal(await content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).count(),0);
       const yearRequest=wait(page,'center/view','GET',{kind:'analytics.read'});await content.locator('.ux-analysis-tabs [data-period=year]').click();const finances=await checked(await yearRequest);await ready(page);
       assert.equal(await content.locator('[data-ux-roi-analytics]').count(),1);assert.equal(await content.locator('[data-ux-audit-analytics]').count(),0);
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' ROI overflow');
       await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'roi-'+tag+'.png'),animations:'disabled'});
       await content.locator('[data-ux-roi-analytics]').evaluate(n=>n.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(dir,'roi-charts-'+tag+'.png'),animations:'disabled'});
       const model=finances.roi_insights;if(finances.currencies!==null)assert(model,'Authorized money report must not lose the projection');
       if(model){
        for(const v of finances.currencies){const group=model.confirmed.find(x=>x.currency===v.currency);assert(group);assert.equal(group.money.net_minor,v.net);assert.equal(group.money.cost_minor,v.recurring+v.investment);assert.equal(group.money.gross_minor,v.gross)}
        for(const key of ['confirmed','forecast','pending_calculations','drafts'])assert.equal(await content.locator('[data-roi-group="'+key+'"]').count(),1);
        for(const q of [model.confirmed[0],model.forecast?.[0],model.pending_calculations?.[0],model.drafts[0],model.timeline?.[0],model.units?.[0],model.causes[0]].filter(Boolean)){
         const b=content.locator('[data-ux-insight-id="'+q.id+'"]');assert.equal(await b.getAttribute('data-count'),String(q.count));
         const [r]=await Promise.all([wait(page,'center/evidence','GET',{kind:'analytics.read',id:q.id}),b.click()]);const e=await checked(r);assert.equal(e.total,q.count);
         if(q.money){assert.deepEqual(e.money,q.money);if(e.total<=50)assert.equal(e.items.reduce((n,x)=>n+x.amount_minor,0),q.money.net_minor)}
         await ready(page);
         if(q.id.startsWith('roi_ux:confirmed:')&&e.items.length){
          const first=e.items[0];assert(first.route.fact_id);
          const control=content.locator('[data-ux-insight-evidence="'+q.id+'"] button[data-ux-fact-id="'+first.route.fact_id+'"][data-ux-source-key="'+first.key+'"]');
          assert.equal(await control.count(),1);
          const [card]=await Promise.all([wait(page,'roi/detail','GET',{id:first.route.id}),control.click()]);await checked(card);await ready(page);
          await content.locator('[data-lc9-linked-record] [data-money-fact="'+first.route.fact_id+'"]').waitFor();
          const [back]=await Promise.all([wait(page,'center/evidence','GET',{kind:'analytics.read',id:q.id}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);await checked(back);await ready(page);
         }
        }
       }
       await content.getByRole('button',{name:'← Вернуться к реестру эффекта',exact:true}).click();await ready(page);
       await content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).waitFor();assert.equal(await content.locator('[data-ux-roi-analytics]').count(),0);
       report.analytics.push({profile:x.profile,width,mode:'roi',availability:model?'available':'restricted',currencies:model?.confirmed.length??null});await save();
      }
      assert.deepEqual(errors,[]);
     }
     if(x.profile==='CHIEF_ENGINEER'&&u.workspace_actions.includes('analytics.read')){
      if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
      const link=nav.locator('[data-action="analytics.read"]');await openSection(link);const [rr]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),link.click()]);await checked(rr);await ready(page);
      const chart=content.locator('[data-lc9-period-analytics]');await chart.waitFor();assert((await chart.innerText()).toLowerCase().includes('главного инженера'));assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'ux13-engineering-'+tag+'.png'),animations:'disabled'});
     }
     // Compact inbox uses the same annual account and actual protected feed.
     // Screens and tests are independent of dashboard/MP visual acceptance.
     if(['INTERNAL_TRAINER','TWI_PORTAL_HEAD'].includes(x.profile)&&u.notifications_enabled){
      const bell=page.locator('#lc82-bell'),inbox=page.locator('dialog.lc82-compact'),reads=[];
      const capture=r=>{if(r.method()==='POST'&&/\/notifications\/(read|read-all)$/.test(new URL(r.url()).pathname))reads.push(r.postDataJSON())};
      page.on('request',capture);
      try{
       const [opened]=await Promise.all([wait(page,'notifications','GET',{filter:'all',limit:'30'}),bell.click()]);await checked(opened);await ready(page);
       await inbox.waitFor({state:'visible'});assert.equal(await bell.getAttribute('aria-expanded'),'true');
       const geometry=await inbox.evaluate(n=>{const b=n.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,modal:n.matches(':modal'),viewportWidth:innerWidth,viewportHeight:innerHeight}});
       assert(!geometry.modal&&geometry.left>=0&&geometry.right<=geometry.viewportWidth+1&&geometry.bottom<=geometry.viewportHeight+1&&geometry.width<=380,'Inbox must be compact, without backdrop or overflow');
       const [unread]=await Promise.all([wait(page,'notifications','GET',{filter:'unread',limit:'30'}),inbox.getByRole('button',{name:'Непрочитанные',exact:true}).click()]);const feed=await checked(unread);await ready(page);
       const list=inbox.locator('.lc82-compact-list');const offset=await list.evaluate(n=>{n.scrollTop=Math.min(100,n.scrollHeight-n.clientHeight);return n.scrollTop});
       const count=await inbox.getAttribute('data-unread');assert.equal(count,String(feed.unread));assert.equal(await inbox.locator('[data-notice-id]').count(),feed.items.length);
       const dates=await inbox.locator('[data-notice-id]').evaluateAll(xs=>xs.map(row=>{
        const date=row.querySelector('.notice-side>span:first-child'),side=date.parentElement,mark=date.nextElementSibling;
        const range=document.createRange();range.selectNodeContents(date);const rects=[...range.getClientRects()],bounds=side.getBoundingClientRect(),dot=mark.getBoundingClientRect();
        return {id:row.dataset.noticeId,text:date.textContent,oneLine:rects.length===1&&rects[0].width>0,inside:rects.every(r=>r.left>=bounds.left-1&&r.right<=bounds.right+1&&r.right<=dot.left+1)};
       }));
       assert.deepEqual(dates.map(x=>[x.id,x.text]),feed.items.map(n=>[n.id,n.occurred_at.slice(8,10)+'.'+n.occurred_at.slice(5,7)]));
       assert(dates.every(x=>x.oneLine&&x.inside),tag+' notice date wraps or overlaps: '+JSON.stringify(dates.filter(x=>!x.oneLine||!x.inside)));
       if(x.profile==='INTERNAL_TRAINER')assert(dates.length>0);
       console.log('LC9_UX7_NOTICE_DATE_SINGLE_LINE_OK',tag,dates.length);
       await page.screenshot({path:path.join(dir,'inbox-'+tag+'.png'),animations:'disabled'});
       const [pref,devices]=await Promise.all([wait(page,'notifications/preferences'),wait(page,'notifications/push'),inbox.getByRole('button',{name:'Настройки уведомлений',exact:true}).click()]);const before=await checked(pref),deviceView=await checked(devices);await ready(page);
       assert.equal(await inbox.getAttribute('data-view'),'settings');assert.equal(await inbox.locator('[name=device_label]').count(),0);
       await inbox.getByRole('heading',{name:'Это устройство',exact:true}).waitFor();await inbox.getByRole('heading',{name:'Другие устройства',exact:true}).waitFor();
       if(!deviceView.enabled){assert(['disabled','unsupported'].includes(await inbox.locator('.push-status').getAttribute('data-state')));assert.equal(await inbox.getByRole('button',{name:'Включить на этом устройстве',exact:true}).count(),0)}
       assert.equal(await inbox.locator('[name^=reminder_]').count(),0,'Push settings must not modify internal reminders');
       await page.screenshot({path:path.join(dir,'inbox-settings-'+tag+'.png'),animations:'disabled'});
       if(width===1440&&x.profile==='TWI_PORTAL_HEAD'){
        await inbox.locator('[name=window_enabled]').check();await inbox.locator('[name=window_start]').fill('20:00');await inbox.locator('[name=window_end]').fill('08:00');
        await inbox.locator('[name=day_1]').check();
        const [save]=await Promise.all([wait(page,'notifications/preferences','POST'),inbox.getByRole('button',{name:'Сохранить настройки',exact:true}).click()]);const changed=await checked(save);await ready(page);
        assert.equal(changed.delivery_window.start,'20:00');assert.equal(changed.delivery_window.end,'08:00');assert(changed.delivery_window.days.includes(1));assert.deepEqual(changed.reminders,before.reminders);
        // APIRequestContext does not automatically attach the browser Origin.
        // Keep the production same-origin guard: an untrusted request must
        // fail, then restore the exact previous settings on the isolated copy.
        const preferencesUrl=origin+'/api/lc81/notifications/preferences',restorePayload={expected_revision:changed.rev,reminders:before.reminders,push_types:before.push_types,delivery_window:before.delivery_window};
        const denied=await ctx.request.post(preferencesUrl,{headers:{Origin:'https://invalid.example','X-LC81-Request':'1'},data:restorePayload});
        assert.equal(denied.status(),403,'Foreign-origin preference write must be rejected');
        const restored=await checked(await ctx.request.post(preferencesUrl,{headers:{Origin:origin,'X-LC81-Request':'1'},data:restorePayload}));
        assert.equal(restored.rev,changed.rev+1);assert.deepEqual(restored.delivery_window,before.delivery_window);assert.deepEqual(restored.push_types,before.push_types);assert.deepEqual(restored.reminders,before.reminders);
       }
       await inbox.getByRole('button',{name:'Назад',exact:true}).click();await ready(page);
       assert.equal(await inbox.getAttribute('data-view'),'list');assert.equal(await inbox.getAttribute('data-unread'),count);
       assert.equal(await inbox.locator('[data-filter=unread]').getAttribute('aria-pressed'),'true');
       assert.equal(await list.evaluate(n=>n.scrollTop),offset);
       assert(await inbox.getByRole('button',{name:'Настройки уведомлений',exact:true}).evaluate(n=>n===document.activeElement));
       assert.deepEqual(reads,[],'Viewing settings must not mark any notice');
       if(width===320&&x.profile==='INTERNAL_TRAINER'&&feed.unread>0){
        const [mark]=await Promise.all([wait(page,'notifications/read-all','POST'),inbox.getByRole('button',{name:'Отметить все прочитанными',exact:true}).click()]);await checked(mark);assert.deepEqual(mark.request().postDataJSON(),{snapshot:feed.snapshot});await ready(page);
       }
       await page.keyboard.press('Escape');await inbox.waitFor({state:'detached'});assert.equal(await bell.getAttribute('aria-expanded'),'false');assert(await bell.evaluate(n=>n===document.activeElement));
       const [reopened]=await Promise.all([wait(page,'notifications','GET',{filter:'all',limit:'30'}),bell.click()]);await checked(reopened);await ready(page);
       await bell.click();await inbox.waitFor({state:'detached'});
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' inbox overflow');assert.deepEqual(errors,[]);
       report.inbox.push({profile:x.profile,width,geometry,unread:feed.unread,push_enabled:deviceView.enabled,back_restored:true,date_rows:dates.length,dates_single_line:true});await save();
      }finally{page.off('request',capture)}
     }
     if(x.profile==='INTERNAL_TRAINER'){
      if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
      const action=nav.locator('[data-action="calendar.read"]');if(await action.count()){
       await openSection(action);const [opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar'}),action.click()]);const d=await checked(opened);await ready(page);
       const cells=content.locator('button[data-calendar-day]'),by=new Map();for(const r of d.items){if(!by.has(r.date))by.set(r.date,[]);by.get(r.date).push(r)}
       for(const [day,rs] of by){const cell=content.locator('button[data-calendar-day="'+day+'"]');assert.equal(await cell.getAttribute('data-count'),String(rs.length));assert.deepEqual(await cell.locator('.ux-cal-event').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),rs.slice(0,2).map(r=>r.key));if(rs.length>2)assert.equal(await cell.locator('.ux-cal-extra').textContent(),'Ещё '+(rs.length-2));if(width<=390&&rs.length)assert.equal(await cell.locator('.ux-cal-event').first().isVisible(),false)}
       assert(await cells.count()>0);const busiest=[...by.entries()].sort((a,b)=>b[1].length-a[1].length)[0];
       if(busiest){const [day,rs]=busiest;await content.locator('button[data-calendar-day="'+day+'"]').click();const agenda=content.locator('[data-calendar-agenda]');assert.deepEqual(await agenda.locator('[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),rs.map(r=>r.key));assert.equal(await agenda.getAttribute('data-calendar-day'),day)}
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' calendar overflow');await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'calendar-'+tag+'.png'),animations:'disabled'});report.calendar.push({profile:x.profile,width,event_count:d.items.length,busiest:busiest?.[1].length??0});await save();
      }
     }
     if(['SHIFT_HEAD','PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR'].includes(x.profile)){
      const expectedViews=u.lc9_navigation.scoped_views||[];
      const visible=expectedViews.filter(v=>v.place==='main');
      assert(visible.length>0,tag+' Missing default narrow leadership/shift pages');
      // Return to the primary account cabinet if the earlier dashboard
      // acceptance selected an exact secondary context.
      const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
      await showNav();
      const picker=nav.locator('#lc9-workspace-choice');
      if(await picker.count()&&await picker.inputValue()){await picker.selectOption('');await nav.getByRole('button',{name:'Открыть пространство',exact:true}).click();await ready(page);}
      for(const meta of visible){
       await showNav();
       const link=nav.locator('[data-action="'+meta.action+'"]');assert.equal(await link.count(),1,tag+' '+meta.action);
       const assignment=u.lc9_navigation.dashboard_assignments[meta.base],endpoint=meta.base==='lc9.shift.read'?'lc9/shift-workspace':'center/role-view';
       const [opened]=await Promise.all([wait(page,endpoint,'GET',{grant_id:assignment.grant_id}),link.click()]);const d=await checked(opened);
       assert.equal(meta.base==='lc9.shift.read'?d.scope.grant_id:d.choice.grant_id,assignment.grant_id);
       await content.locator('[data-scoped-work-view="'+meta.view+'"]').waitFor();await ready(page);
       assert.equal(await nav.locator('[data-action="'+meta.action+'"][aria-current="page"]').count(),1);
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' narrow '+meta.view+' overflow');
       if(meta.view==='shifts'&&meta.base==='lc9.leadership.read'){
        const summary=d.sections.find(s=>s.id==='shift_matrix_summary');
        if(summary?.availability==='available'&&summary.total){
         const block=content.locator('[data-lc9-role-section="shift_matrix_summary"]');
         const [read]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:assignment.grant_id,section:'shift_matrix_summary'}),block.getByRole('button',{name:'Все записи · '+summary.total,exact:true}).click()]);const e=await checked(read);assert.equal(e.total,summary.total);
         const row=content.locator('[data-lc9-role-evidence="shift_matrix_summary"] tr').filter({has:page.locator('[data-lc9-role-record="'+e.items[0].key+'"]')});
         const section='shift_matrix:'+e.items[0].source.id;
         const [matrixRead]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:assignment.grant_id,section}),row.getByRole('button',{name:'Открыть матрицу смены',exact:true}).click()]);const m=await checked(matrixRead);assert.equal(m.section,section);
         if(m.items.length){await content.locator('[data-scoped-competency-evidence="'+section+'"]').waitFor();assert.equal(await content.locator('[data-scoped-competency-evidence="'+section+'"] tbody tr').count(),m.items.length);
          const [back]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:assignment.grant_id,section:'shift_matrix_summary'}),content.getByRole('button',{name:'← Назад к своду',exact:true}).click()]);assert.equal((await checked(back)).total,e.total);}
         await ready(page);
        }
       }
       if(meta.view==='matrix'||meta.view==='shifts'||meta.view==='analytics'){await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'ux12-'+tag+'-'+meta.view+'.png'),animations:'disabled'});}
      }
      console.log('LC9_UX12_SCOPED_WORK_VIEWS_OK',tag,visible.length);
     }
     console.log('LC9_UX1_ANNUAL_SCREEN_OK',x.profile,width,(x.transferred||['SHIFT_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN'].includes(x.profile))?'transferred-candidate':'baseline-only');
    }catch(e){report.issues.push({profile:x.profile,width,error:String(e?.message||e).replaceAll(x.password,'[REDACTED]').slice(0,250)});await save();throw Error('UX annual layout failed: '+tag+'; '+report.issues.at(-1).error)}
    finally{await ctx.close()}
   }
   assert.equal(report.screens.length,cases.length*report.widths.length);assert.equal(report.issues.length,0);
  }finally{await save()}
 }
 async function inspectRoleMatrix(cases){
  for(const width of [1440,390]){
   const covered=new Set();
   for(const x of cases){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    try{
     await page.goto(origin);await page.locator('#login [name=login]').fill(x.login);await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
     const [w]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);const {user:u}=await checked(w);
     await page.locator('#workspace').waitFor();await ready(page);
     const profiles=u.lc9_navigation.profiles.map(p=>p.code);
     for(const p of x.profiles){assert(profiles.includes('LC81_TWI_'+p),x.login+' '+p);covered.add(p)}
     if(x.exactProfiles)assert.deepEqual(profiles,x.profiles.map(p=>'LC81_TWI_'+p));
     const keys=await page.locator('#nav [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action));
     assert.equal(new Set(keys).size,keys.length,x.login);assert(keys.every(k=>u.workspace_actions.includes(k)),x.login);
     const layout=new Map([...(u.lc9_navigation.menu||[]),...(u.lc9_menu||[])].map(m=>[m.action,m]));
     for(const k of keys)assert(layout.get(k)?.place!=='hidden',x.login+' '+k);
     assert(!u.lc9_navigation.start||keys.includes(u.lc9_navigation.start),x.login+' start');
     assert.equal(await page.locator('#nav [aria-current=page]').count(),u.lc9_navigation.start?1:0);
     if(!u.lc9_admin.access){assert(!keys.some(k=>k.startsWith('lc9.admin.')||k==='lc9.access.manage'));assert.equal((await qaRead(ctx.request,origin+'/api/lc81/lc9/native-menu')).status(),403)}
     assert(!keys.includes('audit.history.read'),x.login+' legacy history menu');
     assert.equal((await qaRead(ctx.request,origin+'/api/lc81/history/options')).status(),404,x.login+' legacy history route');
     if(!u.permissions.includes('sop.approval.director'))assert(!u.permissions.includes('sop.approval.publish'));
     assert(!u.password_change_required);assert.deepEqual(errors,[],x.login);
     assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),x.login+' overflow '+width);
    }finally{await ctx.close()}
   }
   assert.equal(covered.size,22);console.log('LC95_CLEAN6_NATIVE_ROLE_MATRIX_22_BROWSER_OK',width,covered.size,cases.length);
  }
 }

 // RELEASE-1B: matrix writes use normal navigation and a new authorized
 // browser session for each persisted step. Never manufacture a draft/token.
 async function withMatrixMonth({login,password,width,unitId,month},fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=page.locator('#nav [data-action="matrix.read"]');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
   await openSection(nav);await nav.click();
   const [listed]=await Promise.all([wait(page,'matrix/periods','GET'),content.getByRole('button',{name:'Месячные периоды матриц',exact:true}).click()]);
   const index=await checked(listed);assert([index.current_month,index.next_month].includes(month));
   const unit=index.units.find(x=>x.id===unitId);assert(unit?.can_prepare);
   const prior=month===index.current_month?unit.current:unit.next;
   assert(!prior||prior.state==='draft','Expected the unconfirmed month');
   const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Подразделение"]').filter({has:page.getByText(unit.name,{exact:true})})});
   await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);
   const scope={unit_id:unitId,month},label=prior?'Черновик':'Не подготовлен';
   const [opened]=await Promise.all([wait(page,'matrix/periods','GET',scope),row.locator('td[data-label="'+month+'"]').getByRole('button',{name:label,exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.unit_id,unitId);assert.equal(d.month,month);
   assert.deepEqual(d.period,prior);
   const root=content.getByRole('heading',{name:'Месячная матрица · '+unit.name+' · '+month,exact:true}).locator('xpath=..');
   await root.waitFor();await ready(page);
   const result=await fn({page,content,root,d,scope});
   assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),month+' document overflow');
   return result;
  }finally{await ctx.close()}
 }
 async function prepareMatrixDraft({login,password,width,unitId,month,scaleId,previousMatrixId=null}){
  return withMatrixMonth({login,password,width,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period,null);assert(d.can_prepare);
   const scale=field(root,'period_scale');await scale.waitFor();
   if(previousMatrixId){assert.equal(d.prior_scale,scaleId);assert(await scale.isDisabled());assert.equal(await scale.inputValue(),scaleId)}
   else{assert.equal(d.prior_scale,null);assert(!await scale.isDisabled());await scale.selectOption(scaleId)}
   const [prepared,reloaded]=await Promise.all([wait(page,'matrix/period/prepare','POST'),wait(page,'matrix/periods','GET',scope),root.getByRole('button',{name:'Подготовить черновик',exact:true}).click()]);
   assert.deepEqual(prepared.request().postDataJSON(),{...scope,scale_id:scaleId});
   const saved=await checked(prepared),fresh=await checked(reloaded);
   assert.equal(saved.state,'draft');assert.equal(saved.matrix_id,null);assert.equal(fresh.period.id,saved.id);assert.equal(fresh.period.rev,saved.rev);
   assert.equal(fresh.draft.scale_id,scaleId);
   if(previousMatrixId){assert.equal(fresh.draft.previous.matrix_id,previousMatrixId);assert(!fresh.draft.can_confirm)}
   await root.getByRole('button',{name:'Обновить предпросмотр',exact:true}).waitFor();await ready(page);
   await captureReleaseCard(page,root,evidenceDir,'matrix-prepare-'+(previousMatrixId?'next':'current')+'-'+width);
   console.log('LC95_RELEASE1B_MATRIX_PREPARE_BROWSER_OK',width,previousMatrixId?'next':'current');
   return saved;
  });
 }
 async function matrixSelectionControls(page,root){
  const section=root.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Настроить перечень$/})});
  assert.equal(await section.count(),1);await section.locator('summary').click();
  const picker=section.locator('fieldset');await picker.waitFor();
  const selected=()=>picker.locator('[data-key]').evaluateAll(ns=>ns.filter(n=>n.querySelector('input[type="checkbox"]').checked).map(n=>n.dataset.key));
  return {section,picker,selected};
 }
 async function selectMatrixDraft({login,password,unitId,month,periodId,expectedRevision,keys,reason}){
  return withMatrixMonth({login,password,width:390,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period.id,periodId);assert.equal(d.period.rev,expectedRevision);assert(d.draft);
   const {section,picker,selected}=await matrixSelectionControls(page,root);
   await picker.getByRole('button',{name:'Снять все',exact:true}).click();assert.deepEqual(await selected(),[]);
   for(const key of keys)await field(picker,'period_'+key).check();
   assert.deepEqual(await selected(),keys);
   await field(section,'reason').fill(reason);
   await captureReleaseCard(page,section,evidenceDir,'matrix-selection-filled-390');
   const [edited,reloaded]=await Promise.all([wait(page,'matrix/period/selection','POST'),wait(page,'matrix/periods','GET',scope),section.getByRole('button',{name:'Сохранить перечень',exact:true}).click()]);
   assert.deepEqual(edited.request().postDataJSON(),{...scope,expected_revision:expectedRevision,keys,reason});
   const saved=await checked(edited),fresh=await checked(reloaded);
   assert.equal(saved.id,periodId);assert(saved.manual);assert.equal(fresh.period.rev,saved.rev);
   assert.deepEqual(fresh.draft.selected,keys);assert(fresh.draft.can_confirm);
   await page.waitForFunction(()=>![...document.querySelectorAll('#content details[open] > summary')].some(s=>s.textContent==='Настроить перечень'));
   await root.getByRole('button',{name:'Подтвердить месяц и открыть лист',exact:true}).waitFor();await ready(page);
   console.log('LC95_RELEASE1B_MATRIX_SELECTION_BROWSER_OK',390);
   return saved;
  });
 }
 async function confirmMatrixDraft({login,password,unitId,month,periodId,expectedRevision,keys,token}){
  return withMatrixMonth({login,password,width:1440,unitId,month},async({page,content,root,d,scope})=>{
   assert.equal(d.period.id,periodId);assert.equal(d.period.rev,expectedRevision);assert.deepEqual(d.draft.selected,keys);assert(d.draft.can_confirm);assert.equal(d.draft.token,token);
   const [confirmed,detail]=await Promise.all([wait(page,'matrix/period/confirm','POST'),wait(page,'matrix/detail','GET'),root.getByRole('button',{name:'Подтвердить месяц и открыть лист',exact:true}).click()]);
   assert.deepEqual(confirmed.request().postDataJSON(),{...scope,expected_revision:expectedRevision,token});
   const saved=await checked(confirmed),sheet=await checked(detail);
   assert.equal(saved.id,periodId);assert.equal(saved.state,'active');assert(saved.matrix_id);
   assert.equal(sheet.id,saved.matrix_id);assert.equal(sheet.monthly,month);
   assert.deepEqual(sheet.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})),d.draft.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})));
   assert.deepEqual(sheet.roster.map(x=>x.person_id),d.draft.roster.map(x=>x.person_id));
   const table=content.locator('[data-matrix-sheet=full]');await table.waitFor();await ready(page);
   assert.equal(await table.locator('tbody tr').count(),sheet.roster.length+4);
   await captureReleaseCard(page,table,evidenceDir,'matrix-confirmed-1440');
   console.log('LC95_RELEASE1B_MATRIX_CONFIRM_BROWSER_OK',1440);
   return saved;
  });
 }
 async function matrixLayoutControls(page,root,scope,revision){
  const tools=root.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Подбор компетенций и шаблоны$/})});
  assert.equal(await tools.count(),1);await tools.locator('summary').click();
  const [response]=await Promise.all([wait(page,'matrix/period/layout','GET',scope),tools.getByRole('button',{name:'Открыть инструменты конструктора',exact:true}).click()]);
  const d=await checked(response);assert.equal(d.period_revision,revision);
  await tools.getByRole('heading',{name:'Подбор перечня',exact:true}).waitFor();
  return {tools,d};
 }
 async function saveMatrixTemplate({login,password,unitId,month,expectedRevision,keys,name,reason}){
  return withMatrixMonth({login,password,width:1440,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period.rev,expectedRevision);assert.deepEqual(d.draft.selected,keys);assert(!d.draft.can_confirm);
   const {tools}=await matrixLayoutControls(page,root,scope,expectedRevision);
   const section=tools.locator('details').filter({has:page.locator('summary').filter({hasText:/^Сохранить текущий перечень как новый шаблон$/})});
   assert.equal(await section.count(),1);await section.locator('summary').click();await field(section,'name').fill(name);await field(section,'reason').fill(reason);
   const [saved,reloaded]=await Promise.all([wait(page,'matrix/layout/save','POST'),wait(page,'matrix/period/layout','GET',scope),section.getByRole('button',{name:'Создать шаблон',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{...scope,id:null,expected_revision:0,name,keys,reason});
   const result=await checked(saved),fresh=await checked(reloaded);
   assert.equal(fresh.period_revision,expectedRevision,'Saving a template must not modify the period');
   assert(result.usable);assert.deepEqual(result.keys,keys);assert(fresh.templates.some(t=>t.id===result.id&&t.rev===result.rev&&t.name===name));
   const source=field(tools,'layout_source');await source.waitFor();
   // An older select may still exist while the layout options refresh.
   await source.locator('option[value="template:'+result.id+'"]').waitFor({state:'attached'});
   assert((await source.locator('option').evaluateAll(ns=>ns.map(n=>n.value))).includes('template:'+result.id));
   await captureReleaseCard(page,tools,evidenceDir,'matrix-template-saved-1440');
   console.log('LC95_RELEASE1B_MATRIX_TEMPLATE_SAVE_BROWSER_OK',1440);
   return result;
  });
 }
 async function applyMatrixTemplate({login,password,unitId,month,periodId,expectedRevision,template,keys,reason}){
  return withMatrixMonth({login,password,width:390,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period.id,periodId);assert.equal(d.period.rev,expectedRevision);assert(!d.draft.can_confirm);
   const {tools,d:options}=await matrixLayoutControls(page,root,scope,expectedRevision);
   assert(options.templates.some(t=>t.id===template.id&&t.rev===template.rev&&t.usable));
   const {section,selected}=await matrixSelectionControls(page,root);
   await field(tools,'layout_source').selectOption('template:'+template.id);
   await tools.getByRole('button',{name:'Загрузить перечень',exact:true}).click();
   assert.deepEqual(await selected(),keys);
   await field(section,'reason').fill(reason);
   await captureReleaseCard(page,section,evidenceDir,'matrix-template-apply-filled-390');
   const [applied,reloaded]=await Promise.all([wait(page,'matrix/layout/apply','POST'),wait(page,'matrix/periods','GET',scope),section.getByRole('button',{name:'Сохранить перечень',exact:true}).click()]);
   assert.deepEqual(applied.request().postDataJSON(),{...scope,expected_revision:expectedRevision,source:'template',source_id:template.id,source_revision:template.rev,reason});
   const saved=await checked(applied),fresh=await checked(reloaded);
   assert.equal(saved.id,periodId);assert(saved.manual);assert.equal(fresh.period.rev,saved.rev);
   assert.deepEqual(fresh.draft.selected,keys);assert(!fresh.draft.can_confirm);
   assert.equal(fresh.draft.previous.matrix_id,d.draft.previous.matrix_id);
   assert.deepEqual(fresh.draft.training,d.draft.training);
   await page.waitForFunction(()=>![...document.querySelectorAll('#content details[open] > summary')].some(s=>s.textContent==='Настроить перечень'));
   assert.equal(await root.getByRole('button',{name:'Подтвердить месяц и открыть лист',exact:true}).count(),0);
   await captureReleaseCard(page,root,evidenceDir,'matrix-template-applied-390');
   console.log('LC95_RELEASE1B_MATRIX_TEMPLATE_APPLY_BROWSER_OK',390);
   return saved;
  });
 }

 // RELEASE-1B: real author sessions and the actual isolated document editor.
 // The fixtures are synthetic; use only the authorized document workflow.
 async function withLibraryProfile({login,password,width},fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   const {user}=await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content');
   const go=async(action,endpoint,query)=>{
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    const nav=await nativeRoute(page,action);
    const [response]=await Promise.all([wait(page,endpoint,'GET',query),nav.click()]);
    const result=await checked(response);await ready(page);return result;
   };
   const valueRow=async(label,value)=>{
    const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="'+label+'"]').filter({has:page.getByText(value,{exact:true})})});
    await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);return row;
   };
   const result=await fn({page,content,go,valueRow,user});
   assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),width+' library document overflow');
   return result;
  }finally{await ctx.close()}
 }
 // Never suppress page overflow or compare only the final opened section.
 // The compact summary must keep every value and action in its own region.
 async function assertUx16Layout(panel,width,tag,wide=false){
  const m=await panel.evaluate((n,wide)=>{
   const w=n.querySelector(':scope > .tablewrap'),row=w?.querySelector('tbody tr');
   return {page:document.documentElement.scrollWidth,viewport:innerWidth,client:w?.clientWidth??null,scroll:w?.scrollWidth??null,mode:row?getComputedStyle(row).display:null,labels:row?[...row.cells].every(c=>!!c.dataset.label&&c.getBoundingClientRect().width>0):false,overflow:w?getComputedStyle(w).overflowX:null};
  },wide);
  assert(m.page<=m.viewport+2,tag+' document overflow '+width+' '+JSON.stringify(m));
  assert(m.labels,tag+' cells '+width);
  if(wide)assert(['auto','scroll'].includes(m.overflow),tag+' own scrolling region');
  else if(width<=1024){assert.equal(m.mode,'grid',tag+' responsive register');assert(m.scroll<=m.client+2,tag+' register overflow '+width+' '+JSON.stringify(m))}
 }
 async function inspectUx16Competency({chief,shift,grantId,bindingId,matrix,coverage,gap,missing},dir,phase){
  const checks=[];
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({...chief,width},async({page,content,go})=>{
    const d=await go('lc9.leadership.view.shifts','center/role-view',{}),scope=d.choice.grant_id;
    const block=content.locator('[data-lc9-role-section="shift_matrix_summary"]');await block.waitFor();
    const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:scope,section:'shift_matrix_summary'}),block.getByRole('button',{name:'Все записи · '+d.sections.find(s=>s.id==='shift_matrix_summary').total,exact:true}).click()]);
    const sums=await checked(r);assert(sums.items.some(x=>x.key===bindingId));await ready(page);
    const summary=content.locator('[data-scoped-competency-summary="shift_matrix_summary"]'),row=summary.locator('tbody tr').filter({has:page.locator('[data-lc9-role-record="'+bindingId+'"]')});
    for(const k of ['required','met','gaps','unconfirmed','conflicts','excluded'])assert.equal(await row.locator('[data-competency-metric="'+k+'"]').getAttribute('data-value'),String(matrix[k]));
    await assertUx16Layout(summary,width,'chief matrix summary');
    await summary.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-chief-matrix-summary-'+phase+'-'+width+'.png'),animations:'disabled'});
    const section='shift_matrix:'+bindingId,[detail]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:scope,section}),row.getByRole('button',{name:'Открыть матрицу смены',exact:true}).click()]);
    await checked(detail);const reader=content.locator('[data-scoped-competency-evidence="'+section+'"]');await reader.waitFor();await ready(page);
    // Exact row IDs may be on later pages. Verify the visible rows without
    // changing the selected scope, then verify every expected cell via pages.
    const expected=new Map([gap,missing].map(x=>[x.key,x]));let found=new Set();
    while(true){
     for(const [key,x] of expected){const rr=reader.locator('tbody tr').filter({has:page.locator('[data-competency-row="'+key+'"]')});if(await rr.count()){assert.equal(await rr.locator('[data-competency-actual]').getAttribute('data-competency-actual'),String(x.actual??''));assert.equal(await rr.locator('[data-competency-target]').getAttribute('data-competency-target'),String(x.target));assert.equal(await rr.locator('[data-competency-state]').getAttribute('data-competency-state'),x.status);found.add(key)}}
     if(found.size===expected.size)break;const next=reader.getByRole('button',{name:'Следующие записи',exact:true});assert(await next.count(),'Missing expected cells in paged shift evidence');const [p]=await Promise.all([wait(page,'center/role-evidence','GET',{section}),next.click()]);await checked(p);await ready(page);
    }
    await assertUx16Layout(reader,width,'chief matrix detail',true);
    await reader.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-chief-matrix-detail-'+phase+'-'+width+'.png'),animations:'disabled'});
    const [back]=await Promise.all([wait(page,'center/role-evidence','GET',{section:'shift_matrix_summary'}),reader.getByRole('button',{name:'← Назад к своду',exact:true}).click()]);await checked(back);await ready(page);
    const cb=content.locator('[data-lc9-role-section="shift_coverage"]');const [cr]=await Promise.all([wait(page,'center/role-evidence','GET',{section:'shift_coverage'}),cb.getByRole('button',{name:'Все записи · '+d.sections.find(s=>s.id==='shift_coverage').total,exact:true}).click()]);await checked(cr);
    const panel=content.locator('[data-scoped-competency-summary="shift_coverage"]'),cov=panel.locator('tbody tr').filter({has:page.locator('[data-lc9-role-record="'+coverage.key+'"]')});
    for(const k of ['minimum','qualified','qualification_shortfall','qualification_reserve'])assert.equal(await cov.locator('[data-competency-metric="'+k+'"]').getAttribute('data-value'),String(coverage[k]));
    assert((await panel.innerText()).includes('Доступность по графику не проверена'));
    await assertUx16Layout(panel,width,'chief coverage');
    await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-chief-coverage-'+phase+'-'+width+'.png'),animations:'disabled'});
   });
   await withLibraryProfile({...shift,width},async({page,content,go})=>{
    const d=await go('lc9.shift.view.matrix','lc9/shift-workspace',{grant_id:grantId});assert.equal(d.scope.grant_id,grantId);
    const block=content.locator('[data-shift-matrix-basis="monthly"]');await block.waitFor();
    for(const k of ['required','met','gaps','unconfirmed','conflicts','excluded'])assert.equal(await block.locator('[data-shift-matrix-metric="'+k+'"]').getAttribute('data-value'),String(matrix[k]));
    await block.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-shift-matrix-'+phase+'-'+width+'.png'),animations:'disabled'});
    const panel=content.locator('[data-shift-coverage]'),row=panel.locator('tbody tr').filter({has:page.locator('[data-coverage-key="'+coverage.key+'"]')});
    for(const k of ['minimum','qualified','qualification_shortfall','qualification_reserve'])assert.equal(await row.locator('[data-coverage-metric="'+k+'"]').getAttribute('data-value'),String(coverage[k]));
    assert((await panel.innerText()).includes('Доступность по графику не проверена'));
    await assertUx16Layout(panel,width,'shift coverage');
    await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-shift-coverage-'+phase+'-'+width+'.png'),animations:'disabled'});
   });
   checks.push({width,phase,exact:true});console.log('LC9_UX16_NONZERO_BOTH_CABINETS_OK',phase,width);
  }
  return checks;
 }
 async function inspectUx16MenuCycle({admin,shift,personId},dir){
  const code='LC81_TWI_SHIFT_HEAD',target='lc9.shift.view.matrix',results=[];
  const session=async(width,expected=null)=>withLibraryProfile({...shift,width},async({page,user,go})=>{
   const layout=user.lc9_navigation.menu.filter(x=>x.place!=='hidden'),keys=await page.locator('#nav [data-action]').evaluateAll(xs=>xs.map(n=>n.dataset.action));
   assert.deepEqual([...keys].sort(),layout.map(x=>x.action).sort());assert.equal(new Set(keys).size,keys.length);
   if(expected){
    assert.deepEqual(user.permissions,expected.permissions);assert.deepEqual(user.lc9_navigation.menu,expected.menu);
    assert.deepEqual(user.lc9_navigation.scoped_views,expected.views);assert.deepEqual(user.workspace_actions,expected.actions);
   }
   return {permissions:user.permissions,menu:user.lc9_navigation.menu,views:user.lc9_navigation.scoped_views,actions:user.workspace_actions};
  });
  const original=await session(1440);assert(original.menu.some(x=>x.action===target&&x.place==='main'));
  const publish=async(width,restore=null)=>withLibraryProfile({...admin,width},async({page,content,go})=>{
   const link=await nativeRoute(page,'lc9.access.manage');await link.click();await ready(page);
   await content.getByRole('button',{name:'Настройка штатных меню',exact:true}).click();await ready(page);
   await content.locator('[name="native_menu_code"]').selectOption(code);await content.getByRole('button',{name:'Открыть меню',exact:true}).click();
   const row=content.locator('.lc81-menu-editor-row[data-action="'+target+'"]');await row.waitFor();
   if(restore===null){
    assert.equal(await row.locator('select').nth(1).inputValue(),'auto');await row.locator('select').nth(1).selectOption('hidden');
   }else await content.getByRole('button',{name:'Вернуть версию '+restore,exact:true}).click();
   const label=restore===null?'Опубликовать меню':'Опубликовать восстановление',form=content.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
   await form.locator('[name=note]').fill('QA UX16 '+(restore===null?'publish':'restore'));await form.locator('[name=confirmed]').check();
   const [r]=await Promise.all([wait(page,'lc9/native-menu','POST'),form.getByRole('button',{name:label,exact:true}).click()]);const result=await checked(r);await ready(page);
   assert.equal(result.default_layout,restore!==null);
   await content.locator('[name=person_id]').selectOption(personId);const [read]=await Promise.all([wait(page,'admin/lc9-effective-access','GET',{person_id:personId}),content.getByRole('button',{name:'Проверить фактическое меню',exact:true}).click()]);const effective=await checked(read);
   const preview=content.getByRole('heading',{name:'Фактическое меню сотрудника',exact:true}).locator('xpath=..');await preview.waitFor();
   const names=await preview.locator('[data-preview=desktop] [data-action]').evaluateAll(xs=>xs.map(n=>n.dataset.action));
   assert.equal(names.includes(target),restore!==null);assert.deepEqual([...names].sort(),effective.navigation.menu.filter(x=>x.place!=='hidden').map(x=>x.action).sort());
   await preview.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-menu-'+(restore===null?'published':'restored')+'-'+width+'.png'),animations:'disabled'});
   return result;
  });
  const published=await publish(1440);assert.equal(published.items.find(x=>x.action===target).place,'hidden');
  for(const width of [1440,1024,390,320]){const v=await session(width);assert.deepEqual(v.permissions,original.permissions);assert(v.menu.find(x=>x.action===target).place==='hidden');assert(v.views.find(x=>x.action===target).place==='hidden');results.push({width,hidden:true})}
  const restored=await publish(390,0);assert.equal(restored.restored_from,0);
  for(const width of [1440,1024,390,320]){await session(width,original);results.find(x=>x.width===width).restored=true}
  // Both administrative events must be found in the protected journal,
  // with no mutation of the shift grant or policy.
  await withLibraryProfile({...admin,width:1440},async({page,content,go})=>{
   const data=await go('lc9.admin.journal','lc9/admin-journal',{});assert(data.some(x=>x.note==='QA UX16 publish'));assert(data.some(x=>x.note==='QA UX16 restore'));
   await content.locator('[name=journal_action]').fill('menu.publish');await content.locator('[data-journal-count]').waitFor();await ready(page);
   await page.screenshot({path:path.join(dir,'ux16-menu-journal-1440.png'),animations:'disabled'});
  });
  console.log('LC9_UX16_SCOPED_MENU_PUBLISH_RESTORE_FOUR_WIDTHS_OK',results.length);
  return results;
 }
 async function inspectUx15TwiRoutes({trainer,mentor,revisionId,assignmentId,fields},dir){
  const expect=fields.map(f=>[f.section+'.'+f.key,f.label,f.value.trim()?f.value:'Не заполнено в СОП']);
  assert.equal(expect.length,15);
  const checkReader=async(content,page,tag,width)=>{
   const reader=content.locator('[data-twi-revision="'+revisionId+'"]');await reader.waitFor();
   assert.equal(await reader.locator('[data-twi-field]').count(),15);
   const displayed=await reader.locator('[data-twi-field]').evaluateAll(xs=>xs.map(n=>[n.dataset.twiField,n.querySelector('dt').textContent,n.querySelector('dd').textContent]));
   assert.deepEqual(displayed,expect);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' overflow');
   await reader.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux15-twi-'+tag+'-'+width+'.png'),animations:'disabled'});
   return displayed;
  };
  const checks=[];
  for(const width of [1440,1024,390,320]){
   const catalogFields=await withLibraryProfile({...trainer,width},async({page,content,go,valueRow})=>{
    const d=await go('sop.read_effective','resources',{action:'sop.read_effective'}),r=d.items.find(x=>(x.revision_id??x.id)===revisionId);assert(r);
    const row=await valueRow('Код',r.code),opened=wait(page,'library/current-card','GET',{document_id:r.document_id});await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
    const card=await checked(await opened);assert.equal(card.revision.revision_id,revisionId);
    const pending=wait(page,'library/detail','GET',{action:'sop.read_twi',id:revisionId});await content.locator('[data-tab="twi"]').click();
    const response=await checked(await pending);assert.equal(response.data.revision_id,revisionId);assert.deepEqual(response.data.fields,fields);
    await ready(page);return checkReader(content,page,'sop',width);
   });
   const assignedFields=await withLibraryProfile({...mentor,width},async({page,content,go})=>{
    const d=await go('plan.read','calendar/view',{mode:'plan'}),x=d.training_roles?.teaching?.items.find(x=>x.id===assignmentId);assert(x,'Expected assigned training is in My Plan');
    const item={key:'teaching:'+x.id,title:x.operation},selection=await selectPlanItem(content,item,'Я обучаю');
    const action=selection.locator('button.lcux-open');assert(['Назначить дату','Провести занятие'].includes(await action.innerText()));
    const pending=wait(page,'training/twi','GET',{id:assignmentId});await action.click();const material=await checked(await pending);
    assert.equal(material.revision_id,revisionId);assert.deepEqual(material.fields,fields);
    await ready(page);return checkReader(content,page,'assignment',width);
   });
   assert.deepEqual(assignedFields,catalogFields);checks.push({width,fields:15,same_revision:true});
   console.log('LC9_UX15_TWI_EXACT_TWO_ROUTES_OK',width);
  }
  return checks;
 }
 async function waitLibraryEditor(page){
  const host=page.locator('#lc81-library-host'),frame=host.locator('#lc81-editor-frame');
  await frame.waitFor();assert.equal(await frame.getAttribute('sandbox'),'allow-scripts allow-modals');
  const editor=await (await frame.elementHandle()).contentFrame();assert(editor);
  await editor.locator('#lc-editor-status').filter({hasText:'Рабочая копия готова'}).waitFor({timeout:40000});
  assert.equal(await editor.evaluate(()=>window.origin),'null');
  return {host,editor};
 }
 async function closeLibraryEditor(page,host){
  page.removeAllListeners('dialog');page.once('dialog',d=>d.accept());
  await host.getByRole('button',{name:'Закрыть редактор',exact:true}).click();
  await host.waitFor({state:'detached'});await ready(page);
  page.on('dialog',d=>d.dismiss());
 }
 async function saveImportedLibraryDraft({login,password,width,packet}){
  return withLibraryProfile({login,password,width},async({page,content,go})=>{
   const kind=packet.context.kind;
   const info=await go(kind==='sop'?'sop.constructor':'frv.read','library/info',{kind});
   assert(info.can_prepare);assert(info.operations.some(o=>o.id===packet.context.operation_id));
   const root=content.getByRole('heading',{name:kind==='sop'?'Новый СОП':'Новое исследование ФРВ',exact:true}).locator('xpath=..');
   await root.waitFor();await field(root,'create_operation').selectOption(packet.context.operation_id);
   await root.getByRole('button',{name:'Импорт JSON',exact:true}).waitFor();
   const [opened]=await Promise.all([wait(page,'library/open','POST'),root.locator('input[type=file]').setInputFiles({name:'lc9-synthetic-'+kind+'.json',mimeType:'application/json',buffer:Buffer.from(packet.text)})]);
   assert.deepEqual(opened.request().postDataJSON(),packet.context);
   const context=await checked(opened);assert.equal(context.expected_revision,packet.expected_revision);
   const host=page.locator('#lc81-library-host'),preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');
   await preview.waitFor();
   assert((await preview.innerText()).includes('Исходный статус файла не подтверждает согласование или завершение в каталоге.'));
   await field(preview,'library_title').fill(packet.title);
   if(kind==='sop')await field(preview,'library_code').fill(packet.code);
   else await field(preview,'library_observed').fill(packet.observed_at);
   await captureReleaseCard(page,preview,evidenceDir,'library-'+kind+'-import-preview-'+width);
   const [saved]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:'Сохранить новый черновик',exact:true}).click()]);
   const {request_id,...sent}=saved.request().postDataJSON(),{request_id:fixtureId,...expected}=packet;
   assert(request_id);assert.deepEqual(sent,expected);
   const result=await checked(saved);assert.equal(result.state,'draft');assert(result.id);
   if(kind==='sop')assert(result.revision_id);else assert.equal(result.revision_id,null);
   await host.waitFor({state:'detached'});await ready(page);
   console.log('LC95_RELEASE1B_LIBRARY_IMPORT_BROWSER_SAVE_OK',kind,width);
   return result;
  });
 }
 async function openAuthorSop({page,go,valueRow,doc,code}){
  const registry=await go('sop.read_history','resources',{action:'sop.read_history'});
  const item=registry.items.find(x=>x.document_id===doc.id&&x.revision_id===doc.revision_id);
  assert(item&&item.code===code&&item.state==='draft'&&item.can_edit);
  const row=await valueRow('Код',code);
  return {item,row};
 }
 async function saveAuthorPassport({login,password,doc,code,day,format}){
  return withLibraryProfile({login,password,width:390},async session=>{
   const {page,content}=session;
   const open=async()=>{
    const {row}=await openAuthorSop({...session,doc,code});
    const [response]=await Promise.all([wait(page,'library/card','GET',{id:doc.revision_id}),row.getByRole('button',{name:'Карточка СОП',exact:true}).click()]);
    const d=await checked(response);assert.equal(d.revision.revision_id,doc.revision_id);assert.equal(d.revision.state,'draft');
    const card=content.getByRole('heading',{name:'Карточка СОП · '+code+' · v'+d.revision.version_no,exact:true}).locator('xpath=..');await card.waitFor();
    await card.locator('button[data-tab="passport"]').click();
    const body=card.locator(':scope > .lc81-card-tabs').locator('xpath=following-sibling::*[1]');
    await body.getByRole('heading',{name:'Паспорт',exact:true}).waitFor();await ready(page);
    return {d,body,card};
   };
   const {d,body}=await open();assert.equal(d.revision.document_rev,doc.rev);assert(d.revision.can_passport);
   const section=body.locator('details').filter({has:page.locator('summary').filter({hasText:/^Паспорт СОП$/})});
   assert.equal(await section.count(),1);await section.locator('summary').click();
   await field(section,'format').selectOption(format);await field(section,'changed').fill(day);
   await captureReleaseCard(page,section,evidenceDir,'sop-passport-filled-390');
   const [saved]=await Promise.all([wait(page,'library/passport','POST'),section.getByRole('button',{name:'Сохранить паспорт',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{id:doc.id,revision_id:doc.revision_id,expected_revision:doc.rev,print_format:format,changed_on:day});
   const result=await checked(saved);assert.equal(result.id,doc.id);assert.equal(result.revision_id,doc.revision_id);assert.equal(result.rev,doc.rev+1);
   await section.waitFor({state:'detached'});await ready(page);
   const fresh=await open();assert.equal(fresh.d.revision.document_rev,result.rev);
   assert.equal(fresh.d.revision.print_format,format);assert.equal(fresh.d.revision.changed_on,day);
   const text=await fresh.body.innerText();assert(text.includes(format==='portrait'?'Вертикальный':'Горизонтальный'));assert(text.includes(day));
   await captureReleaseCard(page,fresh.card,evidenceDir,'sop-passport-persisted-390');
   console.log('LC95_RELEASE1B_SOP_PASSPORT_CARD_SAVE_REOPEN_OK',390);
   return result;
  });
 }
 async function editAuthorSop({login,password,doc,code,action}){
  const saved=await withLibraryProfile({login,password,width:1440},async session=>{
   const {page}=session,{row,item}=await openAuthorSop({...session,doc,code});
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.context.command,'save');assert.equal(d.context.id,doc.id);assert.equal(d.context.revision_id,doc.revision_id);assert.equal(d.expected_revision,doc.rev);
   const old=JSON.parse(d.text),step=old.constructor.steps[0];
   assert(step.hasPhoto&&step.action!==action);
   const {editor,host}=await waitLibraryEditor(page);
   const input=editor.locator('[data-step-field=action]').first();assert.equal(await input.inputValue(),step.action);
   assert(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData));
   await input.fill(action);await input.blur();
   assert.equal(await input.inputValue(),action);
   await captureReleaseCard(page,host,evidenceDir,'sop-editor-changed-1440');
   await editor.locator('#lc-editor-send').click();
   const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
   const [saved]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:'Сохранить изменения черновика',exact:true}).click()]);
   const sent=saved.request().postDataJSON(),raw=JSON.parse(sent.text),next=raw.constructor.steps[0];
   assert.deepEqual(sent.context,d.context);assert.equal(sent.expected_revision,doc.rev);assert.equal(sent.title,item.title);assert.equal(sent.code,null);
   assert.equal(raw.constructor.steps.length,old.constructor.steps.length);assert.equal(next.action,action);
   assert.equal(next.reason,step.reason);assert.equal(next.durationSeconds,step.durationSeconds);assert(next.keyMoments.includes(step.keyMoments[0]));
   assert(next.hasPhoto&&Object.keys(raw.photoAssets).length===Object.keys(old.photoAssets).length);
   const result=await checked(saved);assert.equal(result.id,doc.id);assert.equal(result.revision_id,doc.revision_id);assert.equal(result.rev,doc.rev+1);assert.equal(result.state,'draft');
   await host.waitFor({state:'detached'});await ready(page);
   return result;
  });
  await withLibraryProfile({login,password,width:390},async session=>{
   const {page}=session,{row}=await openAuthorSop({...session,doc:saved,code});
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened),raw=JSON.parse(d.text);
   assert.equal(d.context.revision_id,saved.revision_id);assert.equal(d.expected_revision,saved.rev);assert.equal(raw.constructor.steps[0].action,action);assert(raw.constructor.steps[0].hasPhoto);
   const {editor,host}=await waitLibraryEditor(page);
   assert.equal(await editor.locator('[data-step-field=action]').first().inputValue(),action);
   assert(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData));
   await captureReleaseCard(page,host,evidenceDir,'sop-editor-reopened-390');
   await closeLibraryEditor(page,host);
   console.log('LC95_RELEASE1B_SOP_EDITOR_CHANGE_REOPEN_OK',1440,390);
  });
  return saved;
 }
 async function openFrvRegistry({go,valueRow,study,title,state}){
  const data=await go('frv.read','resources',{action:'frv.read'}),item=data.items.find(x=>x.id===study.id);
  assert(item&&item.title===title&&item.state===state&&item.can_summary);
  const row=await valueRow('Название',title);return {item,row};
 }
 async function checkFrvPhaseText(root,expected){
  const labels={baseline:'До улучшения',improved:'После улучшения',unassigned:'Без группы'};
  const cells=root.locator('td[data-label="Фаза"]');
  await cells.first().waitFor({state:'visible'});
  assert.deepEqual(await cells.allTextContents(),expected.cycles.map(c=>labels[c.phase]));
 }
 async function checkFrvSummary(page,row,id,expected){
  const [detail]=await Promise.all([wait(page,'library/detail','GET',{action:'frv.read_summary',id}),row.getByRole('button',{name:'Замеры',exact:true}).click()]);
  const {data}=await checked(detail);assert.deepEqual(data,expected);
  await row.getByText(/Фактические замеры · полных до:/).waitFor();
  assert((await row.innerText()).includes('после: '+expected.improvedCount+' · незаполнено: '+expected.missing));
  await checkFrvPhaseText(row,expected);
  return data;
 }
 async function finalizeAuthorFrv({login,password,study,title,summary}){
  return withLibraryProfile({login,password,width:1440},async session=>{
   const {page}=session,{row,item}=await openFrvRegistry({...session,study,title,state:'draft'});
   assert(item.can_edit&&item.can_finalize);assert.equal(item.rev,study.rev);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.context.id,study.id);assert.equal(d.expected_revision,study.rev);assert.equal(JSON.parse(d.text).cycles.length,summary.cycles.length);
   const {host}=await waitLibraryEditor(page);await captureReleaseCard(page,host,evidenceDir,'frv-editor-reopened-1440');await closeLibraryEditor(page,host);
   await checkFrvSummary(page,row,study.id,summary);
   const section=row.locator('details').filter({has:page.locator('summary').filter({hasText:/^Завершить исследование$/})});
   assert.equal(await section.count(),1);await section.locator('summary').click();
   const note='Учебная фиксация фактических циклов';
   await field(section,'note').fill(note);
   await captureReleaseCard(page,row,evidenceDir,'frv-finalize-filled-1440');
   const [saved]=await Promise.all([wait(page,'library/finalize','POST'),section.getByRole('button',{name:'Подтвердить завершение',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{id:study.id,expected_revision:study.rev,note});
   const result=await checked(saved);assert.equal(result.id,study.id);assert.equal(result.rev,study.rev+1);assert.equal(result.state,'final');
   await section.waitFor({state:'detached'});await ready(page);
   const fresh=await openFrvRegistry({...session,study:result,title,state:'final'});
   assert(!fresh.item.can_edit&&!fresh.item.can_finalize);assert.equal(await fresh.row.getByRole('button',{name:'Открыть редактор',exact:true}).count(),0);
   await checkFrvSummary(page,fresh.row,study.id,summary);
   await captureReleaseCard(page,fresh.row,evidenceDir,'frv-finalized-1440');
   console.log('LC95_RELEASE1B_FRV_FINALIZE_REOPEN_OK',1440);
   return result;
  });
 }
 async function createSopFromAuthorFrv({login,password,study,frvTitle,title,code,operationId,summary,planned,observed}){
  return withLibraryProfile({login,password,width:390},async session=>{
   const {page}=session,{row,item}=await openFrvRegistry({...session,study,title:frvTitle,state:'final'});
   assert(item.can_create_sop);await checkFrvSummary(page,row,study.id,summary);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Создать СОП из ФРВ',exact:true}).click()]);
   const d=await checked(opened);
   assert.deepEqual(d.context,{kind:'sop',command:'create',id:null,revision_id:null,operation_id:operationId,origin_id:study.id,origin_revision:study.rev});
   assert.equal(d.expected_revision,0);
   const first=JSON.parse(d.text).constructor.steps[0];assert.equal(first.durationSeconds,planned);assert.equal(first.frvSource.observedTimeSec,observed);assert.equal(first.frvSource.projectTimeSec,planned);
   const {editor,host}=await waitLibraryEditor(page);assert.equal(await editor.locator('[data-step-field=action]').first().inputValue(),first.action);
   await captureReleaseCard(page,host,evidenceDir,'frv-to-sop-editor-390');
   await editor.locator('#lc-editor-send').click();
   const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
   await field(preview,'library_title').fill(title);await field(preview,'library_code').fill(code);
   assert((await preview.innerText()).includes('Связь сохранится с черновиком'));
   const [saved]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:'Сохранить новый черновик',exact:true}).click()]);
   const sent=saved.request().postDataJSON(),step=JSON.parse(sent.text).constructor.steps[0];
   assert.deepEqual(sent.context,d.context);assert.equal(sent.title,title);assert.equal(sent.code,code);assert.equal(step.durationSeconds,planned);
   const doc=await checked(saved);assert.equal(doc.state,'draft');assert(doc.revision_id);await host.waitFor({state:'detached'});await ready(page);
   const {row:docRow}=await openAuthorSop({...session,doc,code});
   const [cardResponse]=await Promise.all([wait(page,'library/card','GET',{id:doc.revision_id}),docRow.getByRole('button',{name:'Карточка СОП',exact:true}).click()]);
   const card=await checked(cardResponse);assert.equal(card.revision.revision_id,doc.revision_id);assert(card.origin);
   const root=session.content.getByRole('heading',{name:'Карточка СОП · '+code+' · v'+card.revision.version_no,exact:true}).locator('xpath=..');
   await root.waitFor();
   const [originResponse]=await Promise.all([wait(page,'library/origin','GET',{id:doc.revision_id}),root.locator('button[data-tab="frv"]').click()]);
   const source=await checked(originResponse);assert.equal(source.study_id,study.id);assert(source.current);assert.deepEqual(source.summary,summary);
   const sourcePanel=root.getByRole('heading',{name:'Сохранённый снимок исходного ФРВ',exact:true}).locator('xpath=..');await sourcePanel.waitFor();
   await checkFrvPhaseText(sourcePanel,summary);
   await captureReleaseCard(page,sourcePanel,evidenceDir,'frv-to-sop-origin-390');
   console.log('LC95_RELEASE1B_FRV_TO_SOP_ORIGIN_BROWSER_OK',390);
   return doc;
  });
 }

 // RELEASE-1B: hand-enter measured cycles in the real isolated FRV
 // editor; use actual controls, never state assignment or a fabricated POST.
 const frvField=(editor,ci,oi,key)=>editor.locator('#frvStudyCycles [data-fs="'+key+'"][data-ci="'+ci+'"][data-oi="'+oi+'"]');
 const measuredShape=raw=>raw.cycles.map(c=>({id:c.id,phase:c.phase,observations:c.observations.map(o=>({id:o.id,action:o.actionRaw,seconds:o.durationSec,category:o.valueType,inSop:o.standardCandidate,comment:o.comment??''}))}));
 function assertManualFrv(raw,{after,approved,stale,observed,planned,previous=null}){
  assert.equal(raw.schemaVersion,'FRV-1.3');assert.equal(raw.study.operationId,'Первая операция TWI');
  assert.equal(raw.study.workplace,'Учебный стенд ФРВ');assert.equal(raw.study.studyId,'QA-RELEASE1B-MANUAL-FRV');
  assert.equal(raw.study.processDescription,'Ручная фиксация времени проверки и ожидания');
  const shape=measuredShape(raw);
  assert.deepEqual(shape.map(c=>c.phase),['baseline','improved']);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.seconds)),[[32,8],[after,4]]);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.action)),[['Контроль детали','Ожидание'],['Контроль детали','Ожидание']]);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.category)),[['VA','WAIT'],['VA','WAIT']]);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.inSop)),[[true,false],[true,false]]);
  assert.equal(shape[0].observations[0].comment,'Учебное наблюдение');
  const ids=shape.flatMap(c=>c.observations.map(o=>o.id));assert(ids.every(Boolean));assert.equal(new Set(ids).size,4);
  if(previous){
   const expected=measuredShape(previous);expected[1].observations[0].seconds=after;
   assert.deepEqual(shape,expected,'Editing must preserve every other measurement and its identity');
  }
  assert.equal(raw.comparisonApproved,approved);
  assert(raw.standard);assert.equal(raw.standard.outdated,stale);assert.equal(raw.standard.steps.length,1);
  const step=raw.standard.steps[0];assert.equal(step.action,'Контроль детали');
  assert.equal(step.observedTimeSec,observed);assert.equal(step.plannedTimeSec,planned);
  assert.deepEqual(step.sourceObservationIds,[shape[0].observations[0].id,shape[1].observations[0].id]);
  assert.equal(step.keyMoment,'Учебный ключевой момент');assert.equal(step.reason,'Учебное основание');
  return shape;
 }
 async function approveManualFrvComparison(editor,expectedAfter,expectedDelta){
  const approval=editor.locator('#frv34CompareApproved');await approval.waitFor({state:'attached'});
  const details=approval.locator('xpath=ancestor::details[1]');
  if(!await details.evaluate(e=>e.open))await details.locator('summary').click();
  assert(!await approval.isChecked());await approval.check();
  const actual=await editor.evaluate(()=>frv34AnalyticsData().comparison);
  assert(actual.approved&&actual.comparable);assert.equal(actual.baselineSec,40);
  assert.equal(actual.improvedSec,expectedAfter);assert.equal(actual.deltaSec,expectedDelta);
 }
 async function prepareManualFrvStandard(editor,observed,planned){
  await editor.locator('#frvStudyMakeSokBtn').click();
  const rows=editor.locator('[data-frvs-step="plannedTimeSec"]');await rows.first().waitFor();
  assert.equal(await rows.count(),1);assert.equal(Number(await rows.first().inputValue()),observed);
  await rows.first().fill(String(planned));
  await editor.locator('[data-frvs-step="keyMoment"]').first().fill('Учебный ключевой момент');
  await editor.locator('[data-frvs-step="reason"]').first().fill('Учебное основание');
  assert.equal(Number(await rows.first().inputValue()),planned);
 }
 async function saveManualFrvEditor({page,editor,host,context,revision,title,day,previous=null,expected,tag}){
  await editor.locator('#lc-editor-send').click();
  const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
  if(previous){
   assert.equal(await field(preview,'library_title').inputValue(),title);
   assert.equal(await field(preview,'library_observed').inputValue(),day);
  }else{
   await field(preview,'library_title').fill(title);await field(preview,'library_observed').fill(day);
  }
  assert((await preview.innerText()).includes('Циклов: 2'));
  const [response]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:previous?'Сохранить изменения черновика':'Сохранить новый черновик',exact:true}).click()]);
  const sent=response.request().postDataJSON();assert(sent.request_id);
  assert.deepEqual(sent.context,context);assert.equal(sent.expected_revision,revision);
  assert.equal(sent.title,title);assert.equal(sent.observed_at,day);assert.equal(sent.code,null);
  const raw=JSON.parse(sent.text);assertManualFrv(raw,{...expected,previous});
  const result=await checked(response);assert.equal(result.state,'draft');assert.equal(result.revision_id,null);assert.equal(result.rev,revision+1);
  if(previous)assert.equal(result.id,context.id);
  await host.waitFor({state:'detached'});await ready(page);
  console.log('LC95_RELEASE1B_FRV_MANUAL_EDITOR_PERSIST_OK',tag);
  return {study:result,raw,text:sent.text};
 }
 async function createManualFrv({login,password,operationId,title,day}){
  return withLibraryProfile({login,password,width:1440},async({page,content,go})=>{
   const info=await go('frv.read','library/info',{kind:'frv'});
   assert(info.can_prepare&&info.operations.some(x=>x.id===operationId));
   const root=content.getByRole('heading',{name:'Новое исследование ФРВ',exact:true}).locator('xpath=..');
   await field(root,'create_operation').selectOption(operationId);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),root.getByRole('button',{name:'Открыть конструктор',exact:true}).click()]);
   const d=await checked(opened);
   assert.deepEqual(d.context,{kind:'frv',command:'create',id:null,revision_id:null,operation_id:operationId,origin_id:null,origin_revision:null});
   assert.equal(d.expected_revision,0);assert.equal(d.text,null);
   const {editor,host}=await waitLibraryEditor(page);
   assert.equal(await editor.locator('#frvs-operationId').inputValue(),'Первая операция TWI');
   await editor.locator('#frvs-studyId').fill('QA-RELEASE1B-MANUAL-FRV');
   await editor.locator('#frvs-workplace').fill('Учебный стенд ФРВ');
   await editor.locator('#frvs-processDescription').fill('Ручная фиксация времени проверки и ожидания');
   assert.equal(await editor.locator('#frvStudyCycles [data-fs="actionRaw"]').count(),1);
   const setRow=async(oi,action,seconds,category)=>{
    await frvField(editor,0,oi,'actionRaw').fill(action);
    await frvField(editor,0,oi,'durationSec').fill(String(seconds));
    await frvField(editor,0,oi,'valueType').selectOption(category);
   };
   await setRow(0,'Контроль детали',32,'VA');
   await frvField(editor,0,0,'comment').fill('Учебное наблюдение');
   await editor.locator('#frvStudyAddRowBtn').click();
   await setRow(1,'Ожидание',8,'WAIT');
   assert(await frvField(editor,0,0,'standardCandidate').isChecked());assert(!await frvField(editor,0,1,'standardCandidate').isChecked());
   await editor.locator('[data-frvs-phase="0"]').selectOption('baseline');
   await editor.locator('[data-frvs-repeat="0"]').click();
   assert.equal(await editor.locator('#frvStudyCycles [data-fs="actionRaw"]').count(),4);
   for(const [oi,action] of ['Контроль детали','Ожидание'].entries()){
    assert.equal(await frvField(editor,1,oi,'actionRaw').inputValue(),action);
    assert.equal(await frvField(editor,1,oi,'durationSec').inputValue(),'','Repeated cycle must never copy the measured time');
   }
   await captureReleaseCard(page,editor.locator('[data-frvs-cycle="1"]'),evidenceDir,'frv-manual-repeated-unmeasured-1440');
   await editor.locator('[data-frvs-phase="1"]').selectOption('improved');
   await frvField(editor,1,0,'durationSec').fill('24');await frvField(editor,1,1,'durationSec').fill('4');
   const unapproved=await editor.evaluate(()=>frv34AnalyticsData().comparison);
   assert.equal(unapproved.baselineSec,40);assert.equal(unapproved.improvedSec,28);assert(!unapproved.comparable);assert.equal(unapproved.deltaSec,null);
   await approveManualFrvComparison(editor,28,12);
   await prepareManualFrvStandard(editor,28,22);
   await captureReleaseCard(page,editor.locator('#frvStudyDraftSteps'),evidenceDir,'frv-manual-standard-1440');
   return saveManualFrvEditor({page,editor,host,context:d.context,revision:0,title,day,expected:{after:24,approved:true,stale:false,observed:28,planned:22},tag:'create-1440'});
  });
 }
 async function changeManualFrv({login,password,title,day,prior,regenerate=false}){
  const width=regenerate?1440:390;
  return withLibraryProfile({login,password,width},async session=>{
   const {page}=session,{row,item}=await openFrvRegistry({...session,study:prior.study,title,state:'draft'});
   assert(item.can_edit);assert.equal(item.rev,prior.study.rev);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened);
   assert.equal(d.context.id,prior.study.id);assert.equal(d.context.command,'save');assert.equal(d.expected_revision,prior.study.rev);
   assert.equal(d.text,prior.text);
   const {editor,host}=await waitLibraryEditor(page);
   const before=await editor.evaluate(()=>frvStudyExport());
   assert.deepEqual(measuredShape(before),measuredShape(prior.raw));
   assert.deepEqual(before.standard,prior.raw.standard);
   assert.equal(before.comparisonApproved,prior.raw.comparisonApproved);
   if(!regenerate){
    assert.equal(await frvField(editor,1,0,'durationSec').inputValue(),'24');
    await frvField(editor,1,0,'durationSec').fill('20');
    const changed=await editor.evaluate(()=>frvStudyExport());
    assertManualFrv(changed,{after:20,approved:false,stale:true,observed:28,planned:22,previous:prior.raw});
    const comparison=await editor.evaluate(()=>frv34AnalyticsData().comparison);
    assert(!comparison.comparable);assert.equal(comparison.deltaSec,null);
    assert.equal(comparison.baselineSec,40);assert.equal(comparison.improvedSec,24);
    const oldProject=editor.locator('#frvStudyDraftSteps');const warning=oldProject.locator('[data-lc-frv-stale="1"]');
    await warning.waitFor({state:'visible'});assert.equal(await warning.count(),1);
    assert.equal(await warning.textContent(),'Замеры изменились — обновите проект шагов');
    assert.equal(Number(await oldProject.locator('[data-frvs-step="plannedTimeSec"]').first().inputValue()),22);
    await captureReleaseCard(page,oldProject,evidenceDir,'frv-manual-stale-project-390');
   }else{
    assert.equal(await frvField(editor,1,0,'durationSec').inputValue(),'20');
    assert(before.standard.outdated&&!before.comparisonApproved);
    await approveManualFrvComparison(editor,24,16);
    await prepareManualFrvStandard(editor,26,18);
    assert.equal(await editor.locator('#frvStudyDraftSteps [data-lc-frv-stale="1"]').count(),0);
    assert(!(await editor.locator('#frvStudyDraftSteps').innerText()).includes('Замеры изменились'));
    await captureReleaseCard(page,editor.locator('#frvStudyDraftSteps'),evidenceDir,'frv-manual-regenerated-project-1440');
   }
   return saveManualFrvEditor({page,editor,host,context:d.context,revision:prior.study.rev,title,day,previous:prior.raw,expected:{after:20,approved:regenerate,stale:!regenerate,observed:regenerate?26:28,planned:regenerate?18:22},tag:regenerate?'regenerate-1440':'edit-390'});
  });
 }
 async function inspectMonthlyMatrix({login,password,unitId,month,view,personId,shiftId}){
  for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);await checked(logged);await ready(page);
    const nav=page.locator('#nav'),content=page.locator('#content'),link=nav.locator('[data-action="matrix.read"]');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    await openSection(link);await link.click();
    await content.getByRole('button',{name:'Месячные периоды матриц',exact:true}).click();
    const [index]=await Promise.all([wait(page,'matrix/periods','GET',{unit_id:unitId,month}),content.getByRole('row').filter({hasText:view.unit}).getByRole('button',{name:'Подтверждён',exact:true}).click()]);
    await checked(index);
    const sheet=content.locator('[data-matrix-sheet=full]');
    const compare=async d=>{
     await sheet.waitFor();const rr=sheet.locator('tbody tr');
     assert.deepEqual(await sheet.locator('.lc9-matrix-groups th').allTextContents(),['Сотрудники','СОП / компетенции','Компетенции сотрудника','Потребности сотрудника']);
     assert.equal(await content.locator('.lc9-matrix-legend-item').count(),4);
     assert((await content.locator('.lc9-matrix-passport').innerText()).includes(d.enterprise_name||'Предприятие: не зафиксировано / недоступно'));
     assert((await content.locator('.lc9-matrix-passport').innerText()).includes('Утверждение и подпись: не зарегистрированы'));
     assert.equal(await rr.count(),d.roster.length+4);
     for(const [i,p] of d.roster.entries()){
      assert.equal((await rr.nth(i).locator('td').nth(1).innerText()).trim(),p.name+(p.instructor?' · И':''));
      assert.equal(await rr.nth(i).locator('td').nth(1).evaluate(e=>e.classList.contains('lc9-matrix-instructor-name')),!!p.instructor);
      for(const [j,x] of d.cells[i].entries()){
       const td=rr.nth(i).locator('td').nth(j+3);
       assert.equal((await td.innerText()).trim(),matrixCellText(x));
       const gap=x.applicability!=='exclude'&&x.target_level!==null&&(x.need>0||x.actual===null);
       assert.equal(await td.locator('.lc81-matrix-cell').getAttribute('data-gap'),gap?'1':null);
      }
      for(let j=0;j<4;j++)assert.equal(await rr.nth(i).locator('td').nth(d.columns.length+3+j).evaluate((e,k)=>e.classList.contains(k),j===3?'lc9-matrix-needs':'lc9-matrix-totals'),true);
      for(const [j,k] of ['base','actual','target','need'].entries())assert.equal((await rr.nth(i).locator('td').nth(d.columns.length+3+j).innerText()).trim(),d.byPerson[i][k+'Count']?String(d.byPerson[i][k]):'—');
     }
     for(const [i,k] of ['base','actual','target','need'].entries()){
      const row=rr.nth(d.roster.length+i);
      for(const [j,z] of d.bySkill.entries())assert.equal((await row.locator('td').nth(j+3).innerText()).trim(),z[k+'Count']?String(z[k]):'—');
     }
     assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),width+' document overflow');
     if(width===390){
      const sizes=await sheet.evaluate(e=>{
       e.scrollLeft=e.scrollWidth;
       const box=e.getBoundingClientRect(),row=e.querySelector('tbody tr'),name=row.cells[1].getBoundingClientRect(),last=row.cells[row.cells.length-1].getBoundingClientRect();
       const result={width:e.clientWidth,scroll:e.scrollWidth,left:e.scrollLeft,pinned:Math.round(name.right-box.left),rightVisible:last.left>=name.right-2&&last.right<=box.left+e.clientWidth+2};
       e.scrollLeft=0;return result;
      });
      assert(sizes.scroll>sizes.width&&sizes.left>0,'Mobile matrix must scroll inside its own sheet');
      assert(sizes.pinned<=Math.round(sizes.width*.55),'Frozen identity must not occupy the whole mobile sheet: '+JSON.stringify(sizes));
      assert(sizes.rightVisible,'Rightmost need column must be visible in full beyond the pinned identity: '+JSON.stringify(sizes));
     }
    };
    const download=async(label,d)=>{
     const [response,download]=await Promise.all([wait(page,'forms/export','POST'),page.waitForEvent('download'),content.getByRole('button',{name:label,exact:true}).click()]);
     assert.equal(response.status(),200);assert(download.suggestedFilename().endsWith('.xlsx'));await assertNativeMatrixWorkbook(await download.path(),d);
     await evidenceWorkbook(download,'matrix-'+(d.view?.person_id?'person':d.view?.shift_id?'shift':'full')+'-'+width);
    };
    await compare(view);
    const axis=sheet.locator('[data-ux-matrix-cell]').first();if(await axis.count()){
     await axis.focus();assert.equal(await axis.getAttribute('aria-pressed'),'true');assert.equal(await sheet.locator('.ux-axis').count(),2);assert.equal(await sheet.locator('.lc9-matrix-columns .ux-axis').count(),1);
     assert.equal(await sheet.locator('tbody .ux-axis').innerText(),view.roster[0].name+(view.roster[0].instructor?' · И':''));
     assert((await content.locator('.ux-matrix-status').innerText()).includes(view.columns[0].title));await evidenceElement(sheet,'matrix-axis-'+width);
     const next=sheet.locator('[data-ux-matrix-cell]').nth(1);if(await next.count()){await next.focus();assert.equal(await axis.getAttribute('aria-pressed'),'false');assert.equal(await next.getAttribute('aria-pressed'),'true');assert.equal(await sheet.locator('.ux-axis').count(),2)}
    }
    await evidenceScreenshot(page,'matrix-full-'+width);
    await evidenceElement(sheet,'matrix-grid-top-'+width);
    if(evidenceDir){
     await sheet.evaluate(e=>{e.scrollTop=e.scrollHeight});
     const bottom=await sheet.evaluate(e=>{const b=e.getBoundingClientRect(),row=e.querySelector('tbody tr:last-child').getBoundingClientRect();return row.bottom<=b.top+e.clientHeight+3});
     assert(bottom,'The final totals row must be reachable inside the worksheet');
     await evidenceElement(sheet,'matrix-grid-bottom-'+width);
     if(width===390){
      await sheet.evaluate(e=>{e.scrollLeft=e.scrollWidth});
      await evidenceElement(sheet,'matrix-grid-right-bottom-'+width);
      await sheet.evaluate(e=>{e.scrollTop=0});
      await evidenceElement(sheet,'matrix-grid-right-top-'+width);
      await evidenceScreenshot(page,'matrix-full-right-'+width);
     }
     await sheet.evaluate(e=>{e.scrollLeft=0;e.scrollTop=0});
    }
    await download('Матрица XLSX',view);
    const i=view.roster.findIndex(r=>r.person_id===personId);assert(i>=0);
    const x=view.cells[i][0];assert(x.fact);
    const cell=sheet.locator('tbody tr').nth(i).locator('td').nth(3).locator('button');
    const heading=content.getByRole('heading',{name:view.roster[i].name+' · '+view.columns[0].title,exact:true});
    const openCell=async()=>{await cell.click();await heading.waitFor();await ready(page)};
    await openCell();const cellCard=heading.locator('xpath=..');
    const cellText=await cellCard.innerText();assert(cellText.includes('Факт: '+x.actual));assert(cellText.includes('Целевой уровень: '+(x.target_level??'—')));
    assert(cellText.includes('Допуск: '+(x.admission||'Нет доступного решения')));
    await captureReleaseCard(page,cellCard,evidenceDir,'matrix-cell-source-'+width);
    const [fact]=await Promise.all([wait(page,'assessment/detail','GET',{id:x.fact.id}),cellCard.getByRole('button',{name:'Открыть оценку',exact:true}).click()]);
    const qualification=await checked(fact);assert.equal(qualification.id,x.fact.id);assert.equal(qualification.kind,'qualification');assert(qualification.items.some(q=>q.skill_id===view.columns[0].skill_id&&q.level===x.actual));
    const assessment=content.getByRole('heading',{name:'Квалификация по СОП · '+(qualification.person||''),exact:true}).locator('xpath=..');
    await assessment.waitFor();await captureReleaseCard(page,assessment,evidenceDir,'matrix-cell-qualification-'+width);
    await openCell();assert(x.fact.revision_id,'Fixture qualification must identify its recorded SOP');
    const [standard]=await Promise.all([wait(page,'library/card','GET',{id:x.fact.revision_id}),cellCard.getByRole('button',{name:'СОП оценки',exact:true}).click()]);
    const sop=await checked(standard);assert.equal(sop.revision.revision_id,x.fact.revision_id);
    const sopCard=content.getByRole('heading',{name:'Карточка СОП · '+sop.revision.code+' · v'+sop.revision.version_no,exact:true}).locator('xpath=..');
    await sopCard.waitFor();await captureReleaseCard(page,sopCard,evidenceDir,'matrix-cell-sop-'+width);
    await openCell();await cellCard.getByRole('button',{name:'Закрыть ячейку',exact:true}).click();
    await heading.waitFor({state:'detached'});
    const same=await checked(await qaRead(page.request,origin+'/api/lc81/matrix/detail?id='+encodeURIComponent(view.id)));
    assert.equal(same.id,view.id);assert.equal(same.rev,view.rev);assert.deepEqual(same.cells,view.cells);assert.deepEqual(same.totals,view.totals);
    await compare(same);console.log('LC95_RELEASE1B_MATRIX_CELL_QUALIFICATION_SOP_RETURN_OK',width);
    const filter=async(name,value,query)=>{
     await field(content,name).selectOption(value);
     const [response]=await Promise.all([wait(page,'matrix/detail','GET',{id:view.id,...query}),content.getByRole('button',{name:'Показать выбранный разрез',exact:true}).click()]);
     const d=await checked(response);await compare(d);return d;
    };
    const personal=await filter('matrix_person',personId,{person_id:personId});assert.deepEqual(personal.roster.map(r=>r.person_id),[personId]);assert((await content.locator('.lc9-matrix-passport').innerText()).includes('Индивидуальный разрез'));await evidenceElement(sheet,'matrix-grid-person-'+width);await download('Скачать выбранный разрез XLSX',personal);
    const [restored]=await Promise.all([wait(page,'matrix/detail','GET',{id:view.id}),content.getByRole('button',{name:'Вернуть полный лист',exact:true}).click()]);await compare(await checked(restored));
    const shift=await filter('matrix_shift',shiftId,{shift_id:shiftId});assert.equal(shift.view.shift_id,shiftId);await evidenceElement(sheet,'matrix-grid-shift-'+width);await download('Скачать выбранный разрез XLSX',shift);
    assert.deepEqual(errors,[]);console.log('LC95_CLEAN6G_NATIVE_MATRIX_BROWSER_REAL_DOWNLOAD_OK',width);
   }finally{await ctx.close()}
  }
 }
 async function signerBrowser(login,password,width,fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=page.locator('#nav [data-action="plan.read"]'),group=nav.locator('xpath=ancestor::details');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   const opened=wait(page,'calendar/view','GET',{mode:'plan'});await nav.click();const view=await checked(await opened);
   await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await fn(page,content,view);assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
 }
 // MP-5: exact live review source, native editor, and return to the
 // selected obligation. Closing the editor without saving never creates a revision.
 async function reviewSopFromPlan({login,password,id,cycle,width,command}){
  let saved=null;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const matches=view.items.filter(x=>x.route?.type==='sop'&&x.route.id===id&&x.route.review_cycle===cycle&&x.pending);
   assert.equal(matches.length,1);const item=matches[0];
   const summary=await selectPlanItem(content,item);
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'library/card','GET',{id}),summary.getByRole('button',{name:'Пересмотреть СОП',exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.key===item.key).length,1);
   let before=await checked(opened);assert.equal(before.review_owner.cycle.id,cycle);
   const record=content.locator('.lcux-record'),review=record.getByRole('heading',{name:'Пересмотр СОП',exact:true}).locator('xpath=..');
   await review.waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   if(before.review_owner.cycle.can_take){
    const c=before.review_owner.cycle;
    const [taken,reopened]=await Promise.all([wait(page,'library/review-cycle','POST'),wait(page,'library/card','GET',{id}),review.getByRole('button',{name:'Взять в работу',exact:true}).click()]);
    assert.deepEqual(taken.request().postDataJSON(),{revision_id:id,cycle_id:cycle,expected_revision:c.rev,expected_owner_revision:before.review_owner.rev,command:'take',fields:{}});
    assert.equal((await checked(taken)).state,'in_progress');before=await checked(reopened);assert.equal(before.review_owner.cycle.state,'in_progress');
   }
   assert(before.review_owner.cycle.can_revise);assert(!before.review_owner.cycle.revision_in_progress);
   const openedEditor=wait(page,'library/open','POST');
   await review.getByRole('button',{name:'Начать новую редакцию',exact:true}).click();
   const response=await openedEditor,d=await checked(response),raw=JSON.parse(d.text);
   assert.equal(d.context.command,'revise');assert.equal(d.context.revision_id,id);assert.equal(d.context.id,before.revision.document_id);
   assert.deepEqual(response.request().postDataJSON(),d.context);
   const {host,editor}=await waitLibraryEditor(page);
   const step=raw.constructor.steps[0];assert(step.hasPhoto);
   assert.equal(await editor.locator('[data-step-field=action]').first().inputValue(),step.action);
   assert(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData));
   if(command==='cancel-editor'){
    await closeLibraryEditor(page,host);await review.getByRole('button',{name:'Начать новую редакцию',exact:true}).waitFor();return;
   }
   assert.equal(command,'save-editor');
   await editor.locator('#lc-editor-send').click();
   const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
   const [saveResponse,planResponse]=await Promise.all([wait(page,'library/save','POST'),wait(page,'calendar/view','GET',{mode:'plan'}),preview.getByRole('button',{name:'Создать новую редакцию',exact:true}).click()]);
   saved=await checked(saveResponse);assert.equal(saved.id,d.context.id);assert.notEqual(saved.revision_id,id);assert.equal(saved.state,'draft');
   const sent=saveResponse.request().postDataJSON(),copy=JSON.parse(sent.text);
   assert.deepEqual(sent.context,d.context);assert.equal(sent.expected_revision,d.expected_revision);assert.equal(copy.constructor.steps.length,raw.constructor.steps.length);
   assert.equal(copy.constructor.steps[0].action,step.action);assert.equal(copy.constructor.steps[0].reason,step.reason);assert(copy.constructor.steps[0].hasPhoto);
   const after=await checked(planResponse);assert.equal(after.items.filter(x=>x.key===item.key&&x.pending).length,1);
   await host.waitFor({state:'detached'});await ready(page);
   await content.locator('.lcux-row[data-selected="1"][data-key="'+item.key+'"]').waitFor();assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
  });
  console.log('LC9_MP5_NATIVE_REVIEW_EDITOR_RETURN_OK',width,command);
  return saved;
 }
 // MP-4 intake: the initial notice is a shared-review signal, not a plan
 // row. The same native detail and read receipt work before and after claim.
 async function inspectRemarkIntake({login,password,id,width,claim=false,state='new',responsible=null,reason=null}){
  let saved=null;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   assert.equal(view.items.filter(x=>x.route?.id===id&&x.pending).length,0);
   const feedWait=wait(page,'notifications','GET',{limit:'30'});
   await page.locator('#lc82-bell').click();const feed=await checked(await feedWait);
   const signals=feed.items.filter(n=>n.route?.id===id&&n.kind==='remark_received');assert.equal(signals.length,1);
   const signal=signals[0];assert.equal(signal.pending,false);assert.deepEqual(signal.route,{type:'remark',id});
   const row=page.locator('[data-notice-id="'+signal.id+'"]');await row.waitFor({state:'visible'});
   const proof=async tag=>{const dir=process.env.LC9_MP4_EVIDENCE_DIR;if(dir){await fs.mkdir(dir,{recursive:true});await page.screenshot({path:path.join(dir,'mp4-'+tag+'-'+width+'.png'),fullPage:true,animations:'disabled'})}};
   if(claim)await proof('incoming');
   const [resolved,opened,read]=await Promise.all([wait(page,'notifications/resolve','GET',{id:signal.id}),wait(page,'remarks/detail','GET',{id}),wait(page,'notifications/read','POST'),row.getByRole('button',{name:'Открыть замечание',exact:true}).click()]);
   assert.deepEqual((await checked(resolved)).route,signal.route);assert.deepEqual(read.request().postDataJSON(),{id:signal.id});await checked(read);
   const before=await checked(opened);assert.equal(before.id,id);assert.equal(before.state,state);assert.equal(before.can_take,claim);assert(!before.can_review&&!before.can_assign);
   await content.getByRole('heading',{name:'Замечание к шагу СОП',exact:true}).waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   if(responsible){assert.equal(before.routing.name,responsible);assert((await content.innerText()).includes('Ответственный: '+responsible));}
   if(reason){assert(before.history.some(x=>x.note===reason));assert((await content.innerText()).includes(reason));}
   assert.equal(await content.getByRole('button',{name:'Зарегистрировать решение',exact:true}).count(),0);
   assert.equal(await content.getByRole('button',{name:'Взять на рассмотрение',exact:true}).count(),claim?1:0);
   await proof(claim?'before-take':'observer-'+state);
   if(claim){
    const [changed,reopened]=await Promise.all([wait(page,'remarks/change','POST'),wait(page,'remarks/detail','GET',{id}),content.getByRole('button',{name:'Взять на рассмотрение',exact:true}).click()]);
    assert.deepEqual(changed.request().postDataJSON(),{id,expected_revision:before.rev,command:'take',note:null,task:null,assignment_id:null});
    saved=await checked(changed);assert.equal(saved.id,id);assert.equal(saved.state,'review');assert.equal(saved.rev,before.rev+1);assert(saved.routing.mine&&saved.routing.assignment_id);
    const fresh=await checked(reopened);assert.equal(fresh.routing.assignment_id,saved.routing.assignment_id);assert(fresh.can_review&&!fresh.can_take);
    await ready(page);await proof('claimed');
   }
   const back=wait(page,'calendar/view','GET',{mode:'plan'});await content.getByRole('button',{name:'Вернуться к рабочему разделу',exact:true}).click();
   const after=await checked(await back);assert.equal(after.items.filter(x=>x.route?.id===id&&x.pending).length,claim?1:0);
   await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await ready(page);
   await proof(claim?'one-personal-task':'observer-no-task-'+state);
   console.log('LC9_MP4_INTAKE_NATIVE_NOTICE_AND_PLAN_OK',width,claim,state);
  });return saved;
 }
 // MP-4: exact remark assignment from the personal queue, with native
 // decision controls and server responses, not a second local task.
 async function resolveNativeRemark({login,password,id,width,command,reason=null}){
  let saved;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const items=view.items.filter(x=>x.route?.type==='remark'&&x.route.id===id);
   assert.equal(items.length,1);const item=items[0];assert(item.pending&&!item.overdue&&item.route.remark_assignment);
   const summary=await selectPlanItem(content,item);
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'remarks/detail','GET',{id,remark_assignment:item.route.remark_assignment}),summary.getByRole('button',{name:'Разобрать замечание',exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.key===item.key).length,1);
   const before=await checked(opened);assert.equal(before.id,id);assert(before.can_review);assert.equal(before.routing.assignment_id,item.route.remark_assignment);
   const record=content.locator('.lcux-record');await record.getByRole('heading',{name:'Замечание к шагу СОП',exact:true}).waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   let control;
   if(command==='take')control=record.getByRole('button',{name:'Взять на рассмотрение',exact:true});
   else{
    assert(['accept','reject'].includes(command));const label='Зарегистрировать решение',f=record.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
    assert.equal(await f.count(),1);await field(f,'decision').selectOption(command);await field(f,'reason').fill(reason);control=f.getByRole('button',{name:label,exact:true});
   }
   const [response,refreshed]=await Promise.all([wait(page,'remarks/change','POST'),wait(page,'calendar/view','GET',{mode:'plan'}),control.click()]);
   assert.deepEqual(response.request().postDataJSON(),{id,expected_revision:before.rev,command,note:reason,task:null,assignment_id:item.route.remark_assignment});
   saved=await checked(response);assert.equal(saved.id,id);assert.equal(saved.rev,before.rev+1);
   const next=(await checked(refreshed)).items.filter(x=>x.key===item.key);assert.equal(next.length,1);assert.equal(next[0].pending,command==='take');await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC9_MP4_NATIVE_REMARK_BROWSER_OK',width,command);
  });
  return saved;
 }
 // MP-3: open the same native composition directly from the current vote.
 async function approveNativePlan({login,password,id,width,stage,grantId=null,note='QA согласование из личного плана'}){
  let saved;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const items=view.items.filter(x=>x.route?.type==='training_plan_approval'&&x.route.id===id);
   assert.equal(items.length,1);const item=items[0];assert.equal(item.route.stage,stage);assert.equal(item.route.grant_id??null,grantId);assert(item.pending&&!item.overdue);
   const summary=await selectPlanItem(content,item,'Согласования');
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'training/plan-detail','GET',{id,stage,...(grantId?{grant_id:grantId}:{})}),summary.getByRole('button',{name:'Открыть план обучения',exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.key===item.key).length,1);
   const before=await checked(opened);assert.equal(before.id,id);assert(before.votes[stage].can);
   const card=content.locator('.lcux-record').getByRole('heading',{name:before.title,exact:true}).locator('xpath=..');await card.waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   const label=grantId?'Согласовать состав своей смены':'Согласовать весь план',control=card.getByRole('button',{name:label,exact:true});
   // Playwright's has locator is evaluated relative to each form. A
   // card-rooted locator cannot be found inside that form.
   const f=card.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
   assert.equal(await f.count(),1,'One exact active approval form');
   assert.equal(await field(f,'note').count(),1,'One note field in the active approval form');
   await field(f,'note').fill(note);
   const [response,refreshed]=await Promise.all([wait(page,grantId?'lc9/shift-plan-approve':'training/plan-approve','POST'),wait(page,'calendar/view','GET',{mode:'plan'}),control.click()]);
   assert.deepEqual(response.request().postDataJSON(),grantId?{grant_id:grantId,id,note}:{id,kind:stage,note});saved=await checked(response);assert.equal(saved.id,id);
   assert(!(await checked(refreshed)).items.some(x=>x.key===item.key));await ready(page);
   console.log('LC9_MP3_NATIVE_PLAN_APPROVAL_BROWSER_OK',width,stage);
  });
  return saved;
 }
 // MP-2B: real personal plan, exact source and native submit at both widths.
 async function changeLeadershipResult({login,password,id,width,command,note='',result=''}){
  let saved;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const items=view.items.filter(x=>x.route?.type==='task'&&x.route.id===id);
   assert.equal(items.length,1,'One exact task in personal plan');assert(items[0].pending);
   const item=items[0],summary=await selectPlanItem(content,item);
   const label=item.primary_action==='task-review'?'Проверить результат':['implemented','task_review_wait'].includes(item.state)?'Открыть результат':'Открыть задачу';
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'tasks/detail','GET',{id}),summary.getByRole('button',{name:label,exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.route?.id===id).length,1);
   const before=await checked(opened);assert.equal(before.id,id);assert(before.result_review);
   const card=content.locator('.lcux-record').getByRole('heading',{name:before.title,exact:true}).locator('xpath=..');
   await card.waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   let control,packet,endpoint='tasks/change';
   if(command==='start'){
    assert(before.cap.start);control=card.getByRole('button',{name:'Взять в работу',exact:true});packet={id,expected_revision:before.rev,command,fields:{}};
   }else if(command==='implement'){
    assert(before.cap.implement);endpoint='tasks/implement';await card.getByText('Передача результата',{exact:true}).click();await field(card,'result').fill(result);control=card.getByRole('button',{name:'Передать на проверку',exact:true});packet={id,expected_revision:before.rev,result};
   }else if(command==='review_return'){
    assert(before.result_review.can_decide);await card.getByText('Вернуть на доработку',{exact:true}).first().click();await field(card,'note').fill(note);control=card.getByRole('button',{name:'Вернуть на доработку',exact:true});packet={id,expected_revision:before.rev,command,fields:{note}};
   }else if(command==='review_accept'){
    assert(before.result_review.can_decide);control=card.getByRole('button',{name:'Принять результат',exact:true});packet={id,expected_revision:before.rev,command,fields:{note:''}};
   }else throw Error('Unsupported command '+command);
   const [response,refreshed]=await Promise.all([wait(page,endpoint,'POST'),wait(page,'calendar/view','GET',{mode:'plan'}),control.click()]);
   assert.deepEqual(response.request().postDataJSON(),packet);saved=await checked(response);assert.equal(saved.id,id);assert.equal(saved.rev,before.rev+1);
   const after=await checked(refreshed);const matches=after.items.filter(x=>x.route?.id===id);assert(matches.length<=1);
   if(command==='review_accept'){assert.equal(matches.length,1);assert.equal(matches[0].pending,false)}
   if(command==='implement'){assert.equal(matches.length,1);assert.equal(matches[0].state,'task_review_wait')}
   await ready(page);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC9_MP2B_NATIVE_PLAN_RESULT_BROWSER_OK',width,command);
  });
  return saved;
 }
 async function openSignerPlan(page,content,view,id,roundId,stage='rework'){
  const items=view.items.filter(x=>x.route?.id===id&&x.route?.round_id===roundId&&x.route?.stage===stage&&x.pending);
  assert.equal(items.length,1);
  const item=items[0],tab=stage==='rework'?'Поручения':stage==='director'||stage==='publish'&&view.can_see_director_approval?'Утверждение СОП':'Согласования';
  const label=stage==='rework'?'Доработать СОП':stage==='publish'?'Открыть ввод в действие':stage==='director'?'Утвердить СОП':'Открыть согласование';
  const summary=await selectPlanItem(content,item,tab);
  const [fresh,response]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'sop-approval/detail','GET',{id,round_id:roundId}),summary.getByRole('button',{name:label,exact:true}).click()]);
  assert((await checked(fresh)).items.some(x=>x.key===item.key&&x.route.id===id&&x.route.round_id===roundId&&x.route.stage===stage&&x.pending));
  const detail=await checked(response);assert.equal(detail.round.id,roundId);
  await content.getByRole('heading',{name:'Что изменилось и зачем',exact:true}).waitFor();return detail;
 }
 async function inspectBlockedSigner({login,password,id,roundId,scheduled}){
  for(const width of [1440,390])await signerBrowser(login,password,width,async(page,content,view)=>{
   const d=await openSignerPlan(page,content,view,id,roundId);assert(d.round.blocked_reason);assert.equal(d.previous_version,1);
   await content.getByRole('heading',{name:'Требуется новый раунд согласования',exact:true}).waitFor();
   await content.getByRole('heading',{name:'История решений раунда',exact:true}).waitFor();
   assert.equal(await content.getByRole('button',{name:'Утвердить СОП',exact:true}).count(),0);
   assert.equal(await content.getByRole('button',{name:'Ввести в действие',exact:true}).count(),0);
   if(scheduled){assert.equal(d.publication.record.state,'blocked');await content.getByText(/Заблокирован · /).first().waitFor()}
   if(width===390){
    await content.getByText('Вернуть / изменить маршрут',{exact:true}).click();
    const form=content.locator('form').filter({has:page.getByRole('button',{name:'Вернуть на доработку организатором',exact:true})});
    await field(form,'note').fill('Учебный возврат после смены подписанта');
    const [response]=await Promise.all([wait(page,'sop-approval/change','POST'),form.getByRole('button',{name:'Вернуть на доработку организатором',exact:true}).click()]);
    assert.equal((await checked(response)).state,'returned');
    await content.getByRole('heading',{name:'Настройка маршрута',exact:true}).waitFor();
   }
   console.log('LC95_CLEAN6J_NATIVE_BLOCKED_SIGNER_BROWSER_OK',width,scheduled);
  });
 }
 async function restartSigner({login,password,id,roundId,mode,actors,day}){
  await signerBrowser(login,password,1440,async(page,content,view)=>{
   const d=await openSignerPlan(page,content,view,id,roundId);assert(d.can_submit);assert.equal(d.round.state,'returned');
   const form=content.locator('form').filter({has:page.locator('select[name=mode]')});
   await field(form,'mode').selectOption(mode);
   for(const [stage,account] of Object.entries(actors)){await field(form,'account_'+stage).selectOption(account);await field(form,'due_'+stage).fill(day)}
   await field(form,'note').fill('Новый учебный раунд после замены подписанта');
   const [response]=await Promise.all([wait(page,'sop-approval/submit','POST'),form.getByRole('button',{name:'Отправить на согласование',exact:true}).click()]);
   const fresh=await checked(response);assert.notEqual(fresh.id,roundId);assert.equal(fresh.revision_id,id);
   await content.getByRole('heading',{name:'Зафиксированный маршрут · раунд '+(d.round.no+1),exact:true}).waitFor();
   assert.equal(await content.getByRole('heading',{name:'История решений раунда',exact:true}).count(),0);
   console.log('LC95_CLEAN6J_NATIVE_EXPLICIT_RESTART_BROWSER_OK');
  });
 }
 async function publishSigner({login,password,id,roundId}){
  for(const width of [1440,390])await signerBrowser(login,password,width,async(page,content,view)=>{
   const d=await openSignerPlan(page,content,view,id,roundId,'publish');
   assert.equal(d.document_state,'approved');assert.equal(d.previous_version,1);
   assert.deepEqual(d.can_decide,['publish']);assert.equal(d.impact.record.decision,'retrain');
   assert.equal(d.impact.record.activated_at,null);assert.equal(d.publication.record,null);
   await content.getByText('После ввода предыдущая действующая редакция будет заменена. Оценка влияет на существующий реестр переобучения.',{exact:true}).waitFor();
   const button=content.getByRole('button',{name:'Ввести в действие',exact:true});
   await button.waitFor();await evidenceScreenshot(page,'signer-ready-'+width);
   if(width===390){
    const form=button.locator('xpath=ancestor::form[1]');
    assert.equal(await form.count(),1);
    await field(form,'note').fill('Фактический ввод новым директором QA');
    const [response,refreshed]=await Promise.all([wait(page,'sop-approval/change','POST'),wait(page,'sop-approval/detail','GET',{id}),button.click()]);
    assert.equal((await checked(response)).state,'effective');
    const effective=await checked(refreshed);assert.equal(effective.round.id,roundId);assert.equal(effective.document_state,'effective');
    await content.locator('.lc83-state').filter({hasText:'Введён в действие'}).waitFor();
    assert.equal(await content.getByRole('button',{name:'Ввести в действие',exact:true}).count(),0);
    await evidenceScreenshot(page,'signer-published-'+width);
   }
   console.log('LC95_CLEAN8A_NATIVE_SIGNER_PUBLISH_BROWSER_OK',width);
  });
 }
 async function sopBrowser(login,password,width,fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=await nativeRoute(page,'sop.evaluation.read');
   await nav.click();await content.getByRole('heading',{name:'Оценки СОП',exact:true}).waitFor();
   const result=await fn(page,content);assert.deepEqual(errors,[]);return result;
  }finally{await ctx.close()}
 }
 async function submitSopEvaluation({login,password,packet}){
  return sopBrowser(login,password,1440,async(page,content)=>{
   const [options]=await Promise.all([wait(page,'sop-evaluation/options','GET'),content.getByRole('button',{name:'Новая оценка СОП',exact:true}).click()]);await checked(options);
   await field(content,'revision_id').selectOption(packet.revision_id);await field(content,'method_id').selectOption(packet.method_id);
   await content.getByRole('button',{name:'Открыть чек-лист',exact:true}).click();
   await field(content,'evaluated_on').fill(packet.evaluated_on);await field(content,'place').fill(packet.place);
   for(const [i,q] of packet.responses.entries()){await field(content,'answer_'+i).selectOption(String(q.value));await field(content,'note_'+i).fill(q.note)}
   const [response]=await Promise.all([wait(page,'sop-evaluation/create','POST'),content.getByRole('button',{name:'Зарегистрировать оценку',exact:true}).click()]);
   assert.deepEqual(response.request().postDataJSON(),packet);
   return checked(response);
  });
 }
 async function inspectSopEvaluation({login,password,detail}){
  for(const width of [1440,390])await sopBrowser(login,password,width,async(page,content)=>{
   await field(content,'sop_eval_from').fill(detail.date);await field(content,'sop_eval_to').fill(detail.date);
   await content.getByRole('button',{name:'Применить фильтр',exact:true}).click();
   const [read]=await Promise.all([wait(page,'sop-evaluation/detail','GET',{kind:'sop_evaluation',id:detail.id}),content.locator('[data-evaluation-id="'+detail.id+'"]').click()]);
   const d=await checked(read);assert.deepEqual(d.questions,detail.questions);assert.equal(d.score,detail.score);
   const checkTable=content.locator('[data-sop-evaluation=corporate]');await checkTable.waitFor();
   assert.deepEqual(await checkTable.locator('thead th').allTextContents(),['№ п/п','Проверяемые требования','Оценка','Комментарий','Действие']);
   assert.equal(await checkTable.locator('tbody tr').count(),20);
   assert((await content.locator('.lc9-sop-checklist-meta').innerText()).includes('Место: '+d.place));
   assert((await content.locator('.lc9-sop-checklist-meta').innerText()).includes('Дата: '+d.date));
   await content.getByRole('button',{name:'Печатная форма оценки СОП XLSX',exact:true}).waitFor();
   await evidenceScreenshot(page,'sop-evaluation-'+width);
   const exportButton=content.getByRole('button',{name:'Печатная форма оценки СОП XLSX',exact:true});
   const expectedFilename='SOP-evaluation-'+d.id.slice(0,8)+'.xlsx';
   const exportRoute='**/api/lc81/forms/export';
   const expectedDisposition='attachment; filename="'+expectedFilename+'"';
   // Check a mismatched but otherwise syntactically valid filename without
   // altering the server, data or credentials. A synthetic response must not
   // cause a browser download, even though its status is 200.
   if(width===1440){
    const intercepted=[];
    const onDownload=x=>intercepted.push(x.suggestedFilename());
    page.on('download',onDownload);
    const wrongName=(d.id.slice(0,8)==='00000000'?'11111111':'00000000');
    await page.route(exportRoute,async route=>{
     assert.equal(route.request().postDataJSON().kind,'sop_evaluation');
     await route.fulfill({status:200,contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',headers:{'Content-Disposition':'attachment; filename="SOP-evaluation-'+wrongName+'.xlsx"'},body:'synthetic invalid export response'});
    });
    try{
     const [rejected]=await Promise.all([wait(page,'forms/export','POST'),exportButton.click()]);
     assert.equal(rejected.status(),200);
     await page.locator('#status.error').filter({hasText:'Сервер не подтвердил имя документа'}).waitFor();
     assert.deepEqual(intercepted,[]);
    }finally{
     await page.unroute(exportRoute);
     page.off('download',onDownload);
    }
   }
   // Arm the real browser event before the click. Check HTTP immediately
   // rather than masking an HTTP or filename error behind a download timeout.
   const pendingDownload=page.waitForEvent('download').then(value=>({value}),error=>({error}));
   const [response]=await Promise.all([wait(page,'forms/export','POST'),exportButton.click()]);
   assert.equal(response.status(),200,'SOP form export HTTP status');
   assert.equal(response.headers()['content-disposition'],expectedDisposition);
   const completed=await pendingDownload;
   if(completed.error)throw Error('SOP export did not trigger a download: '+(await page.locator('#status').textContent())+'; '+completed.error.message);
   const download=completed.value;
   assert.equal(download.suggestedFilename(),expectedFilename);
   await assertNativeSopEvaluationWorkbook(await download.path(),d);
   await evidenceWorkbook(download,'sop-evaluation-'+width);
   console.log('LC95_CLEAN6N_SOP_BROWSER_PRINT_XLSX_OK',width);
  });
 }
 return {origin,inspectUx16Competency,inspectUx16MenuCycle,inspectUx15TwiRoutes,inspectUx7RepeatChain,inspectUx7CombinedAccounts,inspectUx6AnnualMatrix,inspectUx6AnnualAudit,inspectUx6SopFields,inspectUx6RecipientForms,inspectUx6Calendar,inspectUxAnnualDashboards,reviewSopFromPlan,inspectRemarkIntake,resolveNativeRemark,approveNativePlan,changeLeadershipResult,inspectBlockedSigner,restartSigner,publishSigner,submitMoneyFact,submitAuditTask,changeOwnAuditTask,inspectAuditTaskVerification,submitSopEvaluation,inspectSopEvaluation,saveImportedLibraryDraft,saveAuthorPassport,editAuthorSop,finalizeAuthorFrv,createSopFromAuthorFrv,createManualFrv,changeManualFrv,prepareMatrixDraft,selectMatrixDraft,confirmMatrixDraft,saveMatrixTemplate,applyMatrixTemplate,inspectMonthlyMatrix,inspectNavigation,inspectContextSwitch,inspectNativeMenu,inspectReportLink,changeTemporary,inspectRoleMatrix,inspectReleaseNavigation(cases){return inspectReleaseNavigationMatrix({browser,origin,wait,checked,ready,fixtureSecret,evidenceDir,cases})},async submit(options){await run(options,'plan',false);return run(options,'calendar',true)},inspectDashboard,inspectLeadership,manageLeadership,requestArea,inspectEffect,inspectOwnTask,async close(){await browser.close();await close(proxy)}};
}
)})});
    if(kind==='audit')row=row.filter({has:page.locator('td[data-label="Дата"]').filter({has:page.getByText(item[0].date,{exact:true})})});
    await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1,kind+' rendered row in '+mode);
    const refresh=wait(page,'calendar/view','GET',{mode}),detail=wait(page,'calendar/detail','GET',{id}),options=kind==='self'?wait(page,spec.options,'GET',{id}):null;
    await row.getByRole('button',{name:'Открыть событие',exact:true}).click();
    const fresh=await checked(await refresh);assert(fresh.items.some(x=>x.key==='schedule:'+id&&x.route?.id===id));
    const d=await checked(await detail);assert.equal(d.id,id);
    await content.locator('[data-lc9-linked-record]').waitFor();
    if(kind==='self')opened=await checked(await options);
    else{
     const w=wait(page,spec.options,'GET',{id});await content.getByRole('button',{name:spec.trigger,exact:true}).click();opened=await checked(await w);
    }
   }
   console.log('LC95_CLEAN4D2D2_NATIVE_CALENDAR_SOURCE_RECHECK_OK',kind,mode,page.viewportSize().width);
   assert.equal(kind==='self'?opened.id:opened.plan.id,id);
   await content.getByRole('heading',{name:spec.heading,exact:true}).waitFor();
   const count=kind==='practical'?11:kind==='audit'?20:16;
   const selector=kind==='practical'?'select[name^="answer_"]':kind==='audit'?'fieldset[data-lc95-audit-question]':'fieldset[data-lc95-self-question]';
   assert.equal(await content.locator(selector).count(),count);
   if(kind==='practical')assert.equal(await content.locator('[name="level"],[name="decision"],[name="valid_until"]').count(),0);
   if(kind==='audit'){
    assert.equal(opened.lc9,true);
    assert.equal(opened.draft_revision,packet.expected_draft_revision);
    const questions=content.locator(selector);
    for(const block of await questions.all()){
     assert.deepEqual(await block.locator('input[type="radio"]').evaluateAll(ns=>ns.map(n=>n.value)),['1','0']);
     assert.equal(await block.locator('input[type="hidden"][name^="note_"]').count(),1);
     assert.equal(await block.locator('[name^="note_"]:visible').count(),0);
    }
    assert.equal(await content.getByRole('button',{name:'Исключение',exact:true}).count(),0);
    assert.equal(await content.locator('textarea[name="feedback"]:visible').count(),0);
    assert((await content.innerText()).includes('не задавайте вопросов и не подсказывайте'));
    assert(!Object.hasOwn(opened.assignment,'sessions'));assert.equal(opened.lesson.session_id,packet.audit.session_id);
    const lesson=content.locator('[data-audit-lesson="'+opened.lesson.id+'"][data-audit-session]');
    assert.equal(await lesson.count(),1);assert.equal(await lesson.getAttribute('data-audit-session'),packet.audit.session_id);
    assert.equal(await lesson.getAttribute('data-audit-sop-revision'),opened.lesson.sop.revision_id);
    assert((await lesson.innerText()).includes(opened.lesson.instructor));assert((await lesson.innerText()).includes(opened.lesson.sop.code));
    assert.equal(await content.locator('[name="session_id"],[name="lesson_id"]').count(),0);
    assert(!['sticky','fixed'].includes(await content.locator('[data-lc9-audit-actions]').evaluate(x=>getComputedStyle(x).position)));
    console.log('LC95_RELEASE5A_R3_AUDIT_STAGE_LABELS_AND_INLINE_ACTIONS_OK',page.viewportSize().width);
   }
   if(kind==='self')assert.equal(opened.rev,packet.expected_revision);
   console.log('LC95_NATIVE_BROWSER_FORM_OK',kind,mode,page.viewportSize().width,id);
   // Save the actual authorized form BEFORE entering responses. The
   // existing submit and exact persisted packet assertions stay intact.
   if((!mobile&&mode==='plan')||(mobile&&mode==='calendar')){
    await ready(page);
    const formRoot=content.getByRole('heading',{name:spec.heading,exact:true}).locator('xpath=..');
    await captureReleaseCard(page,formRoot,evidenceDir,'form-'+kind+'-'+page.viewportSize().width);
   }
   if(!mobile){assert.deepEqual(errors,[]);return null}
   const primary=kind==='practical'?'Записать оценку и завершить назначение':kind==='audit'?'Проверить наблюдения':'Проверить и отправить';
   const form=content.locator('form').filter({has:page.getByRole('button',{name:primary,exact:true})});
   if(kind==='practical'){
    await field(form,'assessed_on').fill(packet.practical.assessed_on);
    for(const [i,x] of packet.practical.responses.entries()){
     await field(form,'answer_'+i).selectOption(String(x.value));if(x.note)await field(form,'note_'+i).fill(x.note);
    }
    await field(form,'conclusion').selectOption(packet.practical.conclusion);await field(form,'feedback').fill(packet.practical.feedback);
   }else if(kind==='audit'){
    assert.equal(await form.count(),1);
    if(await field(form,'session_id').isVisible())await field(form,'session_id').selectOption(packet.audit.session_id);else assert.equal(await field(form,'session_id').inputValue(),packet.audit.session_id);
    await field(form,'observed_on').fill(packet.audit.observed_on);
    // The existing draft is incomplete. Native review must refuse to
    // register an unobserved criterion rather than invent a binary mark.
    await form.getByRole('button',{name:primary,exact:true}).click();
    await content.getByText('Проверьте занятие и дату. Остались без отметки критерии:',{exact:false}).waitFor();
    const issues=content.locator('[data-lc9-audit-review] .ux-issues');await issues.waitFor();assert(await issues.evaluate(n=>n===document.activeElement));
    const missing=await form.locator('fieldset[data-lc95-audit-question]').evaluateAll(xs=>xs.flatMap((f,i)=>f.querySelector('input[type=radio]:checked')?[]:[i+1]));
    assert.equal(await issues.getAttribute('data-missing-count'),String(missing.length));
    assert.deepEqual(await issues.locator('ul button').allTextContents(),missing.map(i=>'К критерию '+i));
    if(missing.length){const prior=await form.locator('input[type=radio]:checked').evaluateAll(xs=>xs.map(n=>[n.name,n.value]));await issues.getByRole('button',{name:'К критерию '+missing[0],exact:true}).click();assert.equal(await page.evaluate(()=>document.activeElement?.name),'answer_'+(missing[0]-1));assert.deepEqual(await form.locator('input[type=radio]:checked').evaluateAll(xs=>xs.map(n=>[n.name,n.value])),prior)}
    assert.equal(await content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).count(),0);
    assert.equal(await field(form,'feedback').isVisible(),false);
    for(const [i,x] of packet.audit.responses.entries()){
     assert([0,1].includes(x.value));
     const block=content.locator(selector).nth(i);await openSection(block);
     await block.locator('input[type="radio"][name="answer_'+i+'"][value="'+x.value+'"]').check();
     const legacyNote=field(block,'note_'+i);assert.equal(await legacyNote.getAttribute('type'),'hidden');
     assert.equal(await legacyNote.inputValue(),x.note,'Retain old note without exposing its edit control');
    }
    await form.getByRole('button',{name:primary,exact:true}).click();
    const review=content.locator('[data-lc9-audit-review="1"]');
    await review.getByRole('heading',{name:'Рекомендации по развитию инструктора',exact:true}).waitFor();
    const deviations=packet.audit.responses.flatMap((r,i)=>r.value===0?[i]:[]);
    assert.equal(await review.locator('.audit-recommendations li').count(),deviations.length);
    for(const [j,i] of deviations.entries()){
     const item=review.locator('.audit-recommendations li').nth(j),q=opened.method.criteria[i];
     assert((await item.innerText()).includes(q.question));
     assert.equal(await item.locator('p').innerText(),q.recommendation);
    }
    const feedback=field(form,'feedback');await feedback.waitFor({state:'visible'});
    assert.equal(await feedback.evaluate(e=>e.tagName),'TEXTAREA');
    await review.getByRole('button',{name:'Заменить вывод автотекстом',exact:true}).click();
    assert((await feedback.inputValue()).includes('Критерий 1: '+opened.method.criteria[0].recommendation));
    await feedback.fill(packet.audit.feedback);
    console.log('LC9_NATIVE_L1_OBSERVATION_RECOMMENDATIONS_AND_EDITABLE_CONCLUSION_OK',page.viewportSize().width);
    // Reproduce the important edge case: all form fields are already saved.
    const draftResponse=wait(page,'quality/planned-audit/draft','POST');
    await form.getByRole('button',{name:'Сохранить черновик',exact:true}).click();
    const draftReply=await draftResponse;
    assert.deepEqual(draftReply.request().postDataJSON().audit,packet.audit);
    const fullDraft=await checked(draftReply);await ready(page);
    assert.equal(fullDraft.rev,packet.expected_draft_revision+1);
    assert.equal(await form.evaluate(f=>f.lcIsDirty()),false);
   }else{
    for(const [i,x] of packet.responses.entries()){
     const block=content.locator(selector).nth(i);await openSection(block);
     await block.locator('input[type="radio"][name="self_answer_'+i+'"][value="'+x.value+'"]').check();
     if(x.note)await field(block,'self_note_'+i).fill(x.note);
    }
   }
   let accepted=kind==='practical'?wait(page,spec.submit,'POST'):null;
   await form.getByRole('button',{name:primary,exact:true}).click();
   let firstPacket=null,committed=null,attempts=0;
   if(kind==='audit'){
    const pattern='**/api/lc81/quality/planned-audit/submit';
    await page.route(pattern,async route=>{
     attempts++;const body=route.request().postDataJSON();
     if(!firstPacket)firstPacket=body;else assert.deepEqual(body,firstPacket);
     if(attempts===1){await route.abort('failed');return}
     if(attempts===2){const r=await route.fetch({timeout:60000});assert.equal(r.status(),200);committed=await r.json();await route.abort('failed');return}
     await route.continue();
    });
    await content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).click();
    await content.locator('[data-lc9-audit-uncertain="1"]').waitFor();await ready(page);
    const readback=async()=>checked(await qaRead(page.request,origin+'/api/lc81/calendar/detail?id='+encodeURIComponent(id)));
    assert.equal((await readback()).state,'planned');assert.equal(await field(form,'feedback').inputValue(),packet.audit.feedback);
    assert(await field(form,'feedback').isDisabled());
    assert.equal(await form.evaluate(f=>f.lcIsDirty()),true,'Pending receipt must protect an otherwise saved draft');
    assert.equal(await page.locator('#save-indicator').innerText(),'Результат отправки аудита не подтверждён');
    const leave=page.waitForEvent('dialog');
    await content.getByRole('button',{name:'← Назад к плану',exact:true}).click();
    const warning=await leave;assert.match(warning.message(),/точный запрос для безопасного повтора/);
    await content.locator('[data-lc9-audit-uncertain="1"]').waitFor();await ready(page);
    console.log('LC95_RELEASE5A_R2_PENDING_RECEIPT_GUARDS_SAVED_DRAFT_OK');
    await content.getByRole('button',{name:'Повторить отправку',exact:true}).click();
    await content.locator('[data-lc9-audit-uncertain="2"]').waitFor();await ready(page);
    const stored=await readback();assert.equal(stored.state,'done');assert.equal(stored.fact.id,committed.audit_id);
    assert.equal(await field(form,'feedback').inputValue(),packet.audit.feedback);
    assert.equal(await page.locator('#save-indicator').innerText(),'Результат отправки аудита не подтверждён');
    accepted=wait(page,spec.submit,'POST');await content.getByRole('button',{name:'Повторить отправку',exact:true}).click();
   }else if(kind==='self'){
    accepted=wait(page,spec.submit,'POST');await content.getByRole('button',{name:'Подтвердить отправку',exact:true}).click();
   }
   const response=await accepted,result=await checked(response),submitted=response.request().postDataJSON();
   if(kind==='audit'){assert.equal(attempts,3);assert.deepEqual(submitted,firstPacket);assert.equal(result.audit_id,committed.audit_id);assert.equal(result.duplicate,true);console.log('LC95_RELEASE5A_R2_AUDIT_LOST_REQUEST_AND_RESPONSE_RETRY_OK')}
   assert.equal(result.id,id);assert.equal(result.state,kind==='self'?'submitted':'done');
   assert.deepEqual(kind==='audit'?submitted.audit:kind==='self'?submitted.responses:submitted.practical,kind==='audit'?packet.audit:kind==='self'?packet.responses:packet.practical);
   assert.deepEqual(errors,[]);
   console.log('LC95_NATIVE_BROWSER_MOBILE_SUBMIT_OK',kind,id);
   return {packet:submitted,result};
  }finally{await ctx.close()}
 }
 // RELEASE-1B: the completed facts must remain reachable through their
 // exact live source rows, not just exist in the database or menu.
 async function inspectRegisteredDashboardCards(page,{grantId,day,trainingId,practicalId,auditId,practicalPacket}){
  const content=page.locator('#content'),width=page.viewportSize().width;
  const cases=[
   {section:'training',type:'training',id:trainingId,endpoint:'training/detail',query:{id:trainingId},label:'Открыть обучение'},
   {section:'practical',type:'assessment',id:practicalId,endpoint:'assessment/detail',query:{id:practicalId},label:'Открыть оценку'},
   {section:'audit',type:'audit',id:auditId,endpoint:'quality/detail',query:{kind:'audit',id:auditId},label:'Открыть аудит'}
  ];
  for(const x of cases){
   const scope={grant_id:grantId,section:x.section,status:'fact',person_id:'',offset:'0',unit_id:'',from:day.slice(0,7)+'-01',to:day};
   const [source]=await Promise.all([wait(page,'center/role-evidence','GET',scope),content.locator('[data-lc9-role-section="'+x.section+'"] [data-lc9-role-status="fact"]').click()]);
   const e=await checked(source);await ready(page);
   const item=e.items.find(v=>v.route?.type===x.type&&v.route.id===x.id);assert(item,'Missing exact registered '+x.section+' fact');
   const row=content.locator('[data-lc9-role-evidence="'+x.section+'"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+item.key+'"]')});
   await row.first().waitFor({state:'visible'});
   assert.equal(await row.count(),1);
   const [refresh,response]=await Promise.all([wait(page,'center/role-evidence','GET',scope),wait(page,x.endpoint,'GET',x.query),row.getByRole('button',{name:x.label,exact:true}).click()]);
   assert((await checked(refresh)).items.some(v=>v.key===item.key&&v.route?.type===x.type&&v.route.id===x.id));
   const d=await checked(response);assert.equal(d.id,x.id);
   const card=content.locator('[data-lc9-linked-record] > section.panel');await card.waitFor();await ready(page);
   const tables=card.locator(':scope > .lc81-rows');
   if(x.type==='training'){
    assert.equal(d.state,'completed');assert.equal(d.complete,true);assert.equal(d.participation.pending.length,0);
    assert.equal(await card.getByRole('heading',{name:'Карточка обучения · '+d.trainee,exact:true}).count(),1);
    assert.equal(await tables.nth(0).locator('tbody tr').count(),d.stages.length);
    assert.equal(await tables.nth(1).locator('tbody tr').count(),d.facts.length);
    assert.equal(await tables.nth(2).locator('tbody tr').count(),d.verification.length);
    assert((await card.innerText()).includes('Квалификация: '+d.qualification.level));
    assert((await card.innerText()).includes(d.admission));
   }else if(x.type==='assessment'){
    assert.equal(d.kind,'practical');assert.equal(d.items.length,0,'Practical fact must not be a qualification item');
    assert.equal(d.assignment_id,trainingId);assert.equal(d.conclusion,practicalPacket.conclusion);assert.equal(d.feedback,practicalPacket.feedback);
    const p=d.practical;assert(p);assert.equal(p.method_id,practicalPacket.method_id);assert(Number.isInteger(p.version_no)&&p.version_no>0);
    assert.equal(p.questions.length,11);
    assert.deepEqual(p.questions.map(({criterion_id,value,note})=>({criterion_id,value,note})),practicalPacket.responses);
    assert.equal(p.stats.total,11);assert.equal(p.stats.rated,11);assert.equal(p.stats.yes,practicalPacket.responses.filter(q=>q.value===1).length);
    assert.equal(p.stats.fraction,p.stats.yes/11);
    const checklist=card.locator('[data-lc9-practical-checklist="registered"]');await checklist.waitFor();
    assert.deepEqual(await checklist.locator('thead th').allTextContents(),['№','Раздел','Критерий','Ответ','Комментарий']);
    const rows=checklist.locator('tbody tr');assert.equal(await rows.count(),11);
    for(const [i,q] of p.questions.entries()){
     const cells=await rows.nth(i).locator('td').allTextContents();
     assert.deepEqual(cells,[String(q.position),q.section,q.question,q.value===1?'Да':q.value===0?'Нет':'—',q.note]);
    }
    const shown=await card.innerText();assert(shown.includes(d.assessed_on));assert(shown.includes('Методика: v'+p.version_no));assert(shown.includes('Заключение: '+p.conclusion_label));assert(shown.includes(d.feedback));
    assert(shown.includes('Результат '+(p.stats.fraction*100).toFixed(1)+'%'));
    await captureReleaseCard(page,card,evidenceDir,'registered-practical-'+width);
    const [linked]=await Promise.all([wait(page,'training/detail','GET',{id:trainingId}),card.getByRole('button',{name:'Открыть связанное обучение',exact:true}).click()]);
    assert.equal((await checked(linked)).id,trainingId);
    await card.getByRole('heading',{name:/Карточка обучения ·/}).waitFor();await ready(page);
   }else{
    // LC9 L1 uses observation terminology, not the legacy audit answer
    // dictionary. Keep exact verification of all twenty persisted rows.
    assert.equal(d.method,'TWI_L1_RC1');assert.equal(d.method_label,'Аудит первого уровня');
    assert.equal(d.questions.length,20);
    const checklist=tables.first();
    assert.deepEqual(await checklist.locator('thead th').allTextContents(),['№','Раздел','Критерий','Отметка наблюдения','Комментарий','Рекомендация тренеру','Действие']);
    const rows=checklist.locator('tbody tr');assert.equal(await rows.count(),20);
    const labels={yes:'Выполнено',no:'Не выполнено'};
    for(const [i,q] of d.questions.entries()){
     assert(Object.hasOwn(labels,q.response),'Unexpected registered native L1 answer '+q.response);
     const cells=await rows.nth(i).locator('td').allTextContents();
     assert.equal(cells[0],String(q.position));assert.equal(cells[2],q.question);
     assert.equal(cells[3],labels[q.response]);
     assert.equal(cells[4],q.note??'—');assert.equal(cells[5],q.recommendation);
     assert.equal(await rows.nth(i).getByRole('button',{name:'Назначить действие по развитию',exact:true}).count(),Number(d.can_task&&q.response==='no'));
     assert.equal(await rows.nth(i).getByRole('button',{name:'Создать мероприятие',exact:true}).count(),0);
    }
    const conclusion=card.getByRole('heading',{name:'Общий вывод тренера',exact:true}).locator('xpath=..');
    await conclusion.waitFor();assert.equal(await conclusion.locator('p').textContent(),d.summary);
    assert((await card.innerText()).includes('Результат '+d.stats.pct.toFixed(1)+'%'));
    console.log('LC9_NATIVE_REGISTERED_L1_EXACT_OBSERVATION_AND_CONCLUSION_OK',width);
   }
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),x.section+' card overflow');
   assert.equal(await page.locator('#status.error:visible').count(),0);
   if(x.type!=='assessment')await captureReleaseCard(page,card,evidenceDir,'registered-'+x.section+'-'+width);
   const [back]=await Promise.all([wait(page,'center/role-evidence','GET',scope),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
   assert((await checked(back)).items.some(v=>v.key===item.key));await ready(page);
   assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);await row.waitFor();
   const after=await checked(await qaRead(page.request,origin+'/api/lc81/'+x.endpoint+'?'+new URLSearchParams(x.query)));
   assert.equal(after.id,d.id);
   // No revision or registered facts can be changed by opening and returning.
   for(const key of ['rev','state','stages','facts','verification','qualification','admission','items','questions','stats','practical'])if(Object.hasOwn(d,key))assert.deepEqual(after[key],d[key],x.section+' changed '+key);
   console.log('LC95_RELEASE1B_REGISTERED_CARD_RETURN_OK',width,x.section);
  }
 }

 // RELEASE-1B: perform the existing corrective-task transaction through
 // the actual registered L1 criterion on mobile. No extra business fact.
 // Use the browser's real receipt for the subsequent HTTP replay contract.
 async function submitAuditTask({login,password,grantId,day,packet}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content');
   const go=async(action,endpoint,query)=>{
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    const nav=page.locator('#nav [data-action="'+action+'"]');await openSection(nav);
    const [response]=await Promise.all([wait(page,endpoint,'GET',query),nav.click()]);
    const d=await checked(response);await ready(page);return d;
   };
   const view=await go('mentoring.view','center/role-view',{});
   assert.equal(view.day,day);
   assert.equal(view.choice.grant_id,grantId);assert.equal(await content.locator('[name=role_grant_id]').count(),0);
   const unit=field(content,'role_unit_id');await unit.selectOption('');
   const period=content.locator('[data-dash-period]');
   if(!await field(content,'role_from').isVisible()){await period.click();assert.equal(await period.getAttribute('aria-expanded'),'true')}
   await field(content,'role_from').fill(day.slice(0,7)+'-01');await field(content,'role_to').fill(day);
   const scope={grant_id:grantId,unit_id:'',from:day.slice(0,7)+'-01',to:day};
   const [refreshed]=await Promise.all([wait(page,'center/role-view','GET',scope),content.getByRole('button',{name:'Обновить ролевой дашборд',exact:true}).click()]);
   assert.equal((await checked(refreshed)).choice.grant_id,grantId);
   const filter={...scope,section:'audit',status:'fact',person_id:'',offset:'0'};
   const [evidence]=await Promise.all([wait(page,'center/role-evidence','GET',filter),content.locator('[data-lc9-role-section="audit"] [data-lc9-role-status="fact"]').click()]);
   const e=await checked(evidence),item=e.items.find(x=>x.route?.type==='audit'&&x.route.id===packet.source.id);
   assert(item,'Exact registered audit must appear in this role and period');
   const row=content.locator('[data-lc9-role-evidence="audit"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+item.key+'"]')});
   await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);
   const [projection,response]=await Promise.all([wait(page,'center/role-evidence','GET',filter),wait(page,'quality/detail','GET',{kind:'audit',id:packet.source.id}),row.getByRole('button',{name:'Открыть аудит',exact:true}).click()]);
   assert((await checked(projection)).items.some(x=>x.key===item.key&&x.route?.id===packet.source.id));
   const audit=await checked(response);assert.equal(audit.id,packet.source.id);assert(audit.can_task);
   const criterion=audit.questions.find(q=>q.id===packet.source.criterion_id);assert(criterion?.response==='no');
   const card=content.locator('[data-lc9-linked-record] > section.panel');await card.waitFor();
   const criterionRow=card.locator(':scope > .lc81-rows tbody tr').filter({has:page.locator('td[data-label="№"]').filter({has:page.getByText(String(criterion.position),{exact:true})})});
   assert.equal(await criterionRow.count(),1);
   assert.equal((await criterionRow.locator('td[data-label="Критерий"]').textContent()),criterion.question);
   assert.equal(audit.method_label,'Аудит первого уровня');
   assert.equal(await criterionRow.locator('td[data-label="Отметка наблюдения"]').textContent(),'Не выполнено');
   assert.equal(await criterionRow.locator('td[data-label="Рекомендация тренеру"]').textContent(),criterion.recommendation);
   const [options]=await Promise.all([wait(page,'tasks/options','POST'),criterionRow.getByRole('button',{name:'Назначить действие по развитию',exact:true}).click()]);
   assert.deepEqual(options.request().postDataJSON(),packet.source);
   const choices=await checked(options);assert(choices.owners.some(x=>x.id===packet.owner_id));assert(choices.kinds.some(x=>x[0]===packet.kind));
   const editor=card.getByRole('heading',{name:'Новое мероприятие',exact:true}).locator('xpath=..');await editor.waitFor();
   assert.equal(await field(editor,'title').inputValue(),('Улучшить проведение обучения по критерию: '+criterion.question).slice(0,500));
   assert.equal(await field(editor,'kind').inputValue(),'development');
   for(const name of ['title','due_on'])await field(editor,name).fill(packet[name]);
   for(const name of ['owner_id','kind','priority'])await field(editor,name).selectOption(packet[name]);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   await captureReleaseCard(page,editor,evidenceDir,'audit-corrective-task-filled-390');
   const [saved]=await Promise.all([wait(page,'tasks/create','POST'),editor.getByRole('button',{name:'Создать мероприятие',exact:true}).click()]);
   const sent=saved.request().postDataJSON(),{request_id:browserId,...actual}=sent,{request_id:fixtureId,...expected}=packet;
   assert(typeof browserId==='string'&&browserId.length>0);assert.deepEqual(actual,expected);
   const result=await checked(saved);assert(result.id);assert(!result.duplicate);
   // The successful save rerenders the current section. Reopen through a
   // fresh navigation and verify the actual linked record, not a local draft.
   await editor.waitFor({state:'detached'});await ready(page);
   const list=await go('task.read','resources',{action:'task.read'});
   assert.equal(list.items.filter(t=>t.id===result.id&&t.title===packet.title).length,1);
   const taskRow=content.locator('tbody tr').filter({has:page.locator('td[data-label="Мероприятие"]').filter({has:page.getByText(packet.title,{exact:true})})});
   await taskRow.first().waitFor({state:'visible'});assert.equal(await taskRow.count(),1);
   const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id:result.id}),taskRow.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
   const d=await checked(opened);
   assert.equal(d.id,result.id);
   for(const k of ['title','due_on','kind','priority'])assert.equal(d[k],packet[k]);
   assert.deepEqual(d.source_link,{type:'audit',id:packet.source.id});
   const task=content.getByRole('heading',{name:packet.title,exact:true}).locator('xpath=..');await task.waitFor();
   await captureReleaseCard(page,task,evidenceDir,'audit-corrective-task-registered-390');
   const [back]=await Promise.all([wait(page,'quality/detail','GET',{kind:'audit',id:packet.source.id}),task.getByRole('button',{name:'Открыть исходный аудит',exact:true}).click()]);
   const related=await checked(back);assert.equal(related.id,audit.id);assert.deepEqual(related.questions,audit.questions);
   assert.equal(related.related_tasks.filter(t=>t.id===result.id&&t.relation==='source').length,1);
   const linked=task.getByRole('heading',{name:'Связанные мероприятия',exact:true}).locator('xpath=..');await linked.waitFor();
   assert.equal(await linked.getByText(packet.title,{exact:true}).count(),1);
   await captureReleaseCard(page,linked,evidenceDir,'audit-corrective-task-reciprocal-link-390');
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   assert.deepEqual(errors,[]);
   console.log('LC95_RELEASE1B_AUDIT_CRITERION_TASK_BROWSER_CREATE_REOPEN_LINK_OK',390);
   return {packet:sent,result};
  }finally{await ctx.close()}
 }

 // RELEASE-1B: independent real sessions for the executor and the reviewer.
 // Reuse the same registered L1 correction, not another fixture or a mock.
 async function withAuditTaskCard({login,password,id,title,width},fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=await nativeRoute(page,'task.read');
   const [listed]=await Promise.all([wait(page,'resources','GET',{action:'task.read'}),nav.click()]);
   const registry=await checked(listed);
   const checkRegistry=(d,state)=>{
    const found=d.items.filter(x=>x.id===id);
    assert.equal(found.length,1);assert.equal(found[0].title,title);assert(found[0].can_detail);
    if(state)assert.equal(found[0].state,state);
   };
   checkRegistry(registry);await ready(page);
   const idleTask=content.locator('[data-lc9-task-workspace] .lcux-detail');
   assert.equal(await idleTask.getByText('Выберите задачу',{exact:true}).count(),1);
   assert.equal(await idleTask.getByText('Нет доступных записей',{exact:true}).count(),0);
   const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Мероприятие"]').filter({has:page.getByText(title,{exact:true})})});
   const card=content.getByRole('heading',{name:title,exact:true}).locator('xpath=..');
   const open=async()=>{
    await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);
    const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id}),row.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
    const d=await checked(opened);assert.equal(d.id,id);assert.equal(d.title,title);
    await card.waitFor();await ready(page);
    const shown=await card.innerText();assert(shown.includes(d.state_label));await assertTaskDeadline(card,d);
    if(d.result)assert(shown.includes('Результат: '+d.result));
    assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    return d;
   };
   const before=await open();
   if(width===390){
    const back=content.getByRole('button',{name:'← Назад к списку задач',exact:true});await back.click();await ready(page);
    assert(await row.isVisible());assert.equal(await row.getByRole('button',{name:'Открыть мероприятие',exact:true}).getAttribute('data-task-record'),id);
    assert.equal(await idleTask.getByText('Выберите задачу',{exact:true}).count(),1);
    const same=await open();assert.equal(same.rev,before.rev);assert.equal(same.id,before.id);
   }
   const result=await fn({page,card,before,open,checkRegistry});
   assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   return result;
  }finally{await ctx.close()}
 }
 async function changeOwnAuditTask({login,password,id,title,expectedRevision,command,result}){
  assert(['start','implement'].includes(command));
  const width=command==='start'?1440:390;
  return withAuditTaskCard({login,password,id,title,width},async({page,card,before,open,checkRegistry})=>{
   assert.equal(before.rev,expectedRevision);assert.equal(before.state,command==='start'?'open':'in_progress');
   assert.equal(before.source_link,null,'Assigned correction cannot disclose the original audit');
   assert(!before.cap.verify&&!before.cap.handoff);assert(before.cap.implement);
   assert.equal(await card.getByRole('button',{name:'Открыть исходный аудит',exact:true}).count(),0);
   assert.equal(await card.getByRole('button',{name:'Зарегистрировать проверку',exact:true}).count(),0);
   const endpoint=command==='start'?'tasks/change':'tasks/implement';
   const expected=command==='start'?{id,expected_revision:before.rev,command:'start',fields:{}}:{id,expected_revision:before.rev,result};
   let submit;
   if(command==='start'){
    assert(before.cap.start);submit=card.getByRole('button',{name:'Взять в работу',exact:true});
   }else{
    assert(!before.cap.start);assert.equal(await card.getByRole('button',{name:'Взять в работу',exact:true}).count(),0);
    const section=card.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Выполнить своё мероприятие$/})});
    assert.equal(await section.count(),1);await section.locator('summary').click();
    await field(section,'result').fill(result);submit=section.getByRole('button',{name:'Подтвердить выполнение',exact:true});
   }
   await captureReleaseCard(page,card,evidenceDir,'audit-task-'+command+'-before-'+width);
   const [response,listed]=await Promise.all([wait(page,endpoint,'POST'),wait(page,'resources','GET',{action:'task.read'}),submit.click()]);
   assert.deepEqual(response.request().postDataJSON(),expected);
   const saved=await checked(response);assert.equal(saved.id,id);assert.equal(saved.rev,before.rev+1);
   const state=command==='start'?'in_progress':'implemented';
   checkRegistry(await checked(listed),state);
   await card.waitFor({state:'detached'});await ready(page);
   const after=await open();assert.equal(after.rev,saved.rev);assert.equal(after.state,state);
   for(const k of ['id','title','owner','subject','kind','priority','due_on','source','source_link'])assert.deepEqual(after[k],before[k],k+' unexpectedly changed');
   assert.equal(after.cap.start,false);assert.equal(after.cap.implement,command==='start');assert.equal(after.cap.verify,false);
   assert.equal(after.result,command==='start'?before.result:result);assert.deepEqual(after.verification,before.verification);
   await captureReleaseCard(page,card,evidenceDir,'audit-task-'+command+'-persisted-'+width);
   console.log('LC95_RELEASE1B_AUDIT_TASK_OWNER_BROWSER_CHANGE_REOPEN_OK',width,command);
   return saved;
  });
 }
 async function inspectAuditTaskVerification({login,password,id,title,expectedRevision,auditId,result}){
  for(const width of [1440,390])await withAuditTaskCard({login,password,id,title,width},async({page,card,before})=>{
   assert.equal(before.rev,expectedRevision);assert.equal(before.state,'implemented');assert.equal(before.result,result);
   assert(before.cap.verify);assert(!before.cap.implement&&!before.cap.start);
   assert.equal(await card.getByRole('button',{name:'Взять в работу',exact:true}).count(),0);
   assert.equal(await card.getByRole('button',{name:'Подтвердить выполнение',exact:true}).count(),0);
   assert.deepEqual(before.source_link,{type:'audit',id:auditId});
   assert(!before.evidence.audits.some(x=>x.id===auditId),'Original audit must not be its own follow-up');
   const verify=card.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Независимая проверка эффекта$/})});
   assert.equal(await verify.count(),1);await verify.locator('summary').click();
   const values=await field(verify,'audit_id').locator('option').evaluateAll(ns=>ns.map(n=>n.value).filter(Boolean));
   assert.deepEqual(values,before.evidence.audits.map(x=>x.id));assert(!values.includes(auditId));
   await verify.getByRole('button',{name:'Зарегистрировать проверку',exact:true}).waitFor();
   await captureReleaseCard(page,card,evidenceDir,'audit-task-independent-verification-'+width);
   const [linked]=await Promise.all([wait(page,'quality/detail','GET',{kind:'audit',id:auditId}),card.getByRole('button',{name:'Открыть исходный аудит',exact:true}).click()]);
   const audit=await checked(linked);assert.equal(audit.id,auditId);
   assert.equal(audit.related_tasks.filter(x=>x.id===id&&x.relation==='source'&&x.state==='implemented').length,1);
   const relation=card.getByRole('heading',{name:'Связанные мероприятия',exact:true}).locator('xpath=..');
   await relation.waitFor();assert.equal(await relation.getByText(title,{exact:true}).count(),1);
   const after=await checked(await qaRead(page.request,origin+'/api/lc81/tasks/detail?id='+encodeURIComponent(id)));
   assert.deepEqual(after,before,'Opening the verification form must not close the correction');
   console.log('LC95_RELEASE1B_AUDIT_TASK_INDEPENDENT_VERIFICATION_FORM_OK',width);
  });
 }
 async function inspectStaffCard(page,personId){
  const content=page.locator('#content'),nav=page.locator('#nav [data-action="person.read_directory"]');
  if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
  await openSection(nav);
  const loaded=wait(page,'resources','GET',{action:'person.read_directory'});await nav.click();
  const data=await checked(await loaded);await ready(page);
  const p=data.items.find(x=>x.id===personId);assert(p?.can_card,'Fixture employee card must be available to trainer');
  // Match the exact personnel number, not the responsive accessible name.
  // Names may coincide; mobile ::before includes the column caption.
  assert(typeof p.employee_code==='string'&&p.employee_code.length>0,'Missing authorized personnel number');
  const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Табельный номер"]').filter({has:page.getByText(p.employee_code,{exact:true})})});
  await row.first().waitFor({state:'visible'});
  assert.equal(await row.count(),1,'One exact personnel number');
  const opened=wait(page,'person/card','GET',{id:personId});
  await row.getByRole('button',{name:'Карточка',exact:true}).click();
  const d=await checked(await opened);assert.equal(d.person.id,personId);assert.equal(d.own_competences,null);
  const card=content.getByRole('heading',{name:'Карточка сотрудника · '+d.person.display_name,exact:true}).locator('xpath=..');
  await card.waitFor();await ready(page);
  await inspectCardTabs({page,root:card,expected:personTabs(d),bodyOffset:2,ready,evidenceDir,tag:'person-trainer-'+page.viewportSize().width});
  // Search must not silently return another record; a unique absent
  // query on the training tab gives the actual empty state, then restores.
  const tabs=card.locator(':scope > .lc81-card-tabs'),training=tabs.locator('button[data-tab="training"]');
  const selfSection=d.sections.find(s=>s.action==='self.read');
  assert(selfSection&&selfSection.title==='Самооценки инструктора');
  await tabs.locator('button[data-tab="mentoring"]').click();await ready(page);
  await card.getByRole('heading',{name:'Самооценки инструктора',exact:true}).waitFor();
  assert.equal(await card.getByRole('heading',{name:'Самооценки наставника',exact:true}).count(),0);
  assert.equal(await training.count(),1,'Trainer must see the fixture training tab');
  await training.click();await ready(page);
  const search=card.locator('[name=person_records_search]');
  const body=tabs.locator('xpath=following-sibling::*[2]'),rows=body.locator('tbody tr');
  const before=await rows.count();
  assert(before>0,'Fixture training records must not be empty before search');
  // Mobile card-style tables intentionally hide the desktop thead.
  assert(await body.locator('thead th').filter({hasText:/^Инструктор$/}).count()>0);
  assert.equal(await body.locator('thead th').filter({hasText:/^Инструктор \/ наставник$/}).count(),0);
  const instructorCells=body.locator('td[data-label="Инструктор"]');
  await instructorCells.first().waitFor({state:'visible'});
  assert.equal(await body.locator('td[data-label="Инструктор / наставник"]').count(),0);
  await search.fill('LC9-QA-NO-SUCH-RECORD-999999');
  await body.getByText('Нет доступных записей',{exact:true}).first().waitFor();
  assert.equal(await rows.count(),0,'Absent query must not display unrelated records');
  await captureReleaseCard(page,card,evidenceDir,'person-trainer-empty-'+page.viewportSize().width);
  await search.fill('');await ready(page);
  assert.equal(await rows.count(),before,'Clearing search must restore the original rows');
  const same=await checked(await qaRead(page.request,origin+'/api/lc81/person/card?id='+encodeURIComponent(personId)));
  assert.equal(same.person.id,personId);assert.equal(same.person.employee_code,p.employee_code);
  console.log('LC95_RELEASE1B_SCOPED_EMPLOYEE_CARD_OK',page.viewportSize().width);
 }
 async function inspectDashboard({login,password,grantId,instructorId,trainingId,revisionId,day,practicalId,auditId,personId,practicalPacket}){
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();
    await checked(await logged);
    await page.locator('#workspace').waitFor();await ready(page);
    const session=await checked(await qaRead(ctx.request,origin+'/api/lc81/session'));assert(session.user.role_dashboards.some(x=>x.grant_id===grantId));
    const action=mobile?'mentoring.view':'center.read',nav=page.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
    if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
    if(mobile)assert.equal(await nav.textContent(),'Мои инструкторы');
    const opened=wait(page,'center/role-view','GET',{grant_id:grantId});
    await nav.click();const view=await checked(await opened);
    assert.equal(view.choice.grant_id,grantId);assert.equal(view.day,day);
    const content=page.locator('#content');
    await content.getByRole('heading',{name:mobile?'Мои инструкторы':'Сводка внутреннего тренера',exact:true}).waitFor();
    await ready(page);
    const instructorSection=content.locator('[data-lc9-role-section="instructors"]');
    if(mobile){assert.equal(await content.getByRole('heading',{name:'Мои инструкторы',exact:true}).count(),1);await instructorSection.getByRole('heading',{name:'Состояние работы инструкторов',exact:true}).waitFor();}
    assert.equal(await instructorSection.locator('[data-lc9-role-status="no_assignment"]').textContent(),'Нет назначения · 0');
    assert.equal(await instructorSection.locator('[data-lc9-role-status="no_fact"]').textContent(),'Нет факта · 0');
    assert.equal(await instructorSection.locator('[data-lc9-role-status="overdue"]').textContent(),'Просрочено · 0');
    assert.equal(await instructorSection.locator('[data-lc9-role-status="fact"]').textContent(),'Факт зарегистрирован · 1');
    if(!mobile){
     const sopSection=view.sections.find(x=>x.id==='sop'),unit=sopSection.unit_breakdown.find(x=>x.statuses.some(t=>t.key==='effective'&&t.count));
     assert(unit,'Expected a real SOP chart cohort');const expected=unit.statuses.find(t=>t.key==='effective').count;
     const segment=content.locator('[data-lc9-role-section="sop"] [data-lc9-ux-unit="'+unit.id+'"][data-lc9-ux-state="effective"]');
     assert.equal(await segment.count(),1);assert.equal(await segment.getAttribute('data-count'),String(expected));assert.equal(await segment.getAttribute('aria-label'),unit.name+' · Действует: '+expected);
     const [unitEvidence]=await Promise.all([wait(page,'center/role-evidence','GET',{section:'sop',status:'effective',unit_filter:unit.id}),segment.click()]);
     const unitRows=await checked(unitEvidence);assert.equal(unitRows.total,expected);assert.equal(unitRows.unit_filter,unit.id);assert(unitRows.items.every(x=>x.unit_id===unit.id&&x.status==='effective'));
     await ready(page);console.log('LC9_UX1_REAL_UNIT_CHART_EXACT_EVIDENCE_OK');
     const w=wait(page,'center/role-evidence','GET',{section:'sop',status:'effective'});
     await content.locator('[data-lc9-role-section="sop"] [data-lc9-role-status="effective"]').click();
     const e=await checked(await w);assert(e.items.some(x=>x.route?.id===revisionId));
     const row=content.locator('[data-lc9-role-evidence="sop"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+revisionId+'"]')});
     const checkedScope={grant_id:grantId,section:'sop',status:'effective',person_id:'',offset:'0',unit_id:'',from:day.slice(0,7)+'-01',to:day};
     const refresh=wait(page,'center/role-evidence','GET',checkedScope),card=wait(page,'library/card','GET',{id:revisionId});
     await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
     assert((await checked(await refresh)).items.some(x=>x.route?.id===revisionId));
     assert.equal((await checked(await card)).revision.revision_id,revisionId);
     await content.locator('[data-lc9-linked-record]').getByRole('heading',{name:/Карточка СОП ·/}).waitFor();await ready(page);
     const back=wait(page,'center/role-evidence','GET',checkedScope);
     await content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click();await checked(await back);await ready(page);
     assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);await row.waitFor();
     // Controlled stale browser projection: the real HTTP evidence endpoint
     // is queried, then the selected record is removed from the response.
     // Its card remains independently readable. The browser must not request it.
     let cardRequests=0,intercepted=0;
     const countCard=req=>{if(new URL(req.url()).pathname==='/api/lc81/library/card')cardRequests++};
     page.on('request',countCard);
     const pattern='**/api/lc81/center/role-evidence?*';
     await page.route(pattern,async route=>{
      const response=await route.fetch(),body=await response.json();
      assert.equal(response.status(),200);
      assert(body.items.some(x=>x.route?.id===revisionId));
      body.items=body.items.filter(x=>x.route?.id!==revisionId);body.total=body.items.length;
      intercepted++;await route.fulfill({response,json:body});
     });
     try{
      await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
      await content.getByText('Запись или основание изменились. Обновите ролевой дашборд.',{exact:true}).waitFor();await ready(page);
      assert.equal(intercepted,1);assert.equal(cardRequests,0);assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);
      assert.equal((await qaRead(ctx.request,origin+'/api/lc81/library/card?id='+revisionId)).status(),200);
     }finally{await page.unroute(pattern);page.off('request',countCard)}
     console.log('LC95_CLEAN4D2D1_NATIVE_EXACT_SOURCE_RECHECK_STALE_BROWSER_OK',1440);
    }else{
     const row=content.locator('[data-lc9-role-evidence="instructors"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+instructorId+'"]')});
     await row.waitFor();const evidence=wait(page,'center/role-evidence','GET',{section:'training',person_id:instructorId});
     await row.getByRole('button',{name:'Назначения (1)',exact:true}).click();const e=await checked(await evidence);
     assert.deepEqual(e.items.map(x=>x.route),[{type:'training',id:trainingId}]);
     const tr=content.locator('[data-lc9-role-evidence="training"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+trainingId+'"]')});
     const checkedScope={grant_id:grantId,section:'training',status:'',person_id:instructorId,offset:'0',unit_id:'',from:day.slice(0,7)+'-01',to:day};
     const refresh=wait(page,'center/role-evidence','GET',checkedScope),detail=wait(page,'training/detail','GET',{id:trainingId});
     await tr.getByRole('button',{name:'Открыть обучение',exact:true}).click();
     assert((await checked(await refresh)).items.some(x=>x.route?.id===trainingId));assert.equal((await checked(await detail)).id,trainingId);await ready(page);
     await content.locator('[data-lc9-linked-record]').waitFor();
     const back=wait(page,'center/role-evidence','GET',checkedScope);await content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click();await checked(await back);await ready(page);
     assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);await tr.waitFor();
     console.log('LC95_CLEAN4D2D1_NATIVE_EXACT_SOURCE_RETURN_BROWSER_OK',390);
    }
    await ready(page);assert.deepEqual(errors,[]);
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
    assert(!overflow,'Role dashboard overflows viewport '+page.viewportSize().width);
    console.log('LC95_CLEAN4C1_NATIVE_BROWSER_ROLE_DASHBOARD_OK',page.viewportSize().width,mobile?'instructor-training':'sop-revision');
    await inspectRegisteredDashboardCards(page,{grantId,day,trainingId,practicalId,auditId,practicalPacket});
    await inspectStaffCard(page,personId);
    await inspectCatalogCard(page,revisionId,'trainer');
    assert.deepEqual(errors,[]);
   }finally{await ctx.close()}
  }
 }
 async function inspectLeadership(cases){
  for(const [i,x] of cases.entries()){
   const mobile=x.mobile??(i===1),ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(x.login);await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
    const logged=wait(page,'login','POST'),opened=wait(page,'center/role-view','GET',{grant_id:x.grantId});
    await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);
    const view=await checked(await opened);assert.equal(view.choice.grant_id,x.grantId);assert(view.choice.leadership);
    await ready(page);const content=page.locator('#content');
    await content.getByRole('heading',{name:({'Дашборд начальника цеха':'Сводка цеха','Дашборд директора производства':'Сводка директора производства','Дашборд коммерческого директора':'Сводка коммерческой службы'}[x.title]||x.title),exact:true}).waitFor();
    assert.equal(await page.locator('#nav [data-action="center.read"]').count(),0);
    assert.equal(await page.locator('#nav [data-action="lc9.leadership.read"]').count(),1);
    const evidence=wait(page,'center/role-evidence','GET',{section:'managed_shifts',status:'fact'});
    await content.locator('[data-lc9-role-section="managed_shifts"] [data-lc9-role-status="fact"]').click();
    const e=await checked(await evidence);assert.deepEqual(e.items.map(r=>r.source.id).sort(),(x.bindingIds||[x.bindingId]).slice().sort());assert(e.items.every(r=>r.source.type==='shift'));
    const row=content.locator('[data-lc9-role-evidence="managed_shifts"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+x.bindingId+'"]')});
    await row.getByRole('button',{name:'Исходная запись',exact:true}).click();
    await content.getByRole('heading',{name:'Основание показателя',exact:true}).waitFor();
    assert((await content.innerText()).includes(x.bindingId));
    const q=wait(page,'center/role-evidence','GET',{section:'shift_training',status:'no_fact'});
    await content.locator('[data-lc9-role-section="shift_training"] [data-lc9-role-status="no_fact"]').click();
    const training=await checked(await q);assert.deepEqual(training.items.map(r=>r.source),x.trainingId?[{type:'training',id:x.trainingId}]:[]);
    await content.getByRole('heading',{name:'Обучение по СОП в закреплённых сменах · исходные записи',exact:true}).waitFor();
    if(x.areaUnitIds){
     assert.deepEqual(view.choice.units.map(u=>u.id).sort(),x.areaUnitIds.slice().sort());
     const a=wait(page,'center/role-evidence','GET',{section:'production_areas',status:'fact'});
     await content.locator('[data-lc9-role-section="production_areas"] [data-lc9-role-status="fact"]').click();
     const areas=await checked(await a);assert.deepEqual(areas.items.map(r=>r.source.id).sort(),x.areaGrantIds.slice().sort());assert(areas.items.every(r=>r.source.type==='area_grant'&&!r.route));
     const area=content.locator('[data-lc9-role-evidence="production_areas"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+x.filterArea+'"]')});
     await area.getByRole('button',{name:'Исходная запись',exact:true}).click();
     await content.getByRole('heading',{name:'Основание показателя',exact:true}).waitFor();
     assert((await content.innerText()).includes(areas.items.find(r=>r.unit_id===x.filterArea).source.id));
     const masters=wait(page,'center/role-evidence','GET',{section:'production_masters',status:'fact'});
     await content.locator('[data-lc9-role-section="production_masters"] [data-lc9-role-status="fact"]').click();
     assert.deepEqual((await checked(await masters)).items.map(r=>r.person_id),[x.masterId]);
     await field(content,'role_unit_id').selectOption(x.filterArea);
     const filtered=wait(page,'center/role-view','GET',{grant_id:x.grantId,unit_id:x.filterArea});
     await content.getByRole('button',{name:'Обновить ролевой дашборд',exact:true}).click();await checked(await filtered);
     const staff=wait(page,'center/role-evidence','GET',{section:'production_area_staff',status:'fact',unit_id:x.filterArea});
     await content.locator('[data-lc9-role-section="production_area_staff"] [data-lc9-role-status="fact"]').click();
     const sr=await checked(await staff);assert.deepEqual(sr.items.map(r=>r.person_id).sort(),x.areaStaffIds.slice().sort());
     assert(sr.items.every(r=>r.detail==='График 5/2 · без смены'&&!r.route));
     console.log('LC95_CLEAN4C3P_NATIVE_AREA_DASHBOARD_BROWSER_OK',page.viewportSize().width,x.areaGrantIds.length);
    }
    if(x.activityCase){
     const m=x.activityCase,section=content.locator('[data-lc9-role-section="'+m.id+'"]');
     await section.waitFor();const evidence=wait(page,'center/role-evidence','GET',{section:m.id,status:m.metric});
     await section.locator('[data-lc9-role-status="'+m.metric+'"]').click();
     const v=await checked(await evidence);assert.equal(v.value,m.value);assert.equal(v.total,1);assert.deepEqual(v.items.map(r=>[r.source.id,r.contribution]),[[m.sourceId,m.value]]);
     const row=content.locator('[data-lc9-role-evidence="'+m.id+'"] tbody tr').filter({has:page.locator('[data-lc9-role-record="'+m.sourceId+'"]')});
     const refreshed=wait(page,'center/role-evidence','GET',{section:m.id,status:m.metric});
     await row.getByRole('button',{name:'Исходная запись',exact:true}).click();await checked(await refreshed);
     await content.getByRole('heading',{name:'Основание показателя',exact:true}).waitFor();
     assert((await content.innerText()).includes('Вклад в показатель: '+m.value));assert((await content.innerText()).includes(m.sourceId));
     console.log('LC95_CLEAN4D1_NATIVE_ACTIVITY_CONTRIBUTION_BROWSER_OK',page.viewportSize().width,m.metric);
    }
    await ready(page);assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4C2A_NATIVE_BROWSER_LEADERSHIP_OK',page.viewportSize().width,x.title);
   }finally{await ctx.close()}
  }
 }
 async function manageLeadership({login,password,grantId,command,fields,mobile}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST'),opened=wait(page,'center/role-view','GET',{grant_id:grantId});
   await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);assert((await checked(await opened)).choice.can_manage);
   await ready(page);const content=page.locator('#content');
   const m=wait(page,'lc9/leadership-management','GET',{grant_id:grantId});
   await content.getByRole('button',{name:'Управление подчинёнными и поручениями',exact:true}).click();const management=await checked(await m);
   const editor=content.locator('[data-lc9-leadership-management="1"]');await editor.waitFor();
   let form;
   if(command==='assign_direct'){
    const index=management.candidates.findIndex(x=>x.employment_id===fields.employment_id&&x.grant_id===fields.subject_grant_id);assert(index>=0);
    form=editor.locator('form').filter({has:page.locator('[name="candidate"]')});
    await field(form,'candidate').selectOption(String(index));await field(form,'valid_to').fill(fields.valid_to);await field(form,'note').fill(fields.note);
   }else if(command==='create_task'){
    if(fields.result_review){
     const x=management.result_recipients.find(x=>x.person_id===fields.owner_id&&x.grant_id===fields.owner_grant_id);assert(x&&x.reviewers.some(y=>y.id===fields.result_review.reviewer_id));
     form=editor.locator('form').filter({has:page.locator('[name="result_owner"]')});
     await field(form,'result_title').fill(fields.title);await field(form,'result_owner').selectOption(fields.owner_id);await field(form,'result_due').fill(fields.due_on);await field(form,'result_priority').selectOption(fields.priority);
     await field(form,'result_reviewer').selectOption(fields.result_review.reviewer_id);await field(form,'result_review_due').fill(fields.result_review.review_due_on||'');await field(form,'result_instruction').fill(fields.result_review.instruction);
    }else{
     assert(management.recipients.some(x=>x.person_id===fields.owner_id&&x.grant_id===fields.owner_grant_id));
     form=editor.locator('form').filter({has:page.locator('[name="owner"]')});
     await field(form,'title').fill(fields.title);await field(form,'owner').selectOption(fields.owner_id);await field(form,'due_on').fill(fields.due_on);await field(form,'priority').selectOption(fields.priority);
    }
   }else throw Error('Unsupported browser command '+command);
   await field(form,'confirmed').check();
   const save=wait(page,'lc9/leadership-management/change','POST'),refresh=wait(page,'lc9/leadership-management','GET',{grant_id:grantId});
   await form.getByRole('button',{name:command==='assign_direct'?'Закрепить подчинённого':fields.result_review?'Назначить с проверкой результата':'Назначить поручение',exact:true}).click();
   const response=await save,packet=response.request().postDataJSON(),result=await checked(response),after=await checked(await refresh);
   assert.equal(packet.command,command);assert.equal(packet.grant_id,grantId);
   if(command==='assign_direct')assert(after.links.some(x=>x.id===result.id));else assert(after.tasks.items.some(x=>x.id===result.id&&x.title===fields.title));
   await ready(page);await editor.waitFor();
   assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC95_CLEAN4C2B_NATIVE_BROWSER_MANAGEMENT_OK',page.viewportSize().width,command);
   return {packet,result};
  }finally{await ctx.close()}
 }
 async function requestArea({login,password,personId,roleId,areaId,validTo,reason}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:390,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
   const nav=await nativeRoute(page,'lc9.access.request');
   const opened=wait(page,'lc9/access-requests','GET');await nav.click();await checked(await opened);
   const form=page.locator('#content form').filter({has:page.getByRole('button',{name:'Отправить запрос',exact:true})});
   await field(form,'person_id').selectOption(personId);await field(form,'role_id').selectOption(roleId);
   assert.equal(await field(form,'scope').inputValue(),'unit_tree');await field(form,'scope_unit_id').selectOption(areaId);
   await field(form,'valid_to').fill(validTo);await field(form,'reason').fill(reason);await field(form,'confirmed').check();
   const posted=wait(page,'lc9/access-request','POST');await form.getByRole('button',{name:'Отправить запрос',exact:true}).click();
   const res=await posted;assert.deepEqual(res.request().postDataJSON().scope,{kind:'unit_tree',unit_id:areaId});const result=await checked(res);
   await ready(page);assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC95_CLEAN4C3_NATIVE_BROWSER_ADDITIONAL_AREA_OK',page.viewportSize().width);return result;
  }finally{await ctx.close()}
 }
 async function inspectEffect({login,password,id,title}){
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
    const nav=page.locator('#nav [data-action="roi.read"]'),group=nav.locator('xpath=ancestor::details');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
    await nav.click();const content=page.locator('#content');await content.getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
    const row=content.locator('tbody tr').filter({hasText:title});await row.waitFor();
    const opened=wait(page,'roi/detail','GET',{id});await row.getByRole('button',{name:'Открыть эффект',exact:true}).click();const detail=await checked(await opened);assert.equal(detail.id,id);assert(!detail.cap.fact);
    await content.getByRole('heading',{name:title,exact:true}).waitFor();
    assert.equal(await content.getByRole('button',{name:'Зарегистрировать денежный факт',exact:true}).count(),0);
    const reported=wait(page,'center/view','GET',{kind:'analytics.read'});await content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).click();const report=await checked(await reported);assert.deepEqual(report.currencies,[]);
    await content.getByRole('heading',{name:'Отчёт по экономическому эффекту',exact:true}).waitFor();await ready(page);
    await content.getByRole('heading',{name:'Подробный отчёт ROI',exact:true}).waitFor();
    const [full]=await Promise.all([wait(page,'analytics/report','POST'),content.getByRole('button',{name:'Сформировать подробный отчёт',exact:true}).click()]);
    const detailReport=await checked(full);assert(detailReport.can_export);assert(detailReport.tables.some(x=>x.title==='Годовые сценарии'&&x.items.some(y=>y.cells[0]===title)));
    const [exported,download]=await Promise.all([wait(page,'analytics/export','POST'),page.waitForEvent('download'),content.getByRole('button',{name:'Скачать полный отчёт XLSX',exact:true}).click()]);
    assert.equal(exported.status(),200);assert.equal(download.suggestedFilename(),'TWI-03-REPORT-effect.xlsx');await assertNativeEffectWorkbook(await download.path(),detailReport);
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN6K2_NATIVE_EFFECT_REPORT_XLSX_BROWSER_OK',page.viewportSize().width);
    console.log('LC95_CLEAN4C4_NATIVE_EFFECT_REPORT_BROWSER_OK',page.viewportSize().width);
   }finally{await ctx.close()}
  }
 }
 async function submitMoneyFact({login,password,id,title,fields,command,width}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   const {user}=await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   assert(user.lc9_navigation.profiles.some(x=>x.code==='LC81_TWI_TWI_FACT_'+(command==='fact.create'?'REGISTRAR':'VERIFIER')));
   const nav=page.locator('#nav [data-action="roi.read"]'),group=nav.locator('xpath=ancestor::details');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   await nav.click();const content=page.locator('#content');await content.getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
   let opened;
   if(command==='fact.confirm'){
    const [q]=await Promise.all([wait(page,'roi/fact-queue','GET',{mode:'review'}),content.getByRole('button',{name:'На моей проверке',exact:true}).click()]);
    const queue=await checked(q);assert(queue.items.some(x=>x.id===fields.fact_id&&x.rev===fields.fact_rev&&x.effect_id===id));
    const selected=content.locator('[data-fact-id="'+fields.fact_id+'"]');await selected.waitFor();
    [opened]=await Promise.all([wait(page,'roi/detail','GET',{id}),selected.click()]);
    await content.getByRole('button',{name:'Вернуться к очереди',exact:true}).waitFor();
    console.log('LC95_CLEAN6K2_NATIVE_EXACT_FACT_QUEUE_BROWSER_OK',width);
   }else{
    const row=content.locator('tbody tr').filter({has:page.getByText(title,{exact:true})});await row.waitFor();assert.equal(await row.count(),1);
    [opened]=await Promise.all([wait(page,'roi/detail','GET',{id}),row.getByRole('button',{name:'Открыть эффект',exact:true}).click()]);
   }
   const d=await checked(opened);assert.equal(d.id,id);
   await content.getByRole('heading',{name:title,exact:true}).waitFor();
   let form,caption;
   if(command==='fact.create'){
    assert(d.cap.fact);
    await content.getByRole('button',{name:'Зарегистрировать денежный факт',exact:true}).click();
    caption='Сохранить черновик факта';form=content.locator('form').filter({has:page.getByRole('button',{name:caption,exact:true})});
    for(const [k,v] of Object.entries({period_from:fields.period_from,period_to:fields.period_to,gross:String(fields.gross_minor/100),recurring:String(fields.recurring_minor/100),investment:String(fields.investment_minor/100),evidence:fields.evidence}))await field(form,k).fill(v);
   }else{
    assert(!d.cap.fact);const fact=d.facts.find(x=>x.id===fields.fact_id);assert(fact?.cap.confirm);assert.equal(fact.rev,fields.fact_rev);
    const factRow=content.locator('tbody tr').filter({has:page.getByText(fact.period_from+' — '+fact.period_to,{exact:true})}).filter({has:page.getByRole('button',{name:'Подтвердить факт',exact:true})});
    await factRow.getByRole('button',{name:'Подтвердить факт',exact:true}).click();caption='Подтвердить';
    form=content.locator('form').filter({has:page.getByRole('button',{name:caption,exact:true})});await field(form,'note').fill(fields.note);
   }
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   const [response]=await Promise.all([wait(page,'roi/change','POST'),form.getByRole('button',{name:caption,exact:true}).click()]);
   const packet=response.request().postDataJSON();assert.equal(packet.command,command);assert.deepEqual(packet.fields,fields);
   const result=await checked(response);assert.deepEqual(errors,[]);console.log('LC95_CLEAN6K_NATIVE_MONEY_BROWSER_OK',width,command);return result;
  }finally{await ctx.close()}
 }
 async function inspectOwnTask({login,password,id,title,day}){
  for(const mobile of [false,true]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:mobile?{width:390,height:844}:{width:1440,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
    const content=page.locator('#content');
    for(const mode of ['plan','calendar']){
     const nav=page.locator('#nav [data-action="'+(mode==='plan'?'plan.read':'calendar.read')+'"]'),group=nav.locator('xpath=ancestor::details');
     if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
     if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
     const opened=wait(page,'calendar/view','GET',{mode});await nav.click();const view=await checked(await opened);
     assert.equal(view.items.filter(x=>x.route?.type==='task'&&x.route.id===id).length,1);
     await content.getByRole('heading',{name:mode==='plan'?'Мой план работы':'Календарь · '+day.slice(0,7),exact:true}).waitFor();
     if(mode==='plan'){
      const item=view.items.find(x=>x.route?.type==='task'&&x.route.id===id);
      assert.equal(item.title,title);const summary=await selectPlanItem(content,item);
      const [fresh,detail]=await Promise.all([wait(page,'calendar/view','GET',{mode,from:view.from,to:view.to}),wait(page,'tasks/detail','GET',{id}),summary.getByRole('button',{name:'Открыть задачу',exact:true}).click()]);
      assert((await checked(fresh)).items.some(x=>x.key===item.key&&x.route.id===id));
      const d=await checked(detail);assert.equal(d.id,id);assert.equal(d.title,title);
      const card=content.locator('.lcux-record').getByRole('heading',{name:title,exact:true}).locator('xpath=..');
      await card.waitFor();const t=await card.innerText();assert(t.includes(d.state_label));await assertTaskDeadline(card,d);
      await content.getByRole('button',{name:'← Назад к поручению',exact:true}).click();
      await content.locator('.lcux-summary').getByRole('heading',{name:title,exact:true}).waitFor();
      console.log('LC9_MYPLAN_OWN_TASK_EXACT_SOURCE_OK',page.viewportSize().width);
     }else{
      const row=content.locator('tbody tr').filter({hasText:title});await row.waitFor();assert.equal(await row.count(),1);
      const event=view.items.find(x=>x.route?.id===id&&x.route?.type==='task'),dayCell=content.locator('button[data-calendar-day="'+event.date+'"]'),expected=view.items.filter(x=>x.date===event.date);
      assert.equal(await dayCell.getAttribute('data-count'),String(expected.length));
      assert.deepEqual(await dayCell.locator('[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),expected.slice(0,2).map(x=>x.key));
      if(expected.length>2)assert.equal(await dayCell.locator('.ux-cal-extra').textContent(),'Ещё '+(expected.length-2));
      await dayCell.click();assert.equal(await dayCell.getAttribute('aria-pressed'),'true');
      const agenda=content.locator('[data-calendar-agenda]');assert.equal(await agenda.getAttribute('data-calendar-day'),event.date);
      assert.deepEqual(await agenda.locator('[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),expected.map(x=>x.key));
      const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id}),agenda.locator('tr[data-calendar-key="'+event.key+'"]').getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);assert.equal((await checked(opened)).id,id);await ready(page);
      const [returned]=await Promise.all([wait(page,'calendar/view','GET',{mode,from:view.from,to:view.to}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);await checked(returned);await ready(page);
      assert.equal(await dayCell.getAttribute('aria-pressed'),'true');assert.equal(await agenda.getAttribute('data-calendar-day'),event.date);
      await evidenceScreenshot(page,'calendar-selected-'+page.viewportSize().width);
      await content.getByRole('button',{name:'Все события месяца',exact:true}).click();
     }
     if(mode==='calendar'){
      const date=new Date(day+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));
      const from=date.toISOString().slice(0,10);date.setUTCDate(date.getUTCDate()+6);const to=date.toISOString().slice(0,10);
      const [weeklyResponse]=await Promise.all([wait(page,'calendar/view','GET',{mode,from,to}),content.getByRole('button',{name:'Неделя',exact:true}).click()]);
      const weekly=await checked(weeklyResponse);assert.equal(weekly.items.filter(x=>x.route?.id===id&&x.route?.type==='task').length,1);
      const weekPanel=content.locator('[data-calendar-view=week]');await weekPanel.waitFor();assert.equal(await weekPanel.locator('.lc81-cal-day').count(),7);
      assert.equal(await weekPanel.locator('.lc81-cal-day[data-date="'+day+'"]').count(),1);
      const weekRow=weekPanel.locator('tbody tr').filter({hasText:title});await weekRow.waitFor();assert.equal(await weekRow.count(),1);
      const opened=wait(page,'tasks/detail','GET',{id});await weekRow.getByRole('button',{name:'Открыть мероприятие',exact:true}).click();
      const task=await checked(await opened);assert.equal(task.id,id);assert.equal(task.title,title);
      const taskRoot=content.locator('[data-lc9-linked-record] > section.panel');
      await taskRoot.waitFor();await ready(page);
      assert.equal(await taskRoot.getByRole('heading',{name:title,exact:true}).count(),1);
      const taskText=await taskRoot.innerText();assert(taskText.includes(task.state_label));await assertTaskDeadline(taskRoot,task);
      assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
      await captureReleaseCard(page,taskRoot,evidenceDir,'task-week-'+page.viewportSize().width);
      const [returned]=await Promise.all([wait(page,'calendar/view','GET',{mode,from,to}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);await checked(returned);
      await weekPanel.waitFor();assert.equal(await content.getByRole('button',{name:'Неделя',exact:true}).getAttribute('aria-pressed'),'true');
      const [listResponse]=await Promise.all([wait(page,'calendar/view','GET',{mode}),content.getByRole('button',{name:'Список',exact:true}).click()]);
      const list=await checked(listResponse);assert.equal(list.items.filter(x=>x.route?.id===id&&x.route?.type==='task').length,1);
      const listPanel=content.locator('[data-calendar-view=list]');await listPanel.waitFor();assert.equal(await listPanel.locator('.lc81-calendar').count(),0);
      assert.equal(await listPanel.locator('tbody tr').filter({hasText:title}).count(),1);
      assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
      const [monthlyResponse]=await Promise.all([wait(page,'calendar/view','GET',{mode}),content.getByRole('button',{name:'Месяц',exact:true}).click()]);await checked(monthlyResponse);
      await content.locator('[data-calendar-view=month]').waitFor();console.log('LC95_CLEAN6E_NATIVE_CALENDAR_WEEK_LIST_EXACT_SOURCE_OK',page.viewportSize().width);
     }
    }
    const notified=wait(page,'notifications','GET',{limit:'30'});
    await page.locator('#lc82-bell').click();const notices=await checked(await notified);const matching=notices.items.filter(n=>n.route?.id===id);assert.equal(matching.length,1);
    await ready(page);
    const read=wait(page,'notifications/read','POST');
    await page.locator('[data-notice-id="'+matching[0].id+'"]').getByRole('button',{name:'Открыть мероприятие',exact:true}).click();await checked(await read);await ready(page);
    await page.locator('#page-heading').getByRole('heading',{name:'Уведомление · связанная запись',exact:true}).waitFor();
    const back=wait(page,'calendar/view','GET',{mode:'calendar'});await content.getByRole('button',{name:'Вернуться к рабочему разделу',exact:true}).click();await checked(await back);await ready(page);
    await content.getByRole('heading',{name:'Календарь · '+day.slice(0,7),exact:true}).waitFor();
    console.log('LC95_CLEAN4D2D2_NATIVE_NOTICE_EXACT_RETURN_BROWSER_OK',page.viewportSize().width);
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4C3P_NATIVE_OWN_PLAN_CALENDAR_NOTICE_BROWSER_OK',page.viewportSize().width);
   }finally{await ctx.close()}
  }
 }

 async function inspectNavigation(people){
  for(const person of people)for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);
    await page.locator('#login [name=login]').fill(person.login);await page.locator('#login [name=password]').fill(fixtureSecret(person.password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();
    const session=(await checked(await logged)).user;
    assert.equal(session.lc9_navigation.start,'plan.read');assert.equal(session.lc9_navigation.learner_only,person.learner);
    await page.locator('#content').getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await ready(page);
    const nav=page.locator('#nav');
    assert.equal(await nav.locator('[data-action="plan.read"][aria-current="page"]').count(),1);
    assert.equal(await nav.locator('[data-action="center.read"],[data-action="lc9.leadership.read"],[data-action="mentoring.view"]').count(),0);
    const keys=await nav.locator('[data-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.action));
    assert.equal(keys.length,new Set(keys).size);assert(keys.every(a=>session.workspace_actions.includes(a)));
    assert(!((await nav.textContent()).includes('Наставники и ВТ')));
    const content=page.locator('#content');
    const period=key=>{
     const d=new Date(person.day+'T00:00:00Z'),y=d.getUTCFullYear(),m=d.getUTCMonth();
     if(key==='upcoming')return {from:person.day,to:new Date(d.getTime()+30*86400000).toISOString().slice(0,10)};
     const start=key==='year'?0:key==='quarter'?Math.floor(m/3)*3:m,span=key==='year'?12:key==='quarter'?3:1;
     return {from:new Date(Date.UTC(y,start,1)).toISOString().slice(0,10),to:new Date(Date.UTC(y,start+span,0)).toISOString().slice(0,10)};
    };
    const assertPeriod=key=>{const p=period(key);return Promise.all([field(content,'from').evaluate(e=>e.value).then(v=>assert.equal(v,p.from)),field(content,'to').evaluate(e=>e.value).then(v=>assert.equal(v,p.to))])};
    await assertPeriod('month');
    for(const [key,label] of [['quarter','Квартал'],['year','Год'],['month','Месяц'],['upcoming','Ближайшие 30 дней']]){
     const [response]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',...period(key)}),content.getByRole('button',{name:label,exact:true}).click()]);
     const d=await checked(response);assert.equal(d.mode,'plan');assert.equal(d.from,period(key).from);assert.equal(d.to,period(key).to);await assertPeriod(key);
    }
    await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();
    console.log('LC9_MYPLAN_DEFAULT_CALENDAR_MONTH_AND_FULL_PERIODS_OK',width,person.learner?'learner':'instructor');
    console.log('LC95_CLEAN6F_NATIVE_PERSONAL_FULL_PERIODS_OK',width,person.learner?'learner':'instructor');
    if(person.learner){
     for(const a of ['sop.constructor','sop.read_history','frv.read','instruction.view'])assert.equal(await nav.locator('[data-action="'+a+'"]').count(),0,a);
     assert.deepEqual(keys,['plan.read','calendar.read','sop.read_effective']);
     const ownCard=async(label,heading)=>{
      const response=wait(page,'person/card','GET',{id:session.person_id});
      await content.getByRole('button',{name:label,exact:true}).click();
      const d=await checked(await response);assert.equal(d.person.id,session.person_id);
      await content.getByRole('heading',{name:heading,exact:true}).waitFor();await ready(page);return d;
     };
     await ownCard('Мои компетенции','Мои компетенции');
     const own=content.getByRole('heading',{name:'Мои компетенции',exact:true}).locator('xpath=..');
     for(const label of ['Факт','Цель','Источник цели','Допуск','Следующий шаг'])assert.equal(await own.locator('thead th').filter({hasText:new RegExp('^'+label+'$')}).count(),1);
     const personal=await ownCard('Мои рабочие места','Рабочие назначения');
     const personRoot=content.getByRole('heading',{name:'Карточка сотрудника · '+personal.person.display_name,exact:true}).locator('xpath=..');
     await inspectCardTabs({page,root:personRoot,expected:personTabs(personal),bodyOffset:2,ready,evidenceDir,tag:'person-learner-'+width});
     await personRoot.locator('button[data-tab="library"]').click();await ready(page);
     const related=personal.sections.find(s=>s.action==='sop.read_history');
     assert(related&&related.items.some(x=>x.state==='effective'));
     const sopRecords=personRoot.getByRole('heading',{name:'Связанные редакции СОП',exact:true}).locator('xpath=..');
     await sopRecords.waitFor();
     const documentStates=await sopRecords.locator('td[data-label="Состояние"]').allTextContents();
     assert.equal(documentStates.filter(x=>x==='Действует').length,related.items.filter(x=>x.state==='effective').length);
     assert(!documentStates.includes('effective'));
     console.log('LC95_RELEASE1B_NATIVE_PERSON_CARD_TERMINOLOGY_OK',width);
     const catalog=nav.locator('[data-action="sop.read_effective"]'),group=catalog.locator('xpath=ancestor::details');
     if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
     if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
     await catalog.click();await content.getByRole('button',{name:'Мои замечания',exact:true}).waitFor();await ready(page);
     assert.equal(await nav.locator('[data-action="remarks.read"]').count(),0);
     console.log('LC95_CLEAN4D2C1_NATIVE_LEARNER_PERSONAL_PLAN_AND_CATALOG_BROWSER_OK',width);
    }else{
     assert.equal(await nav.locator('[data-action="instruction.view"]').count(),0);assert(session.workspace_actions.includes('instruction.view'));
     assert.equal(await nav.locator('[data-action="sop.constructor"]').count(),1);
    }
    await inspectCatalogCard(page,person.revisionId,person.learner?'learner':'instructor');
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4D2A_NATIVE_PERSONAL_NAV_BROWSER_OK',width,person.learner?'learner':'instructor');
   }finally{await ctx.close()}
  }
 }

 async function inspectContextSwitch({login,password,a,b,revoke}){
  for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);
    await page.locator('#content [data-dash-grant]').waitFor();await ready(page);assert.equal(await page.locator('#content [name="role_grant_id"]').count(),0);
    const nav=page.locator('#nav'),picker=nav.locator('#lc9-workspace-choice'),open=nav.getByRole('button',{name:'Открыть пространство',exact:true}),content=page.locator('#content');
    const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
    const switchTo=async x=>{
     await ready(page);await showNav();await picker.selectOption(x.grantId);
     const view=wait(page,'center/role-view','GET',{grant_id:x.grantId});await open.click();const d=await checked(await view);
     assert.equal(d.choice.grant_id,x.grantId);assert.equal(d.choice.unit_id,x.unit);assert.deepEqual(d.choice.units.map(u=>u.id),[x.unit]);
     await content.locator('[data-dash-grant="'+x.grantId+'"]').waitFor();await ready(page);
     assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
     assert.equal(await content.getByRole('button',{name:'Открыть общие показатели',exact:true}).count(),0);
     assert.deepEqual((await nav.locator('[data-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.action))).sort(),['center.read','mentoring.view'].sort());
     assert.equal(await picker.inputValue(),x.grantId);
    };
    await switchTo(b);await switchTo(a);await switchTo(b);
    if(width===390){
     await revoke();
     // Session polling must close the former scope, not replace it with A.
     await content.getByRole('heading',{name:'Рабочее пространство недоступно',exact:true}).waitFor({timeout:30000});await ready(page);
     assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
     assert.equal(await nav.locator('[data-action]').count(),0);
     assert.equal(await picker.locator('option[value="'+b.grantId+'"]:disabled').count(),1);
     await showNav();await picker.selectOption('');
     const back=wait(page,'center/role-view','GET',{grant_id:a.grantId});await open.click();await checked(await back);await ready(page);
     assert.equal(await picker.count(),0);assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
     assert(await nav.locator('[data-action="plan.read"]').count());
    }
    assert.deepEqual(errors,[]);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
    console.log('LC95_CLEAN4D2B_NATIVE_CONTEXT_SWITCH_BROWSER_OK',width);
   }finally{await ctx.close()}
  }
 }
 async function inspectNativeMenu({adminLogin,adminPassword,learnerLogin,learnerPassword,personId,code}){
  for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
   const verifyLearnerMenu=async expected=>{
   const other=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),p=await other.newPage();
   try{
    await p.goto(origin);await p.locator('#login [name=login]').fill(learnerLogin);await p.locator('#login [name=password]').fill(fixtureSecret(learnerPassword));
    const w=wait(p,'login','POST');await p.getByRole('button',{name:'Войти',exact:true}).click();const session=(await checked(await w)).user;await ready(p);
    assert.deepEqual(await p.locator('#nav [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action)),expected.map(x=>x.action));
    assert.equal(await p.locator('#nav [data-group="Ещё"] [data-action="sop.read_effective"]').count(),1);
    assert.deepEqual(session.lc9_navigation.menu.filter(x=>x.place!=='hidden'),expected);
    return session;
   }finally{await other.close()}
   };
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(adminLogin);await page.locator('#login [name=password]').fill(fixtureSecret(adminPassword));
    const w=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await w);await page.locator('#workspace').waitFor();await ready(page);
    const nav=page.locator('#nav'),content=page.locator('#content'),link=nav.locator('[data-action="lc9.access.manage"]');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    await openSection(link);await link.click();
    await content.getByRole('button',{name:'Настройка штатных меню',exact:true}).click();await ready(page);
    await content.locator('[name="native_menu_code"]').selectOption(code);await content.getByRole('button',{name:'Открыть меню',exact:true}).click();
    const rows=content.locator('.lc81-menu-editor-row');await rows.first().waitFor();
    assert.deepEqual(await rows.evaluateAll(ns=>ns.map(n=>n.dataset.action)),['calendar.read','plan.read','sop.read_effective']);
    await rows.nth(1).getByRole('button',{name:'Выше',exact:true}).click();
    assert.deepEqual(await rows.evaluateAll(ns=>ns.map(n=>n.dataset.action)),['plan.read','calendar.read','sop.read_effective']);
    if(width===1440)await rows.first().locator('[draggable=true]').dragTo(rows.nth(1));else await rows.first().getByRole('button',{name:'Ниже',exact:true}).click();
    assert.deepEqual(await rows.evaluateAll(ns=>ns.map(n=>n.dataset.action)),['calendar.read','plan.read','sop.read_effective']);
    const readCatalog=async()=>checked(await qaRead(ctx.request,origin+'/api/lc81/lc9/native-menu'));
    const originalMenu=(await readCatalog()).roles.find(r=>r.code===code);assert(originalMenu);
    const changed=[originalMenu.items[1],originalMenu.items[0],originalMenu.items[2]];
    await rows.nth(1).getByRole('button',{name:'Выше',exact:true}).click();
    const publish=content.locator('form').filter({has:page.getByRole('button',{name:'Опубликовать меню',exact:true})});
    await publish.locator('[name=note]').fill('Публикация через UI QA '+width);
    await publish.locator('[name=confirmed]').check();
    const [publishedResponse]=await Promise.all([wait(page,'lc9/native-menu','POST'),publish.getByRole('button',{name:'Опубликовать меню',exact:true}).click()]);
    const published=await checked(publishedResponse);
    assert.equal(published.version,originalMenu.version+1);assert.deepEqual(published.items,changed);
    await content.getByRole('heading',{name:originalMenu.title+' · версия '+published.version,exact:true}).waitFor();await ready(page);
    const afterPublish=await verifyLearnerMenu(changed);
    await content.getByRole('button',{name:'Вернуть версию '+originalMenu.version,exact:true}).click();
    const restore=content.locator('form').filter({has:page.getByRole('button',{name:'Опубликовать восстановление',exact:true})});
    await restore.locator('[name=note]').fill('Восстановление через UI QA '+width);
    await restore.locator('[name=confirmed]').check();
    const [restoredResponse]=await Promise.all([wait(page,'lc9/native-menu','POST'),restore.getByRole('button',{name:'Опубликовать восстановление',exact:true}).click()]);
    const restored=await checked(restoredResponse);assert.equal(restored.version,published.version+1);assert.equal(restored.restored_from,originalMenu.version);assert.deepEqual(restored.items,originalMenu.items);
    await content.getByRole('heading',{name:originalMenu.title+' · версия '+restored.version,exact:true}).waitFor();await ready(page);
    const afterRestore=await verifyLearnerMenu(originalMenu.items);
    assert.deepEqual(afterRestore.permissions,afterPublish.permissions);assert.deepEqual(afterRestore.workspace_actions,afterPublish.workspace_actions);assert.notEqual(afterRestore.access_stamp,afterPublish.access_stamp);
    console.log('LC95_CLEAN6E_NATIVE_MENU_BROWSER_PUBLISH_FRESH_LOGIN_RESTORE_OK',width);
    await content.getByRole('button',{name:'Телефон',exact:true}).click();await content.locator('[data-preview=mobile]').waitFor();
    await content.locator('[name="person_id"]').selectOption(personId);
    const inspected=wait(page,'admin/lc9-effective-access','GET',{person_id:personId});await content.getByRole('button',{name:'Проверить фактическое меню',exact:true}).click();await checked(await inspected);
    const actual=content.getByRole('heading',{name:'Фактическое меню сотрудника',exact:true}).locator('xpath=..');await actual.waitFor();
    assert.deepEqual(await actual.locator('[data-preview=desktop] [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action)),['calendar.read','plan.read','sop.read_effective']);
    assert.deepEqual(errors,[]);
   }finally{await ctx.close()}

  }
 }
 async function inspectReportLink({login,password,id,unitId,day}){
  for(const width of [1440,390]){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const w=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await w);await page.locator('#workspace').waitFor();await ready(page);
   const link=page.locator('#nav [data-action="analytics.read"]'),content=page.locator('#content');
   // Mobile navigation is collapsed after login. Open it before waiting
   // for the report request, as in the other native work scenarios.
   const menu=page.locator('#menu');
   if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   await openSection(link);await link.waitFor({state:'visible'});
   const [loaded]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),link.click()]);
   const operational=await checked(loaded);await ready(page);
   await content.getByRole('heading',{name:'Аналитика за период',exact:true}).waitFor();
   assert(operational.audit_insights);assert.equal(await content.locator('[data-ux-audit-analytics]').count(),1);assert.equal(await content.locator('[data-ux-roi-analytics]').count(),0);
   // LC9 financial detail has exactly one entry point, ROI. The protected
   // shared projection may still serve authorized aggregates and ROI,
   // but the general analytics UI must not expose the financial report.
   const hiddenMetric=operational.metrics.find(m=>m.id==='effect_pending');assert(hiddenMetric);
   assert.equal(await content.getByText(hiddenMetric.label,{exact:true}).count(),0);
   assert.equal(await content.getByRole('button',{name:'Экономическая эффективность',exact:true}).count(),0);
   assert.equal(await content.getByRole('heading',{name:'Подробный отчёт ROI',exact:true}).count(),0);
   assert.equal(await content.getByRole('heading',{name:'Подтверждённые денежные факты · валюты не суммируются',exact:true}).count(),0);
   const roiLink=page.locator('#nav [data-action="roi.read"]');
   if(await menu.isVisible()&&await menu.getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   await openSection(roiLink);await roiLink.waitFor({state:'visible'});await roiLink.click();
   await content.getByRole('heading',{name:'Экономический эффект',exact:true}).waitFor();
   const [roiLoaded]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).click()]);
   await checked(roiLoaded);await content.getByRole('heading',{name:'Подробный отчёт ROI',exact:true}).waitFor();await ready(page);
   const controls=content.getByRole('heading',{name:'Область и период',exact:true}).locator('xpath=..');await controls.waitFor();
   await field(controls,'unit_id').selectOption(unitId);await field(controls,'from').fill(day.slice(0,7)+'-01');await field(controls,'to').fill(day);
   const scope={kind:'analytics.read',unit_id:unitId,from:day.slice(0,7)+'-01',to:day},view=wait(page,'center/view','GET',scope);
   await controls.getByRole('button',{name:'Обновить',exact:true}).click();const report=await checked(await view);await ready(page);
   const metric=report.metrics.find(m=>m.id==='effect_pending');assert.equal(metric.value,1);
   // Exact DOM text, not the responsive ARIA name with data-label prefix.
   const metricRow=content.locator('tbody tr').filter({has:page.getByText(metric.label,{exact:true})});
   await metricRow.waitFor({state:'visible'});assert.equal(await metricRow.count(),1);
   const query={...scope,id:'effect_pending',offset:'0'};
   const [e]=await Promise.all([wait(page,'center/evidence','GET',query),metricRow.getByRole('button',{name:'Раскрыть расчёт',exact:true}).click()]);
   assert((await checked(e)).items.some(x=>x.route?.id===id));await ready(page);
   const evidence=content.getByRole('heading',{name:metric.label,exact:true}).locator('xpath=..');
   const check=wait(page,'center/evidence','GET',query),card=wait(page,'roi/detail','GET',{id});
   await evidence.getByRole('button',{name:'Открыть эффект',exact:true}).click();await checked(await check);assert.equal((await checked(await card)).id,id);await ready(page);
   const back=wait(page,'center/evidence','GET',query);await content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click();await checked(await back);await ready(page);
   assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);assert.deepEqual(errors,[]);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),width+' report overflow');
   console.log('LC95_CLEAN6K2_NATIVE_ROI_SINGLE_ENTRY_EXACT_SOURCE_RETURN_BROWSER_OK',width);
   // Preserve the established CI marker for protected source drill-down.
   console.log('LC95_CLEAN4D2D2_NATIVE_ANALYTICS_EXACT_SOURCE_RETURN_BROWSER_OK',width);
  }finally{await ctx.close()}
  }
 }
 async function changeTemporary({login,temporary,newPassword,width}){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(temporary);
   const [response]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);assert((await checked(response)).user.password_change_required);
   const heading=page.getByRole('heading',{name:'Обязательная смена временного пароля',exact:true});
   await heading.waitFor();await ready(page);assert(!await page.locator('#nav').isVisible());assert.equal(await page.locator('#lc82-bell').count(),0);
   assert.equal((await qaRead(ctx.request,origin+'/api/lc81/resources?action=sop.read_effective')).status(),403);
   await page.reload();await heading.waitFor();await ready(page);
   const content=page.locator('#content');await field(content,'current_password').fill(temporary);await field(content,'new_password').fill(newPassword);await field(content,'new_password_confirm').fill(newPassword);
   const [changed]=await Promise.all([wait(page,'password/change','POST'),content.getByRole('button',{name:'Сменить временный пароль',exact:true}).click()]);await checked(changed);
   await page.locator('#login-panel').waitFor();
   await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(newPassword);
   const [relogged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);assert(!(await checked(relogged)).user.password_change_required);
   await page.locator('#workspace').waitFor();await ready(page);assert(await page.locator('#nav [data-action]').count()>0);assert.deepEqual(errors,[]);
   console.log('LC95_CLEAN5_TEMPORARY_PASSWORD_BROWSER_OK',width);
  }finally{await ctx.close()}
 }
 // UX-6: exactly five permitted records and one actual foreign record on
 // the same date, seeded by ordinary commands on the private annual copy.
 async function inspectUx6Calendar({login,password,day,ids,foreignId},dir){
  assert.equal(ids.length,5);assert.equal(new Set([...ids,foreignId]).size,6);
  const from=day.slice(0,7)+'-01',to=new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).toISOString().slice(0,10);
  const report=[];
  for(const width of [1440,1024,390,320]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<=390?844:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(String(e.message||e).slice(0,200)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
    const {user}=await checked(logged);assert(user.workspace_actions.includes('calendar.read'));
    await page.locator('#workspace').waitFor();await ready(page);
    const content=page.locator('#content'),nav=page.locator('#nav [data-action="calendar.read"]');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    await openSection(nav);
    const [initial]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar'}),nav.click()]);await checked(initial);
    await content.locator('[data-calendar-view=month]').waitFor();await ready(page);
    await field(content,'month').fill(day.slice(0,7));
    const [opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),content.getByRole('button',{name:'Обновить',exact:true}).click()]);
    const view=await checked(opened);await ready(page);
    const rows=view.items.filter(x=>x.date===day);assert.equal(rows.length,5);
    assert.deepEqual(new Set(rows.map(x=>x.route?.id)),new Set(ids));assert(rows.every(x=>x.route?.type==='task'));
    assert(!view.items.some(x=>x.route?.id===foreignId));
    assert.equal((await qaRead(ctx.request,origin+'/api/lc81/tasks/detail?id='+encodeURIComponent(foreignId))).status(),404);
    const cell=content.locator('button[data-calendar-day="'+day+'"]');await cell.waitFor();assert.equal(await cell.count(),1);
    assert.equal(await cell.getAttribute('data-count'),'5');
    assert.deepEqual(await cell.locator('.ux-cal-event').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),rows.slice(0,2).map(x=>x.key));
    assert.equal(await cell.locator('.ux-cal-extra').textContent(),'Ещё 3');
    const scope=field(content,'calendar_scope');
    const selectScope=async value=>{const [r]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),scope.selectOption(value)]);await checked(r);await ready(page);};
    assert(rows.every(x=>x.calendar_filter.mine));
    await selectScope('service');await cell.waitFor();assert.equal(await cell.getAttribute('data-count'),'0');
    await selectScope('mine');await cell.waitFor();assert.equal(await cell.getAttribute('data-count'),'5');
    const kind=field(content,'calendar_type');const [filtered]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),kind.selectOption(rows[0].type)]);await checked(filtered);await ready(page);
    assert.equal(await cell.getAttribute('data-count'),'5');
    assert.equal(await cell.locator('.ux-cal-event').first().isVisible(),width>390);
    if(width<=390){assert(await cell.locator('.ux-cal-count').isVisible());assert.equal(await cell.locator('.ux-cal-count').textContent(),'5')}
    await cell.click();assert.equal(await cell.getAttribute('aria-pressed'),'true');
    const agenda=content.locator('[data-calendar-agenda]');assert.equal(await agenda.getAttribute('data-calendar-day'),day);
    const keys=()=>agenda.locator('tr[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey));
    assert.deepEqual(await keys(),rows.map(x=>x.key));assert.equal(await agenda.locator('tr[data-calendar-key]').count(),5);
    await cell.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux6-calendar-5plus1-'+width+'.png'),animations:'disabled'});
    await agenda.screenshot({path:path.join(dir,'ux6-calendar-agenda-'+width+'.png'),animations:'disabled'});
    // Follow a record hidden behind the desktop "Ещё 3", not the first badge.
    const event=rows[4],row=agenda.locator('tr[data-calendar-key="'+event.key+'"]');
    const [fresh,detail]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),wait(page,'tasks/detail','GET',{id:event.route.id}),row.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
    assert((await checked(fresh)).items.some(x=>x.key===event.key&&x.route?.id===event.route.id));
    const d=await checked(detail);assert.equal(d.id,event.route.id);assert.equal(d.title,event.title);
    const record=content.locator('[data-lc9-linked-record]');await record.getByRole('heading',{name:event.title,exact:true}).waitFor();await ready(page);
    await record.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux6-calendar-record-'+width+'.png'),animations:'disabled'});
    const [returned]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from,to}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
    const after=await checked(returned);await ready(page);await content.locator('button[data-calendar-day="'+day+'"][aria-pressed="true"]').waitFor();
    assert.equal(await agenda.getAttribute('data-calendar-day'),day);assert.deepEqual(await keys(),rows.map(x=>x.key));
    assert.deepEqual(after.items.filter(x=>x.date===day).map(x=>x.key),rows.map(x=>x.key));
    assert.equal(await content.locator('[data-lc9-linked-record]').count(),0);
    assert(await cell.evaluate(n=>n===document.activeElement),'Calendar day focus must be restored');
    assert.equal(await scope.inputValue(),'mine');assert.equal(await kind.inputValue(),rows[0].type);
    assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));assert.deepEqual(errors,[]);
    await cell.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux6-calendar-return-'+width+'.png'),animations:'disabled'});
    report.push({width,day,visible:5,foreignDenied:true,openedHiddenRecord:true,returnedToDay:true});
    console.log('LC9_UX6_CALENDAR_EXACT_FIVE_PLUS_FOREIGN_RETURN_OK',width);
   }finally{await ctx.close()}
  }
  return report;
 }
 // Close by the real UI confirmation, never dismiss it implicitly or retry
 // a failed click. Exercise the access mask without altering any session result.
 async function closeUx6Editor(page,host,{accept=true,masked=false}={}){
  const button=host.getByRole('button',{name:'Закрыть редактор',exact:true});
  if(!masked)await ready(page);
  assert(await button.isVisible());assert(await button.isEnabled());
  page.removeAllListeners('dialog');
  try{
   const confirmation=page.waitForEvent('dialog').then(async dialog=>{
    const type=dialog.type(),message=dialog.message();
    const expected=type==='confirm'&&message==='Закрыть рабочую копию без сохранения в каталог?';
    if(expected&&accept)await dialog.accept();else await dialog.dismiss();
    assert(expected,'Expected the ordinary local draft confirmation, received '+type+': '+message);
   });
   await Promise.all([confirmation,button.click()]);
   await host.waitFor({state:accept?'detached':'attached'});
  }finally{page.on('dialog',d=>d.dismiss())}
  if(!masked)await ready(page);
 }
 async function inspectUx6MaskedClose(page,host,frame){
  // Hold a genuine session request at the transport, not a mocked result.
  // Emit the same focus event as returning from an iframe to the parent.
  // This isolates the race deterministically without changing credentials.
  await ready(page);
  let release;const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/api/lc81/session',async route=>{await gate;await route.continue()},{times:1});
  try{
   const requested=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/lc81/session'&&r.method()==='GET');
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await requested;
   // If a periodic probe supplied the held request, focus still masks it.
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await page.locator('html.lc81-access-check').waitFor();
   assert.equal(await frame.isVisible(),false);
   assert.equal(await host.locator('.lc81-library-preview').isVisible(),false);
   assert.equal(await host.locator('.editor-host-note').isVisible(),false);
   assert.equal(await host.locator('.editor-host-bar strong').isVisible(),false);
   assert.equal(await page.locator('#workspace').isVisible(),false);
   await closeUx6Editor(page,host,{accept:false,masked:true});
   assert.equal(await host.count(),1);assert.equal(await frame.isVisible(),false);
   await closeUx6Editor(page,host,{accept:true,masked:true});
   assert.equal(await host.count(),0);assert.equal(await page.locator('#workspace').isVisible(),false);
   console.log('LC9_UX6_LOCAL_CLOSE_WITH_ACCESS_MASK_CONFIRM_CANCEL_OK');
  }finally{release()}
  await ready(page);
 }
 // UX-6 annual checkpoint: use the real, already confirmed monthly sheet.
 // Verify two distinct row/column selections, not just class counts.
 // UX-7: real combined annual accounts; no fabricated role/grant switch.
 // UX-7: one exact recurrence -> original audit -> existing corrective
 // action -> actual verified subsequent audit, through ordinary controls.
 // The fixture is fixed by server-issued identities, not labels or guesses.
 async function inspectUx7RepeatChain({login,password,scope,versionId,repeat,evidence,initial,task,subsequent,criterionId},dir){
  const results=[],source=evidence.items.find(x=>x.route?.type==='audit'&&x.route.id===initial.id);
  assert(source&&source.criterion_id===criterionId);
  const initialQuestion=initial.questions.find(q=>q.id===criterionId),laterQuestion=subsequent.questions.find(q=>q.id===criterionId);
  assert.equal(initialQuestion.response,'no');assert.equal(laterQuestion.response,'yes');
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({login,password,width},async({page,content,go})=>{
    const writes=[];
    page.on('request',r=>{if(r.method()==='POST'&&/\/(?:tasks\/(?:create|change|implement)|quality\/(?:planned-audit\/(?:draft|submit)|void))$/.test(new URL(r.url()).pathname))writes.push(new URL(r.url()).pathname)});
    const snap=async(locator,step)=>{
     await locator.scrollIntoViewIfNeeded();await ready(page);
     await page.screenshot({path:path.join(dir,'ux7-repeat-'+step+'-'+width+'.png'),animations:'disabled'});
    };
    await go('analytics.read','center/view',{kind:'analytics.read'});
    const filters=content.locator('.ux-analysis-scope');await filters.waitFor();
    await field(filters,'unit_id').selectOption(scope.unit_id);
    await field(filters,'from').fill(scope.from);await field(filters,'to').fill(scope.to);
    const [filtered]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read',...scope}),filters.getByRole('button',{name:'Обновить',exact:true}).click()]);
    const analysis=await checked(filtered);await ready(page);assert.deepEqual(analysis.scope,scope);
    const group=analysis.audit_insights.groups.find(x=>x.version_id===versionId);assert(group?.availability==='available');
    const chart=content.locator('[data-ux-audit-analytics]'),tab=chart.locator('button[data-version="'+versionId+'"]');
    assert.equal(await tab.innerText(),'Аудит первого уровня · версия '+group.version);
    if(await tab.getAttribute('aria-pressed')!=='true')await tab.click();
    await ready(page);
    const row=group.repeated.find(x=>x.id===repeat.id);assert.deepEqual(row,repeat);assert(row.fact_count>=2);
    const repeatControl=chart.locator('button[data-ux-insight-id="'+row.id+'"]');
    assert.equal(await repeatControl.count(),1);assert.equal(await repeatControl.getAttribute('data-count'),String(evidence.total));
    await snap(repeatControl,'recurrence');
    const query={kind:'analytics.read',...scope,id:row.id};
    const [loaded]=await Promise.all([wait(page,'center/evidence','GET',query),repeatControl.click()]);
    assert.deepEqual(await checked(loaded),evidence);await ready(page);
    const list=content.locator('[data-ux-insight-evidence="'+row.id+'"]');await list.waitFor();
    assert.equal(evidence.source,'auditRegistry → summarizeAudits');
    assert(evidence.items.every(x=>x.state==='final'));
    assert.equal(await list.getByText('Реестр аудитов · расчёт по критериям',{exact:false}).count(),1);
    assert.deepEqual(await list.locator('td[data-label="Состояние"]').allTextContents(),evidence.items.map(()=> 'Зарегистрировано'));
    assert(!(await list.innerText()).includes('auditRegistry'));
    assert(!(await list.innerText()).includes('summarizeAudits'));
    if(evidence.definition===evidence.rules)assert.equal(await list.getByText(evidence.definition,{exact:true}).count(),1);
    const sourceControl=list.locator('button[data-ux-source-key="'+source.key+'"]');
    assert.equal(await sourceControl.count(),1);assert.equal(await sourceControl.innerText(),'Открыть аудит');
    await snap(sourceControl,'evidence');
    const [refreshed,opened]=await Promise.all([wait(page,'center/evidence','GET',query),wait(page,'quality/detail','GET',{kind:'audit',id:initial.id}),sourceControl.click()]);
    assert.deepEqual(await checked(refreshed),evidence);assert.deepEqual(await checked(opened),initial);await ready(page);
    const record=content.locator('[data-lc9-linked-record]');await record.waitFor();
    const originCard=record.getByRole('heading',{name:'Аудит · '+initial.mentor,exact:true}).locator('xpath=..');
    await originCard.waitFor();assert.equal(initial.related_tasks.filter(x=>x.id===task.id&&x.relation==='source'&&x.state==='verified').length,1);
    const related=originCard.getByRole('heading',{name:'Связанные мероприятия',exact:true}).locator('xpath=..');
    const taskRow=related.locator('tbody tr').filter({has:page.getByText(task.title,{exact:true})});assert.equal(await taskRow.count(),1);
    assert.equal(await taskRow.getByText('Исходное отклонение',{exact:true}).count(),1);
    await snap(taskRow,'original-audit');
    const [taskOpened]=await Promise.all([wait(page,'tasks/detail','GET',{id:task.id}),taskRow.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
    const actualTask=await checked(taskOpened);assert.deepEqual(actualTask,task);await ready(page);
    assert.equal(actualTask.state,'verified');assert.deepEqual(actualTask.source_link,{type:'audit',id:initial.id});
    const taskCard=record.getByRole('heading',{name:task.title,exact:true}).locator('xpath=..');await taskCard.waitFor();
    const verified=actualTask.verification.filter(x=>x.outcome==='effective'&&x.evidence_link?.type==='audit'&&x.evidence_link.id===subsequent.id);assert.equal(verified.length,1);
    const verificationRow=taskCard.locator('tbody tr').filter({has:page.getByRole('button',{name:'Открыть повторный аудит',exact:true})}).filter({has:page.locator('time[datetime="'+verified[0].checked_at+'"]')});
    assert.equal(await verificationRow.count(),1);assert.equal(await verificationRow.getByText('Эффект подтверждён',{exact:true}).count(),1);
    const time=verificationRow.locator('time.lc9-verification-time');
    assert.equal(actualTask.verification_time_zone,'Asia/Novokuznetsk');
    assert.equal(verified[0].checked_at_local,'05.11.2026 09:00');
    assert.equal(await time.getAttribute('datetime'),verified[0].checked_at);
    assert.equal(await time.innerText(),'05.11.2026 09:00');
    const party=taskCard.locator('[data-task-participants]');
    assert.equal(actualTask.same_participant,true);assert.deepEqual(await party.locator('p').allTextContents(),['Ответственный / сотрудник: '+task.owner]);
    const twins=await page.evaluate(async()=>{const {taskPartyLabels}=await import('/training-ui.js');return taskPartyLabels({owner:'Учебный Тёзка',subject:'Учебный Тёзка',same_participant:false})});
    assert.deepEqual(twins,['Ответственный: Учебный Тёзка','Сотрудник: Учебный Тёзка']);
    await time.scrollIntoViewIfNeeded();
    assert(await time.evaluate(n=>{const r=document.createRange();r.selectNodeContents(n);const a=[...r.getClientRects()],cell=n.closest('td').getBoundingClientRect();return a.length===1&&a[0].width>0&&a[0].left>=cell.left-1&&a[0].right<=cell.right+1&&a[0].right<=innerWidth+1}),'Verification time must fit as one line in the actual cell');
    await snap(verificationRow,'corrective-action');
    await snap(time,'verification-time');
    console.log('LC9_UX7F_TASK_DATE_PARTICIPANTS_OK',width);
    const [auditOpened]=await Promise.all([wait(page,'quality/detail','GET',{kind:'audit',id:subsequent.id}),verificationRow.getByRole('button',{name:'Открыть повторный аудит',exact:true}).click()]);
    const after=await checked(auditOpened);assert.deepEqual(after,subsequent);assert.equal(after.state,'final');await ready(page);
    const followup=taskCard.getByRole('heading',{name:'Аудит · '+subsequent.mentor,exact:true}).locator('xpath=..');await followup.waitFor();
    assert.equal(after.related_tasks.filter(x=>x.id===task.id&&x.relation==='verification').length,1);
    const questionRow=followup.locator('tbody tr').filter({has:page.getByText(laterQuestion.question,{exact:true})});
    assert.equal(await questionRow.count(),1);assert.equal(await questionRow.getByText('Выполнено',{exact:true}).count(),1);
    await snap(questionRow,'subsequent-audit');
    const [returned]=await Promise.all([wait(page,'center/evidence','GET',query),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
    assert.deepEqual(await checked(returned),evidence);await ready(page);
    await list.waitFor();assert.equal(await record.count(),0);assert.equal(await sourceControl.count(),1);assert.deepEqual(writes,[]);
    const still=await checked(await qaRead(page.request,origin+'/api/lc81/tasks/detail?id='+encodeURIComponent(task.id)));assert.deepEqual(still,task);
    await snap(sourceControl,'returned');
    results.push({width,negativeFacts:row.fact_count,sourceResponse:'no',outcome:'effective',subsequentResponse:'yes',returned:true,unchanged:true});
    console.log('LC9_UX7_REPEAT_DEVIATION_CORRECTION_VERIFIED_AUDIT_OK',width,row.fact_count);
   });
  }
  return results;
 }
 async function inspectUx7CombinedAccounts(cases,dir){
  const results=[];
  for(const width of [1440,1024,390,320])for(const x of cases){
   await withLibraryProfile({...x,width},async({page,content,go,user:u})=>{
    const nav=page.locator('#nav'),profileCodes=u.lc9_navigation.profiles.map(p=>p.code);
    for(const role of x.profiles)assert(profileCodes.includes('LC81_TWI_'+role),x.login+' '+role);
    const keys=await nav.locator('[data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action));
    assert.equal(new Set(keys).size,keys.length);assert(keys.every(k=>u.workspace_actions.includes(k)));
    const layout=new Map([...(u.lc9_navigation.menu||[]),...(u.lc9_menu||[])].map(m=>[m.action,m]));
    assert(keys.every(k=>layout.get(k)?.place!=='hidden'));
    assert.equal(await nav.locator('details[data-group]').count(),0);
    assert.equal(await nav.locator('[aria-current="page"]').getAttribute('data-action'),u.lc9_navigation.start);
    assert(keys.includes('plan.read')&&keys.includes('calendar.read')&&keys.includes('sop.read_effective'));
    assert(!keys.includes('audit.history.read'));
    assert(!u.permissions.includes('sop.approval.director')&&!u.permissions.includes('sop.approval.publish'));
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    assert(!(await nav.innerText()).match(/Стажировка|Наставничество/i));
    const tag=x.login.replace('demo.','')+'-'+width;
    await page.screenshot({path:path.join(dir,'ux7-combined-menu-'+tag+'.png'),animations:'disabled'});
    const plan=await go('plan.read','calendar/view',{mode:'plan'});
    assert.equal(plan.mode,'plan');assert.equal(await nav.locator('[data-action="plan.read"][aria-current="page"]').count(),1);
    await content.locator('.lcux-plan').waitFor();
    assert(plan.training_roles?.learning);
    if(x.profiles.includes('INSTRUCTOR'))assert(plan.training_roles.teaching);
    await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(dir,'ux7-combined-plan-'+tag+'.png'),animations:'disabled'});
    const cal=await go('calendar.read','calendar/view',{mode:'calendar'});assert.equal(cal.mode,'calendar');
    await content.locator('[data-calendar-view="month"]').waitFor();await ready(page);
    await go('plan.read','calendar/view',{mode:'plan'});await content.locator('.lcux-plan').waitFor();
    assert.equal(await nav.locator('[data-action="plan.read"][aria-current="page"]').count(),1);
    results.push({width,profiles:x.profiles,menu:keys.length,plan:true,calendar:true,returned:true});
    console.log('LC9_UX7_COMBINED_NATIVE_MENU_PLAN_CALENDAR_OK',tag);
   });
  }
  return results;
 }
 async function inspectUx6AnnualMatrix({login,password,unitId,month,view},dir){
  assert(view.roster.length>=2&&view.columns.length>=2&&view.monthly===month&&!view.view.filtered);
  const results=[];
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({login,password,width},async({page,content,go,valueRow})=>{
    await go('matrix.read','resources',{action:'matrix.read'});
    const [index]=await Promise.all([wait(page,'matrix/periods'),content.getByRole('button',{name:'Месячные периоды матриц',exact:true}).click()]);
    const list=await checked(index);await ready(page);
    assert.equal(list.current_month,month);assert(list.units.some(x=>x.id===unitId&&x.current?.state==='active'));
    const row=await valueRow('Подразделение',view.unit);
    const [period,opened]=await Promise.all([wait(page,'matrix/periods','GET',{unit_id:unitId,month}),wait(page,'matrix/detail','GET',{id:view.id}),row.locator('td[data-label="'+month+'"]').getByRole('button',{name:'Подтверждён',exact:true}).click()]);
    assert.equal((await checked(period)).period.matrix_id,view.id);
    const actual=await checked(opened);assert.equal(actual.id,view.id);assert.equal(actual.monthly,month);assert(!actual.view.filtered);
    assert.deepEqual(actual.roster,view.roster);assert.deepEqual(actual.columns,view.columns);assert.deepEqual(actual.cells,view.cells);
    const sheet=content.locator('[data-matrix-sheet="full"]');await sheet.waitFor();await ready(page);
    assert.equal(await sheet.locator('tbody tr').count(),view.roster.length+4);
    const controls=sheet.locator('[data-ux-matrix-cell]');
    assert.equal(await controls.count(),view.roster.length*view.columns.length);
    const values=()=>controls.evaluateAll(xs=>xs.map(n=>[n.dataset.uxMatrixCell,n.textContent.trim(),n.getAttribute('data-level'),n.getAttribute('data-gap')]));
    const before=await values();
    const cell=(i,j)=>sheet.locator('[data-ux-matrix-cell="'+i+':'+j+'"]');
    const verify=async(i,j)=>{
     const p=view.roster[i],k=view.columns[j],x=view.cells[i][j],selected=cell(i,j);
     assert.equal(await selected.getAttribute('aria-pressed'),'true');
     assert.equal(await controls.and(sheet.locator('[aria-pressed="true"]')).count(),1);
     assert.equal(await sheet.locator('.ux-axis').count(),2);
     const name=sheet.locator('tbody tr').nth(i).locator('td').nth(1),header=sheet.locator('.lc9-matrix-columns th').nth(j+3);
     assert(await name.evaluate(n=>n.classList.contains('ux-axis')));
     assert(await header.evaluate(n=>n.classList.contains('ux-axis')));
     assert.equal((await name.innerText()).trim(),p.name+(p.instructor?' · И':''));
     assert.equal((await header.innerText()).trim(),k.title+(k.revision_no?' · ред. '+k.revision_no:''));
     assert.equal((await selected.innerText()).trim(),matrixCellText(x));
     const status=p.name+' · '+k.title+' · '+(x.applicability==='exclude'?'Не применяется':x.actual===null||x.actual===undefined?'Не оценено':'Факт '+x.actual)+' · Цель '+(x.target_level??'не задана');
     assert.equal(await content.locator('.ux-matrix-status').innerText(),status);
     assert.deepEqual(await values(),before,'Axis selection must not change matrix values or level/gap attributes');
    };
    // Element screenshots may scroll a sticky worksheet underneath the
    // corporate sticky page header. Settle the actual viewport below it
    // first, then verify the visible and hit-tested identity and skill.
    async function captureAxes(i,j,filename){
     await sheet.evaluate(n=>{
      const header=document.querySelector('.corp-header');
      // Desktop header is sticky, mobile header is static and may already
      // have a negative bottom. Do not scroll the sheet above the viewport.
      const top=Math.max(0,header?.getBoundingClientRect().bottom??0)+6;
      window.scrollBy(0,n.getBoundingClientRect().top-top);
     });
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     const paint=await sheet.evaluate((n,{i,j})=>{
      const r=n.getBoundingClientRect(),header=document.querySelector('.corp-header'),top=Math.max(r.top,header?.getBoundingClientRect().bottom??0,0),bottom=Math.min(r.bottom,innerHeight);
      const table=n.querySelector('table'),rows=table.tBodies[0].rows,head=table.querySelector('.lc9-matrix-columns');
      const pin=rows[i].cells[1],skill=head.cells[j+3],pinRight=pin.getBoundingClientRect().right;
      const hit=(cell,left=r.left)=>{const a=cell.getBoundingClientRect(),l=Math.max(a.left,left,r.left,0),rr=Math.min(a.right,r.right,innerWidth),tt=Math.max(a.top,top),bb=Math.min(a.bottom,bottom);if(rr-l<2||bb-tt<2)return false;const e=document.elementFromPoint((l+rr)/2,(tt+bb)/2);return e?.closest('td,th')===cell};
      return {clearOfHeader:r.top>=Math.max(0,header?.getBoundingClientRect().bottom??0)-1,identity:hit(pin),firstTwo:[hit(rows[0].cells[1]),hit(rows[1].cells[1])],skill:hit(skill,pinRight),cell:hit(rows[i].cells[j+3],pinRight),scrollLeft:n.scrollLeft,scrollTop:n.scrollTop,viewportTop:r.top};
     },{i,j});
     // Save the genuine viewport before the assertion as failure evidence.
     await page.screenshot({path:path.join(dir,filename.replace('.png','-viewport.png')),animations:'disabled'});
     assert(paint.clearOfHeader&&paint.identity&&paint.firstTwo.every(Boolean)&&paint.skill&&paint.cell,'Matrix sticky axes and selected cell must be visible and topmost: '+JSON.stringify(paint));
     await sheet.screenshot({path:path.join(dir,filename),animations:'disabled'});
    }
    const first=cell(1,1),second=cell(0,0);
    await first.scrollIntoViewIfNeeded();await first.focus();
    await verify(1,1);assert(await first.evaluate(n=>n===document.activeElement));
    await captureAxes(1,1,'ux6-annual-matrix-axis-first-'+width+'.png');
    await ready(page);await second.scrollIntoViewIfNeeded();await second.click();await ready(page);
    await verify(0,0);assert.equal(await first.getAttribute('aria-pressed'),'false');
    await captureAxes(0,0,'ux6-annual-matrix-axis-second-'+width+'.png');
    results.push({width,rows:view.roster.length,columns:view.columns.length,first:[1,1],second:[0,0],unchanged:true});
    console.log('LC9_UX6_ANNUAL_MATRIX_EXACT_AXES_OK',width,view.roster.length,view.columns.length);
   });
  }
  return results;
 }
 // UX-6 annual checkpoint: one exact native scheduled audit with a real
 // persisted incomplete draft. Check all twenty criteria and both answers.
 // The jump is presentation-only; never fill the missing criterion or submit.
 async function inspectUx6AnnualAudit({login,password,options,missing},dir){
  const results=[],draft=options.draft.audit;
  assert.equal(options.method.criteria.length,20);
  assert.equal(draft.responses.filter(x=>x.value===null).length,1);assert.equal(draft.responses[missing].value,null);
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({login,password,width},async({page,content,go})=>{
    const writes=[];page.on('request',r=>{if(r.method()==='POST'&&/\/quality\/planned-audit\/(?:draft|submit)$/.test(new URL(r.url()).pathname))writes.push(new URL(r.url()).pathname)});
    await go('audit.read','resources',{action:'audit.read'});
    const [listed]=await Promise.all([wait(page,'quality/planned-audits'),content.getByRole('button',{name:'Запланировано',exact:true}).click()]);
    const list=await checked(listed);await ready(page);
    const entry=list.items.find(x=>x.id===options.plan.id);assert(entry?.can_conduct);
    const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Источник"]').filter({has:page.getByText(entry.title,{exact:true})})}).filter({has:page.locator('td[data-label="Срок"]').filter({has:page.getByText(entry.date,{exact:true})})});
    assert.equal(await row.count(),1,'Exact scheduled audit must be uniquely reachable');
    const [opened]=await Promise.all([wait(page,'quality/planned-audit','GET',{id:options.plan.id}),row.getByRole('button',{name:'Провести аудит',exact:true}).click()]);
    const actual=await checked(opened);await ready(page);
    assert.equal(actual.plan.id,options.plan.id);assert.equal(actual.plan.rev,options.plan.rev);assert.equal(actual.draft_revision,options.draft_revision);assert.deepEqual(actual.draft.audit,draft);assert.deepEqual(actual.method.criteria,options.method.criteria);
    const primary='Проверить наблюдения',form=content.locator('form').filter({has:page.getByRole('button',{name:primary,exact:true})});
    await form.waitFor();assert.equal(await form.count(),1);
    const blocks=form.locator('fieldset[data-lc95-audit-question]');assert.equal(await blocks.count(),20);
    for(const [i,q] of actual.method.criteria.entries()){
     const block=blocks.nth(i);
     // A collapsed details section has no rendered innerText. Open the
     // actual section through its summary, including the mobile accordion,
     // and verify that each exact criterion and both options are visible.
     await openSection(block);
     const legend=block.locator('legend');await legend.waitFor({state:'visible'});
     assert.equal(await block.getAttribute('data-lc95-audit-question'),String(i+1));
     assert.equal(await legend.innerText(),q.position+'. '+q.question);
     assert.equal(await block.locator('input[type="radio"]:visible').count(),2);
     assert.deepEqual(await block.locator('input[type="radio"]').evaluateAll(xs=>xs.map(n=>[n.name,n.value,n.closest('label').textContent.trim()])),[['answer_'+i,'1','Выполнено'],['answer_'+i,'0','Не выполнено']]);
     assert.equal(await block.locator('input[type="hidden"][name="note_'+i+'"]').count(),1);
    }
    const marks=()=>form.locator('input[type="radio"]:checked').evaluateAll(xs=>xs.map(n=>[n.name,n.value]));
    const expected=draft.responses.flatMap((x,i)=>x.value===null?[]:[['answer_'+i,String(x.value)]]);
    assert.deepEqual(await marks(),expected);assert.equal(await field(form,'session_id').inputValue(),draft.session_id);assert.equal(await field(form,'observed_on').inputValue(),draft.observed_on);
    assert.equal(await form.getByRole('button',{name:'Исключение',exact:true}).count(),0);
    // The target must start inside a genuinely closed section: following
    // the missing-criterion link must itself reopen it and focus the radio.
    const missingSection=blocks.nth(missing).locator('xpath=ancestor::details[1]');
    assert.equal(await missingSection.count(),1);
    if(await missingSection.evaluate(n=>n.open))await missingSection.locator('summary').click();
    assert.equal(await missingSection.evaluate(n=>n.open),false);
    assert.deepEqual(await marks(),expected);
    await form.getByRole('button',{name:primary,exact:true}).click();
    const issues=content.locator('[data-lc9-audit-review] .ux-issues');await issues.waitFor();await ready(page);
    assert.equal(await issues.getAttribute('data-missing-count'),'1');assert.deepEqual(await issues.locator('ul button').allTextContents(),['К критерию '+(missing+1)]);
    assert(await issues.evaluate(n=>n===document.activeElement));assert.equal(await content.getByRole('button',{name:'Подтвердить регистрацию',exact:true}).count(),0);assert.equal(await field(form,'feedback').isVisible(),false);
    await issues.screenshot({path:path.join(dir,'ux6-annual-audit-missing-'+width+'.png'),animations:'disabled'});
    assert.equal(await missingSection.evaluate(n=>n.open),false);
    await issues.getByRole('button',{name:'К критерию '+(missing+1),exact:true}).click();
    const target=blocks.nth(missing).locator('input[type="radio"][value="1"]:focus');await target.waitFor({state:'visible'});await ready(page);
    assert.equal(await target.count(),1);assert(await target.evaluate(n=>n===document.activeElement&&n.closest('details').open));
    assert.deepEqual(await marks(),expected);assert.equal(await blocks.nth(missing).locator('input:checked').count(),0);assert.deepEqual(writes,[]);
    await blocks.nth(missing).screenshot({path:path.join(dir,'ux6-annual-audit-target-'+width+'.png'),animations:'disabled'});
    results.push({width,criteria:20,answersPerCriterion:2,missing:missing+1,previousMarksUnchanged:true,submitted:false});
    console.log('LC9_UX6_ANNUAL_AUDIT_EXACT_MISSING_CRITERION_OK',width,missing+1);
   });
  }
  return results;
 }
 // UX-6: real issue controls, the protected isolated editor and persistent
 // source-step identities, before and after the normal reorder/save operation.
 async function inspectUx6SopFields({login,password,doc,code,stepId,goodId},dir){
  const fields=['action','key_points','reason','duration','photo'],results=[];
  let current=doc;
  const phase=async(width,position,saveMode)=>{
   await withLibraryProfile({login,password,width},async session=>{
    const {page,content}=session,{row}=await openAuthorSop({...session,doc:current,code});
    const [opened]=await Promise.all([wait(page,'sop-approval/detail','GET',{id:current.revision_id}),row.getByRole('button',{name:'Согласование СОП',exact:true}).click()]);
    let detail=await checked(opened);
    const issues=content.locator('.ux-issues[aria-label="Что исправить в шагах СОП"]');
    const verify=async(pos)=>{
     await issues.waitFor();assert(detail.can_submit);assert.equal(detail.document_rev,current.rev);
     assert.deepEqual(detail.step_issues.map(x=>[x.step_id,x.position,x.field]),fields.map(f=>[String(stepId),pos,f]));
     assert.equal(await issues.locator('[data-sop-issue-field]').count(),5);
     assert.deepEqual(await issues.locator('[data-sop-issue-step]').evaluateAll(xs=>xs.map(n=>[n.dataset.sopIssueStep,n.dataset.sopIssueField])),fields.map(f=>[String(stepId),f]));
     assert(await content.getByRole('button',{name:'Отправить на согласование',exact:true}).isDisabled());
    };
    await verify(position);
    await issues.screenshot({path:path.join(dir,'ux6-sop-issues-'+position+'-'+width+'.png'),animations:'disabled'});
    for(const f of fields){
     const control=issues.locator('[data-sop-issue-step="'+stepId+'"][data-sop-issue-field="'+f+'"]');
     assert.equal(await control.count(),1);assert((await control.getAttribute('aria-label')).startsWith('Шаг '+position+':'));
     const [checkedDetail,openedEditor]=await Promise.all([wait(page,'sop-approval/detail','GET',{id:current.revision_id}),wait(page,'library/open','POST'),control.click()]);
     assert.equal((await checked(checkedDetail)).document_rev,current.rev);
     const source=await checked(openedEditor);
     assert.equal(source.context.command,'save');assert.equal(source.context.id,current.id);assert.equal(source.context.revision_id,current.revision_id);assert.equal(source.expected_revision,current.rev);
     const raw=JSON.parse(source.text);assert.equal(raw.constructor.steps[position-1].id,stepId);
     assert.equal(raw.constructor.steps.find(x=>x.id===goodId).hasPhoto,true);
     assert.equal(raw.constructor.steps.find(x=>x.id===stepId).hasPhoto,false);
     const host=page.locator('#lc81-library-host'),frame=host.locator('#lc81-editor-frame');await frame.waitFor();
     assert.equal(await frame.getAttribute('sandbox'),'allow-scripts allow-modals');
     const editor=await (await frame.elementHandle()).contentFrame();assert(editor);
     // The focus message may arrive before the normal "ready" status can be
     // observed. Wait for the actual focused field, not a transient string.
     const id=String(stepId),selector=f==='key_points'?'[data-km="'+id+'"],[data-add-km="'+id+'"]':f==='photo'?'[data-photo="'+id+'"]':'[data-step-field="'+f+'"][data-id="'+id+'"]';
     // Use browser-native selector polling. Frame.waitForFunction compiles
     // a string through eval and is forbidden by the editor's deliberate CSP.
     // Neither focus nor any application state is set by the test.
     const card=editor.locator('.step-card').filter({has:editor.locator('[data-step-field="action"][data-id="'+id+'"]')});
     const focused=card.locator(':is('+selector+'):focus');
     await focused.waitFor({state:'visible',timeout:40000});
     assert.equal(await card.count(),1);
     assert.equal(await focused.count(),1);
     assert(await focused.evaluate((node,{selector,id})=>node===document.activeElement&&node.matches(selector)&&!!node.closest('.step-card')?.querySelector('[data-step-field="action"][data-id="'+id+'"]'),{selector,id}),'Expected actual focus on the exact step and field');
     assert.equal(await editor.evaluate(()=>window.origin),'null');
     assert.deepEqual(await editor.locator('#stepsContainer [data-step-field="action"]').evaluateAll(xs=>xs.map(n=>Number(n.dataset.id))),position===2?[goodId,stepId]:[stepId,goodId]);
     await page.screenshot({path:path.join(dir,'ux6-sop-field-'+position+'-'+f+'-'+width+'.png'),animations:'disabled'});
     console.log('LC9_UX6_SOP_EXACT_FIELD_FOCUS_OK',width,position,f);
     // On the last exact issue, use the actual editor controls. Preserve the
     // five missing fields deliberately; this is a draft, never a submission.
     if(f==='photo'&&saveMode){
      if(saveMode==='reorder'){
       const up=editor.locator('[data-stage39="up"][data-id="'+stepId+'"]');assert(await up.isEnabled());await up.click();
       assert.deepEqual(await editor.locator('#stepsContainer [data-step-field="action"]').evaluateAll(xs=>xs.map(n=>Number(n.dataset.id))),[stepId,goodId]);
      }
      await editor.locator('#lc-editor-send').click();
      const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
      const [saved,reloaded]=await Promise.all([wait(page,'library/save','POST'),wait(page,'sop-approval/detail','GET',{id:current.revision_id}),preview.getByRole('button',{name:'Сохранить изменения черновика',exact:true}).click()]);
      const sent=saved.request().postDataJSON();assert.equal(sent.expected_revision,current.rev);assert.equal(sent.context.revision_id,current.revision_id);
      const next=JSON.parse(sent.text);assert.deepEqual(next.constructor.steps.map(x=>x.id),[stepId,goodId]);
      const bad=next.constructor.steps[0];assert.equal(bad.action.trim(),'');assert(!bad.keyMoments.some(x=>x.trim()));assert.equal(bad.reason.trim(),'');assert.equal(bad.durationSeconds,0);assert.equal(bad.hasPhoto,false);assert(next.photoAssets[String(goodId)]);
      const result=await checked(saved);assert.equal(result.id,current.id);assert.equal(result.revision_id,current.revision_id);assert.equal(result.rev,current.rev+1);assert.equal(result.state,'draft');
      current=result;detail=await checked(reloaded);await host.waitFor({state:'detached'});await ready(page);await verify(1);
     }else{
      if(position===2&&f==='action')await inspectUx6MaskedClose(page,host,frame);
      else await closeUx6Editor(page,host);
      console.log('LC9_UX6_SOP_FIELD_EDITOR_CLOSE_OK',width,position,f);
     }
    }
    results.push({width,position,fields:[...fields],save:saveMode||null});
    console.log('LC9_UX6_SOP_FIVE_EXACT_FIELDS_OK',width,position,saveMode||'reopen');
   });
  };
  await phase(1440,2,'reorder');
  await phase(390,1,'resave');
  await phase(1440,1,null);
  assert.equal(current.rev,doc.rev+2);
  return {checks:results,revision_increment:2};
 }
 // Native recipient forms reconcile option values and visible labels against
 // the exact API choices; actual transfer is on the isolated fixture only.
 async function inspectUx6RecipientForms({creator,transfer,ownerId,foreignId,outsiderId,taskId,day},dir){
  const selectRows=select=>select.locator('option').evaluateAll(xs=>xs.filter(n=>n.value).map(n=>[n.value,n.textContent.trim()]));
  const expected=xs=>xs.map(x=>[x.id,x.label||x.name]);
  await withLibraryProfile({...creator,width:1440},async({page,content,go})=>{
   await go('task.read','resources',{action:'task.read'});
   const [options]=await Promise.all([wait(page,'tasks/options','POST'),content.getByRole('button',{name:'Поставить задачу',exact:true}).click()]);
   const d=await checked(options),form=content.locator('form').filter({has:page.locator('[name=owner_id]')});await form.waitFor();
   const select=field(form,'owner_id');assert.deepEqual(await selectRows(select),expected(d.owners));
   assert(d.owners.some(x=>x.id===ownerId)&&d.owners.some(x=>x.id===foreignId));assert(!d.owners.some(x=>x.id===outsiderId));
   await select.selectOption(ownerId);
   assert.equal(await form.locator('[data-recipient-caption="owner_id"]').textContent(),d.owners.find(x=>x.id===ownerId).label||d.owners.find(x=>x.id===ownerId).name);
   await form.screenshot({path:path.join(dir,'ux6-recipient-create-1440.png'),animations:'disabled'});
   const [review]=await Promise.all([wait(page,'tasks/options','POST'),form.getByText('Назначить отдельную приёмку результата',{exact:true}).click()]);
   const rd=await checked(review);assert.deepEqual(review.request().postDataJSON(),{source:null,owner_id:ownerId});
   const reviewer=field(form,'reviewer_id');assert(rd.reviewers.length>0);
   await form.locator('select[name="reviewer_id"]:enabled').waitFor({state:'visible'});
   await reviewer.locator('option[value]:not([value=""])').first().waitFor({state:'attached'});
   assert.deepEqual(await selectRows(reviewer),expected(rd.reviewers));assert(!rd.reviewers.some(x=>x.id===ownerId||x.id===outsiderId));
   await form.screenshot({path:path.join(dir,'ux6-recipient-reviewer-1440.png'),animations:'disabled'});
  });
  const result=await withLibraryProfile({...transfer,width:390},async({page,content,go})=>{
   let view=await go('calendar.read','calendar/view',{mode:'calendar'});
   if(view.from!==day.slice(0,7)+'-01'){
    await field(content,'month').fill(day.slice(0,7));
    const [r]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar',from:day.slice(0,7)+'-01'}),content.getByRole('button',{name:'Обновить',exact:true}).click()]);view=await checked(r);await ready(page);
   }
   const event=view.items.find(x=>x.route?.type==='task'&&x.route.id===taskId);assert(event);assert.equal(event.date,day);
   await content.locator('button[data-calendar-day="'+day+'"]').click();
   const row=content.locator('[data-calendar-agenda] tr[data-calendar-key="'+event.key+'"]');
   const [opened]=await Promise.all([wait(page,'tasks/detail','GET',{id:taskId}),row.getByRole('button',{name:'Открыть мероприятие',exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.id,taskId);assert(d.cap.handoff);
   const record=content.locator('[data-lc9-linked-record]');await record.getByText('Передать другому исполнителю',{exact:true}).click();
   const form=record.locator('form').filter({has:page.locator('[name=owner_id]')});await form.waitFor();
   const select=field(form,'owner_id');assert.deepEqual(await selectRows(select),expected(d.handoff));
   assert(d.handoff.some(x=>x.id===foreignId));assert(!d.handoff.some(x=>x.id===ownerId||x.id===outsiderId));
   await select.selectOption(foreignId);
   const fullCaption=form.locator('[data-recipient-caption="owner_id"]');
   await fullCaption.waitFor({state:'visible'});
   assert.equal(await fullCaption.innerText(),d.handoff.find(x=>x.id===foreignId).label||d.handoff.find(x=>x.id===foreignId).name);
   assert(await fullCaption.evaluate(n=>n.scrollWidth<=n.clientWidth+1&&getComputedStyle(n).whiteSpace==='normal'));
   await field(form,'reason').fill('UX-6 QA: проверка точной передачи');await field(form,'confirmed').check();
   await form.screenshot({path:path.join(dir,'ux6-recipient-handoff-390.png'),animations:'disabled'});
   const [saved]=await Promise.all([wait(page,'tasks/change','POST'),form.getByRole('button',{name:'Подтвердить передачу',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{id:taskId,expected_revision:d.rev,command:'handoff',fields:{owner_id:foreignId,reason:'UX-6 QA: проверка точной передачи'}});
   const result=await checked(saved);await ready(page);return result;
  });
  console.log('LC9_UX6_RECIPIENT_FORMS_EXACT_OPTIONS_HANDOFF_OK',1440,390);
  return {creation_options:true,reviewer_options:true,transfer:true,result};
 }
 // UX-1a: separate annual-fixture visual evidence, with live login,
 // actual exact grant selection and every chart value reconciled to its
 // source. Baseline-only roles are deliberately not marked transferred.
 async function inspectUxAnnualDashboards(cases,dir){
  assert(dir);await fs.mkdir(dir,{recursive:true});
  const report={widths:[1440,1024,390,320],screens:[],analytics:[],inbox:[],calendar:[],role_audit_watch:[],reference_quality:[],login_presentation:[],issues:[]};
  const save=()=>fs.writeFile(path.join(dir,'ux-annual-layout.json'),JSON.stringify(report,null,2)+'\n');
  try{
   for(const width of report.widths)for(const x of cases){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width<=390?844:900}}),page=await ctx.newPage(),errors=[];
    const tag=x.profile.toLowerCase()+'-'+width;
    // Do not save failure images of the login form or raw HTTP bodies.
    page.on('pageerror',e=>errors.push(String(e.message||e).slice(0,200)));page.on('dialog',d=>d.dismiss());
    try{
     await page.goto(origin);
     await page.locator('#login [name=login]:enabled').waitFor();
     assert.equal(await page.locator('.main>.lc81-notice').isVisible(),true);assert.equal(await page.locator('.header-meta .version').innerText(),'QA');
     if(x.profile==='TRAINEE'){
      await page.locator('#login [name=login]').fill('qa-ux7f-no-such-user-'+width);await page.locator('#login [name=password]').fill('QA-invalid-login-test');
      const [bad]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
      assert.equal(bad.status(),401);await page.locator('#status.error:visible').waitFor();
      assert.equal(await page.locator('#status').innerText(),'Неверный логин или пароль');
      assert.equal(await page.locator('#workspace').isVisible(),false);await page.locator('#login [name=login]:enabled').waitFor();
     }
     await page.locator('#login [name=login]').fill(x.login);await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
     const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);const {user:u}=await checked(logged);
     await page.locator('#workspace').waitFor();await ready(page);
     assert.equal(await page.getByText('Вход выполнен',{exact:true}).count(),0);
     assert.equal(await page.locator('#status:not(.error):visible').count(),0);
     assert((await page.locator('.header-meta .version').innerText()).includes(' · QA'));
     assert.equal(await page.title(),'Центр TWI — испытательный контур');
     if(x.profile==='TRAINEE'||x.profile==='INSTRUCTOR')assert.equal(await page.locator('.main>.lc81-notice').isVisible(),true);
     report.login_presentation.push({profile:x.profile,width,receipt:false,qa_mark:true,bad_login_checked:x.profile==='TRAINEE'});
     console.log('LC9_UX7F_LOGIN_WITHOUT_RECEIPT_QA_MARK_OK',tag);
     const profile='LC81_TWI_'+x.profile,content=page.locator('#content'),nav=page.locator('#nav');
     assert(u.lc9_navigation.profiles.some(p=>p.code===profile),'Requested actual profile is missing');
     assert.equal(await nav.locator('details[data-group]').count(),0,'Native menu groups must not collapse');
     assert.equal(await nav.locator('[data-action]').evaluateAll(xs=>new Set(xs.map(x=>x.dataset.action)).size),await nav.locator('[data-action]').count());
     const expectedStart=x.start??(x.profile==='SHIFT_HEAD'?'lc9.shift.read':'center.read');
     const initialStart=u.lc9_navigation.start;
     let view=null;
     if(x.transferred){
      const choice=u.role_dashboards.find(d=>d.profile===profile);assert(choice,'Live dashboard grant missing');
      const picker=nav.locator('#lc9-workspace-choice');
      const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
      // Use the ordinary menu or the exact workspace switcher for combined
      // roles; never fabricate the account mode or grant.
      await showNav();
      if(await picker.count()&&await picker.locator('option[value="'+choice.grant_id+'"]').count()){
       await picker.selectOption(choice.grant_id);
       const opened=wait(page,'center/role-view','GET',{grant_id:choice.grant_id});
       await nav.getByRole('button',{name:'Открыть пространство',exact:true}).click();view=await checked(await opened);
      }else{
       const route=choice.leadership?'lc9.leadership.read':'center.read',action=nav.locator('[data-action="'+route+'"]');
       await openSection(action);
       const opened=wait(page,'center/role-view','GET',{grant_id:choice.grant_id});
       await action.click();view=await checked(await opened);
      }
      assert.equal(view.choice.grant_id,choice.grant_id);assert.equal(view.choice.profile,profile);
      await content.locator('.lc9-ux-dash [data-lc9-role-dashboard]').waitFor();await ready(page);
      assert.equal(await content.locator('[data-dash-role="'+profile+'"]').count(),1);assert.equal(await content.locator('[name="role_grant_id"]').count(),0);
      assert.equal(await content.locator('.exec-kpis [data-kpi]').count(),3);
      for(const [key,id] of [['late','priority_late'],['soon','priority_soon'],['mine','priority_mine']]){
       const expected=view.priority.find(p=>p.id===id),b=content.locator('[data-kpi="'+key+'"]');assert(expected);assert.equal(await b.getAttribute('data-count'),expected.total===null?'':String(expected.total));
      }
      const days=view.priority.filter(x=>x.id.startsWith('priority_day_')),soon=view.priority.find(x=>x.id==='priority_soon');assert.equal(days.length,7);if(soon.total!==null)assert.equal(days.reduce((n,x)=>n+x.total,0),soon.total);
      for(const p of view.plan_fact||[]){if(p.availability==='available'&&p.unit_breakdown!==null)assert.equal(p.unit_breakdown.reduce((n,u)=>n+u.total,0),p.total)}
      const people=view.sections.find(x=>x.id==='instructors');if(people?.availability==='available'){
       assert.equal(await content.locator('[data-instructor-watch] .instructor-row:not(.instructor-head)').count(),Math.min(4,people.total));
       for(const kind of ['training','submission']){const k=content.locator('[data-history-gap="'+kind+'"]'),count=people.history_gaps[kind];assert.equal(await k.getAttribute('data-count'),count==null?'':String(count));if(count!=null)assert(count<=people.total)}
      }
      const chartRows=view.sections.filter(s=>s.unit_breakdown!==undefined&&s.unit_breakdown!==null);
      for(const section of chartRows){
       assert.equal(section.unit_breakdown.reduce((n,r)=>n+r.total,0),section.total);
       for(const st of section.statuses)assert.equal(section.unit_breakdown.reduce((n,r)=>n+r.statuses.find(t=>t.key===st.key).count,0),st.count);
      }
      // Reconcile one actual plotted nonzero segment per dashboard.
      const candidate=chartRows.flatMap(s=>s.unit_breakdown.flatMap(u=>u.statuses.filter(t=>t.count>0).map(t=>({section:s.id,unit:u.id,state:t.key,count:t.count})))).find(r=>!['approvals','director_approvals','director_publications'].includes(r.section));
      if(candidate){
       const seg=content.locator('[data-lc9-role-section="'+candidate.section+'"] [data-lc9-ux-unit="'+candidate.unit+'"][data-lc9-ux-state="'+candidate.state+'"]');
       assert.equal(await seg.count(),1);assert.equal(await seg.getAttribute('data-count'),String(candidate.count));
      }
      if(x.profile==='DIRECTOR'){
       const first=content.locator('.compact-main .compact-primary [data-lc9-role-section]').first();assert.equal(await first.getAttribute('data-lc9-role-section'),'director_approvals');
       assert.equal(await content.getByRole('heading',{name:'Утверждены, но ещё не введены',exact:true}).count(),1);
       assert.equal(await content.getByRole('heading',{name:'СОП на моём утверждении',exact:true}).count(),1);
       const section=view.sections.find(x=>x.id==='director_approvals');
       if(section.availability==='available')assert.equal(await first.locator('[data-lc9-ux-record]').count(),Math.min(4,section.total));
       for(const key of ['director_approvals','director_publications'])assert.equal(await content.locator('[data-lc9-role-section="'+key+'"] .dash-segment').count(),0,'Director queue must not be repeated as a generic graph');
       const mix=view.sections.find(x=>x.id==='director_queue_mix');
       assert(mix);
       const lower=content.locator('.compact-bottom'),mixPanel=lower.locator('[data-lc9-role-section="director_queue_mix"]'),sopPanel=lower.locator('[data-lc9-role-section="sop"]');
       assert.equal(await mixPanel.count(),1);assert.equal(await sopPanel.count(),1);
       const widths=await lower.evaluate(n=>{
        const ring=n.querySelector('[data-lc9-role-section="director_queue_mix"]'),sop=n.querySelector('[data-lc9-role-section="sop"]'),a=ring.getBoundingClientRect(),b=sop.getBoundingClientRect();
        return {full:n.clientWidth,ring:a.width,sop:b.width,ringBottom:a.bottom,sopTop:b.top,ringSiblings:ring.parentElement.childElementCount,sopSiblings:sop.parentElement.childElementCount};
       });
       assert(Math.abs(widths.full-widths.ring)<=2&&Math.abs(widths.full-widths.sop)<=2&&widths.sopTop>=widths.ringBottom&&widths.ringSiblings===1&&widths.sopSiblings===1,'Director sections must occupy separate full rows: '+JSON.stringify(widths));
       await mixPanel.scrollIntoViewIfNeeded();await ready(page);
       await page.screenshot({path:path.join(dir,'ux7-director-queue-'+tag+'.png'),animations:'disabled'});
       console.log('LC9_UX7_DIRECTOR_FULL_ROWS_OK',tag);
       if(mix.availability==='available'){
        assert.equal(mix.total,view.sections.find(x=>x.id==='director_approvals').total+view.sections.find(x=>x.id==='director_publications').total);
        for(const st of mix.statuses.filter(x=>x.count))assert.equal(await content.locator('[data-queue-stage="'+st.key+'"]').getAttribute('data-stage-count'),String(st.count));
       }
      }
      if(x.profile==='CHIEF_ENGINEER'){
       for(const title of ['Сводка главного инженера','СОП по подразделениям','Сроки пересмотра СОП'])assert.equal(await content.getByRole('heading',{name:title,exact:true}).count(),1);
      }
      const watch=view.sections.find(v=>v.id==='trainer_audit_watch');
      if(watch){
       const box=content.locator('[data-lc9-role-section="trainer_audit_watch"]');assert.equal(await box.count(),1);
       assert.deepEqual(watch.statuses.map(s=>s.key),['no_fact','fact']);
       assert.equal(watch.statuses[0].label,'Аудитов ещё не было');
       assert.equal(await box.getByText('Просрочено',{exact:true}).count(),0);
       if(watch.availability==='restricted'){
        assert.equal(watch.total,null);assert(watch.statuses.every(s=>s.count===null));
        assert.equal(await box.getByText('Нет доступных данных',{exact:true}).count(),1);
       }else{
        assert.equal(watch.availability,'available');
        const q=new URLSearchParams({...view.scope,section:watch.id,status:'',person_id:'',offset:'0'});
        const evidence=await checked(await qaRead(page.request,origin+'/api/lc81/center/role-evidence?'+q));
        assert.equal(evidence.total,watch.total);assert.equal(evidence.items.length,watch.total);
        assert.equal(new Set(evidence.items.map(r=>r.person_id+':'+r.unit_id)).size,evidence.total);
        for(const row of evidence.items){
         assert(view.choice.units.some(u=>u.id===row.unit_id&&u.name===row.unit));assert(!view.scope.unit_id||view.scope.unit_id===row.unit_id);
         assert(row.status==='no_fact'||row.status==='fact');assert(!row.deadline_open);
         if(row.status==='no_fact'){assert.equal(row.date,null);assert.equal(row.route,null);assert.equal(row.status_label,'Аудитов ещё не было')}
         else{
          assert(row.date<=view.day);
          if(view.choice.leadership)assert.equal(row.route,null,'Leadership date summary cannot expose audit detail route');
          if(row.route){
           assert.equal(row.route.type,'audit');
           const audit=await checked(await qaRead(page.request,origin+'/api/lc81/quality/detail?kind=audit&id='+encodeURIComponent(row.route.id)));
           assert.equal(audit.id,row.route.id);assert.equal(audit.state,'final');assert(['TWI_L1_RC1','TWI_L1_APP13'].includes(audit.method));assert.equal(audit.date.slice(0,10),row.date);
          }else assert.equal(row.route,null);
         }
        }
        assert.deepEqual(watch.preview,evidence.items.slice(0,4));
       }
       await box.scrollIntoViewIfNeeded();await ready(page);
       await page.screenshot({path:path.join(dir,'ux7f-trainer-watch-'+tag+'.png'),animations:'disabled'});
       report.role_audit_watch.push({profile:x.profile,width,availability:watch.availability,total:watch.total,statuses:watch.statuses.map(s=>({key:s.key,count:s.count}))});
       console.log('LC9_UX7F_SCOPED_TRAINER_L1_WATCH_OK',tag,watch.availability,watch.total);
      }
     }else{
      assert.equal(initialStart,expectedStart);
      await nav.locator('[data-action="'+expectedStart+'"][aria-current="page"]').waitFor({state:'attached'});
      await content.locator(':scope > *').first().waitFor({state:'visible'});
      if(x.profile==='SHIFT_HEAD')await content.locator('[data-ux-shift] .exec-kpis').waitFor();
      if(x.profile==='REFERENCE_ADMIN'){
       const panel=content.locator('[data-admin-kind="referenceAdmin"]');await panel.locator('.exec-kpis').waitFor();
       const d=await checked(await qaRead(page.request,origin+'/api/lc81/admin/lc9-organisation'));
       assert.equal(d.mode,'reference');assert.deepEqual(d.people,[]);assert.deepEqual(d.employment,[]);assert.deepEqual(d.workplaces,[]);
       const q=d.reference_quality;assert(q);assert.equal(q.import_history,null);
       for(const key of ['blocking','duplicates']){
        const kpi=panel.locator('[data-reference-kpi="'+key+'"]'),box=panel.locator('[data-reference-quality="'+key+'"]');
        assert.equal(await kpi.getAttribute('data-count'),String(q[key].length));
        assert.deepEqual(await box.locator('[data-reference-issue]').evaluateAll(xs=>xs.map(n=>n.dataset.referenceIssue)),q[key].map(r=>r.key));
       }
       const imports=panel.locator('[data-reference-kpi="imports"]');assert.equal(await imports.getAttribute('data-count'),'');assert(await imports.isDisabled());
       assert((await panel.locator('[data-reference-quality="imports"]').innerText()).includes('Нет доступных данных'));
       await panel.locator('[data-reference-quality="duplicates"]').scrollIntoViewIfNeeded();
       await page.screenshot({path:path.join(dir,'ux7f-reference-quality-'+tag+'.png'),animations:'disabled'});
       report.reference_quality.push({width,blocking:q.blocking.length,duplicates:q.duplicates.length,missing_catalogs:q.missing_catalogs,import_history:null});
       console.log('LC9_UX7F_REFERENCE_DASHBOARD_EXACT_ISSUES_OK',tag,q.blocking.length,q.duplicates.length);
      }
      if(x.profile==='ACCESS_ADMIN'){
       const panel=content.locator('[data-admin-kind="sysAdmin"]');await panel.locator('.exec-kpis').waitFor();
       const backup=panel.locator('.admin-context-row').filter({has:page.getByText('Последняя успешная резервная копия',{exact:true})}),restore=panel.locator('.admin-context-row').filter({has:page.getByText('Последняя проверка восстановления',{exact:true})});
       for(const row of [backup,restore]){assert.equal(await row.count(),1);assert.equal(await row.getByText('Нет доступных данных',{exact:true}).count(),1)}
       await backup.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux7f-backup-restore-'+tag+'.png'),animations:'disabled'});
       console.log('LC9_UX7F_BACKUP_RESTORE_SEPARATE_UNKNOWN_OK',tag);
      }
     }
     await ready(page);
     const layout=await page.evaluate(()=>{
      const r=document.documentElement,c=document.querySelector('#content'),bounds=c.getBoundingClientRect(),hero=c.querySelector('.exec-hero'),first=c.querySelector('.dash-panel'),kpis=c.querySelector('.exec-kpis');
      const rect=e=>e?Math.round(e.getBoundingClientRect().bottom+scrollY):null;
      return {overflow:Math.max(0,r.scrollWidth-innerWidth),contentWidth:Math.round(bounds.width),documentHeight:r.scrollHeight,heading:document.querySelector('#page-heading h1')?.textContent?.trim()??'',panels:c.querySelectorAll('.dash-panel').length,heroBottom:rect(hero),kpiBottom:rect(kpis),firstPanelTop:first?Math.round(first.getBoundingClientRect().top+scrollY):null,viewportHeight:innerHeight};
     });
     assert(layout.overflow<=2,'Page overflow: '+tag);assert(layout.contentWidth>0);assert(layout.heading);
     assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
     if(x.transferred||['SHIFT_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN'].includes(x.profile)){
      assert(layout.panels>0);assert(layout.kpiBottom!==null&&layout.kpiBottom<=layout.viewportHeight*.66,'Priority strip below first-screen threshold: '+tag);assert(layout.firstPanelTop!==null&&layout.firstPanelTop<=layout.viewportHeight*.72,'First working panel too low: '+tag);
     }
     await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(dir,'top-'+tag+'.png'),animations:'disabled'});
     await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await page.screenshot({path:path.join(dir,'bottom-'+tag+'.png'),animations:'disabled'});
     if(x.profile==='ACCESS_ADMIN'){
      const kpi=content.locator('[data-admin-kpi="access"]'),count=Number(await kpi.getAttribute('data-count'));await kpi.click();const evidence=content.locator('[data-admin-evidence="access"]');await evidence.waitFor();assert.equal(await evidence.locator('[data-admin-record]').count(),count);
      if(count){const first=evidence.locator('[data-admin-record]').first(),id=await first.getAttribute('data-admin-record');await first.getByRole('button',{name:'Открыть запись',exact:true}).click();await content.locator('[data-admin-request-id="'+id+'"]').waitFor();assert.equal(await content.locator('[data-admin-request-id]').count(),1)}
     }
     if(x.profile==='SHIFT_HEAD'){
      const week=content.locator('[data-shift-day]');assert.equal(await week.count(),7);
      const numbers=await week.evaluateAll(xs=>xs.map(x=>x.dataset.count));
      if(numbers.every(n=>n!=='')){const soon=content.locator('.exec-kpis button').nth(1);assert.equal(numbers.reduce((n,x)=>n+Number(x),0),Number(await soon.getAttribute('data-count')))}
      const future=content.locator('[data-shift-future]');assert.equal(await future.count(),1);
     }
     if(view){
      const kpi=content.locator('[data-kpi="soon"]');const soon=view.priority.find(x=>x.id==='priority_soon');
      if(soon.availability==='available'){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:'priority_soon'}),kpi.click()]);const e=await checked(r);assert.equal(e.total,soon.total);assert(e.items.every(x=>x.date>=view.day&&x.deadline_open));await ready(page)}
      const progress=content.locator('[data-exec-progress]');if(await progress.count()){
       const chart=await progress.locator('[data-plan-unit]').evaluateAll(xs=>xs.map(x=>[Number(x.dataset.planCount),Number(x.dataset.planDone)]));
       if(chart.length){await progress.getByRole('button',{name:'Карта состояния',exact:true}).click();const map=await progress.locator('[data-map-total]').evaluateAll(xs=>xs.map(x=>[Number(x.dataset.mapTotal),Number(x.dataset.mapDone)]));assert.deepEqual(map,chart);await progress.getByRole('button',{name:'Графики',exact:true}).click()}
      }
      if(x.profile==='TWI_PORTAL_HEAD')for(const section of view.sections.filter(x=>x.id==='roi_confirmed'||x.id==='roi_forecast'))if(section.money?.length){const v=section.money[0],b=content.locator('[data-lc9-role-section="'+section.id+'"] [data-roi-currency="'+v.currency+'"]');assert.equal(await b.getAttribute('data-roi-minor'),String(v.net_minor));const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:section.id+':'+v.currency}),b.click()]);const e=await checked(r);assert.equal(e.total,v.count);assert(e.items.every(x=>x.currency===v.currency));if(e.total<=e.limit)assert.equal(e.items.reduce((n,x)=>n+x.amount_minor,0),v.net_minor);await ready(page)}
      if(x.profile==='DIRECTOR'){
       const mix=view.sections.find(x=>x.id==='director_queue_mix'),stage=mix.statuses.find(x=>x.count>0);
       if(mix.availability==='available'&&stage){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:mix.id,status:stage.key}),content.locator('[data-queue-stage="'+stage.key+'"]').click()]);const e=await checked(r);assert.equal(e.total,stage.count);assert(e.items.every(x=>x.route.stage===(stage.key==='director_wait'?'director':'publish')));assert.equal(new Set(e.items.map(x=>x.route.id)).size,e.items.length);await ready(page)}
      }
      if(view.activity?.length){
       const tabs=content.locator('.leadership-cohorts [data-cohort]');assert.equal(await tabs.count(),view.activity.length);assert.equal(await content.locator('.leadership-cohort-body [data-lc9-role-section]').count(),1);
       const a=view.activity.at(-1);await tabs.last().click();assert.equal(await content.locator('.leadership-cohort-body [data-lc9-role-section]').getAttribute('data-lc9-role-section'),a.id);
       if(a.availability==='available'){
        const m=a.metrics.find(m=>m.value>0);if(m){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:a.id,status:m.key}),content.locator('.leadership-cohort-body [data-lc9-role-status="'+m.key+'"]').click()]);const e=await checked(r);assert.equal(e.value,m.value);assert.equal(e.total,m.records);await ready(page)}
       }
      }
      const people=view.sections.find(x=>x.id==='instructors');
      if(people?.availability==='available')for(const kind of ['training','submission'])if(people.history_gaps[kind]){
       const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:'instructor_gap_'+kind}),content.locator('[data-history-gap="'+kind+'"]').click()]);const e=await checked(r);assert.equal(e.total,people.history_gaps[kind]);assert(e.items.every(x=>x['last_'+kind].availability==='available'&&x['last_'+kind].date===null));await ready(page);
      }
      if(x.profile==='TWI_PORTAL_HEAD'){
       const section=view.sections.find(x=>x.id==='roi_confirmed');
       for(const v of section.money||[])for(const [kind,value] of [['effect',v.gross_minor],['cost',-v.cost_minor],['net',v.net_minor]]){
        const b=content.locator('.tremor-water-step[data-currency="'+v.currency+'"][data-roi="'+kind+'"]');assert.equal(await b.getAttribute('data-value'),String(value));
       }
       if(section.availability==='available')for(const [id,count] of Object.entries(section.review_counts)){
        const b=content.locator('[data-roi-review="'+id+'"]');assert.equal(await b.getAttribute('data-count'),count==null?'':String(count));
         const amounts=section.review_amounts[id];
         for(const v of amounts||[]){const loc=content.locator('[data-roi-review-amount="'+id+'"][data-currency="'+v.currency+'"]');assert.equal(await loc.count(),1);assert.equal(await loc.getAttribute('data-minor'),String(v.net_minor));}
         if(count!=null&&amounts!==null)assert.equal(amounts.reduce((n,x)=>n+x.count,0),count);
        if(count){const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section:id}),b.click()]);const e=await checked(r);assert.equal(e.total,count);if(id==='roi_negative_facts')assert(e.items.every(r=>r.amount_minor<0));await ready(page)}
       }
      }
      const seg=content.locator('[data-lc9-ux-unit][data-lc9-ux-state]').first();
      if(await seg.count()){
       const unit=await seg.getAttribute('data-lc9-ux-unit'),state=await seg.getAttribute('data-lc9-ux-state'),count=Number(await seg.getAttribute('data-count')),section=await seg.locator('xpath=ancestor::section[@data-lc9-role-section]').getAttribute('data-lc9-role-section');
       const [opened]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:view.choice.grant_id,section,status:state,unit_filter:unit}),seg.click()]);
       const e=await checked(opened);assert.equal(e.total,count);assert.equal(e.unit_filter,unit);assert(e.items.every(r=>r.unit_id===unit&&r.status===state));
       await content.locator('[data-lc9-role-evidence="'+section+'"]').waitFor();await ready(page);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
      }
     }
     report.screens.push({profile:x.profile,width,transferred:!!x.transferred||['SHIFT_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN'].includes(x.profile),initialStart,layout});await save();
     // UX-3: exercise the transferred analytics against the same annual
     // fixture, separately from the 60 dashboard screens and MP baselines.
     if(['INTERNAL_TRAINER','TWI_PORTAL_HEAD'].includes(x.profile)&&u.workspace_actions.includes('analytics.read')){
      const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
      const openPage=async route=>{await showNav();const action=nav.locator('[data-action="'+route+'"]');await openSection(action);await action.click()};
      const openReport=wait(page,'center/view','GET',{kind:'analytics.read'});await openPage('analytics.read');await checked(await openReport);await ready(page);
      const load=wait(page,'center/view','GET',{kind:'analytics.read'});await content.locator('.ux-analysis-tabs [data-period=year]').click();const analysis=await checked(await load);await ready(page);
      const periodChart=content.locator('[data-lc9-period-analytics]');await periodChart.waitFor();
      await periodChart.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux13-period-'+tag+'.png'),animations:'disabled'});
      const pbar=periodChart.locator('[data-period-evidence]').first();if(await pbar.count()){const section=await pbar.getAttribute('data-period-evidence'),count=Number(await pbar.getAttribute('data-count'));const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{section}),pbar.click()]);const e=await checked(r);assert.equal(e.total,count);await content.locator('[data-period-evidence-list="'+section+'"]').waitFor();await ready(page)}
      const model=analysis.audit_insights;assert(model);assert.equal(await content.locator('[data-ux-audit-analytics]').count(),1);assert.equal(await content.locator('[data-ux-roi-analytics]').count(),0);
      const versionTabs=content.locator('[data-ux-audit-analytics] button[data-version]');
      assert.deepEqual(await versionTabs.evaluateAll(xs=>xs.map(n=>[n.dataset.version,n.textContent.trim()])),model.groups.map(v=>[v.version_id,(v.method==='TWI_L1_RC1'?'Аудит первого уровня':v.method)+' · версия '+v.version]));
      if(model.groups.some(v=>v.method==='TWI_L1_RC1')){
       assert(!(await content.innerText()).includes('TWI_L1_RC1'),'Native analytics must not display the technical RC1 method code in any visible panel');
       console.log('LC9_UX7_AUDIT_METHOD_RUSSIAN_CAPTION_OK',tag);
      }
      const methods=content.locator('[data-ux-audit-methods]');
      assert.equal(await methods.count(),analysis.auditGroups?.length?1:0);
      if(analysis.auditGroups?.length){
       const rendered=await methods.locator('tbody tr').evaluateAll(rs=>rs.map(r=>[...r.cells].map(c=>c.textContent.trim())));
       const fmt=n=>Number(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
       assert.deepEqual(rendered,analysis.auditGroups.map(x=>[(x.methodCode==='TWI_L1_RC1'?'Аудит первого уровня':x.methodCode),String(x.version),String(x.count),String(x.observed),String(x.passed),x.observed?fmt(100*x.passed/x.observed)+'%':'—']));
       await methods.scrollIntoViewIfNeeded();
       await page.screenshot({path:path.join(dir,'ux7-methods-'+tag+'.png'),animations:'disabled'});
       console.log('LC9_UX7_ALL_AUDIT_METHOD_TABLE_CAPTIONS_OK',tag);
      }
      assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' analytics overflow');
      await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'analytics-'+tag+'.png'),animations:'disabled'});
      await content.locator('[data-ux-audit-analytics]').evaluate(n=>n.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(dir,'analytics-charts-'+tag+'.png'),animations:'disabled'});
      const group=model.groups.find(g=>g.availability==='available'&&g.method==='TWI_L1_APP13')||model.groups.find(g=>g.availability==='available');
      if(group){
       assert.equal(group.months.reduce((n,x)=>n+x.observed,0),group.observed);assert.equal(group.months.reduce((n,x)=>n+x.passed,0),group.passed);assert.equal(group.months.reduce((n,x)=>n+x.count,0),group.count);
       if(group.people)for(const m of group.months)assert.equal(group.people.reduce((n,p)=>n+(p.months.find(q=>q.month===m.month)?.count||0),0),m.count);
       const selected=[group.months.find(q=>q.count),group.pareto[0],group.people?.flatMap(p=>p.months).find(q=>q.count),group.repeated?.[0]].filter(Boolean);
       for(const q of selected){
        const b=content.locator('[data-ux-insight-id="'+q.id+'"]');assert.equal(await b.getAttribute('data-count'),String(q.count));
        const [r]=await Promise.all([wait(page,'center/evidence','GET',{kind:'analytics.read',id:q.id}),b.click()]);const e=await checked(r);assert.equal(e.total,q.count);assert.equal(e.value,q.value);assert.equal(e.denominator,q.denominator);
        if(e.total<=50&&q.denominator!==null){assert.equal(e.items.reduce((n,x)=>n+x.observed,0),q.denominator);assert.equal(e.items.reduce((n,x)=>n+x.passed,0),q.value)}
        if(q.criterion_id)assert(e.items.every(r=>r.criterion_id===q.criterion_id));await ready(page);
       }
      }
      report.analytics.push({profile:x.profile,width,mode:'operational',availability:model.availability,version_count:model.groups.length,observed:group?.observed??null});await save();
      if(x.profile==='TWI_PORTAL_HEAD'&&u.workspace_actions.includes('roi.read')){
       await openPage('roi.read');await ready(page);
       const [reportRequest]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).click()]);await checked(reportRequest);await ready(page);
       assert.equal(await content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).count(),0);
       const yearRequest=wait(page,'center/view','GET',{kind:'analytics.read'});await content.locator('.ux-analysis-tabs [data-period=year]').click();const finances=await checked(await yearRequest);await ready(page);
       assert.equal(await content.locator('[data-ux-roi-analytics]').count(),1);assert.equal(await content.locator('[data-ux-audit-analytics]').count(),0);
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' ROI overflow');
       await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'roi-'+tag+'.png'),animations:'disabled'});
       await content.locator('[data-ux-roi-analytics]').evaluate(n=>n.scrollIntoView({block:'start'}));await page.screenshot({path:path.join(dir,'roi-charts-'+tag+'.png'),animations:'disabled'});
       const model=finances.roi_insights;if(finances.currencies!==null)assert(model,'Authorized money report must not lose the projection');
       if(model){
        for(const v of finances.currencies){const group=model.confirmed.find(x=>x.currency===v.currency);assert(group);assert.equal(group.money.net_minor,v.net);assert.equal(group.money.cost_minor,v.recurring+v.investment);assert.equal(group.money.gross_minor,v.gross)}
        for(const key of ['confirmed','forecast','pending_calculations','drafts'])assert.equal(await content.locator('[data-roi-group="'+key+'"]').count(),1);
        for(const q of [model.confirmed[0],model.forecast?.[0],model.pending_calculations?.[0],model.drafts[0],model.timeline?.[0],model.units?.[0],model.causes[0]].filter(Boolean)){
         const b=content.locator('[data-ux-insight-id="'+q.id+'"]');assert.equal(await b.getAttribute('data-count'),String(q.count));
         const [r]=await Promise.all([wait(page,'center/evidence','GET',{kind:'analytics.read',id:q.id}),b.click()]);const e=await checked(r);assert.equal(e.total,q.count);
         if(q.money){assert.deepEqual(e.money,q.money);if(e.total<=50)assert.equal(e.items.reduce((n,x)=>n+x.amount_minor,0),q.money.net_minor)}
         await ready(page);
         if(q.id.startsWith('roi_ux:confirmed:')&&e.items.length){
          const first=e.items[0];assert(first.route.fact_id);
          const control=content.locator('[data-ux-insight-evidence="'+q.id+'"] button[data-ux-fact-id="'+first.route.fact_id+'"][data-ux-source-key="'+first.key+'"]');
          assert.equal(await control.count(),1);
          const [card]=await Promise.all([wait(page,'roi/detail','GET',{id:first.route.id}),control.click()]);await checked(card);await ready(page);
          await content.locator('[data-lc9-linked-record] [data-money-fact="'+first.route.fact_id+'"]').waitFor();
          const [back]=await Promise.all([wait(page,'center/evidence','GET',{kind:'analytics.read',id:q.id}),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);await checked(back);await ready(page);
         }
        }
       }
       await content.getByRole('button',{name:'← Вернуться к реестру эффекта',exact:true}).click();await ready(page);
       await content.getByRole('button',{name:'Отчёт по экономическому эффекту',exact:true}).waitFor();assert.equal(await content.locator('[data-ux-roi-analytics]').count(),0);
       report.analytics.push({profile:x.profile,width,mode:'roi',availability:model?'available':'restricted',currencies:model?.confirmed.length??null});await save();
      }
      assert.deepEqual(errors,[]);
     }
     if(x.profile==='CHIEF_ENGINEER'&&u.workspace_actions.includes('analytics.read')){
      if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
      const link=nav.locator('[data-action="analytics.read"]');await openSection(link);const [rr]=await Promise.all([wait(page,'center/view','GET',{kind:'analytics.read'}),link.click()]);await checked(rr);await ready(page);
      const chart=content.locator('[data-lc9-period-analytics]');await chart.waitFor();assert((await chart.innerText()).toLowerCase().includes('главного инженера'));assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'ux13-engineering-'+tag+'.png'),animations:'disabled'});
     }
     // Compact inbox uses the same annual account and actual protected feed.
     // Screens and tests are independent of dashboard/MP visual acceptance.
     if(['INTERNAL_TRAINER','TWI_PORTAL_HEAD'].includes(x.profile)&&u.notifications_enabled){
      const bell=page.locator('#lc82-bell'),inbox=page.locator('dialog.lc82-compact'),reads=[];
      const capture=r=>{if(r.method()==='POST'&&/\/notifications\/(read|read-all)$/.test(new URL(r.url()).pathname))reads.push(r.postDataJSON())};
      page.on('request',capture);
      try{
       const [opened]=await Promise.all([wait(page,'notifications','GET',{filter:'all',limit:'30'}),bell.click()]);await checked(opened);await ready(page);
       await inbox.waitFor({state:'visible'});assert.equal(await bell.getAttribute('aria-expanded'),'true');
       const geometry=await inbox.evaluate(n=>{const b=n.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,modal:n.matches(':modal'),viewportWidth:innerWidth,viewportHeight:innerHeight}});
       assert(!geometry.modal&&geometry.left>=0&&geometry.right<=geometry.viewportWidth+1&&geometry.bottom<=geometry.viewportHeight+1&&geometry.width<=380,'Inbox must be compact, without backdrop or overflow');
       const [unread]=await Promise.all([wait(page,'notifications','GET',{filter:'unread',limit:'30'}),inbox.getByRole('button',{name:'Непрочитанные',exact:true}).click()]);const feed=await checked(unread);await ready(page);
       const list=inbox.locator('.lc82-compact-list');const offset=await list.evaluate(n=>{n.scrollTop=Math.min(100,n.scrollHeight-n.clientHeight);return n.scrollTop});
       const count=await inbox.getAttribute('data-unread');assert.equal(count,String(feed.unread));assert.equal(await inbox.locator('[data-notice-id]').count(),feed.items.length);
       const dates=await inbox.locator('[data-notice-id]').evaluateAll(xs=>xs.map(row=>{
        const date=row.querySelector('.notice-side>span:first-child'),side=date.parentElement,mark=date.nextElementSibling;
        const range=document.createRange();range.selectNodeContents(date);const rects=[...range.getClientRects()],bounds=side.getBoundingClientRect(),dot=mark.getBoundingClientRect();
        return {id:row.dataset.noticeId,text:date.textContent,oneLine:rects.length===1&&rects[0].width>0,inside:rects.every(r=>r.left>=bounds.left-1&&r.right<=bounds.right+1&&r.right<=dot.left+1)};
       }));
       assert.deepEqual(dates.map(x=>[x.id,x.text]),feed.items.map(n=>[n.id,n.occurred_at.slice(8,10)+'.'+n.occurred_at.slice(5,7)]));
       assert(dates.every(x=>x.oneLine&&x.inside),tag+' notice date wraps or overlaps: '+JSON.stringify(dates.filter(x=>!x.oneLine||!x.inside)));
       if(x.profile==='INTERNAL_TRAINER')assert(dates.length>0);
       console.log('LC9_UX7_NOTICE_DATE_SINGLE_LINE_OK',tag,dates.length);
       await page.screenshot({path:path.join(dir,'inbox-'+tag+'.png'),animations:'disabled'});
       const [pref,devices]=await Promise.all([wait(page,'notifications/preferences'),wait(page,'notifications/push'),inbox.getByRole('button',{name:'Настройки уведомлений',exact:true}).click()]);const before=await checked(pref),deviceView=await checked(devices);await ready(page);
       assert.equal(await inbox.getAttribute('data-view'),'settings');assert.equal(await inbox.locator('[name=device_label]').count(),0);
       await inbox.getByRole('heading',{name:'Это устройство',exact:true}).waitFor();await inbox.getByRole('heading',{name:'Другие устройства',exact:true}).waitFor();
       if(!deviceView.enabled){assert(['disabled','unsupported'].includes(await inbox.locator('.push-status').getAttribute('data-state')));assert.equal(await inbox.getByRole('button',{name:'Включить на этом устройстве',exact:true}).count(),0)}
       assert.equal(await inbox.locator('[name^=reminder_]').count(),0,'Push settings must not modify internal reminders');
       await page.screenshot({path:path.join(dir,'inbox-settings-'+tag+'.png'),animations:'disabled'});
       if(width===1440&&x.profile==='TWI_PORTAL_HEAD'){
        await inbox.locator('[name=window_enabled]').check();await inbox.locator('[name=window_start]').fill('20:00');await inbox.locator('[name=window_end]').fill('08:00');
        await inbox.locator('[name=day_1]').check();
        const [save]=await Promise.all([wait(page,'notifications/preferences','POST'),inbox.getByRole('button',{name:'Сохранить настройки',exact:true}).click()]);const changed=await checked(save);await ready(page);
        assert.equal(changed.delivery_window.start,'20:00');assert.equal(changed.delivery_window.end,'08:00');assert(changed.delivery_window.days.includes(1));assert.deepEqual(changed.reminders,before.reminders);
        // APIRequestContext does not automatically attach the browser Origin.
        // Keep the production same-origin guard: an untrusted request must
        // fail, then restore the exact previous settings on the isolated copy.
        const preferencesUrl=origin+'/api/lc81/notifications/preferences',restorePayload={expected_revision:changed.rev,reminders:before.reminders,push_types:before.push_types,delivery_window:before.delivery_window};
        const denied=await ctx.request.post(preferencesUrl,{headers:{Origin:'https://invalid.example','X-LC81-Request':'1'},data:restorePayload});
        assert.equal(denied.status(),403,'Foreign-origin preference write must be rejected');
        const restored=await checked(await ctx.request.post(preferencesUrl,{headers:{Origin:origin,'X-LC81-Request':'1'},data:restorePayload}));
        assert.equal(restored.rev,changed.rev+1);assert.deepEqual(restored.delivery_window,before.delivery_window);assert.deepEqual(restored.push_types,before.push_types);assert.deepEqual(restored.reminders,before.reminders);
       }
       await inbox.getByRole('button',{name:'Назад',exact:true}).click();await ready(page);
       assert.equal(await inbox.getAttribute('data-view'),'list');assert.equal(await inbox.getAttribute('data-unread'),count);
       assert.equal(await inbox.locator('[data-filter=unread]').getAttribute('aria-pressed'),'true');
       assert.equal(await list.evaluate(n=>n.scrollTop),offset);
       assert(await inbox.getByRole('button',{name:'Настройки уведомлений',exact:true}).evaluate(n=>n===document.activeElement));
       assert.deepEqual(reads,[],'Viewing settings must not mark any notice');
       if(width===320&&x.profile==='INTERNAL_TRAINER'&&feed.unread>0){
        const [mark]=await Promise.all([wait(page,'notifications/read-all','POST'),inbox.getByRole('button',{name:'Отметить все прочитанными',exact:true}).click()]);await checked(mark);assert.deepEqual(mark.request().postDataJSON(),{snapshot:feed.snapshot});await ready(page);
       }
       await page.keyboard.press('Escape');await inbox.waitFor({state:'detached'});assert.equal(await bell.getAttribute('aria-expanded'),'false');assert(await bell.evaluate(n=>n===document.activeElement));
       const [reopened]=await Promise.all([wait(page,'notifications','GET',{filter:'all',limit:'30'}),bell.click()]);await checked(reopened);await ready(page);
       await bell.click();await inbox.waitFor({state:'detached'});
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' inbox overflow');assert.deepEqual(errors,[]);
       report.inbox.push({profile:x.profile,width,geometry,unread:feed.unread,push_enabled:deviceView.enabled,back_restored:true,date_rows:dates.length,dates_single_line:true});await save();
      }finally{page.off('request',capture)}
     }
     if(x.profile==='INTERNAL_TRAINER'){
      if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
      const action=nav.locator('[data-action="calendar.read"]');if(await action.count()){
       await openSection(action);const [opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'calendar'}),action.click()]);const d=await checked(opened);await ready(page);
       const cells=content.locator('button[data-calendar-day]'),by=new Map();for(const r of d.items){if(!by.has(r.date))by.set(r.date,[]);by.get(r.date).push(r)}
       for(const [day,rs] of by){const cell=content.locator('button[data-calendar-day="'+day+'"]');assert.equal(await cell.getAttribute('data-count'),String(rs.length));assert.deepEqual(await cell.locator('.ux-cal-event').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),rs.slice(0,2).map(r=>r.key));if(rs.length>2)assert.equal(await cell.locator('.ux-cal-extra').textContent(),'Ещё '+(rs.length-2));if(width<=390&&rs.length)assert.equal(await cell.locator('.ux-cal-event').first().isVisible(),false)}
       assert(await cells.count()>0);const busiest=[...by.entries()].sort((a,b)=>b[1].length-a[1].length)[0];
       if(busiest){const [day,rs]=busiest;await content.locator('button[data-calendar-day="'+day+'"]').click();const agenda=content.locator('[data-calendar-agenda]');assert.deepEqual(await agenda.locator('[data-calendar-key]').evaluateAll(xs=>xs.map(n=>n.dataset.calendarKey)),rs.map(r=>r.key));assert.equal(await agenda.getAttribute('data-calendar-day'),day)}
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' calendar overflow');await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'calendar-'+tag+'.png'),animations:'disabled'});report.calendar.push({profile:x.profile,width,event_count:d.items.length,busiest:busiest?.[1].length??0});await save();
      }
     }
     if(['SHIFT_HEAD','PRODUCTION_HEAD','PRODUCTION_DIRECTOR','COMMERCIAL_DIRECTOR'].includes(x.profile)){
      const expectedViews=u.lc9_navigation.scoped_views||[];
      const visible=expectedViews.filter(v=>v.place==='main');
      assert(visible.length>0,tag+' Missing default narrow leadership/shift pages');
      // Return to the primary account cabinet if the earlier dashboard
      // acceptance selected an exact secondary context.
      const showNav=async()=>{if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click()};
      await showNav();
      const picker=nav.locator('#lc9-workspace-choice');
      if(await picker.count()&&await picker.inputValue()){await picker.selectOption('');await nav.getByRole('button',{name:'Открыть пространство',exact:true}).click();await ready(page);}
      for(const meta of visible){
       await showNav();
       const link=nav.locator('[data-action="'+meta.action+'"]');assert.equal(await link.count(),1,tag+' '+meta.action);
       const assignment=u.lc9_navigation.dashboard_assignments[meta.base],endpoint=meta.base==='lc9.shift.read'?'lc9/shift-workspace':'center/role-view';
       const [opened]=await Promise.all([wait(page,endpoint,'GET',{grant_id:assignment.grant_id}),link.click()]);const d=await checked(opened);
       assert.equal(meta.base==='lc9.shift.read'?d.scope.grant_id:d.choice.grant_id,assignment.grant_id);
       await content.locator('[data-scoped-work-view="'+meta.view+'"]').waitFor();await ready(page);
       assert.equal(await nav.locator('[data-action="'+meta.action+'"][aria-current="page"]').count(),1);
       assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' narrow '+meta.view+' overflow');
       if(meta.view==='shifts'&&meta.base==='lc9.leadership.read'){
        const summary=d.sections.find(s=>s.id==='shift_matrix_summary');
        if(summary?.availability==='available'&&summary.total){
         const block=content.locator('[data-lc9-role-section="shift_matrix_summary"]');
         const [read]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:assignment.grant_id,section:'shift_matrix_summary'}),block.getByRole('button',{name:'Все записи · '+summary.total,exact:true}).click()]);const e=await checked(read);assert.equal(e.total,summary.total);
         const row=content.locator('[data-lc9-role-evidence="shift_matrix_summary"] tr').filter({has:page.locator('[data-lc9-role-record="'+e.items[0].key+'"]')});
         const section='shift_matrix:'+e.items[0].source.id;
         const [matrixRead]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:assignment.grant_id,section}),row.getByRole('button',{name:'Открыть матрицу смены',exact:true}).click()]);const m=await checked(matrixRead);assert.equal(m.section,section);
         if(m.items.length){await content.locator('[data-scoped-competency-evidence="'+section+'"]').waitFor();assert.equal(await content.locator('[data-scoped-competency-evidence="'+section+'"] tbody tr').count(),m.items.length);
          const [back]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:assignment.grant_id,section:'shift_matrix_summary'}),content.getByRole('button',{name:'← Назад к своду',exact:true}).click()]);assert.equal((await checked(back)).total,e.total);}
         await ready(page);
        }
       }
       if(meta.view==='matrix'||meta.view==='shifts'||meta.view==='analytics'){await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:path.join(dir,'ux12-'+tag+'-'+meta.view+'.png'),animations:'disabled'});}
      }
      console.log('LC9_UX12_SCOPED_WORK_VIEWS_OK',tag,visible.length);
     }
     console.log('LC9_UX1_ANNUAL_SCREEN_OK',x.profile,width,(x.transferred||['SHIFT_HEAD','REFERENCE_ADMIN','ACCESS_ADMIN'].includes(x.profile))?'transferred-candidate':'baseline-only');
    }catch(e){report.issues.push({profile:x.profile,width,error:String(e?.message||e).replaceAll(x.password,'[REDACTED]').slice(0,250)});await save();throw Error('UX annual layout failed: '+tag+'; '+report.issues.at(-1).error)}
    finally{await ctx.close()}
   }
   assert.equal(report.screens.length,cases.length*report.widths.length);assert.equal(report.issues.length,0);
  }finally{await save()}
 }
 async function inspectRoleMatrix(cases){
  for(const width of [1440,390]){
   const covered=new Set();
   for(const x of cases){
    const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:844}}),page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    try{
     await page.goto(origin);await page.locator('#login [name=login]').fill(x.login);await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
     const [w]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);const {user:u}=await checked(w);
     await page.locator('#workspace').waitFor();await ready(page);
     const profiles=u.lc9_navigation.profiles.map(p=>p.code);
     for(const p of x.profiles){assert(profiles.includes('LC81_TWI_'+p),x.login+' '+p);covered.add(p)}
     if(x.exactProfiles)assert.deepEqual(profiles,x.profiles.map(p=>'LC81_TWI_'+p));
     const keys=await page.locator('#nav [data-action]').evaluateAll(ns=>ns.map(n=>n.dataset.action));
     assert.equal(new Set(keys).size,keys.length,x.login);assert(keys.every(k=>u.workspace_actions.includes(k)),x.login);
     const layout=new Map([...(u.lc9_navigation.menu||[]),...(u.lc9_menu||[])].map(m=>[m.action,m]));
     for(const k of keys)assert(layout.get(k)?.place!=='hidden',x.login+' '+k);
     assert(!u.lc9_navigation.start||keys.includes(u.lc9_navigation.start),x.login+' start');
     assert.equal(await page.locator('#nav [aria-current=page]').count(),u.lc9_navigation.start?1:0);
     if(!u.lc9_admin.access){assert(!keys.some(k=>k.startsWith('lc9.admin.')||k==='lc9.access.manage'));assert.equal((await qaRead(ctx.request,origin+'/api/lc81/lc9/native-menu')).status(),403)}
     assert(!keys.includes('audit.history.read'),x.login+' legacy history menu');
     assert.equal((await qaRead(ctx.request,origin+'/api/lc81/history/options')).status(),404,x.login+' legacy history route');
     if(!u.permissions.includes('sop.approval.director'))assert(!u.permissions.includes('sop.approval.publish'));
     assert(!u.password_change_required);assert.deepEqual(errors,[],x.login);
     assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),x.login+' overflow '+width);
    }finally{await ctx.close()}
   }
   assert.equal(covered.size,22);console.log('LC95_CLEAN6_NATIVE_ROLE_MATRIX_22_BROWSER_OK',width,covered.size,cases.length);
  }
 }

 // RELEASE-1B: matrix writes use normal navigation and a new authorized
 // browser session for each persisted step. Never manufacture a draft/token.
 async function withMatrixMonth({login,password,width,unitId,month},fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=page.locator('#nav [data-action="matrix.read"]');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
   await openSection(nav);await nav.click();
   const [listed]=await Promise.all([wait(page,'matrix/periods','GET'),content.getByRole('button',{name:'Месячные периоды матриц',exact:true}).click()]);
   const index=await checked(listed);assert([index.current_month,index.next_month].includes(month));
   const unit=index.units.find(x=>x.id===unitId);assert(unit?.can_prepare);
   const prior=month===index.current_month?unit.current:unit.next;
   assert(!prior||prior.state==='draft','Expected the unconfirmed month');
   const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="Подразделение"]').filter({has:page.getByText(unit.name,{exact:true})})});
   await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);
   const scope={unit_id:unitId,month},label=prior?'Черновик':'Не подготовлен';
   const [opened]=await Promise.all([wait(page,'matrix/periods','GET',scope),row.locator('td[data-label="'+month+'"]').getByRole('button',{name:label,exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.unit_id,unitId);assert.equal(d.month,month);
   assert.deepEqual(d.period,prior);
   const root=content.getByRole('heading',{name:'Месячная матрица · '+unit.name+' · '+month,exact:true}).locator('xpath=..');
   await root.waitFor();await ready(page);
   const result=await fn({page,content,root,d,scope});
   assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),month+' document overflow');
   return result;
  }finally{await ctx.close()}
 }
 async function prepareMatrixDraft({login,password,width,unitId,month,scaleId,previousMatrixId=null}){
  return withMatrixMonth({login,password,width,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period,null);assert(d.can_prepare);
   const scale=field(root,'period_scale');await scale.waitFor();
   if(previousMatrixId){assert.equal(d.prior_scale,scaleId);assert(await scale.isDisabled());assert.equal(await scale.inputValue(),scaleId)}
   else{assert.equal(d.prior_scale,null);assert(!await scale.isDisabled());await scale.selectOption(scaleId)}
   const [prepared,reloaded]=await Promise.all([wait(page,'matrix/period/prepare','POST'),wait(page,'matrix/periods','GET',scope),root.getByRole('button',{name:'Подготовить черновик',exact:true}).click()]);
   assert.deepEqual(prepared.request().postDataJSON(),{...scope,scale_id:scaleId});
   const saved=await checked(prepared),fresh=await checked(reloaded);
   assert.equal(saved.state,'draft');assert.equal(saved.matrix_id,null);assert.equal(fresh.period.id,saved.id);assert.equal(fresh.period.rev,saved.rev);
   assert.equal(fresh.draft.scale_id,scaleId);
   if(previousMatrixId){assert.equal(fresh.draft.previous.matrix_id,previousMatrixId);assert(!fresh.draft.can_confirm)}
   await root.getByRole('button',{name:'Обновить предпросмотр',exact:true}).waitFor();await ready(page);
   await captureReleaseCard(page,root,evidenceDir,'matrix-prepare-'+(previousMatrixId?'next':'current')+'-'+width);
   console.log('LC95_RELEASE1B_MATRIX_PREPARE_BROWSER_OK',width,previousMatrixId?'next':'current');
   return saved;
  });
 }
 async function matrixSelectionControls(page,root){
  const section=root.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Настроить перечень$/})});
  assert.equal(await section.count(),1);await section.locator('summary').click();
  const picker=section.locator('fieldset');await picker.waitFor();
  const selected=()=>picker.locator('[data-key]').evaluateAll(ns=>ns.filter(n=>n.querySelector('input[type="checkbox"]').checked).map(n=>n.dataset.key));
  return {section,picker,selected};
 }
 async function selectMatrixDraft({login,password,unitId,month,periodId,expectedRevision,keys,reason}){
  return withMatrixMonth({login,password,width:390,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period.id,periodId);assert.equal(d.period.rev,expectedRevision);assert(d.draft);
   const {section,picker,selected}=await matrixSelectionControls(page,root);
   await picker.getByRole('button',{name:'Снять все',exact:true}).click();assert.deepEqual(await selected(),[]);
   for(const key of keys)await field(picker,'period_'+key).check();
   assert.deepEqual(await selected(),keys);
   await field(section,'reason').fill(reason);
   await captureReleaseCard(page,section,evidenceDir,'matrix-selection-filled-390');
   const [edited,reloaded]=await Promise.all([wait(page,'matrix/period/selection','POST'),wait(page,'matrix/periods','GET',scope),section.getByRole('button',{name:'Сохранить перечень',exact:true}).click()]);
   assert.deepEqual(edited.request().postDataJSON(),{...scope,expected_revision:expectedRevision,keys,reason});
   const saved=await checked(edited),fresh=await checked(reloaded);
   assert.equal(saved.id,periodId);assert(saved.manual);assert.equal(fresh.period.rev,saved.rev);
   assert.deepEqual(fresh.draft.selected,keys);assert(fresh.draft.can_confirm);
   await page.waitForFunction(()=>![...document.querySelectorAll('#content details[open] > summary')].some(s=>s.textContent==='Настроить перечень'));
   await root.getByRole('button',{name:'Подтвердить месяц и открыть лист',exact:true}).waitFor();await ready(page);
   console.log('LC95_RELEASE1B_MATRIX_SELECTION_BROWSER_OK',390);
   return saved;
  });
 }
 async function confirmMatrixDraft({login,password,unitId,month,periodId,expectedRevision,keys,token}){
  return withMatrixMonth({login,password,width:1440,unitId,month},async({page,content,root,d,scope})=>{
   assert.equal(d.period.id,periodId);assert.equal(d.period.rev,expectedRevision);assert.deepEqual(d.draft.selected,keys);assert(d.draft.can_confirm);assert.equal(d.draft.token,token);
   const [confirmed,detail]=await Promise.all([wait(page,'matrix/period/confirm','POST'),wait(page,'matrix/detail','GET'),root.getByRole('button',{name:'Подтвердить месяц и открыть лист',exact:true}).click()]);
   assert.deepEqual(confirmed.request().postDataJSON(),{...scope,expected_revision:expectedRevision,token});
   const saved=await checked(confirmed),sheet=await checked(detail);
   assert.equal(saved.id,periodId);assert.equal(saved.state,'active');assert(saved.matrix_id);
   assert.equal(sheet.id,saved.matrix_id);assert.equal(sheet.monthly,month);
   assert.deepEqual(sheet.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})),d.draft.columns.map(c=>({skill_id:c.skill_id,document_id:c.document_id})));
   assert.deepEqual(sheet.roster.map(x=>x.person_id),d.draft.roster.map(x=>x.person_id));
   const table=content.locator('[data-matrix-sheet=full]');await table.waitFor();await ready(page);
   assert.equal(await table.locator('tbody tr').count(),sheet.roster.length+4);
   await captureReleaseCard(page,table,evidenceDir,'matrix-confirmed-1440');
   console.log('LC95_RELEASE1B_MATRIX_CONFIRM_BROWSER_OK',1440);
   return saved;
  });
 }
 async function matrixLayoutControls(page,root,scope,revision){
  const tools=root.locator(':scope > details').filter({has:page.locator('summary').filter({hasText:/^Подбор компетенций и шаблоны$/})});
  assert.equal(await tools.count(),1);await tools.locator('summary').click();
  const [response]=await Promise.all([wait(page,'matrix/period/layout','GET',scope),tools.getByRole('button',{name:'Открыть инструменты конструктора',exact:true}).click()]);
  const d=await checked(response);assert.equal(d.period_revision,revision);
  await tools.getByRole('heading',{name:'Подбор перечня',exact:true}).waitFor();
  return {tools,d};
 }
 async function saveMatrixTemplate({login,password,unitId,month,expectedRevision,keys,name,reason}){
  return withMatrixMonth({login,password,width:1440,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period.rev,expectedRevision);assert.deepEqual(d.draft.selected,keys);assert(!d.draft.can_confirm);
   const {tools}=await matrixLayoutControls(page,root,scope,expectedRevision);
   const section=tools.locator('details').filter({has:page.locator('summary').filter({hasText:/^Сохранить текущий перечень как новый шаблон$/})});
   assert.equal(await section.count(),1);await section.locator('summary').click();await field(section,'name').fill(name);await field(section,'reason').fill(reason);
   const [saved,reloaded]=await Promise.all([wait(page,'matrix/layout/save','POST'),wait(page,'matrix/period/layout','GET',scope),section.getByRole('button',{name:'Создать шаблон',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{...scope,id:null,expected_revision:0,name,keys,reason});
   const result=await checked(saved),fresh=await checked(reloaded);
   assert.equal(fresh.period_revision,expectedRevision,'Saving a template must not modify the period');
   assert(result.usable);assert.deepEqual(result.keys,keys);assert(fresh.templates.some(t=>t.id===result.id&&t.rev===result.rev&&t.name===name));
   const source=field(tools,'layout_source');await source.waitFor();
   // An older select may still exist while the layout options refresh.
   await source.locator('option[value="template:'+result.id+'"]').waitFor({state:'attached'});
   assert((await source.locator('option').evaluateAll(ns=>ns.map(n=>n.value))).includes('template:'+result.id));
   await captureReleaseCard(page,tools,evidenceDir,'matrix-template-saved-1440');
   console.log('LC95_RELEASE1B_MATRIX_TEMPLATE_SAVE_BROWSER_OK',1440);
   return result;
  });
 }
 async function applyMatrixTemplate({login,password,unitId,month,periodId,expectedRevision,template,keys,reason}){
  return withMatrixMonth({login,password,width:390,unitId,month},async({page,root,d,scope})=>{
   assert.equal(d.period.id,periodId);assert.equal(d.period.rev,expectedRevision);assert(!d.draft.can_confirm);
   const {tools,d:options}=await matrixLayoutControls(page,root,scope,expectedRevision);
   assert(options.templates.some(t=>t.id===template.id&&t.rev===template.rev&&t.usable));
   const {section,selected}=await matrixSelectionControls(page,root);
   await field(tools,'layout_source').selectOption('template:'+template.id);
   await tools.getByRole('button',{name:'Загрузить перечень',exact:true}).click();
   assert.deepEqual(await selected(),keys);
   await field(section,'reason').fill(reason);
   await captureReleaseCard(page,section,evidenceDir,'matrix-template-apply-filled-390');
   const [applied,reloaded]=await Promise.all([wait(page,'matrix/layout/apply','POST'),wait(page,'matrix/periods','GET',scope),section.getByRole('button',{name:'Сохранить перечень',exact:true}).click()]);
   assert.deepEqual(applied.request().postDataJSON(),{...scope,expected_revision:expectedRevision,source:'template',source_id:template.id,source_revision:template.rev,reason});
   const saved=await checked(applied),fresh=await checked(reloaded);
   assert.equal(saved.id,periodId);assert(saved.manual);assert.equal(fresh.period.rev,saved.rev);
   assert.deepEqual(fresh.draft.selected,keys);assert(!fresh.draft.can_confirm);
   assert.equal(fresh.draft.previous.matrix_id,d.draft.previous.matrix_id);
   assert.deepEqual(fresh.draft.training,d.draft.training);
   await page.waitForFunction(()=>![...document.querySelectorAll('#content details[open] > summary')].some(s=>s.textContent==='Настроить перечень'));
   assert.equal(await root.getByRole('button',{name:'Подтвердить месяц и открыть лист',exact:true}).count(),0);
   await captureReleaseCard(page,root,evidenceDir,'matrix-template-applied-390');
   console.log('LC95_RELEASE1B_MATRIX_TEMPLATE_APPLY_BROWSER_OK',390);
   return saved;
  });
 }

 // RELEASE-1B: real author sessions and the actual isolated document editor.
 // The fixtures are synthetic; use only the authorized document workflow.
 async function withLibraryProfile({login,password,width},fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await field(page.locator('#login'),'login').fill(login);await field(page.locator('#login'),'password').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
   const {user}=await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content');
   const go=async(action,endpoint,query)=>{
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    const nav=await nativeRoute(page,action);
    const [response]=await Promise.all([wait(page,endpoint,'GET',query),nav.click()]);
    const result=await checked(response);await ready(page);return result;
   };
   const valueRow=async(label,value)=>{
    const row=content.locator('tbody tr').filter({has:page.locator('td[data-label="'+label+'"]').filter({has:page.getByText(value,{exact:true})})});
    await row.first().waitFor({state:'visible'});assert.equal(await row.count(),1);return row;
   };
   const result=await fn({page,content,go,valueRow,user});
   assert.deepEqual(errors,[]);assert.equal(await page.locator('#status.error:visible').count(),0);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),width+' library document overflow');
   return result;
  }finally{await ctx.close()}
 }
 // Never suppress page overflow or compare only the final opened section.
 // The compact summary must keep every value and action in its own region.
 async function assertUx16Layout(panel,width,tag,wide=false){
  const m=await panel.evaluate((n,wide)=>{
   const w=n.querySelector(':scope > .tablewrap'),row=w?.querySelector('tbody tr');
   return {page:document.documentElement.scrollWidth,viewport:innerWidth,client:w?.clientWidth??null,scroll:w?.scrollWidth??null,mode:row?getComputedStyle(row).display:null,labels:row?[...row.cells].every(c=>!!c.dataset.label&&c.getBoundingClientRect().width>0):false,overflow:w?getComputedStyle(w).overflowX:null};
  },wide);
  assert(m.page<=m.viewport+2,tag+' document overflow '+width+' '+JSON.stringify(m));
  assert(m.labels,tag+' cells '+width);
  if(wide)assert(['auto','scroll'].includes(m.overflow),tag+' own scrolling region');
  else if(width<=1024){assert.equal(m.mode,'grid',tag+' responsive register');assert(m.scroll<=m.client+2,tag+' register overflow '+width+' '+JSON.stringify(m))}
 }
 async function inspectUx16Competency({chief,shift,grantId,bindingId,matrix,coverage,gap,missing},dir,phase){
  const checks=[];
  for(const width of [1440,1024,390,320]){
   await withLibraryProfile({...chief,width},async({page,content,go})=>{
    const d=await go('lc9.leadership.view.shifts','center/role-view',{}),scope=d.choice.grant_id;
    const block=content.locator('[data-lc9-role-section="shift_matrix_summary"]');await block.waitFor();
    const [r]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:scope,section:'shift_matrix_summary'}),block.getByRole('button',{name:'Все записи · '+d.sections.find(s=>s.id==='shift_matrix_summary').total,exact:true}).click()]);
    const sums=await checked(r);assert(sums.items.some(x=>x.key===bindingId));await ready(page);
    const summary=content.locator('[data-scoped-competency-summary="shift_matrix_summary"]'),row=summary.locator('tbody tr').filter({has:page.locator('[data-lc9-role-record="'+bindingId+'"]')});
    for(const k of ['required','met','gaps','unconfirmed','conflicts','excluded'])assert.equal(await row.locator('[data-competency-metric="'+k+'"]').getAttribute('data-value'),String(matrix[k]));
    await assertUx16Layout(summary,width,'chief matrix summary');
    await summary.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-chief-matrix-summary-'+phase+'-'+width+'.png'),animations:'disabled'});
    const section='shift_matrix:'+bindingId,[detail]=await Promise.all([wait(page,'center/role-evidence','GET',{grant_id:scope,section}),row.getByRole('button',{name:'Открыть матрицу смены',exact:true}).click()]);
    await checked(detail);const reader=content.locator('[data-scoped-competency-evidence="'+section+'"]');await reader.waitFor();await ready(page);
    // Exact row IDs may be on later pages. Verify the visible rows without
    // changing the selected scope, then verify every expected cell via pages.
    const expected=new Map([gap,missing].map(x=>[x.key,x]));let found=new Set();
    while(true){
     for(const [key,x] of expected){const rr=reader.locator('tbody tr').filter({has:page.locator('[data-competency-row="'+key+'"]')});if(await rr.count()){assert.equal(await rr.locator('[data-competency-actual]').getAttribute('data-competency-actual'),String(x.actual??''));assert.equal(await rr.locator('[data-competency-target]').getAttribute('data-competency-target'),String(x.target));assert.equal(await rr.locator('[data-competency-state]').getAttribute('data-competency-state'),x.status);found.add(key)}}
     if(found.size===expected.size)break;const next=reader.getByRole('button',{name:'Следующие записи',exact:true});assert(await next.count(),'Missing expected cells in paged shift evidence');const [p]=await Promise.all([wait(page,'center/role-evidence','GET',{section}),next.click()]);await checked(p);await ready(page);
    }
    await assertUx16Layout(reader,width,'chief matrix detail',true);
    await reader.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-chief-matrix-detail-'+phase+'-'+width+'.png'),animations:'disabled'});
    const [back]=await Promise.all([wait(page,'center/role-evidence','GET',{section:'shift_matrix_summary'}),reader.getByRole('button',{name:'← Назад к своду',exact:true}).click()]);await checked(back);await ready(page);
    const cb=content.locator('[data-lc9-role-section="shift_coverage"]');const [cr]=await Promise.all([wait(page,'center/role-evidence','GET',{section:'shift_coverage'}),cb.getByRole('button',{name:'Все записи · '+d.sections.find(s=>s.id==='shift_coverage').total,exact:true}).click()]);await checked(cr);
    const panel=content.locator('[data-scoped-competency-summary="shift_coverage"]'),cov=panel.locator('tbody tr').filter({has:page.locator('[data-lc9-role-record="'+coverage.key+'"]')});
    for(const k of ['minimum','qualified','qualification_shortfall','qualification_reserve'])assert.equal(await cov.locator('[data-competency-metric="'+k+'"]').getAttribute('data-value'),String(coverage[k]));
    assert((await panel.innerText()).includes('Доступность по графику не проверена'));
    await assertUx16Layout(panel,width,'chief coverage');
    await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-chief-coverage-'+phase+'-'+width+'.png'),animations:'disabled'});
   });
   await withLibraryProfile({...shift,width},async({page,content,go})=>{
    const d=await go('lc9.shift.view.matrix','lc9/shift-workspace',{grant_id:grantId});assert.equal(d.scope.grant_id,grantId);
    const block=content.locator('[data-shift-matrix-basis="monthly"]');await block.waitFor();
    for(const k of ['required','met','gaps','unconfirmed','conflicts','excluded'])assert.equal(await block.locator('[data-shift-matrix-metric="'+k+'"]').getAttribute('data-value'),String(matrix[k]));
    await block.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-shift-matrix-'+phase+'-'+width+'.png'),animations:'disabled'});
    const panel=content.locator('[data-shift-coverage]'),row=panel.locator('tbody tr').filter({has:page.locator('[data-coverage-key="'+coverage.key+'"]')});
    for(const k of ['minimum','qualified','qualification_shortfall','qualification_reserve'])assert.equal(await row.locator('[data-coverage-metric="'+k+'"]').getAttribute('data-value'),String(coverage[k]));
    assert((await panel.innerText()).includes('Доступность по графику не проверена'));
    await assertUx16Layout(panel,width,'shift coverage');
    await panel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-shift-coverage-'+phase+'-'+width+'.png'),animations:'disabled'});
   });
   checks.push({width,phase,exact:true});console.log('LC9_UX16_NONZERO_BOTH_CABINETS_OK',phase,width);
  }
  return checks;
 }
 async function inspectUx16MenuCycle({admin,shift,personId},dir){
  const code='LC81_TWI_SHIFT_HEAD',target='lc9.shift.view.matrix',results=[];
  const session=async(width,expected=null)=>withLibraryProfile({...shift,width},async({page,user,go})=>{
   const layout=user.lc9_navigation.menu.filter(x=>x.place!=='hidden'),keys=await page.locator('#nav [data-action]').evaluateAll(xs=>xs.map(n=>n.dataset.action));
   assert.deepEqual([...keys].sort(),layout.map(x=>x.action).sort());assert.equal(new Set(keys).size,keys.length);
   if(expected){
    assert.deepEqual(user.permissions,expected.permissions);assert.deepEqual(user.lc9_navigation.menu,expected.menu);
    assert.deepEqual(user.lc9_navigation.scoped_views,expected.views);assert.deepEqual(user.workspace_actions,expected.actions);
   }
   return {permissions:user.permissions,menu:user.lc9_navigation.menu,views:user.lc9_navigation.scoped_views,actions:user.workspace_actions};
  });
  const original=await session(1440);assert(original.menu.some(x=>x.action===target&&x.place==='main'));
  const publish=async(width,restore=null)=>withLibraryProfile({...admin,width},async({page,content,go})=>{
   const link=await nativeRoute(page,'lc9.access.manage');await link.click();await ready(page);
   await content.getByRole('button',{name:'Настройка штатных меню',exact:true}).click();await ready(page);
   await content.locator('[name="native_menu_code"]').selectOption(code);await content.getByRole('button',{name:'Открыть меню',exact:true}).click();
   const row=content.locator('.lc81-menu-editor-row[data-action="'+target+'"]');await row.waitFor();
   if(restore===null){
    assert.equal(await row.locator('select').nth(1).inputValue(),'auto');await row.locator('select').nth(1).selectOption('hidden');
   }else await content.getByRole('button',{name:'Вернуть версию '+restore,exact:true}).click();
   const label=restore===null?'Опубликовать меню':'Опубликовать восстановление',form=content.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
   await form.locator('[name=note]').fill('QA UX16 '+(restore===null?'publish':'restore'));await form.locator('[name=confirmed]').check();
   const [r]=await Promise.all([wait(page,'lc9/native-menu','POST'),form.getByRole('button',{name:label,exact:true}).click()]);const result=await checked(r);await ready(page);
   assert.equal(result.default_layout,restore!==null);
   await content.locator('[name=person_id]').selectOption(personId);const [read]=await Promise.all([wait(page,'admin/lc9-effective-access','GET',{person_id:personId}),content.getByRole('button',{name:'Проверить фактическое меню',exact:true}).click()]);const effective=await checked(read);
   const preview=content.getByRole('heading',{name:'Фактическое меню сотрудника',exact:true}).locator('xpath=..');await preview.waitFor();
   const names=await preview.locator('[data-preview=desktop] [data-action]').evaluateAll(xs=>xs.map(n=>n.dataset.action));
   assert.equal(names.includes(target),restore!==null);assert.deepEqual([...names].sort(),effective.navigation.menu.filter(x=>x.place!=='hidden').map(x=>x.action).sort());
   await preview.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux16-menu-'+(restore===null?'published':'restored')+'-'+width+'.png'),animations:'disabled'});
   return result;
  });
  const published=await publish(1440);assert.equal(published.items.find(x=>x.action===target).place,'hidden');
  for(const width of [1440,1024,390,320]){const v=await session(width);assert.deepEqual(v.permissions,original.permissions);assert(v.menu.find(x=>x.action===target).place==='hidden');assert(v.views.find(x=>x.action===target).place==='hidden');results.push({width,hidden:true})}
  const restored=await publish(390,0);assert.equal(restored.restored_from,0);
  for(const width of [1440,1024,390,320]){await session(width,original);results.find(x=>x.width===width).restored=true}
  // Both administrative events must be found in the protected journal,
  // with no mutation of the shift grant or policy.
  await withLibraryProfile({...admin,width:1440},async({page,content,go})=>{
   const data=await go('lc9.admin.journal','lc9/admin-journal',{});assert(data.some(x=>x.note==='QA UX16 publish'));assert(data.some(x=>x.note==='QA UX16 restore'));
   await content.locator('[name=journal_action]').fill('menu.publish');await content.locator('[data-journal-count]').waitFor();await ready(page);
   await page.screenshot({path:path.join(dir,'ux16-menu-journal-1440.png'),animations:'disabled'});
  });
  console.log('LC9_UX16_SCOPED_MENU_PUBLISH_RESTORE_FOUR_WIDTHS_OK',results.length);
  return results;
 }
 async function inspectUx15TwiRoutes({trainer,mentor,revisionId,assignmentId,fields},dir){
  const expect=fields.map(f=>[f.section+'.'+f.key,f.label,f.value.trim()?f.value:'Не заполнено в СОП']);
  assert.equal(expect.length,15);
  const checkReader=async(content,page,tag,width)=>{
   const reader=content.locator('[data-twi-revision="'+revisionId+'"]');await reader.waitFor();
   assert.equal(await reader.locator('[data-twi-field]').count(),15);
   const displayed=await reader.locator('[data-twi-field]').evaluateAll(xs=>xs.map(n=>[n.dataset.twiField,n.querySelector('dt').textContent,n.querySelector('dd').textContent]));
   assert.deepEqual(displayed,expect);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' overflow');
   await reader.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,'ux15-twi-'+tag+'-'+width+'.png'),animations:'disabled'});
   return displayed;
  };
  const checks=[];
  for(const width of [1440,1024,390,320]){
   const catalogFields=await withLibraryProfile({...trainer,width},async({page,content,go,valueRow})=>{
    const d=await go('sop.read_effective','resources',{action:'sop.read_effective'}),r=d.items.find(x=>(x.revision_id??x.id)===revisionId);assert(r);
    const row=await valueRow('Код',r.code),opened=wait(page,'library/current-card','GET',{document_id:r.document_id});await row.getByRole('button',{name:'Открыть СОП',exact:true}).click();
    const card=await checked(await opened);assert.equal(card.revision.revision_id,revisionId);
    const pending=wait(page,'library/detail','GET',{action:'sop.read_twi',id:revisionId});await content.locator('[data-tab="twi"]').click();
    const response=await checked(await pending);assert.equal(response.data.revision_id,revisionId);assert.deepEqual(response.data.fields,fields);
    await ready(page);return checkReader(content,page,'sop',width);
   });
   const assignedFields=await withLibraryProfile({...mentor,width},async({page,content,go})=>{
    const d=await go('plan.read','calendar/view',{mode:'plan'}),x=d.training_roles?.teaching?.items.find(x=>x.id===assignmentId);assert(x,'Expected assigned training is in My Plan');
    const item={key:'teaching:'+x.id,title:x.operation},selection=await selectPlanItem(content,item,'Я обучаю');
    const action=selection.locator('button.lcux-open');assert(['Назначить дату','Провести занятие'].includes(await action.innerText()));
    const pending=wait(page,'training/twi','GET',{id:assignmentId});await action.click();const material=await checked(await pending);
    assert.equal(material.revision_id,revisionId);assert.deepEqual(material.fields,fields);
    await ready(page);return checkReader(content,page,'assignment',width);
   });
   assert.deepEqual(assignedFields,catalogFields);checks.push({width,fields:15,same_revision:true});
   console.log('LC9_UX15_TWI_EXACT_TWO_ROUTES_OK',width);
  }
  return checks;
 }
 async function waitLibraryEditor(page){
  const host=page.locator('#lc81-library-host'),frame=host.locator('#lc81-editor-frame');
  await frame.waitFor();assert.equal(await frame.getAttribute('sandbox'),'allow-scripts allow-modals');
  const editor=await (await frame.elementHandle()).contentFrame();assert(editor);
  await editor.locator('#lc-editor-status').filter({hasText:'Рабочая копия готова'}).waitFor({timeout:40000});
  assert.equal(await editor.evaluate(()=>window.origin),'null');
  return {host,editor};
 }
 async function closeLibraryEditor(page,host){
  page.removeAllListeners('dialog');page.once('dialog',d=>d.accept());
  await host.getByRole('button',{name:'Закрыть редактор',exact:true}).click();
  await host.waitFor({state:'detached'});await ready(page);
  page.on('dialog',d=>d.dismiss());
 }
 async function saveImportedLibraryDraft({login,password,width,packet}){
  return withLibraryProfile({login,password,width},async({page,content,go})=>{
   const kind=packet.context.kind;
   const info=await go(kind==='sop'?'sop.constructor':'frv.read','library/info',{kind});
   assert(info.can_prepare);assert(info.operations.some(o=>o.id===packet.context.operation_id));
   const root=content.getByRole('heading',{name:kind==='sop'?'Новый СОП':'Новое исследование ФРВ',exact:true}).locator('xpath=..');
   await root.waitFor();await field(root,'create_operation').selectOption(packet.context.operation_id);
   await root.getByRole('button',{name:'Импорт JSON',exact:true}).waitFor();
   const [opened]=await Promise.all([wait(page,'library/open','POST'),root.locator('input[type=file]').setInputFiles({name:'lc9-synthetic-'+kind+'.json',mimeType:'application/json',buffer:Buffer.from(packet.text)})]);
   assert.deepEqual(opened.request().postDataJSON(),packet.context);
   const context=await checked(opened);assert.equal(context.expected_revision,packet.expected_revision);
   const host=page.locator('#lc81-library-host'),preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');
   await preview.waitFor();
   assert((await preview.innerText()).includes('Исходный статус файла не подтверждает согласование или завершение в каталоге.'));
   await field(preview,'library_title').fill(packet.title);
   if(kind==='sop')await field(preview,'library_code').fill(packet.code);
   else await field(preview,'library_observed').fill(packet.observed_at);
   await captureReleaseCard(page,preview,evidenceDir,'library-'+kind+'-import-preview-'+width);
   const [saved]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:'Сохранить новый черновик',exact:true}).click()]);
   const {request_id,...sent}=saved.request().postDataJSON(),{request_id:fixtureId,...expected}=packet;
   assert(request_id);assert.deepEqual(sent,expected);
   const result=await checked(saved);assert.equal(result.state,'draft');assert(result.id);
   if(kind==='sop')assert(result.revision_id);else assert.equal(result.revision_id,null);
   await host.waitFor({state:'detached'});await ready(page);
   console.log('LC95_RELEASE1B_LIBRARY_IMPORT_BROWSER_SAVE_OK',kind,width);
   return result;
  });
 }
 async function openAuthorSop({page,go,valueRow,doc,code}){
  const registry=await go('sop.read_history','resources',{action:'sop.read_history'});
  const item=registry.items.find(x=>x.document_id===doc.id&&x.revision_id===doc.revision_id);
  assert(item&&item.code===code&&item.state==='draft'&&item.can_edit);
  const row=await valueRow('Код',code);
  return {item,row};
 }
 async function saveAuthorPassport({login,password,doc,code,day,format}){
  return withLibraryProfile({login,password,width:390},async session=>{
   const {page,content}=session;
   const open=async()=>{
    const {row}=await openAuthorSop({...session,doc,code});
    const [response]=await Promise.all([wait(page,'library/card','GET',{id:doc.revision_id}),row.getByRole('button',{name:'Карточка СОП',exact:true}).click()]);
    const d=await checked(response);assert.equal(d.revision.revision_id,doc.revision_id);assert.equal(d.revision.state,'draft');
    const card=content.getByRole('heading',{name:'Карточка СОП · '+code+' · v'+d.revision.version_no,exact:true}).locator('xpath=..');await card.waitFor();
    await card.locator('button[data-tab="passport"]').click();
    const body=card.locator(':scope > .lc81-card-tabs').locator('xpath=following-sibling::*[1]');
    await body.getByRole('heading',{name:'Паспорт',exact:true}).waitFor();await ready(page);
    return {d,body,card};
   };
   const {d,body}=await open();assert.equal(d.revision.document_rev,doc.rev);assert(d.revision.can_passport);
   const section=body.locator('details').filter({has:page.locator('summary').filter({hasText:/^Паспорт СОП$/})});
   assert.equal(await section.count(),1);await section.locator('summary').click();
   await field(section,'format').selectOption(format);await field(section,'changed').fill(day);
   await captureReleaseCard(page,section,evidenceDir,'sop-passport-filled-390');
   const [saved]=await Promise.all([wait(page,'library/passport','POST'),section.getByRole('button',{name:'Сохранить паспорт',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{id:doc.id,revision_id:doc.revision_id,expected_revision:doc.rev,print_format:format,changed_on:day});
   const result=await checked(saved);assert.equal(result.id,doc.id);assert.equal(result.revision_id,doc.revision_id);assert.equal(result.rev,doc.rev+1);
   await section.waitFor({state:'detached'});await ready(page);
   const fresh=await open();assert.equal(fresh.d.revision.document_rev,result.rev);
   assert.equal(fresh.d.revision.print_format,format);assert.equal(fresh.d.revision.changed_on,day);
   const text=await fresh.body.innerText();assert(text.includes(format==='portrait'?'Вертикальный':'Горизонтальный'));assert(text.includes(day));
   await captureReleaseCard(page,fresh.card,evidenceDir,'sop-passport-persisted-390');
   console.log('LC95_RELEASE1B_SOP_PASSPORT_CARD_SAVE_REOPEN_OK',390);
   return result;
  });
 }
 async function editAuthorSop({login,password,doc,code,action}){
  const saved=await withLibraryProfile({login,password,width:1440},async session=>{
   const {page}=session,{row,item}=await openAuthorSop({...session,doc,code});
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.context.command,'save');assert.equal(d.context.id,doc.id);assert.equal(d.context.revision_id,doc.revision_id);assert.equal(d.expected_revision,doc.rev);
   const old=JSON.parse(d.text),step=old.constructor.steps[0];
   assert(step.hasPhoto&&step.action!==action);
   const {editor,host}=await waitLibraryEditor(page);
   const input=editor.locator('[data-step-field=action]').first();assert.equal(await input.inputValue(),step.action);
   assert(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData));
   await input.fill(action);await input.blur();
   assert.equal(await input.inputValue(),action);
   await captureReleaseCard(page,host,evidenceDir,'sop-editor-changed-1440');
   await editor.locator('#lc-editor-send').click();
   const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
   const [saved]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:'Сохранить изменения черновика',exact:true}).click()]);
   const sent=saved.request().postDataJSON(),raw=JSON.parse(sent.text),next=raw.constructor.steps[0];
   assert.deepEqual(sent.context,d.context);assert.equal(sent.expected_revision,doc.rev);assert.equal(sent.title,item.title);assert.equal(sent.code,null);
   assert.equal(raw.constructor.steps.length,old.constructor.steps.length);assert.equal(next.action,action);
   assert.equal(next.reason,step.reason);assert.equal(next.durationSeconds,step.durationSeconds);assert(next.keyMoments.includes(step.keyMoments[0]));
   assert(next.hasPhoto&&Object.keys(raw.photoAssets).length===Object.keys(old.photoAssets).length);
   const result=await checked(saved);assert.equal(result.id,doc.id);assert.equal(result.revision_id,doc.revision_id);assert.equal(result.rev,doc.rev+1);assert.equal(result.state,'draft');
   await host.waitFor({state:'detached'});await ready(page);
   return result;
  });
  await withLibraryProfile({login,password,width:390},async session=>{
   const {page}=session,{row}=await openAuthorSop({...session,doc:saved,code});
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened),raw=JSON.parse(d.text);
   assert.equal(d.context.revision_id,saved.revision_id);assert.equal(d.expected_revision,saved.rev);assert.equal(raw.constructor.steps[0].action,action);assert(raw.constructor.steps[0].hasPhoto);
   const {editor,host}=await waitLibraryEditor(page);
   assert.equal(await editor.locator('[data-step-field=action]').first().inputValue(),action);
   assert(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData));
   await captureReleaseCard(page,host,evidenceDir,'sop-editor-reopened-390');
   await closeLibraryEditor(page,host);
   console.log('LC95_RELEASE1B_SOP_EDITOR_CHANGE_REOPEN_OK',1440,390);
  });
  return saved;
 }
 async function openFrvRegistry({go,valueRow,study,title,state}){
  const data=await go('frv.read','resources',{action:'frv.read'}),item=data.items.find(x=>x.id===study.id);
  assert(item&&item.title===title&&item.state===state&&item.can_summary);
  const row=await valueRow('Название',title);return {item,row};
 }
 async function checkFrvPhaseText(root,expected){
  const labels={baseline:'До улучшения',improved:'После улучшения',unassigned:'Без группы'};
  const cells=root.locator('td[data-label="Фаза"]');
  await cells.first().waitFor({state:'visible'});
  assert.deepEqual(await cells.allTextContents(),expected.cycles.map(c=>labels[c.phase]));
 }
 async function checkFrvSummary(page,row,id,expected){
  const [detail]=await Promise.all([wait(page,'library/detail','GET',{action:'frv.read_summary',id}),row.getByRole('button',{name:'Замеры',exact:true}).click()]);
  const {data}=await checked(detail);assert.deepEqual(data,expected);
  await row.getByText(/Фактические замеры · полных до:/).waitFor();
  assert((await row.innerText()).includes('после: '+expected.improvedCount+' · незаполнено: '+expected.missing));
  await checkFrvPhaseText(row,expected);
  return data;
 }
 async function finalizeAuthorFrv({login,password,study,title,summary}){
  return withLibraryProfile({login,password,width:1440},async session=>{
   const {page}=session,{row,item}=await openFrvRegistry({...session,study,title,state:'draft'});
   assert(item.can_edit&&item.can_finalize);assert.equal(item.rev,study.rev);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened);assert.equal(d.context.id,study.id);assert.equal(d.expected_revision,study.rev);assert.equal(JSON.parse(d.text).cycles.length,summary.cycles.length);
   const {host}=await waitLibraryEditor(page);await captureReleaseCard(page,host,evidenceDir,'frv-editor-reopened-1440');await closeLibraryEditor(page,host);
   await checkFrvSummary(page,row,study.id,summary);
   const section=row.locator('details').filter({has:page.locator('summary').filter({hasText:/^Завершить исследование$/})});
   assert.equal(await section.count(),1);await section.locator('summary').click();
   const note='Учебная фиксация фактических циклов';
   await field(section,'note').fill(note);
   await captureReleaseCard(page,row,evidenceDir,'frv-finalize-filled-1440');
   const [saved]=await Promise.all([wait(page,'library/finalize','POST'),section.getByRole('button',{name:'Подтвердить завершение',exact:true}).click()]);
   assert.deepEqual(saved.request().postDataJSON(),{id:study.id,expected_revision:study.rev,note});
   const result=await checked(saved);assert.equal(result.id,study.id);assert.equal(result.rev,study.rev+1);assert.equal(result.state,'final');
   await section.waitFor({state:'detached'});await ready(page);
   const fresh=await openFrvRegistry({...session,study:result,title,state:'final'});
   assert(!fresh.item.can_edit&&!fresh.item.can_finalize);assert.equal(await fresh.row.getByRole('button',{name:'Открыть редактор',exact:true}).count(),0);
   await checkFrvSummary(page,fresh.row,study.id,summary);
   await captureReleaseCard(page,fresh.row,evidenceDir,'frv-finalized-1440');
   console.log('LC95_RELEASE1B_FRV_FINALIZE_REOPEN_OK',1440);
   return result;
  });
 }
 async function createSopFromAuthorFrv({login,password,study,frvTitle,title,code,operationId,summary,planned,observed}){
  return withLibraryProfile({login,password,width:390},async session=>{
   const {page}=session,{row,item}=await openFrvRegistry({...session,study,title:frvTitle,state:'final'});
   assert(item.can_create_sop);await checkFrvSummary(page,row,study.id,summary);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Создать СОП из ФРВ',exact:true}).click()]);
   const d=await checked(opened);
   assert.deepEqual(d.context,{kind:'sop',command:'create',id:null,revision_id:null,operation_id:operationId,origin_id:study.id,origin_revision:study.rev});
   assert.equal(d.expected_revision,0);
   const first=JSON.parse(d.text).constructor.steps[0];assert.equal(first.durationSeconds,planned);assert.equal(first.frvSource.observedTimeSec,observed);assert.equal(first.frvSource.projectTimeSec,planned);
   const {editor,host}=await waitLibraryEditor(page);assert.equal(await editor.locator('[data-step-field=action]').first().inputValue(),first.action);
   await captureReleaseCard(page,host,evidenceDir,'frv-to-sop-editor-390');
   await editor.locator('#lc-editor-send').click();
   const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
   await field(preview,'library_title').fill(title);await field(preview,'library_code').fill(code);
   assert((await preview.innerText()).includes('Связь сохранится с черновиком'));
   const [saved]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:'Сохранить новый черновик',exact:true}).click()]);
   const sent=saved.request().postDataJSON(),step=JSON.parse(sent.text).constructor.steps[0];
   assert.deepEqual(sent.context,d.context);assert.equal(sent.title,title);assert.equal(sent.code,code);assert.equal(step.durationSeconds,planned);
   const doc=await checked(saved);assert.equal(doc.state,'draft');assert(doc.revision_id);await host.waitFor({state:'detached'});await ready(page);
   const {row:docRow}=await openAuthorSop({...session,doc,code});
   const [cardResponse]=await Promise.all([wait(page,'library/card','GET',{id:doc.revision_id}),docRow.getByRole('button',{name:'Карточка СОП',exact:true}).click()]);
   const card=await checked(cardResponse);assert.equal(card.revision.revision_id,doc.revision_id);assert(card.origin);
   const root=session.content.getByRole('heading',{name:'Карточка СОП · '+code+' · v'+card.revision.version_no,exact:true}).locator('xpath=..');
   await root.waitFor();
   const [originResponse]=await Promise.all([wait(page,'library/origin','GET',{id:doc.revision_id}),root.locator('button[data-tab="frv"]').click()]);
   const source=await checked(originResponse);assert.equal(source.study_id,study.id);assert(source.current);assert.deepEqual(source.summary,summary);
   const sourcePanel=root.getByRole('heading',{name:'Сохранённый снимок исходного ФРВ',exact:true}).locator('xpath=..');await sourcePanel.waitFor();
   await checkFrvPhaseText(sourcePanel,summary);
   await captureReleaseCard(page,sourcePanel,evidenceDir,'frv-to-sop-origin-390');
   console.log('LC95_RELEASE1B_FRV_TO_SOP_ORIGIN_BROWSER_OK',390);
   return doc;
  });
 }

 // RELEASE-1B: hand-enter measured cycles in the real isolated FRV
 // editor; use actual controls, never state assignment or a fabricated POST.
 const frvField=(editor,ci,oi,key)=>editor.locator('#frvStudyCycles [data-fs="'+key+'"][data-ci="'+ci+'"][data-oi="'+oi+'"]');
 const measuredShape=raw=>raw.cycles.map(c=>({id:c.id,phase:c.phase,observations:c.observations.map(o=>({id:o.id,action:o.actionRaw,seconds:o.durationSec,category:o.valueType,inSop:o.standardCandidate,comment:o.comment??''}))}));
 function assertManualFrv(raw,{after,approved,stale,observed,planned,previous=null}){
  assert.equal(raw.schemaVersion,'FRV-1.3');assert.equal(raw.study.operationId,'Первая операция TWI');
  assert.equal(raw.study.workplace,'Учебный стенд ФРВ');assert.equal(raw.study.studyId,'QA-RELEASE1B-MANUAL-FRV');
  assert.equal(raw.study.processDescription,'Ручная фиксация времени проверки и ожидания');
  const shape=measuredShape(raw);
  assert.deepEqual(shape.map(c=>c.phase),['baseline','improved']);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.seconds)),[[32,8],[after,4]]);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.action)),[['Контроль детали','Ожидание'],['Контроль детали','Ожидание']]);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.category)),[['VA','WAIT'],['VA','WAIT']]);
  assert.deepEqual(shape.map(c=>c.observations.map(o=>o.inSop)),[[true,false],[true,false]]);
  assert.equal(shape[0].observations[0].comment,'Учебное наблюдение');
  const ids=shape.flatMap(c=>c.observations.map(o=>o.id));assert(ids.every(Boolean));assert.equal(new Set(ids).size,4);
  if(previous){
   const expected=measuredShape(previous);expected[1].observations[0].seconds=after;
   assert.deepEqual(shape,expected,'Editing must preserve every other measurement and its identity');
  }
  assert.equal(raw.comparisonApproved,approved);
  assert(raw.standard);assert.equal(raw.standard.outdated,stale);assert.equal(raw.standard.steps.length,1);
  const step=raw.standard.steps[0];assert.equal(step.action,'Контроль детали');
  assert.equal(step.observedTimeSec,observed);assert.equal(step.plannedTimeSec,planned);
  assert.deepEqual(step.sourceObservationIds,[shape[0].observations[0].id,shape[1].observations[0].id]);
  assert.equal(step.keyMoment,'Учебный ключевой момент');assert.equal(step.reason,'Учебное основание');
  return shape;
 }
 async function approveManualFrvComparison(editor,expectedAfter,expectedDelta){
  const approval=editor.locator('#frv34CompareApproved');await approval.waitFor({state:'attached'});
  const details=approval.locator('xpath=ancestor::details[1]');
  if(!await details.evaluate(e=>e.open))await details.locator('summary').click();
  assert(!await approval.isChecked());await approval.check();
  const actual=await editor.evaluate(()=>frv34AnalyticsData().comparison);
  assert(actual.approved&&actual.comparable);assert.equal(actual.baselineSec,40);
  assert.equal(actual.improvedSec,expectedAfter);assert.equal(actual.deltaSec,expectedDelta);
 }
 async function prepareManualFrvStandard(editor,observed,planned){
  await editor.locator('#frvStudyMakeSokBtn').click();
  const rows=editor.locator('[data-frvs-step="plannedTimeSec"]');await rows.first().waitFor();
  assert.equal(await rows.count(),1);assert.equal(Number(await rows.first().inputValue()),observed);
  await rows.first().fill(String(planned));
  await editor.locator('[data-frvs-step="keyMoment"]').first().fill('Учебный ключевой момент');
  await editor.locator('[data-frvs-step="reason"]').first().fill('Учебное основание');
  assert.equal(Number(await rows.first().inputValue()),planned);
 }
 async function saveManualFrvEditor({page,editor,host,context,revision,title,day,previous=null,expected,tag}){
  await editor.locator('#lc-editor-send').click();
  const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
  if(previous){
   assert.equal(await field(preview,'library_title').inputValue(),title);
   assert.equal(await field(preview,'library_observed').inputValue(),day);
  }else{
   await field(preview,'library_title').fill(title);await field(preview,'library_observed').fill(day);
  }
  assert((await preview.innerText()).includes('Циклов: 2'));
  const [response]=await Promise.all([wait(page,'library/save','POST'),preview.getByRole('button',{name:previous?'Сохранить изменения черновика':'Сохранить новый черновик',exact:true}).click()]);
  const sent=response.request().postDataJSON();assert(sent.request_id);
  assert.deepEqual(sent.context,context);assert.equal(sent.expected_revision,revision);
  assert.equal(sent.title,title);assert.equal(sent.observed_at,day);assert.equal(sent.code,null);
  const raw=JSON.parse(sent.text);assertManualFrv(raw,{...expected,previous});
  const result=await checked(response);assert.equal(result.state,'draft');assert.equal(result.revision_id,null);assert.equal(result.rev,revision+1);
  if(previous)assert.equal(result.id,context.id);
  await host.waitFor({state:'detached'});await ready(page);
  console.log('LC95_RELEASE1B_FRV_MANUAL_EDITOR_PERSIST_OK',tag);
  return {study:result,raw,text:sent.text};
 }
 async function createManualFrv({login,password,operationId,title,day}){
  return withLibraryProfile({login,password,width:1440},async({page,content,go})=>{
   const info=await go('frv.read','library/info',{kind:'frv'});
   assert(info.can_prepare&&info.operations.some(x=>x.id===operationId));
   const root=content.getByRole('heading',{name:'Новое исследование ФРВ',exact:true}).locator('xpath=..');
   await field(root,'create_operation').selectOption(operationId);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),root.getByRole('button',{name:'Открыть конструктор',exact:true}).click()]);
   const d=await checked(opened);
   assert.deepEqual(d.context,{kind:'frv',command:'create',id:null,revision_id:null,operation_id:operationId,origin_id:null,origin_revision:null});
   assert.equal(d.expected_revision,0);assert.equal(d.text,null);
   const {editor,host}=await waitLibraryEditor(page);
   assert.equal(await editor.locator('#frvs-operationId').inputValue(),'Первая операция TWI');
   await editor.locator('#frvs-studyId').fill('QA-RELEASE1B-MANUAL-FRV');
   await editor.locator('#frvs-workplace').fill('Учебный стенд ФРВ');
   await editor.locator('#frvs-processDescription').fill('Ручная фиксация времени проверки и ожидания');
   assert.equal(await editor.locator('#frvStudyCycles [data-fs="actionRaw"]').count(),1);
   const setRow=async(oi,action,seconds,category)=>{
    await frvField(editor,0,oi,'actionRaw').fill(action);
    await frvField(editor,0,oi,'durationSec').fill(String(seconds));
    await frvField(editor,0,oi,'valueType').selectOption(category);
   };
   await setRow(0,'Контроль детали',32,'VA');
   await frvField(editor,0,0,'comment').fill('Учебное наблюдение');
   await editor.locator('#frvStudyAddRowBtn').click();
   await setRow(1,'Ожидание',8,'WAIT');
   assert(await frvField(editor,0,0,'standardCandidate').isChecked());assert(!await frvField(editor,0,1,'standardCandidate').isChecked());
   await editor.locator('[data-frvs-phase="0"]').selectOption('baseline');
   await editor.locator('[data-frvs-repeat="0"]').click();
   assert.equal(await editor.locator('#frvStudyCycles [data-fs="actionRaw"]').count(),4);
   for(const [oi,action] of ['Контроль детали','Ожидание'].entries()){
    assert.equal(await frvField(editor,1,oi,'actionRaw').inputValue(),action);
    assert.equal(await frvField(editor,1,oi,'durationSec').inputValue(),'','Repeated cycle must never copy the measured time');
   }
   await captureReleaseCard(page,editor.locator('[data-frvs-cycle="1"]'),evidenceDir,'frv-manual-repeated-unmeasured-1440');
   await editor.locator('[data-frvs-phase="1"]').selectOption('improved');
   await frvField(editor,1,0,'durationSec').fill('24');await frvField(editor,1,1,'durationSec').fill('4');
   const unapproved=await editor.evaluate(()=>frv34AnalyticsData().comparison);
   assert.equal(unapproved.baselineSec,40);assert.equal(unapproved.improvedSec,28);assert(!unapproved.comparable);assert.equal(unapproved.deltaSec,null);
   await approveManualFrvComparison(editor,28,12);
   await prepareManualFrvStandard(editor,28,22);
   await captureReleaseCard(page,editor.locator('#frvStudyDraftSteps'),evidenceDir,'frv-manual-standard-1440');
   return saveManualFrvEditor({page,editor,host,context:d.context,revision:0,title,day,expected:{after:24,approved:true,stale:false,observed:28,planned:22},tag:'create-1440'});
  });
 }
 async function changeManualFrv({login,password,title,day,prior,regenerate=false}){
  const width=regenerate?1440:390;
  return withLibraryProfile({login,password,width},async session=>{
   const {page}=session,{row,item}=await openFrvRegistry({...session,study:prior.study,title,state:'draft'});
   assert(item.can_edit);assert.equal(item.rev,prior.study.rev);
   const [opened]=await Promise.all([wait(page,'library/open','POST'),row.getByRole('button',{name:'Открыть редактор',exact:true}).click()]);
   const d=await checked(opened);
   assert.equal(d.context.id,prior.study.id);assert.equal(d.context.command,'save');assert.equal(d.expected_revision,prior.study.rev);
   assert.equal(d.text,prior.text);
   const {editor,host}=await waitLibraryEditor(page);
   const before=await editor.evaluate(()=>frvStudyExport());
   assert.deepEqual(measuredShape(before),measuredShape(prior.raw));
   assert.deepEqual(before.standard,prior.raw.standard);
   assert.equal(before.comparisonApproved,prior.raw.comparisonApproved);
   if(!regenerate){
    assert.equal(await frvField(editor,1,0,'durationSec').inputValue(),'24');
    await frvField(editor,1,0,'durationSec').fill('20');
    const changed=await editor.evaluate(()=>frvStudyExport());
    assertManualFrv(changed,{after:20,approved:false,stale:true,observed:28,planned:22,previous:prior.raw});
    const comparison=await editor.evaluate(()=>frv34AnalyticsData().comparison);
    assert(!comparison.comparable);assert.equal(comparison.deltaSec,null);
    assert.equal(comparison.baselineSec,40);assert.equal(comparison.improvedSec,24);
    const oldProject=editor.locator('#frvStudyDraftSteps');const warning=oldProject.locator('[data-lc-frv-stale="1"]');
    await warning.waitFor({state:'visible'});assert.equal(await warning.count(),1);
    assert.equal(await warning.textContent(),'Замеры изменились — обновите проект шагов');
    assert.equal(Number(await oldProject.locator('[data-frvs-step="plannedTimeSec"]').first().inputValue()),22);
    await captureReleaseCard(page,oldProject,evidenceDir,'frv-manual-stale-project-390');
   }else{
    assert.equal(await frvField(editor,1,0,'durationSec').inputValue(),'20');
    assert(before.standard.outdated&&!before.comparisonApproved);
    await approveManualFrvComparison(editor,24,16);
    await prepareManualFrvStandard(editor,26,18);
    assert.equal(await editor.locator('#frvStudyDraftSteps [data-lc-frv-stale="1"]').count(),0);
    assert(!(await editor.locator('#frvStudyDraftSteps').innerText()).includes('Замеры изменились'));
    await captureReleaseCard(page,editor.locator('#frvStudyDraftSteps'),evidenceDir,'frv-manual-regenerated-project-1440');
   }
   return saveManualFrvEditor({page,editor,host,context:d.context,revision:prior.study.rev,title,day,previous:prior.raw,expected:{after:20,approved:regenerate,stale:!regenerate,observed:regenerate?26:28,planned:regenerate?18:22},tag:regenerate?'regenerate-1440':'edit-390'});
  });
 }
 async function inspectMonthlyMatrix({login,password,unitId,month,view,personId,shiftId}){
  for(const width of [1440,390]){
   const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.dismiss());
   try{
    await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
    const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);await checked(logged);await ready(page);
    const nav=page.locator('#nav'),content=page.locator('#content'),link=nav.locator('[data-action="matrix.read"]');
    if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
    await openSection(link);await link.click();
    await content.getByRole('button',{name:'Месячные периоды матриц',exact:true}).click();
    const [index]=await Promise.all([wait(page,'matrix/periods','GET',{unit_id:unitId,month}),content.getByRole('row').filter({hasText:view.unit}).getByRole('button',{name:'Подтверждён',exact:true}).click()]);
    await checked(index);
    const sheet=content.locator('[data-matrix-sheet=full]');
    const compare=async d=>{
     await sheet.waitFor();const rr=sheet.locator('tbody tr');
     assert.deepEqual(await sheet.locator('.lc9-matrix-groups th').allTextContents(),['Сотрудники','СОП / компетенции','Компетенции сотрудника','Потребности сотрудника']);
     assert.equal(await content.locator('.lc9-matrix-legend-item').count(),4);
     assert((await content.locator('.lc9-matrix-passport').innerText()).includes(d.enterprise_name||'Предприятие: не зафиксировано / недоступно'));
     assert((await content.locator('.lc9-matrix-passport').innerText()).includes('Утверждение и подпись: не зарегистрированы'));
     assert.equal(await rr.count(),d.roster.length+4);
     for(const [i,p] of d.roster.entries()){
      assert.equal((await rr.nth(i).locator('td').nth(1).innerText()).trim(),p.name+(p.instructor?' · И':''));
      assert.equal(await rr.nth(i).locator('td').nth(1).evaluate(e=>e.classList.contains('lc9-matrix-instructor-name')),!!p.instructor);
      for(const [j,x] of d.cells[i].entries()){
       const td=rr.nth(i).locator('td').nth(j+3);
       assert.equal((await td.innerText()).trim(),matrixCellText(x));
       const gap=x.applicability!=='exclude'&&x.target_level!==null&&(x.need>0||x.actual===null);
       assert.equal(await td.locator('.lc81-matrix-cell').getAttribute('data-gap'),gap?'1':null);
      }
      for(let j=0;j<4;j++)assert.equal(await rr.nth(i).locator('td').nth(d.columns.length+3+j).evaluate((e,k)=>e.classList.contains(k),j===3?'lc9-matrix-needs':'lc9-matrix-totals'),true);
      for(const [j,k] of ['base','actual','target','need'].entries())assert.equal((await rr.nth(i).locator('td').nth(d.columns.length+3+j).innerText()).trim(),d.byPerson[i][k+'Count']?String(d.byPerson[i][k]):'—');
     }
     for(const [i,k] of ['base','actual','target','need'].entries()){
      const row=rr.nth(d.roster.length+i);
      for(const [j,z] of d.bySkill.entries())assert.equal((await row.locator('td').nth(j+3).innerText()).trim(),z[k+'Count']?String(z[k]):'—');
     }
     assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),width+' document overflow');
     if(width===390){
      const sizes=await sheet.evaluate(e=>{
       e.scrollLeft=e.scrollWidth;
       const box=e.getBoundingClientRect(),row=e.querySelector('tbody tr'),name=row.cells[1].getBoundingClientRect(),last=row.cells[row.cells.length-1].getBoundingClientRect();
       const result={width:e.clientWidth,scroll:e.scrollWidth,left:e.scrollLeft,pinned:Math.round(name.right-box.left),rightVisible:last.left>=name.right-2&&last.right<=box.left+e.clientWidth+2};
       e.scrollLeft=0;return result;
      });
      assert(sizes.scroll>sizes.width&&sizes.left>0,'Mobile matrix must scroll inside its own sheet');
      assert(sizes.pinned<=Math.round(sizes.width*.55),'Frozen identity must not occupy the whole mobile sheet: '+JSON.stringify(sizes));
      assert(sizes.rightVisible,'Rightmost need column must be visible in full beyond the pinned identity: '+JSON.stringify(sizes));
     }
    };
    const download=async(label,d)=>{
     const [response,download]=await Promise.all([wait(page,'forms/export','POST'),page.waitForEvent('download'),content.getByRole('button',{name:label,exact:true}).click()]);
     assert.equal(response.status(),200);assert(download.suggestedFilename().endsWith('.xlsx'));await assertNativeMatrixWorkbook(await download.path(),d);
     await evidenceWorkbook(download,'matrix-'+(d.view?.person_id?'person':d.view?.shift_id?'shift':'full')+'-'+width);
    };
    await compare(view);
    const axis=sheet.locator('[data-ux-matrix-cell]').first();if(await axis.count()){
     await axis.focus();assert.equal(await axis.getAttribute('aria-pressed'),'true');assert.equal(await sheet.locator('.ux-axis').count(),2);assert.equal(await sheet.locator('.lc9-matrix-columns .ux-axis').count(),1);
     assert.equal(await sheet.locator('tbody .ux-axis').innerText(),view.roster[0].name+(view.roster[0].instructor?' · И':''));
     assert((await content.locator('.ux-matrix-status').innerText()).includes(view.columns[0].title));await evidenceElement(sheet,'matrix-axis-'+width);
     const next=sheet.locator('[data-ux-matrix-cell]').nth(1);if(await next.count()){await next.focus();assert.equal(await axis.getAttribute('aria-pressed'),'false');assert.equal(await next.getAttribute('aria-pressed'),'true');assert.equal(await sheet.locator('.ux-axis').count(),2)}
    }
    await evidenceScreenshot(page,'matrix-full-'+width);
    await evidenceElement(sheet,'matrix-grid-top-'+width);
    if(evidenceDir){
     await sheet.evaluate(e=>{e.scrollTop=e.scrollHeight});
     const bottom=await sheet.evaluate(e=>{const b=e.getBoundingClientRect(),row=e.querySelector('tbody tr:last-child').getBoundingClientRect();return row.bottom<=b.top+e.clientHeight+3});
     assert(bottom,'The final totals row must be reachable inside the worksheet');
     await evidenceElement(sheet,'matrix-grid-bottom-'+width);
     if(width===390){
      await sheet.evaluate(e=>{e.scrollLeft=e.scrollWidth});
      await evidenceElement(sheet,'matrix-grid-right-bottom-'+width);
      await sheet.evaluate(e=>{e.scrollTop=0});
      await evidenceElement(sheet,'matrix-grid-right-top-'+width);
      await evidenceScreenshot(page,'matrix-full-right-'+width);
     }
     await sheet.evaluate(e=>{e.scrollLeft=0;e.scrollTop=0});
    }
    await download('Матрица XLSX',view);
    const i=view.roster.findIndex(r=>r.person_id===personId);assert(i>=0);
    const x=view.cells[i][0];assert(x.fact);
    const cell=sheet.locator('tbody tr').nth(i).locator('td').nth(3).locator('button');
    const heading=content.getByRole('heading',{name:view.roster[i].name+' · '+view.columns[0].title,exact:true});
    const openCell=async()=>{await cell.click();await heading.waitFor();await ready(page)};
    await openCell();const cellCard=heading.locator('xpath=..');
    const cellText=await cellCard.innerText();assert(cellText.includes('Факт: '+x.actual));assert(cellText.includes('Целевой уровень: '+(x.target_level??'—')));
    assert(cellText.includes('Допуск: '+(x.admission||'Нет доступного решения')));
    await captureReleaseCard(page,cellCard,evidenceDir,'matrix-cell-source-'+width);
    const [fact]=await Promise.all([wait(page,'assessment/detail','GET',{id:x.fact.id}),cellCard.getByRole('button',{name:'Открыть оценку',exact:true}).click()]);
    const qualification=await checked(fact);assert.equal(qualification.id,x.fact.id);assert.equal(qualification.kind,'qualification');assert(qualification.items.some(q=>q.skill_id===view.columns[0].skill_id&&q.level===x.actual));
    const assessment=content.getByRole('heading',{name:'Квалификация по СОП · '+(qualification.person||''),exact:true}).locator('xpath=..');
    await assessment.waitFor();await captureReleaseCard(page,assessment,evidenceDir,'matrix-cell-qualification-'+width);
    await openCell();assert(x.fact.revision_id,'Fixture qualification must identify its recorded SOP');
    const [standard]=await Promise.all([wait(page,'library/card','GET',{id:x.fact.revision_id}),cellCard.getByRole('button',{name:'СОП оценки',exact:true}).click()]);
    const sop=await checked(standard);assert.equal(sop.revision.revision_id,x.fact.revision_id);
    const sopCard=content.getByRole('heading',{name:'Карточка СОП · '+sop.revision.code+' · v'+sop.revision.version_no,exact:true}).locator('xpath=..');
    await sopCard.waitFor();await captureReleaseCard(page,sopCard,evidenceDir,'matrix-cell-sop-'+width);
    await openCell();await cellCard.getByRole('button',{name:'Закрыть ячейку',exact:true}).click();
    await heading.waitFor({state:'detached'});
    const same=await checked(await qaRead(page.request,origin+'/api/lc81/matrix/detail?id='+encodeURIComponent(view.id)));
    assert.equal(same.id,view.id);assert.equal(same.rev,view.rev);assert.deepEqual(same.cells,view.cells);assert.deepEqual(same.totals,view.totals);
    await compare(same);console.log('LC95_RELEASE1B_MATRIX_CELL_QUALIFICATION_SOP_RETURN_OK',width);
    const filter=async(name,value,query)=>{
     await field(content,name).selectOption(value);
     const [response]=await Promise.all([wait(page,'matrix/detail','GET',{id:view.id,...query}),content.getByRole('button',{name:'Показать выбранный разрез',exact:true}).click()]);
     const d=await checked(response);await compare(d);return d;
    };
    const personal=await filter('matrix_person',personId,{person_id:personId});assert.deepEqual(personal.roster.map(r=>r.person_id),[personId]);assert((await content.locator('.lc9-matrix-passport').innerText()).includes('Индивидуальный разрез'));await evidenceElement(sheet,'matrix-grid-person-'+width);await download('Скачать выбранный разрез XLSX',personal);
    const [restored]=await Promise.all([wait(page,'matrix/detail','GET',{id:view.id}),content.getByRole('button',{name:'Вернуть полный лист',exact:true}).click()]);await compare(await checked(restored));
    const shift=await filter('matrix_shift',shiftId,{shift_id:shiftId});assert.equal(shift.view.shift_id,shiftId);await evidenceElement(sheet,'matrix-grid-shift-'+width);await download('Скачать выбранный разрез XLSX',shift);
    assert.deepEqual(errors,[]);console.log('LC95_CLEAN6G_NATIVE_MATRIX_BROWSER_REAL_DOWNLOAD_OK',width);
   }finally{await ctx.close()}
  }
 }
 async function signerBrowser(login,password,width,fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const logged=wait(page,'login','POST');await page.getByRole('button',{name:'Войти',exact:true}).click();await checked(await logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=page.locator('#nav [data-action="plan.read"]'),group=nav.locator('xpath=ancestor::details');
   if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.getByRole('button',{name:'Меню',exact:true}).click();
   if(await group.count()&&!await group.evaluate(n=>n.open))await group.locator('summary').click();
   const opened=wait(page,'calendar/view','GET',{mode:'plan'});await nav.click();const view=await checked(await opened);
   await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await fn(page,content,view);assert.deepEqual(errors,[]);
  }finally{await ctx.close()}
 }
 // MP-5: exact live review source, native editor, and return to the
 // selected obligation. Closing the editor without saving never creates a revision.
 async function reviewSopFromPlan({login,password,id,cycle,width,command}){
  let saved=null;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const matches=view.items.filter(x=>x.route?.type==='sop'&&x.route.id===id&&x.route.review_cycle===cycle&&x.pending);
   assert.equal(matches.length,1);const item=matches[0];
   const summary=await selectPlanItem(content,item);
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'library/card','GET',{id}),summary.getByRole('button',{name:'Пересмотреть СОП',exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.key===item.key).length,1);
   let before=await checked(opened);assert.equal(before.review_owner.cycle.id,cycle);
   const record=content.locator('.lcux-record'),review=record.getByRole('heading',{name:'Пересмотр СОП',exact:true}).locator('xpath=..');
   await review.waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   if(before.review_owner.cycle.can_take){
    const c=before.review_owner.cycle;
    const [taken,reopened]=await Promise.all([wait(page,'library/review-cycle','POST'),wait(page,'library/card','GET',{id}),review.getByRole('button',{name:'Взять в работу',exact:true}).click()]);
    assert.deepEqual(taken.request().postDataJSON(),{revision_id:id,cycle_id:cycle,expected_revision:c.rev,expected_owner_revision:before.review_owner.rev,command:'take',fields:{}});
    assert.equal((await checked(taken)).state,'in_progress');before=await checked(reopened);assert.equal(before.review_owner.cycle.state,'in_progress');
   }
   assert(before.review_owner.cycle.can_revise);assert(!before.review_owner.cycle.revision_in_progress);
   const openedEditor=wait(page,'library/open','POST');
   await review.getByRole('button',{name:'Начать новую редакцию',exact:true}).click();
   const response=await openedEditor,d=await checked(response),raw=JSON.parse(d.text);
   assert.equal(d.context.command,'revise');assert.equal(d.context.revision_id,id);assert.equal(d.context.id,before.revision.document_id);
   assert.deepEqual(response.request().postDataJSON(),d.context);
   const {host,editor}=await waitLibraryEditor(page);
   const step=raw.constructor.steps[0];assert(step.hasPhoto);
   assert.equal(await editor.locator('[data-step-field=action]').first().inputValue(),step.action);
   assert(await editor.evaluate(()=>state.steps[0].hasPhoto&&!!state.steps[0].imageData));
   if(command==='cancel-editor'){
    await closeLibraryEditor(page,host);await review.getByRole('button',{name:'Начать новую редакцию',exact:true}).waitFor();return;
   }
   assert.equal(command,'save-editor');
   await editor.locator('#lc-editor-send').click();
   const preview=host.getByRole('heading',{name:'Проверка исходного файла',exact:true}).locator('xpath=..');await preview.waitFor();
   const [saveResponse,planResponse]=await Promise.all([wait(page,'library/save','POST'),wait(page,'calendar/view','GET',{mode:'plan'}),preview.getByRole('button',{name:'Создать новую редакцию',exact:true}).click()]);
   saved=await checked(saveResponse);assert.equal(saved.id,d.context.id);assert.notEqual(saved.revision_id,id);assert.equal(saved.state,'draft');
   const sent=saveResponse.request().postDataJSON(),copy=JSON.parse(sent.text);
   assert.deepEqual(sent.context,d.context);assert.equal(sent.expected_revision,d.expected_revision);assert.equal(copy.constructor.steps.length,raw.constructor.steps.length);
   assert.equal(copy.constructor.steps[0].action,step.action);assert.equal(copy.constructor.steps[0].reason,step.reason);assert(copy.constructor.steps[0].hasPhoto);
   const after=await checked(planResponse);assert.equal(after.items.filter(x=>x.key===item.key&&x.pending).length,1);
   await host.waitFor({state:'detached'});await ready(page);
   await content.locator('.lcux-row[data-selected="1"][data-key="'+item.key+'"]').waitFor();assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
  });
  console.log('LC9_MP5_NATIVE_REVIEW_EDITOR_RETURN_OK',width,command);
  return saved;
 }
 // MP-4 intake: the initial notice is a shared-review signal, not a plan
 // row. The same native detail and read receipt work before and after claim.
 async function inspectRemarkIntake({login,password,id,width,claim=false,state='new',responsible=null,reason=null}){
  let saved=null;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   assert.equal(view.items.filter(x=>x.route?.id===id&&x.pending).length,0);
   const feedWait=wait(page,'notifications','GET',{limit:'30'});
   await page.locator('#lc82-bell').click();const feed=await checked(await feedWait);
   const signals=feed.items.filter(n=>n.route?.id===id&&n.kind==='remark_received');assert.equal(signals.length,1);
   const signal=signals[0];assert.equal(signal.pending,false);assert.deepEqual(signal.route,{type:'remark',id});
   const row=page.locator('[data-notice-id="'+signal.id+'"]');await row.waitFor({state:'visible'});
   const proof=async tag=>{const dir=process.env.LC9_MP4_EVIDENCE_DIR;if(dir){await fs.mkdir(dir,{recursive:true});await page.screenshot({path:path.join(dir,'mp4-'+tag+'-'+width+'.png'),fullPage:true,animations:'disabled'})}};
   if(claim)await proof('incoming');
   const [resolved,opened,read]=await Promise.all([wait(page,'notifications/resolve','GET',{id:signal.id}),wait(page,'remarks/detail','GET',{id}),wait(page,'notifications/read','POST'),row.getByRole('button',{name:'Открыть замечание',exact:true}).click()]);
   assert.deepEqual((await checked(resolved)).route,signal.route);assert.deepEqual(read.request().postDataJSON(),{id:signal.id});await checked(read);
   const before=await checked(opened);assert.equal(before.id,id);assert.equal(before.state,state);assert.equal(before.can_take,claim);assert(!before.can_review&&!before.can_assign);
   await content.getByRole('heading',{name:'Замечание к шагу СОП',exact:true}).waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   if(responsible){assert.equal(before.routing.name,responsible);assert((await content.innerText()).includes('Ответственный: '+responsible));}
   if(reason){assert(before.history.some(x=>x.note===reason));assert((await content.innerText()).includes(reason));}
   assert.equal(await content.getByRole('button',{name:'Зарегистрировать решение',exact:true}).count(),0);
   assert.equal(await content.getByRole('button',{name:'Взять на рассмотрение',exact:true}).count(),claim?1:0);
   await proof(claim?'before-take':'observer-'+state);
   if(claim){
    const [changed,reopened]=await Promise.all([wait(page,'remarks/change','POST'),wait(page,'remarks/detail','GET',{id}),content.getByRole('button',{name:'Взять на рассмотрение',exact:true}).click()]);
    assert.deepEqual(changed.request().postDataJSON(),{id,expected_revision:before.rev,command:'take',note:null,task:null,assignment_id:null});
    saved=await checked(changed);assert.equal(saved.id,id);assert.equal(saved.state,'review');assert.equal(saved.rev,before.rev+1);assert(saved.routing.mine&&saved.routing.assignment_id);
    const fresh=await checked(reopened);assert.equal(fresh.routing.assignment_id,saved.routing.assignment_id);assert(fresh.can_review&&!fresh.can_take);
    await ready(page);await proof('claimed');
   }
   const back=wait(page,'calendar/view','GET',{mode:'plan'});await content.getByRole('button',{name:'Вернуться к рабочему разделу',exact:true}).click();
   const after=await checked(await back);assert.equal(after.items.filter(x=>x.route?.id===id&&x.pending).length,claim?1:0);
   await content.getByRole('heading',{name:'Мой план работы',exact:true}).waitFor();await ready(page);
   await proof(claim?'one-personal-task':'observer-no-task-'+state);
   console.log('LC9_MP4_INTAKE_NATIVE_NOTICE_AND_PLAN_OK',width,claim,state);
  });return saved;
 }
 // MP-4: exact remark assignment from the personal queue, with native
 // decision controls and server responses, not a second local task.
 async function resolveNativeRemark({login,password,id,width,command,reason=null}){
  let saved;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const items=view.items.filter(x=>x.route?.type==='remark'&&x.route.id===id);
   assert.equal(items.length,1);const item=items[0];assert(item.pending&&!item.overdue&&item.route.remark_assignment);
   const summary=await selectPlanItem(content,item);
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'remarks/detail','GET',{id,remark_assignment:item.route.remark_assignment}),summary.getByRole('button',{name:'Разобрать замечание',exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.key===item.key).length,1);
   const before=await checked(opened);assert.equal(before.id,id);assert(before.can_review);assert.equal(before.routing.assignment_id,item.route.remark_assignment);
   const record=content.locator('.lcux-record');await record.getByRole('heading',{name:'Замечание к шагу СОП',exact:true}).waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   let control;
   if(command==='take')control=record.getByRole('button',{name:'Взять на рассмотрение',exact:true});
   else{
    assert(['accept','reject'].includes(command));const label='Зарегистрировать решение',f=record.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
    assert.equal(await f.count(),1);await field(f,'decision').selectOption(command);await field(f,'reason').fill(reason);control=f.getByRole('button',{name:label,exact:true});
   }
   const [response,refreshed]=await Promise.all([wait(page,'remarks/change','POST'),wait(page,'calendar/view','GET',{mode:'plan'}),control.click()]);
   assert.deepEqual(response.request().postDataJSON(),{id,expected_revision:before.rev,command,note:reason,task:null,assignment_id:item.route.remark_assignment});
   saved=await checked(response);assert.equal(saved.id,id);assert.equal(saved.rev,before.rev+1);
   const next=(await checked(refreshed)).items.filter(x=>x.key===item.key);assert.equal(next.length,1);assert.equal(next[0].pending,command==='take');await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC9_MP4_NATIVE_REMARK_BROWSER_OK',width,command);
  });
  return saved;
 }
 // MP-3: open the same native composition directly from the current vote.
 async function approveNativePlan({login,password,id,width,stage,grantId=null,note='QA согласование из личного плана'}){
  let saved;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const items=view.items.filter(x=>x.route?.type==='training_plan_approval'&&x.route.id===id);
   assert.equal(items.length,1);const item=items[0];assert.equal(item.route.stage,stage);assert.equal(item.route.grant_id??null,grantId);assert(item.pending&&!item.overdue);
   const summary=await selectPlanItem(content,item,'Согласования');
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'training/plan-detail','GET',{id,stage,...(grantId?{grant_id:grantId}:{})}),summary.getByRole('button',{name:'Открыть план обучения',exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.key===item.key).length,1);
   const before=await checked(opened);assert.equal(before.id,id);assert(before.votes[stage].can);
   const card=content.locator('.lcux-record').getByRole('heading',{name:before.title,exact:true}).locator('xpath=..');await card.waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   const label=grantId?'Согласовать состав своей смены':'Согласовать весь план',control=card.getByRole('button',{name:label,exact:true});
   // Playwright's has locator is evaluated relative to each form. A
   // card-rooted locator cannot be found inside that form.
   const f=card.locator('form').filter({has:page.getByRole('button',{name:label,exact:true})});
   assert.equal(await f.count(),1,'One exact active approval form');
   assert.equal(await field(f,'note').count(),1,'One note field in the active approval form');
   await field(f,'note').fill(note);
   const [response,refreshed]=await Promise.all([wait(page,grantId?'lc9/shift-plan-approve':'training/plan-approve','POST'),wait(page,'calendar/view','GET',{mode:'plan'}),control.click()]);
   assert.deepEqual(response.request().postDataJSON(),grantId?{grant_id:grantId,id,note}:{id,kind:stage,note});saved=await checked(response);assert.equal(saved.id,id);
   assert(!(await checked(refreshed)).items.some(x=>x.key===item.key));await ready(page);
   console.log('LC9_MP3_NATIVE_PLAN_APPROVAL_BROWSER_OK',width,stage);
  });
  return saved;
 }
 // MP-2B: real personal plan, exact source and native submit at both widths.
 async function changeLeadershipResult({login,password,id,width,command,note='',result=''}){
  let saved;
  await signerBrowser(login,password,width,async(page,content,view)=>{
   const items=view.items.filter(x=>x.route?.type==='task'&&x.route.id===id);
   assert.equal(items.length,1,'One exact task in personal plan');assert(items[0].pending);
   const item=items[0],summary=await selectPlanItem(content,item);
   const label=item.primary_action==='task-review'?'Проверить результат':['implemented','task_review_wait'].includes(item.state)?'Открыть результат':'Открыть задачу';
   const [fresh,opened]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'tasks/detail','GET',{id}),summary.getByRole('button',{name:label,exact:true}).click()]);
   assert.equal((await checked(fresh)).items.filter(x=>x.route?.id===id).length,1);
   const before=await checked(opened);assert.equal(before.id,id);assert(before.result_review);
   const card=content.locator('.lcux-record').getByRole('heading',{name:before.title,exact:true}).locator('xpath=..');
   await card.waitFor();await ready(page);
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   let control,packet,endpoint='tasks/change';
   if(command==='start'){
    assert(before.cap.start);control=card.getByRole('button',{name:'Взять в работу',exact:true});packet={id,expected_revision:before.rev,command,fields:{}};
   }else if(command==='implement'){
    assert(before.cap.implement);endpoint='tasks/implement';await card.getByText('Передача результата',{exact:true}).click();await field(card,'result').fill(result);control=card.getByRole('button',{name:'Передать на проверку',exact:true});packet={id,expected_revision:before.rev,result};
   }else if(command==='review_return'){
    assert(before.result_review.can_decide);await card.getByText('Вернуть на доработку',{exact:true}).first().click();await field(card,'note').fill(note);control=card.getByRole('button',{name:'Вернуть на доработку',exact:true});packet={id,expected_revision:before.rev,command,fields:{note}};
   }else if(command==='review_accept'){
    assert(before.result_review.can_decide);control=card.getByRole('button',{name:'Принять результат',exact:true});packet={id,expected_revision:before.rev,command,fields:{note:''}};
   }else throw Error('Unsupported command '+command);
   const [response,refreshed]=await Promise.all([wait(page,endpoint,'POST'),wait(page,'calendar/view','GET',{mode:'plan'}),control.click()]);
   assert.deepEqual(response.request().postDataJSON(),packet);saved=await checked(response);assert.equal(saved.id,id);assert.equal(saved.rev,before.rev+1);
   const after=await checked(refreshed);const matches=after.items.filter(x=>x.route?.id===id);assert(matches.length<=1);
   if(command==='review_accept'){assert.equal(matches.length,1);assert.equal(matches[0].pending,false)}
   if(command==='implement'){assert.equal(matches.length,1);assert.equal(matches[0].state,'task_review_wait')}
   await ready(page);assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)));
   console.log('LC9_MP2B_NATIVE_PLAN_RESULT_BROWSER_OK',width,command);
  });
  return saved;
 }
 async function openSignerPlan(page,content,view,id,roundId,stage='rework'){
  const items=view.items.filter(x=>x.route?.id===id&&x.route?.round_id===roundId&&x.route?.stage===stage&&x.pending);
  assert.equal(items.length,1);
  const item=items[0],tab=stage==='rework'?'Поручения':stage==='director'||stage==='publish'&&view.can_see_director_approval?'Утверждение СОП':'Согласования';
  const label=stage==='rework'?'Доработать СОП':stage==='publish'?'Открыть ввод в действие':stage==='director'?'Утвердить СОП':'Открыть согласование';
  const summary=await selectPlanItem(content,item,tab);
  const [fresh,response]=await Promise.all([wait(page,'calendar/view','GET',{mode:'plan',from:view.from,to:view.to}),wait(page,'sop-approval/detail','GET',{id,round_id:roundId}),summary.getByRole('button',{name:label,exact:true}).click()]);
  assert((await checked(fresh)).items.some(x=>x.key===item.key&&x.route.id===id&&x.route.round_id===roundId&&x.route.stage===stage&&x.pending));
  const detail=await checked(response);assert.equal(detail.round.id,roundId);
  await content.getByRole('heading',{name:'Что изменилось и зачем',exact:true}).waitFor();return detail;
 }
 async function inspectBlockedSigner({login,password,id,roundId,scheduled}){
  for(const width of [1440,390])await signerBrowser(login,password,width,async(page,content,view)=>{
   const d=await openSignerPlan(page,content,view,id,roundId);assert(d.round.blocked_reason);assert.equal(d.previous_version,1);
   await content.getByRole('heading',{name:'Требуется новый раунд согласования',exact:true}).waitFor();
   await content.getByRole('heading',{name:'История решений раунда',exact:true}).waitFor();
   assert.equal(await content.getByRole('button',{name:'Утвердить СОП',exact:true}).count(),0);
   assert.equal(await content.getByRole('button',{name:'Ввести в действие',exact:true}).count(),0);
   if(scheduled){assert.equal(d.publication.record.state,'blocked');await content.getByText(/Заблокирован · /).first().waitFor()}
   if(width===390){
    await content.getByText('Вернуть / изменить маршрут',{exact:true}).click();
    const form=content.locator('form').filter({has:page.getByRole('button',{name:'Вернуть на доработку организатором',exact:true})});
    await field(form,'note').fill('Учебный возврат после смены подписанта');
    const [response]=await Promise.all([wait(page,'sop-approval/change','POST'),form.getByRole('button',{name:'Вернуть на доработку организатором',exact:true}).click()]);
    assert.equal((await checked(response)).state,'returned');
    await content.getByRole('heading',{name:'Настройка маршрута',exact:true}).waitFor();
   }
   console.log('LC95_CLEAN6J_NATIVE_BLOCKED_SIGNER_BROWSER_OK',width,scheduled);
  });
 }
 async function restartSigner({login,password,id,roundId,mode,actors,day}){
  await signerBrowser(login,password,1440,async(page,content,view)=>{
   const d=await openSignerPlan(page,content,view,id,roundId);assert(d.can_submit);assert.equal(d.round.state,'returned');
   const form=content.locator('form').filter({has:page.locator('select[name=mode]')});
   await field(form,'mode').selectOption(mode);
   for(const [stage,account] of Object.entries(actors)){await field(form,'account_'+stage).selectOption(account);await field(form,'due_'+stage).fill(day)}
   await field(form,'note').fill('Новый учебный раунд после замены подписанта');
   const [response]=await Promise.all([wait(page,'sop-approval/submit','POST'),form.getByRole('button',{name:'Отправить на согласование',exact:true}).click()]);
   const fresh=await checked(response);assert.notEqual(fresh.id,roundId);assert.equal(fresh.revision_id,id);
   await content.getByRole('heading',{name:'Зафиксированный маршрут · раунд '+(d.round.no+1),exact:true}).waitFor();
   assert.equal(await content.getByRole('heading',{name:'История решений раунда',exact:true}).count(),0);
   console.log('LC95_CLEAN6J_NATIVE_EXPLICIT_RESTART_BROWSER_OK');
  });
 }
 async function publishSigner({login,password,id,roundId}){
  for(const width of [1440,390])await signerBrowser(login,password,width,async(page,content,view)=>{
   const d=await openSignerPlan(page,content,view,id,roundId,'publish');
   assert.equal(d.document_state,'approved');assert.equal(d.previous_version,1);
   assert.deepEqual(d.can_decide,['publish']);assert.equal(d.impact.record.decision,'retrain');
   assert.equal(d.impact.record.activated_at,null);assert.equal(d.publication.record,null);
   await content.getByText('После ввода предыдущая действующая редакция будет заменена. Оценка влияет на существующий реестр переобучения.',{exact:true}).waitFor();
   const button=content.getByRole('button',{name:'Ввести в действие',exact:true});
   await button.waitFor();await evidenceScreenshot(page,'signer-ready-'+width);
   if(width===390){
    const form=button.locator('xpath=ancestor::form[1]');
    assert.equal(await form.count(),1);
    await field(form,'note').fill('Фактический ввод новым директором QA');
    const [response,refreshed]=await Promise.all([wait(page,'sop-approval/change','POST'),wait(page,'sop-approval/detail','GET',{id}),button.click()]);
    assert.equal((await checked(response)).state,'effective');
    const effective=await checked(refreshed);assert.equal(effective.round.id,roundId);assert.equal(effective.document_state,'effective');
    await content.locator('.lc83-state').filter({hasText:'Введён в действие'}).waitFor();
    assert.equal(await content.getByRole('button',{name:'Ввести в действие',exact:true}).count(),0);
    await evidenceScreenshot(page,'signer-published-'+width);
   }
   console.log('LC95_CLEAN8A_NATIVE_SIGNER_PUBLISH_BROWSER_OK',width);
  });
 }
 async function sopBrowser(login,password,width,fn){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true,viewport:{width,height:900}}),page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(String(err)));page.on('dialog',d=>d.dismiss());
  try{
   await page.goto(origin);await page.locator('#login [name=login]').fill(login);await page.locator('#login [name=password]').fill(fixtureSecret(password));
   const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);await checked(logged);await page.locator('#workspace').waitFor();await ready(page);
   const content=page.locator('#content'),nav=await nativeRoute(page,'sop.evaluation.read');
   await nav.click();await content.getByRole('heading',{name:'Оценки СОП',exact:true}).waitFor();
   const result=await fn(page,content);assert.deepEqual(errors,[]);return result;
  }finally{await ctx.close()}
 }
 async function submitSopEvaluation({login,password,packet}){
  return sopBrowser(login,password,1440,async(page,content)=>{
   const [options]=await Promise.all([wait(page,'sop-evaluation/options','GET'),content.getByRole('button',{name:'Новая оценка СОП',exact:true}).click()]);await checked(options);
   await field(content,'revision_id').selectOption(packet.revision_id);await field(content,'method_id').selectOption(packet.method_id);
   await content.getByRole('button',{name:'Открыть чек-лист',exact:true}).click();
   await field(content,'evaluated_on').fill(packet.evaluated_on);await field(content,'place').fill(packet.place);
   for(const [i,q] of packet.responses.entries()){await field(content,'answer_'+i).selectOption(String(q.value));await field(content,'note_'+i).fill(q.note)}
   const [response]=await Promise.all([wait(page,'sop-evaluation/create','POST'),content.getByRole('button',{name:'Зарегистрировать оценку',exact:true}).click()]);
   assert.deepEqual(response.request().postDataJSON(),packet);
   return checked(response);
  });
 }
 async function inspectSopEvaluation({login,password,detail}){
  for(const width of [1440,390])await sopBrowser(login,password,width,async(page,content)=>{
   await field(content,'sop_eval_from').fill(detail.date);await field(content,'sop_eval_to').fill(detail.date);
   await content.getByRole('button',{name:'Применить фильтр',exact:true}).click();
   const [read]=await Promise.all([wait(page,'sop-evaluation/detail','GET',{kind:'sop_evaluation',id:detail.id}),content.locator('[data-evaluation-id="'+detail.id+'"]').click()]);
   const d=await checked(read);assert.deepEqual(d.questions,detail.questions);assert.equal(d.score,detail.score);
   const checkTable=content.locator('[data-sop-evaluation=corporate]');await checkTable.waitFor();
   assert.deepEqual(await checkTable.locator('thead th').allTextContents(),['№ п/п','Проверяемые требования','Оценка','Комментарий','Действие']);
   assert.equal(await checkTable.locator('tbody tr').count(),20);
   assert((await content.locator('.lc9-sop-checklist-meta').innerText()).includes('Место: '+d.place));
   assert((await content.locator('.lc9-sop-checklist-meta').innerText()).includes('Дата: '+d.date));
   await content.getByRole('button',{name:'Печатная форма оценки СОП XLSX',exact:true}).waitFor();
   await evidenceScreenshot(page,'sop-evaluation-'+width);
   const exportButton=content.getByRole('button',{name:'Печатная форма оценки СОП XLSX',exact:true});
   const expectedFilename='SOP-evaluation-'+d.id.slice(0,8)+'.xlsx';
   const exportRoute='**/api/lc81/forms/export';
   const expectedDisposition='attachment; filename="'+expectedFilename+'"';
   // Check a mismatched but otherwise syntactically valid filename without
   // altering the server, data or credentials. A synthetic response must not
   // cause a browser download, even though its status is 200.
   if(width===1440){
    const intercepted=[];
    const onDownload=x=>intercepted.push(x.suggestedFilename());
    page.on('download',onDownload);
    const wrongName=(d.id.slice(0,8)==='00000000'?'11111111':'00000000');
    await page.route(exportRoute,async route=>{
     assert.equal(route.request().postDataJSON().kind,'sop_evaluation');
     await route.fulfill({status:200,contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',headers:{'Content-Disposition':'attachment; filename="SOP-evaluation-'+wrongName+'.xlsx"'},body:'synthetic invalid export response'});
    });
    try{
     const [rejected]=await Promise.all([wait(page,'forms/export','POST'),exportButton.click()]);
     assert.equal(rejected.status(),200);
     await page.locator('#status.error').filter({hasText:'Сервер не подтвердил имя документа'}).waitFor();
     assert.deepEqual(intercepted,[]);
    }finally{
     await page.unroute(exportRoute);
     page.off('download',onDownload);
    }
   }
   // Arm the real browser event before the click. Check HTTP immediately
   // rather than masking an HTTP or filename error behind a download timeout.
   const pendingDownload=page.waitForEvent('download').then(value=>({value}),error=>({error}));
   const [response]=await Promise.all([wait(page,'forms/export','POST'),exportButton.click()]);
   assert.equal(response.status(),200,'SOP form export HTTP status');
   assert.equal(response.headers()['content-disposition'],expectedDisposition);
   const completed=await pendingDownload;
   if(completed.error)throw Error('SOP export did not trigger a download: '+(await page.locator('#status').textContent())+'; '+completed.error.message);
   const download=completed.value;
   assert.equal(download.suggestedFilename(),expectedFilename);
   await assertNativeSopEvaluationWorkbook(await download.path(),d);
   await evidenceWorkbook(download,'sop-evaluation-'+width);
   console.log('LC95_CLEAN6N_SOP_BROWSER_PRINT_XLSX_OK',width);
  });
 }
 return {origin,inspectUx16Competency,inspectUx16MenuCycle,inspectUx15TwiRoutes,inspectUx7RepeatChain,inspectUx7CombinedAccounts,inspectUx6AnnualMatrix,inspectUx6AnnualAudit,inspectUx6SopFields,inspectUx6RecipientForms,inspectUx6Calendar,inspectUxAnnualDashboards,reviewSopFromPlan,inspectRemarkIntake,resolveNativeRemark,approveNativePlan,changeLeadershipResult,inspectBlockedSigner,restartSigner,publishSigner,submitMoneyFact,submitAuditTask,changeOwnAuditTask,inspectAuditTaskVerification,submitSopEvaluation,inspectSopEvaluation,saveImportedLibraryDraft,saveAuthorPassport,editAuthorSop,finalizeAuthorFrv,createSopFromAuthorFrv,createManualFrv,changeManualFrv,prepareMatrixDraft,selectMatrixDraft,confirmMatrixDraft,saveMatrixTemplate,applyMatrixTemplate,inspectMonthlyMatrix,inspectNavigation,inspectContextSwitch,inspectNativeMenu,inspectReportLink,changeTemporary,inspectRoleMatrix,inspectReleaseNavigation(cases){return inspectReleaseNavigationMatrix({browser,origin,wait,checked,ready,fixtureSecret,evidenceDir,cases})},async submit(options){await run(options,'plan',false);return run(options,'calendar',true)},inspectDashboard,inspectLeadership,manageLeadership,requestArea,inspectEffect,inspectOwnTask,async close(){await browser.close();await close(proxy)}};
}
