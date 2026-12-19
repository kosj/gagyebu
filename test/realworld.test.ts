// 2026년 12월 둘째 주 실제로 들어온 알림들로 만든 회귀 테스트
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNotification, looksFromFinance, isFinanceApp } from '../src/worker/parser.ts';
import { ingestOne } from '../src/worker/ingest.ts';
import { classify } from '../src/worker/categories.ts';
import { createD1, migrate } from './d1-shim.ts';

const NOW = Date.parse('2026-12-18T12:00:00Z');
const makeDb = () => { const d = createD1(); migrate(d); return d; };
const ok = <T extends { kind: string }>(p: T) => { assert.notEqual(p.kind, 'ignore', JSON.stringify(p)); return p as any; };

const SOL = {
  app: 'com.samsung.android.messaging',
  title: '\u2068신한카드 승인안내\u2069',
  text: '[Web발신] SOL트래블해외승인 12/18 20:53\nJPY 3,534 잔액JPY710,342 (JP)DAIKOKU DRUG',
};

test('신한 SOL트래블: 체크카드, 엔화 잔액, 가맹점', () => {
  const p = ok(parseNotification(SOL, NOW));
  assert.equal(p.method, 'debit');
  assert.equal(p.issuer, '신한');
  assert.equal(p.merchant, 'DAIKOKU DRUG');
  assert.deepEqual(p.foreign, { currency: 'JPY', amount: 3534 });
  assert.equal(p.balance, 710342);
  assert.equal(p.balanceCurrency, 'JPY');
});

test('SOL트래블 결제는 체크카드·엔화통장으로 들어가고 쓸 수 있는 돈에서 빠진다', async () => {
  const db = makeDb();
  await db.prepare("INSERT INTO settings (key, value) VALUES ('fx_JPY', ?)").bind(JSON.stringify({ rate: 8.3223, date: '2026-12-18', at: NOW })).run();
  const r = await ingestOne(db, SOL, NOW);
  assert.equal(r.status, 'parsed');
  const t = await db.prepare('SELECT t.*, c.kind AS card_kind FROM transactions t LEFT JOIN cards c ON c.id = t.card_id').first<any>();
  assert.equal(t.method, 'debit');
  assert.equal(t.card_kind, 'debit');
  assert.equal(t.category, '의료·건강');
  assert.equal(t.amount, Math.round(3534 * 8.3223));
  assert.equal(t.fx_currency, 'JPY');
  assert.equal(t.fx_amount, 3534);
  assert.ok(t.account_id);
  const acc = await db.prepare('SELECT * FROM accounts').first<any>();
  assert.equal(acc.currency, 'JPY');
  assert.equal(acc.balance, 710342);
  assert.equal(acc.include, 0);
  assert.equal(acc.name, '신한 엔화통장');
});

test('연금 배당금은 투자·연금(분석 제외)으로', () => {
  const p = ok(parseNotification({
    app: 'com.samsung.android.messaging',
    title: '\u2068미래에셋증권\u2069',
    text: '[미래에셋증권 퇴직연금]\n[Web발신]\n[미래에셋증권] 퇴직연금 권리 입금 안내\n고*종 고객님\nDC 계좌    218-42-****640\nKODEX 머니마켓액티브\n893,705원 2026.12.17 배당금입금 처리되었습니다.\n\n자세한 내용은 연금자산관리센터로 문의 하시기 바랍니다.',
  }, NOW));
  assert.equal(p.kind, 'income');
  assert.equal(p.amount, 893705);
  assert.equal(p.category, '투자·연금');
  assert.equal(p.merchant, '미래에셋증권 DC 배당');
});

test('ISA 분배금은 주당 배정금이 아니라 배정금액을 잡는다', () => {
  const p = ok(parseNotification({
    app: 'com.samsung.android.messaging',
    title: '미래에셋증권',
    text: '[미래에셋증권 알림]\n[Web발신]\n[미래에셋증권] 권리 입금 안내\n고성종 고객님, 보유하신 종목에 권리가 발생되어 ETF/상장클래스 분배금입금이 되었습니다.\n\n■ 대상종목\n- 계좌번호 : 792-48**-**12-0\n- 종목명 : A489250 삼성 KODEX 미국배당다우존스\n\n■ 입금내역\n- 기준일 잔고수량 : 291주\n- 주당배정금 : 25원\n- 배정금액(세전) : 7,275원',
  }, NOW));
  assert.equal(p.amount, 7275);
  assert.equal(p.category, '투자·연금');
});

test('삼성페이: 제목의 ₩금액, 본문의 가맹점', () => {
  for (const [title, text, amount] of [['₩13,000 결제 완료', '소문난중앙칼국수', 13000], ['₩400 결제 완료', '삼성통상', 400]] as const) {
    const p = ok(parseNotification({ app: 'com.samsung.android.spay', title, text }, NOW));
    assert.equal(p.amount, amount);
    assert.equal(p.merchant, text);
    assert.equal(p.issuer, '삼성페이');
    assert.equal(p.method, 'pay');
  }
});

test('해외 원화결제(KRW)는 그 금액 그대로, 가맹점에서 KRW를 뺀다', () => {
  const p = ok(parseNotification({ app: 'com.kakao.talk', title: '롯데카드', text: 'ELEVEN LABS INC.        \nKRW 9,167 해외승인\n고*종 트립투로카(6*2*)\n일시불, 12/15 22:29\n누적금액 1,430,233원' }, NOW));
  assert.equal(p.amount, 9167);
  assert.equal(p.merchant, 'ELEVEN LABS INC.');
  assert.equal(p.foreign, null);
  assert.match(p.memo, /해외 원화결제/);
  assert.equal(classify(p.merchant, 'expense'), '구독');
});

test('카드사 안내 문자는 확인 필요로 남기지 않는다', () => {
  const a = parseNotification({ app: 'com.kakao.talk', title: '롯데카드', text: '해외 원화승인 차단 서비스 안내\n\n회원님, 해외 원화승인 차단 서비스를 이용해보세요.' }, NOW);
  assert.equal(a.kind, 'ignore');
  assert.match((a as any).reason, /안내/);
  const b = parseNotification({ app: 'com.samsung.android.messaging', title: '미래에셋증권', text: '[미래에셋증권] 중개형 ISA 로보어드바이저 알림\n고성종 고객님\nISA로보 성장형 새로운 맞춤 포트폴리오가 도착했습니다.\n\n맞춤 포트폴리오 승인 → h' }, NOW);
  assert.equal(b.kind, 'ignore');
});

test('금융사가 아닌 보낸 사람은 받지 않는다', async () => {
  assert.equal(looksFromFinance('롯데카드', '...'), true);
  assert.equal(looksFromFinance('\u2068신한카드 승인안내\u2069', '...'), true);
  assert.equal(looksFromFinance('\u20681544-0012\u2069', '[Web발신] (광고)'), true);
  assert.equal(looksFromFinance('삼쩜삼 병원비 환급', '결제가 완료'), true);
  assert.equal(looksFromFinance('엄마', '술값 3만원 보냈어'), false);
  assert.equal(looksFromFinance('알람', '오전 6:30에 알람이 있습니다'), false);
  assert.equal(isFinanceApp('com.samsung.android.spay'), true);
  assert.equal(isFinanceApp('com.nhnent.payapp'), true);
  assert.equal(isFinanceApp('com.kakao.talk'), false);
  const db = makeDb();
  const r = await ingestOne(db, { app: 'com.kakao.talk', title: '가족방', text: '아빠 저녁 고기값 45,000원 송금했어요' }, NOW);
  assert.equal(r.status, 'ignored');
  const n = await db.prepare('SELECT COUNT(*) AS n FROM transactions').first<any>();
  assert.equal(n.n, 0);
});

test('일본 가맹점 자동 분류', () => {
  const cases: Array<[string, string]> = [
    ['RAKUTEN MOBILE USAGE', '주거·통신'], ['KANSAIDENRYOKU', '주거·통신'], ['SUKIYA', '식비'], ['DAIKOKU DRUG', '의료·건강'],
    ['HURESUKOKITASHIRAKAW', '마트·편의점'], ['LIFE KITASHIRAKAWA TEN', '마트·편의점'], ['TJOYKYOTO SELF', '문화·여가'],
    ['AMAZON JP MARKETPLACE', '쇼핑'], ['LAWSON KYOTO', '마트·편의점'], ['JR WEST KYOTO', '교통'],
  ];
  for (const [m, c] of cases) assert.equal(classify(m, 'expense'), c, m);
});
