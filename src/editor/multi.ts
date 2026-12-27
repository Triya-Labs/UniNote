// Several blocks selected at once. Shift+click or Ctrl+click on the handles, Shift+arrows on a focused block, or
// "Select blocks" in the block menu (then taps add and remove, for touch).
import { create } from 'zustand';
import type { ID } from '../types';
import { useStore } from '../store';

interface Multi { pageId: ID | null; ids: ID[]; anchor: ID | null; /** the end that Shift+arrows move */ head: ID | null; tap: boolean }
const NONE: Multi = { pageId: null, ids: [], anchor: null, head: null, tap: false };

export const useMulti = create<Multi>(() => NONE);

export const clearMulti = () => { if (useMulti.getState().ids.length || useMulti.getState().tap) useMulti.setState(NONE); };

const order = (pageId: ID) => useStore.getState().pages[pageId]?.blocks.map((b) => b.id) ?? [];

/** Add or remove one block. */
export function toggleSelected(pageId: ID, id: ID, tap?: boolean) {
  const m = useMulti.getState();
  const had = m.pageId === pageId ? m.ids : [];
  const ids = had.includes(id) ? had.filter((x) => x !== id) : [...had, id];
  if (!ids.length) { clearMulti(); return; }
  useMulti.setState({ pageId, ids, anchor: id, head: id, tap: tap ?? m.tap });
}

/** Select everything from the anchor (or `from`) to a block. */
export function selectTo(pageId: ID, id: ID, from?: ID) {
  const m = useMulti.getState();
  const all = order(pageId);
  const anchor = m.pageId === pageId && m.anchor && all.includes(m.anchor) ? m.anchor : from ?? id;
  const a = all.indexOf(anchor), b = all.indexOf(id);
  if (b < 0) return;
  useMulti.setState({ pageId, ids: all.slice(Math.min(a, b), Math.max(a, b) + 1), anchor, head: id, tap: m.tap });
}

/** Shift+arrow: grow or shrink the selection by one of the blocks on screen. Returns the block at its moving end. */
export function extendSelection(pageId: ID, from: ID, dir: -1 | 1): ID | null {
  const shown = [...document.querySelectorAll<HTMLElement>(`.page-scroll[data-page="${pageId}"] .blocks > [data-block]`)].map((e) => e.dataset.block!);
  const m = useMulti.getState();
  const head = m.pageId === pageId && m.head ? m.head : from;
  const next = shown[shown.indexOf(head) + dir];
  if (!next) return null;
  selectTo(pageId, next, from);
  return next;
}

export function selectAllBlocks(pageId: ID) {
  const ids = order(pageId);
  if (ids.length) useMulti.setState({ pageId, ids, anchor: ids[0], head: ids[ids.length - 1], tap: false });
}
