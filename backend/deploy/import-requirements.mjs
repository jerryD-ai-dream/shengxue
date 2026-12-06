/**
 * 把逐专业选科要求数据包导入审核队列（official_fact_candidates，状态 pending）。
 * 导入后不会进入 AI 报告，必须在审核台人工通过。
 *
 * 用法：
 *   node --experimental-sqlite deploy/import-requirements.mjs <db> <records.json> \
 *     --label SD-2027-requirements --year-label 2027年及以后 \
 *     [--checks crosscheck-SD.json --checks rowcheck-SD.json] [--review-pdf source-pdfs/SD-2027-requirements.pdf] [--version 2026-12-04]
 *
 * --checks      机器核对结果（crosscheck / rowcheck / dualcheck 的输出），可给多次；有问题的记录在审核台标红，也不参与批量通过
 * --review-pdf  审核台“对照原文”打开的官方 PDF 副本（相对网站根目录）
 * 重复执行是安全的：同一快照内已存在的候选会跳过。
 */
import fs from 'node:fs';
import { createD1 } from './d1-shim.mjs';
import { buildCandidateSnapshot, stageCandidates } from '../server-api/fact-importer.mjs';

const [dbPath, recordsPath, ...rest] = process.argv.slice(2);
const opt = name => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : ''; };
if (!dbPath || !recordsPath || !opt('label')) {
  console.error('用法：import-requirements.mjs <db> <records.json> --label <快照标签> --year-label <适用届别> [--checks 文件] [--review-pdf 路径] [--version YYYY-MM-DD]');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(recordsPath, 'utf8'));
if (data.meta?.recordType !== 'program_requirement' || !Array.isArray(data.records)) throw new Error('不是逐专业选科要求数据包（meta.recordType 应为 program_requirement）');
const provinces = new Set(data.records.map(r => r.province));
if (provinces.size !== 1) throw new Error('一个数据包只能包含一个省份，实际：' + [...provinces].join(','));
// --checks 可以给多次（如 crosscheck + rowcheck/dualcheck），同一条记录的问题合并。
const checks = {};
rest.forEach((arg, i) => {
  if (arg !== '--checks' || !rest[i + 1]) return;
  for (const [id, list] of Object.entries(JSON.parse(fs.readFileSync(rest[i + 1], 'utf8')).issues || {})) checks[id] = [...new Set([...(checks[id] || []), ...list])];
});
const reviewPdf = opt('review-pdf');
const version = opt('version') || new Date().toISOString().slice(0, 10);

const db = createD1(dbPath);
const columns = (await db.prepare('PRAGMA table_info(official_fact_candidates)').all()).results.map(c => c.name);
if (!columns.includes('source_page')) throw new Error('数据库还没有 0017 迁移，请先运行 deploy/migrate.mjs');

const snapshot = buildCandidateSnapshot({
  requirements: data.records, version, label: opt('label'), yearLabel: opt('year-label'), checks,
  extraPayload: reviewPdf ? { reviewCopy: reviewPdf } : null,
  manifestUrl: data.records[0]?.source?.url || '',
});
console.log(`快照 ${snapshot.version}：${snapshot.candidateCount} 条候选，机器核对标记 ${Object.keys(checks).length} 条`);
console.log('示例原文：' + snapshot.candidates[0].claim);
const t0 = Date.now();
let last = 0;
const result = await stageCandidates(db, snapshot, new Date().toISOString(), {
  batchSize: 1000,
  onProgress: (done, total) => { if (done - last >= 10000 || done === total) { last = done; console.log(`  已写入 ${done}/${total}`); } },
});
const counted = (await db.prepare('SELECT COUNT(*) AS n FROM official_fact_candidates WHERE snapshot_id = ?').bind(result.snapshotId).all()).results[0].n;
console.log(`完成：${result.snapshotId}，库中该快照候选 ${counted} 条，用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
db.close();
