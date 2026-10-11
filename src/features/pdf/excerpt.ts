// Landing excerpts and figure clips from the reader on the page beside it.
import type { Block, ID } from '../../types';
import { useStore, insertBlocks, updateBlock, setUI, toast, currentPageId } from '../../store';
import { makeBlock } from '../../blocks/defaults';

const SECTION_FOR: Record<'quote' | 'image', RegExp> = {
  quote: /excerpt|quote|highlight|notes?$/i,
  image: /figure|image|excerpt|photo/i
};

/**
 * Insert a block on a page: at the end of its "Excerpts" (or "Figures") section if it has one — reusing an empty
 * placeholder excerpt from the Literature-note template — otherwise at the end. Returns the block id that holds it.
 */
export function landBlock(pageId: ID, block: Block): ID | null {
  const p = useStore.getState().pages[pageId];
  if (!p) return null;
  if (p.locked) { insertBlocks(pageId, null, [block]); return null; } // shows the locked notice
  if (p.sealed) {
    insertBlocks(pageId, p.blocks.at(-1)?.id ?? null, [block]);
    return block.id;
  }
  const re = SECTION_FOR[block.type as 'quote' | 'image'] ?? SECTION_FOR.quote;
  const sIdx = p.blocks.findIndex((b) => b.type === 'section' && re.test((b.data.title ?? '').trim()));
  if (sIdx >= 0) {
    let j = sIdx;
    while (j + 1 < p.blocks.length && p.blocks[j + 1].type !== 'section') j++;
    // Reuse the template's empty excerpt placeholder.
    if (block.type === 'quote') {
      for (let k = sIdx + 1; k <= j; k++) {
        const b = p.blocks[k];
        if (b.type === 'quote' && !(b.data.text ?? '').trim() && !b.data.sourceId) {
          updateBlock(pageId, b.id, block.data);
          return b.id;
        }
      }
    }
    // Skip trailing empty paragraphs so the excerpt sits right after the last real content.
    while (j > sIdx && p.blocks[j].type === 'text' && !(p.blocks[j].data.text ?? '').trim()) j--;
    insertBlocks(pageId, p.blocks[j].id, [block]);
    return block.id;
  }
  // No section: before a trailing empty paragraph, else at the end.
  const last = p.blocks.at(-1);
  if (last && last.type === 'text' && !(last.data.text ?? '').trim() && p.blocks.length > 1) {
    insertBlocks(pageId, p.blocks.at(-2)!.id, [block]);
  } else {
    insertBlocks(pageId, last?.id ?? null, [block]);
  }
  return block.id;
}

/** The page excerpts go to (the route page beside the split), or null with a friendly notice. */
export function excerptTarget(): ID | null {
  const id = currentPageId();
  if (!id) {
    toast('Open a page beside the reader to collect excerpts and figures.', { tone: 'warn' });
    return null;
  }
  return id;
}

export function addQuote(pageId: ID, text: string, sourceId: ID, locator: string): ID | null {
  const id = landBlock(pageId, makeBlock('quote', { text, sourceId, locator }));
  if (id) setUI({ flashBlockId: id });
  return id;
}

export function addFigure(pageId: ID, fileId: ID, caption: string, sourceId: ID, locator: string): ID | null {
  const b = makeBlock('image', { fileId, caption, annotations: [] });
  b.sources = [{ sourceId, locator }];
  const id = landBlock(pageId, b);
  if (id) setUI({ flashBlockId: id });
  return id;
}

/** Tidy text copied from a PDF text layer: re-join hyphenated line breaks and collapse whitespace. */
export function tidyPdfText(s: string): string {
  return s
    .replace(/\u00ad/g, '')
    .replace(/([a-z])-\s*\n\s*([a-z])/g, '$1$2')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}
