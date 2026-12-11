import { api, dateLabel, h, icon, num, setTitle } from '../lib.js';
import { state, emojiOf, cardName } from '../store.js';
import { inboxButton, monthSwitcher } from './home.js';

const METHOD = { credit: '신용카드', debit: '체크카드', account: '계좌', pay: '간편결제', cash: '현금' };

function params() {
  const q = location.hash.split('?')[1] ?? '';
  return new URLSearchParams(q);
}

export function txRow(t, ctx, fresh = false) {
  const card = t.card_id ? cardName(t.card_id) : null;
  const sub = [t.category, card || METHOD[t.method] || null, t.time].filter(Boolean);
  return h(
    'button',
    {
      type: 'button',
      class: ['tx', t.canceled ? 'canceled' : '', t.excluded ? 'excluded' : '', fresh ? 'fresh' : ''].join(' ').trim(),
      onclick: () => ctx.openTx(t),
    },
    h('span', { class: 'emoji-dot', 'aria-hidden': 'true' }, emojiOf(t.category)),
    h(
      'span',
      { class: 'main' },
      h('span', { class: 'title', style: { display: 'block' } }, t.merchant || t.category),
      h(
        'span',
        { class: 'sub', style: { display: 'flex', gap: '8px' } },
        sub.map((x) => h('span', null, x)),
        t.installment > 1 ? h('span', null, `${t.installment}개월`) : null,
        t.canceled ? h('span', { class: 'tag' }, '취소') : null,
        t.excluded ? h('span', { class: 'tag' }, '분석 제외') : null,
      ),
    ),
    h('span', { class: `amount${t.type === 'income' ? ' income' : ''}` }, `${t.type === 'income' ? '+' : '−'}${num(t.amount)}`),
  );
}

export async function renderList(root, ctx) {
  setTitle('내역');
  const p = params();
  const filter = {
    type: p.get('type') || '',
    category: p.get('category') || '',
    card: p.get('card') || '',
    q: p.get('q') || '',
  };

  const pending = (await api('/api/inbox').catch(() => ({ pending: 0 }))).pending;
  root.append(
    h('div', { class: 'topbar' }, monthSwitcher(() => load()), h('div', { class: 'spacer' }), inboxButton(pending, ctx.navigate)),
    h('h1', { class: 'sr-only' }, '내역'),
  );

  const search = h('input', { type: 'search', placeholder: '가맹점·메모 검색 (모든 달)', value: filter.q, 'aria-label': '검색', enterkeyhint: 'search' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      filter.q = search.value.trim();
      load();
    }, 250);
  });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': '필터' });
  const sumEl = h('div', { class: 'list-sum' });
  const listEl = h('div');
  root.append(h('label', { class: 'search' }, icon('search'), search), chips, sumEl, listEl);

  function drawChips() {
    const chip = (label, active, onclick) => h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': String(active), onclick }, label);
    const items = [
      chip('전체', !filter.type && !filter.category && !filter.card, () => Object.assign(filter, { type: '', category: '', card: '' }) && load()),
      chip('지출', filter.type === 'expense', () => { filter.type = filter.type === 'expense' ? '' : 'expense'; load(); }),
      chip('수입', filter.type === 'income', () => { filter.type = filter.type === 'income' ? '' : 'income'; load(); }),
    ];
    if (filter.category) items.push(chip(`${emojiOf(filter.category)} ${filter.category} ✕`, true, () => { filter.category = ''; load(); }));
    if (filter.card) items.push(chip(`${cardName(Number(filter.card)) ?? '카드'} ✕`, true, () => { filter.card = ''; load(); }));
    for (const c of state.cards) {
      if (String(c.id) !== filter.card) items.push(chip(c.name, false, () => { filter.card = String(c.id); load(); }));
    }
    chips.replaceChildren(...items);
  }

  let firstIds = null;
  async function load() {
    drawChips();
    const qs = new URLSearchParams();
    if (filter.q) qs.set('q', filter.q);
    else qs.set('month', state.month);
    if (filter.type) qs.set('type', filter.type);
    if (filter.category) qs.set('category', filter.category);
    if (filter.card) qs.set('card', filter.card);
    const { items } = await api(`/api/transactions?${qs}`);
    const known = firstIds;
    firstIds = new Set(items.map((t) => t.id));

    const counted = items.filter((t) => !t.canceled && !t.excluded);
    const exp = counted.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amount, 0);
    const inc = counted.filter((t) => t.type === 'income').reduce((a, t) => a + t.amount, 0);
    sumEl.replaceChildren(
      h('span', null, `${items.length}건`),
      h('span', null, '지출 ', h('b', { class: 'amount' }, `${num(exp)}원`)),
      h('span', null, '수입 ', h('b', { class: 'amount', style: { color: 'var(--income)' } }, `${num(inc)}원`)),
    );

    if (!items.length) {
      listEl.replaceChildren(
        h('div', { class: 'empty' }, h('strong', null, filter.q ? `'${filter.q}' 기록이 없어요` : '이 조건의 기록이 없어요'), '아래 + 버튼으로 직접 기록할 수 있어요.'),
      );
      return;
    }
    const groups = new Map();
    for (const t of items) {
      if (!groups.has(t.date)) groups.set(t.date, []);
      groups.get(t.date).push(t);
    }
    listEl.replaceChildren(
      ...[...groups.entries()].map(([date, list]) => {
        const dayExp = list.filter((t) => t.type === 'expense' && !t.canceled && !t.excluded).reduce((a, t) => a + t.amount, 0);
        return h(
          'div',
          null,
          h('div', { class: 'day-head' }, h('b', null, dateLabel(date)), dayExp ? h('span', { class: 'amount' }, `−${num(dayExp)}`) : null),
          h('div', { class: 'panel' }, list.map((t) => txRow(t, ctx, !!known && !known.has(t.id)))),
        );
      }),
    );
  }
  await load();
  const onNew = () => load().catch(() => {});
  window.addEventListener('tx:new', onNew);
  return () => window.removeEventListener('tx:new', onNew);
}
