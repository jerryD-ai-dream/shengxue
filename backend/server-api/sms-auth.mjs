import { callerHash, codeHash, sendAliyunVerificationSms, sixDigitCode } from './aliyun-sms.mjs';
import { ReportInputError } from './ai-report.mjs';

const dbRows = async (db, sql, values) => { const result = await db.prepare(sql).bind(...values).all(); return result?.results || []; };
const nowIso = now => new Date(now).toISOString();
const laterIso = (now, ms) => new Date(now + ms).toISOString();

async function acquireLimit(db, scope, now, delayMs) {
  const result = await db.prepare(`INSERT INTO sms_rate_limits (scope_key, next_allowed_at, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(scope_key) DO UPDATE SET next_allowed_at = excluded.next_allowed_at, updated_at = excluded.updated_at
    WHERE sms_rate_limits.next_allowed_at <= excluded.updated_at`).bind(scope, laterIso(now, delayMs), nowIso(now)).run();
  if (!result?.meta?.changes) throw new ReportInputError('SMS_RATE_LIMITED', '操作过于频繁，请稍后再试。');
}

export async function sendVerificationCode({ db, env, phone, clientIp, now = Date.now(), fetcher }) {
  if (!db?.prepare || !env.SMS_CODE_PEPPER) throw new ReportInputError('SMS_NOT_CONFIGURED', '短信验证暂未开放。');
  const phoneHash = await callerHash(phone, env.SMS_CODE_PEPPER);
  const ipHash = await callerHash(clientIp, env.SMS_CODE_PEPPER);
  await acquireLimit(db, `phone:${phoneHash}`, now, 60_000);
  await acquireLimit(db, `ip:${ipHash}`, now, 60_000);
  const recent = await dbRows(db, 'SELECT COUNT(*) AS total FROM sms_challenges WHERE phone = ? AND created_at >= ?', [phone, laterIso(now, -24 * 60 * 60 * 1000)]);
  if (Number(recent[0]?.total || 0) >= 10) throw new ReportInputError('SMS_DAILY_LIMIT', '该手机号今日验证码请求次数已达上限，请明日再试。');
  const code = sixDigitCode();
  const sent = await sendAliyunVerificationSms({ accessKeyId: env.ALIYUN_ACCESS_KEY_ID, accessKeySecret: env.ALIYUN_ACCESS_KEY_SECRET, signName: env.ALIYUN_SMS_SIGN_NAME, templateCode: env.ALIYUN_SMS_TEMPLATE_CODE }, phone, code, fetcher);
  await db.prepare(`INSERT INTO sms_challenges (id, phone, purpose, code_hash, expires_at, attempts, requester_hash, provider_request_id, created_at)
    VALUES (?, ?, 'login', ?, ?, 0, ?, ?, ?)`)
    .bind(crypto.randomUUID(), phone, await codeHash({ phone, code, pepper: env.SMS_CODE_PEPPER }), laterIso(now, 5 * 60 * 1000), ipHash, sent.requestId, nowIso(now)).run();
  return { expiresInSeconds: 300 };
}

export async function verifyVerificationCode({ db, env, phone, code, now = Date.now() }) {
  if (!db?.prepare || !env.SMS_CODE_PEPPER) throw new ReportInputError('SMS_NOT_CONFIGURED', '短信验证暂未开放。');
  const rows = await dbRows(db, `SELECT id, code_hash, expires_at, attempts FROM sms_challenges
    WHERE phone = ? AND purpose = 'login' AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`, [phone]);
  const challenge = rows[0];
  if (!challenge || new Date(challenge.expires_at).getTime() <= now) throw new ReportInputError('SMS_CODE_EXPIRED', '验证码已失效，请重新获取。');
  if (Number(challenge.attempts) >= 5) throw new ReportInputError('SMS_CODE_LOCKED', '验证码错误次数过多，请重新获取。');
  const matches = challenge.code_hash === await codeHash({ phone, code, pepper: env.SMS_CODE_PEPPER });
  if (!matches) {
    await db.prepare('UPDATE sms_challenges SET attempts = attempts + 1 WHERE id = ? AND consumed_at IS NULL').bind(challenge.id).run();
    throw new ReportInputError('SMS_CODE_INVALID', '验证码不正确。');
  }
  const consumed = await db.prepare('UPDATE sms_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL').bind(nowIso(now), challenge.id).run();
  if (!consumed?.meta?.changes) throw new ReportInputError('SMS_CODE_CONSUMED', '验证码已使用，请重新获取。');
  const users = await dbRows(db, 'SELECT id FROM users WHERE phone = ? LIMIT 1', [phone]);
  const userId = users[0]?.id || crypto.randomUUID();
  if (!users[0]) await db.prepare(`INSERT INTO users (id, phone, phone_verified_at, consented_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(userId, phone, nowIso(now), nowIso(now), nowIso(now), nowIso(now)).run();
  else await db.prepare('UPDATE users SET phone_verified_at = ?, updated_at = ? WHERE id = ?').bind(nowIso(now), nowIso(now), userId).run();
  return { userId };
}
