import type { Block, BlockType } from '../types';
import { uid } from '../util/id';

/** Default data for each block type. Pure data, no React, safe to import anywhere. */
export function defaultData(type: BlockType): any {
  switch (type) {
    case 'text': return { text: '', variant: 'p' };
    case 'checklist': return { items: [{ id: uid(), text: '', done: false }] };
    case 'callout': return { type: 'note', text: '' };
    case 'code': return { code: '', language: 'python' };
    case 'quote': return { text: '', locator: '' };
    case 'equation': return { latex: '', numbered: true };
    case 'calc': return { source: '' };
    case 'table': {
      const a = uid(), b = uid(), c = uid();
      return {
        columns: [
          { id: a, name: 'Item', type: 'text' },
          { id: b, name: 'Value', type: 'number', unit: '' },
          { id: c, name: 'Note', type: 'text' }
        ],
        rows: [{ id: uid(), cells: {} }, { id: uid(), cells: {} }]
      };
    }
    case 'datalog': {
      const t = uid(), v = uid();
      return {
        title: 'Data log',
        columns: [
          { id: t, name: 'Time', type: 'time' },
          { id: v, name: 'Reading', type: 'number', unit: '' }
        ],
        rows: [],
        running: true
      };
    }
    case 'plot': return { mode: 'function', fn: 'sin(x)', domain: [0, 10], series: [], chart: 'line' };
    case 'property': return { name: 'mat', title: 'Material', category: 'material', props: [{ key: 'E', value: '200 GPa' }] };
    case 'chemistry': return { text: '' };
    case 'sketch': return { strokes: [], paper: 'grid', height: 320, caption: '' };
    case 'diagram': return { stencil: 'flowchart', nodes: [], edges: [], height: 320, caption: '' };
    case 'image': return { caption: '', annotations: [] };
    case 'file': return { name: '' };
    case 'audio': return { markers: [], caption: '' };
    case 'mirror': return {};
    case 'section': return { title: 'Section', collapsed: false };
    case 'stamp': return { kind: 'time', at: Date.now() };
  }
}

export function makeBlock<T = any>(type: BlockType, data?: Partial<T>): Block<T> {
  const now = Date.now();
  return { id: uid(), type, data: { ...defaultData(type), ...(data || {}) }, createdAt: now, updatedAt: now };
}

/** Deep clone blocks with fresh ids (for templates / duplication). References between the copied blocks (a plot to its
 *  table, a link to an equation, a recording to what was written) point at the copies. */
export function cloneBlocks(blocks: Block[]): Block[] {
  const ids = new Map(blocks.map((b) => [b.id, uid()]));
  const walk = (v: any): any => {
    if (typeof v === 'string') return ids.get(v) ?? (v.includes('((') ? v.replace(/\(\(([a-z0-9]+)\)\)/g, (m, id) => (ids.has(id) ? `((${ids.get(id)}))` : m)) : v);
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(walk);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
  };
  const now = Date.now();
  return blocks.map((b) => ({ ...structuredClone(b), data: walk(structuredClone(b.data)), id: ids.get(b.id)!, createdAt: now, updatedAt: now }));
}

export const txt = (text: string, variant: any = 'p') => makeBlock('text', { text, variant });
export const h = (text: string, level = 2) => makeBlock('text', { text, variant: `h${level}` });
