'use strict';
const $=selector=>document.querySelector(selector),esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),safeUrl=value=>{try{const url=new URL(value);return url.protocol==='https:'?url.href:'#';}catch{return '#';}};
const api=location.origin+'/api';
let queue=[];
async function getJson(url,options={}){const response=await fetch(url,{credentials:'same-origin',...options}),data=await response.json().catch(()=>({}));if(response.status===401)$('#login-hint').hidden=false;if(!response.ok)throw Error(data.message||'请求失败。');return data;}
async function loadProvinces(){try{const response=await fetch('data/province-source-registry.json');const data=await response.json();if(!response.ok||!Array.isArray(data.provinces))throw Error();const select=$('#province');select.insertAdjacentHTML('beforeend',data.provinces.map(item=>`<option value="${esc(item.code)}">${esc(item.name)}</option>`).join(''));}catch{/* 审核台仍可按全部省份读取队列 */}}
async function loadSummary(){try{const data=await getJson(`${api}/internal/fact-candidates/summary`);const byProvince=new Map();data.items.forEach(item=>{const current=byProvince.get(item.province_code)||{pending:0,approved:0,rejected:0};current[item.review_status]=(current[item.review_status]||0)+item.count;byProvince.set(item.province_code,current);});const rows=[...byProvince].map(([province,counts])=>`<li><strong>${esc(province)}</strong>：待审 ${counts.pending||0} · 通过 ${counts.approved||0} · 驳回 ${counts.rejected||0}</li>`).join('');$('#queue-summary').innerHTML=`<span class="report-tag">全国审核进度</span><h3>候选 ${data.totals.all} 条 · 待审 ${data.totals.pending} 条 · 已通过 ${data.totals.approved} 条</h3><p>“通过”才可进入正式事实库。一个省的已通过选科要求达到开通门槛后，家长才能生成该省的高一报告。</p><details><summary>按省查看</summary><ul>${rows||'<li>暂无候选记录</li>'}</ul></details>`;}catch(error){$('#queue-summary').textContent=error.message;}}

/* ---------- 按页对照审核 ---------- */
let pages=[],current=null,pageItems=[];
const statusText={pending:'待审',approved:'已通过',rejected:'已驳回'};
async function loadPages(){
  const province=$('#province').value;
  $('#page-list').innerHTML='';
  if(!province){$('#page-status').textContent='请先在上面选择省份（山东、浙江已导入带 PDF 页码的逐专业选科要求）。';$('#page-review').hidden=true;return;}
  $('#page-status').textContent='正在查找待审页…';
  try{
    const data=await getJson(`${api}/internal/fact-candidates/pages?${new URLSearchParams({province,keyword:$('#keyword').value.trim()})}`);
    pages=data.pages;
    if(!pages.length){$('#page-status').textContent='这个省份（在当前关键词下）没有待审页了。';$('#page-review').hidden=true;return;}
    $('#page-status').textContent=`以下是接下来 ${pages.length} 个还有待审记录的页（括号内为待审条数，带 ! 的页有机器标记）：`;
    $('#page-list').innerHTML=pages.map((p,i)=>`<button data-i="${i}">第${p.source_page}页（${p.pending}${p.flagged?' !':''}）</button>`).join('');
    openPage(pages[0]);
  }catch(error){$('#page-status').textContent=error.message;}
}
async function openPage(page){
  current=page;
  [...$('#page-list').children,...$('#sample-list').children].forEach(button=>button.classList.toggle('current',pages[button.dataset.i]===page));
  $('#batch-status').textContent='';$('#batch-confirmed').checked=false;
  try{
    const data=await getJson(`${api}/internal/fact-candidates/page?${new URLSearchParams({snapshot:page.snapshot_id,page:page.source_page})}`);
    pageItems=data.items;
    if(!pageItems.length)throw Error('这一页没有候选记录。');
    const first=pageItems[0];
    $('#page-review').hidden=false;
    $('#page-title').textContent=`官方 PDF 第 ${page.source_page} 页 · ${pageItems.length} 条记录`;
    $('#page-source').innerHTML=`数据快照 ${esc(page.snapshot_version||page.snapshot_id)} · <a target="_blank" rel="noopener" href="${esc(safeUrl(first.sourceUrl))}">官方原始文件 ↗</a>`;
    // 每次换页重建 iframe：只改 #page 时浏览器的 PDF 查看器不一定跳页。
    const holder=$('#pdf-holder');holder.replaceChildren();
    if(first.reviewCopy){const frame=document.createElement('iframe');frame.title='官方 PDF 原文';frame.src=`${first.reviewCopy}#page=${page.source_page}&navpanes=0&view=FitH`;holder.append(frame);}
    else holder.innerHTML=`<p>没有本地原文副本，请点击右侧“官方原始文件”并翻到第 ${page.source_page} 页。</p>`;
    $('#page-rows').innerHTML=pageItems.map((item,i)=>{
      const pending=item.reviewStatus==='pending',flagged=item.checkFlags.length>0;
      return `<tr class="${flagged?'flagged':''} ${pending?'':'done'}"><td><input type="checkbox" class="row-check" data-i="${i}" ${pending&&!flagged?'checked':''} ${pending?'':'disabled'}></td><td>${esc(item.institution)}${item.institutionCode?`<br><small>${esc(item.institutionCode)}</small>`:''}</td><td>${esc(item.programCode)}</td><td>${esc(item.program)}</td><td>${esc(item.requirement)}${flagged?`<div class="flag">机器标记：${esc(item.checkFlags.join('；'))}</div>`:''}</td><td>${esc(statusText[item.reviewStatus]||item.reviewStatus)}</td></tr>`;
    }).join('');
    $('#batch-note').value=`已对照官方 PDF 第 ${page.source_page} 页逐行核对院校、专业代码、专业名称与选考要求。`;
    updateCount();
  }catch(error){$('#page-status').textContent=error.message;}
}
const selectedIds=()=>[...document.querySelectorAll('.row-check:checked')].map(box=>pageItems[box.dataset.i].id);
function updateCount(){const n=selectedIds().length;$('#approve-selected').textContent=`通过勾选的 ${n} 条`;$('#reject-selected').textContent=`驳回勾选的 ${n} 条`;$('#approve-selected').disabled=$('#reject-selected').disabled=!n;}
async function submitBatch(status){
  const ids=selectedIds(),note=$('#batch-note').value.trim();
  if(!ids.length)return;
  if(!$('#batch-confirmed').checked){$('#batch-status').textContent='请先勾选“我已打开左侧官方原文，逐行核对了勾选的记录”。';return;}
  if(status==='rejected'&&!confirm(`确定驳回这 ${ids.length} 条？驳回后不会进入报告。`))return;
  $('#approve-selected').disabled=$('#reject-selected').disabled=true;$('#batch-status').textContent='正在保存…';
  try{
    const data=await getJson(`${api}/internal/fact-candidates/review-batch`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({ids,status,note,confirmedSource:true})});
    $('#batch-status').textContent=`已保存 ${data.result.reviewed} 条${data.result.skipped?`，${data.result.skipped} 条已被处理过、跳过`:''}。`;
    loadSummary();
    const left=await getJson(`${api}/internal/fact-candidates/page?${new URLSearchParams({snapshot:current.snapshot_id,page:current.source_page})}`);
    const pageDone=!left.items.some(item=>item.reviewStatus==='pending');
    if(mode==='sample'){await loadSample(pageDone);return;}
    if(!pageDone)openPage(current);else setTimeout(nextPage,600);
  }catch(error){$('#batch-status').textContent=error.message;updateCount();}
}
function nextPage(){
  const i=pages.indexOf(current);
  if(mode==='sample'){const next=pages.find((p,k)=>k>i&&p.pending>0)||pages.find(p=>p.pending>0);if(next)openPage(next);return;}
  if(i>=0&&i<pages.length-1)openPage(pages[i+1]);else loadPages();
}

/* ---------- 随机抽查与批量通过 ---------- */
const provinceNames={SD:'山东',ZJ:'浙江',BJ:'北京'};
let snapshots=[],lastSample=null;
const snap=()=>snapshots[$('#snapshot').value];
async function loadSnapshots(){
  try{
    snapshots=(await getJson(`${api}/internal/fact-candidates/snapshots`)).snapshots;
    const keep=$('#snapshot').value;
    $('#snapshot').innerHTML=snapshots.length?snapshots.map((s,i)=>`<option value="${i}">${esc(provinceNames[s.province_code]||s.province_code)} · ${esc(s.version)}（${s.total} 条，待审 ${s.pending}）</option>`).join(''):'<option value="">暂无逐页数据</option>';
    if(keep&&snapshots[keep])$('#snapshot').value=keep;
    if(snapshots.length)await loadSample();
  }catch(error){$('#sample-status').textContent=error.message;}
}
async function loadSample(advance=false){
  const s=snap();if(!s)return;
  try{renderSample((await getJson(`${api}/internal/fact-candidates/sample?${new URLSearchParams({snapshot:s.snapshot_id})}`)).sample,s,advance);}catch(error){$('#sample-status').textContent=error.message;}
}
async function drawSampleClick(){
  const s=snap();if(!s)return;
  if(!confirm('抽取后不能重抽。确定为“'+(provinceNames[s.province_code]||s.province_code)+' · '+s.version+'”抽取随机页吗？'))return;
  $('#draw-sample').disabled=true;
  try{renderSample((await getJson(`${api}/internal/fact-candidates/sample`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({snapshotId:s.snapshot_id})})).sample,s,true);}
  catch(error){$('#sample-status').textContent=error.message;}finally{$('#draw-sample').disabled=false;}
}
function renderSample(sample,s,advance){
  lastSample=sample;
  $('#draw-sample').hidden=sample.drawn;
  if(!sample.drawn){
    $('#sample-status').innerHTML=`这个快照共 <strong>${s.total}</strong> 条、${s.pages} 页。点“抽取随机页”后，系统把全部页按顺序分成若干段、每段随机抽 1 页（约 20–50 页，1,500 条左右），覆盖文件的前、中、后部分。抽取后不能重抽。`;
    $('#sample-list').innerHTML='';$('#bulk-box').hidden=true;$('#page-review').hidden=true;return;
  }
  const done=sample.pages.filter(p=>p.pending===0).length;
  $('#sample-status').innerHTML=`已随机抽取 <strong>${sample.pages.length}</strong> 页、共 ${sample.sampledRecords} 条；已核对完 <strong>${done}</strong> 页。${sample.problems?`<br><strong style="color:#b3261e">发现 ${sample.problems} 条与原文不一致。</strong>`:''}点下面的页码开始核对（绿色＝已完成）。`;
  pages=sample.pages.map(p=>({snapshot_id:s.snapshot_id,snapshot_version:s.version,source_page:p.page,pending:p.pending,flagged:0,problems:p.problems}));
  $('#sample-list').innerHTML=pages.map((p,i)=>`<button data-i="${i}" class="${p.problems?'problem':p.pending===0?'done':''}">第${p.source_page}页${p.pending===0?' ✓':''}</button>`).join('');
  const box=$('#bulk-box');box.hidden=false;box.classList.toggle('blocked',!sample.clean);
  $('#bulk-confirmed').checked=false;$('#bulk-status').textContent='';
  const confirmRow=$('#bulk-confirmed').closest('label');
  if(!sample.clean){
    $('#bulk-title').textContent='抽查发现不一致，不能批量通过';
    $('#bulk-text').textContent=`抽中的页里有 ${sample.problems} 条你驳回了（不含机器标记的重复行）。这说明提取可能有系统性问题：请把页码记下来交给开发者排查，修好后重新导入再抽查。`;
    confirmRow.hidden=true;$('#bulk-approve').disabled=true;
  }else if(!sample.complete){
    $('#bulk-title').textContent=`还有 ${sample.pages.length-done} 页没核对完`;
    $('#bulk-text').textContent='全部抽查页核对完、且全部与原文一致后，这里可以把剩余记录批量通过。';
    confirmRow.hidden=true;$('#bulk-approve').disabled=true;
  }else{
    const bound=(sample.errorRateUpperBound*100).toFixed(2);
    $('#bulk-title').textContent=sample.bulkEligible?`抽查全部一致，可以批量通过剩余 ${sample.bulkEligible} 条`:'这个快照已经没有可批量通过的记录';
    $('#bulk-text').textContent=`抽查 ${sample.sampledRecords} 条零错误：按统计上的“三分法则”，有 95% 的把握整批错误率低于 ${bound}%。${sample.flaggedPending?`机器标记的 ${sample.flaggedPending} 条不在批量范围内，请到“按页对照审核”或“逐条审核”单独处理。`:''}`;
    $('#bulk-confirm-text').textContent=`我已完成 ${sample.pages.length} 页随机抽查且全部与官方原文一致，同意其余 ${sample.bulkEligible} 条按机器逐条比对结果批量通过（审核记录会注明“抽查后批量通过、未逐条人工查看”）。`;
    confirmRow.hidden=!sample.bulkEligible;$('#bulk-approve').disabled=!sample.bulkEligible;
  }
  if(!pages.length)return;
  const stillThere=current&&pages.find(p=>p.snapshot_id===current.snapshot_id&&p.source_page===current.source_page);
  if(advance||!stillThere){const next=pages.find(p=>p.pending>0);if(next)openPage(next);else if(stillThere)openPage(stillThere);else $('#page-review').hidden=true;}
  else openPage(stillThere);
}
async function bulkApproveClick(){
  const s=snap();if(!s||!lastSample)return;
  if(!$('#bulk-confirmed').checked){$('#bulk-status').textContent='请先勾选上面的确认。';return;}
  if(!confirm(`确定批量通过 ${lastSample.bulkEligible} 条？通过后这些记录会进入 AI 报告。`))return;
  $('#bulk-approve').disabled=true;$('#bulk-status').textContent='正在批量写入，可能需要几十秒…';
  try{
    const result=(await getJson(`${api}/internal/fact-candidates/bulk-approve`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({snapshotId:s.snapshot_id,confirmed:true})})).result;
    $('#bulk-status').textContent=`已通过 ${result.approved} 条。${result.flaggedPending?`还有 ${result.flaggedPending} 条机器标记的记录需要单独处理。`:''}`;
    loadSummary();await loadSnapshots();
  }catch(error){$('#bulk-status').textContent=error.message;$('#bulk-approve').disabled=false;}
}
async function jumpTo(){const n=Number($('#jump-page').value);if(!n||!pages.length&&!current){$('#page-status').textContent='请先点“查找待审页”。';return;}const base=current||pages[0];openPage({...base,source_page:n,pending:0,flagged:0});}

/* ---------- 逐条审核（原有方式，用于政策、限制、费用等少量记录） ---------- */
function card(item){return `<article class="report-card" data-id="${esc(item.id)}"><span class="report-tag">${esc(item.province_code)} · ${esc(item.stage)} · ${esc(item.fact_type)}</span><h3>${esc(item.claim)}</h3><p><strong>状态：</strong>机器提取待人工核验。请以原始官方文件为准。</p><p><a target="_blank" rel="noopener" href="${esc(safeUrl(item.source_url))}">打开原始来源 ↗</a><br><small>${esc(item.source_publisher)} · ${esc(item.source_locator)} · 数据快照 ${esc(item.snapshot_version)}</small></p><label>审核结论<select class="decision"><option value="approved">通过：原文核对一致</option><option value="rejected">驳回：与原文不一致/无法确认</option></select></label><label>核对说明<textarea class="note" maxlength="1000" placeholder="记录核对的页码、字段、差异或通过范围" required></textarea></label><label class="check"><input class="confirmed" type="checkbox">我已打开原始官方来源并逐项核对。</label><button class="primary submit-review">提交审核结果</button><p class="review-status" role="status"></p></article>`;}
async function load(){ $('#status').textContent='正在读取审核队列…';$('#login-hint').hidden=true;try{const params=new URLSearchParams({province:$('#province').value,factType:$('#factType').value,limit:'30'}),data=await getJson(`${api}/internal/fact-candidates?${params}`);queue=data.items;$('#queue').innerHTML=queue.length?queue.map(card).join(''):'<p>当前筛选条件下没有待审核记录。</p>';$('#status').textContent=`已载入 ${queue.length} 条候选记录。`; }catch(error){$('#queue').innerHTML='';$('#status').textContent=error.message;}}
$('#queue').onclick=async event=>{const button=event.target.closest('.submit-review');if(!button)return;const cardNode=button.closest('[data-id]'),status=cardNode.querySelector('.review-status'),input={status:cardNode.querySelector('.decision').value,note:cardNode.querySelector('.note').value.trim(),confirmedSource:cardNode.querySelector('.confirmed').checked};button.disabled=true;status.textContent='正在保存审核结果…';try{await getJson(`${api}/internal/fact-candidates/${encodeURIComponent(cardNode.dataset.id)}/review`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});status.textContent='已保存。';setTimeout(load,500);}catch(error){status.textContent=error.message;button.disabled=false;}};

/* ---------- 切换与事件 ---------- */
let mode='sample';
function setMode(next){
  mode=next;current=null;pages=[];$('#page-review').hidden=true;
  for(const name of ['sample','page','single']){$('#mode-'+name).setAttribute('aria-pressed',String(next===name));$('#'+name+'-mode').hidden=next!==name;}
  $('#province-bar').hidden=next==='sample';
  if(next==='sample')loadSnapshots();else if(next==='page')loadPages();else load();
}
$('#mode-sample').onclick=()=>setMode('sample');$('#mode-page').onclick=()=>setMode('page');$('#mode-single').onclick=()=>setMode('single');
$('#snapshot').onchange=()=>{current=null;loadSample(true);};$('#draw-sample').onclick=drawSampleClick;$('#bulk-approve').onclick=bulkApproveClick;
$('#sample-list').onclick=event=>{const button=event.target.closest('button[data-i]');if(button)openPage(pages[button.dataset.i]);};
$('#province').onchange=()=>mode==='page'?loadPages():load();$('#factType').onchange=load;$('#reload').onclick=()=>{loadSummary();load();};
$('#load-pages').onclick=loadPages;$('#keyword').onkeydown=event=>{if(event.key==='Enter')loadPages();};$('#jump').onclick=jumpTo;
$('#page-list').onclick=event=>{const button=event.target.closest('button[data-i]');if(button)openPage(pages[button.dataset.i]);};
$('#page-rows').onchange=updateCount;$('#check-all').onchange=event=>{document.querySelectorAll('.row-check:not(:disabled)').forEach(box=>{box.checked=event.target.checked;});updateCount();};
$('#approve-selected').onclick=()=>submitBatch('approved');$('#reject-selected').onclick=()=>submitBatch('rejected');$('#next-page').onclick=nextPage;
loadProvinces().finally(()=>{const params=new URLSearchParams(location.search),preset=params.get('province');if(preset)$('#province').value=preset;loadSummary();setMode(params.get('mode')||(preset?'page':'sample'));});
