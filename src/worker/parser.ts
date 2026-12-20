// 카드사·은행·간편결제 알림 문장을 거래 정보로 바꾸는 파서
// 특정 카드사 양식에 묶이지 않도록 "금액 / 날짜·시간 / 키워드 / 남는 글자 = 가맹점" 순서로 읽습니다.

import { kstNow, pad2, timeKst, todayKst, ymd } from './time.ts';

export interface NotificationInput {
  text: string;
  title?: string | null;
  app?: string | null;
  sender?: string | null;
  /** 알림이 휴대폰에 올라온 시각(ms). 재전송이 늦어져도 날짜를 맞게 잡는 데 씁니다. */
  postedAt?: number | null;
}

export type ParsedKind = 'expense' | 'income' | 'cancel';
export type PayMethod = 'credit' | 'debit' | 'account' | 'pay';

export interface Parsed {
  kind: ParsedKind;
  amount: number;
  date: string;
  time: string | null;
  merchant: string;
  issuer: string | null;
  cardHint: string | null;
  method: PayMethod | null;
  installment: number;
  /** 카드대금·자동이체처럼 지출 분석에서 빼야 할 가능성이 큰 거래 */
  likelyExcluded: boolean;
  /** 결제 완료 알림인데 금액이 없음 (예: 네이버페이 현장결제). amount 는 0 */
  needsAmount?: boolean;
  /** 알림에 함께 온 통장 잔액 (은행 입출금, 체크카드) */
  balance?: number | null;
  /** 알림 속 계좌번호 끝자리 */
  accountHint?: string | null;
  /** 해외 결제: 외화 금액. 원화 금액이 알림에 없으면 amount 는 0 이고 환율로 바꿔 넣습니다. */
  foreign?: { currency: string; amount: number } | null;
  /** 잔액이 외화일 때 그 통화 (예: 신한 SOL트래블 'JPY') */
  balanceCurrency?: string | null;
  /** 분류를 파서가 정할 때 (연금·투자 배당 등) */
  category?: string | null;
  /** 기록에 붙일 메모 */
  memo?: string | null;
}

export interface ParseFailure {
  kind: 'ignore';
  reason: string;
}

// [정규식, 표시 이름] — 앞쪽(머리말)에서만 찾아 가맹점 이름과 헷갈리지 않게 합니다.
const ISSUERS: Array<[RegExp, string]> = [
  [/KB\s*국민|국민카드|국민은행|KB카드|KB스타|\[KB\]|^KB|KB\d/, 'KB국민'],
  [/신한/, '신한'],
  [/삼성카드|삼성\s*\d|삼성\s*\(|^\[?삼성/, '삼성'],
  [/현대카드|^\[?현대\s*\(|^\[?현대\s*\d/, '현대'],
  [/롯데카드|^\[?롯데\s*\(|^\[?롯데\s*\d|^\[?롯데\s*[\d*]{4}/, '롯데'],
  [/하나카드|하나은행|^\[?하나\s*\(|^\[?하나\s*\d/, '하나'],
  [/우리카드|우리은행|^\[?우리\s*\(|^\[?우리\s*\d/, '우리'],
  [/NH\s*농협|농협|NH카드|^\[?NH/, 'NH농협'],
  [/BC카드|비씨카드|\[BC\]|^BC/, 'BC'],
  [/IBK|기업은행|기업카드/, 'IBK기업'],
  [/씨티/, '씨티'],
  [/카카오뱅크|카뱅/, '카카오뱅크'],
  [/토스뱅크/, '토스뱅크'],
  [/토스페이|토스\s*결제/, '토스페이'],
  [/케이뱅크|K뱅크/, '케이뱅크'],
  [/SC제일|제일은행/, 'SC제일'],
  [/우체국/, '우체국'],
  [/새마을/, '새마을금고'],
  [/신협/, '신협'],
  [/수협/, '수협'],
  [/iM뱅크|대구은행|DGB/, 'iM뱅크'],
  [/부산은행|경남은행|BNK/, 'BNK'],
  [/광주은행|전북은행/, 'JB'],
  [/카카오페이/, '카카오페이'],
  [/네이버페이|N\s*pay|Npay/i, '네이버페이'],
  [/페이코|PAYCO/i, '페이코'],
  [/삼성페이|Samsung\s*Pay/i, '삼성페이'],
];

// 안드로이드 앱 패키지 이름에서 발급사 힌트를 얻습니다.
const APP_HINTS: Array<[RegExp, string]> = [
  [/kbcard|kbstar|kbbank/i, 'KB국민'],
  [/shinhan|shcard|\.sol\b/i, '신한'],
  [/samsungcard/i, '삼성'],
  [/hyundaicard/i, '현대'],
  [/lottecard|lcacapp/i, '롯데'],
  [/hanacard|hanaskcard|hanabank|kebhana/i, '하나'],
  [/wooricard|wooribank/i, '우리'],
  [/nh\.|nonghyup|nhcard|nhallone/i, 'NH농협'],
  [/bccard/i, 'BC'],
  [/ibk/i, 'IBK기업'],
  [/kakaobank/i, '카카오뱅크'],
  [/kakaopay/i, '카카오페이'],
  [/viva\.republica|toss/i, '토스'],
  [/kbank/i, '케이뱅크'],
  [/samsung\.android\.spay|samsungpay/i, '삼성페이'],
  [/nhnent\.payapp|payco/i, '페이코'],
  [/naverpay|naverfin|naver|com\.nhn\.android/i, '네이버페이'],
];

const PAY_ISSUERS = new Set(['카카오페이', '네이버페이', '토스페이', '페이코', '삼성페이']);

// 금융 앱으로 보는 패키지 (이 앱들의 알림은 보낸 사람을 따지지 않습니다)
const FINANCE_APP_RE =
  /(card|bank|kbstar|shinhan|\.sol\b|kebhana|nonghyup|nhallone|ibk|kakaopay|viva\.republica|toss|naverpay|naverfin|spay|samsungpay|payco|nhnent\.payapp|miraeasset|kiwoom|truefriend|samsungpop|nhqv|kbsec|shinhaninvest|securities|insurance|wallet)/i;

/** 금융사가 보낸 것으로 보이는 이름 (문자·카톡의 보낸 사람, 알림 제목) */
const FIN_SENDER_RE =
  /(카드|은행|뱅크|페이|pay|증권|투자|금고|신협|농협|수협|우체국|저축|캐피탈|보험|생명|화재|손해|국세|홈택스|환급|토스|bank|card)/i;

/** 가맹점 정보가 없는 카드 결제의 이름 */
export function genericCardMerchant(issuer: string): string {
  return `${issuer}카드 결제`;
}

export function isGenericMerchant(m: string | null | undefined): boolean {
  return !m || /^\S+카드 결제$/.test(m);
}

export function isFinanceApp(app: string | null | undefined): boolean {
  if (!app) return false;
  return FINANCE_APP_RE.test(app) || APP_HINTS.some(([re]) => re.test(app));
}

/**
 * 문자·카톡·기타 앱 알림이 금융사에서 온 것인지.
 * 카톡 개인 대화의 "3만원 보냈어" 같은 말이 지출로 잡히지 않게, 보낸 사람(제목)이 금융사일 때만 받습니다.
 */
export function looksFromFinance(title: string | null | undefined, text: string): boolean {
  const t = (title ?? '').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim();
  if (t && (FIN_SENDER_RE.test(t) || detectIssuer(t))) return true;
  // 저장 안 된 번호(1588-xxxx 등)로 온 기업 문자
  if ((!t || /^[\d\s+()-]+$/.test(t)) && /Web\s*발신/.test(text)) return true;
  return false;
}
const BANK_ONLY = new Set(['카카오뱅크', '토스뱅크', '케이뱅크', 'SC제일', '우체국', '새마을금고', '신협', '수협']);

const IGNORE_RE =
  /(결제\s*예정|청구\s*(금액|예정|서)|명세서|결제일\s*안내|\(광고\)|광고|이벤트|당첨|혜택\s*안내|쿠폰|인증번호|비밀번호|본인\s*확인|로그인|한도\s*(상향|변경|안내)|포인트\s*뽑기|적립\s*되었|적립됐|연체|미납|출금\s*예정|입금\s*예정|자동이체\s*(신청|등록|해지))/;
const CANCEL_RE = /(승인\s*취소|취소\s*승인|결제\s*취소|매출\s*취소|취소\s*완료|\b취소\b|취소\s)/;
const INCOME_RE = /(입금|받았|받은\s*돈|송금\s*받|급여|환급|캐시백\s*지급|이자\s*지급)/;
const EXPENSE_RE = /(승인|결제|사용|출금|이체|송금|인출|자동납부|지불|구매)/;
const CARD_RE = /(카드|승인|일시불|할부|체크|\d{1,2}\s*개월)/;
const SKIP_AMOUNT_BEFORE = /(누적|잔액|잔고|한도|포인트|적립|가능|합계|총|주당배정금|주당)(금액|액)?\s*[:：]?\s*$/;
// 안내·홍보 문구 (금액이 없을 때 '확인 필요'로 남기지 않고 무시)
const INFO_RE = /(안내|추천합니다|추천해요|신청하세요|이용해\s*보세요|포트폴리오|도착했습니다)/;
const INVEST_INCOME_RE = /(배당금\s*입금|분배금\s*입금|권리\s*입금|배당금\s*지급|분배금\s*지급)/;
const FX_CODES = 'KRW|USD|JPY|EUR|CNY|CNH|GBP|HKD|TWD|THB|VND|SGD|AUD|CAD|PHP|CHF|NZD|MYR|IDR|MXN|AED';
const FX_RE = new RegExp(`(?<![A-Z])(${FX_CODES})\\s*([\\d,]+(?:\\.\\d{1,2})?)(?![\\d])`);
const FX_SUFFIX: [RegExp, string][] = [
  [/(?<![\d,.])([\d,]+(?:\.\d{1,2})?)\s*(달러|불)(?![가-힣])/, 'USD'],
  [/(?<![\d,.])([\d,]+)\s*엔(?![가-힣])/, 'JPY'],
  [/(?<![\d,.])([\d,]+(?:\.\d{1,2})?)\s*유로/, 'EUR'],
  [/(?<![\d,.])([\d,]+(?:\.\d{1,2})?)\s*위안/, 'CNY'],
];

/** "JPY 1,518 해외승인", "USD 12.50", "15.99달러" */
export function findForeign(s: string): { currency: string; amount: number; index: number } | null {
  const m = FX_RE.exec(s);
  if (m) {
    const amount = Number(m[2].replace(/,/g, ''));
    if (amount > 0) return { currency: m[1] === 'CNH' ? 'CNY' : m[1], amount, index: m.index };
  }
  for (const [re, cur] of FX_SUFFIX) {
    const x = re.exec(s);
    if (x) {
      const amount = Number(x[1].replace(/,/g, ''));
      if (amount > 0) return { currency: cur, amount, index: x.index };
    }
  }
  return null;
}

const PAID_NO_AMOUNT_RE = /(결제(가)?\s*(되었|됐|완료)|구매(가)?\s*(되었|완료)|주문(이)?\s*완료)/;

/** "관악인헌시장점(메가MGC커피)" → "메가MGC커피 관악인헌시장점" */
function merchantFromTitle(title: string): string {
  const t = title.replace(/\[.*?\]/g, '').trim();
  if (!t || /(카드|은행|뱅크|페이|결제|알림)$/.test(t)) return '';
  const m = /^(.+?)\s*\(([^()]+)\)$/.exec(t);
  if (m) return `${m[2].trim()} ${m[1].trim()}`.slice(0, 40);
  return t.slice(0, 40);
}

function normalize(s: string): string {
  return s
    .replace(/\[?Web\s*발신\]?/gi, ' ')
    .replace(/\[?국외\s*발신\]?/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ /g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toInt(s: string): number {
  return Number(s.replace(/[^\d]/g, ''));
}

interface AmountHit {
  amount: number;
  index: number;
  end: number;
}

function findWonAmount(s: string): AmountHit | null {
  // '배정금액(세전) : 7,275원'처럼 이름표가 붙은 금액을 먼저 봅니다.
  const labelled = /(?<!누적)(배정금액|입금액|지급액|결제금액|승인금액|이용금액|출금액)\s*(?:\(세[전후]\))?\s*[:：]?\s*([\d][\d,]{0,14})\s*원/.exec(s);
  if (labelled) {
    const idx = labelled.index + labelled[0].indexOf(labelled[2]);
    return { amount: toInt(labelled[2]), index: idx, end: labelled.index + labelled[0].length };
  }
  const withWon = /([\d][\d,]{0,14})\s*원/g;
  let m: RegExpExecArray | null;
  while ((m = withWon.exec(s))) {
    const before = s.slice(Math.max(0, m.index - 8), m.index);
    if (SKIP_AMOUNT_BEFORE.test(before)) continue;
    const amount = toInt(m[1]);
    if (amount > 0) return { amount, index: m.index, end: m.index + m[0].length };
  }
  // 삼성페이: '₩13,000 결제 완료'
  const won = /₩\s*([\d][\d,]{0,14})/.exec(s);
  if (won && toInt(won[1]) > 0) return { amount: toInt(won[1]), index: won.index, end: won.index + won[0].length };
  return null;
}

function findAmount(s: string): AmountHit | null {
  const won = findWonAmount(s);
  if (won) return won;
  let m: RegExpExecArray | null;
  // 은행 알림은 '입금 3,000,000'처럼 '원'이 없을 때가 많습니다.
  const afterKeyword = /(입금|출금|이체|송금|인출|결제|승인)\s*[:：]?\s*([\d]{1,3}(?:,\d{3})+|\d{2,9})(?![\d/:.])/g;
  while ((m = afterKeyword.exec(s))) {
    const amount = toInt(m[2]);
    const idx = m.index + m[0].indexOf(m[2]);
    if (amount > 0) return { amount, index: idx, end: idx + m[2].length };
  }
  const comma = /(?<![\d/:.])([\d]{1,3}(?:,\d{3})+)(?![\d])/g;
  while ((m = comma.exec(s))) {
    const before = s.slice(Math.max(0, m.index - 8), m.index);
    if (SKIP_AMOUNT_BEFORE.test(before)) continue;
    return { amount: toInt(m[1]), index: m.index, end: m.index + m[0].length };
  }
  return null;
}

interface DateHit {
  month: number;
  day: number;
  time: string | null;
  index: number;
  end: number;
}

function findDateTime(s: string): DateHit | null {
  const full = /(\d{1,2})\s*[/.\-월]\s*(\d{1,2})\s*일?\s*(?:\(?[월화수목금토일]\)?)?\s*(\d{1,2}):(\d{2})(?::\d{2})?/;
  let m = full.exec(s);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    const hh = Number(m[3]);
    const mm = Number(m[4]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && hh < 24 && mm < 60) {
      return { month, day, time: `${pad2(hh)}:${pad2(mm)}`, index: m.index, end: m.index + m[0].length };
    }
  }
  const dateOnly = /(?<![\d,])(\d{1,2})\s*[/월]\s*(\d{1,2})일?(?!\d|,\d)/;
  m = dateOnly.exec(s);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const after = s.slice(m.index + m[0].length);
      // '12/18 20:53', '12/ 19, 17시 53분'
      const t = /^\s*,?\s*(\d{1,2})\s*(?::|시\s*)(\d{1,2})\s*분?/.exec(after);
      const ok = t && Number(t[1]) < 24 && Number(t[2]) < 60;
      return {
        month,
        day,
        time: ok ? `${pad2(Number(t[1]))}:${pad2(Number(t[2]))}` : null,
        index: m.index,
        end: m.index + m[0].length + (ok ? t[0].length : 0),
      };
    }
  }
  const timeOnly = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/.exec(s);
  if (timeOnly) {
    return {
      month: 0,
      day: 0,
      time: `${pad2(Number(timeOnly[1]))}:${timeOnly[2]}`,
      index: timeOnly.index,
      end: timeOnly.index + timeOnly[0].length,
    };
  }
  return null;
}

function resolveDate(hit: DateHit | null, receivedMs: number): { date: string; time: string | null } {
  const now = kstNow(receivedMs);
  if (!hit || hit.month === 0) {
    return { date: todayKst(receivedMs), time: hit?.time ?? timeKst(receivedMs) };
  }
  let year = now.y;
  // 1월 1일에 받은 12/31 알림처럼 연도가 넘어가는 경우
  if (hit.month > now.m + 1) year -= 1;
  const date = ymd(year, hit.month, hit.day);
  return { date, time: hit.time };
}

export function detectIssuer(head: string, app?: string | null): string | null {
  for (const [re, name] of ISSUERS) if (re.test(head)) return name;
  if (app) for (const [re, name] of APP_HINTS) if (re.test(app)) return name;
  return null;
}

function findCardHint(s: string): string | null {
  const patterns = [
    /\((\d{4})\)/,
    /\(([\d*]{4})\)/,
    /카드\s*(\d{4})(?!\d)/,
    /(?<![\d,])(\d{4})\s*승인/,
    /(?<![\d,])(\d\*\d\*)/,
    /\*{2,}(\d{3,4})(?!\d)/,
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m) return m[1];
  }
  return null;
}

const NOISE_WORDS =
  /(일시불|할부|무이자|\d{1,2}\s*개월|체크카드|체크|신용|해외승인|해외|국내|승인\s*취소|취소|승인|결제|사용|입금|출금|이체|송금|인출|자동이체|자동납부|완료|금액|가맹점|이용|내역|안내|님)/g;

function cleanMerchant(x: string, issuer: string | null): string {
  let s = x;
  s = s.replace(/(잔액|잔고)\s*[A-Z]{3}\s*[\d,]+(\.\d{1,2})?/g, ' ');
  s = s.replace(/(누적|잔액|잔고|사용가능|가능한도|잔여한도|총한도|한도)(금액|액)?\s*[:：]?\s*-?[\d,]+\s*원?/g, ' ');
  // 우리카드: '고성종님 승인내역,31900원, 12/ 19, 17시 53분' (이름·시각만 있고 가맹점이 없음)
  s = s.replace(/\d{1,2}\s*시\s*\d{1,2}\s*분/g, ' ');
  s = s.replace(/[가-힣]{2,4}\s*님/g, ' ');
  s = s.replace(/₩\s*[\d,]*/g, ' ');
  s = s.replace(/\([A-Z]{2}\)/g, ' ');
  s = s.replace(/SOL\s*트래블/gi, ' ');
  s = s.replace(new RegExp(`(?<![A-Z])(${FX_CODES})\\s*[\\d,]+(\\.\\d{1,2})?`, 'g'), ' ');
  s = s.replace(/[\d,]+(\.\d{1,2})?\s*(달러|불|엔|유로|위안)(?![가-힣])/g, ' ');
  // "고*종 트립투로카(6*2*)": 이름 + 카드 상품명 + 카드번호
  s = s.replace(/[가-힣]\*[가-힣]\s*\S+\s*\([\d*]{4}\)/g, ' ');
  s = s.replace(/-?[\d][\d,]*\s*원/g, ' ');
  s = s.replace(/(?<![\d])[\d]{1,3}(?:,\d{3})+(?![\d])/g, ' ');
  s = s.replace(/(→|->|⇒)\s*내?\s*[^\s]*(통장|계좌)[^\s]*/g, ' ');
  s = s.replace(/내\s*[^\s]*(통장|계좌)[^\s]*/g, ' ');
  s = s.replace(/[가-힣]\*[가-힣]?\s*님?/g, ' ');
  s = s.replace(/[\d][\d*\-]{5,}[\d*]/g, ' ');
  s = s.replace(/\([\d*]{4}\)|\d\*\d\*|\*{2,}\d+/g, ' ');
  s = s.replace(/\d{1,2}\s*[/.]\s*\d{1,2}|\d{1,2}:\d{2}(:\d{2})?/g, ' ');
  if (issuer) {
    const esc = issuer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`${esc}\\s*(카드|은행|뱅크|체크)?`, 'g'), ' ');
  }
  s = s.replace(/[가-힣A-Za-z]{1,6}(카드|은행)(?=\s|$|\d|\()/g, ' ');
  s = s.replace(/(토스뱅크|카카오뱅크|케이뱅크|카카오페이|네이버페이|토스페이|토스)/g, ' ');
  s = s.replace(NOISE_WORDS, ' ');
  s = s.replace(/\b(KB|NH|BC|IBK)\b/g, ' ');
  s = s.replace(/^\s*\d{4}\s+/, ' ');
  s = s.replace(/[[\]{}()<>|/·•:：,;~!]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[-–—\s]+|[-–—\s]+$/g, '');
  return s.slice(0, 40);
}

export function parseNotification(input: NotificationInput, receivedMs: number = Date.now()): Parsed | ParseFailure {
  const title = normalize(input.title ?? '');
  const body = normalize(input.text ?? '');
  const s = normalize(`${title} ${body}`);
  if (!s) return { kind: 'ignore', reason: '내용이 비어 있어요' };

  // '입출금통장' 같은 단어가 출금으로 읽히지 않도록 판별용 문장에서 지웁니다.
  const k = s.replace(/입출금/g, ' ');
  const hasTxWord = EXPENSE_RE.test(k) || INCOME_RE.test(k) || /(일시불|할부|\d{1,2}\s*개월)/.test(k);
  if (IGNORE_RE.test(s) && !/(승인|입금되|출금되|결제되|결제\s*완료)/.test(s)) {
    return { kind: 'ignore', reason: '결제·입출금 알림이 아니에요 (안내/광고)' };
  }
  if (!hasTxWord) return { kind: 'ignore', reason: '결제·입금 관련 단어가 없어요' };

  // 해외 결제: 외화 금액이 있으면 원화 금액('원'이 붙은 것)만 믿고, 없으면 환율로 바꾸도록 0으로 둡니다.
  let fx = findForeign(s);
  let memo: string | null = null;
  let amountHit: AmountHit | null;
  if (fx && fx.currency === 'KRW') {
    // 해외 가맹점에서 원화로 결제 (DCC): 금액은 그대로, 수수료가 더 붙을 수 있다고 적어 둡니다.
    amountHit = { amount: Math.round(fx.amount), index: fx.index, end: fx.index };
    memo = '해외 원화결제 (수수료가 더 붙을 수 있어요)';
    fx = null;
  } else if (fx) {
    amountHit = findWonAmount(s) ?? { amount: 0, index: fx.index, end: fx.index };
  } else amountHit = findAmount(s);
  if (!amountHit) {
    // 네이버페이 현장결제처럼 "결제되었습니다"만 오고 금액이 없는 알림: 가맹점·시각만 살려 둡니다.
    if (PAID_NO_AMOUNT_RE.test(k) && !CANCEL_RE.test(k)) {
      const dt = findDateTime(s);
      const { date, time } = resolveDate(dt, receivedMs);
      const issuer = detectIssuer(title || s.slice(0, 30), input.app ?? input.sender ?? null);
      return {
        kind: 'expense',
        amount: 0,
        date,
        time,
        merchant: merchantFromTitle(title) || cleanMerchant(body.replace(/(외\s*\d+\s*건)?\s*상품이.*$/, ''), issuer),
        issuer,
        cardHint: null,
        method: issuer && PAY_ISSUERS.has(issuer) ? 'pay' : null,
        installment: 1,
        likelyExcluded: false,
        needsAmount: true,
      };
    }
    if (INFO_RE.test(s)) return { kind: 'ignore', reason: '결제·입출금 알림이 아니에요 (안내)' };
    return { kind: 'ignore', reason: '금액을 찾지 못했어요' };
  }
  if (amountHit.amount > 1_000_000_000) return { kind: 'ignore', reason: '금액이 너무 커요' };

  // 머리말: 제목 + 본문의 금액 앞부분. 발급사는 여기서만 찾습니다.
  const head = `${title} ${s.slice(0, Math.min(amountHit.index, 40))}`;
  const issuer = detectIssuer(head.trim(), input.app ?? input.sender ?? null);

  let kind: ParsedKind;
  if (CANCEL_RE.test(k) && /(승인|결제|매출|취소)/.test(k)) kind = 'cancel';
  else if (INCOME_RE.test(k) && !/(출금|결제|승인|지불)/.test(k.replace(/입금/g, ''))) kind = 'income';
  else if (/입금/.test(k) && !/출금/.test(k)) kind = 'income';
  else kind = 'expense';

  const dt = findDateTime(s);
  const { date, time } = resolveDate(dt, receivedMs);

  let installment = 1;
  const inst = /(\d{1,2})\s*개월/.exec(s);
  if (inst) {
    const n = Number(inst[1]);
    if (n >= 2 && n <= 36) installment = n;
  }

  const isCardish = CARD_RE.test(k) && !(issuer && BANK_ONLY.has(issuer) && !/카드|체크/.test(k));
  let method: PayMethod | null;
  if (issuer && PAY_ISSUERS.has(issuer)) method = 'pay';
  else if (isCardish && /(승인|일시불|할부|개월|카드)/.test(k) && !/(입금|출금)/.test(k)) {
    method = /체크/.test(k) ? 'debit' : 'credit';
  } else if (/(입금|출금|이체|송금|인출|자동이체|자동납부)/.test(k)) method = 'account';
  else method = isCardish ? 'credit' : null;

  // 신한 SOL트래블처럼 외화 잔액에서 바로 빠지는 결제는 체크카드입니다.
  const fxWallet = /(?:잔액|잔고)\s*([A-Z]{3})\s*([\d,]+(?:\.\d{1,2})?)/.exec(s);
  if (fxWallet && fxWallet[1] !== 'KRW' && kind === 'expense') method = 'debit';

  // 가맹점: 날짜·시간 뒤의 남은 글자를 먼저 보고, 없으면 앞부분을 봅니다.
  let merchant = '';
  if (dt) merchant = cleanMerchant(s.slice(dt.end), issuer);
  if (!merchant) {
    const before = dt ? s.slice(0, dt.index) : s;
    merchant = cleanMerchant(before, issuer);
  }
  if (!merchant && body && title) merchant = cleanMerchant(body, issuer);
  // 삼성페이: 제목 '₩13,000 결제 완료', 본문은 가맹점 이름
  if (/^₩?\s*[\d,]+\s*원?\s*(결제|승인)\s*완료$/.test(title) && body) merchant = cleanMerchant(body, issuer) || merchant;
  // "명륜진사갈비신림점에서 62,800원 결제되었습니다" (네이버페이 등)
  const at = /^(.{2,40}?)에서\s*[\d,]+\s*원\s*(결제|사용|구매)/.exec(body);
  if (at) merchant = cleanMerchant(at[1], issuer) || merchant;

  const cardHint = method === 'credit' || method === 'debit' ? findCardHint(s) : null;
  // 카드사 문자에 가맹점이 없으면 '우리카드 결제'처럼 둡니다 (간편결제 알림이 오면 그 가맹점으로 채웁니다).
  if (!merchant && (method === 'credit' || method === 'debit') && issuer && !PAY_ISSUERS.has(issuer)) merchant = genericCardMerchant(issuer);

  // 증권사 배당·분배금: 연금·ISA 계좌 안에서 다시 투자되는 돈이라 생활비 수입과 나눕니다.
  let category: string | null = null;
  if (kind === 'income' && INVEST_INCOME_RE.test(s)) {
    const inst = /\[?([가-힣A-Za-z]{2,10}(?:증권|투자증권))\]?/.exec(s)?.[1] ?? '';
    const acct = /개인형\s*IRP|IRP/.test(s) ? 'IRP' : /\bDC\b|DC\s*계좌|확정기여/.test(s) ? 'DC' : /ISA/.test(s) ? 'ISA' : /연금저축/.test(s) ? '연금저축' : '';
    merchant = `${inst} ${acct} ${/분배금/.test(s) ? '분배금' : '배당'}`.replace(/\s+/g, ' ').trim();
    category = '투자·연금';
  }

  // 통장에서 카드값이 빠져나간 알림: 카드 승인 알림과 이중으로 잡히지 않게 분석에서 빼도록 표시합니다.
  let likelyExcluded = false;
  if (kind === 'expense' && method === 'account') {
    const tail = dt ? s.slice(dt.end) : s;
    const cardPay = /([가-힣A-Z]{1,6})카드(?!\s*\d{4}\s*승인)/.exec(tail);
    if (cardPay || /카드\s*(대금|결제)/.test(s)) {
      likelyExcluded = true;
      if (cardPay) merchant = `${cardPay[1]}카드 대금`;
      else if (!merchant) merchant = '카드 대금';
    }
  }

  // 통장 잔액: 은행 입출금·체크카드 알림에만 (신용카드의 '누적'은 잔액이 아님)
  let balance = method === 'account' || method === 'debit' ? findBalance(s) : null;
  let balanceCurrency: string | null = null;
  if (fxWallet && fxWallet[1] !== 'KRW') {
    balance = Number(fxWallet[2].replace(/,/g, ''));
    balanceCurrency = fxWallet[1];
  }

  return {
    kind,
    amount: amountHit.amount,
    date,
    time,
    merchant,
    issuer,
    cardHint,
    method,
    installment: method === 'credit' ? installment : 1,
    likelyExcluded,
    balance,
    accountHint: balance !== null ? findAccountHint(s) : null,
    foreign: fx ? { currency: fx.currency, amount: fx.amount } : null,
    balanceCurrency,
    category,
    memo,
  };
}

/** "잔액 5,123,000" / "잔고:1,234원" / "이용가능잔액 …" */
export function findBalance(s: string): number | null {
  const m = /(?:잔액|잔고)\s*[:：]?\s*(-?)\s*([\d,]{1,15})\s*원?/.exec(s);
  if (!m) return null;
  const n = toInt(m[2]);
  if (!Number.isFinite(n)) return null;
  return m[1] === '-' ? -n : n;
}

/** "110-***-123456" → "3456", "123456**789" → "789" */
export function findAccountHint(s: string): string | null {
  const m = /(?<![\d,])(\d{2,6}[-*]*\*+[-*\d]*\d{2,6})(?![\d,])/.exec(s);
  if (!m) return null;
  const digits = /(\d+)$/.exec(m[1]);
  return digits ? digits[1].slice(-4) : null;
}
