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
  const [s, tax] = await Promise.all([
    api(`/api/summary?month=${state.month}`),
    api(`/api/tax?year=${state.month.slice(0, 4)}`).catch(() => null),
  ]);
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

  if (tax) root.append(taxSection(tax, ctx));
}

function taxSection(t, ctx) {
  const rows = t.buckets.map((b) =>
    h(
      'div',
      { class: 'item-row', style: { gridTemplateColumns: '1fr auto', opacity: b.key === 'excluded' ? '0.6' : '1' } },
      h('div', null, h('div', { class: 'title' }, b.label), h('div', { class: 'sub' }, `공제율 ${b.rate}  ${b.count}건`)),
      h('div', { class: 'amount', style: { fontWeight: '700' } }, won(b.amount)),
    ),
  );
  const e = t.estimate;
  let summary;
  if (e) {
    const pct = Math.min(100, (e.usage / e.threshold) * 100);
    const fill = h('span', { style: { width: `${pct}%`, background: e.remainingToThreshold ? 'var(--ink)' : 'var(--income)' } });
    requestAnimationFrame(() => growBars([fill]));
    summary = h(
      'div',
      { class: 'panel pad', style: { marginBottom: '12px' } },
      h('div', { class: 'small muted' }, `공제 대상 사용액 / 문턱(총급여의 25%)`),
      h('div', { style: { fontSize: 'var(--step-2)', fontWeight: '700' }, class: 'amount' }, `${num(e.usage)} / ${num(e.threshold)}원`),
      h('div', { class: 'split', style: { margin: '10px 0' }, role: 'img', 'aria-label': `문턱의 ${Math.round(pct)}%` }, fill),
      h('div', { class: 'row', style: { alignItems: 'baseline' } },
        h('div', { class: 'small muted' }, '대략의 소득공제액'),
        h('div', { class: 'amount', style: { fontWeight: '700', textAlign: 'right' } }, won(e.deduction))),
      h('p', { style: { margin: '10px 0 0' } }, e.advice),
    );
  } else {
    summary = h(
      'div',
      { class: 'panel pad', style: { marginBottom: '12px' } },
      h('p', { style: { margin: '0 0 10px' } }, '설정에 올해 총급여를 넣으면 공제 문턱(총급여의 25%)까지 얼마 남았는지와 대략의 공제액을 계산해요.'),
      h('button', { class: 'btn small', type: 'button', onclick: () => ctx.navigate('config') }, '총급여 넣으러 가기'),
    );
  }
  const pc = h('input', { class: 'input', inputmode: 'numeric', value: t.priorCredit ? num(t.priorCredit) : '', placeholder: '0', 'aria-label': '기록 전 신용카드 사용액' });
  const pd = h('input', { class: 'input', inputmode: 'numeric', value: t.priorDebit ? num(t.priorDebit) : '', placeholder: '0', 'aria-label': '기록 전 체크카드·현금영수증 사용액' });
  for (const el of [pc, pd]) el.addEventListener('input', () => { const d = el.value.replace(/[^\d]/g, ''); el.value = d ? num(Number(d)) : ''; });
  const prior = h(
    'details',
    { class: 'guide', open: !t.priorCredit && !t.priorDebit && t.firstDate && t.firstDate > `${t.year}-01-31` ? true : null },
    h('summary', null, '가계부 쓰기 전에 쓴 금액 넣기'),
    h('p', { class: 'small muted' }, `가계부에는 ${t.firstDate ? `${Number(t.firstDate.slice(5, 7))}월 ${Number(t.firstDate.slice(8, 10))}일` : '처음 기록'}부터의 결제만 있어요. 그 전 사용액은 홈택스 → 연말정산 미리보기(또는 카드사 앱의 소득공제 조회)에서 확인해 넣어 주세요.`),
    h('div', { class: 'row' },
      h('label', { class: 'field' }, h('span', null, '신용카드'), pc),
      h('label', { class: 'field' }, h('span', null, '체크카드·현금영수증'), pd)),
    h('button', {
      class: 'btn small', type: 'button',
      onclick: async () => {
        const v = (el) => Number(el.value.replace(/[^\d]/g, '')) || 0;
        await api('/api/tax', { method: 'PATCH', body: { year: t.year, priorCredit: v(pc), priorDebit: v(pd) } });
        toast('반영했어요');
        ctx.refresh();
      },
    }, '반영하기'),
  );
  return h(
    'section',
    { class: 'section' },
    h('div', { class: 'section-head' }, h('h2', null, `${t.year}년 연말정산 대비`), h('span', { class: 'sub' }, '결제수단별 사용액')),
    summary,
    h('div', { class: 'panel' }, rows),
    t.marketCandidates.length
      ? h('div', { class: 'suggest', style: { gridTemplateColumns: '1fr' } },
          h('div', { style: { fontWeight: '600' } }, '전통시장으로 보이는 곳'),
          h('div', { class: 'small muted' }, `${t.marketCandidates.slice(0, 4).map((m) => `${m.merchant} ${num(m.amount)}원`).join(', ')}. 시장 안 프랜차이즈는 전통시장 공제(40%)가 안 될 수 있어 계산에는 넣지 않았어요.`))
      : null,
    h('div', { class: 'panel pad', style: { marginTop: '12px', boxShadow: 'none', background: 'transparent', padding: '0 2px' } }, prior),
    h('p', { class: 'small muted' }, '간편결제는 연결된 수단을 알 수 없어 신용카드로 계산하고, 현금·계좌이체는 현금영수증을 받았는지 몰라 빼고 계산해요. 자녀 수에 따른 추가 한도 등은 반영하지 않은 대략적인 값이니, 정확한 금액은 홈택스 연말정산 미리보기에서 확인하세요.'),
  );
}
