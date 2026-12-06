CREATE TABLE alipay_notify_events (
 notify_id TEXT PRIMARY KEY,
 order_id TEXT NOT NULL REFERENCES orders(id),
 trade_no TEXT,
 trade_status TEXT NOT NULL,
 created_at TEXT NOT NULL
);
