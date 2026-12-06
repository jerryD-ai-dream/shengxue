/**
 * 从 collect-requirements-gd.mjs 保存的广东省教育考试院查询系统详情页提取本科选科要求。
 * 两种互不相干的 HTML 解析方法逐校、逐行比对：
 *   A：去掉注释后用正则取 <tr>/<td>；
 *   B：逐字符扫描的状态机（自己处理注释、标签、实体）。
 * 详情页里有被注释掉的示例行，两种方法都必须排除。另核对序号连续、页面学校代码与清单一致。
 * 用法：node deploy/extract-requirements-gd.mjs [--level 本科]
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = root + 'source-data/raw-requirements/GD/';
const level = process.argv.includes('--level') ? process.argv[process.argv.indexOf('--level') + 1] : '本科';
const decode = s => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (_, e) =>
  e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'nbsp' ? ' ' : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const clean = s => decode(s).replace(/\s+/g, ' ').trim();

function tableA(html) {
  const body = html.replace(/<!--[\s\S]*?-->/g, '');
  const start = body.indexOf('class="aa-table"');
  if (start < 0) return [];
  const table = body.slice(start, body.indexOf('</table>', start));
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => [...m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(t => clean(t[1].replace(/<[^>]+>/g, ''))));
}

function tableB(html) {
  const rows = []; let i = 0, inTable = false, row = null, cell = null;
  const anchor = html.indexOf('aa-table');
  while (i < html.length) {
    if (html.startsWith('<!--', i)) { const e = html.indexOf('-->', i + 4); i = e < 0 ? html.length : e + 3; continue; }
    if (html[i] === '<') {
      const e = html.indexOf('>', i); const tag = html.slice(i + 1, e).trim().toLowerCase(); i = e + 1;
      const name = tag.replace(/^\//, '').split(/[\s/]/)[0];
      const closing = tag.startsWith('/');
      if (name === 'table' && !closing && i > anchor && anchor >= 0 && !inTable) inTable = true;
      else if (name === 'table' && closing && inTable) break;
      else if (inTable && name === 'tr') { if (closing) { if (row) rows.push(row); row = null; } else row = []; }
      else if (inTable && name === 'td') { if (closing) { if (row && cell !== null) row.push(clean(cell)); cell = null; } else cell = ''; }
      continue;
    }
    const next = html.indexOf('<', i); const text = html.slice(i, next < 0 ? html.length : next);
    if (cell !== null) cell += text;
    i = next < 0 ? html.length : next;
  }
  return rows;
}

const SUBJECT = { 物理: '物理', 化学: '化学', 生物: '生物', 生物学: '生物', 思想政治: '政治', 政治: '政治', 历史: '历史', 地理: '地理' };
function parse(first, second) {
  const errors = [], subjects = [];
  if (first === '仅物理') subjects.push('物理'); else if (first === '仅历史') subjects.push('历史'); else if (first !== '物理或历史均可') errors.push('首选科目写法无法识别：' + first);
  const m = second.match(/^(?:不提科目要求|([^()（）]+)\((\d)门科目考生(?:均须|必须)选考方可报考\))$/);
  if (!m) errors.push('再选科目写法无法识别：' + second);
  else if (m[1]) {
    const names = m[1].split(/[,，、]/).map(s => s.trim()), mapped = names.map(s => SUBJECT[s]);
    if (mapped.some(s => !s)) errors.push('含无法识别的科目：' + names.join(','));
    else if (mapped.length !== Number(m[2])) errors.push(`再选科目数与“${m[2]}门”不一致`);
    else subjects.push(...mapped);
  }
  // 个别页面首选、再选写了同一科目（如“仅历史”+“历史,化学”），科目集合去重；原文照录在 originalRequirement 里。
  const unique = [...new Set(subjects)];
  return { errors, operator: unique.length ? 'all' : 'unrestricted', subjects: unique };
}

const { schools } = JSON.parse(fs.readFileSync(dir + 'schools.json', 'utf8'));
const today = new Date().toISOString().slice(0, 10);
const records = [], issues = {}, schoolProblems = [], skipped = {};
let pagesCompared = 0, rowsCompared = 0, parserDisagreements = 0;
const fileHashes = crypto.createHash('sha256');
for (const s of schools.sort((a, b) => a.yxdm.localeCompare(b.yxdm))) {
  const file = dir + 'html/' + s.yxdm + '.html';
  if (!fs.existsSync(file)) { schoolProblems.push(`${s.yxdm} ${s.yxmc}：详情页未保存`); continue; }
  const html = fs.readFileSync(file, 'utf8');
  fileHashes.update(s.yxdm + ':' + crypto.createHash('sha256').update(html).digest('hex') + '\n');
  const pageCode = (html.match(/学校代码：<span>([^<]*)<\/span>/) || [])[1];
  const pageName = (html.match(/学校名称：<span>([^<]*)<\/span>/) || [])[1];
  if (pageCode !== s.yxdm || clean(pageName || '') !== s.yxmc) schoolProblems.push(`${s.yxdm}：页面上的学校代码/名称（${pageCode} ${pageName}）与清单不一致`);
  const a = tableA(html), b = tableB(html);
  pagesCompared++; rowsCompared += a.length;
  const same = JSON.stringify(a) === JSON.stringify(b);
  if (!same) { parserDisagreements++; schoolProblems.push(`${s.yxdm}：两种解析结果不一致（A ${a.length} 行，B ${b.length} 行）`); }
  a.forEach((cells, i) => {
    const [seq, lv, name, first, second, , direction] = cells;
    if (lv !== level) { skipped[lv || '（空）'] = (skipped[lv || '（空）'] || 0) + 1; return; }
    const id = `GD-2027-${s.yxdm}-${seq}`;
    const p = parse(first, second);
    const problems = [...p.errors];
    if (!same) problems.push('该校两种 HTML 解析结果不一致');
    if (Number(seq) !== i + 1) problems.push(`序号不连续（第 ${i + 1} 行写作 ${seq}）`);
    if (cells.length !== 7) problems.push(`列数为 ${cells.length}，应为 7`);
    if (!name) problems.push('专业名称为空');
    if (problems.length) issues[id] = problems;
    const progName = direction ? `${name}（${direction}）` : name;
    records.push({
      id, province: 'GD', year: 2027, batch: '普通类本科（2027年起选考要求）', subjectTrack: '3+1+2',
      institution: { code: s.yxdm, name: s.yxmc, area: s.ssmc }, program: { code: '', name: progName, direction: direction || '' },
      operator: p.operator, subjects: p.subjects, originalRequirement: `首选科目：${first}；再选科目：${second}`,
      source: {
        url: `https://www.eeagd.edu.cn/xkcx2027/xxdetail.jsp?yxdm=${s.yxdm}`, notice: 'https://eea.gd.gov.cn/ptgk/content/post_4674226.html',
        publisher: '广东省教育考试院', title: '2027年起拟在粤招生普通高校的本专科专业选考科目要求（3+1+2模式）', publishedAt: '2025-02-28',
        locator: `广东省教育考试院选科查询系统，院校代码${s.yxdm}详情页第${seq}行`, checkedAt: today, status: 'machine_checked', sourceRow: Number(seq),
      },
    });
  });
}
// 同一院校、同一专业名称出现多次：要求相同的保留第一条，不同的全部标记。
const groups = new Map();
for (const r of records) { const k = r.institution.code + '|' + r.program.name; (groups.get(k) || groups.set(k, []).get(k)).push(r); }
for (const list of groups.values()) {
  if (list.length < 2) continue;
  const same = list.every(r => r.originalRequirement === list[0].originalRequirement);
  list.slice(same ? 1 : 0).forEach(r => (issues[r.id] ||= []).push(same ? `与 ${list[0].id} 重复` : `同一专业名称有 ${list.length} 条不同要求，需人工核对`));
}
const meta = {
  recordType: 'program_requirement', provinceCode: 'GD', year: 2027, scope: `适用于2027年起在广东参加普通高考的考生；${level}`,
  sourceFile: 'raw-requirements/GD/html/*.html（广东省教育考试院查询系统逐校详情页）', sourcePagesSha256: fileHashes.digest('hex'),
  schools: schools.length, recordCount: records.length, skippedLevels: skipped, extractedAt: new Date().toISOString(),
  verificationStatus: 'machine_checked', extraction: 'deploy/extract-requirements-gd.mjs（正则 + 逐字符状态机双方法比对）',
  limitations: ['广东未发布整表附件，数据取自广东省教育考试院官方查询系统逐校详情页，原页已存档。', '查询系统不提供专业代码，按院校代码与专业名称定位。', '实际招生专业和计划以当年招生计划为准；不含计划、校区、学费、体检、单科、语种等。'],
};
fs.writeFileSync(root + 'source-data/requirements_GD_2027_bachelor.json', JSON.stringify({ meta, records }, null, 2));
const summary = { checkedAt: new Date().toISOString(), schools: schools.length, pagesCompared, rowsCompared, parserDisagreements, schoolProblems: schoolProblems.length, records: records.length, flagged: Object.keys(issues).length };
fs.writeFileSync(root + 'source-data/dualcheck-GD-2027.json', JSON.stringify({ ...summary, schoolProblemList: schoolProblems, issues }, null, 1));
console.log(JSON.stringify(summary), '\n跳过层次', skipped);
if (schoolProblems.length) console.log(schoolProblems.slice(0, 10).join('\n'));
