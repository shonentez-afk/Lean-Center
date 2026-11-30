import test from 'node:test';
import assert from 'node:assert/strict';
import {LC9_PROFILES,composeLc9Navigation} from '../server/lc81/lc9-navigation.mjs';
test('LC9 target profiles have distinct starts, no duplicated sections and no legacy workflow',()=>{
 assert.equal(Object.keys(LC9_PROFILES).length,14);
 for(const p of Object.values(LC9_PROFILES)){
  assert.equal(new Set([...p.menu,...p.optional]).size,p.menu.length+p.optional.length);
  assert(!p.menu.some(s=>['internship','certification','orders','supplements'].includes(s)));
 }
 assert.deepEqual(LC9_PROFILES.learner.menu,['my_plan','calendar','sop']);
 assert.equal(LC9_PROFILES.shift_head.scope,'shift');
 assert.deepEqual(LC9_PROFILES.access_admin.menu,['admin_overview','accounts','access','integrations','admin_history']);
 assert.deepEqual(LC9_PROFILES.reference_admin.menu,['references','import_xlsx','reference_requests','reference_history']);
 assert.deepEqual(LC9_PROFILES.twi_portal_head.menu,['portal_dashboard','roi','tasks','analytics_twi','units','my_plan','calendar']);
});
test('LC9 menu composition cannot borrow an authorized section from another workspace',()=>{
 const workspaces=[{key:'teach',profile:'instructor',authorizedSections:['my_plan','calendar','people','sop']},{key:'train',profile:'internal_trainer',authorizedSections:['twi_dashboard','my_plan','calendar','sop','sop_constructor','frv','audit']}];
 assert.deepEqual(composeLc9Navigation(workspaces,'teach'),{start:'my_plan',sections:['my_plan','calendar','people','sop']});
 assert.deepEqual(composeLc9Navigation(workspaces,'train'),{start:'twi_dashboard',sections:['twi_dashboard','my_plan','calendar','audit','sop','sop_constructor','frv']});
 assert.deepEqual(composeLc9Navigation(workspaces,'unknown'),{start:null,sections:[]});
 assert.deepEqual(composeLc9Navigation([...workspaces,workspaces[0]],'teach'),{start:null,sections:[]});
 assert.deepEqual(composeLc9Navigation([{key:'admin',profile:'access_admin',authorizedSections:['roi','matrix','accounts']}],'admin'),{start:'accounts',sections:['accounts']});
});
