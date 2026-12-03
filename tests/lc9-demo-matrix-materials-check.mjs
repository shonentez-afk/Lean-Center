// Check the serialized, server-authorized annual matrix using the existing
// canonical print-layout checker, plus all three numeric source sheets.
import assert from 'node:assert/strict';
import {excelJS} from '../server/lc81/form-commands.mjs';
import {assertNativeMatrixWorkbook} from './lc9-matrix-export-check.mjs';
export async function assertAnnualMatrixWorkbook(response,view,slice=false){
 assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/spreadsheetml\.sheet/);
 assert.match(response.headers.get('content-disposition'),/\.xlsx"/);
 const data=Buffer.from(await response.arrayBuffer());assert.equal(data.subarray(0,2).toString(),'PK');
 await assertNativeMatrixWorkbook(new Response(data,{status:200,headers:response.headers}),view);
 const book=new (excelJS().Workbook)();await book.xlsx.load(data);
 const aux=[['base','Исходный срез'],['target','Целевые уровни'],['need','Потребности']].map(([key,name])=>[key,book.getWorksheet(name)]);
 const detail=book.getWorksheet('Расшифровка');
 assert(aux.every(([,sheet])=>sheet)&&detail);
 assert(view.roster.length>0&&view.columns.length>0);
 assert.equal(detail.rowCount,view.roster.length*view.columns.length+1);
 for(const [,sheet] of aux)assert.equal(sheet.rowCount,view.roster.length+1);
 let cells=0;
 for(const [i,p] of view.roster.entries()){
  for(const [,sheet] of aux)assert.equal(sheet.getCell(i+2,1).value,p.name);
  for(const [j,col] of view.columns.entries()){
   const c=view.cells[i][j],dr=i*view.columns.length+j+2;
   for(const [key,sheet] of aux)assert.equal(sheet.getCell(i+2,j+2).value??null,c[key]??null,key+' '+i+'/'+j);
   assert.equal(detail.getCell(dr,1).value,p.name);
   assert.equal(detail.getCell(dr,2).value,col.title);
   assert.equal(detail.getCell(dr,3).value??null,c.base??null);
   assert.equal(detail.getCell(dr,6).value??null,c.need??null);
   cells++;
  }
 }
 if(slice){const basis=book.getWorksheet('Основание разреза');assert(basis);assert.equal(basis.getCell('B3').value,view.id);assert.equal(basis.getCell('B10').value,view.roster.length);}
 else assert(!book.getWorksheet('Основание разреза'));
 return cells;
}
