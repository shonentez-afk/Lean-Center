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
mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-02T05:00:00Z')});
let store,server,bridge,browser;const results=[];
try{
 await fs.cp(path.join(source,'data'),path.join(temp,'data'),{recursive:true,filter:f=>path.basename(f)!=='writer.lock'});
 store=await openSecureQA({dataDir:path.join(temp,'data'),nativeOnly:true});
 bridge=await createNativeWorkBrowser(temp,()=>server);
 server=createSecureQAServer({store,origin:bridge.origin,cloudAiEnabled:false,editorAiEnabled:false});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 browser=await chromium.launch();
 for(const [role,who,action,topics] of cases.filter(c=>!process.env.LC9_ANALYTICS_CASES||process.env.LC9_ANALYTICS_CASES.split(',').includes(c[0]))){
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
  const entering=entry.click();
  const workspace=content.locator(role==='SHIFT_HEAD'?'[data-lc9-shift-analytics]':'[data-lc9-analysis-workspace]');
  await Promise.all([entering,workspace.waitFor(),projection]);
  const rendered=await workspace.locator('.lc9-analysis-nav [data-topic]').evaluateAll(ns=>ns.map(n=>n.dataset.topic));
  if(role==='SAFETY_HEAD')assert.deepEqual(rendered,['overview','sop']);
  for(const name of topics)assert(rendered.includes(name),role+' missing '+name+' from '+rendered.join(','));
  let counts=0;let data;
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
  // Real data only: each chart click must match the count of its exact
  // authorized evidence cohort. The test does not probe unrelated servers.
  if(data){
   const picks=workspace.locator('[data-period-evidence][data-count]');
   if(await picks.count()){
    const pick=picks.first(),section=await pick.getAttribute('data-period-evidence');
    const req=page.waitForResponse(r=>new URL(r.url()).searchParams.get('section')===section);await pick.click();
    const res=await req;assert.equal(res.status(),200);const evidence=await res.json();assert.equal(evidence.total,Number(await pick.getAttribute('data-count')));
    assert(evidence.items.every(x=>data.choice.units.some(u=>u.id===x.unit_id)));counts++;
   }
  }
  assert.deepEqual(errors,[],role);
  results.push({role,widths:[1440,1024,390,320],tabs:rendered,checkedEvidence:counts});await page.close();
  await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify(results,null,2)+'\n');
 }
 console.log('LC9_ROLE_ANALYTICS_REAL_BROWSER_OK',results.length);
}finally{
 await browser?.close();await bridge?.close();if(server?.listening)await new Promise(r=>server.close(r));await store?.close();
 mock.timers.reset();await fs.rm(temp,{recursive:true,force:true});
}
