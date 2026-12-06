/**
 * 撤回一个历史投档快照：删除它启用的事实（'reviewed:' || 候选 id）、候选和快照本身，审计日志保留并新增一条撤回记录。
 * 只要快照里有人工审核过的候选（审核备注不是“机器比对通过…”/“重复行…”），就拒绝执行，避免丢掉人工结论。
 *
 * 用法：node --experimental-sqlite deploy/rollback-admission-snapshot.mjs <db> --label ZJ-2026-admissions --by <登录名>
 */
import { createD1 } from './d1-shim.mjs';

const args = process.argv.slice(2);
const dbPath = args[0];
const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : ''; };
if (!dbPath || !opt('label') || !opt('by')) { console.error('用法：rollback-admission-snapshot.mjs <db> --label <快照标签> --by <登录名>'); process.exit(1); }
if (!/-admissions$/.test(opt('label'))) throw new Error('只用于历史投档快照（标签以 -admissions 结尾）');
const db = createD1(dbPath);
const all = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results || [];
const user = (await all('SELECT id FROM users WHERE login_name = ?', opt('by')))[0];
if (!user) throw new Error('数据库里没有这个登录名：' + opt('by'));
for (const { id: snapshotId } of await all('SELECT id FROM official_fact_snapshots WHERE id LIKE ?', `snapshot:${opt('label')}@%`)) {
  const human = (await all("SELECT COUNT(*) n FROM official_fact_candidates WHERE snapshot_id = ? AND review_status <> 'pending' AND COALESCE(review_note, '') NOT LIKE '机器比对通过%' AND COALESCE(review_note, '') NOT LIKE '重复行%'", snapshotId))[0].n;
  if (human) { console.log(`${snapshotId}：有 ${human} 条人工审核结论，拒绝撤回`); continue; }
  const sampleCols = (await all('PRAGMA table_info(fact_review_samples)')).map(c => c.name);
  if (sampleCols.includes('snapshot_id') && (await all('SELECT COUNT(*) n FROM fact_review_samples WHERE snapshot_id = ?', snapshotId))[0].n) { console.log(`${snapshotId}：已经抽过随机抽查页，拒绝撤回`); continue; }
  const counts = (await all('SELECT (SELECT COUNT(*) FROM official_facts WHERE snapshot_id = ?) facts, (SELECT COUNT(*) FROM official_fact_candidates WHERE snapshot_id = ?) candidates', snapshotId, snapshotId))[0];
  await db.batch([
    db.prepare('DELETE FROM official_facts WHERE snapshot_id = ?').bind(snapshotId),
    db.prepare('DELETE FROM official_fact_candidates WHERE snapshot_id = ?').bind(snapshotId),
    db.prepare('DELETE FROM official_fact_snapshots WHERE id = ?').bind(snapshotId),
    db.prepare("INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'fact_snapshot_rolled_back', 'official_fact_snapshot', ?, ?, ?)")
      .bind(crypto.randomUUID(), user.id, snapshotId, JSON.stringify(counts), new Date().toISOString()),
  ]);
  console.log(`${snapshotId}：已撤回，删除事实 ${counts.facts} 条、候选 ${counts.candidates} 条`);
}
db.close();
