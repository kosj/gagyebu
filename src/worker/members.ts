// 쓰는 사람(가족 구성원)별 지출: 카드·통장에 정한 주인을 따라 기록을 모읍니다.
import type { Account, Transaction } from './types.ts';
import { CATEGORY_MAP, EXCLUDED_CATEGORIES } from './categories.ts';
import { addDays, addMonths, parseMonth } from './time.ts';

export interface MemberTx extends Transaction {
  card_owner: string | null;
  card_name: string | null;
}

/** 기록의 실제 주인: 기록에 적은 사람 > 카드 주인. '-'는 공용(주인 없음). */
export function ownerOf(t: Pick<MemberTx, 'owner' | 'card_owner'>): string | null {
  if (t.owner === '-') return null;
  return t.owner || t.card_owner || null;
}

const counts = (t: MemberTx) => t.type === 'expense' && !t.canceled && !t.excluded && !EXCLUDED_CATEGORIES.has(t.category);

const METHOD: Record<string, string> = { credit: '신용카드', debit: '체크카드', account: '계좌', pay: '간편결제', cash: '현금' };

function monthKey(date: string) {
  return date.slice(0, 7);
}

function sumFx(list: MemberTx[]) {
  const fx = new Map<string, { currency: string; amount: number; krw: number; count: number }>();
  let krwOnly = 0;
  for (const t of list) {
    if (t.fx_currency && t.fx_amount) {
      const e = fx.get(t.fx_currency) ?? { currency: t.fx_currency, amount: 0, krw: 0, count: 0 };
      e.amount += t.fx_amount;
      e.krw += t.amount;
      e.count += 1;
      fx.set(t.fx_currency, e);
    } else krwOnly += t.amount;
  }
  return { fx: [...fx.values()].map((e) => ({ ...e, amount: Math.round(e.amount * 100) / 100 })), krwOnly };
}

/** 이번 달 사람별 합계 (홈 화면 요약용) */
export function memberOverview(month: string, txs: MemberTx[]) {
  const byName = new Map<string, MemberTx[]>();
  for (const t of txs) {
    const o = ownerOf(t);
    if (!o || monthKey(t.date) !== month || !counts(t)) continue;
    byName.set(o, [...(byName.get(o) ?? []), t]);
  }
  return [...byName.entries()]
    .map(([name, list]) => ({ name, total: list.reduce((x, t) => x + t.amount, 0), count: list.length, ...sumFx(list) }))
    .sort((a, b) => b.total - a.total);
}

export interface MemberInput {
  name: string;
  month: string;
  today: string;
  /** 최근 6개월 + 이번 달 기록 (카드 주인 포함) */
  txs: MemberTx[];
  accounts: Account[];
}

export function computeMember({ name, month, today, txs, accounts }: MemberInput) {
  const mine = txs.filter((t) => ownerOf(t) === name);
  const spend = mine.filter(counts);
  const inMonth = spend.filter((t) => monthKey(t.date) === month);
  const { y, m } = parseMonth(month);
  const prev = addMonths(y, m, -1);
  const prevKey = `${prev.y}-${String(prev.m).padStart(2, '0')}`;
  const isCurrent = today.startsWith(month);
  const prevList = spend.filter((t) => monthKey(t.date) === prevKey);
  const sameDay = `${prevKey}-${today.slice(8, 10)}`;
  const prevSame = isCurrent ? prevList.filter((t) => t.date <= sameDay) : prevList;

  const total = inMonth.reduce((x, t) => x + t.amount, 0);
  const prevTotal = prevSame.reduce((x, t) => x + t.amount, 0);

  const catMap = new Map<string, { amount: number; count: number }>();
  for (const t of inMonth) {
    const e = catMap.get(t.category) ?? { amount: 0, count: 0 };
    e.amount += t.amount;
    e.count += 1;
    catMap.set(t.category, e);
  }
  const categories = [...catMap.entries()]
    .map(([c, e]) => ({ name: c, emoji: CATEGORY_MAP.get(c)?.emoji ?? '📦', ...e, share: total ? e.amount / total : 0 }))
    .sort((a, b) => b.amount - a.amount);

  const payMap = new Map<string, number>();
  for (const t of inMonth) {
    const k = t.card_name || METHOD[t.method ?? ''] || '기타';
    payMap.set(k, (payMap.get(k) ?? 0) + t.amount);
  }
  const payments = [...payMap.entries()].map(([label, amount]) => ({ label, amount })).sort((a, b) => b.amount - a.amount);

  // 최근 6개월 추이
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const p = addMonths(y, m, -i);
    const key = `${p.y}-${String(p.m).padStart(2, '0')}`;
    const list = spend.filter((t) => monthKey(t.date) === key);
    months.push({ month: key, total: list.reduce((x, t) => x + t.amount, 0), ...sumFx(list) });
  }

  // 외화 통장이 이 속도면 얼마나 갈지 (최근 30일, 기록이 짧으면 기록한 날수로)
  const since = addDays(today, -29);
  const wallets = accounts
    .filter((a) => a.owner === name)
    .map((a) => {
      const currency = a.currency || 'KRW';
      const used = txs.filter((t) => t.account_id === a.id && t.type === 'expense' && !t.canceled && t.date >= since && t.date <= today);
      const spent = used.reduce((x, t) => x + (currency === 'KRW' ? t.amount : t.fx_amount ?? 0), 0);
      const first = used.reduce((d, t) => (t.date < d ? t.date : d), today);
      const days = Math.max(7, Math.min(30, Math.round((Date.parse(today) - Date.parse(first)) / 86_400_000) + 1));
      const perDay = spent / days;
      return {
        id: a.id, name: a.name, currency, balance: a.balance, krw: currency === 'KRW' ? a.balance : a.krw ?? null, balanceAt: a.balance_at,
        perDay: Math.round(perDay * 100) / 100,
        perMonth: Math.round(perDay * 30),
        runwayDays: perDay > 0 ? Math.floor(a.balance / perDay) : null,
        basisDays: days,
      };
    });

  const items = mine
    .filter((t) => monthKey(t.date) === month)
    .sort((a, b) => (a.date === b.date ? (b.time ?? '').localeCompare(a.time ?? '') : b.date.localeCompare(a.date)));

  return {
    name,
    month,
    isCurrent,
    total,
    prevTotal,
    delta: total - prevTotal,
    count: inMonth.length,
    ...sumFx(inMonth),
    categories,
    payments,
    months,
    wallets,
    items,
  };
}
