const items = [
 ['省份与届别','确认报名省份、实际高考年份、招生类型与批次。'],
 ['成绩与位次口径','准备官方成绩、同类别位次及一分一段表；模拟成绩不能当作正式成绩。'],
 ['当年招生计划','逐项核对院校与专业（组）代码、招生人数、批次和计划备注。'],
 ['选科条件','匹配对应省份与届别的专业选科要求，确认实际所选科目。'],
 ['报考限制','核对体检、单科、语种、专项资格、面试及政审等适用条件，无需在本网站上传敏感明细。'],
 ['费用与培养地点','核对学费、住宿费、学制、校区、中外合作及异地培养安排。'],
 ['历史数据可比性','记录数据年份、批次、科类和专业组变化，不把往年最低位次当作录取承诺。'],
 ['家庭与学生意愿','确认预算、地域、专业课程偏好和不可接受条件，保留孩子本人意见。'],
 ['正式填报安排','核对官方填报网址、时间、志愿数量、调剂规则及提交确认步骤。']
];
const key='gaokao-preparation-v1';
let selected=[];
try { const value=JSON.parse(localStorage.getItem(key)||'[]'); if(Array.isArray(value))selected=value.filter(x=>Number.isInteger(x)&&x>=0&&x<items.length); } catch {}
const list=document.querySelector('#preparation-list');
function render(){list.innerHTML=items.map(([title,detail],i)=>`<article class="report-card"><label class="check"><input type="checkbox" data-item="${i}" ${selected.includes(i)?'checked':''}><span><strong>${title}</strong><small>${detail}</small></span></label></article>`).join('');document.querySelector('#progress').textContent=`已准备 ${selected.length} / ${items.length} 项。资料齐备后仍需逐项核对具体目标。`;}
function save(){try{localStorage.setItem(key,JSON.stringify(selected));document.querySelector('#storage-status').textContent='勾选状态已保存在本浏览器。';}catch{document.querySelector('#storage-status').textContent='浏览器未允许保存，请下载清单留存。';}render();}
list.addEventListener('change',e=>{if(!e.target.matches('[data-item]'))return;const i=Number(e.target.dataset.item);selected=selected.filter(x=>x!==i);if(e.target.checked)selected.push(i);save();});
document.querySelector('#clear-list').onclick=()=>{if(confirm('清除本页全部勾选？不会删除规划报告。')){selected=[];save();}};
document.querySelector('#download-list').onclick=()=>{const text='高三填报准备清单\n勾选仅为家庭自述，不代表资格确认。\n\n'+items.map(([title,detail],i)=>`${selected.includes(i)?'[已准备]':'[待准备]'} ${title}\n${detail}`).join('\n\n');const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='高三填报准备清单.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
render();
