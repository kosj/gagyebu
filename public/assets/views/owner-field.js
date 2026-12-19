// '쓰는 사람' 입력: 카드·통장에는 이름 칸, 기록에는 '카드 따라 / 사람 / 가족 공용' 선택
import { h } from '../lib.js';
import { state } from '../store.js';

const SUGGEST = ['딸', '아들', '배우자', '본인'];

function suggestions() {
  return [...new Set([...state.memberNames, ...SUGGEST])];
}

/** 카드·통장용: 비우면 가족 공용 */
export function ownerInput(value, onChange, hint) {
  const id = `owners-${Math.random().toString(36).slice(2, 8)}`;
  return h(
    'label',
    { class: 'field' },
    h('span', null, '쓰는 사람 (선택)'),
    h('input', { class: 'input', value: value ?? '', maxlength: 20, list: id, placeholder: '예) 딸', autocomplete: 'off', oninput: (e) => onChange(e.target.value.trim() || null) }),
    h('datalist', { id }, suggestions().map((n) => h('option', { value: n }))),
    h('span', { class: 'hint' }, hint),
  );
}

/**
 * 기록용: ''(카드 주인을 따름) / 이름 / '-'(가족 공용).
 * cardOwner 는 지금 고른 카드의 주인 (없으면 null).
 */
export function ownerSelect(value, cardOwner, onChange) {
  const wrap = h('div', { class: 'field' });
  let typing = false;
  const draw = () => {
    const names = suggestions();
    const custom = value && value !== '-' && !names.includes(value);
    const sel = h(
      'select',
      {
        class: 'input',
        'aria-label': '누구 지출',
        onchange: (e) => {
          if (e.target.value === '__new') {
            typing = true;
            draw();
            wrap.querySelector('input')?.focus();
            return;
          }
          typing = false;
          value = e.target.value;
          onChange(value || null);
          draw();
        },
      },
      h('option', { value: '', selected: !value && !typing }, cardOwner ? `카드 따라 (${cardOwner})` : '가족 공용'),
      names.map((n) => h('option', { value: n, selected: value === n }, n)),
      custom ? h('option', { value, selected: true }, value) : null,
      cardOwner ? h('option', { value: '-', selected: value === '-' }, '가족 공용 (카드 주인과 상관없이)') : null,
      h('option', { value: '__new', selected: typing }, '다른 이름 적기…'),
    );
    wrap.replaceChildren(
      ...[
      h('span', null, '누구 지출'),
      sel,
      typing
        ? h('input', {
            class: 'input',
            maxlength: 20,
            placeholder: '이름',
            style: { marginTop: '8px' },
            onchange: (e) => {
              value = e.target.value.trim();
              typing = false;
              onChange(value || null);
              draw();
            },
          })
        : null,
      ].filter(Boolean),
    );
  };
  draw();
  return { el: wrap, setCardOwner: (o) => { cardOwner = o; draw(); } };
}
