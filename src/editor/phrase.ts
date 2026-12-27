// The phrase last selected inside a block. Opening the block menu takes the focus, and with it the selection, so the
// menu asks here what was selected a moment ago.
import type { ID } from '../types';

let last: { blockId: ID; text: string; start: number; end: number } | null = null;

export function installPhrase(): () => void {
  const on = () => {
    const el = document.activeElement;
    if (!(el instanceof HTMLTextAreaElement) || !el.matches('.rt-edit')) return;
    const blockId = el.closest<HTMLElement>('[data-block]')?.dataset.block;
    if (!blockId) return;
    const { selectionStart: start, selectionEnd: end } = el;
    last = end > start ? { blockId, text: el.value, start, end } : null;
  };
  document.addEventListener('selectionchange', on);
  return () => document.removeEventListener('selectionchange', on);
}

/** The phrase selected in a block, with the text around it; null when nothing was. */
export const phraseIn = (blockId: ID) => (last?.blockId === blockId && last.text.slice(last.start, last.end).trim() ? last : null);
