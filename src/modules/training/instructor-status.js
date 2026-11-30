// External instructor status for the LC9 annual L1 calculation.
// This is an attested external fact, not a certificate, order, permission
// to teach an operation, access grant, or competence assessment.
import {one,rows,isId,invariant} from '../../core/primitives.js';

const DAY='9999-12-31',keys=new Set(['lc81_twi_instructor','instructor','twi_instructor','инструктор','инструктор twi']);
const roleKey=x=>String(x??'').normalize('NFKC').toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().replaceAll('-','_');
export const validStatusDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const exists=db=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='lc9_instructor_status'");
export const instructorStatuses=(db,person=null)=>exists(db)?rows(db,'SELECT * FROM lc9_instructor_status'+(person?' WHERE person_id=?':'')+' ORDER BY valid_from,id',person?[person]:[]):[];
const max=(...x)=>x.sort().at(-1),min=(...x)=>x.sort()[0];
export const statusEnd=s=>min(s.valid_to||DAY,s.closed_on||DAY);
export const statusActive=(s,day)=>s.valid_from<=day&&statusEnd(s)>=day;
export function instructorWorkPeriods(db,from,to){
 invariant(validStatusDate(from)&&validStatusDate(to)&&from<=to,'Некорректный период');
 const roles=rows(db,`SELECT a.person_id,a.valid_from,a.valid_to,r.code,r.name,p.display_name FROM role_assignment a JOIN business_role r ON r.id=a.role_id JOIN person p ON p.id=a.person_id WHERE r.archived=0 AND a.valid_from<=? AND coalesce(a.valid_to,'9999-12-31')>=?`,[to,from]).filter(r=>[r.code,r.name].some(v=>keys.has(roleKey(v))));
 const emps=rows(db,`SELECT person_id,unit_id,valid_from,valid_to FROM person_assignment WHERE valid_from<=? AND coalesce(valid_to,'9999-12-31')>=?`,[to,from]),out=new Map();
 for(const r of roles)for(const e of emps.filter(e=>e.person_id===r.person_id)){
  const start=max(from,r.valid_from,e.valid_from),end=min(to,r.valid_to||DAY,e.valid_to||DAY);
  if(start>end)continue;
  const g=out.get(r.person_id)||{personId:r.person_id,name:r.display_name,periods:[]};
  if(!g.periods.some(p=>p.from===start&&p.to===end&&p.unit_id===e.unit_id))g.periods.push({from:start,to:end,unit_id:e.unit_id});
  out.set(r.person_id,g);
 }
 return [...out.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.personId.localeCompare(b.personId));
}
export const statusWorkIntersection=(s,p)=>max(s.valid_from,p.from)<=min(statusEnd(s),p.to);
const note=x=>typeof x==='string'&&x.trim().length>0&&x.length<=500;
const timestamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
export function registerInstructorStatus(db,{id,person_id,unit_id,valid_from,valid_to,basis,confirmed_by,confirmed_at}){
 invariant([id,person_id,unit_id,confirmed_by].every(isId)&&person_id!==confirmed_by&&validStatusDate(valid_from)&&(valid_to===null||validStatusDate(valid_to)&&valid_to>=valid_from)&&note(basis)&&timestamp(confirmed_at),'Некорректное внешнее подтверждение');
 invariant(instructorWorkPeriods(db,valid_from,valid_from).some(p=>p.personId===person_id&&p.periods.some(x=>x.unit_id===unit_id)),'Нет рабочего периода инструктора');
 db.run("CREATE TABLE IF NOT EXISTS lc9_instructor_status(id TEXT PRIMARY KEY,person_id TEXT NOT NULL REFERENCES person(id),unit_id TEXT NOT NULL REFERENCES org_unit(id),valid_from TEXT NOT NULL,valid_to TEXT,basis TEXT NOT NULL,confirmed_by TEXT NOT NULL REFERENCES person(id),confirmed_at TEXT NOT NULL,closed_on TEXT,closed_by TEXT REFERENCES person(id),closure_reason TEXT,closed_at TEXT,rev INTEGER NOT NULL CHECK(rev IN(1,2)),CHECK(person_id<>confirmed_by),CHECK(valid_to IS NULL OR valid_to>=valid_from),CHECK(closed_on IS NULL OR closed_on>=valid_from),CHECK((rev=1 AND closed_on IS NULL AND closed_by IS NULL AND closure_reason IS NULL AND closed_at IS NULL) OR (rev=2 AND closed_on IS NOT NULL AND closed_by IS NOT NULL AND closure_reason IS NOT NULL AND closed_at IS NOT NULL)))");
 invariant(!instructorStatuses(db,person_id).some(s=>s.valid_from<=(valid_to||DAY)&&statusEnd(s)>=valid_from),'Есть пересекающийся подтверждённый период');
 db.run('INSERT INTO lc9_instructor_status VALUES(?,?,?,?,?,?,?,?,NULL,NULL,NULL,NULL,1)',[id,person_id,unit_id,valid_from,valid_to,basis.trim(),confirmed_by,confirmed_at]);
 return {id,rev:1};
}
export function closeInstructorStatus(db,id,{expected_revision,closed_on,closed_by,closure_reason,closed_at}){
 const s=instructorStatuses(db).find(r=>r.id===id);
 invariant(s&&s.rev===expected_revision&&s.rev===1&&validStatusDate(closed_on)&&closed_on>=s.valid_from&&(!s.valid_to||closed_on<=s.valid_to)&&isId(closed_by)&&closed_by!==s.person_id&&note(closure_reason)&&timestamp(closed_at),'Неверное закрытие подтверждения');
 db.run('UPDATE lc9_instructor_status SET closed_on=?,closed_by=?,closure_reason=?,closed_at=?,rev=2 WHERE id=?',[closed_on,closed_by,closure_reason.trim(),closed_at,id]);return {id,rev:2};
}
