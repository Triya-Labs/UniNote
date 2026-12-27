import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  MoreHorizontal, Lock, Stamp as StampIcon, FileDown, Printer, Copy, Trash2, Pin, PinOff, Layers, Grid3x3, GitCompare,
  BookmarkPlus, ShieldCheck, Send, Inbox, FolderInput, Ruler, Eye, EyeOff, AlertCircle, Tag, X, FilePlus2, Columns2, Hash, FileCode2,
  Users, ListPlus, FileType2, Sigma, Replace
} from 'lucide-react';
import type { Page, PaperStyle, StatusState, PropertyDef } from '../types';
import {
  useStore, updatePage, commitRenames, putPage, setStatus, startNewRevision, statusLabel, nextRev, sealPage, trashPage, duplicatePage,
  saveCustomKind, setUI, canEditPage, insertBlock, settings, vaultNotebooks, movePage, toast, navigate
} from '../store';
import { evaluatePage } from '../calc/engine';
import { flashCalcLine } from '../calc/events';
import { kindsFor, kindName, kindIcon, kindDef } from '../kinds';
import { BlockList } from '../editor/BlockList';
import { Menu, type MenuEntry } from '../ui/Popover';
import { ask, confirmDialog } from '../ui/Dialogs';
import { countUnsourced } from '../calc/api';
import { exportPageMarkdown, exportPageHtml, exportPageDocx, exportPageLatex, printPage, exportReviewFile, pickAndImportReview } from '../features/export';
import { focusBlock } from '../editor/focus';
import { pageWords } from '../util/words';
import { FormulaBar } from '../features/study/FormulaBar';
import { isoDateTime, relTime, longDate, isoDate, hhmm } from '../util/dates';

const PAPERS: { id: PaperStyle; label: string }[] = [
  { id: 'blank', label: 'Blank' }, { id: 'ruled', label: 'Ruled' }, { id: 'grid', label: '5 mm grid' },
  { id: 'engineering', label: 'Engineering pad' }, { id: 'isometric', label: 'Isometric' }, { id: 'dot', label: 'Dot' }
];

export const STATUS_ORDER: StatusState[] = ['draft', 'check', 'checked', 'issued'];

export function PageView({ pageId, embedded = false }: { pageId: string; embedded?: boolean }) {
  const page = useStore((s) => s.pages[pageId]);
  const vaultPaper = useStore((s) => s.vaults.find((v) => v.id === s.vaultId)?.settings.paper ?? 'blank');
  if (!page || page.trashed) {
    return <div className="page-missing empty">This page no longer exists.</div>;
  }
  const paper = page.paper ?? vaultPaper;
  return (
    <div className={`page-scroll paper-${paper}`} data-page={page.id}>
      <article className={'page' + (page.locked ? ' is-locked' : '') + (page.sealed ? ' is-sealed' : '')}>
        <PageHead page={page} embedded={embedded} />
        {page.kind === 'formula' && <FormulaBar page={page} />}
        <BlockList page={page} editable={!page.locked} embedded={false} />
        <PageFoot createdAt={page.createdAt} updatedAt={page.updatedAt} lat={page.capture?.place?.lat} lon={page.capture?.place?.lon} words={pageWords(page.blocks)} />
      </article>
    </div>
  );
}

// memo: the head re-renders when its page changes (every keystroke on this page), but not for other store traffic.
const PageHead = memo(function PageHead({ page, embedded }: { page: Page; embedded: boolean }) {
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const focusId = useStore((s) => s.ui.focusBlockId);
  const nb = useStore((s) => s.notebooks[page.notebookId]);
  const unsourced = useMemo(() => countUnsourced(page), [page.blocks, page.unitSystem, page.sigFigs]); // eslint-disable-line react-hooks/exhaustive-deps
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [statusMenu, setStatusMenu] = useState<HTMLElement | null>(null);
  const KindIcon = kindIcon(page.kind);
  const editable = canEditPage(page);
  const def = kindDef(page.kind);
  // The stamp carries who set the current state and when (spec §6.4), from the trail.
  const lastStatus = page.statusLog.length ? page.statusLog[page.statusLog.length - 1] : null;

  useEffect(() => {
    if (focusId === '__title__' && titleRef.current) {
      titleRef.current.focus();
      const l = titleRef.current.value.length;
      titleRef.current.setSelectionRange(l, l);
      setUI({ focusBlockId: null });
    }
  }, [focusId]);

  useEffect(() => {
    const el = titleRef.current;
    if (el) { el.style.height = '0'; el.style.height = el.scrollHeight + 'px'; }
  }, [page.title]);

  const statusItems: MenuEntry[] = [
    { heading: `Rev ${page.rev} · ${statusLabel(page.status)}` },
    ...STATUS_ORDER.filter((s) => s !== page.status && !page.locked).map((s) => ({
      label: s === 'issued' ? `Issue as Rev ${page.rev}` : `Set ${statusLabel(s)}`,
      icon: s === 'issued' ? Lock : StampIcon,
      sub: s === 'issued' ? 'Locks the page; Rev stays intact forever' : s === 'check' ? 'Hand to a checker' : undefined,
      onSelect: async () => {
        if (s === 'issued') {
          const ok = await confirmDialog({ title: `Issue Rev ${page.rev}?`, message: 'The page will be locked. Changes later start a new revision; this one stays intact and reachable.', confirm: 'Issue' });
          if (!ok) return;
        }
        setStatus(page.id, s);
      }
    })),
    ...(page.locked ? [{ label: `Start Rev ${nextRev(page.rev)}`, icon: FilePlus2, onSelect: () => startNewRevision(page.id) }] : []),
    '-',
    { label: 'Compare revisions', icon: GitCompare, onSelect: () => setUI({ compare: { pageId: page.id, a: 'current', b: 'current' } }) },
    ...(page.statusLog.length ? [{ heading: 'Trail' } as MenuEntry, ...page.statusLog.slice(-6).reverse().map((e) => ({ label: `${statusLabel(e.state)} · Rev ${e.rev}`, sub: `${e.by} · ${isoDateTime(e.at)}`, disabled: true }))] : [])
  ];

  const moreItems: MenuEntry[] = [
    {
      label: 'Page kind', icon: Layers, sub: kindName(page.kind), disabled: !editable,
      children: [
        ...kindsFor(settings().useCase).map((k) => ({ label: k.name, icon: k.icon, onSelect: () => changeKind(page, k.id) })),
        ...useStore.getState().customKinds.map((k) => ({ label: k.name, icon: StampIcon, onSelect: () => updatePage(page.id, { kind: `custom:${k.id}` }) }))
      ]
    },
    { label: 'Paper', icon: Grid3x3, children: PAPERS.map((p) => ({ label: p.label + ((page.paper ?? settings().paper) === p.id ? '  ✓' : ''), onSelect: () => putPage(page.id, { paper: p.id }, { touch: false }) })) },
    { label: page.showWorking ? 'Hide the working' : 'Show the working', icon: page.showWorking ? EyeOff : Eye, sub: 'Formula → numbers → result', onSelect: () => putPage(page.id, { showWorking: !page.showWorking }, { touch: false }) },
    { label: `Units: ${(page.unitSystem ?? settings().units) === 'SI' ? 'SI' : 'US customary'}`, icon: Ruler, sub: 'Display only; inputs stay as typed', onSelect: () => putPage(page.id, { unitSystem: (page.unitSystem ?? settings().units) === 'SI' ? 'US' : 'SI' }, { touch: false }) },
    {
      label: 'Significant figures', icon: Hash, sub: String(page.sigFigs ?? settings().sigFigs), onSelect: async () => {
        const v = await ask({ title: 'Significant figures for this page', initial: String(page.sigFigs ?? settings().sigFigs) });
        const n = Number(v);
        if (v && n >= 1 && n <= 12) putPage(page.id, { sigFigs: Math.round(n) }, { touch: false });
      }
    },
    '-',
    { label: page.pinned ? 'Unpin' : 'Pin to sidebar', icon: page.pinned ? PinOff : Pin, onSelect: () => putPage(page.id, { pinned: !page.pinned }, { touch: false }) },
    { label: 'Open beside', icon: Columns2, sub: 'Split view', onSelect: () => setUI({ split: { kind: 'page', pageId: page.id } }) },
    {
      label: 'Move to notebook', icon: FolderInput, onSelect: async () => {
        const nbs = vaultNotebooks().filter((n) => n.system !== 'journal');
        const id = await ask({ title: 'Move page to', label: 'Notebook', options: nbs.map((n) => ({ value: n.id, label: `${n.icon} ${n.title}` })), confirm: 'Move' });
        if (id) { movePage(page.id, id, null); toast('Moved'); }
      }
    },
    { label: 'Duplicate', icon: Copy, onSelect: () => duplicatePage(page.id) },
    ...(page.kind === 'journal' ? [{
      label: 'Meeting minutes for this day', icon: Users, sub: 'Date and time prefilled; linked from this journal page',
      onSelect: () => setUI({ newPageOpen: { kind: 'meeting', fromJournal: page.id, notebookId: vaultNotebooks().find((n) => !n.system)?.id } })
    } as MenuEntry] : []),
    ...(nb && !nb.system ? [{
      label: 'Notebook properties…', icon: ListPlus, sub: nb.properties?.length ? `${nb.properties.length} typed field${nb.properties.length === 1 ? '' : 's'}` : 'Typed fields for every page in this notebook',
      onSelect: () => navigate({ name: 'notebook', notebookId: nb.id })
    } as MenuEntry] : []),
    {
      label: 'Save as page kind', icon: BookmarkPlus, sub: 'Reuse this layout as a template', onSelect: async () => {
        const n = await ask({ title: 'Save as page kind', label: 'Name', initial: page.title || kindName(page.kind) });
        if (n) saveCustomKind(page.id, n);
      }
    },
    ...(!page.sealed && (page.kind === 'journal' || page.kind === 'experiment') ? [{
      label: 'Seal', icon: ShieldCheck, sub: 'Append-only from now on', onSelect: async () => {
        if (await confirmDialog({ title: 'Seal this record?', message: 'After sealing, the page accepts only dated addenda at the bottom — like ruling a line under a lab notebook entry.', confirm: 'Seal' })) sealPage(page.id);
      }
    } as MenuEntry] : []),
    '-',
    { label: 'Find and replace…', icon: Replace, kbd: 'Ctrl+H', onSelect: () => setUI({ dialog: { name: 'find' } }) },
    { label: 'Print / PDF', icon: Printer, kbd: 'Ctrl+P', onSelect: () => printPage(page.id) },
    { label: 'Export Markdown', icon: FileDown, onSelect: () => exportPageMarkdown(page) },
    { label: 'Export single HTML file', icon: FileCode2, onSelect: () => exportPageHtml(page) },
    { label: 'Export Word (.docx)', icon: FileType2, sub: 'Headings, calcs, tables and figures', onSelect: () => exportPageDocx(page) },
    { label: 'Export LaTeX (.tex)', icon: Sigma, sub: 'Equations, align* calcs, booktabs tables, figures', onSelect: () => exportPageLatex(page) },
    { label: 'Send for review', icon: Send, sub: 'A file a checker opens in their UniNote', onSelect: () => exportReviewFile(page) },
    { label: 'Import review…', icon: Inbox, sub: 'Merge a checker’s comments and stamp', onSelect: () => pickAndImportReview() },
    '-',
    { label: 'Move to trash', icon: Trash2, danger: true, disabled: page.locked, onSelect: () => trashPage(page.id) }
  ];

  return (
    <header className="page-head">
      <div className="ph-meta">
        <span className="ph-kind"><KindIcon size={14} /> {kindName(page.kind)}</span>
        {nb && !nb.system && <span className="ph-dot">·</span>}
        {nb && !nb.system && <span className="muted">{nb.icon} {nb.title}</span>}
        <span className="spacer" />
        {unsourced > 0 && (
          <button className="chip amber" onClick={() => jumpToUnsourced(page)} title="Inputs without a source — click to jump to the first">
            <AlertCircle size={11} /> {unsourced} input{unsourced > 1 ? 's' : ''} unsourced
          </button>
        )}
        {page.kind !== 'journal' && page.kind !== 'capture' && (
          <button className={`status-stamp st-${page.status}`} onClick={(e) => setStatusMenu(e.currentTarget)} title="Status">
            {page.locked && <Lock size={11} />}
            <span>{statusLabel(page.status)}</span>
            <span className="st-rev">Rev {page.rev}</span>
            {lastStatus && <span className="st-meta hide-phone">{lastStatus.by} · {isoDate(lastStatus.at)}</span>}
          </button>
        )}
        {!embedded && (
          <button className="btn icon sm" onClick={(e) => setMenu(e.currentTarget)} aria-label="Page menu"><MoreHorizontal size={16} /></button>
        )}
      </div>

      {page.locked && (
        <div className="banner lock">
          <Lock size={14} /> Rev {page.rev} is issued and locked.
          <button className="btn sm outline" onClick={() => startNewRevision(page.id)}>Start Rev {nextRev(page.rev)}</button>
        </div>
      )}
      {page.props?.['uninote.review'] && (
        <div className="banner review">
          <Inbox size={14} /> Review copy — add comments and stamp a status, then send it back from the History tab. The author's blocks can't be edited here.
        </div>
      )}
      {page.sealed && !page.locked && !page.props?.['uninote.review'] && (
        <div className="banner seal">
          <ShieldCheck size={14} /> Sealed by {page.sealed.by} {relTime(page.sealed.at)}. Only dated addenda can be added.
          <button className="btn sm outline" onClick={() => {
            const id = insertBlock(page.id, null, 'stamp', { kind: 'addendum', at: Date.now(), by: settings().author });
            if (id) focusBlock(id);
          }}><FilePlus2 size={12} /> Add addendum</button>
        </div>
      )}

      <textarea
        ref={titleRef}
        className="page-title serif"
        rows={1}
        value={page.title}
        readOnly={!editable || page.kind === 'journal'}
        placeholder={page.kind === 'capture' ? 'Untitled capture' : 'Untitled'}
        onChange={(e) => updatePage(page.id, { title: e.target.value.replace(/\n/g, '') })}
        onBlur={commitRenames}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'ArrowDown')) {
            e.preventDefault();
            const first = page.blocks[0];
            if (first) focusBlock(first.id, 'start');
          }
        }}
      />

      {Object.keys(page.header).length > 0 && (
        <div className={'title-block' + (def?.printTitleBlock ? ' formal' : '')}>
          {Object.entries(page.header).map(([k, v]) => (
            <label key={k} className="tb-field">
              <span className="tb-label">{k}</span>
              <input className="tb-input" value={v} readOnly={!editable} onChange={(e) => updatePage(page.id, { header: { ...page.header, [k]: e.target.value } })} placeholder="—" />
            </label>
          ))}
        </div>
      )}

      {nb && !nb.system && <PropFields page={page} defs={nb.properties ?? []} editable={editable} />}

      <Tags page={page} editable={editable} />

      {menu && <Menu anchor={menu} items={moreItems} onClose={() => setMenu(null)} width={260} placement="bottom-end" />}
      {statusMenu && <Menu anchor={statusMenu} items={statusItems} onClose={() => setStatusMenu(null)} width={270} placement="bottom-end" />}
    </header>
  );
});

function changeKind(page: Page, kind: Page['kind']) {
  const def = kindDef(kind);
  const header = { ...page.header };
  for (const k of def?.header ?? []) if (!(k in header)) header[k] = k === 'By' ? settings().author : k === 'Date' ? isoDate() : k === 'Time' ? hhmm() : '';
  const isEmpty = page.blocks.length <= 1 && !(page.blocks[0]?.data?.text);
  updatePage(page.id, { kind, header, ...(isEmpty && def ? { blocks: def.blocks() } : {}) });
}

/** Jump to the first calculation input without a source (spec §6.2: "click it, jump to the input"). */
function jumpToUnsourced(page: Page) {
  const pc = evaluatePage(page);
  for (const b of page.blocks) {
    const lines = pc.blocks.get(b.id);
    const l = lines?.find((x) => x.isInput && !x.sourced);
    if (l) {
      setUI({ flashBlockId: b.id });
      flashCalcLine({ blockId: b.id, name: l.name, line: l.i }, 250);
      return;
    }
  }
  setUI({ contextOpen: true, contextTab: 'quantities' });
}

/** Notebook-defined typed properties (Equipment no., Discipline, Sample ID …) as fields under the title block. */
const PropFields = memo(function PropFields({ page, defs, editable }: { page: Page; defs: PropertyDef[]; editable: boolean }) {
  if (!defs.length) return null;
  const set = (key: string, v: string) => putPage(page.id, { props: { ...page.props, [key]: v } });
  return (
    <div className="title-block props" aria-label="Properties">
      {defs.map((d) => {
        const v = page.props?.[d.key] ?? '';
        return (
          <label key={d.key} className="tb-field">
            <span className="tb-label">{d.label}</span>
            {d.type === 'choice' ? (
              <select className="tb-input" value={v} disabled={!editable} onChange={(e) => set(d.key, e.target.value)}>
                <option value="">—</option>
                {(d.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                {v && !(d.options ?? []).includes(v) && <option value={v}>{v}</option>}
              </select>
            ) : (
              <input className="tb-input" type={d.type === 'number' ? 'number' : d.type === 'date' ? 'date' : 'text'} inputMode={d.type === 'number' ? 'decimal' : undefined} value={v} readOnly={!editable} placeholder="—" onChange={(e) => set(d.key, e.target.value)} />
            )}
          </label>
        );
      })}
    </div>
  );
});

const Tags = memo(function Tags({ page, editable }: { page: Page; editable: boolean }) {
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState('');
  if (!page.tags.length && !editable) return null;
  const add = () => {
    const t = v.trim().replace(/^#/, '').toLowerCase();
    if (t && !page.tags.includes(t)) putPage(page.id, { tags: [...page.tags, t] });
    setV(''); setAdding(false);
  };
  return (
    <div className="page-tags">
      {page.tags.map((t) => (
        <span key={t} className="chip tag-chip">
          <button onClick={() => setUI({ searchOpen: true, searchQuery: '#' + t })}>#{t}</button>
          {editable && <button className="tag-x" aria-label={`Remove tag ${t}`} onClick={() => putPage(page.id, { tags: page.tags.filter((x) => x !== t) })}><X size={10} /></button>}
        </span>
      ))}
      {editable && (adding ? (
        <input autoFocus className="input bare tag-input" value={v} placeholder="tag" onChange={(e) => setV(e.target.value)} onBlur={add}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { setV(''); setAdding(false); } }} />
      ) : (
        <button className="chip hollow add-tag" onClick={() => setAdding(true)}><Tag size={10} /> tag</button>
      ))}
    </div>
  );
});

const PageFoot = memo(function PageFoot({ createdAt, updatedAt, lat, lon, words }: { createdAt: number; updatedAt: number; lat?: number; lon?: number; words: number }) {
  return (
    <footer className="page-foot xs muted">
      Created {isoDateTime(createdAt)} · Edited {relTime(updatedAt)}<span className="show-phone">&nbsp;· {words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
      {lat != null && lon != null && <> · 📍 {lat.toFixed(4)}, {lon.toFixed(4)}</>}
    </footer>
  );
});
