import { accountBalance, accountKrwNote, api, confirmSheet, currentMonth, h, num, readableOn, setTitle, sheet, toast, won } from '../lib.js';
import { state, loadCards, categoriesOf, emojiOf } from '../store.js';
import { ownerInput } from './owner-field.js';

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

// 카드사별로 이용기간이 '전월 1일 ~ 말일'이 되는 결제일 (서버 billing.ts 와 같은 표)
const ALIGNED_DAY = { 신한: 14, KB국민: 14, 우리: 14, NH농협: 14, 롯데: 14, BC: 14, IBK기업: 14, 씨티: 14, 하나: 13, 삼성: 12, 현대: 12 };
function suggestCycle(issuer, payDay) {
  const start = payDay - (ALIGNED_DAY[issuer] || 14) + 1;
  if (start >= 1) return { cycle_start_day: start, cycle_start_offset: 1 };
  return { cycle_start_day: start + 30, cycle_start_offset: 2 };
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
    : { name: '', kind: 'credit', issuer: '신한', last4: '', pay_day: 10, ...suggestCycle('신한', 10), color: COLORS[0], monthly_target: null };
  sheet(card ? '카드 설정' : '카드 추가', (close) => {
    const preview = h('div', { class: 'code', style: { marginBottom: '14px' } });
    const syncPreview = () => (preview.textContent = f.kind === 'credit' ? cycleText(f) : '체크카드는 결제 즉시 통장에서 빠져나가요.');
    const creditBox = h('div');
    const drawCredit = () => {
      syncPreview();
      if (f.kind !== 'credit') return creditBox.replaceChildren(preview);
      creditBox.replaceChildren(
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', null, '결제일'), daySelect(f.pay_day, (v) => { f.pay_day = v; Object.assign(f, suggestCycle(f.issuer, v)); drawCredit(); }, '결제일')),
          h('label', { class: 'field' }, h('span', null, '이용기간 시작 달'),
            h('select', { class: 'input', onchange: (e) => { f.cycle_start_offset = Number(e.target.value); syncPreview(); } },
              h('option', { value: 1, selected: f.cycle_start_offset === 1 }, '결제 전월'),
              h('option', { value: 2, selected: f.cycle_start_offset === 2 }, '결제 전전월')))),
        h('label', { class: 'field' }, h('span', null, '이용기간 시작일'), daySelect(f.cycle_start_day, (v) => { f.cycle_start_day = v; syncPreview(); }, '이용기간 시작일'),
          h('span', { class: 'hint' }, '결제일을 고르면 카드사 표에 맞춰 자동으로 채워져요. 다르면 카드사 앱의 "결제일별 이용기간"을 보고 고쳐 주세요.')),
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
          h('select', { class: 'input', onchange: (e) => { f.issuer = e.target.value; if (!card) { Object.assign(f, suggestCycle(f.issuer, f.pay_day)); drawCredit(); } } }, ISSUERS.map((i) => h('option', { value: i, selected: (f.issuer ?? '기타') === i }, i)))),
        h('label', { class: 'field' }, h('span', null, '알림 속 카드번호'), h('input', { class: 'input', value: f.last4 ?? '', maxlength: 8, placeholder: '1234', oninput: (e) => (f.last4 = e.target.value.trim()) }))),
      creditBox,
      h('label', { class: 'field' }, h('span', null, '전월 실적 목표 (선택)'), h('input', { class: 'input', inputmode: 'numeric', value: f.monthly_target ?? '', placeholder: '예) 300000', oninput: (e) => (f.monthly_target = Number(e.target.value.replace(/[^\d]/g, '')) || null) })),
      ownerInput(f.owner, (v) => (f.owner = v), '정하면 이 카드 결제를 홈에서 그 사람 지출로 따로 볼 수 있어요. 비우면 가족 공용이에요.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.exclude, onchange: (e) => (f.exclude = e.target.checked ? 1 : 0) }), '가계부 지출에서 빼기 (회사 복지카드·법인카드)'),
      h('p', { class: 'small muted', style: { margin: '-4px 0 12px' } }, '켜면 이 카드 결제는 기록만 남고 지출 합계·카드값에서 빠져요. 지난 결제도 함께 빠져요.'),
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
      const ok = await confirmSheet('고정지출을 지울까요?', `${f.name} 항목이 목록에서 사라지고, 자동 정리도 다시 등록하지 않아요. 이미 기록된 결제는 그대로예요.`, { okText: '지우기', danger: true });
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
      editing && item.auto ? h('p', { class: 'small muted' }, '소비 패턴으로 자동 등록된 항목이에요. 고쳐서 저장하면 직접 관리하는 항목으로 바뀌어요.') : null,
      editing ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.active, onchange: (e) => (f.active = e.target.checked ? 1 : 0) }), '사용 중 (끄면 목록과 합계에서 빠져요)') : null,
      h('div', { class: 'actions' }, editing ? h('button', { class: 'btn ghost', type: 'button', onclick: del }, '지우기') : null, h('button', { class: 'btn', type: 'submit' }, '저장')),
    );
  });
}

let organizedThisSession = false;

function openAccountSheet(acc, onDone) {
  const f = acc ? { ...acc, currency: acc.currency || 'KRW' } : { name: '', balance: '', hint: '', include: 1, currency: 'KRW' };
  sheet(acc ? '통장 고치기' : '통장 추가', (close) => {
    const bal = h('input', {
      class: 'amount-input', inputmode: 'numeric', 'aria-label': '잔고 (원)', placeholder: '0',
      value: f.balance !== '' && f.balance !== null ? num(f.balance) : '',
      oninput: (e) => {
        const neg = e.target.value.trim().startsWith('-');
        const d = e.target.value.replace(/[^\d]/g, '');
        f.balance = d ? (neg ? -Number(d) : Number(d)) : '';
        e.target.value = d ? `${neg ? '-' : ''}${num(Number(d))}` : neg ? '-' : '';
      },
    });
    const save = async (e) => {
      e.preventDefault();
      try {
        const body = { name: f.name, balance: f.balance || 0, hint: f.hint, include: !!f.include, currency: f.currency, owner: f.owner || null };
        if (acc) await api(`/api/accounts/${acc.id}`, { method: 'PATCH', body });
        else await api('/api/accounts', { method: 'POST', body });
        toast('통장을 저장했어요');
        close(true);
        onDone();
      } catch (ex) {
        toast(ex.message);
      }
    };
    const del = async () => {
      const ok = await confirmSheet('통장을 지울까요?', `${f.name} 잔고 정보가 사라져요. 기록된 입출금은 그대로예요.`, { okText: '지우기', danger: true });
      if (!ok) return;
      await api(`/api/accounts/${acc.id}`, { method: 'DELETE' });
      close(true);
      onDone();
    };
    return h(
      'form',
      { onsubmit: save },
      h('label', { class: 'field' }, h('span', null, '이름'), h('input', { class: 'input', value: f.name, required: true, maxlength: 40, placeholder: '예) 신한은행 월급통장', oninput: (e) => (f.name = e.target.value) })),
      h('label', { class: 'field' }, h('span', null, '통화'),
        h('select', { class: 'input', onchange: (e) => (f.currency = e.target.value) },
          [['KRW', '원화'], ['JPY', '엔화 (JPY)'], ['USD', '달러 (USD)'], ['EUR', '유로 (EUR)'], ['CNY', '위안화 (CNY)']].map(([v, t]) =>
            h('option', { value: v, selected: f.currency === v }, t)))),
      h('label', { class: 'field' }, h('span', null, '지금 잔고'), bal, h('span', { class: 'hint' }, '은행 알림이 오면 함께 온 잔액으로 자동으로 바뀌어요.')),
      h('label', { class: 'field' }, h('span', null, '알림 속 계좌번호 끝자리 (선택)'), h('input', { class: 'input', value: f.hint ?? '', maxlength: 8, placeholder: '예) 3456', oninput: (e) => (f.hint = e.target.value.trim()) }),
        h('span', { class: 'hint' }, '같은 은행 통장이 여러 개면 넣어 주세요. 알림의 110-***-123456 같은 번호 끝자리예요.')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!f.include, onchange: (e) => (f.include = e.target.checked ? 1 : 0) }), '쓸 수 있는 돈 계산에 넣기 (적금·비상금 통장은 끄세요)'),
      ownerInput(f.owner, (v) => (f.owner = v), '정하면 그 사람 지출 화면에 이 통장 잔액과 남은 기간이 나와요.'),
      h('div', { class: 'actions' }, acc ? h('button', { class: 'btn ghost', type: 'button', onclick: del }, '지우기') : null, h('button', { class: 'btn', type: 'submit' }, '저장')),
    );
  });
}

export async function renderCards(root, ctx) {
  setTitle('카드·고정지출');
  const [cards, fixed, summary, accounts] = await Promise.all([
    loadCards(),
    api('/api/fixed'),
    api(`/api/summary?month=${currentMonth()}`),
    api('/api/accounts'),
  ]);
  const statusById = new Map(summary.cards.items.map((c) => [c.id, c]));

  root.append(h('div', { class: 'topbar' }, h('h1', null, '카드·통장·고정지출')));

  // 통장
  const accRows = accounts.items.map((a) =>
    h(
      'button',
      { class: 'item-row', type: 'button', onclick: () => openAccountSheet(a, () => ctx.refresh()), style: { opacity: a.include ? '1' : '0.5' } },
      h('span', { class: 'emoji-dot', 'aria-hidden': 'true' }, '🏦'),
      h('span', null,
        h('span', { class: 'title', style: { display: 'block' } }, a.name, a.owner ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, a.owner) : null, a.auto_created ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '자동') : null),
        h('span', { class: 'sub', style: { display: 'block' } }, [a.balance_at ? `${a.balance_at.slice(5, 10).replace('-', '/')} ${a.balance_at.slice(11)} 기준` : '', a.hint ? `끝자리 ${a.hint}` : '', accountKrwNote(a)].filter(Boolean).join(', '))),
      h('span', { class: 'amount', style: { fontWeight: '700' } }, accountBalance(a)),
    ),
  );
  root.append(
    h(
      'section',
      { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', null, '통장'), h('span', { class: 'sub' }, '은행 알림의 잔액으로 자동 갱신'),
        h('button', { class: 'more', type: 'button', onclick: () => openAccountSheet(null, () => ctx.refresh()) }, '+ 추가')),
      h('div', { class: 'panel' }, accRows.length ? accRows : h('div', { class: 'empty' }, h('strong', null, '통장이 없어요'), '은행 입출금 알림이 오면 자동으로 생겨요. 지금 잔고를 직접 넣어 시작해도 돼요.')),
    ),
  );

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
        h('span', { class: 'title', style: { display: 'block' } }, c.name, c.exclude ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '지출 제외') : null, c.owner ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, c.owner) : null, c.auto_created ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '결제일 확인 필요') : null),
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

  // 고정지출: 매달 소비 패턴으로 자동 정리 + 직접 추가
  const statusOf = new Map(summary.fixed.items.map((x) => [x.id, x]));
  const fixedRow = (f) => {
    const st = statusOf.get(f.id);
    const sub = [`매달 ${f.day}일`, f.type === 'income' ? '들어오는 돈' : f.category];
    if (f.last_seen) sub.push(`최근 ${Number(f.last_seen.slice(5, 7))}/${Number(f.last_seen.slice(8, 10))}`);
    let tag = null;
    if (!f.active) tag = h('span', { class: 'tag' }, f.auto ? '쉬는 중' : '꺼짐');
    else if (st) tag = h('span', { class: `tag${st.status === 'late' ? ' late' : st.status === 'due' ? ' due' : ''}` }, st.status === 'paid' ? '이번 달 냄' : st.status === 'late' ? '날짜 지남' : `D-${st.dday}`);
    return h(
      'button',
      { class: 'item-row', type: 'button', onclick: () => openFixedSheet(f, () => ctx.refresh()), style: { opacity: f.active ? '1' : '0.5' } },
      h('span', { class: 'emoji-dot', 'aria-hidden': 'true' }, emojiOf(f.category)),
      h(
        'span',
        null,
        h('span', { class: 'title', style: { display: 'block' } }, f.name, f.auto ? h('span', { class: 'tag', style: { marginLeft: '6px' } }, '자동') : null),
        h('span', { class: 'sub', style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, sub.map((x) => h('span', null, x))),
      ),
      h('span', { style: { textAlign: 'right' } }, h('span', { class: 'amount', style: { display: 'block', fontWeight: '700' } }, won(f.amount)), tag),
    );
  };
  const expenseItems = fixed.items.filter((f) => f.type === 'expense');
  const incomeItems = fixed.items.filter((f) => f.type === 'income');
  const monthlyFixed = expenseItems.filter((f) => f.active).reduce((a, f) => a + f.amount, 0);
  const autoCount = fixed.items.filter((f) => f.auto && f.active).length;

  const organize = async (button, quiet = false) => {
    if (button) button.disabled = true;
    try {
      const r = await api('/api/fixed/organize', { method: 'POST' });
      const changed = r.added.length + r.updated.length + r.paused.length + r.resumed.length;
      if (changed || !quiet) toast(r.message);
      if (changed) ctx.refresh();
    } catch (e) {
      if (!quiet) toast(e.message);
    } finally {
      if (button) button.disabled = false;
    }
  };

  const dismiss = async (c) => {
    await api('/api/fixed/dismiss', { method: 'POST', body: { keyword: c.merchant } });
    toast(`${c.merchant}은(는) 고정지출로 보지 않을게요`);
    ctx.refresh();
  };

  const organizeBtn = h('button', { class: 'btn small', type: 'button', onclick: (e) => organize(e.currentTarget) }, '소비 패턴으로 다시 정리');

  root.append(
    h(
      'section',
      { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', null, '고정지출'), monthlyFixed ? h('span', { class: 'sub' }, `한 달 ${won(monthlyFixed)}`) : null,
        h('button', { class: 'more', type: 'button', onclick: () => openFixedSheet(null, () => ctx.refresh()) }, '+ 직접 추가')),
      h('div', { class: 'panel' }, expenseItems.length ? expenseItems.map(fixedRow) : h('div', { class: 'empty' }, h('strong', null, '고정지출이 없어요'), '매달 비슷한 날짜·금액으로 나가는 결제가 3달 이상 쌓이면 자동으로 등록돼요. 월세처럼 바로 넣고 싶은 건 직접 추가하세요.')),
      incomeItems.length
        ? h('div', null, h('div', { class: 'day-head' }, h('b', null, '고정수입')), h('div', { class: 'panel' }, incomeItems.map(fixedRow)))
        : null,
      summary.fixed.candidates.map((c) =>
        h(
          'div',
          { class: 'suggest' },
          h('div', null, h('div', { style: { fontWeight: '600' } }, `${c.merchant} ${won(c.amount)}`), h('div', { class: 'small muted' }, `최근 ${c.months}달 동안 매달 ${c.day}일쯤 결제됐어요`)),
          h('div', { style: { display: 'flex', gap: '6px' } },
            h('button', { class: 'btn small ghost', type: 'button', onclick: () => dismiss(c) }, '아니에요'),
            h('button', {
              class: 'btn small', type: 'button',
              onclick: () => openFixedSheet({ id: null, name: c.merchant, type: c.type || 'expense', amount: c.amount, day: c.day, category: c.category, match_keyword: c.merchant, active: 1 }, () => ctx.refresh()),
            }, '등록')),
        ),
      ),
      h(
        'div',
        { class: 'panel pad', style: { marginTop: '12px', boxShadow: 'none', background: 'transparent', padding: '4px 2px' } },
        h('p', { class: 'small muted', style: { margin: '0 0 10px' } },
          `매일 새벽 지난 4달의 결제를 보고 고정지출을 정리해요${autoCount ? ` (지금 자동 항목 ${autoCount}개)` : ''}. 금액이 바뀌면 따라가고, 두 달 넘게 결제가 없으면 쉬게 해요. 지운 항목은 다시 등록하지 않고, 직접 고친 항목은 건드리지 않아요.`),
        organizeBtn,
      ),
    ),
  );

  // 이 화면을 처음 열 때 한 번, 조용히 최신 패턴으로 정리합니다.
  if (!organizedThisSession) {
    organizedThisSession = true;
    organize(null, true);
  }
}
