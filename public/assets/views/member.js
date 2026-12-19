// 쓰는 사람별 지출 (예: 딸의 일본 생활비)

import { api, countUp, dateLabel, growBars, h, icon, num, setTitle, won } from '../lib.js';
import { state } from '../store.js';
import { groupBars } from '../charts.js';
import { monthSwitcher } from './home.js';
import { txRow } from './list.js';

function nameParam() {
  const q = location.hash.split('?')[1] ?? '';
  return new URLSearchParams(q).get('name') ?? '';
}

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const CUR_LABEL = { JPY: '엔화', USD: '달러', EUR: '유로', CNY: '위안화' };

function fxText(f) {
  return `${f.currency} ${Number(f.amount).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}`;
}

function runwayText(days) {
  if (days === null) return '최근 이 통장에서 나간 돈이 없어요';
  if (days >= 60) {
    const until = new Date(Date.now() + 9 * 3600e3 + days * 86_400_000);
    return `이 속도면 약 ${Math.round(days / 30)}개월 (${until.getUTCFullYear()}년 ${until.getUTCMonth() + 1}월쯤까지)`;
  }
  return `이 속도면 약 ${days}일 남았어요`;
}

function section(title, sub, ...content) {
  return h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title), sub ? h('span', { class: 'sub' }, sub) : null), ...content);
}

function hero(d) {
  const total = h('div', { class: 'amount', style: { fontSize: 'var(--step-4)', fontWeight: '700', lineHeight: '1.1', letterSpacing: '-0.02em' } }, '0');
  requestAnimationFrame(() => countUp(total, d.total, { format: (v) => `${num(v)}원` }));
  const day = Number(new Date(Date.now() + 9 * 3600e3).toISOString().slice(8, 10));
  const label = `${Number(d.month.slice(5))}월 ${d.name} 지출${d.isCurrent ? ` (${day}일째)` : ''}`;
  let compare = null;
  if (d.prevTotal > 0 || d.total > 0) {
    const up = d.delta > 0;
    compare = h(
      'div',
      { class: 'small', style: { marginTop: '6px', color: d.delta === 0 ? 'var(--ink-3)' : up ? 'var(--seal-ink)' : 'var(--income)' } },
      d.delta === 0 ? `${d.isCurrent ? '지난달 이맘때' : '지난달'}와 같아요` : `${d.isCurrent ? '지난달 이맘때' : '지난달'}보다 ${up ? '▲' : '▼'} ${num(Math.abs(d.delta))}원`,
    );
  }
  const split = [];
  for (const f of d.fx) split.push(h('div', { class: 'row', style: { alignItems: 'baseline' } }, h('span', { class: 'small muted' }, `${CUR_LABEL[f.currency] ?? f.currency} 결제 ${f.count}건`), h('span', { class: 'amount', style: { textAlign: 'right' } }, h('b', null, fxText(f)), h('span', { class: 'small muted' }, `  ${num(f.krw)}원`))));
  if (d.fx.length && d.krwOnly) split.push(h('div', { class: 'row', style: { alignItems: 'baseline' } }, h('span', { class: 'small muted' }, '원화 결제'), h('span', { class: 'amount', style: { textAlign: 'right' } }, h('b', null, `${num(d.krwOnly)}원`))));
  return h(
    'div',
    { class: 'panel pad', style: { marginBottom: '18px' } },
    h('div', { class: 'small muted' }, label),
    total,
    compare,
    split.length ? h('div', { style: { borderTop: '1px dashed var(--line)', marginTop: '14px', paddingTop: '10px', display: 'grid', gap: '6px' } }, split) : null,
  );
}

function walletPanel(w) {
  const foreign = w.currency !== 'KRW';
  const bal = foreign ? `${w.currency} ${num(w.balance)}` : `${num(w.balance)}원`;
  return h(
    'div',
    { class: 'panel pad', style: { marginBottom: '10px' } },
    h('div', { class: 'row', style: { alignItems: 'baseline' } },
      h('div', null, h('div', { style: { fontWeight: '700' } }, w.name), h('div', { class: 'small muted' }, w.balanceAt ? `${w.balanceAt.slice(5, 10).replace('-', '/')} ${w.balanceAt.slice(11)} 기준` : '')),
      h('div', { style: { textAlign: 'right' } },
        h('div', { class: 'amount', style: { fontSize: 'var(--step-1)', fontWeight: '700' } }, bal),
        foreign && w.krw !== null ? h('div', { class: 'small muted amount' }, `약 ${num(Math.round(w.krw / 1000) * 1000)}원`) : null)),
    h('p', { style: { margin: '12px 0 0' } }, runwayText(w.runwayDays)),
    w.perDay > 0
      ? h('p', { class: 'small muted', style: { margin: '4px 0 0' } },
          `최근 ${w.basisDays}일 동안 하루 평균 ${foreign ? `${w.currency} ${num(Math.round(w.perDay))}` : `${num(Math.round(w.perDay))}원`}, 한 달이면 ${foreign ? `${w.currency} ${num(w.perMonth)}` : `${num(w.perMonth)}원`}꼴이에요.${w.basisDays < 30 ? ' 기록이 쌓일수록 정확해져요.' : ''}`)
      : null,
  );
}

function categoryList(d, ctx) {
  if (!d.categories.length) return h('div', { class: 'panel' }, h('div', { class: 'empty' }, '이 달에는 지출 기록이 없어요.'));
  const max = d.categories[0].amount;
  const fills = [];
  const rows = d.categories.map((c) => {
    const fill = h('span', { class: 'fill', style: { width: `${(c.amount / max) * 100}%` } });
    fills.push(fill);
    return h(
      'div',
      { class: 'catbar' },
      h('span', { class: 'em', 'aria-hidden': 'true' }, c.emoji),
      h('span', { class: 'nm' }, c.name, h('small', null, `${Math.round(c.share * 100)}%  ${c.count}건`)),
      h('span', { class: 'val amount' }, num(c.amount)),
      h('span', { class: 'track', 'aria-hidden': 'true' }, fill),
    );
  });
  requestAnimationFrame(() => growBars(fills, { stagger: 35 }));
  void ctx;
  return h('div', { class: 'panel' }, rows);
}

function itemList(d, ctx) {
  if (!d.items.length) return h('div', { class: 'panel' }, h('div', { class: 'empty' }, '이 달 기록이 없어요.'));
  const byDate = new Map();
  for (const t of d.items) byDate.set(t.date, [...(byDate.get(t.date) ?? []), t]);
  return h(
    'div',
    null,
    [...byDate.entries()].map(([date, list]) => {
      const spent = list.filter((t) => t.type === 'expense' && !t.canceled && !t.excluded).reduce((x, t) => x + t.amount, 0);
      return h(
        'div',
        { style: { marginBottom: '12px' } },
        h('div', { class: 'day-head' }, h('b', null, dateLabel(date)), spent ? h('span', { class: 'amount' }, `−${num(spent)}`) : null),
        h('div', { class: 'panel' }, list.map((t) => txRow(t, ctx))),
      );
    }),
  );
}

function emptyGuide(name, ctx) {
  return h(
    'div',
    { class: 'panel pad' },
    h('p', { style: { marginTop: '0' } }, name ? `아직 '${name}'(으)로 정한 카드나 기록이 없어요.` : '아직 쓰는 사람을 정한 카드가 없어요.'),
    h('p', { class: 'small muted' }, '카드·통장·고정지출 화면에서 카드를 누르고 "쓰는 사람"에 이름을 적으면, 그 카드 결제가 여기로 모여요. 기록 하나만 바꾸려면 기록을 눌러 "누구 지출"을 고르세요.'),
    h('button', { class: 'btn small', type: 'button', onclick: () => ctx.navigate('cards') }, '카드 설정하러 가기'),
  );
}

export async function renderMember(root, ctx) {
  const name = nameParam();
  setTitle(name ? `${name} 지출` : '사람별 지출');
  const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': '홈으로', onclick: () => ctx.navigate('') }, icon('left'));
  const body = h('div');
  root.append(
    h('div', { class: 'topbar' }, back, h('h1', null, name ? `${name} 지출` : '사람별 지출')),
    h('div', { style: { display: 'flex', justifyContent: 'center', margin: '-4px 0 12px' } }, monthSwitcher(() => load())),
    body,
  );

  async function load() {
    if (!name) {
      const m = await api(`/api/members?month=${state.month}`);
      state.memberNames = m.names;
      if (m.names.length) return ctx.navigate(`member?name=${encodeURIComponent(m.names[0])}`);
      return body.replaceChildren(emptyGuide('', ctx));
    }
    const d = await api(`/api/member?name=${encodeURIComponent(name)}&month=${state.month}`);
    state.memberNames = d.names;
    const chips =
      d.names.length > 1
        ? h('div', { class: 'chips', role: 'group', 'aria-label': '사람', style: { marginBottom: '12px' } },
            d.names.map((n) =>
              h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(n === name), onclick: () => ctx.navigate(`member?name=${encodeURIComponent(n)}`) }, n)))
        : null;
    if (!d.count && !d.items.length && !d.wallets.length && !d.months.some((m) => m.total)) {
      return body.replaceChildren(chips ?? '', emptyGuide(name, ctx));
    }
    const ink = css('--ink');
    const chart = groupBars({
      labels: d.months.map((m) => `${Number(m.month.slice(5))}월`),
      series: [{ name: `${name} 지출`, color: ink, values: d.months.map((m) => m.total) }],
      ariaLabel: `${name} 최근 6개월 지출`,
    });
    const monthsWithFx = d.months.filter((m) => m.fx.length);
    body.replaceChildren(
      chips ?? '',
      hero(d),
      d.wallets.length ? section('통장', '잔액과 쓰는 속도', ...d.wallets.map(walletPanel)) : '',
      section('최근 6개월', '원화 기준', h('div', { class: 'panel pad' }, chart,
        monthsWithFx.length
          ? h('p', { class: 'small muted', style: { margin: '8px 0 0' } }, monthsWithFx.map((m) => `${Number(m.month.slice(5))}월 ${m.fx.map(fxText).join(', ')}`).join('  /  '))
          : null)),
      section('어디에 썼나', `${d.count}건`, categoryList(d, ctx)),
      d.payments.length
        ? section('결제 수단', null, h('div', { class: 'panel' }, d.payments.map((p) =>
            h('div', { class: 'item-row', style: { gridTemplateColumns: '1fr auto' } }, h('div', { class: 'title' }, p.label), h('div', { class: 'amount', style: { fontWeight: '700' } }, won(p.amount))))))
        : '',
      section('기록', '눌러서 고치거나 다른 사람으로 바꿀 수 있어요', itemList(d, ctx)),
    );
  }
  await load();
}
