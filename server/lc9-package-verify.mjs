// Local package-integrity check. Not a signature or protection from an
// attacker able to replace both the trusted executable and its manifest.
// Keep this module independent of npm and application initialization.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PUBLIC_FILES} from './lc81/public-files.mjs';
export const manifestName='lc9-server-manifest.json';
export const nativePackageName='lean-center-lc9-native-qa';
export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const valid=p=>typeof p==='string'&&p.length>0&&p.split('/').every(x=>x&&x!=='.'&&x!=='..'&&!x.includes('\\')&&!x.includes('\0'))&&!path.isAbsolute(p);
export const check=(v,m)=>{if(!v)throw Error(m)};
export const mode=s=>s.mode&0o777;
export const roots=Object.freeze(['server/lc9-main.mjs','server/lc9-access-maintenance.mjs']);
export const npmNames=Object.freeze(['sql.js','echarts','zrender','tslib','esbuild','fake-indexeddb','@esbuild/linux-x64']);
export const allowedNpm=p=>npmNames.some(n=>p.startsWith('node_modules/'+n+'/'));
const root=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
export function walk(dir,base=''){
 const list=[];
 for(const n of fs.readdirSync(dir).sort()){
  const p=base?base+'/'+n:n,full=path.join(dir,n),st=fs.lstatSync(full);
  check(valid(p)&&!st.isSymbolicLink(),'Invalid package entry: '+p);
  if(st.isDirectory())list.push(...walk(full,p));
  else{check(st.isFile(),'Not a regular file: '+p);list.push(p)}
 }
 return list;
}
const gitBlob=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
function verifySourcePin(target,manifest,entries){
 const pin=JSON.parse(fs.readFileSync(path.join(target,'tools/cloud-source.json'),'utf8'));
 check(pin.sourceCommit===manifest.sourceCommit&&Array.isArray(pin.files)&&pin.files.length>0,'Invalid staged source pin');
 const expected=new Map();
 for(const f of pin.files){
  check(valid(f.path)&&/^[a-f0-9]{40}$/.test(f.sha)&&!expected.has(f.path),'Invalid pinned source entry');
  expected.set(f.path,f.sha);
 }
 const fingerprint=createHash('sha256');
 for(const p of [...expected.keys()].sort())fingerprint.update(p+'\0'+expected.get(p)+'\n');
 check(fingerprint.digest('hex')===manifest.sourceFingerprint,'Source fingerprint mismatch');
 const generated=new Set(['package.json','README_QA_RU.txt','release-lock.json']);
 let count=0;
 for(const p of entries){
  if(allowedNpm(p)||generated.has(p))continue;
  count++;
  if(p==='tools/cloud-source.json')continue;
  check(expected.has(p)&&gitBlob(fs.readFileSync(path.join(target,p)))===expected.get(p),'Pinned source changed: '+p);
 }
 check(count===manifest.sourceFiles,'Source file count mismatch');
 check(gitBlob(fs.readFileSync(path.join(target,'release-lock.json')))===expected.get('package-lock.json'),'Source lock mismatch');
}
export function verifyLc9ServerPackage(target){
 check(path.isAbsolute(target)&&fs.lstatSync(target).isDirectory()&&fs.realpathSync(target)===target,'Invalid package root');
 // Reject symlinks before reading any listed file, including the manifest.
 const listed=walk(target),actual=listed.filter(p=>p!==manifestName);
 check(listed.includes(manifestName),'Missing package manifest');
 const manifest=JSON.parse(fs.readFileSync(path.join(target,manifestName),'utf8'));
 check(manifest.format===1&&manifest.mode==='LC9_NATIVE_QA'&&/^[a-f0-9]{40}$/.test(manifest.sourceCommit)&&/^[a-f0-9]{64}$/.test(manifest.sourceFingerprint)&&manifest.platform==='linux'&&manifest.arch==='x64'&&/^v22\./.test(manifest.node)&&manifest.entry===roots[0]&&Number.isSafeInteger(manifest.sourceFiles)&&Array.isArray(manifest.files),'Invalid package manifest');
 const entries=new Set(),actualSet=new Set(actual);
 for(const f of manifest.files){
  check(f&&valid(f.path)&&f.path!==manifestName&&!entries.has(f.path)&&actualSet.has(f.path)&&Number.isSafeInteger(f.size)&&f.size>=0&&Number.isInteger(f.mode)&&f.mode>=0&&f.mode<=0o777&&/^[a-f0-9]{64}$/.test(f.sha256),'Invalid, duplicate or missing manifest path');
  entries.add(f.path);const p=path.join(target,f.path),st=fs.lstatSync(p);
  check(st.isFile()&&st.size===f.size&&mode(st)===f.mode&&sha(fs.readFileSync(p))===f.sha256,'Changed package file: '+f.path);
 }
 check(actual.length===entries.size&&actual.every(p=>entries.has(p)),'Unexpected or missing package files');
 check([...roots,'server/lc9-package-verify.mjs','tools/cloud-source.json','release-lock.json','package.json'].every(p=>entries.has(p)),'Missing native entrypoint or provenance');
 for(const [url,file] of PUBLIC_FILES){
  const p=path.posix.normalize(path.posix.join('server/lc81',file));
  check(entries.has(p),'Missing public asset '+url);
 }
 check(!actual.some(p=>/^(?:tests|deploy|dist|\.git|data|docs|\.runtime)(?:\/|$)/.test(p)||['server/main.mjs','server/lc74-http.mjs','server/maintenance.mjs','server/lc81-maintenance.mjs','src/app.js','src/ui/folder.html','src/ui/index.html','tools/build_folder.mjs','amvera.yml'].includes(p)||p.startsWith('node_modules/')&&!allowedNpm(p)),'Excluded package component');
 verifySourcePin(target,manifest,entries);
 check(JSON.parse(fs.readFileSync(path.join(target,'package.json'),'utf8')).name===nativePackageName,'Invalid native package identity');
 return manifest;
}
function statIfExists(p){try{return fs.lstatSync(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
// Source checkout continues to support the isolated historical QA tests.
// A packaged runtime cannot fall back to that mode just by losing its manifest.
export function verifyInstalledNativePackage(){
 const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
 const marker=statIfExists(path.join(root,manifestName));
 if(pkg.name!==nativePackageName&&!marker){
  check(pkg.name==='lean-center','Unknown package identity');
  return false;
 }
 check(process.platform==='linux'&&process.arch==='x64'&&Number(process.versions.node.split('.')[0])===22,'Unsupported native runtime');
 verifyLc9ServerPackage(root);
 check(fs.realpathSync(process.cwd())===root,'Run the native package from its root');
 return true;
}
export function checkNativeDataPath(dataDir){
 check(typeof dataDir==='string'&&path.isAbsolute(dataDir)&&path.resolve(dataDir)===dataDir,'Noncanonical storage path');
 const parent=path.dirname(dataDir),st=statIfExists(dataDir);
 check(!st||st.isDirectory(),'Storage must be a real directory');
 const resolved=st?fs.realpathSync(dataDir):path.join(fs.realpathSync(parent),path.basename(dataDir));
 const separated=p=>p!==root&&!p.startsWith(root+path.sep)&&!root.startsWith(p.endsWith(path.sep)?p:p+path.sep);
 check(separated(dataDir)&&separated(resolved),'Storage overlaps native package');
}
