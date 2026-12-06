import { ReportInputError } from './ai-report.mjs';

const KINDS = new Set(['feedback', 'beta_admission', 'province_request']);
const clip = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

// 反馈与内测登记：不强制登录；登录了就顺带记下账户，方便回访。
export async function submitFeedback(db, userId, input = {}) {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '反馈服务暂不可用。');
  const kind = KINDS.has(input.kind) ? input.kind : 'feedback';
  const message = clip(input.message, 2000);
  const contact = clip(input.contact, 60);
  const provinceCode = /^[A-Z]{2}$/.test(String(input.provinceCode || '')) ? input.provinceCode : null;
  if (kind === 'feedback' && !message) throw new ReportInputError('FEEDBACK_EMPTY', '请填写遇到的问题或建议。');
  if (kind !== 'feedback' && !contact && !userId) throw new ReportInputError('CONTACT_REQUIRED', '请留下手机号或微信号，开放时才能通知你；也可以先登录再登记。');
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO feedback (id, user_id, kind, topic, province_code, message, contact, page, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`)
    .bind(id, userId || null, kind, clip(input.topic, 40) || null, provinceCode, message || (kind === 'beta_admission' ? '登记高三内测' : '希望开通本省'), contact || null, clip(input.page, 200) || null, new Date().toISOString()).run();
  return { id };
}

export async function listFeedback(db, { status = 'new', limit = 100 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const filter = status === 'all' ? '' : 'WHERE f.status = ?';
  const values = status === 'all' ? [max] : [status === 'done' ? 'done' : 'new', max];
  const result = await db.prepare(`SELECT f.id, f.kind, f.topic, f.province_code AS provinceCode, f.message, f.contact, f.page, f.status, f.created_at AS createdAt,
      u.login_name AS loginName, u.contact_phone AS accountPhone
    FROM feedback f LEFT JOIN users u ON u.id = f.user_id ${filter} ORDER BY f.created_at DESC LIMIT ?`).bind(...values).all();
  return result?.results || [];
}

export async function markFeedbackDone(db, id) {
  await db.prepare("UPDATE feedback SET status = 'done' WHERE id = ?").bind(String(id || '')).run();
  return { id };
}
