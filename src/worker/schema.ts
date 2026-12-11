// 데이터베이스 표 만들기 (migrations/0001_init.sql과 같은 내용)
// Cloudflare 대시보드의 Git 연동(Workers Builds)처럼 마이그레이션 단계 없이 배포돼도
// 첫 요청 때 표가 없으면 스스로 만듭니다. 두 파일이 어긋나면 테스트가 실패해요.

import type { D1Database } from './types.ts';

export const SCHEMA_SQL = `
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
`;

// 한 번 확인한 DB는 다시 확인하지 않습니다 (Worker 인스턴스마다 한 번).
const ready = new WeakSet<object>();

export async function ensureSchema(db: D1Database): Promise<void> {
  if (ready.has(db)) return;
  const row = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'login_attempts'").first();
  if (!row) {
    const statements = SCHEMA_SQL.split(';').map((s) => s.trim()).filter(Boolean);
    await db.batch([
      ...statements.map((s) => db.prepare(s)),
      db.prepare(
        'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
      ),
      db.prepare("INSERT OR IGNORE INTO d1_migrations (name) VALUES ('0001_init.sql')"),
    ]);
  }
  ready.add(db);
}
