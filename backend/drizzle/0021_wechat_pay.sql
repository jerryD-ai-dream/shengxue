-- 0021_wechat_pay.sql
-- 微信支付（商户号直连）：回调记录、退款记录、微信内付款用的 openid；产品改用购买页上的名称。
-- 订单仍用 orders 表（provider='wechatpay'），开通仍写 entitlements，服务期取 products.duration_days。

CREATE TABLE IF NOT EXISTS wechat_notify_events (
 notify_id TEXT PRIMARY KEY,
 order_id TEXT NOT NULL REFERENCES orders(id),
 transaction_id TEXT,
 trade_state TEXT NOT NULL,
 created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wechat_refunds (
 id TEXT PRIMARY KEY,
 order_id TEXT NOT NULL REFERENCES orders(id),
 out_refund_no TEXT NOT NULL UNIQUE,
 amount_cents INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('requested','succeeded','failed','unknown')),
 provider_refund_no TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS wechat_refunds_order_idx ON wechat_refunds(order_id, created_at);

CREATE TABLE IF NOT EXISTS wechat_openids (
 user_id TEXT NOT NULL REFERENCES users(id),
 appid TEXT NOT NULL,
 openid TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 PRIMARY KEY(user_id, appid)
);

CREATE INDEX IF NOT EXISTS orders_provider_status_idx ON orders(provider, status, created_at);

UPDATE products SET name = '高一选科 AI 分析' WHERE id = 'selection-starter-19-9';
UPDATE products SET name = '高三志愿基础版' WHERE id = 'admission-199';
UPDATE products SET name = '高三志愿深度版' WHERE id = 'admission-399';

-- 管理员专用的 1 分钱测试商品：商户号配好后真付一笔、再退款，确认微信支付接通。
-- active=0，不出现在公开产品列表；付款后不开通任何权益（见 order-fulfillment.mjs）。
INSERT OR IGNORE INTO products (id, name, tier, price_cents, currency, active, created_at, duration_days)
VALUES ('paytest-1fen', '微信支付接通测试', 'free', 1, 'CNY', 0, CURRENT_TIMESTAMP, NULL);
