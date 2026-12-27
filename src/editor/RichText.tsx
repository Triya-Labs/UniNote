import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { FileText, BookMarked, Plus, Hash, Sigma, Box } from 'lucide-react';
import { Inline, rawOffsetFromPoint, symbolBeforeCaret, inlineToText } from './inline';
import { Popover } from '../ui/Popover';
import { caretRect } from '../util/caret';
import { useStore, vaultPages, addSource, breakUndo } from '../store';
import { pageQuantities } from '../calc/api';
import { linkTitle } from '../util/titles';
import type { FocusWhere } from './types';

export interface RichTextHandle {
  focus: (where?: FocusWhere) => void;
  textarea: () => HTMLTextAreaElement | null;
  caret: () => number;
  isEditing: () => boolean;
}

interface Props {
  value: string;
  onChange: (v: string) => void;
  editable?: boolean;
  placeholder?: string;
  className?: string;
  pageId?: string;
  /** Return true to mark the event handled (prevents default handling). */
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>, el: HTMLTextAreaElement) => boolean | void;
  onBlur?: () => void;
  onFocus?: () => void;
  focus?: FocusWhere | null;
  onFocused?: () => void;
  /** Show placeholder even when not editing */
  showPlaceholder?: boolean;
  singleLine?: boolean;
  /** Disable [[ (( @ {{ autocomplete */
  noAutocomplete?: boolean;
}

type Sugg = { key: string; label: string; sub?: string; icon: any; insert: () => string | Promise<string> };
type AC = { trigger: '[[' | '((' | '@' | '{{'; start: number; query: string };

const ACTIVE_RE: [AC['trigger'], RegExp][] = [
  ['[[', /\[\[([^\]\n]*)$/],
  ['((', /\(\(([^)\n]*)$/],
  ['{{', /\{\{([^}\n]*)$/],
  ['@', /(?:^|[\s(])@([^\s@\]]*(?: [^\s@\]]+){0,3})$/]
];

/** An inline-markdown text field: renders formatted text, edits raw markdown, seamless swap on click. */
export const RichText = forwardRef<RichTextHandle, Props>(function RichText(
  { value, onChange, editable = true, placeholder, className = '', pageId, onKeyDown, onBlur, onFocus, focus, onFocused, showPlaceholder, singleLine, noAutocomplete },
  ref
) {
  const [editing, setEditing] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const [ac, setAc] = useState<AC | null>(null);
  const [acIdx, setAcIdx] = useState(0);

  const startEdit = useCallback((where: FocusWhere = 'end') => {
    if (!editable) return;
    pendingCaret.current = where === 'start' ? 0 : where === 'end' ? Number.MAX_SAFE_INTEGER : where;
    setEditing(true);
  }, [editable]);

  useImperativeHandle(ref, () => ({
    focus: (w) => {
      if (editing && ta.current) {
        const p = w === 'start' ? 0 : w === 'end' || w == null ? ta.current.value.length : w;
        ta.current.focus();
        ta.current.setSelectionRange(p, p);
      } else startEdit(w ?? 'end');
    },
    textarea: () => ta.current,
    caret: () => ta.current?.selectionStart ?? value.length,
    isEditing: () => editing
  }), [editing, startEdit, value.length]);

  // Focus requests from the editor.
  useEffect(() => {
    if (focus != null && editable) {
      startEdit(focus);
      if (editing && ta.current) {
        const p = focus === 'start' ? 0 : focus === 'end' ? ta.current.value.length : focus;
        ta.current.focus();
        ta.current.setSelectionRange(p, p);
      }
      onFocused?.();
    }
  }, [focus]); // eslint-disable-line

  useLayoutEffect(() => {
    const el = ta.current;
    if (!editing || !el) return;
    autosize(el);
    if (pendingCaret.current != null) {
      const p = Math.min(pendingCaret.current, el.value.length);
      el.focus({ preventScroll: true });
      el.setSelectionRange(p, p);
      pendingCaret.current = null;
    }
  }, [editing]);

  useLayoutEffect(() => { if (editing && ta.current) autosize(ta.current); }, [value, editing]);

  const detectAC = (el: HTMLTextAreaElement) => {
    if (noAutocomplete) return;
    const before = el.value.slice(0, el.selectionStart);
    for (const [trigger, re] of ACTIVE_RE) {
      const m = re.exec(before);
      if (m) {
        const start = before.length - m[1].length - trigger.length;
        setAc({ trigger, start, query: m[1] });
        setAcIdx(0);
        return;
      }
    }
    setAc(null);
  };

  const suggestions = useSuggestions(ac, pageId);

  const accept = async (s: Sugg) => {
    const el = ta.current;
    if (!el || !ac) return;
    const ins = await s.insert();
    const caret = el.selectionStart;
    const next = value.slice(0, ac.start) + ins + value.slice(caret);
    breakUndo();
    onChange(next);
    breakUndo();
    setAc(null);
    const p = ac.start + ins.length;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(p, p); });
  };

  const handleKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (ac && suggestions.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setAcIdx((i) => (i + 1) % suggestions.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setAcIdx((i) => (i - 1 + suggestions.length) % suggestions.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(suggestions[acIdx]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setAc(null); return; }
    }
    // \symbol + space
    if (e.key === ' ' && el.selectionStart === el.selectionEnd) {
      const sym = symbolBeforeCaret(el.value, el.selectionStart);
      if (sym) {
        e.preventDefault();
        const c = el.selectionStart;
        const next = el.value.slice(0, sym.start) + sym.sym + el.value.slice(c);
        breakUndo();
        onChange(next);
        const p = sym.start + sym.sym.length;
        requestAnimationFrame(() => el.setSelectionRange(p, p));
        return;
      }
    }
    // Inline formatting shortcuts
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && ['b', 'i', 'e', 'm'].includes(e.key.toLowerCase())) {
      const wrap = ({ b: '**', i: '*', e: '`', m: '$' } as any)[e.key.toLowerCase()];
      e.preventDefault();
      const s = el.selectionStart, en = el.selectionEnd;
      const next = el.value.slice(0, s) + wrap + el.value.slice(s, en) + wrap + el.value.slice(en);
      breakUndo();
      onChange(next);
      breakUndo();
      requestAnimationFrame(() => el.setSelectionRange(s + wrap.length, en + wrap.length));
      return;
    }
    if (onKeyDown?.(e, el)) return;
    if (singleLine && e.key === 'Enter') e.preventDefault();
  };

  if (!editing) {
    const empty = !value;
    return (
      <div
        ref={view}
        className={'rt-view ' + className + (empty ? ' rt-empty' : '')}
        data-placeholder={empty && (showPlaceholder || !editable) ? placeholder : undefined}
        tabIndex={editable ? 0 : -1}
        onFocus={(e) => { if (editable && e.target === e.currentTarget) startEdit('end'); }}
        onMouseDown={(e) => {
          if (!editable || e.button !== 0) return;
          if ((e.target as HTMLElement).closest('a,button,.chip')) return;
          e.preventDefault();
          const off = view.current ? rawOffsetFromPoint(view.current, e.clientX, e.clientY, value.length) : value.length;
          startEdit(off);
        }}
      >
        {empty ? (showPlaceholder || !editable ? '' : '​') : <Inline text={value} pageId={pageId} />}
      </div>
    );
  }

  return (
    <>
      <textarea
        ref={ta}
        className={'rt-edit ' + className}
        value={value}
        rows={1}
        spellCheck
        placeholder={placeholder}
        onChange={(e) => { onChange(singleLine ? e.target.value.replace(/\n/g, ' ') : e.target.value); detectAC(e.target); }}
        onKeyDown={handleKey}
        onKeyUp={(e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) detectAC(e.currentTarget); }}
        onClick={(e) => detectAC(e.currentTarget)}
        onFocus={onFocus}
        onBlur={() => { setEditing(false); setAc(null); onBlur?.(); }}
      />
      {ac && suggestions.length > 0 && ta.current && (
        <Popover anchor={caretRect(ta.current, ac.start)} onClose={() => setAc(null)} width={320}>
          <div className="menu-label">{({ '[[': 'Link to page', '((': 'Link to block', '@': 'Cite a source', '{{': 'Insert quantity' } as const)[ac.trigger]}</div>
          {suggestions.map((s, i) => {
            const Icon = s.icon;
            return (
              <button key={s.key} className="menu-item" data-active={i === acIdx} onMouseDown={(e) => { e.preventDefault(); accept(s); }} onMouseEnter={() => setAcIdx(i)}>
                <Icon size={15} strokeWidth={1.75} />
                <span className="mi-text"><span className="ellipsis">{s.label}</span>{s.sub && <span className="mi-sub ellipsis">{s.sub}</span>}</span>
              </button>
            );
          })}
        </Popover>
      )}
    </>
  );
});

function autosize(el: HTMLTextAreaElement) {
  el.style.height = '0px';
  el.style.height = el.scrollHeight + 'px';
}

function useSuggestions(ac: AC | null, pageId?: string): Sugg[] {
  const pages = useStore((s) => s.pages);
  const sources = useStore((s) => s.sources);
  return useMemo(() => {
    if (!ac) return [];
    const q = ac.query.toLowerCase().trim();
    const st = useStore.getState();
    if (ac.trigger === '[[') {
      const list = vaultPages(st)
        .filter((p) => p.title && p.title.toLowerCase().includes(q))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 8)
        .map<Sugg>((p) => ({ key: p.id, label: p.title, sub: st.notebooks[p.notebookId]?.title, icon: FileText, insert: () => `[[${linkTitle(p.title)}]]` }));
      if (q && !list.some((s) => s.label.toLowerCase() === q)) list.push({ key: 'new', label: `Link new page “${ac.query.trim()}”`, icon: Plus, insert: () => `[[${ac.query.trim()}]]` });
      return list;
    }
    if (ac.trigger === '((') {
      const out: Sugg[] = [];
      for (const p of vaultPages(st)) {
        for (const b of p.blocks) {
          const t = blockLabel(b);
          if (!t) continue;
          if (!q || t.toLowerCase().includes(q)) out.push({ key: b.id, label: t, sub: p.title || 'Untitled', icon: b.type === 'equation' ? Sigma : Box, insert: () => `((${b.id}))` });
          if (out.length > 9) break;
        }
        if (out.length > 9) break;
      }
      return out;
    }
    if (ac.trigger === '@') {
      const list = Object.values(sources)
        .filter((s) => s.vaultId === st.vaultId)
        .filter((s) => !q || `${s.title} ${s.identifier ?? ''} ${s.authors ?? ''}`.toLowerCase().includes(q))
        .slice(0, 8)
        .map<Sugg>((s) => ({ key: s.id, label: s.identifier || s.title, sub: s.identifier ? s.title : s.kind, icon: BookMarked, insert: () => `@[${short(s.identifier || s.title)}](${s.id})` }));
      if (q) {
        list.push({
          key: 'new-a', label: `Assumption: “${ac.query.trim()}”`, icon: Plus,
          insert: () => { const id = addSource({ title: ac.query.trim(), kind: 'assumption' }); return `@[assumed](${id})`; }
        });
        list.push({
          key: 'new-d', label: `New source “${ac.query.trim()}”`, icon: Plus,
          insert: () => { const id = addSource({ title: ac.query.trim(), kind: 'document', docType: 'other' }); return `@[${short(ac.query.trim())}](${id})`; }
        });
      }
      return list;
    }
    if (ac.trigger === '{{') {
      const p = pageId ? st.pages[pageId] : null;
      if (!p) return [];
      return pageQuantities(p)
        .filter((x) => !q || x.name.toLowerCase().includes(q))
        .slice(0, 10)
        .map<Sugg>((x) => ({ key: x.blockId + x.name, label: x.name, sub: x.display, icon: Hash, insert: () => `{{${x.name}}}` }));
    }
    return [];
  }, [ac, pages, sources, pageId]);
}

const short = (s: string) => (s.length > 28 ? s.slice(0, 26) + '…' : s);

function blockLabel(b: any): string {
  const d = b.data;
  if (b.type === 'equation') return d.latex ? `Eq: ${d.latex}` : '';
  if (b.type === 'section') return '§ ' + d.title;
  const t = d.text ?? d.caption ?? d.title ?? '';
  return inlineToText(String(t)).slice(0, 80);
}
