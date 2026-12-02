// Print geometry only. Does not read data, recalculate facts or change access.
export const MIN_PRINT_SCALE=85;
export function printScale(widths,heights,paper,margins){
 // Excel column widths are units of the default font's maximum digit
 // width. Use a conservative 8 px at 96 dpi + 5 px padding, not the
 // narrower usual 7 px estimate. Real Excel/printer pagination can vary.
 const width=widths.reduce((n,w)=>n+(w*8+5)*.75,0);
 const height=heights.reduce((n,h)=>n+h,0);
 const pageWidth=(paper[0]/25.4-margins.left-margins.right)*72-4;
 const pageHeight=(paper[1]/25.4-margins.top-margins.bottom)*72-4;
 const fit=Math.floor(100*Math.min(1,pageWidth/width,pageHeight/height));
 return Math.max(MIN_PRINT_SCALE,fit);
}
export function configureMatrixPrint(sheet,config,header,lastRow){
 const widths=sheet.columns.map(c=>c.width||8.43);
 const heights=Array.from({length:lastRow},(_,i)=>sheet.getRow(i+1).height??sheet.properties.defaultRowHeight??15);
 const scale=printScale(widths,heights,[420,297],sheet.pageSetup.margins);
 // Do not let "fit all columns on one page" shrink 25–150 skills
 // into tiny text. Excel may now split in both directions. Repeat
 // the actual identity columns and table header on every page.
 Object.assign(sheet.pageSetup,{fitToPage:false,fitToWidth:0,fitToHeight:0,scale,printTitlesColumn:'A:C',pageOrder:'overThenDown'});
 const label=printHeaderText([header.unit,header.shift].filter(Boolean).join(' / '),58);
 sheet.headerFooter.oddHeader='&L&9 Матрица компетенций · '+label+'&R&9 '+config.target_on.slice(0,7);
 sheet.headerFooter.oddFooter='&L&9 Выписка из портала, без подписи&R&9 Стр. &P / &N';
}
export function printHeaderText(value,max=60){
 return Array.from(String(value??'').replace(/[\r\n\t]+/g,' ')).slice(0,max).join('').replace(/&/g,'&&');
}
// Conservative wrapping estimate with original text retained exactly.
// Keep word boundaries where possible; very long words are split. Do
// not insert line breaks into the registered note or discard whitespace.
const units=c=>c==='\t'?4:c.codePointAt(0)>=0x2e80||/[ЖШЩМЫЮФЪжшщмыюфъWMwm@%]/u.test(c)?2:1;
export function wrappedPrintLines(value,capacity){
 if(!Number.isInteger(capacity)||capacity<4)throw Error('Invalid print line capacity');
 const tokens=String(value??'').match(/\r\n|[\r\n]|[^\S\r\n]+|[^\s]+/gu)||[];
 const out=[];let line='',used=0;
 const flush=()=>{out.push(line);line='';used=0};
 for(const token of tokens){
  if(token==='\n'||token==='\r'||token==='\r\n'){line+=token;flush();continue}
  const width=Array.from(token).reduce((n,c)=>n+units(c),0);
  if(line&&/\S/u.test(token)&&used+width>capacity)flush();
  for(const c of token){const size=units(c);if(line&&used+size>capacity)flush();line+=c;used+=size}
 }
 out.push(line);
 return out;
}
export function splitPrintText(value,capacity,maxLines=20){
 if(!Number.isInteger(maxLines)||maxLines<2)throw Error('Invalid print row limit');
 const lines=wrappedPrintLines(value,capacity),chunks=[];
 for(let i=0;i<lines.length;i+=maxLines)chunks.push(lines.slice(i,i+maxLines).join(''));
 // The trailing empty logical line is already represented by its
 // preceding newline. Do not generate a spurious continuation row.
 if(chunks.length>1&&chunks.at(-1)==='')chunks.pop();
 return chunks;
}
export function printTextHeight(value,capacity,minimum=18,lineHeight=14){
 return Math.max(minimum,wrappedPrintLines(value,capacity).length*lineHeight+6);
}
// Format only the already authorized, immutable evaluation. Long notes
// may continue on physical rows, but never gain a second criterion/score.
export function sopEvaluationPrintSheet(book,d){
 const s=book.addWorksheet('Оценка СОП',{pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0}});
 s.columns=[{width:7},{width:76},{width:11},{width:50}];
 const line=(t,bold=false)=>{
  for(const chunk of splitPrintText(t,96)){
   const i=s.rowCount+1;s.mergeCells(i,1,i,4);
   const x=s.getCell(i,1);x.value=chunk;x.font={name:'Arial',size:bold?14:10,bold};x.alignment={wrapText:true,vertical:'middle'};
   s.getRow(i).height=printTextHeight(chunk,bold?65:96,bold?24:18,bold?18:14);
  }
 };
 line('Чек-лист оценки СОП',true);
 line('СОП: '+d.sop);line('Оценщик: '+(d.actor||'—')+' · Дата: '+d.date);line('Место: '+d.place+' · '+d.method);
 line('Форма приложения 4 (СБЕ ПИ, 2023). 1 — замечаний нет; 0 — требование не выполнено. Выписка без подписи.');
 s.pageSetup.margins={left:.35,right:.35,top:.4,bottom:.4,header:.2,footer:.2};
 const tableHeader=s.addRow(['№ п/п','Проверяемые требования','Оценка','Комментарий']).number;
 s.getRow(tableHeader).height=24;
 for(const q of d.questions){
  const chunks=splitPrintText(q.note||'',35);
  for(const [i,chunk] of chunks.entries()){
   const row=s.addRow(i?['','Продолжение комментария к п. '+q.position,'',chunk]:[q.position,q.question,q.value,chunk]);
   row.height=Math.max(printTextHeight(i?'Продолжение комментария к п. '+q.position:q.question,60),printTextHeight(chunk,35));
  }
 }
 const totalsStart=s.rowCount+1;
 s.addRow(['','ИТОГО',d.yes,'из '+d.total+' · замечаний: '+(d.total-d.yes)]);
 s.addRow(['','Результат',d.score,'Доля выполненных требований']);s.getCell(s.rowCount,3).numFmt='0%';
 s.addRow(['','Подпись оценщика','','']);s.getRow(s.rowCount).height=27;
 for(let i=tableHeader;i<=s.rowCount;i++){
  const row=s.getRow(i);
  if(i>=totalsStart&&i<s.rowCount)row.height=24;
  row.eachCell({includeEmpty:true},c=>{
   c.font={name:'Arial',size:10,bold:i===tableHeader||i>=totalsStart};c.alignment={vertical:'middle',wrapText:true,horizontal:c.col===1||c.col===3?'center':'left'};
   const b={style:'thin',color:{argb:'FFB4B4B4'}};c.border={top:b,bottom:b,left:b,right:b};
   if(i===tableHeader)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE7E9EC'}};
  });
 }
 // Keep the usual frozen header, but do not freeze a very tall multi-row
 // passport so that there is no scrollable room on a normal screen.
 s.views=[{state:'frozen',ySplit:tableHeader===6?6:1}];
 s.pageSetup.printTitlesRow=tableHeader+':'+tableHeader;
 s.pageSetup.printArea='A1:D'+s.rowCount;
 s.headerFooter.oddHeader='&L&9 Чек-лист оценки СОП · '+printHeaderText(d.date,10)+'&R&9 № '+printHeaderText(String(d.id).slice(0,8),8);
 s.headerFooter.oddFooter='&L&9 Выписка из портала, без подписи&R&9 Стр. &P / &N';
 return s;
}
