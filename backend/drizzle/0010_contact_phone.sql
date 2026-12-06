-- 0010_contact_phone.sql
-- 新增联系手机号字段（选填、未验证）。
--
-- 为什么不复用 users.phone：
--   该列是 NOT NULL UNIQUE，历史设计给手机号验证码账号用；
--   密码账号现在往里写 `account:<uuid>` 这个内部占位标记（见 password-auth.mjs）。
--   直接把真实手机号塞进去会和占位值混在同一列，且 UNIQUE 会让家长给两个孩子
--   注册时互相冲突。所以单开一列，语义清晰：
--     users.phone         → 身份凭证（未来手机号登录用，唯一）
--     users.contact_phone → 联系方式（订单通知与售后，不唯一、不验证）
--   未验证的手机号 phone_verified_at 保持 null。

ALTER TABLE users ADD COLUMN contact_phone TEXT;

CREATE INDEX IF NOT EXISTS idx_users_contact_phone ON users(contact_phone);
