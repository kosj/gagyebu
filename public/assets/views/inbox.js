import { api, h, icon, setTitle, toast } from '../lib.js';

const STATUS = {
  parsed: ['기록됨', ''],
  duplicate: ['중복이라 건너뜀', ''],
  unparsed: ['확인 필요', 'due'],
  ignored: ['결제 알림 아님', ''],
};

function kstTime(utc) {
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  const k = new Date(d.getTime() + 9 * 3600e3).toISOString();
  return `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))} ${k.slice(11, 16)}`;
}

export async function renderInbox(root, ctx) {
  setTitle('알림함');
  let showAll = false;
  const listEl = h('div');
  const toggle = h('button', { class: 'chip-btn', type: 'button', 'aria-pressed': 'false', onclick: () => { showAll = !showAll; toggle.setAttribute('aria-pressed', String(showAll)); load(); } }, '받은 알림 모두 보기');
  root.append(
    h('div', { class: 'topbar' }, h('button', { class: 'icon-btn', type: 'button', 'aria-label': '뒤로', onclick: () => history.back() }, icon('left')), h('h1', null, '알림함')),
    h('p', { class: 'small muted', style: { margin: '0 2px' } }, '자동으로 기록하지 못한 알림이 여기에 모여요. 결제 알림이면 눌러서 기록하고, 아니면 건너뛰세요.'),
    h('div', { class: 'chips' }, toggle),
    listEl,
  );

  async function load() {
    const { items } = await api(`/api/inbox${showAll ? '?filter=all' : ''}`);
    if (!items.length) {
      listEl.replaceChildren(h('div', { class: 'empty' }, h('strong', null, '확인할 알림이 없어요'), '들어온 알림은 모두 기록됐어요.'));
      return;
    }
    listEl.replaceChildren(
      h(
        'div',
        { class: 'panel' },
        items.map((it) => {
          const [label, cls] = STATUS[it.status] ?? [it.status, ''];
          const actionable = it.status === 'unparsed' || it.status === 'ignored';
          const text = [it.title, it.text].filter(Boolean).join('\n');
          return h(
            'div',
            { class: 'fx-row', style: { gridTemplateColumns: '1fr', gap: '6px' } },
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span', { class: `tag ${cls}` }, label), h('span', { class: 'small muted' }, kstTime(it.received_at)), it.app ? h('span', { class: 'small muted', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, it.app) : null),
            h('div', { class: 'code', style: { whiteSpace: 'pre-wrap' } }, text),
            it.note ? h('div', { class: 'small muted' }, it.note) : null,
            actionable
              ? h(
                  'div',
                  { style: { display: 'flex', gap: '8px' } },
                  h('button', { class: 'btn small', type: 'button', onclick: () => ctx.openTx(null, { text: it.text, title: it.title, inbox_id: it.id }) }, (it.note || '').startsWith('금액이 없는') ? '금액 넣고 기록' : '기록하기'),
                  it.status === 'unparsed'
                    ? h('button', {
                        class: 'btn small ghost',
                        type: 'button',
                        onclick: async () => {
                          await api(`/api/inbox/${it.id}`, { method: 'PATCH', body: { status: 'ignored' } });
                          toast('건너뛰었어요');
                          load();
                        },
                      }, '건너뛰기')
                    : null,
                )
              : null,
          );
        }),
      ),
    );
  }
  await load();
}
