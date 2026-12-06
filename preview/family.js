'use strict';

const $ = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const examples = { subjects: '高一 · 两种组合（北京）', work: '高三 · 直接就业', study: '高三 · 先读研' };
const exampleKey = Object.hasOwn(examples, params.get('example')) ? params.get('example') : '';
const stage = params.get('stage') === 'admission' || ['work', 'study'].includes(exampleKey) ? 'admission' : 'selection';
const stageName = stage === 'selection' ? '高一选科' : '高三志愿分析';
const form = $('#profile-form');
const status = $('#status');
const nav = $('#switch');
const stageUrl = 'family.html?stage=' + stage;
let localPreview = false;
let lastReport = null; // 本页刚生成的高一报告 { id, provinceCode, examYear }，用来“只重算表格”
let priority = '';
const priorities = {
  就业: '先查目标岗位最近的应届招聘，核对本科学历、专业和工作内容，再回到本省招生计划找院校。',
  城市: '先列出想回去的城市和当地用人单位，核对它们招哪些专业，再比较本地就读和外地就读的路径。',
  预算: '先给学费、住宿、生活和往返交通定四年总预算，再按专业和校区查收费标准。继续读研的费用另算。'
};
function selectPriority(value) {
  priority = value;
  for (const button of form.querySelectorAll('[data-priority]')) button.setAttribute('aria-pressed', String(button.dataset.priority === value));
  if (value) $('#priority-result').textContent = priorities[value];
}
// ---------- 高一：成绩、兴趣、方向、学校开设的组合 ----------
// 2027 届起的选科方式按省不同：北京、天津、上海、山东、海南六选三，浙江七选三（含技术），其余已改革省份 3+1+2。
const MODE_BY_PROVINCE = { BJ: '33', TJ: '33', SH: '33', SD: '33', HI: '33', ZJ: '33-tech' };
const MODE_NAMES = { '312': '3+1+2（物理、历史二选一，再从化学、生物、地理、政治中选两门）', '33': '六选三（物理、化学、生物、历史、地理、政治中选三门）', '33-tech': '七选三（含技术）' };
const SUBJECTS7 = ['物理', '化学', '生物', '历史', '地理', '政治', '技术'];
// 方向 → 专业类 → 典型专业，来自 direction-catalog.js（由 backend/deploy/build-direction-catalog.mjs 按服务器的方向表和教育部 2026 年专业目录生成）。
const DIRECTION_CATALOG = window.DIRECTION_CATALOG || [];
const DIRECTION_CHOICES = DIRECTION_CATALOG.map(d => [d.id, d.name]);
const MAX_DIRECTIONS = 5;
const VALUE_CHOICES = [['interest', '做自己感兴趣的事'], ['stable', '工作稳定'], ['income', '收入高'], ['help', '能帮助别人'], ['near', '离家近'], ['city', '去大城市发展'], ['balance', '不想长期加班熬夜'], ['study', '愿意读研深造']];
const directionName = (id, focus) => ((DIRECTION_CHOICES.find(([code]) => code === id) || [])[1] || id) + (focus?.[id]?.length ? `（只看${focus[id].join('、')}）` : '');
const TRAIT_ITEMS = [['R', '喜欢动手做、修理、操作设备'], ['I', '喜欢钻研问题、推理计算'], ['A', '喜欢写作、设计、艺术表达'], ['S', '喜欢帮助、照顾、教别人'], ['E', '喜欢组织活动、说服别人'], ['C', '喜欢按规则把事情做细做准']];
const EXAM_LABELS = ['高一上期中', '高一上期末', '最近一次月考', '其他考试'];
let examCount = 2;
const currentMode = () => MODE_BY_PROVINCE[form.elements.provinceCode.value] || '312';
const subjectPool = () => currentMode() === '33-tech' ? SUBJECTS7 : SUBJECTS7.slice(0, 6);
function numberInput(name, label, attrs = {}) {
  const input = document.createElement('input');
  Object.assign(input, { type: 'number', name, min: 1, step: 1, inputMode: 'numeric', ...attrs });
  input.setAttribute('aria-label', label);
  return input;
}
function choiceSelect(name, label, options) {
  const select = document.createElement('select');
  select.name = name; select.setAttribute('aria-label', label);
  select.append(new Option('—', ''), ...options.map(([value, text]) => new Option(text, value)));
  return select;
}
function readInputs(container) {
  return Object.fromEntries([...container.querySelectorAll('input,select')].filter(item => item.name && item.type !== 'checkbox').map(item => [item.name, item.value]));
}
function restoreInputs(container, values) {
  for (const item of container.querySelectorAll('input,select')) if (item.name && values[item.name] !== undefined && item.type !== 'checkbox') item.value = values[item.name];
}
function buildScoreTable() {
  const table = $('#score-table');
  const saved = readInputs(table);
  const head = document.createElement('tr');
  head.append(element('th', '科目'));
  for (let i = 0; i < examCount; i++) {
    const cell = element('th');
    const label = document.createElement('input');
    Object.assign(label, { name: `exam${i}-label`, maxLength: 20, value: EXAM_LABELS[i] });
    label.setAttribute('aria-label', `第 ${i + 1} 次考试名称`);
    cell.append(label, numberInput(`exam${i}-total`, `第 ${i + 1} 次考试年级人数`, { placeholder: '年级人数', max: 30000 }));
    head.append(cell);
  }
  head.append(element('th', '喜欢程度'));
  const body = document.createElement('tbody');
  for (const subject of subjectPool()) {
    const row = document.createElement('tr');
    row.append(element('th', subject));
    for (let i = 0; i < examCount; i++) {
      const cell = element('td');
      cell.append(numberInput(`exam${i}-${subject}`, `第 ${i + 1} 次考试${subject}年级名次`, { placeholder: '名次', max: 30000 }));
      row.append(cell);
    }
    const like = element('td');
    like.append(choiceSelect(`like-${subject}`, `${subject}喜欢程度`, [['5', '5 很喜欢'], ['4', '4'], ['3', '3'], ['2', '2'], ['1', '1 不喜欢']]));
    row.append(like);
    body.append(row);
  }
  const thead = document.createElement('thead');
  thead.append(head);
  table.replaceChildren(thead, body);
  restoreInputs(table, saved);
  $('#add-exam').hidden = examCount >= 4;
}
function checkboxChip(name, value, text, checked) {
  const label = element('label', '', 'chip');
  const box = document.createElement('input');
  Object.assign(box, { type: 'checkbox', name, value, checked: Boolean(checked) });
  label.append(box, ' ' + text);
  return label;
}
function buildOffered(keep) {
  const checked = new Set(keep || [...form.querySelectorAll('input[name="offered"]:checked')].map(item => item.value));
  $('#offered-list').replaceChildren(...PlanningEngine.combinations(currentMode()).map(row => row.join('+')).map(combo => checkboxChip('offered', combo, combo.replace(/\+/g, ''), checked.has(combo))));
}
// 最多选 N 个：超出时取消刚勾的那个，并在下面提示。
function limitedChips(container, name, choices, max) {
  const note = element('p', '', 'chips-note');
  container.replaceChildren(...choices.map(([code, text]) => checkboxChip(name, code, text)));
  container.after(note);
  container.addEventListener('change', event => {
    const boxes = [...container.querySelectorAll('input:checked')];
    if (boxes.length > max) { event.target.checked = false; note.textContent = `最多选 ${max} 个。`; } else note.textContent = '';
  });
}
// 两级方向选择：先勾方向（每边最多 5 个），想细看的再展开勾专业类。不勾专业类 = 整个方向都看。
// 勾专业类会顺带勾上它的方向；取消方向会清掉它下面勾的专业类。
function focusOf(side) {
  const out = {};
  for (const input of form.querySelectorAll(`input[name="${side}Focus"]:checked`)) {
    const [id, cls] = input.value.split('|');
    if (form.querySelector(`input[name="${side}Direction"][value="${id}"]`)?.checked) (out[id] ||= []).push(cls);
  }
  return out;
}
function showPicked(side) {
  const ids = [...form.querySelectorAll(`input[name="${side}Direction"]:checked`)].map(box => box.value);
  const focus = focusOf(side);
  $(`#${side}-direction-picked`).textContent = ids.length ? `已选 ${ids.length}/${MAX_DIRECTIONS}：${ids.map(id => directionName(id, focus)).join('；')}` : '';
}
function openDirection(box, open) {
  box.classList.toggle('open', open);
  box.querySelector('.dir-classes').hidden = !open;
  box.querySelector('.dir-more').setAttribute('aria-expanded', String(open));
}
function directionPicker(container, side) {
  const note = element('p', '', 'chips-note');
  const picked = element('p', '', 'dir-picked');
  picked.id = side + '-direction-picked';
  picked.setAttribute('aria-live', 'polite');
  container.replaceChildren(...DIRECTION_CATALOG.map(d => {
    const box = element('div', '', 'dir');
    const head = element('div', '', 'dir-head');
    const more = element('button', d.classes.length > 1 ? `细分 ${d.classes.length} 类` : '看专业', 'dir-more');
    const panel = element('div', '', 'dir-classes');
    more.type = 'button';
    panel.id = `${side}-dir-${d.id}`;
    more.setAttribute('aria-controls', panel.id);
    more.setAttribute('aria-label', `${d.name}：展开 ${d.classes.length} 个专业类`);
    more.onclick = () => openDirection(box, panel.hidden);
    head.append(checkboxChip(side + 'Direction', d.id, d.name), more);
    panel.append(element('p', '不勾 = 整个方向都看；只关心其中几类就勾上。', 'dir-tip'), ...d.classes.map(c => {
      const label = element('label', '', 'cls');
      const input = document.createElement('input');
      Object.assign(input, { type: 'checkbox', name: side + 'Focus', value: `${d.id}|${c.name}` });
      label.append(input, element('span', c.name, 'cls-name'), element('span', c.examples.join('、') + (c.count > c.examples.length ? ` 等 ${c.count} 个专业` : ''), 'cls-eg'));
      return label;
    }));
    if (d.note) panel.append(element('p', d.note, 'dir-tip'));
    box.append(head, panel);
    openDirection(box, false);
    return box;
  }));
  container.after(picked, note);
  container.addEventListener('change', event => {
    const target = event.target;
    const box = target.closest('.dir');
    if (!box) return;
    const main = box.querySelector(`input[name="${side}Direction"]`);
    if (target !== main && target.checked) main.checked = true;
    if (target === main && !main.checked) box.querySelectorAll(`input[name="${side}Focus"]`).forEach(input => { input.checked = false; });
    if (container.querySelectorAll(`input[name="${side}Direction"]:checked`).length > MAX_DIRECTIONS) {
      target.checked = false;
      main.checked = false;
      box.querySelectorAll(`input[name="${side}Focus"]`).forEach(input => { input.checked = false; });
      note.textContent = `最多选 ${MAX_DIRECTIONS} 个方向。想换一个，先取消已选的。`;
    } else note.textContent = '';
    showPicked(side);
  });
}
function buildSelectionInputs() {
  directionPicker($('#child-direction-list'), 'child');
  directionPicker($('#parent-direction-list'), 'parent');
  limitedChips($('#value-list'), 'childValue', VALUE_CHOICES, 3);
  $('#trait-list').replaceChildren(...TRAIT_ITEMS.map(([key, text]) => {
    const label = element('label', text, 'trait');
    label.append(choiceSelect('trait-' + key, text, [['5', '5 很像'], ['4', '4'], ['3', '3'], ['2', '2'], ['1', '1 很不像']]));
    return label;
  }));
  $('#add-exam').onclick = () => { examCount = Math.min(examCount + 1, 4); buildScoreTable(); };
  syncModeInputs();
}
function syncModeInputs() {
  const code = form.elements.provinceCode.value;
  $('#mode-note').textContent = code ? `${form.elements.provinceCode.selectedOptions[0].textContent.replace(/（.*$/, '')}：${MODE_NAMES[currentMode()]}，共 ${PlanningEngine.combinations(currentMode()).length} 种组合。` : '先在下面选高考报名地，这里会按本省的选科方式列出科目。';
  buildScoreTable();
  buildOffered();
  compareSubjects();
}
function readSelection() {
  const value = name => form.elements[name]?.value ?? '';
  const pool = subjectPool();
  const problems = [];
  const exams = [];
  for (let i = 0; i < examCount; i++) {
    const total = Number(value(`exam${i}-total`)) || null;
    const ranks = {};
    for (const subject of pool) {
      const rank = Number(value(`exam${i}-${subject}`));
      if (!rank) continue;
      if (!total) { problems.push(`第 ${i + 1} 次考试没填年级人数`); break; }
      if (rank > total) problems.push(`第 ${i + 1} 次考试${subject}名次大于年级人数`); else ranks[subject] = rank;
    }
    if (total && Object.keys(ranks).length) exams.push({ label: value(`exam${i}-label`).trim() || EXAM_LABELS[i], total, ranks });
  }
  const liking = Object.fromEntries(pool.map(subject => [subject, Number(value('like-' + subject))]).filter(([, n]) => n));
  const traits = Object.fromEntries(TRAIT_ITEMS.map(([key]) => [key, Number(value('trait-' + key))]).filter(([, n]) => n));
  const checked = name => [...form.querySelectorAll(`input[name="${name}"]:checked`)].map(item => item.value);
  return {
    mode: currentMode(), exams, liking, traits, gates: [], offered: checked('offered'),
    directions: { child: checked('childDirection').slice(0, MAX_DIRECTIONS), parent: checked('parentDirection').slice(0, MAX_DIRECTIONS), childFocus: focusOf('child'), parentFocus: focusOf('parent') },
    child: { values: checked('childValue').slice(0, 3), absorbed: value('childAbsorbed').trim(), worry: value('childWorry').trim(), wish: value('childWish').trim() },
    problems: [...new Set(problems)],
  };
}
function fillSelection(selection) {
  if (!selection) return;
  examCount = Math.min(Math.max(2, selection.exams?.length || 0), 4);
  buildScoreTable();
  (selection.exams || []).forEach((exam, i) => {
    form.elements[`exam${i}-label`].value = exam.label || EXAM_LABELS[i];
    form.elements[`exam${i}-total`].value = exam.total || '';
    for (const [subject, rank] of Object.entries(exam.ranks || {})) if (form.elements[`exam${i}-${subject}`]) form.elements[`exam${i}-${subject}`].value = rank;
  });
  for (const [subject, n] of Object.entries(selection.liking || {})) if (form.elements['like-' + subject]) form.elements['like-' + subject].value = n;
  for (const [key, n] of Object.entries(selection.traits || {})) if (form.elements['trait-' + key]) form.elements['trait-' + key].value = n;
  const setChips = (name, list) => { for (const box of form.querySelectorAll(`input[name="${name}"]`)) box.checked = (list || []).includes(box.value); };
  for (const side of ['child', 'parent']) {
    const ids = (selection.directions?.[side] || []).slice(0, MAX_DIRECTIONS);
    const focus = selection.directions?.[side + 'Focus'] || {};
    setChips(side + 'Direction', ids);
    for (const input of form.querySelectorAll(`input[name="${side}Focus"]`)) {
      const [id, cls] = input.value.split('|');
      input.checked = ids.includes(id) && (focus[id] || []).includes(cls);
    }
    for (const box of form.querySelectorAll(`#${side}-direction-list .dir`)) openDirection(box, Boolean(box.querySelector(`input[name="${side}Focus"]:checked`)));
    showPicked(side);
  }
  setChips('childValue', selection.child?.values);
  for (const key of ['absorbed', 'worry', 'wish']) form.elements['child' + key[0].toUpperCase() + key.slice(1)].value = selection.child?.[key] || '';
  buildOffered(selection.offered || []);
  compareSubjects();
}
function compareSubjects() {
  const result = $('#combo-result');
  if (!result || stage !== 'selection') return;
  const selection = readSelection();
  const total = PlanningEngine.combinations(currentMode()).length;
  const filled = new Set(selection.exams.flatMap(exam => Object.keys(exam.ranks)));
  const childFilled = Object.keys(selection.traits).length || selection.directions.child.length || selection.child.values.length || selection.child.absorbed || selection.child.worry || selection.child.wish;
  const lines = [
    childFilled ? '孩子自己的部分已填。' : '孩子自己的部分还没填：报告会少了孩子的想法，方向只能按成绩推。',
    selection.exams.length ? `已填 ${selection.exams.length} 次考试、${filled.size} 门选考科目的名次。` : '还没填名次：组合排序不会结合成绩。',
    `将比较 ${selection.offered.length || total} 种组合。${selection.directions.parent.length ? '家长希望保留：' + selection.directions.parent.map(id => directionName(id, selection.directions.parentFocus)).join('；') + '。' : ''}${selection.directions.child.length ? '孩子想了解：' + selection.directions.child.map(id => directionName(id, selection.directions.childFocus)).join('；') + '。' : ''}`,
    ...selection.problems.map(text => text + '，这一格不会计入。'),
  ];
  result.replaceChildren(...lines.map(text => element('p', text)));
}
function openWorkspace() {
  const selection = stage === 'selection';
  document.body.classList.add('workspace-' + stage);
  document.title = stageName + '｜升学有据';
  $('#stage-label').textContent = selection ? '高一选科手记' : '高三志愿决策台';
  $('#page-title').textContent = selection ? '孩子适合往哪走？选哪三门能保住它？' : '这个位次，该把哪个志愿放在前面？';
  $('#page-intro').textContent = selection ? '先请孩子自己说说兴趣和想法，家长再填几次考试的名次和希望保留的方向。系统按孩子的兴趣和各科表现找出值得先去了解的方向，再把本省每个选科组合和官方选科要求全表核对，看哪些选法能保住这些方向、会关上什么。报告最后给出接下来一两个月可以一起做的验证。' : '先定家庭最在意的条件，再把本省位次、目标城市和孩子愿意做的工作放到同一份志愿方案里。';
  $('#workspace-title').textContent = selection ? '孩子的想法、成绩和兴趣' : '先定志愿的取舍顺序';
  $('#details-title').textContent = selection ? '回到我校的选科单' : '补全报考条件';
  $('#subject-work').hidden = !selection;
  $('#admission-work').hidden = selection;
  form.elements.studyPlan.closest('.grid').hidden = selection;
  form.elements.goals.parentNode.firstChild.textContent = selection ? '想保留的专业或院校' : '想比较的院校和专业';
  if (selection) {
    // 名次表列哪些科目取决于省份，所以把报名地和高考年份挪到表的上面。
    $('#mode-note').before(form.elements.provinceCode.closest('.grid'));
    buildSelectionInputs();
    $('#subject-work').addEventListener('input', compareSubjects);
    $('#subject-work').addEventListener('change', compareSubjects);
    form.elements.goals.placeholder = '例如：武汉大学：临床医学、计算机科学与技术、浙江大学';
    form.elements.studentSummary.required = false;
    form.elements.studentSummary.parentNode.firstChild.textContent = '家长眼里的孩子：性格、学习习惯（选填）';
    form.elements.studentSummary.placeholder = '例如：做事认真，但遇到难题容易急；性格偏内向，愿意一个人钻研。';
    form.elements.family.parentNode.firstChild.textContent = '学校开班、家庭和孩子还在意什么？';
    form.elements.family.placeholder = '例如：学校还没确认物生地开班；家长希望保留医学方向，孩子更想学工科。';
  } else {
    selectPriority('');
    form.querySelectorAll('[data-priority]').forEach(button => button.onclick = () => {
      selectPriority(button.dataset.priority);
      form.dispatchEvent(new Event('input'));
    });
    $('#student-label').firstChild.textContent = '已选科目、成绩和孩子愿意尝试的工作';
    form.elements.studentSummary.placeholder = '例如：物化生，喜欢修设备，想做现场技术，介意长期轮夜班。';
  }
}

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}
// 轮询报告生成任务。模型生成加复核通常要一到三分钟；期间离开页面也不影响，完成后报告会保存在“我的账号”。
async function waitForReport(jobId, onTick) {
  const started = Date.now();
  for (;;) {
    const seconds = Math.round((Date.now() - started) / 1000);
    onTick?.(`正在整理依据、生成并复核报告，已用 ${seconds} 秒。通常需要一到三分钟；离开本页也没关系，完成后会保存在“我的账号”。`);
    await new Promise(resolve => setTimeout(resolve, seconds < 30 ? 3000 : 5000));
    const response = await fetch('/api/reports/jobs/' + encodeURIComponent(jobId));
    const job = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(job.message || '暂时读不到生成进度，请稍后在“我的账号”查看。');
    if (job.status === 'done') return job;
    if (job.status === 'failed') throw Error(job.message || '报告生成失败，请稍后重试。');
    if (Date.now() - started > 8 * 60 * 1000) throw Error('生成时间比平时长，请稍后在“我的账号”查看结果。');
  }
}

function link(label, href, className) {
  const node = element('a', label, className);
  node.href = href;
  return node;
}
function renderReport(report) {
  const content = $('#report-content');
  content.replaceChildren(element('p', report.summary, 'report-summary'));
  // 高一：先是孩子和方向、组合（程序算），再是 AI 解读和行动，最后是支撑材料。
  if (report.analysis && window.SelectionView) SelectionView.render(report.analysis, content, { locked: report.locked, part: 'top' });
  const findings = element('section');
  findings.append(element('h2', stage === 'selection' ? (report.analysis ? 'AI 解读' : '组合门槛与学习负担') : '志愿顺序与毕业去向'));
  report.findings.forEach(item => {
    findings.append(element('h3', item.title), element('p', item.analysis));
  });
  content.append(findings);
  const actions = element('section');
  const list = element('ol');
  report.actions.forEach(item => list.append(element('li', item.action)));
  actions.append(element('h2', report.analysis ? '接下来一两个月可以一起做的' : '这周可以做什么'), list);
  content.append(actions);
  if (report.analysis && window.SelectionView) SelectionView.render(report.analysis, content, { locked: report.locked, part: 'support' });
  if (report.unknowns?.length) {
    const unknown = element('details');
    const items = element('ul');
    report.unknowns.forEach(value => items.append(element('li', value)));
    unknown.append(element('summary', '还有哪些事情需要核实'), items);
    content.append(unknown);
  }
  const refs = element('details');
  const sources = element('ul', '', 'source-list');
  const claims = [...report.findings, ...report.actions];
  (report.references || []).forEach(ref => {
    const item = element('li', ref.label);
    // 天津、河北、广西、海南、江西的官方文件只有 http 链接，也要能点。
    if (/^https?:\/\//.test(ref.source?.url || '')) {
      const source = link(ref.source.publisher + ' · ' + ref.source.locator, ref.source.url);
      source.target = '_blank'; source.rel = 'noopener';
      item.append(' ', source);
    }
    const number = claims.findIndex(c => (c.evidenceIds || []).includes(ref.id));
    if (number >= 0 && number < report.findings.length) item.append('（见“' + report.findings[number].title + '”）');
    sources.append(item);
  });
  refs.append(element('summary', '查看家庭自述和原始依据'), sources);
  content.append(refs, element('p', report.disclaimer, 'muted'));
  $('#report').hidden = false;
}
async function readExample(key) {
  const response = await fetch('data/family-examples/' + key + '.json');
  if (!response.ok) throw Error('样例暂时未能载入，请刷新后重试。');
  return response.json();
}
function fill(profile) {
  for (const [name, value] of Object.entries({
    provinceCode: profile.provinceCode, examYear: profile.examYear, studentSummary: profile.studentSummary,
    goals: profile.goals?.join('、'), family: profile.constraints?.join('；'),
    workCity: profile.workCity, studyPlan: profile.studyPlan
  })) if (value) form.elements[name].value = value;
  if (stage === 'selection') {
    syncModeInputs();
    fillSelection(profile.selection);
  } else if (profile.workspace) {
    if (profile.workspace.rank) form.elements.rank.value = profile.workspace.rank;
    if (priorities[profile.workspace.priority]) selectPriority(profile.workspace.priority);
  }
}
function makeProfile() {
  const values = new FormData(form);
  return {
    stage, provinceCode: values.get('provinceCode'), examYear: Number(values.get('examYear')),
    studentSummary: values.get('studentSummary').trim(),
    goals: values.get('goals').split(/[、，,\n]/).map(goal => goal.trim()).filter(Boolean),
    constraints: [values.get('family').trim()].filter(Boolean), studyPlan: stage === 'admission' ? values.get('studyPlan') : '',
    workCity: stage === 'admission' ? values.get('workCity').trim() : '',
    ...(stage === 'selection' ? { selection: (({ problems, ...rest }) => rest)(readSelection()) } : { workspace: { rank: values.get('rank'), priority } })
  };
}
// 高一报告只在已核验选科要求的省份开放：下拉框里直接标出来，选到还在核验的省份时给登记入口。
let coveredProvinces = null;
async function markCoverage(select) {
  try {
    const response = await fetch('/api/data-coverage');
    if (!response.ok) return;
    const byProvince = (await response.json()).coverage?.byProvince || {};
    // 服务器按“至少 N 条已核验选科要求”判定是否开通（selectionOpen）；旧接口没有这个字段时退回到“有就算”。
    const open = item => item.selectionOpen ?? Number(item.selectionRequirements) > 0;
    coveredProvinces = new Set(Object.entries(byProvince).filter(([, item]) => open(item)).map(([code]) => code));
    if (byProvince.ALL && open(byProvince.ALL)) return;
    for (const option of select.options) if (option.value) option.textContent += coveredProvinces.has(option.value) ? '（已开通）' : '（核验中）';
    select.addEventListener('change', showCoverageNote);
    if (select.value) showCoverageNote();
  } catch { /* 读不到覆盖情况时不拦截，交给服务器判断。 */ }
}
function provinceRequestLink(code) {
  const name = form.elements.provinceCode.selectedOptions[0]?.textContent.replace(/（.*$/, '') || '';
  return link('登记' + name + '，开通时通知我', 'explore.html?type=province&province=' + encodeURIComponent(code) + '#beta-feedback');
}
function showCoverageNote() {
  const code = form.elements.provinceCode.value;
  $('#access').replaceChildren();
  status.textContent = '';
  if (code === 'SC' && coveredProvinces?.has(code)) {
    // 四川省教育考试院没有公布分专业清单，用的是上海市教育考试院的全国汇总表，要先说清楚。
    status.textContent = '四川的选科要求来自上海市教育考试院公布的全国汇总表（写明适用于 2027 年及以后全国各省考生），不是四川本省的清单。表中约 985 所院校，部分在川招生的学校不在表里；查不到时报告会写明，请以学校和四川省教育考试院公布的为准。';
    return;
  }
  if (!code || !coveredProvinces || coveredProvinces.has(code)) return;
  status.textContent = '这个省份的选科要求还在核对，暂时不能生成报告。可以先填写看看免费整理，或者登记，开通时通知你。';
  $('#access').append(provinceRequestLink(code));
}

async function init() {
  $('#stage-label').textContent = exampleKey ? 'AI 实际生成 · 虚构家庭样例' : '家庭升学分析';
  if (exampleKey) {
    $('#page-title').textContent = stage === 'selection' ? '化学有波动，两种选法怎么选？' : '分数没变，打算变了。';
    $('#page-intro').textContent = stage === 'selection' ? '北京 · 2027 届选科情境。孩子喜欢物理和地理，想了解北京交通大学应用物理学。' : '江苏报名，想在青岛工作。同一个孩子喜欢修电器、介意长期夜班，家庭希望控制开支。只换一个条件，看两份分析如何变化。';
    for (const [key, label] of Object.entries(examples)) {
      const item = link(label, 'family.html?example=' + key);
      if (key === exampleKey) item.setAttribute('aria-current', 'page');
      nav.append(item);
    }
    const data = await readExample(exampleKey);
    if (!data.reviewed) throw Error('本例尚待复核。');
    $('#report-meta').textContent = stageName + ' · 通义千问生成并复核';
    $('#report-heading').textContent = examples[exampleKey].split(' · ')[1] + '的家庭报告';
    renderReport(data.report);
    $('#report-actions').append(link('改一项条件，自己试算 →', stageUrl + '&from=' + exampleKey, 'primary'));
    return;
  }
  openWorkspace();
  // 高一：新版报告的示意案例（虚构家庭，表格由程序按江苏官方数据计算，解读部分页面上写明了由谁撰写）。
  nav.append(stage === 'selection' ? link('先看一份示意报告', 'samples/selection-demo.html') : link('先看真实生成的样例', 'family.html?example=work'),
    link('切换到' + (stage === 'selection' ? '高三志愿' : '高一选科'), 'family.html?stage=' + (stage === 'selection' ? 'admission' : 'selection')));
  const province = form.elements.provinceCode;
  PlanningEngine.provinces.forEach(({ code, name }) => province.add(new Option(name, code)));
  if (PlanningEngine.provinces.some(p => p.code === params.get('province'))) province.value = params.get('province');
  if (stage === 'selection') {
    // 换省时科目表、组合清单跟着本省的选科方式换（已填的名次按科目保留）。
    province.addEventListener('change', syncModeInputs);
    syncModeInputs();
    markCoverage(province);
  }
  const from = params.get('from');
  if (Object.hasOwn(examples, from) && ((from === 'subjects') === (stage === 'selection'))) fill((await readExample(from)).profile);
  const draftKey = 'family-login-' + stage;
  try {
    const draft = sessionStorage.getItem(draftKey);
    if (draft) { fill(JSON.parse(draft)); sessionStorage.removeItem(draftKey); }
  } catch { /* Session storage can be disabled by the browser. */ }
  if (location.hostname === '127.0.0.1') {
    try {
      const response = await fetch('/sandbox/family-preview');
      localPreview = response.ok && (await response.json()).localFamilyPreview === true;
    } catch { /* A static preview has no local account. */ }
  }
  if (localPreview) {
    $('#scope-note').textContent = '本机体验使用独立的演示账户和测试权益。点生成会把填写的情况交给通义千问分析并复核，报告保存在本机演示账户。请用虚构情况体验。';
    $('#generate').textContent = '本机试生成 AI 报告 →';
  }
  form.hidden = false;
}

form.addEventListener('input', () => {
  $('#report').hidden = true;
  $('#free-summary').textContent = '';
  status.textContent = '';
  $('#access').replaceChildren();
  syncRecalc();
});
form.addEventListener('change', syncRecalc);
form.addEventListener('submit', async event => {
  event.preventDefault();
  const profile = makeProfile();
  const name = form.elements.provinceCode.selectedOptions[0].textContent;
  if (event.submitter?.value === 'recalc') {
    if (lastReport) await recalcTables(name, profile);
    return;
  }
  if (event.submitter?.value !== 'generate') {
    const focus = stage === 'selection'
      ? [profile.selection.exams.length ? `${profile.selection.exams.length} 次考试名次` : '未填名次', profile.selection.directions.child.length ? '孩子想了解' + profile.selection.directions.child.map(id => directionName(id, profile.selection.directions.childFocus)).join('；') : '', profile.selection.directions.parent.length ? '家长希望保留' + profile.selection.directions.parent.map(id => directionName(id, profile.selection.directions.parentFocus)).join('；') : '', profile.selection.offered.length ? `学校开设 ${profile.selection.offered.length} 种组合` : '比较全部组合']
      : [priority && priorities[priority], profile.workspace.rank && '本省位次 ' + profile.workspace.rank, profile.workCity, profile.studyPlan];
    $('#free-summary').textContent = [name + ' · ' + profile.examYear + '届', ...focus, ...profile.goals, ...profile.constraints].filter(Boolean).join(' ／ ');
    return;
  }
  $('#fields').disabled = true;
  $('#report').hidden = true;
  $('#access').replaceChildren();
  status.textContent = '正在整理依据，生成并复核报告，请稍候…';
  try {
    if (localPreview) {
      const me = await fetch('/api/me');
      if (me.status === 401) {
        const ticket = await fetch('/sandbox/family-preview', { method: 'POST' });
        if (!ticket.ok) throw Error('本机演示账户未能建立，请重试。');
      }
    }
    const {workspace, ...submission} = profile;
    // 高一的名次、兴趣、方向放在 selection 里，由服务器计算；高三的位次和优先条件仍并入家庭条件。
    if (stage === 'admission') submission.constraints = [...[workspace.rank && '自报省内位次：' + workspace.rank, priority && '优先条件：' + priority].filter(Boolean), ...profile.constraints];
    const response = await fetch('/api/reports/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ profile: submission, reportRequestId: crypto.randomUUID?.() }) });
    let data = await response.json().catch(()=>({}));
    const remaining = data.remaining;
    // 生成是异步的：202 表示已开始，409 表示上一份还在跑，两种都等那个任务的结果。
    if ((response.status === 202 || response.status === 409) && data.jobId) data = await waitForReport(data.jobId, text => { status.textContent = text; });
    else if (!response.ok) {
      if (response.status === 401) {
        const signIn = link('登录后继续', 'auth.html?next=' + encodeURIComponent(stageUrl));
        signIn.onclick = () => { try { sessionStorage.setItem('family-login-' + stage, JSON.stringify(profile)); } catch {} };
        $('#access').append(signIn);
      } else if (data.error === 'ENTITLEMENT_REQUIRED') {
        // 高三目前是内测：凭内测码开通；没有码的家庭先登记。
        $('#access').append(link('使用内测码', 'redeem.html?stage=' + stage), link('登记内测', 'explore.html?type=beta#beta-feedback'));
        throw Error('高三志愿报告正在内测，凭内测码使用。没有内测码可以先登记，开放时第一时间通知你。');
      } else if (data.error === 'PROVINCE_NOT_COVERED') $('#access').append(provinceRequestLink(profile.provinceCode));
      throw Error(data.message || '报告服务暂时不可用，请稍后重试。');
    }
    showResult(data, name, profile);
    const left = Number.isInteger(remaining) && data.unlocked ? `本期还可以生成 ${remaining} 份。` : '';
    status.textContent = '报告已生成。' + left + (lastReport ? '之后只改学校开设的组合、方向或名次时，可以点“只重算表格”，不调用 AI，不计份数。' : '修改上方条件，可以重新分析。');
    $('#report').scrollIntoView({ block: 'start' });
  } catch (error) { status.textContent = error.message || '网络连接失败，请重试。'; }
  finally { $('#fields').disabled = false; syncRecalc(); }
});
// 生成或重算完成后画报告和下面的按钮。高一记住这份报告，之后可以只重算表格。
function showResult(data, name, profile) {
    lastReport = stage === 'selection' && data.report?.analysis ? { id: data.reportId, provinceCode: profile.provinceCode, examYear: profile.examYear } : null;
    $('#report-meta').textContent = name + ' · ' + profile.examYear + ' 届 · ' + (data.report?.analysis?.recalc ? '表格已按新条件重算' : 'AI 已复核');
    $('#report-heading').textContent = '我家的' + stageName + '报告';
    renderReport(data.report);
    const savedUrl = 'report-view.html?id=' + encodeURIComponent(data.reportId);
    if (data.unlocked === false && data.report?.locked) {
      // 免费预览：服务器只下发了部分内容。点「下载完整报告」时才弹出开通窗口和价格。
      const locked = data.report.locked;
      const more = [locked.combosHidden && `选哪三门（${locked.combos} 种组合的排序）`, locked.dirTable && '各方向逐组合对比', locked.differences && '家长和孩子想法的对照', locked.gates && '学科门类逐组合对比', locked.goals && locked.goals + ' 个目标逐条核对', locked.strength && '目标与“双一流”名单对照', locked.history && locked.history + ' 所院校往年投档', locked.findings && locked.findings + ' 条关键发现', locked.actions && locked.actions + ' 条行动建议', locked.unknowns && locked.unknowns + ' 项待核验清单'].filter(Boolean).join('、');
      const unlock = element('button', '下载完整报告', 'primary');
      unlock.type = 'button';
      unlock.dataset.unlock = '1';
      unlock.onclick = () => window.openPayModal ? window.openPayModal({ stage, next: savedUrl }) : location.assign('redeem.html?stage=' + stage);
      $('#report-actions').replaceChildren(element('p', '这是预览版' + (more ? '，完整报告里还有 ' + more : '') + '。', 'locked-note'), unlock, link('稍后在“我的账号”查看 →', savedUrl));
    } else $('#report-actions').replaceChildren(link('打开已保存的报告与下载入口 →', savedUrl));
}
// “只重算表格”按钮：本页已有一份高一报告、报名地和高考年份没变时才出现。
function syncRecalc() {
  const box = $('#recalc');
  if (!box) return;
  box.hidden = !(lastReport && form.elements.provinceCode.value === lastReport.provinceCode && Number(form.elements.examYear.value) === lastReport.examYear);
}
async function recalcTables(name, profile) {
  $('#fields').disabled = true;
  $('#access').replaceChildren();
  status.textContent = '正在按新条件重算表格…';
  try {
    const response = await fetch('/api/reports/' + encodeURIComponent(lastReport.id) + '/recalc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ selection: profile.selection }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.message || '重算失败，请稍后再试。');
    showResult(data, name, profile);
    status.textContent = '表格已按新条件重算，没有调用 AI，不计份数。AI 解读还是上一次的；想让 AI 按新条件重新解读，点“生成 AI 报告”（计 1 份）。';
    $('#report').scrollIntoView({ block: 'start' });
  } catch (error) { status.textContent = error.message || '网络连接失败，请重试。'; }
  finally { $('#fields').disabled = false; syncRecalc(); }
}
init().catch(error => { status.textContent = error.message; });
