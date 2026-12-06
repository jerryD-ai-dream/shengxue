// 高一报告“只重算表格”：家长改了学校开设的组合、方向、名次这类条件时，
// 组合表、方向表、门类表都由程序重新计算，不调用大模型，不计报告份数。
// AI 解读原样保留，并在报告里写明是哪一次按原条件生成的（analysis.recalc），提醒以新表格为准。
// 结果另存为一份新报告（原报告不动），记审计事件 report_recalculated。
import { ReportInputError } from './ai-report.mjs';
import { buildSelectionAnalysis, sanitizeSelection, selectionNotes } from './selection-analysis.mjs';
import { readOwnedReport, reportStage } from './report-access.mjs';

const limitOf = (value, fallback) => { const n = Number(value ?? fallback); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };

export async function recalcReport(db, userId, reportId, rawSelection, env = {}) {
  const saved = await readOwnedReport(db, userId, reportId);
  if (reportStage(saved) !== 'selection' || !saved.report?.analysis) throw new ReportInputError('RECALC_UNSUPPORTED', '只有高一选科报告可以只重算表格。');
  const daily = limitOf(env.REPORTS_RECALC_DAILY_LIMIT, 30);
  if (daily) {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const used = await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE user_id = ? AND event_type = 'report_recalculated' AND created_at > ?").bind(userId, since).all();
    if (Number(used.results?.[0]?.n || 0) >= daily) throw new ReportInputError('REPORT_RATE_LIMITED', `24 小时内最多重算 ${daily} 次表格，请明天再试。`);
  }
  const selection = sanitizeSelection(rawSelection, saved.provinceCode);
  const profile = { stage: 'selection', provinceCode: saved.provinceCode, examYear: saved.input?.examYear, goals: saved.input?.goals || [], selection };
  const built = await buildSelectionAnalysis(db, profile);
  if (!built?.analysis) throw new ReportInputError('RECALC_UNAVAILABLE', '这个省份暂时算不出组合表，请稍后再试。');
  const now = new Date().toISOString();
  // 连续重算时，“AI 解读是哪次生成的”一直指向最初调用 AI 的那份报告。
  const aiAt = saved.report.analysis.recalc?.aiAt || saved.createdAt;
  const report = { ...saved.report, analysis: { ...built.analysis, recalc: { aiAt, at: now } } };
  const id = crypto.randomUUID();
  await db.prepare(`INSERT INTO reports (id, user_id, province_code, fact_snapshot_version, algorithm_version, prompt_version, input_json, derived_json, advice_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, userId, saved.provinceCode, saved.factSnapshotVersion, saved.model, saved.promptVersion, JSON.stringify({ ...saved.input, ...selectionNotes(selection) }), JSON.stringify(saved.derived), JSON.stringify(report), now).run();
  await db.prepare(`INSERT INTO audit_events (id, user_id, event_type, subject_type, subject_id, metadata_json, created_at)
    VALUES (?, ?, 'report_recalculated', 'report', ?, ?, ?)`)
    .bind(crypto.randomUUID(), userId, id, JSON.stringify({ from: saved.id }), now).run();
  return { id, provinceCode: saved.provinceCode, report };
}
