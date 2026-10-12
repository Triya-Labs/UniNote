import { useEffect, useMemo, useState } from 'react';
import {
  HardDrive, CheckCircle2, Loader2, AlertTriangle, CloudOff, WifiOff, CalendarDays, BookOpen, Zap, Search, Inbox,
  Download, X, Keyboard, FileText
} from 'lucide-react';
import {
  useStore, setUI, updateSettings, currentPageId, scratchPages, openJournal, navigate, createPage, systemNotebook,
  vaultNotebooks, useSettings, requestPersist, toast
} from '../store';
import { KINDS } from '../kinds';
import { Modal } from '../ui/Modal';
import { fmtBytes } from '../util/misc';
import type { ID, PageKind, PaperStyle } from '../types';

// ------------------------------------------------------------------ Status strip

const syncPreview = () => { try { return localStorage.getItem('uninote.sync.preview') === '1' || localStorage.getItem('uninote.sync.preview') === 'true'; } catch { return false; } };

export function StatusStrip() {
  const saveState = useStore((s) => s.saveState);
  const storage = useStore((s) => s.storage);
  const online = useStore((s) => s.online);
  const pageId = useStore((s) => currentPageId(s));
  const page = useStore((s) => (pageId ? s.pages[pageId] : undefined));
  const st = useSettings();
  const [detail, setDetail] = useState(false);
  const atRisk = !storage.persisted && !window.matchMedia?.('(display-mode: standalone)').matches;
  const lowSpace = storage.quota > 0 && storage.usage / storage.quota > 0.9;
  const units = page?.unitSystem ?? st.units;

  const state = saveState === 'saving'
    ? { icon: <Loader2 size={13} className="spin" />, text: 'Saving…', tone: '' }
    : saveState === 'error'
      ? { icon: <AlertTriangle size={13} />, text: 'Could not save — check storage', tone: 'red' }
      : lowSpace || atRisk
        ? { icon: <AlertTriangle size={13} />, text: 'Storage at risk', tone: 'amber' }
        : { icon: <CheckCircle2 size={13} />, text: 'Saved on this device', tone: 'green' };

  return (
    <footer className="status" role="status">
      <button className={'st-item st-state ' + state.tone} onClick={() => setDetail(true)}>
        {state.icon} <span className="st-label">{state.text}</span>
      </button>
      <span className="st-item hide-phone muted"><CloudOff size={13} /> {syncPreview() ? 'Sync preview · not transmitting' : 'Sync off'}</span>
      {!online && <span className="st-item amber"><WifiOff size={13} /> <span className="st-label">Offline — everything still works</span></span>}
      <span className="spacer" />
      {page && page.kind !== 'journal' && page.kind !== 'capture' && <span className="st-item hide-phone muted tnum">Rev {page.rev}</span>}
      <div className="seg st-units" role="group" aria-label="Unit system">
        <button aria-pressed={units === 'SI'} onClick={() => updateSettings({ units: 'SI' })}>SI</button>
        <button aria-pressed={units === 'US'} onClick={() => updateSettings({ units: 'US' })}>US</button>
      </div>
      <span className="st-item hide-phone muted tnum"><HardDrive size={13} /> {fmtBytes(storage.usage)}</span>
      {detail && (
        <Modal title="Storage & sync" onClose={() => setDetail(false)}>
          <div className="col" style={{ gap: 14 }}>
            <div className={'state-card ' + state.tone}>{state.icon} <b>{state.text}</b></div>
            <p className="small" style={{ margin: 0 }}>
              The copy on this device is the real one. Everything works offline. Using {fmtBytes(storage.usage)}
              {storage.quota ? ` of about ${fmtBytes(storage.quota)}` : ''}.
              {storage.persisted ? ' The browser has granted persistent storage.' : ' The browser may clear app data under storage pressure until the app is installed or persistence is granted.'}
            </p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {!storage.persisted && <button className="btn outline" onClick={async () => { const ok = await requestPersist(); toast(ok ? 'Persistent storage granted' : 'The browser declined — install the app or back up regularly', { tone: ok ? 'ok' : 'warn' }); }}>Request persistent storage</button>}
              <button className="btn outline" onClick={() => { setDetail(false); navigate({ name: 'settings' }); }}>Back up now…</button>
            </div>
            <p className="xs muted" style={{ margin: 0 }}>Sync is off. Turn it on in Settings to carry chosen notebooks to a second device.</p>
          </div>
        </Modal>
      )}
    </footer>
  );
}

// ------------------------------------------------------------------ Phone bottom bar

export function BottomBar() {
  const route = useStore((s) => s.ui.route);
  const sidebar = useStore((s) => s.ui.sidebarOpen);
  const count = useStore((s) => scratchPages(s).length);
  const isJournal = useStore((s) => { const id = currentPageId(s); return id ? s.pages[id]?.kind === 'journal' : false; });
  return (
    <nav className="bottombar" aria-label="Main">
      <button className={'bb-item' + (isJournal && !sidebar ? ' active' : '')} onClick={() => { setUI({ sidebarOpen: false }); openJournal(); }}>
        <CalendarDays size={21} /><span>Journal</span>
      </button>
      <button className={'bb-item' + (sidebar ? ' active' : '')} onClick={() => setUI({ sidebarOpen: !sidebar })}>
        <BookOpen size={21} /><span>Notebooks</span>
      </button>
      <button className="bb-capture" onClick={() => setUI({ captureOpen: true })} aria-label="Capture">
        <Zap size={26} />
      </button>
      <button className="bb-item" onClick={() => setUI({ searchOpen: true })}>
        <Search size={21} /><span>Search</span>
      </button>
      <button className={'bb-item' + (route.name === 'scratch' && !sidebar ? ' active' : '')} onClick={() => { setUI({ sidebarOpen: false }); navigate({ name: 'scratch' }); }}>
        <span className="bb-ico"><Inbox size={21} />{count > 0 && <span className="badge amber bb-badge">{count}</span>}</span><span>Scratch</span>
      </button>
    </nav>
  );
}

// ------------------------------------------------------------------ New page dialog

export function NewPageDialog() {
  const req = useStore((s) => s.ui.newPageOpen);
  const customKinds = useStore((s) => s.customKinds);
  const notebooks = useStore((s) => s.notebooks);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<PageKind>('free');
  const [nbId, setNbId] = useState<ID>('');
  useEffect(() => {
    if (req) { setTitle(''); setKind('free'); setNbId(req.notebookId ?? vaultNotebooks().find((n) => !n.system)?.id ?? systemNotebook('scratch').id); }
  }, [req]);
  if (!req) return null;
  const close = () => setUI({ newPageOpen: null });
  const create = () => {
    createPage({ notebookId: nbId, parentId: req.parentId ?? null, title: title.trim(), kind, open: true });
    close();
  };
  const nbs = vaultNotebooks({ ...useStore.getState(), notebooks }).filter((n) => n.system !== 'journal');
  return (
    <Modal title="New page" onClose={close} size="wide" footer={
      <>
        <select className="select" style={{ width: 'auto', marginRight: 'auto' }} value={nbId} onChange={(e) => setNbId(e.target.value)} aria-label="Notebook">
          {nbs.map((n) => <option key={n.id} value={n.id}>{n.icon} {n.title}</option>)}
        </select>
        <button className="btn outline" onClick={close}>Cancel</button>
        <button className="btn primary" onClick={create}>Create</button>
      </>
    }>
      <form onSubmit={(e) => { e.preventDefault(); create(); }}>
        <input autoFocus className="input np-title serif" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
      </form>
      <div className="kind-grid">
        {KINDS.map((k) => {
          const Icon = k.icon;
          return (
            <button key={k.id} className={'kind-card' + (kind === k.id ? ' sel' : '')} onClick={() => setKind(k.id)} onDoubleClick={() => { setKind(k.id); setTimeout(create); }}>
              <span className="kc-icon"><Icon size={18} /></span>
              <span className="kc-name">{k.name}</span>
              <span className="kc-blurb">{k.blurb}</span>
            </button>
          );
        })}
        {customKinds.map((k) => (
          <button key={k.id} className={'kind-card' + (kind === `custom:${k.id}` ? ' sel' : '')} onClick={() => setKind(`custom:${k.id}`)}>
            <span className="kc-icon"><FileText size={18} /></span>
            <span className="kc-name">{k.name}</span>
            <span className="kc-blurb">Your template</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Shortcut sheet

const SHORTCUTS: { group: string; items: [string, string][]; when?: string[] }[] = [
  { group: 'Anywhere', items: [['Ctrl K', 'Search & commands'], ['Ctrl Shift Space', 'Capture'], ['Ctrl J', "Today's journal"], ['Ctrl N', 'New page'], ['Ctrl \\', 'Toggle sidebar'], ['Ctrl .', 'Toggle context panel'], ['Alt ←', 'Back'], ['?', 'This sheet']] },
  { group: 'Writing', when: ['text', 'checklist', 'callout', 'quote'], items: [['/', 'Insert block'], ['=', 'Start a calculation (empty line)'], ['[[', 'Link a page'], ['((', 'Link a block'], ['@', 'Cite a source'], ['{{', 'Insert a quantity'], ['$…$', 'Inline math'], ['\\alpha + space', 'Greek & symbols'], ['# / - / 1. / [] / > / ```', 'Markdown shortcuts'], ['Ctrl B / I / E / M', 'Bold / italic / code / math'], ['Tab / Shift Tab', 'Indent / outdent'], ['Alt ↑ / ↓', 'Move block']] },
  { group: 'Calculation', when: ['calc'], items: [['name = expr', 'Define a quantity'], ['-> mm', 'Show result in a unit'], ['a < b', 'Check, shows OK / NOT OK'], ['@Page.name', 'Use a value from another page'], ['steel.S_y', 'Property card value']] },
  { group: 'Checklist', when: ['checklist'], items: [['Ctrl Enter', 'Tick item'], ['Enter on empty', 'Leave list']] },
  { group: 'Pen', when: ['sketch', 'image', 'diagram'], items: [['P', 'Pen palette'], ['E', 'Eraser'], ['L', 'Lasso'], ['Hold still', 'Straighten line / close shape'], ['Double-tap', 'Undo last stroke']] }
];

export function ShortcutSheet() {
  const open = useStore((s) => s.ui.shortcutsOpen);
  const focusType = useMemo(() => {
    if (!open) return null;
    const el = document.activeElement?.closest?.('[data-type]') as HTMLElement | null;
    return el?.dataset.type ?? null;
  }, [open]);
  if (!open) return null;
  const groups = SHORTCUTS.filter((g) => !g.when || !focusType || g.when.includes(focusType));
  return (
    <Modal title="Keyboard shortcuts" icon={<Keyboard size={18} />} onClose={() => setUI({ shortcutsOpen: false })} size="wide">
      {focusType && <p className="small muted" style={{ marginTop: 0 }}>Showing shortcuts for the {focusType} block in focus.</p>}
      <div className="sc-grid">
        {groups.map((g) => (
          <div key={g.group}>
            <div className="menu-label">{g.group}</div>
            {g.items.map(([k, v]) => (
              <div key={k} className="sc-row"><span className="small">{v}</span><span className="sc-keys">{k.split(' ').map((x, i) => <kbd key={i}>{x}</kbd>)}</span></div>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ First launch & install

export function OnboardingBar() {
  const st = useSettings();
  if (st.onboarded) return null;
  const papers: [PaperStyle, string][] = [['blank', 'Blank'], ['ruled', 'Ruled'], ['grid', 'Grid'], ['engineering', 'Eng. pad'], ['dot', 'Dot']];
  return (
    <div className="onboard" role="region" aria-label="Quick setup">
      <span className="small"><b>Welcome.</b> Two quick choices — or just start writing.</span>
      <span className="ob-group">
        <span className="xs muted">Units</span>
        <span className="seg">
          <button aria-pressed={st.units === 'SI'} onClick={() => updateSettings({ units: 'SI' })}>SI</button>
          <button aria-pressed={st.units === 'US'} onClick={() => updateSettings({ units: 'US' })}>US customary</button>
        </span>
      </span>
      <span className="ob-group">
        <span className="xs muted">Paper</span>
        <span className="seg">
          {papers.map(([id, l]) => <button key={id} aria-pressed={st.paper === id} onClick={() => updateSettings({ paper: id })}>{l}</button>)}
        </span>
      </span>
      <button className="btn sm" onClick={() => updateSettings({ onboarded: true })}>Done <X size={13} /></button>
    </div>
  );
}

export function InstallNudge() {
  const prompt = useStore((s) => s.installPrompt);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!prompt) return;
    let dismissed = false;
    try { dismissed = localStorage.getItem('install-dismissed') === '1'; } catch { /* ignore */ }
    if (dismissed) return;
    const t = setTimeout(() => setShow(true), 3 * 60_000);
    return () => clearTimeout(t);
  }, [prompt]);
  if (!show || !prompt) return null;
  const dismiss = () => { setShow(false); try { localStorage.setItem('install-dismissed', '1'); } catch { /* ignore */ } };
  return (
    <div className="install-nudge card">
      <Download size={18} className="accent-ico" />
      <div className="grow">
        <b className="small">Install UniNote on this device</b>
        <div className="xs muted">Installed apps open faster, work offline from the home screen, and the browser is far less likely to clear your notes.</div>
      </div>
      <button className="btn primary sm" onClick={async () => { prompt.prompt(); await prompt.userChoice; dismiss(); useStore.setState({ installPrompt: null }); }}>Install</button>
      <button className="btn icon sm" onClick={dismiss} aria-label="Dismiss"><X size={14} /></button>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={'toast ' + (t.tone ?? '')}>
          <span>{t.text}</span>
          {t.action && <button className="btn sm" onClick={() => { t.action!.run(); useStore.setState({ toasts: useStore.getState().toasts.filter((x) => x.id !== t.id) }); }}>{t.action.label}</button>}
        </div>
      ))}
    </div>
  );
}
