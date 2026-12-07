// 支付宝、微信共用的订单开通逻辑：订单改为已付，再按产品服务期开通权益。
// 回调可能重试、也可能和主动查单同时到达：订单只从 pending 改一次，权益用固定 id + INSERT OR IGNORE，
// 所以无论来几次都只开通一份。

const now = () => new Date().toISOString();

// 管理员专用的 1 分钱接通测试商品：付款只记订单，不开通任何权益。
export const TEST_PRODUCT_ID = 'paytest-1fen';

export async function markOrderPaid(db, order) {
  const paidAt = now();
  await db.prepare("UPDATE orders SET status='paid',paid_at=? WHERE id=? AND status='pending'").bind(paidAt, order.id).run();
  // 上一次请求可能已把订单改成 paid、却在开通权益前失败；只要订单最终是 paid，就补开权益。
  const current = (await db.prepare('SELECT status,paid_at FROM orders WHERE id=?').bind(order.id).all()).results?.[0];
  if (current?.status !== 'paid') return false;
  if (order.product_id === TEST_PRODUCT_ID) return true;
  const startsAt = current.paid_at || paidAt;
  // 服务期从付款时算，天数取自 products.duration_days（NULL 表示不设到期日）。
  const product = (await db.prepare('SELECT duration_days FROM products WHERE id=?').bind(order.product_id).all()).results?.[0];
  const days = Number(product?.duration_days);
  const endsAt = Number.isFinite(days) && days > 0 ? new Date(new Date(startsAt).getTime() + days * 86400000).toISOString() : null;
  await db.prepare('INSERT OR IGNORE INTO entitlements(id,user_id,product_id,province_code,status,starts_at,ends_at,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(`order:${order.id}`, order.user_id, order.product_id, null, 'active', startsAt, endsAt, startsAt).run();
  return true;
}

// 退款成功：订单改为已退款，同时收回这笔订单开通的权益。
export async function markOrderRefunded(db, order) {
  const timestamp = now();
  const changed = await db.prepare("UPDATE orders SET status='refunded',refunded_at=? WHERE id=? AND status='paid'").bind(timestamp, order.id).run();
  if (changed.meta?.changes) await db.prepare("UPDATE entitlements SET status='revoked' WHERE id=? AND status='active'").bind(`order:${order.id}`).run();
}

// 哪些产品现在可以在线购买。高三报告还在内测，默认只卖高一；开卖时在服务器设置里加上产品 id。
export function sellableProductIds(env) {
  const raw = String(env.SALE_PRODUCT_IDS ?? 'selection-starter-19-9');
  return new Set(raw.split(',').map(item => item.trim()).filter(Boolean));
}
