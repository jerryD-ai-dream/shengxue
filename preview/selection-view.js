'use strict';
// 高一报告里程序算出的部分。family.html 和 report-view.html 共用；数据来自服务器 report.analysis，不经过 AI 改写。
// part: 'top'（孩子的情况、值得了解的方向、家长和孩子的不同、组合推荐）放在 AI 解读前面；
//       'support'（各科位置、门类表、目标核对、“双一流”对照、往年投档、来源）放在行动建议后面；不传就全部画。
(function (root) {
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null && text !== '') node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const label = combo => String(combo).replace(/\+/g, '');
  // 只勾了方向里的部分专业类时，方向名后面写明只看哪几类（与 report-export.mjs 一致）。
  const dirName = d => d.name + (d.focus?.length ? `（只看${d.focus.join('、')}）` : '');
  const pct = value => value === null || value === undefined ? '—' : value + '%';
  function table(head, rows, className) {
    const wrap = el('div', '', 'sv-scroll');
    const t = el('table', '', 'sv-table' + (className ? ' ' + className : ''));
    const thead = el('thead'); const tr = el('tr');
    head.forEach(text => tr.append(el('th', text)));
    thead.append(tr);
    const tbody = el('tbody');
    rows.forEach(cells => {
      const row = el('tr');
      cells.forEach((cell, index) => {
        const td = el(index ? 'td' : 'th');
        if (cell instanceof Node) td.append(cell); else td.textContent = cell ?? '—';
        row.append(td);
      });
      tbody.append(row);
    });
    t.append(thead, tbody); wrap.append(t);
    return wrap;
  }
  function bar(value) {
    const box = el('span', '', 'sv-bar');
    const track = el('span');
    const fill = el('span');
    fill.style.width = Math.max(0, Math.min(100, Number(value) || 0)) + '%';
    track.append(fill);
    box.append(track, el('b', pct(value)));
    return box;
  }
  function source(link, text) {
    if (!link?.url || !/^https?:\/\//.test(link.url)) return el('span', text || '');
    const a = el('a', text || link.title || link.publisher);
    a.href = link.url; a.target = '_blank'; a.rel = 'noopener';
    return a;
  }
  const lowCell = share => { const cell = el('span', pct(share)); if (share !== null && share !== undefined && share < 50) cell.className = 'sv-low'; return cell; };

  const CSS = `.sv{border-top:1px solid #dedbd1;padding-top:15px;margin-top:21px}.sv h3{font-size:18px;margin:22px 0 6px}.sv-meta,.sv-note,.sv-lock{font-size:14px;color:#59656a;margin:6px 0}.sv-lock{color:#866231;font-weight:600}
.sv-scroll{overflow-x:auto;margin:8px 0}.sv-table{border-collapse:collapse;width:100%;font-size:14px;line-height:1.5}.sv-table th,.sv-table td{border-bottom:1px solid #e6e2d6;padding:6px 8px;text-align:left;vertical-align:top;white-space:nowrap}
.sv-table thead th{font-weight:600;color:#59656a;background:#f5f2e8}.sv-table tbody th{font-weight:600}.sv-goals td:nth-child(2){white-space:normal;min-width:14em}.sv-low{color:#a3341f;font-weight:700}
.sv-syl tbody th{white-space:normal;min-width:6em}.sv-syl td:nth-child(2){min-width:0;white-space:nowrap}.sv-syl td:nth-child(3){white-space:normal;min-width:10em}
.sv-dirs tbody th{white-space:normal;min-width:7em}.sv-dirs td:nth-child(3){white-space:normal;min-width:13em}.sv-combos td:last-child{white-space:normal;min-width:8em}
.sv-bar{display:inline-flex;align-items:center;gap:6px;min-width:120px}.sv-bar span{display:inline-block;height:8px;width:70px;background:#ece8dc;border-radius:4px;overflow:hidden}.sv-bar span span{display:block;height:100%;background:#758665;border-radius:4px}.sv-bar b{font-weight:600}
.sv-school{margin-top:14px;font-size:15px}.sv details{margin:4px 0 10px}
.sv-card{display:grid;grid-template-columns:7em 1fr;gap:4px 12px;font-size:15px;margin:8px 0}.sv-card dt{color:#59656a}.sv-card dd{margin:0}.sv-quote{font-size:15px;margin:6px 0;padding-left:10px;border-left:3px solid #c9c2a8}
.sv-tag{display:inline-block;font-size:12px;line-height:1.6;padding:0 7px;border-radius:10px;margin:0 4px 2px 0;background:#ece8dc;color:#4b5547}.sv-tag.child{background:#dfe6d2}.sv-tag.parent{background:#f3e3c3}
.sv-locked{position:relative;margin:8px 0 10px}.sv-blur{filter:blur(5px);user-select:none;pointer-events:none;opacity:.75}.sv-locked-tip{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(440px,92%);background:#fffdf7;border:1px solid #d9cfb4;border-radius:10px;padding:14px 18px;box-shadow:0 8px 24px rgba(40,40,20,.12);text-align:center}.sv-locked-tip b{display:block;font-size:17px;color:#866231;margin-bottom:4px}.sv-locked-tip p{margin:0;font-size:14px;color:#3d474b;line-height:1.7}.sv-unlock{margin-top:10px;border:0;border-radius:8px;background:#758665;color:#fff;font:inherit;font-weight:700;padding:7px 18px;cursor:pointer}
.sv-signals{background:#f4f1e4;border-left:4px solid #758665;border-radius:4px;padding:10px 16px 6px;margin:4px 0 18px}.sv-signals h2{margin-top:4px}.sv-signals ul{margin:6px 0;padding-left:20px}.sv-signals li{margin:6px 0;font-size:16px}
@media(max-width:520px){.sv-card{grid-template-columns:1fr}.sv-card dt{margin-top:6px}}`;
  function injectStyle() {
    if (document.getElementById('sv-style')) return;
    const style = document.createElement('style');
    style.id = 'sv-style'; style.textContent = CSS;
    document.head.append(style);
  }

  // 报告开头的三句话。服务器 report-export.mjs 的 signalLines 用同样的写法，改一处要两处一起改。
  function signalLines(s) {
    if (!s) return [];
    const lines = [];
    const added = s.systemAdded || [];
    lines.push(!added.length ? `有 ${s.directions} 个方向值得先去了解，都是你们自己选的。`
      : added.length === s.directions ? `按孩子的名次和兴趣，有 ${s.directions} 个方向值得先去了解：${added.join('、')}（你们还没有选方向，这些都是按兴趣和成绩算出来的）。`
      : `按孩子的名次和兴趣，有 ${s.directions} 个方向值得先去了解，其中 ${added.length} 个是你们俩都没选、按兴趣和成绩算出来的：${added.join('、')}。`);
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

  function renderTop(analysis, box, locked) {
    const columnName = combo => label(combo) + (combo === analysis.bestFit ? '（成绩最匹配）' : '');
    const modeName = { '312': '3+1+2', '33': '六选三', '33-tech': '七选三' }[analysis.mode] || '';
    // 只重算了表格（没有调用 AI）时写明，措辞与 report-export.mjs 一致。
    if (analysis.recalc) {
      const time = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); };
      const note = el('p', '', 'sv-note sv-recalc');
      note.append(el('strong', `表格已于 ${time(analysis.recalc.at)} 按修改后的条件重新计算（没有调用 AI）。`), `AI 解读是 ${time(analysis.recalc.aiAt)} 按当时的条件写的，可能和新表格对不上，以表格为准。`);
      box.append(note);
    }

    // 0. 先看这几件事
    const lines = signalLines(analysis.signals);
    if (lines.length) {
      const card = el('div', '', 'sv-signals');
      card.append(el('h2', '先看这几件事'));
      const list = el('ul');
      lines.forEach(text => list.append(el('li', text)));
      card.append(list, el('p', '都是程序按官方选科要求和你们填写的内容算出来的，不是预测；下面逐项展开。', 'sv-note'));
      box.append(card);
    }

    // 1. 孩子的情况
    const p = analysis.profile;
    if (p) {
      box.append(el('h2', '孩子是什么样的'));
      box.append(el('p', '按家长和孩子填写的内容整理，没有加入任何推测。', 'sv-note'));
      const dl = el('dl', '', 'sv-card');
      const add = (term, value) => { if (value) dl.append(el('dt', term), el('dd', value)); };
      add('学得最好', p.strongest.map(s => `${s.subject}（年级前 ${s.avgTopPct}%）`).join('、'));
      add('相对吃力', p.weakest.map(s => `${s.subject}（年级前 ${s.avgTopPct}%）`).join('、'));
      add('最近的变化', [...p.rising.map(s => `${s.subject}前进 ${s.change} 个百分点`), ...p.falling.map(s => `${s.subject}后退 ${-s.change} 个百分点`)].join('；'));
      add('孩子喜欢', p.liked.join('、'));
      add('不太喜欢', p.disliked.join('、'));
      add('自评最像', p.traits.map(t => `${t.label}（${t.value}）`).join('；'));
      add('将来更看重', p.values.join('、'));
      box.append(dl);
      const words = [['做什么最投入', p.words.absorbed], ['最怕哪科', p.words.worry], ['将来想做什么', p.words.wish]].filter(([, text]) => text);
      if (words.length) {
        box.append(el('h3', '孩子自己说'));
        words.forEach(([term, text]) => box.append(el('p', `${term}：“${text}”`, 'sv-quote')));
      }
    }

    // 2. 值得先了解的方向
    if (analysis.directions?.length) {
      box.append(el('h2', '值得先去了解的方向'));
      box.append(el('p', '包括孩子自己选的、家长希望保留的，以及按孩子的兴趣自评和各科表现算出来的。匹配＝相关兴趣自评和相关科目（年级位置 70% + 喜欢程度 30%）各占一半，是试用规则，不是测评，只说明“值得先去了解”，最后要靠孩子自己去体验和判断。', 'sv-note'));
      const rows = analysis.directions.map(d => {
        const who = el('span');
        if (d.child) who.append(el('span', '孩子选的', 'sv-tag child'));
        if (d.parent) who.append(el('span', '家长选的', 'sv-tag parent'));
        if (d.system) who.append(el('span', '按兴趣和成绩算出', 'sv-tag'));
        const why = [d.traits.length && '兴趣：' + d.traits.map(t => `${t.label}（${t.value}）`).join('；'), d.subjects.length && '科目：' + d.subjects.map(s => s.subject + (s.avgTopPct !== null ? ` 前 ${s.avgTopPct}%` : '') + (s.liking ? ` 喜欢 ${s.liking}/5` : '')).join('、'), d.note].filter(Boolean).join('；') || '—';
        return [dirName(d), who, why, d.fit === null ? '—' : d.fit.toFixed(2), `${d.total} 个`];
      });
      box.append(table(['方向', '谁提的', '为什么值得了解', '匹配', '本省专业'], rows, 'sv-dirs'));
    }

    // 3. 家长和孩子的不同
    const diff = analysis.differences;
    if (diff) {
      box.append(el('h3', '家长和孩子想的不一样的地方'));
      const list = el('ul');
      if (diff.both.length) list.append(el('li', '两边都选了：' + diff.both.join('、')));
      if (diff.childOnly.length) list.append(el('li', '只有孩子选的：' + diff.childOnly.map(d => d.name + (d.fit !== null ? `（匹配 ${d.fit.toFixed(2)}）` : '')).join('、')));
      if (diff.parentOnly.length) list.append(el('li', '只有家长选的：' + diff.parentOnly.map(d => d.name + (d.traits?.length ? `（孩子对相关兴趣的自评：${d.traits.join('；')}）` : '')).join('、')));
      box.append(list);
      box.append(el('p', '不一样很正常。下面的组合会尽量把两边的方向都保住；保不住时会标出关上了哪一边。', 'sv-note'));
    } else if (locked?.differences) box.append(el('p', '完整版对照家长和孩子各自选的方向。', 'sv-lock'));

    // 4. 组合推荐
    box.append(el('h2', analysis.directions?.length ? '选哪三门，能保住这些方向' : '组合推荐（程序按官方全表计算）'));
    box.append(el('p', `${analysis.provinceName}${analysis.examYear ? ' ' + analysis.examYear + ' 届' : ''} · ${modeName} · 共核对 ${analysis.totalPrograms.toLocaleString('zh-CN')} 条本科专业选考要求${analysis.offered?.length ? ` · 只比较学校开设的 ${analysis.offered.length} 种组合` : ''}`, 'sv-meta'));
    const keepLabel = analysis.keepLabel || analysis.preferredGates || [];
    const prefHead = keepLabel.length ? [analysis.keepByDirections ? '要保住的方向可报' : '关注方向可报'] : [];
    if (locked?.combosHidden) {
      // 免费预览：服务器没有下发任何组合结果，这里只画模糊的占位行，提示下载完整报告。
      const card = el('div', '', 'sv-locked');
      const fake = table(['组合', '本科专业可报', ...prefHead, '成绩与兴趣匹配', '关上了什么'],
        [1, 2, 3, 4, 5, 6].map(n => [`${n}. ■■■■■■`, '■■.■%', ...(prefHead.length ? ['■■.■%'] : []), '0.■■', '■■■■']), 'sv-combos sv-blur');
      fake.setAttribute('aria-hidden', 'true');
      const keep = locked.combosKeep;
      const tip = el('div', '', 'sv-locked-tip');
      tip.append(el('b', '选哪三门，在完整报告里'),
        el('p', `程序已经把 ${locked.combos} 种组合逐个核对完${keepLabel.length ? (keep === locked.combos ? '，每一种都能保住要保住的方向，差别在能报多少专业、和孩子成绩兴趣合不合' : `，其中 ${keep} 种能把要保住的方向都保住`) : ''}。推荐的三个组合、每种能报多少专业、关上了什么，下载完整报告后全部可以看到。`));
      const go = el('button', '下载完整报告', 'sv-unlock');
      go.type = 'button';
      go.onclick = () => { const target = document.querySelector('[data-unlock]'); if (target) target.click(); else go.hidden = true; };
      tip.append(go);
      card.append(fake, tip);
      box.append(card);
      box.append(el('p', analysis.method, 'sv-note'));
      if (locked?.dirTable) box.append(el('p', `完整版还有 ${locked.dirTable} 个方向的逐组合对比。`, 'sv-lock'));
      return;
    }
    const comboRows = (analysis.combos || []).map(row => {
      const closed = [...(row.blockedDirs?.length ? ['关上' + row.blockedDirs.join('、')] : []), row.blockedGoals ? `${row.blockedGoals} 个目标报不了` : ''].filter(Boolean).join('；');
      return [
        `${row.rank}. ${label(row.combo)}${analysis.recommended?.includes(row.combo) ? ' ★' : ''}${row.combo === analysis.bestFit ? '（成绩最匹配）' : ''}`,
        bar(row.share), ...(prefHead.length ? [bar(row.prefShare)] : []),
        row.fit === null ? '—' : row.fit.toFixed(2),
        closed ? (() => { const cell = el('span', closed); cell.className = 'sv-low'; return cell; })() : '都能保住',
      ];
    });
    box.append(table(['组合', '本科专业可报', ...prefHead, '成绩与兴趣匹配', '关上了什么'], comboRows, 'sv-combos'));
    if (locked?.combos) box.append(el('p', `完整版列出全部 ${locked.combos + (analysis.combos || []).length} 种组合的排序。`, 'sv-lock'));
    box.append(el('p', analysis.method, 'sv-note'));
    const columns = analysis.gates?.columns || [];
    if (analysis.directions?.length && analysis.directions[0].shares && columns.length) {
      box.append(el('h3', '每个方向，各组合能报多少'));
      box.append(el('p', '低于 50% 的标红：选这个组合，这个方向的大部分专业就报不了。', 'sv-note'));
      box.append(table(['方向（本省专业数）', ...columns.map(columnName)], analysis.directions.map(d => [`${dirName(d)}（${d.total}）`, ...d.shares.map(lowCell)]), 'sv-gates'));
    } else if (locked?.dirTable) box.append(el('p', `完整版有 ${locked.dirTable} 个方向的逐组合对比。`, 'sv-lock'));
  }

  function renderSupport(analysis, box, locked) {
    const columnName = combo => label(combo) + (combo === analysis.bestFit ? '（成绩最匹配）' : '');
    box.append(el('h2', '支撑材料'));
    const subjects = (analysis.subjects || []).filter(item => item.count || item.liking);
    if (subjects.length) {
      box.append(el('h3', '各科年级位置'));
      box.append(table(['科目', '平均年级位置', '走势', '喜欢程度'], subjects.map(item => [
        item.subject, item.avgTopPct === null ? '未填' : `前 ${item.avgTopPct}%`,
        item.changePct === null ? '—' : item.changePct > 0 ? `前进 ${item.changePct} 个百分点` : item.changePct < 0 ? `后退 ${-item.changePct} 个百分点` : '持平',
        item.liking ? item.liking + ' / 5' : '—',
      ])));
    }

    if (analysis.gates?.rows?.length) {
      box.append(el('h3', '各组合在每个学科门类能报的比例'));
      box.append(el('p', '低于 50% 的标红。★ 是要保住的方向所在的门类。', 'sv-note'));
      const rows = analysis.gates.rows.map(row => [`${row.name}${row.preferred ? ' ★' : ''}（${row.total}）`, ...row.shares.map(lowCell)]);
      box.append(table(['门类（专业数）', ...analysis.gates.columns.map(columnName)], rows, 'sv-gates'));
      if (analysis.unclassified) box.append(el('p', `另有 ${analysis.unclassified} 个专业名称无法对应到教育部专业目录的门类（多为大类招生、试验班），计入总数但不在本表。`, 'sv-note'));
    } else if (locked?.gates) box.append(el('p', `完整版有 ${locked.gates} 个学科门类的逐组合对比。`, 'sv-lock'));

    if (analysis.goals?.length) {
      box.append(el('h3', '家长目标逐条核对'));
      const columns = analysis.gates?.columns || analysis.recommended || [];
      const rows = analysis.goals.map(goal => [
        goal.goal,
        !goal.inList ? '本省清单里没有这所学校' : goal.matched ? goal.requirements.map(r => `${r.text}（${r.count}）`).join('；') : '没有找到匹配的专业',
        ...columns.map((combo, i) => goal.matched ? `${goal.eligible[i]} / ${goal.matched}` : '—'),
      ]);
      box.append(table(['目标', '官方选考要求（专业数）', ...columns.map(columnName)], rows, 'sv-goals'));
    } else if (locked?.goals) box.append(el('p', `完整版逐条核对家长填写的 ${locked.goals} 个目标。`, 'sv-lock'));

    if (analysis.strength?.goals?.length) {
      const s = analysis.strength;
      box.append(el('h3', '目标院校和专业：对照第二轮“双一流”名单'));
      box.append(el('p', '名单是国家重点建设的高校和学科（一级学科），不是排名。本科专业和学科不是一一对应，只在名称相同、或专业名以学科名开头再接“及/与”时才标出（例如电气工程及其自动化 → 电气工程），宁可漏标不乱标。不在名单里不等于专业不好。', 'sv-note'));
      const rows = s.goals.map(item => {
        if (!item.school) return [item.goal, '只写了专业', item.total ? `本省清单中有 ${item.total} 所学校的这类专业对应其建设学科：${item.schools.map(x => x.school + (x.campuses?.length ? '（含' + x.campuses.join('、') + '）' : '')).join('、')}${item.total > item.schools.length ? ' 等' : ''}（按名单顺序，不是排名；北大、清华自主确定学科，不在其中）` : '本省清单中没有名称能对上建设学科的学校'];
        if (!item.syl) return [item.goal, '不在名单', '—'];
        if (item.selfDetermined) return [item.goal, '是', '建设学科由学校自主确定，名单未列出'];
        const matched = item.matches.map(m => `${m.programs.join('、')} → ${m.discipline}`).join('；');
        return [item.goal, '是', matched ? `对应建设学科：${matched}` : `建设学科：${item.disciplines.join('、')}（没有和目标专业同名的）`];
      });
      box.append(table(['目标', '建设高校', '建设学科对照'], rows, 'sv-goals sv-syl'));
      const note = el('p', '来源：', 'sv-note');
      note.append(source(s.source, `${s.source.publisher}《${s.source.title}》`), `（${s.source.publishedAt}）。程序用两种方法读取原文 PDF、逐校一致，未逐条人工查看。`);
      box.append(note);
    } else if (locked?.strength) box.append(el('p', `完整版把 ${locked.strength} 个目标和第二轮“双一流”建设名单逐条对照。`, 'sv-lock'));

    if (analysis.history?.length) {
      box.append(el('h3', '目标院校在本省的往年投档（只作参考）'));
      box.append(el('p', `这是往年结果，${analysis.examYear || '三年后'}届的录取会变化，不能当作预测。`, 'sv-note'));
      for (const item of analysis.history) {
        const head = el('p', '', 'sv-school');
        head.append(el('strong', item.school), ' · 来源：');
        item.sources.forEach((link, i) => { if (i) head.append('；'); head.append(source(link, link.title)); });
        box.append(head);
        box.append(table(['年份', '批次 / 科类', '数量', '最低分', '最低位次'], item.groups.map(group => [
          String(group.year), `${group.batch}${group.track && group.track !== '综合' ? ' · ' + group.track : ''}`, `${group.count} 个${group.unit === '院校专业组' ? '专业组' : '专业'}`,
          group.scores ? group.scores.join('–') : '未列', group.ranks ? group.ranks.join('–') : '未列',
        ])));
        if (item.rows?.length) {
          const details = el('details');
          details.append(el('summary', '查看部分明细'));
          details.append(table(['年份', '专业 / 专业组', '选考要求', '最低分', '最低位次'], item.rows.map(row => [String(row.year), row.program + (row.track && row.track !== '综合' ? `（${row.track}）` : ''), row.requirement || '—', row.minScore ?? '未列', row.minRank ?? '未列'])));
          box.append(details);
        }
      }
    } else if (locked?.history) box.append(el('p', `完整版有 ${locked.history} 所目标院校的往年投档。`, 'sv-lock'));

    if (analysis.dataSource) {
      const note = el('p', '选科要求来源：', 'sv-note');
      note.append(source(analysis.dataSource, `${analysis.dataSource.publisher}${analysis.dataSource.title ? '《' + analysis.dataSource.title + '》' : ''}`));
      box.append(note);
    }
  }

  function render(analysis, container, options = {}) {
    if (!analysis || !container) return;
    injectStyle();
    const locked = options.locked || null;
    const part = options.part || 'all';
    if (part === 'top' || part === 'all') { const box = el('section', '', 'sv'); renderTop(analysis, box, locked); container.append(box); }
    if (part === 'support' || part === 'all') { const box = el('section', '', 'sv'); renderSupport(analysis, box, locked); container.append(box); }
  }
  // 高三的 admission-view.js 共用这里的表格、来源链接和样式。
  root.SelectionView = { render, injectStyle, table, source, el };
})(globalThis);
