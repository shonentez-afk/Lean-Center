// E4.1: empirical baseline of the existing bounded checkpoint storage.
// Never execute against a deployed service. All identities and images are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {setupApproval} from './lc83-approval-fixture.mjs';
import {createSecureQAServer} from '../server/lc81/http.mjs';
import {openSecureQA} from '../server/lc81/store.mjs';
import {copySecureCheckpoint} from '../server/lc81/maintenance.mjs';
import {sanitizeRemarkPhoto,REMARK_PHOTO_TOTAL,REMARK_PHOTO_MAX} from '../server/lc81/remark-photo.mjs';
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});
function chunk(type,data){
 const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');data.copy(b,8);
 let c=0xffffffff;for(const x of b.subarray(4,b.length-4))c=crcTable[(c^x)&255]^(c>>>8);
 b.writeUInt32BE((c^0xffffffff)>>>0,b.length-4);return b;
}
function makePhoto(i){
 const width=256,height=256,stride=width*3+1;
 const head=Buffer.alloc(13);head.writeUInt32BE(width);head.writeUInt32BE(height,4);head[8]=8;head[9]=2;
 const pixels=createHash('shake256',{outputLength:width*height*3}).update('LC837 synthetic photo '+i).digest(),raw=Buffer.alloc(stride*height);
 for(let y=0;y<height;y++)pixels.copy(raw,y*stride+1,y*width*3,(y+1)*width*3);
 const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
 return bytes.toString('base64');
}
const close=s=>s?.listening?new Promise(resolve=>{s.close(resolve);s.closeAllConnections?.()}):Promise.resolve();
const denied=e=>[403,404].includes(e?.status);
const pct=(items,p)=>{const a=[...items].sort((a,b)=>a-b);return a.length?Math.round(a[Math.ceil(p*a.length)-1]*100)/100:null};
const external=process.env.LC837_PHOTO_FILES==='1';
test('LC837 '+(external?'E4.3 separate files':'E4.1 inline checkpoint')+' photo budget under concurrent HTTP writes and verified restore',{timeout:600000},async()=>{
 const x=await setupApproval({annualHistory:true,workplaceWork:true});let server,restored,s=x.store,dataDir=x.target;
 const {users:u,admin:a,workplacePilot:p}=x;
 try{
  if(external){
   await s.close();dataDir=path.join(x.root,'lc837-external');
   await copySecureCheckpoint(x.target,dataDir,{externalizePhotos:true});
   s=await openSecureQA({dataDir});
  }
  assert.equal(x.history.tasks,600);
  const localNames=['author','observer','mentor'],otherName='outside',names=[...localNames,otherName];
  const ass=s.adminData(a.id).assignments.find(q=>q.id===x.people.leader.assignment);
  await s.setPolicy(a.id,{role_id:ass.role_id,revision:1,permissions:['task.create','task.read','task.detail','person.read_basic','org.read','operation.read','workplace.read']});
  const grants={};
  for(const name of ['leader','outsideLeader'])grants[name]=await s.grant(a.id,{account_id:u[name].id,assignment_id:x.people[name].assignment,scope:{kind:'unit_tree',unit_id:x.people[name].unit},valid_to:null});
  await s.setRemarkRouting(a.id,1,{unit_id:x.unit,expected_revision:0,account_id:u.leader.id,note:'QA ответственный участка'});
  await s.setRemarkRouting(a.id,1,{unit_id:x.unitB,expected_revision:0,account_id:u.outsideLeader.id,note:'QA ответственный другого участка'});
  const file=path.join(dataDir,'secure.lc81'),beforeBytes=(await fs.stat(file)).size;
  const inputs=names.flatMap((name,j)=>Array.from({length:6},(_,i)=>{
   const photo=makePhoto(j*6+i),safe=sanitizeRemarkPhoto(photo);
   assert(safe.size>128*1024&&safe.size<=REMARK_PHOTO_MAX);
   return {id:randomUUID(),name,place:name===otherName?p.other:p.multi,description:'QA E4.1 '+name+' '+i,photo,safe};
  }));
  assert.equal(new Set(inputs.map(q=>q.safe.sha256)).size,24);
  // This is a baseline of the existing 4 MiB pilot budget, not the
  // capacity contract of the future external photo store.
  assert(inputs.reduce((n,q)=>n+q.safe.size,0)>REMARK_PHOTO_TOTAL,'Baseline workload must exceed the pilot quota');
  const origin='https://qa.invalid';server=createSecureQAServer({store:s,origin});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/lc81/',cookies={},timings=[],writes=[],statuses={};
  const started=performance.now();
  async function login(name){
   const r=await fetch(url+'login',{method:'POST',headers:{Origin:origin,'X-LC81-Request':'1','Content-Type':'application/json'},body:JSON.stringify({login:name,password:x.password})});
   assert.equal(r.status,200);cookies[name]=r.headers.get('set-cookie').split(';')[0];
  }
  for(const name of [...names,'leader','outsideLeader','manager'])await login(name);
  async function send(name,route,body){
   const t=performance.now(),r=await fetch(url+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookies[name],Origin:origin,'X-LC81-Request':'1',...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(120000)});
   const binary=r.status===200&&route.startsWith('remarks/photo?'),data=binary?Buffer.from(await r.arrayBuffer()):await r.json(),ms=performance.now()-t;
   timings.push(ms);if(body!==undefined&&r.status===200)writes.push(ms);statuses[r.status]=(statuses[r.status]||0)+1;
   assert.equal(r.headers.get('cache-control'),'no-store');
   return {status:r.status,data,retryAfter:r.headers.get('retry-after'),type:r.headers.get('content-type')};
  }
  async function post(name,route,body){
   for(let attempt=0;attempt<30;attempt++){
    const r=await send(name,route,body);
    if(r.status!==429)return r;
    const seconds=Number(r.retryAfter);assert(Number.isFinite(seconds)&&seconds>0&&seconds<=60);
    await delay(seconds*1000+attempt*13);
   }
   assert.fail('Explicit admission retry exhausted: '+route);
  }
  const drafts=await Promise.all(inputs.map(q=>post(q.name,'remarks/begin',{id:q.id,kind:'workplace',revision_id:null,step:null,workplace_id:q.place})));
  for(const [i,r] of drafts.entries()){assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.id,inputs[i].id);assert.equal(r.data.rev,1);assert.equal(r.data.state,'draft')}
  assert.equal(s.remarkList(u.leader.id,1).items.length,0);
  assert.equal(s.remarkList(u.outsideLeader.id,1).items.length,0);
  const body=q=>({id:q.id,expected_revision:1,description:q.description,photo:q.photo});
  const submitted=await Promise.all(inputs.map(q=>post(q.name,'remarks/submit',body(q))));
  const accepted=[],full=[];
  for(const [i,r] of submitted.entries()){
   const q=inputs[i];
   if(r.status===200){assert.equal(r.data.id,q.id);assert.equal(r.data.rev,2);assert.equal(r.data.state,'new');assert.equal(r.data.has_photo,true);accepted.push(q)}
   else {assert.equal(r.status,413,JSON.stringify(r.data));assert.match(r.data.error,/Лимит фотографий/);full.push(q)}
  }
  assert(accepted.length>0&&full.length>0);const used=accepted.reduce((n,q)=>n+q.safe.size,0);
  assert(used<=REMARK_PHOTO_TOTAL);assert(full.every(q=>q.safe.size>REMARK_PHOTO_TOTAL-used));
  for(const q of full){
   const d=s.remarkDetail(u[q.name].id,1,q.id);assert.equal(d.state,'draft');assert.equal(d.rev,1);assert.equal(d.has_photo,false);
   assert.throws(()=>s.remarkPhoto(u[q.name].id,1,q.id),denied);
  }
  // An exact idempotent retry of a committed report must still succeed
  // even when new photos have reached the global quota.
  const repeat=accepted[0],again=await Promise.all([post(repeat.name,'remarks/submit',body(repeat)),post(repeat.name,'remarks/submit',body(repeat))]);
  assert(again.every(r=>r.status===200&&r.data.rev===2&&r.data.id===repeat.id));
  assert.equal(s.remarkDetail(u[repeat.name].id,1,repeat.id).history.length,2);
  const textOnly=await Promise.all(full.map(q=>post(q.name,'remarks/submit',{...body(q),photo:null})));
  assert(textOnly.every(r=>r.status===200&&r.data.rev===2&&r.data.has_photo===false));
  const byName=n=>inputs.filter(q=>q.name===n).map(q=>q.id).sort(),local=inputs.filter(q=>localNames.includes(q.name)).map(q=>q.id).sort(),foreign=byName(otherName);
  for(const n of names)assert.deepEqual(s.remarkList(u[n].id,1).items.map(q=>q.id).sort(),byName(n));
  assert.deepEqual(s.remarkList(u.leader.id,1).items.map(q=>q.id).sort(),local);
  assert.deepEqual(s.remarkList(u.outsideLeader.id,1).items.map(q=>q.id).sort(),foreign);
  assert.equal(s.remarkList(u.manager.id,1).items.length,24);
  for(const [reviewer,ids] of [['leader',local],['outsideLeader',foreign]]){
   const notices=s.notificationFeed(u[reviewer].id,1,{limit:50}).items.filter(n=>n.kind==='remark_assigned');
   assert.deepEqual(notices.map(n=>n.route.id).sort(),ids);
   assert(notices.every(n=>n.pending));
  }
  // Read every photo from the protected HTTP endpoint and verify actual
  // canonical bytes, content type, scope and non-cacheable response.
  for(const q of accepted){
   const reviewer=q.name===otherName?'outsideLeader':'leader',wrong=q.name===otherName?'leader':'outsideLeader';
   const image=await send(reviewer,'remarks/photo?id='+q.id);
   assert.equal(image.status,200);assert.equal(image.type,'image/png');assert.deepEqual(image.data,q.safe.bytes);
   const bad=await send(wrong,'remarks/photo?id='+q.id);assert.equal(bad.status,404);
   assert(!JSON.stringify(bad.data).includes(q.description));
  }
  const oneLocal=inputs.find(q=>localNames.includes(q.name)),take={id:oneLocal.id,expected_revision:2,command:'take',note:null,task:null};
  const race=await Promise.all([post('leader','remarks/change',take),post('manager','remarks/change',take)]);
  assert.deepEqual(race.map(r=>r.status).sort((a,b)=>a-b),[200,409]);
  assert.equal(s.remarkDetail(u[oneLocal.name].id,1,oneLocal.id).state,'review');
  assert.equal(s.remarkDetail(u[oneLocal.name].id,1,oneLocal.id).history.length,3);
  const localPhoto=accepted.find(q=>localNames.includes(q.name));assert(localPhoto);
  const priorRouting=s.remarkRoutingAdmin(a.id,1,x.unit);assert.equal(priorRouting.account_id,u.leader.id);assert.equal(priorRouting.state,'active');
  await s.revoke(a.id,grants.leader.id);
  const invalidRouting=s.remarkRoutingAdmin(a.id,1,x.unit);assert.equal(invalidRouting.account_id,null);assert.equal(invalidRouting.state,'invalid');assert.equal(invalidRouting.rev,priorRouting.rev);assert.equal(invalidRouting.configured_name,priorRouting.configured_name);
  assert.equal((await send('leader','remarks/photo?id='+localPhoto.id)).status,404);
  assert.equal((await send(localPhoto.name,'remarks/photo?id='+localPhoto.id)).status,200);
  const afterBytes=(await fs.stat(file)).size;
  let externalBytes=0;
  if(external){
   const dir=path.join(dataDir,'remark-photos'),names=await fs.readdir(dir);
   assert.deepEqual(names.sort(),accepted.map(q=>q.safe.sha256+'.png').sort());
   for(const q of accepted){const bytes=await fs.readFile(path.join(dir,q.safe.sha256+'.png'));assert.deepEqual(bytes,q.safe.bytes);externalBytes+=bytes.length}
   assert.equal(externalBytes,used);
   assert(afterBytes-beforeBytes<used/2,'Photo bytes must no longer inflate the checkpoint');
  }
  await close(server);server=null;await s.close();
  const backup=path.join(x.root,'lc837-capacity-copy'),t=performance.now();
  const copy=await copySecureCheckpoint(dataDir,backup);const backupMs=performance.now()-t;
  assert.equal((await fs.stat(path.join(backup,'secure.lc81'))).size,afterBytes);
  const restart=performance.now();restored=await openSecureQA({dataDir:backup});const restoreMs=performance.now()-restart;
  assert.equal(restored.remarkList(u.manager.id,1).items.length,24);
  for(const q of accepted)assert.deepEqual(restored.remarkPhoto(u[q.name].id,1,q.id),q.safe.bytes);
  for(const q of full)assert.throws(()=>restored.remarkPhoto(u[q.name].id,1,q.id),denied);
  assert.equal(restored.remarkDetail(u[oneLocal.name].id,1,oneLocal.id).state,'review');
  assert.throws(()=>restored.remarkPhoto(u.leader.id,1,localPhoto.id),denied);
  assert.throws(()=>restored.remarkPhoto(u.outsideLeader.id,1,localPhoto.id),denied);
  assert.deepEqual(restored.remarkRoutingAdmin(a.id,1,x.unit),invalidRouting,'Revocation must survive restore without erasing the configured assignment');
  assert.equal(restored.remarkRoutingAdmin(a.id,1,x.unitB).account_id,u.outsideLeader.id);
  const evidence={storageMode:external?'files':'inline',externalPhotoBytes:externalBytes,annualTasks:x.history.tasks,authors:names.length,units:2,requests:timings.length,attemptedPhotos:inputs.length,committedPhotos:accepted.length,quotaRejections:full.length,textOnlyFallback:full.length,photoBytes:used,photoBudget:REMARK_PHOTO_TOTAL,checkpointBefore:beforeBytes,checkpointAfter:afterBytes,checkpointGrowth:afterBytes-beforeBytes,statuses,p50_ms:pct(timings,.5),p95_ms:pct(timings,.95),max_ms:pct(timings,1),write200_p95_ms:pct(writes,.95),backup_ms:Math.round(backupMs),restore_ms:Math.round(restoreMs),elapsed_ms:Math.round(performance.now()-started),peakRSS_KiB:process.resourceUsage().maxRSS,checkpointSha:copy.sha256,externalDelivery:false,limitations:'Synthetic Linux CI, existing 4 MiB pilot, not VPS capacity or SLA'};
  console.log(external?'LC839_E43_FILES_CAPACITY_RESTORE_OK':'LC837_E41_CAPACITY_RESTORE_OK',JSON.stringify(evidence));
 }finally{await close(server);await restored?.close();await s?.close();await x.cleanup()}
});
