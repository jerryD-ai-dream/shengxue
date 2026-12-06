/**
 * .xls 的第二种读法：让 Excel 本身打开原件（deploy/xls-dump-excel.ps1，与 SheetJS 无关），
 * 把每张表写成与 xlsx-dump-dotnet.ps1 相同的 sheetN.tsv（行号<TAB>各列），供 dualcheck-xlsx.mjs 比对。
 * 写之前做与 SheetJS 一侧相同的规整（去行尾空格子、去空行，见 requirement-table.mjs 的 trimRows）。
 * 用法：node deploy/xls-dump-excel-tsv.mjs <xls> <输出目录>
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { trimRows } from './requirement-table.mjs';

const [xls, outDir] = process.argv.slice(2);
const ps1 = fileURLToPath(new URL('./xls-dump-excel.ps1', import.meta.url));
const tmp = path.join(os.tmpdir(), `xls-dump-${process.pid}.json`);
execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, xls, tmp], { stdio: ['ignore', 'inherit', 'inherit'] });
const { sheets } = JSON.parse(fs.readFileSync(tmp, 'utf8').replace(/^﻿/, ''));
fs.rmSync(tmp, { force: true });
fs.mkdirSync(outDir, { recursive: true });
sheets.forEach((s, i) => {
  const rows = trimRows((s.rows || []).map((cells, j) => ({ r: j + 1, cells: (Array.isArray(cells) ? cells : [cells]).map(v => String(v ?? '').replace(/[\t\r\n]/g, ' ')) })));
  fs.writeFileSync(path.join(outDir, `sheet${i + 1}.tsv`), rows.map(r => r.r + '\t' + r.cells.join('\t')).join('\r\n') + '\r\n');
});
console.log(`Excel 读取：${sheets.length} 张表 → ${outDir}`);
