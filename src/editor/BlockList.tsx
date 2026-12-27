import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GripVertical, Plus, MessageSquare, BookMarked, Link2, Copy, ArrowUp, ArrowDown, Trash2, History, Repeat2,
  Maximize2, Lock, FileInput, ClipboardCopy, Scissors
} from 'lucide-react';
import type { Block, ID, Page } from '../types';
import type { BlockCtx, FocusWhere } from './types';
import { BLOCKS, BLOCK_LIST } from './registry';
import {
  useStore, updateBlock, canEditBlock, setUI, moveBlock, moveBlockBy, removeBlock, duplicateBlock, replaceBlock,
  patchBlock, toast, addComment, transferBlock, vaultPages, insertBlock
} from '../store';
import { Menu, type MenuEntry } from '../ui/Popover';
import { openSlash } from './slash';
import { pendingWhere, focusBlock } from './focus';
import { pickSource } from '../features/sources/SourcePicker';
import { SourceChip } from '../features/sources/SourceChip';
import { MarginInk } from '../features/ink/MarginInk';
import { ask } from '../ui/Dialogs';
import { blockToMarkdown } from './markdown';
import { copyBlockRich, copyBlockImage } from '../features/export';

/** Renders the blocks of a page. */
export function BlockList({ page, editable, embedded = false }: { page: Page; editable: boolean; embedded?: boolean }) {
  const focusId = useStore((s) => s.ui.focusBlockId);
  const flashId = useStore((s) => s.ui.flashBlockId);
  const [drop, setDrop] = useState<{ id: ID; after: boolean } | null>(null);

  const { visible, eqNums, listNums } = useMemo(() => {
    const eqNums = new Map<ID, number>();
    const listNums = new Map<ID, number>();
    const visible: Block[] = [];
    let eq = 0, li = 0, collapsed = false;
    for (const b of page.blocks) {
      if (b.type === 'equation' && b.data.numbered) eqNums.set(b.id, ++eq);
      if (b.type === 'text' && b.data.variant === 'numbered') listNums.set(b.id, ++li);
      else if (!(b.type === 'text' && b.data.variant === 'numbered')) li = 0;
      if (b.type === 'section') collapsed = !!b.data.collapsed;
      else if (collapsed) continue;
      visible.push(b);
    }
    return { visible, eqNums, listNums };
  }, [page.blocks]);

  // Only blocks being moved; dropped files are handled for the whole page (editor/transfer.ts).
  const onDrop = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('application/x-uninote-block')) return;
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/x-uninote-block');
    setDrop(null);
    if (!raw || !drop) return;
    const { pageId, blockId } = JSON.parse(raw);
    if (pageId === page.id) {
      const from = page.blocks.findIndex((b) => b.id === blockId);
      let to = page.blocks.findIndex((b) => b.id === drop.id) + (drop.after ? 1 : 0);
      if (from < to) to--;
      moveBlock(page.id, blockId, to);
    } else {
      // Dragged from the other side of a split view.
      transferBlock(pageId, blockId, page.id, e.altKey);
      const nb = useStore.getState().pages[page.id].blocks;
      const at = nb.findIndex((b) => b.id === drop.id) + (drop.after ? 1 : 0);
      moveBlock(page.id, nb.at(-1)!.id, at);
    }
  };

  return (
    <div className="blocks" onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-uninote-block')) e.preventDefault(); }} onDrop={onDrop} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrop(null); }}>
      {visible.map((b, i) => (
        <BlockShell
          key={b.id}
          block={b}
          page={page}
          pageEditable={editable}
          focus={focusId === b.id ? (pendingWhere.get(b.id) ?? 'end') : null}
          flash={flashId === b.id}
          ctx={{ index: i, equationNumbers: eqNums, listNumber: listNums.get(b.id), embedded }}
          dropMark={drop?.id === b.id ? (drop.after ? 'after' : 'before') : null}
          setDrop={setDrop}
        />
      ))}
      {editable && !embedded && <TailClick page={page} />}
    </div>
  );
}

/** Clicking below the last block focuses it (if empty text) or adds a new text block. */
function TailClick({ page }: { page: Page }) {
  return (
    <div
      className="blocks-tail"
      onClick={() => {
        const last = page.blocks.at(-1);
        if (last && last.type === 'text' && !last.data.text) focusBlock(last.id, 'end');
        else insertBlock(page.id, last?.id ?? null, 'text');
      }}
    />
  );
}

interface ShellProps {
  block: Block;
  page: Page;
  pageEditable: boolean;
  focus: FocusWhere | null;
  flash: boolean;
  ctx: BlockCtx;
  dropMark: 'before' | 'after' | null;
  setDrop: (d: { id: ID; after: boolean } | null) => void;
}

const BlockShell = memo(function BlockShell({ block, page, pageEditable, focus, flash, ctx, dropMark, setDrop }: ShellProps) {
  const def = BLOCKS[block.type];
  const ref = useRef<HTMLDivElement>(null);
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  const editable = pageEditable && canEditBlock(page, block);
  const comments = page.comments.filter((c) => c.blockId === block.id && !c.resolved).length;
  const update = useCallback((patch: any) => updateBlock(page.id, block.id, patch), [page.id, block.id]);
  const clearFocus = useCallback(() => {
    pendingWhere.delete(block.id);
    if (useStore.getState().ui.focusBlockId === block.id) setUI({ focusBlockId: null });
  }, [block.id]);

  useEffect(() => {
    if (!flash || !ref.current) return;
    ref.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = setTimeout(() => setUI({ flashBlockId: null }), 2200);
    return () => clearTimeout(t);
  }, [flash]);

  // Keys that work on every block type: Alt+↑/↓ move, Ctrl+D duplicates, Delete/Backspace on the shell itself removes.
  // Blocks with their own editors (text, calc) handle Alt+↑/↓ themselves and prevent the default, so nothing runs twice.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.nativeEvent.defaultPrevented || !editable || ctx.embedded) return;
    const mod = e.ctrlKey || e.metaKey;
    const shell = e.currentTarget;
    const onShell = e.target === shell;
    if (e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      e.stopPropagation();
      const was = document.activeElement as HTMLElement | null;
      moveBlockBy(page.id, block.id, e.key === 'ArrowUp' ? -1 : 1);
      // Moving the node in the DOM drops focus; put it back where it was.
      requestAnimationFrame(() => {
        const el = was && shell.contains(was) ? was : shell;
        if (document.activeElement !== el) el.focus({ preventScroll: true });
        shell.scrollIntoView({ block: 'nearest' });
      });
    } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      e.stopPropagation();
      duplicateBlock(page.id, block.id);
    } else if (onShell && e.key === 'Enter') {
      // Enter on the outline steps into the block's first control (the text, a cell, a button).
      const first = shell.querySelector<HTMLElement>('.block-body :is(textarea,input,select,button:not([disabled]),[tabindex="0"],[contenteditable="true"])');
      if (first) { e.preventDefault(); first.focus(); }
    } else if (onShell && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      const next = (shell.previousElementSibling ?? shell.nextElementSibling) as HTMLElement | null;
      removeBlock(page.id, block.id, { focusPrev: true });
      requestAnimationFrame(() => { if (document.activeElement === document.body && next?.classList.contains('block')) next.focus(); });
    }
  };

  if (!def) return <div className="block-missing">Unknown block “{block.type}”</div>;
  const Comp = def.Component;
  const wide = block.wide ?? def.wide ?? false;

  return (
    <div
      ref={ref}
      id={'b-' + block.id}
      data-block={block.id}
      data-type={block.type}
      tabIndex={ctx.embedded ? undefined : 0}
      aria-label={ctx.embedded ? undefined : `${def.label} block`}
      onKeyDown={onKeyDown}
      className={
        'block' + (wide ? ' wide' : '') + (flash ? ' flash' : '') + (dropMark ? ' drop-' + dropMark : '') +
        (menuAt ? ' menu-open' : '') + (!editable && pageEditable ? ' locked' : '')
      }
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-uninote-block')) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setDrop({ id: block.id, after: e.clientY > r.top + r.height / 2 });
      }}
      onPointerDown={(e) => {
        // Long-press replaces right-click on touch screens.
        if (e.pointerType !== 'touch' || (e.target as HTMLElement).closest('textarea,input,canvas,svg,button,a')) return;
        const x = e.clientX, y = e.clientY, el = e.currentTarget;
        const t = setTimeout(() => { setMenuAt(el.querySelector('.grip') as HTMLElement ?? el); navigator.vibrate?.(10); }, 550);
        const cancel = (ev: PointerEvent) => {
          if (ev.type === 'pointermove' && Math.hypot(ev.clientX - x, ev.clientY - y) < 8) return;
          clearTimeout(t);
          window.removeEventListener('pointermove', cancel);
          window.removeEventListener('pointerup', cancel);
          window.removeEventListener('pointercancel', cancel);
        };
        window.addEventListener('pointermove', cancel);
        window.addEventListener('pointerup', cancel);
        window.addEventListener('pointercancel', cancel);
      }}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('textarea,input,canvas,svg')) return;
        e.preventDefault();
        setMenuAt(e.currentTarget.querySelector('.grip') as HTMLElement);
      }}
    >
      {!ctx.embedded && (
        <div className="gutter">
          {pageEditable && (
            <button className="gbtn" title="Insert block below" aria-label="Insert block below" onClick={(e) => openSlash(page.id, block.id, e.currentTarget, 'after')}>
              <Plus size={15} />
            </button>
          )}
          <button
            className="gbtn grip"
            draggable={editable}
            title="Drag to move · click for menu"
            aria-label="Block menu"
            onDragStart={(e) => {
              e.dataTransfer.setData('application/x-uninote-block', JSON.stringify({ pageId: page.id, blockId: block.id }));
              e.dataTransfer.effectAllowed = 'move';
              const el = ref.current!;
              e.dataTransfer.setDragImage(el, 20, 16);
              el.classList.add('dragging');
            }}
            onDragEnd={() => { ref.current?.classList.remove('dragging'); setDrop(null); }}
            onClick={(e) => setMenuAt(e.currentTarget)}
          >
            <GripVertical size={15} />
          </button>
        </div>
      )}
      <div className="block-body">
        <Comp block={block} page={page} editable={editable} update={update} focus={editable ? focus : null} clearFocus={clearFocus} ctx={ctx} />
      </div>
      {!ctx.embedded && (
        <div className="bmargin">
          {block.changed && <span className="changed-dot" title="Changed since last revision" />}
          {!editable && pageEditable && <Lock size={12} className="muted" aria-label="Locked by signature" />}
          {block.sources?.map((s, i) => (
            <span key={i} className="bm-src"><SourceChip sourceId={s.sourceId} locator={s.locator} /></span>
          ))}
          {comments > 0 && (
            <button className="bm-comment" onClick={() => setUI({ contextOpen: true, contextTab: 'comments', flashBlockId: block.id })} title={`${comments} comment(s)`}>
              <MessageSquare size={12} /> {comments}
            </button>
          )}
          <MarginInk page={page} block={block} editable={!page.locked} />
        </div>
      )}
      {menuAt && <BlockMenu anchor={menuAt} page={page} block={block} editable={editable} onClose={() => setMenuAt(null)} />}
    </div>
  );
});

function BlockMenu({ anchor, page, block, editable, onClose }: { anchor: HTMLElement; page: Page; block: Block; editable: boolean; onClose: () => void }) {
  const idx = page.blocks.findIndex((b) => b.id === block.id);
  const isWide = block.wide ?? BLOCKS[block.type]?.wide ?? false;
  const turnInto: MenuEntry[] = BLOCK_LIST.filter((d) => d.type !== block.type || d.presets).flatMap((d) => [
    { label: d.label, icon: d.icon, onSelect: () => turn(d.type) },
    ...(d.presets ?? []).map((p) => ({ label: p.label, icon: p.icon ?? d.icon, onSelect: () => turn(d.type, p.data) }))
  ]).slice(0, 40);

  function turn(type: any, data?: any) {
    const text = block.data.text ?? block.data.code ?? block.data.caption ?? '';
    const carry: any = {};
    if (['text', 'callout', 'quote', 'chemistry'].includes(type)) carry.text = text;
    if (type === 'code') carry.code = text;
    if (type === 'checklist' && text) carry.items = text.split('\n').map((t: string) => ({ id: Math.random().toString(36).slice(2, 14), text: t, done: false }));
    if (type === 'calc' && block.type === 'text') carry.source = text;
    if (type === 'text' && block.type === 'calc') carry.text = block.data.source;
    replaceBlock(page.id, block.id, type, { ...carry, ...data });
  }

  const items: MenuEntry[] = [
    { heading: BLOCKS[block.type]?.label ?? block.type },
    { label: 'Link to this block', icon: Link2, sub: 'Copies a (( )) reference', onSelect: () => { navigator.clipboard?.writeText(`((${block.id}))`); toast('Block link copied — paste it in any text'); } },
    {
      label: 'Add a source', icon: BookMarked, disabled: !editable, onSelect: async () => {
        const r = await pickSource(anchor);
        if (r) patchBlock(page.id, block.id, { sources: [...(block.sources ?? []), r] });
      }
    },
    {
      label: 'Add a comment', icon: MessageSquare, onSelect: async () => {
        const t = await ask({ title: 'Comment on this block', placeholder: 'Write a comment…', confirm: 'Comment' });
        if (t) { addComment(page.id, t, block.id); setUI({ contextOpen: true, contextTab: 'comments' }); }
      }
    },
    { label: 'Turn into', icon: Repeat2, disabled: !editable, children: turnInto as any },
    { label: 'Show history', icon: History, onSelect: () => setUI({ contextOpen: true, contextTab: 'history', flashBlockId: block.id }) },
    '-',
    { label: 'Duplicate', icon: Copy, kbd: 'Ctrl+D', disabled: !editable, onSelect: () => duplicateBlock(page.id, block.id) },
    { label: 'Move up', icon: ArrowUp, kbd: 'Alt+↑', disabled: !editable || idx === 0, onSelect: () => moveBlockBy(page.id, block.id, -1) },
    { label: 'Move down', icon: ArrowDown, kbd: 'Alt+↓', disabled: !editable || idx === page.blocks.length - 1, onSelect: () => moveBlockBy(page.id, block.id, 1) },
    {
      label: 'Move to page…', icon: FileInput, disabled: !editable, onSelect: async () => {
        const pages = vaultPages().filter((p) => p.id !== page.id && !p.locked).sort((a, b) => b.updatedAt - a.updatedAt);
        const id = await ask({ title: 'Move block to page', label: 'Page', options: pages.map((p) => ({ value: p.id, label: p.title || 'Untitled' })), confirm: 'Move' });
        if (id) { transferBlock(page.id, block.id, id); toast('Block moved'); }
      }
    },
    {
      label: 'Copy as', icon: ClipboardCopy, children: [
        { label: 'Rich content', onSelect: () => copyBlockRich(page, block.id) },
        { label: 'Image', onSelect: () => copyBlockImage(page, block.id) },
        { label: 'Markdown', onSelect: () => { navigator.clipboard?.writeText(blockToMarkdown(block, page)); toast('Copied as Markdown'); } },
        { label: 'Plain source', onSelect: () => { navigator.clipboard?.writeText(plainSource(block)); toast('Copied source'); } },
        { label: 'JSON', onSelect: () => { navigator.clipboard?.writeText(JSON.stringify(block, null, 2)); toast('Copied as JSON'); } }
      ]
    },
    { label: isWide ? 'Normal width' : 'Full width', icon: Maximize2, disabled: !editable, onSelect: () => patchBlock(page.id, block.id, { wide: !isWide }) },
    { label: block.keepWhole ? 'Allow page break inside' : 'Keep whole when printing', icon: Scissors, disabled: !editable, onSelect: () => patchBlock(page.id, block.id, { keepWhole: !block.keepWhole }) },
    '-',
    { label: 'Delete', icon: Trash2, danger: true, kbd: 'Del', disabled: !editable, onSelect: () => removeBlock(page.id, block.id) }
  ];
  return <Menu anchor={anchor} items={items} onClose={onClose} width={250} />;
}

function plainSource(b: Block): string {
  const d = b.data;
  return d.source ?? d.latex ?? d.code ?? d.text ?? d.caption ?? JSON.stringify(d);
}
