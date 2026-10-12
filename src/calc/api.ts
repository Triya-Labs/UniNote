// Public calc API used outside the calc module.
// The calc module owns this file and may extend it, but MUST keep these signatures stable:
// other modules (tables, plots, property cards, search, sketch dimensions) depend on them.
import { create, all, type MathJsInstance } from 'mathjs';
import type { ID, Page } from '../types';
import { evaluatePage, pageCountUnsourced } from './engine';

export const math: MathJsInstance = create(all, { number: 'number', precision: 14 });

// Engineering units mathjs lacks. Wrapped so a hot reload never throws on re-definition.
for (const [name, def] of [
  ['ksi', '1000 psi'], ['rpm', '1 / min'], ['cP', '1 mPa s'], ['cSt', '1 mm^2 / s'], ['mph', '1 mi / h'],
  ['gpm', '1 gal / min'], ['tonf', '2000 lbf'], ['Nm', '1 N m']
] as const) {
  try { math.createUnit(name, def); } catch { /* exists */ }
}

/**
 * Functions a calculation line must never reach. They would mutate the shared math instance (createUnit, import,
 * config), run arbitrary code (evaluate, parse, compile, parser, chain), or solve/symbolically rewrite — the spec says
 * a calculation only evaluates top to bottom. The engine refuses any line that names one of these (as a call or a
 * bare symbol). The subset that mathjs does not use internally is additionally replaced at runtime by a stub that throws.
 */
export const BLOCKED_FUNCTIONS = [
  'createUnit', 'import', 'config', 'evaluate', 'eval', 'parse', 'compile', 'parser', 'chain', 'help', 'typed',
  'derivative', 'simplify', 'simplifyCore', 'simplifyConstant', 'rationalize', 'resolve', 'symbolicEqual', 'leafCount',
  'lusolve', 'lsolve', 'usolve', 'lsolveAll', 'usolveAll', 'lup', 'slu', 'qr', 'schur', 'sylvester', 'lyap',
  'reviver', 'replacer', 'setCartesian', 'setDifference', 'setDistinct', 'setIntersect', 'setIsSubset', 'setMultiplicity',
  'setPowerset', 'setSize', 'setSymDifference', 'setUnion'
] as const;
export const BLOCKED_FUNCTION_SET: ReadonlySet<string> = new Set(BLOCKED_FUNCTIONS);

// Leaf functions (nothing else in mathjs depends on them) — safe to replace with throwing stubs.
const RUNTIME_STUBS = ['createUnit', 'derivative', 'simplify', 'rationalize', 'symbolicEqual', 'lusolve', 'lsolve', 'usolve', 'lsolveAll', 'usolveAll', 'sylvester', 'lyap'];
{
  const blocked: Record<string, unknown> = {};
  for (const name of RUNTIME_STUBS) blocked[name] = () => { throw new Error(`“${name}” is not available in a calculation`); };
  try { math.import(blocked, { override: true }); } catch { /* already overridden on hot reload */ }
}

export interface QuantityInfo {
  name: string;
  display: string; // formatted current value with unit, e.g. "2.91 mm"
  expr: string; // raw expression
  blockId: ID;
  line: number;
  isInput: boolean; // literal value (not derived)
  sourced: boolean;
  error?: string;
  /** Value in SI base units + dimension signature, for unit-aware search. */
  si?: { value: number; dim: string };
}

export interface ParsedQuantity {
  value: number; // numeric value in the unit as written
  unit: string; // unit as written ('' if dimensionless)
  si: number; // value converted to SI base units
  dim: string; // dimension signature, e.g. "L1" for length, "M1L-1T-2" for pressure, '' for dimensionless
}

export interface EvalResult {
  value: any; // number | mathjs Unit | boolean | string
  display: string;
  error?: string;
}

/** Normalise symbol characters (°C, µ, ², ·) to mathjs spellings, but keep gauge/absolute markers. */
export function normaliseUnitChars(s: string): string {
  return s
    .replace(/°C|℃/g, 'degC')
    .replace(/°F|℉/g, 'degF')
    .replace(/°R/g, 'degR')
    .replace(/(\d)\s*°(?![CFR])/g, '$1 deg')
    .replace(/^°$/, 'deg')
    .replace(/Ω/g, 'ohm')
    .replace(/µ|μ/g, 'u')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/·|×/g, '*');
}

/** Normalise engineering-friendly unit spellings to mathjs ones. */
export function normaliseUnits(s: string): string {
  return s
    .replace(/°C|℃/g, 'degC')
    .replace(/°F|℉/g, 'degF')
    .replace(/(\d)\s*°(?![CF])/g, '$1 deg')
    .replace(/Ω/g, 'ohm')
    .replace(/µ|μ/g, 'u')
    .replace(/\bbar\(g\)|\bbarg\b/g, 'bar')
    .replace(/\bbar\(a\)|\bbara\b/g, 'bar')
    .replace(/\bpsi\(g\)|\bpsig\b/g, 'psi')
    .replace(/\bpsi\(a\)|\bpsia\b/g, 'psi')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/·/g, '*');
}

/** Dimension signature of a mathjs Unit, e.g. "L1" for length, "M1L-1T-2" for pressure. */
export function dimSig(u: any): string {
  if (!u || !u.dimensions) return '';
  const names = ['M', 'L', 'T', 'I', 'Θ', 'N', 'J', 'A', 'b'];
  return u.dimensions.map((p: number, i: number) => (p ? names[i] + p : '')).join('');
}

/** Parse "10 bar", "4.2 m", "12 kN/m", "3.5" into value/unit/SI. Returns null if not a quantity. */
export function parseQuantity(s: string, decimal: '.' | ',' = '.'): ParsedQuantity | null {
  if (s == null) return null;
  let t = String(s).trim();
  if (!t) return null;
  if (decimal === ',') t = t.replace(/(\d),(\d)/g, '$1.$2');
  t = normaliseUnits(t);
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(.*)$/i.exec(t);
  if (!m) return null;
  const value = Number(m[1]);
  const unit = m[2].trim();
  if (!unit) return { value, unit: '', si: value, dim: '' };
  try {
    const u = math.unit(value, unit);
    const siVal = (u as any).toSI();
    return { value, unit, si: siVal.toNumber(), dim: dimSig(u) };
  } catch {
    return null;
  }
}

/** Evaluate a single expression with an optional scope (plain numbers / mathjs Units / strings). */
export function evalExpression(expr: string, scope: Record<string, any> = {}): EvalResult {
  try {
    const v = math.evaluate(normaliseUnits(expr), { ...scope });
    return { value: v, display: formatValue(v) };
  } catch (e: any) {
    return { value: undefined, display: '', error: String(e?.message ?? e) };
  }
}

/** Numeric value of a result, optionally converted to a unit. NaN if impossible. */
export function toNumber(v: any, unit?: string): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v && typeof v.toNumber === 'function') {
    try { return unit ? v.toNumber(unit) : v.toNumber(); } catch { return NaN; }
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/** Format a number with significant figures, avoiding exponent noise for normal magnitudes. */
export function fmtNum(n: number, sig = 3): string {
  if (!Number.isFinite(n)) return String(n);
  if (n === 0) return '0';
  const a = Math.abs(n);
  if (a >= 1e6 || a < 1e-4) return n.toExponential(Math.max(0, sig - 1)).replace('e+', 'e');
  const digits = Math.max(0, sig - 1 - Math.floor(Math.log10(a)));
  return Number(n.toFixed(Math.min(12, digits))).toString();
}

/** Format any calc value for display. */
export function formatValue(v: any, sig = 3, unit?: string): string {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'OK' : 'NOT OK';
  if (typeof v === 'number') return fmtNum(v, sig);
  if (typeof v === 'string') return v;
  if (v && v.type === 'Unit' || (v && typeof v.toNumber === 'function' && v.units)) {
    try {
      const u = unit ? v.to(unit) : v;
      const num = u.toNumber(u.formatUnits());
      return `${fmtNum(num, sig)} ${prettyUnit(u.formatUnits())}`.trim();
    } catch {
      return String(v);
    }
  }
  try { return math.format(v, { precision: sig }); } catch { return String(v); }
}

const SUP: Record<string, string> = { '-': '⁻', '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '.': '·' };

export function prettyUnit(u: string): string {
  return u
    .trim()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*\*\s*/g, '·')
    .replace(/\s+/g, '·')
    .replace(/\^\((-?\d+(?:\.\d+)?)\)|\^(-?\d+(?:\.\d+)?)/g, (_, a: string, b: string) => [...(a ?? b)].map((c) => SUP[c] ?? c).join(''))
    .replace(/degC/g, '°C')
    .replace(/degF/g, '°F')
    .replace(/degR/g, '°R')
    .replace(/\bdeg\b/g, '°')
    .replace(/ohm/g, 'Ω')
    .replace(/\bu(?=[a-zA-Z])/g, 'µ');
}

/** All named quantities on a page, in order (one evaluation, shared with the calc blocks). */
export function pageQuantities(page: Page): QuantityInfo[] {
  return evaluatePage(page).quantities;
}

/** Number of calculation inputs without a source. Counted on calculation sheets (page.kind 'calc'). */
export function countUnsourced(page: Page): number {
  return pageCountUnsourced(page);
}
