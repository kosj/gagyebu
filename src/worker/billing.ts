// 카드 결제일·이용기간으로 결제 예정 금액을 계산합니다.
//
// 이용기간 규칙: "결제월 기준 N개월 전 S일 ~ 그다음 달 S-1일"
//   예) 결제일 14일, 전월 1일~전월 말일  → offset 1, startDay 1
//   예) 결제일 1일,  전전월 18일~전월 17일 → offset 2, startDay 18
// 할부는 할부 수수료를 빼고 원금을 개월 수로 나눠 다음 결제들에 나눠 담습니다.

import type { Card, Transaction } from './types.ts';
import { addDays, addMonths, daysInMonth, diffDays, monthKey, splitDate, ymd, type YM } from './time.ts';

function clampDay(y: number, m: number, d: number): number {
  return Math.min(Math.max(1, d), daysInMonth(y, m));
}

export function payMonthOf(date: string, card: Pick<Card, 'cycle_start_day' | 'cycle_start_offset'>): YM {
  const { y, m, d } = splitDate(date);
  const startDay = clampDay(y, m, card.cycle_start_day);
  const periodStartMonth = d >= startDay ? { y, m } : addMonths(y, m, -1);
  return addMonths(periodStartMonth.y, periodStartMonth.m, card.cycle_start_offset);
}

export function periodOf(pay: YM, card: Pick<Card, 'cycle_start_day' | 'cycle_start_offset'>) {
  const sm = addMonths(pay.y, pay.m, -card.cycle_start_offset);
  const start = ymd(sm.y, sm.m, clampDay(sm.y, sm.m, card.cycle_start_day));
  const em = addMonths(sm.y, sm.m, 1);
  const endExclusive = ymd(em.y, em.m, clampDay(em.y, em.m, card.cycle_start_day));
  return { start, end: addDays(endExclusive, -1) };
}

export function payDateOf(pay: YM, card: Pick<Card, 'pay_day'>): string {
  return ymd(pay.y, pay.m, clampDay(pay.y, pay.m, card.pay_day));
}

export function nextPayMonth(today: string, card: Pick<Card, 'pay_day'>): YM {
  const { y, m } = splitDate(today);
  const thisMonth = { y, m };
  if (payDateOf(thisMonth, card) >= today) return thisMonth;
  return addMonths(y, m, 1);
}

/** 결제월('YYYY-MM') → 청구 금액 */
export function billingByMonth(txs: Transaction[], card: Card): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of txs) {
    if (t.card_id !== card.id || t.type !== 'expense' || t.canceled) continue;
    const n = Math.max(1, t.installment || 1);
    const first = payMonthOf(t.date, card);
    const base = Math.floor(t.amount / n);
    const rest = t.amount - base * n;
    for (let i = 0; i < n; i++) {
      const pm = addMonths(first.y, first.m, i);
      const key = monthKey(pm.y, pm.m);
      out.set(key, (out.get(key) ?? 0) + base + (i === 0 ? rest : 0));
    }
  }
  return out;
}

export interface CardBill {
  payDate: string;
  dday: number;
  amount: number;
  periodStart: string;
  periodEnd: string;
  /** 이용기간이 끝나 금액이 확정됐는지 */
  closed: boolean;
}

export interface CardStatus {
  id: number;
  name: string;
  issuer: string | null;
  kind: 'credit' | 'debit';
  color: string | null;
  last4: string | null;
  next: CardBill | null;
  following: CardBill | null;
  /** 이번 달(달력 기준) 이용 금액 */
  monthUsage: number;
  /** 지난달 이용 금액 (전월 실적 확인용) */
  lastMonthUsage: number;
  monthlyTarget: number | null;
}

export function cardStatus(txs: Transaction[], card: Card, today: string): CardStatus {
  const { y, m } = splitDate(today);
  const thisKey = monthKey(y, m);
  const prev = addMonths(y, m, -1);
  const prevKey = monthKey(prev.y, prev.m);
  let monthUsage = 0;
  let lastMonthUsage = 0;
  for (const t of txs) {
    if (t.card_id !== card.id || t.type !== 'expense' || t.canceled) continue;
    const key = t.date.slice(0, 7);
    if (key === thisKey) monthUsage += t.amount;
    else if (key === prevKey) lastMonthUsage += t.amount;
  }

  const base: CardStatus = {
    id: card.id,
    name: card.name,
    issuer: card.issuer,
    kind: card.kind,
    color: card.color,
    last4: card.last4,
    next: null,
    following: null,
    monthUsage,
    lastMonthUsage,
    monthlyTarget: card.monthly_target,
  };
  if (card.kind !== 'credit') return base;

  const bills = billingByMonth(txs, card);
  const make = (pm: YM): CardBill => {
    const period = periodOf(pm, card);
    const payDate = payDateOf(pm, card);
    return {
      payDate,
      dday: diffDays(payDate, today),
      amount: bills.get(monthKey(pm.y, pm.m)) ?? 0,
      periodStart: period.start,
      periodEnd: period.end,
      closed: today > period.end,
    };
  };
  const np = nextPayMonth(today, card);
  base.next = make(np);
  base.following = make(addMonths(np.y, np.m, 1));
  return base;
}

/** 새로 생기는 카드의 기본 결제일 (대부분 카드가 10일 결제) */
export const DEFAULT_PAY_DAY = 10;

/**
 * 카드사별로 이용기간이 '전월 1일 ~ 전월 말일'이 되는 결제일.
 * 결제일 10일이면 신한·KB국민·우리·NH농협·롯데는 전전월 27일 ~ 전월 26일,
 * 하나는 전전월 28일 ~, 삼성·현대는 전전월 29일 ~ 이 됩니다.
 */
const ALIGNED_DAY: Record<string, number> = {
  신한: 14, KB국민: 14, 우리: 14, NH농협: 14, 롯데: 14, BC: 14, IBK기업: 14, 씨티: 14,
  하나: 13, 삼성: 12, 현대: 12,
};

export function suggestCycle(issuer: string | null, payDay: number): { cycle_start_day: number; cycle_start_offset: number } {
  const aligned = (issuer && ALIGNED_DAY[issuer]) || 14;
  const start = payDay - aligned + 1;
  if (start === 1) return { cycle_start_day: 1, cycle_start_offset: 1 };
  if (start > 1) return { cycle_start_day: start, cycle_start_offset: 1 };
  return { cycle_start_day: start + 30, cycle_start_offset: 2 };
}
