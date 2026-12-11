// 가벼운 SVG 차트: 누적 선 그래프, 묶음 막대, 시간대 히트맵

import { animate, h, num, reducedMotion } from './lib.js';

export function shortWon(n) {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(n >= 1e9 ? 0 : 1)}억`;
  if (n >= 10_000) return `${Math.round(n / 10_000).toLocaleString('ko-KR')}만`;
  return num(n);
}

function niceMax(v) {
  if (v <= 0) return 10000;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / pow;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * pow;
}

/** 화면 폭에 맞춰 viewBox 너비를 정해 글자가 실제 크기(약 11px)로 보이게 합니다. */
function chartWidth() {
  const vw = window.innerWidth;
  if (vw >= 960) return 420;
  return Math.max(280, Math.min(528, vw - 64));
}

function tooltip(container) {
  const tip = h('div', { class: 'tip', hidden: true });
  container.append(tip);
  return {
    show(x, y, content) {
      tip.hidden = false;
      tip.replaceChildren(...content);
      const w = container.clientWidth;
      const tw = tip.offsetWidth;
      const clamped = Math.min(Math.max(x, tw / 2 + 4), w - tw / 2 - 4);
      tip.style.setProperty('left', `${clamped}px`);
      tip.style.setProperty('top', `${y}px`);
    },
    hide() {
      tip.hidden = true;
    },
  };
}

/** 누적 지출 선 그래프. series: [{ name, values, color, dash }] */
export function lineChart({ series, days, ariaLabel }) {
  const W = chartWidth(), H = Math.round(W * 0.52), L = 40, R = 12, T = 16, B = 24;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)) * 1.05);
  const x = (d) => L + ((d - 1) / Math.max(1, days - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const container = h('div', { class: 'chart' });
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });

  const grid = h('g', { class: 'grid' });
  const axis = h('g', { class: 'axis' });
  for (let i = 0; i <= 3; i++) {
    const v = (max / 3) * i;
    grid.append(h('line', { x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    axis.append(h('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, shortWon(v)));
  }
  for (const d of [1, 10, 20, days]) {
    axis.append(h('text', { x: x(d), y: H - 6, 'text-anchor': d === 1 ? 'start' : d === days ? 'end' : 'middle' }, `${d}일`));
  }
  svg.append(grid, h('line', { class: 'base', x1: L, x2: W - R, y1: y(0), y2: y(0) }), axis);

  const paths = [];
  for (const s of series) {
    if (!s.values.length) continue;
    const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const p = h('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2.25, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-dasharray': s.dash ? '5 5' : null });
    svg.append(p);
    if (!s.dash) paths.push(p);
    const last = s.values.length;
    svg.append(h('circle', { cx: x(last), cy: y(s.values[last - 1]), r: 4, fill: s.color, stroke: 'var(--surface)', 'stroke-width': 2 }));
  }

  // 가리키는 날짜의 값 보기
  const cross = h('line', { y1: T, y2: H - B, stroke: 'var(--ink-3)', 'stroke-width': 1, 'stroke-dasharray': '3 3', visibility: 'hidden' });
  const dots = series.map((s) => h('circle', { r: 4.5, fill: s.color, stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' }));
  const hit = h('rect', { class: 'hit', x: L, y: T, width: W - L - R, height: H - T - B });
  svg.append(cross, ...dots, hit);
  container.append(svg);
  const tip = tooltip(container);
  const move = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const d = Math.min(days, Math.max(1, Math.round(((px - L) / (W - L - R)) * (days - 1) + 1)));
    cross.setAttribute('x1', x(d));
    cross.setAttribute('x2', x(d));
    cross.setAttribute('visibility', 'visible');
    const lines = [h('b', null, `${d}일까지`)];
    series.forEach((s, i) => {
      const v = s.values[d - 1];
      if (v === undefined) {
        dots[i].setAttribute('visibility', 'hidden');
        return;
      }
      dots[i].setAttribute('cx', x(d));
      dots[i].setAttribute('cy', y(v));
      dots[i].setAttribute('visibility', 'visible');
      lines.push(h('div', null, `${s.name} ${num(v)}원`));
    });
    tip.show((x(d) / W) * r.width, (T / H) * r.height + 4, lines);
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', () => {
    cross.setAttribute('visibility', 'hidden');
    dots.forEach((d) => d.setAttribute('visibility', 'hidden'));
    tip.hide();
  });

  // 선이 그려지는 연출
  requestAnimationFrame(() => {
    if (reducedMotion()) return;
    for (const p of paths) {
      const len = p.getTotalLength();
      p.style.setProperty('stroke-dasharray', `${len}`);
      animate(p, [{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 1100 });
    }
  });
  return container;
}

/** 묶음 막대 (예: 월별 지출·수입) */
export function groupBars({ labels, series, ariaLabel }) {
  const W = chartWidth(), H = Math.round(W * 0.5), L = 40, R = 6, T = 14, B = 24;
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)) * 1.05);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const groupW = (W - L - R) / labels.length;
  const barW = Math.max(6, Math.min(22, (groupW - 12) / series.length - 2));
  const container = h('div', { class: 'chart' });
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });
  const grid = h('g', { class: 'grid' });
  const axis = h('g', { class: 'axis' });
  for (let i = 0; i <= 3; i++) {
    const v = (max / 3) * i;
    grid.append(h('line', { x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    axis.append(h('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end' }, shortWon(v)));
  }
  svg.append(grid, axis);
  const bars = [];
  const tip = tooltip(container);
  labels.forEach((label, gi) => {
    const gx = L + gi * groupW;
    const total = series.length * barW + (series.length - 1) * 2;
    const g = h('g');
    series.forEach((s, si) => {
      const v = s.values[gi];
      const bx = gx + (groupW - total) / 2 + si * (barW + 2);
      const top = y(v);
      const hgt = Math.max(0, y(0) - top);
      const r = Math.min(4, hgt, barW / 2);
      const d = hgt <= 0 ? '' : `M${bx},${y(0)}V${top + r}Q${bx},${top} ${bx + r},${top}H${bx + barW - r}Q${bx + barW},${top} ${bx + barW},${top + r}V${y(0)}Z`;
      const p = h('path', { d, fill: s.color });
      p.style.setProperty('transform-origin', `0 ${y(0)}px`);
      p.style.setProperty('transform-box', 'view-box');
      bars.push(p);
      g.append(p);
    });
    axis.append(h('text', { x: gx + groupW / 2, y: H - 6, 'text-anchor': 'middle' }, label));
    const hit = h('rect', { class: 'hit', x: gx, y: T, width: groupW, height: H - T - B, tabindex: '0' });
    const show = () => {
      const r = svg.getBoundingClientRect();
      tip.show(((gx + groupW / 2) / W) * r.width, (T / H) * r.height, [h('b', null, label), ...series.map((s) => h('div', null, `${s.name} ${num(s.values[gi])}원`))]);
    };
    hit.addEventListener('pointerenter', show);
    hit.addEventListener('pointerdown', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', () => tip.hide());
    hit.addEventListener('blur', () => tip.hide());
    svg.append(g, hit);
  });
  svg.append(h('line', { class: 'base', x1: L, x2: W - R, y1: y(0), y2: y(0) }));
  container.append(svg);
  requestAnimationFrame(() =>
    bars.forEach((b, i) => animate(b, [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 700, delay: Math.floor(i / series.length) * 70 })),
  );
  return container;
}

/** 요일 × 시간대 히트맵 (순차 색: 한 가지 색의 진하기) */
export function heatmap({ weekdays, buckets, heat, onPick }) {
  const max = Math.max(1, ...heat.flat());
  // 월요일부터 보여 줍니다
  const order = [1, 2, 3, 4, 5, 6, 0];
  const grid = h('div', { class: 'heat', role: 'grid', 'aria-label': '요일과 시간대별 지출' });
  grid.append(h('div'), ...buckets.map((b) => h('div', { class: 'h' }, b)));
  const cells = [];
  for (const wi of order) {
    grid.append(h('div', { class: 'w' }, weekdays[wi]));
    heat[wi].forEach((v, bi) => {
      const t = v / max;
      const pct = v === 0 ? 4 : Math.round(12 + t * 88);
      const c = h('button', {
        type: 'button',
        class: 'c',
        'aria-label': `${weekdays[wi]}요일 ${buckets[bi]} ${num(v)}원`,
        style: { background: `color-mix(in oklab, var(--seal) ${pct}%, var(--surface))` },
        onclick: () => onPick?.(wi, bi, v),
        onfocus: () => onPick?.(wi, bi, v),
        onpointerenter: () => onPick?.(wi, bi, v),
      });
      cells.push(c);
      grid.append(c);
    });
  }
  requestAnimationFrame(() =>
    cells.forEach((c, i) => {
      const row = Math.floor(i / 6);
      const col = i % 6;
      animate(c, [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 380, delay: (row + col) * 35 });
    }),
  );
  return grid;
}

export function dataTable(head, rows) {
  return h(
    'table',
    { class: 'small', style: { width: '100%', borderCollapse: 'collapse', marginTop: '8px' } },
    h('thead', null, h('tr', null, head.map((x, i) => h('th', { style: { textAlign: i ? 'right' : 'left', fontWeight: '600', padding: '4px 0', borderBottom: '1px solid var(--line)' } }, x)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((x, i) => h('td', { style: { textAlign: i ? 'right' : 'left', padding: '4px 0', fontVariantNumeric: 'tabular-nums' } }, x))))),
  );
}
