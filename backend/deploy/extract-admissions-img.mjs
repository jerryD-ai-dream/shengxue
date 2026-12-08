/**
 * 图片版官方投档表（公告正文是一串长图）→ 历史投档记录 + 多读法比对结果。目前用于安徽。
 *
 * 用法：node --experimental-sqlite deploy/extract-admissions-img.mjs <规则名> <SOURCES.json> <输出records.json> <输出dualcheck.json> <图1> [<图2> ...]
 *   图按官网公告里的顺序给（物理、历史两科都给全）。每张图旁边要有识别结果（坐标对应清理后的图）：
 *     powershell -File deploy/ocr-clean-image.ps1 <图> <清理后.png> -Scale 2      （去掉浅蓝色斜水印和表格线，放大）
 *     powershell -File deploy/ocr-table.ps1 <清理后.png> <图名>.ocr-zh.json -Lang zh-Hans-CN
 *     powershell -File deploy/ocr-table.ps1 <清理后.png> <图名>.ocr-en.json -Lang en-US
 *   可选第三份：-Scale 3 清理后再做中文识别，存为 <图名>.ocr-zh3.json（只用来给专业组代号、选考要求、院校名称投票）。
 *
 * 安徽的表：院校代号 | 院校名称 | 科类 | 院校专业组（如“001专业组(化学)(中外合作办学)”）| 投档人数 | 投档最低分 | 投档最低分名次。
 * 核对规则（任一条不满足就写进 issues，导入后不会被批量启用）：
 *   - 数字字段（院校代号、投档人数、投档最低分、名次）：中文、英文两个独立的识别模型读数相同才采用。
 *     院校代号两种读法不一致时，若其中一种等于上下相邻行两种读法都一致的代号，也采用（同一所学校连着几行）。
 *   - 名次和分数互相印证：同一科类里分数更高的行，名次必须更靠前（小）；违反的行标出。
 *   - 院校代号符合全表从小到大的顺序；同一院校同一科类里专业组代号从小到大、不重复。
 *   - 专业组代号、选考要求只有中文读法：有第三份读法时两份必须相同；选考要求只能是“不限”或六门选考科目用“和”连接。
 *   - 院校名称：同一院校代号所有行的中文读法放在一起，按 OCR 固定认错的字改过后取多数，必须正好是教育部名单里的学校。
 */
import fs from 'node:fs';
import path from 'node:path';
import { rowsOf } from './score-tables.mjs';
import { institutionInfo } from '../server-api/admission-analysis.mjs';
import { INSTITUTIONS, SCORE_TABLES } from '../server-api/admission-refs.mjs';

const SUBJ = '(?:物理|化学|生物|思想政治|政治|历史|地理)';
const REQ_RE = new RegExp(`^(不限|${SUBJ}(?:和${SUBJ})*)$`);

/** 列位置用图宽的比例（每张图版式相同，宽 888 像素，清理后放大两倍）。 */
const ah = year => ({
  province: 'AH', provinceName: '安徽', year, unit: '院校专业组', batch: '普通本科批',
  track: file => (/-wuli-/.test(file) ? { track: '物理类', short: 'wl' } : /-lishi-/.test(file) ? { track: '历史类', short: 'ls' } : null),
  cols: { code: [0.02, 0.079], name: [0.079, 0.322], kind: [0.322, 0.424], group: [0.424, 0.79], count: [0.79, 0.855], score: [0.855, 0.915], rank: [0.915, 1.0] },
  codeRe: /^\d{4}$/,
});
const PROFILES = { 'AH-2026': ah(2026) };

// Windows 中文 OCR 在这份表上固定认错的写法（左边认出来的，右边原件；对照原图核实过）。按顺序替换，长的在前。
const CONFUSIONS = [['子阝元', '学院'], ['阝完', '院'], ['阝元', '院'], ['子阝', '学'], ['由阝', '邮'], ['氵台', '治'], ['亻呆', '保'], ['取丑', '职业'], ['丑', '业'], ['联台', '联合'], ['台肥', '合肥'],
  ['齐齐咱尔', '齐齐哈尔'], ['咱尔', '哈尔滨'], ['，隹', '淮'], ['冫隹', '淮'], ['隹', '淮'], ['汊', '汉'], ['魯', '鲁'], ['雌坊', '潍坊'], ['宣徽', '安徽'], ['王林', '玉林'], ['宜看', '宜春'],
  ['民大学', '民族大学'], ['民学院', '民族学院'], ['民师范', '民族师范'], ['歃', '政'], ['她', '地'],
  ['长看', '长春'], ['复日', '复旦'], ['奉皇', '秦皇'],['巿', '市'], ['訁', '言'], ['財', '财'], ['人学', '大学'], ['料技', '科技'], ['月刂', '州'], ['冂', '门'], ['二亚', '三亚'], ['濰', '潍'], ['亻圭', '佳'], ['弓长', '张'], ['洎', '镇']];
const fixText = s => CONFUSIONS.reduce((t, [from, to]) => t.split(from).join(to), s);
const MOE_NAMES = Object.keys(INSTITUTIONS.list);
// 安徽省教育招生考试院发布的选科要求名单里带括注的院校名（分校区、办学地点；统一成全角括号）
const PAREN_NAMES = [...new Set(JSON.parse(fs.readFileSync(new URL('../source-data/requirements_AH_2027_bachelor.json', import.meta.url), 'utf8')).records
  .map(r => r.institution && r.institution.name).filter(n => n && /[(（]/.test(n)).map(n => n.replace(/\(/g, '（').replace(/\)/g, '）')))];
const editDistance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};
/**
 * 一个中文读法 → { name, how } 或 null：
 *   1) 连同括注（如“中国地质大学（北京）”）原样或按错字表改完，正好是名单里的学校（含分校区）；
 *   2) 去掉括注后同上，括注是“××校区／分校”时接回去（安徽给分校区单独的院校代号）；
 *   3) 名单里与它只差一个字（6 个字以上的名字差两个字）、且只有一所最接近的学校（OCR 常漏掉一个字，如“北方民大学”）。
 */
const nameMemo = new Map();
const fixName = raw => {
  if (nameMemo.has(raw)) return nameMemo.get(raw);
  const whole = raw.replace(/\(/g, '（').replace(/\)/g, '）').replace(/[^一-龥（）]/g, '');
  const base = whole.replace(/（.*$/, '');
  let out = null;
  for (const [cand, how] of [[whole, 'exact'], [fixText(whole), 'confusion']]) if (!out && /（[^（）]+）/.test(cand) && MOE_NAMES.includes(cand.match(/^[^（]+（[^）]+）/)[0])) out = { name: cand.match(/^[^（]+（[^）]+）/)[0] + cand.replace(/^[^（]+（[^）]+）/, ''), how };
  if (!out && base.length >= 3) {
    const fixed = fixText(base);
    if (institutionInfo(base)) out = { name: base, how: 'exact' };
    else if (institutionInfo(fixed)) out = { name: fixed, how: 'confusion' };
    // “安”常被认成“宣”，但“宣城”是真名：只有改完正好是名单里的学校才采用
    else if (fixed.includes('宣') && institutionInfo(fixed.split('宣').join('安'))) out = { name: fixed.split('宣').join('安'), how: 'confusion-exact' };
    else {
      const limit = fixed.length >= 6 ? 2 : 1;
      // 差两个字时只接受“漏字”（读法是名单名字去掉两个字），不接受改字：“成都杏管理学院”离“成都文理学院”也只差两个字
      const isSubseq = (s, n) => { let j = 0; for (const ch of n) if (ch === s[j]) j++; return j === s.length; };
      const scored = MOE_NAMES.filter(n => Math.abs(n.length - fixed.length) <= limit).map(n => [n, editDistance(fixed, n)]).filter(([n, d]) => d <= 1 || (d <= limit && isSubseq(fixed, n))).sort((a, b) => a[1] - b[1]);
      if (scored.length && (scored.length === 1 || scored[0][1] < scored[1][1])) out = { name: scored[0][0], how: `fuzzy${scored[0][1]}` };
    }
    // 有括注（分校区、办学地点，如“（宣城校区）”“（深圳）”“（北京）克拉玛依校区”）：括注连同后面的字必须正好是安徽选科要求名单
    // （同一考试院发布）里的院校名；只差一个字且只有一个候选时按名单改；否则不采用，绝不丢掉括注当成本部
    if (out && whole.includes('（')) {
      const want = out.name + fixText(whole.slice(whole.indexOf('（')));
      const near = PAREN_NAMES.filter(n => n.startsWith(`${out.name}（`) && editDistance(n, want) <= 1);
      if (PAREN_NAMES.includes(want)) out = { name: want, how: out.how };
      else if (near.length === 1) out = { name: near[0], how: `${out.how}+paren-fuzzy` };
      else out = null;
    }
  }
  // 最后必须能被报告用的院校查询认出来（含分校区写法）
  if (out && !institutionInfo(out.name)) out = null;
  nameMemo.set(raw, out);
  return out;
};
// 院校专业组：OCR 把“专业组”认成“专丑组”“鉬”等，括号认成“：”“〔”“》”，“治”认成“氵台”；先规整再拆。
// 原表两门要求写成“思想政治+地理”（2024 年起选考要求只有不提、一门、几门均须三种），改写成“思想政治和地理”。
const normGroup = text => text.replace(/[：:〔［\[《（]/g, '(').replace(/[〕］\]》）]/g, ')').replace(/专.?组|鉬/g, '专业组').replace(/\s+/g, '')
  .replace(/氵台/g, '治').replace(/歃/g, '政').replace(/她/g, '地').replace(/不眼/g, '不限').replace(/化子/g, '化学').replace(/[+＋]/g, '和');
const GROUP_NOTES = ['中外合作办学', '医学护理类', '马来西亚分校招生专业', '非西藏生源定向西藏就业', '艺术类专业', '农学', '地球科学与资源环境类'];
const parseGroup = text => {
  const m = normGroup(text).match(/^(\d{3})专业组\(([^()]+)\)(.*)$/);
  if (!m) return null;
  const notes = [...m[3].matchAll(/\(([^()]+)\)/g)].map(x => fixText(x[1]).split('台作').join('合作').split('环墳').join('环境'));
  return { code: m[1], req: m[2].replace(/生物学/g, '生物'), notes };
};

const [profileName, sourcesPath, outRecords, outCheck, ...files] = process.argv.slice(2);
const P = PROFILES[profileName];
if (!P || !outCheck || !files.length) { console.error('用法：extract-admissions-img.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <图> [...]'); process.exit(1); }
const sources = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
const readJson = f => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')) : null);
const notes = [], issues = {};

/** 一份读法的一张图 → 按行切好的字段（行用纵向中心 cy 表示）。 */
function readPage(page) {
  const W = page.width, colOf = w => { const cx = (w.x + w.w / 2) / W; return Object.keys(P.cols).find(k => cx >= P.cols[k][0] && cx < P.cols[k][1]); };
  return rowsOf(page).map(row => {
    const by = {};
    for (const w of row.words) { const c = colOf(w); if (c) (by[c] ||= []).push(w); }
    const text = c => (by[c] || []).sort((a, b) => a.x - b.x).map(w => w.t).join('');
    const num = c => { const t = text(c); return /^\d+$/.test(t) ? t : (t ? `?${t}` : ''); };
    return { cy: row.cy, code: num('code'), name: text('name'), kind: text('kind'), group: text('group'), count: num('count'), score: num('score'), rank: num('rank') };
  }).filter(r => /^\d+$/.test(r.score) || /^\d+$/.test(r.rank) || P.codeRe.test(r.code));
}

// 第一遍：每张图把几份读法按纵向位置对齐成表格行
const rows = [], structureProblems = [], rowsPerImage = {};
for (const file of files) {
  const name = path.basename(file), src = sources.find(s => s.file === name), tk = P.track(name);
  if (!src || !tk) throw new Error('SOURCES.json 里没有这个文件，或无法从文件名判断科类：' + name);
  const base = file.replace(/\.(jpg|png)$/i, '');
  const reads = { zh: readJson(base + '.ocr-zh.json'), en: readJson(base + '.ocr-en.json'), zh3: readJson(base + '.ocr-zh3.json'), en3: readJson(base + '.ocr-en3.json') };
  if (!reads.zh || !reads.en) throw new Error(`${name} 缺少识别结果 .ocr-zh.json / .ocr-en.json`);
  const per = Object.fromEntries(Object.entries(reads).filter(([, v]) => v).map(([k, v]) => [k, readPage(v[0])]));
  // zh3 的图更大：坐标按图高比例换算到 zh 的尺度
  for (const k of ['zh3', 'en3']) if (per[k]) { const ratio = reads.zh[0].height / reads[k][0].height; for (const r of per[k]) r.cy *= ratio; }
  const pitch = 32 * reads.zh[0].width / 1776; // 行距约 16 像素（原图），清理后放大两倍
  const centers = [];
  for (const r of [...per.zh, ...per.en].sort((a, b) => a.cy - b.cy)) { const c = centers.at(-1); if (c && r.cy - c.cy < pitch * 0.45) { c.cy = (c.cy * c.n + r.cy) / (c.n + 1); c.n++; } else centers.push({ cy: r.cy, n: 1 }); }
  // 表格结构：同一张图里相邻两行的间距必须约等于一个行距；差两个行距说明中间有一行哪份读法都没读到
  centers.forEach((c, i) => { if (i) { const gap = (c.cy - centers[i - 1].cy) / pitch; if (gap < 0.7 || gap > 1.35) structureProblems.push(`${name} 第${i}、${i + 1}行间距 ${gap.toFixed(2)} 个行距`); } });
  rowsPerImage[name] = centers.length;
  // 长图是在行与行之间切开的：除了每科第一张（有表头），首行中心离图顶约半个行距；除了每科最后一张，末行中心离图底约半个行距。否则接缝处可能丢了一行
  const sameTrack = files.filter(f => P.track(path.basename(f))?.short === tk.short), idx = sameTrack.indexOf(file);
  const topGap = centers[0].cy / pitch, bottomGap = (reads.zh[0].height - centers.at(-1).cy) / pitch;
  if (idx > 0 && (topGap < 0.3 || topGap > 0.8)) structureProblems.push(`${name} 首行离图顶 ${topGap.toFixed(2)} 个行距`);
  if (idx < sameTrack.length - 1 && (bottomGap < 0.3 || bottomGap > 0.8)) structureProblems.push(`${name} 末行离图底 ${bottomGap.toFixed(2)} 个行距`);
  centers.forEach((c, i) => {
    const pick = list => list && list.filter(r => Math.abs(r.cy - c.cy) < pitch * 0.45);
    const got = Object.fromEntries(Object.entries(per).map(([k, list]) => [k, pick(list)]));
    for (const [k, list] of Object.entries(got)) if (list.length > 1) notes.push(`${name} 第${i + 1}行 ${k} 读法有 ${list.length} 行落在一起`);
    rows.push({ file: name, src, ...tk, line: i + 1, zh: got.zh[0] || null, en: got.en[0] || null, zh3: got.zh3?.[0] || null, en3: got.en3?.[0] || null });
  });
}

// 第二遍：数字字段多份读法投票：至少两份相同、票数多于其他任何读数，且中文、英文读法里各有至少一份投给它（两个独立的识别模型）
const READS = ['zh', 'en', 'zh3', 'en3'];
const agree = (r, f) => {
  const votes = new Map();
  for (const k of READS) { const v = r[k]?.[f]; if (v && /^\d+$/.test(v)) { const e = votes.get(v) || { n: 0, langs: new Set() }; e.n++; e.langs.add(k.slice(0, 2)); votes.set(v, e); } }
  const list = [...votes].sort((a, b) => b[1].n - a[1].n);
  return list.length && list[0][1].n >= 2 && list[0][1].langs.size === 2 && (list.length === 1 || list[0][1].n > list[1][1].n) ? list[0][0] : null;
};
const readsOf = (r, f) => READS.map(k => r[k]?.[f] ?? '').join('／');
rows.forEach(r => { r.code = agree(r, 'code'); r.count = agree(r, 'count'); r.score = agree(r, 'score'); r.rank = agree(r, 'rank'); r.flags = []; });
rows.forEach((r, i) => {
  if (r.code) return;
  const opts = READS.map(k => r[k]?.code).filter(x => P.codeRe.test(x || ''));
  const near = [rows[i - 1], rows[i + 1]].filter(x => x && x.file === r.file && x.code).map(x => x.code);
  const hit = opts.find(o => near.includes(o));
  if (hit) { r.code = hit; r.codeHow = '相邻行'; }
});
for (const f of ['code', 'score', 'rank']) rows.forEach(r => { if (!r[f]) r.flags.push(`${{ code: '院校代号', score: '投档最低分', rank: '名次' }[f]}几份读法没有一致结果（中文／英文／中文2.4倍／英文2.4倍：${readsOf(r, f)}）`); });
// 投档人数不参与分档：读法没有一致结果时不写这一项（不影响整条记录），只在 notes 里计数
const countMissing = rows.filter(r => !r.count).length;

// 专业组、选考要求（中文读法；有第三份时必须相同）
rows.forEach(r => {
  // 两份中文读法都读得成规范格式时必须相同；只有一份读得成（另一份读不成格式）时采用它，靠后面的专业组顺序检查兜底
  const pa = r.zh && parseGroup(r.zh.group), pb = r.zh3 && parseGroup(r.zh3.group);
  const valid = g => (g && REQ_RE.test(g.req) ? g : null);
  const a = valid(pa) || valid(pb) || pa || pb;
  if (!a) { r.flags.push(`院校专业组读不出（“${r.zh?.group ?? ''}”／“${r.zh3?.group ?? ''}”）`); return; }
  if (valid(pa) && valid(pb) && (pa.code !== pb.code || pa.req !== pb.req || pa.notes.join() !== pb.notes.join())) r.flags.push(`院校专业组两份中文读法不同（“${r.zh.group}”／“${r.zh3.group}”）`);
  if (!REQ_RE.test(a.req)) r.flags.push(`选考要求“${a.req}”不是规范写法`);
  // 专业组括注（办学类型、专业范围）只接受改完错字后是下面这些完整写法的；读不准的（如“土建交类”）标出，不猜
  for (const n of a.notes) if (!GROUP_NOTES.includes(n)) r.flags.push(`专业组括注“${n}”读不准`);
  r.group = a;
});

// 院校名称：同一代号所有行的两份中文读法（2 倍、2.4 倍），改错字后只能认成同一所学校，且在教育部名单里。
// 只有一份读法认得出时，另一份的原文必须存在，且不能是“更长、把这个名字包含在内”的写法（那说明认得出的那份漏了字，可能是另一所学校）
const nameVotes = new Map();
const fuzzyUsed = new Map(), nameSeenBy = new Map(), nameRaw = new Map();
for (const r of rows) if (r.code) for (const [who, t] of [['zh', r.zh?.name], ['zh3', r.zh3?.name]]) {
  const hit = t && fixName(t);
  if (!hit) { if (t) (nameRaw.get(r.code) || nameRaw.set(r.code, []).get(r.code)).push([who, fixText(t.replace(/[^一-龥]/g, ''))]); continue; }
  const m = nameVotes.get(r.code) || new Map(); m.set(hit.name, (m.get(hit.name) || 0) + 1); nameVotes.set(r.code, m);
  nameSeenBy.set(r.code, (nameSeenBy.get(r.code) || new Set()).add(who));
  if (hit.how.startsWith('fuzzy')) fuzzyUsed.set(t, hit.name);
}
// 读法认出两所不同的学校时不取多数：2 倍中文读法会稳定漏掉小字（“浙江越秀外国语学院”读成另一所真实存在的“浙江外国语学院”，7 比 4）
const nameOf = code => { const list = [...(nameVotes.get(code) || [])]; if (list.length !== 1) return null;
  const name = list[0][0], seen = nameSeenBy.get(code);
  if (seen.size === 2) return name;
  const isSubseq = (s, n) => { let j = 0; for (const ch of n) if (ch === s[j]) j++; return j === s.length; };
  const other = (nameRaw.get(code) || []).filter(([who]) => !seen.has(who)).map(([, raw]) => raw);
  const flat = name.replace(/[（）]/g, '');
  return other.length && !other.some(raw => raw.length > flat.length && isSubseq(flat, raw)) ? name : null;
};
for (const [code, m] of nameVotes) if (m.size > 1) notes.push(`院校代号 ${code} 的名称读法 ${JSON.stringify([...m])}，不采用，这个代号的行都标出`);

// 顺序：院校代号全表升序（每科各自）；同一院校同一科类专业组代号升序
let rankTableOk = 0;
for (const short of ['wl', 'ls']) {
  const list = rows.filter(r => r.short === short);
  // 取最长不下降子序列，不在序列里的行标出（只看“前面最大值”的话，一个认错的大代号会把后面全部拖下水）
  const coded = list.filter(r => r.code);
  const tails = [], tailIdx = [], parent = new Array(coded.length).fill(-1);
  coded.forEach((r, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] <= r.code) lo = mid + 1; else hi = mid; }
    tails[lo] = r.code; tailIdx[lo] = i; parent[i] = lo ? tailIdx[lo - 1] : -1;
  });
  const inSeq = new Set();
  for (let i = tailIdx[tails.length - 1]; i >= 0 && tails.length; i = parent[i]) inSeq.add(coded[i]);
  list.forEach((r, i) => {
    if (!r.code) return;
    if (!inSeq.has(r)) r.flags.push(`院校代号 ${r.code} 不在全表升序的位置上`);
    const prev = list.slice(0, i).reverse().find(x => x.code === r.code && x.group);
    if (prev && r.group && r.group.code <= prev.group.code) r.flags.push(`专业组代号 ${r.group.code} 没有比同校上一行的 ${prev.group.code} 大`);
  });
  // 分数和名次互相印证：按分数从高到低，名次必须随之变大
  const ok = list.filter(r => r.score && r.rank).map(r => ({ r, s: Number(r.score), k: Number(r.rank) }));
  for (const x of ok) {
    const bad = ok.find(y => (y.s > x.s && y.k >= x.k) || (y.s < x.s && y.k <= x.k));
    if (bad) x.r.flags.push(`分数和名次对不上：${x.s} 分名次 ${x.k}，而 ${bad.s} 分名次 ${bad.k}`);
  }
  // 再对官方一分一段表（另一份原件，单独核对过）：最低分 s 的名次必须落在“s+1 分及以上累计人数”和“s 分及以上累计人数”之间
  const table = SCORE_TABLES[P.province]?.[P.year]?.[(list[0]?.track || '').replace(/类$/, '')];
  if (table) {
    const cum = new Map(table.rows.map(([score, c]) => [score, c]));
    for (const x of ok) {
      const hi = x.s >= table.top ? table.rows[0][1] : cum.get(x.s), lo = x.s >= table.top ? 0 : cum.get(x.s + 1);
      if (hi === undefined || lo === undefined) continue;
      if (x.k > lo && x.k <= hi) rankTableOk++;
      else x.r.flags.push(`名次和官方一分一段表对不上：${x.s} 分名次 ${x.k}，一分一段表里 ${x.s} 分的累计名次在 ${lo + 1}–${hi}`);
    }
  } else notes.push(`没有${P.provinceName}${P.year}年${list[0]?.track || ''}一分一段表，名次没有和它核对`);
}
notes.push(`分数和名次都读到的行里，${rankTableOk} 行的名次落在官方一分一段表该分数的累计名次区间内`);

// 输出
const records = [], seen = new Map();
for (const r of rows) {
  if (!r.code && !r.score && !r.rank) { notes.push(`${r.file} 第${r.line}行三个数字都没读到，跳过：${JSON.stringify(r.zh || r.en)}`); continue; }
  const inst = r.code && nameOf(r.code);
  if (!inst) r.flags.push(r.code && nameVotes.get(r.code)?.size === 1 ? `院校名称只有一份中文读法认出（${[...nameVotes.get(r.code).keys()][0]}），另一份读法没有印证` : r.code && (nameVotes.get(r.code)?.size || 0) > 1 ? `院校名称几份读法认出不同的学校（${[...nameVotes.get(r.code).keys()].join('／')}）` : `院校名称在教育部名单里对不上（读成“${r.zh?.name ?? ''}”）`);
  if (r.zh && !/^(物理|历史)科目组合$/.test(r.zh.kind.replace(/台$/, '合'))) { /* 科类列 OCR 常把“合”认成“台”，只作参考，不判错 */ }
  const g = r.group;
  let id = `AH-${P.year}-bk-${r.short}-${r.code || 'x' + r.line}-${g?.code || 'x'}`;
  if (seen.has(id)) { r.flags.push(`重复：与${seen.get(id)}的院校+专业组相同`); id += `-dup-${r.file.replace(/\.jpg$/, '')}-${r.line}`; } else seen.set(id, `${r.file}第${r.line}行`);
  if (r.flags.length) issues[id] = r.flags;
  const progName = g ? `${g.code}专业组(${g.req})${g.notes.map(n => `(${n})`).join('')}` : '';
  records.push({
    recordId: id,
    scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: P.batch, track: r.track, unit: P.unit },
    institution: { code: r.code || '', name: inst || (r.zh?.name ?? '') },
    program: { code: g?.code || '', name: progName, requirement: g && REQ_RE.test(g.req) ? g.req : null },
    admission: { minScore: r.score ? Number(r.score) : null, minRank: r.rank ? Number(r.rank) : null, planCount: null, ...(r.count ? { filledCount: Number(r.count) } : {}), ...(g?.notes.length ? { otherRequirement: g.notes.join('；') } : {}) },
    source: { url: r.src.url, publisher: r.src.publisher, title: r.src.title.replace(/第\d+张$/, ''), published: r.src.published, fileSha256: r.src.sha256, sourceRow: r.line, locator: `《${r.src.title.replace(/第\d+张$/, '')}》第${r.src.title.match(/第(\d+)张$/)?.[1] ?? '?'}张图第${r.line}行`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
  });
}
const used = [...new Set(rows.map(r => r.file))];
notes.unshift(`投档人数没有一致读数、未写入的 ${countMissing} 行`, `按“只差一两个字”对到名单的中文读法 ${fuzzyUsed.size} 种：${JSON.stringify([...fuzzyUsed].slice(0, 100))}`);
const summary = { profile: profileName, province: P.province, year: P.year, files: used, rows: rows.length, records: records.length, flagged: Object.keys(issues).length,
  byTrack: Object.fromEntries(['物理类', '历史类'].map(t => [t, records.filter(x => x.scope.track === t).length])),
  // 四份读法各漏不同的行，行数本来对不齐，照实写 false；改核表格结构：每张图相邻行间距都约等于一个行距（没有整行漏读）
  rowCountMatch: false, rowsVerified: structureProblems.length === 0, rowsPerImage, structureProblems,
  notes: notes.slice(0, 300) };
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: P.province, year: P.year, batch: P.batch, sources: sources.filter(s => used.includes(s.file)), extractedAt: new Date().toISOString(), method: `deploy/extract-admissions-img.mjs ${profileName}` }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify({ ...summary, notes: summary.notes.slice(0, 30) }, null, 1));
