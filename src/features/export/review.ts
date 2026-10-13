// Review without sync: the author exports a review file, the checker opens it in their own UniNote,
// adds margin comments and a status stamp, and sends it back; the author merges comments and status
// (never blocks) into the original page.
import type { Comment, ID, Page, Source, StatusEvent } from '../../types';
import {
  useStore, flush, settings, toast, putPage, createPage, createNotebook, vaultNotebooks, addSource, putFile, getFile, navigate,
  setUI, statusLabel
} from '../../store';
import { download, slug } from '../../util/misc';
import { REVIEW_PROP } from '../history/review-meta';
import { pageReferences } from '../print/references';
import { pageFileIds, blobToDataUrl, dataUrlToBlob, pickFile } from './files';
import { remapIds } from './archive';

export const REVIEW_FORMAT = 'uninote-review';

export interface ReviewFile {
  format: typeof REVIEW_FORMAT;
  version: 1;
  direction: 'for-check' | 'returned';
  exportedAt: number;
  exportedBy: string;
  origin: { vaultId: ID; pageId: ID; rev: string; author: string; title: string };
  page: Page;
  sources: Source[];
  files: { id: ID; name: string; mime: string; dataUrl: string }[];
}

interface ReviewMeta { pageId: ID; vaultId: ID; rev: string; author: string; title: string; importedAt: number }

export function reviewMeta(page: Page): ReviewMeta | null {
  const raw = page.props?.[REVIEW_PROP];
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

/** Export a page for review (author), or send a review copy back (checker). */
export async function exportReviewFile(page: Page) {
  await flush();
  const s = useStore.getState();
  const p = s.pages[page.id] ?? page;
  const meta = reviewMeta(p);
  const me = settings().author;
  let file: ReviewFile;
  if (meta) {
    // Checker → author: comments and status only matter; blocks travel for context.
    file = {
      format: REVIEW_FORMAT, version: 1, direction: 'returned', exportedAt: Date.now(), exportedBy: me,
      origin: { vaultId: meta.vaultId, pageId: meta.pageId, rev: meta.rev, author: meta.author, title: meta.title },
      page: { ...p, id: meta.pageId, props: Object.fromEntries(Object.entries(p.props).filter(([k]) => k !== REVIEW_PROP)) },
      sources: [], files: []
    };
  } else {
    const refs = pageReferences(p, s.sources);
    const files: ReviewFile['files'] = [];
    for (const id of pageFileIds(p)) {
      const f = await getFile(id);
      if (f && f.size < 25e6) files.push({ id, name: f.name, mime: f.mime, dataUrl: await blobToDataUrl(f.blob) });
    }
    file = {
      format: REVIEW_FORMAT, version: 1, direction: 'for-check', exportedAt: Date.now(), exportedBy: me,
      origin: { vaultId: s.vaultId, pageId: p.id, rev: p.rev, author: me, title: p.title },
      page: p,
      sources: refs.map((r) => r.source).filter((x): x is Source => !!x),
      files
    };
  }
  const name = `${slug(p.title || 'page')}-rev-${p.rev.toLowerCase()}${meta ? '-reviewed' : ''}.uninote-review.json`;
  download(name, JSON.stringify(file), 'application/json');
  toast(meta
    ? 'Review file saved — send it back to the author. They import it to see your comments and stamp.'
    : 'Review file saved — send it to your checker. Import their reply to merge comments and status.');
}

/** Ask for a review file and import it. */
export async function pickAndImportReview() {
  const files = await pickFile('.json,application/json');
  if (files?.[0]) await importReview(files[0]);
}

export async function importReview(file: File) {
  let data: any;
  try { data = JSON.parse(await file.text()); } catch { toast('That is not a review file.', { tone: 'err' }); return; }
  return importReviewData(data);
}

export async function importReviewData(data: ReviewFile) {
  if (data?.format !== REVIEW_FORMAT || !data.page || !data.origin) { toast('That is not a UniNote review file.', { tone: 'err' }); return; }
  const s = useStore.getState();
  const target = s.pages[data.origin.pageId];
  if (target && !target.trashed && !reviewMeta(target)) return mergeReview(target, data);
  if (data.direction === 'returned') {
    toast(`This review is for “${data.origin.title}”, which is not in this vault.`, { tone: 'warn' });
    return;
  }
  // Already have a review copy of this page? Update it instead of creating another.
  const existing = Object.values(s.pages).find((p) => !p.trashed && reviewMeta(p)?.pageId === data.origin.pageId && p.vaultId === s.vaultId);
  return openReviewCopy(data, existing);
}

function sameEvent(a: StatusEvent, b: StatusEvent) {
  return a.at === b.at && a.state === b.state && a.by === b.by;
}

function mergeReview(target: Page, data: ReviewFile) {
  const incoming = data.page.comments ?? [];
  const blockIds = new Set(target.blocks.map((b) => b.id));
  let added = 0, replies = 0;
  const comments: Comment[] = target.comments.map((c) => {
    const r = incoming.find((x) => x.id === c.id);
    if (!r) return c;
    const have = new Set((c.replies ?? []).map((x) => x.id));
    const extra = (r.replies ?? []).filter((x) => !have.has(x.id));
    replies += extra.length;
    return extra.length ? { ...c, replies: [...(c.replies ?? []), ...extra] } : c;
  });
  const known = new Set(target.comments.map((c) => c.id));
  for (const c of incoming) {
    if (known.has(c.id)) continue;
    added++;
    comments.push(c.blockId && !blockIds.has(c.blockId) ? { ...c, blockId: undefined, text: `[on a block that has since been removed] ${c.text}` } : c);
  }
  const events = (data.page.statusLog ?? []).filter((e) => e.state !== 'issued' && !target.statusLog.some((t) => sameEvent(t, e)));
  events.sort((a, b) => a.at - b.at);
  const patch: Partial<Page> = { comments };
  let newStatus: string | null = null;
  if (events.length) {
    patch.statusLog = [...target.statusLog, ...events].sort((a, b) => a.at - b.at);
    if (!target.locked) { patch.status = events[events.length - 1].state; newStatus = statusLabel(patch.status!); }
  }
  putPage(target.id, patch, { touch: false });
  navigate({ name: 'page', pageId: target.id });
  setUI({ contextOpen: true, contextTab: 'comments' });
  const who = data.exportedBy || 'the checker';
  if (!added && !replies && !events.length) { toast(`Nothing new in the review from ${who}.`); return; }
  const bits = [
    added && `${added} new comment${added === 1 ? '' : 's'}`,
    replies && `${replies} repl${replies === 1 ? 'y' : 'ies'}`,
    newStatus && `status ${newStatus}`,
    events.length && !newStatus && `${events.length} status event${events.length === 1 ? '' : 's'} logged`
  ].filter(Boolean).join(', ');
  toast(`Review from ${who} merged: ${bits}. Your blocks were not changed.`, { tone: 'ok' });
  if (data.origin.rev !== target.rev) toast(`Note: the review was of Rev ${data.origin.rev}; the page is now Rev ${target.rev}.`, { tone: 'warn' });
}

async function openReviewCopy(data: ReviewFile, existing?: Page) {
  const s = useStore.getState();
  // Attachments travel inside the file; they get new ids on this device.
  const map = new Map<ID, ID>();
  for (const f of data.files ?? []) {
    try { map.set(f.id, await putFile(dataUrlToBlob(f.dataUrl), f.name)); } catch { /* skip broken file */ }
  }
  // Sources the page cites, so chips and the reference list work. Their PDFs point at the re-stored files; the author's
  // highlight back-links (page and block ids from another vault) are dropped.
  for (const src of data.sources ?? []) {
    if (s.sources[src.id]) continue;
    const fileId = src.fileId ? map.get(src.fileId) : undefined;
    addSource({ ...src, vaultId: s.vaultId, fileId, highlights: undefined, lastPage: undefined });
  }
  const blocks = map.size ? remapIds(data.page.blocks, map) : data.page.blocks;
  const now = Date.now();
  const meta: ReviewMeta = { pageId: data.origin.pageId, vaultId: data.origin.vaultId, rev: data.origin.rev, author: data.origin.author, title: data.origin.title, importedAt: now };
  let id: ID;
  if (existing) {
    id = existing.id;
  } else {
    const nb = vaultNotebooks().find((n) => !n.system && n.title === 'Reviews');
    id = createPage({ notebookId: nb?.id ?? createNotebook('Reviews', '🔍', 'violet'), title: data.page.title, kind: data.page.kind, blocks, header: data.page.header });
  }
  const keepComments = existing ? existing.comments.filter((c) => !(data.page.comments ?? []).some((x) => x.id === c.id)) : [];
  putPage(id, {
    title: data.page.title, kind: data.page.kind, blocks, header: data.page.header, tags: data.page.tags ?? [],
    status: data.page.status, statusLog: data.page.statusLog ?? [], rev: data.page.rev, locked: false,
    comments: [...(data.page.comments ?? []), ...keepComments],
    showWorking: data.page.showWorking, sigFigs: data.page.sigFigs, unitSystem: data.page.unitSystem,
    props: { ...(data.page.props ?? {}), [REVIEW_PROP]: JSON.stringify(meta) },
    sealed: { at: now + 1, by: `${data.origin.author} (review copy)` }
  });
  navigate({ name: 'page', pageId: id });
  setUI({ contextOpen: true, contextTab: 'history' });
  toast(`Review copy of “${data.page.title}” from ${data.origin.author}. Comment in the margin, stamp it, then send it back from the History tab.`, { tone: 'ok' });
}
