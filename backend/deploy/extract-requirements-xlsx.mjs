/**
 * 从省级官方发布的 xlsx 附件提取逐专业选科要求（本科），输出与山东、浙江相同格式的数据包。
 * 同时把整张表逐格导出为 TSV，供 deploy/dualcheck-xlsx.mjs 和 .NET 读取结果逐格比对。
 *
 * 用法：
 *   node deploy/extract-requirements-xlsx.mjs <xlsx> --province HA --out source-data/requirements_HA_2027_bachelor.json \
 *     --dump source-data/raw-requirements/HA/node --url <附件链接> --notice <公告页> --publisher <发布单位> \
 *     --title <文件名称> --published 2025-04-11 [--sheet 1] [--level 本科]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readXlsx, toTsvLines } from './xlsx-read.mjs';
import { findHeader, readWithSheetJS, isRepeatHeader } from './requirement-table.mjs';

const [xlsx, ...rest] = process.argv.slice(2);
const opt = (name, def = '') => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : def; };
const province = opt('province'), out = opt('out'), level = opt('level', '本科');
if (!xlsx || !/^[A-Z]{2}$/.test(province) || !out || !opt('url') || !opt('publisher')) {
  console.error('用法见文件开头注释'); process.exit(1);
}
const SUBJECT = { 物理: '物理', 化学: '化学', 生物: '生物', 生物学: '生物', 思想政治: '政治', 政治: '政治', 历史: '历史', 地理: '地理' };
const REQ = /^(?:不提科目要求|([^()（）]+)\((\d)门科目考生(?:均须|必须)选考方可报考\))$/;

export function parseRequirement(text) {
  const m = text.match(REQ);
  if (!m) return { error: '选考要求写法无法识别' };
  if (!m[1]) return { operator: 'unrestricted', subjects: [] };
  const names = m[1].split(/[,，、]/).map(s => s.trim());
  const subjects = names.map(s => SUBJECT[s]);
  if (subjects.some(s => !s)) return { error: '含无法识别的科目：' + names.join(',') };
  if (subjects.length !== Number(m[2])) return { error: `科目数与“${m[2]}门”不一致` };
  if (Number(m[2]) === 1 && /均须/.test(text) || Number(m[2]) > 1 && /必须选考方可/.test(text) && !/均须/.test(text)) return { error: '“必须/均须”与门数不对应' };
  return { operator: 'all', subjects };
}

// .xls（老格式）用 SheetJS 读，核对时用 Excel 本身读（xls-dump-excel.ps1）；.xlsx 用自写解析器，核对时用 .NET 读。
const sheets = /\.xls$/i.test(xlsx) ? await readWithSheetJS(xlsx) : readXlsx(xlsx);
const sheetNo = Number(opt('sheet', '1'));
const sheet = sheets[sheetNo - 1];
// 表头各省写法不同（见 requirement-table.mjs）。没有“层次”列的表（整张表只有本科）全部算作 --level 指定的层次；
// 没有院校代码、专业代码列的表（如内蒙古）代码留空，用原表行号定位。
const { at: headerAt, C } = findHeader(sheet.rows);
const hasCodes = C.instCode !== undefined && C.progCode !== undefined;
const track = opt('track', '3+1+2');

const dump = opt('dump');
if (dump) {
  fs.mkdirSync(dump, { recursive: true });
  sheets.forEach((s, i) => fs.writeFileSync(path.join(dump, `sheet${i + 1}.tsv`), toTsvLines(s).join('\r\n') + '\r\n'));
}

const today = new Date().toISOString().slice(0, 10);
const source = { url: opt('url'), notice: opt('notice'), publisher: opt('publisher'), title: opt('title'), publishedAt: opt('published') };
const records = [], issues = {}, skipped = {};
let stoppedAt = null;
const flag = (id, msg) => { (issues[id] ||= []).push(msg); };
for (const row of sheet.rows.slice(headerAt + 1)) {
  const cell = k => (C[k] === undefined ? '' : String(row.cells[C[k]] ?? '').trim());
  if (!row.cells.some(v => String(v).trim())) continue;
  if (isRepeatHeader(row.cells)) { stoppedAt = row.r; break; }
  const rowLevel = C.level === undefined ? level : cell('level');
  if (rowLevel !== level) { skipped[rowLevel || '（空）'] = (skipped[rowLevel || '（空）'] || 0) + 1; continue; }
  const id = hasCodes ? `${province}-2027-${cell('instCode')}-${cell('progCode')}-r${row.r}` : `${province}-2027-r${row.r}`;
  const parsed = parseRequirement(cell('req'));
  if (parsed.error) flag(id, parsed.error);
  if (hasCodes && !/^\d{5}$/.test(cell('instCode'))) flag(id, '院校代码不是 5 位数字');
  if (!cell('instName') || !cell('progName') || (hasCodes && !cell('progCode'))) flag(id, '院校名称、专业代码或专业名称为空');
  records.push({
    id, province, year: 2027, batch: `普通类本科（2027年及以后选考要求）`, subjectTrack: track,
    institution: { code: cell('instCode'), name: cell('instName') },
    program: { code: cell('progCode') || null, name: cell('progName') },
    operator: parsed.operator || 'unknown', subjects: parsed.subjects || [], originalRequirement: cell('req'),
    source: { ...source, locator: hasCodes ? `官方附件表第${row.r}行，院校代码${cell('instCode')}，专业代码${cell('progCode')}` : `官方附件表第${row.r}行，院校${cell('instName')}，专业${cell('progName')}`, checkedAt: today, status: 'machine_checked', sourceRow: row.r },
  });
}
// 重复与冲突：同一院校、专业代码、专业名称出现多次。内容完全相同的只保留第一条；要求不同的全部标记。
const groups = new Map();
for (const r of records) { const k = [r.institution.code || r.institution.name, r.program.code, r.program.name].join('|'); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
for (const list of groups.values()) {
  if (list.length < 2) continue;
  const same = list.every(r => r.originalRequirement === list[0].originalRequirement && r.institution.name === list[0].institution.name);
  list.slice(same ? 1 : 0).forEach(r => flag(r.id, same ? `与 ${list[0].id} 重复` : `同一专业有 ${list.length} 条不同的选考要求，需人工核对`));
}

const sha = crypto.createHash('sha256').update(fs.readFileSync(xlsx)).digest('hex');
const meta = {
  recordType: 'program_requirement', provinceCode: province, year: 2027,
  scope: `适用于2027年及以后参加高考的考生；${level}`, sourceFile: path.basename(xlsx), sourceSha256: sha,
  sourceSheet: sheet.name, sourceRows: sheet.rows.length, recordCount: records.length, skippedLevels: skipped,
  ...(stoppedAt ? { skippedSection: `第${stoppedAt}行起是另一种格式的分表（如军队院校），未提取` } : {}),
  extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked', extraction: /\.xls$/i.test(xlsx) ? 'deploy/extract-requirements-xlsx.mjs（SheetJS 读 xls）' : 'deploy/extract-requirements-xlsx.mjs（自写 zip/XML 解析）',
  limitations: ['机器从官方 xlsx 附件逐行读取；每条保留原表行号。', '本表不代表高校当年一定在本省招生，实际招生专业和计划以当年招生计划为准。', '本表不含计划、校区、学费、体检、单科、语种、特殊类型资格或录取结果。'],
};
fs.writeFileSync(out, JSON.stringify({ meta, records }, null, 2));
const issuesOut = opt('issues') || out.replace(/requirements_(\w+)_2027_bachelor\.json$/, 'parsecheck-$1-2027.json');
fs.writeFileSync(issuesOut, JSON.stringify({ checkedAt: new Date().toISOString(), check: '写法解析、必填项、重复与冲突', flagged: Object.keys(issues).length, issues }, null, 1));
console.log(`${province}：工作表“${sheet.name}”共 ${sheet.rows.length} 行，${level} ${records.length} 条，跳过其他层次 ${JSON.stringify(skipped)}${stoppedAt ? `，第${stoppedAt}行起的分表未提取` : ''}，标记 ${Object.keys(issues).length} 条 → ${out}`);
