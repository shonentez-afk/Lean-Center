// Stable document link, not an authorization or a revision snapshot.
// No data is sent to a QR service. The same document ID + configured
// HTTPS origin always produces the same QR symbol across revisions.
import {rows,isId} from '../../src/core/primitives.js';
import {PilotError} from '../lc74-store.mjs';
import qrcode from './vendor/qrcode.mjs';

export const QR_UNAVAILABLE='Действующий СОП недоступен. Проверьте ссылку или обратитесь к ответственному.';
const unavailable=()=>new PilotError(404,QR_UNAVAILABLE);
export function currentSopRevision(db,access,documentId){
 if(!isId(documentId))throw unavailable();
 const matches=rows(db,"SELECT r.id FROM document_revision r JOIN document d ON d.id=r.document_id JOIN operation o ON o.id=d.operation_id WHERE d.id=? AND d.kind='sop' AND d.archived=0 AND o.archived=0 AND r.state='effective' LIMIT 2",[documentId]);
 if(matches.length!==1)throw unavailable();
 const view=access.read('sop.read_effective',matches[0].id);
 if(!view||view.data.document_id!==documentId||view.data.revision_id!==matches[0].id||view.data.state!=='effective')throw unavailable();
 return view.data;
}
function stableQrLink(origin,id,kind){
 if(!isId(id))throw unavailable();
 let u;try{u=new URL(origin)}catch{throw new PilotError(503,'QR: не настроен адрес портала')}
 if(u.protocol!=='https:'||u.origin!==origin||origin.length>320)throw new PilotError(503,'QR: требуется постоянный HTTPS-адрес портала');
 u.hash=kind+'='+id;
 return u.href;
}
export const sopQrLink=(origin,documentId)=>stableQrLink(origin,documentId,'lc-sop');
export const workplaceQrLink=(origin,workplaceId)=>stableQrLink(origin,workplaceId,'lc-workplace');
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const clean=s=>Array.from(String(s).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim());
export function sopQrSvg(origin,documentId,code=null){return qrSvg(sopQrLink(origin,documentId),code,null)}
export function workplaceQrSvg(origin,workplaceId,workplace=null){return qrSvg(workplaceQrLink(origin,workplaceId),workplace?.code??null,workplace)}
function qrSvg(link,code,workplace){
 const qr=qrcode(0,'Q');qr.addData(link,'Byte');qr.make();
 const count=qr.getModuleCount(),side=count+8,header=code===null?0:8,footer=code===null?0:workplace?17:9,high=side+header+footer;
 let d='';
 for(let y=0;y<count;y++)for(let x=0;x<count;x++){
  if(!qr.isDark(y,x))continue;
  const start=x;while(x+1<count&&qr.isDark(y,x+1))x++;
  const length=x-start+1;d+='M'+(start+4)+' '+(y+4+header)+'h'+length+'v1h-'+length+'z';
 }
 // Four-module white quiet zone on every side of the symbol. Text sits
 // outside it; no colored modules, logos, external assets or active SVG.
 const label=code===null?[]:clean(code),short=label.length>32?label.slice(0,29).join('')+'…':label.join('');
 const size=Math.min(3.2,(side-4)/Math.max(1,Array.from(short).length*.78));
 const line=(s,y)=>{const a=clean(s),t=a.length>36?a.slice(0,33).join('')+'…':a.join(''),font=Math.min(2.65,(side-4)/Math.max(1,Array.from(t).length*.78));return '<text x="'+side/2+'" y="'+y+'" font-size="'+font+'">'+escape(t)+'</text>'};
 const heading=workplace?'СОП рабочего места':'Действующий СОП',aria=workplace?'QR-код рабочего места':'QR-код действующего СОП';
 return '<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="'+(60*high/side).toFixed(2)+'mm" viewBox="0 0 '+side+' '+high+'" role="img" aria-label="'+aria+'"><title>'+aria+'</title><rect width="'+side+'" height="'+high+'" fill="#fff"/>'+(code===null?'':'<g fill="#111" font-family="Arial, sans-serif" text-anchor="middle"><text x="'+side/2+'" y="4.3" font-size="3.1" font-weight="bold">Lean Center · TWI</text><text x="'+side/2+'" y="7.5" font-size="2.25">'+heading+'</text><text x="'+side/2+'" y="'+(header+side+3)+'" font-size="'+size+'" font-weight="bold">'+escape(short)+'</text>'+(workplace?line(workplace.name,header+side+7)+line(workplace.unit.name,header+side+11):'')+'<text x="'+side/2+'" y="'+(header+side+(workplace?15:7))+'" font-size="2.1">Сканируйте · войдите в систему</text></g>')+'<path d="'+d+'" fill="#000" shape-rendering="crispEdges"/></svg>';
}
