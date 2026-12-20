-- 회사 복지카드·법인카드처럼 가계부 지출에서 빼는 카드
ALTER TABLE cards ADD COLUMN exclude INTEGER NOT NULL DEFAULT 0;
