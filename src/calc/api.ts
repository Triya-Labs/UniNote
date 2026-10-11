// Public calc API used outside the calc module.
// The calc module owns this file and may extend it, but MUST keep these signatures stable:
// other modules (tables, plots, property cards, search, sketch dimensions) depend on them.
import { create, all, type MathJsInstance } from 'mathjs';
import type { ID, Page } from '../types';

export const math: MathJsInstance = create(all, { number: 'number', precision: 14 });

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
    .replace(/·/g, '*');
}

function dimSig(u: any): string {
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

export function prettyUnit(u: string): string {
  return u.replace(/\s+/g, '').replace(/\^2/g, '²').replace(/\^3/g, '³').replace(/\*/g, '·').replace(/degC/g, '°C').replace(/degF/g, '°F').replace(/\bdeg\b/g, '°').replace(/ohm/g, 'Ω').replace(/\bu(?=[a-zA-Z])/g, 'µ');
}

/** All named quantities on a page, in order. (Calc module implements fully.) */
export function pageQuantities(_page: Page): QuantityInfo[] {
  return [];
}

/** Number of calculation inputs without a source. (Calc module implements fully.) */
export function countUnsourced(_page: Page): number {
  return 0;
}
