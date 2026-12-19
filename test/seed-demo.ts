// 미리보기용 예시 데이터 (6개월). 실제 배포 DB에는 넣지 않습니다.
import type { D1Database } from '../src/worker/types.ts';
import { classify } from '../src/worker/categories.ts';
import { addMonths, daysInMonth, kstNow, pad2, todayKst, weekdayOf, ymd } from '../src/worker/time.ts';
import { ingestOne } from '../src/worker/ingest.ts';

let seed = 20261211;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
const between = (a: number, b: number, step = 100) => Math.round((a + rnd() * (b - a)) / step) * step;
const time = (h1: number, h2: number) => {
  const m = Math.floor(rnd() * (h2 - h1) * 60) + h1 * 60;
  return `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`;
};

export async function seedDemo(db: D1Database) {
  const run = (sql: string, ...args: unknown[]) => db.prepare(sql).bind(...args).run();
  await run(
    "INSERT INTO cards (name, issuer, last4, kind, pay_day, cycle_start_day, cycle_start_offset, color, monthly_target) VALUES ('신한 Mr.Life', '신한', '1234', 'credit', 14, 1, 1, '#2346b5', 300000)",
  );
  await run("INSERT INTO cards (name, issuer, last4, kind, pay_day, cycle_start_day, cycle_start_offset, color) VALUES ('현대카드 M', '현대', '5678', 'credit', 25, 12, 1, '#26282c')");
  await run("INSERT INTO cards (name, issuer, kind, color) VALUES ('KB국민 체크', 'KB국민', 'debit', '#6b5a45')");
  await run("INSERT INTO settings (key, value) VALUES ('monthly_budget', '2000000')");
  await run("INSERT INTO settings (key, value) VALUES ('annual_salary', '48000000')");
  const stamp = `${todayKst()} 09:00`;
  await run("INSERT INTO accounts (name, issuer, hint, balance, balance_at, auto_created) VALUES ('신한은행', '신한', '3456', 2840000, ?, 1)", stamp);
  await run("INSERT INTO accounts (name, issuer, balance, balance_at) VALUES ('카카오뱅크', '카카오뱅크', 1158000, ?)", stamp);
  await run("INSERT INTO accounts (name, issuer, balance, balance_at, include) VALUES ('비상금 통장', '토스뱅크', 3000000, ?, 0)", stamp);
  await run("INSERT INTO accounts (name, issuer, balance, balance_at, include, currency, auto_created, owner) VALUES ('신한 엔화통장', '신한', 710342, ?, 0, 'JPY', 1, '딸')", stamp);
  // 딸: 일본에서 쓰는 체크카드(엔화통장)와 롯데카드
  await run("INSERT INTO cards (name, issuer, kind, color, owner) VALUES ('신한 SOL트래블', '신한', 'debit', '#0a5ea8', '딸')");
  await run("INSERT INTO cards (name, issuer, last4, kind, pay_day, cycle_start_day, cycle_start_offset, color, owner) VALUES ('롯데카드 6*2*', '롯데', '6*2*', 'credit', 10, 27, 2, '#c8232c', '딸')");
  {
    const sol = (await db.prepare("SELECT id FROM cards WHERE name = '신한 SOL트래블'").first<{ id: number }>())!.id;
    const lotte = (await db.prepare("SELECT id FROM cards WHERE name = '롯데카드 6*2*'").first<{ id: number }>())!.id;
    const wallet = (await db.prepare("SELECT id FROM accounts WHERE currency = 'JPY'").first<{ id: number }>())!.id;
    const jp: Array<[number, string, string, number, number | null]> = [
      // [며칠 전, 가맹점, 분류, 엔, 카드(0=SOL,1=롯데)]
      [1, 'DAIKOKU DRUG', '의료·건강', 3534, 0], [1, 'SUKIYA', '식비', 690, 0], [2, 'TJOYKYOTO SELF', '문화·여가', 2300, 1],
      [4, 'KANSAIDENRYOKU', '주거·통신', 4370, 0], [4, 'AMAZON JP MARKETPLACE', '쇼핑', 1199, 1], [5, 'HURESUKOKITASHIRAKAW', '마트·편의점', 300, 0],
      [7, 'RAKUTEN MOBILE USAGE', '주거·통신', 3143, 0], [7, 'LIFE KITASHIRAKAWA TEN', '마트·편의점', 2382, 1], [8, 'AMAZON CO JP', '쇼핑', 1518, 1],
      [33, 'KANSAIDENRYOKU', '주거·통신', 5120, 0], [36, 'RAKUTEN MOBILE USAGE', '주거·통신', 3143, 0], [40, 'LAWSON KYOTO', '마트·편의점', 860, 0],
      [45, 'SAIZERIYA', '식비', 1450, 0], [62, 'KANSAIDENRYOKU', '주거·통신', 4890, 0], [66, 'RAKUTEN MOBILE USAGE', '주거·통신', 3143, 0],
    ];
    const base = Date.parse(`${todayKst()}T12:00:00Z`);
    for (const [ago, merchant, category, yen, which] of jp) {
      const date = new Date(base - ago * 86_400_000).toISOString().slice(0, 10);
      await run(
        "INSERT INTO transactions (type, amount, date, time, merchant, category, method, card_id, account_id, fx_currency, fx_amount, memo, origin) VALUES ('expense', ?, ?, '20:10', ?, ?, ?, ?, ?, 'JPY', ?, ?, 'notification')",
        Math.round(yen * 8.32), date, merchant, category, which ? 'credit' : 'debit', which ? lotte : sol, which ? null : wallet, yen,
        `JPY ${yen.toLocaleString('en-US')} × 100엔당 832원`,
      );
    }
    await run("INSERT INTO transactions (type, amount, date, time, merchant, category, method, card_id, origin) VALUES ('expense', 377600, ?, '21:54', '트립닷컴', '여행·숙박', 'credit', ?, 'notification')", new Date(base - 6 * 86_400_000).toISOString().slice(0, 10), lotte);
  }
  await run("INSERT INTO settings (key, value) VALUES ('fx_JPY', ?)", JSON.stringify({ rate: 8.3223, date: todayKst(), at: Date.now() }));
  const fixed: Array<[string, string, number, number, string, string]> = [
    ['보험료', 'expense', 89000, 10, '금융·보험', '삼성화재'],
    ['휴대폰 요금', 'expense', 69000, 21, '주거·통신', 'SKT'],
    ['월세', 'expense', 650000, 25, '주거·통신', '월세'],
    ['넷플릭스', 'expense', 17000, 28, '구독', '넷플릭스'],
    ['월급', 'income', 3400000, 25, '급여', '급여'],
  ];
  for (const f of fixed) await run('INSERT INTO fixed_items (name, type, amount, day, category, match_keyword) VALUES (?, ?, ?, ?, ?, ?)', ...f);

  const today = todayKst();
  const now = kstNow();
  const rows: Array<[string, number, string, string, string, number | null, string | null, number, string]> = [];
  const add = (type: string, amount: number, date: string, t: string, merchant: string, card: number | null, method: string | null = null, installment = 1) => {
    if (date > today) return;
    rows.push([type, amount, date, t, merchant, card, method ?? (card === 3 ? 'debit' : card ? 'credit' : 'account'), installment, rnd() < 0.75 ? 'notification' : 'manual']);
  };
  const card = () => (rnd() < 0.55 ? 1 : rnd() < 0.7 ? 2 : 3);

  for (let back = 5; back >= 0; back--) {
    const { y, m } = addMonths(now.y, now.m, -back);
    const dim = daysInMonth(y, m);
    const isDec = back === 0;
    for (let d = 1; d <= dim; d++) {
      const date = ymd(y, m, d);
      const wd = weekdayOf(date);
      const weekend = wd === 0 || wd === 6;
      if (!weekend && rnd() < 0.7) add('expense', pick([5600, 6100, 6500, 2000, 3200, 4500]), date, time(8, 10), pick(['스타벅스 강남점', '메가커피', '투썸플레이스', '컴포즈커피']), card());
      if (!weekend && rnd() < 0.8) add('expense', between(8000, 13000, 500), date, time(11.8, 13.2), pick(['김밥천국', '한솥도시락', '맘스터치', '돈까스클럽', '순대국밥', '샐러디']), card());
      if (rnd() < (isDec ? 0.5 : 0.26)) add('expense', between(17000, 33000, 500), date, time(19, 22.5), pick(['배달의민족', '쿠팡이츠', '배달의민족']), card());
      if (rnd() < 0.35) add('expense', between(2500, 9000, 100), date, time(21, 23.9), pick(['GS25 역삼점', 'CU 강남점', '세븐일레븐']), card());
      if (weekend && rnd() < 0.45) add('expense', between(42000, 128000, 1000), date, time(14, 18), pick(['이마트 성수점', '홈플러스', '트레이더스']), card());
      if (weekend && rnd() < 0.35) add('expense', between(38000, 92000, 1000), date, time(18.5, 21), pick(['삼겹살 연탄집', '이자카야 하루', '마라탕 공방']), card());
      if (rnd() < 0.2) add('expense', between(9000, 64000, 100), date, time(10, 23), pick(['쿠팡', '쿠팡', '올리브영', '다이소']), card());
      if (rnd() < 0.13) add('expense', between(8000, 17000, 100), date, time(7, 23.5), '카카오T 택시', card());
      if (d === 3 || d === 18) add('expense', between(55000, 72000, 1000), date, time(9, 20), 'GS칼텍스 주유소', 2);
      if (rnd() < 0.05) add('expense', 15000, date, time(13, 21), 'CGV 용산', card());
      if (rnd() < 0.05) add('expense', between(4000, 12000, 500), date, time(10, 19), '온누리약국', 3);
    }
    // 고정지출·수입
    add('expense', 89000, ymd(y, m, 10), '09:00', '삼성화재 자동이체', null, 'account');
    add('expense', 69000, ymd(y, m, 21), '06:12', 'SKT 통신요금', 1);
    add('expense', 650000, ymd(y, m, 25), '10:02', '월세 이체', null, 'account');
    add('expense', 17000, ymd(y, m, 28), '04:31', '넷플릭스', 2);
    add('expense', 14900, ymd(y, m, 15), '05:10', '유튜브 프리미엄', 2);
    add('expense', 180000, ymd(y, m, 5), '20:10', '필라테스 스튜디오', 1);
    add('income', 3400000, ymd(y, m, 25), '09:00', '(주)한빛소프트 급여', null, 'account');
    if (rnd() < 0.6) add('income', between(50000, 200000, 10000), ymd(y, m, 1 + Math.floor(rnd() * 27)), '12:00', '김민지', null, 'account');
    add('income', between(800, 2400, 10), ymd(y, m, dim), '23:59', '예금이자', null, 'account');
    if (isDec) add('expense', 129000, ymd(y, m, 6), '21:44', '무신사', 1, 'credit', 3);
    if (back === 2) add('expense', 1290000, ymd(y, m, 9), '15:20', '하이마트 노트북', 1, 'credit', 10);
  }
  for (const r of rows) {
    const [type, amount, date, t, merchant, cardId, method, installment, origin] = r;
    const category = classify(merchant, type as 'expense' | 'income');
    await run(
      'INSERT INTO transactions (type, amount, date, time, merchant, category, method, card_id, installment, origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      type, amount, date, t, merchant, category, method, cardId, installment, origin,
    );
  }
  // 카드대금 출금 (분석 제외)
  for (let back = 5; back >= 0; back--) {
    const { y, m } = addMonths(now.y, now.m, -back);
    const date = ymd(y, m, 14);
    if (date <= today) {
      await run("INSERT INTO transactions (type, amount, date, time, merchant, category, method, origin) VALUES ('expense', ?, ?, '07:00', '신한카드 대금', '카드대금', 'account', 'notification')", between(700000, 1100000, 10), date);
    }
  }
  await run("INSERT INTO category_rules (keyword, category) VALUES ('필라테스', '의료·건강')");
  await run("UPDATE transactions SET category = '의료·건강' WHERE merchant LIKE '%필라테스%'");
  await run("UPDATE transactions SET category = '이자·환급' WHERE merchant = '예금이자'");
  // 알림함 예시
  await ingestOne(db, { title: '하나카드', text: '[Web발신] 하나카드 해외승인 USD 23.10 AMAZON MKTPLACE' });
  await ingestOne(db, { text: '(광고) 신한카드 연말 이벤트, 응모하면 최대 50,000원 캐시백' });
}
