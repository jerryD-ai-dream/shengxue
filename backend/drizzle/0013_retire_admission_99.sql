-- 0013_retire_admission_99.sql
-- 高三 99 元「核验版」前台早已不展示，这里正式停售：不能再下单或生成新兑换码。
-- 已经开通的 admission-99 权益不受影响（权益校验不看 products.active），到期前照常可用。

UPDATE products SET active = 0 WHERE id = 'admission-99';
