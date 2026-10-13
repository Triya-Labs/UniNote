// Table model: typed columns, per-row formula evaluation with units, totals, text/CSV/Markdown export.
// Pure functions (no React) so other modules can reuse them.
import type { ID, TableColumn, TableData, ColumnType } from '../../types';
import { math, normaliseUnits, prettyUnit, fmtNum, toNumber } from '../../calc/api';
import { parseNumber, showNumber, showFloat, toDelimited, type Decimal } from './csv';
import { pad } from '../../util/dates';

export const NUMERIC: ColumnType[] = ['number', 'formula'];
export const isNumericCol = (c: TableColumn) => c.type === 'number' || c.type === 'formula';
export const isEditableCol = (c: TableColumn) => c.type !== 'formula';

/** Column name → calc identifier ("Flow rate" → Flow_rate, "2nd" → _2nd). */
export function ident(name: string): string {
  let s = String(name ?? '').trim().replace(/[^\p{L}\p{N}_]+/gu, '_').replace(/^_+|_+$/g, '');
  if (!s) s = 'col';
  if (/^\d/.test(s)) s = '_' + s;
  return s;
}

/** "Flow [L/s]" */
export function headerLabel(c: TableColumn, unit = c.unit): string {
  return unit ? `${c.name} [${prettyUnit(normaliseUnits(unit))}]` : c.name;
}

/** "Flow [L/s]" / "Flow (L/s)" / "Flow, L/s" → name + unit. Only accepts the unit if mathjs knows it. */
export function parseHeader(h: string): { name: string; unit?: string } {
  const t = h.trim();
  const m = /^(.*?)\s*(?:\[([^\]]+)\]|\(([^)]+)\)|,\s*([^,]+))\s*$/.exec(t);
  if (m && m[1]) {
    const unit = (m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (unit && validUnit(unit)) return { name: m[1].trim(), unit };
  }
  return { name: t };
}

export function validUnit(u: string): boolean {
  if (!u.trim()) return true;
  try { math.unit(1, normaliseUnits(u)); return true; } catch { return false; }
}

// ------------------------------------------------------------------ time & date

/** "HH:MM" or "HH:MM:SS" → seconds of day. NaN otherwise. */
export function timeSeconds(s: string): number {
  const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*$/.exec(s ?? '');
  if (!m) return NaN;
  const h = +m[1], mi = +m[2], se = m[3] ? +m[3] : 0;
  if (h > 23 || mi > 59 || se > 59) return NaN;
  return h * 3600 + mi * 60 + se + (m[4] ? Number('0.' + m[4]) : 0);
}

export const nowHMS = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Normalise typed time: "9:5" → "09:05", "0905" → "09:05", "now"/"n" → current time. */
export function normTime(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  if (/^(n|now)$/i.test(t)) return nowHMS();
  let m = /^(\d{1,2})[:.h](\d{1,2})(?::(\d{1,2}))?$/.exec(t);
  if (!m) {
    const d = /^(\d{3,6})$/.exec(t);
    if (d) {
      const s = d[1].padStart(d[1].length > 4 ? 6 : 4, '0');
      m = [s, s.slice(0, 2), s.slice(2, 4), s.length === 6 ? s.slice(4, 6) : undefined] as any;
    }
  }
  if (!m) return t;
  const h = +m[1], mi = +m[2], se = m[3] != null ? +m[3] : null;
  if (h > 23 || mi > 59 || (se != null && se > 59)) return t;
  return `${pad(h)}:${pad(mi)}${se != null ? ':' + pad(se) : ''}`;
}

/** Normalise typed dates to ISO yyyy-mm-dd: "today"/"t", "2026-1-5", "20260105". Anything else stays as typed. */
export function normDate(raw: string): string {
  const t = raw.trim();
  if (!t) return '';
  const d = new Date();
  if (/^(t|today)$/i.test(t)) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  return t;
}

export const isIsoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
export const dateDays = (s: string) => (isIsoDate(s) ? Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5 : NaN);

// ------------------------------------------------------------------ evaluation

export interface CellOut {
  raw: string;
  /** Numeric value in the column's unit (number, formula, time → seconds, date → days). NaN if none. */
  num: number;
  /** Display text in the user's decimal convention. */
  text: string;
  error?: string;
  invalid?: boolean; // raw text does not fit the column type
}

export interface ColOut {
  col: TableColumn;
  ident: string;
  /** Effective unit: the column's unit, or for formulas without one, the unit of the results. */
  unit: string;
  error?: string; // formula compile error
}

export interface TableEval {
  cols: ColOut[];
  rows: CellOut[][]; // [row][col]
}

const evalCache = new WeakMap<TableData, Map<string, TableEval>>();

/** Evaluate every cell of a table (formula columns per row with the row's other columns as scope).
 *  Cached on (data object, decimal, sig): the data object only changes when the table itself is edited, so edits
 *  elsewhere on the page never recompute it. */
export function evalTable(data: TableData, decimal: Decimal = '.', sig = 4): TableEval {
  const key = decimal + '|' + sig;
  let m = evalCache.get(data);
  const hit = m?.get(key);
  if (hit) return hit;
  const res = computeTable(data, decimal, sig);
  if (!m) evalCache.set(data, (m = new Map()));
  m.set(key, res);
  return res;
}

function computeTable(data: TableData, decimal: Decimal, sig: number): TableEval {
  const cols: ColOut[] = data.columns.map((c) => ({ col: c, ident: ident(c.name), unit: c.unit?.trim() ?? '' }));
  const compiled = cols.map((co) => {
    if (co.col.type !== 'formula') return null;
    const f = (co.col.formula ?? '').trim();
    if (!f) { co.error = 'No formula'; return null; }
    try { return math.compile(normaliseUnits(f)); } catch (e: any) { co.error = String(e?.message ?? e); return null; }
  });
  const rawVals: any[][] = [];
  const rows: CellOut[][] = data.rows.map((r, ri) => {
    const scope: Record<string, any> = {};
    const out: CellOut[] = [];
    rawVals[ri] = [];
    cols.forEach((co, ci) => {
      const c = co.col;
      const raw = r.cells[c.id] ?? '';
      let cell: CellOut = { raw, num: NaN, text: raw };
      if (c.type === 'number') {
        if (raw.trim()) {
          const n = Number(raw);
          if (raw.trim() !== '' && Number.isFinite(n) && parseNumber(raw, '.') != null) {
            cell = { raw, num: n, text: showNumber(raw, decimal) };
            let v: any = n;
            if (co.unit) { try { v = math.unit(n, normaliseUnits(co.unit)); } catch { v = n; } }
            scope[co.ident] = v;
          } else cell.invalid = true;
        }
      } else if (c.type === 'time') {
        const s = timeSeconds(raw);
        cell.num = s;
        if (raw && !Number.isFinite(s)) cell.invalid = true;
        if (Number.isFinite(s)) scope[co.ident] = math.unit(s, 's');
      } else if (c.type === 'date') {
        cell.num = dateDays(raw);
        if (raw) scope[co.ident] = raw;
      } else if (c.type === 'formula') {
        const fn = compiled[ci];
        if (fn) {
          try {
            const v = fn.evaluate({ ...scope });
            rawVals[ri][ci] = v;
            scope[co.ident] = v;
          } catch (e: any) {
            cell.error = cleanErr(String(e?.message ?? e));
          }
        } else cell.error = co.error;
      } else {
        if (raw) scope[co.ident] = raw;
      }
      out.push(cell);
    });
    return out;
  });

  // Formula columns: settle on one display unit, then numbers in that unit.
  cols.forEach((co, ci) => {
    if (co.col.type !== 'formula') return;
    let unit = co.unit;
    if (!unit) {
      for (const r of rawVals) {
        const v = r?.[ci];
        if (v && typeof v === 'object' && typeof v.formatUnits === 'function') { unit = v.formatUnits(); break; }
      }
      co.unit = unit;
    }
    rows.forEach((row, ri) => {
      const cell = row[ci];
      if (cell.error) { cell.text = ''; return; }
      const v = rawVals[ri]?.[ci];
      if (v === undefined) return;
      let n: number;
      if (typeof v === 'number' || typeof v === 'boolean') {
        n = toNumber(v); // a plain number is taken as already in the column's unit
      } else if (v && typeof v.toNumber === 'function') {
        n = unit ? toNumber(v, normaliseUnits(unit)) : toNumber(v);
        if (!Number.isFinite(n)) cell.error = `Unit ${prettyUnit(v.formatUnits?.() ?? '?')} does not convert to ${prettyUnit(unit)}`;
      } else if (typeof v === 'string') {
        cell.text = v; return;
      } else n = NaN;
      if (cell.error) { cell.text = ''; return; }
      cell.num = n;
      cell.text = Number.isFinite(n) ? showFloat(fmtNum(n, sig), decimal) : '';
    });
  });

  return { cols, rows };
}

function cleanErr(s: string) {
  const m = /Undefined symbol (\w+)/.exec(s);
  if (m) return `Unknown column “${m[1]}”`;
  if (/Units do not match|Cannot (add|subtract)/i.test(s)) return 'Units do not match';
  return s.replace(/\s*\(char \d+\)/, '');
}

// ------------------------------------------------------------------ totals

export type TotalFn = 'sum' | 'avg' | 'min' | 'max' | 'none';

export function defaultTotal(c: TableColumn, unit: string): TotalFn {
  if (!isNumericCol(c)) return 'none';
  return /deg|°|K\b/.test(unit) ? 'avg' : 'sum';
}

export function columnTotal(ev: TableEval, ci: number, fn: TotalFn): number {
  const vals = ev.rows.map((r) => r[ci].num).filter(Number.isFinite);
  if (!vals.length || fn === 'none') return NaN;
  switch (fn) {
    case 'sum': return vals.reduce((a, b) => a + b, 0);
    case 'avg': return vals.reduce((a, b) => a + b, 0) / vals.length;
    case 'min': return Math.min(...vals);
    case 'max': return Math.max(...vals);
  }
}

// ------------------------------------------------------------------ export

/** All cells as display/export text: header row + body rows. Numbers in the given decimal convention. */
export function tableMatrix(data: TableData, decimal: Decimal = '.', withUnits = true): string[][] {
  const ev = evalTable(data, decimal, 6);
  const head = ev.cols.map((co) => (withUnits ? headerLabel(co.col, co.unit) : co.col.name));
  const body = ev.rows.map((r) => r.map((c, ci) => (ev.cols[ci].col.type === 'formula' ? (c.error ? '' : c.text) : ev.cols[ci].col.type === 'number' && !c.invalid ? showNumber(c.raw, decimal) : c.raw)));
  return [head, ...body];
}

/** CSV for download: ',' + '.' or, with decimal comma, ';' + ','. */
export function tableToCSV(data: TableData, decimal: Decimal = '.'): string {
  return toDelimited(tableMatrix(data, decimal), decimal === ',' ? ';' : ',');
}

export function tableToTSV(data: TableData, decimal: Decimal = '.'): string {
  return toDelimited(tableMatrix(data, decimal), '\t');
}

export function tableToText(data: TableData): string {
  const m = tableMatrix(data, '.');
  return [data.title ?? '', data.name ?? '', ...m.map((r) => r.join(' '))].filter(Boolean).join('\n');
}

export function tableToMarkdown(data: TableData): string {
  const ev = evalTable(data, '.', 6);
  const m = tableMatrix(data, '.');
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const [head, ...body] = m;
  const align = ev.cols.map((co) => (isNumericCol(co.col) || co.col.type === 'time' ? '---:' : '---'));
  const lines = [
    `| ${head.map(esc).join(' | ')} |`,
    `| ${align.join(' | ')} |`,
    ...body.map((r) => `| ${r.map(esc).join(' | ')} |`)
  ];
  if (data.totals) {
    lines.push(`| ${ev.cols.map((co, ci) => {
      const fn = co.col.total ?? defaultTotal(co.col, co.unit);
      const t = columnTotal(ev, ci, fn);
      return Number.isFinite(t) ? `**${fn} ${fmtNum(t, 4)}**` : ci === 0 ? '**Total**' : '';
    }).join(' | ')} |`);
  }
  const title = data.title ? `**${data.title}**${data.name ? ` (\`${data.name}\`)` : ''}\n\n` : '';
  return title + lines.join('\n');
}

/** Infer a column type from sample values. */
export function inferType(values: string[], decimal: Decimal): ColumnType {
  const v = values.map((s) => s.trim()).filter(Boolean);
  if (!v.length) return 'text';
  if (v.every((s) => parseNumber(s, decimal) != null)) return 'number';
  if (v.every((s) => Number.isFinite(timeSeconds(s)))) return 'time';
  if (v.every((s) => isIsoDate(normDate(s)))) return 'date';
  return 'text';
}

export const colWidth = (c: TableColumn) => c.width ?? (c.type === 'text' ? 150 : c.type === 'formula' ? 130 : c.type === 'date' ? 120 : c.type === 'choice' ? 130 : 110);

export type { ID };
