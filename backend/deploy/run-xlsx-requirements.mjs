/**
 * 对 source-data/raw-requirements/sources.json 里列出的省份，依次：
 *   1. 核对下载文件哈希；2. Node 提取数据包并整表导出；3. 第二种读法整表导出（xlsx 用 .NET，xls 用 Excel 本身）；4. 两种读取逐格、逐条比对。
 * 用法：node deploy/run-xlsx-requirements.mjs HA HE JS NM LN FJ HB HN GX HI
 * 读 .xls 需要环境变量 SHEETJS_DIR（见 requirement-table.mjs）。
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const sources = JSON.parse(fs.readFileSync(root + 'source-data/raw-requirements/sources.json', 'utf8'));
// 新格式（fetch-requirement-sources.mjs 写的 files 数组）各省的表格文件和读法参数。
// 湖南的下载链接没有扩展名，原件存为 .bin，另复制一份 .xlsx 供读取（哈希相同）。
const OPTIONS = {
  NM: { file: 'NM-2027-requirements.xlsx', sheet: 1 },
  LN: { file: 'LN-2027-requirements.xlsx' },
  FJ: { file: 'FJ-2027-requirements.xlsx' },
  HB: { file: 'HB-2027-requirements.xlsx' },
  HN: { file: 'HN-2027-requirements.bin', readAs: 'HN-2027-requirements.xlsx', sheet: 1 },
  GX: { file: 'GX-2027-requirements.xlsx' },
  HI: { file: 'HI-2027-requirements.xls', track: '3+3' },
  TJ: { file: 'TJ-2027-requirements.xlsx', sheet: 1, track: '3+3' }, // 天津“六选三”；本表本科、专科同表，按“层次”列取本科
};
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26 }).toString().trim();
for (const code of process.argv.slice(2)) {
  const s = sources[code];
  if (!s) throw new Error('sources.json 里没有 ' + code);
  const o = OPTIONS[code] || {};
  const dir = `source-data/raw-requirements/${code}`;
  const entry = s.files ? s.files.find(f => f.name === o.file) : { name: s.file.split('/').pop(), url: s.url, sha256: s.sha256 };
  if (!entry) throw new Error(`${code} 的 sources.json 里没有文件 ${o.file}`);
  const xlsx = `${dir}/${o.readAs || entry.name}`;
  const sha = crypto.createHash('sha256').update(fs.readFileSync(root + xlsx)).digest('hex');
  if (sha !== entry.sha256) throw new Error(`${code} 文件哈希与记录不一致`);
  const sheet = String(o.sheet || 1);
  console.log(run(process.execPath, ['deploy/extract-requirements-xlsx.mjs', xlsx, '--province', code, '--out', `source-data/requirements_${code}_2027_bachelor.json`,
    '--dump', `${dir}/node`, '--url', entry.url, '--notice', s.notice, '--publisher', s.publisher, '--title', s.title, '--published', s.published, '--sheet', sheet, '--track', o.track || '3+1+2']));
  if (/\.xls$/i.test(xlsx)) console.log(run(process.execPath, ['deploy/xls-dump-excel-tsv.mjs', xlsx, `${dir}/dotnet`]));
  else console.log(run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'deploy/xlsx-dump-dotnet.ps1', xlsx, `${dir}/dotnet`]));
  console.log(run(process.execPath, ['deploy/dualcheck-xlsx.mjs', `source-data/requirements_${code}_2027_bachelor.json`, `${dir}/node`, `${dir}/dotnet`, '--out', `source-data/dualcheck-${code}-2027.json`, '--sheet', sheet]));
}
