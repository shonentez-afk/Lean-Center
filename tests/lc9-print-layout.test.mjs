import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import {excelJS} from '../server/lc81/form-commands.mjs';
import {matrixWorkbook,matrixKey} from '../src/modules/training/matrix-view.js';
import {printScale,splitPrintText,wrappedPrintLines,printTextHeight,sopEvaluationPrintSheet} from '../src/modules/training/print-layout.js';
import {BUILTIN_SOP} from '../src/modules/training/builtin-forms.js';
import {assertNativeSopEvaluationWorkbook} from './lc9-sop-evaluation-export-check.mjs';

const X=excelJS(),margins={left:.4,right:.4,top:.4,bottom:.4};
const evidence=process.env.LC9_QA_EVIDENCE_DIR;
async function roundtrip(book,name){
 const bytes=Buffer.from(await book.xlsx.writeBuffer()),copy=new X.Workbook();
 await copy.xlsx.load(bytes);
 if(evidence&&name){await fs.mkdir(evidence,{recursive:true});await fs.writeFile(path.join(evidence,name),bytes)}
 return copy;
}
function matrix(n){
 const roster=Array.from({length:18},(_,i)=>({person_id:'P'+i,name:'Синтетический сотрудник № '+(i+1),position:'Оператор учебного оборудования',instructor:i===0}));
 const columns=Array.from({length:n},(_,i)=>({skill_id:'S'+i,title:'Учебный СОП '+(i+1)+' · Проверка исправности оборудования перед началом операции и подтверждение выполнения всех ключевых моментов',revision_no:2}));
 const empty=()=>({base:0,baseCount:0,actual:0,actualCount:0,target:0,targetCount:0,need:0,needCount:0,unknown:0,planned:0});
 const cells=new Map(),byPerson=new Map(roster.map(p=>[p.person_id,empty()])),bySkill=new Map(columns.map(c=>[c.skill_id,empty()])),total=empty();
 for(const [i,p] of roster.entries())for(const [j,c] of columns.entries()){
  const value=(i+j)%4+1,excluded=(i+j)%13===0,unknown=!excluded&&(i+j)%11===0;
  const actual=excluded||unknown?null:value,target=excluded?null:4,need=actual===null?null:4-actual;
  const x={base:actual,actual,target,need,targetLevel:target,reason:excluded?'Неприменимо':unknown?'Нет оценки':'Учебное основание',admission:'',applicability:{status:excluded?'exclude':'include'}};
  cells.set(matrixKey(p.person_id,c.skill_id),x);
  for(const z of [byPerson.get(p.person_id),bySkill.get(c.skill_id),total]){
   for(const k of ['base','actual','target','need'])if(x[k]!==null){z[k]+=x[k];z[k+'Count']++}
   if(unknown)z.unknown++;
   if(excluded)z.excluded=(z.excluded??0)+1;
  }
 }
 const day='2026-12-02',config={roster,columns,code:'LC9M:QA',version_no:1,base_on:day,target_on:'2026-12-31',state:'active'},projection={day,cells,byPerson,bySkill,total};
 return {book:matrixWorkbook(X,config,projection,day,{nativeHeader:{unit:'Учебный цех',shift:'Смена 1',enterprise:'Учебное предприятие',author:'QA'}}),roster,columns,projection};
}
test('CLEAN-8B print scale: never force wide matrices onto one page',async()=>{
 for(const n of [1,10,25,150]){
  const m=matrix(n),copy=await roundtrip(m.book,n===25?'matrix-25-print-qa.xlsx':null),s=copy.getWorksheet('Матрица компетенций');
  assert.equal(s.pageSetup.paperSize,8);assert.equal(s.pageSetup.orientation,'landscape');
  assert.equal(s.pageSetup.fitToPage,false);assert.equal(s.pageSetup.printTitlesColumn,'A:C');assert.equal(s.pageSetup.printTitlesRow,'5:6');
  assert(s.pageSetup.scale>=85&&s.pageSetup.scale<=100);
  if(n>=25)assert.equal(s.pageSetup.scale,85);
  assert.equal(s.pageSetup.pageOrder,'overThenDown');assert(s.headerFooter.oddFooter.includes('&P / &N'));
  assert.equal(s.pageSetup.printArea,'A1:'+s.getCell(34,n+7).address);
  assert.equal(s.getCell(7,2).value,m.roster[0].name);assert.equal(s.getCell(5,n+3).value,m.columns.at(-1).title+' · ред. 2');
  const actualRow=7+m.roster.length+1;
  assert.equal(s.getCell(actualRow,n+5).result,m.projection.total.actual);
  assert.equal(s.getCell(7,4).value,'Н/П');
  if(n>1){assert.equal(s.getCell(7,5).value,2);assert.equal(s.getCell(7,5).numFmt,'0" / 4"')}
  assert.equal(s.getCell(7,2).font.bold,true);
  console.log('LC95_CLEAN8B_MATRIX_PRINT_CONTRACT_OK',n,s.pageSetup.scale,s.pageSetup.printArea);
 }
});
test('CLEAN-8B print wrapping preserves all text and bounds physical rows',()=>{
 assert.equal(printScale([6,30,26,14,14,14,14,14],Array(30).fill(25),[420,297],margins),100);
 assert.equal(printScale([6,30,26,...Array(29).fill(14)],Array(30).fill(25),[420,297],margins),85);
 const samples=['','Учебное замечание','Ш'.repeat(2000),'Слово '.repeat(334).slice(0,2000),'\n'.repeat(2000),'a\r\nb\r c\t d','😀'.repeat(1000),'a '.repeat(1000)];
 for(const note of samples){
  assert.equal(wrappedPrintLines(note,35).join(''),note);
  const chunks=splitPrintText(note,35);
  assert.equal(chunks.join(''),note);
  assert(chunks.every(x=>printTextHeight(x,35)<=300));
 }
});
test('CLEAN-8B print workbook: long registered comments and passport are never clipped into one oversized row',async()=>{
 const notes=['Ш'.repeat(2000),'\n'.repeat(2000),'Учебное замечание с несколькими словами. '.repeat(52).slice(0,2000)];
 const d={id:'12345678-0000-4000-8000-000000000001',revision_id:'12345678-0000-4000-8000-000000000002',date:'2026-12-02',sop:'Учебный СОП · v2',actor:'Учебный оценщик',place:'Учебная зона\n'.repeat(36).slice(0,500),method:'Методика v1',questions:BUILTIN_SOP.criteria.map((q,i)=>({position:q.code,question:q.question,value:i<3?0:1,note:notes[i]||''})),yes:17,total:20,score:.85};
 const book=new X.Workbook();sopEvaluationPrintSheet(book,d);
 const basis=book.addWorksheet('Основание');basis.addRows([['ID оценки',d.id],['ID редакции',d.revision_id]]);
 const bytes=Buffer.from(await book.xlsx.writeBuffer());
 await assertNativeSopEvaluationWorkbook(new Response(bytes,{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}}),d);
 const s=book.getWorksheet('Оценка СОП');
 assert(s.rowCount>29);
 assert(s.getRows(1,s.rowCount).every(r=>r.height<=409));
 assert.equal(s.pageSetup.printArea,'A1:D'+s.rowCount);
 if(evidence){await fs.mkdir(evidence,{recursive:true});await fs.writeFile(path.join(evidence,'sop-evaluation-long-print-qa.xlsx'),bytes)}
 console.log('LC95_CLEAN8B_SOP_PRINT_LONG_COMMENTS_NO_LOSS_OK',s.rowCount);
});
