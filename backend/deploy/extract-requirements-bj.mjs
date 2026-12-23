/**
 * 从北京教育考试院《普通高校本科专业选考科目要求（2027版）》PDF 提取逐专业选科要求（本科）。
 *
 * 原表只有四列：院校名称、专业代码、专业名称、选考科目要求（没有院校代码）。
 * 两种互相独立的读法，逐行比对：
 * 方法 A（只看坐标）：同一高度的字是一行，按 x 位置切成四栏。专业代码后面紧跟长专业名时，按“代码只由数字和大写字母组成”在栏内断开。
 * 方法 B（只看文字）：不看坐标，把整页文字按 PDF 内容流顺序连成一串，用“院校名 + 代码 + 专业名 + 标准选考写法”的规则逐条切开。
 * 两种方法每页的行数、每行的四个字段都必须一致；不一致的行加标记，不参与批量启用。
 *
 * 用法：PDFJS_PATH=<pdfjs-dist/legacy/build/pdf.mjs> node deploy/extract-requirements-bj.mjs
 *   输出 source-data/requirements_BJ_2027_bachelor.json 和 source-data/dualcheck-BJ-2027.json。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const root = fileURLToPath(new URL('..', import.meta.url));
const FILE = path.join(root, 'source-data/raw-requirements/BJ/BJ-2027-requirements.pdf');
const SUBJECT = { 物理: '物理', 化学: '化学', 生物: '生物', 思想政治: '政治', 历史: '历史', 地理: '地理' };
const NAME = Object.keys(SUBJECT).join('|');
const REQ_SRC = `不限选考科目|(?:${NAME})(?:\\+(?:${NAME}))*\\((?:必须选考|均须选考)\\)`;
const COLS = ['inst', 'code', 'prog', 'req'];
const norm = s => s.replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');

function parseReq(raw) {
  if (raw === '不限选考科目') return { operator: 'unrestricted', subjects: [] };
  const m = raw.match(new RegExp(`^((?:${NAME})(?:\\+(?:${NAME}))*)\\((必须|均须)选考\\)$`));
  if (!m) return null;
  const subjects = m[1].split('+').map(s => SUBJECT[s]);
  if (new Set(subjects).size !== subjects.length || (m[2] === '必须') !== (subjects.length === 1)) return null;
  return { operator: 'all', subjects };
}

function methodA(items) {
  const lines = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    let l = lines.find(l => Math.abs(l.y - y) < 2); if (!l) lines.push(l = { y, gs: [] });
    l.gs.push({ x, t: it.str });
  }
  const rows = [], rest = [];
  for (const l of lines.sort((a, b) => b.y - a.y)) {
    const cell = (a, b) => norm(l.gs.filter(g => g.x >= a && g.x < b).sort((p, q) => p.x - q.x).map(g => g.t).join(''));
    const row = { inst: cell(0, 265), code: cell(265, 375), prog: cell(375, 585), req: cell(585, 9999) };
    const m = row.code.match(/^([0-9A-Z]+)(.+)$/);
    if (m && /[^0-9A-Z]/.test(m[2][0])) { row.code = m[1]; row.prog = m[2] + row.prog; }
    const text = COLS.map(c => row[c]).join('');
    if (/^第\d+页，共\d+页$/.test(text) || text === '院校名称专业代码专业名称选考科目要求' || text === '普通高校本科专业选考科目要求(2027版)') continue;
    if (COLS.every(c => row[c]) && /^[0-9A-Z]+$/.test(row.code)) rows.push(row); else rest.push(text);
  }
  return { rows, rest };
}

function methodB(items) {
  let text = norm(items.map(i => i.str).join(''));
  text = text.replace(/第\d+页，共\d+页/g, '').replace('普通高校本科专业选考科目要求(2027版)', '').replace('院校名称专业代码专业名称选考科目要求', '');
  const re = new RegExp(`([^0-9]+?)([0-9]{3,}[A-Z]*)(.+?)(${REQ_SRC})`, 'gy');
  const rows = []; let m, end = 0;
  while ((m = re.exec(text))) { rows.push({ inst: m[1], code: m[2], prog: m[3], req: m[4] }); end = re.lastIndex; }
  return { rows, rest: text.slice(end) };
}

if (!isMainThread) {
  const pdfjs = await import(pathToFileURL(workerData.pdfjs).href);
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(FILE)), useSystemFonts: true, verbosity: 0 }).promise;
  const out = [];
  for (let page = workerData.start; page <= pdf.numPages; page += workerData.step) {
    const p = await pdf.getPage(page);
    const items = (await p.getTextContent()).items;
    out.push({ page, A: methodA(items), B: methodB(items) });
    p.cleanup();
  }
  parentPort.postMessage({ numPages: pdf.numPages, out });
} else {
  if (!process.env.PDFJS_PATH) { console.error('请设置环境变量 PDFJS_PATH，指向 pdfjs-dist 的 legacy/build/pdf.mjs'); process.exit(2); }
  const S = JSON.parse(fs.readFileSync(path.join(root, 'source-data/raw-requirements/sources.json'), 'utf8')).BJ;
  const sha = createHash('sha256').update(fs.readFileSync(FILE)).digest('hex');
  if (S.files[0].sha256 !== sha) throw new Error('PDF 哈希和 sources.json 记录的不一致');
  const step = Math.max(1, Math.min(6, os.cpus().length - 2));
  const parts = await Promise.all(Array.from({ length: step }, (_, i) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { start: i + 1, step, pdfjs: process.env.PDFJS_PATH } });
    w.once('message', resolve); w.once('error', reject);
  })));
  const pages = parts.flatMap(p => p.out).sort((a, b) => a.page - b.page);
  if (pages.length !== parts[0].numPages) throw new Error('页数不对');

  const records = [], issues = {}, pageProblems = [], leftovers = [];
  let agreed = 0, rowsA = 0, rowsB = 0;
  const checkedAt = new Date().toISOString().slice(0, 10);
  for (const { page, A, B } of pages) {
    rowsA += A.rows.length; rowsB += B.rows.length;
    if (A.rows.length !== B.rows.length) pageProblems.push({ page, aRows: A.rows.length, bRows: B.rows.length });
    if (A.rest.length || B.rest) leftovers.push({ page, a: A.rest, b: B.rest });
    A.rows.forEach((row, n) => {
      const id = `BJ-2027-p${page}-${n + 1}`;
      const rule = parseReq(row.req);
      records.push({
        id, province: 'BJ', year: 2027, batch: '普通类本科（2027版选考要求）', subjectTrack: '3+3',
        institution: { name: row.inst }, program: { code: row.code, name: row.prog },
        operator: rule?.operator || 'unknown', subjects: rule?.subjects || [], originalRequirement: row.req,
        source: {
          url: S.files[0].url, notice: S.notice, publisher: S.publisher, title: S.title, publishedAt: S.published,
          locator: `《${S.title}》PDF第${page}页第${n + 1}行，院校${row.inst}，专业代码${row.code}`, checkedAt, status: 'machine_checked', sourcePage: page,
        },
      });
      if (!rule) (issues[id] ||= []).push('选考要求写法无法识别');
      const b = B.rows[n];
      if (b && COLS.every(c => b[c] === row[c])) agreed++;
      else (issues[id] ||= []).push(`两种读法不一致：坐标=${COLS.map(c => row[c]).join('|')}；文字=${b ? COLS.map(c => b[c]).join('|') : '（无）'}`);
    });
  }
  const byKey = new Map();
  for (const r of records) {
    const k = `${r.institution.name}|${r.program.code}|${r.program.name}`;
    const first = byKey.get(k);
    if (!first) { byKey.set(k, r); continue; }
    if (first.originalRequirement === r.originalRequirement) (issues[r.id] ||= []).push(`重复行（与 ${first.id} 相同）`);
    else { (issues[r.id] ||= []).push(`同一专业要求不一致（${first.id}）`); (issues[first.id] ||= []).push(`同一专业要求不一致（${r.id}）`); }
  }
  const meta = {
    recordType: 'program_requirement', provinceCode: 'BJ', year: 2027,
    scope: '北京教育考试院公布的2027版本科专业选考科目要求。文件写明的是“2027版”，没有写“2027年及以后”；2028、2029年高考按现行版本参考，以当年公布的为准。',
    sourceFile: path.basename(FILE), sourceSha256: sha, sourcePages: pages.length, recordCount: records.length,
    extractedAt: new Date().toISOString(), verificationStatus: 'machine_checked',
    extraction: 'deploy/extract-requirements-bj.mjs（坐标切栏 + 纯文字规则双方法比对）',
    limitations: [
      '原表注明：实际在京招生的院校和专业以2027年公布的招生专业目录为准。',
      '原表没有院校代码，同名院校只能按名称区分。',
      '本表不含计划、校区、学费、体检、单科、语种、特殊类型资格或录取结果。',
    ],
  };
  fs.writeFileSync(path.join(root, 'source-data/requirements_BJ_2027_bachelor.json'), JSON.stringify({ meta, records }, null, 1));
  const summary = { province: 'BJ', pages: pages.length, rowsA, rowsB, records: records.length, bothMethodsAgree: agreed, flagged: Object.keys(issues).length, pagesWithLayoutProblems: pageProblems.length };
  fs.writeFileSync(path.join(root, 'source-data/dualcheck-BJ-2027.json'), JSON.stringify({ checkedAt: new Date().toISOString(), summary, pageProblems, leftovers, issues }, null, 1));
  console.log(JSON.stringify(summary, null, 1));
  console.log('没归入任何一行的文字：', JSON.stringify(leftovers.slice(0, 12)));
  console.log('标记示例：', JSON.stringify(Object.entries(issues).slice(0, 12), null, 1));
}
