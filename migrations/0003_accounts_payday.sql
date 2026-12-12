-- 통장 잔고 (은행 알림의 잔액으로 자동 갱신)
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  issuer TEXT,                                  -- '신한', 'KB국민' 등 (알림 매칭용)
  hint TEXT,                                    -- 알림 속 계좌번호 끝자리
  balance INTEGER NOT NULL DEFAULT 0,
  balance_at TEXT,                              -- 잔고 기준 시각 'YYYY-MM-DD HH:MM' (KST)
  include INTEGER NOT NULL DEFAULT 1,           -- 쓸 수 있는 돈 계산에 넣을지
  auto_created INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE transactions ADD COLUMN account_id INTEGER;
ALTER TABLE transactions ADD COLUMN balance_after INTEGER;
