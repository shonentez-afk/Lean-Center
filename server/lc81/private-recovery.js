// Explicitly bounded device recovery for text and ambiguous task requests.
// Normalized attachment ciphertext is stored separately in IndexedDB.
// No raw photo, password, cookie, bearer token, key or plaintext form is persisted.
// AES-GCM key lives only in the authenticated server session and JS memory.
const PREFIX='lc81-private-recovery-v1:';
const utf8=new TextEncoder(),decode=new TextDecoder();
const hex=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16));
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const un64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
export function createPrivateRecovery(){
 let current=null,keyPromise=null,epoch=0,photoQueue=Promise.resolve();
 const versions=new Map(),photoVersions=new Map();
 const DB='lc81-private-attachments-v1',STORE='attachments',MAX=24,MAX_BYTES=256*1024;
 const active=()=>!!current&&current.expires>Date.now();
 const scope=()=>active()?current.id+':'+current.account:null;
 const enqueue=fn=>{const job=photoQueue.then(fn,fn);photoQueue=job.catch(()=>{});return job};
 async function openPhotos(create=true){
  // Cleanup, load and deletion must never create storage for editor-only
  // accounts. The fallback aborts the version-zero upgrade on older engines.
  if(!create&&typeof indexedDB.databases==='function'&&!(await indexedDB.databases()).some(x=>x.name===DB))return null;
  return new Promise((resolve,reject)=>{
   let r;try{r=indexedDB.open(DB,1)}catch(e){reject(e);return}
   let blocked=false,absent=false;
   r.onupgradeneeded=()=>{if(!create){absent=true;r.transaction.abort();return}r.result.createObjectStore(STORE,{keyPath:'id'})};
   r.onblocked=()=>{blocked=true;reject(Error('Хранилище фото заблокировано'))};
   r.onerror=()=>absent?resolve(null):reject(r.error);
   r.onsuccess=()=>{if(blocked)r.result.close();else resolve(r.result)};
  });
 }
 async function photoTx(mode,work,create=true){
  const db=await openPhotos(create);if(!db)return undefined;
  try{return await new Promise((resolve,reject)=>{
   const tx=db.transaction(STORE,mode),store=tx.objectStore(STORE);let result;
   tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error||Error('Хранилище фото недоступно'));
   try{work(store,v=>{result=v},tx)}catch(e){try{tx.abort()}catch{}reject(e)}
  })}finally{db.close()}
 }
 function prunePhotos(keep){
  void enqueue(()=>photoTx('readwrite',store=>{
   const r=store.openCursor();r.onsuccess=()=>{const c=r.result;if(!c)return;if(!keep||!c.value.id.startsWith(keep+':')||c.value.expires<=Date.now())c.delete();c.continue()};
  },false)).catch(()=>{});
 }
 const photoKey=id=>active()&&typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id)?current.id+':'+current.account+':'+id:null;
 const photoAAD=(k,context,token)=>utf8.encode(JSON.stringify(['lc81-attachment-v1',k,context,token]));
 const validPayload=photo=>typeof photo==='string'&&photo.length>8&&photo.length<=Math.ceil(MAX_BYTES/3)*4&&/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(photo);
 async function savePhoto(id,context,token,photo){
  const k=photoKey(id),g=epoch;if(!k||!validPayload(photo)||typeof context!=='string'||context.length>1000||typeof token!=='string'||token.length>64)return false;
  const v=(photoVersions.get(k)||0)+1;photoVersions.set(k,v);
  try{
   const key=await keyPromise;if(!key||g!==epoch)return false;
   const data=un64(photo);if(data.length>MAX_BYTES)return false;
   const iv=crypto.getRandomValues(new Uint8Array(12)),expires=current.expires,cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:photoAAD(k,context,token)},key,data);
   return await enqueue(async()=>{
    if(g!==epoch||photoVersions.get(k)!==v||!active())return false;
    return photoTx('readwrite',(store,set,tx)=>{
     const r=store.get(k);r.onsuccess=()=>{
      if(g!==epoch||photoVersions.get(k)!==v||!active()){set(false);return}
      const count=store.count();count.onsuccess=()=>{
       if(g!==epoch||photoVersions.get(k)!==v||!active()||!r.result&&count.result>=MAX){set(false);return}
       store.put({id:k,expires,iv,cipher});set(true);
      };
     };
    });
   });
  }catch{return false}
 }
 async function loadPhoto(id,context,token){
  const k=photoKey(id),g=epoch;if(!k||!token)return null;
  try{
   const key=await keyPromise;if(!key)return null;
   const r=await enqueue(()=>photoTx('readonly',(store,set)=>{const q=store.get(k);q.onsuccess=()=>set(q.result)},false));
   if(g!==epoch||!active()||!r||r.expires<=Date.now()||r.cipher.byteLength>MAX_BYTES+16)return null;
   const b=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:r.iv,additionalData:photoAAD(k,context,token)},key,r.cipher));
   if(g!==epoch||!active()||b.length>MAX_BYTES)return null;
   let binary='';for(let i=0;i<b.length;i+=8192)binary+=String.fromCharCode(...b.subarray(i,i+8192));
   const photo=btoa(binary);return validPayload(photo)?photo:null;
  }catch{return null}
 }
 async function removePhoto(id){
  const k=photoKey(id);if(!k)return false;
  const v=(photoVersions.get(k)||0)+1;photoVersions.set(k,v);
  try{return await enqueue(async()=>{
   if(photoVersions.get(k)!==v)return false;
   return (await photoTx('readwrite',(store,set)=>{store.delete(k);set(true)},false))??true;
  })}catch{return false}
 }
 function prune(keep=null){
  try{for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k?.startsWith(PREFIX)&&(!keep||!k.startsWith(PREFIX+keep+':')))localStorage.removeItem(k)}}catch{}
 }
 function configure(r,account){
  if(typeof account!=='string'||!account||!r||!(/^[a-f0-9]{32}$/).test(r.id)||!(/^[a-f0-9]{64}$/).test(r.key)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()){clear();return}
  if(current?.id===r.id&&current.account===account)return;
  epoch++;versions.clear();photoVersions.clear();current={id:r.id,account,expires:r.expires};
  prune(r.id);prunePhotos(r.id+':'+account);
  keyPromise=crypto.subtle?.importKey('raw',hex(r.key),{name:'AES-GCM'},false,['encrypt','decrypt'])??Promise.resolve(null);
  keyPromise.catch(()=>{});
 }
 function clear(){epoch++;versions.clear();photoVersions.clear();current=null;keyPromise=null;prune();prunePhotos(null)}
 function storageKey(kind,id){return current&&current.expires>Date.now()&&['remark','task'].includes(kind)&&typeof id==='string'&&id.length<=180?PREFIX+current.id+':'+kind+':'+id:null}
 function remove(kind,id){const k=storageKey(kind,id);if(!k)return;versions.set(k,(versions.get(k)||0)+1);try{localStorage.removeItem(k)}catch{}}
 async function save(kind,id,value){
  const k=storageKey(kind,id);if(!k)return false;
  const g=epoch,v=(versions.get(k)||0)+1;versions.set(k,v);
  try{
   const key=await keyPromise;if(!key)return false;
   const data=utf8.encode(JSON.stringify({expires:Math.min(current.expires,Date.now()+24*60*60*1000),value}));
   if(data.length>12000)return false;
   const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8.encode(k)},key,data);
   if(g!==epoch||versions.get(k)!==v)return false;
   // At most 24 encrypted records in this live session; never evict a
   // recoverable draft silently to make room for a different one.
   const keys=Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).filter(x=>x?.startsWith(PREFIX+current.id+':'));
   if(!keys.includes(k)&&keys.length>=24)return false;
   localStorage.setItem(k,JSON.stringify({iv:b64(iv),cipher:b64(cipher)}));return true;
  }catch{return false}
 }
 async function load(kind,id){
  const k=storageKey(kind,id),g=epoch;if(!k)return null;
  try{
   const raw=localStorage.getItem(k);if(!raw||raw.length>20000)return null;
   const x=JSON.parse(raw),key=await keyPromise;if(!key)return null;
   const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(x.iv),additionalData:utf8.encode(k)},key,un64(x.cipher));
   if(g!==epoch)return null;
   const data=JSON.parse(decode.decode(bytes));if(!Number.isFinite(data.expires)||data.expires<Date.now()){remove(kind,id);return null}return data.value;
  }catch{return null}
 }
 return {configure,clear,save,load,remove,active,scope,savePhoto,loadPhoto,removePhoto};
}
