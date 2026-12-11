import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createD1, migrate } from './d1-shim.ts';
import { organizeFixed } from '../src/worker/fixed-auto.ts';

function db() {
  const DB = createD1();
  migrate(DB);
  return DB;
}

async function tx(DB: ReturnType<typeof createD1>, date: string, merchant: string, amount: number, type = 'expense', category = '기타') {
  await DB.prepare('INSERT INTO transactions (type, amount, date, merchant, category) VALUES (?, ?, ?, ?, ?)')
    .bind(type, amount, date, merchant, category)
    .run();
}

async function seed(DB: ReturnType<typeof createD1>) {
  for (const m of ['08', '09', '10', '11']) {
    await tx(DB, `2026-${m}-28`, '넷플릭스', 17000, 'expense', '구독');
    await tx(DB, `2026-${m}-21`, 'SKT 통신요금', 69000, 'expense', '주거·통신');
    await tx(DB, `2026-${m}-25`, '(주)한빛 급여', 3400000, 'income', '급여');
    // 자주 가지만 날짜가 제각각인 곳은 고정지출이 아님
    await tx(DB, `2026-${m}-0${Number(m) % 7 + 1}`, '김밥천국', 9000, 'expense', '식비');
    await tx(DB, `2026-${m}-1${Number(m) % 9}`, '김밥천국', 9500, 'expense', '식비');
  }
}

test('반복 결제를 고정지출로 자동 등록하고, 다시 돌려도 중복 등록하지 않는다', async () => {
  const DB = db();
  await seed(DB);
  const r1 = await organizeFixed(DB, '2026-12-11');
  assert.deepEqual(r1.added.map((a) => a.name).sort(), ['(주)한빛 급여', 'SKT 통신요금', '넷플릭스'].sort());
  const items = (await DB.prepare('SELECT * FROM fixed_items ORDER BY day').all<Record<string, unknown>>()).results;
  assert.equal(items.find((i) => i.name === '넷플릭스')!.day, 28);
  assert.equal(items.find((i) => i.name === '(주)한빛 급여')!.type, 'income');
  assert.ok(items.every((i) => i.auto === 1));
  const r2 = await organizeFixed(DB, '2026-12-11');
  assert.equal(r2.added.length, 0);
});

test('요금이 바뀌면 따라가고, 두 달 넘게 없으면 쉬게 하고, 지운 항목은 다시 등록하지 않는다', async () => {
  const DB = db();
  await seed(DB);
  await organizeFixed(DB, '2026-12-11');
  // 넷플릭스 요금 인상
  await tx(DB, '2026-12-28', '넷플릭스', 19000, 'expense', '구독');
  const r = await organizeFixed(DB, '2026-12-29');
  assert.deepEqual(r.updated, [{ name: '넷플릭스', from: 17000, to: 19000 }]);
  // 3월까지 SKT 결제 없음 → 쉼
  const later = await organizeFixed(DB, '2027-02-20');
  assert.ok(later.paused.includes('SKT 통신요금'));
  // 지우면 기억
  const skt = await DB.prepare("SELECT id FROM fixed_items WHERE name = 'SKT 통신요금'").first<{ id: number }>();
  await DB.prepare('DELETE FROM fixed_items WHERE id = ?').bind(skt!.id).run();
  await DB.prepare("INSERT INTO fixed_dismissed (keyword) VALUES ('SKT 통신요금')").run();
  const again = await organizeFixed(DB, '2026-12-11');
  assert.ok(!again.added.some((a) => a.name === 'SKT 통신요금'));
});
