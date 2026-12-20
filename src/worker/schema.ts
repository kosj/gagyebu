// 데이터베이스 표 (migrations/*.sql과 같은 내용)
// Cloudflare 대시보드의 Git 연동처럼 마이그레이션 단계 없이 배포돼도
// 요청이 처음 들어올 때 빠진 마이그레이션을 스스로 적용합니다. 파일과 어긋나면 테스트가 실패해요.

import type { D1Database } from './types.ts';

export const MIGRATIONS: Array<{ name: string; sql: string }> = [
  {
    name: '0001_init.sql',
    sql: `
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  issuer TEXT,
  last4 TEXT,
  kind TEXT NOT NULL DEFAULT 'credit' CHECK (kind IN ('credit', 'debit')),
  pay_day INTEGER NOT NULL DEFAULT 14,
  cycle_start_day INTEGER NOT NULL DEFAULT 1,
  cycle_start_offset INTEGER NOT NULL DEFAULT 1,
  color TEXT,
  monthly_target INTEGER,
  auto_created INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  app TEXT,
  sender TEXT,
  title TEXT,
  text TEXT NOT NULL,
  hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('parsed', 'duplicate', 'unparsed', 'ignored')),
  transaction_id INTEGER,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_inbox_hash ON inbox (hash);
CREATE INDEX IF NOT EXISTS idx_inbox_status ON inbox (status, received_at);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('expense', 'income')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  date TEXT NOT NULL,
  time TEXT,
  merchant TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '기타',
  method TEXT,
  card_id INTEGER REFERENCES cards (id) ON DELETE SET NULL,
  issuer TEXT,
  installment INTEGER NOT NULL DEFAULT 1,
  memo TEXT,
  excluded INTEGER NOT NULL DEFAULT 0,
  canceled INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'manual',
  inbox_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions (date);
CREATE INDEX IF NOT EXISTS idx_tx_card ON transactions (card_id, date);
CREATE INDEX IF NOT EXISTS idx_tx_dedup ON transactions (amount, date);
CREATE TABLE IF NOT EXISTS fixed_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'expense' CHECK (type IN ('expense', 'income')),
  amount INTEGER NOT NULL DEFAULT 0,
  day INTEGER NOT NULL DEFAULT 1,
  category TEXT NOT NULL DEFAULT '주거·통신',
  match_keyword TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS category_rules (
  keyword TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  user_agent TEXT
);
CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  at INTEGER NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_login_ip ON login_attempts (ip, at);
`,
  },
  {
    name: '0002_auto_fixed.sql',
    sql: `
ALTER TABLE fixed_items ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fixed_items ADD COLUMN last_seen TEXT;
CREATE TABLE IF NOT EXISTS fixed_dismissed (
  keyword TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`,
  },
  {
    name: '0003_accounts_payday.sql',
    sql: `
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  issuer TEXT,
  hint TEXT,
  balance INTEGER NOT NULL DEFAULT 0,
  balance_at TEXT,
  include INTEGER NOT NULL DEFAULT 1,
  auto_created INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE transactions ADD COLUMN account_id INTEGER;
ALTER TABLE transactions ADD COLUMN balance_after INTEGER;
`,
  },
  {
    name: '0004_account_currency.sql',
    sql: `
ALTER TABLE accounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'KRW';
`,
  },
  {
    name: '0005_owners.sql',
    sql: `
ALTER TABLE cards ADD COLUMN owner TEXT;
ALTER TABLE accounts ADD COLUMN owner TEXT;
ALTER TABLE transactions ADD COLUMN owner TEXT;
ALTER TABLE transactions ADD COLUMN fx_currency TEXT;
ALTER TABLE transactions ADD COLUMN fx_amount REAL;
`,
  },
  {
    name: '0006_owner_rules.sql',
    sql: `
CREATE TABLE IF NOT EXISTS owner_rules (
  keyword TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`,
  },
  {
    name: '0007_card_exclude.sql',
    sql: `
ALTER TABLE cards ADD COLUMN exclude INTEGER NOT NULL DEFAULT 0;
`,
  },
];

const MIGRATIONS_TABLE =
  'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)';

// 한 번 확인한 DB는 다시 확인하지 않습니다 (Worker 인스턴스마다 한 번).
const ready = new WeakSet<object>();

async function appliedNames(db: D1Database): Promise<Set<string>> {
  await db.prepare(MIGRATIONS_TABLE).run();
  const { results } = await db.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
  return new Set(results.map((r) => r.name));
}

export async function ensureSchema(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  let applied = await appliedNames(db);
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    const statements = m.sql.split(';').map((s) => s.trim()).filter(Boolean);
    try {
      await db.batch([
        ...statements.map((s) => db.prepare(s)),
        db.prepare('INSERT OR IGNORE INTO d1_migrations (name) VALUES (?)').bind(m.name),
      ]);
    } catch (e) {
      // 다른 요청이 동시에 적용했을 수 있습니다.
      applied = await appliedNames(db);
      if (!applied.has(m.name)) throw e;
    }
  }
  ready.add(db);
}
