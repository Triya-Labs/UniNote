import { useEffect } from 'react';
import { useStore, setUI, useSettings, goBack, openJournal, currentPageId, settings, systemNotebook, vaultNotebooks, flush, undo, redo } from './store';
import { TopBar } from './layout/TopBar';
import { Sidebar } from './layout/Sidebar';
import { ContextPanel } from './layout/ContextPanel';
import { PageView } from './layout/PageView';
import { NotebookView } from './layout/NotebookView';
import { StatusStrip, BottomBar, NewPageDialog, ShortcutSheet, OnboardingBar, InstallNudge, Toasts } from './layout/Chrome';
import { SlashHost } from './editor/slash';
import { DialogHost } from './ui/Dialogs';
import { SourcePickerHost } from './features/sources/SourcePicker';
import { SearchPalette } from './features/search/SearchPalette';
import { CaptureCard } from './features/capture/CaptureCard';
import { ScratchView } from './features/scratch/ScratchView';
import { LibraryView } from './features/library/LibraryView';
import { PdfPane } from './features/pdf/PdfPane';
import { SettingsView } from './features/settings/SettingsView';
import { RegisterView } from './features/registers/RegisterView';
import { ActionsView } from './features/registers/ActionsView';
import { TrashView } from './features/trash/TrashView';
import { StudyView } from './features/study/StudyView';
import { CardDialog } from './features/study/CardDialog';
import { cardFromBlock } from './features/study/cards';
import { FindReplace } from './features/find/FindReplace';
import { TagManager } from './features/tags/TagManager';
import { TemplatesView } from './features/templates/TemplatesView';
import { ImportDialog } from './features/import/ImportDialog';
import { DueBadge } from './features/registers/DueBadge';
import { FolderBackup } from './features/export/FolderBackup';
import { MultiBar } from './editor/MultiBar';
import { installPhrase } from './editor/phrase';
import { DayView } from './features/day/DayView';
import { CompareView } from './features/history/CompareView';
import { PrintView } from './features/print/PrintView';
import { PenPalette } from './features/ink/PenPalette';
import { LockScreen } from './features/settings/LockScreen';
import { BackupReminder } from './features/export';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { takeOver } from './tabs';
import { installTransfer } from './editor/transfer';
import { installNativeUndo, liveField, stepInField } from './editor/undo';
import { X, AlertTriangle, Columns2 } from 'lucide-react';

export function App() {
  const ready = useStore((s) => s.ready);
  const bootError = useStore((s) => s.bootError);
  const tab = useStore((s) => s.tab);
  const ui = useStore((s) => s.ui);
  const st = useSettings();

  // Theme, field mode, text scale, motion
  useEffect(() => {
    const r = document.documentElement;
    r.dataset.theme = st.theme;
    r.dataset.field = String(st.fieldMode);
    r.dataset.motion = st.reduceMotion ? 'reduce' : 'full';
    r.style.setProperty('--scale', String(st.textScale));
    const meta = document.querySelector('meta[name="theme-color"]');
    meta?.setAttribute('content', st.theme === 'dark' ? '#111418' : st.theme === 'sunlight' ? '#ffffff' : '#f4f1ea');
  }, [st.theme, st.fieldMode, st.reduceMotion, st.textScale]);

  // Field mode keeps the screen awake. The browser drops the lock when the tab is hidden, so it is taken again on return.
  useEffect(() => {
    if (!st.fieldMode || !('wakeLock' in navigator)) return;
    let lock: any, gone = false;
    const acquire = () => {
      if (gone || (lock && !lock.released)) return;
      (navigator as any).wakeLock.request('screen').then((l: any) => { lock = l; if (gone) l.release?.(); }).catch(() => {});
    };
    acquire();
    const onVis = () => { if (document.visibilityState === 'visible') acquire(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { gone = true; document.removeEventListener('visibilitychange', onVis); lock?.release?.(); };
  }, [st.fieldMode]);

  // Paste and file drops into the page; the browser menu's Undo inside blocks.
  useEffect(installTransfer, []);
  useEffect(installNativeUndo, []);
  useEffect(installPhrase, []);

  // Global keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const typing = (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]');
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setUI((u) => ({ searchOpen: !u.searchOpen, searchQuery: '' })); }
      else if (mod && e.shiftKey && (e.key === ' ' || e.code === 'Space')) { e.preventDefault(); setUI({ captureOpen: true }); }
      else if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); openJournal(); }
      else if (mod && e.key.toLowerCase() === 'n' && !e.shiftKey) {
        e.preventDefault();
        const pid = currentPageId();
        const nb = pid ? useStore.getState().pages[pid]?.notebookId : undefined;
        const nbo = nb ? useStore.getState().notebooks[nb] : undefined;
        setUI({ newPageOpen: { notebookId: nbo && !nbo.system ? nb : vaultNotebooks().find((n) => !n.system)?.id ?? systemNotebook('scratch').id } });
      }
      else if (mod && e.key === '\\') { e.preventDefault(); setUI((u) => ({ sidebarOpen: !u.sidebarOpen })); }
      else if (mod && e.key === '.') { e.preventDefault(); setUI((u) => ({ contextOpen: !u.contextOpen })); }
      else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); flush(); }
      // Undo/redo: a block's own text steps through the page history; other fields keep the browser's undo while focused.
      else if (mod && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase()) && liveField(e.target)) {
        e.preventDefault();
        stepInField(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo', liveField(e.target)!);
      }
      else if (mod && !typing && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
      else if (mod && !typing && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y')) { e.preventDefault(); redo(); }
      // Ctrl+/ opens the shortcut sheet anywhere, also while typing (the sheet reads the focused block type as it opens).
      else if (mod && !e.altKey && (e.key === '/' || e.key === '?' || e.code === 'Slash')) { e.preventDefault(); setUI((u) => ({ shortcutsOpen: !u.shortcutsOpen })); }
      else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h') { if (currentPageId()) { e.preventDefault(); setUI({ dialog: { name: 'find' } }); } }
      else if (mod && e.shiftKey && e.key.toLowerCase() === 'e') {
        const el = (e.target as HTMLElement)?.closest?.<HTMLElement>('[data-block]');
        const pid = el?.closest<HTMLElement>('.page-scroll')?.dataset.page;
        if (el && pid) { e.preventDefault(); cardFromBlock(pid, el.dataset.block!); }
      }
      else if (mod && e.key.toLowerCase() === 'p') { const pid = currentPageId(); if (pid) { e.preventDefault(); setUI({ printPageId: pid }); } }
      else if (e.altKey && e.key === 'ArrowLeft' && !typing) { e.preventDefault(); goBack(); }
      else if (e.key === '?' && !typing) { e.preventDefault(); setUI({ shortcutsOpen: true }); }
      else if (e.key.toLowerCase() === 'p' && !typing && !mod && useStore.getState().ui.route.name === 'page') setUI((u) => ({ penActive: !u.penActive }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Close drawers when resizing to desktop/phone.
  useEffect(() => {
    const onResize = () => { if (window.innerWidth < 900 && useStore.getState().ui.sidebarOpen && settings()) { /* keep as is */ } };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (bootError) return <BootError kind={bootError.kind} message={bootError.message} />;
  if (!ready) {
    return (
      <div className="boot">
        <div className="boot-logo">U</div>
      </div>
    );
  }

  const r = ui.route;
  const main = (() => {
    switch (r.name) {
      case 'page': return <PageView key={r.pageId} pageId={r.pageId} />;
      case 'library': return <LibraryView sourceId={r.sourceId} />;
      case 'scratch': return <ScratchView />;
      case 'register': return <RegisterView notebookId={r.notebookId} type={r.type} />;
      case 'actions': return <ActionsView notebookId={r.notebookId} />;
      case 'day': return <DayView date={r.date} />;
      case 'notebook': return <NotebookView notebookId={r.notebookId} />;
      case 'trash': return <TrashView />;
      case 'study': return <StudyView />;
      case 'templates': return <TemplatesView />;
      case 'settings': return <SettingsView />;
    }
  })();

  const split = ui.split;
  return (
    <div className={'app' + (ui.sidebarOpen ? ' sb-open' : '') + (ui.contextOpen ? ' ctx-open' : '') + (split ? ' is-split' : '')}>
      <TopBar />
      <OnboardingBar />
      <div className="body">
        <Sidebar />
        {ui.sidebarOpen && <div className="drawer-scrim" onClick={() => setUI({ sidebarOpen: false })} />}
        <main className="main" id="main">
          <div className="pane"><ErrorBoundary scope="view" resetKey={JSON.stringify(r)}>{main}</ErrorBoundary></div>
          {split && (
            <div className="pane split-pane">
              <button className="btn icon sm split-close" onClick={() => setUI({ split: null })} aria-label="Close split"><X size={14} /></button>
              {split.kind === 'page' ? <PageView key={'s' + split.pageId} pageId={split.pageId} embedded /> : <PdfPane fileId={split.fileId} page={split.page} sourceId={split.sourceId} />}
            </div>
          )}
        </main>
        {ui.contextOpen && <div className="drawer-scrim ctx" onClick={() => setUI({ contextOpen: false })} />}
        <ContextPanel />
      </div>
      <StatusStrip />
      <BottomBar />
      <PenPalette />
      <SearchPalette />
      <CaptureCard />
      <NewPageDialog />
      <ShortcutSheet />
      <CompareView />
      <PrintView />
      <SlashHost />
      <MultiBar />
      <FindReplace />
      <TagManager />
      <CardDialog />
      <ImportDialog />
      <SourcePickerHost />
      <DialogHost />
      <InstallNudge />
      <BackupReminder />
      <FolderBackup />
      <DueBadge />
      <Toasts />
      <LockScreen />
      {tab !== 'writer' && <TabOverlay role={tab} />}
    </div>
  );
}

/** Shown when the database could not be opened at all. */
function BootError({ kind, message }: { kind: 'version' | 'storage'; message: string }) {
  return (
    <div className="crash crash-app" role="alert">
      <div className="crash-card">
        <span className="boot-logo" style={{ animation: 'none' }} aria-hidden>U</span>
        <h1>{kind === 'version' ? 'Update UniNote to open your notes' : 'UniNote could not open its storage'}</h1>
        <p className="small">{message}</p>
        {kind === 'storage' && (
          <p className="small muted">This happens in private windows, when site data is blocked in the browser settings, or when the browser has evicted the app's data. Nothing is sent anywhere; UniNote only needs the browser's own local storage.</p>
        )}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => location.reload()}>Try again</button>
        </div>
      </div>
    </div>
  );
}

/** A second tab of the same vault is read-only until it takes over; a tab that handed over asks for a reload. */
function TabOverlay({ role }: { role: 'reader' | 'yielded' }) {
  return (
    <div className="tab-overlay" role="dialog" aria-modal="true" aria-label="Open in another tab">
      <div className="crash-card">
        <Columns2 size={28} className="accent-ico" aria-hidden />
        {role === 'reader' ? (
          <>
            <h1>UniNote is already open in another tab</h1>
            <p className="small">Notes are written by one tab at a time so that nothing is overwritten. You can read here, or make this the tab that writes.</p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn primary" onClick={() => takeOver()}>Use this tab instead</button>
              <button className="btn outline" onClick={() => document.querySelector<HTMLElement>('.tab-overlay')?.remove()}>Just read here</button>
            </div>
          </>
        ) : (
          <>
            <h1>Another tab took over</h1>
            <p className="small"><AlertTriangle size={14} style={{ verticalAlign: '-2px' }} /> Your edits here were saved before handing over. Reload to continue in this tab.</p>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn primary" onClick={() => location.reload()}>Reload</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
