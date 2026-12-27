// Pasting and dropping into a page. Blocks with their own handling (images, attachments, table cells) prevent the default
// first; everything else on a page arrives here.
import type { Block, ID, Page } from '../types';
import {
  useStore, canWrite, canEditBlock, canEditPage, signatureIndex, lockedNotice, insertBlocks, rewriteBlocks, breakUndo,
  currentPageId, settings, toast, setUI
} from '../store';
import { makeBlock } from '../blocks/defaults';
import { filesToBlocks } from '../util/files';
import { focusBlock } from './focus';
import { textToBlocks } from './paste';

const DRAG_BLOCK = 'application/x-uninote-block';
const pageOf = (id: ID): Page | undefined => useStore.getState().pages[id];
const isEmptyText = (b?: Block) => b?.type === 'text' && !String(b.data.text ?? '').trim();

// ------------------------------------------------------------------ where it goes

interface Spot { pageId: ID; blockId: ID | null; before?: boolean }

/** The page and block under an event target. The body counts as the open page (nothing focused). */
function spotOf(target: EventTarget | null, clientY?: number): Spot | null {
  const el = target instanceof Element ? target : null;
  const scroll = el?.closest<HTMLElement>('.page-scroll');
  if (!scroll) {
    const s = useStore.getState();
    const pageId = currentPageId(s);
    if (clientY !== undefined || el !== document.body || !pageId) return null;
    if (s.ui.searchOpen || s.ui.captureOpen || s.ui.newPageOpen || s.ui.printPageId || s.ui.locked || document.querySelector('[role="dialog"]')) return null;
    return { pageId, blockId: null };
  }
  const pageId = scroll.dataset.page!;
  const shell = el!.closest<HTMLElement>('[data-block]');
  if (shell) {
    const r = shell.getBoundingClientRect();
    return { pageId, blockId: shell.dataset.block!, before: clientY !== undefined && clientY < r.top + r.height / 2 };
  }
  // Title and header fields: the top of the page.
  if (el!.closest('.page-head')) return { pageId, blockId: pageOf(pageId)?.blocks[0]?.id ?? null, before: true };
  return { pageId, blockId: null };
}

/** Put blocks at a spot: in place of an empty paragraph there, else beside the block, else at the end of the page. */
function place(spot: Spot, blocks: Block[], label: string): boolean {
  const p = pageOf(spot.pageId);
  if (!p) return false;
  if (p.locked) { lockedNotice(p.id); return false; }
  if (!canWrite()) return false;
  const at = spot.blockId ? p.blocks.findIndex((b) => b.id === spot.blockId) : p.blocks.length - 1;
  const target = p.blocks[at];
  if (target && isEmptyText(target) && canEditBlock(p, target)) {
    return rewriteBlocks(p.id, label, (bs) => bs.flatMap((b) => (b.id === target.id ? blocks : [b])));
  }
  if (spot.before && at >= 0 && canEditPage(p) && at > signatureIndex(p)) {
    return rewriteBlocks(p.id, label, (bs) => [...bs.slice(0, at), ...blocks, ...bs.slice(at)]);
  }
  const count = p.blocks.length;
  insertBlocks(p.id, spot.blockId, blocks);
  return pageOf(p.id)!.blocks.length > count;
}

/** After blocks that hold no caret of their own, carry on writing in a paragraph below. */
function writeBelow(pageId: ID, afterId: ID) {
  const p = pageOf(pageId)!;
  const i = p.blocks.findIndex((b) => b.id === afterId);
  const next = p.blocks[i + 1];
  if (next?.type === 'text' && canEditBlock(p, next)) focusBlock(next.id, 'start');
  else setUI({ flashBlockId: afterId });
}

// ------------------------------------------------------------------ files

async function insertFiles(spot: Spot, files: File[], via: 'paste' | 'drop') {
  const p = pageOf(spot.pageId);
  if (!p || !files.length) return;
  if (p.locked) { lockedNotice(p.id); return; }
  if (!canWrite()) return;
  const { blocks, stored } = await filesToBlocks(files.map((f) => ({ blob: f, name: f.name || (f.type.startsWith('image/') ? 'image.png' : 'file'), type: f.type })));
  if (stored < files.length) toast(stored ? `${files.length - stored} of ${files.length} files could not be added` : 'That file could not be added', { tone: 'warn' });
  if (!blocks.length) return;
  const last = blocks[blocks.length - 1].id;
  if (via === 'paste' && canEditPage(p)) {
    // Keep writing after a pasted picture when it lands at the end of the page.
    const now = pageOf(p.id);
    const at = spot.blockId ? now?.blocks.findIndex((b) => b.id === spot.blockId) ?? -1 : -1;
    if (now && (at < 0 || at === now.blocks.length - 1)) blocks.push(makeBlock('text'));
  }
  if (place(spot, blocks, blocks.length === 1 ? 'Add block' : 'Add blocks')) writeBelow(p.id, last);
}

// ------------------------------------------------------------------ text

/** Split the paragraph at the caret and put the pasted blocks in between, as one undo step. */
function insertAtCaret(p: Page, target: Block, el: HTMLTextAreaElement, blocks: Block[]) {
  const text = el.value;
  const before = text.slice(0, el.selectionStart), after = text.slice(el.selectionEnd);
  const out = blocks.slice();
  const isPara = (b?: Block) => b?.type === 'text' && b.data.variant === 'p' && !b.data.indent;
  const now = Date.now();
  const edited = (b: Block, data: any): Block => ({ ...b, data: { ...b.data, ...data }, updatedAt: now, changed: p.statusLog.length > 0 ? true : b.changed });
  // Text before the caret stays where it is; a first pasted paragraph continues it.
  if (before.trim()) {
    if (isPara(out[0])) out[0] = edited(target, { text: before + out[0].data.text });
    else out.unshift(edited(target, { text: before.trimEnd() }));
  } else if (out[0].type === 'text') out[0] = edited(target, { indent: undefined, ...out[0].data });

  let last = out[out.length - 1];
  let caret: { id: ID; where: number | 'start' } | null = null;
  if (last.type === 'text') {
    caret = { id: last.id, where: last.data.text.length };
    if (after.trim()) out[out.length - 1] = { ...last, data: { ...last.data, text: last.data.text + after } };
  } else if (after.trim()) {
    const rest = makeBlock('text', { ...target.data, text: after.trimStart() });
    out.push(rest);
    caret = { id: rest.id, where: 'start' };
  } else if (p.blocks[p.blocks.length - 1].id === target.id) {
    const rest = makeBlock('text');
    out.push(rest);
    caret = { id: rest.id, where: 'start' };
  }
  last = out[out.length - 1];
  if (!rewriteBlocks(p.id, 'Paste', (bs) => bs.flatMap((b) => (b.id === target.id ? out : [b])))) return;
  if (caret) focusBlock(caret.id, caret.where);
  else writeBelow(p.id, last.id);
}

let rawPasteAt = 0;

function onPaste(e: ClipboardEvent) {
  const data = e.clipboardData;
  if (e.defaultPrevented || !data) return;
  const spot = spotOf(e.target);
  if (!spot) return;
  const text = data.getData('text/plain');
  const files = [...data.files];
  // A copied file also offers its name as text; a copied spreadsheet range also offers a picture of itself.
  const names = new Set(files.map((f) => f.name));
  if (files.length && (!text.trim() || text.trim().split(/\r?\n/).every((l) => names.has(l.trim().split(/[\\/]/).pop()!)))) {
    e.preventDefault();
    void insertFiles(spot, files, 'paste');
    return;
  }

  const field = (e.target as Element).closest('input,textarea,select,[contenteditable="true"]');
  const p = pageOf(spot.pageId);
  const target = p?.blocks.find((b) => b.id === spot.blockId);
  if (field && !(field.matches('textarea.rt-edit') && target?.type === 'text')) return;
  breakUndo(); // a paste is its own undo step
  const raw = Date.now() - rawPasteAt < 1000; // Ctrl+Shift+V: exactly as copied
  const el = field as HTMLTextAreaElement | null;
  const got = raw ? null : textToBlocks({
    text, html: data.getData('text/html'), vscode: data.getData('vscode-editor-data'),
    emptyLine: !el || !el.value.trim(), decimal: settings().decimal
  });
  if (!got) {
    if (el || !text.trim()) return; // the browser puts a plain paragraph in at the caret
    e.preventDefault();
    const b = makeBlock('text', { text: text.trim(), variant: 'p' });
    if (place(spot, [b], 'Paste')) focusBlock(b.id, 'end');
    return;
  }
  e.preventDefault();
  if (el && p && target) insertAtCaret(p, target, el, got.blocks);
  else if (place(spot, got.blocks, 'Paste')) writeBelow(spot.pageId, got.blocks[got.blocks.length - 1].id);
  if (got.skippedImages) toast('Pictures inside pasted text are not included. Copy and paste them one at a time.', { tone: 'warn' });
}

// ------------------------------------------------------------------ install

/** Page-wide paste and file drop. Returns the function that removes it. */
export function installTransfer(): () => void {
  let ours = false; // a drag that started inside the app (a photo on the page) is not a file to add
  let marked: Element | null = null;
  const mark = (el: Element | null) => {
    if (el === marked) return;
    marked?.classList.remove('file-over');
    el?.classList.add('file-over');
    marked = el;
  };
  const hasFiles = (e: DragEvent) => !ours && !!e.dataTransfer?.types.includes('Files') && !e.dataTransfer.types.includes(DRAG_BLOCK);
  const onStart = () => { ours = true; };
  const onEnd = () => { ours = false; mark(null); };
  const onOver = (e: DragEvent) => {
    if (e.defaultPrevented || !hasFiles(e)) { mark(null); return; }
    // Always prevented: a file let go outside a page would otherwise replace the app with that file.
    e.preventDefault();
    const spot = spotOf(e.target, e.clientY);
    e.dataTransfer!.dropEffect = spot ? 'copy' : 'none';
    mark(spot ? (e.target as Element).closest('[data-block], .page-scroll') : null);
  };
  const onLeave = (e: DragEvent) => { if (!e.relatedTarget) mark(null); };
  const onDrop = (e: DragEvent) => {
    mark(null);
    if (e.defaultPrevented || !hasFiles(e)) return;
    e.preventDefault();
    const spot = spotOf(e.target, e.clientY);
    if (!spot) return;
    const items = [...(e.dataTransfer!.items ?? [])].filter((i) => i.kind === 'file');
    const folders = items.filter((i) => i.webkitGetAsEntry?.()?.isDirectory).length;
    const files = items.length ? items.filter((i) => !i.webkitGetAsEntry?.()?.isDirectory).map((i) => i.getAsFile()).filter((f): f is File => !!f) : [...e.dataTransfer!.files];
    if (folders) toast('Folders can’t be added to a page. Drop the files themselves.', { tone: 'warn' });
    void insertFiles(spot, files, 'drop');
  };
  const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') rawPasteAt = Date.now(); };
  window.addEventListener('paste', onPaste);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('dragstart', onStart, true);
  window.addEventListener('dragend', onEnd, true);
  window.addEventListener('dragover', onOver);
  window.addEventListener('dragleave', onLeave);
  window.addEventListener('drop', onDrop);
  return () => {
    window.removeEventListener('paste', onPaste);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('dragstart', onStart, true);
    window.removeEventListener('dragend', onEnd, true);
    window.removeEventListener('dragover', onOver);
    window.removeEventListener('dragleave', onLeave);
    window.removeEventListener('drop', onDrop);
  };
}
