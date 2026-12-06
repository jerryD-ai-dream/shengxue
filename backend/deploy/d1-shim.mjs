/**
 * Cloudflare D1 → node:sqlite 适配层
 *
 * 目的：让 server-api/worker.js 中所有 env.DB.prepare(sql).bind(...).all()/first()/run()
 * 调用在 Node 上原样可用。SQL 语句、表结构、迁移文件、触发器全部零改动。
 *
 * 覆盖的 D1 API：
 *   prepare(sql) / bind(...values) / all() / first(col?) / run() / raw(opts?)
 *   batch([stmts]) / exec(sql) / withSession() / dump()
 */

import { DatabaseSync } from 'node:sqlite';

/** D1 接受 boolean / Date / ArrayBuffer，node:sqlite 只接受 null|number|bigint|string|Uint8Array */
function toSqlValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return value;
}

const emptyMeta = (changes = 0, lastRowId = 0, rowsRead = 0) => ({
  duration: 0,
  changes,
  last_row_id: lastRowId,
  rows_read: rowsRead,
  rows_written: changes,
});

class D1Statement {
  #db;
  #sql;
  #params;

  constructor(db, sql, params = []) {
    this.#db = db;
    this.#sql = sql;
    this.#params = params;
  }

  bind(...values) {
    return new D1Statement(this.#db, this.#sql, values.map(toSqlValue));
  }

  #compiled() {
    return this.#db.prepare(this.#sql);
  }

  async all() {
    const rows = this.#compiled().all(...this.#params);
    return { success: true, results: rows, meta: emptyMeta(0, 0, rows.length) };
  }

  async first(column) {
    const row = this.#compiled().get(...this.#params);
    if (!row) return null;
    if (column === undefined || column === null) return row;
    return Object.prototype.hasOwnProperty.call(row, column) ? row[column] : null;
  }

  async run() {
    const info = this.#compiled().run(...this.#params);
    const changes = Number(info?.changes ?? 0);
    const lastRowId = Number(info?.lastInsertRowid ?? 0);
    return { success: true, results: [], meta: emptyMeta(changes, lastRowId) };
  }

  async raw(options = {}) {
    const rows = this.#compiled().all(...this.#params);
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const data = rows.map(row => columns.map(name => row[name]));
    return options.columnNames ? [columns, ...data] : data;
  }
}

/**
 * 创建一个 D1 兼容对象。
 * @param {string} file SQLite 文件路径
 */
export function createD1(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');

  const d1 = {
    prepare(sql) {
      return new D1Statement(db, sql);
    },

    /** D1 的 batch 是原子操作，这里用显式事务包裹 */
    async batch(statements) {
      if (!Array.isArray(statements) || statements.length === 0) return [];
      const results = [];
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const statement of statements) {
          results.push(statement instanceof D1Statement ? await statement.run() : await statement);
        }
        db.exec('COMMIT');
      } catch (error) {
        try { db.exec('ROLLBACK'); } catch { /* 事务可能已自动回滚 */ }
        throw error;
      }
      return results;
    },

    async exec(sql) {
      db.exec(sql);
      return { count: 1, duration: 0 };
    },

    async dump() {
      throw new Error('D1.dump() 在本地适配层未实现，请直接用 sqlite3 .dump 导出');
    },

    withSession() {
      return d1;
    },

    close() {
      db.close();
    },

    /** 仅用于运维脚本直接访问原生句柄，业务代码不要用 */
    _native: db,
  };

  return d1;
}

export default createD1;
