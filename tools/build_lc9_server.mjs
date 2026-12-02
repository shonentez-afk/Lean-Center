// RELEASE-2B: stage a separate, detached native server runtime. Never deploy.
// Preserve source paths and original bytes; esbuild discovers static
// dependencies, not a replacement bundle of the server domain code.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildSync} from 'esbuild';
import {cloudIdentity} from './cloud-identity.mjs';
import {PUBLIC_FILES} from '../server/lc81/public-files.mjs';
import {manifestName,nativePackageName,sha,valid,check,mode,roots,npmNames,allowedNpm,walk,verifyLc9ServerPackage} from '../server/lc9-package-verify.mjs';
export {verifyLc9ServerPackage} from '../server/lc9-package-verify.mjs';
const root=fs.realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const editorRoots=['src/ui/people-picker.js','src/modules/library/linked-materials.js','server/lc81/editor-memory.js'];
const assets=[
 'server/lc81/security-schema.sql','server/lc81/vendor/qrcode-LICENSE.txt','tools/cloud-source.json',
 'db/schema_v1.sql',
 ...['002_lc1','003_lc2','004_lc3','005_lc3_requirements','006_stage43_checklist','007_lc4_training','008_lc4_corporate_forms','009_lc42_methods','010_lc43_matrix','011_lc5_audit','012_lc51_assessments','013_lc52_integration','014_lc6_effect','015_lc63_twi_standard','016_lc64_twi_workflows','017_lc65_preparation_results'].map(x=>'db/migrations/'+x+'.sql'),
 'src/modules/library/lean-bridge.js','src/ui/editor.css','src/ui/people-picker.css',
 'baselines/sop-stage43/releases/stage43-sop-print-formats-20261125.html',
 'baselines/sop-stage43/src/vendor/exceljs.min.js','baselines/sop-stage43/src/vendor/ExcelJS_LICENSE.txt'
];
function graph(entryPoints,platform){
 const result=buildSync({absWorkingDir:root,entryPoints,bundle:true,platform,format:platform==='node'?'esm':'iife',target:platform==='node'?'node22':'es2020',packages:'external',outdir:'lc9-graph-not-written',write:false,metafile:true,logLevel:'silent'});
 return Object.keys(result.metafile.inputs).map(p=>p.split(path.sep).join('/'));
}
export function buildLc9Server(target){
 check(process.platform==='linux'&&process.arch==='x64'&&Number(process.versions.node.split('.')[0])===22,'This QA package requires Linux x64 / Node 22');
 check(path.isAbsolute(target)&&path.resolve(target)===target&&target!==path.parse(target).root&&target!==root&&!target.startsWith(root+path.sep)&&fs.realpathSync(path.dirname(target))===path.dirname(target),'Use a new absolute directory outside the source checkout');
 const identity=cloudIdentity(root),sourcePin=JSON.parse(fs.readFileSync(path.join(root,'tools/cloud-source.json'),'utf8'));
 const pinned=new Set(sourcePin.files.map(x=>x.path));
 const source=new Set([...graph(roots,'node'),...graph(editorRoots,'browser'),...assets]);
 for(const [url,file] of PUBLIC_FILES){
  const p=path.posix.normalize(path.posix.join('server/lc81',file));check(valid(p),'Invalid public path: '+url);if(!allowedNpm(p))source.add(p);
 }
 const lock=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8'));
 const versions={};
 for(const n of npmNames){
  const dir='node_modules/'+n,pkg=JSON.parse(fs.readFileSync(path.join(root,dir,'package.json'),'utf8'));
  check(pkg.name===n&&pkg.version===lock.packages[dir]?.version,'Unpinned runtime dependency: '+n);
  versions[n]=pkg.version;
 }
 for(const p of source)check(valid(p)&&(p==='tools/cloud-source.json'||pinned.has(p)),'Unpinned runtime source: '+p);
 // Exclusive target: never overwrite, never recursively delete user data.
 fs.mkdirSync(target,{mode:0o700});
 const files=[],written=new Set();
 function put(p,bytes,m=0o644){
  check(valid(p)&&!written.has(p),'Duplicate package path: '+p);written.add(p);
  const out=path.join(target,p);fs.mkdirSync(path.dirname(out),{recursive:true});fs.writeFileSync(out,bytes,{flag:'wx',mode:m});fs.chmodSync(out,m);
  files.push({path:p,size:bytes.length,mode:m,sha256:sha(bytes)});
 }
 function copy(p){
  const input=path.join(root,p),st=fs.lstatSync(input);check(st.isFile(),'Unsupported source file: '+p);put(p,fs.readFileSync(input),mode(st));
 }
 for(const p of [...source].sort())copy(p);
 for(const n of npmNames){
  const dir='node_modules/'+n;for(const p of walk(path.join(root,dir)))copy(dir+'/'+p);
 }
 put('package.json',Buffer.from(JSON.stringify({name:nativePackageName,version:'0.1.0',private:true,type:'module',scripts:{start:'node server/lc9-main.mjs'},dependencies:Object.fromEntries(npmNames.filter(n=>!n.startsWith('@esbuild/')).map(n=>[n,versions[n]]))},null,2)+'\n'));
 // Evidence of the exact source dependency lock, not a new npm install recipe.
 put('release-lock.json',fs.readFileSync(path.join(root,'package-lock.json')));
 put('README_QA_RU.txt',Buffer.from('Отдельный испытательный пакет LC9. Node.js 22, Linux x64.\nЗапуск из корня: npm start. Для новой базы: LC81_QA=1, LC81_INIT=1, LC9_FIRST_SETUP=1, абсолютный LC81_DATA_DIR вне пакета, LC81_ORIGIN=https://..., LC81_SITE_TIME_ZONE и уникальный LC_BOOTSTRAP_ADMIN_PASSWORD. После создания убрать начальные параметры и пароль. Старые базы и импорт запрещены.\nПакет содержит уже установленные библиотеки; не запускать npm install. release-lock.json — исходный lock для сверки. SHA256 каждого файла проверяется перед запуском. lc9-server-manifest.json не является цифровой подписью; хранить отдельно доверенную контрольную сумму поставки. Не является установочной или эксплуатационно принятой сборкой.\n'));
 const manifest={format:1,mode:'LC9_NATIVE_QA',...identity,platform:process.platform,arch:process.arch,node:process.version,entry:roots[0],sourceFiles:source.size,dependencies:versions,files:files.sort((a,b)=>a.path.localeCompare(b.path,'en'))};
 fs.writeFileSync(path.join(target,manifestName),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o644});
 verifyLc9ServerPackage(target);
 console.log('LC95_RELEASE2B_NATIVE_PACKAGE_MANIFEST_OK',JSON.stringify({sourceCommit:identity.sourceCommit,sourceFiles:source.size,files:files.length,bytes:files.reduce((n,f)=>n+f.size,0)}));
 return manifest;
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 check(process.argv.length===3,'Usage: node tools/build_lc9_server.mjs /absolute/new-directory');
 buildLc9Server(process.argv[2]);
}
