/**
 * 高一选科的确定性计算（不经过 AI）：
 *  - 每个可选组合在本省能报多少本科专业（全部、家长关注的学科门类、逐门类）；
 *  - 孩子各科在几次考试中的年级位置、走势，和自述喜欢程度合成“成绩与兴趣匹配”；
 *  - 家长填的目标院校/专业逐条判断各组合能不能报；
 *  - 目标院校在本省的历年投档记录（已入库的省份）。
 * 结果一方面作为“系统推导”（D_ 编号）交给 AI 解读，一方面原样存进报告，由页面直接画表。
 * 选科要求只有两种写法：“不提科目要求”和“这几门均须选考”（2021 年起不再有“选一即可”），
 * 所以“组合包含要求的全部科目”就是能报，判断是确定的。
 */
import { MAJOR_CLASS_GATE, MAJOR_NAME_GATE } from './major-categories.mjs';
import { SYL_SCHOOLS, SYL_SOURCE } from './syl-2022.mjs';
import { DIRECTIONS, DIRECTION_BY_ID, VALUES, classOf, directionOf, gatesOfDirection, scoreDirections } from './selection-directions.mjs';

export const ANALYSIS_VERSION = 'selection-analysis-3';

// ---------- 第二轮“双一流”名单 ----------
// 院校名统一成全角括号；招生表里带校区的写法（如“华北电力大学（北京）”）名单里写的是校名本身，去掉括号再找一次。
const fullParen = value => String(value || '').replace(/\(/g, '（').replace(/\)/g, '）').replace(/\s+/g, '');
export function sylOf(institution) {
  const name = fullParen(institution);
  if (SYL_SCHOOLS[name]) return { name, ...SYL_SCHOOLS[name] };
  const base = name.replace(/（[^）]*）$/, '');
  return base !== name && SYL_SCHOOLS[base] ? { name: base, ...SYL_SCHOOLS[base] } : null;
}
// 本科专业和一级学科不是一一对应的。只认两种写法：名称完全相同（临床医学＝临床医学），
// 或专业名以学科名开头、后面紧接“及/与”（电气工程及其自动化 → 电气工程）。宁可漏标，不乱标。
export function disciplineFor(programName, disciplines) {
  const name = fullParen(programName).replace(/（[^）]*）/g, '').replace(/（.*$/, '');
  return disciplines.filter(d => name === d || (name.startsWith(d) && /^(及|与)/.test(name.slice(d.length)))).sort((a, b) => b.length - a.length)[0] || null;
}
export const GATES = { '01': '哲学', '02': '经济学', '03': '法学', '04': '教育学', '05': '文学', '06': '历史学', '07': '理学', '08': '工学', '09': '农学', '10': '医学', '11': '军事学', '12': '管理学', '13': '艺术学', '14': '交叉学科' };
export const PREFERABLE_GATES = ['08', '07', '10', '09', '02', '12', '03', '05', '04', '06', '13', '01'];
export const SUBJECTS = ['物理', '化学', '生物', '历史', '地理', '政治', '技术'];
export const TRAITS = { R: '动手做、修理、操作设备', I: '钻研问题、推理计算', A: '写作、设计、艺术表达', S: '帮助、照顾、教别人', E: '组织活动、说服别人', C: '按规则把事情做细做准' };
export const BIT = Object.fromEntries(SUBJECTS.map((subject, index) => [subject, 1 << index]));
const MODE_BY_PROVINCE = { BJ: '33', TJ: '33', SH: '33', SD: '33', HI: '33', ZJ: '33-tech' };
export const modeFor = province => MODE_BY_PROVINCE[province] || '312';
export const MAX_DIRECTIONS = 5;
const PROVINCE_NAMES = { BJ: '北京', TJ: '天津', HE: '河北', SX: '山西', NM: '内蒙古', LN: '辽宁', JL: '吉林', HL: '黑龙江', SH: '上海', JS: '江苏', ZJ: '浙江', AH: '安徽', FJ: '福建', JX: '江西', SD: '山东', HA: '河南', HB: '湖北', HN: '湖南', GD: '广东', GX: '广西', HI: '海南', CQ: '重庆', SC: '四川', GZ: '贵州', YN: '云南', XZ: '西藏', SN: '陕西', GS: '甘肃', QH: '青海', NX: '宁夏', XJ: '新疆' };

export function combinations(mode) {
  const pool = mode === '33-tech' ? SUBJECTS : SUBJECTS.slice(0, 6);
  const out = [];
  for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) for (let c = b + 1; c < pool.length; c++) {
    const row = [pool[a], pool[b], pool[c]];
    if (mode !== '312' || Number(row.includes('物理')) + Number(row.includes('历史')) === 1) out.push(row.join('+'));
  }
  return out;
}
export const maskOf = combo => combo.split('+').reduce((mask, subject) => mask | (BIT[subject] || 0), 0);
export const canApply = (requirementMask, comboMask) => (requirementMask & ~comboMask) === 0;

// ---------- 输入清洗 ----------
const int = (value, min, max) => { const n = Number(value); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
const shortText = (value, max) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : '';

export function sanitizeSelection(raw, provinceCode) {
  const mode = modeFor(provinceCode);
  const valid = new Set(combinations(mode));
  const pool = mode === '33-tech' ? SUBJECTS : SUBJECTS.slice(0, 6);
  const input = raw && typeof raw === 'object' ? raw : {};
  const offered = [...new Set(Array.isArray(input.offered) ? input.offered.filter(item => valid.has(item)) : [])];
  const exams = (Array.isArray(input.exams) ? input.exams : []).slice(0, 4).map((exam, index) => {
    const total = int(exam?.total, 2, 30000);
    const ranks = {};
    if (total) for (const subject of pool) { const rank = int(exam?.ranks?.[subject], 1, total); if (rank) ranks[subject] = rank; }
    return { label: shortText(exam?.label, 20) || `第${index + 1}次考试`, total, ranks };
  }).filter(exam => exam.total && Object.keys(exam.ranks).length);
  const liking = {};
  for (const subject of pool) { const value = int(input.liking?.[subject], 1, 5); if (value) liking[subject] = value; }
  const traits = {};
  for (const key of Object.keys(TRAITS)) { const value = int(input.traits?.[key], 1, 5); if (value) traits[key] = value; }
  const gates = [...new Set(Array.isArray(input.gates) ? input.gates.filter(code => PREFERABLE_GATES.includes(code)) : [])].slice(0, 6);
  // 孩子自己选的方向和家长希望保留的方向分开收，报告里对照两边的不同。每边最多 5 个方向；
  // 方向下面可以只勾其中几个专业类（focus），没勾或勾满等于整个方向。
  const pick = (list, max) => [...new Set(Array.isArray(list) ? list.filter(id => DIRECTION_BY_ID[id]) : [])].slice(0, max);
  const focusOf = (raw, ids) => {
    const out = {};
    for (const id of ids) {
      const all = DIRECTION_BY_ID[id].classes;
      const chosen = [...new Set(Array.isArray(raw?.[id]) ? raw[id].filter(cls => all.includes(cls)) : [])];
      if (chosen.length && chosen.length < all.length) out[id] = all.filter(cls => chosen.includes(cls));
    }
    return out;
  };
  const childIds = pick(input.directions?.child, MAX_DIRECTIONS), parentIds = pick(input.directions?.parent, MAX_DIRECTIONS);
  const directions = { child: childIds, parent: parentIds, childFocus: focusOf(input.directions?.childFocus, childIds), parentFocus: focusOf(input.directions?.parentFocus, parentIds) };
  const child = {
    values: [...new Set(Array.isArray(input.child?.values) ? input.child.values.filter(key => VALUES[key]) : [])].slice(0, 3),
    absorbed: shortText(input.child?.absorbed, 120), worry: shortText(input.child?.worry, 120), wish: shortText(input.child?.wish, 120),
  };
  return { mode, offered, exams, liking, traits, gates, directions, child };
}

// ---------- 成绩 ----------
export function subjectPerformance(selection) {
  const pool = selection.mode === '33-tech' ? SUBJECTS : SUBJECTS.slice(0, 6);
  return pool.map(subject => {
    const points = selection.exams.filter(exam => exam.ranks[subject]).map(exam => ({ label: exam.label, rank: exam.ranks[subject], total: exam.total, top: exam.ranks[subject] / exam.total, position: (exam.ranks[subject] - 1) / (exam.total - 1) }));
    const mean = points.length ? points.reduce((sum, point) => sum + point.position, 0) / points.length : null;
    return {
      subject, count: points.length,
      avgTopPct: points.length ? Math.round(points.reduce((sum, point) => sum + point.top, 0) / points.length * 100) : null,
      // 正数表示名次往前了（进步），单位是年级百分位。
      changePct: points.length > 1 ? Math.round((points[0].top - points[points.length - 1].top) * 100) : null,
      position: mean, liking: selection.liking[subject] || null, points,
    };
  });
}
const subjectFit = item => item.position === null ? null : (item.liking ? 0.7 * (1 - item.position) + 0.3 * ((item.liking - 1) / 4) : 1 - item.position);

// ---------- 专业归门类 ----------
const gateMemo = new Map();
const catalogueNames = Object.keys(MAJOR_NAME_GATE).filter(name => name.length >= 3).sort((a, b) => b.length - a.length);
export function gateOf(programName) {
  const key = String(programName || '');
  if (gateMemo.has(key)) return gateMemo.get(key);
  const name = key.replace(/[（(][^）)]*[）)]/g, '').replace(/[（(].*$/, '').replace(/\s+/g, '');
  let gate = MAJOR_NAME_GATE[name] || MAJOR_CLASS_GATE[name] || null;
  if (!gate) {
    if (/工科试验班|工学试验班|技术科学试验班|工程试验班/.test(name)) gate = '08';
    else if (/理科试验班|理学试验班|自然科学试验班/.test(name)) gate = '07';
    else if (/医学试验班/.test(name)) gate = '10';
    else gate = MAJOR_NAME_GATE[catalogueNames.find(item => name.startsWith(item))] || null;
  }
  gateMemo.set(key, gate);
  return gate;
}

// ---------- 选科要求解析 ----------
const normSubject = value => ({ 思想政治: '政治', 思政: '政治', 物: '物理', 化: '化学', 生: '生物', 史: '历史', 地: '地理', 政: '政治', 技: '技术' }[value] || value);
function maskFromPayload(payload) {
  if (!payload) return undefined;
  if (payload.operator === 'unrestricted') return 0;
  if (payload.operator !== 'all' || !Array.isArray(payload.subjects) || !payload.subjects.length) return null;
  let mask = 0;
  for (const subject of payload.subjects.map(normSubject)) { if (!BIT[subject]) return null; mask |= BIT[subject]; }
  return mask;
}
// 没有结构化数据的记录（如早先人工核验导入的北京数据）从原文里读：含“或/任选/之一”的不判断。
export function maskFromText(text) {
  const value = String(text || '');
  if (!value.trim()) return null;
  if (/不提|不限|无要求/.test(value)) return 0;
  if (/或|任选|之一|选考其中/.test(value)) return null;
  let mask = 0;
  for (const subject of value.match(/思想政治|物理|化学|生物|历史|地理|政治|技术/g) || []) mask |= BIT[normSubject(subject)];
  return mask || null;
}
const quotedRequirement = claim => (String(claim).match(/要求为“([^”]+)”/) || [])[1] || '';

function yearScope(text) {
  const years = (text.match(/20\d{2}(?=年|届)/g) || []).map(Number);
  const onwards = text.match(/(20\d{2})年(?:及以后|起)/);
  return { years, onwards: onwards ? Number(onwards[1]) : null };
}
export const appliesTo = (scope, examYear) => !examYear || scope.years.includes(examYear) || (scope.onwards !== null && examYear >= scope.onwards);

// ---------- 读库（按省缓存，快照变了自动重读） ----------
const rowsOf = async (db, sql, bindings) => { const result = await db.prepare(sql).bind(...bindings).all(); return Array.isArray(result?.results) ? result.results : []; };
const cache = new Map();
let cacheMax = 8;
// 免费查询的线程（deploy/requirement-lookup-worker.mjs）少记几个省，省内存。
export const setRequirementCacheMax = max => { cacheMax = max; };
const PUBLISHED = `f.active = 1 AND f.verification_status = 'human_verified' AND s.status = 'published'`;

// 高三报告（admission-analysis.mjs）也用这份选科要求，判断能不能报、专业组里可能有哪些专业。
export async function loadRequirements(db, provinceCode) {
  const versions = (await rowsOf(db, `SELECT DISTINCT s.version FROM official_fact_counts n JOIN official_fact_snapshots s ON s.id = n.snapshot_id
    WHERE n.verified_count > 0 AND s.status = 'published' AND n.fact_type = 'program_requirement' AND n.province_code = ? AND n.stage IN ('selection', 'all')`, [provinceCode])).map(row => row.version).sort();
  const key = provinceCode + '|' + versions.join(',');
  if (cache.has(key)) return cache.get(key);
  const rows = await rowsOf(db, `SELECT f.claim, f.source_locator, f.source_url, f.source_publisher, f.checked_at, s.version, c.payload_json
    FROM official_facts f JOIN official_fact_snapshots s ON s.id = f.snapshot_id
    LEFT JOIN official_fact_candidates c ON f.id LIKE 'reviewed:%' AND c.id = substr(f.id, 10)
    WHERE ${PUBLISHED} AND f.fact_type = 'program_requirement' AND f.province_code = ? AND f.stage IN ('selection', 'all')`, [provinceCode]);
  const sources = new Map();
  const programs = rows.map(row => {
    let payload = null;
    try { payload = row.payload_json ? JSON.parse(row.payload_json) : null; } catch { payload = null; }
    let mask = maskFromPayload(payload);
    const requirement = payload?.originalRequirement || quotedRequirement(row.claim);
    if (mask === undefined) mask = maskFromText(requirement);
    const inst = payload?.institution?.name || (String(row.claim).match(/^(.+?)的/) || [])[1] || '';
    const prog = payload?.program?.name || (String(row.claim).match(/^.+?的(.+?)[（：]/) || [])[1] || '';
    const sourceKey = [row.source_publisher, payload?.source?.title || '', payload?.source?.notice || row.source_url].join('|');
    const source = sources.get(sourceKey) || { publisher: row.source_publisher, title: payload?.source?.title || '', url: payload?.source?.notice || row.source_url, version: row.version, checkedAt: row.checked_at, count: 0 };
    source.count++; sources.set(sourceKey, source);
    return { inst, prog, mask, requirement, gate: gateOf(prog), dir: directionOf(prog), cls: classOf(prog), scope: yearScope(row.source_locator + ' ' + row.claim), locator: row.source_locator };
  });
  const value = { versions, programs, sources: [...sources.values()].sort((a, b) => b.count - a.count) };
  cache.set(key, value);
  while (cache.size > cacheMax) cache.delete(cache.keys().next().value);
  return value;
}

async function loadHistory(db, provinceCode, school) {
  const rows = await rowsOf(db, `SELECT f.claim, f.source_url, f.source_publisher, f.source_locator, c.payload_json
    FROM official_facts f JOIN official_fact_snapshots s ON s.id = f.snapshot_id
    LEFT JOIN official_fact_candidates c ON f.id LIKE 'reviewed:%' AND c.id = substr(f.id, 10)
    WHERE ${PUBLISHED} AND f.fact_type = 'admission_history' AND f.province_code = ? AND instr(f.claim, ?) > 0 LIMIT 600`, [provinceCode, school]);
  return rows.map(row => { try { return JSON.parse(row.payload_json || 'null'); } catch { return null; } })
    .filter(item => item?.institution?.name === school && item.scope && item.admission);
}

// ---------- 目标解析 ----------
function parseGoals(goals, institutions) {
  // 家长常把“中国石油大学(华东)”写成全角或半角括号，按清单里的写法认出来。
  const byNorm = new Map([...institutions].map(name => [fullParen(name), name]));
  const known = value => byNorm.get(fullParen(value)) || '';
  const looksLikeSchool = value => /(大学|学院|学校)(（[^）]{1,12}）)?$/.test(fullParen(value));
  return goals.slice(0, 8).map(raw => {
    const text = raw.replace(/\s+/g, ' ').trim();
    const parts = text.split(/[：:·|｜/]| - |\s+/).map(part => part.trim()).filter(Boolean);
    if (parts.length >= 2 && (known(parts[0]) || looksLikeSchool(parts[0]))) return { goal: raw, school: known(parts[0]) || parts[0], program: parts.slice(1).join('') };
    if (known(text)) return { goal: raw, school: known(text), program: '' };
    let school = '';
    for (const name of institutions) if (text.startsWith(name) && name.length > school.length) school = name;
    if (school && text.length - school.length >= 2) return { goal: raw, school, program: text.slice(school.length).replace(/^的/, '') };
    if (looksLikeSchool(text)) return { goal: raw, school: text, program: '' };
    return { goal: raw, school: '', program: text };
  });
}

// ---------- 主函数 ----------
const pct = (part, total) => total ? Math.round(part / total * 1000) / 10 : null;
const comboLabel = combo => combo.replace(/\+/g, '');

export async function buildSelectionAnalysis(db, profile) {
  const selection = profile.selection || sanitizeSelection({}, profile.provinceCode);
  const provinceName = PROVINCE_NAMES[profile.provinceCode] || profile.provinceCode;
  const data = await loadRequirements(db, profile.provinceCode);
  const programs = data.programs.filter(row => appliesTo(row.scope, profile.examYear));
  const judged = programs.filter(row => row.mask !== null);
  if (!judged.length) return null;
  const institutions = new Set(programs.map(row => row.inst).filter(Boolean));
  const performance = subjectPerformance(selection);
  const perf = Object.fromEntries(performance.map(item => [item.subject, item]));
  const pool = selection.mode === '33-tech' ? SUBJECTS : SUBJECTS.slice(0, 6);

  // ---- 方向：孩子自己选的、家长希望保留的、按兴趣和各科表现算出来的 ----
  const rowsByDir = new Map();
  for (const row of judged) if (row.dir) rowsByDir.set(row.dir, [...(rowsByDir.get(row.dir) || []), row]);
  // 没填名次但填了喜欢程度时，学科匹配只看喜欢程度。
  const dirSubjectFit = Object.fromEntries(performance.map(item => [item.subject, item.position !== null ? subjectFit(item) : item.liking ? (item.liking - 1) / 4 : null]));
  const scoredDirs = scoreDirections({ traits: selection.traits, subjectFit: dirSubjectFit, pool });
  const dirScore = Object.fromEntries(scoredDirs.map(item => [item.id, item]));
  const childPicks = selection.directions?.child || [], parentPicks = selection.directions?.parent || [];
  const picked = [...new Set([...childPicks, ...parentPicks])];
  // 一个方向要保住哪些专业类：任何一边选了整个方向就是整个方向；两边都只勾了其中几类，就按两边勾的合起来算。
  const childFocus = selection.directions?.childFocus || {}, parentFocus = selection.directions?.parentFocus || {};
  const focus = Object.fromEntries(picked.map(id => {
    const sides = [childPicks.includes(id) ? childFocus[id] || null : undefined, parentPicks.includes(id) ? parentFocus[id] || null : undefined].filter(side => side !== undefined);
    const all = DIRECTION_BY_ID[id].classes;
    const union = sides.some(side => side === null) ? null : all.filter(cls => sides.some(side => side.includes(cls)));
    return [id, union && union.length < all.length ? union : null];
  }));
  const withFocus = (id, list) => DIRECTION_BY_ID[id].name + (list?.[id] ? `（${list[id].join('、')}）` : '');
  const dirLabel = id => withFocus(id, focus);
  const dirRows = id => { const rows = rowsByDir.get(id) || []; return focus[id] ? rows.filter(row => focus[id].includes(row.cls)) : rows; };
  // 本省清单里少于 5 个专业的方向不主动推荐（孩子或家长自己选的照样列出）。
  const systemPicks = scoredDirs.filter(item => item.fit !== null && !picked.includes(item.id) && (rowsByDir.get(item.id)?.length || 0) >= 5)
    // 匹配相同时，本省专业多的排前面（可选的路更多）；连同孩子和家长选的最多列 6 个方向，系统至少补 1 个。
    .sort((a, b) => b.fit - a.fit || (rowsByDir.get(b.id)?.length || 0) - (rowsByDir.get(a.id)?.length || 0)).slice(0, Math.min(3, Math.max(1, 8 - picked.length))).map(item => item.id);
  const shownIds = [...picked, ...systemPicks];
  const keep = new Set(shownIds);
  const prefs = keep.size ? [...new Set(shownIds.flatMap(gatesOfDirection))] : selection.gates;
  const keepLabel = keep.size ? shownIds.map(dirLabel) : selection.gates.map(code => GATES[code]);
  const keepRows = keep.size ? shownIds.flatMap(dirRows) : selection.gates.length ? judged.filter(row => selection.gates.includes(row.gate)) : [];
  const dirShare = (id, mask) => { const rows = dirRows(id); return pct(rows.filter(row => canApply(row.mask, mask)).length, rows.length); };

  const goals = parseGoals(profile.goals || [], institutions).map(goal => {
    const rows = judged.filter(row => (!goal.school || row.inst === goal.school) && (!goal.program || row.prog.includes(goal.program)));
    const counts = new Map();
    for (const row of rows) counts.set(row.requirement, (counts.get(row.requirement) || 0) + 1);
    return { ...goal, rows, matched: rows.length, inList: !goal.school || institutions.has(goal.school), requirements: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([text, count]) => ({ text, count })) };
  });

  const all = combinations(selection.mode);
  const candidates = selection.offered.length ? selection.offered : all;
  const prefRows = keepRows;
  let combos = candidates.map(combo => {
    const mask = maskOf(combo);
    const eligible = judged.filter(row => canApply(row.mask, mask)).length;
    const prefEligible = prefRows.filter(row => canApply(row.mask, mask)).length;
    const fits = combo.split('+').map(subject => perf[subject] ? subjectFit(perf[subject]) : null);
    const goalCounts = goals.filter(goal => goal.matched).map(goal => goal.rows.filter(row => canApply(row.mask, mask)).length);
    // 孩子或家长自己选的方向，这个组合只能报一半以下的，算“关上了”。
    const blockedDirs = picked.filter(id => dirRows(id).length && dirShare(id, mask) < 50).map(dirLabel);
    return { combo, eligible, total: judged.length, share: pct(eligible, judged.length), prefEligible, prefTotal: prefRows.length, prefShare: keepLabel.length && prefRows.length ? pct(prefEligible, prefRows.length) : null,
      fit: fits.every(value => value !== null) ? Math.round(fits.reduce((a, b) => a + b, 0) / 3 * 100) / 100 : null,
      blockedGoals: goalCounts.filter(count => count === 0).length, blockedDirs };
  });
  const coverage = row => row.prefShare !== null && row.prefTotal ? row.prefEligible : row.eligible;
  const maxCoverage = Math.max(...combos.map(coverage), 1);
  const scored = combos.every(row => row.fit !== null);
  for (const row of combos) {
    const relative = coverage(row) / maxCoverage;
    row.score = Math.round((scored ? 0.5 * relative + 0.5 * row.fit : relative) * 100) / 100;
  }
  combos.sort((a, b) => a.blockedGoals - b.blockedGoals || a.blockedDirs.length - b.blockedDirs.length || b.score - a.score || b.eligible - a.eligible || a.combo.localeCompare(b.combo, 'zh'));
  combos = combos.map((row, index) => ({ ...row, rank: index + 1 }));
  const recommended = combos.slice(0, 3).map(row => row.combo);
  // 成绩与兴趣最匹配的组合常常不在前三（它会关上家长关注的方向）——这正是家长要看清的取舍，所以一并列出来对比。
  const bestFitRow = scored ? [...combos].sort((a, b) => b.fit - a.fit || a.rank - b.rank)[0] : null;
  const bestFit = bestFitRow && !recommended.includes(bestFitRow.combo) ? bestFitRow : null;
  const columns = [...new Set([...recommended, ...(bestFit ? [bestFit.combo] : []), ...selection.offered.slice(0, 2)])].slice(0, 5);

  // GATES 的键是 '01'…'14'，其中 '10' 以上会被 JS 当整数排到前面，所以按显式顺序列。
  const gateRows = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14'].map(gate => {
    const rows = judged.filter(row => row.gate === gate);
    return { gate, name: GATES[gate], total: rows.length, preferred: prefs.includes(gate), shares: columns.map(combo => pct(rows.filter(row => canApply(row.mask, maskOf(combo))).length, rows.length)) };
  }).filter(row => row.total >= 20);

  // ---- 方向表、家长与孩子的不同、孩子画像 ----
  const directionRows = shownIds.map(id => {
    const score = dirScore[id];
    const direction = DIRECTION_BY_ID[id];
    return { id, name: direction.name, focus: focus[id] || null, total: dirRows(id).length, child: childPicks.includes(id), parent: parentPicks.includes(id), system: systemPicks.includes(id),
      fit: score.fit, interest: score.interest, subject: score.subject, note: direction.note || '',
      traits: score.traitValues.map(item => ({ key: item.key, label: TRAITS[item.key], value: item.value })),
      subjects: score.subjectValues.map(item => ({ subject: item.subject, avgTopPct: perf[item.subject]?.avgTopPct ?? null, liking: perf[item.subject]?.liking ?? null })),
      shares: columns.map(combo => dirShare(id, maskOf(combo))) };
  });
  const differences = childPicks.length && parentPicks.length ? {
    both: childPicks.filter(id => parentPicks.includes(id)).map(dirLabel),
    childOnly: childPicks.filter(id => !parentPicks.includes(id)).map(id => ({ name: withFocus(id, childFocus), fit: dirScore[id].fit })),
    parentOnly: parentPicks.filter(id => !childPicks.includes(id)).map(id => ({ name: withFocus(id, parentFocus), fit: dirScore[id].fit, interest: dirScore[id].interest, traits: dirScore[id].traitValues.map(t => `${TRAITS[t.key]}（${t.value}）`) })),
  } : null;
  // ---- 报告开头的三个数：都是上面算好的确定结果，不做预测；免费预览也给，让家长先看到“没想到的”和“会失去的” ----
  // 关上的方向优先看孩子自己选的；孩子没选时看家长选的。
  const closingIds = childPicks.length ? childPicks : parentPicks;
  const signals = {
    directions: shownIds.length,
    systemAdded: systemPicks.map(id => DIRECTION_BY_ID[id].name),
    closing: closingIds.length ? {
      whose: childPicks.length ? 'child' : 'parent',
      count: combos.filter(row => closingIds.some(id => dirRows(id).length && dirShare(id, maskOf(row.combo)) < 50)).length,
      total: combos.length,
    } : null,
    differ: differences ? { count: differences.childOnly.length + differences.parentOnly.length, both: differences.both.length } : null,
    missingSide: childPicks.length && !parentPicks.length ? 'parent' : parentPicks.length && !childPicks.length ? 'child' : null,
  };
  const filled = performance.filter(item => item.avgTopPct !== null);
  const profileCard = {
    strongest: [...filled].sort((a, b) => a.avgTopPct - b.avgTopPct).slice(0, 2).map(item => ({ subject: item.subject, avgTopPct: item.avgTopPct })),
    weakest: filled.length >= 3 ? [...filled].sort((a, b) => b.avgTopPct - a.avgTopPct).slice(0, 1).map(item => ({ subject: item.subject, avgTopPct: item.avgTopPct })) : [],
    liked: performance.filter(item => item.liking >= 4).map(item => item.subject),
    disliked: performance.filter(item => item.liking && item.liking <= 2).map(item => item.subject),
    rising: filled.filter(item => item.changePct !== null && item.changePct >= 5).map(item => ({ subject: item.subject, change: item.changePct })),
    falling: filled.filter(item => item.changePct !== null && item.changePct <= -5).map(item => ({ subject: item.subject, change: item.changePct })),
    traits: Object.entries(selection.traits).filter(([, value]) => value >= 4).sort((a, b) => b[1] - a[1]).map(([key, value]) => ({ key, label: TRAITS[key], value })),
    values: (selection.child?.values || []).map(key => VALUES[key]),
    words: { absorbed: selection.child?.absorbed || '', worry: selection.child?.worry || '', wish: selection.child?.wish || '' },
  };
  const hasProfile = filled.length || profileCard.liked.length || profileCard.traits.length || profileCard.values.length || Object.values(profileCard.words).some(Boolean);

  const history = [];
  for (const goal of goals.filter(item => item.school && item.inList)) {
    if (history.some(item => item.school === goal.school) || history.length >= 3) continue;
    const records = await loadHistory(db, profile.provinceCode, goal.school);
    if (!records.length) continue;
    const groups = new Map();
    for (const item of records) {
      const key = [item.scope.year, item.scope.batch, item.scope.track].join('|');
      const group = groups.get(key) || { year: item.scope.year, batch: item.scope.batch, track: item.scope.track, unit: item.scope.unit, count: 0, scores: [], ranks: [] };
      group.count++;
      if (Number.isFinite(item.admission.minScore)) group.scores.push(item.admission.minScore);
      if (Number.isFinite(item.admission.minRank)) group.ranks.push(item.admission.minRank);
      groups.set(key, group);
    }
    const range = list => list.length ? [Math.min(...list), Math.max(...list)] : null;
    const sources = [...new Map(records.map(item => [item.source.url, { title: item.source.title, url: item.source.url, publisher: item.source.publisher }])).values()];
    const keyword = goal.program;
    const rows = records.filter(item => !keyword || String(item.program?.name || '').includes(keyword))
      .sort((a, b) => b.scope.year - a.scope.year || (a.admission.minRank ?? 1e9) - (b.admission.minRank ?? 1e9) || (b.admission.minScore ?? 0) - (a.admission.minScore ?? 0))
      .slice(0, 12).map(item => {
        const requirement = item.program?.requirement || '';
        const mask = requirement ? maskFromText(requirement) : null;
        return { year: item.scope.year, track: item.scope.track, program: item.program?.name || '', requirement, minScore: item.admission.minScore ?? null, minRank: item.admission.minRank ?? null,
          open: mask === null ? null : recommended.map(combo => canApply(mask, maskOf(combo))), locator: item.source.locator };
      });
    history.push({ school: goal.school, groups: [...groups.values()].sort((a, b) => b.year - a.year || String(a.track).localeCompare(String(b.track), 'zh')).map(group => ({ ...group, scores: range(group.scores), ranks: range(group.ranks) })), rows, sources });
  }

  // ---- 学校与学科：第二轮“双一流”名单（全国统一，不分省） ----
  const strengthGoals = goals.map((goal, index) => {
    if (goal.school) {
      const syl = sylOf(goal.school);
      const matches = new Map();
      if (syl) for (const row of goal.rows) { const d = disciplineFor(row.prog, syl.d); if (d) matches.set(d, [...(matches.get(d) || []), row.prog]); }
      return { index, goal: goal.goal, school: goal.school, syl: !!syl, sylName: syl?.name || null, page: syl?.page || null, selfDetermined: !!syl?.self, disciplines: syl?.d || [],
        matches: [...matches.entries()].map(([discipline, programs]) => ({ discipline, programs: [...new Set(programs)].slice(0, 4) })) };
    }
    if (!goal.matched) return null;
    // 只写了专业：列出本省清单里开这个专业、且对应学科在“双一流”建设学科里的学校（按名单顺序，即学校代码顺序，不排名）。
    const bySchool = new Map();
    for (const row of goal.rows) {
      const syl = sylOf(row.inst);
      const d = syl && disciplineFor(row.prog, syl.d);
      if (!d) continue;
      // 同一所大学的不同校区（如“北京师范大学(珠海校区)”）在名单里是同一条，合并成一行。
      const item = bySchool.get(syl.name) || { school: syl.name, discipline: d, order: syl.order, page: syl.page, campuses: [] };
      if (fullParen(row.inst) !== syl.name && !item.campuses.includes(row.inst)) item.campuses.push(row.inst);
      bySchool.set(syl.name, item);
    }
    const schools = [...bySchool.values()].sort((a, b) => a.order - b.order);
    return { index, goal: goal.goal, program: goal.program, total: schools.length, schools: schools.slice(0, 15).map(({ order, ...rest }) => rest) };
  }).filter(Boolean);

  const source = data.sources[0];
  const analysis = {
    version: ANALYSIS_VERSION, province: profile.provinceCode, provinceName, mode: selection.mode, examYear: profile.examYear,
    totalPrograms: judged.length, unknownPrograms: programs.length - judged.length, unclassified: judged.filter(row => !row.gate).length,
    preferredGates: prefs.map(code => GATES[code]), keepLabel, keepByDirections: keep.size > 0, offered: selection.offered, recommended, scored, bestFit: bestFit?.combo || null,
    profile: hasProfile ? profileCard : null,
    signals: shownIds.length ? signals : null,
    directions: directionRows, differences,
    subjects: performance.map(({ points, position, ...rest }) => rest),
    combos: combos.map(row => ({ rank: row.rank, combo: row.combo, eligible: row.eligible, total: row.total, share: row.share, prefShare: row.prefShare, fit: row.fit, score: row.score, blockedGoals: row.blockedGoals, blockedDirs: row.blockedDirs })),
    gates: { columns, rows: gateRows },
    goals: goals.map(goal => ({ goal: goal.goal, school: goal.school, program: goal.program, inList: goal.inList, matched: goal.matched, requirements: goal.requirements, eligible: columns.map(combo => goal.rows.filter(row => canApply(row.mask, maskOf(combo))).length) })),
    history: history.map(({ school, groups, rows, sources }) => ({ school, groups, rows, sources })),
    strength: strengthGoals.length ? { source: { publisher: SYL_SOURCE.publisher, title: SYL_SOURCE.title, url: SYL_SOURCE.url, notice: SYL_SOURCE.notice, publishedAt: SYL_SOURCE.publishedAt, status: SYL_SOURCE.status }, goals: strengthGoals } : null,
    dataSource: source ? { publisher: source.publisher, title: source.title, url: source.url } : null,
    method: `先看家长目标专业能不能报、孩子和家长自己选的方向会不会被关上（只能报一半以下算关上），报不了或关上的组合排后面；${scored ? '再按“专业覆盖 50% + 成绩与兴趣匹配 50%”排序。专业覆盖是本组合能报的专业数除以最好组合的数' + (keepLabel.length ? `（只算要保住的方向：${keepLabel.join('、')}）` : '') + '；成绩与兴趣匹配是三科的平均值，每科＝年级位置 70% + 喜欢程度 30%（没填喜欢程度只看年级位置）。' : '各科成绩没有填全，再只按专业覆盖' + (keepLabel.length ? `（要保住的方向：${keepLabel.join('、')}）` : '') + '排序。'}这是透明的试用规则，不是录取预测，也不估算赋分。`,
  };

  // ---- 交给 AI 的事实与推导 ----
  const facts = [];
  // 北京原件只写“2027版”，没有写“2027年及以后”（见审计报告二之三十）：2028 届起要说明是按现行版本参考。
  const versionNote = profile.provinceCode === 'BJ' && profile.examYear > 2027
    ? `北京教育考试院目前公布的是“2027版”，没有写明是否适用于${profile.examYear}届；这里按现行版本参考，${profile.examYear}届以当年公布的要求为准。` : '';
  if (source) facts.push({ id: 'F_DATA_REQ', claim: `${source.publisher}${source.title ? '《' + source.title + '》' : ''}：本报告用其中${versionNote ? '' : `适用于${profile.examYear || '本'}届的`}${provinceName}本科专业选考要求 ${judged.length} 条做组合统计（逐条可在原表查到）。${versionNote}`, source: { url: source.url, publisher: source.publisher, locator: '全表统计（按院校、专业逐条判断）', snapshot: source.version, checkedAt: source.checkedAt, status: 'human_verified' } });
  history.forEach((item, index) => {
    const first = item.sources[0];
    if (first) facts.push({ id: `F_DATA_ADM${index + 1}`, claim: `${first.publisher}公布的${provinceName}投档线表中，${item.school}的记录 ${item.groups.reduce((n, g) => n + g.count, 0)} 条（${[...new Set(item.groups.map(g => g.year))].join('、')} 年）。`, source: { url: first.url, publisher: first.publisher, locator: `${first.title}，表中“${item.school}”各行`, snapshot: '', checkedAt: '', status: 'human_verified' } });
  });
  if (strengthGoals.length) {
    const named = [...new Set(strengthGoals.flatMap(item => item.school ? (item.syl ? [`“${item.sylName}”条（第${item.page}页）`] : []) : item.schools.slice(0, 6).map(s => `“${sylOf(s.school).name}”条（第${s.page}页）`)))].slice(0, 8);
    facts.push({ id: 'F_SYL', claim: `${SYL_SOURCE.publisher}${SYL_SOURCE.publishedAt.slice(0, 4)}年公布《${SYL_SOURCE.title}》，共 147 所建设高校，每所列出建设学科（一级学科）；北京大学、清华大学自主确定建设学科、不在名单中列出。`, source: { url: SYL_SOURCE.url, publisher: SYL_SOURCE.publisher, locator: `附件1 PDF（按学校代码排序）${named.length ? '，' + named.join('、') : ''}`, snapshot: 'SYL-2022', checkedAt: SYL_SOURCE.checkedAt, status: 'machine_checked' } });
  }
  const reqBase = source ? ['F_DATA_REQ'] : [];
  const hasScores = selection.exams.length > 0;
  const derivations = [];
  if (reqBase.length) {
    const keepText = keepLabel.length ? '要保住的方向中' : '';
    const top = combos.slice(0, 3).map(row => `${row.rank}. ${comboLabel(row.combo)}：可报本科专业 ${row.share}%${row.prefShare !== null ? `，${keepText} ${row.prefShare}%` : ''}${row.fit !== null ? `，成绩与兴趣匹配 ${row.fit}` : ''}${row.blockedGoals ? `，有 ${row.blockedGoals} 个目标报不了` : ''}${row.blockedDirs.length ? `，关上了${row.blockedDirs.join('、')}` : ''}`).join('；');
    const tradeOff = bestFit ? `成绩与兴趣最匹配的组合是 ${comboLabel(bestFit.combo)}（匹配 ${bestFit.fit}），但它只能报 ${bestFit.share}% 的本科专业${bestFit.prefShare !== null ? `、${keepText} ${bestFit.prefShare}%` : ''}${bestFit.blockedGoals ? `，有 ${bestFit.blockedGoals} 个家长目标报不了` : ''}${bestFit.blockedDirs.length ? `，关上了${bestFit.blockedDirs.join('、')}` : ''}，所以排在第 ${bestFit.rank}。` : '';
    derivations.push({ id: 'D_RANK', statement: `${provinceName}${profile.examYear || ''}届按${{ '312': '3+1+2', '33': '六选三', '33-tech': '七选三' }[selection.mode]}共有 ${all.length} 种组合${selection.offered.length ? `，学校开设其中 ${selection.offered.length} 种，只在这些里比较` : ''}。系统排序前三：${top}。${tradeOff}排序规则：${analysis.method}`, basedOn: [...reqBase, ...(hasScores ? ['P_SCORES'] : [])] });
    combos.filter(row => columns.includes(row.combo)).forEach((row, index) => {
      const closed = gateRows.map(g => ({ name: g.name, share: g.shares[columns.indexOf(row.combo)] })).filter(g => g.share !== null && g.share < 50).map(g => `${g.name} ${g.share}%`);
      const ci = columns.indexOf(row.combo);
      const dirs = directionRows.filter(d => d.total).map(d => `${d.name} ${d.shares[ci]}%`);
      derivations.push({ id: `D_COMBO${index + 1}`, statement: `${comboLabel(row.combo)}：在${provinceName} ${row.total} 个本科专业中可报 ${row.eligible} 个（${row.share}%）。${dirs.length ? `各方向可报：${dirs.join('、')}。` : ''}可报比例低于一半的门类：${closed.length ? closed.join('、') : '没有'}。`, basedOn: reqBase });
    });
    goals.forEach((goal, index) => {
      const statement = !goal.inList ? `目标“${goal.goal}”：${provinceName}的选科要求清单里没有“${goal.school}”，无法判断。`
        : !goal.matched ? `目标“${goal.goal}”：在${provinceName}清单里没有找到名称包含“${goal.program}”的${goal.school ? goal.school + '专业' : '专业'}。`
        : `目标“${goal.goal}”：${provinceName}清单中匹配 ${goal.matched} 个专业，要求是${goal.requirements.map(r => `“${r.text}”${r.count} 个`).join('、')}。各组合可报：${columns.map((combo, i) => `${comboLabel(combo)} ${analysis.goals[index].eligible[i]} 个`).join('，')}。`;
      derivations.push({ id: `D_GOAL${index + 1}`, statement, basedOn: [...reqBase, 'P_GOALS'] });
    });
  }
  if (hasScores) {
    const lines = performance.filter(item => item.count).map(item => `${item.subject}：${item.count} 次考试平均年级前 ${item.avgTopPct}%${item.changePct !== null ? `，最近一次比第一次${item.changePct > 0 ? '前进' : item.changePct < 0 ? '后退' : '持平'}${item.changePct ? ' ' + Math.abs(item.changePct) + ' 个百分点' : ''}` : ''}${item.liking ? `，喜欢程度 ${item.liking}/5` : ''}`);
    derivations.push({ id: 'D_SCORES', statement: `各科年级位置（名次÷年级人数，越小越靠前）：${lines.join('；')}。`, basedOn: ['P_SCORES'] });
  }
  history.forEach((item, index) => {
    const parts = item.groups.slice(0, 6).map(g => `${g.year}年${g.track && g.track !== '综合' ? g.track : ''}${g.batch} ${g.count} 个${g.unit === '院校专业组' ? '专业组' : '专业'}，最低分 ${g.scores ? g.scores.join('–') : '未列'}，最低位次 ${g.ranks ? g.ranks.join('–') : '未列'}`);
    derivations.push({ id: `D_HIST${index + 1}`, statement: `${item.school}在${provinceName}的历年投档：${parts.join('；')}。这是往年结果，${profile.examYear || '本'}届录取会变化，只能参考。`, basedOn: [`F_DATA_ADM${index + 1}`] });
  });
  strengthGoals.forEach((item, index) => {
    const basedOn = ['F_SYL', 'P_GOALS', ...(reqBase.length && (!item.school || item.matches.length) ? reqBase : [])];
    let statement;
    if (item.school && !item.syl) statement = `目标“${item.goal}”：${item.school}不在第二轮“双一流”建设高校名单（147 所）里。名单只说明国家重点建设的学校和学科，不在名单里不等于专业不好。`;
    else if (item.school && item.selfDetermined) statement = `目标“${item.goal}”：${item.sylName}是第二轮“双一流”建设高校，建设学科由学校自主确定，名单中没有列出具体学科。`;
    else if (item.school) statement = `目标“${item.goal}”：${item.sylName}是第二轮“双一流”建设高校，建设学科 ${item.disciplines.length} 个：${item.disciplines.join('、')}。${item.matches.length ? `${provinceName}清单中该校的${item.matches.map(m => m.programs.join('、') + '对应建设学科“' + m.discipline + '”').join('；')}。` : `建设学科里没有和目标专业同名的学科（本科专业和学科不是一一对应，不能据此判断专业水平）。`}`;
    else statement = `目标“${item.goal}”：${provinceName}选科要求清单里开设这类专业、且专业名称与该校“双一流”建设学科名称一致的学校有 ${item.total} 所${item.total ? '：' + item.schools.map(s => `${s.school}（${s.discipline}${s.campuses.length ? '，清单中写作' + s.campuses.join('、') : ''}）`).join('、') + (item.total > item.schools.length ? ' 等' : '') : ''}。按名单顺序列出，不是排名；名称对不上的学校不在其中，北京大学、清华大学自主确定建设学科、名单未列，也不在其中。`;
    derivations.push({ id: `D_SYL${index + 1}`, statement, basedOn });
  });
  // ---- 孩子画像、方向、家长与孩子的不同（依据只能是家长和孩子填写的 P_ 编号，必须和 selectionNotes 的条件一致） ----
  const notes = selectionNotes(selection);
  const pTraits = notes.traitSummary ? ['P_TRAITS'] : [], pScores = notes.scoreSummary ? ['P_SCORES'] : [];
  const pChild = notes.childSummary ? ['P_CHILD'] : [], pValues = notes.valueSummary ? ['P_VALUES'] : [], pDirs = notes.directionSummary ? ['P_DIRS'] : [];
  if (hasProfile) {
    const c = profileCard;
    const parts = [
      c.strongest.length && `年级位置最靠前的是${c.strongest.map(s => `${s.subject}（前 ${s.avgTopPct}%）`).join('、')}`,
      c.weakest.length && `最靠后的是${c.weakest.map(s => `${s.subject}（前 ${s.avgTopPct}%）`).join('')}`,
      c.rising.length && `进步明显：${c.rising.map(s => `${s.subject}前进 ${s.change} 个百分点`).join('、')}`,
      c.falling.length && `后退明显：${c.falling.map(s => `${s.subject}后退 ${-s.change} 个百分点`).join('、')}`,
      c.liked.length && `孩子说喜欢${c.liked.join('、')}`, c.disliked.length && `不太喜欢${c.disliked.join('、')}`,
      c.traits.length && `自评最像的是“${c.traits.map(t => t.label).join('”“')}”`,
      c.values.length && `将来更看重${c.values.join('、')}`,
    ].filter(Boolean);
    const basedOn = [...pScores, ...pTraits, ...pValues, ...pChild];
    if (parts.length && basedOn.length) derivations.push({ id: 'D_PROFILE', statement: `孩子的情况（按家长和孩子填写整理）：${parts.join('；')}。`, basedOn });
  }
  if (directionRows.length) {
    const lines = directionRows.map(d => `${d.name}${d.focus ? `（只看其中的${d.focus.join('、')}）` : ''}（${[d.child && '孩子选的', d.parent && '家长选的', d.system && '按兴趣和成绩算出'].filter(Boolean).join('、')}${d.fit !== null ? `，匹配 ${d.fit}` : ''}${d.traits.length ? `，相关兴趣：${d.traits.map(t => t.label + '（' + t.value + '）').join('；')}` : ''}${d.subjects.length ? `，相关科目：${d.subjects.map(s => s.subject + (s.avgTopPct !== null ? ` 前 ${s.avgTopPct}%` : '') + (s.liking ? ` 喜欢 ${s.liking}/5` : '')).join('、')}` : ''}；${provinceName}清单中 ${d.total} 个专业${d.note ? '；' + d.note : ''}）`);
    const basedOn = [...pTraits, ...pScores, ...pDirs, ...reqBase];
    if (basedOn.length) derivations.push({ id: 'D_DIR', statement: `值得先了解的方向：${lines.join('；')}。匹配＝相关兴趣自评（换算到 0–1）和相关科目“年级位置 70% + 喜欢程度 30%”各占一半，是试用规则，不是测评。`, basedOn });
  }
  if (differences && pDirs.length) {
    const parts = [
      differences.both.length && `两边都选了${differences.both.join('、')}`,
      differences.childOnly.length && `只有孩子选的：${differences.childOnly.map(d => d.name + (d.fit !== null ? `（匹配 ${d.fit}）` : '')).join('、')}`,
      differences.parentOnly.length && `只有家长选的：${differences.parentOnly.map(d => d.name + (d.traits.length ? `（孩子对相关兴趣的自评：${d.traits.join('；')}）` : '')).join('、')}`,
    ].filter(Boolean);
    derivations.push({ id: 'D_DIFF', statement: `家长和孩子选的方向：${parts.join('；')}。`, basedOn: [...pDirs, ...pTraits] });
  }
  const unknowns = [];
  if (versionNote) unknowns.push(versionNote);
  if (!hasScores) unknowns.push('没有填写各科年级名次，组合只按专业覆盖排序，没有结合成绩。');
  if (analysis.unknownPrograms) unknowns.push(`${analysis.unknownPrograms} 条选科要求写法特殊，没有参与统计。`);
  if (goals.some(goal => goal.school) && !history.length) unknowns.push(`${provinceName}的历年投档数据还没有入库，或目标院校没有投档记录。`);
  return { analysis, facts, derivations, unknowns };
}

const focusLabel = (id, focus) => DIRECTION_BY_ID[id].name + (focus?.[id]?.length ? `（只看${focus[id].join('、')}）` : '');

// 家长自述（成绩、兴趣性格、关注门类）整理成短文本，作为 P_ 证据交给 AI。
export function selectionNotes(selection) {
  const performance = subjectPerformance(selection).filter(item => item.count);
  return {
    scoreSummary: performance.length ? `${selection.exams.map(exam => exam.label + '（年级 ' + exam.total + ' 人）').join('、')}；` + performance.map(item => `${item.subject}名次 ${item.points.map(p => p.rank).join('→')}${item.liking ? '，喜欢程度 ' + item.liking + '/5' : ''}`).join('；') : '',
    traitSummary: Object.keys(selection.traits).length ? '孩子自评（1 到 5 分）：' + Object.entries(selection.traits).map(([key, value]) => `${TRAITS[key]} ${value}`).join('；') : '',
    preferenceSummary: selection.gates.length ? '关注的学科门类：' + selection.gates.map(code => GATES[code]).join('、') : '',
    childSummary: [selection.child?.absorbed && '做什么最投入：' + selection.child.absorbed, selection.child?.worry && '最怕哪科、为什么：' + selection.child.worry, selection.child?.wish && '将来想做什么：' + selection.child.wish].filter(Boolean).join('；'),
    valueSummary: selection.child?.values?.length ? '孩子将来更看重：' + selection.child.values.map(key => VALUES[key]).join('、') : '',
    directionSummary: [selection.directions?.child?.length && '孩子自己想了解：' + selection.directions.child.map(id => focusLabel(id, selection.directions.childFocus)).join('；'), selection.directions?.parent?.length && '家长希望保留：' + selection.directions.parent.map(id => focusLabel(id, selection.directions.parentFocus)).join('；')].filter(Boolean).join('；'),
  };
}
