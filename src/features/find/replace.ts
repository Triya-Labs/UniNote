// Find and replace over the pages of a scope. Link targets, block references and citation ids are never rewritten:
// changing those would break the link, not the wording.
import type { Block, ID, Page } from '../../types';
import { useStore, vaultPages, canEditBlock, rewriteBlocks, undo } from '../../store';
import { mapBlockText } from '../../editor/textFields';

export interface FindOpts { query: string; matchCase?: boolean; wholeWord?: boolean }

const PROTECTED = /\(\([a-z0-9]{6,}\)\)|\]\([a-z0-9]+\)|\[\[[^\]|\n]+/g;
const WORD = /[\p{L}\p{N}_]/u;

/** Where the query occurs in a text, leaving out protected parts. */
export function findIn(text: string, o: FindOpts): [number, number][] {
  if (!o.query) return [];
  const hay = o.matchCase ? text : text.toLowerCase(), needle = o.matchCase ? o.query : o.query.toLowerCase();
  // Lower-casing can change the length of a few letters; positions would then be off, so compare such text as it is.
  const h = hay.length === text.length ? hay : text;
  const locked = [...text.matchAll(PROTECTED)].map((m) => [m.index, m.index + m[0].length]);
  const out: [number, number][] = [];
  for (let i = h.indexOf(needle); i >= 0; i = h.indexOf(needle, i)) {
    const end = i + needle.length;
    const partial = o.wholeWord && ((WORD.test(needle[0]) && WORD.test(text[i - 1] ?? '')) || (WORD.test(needle.at(-1)!) && WORD.test(text[end] ?? '')));
    if (!partial && !locked.some(([a, b]) => i < b && end > a)) { out.push([i, end]); i = end; } else i++;
  }
  return out;
}

export function replaceIn(text: string, o: FindOpts, to: string): string {
  let out = '', last = 0;
  for (const [a, b] of findIn(text, o)) { out += text.slice(last, a) + to; last = b; }
  return out + text.slice(last);
}

export interface PageHits { page: Page; count: number; locked: number; sample: { before: string; hit: string; after: string } | null; blockId?: ID }

/** Matches per page. `locked` counts those in issued, sealed or signed blocks, which stay as they are. */
export function findHits(pages: Page[], o: FindOpts): PageHits[] {
  const out: PageHits[] = [];
  if (!o.query) return out;
  for (const page of pages) {
    const h: PageHits = { page, count: 0, locked: 0, sample: null };
    for (const b of page.blocks) {
      let n = 0;
      mapBlockText(b, (t) => {
        const hits = findIn(t, o);
        n += hits.length;
        if (hits.length && !h.sample) {
          const [a, z] = hits[0];
          h.blockId = b.id;
          h.sample = { before: (a > 30 ? '…' : '') + t.slice(Math.max(0, a - 30), a), hit: t.slice(a, z), after: t.slice(z, z + 50) };
        }
        return t;
      });
      if (!n) continue;
      if (canEditBlock(page, b)) h.count += n; else h.locked += n;
    }
    if (h.count || h.locked) out.push(h);
  }
  return out.sort((a, b) => b.page.updatedAt - a.page.updatedAt);
}

/** Rewrite blocks on several pages, one undo step per page. Returns the pages changed and a way to undo all of it. */
export function rewritePages(pageIds: ID[], label: string, fn: (b: Block) => Block): { pages: ID[]; undoAll: () => void } {
  const done: ID[] = [];
  for (const id of pageIds) {
    const p = useStore.getState().pages[id];
    if (!p || p.locked) continue;
    const next = p.blocks.map((b) => {
      const nb = fn(b);
      if (nb === b || !canEditBlock(p, b)) return b;
      return { ...nb, updatedAt: Date.now(), changed: p.statusLog.length > 0 ? true : b.changed };
    });
    if (next.some((b, i) => b !== p.blocks[i]) && rewriteBlocks(id, label, () => next)) done.push(id);
  }
  return { pages: done, undoAll: () => done.forEach((pageId) => undo({ pageId, quiet: true, stay: true })) };
}

export function replaceAll(pageIds: ID[], o: FindOpts, to: string) {
  return rewritePages(pageIds, 'Replace', (b) => mapBlockText(b, (t) => replaceIn(t, o, to)));
}

export const pagesIn = (scope: 'page' | 'notebook', pageId: ID): Page[] => {
  const p = useStore.getState().pages[pageId];
  if (!p) return [];
  return scope === 'page' ? [p] : vaultPages().filter((x) => x.notebookId === p.notebookId);
};
