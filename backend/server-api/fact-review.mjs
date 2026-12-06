import { ReportInputError } from './ai-report.mjs';

const text = (value, max) => typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : '';
const rows = async (db, sql, values) => { const result = await db.prepare(sql).bind(...values).all(); return result?.results || []; };
const reviewableFactTypes = new Set(['policy_rule', 'program_requirement', 'admission_plan', 'admission_record', 'admission_history', 'admission_record_by_stage', 'restriction_record', 'cost_record', 'employment_notice']);

export async function requireRole(db, userId, role) {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '审核数据库尚未连接。');
  const found = await rows(db, 'SELECT role FROM user_roles WHERE user_id = ? AND role = ? LIMIT 1', [userId, role]);
  if (!found.length) throw new ReportInputError('REVIEWER_REQUIRED', '此操作仅限已授权审核员。');
}

export function validateReviewDecision(input) {
  const status = input?.status;
  if (!['approved', 'rejected'].includes(status)) throw new ReportInputError('INVALID_REVIEW_STATUS', '请选择通过或驳回。');
  if (input?.confirmedSource !== true) throw new ReportInputError('SOURCE_CONFIRMATION_REQUIRED', '请先确认已打开并核对原始官方来源。');
  const note = text(input?.note, 1000);
  if (!note) throw new ReportInputError('REVIEW_NOTE_REQUIRED', '请记录核对范围或驳回原因。');
  return { status, note };
}

export async function pendingCandidates(db, { province, factType, limit = 20 }) {
  const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const filters = ["c.review_status = 'pending'"];
  const values = [];
  if (province && /^[A-Z]{2}$/.test(province)) { filters.push('c.province_code = ?'); values.push(province); }
  if (factType && reviewableFactTypes.has(factType)) {
    filters.push('c.fact_type = ?');
    values.push(factType);
  }
  values.push(max);
  return rows(db, `SELECT c.id, c.province_code, c.stage, c.fact_type, c.claim, c.source_url, c.source_publisher, c.source_locator, c.source_status, c.payload_json, s.version AS snapshot_version
    FROM official_fact_candidates c JOIN official_fact_snapshots s ON c.snapshot_id = s.id
    WHERE ${filters.join(' AND ')} ORDER BY c.province_code, c.id LIMIT ?`, values);
}

export async function candidateSummary(db) {
  const items = await rows(db, `SELECT province_code, fact_type, review_status, COUNT(*) AS count
    FROM official_fact_candidates
    GROUP BY province_code, fact_type, review_status
    ORDER BY province_code, fact_type, review_status`, []);
  const totals = items.reduce((result, item) => {
    const count = Number(item.count) || 0;
    result.all += count;
    result[item.review_status] = (result[item.review_status] || 0) + count;
    return result;
  }, { all: 0, pending: 0, approved: 0, rejected: 0 });
  return { totals, items: items.map(item => ({ ...item, count: Number(item.count) || 0 })) };
}

// 按页审核：列出还有待审候选的官方 PDF 页（可按院校/专业关键词筛选，例如“山东”）。
// 关键词只匹配原文冒号前的“院校的专业”部分，否则“山东”会命中每一条（原文里都有“山东2027年及以后”）。
export async function pendingPages(db, { province, keyword, limit = 30 }) {
  if (!/^[A-Z]{2}$/.test(province || '')) throw new ReportInputError('PROVINCE_REQUIRED', '请先选择省份。');
  const max = Math.min(Math.max(Number(limit) || 30, 1), 100);
  const word = text(keyword, 40);
  const values = [province];
  if (word) values.push(word);
  values.push(max);
  return rows(db, `SELECT c.snapshot_id, s.version AS snapshot_version, c.source_page, COUNT(*) AS pending,
      SUM(CASE WHEN c.check_flags IS NOT NULL THEN 1 ELSE 0 END) AS flagged
    FROM official_fact_candidates c JOIN official_fact_snapshots s ON c.snapshot_id = s.id
    WHERE c.province_code = ? AND c.fact_type = 'program_requirement' AND c.review_status = 'pending' AND c.source_page IS NOT NULL
      ${word ? "AND instr(substr(c.claim, 1, instr(c.claim || '：', '：')), ?) > 0" : ''}
    GROUP BY c.snapshot_id, c.source_page ORDER BY c.snapshot_id, c.source_page LIMIT ?`, values);
}

// 某一页上的全部候选（含已审），供审核员和原文整页对照。
export async function pageCandidates(db, { snapshotId, page }) {
  const pageNo = Number(page);
  if (!text(snapshotId, 200) || !Number.isInteger(pageNo) || pageNo < 1) throw new ReportInputError('PAGE_REQUIRED', '请指定数据快照和页码。');
  const found = await rows(db, `SELECT id, claim, source_url, source_locator, review_status, review_note, check_flags, payload_json
    FROM official_fact_candidates WHERE snapshot_id = ? AND source_page = ? ORDER BY rowid`, [snapshotId, pageNo]);
  return found.map(row => {
    const payload = JSON.parse(row.payload_json || '{}');
    return {
      id: row.id, claim: row.claim, sourceUrl: row.source_url, locator: row.source_locator,
      reviewStatus: row.review_status, reviewNote: row.review_note,
      checkFlags: row.check_flags ? JSON.parse(row.check_flags) : [],
      institution: payload.institution?.name || '', institutionCode: payload.institution?.code || '',
      programCode: payload.program?.code || '', program: payload.program?.name || '',
      requirement: payload.originalRequirement || '', reviewCopy: payload.reviewCopy || '',
    };
  });
}

// 整页（或勾选的若干条）一次提交同一个结论；已被别人处理的条目跳过，不报错。
export async function reviewCandidates(db, { ids, reviewerId, input }) {
  validateReviewDecision(input);
  if (!Array.isArray(ids) || !ids.length || ids.length > 300 || ids.some(id => !text(id, 300))) throw new ReportInputError('INVALID_BATCH', '一次最多提交 300 条，且至少 1 条。');
  const result = { reviewed: 0, skipped: 0 };
  for (const candidateId of [...new Set(ids)]) {
    try { await reviewCandidate(db, { candidateId, reviewerId, input }); result.reviewed++; }
    catch (error) { if (error.code === 'CANDIDATE_ALREADY_REVIEWED' || error.code === 'CANDIDATE_NOT_FOUND') result.skipped++; else throw error; }
  }
  return result;
}

/* ---------- 随机抽查 + 批量通过 ---------- */
// 抽查页数：凑够约 1,500 条记录，最少 20 页、最多 50 页。
const SAMPLE_TARGET_RECORDS = 1500, SAMPLE_MIN_PAGES = 20, SAMPLE_MAX_PAGES = 50;

// 有逐页候选的数据快照，以及各自的审核进度。
export async function listSnapshots(db) {
  return rows(db, `SELECT c.snapshot_id, s.version, c.province_code, COUNT(*) AS total,
      SUM(CASE WHEN c.review_status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN c.review_status = 'approved' THEN 1 ELSE 0 END) AS approved,
      SUM(CASE WHEN c.review_status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
      SUM(CASE WHEN c.check_flags IS NOT NULL THEN 1 ELSE 0 END) AS flagged,
      COUNT(DISTINCT c.source_page) AS pages
    FROM official_fact_candidates c JOIN official_fact_snapshots s ON c.snapshot_id = s.id
    WHERE c.source_page IS NOT NULL GROUP BY c.snapshot_id ORDER BY c.province_code, c.snapshot_id`, []);
}

// 分层随机抽样：把全部页按顺序等分成 N 段，每段随机抽 1 页。同一快照只抽一次，再调用返回原样本。
export async function drawSample(db, { snapshotId, userId, now = new Date().toISOString() }) {
  if (!text(snapshotId, 200)) throw new ReportInputError('SNAPSHOT_REQUIRED', '请先选择数据快照。');
  const existing = await rows(db, 'SELECT COUNT(*) AS n FROM fact_review_samples WHERE snapshot_id = ?', [snapshotId]);
  if (Number(existing[0]?.n)) return sampleStatus(db, { snapshotId });
  const pages = (await rows(db, 'SELECT source_page AS page, COUNT(*) AS n FROM official_fact_candidates WHERE snapshot_id = ? AND source_page IS NOT NULL GROUP BY source_page ORDER BY source_page', [snapshotId]));
  if (!pages.length) throw new ReportInputError('SNAPSHOT_EMPTY', '这个快照没有可抽查的页。');
  const perPage = pages.reduce((s, p) => s + Number(p.n), 0) / pages.length;
  const count = Math.min(pages.length, Math.max(SAMPLE_MIN_PAGES, Math.min(SAMPLE_MAX_PAGES, Math.ceil(SAMPLE_TARGET_RECORDS / perPage))));
  const random = new Uint32Array(count);
  crypto.getRandomValues(random);
  const statements = [];
  for (let k = 0; k < count; k++) {
    const from = Math.floor(k * pages.length / count), to = Math.floor((k + 1) * pages.length / count);
    const pick = pages[from + (random[k] % Math.max(1, to - from))];
    statements.push(db.prepare('INSERT OR IGNORE INTO fact_review_samples (snapshot_id, source_page, stratum, drawn_by, drawn_at) VALUES (?, ?, ?, ?, ?)').bind(snapshotId, pick.page, k + 1, userId, now));
  }
  statements.push(db.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'fact_sample_drawn', 'official_fact_snapshot', ?, ?, ?)`)
    .bind(crypto.randomUUID(), userId, snapshotId, JSON.stringify({ pages: count, totalPages: pages.length }), now));
  await db.batch(statements);
  return sampleStatus(db, { snapshotId });
}

// 抽查进度。complete：抽中的页全部核对完；clean：抽中页里没有驳回（机器已标记的重复/疑点行除外）。
export async function sampleStatus(db, { snapshotId }) {
  const pages = await rows(db, `SELECT f.source_page AS page, f.stratum, COUNT(c.source_page) AS total,
      SUM(CASE WHEN c.review_status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN c.review_status = 'approved' THEN 1 ELSE 0 END) AS approved,
      SUM(CASE WHEN c.review_status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
      SUM(CASE WHEN c.review_status = 'rejected' AND c.check_flags IS NULL THEN 1 ELSE 0 END) AS problems
    FROM fact_review_samples f LEFT JOIN official_fact_candidates c ON c.snapshot_id = f.snapshot_id AND c.source_page = f.source_page
    WHERE f.snapshot_id = ? GROUP BY f.source_page, f.stratum ORDER BY f.stratum`, [snapshotId]);
  const sampledRecords = pages.reduce((s, p) => s + Number(p.total), 0);
  const problems = pages.reduce((s, p) => s + Number(p.problems), 0);
  const complete = pages.length > 0 && pages.every(p => Number(p.pending) === 0);
  const remaining = await rows(db, "SELECT COUNT(*) AS n FROM official_fact_candidates WHERE snapshot_id = ? AND review_status = 'pending' AND check_flags IS NULL", [snapshotId]);
  const flaggedPending = await rows(db, "SELECT COUNT(*) AS n FROM official_fact_candidates WHERE snapshot_id = ? AND review_status = 'pending' AND check_flags IS NOT NULL", [snapshotId]);
  return {
    snapshotId, drawn: pages.length > 0, pages: pages.map(p => ({ page: p.page, stratum: p.stratum, total: Number(p.total), pending: Number(p.pending), approved: Number(p.approved), rejected: Number(p.rejected), problems: Number(p.problems) })),
    sampledRecords, problems, complete, clean: problems === 0,
    // 0 错时错误率的 95% 置信上限（“三分法则”：3/n）。
    errorRateUpperBound: complete && problems === 0 && sampledRecords ? 3 / sampledRecords : null,
    bulkEligible: Number(remaining[0]?.n) || 0, flaggedPending: Number(flaggedPending[0]?.n) || 0,
  };
}

// 抽查全部完成且无驳回后，把该快照其余未被机器标记的待审记录一次性通过。机器标记的记录必须逐条处理。
export async function bulkApprove(db, { snapshotId, userId, input, now = new Date().toISOString() }) {
  if (input?.confirmed !== true) throw new ReportInputError('BULK_CONFIRM_REQUIRED', '请先勾选确认。');
  const status = await sampleStatus(db, { snapshotId });
  if (!status.drawn) throw new ReportInputError('SAMPLE_REQUIRED', '请先抽取随机页并完成抽查。');
  // 先看有没有发现问题：只要抽查里有一条不一致，就不必等全部核对完，直接拦下。
  if (!status.clean) throw new ReportInputError('SAMPLE_HAS_PROBLEMS', `抽查发现 ${status.problems} 条与原文不一致，不能批量通过。请先排查提取问题。`);
  if (!status.complete) throw new ReportInputError('SAMPLE_INCOMPLETE', '抽中的页还没有全部核对完。');
  if (!status.bulkEligible) return { approved: 0, flaggedPending: status.flaggedPending };
  const note = `随机抽查 ${status.pages.length} 页共 ${status.sampledRecords} 条与官方原文一致后批量通过；本条经机器逐条比对，未逐条人工查看。`;
  const where = "snapshot_id = ? AND review_status = 'pending' AND check_flags IS NULL";
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO official_facts (id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, checked_at, verification_status, priority, active, created_at)
      SELECT 'reviewed:' || id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, ?, 'human_verified', 100, 1, ? FROM official_fact_candidates WHERE ${where}`).bind(now, now, snapshotId),
    db.prepare(`UPDATE official_fact_candidates SET review_status = 'approved', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE ${where}`).bind(userId, now, note, snapshotId),
    db.prepare("UPDATE official_fact_snapshots SET status = 'published' WHERE id = ? AND status IN ('draft', 'reviewed')").bind(snapshotId),
    db.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at) VALUES (?, ?, 'fact_bulk_approved', 'official_fact_snapshot', ?, ?, ?)`)
      .bind(crypto.randomUUID(), userId, snapshotId, JSON.stringify({ approved: status.bulkEligible, sampledPages: status.pages.length, sampledRecords: status.sampledRecords, errorRateUpperBound: status.errorRateUpperBound }), now),
  ]);
  return { approved: status.bulkEligible, flaggedPending: status.flaggedPending, note };
}

export async function reviewCandidate(db, { candidateId, reviewerId, input, now = new Date().toISOString() }) {
  const decision = validateReviewDecision(input);
  const found = await rows(db, `SELECT c.*, s.version AS snapshot_version FROM official_fact_candidates c
    JOIN official_fact_snapshots s ON c.snapshot_id = s.id WHERE c.id = ? LIMIT 1`, [candidateId]);
  const candidate = found[0];
  if (!candidate) throw new ReportInputError('CANDIDATE_NOT_FOUND', '未找到该候选事实。');
  if (candidate.review_status !== 'pending') throw new ReportInputError('CANDIDATE_ALREADY_REVIEWED', '该候选事实已被处理，请刷新列表。');
  const changed = await db.prepare(`UPDATE official_fact_candidates SET review_status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?
    WHERE id = ? AND review_status = 'pending'`).bind(decision.status, reviewerId, now, decision.note, candidateId).run();
  if (!changed?.meta?.changes) throw new ReportInputError('CANDIDATE_ALREADY_REVIEWED', '该候选事实刚被其他审核员处理，请刷新列表。');
  if (decision.status === 'approved') {
    await db.prepare(`INSERT OR IGNORE INTO official_facts
      (id, snapshot_id, province_code, stage, fact_type, claim, source_url, source_publisher, source_locator, checked_at, verification_status, priority, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'human_verified', 100, 1, ?)`)
      .bind(`reviewed:${candidate.id}`, candidate.snapshot_id, candidate.province_code, candidate.stage, candidate.fact_type, candidate.claim, candidate.source_url, candidate.source_publisher, candidate.source_locator, now, now).run();
    await db.prepare(`UPDATE official_fact_snapshots SET status = 'published' WHERE id = ? AND status IN ('draft', 'reviewed')`).bind(candidate.snapshot_id).run();
  }
  await db.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at)
    VALUES (?, ?, 'fact_reviewed', 'official_fact_candidate', ?, ?, ?)`)
    .bind(crypto.randomUUID(), reviewerId, candidateId, JSON.stringify({ status: decision.status, snapshotVersion: candidate.snapshot_version }), now).run();
  return { id: candidateId, status: decision.status };
}
