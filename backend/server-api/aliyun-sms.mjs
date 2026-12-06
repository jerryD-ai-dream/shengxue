const encoder = new TextEncoder();
const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
const sha256 = async value => hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
const hmac = async (secret, value) => {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
};
const rfc3986 = value => encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
const iso = value => new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function sixDigitCode(random = crypto.getRandomValues(new Uint32Array(1))[0]) {
  // Rejection sampling avoids modulo bias for the six digit space.
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000;
  if (random >= limit) return sixDigitCode();
  return String(random % 1_000_000).padStart(6, '0');
}

export async function codeHash({ phone, code, pepper }) {
  if (!pepper || pepper.length < 32) throw new Error('SMS_CODE_PEPPER must be at least 32 characters');
  return sha256(`gaokao-sms-v1\n${pepper}\n${phone}\n${code}`);
}

export async function callerHash(value, pepper) { return sha256(`gaokao-sms-caller-v1\n${pepper}\n${value || 'unknown'}`); }

export async function signedAliyunSmsRequest({ accessKeyId, accessKeySecret, phone, signName, templateCode, code, now = Date.now(), nonce = crypto.randomUUID() }) {
  if (!accessKeyId || !accessKeySecret || !signName || !templateCode) throw new Error('Aliyun SMS is not configured');
  const host = 'dysmsapi.aliyuncs.com';
  const params = new URLSearchParams({ PhoneNumbers: phone, SignName: signName, TemplateCode: templateCode, TemplateParam: JSON.stringify({ code }) });
  const canonicalQuery = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${rfc3986(key)}=${rfc3986(value)}`).join('&');
  const payloadHash = await sha256('');
  const headers = {
    host,
    'x-acs-action': 'SendSms',
    'x-acs-content-sha256': payloadHash,
    'x-acs-date': iso(now),
    'x-acs-signature-nonce': nonce,
    'x-acs-version': '2017-05-25',
  };
  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonicalHeaders = Object.keys(headers).sort().map(key => `${key}:${headers[key].trim()}\n`).join('');
  const canonicalRequest = `POST\n/\n${canonicalQuery}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const signature = await hmac(accessKeySecret, `ACS3-HMAC-SHA256\n${await sha256(canonicalRequest)}`);
  return { url: `https://${host}/?${canonicalQuery}`, headers: { ...headers, authorization: `ACS3-HMAC-SHA256 Credential=${accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}` } };
}

export async function sendAliyunVerificationSms(config, phone, code, fetcher = fetch) {
  const request = await signedAliyunSmsRequest({ ...config, phone, code });
  const response = await fetcher(request.url, { method: 'POST', headers: request.headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.Code !== 'OK') {
    const error = new Error('短信发送失败，请稍后再试。');
    error.code = body.Code || `HTTP_${response.status}`;
    error.requestId = body.RequestId || null;
    throw error;
  }
  return { requestId: body.RequestId || null, bizId: body.BizId || null };
}
