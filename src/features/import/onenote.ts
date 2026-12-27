// OneNote for Windows exports a page or a section as "Single File Web Page" (.mht) or as Word (.docx). Both run all
// pages together; a page begins with its title, then a line with the date and a line with the time.
import { docxToHtml } from '../export/docx';
import { htmlToMarkdown } from '../export/htmlmd';
import { parseMarkdown } from '../export/markdown';
import { addNotes, type Note } from './notes';

// ------------------------------------------------------------------ .mht (MIME)

const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

function decodeBody(body: string, encoding: string): Uint8Array<ArrayBuffer> {
  if (encoding === 'base64') return toBytes(atob(body.replace(/[^A-Za-z0-9+/=]/g, '')));
  if (encoding === 'quoted-printable') return toBytes(body.replace(/=[ \t]*\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))));
  return toBytes(body);
}

export interface Part { type: string; charset: string; location: string; bytes: Uint8Array<ArrayBuffer> }

export function parseMht(data: Uint8Array): Part[] {
  const text = latin1(data);
  const split = (s: string): [Map<string, string>, string] => {
    const at = /\r?\n\r?\n/.exec(s);
    const head = (at ? s.slice(0, at.index) : s).replace(/\r?\n[ \t]+/g, ' ');
    const h = new Map(head.split(/\r?\n/).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()] as [string, string]; }));
    return [h, at ? s.slice(at.index + at[0].length) : ''];
  };
  const walk = (s: string): Part[] => {
    const [h, body] = split(s);
    const ct = h.get('content-type') ?? 'text/plain';
    const boundary = /boundary="?([^";]+)"?/i.exec(ct)?.[1];
    if (/^multipart\//i.test(ct) && boundary) {
      return ('\n' + body).split(new RegExp(`\\r?\\n--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)).slice(1).filter((p) => !p.startsWith('--')).flatMap((p) => walk(p.replace(/^[ \t]*\r?\n/, '')));
    }
    return [{ type: ct.split(';')[0].trim().toLowerCase(), charset: /charset="?([\w-]+)/i.exec(ct)?.[1] ?? 'utf-8', location: h.get('content-location') ?? h.get('content-id')?.replace(/^<|>$/g, '') ?? '', bytes: decodeBody(body, (h.get('content-transfer-encoding') ?? '').toLowerCase()) }];
  };
  return walk(text);
}

// ------------------------------------------------------------------ pages

const BLOCK = 'p,div,ul,ol,table,h1,h2,h3,h4,h5,h6,pre,blockquote';
const line = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
/** "Sunday, December 27, 2026", "27. Dezember 2026", "2026-12-27" … */
const isDate = (s: string) => s.length > 5 && s.length < 50 && /\b(19|20)\d\d\b|[०-९]{4}|\d{4}年/.test(s) && /\d.*\D.*\d/.test(s) && !/[.!?]\s*$/.test(s.replace(/\d\.$/, ''));
/** "12:56 PM", "14.30", "14:30 Uhr" */
const isTime = (s: string) => /^\D{0,8}\d{1,2}[:.]\d{2}(\s*\S{1,6})?$/.test(s);

/** The document as a flat run of blocks, whatever boxes OneNote put around them. */
function flatten(root: Element): Element[] {
  return Array.from(root.children).flatMap((el) => (/^(DIV|SECTION|BODY)$/.test(el.tagName) && el.querySelector(BLOCK) ? flatten(el) : [el]));
}

export interface RawPage { title: string; date?: number; nodes: Element[] }

/** Cut a run of pages where a title is followed by a date and a time. */
export function splitPages(root: Element, fallback: string): RawPage[] {
  const all = flatten(root).filter((el) => line(el) || el.querySelector('img') || el.tagName === 'IMG');
  const starts: number[] = [];
  for (let i = 0; i + 1 < all.length; i++) if (isDate(line(all[i])) && isTime(line(all[i + 1]))) starts.push(i);
  if (!starts.length) return [{ title: fallback, nodes: all }];
  const pages: RawPage[] = [];
  starts.forEach((d, k) => {
    // The title is the paragraph above the date, unless that belongs to the page before (an untitled page).
    const hasTitle = d > 0 && d - 1 >= (k ? starts[k - 1] + 2 : 0) && /^(P|H[1-6]|DIV)$/.test(all[d - 1].tagName) && line(all[d - 1]).length < 300 && !!line(all[d - 1]);
    const next = starts[k + 1];
    const end = next === undefined ? all.length : next - 1 >= d + 2 ? next - 1 : next;
    const date = Date.parse(`${line(all[d])} ${line(all[d + 1])}`);
    pages.push({ title: hasTitle ? line(all[d - 1]) : 'Untitled', date: Number.isNaN(date) ? undefined : date, nodes: all.slice(d + 2, end) });
  });
  const lead = all.slice(0, Math.max(0, starts[0] - 1));
  if (lead.length) pages.unshift({ title: fallback, nodes: lead });
  return pages;
}

function toNotes(pages: RawPage[], doc: Document, resolve: Note['resolve']): Note[] {
  return pages.map((p) => {
    const box = doc.createElement('div');
    p.nodes.forEach((n) => box.append(n.cloneNode(true)));
    const md = htmlToMarkdown(box);
    const parsed = parseMarkdown(md);
    // The first heading is content: the title is known.
    if (parsed.title) parsed.blocks = parseMarkdown(`# ${p.title}\n\n${md}`).blocks;
    return { title: p.title, parsed, createdAt: p.date, resolve, children: [] };
  });
}

export async function oneNoteNotes(file: File): Promise<Note[]> {
  const name = file.name.replace(/\.(mht|mhtml|docx)$/i, '');
  if (/\.docx$/i.test(file.name)) {
    const { html, images } = await docxToHtml(file);
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
    const map = new Map(images.map((i) => [i.name, i.blob]));
    return toNotes(splitPages(doc.body, name), doc, async (p) => map.get(p) ?? null);
  }
  const parts = parseMht(new Uint8Array(await file.arrayBuffer()));
  const main = parts.find((p) => p.type === 'text/html');
  if (!main) throw new Error('That is not a OneNote web page export (.mht)');
  let html: string;
  try { html = new TextDecoder(main.charset).decode(main.bytes); } catch { html = new TextDecoder().decode(main.bytes); }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Pictures are named by a full or a relative address; the last part is the same in both.
  const tail = (s: string) => { const t = s.split(/[\\/]/).pop()!; try { return decodeURIComponent(t); } catch { return t; } };
  const images = new Map(parts.filter((p) => p.type.startsWith('image/')).map((p) => [tail(p.location), new Blob([p.bytes], { type: p.type })]));
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? '';
    const key = tail(src.replace(/^cid:/i, ''));
    if (images.has(key)) img.setAttribute('src', 'onenote/' + encodeURIComponent(key).replace(/\(/g, '%28').replace(/\)/g, '%29'));
    // Alt text runs to paragraphs ("Machine generated alternative text: …") and would become the caption.
    img.setAttribute('alt', (img.getAttribute('alt') ?? '').replace(/^Machine generated[\s\S]*/i, '').replace(/[[\]\n]/g, ' ').trim().slice(0, 120));
  }
  return toNotes(splitPages(doc.body, name), doc, async (p) => images.get(tail(p)) ?? null);
}

export async function importOneNote(files: File[]) {
  for (const f of files) await addNotes(f.name.replace(/\.(mht|mhtml|docx)$/i, ''), await oneNoteNotes(f));
}
