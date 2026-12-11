import { animate, api, h, kstNowTime, kstToday, weekday } from '../lib.js';

export function renderLogin(root, onSuccess, configured = true) {
  const input = h('input', {
    class: 'pw',
    type: 'password',
    name: 'password',
    autocomplete: 'current-password',
    placeholder: '비밀번호',
    'aria-label': '비밀번호',
    required: true,
  });
  const err = h('div', { class: 'err', role: 'alert' });
  const stampWrap = h('div', { class: 'stamp-wrap', 'aria-hidden': 'true' });
  const button = h('button', { class: 'go', type: 'submit' }, '열기');
  const slip = h('div', { class: 'receipt-wrap' });

  const form = h('form', { onsubmit: submit }, input, button, err);
  const receipt = h(
    'div',
    { class: 'receipt' },
    h('div', { class: 'r-head' }, h('b', null, '우리집 가계부'), `${kstToday()} (${weekday(kstToday())}) ${kstNowTime()}`),
    h('hr'),
    h('div', { class: 'r-row' }, h('span', { class: 'k' }, '내용'), h('span', { class: 'v' }, '로그인')),
    h('div', { class: 'r-row' }, h('span', { class: 'k' }, '필요한 것'), h('span', { class: 'v' }, '비밀번호 1개')),
    !configured &&
      h('p', { class: 'r-note' }, '아직 비밀번호가 설정되지 않았어요. 배포할 때 APP_PASSWORD 값을 넣어 주세요 (README의 배포 안내 참고).'),
    stampWrap,
    form,
    h('div', { class: 'r-foot' }, '* 이 기기에서 30일 동안 로그인이 유지돼요'),
  );
  slip.append(receipt);
  const stage = h('div', { class: 'receipt-stage' }, slip);
  const printer = h('div', { class: 'printer busy' }, h('span', { class: 'led' }));
  root.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'slip' }, printer, stage)));

  // 영수증이 프린터에서 밀려 나오는 연출
  const feed = animate(
    slip,
    [
      { transform: 'translateY(-100%)', offset: 0 },
      { transform: 'translateY(-62%)', offset: 0.35 },
      { transform: 'translateY(-60%)', offset: 0.45 },
      { transform: 'translateY(-18%)', offset: 0.8 },
      { transform: 'translateY(0)', offset: 1 },
    ],
    { duration: 1100, easing: 'linear' },
  );
  feed.finished.then(() => {
    printer.classList.remove('busy');
    input.focus();
  });

  async function submit(e) {
    e.preventDefault();
    err.textContent = '';
    button.disabled = true;
    try {
      await api('/api/auth/login', { method: 'POST', body: { password: input.value } });
      stampWrap.replaceChildren(h('div', { class: 'stamp slam', style: { '--s': '#0a7a69' } }, '확인'));
      await new Promise((r) => setTimeout(r, 380));
      await animate(slip, [{ transform: 'translateY(0)' }, { transform: 'translateY(-115%) rotate(-2deg)' }], { duration: 420, easing: 'cubic-bezier(0.5, 0, 0.75, 0)' }).finished;
      onSuccess();
    } catch (ex) {
      err.textContent = ex.message;
      stampWrap.replaceChildren(h('div', { class: 'stamp slam' }, '불일치'));
      receipt.classList.remove('shake');
      void receipt.offsetWidth;
      receipt.classList.add('shake');
      input.select();
      button.disabled = false;
    }
  }
}
