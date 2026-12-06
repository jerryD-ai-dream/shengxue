/**
 * 用 drizzle/*.sql 初始化一个空的本地 SQLite 库（仅本地联调/演练用）。
 *
 * 用法：
 *   node --experimental-sqlite deploy/init-db.mjs data/sandbox.db
 *
 * 生产环境不跑这个：服务器上的库由 deploy.sh 通过本地 D1 导出文件导入。
 * 已存在的库不会被覆盖，直接跳过。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const target = path.resolve(ROOT, process.argv[2] || 'data/local.db');
const migrationsDir = path.join(ROOT, 'drizzle');

if (fs.existsSync(target) && fs.statSync(target).size > 0) {
  console.log(`[skip] 已存在：${target}`);
  process.exit(0);
}

const files = fs.readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort();
if (!files.length) {
  console.error('[fatal] drizzle/ 下没有 .sql 迁移文件');
  process.exit(1);
}

fs.mkdirSync(path.dirname(target), { recursive: true });
const db = new DatabaseSync(target);
db.exec('PRAGMA foreign_keys = ON');

for (const file of files) {
  const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
  try {
    db.exec(sql);
    console.log(`[ok]   ${file}`);
  } catch (error) {
    console.error(`[fail] ${file}: ${error.message}`);
    db.close();
    process.exit(1);
  }
}

// 记下已执行的迁移，之后部署时 deploy/migrate.mjs 只会补跑新增的文件。
db.exec('CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)');
const record = db.prepare('INSERT OR IGNORE INTO d1_migrations(name) VALUES(?)');
for (const file of files) record.run(file);

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
console.log(`[done] ${target} 共 ${tables.length} 张表：${tables.map(row => row.name).join(', ')}`);
db.close();
