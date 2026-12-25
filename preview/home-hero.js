'use strict';
/* 首屏：选三门、自动演示、数字滚动。气球由 home-balloon.js通过 Hero.onChange 接手。 */
const Hero = (() => {
  const ORDER = ['物理', '化学', '生物', '历史', '地理', '政治'];
  const TOUR = ['物理+化学+生物', '物理+生物+地理', '物理+化学+政治', '历史+地理+政治'];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.querySelector('.hero'), buttons = [...root.querySelectorAll('.pick button')], read = root.querySelector('.read'), toggle = document.querySelector('.pause');
  const listeners = [];
  let picked = [], shown = 0, step = 0, timer = 0, raf = 0, touring = !calm, visible = true;
  const api = { calm, root, paused: false, get visible() { return visible && !document.hidden; }, onChange: fn => listeners.push(fn), start, percent: s => (s === 0 ? '0%' : s < .01 ? '不到 1%' : Math.floor(s * 100 + 1e-9) + '%') };

  function render() {
    for (const b of buttons) b.setAttribute('aria-pressed', String(picked.includes(b.textContent)));
    const names = ORDER.filter(s => picked.includes(s));
    cancelAnimationFrame(raf);
    if (names.length < 3) { read.textContent = `再选 ${3 - names.length} 门`; return; }
    const row = SHARES[names.join('+')], number = document.createElement('b'), from = shown, to = row[0], t0 = performance.now();
    shown = to;
    read.replaceChildren(`${names.join('、')}，能报 `, number, ' 的本科专业');
    const tick = now => { const t = calm ? 1 : Math.min(1, (now - t0) / 900); number.textContent = (from + (to - from) * (1 - (1 - t) ** 3)).toFixed(1) + '%'; if (t < 1) raf = requestAnimationFrame(tick); };
    tick(t0);
    for (const fn of listeners) fn(row.slice(1), names);
  }
  function schedule() {
    clearTimeout(timer);
    if (touring && api.visible) timer = setTimeout(() => { step = (step + 1) % TOUR.length; picked = TOUR[step].split('+'); render(); schedule(); }, 4600);
  }
  function start() { picked = TOUR[0].split('+'); render(); schedule(); }
  for (const b of buttons) b.addEventListener('click', () => {
    touring = false; clearTimeout(timer); read.setAttribute('role', 'status');
    const s = b.textContent;
    picked = picked.includes(s) ? picked.filter(x => x !== s) : [...picked, s].slice(-3);
    render();
  });
  toggle.hidden = calm;
  toggle.addEventListener('click', () => { api.paused = !api.paused; touring = !api.paused; toggle.textContent = api.paused ? '播放' : '暂停'; root.classList.toggle('is-paused', api.paused); schedule(); });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; schedule(); }).observe(root);
  document.addEventListener('visibilitychange', schedule);
  return api;
})();
