/**
 * 高三志愿报告用的几张小表：山东一分一段表（2025、2026）、定向培养军士体检资格线（2026）、教育部全国普通高等学校名单（2026，只取本科）。
 * 每张官方 xls 都用两种互相独立的方法读：A 用 SheetJS 解析原件，B 用本机 Excel 打开原件（deploy/xls-dump-excel.ps1 生成的 *.excel-dump.json）。
 * 两边逐行逐格比较，有任何一格不同就停下，不生成。另外核对：一分一段表累计人数 = 上一行累计 + 本段人数；名单本科校数与官网说明一致。
 *
 * 用法：SHEETJS_DIR=<装有 xlsx 包的目录> node deploy/build-admission-refs.mjs [--check]
 * 输出：server-api/admission-refs.mjs（不要手改）、source-data/dualcheck-admission-refs.json。--check 只比较不写文件，输出与现有文件不同时返回 1。
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire((process.env.SHEETJS_DIR || (console.error('请设置环境变量 SHEETJS_DIR，指向装有 xlsx（SheetJS）的目录'), process.exit(2))).replace(/\/?$/, '/'));
const XLSX = require('xlsx');

const norm = value => value == null ? '' : String(value).replace(/\r\n?/g, '\n').trim();
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sources = dir => JSON.parse(fs.readFileSync(root + dir + '/SOURCES.json', 'utf8'));

// 两种方法逐格比较；返回方法 A 的行（已规范成字符串）。
function readBoth(file) {
  const wb = XLSX.readFile(file);
  const dump = JSON.parse(fs.readFileSync(file.replace(/\.xlsx?$/, '.excel-dump.json'), 'utf8'));
  const issues = [];
  const sheets = wb.SheetNames.map((name, i) => {
    const a = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }).map(row => row.map(norm));
    const b = (dump.sheets[i]?.rows || []).map(row => row.map(norm));
    const trim = rows => { const out = rows.map(row => { const r = [...row]; while (r.length && r.at(-1) === '') r.pop(); return r; }); while (out.length && !out.at(-1).length) out.pop(); return out; };
    const ta = trim(a), tb = trim(b);
    if (ta.length !== tb.length) issues.push(`${name}：行数不同 ${ta.length} / ${tb.length}`);
    for (let r = 0; r < Math.max(ta.length, tb.length); r++) {
      const ra = ta[r] || [], rb = tb[r] || [];
      for (let c = 0; c < Math.max(ra.length, rb.length); c++) if ((ra[c] || '') !== (rb[c] || '')) issues.push(`${name} 第${r + 1}行第${c + 1}列：${ra[c]} / ${rb[c]}`);
    }
    return { name, rows: ta };
  });
  return { sheets, issues };
}

const report = { generatedFrom: [], checks: [] };
const fail = message => { console.error(message); process.exit(1); };

// ---- 山东一分一段表 ----
const sdSources = sources('source-data/raw-admissions/SD');
const scoreTables = {};
for (const year of [2025, 2026]) {
  const file = `SD-${year}-yifenyiduan.xls`;
  const src = sdSources.find(item => item.file === file) || fail(`SOURCES.json 里没有 ${file}`);
  const path = root + 'source-data/raw-admissions/SD/' + file;
  if (sha(path) !== src.sha256) fail(`${file} 的哈希与 SOURCES.json 不一致`);
  const { sheets, issues } = readBoth(path);
  if (issues.length) fail(`${file} 两种读法不一致：\n${issues.slice(0, 20).join('\n')}`);
  const rows = sheets[0].rows;
  const head = rows[1].join('|');
  if (!/^分数段\|全体/.test(head)) fail(`${file} 表头变了：${head}`);
  const data = [];
  let prev = null;
  rows.forEach((row, index) => {
    if (!/^\d{2,3}$/.test(row[0] || '')) return;
    const score = Number(row[0]), count = Number(row[1]), cumulative = Number(row[2]);
    if (!Number.isInteger(count) || !Number.isInteger(cumulative)) fail(`${file} 第${index + 1}行数字异常`);
    if (prev && (prev.score !== score + 1 || prev.cumulative + count !== cumulative)) fail(`${file} 第${index + 1}行累计人数对不上`);
    // 第一行是“X 分及以上”的合计段，累计人数即本段人数。
    if (!prev && count > cumulative) fail(`${file} 第一行异常`);
    prev = { score, cumulative };
    data.push([score, cumulative, index + 1]);
  });
  scoreTables[year] = {
    source: { url: src.url, page: src.page, title: src.title, publisher: src.publisher, published: src.published, sha256: src.sha256 },
    // [分数, 全体考生中该分数及以上的累计人数, 原表行号]；第一行是最高分段（含以上），最后一行是最低分段。
    top: data[0][0], bottom: data.at(-1)[0], rows: data,
  };
  report.generatedFrom.push({ file, sha256: src.sha256, rows: data.length });
  report.checks.push(`${file}：两种读法逐格一致；${data.length} 个分数段（${data[0][0]}–${data.at(-1)[0]}），累计人数逐行连续。`);
}

// ---- 定向培养军士体检资格线 ----
const junshi = (() => {
  const file = 'SD-2026-junshi-zigexian.xls';
  const src = sdSources.find(item => item.file === file) || fail(`SOURCES.json 里没有 ${file}`);
  const path = root + 'source-data/raw-admissions/SD/' + file;
  if (sha(path) !== src.sha256) fail(`${file} 的哈希与 SOURCES.json 不一致`);
  const { sheets, issues } = readBoth(path);
  if (issues.length) fail(`${file} 两种读法不一致：\n${issues.join('\n')}`);
  const rows = sheets[0].rows;
  if (rows[0].join('|') !== '性别|分数线') fail(`${file} 表头变了`);
  const lines = Object.fromEntries(rows.slice(1).filter(row => /^\d{3}$/.test(row[1])).map(row => [row[0], Number(row[1])]));
  if (!lines['男'] || !lines['女']) fail(`${file} 没有读到男女两条线`);
  report.checks.push(`${file}：两种读法逐格一致；男 ${lines['男']}、女 ${lines['女']}。`);
  return { year: 2026, source: { url: src.url, page: src.page, title: src.title, publisher: src.publisher, published: src.published, sha256: src.sha256 }, lines };
})();

// ---- 教育部全国普通高等学校名单（只取本科） ----
const institutions = (() => {
  const file = 'MOE-2026-gxmd.xls';
  const src = sources('source-data/raw-institutions').find(item => item.file === file) || fail(`SOURCES.json 里没有 ${file}`);
  const path = root + 'source-data/raw-institutions/' + file;
  if (sha(path) !== src.sha256) fail(`${file} 的哈希与 SOURCES.json 不一致`);
  const { sheets, issues } = readBoth(path);
  if (issues.length) fail(`${file} 两种读法不一致：\n${issues.slice(0, 20).join('\n')}`);
  const rows = sheets[0].rows;
  if (rows[2].join('|') !== '序号|学校名称|学校标识码|主管部门|所在地|办学层次|备注') fail(`${file} 表头变了`);
  const list = {};
  let province = '', total = 0, undergrad = 0;
  rows.slice(3).forEach(row => {
    const header = (row[0] || '').match(/^(.+?)（\d+所）$/);
    if (header && !row[1]) { province = header[1]; return; }
    if (!/^\d+$/.test(row[0] || '') || !row[1]) return;
    total++;
    if (row[5] !== '本科') return;
    undergrad++;
    if (list[row[1]]) fail(`${file} 学校重名：${row[1]}`);
    // [所在省份, 所在地, 主管部门, 备注（民办 / 中外合作办学 / 内地与港澳台地区合作办学 / 空）]
    list[row[1]] = [province.replace(/(省|市|自治区|壮族自治区|回族自治区|维吾尔自治区)$/, ''), row[4], row[3], row[6] || ''];
  });
  // 官网说明：普通高等学校 2952 所，其中本科 1412 所。
  if (total !== 2952 || undergrad !== 1412) fail(`${file} 校数与官网说明不一致：普通高校 ${total}、本科 ${undergrad}`);
  report.checks.push(`${file}：两种读法逐格一致；普通高校 ${total} 所、本科 ${undergrad} 所，与教育部页面说明一致。`);
  return { source: { url: src.url, page: src.page, title: src.title, publisher: src.publisher, published: src.published, sha256: src.sha256 }, list };
})();

const out = `// 由 deploy/build-admission-refs.mjs 从官方 xls 原件生成，不要手改。每张表都用 SheetJS 和 Excel 两种方法读取，逐格一致。
export const SCORE_TABLES = { SD: ${JSON.stringify(scoreTables)} };
export const JUNSHI_LINES = { SD: ${JSON.stringify(junshi)} };
export const INSTITUTIONS = ${JSON.stringify(institutions)};
`;
const target = root + 'server-api/admission-refs.mjs';
if (process.argv.includes('--check')) {
  const same = fs.existsSync(target) && fs.readFileSync(target, 'utf8') === out;
  console.log(same ? 'admission-refs.mjs 是最新的' : 'admission-refs.mjs 与官方原件生成的结果不同');
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(target, out);
fs.writeFileSync(root + 'source-data/dualcheck-admission-refs.json', JSON.stringify(report, null, 2) + '\n');
console.log(report.checks.join('\n'));
