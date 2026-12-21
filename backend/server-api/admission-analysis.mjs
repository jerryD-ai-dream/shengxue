/**
 * 高三志愿报告里程序算的部分。只用省考试院公布的历年投档表、一分一段表、本省公布的选考科目要求和教育部名单，
 * 不估算录取概率、不预测今年位次。AI 只解读这里算出的结果。
 *
 * 位次分档（同一批次、同一年、同一科类的最低投档位次 ÷ 孩子位次）：
 *   可以冲一冲 0.80–0.95（往年最低位次比孩子靠前 5%–20%）；
 *   比较稳     0.95–1.15（往年最低位次与孩子相近）；
 *   保底参考   1.15–1.60（往年最低位次比孩子靠后 15%–60%）。
 * 投档表只给最低分（不给位次）的省份，用同一年、同一科类的一分一段表把最低分折算成位次（该分数的累计人数）。
 * 这是透明的试用规则，写在报告里；往年结果不代表今年，计划数、选考要求、报考人数都会变。
 */
import { SCORE_TABLES, JUNSHI_LINES, INSTITUTIONS } from './admission-refs.mjs';
import { DIRECTIONS, DIRECTION_BY_ID, VALUES, classOf, directionOf, scoreDirections } from './selection-directions.mjs';
import { MAX_DIRECTIONS, TRAITS, SUBJECTS, BIT, appliesTo, canApply, loadRequirements, modeFor, sanitizeSelection, selectionNotes, sylOf } from './selection-analysis.mjs';
import { SYL_SOURCE } from './syl-2022.mjs';

export const ADMISSION_VERSION = 'admission-analysis-2';
export const ADMISSION_SUBJECTS = SUBJECTS;
// 已经接好数据（投档表 + 一分一段表）、能出高三报告的省份。
//   unit：投档单位；volunteers：本批次可填志愿数（只写在官方文件里核对过的，没核对的不写）。
export const ADMISSION_PROVINCES = {
  SD: { name: '山东', dataYear: 2026, prevYear: 2025, batch: '普通类常规批第1次志愿', unit: '院校+专业', volunteers: 96 },
  ZJ: { name: '浙江', dataYear: 2026, prevYear: null, batch: '普通类第一段', unit: '院校+专业', volunteers: 80 },
  HE: { name: '河北', dataYear: 2026, prevYear: 2025, batch: '本科批', unit: '院校+专业', volunteers: null },
  GD: { name: '广东', dataYear: 2026, prevYear: 2025, batch: '本科批次普通类', unit: '院校专业组', volunteers: null },
  JS: { name: '江苏', dataYear: 2026, prevYear: 2025, batch: '普通类本科批次', unit: '院校专业组', volunteers: null },
  BJ: { name: '北京', dataYear: 2026, prevYear: 2025, batch: '本科普通批', unit: '院校专业组', volunteers: 30 },
  LN: { name: '辽宁', dataYear: 2026, prevYear: 2025, batch: '普通类本科批', unit: '院校+专业', volunteers: null },
  FJ: { name: '福建', dataYear: 2026, prevYear: null, batch: '普通类本科批', unit: '院校专业组', volunteers: null },
  // 2026-12 第二批：官方投档表 + 一分一段表都能拿到原件的省份（湖南、广西、海南只有 2026 年配套的一分一段表）
  HL: { name: '黑龙江', dataYear: 2026, prevYear: 2025, batch: '普通本科批', unit: '院校专业组', volunteers: null },
  HN: { name: '湖南', dataYear: 2026, prevYear: null, batch: '本科批(普通类)第一次投档', unit: '院校专业组', volunteers: null },
  NM: { name: '内蒙古', dataYear: 2026, prevYear: 2025, batch: '本科批第一次投档', unit: '院校专业组', volunteers: null },
  GX: { name: '广西', dataYear: 2026, prevYear: null, batch: '本科普通批', unit: '院校专业组', volunteers: null },
  CQ: { name: '重庆', dataYear: 2026, prevYear: 2025, batch: '本科批平行志愿', unit: '院校+专业', volunteers: null },
  HI: { name: '海南', dataYear: 2026, prevYear: null, batch: '本科普通批(含少数民族班)平行志愿', unit: '院校专业组', volunteers: null },
  AH: { name: '安徽', dataYear: 2026, prevYear: null, batch: '普通本科批', unit: '院校专业组', volunteers: null },
  // 2026-12 第三批。湖北：2025 年投档表只有图片，只用 2026 年。贵州：投档表自带官方位次，但 2024 年起没有公开一分一段表，孩子要填位次。
  // 贵州、山西没有本省公布的分专业选考要求清单，用上海市教育考试院公布的全国汇总表（写明适用于全国各省考生），报告里注明。
  HB: { name: '湖北', dataYear: 2026, prevYear: null, batch: '本科普通批', unit: '院校专业组', volunteers: null },
  GZ: { name: '贵州', dataYear: 2026, prevYear: 2025, batch: '普通类本科批', unit: '院校+专业', volunteers: null, noScoreTable: '贵州省招生考试院 2024 年起没有公开一分一段表' },
  SX: { name: '山西', dataYear: 2026, prevYear: 2025, batch: '普通本科批', unit: '院校专业组', volunteers: null },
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
export const unitWord = cfg => cfg.unit === '院校专业组' ? '专业组' : '专业';
const homeText = cfg => `只看${cfg.name}${['北京', '天津', '上海', '重庆'].includes(cfg.name) ? '市内' : '省内'}的学校`;

// 选科方式：六选三（北京、山东等）、七选三含技术（浙江）、3+1+2（物理、历史二选一）。
export const admissionMode = provinceCode => modeFor(provinceCode);
export function trackOf(provinceCode, subjects) {
  if (admissionMode(provinceCode) !== '312') return '综合';
  const physics = subjects.includes('物理'), history = subjects.includes('历史');
  return physics && !history ? '物理' : history && !physics ? '历史' : null;
}
export function validSubjects(provinceCode, subjects) {
  const mode = admissionMode(provinceCode);
  const pool = mode === '33-tech' ? SUBJECTS : SUBJECTS.filter(s => s !== '技术');
  const list = [...new Set(subjects)].filter(s => pool.includes(s));
  if (list.length !== 3) return [];
  if (mode === '312' && !trackOf(provinceCode, list)) return [];
  return list;
}

export function sanitizeAdmission(raw, provinceCode) {
  const input = raw && typeof raw === 'object' ? raw : {};
  // 兴趣、方向、孩子自己说的话和高一同一套写法。
  const base = sanitizeSelection({ traits: input.traits, directions: input.directions, child: input.child }, provinceCode);
  return {
    score: int(input.score, 100, 750),
    rank: int(input.rank, 1, 2000000),
    // gaokao：高考成绩/位次；mock：模考，只能粗略参考。
    rankKind: input.rankKind === 'gaokao' ? 'gaokao' : 'mock',
    subjects: validSubjects(provinceCode, Array.isArray(input.subjects) ? input.subjects : []),
    gender: ['male', 'female'].includes(input.gender) ? input.gender : '',
    budget: oneOf(input.budget, BUDGETS) || 'normal',
    special: oneOf(input.special, SPECIAL) || 'unsure',
    paths: [...new Set(Array.isArray(input.paths) ? input.paths.filter(key => PATHS[key]) : [])],
    region: input.region === 'home' ? 'home' : 'any',
    traits: base.traits, directions: base.directions, child: base.child,
  };
}

// ---------- 分数 → 位次（同一年、同一科类的一分一段表） ----------
export function scoreTable(provinceCode, year, track) {
  return SCORE_TABLES[provinceCode]?.[year]?.[track] || null;
}
export function rankFromScore(provinceCode, year, track, score) {
  const table = scoreTable(provinceCode, year, track);
  if (!table || !score) return null;
  if (score > table.top) return { rank: table.rows[0][1], atMost: true, row: table.rows[0][2], table };
  if (score < table.bottom) return { below: true, table };
  const hit = table.rows.find(row => row[0] === score);
  return hit ? { rank: hit[1], atMost: false, row: hit[2], table } : null;
}
const rowWhere = (table, row) => table.rowLabel === '页' ? `原表第${row}页` : table.rowLabel === '张图' ? `原表第${row}张图` : `原表第${row}行`;

// ---------- 院校所在地（教育部名单；校区写法先找校名本身，括号里是城市名时用那个城市） ----------
const MOE = INSTITUTIONS.list;
// 城市 → 省份（教育部名单里同名城市只属于一个省时才用）。
const CITY_PROVINCE = (() => {
  const map = new Map();
  for (const [province, city] of Object.values(MOE)) map.set(city, map.has(city) && map.get(city) !== province ? null : province);
  return map;
})();
const instMemo = new Map();
export function institutionInfo(name) {
  if (instMemo.has(name)) return instMemo.get(name);
  // 河北的写法“安徽财经大学(蚌埠市)[公办]”：方括号里是公办/民办，先拿掉。
  const key = full(String(name || '').replace(/\[[^\]]*\]|【[^】]*】/g, ''));
  let info = null;
  // 分校区名字后面再带一个说明括注（福建：“山东大学威海分校（中外合作）”）：括注是说明，按括号前的名字认（保留分校区）
  const noteParen = !MOE[key] && key.match(/^(.+?)（([^）]*(?:专项|合作|计划|办学|项目|组\d+)[^）]*)）$/);
  if (noteParen && !MOE[noteParen[1]]) { const inner = institutionInfo(noteParen[1]); if (inner) { instMemo.set(name, inner); return inner; } }
  if (MOE[key]) info = { name: key, province: MOE[key][0], city: MOE[key][1], owner: MOE[key][2], note: MOE[key][3], campus: '' };
  else {
    const paren = key.match(/^(.+?)（([^）]+)）(.*)$/);
    const bases = [paren && `${paren[1]}（${paren[2]}）`, paren && paren[1], key.replace(/(威海|秦皇岛)?分校$/, ''), key.replace(/(医学部|医学院|包头师范学院|包头医学院|克拉玛依校区)$/, '')].filter(Boolean);
    const baseName = bases.find(item => item !== key && MOE[item]);
    if (baseName) {
      const [mainProvince, mainCity, owner, note] = MOE[baseName];
      const campusText = key.slice(baseName.length).replace(/^（|）$/g, '') || (paren ? paren[2] : '');
      const cityGuess = [campusText.replace(/校区$/, '') + '市', campusText.replace(/校区$/, ''), (paren?.[2] || '').replace(/校区$/, '') + '市'].find(city => CITY_PROVINCE.has(city));
      // 括号里是“高校专项计划”“中外合作办学”“国际课程项目”“组1”（福建的写法）这类说明，或者写的就是学校本部所在城市（河北的写法）：不算分校区。
      if (/专项|合作|计划|办学|联合|定向|预科|民族班|公办|民办|项目|^组\d+$/.test(campusText) || cityGuess === mainCity) info = { name: baseName, province: mainProvince, city: mainCity, owner, note, campus: '' };
      // 分校区：能从名字认出城市就用那个城市和它所在的省；认不出城市时只知道省份是本部所在省（不一定对，不写城市）。
      else info = { name: baseName, province: cityGuess ? CITY_PROVINCE.get(cityGuess) || null : mainProvince, city: cityGuess || null, owner, note, campus: campusText || key, cityFromName: Boolean(cityGuess) };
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
  // 只取一次 payload，在 JS 里解析（山东四万多行，每行十几次 json_extract 要多花好几秒）。
  const result = await db.prepare(`SELECT f.id, s.version, f.source_url AS url, f.source_publisher AS publisher, f.source_locator AS locator, c.payload_json AS payload
    FROM official_facts f JOIN official_fact_snapshots s ON s.id = f.snapshot_id JOIN official_fact_candidates c ON c.id = substr(f.id, 10)
    WHERE f.province_code = ? AND f.fact_type = 'admission_history' AND f.id LIKE 'reviewed:%' AND ${PUBLISHED}`).bind(provinceCode).all();
  const rows = [];
  for (const raw of Array.isArray(result?.results) ? result.results : []) {
    let p;
    try { p = JSON.parse(raw.payload); } catch { continue; }
    const v = x => x === undefined ? null : x;
    rows.push({
      id: raw.id, version: raw.version, year: v(p.scope?.year), batch: v(p.scope?.batch), track: v(p.scope?.track),
      ic: v(p.institution?.code), inst: v(p.institution?.name), pc: v(p.program?.code), prog: v(p.program?.name), req: v(p.program?.requirement),
      minRank: v(p.admission?.minRank), minScore: v(p.admission?.minScore), plan: v(p.admission?.planCount),
      url: raw.url, publisher: raw.publisher, locator: raw.locator, title: v(p.source?.title), published: v(p.source?.published),
    });
  }
  const data = { rows, at: Date.now() };
  cache.set(provinceCode, { data, at: Date.now() });
  return data;
}

// 专业名、院校名、选考要求括号里的说明：专项计划、中外合作、师范、校区、走读、只招男生/女生等。
const TAGS = [
  ['gaoxiao', /高校专项/, '高校专项计划'], ['difang', /地方专项/, '地方专项计划'], // 湖南等省写成“第V07组(高校专项)”
  ['coop', /中外合作办学|中外合办|中外高水平|合作办学|联合培养|学分互认|双学位项目|马来西亚分校|合作项目/, '中外合作或合作办学'],
  ['teacher', /师范类|师范兼非师范|[（(]师范[）)]/, '师范类'], ['day', /走读/, '走读'], ['campus', /校区|分校/, '分校区'],
  ['male', /只招男生|（男）|\(男\)/, '只招男生'], ['female', /只招女生|（女）|\(女\)/, '只招女生'],
];
const tagsOf = text => TAGS.filter(([, re]) => re.test(text)).map(([id]) => id);
export const TAG_NAMES = { ...Object.fromEntries(TAGS.map(([id, , name]) => [id, name])), dup: '同名多代号', req: '选考要求待核对' };
// 投档表里的选考要求（“物理、化学”“化学和生物”“物理＋化学(中外合办)”“不限”）→ 科目掩码；看不懂的返回 null。
function reqMaskOf(text) {
  if (text === null || text === undefined || text === '') return undefined;
  const value = String(text).replace(/[（(][^）)]*[）)]?/g, '');
  if (/不限|不提|无要求/.test(value)) return 0;
  if (/或|任选|之一/.test(value)) return null;
  let mask = 0;
  for (const subject of value.match(/思想政治|物理|化学|生物|历史|地理|政治|技术/g) || []) mask |= BIT[subject === '思想政治' ? '政治' : subject];
  return mask || null;
}
const maskNames = mask => SUBJECTS.filter(s => mask & BIT[s]);
const FIRST = BIT['物理'] | BIT['历史'];

// 本省公布的选考要求（孩子这一届）：按“学校 + 专业名”索引；专业组省份按学校列出可能的专业。
// 按学校分好的索引也缓存（山东一份名单五万多行，每次重算要好几秒）；名单版本变了自动换。
const indexCache = new Map();
async function requirementIndex(db, provinceCode, examYear) {
  let data;
  try { data = await loadRequirements(db, provinceCode); } catch { data = { programs: [], sources: [] }; }
  const key = provinceCode + '|' + examYear + '|' + (data.versions || []).join(',');
  if (data.versions?.length && indexCache.get(key)?.data === data) return indexCache.get(key).index;
  const byInst = new Map();
  for (const row of data.programs) {
    if (examYear && row.scope && !appliesTo(row.scope, examYear)) continue;
    const inst = institutionInfo(row.inst)?.name || full(row.inst);
    if (!byInst.has(inst)) byInst.set(inst, []);
    byInst.get(inst).push(row);
  }
  const index = { byInst, sources: data.sources || [] };
  if (data.versions?.length) { indexCache.set(key, { data, index }); while (indexCache.size > 8) indexCache.delete(indexCache.keys().next().value); }
  return index;
}
function programRequirement(index, instName, prog) {
  const list = index.byInst.get(instName);
  if (!list) return undefined;
  const name = full(prog), bare = name.replace(/（[^）]*）/g, '');
  const hits = list.filter(row => full(row.prog) === name);
  const found = hits.length ? hits : list.filter(row => full(row.prog) === bare);
  if (!found.length) return undefined;
  const masks = new Set(found.map(row => row.mask));
  return masks.size === 1 ? [...masks][0] : null;
}

function prepare(rows, cfg, provinceCode, track, index) {
  const isGroup = cfg.unit === '院校专业组';
  const unranked = { now: 0, prev: 0 };
  const ranked = (row, year, which) => {
    if (Number(row.year) !== year || String(row.track || '综合').replace(/类$/, '') !== track) return null;
    if (Number.isInteger(Number(row.minRank)) && row.minRank !== null) return { ...row, rank: Number(row.minRank), rankFrom: 'official' };
    const conv = rankFromScore(provinceCode, year, track, Number(row.minScore));
    if (!conv || conv.below || !conv.rank) { unranked[which]++; return null; }
    return { ...row, rank: conv.rank, rankFrom: 'score', atMost: conv.atMost };
  };
  const now = rows.map(row => ranked(row, cfg.dataYear, 'now')).filter(Boolean);
  const prev = cfg.prevYear ? rows.map(row => ranked(row, cfg.prevYear, 'prev')).filter(Boolean) : [];
  // 上一年对照：
  //   院校+专业：先找院校代号、专业代号、专业名都相同的；找不到再按院校代号＋专业名找（名字在任一年重复就不按名字对）。
  //   专业组：院校代号 + 专业组代号 + 选考要求都相同才对照（专业组的组成每年可能调整，报告里写明）。
  // 同一年同一所学校有几个同名专业（代号不同，官方表没写原因）时标 dup：招生类型可能不同，不放进“漏掉的路”。
  const codeOf = row => row.ic + '|' + row.pc + '|' + (isGroup ? full(row.req) : full(row.prog)), keyOf = row => row.ic + '|' + full(row.prog);
  const counts = (list, fn) => list.reduce((map, row) => map.set(fn(row), (map.get(fn(row)) || 0) + 1), new Map());
  const nowKeys = counts(now, keyOf), prevKeys = counts(prev, keyOf);
  const prevByCode = new Map(prev.map(row => [codeOf(row), row]));
  const prevByKey = new Map(prev.filter(row => prevKeys.get(keyOf(row)) === 1).map(row => [keyOf(row), row]));
  const programs = now.map(row => {
    const dup = !isGroup && nowKeys.get(keyOf(row)) > 1;
    const old = prevByCode.get(codeOf(row)) || (isGroup || dup ? null : prevByKey.get(keyOf(row))) || null;
    const info = institutionInfo(row.inst);
    const instName = info?.name || full(row.inst);
    const tags = tagsOf(row.prog + ' ' + row.inst + ' ' + (row.req || ''));
    if (dup) tags.push('dup');
    if (info?.campus && !tags.includes('campus')) tags.push('campus');
    if (info?.note === '民办' || /\[民办\]/.test(row.inst)) tags.push('private');
    // 选考要求：投档表写了就用投档表；院校+专业省份没写时，用本省公布的这一届选考要求（按学校 + 专业名对）。
    let reqMask = reqMaskOf(row.req);
    let reqFrom = reqMask === undefined ? null : 'admission';
    if (reqMask === undefined && !isGroup) { reqMask = programRequirement(index, instName, row.prog); reqFrom = reqMask === undefined ? null : 'requirements'; }
    if (reqMask === undefined) reqMask = null;
    if (!isGroup && reqMask === null) tags.push('req');
    // 这一行可能对应的专业：院校+专业就是它自己；专业组从本省选考要求里找这所学校的专业，
    // 投档表写了再选科目要求的，只取要求相同的专业（3+1+2 省份不比首选科目）。
    let cands;
    if (!isGroup) cands = [{ name: row.prog, dir: directionOf(row.prog), cls: classOf(row.prog), mask: reqMask }];
    else {
      const list = index.byInst.get(instName) || [];
      const groupMask = reqMask === null ? null : reqMask;
      const strip = mask => (mask ?? 0) & ~(track === '综合' ? 0 : FIRST);
      const trackOk = r => track === '综合' || r.mask === null || !(r.mask & FIRST) || (r.mask & BIT[track]);
      cands = list.filter(r => trackOk(r) && (groupMask === null || r.mask === null || strip(r.mask) === strip(groupMask))).map(r => ({ name: r.prog, dir: r.dir, cls: r.cls, mask: r.mask }));
    }
    return {
      // 显示用的校名：河北的表写成“安徽财经大学(蚌埠市)[公办]”，括号里只是所在城市、方括号是办学性质时去掉（民办另有标记）；分校区、专项等说明保留原样。
      id: row.id, inst: info && !info.campus && !info.note ? info.name : String(row.inst).replace(/[(公办|民办)]/g, ''), instName, ic: row.ic, prog: row.prog, pc: row.pc, reqMask, reqFrom, reqText: row.req || (reqMask === null ? '' : maskNames(reqMask).join('、') || '不限'),
      rank: row.rank, rankFrom: row.rankFrom, atMost: Boolean(row.atMost), minScore: row.minScore === null || row.minScore === undefined ? null : Number(row.minScore),
      prevRank: old ? old.rank : null, prevScore: old && old.minScore !== null && old.minScore !== undefined ? Number(old.minScore) : null, prevPlan: old && Number.isInteger(Number(old.plan)) && old.plan !== null ? Number(old.plan) : null,
      cands, known: index.byInst.has(instName), tags, info, syl: Boolean(sylOf(row.inst)),
      source: { url: row.url, publisher: row.publisher, locator: row.locator, title: row.title, published: row.published },
    };
  });
  const regularMedian = new Map();
  const byInst = new Map();
  for (const p of programs) if (!p.tags.some(tag => ['gaoxiao', 'difang', 'coop', 'dup'].includes(tag))) byInst.set(p.ic, [...(byInst.get(p.ic) || []), p.rank]);
  for (const [ic, ranks] of byInst) { ranks.sort((a, b) => a - b); regularMedian.set(ic, ranks[Math.floor((ranks.length - 1) / 2)]); }
  const pick = list => list[0] || null;
  const fromScore = now.some(row => row.rankFrom === 'score'), prevFromScore = prev.some(row => row.rankFrom === 'score');
  return { programs, regularMedian, regularCount: new Map([...byInst].map(([ic, ranks]) => [ic, ranks.length])), source: pick(now), prevSource: pick(prev), unranked, fromScore, prevFromScore, isGroup };
}

const prepCache = new Map();
export async function buildAdmissionAnalysis(db, profile) {
  const cfg = ADMISSION_PROVINCES[profile.provinceCode];
  if (!cfg) return null;
  const P = profile.provinceCode;
  const adm = profile.admission || sanitizeAdmission({}, P);
  const track = trackOf(P, adm.subjects) || (admissionMode(P) === '312' ? null : '综合');
  if (!track) return null;
  const examYear = Number(profile.examYear) || null;
  // 本省选考要求名单只在两种情况下要用：专业组省份（推断组里的专业），或今年投档表有的行没写选考要求。
  const data = await loadAdmissions(db, P);
  const needIndex = cfg.unit === '院校专业组' || data.rows.some(row => Number(row.year) === cfg.dataYear && reqMaskOf(row.req) === undefined);
  const index = needIndex ? await requirementIndex(db, P, examYear) : { byInst: new Map(), sources: [] };
  // prepare 只和省份、科类、届别有关，和孩子填的内容无关：同一份投档数据算过就复用（山东一次要两三秒）。
  const prepKey = P + '|' + track + '|' + examYear;
  let prep = prepCache.get(prepKey);
  if (!prep || prep.rows !== data.rows || prep.index !== index) {
    prep = { ...prepare(data.rows, cfg, P, track, index), rows: data.rows, index };
    prepCache.set(prepKey, prep);
    while (prepCache.size > 16) prepCache.delete(prepCache.keys().next().value);
  }
  const { programs, regularMedian, regularCount, source, prevSource, isGroup } = prep;
  if (!programs.length) return null;
  const U = unitWord(cfg);
  const trackText = track === '综合' ? '' : `${track}类`;
  const unknowns = [];

  // ---- 位次 ----
  let rank = adm.rank, rankInfo = null;
  const converted = adm.score ? rankFromScore(P, cfg.dataYear, track, adm.score) : null;
  if (!rank && converted && !converted.below) { rank = converted.rank; rankInfo = converted; }
  if (!rank && adm.score && converted?.below) unknowns.push(`${adm.score} 分低于${cfg.name}${cfg.dataYear}年${trackText}一分一段表的最低分 ${converted.table.bottom} 分，没法换算位次（这一批次的投档线一般在这之上）。`);
  else if (!rank && adm.score && cfg.noScoreTable) unknowns.push(`${cfg.noScoreTable}，只填分数没法换算位次；请填写高考成绩通知上的位次。`);
  else if (!rank && adm.score && !converted) unknowns.push(`${adm.score} 分不在${cfg.name}${cfg.dataYear}年${trackText}一分一段表的范围里，没法换算位次。`);
  if (!rank) unknowns.push('没有可用的位次，不能按往年投档位次分档。');
  if (adm.rankKind === 'mock') unknowns.push(adm.rank ? '填的是模考位次：模考人数、难度和高考不同，分档只能粗略参考，出分后要用真实位次重新生成。' : `填的是模考分数，按${cfg.dataYear}年高考一分一段表折算位次，模考难度和高考不同，误差可能很大；出分后用真实位次重新生成。`);
  if (!adm.subjects.length) unknowns.push('没有填全三门选考科目，不能按选考要求筛选。');

  // ---- 方向 ----
  const childPicks = adm.directions.child, parentPicks = adm.directions.parent;
  const picked = [...new Set([...childPicks, ...parentPicks])];
  const focus = Object.fromEntries(picked.map(id => {
    const sides = [childPicks.includes(id) ? adm.directions.childFocus[id] || null : undefined, parentPicks.includes(id) ? adm.directions.parentFocus[id] || null : undefined].filter(side => side !== undefined);
    const all = DIRECTION_BY_ID[id].classes;
    const union = sides.some(side => side === null) ? null : all.filter(cls => sides.some(side => side.includes(cls)));
    return [id, union && union.length < all.length ? union : null];
  }));
  const childMask = adm.subjects.reduce((mask, s) => mask | (BIT[s] || 0), 0);
  // 专业组只用孩子选科能报的专业判断方向（选考要求不明的专业也算上）。
  const candOk = c => !adm.subjects.length || c.mask === null || c.mask === undefined || canApply(c.mask, childMask);
  const candDirs = p => p.cands.filter(candOk);
  // 专业组省份如果大多数学校在本省选考要求里找不到专业名单，就没法按方向筛（北京等），整体不按方向筛并写明。
  const knownShare = isGroup ? programs.filter(p => p.cands.length).length / programs.length : 1;
  const dirFilter = knownShare >= 0.5;
  const dirSize = programs.reduce((map, p) => { for (const dir of new Set(candDirs(p).map(c => c.dir).filter(Boolean))) map.set(dir, (map.get(dir) || 0) + 1); return map; }, new Map());
  const scored = scoreDirections({ traits: adm.traits, subjectFit: {}, pool: [] });
  const systemPicks = dirFilter && Object.keys(adm.traits).length ? scored.filter(item => item.fit !== null && !picked.includes(item.id)).sort((a, b) => b.fit - a.fit || (dirSize.get(b.id) || 0) - (dirSize.get(a.id) || 0)).slice(0, picked.length >= 5 ? 1 : 2).map(item => item.id) : [];
  const shownDirs = dirFilter ? [...picked, ...systemPicks] : [];
  const candIn = (c, id) => c.dir === id && (!focus[id] || focus[id].includes(c.cls));
  const matchDirs = p => candDirs(p).filter(c => shownDirs.some(id => candIn(c, id)));
  const inDirs = p => !shownDirs.length || matchDirs(p).length > 0;
  const dirPriority = p => Math.min(3, ...matchDirs(p).map(c => childPicks.includes(c.dir) ? 0 : parentPicks.includes(c.dir) ? 1 : systemPicks.includes(c.dir) ? 2 : 3));
  if (!dirFilter && picked.length) unknowns.push(`${cfg.name}的投档表只到“院校专业组”，${index.byInst.size ? "本省选考要求名单里又对不上大多数学校的专业" : "本省的选考要求名单还没有接入"}，没法知道每个专业组里有哪些专业，所以三档没有按选的方向筛选；方向要在招生计划里逐组核对。`);

  // ---- 能报的范围 ----
  // 选考要求：投档表或本省选考要求里有的，按孩子的三门科目判断；专业组还要求这所学校至少有一个孩子能报的专业（学校在名单里时）。
  const subjectsOk = p => {
    if (!adm.subjects.length) return true;
    if (p.reqMask !== null && !canApply(p.reqMask, childMask)) return false;
    if (isGroup && p.known && p.cands.length && !p.cands.some(candOk)) return false;
    return true;
  };
  const genderOk = p => !(adm.gender === 'female' && p.tags.includes('male')) && !(adm.gender === 'male' && p.tags.includes('female'));
  const regionOk = p => adm.region !== 'home' || p.info?.province === cfg.name;
  const eligible = programs.filter(p => subjectsOk(p) && genderOk(p));
  const pool = eligible.filter(regionOk);
  const special = p => p.tags.includes('gaoxiao') || p.tags.includes('difang');
  const budgetOk = p => adm.budget === 'flexible' || (!p.tags.includes('coop') && (adm.budget === 'normal' || !p.tags.includes('private')));
  const regular = p => !special(p) && budgetOk(p);
  const R = rank;
  const ratio = p => p.rank / R;

  const itemOf = p => {
    const matched = shownDirs.length ? matchDirs(p) : candDirs(p);
    const first = matched.find(c => c.dir) || null;
    return {
      inst: p.inst, ic: p.ic, prog: p.prog, pc: p.pc, req: p.reqText, dir: first?.dir || null, dirName: first?.dir ? DIRECTION_BY_ID[first.dir].name : null, cls: first?.cls || null,
      // 投档表没写专业组的再选科目要求（广东）时，对出来的是全校的专业，不列，免得误导。
      maybe: isGroup && p.reqMask !== null && matched.length ? [...new Set(matched.map(c => c.name))].slice(0, 4) : undefined, maybeTotal: isGroup && p.reqMask !== null && matched.length ? new Set(matched.map(c => c.name)).size : undefined,
      rank: p.rank, rankFrom: p.rankFrom, minScore: p.minScore, prevRank: p.prevRank, prevScore: p.prevScore, prevPlan: p.prevPlan, ratio: Math.round(p.rank / R * 100) / 100,
      change: p.prevRank ? Math.round((p.rank - p.prevRank) / p.prevRank * 100) : null,
      tags: p.tags.filter(tag => tag !== 'male' && tag !== 'female'), syl: p.syl,
      province: p.info?.province || null, city: p.info?.city || null, private: p.tags.includes('private'),
      instMedian: regularMedian.get(p.ic) ?? null,
      source: p.source,
    };
  };

  const bands = BANDS.map(band => {
    const all = R ? pool.filter(p => regular(p) && inDirs(p) && ratio(p) >= band.min && ratio(p) < band.max) : [];
    all.sort((a, b) => dirPriority(a) - dirPriority(b) || (b.syl - a.syl) || a.rank - b.rank);
    const perInst = new Map(), shown = [];
    for (const p of all) { const n = perInst.get(p.ic) || 0; if (n >= 2) continue; perInst.set(p.ic, n + 1); shown.push(p); if (shown.length >= band.limit) break; }
    return { id: band.id, name: band.name, explain: band.explain, total: all.length, institutions: new Set(all.map(p => p.ic)).size, items: shown.map(itemOf) };
  });
  const dirRows = shownDirs.map(id => {
    const rows = R ? pool.filter(p => regular(p) && candDirs(p).some(c => candIn(c, id))) : [];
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
      items: onePerInst(specialRows, 8).map(itemOf) });
    // 2. 进门专业（组）：学校多数专业（组）的往年位次比孩子靠前不少，但有的往年位次在孩子附近。
    const doorRows = sortItems(pool.filter(p => regular(p) && clear(p) && reachable(p) && (regularCount.get(p.ic) || 0) >= (isGroup ? 3 : 4) && (regularMedian.get(p.ic) || Infinity) < R * 0.8));
    if (doorRows.length) hidden.push({ type: 'door', title: `同一所学校里往年位次较低的${U}`, total: new Set(doorRows.map(p => p.ic)).size,
      condition: `这些学校多数${U}往年要求更高，下面这个${U}往年位次在孩子附近。要看孩子愿不愿意读其中的专业、能不能接受转专业政策的限制（以学校招生章程和转专业办法为准）。`,
      items: onePerInst(doorRows, 8).map(itemOf) });
    // 3. 不在省会城市的“双一流”建设高校。
    const cityRows = sortItems(pool.filter(p => regular(p) && clear(p) && reachable(p) && p.syl && p.info?.city && !CAPITALS.has(p.info.city)));
    if (cityRows.length) hidden.push({ type: 'city', title: '不在省会城市的“双一流”建设高校', total: new Set(cityRows.map(p => p.ic)).size,
      condition: '名单只说明学校在第二轮“双一流”建设高校里，不代表具体专业的水平；城市离家远近、生活成本要一起考虑。',
      items: onePerInst(cityRows, 8).map(itemOf) });
    // 4. 中外合作办学：学费通常更高。预算紧时只告诉数量。
    const coopRows = sortItems(pool.filter(p => p.tags.includes('coop') && !special(p) && reachable(p) && (regularMedian.get(p.ic) || Infinity) < R * 0.95));
    if (coopRows.length) hidden.push({ type: 'coop', title: `中外合作办学${U}`, total: coopRows.length,
      condition: adm.budget === 'flexible' ? '学费一般明显高于普通专业，部分项目要求一定的外语成绩或有出国阶段，具体收费和要求以招生计划、招生章程为准。' : '你选的预算不看中外合作，这里只告诉数量，不列具体院校。',
      items: adm.budget === 'flexible' ? onePerInst(coopRows, 6).map(itemOf) : [] });
    // 5. 两年位次变化大：单看一年容易误判。
    if (cfg.prevYear) {
      const swingRows = pool.filter(p => regular(p) && clear(p) && inDirs(p) && p.prevRank && ratio(p) >= 0.7 && ratio(p) < 1.6 && Math.abs(p.rank - p.prevRank) / Math.min(p.rank, p.prevRank) > 0.3)
        .sort((a, b) => Math.abs(b.rank - b.prevRank) / Math.min(b.rank, b.prevRank) - Math.abs(a.rank - a.prevRank) / Math.min(a.rank, a.prevRank));
      if (swingRows.length) hidden.push({ type: 'swing', title: `${cfg.prevYear}年和${cfg.dataYear}年位次相差很大的${U}`, total: swingRows.length,
        condition: `两年最低位次相差三成以上。只说明往年波动大，不能推断今年会升还是会降；填报时要留出余地，不要只按其中一年判断。${isGroup ? '专业组按院校代号、专业组代号和再选科目要求对照，组里的专业每年可能调整。' : ''}`,
        items: onePerInst(swingRows, 8).map(itemOf) });
    }
    // 6. 只有一年数据的专业（上一年表里没有同名专业）。专业组每年重新组合，不列这一类。
    if (cfg.prevYear && !isGroup) {
      const newRows = pool.filter(p => regular(p) && clear(p) && inDirs(p) && !p.prevRank && ratio(p) >= 0.8 && ratio(p) < 1.6);
      if (newRows.length) hidden.push({ type: 'new', title: `${cfg.prevYear}年表里没有的专业`, total: newRows.length,
        condition: `${cfg.prevYear}年投档表里找不到同名专业（新开、改名或换了招生方式）。只有一年数据，参考价值更低，也可能报的人少。`,
        items: onePerInst(sortItems(newRows), 5).map(itemOf) });
    }
    // 7. 师范类（孩子愿意当老师时）。
    if (adm.paths.includes('teacher')) {
      const teacherRows = sortItems(pool.filter(p => regular(p) && reachable(p) && (p.tags.includes('teacher') || (isGroup && candDirs(p).some(c => /师范/.test(c.name))))));
      hidden.push({ type: 'teacher', title: `师范类${U}`, total: teacherRows.length,
        condition: `下面是这一批次里的师范类${isGroup ? '专业所在的专业组（按本省选考要求名单里专业名带“师范”判断）' : '专业'}。部属师范大学公费师范生在提前批录取，毕业后要按协议到中小学任教，具体计划和履约要求以当年公告为准，本报告没有提前批的往年位次。`,
        items: onePerInst(teacherRows, 6).map(itemOf) });
    }
  }
  // 8. 定向培养军士：按体检资格线对照分数（只有填了分数、接入了本省资格线才对照）。
  let junshi = null;
  const jl = JUNSHI_LINES[P];
  if (adm.paths.includes('military') && jl) {
    const lines = adm.gender ? { [adm.gender === 'male' ? '男' : '女']: jl.lines[adm.gender === 'male' ? '男' : '女'] } : jl.lines;
    junshi = { year: jl.year, lines, score: adm.score, over: adm.score ? Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, adm.score >= v])) : null, source: jl.source };
  } else if (adm.paths.includes('military')) unknowns.push(`${cfg.name}的定向培养军士资格线还没有接入本报告，请看本省考试院公告；军队院校在提前批录取，本报告没有提前批的往年位次。`);

  // ---- 家长和孩子选的方向 ----
  const differences = childPicks.length && parentPicks.length ? {
    both: childPicks.filter(id => parentPicks.includes(id)).map(id => DIRECTION_BY_ID[id].name),
    childOnly: childPicks.filter(id => !parentPicks.includes(id)).map(id => DIRECTION_BY_ID[id].name),
    parentOnly: parentPicks.filter(id => !childPicks.includes(id)).map(id => DIRECTION_BY_ID[id].name),
  } : null;

  // ---- 用到的一分一段表 ----
  const tables = [];
  const useTable = (year, why) => { const t = scoreTable(P, year, track); if (t && !tables.some(item => item.year === year)) tables.push({ year, why, table: t }); };
  if (rankInfo) useTable(cfg.dataYear, 'child');
  if (prep.fromScore) useTable(cfg.dataYear, 'rows');
  if (prep.prevFromScore) useTable(cfg.prevYear, 'rows');
  const scoreNote = prep.fromScore ? `${cfg.name}投档表只公布最低分，最低位次是按同一年${trackText}一分一段表折算的（该分数的累计人数）。` : '';
  const reqList = `${cfg.name}公布的${examYear || ''}${examYear ? '届' : ''}选考科目要求名单`;
  const groupNote = !isGroup ? '' : !index.byInst.size
    ? `${cfg.name}按“院校专业组”投档，表里列的是专业组。${cfg.name}的选考科目要求名单还没有接入，所以不列组里可能有哪些专业，也没法按方向筛；能不能报按投档表写的专业组选考要求判断。`
    : programs.some(p => p.reqMask !== null)
    ? `${cfg.name}按“院校专业组”投档，表里列的是专业组；“可能包含”的专业来自${reqList}，按学校和专业组的选考要求对出来，实际组成以当年招生计划为准。`
    : `${cfg.name}按“院校专业组”投档，表里列的是专业组。${cfg.name}的投档表没有写专业组的再选科目要求，所以不列组里可能有哪些专业；只按${reqList}排除了“这所学校没有孩子能报的专业”的情况，三档里仍可能有孩子选科报不了的专业组，填报前逐组核对。`;

  const analysis = {
    kind: 'admission', version: ADMISSION_VERSION, province: P, provinceName: cfg.name, dataYear: cfg.dataYear, prevYear: cfg.prevYear, batch: cfg.batch, unit: cfg.unit, unitWord: U, volunteers: cfg.volunteers || null, track: track === '综合' ? null : track,
    rank: R ? { value: R, from: adm.rank ? 'rank' : 'score', score: adm.score, kind: adm.rankKind, atMost: Boolean(rankInfo?.atMost), table: rankInfo ? { year: cfg.dataYear, title: rankInfo.table.source.title, url: rankInfo.table.source.url, row: rankInfo.row, where: rowWhere(rankInfo.table, rankInfo.row) } : null } : null,
    subjects: adm.subjects, gender: adm.gender, budget: adm.budget, budgetText: BUDGETS[adm.budget], special: adm.special, paths: adm.paths, region: adm.region, regionText: homeText(cfg),
    totals: { programs: programs.length, eligible: eligible.length, pool: pool.length, inDirs: R ? pool.filter(p => regular(p) && inDirs(p)).length : 0, unranked: prep.unranked.now },
    dirFilter, directions: dirRows, differences, bands, hidden, junshi,
    method: `按${cfg.name}${cfg.dataYear}年${cfg.batch}${trackText ? '（' + trackText + '）' : ''}投档表的最低位次分档（往年最低位次 ÷ 孩子位次）：可以冲一冲 0.80–0.95、比较稳 0.95–1.15、保底参考 1.15–1.60。${scoreNote}先按三门选考科目筛掉报不了的${U}${adm.region === 'home' ? '，' + homeText(cfg) : ''}，${shownDirs.length ? '再只看选定的方向，' : ''}${BUDGETS[adm.budget]}；同一档里孩子选的方向排前面，同一所学校每档最多列两个。${cfg.prevYear ? `${cfg.prevYear}年同一${U}的位次一起列出作对照。` : `${cfg.name}只接入了${cfg.dataYear}年一年的投档表，没有上一年对照。`}${groupNote}${!isGroup ? '标“同名多代号”的：同一所学校同一年有几个同名专业、代号不同，官方投档表没有写明区别（可能是专项计划、校区或合作培养），填报前要在招生计划里核对。' : ''}${programs.some(p => p.tags.includes('req')) ? '标“选考要求待核对”的：在本省公布的选考要求名单里没对上这个专业，没有按科目筛掉，填报前要核对。' : ''}这是透明的试用规则，不是录取概率，也不预测今年位次。`,
    sources: [source && { publisher: source.publisher, title: source.title, url: source.url, published: source.published }, prevSource && { publisher: prevSource.publisher, title: prevSource.title, url: prevSource.url, published: prevSource.published },
      ...tables.map(({ table }) => ({ publisher: table.source.publisher, title: table.source.title, url: table.source.url, published: table.source.published })),
      ...(index.sources.length && (isGroup || programs.some(p => p.reqFrom === 'requirements')) ? index.sources.slice(0, 2).map(src => ({ publisher: src.publisher, title: src.title, url: src.url, published: '' })) : []),
      { publisher: INSTITUTIONS.source.publisher, title: INSTITUTIONS.source.title, url: INSTITUTIONS.source.url, published: INSTITUTIONS.source.published },
      junshi && { publisher: junshi.source.publisher, title: junshi.source.title, url: junshi.source.url, published: junshi.source.published }].filter(Boolean),
  };

  // ---- 交给 AI 的事实与推导 ----
  const facts = [];
  if (source) facts.push({ id: 'F_DATA_ADM', claim: `${source.publisher}《${source.title}》：本报告用其中 ${programs.length} 条“${cfg.unit}”的最低投档${prep.fromScore ? '分（按一分一段表折算成位次）' : '位次'}分档（逐条可在原表查到）。`, source: { url: source.url, publisher: source.publisher, locator: '全表统计（按院校、' + U + '逐条比较）', snapshot: '', checkedAt: '', status: 'human_verified' } });
  if (prevSource) facts.push({ id: 'F_DATA_ADM_PREV', claim: `${prevSource.publisher}《${prevSource.title}》：用作同一${U}上一年位次的对照。`, source: { url: prevSource.url, publisher: prevSource.publisher, locator: `全表按院校、${U}对照`, snapshot: '', checkedAt: '', status: 'human_verified' } });
  if (rankInfo) facts.push({ id: 'F_DATA_RANK', claim: `${rankInfo.table.source.publisher}《${rankInfo.table.source.title}》：${trackText || '全体'}考生 ${rankInfo.atMost ? rankInfo.table.top + ' 分及以上' : adm.score + ' 分及以上'}累计 ${rankInfo.rank} 人。`, source: { url: rankInfo.table.source.url, publisher: rankInfo.table.source.publisher, locator: `${rowWhere(rankInfo.table, rankInfo.row)}累计人数`, snapshot: '', checkedAt: '', status: 'machine_checked' } });
  const rowTables = tables.filter(item => item.why === 'rows');
  if (rowTables.length) facts.push({ id: 'F_DATA_RANK_ROWS', claim: rowTables.map(({ year, table }) => `${table.source.publisher}《${table.source.title}》（${year}年）`).join('；') + `：用来把投档最低分折算成位次。`, source: { url: rowTables[0].table.source.url, publisher: rowTables[0].table.source.publisher, locator: '按分数查累计人数', snapshot: '', checkedAt: '', status: 'machine_checked' } });
  if (isGroup && index.sources.length) facts.push({ id: 'F_DATA_REQ', claim: `${index.sources[0].publisher}《${index.sources[0].title}》：用来列出每个专业组可能包含的专业，以及判断孩子的选科能不能报。`, source: { url: index.sources[0].url, publisher: index.sources[0].publisher, locator: '按学校和专业名逐条对照', snapshot: '', checkedAt: '', status: 'machine_checked' } });
  facts.push({ id: 'F_DATA_INST', claim: `${INSTITUTIONS.source.publisher}《${INSTITUTIONS.source.title}》：用来标注学校所在地和是否民办。`, source: { url: INSTITUTIONS.source.url, publisher: INSTITUTIONS.source.publisher, locator: '名单中对应学校的“所在地”“备注”栏', snapshot: '', checkedAt: '', status: 'machine_checked' } });
  const usesSyl = hidden.some(group => group.type === 'city') || bands.some(band => band.items.some(item => item.syl));
  if (usesSyl) facts.push({ id: 'F_SYL', claim: `${SYL_SOURCE.publisher}《${SYL_SOURCE.title}》：共 147 所建设高校。`, source: { url: SYL_SOURCE.url, publisher: SYL_SOURCE.publisher, locator: '附件1 PDF（按学校代码排序）', snapshot: 'SYL-2022', checkedAt: SYL_SOURCE.checkedAt, status: 'machine_checked' } });
  if (junshi) facts.push({ id: 'F_DATA_JUNSHI', claim: `${junshi.source.publisher}《${junshi.source.title}》：男 ${jl.lines['男']} 分、女 ${jl.lines['女']} 分。`, source: { url: junshi.source.url, publisher: junshi.source.publisher, locator: '原表“性别”“分数线”两列', snapshot: '', checkedAt: '', status: 'machine_checked' } });

  const notes = admissionNotes(adm, cfg);
  const pAdm = notes.admissionSummary ? ['P_ADM'] : [], pBudget = notes.budgetSummary ? ['P_BUDGET'] : [];
  const sel = selectionNotes({ ...adm, mode: '33', exams: [], liking: {}, gates: [] });
  const pTraits = sel.traitSummary ? ['P_TRAITS'] : [], pDirs = sel.directionSummary ? ['P_DIRS'] : [], pValues = sel.valueSummary ? ['P_VALUES'] : [], pChild = sel.childSummary ? ['P_CHILD'] : [];
  const base = source ? ['F_DATA_ADM', ...(rowTables.length ? ['F_DATA_RANK_ROWS'] : []), ...(isGroup && index.sources.length ? ['F_DATA_REQ'] : [])] : [];
  const where = item => [item.city || item.province, item.private ? '民办' : '', item.syl ? '“双一流”建设高校' : ''].filter(Boolean).join('，');
  // 每条推导最多 1200 字（ai-report.mjs 校验）：先去掉“可能包含”的专业，再少列几行，直到放得下。
  const STATEMENT_LIMIT = 1150;
  const fit = (build, most) => {
    for (const maybe of [true, false]) for (let n = most; n >= 1; n--) { const text = build(n, maybe); if (text.length <= STATEMENT_LIMIT) return text; }
    return build(1, false).slice(0, STATEMENT_LIMIT);
  };
  const line = (item, maybe = true) => `${item.inst}·${item.prog}${maybe && item.maybe?.length ? `（可能包含${item.maybe.join('、')}${item.maybeTotal > item.maybe.length ? '等' : ''}）` : ''}（${cfg.dataYear}年最低位次 ${item.rank}${item.rankFrom === 'score' ? `，最低分 ${item.minScore}` : ''}${item.prevRank ? `，${cfg.prevYear}年 ${item.prevRank}` : ''}${where(item) ? '；' + where(item) : ''}${item.tags.length ? '；' + item.tags.filter(tag => TAG_NAMES[tag]).map(tag => TAG_NAMES[tag]).join('、') : ''}）`;
  const derivations = [];
  if (R) derivations.push({ id: 'D_RANK', statement: adm.rank ? `孩子的位次按家长填写为 ${R}（${adm.rankKind === 'gaokao' ? '高考位次' : '模考位次，只能粗略参考'}）。` : `${adm.score} 分按${cfg.name}${cfg.dataYear}年${trackText}一分一段表换算，位次约 ${rankInfo.atMost ? '前 ' + R + ' 名以内' : R}${adm.rankKind === 'mock' ? '（模考分数折算，误差可能很大）' : ''}。`, basedOn: [...(rankInfo ? ['F_DATA_RANK'] : []), ...pAdm] });
  if (R && base.length) {
    derivations.push({ id: 'D_BANDS', statement: fit((n, maybe) => `${cfg.name}${cfg.dataYear}年${cfg.batch}${trackText ? trackText : ''}共 ${programs.length} 个“${cfg.unit}”，按三门选考科目能报 ${eligible.length} 个${adm.region === 'home' ? `，其中本省学校 ${pool.length} 个` : ''}${shownDirs.length ? `，属于选定方向的 ${analysis.totals.inDirs} 个` : ''}。分档：${bands.map(band => `${band.name} ${band.total} 个（${band.institutions} 所学校）`).join('、')}。排在前面的：${bands.map(band => `${band.name}——${band.items.slice(0, n).map(item => line(item, maybe)).join('；') || '没有'}`).join('。')}。`, 4), basedOn: [...base, ...(prevSource ? ['F_DATA_ADM_PREV'] : []), 'F_DATA_INST', ...pAdm, ...pBudget, ...pDirs] });
    derivations.push({ id: 'D_RULES', statement: ('分档规则和数据口径：' + analysis.method).slice(0, STATEMENT_LIMIT), basedOn: [...base, ...pAdm, ...pBudget] });
    if (dirRows.length) derivations.push({ id: 'D_DIRS', statement: `各方向在三档里的${U}数：${dirRows.map(d => `${d.name}${d.focus ? `（只看${d.focus.join('、')}）` : ''}（${[d.child && '孩子选的', d.parent && '家长选的', d.system && '按兴趣自评补充'].filter(Boolean).join('、')}）：冲 ${d.reach}、稳 ${d.match}、保 ${d.safe}`).join('；')}。`, basedOn: [...base, ...pDirs, ...pTraits] });
    hidden.forEach((group, index) => {
      const basedOn = [...base, ...(group.type === 'swing' || group.type === 'new' ? (prevSource ? ['F_DATA_ADM_PREV'] : []) : []), ...(group.type === 'city' ? ['F_DATA_INST', ...(usesSyl ? ['F_SYL'] : [])] : []), ...(group.type === 'coop' || group.type === 'special' ? pBudget : [])];
      derivations.push({ id: `D_PATH${index + 1}`, statement: fit((n, maybe) => `${group.title}：共 ${group.total} ${group.type === 'door' || group.type === 'city' ? '所学校' : '个' + U}。${group.items.length ? '例如：' + group.items.slice(0, n).map(item => line(item, maybe) + (item.instMedian && (group.type === 'special' || group.type === 'door' || group.type === 'coop') ? `，该校普通${U}往年最低位次中位数 ${item.instMedian}` : '')).join('；') + '。' : ''}${group.condition}`, 5), basedOn });
    });
  }
  if (junshi) derivations.push({ id: 'D_JUNSHI', statement: `定向培养军士：${cfg.name}${junshi.year}年体检资格线${Object.entries(junshi.lines).map(([k, v]) => `${k}生 ${v} 分`).join('、')}${junshi.score ? `；孩子 ${junshi.score} 分${Object.entries(junshi.over).map(([k, ok]) => `${ok ? '达到' : '没达到'}${k}生线`).join('、')}（${adm.rankKind === 'gaokao' ? '' : '模考分数，'}今年的线会重新公布）` : ''}。还要参加体检和政治考核，院校、专业和服役要求以当年招生计划为准。`, basedOn: ['F_DATA_JUNSHI', ...pAdm] });
  if (differences && pDirs.length) derivations.push({ id: 'D_DIFF', statement: `家长和孩子选的方向：${[differences.both.length && '两边都选了' + differences.both.join('、'), differences.childOnly.length && '只有孩子选的：' + differences.childOnly.join('、'), differences.parentOnly.length && '只有家长选的：' + differences.parentOnly.join('、')].filter(Boolean).join('；')}。`, basedOn: [...pDirs, ...pTraits] });
  if (adm.paths.includes('police')) unknowns.push('公安、司法类院校在提前批录取，要先参加面试、体检、体能测评和政治考察；本报告没有提前批的往年位次，请看当年资格线公告。');
  if (prep.unranked.now) unknowns.push(`${cfg.dataYear}年投档表里有 ${prep.unranked.now} 条的最低分低于一分一段表的最低分，没法折算位次，没有参与分档。`);
  if (isGroup && P === 'GD') unknowns.push('广东投档表没有写专业组的再选科目要求：三档里的专业组要逐个在招生计划里核对孩子的选科能不能报。');
  unknowns.push(`本报告只用了${cfg.batch}的投档表；提前批、特殊类型批的往年位次不在分档里。`);
  unknowns.push('学费、住宿费没有逐条入库：中外合作、民办只标出类别，具体收费以当年招生计划为准。');
  unknowns.push('体检限制（如色觉）和单科成绩要求没有逐条核对，填报前要看目标院校的招生章程。');
  return { analysis, facts, derivations, unknowns, notes: { ...sel, ...notes } };
}

// 家长填写的成绩、科目、预算和可接受的路径整理成短文本，作为 P_ 证据交给 AI。
export function admissionNotes(adm, cfg = null) {
  return {
    admissionSummary: [adm.score && `${adm.rankKind === 'gaokao' ? '高考' : '模考'}分数 ${adm.score}`, adm.rank && `${adm.rankKind === 'gaokao' ? '高考' : '模考'}位次 ${adm.rank}`, adm.subjects.length && '选考科目：' + adm.subjects.join('、'), adm.gender && (adm.gender === 'male' ? '男生' : '女生')].filter(Boolean).join('；'),
    budgetSummary: [BUDGETS[adm.budget] && '学费预算：' + BUDGETS[adm.budget], '专项计划资格：' + SPECIAL[adm.special], adm.paths.length && '愿意考虑：' + adm.paths.map(key => PATHS[key]).join('、'), adm.region === 'home' ? (cfg ? homeText(cfg) : '只看本省的学校') : '省内外都可以'].filter(Boolean).join('；'),
  };
}
export const ADMISSION_LABELS = { BUDGETS, PATHS, SPECIAL };
// selfcheck 用：方向、兴趣常量和高一一致。
export const sharedConstants = () => ({ directions: DIRECTIONS.length, traits: Object.keys(TRAITS).length, values: Object.keys(VALUES).length, maxDirections: MAX_DIRECTIONS });
