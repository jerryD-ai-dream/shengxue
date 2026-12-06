/**
 * 把一个库里已经人工审核过的候选结论，迁移到另一个库（例如把在本地沙箱里逐页核对过的结果带到正式库）。
 * 按“数据包里的记录编号 + 内容哈希”匹配：快照日期不同也能对上；内容有任何变化就不迁移。
 * 只迁移逐条/逐页人工审核的结论，不迁移“抽查后批量通过”的记录（那一步要在正式库里重新抽查）。
 *
 * 导出：node --experimental-sqlite deploy/carry-reviews.mjs export <源库> <输出.json> [--label SD-2027-requirements]
 * 导入：node --experimental-sqlite deploy/carry-reviews.mjs import <目标库> <输入.json> <审核员登录名>
 */
import fs from 'node:fs';
import { createD1 } from './d1-shim.mjs';
import { reviewCandidate } from '../server-api/fact-review.mjs';

const [mode, dbPath, file, extra, ...rest] = process.argv.slice(2);
const opt = name => { const all = [extra, ...rest]; const i = all.indexOf('--' + name); return i >= 0 ? all[i + 1] : ''; };
const recordId = candidateId => candidateId.slice(candidateId.indexOf(':') + 1);
const labelOf = snapshotId => snapshotId.replace(/^snapshot:/, '').replace(/@.*$/, '');

if (mode === 'export' && dbPath && file) {
  const db = createD1(dbPath);
  const label = opt('label');
  const rows = (await db.prepare(`SELECT c.id, c.snapshot_id, c.content_sha256, c.review_status, c.review_note, c.reviewed_at, u.login_name
      FROM official_fact_candidates c LEFT JOIN users u ON u.id = c.reviewed_by
      WHERE c.review_status IN ('approved', 'rejected') AND c.source_page IS NOT NULL AND (c.review_note IS NULL OR c.review_note NOT LIKE '随机抽查%')`).all()).results
    .filter(r => !label || labelOf(r.snapshot_id) === label);
  const decisions = rows.map(r => ({ label: labelOf(r.snapshot_id), recordId: recordId(r.id), contentSha256: r.content_sha256, status: r.review_status, note: r.review_note, reviewedAt: r.reviewed_at, reviewer: r.login_name }));
  fs.writeFileSync(file, JSON.stringify({ exportedAt: new Date().toISOString(), count: decisions.length, decisions }, null, 1));
  console.log(`导出 ${decisions.length} 条人工审核结论 → ${file}`);
  db.close();
} else if (mode === 'import' && dbPath && file && extra) {
  const db = createD1(dbPath);
  const reviewer = (await db.prepare('SELECT id FROM users WHERE login_name = ?').bind(extra).all()).results?.[0];
  if (!reviewer) throw new Error('目标库里没有这个审核员登录名：' + extra);
  const { decisions } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = { applied: 0, alreadyReviewed: 0, notFound: 0, contentChanged: 0 };
  const snapshotsByLabel = new Map();
  for (const label of new Set(decisions.map(d => d.label))) {
    const ids = (await db.prepare('SELECT id FROM official_fact_snapshots WHERE id LIKE ?').bind(`snapshot:${label}@%`).all()).results.map(r => r.id.replace(/^snapshot:/, ''));
    snapshotsByLabel.set(label, ids);
  }
  const lookup = db.prepare('SELECT id, content_sha256, review_status FROM official_fact_candidates WHERE id = ? LIMIT 1');
  for (const d of decisions) {
    let found = null;
    for (const version of snapshotsByLabel.get(d.label) || []) { found = (await lookup.bind(`${version}:${d.recordId}`).all()).results?.[0]; if (found) break; }
    if (!found) { result.notFound++; continue; }
    if (found.content_sha256 !== d.contentSha256) { result.contentChanged++; continue; }
    if (found.review_status !== 'pending') { result.alreadyReviewed++; continue; }
    const note = `${d.note || '人工核对'}（${d.reviewedAt?.slice(0, 10) || ''} 由 ${d.reviewer || '审核员'} 在另一环境核对，迁移至此）`.slice(0, 1000);
    await reviewCandidate(db, { candidateId: found.id, reviewerId: reviewer.id, input: { status: d.status, note, confirmedSource: true } });
    result.applied++;
  }
  console.log('迁移结果：', result);
  db.close();
} else {
  console.error('用法：\n  carry-reviews.mjs export <源库> <输出.json> [--label 快照标签]\n  carry-reviews.mjs import <目标库> <输入.json> <审核员登录名>');
  process.exit(1);
}
