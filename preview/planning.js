'use strict';
const E=PlanningEngine,$=s=>document.querySelector(s);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl=value=>{try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'#';}catch{return '#';}};
const provinceName=code=>E.provinces.find(x=>x.code===code)?.name||'未选择';
const budgetNames={unknown:'尚未确定',low:'2万元以内',mid:'2–5万元',high:'5万元以上'};
let sources=[],requirements=[],requirementMeta=null,admissions=[],catalogue=[],intakeRegistry=null,dataState='loading',currentReport=null;
const fields=['stage','province','year','budget','priority','region','targets','charter-url','charter-year','self-description','interests','direction-confidence','avoids','family','teacher','review-date','mode','school-source','history-year','batch','track','rank','keyword','chosen-subjects'];
let verifiedCoverage=null,coverageFailed=false;
function renderVerifiedCoverage(){
 const province=$('#province').value, counts=verifiedCoverage?.[province];
 $('#load-status').textContent=coverageFailed?'暂时无法读取已发布数据状态；当前仍可免费整理画像和待核验清单。':verifiedCoverage===null?'正在读取已发布数据状态…':`${provinceName(province)}已发布核验记录：选科 ${Number(counts?.selection)||0} 条、志愿研究 ${Number(counts?.admission)||0} 条。记录数量不代表覆盖您的届别或目标专业；当前免费工具生成规则整理报告。`;
}
const storageKey='gaokao-growth-reports-v1';
const roadmap=[
 ['第一优先','省份 × 届别 × 批次规则','填报单位、选科模式、赋分、调剂及特殊类型资格','省级考试院当届文件','未接入，不推定全国统一规则'],
 ['第一优先','高校具体专业选科要求','省份、入学年、校区、专业、必选/任选逻辑、原文位置','省级考试院、目标高校招生网','已发布数量以当前省份提示为准；免费工具不据此确认目标资格'],
 ['第一优先','当年招生计划与限制','专业组、名额、学制、语种、单科、体检要求','省级招生计划、学校章程','未接入，不能生成可报名单'],
 ['第一优先','至少三年同口径历史数据','投档与录取区分、最低/平均位次、一分一段、计划变动','省级考试院、学校分省录取公告','山东、浙江历史资料已采集；完整性与适用口径仍需核验'],
 ['第二优先','专业培养与总费用','课程、校区、培养年限、学费、住宿、资助条件','高校培养方案、收费公示、资助办法','未接入；预算不能用于真实费用筛选'],
 ['第二优先','毕业去向和行业入口','专业层面的年份、样本、升学比例、招聘资格','高校就业质量报告、用人单位正式招聘公告','未接入，不用校级就业率冒充专业结果'],
 ['持续积累','孩子成长证据','多次同口径名次、兴趣经历、投入、教师意见','孩子自述、家庭记录、学校成绩','本机输入，不上传、不作心理诊断']
];
function renderSources(){if(!sources.length)return;$('#source-list').innerHTML=sources.map(s=>`<div class="source-item"><a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.title)} ↗</a><p>${esc(s.publisher)} · ${s.kind==='navigation'?'查询导航，不是具体证据':'官方文件'}<br>${esc(s.use)}</p></div>`).join('');}
$('#province').innerHTML=E.provinces.map(p=>`<option value="${p.code}">${p.name}</option>`).join('');$('#province').value='SD';
function ratingOptions(){return '<option value="">尚未填写</option>'+[1,2,3,4,5].map(n=>`<option value="${n}">${n}</option>`).join('');}
$('#academics').innerHTML=E.subjects.map((s,i)=>`<details data-academic="${i}"><summary>${s} · 展开记录</summary><div class="grid"><label>孩子对${s}的兴趣（1低–5高）<select id="interest-${i}">${ratingOptions()}</select></label><label>${s}学习负担（1轻–5重）<select id="burden-${i}">${ratingOptions()}</select></label></div><div class="exam-grid">${[0,1,2].map(n=>`<div><strong>第${n+1}次（从早到晚）</strong><label>学科名次<input id="rank-${i}-${n}" type="number" min="1" max="999999" aria-label="${s}第${n+1}次名次"></label><label>参考人数<input id="total-${i}-${n}" type="number" min="2" max="999999" aria-label="${s}第${n+1}次参考人数"></label></div>`).join('')}</div></details>`).join('');
function renderCombos(selected=[]){
 const mode=$('#mode').value;
 $('#combos').innerHTML=E.combinations(mode).map(x=>{const value=x.join('+');return `<label class="check"><input type="checkbox" name="combo" value="${value}" ${selected.includes(value)?'checked':''}>${value}</label>`;}).join('')||'<p>先确认学校模式。未确认或其他模式仍可生成画像与待办，不会推荐组合。</p>';
 $('[data-academic="6"]').hidden=mode!=='33-tech';
}
function updateStage(){const admission=$('#stage').value==='admission';$('#selection-fields').hidden=admission;$('#admission-fields').hidden=!admission;$('#stage-title').textContent=admission?'高三专业与学校研究':'高一选科规划';updateCoverage();}
const packageNames={policy_rule:'政策规则',program_requirement:'专业选科要求',admission_plan:'当年招生计划',admission_record:'历史投档/录取',restriction_record:'报考限制',cost_record:'学费与培养地点'};
const packageStates={human_verified:'已核对',machine_checked:'机器候选，待人工核验',official_source_located:'官方原文已定位，待结构化',quality_review_required:'待质量复核',quality_blocked:'质量拦截，禁止用于报告',needs_current_link_check:'待定位当届官方原文'};
function packageLabel(item){if(!item)return '待定位当届官方原文';const state=packageStates[item.status]||'待核验';const count=Number.isInteger(item.records)?`${item.records.toLocaleString('zh-CN')}条`:'未结构化';return `${item.year||'当届待确认'} · ${count} · ${state}${item.note?`：${item.note}`:''}`;}
function updateCoverage(){renderVerifiedCoverage();const code=$('#province').value;const packageInfo=intakeRegistry?.provinces.find(x=>x.code===code)?.packages;const detail=packageInfo?Object.values(packageInfo).map(packageLabel).join('；'):'画像可用 · 招生数据待接入';const historical=code==='SD'?'山东2025普通类常规批第1次志愿（机器提取，待核验）':code==='ZJ'?'浙江2025历史记录已质量拦截，不能用于研究':'该省普通类历史记录尚未接入';$('#batch').options[0].text=historical;$('#track').options[0].text=code==='ZJ'?'普通类综合位次（浙江，待数据修复）':'普通类综合位次（按省份口径）';$('#coverage-summary').innerHTML=`<p><strong>当前选择：${esc(provinceName(code))}</strong> · ${esc(detail)}；当年招生计划、校区、费用、体检、单科、语种及特殊资格仍未完成接入。</p><p>只有人工核验并发布的事实才会进入 AI 报告；机器提取、质量拦截或仅定位来源均不作为结论。</p>`;}
function renderRegistry(){if(!intakeRegistry)return;const keyword=$('#province-filter')?.value.trim(),type=$('#package-filter')?.value;const provinces=intakeRegistry.provinces.filter(p=>!keyword||p.name.includes(keyword)||p.code.toLowerCase().includes(keyword.toLowerCase()));const types=type?[type]:intakeRegistry.requiredPackages;$('#province-grid').innerHTML=provinces.map(p=>{const packageCards=types.map(kind=>{const meta=p.packages?.[kind],status=meta?.status||'needs_current_link_check',source=meta?.sourceUrl;return `<div class="coverage-package status-${esc(status)}"><span class="status-chip">${esc(packageNames[kind])}</span>${esc(packageLabel(meta))}${source?`<br><a href="${esc(safeUrl(source))}" target="_blank" rel="noopener">查看对应官方原文 ↗</a>`:''}</div>`;}).join('');return `<article class="coverage-item"><strong>${esc(p.name)}</strong><span class="muted">入口状态：${esc(packageStates[p.entryStatus]||p.entryStatus)}</span><div class="coverage-packages">${packageCards}</div><a href="${esc(safeUrl(p.officialEntry))}" target="_blank" rel="noopener">省级官方入口 ↗</a></article>`;}).join('')||'<p>未找到匹配的省份。</p>';$('#collection-status').textContent=`展示 ${provinces.length} / ${intakeRegistry.provinces.length} 个省级地区；绿色记录才可进入 AI 报告，蓝色或灰色不是招生结论，橙色数据已拦截。`;updateCoverage();}
$('#data-roadmap').innerHTML='<div class="table-wrap"><table><thead><tr><th>优先级</th><th>数据</th><th>作用</th><th>官方来源</th><th>当前状态</th></tr></thead><tbody>'+roadmap.map(r=>'<tr>'+r.map(x=>`<td>${esc(x)}</td>`).join('')+'</tr>').join('')+'</tbody></table></div>';
$('#mode').onchange=()=>renderCombos();$('#province').onchange=updateCoverage;
$('#province-filter').oninput=renderRegistry;$('#package-filter').onchange=renderRegistry;
$('#stage').onchange=()=>{if(!currentReport)$('#year').value=$('#stage').value==='selection'?2029:2027;updateStage();};
document.querySelectorAll('[data-stage]').forEach(a=>a.onclick=()=>{$('#stage').value=a.dataset.stage;$('#stage').onchange();});
$('#planning-form').addEventListener('input',()=>{if(currentReport)$('#stale-warning').hidden=false;});
function readProfile(){
 const p=Object.fromEntries(fields.map(k=>[k,$('#'+k).value.trim()]));p.year=Number(p.year);p['history-year']=Number(p['history-year']);p['charter-year']=Number(p['charter-year'])||null;p.comparable=$('#comparable').checked;p.combos=[...document.querySelectorAll('[name="combo"]:checked')].map(n=>n.value);
 p.experiences=[...document.querySelectorAll('.experience-log')].map(x=>x.value.trim()).filter(Boolean);p.academics=Object.fromEntries(E.subjects.map((s,i)=>[s,{interest:Number($('#interest-'+i).value)||null,burden:Number($('#burden-'+i).value)||null,exams:[0,1,2].map(n=>({rank:Number($(`#rank-${i}-${n}`).value)||null,total:Number($(`#total-${i}-${n}`).value)||null}))}]));return p;
}
function validateProfile(p){
 if(!E.provinces.some(x=>x.code===p.province))throw Error('请选择高考报名省份。');
 if(!Number.isInteger(p.year)||p.year<2026||p.year>2040)throw Error('请确认预计高考年份（2026–2040）。');
 if(p.stage==='admission'&&p.rank&&!/^[1-9]\d{0,6}$/.test(p.rank))throw Error('位次应为正整数，也可留空。');
 if(p.targets.split(/\n/).filter(x=>x.trim()).length>10)throw Error('本次最多比较10个目标，请每行一项。');
 if(p['charter-url']&&!/^https:\/\//i.test(p['charter-url']))throw Error('招生章程链接必须以 https:// 开头，或留空。');
 if(p['charter-year']&&(p['charter-year']<2025||p['charter-year']>2040))throw Error('招生章程适用年份应为 2025–2040，或留空。');
 if(p.stage==='selection'){
  if(E.combinations(p.mode).length&&!p.combos.length)throw Error('请至少勾选一个已确认学校开设的组合；尚未确认请选择“尚未确认”模式。');
  for(const s of E.subjects.filter(s=>s!=='技术'||p.mode==='33-tech'))for(const e of p.academics[s].exams){if((e.rank!==null||e.total!==null)&&(!Number.isInteger(e.rank)||!Number.isInteger(e.total)||e.total<2||e.rank<1||e.rank>e.total))throw Error(`${s}的名次与人数需成对填写，且名次不能超过参考人数。`);}
 }
}
function portraitEvidence(p){const present=[p['self-description'],p.interests,p.teacher,p.targets,p.avoids,(p.experiences||[]).length].filter(x=>typeof x==='number'?x>0:String(x||'').trim()).length;const level=present>=5?'较完整':present>=3?'初步':'不足';return {present,level,reason:`已记录 ${present}/6 类关键证据（孩子本人声音、体验描述、体验复盘、教师观察、目标、边界）。不以文本长短或家长偏好推断能力。`};}
function ownFacts(p){const pe=portraitEvidence(p);const confidence={unknown:'尚未判断',explore:'主要在探索',tentative:'有倾向，待验证',clear:'方向明确，仍待证据修正'}[p['direction-confidence']]||'尚未判断';const facts=[['省份 / 高考年',provinceName(p.province)+' / '+p.year],['孩子本人描述',p['self-description']||'尚未由孩子本人记录'],['兴趣与体验证据',p.interests||'尚未记录；不能推断兴趣'],['体验复盘',p.experiences?.length?`${p.experiences.length} 次：${p.experiences.join('；')}`:'尚未记录'],['方向把握',confidence],['画像证据完整度',`${pe.level}：${pe.reason}`],['家庭优先级',p.priority],['年预算',budgetNames[p.budget]],['地域偏好',p.region||'尚未确定'],['专业目标',p.targets||'尚未确定，先做专业体验'],['排斥项 / 边界',p.avoids||'尚未记录'],['家庭分歧',p.family||'尚未记录，不能视作无分歧'],['教师反馈',p.teacher||'尚未记录']];return facts;}
function experienceTasks(p){const goals=p.targets.split(/\n/).map(x=>x.trim()).filter(Boolean).slice(0,3);return goals.map(goal=>{const label=goal.includes('·')?goal.split('·').at(-1):goal;return {goal,label,tasks:[`找到一份${label}或相关专业的高校官方培养方案，写下 2 门想学与 1 门暂不确定的课程。`,`完成一次与${label}相关的 60–120 分钟入门任务（公开课、阅读、观察或小项目均可），记录具体做了什么与投入感受。`,`向任课老师、在读学生或从业者提出 3 个具体问题：日常学习/工作、需要的能力、自己可能不喜欢的部分；将来源与回答记入体验复盘。`]};});}
function restrictionChecks(p){const charter=p['charter-url']?[`已登记的招生章程（${p['charter-year']||'年份未填'}）：来源已登记，条款尚未逐项解析`,p['charter-url']]:null;return p.targets.split(/\n/).map(x=>x.trim()).filter(Boolean).slice(0,10).map(target=>({target,items:['体检与健康条件：待逐校逐专业核验','单科成绩、外语语种/口试：待逐校逐专业核验','学费、校区、培养模式：待查看当年招生计划与章程','性别、政审、面试、体能、户籍等特殊资格：待逐校逐专业核验'],sources:[...(charter?[charter]:[]),['教育部招生体检工作指导意见','https://www.moe.gov.cn/jyb_xxgk/gk_gbgg/moe_0/moe_9/moe_34/tnull_40.html'],['阳光高考招生章程查询','https://gaokao.chsi.com.cn/gkxx/yxzs']]}));}
function subjectGate(profile){
 const targets=profile.targets.split(/\n/).map(s=>s.trim()).filter(Boolean);
 return targets.map(target=>{
  const parts=target.split('·').map(x=>x.trim()).filter(Boolean);
  const catalogueRecord=catalogue.find(x=>x.name===(parts.length===2?parts[1]:target))||null;
  const supported=(profile.province==='SD'&&profile.mode==='33')||(profile.province==='ZJ'&&profile.mode==='33-tech');
  if(!requirements.length)return {target,status:'unknown',catalogue:catalogueRecord,reason:'当前免费工具未加载该目标的专业选科明细，需按省份和届别查官方原文；未加载不代表不招生。'};
  if(!supported||profile.year!==2027)return {target,status:'unknown',catalogue:catalogueRecord,reason:'所选省份、届别或模式没有对应的已导入官方选科表。'};
  if(parts.length!==2)return {target,status:'needs_institution',catalogue:catalogueRecord,reason:'请按“高校名称·专业（类）”填写。仅凭专业名无法确认具体高校的选科门槛。'};
  const [institutionName,programName]=parts;
  const matches=requirements.filter(r=>r.province===profile.province&&r.institution.name===institutionName&&r.program.name===programName);
  if(!matches.length)return {target,status:'not_found',catalogue:catalogueRecord,reason:`在已导入的${provinceName(profile.province)}2027本科表中没有精确匹配。请核对高校与专业（类）的官方名称；无匹配不代表没有招生。`};
  const uniqueRules=[...new Map(matches.map(r=>[`${r.operator}|${r.subjects.join(',')}`,r])).values()];
  const comboResults=(profile.combos||[]).map(value=>{const combo=value.split('+');const result=uniqueRules.map(r=>({rule:r,pass:r.operator==='unrestricted'||(r.operator==='all'?r.subjects.every(s=>combo.includes(s)):r.subjects.some(s=>combo.includes(s)))}));return {combo,pass:result.every(x=>x.pass),rules:result};});
  return {target,status:'official_machine_checked',catalogue:catalogueRecord,matches:uniqueRules,comboResults,reason:`${matches[0].source.publisher}2027本科选科要求，机器提取；请打开原PDF页码核对。选科通过不代表满足计划、体检、单科、语种、校区或特殊类型资格。`};
 });
}
function paidReportPath(stage){
 const name=stage==='admission'?'高三已核验 AI 报告':'高一选科 AI 报告';
 const release=stage==='admission'
  ? '高三模块处于数据建设与受邀内测阶段，暂不向公众开放兑换或下载；已获内测权限的账号可继续验证报告流程。'
  : '登录后免费生成，网页上先看预览版；需要完整报告时，点下载再开通。';
 return `<article class="report-card"><span class="report-tag">账号权益 · 云端保存</span><h3>${name}</h3><p>系统会按您填写的目标优先检索已核验官方事实，再由 AI 生成并进行引用复核。没有目标对应事实时会明确提示待核验，不用其他专业替代。</p><button class="primary" type="button" data-ai-report>生成并保存 AI 报告</button><p class="muted" data-ai-report-status>${release}</p><a href="account.html">查看我的权益与已有报告 →</a></article>`;
}
function serverProfile(p){return {provinceCode:p.province,stage:p.stage,studentSummary:[p['self-description'],p.interests,p.teacher].filter(Boolean).join('\n\n'),goals:p.targets.split(/\n+/).map(item=>item.trim()).filter(Boolean).slice(0,10),constraints:[p.avoids,p.family,p.region,`预算：${budgetNames[p.budget]}`].filter(Boolean),historicalYear:p.stage==='admission'?Number(p['history-year'])||null:null,rank:p.stage==='admission'&&/^\d+$/.test(String(p.rank||''))?Number(p.rank):null,keyword:p.stage==='admission'?p.keyword.trim():''};}
// 报告生成是异步任务：提交后轮询，完成后跳到报告页。
async function pollReportJob(jobId,onTick){const started=Date.now();for(;;){const seconds=Math.round((Date.now()-started)/1000);onTick(`正在检索官方事实、生成并复核报告，已用 ${seconds} 秒。通常需要一到三分钟，离开本页也没关系，完成后会保存在“我的账号”。`);await new Promise(r=>setTimeout(r,seconds<30?3000:5000));const response=await fetch('/api/reports/jobs/'+encodeURIComponent(jobId));const job=await response.json().catch(()=>({}));if(!response.ok)throw Error(job.message||'暂时读不到生成进度，请稍后在“我的账号”查看。');if(job.status==='done')return job;if(job.status==='failed')throw Error(job.message||'报告生成失败，请稍后重试。');if(Date.now()-started>8*60*1000)throw Error('生成时间比平时长，请稍后在“我的账号”查看结果。');}}
async function generateAiReport(){if(!currentReport)return;const button=$('[data-ai-report]'),status=$('[data-ai-report-status]');button.disabled=true;status.textContent='正在检索官方事实并生成复核报告，请稍候…';try{const p=currentReport.profile;const productId=p.stage==='selection'?'selection-starter-19-9':'admission-99';const response=await fetch('/api/reports/generate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({productId,reportRequestId:crypto.randomUUID(),profile:serverProfile(p)})});const data=await response.json().catch(()=>({}));if((response.status===202||response.status===409)&&data.jobId){const done=await pollReportJob(data.jobId,text=>{status.textContent=text;});location.assign('report-view.html?id='+encodeURIComponent(done.reportId));return;}if(!response.ok){if(response.status===401){sessionStorage.setItem('planning-login-draft',JSON.stringify(p));location.assign('auth.html?next='+encodeURIComponent(`planning.html?stage=${p.stage}`));return;}if(data.error==='ENTITLEMENT_REQUIRED'){status.innerHTML='高三志愿报告正在内测，凭内测码使用。 <a href="redeem.html?stage=admission">使用内测码 →</a>';button.disabled=false;return;}throw Error(data.message||'AI 报告暂时无法生成。');}location.assign(`report-view.html?id=${encodeURIComponent(data.reportId)}`);}catch(error){status.textContent=error.message;button.disabled=false;}}
function generateReport(p){
 const r={id:crypto.randomUUID(),version:1,algorithmVersion:E.version,createdAt:new Date().toISOString(),profile:p,facts:ownFacts(p),sources:structuredClone(sources),gate:subjectGate(p),restrictions:restrictionChecks(p),stage:p.stage};
 if(p.stage==='selection'){
  r.comparison=E.selectCombos(p);r.missing=['目标高校具体专业当届选科要求未核验','学校开班信息仅为家庭自述，需与学校确认'];
  r.missing=['学校开班信息仅为家庭自述，需与学校确认'];
  if(!r.gate.length||r.gate.some(x=>x.status!=='official_machine_checked'))r.missing.unshift('部分或全部目标高校具体专业当届选科要求未完成精确匹配');
  const portrait=portraitEvidence(p);if(!p['self-description'])r.missing.push('缺少孩子本人对兴趣与方向的表达，不能用家长意见替代');
  if(!p.interests)r.missing.push('兴趣缺少真实体验、持续时间或产出支持');
  if(!(p.experiences||[]).length)r.missing.push('尚无专业体验复盘；当前方向只能视为假设，不能据此作长期取舍');
  if(!p.teacher)r.missing.push('缺少带有观察场景和时间的教师反馈');
  if(portrait.level==='不足')r.missing.push('个人画像证据不足，本轮只适合提出体验与复评任务，不适合给孩子贴“适合/不适合”标签');
  if(!r.comparison.ranked)r.missing.push('学科数据不全或口径未确认，组合不作优劣排序');
  if(!p.targets)r.missing.push('尚未指定专业目标，无法评估专业通道取舍');
  r.actions=['与学校核对组合是否开班及选科截止时间；不要因本报告错过学校期限。','为每个方向完成一次可复盘的真实体验：读官方培养方案、旁听/访谈或做一个入门项目，记录投入时间、具体任务、感受和外部反馈。','请孩子、家长、任课教师分别填写取舍理由；保留分歧，不把任何一方意见自动当作事实。','在下一轮同口径考试后重新生成报告，查看变化；当届官方要求发布或取得后逐条复核。'];
 }else{
  const scope={province:p.province,year:p['history-year'],batch:p.batch,subjectTrack:p.track};
  r.evidence=E.researchRows(admissions,scope,p.keyword,Number(p.rank)||null).map(x=>({id:x.recordId,institution:x.institution.institutionName,program:x.program.programName,year:x.scope.year,plan:x.admission.planCount,minRank:x.admission.minRank,source:x.source}));
  r.dataAvailable=E.historyRows(admissions,scope).length>0;r.dataState=dataState;
  r.missing=['当届招生计划和专业选科、体检、单科、语种限制未接入','缺少连续三年的同口径位次和计划变化','专业培养、真实收费、专业级毕业去向未接入'];
  if(!r.dataAvailable)r.missing.unshift('所选省份 / 历史年 / 批次 / 位次口径暂无已接入数据，不能生成候选名单');
  r.actions=['按报考省份、当届年份、批次核对省级规则及目标学校招生章程。','核对专业代码与校区、选科要求、计划人数；改名、合并或新专业不可直接串联历年位次。','打开专业培养方案、收费公示及就业质量报告，记录具体年份、范围和样本。','用相同口径的历年投档与一分一段表研究变化，不直接将历史最低位次当作未来录取线。'];
 }
 if(p.budget==='low')r.actions.push('预算较紧：逐项计算学费、住宿与生活成本。奖助学金须查申请条件，不能默认一定获得。');
 if(p.family)r.actions.push('已记录家庭意见差异：先让孩子和家长分别说明依据，再决定下一轮验证任务。');
 if(p.avoids)r.actions.push('对照您记录的排斥项逐一查课程、培养路径与工作条件，未核实前不做自动排除。');
 return r;
}
const list=items=>'<ul>'+items.map(x=>`<li>${esc(x)}</li>`).join('')+'</ul>';
function renderReport(r){
 const p=r.profile;currentReport=r;$('#planning-report').hidden=false;$('#stale-warning').hidden=true;
 const gateHasOfficial=r.gate.some(x=>x.status==='official_machine_checked'),gateAllOfficial=r.gate.length>0&&r.gate.every(x=>x.status==='official_machine_checked');
 let body=`<p>${esc(provinceName(p.province))} · ${p.year}届 · ${r.stage==='selection'?'高一选科':'高三研究'} · ${esc(new Date(r.createdAt).toLocaleString('zh-CN'))}</p><div class="notice"><strong>${r.stage==='selection'?(gateAllOfficial?'本轮结论：已匹配目标的选科门槛，继续补全其他限制':'本轮结论：先比较组合，再补专业门槛证据'):'本轮结论：研究资料已整理，暂不形成可报名单'}</strong><p>${gateHasOfficial?'已匹配的选科门槛来自官方表的机器提取，仍需打开原文核对；招生计划、体检、单科、语种、校区和特殊资格未完成核验。':'目前没有完成当届专业门槛核验。'} 本报告不能用于确认报考资格，也不输出录取概率。</p></div><article class="report-card"><span class="report-tag">家庭输入 · 未经第三方核实</span><h3>孩子与家庭的当前画像</h3>${r.facts.map(([k,v])=>`<p><strong>${esc(k)}：</strong>${esc(v)}</p>`).join('')}</article>`;
 if(r.stage==='selection'){
  body+=`<article class="report-card"><span class="report-tag">系统推导 · ${r.comparison.ranked?'阶段性研究顺序':'并列比较，不作排序'}</span><h3>候选选科组合</h3><p>学校开班依据（家庭记录）：${esc(p['school-source']||'待确认')}。已勾选${r.comparison.total}个组合，${r.comparison.ranked?'按试用规则展示前3个研究方向':'展示全部勾选组合，顺序不表示优劣'}。</p>`;
  body+=r.comparison.rows.map((row,i)=>`<div class="report-card"><h3>${r.comparison.ranked?'研究方向 '+(i+1)+'：':''}${esc(row.combo.join(' + '))}</h3><div class="table-wrap"><table><thead><tr><th>科目</th><th>成绩证据</th><th>兴趣 / 负担</th><th>观察与下一步</th></tr></thead><tbody>${row.parts.map(part=>{const position=part.position===null?'无有效名次':`平均名次位置约 ${(100*part.position).toFixed(1)}%（越小越靠前）`;const trend=part.count<2?'不足两次，不判断趋势':part.change<-.03?'最后一次相对首次靠前':part.change>.03?'最后一次相对首次靠后':'首末位置变化较小';return `<tr><td>${esc(part.subject)}</td><td>${part.count}次有效记录；${position}；${p.comparable?trend:'口径未确认，暂不比较趋势'}</td><td>${part.interest||'未知'} / ${part.burden||'未知'}</td><td>${part.interest>=4&&part.burden>=4?'兴趣高但负担重，先与老师验证投入是否可持续':part.interest&&part.interest<=2?'兴趣较低，先体验课程再确定是否愿意长期投入':'结合目标专业课程继续验证'}</td></tr>`;}).join('')}</tbody></table></div><p><strong>保留与放弃：</strong>选择${esc(row.combo.join('、'))}，不选择${esc(E.subjects.filter(s=>(s!=='技术'||p.mode==='33-tech')&&!row.combo.includes(s)).join('、'))}。涉及这些科目的具体专业门槛仍需逐校核验，不直接据此判定专业可报或不可报。</p></div>`).join('')||'<p>选科模式或学校开班组合未确认，本次不生成组合建议。</p>';
  body+=`<details><summary>为什么这样比较？查看计算规则</summary><p>${esc(r.comparison.method)}</p><p>单次名次位置=(名次−1)/(参考人数−1)，多次取均值；兴趣=(1–5档−1)/4，负担可承受度=(5−负担档)/4。不比较原始分数，不预测省内赋分；家长意见和爱好文本未经结构化核验，不进入分数。</p></details></article>`;
 }else{
  body+=`<article class="report-card"><span class="report-tag">历史官方事实 · 保留原文位置</span><h3>历史专业研究记录</h3><p>${p['history-year']}年 · ${esc(provinceName(p.province))}。${p.rank?'按所填同口径历史位次与最低位次之差的绝对值排序':'按原表行号排列'}，最多8条；关键词：${esc(p.keyword||'未限定')}。结果不是目标院校推荐，未匹配选科、费用或未来年份。</p>`;
  if(r.evidence.length)body+=r.evidence.map(x=>`<div class="report-card"><strong>${esc(x.institution)} · ${esc(x.program)}</strong><p>${x.year}计划 ${esc(x.plan)} 人 · 历史最低位次 ${esc(x.minRank)}</p><a target="_blank" rel="noopener" href="${esc(safeUrl(x.source.sourceUrl))}">原表第${esc(x.source.sourceRow)}行 ↗</a><p class="muted">机器提取，待逐条人工复核。未来年份与专业组变动未匹配。</p></div>`).join('');
  else body+=`<p>${r.dataAvailable?'该关键词没有匹配记录，请换关键词；无结果不代表没有招生。':r.dataState==='error'?'数据加载失败，请刷新重试；未将故障当作没有招生。':'此口径未接入，未调用其他省份或年份数据替代。'}</p>`;
  body+='</article>';
 }
 const tasks=experienceTasks(p);body+=`<article class="report-card"><span class="report-tag">专业通道 · 官方事实 / 状态分级</span><h3>目标专业的选科门槛</h3>${r.gate.length?r.gate.map(x=>{if(x.status==='official_machine_checked')return `<div><p><strong>${esc(x.target)}：已匹配官方表（机器提取）</strong><br>${esc(x.reason)}</p>${x.matches.map(rule=>`<p>要求：${esc(rule.originalRequirement)} · <a href="${esc(safeUrl(rule.source.url))}#page=${rule.source.sourcePage}" target="_blank" rel="noopener">${esc(rule.source.locator)} ↗</a></p>`).join('')}<div class="table-wrap"><table><thead><tr><th>学校实际开设组合</th><th>选科门槛</th><th>结果</th></tr></thead><tbody>${x.comboResults.map(row=>`<tr><td>${esc(row.combo.join(' + '))}</td><td>${esc(row.rules.map(y=>y.rule.originalRequirement).join('；'))}</td><td>${row.pass?'满足该表选科要求':'不满足该表选科要求'}</td></tr>`).join('')}</tbody></table></div></div>`;return `<p><strong>${esc(x.target)}：${x.status==='needs_institution'?'需要补高校名称':'未知'}</strong><br>${esc(x.reason)}${x.catalogue?`<br>目录事实：2026年专业代码 ${esc(x.catalogue.code)}，${esc(x.catalogue.category)}。<a href="${esc(safeUrl(x.catalogue.sourceUrl))}" target="_blank" rel="noopener">官方目录第${x.catalogue.sourcePage}页 ↗</a>（不能据此判断当届选科要求）`:''}</p>`;}).join(''):'<p>尚未指定目标，请先选择想了解的专业与高校。</p>'}<p>不展示虚构的可报专业覆盖率。选科要求通过也不等于满足全部录取条件。</p></article>${tasks.length?`<article class="report-card"><span class="report-tag">体验任务 · 家庭自行执行</span><h3>把目标变成可验证的体验</h3><p>以下是探索任务，不是录取要求，也不能凭一次完成情况判定适合与否。完成后把事实与感受写回“专业体验与复盘”。</p>${tasks.map(item=>`<h4>${esc(item.goal)}</h4>${list(item.tasks)}`).join('')}</article>`:''}<article class="report-card"><h3>这份报告还缺哪些证据</h3>${list(r.missing)}</article><article class="report-card"><span class="report-tag">规则整理建议 · 非AI生成</span><h3>下一步验证与复评</h3>${list(r.actions)}<p>约定复评日期：${esc(p['review-date']||'尚未约定')}（仅本机记录，无自动提醒）。</p></article><article class="report-card"><h3>官方来源与适用边界</h3><p>以下通用入口是找资料的起点，不能冒充目标专业的具体证据。文中历史政策只适用其对应地区和年份。</p>${r.sources.map(s=>`<p><a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener">${esc(s.title)} ↗</a><br><small>${esc(s.use)}</small></p>`).join('')}</article><p class="muted">算法版本 ${esc(r.algorithmVersion)} · AI建议未启用 · 数据不足时不输出确定性结论。儿童的兴趣和表现可以变化，本报告支持家庭讨论，不替代孩子本人决定。</p>`;
 const restrictionHtml=r.restrictions?.length?`<article class="report-card"><span class="report-tag">限制条件 · 待逐校核验</span><h3>报考限制条件核验卡</h3><p>以下项目尚未从目标高校对应届别招生章程逐条提取；“待核验”不代表存在限制，也不代表没有限制。未核验前不能确认可报。</p>${r.restrictions.map(card=>`<div><h4>${esc(card.target)}</h4>${list(card.items)}<p>${card.sources.map(([title,url])=>`<a href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(title)} ↗</a>`).join(' · ')}</p></div>`).join('')}</article>`:'';
 body=body.replace('<article class="report-card"><h3>这份报告还缺哪些证据</h3>',restrictionHtml+'<article class="report-card"><h3>这份报告还缺哪些证据</h3>');
 body+=paidReportPath(r.stage);
 $('#report-body').innerHTML=body;$('[data-ai-report]')?.addEventListener('click',generateAiReport);$('#planning-report').scrollIntoView({behavior:'smooth'});
}
$('#planning-form').onsubmit=async e=>{e.preventDefault();$('#form-error').textContent='';try{const p=readProfile();validateProfile(p);
 const response=await fetch('/api/me');const access=await response.json().catch(()=>({}));
 if(response.status===401){sessionStorage.setItem('planning-login-draft',JSON.stringify(p));location.assign('auth.html?next='+encodeURIComponent('planning.html?stage='+p.stage));return;}
 if(!response.ok)throw Error(access.message||'暂时无法验证登录状态。');
 if(dataState==='loading')throw Error('官方资料目录仍在加载，请稍后生成。');renderReport(generateReport(p));}catch(error){$('#form-error').textContent=error.message;}};
function readHistory(){try{const value=JSON.parse(localStorage.getItem(storageKey));return Array.isArray(value)?value.filter(r=>r?.version===1&&r.profile&&Array.isArray(r.facts)&&Array.isArray(r.sources)&&Array.isArray(r.gate)&&Array.isArray(r.missing)&&Array.isArray(r.actions)&&(r.stage==='selection'?Array.isArray(r.comparison?.rows):r.stage==='admission'&&Array.isArray(r.evidence))):[];}catch{return [];}}
function writeHistory(items){try{localStorage.setItem(storageKey,JSON.stringify(items));return true;}catch{$('#save-status').textContent='浏览器无法保存，可能已满或被禁用。请下载报告档案或保存PDF；此次未保存。';return false;}}
function renderHistory(){const items=readHistory();$('#history-list').innerHTML=items.length?items.map((r,i)=>`<div class="history-row"><strong>${r.stage==='selection'?'高一选科':'高三研究'} · ${esc(provinceName(r.profile.province))} ${esc(r.profile.year)}届</strong><span>${esc(new Date(r.createdAt).toLocaleString('zh-CN'))}</span><button data-open="${i}">重新打开</button><button data-delete="${i}">删除</button></div>`).join(''):'<p>还没有保存的报告。登录后生成资料，即可在本浏览器存档。</p>';}
$('#save-report').onclick=()=>{if(!currentReport)return;const rows=readHistory().filter(r=>r.id!==currentReport.id);rows.unshift(currentReport);if(writeHistory(rows.slice(0,20))){renderHistory();$('#save-status').textContent='已保存生成时的输入、分析和来源快照；表单后续变化不会覆盖该报告。';}};
function restoreProfile(p){fields.forEach(k=>{if(p[k]!==undefined)$('#'+k).value=p[k];});[...document.querySelectorAll('.experience-log')].forEach((el,i)=>el.value=p.experiences?.[i]||'');renderCombos(p.combos);$('#comparable').checked=p.comparable;E.subjects.forEach((s,i)=>{const a=p.academics?.[s];$('#interest-'+i).value=a?.interest||'';$('#burden-'+i).value=a?.burden||'';[0,1,2].forEach(n=>{$(`#rank-${i}-${n}`).value=a?.exams?.[n]?.rank||'';$(`#total-${i}-${n}`).value=a?.exams[n]?.total||'';});});updateStage();}
$('#history-list').onclick=e=>{const open=e.target.closest('[data-open]'),del=e.target.closest('[data-delete]'),items=readHistory();if(open){const r=items[Number(open.dataset.open)];restoreProfile(r.profile);renderReport(r);}if(del){if(!confirm('删除这份本浏览器保存的报告？此操作无法撤销。'))return;items.splice(Number(del.dataset.delete),1);if(writeHistory(items)){renderHistory();$('#history-comparison').innerHTML='';}}};
$('#compare-history').onclick=()=>{const items=readHistory().filter(r=>r.stage===$('#stage').value&&r.profile.province===$('#province').value&&r.profile.year===Number($('#year').value)).slice(0,2);if(items.length<2){$('#history-comparison').textContent='需要至少两份同阶段、同省份、同届别报告。生成新报告后保存，再比较。';return;}const confidence={unknown:'尚未判断',explore:'主要在探索',tentative:'有倾向，待验证',clear:'方向明确，仍待证据修正'};const rows=[['生成时间',...items.map(r=>new Date(r.createdAt).toLocaleString('zh-CN'))],['孩子本人表达',...items.map(r=>r.profile['self-description']||'未填')],['方向把握',...items.map(r=>confidence[r.profile['direction-confidence']]||'尚未判断')],['兴趣经历',...items.map(r=>r.profile.interests||'未填')],['专业体验复盘',...items.map(r=>r.profile.experiences?.length?`${r.profile.experiences.length} 次：${r.profile.experiences.join('；')}`:'未填')],['教师观察',...items.map(r=>r.profile.teacher||'未填')],['画像证据',...items.map(r=>{const e=portraitEvidence(r.profile);return `${e.level}（${e.present}/6 类）`;})],['目标',...items.map(r=>r.profile.targets||'未填')],['排斥项 / 边界',...items.map(r=>r.profile.avoids||'未填')],['家庭分歧',...items.map(r=>r.profile.family||'未填')],['预算',...items.map(r=>budgetNames[r.profile.budget])],['组合 / 数据',...items.map(r=>r.stage==='selection'?r.comparison.rows.map(x=>x.combo.join('+')).join('；'):`${r.evidence.length}条历史研究记录`)],['复评日期',...items.map(r=>r.profile['review-date']||'未填')]];$('#history-comparison').innerHTML='<p>左列为较新的报告。这里只展示输入与证据的变化，不将方向改变、体验次数增加或意见不同解释为进步、退步或适合程度。</p><div class="table-wrap"><table><thead><tr><th>项目</th><th>本次</th><th>上次</th></tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(c=>`<td>${esc(c)}</td>`).join('')+'</tr>').join('')+'</tbody></table></div>';};
async function downloadAccess(){
 if(!currentReport)return false;
 try{
  const response=await fetch('/api/download-access?stage='+currentReport.stage+'&province='+encodeURIComponent(currentReport.profile.province));
  if(response.ok)return true;
  if(response.status!==401&&response.status!==403)throw Error('下载授权服务暂不可用，请稍后重试。');
  sessionStorage.setItem('planning-download-draft',JSON.stringify(currentReport));
  if(response.status===403&&window.openPayModal){window.openPayModal({stage:currentReport.stage,next:'planning.html?stage='+currentReport.stage});return false;}
  location.assign(response.status===401?'auth.html?next='+encodeURIComponent('planning.html?stage='+currentReport.stage):'redeem.html?stage='+currentReport.stage);return false;
 }catch(error){$('#save-status').textContent=error.message;return false;}
}
$('#print-report').onclick=async()=>{if(await downloadAccess())window.print();};
$('#export-report').onclick=async()=>{if(!await downloadAccess())return;const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(currentReport,null,2)],{type:'application/json;charset=utf-8'}));a.href=url;a.download='家庭成长规划-'+currentReport.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
async function loadData(){
 try{const response=await fetch('data/planning-sources.json');if(!response.ok)throw Error();const data=await response.json();sources=data.sources;renderSources();}catch{$('#source-list').textContent='来源目录暂时无法加载，请刷新重试。';}
 try{const response=await fetch('data/province-source-registry.json');if(!response.ok)throw Error();const data=await response.json();if(!Array.isArray(data.provinces)||data.provinces.length!==31)throw Error();intakeRegistry=data;renderRegistry();}catch{$('#collection-status').textContent='全国采集台账暂时无法加载。';}
 // 大体积原始提取包不再随网页分发：正式版由 Worker 从 D1 读取人工核验后的事实。
 // 这样避免浏览器下载几十 MB 的未审核记录，也不会突破 Cloudflare 静态资源限制。
 requirements=[];
 requirementMeta=null;
 admissions=[];
 dataState='pending';
 $('#load-status').textContent='全国选科要求与历史投档数据正在按省份、届别、院校和专业逐批入库审核。生成正式 AI 报告时仅使用已核对、可回溯官方链接的事实；未核验数据不会被当作结论。';
 try{const response=await fetch('/api/data-coverage');if(!response.ok)throw Error();const data=await response.json();if(!data.coverage?.byProvince||typeof data.coverage.byProvince!=='object')throw Error();verifiedCoverage=data.coverage.byProvince;}catch{coverageFailed=true;}renderVerifiedCoverage();
}
function renderMajors(){const q=$('#major-search').value.trim();if(!q){$('#major-status').textContent=`已导入 ${catalogue.length} 个目录专业。请输入关键词或点击上方方向标签开始探索。`;$('#major-results').innerHTML='';return;}const rows=catalogue.filter(x=>`${x.code}${x.name}${x.category}`.includes(q));$('#major-status').textContent=`已导入 ${catalogue.length} 个目录专业；匹配 ${rows.length} 个，展示前30个。`;$('#major-results').innerHTML=rows.slice(0,30).map(x=>`<article class="report-card"><h3>${esc(x.name)}</h3><p>${esc(x.code)} · ${esc(x.category)}</p><p>${esc(x.originalText)}</p><a href="${esc(safeUrl(x.sourceUrl))}" target="_blank" rel="noopener">官方目录PDF第${x.sourcePage}页 ↗</a> · <a href="data/major-catalogue-2026.pdf#page=${x.sourcePage}" target="_blank" rel="noopener">本机原文副本 ↗</a><p class="muted">机器提取，未核验具体高校招生、选科、成本与就业。</p><button data-add-major="${esc(x.code)}">加入我的探索目标</button></article>`).join('')||'<p>没有找到，请尝试其他关键词。</p>';}
$('#major-search').oninput=renderMajors;
document.querySelectorAll('[data-major-query]').forEach(b=>b.onclick=()=>{$('#major-search').value=b.dataset.majorQuery;renderMajors();});
$('#major-results').onclick=e=>{const b=e.target.closest('[data-add-major]');if(!b)return;const row=catalogue.find(x=>x.code===b.dataset.addMajor),targets=$('#targets').value.split('\n').map(x=>x.trim()).filter(Boolean);if(!row||targets.includes(row.name))return;if(targets.length>=10){$('#major-status').textContent='已达10个探索目标，请先整理现有目标。';return;}targets.push(row.name);$('#targets').value=targets.join('\n');$('#targets').dispatchEvent(new Event('input',{bubbles:true}));$('#major-status').textContent=`已将${row.name}加入表单中的探索目标；重新生成报告后生效。`;};
fetch('data/major-catalogue-2026.json').then(r=>{if(!r.ok)throw Error();return r.json();}).then(data=>{catalogue=data.records;renderMajors();}).catch(()=>{$('#major-status').textContent='专业目录未加载成功，请刷新重试；可通过官方PDF查看。';});
const entryParams=new URLSearchParams(location.search);if(entryParams.get('stage')==='admission'){$('#stage').value='admission';$('#year').value=2027;}if(E.provinces.some(x=>x.code===entryParams.get('province')))$('#province').value=entryParams.get('province');
renderCombos();updateStage();renderHistory();loadData();
try{
 const draft=sessionStorage.getItem('planning-login-draft');if(draft){restoreProfile(JSON.parse(draft));sessionStorage.removeItem('planning-login-draft');$('#form-error').textContent='已恢复填写内容，请点击生成资料。';}
 const saved=sessionStorage.getItem('planning-download-draft');if(saved){const report=JSON.parse(saved);restoreProfile(report.profile);renderReport(report);sessionStorage.removeItem('planning-download-draft');$('#save-status').textContent='已恢复资料，请点击下载或打印。';}
}catch{$('#form-error').textContent='暂存资料无法恢复，请重新填写。';}
