// 极简二维码生成（字节模式、纠错等级 M、版本 1–10），只用来把微信支付的 code_url 画成二维码。
// 按 ISO/IEC 18004 实现：Reed–Solomon 纠错、交错、8 种掩码按扣分规则选最优。输出 SVG 字符串。
(() => {
  // 纠错等级 M：每个版本的 [每块纠错码字数, 第一组块数, 第一组每块数据码字数, 第二组块数, 第二组每块数据码字数]
  const EC_M = [null,
    [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  // GF(256) 运算，本原多项式 0x11D。
  const EXP = new Array(512), LOG = new Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11D; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
  function generator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) { next[j] ^= poly[j]; next[j + 1] ^= mul(poly[j], EXP[i]); }
      poly = next;
    }
    return poly;
  }
  function ecc(data, degree) {
    const gen = generator(degree), out = new Array(degree).fill(0);
    for (const byte of data) {
      const factor = byte ^ out.shift(); out.push(0);
      for (let i = 0; i < degree; i++) out[i] ^= mul(gen[i + 1], factor);
    }
    return out;
  }

  function encode(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const [, b1, d1, b2, d2] = EC_M[v];
      const capacityBits = (b1 * d1 + b2 * d2) * 8;
      if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= capacityBits) { version = v; break; }
    }
    if (!version) throw Error('内容太长，无法生成二维码');
    const [ecLen, b1, d1, b2, d2] = EC_M[version];
    const dataLen = b1 * d1 + b2 * d2;
    // 拼数据位：模式 0100 + 长度 + 内容 + 终止符 + 补齐。
    const bits = [];
    const put = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
    put(4, 4); put(bytes.length, version < 10 ? 8 : 16); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, dataLen * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) codewords.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
    for (let pad = 0xEC; codewords.length < dataLen; pad ^= 0xEC ^ 0x11) codewords.push(pad);
    // 分块、算纠错码、交错。
    const blocks = [];
    let offset = 0;
    for (let i = 0; i < b1 + b2; i++) {
      const len = i < b1 ? d1 : d2;
      const data = codewords.slice(offset, offset + len); offset += len;
      blocks.push({ data, ec: ecc(data, ecLen) });
    }
    const final = [];
    for (let i = 0; i < Math.max(d1, d2); i++) blocks.forEach(b => { if (i < b.data.length) final.push(b.data[i]); });
    for (let i = 0; i < ecLen; i++) blocks.forEach(b => final.push(b.ec[i]));
    return { version, final };
  }

  function build(text) {
    const { version, final } = encode(text);
    const size = version * 4 + 17;
    const grid = Array.from({ length: size }, () => new Array(size).fill(null));
    const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (r, c, v) => { grid[r][c] = v; fixed[r][c] = true; };
    // 定位图形与分隔符。
    for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        const rr = r0 + r, cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(rr, cc, r >= 0 && r <= 6 && c >= 0 && c <= 6 && ring !== 2);
      }
    }
    // 定时图形。
    for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // 校正图形。
    const pos = ALIGN[version];
    for (const r of pos) for (const c of pos) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
    // 暗模块，并预留格式信息、版本信息位置。
    set(size - 8, 8, true);
    for (let i = 0; i < 9; i++) { if (!fixed[8][i]) set(8, i, false); if (!fixed[i][8]) set(i, 8, false); }
    for (let i = 0; i < 8; i++) { if (!fixed[8][size - 1 - i]) set(8, size - 1 - i, false); if (!fixed[size - 1 - i][8]) set(size - 1 - i, 8, false); }
    if (version >= 7) for (let i = 0; i < 18; i++) { set(Math.floor(i / 3), size - 11 + (i % 3), false); set(size - 11 + (i % 3), Math.floor(i / 3), false); }
    // 按之字形放数据位。
    const dataBits = [];
    final.forEach(byte => { for (let i = 7; i >= 0; i--) dataBits.push((byte >>> i) & 1); });
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (fixed[r][c]) continue;
          grid[r][c] = k < dataBits.length ? dataBits[k] === 1 : false;
          k++;
        }
      }
    }
    // 试 8 种掩码，选扣分最少的。
    const MASKS = [
      (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
    ];
    let best = null;
    for (let m = 0; m < 8; m++) {
      const g = grid.map((row, r) => row.map((v, c) => (fixed[r][c] ? v : v !== MASKS[m](r, c))));
      drawFormat(g, size, m);
      if (version >= 7) drawVersion(g, size, version);
      const score = penalty(g, size);
      if (!best || score < best.score) best = { score, g };
    }
    return best.g;
  }

  // BCH 编码：数据左移后对生成多项式取余，余数接在数据后面。
  function bch(value, poly) {
    const degree = 31 - Math.clz32(poly);
    let rem = value << degree;
    for (let i = 31 - Math.clz32(rem); i >= degree; i--) if ((rem >>> i) & 1) rem ^= poly << (i - degree);
    return (value << degree) | rem;
  }
  // 格式信息：纠错等级 M 的指示位是 00，后接 3 位掩码号；位序与位置按标准（bit 0 为最低位）。
  function drawFormat(g, size, mask) {
    const bits = bch((0 << 3) | mask, 0x537) ^ 0x5412;
    const bit = i => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) g[i][8] = bit(i);
    g[7][8] = bit(6); g[8][8] = bit(7); g[8][7] = bit(8);
    for (let i = 9; i < 15; i++) g[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) g[8][size - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) g[size - 15 + i][8] = bit(i);
    g[size - 8][8] = true;
  }
  function drawVersion(g, size, version) {
    const bits = bch(version, 0x1F25);
    for (let i = 0; i < 18; i++) {
      const v = ((bits >>> i) & 1) === 1;
      const a = Math.floor(i / 3), b = size - 11 + (i % 3);
      g[a][b] = v; g[b][a] = v;
    }
  }
  function penalty(g, size) {
    let score = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < size; i++) {
        let run = 1;
        for (let j = 1; j < size; j++) {
          const cur = pass ? g[j][i] : g[i][j], prev = pass ? g[j - 1][i] : g[i][j - 1];
          if (cur === prev) { run++; if (run === 5) score += 3; else if (run > 5) score++; } else run = 1;
        }
        for (let j = 0; j + 10 < size; j++) {
          const line = Array.from({ length: 11 }, (_, t) => (pass ? g[j + t][i] : g[i][j + t]) ? 1 : 0).join('');
          if (line === '10111010000' || line === '00001011101') score += 40;
        }
      }
    }
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      if (g[r][c]) dark++;
      if (r + 1 < size && c + 1 < size && g[r][c] === g[r + 1][c] && g[r][c] === g[r][c + 1] && g[r][c] === g[r + 1][c + 1]) score += 3;
    }
    score += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    return score;
  }

  window.qrMatrix = build;
  window.qrSvg = (text, { margin = 4 } = {}) => {
    const g = build(text), size = g.length, total = size + margin * 2;
    let path = '';
    g.forEach((row, r) => row.forEach((v, c) => { if (v) path += `M${c + margin} ${r + margin}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="微信支付二维码"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  };
})();
