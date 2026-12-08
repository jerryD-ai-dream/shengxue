/**
 * 官方历史投档表（xls/xlsx）→ 历史投档记录 + 双方法比对结果。
 *
 * 用法：node deploy/extract-admissions-xls.mjs <规则名> <SOURCES.json> <输出records.json> <输出dualcheck.json> \
 *         <xls文件> <excel-dump.json> [<xls文件2> <excel-dump2.json> ...]
 *   规则名见下方 PROFILES（如 SD-2026）。excel-dump.json 由 deploy/xls-dump-excel.ps1 生成。
 *
 * 方法 A：SheetJS 解析原件（环境变量 SHEETJS_DIR 指向装有 xlsx 包的目录）。
 * 方法 B：Excel 自己打开原件读出的单元格（xls-dump-excel.ps1），与 SheetJS 无关。
 * 两种方法的每个工作表、每一行、每个单元格逐一比较：行数不同直接判定失败；
 * 单元格不同、重复（同一院校+专业/专业组）、关键字段格式异常的记录写进 issues，导入后不会被批量启用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire((process.env.SHEETJS_DIR || (console.error('请设置环境变量 SHEETJS_DIR，指向装有 xlsx（SheetJS）的目录'), process.exit(2))).replace(/\/?$/, '/'));
const XLSX = require('xlsx');

const norm = v => {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v).replace(/\r\n?/g, '\n').trim();
};
const cleanText = s => s.replace(/\s+/g, ' ').trim();
const int = s => (/^\d+$/.test(s) ? Number(s) : null);

/**
 * 每个规则：sheet 过滤、表头识别、把一行变成记录字段。
 * row(cells, ctx) 返回 null 表示不是数据行（表头、说明、空行）。
 */
const PROFILES = {
  'SD-2026': {
    province: 'SD', provinceName: '山东', year: 2026, batch: '普通类常规批第1次志愿', unit: '院校+专业',
    row(c) {
      const [prog, inst, req, rank] = c.map(cleanText);
      const pm = prog.match(/^([0-9A-Z]{2})\s*(.+)$/), im = inst.match(/^([A-Z]\d{3})(.+)$/);
      if (!pm || !im) return null;
      return { track: '综合', institutionCode: im[1], institutionName: im[2], programCode: pm[1], programName: pm[2], requirement: req, minScore: null, minRank: int(rank), rawRank: rank };
    },
    id: f => `SD-2026-cgp1-${f.institutionCode}-${f.programCode}`,
  },
  'ZJ-2026': {
    province: 'ZJ', provinceName: '浙江', year: 2026, batch: '普通类第一段', unit: '院校+专业',
    row(c) {
      const [ic, iname, pc, pname, plan, score, rank] = c.map(cleanText);
      if (!/^\d{4}$/.test(ic) || !/^\d{3}$/.test(pc)) return null;
      const extraFlags = [];
      if (!rank) extraFlags.push('位次为空（官方表注：位次为空表示该学校专业本轮投档人数未满），分数线含义需人工确认');
      return { track: '综合', institutionCode: ic, institutionName: iname, programCode: pc, programName: pname, minScore: int(score), minRank: int(rank), planCount: int(plan), rawRank: rank, extraFlags };
    },
    id: f => `ZJ-2026-pt1-${f.institutionCode}-${f.programCode}`,
  },
  // 2025 版式：专业代号及名称 | 院校代号及名称 | 投档计划数 | 最低位次（没有选考科目列）
  'SD-2025': {
    province: 'SD', provinceName: '山东', year: 2025, batch: '普通类常规批第1次志愿', unit: '院校+专业',
    row(c) {
      const [prog, inst, plan, rank] = c.map(cleanText);
      const pm = prog.match(/^([0-9A-Z]{2})\s*([^0-9A-Z].*)$/), im = inst.match(/^([A-Z]\d{3})(.+)$/);
      if (!pm || !im) return null;
      return { track: '综合', institutionCode: im[1], institutionName: im[2], programCode: pm[1], programName: pm[2], minScore: null, minRank: int(rank), planCount: int(plan), rawRank: rank };
    },
    id: f => `SD-2025-cgp1-${f.institutionCode}-${f.programCode}`,
  },
  'HE-2025': null, // 与 2026 版式相同，见下方
  'HE-2026': {
    province: 'HE', provinceName: '河北', year: 2026, batch: '本科批', unit: '院校+专业',
    row(c, ctx) {
      const [ic, iname, pc, pname, score, t1, t2, t3, t4, t5, t6, t7, remark] = c.map(cleanText);
      if (!/^\d{4}$/.test(ic) || !/^[0-9A-Z]{2}$/.test(pc)) return null;
      const track = /lishi/.test(ctx.file) ? '历史类' : /wuli/.test(ctx.file) ? '物理类' : null;
      if (!track) throw new Error('无法从文件名判断科类：' + ctx.file);
      const extraFlags = score ? [] : ['投档最低分为空（官方表说明：控制线上无合格生源，投档数量为0）'];
      return { track, institutionCode: ic, institutionName: iname, programCode: pc, programName: pname, minScore: int(score), minRank: null, rawRank: score, other: remark, extraFlags,
        extra: { tiebreak: { 语数之和: t1, 语数最高: t2, 外语: t3, 首选科目: t4, 再选最高: t5, 再选次高: t6, 志愿号: t7 } } };
    },
    id: f => `HE-2026-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}`,
  },
};
PROFILES['HE-2025'] = { ...PROFILES['HE-2026'], year: 2025, id: f => `HE-2025-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}` };
// 辽宁：院校编号 | 招生院校 | 专业编号 | 招生专业 | 投档最低分 | 同分排序项（一）…（七）。版式与河北相同，只公布有投档考生的专业。
PROFILES['LN-2026'] = { ...PROFILES['HE-2026'], province: 'LN', provinceName: '辽宁', year: 2026, batch: '普通类本科批',
  id: f => `LN-2026-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}` };
PROFILES['LN-2025'] = { ...PROFILES['LN-2026'], year: 2025, id: f => `LN-2025-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}` };

// 黑龙江：科类 | 院校代号 | 院校名称 | 专业组代号 | 专业组名称 | 投档分数 | 语数之和 | 语数最高 | 外语 | 首选科目 | 再选最高 | 再选次高。
// 专业组名称里写了再选科目要求，例如“北京大学物理类第008组(化学)国家专项计划”；投档分数为空的是控制线上没有投档考生的组（同分排序项全是 0）。
PROFILES['HL-2026'] = {
  province: 'HL', provinceName: '黑龙江', year: 2026, batch: '普通本科批', unit: '院校专业组',
  row(c) {
    const [kl, ic, iname, gc, gname, score, t1, t2, t3, t4, t5, t6] = c.map(cleanText);
    if (!/^(物理|历史)类$/.test(kl) || !/^\d{4}$/.test(ic) || !/^\d{3}$/.test(gc)) return null;
    const m = gname.match(/第\d{3}组[(（]([^)）]*)[)）]/);
    const extraFlags = [];
    if (!m) extraFlags.push('专业组名称里没有读到再选科目要求');
    if (!score) extraFlags.push('投档分数为空（控制线上没有投档考生）');
    return { track: kl, institutionCode: ic, institutionName: iname, programCode: gc, programName: gname, requirement: m ? m[1] : null, minScore: int(score), minRank: null, rawRank: score, extraFlags,
      extra: { tiebreak: { 语数之和: t1, 语数最高: t2, 外语: t3, 首选科目: t4, 再选最高: t5, 再选次高: t6 } } };
  },
  id: f => `HL-2026-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}`,
};
PROFILES['HL-2025'] = { ...PROFILES['HL-2026'], year: 2025, id: f => `HL-2025-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}` };

// 湖南：科类 | 院校代号 | 院校名称 | 专业组编号 | 专业组名称 | 投档线 | 语数之和 | 语数最高 | 外语 | 首选科目 | 再选最高 | 再选次高 | 志愿序号 | 备注。
// 官网给的是 zip（里面一个 xlsx）。专业组名称只有“第105组”“第310组(国家专项)”，没有写再选科目；投档线为空的是线上生源不足。
PROFILES['HN-2026'] = {
  province: 'HN', provinceName: '湖南', year: 2026, batch: '本科批(普通类)第一次投档', unit: '院校专业组',
  row(c) {
    const [kl, ic, iname, gc, gname, score, t1, t2, t3, t4, t5, t6, t7, remark] = c.map(cleanText);
    const tm = kl.match(/^普通类\(首选(物理|历史)\)$/);
    if (!tm || !/^\d{4}$/.test(ic) || !/^[0-9A-Z]{3}$/.test(gc)) return null;
    const extraFlags = score ? [] : ['投档线为空（官方表说明：该院校专业组线上生源不足）'];
    return { track: tm[1] + '类', institutionCode: ic, institutionName: iname, programCode: gc, programName: gname, minScore: int(score), minRank: null, rawRank: score, other: remark, extraFlags,
      extra: { tiebreak: { 语数之和: t1, 语数最高: t2, 外语: t3, 首选科目: t4, 再选最高: t5, 再选次高: t6, 志愿序号: t7 } } };
  },
  id: f => `HN-2026-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}`,
};

// 海南（3+3，综合）：院校专业组代码（6 位 = 院校 4 位 + 组 2 位）| 院校专业组名称（如“北京大学(03)”）| 投档最低分（标准分）| 科目要求。
// 官方表注：4 物理、5 化学、6 生物、7 思想政治、8 历史、9 地理，000 不提选考科目；两位以上数字从大到小排表示几门都须选考，
// 从小到大排表示选考其中一门即可。2026 年表里只有单科、从大到小和 000 三种。
const HI_SUBJECT = { 4: '物理', 5: '化学', 6: '生物', 7: '思想政治', 8: '历史', 9: '地理' };
function hiRequirement(code) {
  if (code === '000') return '不限';
  if (!/^[4-9]{1,3}$/.test(code)) return null;
  const ds = [...code].map(Number);
  const names = [...ds].sort((a, b) => a - b).map(d => HI_SUBJECT[d]);
  if (ds.length === 1) return names[0];
  const desc = ds.every((d, i) => i === 0 || ds[i - 1] > d), asc = ds.every((d, i) => i === 0 || ds[i - 1] < d);
  const join = w => names.slice(0, -1).join('、') + w + names.at(-1); // 物理、化学和生物
  return desc ? join('和') : asc ? join('或') : null;
}
PROFILES['HI-2026'] = {
  province: 'HI', provinceName: '海南', year: 2026, batch: '本科普通批(含少数民族班)平行志愿', unit: '院校专业组',
  row(c) {
    const [code, name, score, req] = c.map(cleanText);
    if (!/^\d{6}$/.test(code)) return null;
    const m = name.match(/^(.+)\((\d{2})\)$/);
    const requirement = hiRequirement(req);
    const extraFlags = [];
    if (!m || m[2] !== code.slice(4)) extraFlags.push(`院校专业组名称“${name}”末尾的组号与代码 ${code} 对不上`);
    if (!requirement) extraFlags.push(`科目要求代码“${req}”无法按官方表注解读`);
    return { track: '综合', institutionCode: code.slice(0, 4), institutionName: m ? m[1] : name, programCode: code.slice(4), programName: `${code.slice(4)}专业组`, requirement, minScore: int(score), minRank: null, rawRank: score, extraFlags,
      extra: { requirementCode: req } };
  },
  id: f => `HI-2026-bk-${f.institutionCode}-${f.programCode}`,
};

const [profileName, sourcesPath, outRecords, outCheck, ...pairs] = process.argv.slice(2);
const P = PROFILES[profileName];
if (!P || !outCheck || pairs.length < 2 || pairs.length % 2) { console.error('用法：extract-admissions-xls.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <xls> <excel-dump.json> [...]'); process.exit(1); }
const sources = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));

const records = [];
const issues = {};
const notes = [];
const seen = new Map();
const totals = { sheetsA: 0, sheetsB: 0, rowsA: 0, rowsB: 0, cellMismatches: 0, dataRows: 0 };
let rowCountMatch = true;

for (let k = 0; k < pairs.length; k += 2) {
  // 写成“原件@副本”时：来源按原件查，方法 A 读副本（原件是 Excel 默认密码加密的工作簿、SheetJS 打不开时，用 deploy/xls-decrypt-copy.ps1 存的解密副本）
  const [file, copy] = pairs[k].split('@'), dumpFile = pairs[k + 1];
  const source = sources.find(s => s.file === path.basename(file));
  if (!source) throw new Error('SOURCES.json 里没有这个文件：' + file);
  if (copy && /\.zip$/i.test(file)) notes.push(`${source.file}：原件是 zip，里面只有一个工作簿 ${path.basename(copy)}（SHA-256 ${createHash('sha256').update(fs.readFileSync(copy)).digest('hex')}），方法 A、B 都读这个工作簿`);
  else if (copy) notes.push(`${source.file}：原件是加密工作簿，方法 A 读的是 Excel 另存的解密副本（方法 B 直接用 Excel 读原件）`);
  const wb = XLSX.readFile(copy || file);
  const dump = JSON.parse(fs.readFileSync(dumpFile, 'utf8').replace(/^\uFEFF/, ''));
  const sheetsB = Array.isArray(dump.sheets) ? dump.sheets : [dump.sheets];
  totals.sheetsA += wb.SheetNames.length; totals.sheetsB += sheetsB.length;
  if (wb.SheetNames.length !== sheetsB.length) { rowCountMatch = false; notes.push(`${source.file}：工作表数 A=${wb.SheetNames.length} B=${sheetsB.length}`); }
  wb.SheetNames.forEach((sheetName, si) => {
    const ws = wb.Sheets[sheetName];
    const ref = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { e: { r: -1, c: -1 } };
    // A：从第 1 行第 1 列开始取到最后一个有值的单元格，与 Excel 的 UsedRange 起点保持一致
    const rowsA = [];
    for (let r = 0; r <= ref.e.r; r++) {
      const line = [];
      for (let c = 0; c <= ref.e.c; c++) { const cell = ws[XLSX.utils.encode_cell({ r, c })]; line.push(norm(cell ? cell.v : '')); }
      rowsA.push(line);
    }
    const sb = sheetsB[si];
    const rowsB = (Array.isArray(sb.rows?.[0]) || !sb.rows?.length ? sb.rows : [sb.rows]).map(r => (Array.isArray(r) ? r : [r]).map(norm));
    const trimEmpty = rows => { const out = rows.map(r => { const x = [...r]; while (x.length && x[x.length - 1] === '') x.pop(); return x; }); while (out.length && !out[out.length - 1].length) out.pop(); return out; };
    const A = trimEmpty(rowsA), B = trimEmpty(rowsB);
    totals.rowsA += A.length; totals.rowsB += B.length;
    if (sb.name !== sheetName) notes.push(`${source.file}：第${si + 1}个工作表名 A=${sheetName} B=${sb.name}`);
    if (A.length !== B.length) { rowCountMatch = false; notes.push(`${source.file}/${sheetName}：行数 A=${A.length} B=${B.length}`); }
    const n = Math.max(A.length, B.length);
    for (let r = 0; r < n; r++) {
      const a = A[r] || [], b = B[r] || [];
      const diffs = [];
      for (let c = 0; c < Math.max(a.length, b.length); c++) if ((a[c] ?? '') !== (b[c] ?? '')) diffs.push(`第${c + 1}列 A=${a[c] ?? ''} B=${b[c] ?? ''}`);
      totals.cellMismatches += diffs.length;
      const pad = x => Array.from({ length: Math.max(16, x.length) }, (_, i) => x[i] ?? '');
      const ctx = { sheetName, file: source.file };
      const f = P.row(pad(a), ctx) || P.row(pad(b), ctx);
      if (!f) { if (diffs.length) notes.push(`${sheetName} 第${r + 1}行（非数据行）不一致：${diffs.join('；')}`); continue; }
      totals.dataRows++;
      const flags = [...diffs.map(d => `两种方法不一致：${d}`), ...(f.extraFlags || [])];
      if (f.minScore == null && f.minRank == null) flags.push('投档最低分和最低位次都为空或不是整数' + (f.rawRank ? `（原文“${f.rawRank}”）` : ''));
      let id = P.id(f);
      if (seen.has(id)) { flags.push(`重复：与${seen.get(id)}的院校+专业（组）相同`); id = `${id}-dup${r + 1}`; } else seen.set(id, `${sheetName}第${r + 1}行`);
      if (flags.length) issues[id] = flags;
      const locator = `《${source.title}》${wb.SheetNames.length > 1 ? `工作表“${sheetName}”` : ''}第${r + 1}行`;
      records.push({
        recordId: id,
        scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: f.batch || P.batch, track: f.track, unit: P.unit },
        institution: { code: f.institutionCode, name: f.institutionName },
        program: { code: f.programCode, name: f.programName || (f.programCode ? `${f.programCode}专业组` : ''), requirement: f.requirement || null },
        admission: { minScore: f.minScore, minRank: f.minRank, planCount: f.planCount ?? null, ...(f.other ? { otherRequirement: f.other } : {}), ...(f.extra ? { extra: f.extra } : {}) },
        source: { url: source.url, publisher: source.publisher, title: source.title, published: source.published, fileSha256: source.sha256, sheet: sheetName, sourceRow: r + 1, locator, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
      });
    }
  });
}

const summary = { profile: profileName, province: P.province, year: P.year, files: pairs.filter((_, i) => i % 2 === 0).map(f => path.basename(f.split('@')[0])), ...totals, records: records.length, rowCountMatch: rowCountMatch && totals.rowsA === totals.rowsB && records.length === totals.dataRows, flagged: Object.keys(issues).length, notes: notes.slice(0, 200) };
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: P.province, year: P.year, batch: P.batch, sources: sources.filter(s => summary.files.includes(s.file)), extractedAt: new Date().toISOString(), method: `deploy/extract-admissions-xls.mjs ${profileName}` }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify({ ...summary, notes: summary.notes.slice(0, 20) }, null, 1));
