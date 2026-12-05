// Actual isolated runtime rehearsal. No SSH, deployment or real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {buildLc9Server,verifyLc9ServerPackage} from '../tools/build_lc9_server.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {PUBLIC_FILES} from '../server/lc81/public-files.mjs';
const origin='https://native-package.invalid',pause=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){
 const s=net.createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve)});
 const p=s.address().port;await new Promise((resolve,reject)=>s.close(e=>e?reject(e):resolve()));return p;
}
test('RELEASE-2B isolated native server package, resources, clean-only startup and restart',{timeout:240000},async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-native-package-')),staged=path.join(root,'staged'),target=path.join(root,'runtime'),data=path.join(root,'new-data'),legacy=path.join(root,'legacy-data');
 const password=randomBytes(24).toString('base64url'),firstSecrets=Object.fromEntries(['pkg-admin','pkg-head','pkg-twi'].map(name=>[name,randomBytes(24).toString('base64url')])),personalSecrets={},env={PATH:process.env.PATH,HOME:root,LC81_QA:'1',LC81_LOOPBACK_ONLY:'1',LC81_ORIGIN:origin,LC81_SCHEDULER_DISABLED:'1'};
 let running=null,legacyStore=null,manifest;
 async function stop(){
  if(!running)return;const {child,done}=running;running=null;let timer;
  if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
  try{const x=await Promise.race([done,new Promise((_,reject)=>{timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error('Native package shutdown timeout'))},15000)})]);assert.equal(x.code,0,'Native package shutdown failed')}
  finally{clearTimeout(timer)}
 }
 async function start(extra={}){
  const port=await freePort(),base='http://127.0.0.1:'+port;
  const child=spawn(process.execPath,['server/lc9-main.mjs'],{cwd:target,env:{...env,PORT:String(port),LC81_DATA_DIR:data,...extra},stdio:['ignore','ignore','pipe']});
  let stderr='';child.stderr.setEncoding('utf8');child.stderr.on('data',x=>stderr=(stderr+x).slice(-4096));
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}))});done.catch(()=>{});
  running={child,done};
  let health;
  for(let i=0;i<200;i++){
   if(child.exitCode!==null||child.signalCode!==null)throw Error('Staged process exited: '+stderr.replaceAll(password,'[REDACTED]'));
   try{const r=await fetch(base+'/healthz',{signal:AbortSignal.timeout(1000)});if(r.ok){health=await r.json();break}}catch{}
   await pause(100);
  }
  assert(health,'Staged health did not respond');assert.equal(health.ok,true);assert.equal(health.complete,false);assert.equal(health.sourceCommit,manifest.sourceCommit);
  const request=(route,cookie=null,body=undefined)=>fetch(base+route,{headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{Origin:origin,'X-LC81-Request':'1','Content-Type':'application/json'})},...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(30000)});
  const ok=async(route,cookie,body)=>{const r=await request('/api/lc81/'+route,cookie,body);assert.equal(r.status,200,route);return r.json()};
  const login=async(name,secret=personalSecrets[name]??firstSecrets[name]??password)=>{const r=await request('/api/lc81/login',null,{login:name,password:secret});assert.equal(r.status,200,name);return {cookie:r.headers.get('set-cookie').split(';')[0],user:(await r.json()).user}};
  return {request,ok,login};
 }
 function refused(entry,extra,reason){
  const r=spawnSync(process.execPath,[entry],{cwd:target,env:{...env,PORT:'18081',LC81_DATA_DIR:data,...extra},encoding:'utf8',timeout:15000});
  assert.equal(r.error,undefined);assert.equal(r.status,1);assert.match(r.stderr,new RegExp(reason));assert(!r.stderr.includes(password));
 }
 try{
  manifest=buildLc9Server(staged);
  assert.deepEqual(verifyLc9ServerPackage(staged),manifest);
  assert.throws(()=>buildLc9Server(staged),{code:'EEXIST'});
  // RELEASE-5A: create the exact candidate archive, install it in a
  // separate empty directory, then exercise the installed runtime rather
  // than the source stage. No production config, data, or default password.
  const delivery=process.env.LC9_RELEASE_OUT||path.join(root,'delivery');
  if(!process.env.LC9_RELEASE_OUT)await fs.mkdir(delivery,{mode:0o700});
  assert(path.isAbsolute(delivery));assert.deepEqual(await fs.readdir(delivery),[]);
  const archive=path.join(delivery,'LeanCenter-LC9-'+manifest.sourceCommit+'-linux-x64.zip');
  const helper=path.resolve('tools/lc9_release_archive.py');
  const py=(args,expected=0)=>{
   const r=spawnSync('python3',[helper,...args],{encoding:'utf8',timeout:120000});
   assert.equal(r.error,undefined);assert.equal(r.status,expected,r.stderr);return r.stdout.trim();
  };
  const expected=py(['pack',staged,archive,'--commit',manifest.sourceCommit]);
  assert.match(expected,/^[a-f0-9]{64}$/);
  assert.equal(createHash('sha256').update(await fs.readFile(archive)).digest('hex'),expected);
  const installArgs=['install',archive,target,'--commit',manifest.sourceCommit,'--sha256',expected];
  const rejectedTarget=path.join(root,'rejected-install');
  py(['install',archive,rejectedTarget,'--commit',manifest.sourceCommit,'--sha256','0'.repeat(64)],1);
  await assert.rejects(fs.access(rejectedTarget),{code:'ENOENT'});
  py(installArgs);py(installArgs,1);
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  await fs.rm(staged,{recursive:true});
  console.log('LC95_RELEASE5A_ARCHIVE_VERIFIED_AND_INSTALLED_OK',JSON.stringify({sourceCommit:manifest.sourceCommit,archive_sha256:expected,archive_bytes:(await fs.stat(archive)).size,files:manifest.files.length+1}));
  const extra=path.join(target,'unexpected.txt');await fs.writeFile(extra,'unexpected');
  assert.throws(()=>verifyLc9ServerPackage(target),/Unexpected or missing/);await fs.unlink(extra);
  const html=path.join(target,'server/lc81/portal.html'),original=await fs.readFile(html);
  const originalMode=manifest.files.find(f=>f.path==='server/lc81/portal.html').mode;
  assert.equal((await fs.stat(html)).mode&0o777,originalMode);
  // A probe that unlinks a regular file must restore both its bytes and
  // its exact installed mode. writeFile's creation mode alone is filtered
  // by the process umask (the release job deliberately uses 077).
  const restoreFile=async(file,bytes,mode)=>{
   await fs.writeFile(file,bytes,{mode});
   await fs.chmod(file,mode);
   const st=await fs.lstat(file);
   assert(st.isFile());assert.equal(st.mode&0o777,mode);
   assert((await fs.readFile(file)).equals(bytes));
  };
  await fs.appendFile(html,'changed');
  assert.throws(()=>verifyLc9ServerPackage(target),/Changed package file/);await restoreFile(html,original,originalMode);
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  // A real legacy checkpoint made by the original QA source; no native
  // migration or marker editing. Both staged entrypoints must refuse it.
  legacyStore=await openSecureQA({dataDir:legacy,initialize:true,login:'setup',password,siteTimeZone:'UTC'});await legacyStore.close();legacyStore=null;
  const checkpoint=await fs.readFile(path.join(legacy,'secure.lc81')),before=await fs.readFile(path.join(legacy,'initialized'));
  for(const entry of ['server/lc9-main.mjs','server/lc81-main.mjs'])refused(entry,{LC81_DATA_DIR:legacy},'NATIVE_SCHEMA_REQUIRED');
  assert((await fs.readFile(path.join(legacy,'secure.lc81'))).equals(checkpoint));assert((await fs.readFile(path.join(legacy,'initialized'))).equals(before));await assert.rejects(fs.access(path.join(legacy,'writer.lock')),{code:'ENOENT'});
  refused('server/lc9-main.mjs',{LC81_INIT:'1',LC_BOOTSTRAP_ADMIN_PASSWORD:password},'NATIVE_FIRST_SETUP_REQUIRED');await assert.rejects(fs.access(data),{code:'ENOENT'});
  refused('server/lc9-main.mjs',{LC81_IMPORT_FILE:path.join(root,'old.json'),LC81_IMPORT_SHA256:'a'.repeat(64)},'NATIVE_IMPORT_DISABLED');await assert.rejects(fs.access(data),{code:'ENOENT'});
  const generator=spawnSync(process.execPath,['--input-type=module','-e',[
   "import {editorFrame} from './server/lc81/editor-frame.mjs';",
   "import {excelJS} from './server/lc81/form-commands.mjs';",
   "import {randomUUID} from 'node:crypto';",
   "const id=randomUUID();for(const kind of ['sop','frv']){const html=editorFrame(id,kind,null).toString('utf8');if(!html.includes(id)||!html.includes('protectedMemory'))throw Error('Missing isolated editor');}",
   "const wb=new (excelJS().Workbook)();wb.addWorksheet('QA').getCell('A1').value='LC9';const bytes=Buffer.from(await wb.xlsx.writeBuffer());if(bytes.subarray(0,2).toString()!=='PK')throw Error('Invalid XLSX');"
  ].join('\n')],{cwd:target,env,encoding:'utf8',timeout:60000});
  assert.equal(generator.error,undefined);assert.equal(generator.status,0,generator.stderr);
  console.log('LC95_RELEASE2B_DETACHED_EDITOR_AND_XLSX_OK');
  let client=await start({LC81_INIT:'1',LC9_FIRST_SETUP:'1',LC_BOOTSTRAP_ADMIN_LOGIN:'setup',LC_BOOTSTRAP_ADMIN_PASSWORD:password,LC81_SITE_TIME_ZONE:'UTC'});
  const hashes=new Map(manifest.files.map(f=>[f.path,f.sha256]));
  for(const [route,file,type] of PUBLIC_FILES){
   const res=await client.request(route);assert.equal(res.status,200,route);assert.equal(res.headers.get('content-type'),type);
   assert.equal(createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex'),hashes.get(path.posix.normalize(path.posix.join('server/lc81',file))),route);
  }
  let op=await client.login('setup');assert.deepEqual(op.user.permissions,[]);assert.equal(op.user.first_setup,'operator');
  const plan={request_id:randomUUID(),expected_revision:1,enterprise:{code:'PKG1',name:'Учебный пакет LC9'},unit:{code:'PKG2',name:'Учебный участок',kind:'Участок',branch:'production'},people:[
   {employee_code:'P01',display_name:'Администратор пакета',login:'pkg-admin',password:firstSecrets['pkg-admin'],roles:['access_admin','reference_admin']},
   {employee_code:'P02',display_name:'Руководитель участка',login:'pkg-head',password:firstSecrets['pkg-head'],roles:['unit_head']},
   {employee_code:'P03',display_name:'Руководитель TWI',login:'pkg-twi',password:firstSecrets['pkg-twi'],roles:['twi_portal_head']}
  ]};
  const preview=await client.ok('lc9/first-setup/preview',op.cookie,plan);
  const configured=await client.ok('lc9/first-setup/configure',op.cookie,{plan,confirmation:preview.confirmation,confirmed:true});assert.equal(configured.phase,'configured');
  await stop();client=await start();op=await client.login('setup');
  assert.deepEqual((await client.ok('lc9/first-setup',op.cookie)).roster,configured.roster);
  const roster=()=>client.ok('lc9/first-setup',op.cookie);
  const cannotClose=async()=>{assert(!(await roster()).can_close);assert.equal((await client.request('/api/lc81/lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true})).status,422)};
  async function personalLogin(name,issued){
   const a=await client.login(name,issued),twin=await client.login(name,issued);
   assert(a.user.password_change_required&&twin.user.password_change_required);
   assert.deepEqual(a.user.permissions,[]);
   assert.equal((await client.request('/api/lc81/resources?action=person.read_directory',a.cookie)).status,403);
   assert.equal((await roster()).roster.find(r=>r.login===name).login_verified,false);await cannotClose();
   const next=randomBytes(24).toString('base64url');
   await client.ok('password/change',a.cookie,{current_password:issued,new_password:next});
   assert.equal((await client.request('/api/lc81/session',twin.cookie)).status,401);
   assert.equal((await client.request('/api/lc81/login',null,{login:name,password:issued})).status,401);
   assert.equal((await roster()).roster.find(r=>r.login===name).login_verified,false);await cannotClose();
   personalSecrets[name]=next;
   const fresh=await client.login(name);assert.equal(fresh.user.first_setup,'verification');assert(!fresh.user.password_change_required);return fresh;
  }
  assert(configured.roster.every(r=>r.password_change_required&&!r.login_verified));
  const verified={};for(const name of ['pkg-admin','pkg-head','pkg-twi'])verified[name]=await personalLogin(name,firstSecrets[name]);
  assert((await roster()).can_close);
  const resetSecret=randomBytes(24).toString('base64url'),old=personalSecrets['pkg-admin'],adminRow=(await roster()).roster.find(r=>r.login==='pkg-admin');
  await client.ok('lc9/first-setup/reset',op.cookie,{account_id:adminRow.account_id,expected_revision:adminRow.credential_revision,password:resetSecret,confirmed:true});
  assert.equal((await client.request('/api/lc81/session',verified['pkg-admin'].cookie)).status,401);
  assert.equal((await client.request('/api/lc81/login',null,{login:'pkg-admin',password:old})).status,401);
  assert((await roster()).roster.filter(r=>r.login!=='pkg-admin').every(r=>r.login_verified));await cannotClose();
  // Persist the reset and gate through a real process restart.
  await stop();client=await start();op=await client.login('setup');await cannotClose();
  assert((await roster()).roster.find(r=>r.login==='pkg-admin').password_change_required);
  await personalLogin('pkg-admin',resetSecret);
  assert((await roster()).can_close);
  console.log('LC95_RELEASE5A_R1_EXACT_ARCHIVE_FIRST_PASSWORD_AND_RESET_OK');
  assert.deepEqual(await client.ok('lc9/first-setup/finish',op.cookie,{expected_revision:2,confirmed:true}),{phase:'closed',rev:3});
  await stop();client=await start();
  const admin=await client.login('pkg-admin'),head=await client.login('pkg-head');
  assert(admin.user.lc9_admin.access&&admin.user.lc9_admin.reference);assert(head.user.lc9_admin.request);
  assert(!admin.user.permissions.some(k=>k.startsWith('audit.history.')));
  for(const route of ['/api/v1/head','/api/v1/snapshot','/index.html','/dist/index.html','/api/lc81/history/options','/api/lc81/program/options'])assert.equal((await client.request(route,admin.cookie)).status,404,route);
  for(const kind of ['sop','frv']){
   const res=await client.request('/editor/frame?kind='+kind+'&session='+randomUUID(),head.cookie);
   assert.equal(res.status,200);assert.match(res.headers.get('content-security-policy'),/^sandbox allow-scripts allow-modals;/);
   assert((await res.text()).includes('protectedMemory'));
  }
  assert.equal((await client.request('/api/lc81/login',null,{login:'setup',password})).status,401);
  await stop();
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  console.log('LC95_RELEASE2B_NATIVE_PACKAGE_FIRST_SETUP_RESTART_ASSETS_OK',PUBLIC_FILES.length);
  // All probes use the detached synthetic package and a stopped database.
  const stored=await fs.readFile(path.join(data,'secure.lc81')),storedMarker=await fs.readFile(path.join(data,'initialized'));
  const unchanged=async()=>{
   assert((await fs.readFile(path.join(data,'secure.lc81'))).equals(stored));
   assert((await fs.readFile(path.join(data,'initialized'))).equals(storedMarker));
   await assert.rejects(fs.access(path.join(data,'writer.lock')),{code:'ENOENT'});
  };
  const refusePackage=async()=>{
   for(const entry of ['server/lc9-main.mjs','server/lc81-main.mjs'])refused(entry,{},'NATIVE_PACKAGE_INTEGRITY');
   await unchanged();
  };
  const manifestPath=path.join(target,'lc9-server-manifest.json'),manifestBytes=await fs.readFile(manifestPath);
  const manifestMode=(await fs.stat(manifestPath)).mode&0o777;
  await fs.unlink(manifestPath);
  try{await refusePackage()}finally{await restoreFile(manifestPath,manifestBytes,manifestMode)}
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  await fs.writeFile(extra,'unexpected');
  try{await refusePackage()}finally{await fs.unlink(extra)}
  await fs.appendFile(html,'changed');
  try{
   await refusePackage();
   // Even rehashing a changed source in the manifest is insufficient
   // while the originally pinned source tree remains unchanged.
   const changed=await fs.readFile(html),forged=JSON.parse(manifestBytes);
   Object.assign(forged.files.find(f=>f.path==='server/lc81/portal.html'),{size:changed.length,sha256:createHash('sha256').update(changed).digest('hex')});
   await fs.writeFile(manifestPath,JSON.stringify(forged));
   assert.throws(()=>verifyLc9ServerPackage(target),/Pinned source changed/);
   await refusePackage();
   const owner=spawnSync(process.execPath,['server/lc9-access-maintenance.mjs','revoke',data,randomUUID()],{cwd:target,env:{...env,LC9_OWNER_MAINTENANCE:'1',LC9_OWNER_REASON:'Synthetic package integrity probe'},encoding:'utf8',timeout:15000});
   assert.equal(owner.error,undefined);assert.equal(owner.status,1);assert.match(owner.stderr,/LC9 owner maintenance refused/);await unchanged();
  }finally{await restoreFile(html,original,originalMode);await restoreFile(manifestPath,manifestBytes,manifestMode)}
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  await fs.unlink(html);
  try{await fs.symlink(path.join(root,'external.html'),html);await refusePackage()}finally{await fs.unlink(html);await restoreFile(html,original,originalMode)}
  // Prove the symlink probe was undone completely before independently
  // changing only file permissions, regardless of the initial mode.
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  const tamperedMode=originalMode===0o600?0o644:0o600;
  assert.notEqual(tamperedMode,originalMode);
  await fs.chmod(html,tamperedMode);
  try{
   assert.equal((await fs.stat(html)).mode&0o777,tamperedMode);
   assert((await fs.readFile(html)).equals(original));
   assert.throws(()=>verifyLc9ServerPackage(target),/Changed package file: server\/lc81\/portal\.html/);
   await refusePackage();
  }finally{await fs.chmod(html,originalMode)}
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  console.log('LC9_MP6_PACKAGE_RESTORE_EXACT_MODE_AND_MODE_ONLY_TAMPER_OK',JSON.stringify({umask:process.umask().toString(8),originalMode:originalMode.toString(8),tamperedMode:tamperedMode.toString(8)}));
  const inside=path.join(target,'private-storage'),alias=path.join(root,'package-alias');
  await fs.symlink(target,alias);
  try{
   for(const bad of [inside,path.join(alias,'private-storage'),target,root]){
    refused('server/lc9-main.mjs',{LC81_DATA_DIR:bad,LC81_INIT:'1',LC9_FIRST_SETUP:'1',LC_BOOTSTRAP_ADMIN_PASSWORD:password,LC81_SITE_TIME_ZONE:'UTC'},'NATIVE_DATA_PATH_INVALID');
    await unchanged();
   }
   await assert.rejects(fs.access(inside),{code:'ENOENT'});
  }finally{await fs.unlink(alias)}
  client=await start();assert.equal((await client.login('pkg-head')).user.id,head.user.id);
  await stop();await unchanged();
  assert.deepEqual(verifyLc9ServerPackage(target),manifest);
  console.log('LC95_RELEASE3A_PACKAGE_TAMPER_AND_STORAGE_SEPARATION_OK',JSON.stringify({tamperCases:6,entrypoints:2,unsafeStoragePaths:4}));
  // An uploaded candidate must be exactly the archive that was installed
  // and exercised, not another build generated after the smoke checks.
  assert.equal(createHash('sha256').update(await fs.readFile(archive)).digest('hex'),expected);
  console.log('LC95_RELEASE5A_EXACT_ARCHIVE_FIRST_SETUP_RESTART_OK',expected);
 }finally{try{await stop();await legacyStore?.close()}finally{await fs.rm(root,{recursive:true,force:true})}}
});
