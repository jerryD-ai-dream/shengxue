/**
 * 广东没有发布整表附件，只有广东省教育考试院的官方查询系统（https://www.eeagd.edu.cn/xkcx2027/）。
 * 本脚本按地区取全部院校清单，再逐校保存详情页原文（HTML），作为原始依据存档；可中断后续跑（已保存的跳过）。
 * 用法：node deploy/collect-requirements-gd.mjs [--concurrency 3]
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = root + 'source-data/raw-requirements/GD/';
const htmlDir = dir + 'html/';
fs.mkdirSync(htmlDir, { recursive: true });
const BASE = 'https://www.eeagd.edu.cn/xkcx2027/';
const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36', Referer: BASE };
const AREAS = ['11', '12', '13', '14', '15', '21', '22', '23', '31', '32', '33', '34', '35', '36', '37', '41', '42', '43', '44', '45', '46', '50', '51', '52', '53', '54', '61', '62', '63', '64', '65'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function retry(fn, label) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= 4) throw new Error(`${label} 失败：${e.message}`); await sleep(2000 * i); }
  }
}

const schools = new Map();
for (const ssdm of AREAS) {
  const list = await retry(async () => {
    const r = await fetch(BASE + 'GetYxxxServlet', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: new URLSearchParams({ ssdm, sxkm: '', kskms: '', xkml: '', qttj: '', cxtj: '' }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.json()).yxs;
  }, '院校清单 ' + ssdm);
  for (const s of list) schools.set(s.yxdm, s);
  await sleep(300);
}
fs.writeFileSync(dir + 'schools.json', JSON.stringify({ collectedAt: new Date().toISOString(), count: schools.size, schools: [...schools.values()] }, null, 1));
console.log(`院校清单：${schools.size} 所`);

const todo = [...schools.values()].filter(s => !fs.existsSync(htmlDir + s.yxdm + '.html'));
const conc = Number(process.argv[process.argv.indexOf('--concurrency') + 1]) || 3;
let done = 0, failed = [];
async function worker() {
  while (todo.length) {
    const s = todo.shift();
    try {
      const html = await retry(async () => {
        const url = `${BASE}xxdetail.jsp?yxdm=${s.yxdm}&yxmc=${encodeURI(encodeURI(s.yxmc))}&sxkm=&kskms=&qttj=&cxtj=&xkml=`;
        const r = await fetch(url, { headers });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const t = await r.text();
        if (!t.includes('学校代码') || !t.includes(s.yxdm)) throw new Error('页面内容不完整');
        return t;
      }, '详情页 ' + s.yxdm);
      fs.writeFileSync(htmlDir + s.yxdm + '.html', html);
    } catch (e) { failed.push(s.yxdm + ' ' + e.message); }
    if (++done % 200 === 0) console.log(`  已保存 ${done}，剩余 ${todo.length}`);
    await sleep(250);
  }
}
await Promise.all(Array.from({ length: conc }, worker));
console.log(`完成。本次保存 ${done - failed.length} 页，失败 ${failed.length}`);
if (failed.length) console.log(failed.slice(0, 20).join('\n'));
