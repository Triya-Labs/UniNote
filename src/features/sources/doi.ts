// Fetching a citation by DOI — the only network use the spec allows besides sync (§9).
import type { DocType, Source } from '../../types';

/** Pull a DOI out of pasted text ("doi:10.…", "https://doi.org/10.…", bare "10.…/…"). */
export function extractDoi(text: string): string | null {
  const m = text.trim().match(/\b(10\.\d{4,9}\/[^\s"<>]+)/i);
  if (!m) return null;
  return m[1].replace(/[.,;)\]]+$/, '');
}

export class OfflineError extends Error {
  constructor() { super('You are offline. Fetching a citation by DOI needs a connection — you can type the details by hand.'); }
}

const CSL_TYPE: Record<string, DocType> = {
  'article-journal': 'paper', article: 'paper', 'paper-conference': 'paper', 'journal-article': 'paper', 'proceedings-article': 'paper',
  'posted-content': 'paper', thesis: 'paper', dissertation: 'paper', report: 'paper', chapter: 'book', 'book-chapter': 'book',
  book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book', standard: 'standard', webpage: 'web', dataset: 'other'
};

type Name = { family?: string; given?: string; literal?: string; name?: string };
const names = (list?: Name[]) =>
  (list ?? []).map((a) => (a.family ? `${a.family}${a.given ? ', ' + a.given : ''}` : a.literal ?? a.name ?? '')).filter(Boolean).join('; ') || undefined;
const first = (v: any): string | undefined => (Array.isArray(v) ? v[0] : v) || undefined;
const yearOf = (d: any): string | undefined => {
  const y = d?.['date-parts']?.[0]?.[0];
  return y ? String(y) : undefined;
};
const strip = (s?: string) => s?.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() || undefined;

/** Map CSL-JSON (doi.org) or a Crossref "message" to Library fields. */
export function cslToSource(c: any, doi: string): Partial<Source> & { title: string } {
  return {
    kind: 'document',
    docType: CSL_TYPE[c.type] ?? 'paper',
    title: strip(first(c.title)) ?? doi,
    authors: names(c.author) ?? names(c.editor),
    year: yearOf(c.issued) ?? yearOf(c['published-print']) ?? yearOf(c['published-online']) ?? yearOf(c.created),
    publisher: strip(c.publisher),
    container: strip(first(c['container-title'])),
    volume: c.volume ? String(c.volume) : undefined,
    issue: c.issue ? String(c.issue) : undefined,
    pageRange: c.page ? String(c.page).replace(/-/g, '–') : undefined,
    identifier: c.ISBN ? `ISBN ${first(c.ISBN)}` : undefined,
    doi,
    url: c.URL ?? `https://doi.org/${doi}`,
    summary: strip(c.abstract)
  };
}

async function getJson(url: string, accept: string, signal: AbortSignal): Promise<any> {
  const r = await fetch(url, { headers: { Accept: accept }, signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Look a DOI up online. Throws OfflineError when there is no connection. */
export async function fetchDoi(doiOrText: string, timeoutMs = 12000): Promise<Partial<Source> & { title: string }> {
  const doi = extractDoi(doiOrText);
  if (!doi) throw new Error('That does not look like a DOI (they start with 10.).');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OfflineError();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    try {
      // Encode each path segment: DOIs may contain '#', '?', '%' and '<>' which encodeURI leaves alone.
      const csl = await getJson(`https://doi.org/${doi.split('/').map(encodeURIComponent).join('/')}`, 'application/vnd.citationstyles.csl+json', ctl.signal);
      return cslToSource(csl, doi);
    } catch (e) {
      if (navigator.onLine === false) throw new OfflineError();
      const cr = await getJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, 'application/json', ctl.signal);
      return cslToSource(cr.message ?? cr, doi);
    }
  } catch (e: any) {
    if (e instanceof OfflineError) throw e;
    if (navigator.onLine === false) throw new OfflineError();
    if (e?.name === 'AbortError') throw new Error('The DOI lookup timed out. Try again, or type the details by hand.');
    if (e instanceof TypeError) throw new Error('Could not reach doi.org. Check the connection, or type the details by hand.');
    throw new Error(`No record found for ${doi}. Check the DOI, or type the details by hand.`);
  } finally {
    clearTimeout(t);
  }
}
