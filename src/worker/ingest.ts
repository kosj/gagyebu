// 휴대폰 알림 수신: 어떤 포워더 앱이 보내든 최대한 받아들이도록 느슨하게 읽습니다.

import type { Card, D1Database, Transaction } from './types.ts';
import { parseNotification, type NotificationInput, type Parsed } from './parser.ts';
import { classify, type UserRule } from './categories.ts';
import { addDays } from './time.ts';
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
  const res = await db
    .prepare(
      'INSERT INTO cards (name, issuer, last4, kind, pay_day, cycle_start_day, cycle_start_offset, color, auto_created) VALUES (?, ?, ?, ?, 14, 1, 1, ?, 1)',
    )
    .bind(name, p.issuer, p.cardHint, p.method, issuerColor(p.issuer))
    .run();
  return Number(res.meta.last_row_id);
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

export async function loadRules(db: D1Database): Promise<UserRule[]> {
  const { results } = await db.prepare('SELECT keyword, category FROM category_rules').all<UserRule>();
  return results;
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
  const p = parseNotification(input, when);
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
  if (dup) {
    const id = await addInbox(db, input, hash, 'duplicate', dup.id, '같은 결제가 이미 기록돼 있어요');
    return { status: 'duplicate', inboxId: id, reason: '같은 결제가 이미 기록돼 있어요' };
  }

  const cardId = await findOrCreateCard(db, p);
  const rules = await loadRules(db);
  const category = p.likelyExcluded ? '카드대금' : classify(p.merchant, type, rules);
  const res = await db
    .prepare(
      `INSERT INTO transactions (type, amount, date, time, merchant, category, method, card_id, issuer, installment, origin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'notification')`,
    )
    .bind(type, p.amount, p.date, p.time, p.merchant, category, p.method, cardId, p.issuer, p.installment)
    .run();
  const txId = Number(res.meta.last_row_id);
  const inboxId = await addInbox(db, input, hash, 'parsed', txId, null);
  await db.prepare('UPDATE transactions SET inbox_id = ? WHERE id = ?').bind(inboxId, txId).run();
  const tx = await db.prepare('SELECT * FROM transactions WHERE id = ?').bind(txId).first<Transaction>();
  return { status: 'parsed', inboxId, transaction: tx ?? undefined };
}
