import { api, growBars, h, monthLabel, num, setTitle, won } from '../lib.js';
import { state } from '../store.js';
import { dataTable, groupBars, heatmap, lineChart } from '../charts.js';
import { inboxButton, monthSwitcher } from './home.js';

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function section(title, sub, ...content) {
  return h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title), sub ? h('span', { class: 'sub' }, sub) : null), ...content);
}

function insightsPanel(s) {
  if (!s.insights.length) {
    return h('div', { class: 'panel' }, h('div', { class: 'empty' }, h('strong', null, '아직 분석할 기록이 적어요'), '결제가 조금 더 쌓이면 소비 습관을 알려 드릴게요.'));
  }
  const mark = { up: '▲', down: '▼', info: '•' };
  return h(
    'div',
    { class: 'panel' },
    h('ul', { class: 'insights' }, s.insights.map((x) => h('li', null, h('span', { class: `ic ${x.tone}`, 'aria-hidden': 'true' }, mark[x.tone]), h('span', null, x.text)))),
  );
}

function categoryBars(s, ctx) {
  const list = s.categories.filter((c) => c.amount > 0 || c.prevAmount > 0);
  if (!list.length) return h('div', { class: 'panel' }, h('div', { class: 'empty' }, '이 달에는 지출 기록이 없어요.'));
  const max = Math.max(...list.map((c) => Math.max(c.amount, c.prevAmount)));
  const fills = [];
  const rows = list.map((c) => {
    const fill = h('span', { class: 'fill', style: { width: `${(c.amount / max) * 100}%` } });
    fills.push(fill);
    const d = c.delta;
    return h(
      'button',
      {
        class: 'catbar',
        type: 'button',
        style: { width: '100%', background: 'none', border: '0', textAlign: 'left' },
        onclick: () => ctx.navigate(`list?category=${encodeURIComponent(c.name)}`),
        'aria-label': `${c.name} ${won(c.amount)}, 지난달 같은 기간 ${won(c.prevAmount)}`,
      },
      h('span', { class: 'em', 'aria-hidden': 'true' }, c.emoji),
      h('span', { class: 'nm' }, c.name, h('small', null, `${Math.round(c.share * 100)}%`)),
      h(
        'span',
        { class: 'val amount' },
        num(c.amount),
        c.prevAmount > 0 || c.amount > 0
          ? h('small', { class: d > 0 ? 'up' : d < 0 ? 'down' : '' }, d === 0 ? '변화 없음' : `${d > 0 ? '+' : '−'}${num(Math.abs(d))}`)
          : null,
      ),
      h('span', { class: 'track', 'aria-hidden': 'true' }, fill, c.prevAmount > 0 ? h('span', { class: 'tick', style: { left: `calc(${(c.prevAmount / max) * 100}% - 1px)` } }) : null),
    );
  });
  requestAnimationFrame(() => growBars(fills, { stagger: 35 }));
  return h(
    'div',
    { class: 'panel' },
    h('div', { class: 'legend', style: { padding: '10px 0 4px' } }, h('span', null, h('i', { style: { background: 'var(--ink)' } }), '이번 달'), h('span', null, h('i', { style: { background: 'var(--seal)', width: '3px' } }), s.isCurrent ? '지난달 같은 기간' : '지난달')),
    rows,
  );
}

export async function renderAnalysis(root, ctx) {
  setTitle('분석');
  const s = await api(`/api/summary?month=${state.month}`);
  const ink = css('--ink');
  const muted = css('--ink-3');
  const seal = css('--seal');
  const income = css('--income');

  root.append(
    h('div', { class: 'topbar' }, monthSwitcher(() => ctx.refresh()), h('div', { class: 'spacer' }), inboxButton(s.inboxPending, ctx.navigate)),
    h('h1', { class: 'sr-only' }, `${monthLabel(s.month)} 분석`),
  );

  const left = h('div');
  const right = h('div');
  root.append(h('div', { class: 'grid-2' }, left, right));

  left.append(
    section('한 줄 요약', null, insightsPanel(s)),
    section('카테고리별 지출', '누르면 내역을 볼 수 있어요', categoryBars(s, ctx)),
  );

  // 누적 지출
  const [py, pm] = s.prev.month.split('-').map(Number);
  const cum = lineChart({
    days: s.daysInMonth,
    ariaLabel: `${monthLabel(s.month)} 날짜별 누적 지출과 ${pm}월 비교`,
    series: [
      { name: `${pm}월`, values: s.daily.previous.slice(0, s.daysInMonth), color: muted, dash: true },
      { name: '이번 달', values: s.daily.current, color: ink },
    ],
  });
  void py;
  right.append(
    section(
      '날짜별 누적 지출',
      null,
      h(
        'div',
        { class: 'panel pad' },
        h('div', { class: 'legend', style: { marginBottom: '8px' } }, h('span', null, h('i', { class: 'line', style: { background: ink } }), `${monthLabel(s.month).split(' ')[1]}`), h('span', null, h('i', { class: 'dash' }), `${pm}월`)),
        cum,
        h('details', { class: 'small muted', style: { marginTop: '6px' } }, h('summary', null, '숫자로 보기'),
          dataTable(['날짜', '이번 달', `${pm}월`], s.daily.current.map((v, i) => [`${i + 1}일`, num(v), num(s.daily.previous[i] ?? 0)]).filter((_, i, a) => i % 5 === 4 || i === a.length - 1))),
      ),
    ),
  );

  // 6개월 흐름
  const labels = s.trend.map((t) => `${Number(t.month.slice(5))}월`);
  right.append(
    section(
      '6개월 흐름',
      null,
      h(
        'div',
        { class: 'panel pad' },
        h('div', { class: 'legend', style: { marginBottom: '8px' } }, h('span', null, h('i', { style: { background: seal } }), '지출'), h('span', null, h('i', { style: { background: income } }), '수입')),
        groupBars({
          labels,
          ariaLabel: '최근 6개월 지출과 수입',
          series: [
            { name: '지출', color: seal, values: s.trend.map((t) => t.expense) },
            { name: '수입', color: income, values: s.trend.map((t) => t.income) },
          ],
        }),
        h('details', { class: 'small muted', style: { marginTop: '6px' } }, h('summary', null, '숫자로 보기'),
          dataTable(['달', '지출', '수입', '남은 돈'], s.trend.map((t, i) => [labels[i], num(t.expense), num(t.income), num(t.income - t.expense)]))),
      ),
    ),
  );

  // 시간대 패턴
  const info = h('p', { class: 'small muted', style: { margin: '12px 0 0' }, 'aria-live': 'polite' }, '칸을 누르면 금액을 보여 줘요.');
  const p = s.pattern;
  const ratio = p.weekdayOnlyAvg > 0 ? p.weekendAvg / p.weekdayOnlyAvg : 0;
  left.append(
    section(
      '언제 많이 쓰나요',
      `${p.from.slice(5).replace('-', '/')} ~ ${p.to.slice(5).replace('-', '/')}`,
      h(
        'div',
        { class: 'panel pad' },
        heatmap({ ...p, onPick: (wi, bi, v) => (info.textContent = `${p.weekdays[wi]}요일 ${p.buckets[bi]}: 모두 ${won(v)}`) }),
        info,
        h(
          'div',
          { class: 'row', style: { marginTop: '14px' } },
          h('div', null, h('div', { class: 'small muted' }, '평일 하루 평균'), h('div', { class: 'amount', style: { fontWeight: '700', fontSize: 'var(--step-1)' } }, won(p.weekdayOnlyAvg))),
          h('div', null, h('div', { class: 'small muted' }, '주말 하루 평균'), h('div', { class: 'amount', style: { fontWeight: '700', fontSize: 'var(--step-1)' } }, won(p.weekendAvg), ratio >= 1.15 ? h('span', { class: 'small', style: { color: 'var(--seal-ink)', marginLeft: '6px' } }, `${ratio.toFixed(1)}배`) : null)),
        ),
      ),
    ),
  );

  // 자주 결제한 곳
  right.append(
    section(
      '많이 쓴 곳',
      null,
      h(
        'div',
        { class: 'panel' },
        s.topMerchants.length
          ? s.topMerchants.map((m, i) =>
              h('div', { class: 'item-row' }, h('span', { class: 'muted', style: { width: '18px', textAlign: 'center', fontWeight: '700' } }, i + 1), h('div', null, h('div', { class: 'title' }, m.merchant), h('div', { class: 'sub' }, `${m.count}번 결제`)), h('div', { class: 'amount', style: { fontWeight: '600' } }, won(m.amount))),
            )
          : h('div', { class: 'empty' }, '기록이 없어요.'),
      ),
    ),
  );

  // 고정 vs 변동
  const total = s.fixed.spent + s.fixed.variable;
  if (total > 0) {
    const fixedPct = (s.fixed.spent / total) * 100;
    const a = h('span', { style: { width: `${fixedPct}%`, background: ink } });
    const b = h('span', { style: { width: `${100 - fixedPct}%`, background: muted } });
    requestAnimationFrame(() => growBars([a, b], { stagger: 120 }));
    right.append(
      section(
        '고정지출과 변동지출',
        null,
        h(
          'div',
          { class: 'panel pad' },
          h('div', { class: 'split', role: 'img', 'aria-label': `고정지출 ${Math.round(fixedPct)}%, 변동지출 ${Math.round(100 - fixedPct)}%` }, a, b),
          h(
            'div',
            { class: 'row', style: { marginTop: '12px' } },
            h('div', null, h('div', { class: 'small muted' }, h('i', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', background: ink, marginRight: '6px' } }), '고정지출'), h('div', { class: 'amount', style: { fontWeight: '700' } }, won(s.fixed.spent))),
            h('div', null, h('div', { class: 'small muted' }, h('i', { style: { display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', background: muted, marginRight: '6px' } }), '변동지출'), h('div', { class: 'amount', style: { fontWeight: '700' } }, won(s.fixed.variable))),
          ),
          s.fixed.spent === 0 ? h('p', { class: 'small muted', style: { margin: '10px 0 0' } }, '카드·고정 메뉴에서 고정지출을 등록하면 나눠서 보여 줘요.') : null,
        ),
      ),
    );
  }
}
