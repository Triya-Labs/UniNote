import { useMemo, useState } from 'react';
import {
  ChevronRight, ChevronLeft, Plus, Inbox, CalendarDays, Library, Search, Pin, Clock, MoreHorizontal, ClipboardList,
  ListTodo, Bookmark, Settings, Download, ChevronsUpDown, FolderPlus, Trash2, Pencil, FilePlus2, Check, X, PanelLeftClose
} from 'lucide-react';
import type { ID, Notebook, Page } from '../types';
import {
  useStore, vaultNotebooks, vaultPages, pageChildren, scratchPages, navigate, openJournal, setUI, createNotebook,
  updateNotebook, deleteNotebook, movePage, trashPage, switchVault, createVault, deleteView, currentPageId
} from '../store';
import { kindIcon } from '../kinds';
import { exportNotebook, exportNotebookHtml } from '../features/export';
import { useShallow } from 'zustand/react/shallow';
import { Menu, type MenuEntry } from '../ui/Popover';
import { ask, confirmDialog } from '../ui/Dialogs';
import { isoDate, addDays, parseIso } from '../util/dates';

const EMOJIS = ['📘', '📗', '📙', '📕', '🛠️', '⚙️', '🔬', '🧪', '⚡', '🏗️', '🔌', '💻', '📐', '🧭', '🚀', '🌊', '🔥', '🎓'];

export function Sidebar() {
  const ui = useStore((s) => s.ui);
  const state = useStore();
  const notebooks = vaultNotebooks(state).filter((n) => !n.system);
  const pages = vaultPages(state);
  const pinned = pages.filter((p) => p.pinned);
  const recents = state.recents.map((id) => state.pages[id]).filter((p): p is Page => !!p && !p.trashed).slice(0, 6);
  const scratchCount = scratchPages(state).length;
  const curId = currentPageId(state);
  const [showRecent, setShowRecent] = useState(true);

  return (
    <nav className={'sidebar' + (ui.sidebarOpen ? ' open' : '')} aria-label="Sidebar">
      <VaultSwitcher />
      <div className="sb-scroll">
        <div className="sb-group">
          <button className="sb-item" onClick={() => setUI({ searchOpen: true })}>
            <Search size={16} /> <span className="grow">Search</span> <kbd>Ctrl K</kbd>
          </button>
          <button className={'sb-item' + (ui.route.name === 'scratch' ? ' active' : '')} onClick={() => navigate({ name: 'scratch' })}>
            <Inbox size={16} /> <span className="grow">Scratch</span>
            {scratchCount > 0 && <span className="badge amber">{scratchCount}</span>}
          </button>
          <button className={'sb-item' + (state.pages[curId ?? '']?.kind === 'journal' ? ' active' : '')} onClick={() => openJournal()}>
            <CalendarDays size={16} /> <span className="grow">Journal</span> <span className="xs muted">today</span>
          </button>
          <CalendarStrip />
        </div>

        {pinned.length > 0 && (
          <div className="sb-group">
            <div className="sb-head"><Pin size={12} /> Pinned</div>
            {pinned.map((p) => <PageRow key={p.id} page={p} depth={0} active={p.id === curId} flat />)}
          </div>
        )}

        {recents.length > 0 && (
          <div className="sb-group">
            <button className="sb-head" onClick={() => setShowRecent(!showRecent)}>
              <Clock size={12} /> Recent <ChevronRight size={12} className={'chev' + (showRecent ? ' open' : '')} />
            </button>
            {showRecent && recents.map((p) => <PageRow key={p.id} page={p} depth={0} active={p.id === curId} flat />)}
          </div>
        )}

        <div className="sb-group">
          <div className="sb-head">
            Notebooks
            <span className="spacer" />
            <button className="btn icon sm" title="New notebook" aria-label="New notebook" onClick={async () => {
              const t = await ask({ title: 'New notebook', label: 'Name', placeholder: 'e.g. Pump skid 2026, Thermo II, Lab rig' });
              if (t) createNotebook(t, EMOJIS[Math.floor(Math.random() * EMOJIS.length)]);
            }}>
              <FolderPlus size={14} />
            </button>
          </div>
          {notebooks.map((nb) => <NotebookNode key={nb.id} nb={nb} curId={curId} />)}
          {!notebooks.length && <div className="xs muted" style={{ padding: '4px 12px' }}>No notebooks yet.</div>}
        </div>

        <div className="sb-group">
          <button className={'sb-item' + (ui.route.name === 'library' ? ' active' : '')} onClick={() => navigate({ name: 'library' })}>
            <Library size={16} /> <span className="grow">Library</span>
            <span className="xs muted tnum">{Object.values(state.sources).filter((s) => s.vaultId === state.vaultId).length}</span>
          </button>
          <button className={'sb-item' + (ui.route.name === 'register' ? ' active' : '')} onClick={() => navigate({ name: 'register' })}>
            <ClipboardList size={16} /> <span className="grow">Registers</span>
          </button>
          <button className={'sb-item' + (ui.route.name === 'actions' ? ' active' : '')} onClick={() => navigate({ name: 'actions' })}>
            <ListTodo size={16} /> <span className="grow">Actions</span>
          </button>
        </div>

        {state.views.length > 0 && (
          <div className="sb-group">
            <div className="sb-head"><Bookmark size={12} /> Saved views</div>
            {state.views.map((v) => (
              <div key={v.id} className="sb-item-wrap">
                <button className="sb-item" onClick={() => setUI({ searchOpen: true, searchQuery: v.query })}>
                  <Bookmark size={15} /> <span className="grow ellipsis">{v.name}</span>
                </button>
                <button className="sb-x" aria-label="Delete view" onClick={() => deleteView(v.id)}><X size={12} /></button>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="sb-foot">
        <button className={'sb-item' + (ui.route.name === 'settings' ? ' active' : '')} onClick={() => navigate({ name: 'settings' })}>
          <Settings size={16} /> <span className="grow">Settings</span>
        </button>
        <button className="btn icon sm sb-collapse" title="Hide sidebar (Ctrl+\)" aria-label="Hide sidebar" onClick={() => setUI({ sidebarOpen: false })}>
          <PanelLeftClose size={15} />
        </button>
      </div>
    </nav>
  );
}

function VaultSwitcher() {
  const vaults = useStore((s) => s.vaults);
  const vaultId = useStore((s) => s.vaultId);
  const [at, setAt] = useState<HTMLElement | null>(null);
  const v = vaults.find((x) => x.id === vaultId);
  const items: MenuEntry[] = [
    { heading: 'Vaults on this device' },
    ...vaults.map((x) => ({ label: x.name, icon: x.id === vaultId ? Check : undefined, sub: x.id === vaultId ? 'current' : undefined, onSelect: () => x.id !== vaultId && switchVault(x.id) })),
    '-',
    { label: 'New vault…', icon: Plus, sub: 'Separate space, never mixes', onSelect: async () => { const n = await ask({ title: 'New vault', label: 'Name', placeholder: 'Personal' }); if (n) createVault(n); } }
  ];
  return (
    <div className="vault-switch">
      <button className="vs-btn" onClick={(e) => setAt(e.currentTarget)}>
        <span className="vs-logo" aria-hidden>U</span>
        <span className="col" style={{ gap: 0, alignItems: 'flex-start', minWidth: 0 }}>
          <span className="vs-name ellipsis">{v?.name ?? 'Vault'}</span>
          <span className="xs muted">UniNote</span>
        </span>
        <ChevronsUpDown size={14} className="muted" />
      </button>
      {at && <Menu anchor={at} items={items} onClose={() => setAt(null)} width={240} />}
    </div>
  );
}

function CalendarStrip() {
  const pages = useStore((s) => s.pages);
  const vaultId = useStore((s) => s.vaultId);
  const route = useStore((s) => s.ui.route);
  const [end, setEnd] = useState(isoDate());
  const days = Array.from({ length: 7 }, (_, i) => addDays(end, i - 6));
  const today = isoDate();
  const active = useMemo(() => {
    const set = new Set<string>();
    for (const p of Object.values(pages)) {
      if (p.trashed || p.vaultId !== vaultId) continue;
      set.add(isoDate(p.createdAt));
      set.add(isoDate(p.updatedAt));
      if (p.journalDate && p.blocks.some((b) => b.data?.text || b.type !== 'text')) set.add(p.journalDate);
    }
    return set;
  }, [pages, vaultId]);
  const sel = route.name === 'day' ? route.date : null;
  return (
    <div className="cal-strip" role="group" aria-label="Calendar">
      <button className="cal-nav" aria-label="Earlier" onClick={() => setEnd(addDays(end, -7))}><ChevronLeft size={13} /></button>
      {days.map((d) => {
        const dt = parseIso(d);
        return (
          <button
            key={d}
            className={'cal-day' + (d === today ? ' today' : '') + (d === sel ? ' sel' : '') + (active.has(d) ? ' has' : '')}
            onClick={() => navigate({ name: 'day', date: d })}
            onDoubleClick={() => openJournal(d)}
            title={`${d} — click: everything that day · double-click: journal`}
          >
            <span className="cd-w">{'SMTWTFS'[dt.getDay()]}</span>
            <span className="cd-n tnum">{dt.getDate()}</span>
          </button>
        );
      })}
      <button className="cal-nav" aria-label="Later" disabled={end >= today} onClick={() => setEnd(addDays(end, 7) > today ? today : addDays(end, 7))}><ChevronRight size={13} /></button>
    </div>
  );
}

function NotebookNode({ nb, curId }: { nb: Notebook; curId: ID | null }) {
  const [open, setOpen] = useState(() => {
    try { return localStorage.getItem('nb-open:' + nb.id) !== '0'; } catch { return true; }
  });
  const [at, setAt] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  const pages = useStore(useShallow((s) => pageChildren(null, nb.id, s)));
  const toggle = (to = !open) => {
    if (to === open) return;
    setOpen(to);
    try { localStorage.setItem('nb-open:' + nb.id, to ? '1' : '0'); } catch { /* ignore */ }
  };
  const openOverview = () => navigate({ name: 'notebook', notebookId: nb.id });
  // Keyboard on the row: Enter opens the overview (the button's click), Space expands/collapses, ←/→ collapse/expand.
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); toggle(true); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); toggle(false); }
  };
  const items: MenuEntry[] = [
    { label: 'New page', icon: FilePlus2, onSelect: () => setUI({ newPageOpen: { notebookId: nb.id } }) },
    { label: 'Registers', icon: ClipboardList, onSelect: () => navigate({ name: 'register', notebookId: nb.id }) },
    { label: 'Actions', icon: ListTodo, onSelect: () => navigate({ name: 'actions', notebookId: nb.id }) },
    '-',
    { label: 'Export Markdown (zip)', icon: Download, onSelect: () => exportNotebook(nb.id) },
    { label: 'Export single HTML file', icon: Download, onSelect: () => exportNotebookHtml(nb.id) },
    '-',
    { label: 'Rename', icon: Pencil, onSelect: async () => { const t = await ask({ title: 'Rename notebook', initial: nb.title }); if (t) updateNotebook(nb.id, { title: t }); } },
    { label: 'Icon', children: EMOJIS.map((e) => ({ label: e, onSelect: () => updateNotebook(nb.id, { icon: e }) })) },
    '-',
    {
      label: 'Delete notebook', icon: Trash2, danger: true, onSelect: async () => {
        if (await confirmDialog({ title: `Delete “${nb.title}”?`, message: `This deletes the notebook and its ${pages.length} top-level page(s) from this device. Export first if you may need them.`, confirm: 'Delete', danger: true })) deleteNotebook(nb.id);
      }
    }
  ];
  return (
    <div className="nb">
      <div
        className={'sb-item nb-row' + (over ? ' drop-into' : '')}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-uninote-page')) { e.preventDefault(); setOver(true); } }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const id = e.dataTransfer.getData('application/x-uninote-page');
          if (id) movePage(id, nb.id, null);
        }}
      >
        <button className="nb-toggle" onClick={() => toggle()} aria-label={(open ? 'Collapse ' : 'Expand ') + nb.title} aria-expanded={open}>
          <ChevronRight size={13} className={'chev' + (open ? ' open' : '')} />
        </button>
        <button
          className="nb-title grow"
          onClick={openOverview}
          onKeyDown={onKey}
          aria-expanded={open}
          title="Open the notebook overview · chevron or Space: expand / collapse"
        >
          <span className="nb-icon">{nb.icon}</span> <span className="ellipsis">{nb.title}</span>
        </button>
        <button className="sb-act" aria-label="Notebook menu" onClick={(e) => setAt(e.currentTarget)}><MoreHorizontal size={14} /></button>
        <button className="sb-act" aria-label="New page" title="New page" onClick={() => setUI({ newPageOpen: { notebookId: nb.id } })}><Plus size={14} /></button>
      </div>
      {open && (
        <div className="nb-pages">
          {pages.map((p) => <PageRow key={p.id} page={p} depth={1} active={p.id === curId} curId={curId} />)}
          {!pages.length && <button className="sb-item xs muted" style={{ paddingLeft: 34 }} onClick={() => setUI({ newPageOpen: { notebookId: nb.id } })}>+ Add a page</button>}
        </div>
      )}
      {at && <Menu anchor={at} items={items} onClose={() => setAt(null)} />}
    </div>
  );
}

function PageRow({ page, depth, active, flat, curId }: { page: Page; depth: number; active: boolean; flat?: boolean; curId?: ID | null }) {
  const kids = useStore(useShallow((s) => (flat ? [] : pageChildren(page.id, page.notebookId, s))));
  const [open, setOpen] = useState(true);
  const [drop, setDrop] = useState<'into' | 'before' | null>(null);
  const [at, setAt] = useState<HTMLElement | null>(null);
  const Icon = kindIcon(page.kind);
  const items: MenuEntry[] = [
    { label: 'Add sub-page', icon: FilePlus2, disabled: depth >= 2, onSelect: () => setUI({ newPageOpen: { notebookId: page.notebookId, parentId: page.id } }) },
    { label: 'Open beside', onSelect: () => setUI({ split: { kind: 'page', pageId: page.id } }) },
    { label: 'Move to trash', icon: Trash2, danger: true, disabled: page.locked, onSelect: () => trashPage(page.id) }
  ];
  return (
    <>
      <div
        className={'sb-item page-row' + (active ? ' active' : '') + (drop ? ' drop-' + drop : '')}
        style={{ paddingLeft: 10 + depth * 14 }}
        draggable={!flat}
        onDragStart={(e) => { e.dataTransfer.setData('application/x-uninote-page', page.id); e.dataTransfer.effectAllowed = 'move'; }}
        onDragOver={(e) => {
          if (flat || !e.dataTransfer.types.includes('application/x-uninote-page')) return;
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          setDrop(e.clientY < r.top + r.height * 0.35 ? 'before' : depth < 2 ? 'into' : 'before');
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={(e) => {
          e.stopPropagation();
          const id = e.dataTransfer.getData('application/x-uninote-page');
          const d = drop;
          setDrop(null);
          if (!id || id === page.id) return;
          if (d === 'into') movePage(id, page.notebookId, page.id);
          else movePage(id, page.notebookId, page.parentId, page.order);
        }}
        onContextMenu={(e) => { e.preventDefault(); setAt(e.currentTarget); }}
      >
        {!flat && kids.length > 0 ? (
          <button className="nb-toggle" onClick={() => setOpen(!open)} aria-label={open ? 'Collapse' : 'Expand'}><ChevronRight size={12} className={'chev' + (open ? ' open' : '')} /></button>
        ) : <span className="nb-toggle-sp" />}
        <button
          className="page-link grow"
          onClick={() => navigate({ name: 'page', pageId: page.id })}
          aria-current={active ? 'page' : undefined}
          aria-expanded={!flat && kids.length > 0 ? open : undefined}
          onKeyDown={(e) => {
            if (flat || !kids.length) return;
            if (e.key === 'ArrowRight') { e.preventDefault(); setOpen(true); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); setOpen(false); }
          }}
        >
          <Icon size={14} className="pr-icon" />
          <span className="ellipsis">{page.title || 'Untitled'}</span>
        </button>
        {page.status !== 'draft' && <span className={'st-dot st-' + page.status} title={page.status} />}
        {!flat && <button className="sb-act" aria-label="Page menu" onClick={(e) => setAt(e.currentTarget)}><MoreHorizontal size={13} /></button>}
      </div>
      {open && kids.map((k) => <PageRow key={k.id} page={k} depth={depth + 1} active={k.id === curId} curId={curId} />)}
      {at && <Menu anchor={at} items={items} onClose={() => setAt(null)} />}
    </>
  );
}
