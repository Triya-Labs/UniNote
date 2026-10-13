// Turns a Plot block's settings into numeric series (from a table / data log on the page, or functions of x).
import type { Block, Page, PlotData, PlotSeries, TableData, TableColumn } from '../../types';
import { math, normaliseUnits, prettyUnit, toNumber } from '../../calc/api';
import { evalTable, isNumericCol, headerLabel } from './model';
import type { Decimal } from './csv';
import { clockLabel } from './scale';

export interface Pt { x: number; y: number; i: number }
export interface Series {
  key: string;
  label: string;
  unit: string;
  color: string; // css colour expression
  slot: number; // palette slot 0..5 (marker shape)
  pts: Pt[]; // NaN y = gap
  fn?: (x: number) => number;
}
export interface PlotModel {
  series: Series[];
  xKind: 'number' | 'elapsed' | 'clock' | 'date' | 'index';
  xLabel: string;
  yLabel: string;
  xName: string;
  xUnit: string;
  /** Formatted x for tooltips. */
  fmtX: (x: number) => string;
  error?: string;
  hidden?: number; // points dropped on log axes
  table?: Block<TableData>;
  rowsX?: string[]; // raw x text per row
}

export const PALETTE = 6;
export const seriesColor = (c: string | undefined, i: number) => {
  if (c && /^plot-\d$/.test(c)) return `var(--${c})`;
  if (c && (/^#|^rgb|^hsl|^var\(/.test(c))) return c;
  return `var(--plot-${(i % PALETTE) + 1})`;
};

export const plottableTables = (page: Page) => page.blocks.filter((b) => b.type === 'table' || b.type === 'datalog') as Block<TableData>[];
export const tableLabel = (b: Block<TableData>, i: number) => b.data.title || b.data.name || `${b.type === 'datalog' ? 'Data log' : 'Table'} ${i + 1}`;

export function splitFns(fn: string | undefined): string[] {
  return (fn ?? '').split(/\n|;/).map((s) => s.trim()).filter(Boolean);
}

export function compileFn(src: string): ((x: number) => number) | string {
  try {
    const expr = src.replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/, '');
    const c = math.compile(normaliseUnits(expr));
    const f = (x: number) => { try { return toNumber(c.evaluate({ x })); } catch { return NaN; } };
    // probe: a compile that never yields a number is an error worth showing
    const probe = [0.5, 1, 2, 1.7].map(f);
    if (probe.every((v) => !Number.isFinite(v))) {
      try { c.evaluate({ x: 1 }); } catch (e: any) { return String(e?.message ?? e).replace(/Undefined symbol (\w+)/, 'Unknown name “$1” — use x as the variable'); }
    }
    return f;
  } catch (e: any) {
    return String(e?.message ?? e);
  }
}

/** Adaptive sampling of f over [a, b] (in log space when xLog). Inserts NaN breaks at discontinuities. */
export function sample(f: (x: number) => number, a: number, b: number, xLog = false): Pt[] {
  const N = 160;
  const toX = (t: number) => (xLog ? Math.pow(10, t) : t);
  const ta = xLog ? Math.log10(a) : a, tb = xLog ? Math.log10(b) : b;
  const base: { t: number; y: number }[] = [];
  for (let i = 0; i <= N; i++) { const t = ta + ((tb - ta) * i) / N; base.push({ t, y: f(toX(t)) }); }
  const fin = base.map((p) => p.y).filter(Number.isFinite).sort((p, q) => p - q);
  const lo = fin[Math.floor(fin.length * 0.05)] ?? 0, hi = fin[Math.ceil(fin.length * 0.95) - 1] ?? 1;
  const yr = Math.max(1e-12, hi - lo || Math.abs(hi) || 1);
  const tol = yr * 0.0015;
  const out: { t: number; y: number }[] = [base[0]];
  let budget = 2400;
  const refine = (p0: { t: number; y: number }, p1: { t: number; y: number }, depth: number) => {
    const tm = (p0.t + p1.t) / 2;
    const pm = { t: tm, y: f(toX(tm)) };
    const lin = (p0.y + p1.y) / 2;
    const bad = !Number.isFinite(p0.y) !== !Number.isFinite(p1.y) || (Number.isFinite(pm.y) && Number.isFinite(lin) && Math.abs(pm.y - lin) > tol);
    if (bad && depth < 8 && budget-- > 0) {
      refine(p0, pm, depth + 1);
      refine(pm, p1, depth + 1);
      return;
    }
    // jump that refinement could not resolve → discontinuity
    if (depth >= 8 && Number.isFinite(p0.y) && Number.isFinite(p1.y) && Math.abs(p1.y - p0.y) > yr * 0.5) out.push({ t: tm, y: NaN });
    out.push(p1);
  };
  for (let i = 1; i < base.length; i++) refine(base[i - 1], base[i], 0);
  return out.map((p, i) => ({ x: toX(p.t), y: p.y, i }));
}

export function buildPlot(d: PlotData, page: Page, decimal: Decimal = '.'): PlotModel {
  const tables = d.mode === 'function' ? [] : plottableTables(page);
  return buildPlotFrom(d, tables.find((b) => b.id === d.tableBlockId), tables.length > 0, decimal);
}

/** buildPlot with its inputs spelled out, so a component can memoise on the plot data and the one table block it reads
 *  (not on the whole page, which changes on every keystroke). */
export function buildPlotFrom(d: PlotData, tb: Block<TableData> | undefined, hasTables: boolean, decimal: Decimal = '.'): PlotModel {
  const empty = (error: string): PlotModel => ({ series: [], xKind: 'number', xLabel: d.xLabel ?? 'x', yLabel: d.yLabel ?? 'y', xName: 'x', xUnit: '', fmtX: (x) => String(x), error });
  if (d.mode === 'function') {
    const fns = splitFns(d.fn);
    if (!fns.length) return empty('Type a function of x, e.g. sin(x)*x');
    let [a, b] = d.domain ?? [0, 10];
    if (!(Number.isFinite(a) && Number.isFinite(b)) || a === b) return empty('Set a domain, e.g. 0 to 10');
    if (a > b) [a, b] = [b, a];
    if (d.xLog && a <= 0) a = b > 1 ? Math.min(1e-3, b / 1e4) : b / 1e4;
    const series: Series[] = [];
    let error: string | undefined;
    fns.forEach((src, i) => {
      const f = compileFn(src);
      if (typeof f === 'string') { error = `${src}: ${f}`; return; }
      series.push({ key: 'f' + i, label: src, unit: '', color: seriesColor(d.series[i]?.color, i), slot: i % PALETTE, pts: sample(f, a, b, d.xLog), fn: f });
    });
    return {
      series, xKind: 'number', xName: 'x', xUnit: '',
      xLabel: d.xLabel || 'x', yLabel: d.yLabel || (fns.length === 1 ? 'f(x)' : 'y'),
      fmtX: (x) => fmtG(x, decimal), error
    };
  }

  if (!tb) return empty(hasTables ? 'Choose a table or data log to plot' : 'Add a table or data log on this page to plot it');
  const td = tb.data;
  const ev = evalTable(td, '.', 6);
  const xi = Math.max(0, td.columns.findIndex((c) => c.id === d.x));
  const xc: TableColumn | undefined = td.columns[xi];
  if (!xc) return empty('The table has no columns');
  const ys = (d.series.length ? d.series : defaultSeries(td).map((y): PlotSeries => ({ y })))
    .map((s, k) => ({ s, k, ci: td.columns.findIndex((c) => c.id === s.y) }))
    .filter((o) => o.ci >= 0);

  let xKind: PlotModel['xKind'] = 'number';
  const n = td.rows.length;
  const xs: number[] = new Array(n).fill(NaN);
  if (xc.type === 'time') {
    xKind = d.timeAxis === 'clock' ? 'clock' : 'elapsed';
    let first = NaN, prev = NaN, wrap = 0;
    for (let r = 0; r < n; r++) {
      const s = ev.rows[r][xi].num;
      if (!Number.isFinite(s)) continue;
      if (Number.isFinite(prev) && s < prev - 43200) wrap += 86400;
      prev = s;
      const abs = (s + wrap) / 60;
      if (!Number.isFinite(first)) first = abs;
      xs[r] = xKind === 'elapsed' ? abs - first : abs;
    }
  } else if (xc.type === 'date') {
    xKind = 'date';
    for (let r = 0; r < n; r++) xs[r] = ev.rows[r][xi].num;
  } else if (isNumericCol(xc)) {
    for (let r = 0; r < n; r++) xs[r] = ev.rows[r][xi].num;
  } else {
    xKind = 'index';
    for (let r = 0; r < n; r++) xs[r] = r + 1;
  }

  let hidden = 0;
  const series: Series[] = ys.map(({ s, k, ci }) => {
    const co = ev.cols[ci];
    const pts: Pt[] = [];
    for (let r = 0; r < n; r++) {
      const x = xs[r], y = ev.rows[r][ci].num;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue; // empty cells are skipped, the line joins across
      if ((d.xLog && x <= 0) || (d.yLog && y <= 0)) { if (Number.isFinite(y)) hidden++; continue; }
      pts.push({ x, y, i: r });
    }
    return { key: s.y, label: s.label || co.col.name, unit: co.unit, color: seriesColor(s.color, k), slot: k % PALETTE, pts };
  });

  const xco = ev.cols[xi];
  const xUnit = xKind === 'elapsed' ? 'min' : xKind === 'number' ? xco.unit : '';
  const autoX = xKind === 'elapsed' ? `${xc.name} [min]` : xKind === 'clock' ? `${xc.name} (clock)` : xKind === 'index' ? 'Row' : headerLabel(xc, xco.unit);
  const units = [...new Set(series.map((s) => s.unit))];
  const pu = (u: string) => (u ? prettyUnit(normaliseUnits(u)) : '');
  const autoY = !series.length ? 'y' : units.length === 1
    ? `${series.map((s) => s.label).join(', ')}${units[0] ? ` [${pu(units[0])}]` : ''}`
    : series.map((s) => `${s.label}${s.unit ? ` [${pu(s.unit)}]` : ''}`).join(', ');
  const rowsX = td.rows.map((r) => r.cells[xc.id] ?? '');
  const fmtX = (x: number) => {
    if (xKind === 'clock') return clockLabel(x);
    if (xKind === 'elapsed') return `${fmtG(x, decimal)} min`;
    if (xKind === 'date') { const dt = new Date(x * 864e5); return dt.toISOString().slice(0, 10); }
    if (xKind === 'index') return `Row ${x}`;
    return `${fmtG(x, decimal)}${xUnit ? ' ' + pu(xUnit) : ''}`;
  };
  return {
    series, xKind, xName: xc.name, xUnit, xLabel: d.xLabel || autoX, yLabel: d.yLabel || autoY, fmtX, hidden, table: tb, rowsX,
    error: !series.length ? 'Choose one or more columns to plot' : undefined
  };
}

/** Numeric columns other than the first, used when no series are chosen. */
export function defaultSeries(td: TableData): string[] {
  return td.columns.slice(1).filter(isNumericCol).slice(0, 3).map((c) => c.id);
}

export function fmtG(x: number, decimal: Decimal = '.', sig = 4): string {
  if (!Number.isFinite(x)) return '—';
  const a = Math.abs(x);
  let s = a !== 0 && (a >= 1e6 || a < 1e-4) ? x.toExponential(sig - 1).replace(/\.?0+e/, 'e').replace('e+', 'e') : String(+x.toPrecision(sig));
  s = s.replace('-', '−');
  return decimal === ',' ? s.replace('.', ',') : s;
}

/** CSV of the plotted data (for Markdown export). */
export function plotCSV(m: PlotModel): string {
  if (!m.series.length) return '';
  if (m.series[0].fn) {
    const xs = m.series[0].pts.filter((_, i, arr) => i % Math.max(1, Math.floor(arr.length / 40)) === 0).map((p) => p.x);
    return [['x', ...m.series.map((s) => s.label)].join(','), ...xs.map((x) => [fmtG(x), ...m.series.map((s) => fmtG(s.fn!(x)))].join(','))].join('\n');
  }
  const rows = new Map<number, { x: number; ys: Record<string, number> }>();
  m.series.forEach((s) => s.pts.forEach((p) => {
    const r = rows.get(p.i) ?? { x: p.x, ys: {} };
    r.ys[s.key] = p.y;
    rows.set(p.i, r);
  }));
  const head = [m.xKind === 'clock' || m.xKind === 'elapsed' ? m.xName : m.xLabel, ...m.series.map((s) => `${s.label}${s.unit ? ` [${prettyUnit(normaliseUnits(s.unit))}]` : ''}`)];
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [head.map(q).join(','), ...[...rows.entries()].sort((a, b) => a[0] - b[0]).map(([i, r]) => [q(m.xKind === 'clock' || m.xKind === 'elapsed' ? m.rowsX?.[i] ?? m.fmtX(r.x) : m.fmtX(r.x).replace(/ .*$/, '')), ...m.series.map((s) => (Number.isFinite(r.ys[s.key]) ? fmtG(r.ys[s.key], '.', 6) : ''))].join(','))].join('\n');
}
