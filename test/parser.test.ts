import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNotification, type Parsed } from '../src/worker/parser.ts';
import { classify } from '../src/worker/categories.ts';

// 2026-12-11 15:00 KST
const NOW = Date.UTC(2026, 11, 11, 6, 0);

function ok(text: string, extra: Record<string, string> = {}): Parsed {
  const r = parseNotification({ text, ...extra }, NOW);
  assert.notEqual(r.kind, 'ignore', `무시됨: ${text} → ${'reason' in r ? r.reason : ''}`);
  return r as Parsed;
}

const cases: Array<{ text: string; title?: string; app?: string; expect: Partial<Parsed> }> = [
  {
    text: '[Web발신]\n신한카드(1234)승인 홍*동 12,500원(일시불)12/11 13:24 스타벅스 누적1,234,567원',
    expect: { kind: 'expense', amount: 12500, date: '2026-12-11', time: '13:24', merchant: '스타벅스', issuer: '신한', cardHint: '1234', method: 'credit', installment: 1 },
  },
  {
    text: '[Web발신]\nKB국민카드1234승인\n홍*동님\n45,000원 일시불\n12/11 19:02\n이마트\n누적1,005,000원',
    expect: { kind: 'expense', amount: 45000, time: '19:02', merchant: '이마트', issuer: 'KB국민', cardHint: '1234', method: 'credit' },
  },
  {
    text: '[Web발신]\n삼성1234승인 홍*동\n32,000원 일시불\n12/10 12:30 쿠팡\n누적312,000원',
    expect: { amount: 32000, date: '2026-12-10', merchant: '쿠팡', issuer: '삼성', method: 'credit' },
  },
  {
    text: '[Web발신]\n현대카드 M 승인\n홍*동\n8,900원 일시불\n12/11 08:12\n카카오T택시\n누적 412,900원',
    expect: { amount: 8900, merchant: '카카오T택시', issuer: '현대', method: 'credit' },
  },
  {
    text: '하나(1*2*)홍*동님 12/11 13:22 일시불 / 24,000원 / 맘스터치 / 누적 512,000원',
    expect: { amount: 24000, merchant: '맘스터치', issuer: '하나', cardHint: '1*2*' },
  },
  {
    text: '[우리카드] 홍*동님 12,000원 승인 일시불 12/11 13:05 올리브영 누적 88,000원',
    expect: { amount: 12000, merchant: '올리브영', issuer: '우리', method: 'credit' },
  },
  {
    text: 'NH농협카드 승인 홍*동 5,500원 체크 12/11 10:22 메가커피 잔액 1,234,000원',
    expect: { amount: 5500, merchant: '메가커피', issuer: 'NH농협', method: 'debit' },
  },
  {
    text: '롯데카드 2*3*승인 홍*동 15,000원 일시불 12/11 12:11 GS25 역삼점 누적 300,000원',
    expect: { amount: 15000, merchant: 'GS25 역삼점', issuer: '롯데', cardHint: '2*3*' },
  },
  {
    text: '[Web발신]\n신한카드(1234)승인 홍*동 1,200,000원(03개월)12/10 20:11 삼성전자 누적2,400,000원',
    expect: { amount: 1200000, installment: 3, merchant: '삼성전자', issuer: '신한' },
  },
  {
    text: '[Web발신]\n신한카드(1234)승인취소 홍*동 12,500원(일시불)12/11 14:00 스타벅스',
    expect: { kind: 'cancel', amount: 12500, merchant: '스타벅스' },
  },
  {
    text: '[KB]12/11 09:00\n123456**789\n홍길동\n입금\n3,000,000\n잔액5,123,000',
    expect: { kind: 'income', amount: 3000000, merchant: '홍길동', issuer: 'KB국민', method: 'account' },
  },
  {
    text: '신한12/10 09:00\n110-***-123456\n입금 3,200,000\n잔액 5,123,000\n 급여',
    expect: { kind: 'income', amount: 3200000, merchant: '급여', issuer: '신한' },
  },
  {
    title: '토스뱅크',
    text: '입금 1,000,000원 | 김철수',
    expect: { kind: 'income', amount: 1000000, merchant: '김철수', issuer: '토스뱅크', date: '2026-12-11', time: '15:00' },
  },
  {
    title: '입금 50,000원',
    text: '김철수 → 내 입출금통장(1234)',
    app: 'com.kakaobank.channel',
    expect: { kind: 'income', amount: 50000, merchant: '김철수', issuer: '카카오뱅크' },
  },
  {
    text: '[Web발신] 신한 12/14 07:00 출금 452,300 삼성카드 잔액 1,000,000',
    expect: { kind: 'expense', amount: 452300, method: 'account', likelyExcluded: true },
  },
  {
    title: '현대카드',
    text: '홍*동님 23,800원 일시불 승인 배달의민족 12/11 18:40',
    app: 'com.hyundaicard.appcard',
    expect: { amount: 23800, merchant: '배달의민족', issuer: '현대', time: '18:40' },
  },
  {
    text: '[Web발신]\n[신한카드] 홍*동님 해외승인 USD 12.99 (17,800원) 12/11 02:10 NETFLIX.COM',
    expect: { amount: 17800, merchant: 'NETFLIX.COM' },
  },
  {
    text: '[Web발신]\n카카오페이 결제 9,900원 쿠팡와우 멤버십',
    expect: { amount: 9900, method: 'pay', merchant: '쿠팡와우 멤버십' },
  },
];

for (const c of cases) {
  test(`파싱: ${(c.title ? c.title + ' / ' : '') + c.text.replace(/\s+/g, ' ').slice(0, 40)}`, () => {
    const r = ok(c.text, { ...(c.title ? { title: c.title } : {}), ...(c.app ? { app: c.app } : {}) });
    for (const [k, v] of Object.entries(c.expect)) {
      assert.equal((r as unknown as Record<string, unknown>)[k], v, `${k} 불일치 → ${JSON.stringify(r)}`);
    }
  });
}

test('연말 알림은 지난해로 읽는다', () => {
  const jan1 = Date.UTC(2027, 0, 1, 1, 0);
  const r = parseNotification({ text: '신한카드(1234)승인 홍*동 5,000원(일시불)12/31 23:50 CU' }, jan1) as Parsed;
  assert.equal(r.date, '2026-12-31');
});

test('광고·안내 알림은 무시한다', () => {
  for (const text of [
    '[Web발신] (광고) 신한카드 12월 혜택 안내 최대 50,000원 캐시백',
    '[Web발신] 삼성카드 12월 결제예정금액 1,234,000원 (결제일 12/14)',
    '[KB국민카드] 인증번호 [123456]를 입력해주세요',
    '오늘 날씨 맑음',
  ]) {
    const r = parseNotification({ text }, NOW);
    assert.equal(r.kind, 'ignore', text);
  }
});

test('가맹점 자동 분류', () => {
  assert.equal(classify('스타벅스 강남점', 'expense'), '카페·간식');
  assert.equal(classify('쿠팡이츠', 'expense'), '배달');
  assert.equal(classify('쿠팡', 'expense'), '쇼핑');
  assert.equal(classify('네이버 스마트스토어', 'expense'), '기타');
  assert.equal(classify('GS25 역삼점', 'expense'), '마트·편의점');
  assert.equal(classify('KTX', 'expense'), '교통');
  assert.equal(classify('급여', 'income'), '급여');
  assert.equal(classify('김밥천국', 'expense', [{ keyword: '김밥천국', category: '카페·간식' }]), '카페·간식');
});

test('네이버페이 현장결제처럼 금액 없는 결제 알림은 가맹점·시각만 살린다', () => {
  const r = parseNotification(
    { title: '관악인헌시장점(메가MGC커피)', text: '아메리카노  외 1건 상품이 결제되었습니다.', app: 'com.nhn.android.search' },
    NOW,
  ) as Parsed;
  assert.equal(r.kind, 'expense');
  assert.equal(r.needsAmount, true);
  assert.equal(r.amount, 0);
  assert.equal(r.merchant, '메가MGC커피 관악인헌시장점');
  assert.equal(r.issuer, '네이버페이');
  assert.equal(classify(r.merchant, 'expense'), '카페·간식');
});

test('은행·체크카드 알림의 잔액과 계좌 끝자리를 읽는다', () => {
  const a = parseNotification({ text: '[KB]12/11 09:00\n123456**789\n홍길동\n입금\n3,000,000\n잔액5,123,000' }, NOW) as Parsed;
  assert.equal(a.balance, 5123000);
  assert.equal(a.accountHint, '789');
  const b = parseNotification({ text: '신한12/10 09:00\n110-***-123456\n입금 3,200,000\n잔액 5,123,000\n 급여' }, NOW) as Parsed;
  assert.equal(b.balance, 5123000);
  assert.equal(b.accountHint, '3456');
  const c = parseNotification({ text: 'NH농협카드 승인 홍*동 5,500원 체크 12/11 10:22 메가커피 잔액 1,234,000원' }, NOW) as Parsed;
  assert.equal(c.balance, 1234000);
  // 신용카드의 누적 금액은 잔액이 아님
  const d = parseNotification({ text: '신한카드(1234)승인 홍*동 12,500원(일시불)12/11 13:24 스타벅스 누적1,234,567원' }, NOW) as Parsed;
  assert.equal(d.balance, null);
});
