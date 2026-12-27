// Command bar entries for the Ctrl+K palette. Matching is by name (every typed word must appear in the name or keywords).
import {
  FilePlus2, FolderPlus, CalendarDays, Zap, Library, ClipboardList, ListTodo, Settings, Palette, Sun, Moon, HardHat,
  PanelLeft, PanelRight, Printer, FileDown, Archive, Keyboard, GitBranch, Lock, Inbox, CalendarRange, Pin, PenTool,
  Ruler, KeyRound, type LucideIcon, Undo2, Redo2, Trash2,
  GalleryVerticalEnd, Replace, Tags, FolderInput, LayoutTemplate, ListChecks, Sparkles, SquareStack } from 'lucide-react';
import {
  useStore, setUI, navigate, openJournal, currentPageId, vaultNotebooks, systemNotebook, createNotebook, settings,
  updateSettings, startNewRevision, sealPage, putPage, toast, ensureJournal, undo, redo, canUndo, canRedo, undoLabel, redoLabel } from '../../store';
import { exportPageMarkdown, exportVault, printPage } from '../export';
import { ask, confirmDialog } from '../../ui/Dialogs';
import { hasSample, removeSample } from '../../sample';
import { openCardDialog } from '../study/cards';
import { selectAllBlocks } from '../../editor/multi';
import { isoDate } from '../../util/dates';
import type { ThemeName } from '../../types';

export interface Command {
  id: string;
  title: string;
  sub?: string;
  icon: LucideIcon;
  keywords?: string;
  kbd?: string;
  run: () => void;
}

const THEMES: ThemeName[] = ['paper', 'dark', 'sunlight'];
const THEME_LABEL: Record<ThemeName, string> = { paper: 'Paper', dark: 'Dark', sunlight: 'Sunlight' };

function curPage() {
  const id = currentPageId();
  return id ? useStore.getState().pages[id] : undefined;
}

function newPageTarget() {
  const p = curPage();
  const nb = p ? useStore.getState().notebooks[p.notebookId] : undefined;
  return nb && !nb.system ? nb.id : vaultNotebooks().find((n) => !n.system)?.id ?? systemNotebook('scratch').id;
}

/** All commands available right now (page commands only when a page is open). */
export function getCommands(): Command[] {
  const st = settings();
  const page = curPage();
  const ui = useStore.getState().ui;
  const cmds: Command[] = [
    { id: 'new-page', title: 'New page', sub: 'Pick a kind: calculation, experiment, site note…', icon: FilePlus2, kbd: 'Ctrl N', keywords: 'create add note', run: () => setUI({ newPageOpen: { notebookId: newPageTarget() } }) },
    {
      id: 'new-notebook', title: 'New notebook', icon: FolderPlus, keywords: 'create add project',
      run: async () => { const t = await ask({ title: 'New notebook', label: 'Name', placeholder: 'e.g. Pump skid 2026' }); if (t) { const id = createNotebook(t); navigate({ name: 'notebook', notebookId: id }); } }
    },
    { id: 'journal', title: "Today's journal", sub: isoDate(), icon: CalendarDays, kbd: 'Ctrl J', keywords: 'today daily diary', run: () => openJournal() },
    { id: 'day', title: 'Day view — everything from today', icon: CalendarRange, keywords: 'calendar time history when', run: () => navigate({ name: 'day', date: isoDate() }) },
    { id: 'minutes', title: "Meeting minutes for today", sub: 'Date and time prefilled; linked from today\'s journal', icon: CalendarDays, keywords: 'meeting minutes attendees decisions actions', run: () => setUI({ newPageOpen: { kind: 'meeting', fromJournal: ensureJournal(isoDate()), notebookId: newPageTarget() } }) },
    { id: 'capture', title: 'Capture', sub: 'Photo, text, ink or voice into Scratch', icon: Zap, kbd: 'Ctrl Shift Space', keywords: 'quick note photo camera voice', run: () => setUI({ captureOpen: true }) },
    { id: 'scratch', title: 'Open Scratch', sub: 'Triage captures', icon: Inbox, keywords: 'inbox triage captures', run: () => navigate({ name: 'scratch' }) },
    { id: 'library', title: 'Open Library', sub: 'Standards, papers, datasheets', icon: Library, keywords: 'sources references bibliography', run: () => navigate({ name: 'library' }) },
    { id: 'registers', title: 'Registers', sub: 'Assumptions, questions, decisions, warnings, to verify', icon: ClipboardList, keywords: 'assumption decision question warning verify', run: () => navigate({ name: 'register', notebookId: page && !useStore.getState().notebooks[page.notebookId]?.system ? page.notebookId : undefined }) },
    { id: 'actions', title: 'Actions', sub: 'Checklist items with owner or due date', icon: ListTodo, keywords: 'todo tasks due owner', run: () => navigate({ name: 'actions' }) },
    { id: 'study', title: 'Review study cards', sub: 'Cards due today', icon: GalleryVerticalEnd, keywords: 'flashcards spaced repetition learn exam quiz', run: () => navigate({ name: 'study' }) },
    { id: 'new-card', title: 'New study card', icon: SquareStack, keywords: 'flashcard add create', run: () => openCardDialog({ front: '', back: '' }) },
    { id: 'find-replace', title: 'Find and replace', sub: 'On this page or across a notebook', icon: Replace, kbd: 'Ctrl H', keywords: 'substitute change text', run: () => setUI({ dialog: { name: 'find' } }) },
    { id: 'tags', title: 'Manage tags', sub: 'Rename or merge', icon: Tags, keywords: 'tag rename merge', run: () => setUI({ dialog: { name: 'tags' } }) },
    { id: 'templates', title: 'Templates and worked examples', sub: 'Civil, mechanical, electrical, chemical', icon: LayoutTemplate, keywords: 'gallery sample calculation page kind share', run: () => navigate({ name: 'templates' }) },
    { id: 'import-app', title: 'Import from Notion, OneNote or Evernote', icon: FolderInput, keywords: 'migrate move notes another app enex', run: () => setUI({ dialog: { name: 'import' } }) },
    { id: 'trash', title: 'Open Trash', sub: 'Restore deleted pages and notebooks', icon: Trash2, keywords: 'deleted recover restore bin undelete', run: () => navigate({ name: 'trash' }) },
    { id: 'settings', title: 'Settings', icon: Settings, keywords: 'preferences options backup storage', run: () => navigate({ name: 'settings' }) },
    { id: 'undo', title: canUndo() ? `Undo: ${undoLabel()}` : 'Undo (nothing to undo)', sub: 'Block changes: insert, delete, move, turn into, table edits', icon: Undo2, kbd: 'Ctrl Z', keywords: 'revert back history', run: () => { undo(); } },
    { id: 'redo', title: canRedo() ? `Redo: ${redoLabel()}` : 'Redo (nothing to redo)', icon: Redo2, kbd: 'Ctrl Shift Z', keywords: 'again forward', run: () => { redo(); } },
    {
      id: 'theme', title: 'Toggle theme', sub: `Now ${THEME_LABEL[st.theme]} → ${THEME_LABEL[THEMES[(THEMES.indexOf(st.theme) + 1) % 3]]}`, icon: Palette, keywords: 'appearance dark light colour',
      run: () => updateSettings({ theme: THEMES[(THEMES.indexOf(st.theme) + 1) % 3] })
    },
    ...THEMES.filter((t) => t !== st.theme).map((t): Command => ({
      id: 'theme-' + t, title: `Theme: ${THEME_LABEL[t]}`, icon: t === 'dark' ? Moon : Sun, keywords: 'appearance colour ' + (t === 'sunlight' ? 'outdoor bright high contrast' : t === 'dark' ? 'night control room' : 'light'),
      run: () => updateSettings({ theme: t })
    })),
    { id: 'field', title: st.fieldMode ? 'Field mode off' : 'Field mode on', sub: 'Larger controls for gloves, keeps the screen awake', icon: HardHat, keywords: 'gloves outdoor site big touch', run: () => { updateSettings({ fieldMode: !st.fieldMode }); toast(st.fieldMode ? 'Field mode off' : 'Field mode on'); } },
    { id: 'units', title: st.units === 'SI' ? 'Units: US customary' : 'Units: SI', icon: Ruler, keywords: 'imperial metric unit system', run: () => updateSettings({ units: st.units === 'SI' ? 'US' : 'SI' }) },
    { id: 'sidebar', title: 'Toggle sidebar', icon: PanelLeft, kbd: 'Ctrl \\', keywords: 'panel left navigation', run: () => setUI({ sidebarOpen: !ui.sidebarOpen }) },
    { id: 'context', title: 'Toggle context panel', icon: PanelRight, kbd: 'Ctrl .', keywords: 'panel right outline quantities sources history', run: () => setUI({ contextOpen: !ui.contextOpen }) },
    { id: 'shortcuts', title: 'Show shortcuts', icon: Keyboard, kbd: '?', keywords: 'keyboard help keys', run: () => setUI({ shortcutsOpen: true }) },
    { id: 'backup', title: 'Export vault backup', sub: 'One archive: pages, attachments and history', icon: Archive, keywords: 'backup archive zip download save', run: () => { void exportVault(); } }
  ];
  if (st.lockPin) cmds.push({ id: 'lock', title: 'Lock app now', icon: KeyRound, keywords: 'pin lock secure', run: () => setUI({ locked: true }) });
  if (hasSample()) cmds.push({ id: 'remove-sample', title: 'Remove sample notes', sub: 'Moves them to the trash', icon: Sparkles, keywords: 'delete example demo', run: () => { void removeSample(); } });
  if (page) {
    cmds.push({ id: 'select-all', title: 'Select all blocks', sub: 'To move, copy or delete them', icon: ListChecks, keywords: 'multiple several', run: () => selectAllBlocks(page.id) });
    cmds.push(
      { id: 'print', title: 'Print page', sub: page.title || 'Untitled', icon: Printer, kbd: 'Ctrl P', keywords: 'pdf paper', run: () => printPage(page.id) },
      { id: 'md', title: 'Export page Markdown', sub: page.title || 'Untitled', icon: FileDown, keywords: 'download md text', run: () => exportPageMarkdown(page) },
      { id: 'pin', title: page.pinned ? 'Unpin page' : 'Pin page', icon: Pin, keywords: 'favourite star', run: () => putPage(page.id, { pinned: !page.pinned }, { touch: false }) },
      { id: 'pen', title: 'Toggle pen palette', icon: PenTool, kbd: 'P', keywords: 'ink draw', run: () => setUI({ penActive: !ui.penActive }) }
    );
    if (page.locked || page.status === 'issued') {
      cmds.push({ id: 'rev', title: 'Start new revision', sub: `Rev ${page.rev} stays intact in History`, icon: GitBranch, keywords: 'revise unlock edit', run: () => startNewRevision(page.id) });
    }
    if (!page.sealed && !page.locked) {
      cmds.push({
        id: 'seal', title: 'Seal page', sub: 'Afterwards only dated addenda can be added', icon: Lock, keywords: 'record append only',
        run: async () => { if (await confirmDialog({ title: 'Seal this page?', message: 'From now on only dated addenda can be added at the bottom.', confirm: 'Seal' })) sealPage(page.id); }
      });
    }
  }
  return cmds;
}

/** Commands whose name / keywords contain every typed word. Prefix matches on the title come first. */
export function matchCommands(query: string, cmds = getCommands()): Command[] {
  const q = query.trim().replace(/^>\s*/, '').toLowerCase();
  if (!q) return cmds;
  const words = q.split(/\s+/);
  const scored = cmds
    .map((c) => {
      const hay = (c.title + ' ' + (c.keywords ?? '') + ' ' + (c.sub ?? '')).toLowerCase();
      if (!words.every((w) => hay.includes(w))) return null;
      const t = c.title.toLowerCase();
      const score = t.startsWith(q) ? 3 : words.every((w) => t.includes(w)) ? 2 : 1;
      return { c, score };
    })
    .filter((x): x is { c: Command; score: number } => !!x);
  scored.sort((a, b) => b.score - a.score);
  return scored.map((x) => x.c);
}
