/**
 * 用两种互不相干的读取方法核对 xlsx 提取结果：
 *   1. Node 自写解析器的整表导出（extract-requirements-xlsx.mjs --dump）与 .NET 解析器的整表导出（xlsx-dump-dotnet.ps1）逐格比对；
 *   2. 数据包里的每一条记录，回到 .NET 导出的同一行，逐字段比对院校代码、院校名称、专业代码、专业名称、层次、选考要求；
 *   3. .NET 导出里该层次的行数必须等于数据包条数。
 * 用法：node deploy/dualcheck-xlsx.mjs <records.json> <node导出目录> <dotnet导出目录> --out source-data/dualcheck-HA-2027.json [--sheet 1] [--level 本科]
 */
import fs from 'node:fs';
import path from 'node:path';
import { findHeader, isRepeatHeader } from './requirement-table.mjs';

const [recordsPath, nodeDir, dotnetDir, ...rest] = process.argv.slice(2);
const opt = (name, def = '') => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : def; };
const sheetNo = opt('sheet', '1'), level = opt('level', '本科'), out = opt('out');
const lines = dir => fs.readFileSync(path.join(dir, `sheet${sheetNo}.tsv`), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter((l, i, a) => l !== '' || i < a.length - 1);

const a = lines(nodeDir), b = lines(dotnetDir);
const cellDiffs = [];
for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) cellDiffs.push({ line: i + 1, node: a[i]?.slice(0, 200), dotnet: b[i]?.slice(0, 200) });

const rows = new Map(b.map(l => { const [r, ...cells] = l.split('\t'); return [Number(r), cells]; }));
// 认列规则与提取脚本相同（requirement-table.mjs），但这里认的是第二种读法导出的表头。
const asRows = [...rows.entries()].map(([r, cells]) => ({ r, cells }));
const { at, C } = findHeader(asRows);
const headerRow = [asRows[at].r];
const val = (c, k) => (C[k] === undefined ? '' : (c[C[k]] ?? '').trim());
const levelOf = c => (C.level === undefined ? level : val(c, 'level'));
// 与提取脚本相同：遇到第二行表头（另一种格式的分表）就停。
const stopAt = (asRows.slice(at + 1).find(row => isRepeatHeader(row.cells)) || {}).r ?? Infinity;
const dotnetLevelRows = [...rows.entries()].filter(([r, c]) => r > headerRow[0] && r < stopAt && c.some(v => v.trim()) && levelOf(c) === level).length;

const { records } = JSON.parse(fs.readFileSync(recordsPath, 'utf8'));
const issues = {};
for (const rec of records) {
  const c = rows.get(rec.source.sourceRow);
  const problems = [];
  if (!c) problems.push('.NET 导出里没有这一行');
  else {
    const want = { instCode: rec.institution.code || '', instName: rec.institution.name, progCode: rec.program.code || '', progName: rec.program.name, req: rec.originalRequirement };
    for (const [k, v] of Object.entries(want)) if (val(c, k) !== v) problems.push(`${k} 两种读取不一致：“${v}” / “${val(c, k)}”`);
    if (levelOf(c) !== level) problems.push(`层次两种读取不一致：“${level}” / “${levelOf(c)}”`);
  }
  if (problems.length) issues[rec.id] = problems;
}
const summary = {
  checkedAt: new Date().toISOString(), sheet: Number(sheetNo), level,
  nodeLines: a.length, dotnetLines: b.length, cellLevelDifferences: cellDiffs.length,
  records: records.length, dotnetLevelRows, rowCountMatches: records.length === dotnetLevelRows,
  recordMismatches: Object.keys(issues).length,
};
if (out) fs.writeFileSync(out, JSON.stringify({ ...summary, cellDiffSamples: cellDiffs.slice(0, 50), issues }, null, 1));
console.log(JSON.stringify(summary));
if (cellDiffs.length) console.log('前几处逐格差异：', cellDiffs.slice(0, 5));
