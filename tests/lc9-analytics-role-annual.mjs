/** Real portal + protected APIs on a disposable COPY of the annual synthetic demo.
 * No private demo data or credentials in the repo or evidence directory. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mock} from 'node:test';
import {chromium} from 'playwright';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {createNativeWorkBrowser} from './lc9-native-work-browser.mjs';
const source=path.resolve(process.argv[2]||''),out=path.resolve(process.argv[3]||'');
assert(process.argv.length===4&&/^lc9-demo-/.test(path.basename(source))&&!out.startsWith(source+path.sep));
const accounts=JSON.parse(await fs.readFile(path.join(source,'private-logins.json'),'utf8'));
assert(accounts.length===110&&accounts.every(x=>x.login.startsWith('demo.')));
const cases=[
 ['INTERNAL_TRAINER','trainer-engineering','analytics.read',['training','audit','sop','skills']],
 ['UNIT_HEAD','head-mech','analytics.read',['training','skills','sop','audit']],
 ['LINE_MANAGER','line','analytics.read',['training','skills','sop','audit']],
 ['CHIEF_ENGINEER','chief-engineer','analytics.read',['sop','audit']],
 ['SAFETY_HEAD','safety','analytics.read',['sop']],
 ['DIRECTOR','director','analytics.read',['sop']],
 ['TWI_PORTAL_HEAD','portal-owner','analytics.read',['training','audit','sop','skills']],
 ['PRODUCTION_HEAD','shop','lc9.leadership.view.analytics',['training','skills','sop','audit']],
 ['PRODUCTION_DIRECTOR','production','lc9.leadership.view.analytics',['training','skills','sop','audit']],
 ['COMMERCIAL_DIRECTOR','commercial','lc9.leadership.view.analytics',['training','skills','audit']],
 ['SHIFT_HEAD','shift-a','lc9.shift.view.analytics',['training','skills']],
 ['REFERENCE_ADMIN','references',null,[]],['ACCESS_ADMIN','access',null,[]],
 ['TRAINEE','learner',null,[]],['INSTRUCTOR','mech-01',null,[]]
];
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'qa-analytics-roles-'));await fs.mkdir(out,{recursive:true});
const SLICE_DAY='2026-12-02',SHIFT_ANALYSIS_FROM='2026-10-01';
mock.timers.enable({apis:['Date'],now:Date.parse(SLICE_DAY+'T05:00:00Z')});
let store,server,bridge,browser;const results=[];

const sorted=xs=>[...xs].sort();
function auth(login){
 const fixture=accounts.find(a=>a.login===login);assert(fixture,login);
 const a=store.authenticate(fixture.login,fixture.password);assert(a,login);
 return {args:[a.id,a.credential_revision],person:a.person_id};
}
const endpoint=(name,query)=>'/api/lc81/'+name+'?'+new URLSearchParams(query);
const waitEvidence=(page,scope,section,status='',unit='')=>page.waitForResponse(r=>{
 const u=new URL(r.url());
 return r.request().method()==='GET'&&u.pathname==='/api/lc81/center/role-evidence'&&u.searchParams.get('analysis')==='1'&&
  Object.entries(scope).every(([k,v])=>u.searchParams.get(k)===String(v))&&u.searchParams.get('section')===section&&
  (u.searchParams.get('status')||'')===status&&(u.searchParams.get('unit_filter')||'')===unit;
});
function proof(content,section){return content.locator('[data-lc9-role-evidence='+JSON.stringify(section)+']')}
function evidenceRead(args,scope,id,status='',unit='',offset=0){return store.roleDashboardEvidence(...args,scope,id,status,'',offset,unit,true)}
function allRows(args,scope,id,expected,{status='',unit='',first=null,allowed=null,dated=false}={}){
 let rows=[],page=first||evidenceRead(args,scope,id,status,unit);
 const total=page.total;
 assert.equal(total,expected,id+' exact total');
 for(;;){
  assert.equal(page.total,total,id+' paginated total');
  assert.equal(page.offset,rows.length,id+' pagination offset');
  assert(page.limit>0&&page.items.length===Math.min(page.limit,total-rows.length),id+' page size');
  for(const r of page.items){
   if(unit)assert.equal(r.unit_id,unit,id+' exact unit');
   if(allowed&&(dated||r.unit_id!=null))assert(allowed.has(r.unit_id),id+' outside authorized units');
   if(dated)assert(r.date>=scope.from&&r.date<=scope.to,id+' outside period');
   if(status)assert.equal(r.status,status,id+' exact status');
  }
  rows.push(...page.items);
  if(rows.length===total)break;
  page=evidenceRead(args,scope,id,status,unit,rows.length);
 }
 assert.equal(new Set(rows.map(r=>r.key)).size,total,id+' duplicate source keys');
 return rows;
}
function checkPublished(args,data,read){
 const {scope,choice}=data,model=data.period_analytics;
 if(!model?.scope)return {period:0,restricted:0};
 assert.deepEqual(sorted(model.scope.unit_ids),sorted(choice.units.filter(u=>!scope.unit_id||scope.unit_id===u.id).map(u=>u.id)));
 let period=0,restricted=0;
 for(const s of model.series){
  if(s.availability!=='available'){
   assert.deepEqual(s.months,[]);assert.deepEqual(s.units,[]);assert.equal(s.total,undefined);
   for(const m of s.metrics)assert.throws(()=>evidenceRead(args,scope,'period:'+s.id+':total:'+m.key),e=>e.status===404);
   restricted++;continue;
  }
  for(const m of s.metrics){
   const full=s.total[m.key],total=read(full.id,full.count,{dated:true});period++;
   const monthly=[],units=[];
   for(const r of s.months){
    const v=r.values[m.key],xs=read(v.id,v.count,{dated:true});period++;
    assert(xs.every(x=>x.date.slice(0,7)===r.label),v.id+' exact month');monthly.push(...xs.map(x=>x.key));
   }
   for(const r of s.units){
    const v=r.values[m.key],xs=read(v.id,v.count,{dated:true});period++;
    assert(xs.every(x=>x.unit_id===r.key.slice('unit:'.length)),v.id+' exact department');units.push(...xs.map(x=>x.key));
   }
   assert.deepEqual(sorted(monthly),sorted(total.map(x=>x.key)),full.id+' month partition');
   assert.deepEqual(sorted(units),sorted(total.map(x=>x.key)),full.id+' unit partition');
  }
 }
 return {period,restricted};
}
async function checkRoleGraphs(page,workspace,content,role,data,args){
 const scope=data.scope,allowed=new Set(data.choice.units.filter(u=>!scope.unit_id||scope.unit_id===u.id).map(u=>u.id));
 const cache=new Map(),read=(id,count,opt={})=>{
  const key=JSON.stringify([id,opt.status||'',opt.unit||'']);
  if(!cache.has(key))cache.set(key,allRows(args,scope,id,count,{...opt,allowed}));
  const rows=cache.get(key);assert.equal(rows.length,count,id+' repeated total');
  if(opt.dated)assert(rows.every(r=>r.date>=scope.from&&r.date<=scope.to),id+' cached dates');
  return rows;
 };
 const selectors='button[data-period-evidence][data-count],button[data-ux-insight-id][data-count],button[data-role-metric-section][data-count]';
 const tested=new Set(),counts={desktop:0,mobile:0,returned:0,filtered:0,denied:0};
 const fields=()=>content.evaluate(n=>Object.fromEntries(['role_unit_id','role_from','role_to'].map(k=>[k,n.querySelector('[name="'+k+'"]')?.value??null])));
 const expectedFields={role_unit_id:scope.unit_id,role_from:scope.from,role_to:scope.to};
 assert.deepEqual(await fields(),expectedFields,role+' initial filters');
 const snapshot=async()=>workspace.locator(selectors).evaluateAll(ns=>ns.filter(b=>b.getClientRects().length&&!b.disabled).map(b=>({
  id:b.dataset.periodEvidence||b.dataset.uxInsightId||b.dataset.roleMetricSection,status:b.dataset.roleMetricStatus||'',unit:b.dataset.roleMetricUnit||'',count:Number(b.dataset.count),
  period:!!b.dataset.periodEvidence,audit:!!b.dataset.uxInsightId,value:b.dataset.value??'',denominator:b.dataset.denominator??''
 })));
 const publishedPeriod=new Map(data.period_analytics?.series.flatMap(s=>s.availability==='available'?[...Object.values(s.total),...s.months.flatMap(r=>Object.values(r.values)),...s.units.flatMap(r=>Object.values(r.values))].map(v=>[v.id,v.count]):[])||[]);
 const publishedAudit=new Map((data.audit_insights?.groups||[]).filter(g=>g.availability==='available').flatMap(g=>[...g.months,...g.pareto,...(g.people||[]).flatMap(p=>p.months),...(g.repeated||[])].map(v=>[v.id,v])));
 const publishedSections=new Map(data.sections.map(s=>[s.id,s]));
 function expectation(x){
  if(x.period){assert.equal(publishedPeriod.get(x.id),x.count,x.id+' projected period count');return}
  if(x.audit){const v=publishedAudit.get(x.id);assert(v,x.id);assert.equal(v.count,x.count);assert.equal(x.value,String(v.value??''));assert.equal(x.denominator,String(v.denominator??''));return}
  const section=publishedSections.get(x.id);assert(section&&section.availability==='available',x.id);
  const target=x.unit?section.unit_breakdown.find(r=>r.id===x.unit):section;assert(target,x.id);
  assert.equal(x.count,x.status?target.statuses.find(r=>r.key===x.status)?.count:target.total,x.id+' projected section count');
 }
 async function verifyVisible(width){
  const values=await snapshot();
  for(const x of values){
   const key=JSON.stringify([width,x.id,x.status,x.unit]);
   expectation(x);if(tested.has(key))continue;tested.add(key);
   const attrs=x.period?'data-period-evidence':x.audit?'data-ux-insight-id':'data-role-metric-section';
   let pick=workspace.locator('button['+attrs+'='+JSON.stringify(x.id)+'][data-count='+JSON.stringify(String(x.count))+']');
   // An identical section/status can appear in the focus card and chart.
   // Select by all attributes and visibility, never by its displayed number.
   if(!x.period&&!x.audit){
    const status=x.status?'[data-role-metric-status='+JSON.stringify(x.status)+']':':is(:not([data-role-metric-status]),[data-role-metric-status=""])';
    const unit=x.unit?'[data-role-metric-unit='+JSON.stringify(x.unit)+']':':is(:not([data-role-metric-unit]),[data-role-metric-unit=""])';
    pick=workspace.locator('button[data-role-metric-section='+JSON.stringify(x.id)+']'+status+unit+':visible').first();
   }else pick=workspace.locator('button['+attrs+'='+JSON.stringify(x.id)+'][data-count='+JSON.stringify(String(x.count))+']:visible').first();
   const [res]=await Promise.all([waitEvidence(page,scope,x.id,x.status,x.unit),pick.click()]);
   assert.equal(res.status(),200,x.id+' exact HTTP read');
   const e=await res.json(),rows=read(x.id,x.count,{status:x.status,unit:x.unit,dated:x.period,first:e});
   assert.equal(e.total,x.count,x.id+' visible count');
   const list=proof(content,x.id);await list.waitFor({state:'visible'});
   assert.equal(await list.getAttribute('data-evidence-total'),String(x.count));
   assert.equal(await list.getAttribute('data-evidence-status'),x.status);
   assert.equal(await list.getAttribute('data-evidence-unit'),x.unit);
   const dom=await list.locator('[data-lc9-role-record]').evaluateAll(ns=>ns.map(n=>n.dataset.lc9RoleRecord));
   assert.deepEqual(dom,e.items.map(r=>r.key),x.id+' visible source records');
   if(x.audit){
    assert.equal(e.value,Number(x.value));
    if(x.denominator!==''){
     assert.equal(e.denominator,Number(x.denominator));
     assert.equal(rows.reduce((n,r)=>n+r.observed,0),e.denominator);
     assert.equal(rows.reduce((n,r)=>n+r.passed,0),e.value);
    }
   }
   assert.deepEqual(await fields(),expectedFields,role+' retained filter');
   counts[width===1440?'desktop':'mobile']++;
   // Exercise at least one real linked source and return for each width,
   // where a role has a route to a record rather than a masked summary.
   if(!returned.has(width)&&e.items.some(r=>r.route)){
    const row=e.items.find(r=>r.route);
    const recordRow=list.locator('[data-lc9-role-record='+JSON.stringify(row.key)+']').locator('xpath=ancestor::tr[1]');
    const control=recordRow.locator('button[data-evidence-route-key="route"]');
    assert.equal(await control.count(),1,role+' exact advertised route control '+x.id);
    const [checked]=await Promise.all([waitEvidence(page,scope,x.id,x.status,x.unit),control.click()]);
    assert.equal(checked.status(),200);assert((await checked.json()).items.some(r=>r.key===row.key&&JSON.stringify(r.route)===JSON.stringify(row.route)));
    // A placeholder or immediately inserted Back button is not a successful
    // opening. The ready marker is only set after protected openLinked.
    const linked=content.locator('[data-lc9-linked-record][data-linked-source-ready="1"]');
    await linked.waitFor({state:'visible'});
    assert.equal(await linked.getAttribute('data-linked-source-id'),row.route.id);
    assert.equal(await linked.getAttribute('data-linked-source-type'),row.route.type);
    const [back]=await Promise.all([waitEvidence(page,scope,x.id,x.status,x.unit),content.getByRole('button',{name:'Вернуться к исходным записям',exact:true}).click()]);
    assert.equal(back.status(),200);const again=await back.json();
    assert.equal(again.total,x.count);assert.equal(again.offset,e.offset);
    assert.deepEqual(again.items.map(r=>r.key),e.items.map(r=>r.key));
    await linked.waitFor({state:'detached'});
    const restored=proof(content,x.id);await restored.waitFor({state:'visible'});
    assert.deepEqual(await restored.locator('[data-lc9-role-record]').evaluateAll(ns=>ns.map(n=>n.dataset.lc9RoleRecord)),e.items.map(r=>r.key));
    assert.deepEqual(await fields(),expectedFields,role+' filters retained on source return');
    if(x.period)assert.equal(await pick.getAttribute('aria-pressed'),'true');
    returned.add(width);counts.returned++;
   }
  }
 }
 const returned=new Set();
 const tabs=await workspace.locator('.lc9-analysis-nav [data-topic]').evaluateAll(ns=>ns.map(n=>n.dataset.topic));
 for(const width of [1440,390]){
  await page.setViewportSize({width,height:940});
  for(const tab of tabs){
   await workspace.locator('[data-topic='+JSON.stringify(tab)+']').click();await verifyVisible(width);
   const cohorts=workspace.locator('.lc9-analysis-subnav[aria-label="Смена или подразделение"] button');
   const cohortCount=await cohorts.count();
   if(cohortCount){
    for(let i=0;i<cohortCount;i++){
     await cohorts.nth(i).click();const modes=workspace.locator('.lc9-analysis-subnav[aria-label="Способ анализа"] button');
     for(let j=0;j<await modes.count();j++){await modes.nth(j).click();await verifyVisible(width)}
    }
   }else{
    const series=workspace.locator('.lc9-analysis-subnav[aria-label="Показатель"] button');
    for(let i=0;i<await series.count();i++){await series.nth(i).click();await verifyVisible(width)}
   }
   const versions=workspace.locator('[data-ux-audit-analytics] [data-version]');
   for(let i=0;i<await versions.count();i++){await versions.nth(i).click();await verifyVisible(width)}
  }
 }
 const published=checkPublished(args,data,read);
 const outsider=store.roleDashboardOptions(...auth('demo.director').args).choices.flatMap(c=>c.units).find(u=>!data.choice.units.some(x=>x.id===u.id));
 if(outsider){
  for(const [name,q] of [
   ['center/role-view',{...scope,unit_id:outsider.id,analysis:1}],
   ['center/role-evidence',{...scope,unit_id:outsider.id,analysis:1,section:'sop',status:'',person_id:'',offset:0}],
   ['center/role-evidence',{...scope,analysis:1,section:'sop',status:'',person_id:'',offset:0,unit_filter:outsider.id}]
  ]){
   const r=await page.request.get(new URL(endpoint(name,q),bridge.origin).href);
   assert.equal(r.status(),403,role+' forged filter '+name);counts.denied++;
  }
 }
 // Explicitly change the normal UI unit filter and compare the server scope
 // to the current controls; every source opened afterwards must be local.
 if(data.choice.units.length>1){
  const u=data.choice.units[0].id,request=page.waitForResponse(r=>{
   const url=new URL(r.url());return url.pathname==='/api/lc81/center/role-view'&&url.searchParams.get('analysis')==='1'&&url.searchParams.get('grant_id')===scope.grant_id&&url.searchParams.get('unit_id')===u;
  });
  await content.locator('[name=role_unit_id]').selectOption(u);const res=await request;assert.equal(res.status(),200);
  const narrow=await res.json();assert.deepEqual(narrow.period_analytics.scope.unit_ids,[u]);await workspace.waitFor();
  const v=narrow.period_analytics.series.find(s=>s.availability==='available');
  if(v){const value=v.total[v.metrics[0].key];allRows(args,narrow.scope,value.id,value.count,{allowed:new Set([u]),dated:true})}
  assert.deepEqual(await fields(),{...expectedFields,role_unit_id:u});counts.filtered++;
 }
 return {...counts,...published,uniqueReadbacks:cache.size};
}
async function checkShiftGraphs(page,workspace,content,data){
 const d=data.training_activity;let count=0;
 const shiftFields=()=>content.evaluate(n=>Object.fromEntries(['grant_id','from','to'].map(k=>[k,n.querySelector('[name="'+k+'"]')?.value??null])));
 const expectedFields={grant_id:data.scope.grant_id,from:data.from,to:data.to};
 assert.deepEqual(await shiftFields(),expectedFields,'Exact shift period shown on screen');
 assert(d,'Authorized shift training projection');
 assert.equal(d.from,data.from);assert.equal(d.to,data.to);
 {
  const expected=new Map();
  for(const x of d.items)for(const [kind,field,metric] of [['plan','due_on','due_assigned'],['fact','held_on','actual_instructions']]){
   const day=x[field];if(!x.values[metric]||!day||day<d.from||day>d.to)continue;
   const key=day.slice(0,7)+':'+kind;if(!expected.has(key))expected.set(key,[]);expected.get(key).push(x.id);
  }
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:940});await workspace.locator('[data-topic=training]').click();
   const bars=workspace.locator('[data-shift-period]'),keys=await bars.evaluateAll(ns=>ns.map(n=>n.dataset.shiftPeriod));
   const months=[...new Set([...expected.keys()].map(k=>k.slice(0,7)))];
   assert.deepEqual(sorted(keys),sorted(months.flatMap(m=>[m+':plan',m+':fact'])),'Every month has exactly both bars');
   for(const key of keys){
    const b=workspace.locator('[data-shift-period='+JSON.stringify(key)+']'),ids=expected.get(key)||[];
    assert.equal(await b.getAttribute('data-count'),String(ids.length),'Shift chart '+key+' in '+data.from+'..'+data.to+' at '+width);
    await b.click();const list=workspace.locator('[data-shift-period-evidence='+JSON.stringify(key)+']');await list.waitFor();
    assert.equal(Number(await list.getAttribute('data-count')),ids.length);
    assert.deepEqual(sorted(await list.locator('[data-shift-period-record]').evaluateAll(ns=>ns.map(n=>n.dataset.shiftPeriodRecord))),sorted(ids),key+' exact assignment IDs');
    assert.deepEqual(await shiftFields(),expectedFields,'Shift period retained after chart click');count++;
   }
  }
 }
 const args=auth('demo.shift-b').args,foreign=store.lc9ShiftWorkspace(...args,{grant_id:'',from:data.from,to:data.to,training_page:0,task_page:0,calendar_page:0,person_page:0,skill_page:0});
 assert.notEqual(foreign.scope.grant_id,data.scope.grant_id);
 const response=await page.request.get(new URL(endpoint('lc9/shift-workspace',{grant_id:foreign.scope.grant_id,from:data.from,to:data.to}),bridge.origin).href);
 assert.equal(response.status(),404,'Another shift denied');
 return {shiftBars:count,denied:1,period:{from:data.from,to:data.to}};
}
async function checkCombinedChief(){
 const chief=auth('demo.chief-engineer'),requester=auth('demo.bootstrap-head'),admin=auth('demo.access');
 const original=store.roleDashboardOptions(...chief.args).choices.find(x=>x.profile==='LC81_TWI_CHIEF_ENGINEER');assert(original);
 const expected=sorted(original.units.map(x=>x.id));assert.equal(expected.length,3);
 const scope={grant_id:original.grant_id,unit_id:'',from:'2026-09-01',to:'2026-11-30'};
 const before=store.roleDashboardView(...chief.args,scope,true);
 const options=store.lc9AccessRequests(...requester.args),person=options.people.find(x=>x.id===chief.person),role=options.roles.find(x=>x.code==='LC81_TWI_LINE_MANAGER');
 assert(person&&role?.additional_unit_scope);
 const outside=person.area_choices.find(x=>!expected.includes(x.id)&&x.name==='Управление и общие службы');assert(outside,'Independent allowed shared branch');
 const note='Synthetic analytics acceptance: independent managerial area';
 const requested=await store.lc9RequestAccess(...requester.args,{person_id:chief.person,employment_id:person.employment_id,role_id:role.id,expected_policy_revision:role.policy_revision,scope:{kind:'unit_tree',unit_id:outside.id},valid_to:person.valid_to&&person.valid_to<'2026-12-31'?person.valid_to:'2026-12-31',reason:note});
 const approved=await store.lc9ChangeAccessRequest(...admin.args,{id:requested.id,expected_revision:requested.rev,command:'approve',note});assert.equal(approved.state,'approved');
 const current=auth('demo.chief-engineer'),choices=store.roleDashboardOptions(...current.args).choices;
 const exact=choices.find(x=>x.grant_id===original.grant_id),extra=choices.find(x=>x.grant_id===approved.grant_id);
 assert.deepEqual(sorted(exact.units.map(x=>x.id)),expected);assert.equal(exact.unit_id,original.unit_id);
 assert(extra?.units.some(u=>u.id===outside.id));assert(!extra.units.some(u=>expected.includes(u.id)));
 const after=store.roleDashboardView(...current.args,scope,true);
 assert.deepEqual(after,before,'Chief projection must not union the independent grant');
 assert.throws(()=>store.roleDashboardView(...current.args,{...scope,unit_id:outside.id},true),e=>e.status===403);
 assert.throws(()=>evidenceRead(current.args,scope,'sop','',outside.id),e=>e.status===403);
 const extraView=store.roleDashboardView(...current.args,{...scope,grant_id:extra.grant_id,unit_id:outside.id},true);
 assert.equal(extraView.choice.grant_id,approved.grant_id);assert.deepEqual(extraView.period_analytics.scope.unit_ids,[outside.id]);
 assert.throws(()=>store.roleDashboardView(...current.args,{...scope,grant_id:extra.grant_id,unit_id:expected[0]},true),e=>e.status===403);
 await fs.writeFile(path.join(out,'combined-chief-analytics.json'),JSON.stringify({chiefDepartments:exact.units.map(u=>u.name),independentArea:outside.name,chiefUnchanged:true,explicitAreaAvailable:true,crossGrantFilterDenied:true},null,2)+'\n');
 console.log('LC9_ANALYTICS_COMBINED_CHIEF_EXTERNAL_AREA_OK');
}

try{
 await fs.cp(path.join(source,'data'),path.join(temp,'data'),{recursive:true,filter:f=>path.basename(f)!=='writer.lock'});
 store=await openSecureQA({dataDir:path.join(temp,'data'),nativeOnly:true});
 bridge=await createNativeWorkBrowser(temp,()=>server);
 server=createSecureQAServer({store,origin:bridge.origin,cloudAiEnabled:false,editorAiEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch();
 // Fail early on the specific regression; still run every original case.
 const orderedCases=[...cases.filter(c=>c[0]==='SHIFT_HEAD'),...cases.filter(c=>c[0]!=='SHIFT_HEAD')];
 for(const [role,who,action,topics] of orderedCases.filter(c=>!process.env.LC9_ANALYTICS_CASES||process.env.LC9_ANALYTICS_CASES.split(',').includes(c[0]))){
  console.log('ROLE',role);
  const a=accounts.find(a=>a.login==='demo.'+who);assert(a,role);
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1440,height:940}});
  page.setDefaultTimeout(16000);const errors=[];page.on('pageerror',e=>errors.push(String(e.message)));
  const nav=page.locator('#nav'),content=page.locator('#content');
  const logged=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/lc81/login'&&r.request().method()==='POST');
  await page.goto(bridge.origin);
  await page.locator('#login [name=login]').fill(a.login);await page.locator('#login [name=password]').fill(a.password);
  await page.getByRole('button',{name:'Войти',exact:true}).click();
  const response=await logged;assert.equal(response.status(),200,role+' login');const {user}=await response.json();
  await page.locator('#nav[aria-busy="false"]').waitFor({state:'attached'});
  if(!action){
   assert(!user.workspace_actions.includes('analytics.read'),role+' must not gain business Analytics');
   if(role==='INSTRUCTOR'){
    const teaching=content.getByRole('button',{name:/^Я обучаю ·/});
    await teaching.click();await content.getByRole('button',{name:'Итоги моих занятий',exact:true}).click();
    await content.locator('[data-teaching-period]').waitFor();
    assert(!(await content.locator('[data-teaching-period]').innerText()).includes('Аудит'));
   }
   for(const w of [1440,390]){await page.setViewportSize({width:w,height:940});assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),role+' overflow '+w);await page.screenshot({path:path.join(out,role+'-'+w+'.png')})}
   results.push({role,widths:[1440,390],standaloneAnalytics:false});await page.close();
   await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify(results,null,2)+'\n');continue;
  }
  const grant=user.role_dashboards?.find(x=>x.profile==='LC81_TWI_'+role);
  assert(grant||role==='SHIFT_HEAD',role+' exact role grant');
  const selector='[data-action="'+action+'"]';
  await content.locator(':scope > *').first().waitFor();
  let entry=nav.locator(selector);
  if(!await entry.count()&&action.endsWith('.view.analytics')&&await nav.locator('[data-action="analytics.read"]').count())entry=nav.locator('[data-action="analytics.read"]');
  if(!await entry.count())entry=content.locator('[data-context-action='+JSON.stringify(action)+'],[data-role-analytics-open]').first();
  if(process.env.LC9_ANALYTICS_TRACE)console.log('NAV',action,user.workspace_actions.includes(action),!!grant?.analytics,await entry.count());
  if(!await entry.isVisible()){
   const more=nav.getByRole('button',{name:'Ещё',exact:true});
   if(await more.count())await more.click();
  }
  if(process.env.LC9_ANALYTICS_TRACE)page.on('response',async r=>{const u=new URL(r.url());if(u.pathname.includes('/center/'))console.log('HTTP',u.pathname,r.status(),u.searchParams.get('analysis'),u.pathname.endsWith('/options')&&r.ok()?(await r.json()).profile_scope?.profile:'');});
  const projection=role==='SHIFT_HEAD'?null:page.waitForResponse(r=>{const u=new URL(r.url());return u.pathname==='/api/lc81/center/role-view'&&u.searchParams.get('analysis')==='1'});
  // The first request (blank dates) initializes the shift's live view.
  // Analytics then requests the explicit quarter through the portal cut.
  // Do not compare the second view with the first response.
  const shiftProjection=role==='SHIFT_HEAD'?page.waitForResponse(r=>{
   const u=new URL(r.url());
   return u.pathname==='/api/lc81/lc9/shift-workspace'&&r.request().method()==='GET'&&u.searchParams.get('from')===SHIFT_ANALYSIS_FROM&&u.searchParams.get('to')===SLICE_DAY;
  }):null;
  const entering=entry.click();
  const workspace=content.locator(role==='SHIFT_HEAD'?'[data-lc9-shift-analytics]':'[data-lc9-analysis-workspace]');
  await Promise.all([entering,workspace.waitFor(),projection,shiftProjection]);
  const rendered=await workspace.locator('.lc9-analysis-nav [data-topic]').evaluateAll(ns=>ns.map(n=>n.dataset.topic));
  if(role==='SAFETY_HEAD')assert.deepEqual(rendered,['overview','sop']);
  for(const name of topics)assert(rendered.includes(name),role+' missing '+name+' from '+rendered.join(','));
  let data;
  if(projection){
   const http=await projection;assert.equal(http.status(),200,role+' scoped analytics');data=await http.json();
   assert.equal(data.choice.profile,'LC81_TWI_'+role);
   assert.equal(data.choice.grant_id,grant.grant_id);
   if(role==='CHIEF_ENGINEER')assert.equal(data.choice.units.length,3,JSON.stringify(data.choice.units.map(x=>x.name)));
   if(role==='DIRECTOR')assert(data.sections.some(x=>x.id==='director_approvals')&&data.sections.some(x=>x.id==='director_publications'));
   if(role!=='TWI_PORTAL_HEAD')assert(!data.sections.some(x=>x.id.startsWith('roi_')));
  }
  for(const w of [1440,1024,390,320]){
   await page.setViewportSize({width:w,height:940});
   assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),role+' outer overflow '+w);
   if(w===1440||w===390)await page.screenshot({path:path.join(out,role+'-'+w+'.png')});
   for(const tab of rendered.filter(x=>x!=='overview')){
    await workspace.locator('[data-topic="'+tab+'"]').click();
    const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2?[...document.querySelectorAll('#content *')].filter(n=>n.getBoundingClientRect().right>innerWidth+4).slice(0,12).map(n=>n.tagName+'.'+n.className+'='+Math.round(n.getBoundingClientRect().right)):[]);
    assert(!over.length,role+' '+tab+' overflow '+w+' '+over.join(' '));
    if(w===1440||w===390)await page.screenshot({path:path.join(out,role+'-'+tab+'-'+w+'.png')});
   }
   if(rendered.includes('overview'))await workspace.locator('[data-topic="overview"]').click();
  }
  let acceptance;
  if(data)acceptance=await checkRoleGraphs(page,workspace,content,role,data,auth(a.login).args);
  else{
   const res=await shiftProjection;assert.equal(res.status(),200,'Shift analytics quarter HTTP');
   const shift=await res.json();
   assert.equal(shift.from,SHIFT_ANALYSIS_FROM);assert.equal(shift.to,SLICE_DAY);
   assert.equal(shift.day,SLICE_DAY);
   acceptance=await checkShiftGraphs(page,workspace,content,shift);
  }
  console.log('LC9_ANALYTICS_DEEP_ROLE_OK',role,JSON.stringify(acceptance));
  assert.deepEqual(errors,[],role);
  results.push({role,widths:[1440,1024,390,320],tabs:rendered,checkedEvidence:acceptance});await page.close();
  await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify(results,null,2)+'\n');
 }
 if(!process.env.LC9_ANALYTICS_CASES)await checkCombinedChief();
 console.log('LC9_ROLE_ANALYTICS_REAL_BROWSER_OK',results.length);
}finally{
 await browser?.close();await bridge?.close();if(server?.listening)await new Promise(r=>server.close(r));await store?.close();
 mock.timers.reset();await fs.rm(temp,{recursive:true,force:true});
}
