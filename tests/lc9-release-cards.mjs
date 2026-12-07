// RELEASE-1B: verify allowed card tabs on the actual native browser.
// Independent expectations come from the already authorized card response.
// No tab changes may create a business record. This helper captures only
// the synthetic test cards, never authentication or response JSON.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

export const sopTabs=d=>[
 ['sheet',d.can_steps||d.can_public||d.can_preview_draft],['passport',true],['steps',d.can_steps],['versions',true],
 ['frv',d.can_linked_frv||d.measured.length>0||!!d.origin],
 ['twi',d.can_twi],['effect',d.can_effectiveness],
 ['evaluation',d.can_evaluation],['materials',d.can_public||d.measured.length>0||!!d.origin],
 ['qr',d.can_public&&d.revision.state==='effective']
].filter(([,allowed])=>allowed).map(([key])=>key);
export const personTabs=d=>{
 const actions=new Set(d.sections.map(s=>s.action)),has=(...keys)=>keys.some(k=>actions.has(k));
 return [
  ['overview',true],['matrix',Array.isArray(d.own_competences)||has('matrix.read')],
  ['training',has('training.read')],['assessment',has('assessment.read','authorization.read')],
  ['mentoring',has('audit.read','self.read')],['effect',d.can_twi_report],
  ['library',has('sop.read_history','frv.read','sop.evaluation.read','sop.familiarization')],
  ['plans',has('development.read','task.read','calendar.read','roi.read')],
  ['roles',has('employment.read','role_assignment.read')]
 ].filter(([,allowed])=>allowed).map(([key])=>key);
};
export async function captureReleaseCard(page,root,evidenceDir,name){
 if(!evidenceDir)return;
 const dir=path.join(evidenceDir,'release-1','cards');
 await fs.mkdir(dir,{recursive:true});
 // A viewport snapshot shows the actual layout and controls. A separate
 // locator snapshot of the card preserves the lower rows for visual review.
 await root.scrollIntoViewIfNeeded();
 await page.screenshot({path:path.join(dir,name+'-viewport.png'),animations:'disabled'});
 await root.screenshot({path:path.join(dir,name+'-card.png'),animations:'disabled'});
}
export async function inspectCardTabs({page,root,expected,bodyOffset=1,ready,evidenceDir,tag}){
 const tabs=root.locator(':scope > .lc81-card-tabs'),body=tabs.locator('xpath=following-sibling::*['+bodyOffset+']');
 await tabs.waitFor();
 const keys=await tabs.locator('button[data-tab]').evaluateAll(ns=>ns.map(n=>n.dataset.tab));
 assert.deepEqual(keys,expected,tag+' authorized tabs');
 assert.equal(new Set(keys).size,keys.length,tag+' duplicate tabs');
 assert(keys.length>0,tag+' empty tab set');
 const initial=await tabs.locator('button[aria-pressed=true]').getAttribute('data-tab');
 if(expected.includes('sheet')){assert.equal(initial,'sheet',tag+' common SOP view first');assert.equal(await root.getByRole('button',{name:'Предпросмотр СОП',exact:true}).count(),0,tag+' no duplicate preview entry')}
 assert(keys.includes(initial));
 const assertTab=async key=>{
  await ready(page);
  assert.equal(await tabs.locator('button[aria-pressed=true]').count(),1,tag+' exactly one active tab');
  const selected=tabs.locator('button[data-tab="'+key+'"]');
  assert.equal(await selected.getAttribute('aria-pressed'),'true');
  assert(await body.isVisible(),tag+' tab body not visible: '+key);
  assert(await body.evaluate(e=>e.childElementCount>0),tag+' blank body: '+key);
  if(key==='sheet'){const sheet=body.locator('iframe.lcux-sop-frame');await sheet.waitFor();assert.equal(await sheet.count(),1);assert.equal(await sheet.getAttribute('sandbox'),'allow-scripts');assert((await sheet.getAttribute('src')).startsWith('/sop/preview?'));}
  assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),tag+' overflow '+key);
  const error=page.locator('#status.error:visible');
  assert.equal(await error.count(),0,tag+' visible error '+key);
 };
 const checked=[];
 for(const key of [initial,...keys.filter(k=>k!==initial)]){
  if(key!==initial){await tabs.locator('button[data-tab="'+key+'"]').click();}
  await assertTab(key);
  await captureReleaseCard(page,root,evidenceDir,tag+'-'+key);
  checked.push(key);
 }
 if(checked.at(-1)!==initial){await tabs.locator('button[data-tab="'+initial+'"]').click();await assertTab(initial)}
 console.log('LC95_RELEASE1B_CARD_TABS_OK',JSON.stringify({tag,width:page.viewportSize().width,checked,initial}));
 return checked;
}
