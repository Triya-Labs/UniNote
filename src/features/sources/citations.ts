// Who cites what: every place a source is referenced, per page and across the vault.
import { useMemo } from 'react';
import type { Block, ID, Page, Source } from '../../types';
import { useStore, vaultPages, type AppState } from '../../store';
import { blockToText } from '../../editor/markdown';
import { pageQuantities } from '../../calc/api';

export type CiteWhere = 'inline' | 'block' | 'quote' | 'calc' | 'file' | 'header' | 'cell';

export interface Citation {
  sourceId: ID;
  locator?: string;
  pageId: ID;
  blockId?: ID; // undefined for page-header citations
  where: CiteWhere;
  /** For calc lines: the quantity name; for headers: the field name. */
  detail?: string;
  /** Short readable text of the citing block / line. */
  snippet: string;
}

const CITE_RE = /@\[([^\]\n]+)\]\(([a-z0-9]+)\)/g;

/** Walk every string inside a value (block data) and collect inline cites. */
function collectInline(v: any, out: { id: ID; label: string }[], depth = 0) {
  if (depth > 6 || v == null) return;
  if (typeof v === 'string') {
    if (v.includes('@[')) for (const m of v.matchAll(CITE_RE)) out.push({ id: m[2], label: m[1] });
    return;
  }
  if (Array.isArray(v)) { for (const x of v) collectInline(x, out, depth + 1); return; }
  if (typeof v === 'object') for (const k in v) collectInline(v[k], out, depth + 1);
}

const clip = (s: string, n = 140) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

function snippetOf(b: Block): string {
  try { return clip(blockToText(b)); } catch { return ''; }
}

function calcLine(source: string, name: string): string {
  const line = source.split('\n').find((l) => l.trim().split(/\s*=/)[0].trim() === name);
  return clip(line ?? name, 90);
}

/** All citations made by one block. */
export function blockCitations(b: Block, pageId: ID): Citation[] {
  const out: Citation[] = [];
  let snip: string | null = null;
  const snippet = () => (snip ??= snippetOf(b));
  for (const r of b.sources ?? []) out.push({ sourceId: r.sourceId, locator: r.locator, pageId, blockId: b.id, where: 'block', snippet: snippet() });
  const d = b.data ?? {};
  if (b.type === 'quote' && d.sourceId) out.push({ sourceId: d.sourceId, locator: d.locator || undefined, pageId, blockId: b.id, where: 'quote', snippet: snippet() });
  if (b.type === 'file' && d.sourceId) out.push({ sourceId: d.sourceId, pageId, blockId: b.id, where: 'file', snippet: d.name || 'Attached file' });
  if (b.type === 'calc' && d.lineSources) {
    for (const [name, refs] of Object.entries(d.lineSources as Record<string, { sourceId: ID; locator?: string }[]>)) {
      for (const r of refs ?? []) out.push({ sourceId: r.sourceId, locator: r.locator, pageId, blockId: b.id, where: 'calc', detail: name, snippet: calcLine(d.source ?? '', name) });
    }
  }
  if ((b.type === 'table' || b.type === 'datalog') && d.cellSources) {
    const colName = (cid: string) => d.columns?.find((c: any) => c.id === cid)?.name ?? 'cell';
    for (const [rowId, cols] of Object.entries(d.cellSources as Record<string, Record<string, { sourceId: ID; locator?: string }[]>>)) {
      const rowIx = d.rows?.findIndex((r: any) => r.id === rowId) ?? -1;
      for (const [cid, refs] of Object.entries(cols ?? {})) for (const r of refs ?? []) {
        out.push({ sourceId: r.sourceId, locator: r.locator, pageId, blockId: b.id, where: 'cell', detail: `${colName(cid)}${rowIx >= 0 ? ` row ${rowIx + 1}` : ''}`, snippet: d.rows?.[rowIx]?.cells?.[cid] ?? snippet() });
      }
    }
  }
  const inl: { id: ID; label: string }[] = [];
  collectInline(d, inl);
  for (const c of inl) out.push({ sourceId: c.id, pageId, blockId: b.id, where: 'inline', detail: c.label, snippet: snippet() });
  return out;
}

const blockCiteMemo = new WeakMap<Block, Citation[]>();
const pageCiteMemo = new WeakMap<Page, Citation[]>();

/** All citations on a page, in reading order. Memoised per page object, and per block object underneath, so a
 *  keystroke re-scans only the one block that changed. */
export function pageCitations(page: Page): Citation[] {
  const hit = pageCiteMemo.get(page);
  if (hit) return hit;
  const out: Citation[] = [];
  for (const [k, v] of Object.entries(page.header ?? {})) {
    if (v && v.includes('@[')) for (const m of v.matchAll(CITE_RE)) out.push({ sourceId: m[2], pageId: page.id, where: 'header', detail: k, snippet: `${k}: ${m[1]}` });
  }
  for (const b of page.blocks) {
    let bc = blockCiteMemo.get(b);
    if (!bc) blockCiteMemo.set(b, (bc = blockCitations(b, page.id)));
    out.push(...bc);
  }
  pageCiteMemo.set(page, out);
  return out;
}

/** Sources cited on a page, grouped, in order of first appearance. */
export function pageSources(page: Page): { sourceId: ID; refs: Citation[] }[] {
  const map = new Map<ID, Citation[]>();
  for (const c of pageCitations(page)) {
    if (!map.has(c.sourceId)) map.set(c.sourceId, []);
    map.get(c.sourceId)!.push(c);
  }
  return [...map].map(([sourceId, refs]) => ({ sourceId, refs }));
}

// ------------------------------------------------------------------ vault index (memoised per pages object)

let cacheKey: Record<ID, Page> | null = null;
let cacheVault = '';
let cacheIndex = new Map<ID, Citation[]>();

/** sourceId → every citation in the vault. Re-assembled when the pages map changes, from per-page memoised lists
 *  (so a keystroke costs one page scan, not the whole vault). */
export function citationIndex(s: AppState = useStore.getState()): Map<ID, Citation[]> {
  if (cacheKey === s.pages && cacheVault === s.vaultId) return cacheIndex;
  const idx = new Map<ID, Citation[]>();
  for (const p of vaultPages(s)) {
    for (const c of pageCitations(p)) {
      if (!idx.has(c.sourceId)) idx.set(c.sourceId, []);
      idx.get(c.sourceId)!.push(c);
    }
  }
  cacheKey = s.pages; cacheVault = s.vaultId; cacheIndex = idx;
  return idx;
}

/** Every block in the vault that cites a source ("used by"). */
export function citingBlocks(sourceId: ID, s: AppState = useStore.getState()): Citation[] {
  return citationIndex(s).get(sourceId) ?? [];
}

/** Citations grouped by page (page order: most recently edited first). */
export function groupByPage(cites: Citation[], s: AppState = useStore.getState()): { page: Page; refs: Citation[] }[] {
  const m = new Map<ID, Citation[]>();
  for (const c of cites) { if (!m.has(c.pageId)) m.set(c.pageId, []); m.get(c.pageId)!.push(c); }
  return [...m].map(([id, refs]) => ({ page: s.pages[id], refs })).filter((g) => g.page).sort((a, b) => b.page.updatedAt - a.page.updatedAt);
}

/** React hook: live list of citations of a source. */
export function useCitingBlocks(sourceId?: ID): Citation[] {
  const pages = useStore((s) => s.pages);
  const vaultId = useStore((s) => s.vaultId);
  return useMemo(() => (sourceId ? citingBlocks(sourceId) : []), [pages, vaultId, sourceId]);
}

/** React hook: live sourceId → count of citing places. */
export function useCitationCounts(): Map<ID, number> {
  const pages = useStore((s) => s.pages);
  const vaultId = useStore((s) => s.vaultId);
  return useMemo(() => {
    const m = new Map<ID, number>();
    for (const [k, v] of citationIndex()) m.set(k, new Set(v.map((c) => c.blockId ?? c.pageId + ':h')).size);
    return m;
  }, [pages, vaultId]);
}

// ------------------------------------------------------------------ unsourced

export interface Unsourced {
  blockId: ID;
  kind: 'input' | 'callout' | 'quote';
  label: string;
  detail?: string;
}

const NEEDS_SOURCE_CALLOUTS = new Set(['assumption', 'warning', 'verify', 'decision']);

/** Inputs, excerpts and claims on the page that carry no source. */
export function unsourcedOnPage(page: Page): Unsourced[] {
  const out: Unsourced[] = [];
  for (const q of pageQuantities(page)) {
    if (q.isInput && !q.sourced) out.push({ blockId: q.blockId, kind: 'input', label: q.name, detail: q.display || q.expr });
  }
  for (const b of page.blocks) {
    const cites = blockCitations(b, page.id);
    if (b.type === 'quote' && !b.data?.sourceId && !cites.length && (b.data?.text ?? '').trim()) {
      out.push({ blockId: b.id, kind: 'quote', label: 'Excerpt', detail: clip(b.data.text, 80) });
    }
    if (b.type === 'callout' && NEEDS_SOURCE_CALLOUTS.has(b.data?.type) && !cites.length && (b.data?.text ?? '').trim()) {
      out.push({ blockId: b.id, kind: 'callout', label: calloutName(b.data.type), detail: clip(b.data.text, 80) });
    }
  }
  return out;
}

const calloutName = (t: string) => ({ assumption: 'Assumption', warning: 'Warning', verify: 'To verify', decision: 'Decision', note: 'Note', question: 'Question' } as any)[t] ?? 'Callout';

/** Find a Library entry that holds a file. */
export function sourceForFile(fileId: ID, s: AppState = useStore.getState()): Source | undefined {
  return Object.values(s.sources).find((x) => x.vaultId === s.vaultId && x.fileId === fileId);
}
