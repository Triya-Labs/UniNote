import type { Block } from '../types';

/** What a piece of text is, so callers can leave out what they must not touch. */
export type FieldKind = 'prose' | 'code' | 'calc' | 'math';

type Fn = (text: string, kind: FieldKind) => string;

const mapKeys = <T>(rec: Record<string, T> | undefined, fn: (k: string) => string) =>
  rec && Object.fromEntries(Object.entries(rec).map(([k, v]) => [fn(k), v]));

/** Run `fn` over every text a person typed into a block. Returns the same block when nothing changed. */
export function mapBlockText(b: Block, fn: Fn): Block {
  const d = b.data ?? {};
  let changed = false;
  const on = (v: any, kind: FieldKind = 'prose') => {
    if (typeof v !== 'string' || !v) return v;
    const next = fn(v, kind);
    if (next !== v) changed = true;
    return next;
  };
  const fields = (names: string[], kind: FieldKind = 'prose') => Object.fromEntries(names.filter((n) => typeof d[n] === 'string').map((n) => [n, on(d[n], kind)]));
  let data: any = d;
  switch (b.type) {
    case 'text': case 'callout': case 'stamp': data = { ...d, ...fields(['text']) }; break;
    case 'quote': data = { ...d, ...fields(['text', 'locator']) }; break;
    case 'section': data = { ...d, ...fields(['title']) }; break;
    case 'code': data = { ...d, ...fields(['code'], 'code') }; break;
    case 'chemistry': data = { ...d, ...fields(['text'], 'math') }; break;
    case 'equation': data = { ...d, ...fields(['latex'], 'math') }; break;
    case 'checklist': data = { ...d, items: (d.items ?? []).map((i: any) => ({ ...i, text: on(i.text) })) }; break;
    case 'table': case 'datalog':
      data = {
        ...d, ...fields(['title']),
        rows: (d.rows ?? []).map((r: any) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells ?? {}).map(([k, v]) => [k, on(v)])) }))
      };
      break;
    case 'image': case 'sketch': case 'diagram': case 'audio': data = { ...d, ...fields(['caption']) }; break;
    case 'calc': {
      const source = on(d.source, 'calc');
      if (source !== d.source) {
        // Settings of a line are kept under its name, so they follow when the name changes.
        const key = (k: string) => fn(k, 'calc');
        data = { ...d, source, frozen: mapKeys(d.frozen, key), units: mapKeys(d.units, key), sigFigs: mapKeys(d.sigFigs, key), lineSources: mapKeys(d.lineSources, key), ripple: mapKeys(d.ripple, key) };
        for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
      }
      break;
    }
  }
  return changed ? { ...b, data } : b;
}
