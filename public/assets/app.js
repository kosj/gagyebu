// 앱 진입점: 로그인 확인 → 화면 뼈대 → 해시 라우팅 → 새 결제 감지

import { api, h, icon, num, toast, vibrate, reducedMotion } from './lib.js';
import { state, loadCards } from './store.js';
import { renderLogin } from './views/login.js';
import { renderHome } from './views/home.js';
import { renderAnalysis } from './views/analysis.js';
import { renderList } from './views/list.js';
import { renderCards } from './views/cards.js';
import { renderSettings } from './views/settings.js';
import { renderInbox } from './views/inbox.js';
import { renderMember } from './views/member.js';
import { openTxSheet } from './views/tx-sheet.js';

const ROUTES = {
  '': { view: renderHome, nav: '' },
  analysis: { view: renderAnalysis, nav: 'analysis' },
  list: { view: renderList, nav: 'list' },
  cards: { view: renderCards, nav: 'cards' },
  config: { view: renderSettings, nav: 'config' },
  settings: { view: renderSettings, nav: 'config' },
  inbox: { view: renderInbox, nav: 'list' },
  member: { view: renderMember, nav: '' },
};

const NAV = [
  ['', '홈', 'home'],
  ['analysis', '분석', 'chart'],
  ['list', '내역', 'list'],
  ['cards', '카드·고정', 'card'],
  ['config', '설정', 'gear'],
];

let main;
let navLinks = [];
let fab;
let cleanup = null;
let pollTimer = null;

function navigate(path) {
  location.hash = path ? `#${path}` : '#home';
}

function refresh() {
  render(false);
}

const ctx = {
  state,
  navigate,
  refresh,
  openTx: (tx, preset) =>
    openTxSheet(tx, preset, {
      onSaved: () => {
        loadCards().catch(() => {});
        refresh();
      },
    }),
};

function currentRoute() {
  const path = location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES[path] ? path : '';  // #home, 빈 해시 → 홈
}

async function render(withTransition = true) {
  const path = currentRoute();
  const route = ROUTES[path];
  navLinks.forEach(([key, a]) => (key === route.nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  fab.hidden = !['', 'list'].includes(path);
  const swap = async () => {
    cleanup?.();
    cleanup = null;
    main.replaceChildren();
    try {
      cleanup = (await route.view(main, ctx)) || null;
    } catch (e) {
      if (e?.status === 401) return;
      main.replaceChildren(
        h('div', { class: 'empty' }, h('strong', null, '화면을 불러오지 못했어요'), e?.message || '', h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn small', onclick: () => render(false) }, '다시 시도'))),
      );
    }
  };
  if (withTransition && document.startViewTransition && !reducedMotion()) {
    document.startViewTransition(swap);
  } else {
    await swap();
  }
}

function buildShell() {
  document.body.replaceChildren();
  main = h('main', { id: 'view', class: 'app', tabindex: '-1' });
  const inner = h('div', { class: 'nav-inner' });
  navLinks = NAV.map(([key, label, ic]) => {
    const a = h('a', { href: key ? `#${key}` : '#home' }, icon(ic), h('span', null, label));
    inner.append(a);
    return [key, a];
  });
  fab = h('button', { class: 'fab', type: 'button', 'aria-label': '직접 기록하기', onclick: () => ctx.openTx(null) }, icon('plus'));
  document.body.append(main, h('nav', { class: 'nav', 'aria-label': '메뉴' }, inner), fab);
}

// 새 결제 알림이 들어오면 위에 알려 주고 화면에 반영합니다.
async function poll() {
  if (document.visibilityState !== 'visible') return;
  try {
    const res = await api(`/api/updates?after=${state.lastId}`);
    if (state.lastId === 0) {
      state.lastId = res.lastId;
      return;
    }
    const fresh = res.items.filter((t) => t.origin === 'notification');
    state.lastId = res.lastId;
    if (!fresh.length) return;
    const t = fresh[fresh.length - 1];
    vibrate(15);
    toast([
      h('span', null, t.type === 'income' ? '입금' : t.canceled ? '취소' : '결제'),
      h('span', null, t.merchant || t.category),
      h('span', { class: 'amt' }, `${num(t.amount)}원`),
    ]);
    window.dispatchEvent(new CustomEvent('tx:new', { detail: fresh }));
  } catch {
    /* 네트워크가 잠깐 끊겨도 다음 주기에 다시 봅니다 */
  }
}

async function start() {
  buildShell();
  state.meta = await api('/api/meta');
  await loadCards().catch(() => {});
  window.addEventListener('hashchange', () => render(true));
  // 홈(영수증)과 내역은 스스로 새 줄을 찍고, 분석 화면은 다시 그립니다.
  window.addEventListener('tx:new', () => {
    if (currentRoute() === 'analysis') refresh();
  });
  await render(false);
  await poll();
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') poll();
  });
}

window.addEventListener('auth:lost', () => {
  clearInterval(pollTimer);
  renderLogin(document.body, start);
});

async function boot() {
  try {
    const me = await api('/api/auth/me');
    if (me.authenticated) await start();
    else renderLogin(document.body, start, me.configured);
  } catch (e) {
    document.body.replaceChildren(h('div', { class: 'empty' }, h('strong', null, '서버에 연결하지 못했어요'), e.message));
  }
}

boot();
