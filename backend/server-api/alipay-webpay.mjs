import { ReportInputError } from './ai-report.mjs';

const money = cents => (Number(cents) / 100).toFixed(2);
const now = () => new Date().toISOString();
const productionConfigured = env => Boolean(env.ALIPAY_APP_ID && env.ALIPAY_APP_PRIVATE_KEY && env.ALIPAY_PUBLIC_KEY && env.APP_ORIGIN);
const sandboxConfigured = env => Boolean(env.ALIPAY_SANDBOX_APP_ID && env.ALIPAY_SANDBOX_APP_PRIVATE_KEY_B64 && env.ALIPAY_SANDBOX_PUBLIC_KEY_B64 && env.APP_ORIGIN);
const decodeBase64 = value => new TextDecoder().decode(Uint8Array.from(atob(value), char => char.charCodeAt(0)));

async function config(env) {
  let payment;
  if (env.ALIPAY_USE_SANDBOX === 'true') {
    // Workers cannot read a local JSON file at runtime. The local preparation
    // script reads appIds[0] once and writes these ignored development bindings;
    // deployed credentials are Worker Secrets, never browser code or Git.
    try {
      if (!sandboxConfigured(env)) throw new Error('incomplete sandbox configuration');
      payment = {
        appId: env.ALIPAY_SANDBOX_APP_ID,
        privateKey: decodeBase64(env.ALIPAY_SANDBOX_APP_PRIVATE_KEY_B64),
        alipayPublicKey: decodeBase64(env.ALIPAY_SANDBOX_PUBLIC_KEY_B64),
        gateway: 'https://openapi-sandbox.dl.alipaydev.com/gateway.do',
      };
    } catch {
      throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '本机支付宝沙箱配置不可用。');
    }
  } else if (productionConfigured(env)) {
    payment = { appId: env.ALIPAY_APP_ID, privateKey: env.ALIPAY_APP_PRIVATE_KEY, alipayPublicKey: env.ALIPAY_PUBLIC_KEY, gateway: env.ALIPAY_GATEWAY || 'https://openapi.alipay.com/gateway.do' };
  } else {
    throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '支付宝支付尚未配置。');
  }
  if (env.ALIPAY_NOTIFY_URL) {
    let notifyUrl;
    try { notifyUrl = new URL(env.ALIPAY_NOTIFY_URL); } catch { throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '支付宝异步通知地址格式不正确。'); }
    if (!['https:', 'http:'].includes(notifyUrl.protocol)) throw new ReportInputError('PAYMENT_NOT_CONFIGURED', '支付宝异步通知地址必须使用 HTTP 或 HTTPS。');
  }
  return { ...payment, signType: 'RSA2', keyType: 'PKCS1' };
}
async function sdk(env) {
  const options = await config(env);
  // Only tests can supply a function on the Worker binding object. Production
  // secret bindings are strings, so this never exposes an SDK override publicly.
  if (typeof env.ALIPAY_SDK_FACTORY === 'function') return env.ALIPAY_SDK_FACTORY(options);
  const { AlipaySdk } = await import('alipay-sdk');
  return new AlipaySdk(options);
}
function validProduct(row) { return row && Number(row.active) === 1 && Number(row.price_cents) > 0; }
function newOutTradeNo() { return `GK${Date.now()}${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`; }
function orderMatches(order, payload, payment, env) {
  return order && payload.app_id === payment.appId && payload.out_trade_no === order.provider_order_id && money(order.amount_cents) === String(payload.total_amount || '') && (!env.ALIPAY_SELLER_ID || payload.seller_id === env.ALIPAY_SELLER_ID);
}
export async function alipayConfigured(env) { try { await config(env); return true; } catch { return false; } }

// 付款完成后要回到的站内页面。只认几种固定形状，防止被拿来做开放跳转。
export function safeReturnPath(value) {
  const text = String(value || '');
  return /^(report-view\.html\?id=[0-9a-f-]{36}|planning\.html\?stage=(selection|admission)|family\.html\?stage=(selection|admission))$/.test(text) ? text : '';
}

// 手机浏览器用“手机网站支付”（alipay.trade.wap.pay，能拉起支付宝 App），电脑用“电脑网站支付”（alipay.trade.page.pay）。
// 两个产品要分别在支付宝开放平台签约；订单、查询、回调、退款完全共用。
export const isMobileAgent = userAgent => /Mobile|Android|iPhone|iPad|iPod|HarmonyOS|MicroMessenger/i.test(String(userAgent || ''));

export async function createPagePayment(db, env, userId, productId, next = '', { mobile = false } = {}) {
  // Validate before creating a database row: a missing secret must never leave
  // an apparently payable order behind.
  await config(env);
  const product = (await db.prepare('SELECT id,name,price_cents,active FROM products WHERE id=?').bind(productId).all()).results?.[0];
  if (!validProduct(product)) throw new ReportInputError('INVALID_PRODUCT', '请选择有效产品。');
  const outTradeNo = newOutTradeNo();
  const id = crypto.randomUUID();
  await db.prepare("INSERT INTO orders(id,user_id,product_id,amount_cents,currency,provider,provider_order_id,status,created_at) VALUES(?,?,?,?,?,'alipay_web',?,'pending',?)")
    .bind(id, userId, product.id, product.price_cents, 'CNY', outTradeNo, now()).run();
  try {
    const origin = new URL(env.APP_ORIGIN).origin;
    // The browser return only carries a local order reference.  The return
    // handler binds it to the signed-in account and queries Alipay again; it
    // never grants entitlement from browser query parameters.
    const back = safeReturnPath(next);
    const bizContent = { out_trade_no: outTradeNo, total_amount: money(product.price_cents), subject: product.name, product_code: mobile ? 'QUICK_WAP_WAY' : 'FAST_INSTANT_TRADE_PAY' };
    // 手机收银台上点“返回商家”时回到原来的页面。
    if (mobile) bizContent.quit_url = `${origin}/${back || 'account.html'}`;
    const options = { returnUrl: `${origin}/api/payments/alipay/return?order=${encodeURIComponent(id)}${back ? `&next=${encodeURIComponent(back)}` : ''}`, bizContent };
    if (env.ALIPAY_NOTIFY_URL) options.notifyUrl = env.ALIPAY_NOTIFY_URL;
    const method = mobile ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay';
    const paymentHtml = (await sdk(env)).pageExec(method, 'POST', options);
    if (typeof paymentHtml !== 'string' || !paymentHtml.includes('<form')) throw new Error('invalid payment form');
    return { orderId: id, outTradeNo, method, paymentHtml };
  } catch (error) {
    // 面单创建失败必须留痕：回调/网关的真实报错不能被 422 吞掉，否则无法排查。
    console.error('[alipay] page payment failed:', error);
    await db.prepare("UPDATE orders SET status='closed' WHERE id=? AND status='pending'").bind(id).run();
    throw error instanceof ReportInputError ? error : new ReportInputError('PAYMENT_CREATE_FAILED', '支付单创建失败，请稍后重试。');
  }
}

async function findOrder(db, userId, orderId) {
  const rows = (await db.prepare('SELECT * FROM orders WHERE id=? AND user_id=? AND provider=?').bind(orderId, userId, 'alipay_web').all()).results || [];
  if (!rows[0]) throw new ReportInputError('ORDER_NOT_FOUND', '未找到该支付订单。');
  return rows[0];
}
export async function queryOrder(db, env, userId, orderId) {
  const order = await findOrder(db, userId, orderId);
  const result = await (await sdk(env)).exec('alipay.trade.query', { bizContent: { out_trade_no: order.provider_order_id } });
  if (result.code !== '10000' || result.outTradeNo !== order.provider_order_id || money(order.amount_cents) !== String(result.totalAmount || '')) throw new ReportInputError('PAYMENT_QUERY_FAILED', '支付状态暂无法确认。');
  if (['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(result.tradeStatus)) await markPaid(db, order, result.tradeNo);
  // 支付宝那边已关闭（超时未付或已撤销）的订单，本地也标为 closed，避免一直停在 pending。
  if (result.tradeStatus === 'TRADE_CLOSED') await db.prepare("UPDATE orders SET status='closed' WHERE id=? AND status='pending'").bind(order.id).run();
  return { orderId: order.id, status: result.tradeStatus, paid: ['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(result.tradeStatus) };
}
export async function queryLatestPendingOrder(db, env, userId) {
  const rows = (await db.prepare(`SELECT id FROM orders
    WHERE user_id=? AND provider='alipay_web' AND status='pending'
    ORDER BY created_at DESC LIMIT 1`).bind(userId).all()).results || [];
  if (!rows[0]) return { found: false };
  return { found: true, ...(await queryOrder(db, env, userId, rows[0].id)) };
}
async function markPaid(db, order, tradeNo) {
  const paidAt = now();
  await db.prepare("UPDATE orders SET status='paid',paid_at=? WHERE id=? AND status='pending'").bind(paidAt, order.id).run();
  // A notification may be retried after a transient database failure.  Grant
  // an entitlement whenever the final order state is paid, not only on the
  // first UPDATE, while INSERT OR IGNORE keeps the grant idempotent.
  const current = (await db.prepare('SELECT status FROM orders WHERE id=?').bind(order.id).all()).results?.[0];
  if (current?.status === 'paid') {
    // 服务期从付款开通时算，天数取自 products.duration_days（NULL 表示不设到期日）。
    const product = (await db.prepare('SELECT duration_days FROM products WHERE id=?').bind(order.product_id).all()).results?.[0];
    const days = Number(product?.duration_days);
    const endsAt = Number.isFinite(days) && days > 0 ? new Date(new Date(paidAt).getTime() + days * 86400000).toISOString() : null;
    await db.prepare("INSERT OR IGNORE INTO entitlements(id,user_id,product_id,province_code,status,starts_at,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(`order:${order.id}`, order.user_id, order.product_id, null, 'active', paidAt, endsAt, paidAt).run();
  }
  return tradeNo;
}
export async function handleNotify(db, env, params) {
  const client = await sdk(env);
  const payment = await config(env);
  if (!client.checkNotifySignV2(params)) throw new ReportInputError('PAYMENT_SIGNATURE_INVALID', '支付通知验签失败。');
  const order = (await db.prepare('SELECT * FROM orders WHERE provider=? AND provider_order_id=?').bind('alipay_web', params.out_trade_no).all()).results?.[0];
  if (!orderMatches(order, params, payment, env)) throw new ReportInputError('PAYMENT_NOTIFY_INVALID', '支付通知与订单不匹配。');
  await db.prepare('INSERT OR IGNORE INTO alipay_notify_events(notify_id,order_id,trade_no,trade_status,created_at) VALUES(?,?,?,?,?)').bind(params.notify_id, order.id, params.trade_no || null, params.trade_status, now()).run();
  // Do not make payment fulfillment depend on whether the notification row was
  // just inserted: the previous request could have recorded it and failed
  // before granting the entitlement. Retried Alipay notifications then repair
  // that partial state without granting twice.
  if (['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(params.trade_status) && !params.out_biz_no && !params.gmt_refund && !params.refund_fee) await markPaid(db, order, params.trade_no);
  return 'success';
}
export async function closeOrder(db, env, userId, orderId) { const order = await findOrder(db, userId, orderId); const result = await (await sdk(env)).exec('alipay.trade.close', { bizContent: { out_trade_no: order.provider_order_id } }); if (result.code !== '10000') throw new ReportInputError('PAYMENT_CLOSE_FAILED', '关单失败。'); await db.prepare("UPDATE orders SET status='closed' WHERE id=? AND status='pending'").bind(order.id).run(); return { closed: true }; }
async function loadOrderForAdmin(db, orderId) {
  const order = (await db.prepare("SELECT * FROM orders WHERE id=? AND provider='alipay_web'").bind(orderId).all()).results?.[0];
  if (!order) throw new ReportInputError('ORDER_NOT_FOUND', '未找到支付宝订单。');
  return order;
}
export async function refundOrder(db, env, orderId) {
  const order = await loadOrderForAdmin(db, orderId);
  if (order.status !== 'paid') throw new ReportInputError('ORDER_NOT_REFUNDABLE', '只有已支付且未退款的订单可以退款。');
  const existing = (await db.prepare("SELECT * FROM alipay_refunds WHERE order_id=? AND status IN ('requested','unknown') ORDER BY created_at DESC LIMIT 1").bind(order.id).all()).results?.[0];
  const outRequestNo = existing?.out_request_no || `GKR${Date.now()}${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const timestamp = now();
  if (!existing) await db.prepare("INSERT INTO alipay_refunds(id,order_id,out_request_no,amount_cents,status,created_at,updated_at) VALUES(?,?,?,?, 'requested',?,?)")
    .bind(crypto.randomUUID(), order.id, outRequestNo, order.amount_cents, timestamp, timestamp).run();
  try {
    const result = await (await sdk(env)).exec('alipay.trade.refund', { bizContent: { out_trade_no: order.provider_order_id, refund_amount: money(order.amount_cents), out_request_no: outRequestNo } });
    if (result.code !== '10000' || result.fundChange !== 'Y') throw new ReportInputError('PAYMENT_REFUND_FAILED', '退款尚未确认成功，请通过退款查询确认。');
  await confirmRefund(db, order, outRequestNo, result);
    return { refunded: true, outRequestNo };
  } catch (error) {
    await db.prepare("UPDATE alipay_refunds SET status='unknown',updated_at=? WHERE out_request_no=? AND status='requested'").bind(now(), outRequestNo).run();
    throw error;
  }
}
async function confirmRefund(db, order, outRequestNo, result) {
  const timestamp = now();
  await db.prepare("UPDATE alipay_refunds SET status='succeeded',provider_refund_no=?,updated_at=? WHERE out_request_no=?")
    .bind(result.tradeNo || null, timestamp, outRequestNo).run();
  const changed = await db.prepare("UPDATE orders SET status='refunded',refunded_at=? WHERE id=? AND status='paid'").bind(timestamp, order.id).run();
  if (changed.meta?.changes) await db.prepare("UPDATE entitlements SET status='revoked' WHERE id=? AND status='active'").bind(`order:${order.id}`).run();
}
export async function queryRefund(db, env, orderId) {
  const order = await loadOrderForAdmin(db, orderId);
  const refund = (await db.prepare('SELECT * FROM alipay_refunds WHERE order_id=? ORDER BY created_at DESC LIMIT 1').bind(order.id).all()).results?.[0];
  if (!refund) throw new ReportInputError('REFUND_NOT_FOUND', '该订单尚无退款记录。');
  const result = await (await sdk(env)).exec('alipay.trade.fastpay.refund.query', { bizContent: { out_trade_no: order.provider_order_id, out_request_no: refund.out_request_no } });
  if (result.code !== '10000') throw new ReportInputError('PAYMENT_REFUND_QUERY_FAILED', '退款状态暂无法确认。');
  if (result.refundStatus === 'REFUND_SUCCESS') await confirmRefund(db, order, refund.out_request_no, result);
  return { outRequestNo: refund.out_request_no, status: result.refundStatus || 'UNKNOWN', refunded: result.refundStatus === 'REFUND_SUCCESS' };
}
