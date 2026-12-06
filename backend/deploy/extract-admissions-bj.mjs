/**
 * 北京本科普通批录取投档线（2025、2026 版式相同）（北京教育考试院 PDF）→ 历史投档记录 + 双方法比对结果。
 *
 * 用法：node deploy/extract-admissions-bj.mjs <PDF> <SOURCES.json> <输出records.json> <输出dualcheck.json>
 *
 * 方法 A：只看文字坐标（序号锚点切行 + 文字块按表结构依次认领，分数列按表头文字位置认领）。
 * 方法 B：只看 PDF 画出的表格线（横线切行、竖线切列）。
 * 两种方法逐行逐字段比较；任何不一致、重复（同一院校代号+专业组）、序号不连续都会写进 dualcheck 的 issues，
 * 有问题的记录导入后不会被 approve-machine-checked.mjs 启用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { openPdf, pageGlyphs, pageRules, cellsByRules, rowsByAnchors, textBlocks } from './pdf-table-tools.mjs';

const [pdfPath, sourcesPath, outRecords, outCheck] = process.argv.slice(2);
if (!outCheck) { console.error('用法：extract-admissions-bj.mjs <PDF> <SOURCES.json> <records.json> <dualcheck.json>'); process.exit(1); }
const source = JSON.parse(fs.readFileSync(sourcesPath, 'utf8')).find(s => s.file === path.basename(pdfPath));
if (!source) throw new Error('SOURCES.json 里没有这个文件的来源记录');

const YEAR = source.year;
if (!YEAR) throw new Error('SOURCES.json 里这个文件缺 year');
const doc = await openPdf(pdfPath);
const A = new Map(), B = new Map(); // seq -> { page, fields }
const issues = {};
const notes = [];
const FIELDS = ['institutionCode', 'institutionName', 'groupCode', 'groupRequirement', 'total', 'chinese', 'math', 'foreign', 'electiveSum', 'other'];

// 表头文字位置（方法 A 用来认领分数列）
const head = await pageGlyphs(await doc.getPage(1));
const headerCenter = ch => { const g = head.find(x => x.str === ch && x.y > 765 && x.y < 795); if (!g) throw new Error('表头缺字 ' + ch); return g.x + g.w; };
const scoreCols = [['total', headerCenter('总')], ['chinese', headerCenter('语')], ['math', headerCenter('数')], ['foreign', headerCenter('外')], ['electiveSum', headerCenter('三')]];

for (let p = 1; p <= doc.numPages; p++) {
  const page = await doc.getPage(p);
  const glyphs = (await pageGlyphs(page)).filter(g => g.y > 40 && g.y < 795); // 去掉页脚“第 页，共 页”和标题
  // ---- 方法 A ----
  const seqCol = [Math.min(...head.filter(g => g.str === '序').map(g => g.x)) - 8, Math.max(...head.filter(g => g.str === '号').map(g => g.x + g.w)) + 6];
  for (const row of rowsByAnchors(glyphs, seqCol)) {
    const blocks = textBlocks(row.glyphs);
    const f = { other: '' };
    let i = 0;
    const take = () => blocks[i++]?.text ?? '';
    if (take() !== String(row.seq)) { notes.push(`A 第${p}页序号${row.seq}：第一块不是序号`); }
    f.institutionCode = take();
    const nameParts = [];
    while (i < blocks.length && !/^\d{2}$/.test(blocks[i].text)) nameParts.push(take());
    f.institutionName = nameParts.join('');
    f.groupCode = take();
    const reqParts = [];
    while (i < blocks.length && !/^\d+$/.test(blocks[i].text)) reqParts.push(take());
    f.groupRequirement = reqParts.join('');
    for (const k of scoreCols.map(c => c[0])) f[k] = '';
    for (; i < blocks.length; i++) {
      const b = blocks[i];
      if (/^\d+$/.test(b.text) && b.x0 < scoreCols[4][1] + 25) {
        const [k] = scoreCols.reduce((best, c) => (Math.abs(c[1] - b.cx) < Math.abs(best[1] - b.cx) ? c : best));
        if (f[k]) notes.push(`A 第${p}页序号${row.seq}：${k} 列出现两个数`);
        f[k] = b.text;
      } else f.other += b.text;
    }
    if (A.has(row.seq)) notes.push(`A 序号${row.seq}重复出现`);
    A.set(row.seq, { page: p, f });
  }
  // ---- 方法 B ----
  const rules = await pageRules(page);
  for (const row of cellsByRules(glyphs, rules, rules.xs)) {
    if (!/^\d+$/.test(row.cells[0])) continue;
    const c = row.cells;
    if (c.length !== 11) throw new Error(`第${p}页表格线列数是 ${c.length}，不是 11`);
    const seq = Number(c[0]);
    const f = { institutionCode: c[1], institutionName: c[2], groupCode: c[3], groupRequirement: c[4], total: c[5], chinese: c[6], math: c[7], foreign: c[8], electiveSum: c[9], other: c[10] };
    if (B.has(seq)) notes.push(`B 序号${seq}重复出现`);
    B.set(seq, { page: p, f });
  }
}

const maxSeq = Math.max(...A.keys(), ...B.keys());
const records = [];
const seen = new Map();
for (let seq = 1; seq <= maxSeq; seq++) {
  const a = A.get(seq), b = B.get(seq);
  if (!a || !b) { notes.push(`序号${seq}：${!a ? '方法A缺' : ''}${!b ? '方法B缺' : ''}`); if (!b && !a) continue; }
  const use = b || a;
  const f = use.f;
  const recordId = `BJ-${YEAR}-bkpt-${f.institutionCode}-${f.groupCode}`;
  const flags = [];
  if (!a || !b) flags.push('只有一种方法读到这一行');
  else for (const k of FIELDS) if (a.f[k] !== b.f[k]) flags.push(`两种方法不一致：${k} A=${a.f[k]} B=${b.f[k]}`);
  if (!/^\d{4}$/.test(f.institutionCode) || !/^\d{2}$/.test(f.groupCode)) flags.push('院校代号或专业组代号格式异常');
  if (!/^\d{3}$/.test(f.total)) flags.push('投档最低分不是三位整数');
  if (seen.has(recordId)) { flags.push(`重复：与序号${seen.get(recordId)}的院校代号+专业组相同`); }
  seen.set(recordId, seq);
  const finalId = flags.some(x => x.startsWith('重复')) ? `${recordId}-dup${seq}` : recordId;
  if (flags.length) issues[finalId] = flags;
  const minScore = Number(f.total);
  records.push({
    recordId: finalId,
    scope: { provinceCode: 'BJ', provinceName: '北京', year: YEAR, batch: '本科普通批', track: '综合', unit: '院校专业组' },
    institution: { code: f.institutionCode, name: f.institutionName },
    program: { code: f.groupCode, name: `${f.groupCode}专业组`, requirement: f.groupRequirement },
    admission: { minScore: Number.isFinite(minScore) ? minScore : null, minRank: null, tiebreak: { chinese: f.chinese || null, math: f.math || null, foreign: f.foreign || null, electiveSum: f.electiveSum || null }, otherRequirement: f.other || null },
    source: {
      url: source.url, publisher: source.publisher, title: source.title, published: source.published, fileSha256: source.sha256,
      sourcePage: use.page, locator: `《${source.title}》PDF第${use.page}页 序号${seq}`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked',
    },
  });
}

const summary = {
  province: 'BJ', year: YEAR, file: source.file, sha256: source.sha256, pages: doc.numPages,
  methodARows: A.size, methodBRows: B.size, maxSeq, records: records.length,
  rowCountMatch: A.size === B.size && B.size === maxSeq && records.length === maxSeq,
  flagged: Object.keys(issues).length, notes,
};
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: 'BJ', year: YEAR, batch: '本科普通批', source, extractedAt: new Date().toISOString(), method: 'deploy/extract-admissions-bj.mjs' }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify(summary, null, 1));
