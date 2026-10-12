// Navigation and mutation helpers around sources, shared by chips, the Library, the reader and media blocks.
import type { ID, Source } from '../../types';
import {
  useStore, setUI, navigate, openPage, addSource, updateSource, createPage, vaultNotebooks, systemNotebook, toast, currentPageId
} from '../../store';
import { fullCitation, locatorPage, shortLabel } from './model';
import { kindDef } from '../../kinds';
import { txt } from '../../blocks/defaults';
import { sourceForFile } from './citations';

/** Open a PDF in the split reader beside the current page. */
export function openPdf(fileId: ID, page?: number, sourceId?: ID) {
  // Make room: on mid-size screens the context panel would squeeze the page and the reader.
  const roomy = window.innerWidth >= 1680;
  setUI((u) => ({ split: { kind: 'pdf', fileId, page, sourceId }, contextOpen: roomy ? u.contextOpen : false }));
}

/** Open a source's attached PDF at the page its locator names (or where reading stopped). */
export function openSourcePdf(src: Source, locator?: string) {
  if (!src.fileId) return;
  const page = locatorPage(locator) ?? src.lastPage;
  // From the Library (no page open), bring the most recent page back so excerpts have somewhere to land.
  if (useStore.getState().ui.route.name !== 'page') {
    const last = useStore.getState().recents.find((id) => useStore.getState().pages[id] && !useStore.getState().pages[id].trashed);
    if (last) navigate({ name: 'page', pageId: last });
  }
  openPdf(src.fileId, page, src.id);
}

export function openInLibrary(sourceId: ID) {
  navigate({ name: 'library', sourceId });
}

export function openSourcePage(src: Source) {
  if (src.pageId) openPage(src.pageId);
}

/** The notebook new literature notes go into: the current page's notebook, else the first user notebook. */
function targetNotebook(): ID {
  const s = useStore.getState();
  const cur = currentPageId();
  const nb = cur ? s.notebooks[s.pages[cur]?.notebookId] : undefined;
  if (nb && !nb.system) return nb.id;
  const recent = s.recents.map((id) => s.pages[id]).find((p) => p && !p.trashed && !s.notebooks[p.notebookId]?.system);
  if (recent) return recent.notebookId;
  return vaultNotebooks().find((n) => !n.system)?.id ?? systemNotebook('scratch').id;
}

/** Flow D: create a Literature note for a source and open its PDF beside it. */
export function startLiteratureNote(src: Source): ID {
  const blocks = kindDef('literature')?.blocks() ?? [];
  blocks.unshift(txt(`Reading ${citeMarkup(src)}`));
  const pid = createPage({
    notebookId: targetNotebook(),
    kind: 'literature',
    title: src.title,
    header: { Citation: fullCitation(src), Year: src.year ?? '' },
    blocks
  });
  navigate({ name: 'page', pageId: pid });
  if (src.fileId) openPdf(src.fileId, src.lastPage, src.id);
  toast('Literature note started — excerpts from the reader land here');
  return pid;
}

/** Find or create the Library entry that holds a file. */
export function ensureSourceForFile(fileId: ID, guess: Partial<Source> & { title: string }): ID {
  const existing = sourceForFile(fileId);
  if (existing) return existing.id;
  return addSource({ kind: 'document', docType: 'paper', ...guess, fileId });
}

export function markSuperseded(id: ID, byId: ID | null) {
  if (byId) updateSource(id, { superseded: true, supersededBy: byId });
  else updateSource(id, { superseded: false, supersededBy: undefined });
}

/** Inline cite markup for a source: @[label](id). */
export function citeMarkup(src: Source, locator?: string): string {
  const label = (shortLabel(src) + (locator ? `, ${locator}` : '')).replace(/[\]\n]/g, '');
  return `@[${label}](${src.id})`;
}
