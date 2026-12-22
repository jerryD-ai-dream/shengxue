const encoder = new TextEncoder();
const bytes = value => Uint8Array.from(value, char => char.charCodeAt(0));
const b64url = value => btoa(typeof value === 'string' ? value : String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const fromB64url = value => atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
const constantTimeEqual = (a, b) => { if (a.length !== b.length) return false; let different = 0; for (let i = 0; i < a.length; i += 1) different |= a.charCodeAt(i) ^ b.charCodeAt(i); return different === 0; };

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
}

export function readCookie(request, name) {
  const pair = (request.headers.get('cookie') || '').split(';').map(item => item.trim()).find(item => item.startsWith(`${name}=`));
  return pair ? pair.slice(name.length + 1) : null;
}

export async function createSession(userId, secret, now = Date.now(), ttlSeconds = 60 * 60 * 24 * 14) {
  if (!secret || secret.length < 32) throw new Error('SESSION_SIGNING_SECRET must be at least 32 characters');
  const payload = b64url(JSON.stringify({ v: 1, uid: userId, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + ttlSeconds }));
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifySession(token, secret, now = Date.now()) {
  if (!token || !secret) return null;
  const [payload, signature, ...extra] = token.split('.');
  if (!payload || !signature || extra.length || !constantTimeEqual(await hmac(secret, payload), signature)) return null;
  try {
    const value = JSON.parse(fromB64url(payload));
    return value?.v === 1 && typeof value.uid === 'string' && value.uid && Number.isInteger(value.exp) && value.exp > Math.floor(now / 1000) ? value : null;
  } catch { return null; }
}

// 报告 PDF 的临时下载链接：微信会把下载转到手机自带浏览器，那里没有登录状态，所以链接本身带签名，10 分钟后失效。
// v 写成 'pdf'，不会被 verifySession 当成登录凭证，登录凭证也不能当下载链接用。
export async function createPdfLink({ userId, reportId }, secret, now = Date.now(), ttlSeconds = 600) {
  if (!secret || secret.length < 32) throw new Error('SESSION_SIGNING_SECRET must be at least 32 characters');
  const payload = b64url(JSON.stringify({ v: 'pdf', uid: userId, rid: reportId, exp: Math.floor(now / 1000) + ttlSeconds }));
  return `${payload}.${await hmac(secret, payload)}`;
}
export async function verifyPdfLink(token, secret, now = Date.now()) {
  if (!token || !secret) return null;
  const [payload, signature, ...extra] = token.split('.');
  if (!payload || !signature || extra.length || !constantTimeEqual(await hmac(secret, payload), signature)) return null;
  try {
    const value = JSON.parse(fromB64url(payload));
    return value?.v === 'pdf' && typeof value.uid === 'string' && typeof value.rid === 'string' && Number.isInteger(value.exp) && value.exp > Math.floor(now / 1000) ? value : null;
  } catch { return null; }
}

export const sessionCookie = (token, secure = true) => `gaokao_session=${token}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 14}`;
// 备案期间站点只有 HTTP：浏览器会拒绝 http 页面设置带 Secure 的 cookie，退出登录就会静默失效。
// 所以清除时与下发时一样，按当前协议决定是否带 Secure。
export const clearSessionCookie = (secure = true) => `gaokao_session=; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax; Path=/; Max-Age=0`;
