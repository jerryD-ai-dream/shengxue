-- 0017_candidate_source_page.sql
-- 山东、浙江各有 4–5 万条选科要求候选，逐条审核不现实。
-- 记下每条候选所在的官方 PDF 页码和机器二次核对结果，审核台就能按页对照原文整页审核。

ALTER TABLE official_fact_candidates ADD COLUMN source_page INTEGER;
ALTER TABLE official_fact_candidates ADD COLUMN check_flags TEXT;
CREATE INDEX IF NOT EXISTS official_fact_candidates_page_idx
  ON official_fact_candidates(province_code, fact_type, review_status, snapshot_id, source_page);
