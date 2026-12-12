import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNotification } from '../src/worker/parser.ts';
import { ingestOne, fxRate } from '../src/worker/ingest.ts';
import { createD1, migrate } from './d1-shim.ts';
const makeDb = () => { const d = createD1(); migrate(d); return d; };

const LOTTE = {
  app: 'com.kakao.talk',
  title: '롯데카드',
  text: 'AMAZON JP MARKETPLACE     \nJPY 1,518 해외승인\n고*종 트립투로카(6*2*)\n일시불, 12/12 16:34\n누적금액 985,246원',
};
const NOW = Date.parse('2026-12-12T07:34:34Z');

test('해외 결제는 누적금액이 아니라 외화 금액을 잡는다', () => {
  const p = parseNotification(LOTTE, NOW);
  assert.equal(p.kind, 'expense');
  if (p.kind === 'ignore') return;
  assert.equal(p.amount, 0);
  assert.deepEqual(p.foreign, { currency: 'JPY', amount: 1518 });
  assert.equal(p.merchant, 'AMAZON JP MARKETPLACE');
  assert.equal(p.issuer, '롯데');
  assert.equal(p.date, '2026-12-12');
  assert.equal(p.time, '16:34');
});

test('원화 금액이 함께 오면 그 금액을 쓴다', () => {
  const p = parseNotification({ title: '[신한카드]', text: '신한카드(1234)승인 USD 12.50 (17,320원) 12/12 10:00 NETFLIX.COM' }, NOW);
  assert.ok(p.kind !== 'ignore');
  if (p.kind === 'ignore') return;
  assert.equal(p.amount, 17320);
  assert.equal(p.foreign?.currency, 'USD');
});

test('국내 카드 누적금액은 결제 금액으로 잡지 않는다', () => {
  const p = parseNotification({ title: '롯데카드', text: '스타벅스\n4,500원 승인\n고*종 트립투로카(6*2*)\n일시불, 12/12 09:00\n누적금액 985,246원' }, NOW);
  assert.ok(p.kind !== 'ignore');
  if (p.kind === 'ignore') return;
  assert.equal(p.amount, 4500);
  assert.equal(p.merchant, '스타벅스');
});

test('네이버페이 "…에서 N원 결제되었습니다" 가맹점과 포인트 적립 무시', () => {
  const p = parseNotification({ app: 'com.naverfin.payapp', title: '‎네이버페이', text: '‎명륜진사갈비신림점에서 62,800원 결제되었습니다. (결제 수단: 카드 간편결제)' }, NOW);
  assert.ok(p.kind !== 'ignore');
  if (p.kind === 'ignore') return;
  assert.equal(p.merchant, '명륜진사갈비신림점');
  assert.equal(p.amount, 62800);
  const q = parseNotification({ app: 'com.nhn.android.search', title: '네이버페이', text: '[현장결제]포인트뽑기 혜택 포인트 20원이 적립되었어요.' }, NOW);
  assert.equal(q.kind, 'ignore');
});

test('환율로 바꿔 지출로 기록하고 메모를 남긴다', async () => {
  const db = makeDb();
  const fake = (async () =>
    new Response(JSON.stringify({ result: 'success', rates: { KRW: 8.211423 }, time_last_update_unix: Date.parse('2026-12-11T00:02:31Z') / 1000 }))) as typeof fetch;
  const fx = await fxRate(db, 'JPY', NOW, fake);
  assert.equal(fx?.rate, 8.211423);
  const r = await ingestOne(db, LOTTE, NOW);
  assert.equal(r.status, 'parsed');
  const t = await db.prepare('SELECT * FROM transactions').first<any>();
  assert.equal(t.amount, 12465);
  assert.equal(t.merchant, 'AMAZON JP MARKETPLACE');
  assert.match(t.memo, /JPY 1,518 × 100엔당 821\.14원/);
  // 캐시를 쓰므로 네트워크 없이 두 번째도 변환
  const r2 = await ingestOne(db, { ...LOTTE, text: LOTTE.text.replace('1,518', '627').replace('16:34', '16:44') }, NOW + 600_000);
  assert.equal(r2.status, 'parsed');
});

import { suggestCycle } from '../src/worker/billing.ts';
test('카드사별 10일 결제 이용기간', () => {
  assert.deepEqual(suggestCycle('롯데', 10), { cycle_start_day: 27, cycle_start_offset: 2 });
  assert.deepEqual(suggestCycle('신한', 10), { cycle_start_day: 27, cycle_start_offset: 2 });
  assert.deepEqual(suggestCycle('하나', 10), { cycle_start_day: 28, cycle_start_offset: 2 });
  assert.deepEqual(suggestCycle('삼성', 10), { cycle_start_day: 29, cycle_start_offset: 2 });
  assert.deepEqual(suggestCycle('현대', 10), { cycle_start_day: 29, cycle_start_offset: 2 });
  assert.deepEqual(suggestCycle('신한', 14), { cycle_start_day: 1, cycle_start_offset: 1 });
  assert.deepEqual(suggestCycle('신한', 24), { cycle_start_day: 11, cycle_start_offset: 1 });
});
