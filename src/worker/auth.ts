// 비밀번호 로그인과 세션
// - 비밀번호는 PBKDF2-SHA256으로 해시해 settings 테이블에 저장합니다.
// - DB에 비밀번호가 없으면 배포 시 넣은 APP_PASSWORD 비밀값으로 로그인합니다.
// - 세션 토큰은 HttpOnly 쿠키로 주고, DB에는 토큰의 해시만 저장합니다.

import type { D1Database, Env } from './types.ts';

const COOKIE = 'gb_session';
const SESSION_DAYS = 30;
const PBKDF2_ITERATIONS = 100_000; // Workers 런타임의 PBKDF2 최대 반복 횟수
const MAX_FAILS = 8;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(s: string): Promise<string> {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64url(salt)}$${b64url(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2' || !iter || !salt || !hash) return false;
  const actual = await pbkdf2(password, fromB64url(salt), Number(iter));
  return timingSafeEqual(actual, fromB64url(hash));
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string | null): Promise<void> {
  if (value === null) {
    await db.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
    return;
  }
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value)
    .run();
}

export async function passwordConfigured(env: Env): Promise<boolean> {
  return !!(await getSetting(env.DB, 'password_hash')) || !!env.APP_PASSWORD;
}

export async function checkPassword(env: Env, password: string): Promise<boolean> {
  const stored = await getSetting(env.DB, 'password_hash');
  if (stored) return verifyPassword(password, stored);
  if (!env.APP_PASSWORD) return false;
  // 길이가 달라도 시간이 새지 않도록 해시끼리 비교합니다.
  const [a, b] = await Promise.all([sha256(password), sha256(env.APP_PASSWORD)]);
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

export function clientIp(req: Request): string {
  return req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For')?.split(',')[0].trim() || 'local';
}

export async function tooManyAttempts(db: D1Database, ip: string): Promise<boolean> {
  const since = Date.now() - FAIL_WINDOW_MS;
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND at > ? AND ok = 0')
    .bind(ip, since)
    .first<{ n: number }>();
  return (row?.n ?? 0) >= MAX_FAILS;
}

export async function recordAttempt(db: D1Database, ip: string, ok: boolean): Promise<void> {
  await db.prepare('INSERT INTO login_attempts (ip, at, ok) VALUES (?, ?, ?)').bind(ip, Date.now(), ok ? 1 : 0).run();
  if (ok) await db.prepare('DELETE FROM login_attempts WHERE ip = ? AND ok = 0').bind(ip).run();
}

export async function createSession(db: D1Database, req: Request): Promise<string> {
  const token = randomToken();
  const now = Date.now();
  await db
    .prepare('INSERT INTO sessions (token_hash, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), now, now + SESSION_DAYS * 86400000, (req.headers.get('User-Agent') ?? '').slice(0, 200))
    .run();
  return token;
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export async function currentSession(db: D1Database, req: Request): Promise<string | null> {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const hash = await sha256(token);
  const row = await db
    .prepare('SELECT token_hash FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(hash, Date.now())
    .first<{ token_hash: string }>();
  return row ? hash : null;
}

export async function destroySession(db: D1Database, req: Request): Promise<void> {
  const token = readCookie(req, COOKIE);
  if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}

export async function destroyOtherSessions(db: D1Database, keepHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash != ?').bind(keepHash).run();
}

export function sessionCookie(req: Request, token: string | null): string {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  if (!token) return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}
