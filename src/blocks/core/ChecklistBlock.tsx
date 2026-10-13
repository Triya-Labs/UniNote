import { useRef, useState } from 'react';
import { Check, User, CalendarClock, X, PenLine } from 'lucide-react';
import type { BlockProps } from '../../editor/types';
import type { ChecklistData, ChecklistItem } from '../../types';
import { RichText } from '../../editor/RichText';
import { focusBlock } from '../../editor/focus';
import { settings, useStore, replaceBlock, insertBlock, removeBlock } from '../../store';
import { uid } from '../../util/id';
import { relTime, isoDate } from '../../util/dates';

export function ChecklistBlock({ block, page, editable, update, focus, clearFocus }: BlockProps<ChecklistData>) {
  const d = block.data;
  const [focusItem, setFocusItem] = useState<{ id: string; where: 'start' | 'end' | number } | null>(null);
  const firstFocus = focus != null ? (focus === 'start' ? d.items[0]?.id : d.items.at(-1)?.id) : null;

  const setItem = (id: string, patch: Partial<ChecklistItem>) =>
    update((dd) => ({ items: dd.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) }));

  const toggle = (it: ChecklistItem) => {
    if (!editable) return;
    setItem(it.id, it.done ? { done: false, doneBy: undefined, doneAt: undefined } : { done: true, doneBy: settings().author, doneAt: Date.now() });
  };

  const total = d.items.length, done = d.items.filter((i) => i.done).length;

  return (
    <div className="checklist">
      {d.items.map((it, idx) => {
        const overdue = it.due && !it.done && it.due < isoDate();
        return (
          <div key={it.id} className={'cl-item' + (it.done ? ' done' : '')} style={it.indent ? { paddingLeft: it.indent * 24 } : undefined}>
            <button
              className="cl-box"
              role="checkbox"
              aria-checked={it.done}
              aria-label={it.done ? 'Mark not done' : 'Mark done'}
              onClick={() => toggle(it)}
              disabled={!editable}
            >
              <Check size={13} strokeWidth={3} />
            </button>
            <div className="cl-main">
              <RichText
                value={it.text}
                pageId={page.id}
                editable={editable}
                placeholder="To-do"
                showPlaceholder={!it.text && d.items.length === 1}
                className="cl-text"
                onChange={(text) => setItem(it.id, { text })}
                focus={focusItem?.id === it.id ? focusItem.where : firstFocus === it.id ? focus : null}
                onFocused={() => { setFocusItem(null); if (firstFocus === it.id) clearFocus(); }}
                onKeyDown={(e, el) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!el.value.trim() && idx === d.items.length - 1) {
                      // empty last item: leave the list
                      update((dd) => ({ items: dd.items.filter((x) => x.id !== it.id) }));
                      if (d.items.length === 1) replaceBlock(page.id, block.id, 'text');
                      else { const id = insertBlock(page.id, block.id, 'text', undefined, { focus: false }); focusBlock(id, 'start'); }
                      return true;
                    }
                    const caret = el.selectionStart;
                    const before = el.value.slice(0, caret), after = el.value.slice(caret);
                    const nid = uid();
                    update((dd) => {
                      const items = dd.items.map((x) => (x.id === it.id ? { ...x, text: before } : x));
                      items.splice(idx + 1, 0, { id: nid, text: after, done: false, indent: it.indent, owner: it.owner !== undefined ? '' : undefined, due: it.due !== undefined ? '' : undefined });
                      return { items };
                    });
                    setFocusItem({ id: nid, where: 'start' });
                    return true;
                  }
                  if (e.key === 'Backspace' && el.selectionStart === 0 && el.selectionEnd === 0) {
                    e.preventDefault();
                    if (it.indent) { setItem(it.id, { indent: it.indent - 1 }); return true; }
                    if (d.items.length === 1) { replaceBlock(page.id, block.id, 'text', { text: el.value }); return true; }
                    const prev = d.items[idx - 1];
                    if (prev) {
                      update((dd) => ({ items: dd.items.filter((x) => x.id !== it.id).map((x) => (x.id === prev.id ? { ...x, text: x.text + el.value } : x)) }));
                      setFocusItem({ id: prev.id, where: prev.text.length });
                    }
                    return true;
                  }
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); toggle(it); return true; }
                  // Tab / Shift+Tab indent the item (up to four levels).
                  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    e.preventDefault();
                    setItem(it.id, { indent: Math.max(0, Math.min(4, (it.indent ?? 0) + (e.shiftKey ? -1 : 1))) });
                    return true;
                  }
                  if (e.key === 'ArrowUp' && d.items[idx - 1] && !el.value.slice(0, el.selectionStart).includes('\n')) {
                    e.preventDefault(); setFocusItem({ id: d.items[idx - 1].id, where: 'end' }); return true;
                  }
                  if (e.key === 'ArrowDown' && d.items[idx + 1] && !el.value.slice(el.selectionStart).includes('\n')) {
                    e.preventDefault(); setFocusItem({ id: d.items[idx + 1].id, where: 'start' }); return true;
                  }
                }}
              />
              {(it.owner !== undefined || it.due !== undefined || it.doneAt) && (
                <div className="cl-meta">
                  {it.owner !== undefined && (
                    <label className={'chip' + (it.owner ? '' : ' hollow')}>
                      <User size={11} />
                      <input className="chip-input" value={it.owner} placeholder="owner" readOnly={!editable} size={Math.max(5, it.owner.length)} onChange={(e) => setItem(it.id, { owner: e.target.value })} />
                    </label>
                  )}
                  {it.due !== undefined && (
                    <DateChip value={it.due} overdue={!!overdue} editable={editable} onChange={(due) => setItem(it.id, { due })} />
                  )}
                  {it.done && it.doneAt && <span className="chip green" title="Ticked">✓ {it.doneBy} · {relTime(it.doneAt)}</span>}
                </div>
              )}
            </div>
            {editable && (
              <div className="cl-actions">
                <button className="btn icon sm" title="Owner & due date" onClick={() => setItem(it.id, it.owner === undefined ? { owner: '', due: '' } : { owner: undefined, due: undefined })}>
                  <User size={13} />
                </button>
                <button className="btn icon sm" title="Remove item" onClick={() => {
                  if (d.items.length === 1) removeBlock(page.id, block.id);
                  else update((dd) => ({ items: dd.items.filter((x) => x.id !== it.id) }));
                }}>
                  <X size={13} />
                </button>
              </div>
            )}
          </div>
        );
      })}
      {(total > 2 || d.signoff || page.kind === 'procedure') && (
        <div className="cl-foot">
          <div className="cl-progress"><span style={{ width: `${(done / Math.max(1, total)) * 100}%` }} /></div>
          <span className="xs muted tnum">{done}/{total}</span>
          {page.kind === 'procedure' && (d.signoff ? (
            <span className="chip green"><PenLine size={11} /> Signed off by {d.signoff.by} · {relTime(d.signoff.at)}</span>
          ) : editable && done === total && total > 0 ? (
            <button className="btn sm outline" onClick={() => update({ signoff: { by: settings().author, at: Date.now() } })}><PenLine size={12} /> Sign off</button>
          ) : null)}
        </div>
      )}
    </div>
  );
}

/** ISO-formatted date chip; the native picker opens on click (display never follows the browser locale). */
function DateChip({ value, overdue, editable, onChange }: { value: string; overdue: boolean; editable: boolean; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <button
      type="button"
      className={'chip date-chip' + (overdue ? ' red' : value ? '' : ' hollow')}
      disabled={!editable}
      title={overdue ? 'Overdue' : 'Due date'}
      onClick={() => { const el = ref.current; if (!el) return; try { el.showPicker(); } catch { el.focus(); } }}
    >
      <CalendarClock size={11} />
      <span className="tnum">{value || 'due'}</span>
      {overdue && <span className="sr-only">overdue</span>}
      <input ref={ref} className="date-chip-input" type="date" value={value} tabIndex={-1} aria-hidden onChange={(e) => onChange(e.target.value)} />
    </button>
  );
}

export const checklistToText = (d: ChecklistData) => d.items.map((i) => i.text).join('\n');
export const checklistToMarkdown = (d: ChecklistData) =>
  d.items.map((i) => `${'  '.repeat(i.indent ?? 0)}- [${i.done ? 'x' : ' '}] ${i.text}${i.owner ? ` (@${i.owner})` : ''}${i.due ? ` 📅 ${i.due}` : ''}`).join('\n');

void useStore;
