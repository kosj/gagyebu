import {
  animate, api, countUp, currentMonth, dateLabel, h, icon, kstNowTime, kstToday, monthLabel, num, onVisible, readableOn,
  reducedMotion, sheet, shiftMonth, shortDate, signedWon, toast, weekday, won, setTitle, accountBalance, accountKrwNote } from '../lib.js';
import { state, emojiOf } from '../store.js';

export function monthSwitcher(onChange) {
  const label = h('span', { class: 'label', 'aria-live': 'polite' }, monthLabel(state.month));
  const next = h('button', { class: 'icon-btn', type: 'button', 'aria-label': '다음 달', onclick: () => go(1) }, icon('right'));
  const prev = h('button', { class: 'icon-btn', type: 'button', 'aria-label': '이전 달', onclick: () => go(-1) }, icon('left'));
  const sync = () => {
    label.textContent = monthLabel(state.month);
    next.disabled = state.month >= currentMonth();
  };
  function go(n) {
    const target = shiftMonth(state.month, n);
    if (target > currentMonth()) return;
    state.month = target;
    sync();
    onChange();
  }
  sync();
  return h('div', { class: 'month-switch' }, prev, label, next);
}

export function inboxButton(count, navigate) {
  return h(
    'button',
    { class: 'icon-btn', type: 'button', 'aria-label': count ? `확인이 필요한 알림 ${count}개` : '알림함', onclick: () => navigate('inbox') },
    icon('bell'),
    count ? h('span', { class: 'badge' }, count > 99 ? '99+' : count) : null,
  );
}

// ---------- 영수증 ----------

function receiptRows(s) {
  const rows = [];
  rows.push(h('div', { class: 'r-row' }, h('span', { class: 'k' }, '수입'), h('span', { class: 'v' }, num(s.totals.income))));
  if (s.budget) {
    const over = s.budget.remaining < 0;
    rows.push(
      h('div', { class: 'r-row' }, h('span', { class: 'k' }, over ? '예산 초과' : '남은 예산'), h('span', { class: 'v' }, num(Math.abs(s.budget.remaining)))),
      h('div', { class: `r-meter${over ? ' over' : ''}`, role: 'img', 'aria-label': `예산의 ${Math.round(s.budget.pct * 100)}% 사용` },
        h('span', { class: 'meter-fill', style: { width: `${Math.min(100, s.budget.pct * 100)}%` } })),
    );
  }
  if (s.forecast) rows.push(h('div', { class: 'r-row' }, h('span', { class: 'k' }, '월말 예상 지출'), h('span', { class: 'v' }, num(s.forecast))));
  if (s.isCurrent && s.cycle) {
    rows.push(h('div', { class: 'r-row' }, h('span', { class: 'k' }, `월급(${s.cycle.payday}일) 뒤 쓴 돈`), h('span', { class: 'v' }, num(s.cycle.spent))));
    rows.push(h('div', { class: 'r-row' }, h('span', { class: 'k' }, '다음 월급까지'), h('span', { class: 'v' }, `${s.cycle.daysLeft}일 (${shortDate(s.cycle.next)})`)));
  }
  if (s.isCurrent && s.money) {
    rows.push(h('div', { class: 'r-row' }, h('span', { class: 'k' }, '하루 쓸 수 있는 돈'), h('span', { class: 'v' }, h('b', null, num(s.money.perDay)))));
  }
  if (s.fixed.total) rows.push(h('div', { class: 'r-row' }, h('span', { class: 'k' }, '고정지출 (낸 것/전체)'), h('span', { class: 'v' }, `${num(s.fixed.paid)} / ${num(s.fixed.total)}`)));
  return rows;
}

function recentList(s, ctx, freshIds = new Set()) {
  if (!s.recent.length) {
    return h('p', { class: 'r-note' }, s.isCurrent ? '아직 이번 달 기록이 없어요. 결제 알림이 오면 여기에 바로 찍혀요.' : '이 달에는 기록이 없어요.');
  }
  const today = kstToday();
  return h(
    'ul',
    { class: 'r-list' },
    s.recent.map((t) =>
      h(
        'li',
        {
          class: [t.canceled ? 'canceled' : '', freshIds.has(t.id) ? 'fresh' : ''].join(' ').trim() || null,
          'data-id': t.id,
          role: 'button',
          tabindex: '0',
          onclick: () => ctx.openTx(t),
          onkeydown: (e) => (e.key === 'Enter' ? ctx.openTx(t) : null),
        },
        h('span', { class: 't' }, t.date === today && t.time ? t.time : shortDate(t.date)),
        h('span', { class: 'm' }, t.merchant || t.category),
        h('span', { class: 'v' }, `${t.type === 'income' ? '+' : ''}${num(t.amount)}`),
      ),
    ),
  );
}

function buildReceipt(s, ctx, { fromTotal = 0, freshIds } = {}) {
  const totalEl = h('span', null, num(fromTotal));
  const [, m] = s.month.split('-').map(Number);
  let cmp = null;
  const base = s.isCurrent ? s.prev.comparable : s.prev.expense;
  if (base > 0) {
    const d = s.totals.expense - base;
    const p = Math.round((d / base) * 100);
    cmp = h(
      'div',
      { class: 'r-cmp' },
      s.isCurrent ? `지난달 ${s.prev.comparableDay}일까지보다 ` : '지난달보다 ',
      h('b', { class: d > 0 ? 'up' : 'down' }, `${d > 0 ? '▲' : '▼'} ${num(Math.abs(d))}원 (${d > 0 ? '+' : ''}${p}%)`),
    );
  } else if (s.totals.expense > 0) {
    cmp = h('div', { class: 'r-cmp' }, '지난달 기록이 없어 비교할 수 없어요');
  }
  const insights = s.insights.filter((x) => !/같은 기간보다|지난달보다 .*썼어요/.test(x.text)).slice(0, 2);
  const receipt = h(
    'div',
    { class: 'receipt' },
    h('div', { class: 'r-head' }, h('b', null, '우리집 가계부'), `${kstToday()} (${weekday(kstToday())}) ${kstNowTime()}`),
    h('div', { class: 'r-total-label' }, `${m}월 지출${s.isCurrent ? ` (${s.dayIndex}일째)` : ''}`),
    h('div', { class: 'r-total', 'aria-label': won(s.totals.expense) }, totalEl, h('span', { class: 'won' }, '원')),
    cmp,
    h('hr'),
    receiptRows(s),
    h('hr'),
    h('div', { class: 'r-total-label', style: { marginTop: '0' } }, s.isCurrent ? '최근 기록' : '마지막 기록'),
    recentList(s, ctx, freshIds),
    insights.length ? h('div', { class: 'r-note' }, h('hr'), insights.map((x) => h('p', null, `※ ${x.text}`))) : null,
    h('div', { class: 'r-foot' }, s.isCurrent ? '결제 알림을 받으면 자동으로 찍혀요' : `${monthLabel(s.month)} 마감`),
  );
  return { receipt, totalEl };
}

// ---------- 통장과 쓸 수 있는 돈 ----------

function membersSection(s, ctx) {
  if (!s.members?.length) return '';
  return h(
    'section',
    { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, '사람별 지출'), h('span', { class: 'sub' }, '카드에 정한 쓰는 사람 기준')),
    h(
      'div',
      { class: 'panel' },
      s.members.map((m) =>
        h(
          'button',
          { class: 'item-row', type: 'button', style: { gridTemplateColumns: '1fr auto auto' }, onclick: () => ctx.navigate(`member?name=${encodeURIComponent(m.name)}`) },
          h('span', null,
            h('span', { class: 'title', style: { display: 'block' } }, m.name),
            h('span', { class: 'sub', style: { display: 'block' } },
              [`${m.count}건`, ...m.fx.map((f) => `${f.currency} ${Number(f.amount).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} 포함`)].join(', '))),
          h('span', { class: 'amount', style: { fontWeight: '700' } }, won(m.total)),
          h('span', { class: 'muted', 'aria-hidden': 'true', style: { display: 'flex', width: '18px', height: '18px' } }, icon('right')),
        ),
      ),
    ),
  );
}

function moneySection(s) {
  const head = h('div', { class: 'section-head' }, h('h2', null, '통장'), h('a', { class: 'more', href: '#cards' }, '통장 관리'));
  if (!s.accounts.length) {
    return h(
      'section',
      { class: 'section' },
      head,
      h('div', { class: 'panel' }, h('div', { class: 'empty' }, h('strong', null, '아직 등록된 통장이 없어요'), '은행 입출금 알림이 오면 함께 온 잔액으로 통장이 자동으로 생겨요. 카드·고정 메뉴에서 직접 추가해도 돼요.')),
    );
  }
  const m = s.money;
  const line = (k, v, opts = {}) =>
    h('div', { class: 'item-row', style: { gridTemplateColumns: '1fr auto', padding: '10px 0' } }, h('span', { class: opts.muted ? 'muted' : '' }, k), h('span', { class: 'amount', style: { fontWeight: opts.bold ? '700' : '500', color: opts.color || null } }, v));
  const until = `~${shortDate(m.horizon)}`;
  return h(
    'section',
    { class: 'section' },
    head,
    h(
      'div',
      { class: 'panel' },
      s.accounts.map((a) =>
        h(
          'div',
          { class: 'item-row', style: { gridTemplateColumns: '1fr auto', opacity: a.include ? '1' : '0.5' } },
          h('div', null, h('div', { class: 'title' }, a.name), h('div', { class: 'sub' }, [a.balanceAt ? `${a.balanceAt.slice(5, 10).replace('-', '/')} ${a.balanceAt.slice(11)} 기준` : '', accountKrwNote(a)].filter(Boolean).join(', '))),
          h('div', { class: 'amount', style: { fontWeight: '700' } }, accountBalance(a)),
        ),
      ),
      line('잔고 합계', won(m.balanceTotal), { bold: true }),
      line(`카드 결제 예정 (${until})`, `−${num(m.cardDueTotal)}원`, { muted: true }),
      line(`고정지출 예정 (${until})`, `−${num(m.fixedDueTotal)}원`, { muted: true }),
      line('실제로 쓸 수 있는 돈', won(m.available), { bold: true, color: m.available < 0 ? 'var(--seal-ink)' : null }),
      line(`하루에 (${m.daysLeft}일)`, won(m.perDay), { bold: true }),
    ),
  );
}

// ---------- 카드 결제 예정 ----------

function cardTile(c, onOpen) {
  const color = c.color || '#4b5563';
  const tone = readableOn(color);
  const isCredit = c.kind === 'credit' && c.next;
  const amount = isCredit ? c.next.amount : c.monthUsage;
  const tile = h(
    'button',
    {
      type: 'button',
      class: `ccard${tone === 'light' ? ' light' : ''}${c.kind === 'debit' ? ' debit' : ''}`,
      style: { '--c': color },
      onclick: () => onOpen(c),
      'aria-label': `${c.name} ${isCredit ? `${c.next.payDate} 결제 예정 ${won(amount)}` : `이번 달 사용 ${won(amount)}`}`,
    },
    h('span', { class: 'chip' }),
    isCredit ? h('span', { class: 'dday' }, c.next.dday === 0 ? '오늘 결제' : `D-${c.next.dday}`) : h('span', { class: 'dday' }, '체크'),
    h('span', { class: 'nm' }, h('span', null, c.name), c.last4 ? h('span', null, `•• ${c.last4}`) : null),
    h('span', { class: 'amt amount' }, won(amount)),
    h(
      'span',
      { class: 'meta' },
      isCredit ? h('span', null, `${shortDate(c.next.payDate)} 결제`) : h('span', null, '이번 달 사용'),
      isCredit ? h('span', null, c.next.closed ? '금액 확정' : '이용 중') : null,
    ),
  );
  // 마우스로 가리키면 카드가 살짝 기울어집니다
  tile.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || reducedMotion()) return;
    const r = tile.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    tile.style.setProperty('transform', `rotateY(${x * 10}deg) rotateX(${-y * 10}deg) translateY(-2px)`);
  });
  tile.addEventListener('pointerleave', () => tile.style.removeProperty('transform'));
  return tile;
}

function openCardDetail(c, ctx) {
  sheet(c.name, (close) => {
    const rows = [];
    if (c.kind === 'credit' && c.next) {
      const bill = (label, b) =>
        h(
          'div',
          { class: 'item-row', style: { gridTemplateColumns: '1fr auto' } },
          h('div', null, h('div', { class: 'title' }, `${label} (${dateLabel(b.payDate)})`), h('div', { class: 'sub' }, `이용기간 ${shortDate(b.periodStart)} ~ ${shortDate(b.periodEnd)} ${b.closed ? '(확정)' : '(이용 중)'}`)),
          h('div', { class: 'amount', style: { fontWeight: '700' } }, won(b.amount)),
        );
      rows.push(bill('다음 결제', c.next), bill('그다음 결제', c.following));
    }
    rows.push(
      h('div', { class: 'item-row', style: { gridTemplateColumns: '1fr auto' } }, h('div', { class: 'title' }, '이번 달 이용'), h('div', { class: 'amount' }, won(c.monthUsage))),
      h(
        'div',
        { class: 'item-row', style: { gridTemplateColumns: '1fr auto' } },
        h('div', null, h('div', { class: 'title' }, '지난달 이용'), c.monthlyTarget ? h('div', { class: 'sub' }, c.lastMonthUsage >= c.monthlyTarget ? '전월 실적을 채웠어요' : `실적까지 ${won(c.monthlyTarget - c.lastMonthUsage)} 남았어요`) : null),
        h('div', { class: 'amount' }, won(c.lastMonthUsage)),
      ),
    );
    return h(
      'div',
      null,
      h('div', { class: 'panel', style: { boxShadow: 'none', padding: '0' } }, rows),
      h('p', { class: 'small muted' }, '할부는 수수료를 빼고 원금만 나눠 계산해요.'),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { close(); ctx.navigate(`list?card=${c.id}`); } }, '사용 내역'),
        h('button', { class: 'btn', type: 'button', onclick: () => { close(); ctx.navigate('cards'); } }, '결제일 설정'),
      ),
    );
  });
}

function cardsSection(s, ctx) {
  const items = s.cards.items;
  const head = h(
    'div',
    { class: 'section-head' },
    h('h2', null, '카드 결제 예정'),
    h('a', { class: 'more', href: '#cards' }, '카드 관리'),
  );
  if (!items.length) {
    return h(
      'section',
      { class: 'section' },
      head,
      h('div', { class: 'panel' }, h('div', { class: 'empty' }, h('strong', null, '아직 등록된 카드가 없어요'), '카드 결제 알림이 처음 들어오면 카드가 자동으로 추가돼요. 결제일만 맞춰 주세요.')),
    );
  }
  const sorted = [...items].sort((a, b) => (a.next?.dday ?? 999) - (b.next?.dday ?? 999));
  const totalEl = h('span', { class: 'big amount' }, won(s.cards.nextTotal));
  return h(
    'section',
    { class: 'section' },
    head,
    h('div', { class: 'card-total' }, h('span', { class: 'muted small' }, '다가오는 결제일 합계'), totalEl),
    h('div', { class: 'cards-rail' }, sorted.map((c) => cardTile(c, (card) => openCardDetail(card, ctx)))),
  );
}

// ---------- 늘어난 소비 ----------

function increasesSection(s, animateMarks) {
  const head = h(
    'div',
    { class: 'section-head' },
    h('h2', null, '늘어난 소비'),
    h('span', { class: 'sub' }, s.isCurrent ? `지난달 ${s.prev.comparableDay}일까지와 비교` : '지난달과 비교'),
    h('a', { class: 'more', href: '#analysis' }, '전체 분석'),
  );
  if (!s.increases.length) {
    return h('section', { class: 'section' }, head, h('div', { class: 'panel' }, h('div', { class: 'empty' }, h('strong', null, '지난달보다 늘어난 항목이 없어요'), '이대로만 가면 돼요.')));
  }
  const max = Math.max(...s.increases.map((c) => Math.max(c.amount, c.prevAmount)));
  const marks = [];
  const bars = [];
  const rows = s.increases.map((c) => {
    const mark = h('span', { class: `mark${animateMarks ? ' animate' : ''}` }, signedWon(c.delta));
    marks.push(mark);
    const prevBar = h('i', { class: 'prev', style: { width: `${(c.prevAmount / max) * 100}%` } });
    const curBar = h('i', { class: 'cur', style: { width: `${(c.amount / max) * 100}%` } });
    bars.push(prevBar, curBar);
    return h(
      'div',
      { class: 'inc-row' },
      h('div', { class: 'emoji-dot', 'aria-hidden': 'true' }, c.emoji),
      h(
        'div',
        null,
        h('div', { class: 'name' }, c.name),
        h('div', { class: 'vs' }, `${num(c.prevAmount)} → ${num(c.amount)}원`),
        h('div', { class: 'pair-bars', 'aria-hidden': 'true' }, prevBar, curBar),
      ),
      h('div', { class: 'delta amount' }, mark, c.deltaPct !== null ? h('div', { class: 'small muted', style: { fontWeight: '500' } }, `${c.deltaPct > 0 ? '+' : ''}${c.deltaPct}%`) : h('div', { class: 'small muted', style: { fontWeight: '500' } }, '새로 생김')),
    );
  });
  const panel = h('div', { class: 'panel' }, rows);
  if (animateMarks) {
    onVisible(panel, () => {
      bars.forEach((b, i) => animate(b, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 650, delay: i * 45 }));
      marks.forEach((m, i) => setTimeout(() => m.classList.add('on'), 350 + i * 140));
    });
  }
  return h('section', { class: 'section' }, head, panel);
}

// ---------- 고정지출 ----------

function fixedSection(s, ctx, animateStamps) {
  const f = s.fixed;
  const head = h(
    'div',
    { class: 'section-head' },
    h('h2', null, '고정지출'),
    f.items.length ? h('span', { class: 'sub' }, `${won(f.paid)} / ${won(f.total)}`) : null,
    h('a', { class: 'more', href: '#cards' }, '관리'),
  );
  const stamps = [];
  const rows = f.items.map((it) => {
    let right;
    if (it.status === 'paid') {
      const st = h('div', { class: 'stamp', 'aria-label': '납부 완료' }, '납부');
      stamps.push(st);
      right = h('div', { class: 'right' }, h('span', { class: 'amount' }, num(it.paidAmount)), st);
    } else {
      const tag =
        it.status === 'late' ? h('span', { class: 'tag late' }, '날짜 지남')
        : it.status === 'missed' ? h('span', { class: 'tag' }, '기록 없음')
        : it.status === 'due' ? h('span', { class: 'tag due' }, it.dday === 0 ? '오늘' : `D-${it.dday}`)
        : h('span', { class: 'tag' }, `D-${it.dday}`);
      right = h('div', { class: 'right' }, h('span', { class: 'amount muted' }, num(it.amount)), tag);
    }
    return h(
      'div',
      { class: 'fx-row' },
      h('div', { class: 'fx-day' }, h('b', null, it.day), h('span', null, '일')),
      h('div', null, h('div', { class: 'name' }, `${it.emoji} ${it.name}`), h('div', { class: 'small muted' }, it.type === 'income' ? '고정수입' : it.category)),
      right,
    );
  });
  const suggestions = f.candidates.slice(0, 2).map((c) =>
    h(
      'div',
      { class: 'suggest' },
      h('div', null, h('div', { style: { fontWeight: '600' } }, `${c.merchant} ${won(c.amount)}`), h('div', { class: 'small muted' }, `최근 ${c.months}달 동안 매달 ${c.day}일쯤 결제됐어요`)),
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try {
              await api('/api/fixed', { method: 'POST', body: { name: c.merchant, amount: c.amount, day: c.day, category: c.category, match_keyword: c.merchant } });
              toast(`${c.merchant}을(를) 고정지출로 등록했어요`);
              ctx.refresh();
            } catch (ex) {
              toast(ex.message);
              e.currentTarget.disabled = false;
            }
          },
        },
        '고정지출로 등록',
      ),
    ),
  );
  const panel = rows.length
    ? h('div', { class: 'panel' }, rows)
    : h('div', { class: 'panel' }, h('div', { class: 'empty' }, h('strong', null, '등록된 고정지출이 없어요'), '월세·통신비·구독처럼 매달 나가는 돈을 등록하면 납부 여부를 도장으로 보여 줘요.'));
  if (animateStamps && stamps.length) {
    stamps.forEach((st) => (st.style.opacity = '0'));
    onVisible(panel, () =>
      stamps.forEach((st, i) =>
        setTimeout(() => {
          st.style.removeProperty('opacity');
          st.classList.add('slam');
          st.closest('.fx-row')?.classList.add('thump');
        }, 200 + i * 180),
      ),
    );
  }
  return h('section', { class: 'section' }, head, panel, suggestions);
}

// ---------- 화면 ----------

export async function renderHome(root, ctx) {
  setTitle('');
  let summary = await api(`/api/summary?month=${state.month}`);
  const first = !state.printed;
  state.printed = true;

  const topbar = h('div', { class: 'topbar' }, monthSwitcher(() => reload(true)), h('div', { class: 'spacer' }), inboxButton(summary.inboxPending, ctx.navigate));
  const printer = h('div', { class: `printer${first ? ' busy' : ''}` }, h('span', { class: 'led' }));
  const slip = h('div', { class: 'receipt-wrap' });
  const stage = h('div', { class: 'receipt-stage' }, slip);
  const below = h('div');
  root.append(topbar, h('h1', { class: 'sr-only' }, '홈'), printer, stage, below);

  let totalEl;
  function paint(s, { fromTotal = 0, freshIds, animateSections = false } = {}) {
    const r = buildReceipt(s, ctx, { fromTotal, freshIds });
    totalEl = r.totalEl;
    slip.replaceChildren(r.receipt);
    state.memberNames = s.memberNames ?? [];
    below.replaceChildren(membersSection(s, ctx), moneySection(s), cardsSection(s, ctx), increasesSection(s, animateSections), fixedSection(s, ctx, animateSections));
    topbar.lastChild.replaceWith(inboxButton(s.inboxPending, ctx.navigate));
  }

  async function feed(duration, steps) {
    printer.classList.add('busy');
    await animate(slip, steps, { duration, easing: 'linear' }).finished;
    printer.classList.remove('busy');
  }

  if (first && !reducedMotion()) {
    paint(summary, { animateSections: true });
    const meter = slip.querySelector('.meter-fill');
    if (meter) meter.style.setProperty('width', '0%');
    // 한 번의 연출: 영수증이 줄 단위로 밀려 나오고 → 합계가 올라가고 → 예산 막대가 찹니다
    feed(1400, [
      { transform: 'translateY(-100%)', offset: 0 },
      { transform: 'translateY(-80%)', offset: 0.18 },
      { transform: 'translateY(-79%)', offset: 0.26 },
      { transform: 'translateY(-48%)', offset: 0.5 },
      { transform: 'translateY(-47%)', offset: 0.58 },
      { transform: 'translateY(-12%)', offset: 0.86 },
      { transform: 'translateY(0)', offset: 1 },
    ]);
    setTimeout(() => countUp(totalEl, summary.totals.expense, { duration: 1100 }), 450);
    setTimeout(() => meter?.style.setProperty('width', `${Math.min(100, (summary.budget?.pct ?? 0) * 100)}%`), 1300);
    meter?.style.setProperty('transition', 'width 0.9s cubic-bezier(0.22, 1, 0.36, 1)');
  } else {
    paint(summary);
    totalEl.textContent = num(summary.totals.expense);
  }

  async function reload(monthChanged, freshIds) {
    const prevTotal = summary.totals.expense;
    try {
      summary = await api(`/api/summary?month=${state.month}`);
    } catch (e) {
      toast(e.message);
      return;
    }
    paint(summary, { fromTotal: monthChanged ? 0 : prevTotal, freshIds });
    if (monthChanged) {
      feed(420, [{ transform: 'translateY(-26%)' }, { transform: 'translateY(0)' }]);
    } else if (freshIds?.size) {
      // 새로 찍힌 줄이 위에서 밀려 나오도록
      for (const id of freshIds) {
        const li = slip.querySelector(`li[data-id="${id}"]`);
        if (li) animate(li, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 500 });
      }
      feed(500, [{ transform: 'translateY(-18px)' }, { transform: 'translateY(0)' }]);
    }
    countUp(totalEl, summary.totals.expense, { from: monthChanged ? 0 : prevTotal, duration: 800 });
  }

  const onNew = (e) => {
    if (state.month !== currentMonth()) return;
    reload(false, new Set(e.detail.map((t) => t.id)));
  };
  window.addEventListener('tx:new', onNew);
  return () => window.removeEventListener('tx:new', onNew);
}
