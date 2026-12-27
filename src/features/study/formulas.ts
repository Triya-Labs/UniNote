// Formula sheets: gather the numbered equations of a notebook on one page and keep them current.
import type { Block, EquationData, Page } from '../../types';
import { rewriteBlocks } from '../../store';
import { makeBlock, h } from '../../blocks/defaults';
import { linkTitle } from '../../util/titles';

type Eq = Block<EquationData>;
export interface Found { page: Page; eq: Eq }

/** Numbered equations of the notebook, in reading order. Other formula sheets hold copies, so they do not count. */
export function notebookEquations(sheet: Page, pages: Page[]): Found[] {
  return pages
    .filter((p) => p.notebookId === sheet.notebookId && p.id !== sheet.id && !p.trashed && p.kind !== 'formula')
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
    .flatMap((page) => page.blocks.filter((b) => b.type === 'equation' && b.data.numbered && b.data.latex?.trim()).map((eq) => ({ page, eq: eq as Eq })));
}

/** What a sheet lacks, and which of its copies changed at the source since. */
export function sheetState(sheet: Page, found: Found[]) {
  const copies = new Map<string, Eq>();
  for (const b of sheet.blocks) if (b.type === 'equation' && b.data.origin) copies.set(b.data.origin.blockId, b as Eq);
  const missing = found.filter((f) => !copies.has(f.eq.id));
  const changed = found.filter((f) => { const c = copies.get(f.eq.id); return c && c.data.origin!.latex !== f.eq.data.latex; });
  return { missing, changed };
}

const originOf = ({ page, eq }: Found) => ({ pageId: page.id, blockId: eq.id, latex: eq.data.latex });
const isHint = (b: Block) => b.type === 'text' && (!b.data.text?.trim() || b.data.text.startsWith('Press **Collect**'));

export function collect(sheet: Page, found: Found[]): boolean {
  const { missing, changed } = sheetState(sheet, found);
  if (!missing.length && !changed.length) return false;
  const fresh = new Map(changed.map((f) => [f.eq.id, f]));
  return rewriteBlocks(sheet.id, 'Collect equations', (blocks) => {
    const out = blocks.filter((b) => !isHint(b)).map((b) => {
      const f = b.type === 'equation' && b.data.origin ? fresh.get(b.data.origin.blockId) : undefined;
      return f ? { ...b, updatedAt: Date.now(), data: { ...b.data, latex: f.eq.data.latex, label: f.eq.data.label, origin: originOf(f) } } : b;
    });
    for (const f of missing) {
      const copy = makeBlock('equation', { latex: f.eq.data.latex, label: f.eq.data.label, numbered: true, origin: originOf(f) });
      let at = -1;
      out.forEach((b, i) => { if (b.type === 'equation' && b.data.origin?.pageId === f.page.id) at = i; });
      if (at >= 0) out.splice(at + 1, 0, copy);
      else out.push(h(f.page.title ? `[[${linkTitle(f.page.title)}]]` : 'Untitled', 3), copy);
    }
    return out;
  });
}
