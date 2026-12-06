export function hasSopKeyMomentsAndReason(step){return Array.isArray(step?.key_points)&&step.key_points.some(x=>typeof x==='string'&&x.trim().length>0)&&typeof step.reason==='string'&&step.reason.trim().length>0}

// UX-6: the same field rules as the submission guard, with stable source IDs.
export function sopStepIssues(steps){
 if(!Array.isArray(steps))return [];
 const ids=steps.map(s=>String(s?.source_id??''));
 return steps.flatMap((s,i)=>{
  const id=ids[i],step_id=/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id))&&ids.filter(x=>x===id).length===1?id:null;
  const fields=[['action',!String(s?.action??'').trim(),'Укажите действие'],['key_points',!Array.isArray(s?.key_points)||!s.key_points.some(x=>typeof x==='string'&&x.trim().length>0),'Запишите ключевые моменты'],['reason',typeof s?.reason!=='string'||!s.reason.trim(),'Объясните причины'],['duration',!(s?.seconds>0),'Укажите время'],['photo',!s?.photo,'Добавьте фото']];
  return fields.filter(x=>x[1]).map(([field,,message])=>({step_id,position:i+1,field,message}));
 });
}
