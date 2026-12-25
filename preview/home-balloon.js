'use strict';
/* 气球：十个方向各一只，能报的比例越高飞得越高；几乎报不了的会瘪下来落地。线垂到底下。 */
(() => {
  const { root, calm } = Hero, stage = root.querySelector('.stage'), read = root.querySelector('.read'), NS = 'http://www.w3.org/2000/svg';
  const at = Object.fromEntries(DIRS.map(([n], i) => [n, i]));
  const SET = [['历史与哲学', '#c9a8f5'], ['计算机与电子信息', '#7fb8ff'], ['经济与金融', '#ffc65c'], ['临床与口腔医学', '#ff9a8d'], ['法学与政治学', '#8fdcc0'], ['电气、自动化与能源', '#ffb27a'], ['教育与体育', '#a9d86e'], ['土木、建筑与水利', '#8fd3ea'], ['艺术与设计', '#ffa9cc'], ['生物科学与生物工程', '#a9b5ff']];
  const svg = document.createElementNS(NS, 'svg'); stage.append(svg);
  const balls = SET.map(([name, color], i) => {
    const node = document.createElement('div'), label = document.createElement('span'), value = document.createElement('b'), line = document.createElementNS(NS, 'path');
    node.className = 'ball'; node.style.setProperty('--c', color); label.textContent = name; node.append(label, value); stage.append(node); svg.append(line);
    return { name, node, value, line, i, x: 0, y: 0, vx: 0, vy: 0, s: 1, share: 1 };
  });
  let w = 0, h = 0, D = 0, top = 0, floor = 0, cols = 5, mx = -999, my = -999, last = 0, ready = false;

  function layout() {
    w = root.clientWidth; h = root.clientHeight;
    const wide = w >= 900, usable = Math.min(w - (wide ? 60 : 20), 1240);
    cols = wide ? 10 : 5; D = wide ? Math.min(132, usable / 10 * 1.02) : Math.min(104, usable / 5 * 1.12);
    top = read.offsetTop + read.offsetHeight + (wide ? 26 : 14); floor = root.querySelector('.fine').offsetTop;
    for (const b of balls) {
      const col = b.i % cols, row = Math.floor(b.i / cols);
      b.hx = (w - usable) / 2 + usable / cols * (col + .5); b.up = top + D * .6 + (wide ? (b.i % 2) * D * .34 - Math.max(0, Math.abs(col - 4.5) - 1.4) * D * .52 + D * .1 : row * D * 1.32 + (col % 2) * D * .4);
      b.node.style.width = D + 'px'; b.node.style.height = D * 1.16 + 'px'; b.node.style.setProperty('--f', (wide ? D * .112 : D * .125) + 'px');
      if (!ready) { b.x = b.hx; b.y = floor; }
    }
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`); ready = true;
  }
  const isDown = b => b.share < .05;
  function step(dt, t) {
    for (const b of balls) {
      const down = isDown(b), S = down ? .7 : 1, low = floor - D * .5, ty = down ? floor - D * .36 : b.up + (low - b.up) * (1 - b.share) * .8;
      const sway = calm || down ? 0 : Math.sin(t * .8 + b.i * 1.7) * 7, bob = calm || down ? 0 : Math.sin(t * 1.1 + b.i * 2.3) * 6;
      let ax = (b.hx + sway - b.x) * 9 - b.vx * 3.2, ay = (ty + bob - b.y) * (down ? 13 : 7) - b.vy * (down ? 4.6 : 3);
      const dx = b.x - mx, dy = b.y - my, d = Math.hypot(dx, dy) || 1, R = D * 1.05;
      if (d < R) { ax += dx / d * (R - d) * 34; ay += dy / d * (R - d) * 34; }
      for (const o of balls) if (o !== b && !down && !isDown(o)) { const ex = b.x - o.x, ey = b.y - o.y, e = Math.hypot(ex, ey) || 1, m = D * 1.02; if (e < m) { ax += ex / e * (m - e) * 16; ay += ey / e * (m - e) * 16; } }
      b.vx += ax * dt; b.vy += ay * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.s += (S - b.s) * Math.min(1, dt * 5);
    }
  }
  function paint() {
    const kx = w / 2, ky = floor + 8;
    for (const b of balls) {
      const tilt = Math.max(-16, Math.min(16, b.vx * .06 + (b.x - kx) / w * 14 * (isDown(b) ? 3 : 1)));
      b.node.style.transform = `translate(${(b.x - D / 2).toFixed(1)}px,${(b.y - D * .58).toFixed(1)}px) rotate(${tilt.toFixed(2)}deg) scale(${b.s.toFixed(3)},${b.s.toFixed(3)})`;
      const by = b.y + D * .58 * b.s + 5, end = b.hx + (kx - b.hx) * .1 + (isDown(b) ? 26 : 0);
      b.line.setAttribute('d', `M${b.x.toFixed(1)} ${by.toFixed(1)}C${(b.x - b.vx * .1).toFixed(1)} ${(by + (ky - by) * .4).toFixed(1)} ${(end + 14 - b.vx * .1).toFixed(1)} ${(by + (ky - by) * .7).toFixed(1)} ${end.toFixed(1)} ${ky + 60}`);
    }
  }
  function loop(now) { const dt = Math.min(.033, (now - last) / 1000 || 0); last = now; if (Hero.visible && !Hero.paused) { step(dt, now / 1000); paint(); } requestAnimationFrame(loop); }
  const settle = () => { for (let i = 0; i < 400; i++) step(.02, 0); paint(); };
  Hero.onChange(shares => { for (const b of balls) { b.share = shares[at[b.name]]; b.node.classList.toggle('is-down', isDown(b)); b.value.textContent = Hero.percent(b.share); } if (calm || Hero.paused) settle(); });
  Hero.start(); layout();
  new ResizeObserver(() => { layout(); if (calm) settle(); }).observe(root);
  if (calm) settle(); else {
    root.addEventListener('pointermove', e => { const r = root.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; }, { passive: true });
    root.addEventListener('pointerleave', () => { mx = my = -999; }); requestAnimationFrame(loop);
  }
})();
