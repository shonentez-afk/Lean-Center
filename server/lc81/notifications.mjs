// LC8.2.1: personal inbox over the existing LC8.3 recipient journal.
// No delivery, no inferred workflow transitions, no second task registry.
import {one,rows,isId} from '../../src/core/db.js';
import {PilotError} from '../lc74-store.mjs';
import {approvalNoticeView} from './sop-approval.mjs';
import {familiarizationNoticeView} from './sop-familiarization.mjs';
import {backgroundNoticeRows,backgroundNoticeView,markBackgroundRead,backgroundAnchor} from './notification-background.mjs';
import {domainNoticeRows,domainNoticeView,domainNoticeWatermark,domainNoticeAnchor,markDomainRead} from './domain-notices.mjs';
import {remarkNoticeRows,remarkNoticeView,remarkNoticeWatermark,remarkNoticeAnchor,markRemarkRead} from './remark-routing.mjs';
const must=(v,s,m)=>{if(!v)throw new PilotError(s,m)};
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const exists=(db,t)=>!!one(db,"SELECT name FROM sqlite_master WHERE type='table' AND name=?",[t]);
const journal='lc83_sop_notice',readTable='lc82_notice_read';
const schema="CREATE TABLE IF NOT EXISTS lc82_notice_read(notice_id TEXT PRIMARY KEY REFERENCES lc83_sop_notice(id),account_id TEXT NOT NULL REFERENCES lc81_account(id),read_at TEXT NOT NULL);";
export const notificationsEnabled=()=>process.env.LC82_INBOX_ENABLED!=='0';
function requireInbox(a){must(notificationsEnabled()&&a.personId,404,'Личные уведомления недоступны')}
function sourceRows(db,a,id=null){
 const read=exists(db,readTable),original=exists(db,journal)?rows(db,"SELECT n.*,n.rowid ordinal,'original' source,"+(read?'r.read_at':'NULL read_at')+' FROM lc83_sop_notice n '+(read?'LEFT JOIN lc82_notice_read r ON r.notice_id=n.id AND r.account_id=n.recipient_account_id ':'')+'WHERE n.recipient_account_id=?'+(id?' AND n.id=?':'')+' ORDER BY n.occurred_at DESC,n.id DESC',[a.accountId,...(id?[id]:[])]):[];
 return [...original,...backgroundNoticeRows(db,a,id),...domainNoticeRows(db,a,id),...remarkNoticeRows(db,a,id)];
}
function project(db,a,n){
 const view=n.source==='remark'?remarkNoticeView(db,a,n):n.source==='domain'?domainNoticeView(db,a,n):n.source==='background'?backgroundNoticeView(db,a,n):n.kind.startsWith('familiarization_')?familiarizationNoticeView(db,a,n):approvalNoticeView(db,a,n);
 return view?{id:n.id,kind:n.kind,occurred_at:n.occurred_at,read_at:n.read_at,...view}:null;
}
function visible(db,a,{id=null,accept=()=>true}={}){
 return sourceRows(db,a,id).flatMap(n=>{if(!accept(n))return [];const v=project(db,a,n);return v?[{n,v}]:[]});
}
// Outbound transport sees only currently visible notices, never the raw
// journal or a separately guessed recipient. Two insertion watermarks avoid
// replaying historical events on device opt-in or administrator re-enable.
export function pushNoticeWatermarks(db){
 return {original:exists(db,journal)?one(db,'SELECT coalesce(max(rowid),0) n FROM lc83_sop_notice').n:0,background:exists(db,'lc822_notification_job')?one(db,'SELECT coalesce(max(notice_ordinal),0) n FROM lc822_notification_job').n:0,domain:domainNoticeWatermark(db),remark:remarkNoticeWatermark(db)};
}
export function pushNoticeCandidates(db,a,device){
 if(!notificationsEnabled()||!a?.personId)return [];
 return visible(db,a,{accept:n=>!n.read_at&&n.ordinal>(n.source==='remark'?(device.remark_after??0):n.source==='background'?device.background_after:n.source==='domain'?(device.domain_after??0):device.original_after)}).map(x=>x.v);
}
const newest=(a,b)=>b.v.occurred_at.localeCompare(a.v.occurred_at)||b.v.id.localeCompare(a.v.id);
const actions=(a,b)=>Number(b.v.overdue)-Number(a.v.overdue)||String(a.v.due_on??'9999-12-31').localeCompare(String(b.v.due_on??'9999-12-31'))||newest(a,b);
export function notificationFeed(db,a,{filter='all',cursor=null,limit=30}={}){
 requireInbox(a);
 must(['all','unread','actions'].includes(filter)&&(cursor===null||isId(cursor))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=50,400,'Неверный фильтр уведомлений');
 const all=visible(db,a),unread=all.filter(x=>!x.v.read_at).length;
 // Events remain in the journal. Only one current actionable card per exact
 // familiarization receipt, including deadline changes and reminders.
 const representatives=new Map();
 for(const x of all.filter(x=>x.v.pending&&x.v.action_receipt)){
  const prev=representatives.get(x.v.action_receipt);
  const primary=v=>v.v.kind==='familiarization_required'?1:0;
  if(!prev||primary(x)>primary(prev)||primary(x)===primary(prev)&&newest(x,prev)<0)representatives.set(x.v.action_receipt,x);
 }
 const actionable=x=>x.v.pending&&(!x.v.action_receipt||representatives.get(x.v.action_receipt)===x);
 const actionCount=all.filter(actionable).length;
 // Rowid is internal append order, not a client-supplied number. A snapshot
 // is the latest currently visible owned event ID. Read-all cannot consume an
 // event appended later, including a same-millisecond event.
 const latest=source=>all.filter(x=>x.n.source===source).reduce((best,x)=>!best||x.n.ordinal>best.n.ordinal?x:best,null)?.v.id??null;
 const original=latest('original'),background=latest('background'),domain=latest('domain'),remark=latest('remark');
 // Per-source insert order, not wall-clock time. Retain the A token format
 // when there are no background reminders and accept older A snapshots.
 const snapshot=remark?'v4.'+[original,background,domain,remark].map(x=>x??'-').join('.'):domain?'v3.'+[original,background,domain].map(x=>x??'-').join('.'):background?'v2.'+(original??'-')+'.'+background:original;
 const selected=all.filter(x=>filter==='all'||filter==='unread'&&!x.v.read_at||filter==='actions'&&actionable(x)).sort(filter==='actions'?actions:newest);
 let start=0;
 if(cursor!==null){const i=selected.findIndex(x=>x.v.id===cursor);must(i>=0,409,'Лента изменилась. Обновите список уведомлений');start=i+1}
 const items=selected.slice(start,start+limit).map(x=>{const {action_receipt,...v}=x.v;return action_receipt&&v.pending&&!actionable(x)?{...v,pending:false,overdue:false,action_history:true}:v});
 return {items,unread,action_count:actionCount,total:selected.length,snapshot,next_cursor:start+limit<selected.length?items.at(-1)?.id??null:null};
}
function notificationFor(db,a,id){
 requireInbox(a);must(isId(id),400,'Неверное уведомление');
 const x=visible(db,a,{id}).find(x=>x.v.id===id);must(x,404,'Действие больше недоступно');return x;
}
export function resolveNotification(db,a,id){
 const x=notificationFor(db,a,id);return {id:x.v.id,read_at:x.v.read_at,route:x.v.route};
}
export function readNotification(db,a,f){
 requireInbox(a);must(exact(f,['id'])&&isId(f.id),400,'Неверное уведомление');
 const x=notificationFor(db,a,f.id);
 if(!x.v.read_at)markRead(db,a,x);
 return {id:x.v.id,read_at:x.v.read_at||a.at,route:x.v.route};
}
function markRead(db,a,x){
 if(x.n.source==='remark')markRemarkRead(db,a,x.v.id);
 else if(x.n.source==='domain')markDomainRead(db,a,x.v.id);
 else if(x.n.source==='background')markBackgroundRead(db,a,x.v.id);
 else{db.run(schema);db.run('INSERT OR IGNORE INTO lc82_notice_read VALUES(?,?,?)',[x.v.id,a.accountId,a.at])}
}
export function readAllNotifications(db,a,f){
 requireInbox(a);must(exact(f,['snapshot'])&&(f.snapshot===null||typeof f.snapshot==='string'&&f.snapshot.length<=152),400,'Неверный снимок ленты');
 if(f.snapshot===null)return {marked:0};
 const parts=f.snapshot.startsWith('v4.')?f.snapshot.split('.').slice(1):f.snapshot.startsWith('v3.')?[...f.snapshot.split('.').slice(1),'-']:f.snapshot.startsWith('v2.')?[...f.snapshot.split('.').slice(1),'-','-']:[f.snapshot,'-','-','-'];
 must(parts.length===4&&parts.every(x=>x==='-'||isId(x))&&parts.some(isId),400,'Неверный снимок ленты');
 const original=parts[0]==='-'?null:exists(db,journal)&&one(db,'SELECT rowid ordinal FROM lc83_sop_notice WHERE id=? AND recipient_account_id=?',[parts[0],a.accountId]);
 const background=parts[1]==='-'?null:backgroundAnchor(db,a,parts[1]);
 const domain=parts[2]==='-'?null:domainNoticeAnchor(db,a,parts[2]);
 const remark=parts[3]==='-'?null:remarkNoticeAnchor(db,a,parts[3]);
 must((parts[0]==='-'||original)&&(parts[1]==='-'||background)&&(parts[2]==='-'||domain)&&(parts[3]==='-'||remark),404,'Снимок ленты недоступен');
 const marks={original,background,domain,remark};
 const batch=visible(db,a).filter(x=>!x.v.read_at&&x.n.ordinal<=(marks[x.n.source]?.ordinal??0));
 for(const x of batch)markRead(db,a,x);
 return {marked:batch.length};
}
export function checkNotificationIntegrity(db){
 if(!exists(db,readTable))return;
 must(exists(db,journal)&&!one(db,'SELECT r.notice_id FROM lc82_notice_read r LEFT JOIN lc83_sop_notice n ON n.id=r.notice_id WHERE n.id IS NULL OR n.recipient_account_id<>r.account_id OR r.read_at<n.occurred_at LIMIT 1'),503,'Нарушена целостность прочтения уведомлений');
}
