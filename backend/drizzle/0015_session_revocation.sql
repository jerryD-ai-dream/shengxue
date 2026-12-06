-- 0015_session_revocation.sql
-- 改密码、管理员重置密码、或「退出所有设备」时写入当前时间；早于这个时间签发的登录会话一律作废。
ALTER TABLE users ADD COLUMN sessions_valid_after TEXT;
