// RELEASE-5B: actual browser acceptance against the exact installed offline candidate.
// Seed only via existing native fixture; all acceptance controls use Playwright clicks.
// No CSP bypass, mocked network, real data, deployment, or direct DB writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright';
const runtime=path.resolve(process.env.LC9_EXACT_RUNTIME||'');
assert(process.env.LC9_EXACT_RUNTIME);
const loadRuntime=p=>import(pathToFileURL(path.join(runtime,p)).href);
const {openSecureQA}=await loadRuntime('server/lc81/store.mjs');
const {createSecureQAServer}=await loadRuntime('server/lc81/http.mjs');
const {sopTwiSignature,twiFields}=await loadRuntime('src/modules/library/linked-materials.js');
const evidence=path.resolve(process.env.LC9_QA_EVIDENCE_DIR||'');
assert(process.env.LC9_QA_EVIDENCE_DIR);
await fs.mkdir(evidence,{recursive:true});
const expectedSha='4f7a2279511544529f2efdd27ee5c9cbdf243dc3';
const scope=process.env.LC9_EXACT_UI_SCOPE;assert(['frv','approval'].includes(scope));
test('Exact installed RELEASE-5B FRV and approval browser', {timeout: 360000},async()=>{
const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-frv-revise-')),dataDir=path.join(root,'data'),note='Synthetic FRV revision QA; not for work';
const secret=()=>randomBytes(24).toString('base64url'),account=login=>({login,password:secret()}),owner=account('qa.setup'),head=account('qa.head'),access=account('qa.access'),ref=account('qa.ref');
let store,server,base,day,origin,proxy,browser;const results=[],errors=[];let phase='fixture';let diagnosticPage=null;
async function open(opts={}){store=await openSecureQA({dataDir,nativeOnly:true,...opts})}
async function serve(){
 if(!proxy){
  const key=path.join(root,'key.pem'),cert=path.join(root,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-subj','/CN=localhost','-days','1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
  proxy=https.createServer({key:await fs.readFile(key),cert:await fs.readFile(cert)},(req,res)=>{const up=http.request({hostname:'127.0.0.1',port:server.address().port,path:req.url,method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(up)});
  await new Promise(r=>proxy.listen(0,'127.0.0.1',r));origin='https://127.0.0.1:'+proxy.address().port;
 }
 server=createSecureQAServer({store,origin,cloudAiEnabled:false,editorAiEnabled:false});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
 const h=await (await fetch(new URL('/healthz',base))).json();assert.equal(h.sourceCommit,expectedSha);assert(h.ok);
}
async function stop(){if(server){await new Promise(r=>{server.close(r);server.closeAllConnections?.()});server=null;}await store?.close();store=null;}
async function request(route,u,body){return fetch(base+route,{headers:{origin,'x-lc81-request':'1','content-type':'application/json',...(u?.cookie?{cookie:u.cookie}:{})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(60000)});}
async function expect(status,route,u,body){const r=await request(route,u,body),v=await r.json();assert.equal(r.status,status,route+': '+(v.error??r.status));return {r,v};}
const ok=async(...a)=>(await expect(200,...a)).v;
async function login(u){const {r,v}=await expect(200,'login',null,{login:u.login,password:u.password});u.cookie=r.headers.get('set-cookie').split(';')[0];u.user=v.user;if(u.user.password_change_required){const next=secret();await ok('password/change',u,{current_password:u.password,new_password:next});u.password=next;await login(u);}}
const directory=(u,type,fields)=>ok('directory/change',u,{type,operation:'create',id:null,expected_revision:0,fields});
const plus=(day,n)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
try{
 await open({initialize:true,firstSetup:true,login:owner.login,password:owner.password,siteTimeZone:'UTC'});await serve();await login(owner);
 const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'FRV-REVISE-QA',name:'QA plant'},unit:{code:'QA-U',name:'QA unit',kind:'\u0423\u0447\u0430\u0441\u0442\u043e\u043a',branch:'production'},people:[{employee_code:'Q-A',display_name:'QA access',login:access.login,password:access.password,roles:['access_admin']},{employee_code:'Q-R',display_name:'QA reference',login:ref.login,password:ref.password,roles:['reference_admin']},{employee_code:'Q-H',display_name:'QA head',login:head.login,password:head.password,roles:['unit_head']}]};
 const preview=await ok('lc9/first-setup/preview',owner,plan),initial=await ok('lc9/first-setup/configure',owner,{plan,confirmation:preview.confirmation,confirmed:true});day=initial.day;const until=plus(day,30),unit=initial.unit_id;
 for(const u of [head,access,ref])await login(u);await ok('lc9/first-setup/finish',owner,{expected_revision:2,confirmed:true});
 const work=await directory(head,'workplace',{unit_id:unit,code:'FRV-W',name:'QA place'}),roles=(await ok('lc9/access-requests',head)).roles;
 async function create(name,keys){const u=account('qa.'+name),p=await ok('directory/change',head,{type:'person',operation:'create',id:null,expected_revision:0,fields:{employee_code:'Q-'+name,display_name:'QA '+name,unit_id:unit,profession_id:null,position_id:null,shift_id:null},initial:{valid_from:day,mode:'day_5_2',workplace_ids:[work.id],reason:note}});u.person=p;
 const a=await ok('lc9/admin-account',access,{command:'create',person_id:p.id,login:u.login,note,confirmed:true});u.password=a.issued_password;await login(u);
 for(const key of keys){const role=roles.find(r=>r.code==='LC81_TWI_'+key.toUpperCase());assert(role,key);const scope=role.scopes[0]==='unit_tree'?{kind:'unit_tree',unit_id:unit}:{kind:role.scopes[0]};const req=await ok('lc9/access-request',head,{person_id:p.id,employment_id:p.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope,valid_to:until,reason:note});await ok('lc9/access-request/change',access,{id:req.id,expected_revision:req.rev,command:'approve',note});}await login(u);return u;}
 const teacher=await create('teacher',['instructor','sop_author']),trainer=await create('trainer',['internal_trainer']),learner=await create('learner',['trainee']),safety=await create('safety',[]),engineer=await create('engineer',[]),director=await create('director',[]);

 await stop();await open({ownerMaintenance:true});for(const [u,key,scope] of [[safety,'safety_head',unit],[engineer,'chief_engineer',unit],[director,'director',initial.site]])await store.lc9OwnerWorkAppointment({role_key:key,person_id:u.person.id,scope_unit_id:scope,valid_to:until,reason:note,confirmed:true});await stop();await open();await serve();for(const u of [head,access,teacher,trainer,learner,safety,engineer,director])await login(u);
 const op=await directory(trainer,'operation',{unit_id:unit,equipment_id:null,workplace_id:work.id,code:'FRV-OP',name:'QA operation',criticality:'normal'});
 const context=(kind,command='create',id=null,revision_id=null,origin_id=null,origin_revision=null,operation_id=op.id)=>({kind,command,id,revision_id,operation_id,origin_id,origin_revision});
 const frvText=after=>JSON.stringify({schemaVersion:'FRV-1.3',study:{studyId:'QA-FRV',operationId:op.id,workplace:'QA'},comparisonApproved:true,cycles:[{phase:'baseline',cycleNo:1,observations:[{id:'o1',actionRaw:note,valueType:'VA',durationSec:120}]},{phase:'improved',cycleNo:2,observations:[{id:'o2',actionRaw:note,valueType:'VA',durationSec:after,standardCandidate:true}]}],standard:{outdated:false,steps:[{action:note,plannedTimeSec:after,sourceObservationIds:['o2'],keyMoment:'QA sample',reason:'QA only',safety:note,valueType:'VA'}]}});
 const save=async(ctx,text,title,code,observed_at,actor=teacher)=>{const o=await ok('library/open',actor,ctx);return ok('library/save',actor,{request_id:randomUUID(),context:ctx,expected_revision:o.expected_revision,title,code,observed_at,text});};
 const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4jkAAAAASUVORK5CYII=';
 const compose=(text,version)=>{const raw=JSON.parse(text),c=raw.constructor;assert.equal(c.steps.length,1);c.meta={...c.meta,operation:op.name,workplace:work.name,tools:'QA only',safety:note};for(const st of c.steps){st.hasPhoto=true;raw.photoAssets[String(st.id)]={original:image,rendered:null,ext:'png',annotations:[]};}c.twi={enabled:true};for(const [section,key] of twiFields){c.twi[section]??={};c.twi[section][key]='QA '+section+' '+key;}c.twi.sourceSignature=sopTwiSignature(c);const base={schemaVersion:2,document:{...raw.document,number:'QA-FRV-SOP',version},constructor:c,photoAssets:raw.photoAssets};return JSON.stringify({...base,integrity:{algorithm:'SHA-256',sha256:createHash('sha256').update(JSON.stringify(base)).digest('hex')}});};
 const f=await save(context('frv'),frvText(90),'QA FRV',null,day);
 const initialCtx=context('sop','create',null,null,f.id,f.rev),initialOpen=await ok('library/open',teacher,initialCtx);
 const first=await save(initialCtx,compose(initialOpen.text,1),'QA SOP','QA-FRV-SOP',null);
 const actors={safety,engineering:engineer,twi:trainer,director,publish:director};
 const detail=(s,u=teacher)=>ok('sop-approval/detail?id='+s.revision_id,u);
 async function queue(s,round,stage){
  const match=x=>x.route?.type==='sop_approval'&&x.route.id===s.revision_id&&x.route.round_id===round;
  for(const u of [safety,engineer,trainer,director]){
   const expected=stage&&actors[stage]===u?[stage]:[];
   const actions=(await ok('notifications?filter=actions&limit=50',u)).items.filter(match);
   assert.deepEqual(actions.map(x=>x.route.stage),expected,u.login+' notification queue');
   const personal=(await ok('calendar/view?mode=plan&from='+day+'&to='+day,u)).items.filter(match);
   assert.deepEqual(personal.map(x=>x.route.stage),expected,u.login+' personal plan');
   if(expected.length){
    const n=actions[0];assert.equal(n.pending,true);
    const read=await ok('notifications/read',u,{id:n.id});assert.deepEqual(read.route,n.route);
    assert(read.read_at);await expect(404,'notifications/resolve?id='+n.id,learner);
    const pending=(await ok('notifications?filter=actions&limit=50',u)).items.filter(match);
    assert.deepEqual(pending.map(x=>x.id),[n.id]);assert(pending[0].read_at);
   }
  }
 }
 async function publish(s,impact){
  await ok('library/passport',teacher,{id:s.id,revision_id:s.revision_id,expected_revision:s.rev,print_format:'portrait',changed_on:day});const d=await detail(s);
  await ok('sop-approval/submit',teacher,{revision_id:s.revision_id,expected_revision:d.document_rev,mode:'sequential',participants:Object.entries(actors).map(([stage,u])=>({stage,account_id:u.user.id,due_on:day})),note});
  for(const stage of ['safety','engineering','twi','director']){const d=await detail(s);if(impact==='retrain')await queue(s,d.round.id,stage);await ok('sop-approval/change',actors[stage],{revision_id:s.revision_id,round_id:d.round.id,expected_revision:d.document_rev,expected_round_revision:d.round.rev,command:'approve',stage,note});}
  const v=await detail(s,trainer);await ok('sop-approval/impact',trainer,{revision_id:s.revision_id,round_id:v.round.id,expected_revision:v.document_rev,expected_round_revision:v.round.rev,expected_impact_revision:0,decision:impact,reason:note});const dv=await detail(s);if(impact==='retrain')await queue(s,dv.round.id,'publish');await ok('sop-approval/change',director,{revision_id:s.revision_id,round_id:dv.round.id,expected_revision:dv.document_rev,expected_round_revision:dv.round.rev,command:'publish',stage:'publish',note});assert.equal((await detail(s)).document_state,'effective');if(impact==='retrain')await queue(s,dv.round.id,null);
 }

 await publish(first,'initial');
 const edited=await save(context('frv','save',f.id),frvText(60),'QA FRV',null,day);
 const other=await directory(trainer,'operation',{unit_id:unit,equipment_id:null,workplace_id:work.id,code:'FRV-OTHER',name:'QA other operation',criticality:'normal'});
 await save(context('frv','create',null,null,null,null,other.id),frvText(40),'QA other FRV',null,day);
 const finalized=await ok('library/finalize',teacher,{id:f.id,expected_revision:edited.rev,note});
 browser=await chromium.launch({headless:true});
 const record=async(name,p)=>{assert.equal(await p.locator('#status.error:visible').count(),0,name+' visible error');await p.screenshot({path:path.join(evidence,name+'.png'),animations:'disabled'});results.push({name,width:p.viewportSize().width,result:'PASS'});console.log('LC95_RELEASE5B_BROWSER_PASS '+name);};
 async function profile(u,width=1440){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:width===390?844:900}}),p=await ctx.newPage();p.setDefaultTimeout(20000);
  diagnosticPage=p;p.on('pageerror',e=>errors.push(e.name));p.on('dialog',d=>d.dismiss());await p.goto(origin);
  await p.locator('#login input[name=login]').fill(u.login);await p.locator('#login input[name=password]').fill(u.password);await p.getByRole('button',{name:'Войти',exact:true}).click();
  await p.locator('#workspace').waitFor();
  const content=p.locator('#content'),btn=name=>content.getByRole('button',{name,exact:true});
  const ready=async()=>{await p.bringToFront();await p.locator('html:not(.lc81-access-check)').waitFor();await p.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});await p.locator('#save-indicator[data-kind="saved"]').waitFor();assert.equal(await p.locator('#status.error:visible').count(),0)};
  const go=async(action,heading)=>{await ready();const nav=p.locator('#nav [data-action="'+action+'"]'),group=nav.locator('xpath=ancestor::details');await nav.waitFor({state:'attached'});if(await p.locator('#menu').isVisible()&&await p.locator('#menu').getAttribute('aria-expanded')!=='true')await p.locator('#menu').click();if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();await nav.click();await p.locator('#nav [data-action="'+action+'"][aria-current="page"]').waitFor({state:'attached'});if(heading)await content.getByRole('heading',{name:heading,exact:true}).waitFor();await ready()};
  const response=(route,method='GET',match=()=>true)=>p.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/'+route&&r.request().method()===method&&match(new URL(r.url())));
  return {ctx,p,content,btn,go,ready,response};
 }
 const historyHeading='Редакции и черновики СОП';
 const rowFor=(q,v)=>q.content.locator('tr').filter({has:q.p.getByRole('cell',{name:'QA-FRV-SOP',exact:true})}).filter({has:q.p.getByRole('cell',{name:'v'+v,exact:true})});
 async function snapshot(q,v,seconds,current){
  await q.go('sop.read_history',historyHeading);
  const opening=q.response('library/card','GET');
  await rowFor(q,v).getByRole('button',{name:'Карточка СОП',exact:true}).click();
  const response=await opening;assert.equal(response.status(),200);
  const cardData=await response.json();assert.equal(cardData.revision.version_no,v);
  assert(cardData.origin,'Historical source must be readable by the scoped internal trainer');
  assert.equal(cardData.origin.current,current);
  const card=q.content.locator('section.panel').filter({has:q.p.getByRole('heading',{name:'Карточка СОП · QA-FRV-SOP · v'+v,exact:true})}).last();
  await card.getByRole('heading',{name:'Карточка СОП · QA-FRV-SOP · v'+v,exact:true}).waitFor();
  await card.locator('button[data-tab=frv]').waitFor();
  if(cardData.revision.state==='effective')await q.content.getByText('Действующая редакция v'+v+' подтверждена',{exact:true}).waitFor();
  const pending=q.response('library/origin','GET',url=>url.searchParams.get('id')===cardData.revision.revision_id);
  await card.locator('button[data-tab=frv]').click();
  const originResponse=await pending;assert.equal(originResponse.status(),200);
  const originData=await originResponse.json();assert.equal(originData.summary.after,seconds);assert.equal(originData.current,current);
  const snap=card.locator('section.panel').filter({has:q.p.getByRole('heading',{name:'Сохранённый снимок исходного ФРВ',exact:true})}).last();
  await snap.getByRole('heading',{name:'Сохранённый снимок исходного ФРВ',exact:true}).waitFor();
  const improved=snap.locator('tr').filter({has:q.p.getByRole('cell',{name:'После улучшения',exact:true})});
  await improved.getByRole('cell',{name:String(seconds),exact:true}).waitFor();
  await snap.getByText(current?'Источник совпадает с текущими замерами.':'Исследование изменилось после создания этой редакции. Ниже — сохранённый исходный снимок, не новые замеры.',{exact:true}).waitFor();
  await record('frv-v'+v+'-'+seconds+'-'+q.p.viewportSize().width,q.p);
 }
 let second;
 if(scope==='frv'){
 phase='FRV visibility by role and actual editor save';
 // The shared final-study floor does not grant historical source access.
 // Author has revise rights; internal trainer has full scoped FRV history.
 const authorCard=await ok('library/card?id='+first.revision_id,teacher);
 assert.equal(authorCard.origin,null);assert.equal(authorCard.revision.can_revise,true);
 const trainerCard=await ok('library/card?id='+first.revision_id,trainer);
 assert(trainerCard.origin&&!trainerCard.origin.current);
 const historical=await profile(trainer);await snapshot(historical,1,90,false);await historical.ctx.close();
 const a=await profile(teacher);
 await a.go('sop.read_history',historyHeading);
 const row=rowFor(a,1),choose=row.getByRole('button',{name:'Создать редакцию из ФРВ',exact:true});
 await choose.click();
 const selector=row.locator('select[name=revision_frv]'),start=row.getByRole('button',{name:'Открыть проект из ФРВ',exact:true});
 await selector.waitFor();assert(await start.isDisabled());
 assert.deepEqual(await selector.locator('option').evaluateAll(ns=>ns.map(n=>n.value)),['',f.id]);
 assert((await selector.locator('option').last().textContent()).includes('рев. '+finalized.rev));
 await record('frv-catalog-choice',a.p);
 await choose.click();await row.getByRole('button',{name:'Карточка СОП',exact:true}).click();
 const card=a.content.locator('section.panel').filter({has:a.p.getByRole('heading',{name:'Карточка СОП · QA-FRV-SOP · v1',exact:true})}).last();
 await a.content.getByText('Действующая редакция v1 подтверждена',{exact:true}).waitFor();
 await card.locator('button[data-tab=passport]').click();
 await card.getByRole('button',{name:'Создать редакцию из ФРВ',exact:true}).click();
 const pick=card.locator('select[name=revision_frv]'),openProject=card.getByRole('button',{name:'Открыть проект из ФРВ',exact:true});
 await pick.waitFor();assert(await openProject.isDisabled());await pick.selectOption(f.id);assert(await openProject.isEnabled());
 await record('frv-passport-choice',a.p);
 const openedResponse=a.response('library/open','POST');await openProject.click();const opened=await openedResponse;assert.equal(opened.status(),200);
 const openedPacket=opened.request().postDataJSON();assert.equal(openedPacket.revision_id,first.revision_id);assert.equal(openedPacket.origin_id,f.id);assert.equal(openedPacket.origin_revision,finalized.rev);
 const openedBody=await opened.json();assert.equal(JSON.parse(openedBody.text).constructor.steps[0].frvSource.observedTimeSec,60);
 await a.p.getByText('Редактор готов · рабочая копия в памяти',{exact:true}).waitFor();
 await a.p.frameLocator('#lc81-editor-frame').locator('#lc-editor-send').click();
 await a.p.locator('#lc81-library-host').getByRole('heading',{name:'Проверка исходного файла',exact:true}).waitFor();
 await a.p.locator('#lc81-library-host input[name=library_title]').fill('QA new SOP revision');
 const saveResponse=a.response('library/save','POST');await a.p.locator('#lc81-library-host').getByRole('button',{name:'Создать новую редакцию',exact:true}).click();
 const saved=await saveResponse;assert.equal(saved.status(),200);
 const sent=saved.request().postDataJSON();assert.equal(sent.context.origin_id,f.id);assert.equal(sent.context.origin_revision,finalized.rev);assert.equal(sent.context.revision_id,first.revision_id);
 second=await saved.json();assert.equal(second.id,first.id);assert.notEqual(second.revision_id,first.revision_id);
 await a.p.locator('#lc81-library-host').waitFor({state:'detached'});
 await a.ctx.close();
 const historicalAfter=await profile(trainer);
 await snapshot(historicalAfter,1,90,false);await snapshot(historicalAfter,2,60,true);await historicalAfter.ctx.close();
 phase='learner current edition';
 const l=await profile(learner,390);await l.go('sop.read_effective','Каталог действующих СОП предприятия');
 // Mobile CSS makes these semantic table roles presentation-only. Match
 // the actual visible registry row, its labeled fields, and the protected
 // current-card response rather than depending on accessibility table roles.
 const mobileRow=l.content.locator('tr').filter({has:l.p.locator('td[data-label="Код"]').getByText('QA-FRV-SOP',{exact:true})});
 await mobileRow.locator('td[data-label="Редакция"]').getByText('v1',{exact:true}).waitFor();
 assert.equal(await mobileRow.count(),1);
 assert.equal(await l.content.locator('td[data-label="Редакция"]').getByText('v2',{exact:true}).count(),0);
 assert.equal(await l.btn('Создать редакцию из ФРВ').count(),0);
 await record('learner-mobile-catalog-v1',l.p);
 const current=l.response('library/current-card','GET',url=>url.searchParams.get('document_id')===first.id);
 await mobileRow.getByRole('button',{name:'Открыть СОП',exact:true}).click();
 const confirmed=await current;assert.equal(confirmed.status(),200);
 const learnerCard=await confirmed.json();assert.equal(learnerCard.revision.revision_id,first.revision_id);assert.equal(learnerCard.revision.version_no,1);
 assert(!learnerCard.versions.some(x=>x.revision_id===second.revision_id));
 await l.content.getByText('Действующая редакция v1 подтверждена',{exact:true}).waitFor();
 await record('learner-current-v1',l.p);await l.ctx.close();
 assert.deepEqual(errors,[],'browser page errors');
 console.log('LC95_RELEASE5B_EXACT_ARTIFACT_FRV_BROWSER_OK');return;
 }
 // Independent approval fixture: a native API-created second revision.
 // Failure of the separate FRV UI test cannot hide approval results.
 phase='approval fixture';
 const ctx=context('sop','revise',first.id,first.revision_id,f.id,finalized.rev),opened=await ok('library/open',teacher,ctx);
 second=await save(ctx,compose(opened.text,2),'QA new SOP revision',null,null);
 // Fixture completion for route acceptance: the browser-created revision is
 // deliberately incomplete; add required photo and TWI via the native API.
 // The UI's FRV-derived save above is never replaced with an API create.
 // The approval fixture already contains the required photo and TWI.
 await ok('library/passport',teacher,{id:second.id,revision_id:second.revision_id,expected_revision:second.rev,print_format:'portrait',changed_on:day});
 const participants=Object.entries(actors).map(([stage,u])=>({stage,account_id:u.user.id,due_on:day}));
 async function submit(mode){
  const q=await profile(teacher);await q.go('sop.read_history',historyHeading);await rowFor(q,2).getByRole('button',{name:'Согласование СОП',exact:true}).click();
  const route=q.content.locator('form').filter({has:q.p.locator('select[name=mode]')});
  await route.locator('select[name=mode]').selectOption(mode);
  for(const x of participants){await route.locator('select[name=account_'+x.stage+']').selectOption(x.account_id);await route.locator('input[name=due_'+x.stage+']').fill(x.due_on)}
  await route.locator('textarea[name=note]').fill('QA '+mode+' round');
  const pending=q.response('sop-approval/submit','POST');await route.getByRole('button',{name:'Отправить на согласование',exact:true}).click();assert.equal((await pending).status(),200);
  const d=await detail(second);await q.content.getByRole('heading',{name:'Зафиксированный маршрут · раунд '+d.round.no,exact:true}).waitFor();await record('submitted-round-'+d.round.no,q.p);await q.ctx.close();return d.round;
 }
 async function verifyRound(q,round,stage){
  const title='Согласование СОП · QA-FRV-SOP · v2';
  await q.content.getByRole('heading',{name:title,exact:true}).waitFor();
  await q.content.getByRole('heading',{name:'Зафиксированный маршрут · раунд '+round.no,exact:true}).waitFor();
  assert.equal(await q.btn('Вернуть на доработку').count(),stage?1:0);
 }
 async function queues(round,wanted,tag,decision=null){
  for(const [stage,u] of Object.entries(actors).filter(([k])=>k!=='publish'&&(!decision||k===decision))){
   phase=tag+' '+stage;const active=wanted.includes(stage);const q=await profile(u,stage==='safety'||stage==='twi'?390:1440);
   await q.go('plan.read','Мой план работы');
   const links=q.btn('Открыть согласование');if(active){await links.waitFor();assert.equal(await links.count(),1);await record(tag+'-'+stage+'-plan',q.p);const pending=q.response('sop-approval/detail','GET',url=>url.searchParams.get('id')===second.revision_id);await links.click();const resp=await pending;assert.equal(resp.status(),200);assert.equal(new URL(resp.url()).searchParams.get('round_id'),round.id);const v=await resp.json();assert.equal(v.round.id,round.id);assert(v.can_decide.includes(stage));await verifyRound(q,round,stage);}else{assert.equal(await links.count(),0);await record(tag+'-'+stage+'-no-plan',q.p)}
   await q.p.locator('#lc82-bell').click();const inbox=q.p.locator('dialog.lc82-notification-dialog');
   await inbox.getByRole('button',{name:'Требуют действия',exact:true}).waitFor();
   const pending=q.response('notifications','GET',url=>url.searchParams.get('filter')==='actions');await inbox.getByRole('button',{name:'Требуют действия',exact:true}).click();const feed=await pending;assert.equal(feed.status(),200);const data=await feed.json();
   const items=data.items.filter(x=>x.route?.type==='sop_approval'&&x.route.id===second.revision_id);
   assert.equal(items.length,active?1:0);
   // Wait for this filter's rendering even for the negative branch.
   await inbox.getByText('Непрочитанных: '+data.unread+' · требуют действия: '+data.action_count+' · записей в выборке: '+data.total,{exact:true}).waitFor();
   if(active){
    const n=items[0];assert.equal(n.route.round_id,round.id);assert.equal(n.route.stage,stage);
    const notice=inbox.locator('article[data-notice-id="'+n.id+'"]');await notice.waitFor();await record(tag+'-'+stage+'-inbox',q.p);
    const pendingDetail=q.response('sop-approval/detail','GET',url=>url.searchParams.get('id')===second.revision_id);
    await notice.getByRole('button',{name:'Открыть согласование',exact:true}).click();const resp=await pendingDetail;assert.equal(resp.status(),200);assert.equal(new URL(resp.url()).searchParams.get('round_id'),round.id);const d=await resp.json();assert(d.can_decide.includes(stage));
    await inbox.waitFor({state:'hidden'});await verifyRound(q,round,stage);await record(tag+'-'+stage+'-exact-card',q.p);
    if(decision===stage){const form=q.content.locator('form').filter({has:q.p.getByRole('button',{name:'Вернуть на доработку',exact:true})});await form.locator('textarea[name=note]').fill('QA return from reviewer');const changed=q.response('sop-approval/change','POST');await form.getByRole('button',{name:'Вернуть на доработку',exact:true}).click();assert.equal((await changed).status(),200);await q.content.getByRole('heading',{name:'История решений раунда',exact:true}).waitFor();await record(tag+'-returned',q.p)}
   }else{assert.equal(await inbox.getByRole('button',{name:'Открыть согласование',exact:true}).count(),0);await record(tag+'-'+stage+'-no-inbox',q.p)}
   await q.ctx.close();
  }
 }
 phase='sequential return';const round1=await submit('sequential');await queues(round1,['safety'],'sequential');
 // Return via real UI separately so the previous phase sees all roles
 // in the same active round.
 await queues(round1,['safety'],'before-return','safety');
 assert.equal((await detail(second)).round.state,'returned');await queues(round1,[],'after-return');
 phase='parallel recall';const round2=await submit('parallel');assert.notEqual(round2.id,round1.id);await queues(round2,['safety','engineering','twi'],'parallel');
 const organizer=await profile(teacher);await organizer.go('sop.read_history',historyHeading);await rowFor(organizer,2).getByRole('button',{name:'Согласование СОП',exact:true}).click();await organizer.content.getByText('Вернуть / изменить маршрут',{exact:true}).click();const cancel=organizer.content.locator('form').filter({has:organizer.p.getByRole('button',{name:'Вернуть на доработку организатором',exact:true})});await cancel.locator('textarea[name=note]').fill('QA recall from organizer');const cancelled=organizer.response('sop-approval/change','POST');await cancel.getByRole('button',{name:'Вернуть на доработку организатором',exact:true}).click();assert.equal((await cancelled).status(),200);await organizer.content.getByRole('heading',{name:'История решений раунда',exact:true}).waitFor();await record('organizer-recall',organizer.p);await organizer.ctx.close();assert.equal((await detail(second)).round.state,'returned');await queues(round2,[],'after-recall');
 phase='new round';const round3=await submit('sequential');assert.notEqual(round3.id,round2.id);assert.notEqual(round3.id,round1.id);await queues(round3,['safety'],'resubmitted');
 for(const old of [round1,round2]){const d=await ok('sop-approval/detail?id='+second.revision_id+'&round_id='+old.id,safety);assert.equal(d.round.id,old.id);assert.equal(d.round.state,'returned');assert.deepEqual(d.can_decide,[])}
 assert.deepEqual(errors,[],'browser page errors');
 console.log('LC95_RELEASE5B_EXACT_ARTIFACT_BROWSER_OK');
}catch(error){
 // Screenshots only after login and only in the working UI; no secrets,
 // cookies, response dumps or full traces.
 if(diagnosticPage&&!diagnosticPage.isClosed()&&await diagnosticPage.locator('#workspace').isVisible().catch(()=>false)&&!await diagnosticPage.locator('#login:visible').count().catch(()=>1)){
  await diagnosticPage.screenshot({path:path.join(evidence,'failure.png'),animations:'disabled'}).catch(()=>{});
 }
 throw error;
}finally{
 await fs.writeFile(path.join(evidence,'result.json'),JSON.stringify({sourceCommit:expectedSha,scope,phase,results,pageErrors:errors},null,2));
 await browser?.close();await stop();if(proxy)await new Promise(r=>{proxy.close(r);proxy.closeAllConnections?.()});await fs.rm(root,{recursive:true,force:true});
}
});
