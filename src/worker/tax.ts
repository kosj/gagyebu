// 연말정산 대비: 올해 결제를 공제율이 다른 결제수단별로 정리하고, 총급여를 알려 주면 대략의 공제액을 계산합니다.
// 2026년 귀속 기준: 총급여 25% 초과분부터, 신용 15% · 체크/현금영수증 30% · 도서·공연 등 문화비 30%(총급여 7천만 이하)
// · 전통시장/대중교통 40%. 기본 한도 300만(7천만 이하)/250만, 추가 한도 300만/200만 (자녀 추가 한도 등은 반영 안 함).
// 실제 공제액은 홈택스 연말정산 미리보기에서 확인해야 합니다.

import type { Transaction } from './types.ts';
import { EXCLUDED_CATEGORIES } from './categories.ts';

export interface TaxInput {
  year: number;
  txs: Transaction[];
  salary: number | null;
  priorCredit: number;
  priorDebit: number;
}

const NOT_DEDUCTIBLE_CATEGORIES = new Set(['금융·보험', '주거·통신']);
const NOT_DEDUCTIBLE_KW = /(국세|지방세|세금|과태료|보험|관리비|전기요금|한국전력|한전|수도|도시가스|가스요금|통신|SKT|KT |LG유플러스|유플러스|알뜰폰|상품권|기프트|해외|\bUSD\b|\bJPY\b)/i;
const TRANSIT_KW = /(지하철|버스|티머니|TMONEY|캐시비|레일플러스|코레일|KORAIL|KTX|SRT|에스알|공항철도|고속버스|시외버스)/i;
const TAXI_KW = /(택시|카카오\s*T|타다|우티|\bUT\b)/i;
const CULTURE_KW = /(교보문고|영풍문고|예스24|YES24|알라딘|서점|도서|책방|공연|티켓|인터파크|예매|박물관|미술관|전시|CGV|메가박스|롯데시네마|영화)/i;
const MARKET_KW = /(전통시장|시장)/;

type Bucket = 'credit' | 'debit' | 'cash' | 'pay' | 'transit' | 'culture' | 'excluded';

function bucketOf(t: Transaction): Bucket {
  const name = `${t.merchant} ${t.memo ?? ''}`;
  if (NOT_DEDUCTIBLE_CATEGORIES.has(t.category) || NOT_DEDUCTIBLE_KW.test(name)) return 'excluded';
  if (t.category === '교통' && TRANSIT_KW.test(name) && !TAXI_KW.test(name)) return 'transit';
  if (CULTURE_KW.test(name)) return 'culture';
  if (t.method === 'credit') return 'credit';
  if (t.method === 'debit') return 'debit';
  if (t.method === 'pay') return 'pay';
  return 'cash';
}

export function computeTax(input: TaxInput) {
  const { year, salary } = input;
  const list = input.txs.filter(
    (t) => t.type === 'expense' && !t.canceled && !t.excluded && !EXCLUDED_CATEGORIES.has(t.category) && t.date.startsWith(`${year}-`),
  );
  const sums: Record<Bucket, number> = { credit: 0, debit: 0, cash: 0, pay: 0, transit: 0, culture: 0, excluded: 0 };
  const counts: Record<Bucket, number> = { credit: 0, debit: 0, cash: 0, pay: 0, transit: 0, culture: 0, excluded: 0 };
  const marketCandidates = new Map<string, number>();
  for (const t of list) {
    const b = bucketOf(t);
    sums[b] += t.amount;
    counts[b] += 1;
    if (b !== 'excluded' && MARKET_KW.test(t.merchant)) {
      marketCandidates.set(t.merchant, (marketCandidates.get(t.merchant) ?? 0) + t.amount);
    }
  }
  const firstDate = list.map((t) => t.date).sort()[0] ?? null;

  // 간편결제는 연결된 수단을 알 수 없어 신용카드로 보수적으로 계산합니다.
  const credit = sums.credit + sums.pay + input.priorCredit;
  const debit = sums.debit + input.priorDebit;
  const lowIncome = salary !== null && salary <= 70_000_000;
  const culture = lowIncome ? sums.culture : 0;
  const creditTotal = credit + (lowIncome ? 0 : sums.culture);
  const usage = creditTotal + debit + culture + sums.transit;

  let estimate = null;
  if (salary && salary > 0) {
    const threshold = Math.round(salary * 0.25);
    // 최저사용금액은 신용카드 사용분부터 먼저 채웁니다.
    const parts: Array<{ key: string; amount: number; rate: number; special: boolean }> = [
      { key: 'credit', amount: creditTotal, rate: 0.15, special: false },
      { key: 'debit', amount: debit, rate: 0.3, special: false },
      { key: 'culture', amount: culture, rate: 0.3, special: true },
      { key: 'transit', amount: sums.transit, rate: 0.4, special: true },
    ];
    let left = threshold;
    let basic = 0;
    let special = 0;
    for (const p of parts) {
      const used = Math.min(p.amount, left);
      left -= used;
      const d = (p.amount - used) * p.rate;
      if (p.special) special += d;
      else basic += d;
    }
    const basicLimit = lowIncome ? 3_000_000 : 2_500_000;
    const extraLimit = lowIncome ? 3_000_000 : 2_000_000;
    const total = basic + special;
    const deduction = Math.round(Math.min(total, basicLimit) + Math.min(Math.max(0, total - basicLimit), Math.min(special, extraLimit)));
    const remainingToThreshold = Math.max(0, threshold - usage);
    estimate = {
      threshold,
      usage,
      remainingToThreshold,
      deduction,
      limitReached: total >= basicLimit,
      advice:
        remainingToThreshold > 0
          ? `총급여의 25%(${threshold.toLocaleString('ko-KR')}원)까지 ${remainingToThreshold.toLocaleString('ko-KR')}원 남았어요. 그 전까지는 공제가 없어서 혜택 좋은 신용카드가 유리해요.`
          : total >= basicLimit
            ? '공제 한도를 거의 채웠어요. 남은 기간은 혜택 좋은 신용카드를 써도 돼요.'
            : '25% 문턱을 넘었어요. 남은 기간은 공제율이 두 배인 체크카드·현금영수증이 유리해요.',
    };
  }

  return {
    year,
    firstDate,
    salary,
    priorCredit: input.priorCredit,
    priorDebit: input.priorDebit,
    buckets: [
      { key: 'credit', label: '신용카드', rate: '15%', amount: sums.credit, count: counts.credit },
      { key: 'debit', label: '체크카드', rate: '30%', amount: sums.debit, count: counts.debit },
      { key: 'pay', label: '간편결제', rate: '연결 수단에 따라', amount: sums.pay, count: counts.pay },
      { key: 'cash', label: '현금·계좌이체', rate: '현금영수증 발급분만 30%', amount: sums.cash, count: counts.cash },
      { key: 'transit', label: '대중교통', rate: '40%', amount: sums.transit, count: counts.transit },
      { key: 'culture', label: '도서·공연·영화 등', rate: '30% (총급여 7천만 원 이하)', amount: sums.culture, count: counts.culture },
      { key: 'excluded', label: '공제 안 되는 지출', rate: '세금·보험료·공과금·통신비·관리비·상품권·해외', amount: sums.excluded, count: counts.excluded },
    ],
    marketCandidates: [...marketCandidates.entries()].map(([merchant, amount]) => ({ merchant, amount })).sort((a, b) => b.amount - a.amount),
    estimate,
  };
}
