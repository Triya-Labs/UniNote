// Diff helpers for history and compare: block alignment by id, word-level text diff, quantity moves.
import type { Block, ID, Page, Revision, Snapshot } from '../../types';
import { blockToText } from '../../editor/markdown';
import { pageQuantities, type QuantityInfo } from '../../calc/api';

export type BlockChange = 'same' | 'changed' | 'added' | 'removed';

export interface DiffRow {
  id: ID;
  a?: Block;
  b?: Block;
  change: BlockChange;
  moved?: boolean;
}

/** Content signature of a block, ignoring bookkeeping (timestamps, changed flag). */
export function blockSig(b: Block): string {
  return stableStringify({ t: b.type, d: b.data, s: b.sources ?? [], m: b.margin ?? [], k: !!b.keepWhole });
}

export function stableStringify(v: any): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

/** Align two block lists by block id, keeping the order of B and slotting removed blocks where they were. */
export function diffBlocks(A: Block[], B: Block[]): DiffRow[] {
  const inA = new Map(A.map((b, i) => [b.id, i]));
  const inB = new Map(B.map((b, i) => [b.id, i]));
  const rows: DiffRow[] = [];
  const used = new Set<ID>();
  let i = 0, j = 0;
  while (i < A.length || j < B.length) {
    const a = A[i], b = B[j];
    if (a && used.has(a.id)) { i++; continue; }
    if (a && !inB.has(a.id)) { rows.push({ id: a.id, a, change: 'removed' }); i++; continue; }
    if (b && !inA.has(b.id)) { rows.push({ id: b.id, b, change: 'added' }); j++; continue; }
    if (a && b && a.id === b.id) {
      rows.push({ id: a.id, a, b, change: blockSig(a) === blockSig(b) ? 'same' : 'changed' });
      used.add(a.id); i++; j++; continue;
    }
    if (b) {
      const aa = A[inA.get(b.id)!];
      rows.push({ id: b.id, a: aa, b, change: blockSig(aa) === blockSig(b) ? 'same' : 'changed', moved: true });
      used.add(b.id); j++; continue;
    }
    i++;
  }
  return rows;
}

// ------------------------------------------------------------------ text

/** Text used for word-level diffs. */
export function diffText(b: Block | undefined): string {
  if (!b) return '';
  const d = b.data ?? {};
  switch (b.type) {
    case 'calc': return d.source ?? '';
    case 'code': return d.code ?? '';
    case 'equation': return d.latex ?? '';
    case 'section': return d.title ?? '';
    case 'checklist': return (d.items ?? []).map((it: any) => `${it.done ? '[x]' : '[ ]'} ${it.text}`).join('\n');
    default:
      try { return blockToText(b); } catch { return JSON.stringify(d); }
  }
}

export type WordOp = { op: 'eq' | 'ins' | 'del'; s: string };

const tokenize = (s: string) => s.match(/\s+|[A-Za-z0-9_.]+|[^\sA-Za-z0-9_.]/g) ?? [];

/** Word-level diff (LCS); falls back to whole replacement for very long texts. */
export function wordDiff(a: string, b: string): WordOp[] {
  if (a === b) return a ? [{ op: 'eq', s: a }] : [];
  const x = tokenize(a), y = tokenize(b);
  if (x.length * y.length > 4_000_000) return [{ op: 'del', s: a }, { op: 'ins', s: b }];
  // trim common prefix / suffix
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let q = 0;
  while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
  const xs = x.slice(p, x.length - q), ys = y.slice(p, y.length - q);
  const n = xs.length, m = ys.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = xs[i] === ys[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops: WordOp[] = [];
  const push = (op: WordOp['op'], s: string) => {
    const last = ops[ops.length - 1];
    if (last && last.op === op) last.s += s; else ops.push({ op, s });
  };
  if (p) push('eq', x.slice(0, p).join(''));
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (xs[i] === ys[j]) { push('eq', xs[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push('del', xs[i]); i++; }
    else { push('ins', ys[j]); j++; }
  }
  while (i < n) push('del', xs[i++]);
  while (j < m) push('ins', ys[j++]);
  if (q) push('eq', x.slice(x.length - q).join(''));
  return ops;
}

// ------------------------------------------------------------------ numbers

export interface QtyMove {
  name: string;
  blockId: ID;
  before?: string;
  after?: string;
  isInput: boolean;
  kind: 'moved' | 'added' | 'removed';
}

export function safeQuantities(p: Page): QuantityInfo[] {
  try { return pageQuantities(p) ?? []; } catch (e) { console.warn('pageQuantities failed', e); return []; }
}

/** Quantities whose value (display) differs between two versions of a page. */
export function quantityMoves(a: Page, b: Page): QtyMove[] {
  const qa = safeQuantities(a), qb = safeQuantities(b);
  const key = (q: QuantityInfo) => q.name;
  const ma = new Map(qa.map((q) => [key(q), q]));
  const mb = new Map(qb.map((q) => [key(q), q]));
  const out: QtyMove[] = [];
  for (const q of qb) {
    const o = ma.get(key(q));
    const disp = q.error ? `error: ${q.error}` : q.display;
    if (!o) out.push({ name: q.name, blockId: q.blockId, after: disp, isInput: q.isInput, kind: 'added' });
    else {
      const od = o.error ? `error: ${o.error}` : o.display;
      if (od !== disp) out.push({ name: q.name, blockId: q.blockId, before: od, after: disp, isInput: q.isInput || o.isInput, kind: 'moved' });
    }
  }
  for (const q of qa) if (!mb.has(key(q))) out.push({ name: q.name, blockId: q.blockId, before: q.display, isInput: q.isInput, kind: 'removed' });
  return out;
}

// ------------------------------------------------------------------ versions

export type Version =
  | { kind: 'current'; id: 'current'; at: number; label: string; page: Page }
  | { kind: 'revision'; id: ID; at: number; label: string; rev: Revision; page: Page }
  | { kind: 'snapshot'; id: ID; at: number; label: string; snap: Snapshot; page: Page };

/** A synthetic page holding the blocks of a past version. */
export function pageAt(page: Page, v: { blocks: Block[]; title: string; header?: Record<string, string> }, extra: Partial<Page> = {}): Page {
  return { ...page, blocks: v.blocks, title: v.title, header: v.header ?? page.header, ...extra };
}

/** Did block `id` change between consecutive snapshots? Returns the indexes of snapshots where it did. */
export function blockChangePoints(snaps: { blocks: Block[] }[], id: ID): number[] {
  const out: number[] = [];
  let prev: string | null | undefined;
  snaps.forEach((s, i) => {
    const b = s.blocks.find((x) => x.id === id);
    const sig = b ? blockSig(b) : null;
    if (i === 0 ? sig != null : sig !== prev) out.push(i);
    prev = sig;
  });
  return out;
}
