-- 가계부 초기 스키마
-- 날짜/시간은 모두 한국 시간(KST) 기준 문자열로 저장합니다.

CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  issuer TEXT,                                  -- '신한', 'KB국민' 등 (알림 매칭용)
  last4 TEXT,                                   -- 알림에 찍히는 카드번호 일부 (예: 1234, 1*2*)
  kind TEXT NOT NULL DEFAULT 'credit' CHECK (kind IN ('credit', 'debit')),
  pay_day INTEGER NOT NULL DEFAULT 14,          -- 결제일
  cycle_start_day INTEGER NOT NULL DEFAULT 1,   -- 이용기간 시작일
  cycle_start_offset INTEGER NOT NULL DEFAULT 1,-- 이용기간 시작 월: 1=결제 전월, 2=결제 전전월
  color TEXT,
  monthly_target INTEGER,                       -- 전월 실적 목표 (선택)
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
  date TEXT NOT NULL,                           -- YYYY-MM-DD (KST)
  time TEXT,                                    -- HH:MM (KST)
  merchant TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '기타',
  method TEXT,                                  -- credit | debit | account | pay | cash
  card_id INTEGER REFERENCES cards (id) ON DELETE SET NULL,
  issuer TEXT,
  installment INTEGER NOT NULL DEFAULT 1,
  memo TEXT,
  excluded INTEGER NOT NULL DEFAULT 0,          -- 분석 제외 (내 계좌 간 이체, 카드대금 등)
  canceled INTEGER NOT NULL DEFAULT 0,          -- 승인 취소됨
  origin TEXT NOT NULL DEFAULT 'manual',        -- notification | manual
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
  match_keyword TEXT,                           -- 이 단어가 들어간 거래를 납부로 인식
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
