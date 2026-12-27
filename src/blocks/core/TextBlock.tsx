import { useRef } from 'react';
import type { BlockProps } from '../../editor/types';
import type { TextData, TextVariant, BlockType } from '../../types';
import { RichText, type RichTextHandle } from '../../editor/RichText';
import { caretLine } from '../../util/caret';
import {
  useStore, insertBlock, updateBlock, removeBlock, replaceBlock, setUI, moveBlockBy, groupUndo, breakUndo
} from '../../store';
import { openSlash } from '../../editor/slash';
import { focusBlock } from '../../editor/focus';

const PLACEHOLDER: Record<TextVariant, string> = {
  p: "Type '/' for blocks, '=' for a calculation, [[ to link",
  h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', h5: 'Heading 5', h6: 'Heading 6',
  bullet: 'List item', numbered: 'List item'
};

// Markdown shortcuts typed at the start of a line, triggered by space.
const SHORTCUTS: [RegExp, (m: RegExpExecArray) => { type: BlockType; data?: any } | { variant: TextVariant }][] = [
  [/^(#{1,6})$/, (m) => ({ variant: ('h' + m[1].length) as TextVariant })],
  [/^[-*+•]$/, () => ({ variant: 'bullet' })],
  [/^1[.)]$/, () => ({ variant: 'numbered' })],
  [/^\[\s?\]$/, () => ({ type: 'checklist' })],
  [/^\[x\]$/, () => ({ type: 'checklist', data: { items: [{ id: crypto.randomUUID().slice(0, 12), text: '', done: true }] } })],
  [/^>$/, () => ({ type: 'quote' })],
  [/^```(\w*)$/, (m) => ({ type: 'code', data: { code: '', language: m[1] || 'python' } })],
  [/^\$\$$/, () => ({ type: 'equation' })],
  [/^---$/, () => ({ type: 'section' })],
  [/^!$/, () => ({ type: 'callout' })],
  [/^![aA]$/, () => ({ type: 'callout', data: { type: 'assumption' } })],
  [/^![qQ?]$/, () => ({ type: 'callout', data: { type: 'question' } })],
  [/^![dD]$/, () => ({ type: 'callout', data: { type: 'decision' } })],
  [/^![wW]$/, () => ({ type: 'callout', data: { type: 'warning' } })],
  [/^![vV]$/, () => ({ type: 'callout', data: { type: 'verify' } })]
];

export function TextBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<TextData>) {
  const d = block.data;
  const rt = useRef<RichTextHandle>(null);
  const v = d.variant;

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, el: HTMLTextAreaElement): boolean | void => {
    const caret = el.selectionStart;
    const val = el.value;
    const blocks = useStore.getState().pages[page.id].blocks;
    const i = blocks.findIndex((b) => b.id === block.id);

    // Slash menu on an empty line (or at line start)
    if (e.key === '/' && val.trim() === '' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      openSlash(page.id, block.id, el.getBoundingClientRect());
      return true;
    }
    // '=' on an empty line starts a calculation
    if (e.key === '=' && val === '' && v === 'p') {
      e.preventDefault();
      replaceBlock(page.id, block.id, 'calc', { source: '' });
      return true;
    }
    // Markdown shortcuts
    if (e.key === ' ' && caret === el.selectionEnd) {
      const head = val.slice(0, caret);
      for (const [re, make] of SHORTCUTS) {
        const m = re.exec(head);
        if (m) {
          e.preventDefault();
          const r = make(m);
          const rest = val.slice(caret);
          if ('variant' in r) {
            breakUndo();
            update({ variant: r.variant, text: rest });
            breakUndo();
            requestAnimationFrame(() => rt.current?.focus('start'));
          } else {
            replaceBlock(page.id, block.id, r.type, r.data);
          }
          return true;
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if ((v === 'bullet' || v === 'numbered') && val.trim() === '') {
        update({ variant: 'p', indent: 0 });
        return true;
      }
      const before = val.slice(0, caret), after = val.slice(el.selectionEnd);
      const nextVariant: TextVariant = v === 'bullet' || v === 'numbered' ? v : 'p';
      const id = groupUndo('New line', () => {
        update({ text: before });
        return insertBlock(page.id, block.id, 'text', { text: after, variant: nextVariant, indent: d.indent }, { focus: false });
      });
      focusBlock(id, 'start');
      return true;
    }
    if (e.key === 'Backspace' && caret === 0 && el.selectionEnd === 0) {
      if (v !== 'p' || d.indent) {
        e.preventDefault();
        if (d.indent) update({ indent: d.indent - 1 });
        else update({ variant: 'p' });
        return true;
      }
      const prev = blocks[i - 1];
      if (prev && prev.type === 'text') {
        e.preventDefault();
        const joinAt = prev.data.text.length;
        groupUndo('Join lines', () => {
          updateBlock(page.id, prev.id, { text: prev.data.text + val });
          removeBlock(page.id, block.id, { silent: true });
        });
        focusBlock(prev.id, joinAt);
        return true;
      }
      if (val === '' && blocks.length > 1) {
        e.preventDefault();
        removeBlock(page.id, block.id, { silent: true });
        if (prev) focusBlock(prev.id, 'end');
        else if (i === 0) setUI({ focusBlockId: '__title__' });
        return true;
      }
      if (i === 0 && val === '') { e.preventDefault(); setUI({ focusBlockId: '__title__' }); return true; }
    }
    // Tab / Shift+Tab indent any text block (lists, paragraphs, headings), up to four levels.
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      update({ indent: Math.max(0, Math.min(4, (d.indent ?? 0) + (e.shiftKey ? -1 : 1))) });
      return true;
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveBlockBy(page.id, block.id, e.key === 'ArrowUp' ? -1 : 1);
      requestAnimationFrame(() => rt.current?.focus(caret));
      return true;
    }
    if (e.key === 'ArrowUp' && !e.shiftKey && caretLine(el).first) {
      const prev = blocks[i - 1];
      if (prev) { e.preventDefault(); focusBlock(prev.id, 'end'); return true; }
      e.preventDefault(); setUI({ focusBlockId: '__title__' }); return true;
    }
    if (e.key === 'ArrowDown' && !e.shiftKey && caretLine(el).last) {
      const next = blocks[i + 1];
      if (next) { e.preventDefault(); focusBlock(next.id, 'start'); return true; }
    }
    // Esc leaves the text but keeps the block outline focused, so block keys (Alt+↑/↓, Ctrl+D, Del) still apply.
    if (e.key === 'Escape') { const shell = el.closest<HTMLElement>('[data-block]'); if (shell) shell.focus(); else el.blur(); return true; }
  };

  const marker = v === 'bullet' ? <span className="li-mark bullet" aria-hidden>{['•', '◦', '▪', '–', '•'][d.indent ?? 0]}</span>
    : v === 'numbered' ? <span className="li-mark num tnum" aria-hidden>{ctx.listNumber ?? 1}.</span> : null;

  return (
    <div className={`tb tb-${v}`} style={d.indent ? { paddingLeft: d.indent * 24 } : undefined}>
      {marker}
      <RichText
        ref={rt}
        value={d.text}
        pageId={page.id}
        editable={editable}
        onChange={(text) => update({ text })}
        placeholder={PLACEHOLDER[v]}
        className={`tb-text tb-${v}`}
        onKeyDown={onKeyDown}
        focus={focus}
        onFocused={clearFocus}
        showPlaceholder={v !== 'p' || (page.blocks.length === 1 && !page.title)}
      />
    </div>
  );
}

export const textToMarkdown = (d: TextData) => {
  const ind = '  '.repeat(d.indent ?? 0);
  if (d.variant.startsWith('h')) return '#'.repeat(Number(d.variant[1])) + ' ' + d.text;
  if (d.variant === 'bullet') return ind + '- ' + d.text;
  if (d.variant === 'numbered') return ind + '1. ' + d.text;
  return d.text;
};
