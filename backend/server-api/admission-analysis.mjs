/**
 * 高三志愿报告里程序算的部分（先在山东试点）。只用省考试院公布的历年投档表、一分一段表和教育部名单，
 * 不估算录取概率、不预测今年位次。AI 只解读这里算出的结果。
 *
 * 位次分档（同一批次、同一年的最低投档位次 ÷ 孩子位次）：
 *   可以冲一冲 0.80–0.95（往年最低位次比孩子靠前 5%–20%）；
 *   比较稳     0.95–1.15（往年最低位次与孩子相近）；
 *   保底参考   1.15–1.60（往年最低位次比孩子靠后 15%–60%）。
 * 这是透明的试用规则，写在报告里；往年结果不代表今年，计划数、选考要求、报考人数都会变。
 */
import { SCORE_TABLES, JUNSHI_LINES, INSTITUTIONS } from './admission-refs.mjs';
import { DIRECTIONS, DIRECTION_BY_ID, VALUES, classOf, directionOf, scoreDirections } from './selection-directions.mjs';
import { MAX_DIRECTIONS, TRAITS, sanitizeSelection, selectionNotes, sylOf } from './selection-analysis.mjs';
import { SYL_SOURCE } from './syl-2022.mjs';

export const ADMISSION_VERSION = 'admission-analysis-1';
export const ADMISSION_SUBJECTS = ['物理', '化学', '生物', '政治', '历史', '地理'];
// 已经接好数据、能出高三报告的省份。其他省份先登记，数据核对完再开。
export const ADMISSION_PROVINCES = {
  SD: { name: '山东', dataYear: 2026, prevYear: 2025, batch: '普通类常规批第1次志愿', unit: '院校+专业', volunteers: 96, home: '山东' },
};
export const admissionOpen = provinceCode => Boolean(ADMISSION_PROVINCES[provinceCode]);
export const BANDS = [
  { id: 'reach', name: '可以冲一冲', min: 0.8, max: 0.95, limit: 10, explain: '往年最低位次比孩子靠前 5%–20%' },
  { id: 'match', name: '比较稳', min: 0.95, max: 1.15, limit: 15, explain: '往年最低位次与孩子相近（靠前 5% 到靠后 15%）' },
  { id: 'safe', name: '保底参考', min: 1.15, max: 1.6, limit: 10, explain: '往年最低位次比孩子靠后 15%–60%' },
];
const BUDGETS = { tight: '尽量少花钱：只看公办、不看中外合作', normal: '正常学费：可以看民办，不看中外合作', flexible: '学费高一些也能接受：中外合作、民办都可以看' };
const PATHS = { teacher: '当老师（师范类、公费师范）', military: '军队院校、定向培养军士', police: '公安、司法类院校' };
const SPECIAL = { yes: '符合', no: '不符合', unsure: '不清楚' };
// 省会、自治区首府和直辖市（用于“不在省会城市的学校”这一类，只按所在地判断，不评价城市好坏）。
const CAPITALS = new Set(['北京市', '天津市', '上海市', '重庆市', '石家庄市', '太原市', '呼和浩特市', '沈阳市', '长春市', '哈尔滨市', '南京市', '杭州市', '合肥市', '福州市', '南昌市', '济南市', '郑州市', '武汉市', '长沙市', '广州市', '南宁市', '海口市', '成都市', '贵阳市', '昆明市', '拉萨市', '西安市', '兰州市', '西宁市', '银川市', '乌鲁木齐市']);

const int = (value, min, max) => { const n = Number(value); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
const oneOf = (value, list) => Object.hasOwn(list, value) ? value : '';
const full = value => String(value || '').replace(/\(/g, '（').replace(/\)/g, '）').replace(/\s+/g, '');
const pct = value => Math.round(value * 100);

export function sanitizeAdmission(raw, provinceCode) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const subjects = [...new Set(Array.isArray(input.subjects) ? input.subjects.filter(item => ADMISSION_SUBJECTS.includes(item)) : [])];
  // 兴趣、方向、孩子自己说的话和高一同一套写法。
  const base = sanitizeSelection({ traits: input.traits, directions: input.directions, child: input.child }, provinceCode);
  return {
    score: int(input.score, 100, 750),
    rank: int(input.rank, 1, 2000000),
    // gaokao：高考成绩/位次；mock：模考，只能粗略参考。
    rankKind: input.rankKind === 'gaokao' ? 'gaokao' : 'mock',
    subjects: subjects.length === 3 ? subjects : [],
    gender: ['male', 'female'].includes(input.gender) ? input.gender : '',
    budget: oneOf(input.budget, BUDGETS) || 'normal',
    special: oneOf(input.special, SPECIAL) || 'unsure',
    paths: [...new Set(Array.isArray(input.paths) ? input.paths.filter(key => PATHS[key]) : [])],
    region: input.region === 'home' ? 'home' : 'any',
    traits: base.traits, directions: base.directions, child: base.child,
  };
}

// ---------- 分数 → 位次 ----------
export function rankFromScore(provinceCode, year, score) {
  const table = SCORE_TABLES[provinceCode]?.[year];
  if (!table || !score) return null;
  if (score > table.top) return { rank: table.rows[0][1], atMost: true, row: table.rows[0][2], table };
  const hit = table.rows.find(row => row[0] === score);
  return hit ? { rank: hit[1], atMost: false, row: hit[2], table } : null;
}

// ---------- 院校所在地（教育部名单；校区写法先找校名本身，括号里是城市名时用那个城市） ----------
const MOE = INSTITUTIONS.list;
const MOE_CITIES = new Set(Object.values(MOE).map(row => row[1]));
const instMemo = new Map();
export function institutionInfo(name) {
  if (instMemo.has(name)) return instMemo.get(name);
  const key = full(name);
  let info = null;
  if (MOE[key]) info = { name: key, province: MOE[key][0], city: MOE[key][1], owner: MOE[key][2], note: MOE[key][3], campus: '' };
  else {
    const paren = key.match(/^(.+?)（([^）]+)）(.*)$/);
    const bases = [paren && `${paren[1]}（${paren[2]}）`, paren && paren[1], key.replace(/(威海|秦皇岛)?分校$/, ''), key.replace(/(医学部|医学院|包头师范学院|包头医学院|克拉玛依校区)$/, '')].filter(Boolean);
    const baseName = bases.find(item => item !== key && MOE[item]);
    if (baseName) {
      const campusText = key.slice(baseName.length).replace(/^（|）$/g, '') || (paren ? paren[2] : '');
      const cityGuess = [campusText.replace(/校区$/, '') + '市', (paren?.[2] || '').replace(/校区$/, '') + '市'].find(city => MOE_CITIES.has(city));
      info = { name: baseName, province: cityGuess ? null : MOE[baseName][0], city: cityGuess || null, owner: MOE[baseName][2], note: MOE[baseName][3], campus: campusText || key, cityFromName: Boolean(cityGuess) };
    }
  }
  instMemo.set(name, info);
  return info;
}

// ---------- 读取历年投档（只读已启用、已发布的事实；结构化字段取自导入时保存的原始记录） ----------
const cache = new Map();
const PUBLISHED = `f.active = 1 AND f.verification_status = 'human_verified' AND s.status = 'published'`;
async function loadAdmissions(db, provinceCode) {
  const hit = cache.get(provinceCode);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  const result = await db.prepare(`SELECT f.id, s.version,
      json_extract(c.payload_json, '$.scope.year') AS year, json_extract(c.payload_json, '$.scope.batch') AS batch,
      json_extract(c.payload_json, '$.institution.code') AS ic, json_extract(c.payload_json, '$.institution.name') AS inst,
      json_extract(c.payload_json, '$.program.code') AS pc, json_extract(c.payload_json, '$.program.name') AS prog,
      json_extract(c.payload_json, '$.program.requirement') AS req, json_extract(c.payload_json, '$.admission.minRank') AS minRank,
      json_extract(c.payload_json, '$.admission.planCount') AS plan,
      f.source_url AS url, f.source_publisher AS publisher, f.source_locator AS locator, json_extract(c.payload_json, '$.source.title') AS title, json_extract(c.payload_json, '$.source.published') AS published
    FROM official_facts f JOIN official_fact_snapshots s ON s.id = f.snapshot_id JOIN official_fact_candidates c ON c.id = substr(f.id, 10)
    WHERE f.province_code = ? AND f.fact_type = 'admission_history' AND f.id LIKE 'reviewed:%' AND ${PUBLISHED}`).bind(provinceCode).all();
  const rows = Array.isArray(result?.results) ? result.results : [];
  const data = { rows, at: Date.now() };
  cache.set(provinceCode, { data, at: Date.now() });
  return data;
}

// 专业名括号里的说明：专项计划、中外合作、师范、校区、走读、只招男生/女生等。
const TAGS = [
  ['gaoxiao', /高校专项计划/, '高校专项计划'], ['difang', /地方专项计划/, '地方专项计划'],
  ['coop', /中外合作办学|中外高水平|合作办学|联合培养|学分互认|双学位项目|马来西亚分校|合作项目/, '中外合作或合作办学'],
  ['teacher', /师范类|师范兼非师范/, '师范类'], ['day', /走读/, '走读'], ['campus', /校区|分校/, '分校区'],
  ['male', /只招男生/, '只招男生'], ['female', /只招女生/, '只招女生'],
];
const tagsOf = text => TAGS.filter(([, re]) => re.test(text)).map(([id]) => id);
export const TAG_NAMES = { ...Object.fromEntries(TAGS.map(([id, , name]) => [id, name])), dup: '同名多代号' };
const SUBJECT_NORM = { 思想政治: '政治' };
const reqList = text => !text || text === '不限' ? [] : String(text).split(/[、和及,，\s]+/).map(item => SUBJECT_NORM[item] || item).filter(Boolean);

function prepare(rows, cfg) {
  const now = rows.filter(row => Number(row.year) === cfg.dataYear && Number.isInteger(Number(row.minRank)));
  const prev = rows.filter(row => Number(row.year) === cfg.prevYear && Number.isInteger(Number(row.minRank)));
  // 上一年对照：先找院校代号、专业代号、专业名都相同的；找不到再按院校代号＋专业名找（专业代号每年会变），名字在任一年重复就不按名字对。
  // 同一年同一所学校有几个同名专业（代号不同，位次可能差很多，官方表没写原因）时标 dup：招生类型可能不同，不放进“漏掉的路”。
  const codeOf = row => row.ic + '|' + row.pc + '|' + full(row.prog), keyOf = row => row.ic + '|' + full(row.prog);
  const counts = (list, fn) => list.reduce((map, row) => map.set(fn(row), (map.get(fn(row)) || 0) + 1), new Map());
  const nowKeys = counts(now, keyOf), prevKeys = counts(prev, keyOf);
  const prevByCode = new Map(prev.map(row => [codeOf(row), row]));
  const prevByKey = new Map(prev.filter(row => prevKeys.get(keyOf(row)) === 1).map(row => [keyOf(row), row]));
  const programs = now.map(row => {
    const dup = nowKeys.get(keyOf(row)) > 1;
    const old = prevByCode.get(codeOf(row)) || (dup ? null : prevByKey.get(keyOf(row))) || null;
    const info = institutionInfo(row.inst);
    const tags = tagsOf(row.prog + ' ' + row.inst);
    if (dup) tags.push('dup');
    if (info?.campus && !tags.includes('campus')) tags.push('campus');
    if (info?.note === '民办') tags.push('private');
    return {
      id: row.id, inst: row.inst, ic: row.ic, prog: row.prog, pc: row.pc, req: reqList(row.req), reqText: row.req || '不限',
      rank: Number(row.minRank), prevRank: old ? Number(old.minRank) : null, prevPlan: old && Number.isInteger(Number(old.plan)) ? Number(old.plan) : null,
      cls: classOf(row.prog), dir: directionOf(row.prog), tags, info, syl: Boolean(sylOf(row.inst)),
      source: { url: row.url, publisher: row.publisher, locator: row.locator, title: row.title, published: row.published },
    };
  });
  const regularMedian = new Map();
  const byInst = new Map();
  for (const p of programs) if (!p.tags.some(tag => ['gaoxiao', 'difang', 'coop', 'dup'].includes(tag))) byInst.set(p.ic, [...(byInst.get(p.ic) || []), p.rank]);
  for (const [ic, ranks] of byInst) { ranks.sort((a, b) => a - b); regularMedian.set(ic, ranks[Math.floor((ranks.length - 1) / 2)]); }
  const pick = list => list[0] || null;
  return { programs, regularMedian, regularCount: new Map([...byInst].map(([ic, ranks]) => [ic, ranks.length])), source: pick(now), prevSource: pick(prev) };
}

const itemOf = (p, R, regularMedian) => ({
  inst: p.inst, ic: p.ic, prog: p.prog, pc: p.pc, req: p.reqText, dir: p.dir, dirName: p.dir ? DIRECTION_BY_ID[p.dir].name : null, cls: p.cls,
  rank: p.rank, prevRank: p.prevRank, prevPlan: p.prevPlan, ratio: Math.round(p.rank / R * 100) / 100,
  change: p.prevRank ? Math.round((p.rank - p.prevRank) / p.prevRank * 100) : null,
  tags: p.tags.filter(tag => tag !== 'male' && tag !== 'female'), syl: p.syl,
  province: p.info?.province || null, city: p.info?.city || null, private: p.tags.includes('private'),
  instMedian: regularMedian?.get(p.ic) ?? null,
  source: p.source,
});

export async function buildAdmissionAnalysis(db, profile) {
  const cfg = ADMISSION_PROVINCES[profile.provinceCode];
  if (!cfg) return null;
  const adm = profile.admission || sanitizeAdmission({}, profile.provinceCode);
  const data = await loadAdmissions(db, profile.provinceCode);
  const { programs, regularMedian, regularCount, source, prevSource } = prepare(data.rows, cfg);
  if (!programs.length) return null;
  const unknowns = [];

  // ---- 位次 ----
  let rank = adm.rank, rankInfo = null;
  const converted = adm.score ? rankFromScore(profile.provinceCode, cfg.dataYear, adm.score) : null;
  if (!rank && converted) { rank = converted.rank; rankInfo = converted; }
  if (!rank && adm.score && !converted) unknowns.push(`${adm.score} 分不在${cfg.name}${cfg.dataYear}年一分一段表的范围里，没法换算位次。`);
  if (!rank) unknowns.push('没有可用的位次，不能按往年投档位次分档。');
  if (adm.rankKind === 'mock') unknowns.push(adm.rank ? '填的是模考位次：模考人数、难度和高考不同，分档只能粗略参考，出分后要用真实位次重新生成。' : `填的是模考分数，按${cfg.dataYear}年高考一分一段表折算位次，模考难度和高考不同，误差可能很大；出分后用真实位次重新生成。`);
  if (!adm.subjects.length) unknowns.push('没有填全三门选考科目，不能按选考要求筛选专业。');

  // ---- 方向 ----
  const childPicks = adm.directions.child, parentPicks = adm.directions.parent;
  const picked = [...new Set([...childPicks, ...parentPicks])];
  const focus = Object.fromEntries(picked.map(id => {
    const sides = [childPicks.includes(id) ? adm.directions.childFocus[id] || null : undefined, parentPicks.includes(id) ? adm.directions.parentFocus[id] || null : undefined].filter(side => side !== undefined);
    const all = DIRECTION_BY_ID[id].classes;
    const union = sides.some(side => side === null) ? null : all.filter(cls => sides.some(side => side.includes(cls)));
    return [id, union && union.length < all.length ? union : null];
  }));
  // 兴趣匹配相同时，本省能报的专业多的方向排前面（可选的路更多）。
  const dirSize = programs.reduce((map, p) => p.dir ? map.set(p.dir, (map.get(p.dir) || 0) + 1) : map, new Map());
  const scored = scoreDirections({ traits: adm.traits, subjectFit: {}, pool: [] });
  const systemPicks = Object.keys(adm.traits).length ? scored.filter(item => item.fit !== null && !picked.includes(item.id)).sort((a, b) => b.fit - a.fit || (dirSize.get(b.id) || 0) - (dirSize.get(a.id) || 0)).slice(0, picked.length >= 5 ? 1 : 2).map(item => item.id) : [];
  const shownDirs = [...picked, ...systemPicks];
  const inDirs = p => {
    if (!shownDirs.length) return true;
    if (!p.dir || !shownDirs.includes(p.dir)) return false;
    return !focus[p.dir] || focus[p.dir].includes(p.cls);
  };
  const dirPriority = p => childPicks.includes(p.dir) ? 0 : parentPicks.includes(p.dir) ? 1 : systemPicks.includes(p.dir) ? 2 : 3;

  // ---- 能报的范围 ----
  const subjectsOk = p => !adm.subjects.length || p.req.every(subject => adm.subjects.includes(subject));
  const genderOk = p => !(adm.gender === 'female' && p.tags.includes('male')) && !(adm.gender === 'male' && p.tags.includes('female'));
  const regionOk = p => adm.region !== 'home' || p.info?.province === cfg.home;
  const eligible = programs.filter(p => subjectsOk(p) && genderOk(p));
  const pool = eligible.filter(regionOk);
  const special = p => p.tags.includes('gaoxiao') || p.tags.includes('difang');
  const budgetOk = p => adm.budget === 'flexible' || (!p.tags.includes('coop') && (adm.budget === 'normal' || !p.tags.includes('private')));
  const regular = p => !special(p) && budgetOk(p);
  const R = rank;
  const ratio = p => p.rank / R;

  const bands = BANDS.map(band => {
    const all = R ? pool.filter(p => regular(p) && inDirs(p) && ratio(p) >= band.min && ratio(p) < band.max) : [];
    all.sort((a, b) => dirPriority(a) - dirPriority(b) || (b.syl - a.syl) || a.rank - b.rank);
    const perInst = new Map(), shown = [];
    for (const p of all) { const n = perInst.get(p.ic) || 0; if (n >= 2) continue; perInst.set(p.ic, n + 1); shown.push(p); if (shown.length >= band.limit) break; }
    return { id: band.id, name: band.name, explain: band.explain, total: all.length, institutions: new Set(all.map(p => p.ic)).size, items: shown.map(p => itemOf(p, R, regularMedian)) };
  });
  const dirRows = shownDirs.map(id => {
    const rows = R ? pool.filter(p => regular(p) && p.dir === id && (!focus[id] || focus[id].includes(p.cls))) : [];
    const counts = Object.fromEntries(BANDS.map(band => [band.id, rows.filter(p => ratio(p) >= band.min && ratio(p) < band.max).length]));
    return { id, name: DIRECTION_BY_ID[id].name, focus: focus[id] || null, child: childPicks.includes(id), parent: parentPicks.includes(id), system: systemPicks.includes(id), total: rows.length, ...counts, fit: scored.find(item => item.id === id)?.fit ?? null };
  });

  // ---- 漏掉的路（每一类都只用官方表里能算出的东西） ----
  const hidden = [];
  // 同名多代号的专业招生类型说不清，不放进“漏掉的路”。
  const clear = p => !p.tags.includes('dup');
  const reachable = p => R && ratio(p) >= 0.95 && ratio(p) < 1.6;
  const sortItems = list => list.sort((a, b) => (inDirs(b) - inDirs(a)) || dirPriority(a) - dirPriority(b) || (regularMedian.get(a.ic) || 1e9) - (regularMedian.get(b.ic) || 1e9));
  const onePerInst = (list, limit) => { const seen = new Set(), out = []; for (const p of list) { if (seen.has(p.ic)) continue; seen.add(p.ic); out.push(p); if (out.length >= limit) break; } return out; };
  if (R) {
    // 1. 专项计划：同一所学校的普通专业多数够不着，专项计划的专业往年位次在孩子附近。
    const specialRows = sortItems(pool.filter(p => special(p) && reachable(p) && (regularMedian.get(p.ic) || Infinity) < R * 0.95));
    if (specialRows.length) hidden.push({ type: 'special', title: '专项计划：同一所学校，门槛可能低很多', total: specialRows.length,
      condition: adm.special === 'no' ? '你填的是“不符合专项计划条件”，这些只作了解，不能报。' : '要先通过资格审核才能报（高校专项计划、地方专项计划都主要面向农村和脱贫地区考生，具体条件以当年招生简章和资格审核公告为准）。' + (adm.special === 'unsure' ? '你填的是“不清楚”，建议尽快向学校或当地招生考试机构确认。' : ''),
      items: onePerInst(specialRows, 8).map(p => itemOf(p, R, regularMedian)) });
    // 2. 进门专业：学校多数专业的往年位次比孩子靠前不少，但有专业往年位次在孩子附近。
    const doorRows = sortItems(pool.filter(p => regular(p) && clear(p) && reachable(p) && (regularCount.get(p.ic) || 0) >= 4 && (regularMedian.get(p.ic) || Infinity) < R * 0.8));
    if (doorRows.length) hidden.push({ type: 'door', title: '同一所学校里往年位次较低的专业', total: new Set(doorRows.map(p => p.ic)).size,
      condition: '这些学校多数专业往年要求更高，下面这个专业往年位次在孩子附近。要看孩子愿不愿意读这个专业、能不能接受转专业政策的限制（以学校招生章程和转专业办法为准）。',
      items: onePerInst(doorRows, 8).map(p => itemOf(p, R, regularMedian)) });
    // 3. 不在省会城市的“双一流”建设高校。
    const cityRows = sortItems(pool.filter(p => regular(p) && clear(p) && reachable(p) && p.syl && p.info?.city && !CAPITALS.has(p.info.city)));
    if (cityRows.length) hidden.push({ type: 'city', title: '不在省会城市的“双一流”建设高校', total: new Set(cityRows.map(p => p.ic)).size,
      condition: '名单只说明学校在第二轮“双一流”建设高校里，不代表具体专业的水平；城市离家远近、生活成本要一起考虑。',
      items: onePerInst(cityRows, 8).map(p => itemOf(p, R, regularMedian)) });
    // 4. 中外合作办学：学费通常更高。预算紧时只告诉数量。
    const coopRows = sortItems(pool.filter(p => p.tags.includes('coop') && !special(p) && reachable(p) && (regularMedian.get(p.ic) || Infinity) < R * 0.95));
    if (coopRows.length) hidden.push({ type: 'coop', title: '中外合作办学专业', total: coopRows.length,
      condition: adm.budget === 'flexible' ? '学费一般明显高于普通专业，部分项目要求一定的外语成绩或有出国阶段，具体收费和要求以招生计划、招生章程为准。' : '你选的预算不看中外合作，这里只告诉数量，不列具体专业。',
      items: adm.budget === 'flexible' ? onePerInst(coopRows, 6).map(p => itemOf(p, R, regularMedian)) : [] });
    // 5. 两年位次变化大的专业：单看一年容易误判。
    const swingRows = pool.filter(p => regular(p) && clear(p) && inDirs(p) && p.prevRank && ratio(p) >= 0.7 && ratio(p) < 1.6 && Math.abs(p.rank - p.prevRank) / Math.min(p.rank, p.prevRank) > 0.3)
      .sort((a, b) => Math.abs(b.rank - b.prevRank) / Math.min(b.rank, b.prevRank) - Math.abs(a.rank - a.prevRank) / Math.min(a.rank, a.prevRank));
    if (swingRows.length) hidden.push({ type: 'swing', title: `${cfg.prevYear}年和${cfg.dataYear}年位次相差很大的专业`, total: swingRows.length,
      condition: '两年最低位次相差三成以上。只说明往年波动大，不能推断今年会升还是会降；填报时要留出余地，不要只按其中一年判断。',
      items: onePerInst(swingRows, 8).map(p => itemOf(p, R, regularMedian)) });
    // 6. 只有一年数据的专业（上一年表里没有同名专业）。
    const newRows = pool.filter(p => regular(p) && clear(p) && inDirs(p) && !p.prevRank && ratio(p) >= 0.8 && ratio(p) < 1.6);
    if (newRows.length) hidden.push({ type: 'new', title: `${cfg.prevYear}年表里没有的专业`, total: newRows.length,
      condition: `${cfg.prevYear}年投档表里找不到同名专业（新开、改名或换了招生方式）。只有一年数据，参考价值更低，也可能报的人少。`,
      items: onePerInst(sortItems(newRows), 5).map(p => itemOf(p, R, regularMedian)) });
    // 7. 师范类（孩子愿意当老师时）。
    if (adm.paths.includes('teacher')) {
      const teacherRows = sortItems(pool.filter(p => regular(p) && p.tags.includes('teacher') && reachable(p)));
      hidden.push({ type: 'teacher', title: '师范类专业', total: teacherRows.length,
        condition: '下面是常规批里的师范类专业。部属师范大学公费师范生在提前批录取，毕业后要按协议到中小学任教，具体计划和履约要求以当年公告为准，本报告没有提前批的往年位次。',
        items: onePerInst(teacherRows, 6).map(p => itemOf(p, R, regularMedian)) });
    }
  }
  // 8. 定向培养军士：按体检资格线对照分数（只有填了分数才对照）。
  let junshi = null;
  const jl = JUNSHI_LINES[profile.provinceCode];
  if (adm.paths.includes('military') && jl) {
    const lines = adm.gender ? { [adm.gender === 'male' ? '男' : '女']: jl.lines[adm.gender === 'male' ? '男' : '女'] } : jl.lines;
    junshi = { year: jl.year, lines, score: adm.score, over: adm.score ? Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, adm.score >= v])) : null, source: jl.source };
  }

  // ---- 家长和孩子选的方向 ----
  const differences = childPicks.length && parentPicks.length ? {
    both: childPicks.filter(id => parentPicks.includes(id)).map(id => DIRECTION_BY_ID[id].name),
    childOnly: childPicks.filter(id => !parentPicks.includes(id)).map(id => DIRECTION_BY_ID[id].name),
    parentOnly: parentPicks.filter(id => !childPicks.includes(id)).map(id => DIRECTION_BY_ID[id].name),
  } : null;

  const analysis = {
    kind: 'admission', version: ADMISSION_VERSION, province: profile.provinceCode, provinceName: cfg.name, dataYear: cfg.dataYear, prevYear: cfg.prevYear, batch: cfg.batch, unit: cfg.unit, volunteers: cfg.volunteers,
    rank: R ? { value: R, from: adm.rank ? 'rank' : 'score', score: adm.score, kind: adm.rankKind, atMost: Boolean(rankInfo?.atMost), table: rankInfo ? { year: cfg.dataYear, title: rankInfo.table.source.title, url: rankInfo.table.source.url, row: rankInfo.row } : null } : null,
    subjects: adm.subjects, gender: adm.gender, budget: adm.budget, budgetText: BUDGETS[adm.budget], special: adm.special, paths: adm.paths, region: adm.region,
    totals: { programs: programs.length, eligible: eligible.length, pool: pool.length, inDirs: R ? pool.filter(p => regular(p) && inDirs(p)).length : 0 },
    directions: dirRows, differences, bands, hidden, junshi,
    method: `按${cfg.name}${cfg.dataYear}年${cfg.batch}投档表的最低位次分档（往年最低位次 ÷ 孩子位次）：可以冲一冲 0.80–0.95、比较稳 0.95–1.15、保底参考 1.15–1.60。先按三门选考科目筛掉报不了的专业${adm.region === 'home' ? '，只看山东省内的学校' : ''}，${shownDirs.length ? '再只看选定的方向，' : ''}${BUDGETS[adm.budget]}；同一档里孩子选的方向排前面，同一所学校每档最多列两个专业。${cfg.prevYear}年同名专业的位次一起列出作对照。标“同名多代号”的：同一所学校同一年有几个同名专业、代号不同，官方投档表没有写明区别（可能是专项计划、校区或合作培养），填报前要在招生计划里核对。这是透明的试用规则，不是录取概率，也不预测今年位次。`,
    sources: [source && { publisher: source.publisher, title: source.title, url: source.url, published: source.published }, prevSource && { publisher: prevSource.publisher, title: prevSource.title, url: prevSource.url, published: prevSource.published },
      rankInfo && { publisher: rankInfo.table.source.publisher, title: rankInfo.table.source.title, url: rankInfo.table.source.url, published: rankInfo.table.source.published },
      { publisher: INSTITUTIONS.source.publisher, title: INSTITUTIONS.source.title, url: INSTITUTIONS.source.url, published: INSTITUTIONS.source.published },
      junshi && { publisher: junshi.source.publisher, title: junshi.source.title, url: junshi.source.url, published: junshi.source.published }].filter(Boolean),
  };

  // ---- 交给 AI 的事实与推导 ----
  const facts = [];
  if (source) facts.push({ id: 'F_DATA_ADM', claim: `${source.publisher}《${source.title}》：本报告用其中 ${programs.length} 条“院校+专业”最低投档位次分档（逐条可在原表查到）。`, source: { url: source.url, publisher: source.publisher, locator: '全表统计（按院校、专业逐条比较）', snapshot: '', checkedAt: '', status: 'human_verified' } });
  if (prevSource) facts.push({ id: 'F_DATA_ADM_PREV', claim: `${prevSource.publisher}《${prevSource.title}》：用作同名专业上一年位次的对照。`, source: { url: prevSource.url, publisher: prevSource.publisher, locator: '全表按院校、专业名称对照', snapshot: '', checkedAt: '', status: 'human_verified' } });
  if (rankInfo) facts.push({ id: 'F_DATA_RANK', claim: `${rankInfo.table.source.publisher}《${rankInfo.table.source.title}》：全体考生 ${rankInfo.atMost ? rankInfo.table.top + ' 分及以上' : adm.score + ' 分及以上'}累计 ${rankInfo.rank} 人。`, source: { url: rankInfo.table.source.url, publisher: rankInfo.table.source.publisher, locator: `原表第${rankInfo.row}行“全体”累计人数`, snapshot: '', checkedAt: '', status: 'machine_checked' } });
  facts.push({ id: 'F_DATA_INST', claim: `${INSTITUTIONS.source.publisher}《${INSTITUTIONS.source.title}》：用来标注学校所在地和是否民办。`, source: { url: INSTITUTIONS.source.url, publisher: INSTITUTIONS.source.publisher, locator: '名单中对应学校的“所在地”“备注”栏', snapshot: '', checkedAt: '', status: 'machine_checked' } });
  const usesSyl = hidden.some(group => group.type === 'city') || bands.some(band => band.items.some(item => item.syl));
  if (usesSyl) facts.push({ id: 'F_SYL', claim: `${SYL_SOURCE.publisher}《${SYL_SOURCE.title}》：共 147 所建设高校。`, source: { url: SYL_SOURCE.url, publisher: SYL_SOURCE.publisher, locator: '附件1 PDF（按学校代码排序）', snapshot: 'SYL-2022', checkedAt: SYL_SOURCE.checkedAt, status: 'machine_checked' } });
  if (junshi) facts.push({ id: 'F_DATA_JUNSHI', claim: `${junshi.source.publisher}《${junshi.source.title}》：男 ${jl.lines['男']} 分、女 ${jl.lines['女']} 分。`, source: { url: junshi.source.url, publisher: junshi.source.publisher, locator: '原表“性别”“分数线”两列', snapshot: '', checkedAt: '', status: 'machine_checked' } });

  const notes = admissionNotes(adm);
  const pAdm = notes.admissionSummary ? ['P_ADM'] : [], pBudget = notes.budgetSummary ? ['P_BUDGET'] : [];
  const sel = selectionNotes({ ...adm, mode: '33', exams: [], liking: {}, gates: [] });
  const pTraits = sel.traitSummary ? ['P_TRAITS'] : [], pDirs = sel.directionSummary ? ['P_DIRS'] : [], pValues = sel.valueSummary ? ['P_VALUES'] : [], pChild = sel.childSummary ? ['P_CHILD'] : [];
  const base = source ? ['F_DATA_ADM'] : [];
  const where = item => [item.city || item.province, item.private ? '民办' : '', item.syl ? '“双一流”建设高校' : ''].filter(Boolean).join('，');
  const line = item => `${item.inst}·${item.prog}（${cfg.dataYear}年最低位次 ${item.rank}${item.prevRank ? `，${cfg.prevYear}年 ${item.prevRank}` : ''}${where(item) ? '；' + where(item) : ''}${item.tags.length ? '；' + item.tags.filter(tag => TAG_NAMES[tag]).map(tag => TAG_NAMES[tag]).join('、') : ''}）`;
  const derivations = [];
  if (R) derivations.push({ id: 'D_RANK', statement: adm.rank ? `孩子的位次按家长填写为 ${R}（${adm.rankKind === 'gaokao' ? '高考位次' : '模考位次，只能粗略参考'}）。` : `${adm.score} 分按${cfg.name}${cfg.dataYear}年一分一段表换算，位次约 ${rankInfo.atMost ? '前 ' + R + ' 名以内' : R}${adm.rankKind === 'mock' ? '（模考分数折算，误差可能很大）' : ''}。`, basedOn: [...(rankInfo ? ['F_DATA_RANK'] : []), ...pAdm] });
  if (R && base.length) {
    derivations.push({ id: 'D_BANDS', statement: `${cfg.name}${cfg.dataYear}年${cfg.batch}共 ${programs.length} 个“院校+专业”，按三门选考科目能报 ${eligible.length} 个${adm.region === 'home' ? `，其中山东省内 ${pool.length} 个` : ''}${shownDirs.length ? `，属于选定方向的 ${analysis.totals.inDirs} 个` : ''}。分档：${bands.map(band => `${band.name} ${band.total} 个（${band.institutions} 所学校）`).join('、')}。排在前面的：${bands.map(band => `${band.name}——${band.items.slice(0, 4).map(line).join('；') || '没有'}`).join('。')}。分档规则：${analysis.method}`, basedOn: [...base, ...(prevSource ? ['F_DATA_ADM_PREV'] : []), 'F_DATA_INST', ...pAdm, ...pBudget, ...pDirs] });
    if (dirRows.length) derivations.push({ id: 'D_DIRS', statement: `各方向在三档里的专业数：${dirRows.map(d => `${d.name}${d.focus ? `（只看${d.focus.join('、')}）` : ''}（${[d.child && '孩子选的', d.parent && '家长选的', d.system && '按兴趣自评补充'].filter(Boolean).join('、')}）：冲 ${d.reach}、稳 ${d.match}、保 ${d.safe}`).join('；')}。`, basedOn: [...base, ...pDirs, ...pTraits] });
    hidden.forEach((group, index) => {
      const basedOn = [...base, ...(group.type === 'swing' || group.type === 'new' ? (prevSource ? ['F_DATA_ADM_PREV'] : []) : []), ...(group.type === 'city' ? ['F_DATA_INST', ...(usesSyl ? ['F_SYL'] : [])] : []), ...(group.type === 'coop' || group.type === 'special' ? pBudget : [])];
      derivations.push({ id: `D_PATH${index + 1}`, statement: `${group.title}：共 ${group.total} ${group.type === 'door' || group.type === 'city' ? '所学校' : '个专业'}。${group.items.length ? '例如：' + group.items.slice(0, 5).map(item => line(item) + (item.instMedian && (group.type === 'special' || group.type === 'door' || group.type === 'coop') ? `，该校普通专业往年最低位次中位数 ${item.instMedian}` : '')).join('；') + '。' : ''}${group.condition}`, basedOn });
    });
  }
  if (junshi) derivations.push({ id: 'D_JUNSHI', statement: `定向培养军士：${cfg.name}${junshi.year}年体检资格线${Object.entries(junshi.lines).map(([k, v]) => `${k}生 ${v} 分`).join('、')}${junshi.score ? `；孩子 ${junshi.score} 分${Object.entries(junshi.over).map(([k, ok]) => `${ok ? '达到' : '没达到'}${k}生线`).join('、')}（${adm.rankKind === 'gaokao' ? '' : '模考分数，'}今年的线会重新公布）` : ''}。还要参加体检和政治考核，院校、专业和服役要求以当年招生计划为准。`, basedOn: ['F_DATA_JUNSHI', ...pAdm] });
  if (differences && pDirs.length) derivations.push({ id: 'D_DIFF', statement: `家长和孩子选的方向：${[differences.both.length && '两边都选了' + differences.both.join('、'), differences.childOnly.length && '只有孩子选的：' + differences.childOnly.join('、'), differences.parentOnly.length && '只有家长选的：' + differences.parentOnly.join('、')].filter(Boolean).join('；')}。`, basedOn: [...pDirs, ...pTraits] });
  if (adm.paths.includes('police')) unknowns.push('公安、司法类院校在提前批录取，要先参加面试、体检、体能测评和政治考察；本报告没有提前批的往年位次，请看当年资格线公告。');
  unknowns.push(`本报告只用了${cfg.batch}的投档表；提前批、特殊类型批的往年位次没有公开表，不在分档里。`);
  unknowns.push('学费、住宿费没有逐条入库：中外合作、民办专业只标出类别，具体收费以当年招生计划为准。');
  unknowns.push('体检限制（如色觉）和单科成绩要求没有逐条核对，填报前要看目标院校的招生章程。');
  return { analysis, facts, derivations, unknowns, notes: { ...sel, ...notes } };
}

// 家长填写的成绩、科目、预算和可接受的路径整理成短文本，作为 P_ 证据交给 AI。
export function admissionNotes(adm) {
  return {
    admissionSummary: [adm.score && `${adm.rankKind === 'gaokao' ? '高考' : '模考'}分数 ${adm.score}`, adm.rank && `${adm.rankKind === 'gaokao' ? '高考' : '模考'}位次 ${adm.rank}`, adm.subjects.length && '选考科目：' + adm.subjects.join('、'), adm.gender && (adm.gender === 'male' ? '男生' : '女生')].filter(Boolean).join('；'),
    budgetSummary: [BUDGETS[adm.budget] && '学费预算：' + BUDGETS[adm.budget], '专项计划资格：' + SPECIAL[adm.special], adm.paths.length && '愿意考虑：' + adm.paths.map(key => PATHS[key]).join('、'), adm.region === 'home' ? '只看山东省内的学校' : '省内外都可以'].filter(Boolean).join('；'),
  };
}
export const ADMISSION_LABELS = { BUDGETS, PATHS, SPECIAL };
// selfcheck 用：方向、兴趣常量和高一一致。
export const sharedConstants = () => ({ directions: DIRECTIONS.length, traits: Object.keys(TRAITS).length, values: Object.keys(VALUES).length, maxDirections: MAX_DIRECTIONS });
