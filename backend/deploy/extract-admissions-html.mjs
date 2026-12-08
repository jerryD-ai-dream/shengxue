/**
 * 网页版官方投档表（公告正文就是表格，保存的是公告页 HTML 原件）→ 历史投档记录 + 双方法比对结果。
 *
 * 用法：node deploy/extract-admissions-html.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <html> [<html2> ...]
 *
 * 方法 A：按 <tr> 切行、行内按 <td>/<th> 切格。
 * 方法 B：不看 <tr>，把全文所有 <td>/<th> 按出现顺序排成一串，从表头那几格之后按列数重新分组。
 * 两种方法读出的数据行数必须相同、每格逐一比较；空格（没有出档考生）在两种方法里都保留为空字符串，不会错位。
 */
import fs from 'node:fs';
import path from 'node:path';

const cell = s => s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const int = s => (/^\d+$/.test(s) ? Number(s) : null);

const PROFILES = {
  // 广西：院校代码 | 院校名称 | 专业组 | 投档最低分 | 备注（国家/地方/高校/精准专项计划、民族班等）。表中空白表示无出档考生。
  'GX-2026': {
    province: 'GX', provinceName: '广西', year: 2026, batch: '本科普通批', unit: '院校专业组', encoding: 'gbk',
    header: ['院校代码', '院校名称', '专业组', '投档最低分', '备注'],
    row(c, ctx) {
      const [ic, iname, gc, score, remark] = c;
      if (!/^\d{5}$/.test(ic) || !/^[0-9A-Z]{3}$/.test(gc)) return null;
      const track = /lishi/.test(ctx.file) ? '历史类' : /wuli/.test(ctx.file) ? '物理类' : null;
      if (!track) throw new Error('无法从文件名判断科类：' + ctx.file);
      return { track, institutionCode: ic, institutionName: iname, programCode: gc, programName: `${gc}专业组${remark ? `（${remark}）` : ''}`, minScore: int(score), rawScore: score, other: remark,
        extraFlags: score ? [] : ['投档最低分为空（官方表说明：空白处表示无出档考生）'] };
    },
    id: f => `GX-2026-bk-${f.track === '历史类' ? 'ls' : 'wl'}-${f.institutionCode}-${f.programCode}`,
  },
};

const [profileName, sourcesPath, outRecords, outCheck, ...files] = process.argv.slice(2);
const P = PROFILES[profileName];
if (!P || !files.length) { console.error('用法：extract-admissions-html.mjs <规则名> <SOURCES.json> <records.json> <dualcheck.json> <html> [...]'); process.exit(1); }
const sources = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
const records = [], issues = {}, notes = [], seen = new Map();
const totals = { rowsA: 0, rowsB: 0, cellMismatches: 0 };
let rowCountMatch = true;
for (const file of files) {
  const source = sources.find(s => s.file === path.basename(file)) || (() => { throw new Error('SOURCES.json 里没有这个文件：' + file); })();
  const html = new TextDecoder(P.encoding || 'utf-8').decode(fs.readFileSync(file));
  const n = P.header.length;
  // A
  const allRows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => cell(c[1])));
  const hA = allRows.findIndex(r => r.join('|') === P.header.join('|'));
  if (hA < 0) throw new Error(`${source.file}：方法 A 没找到表头 ${P.header.join('|')}`);
  const A = allRows.slice(hA + 1).filter(r => r.length);
  // B
  const cells = [...html.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => cell(c[1]));
  let hB = -1;
  for (let i = 0; i + n <= cells.length; i++) if (cells.slice(i, i + n).join('|') === P.header.join('|')) { hB = i; break; }
  if (hB < 0) throw new Error(`${source.file}：方法 B 没找到表头`);
  const rest = cells.slice(hB + n), B = [];
  for (let i = 0; i < rest.length; i += n) B.push(rest.slice(i, i + n));
  if (rest.length % n) notes.push(`${source.file}：方法 B 表头之后的格子数 ${rest.length} 不是 ${n} 的整数倍`);
  totals.rowsA += A.length; totals.rowsB += B.length;
  if (A.length !== B.length) { rowCountMatch = false; notes.push(`${source.file}：行数 A=${A.length} B=${B.length}`); }
  for (let r = 0; r < Math.max(A.length, B.length); r++) {
    const a = A[r] || [], b = B[r] || [];
    if (a.length !== n) notes.push(`${source.file} 第${r + 1}个数据行方法 A 有 ${a.length} 格`);
    const diffs = [];
    for (let c = 0; c < n; c++) if ((a[c] ?? '') !== (b[c] ?? '')) diffs.push(`第${c + 1}列 A=${a[c] ?? ''} B=${b[c] ?? ''}`);
    totals.cellMismatches += diffs.length;
    const f = P.row(a.length ? a : b, { file: source.file });
    if (!f) { notes.push(`${source.file} 第${r + 1}个数据行不是数据：${(a.length ? a : b).join('|').slice(0, 80)}`); continue; }
    const flags = [...diffs.map(d => `两种方法不一致：${d}`), ...(f.extraFlags || [])];
    if (f.minScore == null) flags.push('投档最低分为空或不是整数' + (f.rawScore ? `（原文“${f.rawScore}”）` : ''));
    let id = P.id(f);
    if (seen.has(id)) { flags.push(`重复：与${seen.get(id)}的院校+专业组相同`); id = `${id}-dup${r + 1}`; } else seen.set(id, `${source.file}第${r + 1}个数据行`);
    if (flags.length) issues[id] = flags;
    records.push({
      recordId: id,
      scope: { provinceCode: P.province, provinceName: P.provinceName, year: P.year, batch: P.batch, track: f.track, unit: P.unit },
      institution: { code: f.institutionCode, name: f.institutionName },
      program: { code: f.programCode, name: f.programName, requirement: null },
      admission: { minScore: f.minScore, minRank: null, planCount: null, ...(f.other ? { otherRequirement: f.other } : {}) },
      source: { url: source.url, publisher: source.publisher, title: source.title, published: source.published, fileSha256: source.sha256, sourceRow: r + 1, locator: `《${source.title}》表格第${r + 1}行（${f.institutionName} ${f.programCode}专业组）`, checkedAt: new Date().toISOString().slice(0, 10), status: 'machine_checked' },
    });
  }
}
const summary = { profile: profileName, province: P.province, year: P.year, files: files.map(f => path.basename(f)), ...totals, records: records.length, rowCountMatch: rowCountMatch && totals.rowsA === totals.rowsB, flagged: Object.keys(issues).length, notes: notes.slice(0, 200) };
fs.writeFileSync(outRecords, JSON.stringify({ meta: { recordType: 'admission_history', province: P.province, year: P.year, batch: P.batch, sources: sources.filter(s => summary.files.includes(s.file)), extractedAt: new Date().toISOString(), method: `deploy/extract-admissions-html.mjs ${profileName}` }, records }, null, 1));
fs.writeFileSync(outCheck, JSON.stringify({ summary, issues }, null, 1));
console.log(JSON.stringify({ ...summary, notes: summary.notes.slice(0, 20) }, null, 1));
