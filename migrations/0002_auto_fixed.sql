-- 소비 패턴으로 자동 정리하는 고정지출
ALTER TABLE fixed_items ADD COLUMN auto INTEGER NOT NULL DEFAULT 0;   -- 1 = 패턴으로 자동 등록
ALTER TABLE fixed_items ADD COLUMN last_seen TEXT;                    -- 마지막으로 결제된 날 (YYYY-MM-DD)
CREATE TABLE IF NOT EXISTS fixed_dismissed (                          -- 사용자가 지운 자동 항목 (다시 등록하지 않음)
  keyword TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
