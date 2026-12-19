// 공용 도우미: DOM 만들기, 숫자/날짜 표기, API, 애니메이션, 시트, 토스트

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'path', 'g', 'line', 'rect', 'circle', 'text', 'polyline', 'polygon', 'defs', 'linearGradient', 'stop', 'clipPath', 'tspan']);

/** h('div', { class: 'x', onclick }, child1, child2) */
export function h(tag, props, ...children) {
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.setAttribute('class', v);
      else if (k === 'style' && typeof v === 'object') {
        for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk.startsWith('--') ? sk : sk.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), sv);
      } else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'ref' && typeof v === 'function') v(el);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function icon(name) {
  const paths = {
    home: 'M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-5.5h-5V21H5a1 1 0 0 1-1-1z',
    chart: 'M5 20V10M10 20V4M15 20v-7M20 20V8',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    card: 'M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5zM3 10h18M7 15h4',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.4 7.4 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.4 7.4 0 0 0 2.6-1.5l2.4 1 2-3.4z',
    plus: 'M12 5v14M5 12h14',
    left: 'M15 6l-6 6 6 6',
    right: 'M9 6l6 6-6 6',
    bell: 'M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
    close: 'M6 6l12 12M18 6 6 18',
    copy: 'M9 9h10v11H9zM5 15V4h10',
  };
  return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('path', { d: paths[name] }));
}

// ---------- 표기 ----------

export const won = (n) => `${Math.round(n || 0).toLocaleString('ko-KR')}원`;
export const num = (n) => Math.round(n || 0).toLocaleString('ko-KR');
export function signedWon(n) {
  if (!n) return '0원';
  return `${n > 0 ? '+' : '−'}${num(Math.abs(n))}원`;
}
const WD = ['일', '월', '화', '수', '목', '금', '토'];
export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export const weekday = (s) => WD[parseYmd(s).getUTCDay()];
export function dateLabel(s) {
  const [, m, d] = s.split('-').map(Number);
  return `${m}월 ${d}일 ${weekday(s)}요일`;
}
export function shortDate(s) {
  const [, m, d] = s.split('-').map(Number);
  return `${m}/${d}`;
}
export function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return `${y}년 ${m}월`;
}
export function shiftMonth(key, n) {
  const [y, m] = key.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}
export function kstToday() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
export function kstNowTime() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(11, 16);
}
export const currentMonth = () => kstToday().slice(0, 7);

export function readableOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.62 ? 'light' : 'dark';
}

// ---------- API ----------

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* 본문 없음 */
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new CustomEvent('auth:lost'));
    throw new ApiError(res.status, data?.error || '요청을 처리하지 못했어요.');
  }
  return data;
}

// ---------- 모션 ----------

export function countUp(el, to, { from = 0, duration = 900, format = num } = {}) {
  if (reducedMotion() || from === to) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / duration);
    const e = 1 - Math.pow(1 - p, 4);
    el.textContent = format(Math.round(from + (to - from) * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function animate(el, keyframes, options) {
  if (reducedMotion() || !el.animate) return { finished: Promise.resolve() };
  return el.animate(keyframes, { fill: 'both', easing: 'cubic-bezier(0.22, 1, 0.36, 1)', ...options });
}

/** 막대가 왼쪽에서 자라나는 효과 */
export function growBars(els, { delay = 0, stagger = 40, duration = 600 } = {}) {
  els.forEach((el, i) => animate(el, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration, delay: delay + i * stagger }));
}

/** 처음 화면에 보일 때 한 번만 실행 */
export function onVisible(el, fn, threshold = 0.35) {
  if (!('IntersectionObserver' in window)) return fn();
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        io.disconnect();
        fn();
      }
    }
  }, { threshold });
  io.observe(el);
}

export function vibrate(ms = 12) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* 지원 안 함 */
  }
}

// ---------- 토스트 ----------

export function toast(content, { duration = 2600 } = {}) {
  let zone = document.querySelector('.toast-zone');
  if (!zone) {
    zone = h('div', { class: 'toast-zone', role: 'status', 'aria-live': 'polite' });
    document.body.append(zone);
  }
  const el = h('div', { class: 'toast' }, content);
  zone.append(el);
  animate(el, [{ opacity: 0, transform: 'translateY(-16px) scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 320 });
  setTimeout(async () => {
    await animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-10px)' }], { duration: 220 }).finished;
    el.remove();
  }, duration);
}

// ---------- 시트 ----------

let openSheets = 0;

export function sheet(title, build, { onClose } = {}) {
  const scrim = h('div', { class: 'scrim' });
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
  const prevFocus = document.activeElement;
  let closed = false;

  const close = async (result) => {
    if (closed) return;
    closed = true;
    openSheets -= 1;
    document.removeEventListener('keydown', onKey);
    const desktop = window.matchMedia('(min-width: 960px)').matches;
    await Promise.all([
      animate(panel, desktop ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: 'translateY(0)' }, { transform: 'translateY(100%)' }], { duration: 220, easing: 'ease-in' }).finished,
      animate(scrim, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 }).finished,
    ]);
    scrim.remove();
    panel.remove();
    if (!openSheets) document.body.style.removeProperty('overflow');
    prevFocus?.focus?.();
    onClose?.(result);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  const grab = h('div', { class: 'grab', 'aria-hidden': 'true' });
  panel.append(grab, h('h3', null, title));
  const content = build(close);
  panel.append(content);

  // 손잡이를 아래로 끌어서 닫기
  let startY = null;
  grab.addEventListener('pointerdown', (e) => {
    startY = e.clientY;
    grab.setPointerCapture(e.pointerId);
  });
  grab.addEventListener('pointermove', (e) => {
    if (startY === null) return;
    const dy = Math.max(0, e.clientY - startY);
    panel.style.setProperty('transform', `translateY(${dy}px)`);
  });
  grab.addEventListener('pointerup', (e) => {
    if (startY === null) return;
    const dy = e.clientY - startY;
    startY = null;
    if (dy > 90) close();
    else panel.style.removeProperty('transform');
  });

  scrim.addEventListener('click', () => close());
  document.addEventListener('keydown', onKey);
  document.body.append(scrim, panel);
  document.body.style.setProperty('overflow', 'hidden');
  openSheets += 1;
  setTimeout(() => panel.querySelector('input:not([type=hidden]), select, textarea, button:not(.grab)')?.focus({ preventScroll: true }), 60);
  return close;
}

export function confirmSheet(title, message, { okText = '확인', danger = false } = {}) {
  return new Promise((resolve) => {
    sheet(
      title,
      (close) =>
        h(
          'div',
          null,
          h('p', { class: 'muted' }, message),
          h(
            'div',
            { class: 'actions' },
            h('button', { class: 'btn ghost', type: 'button', onclick: () => close(false) }, '취소'),
            h('button', { class: 'btn', type: 'button', style: danger ? { background: 'var(--seal)', color: '#fff' } : null, onclick: () => close(true) }, okText),
          ),
        ),
      { onClose: (r) => resolve(!!r) },
    );
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했어요');
  } catch {
    toast('복사하지 못했어요. 길게 눌러 직접 복사해 주세요.');
  }
}

export function setTitle(text) {
  document.title = text ? `${text} · 가계부` : '가계부';
}

/** 통장 잔고 표시: 원화는 '1,234원', 외화는 'JPY 710,342' */
export function accountBalance(a) {
  if (!a.currency || a.currency === 'KRW') return won(a.balance);
  return `${a.currency} ${Number(a.balance).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}`;
}

/** 외화 통장의 원화 환산 설명 ('약 5,912,000원'), 원화 통장은 빈 문자열 */
export function accountKrwNote(a) {
  if (!a.currency || a.currency === 'KRW') return '';
  return a.krw !== null && a.krw !== undefined ? `약 ${num(Math.round(a.krw / 1000) * 1000)}원` : '환율 확인 중';
}
