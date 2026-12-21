/**
 * 从上海市教育考试院公布的《2027年普通高校本科专业选考科目要求》全国汇总 PDF 提取逐专业选考要求，
 * 给本省没有公布分专业清单的省份（四川、贵州、山西、宁夏、云南、青海）使用；上海用的就是这份本市文件。
 *
 * 来源说明：上海市教育考试院 2025-02-21《关于公布2027年普通高校本科专业选考科目要求的通知》写明，
 * 高校报送的要求“适用于2027年及以后全国各省（区、市）参加高考的考生”，附件按上海、外省市、军队院校列出全部本科专业。
 * 这不是四川省自己的文件，表里也有不在四川招生的学校和专业；页面和报告里都会写明来源。
 *
 * 原表的“科目要求”一栏是简写：物=物理，化=化学，生=生物，政=思想政治，史=历史，地=地理；“物和化”表示两门都须选考；“不限”表示不提要求。
 *
 * 两种互相独立的读法，逐行比对：
 * 方法 A（几何分带）：以“科目要求”一栏的每一行为锚点，锚点上方 3.5pt 到下方 13.5pt 之间的字归这一行（折行的院校名第二行在下方约 12pt），
 *   各栏按字的 x 坐标归位，栏内按先上后下、先左后右拼字。只用坐标，不用 PDF 内容流的顺序。
 * 方法 B（内容流顺序）：按 PDF 内容流里字出现的先后，栏位变化即换格，按“省份→院校→代码→专业→要求”五格一组成行。只用顺序和栏位，不用 y 坐标。
 * 两种方法逐行（页内同一序号）比较五个字段；不一致的行加标记，不参与批量启用。
 *
 * 用法：node deploy/extract-requirements-national.mjs <pdf> --province SC --out source-data/requirements_SC_2027_bachelor.json
 *        --checks source-data/parsecheck-SC-2027.json  [PDFJS_PATH=…/pdf.mjs]
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : '');
const pdfPath = args[0], P = opt('--province'), outPath = opt('--out'), checksPath = opt('--checks');
if (!pdfPath || !P || !outPath || !checksPath) {
  console.error('用法：node deploy/extract-requirements-national.mjs <pdf> --province SC --out <records.json> --checks <checks.json>');
  process.exit(1);
}
const PDFJS = (process.env.PDFJS_PATH || (console.error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs'), process.exit(2)));
const pdfjs = await import(pathToFileURL(PDFJS).href);
const bytes = fs.readFileSync(pdfPath);
const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;

const SOURCE = {
  url: 'https://www.shmeea.edu.cn/download/20250221/1.pdf',
  notice: 'https://www.shmeea.edu.cn/page/08000/20250221/19115.html',
  publisher: '上海市教育考试院',
  title: '2027年普通高校本科专业选考科目要求（全国汇总，适用于2027年及以后全国各省（区、市）考生）',
  publishedAt: '2025-02-21',
};
const NAMES = { SC: '四川', GZ: '贵州', SX: '山西', SH: '上海', NX: '宁夏', YN: '云南', QH: '青海' };
// 上海：这份表就是上海市教育考试院自己公布的，选科方式是“3+3”（六选三）；其余省份是 3+1+2，表不是本省文件。
const OWN = P === 'SH';
const TRACK = P === 'SH' ? '3+3' : '3+1+2';
const COLS = ['prov', 'inst', 'code', 'prog', 'req'];
const colOfX = x => (x < 70 ? 'prov' : x < 255 ? 'inst' : x < 303 ? 'code' : x < 508 ? 'prog' : 'req');
const ABBR = { 物: '物理', 化: '化学', 生: '生物', 政: '政治', 史: '历史', 地: '地理' };
const REQ = /^(?:不限|[物化生政史地](?:和[物化生政史地])*)$/;

function parseReq(raw) {
  if (!REQ.test(raw)) return null;
  if (raw === '不限') return { operator: 'unrestricted', subjects: [], originalRequirement: '不限（不提科目要求）' };
  const subjects = [...new Set(raw.split('和').map(a => ABBR[a]))];
  const text = subjects.length === 1 ? `${subjects[0]}须选考` : `${subjects.join('、')}${subjects.length}门均须选考`;
  return { operator: 'all', subjects, originalRequirement: `${text}（汇总表原文：${raw}）` };
}

function pageGlyphs(items) {
  const gs = items.map((it, i) => ({ i, t: it.str.trim(), x: it.transform[4], y: it.transform[5] })).filter(g => g.t);
  // 表头一行（“省份 … 科目要求”）及以上、页脚“第N页，共M页”都不要。
  const head = gs.find(g => g.t === '省' && gs.some(h => h.t === '份' && Math.abs(h.y - g.y) < 1 && h.x > g.x));
  const headerY = head ? head.y : Infinity;
  return gs.filter(g => g.y < headerY - 3 && g.y > 25).map(g => ({ ...g, col: colOfX(g.x) }));
}

function cellText(gs) {
  const lines = [];
  for (const g of [...gs].sort((a, b) => b.y - a.y)) { let l = lines.find(l => Math.abs(l.y - g.y) < 1.5); if (!l) lines.push(l = { y: g.y, gs: [] }); l.gs.push(g); }
  return lines.sort((a, b) => b.y - a.y).map(l => l.gs.sort((a, b) => a.x - b.x).map(g => g.t).join('')).join('');
}

function methodA(gs) {
  const reqLines = [];
  for (const g of gs.filter(g => g.col === 'req')) { let l = reqLines.find(l => Math.abs(l.y - g.y) < 1.5); if (!l) reqLines.push(l = { y: g.y }); }
  reqLines.sort((a, b) => b.y - a.y);
  const rows = reqLines.map(l => ({ y: l.y, cells: {} }));
  let orphans = 0, doubles = 0;
  for (const g of gs) {
    const hits = rows.filter(r => g.y <= r.y + 3.5 && g.y > r.y - 13.5);
    if (hits.length === 0) { orphans++; continue; }
    if (hits.length > 1) doubles++;
    (hits[0].cells[g.col] ||= []).push(g);
  }
  return { rows: rows.map(r => ({ y: r.y, ...Object.fromEntries(COLS.map(c => [c, cellText(r.cells[c] || [])])) })), orphans, doubles };
}

function methodB(gs) {
  const runs = [];
  for (const g of [...gs].sort((a, b) => a.i - b.i)) {
    const last = runs[runs.length - 1];
    if (last && last.col === g.col) last.t += g.t; else runs.push({ col: g.col, t: g.t });
  }
  const rows = []; let cur = null, broken = 0;
  for (const r of runs) {
    const idx = COLS.indexOf(r.col);
    if (idx === 0) { if (cur) { broken++; } cur = { prov: r.t }; continue; }
    if (!cur || COLS.indexOf(Object.keys(cur).pop()) !== idx - 1) { broken++; cur = null; continue; }
    cur[r.col] = r.t;
    if (r.col === 'req') { rows.push(cur); cur = null; }
  }
  if (cur) broken++;
  return { rows, broken };
}

const records = [], issues = {}, unparsed = [], pageProblems = [];
let agreed = 0;
const checkedAt = new Date().toISOString().slice(0, 10);
for (let page = 1; page <= pdf.numPages; page++) {
  const gs = pageGlyphs((await (await pdf.getPage(page)).getTextContent()).items);
  const A = methodA(gs), B = methodB(gs);
  if (A.orphans || A.doubles || B.broken || A.rows.length !== B.rows.length) pageProblems.push({ page, aRows: A.rows.length, bRows: B.rows.length, orphans: A.orphans, doubles: A.doubles, bBroken: B.broken });
  A.rows.forEach((row, n) => {
    const rule = parseReq(row.req);
    if (!row.prov || !row.inst || !row.prog || !row.code || !rule) { unparsed.push({ page, n: n + 1, ...row }); return; }
    const id = `${P}-2027-p${page}-${n + 1}`;
    records.push({
      id, province: P, year: 2027, batch: '普通类本科（2027年及以后选考要求）', subjectTrack: TRACK,
      institution: { name: row.inst, province: row.prov }, program: { code: row.code, name: row.prog },
      operator: rule.operator, subjects: rule.subjects, originalRequirement: rule.originalRequirement, rawRequirement: row.req,
      source: { ...SOURCE, locator: `全国汇总PDF第${page}页第${n + 1}行，院校${row.inst}，专业代码${row.code}`, checkedAt, status: 'machine_checked', sourcePage: page },
    });
    const b = B.rows[n];
    if (b && COLS.every(c => b[c] === row[c])) agreed++;
    else (issues[id] ||= []).push(`两种读法不一致：几何分带=${COLS.map(c => row[c]).join('|')}；内容流=${b ? COLS.map(c => b[c]).join('|') : '（无）'}`);
  });
  if (page % 100 === 0) process.stderr.write(`page ${page}/${pdf.numPages}\n`);
}

const byKey = new Map();
for (const r of records) {
  const k = `${r.institution.name}|${r.program.code}|${r.program.name}`;
  if (!byKey.has(k)) { byKey.set(k, r); continue; }
  const first = byKey.get(k);
  if (first.rawRequirement === r.rawRequirement) (issues[r.id] ||= []).push(`重复行（与 ${first.id} 相同）`);
  else { (issues[r.id] ||= []).push(`同一专业要求不一致（${first.id}=${first.rawRequirement}）`); (issues[first.id] ||= []).push(`同一专业要求不一致（${r.id}=${r.rawRequirement}）`); }
}

const meta = {
  recordType: 'program_requirement', provinceCode: P, year: 2027,
  scope: OWN ? '适用于2027年及以后参加高考的考生；本科。来源是上海市教育考试院公布的全国汇总表（上海本市的文件，含上海、外省市和军队院校）；表中的学校和专业不一定在上海招生。'
    : `适用于2027年及以后参加高考的考生；本科。来源是全国汇总表，不是${NAMES[P] || P}本省公布的清单；表中的学校和专业不一定在${NAMES[P] || P}招生。`,
  sourceFile: 'SH-national-2027-requirements.pdf', sourceSha256: createHash('sha256').update(bytes).digest('hex'), sourcePages: pdf.numPages,
  recordCount: records.length, extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked',
  extraction: 'deploy/extract-requirements-national.mjs（几何分带 + 内容流顺序双方法比对）',
  limitations: [
    OWN ? '来源是上海市教育考试院公布的全国汇总表（写明适用于2027年及以后全国各省考生），是上海本市的官方文件。'
      : `来源是上海市教育考试院公布的全国汇总表（写明适用于2027年及以后全国各省考生），不是${NAMES[P] || P}省教育考试院的文件。`,
    `本表不代表高校当年一定在${NAMES[P] || P}招生，实际招生专业和计划以当年${NAMES[P] || P}招生计划为准。`,
    '原表科目为简写（物、化、生、政、史、地），已展开为全称并保留原文。',
    '本表不含计划、校区、学费、体检、单科、语种、特殊类型资格或录取结果。',
  ],
};
fs.writeFileSync(outPath, JSON.stringify({ meta, records }, null, 1));
const summary = { pdfPages: pdf.numPages, records: records.length, bothMethodsAgree: agreed, flagged: Object.keys(issues).length, unparsedRows: unparsed.length, pagesWithLayoutProblems: pageProblems.length };
fs.writeFileSync(checksPath, JSON.stringify({ summary, pageProblems, unparsed: unparsed.slice(0, 200), issues }, null, 1));
console.log(JSON.stringify(summary, null, 1));
if (pageProblems.length) console.log('版面问题示例：', JSON.stringify(pageProblems.slice(0, 5)));
if (unparsed.length) console.log('未能解析的行示例：', JSON.stringify(unparsed.slice(0, 5), null, 1));
