import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker/index.ts';
import { createD1, migrate } from './d1-shim.ts';
import { payCycle } from '../src/worker/analytics.ts';
import { computeTax } from '../src/worker/tax.ts';
import { todayKst } from '../src/worker/time.ts';
import type { Transaction } from '../src/worker/types.ts';

const ORIGIN = 'http://localhost:8787';

function setup() {
  const DB = createD1();
  migrate(DB);
  const env = { DB, APP_PASSWORD: 'pw' };
  let cookie = '';
  const call = async (method: string, path: string, data?: unknown) => {
    const res = await worker.fetch(
      new Request(ORIGIN + path, {
        method,
        headers: { Cookie: cookie, Origin: ORIGIN, ...(data ? { 'Content-Type': 'application/json' } : {}) },
        body: data ? JSON.stringify(data) : undefined,
      }),
      env as never,
    );
    const set = res.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
  return { DB, call };
}

test('월급 주기 계산', () => {
  assert.deepEqual(payCycle('2026-12-12', 25), { start: '2026-11-25', next: '2026-12-25' });
  assert.deepEqual(payCycle('2026-12-25', 25), { start: '2026-12-25', next: '2027-01-25' });
  assert.deepEqual(payCycle('2027-02-10', 31), { start: '2027-01-31', next: '2027-02-28' });
});

test('은행 알림 잔액으로 통장이 생기고 갱신되며, 쓸 수 있는 돈을 계산한다', async () => {
  const { call } = setup();
  await call('POST', '/api/auth/login', { password: 'pw' });
  const hook = new URL((await call('GET', '/api/settings')).data.hookUrl).pathname;
  const t = new Date(Date.now() + 9 * 3600e3);
  const md = `${t.getUTCMonth() + 1}/${t.getUTCDate()}`;

  await call('POST', hook, { text: `신한${md} 09:00\n110-***-123456\n입금 3,200,000\n잔액 5,000,000\n 급여` });
  let acc = (await call('GET', '/api/accounts')).data.items;
  assert.equal(acc.length, 1);
  assert.equal(acc[0].name, '신한은행');
  assert.equal(acc[0].balance, 5_000_000);
  assert.equal(acc[0].hint, '3456');

  await call('POST', hook, { text: `신한${md} 10:00\n110-***-123456\n출금 200,000\n잔액 4,800,000\n 김민지` });
  acc = (await call('GET', '/api/accounts')).data.items;
  assert.equal(acc.length, 1);
  assert.equal(acc[0].balance, 4_800_000);

  // 직접 추가한 통장 + 고정지출 + 월급날
  await call('POST', '/api/accounts', { name: '카카오뱅크', balance: 1_000_000 });
  await call('POST', '/api/fixed', { name: '넷플릭스', amount: 17000, day: 28, category: '구독' });
  await call('PATCH', '/api/settings', { payday: 25 });

  const s = (await call('GET', '/api/summary')).data;
  assert.equal(s.money.balanceTotal, 5_800_000);
  assert.equal(s.cycle.payday, 25);
  assert.ok(s.money.daysLeft >= 1);
  assert.equal(s.money.available, s.money.balanceTotal - s.money.cardDueTotal - s.money.fixedDueTotal);
  const today = todayKst();
  assert.ok(s.cycle.start <= today && today < s.cycle.next);
});

test('연말정산: 결제수단별 정리와 대략의 공제액', () => {
  const tx = (id: number, amount: number, method: string, merchant: string, category = '기타'): Transaction => ({
    id, type: 'expense', amount, date: '2026-06-01', time: null, merchant, category, method, card_id: null, issuer: null,
    installment: 1, memo: null, excluded: 0, canceled: 0, origin: 'manual', inbox_id: null,
  });
  const r = computeTax({
    year: 2026,
    salary: 40_000_000,
    priorCredit: 0,
    priorDebit: 0,
    txs: [
      tx(1, 12_000_000, 'credit', '쿠팡'),
      tx(2, 2_000_000, 'debit', '이마트'),
      tx(3, 300_000, 'credit', '티머니 지하철', '교통'),
      tx(4, 100_000, 'credit', '카카오T 택시', '교통'),
      tx(5, 69_000, 'credit', 'SKT 통신요금', '주거·통신'),
      tx(6, 50_000, 'credit', '교보문고'),
    ],
  });
  const by = Object.fromEntries(r.buckets.map((b) => [b.key, b.amount]));
  assert.equal(by.transit, 300_000);
  assert.equal(by.excluded, 69_000);
  assert.equal(by.culture, 50_000);
  assert.equal(by.credit, 12_100_000); // 쿠팡 + 택시
  // 문턱 1,000만 원은 신용카드부터: 신용 210만×15% + 체크 200만×30% + 문화 5만×30% + 대중교통 30만×40%
  assert.equal(r.estimate!.deduction, Math.round(2_100_000 * 0.15 + 2_000_000 * 0.3 + 50_000 * 0.3 + 300_000 * 0.4));
  assert.equal(r.estimate!.remainingToThreshold, 0);
});
