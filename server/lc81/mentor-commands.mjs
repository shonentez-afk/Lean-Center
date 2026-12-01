// LC9 operational authority is registered from an independently confirmed
// external basis. The retired document kinds are not protected commands.
import {one,rows,uuid,isId,applyEvent} from '../../src/core/db.js';
import {isCleanLc9} from '../../src/core/lc9-clean-schema.js';
import {personWorkResource} from './read-policy.mjs';
import {authorizationValid,externalAuthorizationBasis,externalInstructorEligible} from '../../src/modules/training/domain.js';
import {PilotError} from '../lc74-store.mjs';
const must=(v,status,msg)=>{if(!v)throw new PilotError(status,msg)};
const exact=(v,ks)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===ks.length&&ks.every(k=>Object.hasOwn(v,k));
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const txt=(s,n=500)=>typeof s==='string'&&s.trim().length>0&&s.length<=n;
const end=s=>s===null||date(s);
const fields=['person_id','operation_id','valid_from','valid_to','external_basis'];
const retired=kind=>kind==='credential'||kind==='appointment';
const who=(a,id)=>a.read('person.read_directory',id)||a.read('person.read_basic',id);
const name=(db,id)=>one(db,'SELECT display_name FROM person WHERE id=?',[id])?.display_name||'';
const row=(db,id)=>isId(id)?one(db,'SELECT * FROM mentor_authorization WHERE id=?',[id]):null;
const allowed=(a,action,id,r)=>!!r&&a.allows(action,id,r);
const resourceFor=(db,r,day)=>personWorkResource(db,[r.person_id],day,[r.valid_from],[r.operation_id]);
export function mentorView(db,a,kind,data){
 must(kind==='authorization',404,'Реестр выведен из эксплуатации');
 const r=row(db,data.id);
 return {...data,person_name:who(a,data.person_id)?name(db,data.person_id):null,operation_name:a.read('operation.read',r.operation_id)?.data.name??null,valid_now:authorizationValid(db,r.id,a.day),basis_kind:externalAuthorizationBasis(db,r)?'external':r.credential_id&&r.appointment_id?'registered_documents':'unconfirmed',can_revoke:!!a.personId&&a.personId!==r.person_id&&!r.revoked_at&&allowed(a,'authorization.revoke',r.id,resourceFor(db,r,a.day))};
}
export function mentorOptions(db,a,kind){
 must(!retired(kind),404,'Реестр выведен из эксплуатации');
 must(kind==='authorization'&&a.personId&&a.permissions.includes('authorization.register')&&a.permissions.includes('authorization.read'),403,'Регистрация недоступна');
 const action='authorization.register';
 const people=rows(db,'SELECT id,display_name FROM person WHERE archived=0 ORDER BY display_name,id').filter(p=>p.id!==a.personId&&who(a,p.id)&&allowed(a,action,p.id,personWorkResource(db,[p.id],a.day)));
 return {day:a.day,external_people:people.filter(p=>externalInstructorEligible(db,p.id,a.day)),
  operations:rows(db,'SELECT id,name,code,unit_id FROM operation WHERE archived=0 ORDER BY code,id').filter(o=>a.read('operation.read',o.id)&&allowed(a,action,o.id,{data:{},self:null,units:[o.unit_id],assigned:[]})).map(({id,name,code})=>({id,name,code}))};
}
export function changeMentor(db,a,input){
 must(!retired(input?.kind),404,'Реестр выведен из эксплуатации');
 must(exact(input,['kind','command','id','expected_revision','fields'])&&input.kind==='authorization'&&['register','revoke'].includes(input.command)&&a.personId,400,'Неверная команда полномочий');
 const {command,id,expected_revision,fields:f}=input,action='authorization.'+command,read='authorization.read';
 must(a.permissions.includes(action)&&a.permissions.includes(read),403,'Команда недоступна');
 let entityId,payload;
 if(command==='revoke'){
  must(isId(id)&&Number.isSafeInteger(expected_revision)&&expected_revision>0&&exact(f,['reason'])&&txt(f.reason),400,'Укажите основание отзыва');
  const r=row(db,id);must(r&&a.read(read,id),404,'Запись недоступна');
  must(r.person_id!==a.personId&&allowed(a,action,id,resourceFor(db,r,a.day)),403,'Недоступны полномочия на отзыв');
  must(r.rev===expected_revision&&!r.revoked_at,409,'Запись изменена или отозвана');
  entityId=id;payload={command:'revoke',reason:f.reason.trim()};
 }else{
  must(exact(f,fields),400,'Укажите сотрудника, операцию, период и внешнее основание полномочия; регистрация по приказу исключена');
  must(id===null&&expected_revision===0,400,'Неверные реквизиты регистрации');
  must(isId(f.person_id)&&isId(f.operation_id)&&date(f.valid_from)&&f.valid_from>=a.day&&end(f.valid_to)&&txt(f.external_basis)&&a.read('operation.read',f.operation_id),400,'Укажите операцию, срок и внешнее основание полномочия');
  must(f.person_id!==a.personId&&who(a,f.person_id),403,'Самоназначение или сотрудник недоступны');
  must(externalInstructorEligible(db,f.person_id,f.valid_from),422,'Нужны действующее кадровое назначение и явная роль инструктора');
  const resource=resourceFor(db,f,a.day);
  must(allowed(a,action,f.person_id,resource)&&allowed(a,read,f.person_id,resource),403,'Запись выходит за область полномочий');
  payload={...f,external_basis:f.external_basis.trim(),...(isCleanLc9(db)?{}:{credential_id:null,appointment_id:null}),approved_by:a.personId};
  entityId=uuid();
 }
 const eventId=uuid();
 try{applyEvent(db,{id:eventId,entity_type:'mentor_authorization',entity_id:entityId,operation:command==='register'?'create':'update',expected_revision,payload,occurred_at:a.at})}
 catch(e){throw new PilotError(422,'Проверка полномочия: '+String(e.message||'ошибка').split('\n')[0].slice(0,220))}
 a.audit(action,eventId);
 return {id:entityId,rev:one(db,'SELECT rev FROM mentor_authorization WHERE id=?',[entityId]).rev};
}
