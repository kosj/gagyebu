import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeMember, memberOverview, ownerOf, type MemberTx } from '../src/worker/members.ts';

let id = 0;
const tx = (o: Partial<MemberTx>): MemberTx => ({
  id: ++id, type: 'expense', amount: 10000, date: '2026-12-10', time: '12:00', merchant: 'X', category: '식비', method: 'credit',
  card_id: 1, issuer: null, installment: 1, memo: null, excluded: 0, canceled: 0, origin: 'notification', inbox_id: null,
  owner: null, card_owner: '딸', card_name: '롯데카드', fx_currency: null, fx_amount: null, account_id: null, ...o,
});

test('주인은 기록 > 카드 순, "-"는 공용', () => {
  assert.equal(ownerOf({ owner: null, card_owner: '딸' }), '딸');
  assert.equal(ownerOf({ owner: '본인', card_owner: '딸' }), '본인');
  assert.equal(ownerOf({ owner: '-', card_owner: '딸' }), null);
  assert.equal(ownerOf({ owner: null, card_owner: null }), null);
});

test('딸 지출: 월 합계, 엔화 합계, 통장 남은 기간', () => {
  const txs = [
    tx({ amount: 25832, fx_currency: 'JPY', fx_amount: 3143, category: '주거·통신', card_name: '신한 SOL트래블', method: 'debit', account_id: 4, date: '2026-12-13' }),
    tx({ amount: 29411, fx_currency: 'JPY', fx_amount: 3534, category: '의료·건강', card_name: '신한 SOL트래블', method: 'debit', account_id: 4, date: '2026-12-18' }),
    tx({ amount: 12465, fx_currency: 'JPY', fx_amount: 1518, category: '쇼핑', date: '2026-12-12' }),
    tx({ amount: 9167, category: '구독', date: '2026-12-15', owner: '본인' }),
    tx({ amount: 377600, category: '여행·숙박', date: '2026-12-13' }),
    tx({ amount: 50000, card_owner: null, card_id: null, owner: '딸', method: 'account', category: '경조·선물', date: '2026-12-19' }),
    tx({ amount: 80000, card_owner: null, card_id: null, date: '2026-12-19' }), // 공용
    tx({ amount: 30000, date: '2026-11-05' }),
  ];
  const r = computeMember({
    name: '딸', month: '2026-12', today: '2026-12-19', txs,
    accounts: [{ id: 4, name: '신한 엔화통장', issuer: '신한', hint: null, balance: 710342, balance_at: '2026-12-18 20:53', include: 0, auto_created: 1, currency: 'JPY', krw: 5911679, owner: '딸' }],
  });
  assert.equal(r.total, 25832 + 29411 + 12465 + 377600 + 50000);
  assert.equal(r.count, 5);
  assert.deepEqual(r.fx.map((f) => [f.currency, f.amount, f.krw]), [['JPY', 3143 + 3534 + 1518, 25832 + 29411 + 12465]]);
  assert.equal(r.krwOnly, 377600 + 50000);
  assert.equal(r.months.at(-1)!.total, r.total);
  assert.equal(r.months.at(-2)!.total, 30000);
  assert.equal(r.categories[0].name, '여행·숙박');
  const w = r.wallets[0];
  // 12/13~12/19 = 7일 동안 6,677엔
  assert.equal(w.basisDays, 7);
  assert.equal(w.runwayDays, Math.floor(710342 / ((3143 + 3534) / 7)));
  assert.ok(r.items.every((t) => ownerOf(t) === '딸'));
  assert.equal(r.items[0].date, '2026-12-19');

  const ov = memberOverview('2026-12', txs);
  assert.deepEqual(ov.map((o) => [o.name, o.total]), [['딸', r.total], ['본인', 9167]]);
});

import { ingestOne } from '../src/worker/ingest.ts';
import { createD1, migrate } from './d1-shim.ts';

test('가맹점별로 기억한 사람: ElevenLabs는 롯데카드(딸)여도 공용으로', async () => {
  const db = createD1();
  migrate(db);
  await db.prepare("INSERT INTO cards (name, issuer, last4, kind, pay_day, cycle_start_day, cycle_start_offset, owner) VALUES ('롯데카드 6*2*', '롯데', '6*2*', 'credit', 10, 27, 2, '딸')").run();
  await db.prepare("INSERT INTO owner_rules (keyword, owner) VALUES ('ELEVEN LABS', '-')").run();
  const now = Date.parse('2027-01-15T13:30:00Z');
  await ingestOne(db, { app: 'com.kakao.talk', title: '롯데카드', text: 'ELEVEN LABS INC.        \nKRW 9,167 해외승인\n고*종 트립투로카(6*2*)\n일시불, 01/15 22:29\n누적금액 30,233원' }, now);
  await ingestOne(db, { app: 'com.kakao.talk', title: '롯데카드', text: 'AMAZON CO JP\nKRW 5,000 해외승인\n고*종 트립투로카(6*2*)\n일시불, 01/15 22:40\n누적금액 35,233원' }, now);
  const rows = await db.prepare('SELECT t.merchant, t.owner, c.owner AS card_owner FROM transactions t LEFT JOIN cards c ON c.id = t.card_id ORDER BY t.id').all<any>();
  assert.deepEqual(rows.results.map((r: any) => [r.merchant, ownerOf(r)]), [['ELEVEN LABS INC.', null], ['AMAZON CO JP', '딸']]);
});
