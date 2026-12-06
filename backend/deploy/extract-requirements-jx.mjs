/**
 * 江西 2027 选科要求 PDF（本科）提取。版面：按“地域 → 院校”分组，没有院校代码、专业代码；
 * 地域名（如“北京”）在左栏居中，院校名在左栏左对齐，两者那一行右栏都是空的；专业行左栏是专业名称、右栏是要求（左对齐，x≈267）。
 * 全文没有折行的专业名（统计过：只有左栏的行 1,266 行 = 31 个地域 + 1,235 所院校，与官方公布的院校数一致）。
 *
 * 两种互相独立的读法，逐条比对：
 * 方法 A（几何分行）：按 y 坐标分行，行内按 x 分左右栏。
 * 方法 B（内容流分行）：按内容流顺序读字，x 往回跳（比上一个字靠左 20pt 以上）就算换行；不用 y 坐标。
 * 两种方法都按“右栏为空 = 标题行”判断地域或院校，记录序列逐条比较院校名、专业名、要求。
 *
 * 用法：node deploy/extract-requirements-jx.mjs → source-data/requirements_JX_2027_bachelor.json、dualcheck-JX-2027.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseStandardRequirement } from './requirement-table.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const P = 'JX';
const FILE = 'JX-2027-requirements.pdf';
const PDFJS = (process.env.PDFJS_PATH || (console.error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs'), process.exit(2)));
const pdfjs = await import(pathToFileURL(PDFJS).href);
const S = JSON.parse(fs.readFileSync(path.join(root, 'source-data/raw-requirements/sources.json'), 'utf8'))[P];
const REGIONS = new Set(['军队院校', '军校', '北京', '天津', '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江', '上海', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '广西', '海南', '重庆', '四川', '贵州', '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆', '香港', '澳门', '台湾']);
const REQ_X = 262, FOOT_Y = 25;
const IGNORE = t => /^2027年起拟在赣招生普通高校专业选考科目要求汇总表$|^（本科）$|^第\d+页(共\d+页)?$|^\d+$/.test(t);

const bytes = fs.readFileSync(path.join(root, 'source-data/raw-requirements', P, FILE));
const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
async function glyphs(page) {
  const out = [];
  (await (await pdf.getPage(page)).getTextContent()).items.forEach((it, i) => {
    const chars = [...it.str]; const w = (it.width || 0) / (chars.length || 1);
    chars.forEach((ch, k) => { if (ch.trim()) out.push({ page, i, k, t: ch, x: it.transform[4] + w * k, y: it.transform[5] }); });
  });
  return out.filter(g => g.y > FOOT_Y);
}
const txt = gs => gs.map(g => g.t).join('');
// 一行拆成左右两栏；要求认不出、而把专业名末尾一两个字挪过去就认得出时（长专业名压线），挪过去。
function split(lineGs) {
  let name = txt(lineGs.filter(g => g.x < REQ_X)), req = txt(lineGs.filter(g => g.x >= REQ_X));
  if (req && parseStandardRequirement(req).error) for (const k of [1, 2]) {
    if (name.length > k && !parseStandardRequirement(name.slice(-k) + req).error) { req = name.slice(-k) + req; name = name.slice(0, -k); break; }
  }
  return { name, req, all: txt(lineGs) };
}
// 把行序列变成记录：右栏为空的行是标题（地域或院校）。
function toRecords(lines) {
  const recs = []; let region = '', inst = '';
  for (const l of lines) {
    const s = split(l.gs);
    if (IGNORE(s.all)) continue;
    if (!s.req) { if (REGIONS.has(s.name)) region = s.name; else inst = s.name; continue; }
    if (!s.name) { recs.push({ page: l.page, region, inst, prog: '', req: s.req, odd: true }); continue; }
    recs.push({ page: l.page, region, inst, prog: s.name, req: s.req });
  }
  return recs;
}

const linesA = [], linesB = [];
for (let page = 1; page <= Math.min(pdf.numPages, Number(process.env.MAX_PAGES) || Infinity); page++) {
  const gs = await glyphs(page);
  // 方法 A：y 坐标相差 1.5pt 以内算同一行，行内按 x 排。
  const ls = [];
  for (const g of [...gs].sort((a, b) => b.y - a.y)) { let l = ls.find(l => Math.abs(l.y - g.y) < 1.5); if (!l) ls.push(l = { page, y: g.y, gs: [] }); l.gs.push(g); }
  for (const l of ls.sort((a, b) => b.y - a.y)) linesA.push({ page, gs: l.gs.sort((a, b) => a.x - b.x) });
  // 方法 B：内容流顺序，x 往回跳 20pt 以上就换行。
  let cur = null, prevX = -Infinity;
  for (const g of [...gs].sort((a, b) => a.i - b.i || a.k - b.k)) {
    if (!cur || g.x < prevX - 20) { cur = { page, gs: [] }; linesB.push(cur); }
    cur.gs.push(g); prevX = g.x;
  }
}
const A = toRecords(linesA), B = toRecords(linesB);

const checkedAt = new Date().toISOString().slice(0, 10);
const records = [], issues = {}; let agreed = 0; const perPage = {};
A.forEach((r, k) => {
  const n = (perPage[r.page] = (perPage[r.page] || 0) + 1);
  const id = `${P}-2027-p${r.page}-${n}`;
  const rule = parseStandardRequirement(r.req);
  records.push({
    id, province: P, year: 2027, batch: '普通类本科（2027年及以后选考要求）', subjectTrack: '3+1+2',
    institution: { code: '', name: r.inst, ...(r.region ? { region: r.region } : {}) },
    program: { code: '', name: r.prog },
    operator: rule.operator || 'unknown', subjects: rule.subjects || [], originalRequirement: r.req,
    source: {
      url: S.files[0].url, notice: S.notice, publisher: S.publisher, title: S.title, publishedAt: S.published,
      locator: `官方附件PDF第${r.page}页第${n}行，院校“${r.inst}”，专业“${r.prog}”`, checkedAt, status: 'machine_checked', sourcePage: r.page,
    },
  });
  if (rule.error) (issues[id] ||= []).push(rule.error);
  if (!r.inst || !r.prog) (issues[id] ||= []).push('院校名称或专业名称缺失');
  const b = B[k];
  if (b && b.inst === r.inst && b.prog === r.prog && b.req === r.req && b.page === r.page) agreed++;
  else (issues[id] ||= []).push(`两种读法不一致：几何分行=${r.inst}|${r.prog}|${r.req}；内容流=${b ? `${b.inst}|${b.prog}|${b.req}` : '（无）'}`);
});
const byKey = new Map();
for (const r of records) {
  const k = `${r.institution.name}|${r.program.name}`;
  if (!byKey.has(k)) { byKey.set(k, r); continue; }
  const f = byKey.get(k);
  if (f.originalRequirement === r.originalRequirement) (issues[r.id] ||= []).push(`与 ${f.id} 重复`);
  else { (issues[r.id] ||= []).push(`同一专业要求不一致（${f.id}）`); (issues[f.id] ||= []).push(`同一专业要求不一致（${r.id}）`); }
}
const institutions = new Set(records.map(r => r.institution.name)).size;
const meta = {
  recordType: 'program_requirement', provinceCode: P, year: 2027, scope: '适用于2027年及以后参加高考的考生；本科',
  sourceFiles: [{ file: FILE, sha256: createHash('sha256').update(bytes).digest('hex'), pages: pdf.numPages, url: S.files[0].url }],
  recordCount: records.length, institutions, extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked',
  extraction: 'deploy/extract-requirements-jx.mjs（几何分行 + 内容流分行双方法比对）',
  limitations: ['原表没有院校代码和专业代码，按院校名称、专业名称记录。', '机器从官方 PDF 附件逐行读取；每条保留页码和行序。', '本表不代表高校当年一定在本省招生，实际招生专业和计划以当年招生计划为准。'],
};
fs.writeFileSync(path.join(root, `source-data/requirements_${P}_2027_bachelor.json`), JSON.stringify({ meta, records }, null, 1));
const summary = { province: P, records: records.length, institutions, methodB: B.length, bothMethodsAgree: agreed, flagged: Object.keys(issues).length };
fs.writeFileSync(path.join(root, `source-data/dualcheck-${P}-2027.json`), JSON.stringify({ checkedAt: new Date().toISOString(), summary, issues }, null, 1));
console.log(JSON.stringify(summary));
const sample = Object.entries(issues).slice(0, 4); if (sample.length) console.log('标记示例：', JSON.stringify(sample).slice(0, 1500));
