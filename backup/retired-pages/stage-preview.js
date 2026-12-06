'use strict';
(() => {
  // 价格不在网页上展示：只在「下载完整报告」时的开通窗口里出现（见 pay-modal.js）。
  const form = document.querySelector('#assessment-form');
  if (!form) return;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(form);
    const stage = values.get('stage');
    const rows = [ ['规划阶段', stage === 'selection' ? '高一选科' : '高三志愿研究'], ['报名省份', values.get('province')], ['探索方向', values.get('directions')], ['学科记录', values.get('subjects')], ['家庭问题', values.get('question')] ];
    const summary = document.querySelector('#input-summary');
    summary.replaceChildren();
    rows.forEach(([label, value]) => {
      const term = document.createElement('dt'); term.textContent = label;
      const detail = document.createElement('dd'); detail.textContent = String(value || '').trim() || '尚未填写，可继续补充';
      summary.append(term, detail);
    });
    const gaps = [];
    if (!String(values.get('province') || '').trim()) gaps.push('确认报名省份，以便匹配对应规则。');
    if (!String(values.get('directions') || '').trim()) gaps.push('记录孩子愿意探索的课程或专业，不必马上确定职业。');
    if (!String(values.get('subjects') || '').trim()) gaps.push('补充连续的学科表现与学习感受，避免仅凭一次成绩判断。');
    gaps.push(stage === 'selection' ? '确认高中实际开班组合及选科时间。' : '准备对应高考届别、同口径位次及目标专业资料。');
    gaps.push('进一步明确目标院校、具体专业与适用届别后，再核对官方要求；当前未核验。');
    const list = document.querySelector('#gap-list'); list.replaceChildren();
    gaps.forEach(text => { const item = document.createElement('li'); item.textContent = text; list.append(item); });
    document.querySelector('#stage-price').textContent = stage === 'selection' ? '下一步：登录后可免费生成高一选科 AI 报告预览版，需要完整版时再在下载时开通。' : '高三志愿报告正在内测，凭内测码使用；没有内测码可以先登记。';
    document.querySelector('#service-link').href = stage === 'selection' ? 'family.html?stage=selection' : 'services.html#admission';
    const result = document.querySelector('#free-result'); result.hidden = false; result.focus();
  });
})();
