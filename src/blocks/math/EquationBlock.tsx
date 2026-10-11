import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { Copy, Hash } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { EquationData } from '../../types';
import { renderMath } from '../../editor/inline';
import { toast, useStore, removeBlock, insertBlock } from '../../store';
import { focusBlock } from '../../editor/focus';
import './math.css';

function checkTex(tex: string): string | null {
  if (!tex.trim()) return null;
  try {
    katex.renderToString(tex, { throwOnError: true, displayMode: true, strict: 'ignore' });
    return null;
  } catch (e: any) {
    return String(e?.message ?? e).replace(/^KaTeX parse error:\s*/, '');
  }
}

export function EquationBlock({ block, page, editable, update, focus, clearFocus, ctx }: BlockProps<EquationData>) {
  const d = block.data;
  const latex = d.latex ?? '';
  const isStatic = !!(ctx.print || ctx.embedded);
  const [editing, setEditing] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<number | null>(null);
  const n = ctx.equationNumbers.get(block.id);
  const html = useMemo(() => (latex.trim() ? renderMath(latex, true) : ''), [latex]);
  const err = useMemo(() => (editing ? checkTex(latex) : null), [editing, latex]);
  const showEdit = editable && !isStatic && editing;

  useEffect(() => {
    if (focus == null || !editable) return;
    pending.current = focus === 'start' ? 0 : focus === 'end' ? latex.length : Math.min(focus, latex.length);
    setEditing(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!showEdit || !el) return;
    el.style.height = '0';
    el.style.height = el.scrollHeight + 'px';
    if (pending.current != null) {
      const p = pending.current;
      pending.current = null;
      el.focus({ preventScroll: true });
      el.setSelectionRange(p, p);
      clearFocus();
    }
  }, [showEdit, latex, clearFocus]);

  const open = () => {
    if (!editable || isStatic) return;
    pending.current = latex.length;
    setEditing(true);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); el.blur(); return; }
    const blocks = useStore.getState().pages[page.id]?.blocks ?? [];
    const i = blocks.findIndex((b) => b.id === block.id);
    if (e.key === 'Backspace' && el.value === '') {
      e.preventDefault();
      const prev = blocks[i - 1];
      removeBlock(page.id, block.id, { silent: true });
      if (prev) focusBlock(prev.id, 'end');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && el.selectionStart === el.value.length && !el.value.includes('\n')) {
      e.preventDefault();
      el.blur();
      insertBlock(page.id, block.id, 'text', undefined, { focus: true });
      return;
    }
    if (e.key === 'ArrowUp' && el.selectionStart === 0 && i > 0) { e.preventDefault(); focusBlock(blocks[i - 1].id, 'end'); }
    if (e.key === 'ArrowDown' && el.selectionStart === el.value.length && i < blocks.length - 1) { e.preventDefault(); focusBlock(blocks[i + 1].id, 'start'); }
  };

  return (
    <div className={'eq-block' + (showEdit ? ' is-editing' : '') + (editable && !isStatic ? ' can-edit' : '')}>
      {!isStatic && latex.trim() && !showEdit && (
        <div className="eq-tools" onMouseDown={(e) => e.preventDefault()}>
          <button className="cx-tool" title="Copy LaTeX" onClick={() => { navigator.clipboard?.writeText(latex); toast('LaTeX copied'); }}><Copy size={13} /><span>LaTeX</span></button>
          <button className={'cx-tool' + (d.numbered ? ' on' : '')} disabled={!editable} aria-pressed={d.numbered} title="Number this equation" onClick={() => update({ numbered: !d.numbered })}><Hash size={13} /><span>{d.numbered ? 'Numbered' : 'Unnumbered'}</span></button>
        </div>
      )}
      {showEdit ? (
        <div className="eq-edit">
          <textarea
            ref={ta}
            className="eq-src"
            value={latex}
            spellCheck={false}
            placeholder="LaTeX, e.g.  \sigma = \frac{M}{W_{el}}"
            rows={1}
            onChange={(e) => update({ latex: e.target.value })}
            onKeyDown={onKeyDown}
            onBlur={(e) => {
              if ((e.relatedTarget as HTMLElement | null)?.closest('.eq-edit')) return;
              setEditing(false);
            }}
          />
          <div className="eq-edit-row">
            <input className="input" placeholder="Label (optional)" value={d.label ?? ''} onChange={(e) => update({ label: e.target.value })}
              onBlur={(e) => { if (!(e.relatedTarget as HTMLElement | null)?.closest('.eq-edit')) setEditing(false); }} />
            <button className={'btn sm' + (d.numbered ? ' active' : '')} aria-pressed={d.numbered}
              onMouseDown={(e) => e.preventDefault()} onClick={() => update({ numbered: !d.numbered })}>
              <Hash size={13} /> {d.numbered ? `Numbered${n ? ` (${n})` : ''}` : 'Not numbered'}
            </button>
            <span className="spacer" />
            {err ? <span className="eq-err" title={err}>{err.slice(0, 60)}</span> : <span className="xs muted">Esc to finish</span>}
          </div>
          {latex.trim() && <div className="eq-preview-label">Preview</div>}
          {latex.trim() && (
            <div className="eq-show" style={{ cursor: 'default' }}>
              <div className="eq-math" dangerouslySetInnerHTML={{ __html: html }} />
              {d.numbered && n != null && <div className="eq-num">({n})</div>}
            </div>
          )}
        </div>
      ) : (
        <div className="eq-show" onClick={open} role={editable ? 'button' : undefined} aria-label={editable ? 'Edit equation' : undefined}>
          {d.label && <div className="eq-label" title={d.label}>{d.label}</div>}
          {latex.trim() ? <div className="eq-math" dangerouslySetInnerHTML={{ __html: html }} /> : <div className="eq-empty">{editable ? 'Empty equation — click to write LaTeX' : 'Empty equation'}</div>}
          {d.numbered && n != null && <div className="eq-num">({n})</div>}
        </div>
      )}
    </div>
  );
}
