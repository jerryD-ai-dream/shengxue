/**
 * 首次上线：一条命令把全部官方数据导入正式库并启用（汇总审计报告二之六到二之十一、ADMISSIONS-NOTES.md 的上线步骤）。
 *
 * 用法（在服务器上，于 /opt/shengxue 执行；先在网站上注册好你自己的账号）：
 *   node --experimental-sqlite deploy/import-all.mjs data/app.db --by <你的登录名>
 * 可选：
 *   --only requirements|admissions   只做选科要求或只做投档
 *   --provinces GZ,SX                选科要求只做这几省（服务器维护流程补导新开通的省份用，不用上传全部选科要求数据包）
 *   --no-roles                       不给 --by 账号授予审核员和管理员角色
 *   --by-admin                       代替 --by：用库里唯一一个管理员账号（GitHub“服务器维护”流程用，日志里不出现登录名）
 *
 * 做的事：
 *   1. 补跑数据库迁移；给 --by 账号授予 fact_reviewer（审核台）和 admin（反馈、兑换码）角色
 *   2. 30 省 2027 选科要求（四川、贵州、山西、宁夏、云南、青海用全国汇总表；上海用的是本市公布的同一份表）：导入审核队列 → 迁移沙箱里人工核对过的山东结论 → 机器比对通过的行直接启用
 *   3. 18 省 2025/2026 历史投档：导入 → 启用
 *   4. 打印每个快照的启用条数，和本地沙箱的结果比对
 *
 * 可以重复执行：快照版本固定为数据冻结日 2026-12-04，已导入的候选会跳过，已审核的行不会再动。
 * 每份数据包 40–56 MB，单省导入峰值内存约 1–2 GB，服务器内存建议 4 GB 以上。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createD1 } from './d1-shim.mjs';

const VERSION = '2026-12-04';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const optValue = name => (args.includes(name) ? args[args.indexOf(name) + 1] : '');
const dbArg = args[0];
let by = optValue('--by');
const byAdmin = args.includes('--by-admin');
const only = optValue('--only');
const provinces = optValue('--provinces') ? optValue('--provinces').split(',') : null;
if (!dbArg || dbArg.startsWith('--') || (!by && !byAdmin) || (only && !['requirements', 'admissions'].includes(only))) {
  console.error('用法：node --experimental-sqlite deploy/import-all.mjs <数据库> --by <登录名>|--by-admin [--only requirements|admissions] [--no-roles]');
  process.exit(2);
}
const dbPath = path.resolve(dbArg);
if (!fs.existsSync(dbPath)) { console.error('找不到数据库：' + dbPath + '（先运行 deploy.sh）'); process.exit(2); }

// ---------------------------------------------------------------- 数据清单
const CROSS19 = '19 省官方文件交叉比对无差异';
const CROSS23 = '23 省官方文件交叉比对无差异（浙江“技术”科目除外）';
const XLSX12 = `省级官方 Excel 附件，两种独立读取（自写 xlsx 解析器与 .NET/Excel）逐格一致；${CROSS19}`;
const PDF12 = `省级官方 PDF 附件，两种独立读取（几何分带与内容流顺序）逐行一致；${CROSS19}`;
const XLSX3 = '官方 xlsx 附件用两种独立读取方法逐格一致，且与其他省份官方文件交叉核对一致';

// expected：本地沙箱里该快照最终启用的条数（用于事后比对）。
const REQUIREMENTS_ALL = [
  { p: 'SD', checks: ['crosscheck', 'rowcheck'], reviewPdf: 'source-pdfs/SD-2027-requirements.pdf', method: null, expected: 52557 },
  { p: 'ZJ', checks: ['crosscheck', 'dualcheck'], reviewPdf: 'source-pdfs/ZJ-2027-requirements.pdf', method: null, expected: 48997 },
  { p: 'HA', checks: ['parsecheck', 'dualcheck'], method: XLSX3, expected: 54173 },
  { p: 'HE', checks: ['parsecheck', 'dualcheck'], method: XLSX3, expected: 52886 },
  { p: 'JS', checks: ['parsecheck', 'dualcheck'], method: XLSX3, expected: 50465 },
  { p: 'GD', checks: ['dualcheck'], method: '广东省教育考试院查询系统逐校详情页存档，两种独立 HTML 解析方法逐行一致，且与其他省份官方文件交叉核对一致', expected: 48025 },
  { p: 'SC', checks: ['parsecheck'], method: '上海市教育考试院全国汇总 PDF（写明适用于全国各省考生；非四川本省文件）用文字坐标和内容流顺序两种独立方法读取，逐行一致；与河南、河北、江苏、广东、山东五省官方文件交叉核对一致', expected: 40173 },
  // 贵州、山西、宁夏、云南、青海也没有本省的分专业清单，用同一份全国汇总表（与四川相同的文件、相同的读法）
  ...Object.entries({ GZ: '贵州', SX: '山西', NX: '宁夏', YN: '云南', QH: '青海' }).map(([p, name]) => ({ p, checks: ['parsecheck'], method: `上海市教育考试院全国汇总 PDF（写明适用于全国各省考生；非${name}本省文件）用文字坐标和内容流顺序两种独立方法读取，逐行一致；与四川使用的是同一份文件`, expected: 40173 })),
  // 上海：这份全国汇总表就是上海市教育考试院公布的本市文件
  { p: 'SH', checks: ['parsecheck'], method: '上海市教育考试院公布的全国汇总 PDF（本市官方文件）用文字坐标和内容流顺序两种独立方法读取，逐行一致；与四川使用的是同一份文件', expected: 40173 },
  ...Object.entries({ NM: 47190, LN: 48044, FJ: 49074, HB: 49785, HN: 50547, GX: 50273, HI: 46833 })
    .map(([p, expected]) => ({ p, checks: ['parsecheck', 'dualcheck'], method: XLSX12, expected })),
  ...Object.entries({ HL: 48264, AH: 51949, CQ: 48547, SN: 49255, XJ: 45372 })
    .map(([p, expected]) => ({ p, checks: ['dualcheck'], method: PDF12, expected })),
  { p: 'TJ', checks: ['parsecheck', 'dualcheck'], method: `天津市教育招生考试院官方 Excel 附件，两种独立读取（自写 xlsx 解析器与 .NET）逐格一致；${CROSS23}`, expected: 45092 },
  { p: 'JL', checks: ['dualcheck'], method: `吉林省教育考试院公布、阳光高考平台转载的官方 PDF 附件（考试院网站改版后原公告已不可见）；几何分带与内容流顺序两种读取逐行一致；${CROSS23}`, expected: 47485 },
  { p: 'GS', checks: ['dualcheck'], method: `甘肃省教育考试院官方 PDF 附件（官网拒绝脚本下载，文件取自阳光高考转载件，SHA-256 与官网文件一致）；几何分行与内容流文字规则两种读取逐条一致；${CROSS23}`, expected: 48247 },
  // 北京：原件只写“2027版”，没有写“及以后”。yearLabel 里注明版本；适用届别的依据见审计报告二之三十。
  { p: 'BJ', checks: ['dualcheck'], yearLabel: '2027年及以后（北京2027版，以当年公布为准）', method: '北京教育考试院官方 PDF（2027版）用坐标切栏和纯文字规则两种独立方法读取，逐行一致；与河北、山东、天津官方文件和全国汇总表交叉核对，能对上的条目只有 1 条不同（以北京原表为准）', expected: 43815 },
  { p: 'JX', checks: ['dualcheck'], method: `江西省教育考试院官方 PDF 附件；几何分行与内容流分行两种读取逐条一致；${CROSS23}`, expected: 50892 },
];
const REQUIREMENTS = provinces ? REQUIREMENTS_ALL.filter(r => provinces.includes(r.p)) : REQUIREMENTS_ALL;
if (provinces && provinces.some(p => !REQUIREMENTS_ALL.some(r => r.p === p))) { console.error('--provinces 里有不认识的省份：' + provinces.join(',')); process.exit(2); }

const PDF_ADM = '官方 PDF 用文字坐标和表格线两种独立方法切表，逐行逐字段一致，行数一致';
const XLS_ADM = '官方 xls 原件分别用 SheetJS 和 Excel 两种方式读取，逐行逐单元格一致，行数一致';
// 辽宁 2025 的原件是加密工作簿（文件名 .xlsx、实际是加密的 OLE），SheetJS 打不开：方法 A 读的是 Excel 另存的解密副本，方法 B 是 Excel 直接读原件。
const XLS_ENC_ADM = '官方加密工作簿：Excel 直接读原件，与 SheetJS 读 Excel 另存的解密副本逐行逐单元格一致，行数一致';
// 福建只有扫描件（PDF 里每页一张图）：见 deploy/extract-admissions-ocr.mjs；没通过的 192 行（含 29 行“线上无生源”）不启用。
// 湖南的原件是 zip（里面只有一个 xlsx），两种方法都读解压出的工作簿，zip 内文件的 SHA-256 记在核对结果里。
const ZIP_XLS_ADM = '官方 zip 内唯一的工作簿分别用 SheetJS 和 Excel 两种方式读取，逐行逐单元格一致，行数一致';
// 广西：投档表就是公告正文里的网页表格。内蒙古：投档查询页的数据文件（JSON）。
const HTML_ADM = '官方公告页网页表格用按行切格和按全文格子顺序重新分组两种独立方法读取，逐行逐格一致，行数一致';
const JSON_ADM = '官方投档查询页数据文件用 JSON 解析和逐对象正则扫描两种独立方法读取，逐条逐字段一致，条数一致';
const OCR_IMG_ADM = '官方长图：中文、英文 OCR 各两种比例四份读法，数字字段至少两份相同、多数一致且中英文都有；名次与分数全表单调，并落在官方一分一段表该分数的累计名次区间内；院校代号符合全表升序；院校名称在教育部本科学校名单内（分校区写法以本省选科要求名单为准）；专业组代号同校升序、选考要求和括注合规';
const OCR_ADM = '官方扫描件：中文、英文 OCR 各两种比例四份读法，数字字段多数一致且与按本表字形的像素读法一致；投档最低分不低于本科批控制线；院校代号符合全表升序；院校名称在教育部本科学校名单内、括注完整；选考要求合规且同一专业组代号全表一致';
const ADMISSIONS = [
  { p: 'BJ', y: 2026, method: PDF_ADM, expected: 1597 }, { p: 'BJ', y: 2025, method: PDF_ADM, expected: 1397 },
  { p: 'SD', y: 2026, method: XLS_ADM, expected: 23852 }, { p: 'SD', y: 2025, method: XLS_ADM, expected: 21380 },
  { p: 'ZJ', y: 2026, method: XLS_ADM, expected: 17403 },
  { p: 'GD', y: 2026, method: PDF_ADM, expected: 6043 }, { p: 'GD', y: 2025, method: PDF_ADM, expected: 5137 },
  { p: 'HE', y: 2026, method: XLS_ADM, expected: 27283 }, { p: 'HE', y: 2025, method: XLS_ADM, expected: 25845 },
  { p: 'JS', y: 2026, method: PDF_ADM, expected: 5103 }, { p: 'JS', y: 2025, method: PDF_ADM, expected: 4306 },
  { p: 'LN', y: 2026, method: XLS_ADM, expected: 15014 }, { p: 'LN', y: 2025, method: XLS_ENC_ADM, expected: 14440 },
  { p: 'FJ', y: 2026, method: OCR_ADM, expected: 4396 },
  // 2026-12 第二批（审计报告二之二十四）：expected = 记录数 − 机器比对标出的条数
  { p: 'HL', y: 2026, method: XLS_ADM, expected: 4702 }, { p: 'HL', y: 2025, method: XLS_ADM, expected: 4007 },
  { p: 'HN', y: 2026, method: ZIP_XLS_ADM, expected: 6253 },
  { p: 'NM', y: 2026, method: JSON_ADM, expected: 4939 }, { p: 'NM', y: 2025, method: JSON_ADM, expected: 3749 },
  { p: 'GX', y: 2026, method: HTML_ADM, expected: 5858 },
  { p: 'CQ', y: 2026, method: PDF_ADM, expected: 16529 }, { p: 'CQ', y: 2025, method: PDF_ADM, expected: 15487 },
  { p: 'HI', y: 2026, method: XLS_ADM, expected: 2958 },
  { p: 'AH', y: 2026, method: OCR_IMG_ADM, expected: 5596 },
  // 2026-12 第三批（审计报告二之二十五）：湖北只用 2026 年（2025 年投档表只有图片）
  { p: 'HB', y: 2026, method: PDF_ADM, expected: 5331 },
  { p: 'GZ', y: 2026, method: PDF_ADM, expected: 24859 }, { p: 'GZ', y: 2025, method: PDF_ADM, expected: 24406 },
  { p: 'SX', y: 2026, method: PDF_ADM, expected: 6239 }, { p: 'SX', y: 2025, method: PDF_ADM, expected: 5125 },
];
const SD_REVIEWS = 'source-data/reviews-sandbox-SD-2026-12-04.json';

// ---------------------------------------------------------------- 工具
const run = (label, list) => {
  const started = Date.now();
  const r = spawnSync(process.execPath, list, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  if (r.status !== 0) { console.error(`\n[失败] ${label}\n  node ${list.join(' ')}\n已完成的步骤不用重做，修好后重新运行本脚本即可。`); process.exit(1); }
  console.log(`  （${label} 用时 ${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
};
const node = (...rest) => ['--experimental-sqlite', ...rest];
const big = (...rest) => ['--experimental-sqlite', '--max-old-space-size=4096', ...rest];

// 事先确认所有文件都在，免得导到一半才发现缺文件。
const need = [];
if (only !== 'admissions') {
  for (const r of REQUIREMENTS) {
    need.push(`source-data/requirements_${r.p}_2027_bachelor.json`, ...r.checks.map(c => `source-data/${c}-${r.p}-2027.json`));
  }
}
if (only !== 'requirements') {
  for (const a of ADMISSIONS) need.push(`source-data/admissions_${a.p}_${a.y}.json`, `source-data/dualcheck-${a.p}-${a.y}-admissions.json`);
}
const missing = need.filter(f => !fs.existsSync(path.join(ROOT, f)));
if (missing.length) { console.error('缺少数据文件：\n  ' + missing.join('\n  ')); process.exit(2); }

// ---------------------------------------------------------------- 1. 迁移与账号
console.log('== 1. 数据库迁移');
run('迁移', node('deploy/migrate.mjs', dbPath));
{
  const db = createD1(dbPath);
  if (byAdmin) {
    const admins = (await db.prepare("SELECT u.login_name FROM user_roles r JOIN users u ON u.id = r.user_id WHERE r.role = 'admin'").all()).results || [];
    if (admins.length !== 1) { db.close(); console.error(`--by-admin 需要库里正好有一个管理员账号，现在有 ${admins.length} 个。请改用 --by <登录名>。`); process.exit(2); }
    by = admins[0].login_name;
    console.log('== 审核人：库里的管理员账号');
  }
  const user = (await db.prepare('SELECT id FROM users WHERE login_name = ?').bind(by).all()).results?.[0];
  db.close();
  if (!user) { console.error(`数据库里没有登录名“${by}”。请先在网站上注册这个账号，再运行本脚本。`); process.exit(2); }
}
if (!args.includes('--no-roles')) {
  console.log(`== 授予 ${byAdmin ? '管理员账号' : by} 审核员和管理员角色`);
  run('授予审核员', node('deploy/grant-role.mjs', dbPath, by, 'fact_reviewer'));
  run('授予管理员', node('deploy/grant-role.mjs', dbPath, by, 'admin'));
}

// ---------------------------------------------------------------- 2. 选科要求
if (only !== 'admissions') {
  console.log(`\n== 2. 选科要求（${REQUIREMENTS.length} 省）`);
  for (const r of REQUIREMENTS) {
    const label = `${r.p}-2027-requirements`;
    console.log(`\n--- ${label}`);
    run(`${r.p} 导入`, big('deploy/import-requirements.mjs', dbPath, `source-data/requirements_${r.p}_2027_bachelor.json`,
      '--label', label, '--year-label', r.yearLabel || '2027年及以后', '--version', VERSION,
      ...r.checks.flatMap(c => ['--checks', `source-data/${c}-${r.p}-2027.json`]),
      ...(r.reviewPdf ? ['--review-pdf', r.reviewPdf] : [])));
    // 山东：先迁移沙箱里逐页人工核对过的结论，剩下的再机器启用
    if (r.p === 'SD' && fs.existsSync(path.join(ROOT, SD_REVIEWS))) {
      run('山东人工核对结论迁移', node('deploy/carry-reviews.mjs', 'import', dbPath, SD_REVIEWS, by));
    }
    run(`${r.p} 启用`, node('deploy/approve-machine-checked.mjs', dbPath, '--label', label, '--by', by, ...(r.method ? ['--method', r.method] : [])));
  }
}

// ---------------------------------------------------------------- 3. 历史投档
if (only !== 'requirements') {
  console.log(`\n== 3. 历史投档（${ADMISSIONS.length} 份）`);
  for (const a of ADMISSIONS) {
    const label = `${a.p}-${a.y}-admissions`;
    console.log(`\n--- ${label}`);
    run(`${label} 导入`, big('deploy/import-admissions.mjs', dbPath, `source-data/admissions_${a.p}_${a.y}.json`,
      '--label', label, '--checks', `source-data/dualcheck-${a.p}-${a.y}-admissions.json`, '--version', VERSION));
    run(`${label} 启用`, node('deploy/approve-machine-checked.mjs', dbPath, '--label', label, '--by', by, '--method', a.method));
  }
}

// ---------------------------------------------------------------- 4. 核对
console.log('\n== 4. 核对：每个快照启用的条数（和本地沙箱比）');
const db = createD1(dbPath);
const rows = (await db.prepare(`SELECT s.id, s.status, COUNT(f.id) AS active,
    (SELECT COUNT(*) FROM official_fact_candidates c WHERE c.snapshot_id = s.id AND c.review_status = 'pending') AS pending
  FROM official_fact_snapshots s LEFT JOIN official_facts f ON f.snapshot_id = s.id AND f.active = 1
  GROUP BY s.id`).all()).results;
db.close();
const byLabel = new Map(rows.map(r => [r.id.replace(/^snapshot:/, '').replace(/@.*$/, ''), r]));
const plan = [
  ...(only !== 'admissions' ? REQUIREMENTS.map(r => [`${r.p}-2027-requirements`, r.expected]) : []),
  ...(only !== 'requirements' ? ADMISSIONS.map(a => [`${a.p}-${a.y}-admissions`, a.expected]) : []),
];
let differ = 0;
let total = 0;
for (const [label, expected] of plan) {
  const row = byLabel.get(label);
  const active = row?.active || 0;
  total += active;
  const ok = active === expected;
  if (!ok) differ++;
  console.log(`${ok ? '  ok ' : ' [!] '} ${label.padEnd(24)} 启用 ${String(active).padStart(6)}  沙箱 ${String(expected).padStart(6)}  待人工 ${row?.pending ?? '-'}  ${row?.status || '未导入'}`);
}
console.log(`\n合计启用 ${total} 条。${differ ? `${differ} 个快照和沙箱条数不同，见上面标 [!] 的行。` : '全部与沙箱一致。'}`);
console.log('下一步：systemctl restart shengxue-api，然后打开网站“数据覆盖”或 /api/data-coverage 确认各省显示已开通。');
process.exit(differ ? 3 : 0);
