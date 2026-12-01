// Compare the serialized protected workbook with the exact report used on
// screen. Zero is numeric; missing values are blank, never fabricated zero.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {excelJS} from '../server/lc81/form-commands.mjs';
export async function assertNativeEffectWorkbook(input,d){
 let bytes;
 if(typeof input==='string')bytes=await fs.readFile(input);
 else{assert.equal(input.status,200);assert((input.headers.get('content-type')||'').includes('spreadsheetml'));bytes=Buffer.from(await input.arrayBuffer())}
 const book=new (excelJS().Workbook)();await book.xlsx.load(bytes);
 assert.equal(book.worksheets.length,d.tables.length+1);
 assert.equal(book.worksheets[0].getCell('A1').value,d.title);
 for(const [i,t] of d.tables.entries()){
  const sheet=book.worksheets[i+1];
  assert.equal(sheet.getRow(1).cellCount,t.headers.length,t.title);
  for(const [j,label] of t.headers.entries())assert.equal(sheet.getCell(1,j+1).value,label,t.title);
  for(const [r,item] of t.items.entries())for(const [c,v] of item.cells.entries()){
   const got=sheet.getCell(r+2,c+1).value;
   if(v===null||v===undefined||v==='')assert(got===null||got===undefined||got==='',t.title+' blank '+(r+2)+':'+(c+1));
   else assert.equal(got,v,t.title+' '+(r+2)+':'+(c+1));
  }
  assert.equal(sheet.rowCount,t.items.length+1,t.title);
 }
}
