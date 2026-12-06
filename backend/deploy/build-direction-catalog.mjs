/**
 * 生成网页用的“方向 → 专业类 → 典型专业”清单 preview/direction-catalog.js。
 * 方向和专业类来自 server-api/selection-directions.mjs，专业名来自教育部 2026 年本科专业目录（major-categories.mjs）。
 *
 * 用法：
 *   node deploy/build-direction-catalog.mjs           重新生成
 *   node deploy/build-direction-catalog.mjs --check   只检查网页里的清单是不是最新的（不是就退出 1）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIRECTIONS } from '../server-api/selection-directions.mjs';
import { MAJOR_NAME_CLASS } from '../server-api/major-categories.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TARGET = path.resolve(HERE, '../../preview/direction-catalog.js');
// 家长常问、但在目录里排得靠后的专业，作为例子时往前提（只在它确实属于这个专业类时才用）。
const HIGHLIGHT = ['人工智能', '数据科学与大数据技术', '集成电路设计与集成系统', '智能制造工程', '新能源科学与工程', '机器人工程', '金融科技', '网络空间安全'];

export function buildCatalog() {
  const byClass = {};
  for (const [name, cls] of Object.entries(MAJOR_NAME_CLASS)) (byClass[cls] ||= []).push(name);
  return DIRECTIONS.map(direction => ({
    id: direction.id, name: direction.name, ...(direction.note ? { note: direction.note } : {}),
    classes: direction.classes.map(cls => {
      const names = byClass[cls] || [];
      // 目录里排最前的两个（多是这一类的基础专业）+ 家长常问的 + 其余按目录顺序，取 5 个。
      const examples = [...new Set([...names.slice(0, 2), ...HIGHLIGHT.filter(name => names.includes(name)), ...names])].slice(0, 5);
      return { name: cls, count: names.length, examples };
    }),
  }));
}

export function renderCatalog() {
  return `// 由 backend/deploy/build-direction-catalog.mjs 生成，不要手改。方向和专业类与服务器 selection-directions.mjs 一致。\nwindow.DIRECTION_CATALOG = ${JSON.stringify(buildCatalog())};\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = renderCatalog();
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(TARGET) ? fs.readFileSync(TARGET, 'utf8') : '';
    if (current !== text) { console.error('[fail] preview/direction-catalog.js 不是最新的，请运行 node deploy/build-direction-catalog.mjs'); process.exit(1); }
    console.log('[ok] preview/direction-catalog.js 是最新的');
  } else {
    fs.writeFileSync(TARGET, text);
    const catalog = buildCatalog();
    console.log(`[done] ${catalog.length} 个方向、${catalog.reduce((n, d) => n + d.classes.length, 0)} 个专业类 → ${TARGET}`);
  }
}
