import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotSql} from '../server/lc74-store.mjs';
import {nativeMenusFor,nativeMenuCatalog,publishNativeMenu} from '../server/lc81/lc9-native-menu-store.mjs';
import {nativeMenuDefinition,nativeScopedMenuEntries,nativeScopedViews,validNativeMenu} from '../server/lc81/lc9-navigation.mjs';
test('UX-16 restore the shipped dynamic layout, including after an older restore',async()=>{
 const {SQL}=await pilotSql(),db=new SQL.Database();
 try{
  db.run('CREATE TABLE lc81_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  const code='LC81_TWI_SHIFT_HEAD',presets=[{code,name:'Начальник смены',status:'ready'}],c={at:'2026-12-02T05:00:00Z'},journal=[];
  const base=nativeMenuDefinition(code),a={'lc9.shift.read':{grant_id:'s',profile:code,areas:['s']}},nav={start:'lc9.shift.read',menu:[{action:'lc9.shift.read',place:'main'},{action:'person.read_directory',place:'main'}]};
  const read=()=>nativeMenuCatalog(db,presets).roles[0],current=()=>nativeMenusFor(db,[code]),visible=()=>nativeScopedViews(nav,a,current()).filter(x=>x.place==='main').map(x=>x.action);
  const write=(items,restore_version=null)=>publishNativeMenu(db,c,presets,{code,expected_version:read().version,items,restore_version,note:'QA UX16',confirmed:true},(before,after)=>journal.push([before,after]));
  const initial=visible();assert(initial.includes('lc9.shift.view.matrix'));assert(read().default_layout);
  assert(read().scoped_entries.every(x=>x.place==='auto'));
  const ext=read().scoped_entries.map(({action,group,place})=>({action,group,place:action.endsWith('.matrix')?'hidden':place})),items=[...base,...ext];
  assert(validNativeMenu(code,items));assert(!validNativeMenu(code,items.map(x=>x.action==='lc9.shift.read'?{...x,place:'auto'}:x)));
  const v=write(items);assert(!v.default_layout);assert(!visible().includes('lc9.shift.view.matrix'));assert.deepEqual(visible(),initial.filter(x=>!x.endsWith('.matrix')));
  const restored=write(null,0);assert(restored.default_layout);assert.deepEqual(current(),{});assert.deepEqual(visible(),initial);
  write(items);const again=write(null,restored.version);assert(again.default_layout);assert.deepEqual(visible(),initial);
  // A genuinely old explicit base-only version retains its behavior.
  const legacy=base.map((x,i)=>i===1?{...x,place:'more'}:x);write(legacy);assert.deepEqual(visible(),[]);assert(!read().default_layout);
  assert(write(null,0).default_layout);assert.deepEqual(visible(),initial);assert.equal(journal.length,6);
 }finally{db.close()}
});
