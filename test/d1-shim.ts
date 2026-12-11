// 테스트·로컬 미리보기용: Node 내장 SQLite로 D1 API 일부를 흉내 냅니다.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { D1Database, D1PreparedStatement, D1Result } from '../src/worker/types.ts';

export function createD1(file = ':memory:'): D1Database & { exec(sql: string): void } {
  const db = new DatabaseSync(file);
  const norm = (args: unknown[]) => args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : a));

  function stmt(sql: string, args: unknown[] = []): D1PreparedStatement {
    return {
      bind: (...a: unknown[]) => stmt(sql, a),
      async first<T>(col?: string) {
        const row = db.prepare(sql).get(...(norm(args) as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        return (col ? row[col] : { ...row }) as T;
      },
      async all<T>() {
        const rows = db.prepare(sql).all(...(norm(args) as never[])) as Record<string, unknown>[];
        return { results: rows.map((r) => ({ ...r })) as T[], success: true, meta: {} } as D1Result<T>;
      },
      async run() {
        const r = db.prepare(sql).run(...(norm(args) as never[]));
        return { results: [], success: true, meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } };
      },
    };
  }

  return {
    prepare: (sql: string) => stmt(sql),
    async batch(list: D1PreparedStatement[]) {
      const out: D1Result[] = [];
      for (const s of list) out.push(await s.run());
      return out;
    },
    exec: (sql: string) => db.exec(sql),
  };
}

export function migrate(db: { exec(sql: string): void }, dir = join(import.meta.dirname, '..', 'migrations')) {
  db.exec('CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(dir, f), 'utf8'));
    db.exec(`INSERT INTO d1_migrations (name) VALUES ('${f}')`);
  }
}
