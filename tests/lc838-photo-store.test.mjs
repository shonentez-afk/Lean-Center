import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {SQL} from './lc4-fixture.mjs';
import {openSecureQA,restoreUploadedQA} from '../server/lc81/store.mjs';
import {copySecureCheckpoint,recoverCopy} from '../server/lc81/maintenance.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {atomicReplace} from '../server/lc74-store.mjs';
import {sanitizeRemarkPhoto} from '../server/lc81/remark-photo.mjs';
import {PHOTO_DIRECTORY,PHOTO_STORAGE_FILES} from '../server/lc81/remark-photo-store.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function chunk(type,data){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');data.copy(b,8);
 let c=0xffffffff;for(const x of b.subarray(4,b.length-4))c=crcTable[(c^x)&255]^(c>>>8);
 b.writeUInt32BE((c^0xffffffff)>>>0,b.length-4);return b;
}
function makePhoto(i){
 const width=256,height=256,stride=width*3+1;
 const head=Buffer.alloc(13);head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;
 const pixels=createHash('shake256',{outputLength:width*height*3}).update('LC838 synthetic '+i).digest(),raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++)pixels.copy(raw,y*stride+1,y*width*3,(y+1)*width*3);
 const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 return sanitizeRemarkPhoto(bytes.toString('base64'));
}
const file=d=>path.join(d,'secure.lc81'),photoFile=(d,p)=>path.join(d,PHOTO_DIRECTORY,p.sha256+'.png');
const denied=e=>[403,404].includes(e?.status),storageError=e=>e?.status===503;
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
async function inspect(d){
 const bytes=await fs.readFile(file(d)),offset=Buffer.byteLength('LC81QA1\n')+65,body=bytes.subarray(offset);
 assert.equal(bytes.subarray(offset-65,offset).toString(),sha(body)+'\n');
 const db=new SQL.Database(new Uint8Array(body));
 try{
  return {bytes,mode:db.exec("SELECT value FROM lc81_meta WHERE key='remark_photo_storage'")[0]?.values[0][0]??null,photos:db.exec("SELECT id,photo_sha256,photo_size,length(photo),state,rev FROM lc834_remark ORDER BY id")[0]?.values??[]};
 }finally{db.close()}
}
async function draft(s,x,who='author'){
 const id=randomUUID(),u=x.users[who];
 const d=await s.beginRemark(u.id,1,{id,kind:'workplace',revision_id:null,step:null,workplace_id:x.workplacePilot.multi});
 assert.equal(d.state,'draft');return id;
}
const command=(id,photo,description)=>({id,expected_revision:1,description,photo:photo?.bytes.toString('base64')??null});
async function submit(s,x,id,photo,description,who='author'){
 const d=await s.submitRemark(x.users[who].id,1,command(id,photo,description));assert.equal(d.state,'new');return d;
}
async function packageUpload(dir,format){
 const documents={},photos={};
 for(const n of await fs.readdir(path.join(dir,'documents')))documents[n.slice(0,-5)]=(await fs.readFile(path.join(dir,'documents',n))).toString('base64');
 if(format===2){for(const n of await fs.readdir(path.join(dir,PHOTO_DIRECTORY)))photos[n.slice(0,-4)]=(await fs.readFile(path.join(dir,PHOTO_DIRECTORY,n))).toString('base64')}
 return {format:'LC81-QA-UPLOAD-'+format,checkpoint:(await fs.readFile(file(dir))).toString('base64'),marker:await fs.readFile(path.join(dir,'initialized'),'utf8'),documents,...(format===2?{photos}:{})};
}
async function upload(x,pkg,label){
 const input=Buffer.from(JSON.stringify(pkg)),bundleFile=path.join(x.root,label+'.json'),dataDir=path.join(x.root,label);
 await fs.writeFile(bundleFile,input,{mode:0o600});
 return {bundleFile,expectedSha:sha(input),dataDir,password:randomBytes(24).toString('base64url'),siteTimeZone:'UTC'};
}
test('LC838 E4.2 migrate on new copy, native scope, separate file bytes, backup, crash recovery and v1/v2 upload',{timeout:120000},async()=>{
 const x=await setupApproval({workplaceQr:true});let s,restored,server;
 const u=x.users,a=x.admin.id,p1=makePhoto(1),p2=makePhoto(2);
 try{
  const first=await draft(x.store,x),second=await draft(x.store,x),text=await draft(x.store,x);
  await submit(x.store,x,first,p1,'QA old first');await submit(x.store,x,second,p1,'QA old duplicate');await submit(x.store,x,text,null,'QA text');
  const oldDetail=x.store.remarkDetail(u.author.id,1,first),old=await inspect(x.target);
  assert.equal(old.mode,null);assert(old.photos.filter(r=>r[2]>0).every(r=>r[2]===p1.size&&r[3]===p1.size));
  await x.store.close();
  const external=path.join(x.root,'files'),migration=await copySecureCheckpoint(x.target,external,{externalizePhotos:true});
  assert.equal(migration.photo_storage,PHOTO_STORAGE_FILES);assert.equal(migration.converted,true);assert.equal(migration.photos,2);assert.equal(migration.photo_bytes,p1.size*2);
  assert((await fs.readFile(file(x.target))).equals(old.bytes),'Source snapshot must remain byte-identical');
  assert.deepEqual(await fs.readdir(path.join(external,PHOTO_DIRECTORY)),[p1.sha256+'.png']);
  assert.deepEqual(await fs.readFile(photoFile(external,p1)),p1.bytes);
  const converted=await inspect(external);assert.equal(converted.mode,PHOTO_STORAGE_FILES);
  assert(converted.bytes.length<old.bytes.length-p1.size,'VACUUM must reclaim inline photo pages');
  assert(converted.photos.filter(r=>r[2]>0).every(r=>r[3]===0));
  s=await openSecureQA({dataDir:external});
  assert.deepEqual(s.remarkDetail(u.author.id,1,first),oldDetail);
  assert.deepEqual(s.remarkPhoto(u.author.id,1,first),p1.bytes);assert.deepEqual(s.remarkPhoto(u.author.id,1,second),p1.bytes);
  assert.throws(()=>s.remarkPhoto(u.outside.id,1,first),denied);
  assert.throws(()=>s.remarkPhoto(u.author.id,1,text),denied);
  const third=await draft(s,x);
  await submit(s,x,third,p2,'QA new file');
  const repeat=await s.submitRemark(u.author.id,1,command(third,p2,'QA new file'));assert.equal(repeat.rev,2);assert.equal(repeat.history.length,2);
  assert.deepEqual((await fs.readdir(path.join(external,PHOTO_DIRECTORY))).sort(),[p1.sha256+'.png',p2.sha256+'.png'].sort());
  assert((await inspect(external)).photos.filter(r=>r[2]>0).every(r=>r[3]===0));
  const origin='https://qa.invalid';server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  async function login(name){const r=await fetch(url+'/api/lc81/login',{method:'POST',headers:{Origin:origin,'X-LC81-Request':'1','Content-Type':'application/json'},body:JSON.stringify({login:name,password:x.password})});assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]}
  const own=await login('author'),other=await login('outside');
  const get=(cookie,route)=>fetch(url+route,{headers:{Cookie:cookie,Origin:origin,'X-LC81-Request':'1'}});
  const photo=await get(own,'/api/lc81/remarks/photo?id='+third);assert.equal(photo.status,200);assert.equal(photo.headers.get('content-type'),'image/png');assert.equal(photo.headers.get('cache-control'),'no-store');assert.deepEqual(Buffer.from(await photo.arrayBuffer()),p2.bytes);
  assert.equal((await get(other,'/api/lc81/remarks/photo?id='+third)).status,404);
  const raw=await get(own,'/'+PHOTO_DIRECTORY+'/'+p2.sha256+'.png');
  assert.notEqual(raw.headers.get('content-type'),'image/png');assert(!Buffer.from(await raw.arrayBuffer()).equals(p2.bytes));
  await close(server);server=null;await s.close();s=null;
  const backup=path.join(x.root,'backup');await copySecureCheckpoint(external,backup);
  assert((await fs.readFile(file(backup))).equals(await fs.readFile(file(external))));
  assert.deepEqual(await fs.readFile(photoFile(backup,p2)),p2.bytes);
  const crashed=path.join(x.root,'crashed'),recovered=path.join(x.root,'recovered');await fs.cp(backup,crashed,{recursive:true});
  await fs.writeFile(path.join(crashed,'writer.lock'),'offline QA',{mode:0o600});
  const rec=await recoverCopy(crashed,recovered,{confirmedOffline:true});assert(rec.source_lock_preserved);
  assert.equal(await fs.readFile(path.join(crashed,'writer.lock'),'utf8'),'offline QA');
  restored=await openSecureQA({dataDir:recovered});assert.deepEqual(restored.remarkPhoto(u.author.id,1,third),p2.bytes);assert.throws(()=>restored.remarkPhoto(u.outside.id,1,third),denied);await restored.close();restored=null;
  const v1=await packageUpload(x.target,1),v2=await packageUpload(backup,2);
  const v1opt=await upload(x,v1,'import-v1');await restoreUploadedQA(v1opt);restored=await openSecureQA({dataDir:v1opt.dataDir});
  assert(restored.authenticate('admin',v1opt.password));assert.equal(restored.authenticate('author',x.password),null);
  assert.deepEqual(restored.remarkPhoto(u.author.id,2,first),p1.bytes);await restored.close();restored=null;
  const v2opt=await upload(x,v2,'import-v2');await restoreUploadedQA(v2opt);restored=await openSecureQA({dataDir:v2opt.dataDir});
  assert(restored.authenticate('admin',v2opt.password));assert.equal(restored.authenticate('author',x.password),null);
  assert.deepEqual(restored.remarkPhoto(u.author.id,2,third),p2.bytes);assert.throws(()=>restored.remarkPhoto(u.outside.id,2,third),denied);await restored.close();restored=null;
  const {photos,...missing}=v2;
  for(const [label,pkg] of [['missing-v1',{...missing,format:'LC81-QA-UPLOAD-1'}],['missing-v2',{...v2,photos:{}}],['extra-v2',{...v2,photos:{...photos,['0'.repeat(64)]:p1.bytes.toString('base64')}}],['wrong-v2',{...v2,photos:{...photos,[p2.sha256]:p1.bytes.toString('base64')}}]]){
   const opt=await upload(x,pkg,label);await assert.rejects(restoreUploadedQA(opt));await assert.rejects(fs.stat(opt.dataDir),{code:'ENOENT'});
  }
  // Existing targets cannot be overwritten by conversion or restore.
  await assert.rejects(copySecureCheckpoint(x.target,external,{externalizePhotos:true}),{code:'EEXIST'});
  assert((await fs.readFile(file(x.target))).equals(old.bytes));
  // Optional CI packaging rehearsal exports only this synthetic checkpoint.
  const packagedBackup=process.env.LC838_PACKAGED_BACKUP;
  if(packagedBackup){
   assert(path.isAbsolute(packagedBackup));
   await copySecureCheckpoint(backup,packagedBackup);
   assert.deepEqual(await fs.readFile(photoFile(packagedBackup,p1)),p1.bytes);
   assert.deepEqual(await fs.readFile(photoFile(packagedBackup,p2)),p2.bytes);
  }
  console.log('LC838_FILES_MIGRATION_DEDUP_SCOPE_BACKUP_RECOVER_UPLOAD_V1_V2_OK',JSON.stringify({inlineBytes:old.bytes.length,migratedBytes:converted.bytes.length,legacyPhotos:2,uniqueFiles:1,newPhotoBytes:p2.size}));
 }finally{await close(server);await s?.close();await restored?.close();await x.cleanup()}
});
test('LC838 E4.2 staged writes, orphan isolation, retry, missing/corrupt/symlink failures',{timeout:120000},async()=>{
 const x=await setupApproval({workplaceQr:true});let s;
 const u=x.users.author,p1=makePhoto(11),p2=makePhoto(12),p3=makePhoto(13),external=path.join(x.root,'files');
 try{
  const first=await draft(x.store,x),second=await draft(x.store,x),third=await draft(x.store,x);
  await x.store.close();await copySecureCheckpoint(x.target,external,{externalizePhotos:true});
  const before=await fs.readFile(file(external));
  s=await openSecureQA({dataDir:external,write:async(f,b)=>{if(f.endsWith('.png'))throw Error('QA disk error before photo write');await atomicReplace(f,b)}});
  await assert.rejects(s.submitRemark(u.id,1,command(first,p1,'QA fail photo')),storageError);
  assert.equal(s.healthy,true);assert.equal(s.remarkDetail(u.id,1,first).state,'draft');
  assert((await fs.readFile(file(external))).equals(before));await assert.rejects(fs.stat(photoFile(external,p1)),{code:'ENOENT'});
  await s.close();
  s=await openSecureQA({dataDir:external});await submit(s,x,first,p1,'QA fail photo');await s.close();
  const committed=await fs.readFile(file(external));
  s=await openSecureQA({dataDir:external,write:async(f,b)=>{if(path.basename(f)==='secure.lc81')throw Error('QA disk error after photo staging');await atomicReplace(f,b)}});
  await assert.rejects(s.submitRemark(u.id,1,command(second,p2,'QA orphan')),storageError);assert.equal(s.healthy,false);
  assert.deepEqual(await fs.readFile(photoFile(external,p2)),p2.bytes);assert((await fs.readFile(file(external))).equals(committed));await s.close();
  s=await openSecureQA({dataDir:external});assert.equal(s.remarkDetail(u.id,1,second).state,'draft');assert.throws(()=>s.remarkPhoto(u.id,1,second),denied);
  const backup=path.join(x.root,'without-orphan');await s.copyCheckpoint(backup);
  assert.deepEqual(await fs.readdir(path.join(backup,PHOTO_DIRECTORY)),[p1.sha256+'.png']);
  assert.deepEqual(await fs.readFile(photoFile(external,p2)),p2.bytes);
  await submit(s,x,second,p2,'QA orphan');await submit(s,x,third,p2,'QA same bytes');
  assert.equal((await fs.readdir(path.join(external,PHOTO_DIRECTORY))).length,2);
  const good=await fs.readFile(photoFile(external,p1)),target=photoFile(external,p1),broken=Buffer.from(good);broken[broken.length-10]^=1;
  await fs.writeFile(target,broken);
  assert.throws(()=>s.remarkPhoto(u.id,1,first),storageError);assert.throws(()=>s.remarkPhoto(x.users.outside.id,1,first),denied);
  await assert.rejects(s.submitRemark(u.id,1,command(first,p1,'QA fail photo')),storageError);
  await assert.rejects(s.copyCheckpoint(path.join(x.root,'corrupt-copy')),storageError);await assert.rejects(fs.stat(path.join(x.root,'corrupt-copy')),{code:'ENOENT'});
  await s.close();s=null;await assert.rejects(openSecureQA({dataDir:external}),e=>storageError(e)&&e.lc81StorageStep==='PHOTOS');
  await fs.unlink(target);await assert.rejects(openSecureQA({dataDir:external}),e=>storageError(e)&&e.lc81StorageStep==='PHOTOS');
  const wrong=path.join(x.root,'outside-photo');await fs.writeFile(wrong,good,{mode:0o600});await fs.symlink(wrong,target);
  await assert.rejects(openSecureQA({dataDir:external}),e=>storageError(e)&&e.lc81StorageStep==='PHOTOS');
  await fs.unlink(target);await atomicReplace(target,good);
  s=await openSecureQA({dataDir:external});assert.deepEqual(s.remarkPhoto(u.id,1,first),p1.bytes);assert.deepEqual(s.remarkPhoto(u.id,1,third),p2.bytes);
  assert.equal(s.remarkDetail(u.id,1,second).history.length,2);
  // A deliberately failed file staging must not publish metadata; a later
  // identical staged file is reusable only after a normal authorized submit.
  console.log('LC838_FILE_FAULT_ORPHAN_RETRY_CORRUPTION_MISSING_SYMLINK_OK');
 }finally{await s?.close();await x.cleanup()}
});
