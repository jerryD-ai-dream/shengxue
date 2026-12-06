/**
 * 解析教育部 财政部 国家发展改革委《第二轮“双一流”建设高校及建设学科名单》（教研函〔2022〕1号附件1，PDF）。
 * 两种互相独立的读法，结果必须逐校逐学科一致：
 *  A. 内容流文字连成一串，按“学校：学科、学科”切分；学校名用 23 省选科要求清单里的院校名做后缀匹配认出来
 *     （学科串末尾直接接下一所学校名，中间没有分隔符）。
 *  B. 按文字坐标还原成行：顶格且含“：”的行是新学校，其余行接到上一所学校后面（跨行、跨页的学科名会被拆开）。
 * 另外核对规模：147 所建设高校；建设学科 433 个（不含北大、清华自主确定的），见下方 checks 的说明。
 * 用法：node deploy/extract-syl.mjs [数据库=data/sandbox.db]
 * 输出：source-data/syl_2022.json、source-data/dualcheck-SYL-2022.json
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PDF = root + 'source-data/raw-quality/SYL/syl-2022-attachment1.pdf';
const SOURCE = {
  url: 'http://www.moe.gov.cn/srcsite/A22/s7065/202202/W020220214318455516037.pdf',
  notice: 'http://www.moe.gov.cn/srcsite/A22/s7065/202202/t20220211_598710.html',
  publisher: '教育部 财政部 国家发展改革委',
  title: '第二轮“双一流”建设高校及建设学科名单（教研函〔2022〕1号附件1）',
  publishedAt: '2022-02-11',
};
const SELF = '（自主确定建设学科并自行公布）';
const pdfjs = await import((process.env.PDFJS || (console.error('请设置环境变量 PDFJS，值为 pdfjs-dist 的 legacy/build/pdf.mjs 的 file:// 地址'), process.exit(2))));
const bytes = readFileSync(PDF);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
const pages = [];
for (let p = 1; p <= doc.numPages; p++) pages.push({ page: p, items: (await (await doc.getPage(p)).getTextContent()).items.filter(item => item.str) });

const stripHeader = text => text.replace(/^附件\s*1/, '').replace(/^第二轮“双一流”建设高校及建设学科名单/, '').replace(/^（按学校代码排序）/, '');
const splitDisciplines = text => text === SELF ? [] : text.split('、').map(item => item.trim()).filter(Boolean);

// ---- A：内容流 + 院校名后缀匹配 ----
const db = new DatabaseSync(process.argv[2] || root + 'data/sandbox.db', { readOnly: true });
const names = new Set();
for (const row of db.prepare(`SELECT payload_json FROM official_fact_candidates WHERE fact_type = 'program_requirement' AND review_status = 'approved'`).iterate()) {
  const name = (row.payload_json.match(/"institution":\{[^}]*"name":"([^"]+)"/) || [])[1];
  // 招生表有的写半角括号“中国石油大学(华东)”；有的带校区“华北电力大学（北京）”，名单写“华北电力大学”。
  if (name) { const full = name.replace(/\(/g, '（').replace(/\)/g, '）'); names.add(full); names.add(full.replace(/（[^）]*）$/, '')); }
}
db.close();
const byLength = [...names].sort((a, b) => b.length - a.length);
const stream = stripHeader(pages.map(p => p.items.map(item => item.str).join('')).join('').replace(/\s+/g, ''));
const readA = () => {
  const parts = stream.split('：');
  const schools = [];
  let pendingName = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i];
    let body = chunk, next = '';
    if (i < parts.length - 1) {
      const hit = byLength.find(name => chunk.endsWith(name));
      if (!hit) throw new Error('A：认不出学校名：' + chunk.slice(-20));
      body = chunk.slice(0, -hit.length); next = hit;
    }
    schools.push({ name: pendingName, disciplines: splitDisciplines(body), selfDetermined: body === SELF, page: null });
    pendingName = next;
  }
  return schools;
};

// ---- B：坐标分行 ----
const readB = () => {
  const lines = [];
  for (const { page, items } of pages) {
    const rows = new Map();
    for (const item of items) {
      const y = Math.round(item.transform[5]);
      const key = [...rows.keys()].find(k => Math.abs(k - y) <= 2) ?? y;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(item);
    }
    for (const [y, row] of [...rows.entries()].sort((a, b) => b[0] - a[0])) {
      row.sort((a, b) => a.transform[4] - b.transform[4]);
      lines.push({ page, x: row[0].transform[4], text: row.map(item => item.str).join('').replace(/\s+/g, '') });
    }
  }
  const body = lines.filter(line => !/^附件|^第二轮“双一流”|^（按学校代码排序）$|^\d+$|^-\d+-$/.test(line.text));
  const left = Math.min(...body.filter(line => line.text.includes('：')).map(line => line.x));
  const schools = [];
  for (const line of body) {
    const starts = line.text.includes('：') && Math.abs(line.x - left) < 4 && /^[^、]+?：/.test(line.text);
    if (starts) {
      const [name, ...rest] = line.text.split('：');
      schools.push({ name, raw: rest.join('：'), page: line.page });
    } else if (schools.length) schools[schools.length - 1].raw += line.text;
    else throw new Error('B：第一所学校之前有正文：' + line.text);
  }
  return schools.map(s => ({ name: s.name, disciplines: splitDisciplines(s.raw), selfDetermined: s.raw === SELF, page: s.page }));
};

const a = readA(), b = readB();
const diffs = [];
if (a.length !== b.length) diffs.push(`学校数不同：A ${a.length}，B ${b.length}`);
for (let i = 0; i < Math.max(a.length, b.length); i++) {
  const x = a[i], y = b[i];
  if (!x || !y || x.name !== y.name || x.selfDetermined !== y.selfDetermined || x.disciplines.join('、') !== y.disciplines.join('、')) diffs.push(`第 ${i + 1} 所：A ${JSON.stringify(x)} / B ${JSON.stringify(y)}`);
}
const disciplineCount = b.reduce((n, s) => n + s.disciplines.length, 0);
// 规模：147 所是三部委通知原文。学科 433 个（学校×学科，不含北大清华自定）与多所高校通报一致；
// 教育部新闻里的“331 个”是基础学科 59 + 工程类 180 + 哲学社会科学 92 三类之和，不是总数。
const checks = { schools: b.length, expectedSchools: 147, disciplines: disciplineCount, expectedDisciplines: 433, selfDetermined: b.filter(s => s.selfDetermined).map(s => s.name), note: '教育部新闻“331 个”为基础 59 + 工程 180 + 哲社 92 三类之和' };
const pass = !diffs.length && checks.schools === 147 && checks.disciplines === 433;
writeFileSync(root + 'source-data/dualcheck-SYL-2022.json', JSON.stringify({ method: 'A 内容流+院校名后缀匹配 / B 坐标分行', sha256, pass, checks, diffs }, null, 1));
if (!pass) { console.error('核对未通过', JSON.stringify(checks), diffs.slice(0, 5)); process.exit(1); }
const records = b.map((school, index) => ({
  id: `SYL-2022-${String(index + 1).padStart(3, '0')}`, order: index + 1, institution: school.name, selfDetermined: school.selfDetermined, disciplines: school.disciplines,
  source: { ...SOURCE, sha256, sourcePage: school.page, locator: `附件1 PDF 第${school.page}页，“${school.name}”条（名单第 ${index + 1} 所）`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
}));
writeFileSync(root + 'source-data/syl_2022.json', JSON.stringify({ meta: { ...SOURCE, sha256, recordCount: records.length, disciplineCount }, records }, null, 1));
// 服务端直接用的小模块（147 条，随代码发布；和 major-categories.mjs 一样由脚本生成，不手改）。
const moduleText = `// 由 deploy/extract-syl.mjs 生成，不要手改。来源：${SOURCE.publisher}《${SOURCE.title}》${SOURCE.url}（SHA-256 ${sha256}）。
// 两种独立读法逐校逐学科一致，${records.length} 所高校、${disciplineCount} 个建设学科（北大、清华自主确定，不列学科）。机器核对，未逐条人工查看。
export const SYL_SOURCE = ${JSON.stringify({ ...SOURCE, sha256, checkedAt: records[0].source.checkedAt, status: 'machine_checked' })};
export const SYL_SCHOOLS = ${JSON.stringify(Object.fromEntries(records.map(r => [r.institution, { order: r.order, page: r.source.sourcePage, self: r.selfDetermined, d: r.disciplines }])))};
`;
writeFileSync(root + 'server-api/syl-2022.mjs', moduleText);
console.log('通过：', JSON.stringify(checks));
