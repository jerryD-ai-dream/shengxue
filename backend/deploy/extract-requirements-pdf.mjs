/**
 * 从省级官方 PDF 附件提取逐专业选科要求（本科）。各省版面不同，列的位置写在下面的 LAYOUTS 里（按文字 x 坐标切栏）。
 *
 * 两种互相独立的读法，逐行比对（与 extract-requirements-national.mjs 同一思路）：
 * 方法 A（几何分带）：每个“院校代码”所在的文字行是一行记录的锚点；锚点上方 top pt 到下一锚点上方 top pt 之间的字归这一行
 *   （表格文字顶端对齐，折行的第二行在锚点下方）。只用坐标，不用内容流顺序。
 * 方法 B（内容流顺序）：按 PDF 内容流里文字出现的先后，最左一栏（lead）的文字出现即开始新记录，其后各栏文字按栏位归入。只用顺序和栏位，不用 y 坐标。
 * 两种方法逐行（页内同一序号）比较全部字段；不一致的行加标记，不参与批量启用。每页两种方法的行数也必须一致。
 *
 * 用法：node deploy/extract-requirements-pdf.mjs <省份代码> [--file 另一份PDF --supplement]
 *   读取 source-data/raw-requirements/sources.json 里该省的来源信息；输出 source-data/requirements_XX_2027_bachelor.json
 *   和 source-data/dualcheck-XX-2027.json。环境变量 PDFJS_PATH 指向 pdfjs-dist 的 legacy/build/pdf.mjs。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseStandardRequirement } from './requirement-table.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const P = process.argv[2];
// cols：[栏名, 该栏起点 x]，按 x 从小到大；lead 是每行最左的一栏；top 见方法 A。
// band：'top' 表示单元格文字顶端对齐（折行第二行在锚点下方，行界取下一锚点上方 top pt）；
//       'mid' 表示垂直居中（折行的两行分在锚点上下，行界取相邻锚点的中线）。bottom：页脚所在高度以下不要。
// 新疆的选考要求一栏左对齐（主表起点 x≈359，增补表 x≈367），长专业名的末字可能伸到 355 附近，所以栏界贴近要求起点。
const XJ_MAIN = [['instCode', 0], ['instName', 45], ['progCode', 215], ['progName', 250], ['req', 358.5]];
const XJ_SUPP = [['instCode', 0], ['instName', 78], ['progCode', 165], ['progName', 200], ['req', 366.5]];
export const LAYOUTS = {
  HL: [{ name: 'HL-2027-requirements.pdf', cols: [['instCode', 0], ['instName', 70], ['progCode', 170], ['progName', 222], ['req', 330]], band: 'mid', bottom: 50 }],
  // 安徽的院校代码在 x≈29–54，长院校名（如“杭州电子科技大学信息工程学院”）从 x≈60 起。
  AH: [{ name: 'zip/2027年起拟在皖招生普通高校专业选考科目要求汇总表（本科）.pdf', cols: [['instCode', 0], ['instName', 57], ['progCode', 175], ['progName', 240], ['req', 372]], band: 'top', top: 4, bottom: 25 }],
  // 重庆的院校名称居中排版，长名称（如“北京第二外国语学院中瑞酒店管理学院”）从 x≈113 起，院校代码在 x≈80–105。
  CQ: [{ name: 'CQ-2027-requirements.pdf', cols: [['region', 0], ['instCode', 70], ['instName', 108], ['level', 280], ['progCode', 310], ['progName', 400], ['req', 578]], band: 'top', top: 4, bottom: 25 }],
  // 陕西：A3 横版，各栏左对齐（院校代码 x≈53，院校名称 123，专业代码 404，专业名称 474，要求 754）。附件页要验证码，由用户手动下载。
  SN: [{ name: 'SN-2027-requirements.pdf', cols: [['instCode', 0], ['instName', 110], ['progCode', 395], ['progName', 465], ['req', 745]], band: 'top', top: 4, bottom: 25 }],
  // 吉林：横版，院校名称、专业名称居中（比代码行低约 1pt），代码和要求左对齐。军队院校另成一表、改用两列“选考科目范围”，不纳入。
  JL: [{ name: 'JL-2027-requirements.pdf', cols: [['instCode', 0], ['instName', 105], ['progCode', 300], ['progName', 345], ['req', 535]], band: 'top', top: 4, bottom: 25 }],
  XJ: [{ name: 'XJ-2027-requirements.pdf', cols: XJ_MAIN, band: 'top', top: 6, bottom: 25 }, { name: 'XJ-2027-supplement.pdf', cols: XJ_SUPP, band: 'top', top: 6, bottom: 25, supplement: true }],
};
if (!LAYOUTS[P]) { console.error('用法：node deploy/extract-requirements-pdf.mjs <' + Object.keys(LAYOUTS).join('|') + '>'); process.exit(1); }
let L = LAYOUTS[P][0];
const COLS = L.cols.map(c => c[0]);
const colOfX = x => { let name = L.cols[0][0]; for (const [n, x0] of L.cols) if (x >= x0) name = n; return name; };
const PDFJS = (process.env.PDFJS_PATH || (console.error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs'), process.exit(2)));
const pdfjs = await import(pathToFileURL(PDFJS).href);
const sources = JSON.parse(fs.readFileSync(path.join(root, 'source-data/raw-requirements/sources.json'), 'utf8'));
const S = sources[P];
const HEADER_WORDS = /院校代码|院校名称|专业名称|选考科目要求|招生专业代码/;
const SECTION_LINE = /^(普通院校|军队院校|[一-鿿]{2,4}院校|附件\d*.*|.*选考科目要求汇总表.*|.*选考科目要求（本科）.*)$/;

// 文字块可能横跨两栏（或整块是多个字），按字宽拆成单字再归栏（汉字 1 份，字母数字标点 0.5 份）。
function glyphsOf(items) {
  const out = [];
  items.forEach((it, i) => {
    const t = it.str; if (!t.trim()) return;
    const chars = [...t], units = chars.map(c => (/[\u3400-\u9fff\uff00-\uffef]/.test(c) ? 1 : 0.5)), total = units.reduce((s, u) => s + u, 0) || 1;
    let x = it.transform[4];
    chars.forEach((ch, k) => { const w = (it.width || 0) * units[k] / total; if (ch.trim()) out.push({ i, k, t: ch, x, y: it.transform[5], col: colOfX(x + w / 2) }); x += w; });
  });
  return out;
}
const lineText = gs => [...gs].sort((a, b) => a.x - b.x).map(g => g.t).join('');
function lines(gs, tol = 1.5) {
  const ls = [];
  for (const g of [...gs].sort((a, b) => b.y - a.y)) { let l = ls.find(l => Math.abs(l.y - g.y) < tol); if (!l) ls.push(l = { y: g.y, gs: [] }); l.gs.push(g); }
  return ls.sort((a, b) => b.y - a.y);
}
const cellText = gs => lines(gs).map(l => lineText(l.gs)).join('').replace(/\s/g, '');

// 表头（含“院校名称”等字样的几行）和以上、页脚（y<25）、分区标题行（“普通院校”“军队院校”）去掉。
// 新疆表在页中间换分区时会再出一次表头（“消防院校”“普通院校”+表头）：只切掉第一块表头以上（页眉、标题），
// 页中间的表头行、其下半行和分区标题行逐行去掉，不能把它们以上的数据行一并切掉。
function bodyGlyphs(gs) {
  const ls = lines(gs);
  const txt = l => lineText(l.gs).replace(/\s/g, '');
  const heads = ls.filter(l => HEADER_WORDS.test(txt(l)));
  // 三行表头的上下两行（如新疆“院校 专业 / 院校名称… / 代码 代码”）紧贴在表头行上下 8pt 内
  const under = ls.filter(l => /^(院校|专业|代码|名称)+$/.test(txt(l)) && heads.some(h => l !== h && Math.abs(l.y - h.y) < 8));
  const headLines = [...heads, ...under];
  const firstY = headLines.length ? Math.max(...headLines.map(l => l.y)) : Infinity;
  const firstBlock = headLines.filter(l => l.y > firstY - 15);
  const top = firstBlock.length ? Math.min(...firstBlock.map(l => l.y)) : Infinity;
  const drop = new Set(ls.filter(l => headLines.includes(l) || SECTION_LINE.test(txt(l))).flatMap(l => l.gs));
  return gs.filter(g => g.y < top - 1 && g.y > L.bottom && !drop.has(g));
}

// 层次一栏只可能是“本科”等字样；前面多出来的字是长院校名压线的末字（如“…联合国际学院”的“院”），还给院校名称。两种读法都做同样的规整。
function fixLevel(row) {
  row = fixReqSpill(row);
  if (!('level' in row)) return row;
  const m = row.level.match(/^(.*?)(本科|专科|高职\(专科\)|高职（专科）)$/);
  return m && m[1] ? { ...row, instName: row.instName + m[1], level: m[2] } : row;
}

// 要求一栏认不出、但去掉开头一两个字就是标准写法时，这一两个字是长专业名压线的末字（如“…控制技术”的“术”），还给专业名称。
function fixReqSpill(row) {
  if (!row.req || !parseStandardRequirement(row.req).error) return row;
  for (const k of [1, 2]) {
    if (!parseStandardRequirement(row.req.slice(k)).error) return { ...row, progName: row.progName + row.req.slice(0, k), req: row.req.slice(k) };
  }
  return row;
}

function methodA(gs) {
  const anchors = lines(gs.filter(g => g.col === 'instCode')).filter(l => /^\d{5}$/.test(lineText(l.gs)));
  const rows = anchors.map(a => ({ y: a.y, cells: {} }));
  let orphans = 0;
  for (const g of gs) {
    const upper = k => (k === 0 ? Infinity : L.band === 'mid' ? (rows[k - 1].y + rows[k].y) / 2 : rows[k].y + L.top);
    const i = rows.findIndex((r, k) => g.y <= upper(k) && (k === rows.length - 1 || g.y > upper(k + 1)));
    if (i < 0) { orphans++; continue; }
    (rows[i].cells[g.col] ||= []).push(g);
  }
  return { rows: rows.map(r => fixLevel(Object.fromEntries(COLS.map(c => [c, cellText(r.cells[c] || [])])))), orphans };
}

function methodB(gs) {
  const lead = COLS[0];
  const rows = []; let cur = null, prevCol = null;
  for (const g of [...gs].sort((a, b) => a.i - b.i || a.k - b.k)) {
    if (g.col === lead && prevCol !== lead) { cur = {}; rows.push(cur); }
    prevCol = g.col;
    if (!cur) continue;
    cur[g.col] = (cur[g.col] || '') + g.t;
  }
  return rows.map(r => fixLevel(Object.fromEntries(COLS.map(c => [c, (r[c] || '').replace(/\s/g, '')]))));
}

const records = [], issues = {}, pageProblems = [], unparsed = [];
let agreed = 0, pages = 0;
const checkedAt = new Date().toISOString().slice(0, 10);
const fileMeta = [];
for (const layout of LAYOUTS[P]) {
  L = layout;
  const rel = layout.name;
  const file = path.join(root, 'source-data/raw-requirements', P, rel);
  const bytes = fs.readFileSync(file);
  const entry = (S.files || []).find(f => f.name === path.basename(rel)) || (S.files || [])[0];
  const isSupplement = Boolean(layout.supplement);
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
  fileMeta.push({ file: rel, sha256: createHash('sha256').update(bytes).digest('hex'), pages: pdf.numPages, url: isSupplement ? (S.files.find(f => f.name === path.basename(rel)) || {}).url : entry?.url });
  const lastPage = Math.min(pdf.numPages, Number(process.env.MAX_PAGES) || Infinity); // MAX_PAGES 只用于试跑
  for (let page = 1; page <= lastPage; page++) {
    pages++;
    const gs = bodyGlyphs(glyphsOf((await (await pdf.getPage(page)).getTextContent()).items));
    const A = methodA(gs), B = methodB(gs);
    if (A.orphans || A.rows.length !== B.length) pageProblems.push({ file: rel, page, aRows: A.rows.length, bRows: B.length, orphans: A.orphans });
    A.rows.forEach((row, n) => {
      if (COLS.includes('level') && row.level !== '本科') { unparsed.push({ file: rel, page, n: n + 1, why: '层次不是本科', ...row }); return; }
      const rule = parseStandardRequirement(row.req);
      const id = `${P}-2027-${row.instCode}-${row.progCode}-${isSupplement ? 's' : 'p'}${page}-${n + 1}`;
      records.push({
        id, province: P, year: 2027, batch: '普通类本科（2027年及以后选考要求）', subjectTrack: '3+1+2',
        institution: { code: row.instCode, name: row.instName, ...(row.region ? { province: row.region } : {}) },
        program: { code: row.progCode, name: row.progName },
        operator: rule.operator || 'unknown', subjects: rule.subjects || [], originalRequirement: row.req,
        source: {
          url: fileMeta.at(-1).url, notice: S.notice, publisher: S.publisher, title: isSupplement ? `${S.title}（增补表）` : S.title, publishedAt: isSupplement ? '2026-01-26' : S.published,
          locator: `官方${isSupplement ? '增补表' : '附件'}PDF第${page}页第${n + 1}行，院校代码${row.instCode}，专业代码${row.progCode}`, checkedAt, status: 'machine_checked', sourcePage: page,
        },
      });
      if (rule.error) (issues[id] ||= []).push(rule.error);
      if (!/^\d{5}$/.test(row.instCode) || !row.instName || !row.progName || !row.progCode) (issues[id] ||= []).push('院校代码、院校名称、专业代码或专业名称缺失');
      const b = B[n];
      if (b && COLS.every(c => b[c] === row[c])) agreed++;
      else (issues[id] ||= []).push(`两种读法不一致：几何分带=${COLS.map(c => row[c]).join('|')}；内容流=${b ? COLS.map(c => b[c]).join('|') : '（无）'}`);
    });
    if (page % 200 === 0) process.stderr.write(`${rel} page ${page}/${pdf.numPages}\n`);
  }
}
// 重复与冲突：同一院校代码 + 专业代码 + 专业名称。增补表里与原表相同的也算重复。
const byKey = new Map();
for (const r of records) {
  const k = `${r.institution.code}|${r.program.code}|${r.program.name}`;
  if (!byKey.has(k)) { byKey.set(k, r); continue; }
  const first = byKey.get(k);
  if (first.originalRequirement === r.originalRequirement && first.institution.name === r.institution.name) (issues[r.id] ||= []).push(`与 ${first.id} 重复`);
  else { (issues[r.id] ||= []).push(`同一专业要求不一致（${first.id}）`); (issues[first.id] ||= []).push(`同一专业要求不一致（${r.id}）`); }
}

const meta = {
  recordType: 'program_requirement', provinceCode: P, year: 2027, scope: '适用于2027年及以后参加高考的考生；本科',
  sourceFiles: fileMeta, recordCount: records.length, extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked',
  extraction: 'deploy/extract-requirements-pdf.mjs（几何分带 + 内容流顺序双方法比对）',
  limitations: ['机器从官方 PDF 附件逐行读取；每条保留页码和行序。', '本表不代表高校当年一定在本省招生，实际招生专业和计划以当年招生计划为准。', '本表不含计划、校区、学费、体检、单科、语种、特殊类型资格或录取结果。'],
};
fs.writeFileSync(path.join(root, `source-data/requirements_${P}_2027_bachelor.json`), JSON.stringify({ meta, records }, null, 1));
const summary = { province: P, pages, records: records.length, bothMethodsAgree: agreed, flagged: Object.keys(issues).length, pagesWithLayoutProblems: pageProblems.length, skippedRows: unparsed.length };
fs.writeFileSync(path.join(root, `source-data/dualcheck-${P}-2027.json`), JSON.stringify({ checkedAt: new Date().toISOString(), summary, pageProblems: pageProblems.slice(0, 200), skipped: unparsed.slice(0, 100), issues }, null, 1));
console.log(JSON.stringify(summary));
if (pageProblems.length) console.log('版面问题示例：', JSON.stringify(pageProblems.slice(0, 4)));
const sample = Object.entries(issues).slice(0, 4); if (sample.length) console.log('标记示例：', JSON.stringify(sample, null, 0).slice(0, 1500));
