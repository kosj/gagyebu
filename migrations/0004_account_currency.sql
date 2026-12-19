-- 외화 통장 (예: 신한 SOL트래블 엔화 잔액)
ALTER TABLE accounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'KRW';
