import { useEffect } from 'react';
import { ArrowDown, ArrowUp, ClipboardCopy, Copy, FileInput, Trash2, X } from 'lucide-react';
import { useStore, removeBlocks, moveBlocks, transferBlocks, insertBlocks, undo, openPage, toast, vaultPages } from '../store';
import { cloneBlocks } from '../blocks/defaults';
import { ask } from '../ui/Dialogs';
import type { ID } from '../types';
import { blockToMarkdown } from './markdown';
import { clearMulti, useMulti } from './multi';

const many = (n: number) => `${n} block${n === 1 ? '' : 's'}`;

function remove(pageId: ID, ids: ID[]) {
  const n = removeBlocks(pageId, ids);
  if (!n) return;
  clearMulti();
  toast(`${many(n)} deleted${n < ids.length ? `, ${ids.length - n} locked` : ''}`, { action: { label: 'Undo', run: () => { undo({ pageId, quiet: true }); } } });
}

/** What can be done with the selected blocks. */
export function MultiBar() {
  const { pageId, ids, tap } = useMulti();
  const page = useStore((s) => (pageId ? s.pages[pageId] : undefined));
  const route = useStore((s) => s.ui.route);
  const split = useStore((s) => s.ui.split);

  // Leaving the page, or a block disappearing under the selection (undo, another tab), ends or trims it.
  useEffect(() => {
    if (!pageId) return;
    const onScreen = (route.name === 'page' && route.pageId === pageId) || (split?.kind === 'page' && split.pageId === pageId);
    if (!onScreen || !page) { clearMulti(); return; }
    const here = new Set(page.blocks.map((b) => b.id));
    const left = ids.filter((id) => here.has(id));
    if (!left.length) clearMulti();
    else if (left.length !== ids.length) useMulti.setState({ ids: left });
  }, [page, route, split, pageId, ids]);

  useEffect(() => {
    if (!pageId || !ids.length) return;
    const typing = (t: EventTarget | null) => !!(t as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"],[role="dialog"]');
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      if (e.key === 'Escape') { e.preventDefault(); clearMulti(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); remove(pageId, ids); }
    };
    // Working elsewhere on the page ends the selection, except while taps are choosing blocks.
    const onDown = (e: PointerEvent) => {
      if (tap || e.shiftKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement)?.closest?.('.multi-bar, .grip, [role="dialog"], .pop, .toasts')) return;
      clearMulti();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerdown', onDown, true); };
  }, [pageId, ids, tap]);

  if (!page || !pageId || !ids.length) return null;
  const want = new Set(ids);
  const blocks = page.blocks.filter((b) => want.has(b.id));
  const first = page.blocks.findIndex((b) => want.has(b.id)), last = page.blocks.length - 1 - [...page.blocks].reverse().findIndex((b) => want.has(b.id));

  const send = async (copy: boolean) => {
    const pages = vaultPages().filter((p) => p.id !== pageId && !p.locked).sort((a, b) => b.updatedAt - a.updatedAt);
    const to = await ask({ title: `${copy ? 'Copy' : 'Move'} ${many(ids.length)} to page`, label: 'Page', options: pages.map((p) => ({ value: p.id, label: p.title || 'Untitled' })), confirm: copy ? 'Copy' : 'Move' });
    if (!to) return;
    const n = transferBlocks(pageId, ids, to, copy);
    if (!n) return;
    clearMulti();
    toast(`${many(n)} ${copy ? 'copied' : 'moved'}`, { action: { label: 'Open page', run: () => openPage(to) } });
  };
  const copyText = async () => {
    try { await navigator.clipboard.writeText(blocks.map((b) => blockToMarkdown(b, page)).filter(Boolean).join('\n\n')); toast(`${many(blocks.length)} copied as text`); }
    catch { toast('The browser did not allow copying', { tone: 'warn' }); }
  };

  return (
    <div className="multi-bar card" role="toolbar" aria-label="Selected blocks">
      <span className="small tnum multi-n">{ids.length} selected</span>
      <button className="btn icon" title="Move up" aria-label="Move up" disabled={first <= 0} onClick={() => moveBlocks(pageId, ids, first - 1)}><ArrowUp size={16} /></button>
      <button className="btn icon" title="Move down" aria-label="Move down" disabled={last >= page.blocks.length - 1} onClick={() => moveBlocks(pageId, ids, last + 2)}><ArrowDown size={16} /></button>
      <button className="btn icon" title="Duplicate" aria-label="Duplicate" onClick={() => { insertBlocks(pageId, blocks[blocks.length - 1].id, cloneBlocks(blocks)); clearMulti(); }}><Copy size={16} /></button>
      <button className="btn icon" title="Copy as text" aria-label="Copy as text" onClick={copyText}><ClipboardCopy size={16} /></button>
      <button className="btn sm outline" onClick={() => send(false)}><FileInput size={14} /> Move<span className="hide-phone"> to page</span></button>
      <button className="btn sm outline hide-phone" onClick={() => send(true)}>Copy to page</button>
      <button className="btn icon danger" title="Delete" aria-label="Delete" onClick={() => remove(pageId, ids)}><Trash2 size={16} /></button>
      <button className="btn icon" title="Done (Esc)" aria-label="Clear selection" onClick={clearMulti}><X size={16} /></button>
    </div>
  );
}
