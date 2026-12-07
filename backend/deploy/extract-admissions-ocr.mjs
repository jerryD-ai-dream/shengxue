/**
 * 扫描版官方投档表（每页一张图，没有文字层）→ 历史投档记录 + 多读法比对结果。目前用于福建。
 *
 * 用法：node --experimental-sqlite deploy/extract-admissions-ocr.mjs <规则名> <SOURCES.json> <输出records.json> <输出dualcheck.json> <原件> [<原件2> ...]
 *   原件是 SOURCES.json 里记录的文件（福建是官网的 zip，里面一份扫描 PDF）；同目录要有 deploy/ocr-table.ps1 生成的识别结果：
 *   <原件名>.ocr-zh.json、.ocr-en.json（必须，默认比例），.ocr-zh3.json、.ocr-en3.json（可选，-Scale 3 重新渲染再识别），
 *   以及像素读法 <原件名>.glyphs.json（必须）。生成像素读法分两步：
 *     1) 本程序加 --cells-out <目录>（其余参数照旧），写出每行三个数字格的位置 <原件名>.cells.json；
 *     2) powershell -File deploy/ocr-cell-glyphs.ps1 <压缩包里的 PDF> <cells.json> <原件名>.glyphs.json
 *
 * 每份识别结果各自按院校代号切行、按列位置认字段，再按行的纵向位置（占页高的比例）把几份读法对齐成一行。
 *   数字字段（院校代号、专业组代号、投档最低分）：至少两份读法相同、且票数多于其他任何读法，
 *   并且与像素读法（不经 OCR，按本表自己的字形逐字认）一致才采用；投票没有结果时，像素读法认得准且等于某一份读法也采用。
 *   原表印得淡的“4”几种 OCR 会一起认成“1”，像素读法也可能同样认错，所以再加两道：投档最低分不得低于本科批控制线；
 *   院校代号必须落在全表从小到大的顺序里。
 *   英文 OCR 读不了汉字，汉字字段另外核对（只用中文读法）：
 *   - 选考要求只能是“不限选考科目”“选考X”“选考X和Y”“选考X且Y”这类写法（X、Y 是六门选考科目）；同一个专业组代号全表只能对应一种选考要求。
 *   - 院校名称：同一个院校代号（两个科目组共用）把所有中文读法放在一起取多数；OCR 固定认错的几个字（如“訁”“財”）按对照表改，
 *     改完必须正好是教育部名单里的学校才采用；最后去掉括注后必须在教育部本科学校名单里。
 * 任一条不满足就写进 issues，不会被批量启用。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { institutionInfo } from '../server-api/admission-analysis.mjs';

const SUBJ = '(?:物理|化学|生物学|生物|思想政治|政治|历史|地理)';
const REQ_RE = new RegExp(`^(不限选考科目|选考${SUBJ}(?:(?:和|、|且)${SUBJ})*)$`);
const reqShort = text => text === '不限选考科目' ? '不限' : text.replace(/^选考/, '').replace(/生物学/g, '生物').replace(/[、且]/g, '和');

/** 列的位置用页宽的比例表示（扫描件每页版式相同）；anchor 是院校代号列。 */
const fj = year => ({
  province: 'FJ', provinceName: '福建', year, unit: '院校专业组', batch: '普通类本科批',
  files: { [`FJ-${year}-bk-wuli.zip`]: { track: '物理类', short: 'wl' }, [`FJ-${year}-bk-lishi.zip`]: { track: '历史类', short: 'ls' } },
  cols: { code: [0.17, 0.243], name: [0.243, 0.595], group: [0.59, 0.628], req: [0.628, 0.808], score: [0.808, 0.875], note: [0.875, 0.96] },
  codeRe: /^\d{4}$/, groupRe: /^\d{3}$/,
  // 本科批录取控制分数线（福建省教育考试院 2026-06-24 公布，原件 FJ-2026-kongzhixian.jpg）。常规志愿投档不会低于这条线
  // （只有征求志愿才可能降分，不在这张表里），低于它的读数一定是认错了。
  floor: year === 2026 ? { 物理类: 446, 历史类: 458 } : null,
  // 像素比对用的格子：左右按本页 OCR 读到的数字位置定（两个科目组的版式不同），上下取行中心 ±0.008 页高（数字高约 0.009）
  pixHalfHeight: 0.008,
});

/** 本页三个数字列的左右范围（页宽比例）：取本页整列数字的左右边缘中位数，各放宽 0.003。专业组代号常和选考要求连成一个词，右边按院校代号的字宽推算。 */
function digitColsOfPage(page) {
  const med = v => v.sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const edges = (col, re) => { const ws = page.words.filter(w => w.x / page.width >= P.cols[col][0] && w.x / page.width < P.cols[col][1] && re.test(w.t)); return ws.length >= 3 ? [med(ws.map(w => w.x / page.width)), med(ws.map(w => (w.x + w.w) / page.width))] : null; };
  const code = edges('code', /^\d{4}$/), score = edges('score', /^\d{3}$/), group = edges('group', /^\d{3}/);
  if (!code || !score || !group) return null;
  const digit = (code[1] - code[0]) / 4;
  return { code: [code[0] - 0.003, code[1] + 0.003], group: [group[0] - 0.003, group[0] + 3 * digit + 0.003], score: [score[0] - 0.003, score[1] + 0.003] };
}
const PROFILES = { 'FJ-2026': fj(2026) };

const argv = process.argv.slice(2);
const cellsOut = argv.includes('--cells-out') ? argv.splice(argv.indexOf('--cells-out'), 2)[1] : null;
const [profileName, sourcesPath, outRecords, outCheck, ...files] = argv;
const P = PROFILES[profileName];
if (!P || !outCheck || !files.length) { console.error('用法：extract-admissions-ocr.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <原件> [...]'); process.exit(1); }
const sources = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** 一页 OCR → 行：{ cy, code, name, group, req, score, note }。行由院校代号定位。 */
function rowsOfPage(raw) {
  // 中文 OCR 常把一个数拆成几段（“1”“116”）：同一行、紧挨着的数字片段先拼起来
  const merged = [];
  for (const w of raw.words.slice().sort((a, b) => a.x - b.x)) {
    const prev = merged.findLast(m => /^\d+$/.test(m.t) && /^\d+$/.test(w.t) && Math.abs((m.y + m.h / 2) - (w.y + w.h / 2)) < Math.max(m.h, w.h) * 0.5 && w.x - (m.x + m.w) < Math.max(m.h, w.h) * 0.6 && w.x - (m.x + m.w) > -Math.max(m.h, w.h) * 0.3);
    if (prev) { prev.t += w.t; prev.w = w.x + w.w - prev.x; prev.h = Math.max(prev.h, w.h); } else merged.push({ ...w });
  }
  const page = { ...raw, words: merged };
  const W = page.width, frac = w => w.x / W, cy = w => w.y + w.h / 2;
  const inCol = (w, [a, b]) => frac(w) >= a && frac(w) < b;
  const anchors = page.words.filter(w => inCol(w, P.cols.code) && P.codeRe.test(w.t)).sort((a, b) => cy(a) - cy(b));
  if (!anchors.length) return [];
  // 行高：只用相邻两行的间距（漏读的行会让间距翻倍），取中位数
  const gaps = anchors.slice(1).map((w, i) => cy(w) - cy(anchors[i])).filter(g => g > page.height * 0.02 && g < page.height * 0.045).sort((a, b) => a - b);
  const pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] : page.height * 0.031;
  return anchors.map(anchor => {
    const y = cy(anchor);
    const words = page.words.filter(w => Math.abs(cy(w) - y) < pitch * 0.4).sort((a, b) => a.x - b.x);
    const text = col => words.filter(w => inCol(w, P.cols[col])).map(w => w.t).join('').replace(/\s+/g, '');
    const groupText = text('group') + text('req');
    const gm = groupText.match(/^(\d{3})(.*)$/);
    return {
      cy: y, fy: y / page.height, code: anchor.t,
      name: text('name').replace(/\(/g, '（').replace(/\)/g, '）'),
      group: gm ? gm[1] : text('group'),
      req: gm ? gm[2] : text('req'),
      score: text('score'), note: text('note'),
    };
  });
}

// Windows 中文 OCR 在这类扫描件上固定会认错的几个字（左边是认出来的，右边是原件的字）。
// 只在“改完以后正好是教育部名单里的学校”时才采用，改不成名单里的名字就照原样标出来。
const CONFUSIONS = [['訁', '言'], ['財', '财'], ['人学', '大学'], ['料技', '科技'], ['吕', '昌'], ['月刂', '州'], ['巿', '市'], ['冂', '门'], ['二亚', '三亚'], ['艹', ''], ['濰', '潍'], ['胴', '铜'], ['廾丨', '州']];
/** 名称里的括注完整、没有认错的字：括号成对、不嵌套；全名只含汉字、数字、“，”“+”（“中外合作1”“地方专项，组1”
 *  “临床医学5+3一体化”“面向厦门，01”都是原表写法）；没有拉丁字母（“组l”“合作I”是 1 认错）、问号或单独的偏旁（“合亻1”）。
 *  教育部名单查询会把任何括注当分校区，所以认错的括注必须在这里拦下。 */
const wellFormed = name => /^[^（）]+(?:（[^（）]+）[^（）]*)*$/.test(name) && /^[\u4e00-\u9fa5\d，+（）]+$/.test(name) && !/[亻扌氵讠冫刂忄纟钅饣犭礻衤]/.test(name);
function correctName(name) {
  // 先做几处不会改错的规整（每份读法都做）：OCR 把括注末尾的“1）”认成“0”（对照原件核实过：“（组1）”→“（组0”、
  // “（01）”→“（00”），把“组1”“合作1”的 1 认成 l、I、i；名称后面混进专业组代号（“山东大学999”）；书名号、间隔号、校名里的顿号逗号
  const raw = name;
  name = name.replace(/[《〈]/g, '（').replace(/[》〉]/g, '）').replace(/[·．。]/g, '').replace(/组[lIi]/g, '组1').replace(/([一-龥])[lIi]）/g, '$11）')
    .replace(/\d{3}$/, '').replace(/（([^）]*)0$/, (m, inner) => `（${inner}1）`)
    .replace(/^[^（]+/, base => base.replace(/[、，]/g, ''));
  if (institutionInfo(name) && wellFormed(name)) return { name, how: name !== raw ? `规整为“${name}”` : null };
  let fixed = name;
  for (const [from, to] of CONFUSIONS) fixed = fixed.split(from).join(to);
  // 有“）”没有“（”（“北京林业大学组1）”）：在最长的、名单里有的前缀后面补“（”
  if (fixed.includes('）') && !fixed.includes('（')) {
    for (let k = fixed.indexOf('）') - 1; k > 1; k--) if (institutionInfo(fixed.slice(0, k))) { fixed = `${fixed.slice(0, k)}（${fixed.slice(k)}`; break; }
  }
  // 括注只认完整的（……）；OCR 把“（组1）”读成“（组0”这类没收尾的，括注看不准，不改
  if (fixed !== raw && institutionInfo(fixed) && wellFormed(fixed)) return { name: fixed, how: `按 OCR 常见错字改为“${fixed}”` };
  return { name, how: null };
}

const records = [], issues = {}, notes = [], perFile = [];
let rowCountMatch = true;

// 第一遍：每份读法各自切行，再按纵向位置对齐成表格行
const READINGS = ['zh', 'en', 'zh3', 'en3'];
const parsed = [];
for (const file of files) {
  const name = path.basename(file);
  const fileCfg = P.files[name];
  const source = sources.find(s => s.file === name);
  if (!fileCfg || !source) throw new Error('规则或 SOURCES.json 里没有这个文件：' + name);
  if (sha(file) !== source.sha256) throw new Error(`${name} 的哈希与 SOURCES.json 不一致`);
  const ocrPath = lang => file.replace(/\.(zip|pdf)$/, `.ocr-${lang}.json`);
  const langs = READINGS.filter(lang => fs.existsSync(ocrPath(lang)));
  if (!langs.includes('zh') || !langs.includes('en')) throw new Error(`${name}：缺少中文或英文 OCR 结果`);
  const pages = Object.fromEntries(langs.map(lang => [lang, JSON.parse(fs.readFileSync(ocrPath(lang), 'utf8'))]));
  const pageCount = pages.zh.length;
  for (const lang of langs) if (pages[lang].length !== pageCount) throw new Error(`${name}：${lang} 识别结果页数 ${pages[lang].length}，中文 ${pageCount}`);
  const rows = [], counts = Object.fromEntries(langs.map(l => [l, 0]));
  for (let p = 0; p < pageCount; p++) {
    // 参照读法：-Scale 3 中文（与像素读法用的渲染一致；个别页上默认比例的读法整体错开，见下）
    const refLang = langs.includes('zh3') ? 'zh3' : 'zh';
    const pix = digitColsOfPage(pages[refLang][p]) || digitColsOfPage(pages.zh[p]) || digitColsOfPage(pages.en[p]);
    const clusters = [];
    // 个别页上某份读法整体上下错开（物理第117页两份默认比例读法比实际渲染高 0.014 页高，半行左右），按行对齐会把一行拆成两行。
    // 先把每份读法对到参照读法（-Scale 3 中文，与像素读法用的渲染一致）：同一院校代号两行的纵向差都是候选平移量（同一院校连着几行时
    // 代号会重复），取平移后“落在参照读法同代号行 0.005 页高以内”的行最多的那个；至少 3 行对上、且平移超过 0.004 才平移。
    const lists = Object.fromEntries(langs.map(lang => [lang, rowsOfPage(pages[lang][p])]));
    for (const lang of langs) {
      if (lang === refLang) continue;
      const ref = lists[refLang], mine = lists[lang];
      const fits = d => mine.filter(r => ref.some(q => q.code === r.code && Math.abs(q.fy - r.fy - d) < 0.005)).length;
      let best = { d: 0, n: fits(0) };
      for (const r of mine) for (const q of ref) if (q.code === r.code && Math.abs(q.fy - r.fy) < 0.06) { const n = fits(q.fy - r.fy); if (n > best.n) best = { d: q.fy - r.fy, n }; }
      if (best.n >= 3 && Math.abs(best.d) > 0.004) { for (const r of mine) r.fy += best.d; notes.push(`${name} 第${p + 1}页 ${lang} 读法整体错开 ${best.d.toFixed(4)} 页高，已按 ${refLang} 对齐（平移后 ${best.n} 行与参照读法同代号行重合）`); }
    }
    for (const lang of langs) {
      const list = lists[lang];
      counts[lang] += list.length;
      for (const r of list) {
        const c = clusters.find(x => !x.reads[lang] && Math.abs(x.fy - r.fy) < 0.009);
        if (c) { c.reads[lang] = r; c.fy = (c.fy * c.n + r.fy) / (c.n + 1); c.n++; } else clusters.push({ fy: r.fy, n: 1, reads: { [lang]: r } });
      }
    }
    clusters.sort((x, y) => x.fy - y.fy).forEach((c, i) => rows.push({ page: p + 1, row: i + 1, fy: c.fy, reads: c.reads, pix }));
    const per = langs.map(l => clusters.filter(c => c.reads[l]).length);
    if (new Set(per).size > 1) { rowCountMatch = false; notes.push(`${name} 第${p + 1}页行数 ${langs.map((l, i) => l + '=' + per[i]).join(' ')}（对齐后 ${clusters.length} 行）`); }
  }
  // 像素读法（deploy/ocr-cell-glyphs.ps1 的输出，与原件放在一起）。只写格子位置（--cells-out）时还没有这个文件
  const glyphPath = file.replace(/\.(zip|pdf)$/, '.glyphs.json');
  if (!cellsOut && !fs.existsSync(glyphPath)) throw new Error(`${name}：缺少像素读法 ${path.basename(glyphPath)}（先用 --cells-out 写格子位置，再跑 deploy/ocr-cell-glyphs.ps1）`);
  if (fs.existsSync(glyphPath)) {
    const glyphs = new Map(JSON.parse(fs.readFileSync(glyphPath, 'utf8')).map(c => [c.id, c.glyphs]));
    for (const r of rows) r.glyphs = Object.fromEntries(['code', 'group', 'score'].map(col => [col, glyphs.get(`${r.page}|${r.fy.toFixed(5)}|${col}`) ?? null]));
  }
  parsed.push({ name, fileCfg, source, rows, langs });
  // --cells-out <目录>：写出每行三个数字格的位置，交给 deploy/ocr-cell-glyphs.ps1 做像素比对（生成 <原件名>.glyphs.json）
  if (cellsOut) fs.writeFileSync(path.join(cellsOut, name.replace(/\.(zip|pdf)$/, '.cells.json')), JSON.stringify(rows.filter(r => r.pix).flatMap(r => Object.entries(r.pix).map(([col, [x0, x1]]) => ({ id: `${r.page}|${r.fy.toFixed(5)}|${col}`, page: r.page, y0: r.fy - P.pixHalfHeight, y1: r.fy + P.pixHalfHeight, x0, x1, n: col === "code" ? 4 : 3 })))));
  // 行数核对（扫描件）：四份 OCR 各漏不同的行，行数本来就不会完全一样（rowCountMatch 照实写 false）。改为核对表格结构：
  // 除最后一页外每页对齐后的行数都等于整表的满页行数，最后一页不超过它；只有一份读法读到的行逐行标出来（见第三遍）。
  const perPage = Array.from({ length: pageCount }, (_, i) => rows.filter(r => r.page === i + 1).length);
  const full = Math.max(...perPage);
  const rowsVerified = perPage.slice(0, -1).every(n => n === full) && perPage[pageCount - 1] <= full;
  if (!rowsVerified) notes.push(`${name} 每页行数不一致：${perPage.map((n, i) => `第${i + 1}页${n}`).filter((s, i) => perPage[i] !== full).join('、')}（满页 ${full} 行）`);
  perFile.push({ file: name, pages: pageCount, readings: langs, rowsByReading: counts, rows: rows.length, rowsPerFullPage: full, lastPageRows: perPage[pageCount - 1], rowsVerified });
}

// 数字字段投票：至少两份读法相同、且票数多于其他读法
const vote = (reads, key) => {
  const t = new Map();
  for (const r of Object.values(reads)) { const v = r[key]; if (v) t.set(v, (t.get(v) || 0) + 1); }
  const list = [...t].sort((x, y) => y[1] - x[1]);
  const ok = list.length && list[0][1] >= 2 && (list.length === 1 || list[0][1] > list[1][1]);
  return { value: ok ? list[0][0] : null, all: list };
};
const zhReads = reads => ['zh', 'zh3'].map(l => reads[l]).filter(Boolean);

// 像素读法：与 OCR 无关的第二种认数字办法。几份 OCR 有时会一起把同一个字认错（“446”三份读成“416”），投票拦不住，
// 所以每个数字格再按像素认一遍。字模取自本表自己：所有读法一致（至少三份）、且切出的字数正好等于数字位数的格子，
// 每个字按 10×14 墨迹网格加宽高比求各数字的平均字形；去掉与自己平均字形不符的样本再算一次。
// 认字取最近的平均字形，最近与次近的距离比不到 PIX_MARGIN 就算认不准。
const PIX_COLS = ['code', 'group', 'score'], PIX_MARGIN = 1.3;
const featureOf = g => { const v = [...g.grid].map(Number); v.push(30 * g.w / g.h); return v; };
const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
const allRows = parsed.flatMap(f => f.rows).filter(r => r.glyphs);
const samples = [];
for (const r of allRows) for (const col of PIX_COLS) {
  const vals = Object.values(r.reads).map(x => x[col]), gl = r.glyphs[col];
  if (vals.length >= 3 && vals.every(v => v && v === vals[0]) && /^\d+$/.test(vals[0]) && gl?.length === vals[0].length) gl.forEach((g, i) => samples.push({ d: vals[0][i], f: featureOf(g) }));
}
const centroidsOf = list => { const c = new Map(); for (const s of list) { const e = c.get(s.d) || { n: 0, sum: s.f.map(() => 0) }; e.n++; s.f.forEach((x, i) => { e.sum[i] += x; }); c.set(s.d, e); } return new Map([...c].map(([d, e]) => [d, e.sum.map(x => x / e.n)])); };
const nearest = (cent, f) => [...cent].map(([d, c]) => [d, dist(c, f)]).sort((a, b) => a[1] - b[1]);
let centroids = centroidsOf(samples);
const kept = samples.filter(s => nearest(centroids, s.f)[0][0] === s.d);
centroids = centroidsOf(kept);
const pixTraining = { samples: samples.length, dropped: samples.length - kept.length, digits: Object.fromEntries([...centroids.keys()].sort().map(d => [d, kept.filter(s => s.d === d).length])) };
/** 一个格子的像素读法：{ text, sure }；字数和应有位数对不上时 text 为 null */
function pixelRead(glyphs, digits) {
  if (!glyphs || glyphs.length !== digits || centroids.size < 10) return { text: null, sure: false };
  const picks = glyphs.map(g => nearest(centroids, featureOf(g)));
  return { text: picks.map(p => p[0][0]).join(''), sure: picks.every(p => p[1][1] >= PIX_MARGIN * Math.max(p[0][1], 1e-9)) };
}

// 第二遍：全表（两个科目组一起）统计汉字字段。院校代号两科共用，专业组代号的含义全省统一。
const all = parsed.flatMap(f => f.rows);
const tallyMany = (key, vals) => all.reduce((m, r) => { const k = key(r); if (k) for (const v of vals(r)) { if (!v) continue; const t = m.get(k) || new Map(); t.set(v, (t.get(v) || 0) + 1); m.set(k, t); } return m; }, new Map());
const nameByCode = tallyMany(r => vote(r.reads, 'code').value, r => zhReads(r.reads).map(x => x.name && correctName(x.name).name));
const reqByGroup = tallyMany(r => vote(r.reads, 'group').value, r => zhReads(r.reads).map(x => (REQ_RE.test(x.req || '') ? x.req : null)));
// 名称：先取名单里能对上的读法里票数最多的；都对不上时取票数最多的（会被标出来）
const pickName = t => {
  const list = [...(t || new Map())].sort((x, y) => y[1] - x[1]);
  const valid = list.filter(([v]) => institutionInfo(v) && wellFormed(v));
  if (valid.length && (valid.length === 1 || valid[0][1] > valid[1][1])) return valid[0][0];
  return list.length && (list.length === 1 || list[0][1] > list[1][1]) ? list[0][0] : null;
};
// 专业组代号 → 选考要求：只有一种合规读法，或多数读法占九成以上才算全省统一
const groupReq = new Map([...reqByGroup].map(([g, t]) => { const list = [...t].sort((x, y) => y[1] - x[1]); const total = list.reduce((s, [, c]) => s + c, 0); return [g, list[0][1] / total >= 0.9 ? list[0][0] : null]; }));
for (const [g, t] of reqByGroup) if (t.size > 1) notes.push(`专业组代号 ${g} 的选考要求读法 ${JSON.stringify([...t])}${groupReq.get(g) ? `，取“${groupReq.get(g)}”` : '，没有统一写法'}`);
for (const [code, t] of nameByCode) if (t.size > 1) notes.push(`院校代号 ${code} 的名称读法 ${JSON.stringify([...t])}，取“${pickName(t)}”`);

const COL_LABEL = { code: '院校代号', group: '专业组代号', score: '投档最低分' };
const pixStats = {};
/**
 * OCR 投票结果再过像素这一关：
 *   像素读法与投票结果相同 → 采用；不同 → 不采用（标出来）；像素读不出（字数对不上）→ 不采用（标出来）。
 *   投票没有结果、但像素读法认得准且正好是某一份 OCR 的读法 → 采用（两种独立方法一致），写进说明。
 */
function pixelGate(row, col, v, digits, where) {
  const px = pixelRead(row.glyphs?.[col], digits);
  const cands = v.all.map(([x]) => x);
  const kind = v.value ? (px.text === v.value ? 'agree' : px.text === null ? 'unread' : px.sure ? 'conflict' : 'conflictUnsure') : (px.sure && cands.includes(px.text) ? 'rescued' : 'noVote');
  (pixStats[col] ||= {})[kind] = (pixStats[col][kind] || 0) + 1;
  if (kind === 'agree') return { value: v.value };
  if (kind === 'rescued') { notes.push(`${where}：${COL_LABEL[col]} OCR 读法 ${v.all.map(([x, n]) => `${x}×${n}`).join('、')} 没有多数，像素读法 ${px.text}（认得准）与其中一份一致，采用`); return { value: px.text }; }
  if (kind === 'noVote') return { value: null };
  return { value: null, flag: kind === 'unread' ? `${COL_LABEL[col]}像素读法读不出（切出 ${row.glyphs?.[col]?.length ?? 0} 个字，应为 ${digits} 位），OCR 多数读法 ${v.value} 无法独立核对` : `${COL_LABEL[col]}像素读法 ${px.text}${px.sure ? '' : '（认得不准）'}与 OCR 多数读法 ${v.value} 不一致（OCR 读法 ${v.all.map(([x, n]) => `${x}×${n}`).join('、')}）` };
}

for (const { name, fileCfg, source, rows } of parsed) {
  const seen = new Map(), fileRecs = [];
  for (const rowObj of rows) {
    const { page, row, reads } = rowObj;
    const flags = [];
    const zh = zhReads(reads);
    if (Object.keys(reads).length < 2) flags.push(`只有一种读法读到这一行（${Object.keys(reads)[0]}）`);
    const show = v => v.all.map(([x, n]) => `${x}×${n}`).join('、') || '空';
    const where = `${name} 第${page}页第${row}行`;
    const gate = (col, digits) => { const v = vote(reads, col); const g = pixelGate(rowObj, col, v, digits, where); if (g.flag) flags.push(g.flag); return { ...v, value: g.value, gated: Boolean(g.flag) }; };
    const vc = gate('code', 4), vg = gate('group', 3);
    const noApplicantsEarly = zh.some(x => /无生源|线上无|^[线上]*无[线上生源]*$/.test(x.score || '') || /无生源|线上无/.test(x.note || ''));
    const vs = noApplicantsEarly ? vote(reads, 'score') : gate('score', 3);
    const code = vc.value, group = vg.value;
    const fallback = key => (vote(reads, key).all[0] || [''])[0];
    if (!code && !vc.gated) flags.push(`院校代号几种读法对不上：${show(vc)}`);
    if (!group && !vg.gated) flags.push(`专业组代号几种读法对不上：${show(vg)}`);
    // 备注写“线上无生源”的，投档最低分栏是空的（这一组投档人数为 0）
    const noApplicants = noApplicantsEarly;
    let score = null;
    if (noApplicants) flags.push('官方表备注“线上无生源”：投档最低分栏为空，投档人数为 0');
    else if (!vs.value) { if (!vs.gated) flags.push(`投档最低分几种读法对不上：${show(vs)}`); }
    else if (!/^\d{3}$/.test(vs.value) || Number(vs.value) < 150 || Number(vs.value) > 750) flags.push(`投档最低分不是三位整数（“${vs.value}”）`);
    else if (P.floor?.[fileCfg.track] && Number(vs.value) < P.floor[fileCfg.track]) flags.push(`投档最低分 ${vs.value} 低于本科批控制线 ${P.floor[fileCfg.track]}（常规志愿不会低于控制线，应是识别错误）`);
    else score = Number(vs.value);
    if (group && !P.groupRe.test(group)) flags.push(`专业组代号格式异常（“${group}”）`);
    const f = { code: code || fallback('code'), group: group || fallback('group'), note: zh.map(x => x.note).find(Boolean) || '' };
    const a = zh[0];
    let req = zh.map(x => x.req).find(x => REQ_RE.test(x || '')) || null;
    if (req && groupReq.get(group) && groupReq.get(group) !== req) flags.push(`选考要求“${req}”与全表同一专业组代号 ${group} 的“${groupReq.get(group)}”不同`);
    if (!req && group && groupReq.get(group)) { notes.push(`${name} 第${page}页 ${f.code}-${group}：选考要求读成“${zh.map(x => x.req).join('／')}”，取专业组代号 ${group} 全表统一的“${groupReq.get(group)}”`); req = groupReq.get(group); }
    if (!req) flags.push(`选考要求读不出（“${zh.map(x => x.req).join('／')}”）`);
    const instName = (code && pickName(nameByCode.get(code))) || (a?.name ? correctName(a.name).name : '');
    if (a && a.name !== instName) notes.push(`${name} 第${page}页 ${f.code}：名称读成“${zh.map(x => x.name).join('／')}”，取“${instName}”`);
    const info = institutionInfo(instName);
    if (!info) flags.push(`院校名称“${instName}”在教育部本科学校名单里找不到（可能是识别错字）`);
    else if (!wellFormed(instName)) flags.push(`院校名称“${instName}”的括注不完整或含认错的字`);
    else if (info.campus) notes.push(`${name} ${f.code} ${instName}：按分校区处理（${info.campus}）`);
    let id = `${P.province}-${P.year}-bk-${fileCfg.short}-${f.code}-${f.group}`;
    if (seen.has(id)) { flags.push(`重复：与${seen.get(id)}相同`); id = `${id}-dup-p${page}r${row}`; } else seen.set(id, `${name}第${page}页第${row}行`);
    fileRecs.push({ id, code: /^\d{4}$/.test(f.code) ? Number(f.code) : null, flags, where: `第${page}页第${row}行` });
    records.push({
      recordId: id,
      scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: P.batch, track: fileCfg.track, unit: P.unit },
      institution: { code: f.code, name: instName },
      program: { code: f.group, name: `${f.group}专业组`, requirement: req ? reqShort(req) : null },
      admission: { minScore: score, minRank: null, planCount: null, ...(noApplicants ? { otherRequirement: '线上无生源' } : f.note ? { otherRequirement: f.note } : {}) },
      source: { url: source.url, publisher: source.publisher, title: source.title, published: source.published, fileSha256: source.sha256, sourcePage: page, locator: `《${source.title}》压缩包内扫描 PDF 第${page}页第${row}行`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
    });
  }
  // 官方表按院校代号从小到大排。OCR 和像素会一起把淡印的“4”认成“1”（如第二个“2544”两种方法都读成“2541”），
  // 所以取全表最长的不下降代号序列，不在序列里的行标出来。
  const withCode = fileRecs.filter(x => x.code !== null);
  const tails = [], tailIdx = [], prev = new Array(withCode.length).fill(-1);
  withCode.forEach((x, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] <= x.code) lo = mid + 1; else hi = mid; }
    tails[lo] = x.code; tailIdx[lo] = i; prev[i] = lo > 0 ? tailIdx[lo - 1] : -1;
  });
  const inOrder = new Set();
  for (let i = tailIdx[tails.length - 1] ?? -1; i >= 0; i = prev[i]) inOrder.add(i);
  withCode.forEach((x, i) => { if (!inOrder.has(i)) { const before = withCode.slice(0, i).reverse().find((y, j) => inOrder.has(i - 1 - j)), after = withCode.slice(i + 1).find((y, j) => inOrder.has(i + 1 + j)); x.flags.push(`院校代号 ${x.code} 不在全表的升序位置上（前后是 ${before?.code ?? '—'}、${after?.code ?? '—'}），应是识别错误`); } });
  for (const x of fileRecs) if (x.flags.length) issues[x.id] = x.flags;
}

const summary = { profile: profileName, province: P.province, year: P.year, files: perFile, records: records.length, rowCountMatch, rowsVerified: perFile.every(f => f.rowsVerified), flagged: Object.keys(issues).length, pixel: { training: pixTraining, margin: PIX_MARGIN, byField: pixStats }, notes: notes.slice(0, 600) };
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: P.province, year: P.year, batch: P.batch, sources: sources.filter(s => perFile.some(f => f.file === s.file)), extractedAt: new Date().toISOString(), method: `deploy/extract-admissions-ocr.mjs ${profileName}（中文、英文 OCR 各两种比例共四份读法投票 + 像素读法核对数字 + 控制线和代号顺序检查）` }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify({ ...summary, notes: summary.notes.slice(0, 30), noteCount: notes.length }, null, 1));
