import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('../tools/lc9-demo-replay.mjs',import.meta.url));
function rejected(args){const r=spawnSync(process.execPath,[script,...args],{timeout:10000,encoding:'utf8'});assert.notEqual(r.status,0);assert(!r.error);return r.stderr;}
test('demo replay rejects unqualified destinations',()=>{
 assert.match(rejected([]),/Usage/);
 assert.match(rejected(['--new-demo','relative/lc9-demo-test']),/Explicit new/);
 assert.match(rejected(['--new-demo',path.resolve(os.tmpdir(),'production')]),/Explicit new/);
});
test('demo replay never overwrites existing destination or follows symlink parent',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lc9-replay-test-'));
 try{const dst=path.join(dir,'lc9-demo-existing');await fs.mkdir(dst);await fs.writeFile(path.join(dst,'sentinel'),'unchanged');
 assert.match(rejected(['--new-demo',dst]),/EEXIST/);
 assert.equal(await fs.readFile(path.join(dst,'sentinel'),'utf8'),'unchanged');assert.deepEqual(await fs.readdir(dst),['sentinel']);
 const alias=path.join(dir,'link');await fs.symlink(dst,alias,'dir');
 assert.match(rejected(['--new-demo',path.join(alias,'lc9-demo-test')]),/Parent must be a real canonical directory/);
 assert.deepEqual(await fs.readdir(dst),['sentinel']);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
