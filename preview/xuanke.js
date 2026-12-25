/** 免费选科要求查询：调用 /api/requirements，全部用 textContent 写入，不拼 HTML。 */
const PROVINCES = { BJ: '北京', TJ: '天津', HE: '河北', SX: '山西', NM: '内蒙古', LN: '辽宁', JL: '吉林', HL: '黑龙江', SH: '上海', JS: '江苏', ZJ: '浙江', AH: '安徽', FJ: '福建', JX: '江西', SD: '山东', HA: '河南', HB: '湖北', HN: '湖南', GD: '广东', GX: '广西', HI: '海南', CQ: '重庆', SC: '四川', GZ: '贵州', YN: '云南', XZ: '西藏', SN: '陕西', GS: '甘肃', QH: '青海', NX: '宁夏', XJ: '新疆' };
const FREE = new Set(['BJ', 'TJ', 'SH', 'SD', 'HI']); // 六选三；浙江七选三；其余 3+1+2
const NATIONAL = { SC: '四川', GZ: '贵州', SX: '山西', NX: '宁夏', YN: '云南', QH: '青海' }; // 没有本省清单，用全国汇总表
const ORDER = ['物理', '化学', '生物', '历史', '地理', '政治', '技术'];
const $ = id => document.getElementById(id);
const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
let by = 'combo', chosen = [], ticket = 0;

const modeOf = code => (code === 'ZJ' ? 'tech' : FREE.has(code) ? 'free' : '312');
const say = text => { $('status').textContent = text; };

function drawSubjects() {
  const code = $('province').value, mode = modeOf(code);
  $('subjects').hidden = !code;
  const pool = mode === 'tech' ? ORDER : ORDER.slice(0, 6);
  chosen = chosen.filter(item => pool.includes(item));
  if (mode === '312' && chosen.includes('物理') && chosen.includes('历史')) chosen = chosen.filter(item => item !== '历史');
  $('subjects-label').textContent = by === 'combo' ? '选三门' : '孩子的三门（选填，填了会标出能不能报）';
  $('subject-hint').textContent = mode === '312' ? '物理和历史选一门，再从其他四门里选两门。' : mode === 'tech' ? '七门里任选三门。' : '六门里任选三门。';
  $('subject-list').replaceChildren(...pool.map(subject => {
    const button = el('button', subject); button.type = 'button';
    button.setAttribute('aria-pressed', String(chosen.includes(subject)));
    button.addEventListener('click', () => {
      if (chosen.includes(subject)) chosen = chosen.filter(item => item !== subject);
      else {
        if (mode === '312' && ['物理', '历史'].includes(subject)) chosen = chosen.filter(item => !['物理', '历史'].includes(item));
        if (chosen.length >= 3) { say('最多选三门，先点掉一门再换。'); return; }
        chosen.push(subject);
      }
      say(''); drawSubjects();
      [...$('subject-list').children].find(item => item.textContent === subject)?.focus();
    });
    return button;
  }));
}
function setBy(next) {
  by = next;
  for (const button of document.querySelectorAll('[data-by]')) button.setAttribute('aria-pressed', String(button.dataset.by === by));
  $('keyword-row').hidden = by === 'combo';
  $('keyword-label').textContent = by === 'school' ? '学校名称' : '专业名称';
  $('keyword').placeholder = by === 'school' ? '例如：北京交通大学' : '例如：计算机科学与技术';
  $('result').hidden = true; say(''); drawSubjects();
}
function comboText() {
  if (chosen.length !== 3) return '';
  if (modeOf($('province').value) === '312' && !chosen.some(item => ['物理', '历史'].includes(item))) return '';
  return ORDER.filter(item => chosen.includes(item)).join('+');
}
const mark = ok => (ok === null ? null : el('span', ok ? '能报' : '不能报', ok ? 'yes' : 'no'));
const reportHref = () => 'family.html?stage=selection' + ($('province').value ? '&province=' + $('province').value : '');
const comboName = combo => combo.replaceAll('+', '、');

function drawCombo(box, r) {
  box.append(el('p', `${comboName(r.combo)}：${r.total.toLocaleString()} 条本科专业要求里，能报 ${r.eligible.toLocaleString()} 条（${(r.eligible / r.total * 100).toFixed(1)}%）`, 'big'));
  box.append(el('p', '同一个专业在不同学校各算一条。', 'muted'), reportCard());
  box.append(el('h3', '各个方向能报多少（受影响最大的在前）'));
  const list = el('ul', undefined, 'rows');
  for (const item of r.directions) {
    const share = item.ok / item.total, li = el('li');
    li.append(el('span', item.name), el('span', `${Math.floor(share * 1000) / 10}%`, share < 0.5 ? 'no' : 'yes'));
    const bar = el('div', undefined, share < 0.5 ? 'bar low' : 'bar'), fill = el('i'); fill.style.width = `${share * 100}%`; bar.append(fill); li.append(bar);
    list.append(li);
  }
  box.append(list);
}
// 放在结果第一行下面：结果可能有几百行，放在最后家长看不到。
function reportCard() {
  const card = el('div', undefined, 'report-card'), link = el('a', '带孩子一起填', 'primary');
  link.href = reportHref();
  card.append(el('p', '查完还拿不定主意？', 'card-title'), el('p', '这里只说能不能报。孩子适不适合，还要看名次、兴趣和你们各自的想法。填一份高一报告，预览免费。'), link);
  return card;
}
function drawRows(box, r, showSchool) {
  const list = el('ul', undefined, 'rows');
  for (const item of r.rows) {
    const li = el('li'), left = el('span');
    left.append(el('span', showSchool ? `${item.school} · ${item.major}` : item.major), document.createElement('br'), el('span', item.requirement, 'req'));
    li.append(left); const tag = mark(item.ok); if (tag) li.append(tag);
    li.append(el('small', item.locator)); list.append(li);
  }
  box.append(list);
  if (r.total > r.rows.length) box.append(el('p', `一共 ${r.total.toLocaleString()} 条，这里只列前 ${r.rows.length} 条。${showSchool ? '想看某所学校，请用“按学校”查。' : ''}`, 'note'));
}
function nameButtons(names) {
  const wrap = el('div', undefined, 'names');
  for (const name of names) { const button = el('button', name); button.type = 'button'; button.addEventListener('click', () => { $('keyword').value = name; search(); }); wrap.append(button); }
  return wrap;
}
function draw(r) {
  const box = $('result'); box.replaceChildren(); box.hidden = false;
  if (r.by === 'combo') drawCombo(box, r);
  else if (r.by === 'school' && r.names) {
    if (!r.nameTotal) box.append(el('p', '这份官方要求里没有找到这所学校。', 'big'), el('p', '请检查是不是全称。如果写对了仍查不到，可能是它没有列在这份表里，请到学校招生网核对。'));
    else box.append(el('p', `找到 ${r.nameTotal} 所名称相近的学校，点一所看要求：`, 'big'), nameButtons(r.names), ...(r.nameTotal > r.names.length ? [el('p', `只列出前 ${r.names.length} 所，名称写完整些可以缩小范围。`, 'note')] : []));
  } else if (!r.total) box.append(el('p', '没有找到这个专业。', 'big'), el('p', '换个写法试试，例如只写“计算机”。有的学校按大类招生，专业名会写成“计算机类”。'));
  else {
    const title = r.by === 'school' ? r.school : `名称里有“${$('keyword').value.trim()}”的专业`;
    box.append(el('p', `${title}：${r.total.toLocaleString()} 条${r.combo ? `，选${comboName(r.combo)}能报 ${r.eligible.toLocaleString()} 条` : ''}`, 'big'), reportCard());
    if (r.similar?.length) box.append(el('p', '名称相近的学校：', 'muted'), nameButtons(r.similar));
    if (r.groups) {
      box.append(el('h3', '各种要求各有多少条'));
      const list = el('ul', undefined, 'rows');
      for (const group of r.groups) { const li = el('li'); li.append(el('span', group.requirement)); const right = el('span', `${group.count.toLocaleString()} 条`); const tag = mark(group.ok); if (tag) right.append(' ', tag); li.append(right); list.append(li); }
      box.append(list, el('h3', '逐条要求'));
    }
    drawRows(box, r, r.by === 'major');
  }
  const source = el('div', undefined, 'source'), link = el('a', `${r.source.publisher}《${r.source.title}》 ↗`);
  if (/^https?:\/\//.test(r.source.url)) { link.href = r.source.url; link.target = '_blank'; link.rel = 'noopener'; }
  source.append(el('span', '来源：'), link);
  if (NATIONAL[r.province]) source.append(el('p', `${NATIONAL[r.province]}没有公布本省的分专业清单，这里用的是上海市教育考试院公布的全国汇总表，部分在${NATIONAL[r.province]}招生的学校不在表里。`, 'note'));
  if (r.versionOnly) source.append(el('p', '北京公布的是“2027版”，没有写明 2028 年及以后是否适用。2028、2029 届请当作参考，以当年公布的为准。', 'note'));
  source.append(el('p', '表里有的学校和专业，当年不一定在本省招生，以当年招生计划为准。'));
  box.append(source);
}
async function search() {
  const province = $('province').value, combo = comboText(), q = $('keyword').value.trim();
  if (!province) { say('请先选择高考报名地。'); $('province').focus(); return; }
  if (by === 'combo' && !combo) { say('请先选好三门。'); return; }
  if (by !== 'combo' && chosen.length && !combo) { say('三门没有选全。选满三门，或者全部点掉再查。'); return; }
  if (by !== 'combo' && q.length < 2) { say('请至少输入两个字。'); $('keyword').focus(); return; }
  const mine = ++ticket;
  say('正在查询……');
  try {
    const params = new URLSearchParams({ province, by, combo, q: by === 'combo' ? '' : q });
    const response = await fetch('/api/requirements?' + params);
    const data = await response.json();
    if (mine !== ticket) return;
    if (!response.ok) { $('result').hidden = true; say(data.message || '查询暂时不可用，请稍后再试。'); return; }
    say(''); draw(data.result);
    $('result').scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch { if (mine === ticket) say('网络不通，请稍后再试。'); }
}

for (const button of document.querySelectorAll('[data-by]')) button.addEventListener('click', () => setBy(button.dataset.by));
$('lookup').addEventListener('submit', event => { event.preventDefault(); search(); });
$('province').addEventListener('change', () => {
  $('result').hidden = true; say(''); drawSubjects();
  for (const link of document.querySelectorAll('[data-report]')) link.href = reportHref();
});
const wanted = new URLSearchParams(location.search).get('province');
for (const [code, name] of Object.entries(PROVINCES)) $('province').append(new Option(name, code));
(async () => {
  try {
    const coverage = (await (await fetch('/api/data-coverage')).json()).coverage?.byProvince || {};
    if (Object.keys(coverage).length) for (const option of $('province').options) if (option.value && !coverage[option.value]?.selectionOpen) { option.disabled = true; option.textContent += '（暂未开通）'; }
  } catch { /* 读不到时不拦，交给服务器判断 */ }
  if (PROVINCES[wanted] && !$('province').value) { $('province').value = wanted; $('province').dispatchEvent(new Event('change')); }
})();
setBy('combo');
