/**
 * 一分一段表（分数段统计表）的读取和核对，供 build-admission-refs.mjs 使用。
 *
 * 每张表用两种互相独立的方法读出“词 + 位置”：
 *   - 有文字层的 PDF：A = pdf.js 文字层，B = Windows OCR（中文）读渲染后的页面；
 *   - 图片、扫描件：A = Windows OCR 中文识别，B = Windows OCR 英文识别（两个独立的识别模型）。
 * OCR 结果由 deploy/ocr-table.ps1 生成，存为原件旁边的 *.ocr-zh.json / *.ocr-en.json（随仓库提交，可复查）。
 *
 * 每种方法各自按 y 聚成行、按数字右边缘聚成列，拼回 { 分数 → 本段人数、累计人数 }。合并时：
 *   两种方法都读到且一致 → 采用；只有一种读到 → 采用；两种不一致 → 只接受能让上下两行“累计 = 上一行累计 + 本段人数”都成立的那个。
 * 最后从最高分段逐行核对累计人数，任何一行对不上或缺行都停下（表尾低分段可以截掉，截在第一处读不全的地方）。
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

let pdfjsLib;
async function pdfjs() {
  const path = process.env.PDFJS_PATH;
  if (!path) throw new Error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs');
  return pdfjsLib ||= await import(pathToFileURL(path).href);
}

/** pdf.js 文字层 → [{ page, words: [{ t, x, y, w, h }] }]，坐标换成左上角为原点（和 OCR 一致）。 */
export async function wordsFromPdf(file) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const view = page.getViewport({ scale: 1 });
    const items = (await page.getTextContent()).items.filter(it => it.str.trim());
    const words = [];
    for (const it of items) {
      const h = Math.abs(it.transform[3]) || it.height || 8, x0 = it.transform[4], top = view.height - it.transform[5] - h;
      // 一个文字块里有空格时按字符比例拆开
      const parts = it.str.split(/(\s+)/);
      let offset = 0;
      for (const part of parts) {
        const width = it.width * part.length / it.str.length;
        if (part.trim()) words.push({ t: part.trim(), x: x0 + offset, y: top, w: width, h });
        offset += width;
      }
    }
    pages.push({ page: p, kind: 'pdf', width: view.width, height: view.height, words });
  }
  return pages;
}
export const wordsFromOcr = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// ---- 行、列 ----
const SCORE_RE = /^(\d{3})(分以上|分及以上|及以上|以上|（含以上）|\(含以上\)|↑)?$/;
const digitsRight = w => { const m = w.t.match(/^\d+/); return m ? w.x + w.w * (m[0].length / w.t.length) : w.x + w.w; };
export function rowsOf(page) {
  const words = page.words.filter(w => String(w.t).trim());
  const hs = words.map(w => w.h).sort((a, b) => a - b), h = hs[Math.floor(hs.length / 2)] || 10;
  const sorted = words.slice().sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  const rows = [];
  for (const w of sorted) {
    const cy = w.y + w.h / 2, last = rows.at(-1);
    if (last && Math.abs(cy - last.cy) < h * 0.5) { last.words.push(w); last.cy += (cy - last.cy) / last.words.length; }
    else rows.push({ cy, words: [w] });
  }
  // 数字片段之间多近才拼成一个数：PDF 文字层里同一个数的字几乎贴着（间隔约 0），而相邻两列可能只隔几个点（辽宁的表）；
  // OCR 的字框不准，同一个数也可能被拆开、隔开大半个字（相邻两列之间远大于这个距离）。
  const join = h * (page.kind === 'pdf' ? 0.2 : 0.8);
  return rows.map(row => {
    const out = [];
    for (const w of row.words.sort((a, b) => a.x - b.x)) {
      const prev = out.at(-1);
      const t = String(w.t).trim(), gap = prev ? w.x - (prev.x + prev.w) : Infinity;
      if (prev && /^\d+$/.test(prev.t) && /^\d+$/.test(t) && gap < join) out[out.length - 1] = { ...prev, t: prev.t + t, w: w.x + w.w - prev.x };
      // 千分位：“6”“,”“0”“2”“8”是一个数（辽宁的表，有的 PDF 一个字一段；OCR 常把逗号认成全角“，”），逗号和逗号后的数字要紧挨着才拼
      else if (prev && /^\d[\d,]*$/.test(prev.t) && /[,，]/.test(prev.t + t) && /^(\d+|[,，])$/.test(t) && gap < join) out[out.length - 1] = { ...prev, t: prev.t + t.replace('，', ','), w: w.x + w.w - prev.x };
      else out.push({ ...w, t });
    }
    // 拼好的千分位数（格式必须是 1,234 这样）去掉逗号；格式不对的保持原样，读表时不会当成数字
    for (const w of out) if (/^\d{1,3}(,\d{3})+$/.test(w.t)) w.t = w.t.replace(/,/g, '');
    return { cy: row.cy, h, words: out };
  });
}
/** 按数字右边缘聚类出列中心（所有页一起算），取人数最多的 k 列，按 x 排序。 */
function columnsOf(pages, k) {
  const edges = [];
  let hSum = 0, hN = 0;
  for (const page of pages) for (const row of rowsOf(page)) for (const w of row.words) if (/^\d/.test(w.t) && !/[→\-~]/.test(w.t)) { edges.push(digitsRight(w)); hSum += row.h; hN++; }
  edges.sort((a, b) => a - b);
  const gap = (hSum / Math.max(hN, 1)) * 1.2, clusters = [];
  for (const x of edges) { const c = clusters.at(-1); if (c && x - c.last < gap) { c.sum += x; c.n++; c.last = x; } else clusters.push({ sum: x, n: 1, last: x }); }
  let top = clusters.sort((a, b) => b.n - a.n).slice(0, k).map(c => c.sum / c.n).sort((a, b) => a - b);
  // OCR 在两列之间认出的杂字（如“2750”“币”旁的数字碎片）会把相邻两列连成一片，列数就不够。
  // 只在这种情况下改按密度找列：右边缘分箱计数，取最密的 k 个峰（峰与峰至少隔 2.5 个字高），列中心取峰附近右边缘的平均。
  if (top.length < k) {
    const bin = gap / 2, hist = new Map();
    for (const x of edges) { const b = Math.round(x / bin); hist.set(b, (hist.get(b) || 0) + 1); }
    const score = b => (hist.get(b - 1) || 0) + (hist.get(b) || 0) + (hist.get(b + 1) || 0);
    const minSep = (gap / 1.2) * 2.5 / bin, peaks = [];
    for (const b of [...hist.keys()].sort((a, c) => score(c) - score(a))) if (peaks.length < k && peaks.every(p => Math.abs(p - b) >= minSep)) peaks.push(b);
    top = peaks.map(p => { const near = edges.filter(x => Math.abs(x - p * bin) <= gap); return near.reduce((s, x) => s + x, 0) / near.length; }).sort((a, b) => a - b);
  }
  if (top.length < k) throw new Error(`只找到 ${top.length} 列，期望 ${k} 列`);
  return { centers: top, tolerance: gap };
}

/**
 * 按版式读出一种方法的结果。layout = { groups: 并排几组, roles: ['score', 'count:物理', 'cum:物理', ...] }
 * 返回 { tracks: { 物理: Map(score → { count, cum, page }) }, stops: [遇到区间段（如 370→379）的页码] }
 */
export function readTable(pages, layout) {
  const k = layout.groups * layout.roles.length;
  const { centers, tolerance } = columnsOf(pages, k);
  const tracks = {}, conflicts = [];
  const put = (track, score, field, value, page) => {
    const map = tracks[track] ||= new Map();
    const cell = map.get(score) || { page };
    if (cell[field] !== undefined && cell[field] !== value) conflicts.push(`${track} ${score} 分 ${field}：${cell[field]} / ${value}`);
    cell[field] = value; map.set(score, cell);
  };
  let rangeFrom = null;
  for (const page of pages) for (const row of rowsOf(page)) {
    if (row.words.some(w => /\d{2,3}\s*(→|-|~|—)\s*\d{2,3}/.test(w.t))) { const m = row.words.map(w => w.t.match(/(\d{2,3})\s*(?:→|-|~|—)\s*(\d{2,3})/)).find(Boolean); if (m) rangeFrom = Math.max(rangeFrom ?? 0, Number(m[2])); continue; }
    // OCR 常把“370—379”拆成三个词，破折号还认成“一”“乛”：分数、横线、分数三个词相连也算区间段
    const dash = row.words.findIndex((w, i) => i > 0 && i < row.words.length - 1 && /^[一乛—–\-~→－]$/.test(w.t) && /^\d{2,3}$/.test(row.words[i - 1].t) && /^\d{2,3}$/.test(row.words[i + 1].t));
    if (dash > 0) { rangeFrom = Math.max(rangeFrom ?? 0, Number(row.words[dash + 1].t)); continue; }
    // 海南：最高分段单独一行写成“800分及以上111人”（不分列）：本段人数 = 累计人数
    const topLine = row.words.map(w => w.t).join('').match(/^(\d{3})分及以上(\d+)人$/);
    if (topLine) {
      for (const role of layout.roles) if (role.startsWith('cum:')) { const track = role.split(':')[1], score = Number(topLine[1]), n = Number(topLine[2]); put(track, score, 'top', true, page.page); put(track, score, 'count', n, page.page); put(track, score, 'cum', n, page.page); }
      continue;
    }
    const cells = new Array(k).fill(null);
    for (const w of row.words) {
      if (!/^\d/.test(w.t)) continue;
      const right = digitsRight(w);
      let best = -1, dist = Infinity;
      centers.forEach((c, i) => { const d = Math.abs(c - right); if (d < dist) { dist = d; best = i; } });
      // 离最近的列不超过它到相邻列距离的一半，否则当噪声丢掉；最左、最右两列的外侧没有别的列，放宽到 0.8
      // （最高分段常写成“699（含以上）”，分数比同列其他数字靠左）。
      const neighbor = Math.min(...centers.filter((_, i) => i !== best).map(c => Math.abs(c - centers[best])));
      const outer = (best === 0 && right < centers[0]) || (best === k - 1 && right > centers[k - 1]);
      if (dist > Math.max(neighbor * (outer ? 0.8 : 0.5), tolerance)) continue;
      cells[best] = w.t;
    }
    for (let g = 0; g < layout.groups; g++) {
      const base = g * layout.roles.length;
      const scoreText = cells[base + layout.roles.indexOf('score')];
      const m = scoreText && scoreText.match(SCORE_RE);
      if (!m) continue;
      const score = Number(m[1]);
      if (score < 100 || score > (layout.maxScore || 750)) continue; // 海南用标准分，满分 900
      // 这一行在图上的位置（第几页、第几栏、纵坐标）：合并时用来判断两个分数是不是表里紧挨着的上下两行
      for (const role of layout.roles) if (role.startsWith('cum:')) put(role.split(':')[1], score, 'at', `${page.page}|${g}|${row.cy.toFixed(1)}|${row.h}`, page.page);
      // 最高分段：分数后面写着“以上 / 含以上 / ↑”（OCR 会把这几个字单独认成词）
      const next = row.words[row.words.findIndex(w => w.t === scoreText) + 1];
      if (m[2] || (next && /以上|↑|及/.test(next.t))) for (const role of layout.roles) if (role.startsWith('cum:')) put(role.split(':')[1], score, 'top', true, page.page);
      layout.roles.forEach((role, i) => {
        if (role === 'score' || role === 'skip') return;
        const [field, track] = role.split(':');
        const text = cells[base + i];
        if (text && /^\d+$/.test(text)) put(track, score, field, Number(text), page.page);
      });
    }
  }
  return { tracks, conflicts, rangeFrom };
}

/**
 * 合并两种方法并逐行核对。返回 { rows: [[score, cum, page]], top, bottom, stats, problems }。
 * rows 从最高分段开始；第一行是“X 分及以上”段（累计 = 本段人数）。
 */
export function mergeAndVerify(a, b, label, opts = {}) {
  const scores = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => y - x);
  const stats = { both: 0, onlyA: 0, onlyB: 0, conflictResolved: 0, derived: 0 };
  const problems = [];
  const pick = (score, field) => {
    const va = a.get(score)?.[field], vb = b.get(score)?.[field];
    if (va !== undefined && vb !== undefined) { if (va === vb) { stats.both++; return { value: va }; } return { conflict: [va, vb] }; }
    if (va !== undefined) { stats.onlyA++; return { value: va }; }
    if (vb !== undefined) { stats.onlyB++; return { value: vb }; }
    return {};
  };
  const cell = new Map(scores.map(s => [s, { count: pick(s, 'count'), cum: pick(s, 'cum'), page: a.get(s)?.page ?? b.get(s)?.page, top: Boolean(a.get(s)?.top || b.get(s)?.top) }]));
  // 表里紧挨着的上下两行（任一种读法里）：同一页同一栏、纵向相距约一行；或上一行是这一栏最底下一行、下一行是下一栏（下一页第一栏）最上面一行。
  // 两行紧挨着，它们中间的分数就不在表上（不列没有考生的分数），不可能是没读出来。
  const adjacentIn = (map, hi, lo) => {
    const parse = s => { const v = map.get(s)?.at; if (!v) return null; const [page, g, y, h] = v.split('|').map(Number); return { page, g, y, h }; };
    const p = parse(hi), q = parse(lo);
    if (!p || !q) return false;
    const cols = new Map();
    for (const [, v] of map) if (v.at) { const [page, g, y] = v.at.split('|').map(Number); const key = page + '|' + g; cols.set(key, [...(cols.get(key) || []), y]); }
    const ys = cols.get(p.page + '|' + p.g).sort((x, y) => x - y);
    const pitch = (() => { const d = ys.slice(1).map((y, i) => y - ys[i]).sort((x, y) => x - y); return d[Math.floor(d.length / 2)] || p.h * 2; })();
    if (p.page === q.page && p.g === q.g) return q.y > p.y && Math.abs(q.y - p.y - pitch) < pitch * 0.35;
    // 换栏：上一行是本栏最低的一行、下一行是下一栏最高的一行，且两栏的最低、最高行和同页其他栏对得齐（说明栏首栏尾没漏读）
    const nextCol = (q.page === p.page && q.g === p.g + 1) || (q.page === p.page + 1 && q.g === 0);
    if (!nextCol) return false;
    const qs = cols.get(q.page + '|' + q.g).sort((x, y) => x - y);
    const allBottom = Math.max(...[...cols].filter(([k]) => k.startsWith(p.page + '|')).map(([, v]) => Math.max(...v)));
    const allTop = Math.min(...[...cols].filter(([k]) => k.startsWith(q.page + '|')).map(([, v]) => Math.min(...v)));
    return ys.at(-1) === p.y && qs[0] === q.y && Math.abs(p.y - allBottom) < pitch * 0.35 && Math.abs(q.y - allTop) < pitch * 0.35;
  };
  const adjacent = (hi, lo) => adjacentIn(a, hi, lo) || adjacentIn(b, hi, lo);
  // 最高分段：标着“以上”的那一行（有的表这一行不写本段人数）；没有标记时取累计 = 本段人数的最高一行
  // 两种方法在最高分段的累计上不一致时，用另外两个独立数字裁决：最高段累计 = 本段人数，或 = 下一行累计 − 下一行人数；只有唯一一个候选对得上才采用。
  const optionsOf = v => v.value !== undefined ? [v.value] : v.conflict || [];
  const topCum = s => {
    const c = cell.get(s);
    if (c.cum.value !== undefined || !c.cum.conflict) return c.cum.value;
    const n = cell.get(s - 1);
    const hits = c.cum.conflict.filter(o => optionsOf(c.count).includes(o) || (n && optionsOf(n.cum).some(nc => optionsOf(n.count).some(nn => nc - nn === o))));
    if (hits.length !== 1) return undefined;
    stats.conflictResolved++;
    c.cum = { value: hits[0] };
    return hits[0];
  };
  // opts.topIsHighest：有的表（福建）最高一行不写“以上”，累计里却含更高分的人（如 685 分本段 3 人、累计 52 人）。
  // 这时取最高分这一行作最高分段，但它的累计要被下一行印证：下一行累计 − 下一行本段人数 = 它。
  // 下一行本段人数没读到（一位数常被 OCR 漏掉）时，退一步：两种读法读到的累计相同，且下一行累计更大。
  // 下一行取下一个列出的分数（湖北的表不列没有考生的分数：710 下面直接是 705）。
  const confirmedByNext = s => {
    const c = cell.get(s), n = cell.get(scores.find(x => x < s));
    if (c.cum.value === undefined || !n) return false;
    if (optionsOf(n.cum).some(nc => optionsOf(n.count).some(nn => nc - nn === c.cum.value))) return true;
    return a.get(s)?.cum === c.cum.value && b.get(s)?.cum === c.cum.value && n.cum.value > c.cum.value;
  };
  const top = scores.find(s => cell.get(s).top && topCum(s) !== undefined)
    ?? (opts.topIsHighest ? (confirmedByNext(scores[0]) ? scores[0] : undefined) : scores.find(s => { const c = cell.get(s); return c.cum.value !== undefined && c.count.value !== undefined && c.cum.value === c.count.value; }));
  if (top === undefined) return { problems: [`${label}：找不到最高分段`] };
  if (scores.some(s => s > top && cell.get(s).cum.value !== undefined)) problems.push(`${label}：最高分段 ${top} 之上还有数字`);
  const rows = [[top, cell.get(top).cum.value, cell.get(top).page]];
  let prevCum = cell.get(top).cum.value;
  for (let s = top - 1; s >= 100; s--) {
    const c = cell.get(s);
    // 表到底了才算正常结束；下面还有分数却缺了这一行，是没读出来，要报出来
    if (!c) {
      const lower = scores.find(x => x < s);
      if (lower === undefined) break; // 表到底了
      // 有的表只列有考生的分数（辽宁）：中间空着的分数是 0 人，累计不变。
      // 只有下一个列出的分数自己对得上（累计 = 上一行累计 + 本段人数）才这样认；否则当成没读出来，停下报错。
      const n = cell.get(lower), counts = optionsOf(n.count), cums = optionsOf(n.cum);
      // 下一个列出的分数本段人数没读到（一位数常被 OCR 漏掉）时：它的累计只比上一行多 1，就只可能是它自己 1 人、中间都是 0 人
      // （列出的分数至少 1 人）。这个累计还要有第二个来源印证：两种读法相同，或再下一个分数的“累计 − 本段人数”等于它。
      // 再一种情况：两个列出的分数在图上紧挨着（见 adjacent），中间的分数确实不在表上；这时下一个分数的累计只要有两个来源印证
      // （两种读法相同，或再下一个分数的“累计 − 本段人数”等于它），本段人数没读到也可以接受。
      const nn = cell.get(scores.find(x => x < lower));
      const confirmed = v => (a.get(lower)?.cum === v && b.get(lower)?.cum === v) || (nn && optionsOf(nn.cum).some(c2 => optionsOf(nn.count).some(k2 => c2 - k2 === v)));
      const oneMore = !counts.length && cums.includes(prevCum + 1) && confirmed(prevCum + 1);
      const prevScore = rows.at(-1)[0];
      const byLayout = !counts.length && adjacent(prevScore, lower) && cums.some(v => v > prevCum && confirmed(v));
      if (counts.some(k => cums.includes(prevCum + k)) || oneMore || byLayout) {
        if (byLayout && !oneMore) stats.layoutGaps = (stats.layoutGaps || 0) + 1;
        for (let z = s; z > lower; z--) rows.push([z, prevCum, n.page]);
        stats.zeroRows = (stats.zeroRows || 0) + (s - lower);
        s = lower + 1;
        continue;
      }
      problems.push(`${label}：缺 ${s} 分这一行（下面还有分数，且下一行对不上）`); break;
    }
    const next = cell.get(s - 1);
    const nextCount = next?.count.value;
    // 候选累计：直接读到的，或冲突里两种读法之一；必须满足 = 上一行累计 + 本段人数（本段人数读到时），
    // 冲突时还要满足下一行 累计 - 本段人数 = 这一行。
    const cumOptions = c.cum.value !== undefined ? [c.cum.value] : c.cum.conflict || [];
    const countOptions = c.count.value !== undefined ? [c.count.value] : c.count.conflict || [];
    let cum = null;
    for (const option of cumOptions) {
      // 采用一个累计值，要有两个独立的数互相印证：
      //   上一行累计（已核对）+ 本段人数（任一种读法）= 它；或者下一行“累计 - 本段人数”= 它（本段人数读丢了数位时）。
      const countAgreed = countOptions.includes(option - prevCum);
      const nextCounts = next ? (next.count.value !== undefined ? [next.count.value] : next.count.conflict || []) : [];
      const nextConfirms = next?.cum.value !== undefined && nextCounts.some(n => next.cum.value - n === option);
      const single = !c.cum.conflict && !countOptions.length; // 只读到累计、没读到本段人数：先接受，下一行会核对它
      if (option >= prevCum && (countAgreed || nextConfirms || single)) { cum = option; break; }
    }
    if (cum === null && countOptions.length === 1 && !cumOptions.some(option => option >= prevCum && option - prevCum === countOptions[0])) {
      // 累计没读到（或读到的数位不全）但本段人数读到了：累计 = 上一行累计 + 本段人数；下一行会用它再核对一次。
      if (!cumOptions.length || cumOptions.every(option => option < prevCum)) { cum = prevCum + countOptions[0]; stats.derived++; }
    }
    if (cum === null && !countOptions.length && next?.cum.value !== undefined && nextCount !== undefined && next.cum.value - nextCount >= prevCum) {
      // 这一行两个数都没读准：用下一行“累计 - 本段人数”推出；再下一行会核对下一行的累计，读错会在那里停下。
      cum = next.cum.value - nextCount; stats.derived++;
    }
    if (cum === null) { problems.push(`${label}：${s} 分读不全或对不上（累计 ${cumOptions.join('/') || '缺'}，本段 ${countOptions.join('/') || '缺'}，上一行累计 ${prevCum}）`); break; }
    if (c.cum.conflict || c.count.conflict) stats.conflictResolved++;
    rows.push([s, cum, c.page]);
    prevCum = cum;
  }
  return { rows, top, bottom: rows.at(-1)[0], stats, problems };
}
