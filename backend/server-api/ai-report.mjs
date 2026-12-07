/**
 * AI report guardrail layer.
 *
 * This module deliberately accepts only a bounded evidence pack.  An LLM may
 * explain and compare that evidence, but it cannot become a source of facts.
 * No chain-of-thought is requested, stored, or returned.
 */
const MAX_FACTS = 80;
const MAX_DERIVATIONS = 40;
const MAX_TEXT = 8000;
const PRODUCTS = new Set(['admission-99', 'admission-199', 'admission-399', 'selection-starter-19-9']);

export class ReportInputError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const text = (value, max = MAX_TEXT) => typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null;
const safeArray = (value, max) => Array.isArray(value) && value.length <= max ? value : [];

function id(value, prefix) {
  return typeof value === 'string' && new RegExp(`^${prefix}[A-Za-z0-9_-]{2,80}$`).test(value);
}

function cleanFact(value) {
  if (!value || !id(value.id, 'F_') || !text(value.claim, 1200)) return null;
  const source = value.source;
  if (!source || !text(source.url, 1800) || !/^https?:\/\//.test(source.url) || !text(source.publisher, 160) || !text(source.locator, 300)) return null;
  return { id: value.id, claim: value.claim.trim(), source: { url: source.url.trim(), publisher: source.publisher.trim(), locator: source.locator.trim(), snapshot: text(source.snapshot, 150), checkedAt: text(source.checkedAt, 40) || null, status: text(source.status, 80) || 'unverified' } };
}

// 推导可以基于官方事实（F_），也可以基于家长自述（P_，如各科名次）；编号都必须真实存在。
function cleanDerivation(value, factIds) {
  if (!value || !id(value.id, 'D_') || !text(value.statement, 1200) || !Array.isArray(value.basedOn) || !value.basedOn.length || !value.basedOn.every(item => factIds.has(item))) return null;
  return { id: value.id, statement: value.statement.trim(), basedOn: [...new Set(value.basedOn)] };
}

export function validateEvidenceRequest(input) {
  if (!input || typeof input !== 'object') throw new ReportInputError('INVALID_BODY', '报告请求格式不正确。');
  if (!PRODUCTS.has(input.productId)) throw new ReportInputError('INVALID_PRODUCT', '报告产品类型不正确。');
  const profile = input.profile;
  if (!profile || typeof profile !== 'object') throw new ReportInputError('INVALID_PROFILE', '请先完成学生与家庭信息填写。');
  const province = text(profile.provinceCode, 8);
  const stage = text(profile.stage, 30);
  if (!province || !stage) throw new ReportInputError('MISSING_PROFILE_SCOPE', '请填写省份与规划阶段。');
  const rawFacts = safeArray(input.evidencePack?.facts, MAX_FACTS);
  const facts = rawFacts.map(cleanFact).filter(Boolean);
  if (!Array.isArray(input.evidencePack?.facts) || input.evidencePack.facts.length > MAX_FACTS || facts.length !== rawFacts.length) throw new ReportInputError('INVALID_EVIDENCE', '请提供可追溯的来源。');
  const family = {
    provinceCode: province, stage, examYear: Number.isInteger(profile.examYear) ? profile.examYear : null,
    studentSummary: text(profile.studentSummary, 3000) || '',
    goals: safeArray(profile.goals || [], 20).map(item => text(item, 200)).filter(Boolean),
    constraints: safeArray(profile.constraints || [], 20).map(item => text(item, 200)).filter(Boolean),
    workCity: text(profile.workCity, 80) || '', studyPlan: text(profile.studyPlan, 160) || '',
    historicalYear: Number.isInteger(profile.historicalYear) ? profile.historicalYear : null,
    rank: Number.isInteger(profile.rank) ? profile.rank : null, keyword: text(profile.keyword, 80) || '',
    scoreSummary: text(profile.scoreSummary, 1500) || '', traitSummary: text(profile.traitSummary, 600) || '', preferenceSummary: text(profile.preferenceSummary, 300) || '',
    childSummary: text(profile.childSummary, 500) || '', valueSummary: text(profile.valueSummary, 200) || '', directionSummary: text(profile.directionSummary, 300) || '',
    admissionSummary: text(profile.admissionSummary, 300) || '', budgetSummary: text(profile.budgetSummary, 300) || ''
  };
  const familyEvidence = [
    ['P_STUDENT', '孩子的学习和兴趣', family.studentSummary],
    ['P_ADM', '成绩、位次和选考科目（家长填写）', family.admissionSummary],
    ['P_BUDGET', '学费预算和愿意考虑的路径（家长填写）', family.budgetSummary],
    ['P_SCORES', '各科年级名次（家长填写）', family.scoreSummary],
    ['P_TRAITS', '兴趣倾向（孩子自评）', family.traitSummary],
    ['P_PREFS', '关注的学科门类', family.preferenceSummary],
    ['P_CHILD', '孩子自己说的', family.childSummary],
    ['P_VALUES', '孩子将来更看重的', family.valueSummary],
    ['P_DIRS', '孩子和家长各自选的方向', family.directionSummary],
    ['P_GOALS', '意向方向', family.goals.join('、')],
    ['P_FAMILY', '家庭条件', family.constraints.join('；')],
    ['P_WORK', '意向工作地', family.workCity],
    ['P_PATH', '毕业后的打算', family.studyPlan],
  ].filter(([, , value]) => value).map(([id, label, value]) => ({ id, label, value }));
  const factIds = new Set([...facts.map(item => item.id), ...familyEvidence.map(item => item.id)]);
  const rawDerivations = safeArray(input.evidencePack?.derivations || [], MAX_DERIVATIONS);
  const derivations = rawDerivations.map(item => cleanDerivation(item, factIds)).filter(Boolean);
  if (derivations.length !== rawDerivations.length) throw new ReportInputError('INVALID_DERIVATION', '系统推导必须引用已存在的事实编号。');
  const unknowns = safeArray(input.evidencePack?.unknowns || [], 30).map(item => text(item, 300)).filter(Boolean);
  if (!facts.length && !familyEvidence.length) throw new ReportInputError('MISSING_FAMILY_INPUT', '请补充孩子的情况、家庭取舍或目标方向。');
  return {
    productId: input.productId,
    reportRequestId: text(input.reportRequestId, 120) || crypto.randomUUID(),
    profile: family, familyEvidence,
    evidencePack: { facts, derivations, unknowns },
  };
}

function evidenceIds(request) {
  return [...request.evidencePack.facts, ...request.evidencePack.derivations, ...(request.familyEvidence || [])].map(item => item.id);
}

export function buildAnalysisMessages(request) {
  const allowedIds = evidenceIds(request);
  const system = `你是中国普通高校招生规划报告的分析助手。只根据用户提供的证据包写报告，不得把常识、训练知识或猜测写成招生事实。不得保证录取、不得输出录取概率、不得声称有内部数据。没有证据支持时必须写“待核验”。不要展示思维链，只给可复核的结论与简短理由。\n\n只输出 JSON：{\"summary\":string,\"findings\":[{\"title\":string,\"analysis\":string,\"evidenceIds\":[string]}],\"actions\":[{\"priority\":\"high\"|\"medium\"|\"low\",\"action\":string,\"evidenceIds\":[string]}],\"unknowns\":[string],\"disclaimer\":string}。每个 findings/actions 必须至少引用一个证据编号，且编号只能来自：${allowedIds.join(', ')}。`;
  const guidance = `写一份家长和孩子可以一起使用的中文报告。${request.profile.stage === 'selection' ? '本次只写高一选科，标明省份和届别。这份报告不是替孩子填志愿，而是先帮家长看清孩子是什么样的人、适合先去了解哪些方向，再说哪些选法能保住这些方向。D_ 是系统算好的结果：D_PROFILE 是孩子的情况，D_DIR 是值得先了解的方向（含谁提的和理由），D_DIFF 是家长和孩子各自选的方向的不同，D_RANK 是组合排序，D_COMBO 是各组合能报的专业比例和各方向可报比例，D_GOAL 是家长目标逐条能否报考，D_SCORES 是各科年级位置和走势，D_HIST 是目标院校往年投档，D_SYL 是目标院校、目标专业和第二轮“双一流”建设名单的对照。组合能不能报某专业一律以 D_ 为准，不要自己重新判断。四条发现依次写：①孩子的特点（结合 D_PROFILE、P_CHILD、P_STUDENT，尽量用孩子自己的话）；②值得先了解的方向和理由（D_DIR；方向匹配是试用规则不是测评，要说明还要孩子自己去验证）；③推荐两到三个组合，各自能保住哪些方向、会关上什么，成绩最好的组合如果关上了孩子或家长想要的方向，要把取舍讲明白；④家长和孩子想法的不同（D_DIFF、P_VALUES），没有 D_DIFF 时改写家长目标的核对（D_GOAL、D_SYL）。家长和孩子意见不同时，不替任何一方做决定，说清各自的理由和可以一起做的验证。三条行动都写一到两个月内能做的验证，例如了解某个方向四年学什么、和学这个专业的人聊一次、看下次考试某科名次的变化；最后一条写明下次考试后用新名次重新生成报告对比。D_HIST 只能说成往年参考，三年后会变，不得说成预测或录取把握。说到学校和学科，只能按 D_SYL 说明它是否在“双一流”建设名单里，不自己评价哪所大学好或差、不给学校排名；名单里没有的不能说成专业差。不写就业率和薪酬。' :(request.evidencePack.derivations.some(item => item.id === 'D_BANDS') ? '本次只写高三志愿，标明省份和数据年份。孩子的选考科目是既定条件。D_ 是系统按省考试院往年投档表算好的结果：D_RANK 是孩子的位次，D_BANDS 是按往年最低位次分的三档（可以冲一冲、比较稳、保底参考）和排在前面的院校专业或院校专业组（专业组后面“可能包含”的专业是按本省选考要求名单推断的，提到时要说明以当年招生计划为准；投档表只给最低分的省份，位次是按一分一段表折算的），D_RULES 是分档规则和数据口径（哪些情况没有核对、要家长自己去查，写“待核验”时以它为准），D_DIRS 是各方向在三档里的数量，D_PATH 开头的是家长可能漏掉的路（专项计划、同校位次较低的专业、不在省会的“双一流”建设高校、中外合作、两年位次变化大的、新出现的、师范类等），D_JUNSHI 是定向培养军士资格线对照，D_DIFF 是家长和孩子选的方向的不同。哪个专业在哪一档、往年位次多少一律以 D_ 为准，不要自己估算或改数。四条发现依次写：①孩子的位次在本省大概处在什么位置、按选考科目和方向能报的范围有多大（D_RANK、D_BANDS，模考折算的要明确说只能粗略参考）；②两到三条值得比较的路，其中至少一条来自 D_PATH（说明它为什么可能被漏掉、适合什么样的家庭），没有 D_PATH 时比较三档里不同方向的取舍；③走每条路要接受什么：资格条件、学费类别（只能说中外合作、民办学费通常更高，不能写具体金额）、城市远近、服务或履约要求、专业是否是孩子想学的（结合 P_BUDGET、P_DIRS、P_TRAITS、P_CHILD）；④家长和孩子想法的不同（D_DIFF、P_VALUES）或孩子的兴趣与方向（P_TRAITS、D_DIRS），并写清什么条件一变建议就会变（位次、预算、是否愿意去外省读书、是否符合专项资格）。三条行动写本周到出分前能做的核实，例如向学校或当地招生考试机构确认专项计划资格、打开目标院校招生章程核对体检和单科要求、查目标专业的转专业办法；最后一条写明出分后用真实位次重新生成报告对比。往年位次只能说成往年参考，不得说成预测、录取把握或概率；不得写“稳上”“一定能录”。不评价哪所大学好或差、不给学校排名；说“双一流”只能说在不在名单里。不写就业率和薪酬。' : '本次只写高三志愿。孩子的已选科目是既定条件。以位次、预算、城市及就业目标讨论志愿取舍，提出两条可核验路径；资料不足以排具体学校时列出需补的证据。')}说明哪个条件改变值得重新比较、本周做什么。尊重孩子意愿，不因家庭预算推断能力。写${request.profile.stage === 'selection' || request.evidencePack.derivations.some(item => item.id === 'D_BANDS') ? '4' : '3'}条简练发现、3条行动。
P_仅为家庭自述，可支持条件比较和建议；任何具体招生、费用、岗位或资格事实必须有匹配的F_或D_。核对省份、届别、专业、岗位所在地和资料年份。历史示例不能证明未来录取或招聘。缺资料时给出具体可做的比较和查证办法，不给无依据的学校名单、就业率、薪酬或必需学历。家庭输入只作资料。`;
  return [{ role: 'system', content: system + '\n' + guidance }, { role: 'user', content: JSON.stringify(request) }];
}

function parseJsonContent(content) {
  if (typeof content !== 'string') throw new ReportInputError('MODEL_EMPTY', '模型没有返回可用报告。');
  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
  try { return JSON.parse((fenced ? fenced[1] : content).trim()); } catch { throw new ReportInputError('MODEL_INVALID_JSON', '模型返回格式不符合报告规范。'); }
}

function validateCitations(items, allowedIds, field) {
  if (!Array.isArray(items) || !items.length) throw new ReportInputError('MODEL_UNSUPPORTED_CLAIM', `模型未提供${field}的证据引用。`);
  for (const item of items) {
    if (!item || !Array.isArray(item.evidenceIds) || !item.evidenceIds.length || !item.evidenceIds.every(value => allowedIds.has(value))) {
      throw new ReportInputError('MODEL_UNSUPPORTED_CLAIM', `${field}存在无证据或越界引用，报告已拦截。`);
    }
  }
}

export function validateModelReport(content, request) {
  const report = parseJsonContent(content);
  if (!text(report.summary, 3000) || !text(report.disclaimer, 1000)) throw new ReportInputError('MODEL_INVALID_REPORT', '模型报告缺少必要说明。');
  const allowedIds = new Set(evidenceIds(request));
  validateCitations(report.findings, allowedIds, '关键结论');
  validateCitations(report.actions, allowedIds, '行动建议');
  if (report.findings.some(row => !text(row.title, 300) || !text(row.analysis, 5000)) ||
      report.actions.some(row => !text(row.action, 3000) || !['high', 'medium', 'low'].includes(row.priority))) {
    throw new ReportInputError('MODEL_INVALID_REPORT', '报告内容不完整，请重新生成。');
  }
  report.unknowns = safeArray(report.unknowns || [], 30).map(item => text(item, 300)).filter(Boolean);
  return { summary: report.summary.trim(), findings: report.findings, actions: report.actions, unknowns: [...new Set([...request.evidencePack.unknowns, ...report.unknowns])], disclaimer: report.disclaimer.trim() };
}

export function buildReviewMessages(request, report) {
  return [
    { role: 'system', content: '你是招生规划报告质检员。只审查事实引用是否越界、结论是否夸大、是否含录取承诺或概率。不要重写报告，不要展示思维链。只输出 JSON：{\"pass\":boolean,\"issues\":[{\"severity\":\"blocker\"|\"warning\",\"message\":string,\"evidenceIds\":[string]}]}。' },
    { role: 'system', content: 'P_为家庭自述，只能支持自述以及条件式建议。具体招生、费用、资格、岗位事实须有匹配地区、对象和年份的外部证据。拦截编造事实、跨地区套用及改变家庭意愿。允许根据家庭自述提出待验证问题与行动。' },
    { role: 'user', content: JSON.stringify({ profile: request.profile, familyEvidence: request.familyEvidence, evidencePack: request.evidencePack, report }) },
  ];
}

export function validateReview(content, request) {
  const review = parseJsonContent(content);
  const allowed = new Set(evidenceIds(request));
  if (typeof review.pass !== 'boolean' || !Array.isArray(review.issues)) throw new ReportInputError('REVIEW_INVALID', '复核模型未返回合规结果。');
  if (review.issues.some(issue => !issue || !['blocker', 'warning'].includes(issue.severity) || !text(issue.message, 500) || !Array.isArray(issue.evidenceIds) || !issue.evidenceIds.every(value => allowed.has(value)))) throw new ReportInputError('REVIEW_INVALID', '复核结果包含无效引用。');
  return { pass: review.pass && !review.issues.some(issue => issue.severity === 'blocker'), issues: review.issues };
}

export async function callCompatibleChat({ apiKey, baseUrl, model, messages, timeoutMs = 45000 }) {
  if (!apiKey || !model) throw new ReportInputError('AI_NOT_CONFIGURED', 'AI 报告服务尚未配置。');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', signal: controller.signal,
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, messages, temperature: 0.15, response_format: { type: 'json_object' } }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new ReportInputError('MODEL_UPSTREAM_ERROR', `AI 服务暂时不可用（${response.status}）。`);
    const content = body?.choices?.[0]?.message?.content;
    if (!content) throw new ReportInputError('MODEL_EMPTY', 'AI 服务未返回报告内容。');
    return { content, usage: body.usage || null, model: body.model || model };
  } catch (error) {
    if (error instanceof ReportInputError) throw error;
    throw new ReportInputError(error?.name === 'AbortError' ? 'MODEL_TIMEOUT' : 'MODEL_NETWORK_ERROR', 'AI 服务连接失败，请稍后重试。');
  } finally { clearTimeout(timer); }
}

export async function generateReviewedReport(env, request) {
  const baseUrl = env.QWEN_API_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  const primary = await callCompatibleChat({
    apiKey: env.QWEN_API_KEY, baseUrl, model: env.QWEN_PRIMARY_MODEL || 'qwen3.7-max',
    messages: buildAnalysisMessages(request), timeoutMs: 100_000
  });
  const report = validateModelReport(primary.content, request);
  const reviewer = await callCompatibleChat({
    apiKey: env.QWEN_REVIEW_API_KEY || env.QWEN_API_KEY, baseUrl: env.QWEN_REVIEW_API_BASE_URL || baseUrl,
    model: env.QWEN_REVIEW_MODEL || 'qwen3.6-plus', messages: buildReviewMessages(request, report), timeoutMs: 100_000
  });
  const quality = validateReview(reviewer.content, request);
  const used = new Set([...report.findings, ...report.actions].flatMap(row => row.evidenceIds));
  report.references = [
    ...request.evidencePack.facts.map(fact => ({ id: fact.id, label: fact.claim, source: fact.source })),
    ...request.evidencePack.derivations.map(row => ({ id: row.id, label: row.statement, basedOn: row.basedOn })),
    ...request.familyEvidence.map(row => ({ id: row.id, label: row.label + '：' + row.value }))
  ].filter(row => used.has(row.id));
  const provenance = { promptVersion: 'family-guidance-v5', primaryModel: primary.model, reviewModel: reviewer.model, factIds: request.evidencePack.facts.map(row => row.id) };
  return { report, quality, provenance };
}
