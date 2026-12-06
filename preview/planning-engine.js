(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PlanningEngine=api;})(globalThis,()=>{
 'use strict';
 const version='national-planning-1.0';
 const subjects=['物理','化学','生物','历史','地理','政治','技术'];
 const provinces='BJ:北京,TJ:天津,HE:河北,SX:山西,NM:内蒙古,LN:辽宁,JL:吉林,HL:黑龙江,SH:上海,JS:江苏,ZJ:浙江,AH:安徽,FJ:福建,JX:江西,SD:山东,HA:河南,HB:湖北,HN:湖南,GD:广东,GX:广西,HI:海南,CQ:重庆,SC:四川,GZ:贵州,YN:云南,XZ:西藏,SN:陕西,GS:甘肃,QH:青海,NX:宁夏,XJ:新疆'.split(',').map(x=>{const [code,name]=x.split(':');return {code,name};});
 function combinations(mode){const pool=mode==='33-tech'?subjects:subjects.slice(0,6),out=[];if(!['33','33-tech','312'].includes(mode))return out;for(let a=0;a<pool.length;a++)for(let b=a+1;b<pool.length;b++)for(let c=b+1;c<pool.length;c++){const row=[pool[a],pool[b],pool[c]];if(mode!=='312'||Number(row.includes('物理'))+Number(row.includes('历史'))===1)out.push(row);}return out;}
 function validateRequirement(r){
  return !!(r&&r.id&&provinces.some(p=>p.code===r.province)&&Number.isInteger(r.year)&&r.year>=2024&&r.institution&&r.program&&r.batch&&r.subjectTrack&&r.source?.url&&/^https:\/\//.test(r.source.url)&&r.source.publisher&&r.source.locator&&r.source.checkedAt&&r.source.status==='human_verified'&&['all','any','unrestricted'].includes(r.operator)&&Array.isArray(r.subjects)&&(r.operator==='unrestricted'?r.subjects.length===0:r.subjects.length>0)&&r.subjects.every(s=>subjects.includes(s)));
 }
 function eligibility(combo,record,scope){
  if(!validateRequirement(record)||record.province!==scope.province||record.year!==scope.year||record.batch!==scope.batch||record.subjectTrack!==scope.subjectTrack)return 'unknown';
  return record.operator==='unrestricted'||(record.operator==='all'?record.subjects.every(s=>combo.includes(s)):record.subjects.some(s=>combo.includes(s)))?'subject_pass':'subject_conflict';
 }
 function performance(s){const exams=(s?.exams||[]).filter(x=>Number.isInteger(x.rank)&&Number.isInteger(x.total)&&x.total>1&&x.rank>=1&&x.rank<=x.total);const positions=exams.map(x=>(x.rank-1)/(x.total-1));return {count:exams.length,position:positions.length?positions.reduce((a,b)=>a+b,0)/positions.length:null,change:positions.length>1?positions[positions.length-1]-positions[0]:null};}
 function selectCombos(profile){
  const valid=combinations(profile.mode).map(x=>x.join('+'));
  const selected=[...new Set(profile.combos||[])].filter(x=>valid.includes(x)).map(x=>x.split('+'));
  const eligible=selected.length>0&&profile.comparable===true&&selected.flat().every(s=>{const a=profile.academics[s],p=performance(a);return p.count>=2&&a.interest>=1&&a.interest<=5&&a.burden>=1&&a.burden<=5;});
  const rows=selected.map(combo=>{
   const parts=combo.map(s=>({subject:s,...performance(profile.academics[s]),interest:profile.academics[s]?.interest,burden:profile.academics[s]?.burden}));
   const orderValue=eligible?parts.reduce((n,p)=>n+0.5*(1-p.position)+0.3*((p.interest-1)/4)+0.2*((5-p.burden)/4),0)/3:null;
   return {combo,parts,orderValue};
  });
  if(eligible)rows.sort((a,b)=>b.orderValue-a.orderValue||a.combo.join('+').localeCompare(b.combo.join('+'),'zh'));
  return {ranked:eligible,rows:eligible?rows.slice(0,3):rows,total:rows.length,method:'仅在所有候选科目至少两次有效名次、兴趣与负担均填写且确认可比时排序。学习位置50% + 自述兴趣30% + 负担可承受度20%，取三科均值。这是可解释的试用规则，未经过预测有效性验证；不估算高考赋分或录取概率。专业要求未核验时不参与排序。'};
 }
 function historyRows(records,scope){
  if(!['SD','ZJ'].includes(scope.province)||scope.year!==2025||scope.batch!=='ordinary-first'||scope.subjectTrack!=='comprehensive')return [];
  return records.filter(r=>r.scope.provinceCode===scope.province&&r.scope.year===scope.year);
 }
 function researchRows(records,scope,keyword,rank){return historyRows(records,scope).filter(r=>!keyword||r.program.programName.includes(keyword)||r.institution.institutionName.includes(keyword)).sort((a,b)=>rank?Math.abs(a.admission.minRank-rank)-Math.abs(b.admission.minRank-rank):a.source.sourceRow-b.source.sourceRow).slice(0,8);}
 return {version,subjects,provinces,combinations,validateRequirement,eligibility,performance,selectCombos,historyRows,researchRows};
});
