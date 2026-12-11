import { api, confirmSheet, currentMonth, h, num, readableOn, setTitle, sheet, toast, won } from '../lib.js';
import { state, loadCards, categoriesOf, emojiOf } from '../store.js';

const ISSUERS = ['신한', 'KB국민', '삼성', '현대', '롯데', '하나', '우리', 'NH농협', 'BC', 'IBK기업', '씨티', '카카오뱅크', '토스뱅크', '케이뱅크', '기타'];
const COLORS = ['#2346b5', '#1b3a8a', '#26282c', '#c8232c', '#00796f', '#0a5ea8', '#13834a', '#6b5a45', '#7a3db8', '#f2d500', '#e9e4da', '#4b5563'];

function lastDay(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 카드 설정을 사람이 읽는 문장으로: "1월 14일 결제 → 12월 1일 ~ 12월 31일 이용분" */
export function cycleText(card) {
  const [ty, tm, td] = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).split('-').map(Number);
  let py = ty, pm = tm;
  if (Math.min(card.pay_day, lastDay(py, pm)) < td) {
    pm += 1;
    if (pm > 12) { pm = 1; py += 1; }
  }
  const back = (y, m, n) => {
    const idx = y * 12 + (m - 1) - n;
    return [Math.floor(idx / 12), (idx % 12) + 1];
  };
  const [sy, sm] = back(py, pm, card.cycle_start_offset);
  const sd = Math.min(card.cycle_start_day, lastDay(sy, sm));
  let [ey, em] = [sy, sm];
  let ed;
  if (card.cycle_start_day === 1) ed = lastDay(sy, sm);
  else {
    [ey, em] = back(sy, sm, -1);
    ed = Math.min(card.cycle_start_day - 1, lastDay(ey, em));
  }
  void ey;
  return `${pm}월 ${Math.min(card.pay_day, lastDay(py, pm))}일 결제 → ${sm}월 ${sd}일 ~ ${em}월 ${ed}일 이용분`;
}

function daySelect(value, onChange, label) {
  return h(
    'select',
    { class: 'input', 'aria-label': label, onchange: (e) => onChange(Number(e.target.value)) },
    Array.from({ length: 31 }, (_, i) => h('option', { value: i + 1, selected: value === i + 1 }, `${i + 1}일`)),
  );
}

function openCardSheet(card, onDone) {
  const f = card
    ? { ...card }
    : { name: '', kind: 'credit', issuer: '신한', last4: '', pay_day: 14, cycle_start_day: 1, cycle_start_offset: 1, color: COLORS[0], monthly_target: null };
  sheet(card ? '카드 설정' : '카드 추가', (close) => {
    const preview = h('div', { class: 'code', style: { marginBottom: '14px' } });
    const syncPreview = () => (preview.textContent = f.kind === 'credit' ? cycleText(f) : '체크카드는 결제 즉시 통장에서 빠져나가요.');
    const creditBox = h('div');
    const drawCredit = () => {
      syncPreview();
      if (f.kind !== 'credit') return creditBox.replaceChildren(preview);
      creditBox.replaceChildren(
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', null, '결제일'), daySelect(f.pay_day, (v) => { f.pay_day = v; syncPreview(); }, '결제일')),
          h('label', { class: 'field' }, h('span', null, '이용기간 시작 달'),
            h('select', { class: 'input', onchange: (e) => { f.cycle_start_offset = Number(e.target.value); syncPreview(); } },
              h('option', { value: 1, selected: f.cycle_start_offset === 1 }, '결제 전월'),
              h('option', { value: 2, selected: f.cycle_start_offset === 2 }, '결제 전전월')))),
        h('label', { class: 'field' }, h('span', null, '이용기간 시작일'), daySelect(f.cycle_start_day, (v) => { f.cycle_start_day = v; syncPreview(); }, '이용기간 시작일'),
          h('span', { class: 'hint' }, '카드사 앱의 "결제일별 이용기간" 표를 보고 맞춰 주세요. 결제일 14일이면 보통 전월 1일부터예요.')),
        preview,
      );
    };
    const colorRow = h('div', { class: 'color-row', role: 'group', 'aria-label': '카드 색' });
    const drawColors = () =>
      colorRow.replaceChildren(
        ...COLORS.map((c) => h('button', { type: 'button', style: { background: c }, 'aria-label': c, 'aria-pressed': String(f.color === c), onclick: () => { f.color = c; drawColors(); } })),
      );
    drawColors();
    const kindSeg = h('div', { class: 'seg', role: 'group', 'aria-label': '카드 종류' });
    const drawKind = () =>
      kindSeg.replaceChildren(
        ...[['credit', '신용카드'], ['debit', '체크카드']].map(([k, l]) =>
          h('button', { type: 'button', 'aria-pressed': String(f.kind === k), onclick: () => { f.kind = k; drawKind(); drawCredit(); } }, l),
        ),
      );
    drawKind();
    drawCredit();

    const save = async (e) => {
      e.preventDefault();
      try {
        const body = { ...f, monthly_target: f.monthly_target || null, issuer: f.issuer === '기타' ? null : f.issuer };
        if (card) await api(`/api/cards/${card.id}`, { method: 'PATCH', body });
        else await api('/api/cards', { method: 'POST', body });
        await loadCards();
        toast('카드를 저장했어요');
        close(true);
        onDone();
      } catch (ex) {
        toast(ex.message);
      }
    };
    const del = async () => {
      const ok = await confirmSheet('카드를 지울까요?', '이 카드로 기록된 결제는 남지만, 결제 예정 금액 계산에서 빠져요.', { okText: '지우기', danger: true });
      if (!ok) return;
      await api(`/api/cards/${card.id}`, { method: 'DELETE' });
      await loadCards();
      close(true);
      onDone();
    };
    return h(
      'form',
      { onsubmit: save },
      h('label', { class: 'field' }, h('span', null, '이름'), h('input', { class: 'input', value: f.name, required: true, maxlength: 40, placeholder: '예) 신한 Deep Dream', oninput: (e) => (f.name = e.target.value) })),
      h('div', { class: 'field' }, kindSeg),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', null, '카드사'),
          h('select', { class: 'input', onchange: (e) => (f.issuer = e.target.value) }, ISSUERS.map((i) => h('option', { value: i, selected: (f.issuer ?? '기타') === i }, i)))),
        h('label', { class: 'field' }, h('span', null, '알림 속 카드번호'), h('input', { class: 'input', value: f.last4 ?? '', maxlength: 8, placeholder: '1234', oninput: (e) => (f.last4 = e.target.value.trim()) }))),
      creditBox,
      h('label', { class: 'field' }, h('span', null, '전월 실적 목표 (선택)'), h('input', { class: 'input', inputmode: 'numeric', value: f.monthly_target ?? '', placeholder: '예) 300000', oninput: (e) => (f.monthly_target = Number(e.target.value.replace(/[^\d]/g, '')) || null) })),
      h('div', { class: 'field' }, h('span', null, '색'), colorRow),
      h('div', { class: 'actions' }, card ? h('button', { class: 'btn ghost', type: 'button', onclick: del }, '지우기') : null, h('button', { class: 'btn', type: 'submit' }, '저장')),
    );
  });
}

function openFixedSheet(item, onDone) {
  const editing = !!item?.id;
  const f = item ? { ...item } : { name: '', type: 'expense', amount: '', day: 25, category: '주거·통신', match_keyword: '', active: 1 };
  sheet(editing ? '고정지출 고치기' : '고정지출 추가', (close) => {
    const catSel = h('select', { class: 'input', onchange: (e) => (f.category = e.target.value) });
    const drawCats = () => {
      const cats = categoriesOf(f.type);
      if (!cats.some((c) => c.name === f.category)) f.category = cats[0]?.name;
      catSel.replaceChildren(...cats.map((c) => h('option', { value: c.name, selected: c.name === f.category }, `${c.emoji} ${c.name}`)));
    };
    drawCats();
    const typeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': '구분' });
    const drawType = () =>
      typeSeg.replaceChildren(
        ...[['expense', '나가는 돈'], ['income', '들어오는 돈']].map(([k, l]) =>
          h('button', { type: 'button', 'aria-pressed': String(f.type === k), onclick: () => { f.type = k; drawType(); drawCats(); } }, l),
        ),
      );
    drawType();
    const save = async (e) => {
      e.preventDefault();
      try {
        const body = { ...f, amount: Number(String(f.amount).replace(/[^\d]/g, '')) || 0, match_keyword: f.match_keyword || null };
        if (editing) await api(`/api/fixed/${item.id}`, { method: 'PATCH', body });
        else await api('/api/fixed', { method: 'POST', body });
        toast('저장했어요');
        close(true);
        onDone();
      } catch (ex) {
        toast(ex.message);
      }
    };
    const del = async () => {
      const ok = await confirmSheet('고정지출을 지울까요?', `${f.name} 항목이 목록에서 사라져요. 이미 기록된 결제는 그대로예요.`, { okText: '지우기', danger: true });
      if (!ok) return;
      await api(`/api/fixed/${item.id}`, { method: 'DELETE' });
      close(true);
      onDone();
    };
    return h(
      'form',
      { onsubmit: save },
      h('div', { class: 'field' }, typeSeg),
      h('label', { class: 'field' }, h('span', null, '이름'), h('input', { class: 'input', value: f.name, required: true, maxlength: 40, placeholder: '예) 월세, 휴대폰 요금, 넷플릭스', oninput: (e) => (f.name = e.target.value) })),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', null, '금액 (원)'), h('input', { class: 'input', inputmode: 'numeric', value: f.amount ? num(f.amount) : '', oninput: (e) => (f.amount = e.target.value) })),
        h('label', { class: 'field' }, h('span', null, '매달'), daySelect(f.day, (v) => (f.day = v), '매달 나가는 날'))),
      h('label', { class: 'field' }, h('span', null, '카테고리'), catSel),
      h('label', { class: 'field' }, h('span', null, '알아볼 단어'), h('input', { class: 'input', value: f.match_keyword ?? '', maxlength: 40, placeholder: '비우면 이름으로 찾아요', oninput: (e) => (f.match_keyword = e.target.value.trim()) }),
        h('span', { class: 'hint' }, '이 단어가 들어간 결제가 들어오면 그달은 "납부"로 도장을 찍어요. 예) NETFLIX, SKT, 관리비')),
      editing ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.active, onchange: (e) => (f.active = e.target.checked ? 1 : 0) }), '사용 중 (끄면 목록과 합계에서 빠져요)') : null,
      h('div', { class: 'actions' }, editing ? h('button', { class: 'btn ghost', type: 'button', onclick: del }, '지우기') : null, h('button', { class: 'btn', type: 'submit' }, '저장')),
    );
  });
}

export async function renderCards(root, ctx) {
  setTitle('카드·고정지출');
  const [cards, fixed, summary] = await Promise.all([loadCards(), api('/api/fixed'), api(`/api/summary?month=${currentMonth()}`)]);
  const statusById = new Map(summary.cards.items.map((c) => [c.id, c]));

  root.append(h('div', { class: 'topbar' }, h('h1', null, '카드·고정지출')));

  // 카드
  const cardRows = cards.map((c) => {
    const st = statusById.get(c.id);
    const tone = readableOn(c.color || '#4b5563');
    return h(
      'button',
      { class: 'item-row', type: 'button', onclick: () => openCardSheet(c, () => ctx.refresh()) },
      h('span', { class: 'swatch', style: { background: c.color || '#4b5563' }, 'aria-hidden': 'true' }),
      h(
        'span',
        null,
        h('span', { class: 'title', style: { display: 'block' } }, c.name, c.auto_created ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '결제일 확인 필요') : null),
        h('span', { class: 'sub', style: { display: 'block' } }, c.kind === 'credit' ? cycleText(c) : `체크카드  이번 달 ${won(st?.monthUsage ?? 0)}`),
      ),
      h('span', { class: 'amount', style: { fontWeight: '700' } }, c.kind === 'credit' && st?.next ? won(st.next.amount) : `${c.tx_count}건`),
    );
    void tone;
  });
  root.append(
    h(
      'section',
      { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', null, '카드'), h('span', { class: 'sub' }, '결제일 기준으로 계산해요'),
        h('button', { class: 'more', type: 'button', onclick: () => openCardSheet(null, () => ctx.refresh()) }, '+ 추가')),
      h('div', { class: 'panel' }, cardRows.length ? cardRows : h('div', { class: 'empty' }, h('strong', null, '카드가 없어요'), '카드 결제 알림이 들어오면 자동으로 추가돼요. 미리 추가해도 돼요.')),
    ),
  );

  // 고정지출
  const statusOf = new Map(summary.fixed.items.map((x) => [x.id, x]));
  const fixedRows = fixed.items.map((f) => {
    const st = statusOf.get(f.id);
    return h(
      'button',
      { class: 'item-row', type: 'button', onclick: () => openFixedSheet(f, () => ctx.refresh()), style: { opacity: f.active ? '1' : '0.5' } },
      h('span', { class: 'emoji-dot', 'aria-hidden': 'true' }, emojiOf(f.category)),
      h('span', null, h('span', { class: 'title', style: { display: 'block' } }, f.name), h('span', { class: 'sub', style: { display: 'block' } }, `매달 ${f.day}일  ${f.type === 'income' ? '들어오는 돈' : f.category}`)),
      h('span', { style: { textAlign: 'right' } }, h('span', { class: 'amount', style: { display: 'block', fontWeight: '700' } }, won(f.amount)), st ? h('span', { class: `tag${st.status === 'late' ? ' late' : st.status === 'due' ? ' due' : ''}` }, st.status === 'paid' ? '이번 달 냄' : st.status === 'late' ? '날짜 지남' : `D-${st.dday}`) : null),
    );
  });
  const monthlyFixed = fixed.items.filter((f) => f.active && f.type === 'expense').reduce((a, f) => a + f.amount, 0);
  root.append(
    h(
      'section',
      { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', null, '고정지출'), monthlyFixed ? h('span', { class: 'sub' }, `한 달 ${won(monthlyFixed)}`) : null,
        h('button', { class: 'more', type: 'button', onclick: () => openFixedSheet(null, () => ctx.refresh()) }, '+ 추가')),
      h('div', { class: 'panel' }, fixedRows.length ? fixedRows : h('div', { class: 'empty' }, h('strong', null, '고정지출이 없어요'), '월세, 통신비, 보험료, 구독료처럼 매달 나가는 돈을 등록해 보세요.')),
      summary.fixed.candidates.map((c) =>
        h(
          'div',
          { class: 'suggest' },
          h('div', null, h('div', { style: { fontWeight: '600' } }, `${c.merchant} ${won(c.amount)}`), h('div', { class: 'small muted' }, `최근 ${c.months}달 동안 매달 ${c.day}일쯤 결제됐어요`)),
          h('button', {
            class: 'btn small', type: 'button',
            onclick: () => openFixedSheet({ id: null, name: c.merchant, type: 'expense', amount: c.amount, day: c.day, category: c.category, match_keyword: c.merchant, active: 1 }, () => ctx.refresh()),
          }, '등록'),
        ),
      ),
    ),
  );
}
