import { create } from 'zustand';
import { db } from './db';
import type {
  Block, BlockType, CustomKind, FileRec, ID, Notebook, Page, PageKind, Revision, SavedView,
  Snapshot, Source, StatusState, Vault, VaultSettings
} from './types';
import { uid } from './util/id';
import { isoDate, longDate } from './util/dates';
import { makeBlock, cloneBlocks } from './blocks/defaults';
import { kindDef } from './kinds';
import { seedVault } from './seed';

// ------------------------------------------------------------------ UI state

export type Route =
  | { name: 'page'; pageId: ID }
  | { name: 'library'; sourceId?: ID }
  | { name: 'scratch' }
  | { name: 'register'; notebookId?: ID; type?: string }
  | { name: 'actions'; notebookId?: ID }
  | { name: 'day'; date: string }
  | { name: 'notebook'; notebookId: ID }
  | { name: 'settings' };

export type ContextTab = 'outline' | 'quantities' | 'sources' | 'links' | 'history' | 'comments';

export interface UIState {
  route: Route;
  back: Route[];
  sidebarOpen: boolean;
  contextOpen: boolean;
  contextTab: ContextTab;
  searchOpen: boolean;
  searchQuery: string;
  captureOpen: boolean;
  newPageOpen: { notebookId?: ID; parentId?: ID | null } | null;
  split: { kind: 'page'; pageId: ID } | { kind: 'pdf'; fileId: ID; page?: number; sourceId?: ID } | null;
  focusBlockId: ID | null; // block to focus (caret) after render
  flashBlockId: ID | null; // block to scroll to & highlight
  shortcutsOpen: boolean;
  compare: { pageId: ID; a: ID | 'current'; b: ID | 'current' } | null;
  historyPreview: { pageId: ID; snapshotId: ID } | null;
  printPageId: ID | null;
  penActive: boolean; // pen palette visible
  locked: boolean; // app lock screen shown
}

export interface Toast {
  id: ID;
  text: string;
  tone?: 'ok' | 'warn' | 'err';
  action?: { label: string; run: () => void };
}

export type SaveState = 'saved' | 'saving' | 'error';

export interface AppState {
  ready: boolean;
  vaults: Vault[];
  vaultId: ID;
  notebooks: Record<ID, Notebook>;
  pages: Record<ID, Page>;
  sources: Record<ID, Source>;
  views: SavedView[];
  customKinds: CustomKind[];
  recents: ID[];
  saveState: SaveState;
  storage: { usage: number; quota: number; persisted: boolean };
  online: boolean;
  installPrompt: any | null;
  toasts: Toast[];
  ui: UIState;
}

const defaultSettings = (): VaultSettings => ({
  units: 'SI',
  paper: 'blank',
  theme: 'paper',
  fieldMode: false,
  reduceMotion: false,
  textScale: 1,
  decimal: '.',
  author: 'Me',
  sigFigs: 3,
  backupIntervalDays: 7,
  onboarded: false,
  dock: 'right'
});

const initialUI = (): UIState => ({
  route: { name: 'scratch' },
  back: [],
  sidebarOpen: typeof window !== 'undefined' ? window.innerWidth > 1100 : true,
  contextOpen: typeof window !== 'undefined' ? window.innerWidth > 1400 : false,
  contextTab: 'outline',
  searchOpen: false,
  searchQuery: '',
  captureOpen: false,
  newPageOpen: null,
  split: null,
  focusBlockId: null,
  flashBlockId: null,
  shortcutsOpen: false,
  compare: null,
  historyPreview: null,
  printPageId: null,
  penActive: false,
  locked: false
});

export const useStore = create<AppState>(() => ({
  ready: false,
  vaults: [],
  vaultId: '',
  notebooks: {},
  pages: {},
  sources: {},
  views: [],
  customKinds: [],
  recents: [],
  saveState: 'saved',
  storage: { usage: 0, quota: 0, persisted: false },
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  installPrompt: null,
  toasts: [],
  ui: initialUI()
}));

const get = useStore.getState;
const set = useStore.setState;

// ------------------------------------------------------------------ selectors

export const vault = () => get().vaults.find((v) => v.id === get().vaultId)!;
const DEFAULT_SETTINGS = defaultSettings();
export const settings = () => vault()?.settings ?? DEFAULT_SETTINGS;
export const useSettings = () => useStore((s) => s.vaults.find((v) => v.id === s.vaultId)?.settings ?? DEFAULT_SETTINGS);

export const vaultNotebooks = (s: AppState = get()) =>
  Object.values(s.notebooks).filter((n) => n.vaultId === s.vaultId).sort((a, b) => a.order - b.order);

export const vaultPages = (s: AppState = get()) =>
  Object.values(s.pages).filter((p) => p.vaultId === s.vaultId && !p.trashed);

export const systemNotebook = (kind: 'scratch' | 'journal', s: AppState = get()) =>
  vaultNotebooks(s).find((n) => n.system === kind)!;

export const currentPageId = (s: AppState = get()) => (s.ui.route.name === 'page' ? s.ui.route.pageId : null);

export function pageChildren(parentId: ID | null, notebookId: ID, s: AppState = get()) {
  return vaultPages(s)
    .filter((p) => p.notebookId === notebookId && (p.parentId ?? null) === parentId)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
}

export function findPageByTitle(title: string, s: AppState = get()): Page | undefined {
  const t = title.trim().toLowerCase();
  return vaultPages(s).find((p) => p.title.trim().toLowerCase() === t);
}

/** Find a block anywhere in the vault. */
export function findBlock(blockId: ID, s: AppState = get()): { page: Page; block: Block; index: number } | null {
  for (const p of vaultPages(s)) {
    const i = p.blocks.findIndex((b) => b.id === blockId);
    if (i >= 0) return { page: p, block: p.blocks[i], index: i };
  }
  return null;
}

// ------------------------------------------------------------------ persistence

const dirtyPages = new Set<ID>();
const dirtyNotebooks = new Set<ID>();
const dirtySources = new Set<ID>();
let flushTimer: any = null;
const lastSnapshot: Record<ID, { at: number; hash: string }> = {};
const SNAPSHOT_EVERY = 45_000;

function scheduleFlush() {
  set({ saveState: 'saving' });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 350);
}

export async function flush() {
  const s = get();
  try {
    const pages = [...dirtyPages].map((id) => s.pages[id]).filter(Boolean);
    const nbs = [...dirtyNotebooks].map((id) => s.notebooks[id]).filter(Boolean);
    const srcs = [...dirtySources].map((id) => s.sources[id]).filter(Boolean);
    dirtyPages.clear(); dirtyNotebooks.clear(); dirtySources.clear();
    await db.transaction('rw', db.pages, db.notebooks, db.sources, db.snapshots, async () => {
      if (pages.length) await db.pages.bulkPut(pages);
      if (nbs.length) await db.notebooks.bulkPut(nbs);
      if (srcs.length) await db.sources.bulkPut(srcs);
      for (const p of pages) await maybeSnapshot(p);
    });
    set({ saveState: 'saved' });
  } catch (e) {
    console.error(e);
    set({ saveState: 'error' });
  }
}

async function maybeSnapshot(p: Page, force = false) {
  const hash = JSON.stringify([p.title, p.blocks, p.header]);
  const last = lastSnapshot[p.id];
  if (last && last.hash === hash) return;
  if (!force && last && Date.now() - last.at < SNAPSHOT_EVERY) return;
  lastSnapshot[p.id] = { at: Date.now(), hash };
  const snap: Snapshot = {
    id: uid(), pageId: p.id, at: Date.now(), title: p.title,
    blocks: structuredClone(p.blocks), header: { ...p.header }, author: settings().author
  };
  await db.snapshots.put(snap);
}

/** Keep the state a page had before its first edit this session, so nothing written earlier is lost. */
function baselineSnapshot(p: Page) {
  const hash = JSON.stringify([p.title, p.blocks, p.header]);
  lastSnapshot[p.id] = { at: 0, hash };
  db.snapshots.where('pageId').equals(p.id).sortBy('at').then((all) => {
    const last = all.at(-1);
    if (last && JSON.stringify([last.title, last.blocks, last.header]) === hash) return;
    return db.snapshots.put({
      id: uid(), pageId: p.id, at: p.updatedAt, title: p.title,
      blocks: structuredClone(p.blocks), header: { ...p.header }, author: settings().author
    });
  }).catch(() => {});
}

/** Force a history snapshot of the page right now (e.g. before restore). */
export async function snapshotNow(pageId: ID) {
  const p = get().pages[pageId];
  if (p) await maybeSnapshot(p, true);
}

export function getSnapshots(pageId: ID): Promise<Snapshot[]> {
  return db.snapshots.where('pageId').equals(pageId).sortBy('at');
}

export function getRevisions(pageId: ID): Promise<Revision[]> {
  return db.revisions.where('pageId').equals(pageId).sortBy('at');
}

window.addEventListener?.('beforeunload', () => { if (dirtyPages.size) flush(); });

// ------------------------------------------------------------------ init

export async function init() {
  let vaults = await db.vaults.toArray();
  if (!vaults.length) {
    const v: Vault = { id: uid(), name: 'Work', createdAt: Date.now(), settings: defaultSettings() };
    await db.vaults.put(v);
    await db.meta.put({ key: 'vaultId', value: v.id });
    vaults = [v];
    await createSystemNotebooks(v.id);
    await seedVault(v.id);
  }
  const vaultId = (await db.meta.get('vaultId'))?.value ?? vaults[0].id;
  await loadVault(vaults, vaultId);

  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));
  refreshStorage();
}

async function createSystemNotebooks(vaultId: ID) {
  const now = Date.now();
  await db.notebooks.bulkPut([
    { id: uid(), vaultId, title: 'Scratch', icon: '⚡', color: 'amber', order: -2, createdAt: now, updatedAt: now, system: 'scratch' },
    { id: uid(), vaultId, title: 'Journal', icon: '📅', color: 'blue', order: -1, createdAt: now, updatedAt: now, system: 'journal' }
  ]);
}

async function loadVault(vaults: Vault[], vaultId: ID) {
  const [nbs, pages, sources, views, kinds, recents] = await Promise.all([
    db.notebooks.where('vaultId').equals(vaultId).toArray(),
    db.pages.where('vaultId').equals(vaultId).toArray(),
    db.sources.where('vaultId').equals(vaultId).toArray(),
    db.views.where('vaultId').equals(vaultId).toArray(),
    db.kinds.where('vaultId').equals(vaultId).toArray(),
    db.meta.get('recents:' + vaultId)
  ]);
  const v = vaults.find((x) => x.id === vaultId)!;
  set({
    vaults,
    vaultId,
    notebooks: Object.fromEntries(nbs.map((n) => [n.id, n])),
    pages: Object.fromEntries(pages.map((p) => [p.id, p])),
    sources: Object.fromEntries(sources.map((s) => [s.id, s])),
    views,
    customKinds: kinds,
    recents: recents?.value ?? [],
    ready: true
  });
  // Open the last page used, or today's Journal.
  const last = (await db.meta.get('lastPage:' + vaultId))?.value;
  const target = last && get().pages[last] && !get().pages[last].trashed ? last : ensureJournal(isoDate());
  setUI({ route: { name: 'page', pageId: target }, back: [], focusBlockId: last ? null : get().pages[target]?.blocks.at(-1)?.id ?? null });
  void v;
}

export async function switchVault(vaultId: ID) {
  await flush();
  await db.meta.put({ key: 'vaultId', value: vaultId });
  await loadVault(get().vaults, vaultId);
}

export async function createVault(name: string) {
  const v: Vault = { id: uid(), name, createdAt: Date.now(), settings: { ...settings(), onboarded: true } };
  await db.vaults.put(v);
  await createSystemNotebooks(v.id);
  set({ vaults: [...get().vaults, v] });
  await switchVault(v.id);
}

export function renameVault(name: string) {
  const v = vault();
  const nv = { ...v, name };
  set({ vaults: get().vaults.map((x) => (x.id === v.id ? nv : x)) });
  db.vaults.put(nv);
}

export async function refreshStorage() {
  try {
    const est = await navigator.storage?.estimate?.();
    const persisted = (await navigator.storage?.persisted?.()) ?? false;
    set({ storage: { usage: est?.usage ?? 0, quota: est?.quota ?? 0, persisted } });
  } catch { /* ignore */ }
}

export async function requestPersist() {
  const ok = await navigator.storage?.persist?.();
  await refreshStorage();
  return ok;
}

// ------------------------------------------------------------------ UI actions

export function setUI(patch: Partial<UIState> | ((ui: UIState) => Partial<UIState>)) {
  const ui = get().ui;
  const p = typeof patch === 'function' ? patch(ui) : patch;
  set({ ui: { ...ui, ...p } });
}

export function navigate(route: Route, opts: { replace?: boolean } = {}) {
  const ui = get().ui;
  const back = opts.replace ? ui.back : [...ui.back, ui.route].slice(-50);
  setUI({ route, back, historyPreview: null, compare: null });
  if (window.innerWidth < 900) setUI({ sidebarOpen: false });
  if (route.name === 'page') {
    const recents = [route.pageId, ...get().recents.filter((r) => r !== route.pageId)].slice(0, 10);
    set({ recents });
    db.meta.put({ key: 'recents:' + get().vaultId, value: recents });
    db.meta.put({ key: 'lastPage:' + get().vaultId, value: route.pageId });
  }
  document.querySelector('.page-scroll')?.scrollTo({ top: 0 });
}

export function goBack() {
  const ui = get().ui;
  const prev = ui.back.at(-1);
  if (prev) setUI({ route: prev, back: ui.back.slice(0, -1) });
}

export function openPage(pageId: ID, blockId?: ID) {
  const cur = currentPageId();
  if (cur !== pageId) navigate({ name: 'page', pageId });
  if (blockId) setUI({ flashBlockId: blockId });
}

export function toast(text: string, opts: Omit<Toast, 'id' | 'text'> = {}) {
  const t: Toast = { id: uid(), text, ...opts };
  set({ toasts: [...get().toasts, t] });
  setTimeout(() => set({ toasts: get().toasts.filter((x) => x.id !== t.id) }), opts.action ? 6000 : 3200);
}

// ------------------------------------------------------------------ settings

export function updateSettings(patch: Partial<VaultSettings>) {
  const v = vault();
  const nv = { ...v, settings: { ...v.settings, ...patch } };
  set({ vaults: get().vaults.map((x) => (x.id === v.id ? nv : x)) });
  db.vaults.put(nv);
}

// ------------------------------------------------------------------ notebooks

export function createNotebook(title: string, icon = '📘', color = 'blue'): ID {
  const now = Date.now();
  const order = Math.max(0, ...vaultNotebooks().map((n) => n.order)) + 1;
  const nb: Notebook = { id: uid(), vaultId: get().vaultId, title, icon, color, order, createdAt: now, updatedAt: now };
  set({ notebooks: { ...get().notebooks, [nb.id]: nb } });
  dirtyNotebooks.add(nb.id);
  scheduleFlush();
  return nb.id;
}

export function updateNotebook(id: ID, patch: Partial<Notebook>) {
  const nb = get().notebooks[id];
  if (!nb) return;
  set({ notebooks: { ...get().notebooks, [id]: { ...nb, ...patch, updatedAt: Date.now() } } });
  dirtyNotebooks.add(id);
  scheduleFlush();
}

export async function deleteNotebook(id: ID) {
  const pages = vaultPages().filter((p) => p.notebookId === id);
  const { [id]: _, ...rest } = get().notebooks;
  const allPages = { ...get().pages };
  for (const p of pages) delete allPages[p.id];
  set({ notebooks: rest, pages: allPages });
  await db.notebooks.delete(id);
  await db.pages.bulkDelete(pages.map((p) => p.id));
  const cur = currentPageId();
  if (cur && pages.some((p) => p.id === cur)) navigate({ name: 'page', pageId: ensureJournal(isoDate()) }, { replace: true });
}

// ------------------------------------------------------------------ pages

export interface NewPageOpts {
  notebookId: ID;
  title?: string;
  kind?: PageKind;
  parentId?: ID | null;
  blocks?: Block[];
  header?: Record<string, string>;
  journalDate?: string;
  open?: boolean;
  capture?: Page['capture'];
}

export function createPage(o: NewPageOpts): ID {
  const now = Date.now();
  const kind = o.kind ?? 'free';
  let blocks = o.blocks;
  let headerKeys: string[] = [];
  if (!blocks) {
    if (kind.startsWith('custom:')) {
      const ck = get().customKinds.find((k) => 'custom:' + k.id === kind);
      blocks = ck ? cloneBlocks(ck.blocks) : [makeBlock('text')];
      headerKeys = ck?.header ?? [];
    } else {
      const def = kindDef(kind);
      blocks = def ? def.blocks() : [makeBlock('text')];
      headerKeys = def?.header ?? [];
    }
  }
  const header: Record<string, string> = {};
  for (const k of headerKeys) header[k] = '';
  if ('By' in header) header.By = settings().author;
  if ('Date' in header) header.Date = isoDate();
  if ('Time' in header) header.Time = new Date().toTimeString().slice(0, 5);
  Object.assign(header, o.header);
  const siblings = vaultPages().filter((p) => p.notebookId === o.notebookId && (p.parentId ?? null) === (o.parentId ?? null));
  const page: Page = {
    id: uid(),
    vaultId: get().vaultId,
    notebookId: o.notebookId,
    parentId: o.parentId ?? null,
    order: siblings.length,
    title: o.title ?? '',
    kind,
    createdAt: now,
    updatedAt: now,
    blocks,
    header,
    props: {},
    tags: [],
    status: 'draft',
    statusLog: [],
    rev: 'A',
    locked: false,
    comments: [],
    journalDate: o.journalDate,
    capture: o.capture
  };
  set({ pages: { ...get().pages, [page.id]: page } });
  dirtyPages.add(page.id);
  scheduleFlush();
  if (o.open) {
    navigate({ name: 'page', pageId: page.id });
    setUI({ focusBlockId: o.title ? blocks[0]?.id ?? null : '__title__' });
  }
  return page.id;
}

/** Low-level page write. Use for metadata; respects nothing — callers check locks. */
export function putPage(id: ID, patch: Partial<Page> | ((p: Page) => Partial<Page>), opts: { touch?: boolean } = {}) {
  const p = get().pages[id];
  if (!p) return;
  const pp = typeof patch === 'function' ? patch(p) : patch;
  if (!lastSnapshot[id] && ('blocks' in pp || 'title' in pp || 'header' in pp)) baselineSnapshot(p);
  const np = { ...p, ...pp, updatedAt: opts.touch === false ? p.updatedAt : Date.now() };
  set({ pages: { ...get().pages, [id]: np } });
  dirtyPages.add(id);
  scheduleFlush();
}

export function updatePage(id: ID, patch: Partial<Page>) {
  const p = get().pages[id];
  if (!p) return;
  if (p.locked && ('title' in patch || 'header' in patch || 'blocks' in patch)) {
    lockedNotice(id);
    return;
  }
  putPage(id, patch);
}

export function trashPage(id: ID) {
  const p = get().pages[id];
  if (!p) return;
  const kids = vaultPages().filter((x) => x.parentId === id);
  putPage(id, { trashed: true });
  kids.forEach((k) => putPage(k.id, { parentId: p.parentId }));
  if (currentPageId() === id) goBackOrJournal();
  toast(`Moved “${p.title || 'Untitled'}” to trash`, { action: { label: 'Undo', run: () => putPage(id, { trashed: false }) } });
}

function goBackOrJournal() {
  const prev = get().ui.back.filter((r) => r.name !== 'page' || (get().pages[r.pageId] && !get().pages[r.pageId].trashed)).at(-1);
  if (prev) setUI({ route: prev, back: [] });
  else navigate({ name: 'page', pageId: ensureJournal(isoDate()) }, { replace: true });
}

export function movePage(id: ID, notebookId: ID, parentId: ID | null = null, order?: number) {
  const siblings = pageChildren(parentId, notebookId).filter((p) => p.id !== id);
  const idx = order ?? siblings.length;
  siblings.splice(idx, 0, get().pages[id]);
  siblings.forEach((p, i) => putPage(p.id, p.id === id ? { notebookId, parentId, order: i } : { order: i }, { touch: false }));
}

export function duplicatePage(id: ID): ID {
  const p = get().pages[id];
  return createPage({ notebookId: p.notebookId, parentId: p.parentId, title: p.title + ' (copy)', kind: p.kind, blocks: cloneBlocks(p.blocks), header: { ...p.header }, open: true });
}

// ------------------------------------------------------------------ journal & scratch

/** Ensure today's (or given) journal page exists; returns its id. */
export function ensureJournal(date: string): ID {
  const s = get();
  const existing = vaultPages(s).find((p) => p.journalDate === date && p.kind === 'journal');
  if (existing) return existing.id;
  const nb = systemNotebook('journal', s);
  return createPage({
    notebookId: nb.id,
    kind: 'journal',
    title: longDate(date),
    journalDate: date,
    blocks: [makeBlock('text', { text: '' })]
  });
}

export function openJournal(date = isoDate()) {
  const id = ensureJournal(date);
  navigate({ name: 'page', pageId: id });
  const p = get().pages[id];
  setUI({ focusBlockId: p.blocks.at(-1)?.id ?? null });
}

export function scratchPages(s: AppState = get()) {
  const nb = systemNotebook('scratch', s);
  if (!nb) return [];
  return vaultPages(s).filter((p) => p.notebookId === nb.id).sort((a, b) => b.createdAt - a.createdAt);
}

/** Save a capture card into Scratch. */
export function saveCapture(blocks: Block[], title = '', place?: { lat: number; lon: number }): ID {
  const nb = systemNotebook('scratch');
  const id = createPage({ notebookId: nb.id, kind: 'capture', title, blocks, capture: { at: Date.now(), place } });
  return id;
}

// ------------------------------------------------------------------ status & revisions

function lockedNotice(pageId: ID) {
  const p = get().pages[pageId];
  if (p.sealed && !p.locked) {
    toast('This record is sealed. Add a dated addendum at the bottom instead.', { tone: 'warn' });
    return;
  }
  toast(`Rev ${p.rev} is issued and locked.`, { tone: 'warn', action: { label: `Start Rev ${nextRev(p.rev)}`, run: () => startNewRevision(pageId) } });
}

export const nextRev = (r: string) => String.fromCharCode(r.charCodeAt(0) + 1);

export async function setStatus(pageId: ID, state: StatusState, note?: string) {
  const p = get().pages[pageId];
  const ev = { state, by: settings().author, at: Date.now(), rev: p.rev, note };
  const patch: Partial<Page> = { status: state, statusLog: [...p.statusLog, ev] };
  if (state === 'issued') {
    patch.locked = true;
    patch.blocks = p.blocks.map((b) => (b.changed ? { ...b, changed: false } : b));
    const rev: Revision = {
      id: uid(), pageId, rev: p.rev, at: Date.now(), by: settings().author, status: state,
      title: p.title, blocks: structuredClone(p.blocks), header: { ...p.header }, note
    };
    await db.revisions.put(rev);
  }
  putPage(pageId, patch);
  toast(state === 'issued' ? `Issued as Rev ${p.rev} — page locked` : `Status: ${statusLabel(state)}`);
}

export async function startNewRevision(pageId: ID) {
  const p = get().pages[pageId];
  const r = nextRev(p.rev);
  putPage(pageId, {
    rev: r, locked: false, status: 'draft',
    statusLog: [...p.statusLog, { state: 'draft', by: settings().author, at: Date.now(), rev: r, note: `Started Rev ${r}` }]
  });
  toast(`Started Rev ${r}. Rev ${p.rev} stays intact in History.`);
}

export const statusLabel = (s: StatusState) => ({ draft: 'Draft', check: 'For check', checked: 'Checked', issued: 'Issued' })[s];

export function sealPage(pageId: ID) {
  putPage(pageId, { sealed: { at: Date.now(), by: settings().author } });
  toast('Sealed. From now on only dated addenda can be added.');
}

// ------------------------------------------------------------------ blocks

/** Can this block be edited? Locked pages: no. Sealed pages: only blocks created after the seal. */
export function canEditBlock(page: Page, block?: Block | null) {
  if (page.locked) return false;
  if (page.sealed && (!block || block.createdAt <= page.sealed.at)) return false;
  if (block) {
    // A signature stamp locks everything above it (and itself).
    let sig = -1;
    page.blocks.forEach((b, i) => { if (b.type === 'stamp' && b.data.kind === 'signature' && b.data.by) sig = i; });
    if (sig >= 0 && page.blocks.findIndex((b) => b.id === block.id) <= sig) return false;
  }
  return true;
}

export function canEditPage(page: Page) {
  return !page.locked && !page.sealed;
}

function mutateBlocks(pageId: ID, fn: (blocks: Block[]) => Block[]) {
  const p = get().pages[pageId];
  if (!p) return;
  putPage(pageId, { blocks: fn(p.blocks) });
}

export function insertBlock(pageId: ID, afterId: ID | null, type: BlockType, data?: any, opts: { focus?: boolean; before?: boolean } = {}): ID {
  const p = get().pages[pageId];
  const b = makeBlock(type, data);
  if (p.locked) { lockedNotice(pageId); return ''; }
  if (p.sealed) {
    // Sealed pages accept only appended blocks.
    mutateBlocks(pageId, (bs) => [...bs, b]);
  } else {
    mutateBlocks(pageId, (bs) => {
      const i = afterId ? bs.findIndex((x) => x.id === afterId) : -1;
      const at = afterId == null ? (opts.before ? 0 : bs.length) : i + (opts.before ? 0 : 1);
      const out = bs.slice();
      out.splice(at < 0 ? bs.length : at, 0, b);
      return out;
    });
  }
  if (opts.focus !== false) setUI({ focusBlockId: b.id });
  return b.id;
}

export function insertBlocks(pageId: ID, afterId: ID | null, blocks: Block[]) {
  const p = get().pages[pageId];
  if (p.locked) { lockedNotice(pageId); return; }
  mutateBlocks(pageId, (bs) => {
    const i = afterId ? bs.findIndex((x) => x.id === afterId) : bs.length - 1;
    const out = bs.slice();
    out.splice(i + 1, 0, ...blocks);
    return out;
  });
}

/** Update a block's data (shallow merge or functional). Marks it changed for revision tracking. */
export function updateBlock<T = any>(pageId: ID, blockId: ID, patch: Partial<T> | ((d: T) => Partial<T>)) {
  const p = get().pages[pageId];
  if (!p) return;
  const b = p.blocks.find((x) => x.id === blockId);
  if (!b) return;
  if (!canEditBlock(p, b)) { lockedNotice(pageId); return; }
  const pt = typeof patch === 'function' ? (patch as any)(b.data) : patch;
  mutateBlocks(pageId, (bs) =>
    bs.map((x) => (x.id === blockId ? { ...x, data: { ...x.data, ...pt }, updatedAt: Date.now(), changed: p.statusLog.length > 0 ? true : x.changed } : x))
  );
}

/** Update block envelope fields (sources, wide, keepWhole, margin…). */
export function patchBlock(pageId: ID, blockId: ID, patch: Partial<Block>) {
  const p = get().pages[pageId];
  const b = p?.blocks.find((x) => x.id === blockId);
  if (!p || !b) return;
  if (!canEditBlock(p, b) && !('margin' in patch && !p.locked)) { lockedNotice(pageId); return; }
  mutateBlocks(pageId, (bs) => bs.map((x) => (x.id === blockId ? { ...x, ...patch, updatedAt: Date.now() } : x)));
}

export function replaceBlock(pageId: ID, blockId: ID, type: BlockType, data?: any) {
  const p = get().pages[pageId];
  const b = p.blocks.find((x) => x.id === blockId);
  if (!b || !canEditBlock(p, b)) { lockedNotice(pageId); return; }
  const nb = { ...makeBlock(type, data), id: blockId, sources: b.sources, createdAt: b.createdAt };
  mutateBlocks(pageId, (bs) => bs.map((x) => (x.id === blockId ? nb : x)));
  setUI({ focusBlockId: blockId });
}

export function removeBlock(pageId: ID, blockId: ID, opts: { focusPrev?: boolean; silent?: boolean } = {}) {
  const p = get().pages[pageId];
  const i = p.blocks.findIndex((x) => x.id === blockId);
  if (i < 0) return;
  if (!canEditBlock(p, p.blocks[i])) { lockedNotice(pageId); return; }
  const removed = p.blocks[i];
  mutateBlocks(pageId, (bs) => {
    const out = bs.filter((x) => x.id !== blockId);
    return out.length ? out : [makeBlock('text')];
  });
  if (opts.focusPrev) setUI({ focusBlockId: p.blocks[i - 1]?.id ?? null });
  if (!opts.silent && removed.type !== 'text') {
    toast('Block deleted', { action: { label: 'Undo', run: () => mutateBlocks(pageId, (bs) => { const o = bs.slice(); o.splice(i, 0, removed); return o; }) } });
  }
}

export function moveBlock(pageId: ID, blockId: ID, toIndex: number) {
  const p = get().pages[pageId];
  if (!canEditPage(p)) { lockedNotice(pageId); return; }
  mutateBlocks(pageId, (bs) => {
    const i = bs.findIndex((x) => x.id === blockId);
    if (i < 0) return bs;
    const out = bs.slice();
    const [b] = out.splice(i, 1);
    out.splice(Math.max(0, Math.min(out.length, toIndex)), 0, b);
    return out;
  });
}

export function moveBlockBy(pageId: ID, blockId: ID, delta: number) {
  const i = get().pages[pageId].blocks.findIndex((x) => x.id === blockId);
  moveBlock(pageId, blockId, i + delta);
}

/** Move (or copy) a block to another page, appended at the end. */
export function transferBlock(fromPageId: ID, blockId: ID, toPageId: ID, copy = false) {
  const b = get().pages[fromPageId].blocks.find((x) => x.id === blockId);
  if (!b) return;
  const to = get().pages[toPageId];
  if (to.locked) { lockedNotice(toPageId); return; }
  const nb = copy ? { ...structuredClone(b), id: uid() } : b;
  mutateBlocks(toPageId, (bs) => [...bs, nb]);
  if (!copy) removeBlock(fromPageId, blockId, { silent: true });
}

export function duplicateBlock(pageId: ID, blockId: ID) {
  const b = get().pages[pageId].blocks.find((x) => x.id === blockId)!;
  const nb = { ...structuredClone(b), id: uid(), createdAt: Date.now(), updatedAt: Date.now() };
  insertBlocks(pageId, blockId, [nb]);
}

export function restoreBlocks(pageId: ID, blocks: Block[], title?: string) {
  const p = get().pages[pageId];
  if (p.locked) { lockedNotice(pageId); return; }
  snapshotNow(pageId).then(() => {
    putPage(pageId, { blocks: structuredClone(blocks), ...(title != null ? { title } : {}) });
    toast('Restored. The previous state is kept in History.');
  });
}

// ------------------------------------------------------------------ comments

export function addComment(pageId: ID, text: string, blockId?: ID) {
  const c = { id: uid(), text, blockId, author: settings().author, at: Date.now() };
  putPage(pageId, (p) => ({ comments: [...p.comments, c] }), { touch: false });
  return c.id;
}

export function updateComment(pageId: ID, id: ID, patch: Partial<Page['comments'][number]>) {
  putPage(pageId, (p) => ({ comments: p.comments.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), { touch: false });
}

// ------------------------------------------------------------------ sources

export function addSource(src: Partial<Source> & { title: string }): ID {
  const now = Date.now();
  const s: Source = { id: uid(), vaultId: get().vaultId, kind: 'document', createdAt: now, updatedAt: now, ...src } as Source;
  set({ sources: { ...get().sources, [s.id]: s } });
  dirtySources.add(s.id);
  scheduleFlush();
  return s.id;
}

export function updateSource(id: ID, patch: Partial<Source>) {
  const s = get().sources[id];
  if (!s) return;
  set({ sources: { ...get().sources, [id]: { ...s, ...patch, updatedAt: Date.now() } } });
  dirtySources.add(id);
  scheduleFlush();
}

export async function deleteSource(id: ID) {
  const { [id]: _, ...rest } = get().sources;
  set({ sources: rest });
  await db.sources.delete(id);
}

// ------------------------------------------------------------------ files

const urlCache = new Map<ID, string>();

export async function putFile(file: Blob, name = 'file', extra: Partial<FileRec> = {}): Promise<ID> {
  const rec: FileRec = {
    id: uid(), vaultId: get().vaultId, name: (file as File).name || name, mime: file.type || 'application/octet-stream',
    size: file.size, blob: file, createdAt: Date.now(), ...extra
  };
  await db.files.put(rec);
  refreshStorage();
  return rec.id;
}

export const getFile = (id: ID) => db.files.get(id);

export async function fileUrl(id: ID): Promise<string | null> {
  if (urlCache.has(id)) return urlCache.get(id)!;
  const f = await db.files.get(id);
  if (!f) return null;
  const u = URL.createObjectURL(f.blob);
  urlCache.set(id, u);
  return u;
}

export async function updateFile(id: ID, patch: Partial<FileRec>) {
  await db.files.update(id, patch);
}

// ------------------------------------------------------------------ views & kinds

export function saveView(name: string, query: string): ID {
  const v: SavedView = { id: uid(), vaultId: get().vaultId, name, query };
  set({ views: [...get().views, v] });
  db.views.put(v);
  return v.id;
}

export function deleteView(id: ID) {
  set({ views: get().views.filter((v) => v.id !== id) });
  db.views.delete(id);
}

export function saveCustomKind(pageId: ID, name: string) {
  const p = get().pages[pageId];
  const k: CustomKind = { id: uid(), vaultId: get().vaultId, name, icon: 'Stamp', header: Object.keys(p.header), blocks: structuredClone(p.blocks) };
  set({ customKinds: [...get().customKinds, k] });
  db.kinds.put(k);
  toast(`Saved “${name}” as a page kind`);
}

// ------------------------------------------------------------------ install prompt

window.addEventListener?.('beforeinstallprompt', (e: any) => {
  e.preventDefault();
  set({ installPrompt: e });
});
