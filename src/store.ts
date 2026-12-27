import { create } from 'zustand';
import { db } from './db';
import type {
  Block, BlockType, CustomKind, FileRec, ID, Notebook, Page, PageKind, Revision, SavedView,
  Snapshot, Source, StatusState, StudyCard, Vault, VaultSettings
} from './types';
import { uid } from './util/id';
import { isoDate, longDate } from './util/dates';
import { makeBlock, cloneBlocks } from './blocks/defaults';
import { kindDef } from './kinds';
import { seedVault } from './seed';
import { classifyDbError, SCHEMA_VERSION } from './db';
import { safeBoot, clearCrash, errorText } from './boot';
import { claimWriter, type TabRole } from './tabs';
import { snapshotsToDrop } from './util/snapshots';
import { formerTitles, renameInBlock, titleKey } from './util/titles';
import { hashPin, isLegacyPin, PIN_LEN_KEY } from './features/settings/pin';

// ------------------------------------------------------------------ UI state

export type Route =
  | { name: 'page'; pageId: ID }
  | { name: 'library'; sourceId?: ID }
  | { name: 'scratch' }
  | { name: 'register'; notebookId?: ID; type?: string }
  | { name: 'actions'; notebookId?: ID }
  | { name: 'day'; date: string }
  | { name: 'notebook'; notebookId: ID }
  | { name: 'trash' }
  | { name: 'study' }
  | { name: 'templates' }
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
  newPageOpen: { notebookId?: ID; parentId?: ID | null; kind?: PageKind; fromJournal?: ID } | null;
  split: { kind: 'page'; pageId: ID } | { kind: 'pdf'; fileId: ID; page?: number; sourceId?: ID } | null;
  focusBlockId: ID | null; // block to focus (caret) after render
  flashBlockId: ID | null; // block to scroll to & highlight
  shortcutsOpen: boolean;
  compare: { pageId: ID; a: ID | 'current'; b: ID | 'current' } | null;
  historyPreview: { pageId: ID; snapshotId: ID } | null;
  printPageId: ID | null;
  penActive: boolean; // pen palette visible
  dialog: { name: 'find' } | { name: 'tags' } | { name: 'import' } | { name: 'card'; card: Pick<StudyCard, 'front' | 'back'> & Partial<StudyCard> } | null;
  locked: boolean; // app lock screen shown
}

export interface Toast {
  id: ID;
  text: string;
  tone?: 'ok' | 'warn' | 'err';
  action?: { label: string; run: () => void };
  /** Stays until dismissed or its action runs. */
  sticky?: boolean;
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
  cards: Record<ID, StudyCard>;
  recents: ID[];
  saveState: SaveState;
  storage: { usage: number; quota: number; persisted: boolean };
  online: boolean;
  installPrompt: any | null;
  toasts: Toast[];
  ui: UIState;
  /** Set when the database could not be opened; the app shows a boot error screen instead of the splash. */
  bootError: { kind: 'version' | 'storage'; message: string } | null;
  /** 'writer' owns the vault in this browser; 'reader' is a second tab (read-only); 'yielded' handed over to another tab. */
  tab: TabRole;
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
  dialog: null,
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
  cards: {},
  recents: [],
  saveState: 'saved',
  storage: { usage: 0, quota: 0, persisted: false },
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  installPrompt: null,
  toasts: [],
  ui: initialUI(),
  bootError: null,
  tab: 'writer'
}));

const get = useStore.getState;
const set = useStore.setState;

// ------------------------------------------------------------------ selectors

export const vault = () => get().vaults.find((v) => v.id === get().vaultId)!;
const DEFAULT_SETTINGS = defaultSettings();
export const settings = () => vault()?.settings ?? DEFAULT_SETTINGS;
export const useSettings = () => useStore((s) => s.vaults.find((v) => v.id === s.vaultId)?.settings ?? DEFAULT_SETTINGS);

export const vaultNotebooks = (s: AppState = get()) =>
  Object.values(s.notebooks).filter((n) => n.vaultId === s.vaultId && !n.trashed).sort((a, b) => a.order - b.order);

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

/** Pages by link title, rebuilt once per change of the pages map (every link on screen asks on every store change). */
let titleIndex: { pages: Record<ID, Page>; vaultId: ID; map: Map<string, Page> } | null = null;

/** The page a [[title]] points at. A page's current title wins; a title it used to have still finds it, because links in
 *  issued, sealed or signed blocks are never rewritten. */
export function findPageByTitle(title: string, s: AppState = get()): Page | undefined {
  if (titleIndex?.pages !== s.pages || titleIndex.vaultId !== s.vaultId) {
    const map = new Map<string, Page>();
    const live = vaultPages(s);
    const add = (t: string, p: Page) => { const k = titleKey(t); if (k && !map.has(k)) map.set(k, p); };
    live.forEach((p) => add(p.title, p));
    live.forEach((p) => formerTitles(p).forEach((t) => add(t, p)));
    titleIndex = { pages: s.pages, vaultId: s.vaultId, map };
  }
  return titleIndex.map.get(titleKey(title));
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
/** What the last history snapshot of a page held. The object identities of title/blocks/header answer "did anything
 *  move since?" on every 350 ms flush without serialising the page; the hash is computed only when it is needed. */
interface SnapMark { at: number; title: string; blocks: Block[]; header: Record<string, string>; hash?: string }
const lastSnapshot: Record<ID, SnapMark> = {};
const SNAPSHOT_EVERY = 45_000;
const markOf = (p: Page, at: number): SnapMark => ({ at, title: p.title, blocks: p.blocks, header: p.header });
const sameObjects = (m: SnapMark, p: Page) => m.title === p.title && m.blocks === p.blocks && m.header === p.header;
const hashOf = (m: SnapMark) => (m.hash ??= JSON.stringify([m.title, m.blocks, m.header]));

function scheduleFlush() {
  set({ saveState: 'saving' });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 350);
}

let saveErrorShown = false;
let retryTimer: any = null;
let persistAsked = false;

export async function flush() {
  const s = get();
  if (s.tab !== 'writer') { dirtyPages.clear(); dirtyNotebooks.clear(); dirtySources.clear(); set({ saveState: 'saved' }); return; }
  const pageIds = [...dirtyPages], nbIds = [...dirtyNotebooks], srcIds = [...dirtySources];
  if (!pageIds.length && !nbIds.length && !srcIds.length) { set({ saveState: 'saved' }); return; }
  try {
    const pages = pageIds.map((id) => s.pages[id]).filter(Boolean);
    const nbs = nbIds.map((id) => s.notebooks[id]).filter(Boolean);
    const srcs = srcIds.map((id) => s.sources[id]).filter(Boolean);
    dirtyPages.clear(); dirtyNotebooks.clear(); dirtySources.clear();
    await db.transaction('rw', db.pages, db.notebooks, db.sources, db.snapshots, async () => {
      if (pages.length) await db.pages.bulkPut(pages);
      if (nbs.length) await db.notebooks.bulkPut(nbs);
      if (srcs.length) await db.sources.bulkPut(srcs);
      for (const p of pages) await maybeSnapshot(p);
    });
    set({ saveState: 'saved' });
    saveErrorShown = false;
    if (!persistAsked) { persistAsked = true; autoPersist(); }
  } catch (e) {
    console.error('[UniNote] save failed', e);
    // Keep the edits queued so the next flush retries them; nothing in memory is lost.
    pageIds.forEach((id) => dirtyPages.add(id));
    nbIds.forEach((id) => dirtyNotebooks.add(id));
    srcIds.forEach((id) => dirtySources.add(id));
    set({ saveState: 'error' });
    if (!saveErrorShown) {
      saveErrorShown = true;
      const quota = /quota|QuotaExceeded|full/i.test(errorText(e));
      toast(quota ? 'Could not save — this device is out of storage space. Free space or export a backup now.' : 'Could not save: ' + errorText(e), {
        tone: 'err', sticky: true, action: { label: 'Back up now', run: () => navigate({ name: 'settings' }) }
      });
    }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(flush, 15_000);
  }
}

/** Ask the browser to keep this origin's data once, after the first real save (silent on Chrome; a prompt on Firefox). */
async function autoPersist() {
  try {
    if (get().storage.persisted) return;
    const key = 'uninote.persist.asked';
    const last = Number(localStorage.getItem(key) ?? 0);
    if (Date.now() - last < 7 * 864e5) return;
    localStorage.setItem(key, String(Date.now()));
    await requestPersist();
  } catch { /* ignore */ }
}

async function maybeSnapshot(p: Page, force = false) {
  const last = lastSnapshot[p.id];
  // Cheap checks first: the same objects as the last snapshot, or still inside the snapshot interval — no serialising.
  if (last && sameObjects(last, p)) return;
  if (!force && last && Date.now() - last.at < SNAPSHOT_EVERY) return;
  const mark = markOf(p, Date.now());
  if (last && hashOf(last) === hashOf(mark)) {
    // Same content under new objects (e.g. an edit undone): remember the identities so the next flush is O(1).
    lastSnapshot[p.id] = { ...mark, at: last.at, hash: last.hash };
    return;
  }
  lastSnapshot[p.id] = mark;
  const snap: Snapshot = {
    id: uid(), pageId: p.id, at: Date.now(), title: p.title,
    blocks: structuredClone(p.blocks), header: { ...p.header }, author: settings().author
  };
  await db.snapshots.put(snap);
  await thinSnapshots(p.id);
}

/** Apply the history thinning policy (see util/snapshots.ts) to one page. Runs inside the flush transaction. */
async function thinSnapshots(pageId: ID) {
  const all = await db.snapshots.where('pageId').equals(pageId).toArray();
  const drop = snapshotsToDrop(all);
  if (drop.length) await db.snapshots.bulkDelete(drop);
}

/** Remove snapshots, revisions and now-orphaned files that belonged to deleted pages. */
export async function purgeHistoryFor(pageIds: ID[]) {
  if (!pageIds.length) return;
  await db.snapshots.where('pageId').anyOf(pageIds).delete();
  await db.revisions.where('pageId').anyOf(pageIds).delete();
}

/** Every file id referenced by pages (trashed ones too: they can be restored), sources and custom kinds in the current vault. */
export function referencedFileIds(s: AppState = get()): Set<ID> {
  const ids = new Set<ID>();
  const scan = (blocks: Block[]) => {
    for (const b of blocks) {
      const d = b.data ?? {};
      if (d.fileId) ids.add(d.fileId);
      if (Array.isArray(d.fileIds)) d.fileIds.forEach((x: ID) => ids.add(x));
      if (b.type === 'sketch' && d.bg) ids.add(d.bg);
    }
  };
  for (const p of Object.values(s.pages)) if (p.vaultId === s.vaultId) scan(p.blocks);
  for (const src of Object.values(s.sources)) if (src.vaultId === s.vaultId && src.fileId) ids.add(src.fileId);
  for (const k of s.customKinds) if (k.vaultId === s.vaultId) scan(k.blocks);
  return ids;
}

/** Delete files in this vault that no page, source or kind references any more. Returns bytes freed. */
export async function purgeOrphanFiles(): Promise<number> {
  const live = referencedFileIds();
  // Files referenced by revisions and snapshots stay too (history must restore).
  const livePages = Object.values(get().pages).filter((p) => p.vaultId === get().vaultId).map((p) => p.id);
  const hist = [...(await db.revisions.where('pageId').anyOf(livePages).toArray()), ...(await db.snapshots.where('pageId').anyOf(livePages).toArray())];
  for (const h of hist) for (const b of h.blocks) { const d: any = b.data ?? {}; if (d.fileId) live.add(d.fileId); if (Array.isArray(d.fileIds)) d.fileIds.forEach((x: ID) => live.add(x)); if (b.type === 'sketch' && d.bg) live.add(d.bg); }
  const all = await db.files.where('vaultId').equals(get().vaultId).toArray();
  const dead = all.filter((f) => !live.has(f.id));
  let bytes = 0;
  for (const f of dead) bytes += f.size;
  if (dead.length) await db.files.bulkDelete(dead.map((f) => f.id));
  for (const f of dead) revokeFileUrl(f.id);
  refreshStorage();
  return bytes;
}

/** Permanently delete trashed pages (and trashed notebooks) with their history, then drop orphaned files. */
async function purgeTrashed(pageIds: ID[], notebookIds: ID[]): Promise<{ pages: number; bytes: number }> {
  if (!canWrite()) return { pages: 0, bytes: 0 };
  await flush();
  const s = get();
  const ids = pageIds.filter((id) => s.pages[id]?.trashed);
  const nbs = notebookIds.filter((id) => s.notebooks[id]?.trashed);
  const pages = { ...s.pages }, notebooks = { ...s.notebooks };
  ids.forEach((id) => { delete pages[id]; delete lastSnapshot[id]; });
  nbs.forEach((id) => delete notebooks[id]);
  set({ pages, notebooks });
  await db.pages.bulkDelete(ids);
  await db.notebooks.bulkDelete(nbs);
  await purgeHistoryFor(ids);
  const bytes = await purgeOrphanFiles();
  return { pages: ids.length, bytes };
}

export const trashedPages = (s: AppState = get()) => Object.values(s.pages).filter((p) => p.vaultId === s.vaultId && p.trashed);
export const trashedNotebooks = (s: AppState = get()) => Object.values(s.notebooks).filter((n) => n.vaultId === s.vaultId && n.trashed);

export const emptyTrash = () => purgeTrashed(trashedPages().map((p) => p.id), trashedNotebooks().map((n) => n.id));

/** Delete one trashed page for good. */
export const deletePageForever = (id: ID) => purgeTrashed([id], []);

/** Delete a trashed notebook for good, with every trashed page that belongs to it. */
export const deleteNotebookForever = (id: ID) => purgeTrashed(trashedPages().filter((p) => p.notebookId === id).map((p) => p.id), [id]);

/** Keep the state a page had before its first edit this session, so nothing written earlier is lost. */
function baselineSnapshot(p: Page) {
  // Only the identities are captured on the keystroke; the comparison with stored history (and the hash) runs
  // when the query resolves, off the editing path.
  const mark = markOf(p, 0);
  lastSnapshot[p.id] = mark;
  db.snapshots.where('pageId').equals(p.id).sortBy('at').then((all) => {
    const last = all.at(-1);
    if (last && JSON.stringify([last.title, last.blocks, last.header]) === hashOf(mark)) return;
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

const anyDirty = () => dirtyPages.size > 0 || dirtyNotebooks.size > 0 || dirtySources.size > 0;
window.addEventListener?.('beforeunload', () => { if (anyDirty()) flush(); });
// Mobile browsers rarely fire beforeunload; flushing when the tab is hidden is the reliable path.
document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'hidden' && anyDirty()) flush(); });

// ------------------------------------------------------------------ init

export async function init() {
  try {
    await db.open();
    let vaults = await db.vaults.toArray();
    if (!vaults.length) {
      const v: Vault = { id: uid(), name: 'Work', createdAt: Date.now(), settings: defaultSettings() };
      await db.vaults.put(v);
      await db.meta.put({ key: 'vaultId', value: v.id });
      await db.meta.put({ key: 'schemaVersion', value: SCHEMA_VERSION });
      vaults = [v];
      await createSystemNotebooks(v.id);
      await seedVault(v.id);
    }
    await migrateSettings(vaults);
    const role = await claimWriter();
    const vaultId = (await db.meta.get('vaultId'))?.value ?? vaults[0].id;
    await loadVault(vaults, vaultId);
    if (role === 'writer') setTimeout(clearCrash, 20_000);
  } catch (e) {
    console.error('[UniNote] could not open the database', e);
    set({ bootError: classifyDbError(e), ready: false });
    return;
  }

  window.addEventListener('online', () => set({ online: true }));
  window.addEventListener('offline', () => set({ online: false }));
  // Not needed for first paint: the storage estimate waits for an idle moment.
  whenIdle(() => { refreshStorage(); });
}

const whenIdle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 0));

/** One-off data migrations that need the app (not just Dexie): hash plain-text PINs from the prototype. */
async function migrateSettings(vaults: Vault[]) {
  for (const v of vaults) {
    const pin = v.settings.lockPin;
    if (isLegacyPin(pin)) {
      try { localStorage.setItem(PIN_LEN_KEY + ':' + v.id, String(pin!.length)); } catch { /* ignore */ }
      const hashed = await hashPin(pin!);
      const nv = { ...v, settings: { ...v.settings, lockPin: hashed } };
      await db.vaults.put(nv);
      Object.assign(v, nv);
    }
  }
}

async function createSystemNotebooks(vaultId: ID) {
  const now = Date.now();
  await db.notebooks.bulkPut([
    { id: uid(), vaultId, title: 'Scratch', icon: '⚡', color: 'amber', order: -2, createdAt: now, updatedAt: now, system: 'scratch' },
    { id: uid(), vaultId, title: 'Journal', icon: '📅', color: 'blue', order: -1, createdAt: now, updatedAt: now, system: 'journal' }
  ]);
}

async function loadVault(vaults: Vault[], vaultId: ID) {
  // Everything first paint needs in one round trip — the last page too, so the route is set in the same tick as
  // ready: true and the app renders once, straight onto that page.
  const [nbs, pages, sources, views, kinds, cards, recents, lastMeta] = await Promise.all([
    db.notebooks.where('vaultId').equals(vaultId).toArray(),
    db.pages.where('vaultId').equals(vaultId).toArray(),
    db.sources.where('vaultId').equals(vaultId).toArray(),
    db.views.where('vaultId').equals(vaultId).toArray(),
    db.kinds.where('vaultId').equals(vaultId).toArray(),
    db.cards.where('vaultId').equals(vaultId).toArray(),
    db.meta.get('recents:' + vaultId),
    db.meta.get('lastPage:' + vaultId)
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
    cards: Object.fromEntries(cards.map((c) => [c.id, c])),
    recents: recents?.value ?? [],
    ready: true
  });
  // A rename interrupted by closing the tab: finish it now.
  for (const p of vaultPages()) if (p.renamedFrom !== undefined) pendingRenames.add(p.id);
  commitRenames();
  // Open the last page used, or today's Journal.
  const last = safeBoot ? undefined : lastMeta?.value;
  const target = last && get().pages[last] && !get().pages[last].trashed ? last : ensureJournal(isoDate());
  // Principle 1: a blinking cursor within two seconds — focus the last writable block of the page we open on.
  const tp = get().pages[target];
  const focusable = tp && !tp.locked ? [...tp.blocks].reverse().find((b) => ['text', 'checklist', 'callout', 'quote'].includes(b.type))?.id ?? null : null;
  setUI({ route: { name: 'page', pageId: target }, back: [], focusBlockId: focusable });
  if (safeBoot) toast('UniNote opened on the Journal because the last launch crashed. Your notes are intact.', { tone: 'warn', sticky: true, action: { label: 'OK', run: () => {} } });
  void v;
}

export async function switchVault(vaultId: ID) {
  await flush();
  await db.meta.put({ key: 'vaultId', value: vaultId });
  await loadVault(get().vaults, vaultId);
}

export async function createVault(name: string) {
  if (!canWrite()) return;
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
  commitRenames();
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
  commitRenames();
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
  set({ toasts: [...get().toasts.filter((x) => !(x.sticky && x.text === text)), t] });
  if (!opts.sticky) setTimeout(() => set({ toasts: get().toasts.filter((x) => x.id !== t.id) }), opts.action ? 6000 : 3200);
  return t.id;
}

export function dismissToast(id: ID) {
  set({ toasts: get().toasts.filter((x) => x.id !== id) });
}

// ------------------------------------------------------------------ settings

export function updateSettings(patch: Partial<VaultSettings>) {
  if (!canWrite()) return;
  const v = vault();
  const nv = { ...v, settings: { ...v.settings, ...patch } };
  set({ vaults: get().vaults.map((x) => (x.id === v.id ? nv : x)) });
  db.vaults.put(nv);
}

// ------------------------------------------------------------------ notebooks

export function createNotebook(title: string, icon = '📘', color = 'blue'): ID {
  if (!canWrite()) return '';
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
  if (!nb || !canWrite()) return;
  set({ notebooks: { ...get().notebooks, [id]: { ...nb, ...patch, updatedAt: Date.now() } } });
  dirtyNotebooks.add(id);
  scheduleFlush();
}

/** Move a notebook and all its pages to the trash. Reversible until the trash is emptied. */
export function deleteNotebook(id: ID) {
  const nb = get().notebooks[id];
  if (!nb || nb.system || !canWrite()) return;
  const pages = vaultPages().filter((p) => p.notebookId === id);
  updateNotebook(id, { trashed: true });
  pages.forEach((p) => putPage(p.id, { trashed: true, trashedAt: Date.now(), trashedWith: id }, { touch: false }));
  leaveTrashed();
  toast(`Moved “${nb.title}” to trash`, { action: { label: 'Undo', run: () => restoreNotebook(id) } });
}

/** Bring a notebook back with the pages that were trashed along with it (pages trashed earlier stay in the trash). */
export function restoreNotebook(id: ID) {
  if (!get().notebooks[id]?.trashed || !canWrite()) return;
  updateNotebook(id, { trashed: undefined });
  trashedPages().filter((p) => p.trashedWith === id)
    .forEach((p) => putPage(p.id, { trashed: false, trashedAt: undefined, trashedWith: undefined }, { touch: false }));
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
  props?: Record<string, string>;
  tags?: string[];
  /** Imported notes keep their own dates. */
  createdAt?: number;
  updatedAt?: number;
}

export function createPage(o: NewPageOpts): ID {
  if (!canWrite()) return '';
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
    createdAt: o.createdAt ?? now,
    updatedAt: o.updatedAt ?? o.createdAt ?? now,
    blocks,
    header,
    props: o.props ?? {},
    tags: o.tags ?? [],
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
let readOnlyWarned = 0;
/** True when this tab may write. Read-only tabs get one warning per 5 s. */
export function canWrite(): boolean {
  if (get().tab === 'writer') return true;
  if (Date.now() - readOnlyWarned > 5000) { readOnlyWarned = Date.now(); toast('UniNote is open in another tab. Use that tab, or take over from the banner.', { tone: 'warn' }); }
  return false;
}

export function putPage(id: ID, patch: Partial<Page> | ((p: Page) => Partial<Page>), opts: { touch?: boolean } = {}) {
  const p = get().pages[id];
  if (!p || !canWrite()) return;
  const pp = typeof patch === 'function' ? patch(p) : patch;
  if (!lastSnapshot[id] && ('blocks' in pp || 'title' in pp || 'header' in pp)) baselineSnapshot(p);
  const np = { ...p, ...pp, updatedAt: opts.touch === false ? p.updatedAt : Date.now() };
  // The title changes one keystroke at a time; links are rewritten once, when the rename is finished (commitRenames).
  if (np.title !== p.title && !('renamedFrom' in pp)) {
    np.renamedFrom = p.renamedFrom ?? p.title;
    pendingRenames.add(id);
  }
  set({ pages: { ...get().pages, [id]: np } });
  dirtyPages.add(id);
  scheduleFlush();
}

const pendingRenames = new Set<ID>();

/** Finish pending renames: [[links]] and @Page.name references in other blocks follow the page to its new title. Blocks
 *  that must not change (issued, sealed, signed) keep the old text, which still resolves through `aliases`. */
export function commitRenames() {
  if (!pendingRenames.size || get().tab !== 'writer') return;
  for (const id of [...pendingRenames]) {
    const p = get().pages[id];
    const old = p?.renamedFrom;
    if (!p || old === undefined) { pendingRenames.delete(id); continue; }
    const to = p.title.trim();
    if (!to && old.trim()) continue; // title cleared but nothing typed yet: the old name keeps working meanwhile
    pendingRenames.delete(id);
    if (!old.trim() || old.trim() === to) { putPage(id, { renamedFrom: undefined }, { touch: false }); continue; }
    const others = vaultPages().filter((x) => x.id !== id);
    const taken = (t: string) => others.some((x) => titleKey(x.title) === titleKey(t));
    // Two pages with one title: a rewritten link could end up on the wrong one, so leave the text alone.
    if (!taken(old) && !taken(to)) {
      for (const q of vaultPages()) {
        if (q.locked) continue;
        let changed = false;
        const blocks = q.blocks.map((b) => {
          const nb = renameInBlock(b, get().pages[id], old, to, others);
          if (nb === b || !canEditBlock(q, b)) return b;
          changed = true;
          return nb;
        });
        if (changed) putPage(q.id, { blocks }, { touch: false });
      }
    }
    const aliases = [...new Set([...(p.aliases ?? []), old.trim()])].filter((a) => titleKey(a) !== titleKey(to)).slice(-20);
    putPage(id, { renamedFrom: undefined, aliases: aliases.length ? aliases : undefined }, { touch: false });
  }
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

export function trashPage(id: ID, message?: string) {
  const p = get().pages[id];
  if (!p || !canWrite()) return;
  const kids = vaultPages().filter((x) => x.parentId === id);
  putPage(id, { trashed: true, trashedAt: Date.now(), trashedKids: kids.length ? kids.map((k) => k.id) : undefined }, { touch: false });
  kids.forEach((k) => putPage(k.id, { parentId: p.parentId }, { touch: false }));
  leaveTrashed();
  toast(message ?? `Moved “${p.title || 'Untitled'}” to trash`, { action: { label: 'Undo', run: () => restorePage(id) } });
}

/** Bring a page back to where it was: its notebook returns too if that was deleted, and its sub-pages are re-attached. */
export function restorePage(id: ID) {
  const p = get().pages[id];
  if (!p?.trashed || !canWrite()) return;
  if (get().notebooks[p.notebookId]?.trashed) updateNotebook(p.notebookId, { trashed: undefined });
  const notebookId = get().notebooks[p.notebookId] ? p.notebookId : systemNotebook('scratch').id;
  const parent = p.parentId ? get().pages[p.parentId] : undefined;
  const parentId = parent && !parent.trashed && parent.notebookId === notebookId ? parent.id : null;
  putPage(id, { trashed: false, trashedAt: undefined, trashedWith: undefined, trashedKids: undefined, notebookId, parentId }, { touch: false });
  for (const kid of p.trashedKids ?? []) {
    const k = get().pages[kid];
    // Only sub-pages that are still where trashing left them; one the user has since moved stays put.
    if (k && !k.trashed && k.notebookId === notebookId && (k.parentId ?? null) === (p.parentId ?? null)) putPage(kid, { parentId: id }, { touch: false });
  }
}

/** Is this route still showing something that exists? */
function routeAlive(r: Route) {
  if (r.name === 'page') return !!get().pages[r.pageId] && !get().pages[r.pageId].trashed;
  if ('notebookId' in r && r.notebookId) return !!get().notebooks[r.notebookId] && !get().notebooks[r.notebookId].trashed;
  return true;
}

/** Step away from anything on screen that has just been trashed. */
export function leaveTrashed() {
  const { split, route } = get().ui;
  if (split?.kind === 'page' && !routeAlive({ name: 'page', pageId: split.pageId })) setUI({ split: null });
  if (!routeAlive(route)) goBackOrJournal();
}

function goBackOrJournal() {
  const prev = get().ui.back.filter(routeAlive).at(-1);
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

export function lockedNotice(pageId: ID) {
  const p = get().pages[pageId];
  if (p.sealed && !p.locked) {
    toast('This record is sealed. Add a dated addendum at the bottom instead.', { tone: 'warn' });
    return;
  }
  toast(`Rev ${p.rev} is issued and locked.`, { tone: 'warn', action: { label: `Start Rev ${nextRev(p.rev)}`, run: () => startNewRevision(pageId) } });
}

/** A → B … Z → AA → AB (spreadsheet-style), so a page can be revised more than 26 times. */
export function nextRev(r: string): string {
  const s = (r || 'A').toUpperCase().replace(/[^A-Z]/g, '') || 'A';
  const chars = s.split('');
  let i = chars.length - 1;
  while (i >= 0) {
    if (chars[i] === 'Z') { chars[i] = 'A'; i--; }
    else { chars[i] = String.fromCharCode(chars[i].charCodeAt(0) + 1); return chars.join(''); }
  }
  return 'A' + chars.join('');
}

/** Index of the last signed signature stamp on the page (everything at or above it is locked), or -1. */
export function signatureIndex(page: Page): number {
  let sig = -1;
  page.blocks.forEach((b, i) => { if (b.type === 'stamp' && b.data.kind === 'signature' && b.data.by) sig = i; });
  return sig;
}

export async function setStatus(pageId: ID, state: StatusState, note?: string) {
  const p = get().pages[pageId];
  const ev = { state, by: settings().author, at: Date.now(), rev: p.rev, note };
  const patch: Partial<Page> = { status: state, statusLog: [...p.statusLog, ev] };
  if (state === 'issued') {
    patch.locked = true;
    patch.blocks = p.blocks.map((b) => {
      const nb = b.changed ? { ...b, changed: false } : b;
      if (nb.type === 'calc' && nb.data?.ripple) { const { ripple: _r, ...rest } = nb.data; return { ...nb, data: rest }; }
      return nb;
    });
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
    const sig = signatureIndex(page);
    if (sig >= 0 && page.blocks.findIndex((b) => b.id === block.id) <= sig) return false;
  }
  return true;
}

export function canEditPage(page: Page) {
  return !page.locked && !page.sealed;
}

// ------------------------------------------------------------------ undo / redo (block operations)
//
// One stack covers everything done to a page's blocks: typing, inserting, deleting, moving, duplicating, turning a block
// into another kind, data edits in tables/sketches, restores. Text fields inside blocks use it too (editor/undo.ts):
// their values are written by React, which the browser's own undo cannot follow. Consecutive edits to one block within a
// short window are merged so an undo removes a whole gesture or phrase, not one keystroke.

export interface UndoEntry { pageId: ID; before: Block[]; after: Block[]; label: string; at: number; start: number; blockId?: ID; /** no later edit merges into this entry */ closed?: boolean }
const UNDO_MAX = 300;
const COALESCE_MS = 1500;
/** A run of typing without a pause still breaks into steps of about this length. */
const COALESCE_SPAN_MS = 4000;
const undoStack: UndoEntry[] = [];
const redoStack: UndoEntry[] = [];
let applyingHistory = false;
let grouping = false;

interface MutateOpts { touch?: boolean; /** false: do not record (bookkeeping writes); string: entry label */ undo?: string | false; /** merge with the previous entry for the same block */ coalesce?: boolean; blockId?: ID }

function mutateBlocks(pageId: ID, fn: (blocks: Block[]) => Block[], opts: MutateOpts = {}) {
  const p = get().pages[pageId];
  if (!p) return;
  const before = p.blocks;
  const after = fn(before);
  putPage(pageId, { blocks: after }, { touch: opts.touch });
  if (applyingHistory || opts.undo === false || opts.touch === false || after === before) return;
  const label = opts.undo ?? 'Edit';
  const last = undoStack[undoStack.length - 1];
  const now = Date.now();
  if (opts.coalesce && last && !last.closed && now - last.start < COALESCE_SPAN_MS && last.pageId === pageId && last.label === label && last.blockId === opts.blockId && now - last.at < COALESCE_MS) {
    last.after = after;
    last.at = now;
  } else {
    undoStack.push({ pageId, before, after, label, at: now, start: now, blockId: opts.blockId });
    if (!grouping && undoStack.length > UNDO_MAX) undoStack.shift();
  }
  redoStack.length = 0;
}

/** The next edit starts a new undo step instead of merging with the last one. */
export function breakUndo() {
  const last = undoStack[undoStack.length - 1];
  if (last) last.closed = true;
}

/** Run several block writes to one page as a single undo step. */
export function groupUndo<T>(label: string, fn: () => T): T {
  if (grouping) return fn();
  breakUndo();
  const mark = undoStack.length;
  grouping = true;
  try { return fn(); } finally {
    grouping = false;
    const made = undoStack.splice(mark);
    if (made.length && made.every((e) => e.pageId === made[0].pageId)) {
      undoStack.push({ ...made[0], after: made[made.length - 1].after, at: Date.now(), label, blockId: undefined, closed: true });
    } else undoStack.push(...made);
    while (undoStack.length > UNDO_MAX) undoStack.shift();
  }
}

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export const undoLabel = () => undoStack[undoStack.length - 1]?.label;
export const redoLabel = () => redoStack[redoStack.length - 1]?.label;

function applyEntry(e: UndoEntry, blocks: Block[], stay = false): boolean {
  const p = get().pages[e.pageId];
  if (!p || p.trashed) { toast('That page no longer exists', { tone: 'warn' }); return false; }
  if (p.locked) { lockedNotice(e.pageId); return false; }
  if (p.sealed && e.at <= p.sealed.at) { lockedNotice(e.pageId); return false; } // what was sealed stays as it was
  if (!canWrite()) return false;
  applyingHistory = true;
  try { putPage(e.pageId, { blocks }); } finally { applyingHistory = false; }
  if (!stay && currentPageId() !== e.pageId) navigate({ name: 'page', pageId: e.pageId });
  return true;
}

interface StepOpts {
  /** Only step through entries of this page (Ctrl+Z while writing must not jump to another page). */
  pageId?: ID;
  /** No toast: the change is visible at the caret. */
  quiet?: boolean;
  /** Do not open the page that changed (undoing a change to many pages). */
  stay?: boolean;
}

/** Take the newest entry off a stack. Entries hold one page's blocks, so each page's steps can be taken on their own. */
function takeEntry(stack: UndoEntry[], pageId?: ID): UndoEntry | undefined {
  if (!pageId) return stack.pop();
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i].pageId === pageId) return stack.splice(i, 1)[0];
  return undefined;
}

/** Step back one entry. Returns the label that was undone, or null. */
export function undo(opts: StepOpts = {}): string | null {
  const e = takeEntry(undoStack, opts.pageId);
  if (!e) { if (!opts.quiet) toast('Nothing to undo'); return null; }
  if (!applyEntry(e, e.before, opts.stay)) { undoStack.push(e); return null; }
  e.closed = true;
  redoStack.push(e);
  if (!opts.quiet) toast(`Undid: ${e.label}`, { action: { label: 'Redo', run: () => { redo(); } } });
  return e.label;
}

/** Re-apply the last undone entry (Ctrl+Shift+Z / Ctrl+Y). */
export function redo(opts: StepOpts = {}): string | null {
  const e = takeEntry(redoStack, opts.pageId);
  if (!e) { if (!opts.quiet) toast('Nothing to redo'); return null; }
  if (!applyEntry(e, e.after)) { redoStack.push(e); return null; }
  undoStack.push(e);
  if (!opts.quiet) toast(`Redid: ${e.label}`);
  return e.label;
}

/** Test/debug hook: clear both stacks. */
export function clearHistoryStacks() { undoStack.length = 0; redoStack.length = 0; }

/** Sealed pages accept only dated addenda at the bottom: blocks added after the seal are preceded by an addendum stamp
 *  unless one was added in the last half hour (several blocks make up one addendum). */
function addendumStamp(p: Page): Block[] {
  const recent = p.blocks.some((x) => x.type === 'stamp' && x.data?.kind === 'addendum' && x.createdAt >= p.sealed!.at && Date.now() - x.createdAt < 30 * 60_000);
  return recent ? [] : [makeBlock('stamp', { kind: 'addendum', at: Date.now(), by: settings().author })];
}

export function insertBlock(pageId: ID, afterId: ID | null, type: BlockType, data?: any, opts: { focus?: boolean; before?: boolean } = {}): ID {
  const p = get().pages[pageId];
  const b = makeBlock(type, data);
  if (p.locked) { lockedNotice(pageId); return ''; }
  if (p.sealed) {
    const stamp = type === 'stamp' && data?.kind === 'addendum' ? [] : addendumStamp(p);
    mutateBlocks(pageId, (bs) => [...bs, ...stamp, b], { undo: 'Add block' });
  } else {
    const i = afterId ? p.blocks.findIndex((x) => x.id === afterId) : -1;
    const at = afterId == null ? (opts.before ? 0 : p.blocks.length) : i + (opts.before ? 0 : 1);
    const sig = signatureIndex(p);
    if (sig >= 0 && (at < 0 ? p.blocks.length : at) <= sig) { toast('Everything above the signature is locked. Add below it.', { tone: 'warn' }); return ''; }
    mutateBlocks(pageId, (bs) => {
      const out = bs.slice();
      out.splice(at < 0 ? bs.length : at, 0, b);
      return out;
    }, { undo: 'Add block' });
  }
  if (opts.focus !== false) setUI({ focusBlockId: b.id });
  return b.id;
}

export function insertBlocks(pageId: ID, afterId: ID | null, blocks: Block[]) {
  const p = get().pages[pageId];
  if (p.locked) { lockedNotice(pageId); return; }
  if (p.sealed) {
    mutateBlocks(pageId, (bs) => [...bs, ...addendumStamp(p), ...blocks], { undo: blocks.length === 1 ? 'Add block' : 'Add blocks' });
    return;
  }
  const sig = signatureIndex(p);
  if (sig >= 0) {
    const i = afterId ? p.blocks.findIndex((x) => x.id === afterId) : p.blocks.length - 1;
    if (i < sig) { toast('Everything above the signature is locked. Add below it.', { tone: 'warn' }); return; }
  }
  mutateBlocks(pageId, (bs) => {
    const i = afterId ? bs.findIndex((x) => x.id === afterId) : bs.length - 1;
    const out = bs.slice();
    out.splice(i + 1, 0, ...blocks);
    return out;
  }, { undo: blocks.length === 1 ? 'Add block' : 'Add blocks' });
}

/** Replace a page's blocks in one undo step. Callers check canEditBlock for the blocks they touch. */
export function rewriteBlocks(pageId: ID, label: string, fn: (blocks: Block[]) => Block[]): boolean {
  const p = get().pages[pageId];
  if (!p || !canWrite()) return false;
  if (p.locked) { lockedNotice(pageId); return false; }
  breakUndo();
  mutateBlocks(pageId, fn, { undo: label });
  breakUndo();
  return true;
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
    bs.map((x) => (x.id === blockId ? { ...x, data: { ...x.data, ...pt }, updatedAt: Date.now(), changed: p.statusLog.length > 0 ? true : x.changed } : x)),
    { undo: `Edit ${b.type}`, coalesce: true, blockId }
  );
}

/** Update block envelope fields (sources, wide, keepWhole, margin…). */
/** `touch: false` keeps the page's updatedAt (bookkeeping writes such as cached ref values or ripple marks). */
export function patchBlock(pageId: ID, blockId: ID, patch: Partial<Block>, opts: { touch?: boolean } = {}) {
  const p = get().pages[pageId];
  const b = p?.blocks.find((x) => x.id === blockId);
  if (!p || !b) return;
  if (!canEditBlock(p, b) && !('margin' in patch && !p.locked)) { lockedNotice(pageId); return; }
  mutateBlocks(pageId, (bs) => bs.map((x) => (x.id === blockId ? { ...x, ...patch, updatedAt: opts.touch === false ? x.updatedAt : Date.now() } : x)), { ...opts, undo: 'margin' in patch ? 'Margin ink' : 'sources' in patch ? 'Source' : 'Block setting', coalesce: 'margin' in patch, blockId });
}

export function replaceBlock(pageId: ID, blockId: ID, type: BlockType, data?: any) {
  const p = get().pages[pageId];
  const b = p.blocks.find((x) => x.id === blockId);
  if (!b || !canEditBlock(p, b)) { lockedNotice(pageId); return; }
  const nb = { ...makeBlock(type, data), id: blockId, sources: b.sources, createdAt: b.createdAt };
  mutateBlocks(pageId, (bs) => bs.map((x) => (x.id === blockId ? nb : x)), { undo: `Turn into ${type}` });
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
  }, { undo: `Delete ${removed.type}` });
  if (opts.focusPrev) setUI({ focusBlockId: p.blocks[i - 1]?.id ?? null });
  if (!opts.silent && removed.type !== 'text') {
    toast('Block deleted', { action: { label: 'Undo', run: () => { if (undoLabel() === `Delete ${removed.type}`) undo(); else mutateBlocks(pageId, (bs) => { const o = bs.slice(); o.splice(i, 0, removed); return o; }, { undo: 'Restore block' }); } } });
  }
}

export function moveBlock(pageId: ID, blockId: ID, toIndex: number) {
  const p = get().pages[pageId];
  if (!canEditPage(p)) { lockedNotice(pageId); return; }
  const blk = p.blocks.find((x) => x.id === blockId);
  if (!blk || !canEditBlock(p, blk)) { lockedNotice(pageId); return; }
  const sig = signatureIndex(p);
  if (sig >= 0 && Math.max(0, Math.min(p.blocks.length - 1, toIndex)) <= sig) { toast('Everything above the signature is locked. Blocks can only move below it.', { tone: 'warn' }); return; }
  mutateBlocks(pageId, (bs) => {
    const i = bs.findIndex((x) => x.id === blockId);
    if (i < 0) return bs;
    const out = bs.slice();
    const [b] = out.splice(i, 1);
    out.splice(Math.max(0, Math.min(out.length, toIndex)), 0, b);
    return out;
  }, { undo: 'Move block' });
}

// ------------------------------------------------------------------ several blocks at once

/** The page's blocks among `ids` that may be changed, in page order. */
const editableAmong = (p: Page, ids: ID[]) => { const want = new Set(ids); return p.blocks.filter((b) => want.has(b.id) && canEditBlock(p, b)); };

/** Delete blocks as one undo step. Locked ones stay. Returns how many went. */
export function removeBlocks(pageId: ID, ids: ID[], label = 'Delete blocks'): number {
  const p = get().pages[pageId];
  if (!p) return 0;
  const gone = new Set(editableAmong(p, ids).map((b) => b.id));
  if (!gone.size) { lockedNotice(pageId); return 0; }
  rewriteBlocks(pageId, label, (bs) => { const out = bs.filter((b) => !gone.has(b.id)); return out.length ? out : [makeBlock('text')]; });
  return gone.size;
}

/** Move blocks together, in page order, so they start at `toIndex` (an index into the page as it is now). */
export function moveBlocks(pageId: ID, ids: ID[], toIndex: number): boolean {
  const p = get().pages[pageId];
  if (!p) return false;
  if (!canEditPage(p)) { lockedNotice(pageId); return false; }
  const moving = editableAmong(p, ids);
  if (!moving.length) { lockedNotice(pageId); return false; }
  const at = Math.max(signatureIndex(p) + 1, Math.min(p.blocks.length, toIndex));
  const set = new Set(moving.map((b) => b.id));
  return rewriteBlocks(pageId, 'Move blocks', (bs) => [
    ...bs.slice(0, at).filter((b) => !set.has(b.id)), ...moving, ...bs.slice(at).filter((b) => !set.has(b.id))
  ]);
}

/** Move or copy blocks to the end of another page. Copies get their own ids, and references among them follow. */
export function transferBlocks(fromId: ID, ids: ID[], toId: ID, copy = false): number {
  const from = get().pages[fromId], to = get().pages[toId];
  if (!from || !to || !canWrite()) return 0;
  if (to.locked) { lockedNotice(toId); return 0; }
  const want = new Set(ids);
  const blocks = copy ? from.blocks.filter((b) => want.has(b.id)) : editableAmong(from, ids);
  if (!blocks.length) { lockedNotice(fromId); return 0; }
  // Out of the old page first, so a block is never on two pages under one id.
  if (!copy) removeBlocks(fromId, blocks.map((b) => b.id), 'Move to page');
  insertBlocks(toId, null, copy ? cloneBlocks(blocks) : blocks);
  return blocks.length;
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
  mutateBlocks(toPageId, (bs) => [...bs, nb], { undo: copy ? 'Copy to page' : 'Move to page' });
  if (!copy) removeBlock(fromPageId, blockId, { silent: true });
}

export function duplicateBlock(pageId: ID, blockId: ID) {
  const p = get().pages[pageId];
  const b = p.blocks.find((x) => x.id === blockId)!;
  if (!canEditBlock(p, b)) { lockedNotice(pageId); return; }
  const nb = { ...structuredClone(b), id: uid(), createdAt: Date.now(), updatedAt: Date.now() };
  insertBlocks(pageId, blockId, [nb]);
}

export function restoreBlocks(pageId: ID, blocks: Block[], title?: string) {
  const p = get().pages[pageId];
  if (p.locked) { lockedNotice(pageId); return; }
  snapshotNow(pageId).then(() => {
    mutateBlocks(pageId, () => structuredClone(blocks), { undo: 'Restore from history' });
    if (title != null) { putPage(pageId, { title }); commitRenames(); }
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
  if (!canWrite()) return '';
  const now = Date.now();
  const s: Source = { id: uid(), vaultId: get().vaultId, kind: 'document', createdAt: now, updatedAt: now, ...src } as Source;
  set({ sources: { ...get().sources, [s.id]: s } });
  dirtySources.add(s.id);
  scheduleFlush();
  return s.id;
}

export function updateSource(id: ID, patch: Partial<Source>) {
  const s = get().sources[id];
  if (!s || !canWrite()) return;
  set({ sources: { ...get().sources, [id]: { ...s, ...patch, updatedAt: Date.now() } } });
  dirtySources.add(id);
  scheduleFlush();
}

export async function deleteSource(id: ID) {
  if (!canWrite()) return;
  const { [id]: _, ...rest } = get().sources;
  set({ sources: rest });
  await db.sources.delete(id);
}

// ------------------------------------------------------------------ files

const urlCache = new Map<ID, string>();

export class StorageFullError extends Error { constructor(m: string) { super(m); this.name = 'StorageFullError'; } }

/** Store a file. Throws StorageFullError (after showing a toast) when the browser refuses; callers may simply abort. */
export async function putFile(file: Blob, name = 'file', extra: Partial<FileRec> = {}): Promise<ID> {
  if (!canWrite()) throw new StorageFullError('This tab is read-only');
  const rec: FileRec = {
    id: uid(), vaultId: get().vaultId, name: (file as File).name || name, mime: file.type || 'application/octet-stream',
    size: file.size, blob: file, createdAt: Date.now(), ...extra
  };
  try {
    await db.files.put(rec);
  } catch (e) {
    console.error('[UniNote] file store failed', e);
    const quota = /quota|QuotaExceeded|full/i.test(errorText(e));
    toast(quota ? `Could not store “${rec.name}” — this device is out of storage space.` : `Could not store “${rec.name}”: ${errorText(e)}`, { tone: 'err', sticky: true, action: { label: 'Storage', run: () => navigate({ name: 'settings' }) } });
    refreshStorage();
    throw new StorageFullError(errorText(e));
  }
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

/** Drop a cached object URL (the file was deleted or replaced). */
export function revokeFileUrl(id: ID) {
  const u = urlCache.get(id);
  if (!u) return;
  try { URL.revokeObjectURL(u); } catch { /* ignore */ }
  urlCache.delete(id);
}

// ------------------------------------------------------------------ views & kinds

export function saveView(name: string, query: string): ID {
  if (!canWrite()) return '';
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
  if (!canWrite()) return;
  const p = get().pages[pageId];
  const k: CustomKind = { id: uid(), vaultId: get().vaultId, name, icon: 'Stamp', header: Object.keys(p.header), blocks: structuredClone(p.blocks) };
  set({ customKinds: [...get().customKinds, k] });
  db.kinds.put(k);
  toast(`Saved “${name}” as a page kind`, { action: { label: 'See your kinds', run: () => navigate({ name: 'templates' }) } });
}

/** `id` brings a deleted kind back under its own id, so pages made from it find it again. */
export function addCustomKind(k: Omit<CustomKind, 'id' | 'vaultId'>, id: ID = uid()): ID {
  if (!canWrite()) return '';
  const kind: CustomKind = { ...k, id, vaultId: get().vaultId };
  set({ customKinds: [...get().customKinds, kind] });
  db.kinds.put(kind);
  return kind.id;
}

export function renameCustomKind(id: ID, name: string) {
  if (!canWrite()) return;
  const customKinds = get().customKinds.map((k) => (k.id === id ? { ...k, name } : k));
  set({ customKinds });
  const k = customKinds.find((x) => x.id === id);
  if (k) db.kinds.put(k);
}

/** Pages made from the kind keep their content; they just lose the kind's name. */
export function deleteCustomKind(id: ID) {
  if (!canWrite()) return;
  set({ customKinds: get().customKinds.filter((k) => k.id !== id) });
  db.kinds.delete(id);
}

// ------------------------------------------------------------------ study cards

export function putCard(c: StudyCard) {
  if (!canWrite()) return;
  set({ cards: { ...get().cards, [c.id]: c } });
  db.cards.put(c).catch((e) => { console.error('[UniNote] card not saved', e); toast('Could not save the card: ' + errorText(e), { tone: 'err' }); });
}

export function deleteCard(id: ID) {
  if (!canWrite()) return;
  const { [id]: _, ...cards } = get().cards;
  set({ cards });
  db.cards.delete(id);
}

// ------------------------------------------------------------------ install prompt

window.addEventListener?.('beforeinstallprompt', (e: any) => {
  e.preventDefault();
  set({ installPrompt: e });
});
