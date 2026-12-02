import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {excelJS} from '../server/lc81/form-commands.mjs';
export async function assertNativeSopEvaluationWorkbook(input,d){
 let bytes;
 if(typeof input==='string')bytes=await fs.readFile(input);
 else {assert.equal(input.status,200);assert((input.headers.get('content-type')||'').includes('spreadsheetml'));bytes=Buffer.from(await input.arrayBuffer())}
 const book=new (excelJS().Workbook)();await book.xlsx.load(bytes);
 const s=book.getWorksheet('Оценка СОП'),basis=book.getWorksheet('Основание');
 assert(s&&basis);assert.equal(s.getCell('A1').value,'Чек-лист оценки СОП');
 const tableHeader=Array.from({length:s.rowCount},(_,i)=>i+1).find(r=>s.getCell(r,1).value==='№ п/п');
 assert(tableHeader>=6);
 const passport=Array.from({length:tableHeader-1},(_,i)=>s.getCell(i+1,1).value??'').join('');
 assert(passport.includes(d.sop));assert(passport.includes(d.date));assert(passport.includes(d.place));
 assert.equal(s.pageSetup.paperSize,9);assert.equal(s.pageSetup.orientation,'landscape');assert.equal(s.pageSetup.fitToWidth,1);
 assert.equal(d.questions.length,20);
 assert(passport.includes('Форма приложения 4 (СБЕ ПИ, 2023)'));
 assert.deepEqual([1,2,3,4].map(i=>s.getCell(tableHeader,i).value),['№ п/п','Проверяемые требования','Оценка','Комментарий']);
 assert.equal(s.pageSetup.printTitlesRow,tableHeader+':'+tableHeader);
 assert(s.headerFooter.oddFooter.includes('&P / &N'));
 let row=tableHeader+1;
 for(const q of d.questions){
  assert.equal(s.getCell(row,1).value,q.position);assert.equal(s.getCell(row,2).value,q.question);assert.equal(s.getCell(row,3).value,q.value);
  let note=s.getCell(row,4).value??'';row++;
  while(s.getCell(row,2).value==='Продолжение комментария к п. '+q.position){
   assert.equal(s.getCell(row,1).value??'','');assert.equal(s.getCell(row,3).value??'','');
   note+=s.getCell(row,4).value??'';row++;
  }
  assert.equal(note,q.note||'');
 }
 assert.equal(s.getCell(row,2).value,'ИТОГО');assert.equal(s.getCell(row,3).value,d.yes);
 assert.equal(s.getCell(row+1,3).value,d.score);assert.equal(s.getCell(row+1,3).numFmt,'0%');
 assert.equal(s.getCell(row+2,2).value,'Подпись оценщика');assert.equal(s.getCell(row+2,3).value??'','');assert.equal(s.rowCount,row+2);
 for(let i=1;i<=s.rowCount;i++)assert(s.getRow(i).height<=409,'Excel row height limit at '+i);assert.equal(basis.getCell('B1').value,d.id);assert.equal(basis.getCell('B2').value,d.revision_id);
}
