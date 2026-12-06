/**
 * 各省选科要求表的表头写法不同（院校代码/学校代码、选考科目要求/考试科目要求……），这里统一认列。
 * 提取（extract-requirements-xlsx.mjs）和核对（dualcheck-xlsx.mjs）共用，保证两边认的是同一列。
 */
export const HEADER_NAMES = {
  instCode: ['院校代码', '学校代码'],
  instName: ['院校名称', '学校名称'],
  progCode: ['专业代码', '招生专业代码'],
  progName: ['专业名称', '招生专业名称', '专业（类）名称', '专业(类)名称'],
  level: ['层次'],
  req: ['选考科目要求', '考试科目要求'],
};
const REQUIRED = ['instName', 'progName', 'req'];

// rows: [{ r, cells }]。表头行是“某一格正好等于院校名称（或同义）且某一格正好等于选考要求（或同义）”的第一行。
export function findHeader(rows) {
  const at = rows.findIndex(row => {
    const cells = row.cells.map(c => String(c ?? '').trim());
    return REQUIRED.every(k => HEADER_NAMES[k].some(n => cells.includes(n)));
  });
  if (at < 0) throw new Error('找不到表头（需要院校名称、专业名称、选考/考试科目要求三列）');
  const cells = rows[at].cells.map(c => String(c ?? '').trim());
  const C = {};
  for (const [k, names] of Object.entries(HEADER_NAMES)) { const i = cells.findIndex(c => names.includes(c)); if (i >= 0) C[k] = i; }
  return { at, C };
}

// 选考要求的标准写法（教育部 2027 通用版）：“不提科目要求”或“物理,化学(2门科目考生均须选考方可报考)”。
// 科目之间的分隔各省不同（, ， 、），括号有全角半角之分，折行拼接后可能多出空格：先规整再认。
const SUBJECT = { 物理: '物理', 化学: '化学', 生物: '生物', 生物学: '生物', 思想政治: '政治', 政治: '政治', 历史: '历史', 地理: '地理' };
export function parseStandardRequirement(raw) {
  const text = String(raw || '').replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')').replace(/[，、]/g, ',');
  if (text === '不提科目要求') return { operator: 'unrestricted', subjects: [], text };
  const m = text.match(/^([^()]+)\((\d)门科目考生(均须|必须)选考方可报考\)$/);
  if (!m) return { error: '选考要求写法无法识别', text };
  const names = m[1].split(',');
  const subjects = names.map(s => SUBJECT[s]);
  if (subjects.some(s => !s)) return { error: '含无法识别的科目：' + names.join(','), text };
  if (subjects.length !== Number(m[2])) return { error: `科目数与“${m[2]}门”不一致`, text };
  if ((m[3] === '必须') !== (subjects.length === 1)) return { error: '“必须/均须”与门数不对应', text };
  return { operator: 'all', subjects, text };
}

// 表头之后又出现一行表头（如福建表末尾的军队院校部分，换成了“首选科目/再选科目”两列、院校名称合并单元格），
// 说明后面是另一种格式的分表：提取和核对都在这一行停下，不混进主表。
export const isRepeatHeader = cells => cells.some(c => HEADER_NAMES.instName.includes(String(c ?? '').trim()));

// SheetJS 读 xls/xlsx，输出与 readXlsx 相同的 [{ name, rows: [{ r, cells }] }]。只用于 .xls（xlsx 用自写解析器）。
export async function readWithSheetJS(file) {
  const { createRequire } = await import('node:module');
  const dir = (process.env.SHEETJS_DIR || '').replace(/\\/g, '/').replace(/\/?$/, '/');
  if (dir === '/') throw new Error('读 .xls 需要环境变量 SHEETJS_DIR（装有 xlsx 包的目录）');
  const XLSX = createRequire(dir)('xlsx');
  const wb = XLSX.readFile(file, { cellText: true, cellDates: false });
  return wb.SheetNames.map(name => {
    const ws = wb.Sheets[name];
    // 从 A1 开始取（range 指定成 0），行号与 Excel 一致。
    const grid = ws['!ref'] ? XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true, range: 0 }) : [];
    const rows = grid.map((cells, i) => ({ r: i + 1, cells: cells.map(v => String(v ?? '').replace(/[\t\r\n]/g, ' ')) }));
    return { name, rows: trimRows(rows) };
  });
}

// 两种读法写 TSV 前都做同样的规整：去掉行尾空格子、去掉整行为空的行。
export function trimRows(rows) {
  return rows.map(row => { const cells = [...row.cells]; while (cells.length && !String(cells.at(-1)).trim()) cells.pop(); return { r: row.r, cells }; })
    .filter(row => row.cells.length);
}
