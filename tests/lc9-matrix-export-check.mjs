// Read the ACTUAL serialized XLSX. Compare the main sheet and all numeric
// totals to the authorized JSON, not to an independently invented matrix.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {excelJS} from '../server/lc81/form-commands.mjs';
export const matrixCellText=x=>x.applicability==='exclude'?'Н/П':(x.actual??'—')+(x.target_level!==null?' / '+x.target_level:'')+(x.applicability==='conflict'?' ⚠':'');
export async function assertNativeMatrixWorkbook(input,d){
 let bytes;
 if(typeof input==='string')bytes=await fs.readFile(input);
 else {assert.equal(input.status,200);assert((input.headers.get('content-type')||'').includes('spreadsheetml'));bytes=Buffer.from(await input.arrayBuffer())}
 const book=new (excelJS().Workbook)();await book.xlsx.load(bytes);
 const sheet=book.getWorksheet('Матрица компетенций'),detail=book.getWorksheet('Расшифровка');
 assert(sheet&&detail);assert.equal(sheet.views[0].xSplit,3);assert.equal(sheet.views[0].ySplit,6);
 assert.equal(sheet.pageSetup.orientation,'landscape');assert.equal(sheet.pageSetup.paperSize,8);
 assert.equal(sheet.pageSetup.fitToPage,false);
 assert(sheet.pageSetup.scale>=85&&sheet.pageSetup.scale<=100);
 assert.equal(sheet.pageSetup.printTitlesColumn,'A:C');assert.equal(sheet.pageSetup.printTitlesRow,'5:6');
 assert.equal(sheet.pageSetup.pageOrder,'overThenDown');
 assert(sheet.headerFooter.oddFooter.includes('&P / &N'));
 assert(sheet.getCell('A1').value.includes(d.unit));
 const unit=d.unit||'';
 if(unit)assert.equal(sheet.getCell('A1').value.split(' · ').filter(x=>x===unit).length,1,'Unit must not be repeated in title');
 if(d.view?.person_id)assert(sheet.getCell('A1').value.includes('Индивидуальный разрез'));
 assert(sheet.getCell('A2').value.includes(d.base_on));assert(sheet.getCell('A2').value.includes(d.day));assert(sheet.getCell('A2').value.includes(d.target_on));
 const keys=['base','actual','target','need'],right=d.columns.length+4,start=7;
 assert(sheet.getCell('A3').value.includes('Предприятие: '+(d.enterprise_name||'Не зафиксировано / недоступно')));
 assert(sheet.getCell('A3').value.includes('Утверждение и подпись: не зарегистрированы'));
 assert.equal(sheet.getCell(5,right).value,'Компетенции сотрудника');
 assert.equal(sheet.getCell(5,right).fill.fgColor.argb,'FFFFCCCC');
 assert.equal(sheet.getCell(5,right+3).value,'Потребности сотрудника');
 assert.equal(sheet.getCell(5,right+3).fill.fgColor.argb,'FFFFCCFF');
 assert.deepEqual([0,1,2].map(j=>sheet.getCell(6,right+j).value),['Исходный\n'+d.base_on,'Факт\n'+d.day,'Цель\n'+d.target_on]);
 assert.equal(sheet.getCell(start+d.roster.length,1).value,'Исходное состояние · '+d.base_on);
 assert.equal(sheet.getCell(start+d.roster.length+1,1).value,'Фактическое состояние · '+d.day);
 // Pinned ExcelJS 2023 FormulaValue._copyModel() uses a truthiness
 // check, so cell.value.result discards both 0 and ''. The public direct
 // cell.result getter returns the actual formula cache. Compare it strictly.
 const sum=(cell,z,k)=>{
  const formula=cell.formula,result=cell.result;
  assert(typeof formula==='string'&&formula.includes('COUNT(')&&formula.includes('SUM('),cell.address);
  if(z[k+'Count'])assert.equal(result,z[k],cell.address+' '+k);
  else assert.equal(result,'—',cell.address+' must distinguish unknown from 0');
 };
 for(const [i,r] of d.roster.entries()){
  const row=start+i;assert.equal(sheet.getCell(row,1).value,i+1);assert.equal(sheet.getCell(row,2).value,r.name);assert.equal(sheet.getCell(row,3).value,r.position??null);
  assert.equal(!!sheet.getCell(row,2).font.bold,!!r.instructor);
  for(let j=0;j<4;j++)assert.equal(sheet.getCell(row,right+j).fill.fgColor.argb,j===3?'FFFFCCFF':'FFFFCCCC');
  for(const [j,x] of d.cells[i].entries()){
   const c=sheet.getCell(row,j+4),expected=matrixCellText(x);
   if(x.actual!==null&&x.applicability!=='exclude'){
    assert.equal(c.value,x.actual);
    const tail=expected.slice(String(x.actual).length);
    if(tail)assert.equal(c.numFmt,'0"'+tail+'"');
   }else assert.equal(c.value,expected);
   const dr=i*d.columns.length+j+2;
   assert.equal(detail.getCell(dr,4).value,x.actual);assert.equal(detail.getCell(dr,5).value,x.target_level);assert.equal(detail.getCell(dr,8).value,x.admission??null);
  }
  for(const [j,k] of keys.entries())sum(sheet.getCell(row,right+j),d.byPerson[i],k);
 }
 for(const [i,k] of keys.entries()){
  const row=start+d.roster.length+i;
  assert.equal(sheet.getCell(row,1).fill.fgColor.argb,i===3?'FFFFCCFF':'FFFFCCCC');
  for(const [j,z] of d.bySkill.entries())sum(sheet.getCell(row,j+4),z,k);
  sum(sheet.getCell(row,right+i),d.totals,k);
 }
}
