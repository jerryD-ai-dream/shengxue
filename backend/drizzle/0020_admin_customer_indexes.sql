-- 管理员“客户”页按用户汇总报告、反馈，并按注册时间排序。
CREATE INDEX IF NOT EXISTS reports_user_idx ON reports(user_id, created_at);
CREATE INDEX IF NOT EXISTS feedback_user_idx ON feedback(user_id);
CREATE INDEX IF NOT EXISTS users_created_idx ON users(created_at);
