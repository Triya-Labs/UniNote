// pdf.js setup for Vite. The worker is bundled as an asset (and precached by the PWA) so the reader works offline.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { getFile, updateFile } from '../../store';
import { capRenderScale, MAX_THUMB_EDGE } from './pdfInk';

type PdfLib = typeof import('pdfjs-dist');
let libP: Promise<PdfLib> | null = null;

/** Load pdf.js lazily (it is large) and point it at the bundled worker. */
export function pdfLib(): Promise<PdfLib> {
  if (!libP) {
    libP = import('pdfjs-dist').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
      return lib;
    });
  }
  return libP;
}

/** Open a PDF from bytes. */
export async function loadPdf(data: Blob | ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  const lib = await pdfLib();
  const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data instanceof Uint8Array ? data : new Uint8Array(data);
  return lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
}

// Documents stay open while their file is shown somewhere; a tiny cache avoids reparsing. Each parsed document holds
// its bytes plus decoded fonts/images in the worker, so the cache is small and evicted documents are destroyed.
const DOC_CACHE_MAX = 3;
const docCache = new Map<string, Promise<PDFDocumentProxy>>();

/** Open a stored file (FileRec) as a PDF, cached by file id. */
export function openPdfFile(fileId: string): Promise<PDFDocumentProxy> {
  let p = docCache.get(fileId);
  if (!p) {
    p = getFile(fileId).then((rec) => {
      if (!rec) throw new Error('The file is not on this device.');
      return loadPdf(rec.blob);
    });
    p.catch(() => docCache.delete(fileId));
    docCache.set(fileId, p);
    while (docCache.size > DOC_CACHE_MAX) {
      const [oldest] = docCache.keys();
      const old = docCache.get(oldest);
      docCache.delete(oldest);
      old?.then((d) => d.destroy()).catch(() => {});
    }
  } else {
    // Refresh insertion order so the documents in use are evicted last.
    docCache.delete(fileId); docCache.set(fileId, p);
  }
  return p;
}

/** Text of each page (index 0 = page 1). */
export async function pageTexts(doc: PDFDocumentProxy, onProgress?: (n: number) => void): Promise<string[]> {
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let s = '';
    let lastX = -1, lastW = 0;
    for (const it of tc.items as any[]) {
      if (typeof it.str !== 'string' || !it.str) continue;
      // pdf.js splits a line into runs; add a space between runs unless they touch (same word) or one already has it.
      const x = Array.isArray(it.transform) ? it.transform[4] : -1;
      const touching = lastX >= 0 && x >= 0 && Math.abs(x - (lastX + lastW)) < 1.5;
      if (s && !/\s$/.test(s) && !/^\s/.test(it.str) && !touching) s += ' ';
      s += it.str + (it.hasEOL ? '\n' : '');
      lastX = x; lastW = typeof it.width === 'number' ? it.width : 0;
      if (it.hasEOL) lastX = -1;
    }
    out.push(s.replace(/[ \t]+/g, ' '));
    onProgress?.(i);
  }
  return out;
}

/** Extract text once and store it on the file for search (FileRec.text, pages separated by form feeds). */
export async function ensureFileText(fileId: string, doc?: PDFDocumentProxy): Promise<string[]> {
  const rec = await getFile(fileId);
  if (rec?.text) return rec.text.split('\f');
  const d = doc ?? (await openPdfFile(fileId));
  const texts = await pageTexts(d);
  await updateFile(fileId, { text: texts.join('\f') });
  return texts;
}

export interface PdfGuess {
  title?: string;
  authors?: string;
  year?: string;
  pages: number;
  doi?: string;
}

/** Guess citation fields from a PDF: document info, first-page DOI, else the file name. */
export async function guessPdfMeta(blob: Blob, fileName = ''): Promise<PdfGuess> {
  const fromName = fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  try {
    const doc = await loadPdf(blob);
    const meta: any = await doc.getMetadata().catch(() => null);
    const info = meta?.info ?? {};
    const xmpTitle = meta?.metadata?.get?.('dc:title');
    const xmpCreator = meta?.metadata?.get?.('dc:creator');
    let title: string | undefined = (typeof xmpTitle === 'string' && xmpTitle) || info.Title || undefined;
    if (title && (/^(untitled|microsoft word|document\d*|\s*)$/i.test(title) || /\.(docx?|tex|dvi|pdf)$/i.test(title))) title = undefined;
    let authors: string | undefined = (Array.isArray(xmpCreator) ? xmpCreator.join('; ') : xmpCreator) || info.Author || undefined;
    if (authors && /^(user|admin|unknown)$/i.test(authors.trim())) authors = undefined;
    const date: string = info.CreationDate || '';
    const ym = date.match(/D:(\d{4})/) ?? date.match(/(19|20)\d{2}/);
    let year = ym ? (ym[1].length === 4 ? ym[1] : ym[0]) : undefined;
    let doi: string | undefined;
    try {
      const p1 = await doc.getPage(1);
      const tc = await p1.getTextContent();
      const text = (tc.items as any[]).map((i) => i.str).join(' ');
      doi = text.match(/\b(10\.\d{4,9}\/[^\s"<>]+)/)?.[1]?.replace(/[.,;)\]]+$/, '');
      if (!title) {
        // The largest text on page 1 is usually the title.
        const items = (tc.items as any[]).filter((i) => i.str?.trim().length > 3);
        const maxH = Math.max(0, ...items.map((i) => Math.abs(i.transform?.[3] ?? i.height ?? 0)));
        const big = items.filter((i) => Math.abs(i.transform?.[3] ?? i.height ?? 0) >= maxH * 0.92).map((i) => i.str.trim());
        const cand = big.join(' ').replace(/\s+/g, ' ').trim();
        if (cand.length > 4 && cand.length < 220) title = cand;
      }
      // A year printed on page 1 beats the file's creation date (which is often just when it was saved).
      const now = new Date().getFullYear();
      const yr = text.match(/(?:©|\(c\)|copyright)\s*((?:19|20)\d{2})/i)?.[1]
        ?? [...text.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => m[1]).find((y) => +y >= 1900 && +y <= now);
      if (yr) year = yr;
    } catch { /* ignore */ }
    const pages = doc.numPages;
    doc.destroy();
    return { title: title?.trim() || fromName || undefined, authors: authors?.trim(), year, pages, doi };
  } catch {
    return { title: fromName || undefined, pages: 0 };
  }
}

/** Render page 1 to a small PNG data URL (thumbnails in file cards and the Library). */
const thumbCache = new Map<string, Promise<string | null>>();
export function pdfThumb(fileId: string, width = 160): Promise<string | null> {
  const key = fileId + ':' + width;
  let p = thumbCache.get(key);
  if (!p) {
    p = (async () => {
      try {
        const doc = await openPdfFile(fileId);
        const page = await doc.getPage(1);
        const v1 = page.getViewport({ scale: 1 });
        // Two device px per CSS px, capped to the thumbnail canvas budget (long edge ≤ 4096, ≤ 16 M px).
        const scale = capRenderScale((width * 2) / v1.width, 1, v1.width, v1.height, { maxEdge: MAX_THUMB_EDGE });
        const vp = page.getViewport({ scale });
        const c = document.createElement('canvas');
        c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        return c.toDataURL('image/png');
      } catch { return null; }
    })();
    thumbCache.set(key, p);
  }
  return p;
}
