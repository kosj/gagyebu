// Cloudflare 런타임 타입 중 이 앱이 쓰는 부분만 최소로 선언합니다.
// (@cloudflare/workers-types 없이도 타입 검사가 되도록)

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta: { last_row_id?: number; changes?: number; [k: string]: unknown };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

export interface Fetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  /** 첫 로그인용 비밀번호. 앱에서 비밀번호를 바꾸면 DB에 저장된 값이 우선합니다. */
  APP_PASSWORD?: string;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export type TxType = 'expense' | 'income';

export interface Transaction {
  id: number;
  type: TxType;
  amount: number;
  date: string;
  time: string | null;
  merchant: string;
  category: string;
  method: string | null;
  card_id: number | null;
  issuer: string | null;
  installment: number;
  memo: string | null;
  excluded: number;
  canceled: number;
  origin: string;
  inbox_id: number | null;
  created_at?: string;
  account_id?: number | null;
  balance_after?: number | null;
  /** 쓰는 사람 (비우면 카드 주인, '-'는 공용) */
  owner?: string | null;
  fx_currency?: string | null;
  fx_amount?: number | null;
}

export interface Account {
  id: number;
  name: string;
  issuer: string | null;
  hint: string | null;
  balance: number;
  balance_at: string | null;
  include: number;
  auto_created: number;
  /** 'KRW' 또는 외화 통화 코드 */
  currency: string;
  /** 외화 통장의 원화 환산액 (읽을 때 계산) */
  krw?: number | null;
  owner?: string | null;
}

export interface Card {
  id: number;
  name: string;
  issuer: string | null;
  last4: string | null;
  kind: 'credit' | 'debit';
  pay_day: number;
  cycle_start_day: number;
  cycle_start_offset: number;
  color: string | null;
  monthly_target: number | null;
  auto_created: number;
  owner?: string | null;
  /** 1이면 회사 복지카드처럼 가계부 지출에서 뺍니다 */
  exclude?: number;
}

export interface FixedItem {
  id: number;
  name: string;
  type: TxType;
  amount: number;
  day: number;
  category: string;
  match_keyword: string | null;
  active: number;
  auto?: number;
  last_seen?: string | null;
}
