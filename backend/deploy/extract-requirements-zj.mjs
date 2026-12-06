/**
 * 重新提取浙江《2027年及以后普通高校招生专业选考科目要求》本科部分，用两种互相独立的方法，逐行比对。
 *
 * 为什么重提：原提取脚本把 x≥400 当作专业列，但浙江 PDF 的专业名居中排版，长名称从 x≈396 开始，
 * “本科”和专业名被拼在一起后没通过“层次=本科”判断，被悄悄丢掉（约 7,500 行，多是“计算机科学与技术”这类长名称）；
 * 折行的院校名也只取到一半（如“外国语学院中瑞酒店管理学院”）。
 *
 * 方法 A（锚点分带）：以每行“本科”为锚点，相邻锚点中线为界切行，各列按文字中心归位；选科要求一栏先拼折行再归到最近锚点。
 * 方法 B（同线分组）：按同一水平线 ±2pt 分组（原脚本思路，修正了列边界），只认单行完整的记录。
 * 输出方法 A 的完整结果；A、B 不一致或 B 没认出的行加标记，审核时重点看，也不参与批量通过。
 *
 * 用法：PDFJS_MODULE=<…/pdf.mjs> node deploy/extract-requirements-zj.mjs <official.pdf> <out-records.json> <out-checks.json>
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const [, , pdfPath, outRecords, outChecks] = process.argv;
if (!pdfPath || !outRecords || !outChecks || !process.env.PDFJS_MODULE) {
  console.error('用法：PDFJS_MODULE=… node deploy/extract-requirements-zj.mjs <official.pdf> <out-records.json> <out-checks.json>');
  process.exit(1);
}
const pdfjs = await import(pathToFileURL(process.env.PDFJS_MODULE).href);
const bytes = fs.readFileSync(pdfPath);
const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;

const norm = s => String(s || '').replace(/[\s　]/g, '').replace(/（/g, '(').replace(/）/g, ')').replace(/，/g, ',');
// PDF 的一个文字块常常横跨两栏（如“北京北京第”= 地区“北京”+ 院校“北京第…”），所以按“字”的位置归栏：
// 把文字块按字宽拆开（汉字 1 份、字母数字标点 0.5 份），连续落在同一栏的字合成一个子块。
// 选科要求是长句、居中排版、起点可能在 x≈518，整块含“不提科目要求/门科目考生”的直接归入选科要求栏。
const colOfX = x => x < 128 ? 'region' : x < 290 ? 'inst' : x < 333 ? 'level' : x < 535 ? 'prog' : 'req';
const isReqText = t => /不提科目要求|门科目考生/.test(t);
function splitColumns(raw) {
  const out = [];
  for (const it of raw) {
    if (isReqText(it.t) && it.x >= 480) { out.push({ ...it, col: 'req' }); continue; }
    const chars = [...it.t], units = chars.map(c => /[㐀-鿿＀-￯]/.test(c) ? 1 : 0.5), total = units.reduce((s, u) => s + u, 0) || 1;
    let pos = it.x, run = null;
    chars.forEach((ch, i) => {
      const w = it.w * units[i] / total, col = colOfX(pos + w / 2);
      if (!run || run.col !== col) { if (run) out.push(run); run = { t: '', x: pos, w: 0, y: it.y, col }; }
      run.t += ch; run.w += w; pos += w;
    });
    if (run) out.push(run);
  }
  return out;
}
const column = it => it.col;
const ignore = it => it.t === '浙江省教育考试院' || /^第\d+页$/.test(norm(it.t));
const SUBJECTS = { 物理: '物理', 化学: '化学', 生物: '生物', 历史: '历史', 地理: '地理', 思想政治: '政治', 政治: '政治', 技术: '技术' };
function parseRule(text) {
  if (text === '不提科目要求') return { operator: 'unrestricted', subjects: [] };
  const subjects = [...new Set(Object.keys(SUBJECTS).filter(s => text.includes(s)).map(s => SUBJECTS[s]))];
  if (!subjects.length) return null;
  if (/均须选考方可报考|必须选考方可报考/.test(text)) return { operator: 'all', subjects };
  if (/选考其中[一1]门即可报考/.test(text)) return { operator: 'any', subjects };
  return null;
}

// 层次一栏只可能是“本科 / 专科 / 高职(专科)”。先把同一行层次栏的字拼起来再认，
// 前面多出来的字（长院校名最后一个字压线，如“…管理学院”的“院”）还给院校，后面多出来的还给专业。
const LEVEL = /^(.*?)(本科|高职\(专科\)?|专科\(高职\)?|专科|高职)(.*)$/;
function levelLines(items) {
  const lines = [];
  for (const it of items.filter(i => i.col === 'level')) { let l = lines.find(l => Math.abs(l.y - it.y) < 1.5); if (!l) lines.push(l = { y: it.y, parts: [] }); l.parts.push(it); }
  return lines.map(l => {
    const m = norm(l.parts.sort((a, b) => a.x - b.x).map(p => p.t).join('')).match(LEVEL);
    return m ? { y: l.y, t: m[2], prefix: m[1], suffix: m[3] } : null;
  }).filter(Boolean);
}

// 方法 A：锚点分带
function methodA(items) {
  // 本科、专科都当锚点（本科部分结束的那一页下面紧接专科行），最后只保留本科行。
  const anchors = levelLines(items).sort((a, b) => b.y - a.y);
  if (!anchors.length) return [];
  const headerItems = items.filter(i => i.y > anchors[0].y + 4);
  const headerBottom = headerItems.length ? Math.min(...headerItems.map(i => i.y)) : anchors[0].y + 12;
  const rows = anchors.map((a, i) => ({ y: a.y, top: i === 0 ? headerBottom - 0.5 : (anchors[i - 1].y + a.y) / 2, bottom: i === anchors.length - 1 ? -Infinity : (a.y + anchors[i + 1].y) / 2, cells: {} }));
  const reqLines = [];
  for (const it of items) {
    if (it.y > headerBottom - 0.5) continue;
    if (column(it) === 'req') { let l = reqLines.find(l => Math.abs(l.y - it.y) < 1.5); if (!l) reqLines.push(l = { y: it.y, parts: [] }); l.parts.push(it); continue; }
    if (column(it) === 'level') continue;
    const row = rows.find(r => it.y <= r.top && it.y > r.bottom);
    if (row) (row.cells[column(it)] ||= []).push(it);
  }
  reqLines.sort((a, b) => b.y - a.y);
  let open = null;
  const cells = [];
  for (const l of reqLines) {
    if (!open) open = { texts: [], ys: [] };
    open.texts.push(l.parts.sort((a, b) => a.x - b.x).map(p => p.t).join('')); open.ys.push(l.y);
    if (/[)）]$|要求$/.test(norm(open.texts.join('')))) { cells.push(open); open = null; }
  }
  if (open) cells.push(open);
  for (const c of cells) {
    const y = c.ys.reduce((s, v) => s + v, 0) / c.ys.length;
    let best = 0; anchors.forEach((a, i) => { if (Math.abs(a.y - y) < Math.abs(anchors[best].y - y)) best = i; });
    (rows[best].cells.req ||= []).push({ t: c.texts.join(''), x: 0, y });
  }
  return rows.map((r, i) => {
    const get = col => norm((r.cells[col] || []).sort((a, b) => b.y - a.y || a.x - b.x).map(i => i.t).join(''));
    const a = anchors[i];
    return { y: r.y, level: a.t, region: get('region'), inst: get('inst') + a.prefix, prog: a.suffix + get('prog'), req: get('req') };
  }).filter(row => row.level === '本科');
}

// 方法 B：同线分组（只认同一水平线上齐全的行）
function methodB(items) {
  const groups = [];
  for (const it of items) { let g = groups.find(g => Math.abs(g.y - it.y) < 2); if (!g) groups.push(g = { y: it.y, items: [] }); g.items.push(it); }
  const out = [];
  for (const g of groups) {
    const join = col => norm(g.items.filter(i => i.col === col).sort((a, b) => a.x - b.x).map(i => i.t).join(''));
    const m = join('level').match(LEVEL);
    if (!m || m[2] !== '本科') continue;
    out.push({ region: join('region'), inst: join('inst') + m[1], prog: m[3] + join('prog'), req: join('req') });
  }
  return out;
}

const records = [], issues = {}, unparsed = [];
let agreed = 0;
for (let page = 1; page <= pdf.numPages; page++) {
  const items = splitColumns((await (await pdf.getPage(page)).getTextContent()).items
    .map(i => ({ t: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width }))
    .filter(i => i.t && !ignore(i)));
  const a = methodA(items), b = methodB(items);
  const pool = new Map();
  for (const row of b) { const k = `${row.inst}|${row.prog}|${row.req}`; pool.set(k, (pool.get(k) || 0) + 1); }
  for (const row of a) {
    const rule = parseRule(row.req);
    if (!row.region || !row.inst || !row.prog || !rule) { unparsed.push({ page, ...row }); continue; }
    const id = `ZJ-2027-${page}-${Math.round(row.y * 100)}`;
    records.push({
      id, province: 'ZJ', year: 2027, batch: '普通类本科（2027及以后选考要求）', subjectTrack: '3+3（含技术）',
      institution: { name: row.inst, province: row.region }, program: { code: null, name: row.prog }, ...rule, originalRequirement: row.req,
      source: { url: 'https://www.zjzs.net/picture/0/202502202039.zip', publisher: '浙江省教育考试院', title: '2027年及以后普通高校招生专业选考科目要求（附件PDF本科部分）', locator: `PDF第${page}页，地区${row.region}，院校${row.inst}，专业（类）${row.prog}`, publishedAt: '2025-02-20', checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked', sourcePage: page },
    });
    const k = `${row.inst}|${row.prog}|${row.req}`;
    if (pool.get(k) > 0) { pool.set(k, pool.get(k) - 1); agreed++; }
    else (issues[id] ||= []).push('两种提取方法结果不一致（常见于折行的院校或专业名），请对照原文重点核对');
  }
  if (page % 500 === 0) process.stderr.write(`page ${page}/${pdf.numPages}\n`);
}
const seen = new Map();
for (const r of records) { const k = `${r.institution.name}|${r.program.name}|${r.originalRequirement}`; if (seen.has(k)) (issues[r.id] ||= []).push('与 ' + seen.get(k) + ' 重复'); else seen.set(k, r.id); }

const meta = {
  recordType: 'program_requirement', provinceCode: 'ZJ', year: 2027, scope: '适用于2027年及以后参加浙江普通高考的考生；本科部分',
  sourceFile: 'requirements_ZJ_2027.pdf', sourceArchive: 'requirements_ZJ_2027.zip', sourcePdfSha256: createHash('sha256').update(bytes).digest('hex'),
  sourcePages: pdf.numPages, recordCount: records.length, extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked',
  extraction: 'deploy/extract-requirements-zj.mjs（锚点分带 + 同线分组双方法比对）',
  limitations: ['机器从浙江省教育考试院发布压缩包内PDF提取，仅保留本科层次；每条保留PDF页码和学校/专业定位。', '本表不代表高校当年一定在浙江安排招生，实际招生专业（类）和人数以当年招生计划为准。', '本表不含计划、校区、体检、单科、语种、特殊类型资格或录取结果。'],
};
fs.writeFileSync(outRecords, JSON.stringify({ meta, records }, null, 1));
const summary = { pdfPages: pdf.numPages, records: records.length, bothMethodsAgree: agreed, flagged: Object.keys(issues).length, unparsedRows: unparsed.length };
fs.writeFileSync(outChecks, JSON.stringify({ summary, unparsed: unparsed.slice(0, 200), issues }, null, 1));
console.log(JSON.stringify(summary, null, 1));
if (unparsed.length) console.log('未能解析的行示例：', JSON.stringify(unparsed.slice(0, 5), null, 1));
