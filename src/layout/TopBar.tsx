import { PanelLeft, PanelRight, Search, Zap, ArrowLeft, ChevronRight, PenTool, Columns2, X } from 'lucide-react';
import { useStore, setUI, goBack, navigate, currentPageId } from '../store';
import { longDate } from '../util/dates';
import { PhoneStatusButton } from './Chrome';
import { RecordingPill } from '../blocks/media/RecordingPill';

export function TopBar() {
  // Narrow selectors: a keystroke in a block changes the page object and the focus/flash UI fields; the bar only
  // needs the route, a few UI flags, the page title and its breadcrumb (notebook, parent, journal date).
  const route = useStore((s) => s.ui.route);
  const hasBack = useStore((s) => s.ui.back.length > 0);
  const sidebarOpen = useStore((s) => s.ui.sidebarOpen);
  const contextOpen = useStore((s) => s.ui.contextOpen);
  const penActive = useStore((s) => s.ui.penActive);
  const split = useStore((s) => s.ui.split);
  const pageId = useStore((s) => currentPageId(s));
  const pageTitle = useStore((s) => (pageId ? s.pages[pageId]?.title : undefined));
  const journalDate = useStore((s) => (pageId ? s.pages[pageId]?.journalDate : undefined));
  const nb = useStore((s) => { const p = pageId ? s.pages[pageId] : undefined; return p ? s.notebooks[p.notebookId] : undefined; });
  const parentId = useStore((s) => (pageId ? s.pages[pageId]?.parentId ?? undefined : undefined));
  const parentTitle = useStore((s) => (parentId ? s.pages[parentId]?.title : undefined));
  const nbTitle = useStore((s) => (route.name === 'notebook' ? s.notebooks[route.notebookId]?.title : undefined));
  const parent = parentId && parentTitle !== undefined ? { id: parentId, title: parentTitle } : undefined;

  const title = (() => {
    switch (route.name) {
      case 'page': return pageTitle || 'Untitled';
      case 'library': return 'Library';
      case 'scratch': return 'Scratch';
      case 'register': return 'Registers';
      case 'actions': return 'Actions';
      case 'day': return longDate(route.date);
      case 'notebook': return nbTitle ?? 'Notebook';
      case 'trash': return 'Trash';
      case 'study': return 'Review';
      case 'templates': return 'Templates';
      case 'settings': return 'Settings';
    }
  })();

  return (
    <header className="topbar">
      <button className="btn icon" onClick={() => setUI({ sidebarOpen: !sidebarOpen })} aria-label="Toggle sidebar" title="Sidebar (Ctrl+\)">
        <PanelLeft size={18} />
      </button>
      {hasBack && (
        <button className="btn icon hide-phone" onClick={goBack} aria-label="Back" title="Back (Alt+←)"><ArrowLeft size={18} /></button>
      )}
      <div className="crumbs">
        {route.name === 'page' && nb && (
          <>
            <button className="crumb hide-phone" onClick={() => (nb.system === 'journal' ? navigate({ name: 'day', date: journalDate! }) : nb.system === 'scratch' ? navigate({ name: 'scratch' }) : navigate({ name: 'notebook', notebookId: nb.id }))}>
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
      <RecordingPill />
      <button className="search-field hide-phone" onClick={() => setUI({ searchOpen: true })}>
        <Search size={15} />
        <span className="grow">Search or run a command…</span>
        <kbd>Ctrl</kbd><kbd>K</kbd>
      </button>
      <button className="btn icon show-phone" onClick={() => setUI({ searchOpen: true })} aria-label="Search"><Search size={18} /></button>
      <PhoneStatusButton />
      {route.name === 'page' && (
        <button className="btn icon" aria-pressed={penActive} onClick={() => setUI({ penActive: !penActive })} title="Pen palette (P)" aria-label="Pen palette">
          <PenTool size={17} />
        </button>
      )}
      {split ? (
        <button className="btn icon hide-phone" onClick={() => setUI({ split: null })} title="Close split view" aria-label="Close split"><X size={17} /></button>
      ) : route.name === 'page' ? (
        <button className="btn icon hide-tablet" onClick={() => setUI({ split: { kind: 'page', pageId: pageId! } })} title="Split view" aria-label="Split view"><Columns2 size={17} /></button>
      ) : null}
      <button className="btn primary capture-btn hide-phone" onClick={() => setUI({ captureOpen: true })} title="Capture (Ctrl+Shift+Space)">
        <Zap size={15} /> <span>Capture</span>
      </button>
      <button className="btn icon" aria-pressed={contextOpen} onClick={() => setUI({ contextOpen: !contextOpen })} aria-label="Toggle context panel" title="Context panel (Ctrl+.)">
        <PanelRight size={18} />
      </button>
    </header>
  );
}
