/**
 * 逐行位置比对（第二道机器核对，与原提取方法相互独立）。
 *
 * 原提取脚本按“同一水平线 ±2pt + 上下续行拼接”切行；这里改用“锚点列 + 相邻锚点中线分带”：
 * 每一行都有固定的锚点（山东：5 位院校代码；浙江版式另见 extract-requirements-zj.mjs），
 * 以相邻两行锚点的中线为界切出每行的上下范围，把落在范围内的文字按列归位，再与数据逐条比对。
 * 能发现：选科要求串行、专业名错位、PDF 里有但数据里漏掉的行、数据里有但 PDF 对不上的行。
 *
 * 用法：PDFJS_MODULE=<…/pdfjs-dist/legacy/build/pdf.mjs> \
 *   node deploy/rowcheck-requirements.mjs <records.json> <official.pdf> <out.json>
 * 输出格式与 crosscheck-requirements.mjs 相同（{ summary, issues }），可一起交给 apply-checks.mjs。
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const [, , recordsPath, pdfPath, outPath] = process.argv;
if (!recordsPath || !pdfPath || !outPath || !process.env.PDFJS_MODULE) {
  console.error('用法：PDFJS_MODULE=… node deploy/rowcheck-requirements.mjs <records.json> <official.pdf> <out.json>');
  process.exit(1);
}
const pdfjs = await import(pathToFileURL(process.env.PDFJS_MODULE).href);
const data = JSON.parse(fs.readFileSync(recordsPath, 'utf8'));
const province = data.records[0]?.province;

const norm = s => String(s || '').replace(/[\s　]/g, '').replace(/（/g, '(').replace(/）/g, ')').replace(/，/g, ',');
const center = it => it.x + it.w / 2;
// 各省版式：锚点判定、列归属、需要忽略的文字（水印、页脚）。
const LAYOUTS = {
  SD: {
    anchor: it => /^\d{5}$/.test(it.t) && it.x < 65,
    column: it => it.x < 65 ? 'instCode' : it.x < 262 ? 'inst' : it.x < 305 ? 'progCode' : it.x < 500 ? 'prog' : it.x < 722 ? 'req' : 'instProvince',
    ignore: () => false,
    key: r => `${r.instCode}|${r.progCode}`,
    recordKey: rec => `${rec.institution?.code}|${rec.program?.code}`,
  },
};
// 浙江的文字块常横跨两栏，需要按字归栏，已在 deploy/extract-requirements-zj.mjs 里用两种方法提取并逐行比对，不走这里。
if (province === 'ZJ') throw new Error('浙江请用 deploy/extract-requirements-zj.mjs（自带双方法逐行比对）');
const layout = LAYOUTS[province];
if (!layout) throw new Error('还没有这个省份的版式规则：' + province);

const byPage = new Map();
for (const rec of data.records) { const p = rec.source?.sourcePage; if (!byPage.has(p)) byPage.set(p, []); byPage.get(p).push(rec); }
const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), useSystemFonts: true, verbosity: 0 }).promise;

const issues = {};
const add = (id, msg) => { (issues[id] ||= []).push(msg); };
const pageProblems = [];
let rowsTotal = 0, matched = 0;

for (let page = 1; page <= pdf.numPages; page++) {
  const records = byPage.get(page) || [];
  const items = (await (await pdf.getPage(page)).getTextContent()).items
    .map(i => ({ t: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width }))
    .filter(i => i.t && !layout.ignore(i));
  const anchors = items.filter(layout.anchor).sort((a, b) => b.y - a.y);
  if (!anchors.length) { if (records.length) pageProblems.push({ page, problem: `本页找不到表格行，但有 ${records.length} 条记录` }); continue; }
  const headerItems = items.filter(i => i.y > anchors[0].y + 4);
  const headerBottom = headerItems.length ? Math.min(...headerItems.map(i => i.y)) : anchors[0].y + 12;
  const rows = anchors.map((a, i) => ({
    top: i === 0 ? headerBottom - 0.5 : (anchors[i - 1].y + a.y) / 2,
    bottom: i === anchors.length - 1 ? -Infinity : (a.y + anchors[i + 1].y) / 2,
    cells: {},
  }));
  // 选科要求一栏会折行（如“思想政治,历史,地理(3门科目考生均须选考方可报 / 考)”），折行后的上下两半会越过中线。
  // 这一栏单独处理：先按“以 ) 或‘要求’结尾才算一格”把折行拼回完整单元格，再归到 y 最近的锚点行。
  const reqLines = [];
  for (const it of items) {
    if (it.y > headerBottom - 0.5) continue;
    if (layout.column(it) === 'req') {
      let line = reqLines.find(l => Math.abs(l.y - it.y) < 1.5);
      if (!line) reqLines.push(line = { y: it.y, parts: [] });
      line.parts.push(it);
      continue;
    }
    const row = rows.find(r => it.y <= r.top && it.y > r.bottom);
    if (!row) continue;
    (row.cells[layout.column(it)] ||= []).push(it);
  }
  reqLines.sort((a, b) => b.y - a.y);
  const reqCells = [];
  let open = null;
  for (const line of reqLines) {
    const text = line.parts.sort((a, b) => a.x - b.x).map(p => p.t).join('');
    if (!open) open = { texts: [], ys: [] };
    open.texts.push(text); open.ys.push(line.y);
    if (/[)）]$|要求$/.test(norm(open.texts.join('')))) { reqCells.push(open); open = null; }
  }
  if (open) reqCells.push(open);
  for (const cell of reqCells) {
    const y = cell.ys.reduce((s, v) => s + v, 0) / cell.ys.length;
    let best = 0;
    anchors.forEach((a, i) => { if (Math.abs(a.y - y) < Math.abs(anchors[best].y - y)) best = i; });
    (rows[best].cells.req ||= []).push({ t: cell.texts.join(''), x: 0, y });
  }
  const parsed = rows.map((r, i) => {
    const out = { level: anchors[i].t };
    for (const [col, list] of Object.entries(r.cells)) if (col !== 'level') out[col] = norm(list.sort((a, b) => b.y - a.y || a.x - b.x).map(i => i.t).join(''));
    return out;
  }).filter(row => !layout.keepRow || layout.keepRow(row));
  rowsTotal += parsed.length;
  const pool = new Map();
  for (const row of parsed) { const k = layout.key(row); if (!pool.has(k)) pool.set(k, []); pool.get(k).push(row); }
  for (const rec of records) {
    const candidates = pool.get(layout.recordKey(rec)) || [];
    if (!candidates.length) { add(rec.id, '逐行比对：本页找不到这一行'); continue; }
    const want = norm(rec.originalRequirement);
    const hit = candidates.findIndex(row => row.req === want && row.prog === norm(rec.program?.name) && row.inst === norm(rec.institution?.name));
    if (hit >= 0) { candidates.splice(hit, 1); matched++; continue; }
    const row = candidates[0];
    if (row.req !== want) add(rec.id, `逐行比对：原文这一行的选科要求是“${row.req || '空'}”`);
    if (row.prog !== norm(rec.program?.name)) add(rec.id, `逐行比对：原文这一行的专业名称是“${row.prog || '空'}”`);
    if (row.inst !== norm(rec.institution?.name)) add(rec.id, `逐行比对：原文这一行的院校名称是“${row.inst || '空'}”`);
    candidates.splice(0, 1);
  }
  const leftover = [...pool.values()].flat();
  if (leftover.length) pageProblems.push({ page, problem: `PDF 本页有 ${leftover.length} 行没有对应记录（可能漏提取）`, rows: leftover.slice(0, 5) });
  if (page % 300 === 0) process.stderr.write(`page ${page}/${pdf.numPages}\n`);
}

const counts = {};
for (const list of Object.values(issues)) for (const m of list) { const k = m.replace(/“.*”/, '“…”'); counts[k] = (counts[k] || 0) + 1; }
const summary = { province, records: data.records.length, pdfRows: rowsTotal, exactRowMatches: matched, flaggedRecords: Object.keys(issues).length, counts, pagesWithProblems: pageProblems.length };
fs.writeFileSync(outPath, JSON.stringify({ summary, pageProblems, issues }, null, 1));
console.log(JSON.stringify(summary, null, 1));
if (pageProblems.length) console.log('页面问题示例：', JSON.stringify(pageProblems.slice(0, 5), null, 1));
