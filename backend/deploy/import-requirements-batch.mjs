/**
 * 依次导入并启用若干省的 2027 选科要求（审计报告“二之十一”：天津、吉林、甘肃、江西）。
 * 用法：node deploy/import-requirements-batch.mjs <数据库> --by <登录名> TJ JL GS JX
 * 每省的核对文件和审核备注写在 PLAN 里；备注如实写明来源和核对方式，都是“机器比对通过，未经人工抽查”。
 * 用 Node 写而不是 .ps1：PowerShell 5.1 读不带 BOM 的中文脚本会把参数写成乱码。
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CROSS = '23 省官方文件交叉比对无差异（浙江“技术”科目除外）';
const PLAN = {
  TJ: { checks: ['parsecheck', 'dualcheck'], method: `天津市教育招生考试院官方 Excel 附件，两种独立读取（自写 xlsx 解析器与 .NET）逐格一致；${CROSS}` },
  JL: { checks: ['dualcheck'], method: `吉林省教育考试院公布、阳光高考平台转载的官方 PDF 附件（考试院网站改版后原公告已不可见）；几何分带与内容流顺序两种读取逐行一致；${CROSS}` },
  GS: { checks: ['dualcheck'], method: `甘肃省教育考试院官方 PDF 附件（官网拒绝脚本下载，文件取自阳光高考转载件，SHA-256 与官网文件一致）；几何分行与内容流文字规则两种读取逐条一致；${CROSS}` },
  JX: { checks: ['dualcheck'], method: `江西省教育考试院官方 PDF 附件；几何分行与内容流分行两种读取逐条一致；${CROSS}` },
};

const cwd = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const db = args[0];
const by = args.includes('--by') ? args[args.indexOf('--by') + 1] : '';
const provinces = args.slice(1).filter((a, i, all) => /^[A-Z]{2}$/.test(a) && all[i - 1] !== '--by');
if (!db || db.startsWith('--') || !by || !provinces.length || provinces.some(p => !PLAN[p])) {
  console.error(`用法：import-requirements-batch.mjs <数据库> --by <登录名> <${Object.keys(PLAN).join('|')} ...>`); process.exit(2);
}
const run = list => {
  const r = spawnSync(process.execPath, list, { cwd, stdio: 'inherit', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  if (r.status !== 0) { console.error('失败：', list.join(' ')); process.exit(1); }
};
for (const p of provinces) {
  const { checks, method } = PLAN[p];
  console.log('=== ' + p);
  run(['--experimental-sqlite', '--max-old-space-size=4096', 'deploy/import-requirements.mjs', db, `source-data/requirements_${p}_2027_bachelor.json`,
    '--label', `${p}-2027-requirements`, '--year-label', '2027年及以后', ...checks.flatMap(c => ['--checks', `source-data/${c}-${p}-2027.json`])]);
  run(['--experimental-sqlite', 'deploy/approve-machine-checked.mjs', db, '--label', `${p}-2027-requirements`, '--by', by, '--method', method]);
}
