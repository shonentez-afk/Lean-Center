// LC9 native menu versions are presentation metadata only. No policy/grant
// mutation or schema migration. Version zero is the shipped default.
import {one,rows} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {LC9_NATIVE_MENUS,LC9_NATIVE_MENU_GROUPS,nativeMenuDefinition,validNativeMenu,nativeScopedMenuEntries} from './lc9-navigation.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const prefix='lc9.native.menu:';
const key=code=>prefix+code;
const versionKey=(code,n)=>key(code)+':v:'+n;
const ready=(presets,code)=>Object.hasOwn(LC9_NATIVE_MENUS,code)&&presets.some(p=>p.code===code&&p.status==='ready');
function decode(code,row){
 if(!row)return {version:0,items:nativeMenuDefinition(code),restored_from:null,note:null,changed_at:null};
 let v;try{v=JSON.parse(row.value)}catch{throw new PilotError(503,'Повреждена версия штатного меню')}
 must(exact(v,['version','items','restored_from','note','changed_at'])&&Number.isSafeInteger(v.version)&&v.version>0&&validNativeMenu(code,v.items)&&(v.restored_from===null||Number.isSafeInteger(v.restored_from)&&v.restored_from>=0&&v.restored_from<v.version)&&typeof v.note==='string'&&v.note.length>0&&v.note.length<=500&&typeof v.changed_at==='string'&&Number.isFinite(Date.parse(v.changed_at)),503,'Повреждена версия штатного меню');
 return v;
}
const current=(db,code)=>decode(code,one(db,'SELECT value FROM lc81_meta WHERE key=?',[key(code)]));
function usesDefault(db,code,v){
 // Restoration records are immutable and always refer to an older version.
 // A restoration of a restoration of v0 is still the shipped layout.
 while(v.version>0&&v.restored_from!==null){
  if(v.restored_from===0)return true;
  const r=one(db,'SELECT value FROM lc81_meta WHERE key=?',[versionKey(code,v.restored_from)]);
  must(r,503,'Отсутствует исходная версия штатного меню');
  const previous=decode(code,r);must(previous.version===v.restored_from,503,'Повреждена ссылка на версию меню');v=previous;
 }
 return v.version===0;
}
function presentation(db,code,v){
 const default_layout=usesDefault(db,code,v);
 // The old trainer catalogue could not configure approval. Expose its
 // previous automatic item in the editor without rewriting stored history.
 const items=code==='LC81_TWI_INTERNAL_TRAINER'&&!v.items.some(x=>x.action==='sop.approvals')?[...v.items,nativeMenuDefinition(code).find(x=>x.action==='sop.approvals')]:v.items;
 return {items,default_layout,scoped_entries:nativeScopedMenuEntries(code,{defaultLayout:default_layout})};
}
export function nativeMenusFor(db,codes){
 const out={};
 for(const code of new Set(codes))if(Object.hasOwn(LC9_NATIVE_MENUS,code)){
  const v=one(db,'SELECT value FROM lc81_meta WHERE key=?',[key(code)]);
  if(v){const value=decode(code,v);if(!usesDefault(db,code,value))out[code]=value.items;}
 }
 return out;
}
function history(db,code){
 const p=key(code)+':v:';
 return rows(db,'SELECT value FROM lc81_meta WHERE substr(key,1,?)=? ORDER BY CAST(substr(key,?) AS INTEGER) DESC LIMIT 50',[p.length,p,p.length+1]).map(r=>decode(code,r));
}
export function nativeMenuCatalog(db,presets){
 return {groups:LC9_NATIVE_MENU_GROUPS,roles:presets.filter(p=>ready(presets,p.code)).map(p=>{const v=current(db,p.code);return {code:p.code,title:p.name,...v,...presentation(db,p.code,v),history:history(db,p.code)}})};
}
export function publishNativeMenu(db,c,presets,f,journal){
 must(exact(f,['code','expected_version','items','restore_version','note','confirmed'])&&typeof f.code==='string'&&Number.isSafeInteger(f.expected_version)&&f.expected_version>=0&&typeof f.note==='string'&&f.note.trim().length>0&&f.note.length<=500&&f.confirmed===true,400,'Подтвердите публикацию меню и основание');
 must(ready(presets,f.code),404,'Штатный профиль недоступен');
 const old=current(db,f.code);must(old.version===f.expected_version,409,'Меню уже изменилось. Обновите редактор.');
 let items=f.items,restoringDefault=false;
 if(f.restore_version!==null){
  must(items===null&&Number.isSafeInteger(f.restore_version)&&f.restore_version>=0&&f.restore_version<=old.version,422,'Выберите существующую версию меню');
  const r=f.restore_version===0?null:one(db,'SELECT value FROM lc81_meta WHERE key=?',[versionKey(f.code,f.restore_version)]);
  must(f.restore_version===0||r,404,'Версия не найдена');const source=decode(f.code,r);items=source.items;restoringDefault=usesDefault(db,f.code,source);
 }
 must(validNativeMenu(f.code,items),422,'Недопустимый пункт, группа, повтор или скрытие обязательного раздела доступа');
 must(JSON.stringify(items)!==JSON.stringify(old.items)||(f.restore_version!==null&&restoringDefault!==usesDefault(db,f.code,old)),422,'Нет изменений меню');
 const v={version:old.version+1,items,restored_from:f.restore_version,note:f.note.trim(),changed_at:c.at};
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?)',[versionKey(f.code,v.version),JSON.stringify(v)]);
 db.run('INSERT INTO lc81_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',[key(f.code),JSON.stringify(v)]);
 journal({code:f.code,version:old.version,items:old.items},{code:f.code,...v},f.note.trim());
 return {code:f.code,...v,...presentation(db,f.code,v),history:history(db,f.code)};
}
