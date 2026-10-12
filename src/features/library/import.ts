// Adding things to the Library: PDFs, DOIs and BibTeX.
import type { DocType, ID, Source } from '../../types';
import { useStore, addSource, putFile, toast } from '../../store';
import { guessPdfMeta, ensureFileText } from '../pdf/pdfjs';
import { fetchDoi, extractDoi, OfflineError } from '../sources/doi';
import { bibToSource, parseBibtex } from '../sources/bibtex';

const STD_RE = /^(ISO|EN|IEC|DIN|BS|ASTM|ASME|API|ANSI|IEEE|NFPA|AS|CSA|JIS|GB)[\s/-]/i;

const vaultSources = (): Source[] => {
  const s = useStore.getState();
  return Object.values(s.sources).filter((x) => x.vaultId === s.vaultId);
};

/** Is a source with this DOI (or title + year) already in the Library? */
export function findDuplicate(f: Partial<Source>): Source | undefined {
  const list = vaultSources();
  if (f.doi) {
    const d = f.doi.toLowerCase();
    const hit = list.find((s) => s.doi?.toLowerCase() === d);
    if (hit) return hit;
  }
  if (f.title) {
    const t = f.title.trim().toLowerCase();
    return list.find((s) => s.title.trim().toLowerCase() === t && (s.year ?? '') === (f.year ?? '') && s.kind === (f.kind ?? 'document'));
  }
  return undefined;
}

/** Add PDF files: each becomes an entry with the file attached and a guessed title. Returns new ids. */
export async function addPdfFiles(files: File[]): Promise<ID[]> {
  const ids: ID[] = [];
  for (const f of files) {
    const fileId = await putFile(f, f.name);
    const g = await guessPdfMeta(f, f.name);
    const title = g.title || f.name.replace(/\.pdf$/i, '');
    const docType: DocType = STD_RE.test(title) ? 'standard' : 'paper';
    ids.push(addSource({
      kind: 'document', docType, title, authors: g.authors, year: g.year, doi: g.doi, fileId,
      identifier: docType === 'standard' ? title.match(/^[A-Z]{2,5}[\s/-][\w.\-: /]+?(?=\s[—–-]\s|$)/)?.[0]?.trim() : undefined
    }));
    // Make the PDF searchable right away (in the background), not only after it is first opened in the reader.
    setTimeout(() => ensureFileText(fileId).catch(() => {}), 800);
  }
  return ids;
}

export type ImportResult =
  | { ok: true; ids: ID[]; dupes: ID[]; message: string }
  | { ok: false; offline?: boolean; doi?: string; message: string };

/** Look up a DOI and add it (or point at the existing entry). */
export async function importDoi(text: string): Promise<ImportResult> {
  const doi = extractDoi(text);
  if (!doi) return { ok: false, message: 'That does not look like a DOI. DOIs start with “10.” — e.g. 10.1017/CBO9781107338760.' };
  const dup = findDuplicate({ doi });
  if (dup) return { ok: true, ids: [], dupes: [dup.id], message: 'Already in the Library.' };
  try {
    const f = await fetchDoi(doi);
    const dup2 = findDuplicate(f);
    if (dup2) return { ok: true, ids: [], dupes: [dup2.id], message: 'Already in the Library.' };
    const id = addSource(f);
    return { ok: true, ids: [id], dupes: [], message: `Added “${f.title}”.` };
  } catch (e: any) {
    if (e instanceof OfflineError) return { ok: false, offline: true, doi, message: e.message };
    return { ok: false, doi, message: e?.message ?? String(e) };
  }
}

/** Parse BibTeX and add every new entry. */
export function importBibtex(text: string): ImportResult {
  const entries = parseBibtex(text);
  if (!entries.length) return { ok: false, message: 'No BibTeX entries found. An entry looks like @article{key, title = {…}, …}.' };
  const ids: ID[] = [], dupes: ID[] = [];
  for (const e of entries) {
    const f = bibToSource(e);
    const dup = findDuplicate(f);
    if (dup) { dupes.push(dup.id); continue; }
    ids.push(addSource(f));
  }
  const msg = `Imported ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}` + (dupes.length ? ` · ${dupes.length} already in the Library` : '') + '.';
  return { ok: true, ids, dupes, message: msg };
}

/** Text files dropped on the Library (.bib). */
export async function importBibFiles(files: File[]): Promise<ImportResult> {
  const texts = await Promise.all(files.map((f) => f.text()));
  return importBibtex(texts.join('\n\n'));
}

export function reportImport(r: ImportResult) {
  toast(r.message, { tone: r.ok ? 'ok' : 'warn' });
}
