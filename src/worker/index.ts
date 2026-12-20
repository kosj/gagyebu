// 가계부 API (Cloudflare Workers)

import type { Account, Card, D1Database, Env, ExecutionContext, FixedItem, Transaction } from './types.ts';
import {
  checkPassword,
  clientIp,
  createSession,
  currentSession,
  destroyOtherSessions,
  destroySession,
  getSetting,
  hashPassword,
  passwordConfigured,
  randomToken,
  recordAttempt,
  sessionCookie,
  setSetting,
  sha256,
  tooManyAttempts,
} from './auth.ts';
import { CATEGORIES, classify, isValidCategory } from './categories.ts';
import { computeSummary, resolvePayday } from './analytics.ts';
import { computeTax } from './tax.ts';
import { fxRate, ingestOne, issuerColor, loadRules, readPayload } from './ingest.ts';
import { parseNotification } from './parser.ts';
import { ensureSchema } from './schema.ts';
import { describeOrganize, organizeFixed } from './fixed-auto.ts';
import { computeMember, memberOverview, type MemberTx } from './members.ts';
import { addDays, addMonths, daysInMonth, isValidDate, isValidTime, parseMonth, splitDate, timeKst, todayKst, ymd } from './time.ts';

interface Ctx {
  req: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
  session: string | null;
}

type Handler = (c: Ctx) => Promise<Response>;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    const data = await req.json();
    if (data && typeof data === 'object') return data as T;
  } catch {
    /* 아래에서 처리 */
  }
  throw new HttpError(400, '요청 내용을 읽지 못했어요. JSON 형식인지 확인해 주세요.');
}

// ---------- 입력값 검증 ----------

function str(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new HttpError(400, '글자 값이 올바르지 않아요.');
  return v.trim().slice(0, max);
}

function int(v: unknown, name: string, min: number, max: number): number {
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '')) : Number(v);
  if (!Number.isFinite(n) || Math.round(n) !== n || n < min || n > max) {
    throw new HttpError(400, `${name} 값이 올바르지 않아요.`);
  }
  return n;
}

function flag(v: unknown): number {
  return v === true || v === 1 || v === '1' ? 1 : 0;
}

async function cardExists(db: D1Database, id: unknown): Promise<number | null> {
  if (id === null || id === undefined || id === '') return null;
  const n = int(id, '카드', 1, Number.MAX_SAFE_INTEGER);
  const row = await db.prepare('SELECT id FROM cards WHERE id = ?').bind(n).first();
  if (!row) throw new HttpError(400, '선택한 카드를 찾지 못했어요.');
  return n;
}

// ---------- 라우터 ----------

const routes: Array<{ method: string; pattern: RegExp; keys: string[]; handler: Handler; auth: boolean }> = [];

function route(method: string, path: string, handler: Handler, auth = true) {
  const keys: string[] = [];
  const pattern = new RegExp(
    '^' +
      path.replace(/:(\w+)/g, (_, k) => {
        keys.push(k);
        return '([^/]+)';
      }) +
      '$',
  );
  routes.push({ method, pattern, keys, handler, auth });
}

// ---------- 인증 ----------

route(
  'GET',
  '/api/auth/me',
  async ({ env, req }) => {
    const session = await currentSession(env.DB, req);
    return json({ authenticated: !!session, configured: await passwordConfigured(env) });
  },
  false,
);

route(
  'POST',
  '/api/auth/login',
  async ({ env, req }) => {
    const ip = clientIp(req);
    if (await tooManyAttempts(env.DB, ip)) {
      throw new HttpError(429, '비밀번호를 여러 번 틀렸어요. 15분 뒤에 다시 시도해 주세요.');
    }
    if (!(await passwordConfigured(env))) {
      throw new HttpError(503, '아직 비밀번호가 설정되지 않았어요. 배포 설정의 APP_PASSWORD를 확인해 주세요.');
    }
    const { password } = await body<{ password?: string }>(req);
    const ok = typeof password === 'string' && password.length > 0 && (await checkPassword(env, password));
    await recordAttempt(env.DB, ip, ok);
    if (!ok) throw new HttpError(401, '비밀번호가 맞지 않아요.');
    const token = await createSession(env.DB, req);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, token) });
  },
  false,
);

route('POST', '/api/auth/logout', async ({ env, req }) => {
  await destroySession(env.DB, req);
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(req, null) });
});

route('POST', '/api/auth/password', async ({ env, req, session }) => {
  const { current, next } = await body<{ current?: string; next?: string }>(req);
  if (typeof current !== 'string' || !(await checkPassword(env, current))) {
    throw new HttpError(400, '지금 비밀번호가 맞지 않아요.');
  }
  if (typeof next !== 'string' || next.length < 8) throw new HttpError(400, '새 비밀번호는 8자 이상으로 정해 주세요.');
  await setSetting(env.DB, 'password_hash', await hashPassword(next));
  if (session) await destroyOtherSessions(env.DB, session);
  return json({ ok: true });
});

// ---------- 기본 정보 ----------

// 입력 화면에서 보여 줄 카테고리 순서 (자주 쓰는 것 먼저, 분석 제외 항목은 마지막)
const DISPLAY_ORDER = [
  '식비', '카페·간식', '배달', '마트·편의점', '쇼핑', '교통', '자동차', '주거·통신', '구독', '의료·건강', '문화·여가',
  '여행·숙박', '교육', '생활', '반려동물', '경조·선물', '금융·보험', '기타', '이체', '카드대금',
  '급여', '용돈·기타수입', '이자·환급', '투자·연금', '내 계좌 이체',
];

route('GET', '/api/meta', async () =>
  json({
    categories: [...CATEGORIES]
      .sort((a, b) => DISPLAY_ORDER.indexOf(a.name) - DISPLAY_ORDER.indexOf(b.name))
      .map((c) => ({ name: c.name, emoji: c.emoji, type: c.type, excluded: !!c.excluded })),
    today: todayKst(),
  }),
);

route('GET', '/api/summary', async ({ env, url }) => {
  const month = parseMonth(url.searchParams.get('month'));
  const today = todayKst();
  const t = splitDate(today);
  const from = addMonths(month.y, month.m, -5);
  const fromDate = ymd(from.y, from.m, 1);
  const toDate = ymd(month.y, month.m, daysInMonth(month.y, month.m));
  const cardFrom = addMonths(t.y, t.m, -3);
  const instFrom = addMonths(t.y, t.m, -37);
  const db = env.DB;
  const [txs, cards, fixed, budget, pending] = await Promise.all([
    db
      .prepare(
        'SELECT * FROM transactions WHERE (date >= ? AND date <= ?) OR (date >= ? AND date <= ?) OR (installment > 1 AND date >= ?)',
      )
      .bind(fromDate, toDate, ymd(cardFrom.y, cardFrom.m, 1), today, ymd(instFrom.y, instFrom.m, 1))
      .all<Transaction>(),
    db.prepare('SELECT * FROM cards ORDER BY id').all<Card>(),
    db.prepare('SELECT * FROM fixed_items ORDER BY day').all<FixedItem>(),
    getSetting(db, 'monthly_budget'),
    db.prepare("SELECT COUNT(*) AS n FROM inbox WHERE status = 'unparsed'").first<{ n: number }>(),
  ]);
  const [dismissed, accounts, payday, names, mtxs] = await Promise.all([
    db.prepare('SELECT keyword FROM fixed_dismissed').all<{ keyword: string }>(),
    db.prepare('SELECT * FROM accounts ORDER BY id').all<Account>(),
    getSetting(db, 'payday'),
    memberNames(db),
    memberTxs(db, ymd(month.y, month.m, 1), toDate),
  ]);
  return json({
    ...computeSummary({
      month,
      today,
      txs: txs.results,
      cards: cards.results,
      fixed: fixed.results,
      budget: budget ? Number(budget) : null,
      inboxPending: pending?.n ?? 0,
      dismissed: dismissed.results.map((d) => d.keyword),
      accounts: await withKrw(db, accounts.results),
      payday: payday ? Number(payday) : null,
    }),
    memberNames: names,
    members: memberOverview(`${month.y}-${String(month.m).padStart(2, '0')}`, mtxs),
  });
});

// ---------- 거래 ----------

route('GET', '/api/transactions', async ({ env, url }) => {
  const sp = url.searchParams;
  const where: string[] = [];
  const args: unknown[] = [];
  const q = sp.get('q')?.trim();
  if (q) {
    where.push('(merchant LIKE ? OR memo LIKE ? OR category LIKE ?)');
    const like = `%${q.replace(/[%_]/g, '')}%`;
    args.push(like, like, like);
  } else {
    const m = parseMonth(sp.get('month'));
    where.push('date >= ? AND date <= ?');
    args.push(ymd(m.y, m.m, 1), ymd(m.y, m.m, daysInMonth(m.y, m.m)));
  }
  const category = sp.get('category');
  if (category) {
    where.push('category = ?');
    args.push(category);
  }
  const type = sp.get('type');
  if (type === 'expense' || type === 'income') {
    where.push('type = ?');
    args.push(type);
  }
  const card = sp.get('card');
  if (card) {
    where.push('card_id = ?');
    args.push(Number(card));
  }
  const { results } = await env.DB.prepare(
    `SELECT * FROM transactions WHERE ${where.join(' AND ')} ORDER BY date DESC, time DESC, id DESC LIMIT 1000`,
  )
    .bind(...args)
    .all<Transaction>();
  return json({ items: results });
});

// 화면을 열어 둔 동안 새 알림 결제가 들어왔는지 가볍게 확인합니다 (기본키 인덱스만 읽음).
route('GET', '/api/updates', async ({ env, url }) => {
  const after = Number(url.searchParams.get('after') ?? 0) || 0;
  if (after <= 0) {
    const row = await env.DB.prepare('SELECT MAX(id) AS id FROM transactions').first<{ id: number | null }>();
    return json({ lastId: row?.id ?? 0, items: [] });
  }
  const { results } = await env.DB.prepare('SELECT * FROM transactions WHERE id > ? ORDER BY id LIMIT 20')
    .bind(after)
    .all<Transaction>();
  const lastId = results.length ? results[results.length - 1].id : after;
  return json({ lastId, items: results });
});

async function readTxInput(c: Ctx, existing?: Transaction) {
  const b = await body(c.req);
  const type = (b.type ?? existing?.type) as string;
  if (type !== 'expense' && type !== 'income') throw new HttpError(400, '지출/수입을 골라 주세요.');
  const amount = b.amount !== undefined ? int(b.amount, '금액', 1, 10_000_000_000) : existing!.amount;
  const date = (b.date ?? existing?.date) as string;
  if (!isValidDate(date)) throw new HttpError(400, '날짜가 올바르지 않아요.');
  const timeRaw = b.time !== undefined ? b.time : existing?.time ?? null;
  const time = timeRaw === '' || timeRaw === null ? null : timeRaw;
  if (time !== null && !isValidTime(time)) throw new HttpError(400, '시간이 올바르지 않아요.');
  const merchant = b.merchant !== undefined ? str(b.merchant, 60) ?? '' : existing?.merchant ?? '';
  let category = (b.category ?? existing?.category) as string | undefined;
  if (!category || !isValidCategory(category, type)) {
    category = classify(merchant, type, await loadRules(c.env.DB));
  }
  const card_id = b.card_id !== undefined ? await cardExists(c.env.DB, b.card_id) : existing?.card_id ?? null;
  const installment = b.installment !== undefined ? int(b.installment, '할부 개월', 1, 36) : existing?.installment ?? 1;
  const memo = b.memo !== undefined ? str(b.memo, 200) : existing?.memo ?? null;
  const excluded = b.excluded !== undefined ? flag(b.excluded) : existing?.excluded ?? 0;
  const canceled = b.canceled !== undefined ? flag(b.canceled) : existing?.canceled ?? 0;
  let method = b.method !== undefined ? str(b.method, 20) : existing?.method ?? null;
  const owner = b.owner !== undefined ? str(b.owner, 20) || null : existing?.owner ?? null;
  if (card_id && (!method || method === 'cash' || method === 'account')) {
    const card = await c.env.DB.prepare('SELECT kind FROM cards WHERE id = ?').bind(card_id).first<{ kind: string }>();
    method = card?.kind ?? method;
  }
  return {
    fields: { type, amount, date, time, merchant, category, card_id, installment, memo, excluded, canceled, method, owner },
    applyToMerchant: b.applyToMerchant === true,
    ownerToMerchant: b.ownerToMerchant === true,
    inboxId: b.inbox_id !== undefined && b.inbox_id !== null ? int(b.inbox_id, '알림', 1, Number.MAX_SAFE_INTEGER) : null,
  };
}

/** 가맹점별 '누구 지출' 기억: owner 가 null 이면(카드 따라) 규칙을 지웁니다. 같은 가맹점의 기존 기록도 바꿉니다. */
async function saveOwnerRule(db: D1Database, merchant: string, owner: string | null) {
  if (!merchant) return;
  if (owner) {
    await db
      .prepare("INSERT INTO owner_rules (keyword, owner) VALUES (?, ?) ON CONFLICT(keyword) DO UPDATE SET owner = excluded.owner, created_at = datetime('now')")
      .bind(merchant, owner)
      .run();
  } else {
    await db.prepare('DELETE FROM owner_rules WHERE keyword = ?').bind(merchant).run();
  }
  await db.prepare("UPDATE transactions SET owner = ?, updated_at = datetime('now') WHERE merchant = ?").bind(owner, merchant).run();
}

async function saveRule(db: D1Database, merchant: string, category: string, type: string) {
  if (!merchant) return;
  await db
    .prepare(
      "INSERT INTO category_rules (keyword, category) VALUES (?, ?) ON CONFLICT(keyword) DO UPDATE SET category = excluded.category, created_at = datetime('now')",
    )
    .bind(merchant, category)
    .run();
  await db
    .prepare("UPDATE transactions SET category = ?, updated_at = datetime('now') WHERE merchant = ? AND type = ?")
    .bind(category, merchant, type)
    .run();
}

route('POST', '/api/transactions', async (c) => {
  const { fields: f, applyToMerchant, ownerToMerchant, inboxId } = await readTxInput(c);
  const res = await c.env.DB.prepare(
    `INSERT INTO transactions (type, amount, date, time, merchant, category, method, card_id, installment, memo, excluded, canceled, owner, origin, inbox_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)`,
  )
    .bind(f.type, f.amount, f.date, f.time, f.merchant, f.category, f.method, f.card_id, f.installment, f.memo, f.excluded, f.canceled, f.owner, inboxId)
    .run();
  const id = Number(res.meta.last_row_id);
  if (inboxId) {
    await c.env.DB.prepare("UPDATE inbox SET status = 'parsed', transaction_id = ?, note = '직접 기록했어요' WHERE id = ?")
      .bind(id, inboxId)
      .run();
  }
  if (applyToMerchant) await saveRule(c.env.DB, f.merchant, f.category, f.type);
  if (ownerToMerchant) await saveOwnerRule(c.env.DB, f.merchant, f.owner);
  const tx = await c.env.DB.prepare('SELECT * FROM transactions WHERE id = ?').bind(id).first<Transaction>();
  return json({ item: tx }, 201);
});

async function loadTx(db: D1Database, id: string): Promise<Transaction> {
  const tx = await db.prepare('SELECT * FROM transactions WHERE id = ?').bind(Number(id)).first<Transaction>();
  if (!tx) throw new HttpError(404, '기록을 찾지 못했어요.');
  return tx;
}

route('PATCH', '/api/transactions/:id', async (c) => {
  const existing = await loadTx(c.env.DB, c.params.id);
  const { fields: f, applyToMerchant, ownerToMerchant } = await readTxInput(c, existing);
  await c.env.DB.prepare(
    `UPDATE transactions SET type = ?, amount = ?, date = ?, time = ?, merchant = ?, category = ?, method = ?, card_id = ?,
     installment = ?, memo = ?, excluded = ?, canceled = ?, owner = ?, updated_at = datetime('now') WHERE id = ?`,
  )
    .bind(f.type, f.amount, f.date, f.time, f.merchant, f.category, f.method, f.card_id, f.installment, f.memo, f.excluded, f.canceled, f.owner, existing.id)
    .run();
  if (applyToMerchant) await saveRule(c.env.DB, f.merchant, f.category, f.type);
  if (ownerToMerchant) await saveOwnerRule(c.env.DB, f.merchant, f.owner);
  return json({ item: await loadTx(c.env.DB, c.params.id) });
});

route('DELETE', '/api/transactions/:id', async (c) => {
  const tx = await loadTx(c.env.DB, c.params.id);
  await c.env.DB.prepare('DELETE FROM transactions WHERE id = ?').bind(tx.id).run();
  if (tx.inbox_id) {
    await c.env.DB.prepare("UPDATE inbox SET status = 'ignored', transaction_id = NULL, note = '기록을 지웠어요' WHERE id = ?")
      .bind(tx.inbox_id)
      .run();
  }
  return json({ ok: true });
});

route('POST', '/api/parse', async (c) => {
  const b = await body<{ text?: string; title?: string }>(c.req);
  const text = str(b.text, 2000) ?? '';
  const parsed = parseNotification({ text, title: str(b.title, 200) });
  // 금액 없는 결제 알림(네이버페이 등)도 가맹점·시각을 채워 주고 금액만 묻습니다.
  if (parsed.kind === 'ignore') return json({ ok: false, reason: parsed.reason });
  const rules = await loadRules(c.env.DB);
  const type = parsed.kind === 'income' ? 'income' : 'expense';
  return json({ ok: true, parsed, category: parsed.likelyExcluded ? '카드대금' : classify(parsed.merchant, type, rules) });
});

// ---------- 알림함 ----------

route('GET', '/api/inbox', async ({ env, url }) => {
  const filter = url.searchParams.get('filter');
  const sql =
    filter === 'all'
      ? 'SELECT * FROM inbox ORDER BY id DESC LIMIT 150'
      : "SELECT * FROM inbox WHERE status IN ('unparsed', 'ignored') ORDER BY id DESC LIMIT 100";
  const { results } = await env.DB.prepare(sql).all();
  const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM inbox WHERE status = 'unparsed'").first<{ n: number }>();
  return json({ items: results, pending: pending?.n ?? 0 });
});

route('PATCH', '/api/inbox/:id', async ({ env, req, params }) => {
  const b = await body<{ status?: string }>(req);
  if (b.status !== 'ignored') throw new HttpError(400, '바꿀 수 없는 상태예요.');
  await env.DB.prepare("UPDATE inbox SET status = 'ignored', note = COALESCE(note, '건너뛰었어요') WHERE id = ?")
    .bind(Number(params.id))
    .run();
  return json({ ok: true });
});

// ---------- 카드 ----------

async function readCard(c: Ctx, existing?: Card) {
  const b = await body(c.req);
  const name = b.name !== undefined ? str(b.name, 40) : existing?.name;
  if (!name) throw new HttpError(400, '카드 이름을 적어 주세요.');
  const kind = (b.kind ?? existing?.kind ?? 'credit') as string;
  if (kind !== 'credit' && kind !== 'debit') throw new HttpError(400, '카드 종류가 올바르지 않아요.');
  const issuer = b.issuer !== undefined ? str(b.issuer, 20) : existing?.issuer ?? null;
  return {
    name,
    kind,
    issuer: issuer || null,
    last4: b.last4 !== undefined ? str(b.last4, 8) || null : existing?.last4 ?? null,
    pay_day: b.pay_day !== undefined ? int(b.pay_day, '결제일', 1, 31) : existing?.pay_day ?? 14,
    cycle_start_day: b.cycle_start_day !== undefined ? int(b.cycle_start_day, '이용기간 시작일', 1, 31) : existing?.cycle_start_day ?? 1,
    cycle_start_offset: b.cycle_start_offset !== undefined ? int(b.cycle_start_offset, '이용기간 시작 월', 1, 2) : existing?.cycle_start_offset ?? 1,
    color: b.color !== undefined ? (/^#[0-9a-fA-F]{6}$/.test(String(b.color)) ? String(b.color) : null) : existing?.color ?? issuerColor(issuer),
    owner: b.owner !== undefined ? str(b.owner, 20) || null : existing?.owner ?? null,
    monthly_target:
      b.monthly_target !== undefined
        ? b.monthly_target === null || b.monthly_target === ''
          ? null
          : int(b.monthly_target, '실적 목표', 0, 100_000_000)
        : existing?.monthly_target ?? null,
  };
}

route('GET', '/api/cards', async ({ env }) => {
  const { results } = await env.DB.prepare(
    'SELECT c.*, (SELECT COUNT(*) FROM transactions t WHERE t.card_id = c.id) AS tx_count FROM cards c ORDER BY c.id',
  ).all();
  return json({ items: results });
});

route('POST', '/api/cards', async (c) => {
  const f = await readCard(c);
  const res = await c.env.DB.prepare(
    'INSERT INTO cards (name, kind, issuer, last4, pay_day, cycle_start_day, cycle_start_offset, color, monthly_target, owner, exclude) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(f.name, f.kind, f.issuer, f.last4, f.pay_day, f.cycle_start_day, f.cycle_start_offset, f.color, f.monthly_target, f.owner, f.exclude)
    .run();
  return json({ id: Number(res.meta.last_row_id) }, 201);
});

route('PATCH', '/api/cards/:id', async (c) => {
  const existing = await c.env.DB.prepare('SELECT * FROM cards WHERE id = ?').bind(Number(c.params.id)).first<Card>();
  if (!existing) throw new HttpError(404, '카드를 찾지 못했어요.');
  const f = await readCard(c, existing);
  await c.env.DB.prepare(
    'UPDATE cards SET name = ?, kind = ?, issuer = ?, last4 = ?, pay_day = ?, cycle_start_day = ?, cycle_start_offset = ?, color = ?, monthly_target = ?, owner = ?, exclude = ?, auto_created = 0 WHERE id = ?',
  )
    .bind(f.name, f.kind, f.issuer, f.last4, f.pay_day, f.cycle_start_day, f.cycle_start_offset, f.color, f.monthly_target, f.owner, f.exclude, existing.id)
    .run();
  // 지출에서 빼기를 켜면 이 카드의 지난 결제도 모두 뺍니다. (끄면 앞으로 들어오는 결제부터 다시 들어갑니다)
  if (f.exclude && !existing.exclude) {
    await c.env.DB.prepare("UPDATE transactions SET excluded = 1, updated_at = datetime('now') WHERE card_id = ?").bind(existing.id).run();
  }
  return json({ ok: true });
});

route('DELETE', '/api/cards/:id', async ({ env, params }) => {
  await env.DB.batch([
    env.DB.prepare('UPDATE transactions SET card_id = NULL WHERE card_id = ?').bind(Number(params.id)),
    env.DB.prepare('DELETE FROM cards WHERE id = ?').bind(Number(params.id)),
  ]);
  return json({ ok: true });
});

// ---------- 고정지출 ----------

async function readFixed(c: Ctx, existing?: FixedItem) {
  const b = await body(c.req);
  const name = b.name !== undefined ? str(b.name, 40) : existing?.name;
  if (!name) throw new HttpError(400, '이름을 적어 주세요.');
  const type = (b.type ?? existing?.type ?? 'expense') as string;
  if (type !== 'expense' && type !== 'income') throw new HttpError(400, '지출/수입을 골라 주세요.');
  let category = (b.category ?? existing?.category) as string | undefined;
  if (!category || !isValidCategory(category, type)) category = classify(name, type);
  return {
    name,
    type,
    category,
    amount: b.amount !== undefined ? int(b.amount, '금액', 0, 10_000_000_000) : existing?.amount ?? 0,
    day: b.day !== undefined ? int(b.day, '날짜', 1, 31) : existing?.day ?? 1,
    match_keyword: b.match_keyword !== undefined ? str(b.match_keyword, 40) || null : existing?.match_keyword ?? null,
    active: b.active !== undefined ? flag(b.active) : existing?.active ?? 1,
  };
}

route('GET', '/api/fixed', async ({ env }) => {
  const { results } = await env.DB.prepare('SELECT * FROM fixed_items ORDER BY day, id').all();
  return json({ items: results });
});

route('POST', '/api/fixed', async (c) => {
  const f = await readFixed(c);
  const res = await c.env.DB.prepare(
    'INSERT INTO fixed_items (name, type, category, amount, day, match_keyword, active) VALUES (?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(f.name, f.type, f.category, f.amount, f.day, f.match_keyword, f.active)
    .run();
  await c.env.DB.prepare('DELETE FROM fixed_dismissed WHERE keyword = ?').bind((f.match_keyword || f.name).trim()).run();
  return json({ id: Number(res.meta.last_row_id) }, 201);
});

route('PATCH', '/api/fixed/:id', async (c) => {
  const existing = await c.env.DB.prepare('SELECT * FROM fixed_items WHERE id = ?').bind(Number(c.params.id)).first<FixedItem>();
  if (!existing) throw new HttpError(404, '항목을 찾지 못했어요.');
  const f = await readFixed(c, existing);
  await c.env.DB.prepare(
    'UPDATE fixed_items SET name = ?, type = ?, category = ?, amount = ?, day = ?, match_keyword = ?, active = ?, auto = 0 WHERE id = ?',
  )
    .bind(f.name, f.type, f.category, f.amount, f.day, f.match_keyword, f.active, existing.id)
    .run();
  return json({ ok: true });
});

route('DELETE', '/api/fixed/:id', async ({ env, params }) => {
  const item = await env.DB.prepare('SELECT * FROM fixed_items WHERE id = ?').bind(Number(params.id)).first<FixedItem>();
  if (!item) throw new HttpError(404, '항목을 찾지 못했어요.');
  const stmts = [env.DB.prepare('DELETE FROM fixed_items WHERE id = ?').bind(item.id)];
  // 지운 항목은 패턴 정리가 다시 등록하지 않도록 기억합니다.
  stmts.push(
    env.DB.prepare('INSERT OR IGNORE INTO fixed_dismissed (keyword) VALUES (?)').bind((item.match_keyword || item.name).trim()),
  );
  await env.DB.batch(stmts);
  return json({ ok: true });
});

// 소비 패턴으로 지금 정리
route('POST', '/api/fixed/organize', async ({ env }) => {
  const result = await organizeFixed(env.DB, todayKst());
  return json({ ...result, message: describeOrganize(result) });
});

// 후보를 '고정지출 아님'으로 표시
route('POST', '/api/fixed/dismiss', async ({ env, req }) => {
  const b = await body<{ keyword?: string }>(req);
  const keyword = str(b.keyword, 60);
  if (!keyword) throw new HttpError(400, '가맹점 이름이 필요해요.');
  await env.DB.prepare('INSERT OR IGNORE INTO fixed_dismissed (keyword) VALUES (?)').bind(keyword).run();
  return json({ ok: true });
});

// ---------- 통장 ----------

/** 외화 통장에 원화 환산액(krw)을 붙입니다. */
async function withKrw(db: D1Database, accounts: Account[]): Promise<Account[]> {
  const out: Account[] = [];
  for (const a of accounts) {
    const currency = a.currency || 'KRW';
    if (currency === 'KRW') {
      out.push({ ...a, currency, krw: a.balance });
      continue;
    }
    const fx = await fxRate(db, currency).catch(() => null);
    out.push({ ...a, currency, krw: fx ? Math.round(a.balance * fx.rate) : null });
  }
  return out;
}

async function readAccount(c: Ctx, existing?: Account) {
  const b = await body(c.req);
  const name = b.name !== undefined ? str(b.name, 40) : existing?.name;
  if (!name) throw new HttpError(400, '통장 이름을 적어 주세요.');
  const balanceChanged = b.balance !== undefined && (!existing || Number(b.balance) !== existing.balance);
  let currency = existing?.currency || 'KRW';
  if (b.currency !== undefined) {
    const cur = String(b.currency).toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) throw new HttpError(400, '통화는 KRW, JPY 같은 세 글자 코드로 적어 주세요.');
    currency = cur;
  }
  let balance = existing?.balance ?? 0;
  if (b.balance !== undefined) {
    if (currency === 'KRW') balance = int(b.balance, '잔고', -10_000_000_000, 100_000_000_000);
    else {
      const n = Math.round(Number(b.balance) * 100) / 100;
      if (!Number.isFinite(n) || Math.abs(n) > 100_000_000_000) throw new HttpError(400, '잔고를 숫자로 적어 주세요.');
      balance = n;
    }
  }
  return {
    name,
    currency,
    issuer: b.issuer !== undefined ? str(b.issuer, 20) || null : existing?.issuer ?? null,
    hint: b.hint !== undefined ? str(b.hint, 8) || null : existing?.hint ?? null,
    balance,
    balance_at: balanceChanged ? `${todayKst()} ${timeKst()}` : existing?.balance_at ?? `${todayKst()} ${timeKst()}`,
    include: b.include !== undefined ? flag(b.include) : existing?.include ?? 1,
    owner: b.owner !== undefined ? str(b.owner, 20) || null : existing?.owner ?? null,
    exclude: b.exclude !== undefined ? flag(b.exclude) : existing?.exclude ?? 0,
  };
}

route('GET', '/api/accounts', async ({ env }) => {
  const { results } = await env.DB.prepare('SELECT * FROM accounts ORDER BY id').all<Account>();
  return json({ items: await withKrw(env.DB, results) });
});

route('POST', '/api/accounts', async (c) => {
  const f = await readAccount(c);
  const res = await c.env.DB.prepare('INSERT INTO accounts (name, issuer, hint, balance, balance_at, include, currency, owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(f.name, f.issuer, f.hint, f.balance, f.balance_at, f.include, f.currency, f.owner)
    .run();
  return json({ id: Number(res.meta.last_row_id) }, 201);
});

route('PATCH', '/api/accounts/:id', async (c) => {
  const existing = await c.env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(Number(c.params.id)).first<Account>();
  if (!existing) throw new HttpError(404, '통장을 찾지 못했어요.');
  const f = await readAccount(c, existing);
  await c.env.DB.prepare('UPDATE accounts SET name = ?, issuer = ?, hint = ?, balance = ?, balance_at = ?, include = ?, currency = ?, owner = ?, auto_created = 0 WHERE id = ?')
    .bind(f.name, f.issuer, f.hint, f.balance, f.balance_at, f.include, f.currency, f.owner, existing.id)
    .run();
  return json({ ok: true });
});

route('DELETE', '/api/accounts/:id', async ({ env, params }) => {
  await env.DB.batch([
    env.DB.prepare('UPDATE transactions SET account_id = NULL WHERE account_id = ?').bind(Number(params.id)),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(Number(params.id)),
  ]);
  return json({ ok: true });
});

// ---------- 쓰는 사람별 ----------

async function memberNames(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT owner AS name FROM cards WHERE owner IS NOT NULL AND owner != ''
       UNION SELECT owner FROM accounts WHERE owner IS NOT NULL AND owner != ''
       UNION SELECT owner FROM transactions WHERE owner IS NOT NULL AND owner NOT IN ('', '-')`,
    )
    .all<{ name: string }>();
  return results.map((r) => r.name).sort((a, b) => a.localeCompare(b, 'ko'));
}

async function memberTxs(db: D1Database, from: string, to: string): Promise<MemberTx[]> {
  const { results } = await db
    .prepare(
      `SELECT t.*, c.owner AS card_owner, c.name AS card_name FROM transactions t LEFT JOIN cards c ON c.id = t.card_id
       WHERE t.date >= ? AND t.date <= ?`,
    )
    .bind(from, to)
    .all<MemberTx>();
  return results;
}

route('GET', '/api/members', async ({ env, url }) => {
  const { y, m } = parseMonth(url.searchParams.get('month'));
  const month = `${y}-${String(m).padStart(2, '0')}`;
  const [names, txs] = await Promise.all([memberNames(env.DB), memberTxs(env.DB, `${month}-01`, `${month}-31`)]);
  return json({ names, month, overview: memberOverview(month, txs) });
});

route('GET', '/api/member', async ({ env, url }) => {
  const name = (url.searchParams.get('name') ?? '').trim().slice(0, 20);
  if (!name) throw new HttpError(400, '누구의 지출을 볼지 골라 주세요.');
  const { y, m } = parseMonth(url.searchParams.get('month'));
  const month = `${y}-${String(m).padStart(2, '0')}`;
  const start = addMonths(y, m, -5);
  const today = todayKst();
  const from = `${start.y}-${String(start.m).padStart(2, '0')}-01`;
  const recent = addDays(today, -29);
  const [txs, accounts, names] = await Promise.all([
    memberTxs(env.DB, from < recent ? from : recent, `${month}-31` > today ? `${month}-31` : today),
    env.DB.prepare('SELECT * FROM accounts WHERE owner = ?').bind(name).all<Account>(),
    memberNames(env.DB),
  ]);
  return json({ ...computeMember({ name, month, today, txs, accounts: await withKrw(env.DB, accounts.results) }), names });
});

// ---------- 연말정산 대비 ----------

route('GET', '/api/tax', async ({ env, url }) => {
  const year = Number(url.searchParams.get('year')) || Number(todayKst().slice(0, 4));
  const [txs, salary, priorCredit, priorDebit] = await Promise.all([
    env.DB.prepare('SELECT * FROM transactions WHERE date >= ? AND date <= ?').bind(`${year}-01-01`, `${year}-12-31`).all<Transaction>(),
    getSetting(env.DB, 'annual_salary'),
    getSetting(env.DB, `tax_${year}_prior_credit`),
    getSetting(env.DB, `tax_${year}_prior_debit`),
  ]);
  return json(
    computeTax({
      year,
      txs: txs.results,
      salary: salary ? Number(salary) : null,
      priorCredit: Number(priorCredit ?? 0),
      priorDebit: Number(priorDebit ?? 0),
    }),
  );
});

route('PATCH', '/api/tax', async ({ env, req }) => {
  const b = await body(req);
  const year = int(b.year, '연도', 2000, 2100);
  for (const [key, field] of [['prior_credit', 'priorCredit'], ['prior_debit', 'priorDebit']] as const) {
    if (b[field] === undefined) continue;
    const v = b[field] === null || b[field] === '' ? null : String(int(b[field], '사용액', 0, 100_000_000_000));
    await setSetting(env.DB, `tax_${year}_${key}`, v);
  }
  return json({ ok: true });
});

// ---------- 설정 ----------

async function ingestToken(db: D1Database): Promise<string> {
  let token = await getSetting(db, 'ingest_token');
  if (!token) {
    token = randomToken(24);
    await setSetting(db, 'ingest_token', token);
  }
  return token;
}

route('GET', '/api/settings', async ({ env, url }) => {
  const token = await ingestToken(env.DB);
  const [budget, payday, salary, fixed] = await Promise.all([
    getSetting(env.DB, 'monthly_budget'),
    getSetting(env.DB, 'payday'),
    getSetting(env.DB, 'annual_salary'),
    env.DB.prepare('SELECT * FROM fixed_items').all<FixedItem>(),
  ]);
  const autoPayday = resolvePayday(null, fixed.results);
  return json({
    budget: budget ? Number(budget) : null,
    payday: payday ? Number(payday) : null,
    autoPayday: autoPayday?.day ?? null,
    salary: salary ? Number(salary) : null,
    ingestToken: token,
    hookUrl: `${url.origin}/hook/${token}`,
    ingestUrl: `${url.origin}/api/ingest`,
  });
});

route('PATCH', '/api/settings', async ({ env, req }) => {
  const b = await body(req);
  if (b.budget !== undefined) {
    const v = b.budget === null || b.budget === '' ? null : String(int(b.budget, '예산', 0, 10_000_000_000));
    await setSetting(env.DB, 'monthly_budget', v);
  }
  if (b.payday !== undefined) {
    const v = b.payday === null || b.payday === '' ? null : String(int(b.payday, '월급날', 1, 31));
    await setSetting(env.DB, 'payday', v);
  }
  if (b.salary !== undefined) {
    const v = b.salary === null || b.salary === '' ? null : String(int(b.salary, '총급여', 0, 100_000_000_000));
    await setSetting(env.DB, 'annual_salary', v);
  }
  return json({ ok: true });
});

route('POST', '/api/settings/token', async ({ env }) => {
  await setSetting(env.DB, 'ingest_token', randomToken(24));
  return json({ ok: true });
});

route('GET', '/api/export.csv', async ({ env }) => {
  const { results } = await env.DB.prepare(
    'SELECT t.*, c.name AS card_name FROM transactions t LEFT JOIN cards c ON c.id = t.card_id ORDER BY date, time, t.id',
  ).all<Transaction & { card_name: string | null }>();
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['날짜', '시간', '구분', '금액', '가맹점', '카테고리', '결제수단', '카드', '할부', '메모', '분석제외', '취소'];
  const lines = results.map((t) =>
    [t.date, t.time, t.type === 'income' ? '수입' : '지출', t.amount, t.merchant, t.category, t.method, t.card_name, t.installment, t.memo, t.excluded ? 'Y' : '', t.canceled ? 'Y' : '']
      .map(esc)
      .join(','),
  );
  return new Response('﻿' + [header.join(','), ...lines].join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="gagyebu-${todayKst()}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
});

// ---------- 알림 수신 (포워더 앱 → 여기) ----------

async function tokenMatches(db: D1Database, given: string | null): Promise<boolean> {
  if (!given) return false;
  const stored = await getSetting(db, 'ingest_token');
  if (!stored) return false;
  return (await sha256(given)) === (await sha256(stored));
}

async function handleIngest(c: Ctx, token: string | null): Promise<Response> {
  if (!(await tokenMatches(c.env.DB, token))) throw new HttpError(401, '알림 주소의 토큰이 맞지 않아요.');
  const inputs = await readPayload(c.req);
  if (!inputs.length) throw new HttpError(400, '알림 내용(text/message/body)이 비어 있어요.');
  const results = [];
  for (const input of inputs) results.push(await ingestOne(c.env.DB, input));
  const first = results[0];
  return json({
    ok: true,
    status: first.status,
    reason: first.reason,
    transaction: first.transaction,
    results: results.length > 1 ? results : undefined,
  });
}

route(
  'POST',
  '/api/ingest',
  async (c) => {
    const auth = c.req.headers.get('Authorization');
    const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : c.url.searchParams.get('token');
    return handleIngest(c, token);
  },
  false,
);

route('POST', '/hook/:token', async (c) => handleIngest(c, decodeURIComponent(c.params.token)), false);

// ---------- 진입점 ----------

async function dispatch(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const isApi = url.pathname.startsWith('/api/') || url.pathname.startsWith('/hook/');
  if (!isApi) {
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response('Not found', { status: 404 });
  }
  await ensureSchema(env.DB);
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.pattern.exec(url.pathname);
    if (!m) continue;
    const params: Record<string, string> = {};
    r.keys.forEach((k, i) => (params[k] = m[i + 1]));
    let session: string | null = null;
    if (r.auth) {
      session = await currentSession(env.DB, req);
      if (!session) throw new HttpError(401, '로그인이 필요해요.');
      if (method !== 'GET') {
        const origin = req.headers.get('Origin');
        if (origin && origin !== url.origin) throw new HttpError(403, '다른 사이트에서 온 요청은 받을 수 없어요.');
      }
    }
    return r.handler({ req, env, url, params, session });
  }
  throw new HttpError(404, '없는 주소예요.');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return await dispatch(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: '서버에서 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' }, 500);
    }
  },

  // 매일 새벽: 만료 세션·오래된 무시 알림 정리
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    await ensureSchema(env.DB);
    ctx.waitUntil(organizeFixed(env.DB, todayKst()));
    ctx.waitUntil(
      env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(Date.now()),
        env.DB.prepare('DELETE FROM login_attempts WHERE at < ?').bind(Date.now() - 86400000),
        env.DB.prepare(
          "DELETE FROM inbox WHERE status IN ('ignored', 'duplicate') AND received_at < datetime('now', '-60 days')",
        ),
      ]),
    );
  },
};

