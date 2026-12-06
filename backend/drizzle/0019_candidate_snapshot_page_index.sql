-- 0019_candidate_snapshot_page_index.sql
-- 抽查进度、按页取候选、快照统计都按“快照 + 页码”查询。候选表每行带完整原始记录（payload_json），
-- 不走覆盖索引时每次要读几万行大记录，约 1 秒；这个索引让这些统计只读索引。

CREATE INDEX IF NOT EXISTS official_fact_candidates_snapshot_page_idx
  ON official_fact_candidates(snapshot_id, source_page, review_status, check_flags, province_code);
