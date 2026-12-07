/**
 * 本机模拟“微信支付服务器”（仅本地联调，生产永远不会加载；由 sandbox-demo.mjs 引入）。
 *
 * - 启动时生成两对一次性密钥：商户 API 证书私钥（网站用来签请求）、微信支付公钥（模拟器用来签应答和回调）。
 * - WECHATPAY_FETCH 换成模拟接口：先用商户公钥验请求签名，再按内存订单回答下单、查单、关单、退款，
 *   应答用“微信支付公钥”对应的私钥签名 —— 网站验签、解密走的都是生产同款代码。
 * - /sandbox/wechat/pay 模拟“用户在微信里付了款”：订单改为 SUCCESS，并按 API v3 格式加密、签名后
 *   POST 回调到 /api/payments/wechat/notify。带 skipNotify=1 时不发回调，用来测“主动查单”兜底。
 */
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 8795);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const MCHID = '1900000109';
const APPID = 'wx0sandbox000001';
const SERIAL = '5157F09EFDC096DE15EBE81A47057A72SANDBOX';
const PUB_KEY_ID = 'PUB_KEY_ID_0119000000SANDBOX';
const APIV3_KEY = crypto.randomBytes(16).toString('hex'); // 32 个字符

const merchant = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const platform = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

// outTradeNo -> { mode, amount, description, openid, notifyUrl, state, transactionId, refunds }
export const wechatTrades = new Map();
export const wechatLog = [];

const b64 = text => Buffer.from(text, 'utf8').toString('base64');
const platformSign = text => crypto.sign('sha256', Buffer.from(text), platform.privateKey).toString('base64');

function signedResponse(status, body) {
  const text = body === null ? '' : JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomBytes(16).toString('hex');
  return new Response(status === 204 ? null : text, {
    status,
    headers: {
      'content-type': 'application/json',
      'wechatpay-timestamp': timestamp,
      'wechatpay-nonce': nonce,
      'wechatpay-serial': PUB_KEY_ID,
      'wechatpay-signature': platformSign(`${timestamp}\n${nonce}\n${text}\n`),
    },
  });
}

// 按官方规则核对网站发来的 Authorization 签名。
function checkAuthorization(method, url, headers, body) {
  const auth = headers.authorization || headers.Authorization || '';
  if (!auth.startsWith('WECHATPAY2-SHA256-RSA2048 ')) return 'missing schema';
  const fields = Object.fromEntries([...auth.slice('WECHATPAY2-SHA256-RSA2048 '.length).matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
  if (fields.mchid !== MCHID) return 'mchid mismatch';
  if (fields.serial_no !== SERIAL) return 'serial mismatch';
  if (Math.abs(Date.now() / 1000 - Number(fields.timestamp)) > 300) return 'timestamp';
  const u = new URL(url);
  const message = `${method}\n${u.pathname}${u.search}\n${fields.timestamp}\n${fields.nonce_str}\n${body || ''}\n`;
  return crypto.verify('sha256', Buffer.from(message), merchant.publicKey, Buffer.from(fields.signature, 'base64')) ? '' : 'bad signature';
}

function transaction(outTradeNo, trade) {
  return {
    appid: APPID, mchid: MCHID, out_trade_no: outTradeNo, transaction_id: trade.transactionId || undefined,
    trade_type: trade.mode.toUpperCase(), trade_state: trade.state, trade_state_desc: trade.state,
    success_time: trade.state === 'SUCCESS' ? new Date().toISOString() : undefined,
    payer: trade.openid ? { openid: trade.openid } : undefined,
    amount: { total: trade.amount, payer_total: trade.amount, currency: 'CNY', payer_currency: 'CNY' },
  };
}

async function fakeApi(url, init = {}) {
  const method = init.method || 'GET';
  const body = init.body || '';
  const problem = checkAuthorization(method, url, init.headers || {}, body);
  wechatLog.push({ method, path: new URL(url).pathname, problem });
  if (problem) return signedResponse(401, { code: 'SIGN_ERROR', message: problem });
  const path = new URL(url).pathname;
  const created = path.match(/^\/v3\/pay\/transactions\/(native|jsapi|h5)$/);
  if (method === 'POST' && created) {
    const input = JSON.parse(body);
    if (input.appid !== APPID || input.mchid !== MCHID || !input.out_trade_no || !(input.amount?.total > 0) || !input.notify_url || !input.time_expire) return signedResponse(400, { code: 'PARAM_ERROR', message: '参数错误' });
    if (created[1] === 'jsapi' && !input.payer?.openid) return signedResponse(400, { code: 'PARAM_ERROR', message: '缺少 openid' });
    if (created[1] === 'h5' && !input.scene_info?.payer_client_ip) return signedResponse(400, { code: 'PARAM_ERROR', message: '缺少 scene_info' });
    wechatTrades.set(input.out_trade_no, { mode: created[1], amount: input.amount.total, description: input.description, openid: input.payer?.openid || '', notifyUrl: input.notify_url, state: 'NOTPAY', transactionId: '', refunds: [] });
    if (created[1] === 'native') return signedResponse(200, { code_url: `weixin://wxpay/bizpayurl?pr=SBX${crypto.randomBytes(4).toString('hex')}` });
    if (created[1] === 'h5') return signedResponse(200, { h5_url: `${ORIGIN}/sandbox/wechat/h5?prepay_id=${encodeURIComponent(input.out_trade_no)}` });
    return signedResponse(200, { prepay_id: `wx${Date.now()}SANDBOX` });
  }
  const query = path.match(/^\/v3\/pay\/transactions\/out-trade-no\/([^/]+)$/);
  if (method === 'GET' && query) {
    const outTradeNo = decodeURIComponent(query[1]);
    const trade = wechatTrades.get(outTradeNo);
    if (!trade) return signedResponse(404, { code: 'ORDER_NOT_EXIST', message: '订单不存在' });
    return signedResponse(200, transaction(outTradeNo, trade));
  }
  const close = path.match(/^\/v3\/pay\/transactions\/out-trade-no\/([^/]+)\/close$/);
  if (method === 'POST' && close) {
    const trade = wechatTrades.get(decodeURIComponent(close[1]));
    if (trade?.state === 'NOTPAY') trade.state = 'CLOSED';
    return signedResponse(204, null);
  }
  if (method === 'POST' && path === '/v3/refund/domestic/refunds') {
    const input = JSON.parse(body);
    const trade = wechatTrades.get(input.out_trade_no);
    if (!trade || trade.state !== 'SUCCESS' && trade.state !== 'REFUND') return signedResponse(400, { code: 'INVALID_REQUEST', message: '订单未支付' });
    if (input.amount?.total !== trade.amount || input.amount?.refund > trade.amount) return signedResponse(400, { code: 'PARAM_ERROR', message: '金额不对' });
    let refund = trade.refunds.find(r => r.outRefundNo === input.out_refund_no);
    if (!refund) { refund = { outRefundNo: input.out_refund_no, refundId: `5030${Date.now()}`, status: 'SUCCESS' }; trade.refunds.push(refund); trade.state = 'REFUND'; }
    return signedResponse(200, { refund_id: refund.refundId, out_refund_no: refund.outRefundNo, out_trade_no: input.out_trade_no, status: refund.status, amount: input.amount });
  }
  const refundQuery = path.match(/^\/v3\/refund\/domestic\/refunds\/([^/]+)$/);
  if (method === 'GET' && refundQuery) {
    const no = decodeURIComponent(refundQuery[1]);
    for (const trade of wechatTrades.values()) { const r = trade.refunds.find(x => x.outRefundNo === no); if (r) return signedResponse(200, { refund_id: r.refundId, out_refund_no: no, status: r.status }); }
    return signedResponse(404, { code: 'RESOURCE_NOT_EXISTS', message: '退款单不存在' });
  }
  return signedResponse(404, { code: 'NOT_FOUND', message: `模拟器不支持 ${method} ${path}` });
}

// 模拟付款成功，并按 API v3 回调格式加密、签名后发给网站。返回网站对回调的响应码。
export async function simulatePay(outTradeNo, { skipNotify = false, tamperAmount = false, badSignature = false } = {}) {
  const trade = wechatTrades.get(outTradeNo);
  if (!trade) return { ok: false, message: '找不到这笔订单（本机服务重启过的话请重新下单）' };
  if (trade.state === 'NOTPAY') { trade.state = 'SUCCESS'; trade.transactionId = `4200${Date.now()}`; }
  if (skipNotify) return { ok: true, notifyStatus: null };
  const tx = transaction(outTradeNo, trade);
  if (tamperAmount) tx.amount.total += 1;
  const nonce = crypto.randomBytes(6).toString('hex');
  const aad = 'transaction';
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(APIV3_KEY), Buffer.from(nonce));
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(tx), 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
  const event = { id: crypto.randomUUID(), create_time: new Date().toISOString(), resource_type: 'encrypt-resource', event_type: 'TRANSACTION.SUCCESS', summary: '支付成功', resource: { original_type: 'transaction', algorithm: 'AEAD_AES_256_GCM', ciphertext, associated_data: aad, nonce } };
  const text = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const sigNonce = crypto.randomBytes(16).toString('hex');
  const signature = badSignature ? platformSign('tampered') : platformSign(`${timestamp}\n${sigNonce}\n${text}\n`);
  const send = () => fetch(trade.notifyUrl, { method: 'POST', headers: { 'content-type': 'application/json', 'wechatpay-timestamp': timestamp, 'wechatpay-nonce': sigNonce, 'wechatpay-serial': PUB_KEY_ID, 'wechatpay-signature': signature }, body: text });
  const first = await send();
  return { ok: first.status === 200 || first.status === 204, notifyStatus: first.status, resend: async () => (await send()).status };
}

export const wechatEnv = {
  WECHATPAY_ENABLED: process.env.WECHATPAY_ENABLED || 'true',
  WECHATPAY_H5_ENABLED: 'true',
  WECHATPAY_MCHID: MCHID,
  WECHATPAY_APPID: APPID,
  WECHATPAY_APIV3_KEY: APIV3_KEY,
  WECHATPAY_SERIAL_NO: SERIAL,
  WECHATPAY_PRIVATE_KEY_B64: b64(merchant.privateKey),
  WECHATPAY_PUBLIC_KEY_ID: PUB_KEY_ID,
  WECHATPAY_PUBLIC_KEY_B64: b64(platform.publicKey),
  WECHAT_MP_APPSECRET: 'sandbox-app-secret',
  WECHATPAY_FETCH: fakeApi,
  WECHAT_OAUTH_FETCH: async url => {
    const code = new URL(url).searchParams.get('code');
    return new Response(JSON.stringify(code === 'bad' ? { errcode: 40029, errmsg: 'invalid code' } : { openid: `oSBX_${code}`, scope: 'snsapi_base' }), { headers: { 'content-type': 'application/json' } });
  },
};

const readBody = req => new Promise((resolve, reject) => { let data = ''; req.on('data', c => { data += c; }); req.on('end', () => resolve(data)); req.on('error', reject); });

// /sandbox/wechat/* 路由。返回 true 表示已处理。
export async function handleWechatSandbox(req, res, url) {
  if (req.method === 'POST' && url.pathname === '/sandbox/wechat/pay') {
    const input = JSON.parse((await readBody(req)) || '{}');
    const result = await simulatePay(String(input.outTradeNo || ''), input);
    res.writeHead(result.ok ? 200 : 400, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: result.ok, notifyStatus: result.notifyStatus, message: result.message }));
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/sandbox/wechat/trade') {
    const trade = wechatTrades.get(url.searchParams.get('out_trade_no') || '');
    res.writeHead(trade ? 200 : 404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(trade ? { ...trade, notifyUrl: undefined } : { message: 'not found' }));
    return true;
  }
  // 模拟 H5 收银台：确认付款后回到网站给的 redirect_url。
  if (req.method === 'GET' && url.pathname === '/sandbox/wechat/h5') {
    const otn = url.searchParams.get('prepay_id') || '';
    // 只回到本站购买页，且不含会跳出脚本字符串的字符。
    const rawBack = url.searchParams.get('redirect_url') || '';
    const back = rawBack.startsWith(`${ORIGIN}/checkout.html?`) && !/[<>"'\\]/.test(rawBack) ? rawBack : '/checkout.html';
    const trade = wechatTrades.get(otn);
    if (!trade) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('找不到这笔订单'); return true; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模拟微信支付</title><body style="font:16px/1.7 sans-serif;padding:40px;text-align:center"><p>模拟微信支付（本机）</p><p style="font-size:28px;font-weight:700">¥${trade ? (trade.amount / 100).toFixed(2) : '?'}</p><button id="b" style="background:#07c160;color:#fff;border:0;border-radius:8px;padding:12px 24px;font-size:16px">确认付款（模拟）</button><script>document.getElementById('b').onclick=async()=>{await fetch('/sandbox/wechat/pay',{method:'POST',body:JSON.stringify({outTradeNo:${JSON.stringify(otn)}})});location.href=${JSON.stringify(back)};}</script></body>`);
    return true;
  }
  return false;
}
