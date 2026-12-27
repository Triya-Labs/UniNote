import type { Block } from '../../types';
import { useStore, vaultPages, putPage, canEditPage, canWrite } from '../../store';
import { db } from '../../db';
import { parseInline, extractTags } from '../../editor/inline';
import { mapBlockText } from '../../editor/textFields';
import { rewritePages } from '../find/replace';

/** A tag as typed: no #, and only what an inline #tag can hold. */
export const cleanTag = (s: string) => s.trim().replace(/^#/, '').replace(/\s+/g, '-').replace(/[^\w\-/]/g, '').toLowerCase();
export const validTag = (s: string) => /^[a-z][\w\-/]*$/.test(s);

/** Every tag in the vault with the number of pages it is on, most used first. */
export function allTags(): { tag: string; pages: number }[] {
  const n = new Map<string, number>();
  for (const p of vaultPages()) {
    const on = new Set(p.tags.map((t) => t.toLowerCase()));
    for (const b of p.blocks) mapBlockText(b, (t, kind) => { if (kind === 'prose' && t.includes('#')) extractTags(t).forEach((x) => on.add(x)); return t; });
    on.forEach((t) => n.set(t, (n.get(t) ?? 0) + 1));
  }
  return [...n].map(([tag, pages]) => ({ tag, pages })).sort((a, b) => b.pages - a.pages || a.tag.localeCompare(b.tag));
}

function retag(text: string, from: string, to: string): string {
  let out = '', last = 0;
  for (const s of parseInline(text)) {
    if (s.t !== 'tag' || s.s.toLowerCase() !== from) continue;
    out += text.slice(last, s.start) + '#' + to;
    last = s.end;
  }
  return out + text.slice(last);
}

export const retagBlock = (b: Block, from: string, to: string) => mapBlockText(b, (t, kind) => (kind === 'prose' && t.includes('#') ? retag(t, from, to) : t));

/** Rename a tag everywhere; if `to` is already in use the two become one. Issued, sealed and signed content keeps the
 *  old tag. Returns how many pages changed and how many still carry the old tag. */
export function renameTag(from: string, to: string): { changed: number; kept: number; undo: () => void } {
  if (!canWrite() || from === to) return { changed: 0, kept: 0, undo: () => {} };
  const before = new Map<string, string[]>();
  for (const p of vaultPages()) {
    if (!canEditPage(p) || !p.tags.some((t) => t.toLowerCase() === from)) continue;
    before.set(p.id, p.tags);
    putPage(p.id, { tags: [...new Set(p.tags.map((t) => (t.toLowerCase() === from ? to : t)))] }, { touch: false });
  }
  const text = rewritePages(vaultPages().map((p) => p.id), 'Rename tag', (b) => retagBlock(b, from, to));
  const views = useStore.getState().views;
  const re = new RegExp(`(^|\\s)(#|tag:)${from.replace(/[/-]/g, '\\$&')}(?=\\s|$)`, 'gi');
  const nextViews = views.map((v) => { const query = v.query.replace(re, `$1$2${to}`); return query === v.query ? v : { ...v, query }; });
  const saveViews = (vs: typeof views) => { useStore.setState({ views: vs }); void db.views.bulkPut(vs); };
  if (nextViews.some((v, i) => v !== views[i])) saveViews(nextViews);
  return {
    changed: new Set([...before.keys(), ...text.pages]).size,
    kept: allTags().find((t) => t.tag === from)?.pages ?? 0,
    undo: () => { text.undoAll(); before.forEach((tags, id) => putPage(id, { tags }, { touch: false })); saveViews(views); }
  };
}
