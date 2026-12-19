-- 가맹점별로 '누구 지출'을 기억 (예: ELEVEN LABS → 공용). owner '-' 는 가족 공용.
CREATE TABLE IF NOT EXISTS owner_rules (
  keyword TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
