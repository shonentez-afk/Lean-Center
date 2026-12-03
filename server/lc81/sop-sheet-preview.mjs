// The same SOP sheet as the pinned Stage43 constructor. Keep its rendering
// and artwork, but never start the editor, autosave, AI, XLSX or FRV.
import fs from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
const file=new URL('../../baselines/sop-stage43/releases/stage43-sop-print-formats-20261125.html',import.meta.url);
let original;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const json=v=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
function extract(){
 const bytes=fs.readFileSync(file),sha=createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex');
 if(sha!=='5e35036ce243fed74ea018ac8eaf5f6c4a3c3e45')throw Error('Stage43 preview source changed');
 const html=bytes.toString('utf8');
 const block=(first,last)=>{const a=html.indexOf(first),b=html.indexOf(last,a+first.length);if(a<0||b<a)throw Error('Stage43 preview extraction: '+first);return html.slice(a,b).trim()};
 const line=key=>block(key,'\n');
 const drawing=block('function renderPreview(){','function renderFrvPreview(){')
  .replace('htmlFieldToState();recalcTotalTime();','')
  .replace(';renderFrvPreview();',';');
 if(drawing.includes('renderFrvPreview')||drawing.includes('htmlFieldToState'))throw Error('Unsafe Stage43 sheet adapter');
 const rawIcons=html.match(/<script[^>]+id="sop-local-iso-icons"[^>]*>([\s\S]*?)<\/script>/)?.[1];
 if(!rawIcons)throw Error('Stage43 icon data not found');
 const css=block('.sop-preview{','.photo-hint{');
 return {css,icons:JSON.parse(rawIcons),drawing,code:[line('const DISCLAIMER='),line('const ISO_ICON_PLACEHOLDER='),line('function escapeHtml('),line('function textLines('),line('function clamp(v,min,max)'),line('function makeLogo('),block('function formatDuration(','function formatHMS('),block('function isoIconUrl(','function makeLogo(')].join('\n')};
}
function fromSop(raw,label){
 const c=Object.hasOwn(raw,'constructor')?raw.constructor:{},m=c.meta||{};
 const take=(x,n=12000)=>typeof x==='string'?x.slice(0,n):'';
 const meta=Object.fromEntries(['branch','operation','sopNumber','date','approverPost','approverName','workplace','executor','safety','tools','material'].map(k=>[k,take(m[k])]));
 if(label.code)meta.sopNumber=label.code;
 const steps=(c.steps||[]).map(s=>{
  const a=s.hasPhoto?raw.photoAssets?.[String(s.id)]:null,img=a?.rendered||a?.original;
  return {action:take(s.action),keyMoments:(s.keyMoments||[]).map(x=>take(x)),reason:take(s.reason),durationSeconds:Number(s.durationSeconds)||0,
   imageData:typeof img==='string'&&/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(img)?img:''};
 });
 return {meta,steps,totalTimeSeconds:steps.reduce((n,x)=>n+x.durationSeconds,0),responsibles:(Array.isArray(c.responsibles)?c.responsibles:[]).slice(0,20).map(x=>take(x,240)),
  agreedList:(Array.isArray(c.agreedList)?c.agreedList:[]).slice(0,10).map(x=>({post:take(x?.post,240),name:take(x?.name,240)})),
  safetyIconIds:(Array.isArray(c.safetyIconIds)?c.safetyIconIds:[]).filter(x=>typeof x==='string'&&/^[MPWE][0-9]{3}$/.test(x)).slice(0,40)};
}
export function sopSheetHtml(raw,label,notice='Только просмотр',embedded=false){
 original??=extract();const state=fromSop(raw,label),nonce=randomBytes(18).toString('base64');
 const icons=Object.fromEntries(state.safetyIconIds.flatMap(id=>Object.hasOwn(original.icons,id)?[[id,original.icons[id]]]:[]));
 const title=[label.code,label.title,'Редакция '+label.version_no].filter(Boolean).join(' · ');
 const code=`const $=id=>document.getElementById(id);let _logo=null;
 const state=JSON.parse($('sheet-state').textContent);const ISO_ICON_LOCAL_SVGS=JSON.parse($('sheet-icons').textContent),ISO_ICON_LOCAL_URLS=new Map();
 ${original.code}
 ${original.drawing}
 renderPreview();
 function resizeSheet(){
  const viewport=$('viewport'),root=$('previewContainer'),sheet=root.firstElementChild;
  if(!sheet){if(${embedded})parent.postMessage({kind:'lc-sop-sheet-size',height:Math.ceil(document.body.scrollHeight+3)},'*');return;}
  const full=$('fit')?.getAttribute('aria-pressed')==='false';
  const w=Math.max(1100,viewport.clientWidth-4);
  root.style.width=w+'px';
  const scale=full?1:Math.min(1,(viewport.clientWidth-4)/w);
  sheet.style.transform='scale('+scale+')';sheet.style.transformOrigin='top left';
  root.style.height=Math.ceil(sheet.getBoundingClientRect().height+5)+'px';
  viewport.style.overflowX=full?'auto':'hidden';
  if(${embedded})parent.postMessage({kind:'lc-sop-sheet-size',height:Math.ceil(document.body.scrollHeight+3)},'*');
 }
 if($('fit'))$('fit').onclick=()=>{$('fit').setAttribute('aria-pressed','true');resizeSheet()};
 if($('full'))$('full').onclick=()=>{$('fit').setAttribute('aria-pressed','false');resizeSheet()};
 window.addEventListener('resize',resizeSheet);window.addEventListener('load',resizeSheet);resizeSheet();`;
 if(/<\/script/i.test(code))throw Error('Stage43 sheet script delimiter');
 const html=`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Предпросмотр СОП</title>
 <style>body{margin:0;background:#f4f6f9;color:#202b3c;font:14px/1.35 system-ui}.bar{position:sticky;top:0;z-index:2;background:#fff;border-bottom:1px solid #dfe5ec;padding:9px 12px}.bar h1{font-size:16px;margin:0 0 4px}.bar p{margin:0 0 6px}.bar button{font:inherit;min-height:36px;margin-inline-end:6px;border:1px solid #d8e0ec;border-radius:6px;background:white;padding:4px 10px;color:inherit}#viewport{overflow:auto}#previewContainer{margin:2px;box-sizing:border-box}${original.css}</style>
 <header class="bar"><h1>Предпросмотр СОП</h1><p>${esc(title)}</p><p>${esc(notice)}</p>${embedded?'':'<button id="fit" type="button" aria-pressed="true">По ширине</button><button id="full" type="button">100 %</button>'}</header>
 <main id="viewport" aria-label="Лист СОП"><div id="previewContainer"></div></main>
 <script type="application/json" id="sheet-state">${json(state)}</script><script type="application/json" id="sheet-icons">${json(icons)}</script>
 <script nonce="${nonce}">${code}</script></html>`;
 return {bytes:Buffer.from(html),csp:`sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'`};
}
