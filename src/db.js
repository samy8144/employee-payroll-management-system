// One small async interface over SQLite (default) or MySQL (DB=mysql).
// all(sql, params) -> rows, get -> row | undefined, run -> { id, changes }, tx(fn) -> fn's result
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const read = (name) => readFileSync(new URL(`../db/${name}`, import.meta.url), 'utf8');
const statements = (sql) =>
  sql.replace(/--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);

export async function openDb() {
  return process.env.DB === 'mysql' ? openMysql() : openSqlite();
}

async function openSqlite() {
  const { DatabaseSync } = await import('node:sqlite');
  const file = process.env.SQLITE_FILE || 'data/hr.db';
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const conn = new DatabaseSync(file);
  conn.exec('PRAGMA foreign_keys = ON');

  if (!conn.prepare("SELECT 1 FROM sqlite_master WHERE name = 'employee'").get()) {
    const tables = read('schema.mysql.sql')
      .split('-- VIEWS')[0]
      .replaceAll('INT AUTO_INCREMENT PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT');
    conn.exec(`BEGIN; ${tables} ${read('views.sqlite.sql')} COMMIT;`);
  }

  const raw = {
    all: async (sql, params = []) => conn.prepare(sql).all(...params),
    get: async (sql, params = []) => conn.prepare(sql).get(...params),
    run: async (sql, params = []) => {
      const r = conn.prepare(sql).run(...params);
      return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
  };

  // There is a single connection, so queue work to keep transactions isolated.
  let chain = Promise.resolve();
  const lock = (fn) => {
    const next = chain.then(fn);
    chain = next.catch(() => {});
    return next;
  };

  return {
    all: (s, p) => lock(() => raw.all(s, p)),
    get: (s, p) => lock(() => raw.get(s, p)),
    run: (s, p) => lock(() => raw.run(s, p)),
    tx: (fn) =>
      lock(async () => {
        conn.exec('BEGIN');
        try {
          const out = await fn(raw);
          conn.exec('COMMIT');
          return out;
        } catch (e) {
          conn.exec('ROLLBACK');
          throw e;
        }
      }),
    close: async () => conn.close(),
  };
}

async function openMysql() {
  const mysql = (await import('mysql2/promise')).default;
  const config = {
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'root',
    password: process.env.MYSQL_PASSWORD || '',
  };
  const database = process.env.MYSQL_DATABASE || 'employee_payroll';
  if (!/^\w+$/.test(database)) throw new Error('MYSQL_DATABASE must be letters, digits or _');

  const setup = await mysql.createConnection(config);
  await setup.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
  await setup.query(`USE \`${database}\``);
  const [existing] = await setup.query("SHOW TABLES LIKE 'employee'");
  if (!existing.length) {
    for (const s of statements(read('schema.mysql.sql'))) await setup.query(s);
  }
  await setup.end();

  const pool = mysql.createPool({ ...config, database, dateStrings: true, decimalNumbers: true });
  const wrap = (c) => ({
    all: async (s, p = []) => (await c.execute(s, p))[0],
    get: async (s, p = []) => (await c.execute(s, p))[0][0],
    run: async (s, p = []) => {
      const [r] = await c.execute(s, p);
      return { id: r.insertId, changes: r.affectedRows };
    },
  });

  return {
    ...wrap(pool),
    tx: async (fn) => {
      const c = await pool.getConnection();
      try {
        await c.beginTransaction();
        const out = await fn(wrap(c));
        await c.commit();
        return out;
      } catch (e) {
        await c.rollback();
        throw e;
      } finally {
        c.release();
      }
    },
    close: () => pool.end(),
  };
}
