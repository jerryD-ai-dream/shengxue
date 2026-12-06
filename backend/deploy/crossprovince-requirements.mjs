/**
 * 跨省一致性核对（第三道、来源互相独立的核对）：2027 年起的选科要求是高校按全国统一指引报送的，
 * 广东的公告也写明“为高校在所有实施高考综合改革省份的选科要求”。所以同一所学校的同一专业，在不同省份的官方文件里应当相同。
 * 按“院校名称 + 专业名称”对齐，比较“必选科目集合”。只报告，不改数据；不一致率高说明某一省的提取可能有问题。
 * 用法：node deploy/crossprovince-requirements.mjs HA HE JS GD SD ZJ --out source-data/crossprovince-2027.json
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : '';
const codes = args.filter((a, i) => /^[A-Z]{2}$/.test(a) && args[i - 1] !== '--out');
const norm = r => r.operator === 'unrestricted' ? '不限' : [...r.subjects].sort().join('+');
const byProvince = {};
for (const c of codes) {
  const { records } = JSON.parse(fs.readFileSync(`${root}source-data/requirements_${c}_2027_bachelor.json`, 'utf8'));
  const m = new Map();
  // 浙江用本省自己的院校代号，所以按院校名称对齐（全角括号统一为半角、去掉空格；括号内容保留，例如“中国矿业大学(北京)”是另一所学校）。
  const key = s => s.replace(/（/g, '(').replace(/）/g, ')').replace(/\s/g, '');
  for (const r of records) { const k = key(r.institution.name) + '|' + key(r.program.name); if (!m.has(k)) m.set(k, norm(r)); }
  byProvince[c] = m;
}
const pairs = {}, samples = {};
for (const a of codes) for (const b of codes) {
  if (a >= b) continue;
  let shared = 0, differ = 0; const list = [];
  for (const [k, v] of byProvince[a]) { if (!byProvince[b].has(k)) continue; shared++; if (byProvince[b].get(k) !== v) { differ++; if (list.length < 15) list.push(`${k}：${a}=${v} / ${b}=${byProvince[b].get(k)}`); } }
  pairs[`${a}-${b}`] = { shared, differ, agreeRate: shared ? +(1 - differ / shared).toFixed(4) : null };
  samples[`${a}-${b}`] = list;
}
console.table(pairs);
if (out) fs.writeFileSync(root + out, JSON.stringify({ checkedAt: new Date().toISOString(), method: '院校代码+专业名称对齐，比较必选科目集合', pairs, samples }, null, 1));
