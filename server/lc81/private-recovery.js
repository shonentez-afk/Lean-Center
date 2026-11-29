// Explicitly bounded device recovery for text and ambiguous task requests.
// No photo, password, cookie, bearer token or plaintext form is persisted.
// AES-GCM key lives only in the authenticated server session and JS memory.
const PREFIX='lc81-private-recovery-v1:';
const utf8=new TextEncoder(),decode=new TextDecoder();
const hex=s=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16));
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const un64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
export function createPrivateRecovery(){
 let current=null,keyPromise=null,epoch=0;
 const versions=new Map();
 function prune(keep=null){
  try{for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k?.startsWith(PREFIX)&&(!keep||!k.startsWith(PREFIX+keep+':')))localStorage.removeItem(k)}}catch{}
 }
 function configure(r){
  if(!r||!(/^[a-f0-9]{32}$/).test(r.id)||!(/^[a-f0-9]{64}$/).test(r.key)||!Number.isSafeInteger(r.expires)||r.expires<=Date.now()){clear();return}
  if(current?.id===r.id)return;
  epoch++;versions.clear();current={id:r.id,expires:r.expires};
  prune(r.id);
  keyPromise=crypto.subtle?.importKey('raw',hex(r.key),{name:'AES-GCM'},false,['encrypt','decrypt'])??Promise.resolve(null);
  keyPromise.catch(()=>{});
 }
 function clear(){epoch++;versions.clear();current=null;keyPromise=null;prune()}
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
 return {configure,clear,save,load,remove};
}
