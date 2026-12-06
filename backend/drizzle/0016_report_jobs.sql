-- 0016_report_jobs.sql
-- AI 报告改为异步：提交后立即返回任务编号，浏览器轮询结果。
-- 原来一个请求要同步等两次大模型调用（最长约 200 秒），手机切后台、网络抖一下就前功尽弃。

CREATE TABLE IF NOT EXISTS report_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  request_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  unlocked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('running', 'done', 'failed')) DEFAULT 'running',
  report_id TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS report_jobs_request_idx ON report_jobs(user_id, request_id);
CREATE INDEX IF NOT EXISTS report_jobs_user_status_idx ON report_jobs(user_id, status);
