'use strict';
// 高三报告里程序算出的部分（位次、冲稳保三档、漏掉的路、各方向数量、来源）。family.html 和 report-view.html 共用；
// 数据来自服务器 report.analysis（kind: 'admission'），不经过 AI 改写。表格和样式借用 selection-view.js。
// 下载版 backend/server-api/report-export.mjs 的 admissionHtml 用同样的写法，改一处要两处一起改。
(function (root) {
  const SV = () => root.SelectionView;
  const el = (...args) => SV().el(...args);
  const TAGS = { gaoxiao: '高校专项', difang: '地方专项', coop: '中外合作', teacher: '师范类', day: '走读', campus: '分校区', private: '民办', dup: '同名多代号', req: '选考要求待核对' };
  const n = value => value === null || value === undefined ? '—' : Number(value).toLocaleString('zh-CN');
  const where = item => [item.city || item.province || '', item.syl ? '双一流' : ''].filter(Boolean).join(' · ') || '—';
  const tags = item => (item.tags || []).filter(tag => TAGS[tag]).map(tag => TAGS[tag]).join('、');
  const rankLine = a => {
    const r = a.rank;
    if (!r) return '没有可用的位次，没法分档。';
    const value = r.atMost ? `前 ${n(r.value)} 名以内` : n(r.value);
    return r.from === 'rank'
      ? `全省位次 ${value}（家长填写的${r.kind === 'gaokao' ? '高考' : '模考'}位次${r.kind === 'gaokao' ? '' : '，只能粗略参考'}）`
      : `${r.score} 分，按${a.provinceName}${r.table?.year || a.dataYear}年${a.track ? a.track + '类' : ''}一分一段表换算，全省位次约 ${value}${r.kind === 'gaokao' ? '' : '（模考分数折算，模考难度和高考不同，误差可能很大）'}`;
  };
  const U = a => a.unitWord || '专业';
  // 专业组后面列“可能包含”的专业（按本省选考要求名单推断）；投档表只给分数的省份，位次后面写上原来的最低分。
  const progCell = item => item.prog + (item.maybe?.length ? `（可能包含：${item.maybe.join('、')}${item.maybeTotal > item.maybe.length ? ' 等' : ''}）` : '');
  const rankCell = (rank, score, from) => rank === null || rank === undefined ? '—' : n(rank) + (from === 'score' && score ? `（${score} 分）` : '');
  function itemTable(a, items, extra) {
    const head = ['院校', U(a), `${a.dataYear}年最低位次`, ...(a.prevYear ? [`${a.prevYear}年`] : []), '所在地', '说明', ...(extra ? [extra.head] : [])];
    return SV().table(head, items.map(item => [item.inst, progCell(item), rankCell(item.rank, item.minScore, item.rankFrom), ...(a.prevYear ? [rankCell(item.prevRank, item.prevScore, item.rankFrom)] : []), where(item), tags(item) || '—', ...(extra ? [extra.cell(item)] : [])]), 'sv-adm');
  }
  function lockedCard(title, text) {
    const card = el('div', '', 'sv-locked');
    const fake = SV().table(['院校', '专业', '最低位次', '所在地'], [1, 2, 3, 4].map(() => ['■■■■大学', '■■■■■■', '■■■■■', '■■市']), 'sv-blur');
    fake.setAttribute('aria-hidden', 'true');
    const tip = el('div', '', 'sv-locked-tip');
    tip.append(el('b', title), el('p', text));
    const go = el('button', '下载完整报告', 'sv-unlock');
    go.type = 'button';
    go.onclick = () => { const target = document.querySelector('[data-unlock]'); if (target) target.click(); else go.hidden = true; };
    tip.append(go);
    card.append(fake, tip);
    return card;
  }

  function renderTop(a, box, locked) {
    // 1. 位次和范围
    box.append(el('h2', '孩子的位次和能报的范围'));
    box.append(el('p', `${a.provinceName}${a.track ? ' · ' + a.track + '类' : ''} · 按${a.dataYear}年${a.batch}投档表（按“${a.unit}”投档${a.volunteers ? `，可填 ${a.volunteers} 个志愿` : ''}）`, 'sv-meta'));
    const card = el('dl', '', 'sv-card');
    const row = (k, v) => { card.append(el('dt', k), el('dd', v)); };
    row('位次', rankLine(a));
    row('选考科目', a.subjects?.length ? a.subjects.join('、') : '没有填全');
    row('能报的范围', `${a.dataYear}年共 ${n(a.totals.programs)} 个“${a.unit || '院校+专业'}”，按选考科目能报 ${n(a.totals.eligible)} 个${a.region === 'home' ? `，${(a.regionText || '本省').replace(/^只看/, '')} ${n(a.totals.pool)} 个` : ''}${a.directions?.length ? `，属于下面这些方向的 ${n(a.totals.inDirs)} 个` : ''}`);
    row('预算', a.budgetText || '—');
    box.append(card);

    // 2. 冲稳保三档
    box.append(el('h2', '按往年位次分三档'));
    box.append(el('p', a.bands.map(b => `${b.name} ${n(b.total)} 个（${n(b.institutions)} 所学校）`).join(' · '), 'sv-meta'));
    const anyItems = a.bands.some(b => b.items.length);
    if (!anyItems && locked?.bandItems) {
      box.append(lockedCard('三档里的具体院校和专业，在完整报告里', `程序已经按往年最低位次把 ${n(a.bands.reduce((s, b) => s + b.total, 0))} 个“${a.unit || '院校+专业'}”分好档。每档排在前面的院校${U(a)}、两年位次对照、所在地和是否民办、中外合作，下载完整报告后都能看到。`));
    } else {
      for (const band of a.bands) {
        box.append(el('h3', band.name), el('p', band.explain, 'sv-meta'));
        if (!band.items.length) { box.append(el('p', `这一档没有符合条件的${U(a)}。`, 'sv-note')); continue; }
        box.append(itemTable(a, band.items));
        if (band.total > band.items.length) box.append(el('p', `这一档共 ${n(band.total)} 个，表里列出排在前面的 ${band.items.length} 个（孩子选的方向在前，同一所学校最多列两个）。`, 'sv-note'));
      }
    }
    box.append(el('p', a.method, 'sv-note'));

    // 3. 漏掉的路
    if (a.hidden?.length) {
      box.append(el('h2', '可能漏掉的路'));
      box.append(el('p', '下面每一类都是从官方表里直接算出来的，各有要接受的条件，适不适合要结合孩子的意愿看。', 'sv-note'));
      a.hidden.forEach((group, index) => {
        const unit = group.type === 'door' || group.type === 'city' ? '所学校' : '个' + U(a);
        box.append(el('h3', `${group.title}（${n(group.total)} ${unit}）`));
        if (group.condition) box.append(el('p', group.condition, 'sv-note'));
        if (group.items.length) {
          const median = ['special', 'door', 'coop'].includes(group.type) ? { head: `该校普通${U(a)}位次中位数`, cell: item => n(item.instMedian) } : null;
          box.append(itemTable(a, group.items, median));
        }
        if (locked && index === 0 && group.total > group.items.length) box.append(el('p', `完整报告里列出这一类的更多例子。`, 'sv-lock'));
        else if (locked && index > 0) box.append(el('p', '具体院校专业和要接受的条件，在完整报告里。', 'sv-lock'));
      });
    }
  }

  function renderSupport(a, box) {
    if (a.directions?.length) {
      box.append(el('h2', '各方向在三档里有多少'));
      const who = d => [d.child && '孩子', d.parent && '家长', d.system && '按兴趣补充'].filter(Boolean).join('、');
      box.append(SV().table(['方向', '谁选的', '冲', '稳', '保'], a.directions.map(d => [d.name + (d.focus?.length ? `（只看${d.focus.join('、')}）` : ''), who(d), n(d.reach), n(d.match), n(d.safe)]), 'sv-dirs'));
      if (a.differences) {
        const parts = [a.differences.both.length && '两边都选了' + a.differences.both.join('、'), a.differences.childOnly.length && '只有孩子选的：' + a.differences.childOnly.join('、'), a.differences.parentOnly.length && '只有家长选的：' + a.differences.parentOnly.join('、')].filter(Boolean);
        if (parts.length) box.append(el('p', parts.join('；') + '。', 'sv-note'));
      }
    }
    if (a.junshi) {
      box.append(el('h2', '定向培养军士'));
      const lines = Object.entries(a.junshi.lines).map(([k, v]) => `${k}生 ${v} 分`).join('、');
      box.append(el('p', `${a.provinceName}${a.junshi.year}年体检资格线：${lines}。${a.junshi.score ? `孩子 ${a.junshi.score} 分，${Object.entries(a.junshi.over).map(([k, ok]) => (ok ? '达到' : '没达到') + k + '生线').join('、')}（今年的线会重新公布）。` : '填了分数才能对照。'}还要参加体检和政治考核，院校、专业和服役要求以当年招生计划为准。`, 'sv-note'));
    }
    if (a.sources?.length) {
      box.append(el('h2', '这部分用到的官方资料'));
      const list = el('ul', '', 'source-list');
      a.sources.forEach(src => { const li = el('li'); li.append(SV().source(src, `${src.publisher}《${src.title}》`), src.published ? `（${src.published}）` : ''); list.append(li); });
      box.append(list);
    }
  }

  function render(analysis, container, options = {}) {
    if (!analysis || analysis.kind !== 'admission' || !container || !SV()) return;
    SV().injectStyle();
    // 手机上让院校、专业换行，位次列不用横向滑动就能看到。
    if (!document.getElementById('adm-style')) { const style = el('style'); style.id = 'adm-style'; style.textContent = '.sv-adm tbody th{white-space:normal;min-width:5.5em}.sv-adm td:nth-child(2){white-space:normal;min-width:7em}'; document.head.append(style); }
    const part = options.part || 'all';
    if (part === 'top' || part === 'all') { const box = el('section', '', 'sv'); renderTop(analysis, box, options.locked || null); container.append(box); }
    if (part === 'support' || part === 'all') { const box = el('section', '', 'sv'); renderSupport(analysis, box); container.append(box); }
  }
  root.AdmissionView = { render };
})(globalThis);
