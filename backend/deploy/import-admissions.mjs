/**
 * 把官方历史投档记录（投档最低分/最低位次）导入审核队列（official_fact_candidates，状态 pending）。
 * 导入后不会进入 AI 报告：要么在审核台人工通过，要么由运营者用 approve-machine-checked.mjs 启用机器比对全部通过的行。
 *
 * 用法：
 *   node --experimental-sqlite deploy/import-admissions.mjs <db> <admissions_XX_YYYY.json> \
 *     --label HA-2026-admissions --checks source-data/dualcheck-HA-2026-admissions.json [--version 2026-12-04]
 *
 * --checks  双方法比对结果，可给多次；有问题的记录在审核台标红，也不会被 approve-machine-checked.mjs 启用。
 *           比对结果里 summary.rowCountMatch 不是 true 时拒绝导入（两种方法行数对不上，说明切表有问题）。
 * 一个数据包只能是一个省份、一个年份。重复执行是安全的：同一快照内已存在的候选会跳过。
 */
import fs from 'node:fs';
import { createD1 } from './d1-shim.mjs';
import { buildCandidateSnapshot, stageCandidates } from '../server-api/fact-importer.mjs';

const [dbPath, recordsPath, ...rest] = process.argv.slice(2);
const opt = name => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : ''; };
const checkFiles = rest.flatMap((a, i) => (a === '--checks' && rest[i + 1] ? [rest[i + 1]] : []));
if (!dbPath || !recordsPath || !opt('label') || !checkFiles.length) {
  console.error('用法：import-admissions.mjs <db> <records.json> --label <快照标签> --checks <双方法比对结果> [--checks ...] [--version YYYY-MM-DD]');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(recordsPath, 'utf8'));
if (data.meta?.recordType !== 'admission_history' || !Array.isArray(data.records)) throw new Error('不是历史投档数据包（meta.recordType 应为 admission_history）');
const provinces = new Set(data.records.map(r => r.scope.provinceCode));
const years = new Set(data.records.map(r => r.scope.year));
if (provinces.size !== 1 || years.size !== 1) throw new Error(`一个数据包只能有一个省份和一个年份，实际：${[...provinces]} / ${[...years]}`);
const ids = new Set();
for (const r of data.records) {
  if (ids.has(r.recordId)) throw new Error('记录编号重复：' + r.recordId);
  ids.add(r.recordId);
  if (!r.source?.url || !r.source?.publisher || !r.source?.locator) throw new Error('记录缺来源：' + r.recordId);
}

const checks = {};
for (const file of checkFiles) {
  const check = JSON.parse(fs.readFileSync(file, 'utf8'));
  // 扫描件（deploy/extract-admissions-ocr.mjs）几份 OCR 行数本来就不一样，改看 rowsVerified：每页行数符合表格结构，只有一份读法读到的行逐行标出
  if (check.summary && check.summary.rowCountMatch !== true && check.summary.rowsVerified !== true) throw new Error(`${file}：两种方法的行数对不上（rowCountMatch=${check.summary.rowCountMatch}），拒绝导入`);
  for (const [id, list] of Object.entries(check.issues || {})) checks[id] = [...new Set([...(checks[id] || []), ...list])];
}
const unknown = Object.keys(checks).filter(id => !ids.has(id));
if (unknown.length) throw new Error(`比对结果里有 ${unknown.length} 个记录编号不在数据包里（例如 ${unknown[0]}），数据包和比对结果不是同一次提取`);

const version = opt('version') || new Date().toISOString().slice(0, 10);
const db = createD1(dbPath);
const columns = (await db.prepare('PRAGMA table_info(official_fact_candidates)').all()).results.map(c => c.name);
if (!columns.includes('check_flags')) throw new Error('数据库还没有 check_flags 列，请先运行 deploy/migrate.mjs');

const snapshot = buildCandidateSnapshot({ admissions: data.records, version, label: opt('label'), checks, manifestUrl: data.meta.source?.url || data.records[0].source.url });
console.log(`快照 ${snapshot.version}：${snapshot.candidateCount} 条候选，机器核对标记 ${Object.keys(checks).length} 条`);
console.log('示例原文：' + snapshot.candidates[0].claim);
const t0 = Date.now();
const result = await stageCandidates(db, snapshot, new Date().toISOString(), { batchSize: 1000 });
const counted = (await db.prepare('SELECT COUNT(*) AS n, SUM(CASE WHEN check_flags IS NOT NULL THEN 1 ELSE 0 END) AS flagged FROM official_fact_candidates WHERE snapshot_id = ?').bind(result.snapshotId).all()).results[0];
console.log(`完成：${result.snapshotId}，库中该快照候选 ${counted.n} 条（带机器标记 ${counted.flagged || 0} 条），用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
db.close();
