/**
 * 从省级教育考试院官网下载历史投档表原件，记录来源和 SHA-256。
 * 只允许官方域名（见 OFFICIAL_HOSTS）；第三方转载站一律拒绝。
 *
 * 用法：
 *   node deploy/fetch-admission-source.mjs <省份代码> <文件URL> --page <公告页URL> --publisher <发布单位> \
 *     --published YYYY-MM-DD --title <公告标题> --year 2026 [--as 保存文件名]
 * 文件存到 source-data/raw-admissions/<省份代码>/，来源写进同目录 SOURCES.json（同一 URL 再下载会覆盖该条记录）。
 * 已有文件时只重新计算哈希并比对，可用于上线前复核官方文件是否变化：加 --verify。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const OFFICIAL_HOSTS = {
  BJ: ['www.bjeea.cn', 'bjeea.cn'],
  SD: ['www.sdzk.cn', 'sdzk.cn'],
  ZJ: ['www.zjzs.net', 'zjzs.net'],
  HA: ['www.haeea.cn', 'haeea.cn', 'jyt.henan.gov.cn'],
  GD: ['eea.gd.gov.cn', 'edu.gd.gov.cn'],
  HE: ['www.hebeea.edu.cn', 'hebeea.edu.cn', 'file.hebeea.edu.cn', 'jyt.hebei.gov.cn'],
  JS: ['www.jseea.cn', 'jseea.cn', 'jyt.jiangsu.gov.cn'],
  SC: ['www.sceea.cn', 'sceea.cn', 'edu.sc.gov.cn'],
  // 第二阶段（2026-12）：其余省份的省级教育考试院 / 招生考试机构官网
  TJ: ['www.zhaokao.net', 'zhaokao.net'], SX: ['www.sxkszx.cn', 'sxkszx.cn'], NM: ['www.nm.zsks.cn', 'nm.zsks.cn'],
  LN: ['www.lnzsks.com', 'lnzsks.com'], JL: ['www.jleea.com.cn', 'jleea.com.cn'], HL: ['www.lzk.hl.cn', 'lzk.hl.cn'],
  SH: ['www.shmeea.edu.cn', 'shmeea.edu.cn'], AH: ['www.ahzsks.cn', 'ahzsks.cn'], FJ: ['www.eeafj.cn', 'eeafj.cn'],
  JX: ['www.jxeea.cn', 'jxeea.cn'], HB: ['www.hbea.edu.cn', 'hbea.edu.cn', 'jyt.hubei.gov.cn'], HN: ['www.hneao.cn', 'hneao.cn', 'www.hneeb.cn', 'hneeb.cn', 'jyt.hunan.gov.cn'],
  GX: ['www.gxeea.cn', 'gxeea.cn'], HI: ['ea.hainan.gov.cn'], CQ: ['www.cqksy.cn', 'cqksy.cn'],
  GZ: ['zsksy.guizhou.gov.cn'], YN: ['www.ynzs.cn', 'ynzs.cn'], XZ: ['zsks.edu.xizang.gov.cn'],
  SN: ['www.sneac.com', 'sneac.com'], GS: ['www.ganseea.cn', 'ganseea.cn'], QH: ['www.qhjyks.com', 'qhjyks.com'],
  NX: ['www.nxjyks.cn', 'nxjyks.cn'], XJ: ['www.xjzk.gov.cn', 'xjzk.gov.cn'],
};

const [code, fileUrl, ...rest] = process.argv.slice(2);
const opt = name => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : ''; };
if (!code || !fileUrl || !opt('page') || !opt('publisher') || !opt('published')) {
  console.error('用法：fetch-admission-source.mjs <省份代码> <文件URL> --page <公告页> --publisher <发布单位> --published YYYY-MM-DD --title <标题> --year <年份> [--as 文件名] [--verify]');
  process.exit(1);
}
for (const u of [fileUrl, opt('page')]) {
  const host = new URL(u).hostname;
  if (!OFFICIAL_HOSTS[code]?.includes(host)) throw new Error(`${host} 不在 ${code} 的官方域名白名单里，拒绝下载`);
}
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'source-data', 'raw-admissions', code);
fs.mkdirSync(dir, { recursive: true });
const name = opt('as') || decodeURIComponent(new URL(fileUrl).pathname.split('/').pop());
const target = path.join(dir, name);
const res = await fetch(fileUrl, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124' } });
if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
const sha256 = createHash('sha256').update(buf).digest('hex');
if (rest.includes('--verify') && fs.existsSync(target)) {
  const local = createHash('sha256').update(fs.readFileSync(target)).digest('hex');
  console.log(local === sha256 ? `一致：${name} ${sha256}` : `不一致！本地 ${local}，官网 ${sha256}`);
  process.exit(local === sha256 ? 0 : 2);
}
fs.writeFileSync(target, buf);
const sourcesPath = path.join(dir, 'SOURCES.json');
const sources = fs.existsSync(sourcesPath) ? JSON.parse(fs.readFileSync(sourcesPath, 'utf8')) : [];
const entry = {
  file: name, url: fileUrl, page: opt('page'), title: opt('title'), publisher: opt('publisher'), published: opt('published'),
  year: Number(opt('year')) || null, bytes: buf.length, sha256, contentType: res.headers.get('content-type'), fetchedAt: new Date().toISOString(),
};
const next = sources.filter(s => s.url !== fileUrl).concat(entry);
fs.writeFileSync(sourcesPath, JSON.stringify(next, null, 2) + '\n');
console.log(`已保存 ${target}（${buf.length} 字节，SHA-256 ${sha256}）`);
