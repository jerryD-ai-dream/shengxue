/**
 * 历史投档表 PDF 的两种互相独立的切表方法（供 extract-admissions-*.mjs 使用）。
 *
 * 方法 A（文字定位）：只看文字的坐标。按 y 把字聚成文字行，以“序号”列里出现数字的行作为一条记录的锚点，
 *   其他文字行（折行的院校名、专业组说明等）归到 y 最近的锚点；列边界取表头文字的 x 位置。
 * 方法 B（表格线）：只看 PDF 里画出来的表格线（细长填充矩形或描边线段），用横线切行、竖线切列，
 *   每个字按中心点落进哪个格子就归哪一格，完全不依赖文字之间的距离。
 * 两种方法各自产出 [{ page, cells: [列0文本, 列1文本, ...] }]，由调用方逐行比较。
 *
 * pdfjs-dist 的位置：环境变量 PDFJS_PATH（指向 legacy/build/pdf.mjs），必须设置。
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const PDFJS = process.env.PDFJS_PATH || '';
let pdfjsLib;
async function pdfjs() {
  if (!PDFJS) throw new Error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs');
  return pdfjsLib ||= await import(pathToFileURL(PDFJS).href);
}

export async function openPdf(file) {
  const lib = await pdfjs();
  return lib.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
}

/** 页面上所有非空字（或文字块），带中心点坐标。 */
export async function pageGlyphs(page) {
  const tc = await page.getTextContent();
  // 斜着的字（如重庆投档表 45° 的“重庆市教育考试院”水印）不是表格内容，按水平文字算中心点会落进某个格子，一律去掉
  return tc.items.filter(it => it.str.trim() && Math.abs(it.transform[1]) < 0.01 && Math.abs(it.transform[2]) < 0.01).map(it => {
    const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 8;
    return { str: it.str, x, y, w: it.width, h, cx: x + it.width / 2, cy: y + h * 0.35 };
  });
}

/** 方法 B 用：页面上的横线、竖线（细长矩形或线段），返回去重排序后的坐标。 */
export async function pageRules(page, { minLen = 15, maxThick = 2.5 } = {}) {
  const lib = await pdfjs();
  const OPS = lib.OPS;
  const ops = await page.getOperatorList();
  const H = [], V = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const pt = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  const addBox = (x0, y0, x1, y1) => {
    const [ax, ay] = pt(x0, y0), [bx, by] = pt(x1, y1);
    const w = Math.abs(bx - ax), h = Math.abs(by - ay);
    if (h <= maxThick && w >= minLen) H.push({ y: (ay + by) / 2, x0: Math.min(ax, bx), x1: Math.max(ax, bx) });
    else if (w <= maxThick && h >= minLen) V.push({ x: (ax + bx) / 2, y0: Math.min(ay, by), y1: Math.max(ay, by) });
  };
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.constructPath) {
      const next = ops.fnArray[i + 1];
      const painted = [OPS.fill, OPS.eoFill, OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(next);
      if (!painted) continue;
      const [opList, coords] = args;
      // pdfjs 4：opList 是子路径操作码，coords 是坐标流
      let c = 0, cur = null, start = null;
      for (const op of opList) {
        if (op === OPS.rectangle) { const [x, y, w, h] = coords.slice(c, c + 4); c += 4; addBox(x, y, x + w, y + h); }
        else if (op === OPS.moveTo) { cur = start = coords.slice(c, c + 2); c += 2; }
        else if (op === OPS.lineTo) { const p = coords.slice(c, c + 2); c += 2; if (cur) addBox(cur[0], cur[1], p[0], p[1]); cur = p; }
        else if (op === OPS.curveTo) { c += 6; } else if (op === OPS.curveTo2 || op === OPS.curveTo3) { c += 4; }
        else if (op === OPS.closePath) { if (cur && start) addBox(cur[0], cur[1], start[0], start[1]); cur = start; }
      }
    }
  }
  const uniq = (vals, tol = 1.2) => { const s = [...vals].sort((a, b) => a - b), out = []; for (const v of s) if (!out.length || v - out[out.length - 1] > tol) out.push(v); return out; };
  return { H, V, ys: uniq(H.map(h => h.y)), xs: uniq(V.map(v => v.x)) };
}

/**
 * 方法 B：用表格线切格。columnXs 是列边界（升序，含左右边框）；行边界取本页横线。
 * 只保留“序号”列（第 0 列）能解析为整数的行。
 */
export function cellsByRules(glyphs, rules, columnXs, { minTop = -Infinity, maxTop = Infinity } = {}) {
  const ys = rules.ys.filter(y => y >= minTop - 1 && y <= maxTop + 1).sort((a, b) => b - a); // 自上而下
  const rows = [];
  for (let r = 0; r + 1 < ys.length; r++) {
    const top = ys[r], bottom = ys[r + 1];
    if (top - bottom < 4) continue;
    const inRow = glyphs.filter(g => g.cy < top && g.cy > bottom);
    if (!inRow.length) continue;
    const cells = columnXs.slice(0, -1).map((x0, ci) => {
      const x1 = columnXs[ci + 1];
      return joinGlyphs(inRow.filter(g => g.cx > x0 && g.cx < x1));
    });
    rows.push({ top, bottom, cells });
  }
  return rows;
}

/** 方法 A：只看文字坐标。anchorCol 是序号列的 x 范围；columnXs 是由表头文字算出的列边界。 */
export function cellsByText(glyphs, anchorCol, columnXs, { lineTol = 2, minTop = -Infinity, maxTop = Infinity } = {}) {
  const gs = glyphs.filter(g => g.y <= maxTop && g.y >= minTop);
  // 1) 按 y 聚成文字行
  const sorted = [...gs].sort((a, b) => b.y - a.y);
  const lines = [];
  for (const g of sorted) {
    const line = lines.find(l => Math.abs(l.y - g.y) <= lineTol);
    if (line) { line.items.push(g); line.y = (line.y * (line.items.length - 1) + g.y) / line.items.length; } else lines.push({ y: g.y, items: [g] });
  }
  // 2) 序号列里有数字的文字行是锚点
  const anchors = lines.filter(l => /^\d+$/.test(joinGlyphs(l.items.filter(g => g.cx >= anchorCol[0] && g.cx <= anchorCol[1]))));
  if (!anchors.length) return [];
  const rows = anchors.map(a => ({ y: a.y, items: [] }));
  for (const l of lines) {
    let best = null, d = Infinity;
    for (const r of rows) { const dd = Math.abs(r.y - l.y); if (dd < d) { d = dd; best = r; } }
    // 离最近锚点太远的行（页眉、表头、页脚）不要
    if (d <= 14) best.items.push(...l.items);
  }
  return rows.sort((a, b) => b.y - a.y).map(r => ({ y: r.y, cells: columnXs.slice(0, -1).map((x0, ci) => joinGlyphs(r.items.filter(g => g.cx > x0 && g.cx < columnXs[ci + 1]))) }));
}

/**
 * 方法 A 的列边界：只用文字。统计全部字在 x 方向覆盖的位置，找出没有任何字的空白竖带，
 * 宽度不小于 minGap 的空白带中点就是列边界。返回升序数组（含左右两端）。
 */
export function columnsFromText(glyphs, { minGap = 3, minTop = -Infinity, maxTop = Infinity } = {}) {
  const gs = glyphs.filter(g => g.y <= maxTop && g.y >= minTop);
  const lo = Math.floor(Math.min(...gs.map(g => g.x))) - 1, hi = Math.ceil(Math.max(...gs.map(g => g.x + g.w))) + 1;
  const covered = new Uint8Array(hi - lo + 1);
  for (const g of gs) for (let x = Math.ceil(g.x + 0.3); x <= Math.floor(g.x + g.w - 0.3); x++) covered[x - lo] = 1;
  const bounds = [lo];
  let start = -1;
  for (let i = 0; i < covered.length; i++) {
    if (!covered[i] && start < 0) start = i;
    if ((covered[i] || i === covered.length - 1) && start >= 0) { if (i - start >= minGap && start > 0) bounds.push(lo + (start + i) / 2); start = -1; }
  }
  bounds.push(hi);
  return bounds;
}

/**
 * 方法 A 的另一种用法：不切列，只把一条记录里的字切成“文字块”。
 * 同一文字行里相邻两字间距超过 gap 就断开；不同文字行里 x 范围重叠的块合并（折行的同一格）。
 * 返回按 x 排序的块 [{ x0, x1, cx, text }]，由各省脚本按表结构依次认领。
 */
export function textBlocks(glyphs, { gap = 2.5, lineTol = 2 } = {}) {
  const lines = [];
  for (const g of [...glyphs].sort((a, b) => b.y - a.y)) {
    const line = lines.find(l => Math.abs(l.y - g.y) <= lineTol);
    if (line) line.items.push(g); else lines.push({ y: g.y, items: [g] });
  }
  let runs = [];
  lines.forEach((l, li) => {
    const items = l.items.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const g of items) {
      if (cur && g.x - cur.x1 <= gap) { cur.items.push(g); cur.x1 = Math.max(cur.x1, g.x + g.w); }
      else { cur = { li, x0: g.x, x1: g.x + g.w, items: [g] }; runs.push(cur); }
    }
  });
  // 合并不同文字行里 x 范围重叠的块
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < runs.length; i++) for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i], b = runs[j];
      if (a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5) {
        runs[i] = { x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), items: [...a.items, ...b.items] };
        runs.splice(j, 1); merged = true; break outer;
      }
    }
  }
  return runs.map(r => ({ x0: r.x0, x1: r.x1, cx: (r.x0 + r.x1) / 2, text: joinGlyphs(r.items) })).sort((a, b) => a.x0 - b.x0);
}

/** 方法 A 的切行：序号列（x 在 anchorCol 内）里是整数的文字行是锚点，其余字归最近的锚点。 */
export function rowsByAnchors(glyphs, anchorCol, { lineTol = 2, maxDist = 14, anchorRe = /^\d+$/ } = {}) { // anchorRe：重庆有“130D”这样带字母的院校代号
  const lines = [];
  for (const g of [...glyphs].sort((a, b) => b.y - a.y)) {
    const line = lines.find(l => Math.abs(l.y - g.y) <= lineTol);
    if (line) line.items.push(g); else lines.push({ y: g.y, items: [g] });
  }
  const anchors = lines.map(l => ({ y: l.y, seq: joinGlyphs(l.items.filter(g => g.cx >= anchorCol[0] && g.cx <= anchorCol[1])) })).filter(a => anchorRe.test(a.seq));
  const rows = anchors.map(a => ({ y: a.y, seq: /^\d+$/.test(a.seq) ? Number(a.seq) : a.seq, glyphs: [] }));
  if (!rows.length) return rows;
  for (const l of lines) {
    let best = null, d = Infinity;
    for (const r of rows) { const dd = Math.abs(r.y - l.y); if (dd < d) { d = dd; best = r; } }
    if (d <= maxDist) best.glyphs.push(...l.items);
  }
  return rows.sort((a, b) => b.y - a.y);
}

/** 把一个格子里的字按“先上后下、同一行从左到右”拼起来。 */
export function joinGlyphs(gs) {
  const sorted = [...gs].sort((a, b) => (Math.abs(a.y - b.y) > 2 ? b.y - a.y : a.x - b.x));
  return sorted.map(g => g.str).join('').replace(/\s+/g, '').trim();
}
