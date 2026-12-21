/**
 * 高三志愿报告用的几张小表：各省一分一段表（山东、北京、广东、浙江、河北、江苏）、山东定向培养军士体检资格线（2026）、教育部全国普通高等学校名单（2026，只取本科）。
 * 官方 xls 用两种互相独立的方法读：A 用 SheetJS 解析原件，B 用本机 Excel 打开原件（deploy/xls-dump-excel.ps1 生成的 *.excel-dump.json），逐格比较。
 * PDF 和图片版的一分一段表见 deploy/score-tables.mjs：A、B 两种读法（文字层 + OCR，或中文 OCR + 英文 OCR）合并，逐行核对累计人数。
 * 另外核对：一分一段表累计人数 = 上一行累计 + 本段人数，并且覆盖到该省投档表里最低的投档分；名单本科校数与官网说明一致。
 *
 * 用法：SHEETJS_DIR=<装有 xlsx 包的目录> PDFJS_PATH=<pdfjs-dist/legacy/build/pdf.mjs> node deploy/build-admission-refs.mjs [--check]
 * 输出：server-api/admission-refs.mjs（不要手改）、source-data/dualcheck-admission-refs.json。--check 只比较不写文件，输出与现有文件不同时返回 1。
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { wordsFromPdf, wordsFromOcr, readTable, mergeAndVerify } from './score-tables.mjs';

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
const scoreTables = { SD: {} };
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
  scoreTables.SD[year] = { 综合: {
    source: { url: src.url, page: src.page, title: src.title, publisher: src.publisher, published: src.published, sha256: src.sha256 },
    // [分数, 全体考生中该分数及以上的累计人数, 原表行号]；第一行是最高分段（含以上），最后一行是最低分段。
    top: data[0][0], bottom: data.at(-1)[0], rowLabel: '行', rows: data,
  } };
  report.generatedFrom.push({ file, sha256: src.sha256, rows: data.length });
  report.checks.push(`${file}：两种读法逐格一致；${data.length} 个分数段（${data[0][0]}–${data.at(-1)[0]}），累计人数逐行连续。`);
}

// ---- 其他省份的 xls 一分一段表（一张表一个科类：分数 | 本段人数 | 累计人数，第一行是“X以上 / X及以上”的合计段） ----
// needDown 同下方 OTHER_TABLES：该省该年该科类投档表里最低的投档最低分，表必须覆盖到这里。
const XLS_TABLES = [
  { p: 'HL', year: 2026, track: '物理', file: 'HL-2026-yifenyiduan-wuli.xls', needDown: 292 },
  { p: 'HL', year: 2026, track: '历史', file: 'HL-2026-yifenyiduan-lishi.xls', needDown: 361 },
  { p: 'HL', year: 2025, track: '物理', file: 'HL-2025-yifenyiduan-wuli.xls', needDown: 356 },
  { p: 'HL', year: 2025, track: '历史', file: 'HL-2025-yifenyiduan-lishi.xls', needDown: 356 },
  // 湖南：公告页正文表格；第一行（694 / 667 分）的累计含更高分的考生。官网没有找到 2025 年的表，湖南只接 2026 年。
  { p: 'HN', year: 2026, track: '物理', file: 'HN-2026-yifenyiduan-wuli.html', needDown: 383 },
  { p: 'HN', year: 2026, track: '历史', file: 'HN-2026-yifenyiduan-lishi.html', needDown: 418 },
  // 内蒙古：公告页正文表格，只有“分数 累计人数”两列；只统计普通类考生（不含原民族语言授课的专项类考生，投档表里这些科类没有入库）。
  { p: 'NM', year: 2026, track: '物理', file: 'NM-2026-yifenyiduan-wuli.html', cols: 2, needDown: 363 },
  { p: 'NM', year: 2026, track: '历史', file: 'NM-2026-yifenyiduan-lishi.html', cols: 2, needDown: 397 },
  { p: 'NM', year: 2025, track: '物理', file: 'NM-2025-yifenyiduan-wuli.html', cols: 2, needDown: 375 },
  { p: 'NM', year: 2025, track: '历史', file: 'NM-2025-yifenyiduan-lishi.html', cols: 2, needDown: 413 },
  // 广西：官网“2026年一分一档表”里的“总分=总成绩+全国性加分”那张（另一张加上地方性加分，不用）；四列“总分 人数 累计人数 名次”，取前三列。
  // 官方说明人数、累计人数、名次都不含已确定录取的考生。官网没有找到 2025 年的表，广西只接 2026 年。
  { p: 'GX', year: 2026, track: '物理', file: 'GX-2026-yifenyiduan-wuli.html', width: 4, needDown: 368 },
  { p: 'GX', year: 2026, track: '历史', file: 'GX-2026-yifenyiduan-lishi.html', width: 4, needDown: 398 },
  // 重庆：官网“各类考生分数段表”里的“物理/历史类含加分一分段表”（网页），第一行“××及以上”合并两格
  { p: 'CQ', year: 2026, track: '物理', file: 'CQ-2026-yifenyiduan-wuli.html', topSpan: true, needDown: 406 },
  { p: 'CQ', year: 2026, track: '历史', file: 'CQ-2026-yifenyiduan-lishi.html', topSpan: true, needDown: 403 },
  { p: 'CQ', year: 2025, track: '物理', file: 'CQ-2025-yifenyiduan-wuli.html', topSpan: true, needDown: 425 },
  { p: 'CQ', year: 2025, track: '历史', file: 'CQ-2025-yifenyiduan-lishi.html', topSpan: true, needDown: 380 },
  // 山西：公告正文表格，左右两栏并排，第一行“695分以上”的累计含更高分的考生；表只列到本科控制线（2026 年物理 401、历史 409；2025 年 419、443）。2026 年有 4 个组投档分低于控制线，换算不出位次，报告里不用它们。
  { p: 'SX', year: 2026, track: '物理', file: 'SX-2026-yifenyiduan-wuli.html', halves: true, needDown: 401 },
  { p: 'SX', year: 2026, track: '历史', file: 'SX-2026-yifenyiduan-lishi.html', halves: true, needDown: 409 },
  { p: 'SX', year: 2025, track: '物理', file: 'SX-2025-yifenyiduan-wuli.html', halves: true, needDown: 419 },
  { p: 'SX', year: 2025, track: '历史', file: 'SX-2025-yifenyiduan-lishi.html', halves: true, needDown: 443 },
];
// 网页版一分一段表（官网公告正文就是表格，保存的是公告页 HTML）：
//   方法 A 按 <tr>/<td> 切行切格；方法 B 不看表格标签，把全部标签去掉后按文字顺序读“分数 本段人数 累计人数”三元组。两种读出的行必须完全一样。
// 内蒙古的表只有“分数 累计人数”两列：cols = 2。
// 重庆的表第一行是“684及以上”合并两格（colspan=2）后直接跟累计人数：topSpan 时这一行读成 [分数, 累计, 累计]（本段人数即累计人数）。
// 山西的表左右两栏并排（一行里“分数 本分人数 累计人数 | 空格 | 分数 本分人数 累计人数”），第一行写“695分以上”：halves 时
//   方法 A 把每行的格子按 width + 1 个一组切开，左栏读完再读右栏；方法 B 照样按文字顺序读三元组（两栏交替出现），最后按分数从高到低排好。
function readHtmlBoth(path, cols = 3, width = cols, topSpan = false, halves = false) { // width：表格实际列数（广西多一列“名次”，只取前 cols 列）
  const html = fs.readFileSync(path, 'utf8');
  const text = s => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const scoreCell = /^\d{2,3}(以上|及以上|分以上)?$/, num = x => /^\d+$/.test(x);
  const byScore = rows => rows.sort((x, y) => Number(y[0].replace(/\D/g, '')) - Number(x[0].replace(/\D/g, '')));
  const trs = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => text(c[1])));
  const pieces = halves ? [0, 1].flatMap(h => trs.map(r => r.slice(h * (width + 1), h * (width + 1) + width))) : trs;
  let A = pieces
    .map(r => (topSpan && r.length === 2 && /以上$/.test(r[0]) && num(r[1]) ? [r[0], r[1], r[1]] : r))
    .filter(r => r.length >= cols && scoreCell.test(r[0]) && r.slice(1, cols).every(num)).map(r => r.slice(0, cols));
  if (halves) A = byScore(A);
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
    .replace(/(\d{2,3})\s+分以上/g, '$1分以上');
  const tokens = body.split(/\s+/).filter(Boolean);
  let B = [];
  for (let i = 0; i + width - 1 < tokens.length; i++) if (topSpan && !B.length && /^\d{2,3}(以上|及以上)$/.test(tokens[i]) && num(tokens[i + 1] || '')) { B.push([tokens[i], tokens[i + 1], tokens[i + 1]].slice(0, cols)); i += 1; }
  else if (scoreCell.test(tokens[i]) && tokens.slice(i + 1, i + width).every(num) && (halves || !B.length || Number(tokens[i].replace(/\D/g, '')) < Number(B.at(-1)[0].replace(/\D/g, '')))) { B.push(tokens.slice(i, i + cols)); i += width - 1; }
  if (halves) B = byScore(B);
  const issues = [];
  if (A.length !== B.length) issues.push(`行数不同 ${A.length} / ${B.length}`);
  for (let r = 0; r < Math.max(A.length, B.length); r++) if ((A[r] || []).join('|') !== (B[r] || []).join('|')) { issues.push(`第${r + 1}个数据行：${(A[r] || []).join('|')} / ${(B[r] || []).join('|')}`); if (issues.length > 20) break; }
  return { sheets: [{ name: 'html', rows: A }], issues };
}
for (const t of XLS_TABLES) {
  const dir = 'source-data/raw-admissions/' + t.p;
  const src = sources(dir).find(item => item.file === t.file) || fail(`${t.p}/SOURCES.json 里没有 ${t.file}`);
  const path = root + dir + '/' + t.file;
  if (sha(path) !== src.sha256) fail(`${t.file} 的哈希与 SOURCES.json 不一致`);
  const html = /\.html?$/.test(t.file);
  const { sheets, issues } = html ? readHtmlBoth(path, t.cols || 3, t.width || t.cols || 3, t.topSpan, t.halves) : readBoth(path);
  if (issues.length) fail(`${t.file} 两种读法不一致：\n${issues.slice(0, 20).join('\n')}`);
  const rows = sheets[0].rows;
  const data = [];
  let prev = null, gaps = 0;
  rows.forEach((row, index) => {
    const m = (row[0] || '').match(/^(\d{2,3})(以上|及以上|分以上)?$/);
    if (!m) return;
    if (m[2] && prev) fail(`${t.file} 第${index + 1}行：“以上”合计段不在第一行`);
    const score = Number(m[1]), cumulative = Number(row[(t.cols || 3) - 1]);
    // 两列的表没有本段人数：只能核对分数递减、累计人数递增
    const count = t.cols === 2 ? cumulative - (prev ? prev.cumulative : 0) : Number(row[1]);
    if (t.cols === 2 && prev && cumulative <= prev.cumulative) fail(`${t.file} 第${index + 1}行累计人数没有增加`);
    if (!Number.isInteger(count) || !Number.isInteger(cumulative)) fail(`${t.file} 第${index + 1}行数字异常`);
    if (prev && (prev.score <= score || prev.cumulative + count !== cumulative)) fail(`${t.file} 第${index + 1}行累计人数对不上`);
    if (!prev && count > cumulative) fail(`${t.file} 第一行异常`);
    // 黑龙江的表不列没有考生的分数（例如 665 下面直接是 663）：中间的分数累计人数和上一行相同，补上并指向上一行
    if (prev) for (let s = prev.score - 1; s > score; s--) { data.push([s, prev.cumulative, prev.row]); gaps++; }
    prev = { score, cumulative, row: index + 1 };
    data.push([score, cumulative, index + 1]);
  });
  if (data.length < 50) fail(`${t.file} 只读到 ${data.length} 个分数段`);
  if (t.needDown && data.at(-1)[0] > t.needDown) fail(`${t.file}：只到 ${data.at(-1)[0]} 分，投档表最低分是 ${t.needDown} 分`);
  ((scoreTables[t.p] ||= {})[t.year] ||= {})[t.track] = {
    source: { url: src.url, page: src.page, title: src.title, publisher: src.publisher, published: src.published, sha256: src.sha256 },
    top: data[0][0], bottom: data.at(-1)[0], rowLabel: '行', rows: data,
  };
  report.generatedFrom.push({ file: t.file, track: t.track, sha256: src.sha256, rows: data.length });
  report.checks.push(`${t.file} ${t.track}：${html ? "表格标签和纯文字两种读法逐行一致" : "两种读法逐格一致"}；${data.length} 个分数段（${data[0][0]}–${data.at(-1)[0]}），累计人数逐行连续${t.cols === 2 ? "（原表只有累计人数一列，核对的是分数递减、累计人数递增）" : "" }${gaps ? `（${gaps} 个分数没有考生、原表不列，按上一行累计补齐）` : ''}${t.needDown ? `，覆盖投档最低分 ${t.needDown}` : ''}。`);
}

// ---- 其他省份的一分一段表（PDF / 图片） ----
// needDown：该省该年该科类投档表里最低的投档最低分（2026-12 入库数据），表必须覆盖到这里，否则投档分没法折算位次。
// 只用来换算孩子分数的表（投档表本身给了位次）写 needDown: null。
const OTHER_TABLES = [
  { p: 'BJ', year: 2026, file: 'BJ-2026-yifenyiduan.pdf', kind: 'pdf', layout: { groups: 1, roles: ['score', 'count:综合', 'cum:综合'] }, needDown: { 综合: 429 } },
  { p: 'BJ', year: 2025, file: 'BJ-2025-yifenyiduan.pdf', kind: 'pdf', layout: { groups: 1, roles: ['score', 'count:综合', 'cum:综合'] }, needDown: { 综合: 430 } },
  { p: 'GD', year: 2026, file: 'GD-2026-yifenyiduan-wuli.pdf', kind: 'pdf', layout: { groups: 1, roles: ['score', 'count:物理', 'cum:物理', 'skip', 'skip'] }, needDown: null },
  { p: 'GD', year: 2026, file: 'GD-2026-yifenyiduan-lishi.pdf', kind: 'pdf', layout: { groups: 1, roles: ['score', 'count:历史', 'cum:历史', 'skip', 'skip'] }, needDown: null },
  { p: 'ZJ', year: 2026, file: 'ZJ-2026-yifenyiduan.pdf', kind: 'pdf', layout: { groups: 3, roles: ['score', 'count:综合', 'cum:综合'] }, needDown: null },
  { p: 'HE', year: 2026, file: 'HE-2026-yifenyiduan.pdf', kind: 'scan', layout: { groups: 1, roles: ['score', 'count:物理', 'cum:物理', 'count:历史', 'cum:历史'] }, needDown: { 物理: 308, 历史: 365 } },
  { p: 'HE', year: 2025, file: 'HE-2025-yifenyiduan.pdf', kind: 'scan', layout: { groups: 1, roles: ['score', 'count:物理', 'cum:物理', 'count:历史', 'cum:历史'] }, needDown: { 物理: 342, 历史: 361 } },
  { p: 'JS', year: 2026, file: 'JS-2026-yifenyiduan-wuli.jpg', kind: 'scan', layout: { groups: 3, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: { 物理: 456 } },
  { p: 'JS', year: 2026, file: 'JS-2026-yifenyiduan-lishi.jpg', kind: 'scan', layout: { groups: 3, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: { 历史: 484 } },
  { p: 'JS', year: 2025, file: 'JS-2025-yifenyiduan-wuli.jpg', kind: 'scan', layout: { groups: 3, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: { 物理: 463 } },
  { p: 'JS', year: 2025, file: 'JS-2025-yifenyiduan-lishi.jpg', kind: 'scan', layout: { groups: 3, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: { 历史: 482 } },
  { p: 'LN', year: 2026, file: 'LN-2026-yifenyiduan-wuli.pdf', kind: 'pdf', layout: { groups: 4, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: { 物理: 314 } },
  { p: 'LN', year: 2026, file: 'LN-2026-yifenyiduan-lishi.pdf', kind: 'pdf', layout: { groups: 4, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: { 历史: 413 } },
  { p: 'LN', year: 2025, file: 'LN-2025-yifenyiduan-wuli.pdf', kind: 'pdf', layout: { groups: 4, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: { 物理: 367 } },
  { p: 'LN', year: 2025, file: 'LN-2025-yifenyiduan-lishi.pdf', kind: 'pdf', layout: { groups: 4, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: { 历史: 429 } },
  // 海南（3+3，标准分满分 900）：《普通类考生成绩分布表》第 1 组“全体考生”的人数、累计，后面 6 组是选考各科的考生（不用）。
  // 最高分段单独一行“800分及以上111人”。
  { p: 'AH', year: 2026, file: 'AH-2026-yifenyiduan.pdf', kind: 'pdf', pages: [1, 3], layout: { groups: 5, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: null },
  { p: 'AH', year: 2026, file: 'AH-2026-yifenyiduan.pdf', kind: 'pdf', pages: [4, 6], layout: { groups: 5, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: null },
  { p: 'HI', year: 2026, file: 'HI-2026-yifenyiduan.pdf', kind: 'pdf', layout: { groups: 1, maxScore: 900, roles: ['score', 'count:综合', 'cum:综合', ...Array(12).fill('skip')] }, needDown: { 综合: 479 } },
  // 福建：每科 4 张图；最高一行（685 / 668 分）的累计含更高分的考生，不写“以上”。投档最低分不会低于本科批控制线 446 / 458。
  { p: 'FJ', year: 2026, files: [1, 2, 3, 4].map(i => `FJ-2026-yifenyiduan-wuli-${i}.jpg`), kind: 'scan', topIsHighest: true, layout: { groups: 3, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: { 物理: 446 } },
  { p: 'FJ', year: 2026, files: [1, 2, 3, 4].map(i => `FJ-2026-yifenyiduan-lishi-${i}.jpg`), kind: 'scan', topIsHighest: true, layout: { groups: 3, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: { 历史: 458 } },
  // 湖北：公告页上 10 张图，第 1–5 张首选物理、第 6–10 张首选历史；每张三栏；最高一行（710 / 680 分）的累计含更高分的考生，没有考生的分数不列。
  { p: 'HB', year: 2026, files: [1, 2, 3, 4, 5].map(i => `HB-2026-yifenyiduan-${i}.png`), kind: 'scan', cleaned: true, topIsHighest: true, layout: { groups: 3, roles: ['score', 'count:物理', 'cum:物理'] }, needDown: { 物理: 405 } },
  { p: 'HB', year: 2026, files: [6, 7, 8, 9, 10].map(i => `HB-2026-yifenyiduan-${i}.png`), kind: 'scan', cleaned: true, topIsHighest: true, layout: { groups: 3, roles: ['score', 'count:历史', 'cum:历史'] }, needDown: { 历史: 410 } },
];
for (const t of OTHER_TABLES) {
  const dir = 'source-data/raw-admissions/' + t.p;
  // 一张表可能分成几张图片（福建：每科 4 张）：files 按顺序给，页码就是第几张图
  const files = t.files || [t.file];
  t.file ||= files[0].replace(/-1\.(jpg|png)$/, '.$1');
  const srcs = files.map(file => {
    const item = sources(dir).find(x => x.file === file) || fail(`${t.p}/SOURCES.json 里没有 ${file}`);
    if (sha(root + dir + '/' + file) !== item.sha256) fail(`${file} 的哈希与 SOURCES.json 不一致`);
    return item;
  });
  const src = srcs[0];
  const ocrOf = (file, lang) => { const f = root + dir + '/' + file.replace(/\.(pdf|jpg|png)$/, `.ocr-${lang}.json`); return fs.existsSync(f) ? wordsFromOcr(f) : fail(`缺少 OCR 结果 ${f}（用 deploy/ocr-table.ps1 生成）`); };
  const ocr = lang => files.flatMap((file, i) => ocrOf(file, lang).map(page => ({ ...page, page: files.length > 1 ? i + 1 : page.page })));
  // 一份 PDF 里两科各占几页（安徽：第 1–3 页历史、第 4–6 页物理）：pages 给出本条用的页码范围
  const inPages = page => !t.pages || (page.page >= t.pages[0] && page.page <= t.pages[1]);
  const pagesA = (t.kind === 'pdf' ? await wordsFromPdf(root + dir + '/' + files[0]) : ocr('zh')).filter(inPages);
  const pagesB = (t.kind === 'pdf' ? ocr('zh') : ocr('en')).filter(inPages);
  // cleaned：原图上有彩色水印（湖北），一位数常读不出来。另用 deploy/ocr-clean-image.ps1 把原图去水印、去表格线、放大两倍后再 OCR
  // （结果存为 *.clean.ocr-zh.json / *.clean.ocr-en.json，坐标缩回原图尺寸）。同一种语言的两份结果合成一种读法：
  // 两份读到的数相同或只一份读到就用；两份不同就当没读到（交给另一种语言和上下行核对）。两种语言仍各自独立。
  const withClean = (pages, lang) => {
    if (!t.cleaned) return readTable(pages, t.layout);
    const cleanPages = files.flatMap((file, i) => {
      const f = root + dir + '/' + file.replace(/\.(jpg|png)$/, `.clean.ocr-${lang}.json`);
      if (!fs.existsSync(f)) fail(`缺少去水印图的 OCR 结果 ${f}`);
      return wordsFromOcr(f).map(page => ({ ...page, page: i + 1, width: page.width / 2, height: page.height / 2, words: page.words.map(w => ({ ...w, x: w.x / 2, y: w.y / 2, w: w.w / 2, h: w.h / 2 })) }));
    });
    const P = readTable(pages, t.layout), Q = readTable(cleanPages, t.layout);
    for (const [track, q] of Object.entries(Q.tracks)) {
      const p = P.tracks[track] ||= new Map();
      for (const [score, qc] of q) {
        const pc = p.get(score);
        if (!pc) { p.set(score, { ...qc, at: undefined }); continue; }
        for (const field of ['count', 'cum', 'top']) {
          if (qc[field] === undefined) continue;
          if (pc[field] === undefined) pc[field] = qc[field];
          else if (pc[field] !== qc[field]) { delete pc[field]; cleanConflicts++; }
        }
      }
    }
    return P;
  };
  let cleanConflicts = 0;
  const A = withClean(pagesA, 'zh'), B = t.kind === 'pdf' ? readTable(pagesB, t.layout) : withClean(pagesB, 'en');
  const methods = t.kind === 'pdf' ? 'PDF 文字层 + 中文 OCR' : t.cleaned ? `中文 OCR + 英文 OCR（每种都读原图和去水印图，两图不一致 ${cleanConflicts} 格当没读到）` : '中文 OCR + 英文 OCR';
  for (const track of Object.keys(A.tracks)) {
    const v = mergeAndVerify(A.tracks[track], B.tracks[track] || new Map(), `${t.file} ${track}`, { topIsHighest: Boolean(t.topIsHighest) });
    if (!v.rows) fail(v.problems.join('\n'));
    const need = t.needDown?.[track];
    if (need && v.bottom > need) fail(`${t.file} ${track}：只核对到 ${v.bottom} 分，投档表最低分是 ${need} 分。\n${v.problems.join('\n')}`);
    (scoreTables[t.p] ||= {})[t.year] ||= {};
    scoreTables[t.p][t.year][track] = {
      source: { url: src.url, page: src.page, title: src.title.replace(/第1张$/, ''), publisher: src.publisher, published: src.published, sha256: src.sha256, ...(files.length > 1 ? { images: srcs.map(x => ({ url: x.url, sha256: x.sha256 })) } : {}) },
      top: v.top, bottom: v.bottom, rowLabel: files.length > 1 ? '张图' : '页', rows: v.rows,
    };
    for (const x of srcs) report.generatedFrom.push({ file: x.file, track, sha256: x.sha256, rows: v.rows.length });
    report.checks.push(`${t.file} ${track}：${methods}；${v.rows.length} 个分数段（${v.top}–${v.bottom}）累计人数逐行连续${need ? `，覆盖投档最低分 ${need}` : ''}。两种读法一致 ${v.stats.both} 格、只一种读到 ${v.stats.onlyA + v.stats.onlyB} 格、不一致按上下行核对后采用 ${v.stats.conflictResolved} 格、由累计差推出 ${v.stats.derived} 格。${v.problems.length ? '表尾截断：' + v.problems[0] : ''}`);
  }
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

const out = `// 由 deploy/build-admission-refs.mjs 从官方原件生成，不要手改。xls 用 SheetJS 和 Excel 两种方法读取逐格一致；PDF、图片用文字层/OCR 两种读法合并并逐行核对累计人数。
export const SCORE_TABLES = ${JSON.stringify(scoreTables)};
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
