import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Inbox, FolderInput, CalendarPlus, Merge, Trash2, CornerDownLeft, MapPin, Mic, PenLine, Image as ImageIcon, Paperclip,
  Zap, Camera, Type, Check, Search, FolderPlus, Keyboard
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  useStore, setUI, openPage, movePage, putPage, ensureJournal, insertBlocks, toast, systemNotebook,
  vaultNotebooks, vaultPages, createNotebook, settings, fileUrl, scratchPages
} from '../../store';
import { kindDef, kindIcon, kindName } from '../../kinds';
import { makeBlock } from '../../blocks/defaults';
import { inlineToText } from '../../editor/inline';
import { Modal } from '../../ui/Modal';
import { ask } from '../../ui/Dialogs';
import { hhmm, isoDate, longDate, relTime } from '../../util/dates';
import type { Block, ID, Page, PageKind } from '../../types';
import './scratch.css';

// ------------------------------------------------------------------ helpers shared with other views

const urlMemo = new Map<ID, string>();
/** Object URL for a stored file (cached). */
export function useFileUrl(id?: ID) {
  const [url, setUrl] = useState<string | null>(() => (id ? urlMemo.get(id) ?? null : null));
  useEffect(() => {
    if (!id) { setUrl(null); return; }
    let alive = true;
    fileUrl(id).then((u) => { if (u) urlMemo.set(id, u); if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [id]);
  return url;
}

export function Thumb({ fileId, className = '' }: { fileId: ID; className?: string }) {
  const url = useFileUrl(fileId);
  return url ? <img className={className} src={url} alt="" loading="lazy" draggable={false} /> : <span className={className + ' thumb-ph'} />;
}

export function fmtPlace(p?: { lat: number; lon: number }) {
  if (!p) return '';
  return `${Math.abs(p.lat).toFixed(4)}° ${p.lat >= 0 ? 'N' : 'S'}, ${Math.abs(p.lon).toFixed(4)}° ${p.lon >= 0 ? 'E' : 'W'}`;
}

/** First words of a capture, for a title. */
export function deriveTitle(p: Page): string {
  for (const b of p.blocks) {
    const t = b.type === 'text' ? inlineToText(b.data.text ?? '') : b.type === 'image' || b.type === 'sketch' || b.type === 'audio' ? b.data.caption ?? '' : '';
    const line = t.split('\n')[0].trim();
    if (line) return line.length > 64 ? line.slice(0, 60).replace(/\s+\S*$/, '') + '…' : line;
  }
  const at = p.capture?.at ?? p.createdAt;
  return `Capture ${isoDate(at)} ${hhmm(at)}`;
}

function summary(p: Page) {
  const photos: ID[] = [];
  let text = '';
  let audio = 0;
  let audioCount = 0;
  let ink = 0;
  let files = 0;
  for (const b of p.blocks) {
    if (b.type === 'image') { const ids = b.data.fileIds?.length ? b.data.fileIds : b.data.fileId ? [b.data.fileId] : []; photos.push(...ids); }
    else if (b.type === 'text' && b.data.text) text += (text ? '\n' : '') + inlineToText(b.data.text);
    else if (b.type === 'audio') { audioCount++; audio += b.data.duration ?? 0; }
    else if (b.type === 'sketch') ink++;
    else if (b.type === 'file') files++;
    else if (b.type === 'checklist') text += (text ? '\n' : '') + b.data.items.map((i: any) => '☐ ' + i.text).join('\n');
  }
  return { photos, text, audio, audioCount, ink, files };
}

const fmtDur = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable="true"]');
const overlayOpen = () => {
  const ui = useStore.getState().ui;
  return ui.searchOpen || ui.captureOpen || ui.locked || ui.shortcutsOpen || !!ui.newPageOpen || !!document.querySelector('.modal, .pop, .sp, .cap');
};

// ------------------------------------------------------------------ triage actions

function fileTo(p: Page, notebookId: ID, kind: PageKind, title: string) {
  const prev = { notebookId: p.notebookId, parentId: p.parentId, order: p.order, kind: p.kind, title: p.title, header: p.header };
  const at = p.capture?.at ?? p.createdAt;
  const header: Record<string, string> = {};
  const def = kindDef(kind);
  const author = settings().author;
  for (const k of def?.header ?? []) {
    header[k] = p.header[k] ?? '';
    if (!header[k]) {
      if (k === 'Date') header[k] = isoDate(at);
      else if (k === 'Time') header[k] = hhmm(at);
      else if (['By', 'Inspector', 'Operator', 'Performed by'].includes(k)) header[k] = author;
      else if (k === 'Location' && p.capture?.place) header[k] = fmtPlace(p.capture.place);
    }
  }
  movePage(p.id, notebookId);
  putPage(p.id, { kind, title: title.trim() || deriveTitle(p), header: { ...p.header, ...header } });
  const nb = useStore.getState().notebooks[notebookId];
  toast(`Filed to ${nb?.title ?? 'notebook'} as ${kindName(kind)}`, {
    action: { label: 'Undo', run: () => { putPage(p.id, prev); } }
  });
}

function stampFor(p: Page): Block {
  return makeBlock('stamp', { kind: 'time', at: p.capture?.at ?? p.createdAt, place: p.capture?.place, text: 'From Scratch' });
}

function appendToPage(p: Page, targetId: ID, label: string) {
  const target = useStore.getState().pages[targetId];
  if (!target) return;
  if (target.locked) { toast(`“${target.title}” is issued and locked — start a new revision first`, { tone: 'warn' }); return false; }
  const blocks = [stampFor(p), ...p.blocks.filter((b) => !(b.type === 'text' && !b.data.text?.trim()))];
  if (p.title) blocks.splice(1, 0, makeBlock('text', { text: p.title, variant: 'h3' }));
  insertBlocks(targetId, null, blocks);
  putPage(p.id, { trashed: true });
  const ids = new Set(blocks.map((b) => b.id));
  toast(label, {
    action: {
      label: 'Undo',
      run: () => {
        putPage(targetId, (t) => ({ blocks: t.blocks.filter((b) => !ids.has(b.id)) }));
        putPage(p.id, { trashed: false });
      }
    }
  });
  return true;
}

function appendToJournal(p: Page) {
  const jid = ensureJournal(isoDate());
  return appendToPage(p, jid, "Appended to today's journal");
}

function discard(p: Page) {
  putPage(p.id, { trashed: true });
  toast('Capture discarded', { action: { label: 'Undo', run: () => putPage(p.id, { trashed: false }) } });
}

// ------------------------------------------------------------------ view

export function ScratchView() {
  const { pages, notebooks, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, notebooks: s.notebooks, vaultId: s.vaultId })));
  const list = useMemo(() => scratchPages({ ...useStore.getState(), pages, notebooks, vaultId }), [pages, notebooks, vaultId]);
  const [sel, setSel] = useState(0);
  const [leaving, setLeaving] = useState<Record<ID, string>>({});
  const [dialog, setDialog] = useState<{ kind: 'move' | 'merge'; page: Page } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const visible = list;
  const cur = visible[Math.min(sel, visible.length - 1)];

  useEffect(() => { if (sel > visible.length - 1) setSel(Math.max(0, visible.length - 1)); }, [visible.length, sel]);

  const animate = (p: Page, dir: string, fn: () => unknown) => {
    setLeaving((l) => ({ ...l, [p.id]: dir }));
    const reduce = document.documentElement.dataset.motion === 'reduce';
    setTimeout(() => {
      const ok = fn();
      setLeaving((l) => { const { [p.id]: _, ...rest } = l; return rest; });
      void ok;
    }, reduce ? 0 : 260);
  };

  const act = (what: 'move' | 'journal' | 'merge' | 'discard' | 'open', p = cur) => {
    if (!p) return;
    if (what === 'open') openPage(p.id);
    else if (what === 'move') setDialog({ kind: 'move', page: p });
    else if (what === 'merge') setDialog({ kind: 'merge', page: p });
    else if (what === 'journal') animate(p, 'up', () => appendToJournal(p));
    else if (what === 'discard') animate(p, 'out', () => discard(p));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || overlayOpen() || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key;
      if (k === 'ArrowDown' || k === 'j' || k === 'J') { e.preventDefault(); setSel((s) => Math.min(visible.length - 1, s + 1)); }
      else if (k === 'ArrowUp' || k === 'k' || k === 'K') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
      else if (k === 'm' || k === 'M') { e.preventDefault(); act('move'); }
      else if (k === 'a' || k === 'A') { e.preventDefault(); act('journal'); }
      else if (k === 'g' || k === 'G') { e.preventDefault(); act('merge'); }
      else if (k === 'd' || k === 'D' || k === 'Delete') { e.preventDefault(); act('discard'); }
      else if (k === 'Enter') { e.preventDefault(); act('open'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const el = listRef.current?.querySelector('.sc-card.sel') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [sel]);

  return (
    <div className="view scratch-view">
      <div className="view-head sc-head">
        <span className="sc-head-ico"><Inbox size={22} /></span>
        <div className="grow">
          <h1>Scratch <span className="sc-count tnum">{list.length}</span></h1>
          <p className="small muted sc-lede">Captures land here first, stamped with time{list.some((p) => p.capture?.place) ? ' and place' : ''}. File each one: move it to a notebook, append it to today's journal, merge it into a page, or discard it.</p>
        </div>
        <button className="btn primary" onClick={() => setUI({ captureOpen: true })}><Zap size={15} /> Capture</button>
      </div>

      {list.length > 0 && (
        <div className="sc-keys hide-phone" aria-label="Triage keys">
          <Keyboard size={14} className="muted" />
          <span><kbd>↑</kbd><kbd>↓</kbd> select</span>
          <span><kbd>M</kbd> move to notebook</span>
          <span><kbd>A</kbd> append to journal</span>
          <span><kbd>G</kbd> merge into page</span>
          <span><kbd>D</kbd> discard</span>
          <span><kbd>↵</kbd> open</span>
        </div>
      )}

      {list.length === 0 ? <InboxZero /> : (
        <div className="sc-list" ref={listRef} role="listbox" aria-label="Captures">
          {visible.map((p, i) => (
            <CaptureItem
              key={p.id}
              page={p}
              selected={i === sel}
              leaving={leaving[p.id]}
              onSelect={() => setSel(i)}
              onAct={(w) => { setSel(i); act(w, p); }}
            />
          ))}
        </div>
      )}

      {dialog?.kind === 'move' && <MoveDialog page={dialog.page} onClose={() => setDialog(null)} onDone={(nb, kind, title) => { const p = dialog.page; setDialog(null); animate(p, 'right', () => fileTo(p, nb, kind, title)); }} />}
      {dialog?.kind === 'merge' && <MergeDialog page={dialog.page} onClose={() => setDialog(null)} onDone={(target) => { const p = dialog.page; setDialog(null); const t = useStore.getState().pages[target]; animate(p, 'right', () => appendToPage(p, target, `Merged into “${t?.title || 'Untitled'}”`)); }} />}
    </div>
  );
}

function CaptureItem({ page, selected, leaving, onSelect, onAct }: {
  page: Page; selected: boolean; leaving?: string; onSelect: () => void; onAct: (w: 'move' | 'journal' | 'merge' | 'discard' | 'open') => void;
}) {
  const s = summary(page);
  const at = page.capture?.at ?? page.createdAt;
  const isToday = isoDate(at) === isoDate();
  return (
    <div
      role="option"
      aria-selected={selected}
      className={'sc-card card' + (selected ? ' sel' : '') + (leaving ? ' leaving-' + leaving : '')}
      onClick={onSelect}
      onDoubleClick={() => onAct('open')}
    >
      <div className="sc-meta">
        <span className="sc-time tnum"><b>{hhmm(at)}</b> {isToday ? 'today' : longDate(at)}</span>
        <span className="xs muted">{relTime(at)}</span>
        {page.capture?.place && <span className="chip"><MapPin size={11} /> <span className="tnum">{fmtPlace(page.capture.place)}</span></span>}
        {page.kind !== 'capture' && <span className="chip accent">{kindName(page.kind)}</span>}
      </div>
      {page.title && <div className="sc-title sc-open" onClick={() => onAct('open')}>{page.title}</div>}
      {s.photos.length > 0 && (
        <div className="sc-photos sc-open" onClick={() => onAct('open')} title="Open">
          {s.photos.slice(0, 6).map((id, i) => (
            <span key={id + i} className="sc-photo">
              <Thumb fileId={id} />
              {i === 5 && s.photos.length > 6 && <b className="sc-photo-more">+{s.photos.length - 6}</b>}
            </span>
          ))}
        </div>
      )}
      {s.text ? <div className="sc-text serif sc-open" onClick={() => onAct('open')} title="Open">{s.text}</div> : !s.photos.length && !s.audioCount && !s.ink && <div className="sc-text muted small">Empty capture</div>}
      <div className="sc-foot">
        <div className="sc-ind">
          {s.photos.length > 0 && <span className="chip"><ImageIcon size={11} /> {s.photos.length} {s.photos.length === 1 ? 'photo' : 'photos'}</span>}
          {s.audioCount > 0 && <span className="chip violet"><Mic size={11} /> Voice {fmtDur(s.audio)}</span>}
          {s.ink > 0 && <span className="chip"><PenLine size={11} /> Ink</span>}
          {s.files > 0 && <span className="chip"><Paperclip size={11} /> {s.files} {s.files === 1 ? 'file' : 'files'}</span>}
        </div>
        <span className="spacer" />
        <div className="sc-acts">
          <button className="btn sm" onClick={(e) => { e.stopPropagation(); onAct('move'); }} title="Move to a notebook (M)"><FolderInput size={14} /> <span className="sc-act-l">Move</span> <kbd className="hide-phone">M</kbd></button>
          <button className="btn sm" onClick={(e) => { e.stopPropagation(); onAct('journal'); }} title="Append to today's journal (A)"><CalendarPlus size={14} /> <span className="sc-act-l">Journal</span> <kbd className="hide-phone">A</kbd></button>
          <button className="btn sm" onClick={(e) => { e.stopPropagation(); onAct('merge'); }} title="Merge into an existing page (G)"><Merge size={14} /> <span className="sc-act-l">Merge</span> <kbd className="hide-phone">G</kbd></button>
          <button className="btn sm danger" onClick={(e) => { e.stopPropagation(); onAct('discard'); }} title="Discard (D)" aria-label="Discard"><Trash2 size={14} /> <kbd className="hide-phone">D</kbd></button>
          <button className="btn sm outline" onClick={(e) => { e.stopPropagation(); onAct('open'); }} title="Open (Enter)"><CornerDownLeft size={14} /> Open</button>
        </div>
      </div>
    </div>
  );
}

function InboxZero() {
  return (
    <div className="sc-zero">
      <svg className="sc-zero-art" viewBox="0 0 220 150" aria-hidden>
        <defs>
          <linearGradient id="scz" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.16" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <ellipse cx="110" cy="132" rx="78" ry="9" fill="var(--line)" />
        <path d="M42 78 L62 34 H158 L178 78 V118 a8 8 0 0 1 -8 8 H50 a8 8 0 0 1 -8 -8 Z" fill="var(--raised)" stroke="var(--line-strong)" strokeWidth="2" />
        <path d="M42 78 H82 a6 6 0 0 1 6 6 a22 10 0 0 0 44 0 a6 6 0 0 1 6 -6 H178" fill="url(#scz)" stroke="var(--line-strong)" strokeWidth="2" />
        <circle cx="110" cy="56" r="17" fill="var(--green-soft)" stroke="var(--green)" strokeWidth="2" />
        <path d="M101 56 l6 6 l12 -13" fill="none" stroke="var(--green)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <g fill="var(--accent)" opacity="0.5"><circle cx="30" cy="40" r="2.5" /><circle cx="192" cy="30" r="2" /><circle cx="200" cy="70" r="2.5" /><circle cx="20" cy="88" r="2" /></g>
      </svg>
      <h2>Inbox zero</h2>
      <p className="small muted">Everything captured has been filed. New captures appear here, newest first.</p>
      <div className="sc-zero-icons">
        <span><Camera size={16} /> Photos</span>
        <span><Type size={16} /> Text</span>
        <span><PenLine size={16} /> Ink</span>
        <span><Mic size={16} /> Voice</span>
      </div>
      <button className="btn primary" onClick={() => setUI({ captureOpen: true })}><Zap size={15} /> Capture something <kbd className="hide-phone">Ctrl Shift Space</kbd></button>
    </div>
  );
}

// ------------------------------------------------------------------ dialogs

const MOVE_KINDS: PageKind[] = ['site', 'free', 'calc', 'experiment', 'meeting', 'literature', 'decision', 'procedure'];

function MoveDialog({ page, onClose, onDone }: { page: Page; onClose: () => void; onDone: (nb: ID, kind: PageKind, title: string) => void }) {
  const notebooks = useStore(useShallow((s) => vaultNotebooks(s).filter((n) => !n.system)));
  const lastNb = (() => { try { return localStorage.getItem('uninote.scratch.lastNb') ?? ''; } catch { return ''; } })();
  const [i, setI] = useState(() => Math.max(0, notebooks.findIndex((n) => n.id === lastNb)));
  const [kind, setKind] = useState<PageKind>(() => (page.capture && page.blocks.some((b) => b.type === 'image') ? 'site' : 'free'));
  const [title, setTitle] = useState(page.title || deriveTitle(page));
  const go = (idx = i) => {
    const nb = notebooks[idx];
    if (!nb) return;
    try { localStorage.setItem('uninote.scratch.lastNb', nb.id); } catch { /* ignore */ }
    onDone(nb.id, kind, title);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(notebooks.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(); }
    else if (/^[1-9]$/.test(e.key) && e.altKey) { e.preventDefault(); setKind(MOVE_KINDS[Number(e.key) - 1] ?? kind); }
  };
  return (
    <Modal title="Move to a notebook" icon={<FolderInput size={18} />} onClose={onClose} footer={
      <>
        <span className="xs muted" style={{ marginRight: 'auto' }}><kbd>↑</kbd><kbd>↓</kbd> notebook · <kbd>↵</kbd> move</span>
        <button className="btn outline" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => go()} disabled={!notebooks.length}><Check size={15} /> Move</button>
      </>
    }>
      <div className="col" style={{ gap: 14 }} onKeyDown={onKey}>
        <div className="field">
          <label>Title</label>
          <input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => e.target.select()} />
        </div>
        <div className="field">
          <label>File as</label>
          <div className="sc-kinds">
            {MOVE_KINDS.map((k, n) => {
              const Icon = kindIcon(k);
              const name = k === 'site' ? 'Site note' : k === 'calc' ? 'Calculation' : kindName(k).replace(' / checklist', '').replace(' record', '').replace(' minutes', '');
              return <button key={k} className={'chip' + (kind === k ? ' accent' : '')} aria-pressed={kind === k} onClick={() => setKind(k)} title={`${kindName(k)} (Alt+${n + 1})`}><Icon size={12} /> {name}</button>;
            })}
          </div>
        </div>
        <div className="field">
          <label>Notebook</label>
          <div className="sc-picklist" role="listbox">
            {notebooks.map((n, idx) => (
              <button key={n.id} role="option" aria-selected={idx === i} className={'sc-pick' + (idx === i ? ' sel' : '')} onMouseEnter={() => setI(idx)} onClick={() => go(idx)}>
                <span className="sc-pick-ico">{n.icon}</span> <span className="grow ellipsis">{n.title}</span>
                <span className="xs muted tnum">{((c) => `${c} ${c === 1 ? 'page' : 'pages'}`)(vaultPages().filter((p) => p.notebookId === n.id).length)}</span>
              </button>
            ))}
            <button className="sc-pick" onClick={async () => {
              const t = await ask({ title: 'New notebook', label: 'Name', placeholder: 'e.g. Pump skid 2026' });
              if (t) { const id = createNotebook(t); onDone(id, kind, title); }
            }}><span className="sc-pick-ico"><FolderPlus size={15} /></span> <span className="grow">New notebook…</span></button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function MergeDialog({ page, onClose, onDone }: { page: Page; onClose: () => void; onDone: (target: ID) => void }) {
  const { pages, notebooks, recents, vaultId } = useStore(useShallow((s) => ({ pages: s.pages, notebooks: s.notebooks, recents: s.recents, vaultId: s.vaultId })));
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const scratchId = systemNotebook('scratch')?.id;
  const items = useMemo(() => {
    const all = Object.values(pages).filter((p) => p.vaultId === vaultId && !p.trashed && p.notebookId !== scratchId && p.id !== page.id);
    const rank = (p: Page) => { const r = recents.indexOf(p.id); return r >= 0 ? 1e15 - r : p.updatedAt; };
    const needle = q.trim().toLowerCase();
    return all.filter((p) => !needle || (p.title || 'untitled').toLowerCase().includes(needle)).sort((a, b) => rank(b) - rank(a)).slice(0, 60);
  }, [pages, vaultId, scratchId, page.id, recents, q]);
  useEffect(() => setI(0), [q]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[i]) onDone(items[i].id); }
  };
  return (
    <Modal title="Merge into a page" icon={<Merge size={18} />} onClose={onClose}>
      <div className="col" style={{ gap: 10 }} onKeyDown={onKey}>
        <div className="sc-search">
          <Search size={15} className="muted" />
          <input className="input bare" autoFocus placeholder="Find a page by title…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <p className="xs muted" style={{ margin: 0 }}>The capture's blocks are appended at the end of the page under a time stamp.</p>
        <div className="sc-picklist tall" role="listbox">
          {items.map((p, idx) => {
            const Icon = kindIcon(p.kind);
            const nb = notebooks[p.notebookId];
            return (
              <button key={p.id} role="option" aria-selected={idx === i} className={'sc-pick' + (idx === i ? ' sel' : '')} onMouseEnter={() => setI(idx)} onClick={() => onDone(p.id)} disabled={p.locked}>
                <Icon size={15} className="muted" /> <span className="grow ellipsis">{p.title || 'Untitled'}</span>
                <span className="xs muted ellipsis" style={{ maxWidth: 160 }}>{nb?.icon} {nb?.title}</span>
                {p.locked && <span className="chip">Locked</span>}
              </button>
            );
          })}
          {!items.length && <div className="empty">No page matches.</div>}
        </div>
      </div>
    </Modal>
  );
}

