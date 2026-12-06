import { ReportInputError } from './ai-report.mjs';

const encoder = new TextEncoder();
const iterations = 210_000;
const now = () => new Date().toISOString();
const encode = bytes => btoa(String.fromCharCode(...bytes));
const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));

export function normalizeLoginName(value) {
  const loginName = String(value || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{3,31}$/.test(loginName)) {
    throw new ReportInputError('INVALID_LOGIN_NAME', '账户名需为 4–32 位英文字母、数字、下划线或短横线，并以字母开头。');
  }
  return loginName;
}

// 联系手机号：注册时必填，不做短信验证（短信通道要等备案后的签名）。
export function normalizeContactPhone(value) {
  const raw = String(value ?? '').replace(/[\s-]/g, '');
  if (!raw) return null;
  if (!/^1[3-9]\d{9}$/.test(raw)) {
    throw new ReportInputError('INVALID_CONTACT_PHONE', '请填写 11 位中国大陆手机号，例如 13905381234。');
  }
  return raw;
}

function validatePassword(value) {
  const password = String(value || '');
  if (password.length < 10 || password.length > 128) {
    throw new ReportInputError('INVALID_PASSWORD', '密码须为 10–128 位。');
  }
  return password;
}

async function derive(password, salt) {
  const source = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, source, 256));
}

function equal(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left[index] ^ right[index];
  return diff === 0;
}

async function ensureDb(db) {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '账户数据库尚未连接。');
}

async function checkLimit(db, loginName) {
  const entry = (await db.prepare('SELECT window_start,attempts,locked_until FROM password_login_limits WHERE login_name=?').bind(loginName).all()).results?.[0];
  const timestamp = Date.now();
  if (entry?.locked_until && new Date(entry.locked_until).getTime() > timestamp) {
    throw new ReportInputError('LOGIN_RATE_LIMITED', '登录尝试过多，请 15 分钟后再试。');
  }
  return { windowStart: Number(entry?.window_start || 0), attempts: Number(entry?.attempts || 0), timestamp };
}

async function recordFailure(db, loginName, state) {
  const sameWindow = state.timestamp - state.windowStart < 15 * 60 * 1000;
  const attempts = sameWindow ? state.attempts + 1 : 1;
  const lockedUntil = attempts >= 5 ? new Date(state.timestamp + 15 * 60 * 1000).toISOString() : null;
  await db.prepare(`INSERT INTO password_login_limits(login_name,window_start,attempts,locked_until,updated_at)
    VALUES(?,?,?,?,?) ON CONFLICT(login_name) DO UPDATE SET window_start=excluded.window_start,attempts=excluded.attempts,locked_until=excluded.locked_until,updated_at=excluded.updated_at`)
    .bind(loginName, sameWindow ? state.windowStart : state.timestamp, attempts, lockedUntil, now()).run();
}

export async function registerPasswordAccount(db, { loginName: rawLoginName, password, consent, contactPhone: rawContactPhone }) {
  await ensureDb(db);
  if (consent !== true) throw new ReportInputError('CONSENT_REQUIRED', '请先阅读并同意隐私与服务说明。');
  const loginName = normalizeLoginName(rawLoginName);
  const cleanPassword = validatePassword(password);
  const contactPhone = normalizeContactPhone(rawContactPhone);
  if (!contactPhone) throw new ReportInputError('CONTACT_PHONE_REQUIRED', '请填写手机号，用于订单通知与售后联系。');
  const exists = (await db.prepare('SELECT id FROM users WHERE login_name=? LIMIT 1').bind(loginName).all()).results?.[0];
  if (exists) throw new ReportInputError('LOGIN_NAME_TAKEN', '该账户名已被使用，请换一个。');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(cleanPassword, salt);
  const id = crypto.randomUUID();
  const createdAt = now();
  // The legacy users table requires a non-null unique phone column. Password
  // accounts store a non-contact internal marker there; the optional contact
  // phone lives in its own column so it never collides with that marker and
  // two guardians can register separate accounts on the same number.
  await db.prepare(`INSERT INTO users(id,phone,phone_verified_at,consented_at,created_at,updated_at,login_name,password_salt,password_hash,contact_phone)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).bind(id, `account:${id}`, createdAt, createdAt, createdAt, createdAt, loginName, encode(salt), encode(hash), contactPhone).run();
  return { userId: id, loginName, hasContactPhone: Boolean(contactPhone) };
}

export async function loginWithPassword(db, { loginName: rawLoginName, password }) {
  await ensureDb(db);
  const loginName = normalizeLoginName(rawLoginName);
  const cleanPassword = validatePassword(password);
  const state = await checkLimit(db, loginName);
  const row = (await db.prepare('SELECT id,login_name,password_salt,password_hash,contact_phone FROM users WHERE login_name=? LIMIT 1').bind(loginName).all()).results?.[0];
  // 账户不存在时也做一次同等开销的哈希，避免从响应耗时判断出哪些账户名已注册。
  const hasHash = Boolean(row?.password_salt && row?.password_hash);
  const derived = await derive(cleanPassword, hasHash ? decode(row.password_salt) : new Uint8Array(16));
  const valid = hasHash && equal(derived, decode(row.password_hash));
  if (!valid) {
    await recordFailure(db, loginName, state);
    throw new ReportInputError('LOGIN_FAILED', '账户名或密码不正确。');
  }
  await db.prepare('DELETE FROM password_login_limits WHERE login_name=?').bind(loginName).run();
  // 存量账号（手机号字段上线前注册的）与后续微信扫码登录的账号都没有手机号，
  // 前端据此把它送到 bind-phone.html 补一次；已有手机号的账号直接放行。
  return { userId: row.id, loginName, hasContactPhone: Boolean(String(row.contact_phone || '').trim()) };
}

// 会话作废时间取整到秒：会话 token 里的签发时间是秒级，改密码后立刻签发的新会话不能被误判为旧会话。
const revokeNow = () => new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();

async function setPassword(db, userId, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt);
  await db.prepare('UPDATE users SET password_salt=?, password_hash=?, sessions_valid_after=?, updated_at=? WHERE id=?')
    .bind(encode(salt), encode(hash), revokeNow(), now(), userId).run();
}

// 登录状态下修改密码：必须先验证旧密码。改完之后其他设备上的登录全部失效。
export async function changePassword(db, userId, { oldPassword, newPassword }) {
  await ensureDb(db);
  if (!userId) throw new ReportInputError('AUTH_REQUIRED', '登录会话已失效，请重新登录。');
  const row = (await db.prepare('SELECT password_salt,password_hash FROM users WHERE id=? LIMIT 1').bind(userId).all()).results?.[0];
  if (!row?.password_hash) throw new ReportInputError('PASSWORD_NOT_SET', '当前账户没有设置密码。');
  const derived = await derive(String(oldPassword || ''), decode(row.password_salt));
  if (!equal(derived, decode(row.password_hash))) throw new ReportInputError('OLD_PASSWORD_WRONG', '原密码不正确。');
  const clean = validatePassword(newPassword);
  if (clean === String(oldPassword)) throw new ReportInputError('PASSWORD_UNCHANGED', '新密码不能和原密码相同。');
  await setPassword(db, userId, clean);
  return { ok: true };
}

// 忘记密码：手机号没有短信验证，不能自助找回。用户通过反馈说明情况，管理员核实（比对注册手机号）后
// 生成一个临时密码交给用户，用户登录后再自己改。
export async function adminResetPassword(db, rawLoginName) {
  await ensureDb(db);
  const loginName = normalizeLoginName(rawLoginName);
  const row = (await db.prepare('SELECT id, contact_phone FROM users WHERE login_name=? LIMIT 1').bind(loginName).all()).results?.[0];
  if (!row) throw new ReportInputError('ACCOUNT_NOT_FOUND', '没有这个账户名。');
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const temp = Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => alphabet[byte % alphabet.length]).join('');
  await setPassword(db, row.id, temp);
  await db.prepare('DELETE FROM password_login_limits WHERE login_name=?').bind(loginName).run();
  const phone = String(row.contact_phone || '');
  return { loginName, tempPassword: temp, contactPhoneMasked: phone ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : null };
}

// 退出所有设备：只作废会话，不改密码。
export async function revokeSessions(db, userId) {
  await ensureDb(db);
  await db.prepare('UPDATE users SET sessions_valid_after=?, updated_at=? WHERE id=?').bind(revokeNow(), now(), userId).run();
}

// 补充/更换手机号。注册、微信扫码首次登录、账户中心换号都走这一个入口。
export async function bindContactPhone(db, userId, rawContactPhone) {
  await ensureDb(db);
  if (!userId) throw new ReportInputError('AUTH_REQUIRED', '登录会话已失效，请重新登录。');
  const contactPhone = normalizeContactPhone(rawContactPhone);
  if (!contactPhone) throw new ReportInputError('CONTACT_PHONE_REQUIRED', '请填写手机号，用于订单通知与售后联系。');
  const row = (await db.prepare('SELECT contact_phone FROM users WHERE id=? LIMIT 1').bind(userId).all()).results?.[0];
  if (!row) throw new ReportInputError('AUTH_REQUIRED', '登录会话已失效，请重新登录。');
  if (String(row.contact_phone || '') !== contactPhone) {
    await db.prepare('UPDATE users SET contact_phone=?, updated_at=? WHERE id=?').bind(contactPhone, now(), userId).run();
  }
  return { contactPhone, masked: `${contactPhone.slice(0, 3)}****${contactPhone.slice(-4)}` };
}
