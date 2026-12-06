CREATE TABLE redemption_codes (
 id TEXT PRIMARY KEY,
 code_hash TEXT NOT NULL UNIQUE,
 product_id TEXT NOT NULL REFERENCES products(id),
 created_by TEXT NOT NULL REFERENCES users(id),
 created_at TEXT NOT NULL,
 redeemed_by TEXT REFERENCES users(id),
 redeemed_at TEXT,
 revoked_at TEXT
);
CREATE TABLE redemption_attempts (
 user_id TEXT PRIMARY KEY REFERENCES users(id),
 window_start INTEGER NOT NULL,
 attempts INTEGER NOT NULL
);
-- The conditional UPDATE and entitlement creation succeed or fail together.
CREATE TRIGGER redemption_grant AFTER UPDATE OF redeemed_by ON redemption_codes
WHEN OLD.redeemed_by IS NULL AND NEW.redeemed_by IS NOT NULL
BEGIN
 INSERT INTO entitlements(id,user_id,product_id,province_code,status,starts_at,ends_at,created_at)
 VALUES('redeem:' || NEW.id,NEW.redeemed_by,NEW.product_id,NULL,'active',NEW.redeemed_at,NULL,NEW.redeemed_at);
END;
