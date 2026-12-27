// Notion's "Markdown & CSV" export. A page is "Title <32 hex>.md" with its sub-pages in a folder of the same name; a
// database is "Title <32 hex>.csv" (and "…_all.csv" with every row) with one page per row in its folder. Large exports
// are zips inside a zip.
import JSZip from 'jszip';
import { parseDelimited } from '../../blocks/data/csv';
import { makeBlock } from '../../blocks/defaults';
import { uid } from '../../util/id';
import { linkTitle } from '../../util/titles';
import { toast } from '../../store';
import { confirmDialog } from '../../ui/Dialogs';
import { parseMarkdown } from '../export/markdown';
import { mimeFor } from '../export/archive';
import type { Block } from '../../types';
import { addNotes, countNotes, type Note } from './notes';

const ID_END = / ?[0-9a-f]{32}(?=(_all)?(\.\w+)?$)/i;
const HAS_ID = /(^|[ /])[0-9a-f]{32}(_all)?(\.(md|csv|html)|\/|$)/i;
const NESTED = /(^|\/)(ExportBlock-|Export-)[^/]*\.zip$/i;

export const looksLikeNotion = (names: string[]) => names.some((n) => NESTED.test(n)) || names.some((n) => HAS_ID.test(n) && /\.(md|csv|html)$/i.test(n));

const stem = (path: string) => path.replace(/(_all)?\.(md|csv)$/i, '');
const nameOf = (path: string) => stem(path).split('/').pop()!.replace(ID_END, '').trim();
const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export type Files = Map<string, { text(): Promise<string>; bytes(): Promise<ArrayBuffer> }>;

/** All files, with zips inside the zip opened in place. */
export async function unpack(zip: JSZip, into: Files = new Map(), depth = 0): Promise<Files> {
  for (const f of Object.values(zip.files)) {
    if (f.dir || f.name.startsWith('__MACOSX')) continue;
    if (/\.zip$/i.test(f.name) && depth < 3 && (depth === 0 || NESTED.test(f.name))) {
      const inner = await JSZip.loadAsync(await f.async('arraybuffer')).catch(() => null);
      if (inner) { await unpack(inner, into, depth + 1); continue; }
    }
    into.set(f.name.normalize('NFC'), { text: () => f.async('string'), bytes: () => f.async('arraybuffer') });
  }
  return into;
}

const decode = (s: string) => { try { return decodeURIComponent(s).normalize('NFC'); } catch { return s; } };

function join(dir: string, rel: string): string {
  const out = dir ? dir.split('/') : [];
  for (const s of rel.split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
  return out.join('/');
}

/** Notion's Markdown → what the Markdown importer reads: links to pages become [[links]], callouts become callouts. */
export function tidyMarkdown(md: string, dir: string, titles: Map<string, string>): string {
  let text = md.replace(/\r\n?/g, '\n');
  text = text.replace(/<aside>\s*\n?([\s\S]*?)<\/aside>/g, (_m, body: string) => `\n> [!NOTE]\n${body.trim().split('\n').filter((l) => l.trim()).map((l) => '> ' + l.trim()).join('\n')}\n`);
  let code = false;
  return text.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { code = !code; return line; }
    if (code) return line;
    // Targets may hold brackets of their own: "Pump (old) 1f3a….md".
    return line.replace(/(!?)\[((?:[^\][]|\[[^\]]*\])*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (m, bang: string, label: string, target: string) => {
      if (/^[a-z][\w+.-]*:/i.test(target)) return m;
      const title = titles.get(join(dir, decode(target)));
      if (title && !bang) return label === title || line.trim().startsWith('|') ? `[[${linkTitle(title)}]]` : `[[${linkTitle(title)}|${linkTitle(label)}]]`;
      return `${bang}[${label}](${encodeURI(decode(target)).replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
    });
  }).join('\n');
}

/** The "Property: value" lines Notion puts under the title of a database row. */
export function takeProperties(md: string, columns: string[]): { md: string; props: Record<string, string> } {
  const lines = md.split('\n');
  const props: Record<string, string> = {};
  let i = lines.findIndex((l) => l.trim());
  if (i < 0) return { md, props };
  const title = /^#\s/.test(lines[i]) ? lines[i] : null;
  if (title) i++;
  while (i < lines.length && !lines[i].trim()) i++;
  const known = new Set(columns.map((c) => c.trim().toLowerCase()));
  while (i < lines.length) {
    const m = /^([^:]+):\s?(.*)$/.exec(lines[i]);
    if (!m || !known.has(m[1].trim().toLowerCase())) break;
    if (m[2].trim()) props[m[1].trim()] = m[2].trim();
    i++;
  }
  return { md: [...(title ? [title, ''] : []), ...lines.slice(i)].join('\n'), props };
}

function tableBlock(title: string, rows: string[][], rowTitles: Set<string>): Block | null {
  const [head, ...body] = rows;
  if (!head) return null;
  const cols = head.map((h) => ({ id: uid(), name: h.trim() || 'Column', type: 'text' as const }));
  return makeBlock('table', {
    title, columns: cols,
    rows: body.filter((r) => r.some((c) => c.trim())).map((r) => ({
      id: uid(),
      cells: Object.fromEntries(cols.map((c, k) => { const v = (r[k] ?? '').trim(); return [c.id, k === 0 && rowTitles.has(v) ? `[[${linkTitle(v)}]]` : v]; }))
    }))
  });
}

/** Turn the export into notes, nested as they were in Notion. */
export async function notionNotes(files: Files): Promise<Note[]> {
  const paths = [...files.keys()];
  const mds = paths.filter((p) => /\.md$/i.test(p));
  // Of the two files a database can have, "_all" holds every row; the other only what its first view showed.
  const csvs = paths.filter((p) => /\.csv$/i.test(p) && ID_END.test(p.split('/').pop()!) && !(!/_all\.csv$/i.test(p) && files.has(p.replace(/\.csv$/i, '_all.csv'))));

  // The file name is cut short for long titles; the heading has the whole one.
  const titles = new Map<string, string>();
  const texts = new Map<string, string>();
  for (const p of mds) {
    const text = await files.get(p)!.text();
    texts.set(p, text);
    titles.set(p, /^\s*#\s+(.+)/.exec(text.replace(/^\ufeff/, ''))?.[1].trim() || nameOf(p) || 'Untitled');
  }
  for (const p of csvs) { const t = nameOf(p) || 'Database'; titles.set(p, t); titles.set(stem(p) + '.csv', t); }

  // The note whose sub-pages live in a folder: same path, with or without the id at the end of the folder's name.
  const notes = new Map<string, Note>();
  const owner = new Map<string, string>();
  for (const p of [...mds, ...csvs]) {
    owner.set(stem(p), p);
    const bare = stem(p).replace(ID_END, '');
    if (!owner.has(bare)) owner.set(bare, p);
  }
  const columns = new Map<string, string[]>();
  const tables = new Map<string, string[][]>();
  for (const p of csvs) {
    const rows = parseDelimited((await files.get(p)!.text()).replace(/^\ufeff/, ''), ',');
    tables.set(p, rows);
    columns.set(p, rows[0] ?? []);
  }
  const parentOf = (p: string) => {
    for (let d = dirOf(p); d; d = dirOf(d)) { const o = owner.get(d); if (o && o !== p) return o; }
    return undefined;
  };

  for (const p of mds) {
    const dir = dirOf(p);
    const parent = parentOf(p);
    const row = takeProperties(texts.get(p)!.replace(/^\ufeff/, ''), (parent && columns.get(parent)) || []);
    const parsed = parseMarkdown(tidyMarkdown(row.md, dir, titles));
    for (const [k, v] of Object.entries(row.props)) {
      if (/^tags?$/i.test(k)) parsed.tags.push(...v.split(',').map((t) => t.trim().replace(/\s+/g, '-')).filter(Boolean));
      else parsed.header[k] = v;
    }
    notes.set(p, {
      title: titles.get(p)!, parsed, children: [],
      resolve: async (path) => {
        const f = files.get(join(dir, decode(path))) ?? files.get(join('', decode(path)));
        return f ? new Blob([await f.bytes()], { type: mimeFor(path) }) : null;
      }
    });
  }
  for (const p of csvs) {
    const inside = new Set(mds.filter((m) => parentOf(m) === p).map((m) => titles.get(m)!));
    const table = tableBlock(titles.get(p)!, tables.get(p)!, inside);
    notes.set(p, { title: titles.get(p)!, parsed: { tags: [], header: {}, blocks: [], assets: [] }, extra: table ? [table] : [makeBlock('text')], children: [] });
  }

  const roots: Note[] = [];
  const byName = (a: string, b: string) => titles.get(a)!.localeCompare(titles.get(b)!, undefined, { numeric: true });
  for (const p of [...notes.keys()].sort(byName)) {
    const parent = parentOf(p);
    (parent ? notes.get(parent)!.children : roots).push(notes.get(p)!);
  }
  return roots;
}

export async function importNotion(file: File, zip?: JSZip) {
  const files = await unpack(zip ?? await JSZip.loadAsync(file));
  const names = [...files.keys()];
  if (!names.some((n) => /\.(md|csv)$/i.test(n))) {
    toast(names.some((n) => /\.html$/i.test(n)) ? 'This is an HTML export. In Notion, choose “Markdown & CSV” as the export format.' : 'There are no Notion pages in that file.', { tone: 'warn' });
    return null;
  }
  const notes = await notionNotes(files);
  const n = countNotes(notes);
  const ok = await confirmDialog({ title: `Import ${n} page${n === 1 ? '' : 's'} from Notion?`, message: 'They go into a new notebook. Sub-pages stay under their pages, and each database becomes a page with a table.', confirm: 'Import' });
  return ok ? addNotes(notes.length === 1 && notes[0].children.length ? notes[0].title : 'Notion', notes) : null;
}
