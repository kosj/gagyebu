// 휴대폰 알림 수신: 어떤 포워더 앱이 보내든 최대한 받아들이도록 느슨하게 읽습니다.

import type { Account, Card, D1Database, Transaction } from './types.ts';
import { isFinanceApp, isGenericMerchant, looksFromFinance, parseNotification, type NotificationInput, type Parsed } from './parser.ts';
import { classify, type UserRule } from './categories.ts';
import { addDays, todayKst } from './time.ts';
import { DEFAULT_PAY_DAY, suggestCycle } from './billing.ts';
import { sha256 } from './auth.ts';

const TEXT_KEYS = [
  'text', 'message', 'msg', 'body', 'content', 'sms', 'smsbody', 'sms_body', 'bigtext', 'big_text',
  'android.text', 'android.bigtext', 'notification_text', 'not_text', 'notificationtext', 'description',
];
const TITLE_KEYS = ['title', 'android.title', 'not_title', 'subject', 'notification_title', 'notificationtitle'];
const APP_KEYS = ['app', 'package', 'packagename', 'package_name', 'app_name', 'appname', 'pkg', 'application'];
const SENDER_KEYS = ['sender', 'from', 'phone', 'address', 'number', 'originatingaddress', 'phone_number'];

function lowerKeys(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k.toLowerCase()] = v;
  return out;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  const lo = lowerKeys(obj);
  for (const k of keys) {
    const v = lo[k];
    if (typeof v === 'string' && v.trim()) return v;
    if (typeof v === 'number') return String(v);
  }
  // 한 단계 안쪽(예: { notification: { title, text } })까지 찾아봅니다.
  for (const v of Object.values(lo)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const inner = lowerKeys(v as Record<string, unknown>);
      for (const k of keys) {
        const iv = inner[k];
        if (typeof iv === 'string' && iv.trim()) return iv;
      }
    }
  }
  return undefined;
}

function toInput(item: unknown): NotificationInput | null {
  if (typeof item === 'string') return item.trim() ? { text: item } : null;
  if (!item || typeof item !== 'object') return null;
  const obj = item as Record<string, unknown>;
  const text = pickString(obj, TEXT_KEYS);
  const title = pickString(obj, TITLE_KEYS);
  if (!text && !title) return null;
  const posted = Number(pickString(obj, ['postedat', 'posted_at', 'posttime', 'timestamp', 'when']));
  return {
    text: text ?? '',
    title: title ?? null,
    app: pickString(obj, APP_KEYS) ?? null,
    sender: pickString(obj, SENDER_KEYS) ?? null,
    postedAt: Number.isFinite(posted) && posted > 0 ? (posted < 1e12 ? posted * 1000 : posted) : null,
  };
}

export async function readPayload(req: Request): Promise<NotificationInput[]> {
  const ct = (req.headers.get('Content-Type') ?? '').toLowerCase();
  let data: unknown;
  if (ct.includes('multipart/form-data')) {
    const form = await req.formData();
    const obj: Record<string, unknown> = {};
    form.forEach((v, k) => {
      if (typeof v === 'string') obj[k] = v;
    });
    data = obj;
  } else {
    const raw = await req.text();
    if (ct.includes('application/x-www-form-urlencoded')) {
      data = Object.fromEntries(new URLSearchParams(raw));
    } else {
      try {
        data = /^\s*[[{]/.test(raw) ? JSON.parse(raw) : raw;
      } catch {
        data = raw;
      }
    }
  }
  const list: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).messages)
      ? ((data as Record<string, unknown>).messages as unknown[])
      : [data];
  return list.map(toInput).filter((x): x is NotificationInput => !!x).slice(0, 20);
}

const ISSUER_COLORS: Record<string, string> = {
  신한: '#2346b5',
  KB국민: '#6b5a45',
  삼성: '#1b3a8a',
  현대: '#26282c',
  롯데: '#c8232c',
  하나: '#00796f',
  우리: '#0a5ea8',
  NH농협: '#13834a',
  BC: '#d1343b',
  IBK기업: '#0d4f97',
  씨티: '#0b3a6b',
  카카오뱅크: '#f2d500',
  토스뱅크: '#1b64f2',
  케이뱅크: '#3b2bd1',
};

export function issuerColor(issuer: string | null): string {
  return (issuer && ISSUER_COLORS[issuer]) || '#4b5563';
}

async function findOrCreateCard(db: D1Database, p: Parsed): Promise<number | null> {
  if (!p.issuer || (p.method !== 'credit' && p.method !== 'debit')) return null;
  const { results } = await db.prepare('SELECT * FROM cards WHERE issuer = ? AND kind = ?').bind(p.issuer, p.method).all<Card>();
  if (results.length) {
    const exact = p.cardHint ? results.find((c) => c.last4 && c.last4 === p.cardHint) : undefined;
    if (exact) return exact.id;
    const noHint = results.find((c) => !c.last4);
    if (!p.cardHint) return (noHint ?? results[0]).id;
    if (noHint) {
      // 번호 없이 등록된 카드에 처음 보는 번호가 오면 그 카드에 번호를 붙여 줍니다.
      await db.prepare('UPDATE cards SET last4 = ? WHERE id = ?').bind(p.cardHint, noHint.id).run();
      return noHint.id;
    }
  }
  const name = `${p.issuer}${p.method === 'debit' ? '체크' : '카드'}${p.cardHint ? ` ${p.cardHint}` : ''}`;
  const cyc = suggestCycle(p.issuer, DEFAULT_PAY_DAY);
  const res = await db
    .prepare(
      'INSERT INTO cards (name, issuer, last4, kind, pay_day, cycle_start_day, cycle_start_offset, color, auto_created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)',
    )
    .bind(name, p.issuer, p.cardHint, p.method, DEFAULT_PAY_DAY, cyc.cycle_start_day, cyc.cycle_start_offset, issuerColor(p.issuer))
    .run();
  return Number(res.meta.last_row_id);
}

// 결제 알림이 아닌 게 분명한 앱 (포워더에 앱 필터를 안 걸었을 때 대화 내용이 결제로 읽히지 않게)
const NON_FINANCE_APPS = [
  /^com\.anthropic\./, /^com\.openai\./, /^com\.google\.android\.apps\.bard/, /^com\.microsoft\.copilot/,
  /^com\.google\.android\.youtube/, /^com\.instagram\./, /^com\.facebook\./, /^com\.twitter\./, /^com\.discord/,
  /^com\.slack/, /^org\.telegram\./, /^com\.cardmoa\.forwarder$/,
];

const NO_AMOUNT_NOTE = '금액이 없는 결제 알림이에요. 눌러서 금액만 넣어 주세요';

function bigrams(s: string): Set<string> {
  const t = s.toUpperCase().replace(/[^0-9A-Z가-힣]/g, '');
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

/** 두 가맹점 이름이 같은 곳으로 보이는지 (글자 두 개짜리 조각이 2개 이상 겹치면) */
export function sameMerchant(a: string, b: string): boolean {
  const A = bigrams(a);
  let n = 0;
  for (const g of bigrams(b)) if (A.has(g) && ++n >= 2) return true;
  return false;
}

const CURRENCY_NAME: Record<string, string> = { JPY: '엔화', USD: '달러', EUR: '유로', CNY: '위안화', GBP: '파운드', HKD: '홍콩달러', TWD: '대만달러', THB: '바트', VND: '동', SGD: '싱가포르달러', AUD: '호주달러', CAD: '캐나다달러' };

function accountName(issuer: string, currency = 'KRW'): string {
  if (currency !== 'KRW') return `${issuer} ${CURRENCY_NAME[currency] ?? currency}통장`;
  return /(은행|뱅크|금고|신협|수협|우체국)$/.test(issuer) ? issuer : `${issuer}은행`;
}

/**
 * 같은 결제가 두 번 들어왔을 때(네이버페이 + 카드 문자 등) 먼저 기록된 쪽에 빠진 정보를 채웁니다.
 * - 간편결제로 먼저 기록됐으면 카드 정보를 붙여 카드값 계산에 들어가게 하고
 * - 카드 문자에 가맹점이 없었으면 간편결제 알림의 가맹점으로 채웁니다.
 */
async function cardExcluded(db: D1Database, cardId: number | null): Promise<boolean> {
  if (!cardId) return false;
  const c = await db.prepare('SELECT exclude FROM cards WHERE id = ?').bind(cardId).first<{ exclude: number }>();
  return !!c?.exclude;
}

async function mergeInto(db: D1Database, txId: number, p: Parsed): Promise<void> {
  const t = await db.prepare('SELECT * FROM transactions WHERE id = ?').bind(txId).first<Transaction>();
  if (!t) return;
  const sets: string[] = [];
  const vals: unknown[] = [];
  let memo = t.memo;
  if (!t.card_id && (p.method === 'credit' || p.method === 'debit')) {
    const cardId = await findOrCreateCard(db, p);
    if (cardId) {
      sets.push('card_id = ?', 'method = ?', 'issuer = ?');
      vals.push(cardId, p.method, p.issuer);
      // 회사 복지카드처럼 지출에서 빼는 카드로 낸 결제였으면 빼 둡니다.
      if (await cardExcluded(db, cardId)) sets.push('excluded = 1');
      if (!memo && t.issuer && t.issuer !== p.issuer) memo = `${t.issuer}로 결제`;
    }
  }
  if (isGenericMerchant(t.merchant) && p.merchant && !isGenericMerchant(p.merchant)) {
    sets.push('merchant = ?');
    vals.push(p.merchant);
    if (t.category === '기타') {
      sets.push('category = ?');
      vals.push(p.category ?? classify(p.merchant, t.type, await loadRules(db)));
    }
    if (!t.owner) {
      const owner = await ownerForMerchant(db, p.merchant);
      if (owner) {
        sets.push('owner = ?');
        vals.push(owner);
      }
    }
    if (!memo && p.method === 'pay' && p.issuer) memo = `${p.issuer}로 결제`;
  }
  if (memo !== t.memo) {
    sets.push('memo = ?');
    vals.push(memo);
  }
  if (!sets.length) return;
  await db.prepare(`UPDATE transactions SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ?`).bind(...vals, txId).run();
}

/** 알림의 잔액으로 통장 잔고를 갱신합니다 (더 최근 알림일 때만). 갱신한 계좌 id를 돌려줍니다. */
export async function updateAccountBalance(db: D1Database, p: Parsed): Promise<number | null> {
  if (p.balance === null || p.balance === undefined || !p.issuer) return null;
  const currency = p.balanceCurrency || 'KRW';
  const { results } = await db.prepare('SELECT * FROM accounts WHERE issuer = ? AND currency = ?').bind(p.issuer, currency).all<Account>();
  let acc =
    (p.accountHint ? results.find((a) => a.hint && a.hint === p.accountHint) : undefined) ??
    results.find((a) => !a.hint) ??
    (!p.accountHint ? results[0] : undefined);
  const stamp = `${p.date} ${p.time ?? '00:00'}`;
  if (!acc) {
    const res = await db
      .prepare('INSERT INTO accounts (name, issuer, hint, balance, balance_at, currency, include, auto_created) VALUES (?, ?, ?, ?, ?, ?, ?, 1)')
      // 외화 통장은 '쓸 수 있는 돈' 계산에서 기본으로 뺍니다.
      .bind(accountName(p.issuer, currency), p.issuer, p.accountHint ?? null, p.balance, stamp, currency, currency === 'KRW' ? 1 : 0)
      .run();
    return Number(res.meta.last_row_id);
  }
  if (!acc.hint && p.accountHint) {
    await db.prepare('UPDATE accounts SET hint = ? WHERE id = ?').bind(p.accountHint, acc.id).run();
    acc = { ...acc, hint: p.accountHint };
  }
  if (!acc.balance_at || stamp >= acc.balance_at) {
    await db.prepare('UPDATE accounts SET balance = ?, balance_at = ? WHERE id = ?').bind(p.balance, stamp, acc.id).run();
  }
  return acc.id;
}

function minutes(t: string | null): number | null {
  if (!t) return null;
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
}

export interface IngestResult {
  status: 'parsed' | 'duplicate' | 'unparsed' | 'ignored' | 'canceled';
  inboxId: number;
  transaction?: Transaction;
  reason?: string;
}

async function addInbox(
  db: D1Database,
  input: NotificationInput,
  hash: string,
  status: 'parsed' | 'duplicate' | 'unparsed' | 'ignored',
  txId: number | null,
  note: string | null,
): Promise<number> {
  const res = await db
    .prepare('INSERT INTO inbox (app, sender, title, text, hash, status, transaction_id, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      input.app?.slice(0, 120) ?? null,
      input.sender?.slice(0, 60) ?? null,
      input.title?.slice(0, 200) ?? null,
      input.text.slice(0, 2000),
      hash,
      status,
      txId,
      note,
    )
    .run();
  return Number(res.meta.last_row_id);
}

/** 가맹점별로 기억한 '누구 지출' (가장 긴 키워드 우선, 대소문자 무시) */
export async function ownerForMerchant(db: D1Database, merchant: string): Promise<string | null> {
  if (!merchant) return null;
  const { results } = await db.prepare('SELECT keyword, owner FROM owner_rules').all<{ keyword: string; owner: string }>();
  const m = merchant.toUpperCase();
  const hit = results.filter((r) => r.keyword && m.includes(r.keyword.toUpperCase())).sort((a, b) => b.keyword.length - a.keyword.length)[0];
  return hit?.owner ?? null;
}

export async function loadRules(db: D1Database): Promise<UserRule[]> {
  const { results } = await db.prepare('SELECT keyword, category FROM category_rules').all<UserRule>();
  return results;
}

const FX_TTL_MS = 6 * 3_600_000;

export interface FxRate {
  rate: number;
  /** 'YYYY-MM-DD' 환율 기준일 */
  date: string;
}

/** 외화 1단위의 원화 값. 6시간 캐시, 가져오지 못하면 마지막 값을 씁니다. */
export async function fxRate(db: D1Database, currency: string, nowMs: number = Date.now(), fetcher: typeof fetch = fetch): Promise<FxRate | null> {
  const key = `fx_${currency}`;
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  let cached: (FxRate & { at: number }) | null = null;
  try {
    cached = row ? JSON.parse(row.value) : null;
  } catch {
    cached = null;
  }
  if (cached && nowMs - cached.at < FX_TTL_MS) return { rate: cached.rate, date: cached.date };
  try {
    const res = await fetcher(`https://open.er-api.com/v6/latest/${currency}`, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(String(res.status));
    const j = (await res.json()) as { result?: string; rates?: Record<string, number>; time_last_update_unix?: number };
    const rate = j.rates?.KRW;
    if (j.result !== 'success' || !rate || !(rate > 0)) throw new Error('no KRW');
    const date = j.time_last_update_unix ? todayKst(j.time_last_update_unix * 1000) : todayKst(nowMs);
    await db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(key, JSON.stringify({ rate, date, at: nowMs }))
      .run();
    return { rate, date };
  } catch {
    return cached ? { rate: cached.rate, date: cached.date } : null;
  }
}

export function fxMemo(currency: string, amount: number, fx: FxRate): string {
  const per = currency === 'JPY' || currency === 'VND' || currency === 'IDR' ? 100 : 1;
  const amt = amount.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const rate = (fx.rate * per).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return `${currency} ${amt} × ${per === 100 ? '100' : '1'}${currency === 'JPY' ? '엔' : ''}당 ${rate}원 (${Number(fx.date.slice(5, 7))}/${Number(fx.date.slice(8, 10))} 환율, 카드 수수료 제외)`;
}

export async function ingestOne(db: D1Database, input: NotificationInput, nowMs: number = Date.now()): Promise<IngestResult> {
  const hash = await sha256(`${input.app ?? ''}|${input.title ?? ''}|${input.text}`.replace(/\s+/g, ' ').trim());
  const sameText = await db
    .prepare("SELECT id, transaction_id FROM inbox WHERE hash = ? AND received_at > datetime('now', '-1 day') LIMIT 1")
    .bind(hash)
    .first<{ id: number; transaction_id: number | null }>();
  if (sameText) {
    const id = await addInbox(db, input, hash, 'duplicate', sameText.transaction_id, '같은 알림이 이미 들어왔어요');
    return { status: 'duplicate', inboxId: id, reason: '같은 알림이 이미 들어왔어요' };
  }

  // 휴대폰이 알려 준 알림 시각이 그럴듯하면(최근 7일 이내) 그 시각 기준으로 날짜를 잡습니다.
  const when = input.postedAt && input.postedAt <= nowMs + 5 * 60_000 && input.postedAt >= nowMs - 7 * 86_400_000 ? input.postedAt : nowMs;
  if (input.app && NON_FINANCE_APPS.some((re) => re.test(input.app!))) {
    const id = await addInbox(db, input, hash, 'ignored', null, '금융 앱 알림이 아니에요');
    return { status: 'ignored', inboxId: id, reason: '금융 앱 알림이 아니에요' };
  }

  // 금융 앱이 아닌 곳(문자·카톡·기타)에서 온 알림은 보낸 사람이 금융사일 때만 받습니다.
  if (input.app && !isFinanceApp(input.app) && !looksFromFinance(input.title ?? input.sender, input.text)) {
    const note = '금융사에서 온 알림이 아니에요';
    const id = await addInbox(db, input, hash, 'ignored', null, note);
    return { status: 'ignored', inboxId: id, reason: note };
  }

  const p = parseNotification(input, when);
  if (p.kind !== 'ignore' && p.needsAmount) {
    // 같은 결제가 카드 승인 알림으로 이미 들어왔으면 그걸로 충분합니다.
    const { results } = await db
      .prepare("SELECT id, time, merchant FROM transactions WHERE date = ? AND type = 'expense' AND canceled = 0 AND origin = 'notification'")
      .bind(p.date)
      .all<{ id: number; time: string | null; merchant: string }>();
    const pm = minutes(p.time);
    const hit = results.find((t) => {
      const tm = minutes(t.time);
      return pm !== null && tm !== null && Math.abs(pm - tm) <= 10 && sameMerchant(t.merchant, p.merchant);
    });
    if (hit) {
      const id = await addInbox(db, input, hash, 'duplicate', hit.id, '카드 결제 알림으로 이미 기록됐어요');
      return { status: 'duplicate', inboxId: id, reason: '카드 결제 알림으로 이미 기록됐어요' };
    }
    const id = await addInbox(db, input, hash, 'unparsed', null, `${NO_AMOUNT_NOTE} (${p.merchant || '가맹점 모름'})`);
    return { status: 'unparsed', inboxId: id, reason: NO_AMOUNT_NOTE };
  }
  let memo: string | null = p.kind !== 'ignore' ? p.memo ?? null : null;
  if (p.kind !== 'ignore' && p.foreign) {
    if (p.amount === 0) {
      const fx = await fxRate(db, p.foreign.currency, nowMs);
      if (!fx) {
        const note = `해외 결제(${p.foreign.currency} ${p.foreign.amount.toLocaleString('en-US')})인데 환율을 가져오지 못했어요. 눌러서 원화 금액을 넣어 주세요`;
        const id = await addInbox(db, input, hash, 'unparsed', null, note);
        return { status: 'unparsed', inboxId: id, reason: note };
      }
      p.amount = Math.round(p.foreign.amount * fx.rate);
      memo = fxMemo(p.foreign.currency, p.foreign.amount, fx);
    } else memo = `${p.foreign.currency} ${p.foreign.amount.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  }
  if (p.kind === 'ignore') {
    const status = p.reason.includes('금액') ? 'unparsed' : 'ignored';
    const id = await addInbox(db, input, hash, status, null, p.reason);
    return { status, inboxId: id, reason: p.reason };
  }

  if (p.kind === 'cancel') {
    const { results } = await db
      .prepare(
        "SELECT * FROM transactions WHERE type = 'expense' AND canceled = 0 AND amount = ? AND date >= ? AND date <= ? ORDER BY date DESC, time DESC LIMIT 10",
      )
      .bind(p.amount, addDays(p.date, -60), p.date)
      .all<Transaction>();
    const best =
      results.find((t) => p.merchant && t.merchant && (t.merchant.includes(p.merchant) || p.merchant.includes(t.merchant))) ??
      results.find((t) => p.issuer && t.issuer === p.issuer) ??
      results[0];
    if (!best) {
      const id = await addInbox(db, input, hash, 'unparsed', null, '취소할 원래 결제를 찾지 못했어요');
      return { status: 'unparsed', inboxId: id, reason: '취소할 원래 결제를 찾지 못했어요' };
    }
    await db.prepare("UPDATE transactions SET canceled = 1, updated_at = datetime('now') WHERE id = ?").bind(best.id).run();
    const id = await addInbox(db, input, hash, 'parsed', best.id, '승인 취소를 반영했어요');
    return { status: 'canceled', inboxId: id, transaction: { ...best, canceled: 1 } };
  }

  const type = p.kind;
  // 같은 결제가 문자와 앱 푸시로 두 번 오는 경우: 금액·날짜가 같고 3분 이내면 중복으로 봅니다.
  const { results: near } = await db
    .prepare("SELECT id, time FROM transactions WHERE amount = ? AND date = ? AND type = ? AND origin = 'notification' AND canceled = 0")
    .bind(p.amount, p.date, type)
    .all<{ id: number; time: string | null }>();
  const pm = minutes(p.time);
  const dup = near.find((t) => {
    const tm = minutes(t.time);
    return pm === null || tm === null || Math.abs(pm - tm) <= 3;
  });
  const onDuplicate = async (dupId: number) => {
    await mergeInto(db, dupId, p);
    const accId = await updateAccountBalance(db, p);
    if (accId) {
      await db.prepare('UPDATE transactions SET account_id = COALESCE(account_id, ?), balance_after = COALESCE(balance_after, ?) WHERE id = ?')
        .bind(accId, p.balance ?? null, dupId)
        .run();
    }
    const id = await addInbox(db, input, hash, 'duplicate', dupId, '같은 결제가 이미 기록돼 있어요');
    return { status: 'duplicate' as const, inboxId: id, reason: '같은 결제가 이미 기록돼 있어요' };
  };
  if (dup) return onDuplicate(dup.id);

  const cardId = await findOrCreateCard(db, p);
  const rules = await loadRules(db);
  const category = p.likelyExcluded ? '카드대금' : p.category ?? classify(p.merchant, type, rules);
  // 같은 결제 알림이 거의 동시에 두 개 들어오면 위의 확인을 둘 다 통과할 수 있어서,
  // '3분 안에 같은 금액이 없을 때만' 넣도록 한 문장으로 씁니다.
  const NEAR = `SELECT id FROM transactions WHERE amount = ? AND date = ? AND type = ? AND origin = 'notification' AND canceled = 0
    AND (? IS NULL OR time IS NULL OR abs((CAST(substr(time, 1, 2) AS INTEGER) * 60 + CAST(substr(time, 4, 2) AS INTEGER)) - ?) <= 3)`;
  const res = await db
    .prepare(
      `INSERT INTO transactions (type, amount, date, time, merchant, category, method, card_id, issuer, installment, memo, fx_currency, fx_amount, owner, excluded, origin)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'notification' WHERE NOT EXISTS (${NEAR})`,
    )
    .bind(
      type, p.amount, p.date, p.time, p.merchant, category, p.method, cardId, p.issuer, p.installment, memo,
      p.foreign?.currency ?? null, p.foreign?.amount ?? null, await ownerForMerchant(db, p.merchant), (await cardExcluded(db, cardId)) ? 1 : 0,
      p.amount, p.date, type, pm, pm,
    )
    .run();
  if (!res.meta.changes) {
    const hit = await db.prepare(NEAR).bind(p.amount, p.date, type, pm, pm).first<{ id: number }>();
    if (hit) return onDuplicate(hit.id);
  }
  const txId = Number(res.meta.last_row_id);
  const inboxId = await addInbox(db, input, hash, 'parsed', txId, null);
  const accountId = await updateAccountBalance(db, p);
  await db
    .prepare('UPDATE transactions SET inbox_id = ?, account_id = ?, balance_after = ? WHERE id = ?')
    .bind(inboxId, accountId, accountId ? p.balance ?? null : null, txId)
    .run();
  if (type === 'expense' && p.time) {
    // 먼저 들어온 '금액 없는 결제 알림'(네이버페이 등)이 이 결제라면 알림함에서 정리합니다.
    const { results: waiting } = await db
      .prepare("SELECT id, title, text, received_at FROM inbox WHERE status = 'unparsed' AND note LIKE ? AND received_at > datetime('now', '-1 day')")
      .bind(`${NO_AMOUNT_NOTE}%`)
      .all<{ id: number; title: string | null; text: string; received_at: string }>();
    for (const w of waiting) {
      const wp = parseNotification({ title: w.title, text: w.text }, Date.parse(w.received_at.replace(' ', 'T') + 'Z'));
      if (wp.kind === 'ignore' || wp.date !== p.date) continue;
      const a = minutes(wp.time);
      const b = minutes(p.time);
      if (a !== null && b !== null && Math.abs(a - b) <= 10 && sameMerchant(wp.merchant, p.merchant)) {
        await db
          .prepare("UPDATE inbox SET status = 'duplicate', transaction_id = ?, note = '카드 결제 알림으로 기록됐어요' WHERE id = ?")
          .bind(txId, w.id)
          .run();
      }
    }
  }
  const tx = await db.prepare('SELECT * FROM transactions WHERE id = ?').bind(txId).first<Transaction>();
  return { status: 'parsed', inboxId, transaction: tx ?? undefined };
}
