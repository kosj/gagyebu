// 기록 추가·수정 시트 (직접 입력 / 알림 문장 붙여넣기)

import { api, confirmSheet, h, kstNowTime, kstToday, num, sheet, toast } from '../lib.js';
import { state, categoriesOf } from '../store.js';
import { ownerSelect } from './owner-field.js';

const INSTALLMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36];

export function openTxSheet(tx, preset = null, { onSaved } = {}) {
  const editing = !!tx;
  const f = {
    type: tx?.type ?? 'expense',
    amount: tx?.amount ?? '',
    merchant: tx?.merchant ?? '',
    category: tx?.category ?? null, // null = 자동 분류
    date: tx?.date ?? kstToday(),
    time: tx?.time ?? kstNowTime(),
    card_id: tx?.card_id ?? '',
    installment: tx?.installment ?? 1,
    memo: tx?.memo ?? '',
    excluded: !!tx?.excluded,
    canceled: !!tx?.canceled,
    applyToMerchant: false,
    ownerToMerchant: false,
    inbox_id: preset?.inbox_id ?? null,
    owner: tx?.owner ?? null,
  };
  const cardOwnerOf = (id) => state.cards.find((c) => c.id === Number(id))?.owner ?? null;
  const originalCategory = f.category;

  sheet(editing ? '기록 고치기' : '기록하기', (close) => {
    const body = h('div');
    let mode = preset?.text ? 'paste' : 'form';

    const tabs = editing
      ? null
      : h(
          'div',
          { class: 'seg', style: { marginBottom: '16px' }, role: 'group', 'aria-label': '입력 방식' },
          h('button', { type: 'button', 'aria-pressed': String(mode === 'form'), onclick: () => switchTo('form') }, '직접 입력'),
          h('button', { type: 'button', 'aria-pressed': String(mode === 'paste'), onclick: () => switchTo('paste') }, '알림 붙여넣기'),
        );

    function switchTo(m) {
      mode = m;
      tabs?.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === (m === 'form'))));
      draw();
    }

    // ----- 알림 붙여넣기 -----
    function pasteView() {
      const ta = h('textarea', {
        class: 'input',
        placeholder: '예) 신한카드(1234)승인 홍*동 12,500원(일시불)12/11 13:24 스타벅스 누적1,234,567원',
        'aria-label': '알림 문장',
      });
      ta.value = preset?.text ?? '';
      const result = h('div', { class: 'parse-result', role: 'status' });
      const run = async () => {
        result.textContent = '읽는 중…';
        try {
          const r = await api('/api/parse', { method: 'POST', body: { text: ta.value, title: ta.value === preset?.text ? preset?.title ?? '' : '' } });
          if (!r.ok) {
            result.textContent = `${r.reason}. 직접 입력으로 기록해 주세요.`;
            return;
          }
          const p = r.parsed;
          f.type = p.kind === 'income' ? 'income' : 'expense';
          f.amount = p.amount;
          f.merchant = p.merchant;
          f.date = p.date;
          f.time = p.time ?? f.time;
          f.installment = p.installment || 1;
          f.category = r.category;
          f.excluded = false;
          const card = state.cards.find((c) => c.issuer === p.issuer && (!p.cardHint || !c.last4 || c.last4 === p.cardHint));
          f.card_id = card?.id ?? '';
          if (p.kind === 'cancel') f.canceled = true;
          toast(p.needsAmount ? '알림에 금액이 없어요. 금액만 넣어 주세요.' : '알림을 읽었어요. 확인하고 저장해 주세요.');
          switchTo('form');
          if (p.needsAmount) setTimeout(() => body.querySelector('.amount-input')?.focus(), 80);
        } catch (e) {
          result.textContent = e.message;
        }
      };
      if (preset?.text) setTimeout(run, 50);
      return h(
        'div',
        null,
        h('label', { class: 'field' }, h('span', null, '카드·은행 알림 문장'), ta, h('span', { class: 'hint' }, '알림을 길게 눌러 복사한 뒤 붙여 넣으면 금액·가맹점·날짜를 채워 드려요.')),
        result,
        h('div', { class: 'actions' }, h('button', { class: 'btn block', type: 'button', onclick: run }, '내용 읽기')),
      );
    }

    // ----- 직접 입력 -----
    function formView() {
      const amount = h('input', {
        class: 'amount-input',
        inputmode: 'numeric',
        autocomplete: 'off',
        placeholder: '0',
        'aria-label': '금액 (원)',
        value: f.amount ? num(f.amount) : '',
        oninput: (e) => {
          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 11);
          f.amount = digits ? Number(digits) : '';
          e.target.value = digits ? num(Number(digits)) : '';
        },
      });

      const typeSeg = h(
        'div',
        { class: 'seg', role: 'group', 'aria-label': '구분' },
        ['expense', 'income'].map((t) =>
          h('button', {
            type: 'button',
            'aria-pressed': String(f.type === t),
            onclick: () => {
              if (f.type === t) return;
              f.type = t;
              f.category = null;
              draw();
            },
          }, t === 'expense' ? '지출' : '수입'),
        ),
      );

      const catGrid = h('div', { class: 'cat-grid', role: 'group', 'aria-label': '카테고리' });
      const drawCats = () => {
        catGrid.replaceChildren(
          h('button', { type: 'button', 'aria-pressed': String(f.category === null), onclick: () => { f.category = null; drawCats(); } }, h('span', null, '✨'), '자동'),
          ...categoriesOf(f.type).map((c) =>
            h('button', { type: 'button', 'aria-pressed': String(f.category === c.name), onclick: () => { f.category = c.name; drawCats(); syncRule(); } }, h('span', null, c.emoji), c.name),
          ),
        );
      };
      drawCats();

      const cardSelect = h(
        'select',
        {
          class: 'input',
          'aria-label': '결제 수단',
          onchange: (e) => {
            f.card_id = e.target.value ? Number(e.target.value) : '';
            drawInstallment();
            owner.setCardOwner(cardOwnerOf(f.card_id));
          },
        },
        h('option', { value: '' }, f.type === 'income' ? '계좌' : '현금·계좌이체'),
        state.cards.map((c) => h('option', { value: c.id, selected: Number(f.card_id) === c.id }, `${c.name}${c.kind === 'debit' ? ' (체크)' : ''}`)),
      );

      const originalOwner = f.owner ?? null;
      const ownerRuleWrap = h('div');
      const syncOwnerRule = () => {
        if (!f.merchant || (f.owner ?? null) === originalOwner) {
          ownerRuleWrap.replaceChildren();
          f.ownerToMerchant = false;
          return;
        }
        const who = !f.owner ? (cardOwnerOf(f.card_id) ? '카드 주인 따라' : '가족 공용') : f.owner === '-' ? '가족 공용' : f.owner;
        ownerRuleWrap.replaceChildren(
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.ownerToMerchant, onchange: (e) => (f.ownerToMerchant = e.target.checked) }), `'${f.merchant}' 결제는 앞으로도 ${who}(으)로`),
        );
      };
      const owner = ownerSelect(f.owner, cardOwnerOf(f.card_id), (v) => {
        f.owner = v;
        syncOwnerRule();
      });
      const instWrap = h('div');
      const drawInstallment = () => {
        const card = state.cards.find((c) => c.id === Number(f.card_id));
        if (!card || card.kind !== 'credit' || f.type !== 'expense') {
          f.installment = 1;
          instWrap.replaceChildren();
          return;
        }
        instWrap.replaceChildren(
          h(
            'label',
            { class: 'field' },
            h('span', null, '할부'),
            h('select', { class: 'input', onchange: (e) => (f.installment = Number(e.target.value)) },
              INSTALLMENTS.map((n) => h('option', { value: n, selected: f.installment === n }, n === 1 ? '일시불' : `${n}개월`))),
          ),
        );
      };
      drawInstallment();

      const ruleWrap = h('div');
      const syncRule = () => {
        if (!f.merchant || !f.category || f.category === originalCategory) {
          ruleWrap.replaceChildren();
          f.applyToMerchant = false;
          return;
        }
        ruleWrap.replaceChildren(
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.applyToMerchant, onchange: (e) => (f.applyToMerchant = e.target.checked) }), `'${f.merchant}' 기록을 앞으로도 ${f.category}(으)로 분류`),
        );
      };
      syncRule();

      const err = h('p', { class: 'small', style: { color: 'var(--seal-ink)', minHeight: '1em', margin: '0' }, role: 'alert' });

      const save = async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (!f.amount) {
          err.textContent = '금액을 적어 주세요.';
          amount.focus();
          return;
        }
        const payload = {
          type: f.type,
          amount: f.amount,
          merchant: f.merchant,
          category: f.category,
          date: f.date,
          time: f.time || null,
          card_id: f.card_id || null,
          installment: f.installment,
          memo: f.memo,
          excluded: f.excluded,
          canceled: f.canceled,
          applyToMerchant: f.applyToMerchant,
          inbox_id: f.inbox_id,
          owner: f.owner || null,
          ownerToMerchant: f.ownerToMerchant,
        };
        if (!payload.category) delete payload.category;
        try {
          if (editing) await api(`/api/transactions/${tx.id}`, { method: 'PATCH', body: payload });
          else await api('/api/transactions', { method: 'POST', body: payload });
          toast(editing ? '고쳤어요' : '기록했어요');
          close(true);
          onSaved?.();
        } catch (ex) {
          err.textContent = ex.message;
        }
      };

      const del = async () => {
        const ok = await confirmSheet('이 기록을 지울까요?', `${f.merchant || '기록'} ${num(f.amount)}원 기록이 사라지고 되돌릴 수 없어요.`, { okText: '지우기', danger: true });
        if (!ok) return;
        try {
          await api(`/api/transactions/${tx.id}`, { method: 'DELETE' });
          toast('지웠어요');
          close(true);
          onSaved?.();
        } catch (ex) {
          toast(ex.message);
        }
      };

      const asFixed = async () => {
        try {
          const day = Number(f.date.slice(8, 10));
          await api('/api/fixed', { method: 'POST', body: { name: f.merchant || f.category || '고정지출', type: f.type, amount: f.amount, day, category: f.category, match_keyword: f.merchant || null } });
          toast(`매달 ${day}일 고정${f.type === 'income' ? '수입' : '지출'}으로 등록했어요`);
          close(true);
          onSaved?.();
        } catch (ex) {
          toast(ex.message);
        }
      };

      return h(
        'form',
        { onsubmit: save, novalidate: true },
        typeSeg,
        h('label', { class: 'field', style: { marginTop: '14px' } }, h('span', null, '금액 (원)'), amount),
        h('label', { class: 'field' }, h('span', null, f.type === 'income' ? '보낸 사람·내용' : '사용처'),
          h('input', { class: 'input', value: f.merchant, maxlength: 60, placeholder: f.type === 'income' ? '예) 급여' : '예) 동네 분식집', oninput: (e) => { f.merchant = e.target.value.trim(); syncRule(); } })),
        h('div', { class: 'field' }, h('span', null, '카테고리'), catGrid),
        h('div', { class: 'row' },
          h('label', { class: 'field' }, h('span', null, '날짜'), h('input', { class: 'input', type: 'date', value: f.date, required: true, onchange: (e) => (f.date = e.target.value) })),
          h('label', { class: 'field' }, h('span', null, '시간'), h('input', { class: 'input', type: 'time', value: f.time ?? '', onchange: (e) => (f.time = e.target.value) })),
        ),
        h('label', { class: 'field' }, h('span', null, f.type === 'income' ? '받은 곳' : '결제 수단'), cardSelect),
        instWrap,
        owner.el,
        ownerRuleWrap,
        h('label', { class: 'field' }, h('span', null, '메모'), h('input', { class: 'input', value: f.memo ?? '', maxlength: 200, oninput: (e) => (f.memo = e.target.value) })),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.excluded, onchange: (e) => (f.excluded = e.target.checked) }), '분석에서 빼기 (내 계좌끼리 옮긴 돈, 카드값 출금 등)'),
        editing ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.canceled, onchange: (e) => (f.canceled = e.target.checked) }), '승인 취소된 결제') : null,
        ruleWrap,
        err,
        h('div', { class: 'actions' },
          editing ? h('button', { class: 'btn ghost', type: 'button', onclick: del }, '지우기') : null,
          h('button', { class: 'btn', type: 'submit' }, editing ? '고친 내용 저장' : '저장')),
        editing ? h('div', { style: { textAlign: 'center', marginTop: '12px' } }, h('button', { class: 'btn small ghost', type: 'button', onclick: asFixed }, '매달 나가는 돈이면: 고정지출로 등록')) : null,
      );
    }

    function draw() {
      body.replaceChildren(mode === 'paste' ? pasteView() : formView());
    }
    draw();
    return h('div', null, tabs, body);
  });
}
