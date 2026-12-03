import test from 'node:test';
import assert from 'node:assert/strict';
import {excelJS} from '../server/lc81/form-commands.mjs';
import {matrixWorkbook,matrixKey} from '../src/modules/training/matrix-view.js';
import {assertAnnualMatrixWorkbook} from './lc9-demo-matrix-materials-check.mjs';
test('annual XLSX checker: true zero, unknown, N/A, targets, totals and scope',async()=>{
 const roster=[{person_id:'P1',name:'QA employee 1',position:'QA',instructor:true},{person_id:'P2',name:'QA employee 2',position:'QA',instructor:false}],columns=[{skill_id:'S1',title:'QA operation 1',revision_no:1},{skill_id:'S2',title:'QA operation 2',revision_no:2}];
 const day='2026-12-02',unit='QA unit',enterprise='QA enterprise',base_on=day,target_on='2026-12-31';
 const mk=(base,actual,target,targetLevel,need,status)=>({base,actual,target,targetLevel,need,reason:'QA',admission:'',explicit:null,applicability:{status}});
 const v=[[mk(4,4,4,4,0,'include'),mk(null,null,3,3,null,'include')],[mk(null,null,null,null,null,'exclude'),mk(1,2,3,3,1,'include')]];
 const empty=()=>({base:0,baseCount:0,actual:0,actualCount:0,target:0,targetCount:0,need:0,needCount:0,unknown:0,planned:0});
 const cells=new Map(),byPerson=new Map(roster.map(p=>[p.person_id,empty()])),bySkill=new Map(columns.map(c=>[c.skill_id,empty()])),total=empty();
 for(const [i,r] of roster.entries())for(const [j,c] of columns.entries()){
  const x=v[i][j];cells.set(matrixKey(r.person_id,c.skill_id),x);
  for(const z of [byPerson.get(r.person_id),bySkill.get(c.skill_id),total])for(const k of ['base','actual','target','need'])if(x[k]!==null){z[k]+=x[k];z[k+'Count']++}
 }
 const config={id:'QA-MATRIX',roster,columns,code:'LC9M:QA',version_no:1,base_on,target_on,state:'active'};
 const p={day,cells,byPerson,bySkill,total},d={id:config.id,unit,enterprise_name:enterprise,base_on,target_on,day,roster,columns,cells:v.map(rs=>rs.map(x=>({...x,target_level:x.targetLevel,applicability:x.applicability.status}))),byPerson:roster.map(r=>byPerson.get(r.person_id)),bySkill:columns.map(c=>bySkill.get(c.skill_id)),totals:total};
 const book=matrixWorkbook(excelJS(),config,p,day,{nativeHeader:{unit,enterprise,shift:null,author:'QA'}});
 const response=async()=>new Response(Buffer.from(await book.xlsx.writeBuffer()),{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment; filename="QA.xlsx"'}});
 assert.equal(await assertAnnualMatrixWorkbook(await response(),d),4);
 // Catch both a false score and an incorrect cached zero.
 const main=book.getWorksheet('Матрица компетенций'),need=book.getWorksheet('Потребности');
 const old=need.getCell('B2').value;assert.equal(old,0);need.getCell('B2').value=1;
 await assert.rejects(assertAnnualMatrixWorkbook(await response(),d));need.getCell('B2').value=old;
 const totalCell=main.getCell(7,columns.length+7),formula=totalCell.formula;assert.equal(totalCell.result,0);totalCell.value={formula,result:1};
 await assert.rejects(assertAnnualMatrixWorkbook(await response(),d));totalCell.value={formula,result:0};
 assert.equal(await assertAnnualMatrixWorkbook(await response(),d),4);
 console.log('LC95_DEMO_MATRIX_XLSX_ZERO_UNKNOWN_NEGATIVE_CONTROL_OK');
});
