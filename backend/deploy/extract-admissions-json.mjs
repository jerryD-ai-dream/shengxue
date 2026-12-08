/**
 * 内蒙古：官网“普通高考本科批第一次投档最高分最低分”页面的数据文件（data/td.json）→ 历史投档记录 + 双方法比对结果。
 *
 * 用法：node deploy/extract-admissions-json.mjs <NM-2026|NM-2025> <SOURCES.json> <records.json> <dualcheck.json> <td.json>
 *
 * 方法 A：JSON.parse 读整个文件。
 * 方法 B：不用 JSON 解析器，按原文逐个找 {...} 对象、再用正则取 "键":"值"。
 * 两种方法的对象个数必须相同，每个对象的每个字段逐一比较；不一致的记录写进 issues，导入后不会被批量启用。
 *
 * 只取科类“物理类”“历史类”。“物理类（专项类）”“历史类（专项类）”是原民族语言授课考生的单独科类，
 * 官网一分一段表注明不含这些考生，分数没法折算位次，不入库（在 summary.skipped 里记数）。
 * 官方表只有投档最高分、最低分、投档人数和同分排序项，没有位次，也没有专业组名称和再选科目要求。
 */
import fs from 'node:fs';
import path from 'node:path';

const PROFILES = {
  'NM-2026': { province: 'NM', provinceName: '内蒙古', year: 2026, batch: '本科批第一次投档' },
  'NM-2025': { province: 'NM', provinceName: '内蒙古', year: 2025, batch: '本科批第一次投档' },
};
const [profileName, sourcesPath, outRecords, outCheck, file] = process.argv.slice(2);
const P = PROFILES[profileName];
if (!P || !file) { console.error('用法：extract-admissions-json.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <td.json>'); process.exit(1); }
const source = JSON.parse(fs.readFileSync(sourcesPath, 'utf8')).find(s => s.file === path.basename(file)) || (() => { throw new Error('SOURCES.json 里没有 ' + file); })();
const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');

const A = JSON.parse(raw).map(o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v ?? '').trim()])));
const B = [];
for (const m of raw.matchAll(/\{([^{}]*)\}/g)) {
  const o = {};
  for (const kv of m[1].matchAll(/"([A-Z_0-9]+)"\s*:\s*(?:"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?)|null)/g)) o[kv[1]] = (kv[2] ?? kv[3] ?? '').replace(/\\(.)/g, '$1').trim();
  B.push(o);
}
const issues = {}, notes = [];
let rowCountMatch = A.length === B.length;
if (!rowCountMatch) notes.push(`对象个数 A=${A.length} B=${B.length}`);
const int = s => (/^\d+$/.test(s) ? Number(s) : null);
const records = [], seen = new Map(), skipped = {};
A.forEach((a, i) => {
  const b = B[i] || {};
  const diffs = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => (a[k] ?? '') !== (b[k] ?? '')).map(k => `${k} A=${a[k] ?? ''} B=${b[k] ?? ''}`);
  const track = a.KLMC;
  if (!/^(物理|历史)类$/.test(track)) { skipped[track] = (skipped[track] || 0) + 1; return; }
  const ic = a.YXDH, gc = a.ZYZDH;
  const flags = diffs.map(d => `两种方法不一致：${d}`);
  if (!/^[0-9A-Z]{3,4}$/.test(ic) || !/^[0-9A-Z]{3}$/.test(gc)) flags.push(`院校代号或专业组代号格式异常（${ic} / ${gc}）`);
  const minScore = int(a.ZDF);
  if (minScore == null) flags.push(`投档最低分不是整数（原文“${a.ZDF}”）`);
  const plan = a.JHLBMC && a.JHLBMC !== '普通类' ? a.JHLBMC : '';
  const directed = a.JHXZMC === '定向' ? '定向' : '';
  const name = `${gc}专业组` + (plan || directed ? `（${[plan, directed].filter(Boolean).join('，')}）` : '');
  let id = `NM-${P.year}-bk1-${track === '历史类' ? 'ls' : 'wl'}-${ic}-${gc}${plan ? '-' + { 民族班: 'mzb', 国家专项计划: 'gj', 高校专项计划: 'gx', 地方专项计划: 'df' }[plan] : ''}${directed ? '-dx' : ''}`;
  if (seen.has(id)) { flags.push(`重复：与第${seen.get(id)}个对象的院校+专业组+计划类别相同`); id += `-dup${i + 1}`; } else seen.set(id, i + 1);
  if (flags.length) issues[id] = flags;
  records.push({
    recordId: id,
    scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: P.batch, track, unit: '院校专业组' },
    institution: { code: ic, name: a.YXMC },
    program: { code: gc, name, requirement: null },
    admission: { minScore, minRank: null, planCount: null, extra: { maxScore: int(a.ZGF), admittedCount: int(a.TDRS), planType: a.JHLBMC || '', tiebreak: { 语数之和: a.ZDF_YSZH, 语数最高: a.ZDF_YSZG, 外语: a.ZDF_WY, 首选科目: a.SXKM, 再选科目1: a.CXKM1, 再选科目2: a.CXKM2, 志愿序号: a.ZYSX } } },
    source: { url: source.url, publisher: source.publisher, title: source.title, published: source.published, fileSha256: source.sha256, sourceRow: i + 1, locator: `《${source.title}》第${i + 1}条（${a.YXMC} ${gc}专业组，${track}）`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
  });
});
const summary = { profile: profileName, province: P.province, year: P.year, files: [path.basename(file)], objectsA: A.length, objectsB: B.length, records: records.length, skipped, rowCountMatch, flagged: Object.keys(issues).length, notes };
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: P.province, year: P.year, batch: P.batch, sources: [source], extractedAt: new Date().toISOString(), method: `deploy/extract-admissions-json.mjs ${profileName}` }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify(summary, null, 1));
