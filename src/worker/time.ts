// 한국 시간(KST, UTC+9) 기준 날짜 도우미

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface YM {
  y: number;
  m: number;
}

export function kstNow(ms: number = Date.now()) {
  const d = new Date(ms + KST_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 월/일이 넘쳐도 정규화해서 'YYYY-MM-DD'를 돌려줍니다. */
export function ymd(y: number, m: number, d: number): string {
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

export function todayKst(ms: number = Date.now()): string {
  const n = kstNow(ms);
  return ymd(n.y, n.m, n.d);
}

export function timeKst(ms: number = Date.now()): string {
  const n = kstNow(ms);
  return `${pad2(n.hh)}:${pad2(n.mm)}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addMonths(y: number, m: number, n: number): YM {
  const idx = y * 12 + (m - 1) + n;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

export function monthKey(y: number, m: number): string {
  return `${y}-${pad2(m)}`;
}

export function parseMonth(s: string | null | undefined, fallbackMs: number = Date.now()): YM {
  const match = /^(\d{4})-(\d{2})$/.exec(s ?? '');
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]);
    if (m >= 1 && m <= 12) return { y, m };
  }
  const n = kstNow(fallbackMs);
  return { y: n.y, m: n.m };
}

export function splitDate(s: string): { y: number; m: number; d: number } {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

/** 0=일 ... 6=토 */
export function weekdayOf(date: string): number {
  const { y, m, d } = splitDate(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(date: string, n: number): string {
  const { y, m, d } = splitDate(date);
  return ymd(y, m, d + n);
}

export function diffDays(a: string, b: string): number {
  const pa = splitDate(a);
  const pb = splitDate(b);
  return Math.round((Date.UTC(pa.y, pa.m - 1, pa.d) - Date.UTC(pb.y, pb.m - 1, pb.d)) / 86400000);
}

export function isValidDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = splitDate(s);
  return ymd(y, m, d) === s;
}

export function isValidTime(s: unknown): s is string {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}
