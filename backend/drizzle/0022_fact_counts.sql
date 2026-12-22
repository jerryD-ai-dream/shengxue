-- 各省事实条数汇总，由触发器随 official_facts 的增删改自动更新。
-- 原来每次打开高一页面都要把 official_facts（约 150 万行）整张统计一遍，服务器十几秒内处理不了别的请求。
-- 按快照分开计数：快照从草稿变为已发布时不用改这张表，读取时再按快照状态筛选。
CREATE TABLE official_fact_counts (
  snapshot_id TEXT NOT NULL,
  province_code TEXT NOT NULL,
  stage TEXT NOT NULL,
  fact_type TEXT NOT NULL,
  verified_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (snapshot_id, province_code, stage, fact_type)
) WITHOUT ROWID;

INSERT INTO official_fact_counts (snapshot_id, province_code, stage, fact_type, verified_count)
  SELECT snapshot_id, province_code, stage, fact_type, COUNT(*) FROM official_facts
  WHERE active = 1 AND verification_status = 'human_verified'
  GROUP BY snapshot_id, province_code, stage, fact_type;

CREATE TRIGGER official_fact_counts_insert AFTER INSERT ON official_facts
WHEN NEW.active = 1 AND NEW.verification_status = 'human_verified'
BEGIN
  INSERT OR IGNORE INTO official_fact_counts (snapshot_id, province_code, stage, fact_type) VALUES (NEW.snapshot_id, NEW.province_code, NEW.stage, NEW.fact_type);
  UPDATE official_fact_counts SET verified_count = verified_count + 1
    WHERE snapshot_id = NEW.snapshot_id AND province_code = NEW.province_code AND stage = NEW.stage AND fact_type = NEW.fact_type;
END;

CREATE TRIGGER official_fact_counts_delete AFTER DELETE ON official_facts
WHEN OLD.active = 1 AND OLD.verification_status = 'human_verified'
BEGIN
  UPDATE official_fact_counts SET verified_count = verified_count - 1
    WHERE snapshot_id = OLD.snapshot_id AND province_code = OLD.province_code AND stage = OLD.stage AND fact_type = OLD.fact_type;
END;

-- 更新分成“先减旧值、再加新值”两步，停用、启用、改省份或改类型都能对上。
CREATE TRIGGER official_fact_counts_update_old AFTER UPDATE OF snapshot_id, province_code, stage, fact_type, active, verification_status ON official_facts
WHEN OLD.active = 1 AND OLD.verification_status = 'human_verified'
BEGIN
  UPDATE official_fact_counts SET verified_count = verified_count - 1
    WHERE snapshot_id = OLD.snapshot_id AND province_code = OLD.province_code AND stage = OLD.stage AND fact_type = OLD.fact_type;
END;

CREATE TRIGGER official_fact_counts_update_new AFTER UPDATE OF snapshot_id, province_code, stage, fact_type, active, verification_status ON official_facts
WHEN NEW.active = 1 AND NEW.verification_status = 'human_verified'
BEGIN
  INSERT OR IGNORE INTO official_fact_counts (snapshot_id, province_code, stage, fact_type) VALUES (NEW.snapshot_id, NEW.province_code, NEW.stage, NEW.fact_type);
  UPDATE official_fact_counts SET verified_count = verified_count + 1
    WHERE snapshot_id = NEW.snapshot_id AND province_code = NEW.province_code AND stage = NEW.stage AND fact_type = NEW.fact_type;
END;
