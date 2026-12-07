/**
 * Server-side evidence retrieval for AI reports.
 * Browser payloads never decide what counts as an official fact. Production
 * facts are ingested into D1 from versioned official source files and fetched
 * here before any model request is made.
 */
import { ReportInputError } from './ai-report.mjs';
import { buildSelectionAnalysis, sanitizeSelection, selectionNotes } from './selection-analysis.mjs';
import { admissionOpen, buildAdmissionAnalysis, sanitizeAdmission } from './admission-analysis.mjs';

const text = (value, max) => typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : '';
const asList = (value, max, itemMax) => Array.isArray(value) ? value.slice(0, max).map(item => text(item, itemMax)).filter(Boolean) : [];

export function sanitizeFamilyProfile(raw) {
  if (!raw || typeof raw !== 'object') throw new ReportInputError('INVALID_PROFILE', '请先完成学生与家庭信息填写。');
  const provinceCode = text(raw.provinceCode || raw.province, 8);
  const stage = text(raw.stage, 30);
  if (!/^[A-Z]{2}$/.test(provinceCode) || !['selection', 'admission'].includes(stage)) throw new ReportInputError('MISSING_PROFILE_SCOPE', '请填写有效的省份与规划阶段。');
  const inputTargets = raw.targets ?? raw.goals;
  const targets = Array.isArray(inputTargets) ? asList(inputTargets, 10, 160) : text(inputTargets, 1600).split(/\n+/).map(item => item.trim()).filter(Boolean).slice(0, 10);
  return {
    provinceCode,
    stage,
    studentSummary: text(raw.studentSummary || raw.selfDescription || raw['self-description'], 3000),
    goals: targets,
    examYear: /^20\d{2}$/.test(String(raw.examYear || raw.year || '')) ? Number(raw.examYear || raw.year) : null,
    workCity: text(raw.workCity, 80),
    studyPlan: text(raw.studyPlan, 160),
    constraints: asList(raw.constraints, 20, 200),
    historicalYear: Number.isInteger(Number(raw.historicalYear || raw.historyYear || raw['history-year'])) ? Number(raw.historicalYear || raw.historyYear || raw['history-year']) : null,
    rank: /^\d{1,7}$/.test(String(raw.rank || '')) ? Number(raw.rank) : null,
    keyword: text(raw.keyword, 80),
    // 高一：各科名次、喜欢程度、兴趣自评、关注门类、学校开设的组合（见 selection-analysis.mjs）。
    selection: stage === 'selection' ? sanitizeSelection(raw.selection, provinceCode) : null,
    // 高三：分数或位次、选考科目、预算、兴趣和方向（见 admission-analysis.mjs）。
    admission: stage === 'admission' ? sanitizeAdmission(raw.admission, provinceCode) : null,
  };
}

const dbRows = async (db, sql, bindings) => {
  const result = await db.prepare(sql).bind(...bindings).all();
  return Array.isArray(result?.results) ? result.results : [];
};

const evidenceTerms = profile => {
  const values = [...profile.goals, profile.keyword].flatMap(value => String(value || '').split(/[\n·•、，,;；/／|｜：:]+/));
  return [...new Set(values.map(value => value.trim()).filter(value => value.length >= 2))].slice(0, 24);
};

// 选科要求原文以“院校名的专业名（专业代码…）：”开头。目标正好是院校名（原文以“目标的”开头）或专业名（含“的目标（”/“的目标：”）
// 时算精确命中，排在只是包含目标文字的记录前面（例如目标“电子科技大学”，不应让“杭州电子科技大学”挤掉“电子科技大学”本身）。
const exactHit = (claim, term) => claim.startsWith(term + '的') ? 2 : (claim.includes('的' + term + '（') || claim.includes('的' + term + '：')) ? 1 : 0;

const scoreFact = (row, terms) => {
  const claim = String(row.claim || '');
  const matched = terms.filter(term => claim.includes(term));
  const policyScore = row.fact_type === 'policy_rule' ? 80 : 0;
  const exactScore = matched.reduce((score, term) => score + [0, 250, 400][exactHit(claim, term)], 0);
  return { ...row, matchedTerms: matched, score: policyScore + exactScore + matched.reduce((score, term) => score + (term.length >= 5 ? 300 : 120), 0) };
};

// 每个目标轮流取一条，避免一个目标（如大学校名）的几十条记录把其他目标挤出前 80 条。
const interleaveByTerm = (rows, terms, limit) => {
  const picked = new Map();
  const lists = [rows.filter(row => row.fact_type === 'policy_rule'), ...terms.map(term => rows.filter(row => row.matchedTerms.includes(term)))];
  for (let i = 0; picked.size < limit && lists.some(list => i < list.length); i++) {
    for (const list of lists) { if (picked.size >= limit) break; const row = list[i]; if (row && !picked.has(row.id)) picked.set(row.id, row); }
  }
  for (const row of rows) { if (picked.size >= limit) break; if (!picked.has(row.id)) picked.set(row.id, row); }
  return rows.filter(row => picked.has(row.id));
};

// 只在两条都是历史投档事实时起作用：历史研究年份优先，其次快照新的（年份大的）优先；其余情况返回 0，保持原排序。
const admissionYearOrder = (left, right, yearKey) => {
  if (left.fact_type !== 'admission_history' || right.fact_type !== 'admission_history') return 0;
  const l = String(left.snapshot_version || ''), r = String(right.snapshot_version || '');
  return (r.includes(yearKey) - l.includes(yearKey)) || r.localeCompare(l);
};

export async function buildServerEvidencePack(db, profile) {
  if (!db?.prepare) throw new ReportInputError('FACTS_NOT_CONFIGURED', '官方事实库尚未连接，暂不能生成 AI 报告。');
  const terms = evidenceTerms(profile);
  // 历史投档事实有多个年份（快照标签如 SD-2026-admissions）。同一优先级内：非投档事实排序与原来完全相同；
  // 投档事实排在其后，家长填写的历史研究年份优先，其次新年份优先，避免按 id 截断时只剩旧年份。
  const historyYearKey = profile.historicalYear ? `-${profile.historicalYear}-admissions@` : '-none-';
  const select = (clause, leadOrder, bindings, limit) => dbRows(db, `SELECT f.id, f.claim, f.source_url, f.source_publisher, f.source_locator, f.checked_at, f.verification_status, f.fact_type, s.version AS snapshot_version
    FROM official_facts f JOIN official_fact_snapshots s ON f.snapshot_id = s.id
    WHERE f.active = 1 AND f.verification_status = 'human_verified' AND s.status = 'published' AND (f.province_code = ? OR f.province_code = 'ALL')
      AND (f.stage = ? OR f.stage = 'all') AND ${clause}
    ORDER BY ${leadOrder}f.priority ASC,
      CASE WHEN f.fact_type = 'admission_history' THEN 1 ELSE 0 END ASC,
      CASE WHEN f.fact_type = 'admission_history' AND instr(s.version, ?) > 0 THEN 0 ELSE 1 END ASC,
      CASE WHEN f.fact_type = 'admission_history' THEN s.version END DESC,
      f.id ASC LIMIT ?`, [profile.provinceCode, profile.stage, ...bindings, historyYearKey, limit]);
  // 一个省有几万条选科要求时，所有目标合在一条查询里按 id 截断，会把排在后面的目标整个截掉。
  // 所以政策规则单独取，每个目标各取一批，精确命中院校名/专业名的排在前面。
  const batches = [select("f.fact_type = 'policy_rule'", '', [], 80)];
  for (const term of terms) {
    batches.push(select('instr(f.claim, ?) > 0', "CASE WHEN instr(f.claim, ? || '的') = 1 THEN 0 WHEN instr(f.claim, '的' || ? || '（') > 0 OR instr(f.claim, '的' || ? || '：') > 0 THEN 1 ELSE 2 END ASC, ", [term, term, term, term], 120));
  }
  const rows = [...new Map((await Promise.all(batches)).flat().map(row => [row.id, row])).values()];
  const rankedRows = rows.filter(row => row.verification_status === 'human_verified' && row.source_url && row.source_publisher && row.source_locator)
    .filter(row => {
      if (!profile.examYear || !['program_requirement', 'policy_rule'].includes(row.fact_type)) return true;
      const scope = row.source_locator + ' ' + row.claim;
      const years = scope.match(/20\d{2}(?=年|届)/g) || [];
      if (years.includes(String(profile.examYear))) return true;
      const onwards = scope.match(/(20\d{2})年及以后/);
      return Boolean(onwards && profile.examYear >= Number(onwards[1]));
    })
    .map(row => scoreFact(row, terms))
    .sort((left, right) => right.score - left.score || admissionYearOrder(left, right, historyYearKey) || left.id.localeCompare(right.id));
  // Database identifiers are provenance keys and may contain ':' or other
  // separators. Model citations use a deliberately narrow, stable identifier
  // format, while the fact text and source locator keep the original evidence
  // fully traceable in the saved report.
  // 高一：先做确定性的选科计算（组合覆盖、门类、目标逐条、成绩、历年投档），它带来的“全表统计”事实占几个名额。
  const selection = profile.stage === 'selection' ? await buildSelectionAnalysis(db, profile)
    : profile.stage === 'admission' && admissionOpen(profile.provinceCode) ? await buildAdmissionAnalysis(db, profile) : null;
  const selectedRows = interleaveByTerm(rankedRows, terms, 80 - (selection?.facts.length || 0));
  const facts = [...(selection?.facts || []), ...selectedRows
    .map((row, index) => ({ id: `F_${String(index + 1).padStart(3, '0')}`, claim: row.claim, source: { url: row.source_url, publisher: row.source_publisher, locator: row.source_locator, snapshot: row.snapshot_version, checkedAt: row.checked_at, status: row.verification_status } }))];
  const unknowns = [...(selection?.unknowns || [])];
  if (!facts.length) unknowns.push(`尚未导入${profile.provinceCode} ${profile.stage}阶段的人工核验事实，不能让模型补充猜测。`);
  if (terms.length) {
    const unmatched = terms.filter(term => !rankedRows.some(row => row.matchedTerms.includes(term)));
    if (unmatched.length) unknowns.push(`尚未检索到与目标“${unmatched.join('、')}”直接匹配的已核验事实；不会用同省其他专业记录替代。`);
    // 只命中名称里含有目标文字的其他院校（如目标“北京工业大学”只找到“北京工业大学耿丹学院”），要明说不是同一所学校。
    // 只对院校名这样提醒；“计算机”这类专业关键词本来就是按包含匹配的。
    const looseOnly = terms.filter(term => /(大学|学院|学校)$/.test(term) && !unmatched.includes(term) && rankedRows.some(row => row.fact_type === 'program_requirement' && row.matchedTerms.includes(term))
      && !rankedRows.some(row => row.matchedTerms.includes(term) && exactHit(String(row.claim || ''), term)));
    if (looseOnly.length) unknowns.push(`没有找到“${looseOnly.join('、')}”本身的选科要求记录，检索到的只是名称包含这些文字的其他院校或专业，不能当作目标本身的要求。`);
  } else if (!(profile.stage === 'admission' && selection)) {
    unknowns.push('未填写高校、专业或关键词；本次仅提供本省通用政策与有限范围内的已核验事实，不作目标专业判断。');
  }
  if (profile.stage === 'admission' && !selection) {
    if (!profile.historicalYear) unknowns.push('未提供同口径历史研究年份。');
    if (!profile.rank) unknowns.push('未提供同口径参考位次；不会估算或虚构位次。');
  }
  const versions = new Set([...selectedRows.map(row => row.snapshot_version), ...(selection?.facts || []).map(fact => fact.source.snapshot)].filter(Boolean));
  // 就业类事实（如青岛地铁倒班公告）也只能经人工审核后从 official_facts 读取，不在代码里写死。
  return {
    facts, derivations: selection?.derivations || [], unknowns, snapshotVersions: [...versions].sort(),
    analysis: selection?.analysis || null,
    profileNotes: profile.selection ? selectionNotes(profile.selection) : selection?.notes || {},
  };
}
