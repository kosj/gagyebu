import { api, confirmSheet, copyText, h, icon, num, setTitle, toast } from '../lib.js';

function section(title, sub, ...content) {
  return h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title), sub ? h('span', { class: 'sub' }, sub) : null), ...content);
}

function guide(title, steps) {
  return h('details', { class: 'guide' }, h('summary', null, title), h('ol', null, steps.map((s) => h('li', null, s))));
}

export async function renderSettings(root, ctx) {
  setTitle('설정');
  const s = await api('/api/settings');
  root.append(h('div', { class: 'topbar' }, h('h1', null, '설정')));

  // ---------- 알림 연결 ----------
  const sampleBody = '{"title": "알림 제목", "text": "알림 내용", "app": "앱 패키지 이름"}';
  const testInput = h('textarea', { class: 'input', placeholder: '카드·은행 알림 문장을 붙여 넣으면 어떻게 읽히는지 보여 줘요 (저장은 안 돼요)', 'aria-label': '시험할 알림 문장' });
  const testOut = h('div', { class: 'parse-result', role: 'status' });
  const runTest = async () => {
    if (!testInput.value.trim()) return;
    const r = await api('/api/parse', { method: 'POST', body: { text: testInput.value } });
    if (!r.ok) {
      testOut.replaceChildren(h('p', { style: { color: 'var(--seal-ink)' } }, `읽지 못했어요: ${r.reason}`));
      return;
    }
    const p = r.parsed;
    const kind = { expense: '지출', income: '수입', cancel: '승인 취소' }[p.kind];
    const rows = [
      ['구분', kind],
      ['금액', `${num(p.amount)}원`],
      ['사용처', p.merchant || '(못 찾음)'],
      ['날짜', `${p.date} ${p.time ?? ''}`],
      ['카테고리', r.category],
      ['카드·은행', `${p.issuer ?? '(못 찾음)'}${p.cardHint ? ` ${p.cardHint}` : ''}`],
      ['할부', p.installment > 1 ? `${p.installment}개월` : '일시불'],
    ];
    testOut.replaceChildren(
      h('div', { class: 'receipt', style: { padding: '14px 16px 22px', marginTop: '6px' } }, rows.map(([k, v]) => h('div', { class: 'r-row' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)))),
    );
  };

  root.append(
    section(
      '결제 알림 연결',
      null,
      h(
        'div',
        { class: 'panel pad' },
        h('p', { style: { marginTop: '0' } }, '휴대폰의 알림 전달 앱이 아래 주소로 알림 내용을 보내면 자동으로 기록돼요.'),
        h('div', { class: 'field' }, h('span', null, '알림 받을 주소 (POST)'), h('div', { class: 'code' }, s.hookUrl)),
        h(
          'div',
          { class: 'row' },
          h('button', { class: 'btn small', type: 'button', onclick: () => copyText(s.hookUrl) }, icon('copy'), '주소 복사'),
          h(
            'button',
            {
              class: 'btn small ghost',
              type: 'button',
              onclick: async () => {
                const ok = await confirmSheet('주소를 새로 만들까요?', '지금 주소는 더 이상 받지 않아요. 휴대폰 앱에도 새 주소를 넣어 주셔야 해요.', { okText: '새로 만들기' });
                if (!ok) return;
                await api('/api/settings/token', { method: 'POST' });
                toast('새 주소를 만들었어요');
                ctx.refresh();
              },
            },
            '주소 새로 만들기',
          ),
        ),
        h('p', { class: 'small muted' }, '주소 안의 긴 문자열이 비밀번호 역할을 해요. 다른 사람과 공유하지 마세요.'),
        h('div', { class: 'field', style: { marginTop: '14px' } }, h('span', null, '보내는 내용 (JSON 예시)'), h('div', { class: 'code' }, sampleBody),
          h('span', { class: 'hint' }, 'text, message, body 중 아무 이름이나 알아들어요. 문자 그대로(text/plain)나 폼 형식으로 보내도 돼요.')),
        guide('지금 쓰는 결제 알림 포워더 앱에 연결하기', [
          ['전달 대상(웹훅/URL)에 ', h('b', null, '위 주소'), '를 넣고 방식은 ', h('b', null, 'POST'), '로 고르세요.'],
          ['본문에는 알림 ', h('b', null, '제목과 내용'), '이 들어가도록 앱의 변수(예: 제목, 내용, 앱 이름)를 넣어 주세요.'],
          ['카드사·은행·페이 앱만 전달하도록 필터를 걸면 불필요한 알림이 줄어요.'],
          ['아래 "시험해 보기"나 실제 결제로 잘 들어오는지 확인하세요. 안 읽힌 알림은 알림함에 모여요.'],
        ]),
        guide('안드로이드: MacroDroid로 앱 푸시까지 받기 (추천)', [
          ['트리거 ', h('b', null, '알림 수신'), ' → 카드사·은행·토스·카카오페이 앱을 고르세요. 요즘은 문자 대신 앱 푸시로만 오는 카드가 많아요.'],
          ['동작 ', h('b', null, 'HTTP 요청'), ' → 방식 POST, URL은 위 주소, 내용 유형 application/json.'],
          ['본문에 위 JSON 예시를 넣고, 값 자리에 매직 텍스트의 알림 제목·알림 내용·앱 이름을 넣으세요.'],
          ['휴대폰 설정에서 MacroDroid의 배터리 최적화를 꺼야 화면이 꺼져 있어도 놓치지 않아요.'],
        ]),
        guide('아이폰: 단축어 자동화 (문자 알림만 가능)', [
          ['아이폰은 다른 앱의 푸시 알림을 읽을 수 없어요. 카드사에서 ', h('b', null, '문자(SMS) 승인 알림'), '을 신청해 두세요.'],
          ['단축어 → 자동화 → 새로운 자동화 → ', h('b', null, '메시지'), ' → "메시지에 포함" 승인 → ', h('b', null, '즉시 실행'), '.'],
          ['동작 ', h('b', null, 'URL 콘텐츠 가져오기'), ' → URL은 위 주소, 방법 POST, 요청 본문 JSON, 키 text 값은 단축어 입력(메시지 내용).'],
          ['입금 알림도 받으려면 "입금"으로 자동화를 하나 더 만드세요.'],
        ]),
        h('div', { class: 'field', style: { marginTop: '16px' } }, h('span', null, '알림 문장으로 시험해 보기'), testInput),
        h('button', { class: 'btn small', type: 'button', onclick: runTest }, '어떻게 읽히는지 보기'),
        testOut,
      ),
    ),
  );

  // ---------- 예산 ----------
  const budgetInput = h('input', { class: 'input', inputmode: 'numeric', placeholder: '예) 1,500,000', value: s.budget ? num(s.budget) : '', 'aria-label': '한 달 예산 (원)' });
  budgetInput.addEventListener('input', () => {
    const d = budgetInput.value.replace(/[^\d]/g, '');
    budgetInput.value = d ? num(Number(d)) : '';
  });
  root.append(
    section(
      '한 달 예산',
      '홈 영수증에 남은 예산과 하루 쓸 수 있는 돈을 보여 줘요',
      h(
        'form',
        {
          class: 'panel pad',
          onsubmit: async (e) => {
            e.preventDefault();
            const v = budgetInput.value.replace(/[^\d]/g, '');
            await api('/api/settings', { method: 'PATCH', body: { budget: v ? Number(v) : null } });
            toast(v ? '예산을 저장했어요' : '예산을 지웠어요');
          },
        },
        h('div', { class: 'row' }, budgetInput, h('button', { class: 'btn', type: 'submit', style: { flex: '0 0 auto' } }, '저장')),
      ),
    ),
  );

  // ---------- 월급날·총급여 ----------
  const paySel = h(
    'select',
    { class: 'input', 'aria-label': '월급날' },
    h('option', { value: '' }, s.autoPayday ? `자동 (고정수입 '급여': 매달 ${s.autoPayday}일)` : '자동 (급여가 고정수입으로 잡히면 그 날짜)'),
    Array.from({ length: 31 }, (_, i) => h('option', { value: i + 1, selected: s.payday === i + 1 }, `매달 ${i + 1}일`)),
  );
  const salaryInput = h('input', { class: 'input', inputmode: 'numeric', placeholder: '예) 48,000,000', value: s.salary ? num(s.salary) : '', 'aria-label': '연 총급여 (원)' });
  salaryInput.addEventListener('input', () => {
    const d = salaryInput.value.replace(/[^\d]/g, '');
    salaryInput.value = d ? num(Number(d)) : '';
  });
  root.append(
    section(
      '월급날과 총급여',
      '홈의 "다음 월급까지", 분석의 연말정산 계산에 써요',
      h(
        'form',
        {
          class: 'panel pad',
          onsubmit: async (e) => {
            e.preventDefault();
            const sal = salaryInput.value.replace(/[^\d]/g, '');
            await api('/api/settings', { method: 'PATCH', body: { payday: paySel.value ? Number(paySel.value) : null, salary: sal ? Number(sal) : null } });
            toast('저장했어요');
          },
        },
        h('label', { class: 'field' }, h('span', null, '월급날'), paySel),
        h('label', { class: 'field' }, h('span', null, '올해 총급여 (세전 연봉, 선택)'), salaryInput, h('span', { class: 'hint' }, '연말정산 카드 공제 문턱(총급여의 25%)을 계산할 때만 써요.')),
        h('button', { class: 'btn', type: 'submit' }, '저장'),
      ),
    ),
  );

  // ---------- 비밀번호 ----------
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
  const next = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: 8, required: true });
  const next2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', minlength: 8, required: true });
  const pwErr = h('p', { class: 'small', style: { color: 'var(--seal-ink)', margin: '0 0 8px' }, role: 'alert' });
  root.append(
    section(
      '비밀번호 바꾸기',
      null,
      h(
        'form',
        {
          class: 'panel pad',
          onsubmit: async (e) => {
            e.preventDefault();
            pwErr.textContent = '';
            if (next.value !== next2.value) {
              pwErr.textContent = '새 비밀번호 두 칸이 서로 달라요.';
              return;
            }
            try {
              await api('/api/auth/password', { method: 'POST', body: { current: cur.value, next: next.value } });
              cur.value = next.value = next2.value = '';
              toast('비밀번호를 바꿨어요. 다른 기기는 로그아웃돼요.');
            } catch (ex) {
              pwErr.textContent = ex.message;
            }
          },
        },
        h('label', { class: 'field' }, h('span', null, '지금 비밀번호'), cur),
        h('label', { class: 'field' }, h('span', null, '새 비밀번호 (8자 이상)'), next),
        h('label', { class: 'field' }, h('span', null, '새 비밀번호 한 번 더'), next2),
        pwErr,
        h('button', { class: 'btn', type: 'submit' }, '비밀번호 바꾸기'),
      ),
    ),
  );

  // ---------- 데이터 ----------
  root.append(
    section(
      '데이터',
      null,
      h(
        'div',
        { class: 'panel' },
        h('a', { class: 'item-row', href: '/api/export.csv', download: true, style: { textDecoration: 'none' } }, h('span', { 'aria-hidden': 'true' }, '📄'), h('span', null, h('span', { class: 'title', style: { display: 'block' } }, '전체 기록 내려받기'), h('span', { class: 'sub' }, 'CSV 파일 (엑셀에서 열 수 있어요)')), h('span')),
        h('button', { class: 'item-row', type: 'button', onclick: () => ctx.navigate('inbox') }, h('span', { 'aria-hidden': 'true' }, '🔔'), h('span', null, h('span', { class: 'title', style: { display: 'block' } }, '알림함'), h('span', { class: 'sub' }, '받은 알림과 읽지 못한 알림 보기')), h('span')),
        h(
          'button',
          {
            class: 'item-row',
            type: 'button',
            onclick: async () => {
              await api('/api/auth/logout', { method: 'POST' });
              location.reload();
            },
          },
          h('span', { 'aria-hidden': 'true' }, '🚪'),
          h('span', { class: 'title' }, '로그아웃'),
          h('span'),
        ),
      ),
    ),
  );
}
