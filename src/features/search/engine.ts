// UniNote search engine — exact and predictable.
//
// Query language (spec §7):
//   plain words          every word must appear (case-insensitive) in titles, text, tables, captions, code, PDF text,
//                        file names, header fields or tags. "quoted phrases" match as a whole.
//   sigma_allow  σ  \sigma   symbols in equations and calculations (σ, \sigma and sigma are the same symbol)
//   > 10 bar  <= 5 mm  = 3 m quantities compared in SI, whatever unit they were written in
//   @ISO 5167  @Brennen     notes citing that source (identifier, title or authors)
//   is:assumption open      callouts (assumption|question|decision|warning|verify), is:action, is:unsourced,
//                           is:pinned, is:sealed, is:locked; optional open / closed after it
//   has:sketch …            pages with that kind of block (sketch, plot, table, image, pdf, calc, equation, audio, code, comment…)
//   in:Pump skid 2025       notebook by name (greedy against existing names, or in:"quoted")
//   2024                    created or edited in that year
//   kind:calc  status:issued  #tag  tag:x
//
// The engine is pure: search(query, state, extra) -> results. Per-page indexes are memoised on the page object.

import type { Block, CustomKind, ID, Notebook, Page, Source, StatusState, CalloutType } from '../../types';
import { parseQuantity, pageQuantities } from '../../calc/api';
import { inlineToText, extractTags } from '../../editor/inline';
import { blockToText } from '../../editor/markdown';
import { KINDS, SYSTEM_KINDS } from '../../kinds';

// ------------------------------------------------------------------ public types

export interface SearchState {
  vaultId: ID;
  pages: Record<ID, Page>;
  notebooks: Record<ID, Notebook>;
  sources: Record<ID, Source>;
  customKinds?: CustomKind[];
}

export interface SearchExtra {
  /** Extracted file text (PDF) and names by file id, loaded asynchronously when the palette opens. */
  files?: Map<ID, { name: string; text?: string; /** text.toLowerCase(), computed once (multi-MB PDFs are searched per keystroke) */ lower?: string }>;
  decimal?: '.' | ',';
  /** Max number of hits returned (default 400). */
  limit?: number;
  /** Max hits per page (default 4). */
  perPage?: number;
}

export type CmpOp = '>' | '<' | '>=' | '<=' | '=';

export interface QCmp {
  op: CmpOp;
  si: number;
  dim: string;
  label: string; // as typed, e.g. "> 10 bar"
}

export type FilterChip = { key: string; label: string; ok: boolean };

export interface ParsedQuery {
  raw: string;
  commandsOnly: boolean;
  terms: string[]; // lowercase text terms (words and phrases)
  cmps: QCmp[];
  cites: { label: string; ids: Set<ID> }[];
  is: { what: string; state?: 'open' | 'closed' }[];
  has: string[];
  notebooks: { label: string; ids: Set<ID> } | null;
  years: number[];
  kinds: { label: string; ids: Set<string> } | null;
  statuses: StatusState[];
  tags: string[];
  /** Notebook-defined typed properties: prop:Equipment=P-101 (value may be empty: "has a value"). */
  props: { key: string; value: string }[];
  chips: FilterChip[];
  /** True when the query has page/block filters (not only plain words). */
  filtered: boolean;
  empty: boolean;
}

export interface HitRange { start: number; end: number }

export interface SearchHit {
  key: string;
  pageId: ID;
  blockId?: ID;
  notebookId: ID;
  blockType?: string;
  snippet: string;
  ranges: HitRange[];
  mono?: boolean;
  detail?: string; // e.g. matched quantity "T_out = 34.2 °C"
  at: number; // page updatedAt
  score: number;
  first: boolean; // first hit of its page (UI shows the page title)
  more: number; // on the last hit of a page: matching blocks not shown
}

export interface SearchGroup {
  notebookId: ID;
  hits: SearchHit[];
  pages: number;
}

export interface SourceHit {
  key: string;
  sourceId: ID;
  snippet: string;
  ranges: HitRange[];
}

export interface SearchResult {
  query: ParsedQuery;
  groups: SearchGroup[];
  hits: SearchHit[]; // flat, in display order
  sources: SourceHit[];
  pageCount: number;
  truncated: boolean;
}

// ------------------------------------------------------------------ symbols

const GREEK: Record<string, string> = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ϑ: 'theta',
  ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi', ο: 'omicron', π: 'pi', ρ: 'rho', σ: 'sigma',
  ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
  Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega'
};
const GREEK_NAMES = new Set(Object.values(GREEK).map((s) => s.toLowerCase()).concat(['varepsilon', 'vartheta', 'varphi']));
const NAME_TO_GREEK: Record<string, string> = {};
for (const [g, n] of Object.entries(GREEK)) if (!(n in NAME_TO_GREEK)) NAME_TO_GREEK[n] = g;

/** σ_allow, \sigma_{allow}, sigma_allow → "sigma_allow" (lowercase). */
export function normSymbol(s: string): string {
  return s
    .replace(/[Ͱ-Ͽµ]/g, (c) => GREEK[c] ?? c)
    .replace(/\\(var)?([a-zA-Z]+)/g, (_m, v, n) => (v && GREEK_NAMES.has('var' + n.toLowerCase()) ? n : n))
    .replace(/[{}]/g, '')
    .toLowerCase();
}

function isSymbolTerm(t: string) {
  return /[Ͱ-Ͽ]/.test(t) || t.startsWith('\\') || (t.includes('_') && /^[\\\wͰ-Ͽ{}]+$/.test(t)) || GREEK_NAMES.has(t.toLowerCase());
}

function identifiers(src: string): string[] {
  return normSymbol(src).match(/[a-z][a-z0-9_]*/g) ?? [];
}

// ------------------------------------------------------------------ query parsing

const FILTER_KEY = /^(in|kind|status|is|has|tag):/i;
const CMP_RE = /^(>=|<=|≥|≤|>|<|=)(.*)$/;
const IS_TYPES: Record<string, string> = {
  assumption: 'assumption', assumptions: 'assumption',
  question: 'question', questions: 'question', 'open-question': 'question',
  decision: 'decision', decisions: 'decision',
  warning: 'warning', warnings: 'warning',
  verify: 'verify', 'to-verify': 'verify', toverify: 'verify',
  note: 'note',
  action: 'action', actions: 'action', todo: 'action', task: 'action',
  unsourced: 'unsourced',
  pinned: 'pinned', sealed: 'sealed', locked: 'locked'
};
const STATE_WORDS: Record<string, 'open' | 'closed'> = { open: 'open', unresolved: 'open', closed: 'closed', resolved: 'closed', done: 'closed' };
const HAS_TYPES: Record<string, string[]> = {
  sketch: ['sketch'], ink: ['sketch'], drawing: ['sketch'], plot: ['plot'], chart: ['plot'], graph: ['plot'],
  table: ['table', 'datalog'], datalog: ['datalog'], log: ['datalog'], image: ['image'], photo: ['image'], picture: ['image'],
  pdf: ['file:pdf'], file: ['file'], attachment: ['file'], calc: ['calc'], calculation: ['calc'], equation: ['equation'], math: ['equation'],
  audio: ['audio'], voice: ['audio'], memo: ['audio'], code: ['code'], comment: ['comment'], comments: ['comment'],
  diagram: ['diagram'], quote: ['quote'], excerpt: ['quote'], checklist: ['checklist'], callout: ['callout'], property: ['property'],
  chemistry: ['chemistry'], stamp: ['stamp'], signature: ['stamp:signature'], link: ['link'], links: ['link'], mirror: ['mirror']
};
export const HAS_KEYS = ['sketch', 'plot', 'table', 'image', 'pdf', 'calc', 'equation', 'audio', 'code', 'comment', 'diagram', 'quote', 'checklist', 'file'];
const STATUSES: Record<string, StatusState> = { draft: 'draft', check: 'check', 'for-check': 'check', checked: 'checked', issued: 'issued' };

interface Tok { s: string; quoted: boolean }

function tokenize(q: string): Tok[] {
  const out: Tok[] = [];
  const re = /(\S*?)"([^"]*)"?|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    if (m[3] != null) out.push({ s: m[3], quoted: false });
    else if (m[1]) out.push({ s: m[1] + m[2], quoted: true }); // key:"value with spaces"
    else out.push({ s: m[2], quoted: true });
  }
  return out;
}

const isFilterTok = (t: Tok) => !t.quoted && (FILTER_KEY.test(t.s) || /^[#@]/.test(t.s) || CMP_RE.test(t.s));

/** Consume words greedily while `matches(joined)` stays true. Returns the joined value and how many extra tokens were used. */
function greedy(first: string, rest: Tok[], i: number, matches: (s: string) => boolean): { value: string; used: number } {
  let value = first;
  let used = 0;
  if (!matches(value)) return { value, used };
  while (i + used < rest.length) {
    const nt = rest[i + used];
    if (nt.quoted || isFilterTok(nt)) break;
    const cand = value + ' ' + nt.s;
    if (!matches(cand)) break;
    value = cand;
    used++;
  }
  return { value, used };
}

function sourceHay(s: Source) {
  return [s.identifier, s.title, s.authors, s.bibKey, s.doi].filter(Boolean).join(' · ').toLowerCase();
}

function kindList(state: SearchState) {
  const list: { id: string; name: string }[] = [
    ...KINDS.map((k) => ({ id: k.id as string, name: k.name.toLowerCase() })),
    ...Object.entries(SYSTEM_KINDS).map(([id, k]) => ({ id, name: k.name.toLowerCase() })),
    ...(state.customKinds ?? []).filter((k) => k.vaultId === state.vaultId).map((k) => ({ id: 'custom:' + k.id, name: k.name.toLowerCase() }))
  ];
  return list;
}

export function parseQuery(raw: string, state: SearchState, decimal: '.' | ',' = '.'): ParsedQuery {
  const q: ParsedQuery = {
    raw, commandsOnly: raw.trimStart().startsWith('>') && !/^\s*>=?\s*[-+.\d]/.test(raw), terms: [], cmps: [], cites: [], is: [], has: [],
    notebooks: null, years: [], kinds: null, statuses: [], tags: [], props: [], chips: [], filtered: false, empty: !raw.trim()
  };
  if (q.commandsOnly) return q;
  const toks = tokenize(raw);
  const nbs = Object.values(state.notebooks).filter((n) => n.vaultId === state.vaultId && !n.trashed);
  const srcs = Object.values(state.sources).filter((s) => s.vaultId === state.vaultId);
  const kinds = kindList(state);

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const s = t.s;
    const lower = s.toLowerCase();
    const rest = toks;
    const after = i + 1;
    const keyM = !t.quoted || s.includes(':') ? /^(in|kind|status|is|has|tag|prop):(.*)$/is.exec(s) : null;

    // quantity comparison
    const cm = !t.quoted ? CMP_RE.exec(s) : null;
    if (cm) {
      const op = ({ '≥': '>=', '≤': '<=' } as Record<string, string>)[cm[1]] ?? cm[1];
      let num = cm[2];
      let used = 0;
      if (!num && rest[after] && !rest[after].quoted) { num = rest[after].s; used = 1; }
      const pq0 = num ? parseQuantity(num, decimal) : null;
      if (pq0) {
        let pq = pq0;
        let label = `${op} ${num}`;
        // A unit can follow as the next token ("> 10 bar").
        const nx = rest[i + 1 + used];
        if (!pq0.unit && nx && !nx.quoted && !isFilterTok(nx)) {
          const withUnit = parseQuantity(num + ' ' + nx.s, decimal);
          if (withUnit && withUnit.unit) { pq = withUnit; used++; label = `${op} ${num} ${nx.s}`; }
        }
        q.cmps.push({ op: op as CmpOp, si: pq.si, dim: pq.dim, label });
        q.chips.push({ key: 'qty', label, ok: true });
        i += used;
        continue;
      }
    }

    if (keyM) {
      const key = keyM[1].toLowerCase();
      let val = keyM[2];
      if (key === 'in') {
        let ids: Set<ID>;
        let label = val;
        if (t.quoted || !val) {
          const v = val.toLowerCase();
          ids = new Set(nbs.filter((n) => n.title.toLowerCase().includes(v)).map((n) => n.id));
        } else {
          const g = greedy(val, rest, after, (x) => nbs.some((n) => n.title.toLowerCase().includes(x.toLowerCase())));
          i += g.used;
          label = g.value;
          const v = g.value.toLowerCase();
          ids = new Set(nbs.filter((n) => n.title.toLowerCase().includes(v)).map((n) => n.id));
        }
        q.notebooks = q.notebooks ? { label: q.notebooks.label + ', ' + label, ids: new Set([...q.notebooks.ids].filter((x) => ids.has(x))) } : { label, ids };
        q.chips.push({ key: 'in', label: 'in: ' + label, ok: ids.size > 0 });
        continue;
      }
      if (key === 'kind') {
        const matchK = (x: string) => { const v = x.toLowerCase(); return kinds.some((k) => k.id.startsWith(v) || k.name.includes(v)); };
        let value = val;
        if (!t.quoted && val) { const g = greedy(val, rest, after, matchK); i += g.used; value = g.value; }
        const v = value.toLowerCase();
        const exact = kinds.filter((k) => k.id === v || k.name === v);
        const ids = new Set((exact.length ? exact : kinds.filter((k) => k.id.startsWith(v) || k.name.includes(v))).map((k) => k.id));
        q.kinds = { label: value, ids: q.kinds ? new Set([...ids].filter((x) => q.kinds!.ids.has(x))) : ids };
        q.chips.push({ key: 'kind', label: 'kind: ' + value, ok: ids.size > 0 });
        continue;
      }
      if (key === 'status') {
        const st = STATUSES[val.toLowerCase()];
        if (st) q.statuses.push(st);
        q.chips.push({ key: 'status', label: 'status: ' + val, ok: !!st });
        if (!st) q.statuses.push('__none__' as StatusState);
        continue;
      }
      if (key === 'is') {
        const what = IS_TYPES[val.toLowerCase()];
        let state: 'open' | 'closed' | undefined;
        const nx = rest[after];
        if (nx && !nx.quoted && STATE_WORDS[nx.s.toLowerCase()]) { state = STATE_WORDS[nx.s.toLowerCase()]; i++; }
        if (STATE_WORDS[val.toLowerCase()] && q.is.length) { q.is[q.is.length - 1].state = STATE_WORDS[val.toLowerCase()]; continue; }
        q.is.push({ what: what ?? '__none__', state });
        q.chips.push({ key: 'is', label: 'is: ' + val + (state ? ' ' + state : ''), ok: !!what });
        continue;
      }
      if (key === 'has') {
        const h = HAS_TYPES[val.toLowerCase()];
        q.has.push(h ? val.toLowerCase() : '__none__');
        q.chips.push({ key: 'has', label: 'has: ' + val, ok: !!h });
        continue;
      }
      if (key === 'tag') {
        const v = val.replace(/^#/, '').toLowerCase();
        if (v) { q.tags.push(v); q.chips.push({ key: 'tag', label: '#' + v, ok: true }); }
        continue;
      }
      if (key === 'prop') {
        // prop:Equipment=P-101 · prop:"Sample ID"=S-12 · prop:Status (any value)
        const pm = /^([^=]+)=(.*)$/.exec(val);
        const k = (pm?.[1] ?? val).trim().toLowerCase();
        const v = (pm?.[2] ?? '').trim().toLowerCase();
        if (k) { q.props.push({ key: k, value: v }); q.chips.push({ key: 'prop', label: v ? `${k} = ${v}` : k, ok: true }); }
        continue;
      }
    }

    if (!t.quoted && s.startsWith('#') && s.length > 1) {
      const v = s.slice(1).toLowerCase();
      q.tags.push(v);
      q.chips.push({ key: 'tag', label: '#' + v, ok: true });
      continue;
    }

    if (s.startsWith('@') && (s.length > 1 || t.quoted)) {
      let value = s.slice(1);
      const matchS = (x: string) => { const v = x.toLowerCase(); return srcs.some((src) => sourceHay(src).includes(v)); };
      if (!t.quoted) { const g = greedy(value, rest, after, matchS); i += g.used; value = g.value; }
      const v = value.toLowerCase();
      const ids = new Set(srcs.filter((src) => sourceHay(src).includes(v)).map((src) => src.id));
      q.cites.push({ label: value, ids });
      q.chips.push({ key: 'cite', label: '@' + value, ok: ids.size > 0 });
      continue;
    }

    if (!t.quoted && /^(19|20)\d\d$/.test(s)) {
      q.years.push(Number(s));
      q.chips.push({ key: 'year', label: s, ok: true });
      continue;
    }

    if (lower) q.terms.push(t.quoted ? lower : lower);
  }

  q.filtered = !!(q.cmps.length || q.cites.length || q.is.length || q.has.length || q.notebooks || q.years.length || q.kinds || q.statuses.length || q.tags.length || q.props.length);
  return q;
}

// ------------------------------------------------------------------ per-page index

interface Qty { si: number; dim: string; label: string }

interface BlockIdx {
  block: Block;
  text: string; // display text (single spaces, newlines kept for mono blocks)
  lower: string;
  mono: boolean;
  syms: string[] | null; // identifiers in math contexts
  cites: Set<ID>;
  tags: string[];
  fileId?: ID;
  fileName?: string;
  pdf?: boolean;
}

interface PageIdx {
  page: Page;
  title: string;
  titleL: string;
  headerL: string;
  tagsL: string[];
  blocks: BlockIdx[];
  years: Set<number>;
  hasTypes: Set<string>;
}

const pageMemo = new WeakMap<Page, PageIdx>();
const calcQtyMemo = new WeakMap<Page, Map<ID, Qty[]>>();
const blockQtyMemo = new WeakMap<Block, Qty[]>();
const unsourcedMemo = new WeakMap<Block, string[]>();

/** Quantities of a block, computed only when a query compares quantities (memoised per block object). */
function qtysOf(p: Page, b: BlockIdx, decimal: '.' | ','): Qty[] {
  const blk = b.block;
  const hit = blockQtyMemo.get(blk);
  if (hit) return hit;
  const d: any = blk.data ?? {};
  let qtys: Qty[] = [];
  if (blk.type === 'calc') {
    let byBlock = calcQtyMemo.get(p);
    if (!byBlock) {
      byBlock = new Map();
      let calcQ: ReturnType<typeof pageQuantities> = [];
      try { calcQ = pageQuantities(p) ?? []; } catch { calcQ = []; }
      for (const q of calcQ) {
        if (!q.si || !Number.isFinite(q.si.value)) continue;
        const arr = byBlock.get(q.blockId) ?? [];
        arr.push({ si: q.si.value, dim: q.si.dim, label: `${q.name} = ${q.display}` });
        byBlock.set(q.blockId, arr);
      }
      calcQtyMemo.set(p, byBlock);
    }
    qtys = byBlock.get(blk.id) ?? calcFallbackQtys(d.source ?? '', decimal);
  } else if (blk.type === 'table' || blk.type === 'datalog') {
    for (const c of d.columns ?? []) {
      if (c.type !== 'number' && c.type !== 'formula') continue;
      for (const r of d.rows ?? []) {
        const v = String(r.cells?.[c.id] ?? '').trim();
        if (!v) continue;
        let pq = parseQuantity(v, decimal);
        if (pq && !pq.unit && c.unit) pq = parseQuantity(`${v} ${c.unit}`, decimal) ?? pq;
        if (pq) qtys.push({ si: pq.si, dim: pq.dim, label: `${c.name} = ${v}${c.unit && !/[a-z]/i.test(v) ? ' ' + c.unit : ''}` });
      }
    }
  } else if (blk.type === 'property') {
    for (const pr of d.props ?? []) {
      const pq = parseQuantity(String(pr.value ?? ''), decimal);
      if (pq) qtys.push({ si: pq.si, dim: pq.dim, label: `${d.name ? d.name + '.' : ''}${pr.key} = ${pr.value}` });
    }
  } else if (!b.mono && b.text) qtys = textQtys(b.text, decimal);
  blockQtyMemo.set(blk, qtys);
  return qtys;
}

const CITE_RE = /@\[[^\]\n]*\]\(([a-z0-9]+)\)/g;
const TEXT_QTY_RE = /(?<![\w.,])([-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)\s?((?:°[CF]?|[A-Za-zµμΩ%])[A-Za-z0-9µμΩ°/^·*²³]*(?:\([ag]\))?)/g;

function textOf(b: Block): { text: string; mono: boolean; raw: string[] } {
  const d: any = b.data ?? {};
  const raw: string[] = [];
  let text = '';
  let mono = false;
  const it = (s?: string) => (s ? inlineToText(String(s)) : '');
  switch (b.type) {
    case 'text': raw.push(d.text ?? ''); text = it(d.text); break;
    case 'checklist':
      raw.push(...(d.items ?? []).map((x: any) => x.text ?? ''));
      text = (d.items ?? []).map((x: any) => [it(x.text), x.owner ? `@${x.owner}` : '', x.due ?? ''].filter(Boolean).join(' ')).join('\n');
      break;
    case 'callout': raw.push(d.text ?? ''); text = it(d.text); break;
    case 'code': text = d.code ?? ''; mono = true; break;
    case 'quote': raw.push(d.text ?? ''); text = [it(d.text), d.locator].filter(Boolean).join(' — '); break;
    case 'equation': text = [d.latex, d.label].filter(Boolean).join('  '); mono = true; break;
    case 'calc': text = d.source ?? ''; mono = true; break;
    case 'table': case 'datalog': {
      const cols: any[] = d.columns ?? [];
      const head = [d.title, d.name, cols.map((c) => c.name + (c.unit ? ` [${c.unit}]` : '')).join(' | ')].filter(Boolean).join('\n');
      const rows = (d.rows ?? []).map((r: any) => cols.map((c) => r.cells?.[c.id] ?? '').join(' | ')).join('\n');
      text = head + (rows ? '\n' + rows : '');
      break;
    }
    case 'plot': text = [d.title, d.xLabel, d.yLabel, d.fn, ...(d.series ?? []).map((s: any) => s.label)].filter(Boolean).join(' · '); break;
    case 'property': text = [d.title, d.name, ...(d.props ?? []).map((p: any) => `${p.label ?? p.key} ${p.key} = ${p.value}`)].filter(Boolean).join('\n'); break;
    case 'chemistry': text = d.text ?? ''; mono = true; break;
    case 'sketch': raw.push(d.caption ?? ''); text = [it(d.caption), ...(d.strokes ?? []).map((s: any) => s.text).filter(Boolean)].filter(Boolean).join(' · '); break;
    case 'diagram': raw.push(d.caption ?? ''); text = [it(d.caption), ...(d.nodes ?? []).map((n: any) => n.label), ...(d.edges ?? []).map((e: any) => e.label)].filter(Boolean).join(' · '); break;
    case 'image': raw.push(d.caption ?? ''); text = [it(d.caption), ...Object.values(d.captions ?? {}).map((c: any) => it(c))].filter(Boolean).join(' · '); break;
    case 'file': text = d.name ?? ''; break;
    case 'audio': raw.push(d.caption ?? ''); text = [it(d.caption), ...(d.markers ?? []).map((m: any) => m.label)].filter(Boolean).join(' · '); break;
    case 'section': text = d.title ?? ''; break;
    case 'stamp': text = [d.text, d.by, d.place?.label].filter(Boolean).join(' · '); break;
    case 'mirror': text = ''; break;
    default: break;
  }
  if (!text && b.type !== 'mirror') {
    try { text = blockToText(b) || ''; } catch { /* ignore */ }
  }
  return { text, mono, raw };
}

function calcFallbackQtys(src: string, decimal: '.' | ','): Qty[] {
  const out: Qty[] = [];
  for (const line of src.split('\n')) {
    const m = /^\s*([A-Za-z_Ͱ-Ͽ][\wͰ-Ͽ.]*)\s*=\s*([^=<>#]+?)\s*(?:->.*)?(?:#.*|\/\/.*)?$/.exec(line);
    if (!m) continue;
    const pq = parseQuantity(m[2], decimal);
    if (pq) out.push({ si: pq.si, dim: pq.dim, label: `${m[1]} = ${m[2].trim()}` });
  }
  return out;
}

function textQtys(s: string, decimal: '.' | ','): Qty[] {
  const out: Qty[] = [];
  TEXT_QTY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TEXT_QTY_RE.exec(s))) {
    const pq = parseQuantity(`${m[1]} ${m[2]}`, decimal);
    if (pq && pq.unit && pq.dim) out.push({ si: pq.si, dim: pq.dim, label: m[0] });
  }
  return out;
}

function indexPage(p: Page, decimal: '.' | ','): PageIdx {
  const hit = pageMemo.get(p);
  if (hit) return hit;
  const hasTypes = new Set<string>();
  const blocks: BlockIdx[] = p.blocks.map((b) => {
    const { text, mono, raw } = textOf(b);
    const d: any = b.data ?? {};
    hasTypes.add(b.type);
    if (b.type === 'stamp' && d.kind) hasTypes.add('stamp:' + d.kind);
    // citations
    const cites = new Set<ID>();
    for (const s of b.sources ?? []) cites.add(s.sourceId);
    if (d.sourceId) cites.add(d.sourceId);
    if (d.lineSources) for (const arr of Object.values(d.lineSources) as any[]) for (const r of arr ?? []) cites.add(r.sourceId);
    if (d.cellSources) for (const row of Object.values(d.cellSources) as any[]) for (const arr of Object.values(row ?? {}) as any[]) for (const r of arr ?? []) cites.add(r.sourceId);
    const json = JSON.stringify(d);
    if (json.includes('@[')) { CITE_RE.lastIndex = 0; let m; while ((m = CITE_RE.exec(json))) cites.add(m[1]); }
    if (/\[\[[^\]]+\]\]|\(\([a-z0-9]{6,}\)\)/.test(json)) hasTypes.add('link');
    // symbols
    let syms: string[] | null = null;
    if (b.type === 'equation') syms = identifiers(d.latex ?? '');
    else if (b.type === 'calc') syms = identifiers(d.source ?? '');
    const maths = raw.join(' ').match(/\$[^$\n]+\$/g);
    if (maths) syms = [...(syms ?? []), ...identifiers(maths.join(' '))];
    const tags = raw.flatMap((r) => extractTags(r));
    const fileId = b.type === 'file' ? d.fileId : undefined;
    const pdf = b.type === 'file' && (/pdf/i.test(d.mime ?? '') || /\.pdf$/i.test(d.name ?? ''));
    if (pdf) hasTypes.add('file:pdf');
    return { block: b, text, lower: text.toLowerCase(), mono, syms, cites, tags, fileId, fileName: d.name, pdf };
  });
  if (p.comments?.length) hasTypes.add('comment');
  const years = new Set<number>([new Date(p.createdAt).getFullYear(), new Date(p.updatedAt).getFullYear()]);
  if (p.journalDate) years.add(Number(p.journalDate.slice(0, 4)));
  for (const e of p.statusLog ?? []) years.add(new Date(e.at).getFullYear());
  const headerL = [
    ...Object.entries(p.header ?? {}).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
    ...Object.values(p.props ?? {}),
    ...(p.tags ?? []).map((t) => '#' + t)
  ].join(' · ').toLowerCase();
  const idx: PageIdx = {
    page: p, title: p.title || 'Untitled', titleL: (p.title || '').toLowerCase(), headerL,
    tagsL: (p.tags ?? []).map((t) => t.toLowerCase()), blocks, years, hasTypes
  };
  pageMemo.set(p, idx);
  return idx;
}

// ------------------------------------------------------------------ matching

interface TermM { forms: string[]; sym: string | null }

function termMatchers(terms: string[]): TermM[] {
  return terms.map((t) => {
    if (isSymbolTerm(t)) {
      const sym = normSymbol(t);
      const forms = new Set<string>([t, sym]);
      const g = NAME_TO_GREEK[sym] ?? NAME_TO_GREEK[sym.charAt(0).toUpperCase() + sym.slice(1)];
      if (g) forms.add(g.toLowerCase());
      if (t.startsWith('\\')) forms.delete(t);
      return { forms: [...forms].filter(Boolean), sym };
    }
    return { forms: [t], sym: null };
  });
}

function blockHasTerm(b: BlockIdx, m: TermM, files?: SearchExtra['files']): boolean {
  if (m.forms.some((f) => b.lower.includes(f))) return true;
  if (m.sym && b.syms && b.syms.some((s) => s === m.sym || s.startsWith(m.sym + '_'))) return true;
  if (b.fileId && files) {
    const f = files.get(b.fileId);
    if (f) {
      if (m.forms.some((x) => f.name.toLowerCase().includes(x))) return true;
      if (f.text) { const low = f.lower ?? (f.lower = f.text.toLowerCase()); if (m.forms.some((x) => low.includes(x))) return true; }
    }
  }
  return false;
}

function cmpOk(c: QCmp, q: Qty) {
  if (q.dim !== c.dim) return false;
  const tol = Math.max(Math.abs(c.si), Math.abs(q.si)) * 1e-9;
  switch (c.op) {
    case '>': return q.si > c.si + tol;
    case '<': return q.si < c.si - tol;
    case '>=': return q.si >= c.si - tol;
    case '<=': return q.si <= c.si + tol;
    case '=': return Math.abs(q.si - c.si) <= tol;
  }
}

const REGISTER: CalloutType[] = ['assumption', 'question', 'decision', 'warning', 'verify', 'note'];

function blockIs(b: BlockIdx, f: { what: string; state?: 'open' | 'closed' }, decimal: '.' | ','): boolean {
  const d: any = b.block.data ?? {};
  if ((REGISTER as string[]).includes(f.what)) {
    if (b.block.type !== 'callout' || d.type !== f.what) return false;
    if (f.state === 'open') return !d.resolved;
    if (f.state === 'closed') return !!d.resolved;
    return true;
  }
  if (f.what === 'action') {
    if (b.block.type !== 'checklist') return false;
    const items: any[] = d.items ?? [];
    const real = items.filter((x) => (x.text ?? '').trim() || x.owner || x.due);
    if (f.state === 'open') return real.some((x) => !x.done);
    if (f.state === 'closed') return real.some((x) => x.done);
    return real.length > 0;
  }
  if (f.what === 'unsourced') return unsourcedIn(b, decimal);
  return false;
}

/** Calculation inputs (lines whose right-hand side is a literal number or quantity, "L = 4.2 m") without a source. */
function calcUnsourced(d: any, decimal: '.' | ','): string[] {
  const out: string[] = [];
  for (const line of String(d?.source ?? '').split('\n')) {
    const m = /^\s*([A-Za-z_\u0370-\u03FF][\w\u0370-\u03FF]*)\s*=\s*(.+?)\s*(?:->.*)?$/.exec(line);
    if (!m || !parseQuantity(m[2], decimal)) continue;
    const srcs = d.lineSources?.[m[1]];
    if (!srcs || !srcs.length) out.push(m[1]);
  }
  return out;
}

function unsourcedIn(b: BlockIdx, decimal: '.' | ','): boolean {
  const blk = b.block;
  const d: any = blk.data ?? {};
  const hasSrc = (blk.sources?.length ?? 0) > 0 || b.cites.size > 0;
  if (blk.type === 'calc') {
    let names = unsourcedMemo.get(blk);
    if (!names) { names = calcUnsourced(d, decimal); unsourcedMemo.set(blk, names); }
    return names.length > 0;
  }
  if (blk.type === 'quote') return !d.sourceId && !hasSrc && !!(d.text ?? '').trim();
  if (blk.type === 'callout') return d.type !== 'note' && d.type !== 'question' && !hasSrc && !!(d.text ?? '').trim();
  return false;
}

function blockHas(b: BlockIdx, key: string, page: Page): boolean {
  const types = HAS_TYPES[key];
  if (!types) return false;
  for (const t of types) {
    if (t === 'comment') { if (page.comments?.some((c) => c.blockId === b.block.id)) return true; continue; }
    if (t === 'file:pdf') { if (b.pdf) return true; continue; }
    if (t === 'stamp:signature') { if (b.block.type === 'stamp' && (b.block.data as any)?.kind === 'signature') return true; continue; }
    if (t === 'link') { if (/\[\[[^\]]+\]\]|\(\([a-z0-9]{6,}\)\)/.test(JSON.stringify(b.block.data))) return true; continue; }
    if (b.block.type === t) return true;
  }
  return false;
}

function pageHas(pi: PageIdx, key: string): boolean {
  const types = HAS_TYPES[key];
  if (!types) return false;
  return types.some((t) => pi.hasTypes.has(t));
}

// ------------------------------------------------------------------ snippets

function findRanges(text: string, forms: string[]): HitRange[] {
  const lower = text.toLowerCase();
  const out: HitRange[] = [];
  for (const f of forms) {
    if (!f) continue;
    let i = 0;
    while ((i = lower.indexOf(f, i)) >= 0) { out.push({ start: i, end: i + f.length }); i += f.length; }
  }
  out.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: HitRange[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

function makeSnippet(text: string, forms: string[], mono: boolean, max = 200): { snippet: string; ranges: HitRange[] } {
  let t = text;
  if (mono) {
    // Show the matching lines (up to 3) of code / calc / tables.
    const lines = t.split('\n');
    const hitLines = forms.length ? lines.filter((l) => forms.some((f) => l.toLowerCase().includes(f))) : [];
    t = (hitLines.length ? hitLines : lines).slice(0, 3).map((l) => l.trim()).join('\n');
  } else t = t.replace(/\s*\n\s*/g, ' · ').replace(/\s+/g, ' ').trim();
  if (t.length > max) {
    const lower = t.toLowerCase();
    let first = -1;
    for (const f of forms) { const i = lower.indexOf(f); if (i >= 0 && (first < 0 || i < first)) first = i; }
    let start = first > 60 ? first - 60 : 0;
    if (start > 0) { const sp = t.lastIndexOf(' ', start); start = sp > 0 && start - sp < 20 ? sp + 1 : start; }
    let end = Math.min(t.length, start + max);
    if (end < t.length) { const sp = t.indexOf(' ', end); end = sp > 0 && sp - end < 20 ? sp : end; }
    t = (start > 0 ? '…' : '') + t.slice(start, end) + (end < t.length ? '…' : '');
  }
  return { snippet: t, ranges: findRanges(t, forms) };
}

// ------------------------------------------------------------------ search

export function search(query: string | ParsedQuery, state: SearchState, extra: SearchExtra = {}): SearchResult {
  const decimal = extra.decimal ?? '.';
  const q = typeof query === 'string' ? parseQuery(query, state, decimal) : query;
  const limit = extra.limit ?? 400;
  const perPage = extra.perPage ?? 4;
  const empty: SearchResult = { query: q, groups: [], hits: [], sources: [], pageCount: 0, truncated: false };
  if (q.empty || q.commandsOnly) return empty;
  if (!q.terms.length && !q.filtered) return empty;

  const tms = termMatchers(q.terms);
  const allForms = [...new Set(tms.flatMap((m) => m.forms))];
  const pages = Object.values(state.pages).filter((p) => p.vaultId === state.vaultId && !p.trashed);
  const scored: { pi: PageIdx; hits: SearchHit[]; score: number }[] = [];

  for (const p of pages) {
    // ---------- cheap page-level filters first
    if (q.notebooks && !q.notebooks.ids.has(p.notebookId)) continue;
    if (q.kinds && !q.kinds.ids.has(p.kind)) continue;
    if (q.statuses.length && !q.statuses.includes(p.status)) continue;
    if (q.years.length) {
      const ys = [new Date(p.createdAt).getFullYear(), new Date(p.updatedAt).getFullYear(), p.journalDate ? Number(p.journalDate.slice(0, 4)) : 0];
      if (!q.years.some((y) => ys.includes(y))) continue;
    }
    let pageOk = true;
    if (q.props.length) {
      const defs = state.notebooks[p.notebookId]?.properties ?? [];
      pageOk = q.props.every((pp) => {
        const def = defs.find((d) => d.key.toLowerCase() === pp.key || d.label.toLowerCase() === pp.key);
        const val = (p.props?.[def?.key ?? pp.key] ?? '').toLowerCase();
        return pp.value ? val.includes(pp.value) : !!val;
      });
    }
    for (const f of q.is) {
      if (f.what === 'pinned' && !p.pinned) pageOk = false;
      if (f.what === 'sealed' && !p.sealed) pageOk = false;
      if (f.what === 'locked' && !p.locked) pageOk = false;
      if (f.what === '__none__') pageOk = false;
    }
    if (!pageOk) continue;

    const pi = indexPage(p, decimal);
    if (q.has.some((h) => !pageHas(pi, h))) continue;

    // tags: page tag or inline #tag in a block
    const tagBlocks = new Set<ID>();
    let tagsOk = true;
    for (const tg of q.tags) {
      const inPage = pi.tagsL.includes(tg);
      const bl = pi.blocks.filter((b) => b.tags.includes(tg));
      bl.forEach((b) => tagBlocks.add(b.block.id));
      if (!inPage && !bl.length) { tagsOk = false; break; }
    }
    if (!tagsOk) continue;

    // ---------- block-level predicates: each must be satisfied somewhere in the page
    const blockFilters = q.is.filter((f) => !['pinned', 'sealed', 'locked'].includes(f.what));
    const termInPage = tms.map((m) => m.forms.some((f) => pi.titleL.includes(f) || pi.headerL.includes(f)));
    const termBlocks = tms.map(() => new Set<ID>());
    const qtyHits = new Map<ID, string>();
    const cmpOkPage = q.cmps.map(() => false);
    const citeOkPage = q.cites.map(() => false);
    const isOkPage = blockFilters.map(() => false);
    const filterBlocks = new Set<ID>();

    for (const b of pi.blocks) {
      tms.forEach((m, k) => { if (blockHasTerm(b, m, extra.files)) termBlocks[k].add(b.block.id); });
      q.cmps.forEach((c, k) => {
        const qq = qtysOf(p, b, decimal).find((x) => cmpOk(c, x));
        if (qq) { cmpOkPage[k] = true; filterBlocks.add(b.block.id); if (!qtyHits.has(b.block.id)) qtyHits.set(b.block.id, qq.label); }
      });
      q.cites.forEach((c, k) => {
        if ([...b.cites].some((id) => c.ids.has(id))) { citeOkPage[k] = true; filterBlocks.add(b.block.id); }
      });
      blockFilters.forEach((f, k) => { if (blockIs(b, f, decimal)) { isOkPage[k] = true; filterBlocks.add(b.block.id); } });
      for (const h of q.has) if (blockHas(b, h, p)) filterBlocks.add(b.block.id);
    }
    if (!cmpOkPage.every(Boolean) || !citeOkPage.every(Boolean) || !isOkPage.every(Boolean)) continue;

    // ---------- which blocks to show
    const specific = q.cmps.length + q.cites.length + blockFilters.length > 0;
    const termCount = new Map<ID, number>();
    for (const b of pi.blocks) termCount.set(b.block.id, termBlocks.reduce((n, s) => n + (s.has(b.block.id) ? 1 : 0), 0));
    let ordered: ID[];
    if (specific) {
      // Blocks that satisfy the filters; every word must be in that block or in the page title / header.
      ordered = pi.blocks
        .filter((b) => filterBlocks.has(b.block.id) && tms.every((_, k) => termInPage[k] || termBlocks[k].has(b.block.id)))
        .map((b) => b.block.id);
      if (!ordered.length) continue;
    } else {
      // Every word must appear somewhere in the page.
      if (!tms.every((_, k) => termInPage[k] || termBlocks[k].size > 0)) continue;
      const ids = pi.blocks.map((b) => b.block.id).filter((id) => (termCount.get(id) ?? 0) > 0 || filterBlocks.has(id) || tagBlocks.has(id));
      ordered = [
        ...ids.filter((id) => tms.length && termCount.get(id) === tms.length),
        ...ids.filter((id) => (termCount.get(id) ?? 0) > 0 && termCount.get(id)! < tms.length),
        ...ids.filter((id) => !termCount.get(id))
      ];
    }

    const titleAll = tms.length > 0 && tms.every((m) => m.forms.some((f) => pi.titleL.includes(f)));
    const bestCover = ordered.length ? Math.max(...ordered.map((id) => termCount.get(id) ?? 0)) : 0;
    let score = (titleAll ? 40 : 0) + (tms.length && bestCover === tms.length ? 20 : bestCover * 4) + Math.min(ordered.length, 5);
    if (p.pinned) score += 3;

    const hits: SearchHit[] = [];
    for (const id of ordered.slice(0, perPage)) {
      const b = pi.blocks.find((x) => x.block.id === id)!;
      let text = b.text;
      let mono = b.mono;
      let forms = allForms;
      if (b.fileId && extra.files) {
        const f = extra.files.get(b.fileId);
        if (f?.text && !forms.some((x) => b.lower.includes(x))) {
          const t = f.text.replace(/\s+/g, ' ');
          text = (b.text ? b.text + ' — ' : '') + t;
          mono = false;
        }
      }
      if (!text.trim()) text = typeLabel(b.block.type);
      if (b.block.type === 'checklist' && forms.length) {
        // Only the matching items of a long checklist.
        const ls = text.split('\n');
        const hit = ls.filter((l) => forms.some((f) => l.toLowerCase().includes(f)));
        if (hit.length) text = hit.join('\n');
      }
      let detail = qtyHits.get(id);
      if (!detail && b.block.type === 'calc' && blockFilters.some((f) => f.what === 'unsourced')) {
        const names = calcUnsourced(b.block.data, decimal);
        if (names.length) detail = `${names.length} ${names.length === 1 ? 'input' : 'inputs'} unsourced: ${names.join(', ')}`;
      }
      const qd = qtyHits.get(id);
      if (qd) {
        if (mono) {
          // Show the line that defines the matching quantity.
          const name = qd.split(' = ')[0].trim();
          const line = text.split('\n').find((l) => new RegExp('^\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=').test(l));
          if (line) { text = line + (forms.length ? '\n' + text.split('\n').filter((l) => l !== line).join('\n') : ''); forms = [...forms, line.trim().toLowerCase()]; }
        } else forms = [...forms, qd.toLowerCase()];
      }
      const sn = makeSnippet(text, forms, mono);
      hits.push({
        key: p.id + ':' + id, pageId: p.id, blockId: id, notebookId: p.notebookId, blockType: b.block.type,
        snippet: sn.snippet, ranges: sn.ranges, mono, detail, at: p.updatedAt, score,
        first: hits.length === 0, more: 0
      });
    }
    if (!hits.length) {
      // Page-level match (title, header, tags, page filters only).
      const firstText = pi.blocks.find((b) => b.text.trim() && b.block.type !== 'section' && b.block.type !== 'stamp');
      const head = pi.headerL && tms.some((m) => m.forms.some((f) => pi.headerL.includes(f)))
        ? Object.entries(p.header).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(' · ') + (p.tags.length ? ' · ' + p.tags.map((t) => '#' + t).join(' ') : '')
        : firstText?.text ?? '';
      const sn = makeSnippet(head, allForms, false, 160);
      hits.push({ key: p.id, pageId: p.id, notebookId: p.notebookId, snippet: sn.snippet, ranges: sn.ranges, at: p.updatedAt, score, first: true, more: 0 });
    }
    hits[hits.length - 1].more = Math.max(0, ordered.length - perPage);
    scored.push({ pi, hits, score });
  }

  scored.sort((a, b) => b.score - a.score || b.pi.page.updatedAt - a.pi.page.updatedAt);

  // Group by notebook, in order of each notebook's best page.
  const groups = new Map<ID, SearchGroup>();
  let count = 0;
  let truncated = false;
  for (const s of scored) {
    if (count >= limit) { truncated = true; break; }
    const nbId = s.pi.page.notebookId;
    let g = groups.get(nbId);
    if (!g) { g = { notebookId: nbId, hits: [], pages: 0 }; groups.set(nbId, g); }
    g.pages++;
    g.hits.push(...s.hits);
    count += s.hits.length;
  }
  const groupList = [...groups.values()];
  const hits = groupList.flatMap((g) => g.hits);

  // Library entries (only for plain word queries).
  const sources: SourceHit[] = [];
  if (tms.length && !q.filtered) {
    for (const src of Object.values(state.sources)) {
      if (src.vaultId !== state.vaultId) continue;
      const base = [src.identifier, src.title, src.authors, src.year, src.publisher, src.summary, src.instrument].filter(Boolean).join(' · ');
      const fe = src.fileId ? extra.files?.get(src.fileId) : undefined;
      const pdf = fe?.text ?? '';
      const pdfLow = fe?.text ? (fe.lower ?? (fe.lower = fe.text.toLowerCase())) : '';
      const hay = base.toLowerCase() + ' ' + pdfLow;
      if (!tms.every((m) => m.forms.some((f) => hay.includes(f)))) continue;
      const inBase = tms.every((m) => m.forms.some((f) => base.toLowerCase().includes(f)));
      const sn = makeSnippet(inBase ? base : base + ' — ' + pdf.replace(/\s+/g, ' '), allForms, false);
      sources.push({ key: 'src:' + src.id, sourceId: src.id, snippet: sn.snippet, ranges: sn.ranges });
      if (sources.length >= 20) break;
    }
  }

  return { query: q, groups: groupList, hits, sources, pageCount: scored.length, truncated };
}

export function typeLabel(t: string): string {
  return ({
    text: 'Text', checklist: 'Checklist', callout: 'Callout', code: 'Code', quote: 'Quote', equation: 'Equation', calc: 'Calculation',
    table: 'Table', datalog: 'Data log', plot: 'Plot', property: 'Property card', chemistry: 'Chemistry', sketch: 'Sketch',
    diagram: 'Diagram', image: 'Image', file: 'File', audio: 'Audio memo', mirror: 'Mirror', section: 'Section', stamp: 'Stamp'
  } as Record<string, string>)[t] ?? t;
}

/** Build the per-page indexes (and, optionally, quantities) in idle time, so the first query is instant. */
export function warmIndex(state: SearchState, decimal: '.' | ',' = '.', withQuantities = true): () => void {
  const pages = Object.values(state.pages).filter((p) => p.vaultId === state.vaultId && !p.trashed);
  let i = 0;
  let stop = false;
  const ric: (cb: (d?: { timeRemaining(): number }) => void) => any = (window as any).requestIdleCallback ?? ((cb: any) => setTimeout(() => cb({ timeRemaining: () => 8 }), 16));
  const step = (d?: { timeRemaining(): number }) => {
    if (stop) return;
    const until = performance.now() + Math.max(4, Math.min(12, d?.timeRemaining() ?? 8));
    while (i < pages.length && performance.now() < until) {
      const p = pages[i++];
      const pi = indexPage(p, decimal);
      if (withQuantities) for (const b of pi.blocks) qtysOf(p, b, decimal);
    }
    if (i < pages.length) ric(step);
  };
  ric(step);
  return () => { stop = true; };
}
