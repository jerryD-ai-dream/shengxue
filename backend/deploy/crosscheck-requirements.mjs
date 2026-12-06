// 独立二次核对：重新读取官方 PDF，逐条检查记录里的院校名、专业名、选科原文是否出现在所标页码上，
// 并检查 operator/subjects 与原文措辞是否一致、是否有重复记录。
// 用法：node deploy/crosscheck-requirements.mjs <records.json> <official.pdf> <out.json>
// 需要 pdfjs-dist：在任意目录 npm install pdfjs-dist@4，然后设置
// PDFJS_MODULE=<该目录>/node_modules/pdfjs-dist/legacy/build/pdf.mjs
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [, , recordsPath, pdfPath, outPath] = process.argv;
const pdfjs = await import(pathToFileURL(process.env.PDFJS_MODULE).href);
const data = JSON.parse(fs.readFileSync(recordsPath, 'utf8'));
const norm = s => String(s || '').replace(/[\s　]/g, '').replace(/[（]/g, '(').replace(/[）]/g, ')');
const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), useSystemFonts: true, verbosity: 0 }).promise;
const byPage = new Map();
for (const r of data.records) { const p = r.source?.sourcePage; if (!byPage.has(p)) byPage.set(p, []); byPage.get(p).push(r); }
const SUBJECTS = ['物理', '化学', '生物', '历史', '地理', '政治', '技术'];
const issues = {};
const add = (id, msg) => { (issues[id] ||= []).push(msg); };
let checked = 0;
for (let page = 1; page <= pdf.numPages; page++) {
  const rows = byPage.get(page);
  if (!rows) continue;
  const items = (await (await pdf.getPage(page)).getTextContent()).items;
  const text = norm(items.map(x => x.str).join(''));
  for (const r of rows) {
    checked++;
    if (!text.includes(norm(r.institution?.name))) add(r.id, '院校名不在该页');
    if (!text.includes(norm(r.program?.name))) add(r.id, '专业名不在该页');
    if (!text.includes(norm(r.originalRequirement))) add(r.id, '选科原文不在该页');
  }
  if (page % 200 === 0) process.stderr.write(`page ${page}/${pdf.numPages}\n`);
}
const seen = new Map();
for (const r of data.records) {
  if (!r.source?.sourcePage) add(r.id, '缺少页码');
  const w = r.originalRequirement || '';
  const named = SUBJECTS.filter(s => w.includes(s) || (s === '政治' && w.includes('思想政治')));
  if (r.operator === 'unrestricted' && named.length) add(r.id, '标为不限但原文含科目');
  if (r.operator !== 'unrestricted' && named.join() !== [...new Set((r.subjects || []).map(s => s.replace('思想政治', '政治')))].filter(s => SUBJECTS.includes(s)).sort((a, b) => SUBJECTS.indexOf(a) - SUBJECTS.indexOf(b)).join()) add(r.id, '科目与原文不一致');
  const key = [r.institution?.code || r.institution?.name, r.program?.code || '', r.program?.name, w].join('|');
  if (seen.has(key)) add(r.id, '与 ' + seen.get(key) + ' 重复'); else seen.set(key, r.id);
}
const counts = {};
for (const list of Object.values(issues)) for (const m of list) { const k = m.startsWith('与 ') ? '重复记录' : m; counts[k] = (counts[k] || 0) + 1; }
const summary = { records: data.records.length, checkedOnPage: checked, pdfPages: pdf.numPages, flagged: Object.keys(issues).length, counts };
fs.writeFileSync(outPath, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify(summary, null, 1));
