// Units-aware calculation engine. Evaluates every calc block on a page top to bottom, in one shared scope.
// Pure (no React rendering) — results are memoised per page version and shared by all consumers.
//
// Pipeline per line:  split (comment, "-> unit")  →  assignment / check / expression
//   → cross-page refs (@Page.name)  →  quantity literals ("12 kN/m", "2 bar(g)")  →  mathjs parse
//   → flag analysis (gauge/absolute pressure, temperature/ΔT) with AST rewrites  →  evaluate  →  present.
import { useCallback } from 'react';
import { math, fmtNum, prettyUnit, normaliseUnitChars, dimSig, type QuantityInfo, BLOCKED_FUNCTION_SET } from './api';
import { useStore, type AppState } from '../store';
import type { Block, CalcData, ID, Page, PropertyCardData, TableData, UnitSystem, VaultSettings } from '../types';

export type Flag = 'g' | 'a' | 'T' | 'dT' | undefined;

export interface RefUse {
  /** Stable key used in CalcData.refs: "<pageId>.<name>[.<prop>]" */
  key: string;
  pageId?: ID;
  title: string;
  name: string;
  prop?: string;
  display?: string;
  si?: number;
  error?: string;
  /** Set when the origin's value differs from the one cached when the reference was first evaluated. */
  changed?: { was: string };
}

export type LineKind = 'blank' | 'comment' | 'assign' | 'check' | 'expr';

export interface CalcLine {
  i: number;
  raw: string;
  kind: LineKind;
  name?: string;
  body?: string; // expression as typed (rhs)
  target?: string; // "-> unit" as typed
  comment?: string;
  value?: any;
  flag?: Flag;
  display?: string; // "2.91 mm", "3.2 bar(g)", "OK"
  num?: string; // "2.91"
  unit?: string; // pretty unit "mm", "bar(g)"
  unitUsed?: string; // mathjs unit string used for display
  tag?: string; // "ΔT"
  error?: string;
  blockedBy?: string;
  warn?: string;
  deps: string[];
  refs: RefUse[];
  cards: string[]; // "water.rho"
  tables: string[];
  isInput: boolean;
  sourced: boolean;
  check?: { ok: boolean; op: string; lhs: string; rhs: string; key?: string };
  tex?: string; // formula (rhs) typeset
  lhsTex?: string; // typeset name
  subst?: string; // substituted numbers (TeX)
  substText?: string; // substituted numbers (plain)
  redefines?: { blockId: ID; line: number };
  frozen?: string; // pinned display
  live?: string; // live display when frozen and different
  si?: { value: number; dim: string };
}

export interface PageCalc {
  pageId: ID;
  blocks: Map<ID, CalcLine[]>;
  names: Map<string, { blockId: ID; line: CalcLine }>;
  quantities: QuantityInfo[];
  unsourced: number;
  sys: UnitSystem;
  sig: number;
  /** Final scope after the whole page — used by {{expr}} inline quantities. */
  scope: Scope;
  flags: Map<string, Flag>;
  cardFlags: Map<string, Flag>;
  cards: Map<string, Record<string, any>>;
}

// ------------------------------------------------------------------ scope (mathjs Map interface)

export class Scope {
  vars = new Map<string, any>();
  constructor(public parent?: Scope) {}
  get(k: string): any { return this.vars.has(k) ? this.vars.get(k) : this.parent?.get(k); }
  has(k: string): boolean { return this.vars.has(k) || !!this.parent?.has(k); }
  set(k: string, v: any) { this.vars.set(k, v); return this; }
  delete(k: string) { return this.vars.delete(k); }
  clear() { this.vars.clear(); }
  keys(): IterableIterator<string> {
    const s = new Set<string>(this.parent ? [...this.parent.keys()] : []);
    for (const k of this.vars.keys()) s.add(k);
    return s.values();
  }
  forEach(cb: (v: any, k: string, m: any) => void) { for (const k of this.keys()) cb(this.get(k), k, this); }
  get size() { return [...this.keys()].length; }
  [Symbol.iterator]() { const self = this; return (function* () { for (const k of self.keys()) yield [k, self.get(k)] as [string, any]; })(); }
  entries() { return this[Symbol.iterator](); }
}

// ------------------------------------------------------------------ helpers

const isUnitVal = (v: any): boolean => !!v && typeof v === 'object' && v.type === 'Unit' && typeof v.toNumber === 'function';
const ATM_KPA = 101.325;
const CMP_FNS = new Set(['smaller', 'smallerEq', 'larger', 'largerEq', 'equal', 'unequal']);
const CMP_OPS: Record<string, string> = { smaller: '<', smallerEq: '≤', larger: '>', largerEq: '≥', equal: '=', unequal: '≠' };
const IDENT_START = /[A-Za-z_Ͱ-Ͽ]/;
const ASSIGN = /^\s*([A-Za-z_Ͱ-Ͽ][A-Za-z0-9_Ͱ-Ͽ]*)\s*=(?!=)/;

class FlagError extends Error {}

const unitOk = new Map<string, boolean>();
/** Is this a valid mathjs unit expression (e.g. "kN/m", "kJ/(kg*K)")? */
export function isUnit(u: string): boolean {
  let ok = unitOk.get(u);
  if (ok == null) {
    try { math.unit(1, u); ok = true; } catch { ok = false; }
    if (unitOk.size > 5000) unitOk.clear();
    unitOk.set(u, ok);
  }
  return ok;
}
/** Is a bare symbol resolvable by mathjs as a unit (so it is not an "unknown name")? */
function isUnitSymbol(name: string): boolean {
  return isUnit(name);
}

function normExpr(s: string): string {
  return s
    .replace(/[·×]/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/≠/g, '!=')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4');
}

// ------------------------------------------------------------------ line splitting

export interface Split {
  code: string; // before the comment
  body: string; // code without "-> unit"
  target: string; // unit after "->", trimmed
  targetAt: number; // index of "->" or -1
  commentAt: number; // index of comment or -1
  comment: string;
}

/** Split "x = expr -> unit  # comment" into parts (quote-aware). */
export function splitLine(raw: string): Split {
  let q: string | null = null;
  let commentAt = -1, targetAt = -1;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '#' || (c === '/' && raw[i + 1] === '/')) { commentAt = i; break; }
    if (c === '-' && raw[i + 1] === '>') targetAt = i;
  }
  const code = commentAt >= 0 ? raw.slice(0, commentAt) : raw;
  const comment = commentAt >= 0 ? raw.slice(commentAt).replace(/^(#|\/\/)\s?/, '') : '';
  const body = targetAt >= 0 ? code.slice(0, targetAt) : code;
  const target = targetAt >= 0 ? code.slice(targetAt + 2).trim() : '';
  return { code, body, target, targetAt, commentAt, comment };
}

// ------------------------------------------------------------------ cross-page references

export interface RefHit {
  start: number;
  end: number;
  page?: Page;
  title: string;
  name: string;
  prop?: string;
  error?: string;
}

const IDENT_AT = /^([A-Za-z_Ͱ-Ͽ][A-Za-z0-9_Ͱ-Ͽ]*)(?:\.([A-Za-z_Ͱ-Ͽ][A-Za-z0-9_Ͱ-Ͽ]*))?/;

/** Find "@Page title.name" (and "@Page title.card.prop") references. Longest exact title wins, then a unique prefix. */
export function findRefs(text: string, pages: Page[]): RefHit[] {
  const out: RefHit[] = [];
  let q: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c !== '@') continue;
    const s = text.slice(i + 1);
    const dots: number[] = [];
    for (let k = 1; k < s.length; k++) if (s[k] === '.' && IDENT_START.test(s[k + 1] ?? '')) dots.push(k);
    let hit: { k: number; page: Page } | null = null;
    for (const k of [...dots].reverse()) {
      const t = s.slice(0, k).trim().toLowerCase();
      const p = pages.find((pg) => pg.title.trim().toLowerCase() === t);
      if (p) { hit = { k, page: p }; break; }
    }
    if (!hit) {
      for (const k of [...dots].reverse()) {
        const t = s.slice(0, k).trim().toLowerCase();
        if (t.length < 2) continue;
        const ps = pages.filter((pg) => pg.title.trim().toLowerCase().startsWith(t));
        if (ps.length === 1) { hit = { k, page: ps[0] }; break; }
      }
    }
    if (!hit) {
      const k = dots[0];
      if (k == null) continue;
      const m = IDENT_AT.exec(s.slice(k + 1));
      const title = s.slice(0, k).trim();
      out.push({ start: i, end: i + 1 + k + 1 + (m ? m[1].length : 0), title, name: m?.[1] ?? '', error: `no page titled “${title}”` });
      i += k;
      continue;
    }
    const m = IDENT_AT.exec(s.slice(hit.k + 1))!;
    const title = hit.page.title;
    let name = m[1], prop: string | undefined, len = m[1].length;
    if (m[2] && hit.page.blocks.some((b) => b.type === 'property' && (b.data as PropertyCardData).name === m[1])) { prop = m[2]; len = m[0].length; }
    out.push({ start: i, end: i + 1 + hit.k + 1 + len, page: hit.page, title, name, prop });
    i = i + hit.k + len;
  }
  return out;
}

// ------------------------------------------------------------------ quantity literals

export interface Lit {
  start: number;
  numEnd: number;
  unitStart: number;
  end: number;
  num: number;
  numText: string;
  unit: string; // mathjs spelling ('' for plain/percent)
  flag: Flag;
  percent?: boolean;
  value: any;
}

const NUM_RE = /(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const WORD_RE = /[A-Za-z°℃℉µμΩ]+/y;
const EXP_RE = /\^\(-?\d+(?:\.\d+)?\)|\^-?\d+(?:\.\d+)?|[²³⁴]/y;
const GAUGE_WORDS: Record<string, [string, Flag]> = { barg: ['bar', 'g'], bara: ['bar', 'a'], psig: ['psi', 'g'], psia: ['psi', 'a'], kPag: ['kPa', 'g'], kPaa: ['kPa', 'a'] };

function readUnitWord(text: string, at: number): { end: number; unit: string; flag: Flag; call: boolean } | null {
  WORD_RE.lastIndex = at;
  const m = WORD_RE.exec(text);
  if (!m || m.index !== at) return null;
  let end = at + m[0].length;
  let unit = normaliseUnitChars(m[0]);
  let flag: Flag;
  if (unit === '°') unit = 'deg';
  if (GAUGE_WORDS[unit]) [unit, flag] = GAUGE_WORDS[unit];
  EXP_RE.lastIndex = end;
  const e = EXP_RE.exec(text);
  if (e && e.index === end) { unit += normaliseUnitChars(e[0]).replace(/[()]/g, ''); end += e[0].length; }
  const g = /^\((g|a)\)/.exec(text.slice(end));
  if (g) { flag = g[1] as Flag; end += 3; }
  const call = !g && text[end] === '(';
  return { end, unit, flag, call };
}

/** Find "number unit" spans: "4.2 m", "12 kN/m", "4.18 kJ/(kg*K)", "2 bar(g)", "20 °C", "5 %". */
export function scanLiterals(text: string): Lit[] {
  const out: Lit[] = [];
  let q: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    const isNumStart = (c >= '0' && c <= '9') || (c === '.' && /\d/.test(text[i + 1] ?? ''));
    if (!isNumStart) continue;
    const prev = text[i - 1] ?? '';
    if (/[\w.Ͱ-Ͽ]/.test(prev)) {
      while (i + 1 < text.length && /[\w.]/.test(text[i + 1])) i++;
      continue;
    }
    NUM_RE.lastIndex = i;
    const m = NUM_RE.exec(text);
    if (!m) continue;
    const numEnd = i + m[0].length;
    const num = Number(m[0]);
    let p = i - 1;
    while (p >= 0 && text[p] === ' ') p--;
    if (text[p] === '^') { i = numEnd - 1; continue; }
    let j = numEnd;
    while (text[j] === ' ' || text[j] === '\t') j++;
    if (text[j] === '%' && !/^\s*[\w(.]/.test(text.slice(j + 1))) {
      out.push({ start: i, numEnd, unitStart: j, end: j + 1, num, numText: m[0], unit: '', flag: undefined, percent: true, value: num / 100 });
      i = j;
      continue;
    }
    const first = readUnitWord(text, j);
    if (!first || first.call || !isUnit(first.unit)) { i = numEnd - 1; continue; }
    let unit = first.unit, end = first.end, flag = first.flag;
    while (end < text.length) {
      const op = text[end];
      if (op !== '*' && op !== '/' && op !== '·') break;
      const nx = end + 1;
      if (text[nx] === '(') {
        let depth = 0, k = nx;
        for (; k < text.length; k++) { if (text[k] === '(') depth++; else if (text[k] === ')' && --depth === 0) break; }
        if (k >= text.length) break;
        const inner = text.slice(nx + 1, k);
        if (!/^[A-Za-z°µμΩ\s*/^\d.·()-]+$/.test(inner)) break;
        const cand = `${unit}${op === '·' ? '*' : op}(${normaliseUnitChars(inner).replace(/\s+/g, '*')})`;
        if (!isUnit(cand)) break;
        unit = cand; end = k + 1;
        EXP_RE.lastIndex = end;
        const e = EXP_RE.exec(text);
        if (e && e.index === end) { unit += normaliseUnitChars(e[0]).replace(/[()]/g, ''); end += e[0].length; }
        continue;
      }
      const w = readUnitWord(text, nx);
      if (!w || w.call) break;
      const cand = `${unit}${op === '·' ? '*' : op}${w.unit}`;
      if (!isUnit(cand)) break;
      unit = cand; end = w.end; flag = w.flag ?? flag;
    }
    let value: any;
    try { value = math.unit(num, unit); } catch { i = numEnd - 1; continue; }
    const off = /^deg[CF]$/.test(unit);
    out.push({ start: i, numEnd, unitStart: j, end, num, numText: m[0], unit, flag: flag ?? (off ? 'T' : undefined), value });
    i = end - 1;
  }
  return out;
}

/** Parse a stand-alone quantity string ("250 MPa", "2.91 mm", "3.2 bar(g)", "0.42") into value + flag. */
export function parseQuantityFull(s: string): { value: any; flag: Flag } | null {
  const t = String(s ?? '').trim();
  if (!t) return null;
  const lits = scanLiterals(t);
  if (lits.length === 1 && lits[0].start === 0 && t.slice(lits[0].end).trim() === '') return { value: lits[0].value, flag: lits[0].flag };
  const n = Number(t.replace(/,/g, ''));
  if (t && Number.isFinite(n)) return { value: n, flag: undefined };
  // Fallback: tiny expression ("235 MPa / 1.5")
  try {
    let expr = '';
    let last = 0;
    const sc = new Scope();
    lits.forEach((l, k) => { expr += t.slice(last, l.start) + ` __q${k} `; sc.set(`__q${k}`, l.value); last = l.end; });
    expr += t.slice(last);
    const v = math.evaluate(normExpr(expr), sc as any);
    return { value: v, flag: lits.find((l) => l.flag)?.flag };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ parse cache

const parseCache = new Map<string, any>();
function parse(expr: string): any {
  let n = parseCache.get(expr);
  if (!n) {
    n = math.parse(expr);
    if (parseCache.size > 4000) parseCache.clear();
    parseCache.set(expr, n);
  }
  return n;
}
const compileCache = new WeakMap<object, any>();
function compile(node: any): any {
  let c = compileCache.get(node);
  if (!c) { c = node.compile(); compileCache.set(node, c); }
  return c;
}

// ------------------------------------------------------------------ built-in functions & constants

interface TableRef { __table: true; name: string; data: TableData }
const isTable = (v: any): v is TableRef => !!v && v.__table === true;

let BUILTINS: Scope | null = null;
let curTables = new Map<string, TableRef>();

function tableArg(t: any): TableRef {
  if (isTable(t)) return t;
  if (typeof t === 'string' && curTables.has(t)) return curTables.get(t)!;
  throw new Error(`“${typeof t === 'string' ? t : 'that'}” is not a named table on this page`);
}
function column(t: TableRef, col: any) {
  const name = String(col).trim().toLowerCase();
  const c = t.data.columns.find((x) => x.name.trim().toLowerCase() === name);
  if (!c) throw new Error(`table “${t.name}” has no column “${col}”`);
  return c;
}
function cellValue(raw: string | undefined, unit?: string): any {
  if (raw == null || String(raw).trim() === '') return undefined;
  const n = Number(String(raw).replace(',', '.'));
  if (!Number.isFinite(n)) return String(raw);
  const u = unit ? normaliseUnitChars(unit).trim() : '';
  if (u && isUnit(u)) return math.unit(n, u);
  return n;
}
function xIn(x: any, unit?: string, col?: string): number {
  const u = unit ? normaliseUnitChars(unit).trim() : '';
  if (isUnitVal(x)) {
    if (!u || !isUnit(u)) throw new Error(`column “${col}” has no unit, but the value does`);
    return x.toNumber(u);
  }
  if (typeof x === 'number') {
    if (u && isUnit(u)) throw new Error(`give the value in units of column “${col}” (${prettyUnit(u)})`);
    return x;
  }
  throw new Error('lookup value must be a number');
}

function builtins(): Scope {
  if (BUILTINS) return BUILTINS;
  const b = new Scope();
  b.set('pi', Math.PI);
  b.set('e', Math.E);
  b.set('g', math.unit(9.80665, 'm/s^2'));
  b.set('ln', (x: any) => math.log(x));
  b.set('absolute', (p: any) => math.add(p, math.unit(ATM_KPA, 'kPa')));
  b.set('gauge', (p: any) => math.subtract(p, math.unit(ATM_KPA, 'kPa')));
  b.set('__dT', (a: any, c: any) => {
    if (!isUnitVal(a) || !isUnitVal(c)) throw new Error('temperatures need units');
    return math.unit(a.toNumber('K') - c.toNumber('K'), 'K');
  });
  b.set('__K', (x: any) => (isUnitVal(x) ? math.unit(x.toNumber('K'), 'K') : x));
  b.set('__asDelta', (x: any) => {
    if (!isUnitVal(x)) return x;
    const u = x.formatUnits().trim();
    if (u === 'degC') return math.unit(x.toNumber('degC'), 'K');
    if (u === 'degF') return math.unit(x.toNumber('degF'), 'degR');
    return x;
  });
  b.set('lookup', (t: any, colX: any, x: any, colY: any) => {
    const tb = tableArg(t);
    const cx = column(tb, colX), cy = column(tb, colY);
    for (const r of tb.data.rows) {
      const raw = r.cells[cx.id];
      if (raw == null || raw === '') continue;
      if (typeof x === 'string') {
        if (String(raw).trim().toLowerCase() === x.trim().toLowerCase()) return cellValue(r.cells[cy.id], cy.unit);
        continue;
      }
      const n = Number(String(raw).replace(',', '.'));
      const xv = xIn(x, cx.unit, cx.name);
      if (Number.isFinite(n) && Math.abs(n - xv) <= 1e-9 * Math.max(1, Math.abs(n))) {
        const v = cellValue(r.cells[cy.id], cy.unit);
        if (v === undefined) throw new Error(`empty cell in column “${cy.name}”`);
        return v;
      }
    }
    throw new Error(`no row in “${tb.name}” where ${cx.name} = ${isUnitVal(x) ? `${fmtNum(xIn(x, cx.unit, cx.name), 4)} ${prettyUnit(normaliseUnitChars(cx.unit ?? ''))}`.trim() : x} — use interp() to interpolate`);
  });
  b.set('interp', (t: any, colX: any, x: any, colY: any) => {
    const tb = tableArg(t);
    const cx = column(tb, colX), cy = column(tb, colY);
    const xv = xIn(x, cx.unit, cx.name);
    const pts = tb.data.rows
      .map((r) => [Number(String(r.cells[cx.id] ?? '').replace(',', '.')), Number(String(r.cells[cy.id] ?? '').replace(',', '.'))])
      .filter(([a, c]) => Number.isFinite(a) && Number.isFinite(c) && String(a) !== '')
      .sort((p, q) => p[0] - q[0]);
    if (pts.length < 2) throw new Error(`table “${tb.name}” needs at least two numeric rows`);
    if (xv < pts[0][0] - 1e-12 || xv > pts[pts.length - 1][0] + 1e-12) {
      const cu = cx.unit ? ' ' + prettyUnit(normaliseUnitChars(cx.unit)) : '';
      throw new Error(`${fmtNum(xv, 4)}${cu} is outside the table (${fmtNum(pts[0][0], 4)} – ${fmtNum(pts[pts.length - 1][0], 4)}${cx.unit ? ' ' + prettyUnit(normaliseUnitChars(cx.unit)) : ''})`);
    }
    let k = 0;
    while (k < pts.length - 2 && xv > pts[k + 1][0]) k++;
    const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
    const y = x1 === x0 ? y0 : y0 + ((y1 - y0) * (xv - x0)) / (x1 - x0);
    const u = cy.unit ? normaliseUnitChars(cy.unit).trim() : '';
    return u && isUnit(u) ? math.unit(y, u) : y;
  });
  BUILTINS = b;
  return b;
}
const BUILTIN_NAMES = new Set(['pi', 'e', 'g', 'ln', 'absolute', 'gauge', 'lookup', 'interp', '__dT', '__K', '__asDelta']);

// ------------------------------------------------------------------ flag analysis (gauge/absolute, temperature/ΔT)

interface AnCtx { flagOf: (sym: string) => Flag; cardFlag: (obj: string, prop: string) => Flag; note?: (msg: string) => void }
interface An { node: any; flag: Flag; changed: boolean }

const wrapFn = (fn: string, node: any) => new (math as any).FunctionNode(new (math as any).SymbolNode(fn), [node]);
const isConstNode = (n: any): boolean =>
  n?.type === 'ConstantNode' || (n?.type === 'OperatorNode' && n.args.length === 1 && isConstNode(n.args[0])) || (n?.type === 'ParenthesisNode' && isConstNode(n.content));

function analyse(n: any, ctx: AnCtx): An {
  switch (n.type) {
    case 'ParenthesisNode': {
      const r = analyse(n.content, ctx);
      return r.changed ? { node: new (math as any).ParenthesisNode(r.node), flag: r.flag, changed: true } : { node: n, flag: r.flag, changed: false };
    }
    case 'SymbolNode':
      return { node: n, flag: ctx.flagOf(n.name), changed: false };
    case 'AccessorNode': {
      const obj = n.object?.name;
      const prop = n.index?.dimensions?.[0]?.value;
      return { node: n, flag: obj && typeof prop === 'string' ? ctx.cardFlag(obj, prop) : undefined, changed: false };
    }
    case 'OperatorNode': {
      const rs = n.args.map((a: any) => analyse(a, ctx));
      const args = rs.map((r: An) => r.node);
      let changed = rs.some((r: An) => r.changed);
      const rebuild = () => new (math as any).OperatorNode(n.op, n.fn, args, n.implicit);
      if (args.length === 1) return { node: changed ? rebuild() : n, flag: rs[0].flag, changed };
      const [fa, fb] = [rs[0].flag, rs[1].flag] as Flag[];
      const fn = n.fn as string;
      if (fn === 'add' || fn === 'subtract' || CMP_FNS.has(fn)) {
        const verb = fn === 'add' ? 'add' : fn === 'subtract' ? 'subtract' : 'compare';
        if ((fa === 'g' && fb === 'a') || (fa === 'a' && fb === 'g')) {
          throw new FlagError(`cannot ${verb} gauge and absolute pressure — convert one with absolute() or gauge()`);
        }
        if (fn === 'add' && fa === 'a' && fb === 'a') throw new FlagError('cannot add two absolute pressures — one of them should be a difference');
        if (fn === 'add' && fa === 'T' && fb === 'T') throw new FlagError('cannot add two temperatures — subtract them for a ΔT, or use mean(T1, T2)');
        if (CMP_FNS.has(fn)) {
          // "ΔT < 5 °C" — the °C side means a difference here.
          if (fa === 'dT' && fb === 'T') { args[1] = wrapFn('__asDelta', args[1]); changed = true; }
          if (fa === 'T' && fb === 'dT') { args[0] = wrapFn('__asDelta', args[0]); changed = true; }
          return { node: changed ? rebuild() : n, flag: undefined, changed };
        }
        if (fn === 'subtract') {
          if (fa === 'T' && fb === 'T') return { node: new (math as any).FunctionNode(new (math as any).SymbolNode('__dT'), args), flag: 'dT', changed: true };
          if (fa === 'dT' && fb === 'T') throw new FlagError('cannot subtract a temperature from a temperature difference');
          const flag: Flag = fa === fb && (fa === 'g' || fa === 'a') ? undefined : fa === 'T' ? 'T' : fa === 'dT' ? (fb === 'dT' || !fb ? 'dT' : undefined) : fa && !fb ? fa : undefined;
          return { node: changed ? rebuild() : n, flag, changed };
        }
        // add
        const flag: Flag = fa === 'T' || fb === 'T' ? 'T' : fa === 'g' || fb === 'g' ? 'g' : fa === 'a' || fb === 'a' ? 'a' : fa === 'dT' || fb === 'dT' ? 'dT' : undefined;
        return { node: changed ? rebuild() : n, flag, changed };
      }
      if (fn === 'multiply' || fn === 'divide' || fn === 'pow' || fn === 'dotMultiply' || fn === 'dotDivide') {
        // Absolute temperatures in products are taken in kelvin (ideal gas law etc.). A *literal* °C/°F in a product is
        // almost always meant as a difference (m·cp·5 °C), so say what happened instead of silently using 278 K.
        rs.forEach((r: An, k: number) => {
          if (r.flag === 'T') {
            if (args[k]?.type === 'SymbolNode' && /^__q\d+$/.test(args[k].name)) ctx.note?.('a °C/°F value in a product is taken as an absolute temperature in kelvin — for a difference write it in K (or °F → °R), or subtract two temperatures');
            args[k] = wrapFn('__K', args[k]); changed = true;
          }
        });
        let flag: Flag;
        if (fn === 'multiply' || fn === 'divide') {
          const other = (k: number) => args[1 - k];
          for (const k of fn === 'divide' ? [0] : [0, 1]) {
            const f = rs[k].flag;
            if ((f === 'g' || f === 'a' || f === 'dT') && isConstNode(other(k))) flag = f;
          }
        }
        return { node: changed ? rebuild() : n, flag, changed };
      }
      return { node: changed ? rebuild() : n, flag: undefined, changed };
    }
    case 'FunctionNode': {
      const name = n.fn?.name as string | undefined;
      const rs = n.args.map((a: any) => analyse(a, ctx));
      const args = rs.map((r: An) => r.node);
      let changed = rs.some((r: An) => r.changed);
      const flags = rs.map((r: An) => r.flag) as Flag[];
      let flag: Flag;
      if (name === 'absolute') {
        if (flags[0] === 'a') throw new FlagError('this pressure is already absolute');
        flag = 'a';
      } else if (name === 'gauge') {
        if (flags[0] === 'g') throw new FlagError('this pressure is already gauge');
        flag = 'g';
      } else if (name && ['min', 'max', 'mean', 'median', 'abs', 'round', 'floor', 'ceil', 'fix'].includes(name)) {
        if (flags.includes('g') && flags.includes('a')) throw new FlagError('cannot compare gauge and absolute pressure');
        const set = new Set(flags.filter(Boolean));
        flag = set.size === 1 ? [...set][0] : undefined;
      } else if (name && !['lookup', 'interp'].includes(name)) {
        rs.forEach((r: An, k: number) => { if (r.flag === 'T') { args[k] = wrapFn('__K', args[k]); changed = true; } });
      }
      return { node: changed ? new (math as any).FunctionNode(n.fn, args) : n, flag, changed };
    }
    default:
      return { node: n, flag: undefined, changed: false };
  }
}

// ------------------------------------------------------------------ human errors

const DIM_NAMES: Record<string, string> = {
  L1: 'a length', L2: 'an area', L3: 'a volume', L4: 'a second moment of area', M1: 'a mass', T1: 'a time', 'Θ1': 'a temperature',
  'M1L1T-2': 'a force', 'M1L-1T-2': 'a pressure', 'M1T-2': 'a force per length', 'M1L2T-2': 'a moment or energy', 'M1L2T-3': 'a power',
  'L1T-1': 'a velocity', 'L1T-2': 'an acceleration', 'M1L-3': 'a density', 'M1T-1': 'a mass flow', 'L3T-1': 'a volume flow',
  'T-1': 'a frequency', A1: 'an angle', 'M1L-1T-1': 'a viscosity', 'L2T-1': 'a kinematic viscosity'
};
function unitWords(v: any): string {
  if (isUnitVal(v)) {
    const u = v.formatUnits().trim();
    return u ? prettyUnit(u) : 'a plain number';
  }
  if (typeof v === 'number') return 'a plain number';
  if (typeof v === 'boolean') return 'a check (OK / NOT OK)';
  return 'that value';
}
function sameDims(a: any, b: any): boolean {
  const ua = isUnitVal(a), ub = isUnitVal(b);
  if (ua && ub) return a.equalBase(b);
  if (!ua && !ub) return true;
  const u = ua ? a : b;
  return u.dimensions.every((d: number) => d === 0);
}

/** Find the deepest operation whose operands have mismatched units and phrase it. */
function diagnose(node: any, scope: any): string | null {
  let found: string | null = null;
  const visit = (n: any) => {
    if (found) return;
    n.forEach?.((c: any) => visit(c));
    if (found) return;
    const pair = (verb: string, a: any, b: any) => {
      let va: any, vb: any;
      try { va = compile(a).evaluate(scope); vb = compile(b).evaluate(scope); } catch { return; }
      if (!sameDims(va, vb)) {
        const A = unitWords(va), B = unitWords(vb);
        found = verb === 'add' ? `cannot add ${A} to ${B}` : verb === 'subtract' ? `cannot subtract ${B} from ${A}` : `cannot compare ${A} with ${B}`;
      }
    };
    if (n.type === 'OperatorNode' && n.args.length === 2) {
      if (n.fn === 'add') pair('add', n.args[0], n.args[1]);
      else if (n.fn === 'subtract') pair('subtract', n.args[0], n.args[1]);
      else if (CMP_FNS.has(n.fn)) pair('compare', n.args[0], n.args[1]);
    } else if (n.type === 'FunctionNode' && ['min', 'max'].includes(n.fn?.name) && n.args.length >= 2) {
      for (let k = 1; k < n.args.length && !found; k++) pair('compare', n.args[0], n.args[k]);
    }
  };
  visit(node);
  return found;
}

function humanise(e: any, node?: any, scope?: any): string {
  const msg = String(e?.message ?? e);
  if (/Units do not match|different base|do not match/i.test(msg) && node) return diagnose(node, scope) ?? 'the units do not match';
  let m = /Undefined symbol (\S+)/.exec(msg);
  if (m) return `unknown name “${m[1]}”`;
  m = /Unexpected type of argument in function (\w+)/.exec(msg);
  if (m) return `${m[1]}() can’t take this kind of value`;
  if (/is no angle/.test(msg)) return 'trig functions need an angle (deg, rad) or a plain number';
  m = /Cannot convert .* to (.*)/.exec(msg);
  if (/Units do not match/.test(msg) || m) return 'cannot convert to that unit';
  if (/Unexpected end of expression/.test(msg)) return 'the expression is incomplete';
  if (/Value expected/.test(msg)) return 'a value is missing';
  if (/Parenthesis \) expected/.test(msg)) return 'a closing “)” is missing';
  if (/Unexpected operator/.test(msg)) return 'unexpected operator ' + (/Unexpected operator (\S+)/.exec(msg)?.[1] ?? '');
  if (/Unexpected type of argument/.test(msg)) return 'that operation can’t use this kind of value';
  if (/Too many arguments|Too few arguments/.test(msg)) return msg.replace(/\s*\(.*\)$/, '').toLowerCase();
  return msg.replace(/\s*\(char \d+\)/, '');
}

// ------------------------------------------------------------------ display units

interface Group { si: string[]; us: string[]; auto: string[]; autoUS: string[] }
const RAW_GROUPS: Record<string, Group> = {
  L1: { si: ['mm', 'cm', 'm', 'km'], us: ['in', 'ft', 'yd', 'mi'], auto: ['mm', 'm', 'km'], autoUS: ['in', 'ft', 'mi'] },
  L2: { si: ['mm^2', 'cm^2', 'm^2'], us: ['in^2', 'ft^2'], auto: ['mm^2', 'm^2'], autoUS: ['in^2', 'ft^2'] },
  L3: { si: ['mm^3', 'cm^3', 'm^3', 'L'], us: ['in^3', 'ft^3', 'gal'], auto: ['mm^3', 'cm^3', 'm^3'], autoUS: ['in^3', 'ft^3'] },
  L4: { si: ['mm^4', 'cm^4', 'm^4'], us: ['in^4', 'ft^4'], auto: ['mm^4', 'cm^4', 'm^4'], autoUS: ['in^4', 'ft^4'] },
  M1: { si: ['g', 'kg', 't'], us: ['lb', 'ton'], auto: ['g', 'kg', 't'], autoUS: ['lb'] },
  T1: { si: ['ms', 's', 'min', 'h', 'day'], us: ['ms', 's', 'min', 'h', 'day'], auto: ['ms', 's'], autoUS: ['ms', 's'] },
  'M1L1T-2': { si: ['N', 'kN', 'MN'], us: ['lbf', 'kip'], auto: ['N', 'kN', 'MN'], autoUS: ['lbf', 'kip'] },
  'M1L-1T-2': { si: ['Pa', 'kPa', 'MPa', 'GPa', 'bar', 'N/mm^2'], us: ['psi', 'ksi'], auto: ['Pa', 'kPa', 'MPa', 'GPa'], autoUS: ['psi', 'ksi'] },
  'M1T-2': { si: ['N/m', 'N/mm', 'kN/m'], us: ['lbf/ft', 'lbf/in', 'kip/ft'], auto: ['N/m', 'kN/m'], autoUS: ['lbf/ft', 'kip/ft'] },
  'M1L2T-2': { si: ['N*m', 'kN*m', 'J', 'kJ', 'MJ', 'kWh'], us: ['lbf*ft', 'kip*ft', 'BTU'], auto: ['N*m', 'kN*m', 'MN*m'], autoUS: ['lbf*ft', 'kip*ft'] },
  'M1L2T-3': { si: ['W', 'kW', 'MW'], us: ['hp', 'BTU/h'], auto: ['W', 'kW', 'MW'], autoUS: ['hp'] },
  'L1T-1': { si: ['mm/s', 'm/s', 'km/h'], us: ['ft/s', 'mph'], auto: ['m/s'], autoUS: ['ft/s'] },
  'L1T-2': { si: ['m/s^2'], us: ['ft/s^2'], auto: ['m/s^2'], autoUS: ['ft/s^2'] },
  'M1L-3': { si: ['kg/m^3', 'g/cm^3'], us: ['lb/ft^3', 'lb/in^3'], auto: ['kg/m^3'], autoUS: ['lb/ft^3'] },
  'M1T-1': { si: ['kg/s', 'kg/h', 't/h'], us: ['lb/s', 'lb/h'], auto: ['kg/s'], autoUS: ['lb/s'] },
  'L3T-1': { si: ['L/s', 'L/min', 'm^3/s', 'm^3/h'], us: ['gpm', 'ft^3/s'], auto: ['L/s', 'm^3/s'], autoUS: ['gpm'] },
  'L2T-2Θ-1': { si: ['J/(kg*K)', 'kJ/(kg*K)'], us: ['BTU/(lb*degR)'], auto: ['J/(kg*K)', 'kJ/(kg*K)'], autoUS: ['BTU/(lb*degR)'] },
  'M1L-1T-1': { si: ['mPa*s', 'Pa*s', 'cP'], us: ['cP', 'lbf*s/ft^2'], auto: ['mPa*s', 'Pa*s'], autoUS: ['cP'] },
  'L2T-1': { si: ['mm^2/s', 'm^2/s', 'cSt'], us: ['ft^2/s', 'cSt'], auto: ['mm^2/s', 'm^2/s'], autoUS: ['ft^2/s'] },
  'T-1': { si: ['Hz', 'rpm', 'kHz'], us: ['Hz', 'rpm'], auto: ['Hz', 'kHz'], autoUS: ['Hz'] },
  A1: { si: ['deg', 'rad'], us: ['deg', 'rad'], auto: ['deg'], autoUS: ['deg'] },
  'L2T-2': { si: ['J/kg', 'kJ/kg', 'MJ/kg'], us: ['BTU/lb'], auto: ['J/kg', 'kJ/kg', 'MJ/kg'], autoUS: ['BTU/lb'] },
  'M1L1T-3Θ-1': { si: ['W/(m*K)'], us: ['BTU/(h*ft*degR)'], auto: ['W/(m*K)'], autoUS: ['BTU/(h*ft*degR)'] },
  'M1T-3Θ-1': { si: ['W/(m^2*K)'], us: ['BTU/(h*ft^2*degR)'], auto: ['W/(m^2*K)'], autoUS: ['BTU/(h*ft^2*degR)'] },
  'M1T-3': { si: ['W/m^2', 'kW/m^2'], us: ['BTU/(h*ft^2)'], auto: ['W/m^2', 'kW/m^2'], autoUS: ['BTU/(h*ft^2)'] },
  I1: { si: ['mA', 'A', 'kA'], us: ['mA', 'A', 'kA'], auto: ['mA', 'A', 'kA'], autoUS: ['mA', 'A', 'kA'] },
  'M1L2T-3I-1': { si: ['mV', 'V', 'kV'], us: ['mV', 'V', 'kV'], auto: ['mV', 'V', 'kV'], autoUS: ['mV', 'V', 'kV'] },
  'M1L2T-3I-2': { si: ['ohm', 'kohm', 'Mohm'], us: ['ohm', 'kohm', 'Mohm'], auto: ['ohm', 'kohm', 'Mohm'], autoUS: ['ohm', 'kohm', 'Mohm'] }
};
let GROUPS: Record<string, Group> | null = null;
function groups(): Record<string, Group> {
  if (!GROUPS) {
    GROUPS = {};
    for (const [k, g] of Object.entries(RAW_GROUPS)) {
      const f = (l: string[]) => l.filter(isUnit);
      GROUPS[k] = { si: f(g.si), us: f(g.us), auto: f(g.auto), autoUS: f(g.autoUS) };
    }
  }
  return GROUPS;
}
const normU = (u: string) => u.trim().replace(/\s*\/\s*/g, '/').replace(/\s*\*\s*|\s+/g, '*');
const isOffsetUnit = (v: any) => isUnitVal(v) && /^deg[CF]$/.test(v.formatUnits().trim());

function autoPick(v: any, list: string[]): string {
  let pick = list[0];
  let any = false;
  for (const u of list) {
    let n: number;
    try { n = Math.abs(v.toNumber(u)); } catch { continue; }
    if (!any) { pick = u; any = true; }
    if (n === 0) return list[Math.min(1, list.length - 1)];
    if (n >= 1) pick = u;
  }
  return pick;
}

/** Units sensibly offered for a value (result popover). */
export function unitOptions(v: any, flag?: Flag): string[] {
  if (!isUnitVal(v)) return [];
  const sig = dimSig(v);
  if (sig === 'Θ1') return flag === 'dT' ? ['K', 'degR'] : ['degC', 'degF', 'K', 'degR'];
  if (sig === 'M1L-1T-2' && (flag === 'g' || flag === 'a')) {
    const other = flag === 'g' ? 'a' : 'g';
    return ['bar', 'kPa', 'MPa', 'psi', `bar(${other})`, `psi(${other})`];
  }
  const g = groups()[sig];
  if (!g) return [];
  return [...new Set([...g.si, ...g.us])];
}

interface Presented { num: string; unit: string; unitUsed?: string; display: string; tag?: string; value?: any; flag?: Flag; error?: string }

function fmt(n: number, sig: number, dec: string): string {
  const s = fmtNum(n, sig);
  return dec === ',' ? s.replace('.', ',') : s;
}

/** Choose a display unit and format a value. */
/**
 * Engineers treat the radian as a pure number: ω = 2π·n with n in Hz or rpm is written as "-> rad/s", and n = ω/(2π)
 * "-> rpm". mathjs keeps angle as a dimension, so convert explicitly between 1/time and angle/time (the 2π is the user's).
 */
function angularAlt(v: any, want: string): any | null {
  try {
    const wantsAngle = /\b(rad|deg|grad|cycle)\b/.test(want);
    // ('Hz' rather than '1/s': mathjs refuses toNumber() on a unit string that carries a value.)
    if (wantsAngle) return math.unit(v.toNumber('Hz'), 'rad/s').to(want);
    return math.unit(v.toNumber('rad/s'), 'Hz').to(want);
  } catch { return null; }
}

function present(
  v: any, flag: Flag,
  o: { target?: string; pref?: string; sys: UnitSystem; sig: number; dec: string; keepUnit?: boolean; typed?: { num: string; unit: string } }
): Presented {
  if (typeof v === 'boolean') return { num: '', unit: '', display: v ? 'OK' : 'NOT OK' };
  if (typeof v === 'string') return { num: v, unit: '', display: v };
  if (v == null) return { num: '', unit: '', display: '' };
  const want = o.target || o.pref;
  if (typeof v === 'number') {
    if (o.typed?.unit === '%' && !want) return { num: o.typed.num, unit: '%', unitUsed: '%', display: o.typed.num + ' %' };
    if (want === '%') { const s = fmt(v * 100, o.sig, o.dec); return { num: s, unit: '%', unitUsed: '%', display: s + ' %' }; }
    if (o.target && o.target !== '%' && o.target !== '1') return { num: '', unit: '', display: '', error: `a plain number can’t be shown in ${prettyUnit(o.target)}` };
    const s = fmt(v, o.sig, o.dec);
    return { num: s, unit: '', display: s };
  }
  if (!isUnitVal(v)) {
    let s = '';
    try { s = math.format(v, { precision: o.sig }); } catch { s = String(v); }
    return { num: s, unit: '', display: s };
  }
  const sig = dimSig(v);
  let unit: string | undefined;
  let label: string | undefined;
  let tag: string | undefined;
  let val = v;
  let fl = flag;

  // Gauge / absolute target ("-> bar(a)")
  let wantU = want;
  if (wantU) {
    const gm = /^(.*?)\s*\((g|a)\)$/.exec(wantU) || (GAUGE_WORDS[wantU] ? [wantU, GAUGE_WORDS[wantU][0], GAUGE_WORDS[wantU][1]] : null);
    if (gm && sig === 'M1L-1T-2') {
      const tf = gm[2] as Flag;
      if (fl && fl !== tf) val = fl === 'g' ? math.add(val, math.unit(ATM_KPA, 'kPa')) : math.subtract(val, math.unit(ATM_KPA, 'kPa'));
      fl = tf;
      wantU = gm[1];
    }
  }

  if (sig === 'Θ1') {
    const off = isOffsetUnit(v);
    if (fl === 'dT') {
      tag = 'ΔT';
      const u = wantU === 'degR' || wantU === 'degF' ? 'degR' : wantU === 'K' || wantU === 'degC' ? 'K' : o.sys === 'US' ? 'degR' : 'K';
      val = math.unit(v.toNumber('K'), 'K');
      unit = u;
      label = u === 'degR' ? '°F' : 'K';
    } else {
      unit = wantU && isUnit(wantU) ? wantU : o.sys === 'US' ? (off || fl === 'T' ? 'degF' : 'degR') : off || fl === 'T' ? 'degC' : 'K';
    }
  } else if (wantU) {
    try { val.to(wantU); unit = wantU; } catch {
      const alt = angularAlt(v, wantU);
      if (alt) { val = alt; unit = wantU; }
      else if (o.target) {
        let what = DIM_NAMES[sig];
        let si = '';
        try { si = prettyUnit(normU(v.toSI().formatUnits())); } catch { /* ignore */ }
        what = what ? `${what} (${si || unitWords(v)})` : si || unitWords(v);
        return { num: '', unit: '', display: '', error: `the result is ${what} — cannot show it in ${prettyUnit(o.target)}` };
      }
    }
  }
  if (!unit) {
    const own = normU(v.formatUnits());
    const g = groups()[sig];
    if ((fl === 'g' || fl === 'a') && sig === 'M1L-1T-2') unit = o.sys === 'US' ? 'psi' : own === 'bar' || own === 'kPa' || own === 'MPa' || own === 'psi' ? (o.keepUnit ? own : 'bar') : 'bar';
    else if (g) {
      if (o.sys === 'US') unit = g.us.includes(own) ? own : autoPick(v, g.autoUS.length ? g.autoUS : g.us);
      else unit = (o.keepUnit && own) || g.si.includes(own) ? own : autoPick(v, g.auto.length ? g.auto : g.si);
    } else if (sig === '') {
      // dimensionless unit (e.g. mm/m): show as a number
      const n = v.toNumber('');
      const s = fmt(n, o.sig, o.dec);
      return { num: s, unit: '', display: s, value: n };
    } else {
      const simple = own && !/[()]/.test(own) && own.split(/[*/]/).length <= 2;
      if (simple || o.keepUnit) unit = own;
      else { try { const si = v.toSI(); unit = normU(si.formatUnits()); } catch { unit = own; } }
    }
  }
  let n: number;
  try { n = val.toNumber(unit); } catch { n = val.toNumber(); unit = normU(val.formatUnits()); }
  let num = fmt(n, o.sig, o.dec);
  if (o.typed && normU(o.typed.unit) === normU(unit!) && !o.target) num = o.dec === ',' ? o.typed.num.replace('.', ',') : o.typed.num;
  const gauge = (fl === 'g' || fl === 'a') && sig === 'M1L-1T-2' ? `(${fl})` : '';
  const pu = (label ?? prettyUnit(unit!)) + gauge;
  return { num, unit: pu, unitUsed: unit + gauge, display: `${num} ${pu}`.trim(), tag, value: val, flag: fl };
}

// ------------------------------------------------------------------ TeX

const GREEK = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi',
  'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega'
]);
const GREEK_UNI: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι',
  kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ',
  chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω'
};
const ACCENTS = new Set(['dot', 'ddot', 'bar', 'hat', 'vec', 'tilde']);

function baseTex(b: string): string {
  if (GREEK.has(b)) return '\\' + b;
  if (b === 'cp' || b === 'cv') return `c_{${b[1]}}`;
  if (/^[A-Za-z]$/.test(b)) return b;
  let m = /^([A-Za-z])(\d+)$/.exec(b);
  if (m) return `${m[1]}_{${m[2]}}`;
  m = /^(Delta|delta)([A-Za-z]{1,2})$/.exec(b);
  if (m) return `\\${m[1]} ${m[2].length === 1 ? m[2] : `\\mathrm{${m[2]}}`}`;
  if (/^[Ͱ-Ͽ]$/.test(b)) return b;
  return `\\mathit{${b.replace(/_/g, '\\_')}}`;
}
function subTex(p: string): string {
  if (GREEK.has(p)) return '\\' + p;
  if (/^[A-Za-z]$/.test(p) || /^\d+$/.test(p)) return p;
  return `\\mathrm{${p}}`;
}

/** Typeset a calc name: delta → δ, sigma_allow → σ_allow, m_dot → ṁ, M_max → M_max, x1 → x₁. */
export function nameTex(name: string, extraSub?: string): string {
  const parts = name.split('_').filter((p, i) => p || i === 0);
  const base = parts.shift() ?? name;
  let accent: string | undefined;
  if (parts.length && ACCENTS.has(parts[0])) accent = parts.shift();
  let t = baseTex(base);
  const subs = parts.map(subTex);
  // "cp" → c_p, "x1" → x_1: merge their subscript with any further ones (c_{p,water}).
  const inner = /^([A-Za-z])_\{([^{}]+)\}$/.exec(t);
  if (inner && (subs.length || extraSub)) { t = inner[1]; subs.unshift(inner[2]); }
  if (accent) t = `\\${accent}{${t}}`;
  if (extraSub) subs.push(`\\mathrm{${extraSub}}`);
  if (subs.length) t = `{${t}}_{${subs.join(',')}}`;
  return t;
}

/** Plain-text/Unicode rendition: { base: 'σ', sub: 'allow' } */
export function nameUni(name: string): { base: string; sub: string } {
  const parts = name.split('_');
  let base = parts.shift() ?? name;
  let acc = '';
  if (parts.length && ACCENTS.has(parts[0])) {
    const a = parts.shift()!;
    acc = a === 'dot' ? '̇' : a === 'ddot' ? '̈' : a === 'bar' ? '̄' : a === 'hat' ? '̂' : a === 'tilde' ? '̃' : '⃗';
  }
  const m = /^(Delta|delta)([A-Za-z]{1,2})$/.exec(base);
  base = GREEK_UNI[base] ?? (m ? GREEK_UNI[m[1]] + m[2] : base);
  return { base: base + acc, sub: parts.map((p) => GREEK_UNI[p] ?? p).join(',') };
}
export function nameText(name: string): string {
  const u = nameUni(name);
  return u.sub ? `${u.base}_${u.sub}` : u.base;
}

/** TeX for a mathjs unit string ("kJ/(kg*K)", "cm^4", "degC", "bar(g)"). */
export function unitTex(u: string): string {
  if (!u) return '';
  let gauge = '';
  const gm = /\((g|a)\)$/.exec(u);
  if (gm) { gauge = `\\,(\\mathrm{${gm[1]}})`; u = u.slice(0, -3); }
  if (u === '%') return '\\%';
  let out = '';
  const re = /([A-Za-z]+)|(\^\(?-?[\d.]+\)?)|(\s*[*·]\s*|\s+)|(\/)|([()])|(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(u))) {
    if (m[1]) {
      const w = m[1];
      if (w === 'degC') out += '{}^{\\circ}\\mathrm{C}';
      else if (w === 'degF') out += '{}^{\\circ}\\mathrm{F}';
      else if (w === 'degR') out += '{}^{\\circ}\\mathrm{R}';
      else if (w === 'deg') out += '{}^{\\circ}';
      else if (w === 'ohm') out += '\\Omega';
      else if (/^u[A-Za-z]/.test(w) && isUnit(w) && isUnit(w.slice(1))) out += `\\mu\\mathrm{${w.slice(1)}}`;
      else if (/ohm$/.test(w)) out += `\\mathrm{${w.slice(0, -3)}}\\Omega`;
      else out += `\\mathrm{${w}}`;
    } else if (m[2]) out += `^{${m[2].slice(1).replace(/[()]/g, '')}}`;
    else if (m[3]) out += '{\\cdot}';
    else if (m[4]) out += '/';
    else if (m[5]) out += m[5];
    else if (m[6]) out += m[6];
  }
  return out + gauge;
}

function numTex(s: string): string {
  const m = /^(-?[\d.,]+)e([-+]?\d+)$/.exec(s);
  if (m) return `${m[1]}\\times10^{${Number(m[2])}}`;
  return s.replace(',', '{,}');
}
export function valueTex(num: string, unit?: string): string {
  if (!unit) return numTex(num);
  if (unit === '°F' || unit === 'K') return `${numTex(num)}\\,\\mathrm{${unit === 'K' ? 'K' : '{}^{\\circ}F'}}`;
  return `${numTex(num)}\\,${unitTex(unit)}`;
}

interface TexEnv {
  mode: 'formula' | 'subst';
  lits: Map<string, Lit>;
  refs: Map<string, RefHit & { disp?: Presented }>;
  names: Map<string, Presented>;
  cardDisp: (obj: string, prop: string) => Presented | null;
  isCard: (obj: string) => boolean;
  sig: number;
  dec: string;
}

function parents(root: any): Map<any, any> {
  const m = new Map<any, any>();
  const walk = (n: any) => n.forEach?.((c: any) => { m.set(c, n); walk(c); });
  walk(root);
  return m;
}

function wrapNeeded(par: any, p: Presented | null, hasUnit: boolean): boolean {
  if (!par) return false;
  const neg = p?.num?.startsWith('-');
  if (par.type === 'OperatorNode' && par.fn === 'pow' && (hasUnit || neg)) return true;
  if (neg && par.type === 'OperatorNode') return true;
  if (hasUnit && par.type === 'OperatorNode' && (par.fn === 'multiply' || par.fn === 'divide') && /\//.test(p?.unit ?? '')) return true;
  return false;
}

function litPresented(l: Lit): Presented {
  if (l.percent) return { num: l.numText, unit: '%', display: l.numText + ' %' };
  const g = l.flag === 'g' || l.flag === 'a' ? `(${l.flag})` : '';
  return { num: l.numText, unit: l.unit + g, display: `${l.numText} ${prettyUnit(l.unit)}${g}` };
}

function toTexWith(node: any, env: TexEnv): string {
  const par = parents(node);
  const handler = (n: any, options: any): string | undefined => {
    const p = par.get(n);
    if (n.type === 'SymbolNode') {
      const nm = n.name as string;
      const lit = env.lits.get(nm);
      if (lit) {
        const pr = litPresented(lit);
        const t = lit.percent ? `${numTex(lit.numText)}\\,\\%` : valueTex(lit.numText, pr.unit);
        return wrapNeeded(p, pr, !!lit.unit) ? `\\left(${t}\\right)` : t;
      }
      const ref = env.refs.get(nm);
      if (ref) {
        if (env.mode === 'formula') return nameTex(ref.prop ?? ref.name, ref.prop ? ref.name : undefined);
        const d = ref.disp;
        if (!d) return '?';
        const t = valueTex(d.num, d.unitUsed ? d.unitUsed : undefined);
        return wrapNeeded(p, d, !!d.unit) ? `\\left(${t}\\right)` : t;
      }
      const nd = env.names.get(nm);
      if (nd) {
        if (env.mode === 'formula') return nameTex(nm);
        const t = valueTex(nd.num, nd.unitUsed);
        return wrapNeeded(p, nd, !!nd.unit) ? `\\left(${t}\\right)` : t;
      }
      if (nm === 'pi') return '\\pi';
      if (nm === 'g' || nm === 'e') return nm;
      if (env.isCard(nm)) return `\\mathrm{${nm}}`;
      if (isUnitSymbol(nm)) return unitTex(nm);
      return nameTex(nm);
    }
    if (n.type === 'AccessorNode') {
      const obj = n.object?.name;
      const prop = n.index?.dimensions?.[0]?.value;
      if (obj && typeof prop === 'string') {
        if (env.mode === 'formula') return nameTex(prop, obj);
        const d = env.cardDisp(obj, prop);
        if (d) {
          const t = valueTex(d.num, d.unitUsed);
          return wrapNeeded(p, d, !!d.unit) ? `\\left(${t}\\right)` : t;
        }
      }
      return undefined;
    }
    if (n.type === 'ParenthesisNode') {
      if (!p || (p.type === 'OperatorNode' && p.fn === 'divide') || p.type === 'FunctionNode') return n.content.toTex(options);
      return `\\left(${n.content.toTex(options)}\\right)`;
    }
    if (n.type === 'OperatorNode' && n.fn === 'multiply' && n.args.length === 2) {
      const [a, b] = n.args;
      const l = a.toTex(options), r = b.toTex(options);
      const bareB = (x: any): boolean =>
        x.type === 'SymbolNode' ? !env.lits.has(x.name) : x.type === 'ParenthesisNode' || x.type === 'FunctionNode' || x.type === 'AccessorNode' || (x.type === 'OperatorNode' && x.fn === 'pow' && bareB(x.args[0]));
      const juxt = env.mode === 'formula' && bareB(b) && (a.type !== 'OperatorNode' || a.fn === 'multiply' || a.fn === 'pow');
      return juxt ? `${l}\\,${r}` : `${l}\\cdot ${r}`;
    }
    if (n.type === 'FunctionNode' && n.fn?.name === 'ln') return `\\ln\\left(${n.args.map((x: any) => x.toTex(options)).join(',')}\\right)`;
    if (n.type === 'FunctionNode' && (n.fn?.name === 'lookup' || n.fn?.name === 'interp')) {
      return `\\mathrm{${n.fn.name}}\\left(${n.args.map((x: any) => (x.type === 'ConstantNode' && typeof x.value === 'string' ? `\\text{${x.value.replace(/_/g, '\\_')}}` : x.toTex(options))).join(',\\ ')}\\right)`;
    }
    return undefined;
  };
  try {
    return node.toTex({ parenthesis: 'keep', implicit: 'hide', handler });
  } catch {
    return '';
  }
}

function toTextWith(node: any, env: TexEnv): string {
  const par = parents(node);
  const handler = (n: any, options: any): string | undefined => {
    const p = par.get(n);
    const fmtP = (d: Presented, hasUnit: boolean) => {
      const t = d.display || d.num;
      return wrapNeeded(p, d, hasUnit) || (hasUnit && p?.type === 'OperatorNode') ? `(${t})` : t;
    };
    if (n.type === 'SymbolNode') {
      const lit = env.lits.get(n.name);
      if (lit) return fmtP(litPresented(lit), !!lit.unit);
      const ref = env.refs.get(n.name);
      if (ref) return ref.disp ? fmtP(ref.disp, !!ref.disp.unit) : '?';
      const nd = env.names.get(n.name);
      if (nd) return fmtP(nd, !!nd.unit);
      return undefined;
    }
    if (n.type === 'AccessorNode') {
      const d = env.cardDisp(n.object?.name, n.index?.dimensions?.[0]?.value);
      return d ? fmtP(d, !!d.unit) : undefined;
    }
    return undefined;
  };
  try { return node.toString({ parenthesis: 'keep', implicit: 'show', handler }).replace(/ \* /g, ' · '); } catch { return ''; }
}

// ------------------------------------------------------------------ evaluation

/** Define a property computed on first read (typesetting is only needed when the sheet is shown). */
function lazy<T extends object, K extends keyof T>(o: T, k: K, f: () => T[K]) {
  Object.defineProperty(o, k, {
    configurable: true, enumerable: true,
    get() { const v = f(); Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true }); return v; },
    set(v) { Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true }); }
  });
}

interface Opts { sys: UnitSystem; sig: number; dec: string }
const DEFAULT_SET: Pick<VaultSettings, 'units' | 'sigFigs' | 'decimal'> = { units: 'SI', sigFigs: 3, decimal: '.' };

function settingsOf(s: AppState) {
  return s.vaults.find((v) => v.id === s.vaultId)?.settings ?? (DEFAULT_SET as VaultSettings);
}
function optsOf(page: Page, s: AppState): Opts {
  const st = settingsOf(s);
  return { sys: page.unitSystem ?? st.units ?? 'SI', sig: page.sigFigs ?? st.sigFigs ?? 3, dec: st.decimal ?? '.' };
}

interface Entry { key: string; deps: [ID, PageCalc][]; result: PageCalc }
const cache = new WeakMap<Block[], Entry>();
const evaluating = new Set<ID>();
const EMPTY_BLOCKS: Block[] = [];

/** Evaluate every calc block on a page (memoised on the blocks array identity + options + origin pages). */
export function evaluatePage(page: Page, s: AppState = useStore.getState()): PageCalc {
  const o = optsOf(page, s);
  const key = `${o.sys}|${o.sig}|${o.dec}`;
  const blocks = page.blocks ?? EMPTY_BLOCKS;
  const hit = cache.get(blocks);
  if (hit && hit.key === key) {
    if (!hit.deps.length) return hit.result;
    if (evaluating.has(page.id)) return hit.result;
    evaluating.add(page.id);
    try {
      const ok = hit.deps.every(([pid, res]) => {
        const p = s.pages[pid];
        return p && !p.trashed && (evaluating.has(pid) || evaluatePage(p, s) === res);
      });
      if (ok) return hit.result;
    } finally {
      evaluating.delete(page.id);
    }
  }
  evaluating.add(page.id);
  try {
    const deps = new Map<ID, PageCalc>();
    const result = run(page, s, o, deps);
    cache.set(blocks, { key, deps: [...deps.entries()], result });
    return result;
  } finally {
    evaluating.delete(page.id);
  }
}

function run(page: Page, s: AppState, o: Opts, deps: Map<ID, PageCalc>): PageCalc {
  const B = builtins();
  const scope = new Scope(B);
  const flags = new Map<string, Flag>();
  const cardFlags = new Map<string, Flag>();
  const cards = new Map<string, Record<string, any>>();
  const tables = new Map<string, TableRef>();
  const blocksOut = new Map<ID, CalcLine[]>();
  const names = new Map<string, { blockId: ID; line: CalcLine }>();
  const disp = new Map<string, Presented>();
  const bad = new Set<string>();
  const quantities: QuantityInfo[] = [];
  let unsourced = 0;

  const calcBlocks = page.blocks.filter((b) => b.type === 'calc');
  // Property cards & named tables are visible to every line on the page.
  for (const b of page.blocks) {
    if (b.type === 'property') {
      const d = b.data as PropertyCardData;
      if (!d?.name) continue;
      const obj: Record<string, any> = {};
      for (const p of d.props ?? []) {
        if (!p.key) continue;
        const q = parseQuantityFull(p.value);
        if (q) { obj[p.key] = q.value; cardFlags.set(`${d.name}.${p.key}`, q.flag); }
      }
      cards.set(d.name, obj);
      scope.set(d.name, obj);
    } else if ((b.type === 'table' || b.type === 'datalog') && (b.data as TableData)?.name) {
      const d = b.data as TableData;
      const t: TableRef = { __table: true, name: d.name!, data: d };
      tables.set(d.name!, t);
      scope.set(d.name!, t);
    }
  }
  if (!calcBlocks.length) {
    return { pageId: page.id, blocks: blocksOut, names, quantities, unsourced, sys: o.sys, sig: o.sig, scope, flags, cardFlags, cards };
  }

  // Every name assigned anywhere on the page (to explain "defined further down").
  const later = new Map<string, number>();
  calcBlocks.forEach((b) => String((b.data as CalcData).source ?? '').split('\n').forEach((raw, i) => {
    const m = ASSIGN.exec(splitLine(raw).body);
    if (m && !later.has(m[1])) later.set(m[1], i);
  }));

  const pagesList = Object.values(s.pages).filter((p) => p.vaultId === page.vaultId && !p.trashed);
  const prevTables = curTables;
  curTables = tables;
  try {
    for (const b of calcBlocks) {
      const d = (b.data ?? {}) as CalcData;
      const lines = String(d.source ?? '').split('\n');
      const out: CalcLine[] = [];
      lines.forEach((raw, i) => {
        let line: CalcLine;
        try {
          line = evalLine(raw, i, b, d);
        } catch (e) {
          const nm = ASSIGN.exec(splitLine(raw).body)?.[1];
          line = { i, raw, kind: nm ? 'assign' : 'expr', name: nm, body: raw, deps: [], refs: [], cards: [], tables: [], isInput: false, sourced: false, error: humanise(e) };
        }
        out.push(line);
        if (line.name) {
          const prev = names.get(line.name);
          if (prev) line.redefines = { blockId: prev.blockId, line: prev.line.i };
          names.set(line.name, { blockId: b.id, line });
          later.delete(line.name);
          if (line.error || line.blockedBy) {
            bad.add(line.name);
            scope.delete(line.name);
          } else {
            bad.delete(line.name);
          }
          quantities.push({
            name: line.name, display: line.error ? '' : line.blockedBy ? '' : line.display ?? '', expr: line.body?.trim() ?? '',
            blockId: b.id, line: i, isInput: line.isInput, sourced: line.sourced,
            error: line.error ?? (line.blockedBy ? `depends on an error (${line.blockedBy})` : undefined), si: line.si
          });
          if (line.isInput && !line.sourced) unsourced++;
        }
      });
      blocksOut.set(b.id, out);
    }
  } finally {
    curTables = prevTables;
  }

  // Unsourced inputs are counted on every page kind (a free note with a calculation still needs its "says who?").
  return { pageId: page.id, blocks: blocksOut, names, quantities, unsourced, sys: o.sys, sig: o.sig, scope, flags, cardFlags, cards };

  // ---------------------------------------------------------------- one line
  function evalLine(raw: string, i: number, b: Block, d: CalcData): CalcLine {
    const L: CalcLine = { i, raw, kind: 'blank', deps: [], refs: [], cards: [], tables: [], isInput: false, sourced: false };
    const sp = splitLine(raw);
    L.comment = sp.comment || undefined;
    if (!sp.body.trim()) {
      L.kind = sp.commentAt >= 0 ? 'comment' : 'blank';
      if (sp.target) { L.kind = 'expr'; L.error = 'nothing to convert before “->”'; }
      return L;
    }
    const am = ASSIGN.exec(sp.body);
    const name = am?.[1];
    let rhs = am ? sp.body.slice(am[0].length) : sp.body;
    L.kind = name ? 'assign' : 'expr';
    L.name = name;
    L.body = rhs.trim();
    L.target = sp.target || undefined;
    if (name) L.lhsTex = nameTex(name);
    if (name) L.sourced = !!(d.lineSources?.[name]?.length || b.sources?.length);
    if (!rhs.trim()) { L.error = `missing a value after “${name} =”`; return L; }
    if (/^\s*=/.test(rhs) && !/^\s*==/.test(rhs)) rhs = rhs.replace(/^\s*=/, '');

    const local = new Scope(scope);
    const lits = new Map<string, Lit>();
    const refMap = new Map<string, RefHit & { disp?: Presented }>();
    const refFlags = new Map<string, Flag>();

    // 1. cross-page references
    let text = rhs;
    const rh = findRefs(text, pagesList);
    if (rh.length) {
      let acc = '', last = 0;
      rh.forEach((r, k) => {
        const sym = `__r${k}`;
        acc += text.slice(last, r.start) + ` ${sym} `;
        last = r.end;
        let pr: Presented | undefined;
        const use: RefUse = { key: r.page ? `${r.page.id}.${r.name}${r.prop ? '.' + r.prop : ''}` : `?${r.title}.${r.name}`, pageId: r.page?.id, title: r.title, name: r.name, prop: r.prop, error: r.error };
        if (r.page && !r.error) {
          if (r.page.id === page.id) use.error = 'use the name directly on the same page';
          else if (evaluating.has(r.page.id)) use.error = `circular reference with “${r.page.title}”`;
          else {
            const other = evaluatePage(r.page, s);
            deps.set(r.page.id, other);
            let v: any, f: Flag;
            if (r.prop) {
              const c = other.cards.get(r.name);
              if (!c || !(r.prop in c)) use.error = `“${r.name}” on “${r.title}” has no property “${r.prop}”`;
              else { v = c[r.prop]; f = other.cardFlags.get(`${r.name}.${r.prop}`); }
            } else {
              const nl = other.names.get(r.name);
              if (!nl) use.error = `“${r.title}” has no quantity “${r.name}”`;
              else if (nl.line.error || nl.line.blockedBy) use.error = `“${r.name}” on “${r.title}” has an error`;
              else { v = nl.line.value; f = nl.line.flag; }
            }
            if (!use.error) {
              pr = present(v, f, { sys: o.sys, sig: o.sig, dec: o.dec, keepUnit: true, pref: r.prop ? undefined : other.names.get(r.name)?.line.unitUsed?.replace(/\((g|a)\)$/, '') });
              use.display = pr.display;
              use.si = isUnitVal(v) ? v.value : typeof v === 'number' ? v : undefined;
              const cached = d.refs?.[use.key];
              if (cached) {
                const same = use.si != null && cached.si != null
                  ? Math.abs(use.si - cached.si) <= 1e-9 * Math.max(Math.abs(use.si), Math.abs(cached.si), 1e-300)
                  : cached.value === use.display;
                if (!same) use.changed = { was: cached.value };
              }
              local.set(sym, v);
              refFlags.set(sym, f);
            }
          }
        }
        refMap.set(sym, { ...r, disp: pr });
        L.refs.push(use);
      });
      acc += text.slice(last);
      text = acc;
    }

    // 2. quantity literals
    const ls = scanLiterals(text);
    for (const l of ls) {
      // "m = 50 kg" then "2 m": the literal means metres, not the mass. Say so rather than compute silently.
      if (l.unit && names.has(l.unit) && !bad.has(l.unit)) {
        L.warn ??= `“${text.slice(l.start, l.end).trim()}” means the unit ${prettyUnit(l.unit)}, not the value “${l.unit}” defined above — write ${l.numText}*${l.unit} to multiply`;
        break;
      }
    }
    let expr = '';
    {
      let last = 0, k = 0;
      for (const l of ls) {
        const sym = `__q${k++}`;
        expr += normExpr(text.slice(last, l.start)) + ` ${sym} `;
        lits.set(sym, l);
        local.set(sym, l.value);
        last = l.end;
      }
      expr += normExpr(text.slice(last));
    }

    // 3. parse
    let node: any;
    try {
      node = parse(expr);
    } catch (e) {
      L.error = humanise(e);
      return L;
    }
    while (node.type === 'ParenthesisNode') node = node.content;
    if (node.type === 'AssignmentNode' || node.type === 'FunctionAssignmentNode') {
      L.error = 'only one “=” per line (use == to compare)';
      return L;
    }

    // 4. dependencies
    let unknown: string | undefined;
    const seen = new Set<string>();
    const walk = (n: any, parent?: any) => {
      if (n.type === 'FunctionNode' && n.fn?.type === 'SymbolNode' && BLOCKED_FUNCTION_SET.has(n.fn.name)) {
        unknown ??= `“${n.fn.name}” is not available in a calculation — lines are evaluated top to bottom, nothing is solved or redefined`;
      }
      if (n.type === 'SymbolNode') {
        if (parent?.type === 'FunctionNode' && parent.fn === n) return;
        const nm = n.name as string;
        if (lits.has(nm) || refMap.has(nm) || seen.has(nm)) return;
        seen.add(nm);
        if (BLOCKED_FUNCTION_SET.has(nm) && !names.has(nm)) { unknown ??= `“${nm}” is not available in a calculation`; return; }
        if (names.has(nm)) L.deps.push(nm);
        else if (cards.has(nm)) L.cards.push(nm);
        else if (tables.has(nm)) L.tables.push(nm);
        else if (BUILTIN_NAMES.has(nm)) { /* constant */ }
        else if (later.has(nm)) unknown ??= `“${nm}” is defined further down — calculations run top to bottom`;
        else if (!isUnitSymbol(nm) && !(math as any)[nm]) unknown ??= `unknown name “${nm}”`;
        return;
      }
      if (n.type === 'AccessorNode' && n.object?.type === 'SymbolNode') {
        const obj = n.object.name, prop = n.index?.dimensions?.[0]?.value;
        if (cards.has(obj) && !names.has(obj)) {
          if (typeof prop === 'string' && !(prop in cards.get(obj)!)) unknown ??= `“${obj}” has no property “${prop}”`;
          L.cards.push(`${obj}.${prop}`);
          return;
        }
      }
      n.forEach?.((c: any) => walk(c, n));
    };
    walk(node);
    const refErr = L.refs.find((r) => r.error);
    L.isInput = L.kind === 'assign' && !L.deps.length && !L.refs.length && !L.cards.length && !L.tables.length;
    const singleLit = ls.length === 1 && expr.trim() === '__q0' ? ls[0] : null;
    const snap = new Map<string, Presented>();
    for (const dn of L.deps) { const v = disp.get(dn); if (v) snap.set(dn, v); }
    const env: TexEnv = {
      mode: 'formula', lits, refs: refMap, names: snap, sig: o.sig, dec: o.dec,
      isCard: (nm) => cards.has(nm),
      cardDisp: (obj, prop) => {
        const v = cards.get(obj)?.[prop];
        return v === undefined ? null : present(v, cardFlags.get(`${obj}.${prop}`), { sys: o.sys, sig: o.sig, dec: o.dec, keepUnit: true });
      }
    };
    lazy(L, 'tex', () => toTexWith(node, env));
    if (unknown) { L.error = unknown; return L; }
    if (refErr) { L.error = refErr.error; return L; }
    const blocker = L.deps.find((n) => bad.has(n));
    if (blocker) { L.blockedBy = blocker; return L; }

    // 5. flags & rewrites
    let an: An;
    try {
      an = analyse(node, {
        flagOf: (sym) => lits.get(sym)?.flag ?? refFlags.get(sym) ?? flags.get(sym),
        cardFlag: (obj, prop) => cardFlags.get(`${obj}.${prop}`),
        note: (msg) => { L.warn ??= msg; }
      });
    } catch (e) {
      L.error = e instanceof FlagError ? e.message : humanise(e);
      return L;
    }

    // 6. evaluate
    const root = an.node;
    const isCheck = root.type === 'OperatorNode' && CMP_FNS.has(root.fn) && root.args.length === 2;
    let value: any;
    try {
      value = (an.changed ? root.compile() : compile(root)).evaluate(local);
      if (value && value.type === 'ResultSet') value = value.entries.at(-1);
      if (typeof value === 'function') throw new Error(`${L.body} is a function — call it with ( )`);
      if (value === undefined) throw new Error('no value');
    } catch (e) {
      L.error = humanise(e, root, local);
      return L;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      L.error = Number.isNaN(value) ? 'not a number (check for 0/0 or sqrt of a negative)' : 'division by zero (result is infinite)';
      return L;
    }
    if (value && typeof value === 'object' && value.__table) { L.error = 'a table is not a value — use lookup() or interp()'; return L; }
    if (value && typeof value === 'object' && !isUnitVal(value) && value.type !== 'Complex' && value.type !== 'DenseMatrix' && !Array.isArray(value)) {
      L.error = 'a property card is not a value — pick a property, e.g. ' + (L.cards[0] ?? 'card') + '.name';
      return L;
    }
    if (value && value.type === 'Complex') { L.error = 'the result is complex (e.g. sqrt of a negative)'; return L; }
    if (isUnitVal(value) && (value.value == null || !Number.isFinite(value.value))) {
      if (value.value == null) value = math.multiply(1, value);
      else { L.error = 'not a finite number'; return L; }
    }
    L.value = value;
    L.flag = an.flag;
    const lineSig = (name && d.sigFigs?.[name]) || o.sig;
    const pref = name ? d.units?.[name] : undefined;

    if (isCheck) {
      L.kind = 'check';
      let va: any, vb: any;
      try {
        va = compile(root.args[0]).evaluate(local);
        vb = compile(root.args[1]).evaluate(local);
      } catch { /* the whole check succeeded; ignore */ }
      const lhsSym = node.args?.[0]?.type === 'SymbolNode' ? node.args[0].name : undefined;
      const sideFlag = (k: number): Flag => { try { return analyse(node.args[k], { flagOf: (sym) => lits.get(sym)?.flag ?? refFlags.get(sym) ?? flags.get(sym), cardFlag: (ob, pp) => cardFlags.get(`${ob}.${pp}`) }).flag; } catch { return undefined; } };
      const fa = sideFlag(0), fb = sideFlag(1);
      const pa = present(va, fa, { sys: o.sys, sig: lineSig, dec: o.dec, pref: lhsSym ? disp.get(lhsSym)?.unitUsed?.replace(/\((g|a)\)$/, '') : undefined });
      const pb = present(vb, fa === 'dT' && fb === 'T' ? 'dT' : fb, { sys: o.sys, sig: lineSig, dec: o.dec, pref: isUnitVal(vb) && pa.unitUsed ? pa.unitUsed.replace(/\((g|a)\)$/, '') : undefined });
      const siKey = (v: any) => (isUnitVal(v) && typeof v.value === 'number' ? Number(v.value.toPrecision(10)) : typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(10)) : String(v));
      L.check = { ok: !!value, op: CMP_OPS[root.fn] ?? root.op, lhs: pa.display, rhs: pb.display, key: `${siKey(va)}|${siKey(vb)}` };
      L.display = value ? 'OK' : 'NOT OK';
    } else {
      const pr = present(value, an.flag, {
        target: sp.target ? normaliseUnitChars(sp.target) : undefined, pref, sys: o.sys, sig: lineSig, dec: o.dec,
        keepUnit: !!singleLit && !singleLit.percent,
        typed: singleLit ? { num: singleLit.numText, unit: singleLit.percent ? '%' : singleLit.unit } : undefined
      });
      if (pr.error) { L.error = pr.error; return L; }
      L.display = pr.display;
      L.num = pr.num;
      L.unit = pr.unit;
      L.unitUsed = pr.unitUsed;
      L.tag = pr.tag;
      if (pr.flag !== undefined) L.flag = pr.flag;
      if (name) disp.set(name, pr);
      if (isUnitVal(value) && typeof value.value === 'number') L.si = { value: value.value, dim: dimSig(value) };
      else if (typeof value === 'number') L.si = { value, dim: '' };
    }

    // Frozen results stay pinned and feed what follows.
    const fz = name ? d.frozen?.[name] : undefined;
    if (name && fz != null) {
      L.frozen = fz;
      if (L.display !== fz) L.live = L.display;
      // The pinned text is in the page's locale; the parser reads point decimals.
      const fzCanon = o.dec === ',' ? fz.replace(/(\d),(\d)/g, '$1.$2') : fz;
      const q = parseQuantityFull(fzCanon.replace(/\((g|a)\)/, (m) => m).replace(/·/g, '*'));
      if (q && !L.check) {
        L.value = q.value;
        if (q.flag) L.flag = q.flag;
        const m = /^(\S+)\s*(.*)$/.exec(fz);
        if (m) { L.num = m[1]; L.unit = m[2]; disp.set(name, { ...disp.get(name)!, num: m[1], unit: m[2], display: fz }); }
      }
      L.display = fz;
    }

    if (name) {
      scope.set(name, L.value);
      flags.set(name, L.flag);
    }

    // 7. the working (substituted numbers)
    if (!L.isInput) {
      const senv: TexEnv = { ...env, mode: 'subst' };
      lazy(L, 'subst', () => toTexWith(node, senv));
      lazy(L, 'substText', () => toTextWith(node, senv));
    }
    return L;
  }
}

/** Unsourced inputs (calc sheets only). */
export function pageCountUnsourced(page: Page): number {
  if (page.kind !== 'calc' || !page.blocks.some((b) => b.type === 'calc')) return 0;
  return evaluatePage(page).unsourced;
}

// ------------------------------------------------------------------ inline {{expr}}

export interface InlineResult { label?: string; display?: string; error?: string; name?: string; blockId?: ID }

/** Evaluate "{{name}}" or "{{expr}}" against a page's final scope. */
export function evalInline(pc: PageCalc, expr: string): InlineResult {
  const t = expr.trim();
  const named = pc.names.get(t);
  if (named) {
    const l = named.line;
    if (l.error || l.blockedBy) return { name: t, error: l.error ?? 'depends on an error', blockId: named.blockId };
    return { name: t, display: l.display, blockId: named.blockId };
  }
  if (/^[A-Za-z_]\w*$/.test(t)) return { error: `no quantity “${t}” on this page` };
  try {
    const lits = scanLiterals(t);
    const local = new Scope(pc.scope);
    let e = '', last = 0;
    lits.forEach((l, k) => { e += normExpr(t.slice(last, l.start)) + ` __q${k} `; local.set(`__q${k}`, l.value); last = l.end; });
    e += normExpr(t.slice(last));
    const v = compile(parse(e)).evaluate(local);
    const p = present(v, undefined, { sys: pc.sys, sig: pc.sig, dec: '.' });
    return { display: p.display };
  } catch (err) {
    return { error: humanise(err) };
  }
}

// ------------------------------------------------------------------ hooks

/** Evaluation of a page object (live or a snapshot), re-rendering only when results change. */
export function usePageEval(page: Page | undefined | null): PageCalc | null {
  const sel = useCallback((s: AppState) => (page ? evaluatePage(page, s) : null), [page]);
  return useStore(sel);
}

/** Evaluation of a page in the store by id. */
export function usePageCalc(pageId: ID | undefined | null): PageCalc | null {
  const sel = useCallback((s: AppState) => {
    const p = pageId ? s.pages[pageId] : undefined;
    return p ? evaluatePage(p, s) : null;
  }, [pageId]);
  return useStore(sel);
}

// ------------------------------------------------------------------ syntax highlighting for the editor

export interface Tok { t: string; c: string }

/** Tokenise one source line for the highlighted overlay. Classes: nm (defined name), id, fn, num, un, op, eq, cm, ar (->), tg (target unit), ref, str, bad. */
export function tokenizeLine(raw: string, known: Set<string>, pages: Page[], errorName?: boolean): Tok[] {
  const out: Tok[] = [];
  const sp = splitLine(raw);
  const code = sp.targetAt >= 0 ? raw.slice(0, sp.targetAt) : sp.code;
  const am = ASSIGN.exec(code);
  let pos = 0;
  if (am) {
    const ni = am[0].indexOf(am[1]);
    if (ni > 0) out.push({ t: am[0].slice(0, ni), c: '' });
    out.push({ t: am[1], c: errorName ? 'nm bad' : 'nm def' });
    out.push({ t: am[0].slice(ni + am[1].length), c: 'eq' });
    pos = am[0].length;
  }
  const rest = code.slice(pos);
  const refs = findRefs(rest, pages);
  const lits = scanLiterals(rest);
  const marks: { s: number; e: number; c: string; u?: number }[] = [];
  refs.forEach((r) => marks.push({ s: r.start, e: r.end, c: r.error ? 'ref bad' : 'ref' }));
  lits.forEach((l) => { if (!marks.some((m) => l.start < m.e && l.end > m.s)) marks.push({ s: l.start, e: l.end, c: 'lit', u: l.numEnd }); });
  marks.sort((a, b) => a.s - b.s);
  let k = 0;
  const plain = (s: string) => {
    const re = /("[^"]*"?|'[^']*'?)|(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)|([A-Za-z_Ͱ-Ͽ][\wͰ-Ͽ]*)(\s*\()?|(<=|>=|==|!=|[-+*/^<>=(),.%≤≥≠·×])|(\s+)|(.)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      if (m[1]) out.push({ t: m[1], c: 'str' });
      else if (m[2]) out.push({ t: m[2], c: 'num' });
      else if (m[3]) {
        const w = m[3];
        const cls = m[4] ? 'fn' : known.has(w) ? 'nm' : BUILTIN_NAMES.has(w) ? 'fn' : isUnitSymbol(w) ? 'un' : 'id';
        out.push({ t: w, c: cls });
        if (m[4]) out.push({ t: m[4], c: 'op' });
      } else if (m[5]) out.push({ t: m[5], c: /[<>=!≤≥≠]/.test(m[5]) ? 'cmp' : 'op' });
      else out.push({ t: m[6] ?? m[7], c: '' });
    }
  };
  for (const mk of marks) {
    if (mk.s > k) plain(rest.slice(k, mk.s));
    if (mk.c === 'lit') {
      out.push({ t: rest.slice(mk.s, mk.u), c: 'num' });
      out.push({ t: rest.slice(mk.u, mk.e), c: 'un' });
    } else out.push({ t: rest.slice(mk.s, mk.e), c: mk.c });
    k = mk.e;
  }
  if (k < rest.length) plain(rest.slice(k));
  if (sp.targetAt >= 0) {
    const tail = sp.code.slice(sp.targetAt);
    const m = /^->(\s*)(.*?)(\s*)$/.exec(tail)!;
    out.push({ t: '->', c: 'ar' });
    out.push({ t: m[1], c: '' });
    out.push({ t: m[2], c: 'tg' });
    out.push({ t: m[3], c: '' });
  }
  if (sp.commentAt >= 0) out.push({ t: raw.slice(sp.commentAt), c: 'cm' });
  return out;
}

export function vaultPagesOf(s: AppState, vaultId?: ID): Page[] {
  return Object.values(s.pages).filter((p) => (!vaultId || p.vaultId === vaultId) && !p.trashed);
}
