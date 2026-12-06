-- 0014_feedback.sql
-- 网站反馈与高三内测登记。原来只能「下载反馈文件再手动发送」，公开上线后收不到，这里改为直接提交到服务器。

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  kind TEXT NOT NULL CHECK(kind IN ('feedback', 'beta_admission', 'province_request')),
  topic TEXT,
  province_code TEXT,
  message TEXT NOT NULL,
  contact TEXT,
  page TEXT,
  status TEXT NOT NULL CHECK(status IN ('new', 'done')) DEFAULT 'new',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feedback_created_idx ON feedback(created_at);
