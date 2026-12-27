// The sample notes as one unit: swap them for another use, or take them out in one step.
import { db } from './db';
import type { ID, Notebook, Page, SavedView, Source, UseCase } from './types';
import {
  useStore, vault, canWrite, flush, updateSettings, renameVault, navigate, setUI, toast, putPage, updateNotebook,
  vaultNotebooks, vaultPages, systemNotebook, ensureJournal, leaveTrashed, currentPageId, purgeHistoryFor, type AppState
} from './store';
import { buildSeed } from './seed';
import { isoDate } from './util/dates';

export const USE_CASES: { id: UseCase; label: string; short: string; vaultName: string }[] = [
  { id: 'student', label: 'Studying', short: 'Studying', vaultName: 'Studies' },
  { id: 'engineer', label: 'Engineering work', short: 'Engineering', vaultName: 'Work' },
  { id: 'researcher', label: 'Research', short: 'Research', vaultName: 'Research' },
  { id: 'professional', label: 'Other work', short: 'Other work', vaultName: 'Work' }
];

// Vaults made before samples carried a mark are recognised by their titles.
const OLD_NOTEBOOKS = ['Start here', 'Pump skid 2025'];
const OLD_PAGES = ['Welcome to UniNote', 'Beam B3 — deflection check', 'Heat exchanger HX-2 warm-up test', 'Skid design review', 'P-101 nozzle N3 inspection', 'Pump support summary'];
const OLD_JOURNAL = ['Ran HX-2 warm-up test, see', 'Design review for the skid. Actions logged in'];
const OLD_SOURCES = [
  'Eurocode 3: Design of steel structures — Part 1-1', 'IPE 300 section properties', 'Assumed uniformly distributed load',
  'Measurement of fluid flow by means of pressure differential devices', 'Cavitation in centrifugal pumps', 'Thermocouple TC-04 calibration'
];
const OLD_VIEWS = ['is:action open', 'is:unsourced'];

export interface Sample { notebooks: Notebook[]; pages: Page[]; sources: Source[]; views: SavedView[] }

const oldJournal = (p: Page) => p.kind === 'journal' && p.blocks.length === 1 && OLD_JOURNAL.some((t) => String(p.blocks[0].data?.text ?? '').startsWith(t));

/** Everything in the current vault that came with the sample notes and is not in the trash. */
export function sampleContent(s: AppState = useStore.getState()): Sample {
  const notebooks = vaultNotebooks(s).filter((n) => !n.system && (n.sample || OLD_NOTEBOOKS.includes(n.title)));
  const inSample = new Set(notebooks.map((n) => n.id));
  const pages = vaultPages(s).filter((p) => p.sample || (inSample.has(p.notebookId) && OLD_PAGES.includes(p.title)) || oldJournal(p));
  if (!notebooks.length && !pages.length) return { notebooks: [], pages: [], sources: [], views: [] };
  return {
    notebooks, pages,
    sources: Object.values(s.sources).filter((x) => x.vaultId === s.vaultId && (x.sample || OLD_SOURCES.includes(x.title))),
    views: s.views.filter((v) => v.sample || OLD_VIEWS.includes(v.query))
  };
}

export const hasSample = (s: AppState = useStore.getState()) => {
  const c = sampleContent(s);
  return c.notebooks.length > 0 || c.pages.length > 0;
};

/** Has someone written in this sample page? */
export const sampleEdited = (p: Page) => (p.sample ?? p.createdAt) !== p.updatedAt;

/** Sources no page outside `leaving` still cites. */
function unusedSources(sources: Source[], leaving: Set<ID>): Source[] {
  const kept = vaultPages().filter((p) => !leaving.has(p.id)).map((p) => JSON.stringify(p.blocks)).join('\n');
  return sources.filter((x) => !kept.includes(x.id));
}

function dropSourcesAndViews(sources: Source[], views: SavedView[]) {
  const s = useStore.getState();
  const rest = { ...s.sources };
  sources.forEach((x) => delete rest[x.id]);
  const gone = new Set(views.map((v) => v.id));
  useStore.setState({ sources: rest, views: s.views.filter((v) => !gone.has(v.id)) });
  return Promise.all([db.sources.bulkDelete(sources.map((x) => x.id)), db.views.bulkDelete([...gone])]);
}

/** Move all sample notes to the trash (with Undo). Pages the person added themselves stay, with their notebook. */
export async function removeSample(): Promise<void> {
  if (!canWrite()) return;
  await flush();
  const c = sampleContent();
  if (!c.pages.length && !c.notebooks.length) { toast('There are no sample notes in this vault'); return; }
  // A journal day someone has since written in is theirs now.
  const pages = c.pages.filter((p) => p.kind !== 'journal' || !sampleEdited(p));
  const leaving = new Set(pages.map((p) => p.id));
  const own = vaultPages().filter((p) => !leaving.has(p.id));
  const notebooks = c.notebooks.filter((n) => !own.some((p) => p.notebookId === n.id));
  const nbIds = new Set(notebooks.map((n) => n.id));
  const reparented = own.filter((p) => p.parentId && leaving.has(p.parentId)).map((p) => ({ id: p.id, parentId: p.parentId }));
  const sources = unusedSources(c.sources, leaving);
  const at = Date.now();
  reparented.forEach((p) => putPage(p.id, { parentId: null }, { touch: false }));
  pages.forEach((p) => putPage(p.id, { trashed: true, trashedAt: at, trashedWith: nbIds.has(p.notebookId) ? p.notebookId : undefined }, { touch: false }));
  notebooks.forEach((n) => updateNotebook(n.id, { trashed: true }));
  await dropSourcesAndViews(sources, c.views);
  leaveTrashed();
  const undo = async () => {
    notebooks.forEach((n) => updateNotebook(n.id, { trashed: undefined }));
    pages.forEach((p) => putPage(p.id, { trashed: false, trashedAt: undefined, trashedWith: undefined }, { touch: false }));
    reparented.forEach((p) => putPage(p.id, { parentId: p.parentId }, { touch: false }));
    const s = useStore.getState();
    useStore.setState({ sources: { ...s.sources, ...Object.fromEntries(sources.map((x) => [x.id, x])) }, views: [...s.views, ...c.views] });
    await Promise.all([db.sources.bulkPut(sources), db.views.bulkPut(c.views)]);
  };
  toast('Sample notes moved to the trash', { action: { label: 'Undo', run: () => { void undo(); } } });
}

/** Swap untouched sample notes for the ones that suit `use`. Anything edited stays where it is. */
async function replaceSample(use: UseCase) {
  await flush();
  const c = sampleContent();
  const pages = c.pages.filter((p) => !sampleEdited(p));
  if (!pages.length) return;
  const leaving = new Set(pages.map((p) => p.id));
  const kept = vaultPages().filter((p) => !leaving.has(p.id));
  const notebooks = c.notebooks.filter((n) => !kept.some((p) => p.notebookId === n.id));
  const sources = unusedSources(c.sources, leaving);
  const onScreen = currentPageId();
  await dropSourcesAndViews(sources, c.views);

  const s = useStore.getState();
  const seed = buildSeed(s.vaultId, use, systemNotebook('journal').id);
  // A day the person has written in keeps its own page.
  seed.pages = seed.pages.filter((p) => !p.journalDate || !kept.some((k) => k.journalDate === p.journalDate));
  const nextPages = { ...s.pages }, nextNbs = { ...s.notebooks };
  leaving.forEach((id) => delete nextPages[id]);
  notebooks.forEach((n) => delete nextNbs[n.id]);
  seed.pages.forEach((p) => { nextPages[p.id] = p; });
  seed.notebooks.forEach((n) => { nextNbs[n.id] = n; });
  useStore.setState({
    pages: nextPages, notebooks: nextNbs, views: [...s.views, ...seed.views], recents: s.recents.filter((id) => nextPages[id]),
    sources: { ...s.sources, ...Object.fromEntries(seed.sources.map((x) => [x.id, x])) }
  });
  await db.transaction('rw', [db.pages, db.notebooks, db.sources, db.views, db.snapshots, db.revisions], async () => {
    await db.pages.bulkDelete([...leaving]);
    await db.notebooks.bulkDelete(notebooks.map((n) => n.id));
    await purgeHistoryFor([...leaving]);
    await db.pages.bulkPut(seed.pages);
    await db.notebooks.bulkPut(seed.notebooks);
    await db.sources.bulkPut(seed.sources);
    await db.views.bulkPut(seed.views);
  });
  if (onScreen && leaving.has(onScreen)) navigate({ name: 'page', pageId: ensureJournal(isoDate()) }, { replace: true });
  setUI((ui) => ({ back: ui.back.filter((r) => r.name !== 'page' || nextPages[r.pageId]), split: null }));
}

let switching: Promise<void> = Promise.resolve();

/** Set what the vault is for: page kinds are reordered at once, and untouched sample notes and a default name follow. */
export function chooseUseCase(use: UseCase): Promise<void> {
  if (!canWrite() || vault().settings.useCase === use) return switching;
  updateSettings({ useCase: use });
  const names = USE_CASES.map((u) => u.vaultName);
  const name = USE_CASES.find((u) => u.id === use)!.vaultName;
  if (names.includes(vault().name) && vault().name !== name) renameVault(name);
  // One swap at a time: a second tap while the first is still writing waits its turn.
  switching = switching.then(() => replaceSample(use)).catch((e) => { console.error('[UniNote] sample notes not replaced', e); });
  return switching;
}
