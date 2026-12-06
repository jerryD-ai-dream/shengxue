/**
 * 甘肃 2027 选科要求 PDF（本科层次）提取。甘肃的版面和其他省不同：没有院校代码、专业代码，
 * 按“地域 → 院校”分组，每所院校先有一行居中的院校名（地域变化时上面再多一行居中的地域名，如“军校”“北京”），
 * 下面是两列小表“专业名称 | 专业选考科目要求”，跨页续排时不重复院校名和表头。
 *
 * 两种互相独立的读法，逐条比对：
 * 方法 A（几何分行）：按 y 坐标分行；起点 x≥150 的行是居中标题（地域名或院校名），其余行 x<330 的字是专业名称、x≥330 的字是要求。
 * 方法 B（内容流 + 文字规则）：整段本科部分按内容流顺序拼成一串，以表头“专业名称专业选考科目要求”切成各院校段；
 *   段内按“专业名 + 标准要求写法”的文字规则逐条切分，切不完的尾巴就是下一所院校的标题。不用 x 坐标分栏。
 *   标题里地域名和院校名的分开要用到行（y），这是方法 B 唯一用坐标的地方。
 * 两种方法的记录序列逐条比较院校名、专业名、要求；不一致的加标记，不参与批量启用。
 *
 * 用法：node deploy/extract-requirements-gs.mjs  → source-data/requirements_GS_2027_bachelor.json、dualcheck-GS-2027.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseStandardRequirement } from './requirement-table.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const P = 'GS';
const FILE = 'GS-2027-requirements.pdf';
const PDFJS = (process.env.PDFJS_PATH || (console.error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs'), process.exit(2)));
const pdfjs = await import(pathToFileURL(PDFJS).href);
const S = JSON.parse(fs.readFileSync(path.join(root, 'source-data/raw-requirements/sources.json'), 'utf8'))[P];
const REGIONS = new Set(['军校', '军队院校', '北京', '天津', '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江', '上海', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '广西', '海南', '重庆', '四川', '贵州', '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆', '香港', '澳门', '台湾']);
const HEADER = '专业名称专业选考科目要求';
const TITLE = /2027年甘肃省普通高等学校招生院校专业选考科目要求-本科层次/g;
const FOOTER = /第\d+页共\d+页/g;
const NAME_X = 150, REQ_X = 330, FOOT_Y = 25;
const SUBJ = '(?:物理|化学|生物学|生物|思想政治|政治|历史|地理)';
const REQ = new RegExp(`不提科目要求|${SUBJ}(?:,${SUBJ})*\\(\\d门科目考生(?:均须|必须)选考方可报考\\)`, 'y');

const bytes = fs.readFileSync(path.join(root, 'source-data/raw-requirements', P, FILE));
const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;

// 每个文字块拆成单字（甘肃本身就是逐字输出，这里只是保险）。
async function glyphs(page) {
  const items = (await (await pdf.getPage(page)).getTextContent()).items;
  const out = [];
  items.forEach((it, i) => {
    const chars = [...it.str]; const w = (it.width || 0) / (chars.length || 1);
    chars.forEach((ch, k) => { if (ch.trim()) out.push({ page, i, k, t: ch, x: it.transform[4] + w * k, y: it.transform[5] }); });
  });
  return out;
}
const lineOf = (gs, tol = 1.5) => {
  const ls = [];
  for (const g of [...gs].sort((a, b) => b.y - a.y)) { let l = ls.find(l => Math.abs(l.y - g.y) < tol); if (!l) ls.push(l = { y: g.y, gs: [] }); l.gs.push(g); }
  return ls.sort((a, b) => b.y - a.y).map(l => ({ y: l.y, gs: l.gs.sort((a, b) => a.x - b.x) }));
};
const text = gs => gs.map(g => g.t).join('');

// 本科部分的页码范围：从“（本科层次）”封面页之后，到“（高职(专科)层次）”封面页之前。
let first = 0, last = pdf.numPages;
for (let p = 1; p <= pdf.numPages; p++) {
  const t = text(await glyphs(p));
  if (!first && /选考科目要求（本科层次）$/.test(t)) first = p + 1;
  if (first && /选考科目要求（高职\(专科\)层次）$/.test(t)) { last = p - 1; break; }
}
if (!first) throw new Error('找不到本科层次封面页');
const MAX = Number(process.env.MAX_PAGES) || Infinity;
last = Math.min(last, first + MAX - 1);

// ---------- 方法 A ----------
const A = []; const oddLines = [];
let region = '', inst = '';
const allGlyphs = [];
for (let page = first; page <= last; page++) {
  const gs = await glyphs(page); allGlyphs.push(...gs);
  let n = 0;
  for (const l of lineOf(gs.filter(g => g.y > FOOT_Y))) {
    const t = text(l.gs);
    if (t === HEADER || /选考科目要求-本科层次$/.test(t)) continue;
    if (l.gs[0].x >= NAME_X) { if (REGIONS.has(t)) region = t; else inst = t; continue; }
    let name = text(l.gs.filter(g => g.x < REQ_X)), req = text(l.gs.filter(g => g.x >= REQ_X));
    if (!name || !req) { oddLines.push({ page, y: l.y, text: t }); continue; }
    // 要求一栏居中排版，三门科目的长要求（如“思想政治,历史,地理(3门…)”）首字会落到 x<330：
    // 要求认不出、而把专业名末尾一两个字挪过去就是标准写法时，这一两个字属于要求。
    if (parseStandardRequirement(req).error) for (const k of [1, 2]) {
      if (name.length > k && !parseStandardRequirement(name.slice(-k) + req).error) { req = name.slice(-k) + req; name = name.slice(0, -k); break; }
    }
    A.push({ page, n: ++n, region, inst, prog: name, req });
  }
}

// ---------- 方法 B ----------
// 去掉页脚和每页标题后按内容流顺序拼接；记下每个字在串里的位置，以便取回它的行（只用于拆分地域名）。
const stream = allGlyphs.filter(g => true).sort((a, b) => a.page - b.page || a.i - b.i || a.k - b.k);
let s = stream.map(g => g.t).join('');
const keep = new Array(s.length).fill(true);
for (const rx of [TITLE, FOOTER]) for (const m of s.matchAll(rx)) for (let j = m.index; j < m.index + m[0].length; j++) keep[j] = false;
const G = stream.filter((g, j) => keep[j]); s = G.map(g => g.t).join('');
const B = []; let bRegion = '', bInst = ''; const leftovers = [];
const parts = []; { let from = 0, at; while ((at = s.indexOf(HEADER, from)) >= 0) { parts.push([from, at]); from = at + HEADER.length; } parts.push([from, s.length]); }
// 标题串：按行拆开，单独成行且是地域名的是地域，其余是院校名。
const setHeading = (a, b) => {
  const ls = lineOf(G.slice(a, b), 1.5).map(l => text(l.gs.sort((x, y) => x.i - y.i || x.k - y.k)));
  for (const t of ls) { if (REGIONS.has(t)) bRegion = t; else bInst = t; }
};
parts.forEach(([a, b], idx) => {
  if (idx === 0) { setHeading(a, b); return; }
  // 段内：反复匹配“最短的专业名 + 标准要求”。
  let pos = a;
  while (pos < b) {
    let found = false;
    for (let e = pos + 1; e < b; e++) {
      REQ.lastIndex = e; const m = REQ.exec(s);
      if (m && e + m[0].length <= b) { B.push({ inst: bInst, region: bRegion, prog: s.slice(pos, e), req: m[0] }); pos = e + m[0].length; found = true; break; }
    }
    if (!found) break;
  }
  if (pos < b) { if (idx === parts.length - 1) leftovers.push(s.slice(pos, b).slice(0, 80)); else setHeading(pos, b); }
});

// ---------- 比对、组装 ----------
const checkedAt = new Date().toISOString().slice(0, 10);
const records = [], issues = {};
let agreed = 0;
A.forEach((r, k) => {
  const id = `${P}-2027-p${r.page}-${r.n}`;
  const rule = parseStandardRequirement(r.req);
  records.push({
    id, province: P, year: 2027, batch: '普通类本科（2027年及以后选考要求）', subjectTrack: '3+1+2',
    institution: { code: '', name: r.inst, ...(r.region ? { region: r.region } : {}) },
    program: { code: '', name: r.prog },
    operator: rule.operator || 'unknown', subjects: rule.subjects || [], originalRequirement: r.req,
    source: {
      url: S.files[0].url, notice: S.notice, publisher: S.publisher, title: S.title, publishedAt: S.published,
      locator: `官方附件PDF第${r.page}页第${r.n}行，院校“${r.inst}”，专业“${r.prog}”`, checkedAt, status: 'machine_checked', sourcePage: r.page,
    },
  });
  if (rule.error) (issues[id] ||= []).push(rule.error);
  if (!r.inst || !r.prog) (issues[id] ||= []).push('院校名称或专业名称缺失');
  const b = B[k];
  if (b && b.inst === r.inst && b.prog === r.prog && b.req === r.req) agreed++;
  else (issues[id] ||= []).push(`两种读法不一致：几何分行=${r.inst}|${r.prog}|${r.req}；内容流=${b ? `${b.inst}|${b.prog}|${b.req}` : '（无）'}`);
});
// 表里没有代码，重复与冲突按“院校名 + 专业名”判断。
const byKey = new Map();
for (const r of records) {
  const k = `${r.institution.name}|${r.program.name}`;
  if (!byKey.has(k)) { byKey.set(k, r); continue; }
  const f = byKey.get(k);
  if (f.originalRequirement === r.originalRequirement) (issues[r.id] ||= []).push(`与 ${f.id} 重复`);
  else { (issues[r.id] ||= []).push(`同一专业要求不一致（${f.id}）`); (issues[f.id] ||= []).push(`同一专业要求不一致（${r.id}）`); }
}

const meta = {
  recordType: 'program_requirement', provinceCode: P, year: 2027, scope: '适用于2027年及以后参加高考的考生；本科层次',
  sourceFiles: [{ file: FILE, sha256: createHash('sha256').update(bytes).digest('hex'), pages: pdf.numPages, bachelorPages: [first, last], url: S.files[0].url, fetchedFrom: S.files[0].fetchedFrom }],
  recordCount: records.length, extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked',
  extraction: 'deploy/extract-requirements-gs.mjs（几何分行 + 内容流文字规则双方法比对）',
  limitations: ['原表没有院校代码和专业代码，按院校名称、专业名称记录。', '机器从官方 PDF 附件逐行读取；每条保留页码和行序。', '本表不代表高校当年一定在本省招生，实际招生专业和计划以当年招生计划为准。'],
};
fs.writeFileSync(path.join(root, `source-data/requirements_${P}_2027_bachelor.json`), JSON.stringify({ meta, records }, null, 1));
const summary = { province: P, bachelorPages: [first, last], records: records.length, methodB: B.length, bothMethodsAgree: agreed, flagged: Object.keys(issues).length, oddLines: oddLines.length, leftovers: leftovers.length };
fs.writeFileSync(path.join(root, `source-data/dualcheck-${P}-2027.json`), JSON.stringify({ checkedAt: new Date().toISOString(), summary, oddLines: oddLines.slice(0, 100), leftovers, issues }, null, 1));
console.log(JSON.stringify(summary));
if (oddLines.length) console.log('只有一栏的行：', JSON.stringify(oddLines.slice(0, 5)));
const sample = Object.entries(issues).slice(0, 4); if (sample.length) console.log('标记示例：', JSON.stringify(sample).slice(0, 1500));
