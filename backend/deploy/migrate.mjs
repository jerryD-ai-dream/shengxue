/**
 * 把 drizzle/*.sql 中尚未执行的迁移应用到现有 SQLite 库。每次部署都可以安全重复运行。
 *
 * 用法：
 *   node --experimental-sqlite deploy/migrate.mjs data/app.db
 *   node --experimental-sqlite deploy/migrate.mjs data/app.db --baseline 0010_contact_phone.sql
 *   node --experimental-sqlite deploy/migrate.mjs data/app.db --check   只检查不执行：没有待执行的迁移退出 0，有则列出并退出 10
 *
 * 迁移记录表沿用 wrangler D1 的 d1_migrations（id, name, applied_at），
 * 所以从本地 .wrangler D1 导出的库可以直接接着用。
 *
 * 安全规则：库里已有业务表、却没有 d1_migrations 时，无法判断哪些迁移已经执行过，
 * 脚本会拒绝运行。核对线上表结构后，用 --baseline <最后一个已执行的文件名> 标记一次即可。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const args = process.argv.slice(2);
const baselineIndex = args.indexOf('--baseline');
const baseline = baselineIndex >= 0 ? args[baselineIndex + 1] : null;
const checkOnly = args.includes('--check');
const positional = args.filter((arg, index) => !arg.startsWith('--') && (baselineIndex < 0 || index !== baselineIndex + 1));
const target = path.resolve(ROOT, positional[0] || 'data/app.db');
const migrationsDir = path.join(ROOT, 'drizzle');

if (!fs.existsSync(target)) {
  console.error(`[fatal] 数据库不存在：${target}（新库请先运行 deploy/init-db.mjs）`);
  process.exit(1);
}

const files = fs.readdirSync(migrationsDir).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
const db = new DatabaseSync(target);
db.exec('PRAGMA busy_timeout = 5000');

const hasTable = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const ensureLedger = () => db.exec(`CREATE TABLE IF NOT EXISTS d1_migrations(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
)`);

// --check：只读，不建迁移记录表，供 update.sh 判断要不要先备份数据库。
if (checkOnly) {
  const done = hasTable('d1_migrations') ? new Set(db.prepare('SELECT name FROM d1_migrations').all().map(row => row.name)) : new Set();
  const todo = files.filter(file => !done.has(file));
  db.close();
  if (!todo.length) { console.log('[ok] 没有待执行的迁移'); process.exit(0); }
  console.log(`[pending] ${todo.length} 个待执行：${todo.join(', ')}`);
  process.exit(10);
}

if (baseline) {
  if (!files.includes(baseline)) {
    console.error(`[fatal] --baseline 指定的文件不存在：${baseline}`);
    process.exit(1);
  }
  ensureLedger();
  const mark = db.prepare('INSERT OR IGNORE INTO d1_migrations(name) VALUES(?)');
  for (const file of files) {
    mark.run(file);
    if (file === baseline) break;
  }
  console.log(`[baseline] 已把 ${baseline} 及之前的迁移标记为已执行`);
}

if (!hasTable('d1_migrations')) {
  if (hasTable('users')) {
    console.error('[fatal] 该库已有业务表，但没有迁移记录表 d1_migrations，无法判断哪些迁移已执行。');
    console.error('        请先核对表结构，再运行：node --experimental-sqlite deploy/migrate.mjs <库文件> --baseline <最后一个已执行的迁移文件名>');
    process.exit(1);
  }
  ensureLedger();
}

const applied = new Set(db.prepare('SELECT name FROM d1_migrations').all().map(row => row.name));
const pending = files.filter(file => !applied.has(file));
if (!pending.length) {
  console.log('[ok] 没有待执行的迁移');
  db.close();
  process.exit(0);
}

for (const file of pending) {
  const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec(sql);
    db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(file);
    db.exec('COMMIT');
    console.log(`[ok]   ${file}`);
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* 已自动回滚 */ }
    console.error(`[fail] ${file}: ${error.message}`);
    db.close();
    process.exit(1);
  }
}
db.close();
console.log(`[done] 已执行 ${pending.length} 个迁移`);
