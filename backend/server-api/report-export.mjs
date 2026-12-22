// 把一份已保存的报告渲染成「自包含 HTML 单文件」：不引用任何外部 CSS/字体/图片，
// 双击即可打开，也能直接在浏览器里打印或用「打印 → 存为 PDF」转成 PDF。
// 纯字符串拼接，不依赖 Node 或浏览器 API，Cloudflare Workers 与 Node 都能跑。

const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));

const PRODUCT_NAMES = {
  'selection-starter-19-9': '高一选科 AI 分析',
  'admission-99': '高三志愿核验版',
  'admission-199': '高三志愿基础版',
  'admission-399': '高三志愿深度版'
};

// 模型按约定输出 high/medium/low，家长看到的应是中文。
const PRIORITY_LABELS = { high: '优先做', medium: '接着做', low: '有空再做' };

export function reportFileName(report, extension = 'html') {
  const product = PRODUCT_NAMES[report?.derived?.productId] || '规划资料';
  // 文件名里只保留安全字符，避免不同系统解压/保存时出现乱码或非法字符。
  const safe = String(product).replace(/[\\/:*?"<>|\s]/g, '');
  return `升学有据-${safe}-${String(report?.id || 'report').slice(0, 8)}.${extension}`;
}

// 家长看到的应该是「2026-11-15 11:00」，不是带 T/Z 的 ISO 串。
function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? '');
  try {
    return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

const STYLE = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;padding:32px 20px 64px;background:#f5f6f8;color:#1b2330;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif}
.page{max-width:760px;margin:0 auto;background:#fff;border:1px solid #e2e6ec;border-radius:14px;padding:36px 34px 30px}
.brand{font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#5b6b82;margin:0 0 10px}
h1{font-size:26px;line-height:1.35;margin:0 0 8px}
.meta{color:#5b6b82;font-size:14px;margin:0 0 22px}
.meta span+span::before{content:" · ";color:#b3bccb}
.lead{margin:0 0 22px;padding:14px 16px;background:#f6f8fb;border-left:3px solid #1f6feb;border-radius:0 8px 8px 0;color:#26303f}
.notice{border:1px solid #f0d9a8;background:#fdf8ec;border-radius:10px;padding:14px 16px;margin:0 0 26px;font-size:14px;line-height:1.65}
.notice strong{display:block;margin-bottom:4px;color:#8a5a09}
h2{font-size:19px;margin:30px 0 12px;padding-bottom:8px;border-bottom:1px solid #e8ecf1}
h2:first-of-type{margin-top:6px}
.card{border:1px solid #e2e6ec;border-radius:10px;padding:14px 16px;margin:0 0 10px;background:#fbfcfd}
.card strong{display:block;margin-bottom:4px}
.card p{margin:0}
.card small{display:block;margin-top:8px;color:#77869c;font-size:12.5px;word-break:break-all}
ul.unknowns{margin:0;padding-left:20px}
ul.unknowns li{margin:0 0 6px}
.disclaimer{margin:28px 0 0;padding-top:16px;border-top:1px solid #e8ecf1;color:#5b6b82;font-size:13.5px}
footer{margin:22px 0 0;color:#8894a6;font-size:12.5px;line-height:1.8}
.muted{color:#77869c}
.signals{background:#f4f1e4;border-left:4px solid #758665;border-radius:4px;padding:6px 16px;margin:12px 0}.signals li{margin:6px 0}
h3{font-size:16.5px;margin:22px 0 8px}
.tbl{overflow-x:auto;margin:6px 0 12px}
.tbl table{border-collapse:collapse;width:100%;font-size:13.5px;line-height:1.5}
.tbl th,.tbl td{border-bottom:1px solid #e8ecf1;padding:5px 8px;text-align:left;vertical-align:top}
.tbl thead th{background:#f6f8fb;color:#5b6b82;font-weight:600}
.low{color:#a3341f}
@media print{.tbl{overflow:visible}.tbl table{break-inside:auto}.tbl tr{break-inside:avoid}}
@media (max-width:520px){body{padding:16px 12px 40px}.page{padding:24px 18px;border-radius:10px}h1{font-size:21px}}
@media print{body{background:#fff;padding:0;font-size:12pt}.page{max-width:none;border:0;border-radius:0;padding:0}.notice{break-inside:avoid}.card{break-inside:avoid}}
`;

// 高一报告里程序算出的表（与网页 preview/selection-view.js 内容一致）。
const pctText = value => value === null || value === undefined ? '—' : value + '%';
const comboText = combo => String(combo).replace(/\+/g, '');
function htmlTable(head, rows) {
  return `<div class="tbl"><table>${head.some(Boolean) ? `<thead><tr>${head.map(cell => `<th>${esc(cell)}</th>`).join('')}</tr></thead>` : ''}<tbody>${rows.map(cells => `<tr>${cells.map((cell, i) => i ? `<td>${cell}</td>` : `<th>${cell}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
// 家长或孩子只勾了方向里的部分专业类时，方向名后面写明只看哪几类（与 selection-view.js 一致）。
const dirName = d => d.name + (d.focus?.length ? `（只看${d.focus.join('、')}）` : '');
const lowText = share => share !== null && share !== undefined && share < 50 ? `<strong class="low">${pctText(share)}</strong>` : pctText(share);
// 前半部分：孩子的情况、值得了解的方向、家长和孩子的不同、组合推荐（放在 AI 解读前面）。
// 报告开头的三句话。和 preview/selection-view.js 的 signalLines 写法相同，改一处要两处一起改。
function signalLines(s) {
  if (!s) return [];
  const added = s.systemAdded || [];
  const lines = [!added.length ? `有 ${s.directions} 个方向值得先去了解，都是你们自己选的。`
    : added.length === s.directions ? `按孩子的名次和兴趣，有 ${s.directions} 个方向值得先去了解：${added.join('、')}（你们还没有选方向，这些都是按兴趣和成绩算出来的）。`
    : `按孩子的名次和兴趣，有 ${s.directions} 个方向值得先去了解，其中 ${added.length} 个是你们俩都没选、按兴趣和成绩算出来的：${added.join('、')}。`];
  if (s.closing) {
    const who = s.closing.whose === 'child' ? '孩子自己选的方向' : '家长选的方向';
    lines.push(s.closing.count
      ? `可选的 ${s.closing.total} 种组合里，有 ${s.closing.count} 种会关上${who}（这个方向一半以上的专业报不了）。`
      : `可选的 ${s.closing.total} 种组合都能保住${who}。`);
  }
  if (s.differ) lines.push(s.differ.count
    ? `家长和孩子在 ${s.differ.count} 个方向上想法不同（只有一方选了）${s.differ.both ? `，在 ${s.differ.both} 个方向上想到了一起` : ''}。`
    : '家长和孩子选的方向完全一致。');
  else if (s.missingSide) lines.push(s.missingSide === 'parent' ? '只有孩子选了方向；家长也选一下，就能看到两边想法哪里不同。' : '只有家长选了方向；让孩子也选一下，就能看到两边想法哪里不同。');
  return lines;
}

// 高三报告里程序算出的部分（与网页 preview/admission-view.js 内容一致，改一处要两处一起改）。
const ADM_TAGS = { gaoxiao: '高校专项', difang: '地方专项', coop: '中外合作', teacher: '师范类', day: '走读', campus: '分校区', private: '民办', dup: '同名多代号', req: '选考要求待核对' };
const num = value => value === null || value === undefined ? '—' : Number(value).toLocaleString('zh-CN');
function admissionRankLine(a) {
  const r = a.rank;
  if (!r) return '没有可用的位次，没法分档。';
  const value = r.atMost ? `前 ${num(r.value)} 名以内` : num(r.value);
  return r.from === 'rank'
    ? `全省位次 ${value}（家长填写的${r.kind === 'gaokao' ? '高考' : '模考'}位次${r.kind === 'gaokao' ? '' : '，只能粗略参考'}）`
    : `${r.score} 分，按${a.provinceName}${r.table?.year || a.dataYear}年${a.track ? a.track + '类' : ''}一分一段表换算，全省位次约 ${value}${r.kind === 'gaokao' ? '' : '（模考分数折算，模考难度和高考不同，误差可能很大）'}`;
}
const admUnit = a => a.unitWord || '专业';
const admProg = item => item.prog + (item.maybe?.length ? `（可能包含：${item.maybe.join('、')}${item.maybeTotal > item.maybe.length ? ' 等' : ''}）` : '');
const admRank = (rank, score, from) => rank === null || rank === undefined ? '—' : num(rank) + (from === 'score' && score ? `（${score} 分）` : '');
function admissionItems(a, items, median) {
  const where = item => [item.city || item.province || '', item.syl ? '双一流' : ''].filter(Boolean).join(' · ') || '—';
  const tags = item => (item.tags || []).filter(tag => ADM_TAGS[tag]).map(tag => ADM_TAGS[tag]).join('、') || '—';
  return htmlTable(['院校', admUnit(a), `${a.dataYear}年最低位次`, ...(a.prevYear ? [`${a.prevYear}年`] : []), '所在地', '说明', ...(median ? [`该校普通${admUnit(a)}位次中位数`] : [])],
    items.map(item => [esc(item.inst), esc(admProg(item)), esc(admRank(item.rank, item.minScore, item.rankFrom)), ...(a.prevYear ? [esc(admRank(item.prevRank, item.prevScore, item.rankFrom))] : []), esc(where(item)), esc(tags(item)), ...(median ? [num(item.instMedian)] : [])]));
}
function admissionTopHtml(a) {
  let html = `<h2>孩子的位次和能报的范围</h2><p class="muted">${esc(`${a.provinceName}${a.track ? ' · ' + a.track + '类' : ''} · 按${a.dataYear}年${a.batch}投档表（按“${a.unit}”投档${a.volunteers ? `，可填 ${a.volunteers} 个志愿` : ''}）`)}</p>`;
  html += htmlTable(['', ''], [
    ['位次', esc(admissionRankLine(a))],
    ['选考科目', esc(a.subjects?.length ? a.subjects.join('、') : '没有填全')],
    ['能报的范围', esc(`${a.dataYear}年共 ${num(a.totals.programs)} 个“${a.unit || '院校+专业'}”，按选考科目能报 ${num(a.totals.eligible)} 个${a.region === 'home' ? `，${(a.regionText || '本省').replace(/^只看/, '')} ${num(a.totals.pool)} 个` : ''}${a.directions?.length ? `，属于选定方向的 ${num(a.totals.inDirs)} 个` : ''}`)],
    ['预算', esc(a.budgetText || '—')],
  ]);
  html += `<h2>按往年位次分三档</h2><p class="muted">${esc(a.bands.map(b => `${b.name} ${num(b.total)} 个（${num(b.institutions)} 所学校）`).join(' · '))}</p>`;
  for (const band of a.bands) {
    html += `<h3>${esc(band.name)}</h3><p class="muted">${esc(band.explain)}</p>`;
    html += band.items.length ? admissionItems(a, band.items) + (band.total > band.items.length ? `<p class="muted">${esc(`这一档共 ${num(band.total)} 个，表里列出排在前面的 ${band.items.length} 个（孩子选的方向在前，同一所学校最多列两个）。`)}</p>` : '') : `<p class="muted">这一档没有符合条件的${admUnit(a)}。</p>`;
  }
  html += `<p class="muted">${esc(a.method)}</p>`;
  if (a.hidden?.length) {
    html += '<h2>可能漏掉的路</h2><p class="muted">下面每一类都是从官方表里直接算出来的，各有要接受的条件，适不适合要结合孩子的意愿看。</p>';
    for (const group of a.hidden) {
      html += `<h3>${esc(`${group.title}（${num(group.total)} ${group.type === 'door' || group.type === 'city' ? '所学校' : '个' + admUnit(a)}）`)}</h3>`;
      if (group.condition) html += `<p class="muted">${esc(group.condition)}</p>`;
      if (group.items.length) html += admissionItems(a, group.items, ['special', 'door', 'coop'].includes(group.type));
    }
  }
  return html;
}
function admissionSupportHtml(a) {
  let html = '';
  if (a.directions?.length) {
    const who = d => [d.child && '孩子', d.parent && '家长', d.system && '按兴趣补充'].filter(Boolean).join('、');
    html += '<h2>各方向在三档里有多少</h2>' + htmlTable(['方向', '谁选的', '冲', '稳', '保'], a.directions.map(d => [esc(d.name + (d.focus?.length ? `（只看${d.focus.join('、')}）` : '')), esc(who(d)), num(d.reach), num(d.match), num(d.safe)]));
    if (a.differences) {
      const parts = [a.differences.both.length && '两边都选了' + a.differences.both.join('、'), a.differences.childOnly.length && '只有孩子选的：' + a.differences.childOnly.join('、'), a.differences.parentOnly.length && '只有家长选的：' + a.differences.parentOnly.join('、')].filter(Boolean);
      if (parts.length) html += `<p class="muted">${esc(parts.join('；') + '。')}</p>`;
    }
  }
  if (a.junshi) {
    const lines = Object.entries(a.junshi.lines).map(([k, v]) => `${k}生 ${v} 分`).join('、');
    html += `<h2>定向培养军士</h2><p>${esc(`${a.provinceName}${a.junshi.year}年体检资格线：${lines}。${a.junshi.score ? `孩子 ${a.junshi.score} 分，${Object.entries(a.junshi.over).map(([k, ok]) => (ok ? '达到' : '没达到') + k + '生线').join('、')}（今年的线会重新公布）。` : '填了分数才能对照。'}还要参加体检和政治考核，院校、专业和服役要求以当年招生计划为准。`)}</p>`;
  }
  if (a.sources?.length) html += '<h2>这部分用到的官方资料</h2><ul>' + a.sources.map(src => `<li>${/^https?:\/\//.test(src.url || '') ? `<a href="${esc(src.url)}">${esc(`${src.publisher}《${src.title}》`)}</a>` : esc(`${src.publisher}《${src.title}》`)}${src.published ? esc(`（${src.published}）`) : ''}</li>`).join('') + '</ul>';
  return html;
}

function analysisTopHtml(a) {
  if (a?.kind === 'admission') return admissionTopHtml(a);
  if (!a || !Array.isArray(a.combos)) return '';
  const mode = { '312': '3+1+2', '33': '六选三', '33-tech': '七选三' }[a.mode] || '';
  const colName = combo => comboText(combo) + (combo === a.bestFit ? '（成绩最匹配）' : '');
  let html = '';
  // 只重算了表格（没有调用 AI）时写明，措辞与 selection-view.js 一致。
  if (a.recalc) html += `<p class="muted"><strong>表格已于 ${esc(formatTime(a.recalc.at))} 按修改后的条件重新计算（没有调用 AI）。</strong>AI 解读是 ${esc(formatTime(a.recalc.aiAt))} 按当时的条件写的，可能和新表格对不上，以表格为准。</p>`;
  const lines = signalLines(a.signals);
  if (lines.length) html += `<div class="signals"><h2>先看这几件事</h2><ul>${lines.map(text => `<li>${esc(text)}</li>`).join('')}</ul><p class="muted">都是程序按官方选科要求和你们填写的内容算出来的，不是预测；下面逐项展开。</p></div>`;
  const p = a.profile;
  if (p) {
    const rows = [
      ['学得最好', p.strongest.map(s => `${s.subject}（年级前 ${s.avgTopPct}%）`).join('、')], ['相对吃力', p.weakest.map(s => `${s.subject}（年级前 ${s.avgTopPct}%）`).join('、')],
      ['最近的变化', [...p.rising.map(s => `${s.subject}前进 ${s.change} 个百分点`), ...p.falling.map(s => `${s.subject}后退 ${-s.change} 个百分点`)].join('；')],
      ['孩子喜欢', p.liked.join('、')], ['不太喜欢', p.disliked.join('、')], ['自评最像', p.traits.map(t => `${t.label}（${t.value}）`).join('；')], ['将来更看重', p.values.join('、')],
      ['做什么最投入', p.words.absorbed && `“${p.words.absorbed}”`], ['最怕哪科', p.words.worry && `“${p.words.worry}”`], ['将来想做什么', p.words.wish && `“${p.words.wish}”`],
    ].filter(([, value]) => value);
    html += '<h2>孩子是什么样的</h2><p class="muted">按家长和孩子填写的内容整理，没有加入任何推测。</p>' + htmlTable(['', ''], rows.map(([term, value]) => [esc(term), esc(value)]));
  }
  if (a.directions?.length) {
    html += '<h2>值得先去了解的方向</h2><p class="muted">包括孩子自己选的、家长希望保留的，以及按孩子的兴趣自评和各科表现算出来的。匹配＝相关兴趣自评和相关科目（年级位置 70% + 喜欢程度 30%）各占一半，是试用规则，不是测评，最后要靠孩子自己去体验和判断。</p>';
    html += htmlTable(['方向', '谁提的', '为什么值得了解', '匹配', '本省专业'], a.directions.map(d => [esc(dirName(d)), esc([d.child && '孩子选的', d.parent && '家长选的', d.system && '按兴趣和成绩算出'].filter(Boolean).join('、')),
      esc([d.traits.length && '兴趣：' + d.traits.map(t => `${t.label}（${t.value}）`).join('；'), d.subjects.length && '科目：' + d.subjects.map(s => s.subject + (s.avgTopPct !== null ? ` 前 ${s.avgTopPct}%` : '') + (s.liking ? ` 喜欢 ${s.liking}/5` : '')).join('、'), d.note].filter(Boolean).join('；') || '—'),
      d.fit === null ? '—' : esc(Number(d.fit).toFixed(2)), `${esc(d.total)} 个`]));
  }
  const diff = a.differences;
  if (diff) {
    html += '<h3>家长和孩子想的不一样的地方</h3><ul>' + [diff.both.length && '两边都选了：' + diff.both.join('、'),
      diff.childOnly.length && '只有孩子选的：' + diff.childOnly.map(d => d.name + (d.fit !== null ? `（匹配 ${Number(d.fit).toFixed(2)}）` : '')).join('、'),
      diff.parentOnly.length && '只有家长选的：' + diff.parentOnly.map(d => d.name + (d.traits?.length ? `（孩子对相关兴趣的自评：${d.traits.join('；')}）` : '')).join('、')].filter(Boolean).map(text => `<li>${esc(text)}</li>`).join('') + '</ul>';
  }
  const keepLabel = a.keepLabel || a.preferredGates || [];
  const prefHead = keepLabel.length ? [a.keepByDirections ? '要保住的方向可报' : '关注方向可报'] : [];
  html += `<h2>${a.directions?.length ? '选哪三门，能保住这些方向' : '组合推荐（程序按官方全表计算）'}</h2><p class="muted">${esc(a.provinceName)}${a.examYear ? ' ' + esc(a.examYear) + ' 届' : ''} · ${mode} · 共核对 ${esc(a.totalPrograms)} 条本科专业选考要求${a.offered?.length ? ` · 只比较学校开设的 ${a.offered.length} 种组合` : ''}</p>`;
  html += htmlTable(['组合', '本科专业可报', ...prefHead, '成绩与兴趣匹配', '关上了什么'], a.combos.map(row => {
    const closed = [...(row.blockedDirs?.length ? ['关上' + row.blockedDirs.join('、')] : []), row.blockedGoals ? `${row.blockedGoals} 个目标报不了` : ''].filter(Boolean).join('；');
    return [`${row.rank}. ${esc(comboText(row.combo))}${a.recommended?.includes(row.combo) ? ' ★' : ''}${row.combo === a.bestFit ? '（成绩最匹配）' : ''}`, pctText(row.share), ...(prefHead.length ? [pctText(row.prefShare)] : []),
      row.fit === null ? '—' : esc(Number(row.fit).toFixed(2)), closed ? `<strong class="low">${esc(closed)}</strong>` : '都能保住'];
  }));
  html += `<p class="muted">${esc(a.method)}</p>`;
  const columns = a.gates?.columns || [];
  if (a.directions?.length && a.directions[0].shares && columns.length) {
    html += '<h3>每个方向，各组合能报多少</h3><p class="muted">低于 50% 的加粗标出：选这个组合，这个方向的大部分专业就报不了。</p>';
    html += htmlTable(['方向（本省专业数）', ...columns.map(colName)], a.directions.map(d => [`${esc(dirName(d))}（${esc(d.total)}）`, ...d.shares.map(lowText)]));
  }
  return html;
}
// 后半部分：支撑材料（放在行动建议后面）。
function analysisSupportHtml(a) {
  if (a?.kind === 'admission') return admissionSupportHtml(a);
  if (!a || !Array.isArray(a.combos)) return '';
  const colName = combo => comboText(combo) + (combo === a.bestFit ? '（成绩最匹配）' : '');
  let html = '<h2>支撑材料</h2>';
  const subjects = (a.subjects || []).filter(item => item.count || item.liking);
  if (subjects.length) html += '<h3>各科年级位置</h3>' + htmlTable(['科目', '平均年级位置', '走势', '喜欢程度'], subjects.map(item => [esc(item.subject), item.avgTopPct === null ? '未填' : `前 ${esc(item.avgTopPct)}%`,
    item.changePct === null ? '—' : item.changePct > 0 ? `前进 ${esc(item.changePct)} 个百分点` : item.changePct < 0 ? `后退 ${esc(-item.changePct)} 个百分点` : '持平', item.liking ? esc(item.liking) + ' / 5' : '—']));
  if (a.gates?.rows?.length) {
    html += '<h3>各组合在每个学科门类能报的比例</h3><p class="muted">低于 50% 的加粗标出。★ 是要保住的方向所在的门类。</p>';
    html += htmlTable(['门类（专业数）', ...a.gates.columns.map(colName)], a.gates.rows.map(row => [`${esc(row.name)}${row.preferred ? ' ★' : ''}（${esc(row.total)}）`, ...row.shares.map(lowText)]));
  }
  if (a.goals?.length) {
    const columns = a.gates?.columns || a.recommended || [];
    html += '<h3>家长目标逐条核对</h3>' + htmlTable(['目标', '官方选考要求（专业数）', ...columns.map(colName)], a.goals.map(goal => [esc(goal.goal),
      !goal.inList ? '本省清单里没有这所学校' : goal.matched ? esc(goal.requirements.map(r => `${r.text}（${r.count}）`).join('；')) : '没有找到匹配的专业',
      ...columns.map((combo, i) => goal.matched ? `${esc(goal.eligible[i])} / ${esc(goal.matched)}` : '—')]));
  }
  if (a.strength?.goals?.length) {
    const s = a.strength;
    html += '<h3>目标院校和专业：对照第二轮“双一流”名单</h3><p class="muted">名单是国家重点建设的高校和学科（一级学科），不是排名。本科专业和学科不是一一对应，只在名称相同、或专业名以学科名开头再接“及/与”时才标出（例如电气工程及其自动化 → 电气工程），宁可漏标不乱标。不在名单里不等于专业不好。</p>';
    html += htmlTable(['目标', '建设高校', '建设学科对照'], s.goals.map(item => {
      if (!item.school) return [esc(item.goal), '只写了专业', item.total ? esc(`本省清单中有 ${item.total} 所学校的这类专业对应其建设学科：${item.schools.map(x => x.school + (x.campuses?.length ? '（含' + x.campuses.join('、') + '）' : '')).join('、')}${item.total > item.schools.length ? ' 等' : ''}（按名单顺序，不是排名；北大、清华自主确定学科，不在其中）`) : '本省清单中没有名称能对上建设学科的学校'];
      if (!item.syl) return [esc(item.goal), '不在名单', '—'];
      if (item.selfDetermined) return [esc(item.goal), '是', '建设学科由学校自主确定，名单未列出'];
      const matched = item.matches.map(m => `${m.programs.join('、')} → ${m.discipline}`).join('；');
      return [esc(item.goal), '是', esc(matched ? `对应建设学科：${matched}` : `建设学科：${item.disciplines.join('、')}（没有和目标专业同名的）`)];
    }));
    html += `<p class="muted">来源：${/^https?:\/\//.test(s.source?.url || '') ? `<a href="${esc(s.source.url)}">` : ''}${esc(s.source?.publisher)}《${esc(s.source?.title)}》${/^https?:\/\//.test(s.source?.url || '') ? '</a>' : ''}（${esc(s.source?.publishedAt)}）。程序用两种方法读取原文 PDF、逐校一致，未逐条人工查看。</p>`;
  }
  if (a.history?.length) {
    html += `<h3>目标院校在本省的往年投档（只作参考）</h3><p class="muted">这是往年结果，${esc(a.examYear || '三年后')}届的录取会变化，不能当作预测。</p>`;
    for (const item of a.history) {
      html += `<p><strong>${esc(item.school)}</strong> · 来源：${item.sources.map(s => /^https?:\/\//.test(s.url || '') ? `<a href="${esc(s.url)}">${esc(s.title)}</a>` : esc(s.title)).join('；')}</p>`;
      html += htmlTable(['年份', '批次 / 科类', '数量', '最低分', '最低位次'], item.groups.map(g => [esc(g.year), esc(g.batch + (g.track && g.track !== '综合' ? ' · ' + g.track : '')), `${esc(g.count)} 个${g.unit === '院校专业组' ? '专业组' : '专业'}`, g.scores ? esc(g.scores.join('–')) : '未列', g.ranks ? esc(g.ranks.join('–')) : '未列']));
    }
  }
  if (a.dataSource) html += `<p class="muted">选科要求来源：${/^https?:\/\//.test(a.dataSource.url || '') ? `<a href="${esc(a.dataSource.url)}">` : ''}${esc(a.dataSource.publisher)}${a.dataSource.title ? '《' + esc(a.dataSource.title) + '》' : ''}${/^https?:\/\//.test(a.dataSource.url || '') ? '</a>' : ''}</p>`;
  return html;
}

export function buildReportHtml(report, { generatedAt = new Date().toISOString(), pdf = false } = {}) {
  const content = report?.report || {};
  const productName = PRODUCT_NAMES[report?.derived?.productId] || '规划资料';
  const findings = Array.isArray(content.findings) ? content.findings : [];
  const actions = Array.isArray(content.actions) ? content.actions : [];
  const unknowns = Array.isArray(content.unknowns) ? content.unknowns : [];
  const sources = (content.references || []).map(ref => {
    const source = ref.source;
    const citation = /^https?:\/\//.test(source?.url || '') ? ` <a href="${esc(source.url)}">${esc(source.publisher)} · ${esc(source.locator)}</a>` : '';
    return `<li>${esc(ref.id)} · ${esc(ref.label)}${citation}</li>`;
  }).join('');

  const findingsHtml = findings.length
    ? findings.map(item => `<article class="card"><strong>${esc(item.title || '关键发现')}</strong><p>${esc(item.analysis || '')}</p>${Array.isArray(item.evidenceIds) && item.evidenceIds.length ? `<small>依据：${esc(item.evidenceIds.join('、'))}</small>` : ''}</article>`).join('')
    : '<p class="muted">本次报告未生成关键发现条目。</p>';

  const actionsHtml = actions.length
    ? actions.map(item => `<article class="card"><strong>${esc(PRIORITY_LABELS[item.priority] || item.priority || '建议')}</strong><p>${esc(item.action || '')}</p></article>`).join('')
    : '<p class="muted">本次报告未生成行动建议。</p>';

  const unknownsHtml = unknowns.length
    ? `<ul class="unknowns">${unknowns.map(item => `<li>${esc(item)}</li>`).join('')}</ul>`
    : '<p class="muted">本次报告未列出待核验项。</p>';

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(productName)} · 升学有据</title>
<style>${STYLE}</style></head>
<body><main class="page">
<p class="brand">升学有据 · 高中成长规划</p>
<h1>${esc(productName)}</h1>
<p class="meta"><span>生成于 ${esc(formatTime(report?.createdAt))}</span><span>报告编号 ${esc(String(report?.id || '').slice(0, 8))}</span></p>
${content.summary ? `<p class="lead">${esc(content.summary)}</p>` : ''}
<div class="notice"><strong>本报告由 AI 辅助生成，仅供参考</strong>报告只基于当次保存的已核验事实与家庭输入生成，不构成录取承诺、专业资格确认或学校的正式意见。请在填报前打开对应届别的官方招生章程和省级文件逐项核验。</div>
${analysisTopHtml(content.analysis)}
<h2>${content.analysis ? 'AI 解读' : '关键发现'}</h2>
${findingsHtml}
<h2>${content.analysis?.kind === 'admission' ? '出分前后可以做的核实' : content.analysis ? '接下来一两个月可以一起做的' : '下一步行动'}</h2>
${actionsHtml}
${analysisSupportHtml(content.analysis)}
<h2>待核验项</h2>
${unknownsHtml}
${sources ? '<h2>家庭自述和原始依据</h2><ul>' + sources + '</ul>' : ''}
${content.disclaimer ? `<p class="disclaimer">${esc(content.disclaimer)}</p>` : ''}
<footer>报告编号 ${esc(report?.id || '')} · 省份 ${esc(report?.provinceCode || '')} · 事实快照 ${esc(report?.factSnapshotVersion || '')} · 导出时间 ${esc(formatTime(generatedAt))}<br>
肥城峰歌数创软件开发商行（个体工商户）· 统一社会信用代码 92370983MABW1T8B16<br>
${pdf ? '本文件为离线副本。' : '本文件为离线副本，双击即可打开；如需 PDF，可在浏览器中用「打印 → 另存为 PDF」生成。'}</footer>
</main></body></html>`;
}
