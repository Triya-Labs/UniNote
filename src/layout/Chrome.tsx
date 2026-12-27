import { useEffect, useMemo, useState, type ReactElement } from 'react';
import {
  HardDrive, CheckCircle2, Loader2, AlertTriangle, WifiOff, CalendarDays, BookOpen, Zap, Search, Inbox,
  Download, X, Keyboard, FileText, Share, SquarePlus, LayoutTemplate
} from 'lucide-react';
import {
  useStore, setUI, updateSettings, currentPageId, scratchPages, openJournal, navigate, createPage, systemNotebook,
  vaultNotebooks, useSettings, requestPersist, toast, dismissToast, insertBlock
} from '../store';
import { linkTitle } from '../util/titles';
import { kindsFor } from '../kinds';
import { USE_CASES, chooseUseCase } from '../sample';
import { pageWords } from '../util/words';
import { Modal } from '../ui/Modal';
import { fmtBytes } from '../util/misc';
import type { ID, PageKind, PaperStyle } from '../types';

// ------------------------------------------------------------------ Save / storage state (status strip + phone icon)

export const isStandalone = () => !!window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

interface AppStatus { icon: ReactElement; text: string; tone: '' | 'red' | 'amber' | 'green' | 'info'; install?: boolean }

/** Show the browser's install prompt. */
export async function installApp() {
  const prompt = useStore.getState().installPrompt;
  if (!prompt) return;
  prompt.prompt();
  await prompt.userChoice;
  useStore.setState({ installPrompt: null });
}

/** One state in words and with an icon (spec §9): Saving… / Could not save / Storage almost full / Install to keep notes
 *  safe / Saved on this device. Installing is what stops a browser from clearing notes, so where that is possible the
 *  strip says so; it is advice, not an alarm. */
export function useAppStatus(): AppStatus {
  const saveState = useStore((s) => s.saveState);
  const storage = useStore((s) => s.storage);
  const canInstall = useStore((s) => !!s.installPrompt) || isIOS();
  const unprotected = !storage.persisted && !isStandalone();
  const lowSpace = storage.quota > 0 && storage.usage / storage.quota > 0.9;
  if (saveState === 'saving') return { icon: <Loader2 size={13} className="spin" />, text: 'Saving…', tone: '' };
  if (saveState === 'error') return { icon: <AlertTriangle size={13} />, text: 'Could not save — check storage', tone: 'red' };
  if (lowSpace) return { icon: <AlertTriangle size={13} />, text: 'Storage almost full', tone: 'amber' };
  if (unprotected && canInstall) return { icon: <Download size={13} />, text: 'Install to keep notes safe', tone: 'info', install: true };
  return { icon: <CheckCircle2 size={13} />, text: 'Saved on this device', tone: 'green' };
}

function StorageModal({ state, onClose }: { state: AppStatus; onClose: () => void }) {
  const storage = useStore((s) => s.storage);
  const prompt = useStore((s) => s.installPrompt);
  return (
    <Modal title="Storage" onClose={onClose}>
      <div className="col" style={{ gap: 14 }}>
        <div className={'state-card ' + state.tone}>{state.icon} <b>{state.text}</b></div>
        <p className="small" style={{ margin: 0 }}>
          The copy on this device is the real one. Everything works offline. Using {fmtBytes(storage.usage)}
          {storage.quota ? ` of about ${fmtBytes(storage.quota)}` : ''}.
          {storage.persisted ? ' The browser has granted persistent storage.' : ' Your notes are saved. A browser can clear them when the device runs short of space, unless the app is installed or persistent storage is granted.'}
        </p>
        {isIOS() && !isStandalone() && (
          <p className="small" style={{ margin: 0 }}><Share size={13} style={{ verticalAlign: '-2px' }} /> On iPhone and iPad, add UniNote to the Home Screen (Share → <b>Add to Home Screen</b>): Safari clears data of sites not used for a week, but not of installed apps.</p>
        )}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {prompt && !isStandalone() && <button className="btn primary" onClick={async () => { await installApp(); onClose(); }}><Download size={14} /> Install UniNote</button>}
          {!storage.persisted && <button className="btn outline" onClick={async () => { const ok = await requestPersist(); toast(ok ? 'Persistent storage granted' : 'The browser declined — install the app or back up regularly', { tone: ok ? 'ok' : 'warn' }); }}>Request persistent storage</button>}
          <button className="btn outline" onClick={() => { onClose(); navigate({ name: 'settings' }); }}>Back up now…</button>
        </div>
        <p className="xs muted" style={{ margin: 0 }}>Notes never leave this device. The archive export in Settings is the backup, and the way to move to another device.</p>
      </div>
    </Modal>
  );
}

/** Phone top bar: the one state icon; tap for detail. */
export function PhoneStatusButton() {
  const state = useAppStatus();
  const [detail, setDetail] = useState(false);
  return (
    <>
      <button className={'btn icon st-phone ' + state.tone} onClick={() => setDetail(true)} aria-label={state.text} title={state.text}>
        {state.icon}
      </button>
      {detail && <StorageModal state={state} onClose={() => setDetail(false)} />}
    </>
  );
}

export function StatusStrip() {
  const storage = useStore((s) => s.storage);
  const online = useStore((s) => s.online);
  const prompt = useStore((s) => s.installPrompt);
  const pageId = useStore((s) => currentPageId(s));
  const page = useStore((s) => (pageId ? s.pages[pageId] : undefined));
  const st = useSettings();
  const state = useAppStatus();
  const [detail, setDetail] = useState(false);
  const words = useMemo(() => (page ? pageWords(page.blocks) : 0), [page?.blocks]); // eslint-disable-line react-hooks/exhaustive-deps
  const units = page?.unitSystem ?? st.units;
  // On a page with its own unit system the switch changes that page; otherwise the vault default.
  const setUnits = (u: 'SI' | 'US') => {
    if (page?.unitSystem) import('../store').then((m) => m.putPage(page.id, { unitSystem: u }, { touch: false }));
    else updateSettings({ units: u });
  };

  return (
    <footer className="status" role="status">
      <button className={'st-item st-state ' + state.tone} onClick={() => setDetail(true)}>
        {state.icon} <span className="st-label">{state.text}</span>
      </button>
      {state.install && prompt && <button className="btn sm primary st-install" onClick={() => installApp()}>Install</button>}
      {!online && <span className="st-item amber"><WifiOff size={13} /> <span className="st-label">Offline — everything still works</span></span>}
      <span className="spacer" />
      {page && <span className="st-item muted tnum" title="Words in the text, lists, callouts, quotes and tables of this page">{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>}
      {page && page.kind !== 'journal' && page.kind !== 'capture' && <span className="st-item hide-phone muted tnum">Rev {page.rev}</span>}
      <div className="seg st-units" role="group" aria-label="Unit system" title={page?.unitSystem ? 'This page overrides the vault units' : 'Vault units'}>
        <button aria-pressed={units === 'SI'} onClick={() => setUnits('SI')}>SI</button>
        <button aria-pressed={units === 'US'} onClick={() => setUnits('US')}>US</button>
      </div>
      <span className="st-item hide-phone muted tnum"><HardDrive size={13} /> {fmtBytes(storage.usage)}</span>
      {detail && <StorageModal state={state} onClose={() => setDetail(false)} />}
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
  const kinds = kindsFor(useSettings().useCase);
  const notebooks = useStore((s) => s.notebooks);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<PageKind>('free');
  const [nbId, setNbId] = useState<ID>('');
  useEffect(() => {
    if (req) { setTitle(''); setKind(req.kind ?? 'free'); setNbId(req.notebookId ?? vaultNotebooks().find((n) => !n.system)?.id ?? systemNotebook('scratch').id); }
  }, [req]);
  if (!req) return null;
  const close = () => setUI({ newPageOpen: null });
  const create = () => {
    const journal = req.fromJournal ? useStore.getState().pages[req.fromJournal] : undefined;
    // Flow G: minutes created from a journal day carry that day's date and are linked from the journal entry.
    const t = title.trim() || (journal ? `Meeting ${journal.journalDate ?? ''}`.trim() : '');
    const id = createPage({ notebookId: nbId, parentId: req.parentId ?? null, title: t, kind, open: true, header: journal?.journalDate ? { Date: journal.journalDate } : undefined });
    if (journal && id) insertBlock(journal.id, null, 'text', { text: `Meeting minutes: [[${linkTitle(t)}]]`, variant: 'p' }, { focus: false });
    close();
  };
  const nbs = vaultNotebooks({ ...useStore.getState(), notebooks }).filter((n) => n.system !== 'journal');
  return (
    <Modal title="New page" onClose={close} size="wide" footer={
      <>
        <select className="select" style={{ width: 'auto', minWidth: 0, flexShrink: 1, marginRight: 'auto' }} value={nbId} onChange={(e) => setNbId(e.target.value)} aria-label="Notebook">
          {nbs.map((n) => <option key={n.id} value={n.id}>{n.icon} {n.title}</option>)}
        </select>
        <button className="btn" onClick={() => { close(); navigate({ name: 'templates' }); }}><LayoutTemplate size={14} /> <span className="hide-phone">Worked examples</span><span className="show-phone">Examples</span></button>
        <button className="btn outline" onClick={close}>Cancel</button>
        <button className="btn primary" onClick={create}>Create</button>
      </>
    }>
      <form onSubmit={(e) => { e.preventDefault(); create(); }}>
        <input autoFocus className="input np-title serif" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
      </form>
      <div className="kind-grid">
        {kinds.map((k) => {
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
  { group: 'Anywhere', items: [['Ctrl K', 'Search & commands'], ['Ctrl Z / Ctrl Shift Z', 'Undo / redo'], ['Ctrl Shift Space', 'Capture'], ['Ctrl J', "Today's journal"], ['Ctrl N', 'New page'], ['Ctrl \\', 'Toggle sidebar'], ['Ctrl .', 'Toggle context panel'], ['Alt ←', 'Back'], ['Ctrl H', 'Find and replace'], ['?', 'This sheet'], ['Ctrl /', 'This sheet, also while typing']] },
  { group: 'Any block', items: [['Tab', 'Next block outline'], ['Enter', 'Edit the focused block'], ['Alt ↑ / ↓', 'Move block'], ['Ctrl D', 'Duplicate block'], ['Del', 'Delete block (with the block outline focused)'], ['Shift ↑ / ↓', 'Select several blocks (with the outline focused)'], ['Shift click ⠿', 'Select up to that block'], ['Tab / Shift Tab', 'Indent / outdent (text, checklist)']] },
  { group: 'Writing', when: ['text', 'checklist', 'callout', 'quote'], items: [['/', 'Insert block'], ['=', 'Start a calculation (empty line)'], ['[[', 'Link a page'], ['((', 'Link a block'], ['@', 'Cite a source'], ['{{', 'Insert a quantity'], ['$…$', 'Inline math'], ['\\alpha + space', 'Greek & symbols'], ['# / - / 1. / [] / > / ```', 'Markdown shortcuts'], ['Ctrl B / I / E / M', 'Bold / italic / code / math'], ['Ctrl Shift V', 'Paste as plain text'], ['Ctrl Shift E', 'Make a study card from the selection'], ['Esc', 'Leave the text, keep the block focused']] },
  { group: 'Calculation', when: ['calc'], items: [['name = expr', 'Define a quantity'], ['-> mm', 'Show result in a unit'], ['a < b', 'Check, shows OK / NOT OK'], ['@Page.name', 'Use a value from another page'], ['steel.S_y', 'Property card value']] },
  { group: 'Checklist', when: ['checklist'], items: [['Ctrl Enter', 'Tick item'], ['Tab / Shift Tab', 'Indent / outdent item'], ['Enter on empty', 'Leave list']] },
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
      <span className="small"><b>Welcome.</b> A few quick choices, or just start writing.</span>
      <span className="ob-group">
        <span className="xs muted">I use it for</span>
        <span className="seg">
          {USE_CASES.map((u) => <button key={u.id} aria-pressed={st.useCase === u.id} onClick={() => { void chooseUseCase(u.id); }}>{u.short}</button>)}
        </span>
      </span>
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
  // iOS never fires beforeinstallprompt; installing is what protects notes from Safari's 7-day eviction, so show a manual hint.
  const ios = isIOS() && !isStandalone();
  useEffect(() => {
    if (!prompt && !ios) return;
    let dismissed = false;
    try { dismissed = localStorage.getItem('install-dismissed') === '1'; } catch { /* ignore */ }
    if (dismissed) return;
    const t = setTimeout(() => setShow(true), 3 * 60_000);
    return () => clearTimeout(t);
  }, [prompt, ios]);
  if (!show || (!prompt && !ios)) return null;
  const dismiss = () => { setShow(false); try { localStorage.setItem('install-dismissed', '1'); } catch { /* ignore */ } };
  if (!prompt && ios) {
    return (
      <div className="install-nudge card">
        <SquarePlus size={18} className="accent-ico" />
        <div className="grow">
          <b className="small">Add UniNote to your Home Screen</b>
          <div className="xs muted">Tap <Share size={11} style={{ verticalAlign: '-1px' }} /> Share, then <b>Add to Home Screen</b>. Safari clears data from sites not used for a week, but keeps it for installed apps.</div>
        </div>
        <button className="btn icon sm" onClick={dismiss} aria-label="Dismiss"><X size={14} /></button>
      </div>
    );
  }
  return (
    <div className="install-nudge card">
      <Download size={18} className="accent-ico" />
      <div className="grow">
        <b className="small">Install UniNote on this device</b>
        <div className="xs muted">Installed apps open faster, work offline from the home screen, and the browser is far less likely to clear your notes.</div>
      </div>
      <button className="btn primary sm" onClick={async () => { await installApp(); dismiss(); }}>Install</button>
      <button className="btn icon sm" onClick={dismiss} aria-label="Dismiss"><X size={14} /></button>
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={'toast ' + (t.tone ?? '')} role={t.tone === 'err' ? 'alert' : undefined}>
          <span>{t.text}</span>
          {t.action && <button className="btn sm" onClick={() => { t.action!.run(); dismissToast(t.id); }}>{t.action.label}</button>}
          {t.sticky && <button className="btn sm icon" onClick={() => dismissToast(t.id)} aria-label="Dismiss"><X size={13} /></button>}
        </div>
      ))}
    </div>
  );
}
