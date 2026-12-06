/**
 * approve-machine-checked.mjs 写的审核备注是按选科要求 PDF 写的（“官方 PDF 页内核对＋逐行/双方法比对一致”）。
 * 历史投档表的核对方法不同（xls 是 SheetJS 与 Excel 两种读法逐格比对；PDF 是文字坐标与表格线两种切表方法），
 * 本脚本在批量启用之后，把该快照里机器启用的候选的备注改成实际用的方法，仍以“机器比对通过”开头，回滚方法不变。
 *
 * 用法：node --experimental-sqlite deploy/note-admission-approvals.mjs <db> --label HA-2026-admissions --method xls|pdf
 */
import { createD1 } from './d1-shim.mjs';

const args = process.argv.slice(2);
const dbPath = args[0];
const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : ''; };
const METHODS = {
  xls: '官方 xls 原件分别用 SheetJS 和 Excel 两种方式读取，逐行逐单元格一致，行数一致',
  pdf: '官方 PDF 用文字坐标和表格线两种独立方法切表，逐行逐字段一致，行数一致',
};
if (!dbPath || !opt('label') || !METHODS[opt('method')]) { console.error('用法：note-admission-approvals.mjs <db> --label <快照标签> --method xls|pdf'); process.exit(1); }
const db = createD1(dbPath);
const rows = (await db.prepare("SELECT id, review_note FROM official_fact_candidates WHERE snapshot_id LIKE ? AND review_status = 'approved' AND review_note LIKE '机器比对通过（官方 PDF 页内核对%'").bind(`snapshot:${opt('label')}@%`).all()).results || [];
const byNote = new Map();
for (const r of rows) {
  const who = (r.review_note.match(/由 (.+?) 决定直接启用/) || [])[1] || '运营者';
  const note = `机器比对通过（${METHODS[opt('method')]}），未经人工抽查；由 ${who} 决定直接启用。`;
  if (!byNote.has(note)) byNote.set(note, []);
  byNote.get(note).push(r.id);
}
for (const [note, ids] of byNote) {
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    await db.batch([db.prepare(`UPDATE official_fact_candidates SET review_note = ? WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(note, ...chunk)]);
  }
  console.log(`${opt('label')}：${ids.length} 条备注改为“${note}”`);
}
if (!rows.length) console.log(`${opt('label')}：没有需要改的备注`);
db.close();
