// Fast browser guard before the expensive annual replay. Synthetic values,
// the shipped portal shell and real CSS, with the native table DOM contract.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const css=(await Promise.all(['src/ui/styles.css','src/ui/cloud-pilot.css','server/lc81/portal.css'].map(read))).join('\n');
const shell=(await read('server/lc81/portal.html')).split('<body>')[1].split('</body>')[0].replace(' lc81-logged-out','').replace('id="workspace" hidden','id="workspace"').replace('id="nav" aria-label="Навигация" hidden','id="nav" aria-label="Навигация"').replace('id="login-panel" class="panel"','id="login-panel" class="panel" hidden');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function table(headers,values,wide=false){
 const action=values.includes(null),kind=wide?'lc81-wide-table':action?'lc81-action-table':'lc81-readonly-table';
 return '<div class="tablewrap lc81-rows '+kind+'" role="region" tabindex="0"><table><thead><tr>'+headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody><tr>'+values.map((x,i)=>'<td data-label="'+esc(headers[i])+'"'+(x===null?' class="lc81-action-cell"':'')+'>'+(x===null?'<button type="button">Открыть источник</button>':'<span>'+esc(x)+'</span>')+'</td>').join('')+'</tr></tbody></table></div>';
}
const coverageHeaders=['Навык / смена','Подразделение','Минимум','Уровень подтверждён','С допуском','Без оценки','Недостача','Квалификационный резерв','Источник'];
const coverageValues=['ДЕМО-СОП-023 · Сверка макета изделия · Смена А','Производственный цех',3,3,2,9,1,0,null];
const summaryHeaders=['Смена','Подразделение','Основание','В листе','Целей','Достигнуто','Дефицит','Без оценки','Конфликт','Н/П','Источник'];
const summaryValues=['Смена А','Производственный цех','Утверждённый лист · v1',12,2,0,1,1,0,0,null];
const detail=table(['Сотрудник','Компетенция','Факт','Цель / требование','Допуск','Состояние','Основание'],['Сотрудник контрольной смены','Длинное название операции',2,3,'Действующий допуск','Есть дефицит','Утверждённый лист'],true);
const shiftDetail=(count=7,rows=1,long=false)=>{
 const title=i=>'Длинное название операции '+i+(long?' · '+('Дополнительное название операции '.repeat(4)):'');
 const one=table(['Сотрудник','Должность',...Array.from({length:count},(_,i)=>title(i))],['Иванов Александр Александрович','Оператор',...Array(count).fill(long?'2 / 3 · дефицит · допуск не подтверждён':'2 / 3')],true)
  .replace('lc81-wide-table','lc81-wide-table lc9-shift-worksheet').replace('role="region"','style="--lc9-shift-columns:'+(count+1)+'" role="region"');
 return one.replace(/(<tbody>)(<tr>.*?<\/tr>)(<\/tbody>)/,(_,a,b,c)=>a+b.repeat(rows)+c);
};
const role=content=>'<div class="exec-dash compact-dash lc9-ux-dash" data-scoped-work-view="shifts"><section class="exec-hero"><h2>Закреплённые смены</h2></section><div><section class="lc9-ux-dashboard-content"><div class="compact-bottom"><section class="dash-panel"><div class="dash-panel-head"><h2>Квалификационное покрытие и резерв</h2><p>Только зарегистрированные минимумы покрытия для точной смены.</p></div><div class="dash-track">1</div></section><button class="primary">Управление подчинёнными и замещением</button></div><div>'+content+'</div><div></div></section></div></div>';
const cases=[
 ['coverage',role('<section class="panel" data-scoped-competency-summary="shift_coverage">'+table(coverageHeaders,coverageValues)+'</section>')],
 ['summary',role('<section class="panel" data-scoped-competency-summary="shift_matrix_summary">'+table(summaryHeaders,summaryValues)+'</section>')],
 ['detail',role('<section class="panel" data-scoped-competency-evidence="shift_matrix:demo">'+detail+'</section>')],
 ['shift','<div class="lc9-ux-dash exec-dash compact-dash" data-ux-shift data-scoped-work-view="matrix"><section class="panel"><div data-shift-matrix-basis="monthly">Цели: 2</div>'+shiftDetail()+'<section class="panel" data-shift-coverage>'+table(coverageHeaders.slice(0,-1),coverageValues.slice(0,-1))+'</section></section></div>']
];
for(const count of [1,25])cases.push(['shift-stress-'+count,'<div class="lc9-ux-dash exec-dash compact-dash" data-ux-shift data-scoped-work-view="matrix"><section class="panel"><div data-shift-matrix-basis="monthly">Цели: 2</div>'+shiftDetail(count,30,true)+'</section></div>']);
const browser=await chromium.launch({headless:true,...(process.env.LC9_LAYOUT_CHROMIUM?{executablePath:process.env.LC9_LAYOUT_CHROMIUM}:{}),args:['--no-sandbox']});
try{
 for(const [name,markup] of cases)for(const width of [1440,1024,390,320]){
  const page=await browser.newPage({viewport:{width,height:900}});
  try{
   await page.setContent('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style>'+shell.replace('<div id="content"></div>','<div id="content">'+markup+'</div>'));
   const result=await page.evaluate(()=>({document:document.documentElement.scrollWidth,viewport:innerWidth,tables:[...document.querySelectorAll('#content .tablewrap')].map(w=>{const row=w.querySelector('tbody tr');return {client:w.clientWidth,scroll:w.scrollWidth,wide:w.classList.contains('lc81-wide-table'),mode:getComputedStyle(row).display,labels:[...row.cells].every(c=>c.dataset.label&&c.getBoundingClientRect().width>0),overflow:getComputedStyle(w).overflowX}})}));
   assert(result.document<=width+2,name+' '+width+' '+JSON.stringify(result));
   for(const r of result.tables){
    assert(r.labels,name+' labels '+width);
    if(r.wide){assert(['auto','scroll'].includes(r.overflow));if(width<=390)assert(r.scroll>r.client,'wide table must retain internal scrolling')}
    else if(width<=1024){assert.equal(r.mode,'grid');assert(r.scroll<=r.client+2,name+' internal summary overflow '+width)}
   }
   if(name.startsWith('shift')){
    const geometry=await page.locator('.lc9-shift-worksheet').evaluate(w=>{
     const row=w.querySelector('tbody tr'),first=row.cells[0],last=row.cells[row.cells.length-1],left=first.getBoundingClientRect().left,header=w.querySelector('thead th'),top=header.getBoundingClientRect().top;
     w.scrollLeft=w.scrollWidth;const end=w.getBoundingClientRect(),r=last.getBoundingClientRect();
     const g={sticky:getComputedStyle(first).position,delta:Math.abs(first.getBoundingClientRect().left-left),scroll:w.scrollLeft,lastVisible:r.right<=end.left+w.clientLeft+w.clientWidth+2&&r.left>=first.getBoundingClientRect().right-2,firstWidth:first.getBoundingClientRect().width,lastWidth:r.width,clientWidth:w.clientWidth};
     w.scrollTop=w.scrollHeight;g.vertical=w.scrollTop;g.headerDelta=Math.abs(header.getBoundingClientRect().top-top);
     w.scrollLeft=0;w.scrollTop=0;return g;
    });
    assert.equal(geometry.sticky,'sticky');if(width<=390)assert(geometry.scroll>0);if(geometry.scroll>0){assert(geometry.delta<=2);assert(geometry.lastVisible,JSON.stringify(geometry))}if(name.startsWith('shift-stress')){assert(geometry.vertical>0);assert(geometry.headerDelta<=2,JSON.stringify(geometry))}
   }
   const action=page.getByRole('button',{name:'Открыть источник',exact:true});
   if(await action.count()){await action.evaluate(n=>n.addEventListener('click',()=>n.dataset.clicked='yes'));await action.click();assert.equal(await action.getAttribute('data-clicked'),'yes')}
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   console.log('LC9_UX16B_LAYOUT_FAST_OK',name,width);
  }finally{await page.close()}
 }
}finally{await browser.close()}
