'use strict';
(() => {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fx = document.querySelector('.fx');
  if (fx) {
    const COLOR = { 物理: '#3f7bea', 化学: '#e08a1e', 生物: '#2fa66a', 历史: '#d5573b', 地理: '#1d9aa6', 政治: '#8a5bd6' };
    // 各方向最常见的要求，由北京 2027 版逐条统计（只舍不入）
    const NEED = [
      ['计算机与电子信息', ['物理', '化学'], '97% 的专业要求物理和化学都选。'],
      ['临床与口腔医学', ['物理', '化学'], '全部要求物理和化学，其中 13% 还要加生物。'],
      ['电气、自动化与能源', ['物理', '化学'], '99% 的专业要求物理和化学都选。'],
      ['土木、建筑与水利', ['物理', '化学'], '71% 要求物理和化学，24% 选哪三门都行。'],
      ['经济与金融', ['物理'], '68% 选哪三门都行，29% 要求物理。'],
      ['法学与政治学', ['政治'], '48% 选哪三门都行，39% 要求政治。'],
      ['历史与哲学', ['历史'], '66% 选哪三门都行，27% 要求历史。'],
      ['教育与体育', [], '90% 选哪三门都行。'],
    ];
    const map = fx.querySelector('.fx-map'), svg = map.querySelector('svg'), left = map.querySelector('.is-left'), right = map.querySelector('.is-right'), say = fx.querySelector('.fx-say');
    const subs = Object.entries(COLOR).map(([name, c]) => { const n = document.createElement('span'); n.className = 'fx-sub'; n.textContent = name; n.style.setProperty('--c', c); left.append(n); return n; });
    const dirs = NEED.map(([name], i) => { const n = document.createElement('button'); n.type = 'button'; n.className = 'fx-dir'; n.textContent = name; n.addEventListener('click', () => { auto = false; clearTimeout(timer); say.setAttribute('role', 'status'); show(i); }); right.append(n); return n; });
    let now = 0, auto = !calm, timer = 0, seen = false;
    const path = (s, d, cls, color) => {
      const a = s.offsetLeft + s.offsetWidth + 6, b = right.offsetLeft + d.offsetLeft - 8, y1 = s.offsetTop + s.offsetHeight / 2, y2 = d.offsetTop + d.offsetHeight / 2, m = (b - a) * .5;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', `M${a} ${y1}C${a + m} ${y1} ${b - m} ${y2} ${b} ${y2}`); if (cls) p.setAttribute('class', cls); if (color) p.style.setProperty('--c', color); svg.append(p);
    };
    function show(i) {
      now = i; svg.replaceChildren();
      NEED.forEach(([, need], k) => { if (k !== i) for (const s of need) path(subs.find(n => n.textContent === s), dirs[k]); });
      for (const s of NEED[i][1]) { const n = subs.find(x => x.textContent === s); path(n, dirs[i], 'on', COLOR[s]); path(n, dirs[i], 'dots', COLOR[s]); }
      subs.forEach(n => n.classList.toggle('on', NEED[i][1].includes(n.textContent))); dirs.forEach((n, k) => { n.classList.toggle('on', k === i); n.setAttribute('aria-pressed', String(k === i)); });
      say.textContent = `想学${NEED[i][0]}：${NEED[i][2]}`;
    }
    const next = () => { clearTimeout(timer); if (auto && seen && !document.hidden) timer = setTimeout(() => { show((now + 1) % NEED.length); next(); }, 3000); };
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; next(); }, { threshold: .1 }).observe(map);
    document.addEventListener('visibilitychange', next);
    new ResizeObserver(() => show(now)).observe(map);
    if (!calm) { fx.classList.add('will-play'); new IntersectionObserver((es, o) => { if (es.some(e => e.isIntersecting)) { fx.classList.add('is-in'); o.disconnect(); } }, { rootMargin: '0px 0px -18% 0px' }).observe(fx.querySelector('.fx-tree')); }
  }
  // 案例：每排复制一份接在后面，滚到一半正好接上
  const view = document.querySelector('.mq-view');
  if (view) {
    if (!calm) for (const row of view.children) for (const card of [...row.children]) { const copy = card.cloneNode(true); copy.setAttribute('aria-hidden', 'true'); row.append(copy); }
    const button = document.querySelector('.mq-note button'); button.hidden = calm;
    button.addEventListener('click', () => { button.textContent = view.classList.toggle('is-paused') ? '继续滚动' : '暂停滚动'; });
  }
})();
