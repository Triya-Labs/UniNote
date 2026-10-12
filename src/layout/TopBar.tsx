import { PanelLeft, PanelRight, Search, Zap, ArrowLeft, ChevronRight, PenTool, Columns2, X } from 'lucide-react';
import { useStore, setUI, goBack, navigate, currentPageId } from '../store';
import { longDate } from '../util/dates';
import { PhoneStatusButton } from './Chrome';

export function TopBar() {
  const ui = useStore((s) => s.ui);
  const pageId = useStore((s) => currentPageId(s));
  const page = useStore((s) => (pageId ? s.pages[pageId] : undefined));
  const nb = useStore((s) => (page ? s.notebooks[page.notebookId] : undefined));
  const parent = useStore((s) => (page?.parentId ? s.pages[page.parentId] : undefined));

  const title = (() => {
    switch (ui.route.name) {
      case 'page': return page?.title || 'Untitled';
      case 'library': return 'Library';
      case 'scratch': return 'Scratch';
      case 'register': return 'Registers';
      case 'actions': return 'Actions';
      case 'day': return longDate(ui.route.date);
      case 'notebook': return useStore.getState().notebooks[ui.route.notebookId]?.title ?? 'Notebook';
      case 'settings': return 'Settings';
    }
  })();

  return (
    <header className="topbar">
      <button className="btn icon" onClick={() => setUI({ sidebarOpen: !ui.sidebarOpen })} aria-label="Toggle sidebar" title="Sidebar (Ctrl+\)">
        <PanelLeft size={18} />
      </button>
      {ui.back.length > 0 && (
        <button className="btn icon hide-phone" onClick={goBack} aria-label="Back" title="Back (Alt+←)"><ArrowLeft size={18} /></button>
      )}
      <div className="crumbs">
        {ui.route.name === 'page' && nb && (
          <>
            <button className="crumb hide-phone" onClick={() => (nb.system === 'journal' ? navigate({ name: 'day', date: page!.journalDate! }) : nb.system === 'scratch' ? navigate({ name: 'scratch' }) : navigate({ name: 'notebook', notebookId: nb.id }))}>
              <span>{nb.icon}</span> {nb.title}
            </button>
            <ChevronRight size={13} className="crumb-sep hide-phone" />
            {parent && (
              <>
                <button className="crumb hide-phone" onClick={() => navigate({ name: 'page', pageId: parent.id })}>{parent.title || 'Untitled'}</button>
                <ChevronRight size={13} className="crumb-sep hide-phone" />
              </>
            )}
          </>
        )}
        <span className="crumb current ellipsis">{title}</span>
      </div>
      <span className="spacer" />
      <button className="search-field hide-phone" onClick={() => setUI({ searchOpen: true })}>
        <Search size={15} />
        <span className="grow">Search or run a command…</span>
        <kbd>Ctrl</kbd><kbd>K</kbd>
      </button>
      <button className="btn icon show-phone" onClick={() => setUI({ searchOpen: true })} aria-label="Search"><Search size={18} /></button>
      <PhoneStatusButton />
      {ui.route.name === 'page' && (
        <button className="btn icon" aria-pressed={ui.penActive} onClick={() => setUI({ penActive: !ui.penActive })} title="Pen palette (P)" aria-label="Pen palette">
          <PenTool size={17} />
        </button>
      )}
      {ui.split ? (
        <button className="btn icon hide-phone" onClick={() => setUI({ split: null })} title="Close split view" aria-label="Close split"><X size={17} /></button>
      ) : ui.route.name === 'page' ? (
        <button className="btn icon hide-tablet" onClick={() => setUI({ split: { kind: 'page', pageId: pageId! } })} title="Split view" aria-label="Split view"><Columns2 size={17} /></button>
      ) : null}
      <button className="btn primary capture-btn hide-phone" onClick={() => setUI({ captureOpen: true })} title="Capture (Ctrl+Shift+Space)">
        <Zap size={15} /> <span>Capture</span>
      </button>
      <button className="btn icon" aria-pressed={ui.contextOpen} onClick={() => setUI({ contextOpen: !ui.contextOpen })} aria-label="Toggle context panel" title="Context panel (Ctrl+.)">
        <PanelRight size={18} />
      </button>
    </header>
  );
}
