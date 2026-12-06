import { ReportInputError } from './ai-report.mjs';

// 管理员“客户”页：注册用户、留下的联系方式、生成和开通情况。只读。
const all = async (db, sql, values = []) => (await db.prepare(sql).bind(...values).all())?.results || [];
const one = async (db, sql, values = []) => (await all(db, sql, values))[0] || {};

export async function customerStats(db, now = new Date()) {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '数据库尚未连接。');
  const iso = now.toISOString();
  const day = new Date(now - 864e5).toISOString(), week = new Date(now - 7 * 864e5).toISOString();
  const users = await one(db, `SELECT COUNT(*) AS total, SUM(created_at > ?) AS day, SUM(created_at > ?) AS week,
      SUM(COALESCE(contact_phone, '') <> '') AS withPhone FROM users`, [day, week]);
  const reports = await one(db, `SELECT COUNT(*) AS total, COUNT(DISTINCT user_id) AS users, SUM(created_at > ?) AS week FROM reports`, [week]);
  const unlocked = await one(db, `SELECT COUNT(DISTINCT user_id) AS users FROM entitlements
      WHERE status = 'active' AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?)`, [iso, iso]);
  const paid = await one(db, `SELECT COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS cents FROM orders WHERE status = 'paid'`);
  const redeemed = await one(db, `SELECT COUNT(*) AS n FROM redemption_codes WHERE redeemed_at IS NOT NULL AND revoked_at IS NULL`);
  const leads = await all(db, `SELECT kind, COUNT(*) AS total, SUM(status = 'new') AS fresh FROM feedback GROUP BY kind`);
  const n = value => Number(value || 0);
  return {
    users: { total: n(users.total), day: n(users.day), week: n(users.week), withPhone: n(users.withPhone) },
    reports: { total: n(reports.total), users: n(reports.users), week: n(reports.week) },
    unlockedUsers: n(unlocked.users),
    paid: { orders: n(paid.orders), cents: n(paid.cents) },
    redeemed: n(redeemed.n),
    leads: Object.fromEntries(leads.map(row => [row.kind, { total: n(row.total), fresh: n(row.fresh) }])),
  };
}

export async function listCustomers(db, { q = '', page = 1, pageSize = 50, now = new Date() } = {}) {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '数据库尚未连接。');
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 5000);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
  const term = String(q || '').trim().slice(0, 40);
  const like = `%${term.replace(/[\\%_]/g, c => '\\' + c)}%`;
  const where = term ? `WHERE u.login_name LIKE ? ESCAPE '\\' OR u.contact_phone LIKE ? ESCAPE '\\'` : '';
  const filter = term ? [like, like] : [];
  const iso = now.toISOString();
  const total = Number((await one(db, `SELECT COUNT(*) AS n FROM users u ${where}`, filter)).n || 0);
  const rows = await all(db, `SELECT u.login_name AS loginName, u.contact_phone AS contactPhone, u.created_at AS createdAt,
      (SELECT COUNT(*) FROM reports r WHERE r.user_id = u.id) AS reports,
      (SELECT MAX(r.created_at) FROM reports r WHERE r.user_id = u.id) AS lastReportAt,
      (SELECT GROUP_CONCAT(DISTINCT r.province_code) FROM reports r WHERE r.user_id = u.id) AS provinces,
      (SELECT GROUP_CONCAT(p.name || CASE WHEN e.province_code IS NOT NULL THEN '·' || e.province_code ELSE '' END, '；')
         FROM entitlements e JOIN products p ON p.id = e.product_id
         WHERE e.user_id = u.id AND e.status = 'active' AND e.starts_at <= ? AND (e.ends_at IS NULL OR e.ends_at > ?)) AS unlocked,
      (SELECT COALESCE(SUM(o.amount_cents), 0) FROM orders o WHERE o.user_id = u.id AND o.status = 'paid') AS paidCents,
      (SELECT COUNT(*) FROM feedback f WHERE f.user_id = u.id) AS feedback,
      (SELECT GROUP_CONCAT(role) FROM user_roles ur WHERE ur.user_id = u.id) AS roles
    FROM users u ${where} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`, [iso, iso, ...filter, size, offset]);
  return { total, page: Math.max(Number(page) || 1, 1), pageSize: size, items: rows.map(row => ({ ...row, reports: Number(row.reports || 0), paidCents: Number(row.paidCents || 0), feedback: Number(row.feedback || 0) })) };
}
