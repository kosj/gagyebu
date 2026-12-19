-- 쓰는 사람(가족 구성원)별로 지출 보기
ALTER TABLE cards ADD COLUMN owner TEXT;
ALTER TABLE accounts ADD COLUMN owner TEXT;
-- 기록마다 사람을 바꿀 때 (비우면 카드 주인을 따르고, '-'는 공용)
ALTER TABLE transactions ADD COLUMN owner TEXT;
-- 해외 결제의 외화 금액
ALTER TABLE transactions ADD COLUMN fx_currency TEXT;
ALTER TABLE transactions ADD COLUMN fx_amount REAL;
