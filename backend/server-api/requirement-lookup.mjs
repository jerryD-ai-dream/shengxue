/**
 * 免费选科要求查询（xuanke.html）：按选科组合、按学校、按专业三种查法。
 * 只读已启用的官方选科要求，和高一报告用同一份缓存、同一套判断，不调用 AI，不需要登录。
 */
import { appliesTo, canApply, combinations, loadRequirements, maskOf, modeFor } from './selection-analysis.mjs';
import { DIRECTIONS } from './selection-directions.mjs';

const MAX_ROWS = 200, MAX_NAMES = 30;
const norm = value => String(value || '').replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, '').toLowerCase();

export class LookupInputError extends Error {}

export async function lookupRequirements(db, { province, by, combo, q }) {
  if (!/^[A-Z]{2}$/.test(province || '')) throw new LookupInputError('请先选择高考报名地。');
  if (!['combo', 'school', 'major'].includes(by)) throw new LookupInputError('查询方式不对，请刷新页面再试。');
  const mode = modeFor(province), combos = combinations(mode);
  if (combo && !combos.includes(combo)) throw new LookupInputError('这个组合不在本省的选科方式里。');
  if (by === 'combo' && !combo) throw new LookupInputError('请先选好三门。');
  const keyword = norm(q);
  if (by !== 'combo' && (keyword.length < 2 || keyword.length > 40)) throw new LookupInputError('请输入 2 到 40 个字。');

  const { programs, sources } = await loadRequirements(db, province);
  if (!programs.length) throw new LookupInputError('这个省份的选科要求还没有开通查询。');
  const source = sources[0];
  const out = {
    by, province, combo: combo || null,
    source: { publisher: source.publisher, title: source.title, url: source.url },
    // 有的省只写了版本号，没有写以后各届是否适用（目前是北京），页面上要提示。
    versionOnly: province === 'BJ' && appliesTo(programs[0].scope, 2028),
  };
  const mask = combo ? maskOf(combo) : null;
  const ok = item => (mask === null || item.mask === null ? null : canApply(item.mask, mask));

  if (by === 'combo') {
    const known = programs.filter(item => item.mask !== null);
    const byDirection = new Map(DIRECTIONS.map(item => [item.id, { name: item.name, total: 0, ok: 0 }]));
    let eligible = 0;
    for (const item of known) {
      const can = canApply(item.mask, mask);
      if (can) eligible++;
      const row = byDirection.get(item.dir);
      if (row) { row.total++; if (can) row.ok++; }
    }
    const directions = [...byDirection.values()].filter(row => row.total).sort((a, b) => a.ok / a.total - b.ok / b.total || b.total - a.total);
    return { ...out, total: known.length, eligible, directions };
  }

  const row = item => ({ school: item.inst, major: item.prog, requirement: item.requirement, ok: ok(item), locator: item.locator });
  if (by === 'school') {
    const names = [...new Set(programs.map(item => item.inst))];
    const exact = names.find(name => norm(name) === keyword);
    const hits = exact ? [exact] : names.filter(name => norm(name).includes(keyword));
    if (hits.length !== 1) return { ...out, names: hits.slice(0, MAX_NAMES), nameTotal: hits.length };
    const rows = programs.filter(item => item.inst === hits[0]);
    // 名字被别的学校包含时（如“北京大学”和“北京大学医学部”），把相近的也列出来，免得漏看。
    const similar = names.filter(name => name !== hits[0] && norm(name).includes(keyword)).slice(0, 10);
    return { ...out, school: hits[0], similar, total: rows.length, eligible: mask === null ? null : rows.filter(ok).length, rows: rows.slice(0, MAX_ROWS).map(row) };
  }

  const rows = programs.filter(item => norm(item.prog).includes(keyword));
  const groups = new Map();
  for (const item of rows) {
    const group = groups.get(item.mask) || { requirement: item.requirement, count: 0, ok: ok(item) };
    group.count++; groups.set(item.mask, group);
  }
  return {
    ...out, total: rows.length, eligible: mask === null ? null : rows.filter(ok).length,
    groups: [...groups.values()].sort((a, b) => b.count - a.count),
    rows: rows.slice(0, MAX_ROWS).map(row),
  };
}
