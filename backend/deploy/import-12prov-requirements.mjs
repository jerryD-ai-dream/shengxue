/**
 * 依次导入并启用 2026-12-04 开通的 12 省选科要求（审计报告“二之十”）。
 * 用法：node deploy/import-12prov-requirements.mjs <数据库> --by <登录名> [NM LN ...]（不列省份则 12 省全做）
 * 用 Node 写而不是 .ps1：PowerShell 5.1 读不带 BOM 的中文脚本会把参数写成乱码。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const by = args.includes('--by') ? args[args.indexOf('--by') + 1] : '';
const db = args[0];
if (!db || db.startsWith('--') || !by) { console.error('用法：import-12prov-requirements.mjs <数据库> --by <登录名> [省份代码...]'); process.exit(2); }
const only = args.slice(1).filter((a, i, all) => /^[A-Z]{2}$/.test(a) && all[i - 1] !== '--by');
const xlsx = ['NM', 'LN', 'FJ', 'HB', 'HN', 'GX', 'HI'];
const pdf = ['HL', 'AH', 'CQ', 'SN', 'XJ'];
const run = list => {
  const r = spawnSync(process.execPath, list, { cwd, stdio: 'inherit', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  if (r.status !== 0) { console.error('失败：', list.join(' ')); process.exit(1); }
};
for (const p of [...xlsx, ...pdf].filter(p => !only.length || only.includes(p))) {
  const isX = xlsx.includes(p);
  const checks = isX
    ? ['--checks', `source-data/parsecheck-${p}-2027.json`, '--checks', `source-data/dualcheck-${p}-2027.json`]
    : ['--checks', `source-data/dualcheck-${p}-2027.json`];
  const method = isX
    ? '省级官方 Excel 附件，两种独立读取（自写 xlsx 解析器与 .NET/Excel）逐格一致；19 省官方文件交叉比对无差异'
    : '省级官方 PDF 附件，两种独立读取（几何分带与内容流顺序）逐行一致；19 省官方文件交叉比对无差异';
  console.log('=== ' + p);
  run(['--experimental-sqlite', '--max-old-space-size=4096', 'deploy/import-requirements.mjs', db, `source-data/requirements_${p}_2027_bachelor.json`, '--label', `${p}-2027-requirements`, '--year-label', '2027年及以后', ...checks]);
  run(['--experimental-sqlite', 'deploy/approve-machine-checked.mjs', db, '--label', `${p}-2027-requirements`, '--by', by, '--method', method]);
}
