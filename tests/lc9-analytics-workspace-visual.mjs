/* Visual fixture only. Serves the actual portal stylesheet and center UI;
   supplies generated, non-sensitive API examples. Not an authorization test. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {chromium} from 'playwright';
import {PUBLIC_FILES} from '../server/lc81/public-files.mjs';
import {periodAnalytics} from '../server/lc81/lc9-period-analytics.mjs';
const dir=path.resolve(process.argv[2]||'/tmp/lc9-analytics-visual');await fs.mkdir(dir,{recursive:true});
const units=[['mechanical','Отдел главного механика'],['electrical','Отдел главного энергетика'],['electronics','Отдел главного электронщика']].map(([id,name])=>({id,name}));
const scope={unit_ids:units.map(u=>u.id),units,label:'Служба главного инженера'};
const rows=(type,counts)=>counts.flatMap((n,i)=>Array.from({length:n},(_,j)=>{
 const month=String(i+9).padStart(2,'0'),unit=units[j%3],d='2026-'+month+'-'+String(j+2).padStart(2,'0');
 return {key:type+i+'-'+j,unit_id:unit.id,unit:unit.name,date:d,plan_on:d,fact_on:j%4?(j%3?d:d.replace(/\d\d$/,'16')):null,status:'fact',
 label:(type==='training'?['Замена фильтрующего элемента','Контроль подачи смазки','Проверка датчика положения'][j%3]:type==='audit'?'Наблюдение за занятием ':'Пересмотр рабочего стандарта ')+(j+1),detail:'Учебный пример',route:{type:'training',id:type+i+'-'+j}};
}));
const pair=[{key:'plan',label:'План по дате',field:'plan_on'},{key:'fact',label:'Факт проведения',field:'fact_on'}];
const specs=[
 {id:'training',title:'Обучение: план и проведение',basis:'План по дате занятия или сроку. Факт по дате проведения, в том числе занятий из другого месяца.',metrics:pair,items:rows('training',[12,16,19])},
 {id:'audit',title:'Аудит первого уровня: план и факт',basis:'Назначения и завершённые наблюдения за период.',metrics:[{...pair[0],label:'Назначено'},{...pair[1],label:'Завершено'}],items:rows('audit',[7,11,8])},
 {id:'sop_review_dates',title:'Сроки пересмотра СОП',basis:'Сроки действующих редакций; не факт выполнения пересмотра.',metrics:[{key:'plan',label:'Пересмотр назначен',field:'date'}],items:rows('sop',[4,7,5])}
];
const option={day:'2026-12-08',all:true,default_unit:'',units,profile_scope:{grant_id:'demo',label:scope.label,unit_ids:scope.unit_ids}};
const ops=[{id:'skill_coverage',group:'Оценки компетенций',label:'Подтверждённое покрытие требований',availability:'available',value:38,denominator:48,basis:'current'}];
const browserCode=`
import {createCenterUI} from '/center-ui.js';
const api=async p=>{const r=await fetch('/fixture/'+p);if(!r.ok)throw Error('Fixture HTTP '+r.status);return r.json()};
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n};
const button=(text,fn,cls)=>{const n=el('button',text,cls);n.type='button';n.onclick=()=>fn();return n};
const panel=(title,...nodes)=>{const n=el('section',null,'panel');n.append(el('h2',title),...nodes);return n};
const input=(key,title,type)=>{const n=el('label',title,'field'),i=el('input');i.name=key;i.type=type;n.append(i);return n};
const select=(key,title,options)=>{const n=el('label',title,'field'),i=el('select');i.name=key;for(const [v,t] of options){const o=el('option',t);o.value=v;i.append(o)}n.append(i);return n};
const table=(heads,rows)=>{const wrap=el('div',null,'tablewrap lc81-rows lc81-action-table'),t=el('table'),h=el('thead'),r=el('tr'),b=el('tbody');h.append(r);for(const x of heads)r.append(el('th',x));for(const row of rows){const tr=el('tr');row.forEach((v,i)=>{const td=el('td');td.dataset.label=heads[i];td.append(v??'—');tr.append(td)});b.append(tr)}t.append(h,b);wrap.append(t);return wrap};
const ui=createCenterUI({api,run:fn=>fn(),note:()=>{},el,button,panel,input,select,table,discard:()=>true,nativeLinks:()=>true,assistant:()=>el('span'),openLinked:async(host,r)=>{host.append(panel('Исходная запись',el('p',r.id)));return true}});
const shell=document.querySelector('#shell');shell.classList.remove('lc81-logged-out');
const nav=document.querySelector('#nav');nav.hidden=false;for(const x of ['Дашборд TWI','Мой план','Календарь','Инструкторы','Сотрудники','Подразделения','Матрицы компетенций','Аудит первого уровня','Каталог СОП','Задачи','Аналитика'])nav.append(el('p',x,x==='Аналитика'?'visual-active':''));
document.querySelector('#login-panel').hidden=true;document.querySelector('#workspace').hidden=false;document.querySelector('#menu').hidden=false;document.querySelector('#identity').textContent='Внутренний тренер · учебный пример';
document.querySelector('#content').append(await ui.report('analytics.read'));
`;
const template=(await fs.readFile(new URL('../server/lc81/portal.html',import.meta.url),'utf8')).replace('<script type="module" src="/portal.js"></script>','<script type="module" src="/fixture-ui.js"></script><style>#nav p{padding:8px 12px;margin:2px 6px;font-size:14px}.visual-active{background:#ce101b;color:#fff;font-weight:700;border-radius:4px}</style>');
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1');
 const send=(type,value)=>{res.setHeader('content-type',type);res.end(value)};
 if(u.pathname==='/')return send('text/html; charset=utf-8',template);
 if(u.pathname==='/fixture-ui.js')return send('text/javascript; charset=utf-8',browserCode);
 if(u.pathname.startsWith('/fixture/')){
  const f={from:u.searchParams.get('from')||'2026-09-01',to:u.searchParams.get('to')||'2026-11-30'},m=periodAnalytics(specs,scope,f);
  const x={
   '/fixture/center/options':option,'/fixture/center/view':{day:option.day,metrics:ops,annual:null,audit_insights:{availability:'available',groups:[]}},
   '/fixture/center/role-view':{period_analytics:m.view}
  }[u.pathname];
  if(x)return send('application/json',JSON.stringify(x));
  const section=m.sections.find(x=>x.id===u.searchParams.get('section'));
  if(section){const offset=Number(u.searchParams.get('offset'))||0;return send('application/json',JSON.stringify({title:section.title,basis:section.basis,total:section.items.length,limit:10,items:section.items.slice(offset,offset+10)}))}
  res.statusCode=404;return res.end();
 }
 const asset=PUBLIC_FILES.find(x=>x[0]===u.pathname);
 if(!asset){res.statusCode=404;return res.end()}
 send(asset[2],await fs.readFile(new URL('../server/lc81/'+asset[1],import.meta.url)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch();
try{
 for(const width of [1440,1024,390,320]){
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>{errors.push(String(e));console.error(e)});page.on('response',r=>{if(r.status()>=400)console.error(r.status(),new URL(r.url()).pathname)});page.setDefaultTimeout(7500);
  await page.goto('http://127.0.0.1:'+server.address().port);
  const view=page.locator('[data-lc9-analysis-workspace]');await view.waitFor();
  assert.equal(await view.locator('[data-topic]').count(),5);
  assert.match(await view.innerText(),/01\.09\.2026 — 30\.11\.2026/);
  if([1440,390].includes(width))await page.screenshot({path:path.join(dir,'overview-'+width+'.png')});
  for(const name of ['training','audit','sop','skills']){
   await view.locator('[data-topic='+name+']').click();assert(!(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)),name+' document overflow at '+width);
   if([1440,390].includes(width))await page.screenshot({path:path.join(dir,name+'-'+width+'.png')});
  }
  await view.locator('[data-topic=training]').click();
  const bar=view.locator('.lc9-analysis-month-bars [data-count="19"]');const id=await bar.getAttribute('data-period-evidence');
  const req=page.waitForResponse(r=>new URL(r.url()).searchParams.get('section')===id);await bar.click();
  const evidence=await (await req).json();assert.equal(evidence.total,19);assert(evidence.items.every(x=>x.date.startsWith('2026-11')));
  const proof=page.locator('[data-period-evidence-list]');assert.match(await proof.innerText(),/Записей: 19/);
  await proof.getByRole('button',{name:'Открыть обучение'}).first().click();await page.getByText('Исходная запись',{exact:true}).waitFor();await page.getByRole('button',{name:'Вернуться к исходным записям'}).click();await proof.waitFor();
  assert.equal(await bar.getAttribute('aria-pressed'),'true');
  if([1440,390].includes(width))await proof.screenshot({path:path.join(dir,'records-'+width+'.png')});
  await view.locator('[data-topic=audit]').click();assert.equal(await proof.count(),0);assert.deepEqual(errors,[]);await page.close();
  console.log('LC9_ANALYTICS_VISUAL_OK',width);
 }
}finally{await browser.close();await new Promise(r=>server.close(r))}
