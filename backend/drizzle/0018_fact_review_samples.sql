-- 0018_fact_review_samples.sql
-- 随机抽查 + 批量通过：每个数据快照抽一次随机页（分层抽样，整份文件前中后都覆盖），
-- 审核员把抽中的页全部核对完、且没有驳回，才允许把该快照其余未标记的记录批量通过。

CREATE TABLE IF NOT EXISTS fact_review_samples (
  snapshot_id TEXT NOT NULL REFERENCES official_fact_snapshots(id),
  source_page INTEGER NOT NULL,
  stratum INTEGER NOT NULL,
  drawn_by TEXT NOT NULL,
  drawn_at TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, source_page)
);
