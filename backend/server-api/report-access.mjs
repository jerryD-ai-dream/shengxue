import { ReportInputError } from './ai-report.mjs';

const dbRows = async (db, sql, bindings) => {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '账户与报告数据库尚未连接。');
  const result = await db.prepare(sql).bind(...bindings).all();
  return Array.isArray(result?.results) ? result.results : [];
};

export async function activeEntitlement(db, userId, productId, provinceCode, now = new Date().toISOString()) {
  const rows = await dbRows(db, `SELECT id, product_id, province_code, ends_at FROM entitlements
    WHERE user_id = ? AND product_id = ? AND status = 'active' AND starts_at <= ?
      AND (ends_at IS NULL OR ends_at > ?) AND (province_code IS NULL OR province_code = ?)
    ORDER BY created_at DESC LIMIT 1`, [userId, productId, now, now, provinceCode]);
  return rows[0] || null;
}

export async function requireEntitlement(db, userId, productId, provinceCode) {
  const entitlement = await activeEntitlement(db, userId, productId, provinceCode);
  if (!entitlement) throw new ReportInputError('ENTITLEMENT_REQUIRED', '当前套餐尚未开通，不能生成此报告。');
  return entitlement;
}

export async function requireStageEntitlement(db, userId, stage, provinceCode) {
  const products = stage === 'selection'
    ? ['selection-starter-19-9']
    : ['admission-399', 'admission-199', 'admission-99'];
  for (const productId of products) {
    const entitlement = await activeEntitlement(db, userId, productId, provinceCode);
    if (entitlement) return { ...entitlement, productId };
  }
  throw new ReportInputError('ENTITLEMENT_REQUIRED', '当前阶段的 AI 报告权益尚未开通，请先在“我的账号”使用兑换码或完成支付。');
}

export async function hasDownloadAccess(db,userId,stage,provinceCode){
 if(!['selection','admission'].includes(stage))throw new ReportInputError('INVALID_STAGE','资料阶段无效。');
 const products=stage==='selection'?['selection-starter-19-9']:['admission-99','admission-199','admission-399'];
 for(const product of products)if(await activeEntitlement(db,userId,product,provinceCode))return true;
 return false;
}

export async function requireDownloadAccess(db,userId,stage,provinceCode){
 if(await hasDownloadAccess(db,userId,stage,provinceCode))return;
 throw new ReportInputError('ENTITLEMENT_REQUIRED','下载完整报告需要先开通本阶段服务。');
}

export const reportStage = report => String(report?.derived?.productId || '').startsWith('selection') ? 'selection' : 'admission';

// 未开通时网页上只给「预览版」：摘要、前两条发现、第一条行动；其余内容在服务器端就不下发，
// 只告诉前端还锁着多少条，付款下载后才能看到完整版。
export function previewReport(content = {}) {
  const findings = Array.isArray(content.findings) ? content.findings : [];
  const actions = Array.isArray(content.actions) ? content.actions : [];
  const unknowns = Array.isArray(content.unknowns) ? content.unknowns : [];
  const shownFindings = findings.slice(0, 2);
  const shownIds = new Set(shownFindings.flatMap(item => item.evidenceIds || []));
  // 高一的计算结果：预览只给推荐的前三个组合和各科位置；门类表、目标逐条、历年投档、全部组合排序留在完整版。
  const analysis = content.analysis;
  // 免费预览：孩子的情况、方向（不含逐组合比例）和前三个组合；其余在完整版。
  const previewAnalysis = analysis ? { ...analysis, combos: (analysis.combos || []).slice(0, 3), gates: null, goals: [], history: [], strength: null, differences: null,
    directions: (analysis.directions || []).map(({ shares, ...rest }) => ({ ...rest, shares: null })) } : undefined;
  return {
    ...content,
    ...(analysis ? { analysis: previewAnalysis } : {}),
    findings: shownFindings,
    actions: actions.slice(0, 1),
    unknowns: [],
    references: (content.references || []).filter(ref => shownIds.has(ref.id)),
    locked: {
      findings: Math.max(findings.length - 2, 0), actions: Math.max(actions.length - 1, 0), unknowns: unknowns.length,
      ...(analysis ? { combos: Math.max((analysis.combos || []).length - 3, 0), gates: analysis.gates?.rows?.length || 0, goals: (analysis.goals || []).length, history: (analysis.history || []).length, strength: analysis.strength?.goals?.length || 0, differences: analysis.differences ? 1 : 0, dirTable: (analysis.directions || []).length } : {}),
    },
  };
}

export async function saveReport(db, { userId, provinceCode, factSnapshotVersion, productId, input, report, quality, provenance, now = new Date().toISOString() }) {
  if (!db?.prepare) throw new ReportInputError('DATABASE_NOT_CONFIGURED', '报告数据库尚未连接。');
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO reports (id, user_id, province_code, fact_snapshot_version, algorithm_version, prompt_version, input_json, derived_json, advice_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, userId, provinceCode, factSnapshotVersion, provenance.primaryModel, provenance.promptVersion, JSON.stringify(input), JSON.stringify({ productId, factIds: provenance.factIds, quality }), JSON.stringify(report), now).run();
  await db.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at)
    VALUES (?, ?, 'report_generated', 'report', ?, ?, ?)`)
    .bind(crypto.randomUUID(), userId, id, JSON.stringify({ productId, factSnapshotVersion, primaryModel: provenance.primaryModel, reviewModel: provenance.reviewModel }), now).run();
  return id;
}

export async function readOwnedReport(db, userId, reportId) {
  const rows = await dbRows(db, `SELECT id, province_code, fact_snapshot_version, algorithm_version, prompt_version, input_json, derived_json, advice_json, created_at
    FROM reports WHERE id = ? AND user_id = ? LIMIT 1`, [reportId, userId]);
  if (!rows[0]) throw new ReportInputError('REPORT_NOT_FOUND', '未找到这份报告或您没有访问权限。');
  const row = rows[0];
  return { id: row.id, provinceCode: row.province_code, factSnapshotVersion: row.fact_snapshot_version, model: row.algorithm_version, promptVersion: row.prompt_version, input: JSON.parse(row.input_json), derived: JSON.parse(row.derived_json || '{}'), report: JSON.parse(row.advice_json), createdAt: row.created_at };
}

export async function listOwnedReports(db, userId, limit = 20) {
  const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const rows = await dbRows(db, `SELECT id, province_code, fact_snapshot_version, algorithm_version, prompt_version, derived_json, created_at
    FROM reports WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, [userId, max]);
  return rows.map(row => {
    const derived = JSON.parse(row.derived_json || '{}');
    return { id: row.id, provinceCode: row.province_code, productId: derived.productId || null, factSnapshotVersion: row.fact_snapshot_version, model: row.algorithm_version, promptVersion: row.prompt_version, createdAt: row.created_at };
  });
}
