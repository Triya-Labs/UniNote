import type { Block } from '../types';
import { inlineToText } from '../editor/inline';

/** Blocks whose content is prose. Formulas, calculations, code and drawings are not counted. */
const memo = new WeakMap<object, number>();

const count = (s: string) => (s.replace(/\$[^$\n]+\$/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’.,\-]*/gu) ?? []).length;
const prose = (s: unknown) => (typeof s === 'string' && s ? count(inlineToText(s.replace(/\$[^$\n]+\$/g, ' '))) : 0);

function blockWords(b: Block): number {
  const d = b.data ?? {};
  switch (b.type) {
    case 'text': case 'callout': case 'quote': return prose(d.text);
    case 'section': return prose(d.title);
    case 'checklist': return (d.items ?? []).reduce((n: number, i: any) => n + prose(i.text), 0);
    case 'table': return prose(d.title) + (d.rows ?? []).reduce((n: number, r: any) => n + Object.values(r.cells ?? {}).reduce((m: number, c) => m + prose(c), 0), 0);
    case 'image': case 'sketch': case 'diagram': case 'audio': return prose(d.caption);
    case 'stamp': return prose(d.text);
    default: return 0;
  }
}

/** Words on a page. Each block is counted once per change, so this is cheap on every keystroke. */
export function pageWords(blocks: Block[]): number {
  let n = 0;
  for (const b of blocks) {
    let w = memo.get(b.data);
    if (w === undefined) memo.set(b.data, (w = blockWords(b)));
    n += w;
  }
  return n;
}
