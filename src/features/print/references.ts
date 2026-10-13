// Reference list for print / export: every source cited on a page, in order of first citation.
import type { Block, ID, Page, Source } from '../../types';
import { useStore } from '../../store';
import { blockToText } from '../../editor/markdown';

export interface RefEntry {
  n: number;
  source: Source | undefined;
  sourceId: ID;
  locators: string[];
  /** Short descriptions of where it is cited (quantity names, block excerpts). */
  where: string[];
}

const CITE_RE = /@\[([^\]\n]+)\]\(([a-z0-9]+)\)/g;

function walkStrings(v: any, fn: (s: string) => void, depth = 0) {
  if (depth > 6 || v == null) return;
  if (typeof v === 'string') { fn(v); return; }
  if (Array.isArray(v)) { for (const x of v) walkStrings(x, fn, depth + 1); return; }
  if (typeof v === 'object') for (const k in v) walkStrings(v[k], fn, depth + 1);
}

function excerpt(b: Block) {
  try {
    const t = blockToText(b).replace(/\s+/g, ' ').trim();
    return t.length > 48 ? t.slice(0, 47) + '…' : t;
  } catch { return b.type; }
}

/** Citations of one block: [sourceId, locator?, where]. */
export function blockCites(b: Block): { id: ID; locator?: string; where: string }[] {
  const out: { id: ID; locator?: string; where: string }[] = [];
  const d = b.data ?? {};
  for (const r of b.sources ?? []) out.push({ id: r.sourceId, locator: r.locator, where: excerpt(b) });
  if (b.type === 'quote' && d.sourceId) out.push({ id: d.sourceId, locator: d.locator || undefined, where: 'quote' });
  if (b.type === 'file' && d.sourceId) out.push({ id: d.sourceId, where: d.name || 'file' });
  if (b.type === 'calc' && d.lineSources) {
    for (const [name, refs] of Object.entries(d.lineSources as Record<string, { sourceId: ID; locator?: string }[]>)) {
      for (const r of refs ?? []) out.push({ id: r.sourceId, locator: r.locator, where: name });
    }
  }
  if ((b.type === 'table' || b.type === 'datalog') && d.cellSources) {
    for (const cols of Object.values(d.cellSources as Record<string, Record<string, { sourceId: ID; locator?: string }[]>>)) {
      for (const [cid, refs] of Object.entries(cols ?? {})) for (const r of refs ?? []) out.push({ id: r.sourceId, locator: r.locator, where: d.columns?.find((c: any) => c.id === cid)?.name ?? 'cell' });
    }
  }
  walkStrings(d, (s) => {
    if (!s.includes('@[')) return;
    for (const m of s.matchAll(CITE_RE)) out.push({ id: m[2], where: excerpt(b) });
  });
  return out;
}

export function pageReferences(page: Page, sources: Record<ID, Source> = useStore.getState().sources): RefEntry[] {
  const map = new Map<ID, RefEntry>();
  const add = (id: ID, locator: string | undefined, where: string) => {
    let e = map.get(id);
    if (!e) { e = { n: map.size + 1, source: sources[id], sourceId: id, locators: [], where: [] }; map.set(id, e); }
    if (locator && !e.locators.includes(locator)) e.locators.push(locator);
    if (where && !e.where.includes(where) && e.where.length < 6) e.where.push(where);
  };
  walkStrings(page.header, (s) => { if (s.includes('@[')) for (const m of s.matchAll(CITE_RE)) add(m[2], undefined, 'header'); });
  for (const b of page.blocks) for (const c of blockCites(b)) add(c.id, c.locator, c.where);
  return [...map.values()];
}

/** "Brennen, C. E. (1994). Cavitation in centrifugal pumps. Oxford University Press." style line. */
export function citationText(s: Source | undefined): string {
  if (!s) return 'Missing source';
  if (s.kind === 'assumption') return `Assumption: ${s.title}${s.summary ? ' — ' + s.summary : ''}`;
  if (s.kind === 'measurement') {
    const bits = [s.title, s.instrument, s.measuredBy && `measured by ${s.measuredBy}`, s.measuredAt && new Date(s.measuredAt).toISOString().slice(0, 10)];
    return 'Measurement: ' + bits.filter(Boolean).join(', ');
  }
  if (s.kind === 'page') return `Notebook page: ${s.title}`;
  const parts: string[] = [];
  if (s.identifier) parts.push(s.identifier);
  if (s.authors) parts.push(s.authors + (s.year ? ` (${s.year})` : ''));
  parts.push(s.title);
  if (s.publisher) parts.push(s.publisher);
  if (s.year && !s.authors) parts.push(s.year);
  if (s.doi) parts.push('doi:' + s.doi);
  else if (s.url) parts.push(s.url);
  return parts.join('. ').replace(/\.\./g, '.') + (s.superseded ? ' [superseded]' : '');
}

/** Heading for the generated reference list: avoids repeating a page's own "References" section title. */
export function refListTitle(page: Page): string {
  return page.blocks.some((b) => b.type === 'section' && /^references?$/i.test(String(b.data?.title ?? '').trim())) ? 'Cited sources' : 'References';
}
