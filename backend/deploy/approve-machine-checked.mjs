/**
 * 不做人工抽查，直接启用一个快照里机器比对全部通过的候选结论（运营者决定后执行）。
 * - 只处理仍是 pending、且没有机器标记（check_flags 为空）的行；已经人工审核过的行一律不动。
 * - 机器标记为“重复”的行驳回（同样内容的另一条会被启用），其他带标记的行留在待审核里，需要人工看。
 * - 每条的审核备注写明“机器比对通过，未经人工抽查”，审计日志记 fact_machine_approved，方便日后追溯或回滚。
 *
 * 用法：node --experimental-sqlite deploy/approve-machine-checked.mjs <数据库> --label SD-2027-requirements [--label ...] --by <登录名> [--method "核对方式说明"]
 * 回滚：把 review_note LIKE '机器比对通过%' 的候选改回 pending，并删除对应的 'reviewed:' || id 事实。
 */
import { createD1 } from './d1-shim.mjs';

const args = process.argv.slice(2);
const dbPath = args[0];
const labels = args.flatMap((a, i) => (a === '--label' ? [args[i + 1]] : []));
const by = args[args.indexOf('--by') + 1];
// --method：这批数据实际做过哪些机器核对，写进每条的审核备注。默认是山东、浙江 PDF 的核对方式。
const method = args.includes('--method') ? args[args.indexOf('--method') + 1] : '官方 PDF 页内核对＋逐行/双方法比对一致';
if (!dbPath || !labels.length || args.indexOf('--by') < 0 || !by) {
  console.error('用法：approve-machine-checked.mjs <数据库> --label 快照标签 [--label ...] --by <登录名>');
  process.exit(1);
}

const db = createD1(dbPath);
const one = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results?.[0];
const all = async (sql, ...b) => (await db.prepare(sql).bind(...b).all()).results || [];

const user = await one('SELECT id FROM users WHERE login_name = ?', by);
if (!user) throw new Error('数据库里没有这个登录名：' + by);

for (const label of labels) {
  const snapshots = await all('SELECT id FROM official_fact_snapshots WHERE id LIKE ? ORDER BY id', `snapshot:${label}@%`);
  if (!snapshots.length) { console.log(`${label}：没有找到快照，跳过`); continue; }
  for (const { id: snapshotId } of snapshots) {
    const now = new Date().toISOString();
    const where = "snapshot_id = ? AND review_status = 'pending' AND check_flags IS NULL";
    const eligible = (await one(`SELECT COUNT(*) n FROM official_fact_candidates WHERE ${where}`, snapshotId)).n;
    const dupes = await all("SELECT id, check_flags FROM official_fact_candidates WHERE snapshot_id = ? AND review_status = 'pending' AND check_flags LIKE '%重复%'", snapshotId);
    const note = `机器比对通过（${method}），未经人工抽查；由 ${by} 决定直接启用。`;
    const statements = [
      db.prepare(`INSERT OR IGNORE INTO official_facts (id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, checked_at, verification_status, priority, active, created_at)
        SELECT 'reviewed:' || id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, ?, 'human_verified', 100, 1, ? FROM official_fact_candidates WHERE ${where}`).bind(now, now, snapshotId),
      db.prepare(`UPDATE official_fact_candidates SET review_status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE ${where}`).bind(user.id, now, note, snapshotId),
      ...dupes.map(d => db.prepare("UPDATE official_fact_candidates SET review_status = 'rejected', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ? AND review_status = 'pending'")
        .bind(user.id, now, `重复行，不启用：${JSON.parse(d.check_flags).join('；')}（另一条已启用）`, d.id)),
      db.prepare("UPDATE official_fact_snapshots SET status = 'published' WHERE id = ? AND status IN ('draft', 'reviewed')").bind(snapshotId),
      db.prepare("INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'fact_machine_approved', 'official_fact_snapshot', ?, ?, ?)")
        .bind(crypto.randomUUID(), user.id, snapshotId, JSON.stringify({ approved: eligible, duplicatesRejected: dupes.length, humanSampled: false }), now),
    ];
    await db.batch(statements);
    const left = (await one("SELECT COUNT(*) n FROM official_fact_candidates WHERE snapshot_id = ? AND review_status = 'pending'", snapshotId)).n;
    console.log(`${snapshotId}：启用 ${eligible} 条，驳回重复 ${dupes.length} 条，仍待人工 ${left} 条`);
  }
}
db.close();
