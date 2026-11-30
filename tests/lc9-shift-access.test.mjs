import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setupShiftAccess,plus} from './lc9-shift-access-fixture.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {pilotSql} from '../server/lc74-store.mjs';
import {grantStatus} from '../server/lc81/admin-commands.mjs';
const reject=status=>e=>e?.status===status;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
test('LC9 exact shift and replacement: independent request, dated organisational links, no cross-shift reads or writes, revocation and restart',async()=>{
 const q=await setupShiftAccess(),{x,c,m,day,until,same,other,scope,request,createLogin,approve,replacement,role}=q;let s=q.s,server,reopened;
 try{
  const actor=c.requester.id,admin=c.admin,access=c.access.id,read=a=>s.lc9PersonnelLinks(a,1),change=(a,f)=>s.lc9ChangePersonnelLinks(a,1,{note:'Проверяемая организационная связь',...f});
  assert.equal(read(actor).mode,'personnel');assert(!read(actor).people.some(p=>p.id===m.c.person));
  assert.throws(()=>read(c.reference.id),reject(403));assert.throws(()=>read(access),reject(403));
  const options=()=>s.lc9AccessRequests(actor,1,false);
  assert.deepEqual(options().roles.find(r=>r.id===role.role_id).scopes,['shift']);
  assert.deepEqual(options().people.find(p=>p.id===m.a.person).shift_choices.map(p=>p.shift_id),[q.shift]);
  assert.deepEqual(options().people.find(p=>p.id===m.d.person).shift_choices,[]);
  await assert.rejects(request(m.d.person,m.d.employment),reject(422));
  await assert.rejects(request(m.a.person,m.a.employment,until,{scope:{kind:'unit_tree',unit_id:x.unit}}),reject(422));
  await assert.rejects(request(m.a.person,m.a.employment,until,{scope:{kind:'shift',unit_id:x.unitB,shift_id:q.foreignShift}}),reject(422));
  const r=await request(m.a.person,m.a.employment),a=await createLogin(r,'shift-primary');
  assert.deepEqual(s.session(a.id,1).permissions,[]);
  await assert.rejects(s.lc9ChangeAccessRequest(actor,1,{id:r.id,expected_revision:a.rev,command:'approve',note:'Самосогласование'}),reject(403));
  const issued=await approve(r,a.rev);assert.equal(issued.state,'approved');
  const actual=s.session(a.id,1);
  assert(actual.permissions.includes('lc9.workplace.assign'));assert(!actual.permissions.includes('analytics.read'));assert(!actual.permissions.includes('lc9.org.manage'));
  assert.equal(s.adminData(admin,1).grants.find(g=>g.id===issued.grant_id).status,'effective');
  const names=()=>s.listResources(a.id,'person.read_directory').map(p=>p.id).sort();
  assert.deepEqual(names(),[m.a.person,same.id].sort());
  assert.equal(s.readResource(a.id,'person.read_directory',m.d.person),null);assert.equal(s.readResource(a.id,'person.read_directory',other.id),null);
  assert.equal(s.readResource(a.id,'person.read_directory',m.c.person),null);assert.equal(s.readResource(a.id,'org.read',x.unitB),null);
  assert.equal(s.employmentDetail(a.id,1,same.employment_id).can_transfer,false);
  assert.throws(()=>s.employmentDetail(a.id,1,other.employment_id),reject(404));
  assert.equal(read(a.id).mode,'shift');assert.equal(read(a.id).reporting.length,0);assert.equal(read(a.id).regimes.length,0);
  assert.deepEqual(read(a.id).people.map(p=>p.id).sort(),names());
  const place={command:'assign_place',employment_id:same.employment_id,workplace_id:x.workplacePilot.multi,valid_from:day,valid_to:null};
  await assert.rejects(change(a.id,{...place,employment_id:other.employment_id}),reject(403));
  await assert.rejects(change(a.id,{...place,employment_id:m.d.employment}),reject(403));
  await assert.rejects(change(a.id,{...place,workplace_id:x.workplacePilot.other}),reject(403));
  await assert.rejects(change(a.id,{command:'assign_reporting',subject_employment_id:same.employment_id,manager_employment_id:m.a.employment,kind:'direct',valid_from:day,valid_to:null}),reject(403));
  const p=await change(a.id,place);assert(read(a.id).places.some(v=>v.id===p.id));
  await assert.rejects(change(actor,{command:'assign_reporting',subject_employment_id:same.employment_id,manager_employment_id:m.c.employment,kind:'direct',valid_from:day,valid_to:null}),reject(403));
  await change(actor,{command:'assign_reporting',subject_employment_id:same.employment_id,manager_employment_id:m.a.employment,kind:'direct',valid_from:day,valid_to:null});
  const before=s.adminData(admin,1).grants.length,link=await replacement();assert.equal(s.adminData(admin,1).grants.length,before);
  const choices=options().people.find(p=>p.id===m.d.person).shift_choices;
  assert.equal(choices.length,1);assert.equal(choices[0].kind,'substitute');assert.equal(choices[0].valid_to,plus(day,5));
  await assert.rejects(request(m.d.person,m.d.employment,plus(day,6)),reject(422));
  // Approval must not silently switch to a different replacement basis.
  const stale=await request(m.d.person,m.d.employment,plus(day,5));
  await change(actor,{command:'close',kind:'reporting',id:link.id,expected_revision:1,valid_to:day});
  await assert.rejects(createLogin(stale,'shift-stale'),reject(409));
  await s.lc9ChangeAccessRequest(actor,1,{id:stale.id,expected_revision:stale.rev,command:'cancel',note:'Основание изменилось'});
  // This shorter link still authorizes a separately requested one-day grant.
  const rr=await request(m.d.person,m.d.employment,day),b=await createLogin(rr,'shift-replacement');
  assert.deepEqual(s.session(b.id,1).permissions,[]);
  const sub=await approve(rr,b.rev);
  assert.deepEqual(s.listResources(b.id,'person.read_directory').map(p=>p.id).sort(),names());
  assert.equal(s.readResource(b.id,'person.read_directory',m.d.person),null,'5/2 replacement scope does not include unrelated daytime staff or self');
  assert.equal(s.lc9Console(access,1).grants.find(g=>g.id===sub.grant_id).shift_basis,'substitute');
  await s.assignAccess(admin,{account_id:b.id,role_id:c.personalRole,scope:{kind:'self'},valid_to:null},1);
  // An ordinary reporting closure applies on its inclusive last day. Verify
  // next-day grant evaluation from the actual committed checkpoint.
  const {SQL}=await pilotSql(),bytes=await fs.readFile(path.join(x.target,'secure.lc81')),db=new SQL.Database(new Uint8Array(bytes.subarray(Buffer.from('LC81QA1\n').length+65)));
  try{
   const st=db.prepare('SELECT * FROM lc81_grant WHERE id=?');st.bind([sub.grant_id]);assert(st.step());const g=st.getAsObject();st.free();
   const scoped={...g,scope:JSON.parse(g.scope_json)};
   assert.equal(grantStatus(db,scoped,day,c.site),'effective');
   assert.equal(grantStatus(db,scoped,plus(day,1),c.site),'expired');
  }finally{db.close()}
  // Protected HTTP with separate real logins, and old session after revocation.
  const origin='https://qa.invalid';server=createSecureQAServer({store:s,origin});await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+server.address().port+'/api/lc81/';
  const req=(url,cookie,data=undefined,over={})=>fetch(base+url,{headers:{'content-type':'application/json',origin,'x-lc81-request':'1',...(cookie?{cookie}:{}),...over},...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
  async function login(name,password){const r=await req('login',null,{login:name,password});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
  const ac=await login('lc9-access',x.password),bc=await login('shift-replacement',b.issued_password);
  assert.equal((await req('lc9/personnel-links',bc)).status,200);
  assert.equal((await req('lc9/personnel-links',bc,{...place,note:'Подмена',employment_id:other.employment_id})).status,403);
  assert.equal((await req('lc9/personnel-links',bc,{...place,note:'Другой origin'},{origin:'https://bad.invalid'})).status,403);
  assert.equal((await req('admin/lc9-organisation',bc)).status,403);
  const revoke={grant_id:issued.grant_id,expected_policy_revision:role.revision,note:'Отзыв исходного сменного полномочия',confirmed:true};
  assert.equal((await req('lc9/admin-revoke',ac,revoke)).status,200);
  assert.equal((await req('lc9/personnel-links',bc)).status,403);
  assert.equal(s.adminData(admin,1).grants.find(g=>g.id===sub.grant_id).status,'scope_changed');
  assert(s.session(b.id,1).permissions.includes('person.read_basic'),'unrelated personal grant remains');
  assert(!s.session(b.id,1).permissions.includes('lc9.workplace.assign'));
  assert.equal(s.readResource(b.id,'person.read_directory',same.id),null);
  const expected=s.lc9OrgLinks(admin,1);
  await close(server);server=null;await s.close();reopened=await openSecureQA({dataDir:x.target});s=reopened;
  assert.deepEqual(s.lc9OrgLinks(admin,1),expected);assert.throws(()=>s.lc9PersonnelLinks(b.id,1),reject(403));
  console.log('LC9_EXACT_SHIFT_SUBSTITUTION_TWO_ACTORS_ORG_LINKS_REVOKE_AND_RESTART_OK');
 }finally{await close(server);await reopened?.close();await x.cleanup()}
});
