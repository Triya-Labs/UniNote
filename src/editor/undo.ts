// Ctrl+Z inside a block's text. The text lives in the store and React writes it back into the field, which empties the
// browser's own undo history after any formatting shortcut, symbol, autocomplete or Enter. So a field that edits a block
// directly steps through the store's history instead. Fields with a local draft (table cells, the title, search) keep
// the browser's undo.
import type { Block, ID } from '../types';
import { useStore, undo, redo } from '../store';
import { focusBlock } from './focus';

const LIVE_FIELD = 'textarea.rt-edit, textarea.cx-input, textarea.code-input, textarea.eq-src, textarea.ch-ta';

/** The field and its page when the element edits a block of the page directly. */
export function liveField(target: EventTarget | null): { el: HTMLTextAreaElement; pageId: ID; blockId: ID } | null {
  const el = target instanceof HTMLTextAreaElement && target.matches(LIVE_FIELD) ? target : null;
  const blockId = el?.closest<HTMLElement>('[data-block]')?.dataset.block;
  const pageId = el?.closest<HTMLElement>('.page-scroll')?.dataset.page;
  return el && blockId && pageId ? { el, pageId, blockId } : null;
}

/** Where the caret belongs after `before` became `after`: the end of what changed. */
export function changeEnd(before: string, after: string): number {
  const max = Math.min(before.length, after.length);
  let a = 0;
  while (a < max && before[a] === after[a]) a++;
  let z = 0;
  while (z < max - a && before[before.length - 1 - z] === after[after.length - 1 - z]) z++;
  return after.length - z;
}

const textOf = (b?: Block): string => String(b?.data?.text ?? b?.data?.source ?? b?.data?.code ?? b?.data?.latex ?? '');

/** Undo or redo from inside a text field, and put the caret where the change happened. */
export function stepInField(dir: 'undo' | 'redo', f: { el: HTMLTextAreaElement; pageId: ID; blockId: ID }) {
  const blocks = () => useStore.getState().pages[f.pageId]?.blocks ?? [];
  const before = blocks();
  const oldValue = f.el.value;
  if ((dir === 'undo' ? undo : redo)({ pageId: f.pageId, quiet: true }) == null) return;
  const after = blocks();
  const was = new Map(before.map((b) => [b.id, b]));
  const now = new Map(after.map((b) => [b.id, b]));
  const changed = after.find((b) => was.get(b.id) !== b);
  const resized = before.length !== after.length;

  if (now.has(f.blockId) && (!changed || changed.id === f.blockId || now.get(f.blockId) !== was.get(f.blockId))) {
    // Still in the same field once React has written the value back; otherwise ask the block to take the caret.
    requestAnimationFrame(() => {
      if (!f.el.isConnected) { focusBlock(f.blockId, 'end'); return; }
      const at = changeEnd(oldValue, f.el.value);
      if (document.activeElement !== f.el) f.el.focus({ preventScroll: true });
      if (f.el.value !== oldValue) f.el.setSelectionRange(at, at);
    });
    return;
  }
  if (changed) {
    const prev = was.get(changed.id);
    // A paragraph put back together: the caret goes to the seam, not past the text that came back.
    const seam = resized && prev && textOf(changed).startsWith(textOf(prev));
    focusBlock(changed.id, seam ? textOf(prev).length : prev ? changeEnd(textOf(prev), textOf(changed)) : 'end');
    return;
  }
  // The block being edited is gone and nothing else changed: go to the one above where it was.
  const i = before.findIndex((b) => b.id === f.blockId);
  const near = before.slice(0, i).reverse().find((b) => now.has(b.id)) ?? after[0];
  if (near) focusBlock(near.id, 'end');
}

/** The browser's Edit → Undo / Redo (and shake to undo) arrive as input events rather than keys. */
export function installNativeUndo(): () => void {
  const on = (e: InputEvent) => {
    if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') return;
    const f = liveField(e.target);
    if (!f) return;
    e.preventDefault();
    stepInField(e.inputType === 'historyUndo' ? 'undo' : 'redo', f);
  };
  window.addEventListener('beforeinput', on, true);
  return () => window.removeEventListener('beforeinput', on, true);
}
