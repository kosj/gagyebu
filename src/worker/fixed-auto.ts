// 소비 패턴으로 고정지출 자동 정리
// - 매달 비슷한 날짜·금액으로 반복된 결제를 고정지출로 자동 등록 (auto = 1)
// - 자동 항목은 마지막 결제 금액·날짜를 따라가고, 두 달 넘게 결제가 없으면 쉬게(active = 0) 합니다
// - 사용자가 지운 자동 항목은 기억해 두고 다시 등록하지 않습니다
// - 사용자가 직접 추가하거나 고친 항목(auto = 0)은 건드리지 않습니다

import type { D1Database, FixedItem, Transaction } from './types.ts';
import { counted, detectRecurring, matchesFixed } from './analytics.ts';
import { addMonths, diffDays, splitDate, ymd } from './time.ts';

const RETIRE_AFTER_DAYS = 75; // 두 번의 결제 주기를 건너뛰면 쉬게 함

export interface OrganizeResult {
  added: Array<{ name: string; amount: number; day: number }>;
  updated: Array<{ name: string; from: number; to: number }>;
  paused: string[];
  resumed: string[];
}

export async function organizeFixed(db: D1Database, today: string): Promise<OrganizeResult> {
  const t = splitDate(today);
  const from = addMonths(t.y, t.m, -4);
  const [txRes, fixedRes, dismissedRes] = await Promise.all([
    db
      .prepare('SELECT * FROM transactions WHERE date >= ? AND date <= ? AND canceled = 0')
      .bind(ymd(from.y, from.m, 1), today)
      .all<Transaction>(),
    db.prepare('SELECT * FROM fixed_items').all<FixedItem>(),
    db.prepare('SELECT keyword FROM fixed_dismissed').all<{ keyword: string }>(),
  ]);
  const txs = txRes.results;
  const fixed = fixedRes.results;
  const result: OrganizeResult = { added: [], updated: [], paused: [], resumed: [] };
  const stmts = [];

  // 1) 자동 항목 따라가기
  for (const f of fixed) {
    if (!f.auto) continue;
    const hits = txs.filter((x) => matchesFixed(x, f)).sort((a, b) => a.date.localeCompare(b.date));
    const last = hits[hits.length - 1];
    const lastSeen = last?.date ?? f.last_seen ?? null;
    const stale = !lastSeen || diffDays(today, lastSeen) > RETIRE_AFTER_DAYS;
    const active = stale ? 0 : 1;
    const amount = last ? last.amount : f.amount;
    if (last && last.amount !== f.amount) result.updated.push({ name: f.name, from: f.amount, to: last.amount });
    if (active === 0 && f.active) result.paused.push(f.name);
    if (active === 1 && !f.active) result.resumed.push(f.name);
    if (amount !== f.amount || active !== f.active || lastSeen !== (f.last_seen ?? null)) {
      stmts.push(
        db.prepare('UPDATE fixed_items SET amount = ?, active = ?, last_seen = ? WHERE id = ?').bind(amount, active, lastSeen, f.id),
      );
    }
  }

  // 2) 새로 반복되는 결제 등록 (기준: 이번 달 직전 4개월)
  const candidates = detectRecurring(
    txs.filter(counted),
    fixed,
    { y: t.y, m: t.m },
    dismissedRes.results.map((d) => d.keyword),
  );
  for (const c of candidates) {
    result.added.push({ name: c.merchant, amount: c.lastAmount, day: c.day });
    stmts.push(
      db
        .prepare(
          'INSERT INTO fixed_items (name, type, category, amount, day, match_keyword, active, auto, last_seen) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)',
        )
        .bind(c.merchant, c.type, c.category, c.lastAmount, c.day, c.merchant, c.lastDate),
    );
  }

  if (stmts.length) await db.batch(stmts);
  return result;
}

export function describeOrganize(r: OrganizeResult): string {
  const parts: string[] = [];
  if (r.added.length) parts.push(`${r.added.map((a) => a.name).join(', ')}을(를) 고정지출로 등록했어요`);
  if (r.updated.length) parts.push(`${r.updated.map((u) => u.name).join(', ')} 금액이 바뀌어 고쳤어요`);
  if (r.paused.length) parts.push(`${r.paused.join(', ')}은(는) 두 달 넘게 결제가 없어 쉬게 했어요`);
  if (r.resumed.length) parts.push(`${r.resumed.join(', ')} 결제가 다시 시작돼 살렸어요`);
  return parts.length ? parts.join(' / ') : '바뀐 고정지출이 없어요';
}
