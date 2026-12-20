// 소비 분석: 월 합계, 지난달 대비, 카테고리·가맹점 증감, 패턴, 고정지출, 카드 결제 예정

import type { Account, Card, FixedItem, Transaction } from './types.ts';
import { EXCLUDED_CATEGORIES, emojiOf } from './categories.ts';
import { cardStatus, type CardStatus } from './billing.ts';
import { addDays as addDaysStr, addMonths, daysInMonth, diffDays, monthKey, splitDate, weekdayOf, ymd, type YM } from './time.ts';

export interface SummaryInput {
  month: YM;
  today: string;
  txs: Transaction[];
  cards: Card[];
  fixed: FixedItem[];
  budget: number | null;
  inboxPending: number;
  /** 사용자가 '고정지출 아님'으로 지운 가맹점 */
  dismissed?: string[];
  accounts?: Account[];
  /** 설정에서 정한 월급날 (없으면 고정수입 '급여'의 날짜를 씁니다) */
  payday?: number | null;
}

/** 월급날 결정: 설정값 > 고정수입(급여 카테고리) 중 가장 큰 항목의 날짜 */
export function resolvePayday(setting: number | null | undefined, fixed: FixedItem[]): { day: number; source: 'setting' | 'fixed' } | null {
  if (setting && setting >= 1 && setting <= 31) return { day: setting, source: 'setting' };
  const salary = fixed
    .filter((f) => f.active && f.type === 'income' && f.category === '급여')
    .sort((a, b) => b.amount - a.amount)[0];
  return salary ? { day: salary.day, source: 'fixed' } : null;
}

/** 오늘이 속한 월급 주기: [지난 월급날, 다음 월급날) */
export function payCycle(today: string, payday: number): { start: string; next: string } {
  const { y, m } = splitDate(today);
  const at = (yy: number, mm: number) => ymd(yy, mm, Math.min(payday, daysInMonth(yy, mm)));
  const thisPay = at(y, m);
  if (today >= thisPay) {
    const n = addMonths(y, m, 1);
    return { start: thisPay, next: at(n.y, n.m) };
  }
  const p = addMonths(y, m, -1);
  return { start: at(p.y, p.m), next: thisPay };
}

const HOUR_BUCKETS = [
  { label: '새벽', from: 0, to: 6 },
  { label: '오전', from: 6, to: 11 },
  { label: '점심', from: 11, to: 14 },
  { label: '오후', from: 14, to: 18 },
  { label: '저녁', from: 18, to: 22 },
  { label: '밤', from: 22, to: 24 },
];
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export function counted(t: Transaction): boolean {
  return !t.canceled && !t.excluded && !EXCLUDED_CATEGORIES.has(t.category);
}

export function merchantKey(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length > 1 && /(점|지점|센터|역)$/.test(words[words.length - 1])) words.pop();
  return words.join(' ').toUpperCase();
}

function sumBy<T>(items: T[], key: (t: T) => string, val: (t: T) => number): Map<string, number> {
  const m = new Map<string, number>();
  for (const it of items) m.set(key(it), (m.get(key(it)) ?? 0) + val(it));
  return m;
}

function pct(cur: number, prev: number): number | null {
  if (prev <= 0) return null;
  return Math.round(((cur - prev) / prev) * 100);
}

function won(n: number): string {
  return `${Math.round(n).toLocaleString('ko-KR')}원`;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export function matchesFixed(t: Transaction, f: FixedItem): boolean {
  if (t.type !== f.type || t.canceled) return false;
  const kw = (f.match_keyword || f.name).trim().toUpperCase();
  if (!kw) return false;
  return t.merchant.toUpperCase().includes(kw) || (t.memo ?? '').toUpperCase().includes(kw);
}

export interface RecurringCandidate {
  merchant: string;
  type: 'expense' | 'income';
  amount: number;
  /** 가장 최근 결제 금액 (요금이 바뀌었는지 확인용) */
  lastAmount: number;
  lastDate: string;
  day: number;
  months: number;
  category: string;
}

/**
 * 매달 반복되는 결제 찾기: 기준 달 직전 4개월 중 3개월 이상, 한 달에 한 번꼴,
 * 비슷한 날짜(표준편차 3일 이하)와 비슷한 금액(변동 20% 이하)으로 나간 가맹점.
 */
export function detectRecurring(
  valid: Transaction[],
  fixed: FixedItem[],
  month: YM,
  dismissed: string[] = [],
): RecurringCandidate[] {
  const keys: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const ym = addMonths(month.y, month.m, -i);
    keys.push(monthKey(ym.y, ym.m));
  }
  const dismissedKeys = new Set(dismissed.map((d) => merchantKey(d)));
  const groups = new Map<string, Transaction[]>();
  for (const t of valid) {
    if (!keys.includes(t.date.slice(0, 7)) || !t.merchant) continue;
    const k = `${t.type}|${merchantKey(t.merchant)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  const out: RecurringCandidate[] = [];
  for (const [k, list] of groups) {
    const months = new Set(list.map((t) => t.date.slice(0, 7)));
    if (months.size < 3 || list.length > months.size + 1) continue;
    if (dismissedKeys.has(k.split('|')[1])) continue;
    const amounts = list.map((t) => t.amount);
    const mean = amounts.reduce((a, b) => a + b, 0) / amounts.length;
    const sd = Math.sqrt(amounts.reduce((a, b) => a + (b - mean) ** 2, 0) / amounts.length);
    const days = list.map((t) => splitDate(t.date).d);
    const dayMean = days.reduce((a, b) => a + b, 0) / days.length;
    const daySd = Math.sqrt(days.reduce((a, b) => a + (b - dayMean) ** 2, 0) / days.length);
    if (mean <= 0 || sd / mean > 0.2 || daySd > 3) continue;
    if (fixed.some((f) => list.some((t) => matchesFixed(t, f)))) continue;
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const last = sorted[sorted.length - 1];
    out.push({
      merchant: last.merchant,
      type: last.type,
      amount: median(amounts),
      lastAmount: last.amount,
      lastDate: last.date,
      day: median(days),
      months: months.size,
      category: last.category,
    });
  }
  return out.sort((a, b) => b.amount - a.amount);
}

export function computeSummary(input: SummaryInput) {
  const { month, today, txs, cards, fixed, budget } = input;
  const dim = daysInMonth(month.y, month.m);
  const mKey = monthKey(month.y, month.m);
  const prevYM = addMonths(month.y, month.m, -1);
  const pKey = monthKey(prevYM.y, prevYM.m);
  const prevDim = daysInMonth(prevYM.y, prevYM.m);
  const todayParts = splitDate(today);
  const isCurrent = todayParts.y === month.y && todayParts.m === month.m;
  const isFuture = ymd(month.y, month.m, 1) > today;
  const dayIndex = isCurrent ? todayParts.d : isFuture ? 0 : dim;
  const comparableDay = Math.min(dayIndex, prevDim);

  const valid = txs.filter(counted);
  const inMonth = (t: Transaction, key: string) => t.date.slice(0, 7) === key;
  const cur = valid.filter((t) => inMonth(t, mKey));
  const prev = valid.filter((t) => inMonth(t, pKey));
  const curExp = cur.filter((t) => t.type === 'expense');
  const curInc = cur.filter((t) => t.type === 'income');
  const prevExp = prev.filter((t) => t.type === 'expense');
  const prevCompExp = isCurrent ? prevExp.filter((t) => splitDate(t.date).d <= comparableDay) : prevExp;

  const expense = curExp.reduce((a, t) => a + t.amount, 0);
  const income = curInc.reduce((a, t) => a + t.amount, 0);
  const prevExpense = prevExp.reduce((a, t) => a + t.amount, 0);
  const prevIncome = prev.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
  const prevComparable = prevCompExp.reduce((a, t) => a + t.amount, 0);

  // 카테고리별
  const catCur = sumBy(curExp, (t) => t.category, (t) => t.amount);
  const catPrevComp = sumBy(prevCompExp, (t) => t.category, (t) => t.amount);
  const catPrevFull = sumBy(prevExp, (t) => t.category, (t) => t.amount);
  const catCount = sumBy(curExp, (t) => t.category, () => 1);
  const catNames = new Set([...catCur.keys(), ...catPrevFull.keys()]);
  const categories = [...catNames]
    .map((name) => {
      const amount = catCur.get(name) ?? 0;
      const prevAmount = catPrevComp.get(name) ?? 0;
      return {
        name,
        emoji: emojiOf(name),
        amount,
        count: catCount.get(name) ?? 0,
        prevAmount,
        prevFull: catPrevFull.get(name) ?? 0,
        delta: amount - prevAmount,
        deltaPct: pct(amount, prevAmount),
        share: expense > 0 ? amount / expense : 0,
      };
    })
    .sort((a, b) => b.amount - a.amount || b.prevFull - a.prevFull);

  const increases = categories
    .filter((c) => c.delta >= 5000 && c.amount > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 5);

  // 가맹점별 증가
  const mCur = sumBy(curExp, (t) => merchantKey(t.merchant || t.category), (t) => t.amount);
  const mPrev = sumBy(prevCompExp, (t) => merchantKey(t.merchant || t.category), (t) => t.amount);
  const mCount = sumBy(curExp, (t) => merchantKey(t.merchant || t.category), () => 1);
  const displayName = new Map<string, string>();
  for (const t of [...prevCompExp, ...curExp]) displayName.set(merchantKey(t.merchant || t.category), t.merchant || t.category);
  const merchantIncreases = [...mCur.entries()]
    .map(([k, amount]) => ({ merchant: displayName.get(k) ?? k, amount, prevAmount: mPrev.get(k) ?? 0, count: mCount.get(k) ?? 0 }))
    .map((x) => ({ ...x, delta: x.amount - x.prevAmount }))
    .filter((x) => x.delta >= 5000)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 5);
  const topMerchants = [...mCur.entries()]
    .map(([k, amount]) => ({ merchant: displayName.get(k) ?? k, amount, count: mCount.get(k) ?? 0 }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);

  // 일별 누적
  const cumulative = (list: Transaction[], days: number) => {
    const daily = new Array(days).fill(0);
    for (const t of list) {
      const d = splitDate(t.date).d;
      if (d <= days) daily[d - 1] += t.amount;
    }
    let run = 0;
    return daily.map((v) => (run += v));
  };
  const daily = {
    current: cumulative(curExp, dayIndex),
    previous: cumulative(prevExp, prevDim),
    daysInMonth: dim,
  };

  // 패턴: 최근 3개월 (선택한 달 포함)
  const startPattern = addMonths(month.y, month.m, -2);
  const patternFrom = ymd(startPattern.y, startPattern.m, 1);
  const patternTo = isCurrent ? today : ymd(month.y, month.m, dim);
  const patternTx = valid.filter((t) => t.type === 'expense' && t.date >= patternFrom && t.date <= patternTo);
  const heat = WEEKDAYS.map(() => HOUR_BUCKETS.map(() => 0));
  const weekdaySum = new Array(7).fill(0);
  for (const t of patternTx) {
    const wd = weekdayOf(t.date);
    weekdaySum[wd] += t.amount;
    if (t.time) {
      const h = Number(t.time.slice(0, 2));
      const bi = HOUR_BUCKETS.findIndex((b) => h >= b.from && h < b.to);
      if (bi >= 0) heat[wd][bi] += t.amount;
    }
  }
  const weekdayDays = new Array(7).fill(0);
  if (patternTo >= patternFrom) {
    const span = diffDays(patternTo, patternFrom) + 1;
    for (let i = 0; i < span; i++) {
      const { y, m, d } = splitDate(patternFrom);
      weekdayDays[weekdayOf(ymd(y, m, d + i))] += 1;
    }
  }
  const weekdayAvg = weekdaySum.map((s, i) => (weekdayDays[i] ? Math.round(s / weekdayDays[i]) : 0));
  const weekendDays = weekdayDays[0] + weekdayDays[6];
  const weekdayOnlyDays = weekdayDays.slice(1, 6).reduce((a, b) => a + b, 0);
  const weekendAvg = weekendDays ? (weekdaySum[0] + weekdaySum[6]) / weekendDays : 0;
  const weekdayOnlyAvg = weekdayOnlyDays ? weekdaySum.slice(1, 6).reduce((a, b) => a + b, 0) / weekdayOnlyDays : 0;

  // 6개월 추이
  const trend = [];
  for (let i = 5; i >= 0; i--) {
    const ym = addMonths(month.y, month.m, -i);
    const key = monthKey(ym.y, ym.m);
    const list = valid.filter((t) => inMonth(t, key));
    trend.push({
      month: key,
      expense: list.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0),
      income: list.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0),
    });
  }

  // 고정지출
  const monthAll = txs.filter((t) => inMonth(t, mKey) && !t.canceled);
  const fixedStatus = fixed
    .filter((f) => f.active)
    .map((f) => {
      const hit = monthAll.find((t) => matchesFixed(t, f));
      const dueDate = ymd(month.y, month.m, Math.min(f.day, dim));
      let status: 'paid' | 'due' | 'upcoming' | 'late' | 'missed';
      if (hit) status = 'paid';
      else if (!isCurrent) status = isFuture ? 'upcoming' : 'missed';
      else if (dueDate < today) status = 'late';
      else if (diffDays(dueDate, today) <= 3) status = 'due';
      else status = 'upcoming';
      return {
        id: f.id,
        name: f.name,
        type: f.type,
        category: f.category,
        emoji: emojiOf(f.category),
        amount: f.amount,
        day: f.day,
        dueDate,
        dday: diffDays(dueDate, today),
        status,
        paidAmount: hit?.amount ?? null,
        paidDate: hit?.date ?? null,
      };
    })
    .sort((a, b) => a.day - b.day);
  const fixedExpenseItems = fixedStatus.filter((f) => f.type === 'expense');
  const fixedTotal = fixedExpenseItems.reduce((a, f) => a + (f.paidAmount ?? f.amount), 0);
  const fixedPaid = fixedExpenseItems.reduce((a, f) => a + (f.paidAmount ?? 0), 0);
  const fixedSpentTx = curExp.filter((t) => fixed.some((f) => f.active && f.type === 'expense' && matchesFixed(t, f)));
  const fixedSpent = fixedSpentTx.reduce((a, t) => a + t.amount, 0);
  const variableSpent = expense - fixedSpent;

  // 고정지출 후보: 지난 4개월 중 3개월 이상, 비슷한 날짜·금액으로 반복된 결제
  const candidates = detectRecurring(valid, fixed, month, input.dismissed ?? []);

  // 카드
  // 지출에서 빼는 카드(회사 복지카드 등)는 카드값 목록에도 넣지 않습니다.
  const cardItems: CardStatus[] = cards.filter((c) => !c.exclude).map((c) => cardStatus(txs, c, today));
  const credit = cardItems.filter((c) => c.next);
  const nextTotal = credit.reduce((a, c) => a + (c.next?.dday !== undefined && c.next.dday <= 31 ? c.next.amount : 0), 0);

  // 예측·예산
  let forecast: number | null = null;
  if (isCurrent && dayIndex > 0) {
    const unpaidFixed = fixedExpenseItems.filter((f) => f.status !== 'paid').reduce((a, f) => a + f.amount, 0);
    const pace = variableSpent / dayIndex;
    forecast = Math.round(expense + pace * (dim - dayIndex) + unpaidFixed);
  }
  const budgetInfo = budget
    ? {
        amount: budget,
        used: expense,
        remaining: budget - expense,
        pct: budget > 0 ? expense / budget : 0,
        perDayLeft: isCurrent ? Math.max(0, Math.floor((budget - expense) / Math.max(1, dim - dayIndex + 1))) : null,
      }
    : null;

  // 한 줄 인사이트
  const insights: Array<{ tone: 'up' | 'down' | 'info'; text: string }> = [];
  if (prevComparable > 0 && expense > 0) {
    const d = expense - prevComparable;
    const p = pct(expense, prevComparable)!;
    const span = isCurrent ? '지난달 같은 기간보다' : '지난달보다';
    if (Math.abs(p) >= 3) {
      insights.push({
        tone: d > 0 ? 'up' : 'down',
        text: `${span} ${won(Math.abs(d))} ${d > 0 ? '더' : '덜'} 썼어요 (${d > 0 ? '+' : ''}${p}%).`,
      });
    }
  }
  if (increases[0] && increases[0].deltaPct !== null && increases[0].deltaPct >= 20) {
    insights.push({ tone: 'up', text: `${increases[0].name} 지출이 ${increases[0].deltaPct}% 늘었어요.` });
  } else if (increases[0] && increases[0].prevAmount === 0) {
    insights.push({ tone: 'up', text: `지난달엔 없던 ${increases[0].name} 지출이 ${won(increases[0].amount)} 생겼어요.` });
  }
  if (weekdayOnlyAvg > 0 && weekendAvg / weekdayOnlyAvg >= 1.3) {
    insights.push({ tone: 'info', text: `주말 하루 평균 지출이 평일의 ${(weekendAvg / weekdayOnlyAvg).toFixed(1)}배예요.` });
  }
  if (budgetInfo && isCurrent) {
    if (budgetInfo.remaining >= 0) {
      insights.push({
        tone: budgetInfo.pct > dayIndex / dim + 0.1 ? 'up' : 'info',
        text: `남은 예산은 ${won(budgetInfo.remaining)}, 하루 ${won(budgetInfo.perDayLeft ?? 0)}씩 쓸 수 있어요.`,
      });
    } else {
      insights.push({ tone: 'up', text: `예산을 ${won(-budgetInfo.remaining)} 넘겼어요.` });
    }
  } else if (forecast && forecast > expense) {
    insights.push({ tone: 'info', text: `이 속도라면 이번 달 지출은 약 ${won(forecast)}이 될 것 같아요.` });
  }
  if (topMerchants[0] && topMerchants[0].count >= 3) {
    insights.push({
      tone: 'info',
      text: `가장 자주 결제한 곳은 ${topMerchants[0].merchant} (${topMerchants[0].count}번, ${won(topMerchants[0].amount)})이에요.`,
    });
  }
  if (expense > 0 && fixedSpent > 0) {
    insights.push({ tone: 'info', text: `이번 달 지출 중 고정지출이 ${Math.round((fixedSpent / expense) * 100)}%예요.` });
  }

  // 월급날 기준 주기와 '실제로 쓸 수 있는 돈'
  const pay = resolvePayday(input.payday, fixed);
  const cycleInfo = pay ? payCycle(today, pay.day) : null;
  const horizon = cycleInfo?.next ?? addDaysStr(today, 30);
  const daysLeft = Math.max(1, diffDays(horizon, today));
  let cycle = null;
  if (cycleInfo && pay) {
    const inCycle = valid.filter((t) => t.date >= cycleInfo.start && t.date <= today);
    const spent = inCycle.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
    const earned = inCycle.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
    const cycleDays = diffDays(cycleInfo.next, cycleInfo.start);
    const elapsed = diffDays(today, cycleInfo.start) + 1;
    cycle = {
      payday: pay.day,
      source: pay.source,
      start: cycleInfo.start,
      next: cycleInfo.next,
      daysLeft: diffDays(cycleInfo.next, today),
      elapsed,
      cycleDays,
      spent,
      earned,
      dailyAvg: Math.round(spent / Math.max(1, elapsed)),
    };
  }
  const accounts = (input.accounts ?? []).map((a) => {
    const currency = a.currency || 'KRW';
    return {
      id: a.id, name: a.name, issuer: a.issuer, hint: a.hint, balance: a.balance, balanceAt: a.balance_at, include: !!a.include,
      currency, krw: currency === 'KRW' ? a.balance : a.krw ?? null,
    };
  });
  let money = null;
  if (accounts.length) {
    const balanceTotal = accounts.filter((a) => a.include).reduce((x, a) => x + (a.krw ?? 0), 0);
    const cardDue: Array<{ name: string; payDate: string; amount: number }> = [];
    for (const c of cardItems) {
      for (const b of [c.next, c.following]) {
        if (b && b.amount > 0 && b.payDate >= today && b.payDate <= horizon) cardDue.push({ name: c.name, payDate: b.payDate, amount: b.amount });
      }
    }
    // 다음 월급날 전에 나갈 고정지출 (이번 달에 이미 낸 건 제외)
    const thisMonthKey = today.slice(0, 7);
    const paidThisMonth = (f: FixedItem) => txs.some((t) => t.date.slice(0, 7) === thisMonthKey && matchesFixed(t, f));
    const fixedDue: Array<{ name: string; dueDate: string; amount: number }> = [];
    const tp = splitDate(today);
    for (const f of fixed) {
      if (!f.active || f.type !== 'expense') continue;
      for (let i = 0; i <= 1; i++) {
        const ym = addMonths(tp.y, tp.m, i);
        const due = ymd(ym.y, ym.m, Math.min(f.day, daysInMonth(ym.y, ym.m)));
        if (due < today || due > horizon) continue;
        if (i === 0 && paidThisMonth(f)) continue;
        fixedDue.push({ name: f.name, dueDate: due, amount: f.amount });
      }
    }
    const cardDueTotal = cardDue.reduce((x, c) => x + c.amount, 0);
    const fixedDueTotal = fixedDue.reduce((x, f) => x + f.amount, 0);
    const available = balanceTotal - cardDueTotal - fixedDueTotal;
    money = {
      balanceTotal,
      cardDue,
      cardDueTotal,
      fixedDue: fixedDue.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      fixedDueTotal,
      available,
      horizon,
      daysLeft,
      perDay: Math.max(0, Math.floor(available / daysLeft)),
    };
  }

  const recent = monthAll
    .slice()
    .sort((a, b) => (b.date + (b.time ?? '')).localeCompare(a.date + (a.time ?? '')) || b.id - a.id)
    .slice(0, 8);

  return {
    month: mKey,
    today,
    isCurrent,
    dayIndex,
    daysInMonth: dim,
    totals: { expense, income, net: income - expense, count: curExp.length },
    prev: { month: pKey, expense: prevExpense, income: prevIncome, comparable: prevComparable, comparableDay },
    budget: budgetInfo,
    forecast,
    categories,
    increases,
    merchantIncreases,
    topMerchants,
    daily,
    pattern: {
      from: patternFrom,
      to: patternTo,
      weekdays: WEEKDAYS,
      buckets: HOUR_BUCKETS.map((b) => b.label),
      heat,
      weekdayAvg,
      weekendAvg: Math.round(weekendAvg),
      weekdayOnlyAvg: Math.round(weekdayOnlyAvg),
    },
    trend,
    fixed: { items: fixedStatus, total: fixedTotal, paid: fixedPaid, spent: fixedSpent, variable: variableSpent, candidates: candidates.filter((c) => c.type === 'expense').slice(0, 6) },
    cards: { nextTotal, items: cardItems },
    insights: insights.slice(0, 4),
    inboxPending: input.inboxPending,
    recent,
    cycle,
    accounts,
    money,
  };
}

export type Summary = ReturnType<typeof computeSummary>;
