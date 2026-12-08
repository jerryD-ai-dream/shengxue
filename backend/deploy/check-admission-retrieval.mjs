/**
 * 检查高三（admission 阶段）报告能否检索到已启用的历史投档事实：直接调用报告用的 buildServerEvidencePack。
 * 用法：node --experimental-sqlite deploy/check-admission-retrieval.mjs <db> <省份代码> <目标1> [目标2 ...]
 */
import { createD1 } from './d1-shim.mjs';
import { buildServerEvidencePack, sanitizeFamilyProfile } from '../server-api/evidence-repository.mjs';

const [dbPath, provinceCode, ...targets] = process.argv.slice(2);
if (!dbPath || !provinceCode || !targets.length) { console.error('用法：check-admission-retrieval.mjs <db> <省份代码> <目标...>'); process.exit(1); }
const db = createD1(dbPath);
const profile = sanitizeFamilyProfile({ provinceCode, stage: 'admission', targets, examYear: 2027, historicalYear: Number(process.env.HISTORICAL_YEAR) || 2026, rank: 5000 });
const pack = await buildServerEvidencePack(db, profile);
// 批次名以“投档”结尾时（湖南“本科批(普通类)第一次投档”、内蒙古“本科批第一次投档”）事实写成“……投档（历史类）情况”
const history = pack.facts.filter(f => /投档(（[^）]*）)?情况/.test(f.claim));
console.log(`${provinceCode} 目标 ${targets.join('、')}：检索到 ${pack.facts.length} 条事实，其中历史投档 ${history.length} 条；快照 ${pack.snapshotVersions.join(', ')}`);
const byYear = {};
for (const f of history) { const y = (f.claim.match(/^\D+(20\d{2})年/) || [])[1] || '?'; byYear[y] = (byYear[y] || 0) + 1; }
console.log('  按年份：' + JSON.stringify(byYear));
for (const f of history.slice(0, 5)) console.log('  ' + f.id + ' ' + f.claim + ' ｜ ' + f.source.locator);
if (pack.unknowns.length) console.log('  缺口：' + pack.unknowns.join(' / '));
db.close();
process.exit(history.length ? 0 : 2);
