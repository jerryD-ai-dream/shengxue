/**
 * 从教育部《普通高等学校本科专业目录（2026年）》（preview/data/major-catalogue-2026.json）生成
 * server-api/major-categories.mjs：专业名、专业类名 → 学科门类代码（专业代码前两位）。
 * 选科分析用它把招生表里的专业归到门类，统计“这个组合会关上哪些门类”。
 * 用法：node deploy/build-major-categories.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const catalogue = JSON.parse(readFileSync(root + 'preview/data/major-catalogue-2026.json', 'utf8'));
const names = {}, classes = {}, nameClass = {};
const conflicts = [];
for (const record of catalogue.records) {
  const gate = String(record.code).slice(0, 2);
  if (!/^\d{2}$/.test(gate)) continue;
  if (names[record.name] && names[record.name] !== gate) conflicts.push(record.name);
  names[record.name] = gate;
  if (record.category) nameClass[record.name] = record.category;
  if (record.category) {
    if (classes[record.category] && classes[record.category] !== gate) conflicts.push(record.category);
    classes[record.category] = gate;
  }
}
const out = `// 由 deploy/build-major-categories.mjs 从教育部 2026 年本科专业目录生成，不要手改。
// 来源：${catalogue.meta.publisher}，SHA-256 ${catalogue.meta.sourceSha256}，${catalogue.meta.recordCount} 个专业。
export const MAJOR_NAME_GATE = ${JSON.stringify(names)};
export const MAJOR_CLASS_GATE = ${JSON.stringify(classes)};
// 专业名 → 专业类（高一报告的“方向”由若干专业类组成）。
export const MAJOR_NAME_CLASS = ${JSON.stringify(nameClass)};
`;
writeFileSync(root + 'backend/server-api/major-categories.mjs', out);
console.log('专业', Object.keys(names).length, '专业类', Object.keys(classes).length, '冲突', conflicts.length ? conflicts.join('、') : 0);
