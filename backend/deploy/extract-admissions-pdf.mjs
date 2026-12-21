/**
 * 官方历史投档表（PDF，带表格线）→ 历史投档记录 + 双方法比对结果。北京另有 extract-admissions-bj.mjs。
 *
 * 用法：node deploy/extract-admissions-pdf.mjs <规则名> <SOURCES.json> <输出records.json> <输出dualcheck.json> <PDF> [<PDF2> ...]
 *
 * 方法 A（文字）：在第 1 页找到表头文字，得到各列的 x 位置；第一列（院校代号）是数字的文字行作锚点切行；
 *   行内文字按间距切块，前几块按表结构依次认领（院校代号 → 院校名称……），其后的数字块按离哪一列表头最近认领。
 * 方法 B（表格线）：只用 PDF 画的横线、竖线切格，与文字间距无关。
 * 每页两种方法的行数必须相同，逐行逐字段比较；不一致、重复、关键字段异常的记录写进 issues，不会被批量启用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { openPdf, pageGlyphs, pageRules, cellsByRules, rowsByAnchors, textBlocks, columnsFromText, joinGlyphs } from './pdf-table-tools.mjs';

const int = s => (/^\d+$/.test(s || '') ? Number(s) : null);

/**
 * header：第 1 页上每一列表头里能唯一定位的那段文字（取第一次出现），顺序与表格列一致。
 * fields：每列的字段名。seq：方法 A 按顺序认领的前几列（其后都是数字列，按表头位置认领）。
 * nameStop(block, hdr)：名称列遇到哪一块就停止。derive(f)：把各列文字变成记录字段。
 */
const gd = year => ({
    province: 'GD', provinceName: '广东', year, unit: '院校专业组', batch: '本科批次普通类',
    files: { [`GD-${year}-bk-pt-lishi.pdf`]: { track: '历史类' }, [`GD-${year}-bk-pt-wuli.pdf`]: { track: '物理类' } },
    header: ['院校代码', '院校名称', '专业组代码', '计划数', '投档人数', '投档最低分', '投档最低排位'],
    fields: ['institutionCode', 'institutionName', 'programCode', 'planCount', 'filled', 'minScore', 'minRank'],
    seq: 3, anchorRe: /^\d{5}$/, maxDist: 6,
    nameStop: (b, hdr) => /^\d{3}$/.test(b.text) && b.x0 > hdr[1].x0 + 20,
    derive: f => ({ institutionCode: f.institutionCode, institutionName: f.institutionName, programCode: f.programCode, minScore: int(f.minScore), minRank: int(f.minRank), planCount: int(f.planCount), filledCount: int(f.filled), ok: /^\d{3}$/.test(f.programCode) }),
    id: (d, file) => `GD-${year}-bk-${file.track === '历史类' ? 'ls' : 'wl'}-${d.institutionCode}-${d.programCode}`,
});
const js = year => ({
    province: 'JS', provinceName: '江苏', year, unit: '院校专业组', batch: '普通类本科批次',
    files: { [`JS-${year}-bk-lishi.pdf`]: { track: '历史类' }, [`JS-${year}-bk-wuli.pdf`]: { track: '物理类' } },
    header: ['院校', '院校、专业组（再选科目要求）', '投档', '(一)', '(二)', '(三)', '(四)', '(五)', '(六)'],
    fields: ['institutionCode', 'combined', 'minScore', 't1', 't2', 't3', 't4', 't5', 'volunteer'],
    seq: 2, anchorRe: /^\d{4}$/, maxDist: 8,
    nameStop: b => /^\d+$/.test(b.text),
    derive: f => {
      // 例：南京大学14专业组(化学)(中外合作办学) → 选考要求“化学”，其余括注作其他说明
      const m = f.combined.match(/^(.+?)(\d{2})专业组[（(]([^)）]*)[)）](.*)$/);
      const tail = m ? m[4].replace(/^[（(]|[)）]$/g, '').replace(/[)）][（(]/g, '；') : '';
      return { institutionCode: f.institutionCode, institutionName: m ? m[1] : f.combined, programCode: m ? m[2] : '', requirement: m ? m[3] : null, other: tail || null, minScore: int(f.minScore), minRank: null, ok: Boolean(m),
        extra: { tiebreak: { 语数之和: f.t1, 语数最高: f.t2, 外语: f.t3, 首选科目: f.t4, 再选最高: f.t5, 志愿号: f.volunteer } } };
    },
    id: (d, file) => `JS-${year}-bk-${file.track === '历史类' ? 'ls' : 'wl'}-${d.institutionCode}-${d.programCode}`,
});
// 重庆：院校代号 | 院校名称 | 专业代号 | 专业名称 | 投档最低分 | 同分排序项（语数之和、语数最高、外语、首选科目）。按院校+专业投档，没有位次。
// 专业名称太长时在格内折成两行。方法 A 不按表头认领，而是用本页数据文字之间的空白竖带切列（textColumns），与表格线无关。
const cq = year => ({
    province: 'CQ', provinceName: '重庆', year, unit: '院校+专业', batch: '本科批平行志愿',
    files: { [`CQ-${year}-bk-lishi.pdf`]: { track: '历史类' }, [`CQ-${year}-bk-wuli.pdf`]: { track: '物理类' } },
    header: ['院校', '院校名称', '专业', '名称', '低分', '之和', '最高', '外语', '科目'],
    fields: ['institutionCode', 'institutionName', 'programCode', 'programName', 'minScore', 't1', 't2', 't3', 't4'],
    seq: 4, anchorRe: /^\d{3}[0-9A-Z]$/, maxDist: 12, textColumns: true, // 院校代号有“130D”这样带字母的；长专业名称最多折成三行
    derive: f => ({ institutionCode: f.institutionCode, institutionName: f.institutionName, programCode: f.programCode, programName: f.programName, minScore: int(f.minScore), minRank: null,
      ok: /^[0-9A-Z]{3}$/.test(f.programCode) && Boolean(f.programName),
      extra: { tiebreak: { 语数之和: f.t1, 语数最高: f.t2, 外语: f.t3, 首选科目: f.t4 } } }),
    id: (d, file) => `CQ-${year}-bk-${file.track === '历史类' ? 'ls' : 'wl'}-${d.institutionCode}-${d.programCode}`,
});
// 湖北：院校专业组代号（A00107 = 院校 A001 + 第 07 组）| 院校专业组名称（北京大学第07组）| 再选科目要求（化 / 化和生 / 不限，用简称）| 投档最低分 |
// 同分排序项（语数之和、语数最高、外语、首选科目、再选最高、再选次高）| 志愿号 | 备注（国家专项计划、中外合作办学……）。没有位次。
const SHORT = { 化: '化学', 生: '生物', 政: '思想政治', 地: '地理', 物: '物理', 史: '历史' };
const hb = year => ({
    province: 'HB', provinceName: '湖北', year, unit: '院校专业组', batch: '本科普通批',
    files: { [`HB-${year}-bk-lishi.pdf`]: { track: '历史类' }, [`HB-${year}-bk-wuli.pdf`]: { track: '物理类' } },
    header: ['代号', '院校专业组名称', '目要求', '低分', '之和', '最高', '外语', '物理|历史', '再选', '次高', '号', '备注'],
    fields: ['code', 'name', 'req', 'minScore', 't1', 't2', 't3', 't4', 't5', 't6', 'volunteer', 'remark'],
    seq: 2, anchorRe: /^[A-Z]\d{5}$/, rowAnchorRe: /^[A-Z]\d{5}$/, maxDist: 7,
    nameStop: (b, hdr) => b.x0 > hdr[2].x0 - 8,
    normalize: v => String(v ?? '').replace(/\s/g, ''),
    derive: f => {
      const code = f.code, name = f.name.replace(/\s/g, '');
      const m = name.match(/^(.+?)第(\d{2})组$/);
      const req = f.req.replace(/\s/g, '');
      const requirement = req === '不限' ? '不限' : req.replace(/[化生政地物史]/g, c => SHORT[c]);
      const remark = f.remark.replace(/\s/g, '');
      return { institutionCode: code.slice(0, 4), institutionName: m ? m[1] : name, programCode: code.slice(4), programName: `${code.slice(4)}专业组${remark ? `（${remark}）` : ''}`,
        requirement: requirement || null, other: remark || null, minScore: int(f.minScore), minRank: null,
        ok: Boolean(m) && m[2] === code.slice(4) && /^(不限|[化生政地物史和或]+)$/.test(req),
        extra: { tiebreak: { 语数之和: f.t1, 语数最高: f.t2, 外语: f.t3, 首选科目: f.t4, 再选最高: f.t5, 再选次高: f.t6, 志愿号: f.volunteer }, 原文再选科目要求: req } };
    },
    id: (d, file) => `HB-${year}-bk-${file.track === '历史类' ? 'ls' : 'wl'}-${d.institutionCode}-${d.programCode}`,
});
// 贵州：序号 | 院校代码 | 院校名称 | 专业代码 | 专业名称 | 招考类型 |（2025 年多一列计划数）| 投档数 | 投档最低分 | 投档最低位次。按院校+专业投档，有官方位次。
// 一个字一段（表头也是），表头用 headerBand 拼。同一院校同一专业代码按招考类型（一般统考生、国家专项……）分行。
const gz = year => ({
    province: 'GZ', provinceName: '贵州', year, unit: '院校+专业', batch: '普通类本科批',
    files: { [`GZ-${year}-bk-lishi.pdf`]: { track: '历史类' }, [`GZ-${year}-bk-wuli.pdf`]: { track: '物理类' } },
    headerBand: year === 2026 ? [740, 762] : [725, 750],
    header: year === 2026 ? ['序号', '院校代码', '院校名称', '专业代码', '专业名称', '招考类型', '投档数', '最低分', '低位次']
      : ['序号', '院校代码', '院校名称', '专业代码', '专业名称', '招考类型', '计划数', '人数', '最低分', '低位次'],
    fields: year === 2026 ? ['seq', 'institutionCode', 'institutionName', 'programCode', 'programName', 'type', 'filled', 'minScore', 'minRank']
      : ['seq', 'institutionCode', 'institutionName', 'programCode', 'programName', 'type', 'plan', 'filled', 'minScore', 'minRank'],
    nameField: 2, seq: 6, anchorRe: /^\d+$/, maxDist: 8, symmetricRows: true, symMaxDist: 17, // 专业名折成三行时首尾两行离本行、相邻行几乎一样远（表格行高不变，字溢出），按上下对称归属
   
    nameStop: (b, hdr) => b.x0 > hdr[3].x0 - 12,
    derive: f => {
      const type = f.type.replace(/\s/g, '');
      return { institutionCode: f.institutionCode, institutionName: f.institutionName, programCode: f.programCode,
        programName: f.programName + (type && type !== '一般统考生' && !f.programName.replace(/\s/g, '').includes(type) ? `（${type}）` : ''), other: type && type !== '一般统考生' ? type : null,
        minScore: int(f.minScore), minRank: int(f.minRank), planCount: f.plan === undefined ? null : int(f.plan), filledCount: int(f.filled),
        ok: /^\d{4}$/.test(f.institutionCode) && /^[0-9A-Z]{3}$/.test(f.programCode) && Boolean(f.programName) && Boolean(type), extra: { 序号: f.seq, 招考类型: type } };
    },
    id: (d, file) => `GZ-${year}-bk-${file.track === '历史类' ? 'ls' : 'wl'}-${d.institutionCode}-${d.programCode}${d.other ? '-' + d.extra.序号 : ''}`,
});
// 山西：院校代号 | 院校名称 | 科类名称 | 专业组（第306组 / 第302组(高校专项计划组)）| 最低分。最低分写成“590.225113117”：
// 小数点前是投档最低分，后面 9 位按表下说明依次是语数之和、语文或数学最高成绩、外语成绩（各 3 位）；未投档的组最低分为空。2025 年同一所学校的后续几行院校代号、名称空着。
// 行按科类名称列定位（每行都有）；方法 A 用文字空白切列。
const sx = year => ({
    province: 'SX', provinceName: '山西', year, unit: '院校专业组', batch: '普通本科批',
    files: { [`SX-${year}-bk-lishi.pdf`]: { track: '历史类' }, [`SX-${year}-bk-wuli.pdf`]: { track: '物理类' } },
    header: ['代号', '院校名称', '科类名称', '专业组', '最低分'],
    fields: ['institutionCode', 'institutionName', 'track', 'group', 'score'],
    seq: 5, anchorField: 2, anchorRe: /^(物理类|历史类)$/, maxDist: 8, symMaxDist: 9, textColumns: true, fillRuleGaps: true, carryDown: ['institutionCode', 'institutionName'],
    normalize: v => String(v ?? '').replace(/\s/g, ''),
    derive: f => {
      const g = f.group.replace(/\s/g, '').match(/^第(\d{3})组(?:[（(]([^)）]+)[)）]?)?$/); // 原表有几处括注被截断（“第304组(边防军人子女预科”），照收
      const s = f.score.match(/^(\d{3})\.(\d{3})(\d{3})(\d{3})$/);
      return { institutionCode: f.institutionCode, institutionName: f.institutionName, programCode: g ? g[1] : '', programName: g ? `第${g[1]}组${g[2] ? `（${g[2]}）` : ''}` : f.group,
        other: g?.[2] || null, minScore: s ? Number(s[1]) : null, minRank: null,
        ok: Boolean(g) && Boolean(s) && /^\d{4}$/.test(f.institutionCode),
        extra: { 原文专业组: f.group, 原文最低分: f.score, tiebreak: s ? { 语数之和: s[2], 语数最高: s[3], 外语: s[4] } : null } };
    },
    id: (d, file) => `SX-${year}-bk-${file.track === '历史类' ? 'ls' : 'wl'}-${d.institutionCode}-${d.programCode}`,
});
const PROFILES = { 'GD-2026': gd(2026), 'GD-2025': gd(2025), 'JS-2026': js(2026), 'JS-2025': js(2025), 'CQ-2026': cq(2026), 'CQ-2025': cq(2025),
  'HB-2026': hb(2026), 'GZ-2026': gz(2026), 'GZ-2025': gz(2025), 'SX-2026': sx(2026), 'SX-2025': sx(2025) };

/**
 * 方法 A 的切行（textColumns 规则用）：院校代号所在的文字行是锚点，其余文字行（折行）归最近的锚点。
 * 重庆 2025 年表里三行的专业名称行距和表格行距一样，最上、最下一行离本条和相邻一条的锚点一样远（相差不到 2pt）：
 * 这时按“代号在格子里上下居中”判断——上方锚点下方已认领的折行还少于它上方的折行，就归上方锚点，否则归下方锚点。
 * 跨页被切开的格子（上下不对称）离得近的一边明显更近，不受影响。离所有锚点都超过 maxDist 的行（页脚等）丢弃。
 */
function rowsBySymmetry(glyphs, anchorCol, anchorRe, note, { lineTol = 2, maxDist = 15 } = {}) {
  const lines = [];
  for (const g of [...glyphs].sort((a, b) => b.y - a.y)) {
    const line = lines.find(l => Math.abs(l.y - g.y) <= lineTol);
    if (line) line.items.push(g); else lines.push({ y: g.y, items: [g] });
  }
  lines.sort((a, b) => b.y - a.y);
  const isAnchor = lines.map(l => anchorRe.test(joinGlyphs(l.items.filter(g => g.cx >= anchorCol[0] && g.cx <= anchorCol[1]))));
  const rows = [];
  lines.forEach((l, i) => { if (isAnchor[i]) rows.push({ y: l.y, glyphs: [...l.items], above: 0, below: 0 }); });
  let k = -1; // 上方最近的锚点序号
  lines.forEach((l, i) => {
    if (isAnchor[i]) { k++; return; }
    const U = rows[k], L = rows[k + 1];
    const dU = U ? U.y - l.y : Infinity, dL = L ? l.y - L.y : Infinity;
    if (Math.min(dU, dL) > maxDist) return;
    let toU;
    if (dU + 2 < dL) toU = true; else if (dL + 2 < dU) toU = false;
    else { toU = U.below < U.above; note(`${(toU ? U : L).glyphs.map(g => g.str).join('').slice(0, 12)}… 的折行离上下两条一样远，按上下对称归入`); }
    if (toU) { U.glyphs.push(...l.items); U.below++; } else { L.glyphs.push(...l.items); L.above++; }
  });
  return rows;
}

const [profileName, sourcesPath, outRecords, outCheck, ...pdfs] = process.argv.slice(2);
const P = PROFILES[profileName];
if (!P || !outCheck || !pdfs.length) { console.error('用法：extract-admissions-pdf.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <PDF> [...]'); process.exit(1); }
const sources = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
const records = [], issues = {}, notes = [];
const seen = new Map();
const perFile = [];
let rowCountMatch = true;

for (const pdf of pdfs) {
  const name = path.basename(pdf);
  const fileCfg = P.files[name];
  const source = sources.find(s => s.file === name);
  if (!fileCfg || !source) throw new Error('规则或 SOURCES.json 里没有这个文件：' + name);
  const doc = await openPdf(pdf);
  const head = await pageGlyphs(await doc.getPage(1));
  // headerBand（贵州）：表头一个字一段，先把这段纵向范围里的字拼成文字块（上下两行的表头合成一块）再找
  const headBlocks = P.headerBand ? textBlocks(head.filter(g => g.y >= P.headerBand[0] && g.y <= P.headerBand[1]), { gap: 3, lineTol: 8 }).map(b => ({ str: b.text, x: b.x0, w: b.x1 - b.x0, cx: b.cx, y: P.headerBand[0] })) : null;
  const hdr = P.header.map(labels => {
    const pool = headBlocks || head;
    const label = labels.split('|').find(l => pool.some(x => x.str.replace(/\s/g, '') === l || x.str.includes(l))) || labels;
    const g = pool.find(x => x.str.replace(/\s/g, '') === label);
    if (g) return { label, x0: g.x, x1: g.x + g.w, cx: g.cx, y: g.y };
    // 有的年份两列表头被排成一个文字块（如“院校代码 院校名称”），按字符位置比例取这一段的 x 范围
    const part = pool.find(x => x.str.includes(label));
    if (!part) throw new Error(`${name} 第1页找不到表头“${label}”`);
    const k = part.w / part.str.length, i = part.str.indexOf(label);
    const x0 = part.x + k * i, x1 = x0 + k * label.length;
    return { label, x0, x1, cx: (x0 + x1) / 2, y: part.y };
  });
  const numericCols = P.fields.map((f, i) => ({ f, i })).slice(P.seq);
  const af = P.anchorField || 0, ac = [hdr[af].x0 - 6, hdr[af].x1 + 6];
  const last = { A: {}, B: {} }; // carryDown：本文件上一行的值
  let countA = 0, countB = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const all = await pageGlyphs(page);
    // 标题和表头在第一条数据行之上：找到院校代号列里最上面的一个代号，去掉它上方的文字
    const anchorsY = all.filter(g => g.cx >= ac[0] && g.cx <= ac[1] && P.anchorRe.test(g.str.trim())).map(g => g.y);
    // textColumns（重庆）：每页表头位置相同，直接切在第 1 页表头最下一行文字之下
    const top = P.textColumns ? Math.min(...hdr.filter(h => Math.abs(h.y - hdr[0].y) < 40).map(h => h.y)) - 2 : anchorsY.length ? Math.max(...anchorsY) + P.maxDist : Infinity;
    const glyphs = all.filter(g => g.y <= top);
    // ---- 方法 A ----
    const rowsA = [];
    const anchored = (P.textColumns || P.symmetricRows) ? rowsBySymmetry(glyphs, ac, P.anchorRe, msg => notes.push(`A ${name} 第${p}页 ${msg}`), { maxDist: P.symMaxDist || 15 })
      : rowsByAnchors(glyphs, ac, { maxDist: P.maxDist, anchorRe: P.rowAnchorRe || /^\d+$/ });
    if (P.textColumns) {
      // 只用归到各条记录的文字（不含页眉页脚）找列间空白带
      const cols = anchored.length ? columnsFromText(anchored.flatMap(r => r.glyphs), { minGap: 3 }) : [];
      if (anchored.length && cols.length !== P.fields.length + 1) throw new Error(`${name} 第${p}页方法 A 由文字空白切出 ${cols.length - 1} 列，不是 ${P.fields.length} 列`);
      for (const row of anchored) {
        const f = Object.fromEntries(P.fields.map((k, i) => [k, joinGlyphs(row.glyphs.filter(g => g.cx > cols[i] && g.cx < cols[i + 1]))]));
        if (P.anchorRe.test(f[P.fields[af]])) rowsA.push(f);
      }
    }
    for (const row of P.textColumns ? [] : anchored) {
      const blocks = textBlocks(row.glyphs, { gap: 3 });
      let i = 0;
      const f = Object.fromEntries(P.fields.map(k => [k, '']));
      const nf = P.nameField ?? 1; // 名称列之前的列逐块认领（贵州：序号、院校代码）
      for (let s = 0; s < nf; s++) f[P.fields[s]] = blocks[i++]?.text || '';
      const nameParts = [];
      while (i < blocks.length && !P.nameStop(blocks[i], hdr)) nameParts.push(blocks[i++].text);
      f[P.fields[nf]] = nameParts.join('');
      for (let s = nf + 1; s < P.seq; s++) f[P.fields[s]] = blocks[i++]?.text || '';
      for (; i < blocks.length; i++) {
        const b = blocks[i];
        const near = numericCols.reduce((best, c) => (Math.abs(hdr[c.i].cx - b.cx) < Math.abs(hdr[best.i].cx - b.cx) ? c : best));
        if (f[near.f]) notes.push(`A ${name} 第${p}页 ${f[P.fields[0]]}：${near.f} 列出现两块`);
        f[near.f] += b.text;
      }
      if (P.anchorRe.test(f[P.fields[af]])) rowsA.push(f);
    }
    // ---- 方法 B ----
    const rules = await pageRules(page);
    // fillRuleGaps（山西）：有几页少画了一条行间横线，两行并成一格。行高恰好是本页常规行高的 k 倍（误差 8% 内）的格子，
    // 按等分补 k−1 条横线。只看横线间距，不看文字，所以方法 B 仍与方法 A 独立。
    if (P.fillRuleGaps && rules.ys.length > 3) {
      const ys = [...rules.ys].sort((a, b) => b - a), gaps = ys.slice(1).map((y, i) => ys[i] - y);
      const pitch = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      const added = [];
      gaps.forEach((g, i) => { const k = Math.round(g / pitch); if (k >= 2 && Math.abs(g - k * pitch) < pitch * 0.08) for (let j = 1; j < k; j++) added.push(ys[i] - j * g / k); });
      // 页面最底下一行下面没画横线：竖线仍然画到表格底边。竖线的下端比最低一条横线低约整数个行高时，在竖线下端补一条底线。
      const vBottom = Math.min(...rules.V.map(v => v.y0)), lowest = Math.min(...rules.ys, ...added);
      const k = Math.round((lowest - vBottom) / pitch);
      if (k >= 1 && Math.abs(lowest - vBottom - k * pitch) < pitch * 0.08) for (let j = 1; j <= k; j++) added.push(lowest - j * (lowest - vBottom) / k);
      if (added.length) { rules.ys = [...rules.ys, ...added].sort((a, b) => a - b); notes.push(`B ${name} 第${p}页少画 ${added.length} 条横线，按常规行高等分补上（底线按竖线下端）`); }
    }
    // 末页只有落款、没有表格（湖北）：两种方法都没有行，记一笔跳过
    if (!rules.xs.length && !anchorsY.length && !rowsA.length) { notes.push(`${name} 第${p}页没有表格（${all.map(g => g.str).join('').slice(0, 60)}）`); continue; }
    if (rules.xs.length !== P.fields.length + 1) throw new Error(`${name} 第${p}页竖线 ${rules.xs.length} 条，不是 ${P.fields.length + 1} 条`);
    const rowsB = cellsByRules(glyphs, rules, rules.xs).filter(r => P.anchorRe.test(r.cells[af])).map(r => Object.fromEntries(P.fields.map((k, i) => [k, r.cells[i]])));
    // carryDown（山西 2025）：同一所学校的后续几行院校代号、名称空着，沿用本文件上一行的（两种方法各自沿用，再比较）
    for (const [rows, key] of [[rowsA, 'A'], [rowsB, 'B']]) for (const row of rows) for (const k of P.carryDown || []) {
      if (row[k]) last[key][k] = row[k]; else if (last[key][k]) { row[k] = last[key][k]; row._carried = true; }
    }
    countA += rowsA.length; countB += rowsB.length;
    if (rowsA.length !== rowsB.length) { rowCountMatch = false; notes.push(`${name} 第${p}页行数 A=${rowsA.length} B=${rowsB.length}`); }
    const n = Math.max(rowsA.length, rowsB.length);
    for (let r = 0; r < n; r++) {
      const a = rowsA[r], b = rowsB[r];
      const f = b || a;
      const d = P.derive(f);
      const flags = [];
      if (!a || !b) flags.push('只有一种方法读到这一行');
      else for (const k of P.fields) if ((P.normalize ? P.normalize(a[k]) : a[k]) !== (P.normalize ? P.normalize(b[k]) : b[k])) flags.push(`两种方法不一致：${k} A=${a[k]} B=${b[k]}`);
      if (!d.ok) flags.push('专业组代码格式异常或无法从原文拆出');
      if (d.minScore == null && d.minRank == null) flags.push(`投档最低分和最低位次都为空或不是整数（原文“${f.minScore}”“${f.minRank ?? ''}”）`);
      let id = P.id(d, fileCfg);
      if (seen.has(id)) { flags.push(`重复：与${seen.get(id)}相同`); id = `${id}-dup-p${p}r${r + 1}`; } else seen.set(id, `${name}第${p}页第${r + 1}行`);
      if (flags.length) issues[id] = flags;
      records.push({
        recordId: id,
        scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: P.batch, track: fileCfg.track, unit: P.unit },
        institution: { code: d.institutionCode, name: d.institutionName },
        program: { code: d.programCode, name: d.programName || `${d.programCode}专业组`, requirement: d.requirement ?? null },
        admission: { minScore: d.minScore, minRank: d.minRank, planCount: d.planCount ?? null, ...(d.filledCount != null ? { filledCount: d.filledCount } : {}), ...(d.other ? { otherRequirement: d.other } : {}),...(d.extra ? { extra: d.extra } : {}) },
        source: { url: source.url, publisher: source.publisher, title: source.title, published: source.published, fileSha256: source.sha256, sourcePage: p, locator: `《${source.title}》PDF第${p}页第${r + 1}行`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
      });
    }
  }
  perFile.push({ file: name, pages: doc.numPages, methodARows: countA, methodBRows: countB });
}

const summary = { profile: profileName, province: P.province, year: P.year, files: perFile, records: records.length, rowCountMatch: rowCountMatch && perFile.every(f => f.methodARows === f.methodBRows), flagged: Object.keys(issues).length, notes: notes.slice(0, 200) };
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: P.province, year: P.year, batch: P.batch, sources: sources.filter(s => perFile.some(f => f.file === s.file)), extractedAt: new Date().toISOString(), method: `deploy/extract-admissions-pdf.mjs ${profileName}` }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify({ ...summary, notes: summary.notes.slice(0, 20) }, null, 1));
