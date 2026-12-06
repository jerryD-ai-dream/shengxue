-- 0011_product_duration.sql
-- 每个产品的服务期（天）。支付或兑换开通时，权益到期时间 = 开通时间 + duration_days。
-- duration_days 为 NULL 表示不设到期日。此前已开通的权益保持原样（不追溯）。

ALTER TABLE products ADD COLUMN duration_days INTEGER;

UPDATE products SET duration_days = 183 WHERE id = 'selection-starter-19-9';
UPDATE products SET duration_days = 365 WHERE id IN ('admission-99', 'admission-199', 'admission-399');

-- 兑换码开通与支付开通使用同一套服务期。
DROP TRIGGER IF EXISTS redemption_grant;
CREATE TRIGGER redemption_grant AFTER UPDATE OF redeemed_by ON redemption_codes
WHEN OLD.redeemed_by IS NULL AND NEW.redeemed_by IS NOT NULL
BEGIN
 INSERT INTO entitlements(id,user_id,product_id,province_code,status,starts_at,ends_at,created_at)
 VALUES('redeem:' || NEW.id,NEW.redeemed_by,NEW.product_id,NULL,'active',NEW.redeemed_at,
  (SELECT CASE WHEN p.duration_days IS NULL THEN NULL
    ELSE strftime('%Y-%m-%dT%H:%M:%fZ', NEW.redeemed_at, '+' || p.duration_days || ' days') END
   FROM products p WHERE p.id = NEW.product_id),
  NEW.redeemed_at);
END;
