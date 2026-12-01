// Pending credential marker in existing metadata; never stores a secret.
import {one,rows,isId} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {PilotError} from '../lc74-store.mjs';
const prefix='lc9.password.pending:';
const key=id=>prefix+id;
export function passwordChangeRequired(db,id){return isCleanLc9(db)&&!!one(db,'SELECT value FROM lc81_meta WHERE key=?',[key(id)])}
export function requirePasswordChange(db,id){if(isCleanLc9(db))db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',[key(id),'1'])}
export function clearPasswordChange(db,id){if(isCleanLc9(db))db.run('DELETE FROM lc81_meta WHERE key=?',[key(id)])}
export function checkTemporaryPasswordIntegrity(db){
 for(const r of rows(db,'SELECT key,value FROM lc81_meta WHERE substr(key,1,?)=?',[prefix.length,prefix])){
  const id=r.key.slice(prefix.length);
  if(!isCleanLc9(db)||r.value!=='1'||!isId(id)||!one(db,'SELECT id FROM lc81_account WHERE id=? AND bootstrap=0',[id]))throw new PilotError(503,'Повреждён признак временного пароля');
 }
}
