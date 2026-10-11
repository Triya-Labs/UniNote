// Delimited text (CSV / TSV / Excel clipboard) parsing and number handling.
// Decimal comma vs point follows the user's setting and is never guessed:
//   decimal '.' → ',' is only a thousands separator (1,234.5) or a field delimiter.
//   decimal ',' → ',' is the decimal mark; fields are separated by ';' or tab.
// A file that is itself comma-delimited cannot carry comma decimals, so its numbers are read with '.'.

export type Decimal = '.' | ',';

/** Parse delimited text with RFC-4180 quoting. Trailing empty line is dropped. */
export function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') { f += '"'; i++; } else q = false;
      } else f += ch;
      continue;
    }
    if (ch === '"' && f === '') { q = true; continue; }
    if (ch === delim) { row.push(f); f = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(f); rows.push(row); row = []; f = ''; continue; }
    f += ch;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  // Excel appends a trailing newline; drop fully empty trailing rows.
  while (rows.length && rows[rows.length - 1].every((c) => c === '')) rows.pop();
  return rows;
}

function countOutsideQuotes(line: string, ch: string) {
  let n = 0, q = false;
  for (const c of line) {
    if (c === '"') q = !q;
    else if (!q && c === ch) n++;
  }
  return n;
}

/** Choose the field delimiter for a block of text. */
export function detectDelimiter(text: string, decimal: Decimal): string {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '').slice(0, 20);
  if (!lines.length) return '\t';
  if (lines.some((l) => l.includes('\t'))) return '\t';
  const consistent = (ch: string) => {
    const counts = lines.map((l) => countOutsideQuotes(l, ch));
    return counts[0] > 0 && counts.every((c) => c === counts[0]);
  };
  const any = (ch: string) => lines.some((l) => countOutsideQuotes(l, ch) > 0);
  if (consistent(';') || (any(';') && !any(','))) return ';';
  if (decimal === '.') return any(',') ? ',' : '\t';
  // Decimal comma: a comma is a field delimiter only when it is clearly a table (several lines, same count, no ';').
  if (lines.length > 1 && consistent(',') && !any(';')) {
    // …and not when every field looks like a decimal-comma number pair, e.g. "1,5" on each line.
    const looksDecimal = lines.every((l) => /^\s*-?\d+,\d+\s*$/.test(l));
    if (!looksDecimal) return ',';
  }
  return any(';') ? ';' : '\t';
}

/** The decimal mark to read numbers with for a given delimiter. */
export const decimalFor = (delim: string, decimal: Decimal): Decimal => (delim === ',' ? '.' : decimal);

/**
 * Parse a user-typed or pasted number into canonical form ("1234.5", "-2e-3").
 * Returns null if the text is not a plain number in the given decimal convention.
 */
export function parseNumber(raw: string, decimal: Decimal): string | null {
  let t = String(raw ?? '').trim().replace(/[   ]/g, ' ');
  if (!t) return null;
  t = t.replace(/^\+/, '').replace(/^[−–]/, '-');
  // thin / normal space grouping: "1 234 567,8"
  if (/^-?\d{1,3}( \d{3})+([.,]\d+)?$/.test(t)) t = t.replace(/ /g, '');
  if (decimal === '.') {
    if (/^-?\d{1,3}(,\d{3})+(\.\d*)?(e[-+]?\d+)?$/i.test(t)) t = t.replace(/,/g, '');
    if (t.includes(',')) return null;
  } else {
    if (/^-?\d{1,3}(\.\d{3})+(,\d*)?(e[-+]?\d+)?$/i.test(t)) t = t.replace(/\./g, '');
    else if (t.includes('.')) return null; // a point is never a decimal mark here
    t = t.replace(',', '.');
    if (t.includes(',')) return null;
  }
  if (!/^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  // keep the digits as written (no float noise), just normalised
  return t.replace(/^(-?)\./, '$10.').replace(/\.$/, '').replace(/E/, 'e');
}

/** Canonical number string → display in the user's decimal convention. */
export function showNumber(canon: string, decimal: Decimal): string {
  return decimal === ',' ? canon.replace('.', ',') : canon;
}

/** Number → display string (for computed values). */
export function showFloat(s: string, decimal: Decimal): string {
  return decimal === ',' ? s.replace(/(\d)\.(\d)/g, '$1,$2') : s;
}

const csvQuote = (s: string, delim: string) =>
  /["\r\n]/.test(s) || s.includes(delim) || /^\s|\s$/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;

export function toDelimited(rows: string[][], delim: string): string {
  return rows.map((r) => r.map((c) => csvQuote(c ?? '', delim)).join(delim)).join('\r\n');
}
