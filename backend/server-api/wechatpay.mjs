// 微信支付（商户号直连，API v3）。
//   - 下单：电脑浏览器用 Native（页面显示二维码，手机微信扫码）；微信里用 JSAPI（直接弹出付款框）；
//     手机浏览器用 H5（要在商户平台单独申请，批下来后把 WECHATPAY_H5_ENABLED 设为 true）。
//   - 回调：先用“微信支付公钥”验签，再用 APIv3 密钥解密，核对商户号、AppID、订单号、金额后才开通。
//   - 查单：回调没到时，付款页会主动查单；查到已付同样开通（开通是幂等的）。
// 所有密钥只从服务器 .env 读取，不进代码库，也不会返回给浏览器。
import { createDecipheriv, createHmac, createPrivateKey, createPublicKey, randomBytes, sign as rsaSign, timingSafeEqual, verify as rsaVerify } from 'node:crypto';
import { ReportInputError } from './ai-report.mjs';
import { TEST_PRODUCT_ID, markOrderPaid, markOrderRefunded, sellableProductIds } from './order-fulfillment.mjs';

const PROVIDER = 'wechatpay';
const API_BASE = 'https://api.mch.weixin.qq.com';
const ORDER_MINUTES = 30;
const now = () => new Date().toISOString();
const fromB64 = value => Buffer.from(String(value || '').replace(/\s+/g, ''), 'base64').toString('utf8');

// WECHATPAY_ENABLED：true 对所有人开放；test 只有管理员能下单（用 1 分钱测试商品验证接通），其余人看不到微信支付。
export const wechatPayEnabled = env => env.WECHATPAY_ENABLED === 'true';
export const wechatPayTestMode = env => env.WECHATPAY_ENABLED === 'test';
export const wechatH5Enabled = env => env.WECHATPAY_H5_ENABLED === 'true';

let cached = null;
function config(env) {
  const key = [env.WECHATPAY_MCHID, env.WECHATPAY_APPID, env.WECHATPAY_SERIAL_NO, env.WECHATPAY_PUBLIC_KEY_ID, env.WECHATPAY_PRIVATE_KEY_B64?.length, env.WECHATPAY_PUBLIC_KEY_B64?.length, env.WECHATPAY_APIV3_KEY?.length, env.APP_ORIGIN].join('|');
  if (cached?.key === key) return cached.value;
  const missing = ['WECHATPAY_MCHID', 'WECHATPAY_APPID', 'WECHATPAY_APIV3_KEY', 'WECHATPAY_SERIAL_NO', 'WECHATPAY_PRIVATE_KEY_B64', 'WECHATPAY_PUBLIC_KEY_ID', 'WECHATPAY_PUBLIC_KEY_B64', 'APP_ORIGIN'].filter(name => !env[name]);
  if (missing.length) throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '微信支付尚未配置。');
  if (Buffer.byteLength(env.WECHATPAY_APIV3_KEY) !== 32) throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '微信支付 APIv3 密钥应为 32 位。');
  let privateKey, publicKey, origin;
  try {
    privateKey = createPrivateKey(fromB64(env.WECHATPAY_PRIVATE_KEY_B64));
    publicKey = createPublicKey(fromB64(env.WECHATPAY_PUBLIC_KEY_B64));
    origin = new URL(env.APP_ORIGIN).origin;
  } catch { throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '微信支付密钥格式不正确。'); }
  const notifyUrl = env.WECHATPAY_NOTIFY_URL || `${origin}/api/payments/wechat/notify`;
  const value = {
    mchid: String(env.WECHATPAY_MCHID), appid: String(env.WECHATPAY_APPID), serialNo: String(env.WECHATPAY_SERIAL_NO),
    apiV3Key: Buffer.from(env.WECHATPAY_APIV3_KEY), privateKey, publicKey, publicKeyId: String(env.WECHATPAY_PUBLIC_KEY_ID),
    origin, notifyUrl, base: env.WECHATPAY_API_BASE || API_BASE, appSecret: env.WECHAT_MP_APPSECRET || '',
  };
  cached = { key, value };
  return value;
}
export function wechatPayConfigured(env) { try { config(env); return true; } catch { return false; } }
// 微信里付款（JSAPI）要先拿到付款人在服务号下的 openid，需要服务号的 AppSecret。
export const wechatJsapiReady = env => wechatPayConfigured(env) && Boolean(env.WECHAT_MP_APPSECRET);

/* ---------------------------------------------------------------- 签名与验签 */

const nonce = () => randomBytes(16).toString('hex');
const signText = (cfg, text) => rsaSign('sha256', Buffer.from(text), cfg.privateKey).toString('base64');

// 微信支付发来的应答和回调：用“微信支付公钥”验签，并拒绝 5 分钟以外的时间戳（防重放）。
function verifySignature(cfg, headers, body) {
  const timestamp = headers.get('wechatpay-timestamp');
  const nonceStr = headers.get('wechatpay-nonce');
  const signature = headers.get('wechatpay-signature');
  const serial = headers.get('wechatpay-serial');
  if (!timestamp || !nonceStr || !signature || serial !== cfg.publicKeyId) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  try { return rsaVerify('sha256', Buffer.from(`${timestamp}\n${nonceStr}\n${body}\n`), cfg.publicKey, Buffer.from(signature, 'base64')); }
  catch { return false; }
}

async function api(env, method, path, body) {
  const cfg = config(env);
  const payload = body === undefined ? '' : JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  const nonceStr = nonce();
  const signature = signText(cfg, `${method}\n${path}\n${timestamp}\n${nonceStr}\n${payload}\n`);
  const headers = {
    accept: 'application/json',
    'user-agent': 'shengxue-server',
    authorization: `WECHATPAY2-SHA256-RSA2048 mchid="${cfg.mchid}",nonce_str="${nonceStr}",signature="${signature}",timestamp="${timestamp}",serial_no="${cfg.serialNo}"`,
    'wechatpay-serial': cfg.publicKeyId,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  // 只有本机测试能在 env 上放函数；生产的 .env 只有字符串，所以这里不会被外部替换。
  const doFetch = typeof env.WECHATPAY_FETCH === 'function' ? env.WECHATPAY_FETCH : fetch;
  let response;
  try { response = await doFetch(cfg.base + path, { method, headers, body: body === undefined ? undefined : payload }); }
  catch (error) { console.error('[wechatpay] request failed:', method, path, error?.message); throw new ReportInputError('PAYMENT_UPSTREAM_FAILED', '微信支付暂时连不上，请稍后重试。'); }
  const text = await response.text();
  if (response.status === 204) return { status: 204, data: null };
  if (!verifySignature(cfg, response.headers, text)) {
    console.error('[wechatpay] response signature invalid:', method, path, response.status);
    throw new ReportInputError('PAYMENT_UPSTREAM_FAILED', '微信支付应答验签失败。');
  }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (response.status >= 400) console.error('[wechatpay] api error:', method, path, response.status, data?.code, data?.message);
  return { status: response.status, data };
}

/* ---------------------------------------------------------------- 下单 */

const newOutTradeNo = () => `WX${Date.now()}${randomBytes(6).toString('hex').toUpperCase()}`;
// 北京时间的 RFC3339 时间，微信接口要求带时区。
function beijingTime(ms) {
  const d = new Date(ms + 8 * 3600000);
  return `${d.toISOString().slice(0, 19)}+08:00`;
}

async function loadProduct(db, env, productId, admin) {
  const product = (await db.prepare('SELECT id,name,price_cents,active FROM products WHERE id=?').bind(String(productId || '')).all()).results?.[0];
  if (product?.id === TEST_PRODUCT_ID) {
    if (!admin) throw new ReportInputError('INVALID_PRODUCT', '请选择有效产品。');
    return product;
  }
  if (!product || Number(product.active) !== 1 || !(Number(product.price_cents) > 0)) throw new ReportInputError('INVALID_PRODUCT', '请选择有效产品。');
  if (!sellableProductIds(env).has(product.id)) throw new ReportInputError('PRODUCT_NOT_ON_SALE', '这项服务还在内测，暂不开放购买。');
  return product;
}

export async function readOpenid(db, env, userId) {
  const cfg = config(env);
  return (await db.prepare('SELECT openid FROM wechat_openids WHERE user_id=? AND appid=?').bind(userId, cfg.appid).all()).results?.[0]?.openid || '';
}

// mode: native（电脑扫码）| jsapi（微信里）| h5（手机浏览器）。
export async function createWechatOrder(db, env, userId, productId, mode, { clientIp = '', admin = false } = {}) {
  const cfg = config(env);
  if (!['native', 'jsapi', 'h5'].includes(mode)) throw new ReportInputError('INVALID_PAYMENT_MODE', '不支持的支付方式。');
  if (mode === 'h5' && !wechatH5Enabled(env)) throw new ReportInputError('WECHAT_H5_UNAVAILABLE', '手机浏览器暂不支持微信支付，请在微信里打开本页，或用电脑扫码付款。');
  const product = await loadProduct(db, env, productId, admin);
  let openid = '';
  if (mode === 'jsapi') {
    if (!cfg.appSecret) throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '微信内支付尚未配置。');
    openid = await readOpenid(db, env, userId);
    if (!openid) throw new ReportInputError('WECHAT_OPENID_REQUIRED', '需要先确认微信身份。');
  }
  const id = crypto.randomUUID();
  const outTradeNo = newOutTradeNo();
  const createdAt = now();
  await db.prepare("INSERT INTO orders(id,user_id,product_id,amount_cents,currency,provider,provider_order_id,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)")
    .bind(id, userId, product.id, product.price_cents, 'CNY', PROVIDER, outTradeNo, createdAt).run();
  const body = {
    appid: cfg.appid, mchid: cfg.mchid,
    description: `升学有据-${product.name}`.slice(0, 127),
    out_trade_no: outTradeNo,
    time_expire: beijingTime(Date.now() + ORDER_MINUTES * 60000),
    notify_url: cfg.notifyUrl,
    amount: { total: Number(product.price_cents), currency: 'CNY' },
  };
  if (mode === 'jsapi') body.payer = { openid };
  if (mode === 'h5') body.scene_info = { payer_client_ip: clientIp || '127.0.0.1', h5_info: { type: 'Wap' } };
  try {
    const { status, data } = await api(env, 'POST', `/v3/pay/transactions/${mode}`, body);
    if (status !== 200 || !data) {
      // 微信退回的错误码（如 APPID_MCHID_NOT_MATCH、NO_AUTH）不含密钥，直接显示出来，方便对照商户平台排查。
      const code = String(data?.code || status).replace(/[^\w]/g, '').slice(0, 40);
      const detail = String(data?.message || '').replace(/[<>]/g, '').slice(0, 80);
      throw new ReportInputError('PAYMENT_CREATE_FAILED', `微信支付下单失败（${code}${detail ? '：' + detail : ''}），请稍后重试。`);
    }
    const result = { orderId: id, outTradeNo, mode, amountCents: Number(product.price_cents), productName: product.name, expiresAt: new Date(Date.now() + ORDER_MINUTES * 60000).toISOString() };
    if (mode === 'native') {
      if (!data.code_url) throw new Error('missing code_url');
      result.codeUrl = data.code_url;
    } else if (mode === 'h5') {
      if (!data.h5_url) throw new Error('missing h5_url');
      result.h5Url = data.h5_url;
    } else {
      if (!data.prepay_id) throw new Error('missing prepay_id');
      const timeStamp = String(Math.floor(Date.now() / 1000));
      const nonceStr = nonce();
      const pkg = `prepay_id=${data.prepay_id}`;
      result.jsapi = { appId: cfg.appid, timeStamp, nonceStr, package: pkg, signType: 'RSA', paySign: signText(cfg, `${cfg.appid}\n${timeStamp}\n${nonceStr}\n${pkg}\n`) };
    }
    return result;
  } catch (error) {
    console.error('[wechatpay] create order failed:', error?.message);
    await db.prepare("UPDATE orders SET status='closed' WHERE id=? AND status='pending'").bind(id).run();
    throw error instanceof ReportInputError ? error : new ReportInputError('PAYMENT_CREATE_FAILED', '微信支付下单失败，请稍后重试。');
  }
}

/* ---------------------------------------------------------------- 回调 */

function decryptResource(cfg, resource) {
  if (resource?.algorithm !== 'AEAD_AES_256_GCM') throw new Error('unsupported algorithm');
  const data = Buffer.from(resource.ciphertext, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', cfg.apiV3Key, Buffer.from(resource.nonce));
  decipher.setAuthTag(data.subarray(data.length - 16));
  if (resource.associated_data) decipher.setAAD(Buffer.from(resource.associated_data));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8'));
}

const transactionMatches = (cfg, order, tx) => order && tx
  && tx.mchid === cfg.mchid && tx.appid === cfg.appid && tx.out_trade_no === order.provider_order_id
  && Number(tx.amount?.total) === Number(order.amount_cents);

async function applyTransaction(db, cfg, tx) {
  const order = (await db.prepare('SELECT * FROM orders WHERE provider=? AND provider_order_id=?').bind(PROVIDER, String(tx?.out_trade_no || '')).all()).results?.[0];
  if (!transactionMatches(cfg, order, tx)) throw new ReportInputError('PAYMENT_NOTIFY_INVALID', '支付结果与订单不匹配。');
  if (tx.trade_state === 'SUCCESS') await markOrderPaid(db, order);
  if (tx.trade_state === 'CLOSED' || tx.trade_state === 'REVOKED') await db.prepare("UPDATE orders SET status='closed' WHERE id=? AND status='pending'").bind(order.id).run();
  return order;
}

// 返回 true 表示已处理（回 204）；验签或核对失败会抛错（回 4xx/5xx，微信会按规则重试）。
export async function handleWechatNotify(db, env, headers, rawBody) {
  const cfg = config(env);
  if (!verifySignature(cfg, headers, rawBody)) throw new ReportInputError('PAYMENT_SIGNATURE_INVALID', '支付通知验签失败。');
  const event = JSON.parse(rawBody);
  if (event.event_type !== 'TRANSACTION.SUCCESS') return true;
  const tx = decryptResource(cfg, event.resource);
  const order = await applyTransaction(db, cfg, tx);
  await db.prepare('INSERT OR IGNORE INTO wechat_notify_events(notify_id,order_id,transaction_id,trade_state,created_at) VALUES(?,?,?,?,?)')
    .bind(String(event.id), order.id, tx.transaction_id || null, tx.trade_state, now()).run();
  return true;
}

/* ---------------------------------------------------------------- 查单、关单 */

async function findUserOrder(db, userId, orderId) {
  const order = (await db.prepare('SELECT * FROM orders WHERE id=? AND user_id=? AND provider=?').bind(String(orderId || ''), userId, PROVIDER).all()).results?.[0];
  if (!order) throw new ReportInputError('ORDER_NOT_FOUND', '未找到该支付订单。');
  return order;
}

export async function queryWechatOrder(db, env, userId, orderId) {
  const cfg = config(env);
  const order = await findUserOrder(db, userId, orderId);
  // 已经确认过的订单不用再问微信。
  if (order.status !== 'pending') return { orderId: order.id, status: order.status, paid: order.status === 'paid' };
  const { status, data } = await api(env, 'GET', `/v3/pay/transactions/out-trade-no/${encodeURIComponent(order.provider_order_id)}?mchid=${encodeURIComponent(cfg.mchid)}`);
  if (status === 404 || data?.code === 'ORDER_NOT_EXIST') return { orderId: order.id, status: 'pending', paid: false };
  if (status !== 200 || !data) throw new ReportInputError('PAYMENT_QUERY_FAILED', '支付状态暂时无法确认，请稍后再查。');
  await applyTransaction(db, cfg, data);
  const current = (await db.prepare('SELECT status FROM orders WHERE id=?').bind(order.id).all()).results?.[0]?.status || 'pending';
  return { orderId: order.id, status: current, tradeState: data.trade_state, paid: current === 'paid' };
}

export async function closeWechatOrder(db, env, userId, orderId) {
  const cfg = config(env);
  const order = await findUserOrder(db, userId, orderId);
  if (order.status !== 'pending') return { closed: order.status === 'closed', status: order.status };
  const { status } = await api(env, 'POST', `/v3/pay/transactions/out-trade-no/${encodeURIComponent(order.provider_order_id)}/close`, { mchid: cfg.mchid });
  if (status !== 204) throw new ReportInputError('PAYMENT_CLOSE_FAILED', '关单失败，请稍后再试。');
  await db.prepare("UPDATE orders SET status='closed' WHERE id=? AND status='pending'").bind(order.id).run();
  return { closed: true, status: 'closed' };
}

/* ---------------------------------------------------------------- 退款（管理员） */

async function loadAdminOrder(db, orderId) {
  const order = (await db.prepare('SELECT * FROM orders WHERE id=? AND provider=?').bind(String(orderId || ''), PROVIDER).all()).results?.[0];
  if (!order) throw new ReportInputError('ORDER_NOT_FOUND', '未找到微信支付订单。');
  return order;
}

async function settleRefund(db, order, outRefundNo, data) {
  const state = data?.status || 'UNKNOWN';
  const local = state === 'SUCCESS' ? 'succeeded' : state === 'PROCESSING' ? 'requested' : state === 'CLOSED' || state === 'ABNORMAL' ? 'failed' : 'unknown';
  await db.prepare('UPDATE wechat_refunds SET status=?,provider_refund_no=COALESCE(?,provider_refund_no),updated_at=? WHERE out_refund_no=?')
    .bind(local, data?.refund_id || null, now(), outRefundNo).run();
  if (state === 'SUCCESS') await markOrderRefunded(db, order);
  return { outRefundNo, status: state, refunded: state === 'SUCCESS' };
}

export async function refundWechatOrder(db, env, orderId) {
  const order = await loadAdminOrder(db, orderId);
  if (order.status !== 'paid') throw new ReportInputError('ORDER_NOT_REFUNDABLE', '只有已支付且未退款的订单可以退款。');
  const existing = (await db.prepare("SELECT * FROM wechat_refunds WHERE order_id=? AND status IN ('requested','unknown') ORDER BY created_at DESC LIMIT 1").bind(order.id).all()).results?.[0];
  const outRefundNo = existing?.out_refund_no || `WXR${Date.now()}${randomBytes(5).toString('hex').toUpperCase()}`;
  if (!existing) {
    const timestamp = now();
    await db.prepare("INSERT INTO wechat_refunds(id,order_id,out_refund_no,amount_cents,status,created_at,updated_at) VALUES(?,?,?,?,'requested',?,?)")
      .bind(crypto.randomUUID(), order.id, outRefundNo, order.amount_cents, timestamp, timestamp).run();
  }
  // 同一个退款单号重复提交，微信只退一次；所以失败后重试沿用原单号。
  const { status, data } = await api(env, 'POST', '/v3/refund/domestic/refunds', {
    out_trade_no: order.provider_order_id, out_refund_no: outRefundNo, reason: '用户申请退款',
    amount: { refund: Number(order.amount_cents), total: Number(order.amount_cents), currency: 'CNY' },
  });
  if (status !== 200 || !data) {
    await db.prepare("UPDATE wechat_refunds SET status='unknown',updated_at=? WHERE out_refund_no=?").bind(now(), outRefundNo).run();
    throw new ReportInputError('PAYMENT_REFUND_FAILED', data?.message ? `退款没有成功：${String(data.message).slice(0, 80)}` : '退款尚未确认成功，请稍后查询退款状态。');
  }
  return settleRefund(db, order, outRefundNo, data);
}

export async function queryWechatRefund(db, env, orderId) {
  const order = await loadAdminOrder(db, orderId);
  const refund = (await db.prepare('SELECT * FROM wechat_refunds WHERE order_id=? ORDER BY created_at DESC LIMIT 1').bind(order.id).all()).results?.[0];
  if (!refund) throw new ReportInputError('REFUND_NOT_FOUND', '该订单还没有退款记录。');
  const { status, data } = await api(env, 'GET', `/v3/refund/domestic/refunds/${encodeURIComponent(refund.out_refund_no)}`);
  if (status !== 200 || !data) throw new ReportInputError('PAYMENT_REFUND_QUERY_FAILED', '退款状态暂时无法确认。');
  return settleRefund(db, order, refund.out_refund_no, data);
}

/* ---------------------------------------------------------------- 微信内取 openid（网页授权） */

// state 绑定当前账号和要回到的页面，10 分钟内有效，用会话签名密钥做 HMAC，防止被伪造或拿去给别人用。
const stateMac = (secret, body) => createHmac('sha256', String(secret || '')).update(body).digest('base64url');
export function buildOauthUrl(env, userId, back) {
  const cfg = config(env);
  if (!cfg.appSecret) throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '微信内支付尚未配置。');
  const body = Buffer.from(JSON.stringify({ u: userId, b: back, e: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
  const state = `${body}.${stateMac(env.SESSION_SIGNING_SECRET, body)}`;
  const redirect = `${cfg.origin}/api/payments/wechat/oauth/callback`;
  return `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${encodeURIComponent(cfg.appid)}&redirect_uri=${encodeURIComponent(redirect)}&response_type=code&scope=snsapi_base&state=${encodeURIComponent(state)}#wechat_redirect`;
}

export async function finishOauth(db, env, userId, code, state) {
  const cfg = config(env);
  const [body, mac] = String(state || '').split('.');
  const expected = body ? stateMac(env.SESSION_SIGNING_SECRET, body) : '';
  if (!body || !mac || mac.length !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) throw new ReportInputError('WECHAT_OAUTH_INVALID', '微信授权已失效，请重新打开付款页。');
  let value;
  try { value = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { throw new ReportInputError('WECHAT_OAUTH_INVALID', '微信授权已失效，请重新打开付款页。'); }
  if (value.u !== userId || !(value.e > Date.now() / 1000)) throw new ReportInputError('WECHAT_OAUTH_INVALID', '微信授权已失效，请重新打开付款页。');
  if (!code) throw new ReportInputError('WECHAT_OAUTH_DENIED', '没有拿到微信授权。');
  const doFetch = typeof env.WECHAT_OAUTH_FETCH === 'function' ? env.WECHAT_OAUTH_FETCH : fetch;
  const url = `https://api.weixin.qq.com/sns/oauth2/access_token?appid=${encodeURIComponent(cfg.appid)}&secret=${encodeURIComponent(cfg.appSecret)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  let data;
  try { data = await (await doFetch(url)).json(); } catch { data = null; }
  if (!data?.openid) {
    console.error('[wechatpay] oauth failed:', data?.errcode, data?.errmsg);
    throw new ReportInputError('WECHAT_OAUTH_FAILED', '微信授权没有成功，请重新打开付款页。');
  }
  await db.prepare('INSERT INTO wechat_openids(user_id,appid,openid,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id,appid) DO UPDATE SET openid=excluded.openid,updated_at=excluded.updated_at')
    .bind(userId, cfg.appid, data.openid, now()).run();
  return String(value.b || '');
}
