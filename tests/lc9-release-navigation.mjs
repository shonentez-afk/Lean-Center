// RELEASE-1A: visit each actually visible account-mode destination.
// Use real browser logins and the live server-owned navigation contract.
// Only synthetic fixture data may be recorded. Never save credentials,
// session objects, response bodies, browser storage or real employee data.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function inspectReleaseNavigation({browser,origin,wait,checked,ready,fixtureSecret,evidenceDir,cases}){
 const dir=evidenceDir?path.join(evidenceDir,'release-1'):null;
 if(dir)await fs.mkdir(dir,{recursive:true});
 const report={widths:[1440,390],expectedProfiles:24,accounts:cases.length,results:[],issues:[],coverage:[],retiredChecks:[]};
 const retiredKey=k=>/^(audit\.history\.|program\.|training\.enrollment\.|preparation\.|credential\.|appointment\.|internship\.|adaptation\.|order\.|supplement\.)/.test(k);
 // Exercise real authenticated endpoints once per account, separately
 // from the existing 610 navigation visits and browser diagnostics.
 const retiredRoutes=[
  ...['history/options','history/list','history/detail','history/archive','program/options','program/detail','enrollment/options','enrollment/detail','preparation/options','preparation/fact-options','preparation/detail','order/options','order/detail','supplement/options','supplement/detail','mentor/candidate-options','mentor/candidate','mentor/options?kind=credential','mentor/options?kind=appointment'].map(p=>['GET','/api/lc81/'+p,404]),
  ...['program.read','training.enrollment.read','preparation.read','credential.read','appointment.read','order.read','supplement.read','audit.history.read'].map(k=>['GET','/api/lc81/resources?action='+k,404]),
  ...['history/preview','history/import','program/save','program/retire','enrollment/create','enrollment/change','preparation/fact','preparation/create','order/register','supplement/create','supplement/change','mentor/candidate','mentor/candidate-void'].map(p=>['POST','/api/lc81/'+p,404,{}]),
  ...['credential','appointment'].map(kind=>['POST','/api/lc81/mentor/change',404,{kind,command:'register',id:null,expected_revision:0,fields:{}}]),
  ...['/api/v1/head','/api/v1/snapshot','/api/v1/documents/'+'a'.repeat(64),'/index.html','/dist/index.html'].map(p=>['GET',p,404]),
  ['POST','/api/v1/packages',404,{}],
  ['POST','/api/lc81/admin/policy',403,{}],['POST','/api/lc81/admin/manager-policy',403,{}]
 ];
 const captured=new Set();
 const actionKey=a=>String(a).replace(/[^a-zA-Z0-9._-]/g,'_');
 const save=async()=>{
  if(dir)await fs.writeFile(path.join(dir,'release-1-navigation.json'),JSON.stringify(report,null,2)+'\n');
 };
 const shot=async(page,name)=>{
  if(dir)await page.screenshot({path:path.join(dir,name+'.png'),animations:'disabled',fullPage:false});
 };
 try{
  for(const width of report.widths){
   const covered=new Set(),visited=new Set();
   let intended=0,passed=0,historyChecks=0,dateChecks=0,readonlyRows=0;
   for(const [index,x] of cases.entries()){
    const account='case-'+String(index+1).padStart(2,'0'),ctx=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width,height:900}}),page=await ctx.newPage();
    const errors=[],dialogs=[],httpErrors=[];
    let profiles=[],start=null,keys=[],phase='login',failures=0;
    const redact=value=>[x.password,fixtureSecret(x.password)].filter(v=>typeof v==='string'&&v.length>0).reduce((out,secret)=>out.split(secret).join('[REDACTED]'),String(value??''));
    page.on('pageerror',e=>errors.push(redact(e.message||e).slice(0,200)));
    page.on('dialog',async d=>{dialogs.push({phase,type:d.type()});await d.dismiss()});
    // Record endpoint and status, never query parameters or response bodies.
    page.on('response',res=>{
     const u=new URL(res.url());
     if(u.origin===origin&&u.pathname.startsWith('/api/lc81/')&&res.status()>=400&&res.status()!==401)httpErrors.push({phase,endpoint:u.pathname.slice(10),status:res.status()});
    });
    const issue=async(where,error)=>{
     failures++;
     report.issues.push({width,account,profiles,where,message:redact(error?.message||error).slice(0,1200)});
     console.log('LC95_RELEASE1_NAVIGATION_ISSUE',JSON.stringify(report.issues.at(-1)));
     try{await shot(page,'failure-'+width+'-'+account+'-'+actionKey(where)+'-'+failures)}catch{}
    };
    const screen=async(action,source)=>{
     const began=performance.now();
     const nav=page.locator('#nav'),active=nav.locator('[data-action="'+action+'"][aria-current="page"]');
     await active.waitFor({state:'attached'});await ready(page);
     const state=await page.evaluate(()=>{
      const root=document.documentElement,content=document.getElementById('content'),status=document.getElementById('status'),heading=document.querySelector('#page-heading h1');
      const dates=[...content.querySelectorAll('.lc81-rows:not(.lc81-wide-table) td > span')].filter(e=>/^\d{4}-\d{2}-\d{2}$/.test(e.textContent.trim())&&e.getClientRects().length);
      // Measure the actual text fragments, not merely document overflow.
      const wrappedDates=dates.filter(e=>{
       const range=document.createRange();range.selectNodeContents(e);
       return new Set([...range.getClientRects()].filter(r=>r.width>0).map(r=>Math.round(r.top))).size>1;
      }).length;
      const records=[...content.querySelectorAll('.lc81-readonly-table tbody tr')].filter(e=>e.getClientRects().length);
      const invalidRecordRows=innerWidth<=768?records.filter(e=>getComputedStyle(e).display!=='flex').length:0;
      const invalidWideTables=[...content.querySelectorAll('.lc81-wide-table table')].filter(e=>e.getClientRects().length&&getComputedStyle(e).display!=='table').length;
      return {page:history.state?.lc81Page??null,heading:heading?.textContent?.trim()||'',visibleHeading:!!heading?.getClientRects().length,children:content?.childElementCount||0,contentVisible:!!content?.getClientRects().length,active:document.querySelectorAll('#nav [aria-current="page"]').length,error:status&&!status.hidden&&status.classList.contains('error')?status.textContent.trim():null,overflow:Math.max(0,root.scrollWidth-innerWidth),dates:dates.length,wrappedDates,readonlyRows:records.length,invalidRecordRows,invalidWideTables};
     });
     assert.equal(state.page,action,'History must point to the rendered section');
     assert.equal(state.active,1,'Exactly one current menu item');
     assert(state.visibleHeading&&state.heading,'Visible nonempty page heading required');
     assert(state.contentVisible&&state.children>0,'Authorized destination rendered empty');
     assert.equal(state.error,null,'Visible navigation error: '+state.error);
     assert(state.overflow<=2,'Horizontal page overflow '+state.overflow+' px');
     assert.equal(state.wrappedDates,0,'Date text broke into multiple lines');
     assert.equal(state.invalidRecordRows,0,'Readonly registry did not use the responsive record layout');
     assert.equal(state.invalidWideTables,0,'Wide worksheet became a card list');
     dateChecks+=state.dates;readonlyRows+=state.readonlyRows;
     if(source==='menu'&&await page.locator('#menu').isVisible()){
      assert.equal(await page.locator('#menu').getAttribute('aria-expanded'),'false','Mobile menu did not close');
      assert(await page.locator('#page-heading h1').evaluate(e=>e===document.activeElement),'Focus not returned to the mobile heading');
     }
     report.results.push({width,account,profiles,action,source,heading:state.heading,overflow:state.overflow,dates:state.dates,wrappedDates:state.wrappedDates,readonlyRows:state.readonlyRows,checkMs:Math.round(performance.now()-began)});
     if(source==='landing'||source==='menu'){
      visited.add(action);passed++;
      const k=width+':'+action;
      if(source==='landing'||!captured.has(k)){
       await shot(page,'screen-'+width+'-'+account+'-'+actionKey(action));
       captured.add(k);
      }
     }else historyChecks++;
    };
    try{
     await page.goto(origin);
     await page.locator('#login [name=login]').fill(x.login);
     await page.locator('#login [name=password]').fill(fixtureSecret(x.password));
     const [logged]=await Promise.all([wait(page,'login','POST'),page.getByRole('button',{name:'Войти',exact:true}).click()]);
     const {user:u}=await checked(logged);
     await page.locator('#workspace').waitFor();await ready(page);
     profiles=u.lc9_navigation.profiles.map(p=>p.code.replace(/^LC81_TWI_/,''));
     for(const p of x.profiles)assert(profiles.includes(p),'Missing expected profile '+p);
     if(x.exactProfiles)assert.deepEqual(profiles,x.profiles);
     profiles.forEach(p=>covered.add(p));
     assert(!u.password_change_required);
     assert.match(await page.locator('.header-meta .version').innerText(),/^LC9 · QA(?: · [a-f0-9]{7})?$/,'Native header must identify LC9 and retain QA status');
     assert.equal(await page.locator('.lc81-notice').innerText(),'Испытательный контур. Используйте только учебные данные.');
     assert.equal(await page.title(),'Центр TWI — испытательный контур');
     start=u.lc9_navigation.start;
     const nav=page.locator('#nav');
     keys=await nav.locator('[data-action]').evaluateAll(nodes=>nodes.map(n=>n.dataset.action));
     const layout=new Map([...(u.lc9_navigation.menu||[]),...(u.lc9_menu||[])].map(m=>[m.action,m]));
     // Compare both directions. A missing authorized visible destination is
     // a defect just as an unauthorized item is. Hidden tools stay hidden.
     const expected=u.workspace_actions.filter(a=>layout.get(a)?.place!=='hidden');
     assert.deepEqual([...keys].sort(),[...expected].sort(),'Visible menu differs from authorized account layout');
     assert.equal(new Set(keys).size,keys.length,'Duplicate menu destination');
     assert(start&&keys.includes(start),'Missing authorized landing destination');
     assert(!keys.some(retiredKey),'Retired navigation action is visible');
     assert(!u.workspace_actions.some(retiredKey),'Retired workspace action in native session');
     assert(!u.permissions.some(retiredKey),'Retired permission in native session');
     assert(![...(u.lc9_navigation.menu||[]),...(u.lc9_menu||[])].some(m=>retiredKey(m.action)),'Retired action in server-owned menu layout');
     intended+=keys.length;
     phase='landing:'+start;
     await screen(start,'landing');
     const opened=[start];
     for(const action of keys.filter(k=>k!==start)){
      phase='menu:'+action;
      try{
       await ready(page);
       const link=nav.locator('[data-action="'+action+'"]');
       if(await page.locator('#menu').isVisible()&&await page.locator('#menu').getAttribute('aria-expanded')!=='true')await page.locator('#menu').click();
       const group=link.locator('xpath=ancestor::details[1]');
       if(await group.count()&&!await group.evaluate(e=>e.open))await group.locator('summary').click();
       await link.click();
       await screen(action,'menu');opened.push(action);
      }catch(e){await issue(phase,e);if(failures>=3)break}
     }
     // Test actual browser Back/Forward, not a second click on a menu.
     if(failures===0&&opened.length>1){
      phase='history:back';
      await page.evaluate(()=>history.back());
      await screen(opened.at(-2),'back');
      phase='history:forward';
      await page.evaluate(()=>history.forward());
      await screen(opened.at(-1),'forward');
     }
     if(width===1440&&failures===0){
      phase='retired:http';
      let denied=0;
      for(const [method,route,status,data] of retiredRoutes){
       const response=await page.request.fetch(origin+route,{method,headers:{origin,'x-lc81-request':'1'},...(method==='POST'?{data}:{})});
       const actual=response.status();await response.dispose();
       assert.equal(actual,status,method+' '+route+' must be denied under '+account);
       denied++;
      }
      const again=await checked(await page.request.get(origin+'/api/lc81/session'));
      assert.equal(again.user.id,u.id,'A denied route must not terminate or replace the authenticated session');
      assert.deepEqual(again.user.permissions,u.permissions);
      assert.deepEqual(again.user.workspace_actions,u.workspace_actions);
      assert.equal(again.user.access_stamp,u.access_stamp);
      report.retiredChecks.push({account,profiles,denied});
      console.log('LC95_RELEASE2_RETIRED_HTTP_ACCOUNT_OK',account,denied);
     }
     phase='finish';
     assert.deepEqual(errors,[],'Unhandled browser exceptions');
     assert.deepEqual(dialogs,[],'Navigation without edits must not prompt to discard');
     // Do not turn intentional authorization probes or optional requests
     // into a false result. The actual visible page/status is asserted.
     // Unexpected HTTP statuses are retained for independent QA review.
     if(httpErrors.length)console.log('LC95_RELEASE1_NAVIGATION_HTTP_REVIEW',JSON.stringify({width,account,httpErrors}));
     console.log('LC95_RELEASE1_NAVIGATION_ACCOUNT',JSON.stringify({width,account,profiles,menu:keys.length,failures}));
    }catch(e){await issue(phase,e)}
    finally{
     if(httpErrors.length||errors.length||dialogs.length)report.results.push({width,account,profiles,source:'diagnostics',httpErrors,errors,dialogs});
     await ctx.close();await save();
    }
   }
   report.coverage.push({width,profiles:[...covered].sort(),distinctActions:[...visited].sort(),intended,passed,historyChecks,dateChecks,readonlyRows});
   await save();
   assert.equal(covered.size,24,'Incomplete native role coverage at '+width);
   assert(dateChecks>0&&readonlyRows>0,'Missing date/readonly registry test coverage at '+width);
   if(passed!==intended)report.issues.push({width,where:'coverage',message:'Visited '+passed+' of '+intended+' visible destinations'});
  }
 }finally{await save()}
 assert.deepEqual(report.issues,[],'RELEASE-1A navigation / RELEASE-2 retired route defects; see synthetic evidence');
 assert.equal(report.retiredChecks.length,cases.length);
 assert(report.retiredChecks.every(x=>x.denied===retiredRoutes.length));
 assert.equal(new Set(report.retiredChecks.flatMap(x=>x.profiles)).size,24);
 console.log('LC95_RELEASE2_RETIRED_HTTP_NATIVE_24_PROFILES_OK',JSON.stringify({accounts:report.retiredChecks.length,profiles:24,perAccount:retiredRoutes.length,total:report.retiredChecks.reduce((n,x)=>n+x.denied,0)}));
 console.log('LC95_RELEASE1_NATIVE_24_ALL_VISIBLE_NAVIGATION_OK',JSON.stringify(report.coverage));
 return report;
}
