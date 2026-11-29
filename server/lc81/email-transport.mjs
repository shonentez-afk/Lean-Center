// Narrow SMTP submission: certificate-verified TLS, a single recipient,
// fixed UTF-8 message, no browser secrets, plaintext authentication or redirects.
import net from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import {createHmac} from 'node:crypto';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const dns=s=>typeof s==='string'&&s.length<=253&&s.split('.').length>=2&&s.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(x))&&!net.isIP(s);
export function normalizeEmail(v){
 if(typeof v!=='string'||v.length>254||v!==v.trim())return null;
 const parts=v.split('@');if(parts.length!==2)return null;const [local,domain]=parts;
 if(local.length>64||!local||!dns(domain)||!/^[a-z0-9_+!#$%&'*/=?^{}|~-]+(?:\.[a-z0-9_+!#$%&'*/=?^{}|~-]+)*$/i.test(local))return null;
 return local+'@'+domain.toLowerCase();
}
export const emailDomain=v=>normalizeEmail(v)?.split('@')[1]??null;
export const recipientAllowed=(p,v)=>!!p&&p.recipient_domains.includes(emailDomain(v));
const printable=(s,max)=>typeof s==='string'&&s.length>0&&Buffer.byteLength(s)<=max&&!/[\x00-\x1f\x7f]/.test(s);
export function loadEmailConfig(env,origin,dataDir){
 const flag=env.LC82_EMAIL_ENABLED;if(flag!==undefined&&!['0','1'].includes(flag))throw Error('EMAIL_SETTING_INVALID');
 if(flag!=='1'||env.LC81_SCHEDULER_DISABLED==='1')return null;
 const u=new URL(origin);
 if(u.protocol!=='https:'||u.origin!==origin||!dns(u.hostname)||env.LC82_EMAIL_ORIGIN!==origin||env.LC82_EMAIL_DATA_DIR!==path.resolve(dataDir)||env.LC82_INBOX_ENABLED==='0'||env.LC82_BACKGROUND_ENABLED==='0'||!/^[a-f0-9]{64}$/.test(env.LC82_EMAIL_INSTANCE||''))throw Error('EMAIL_DEPLOYMENT_INVALID');
 let list;try{list=JSON.parse(env.LC82_EMAIL_PROFILES)}catch{throw Error('EMAIL_PROFILES_INVALID')}
 if(!Array.isArray(list)||list.length<1||list.length>8)throw Error('EMAIL_PROFILES_INVALID');
 const ids=new Set(),profiles=list.map(p=>{
  if(!exact(p,['id','host','port','security','from','auth','username','password','recipient_domains'])||typeof p.id!=='string'||!/^[a-z0-9_-]{1,32}$/.test(p.id)||ids.has(p.id)||!dns(p.host)||!Number.isInteger(p.port)||p.port<1||p.port>65535||!['tls','starttls'].includes(p.security)||!normalizeEmail(p.from)||!['none','plain','login'].includes(p.auth)||!(p.auth==='none'?p.username===null&&p.password===null:printable(p.username,512)&&printable(p.password,4096))||!Array.isArray(p.recipient_domains)||!p.recipient_domains.length||p.recipient_domains.length>50||p.recipient_domains.some(d=>!dns(d)||d!==d.toLowerCase())||new Set(p.recipient_domains).size!==p.recipient_domains.length)throw Error('EMAIL_PROFILE_INVALID');
  ids.add(p.id);
  const binding=createHmac('sha256',env.LC82_EMAIL_INSTANCE).update(JSON.stringify([origin,path.resolve(dataDir),p])).digest('hex');
  return Object.freeze({...p,from:normalizeEmail(p.from),recipient_domains:Object.freeze([...p.recipient_domains]),binding});
 });
 return Object.freeze({origin,profiles:Object.freeze(profiles)});
}
export const publicEmailProfiles=config=>(config?.profiles??[]).map(({id,host,port,security,from,auth,recipient_domains})=>({id,host,port,security,from,auth,recipient_domains}));
const labels={approval:'Согласование СОП',familiarization:'Ознакомление с СОП',training:'Обучение TWI',sop_review:'Актуализация СОП',audit:'Аудиты и оценки',task:'Мероприятия',credential:'Документы наставников',admission:'Допуски к работе',information:'Уведомление'};
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const encoded=s=>Buffer.from(s,'utf8').toString('base64');
export function composeEmail(profile,{id,recipient,notice_id,category,origin,created_at}){
 if(!uuid(id)||!recipientAllowed(profile,recipient)||!normalizeEmail(profile.from)||!Number.isFinite(Date.parse(created_at))||!(notice_id===null||uuid(notice_id)))throw Error('EMAIL_MESSAGE_INVALID');
 const u=new URL(origin);if(u.protocol!=='https:'||u.origin!==origin)throw Error('EMAIL_LINK_INVALID');
 if(notice_id)u.hash='lc82-notice='+notice_id;
 const title=notice_id?(labels[category]||labels.information):'Проверка почтового подключения';
 const body=notice_id?'В Lean Center появилось уведомление: '+title+'.\r\nОткройте портал и войдите под своей учётной записью для просмотра:\r\n'+u.href+'\r\n\r\nАвтоматическое уведомление. Ответ не требуется.':'Проверка почтового подключения Lean Center.\r\n'+u.href+'\r\nЭто тестовое сообщение, не рабочее поручение.';
 return ['From: Lean Center <'+profile.from+'>','To: <'+recipient+'>','Date: '+new Date(created_at).toUTCString(),'Message-ID: <'+id+'@'+emailDomain(profile.from)+'>','Subject: =?UTF-8?B?'+encoded('Lean Center: '+title)+'?=','MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',encoded(body).match(/.{1,76}/g).join('\r\n'),''].join('\r\n');
}
function failure(code){const e=new Error('SMTP_PROTOCOL');e.smtp=code;return e}
function wire(socket){
 let buffer='',lines=[],wait=null,broken=false;
 const abort=()=>{broken=true;if(wait){const w=wait;wait=null;w.reject(Error('SMTP_CONNECTION'))}};
 const data=chunk=>{
  if(broken)return;buffer+=chunk.toString('latin1');
  if(buffer.length>65536){socket.destroy();abort();return}
  let i;while((i=buffer.indexOf('\r\n'))>=0){
   const line=buffer.slice(0,i);buffer=buffer.slice(i+2);
   if(line.length>4096||lines.length>=128){socket.destroy();abort();return}
   if(wait){const w=wait;wait=null;w.resolve(line)}else lines.push(line);
  }
 };
 socket.on('data',data);socket.on('error',abort);socket.on('close',abort);
 const line=()=>lines.length?Promise.resolve(lines.shift()):broken?Promise.reject(Error('SMTP_CONNECTION')):new Promise((resolve,reject)=>{wait={resolve,reject}});
 const reply=async()=>{
  let code=null,parts=[];
  for(let n=0;n<100;n++){
   const m=/^([2-5]\d\d)(?:([- ])(.*))?$/.exec(await line());
   if(!m||code!==null&&code!==Number(m[1]))throw Error('SMTP_PROTOCOL');
   code=Number(m[1]);parts.push(m[3]||'');if(m[2]!=='-')return {code,parts};
  }
  throw Error('SMTP_REPLY_LIMIT');
 };
 return {reply,command:async s=>{if(/[\r\n]/.test(s)||Buffer.byteLength(s)>8192)throw Error('SMTP_COMMAND_INVALID');socket.write(s+'\r\n');return reply()},detach(){if(buffer||lines.length||wait||broken)throw Error('SMTP_UPGRADE_INVALID');socket.removeListener('data',data);socket.removeListener('error',abort);socket.removeListener('close',abort)}};
}
function connected(socket,event){
 return new Promise((resolve,reject)=>{
  const error=()=>{cleanup();reject(Error('SMTP_CONNECT'))},ok=()=>{cleanup();resolve()};
  const cleanup=()=>{socket.removeListener(event,ok);socket.removeListener('error',error);socket.removeListener('close',error)};
  socket.once(event,ok);socket.once('error',error);socket.once('close',error);
 });
}
const expect=(r,codes)=>{if(!codes.includes(r.code))throw failure(r.code);return r};
const supports=(r,k)=>r.parts.some(s=>s.toUpperCase().split(/\s+/)[0]===k);
const auths=r=>r.parts.flatMap(s=>{const m=/^AUTH(?:=|\s+)(.*)$/i.exec(s);return m?m[1].toUpperCase().split(/\s+/):[]});
export async function sendSmtp(profile,message,{beforeEnvelope=()=>true,beforeData=()=>true,ca=undefined}={}){
 const mime=composeEmail(profile,message);
 let socket=null,dataStarted=false;
 const deadline=setTimeout(()=>socket?.destroy(),30000);
 const arm=s=>{socket=s;s.setTimeout(8000,()=>s.destroy());return s};
 const secure=existing=>arm(tls.connect({...(existing?{socket:existing}:{host:profile.host,port:profile.port}),servername:profile.host,minVersion:'TLSv1.2',rejectUnauthorized:true,...(ca?{ca}:{})}));
 const hello='EHLO '+emailDomain(profile.from);
 try{
  if(!beforeEnvelope())return {status:'cancelled',code:'access_changed'};
  if(profile.security==='tls'){socket=secure(null);await connected(socket,'secureConnect')}
  else{socket=arm(net.connect({host:profile.host,port:profile.port}));await connected(socket,'connect')}
  let s=wire(socket);expect(await s.reply(),[220]);let ehlo=expect(await s.command(hello),[250]);
  if(profile.security==='starttls'){
   if(!supports(ehlo,'STARTTLS'))return {status:'failed',code:'tls_required'};
   expect(await s.command('STARTTLS'),[220]);const plain=socket;s.detach();socket=secure(plain);await connected(socket,'secureConnect');
   s=wire(socket);ehlo=expect(await s.command(hello),[250]);
  }
  if(!socket.encrypted||!socket.authorized)return {status:'failed',code:'tls_required'};
  if(profile.auth==='plain'){
   if(!auths(ehlo).includes('PLAIN'))return {status:'failed',code:'auth_unavailable'};
   const token=encoded('\0'+profile.username+'\0'+profile.password),r=await s.command('AUTH PLAIN '+token);
   expect(r.code===334?await s.command(token):r,[235]);
  }else if(profile.auth==='login'){
   if(!auths(ehlo).includes('LOGIN'))return {status:'failed',code:'auth_unavailable'};
   expect(await s.command('AUTH LOGIN'),[334]);expect(await s.command(encoded(profile.username)),[334]);expect(await s.command(encoded(profile.password)),[235]);
  }
  if(!beforeEnvelope())return {status:'cancelled',code:'access_changed'};
  expect(await s.command('MAIL FROM:<'+profile.from+'>'),[250]);expect(await s.command('RCPT TO:<'+message.recipient+'>'),[250,251]);
  if(!beforeData())return {status:'cancelled',code:'access_changed'};
  expect(await s.command('DATA'),[354]);
  if(!beforeData())return {status:'cancelled',code:'access_changed'};
  dataStarted=true;socket.write(mime+'.\r\n');expect(await s.reply(),[250]);
  return {status:'accepted',code:'smtp_accepted'};
 }catch(e){
  const n=e?.smtp;
  if(Number.isInteger(n)&&n>=400&&n<500)return {status:'retry',code:'smtp_temporary'};
  if(Number.isInteger(n)&&n>=500&&n<600)return {status:'failed',code:'smtp_permanent'};
  return dataStarted?{status:'uncertain',code:'smtp_unconfirmed'}:{status:'retry',code:'smtp_connection'};
 }finally{clearTimeout(deadline);socket?.destroy()}
}
