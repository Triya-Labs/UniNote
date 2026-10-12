import { useEffect } from 'react';
import { useStore, setUI, useSettings, goBack, openJournal, currentPageId, settings, systemNotebook, vaultNotebooks, flush } from './store';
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
import { DayView } from './features/day/DayView';
import { CompareView } from './features/history/CompareView';
import { PrintView } from './features/print/PrintView';
import { PenPalette } from './features/ink/PenPalette';
import { LockScreen } from './features/settings/LockScreen';
import { BackupReminder } from './features/export';
import { X } from 'lucide-react';

export function App() {
  const ready = useStore((s) => s.ready);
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

  // Field mode keeps the screen awake.
  useEffect(() => {
    if (!st.fieldMode || !('wakeLock' in navigator)) return;
    let lock: any;
    (navigator as any).wakeLock.request('screen').then((l: any) => (lock = l)).catch(() => {});
    return () => lock?.release?.();
  }, [st.fieldMode]);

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
          <div className="pane">{main}</div>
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
      <SourcePickerHost />
      <DialogHost />
      <InstallNudge />
      <BackupReminder />
      <Toasts />
      <LockScreen />
    </div>
  );
}
