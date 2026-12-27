// Page titles as link targets: how a title is written inside [[ ]], and what happens to links when a page is renamed.
import type { Block, Page } from '../types';
import { findRefs } from '../calc/refs';

/** A title as it can appear inside [[ ]]: brackets and bars would end the link early. */
export const linkTitle = (title: string) => title.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\|/g, '/').trim();

/** Titles compare case-insensitively, in their link form. */
export const titleKey = (title: string) => linkTitle(title).toLowerCase();

/** Titles a page had before, including the one it is being renamed from right now. */
export const formerTitles = (p: Page): string[] => [...(p.renamedFrom ? [p.renamedFrom] : []), ...(p.aliases ?? [])];

const LINK = /\[\[([^\]|\n]+)(\|[^\]\n]*)?\]\]/g;

/** Point [[old]] and [[old|label]] at the new title. */
export function renameLinks(text: string, old: string, to: string): string {
  const key = titleKey(old);
  return text.replace(LINK, (m, t: string, label?: string) => (titleKey(t) === key ? `[[${linkTitle(to)}${label ?? ''}]]` : m));
}

/** Point @Old title.name references in a calculation at the page's new title. `page` already carries the new title. */
function renameCalcRefs(source: string, page: Page, old: string, to: string, others: Page[]): string {
  const key = old.trim().toLowerCase();
  let out = '', last = 0, at = 0;
  for (const line of source.split('\n')) {
    for (const r of findRefs(line, [page, ...others])) {
      const written = line.slice(r.start + 1, r.start + 1 + old.trim().length);
      if (r.page?.id !== page.id || written.toLowerCase() !== key) continue;
      out += source.slice(last, at + r.start + 1) + to;
      last = at + r.start + 1 + written.length;
    }
    at += line.length + 1;
  }
  return out + source.slice(last);
}

/** Text in these is source code or drawing data, where [[ ]] means something else. */
const OPAQUE = new Set(['code', 'equation', 'chemistry', 'sketch', 'property']);

/** The block with its references to a renamed page updated; the same object when there are none. */
export function renameInBlock(b: Block, page: Page, old: string, to: string, others: Page[]): Block {
  if (b.type === 'calc') {
    const src = b.data?.source;
    if (typeof src !== 'string' || !src.includes('@')) return b;
    const next = renameCalcRefs(src, page, old, to, others);
    return next === src ? b : { ...b, data: { ...b.data, source: next } };
  }
  if (OPAQUE.has(b.type)) return b;
  const walk = (v: any): any => {
    if (typeof v === 'string') return v.includes('[[') ? renameLinks(v, old, to) : v;
    if (!v || typeof v !== 'object') return v;
    let changed = false;
    const next: any = Array.isArray(v) ? [] : {};
    for (const k of Object.keys(v)) { next[k] = walk(v[k]); if (next[k] !== v[k]) changed = true; }
    return changed ? next : v;
  };
  const data = walk(b.data);
  return data === b.data ? b : { ...b, data };
}
