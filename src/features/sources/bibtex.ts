// A small, forgiving BibTeX reader and writer for the Library (spec §10: Library ⇄ BibTeX).
import type { DocType, Source } from '../../types';
import { firstAuthorSurname, splitAuthors } from './model';

export interface BibEntry {
  type: string; // lower-case entry type: article, book, inproceedings…
  key: string;
  fields: Record<string, string>; // lower-case field names, values with braces resolved
}

const ACCENTS: Record<string, Record<string, string>> = {
  '"': { a: 'ä', o: 'ö', u: 'ü', e: 'ë', i: 'ï', A: 'Ä', O: 'Ö', U: 'Ü', y: 'ÿ' },
  "'": { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', c: 'ć', n: 'ń', s: 'ś', z: 'ź', y: 'ý', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' },
  '`': { a: 'à', e: 'è', i: 'ì', o: 'ò', u: 'ù', A: 'À', E: 'È' },
  '^': { a: 'â', e: 'ê', i: 'î', o: 'ô', u: 'û' },
  '~': { a: 'ã', n: 'ñ', o: 'õ', N: 'Ñ' },
  c: { c: 'ç', C: 'Ç', s: 'ş' },
  v: { s: 'š', c: 'č', z: 'ž', r: 'ř', e: 'ě', S: 'Š', C: 'Č', Z: 'Ž' },
  '=': { a: 'ā', e: 'ē', o: 'ō' },
  u: { a: 'ă', g: 'ğ' },
  H: { o: 'ő', u: 'ű' }
};

/** Resolve common LaTeX escapes and strip grouping braces. */
export function delatex(s: string): string {
  let t = s;
  const acc = (a: string, ch: string) => ACCENTS[a]?.[ch] ?? ch;
  t = t.replace(/\{?\\([`'^"~=])\s*\{?\\?([a-zA-Z])\}?\}?/g, (_m, a, ch) => acc(a, ch));
  t = t.replace(/\{?\\([cvuH])(?:\{\\?([a-zA-Z])\}|\s+([a-zA-Z]))\}?/g, (_m, a, c1, c2) => acc(a, c1 ?? c2));
  t = t
    .replace(/\\ss\b\{?\}?/g, 'ß').replace(/\\o\b\{?\}?/g, 'ø').replace(/\\O\b\{?\}?/g, 'Ø').replace(/\\aa\b\{?\}?/g, 'å').replace(/\\AA\b\{?\}?/g, 'Å')
    .replace(/\\ae\b\{?\}?/g, 'æ').replace(/\\l\b\{?\}?/g, 'ł').replace(/\\L\b\{?\}?/g, 'Ł')
    .replace(/\\&/g, '&').replace(/\\%/g, '%').replace(/\\\$/g, '$').replace(/\\_/g, '_').replace(/\\#/g, '#')
    .replace(/---/g, '—').replace(/--/g, '–').replace(/~/g, ' ')
    .replace(/\\(textit|textbf|emph|textrm|textsc|mathrm|url)\s*\{([^{}]*)\}/g, '$2')
    .replace(/\\[a-zA-Z]+\s*/g, '')
    .replace(/[{}]/g, '');
  return t.replace(/\s+/g, ' ').trim();
}

/** Parse every entry in a .bib text. @string macros are expanded; @comment / @preamble are skipped. */
export function parseBibtex(text: string): BibEntry[] {
  const out: BibEntry[] = [];
  const macros: Record<string, string> = {
    jan: 'January', feb: 'February', mar: 'March', apr: 'April', may: 'May', jun: 'June',
    jul: 'July', aug: 'August', sep: 'September', oct: 'October', nov: 'November', dec: 'December'
  };
  let i = 0;
  const n = text.length;
  const ws = () => { while (i < n && /\s/.test(text[i])) i++; };

  const readDelimited = (): string => {
    // At '{' or '"'. Returns raw contents (nested braces kept).
    const open = text[i];
    if (open === '{') {
      let depth = 0; const start = i + 1;
      for (; i < n; i++) {
        if (text[i] === '\\') { i++; continue; }
        if (text[i] === '{') depth++;
        else if (text[i] === '}') { depth--; if (depth === 0) { i++; return text.slice(start, i - 1); } }
      }
      return text.slice(start);
    }
    // quoted: braces may contain quotes
    let depth = 0; const start = ++i;
    for (; i < n; i++) {
      if (text[i] === '\\') { i++; continue; }
      if (text[i] === '{') depth++;
      else if (text[i] === '}') depth--;
      else if (text[i] === '"' && depth === 0) { i++; return text.slice(start, i - 1); }
    }
    return text.slice(start);
  };

  const readValue = (): string => {
    // value = part (# part)*
    const parts: string[] = [];
    for (;;) {
      ws();
      if (text[i] === '{' || text[i] === '"') parts.push(readDelimited());
      else {
        const m = /^[^\s,#})]+/.exec(text.slice(i, i + 200));
        if (!m) break;
        i += m[0].length;
        const w = m[0];
        parts.push(/^\d+$/.test(w) ? w : macros[w.toLowerCase()] ?? w);
      }
      ws();
      if (text[i] === '#') { i++; continue; }
      break;
    }
    return parts.join('');
  };

  while (i < n) {
    const at = text.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    const tm = /^([a-zA-Z]+)\s*([{(])/.exec(text.slice(i, i + 40));
    if (!tm) continue;
    const type = tm[1].toLowerCase();
    i += tm[0].length;
    const close = tm[2] === '{' ? '}' : ')';
    if (type === 'comment' || type === 'preamble') {
      // skip balanced block
      let depth = 1;
      for (; i < n && depth > 0; i++) { if (text[i] === '{' || text[i] === '(') depth++; else if (text[i] === '}' || text[i] === ')') depth--; }
      continue;
    }
    if (type === 'string') {
      ws();
      const km = /^([^\s=]+)\s*=/.exec(text.slice(i, i + 100));
      if (km) { i += km[0].length; macros[km[1].toLowerCase()] = readValue(); }
      ws(); if (text[i] === close) i++;
      continue;
    }
    ws();
    const km = /^([^,\s}]*)\s*,?/.exec(text.slice(i, i + 300));
    const key = km ? km[1] : '';
    i += km ? km[0].length : 0;
    const fields: Record<string, string> = {};
    for (;;) {
      ws();
      if (i >= n || text[i] === close) { i++; break; }
      if (text[i] === ',') { i++; continue; }
      const fm = /^([a-zA-Z][\w\-:.]*)\s*=/.exec(text.slice(i, i + 100));
      if (!fm) {
        // malformed: skip to next comma or close
        while (i < n && text[i] !== ',' && text[i] !== close) i++;
        continue;
      }
      i += fm[0].length;
      fields[fm[1].toLowerCase()] = readValue();
    }
    out.push({ type, key, fields });
  }
  return out;
}

/** "Brennen, Christopher E. and Smith, J." → "Brennen, Christopher E.; Smith, J."; "First Last" kept as written. */
function bibAuthorsToStore(a: string): string {
  return delatex(a).split(/\s+and\s+/i).map((x) => x.trim()).filter(Boolean).join('; ');
}

const TYPE_MAP: Record<string, DocType> = {
  article: 'paper', inproceedings: 'paper', conference: 'paper', incollection: 'paper', phdthesis: 'paper', mastersthesis: 'paper',
  unpublished: 'paper', book: 'book', inbook: 'book', booklet: 'book', manual: 'datasheet', techreport: 'paper', standard: 'standard',
  online: 'web', electronic: 'web', www: 'web', misc: 'other'
};

/** Map a BibTeX entry to Library fields. */
export function bibToSource(e: BibEntry): Partial<Source> & { title: string } {
  const f = (k: string) => (e.fields[k] != null ? delatex(e.fields[k]) : undefined);
  let docType: DocType = TYPE_MAP[e.type] ?? 'other';
  const title = f('title') || f('booktitle') || e.key || 'Untitled';
  if (e.type === 'techreport' && /^(iso|en|din|bs|astm|asme|api|iec|ieee|ansi)\b/i.test(f('number') ?? '')) docType = 'standard';
  if (/standard/i.test(f('type') ?? '') || /standard/i.test(f('note') ?? '')) docType = 'standard';
  const year = f('year') ?? f('date')?.slice(0, 4);
  const doi = f('doi')?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  return {
    kind: 'document',
    docType,
    title,
    authors: e.fields.author ? bibAuthorsToStore(e.fields.author) : e.fields.editor ? bibAuthorsToStore(e.fields.editor) : undefined,
    year: year || undefined,
    publisher: f('publisher') || f('institution') || f('organization') || f('school') || undefined,
    container: f('journal') || f('journaltitle') || (e.type !== 'book' ? f('booktitle') : undefined) || f('series') || undefined,
    volume: f('volume'),
    issue: f('number') && e.type !== 'techreport' && docType !== 'standard' ? f('number') : f('issue'),
    pageRange: f('pages')?.replace(/\s*-+\s*/, '–'),
    identifier: docType === 'standard' ? f('number') : f('isbn') ? `ISBN ${f('isbn')}` : undefined,
    doi: doi || undefined,
    url: f('url') || undefined,
    summary: f('abstract') || undefined,
    bibKey: e.key || undefined,
    bibtex: undefined
  };
}

// ------------------------------------------------------------------ export

function esc(v: string): string {
  return v.replace(/\\/g, '\\textbackslash{}').replace(/([&%$#_])/g, '\\$1').replace(/–/g, '--').replace(/—/g, '---');
}

/** A citation key such as "brennen1994cavitation". Pass `taken` to keep keys unique. */
export function citeKey(s: Source, taken?: Set<string>): string {
  let base = s.bibKey?.trim();
  if (!base) {
    const who = (firstAuthorSurname(s.authors) || s.identifier?.split(/[\s:]/)[0] || s.publisher?.split(/\s/)[0] || 'src')
      .normalize('NFD').replace(/[^\w]/g, '').toLowerCase();
    const word = (s.title.toLowerCase().normalize('NFD').match(/[a-z]{4,}/g) ?? []).find((w) => !['with', 'from', 'that', 'this', 'their', 'design', 'part'].includes(w)) ?? '';
    base = `${who}${s.year ?? ''}${word}`;
  }
  let k = base, n = 1;
  while (taken?.has(k)) k = base + String.fromCharCode(97 + n++ - 1);
  taken?.add(k);
  return k;
}

/** One source as a BibTeX entry. Non-document sources are written as @misc with a note. */
export function sourceToBibtex(s: Source, taken?: Set<string>): string {
  const key = citeKey(s, taken);
  const F: [string, string | undefined][] = [];
  let type = 'misc';
  const authors = splitAuthors(s.authors).join(' and ') || undefined;
  switch (s.kind === 'document' ? s.docType ?? 'other' : 'other') {
    case 'paper': type = s.container ? 'article' : 'misc'; break;
    case 'book': type = 'book'; break;
    case 'standard': type = 'techreport'; break;
    case 'datasheet': case 'drawing': type = 'manual'; break;
    default: type = 'misc';
  }
  F.push(['author', authors]);
  F.push(['title', `{${esc(s.title)}}`]);
  if (type === 'article') F.push(['journal', s.container && esc(s.container)]);
  else if (s.container) F.push(['booktitle', esc(s.container)]);
  F.push(['year', s.year]);
  F.push(['volume', s.volume]);
  if (type !== 'techreport') F.push(['number', s.issue]);
  F.push(['pages', s.pageRange?.replace(/[–—]/g, '--')]);
  if (type === 'techreport') {
    F.push(['institution', s.publisher && esc(s.publisher)]);
    F.push(['number', s.identifier && esc(s.identifier)]);
    F.push(['type', 'Standard']);
  } else {
    F.push(['publisher', s.publisher && esc(s.publisher)]);
    if (s.identifier) F.push(['note', esc(s.identifier)]);
  }
  if (s.kind === 'measurement') F.push(['note', esc([`Measurement`, s.instrument, s.measuredBy, s.measuredAt && new Date(s.measuredAt).toISOString().slice(0, 10)].filter(Boolean).join(', '))]);
  if (s.kind === 'assumption') F.push(['note', 'Assumption']);
  F.push(['doi', s.doi]);
  F.push(['url', s.url]);
  const body = F.filter(([, v]) => v).map(([k, v]) => `  ${k.padEnd(9)} = {${v}}`).join(',\n');
  return `@${type}{${key},\n${body}\n}`;
}

/** Many sources as a .bib file. */
export function toBibtexFile(list: Source[]): string {
  const taken = new Set<string>();
  const head = `% Exported from UniNote on ${new Date().toISOString().slice(0, 10)} — ${list.length} entr${list.length === 1 ? 'y' : 'ies'}\n\n`;
  return head + list.map((s) => sourceToBibtex(s, taken)).join('\n\n') + '\n';
}

/** True if the text looks like BibTeX. */
export const looksLikeBibtex = (t: string) => /@\s*[a-zA-Z]+\s*[{(]/.test(t);
