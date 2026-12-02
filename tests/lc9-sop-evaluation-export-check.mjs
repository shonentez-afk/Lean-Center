import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {excelJS} from '../server/lc81/form-commands.mjs';
export async function assertNativeSopEvaluationWorkbook(input,d){
 let bytes;
 if(typeof input==='string')bytes=await fs.readFile(input);
 else {assert.equal(input.status,200);assert((input.headers.get('content-type')||'').includes('spreadsheetml'));bytes=Buffer.from(await input.arrayBuffer())}
 const book=new (excelJS().Workbook)();await book.xlsx.load(bytes);
 const s=book.getWorksheet('Оценка СОП'),basis=book.getWorksheet('Основание');
 assert(s&&basis);assert.equal(s.getCell('A1').value,'Чек-лист оценки СОП');assert(s.getCell('A5').value.includes('Форма приложения 4 (СБЕ ПИ, 2023)'));
 assert(s.getCell('A2').value.includes(d.sop));assert(s.getCell('A3').value.includes(d.date));assert(s.getCell('A4').value.includes(d.place));
 assert.equal(s.pageSetup.paperSize,9);assert.equal(s.pageSetup.orientation,'landscape');assert.equal(s.pageSetup.fitToWidth,1);
 assert.equal(d.questions.length,20);
 assert.deepEqual([1,2,3,4].map(i=>s.getCell(6,i).value),['№ п/п','Проверяемые требования','Оценка','Комментарий']);
 for(const [i,q] of d.questions.entries()){
  const row=7+i;
  assert.equal(s.getCell(row,1).value,q.position);assert.equal(s.getCell(row,2).value,q.question);assert.equal(s.getCell(row,3).value,q.value);assert.equal(s.getCell(row,4).value??'',q.note||'');
 }
 assert.equal(s.getCell('C27').value,d.yes);assert.equal(s.getCell('C28').value,d.score);assert.equal(s.getCell('C28').numFmt,'0%');
 assert.equal(s.getCell('C29').value??'','');assert.equal(basis.getCell('B1').value,d.id);assert.equal(basis.getCell('B2').value,d.revision_id);
}
