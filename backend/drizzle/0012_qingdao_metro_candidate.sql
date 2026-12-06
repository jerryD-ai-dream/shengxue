-- 0012_qingdao_metro_candidate.sql
-- 青岛地铁倒班这条就业事实原来写死在 evidence-repository.mjs 里，绕过了人工核验。
-- 现在改为放进审核队列：审核员打开原始公告核对通过后，才会进入 official_facts 被报告引用。

INSERT OR IGNORE INTO official_fact_snapshots (id, version, source_manifest_url, source_manifest_sha256, imported_at, imported_by, status)
VALUES ('snapshot:qingdao-metro-2025-campus', 'qingdao-metro-2025-campus', 'https://www.qd-metro.com/informationInfo.php?id=9906',
  '5db98ec328cd4a16d74c142753119b97b3bba58689f7fc71aa36716f3faea4e3', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'migration-0012', 'draft');

INSERT OR IGNORE INTO official_fact_candidates
  (id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, source_checked_at, source_status, content_sha256, payload_json, review_status, created_at)
VALUES ('job:qingdao-metro-2025-shift', 'snapshot:qingdao-metro-2025-campus', 'ALL', 'admission', 'employment_notice',
  '青岛地铁运营有限公司在2025届校园补招公告中要求运作方向和维护方向岗位能适应白班夜班倒班作业。仅为该公司该批次岗位示例。',
  'https://www.qd-metro.com/informationInfo.php?id=9906', '青岛地铁', '2025届校园补充招聘公告，招聘条件', NULL, 'published_notice',
  '5db98ec328cd4a16d74c142753119b97b3bba58689f7fc71aa36716f3faea4e3',
  '{"city":"青岛","employer":"青岛地铁运营有限公司","topic":"倒班作业"}', 'pending', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
