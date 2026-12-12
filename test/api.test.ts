import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker/index.ts';
import { createD1, migrate } from './d1-shim.ts';
import { todayKst } from '../src/worker/time.ts';
import { cardStatus } from '../src/worker/billing.ts';
import type { Card, Transaction } from '../src/worker/types.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { MIGRATIONS } from '../src/worker/schema.ts';

const ORIGIN = 'http://localhost:8787';

function setup() {
  const DB = createD1();
  migrate(DB);
  const env = { DB, APP_PASSWORD: 'correct horse' };
  let cookie = '';
  const call = async (method: string, path: string, data?: unknown, headers: Record<string, string> = {}) => {
    const init: RequestInit = { method, headers: { Cookie: cookie, Origin: ORIGIN, ...headers } };
    if (data !== undefined) {
      init.body = typeof data === 'string' ? data : JSON.stringify(data);
      if (typeof data !== 'string') (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
    }
    const res = await worker.fetch(new Request(ORIGIN + path, init), env as never);
    const set = res.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    const ct = res.headers.get('Content-Type') ?? '';
    return { status: res.status, data: ct.includes('json') ? await res.json() : await res.text() };
  };
  return { env, call };
}

test('로그인: 틀린 비밀번호는 거절, 맞으면 세션 발급', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/api/summary')).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { password: 'nope' })).status, 401);
  const ok = await call('POST', '/api/auth/login', { password: 'correct horse' });
  assert.equal(ok.status, 200);
  const me = await call('GET', '/api/auth/me');
  assert.equal(me.data.authenticated, true);
});

test('로그인: 여러 번 틀리면 잠시 막는다', async () => {
  const { call } = setup();
  for (let i = 0; i < 8; i++) await call('POST', '/api/auth/login', { password: 'x' });
  assert.equal((await call('POST', '/api/auth/login', { password: 'correct horse' })).status, 429);
});

test('비밀번호 변경 후에는 새 비밀번호로만 로그인', async () => {
  const { call } = setup();
  await call('POST', '/api/auth/login', { password: 'correct horse' });
  assert.equal((await call('POST', '/api/auth/password', { current: 'correct horse', next: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/auth/password', { current: 'correct horse', next: 'new-password-123' })).status, 200);
  await call('POST', '/api/auth/logout');
  assert.equal((await call('POST', '/api/auth/login', { password: 'correct horse' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { password: 'new-password-123' })).status, 200);
});

test('알림 수신 → 거래 기록, 중복·취소 처리, 분석', async () => {
  const { call } = setup();
  await call('POST', '/api/auth/login', { password: 'correct horse' });
  const settings = await call('GET', '/api/settings');
  const hook = new URL(settings.data.hookUrl).pathname;

  // 토큰이 틀리면 거절
  assert.equal((await call('POST', '/hook/wrong', { text: 'x' })).status, 401);

  const today = todayKst();
  const [, mm, dd] = today.split('-');
  const md = `${mm}/${dd}`;

  // 1) 문자 (JSON)
  const r1 = await call('POST', hook, { text: `신한카드(1234)승인 홍*동 12,500원(일시불)${md} 09:24 스타벅스 누적1,234,567원` });
  assert.equal(r1.data.status, 'parsed');
  assert.equal(r1.data.transaction.category, '카페·간식');
  assert.ok(r1.data.transaction.card_id, '카드가 자동으로 만들어져야 함');

  // 2) 같은 결제가 앱 푸시로 한 번 더 (form 방식)
  const r2 = await call('POST', hook, `title=${encodeURIComponent('신한카드')}&text=${encodeURIComponent(`12,500원 승인 ${md} 09:25 스타벅스`)}`, {
    'Content-Type': 'application/x-www-form-urlencoded',
  });
  assert.equal(r2.data.status, 'duplicate');

  // 3) 같은 문자 재전송
  const r3 = await call('POST', hook, { text: `신한카드(1234)승인 홍*동 12,500원(일시불)${md} 09:24 스타벅스 누적1,234,567원` });
  assert.equal(r3.data.status, 'duplicate');

  // 4) 할부 결제 + 취소
  const r4 = await call('POST', '/api/ingest', { message: `신한카드(1234)승인 홍*동 300,000원(03개월)${md} 12:00 하이마트 누적` }, {
    Authorization: `Bearer ${settings.data.ingestToken}`,
  });
  assert.equal(r4.data.transaction.installment, 3);
  const r5 = await call('POST', hook, { text: `신한카드(1234)승인취소 홍*동 300,000원 ${md} 12:30 하이마트` });
  assert.equal(r5.data.status, 'canceled');

  // 5) 입금
  const r6 = await call('POST', hook, { title: '토스뱅크', text: '입금 2,500,000원 | 주식회사 급여' });
  assert.equal(r6.data.transaction.type, 'income');
  assert.equal(r6.data.transaction.category, '급여');

  // 6) 광고는 무시
  const r7 = await call('POST', hook, { text: '(광고) 신한카드 연말 이벤트 최대 50,000원' });
  assert.equal(r7.data.status, 'ignored');

  // 7) 수동 입력 + 같은 가맹점 카테고리 규칙
  const m = await call('POST', '/api/transactions', {
    type: 'expense', amount: 8000, date: today, time: '13:00', merchant: '동네분식', category: '식비', applyToMerchant: true,
  });
  assert.equal(m.status, 201);
  const patch = await call('PATCH', `/api/transactions/${m.data.item.id}`, { category: '카페·간식', applyToMerchant: true });
  assert.equal(patch.data.item.category, '카페·간식');

  // 8) 고정지출 등록
  await call('POST', '/api/fixed', { name: '넷플릭스', amount: 17000, day: 28, category: '구독' });

  const s = await call('GET', '/api/summary');
  assert.equal(s.status, 200);
  assert.equal(s.data.totals.expense, 12500 + 8000);
  assert.equal(s.data.totals.income, 2500000);
  assert.equal(s.data.cards.items.length, 1);
  assert.equal(s.data.fixed.items.length, 1);
  assert.ok(Array.isArray(s.data.insights));

  const list = await call('GET', '/api/transactions');
  assert.equal(list.data.items.length, 4);
  const csv = await call('GET', '/api/export.csv');
  assert.match(csv.data, /스타벅스/);

  // 다른 사이트에서 온 변경 요청은 막기
  const cross = await call('DELETE', `/api/transactions/${m.data.item.id}`, undefined, { Origin: 'https://evil.example' });
  assert.equal(cross.status, 403);
});

test('카드 결제 예정: 이용기간·할부 나눔', () => {
  const card: Card = {
    id: 1, name: '신한', issuer: '신한', last4: null, kind: 'credit', pay_day: 14, cycle_start_day: 1,
    cycle_start_offset: 1, color: null, monthly_target: null, auto_created: 0,
  };
  const tx = (id: number, date: string, amount: number, installment = 1): Transaction => ({
    id, type: 'expense', amount, date, time: null, merchant: '', category: '기타', method: 'credit', card_id: 1,
    issuer: null, installment, memo: null, excluded: 0, canceled: 0, origin: 'manual', inbox_id: null,
  });
  const txs = [tx(1, '2026-11-03', 10000), tx(2, '2026-11-30', 5000), tx(3, '2026-12-01', 7000), tx(4, '2026-10-20', 300000, 3)];
  const s = cardStatus(txs, card, '2026-12-11');
  // 12/14 결제: 11월 이용분 15,000 + 할부(10월 결제분의 2회차) 100,000
  assert.equal(s.next!.payDate, '2026-12-14');
  assert.equal(s.next!.amount, 115000);
  assert.equal(s.next!.closed, true);
  // 1/14 결제: 12월 이용분 7,000 + 할부 3회차 100,000
  assert.equal(s.following!.amount, 107000);

  // 전전월 18일 ~ 전월 17일, 결제일 1일
  const card2: Card = { ...card, id: 2, pay_day: 1, cycle_start_day: 18, cycle_start_offset: 2 };
  const s2 = cardStatus([{ ...tx(5, '2026-11-17', 1000), card_id: 2 }, { ...tx(6, '2026-11-18', 2000), card_id: 2 }], card2, '2026-12-11');
  assert.equal(s2.next!.payDate, '2027-01-01');
  // 1/1 결제분 이용기간은 전전월(11월) 18일 ~ 전월(12월) 17일
  assert.equal(s2.next!.periodStart, '2026-11-18');
  assert.equal(s2.next!.periodEnd, '2026-12-17');
  assert.equal(s2.next!.closed, false);
  assert.equal(s2.next!.amount, 2000); // 11/17 이용분은 이미 지난 12/1에 결제됨
  assert.equal(s2.following!.amount, 0);
});

test('schema.ts와 마이그레이션 SQL이 같다', () => {
  const norm = (s: string) =>
    s.split('\n').map((l) => l.replace(/\s*--.*$/, '')).filter((l) => l.trim()).join('\n').trim();
  const files = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => f.endsWith('.sql')).sort();
  assert.deepEqual(MIGRATIONS.map((m) => m.name), files);
  for (const m of MIGRATIONS) {
    const file = readFileSync(new URL(`../migrations/${m.name}`, import.meta.url), 'utf8');
    assert.equal(norm(m.sql), norm(file), m.name);
  }
});

test('0001만 적용된 DB에도 0002를 이어서 적용한다', async () => {
  const DB = createD1();
  DB.exec(readFileSync(new URL('../migrations/0001_init.sql', import.meta.url), 'utf8'));
  DB.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL); INSERT INTO d1_migrations (name) VALUES ('0001_init.sql')");
  const res = await worker.fetch(new Request(ORIGIN + '/api/auth/me'), { DB, APP_PASSWORD: 'pw' } as never);
  assert.equal(res.status, 200);
  const cols = await DB.prepare('SELECT name FROM pragma_table_info(?)').bind('fixed_items').all<{ name: string }>();
  assert.ok(cols.results.some((c) => c.name === 'auto'));
});

test('마이그레이션 없이 배포돼도 첫 요청 때 표를 만든다', async () => {
  const DB = createD1();
  const env = { DB, APP_PASSWORD: 'pw' };
  const res = await worker.fetch(new Request(ORIGIN + '/api/auth/me'), env as never);
  assert.equal(res.status, 200);
  const login = await worker.fetch(
    new Request(ORIGIN + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"pw"}' }),
    env as never,
  );
  assert.equal(login.status, 200);
});

test('postedAt(알림 시각)으로 날짜를 잡는다', async () => {
  const DB = createD1();
  migrate(DB);
  const env = { DB, APP_PASSWORD: 'pw' };
  await DB.prepare("INSERT INTO settings (key, value) VALUES ('ingest_token', 'tok')").run();
  const posted = Date.now() - 2 * 86_400_000; // 이틀 전 알림이 늦게 도착
  const res = await worker.fetch(
    new Request(ORIGIN + '/hook/tok', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '토스뱅크', text: '입금 50,000원 | 김민지', app: 'viva.republica.toss', postedAt: posted }),
    }),
    env as never,
  );
  const data = await res.json();
  assert.equal(data.status, 'parsed');
  assert.equal(data.transaction.date, new Date(posted + 9 * 3600e3).toISOString().slice(0, 10));
});

test('금액 없는 네이버페이 알림 → 알림함, 뒤이어 온 카드 승인으로 정리', async () => {
  const { call } = setup();
  await call('POST', '/api/auth/login', { password: 'correct horse' });
  const hook = new URL((await call('GET', '/api/settings')).data.hookUrl).pathname;
  const now = new Date(Date.now() + 9 * 3600e3);
  const md = `${now.getUTCMonth() + 1}/${now.getUTCDate()}`;
  const hm = now.toISOString().slice(11, 16);

  const naver = await call('POST', hook, { title: '관악인헌시장점(메가MGC커피)', text: '아메리카노  외 1건 상품이 결제되었습니다.', app: 'com.nhn.android.search' });
  assert.equal(naver.data.status, 'unparsed');
  assert.equal((await call('GET', '/api/inbox')).data.pending, 1);

  const card = await call('POST', hook, { text: `신한카드(1234)승인 홍*동 6,300원(일시불)${md} ${hm} 메가엠지씨커피 관악인헌시장점 누적10,000원` });
  assert.equal(card.data.status, 'parsed');
  assert.equal((await call('GET', '/api/inbox')).data.pending, 0);

  // 대화 앱 알림은 무시
  const chat = await call('POST', hook, { title: '대화', text: '스타벅스 12,500원 결제 승인', app: 'com.anthropic.claude' });
  assert.equal(chat.data.status, 'ignored');
});
