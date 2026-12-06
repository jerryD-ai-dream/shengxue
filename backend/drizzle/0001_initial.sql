-- 账号、短信验证、订单、权益、报告及审计记录。适用于 SQLite/D1。
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  phone_verified_at TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sms_challenges (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX sms_challenges_phone_purpose_idx ON sms_challenges(phone, purpose, created_at);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL CHECK(tier IN ('free', 'family', 'pro')),
  price_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CNY',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CNY',
  provider TEXT NOT NULL,
  provider_order_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('pending', 'paid', 'refunded', 'closed')),
  created_at TEXT NOT NULL,
  paid_at TEXT,
  refunded_at TEXT
);
CREATE INDEX orders_user_idx ON orders(user_id, created_at);

CREATE TABLE entitlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  province_code TEXT,
  status TEXT NOT NULL CHECK(status IN ('active', 'expired', 'revoked')),
  starts_at TEXT NOT NULL,
  ends_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX entitlements_user_scope_idx ON entitlements(user_id, province_code, status);

INSERT INTO products (id, name, tier, price_cents, currency, active, created_at)
VALUES ('selection-starter-19-9', '高一选科入门版', 'family', 1990, 'CNY', 1, CURRENT_TIMESTAMP);

INSERT INTO products (id, name, tier, price_cents, currency, active, created_at) VALUES
('admission-99', '高三志愿核验版', 'family', 9900, 'CNY', 1, CURRENT_TIMESTAMP),
('admission-199', '高三志愿决策版', 'pro', 19900, 'CNY', 1, CURRENT_TIMESTAMP),
('admission-399', '高三志愿全景版', 'pro', 39900, 'CNY', 1, CURRENT_TIMESTAMP);

CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  province_code TEXT NOT NULL,
  fact_snapshot_version TEXT NOT NULL,
  algorithm_version TEXT,
  prompt_version TEXT,
  input_json TEXT NOT NULL,
  derived_json TEXT,
  advice_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  event_type TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);

-- Immutable official facts used by the AI evidence retriever. New source
-- imports create a new snapshot/version; they never silently overwrite the
-- basis of a previously generated report.
CREATE TABLE official_fact_snapshots (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL UNIQUE,
  source_manifest_url TEXT NOT NULL,
  source_manifest_sha256 TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  imported_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('draft', 'reviewed', 'published', 'retired'))
);

CREATE TABLE official_facts (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES official_fact_snapshots(id),
  province_code TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('selection', 'admission', 'all')),
  fact_type TEXT NOT NULL,
  claim TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_publisher TEXT NOT NULL,
  source_locator TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK(verification_status IN ('machine_checked', 'human_verified', 'retired')),
  priority INTEGER NOT NULL DEFAULT 100,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX official_facts_lookup_idx ON official_facts(province_code, stage, active, priority);

-- Raw extracted records are staged here first. A reviewer compares source_url
-- and source_locator with the original document before promotion. AI queries
-- never read this table directly.
CREATE TABLE official_fact_candidates (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES official_fact_snapshots(id),
  province_code TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('selection', 'admission', 'all')),
  fact_type TEXT NOT NULL,
  claim TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_publisher TEXT NOT NULL,
  source_locator TEXT NOT NULL,
  source_checked_at TEXT,
  source_status TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  review_status TEXT NOT NULL CHECK(review_status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX official_fact_candidates_review_idx ON official_fact_candidates(snapshot_id, province_code, stage, review_status);
