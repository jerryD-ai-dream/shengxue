const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
// ISO 时间戳直接摊在家长面前不好读，统一成「2026/11/15 21:50」（本地时区）。
const fmtTime = value => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const reportId = new URLSearchParams(location.search).get('id');
if (!reportId) { $('#report-status').textContent = '缺少报告编号。'; } else {
  fetch(`${location.origin}/api/reports/${encodeURIComponent(reportId)}`, { credentials: 'same-origin' }).then(async response => { const body = await response.json().catch(()=>({})); if (!response.ok) throw new Error(body.message || '无法读取报告。'); return body.report; }).then(report => {
    $('#report-status').textContent = `生成于 ${fmtTime(report.createdAt)} · 使用事实快照 ${report.factSnapshotVersion}`;
    const content = report.report || {};
    const stage = report.stage || (String(report.derived?.productId || '').startsWith('selection') ? 'selection' : 'admission');
    const askToPay = () => window.openPayModal ? window.openPayModal({ stage, next: 'report-view.html?id=' + reportId }) : location.assign('redeem.html?stage=' + stage);
    const download=document.createElement('button');download.textContent=report.unlocked===false?'下载完整报告':'下载资料（HTML 文件，可打印成 PDF）';download.type='button';download.className='rv-download';if(report.unlocked===false)download.dataset.unlock='1';
    download.onclick=async()=>{
      download.disabled=true;
      try{
        const response=await fetch('/api/reports/'+encodeURIComponent(reportId)+'/download');
        if(response.status===403){askToPay();return;}
        if(!response.ok)throw Error('下载失败，请检查登录状态后重试。');
        const link=document.createElement('a'),url=URL.createObjectURL(await response.blob());link.href=url;link.download='升学有据-规划资料-'+reportId.slice(0,8)+'.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }catch(error){$('#report-status').textContent=error.message;}finally{download.disabled=false;}
    };$('#report-detail').before(download);
    $('#report-detail').innerHTML = `
      <p class="rv-summary">${esc(content.summary || '报告摘要')}</p>
      <div id="rv-analysis"></div>
      <section class="rv-section"><h3>${content.analysis ? 'AI 解读' : '关键发现'}</h3>
        ${(content.findings || []).map(item => `<article class="rv-card"><strong>${esc(item.title)}</strong><p>${esc(item.analysis)}</p><small>依据：${esc((item.evidenceIds || []).join('、'))}</small></article>`).join('') || '<p class="muted">暂无。</p>'}
      </section>
      <section class="rv-section"><h3>${content.analysis?.kind === 'admission' ? '出分前后可以做的核实' : content.analysis ? '接下来一两个月可以一起做的' : '下一步行动'}</h3>
        ${(content.actions || []).map(item => `<article class="rv-card rv-action"><span class="rv-badge">${esc(({ high: '优先做', medium: '接着做', low: '有空再做' })[item.priority] || item.priority || '建议')}</span><p>${esc(item.action)}</p></article>`).join('') || '<p class="muted">暂无。</p>'}
      </section>
      <div id="rv-support"></div>
      <section class="rv-section"><h3>待核验项</h3>
        <ul class="rv-unknowns">${content.locked ? `<li>${content.locked.unknowns ? `共 ${content.locked.unknowns} 项，完整版可见。` : '完整版可见。'}</li>` : (content.unknowns || []).map(item => `<li>${esc(item)}</li>`).join('') || '<li>暂无。</li>'}</ul>
      </section>
      ${content.locked ? `<div class="rv-locked"><p><strong>这是预览版。</strong>完整报告里还有 ${[content.locked.bandItems && `三档里的具体院校和专业（${content.locked.bandItems} 个）`, content.locked.hiddenItems && `漏掉的路的其余 ${content.locked.hiddenItems} 个例子`, content.locked.dirTable && '各方向逐组合对比', content.locked.differences && '家长和孩子想法的对照', content.locked.gates && '学科门类逐组合对比', content.locked.goals && content.locked.goals + ' 个目标逐条核对', content.locked.strength && '目标与“双一流”名单对照',content.locked.history && content.locked.history + ' 所院校往年投档', content.locked.findings && content.locked.findings + ' 条关键发现', content.locked.actions && content.locked.actions + ' 条行动建议', content.locked.unknowns && content.locked.unknowns + ' 项待核验清单'].filter(Boolean).join('、') || '更多内容'}。</p><button type="button" class="rv-unlock">下载完整报告</button></div>` : ''}
      <p class="rv-disclaimer">${esc(content.disclaimer || '')}</p>`;
    $('#report-detail .rv-unlock')?.addEventListener('click', askToPay);
    // 高三报告（analysis.kind === 'admission'）用 admission-view.js 画位次、三档和漏掉的路。
    const view = content.analysis?.kind === 'admission' ? window.AdmissionView : window.SelectionView;
    if (content.analysis && view) {
      view.render(content.analysis, $('#rv-analysis'), { locked: content.locked, part: 'top' });
      view.render(content.analysis, $('#rv-support'), { locked: content.locked, part: 'support' });
    }
    if (content.references?.length) {
      const sources = document.createElement('details');
      const title = document.createElement('summary');
      title.textContent = '查看报告引用的依据';
      sources.append(title);
      for (const ref of content.references) {
        const row = document.createElement('p');
        row.textContent = ref.id + ' · ' + ref.label;
        if (/^https?:\/\//.test(ref.source?.url || '')) {
          const source = document.createElement('a');
          source.href = ref.source.url; source.textContent = ref.source.publisher + ' · ' + ref.source.locator;
          source.target = '_blank'; source.rel = 'noopener';
          row.append(' ', source);
        }
        sources.append(row);
      }
      $('#report-detail').append(sources);
    }
  }).catch(error => { $('#report-status').innerHTML = `${esc(error.message)} <a href="auth.html">去登录 →</a>`; });
}
