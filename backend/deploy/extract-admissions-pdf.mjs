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
import { openPdf, pageGlyphs, pageRules, cellsByRules, rowsByAnchors, textBlocks } from './pdf-table-tools.mjs';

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
const PROFILES = { 'GD-2026': gd(2026), 'GD-2025': gd(2025), 'JS-2026': js(2026), 'JS-2025': js(2025) };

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
  const hdr = P.header.map(label => {
    const g = head.find(x => x.str.replace(/\s/g, '') === label);
    if (g) return { label, x0: g.x, x1: g.x + g.w, cx: g.cx, y: g.y };
    // 有的年份两列表头被排成一个文字块（如“院校代码 院校名称”），按字符位置比例取这一段的 x 范围
    const part = head.find(x => x.str.includes(label));
    if (!part) throw new Error(`${name} 第1页找不到表头“${label}”`);
    const k = part.w / part.str.length, i = part.str.indexOf(label);
    const x0 = part.x + k * i, x1 = x0 + k * label.length;
    return { label, x0, x1, cx: (x0 + x1) / 2, y: part.y };
  });
  const numericCols = P.fields.map((f, i) => ({ f, i })).slice(P.seq);
  let countA = 0, countB = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const all = await pageGlyphs(page);
    // 标题和表头在第一条数据行之上：找到院校代号列里最上面的一个代号，去掉它上方的文字
    const anchorsY = all.filter(g => g.cx >= hdr[0].x0 - 6 && g.cx <= hdr[0].x1 + 6 && P.anchorRe.test(g.str.trim())).map(g => g.y);
    const top = anchorsY.length ? Math.max(...anchorsY) + P.maxDist : Infinity;
    const glyphs = all.filter(g => g.y <= top);
    // ---- 方法 A ----
    const rowsA = [];
    for (const row of rowsByAnchors(glyphs, [hdr[0].x0 - 6, hdr[0].x1 + 6], { maxDist: P.maxDist })) {
      const blocks = textBlocks(row.glyphs, { gap: 3 });
      let i = 0;
      const f = Object.fromEntries(P.fields.map(k => [k, '']));
      f[P.fields[0]] = blocks[i++]?.text || '';
      const nameParts = [];
      while (i < blocks.length && !P.nameStop(blocks[i], hdr)) nameParts.push(blocks[i++].text);
      f[P.fields[1]] = nameParts.join('');
      for (let s = 2; s < P.seq; s++) f[P.fields[s]] = blocks[i++]?.text || '';
      for (; i < blocks.length; i++) {
        const b = blocks[i];
        const near = numericCols.reduce((best, c) => (Math.abs(hdr[c.i].cx - b.cx) < Math.abs(hdr[best.i].cx - b.cx) ? c : best));
        if (f[near.f]) notes.push(`A ${name} 第${p}页 ${f[P.fields[0]]}：${near.f} 列出现两块`);
        f[near.f] += b.text;
      }
      if (P.anchorRe.test(f[P.fields[0]])) rowsA.push(f);
    }
    // ---- 方法 B ----
    const rules = await pageRules(page);
    if (rules.xs.length !== P.fields.length + 1) throw new Error(`${name} 第${p}页竖线 ${rules.xs.length} 条，不是 ${P.fields.length + 1} 条`);
    const rowsB = cellsByRules(glyphs, rules, rules.xs).filter(r => P.anchorRe.test(r.cells[0])).map(r => Object.fromEntries(P.fields.map((k, i) => [k, r.cells[i]])));
    countA += rowsA.length; countB += rowsB.length;
    if (rowsA.length !== rowsB.length) { rowCountMatch = false; notes.push(`${name} 第${p}页行数 A=${rowsA.length} B=${rowsB.length}`); }
    const n = Math.max(rowsA.length, rowsB.length);
    for (let r = 0; r < n; r++) {
      const a = rowsA[r], b = rowsB[r];
      const f = b || a;
      const d = P.derive(f);
      const flags = [];
      if (!a || !b) flags.push('只有一种方法读到这一行');
      else for (const k of P.fields) if (a[k] !== b[k]) flags.push(`两种方法不一致：${k} A=${a[k]} B=${b[k]}`);
      if (!d.ok) flags.push('专业组代码格式异常或无法从原文拆出');
      if (d.minScore == null && d.minRank == null) flags.push(`投档最低分和最低位次都为空或不是整数（原文“${f.minScore}”“${f.minRank ?? ''}”）`);
      let id = P.id(d, fileCfg);
      if (seen.has(id)) { flags.push(`重复：与${seen.get(id)}相同`); id = `${id}-dup-p${p}r${r + 1}`; } else seen.set(id, `${name}第${p}页第${r + 1}行`);
      if (flags.length) issues[id] = flags;
      records.push({
        recordId: id,
        scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: P.batch, track: fileCfg.track, unit: P.unit },
        institution: { code: d.institutionCode, name: d.institutionName },
        program: { code: d.programCode, name: `${d.programCode}专业组`, requirement: d.requirement ?? null },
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
