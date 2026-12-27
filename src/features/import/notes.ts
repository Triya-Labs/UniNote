// What every importer produces: a tree of notes, added to a notebook with their nesting, dates and tags.
import type { Block, ID } from '../../types';
import { createNotebook, navigate, toast, dismissToast, flush, vaultNotebooks } from '../../store';
import { pageFromParsed } from '../export/archive';
import type { ParsedMd } from '../export/markdown';

export interface Note {
  title: string;
  parsed: ParsedMd;
  /** Blocks placed after the note's own content (a database's table). */
  extra?: Block[];
  resolve?: (path: string) => Promise<Blob | null>;
  createdAt?: number;
  updatedAt?: number;
  children: Note[];
}

export const countNotes = (ns: Note[]): number => ns.reduce((n, x) => n + 1 + countNotes(x.children), 0);

/** Notebook names already in use get a number, so an import never lands in an existing notebook by accident. */
function freeName(title: string): string {
  const used = new Set(vaultNotebooks().map((n) => n.title.toLowerCase()));
  let name = title, i = 2;
  while (used.has(name.toLowerCase())) name = `${title} ${i++}`;
  return name;
}

/** Add notes to a new notebook. Reports progress, and opens the notebook when done. */
export async function addNotes(title: string, notes: Note[]): Promise<ID | null> {
  const total = countNotes(notes);
  if (!total) { toast('There were no notes in that file', { tone: 'warn' }); return null; }
  const notebookId = createNotebook(freeName(title), '📥', 'teal');
  if (!notebookId) return null;
  const busy = toast(`Importing ${total.toLocaleString()} note${total === 1 ? '' : 's'}…`, { sticky: true });
  let done = 0, failed = 0;
  const add = async (list: Note[], parentId: ID | null) => {
    for (const n of list) {
      let id: ID | null = parentId;
      try {
        const parsed = { ...n.parsed, title: n.title, blocks: [...n.parsed.blocks, ...(n.extra ?? [])] };
        id = await pageFromParsed(parsed, notebookId, n.title, n.resolve, { parentId, createdAt: n.createdAt, updatedAt: n.updatedAt });
        done++;
      } catch (e) { console.error('[UniNote] note not imported', n.title, e); failed++; }
      if ((done + failed) % 25 === 0) await new Promise((r) => setTimeout(r)); // let the page breathe
      await add(n.children, id);
    }
  };
  try { await add(notes, null); await flush(); } finally { dismissToast(busy); }
  navigate({ name: 'notebook', notebookId });
  toast(`Imported ${done.toLocaleString()} note${done === 1 ? '' : 's'}${failed ? `. ${failed} could not be read` : ''}`, { tone: failed ? 'warn' : 'ok' });
  return notebookId;
}
