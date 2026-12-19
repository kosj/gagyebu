// 화면들이 함께 쓰는 상태
import { api, currentMonth } from './lib.js';

export const state = {
  month: currentMonth(),
  meta: null,
  cards: [],
  lastId: 0,
  printed: false, // 첫 화면의 영수증 출력 연출은 한 번만
  memberNames: [], // 카드·통장·기록에 정한 '쓰는 사람' 이름들
};

export async function loadCards() {
  const { items } = await api('/api/cards');
  state.cards = items;
  return items;
}

export function categoriesOf(type) {
  return (state.meta?.categories ?? []).filter((c) => c.type === type);
}

export function emojiOf(name) {
  return state.meta?.categories.find((c) => c.name === name)?.emoji ?? '📦';
}

export function cardName(id) {
  return state.cards.find((c) => c.id === id)?.name ?? null;
}
