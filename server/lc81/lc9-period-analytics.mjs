// Read-only period aggregation; caller has already checked every source row.
// Dates are explicit plan/event dates, never current state relabelled as history.
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d);
const inside=(d,f)=>validDay(d)&&d>=f.from&&d<=f.to;
const monthNumber=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
const monthName=n=>String(Math.floor(n/12)).padStart(4,'0')+'-'+String(n%12+1).padStart(2,'0');
export function cohortOutcome(row,asOf){
 if(!validDay(asOf)||!validDay(row.plan_on)||row.plan_on>asOf)return null;
 if(!validDay(row.fact_on)||row.fact_on>asOf)return 'no_fact';
 return row.fact_on<=row.plan_on?'on_time':'late';
}
export function periodAnalytics(sources,scope,filter){
 const sections=[],series=[],allowed=new Set(scope?.unit_ids||[]);
 if(!scope)return {view:{scope:null,series:[]},sections};
 for(const s of sources){
  const metrics=s.metrics;
  const base={id:s.id,title:s.title,basis:s.basis,comparable:s.comparable!==false,metrics:metrics.map(({key,label})=>({key,label}))};
  const items=s.items===null?null:s.items.filter(x=>allowed.has(x.unit_id));
  if(items===null||new Set(items.map(x=>x.key)).size!==items.length){
   series.push({...base,availability:'restricted',months:[],units:[]});continue;
  }
  const dated=metrics.map(m=>({m,items:items.flatMap(x=>inside(x[m.field],filter)&&(!m.state||x.status===m.state)&&(!m.test||m.test(x))?[{...x,date:x[m.field],status:m.key==='plan'?'planned':m.key==='no_fact'?'no_fact':m.key==='late'?'overdue':'fact'}]:[])}));
  const monthSet=new Set(dated.flatMap(x=>x.items.map(r=>r.date.slice(0,7))));
  const from=monthNumber(filter.from),to=monthNumber(filter.to);
  // One-year normal views include empty months; long custom intervals
  // enumerate only months with records (no unbounded date iteration).
  if(to-from<=23&&to>=from)for(let n=from;n<=to;n++)monthSet.add(monthName(n));
  const build=(key,label,test)=>({key,label,values:Object.fromEntries(dated.map(({m,items})=>{
   const selected=items.filter(test),id='period:'+s.id+':'+key+':'+m.key;
   sections.push({id,title:s.title+' · '+label+' · '+m.label,basis:s.basis,items:selected,states:['planned','fact','no_fact','overdue'],auxiliary:true});
   return [m.key,{id,count:selected.length}];
  }))});
  const total=build('total','Весь период',()=>true);
  const months=[...monthSet].sort().map(m=>build('month:'+m,m,x=>x.date.slice(0,7)===m));
  const unitRows=(scope.units||[]).filter(u=>dated.some(x=>x.items.some(r=>r.unit_id===u.id))).map(u=>build('unit:'+u.id,u.name,x=>x.unit_id===u.id));
  series.push({...base,availability:'available',months,units:unitRows,total:total.values,sparse:to-from>23});
 }
 return {view:{scope,series},sections};
}
