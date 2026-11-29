// E4.2 private content-addressed PNG files; no public file routes.
// Existing snapshots remain inline until a deliberate offline copy migration.
import fs from 'node:fs/promises';
import {constants,openSync,closeSync,fstatSync,lstatSync,readSync} from 'node:fs';
import path from 'node:path';
import {one,rows,tx} from '../../src/core/primitives.js';
import {atomicReplace,PilotError} from '../lc74-store.mjs';
import {photoDigest,sanitizeRemarkPhoto,REMARK_PHOTO_MAX,REMARK_PHOTO_TOTAL} from './remark-photo.mjs';
export const PHOTO_STORAGE_KEY='remark_photo_storage',PHOTO_STORAGE_FILES='sha256-files-v1',PHOTO_DIRECTORY='remark-photos';
const validSha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validSize=n=>Number.isSafeInteger(n)&&n>0&&n<=REMARK_PHOTO_MAX;
const bad=()=>new PilotError(503,'Отсутствует или повреждена фотография замечания');
const full=()=>new PilotError(413,'Лимит файлов фотографий QA; отправьте без фото или обратитесь к администратору');
const must=(v)=>{if(!v)throw bad()};
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc834_remark'");
export function externalRemarkPhotos(db){
 const row=one(db,'SELECT value FROM lc81_meta WHERE key=?',[PHOTO_STORAGE_KEY]);
 if(!row)return false;
 must(row.value===PHOTO_STORAGE_FILES);return true;
}
export function remarkPhotoRefs(db){
 if(!externalRemarkPhotos(db)||!exists(db))return [];
 const refs=rows(db,'SELECT DISTINCT photo_sha256 sha256,photo_size size FROM lc834_remark WHERE photo_size>0 ORDER BY photo_sha256');
 const seen=new Set();let total=0;
 for(const r of refs){must(validSha(r.sha256)&&validSize(r.size)&&!seen.has(r.sha256));seen.add(r.sha256);total+=r.size;must(total<=REMARK_PHOTO_TOTAL)}
 return refs;
}
function verifyRef(ref){must(ref&&validSha(ref.sha256)&&validSize(ref.size));return ref}
function checkedBytes(ref,b){verifyRef(ref);must(Buffer.isBuffer(b)&&b.length===ref.size&&photoDigest(b)===ref.sha256);return b}
function directory(dataDir){return path.join(dataDir,PHOTO_DIRECTORY)}
function checkDir(dir){const st=lstatSync(dir);must(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0)}
// Keep authorization and reading within one synchronous committed projection.
// A bounded fd read never follows a symlink, never trusts a user path or size.
export function readRemarkPhotoFile(dataDir,ref){
 verifyRef(ref);const dir=directory(dataDir);let fd;
 try{
  checkDir(dir);const file=path.join(dir,ref.sha256+'.png'),entry=lstatSync(file);
  must(entry.isFile()&&!entry.isSymbolicLink()&&(entry.mode&0o077)===0&&entry.size===ref.size);
  fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
  const st=fstatSync(fd);must(st.isFile()&&st.size===ref.size&&st.dev===entry.dev&&st.ino===entry.ino);
  const bytes=Buffer.alloc(ref.size+1);let n=0;
  while(n<bytes.length){const got=readSync(fd,bytes,n,bytes.length-n,null);if(!got)break;n+=got}
  must(n===ref.size&&fstatSync(fd).size===ref.size);
  return checkedBytes(ref,bytes.subarray(0,n));
 }catch(e){if(e instanceof PilotError)throw e;throw bad()}finally{if(fd!==undefined)closeSync(fd)}
}
async function ensureDir(dataDir){
 const dir=directory(dataDir);
 try{
  await fs.mkdir(dir,{mode:0o700});
  const h=await fs.open(dataDir,'r');try{await h.sync()}finally{await h.close()}
 }catch(e){if(e.code!=='EEXIST')throw e}
 checkDir(dir);return dir;
}
// Physical budget includes unreferenced files and crash leftovers. No
// automatic deletion; this bounds failures/retries without destroying history.
async function physicalUsage(dir){
 const names=await fs.readdir(dir);if(names.length>=5000)throw full();
 let bytes=0;
 for(const name of names){
  must(/^[a-f0-9]{64}\.png(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name));
  const s=await fs.lstat(path.join(dir,name));must(s.isFile()&&!s.isSymbolicLink()&&(s.mode&0o077)===0&&s.size<=REMARK_PHOTO_MAX);
  bytes+=s.size;
 }
 return bytes;
}
export async function persistRemarkPhoto(dataDir,ref,bytes,write=atomicReplace,{existing=false}={}){
 checkedBytes(ref,bytes);
 if(existing){must(readRemarkPhotoFile(dataDir,ref).equals(bytes));return}
 try{
  const dir=await ensureDir(dataDir),file=path.join(dir,ref.sha256+'.png');
  let found=false;try{await fs.lstat(file);found=true}catch(e){if(e.code!=='ENOENT')throw e}
  if(found){must(readRemarkPhotoFile(dataDir,ref).equals(bytes));return}
  if(await physicalUsage(dir)+bytes.length>REMARK_PHOTO_TOTAL)throw full();
  await write(file,bytes);must(readRemarkPhotoFile(dataDir,ref).equals(bytes));
 }catch(e){if(e instanceof PilotError)throw e;throw new PilotError(503,'Не удалось подтвердить запись фотографии')}
}
export function checkRemarkPhotoFiles(db,dataDir){
 for(const ref of remarkPhotoRefs(db))readRemarkPhotoFile(dataDir,ref);
 // A directory with only orphans is not served; a symlink is never accepted.
 if(externalRemarkPhotos(db)){try{checkDir(directory(dataDir))}catch(e){if(e.code!=='ENOENT')throw e}}
}
export async function copyRemarkPhotoFiles(db,source,target,write=atomicReplace){
 for(const ref of remarkPhotoRefs(db))await persistRemarkPhoto(target,ref,readRemarkPhotoFile(source,ref),write);
 checkRemarkPhotoFiles(db,target);
}
// Validate the input again at a trust boundary. The canonical PNG is required
// for imported files; do not silently rewrite bytes referenced by a snapshot.
export function validateUploadedRemarkPhoto(ref,bytes){
 checkedBytes(ref,bytes);
 let checked;try{checked=sanitizeRemarkPhoto(bytes.toString('base64'))}catch{throw bad()}
 must(checked&&checked.bytes.equals(bytes));return bytes;
}
export async function migrateInlineRemarkPhotos(db,target,write=atomicReplace){
 must(!externalRemarkPhotos(db));
 let count=0,total=0;
 if(exists(db)){
  for(const r of rows(db,'SELECT photo_sha256 sha256,photo_size size,photo FROM lc834_remark WHERE photo_size>0 ORDER BY id')){
   const bytes=Buffer.from(r.photo);validateUploadedRemarkPhoto(r,bytes);
   await persistRemarkPhoto(target,r,bytes,write);count++;total+=r.size;
  }
 }
 tx(db,()=>{
  if(exists(db))db.run('UPDATE lc834_remark SET photo=zeroblob(0) WHERE photo_size>0');
  db.run('INSERT INTO lc81_meta VALUES(?,?)',[PHOTO_STORAGE_KEY,PHOTO_STORAGE_FILES]);
 });
 // Reclaim previously allocated BLOB pages in the new copy only.
 db.run('VACUUM');db.run('PRAGMA foreign_keys=ON');
 checkRemarkPhotoFiles(db,target);
 return {photos:count,photo_bytes:total};
}
