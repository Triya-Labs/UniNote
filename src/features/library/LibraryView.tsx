import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Library, Plus, Search, Upload, Download, FileDown, ArrowLeft, Paperclip, TriangleAlert, BookOpenText, Trash2, MoreHorizontal,
  Replace, ExternalLink, RefreshCw, Check, Quote, FileSymlink, Loader2, ClipboardPaste, CornerDownLeft, Link2, Columns2, X,
  ArrowRight, Undo2, NotebookPen, WifiOff, CircleHelp
} from 'lucide-react';
import type { DocType, ID, Source, SourceKind } from '../../types';
import {
  useStore, navigate, updateSource, deleteSource, addSource, putFile, getFile, openPage, vaultPages, toast, settings
} from '../../store';
import { Menu, type MenuEntry } from '../../ui/Popover';
import { ask, confirmDialog } from '../../ui/Dialogs';
import { download, fmtBytes } from '../../util/misc';
import { relTime } from '../../util/dates';
import { kindIcon } from '../../kinds';
import {
  DOC_META, DOC_TYPES, KIND_META, SOURCE_KINDS, fullCitation, shortLabel, sourceHaystack, sourceIcon, sourceTone, typeLabel
} from '../sources/model';
import { useCitationCounts, useCitingBlocks, groupByPage, type Citation } from '../sources/citations';
import { openSourcePdf, startLiteratureNote, markSuperseded } from '../sources/actions';
import { toBibtexFile, sourceToBibtex, looksLikeBibtex } from '../sources/bibtex';
import { extractDoi, fetchDoi, OfflineError } from '../sources/doi';
import { pdfThumb } from '../pdf/pdfjs';
import { addPdfFiles, importBibtex, importBibFiles, importDoi, reportImport } from './import';
import '../sources/sources.css';
import './library.css';

type Filter = 'all' | DocType | Exclude<SourceKind, 'document'> | 'superseded';
type Sort = 'recent' | 'title' | 'year';

const filterOf = (s: Source): Filter => (s.kind === 'document' ? s.docType ?? 'other' : s.kind);
const FILTER_LABEL = (f: Filter): string =>
  f === 'all' ? 'All' : f === 'superseded' ? 'Superseded' : f in DOC_META ? DOC_META[f as DocType].plural : KIND_META[f as SourceKind].plural;
const FILTER_ORDER: Filter[] = ['all', 'standard', 'paper', 'datasheet', 'drawing', 'book', 'web', 'other', 'measurement', 'assumption', 'page', 'superseded'];

export function LibraryView({ sourceId }: { sourceId?: string }) {
  const sourcesMap = useStore((s) => s.sources);
  const vaultId = useStore((s) => s.vaultId);
  const online = useStore((s) => s.online);
  const counts = useCitationCounts();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>(() => { try { return (localStorage.getItem('lib.sort') as Sort) || 'recent'; } catch { return 'recent'; } });
  const [confirmIds, setConfirmIds] = useState<Set<ID>>(new Set());
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  useEffect(() => { try { localStorage.setItem('lib.sort', sort); } catch { /* ignore */ } }, [sort]);

  const all = useMemo(() => Object.values(sourcesMap).filter((s) => s.vaultId === vaultId), [sourcesMap, vaultId]);
  const filterCounts = useMemo(() => {
    const m = new Map<Filter, number>([['all', all.length]]);
    for (const s of all) {
      m.set(filterOf(s), (m.get(filterOf(s)) ?? 0) + 1);
      if (s.superseded) m.set('superseded', (m.get('superseded') ?? 0) + 1);
    }
    return m;
  }, [all]);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out = all
      .filter((s) => filter === 'all' || (filter === 'superseded' ? s.superseded : filterOf(s) === filter))
      .filter((s) => { const h = sourceHaystack(s); return words.every((w) => h.includes(w)); });
    out.sort((a, b) =>
      sort === 'title' ? (a.identifier || a.title).localeCompare(b.identifier || b.title, undefined, { numeric: true, sensitivity: 'base' })
        : sort === 'year' ? (Number(b.year) || 0) - (Number(a.year) || 0) || a.title.localeCompare(b.title)
          : b.updatedAt - a.updatedAt);
    return out;
  }, [all, q, filter, sort]);

  const selected = sourceId && sourcesMap[sourceId] ? sourcesMap[sourceId] : undefined;
  const select = (id?: ID) => navigate({ name: 'library', sourceId: id }, { replace: true });

  // ------------------------------------------------------------- adding
  const addPdfs = async (files: File[]) => {
    if (!files.length) return;
    setBusy(`Reading ${files.length === 1 ? files[0].name : files.length + ' PDFs'}…`);
    try {
      const ids = await addPdfFiles(files);
      setConfirmIds((c) => new Set([...c, ...ids]));
      select(ids.at(-1));
      toast(ids.length === 1 ? 'PDF added — confirm the title, authors and year' : `${ids.length} PDFs added — confirm each entry`);
    } finally { setBusy(null); }
  };
  const handleFiles = async (files: File[]) => {
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const bibs = files.filter((f) => /\.(bib|bibtex|txt)$/i.test(f.name));
    if (bibs.length) { const r = await importBibFiles(bibs); reportImport(r); if (r.ok && r.ids.length) select(r.ids.at(-1)); }
    if (pdfs.length) await addPdfs(pdfs);
    if (!pdfs.length && !bibs.length) toast('Drop PDFs or .bib files to add them to the Library.', { tone: 'warn' });
  };
  const importText = async (text: string): Promise<boolean> => {
    const t = text.trim();
    if (!t) return false;
    if (looksLikeBibtex(t)) {
      const r = importBibtex(t);
      reportImport(r);
      if (r.ok) select(r.ids.at(-1) ?? r.dupes.at(-1));
      return r.ok;
    }
    if (extractDoi(t)) {
      setBusy('Looking up the DOI…');
      try {
        const r = await importDoi(t);
        if (r.ok) { reportImport(r); select(r.ids.at(-1) ?? r.dupes.at(-1)); return true; }
        if (r.offline || r.doi) {
          const ok = await confirmDialog({
            title: r.offline ? 'You are offline' : 'DOI lookup failed',
            message: (r.offline ? 'Fetching a citation by DOI needs a connection — everything else works offline.' : r.message.replace(/ ?(Check the DOI, or )?[Tt]ype the details by hand\.?$/, '')) +
              ` Create the entry now with DOI ${r.doi} and type the rest by hand? You can fill it from doi.org later.`,
            confirm: 'Enter by hand'
          });
          if (ok) {
            const id = addSource({ kind: 'document', docType: 'paper', title: '', doi: r.doi });
            setConfirmIds((c) => new Set([...c, id]));
            select(id);
          }
          return ok;
        }
        reportImport(r);
        return false;
      } finally { setBusy(null); }
    }
    toast('Paste a DOI (10.…) or a BibTeX entry (@article{…}).', { tone: 'warn' });
    return false;
  };
  const newSource = () => {
    const id = addSource({ kind: 'document', docType: 'paper', title: '' });
    setConfirmIds((c) => new Set([...c, id]));
    select(id);
  };

  // Paste a DOI or BibTeX anywhere in the Library (when not typing in a field).
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.closest?.('input,textarea,[contenteditable="true"]')) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { e.preventDefault(); handleFiles(files); return; }
      const text = e.clipboardData?.getData('text') ?? '';
      if (looksLikeBibtex(text) || extractDoi(text)) { e.preventDefault(); importText(text); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const exportBib = () => {
    const docs = list.filter((s) => s.kind === 'document' || s.kind === 'measurement');
    if (!docs.length) { toast('Nothing to export in this view.', { tone: 'warn' }); return; }
    download(filter === 'all' && !q ? 'library.bib' : `library-${filter}.bib`, toBibtexFile(docs), 'application/x-bibtex');
    toast(`Exported ${docs.length} entr${docs.length === 1 ? 'y' : 'ies'} as BibTeX`);
  };

  const dropProps = {
    onDragEnter: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { dragDepth.current++; setDrag(true); } },
    onDragLeave: () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDrag(false); },
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); dragDepth.current = 0; setDrag(false);
      handleFiles([...e.dataTransfer.files]);
    }
  };

  return (
    <div className="lib-wrap">
    <div className={'lib' + (selected ? ' has-sel' : '')} {...dropProps}>
      <div className="lib-list-pane">
        <header className="lib-head">
          <div className="lib-head-row">
            <span className="lib-logo"><Library size={20} /></span>
            <div className="grow">
              <h1 className="serif">Library</h1>
              <div className="xs muted tnum">{all.length} source{all.length === 1 ? '' : 's'} on the shelf</div>
            </div>
            <button className="btn icon sm" onClick={exportBib} title="Export BibTeX (this view)" aria-label="Export BibTeX"><FileDown size={16} /></button>
            <button className="btn primary sm" onClick={newSource}><Plus size={15} /> New</button>
          </div>
          <div className="lib-add">
            <button className="btn outline sm" onClick={() => fileInput.current?.click()}><Upload size={14} /> Add PDF</button>
            <button className="btn outline sm" onClick={() => setImportOpen((o) => !o)} aria-expanded={importOpen}><ClipboardPaste size={14} /> DOI or BibTeX</button>
            <input ref={fileInput} type="file" accept="application/pdf,.pdf,.bib" multiple hidden onChange={(e) => { handleFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
          </div>
          {importOpen && <ImportBox online={online} onSubmit={async (t) => { if (await importText(t)) setImportOpen(false); }} onClose={() => setImportOpen(false)} />}
          <div className="lib-search">
            <Search size={15} className="muted" />
            <input className="input bare" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, author, identifier, DOI…" aria-label="Search the Library" />
            {q && <button className="btn icon sm" onClick={() => setQ('')} aria-label="Clear search"><X size={14} /></button>}
          </div>
          <div className="lib-filters" role="group" aria-label="Filter by type">
            {FILTER_ORDER.filter((f) => f === 'all' || (filterCounts.get(f) ?? 0) > 0).map((f) => (
              <button key={f} className={'chip' + (f === 'superseded' ? ' amber' : '')} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                {f === 'superseded' && <TriangleAlert size={11} />}
                {FILTER_LABEL(f)} <span className="tnum lib-fc">{filterCounts.get(f) ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="lib-sortrow">
            <span className="xs muted tnum">{list.length === all.length ? `${list.length} shown` : `${list.length} of ${all.length}`}</span>
            <span className="spacer" />
            <div className="seg" role="group" aria-label="Sort">
              {(['recent', 'title', 'year'] as Sort[]).map((s) => (
                <button key={s} aria-pressed={sort === s} onClick={() => setSort(s)}>{s === 'recent' ? 'Recent' : s === 'title' ? 'Title' : 'Year'}</button>
              ))}
            </div>
          </div>
        </header>
        {busy && <div className="lib-busy"><Loader2 size={14} className="spin" /> {busy}</div>}
        <div className="lib-list" role="listbox" aria-label="Sources">
          {list.map((s) => (
            <LibItem key={s.id} s={s} active={s.id === selected?.id} cites={counts.get(s.id) ?? 0} fresh={confirmIds.has(s.id)} onClick={() => select(s.id)} />
          ))}
          {!list.length && (
            <div className="empty lib-empty">
              <Library size={26} />
              {all.length ? 'No source matches this view.' : <>The Library is empty. Drop a PDF here, paste a DOI or a BibTeX entry, or create one by hand.</>}
            </div>
          )}
        </div>
      </div>

      <div className="lib-detail-pane">
        {selected ? (
          <SourceDetail
            key={selected.id}
            src={selected}
            confirming={confirmIds.has(selected.id)}
            onConfirmed={() => setConfirmIds((c) => { const n = new Set(c); n.delete(selected.id); return n; })}
            onBack={() => select(undefined)}
            onSelect={select}
          />
        ) : (
          <div className="lib-placeholder">
            <div className="lib-drop-hint">
              <Upload size={26} />
              <div className="serif" style={{ fontSize: 20 }}>Drop a PDF onto the Library</div>
              <p className="small muted">An entry is created with the file attached. Confirm the title, authors and year, then read it beside a note — highlights become excerpts that carry the page number.</p>
              <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
                <button className="btn outline sm" onClick={() => fileInput.current?.click()}><Upload size={14} /> Choose PDF</button>
                <button className="btn outline sm" onClick={() => setImportOpen(true)}><ClipboardPaste size={14} /> Paste a DOI or BibTeX</button>
              </div>
              {!online && <div className="xs muted row" style={{ justifyContent: 'center' }}><WifiOff size={12} /> Offline — DOI lookup waits for a connection; everything else works.</div>}
            </div>
          </div>
        )}
      </div>

      {drag && (
        <div className="lib-dropzone" aria-hidden="true">
          <div className="lib-dropzone-card">
            <Upload size={28} />
            <div className="serif">Drop to add to the Library</div>
            <div className="xs muted">PDFs become entries with the file attached · .bib files are imported</div>
          </div>
        </div>
      )}
    </div>
    </div>
  );
}

// ------------------------------------------------------------------ import box

function ImportBox({ online, onSubmit, onClose }: { online: boolean; onSubmit: (t: string) => void; onClose: () => void }) {
  const [t, setT] = useState('');
  const isBib = looksLikeBibtex(t);
  const doi = !isBib ? extractDoi(t) : null;
  return (
    <div className="lib-import">
      <textarea
        autoFocus
        className="textarea mono"
        rows={isBib ? 6 : 2}
        value={t}
        onChange={(e) => setT(e.target.value)}
        placeholder={'10.1017/CBO9781107338760\n— or —\n@book{brennen1994, title = {Cavitation and Bubble Dynamics}, …}'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (!isBib && !e.shiftKey))) { e.preventDefault(); onSubmit(t); }
          if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
        }}
        aria-label="DOI or BibTeX"
      />
      <div className="row">
        <span className="xs muted">
          {isBib ? 'BibTeX — every entry will be added' : doi ? (online ? `DOI ${doi} — looked up at doi.org` : 'Offline — you can still enter it by hand') : 'Paste a DOI or BibTeX entries'}
        </span>
        <span className="spacer" />
        <button className="btn sm" onClick={onClose}>Cancel</button>
        <button className="btn primary sm" disabled={!isBib && !doi} onClick={() => onSubmit(t)}>
          {isBib ? 'Import' : 'Look up'} <CornerDownLeft size={12} />
        </button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ list item

function LibItem({ s, active, cites, fresh, onClick }: { s: Source; active: boolean; cites: number; fresh: boolean; onClick: () => void }) {
  const Icon = sourceIcon(s);
  const pageTitle = useStore((st) => (s.kind === 'page' && s.pageId ? st.pages[s.pageId]?.title : undefined));
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (active) ref.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const sub = s.kind === 'document'
    ? [s.identifier && s.identifier !== s.title ? s.identifier : null, s.authors ? shortLabel({ ...s, identifier: undefined }) : s.publisher, !s.authors && s.year].filter(Boolean).join(' · ')
    : s.kind === 'measurement' ? [s.instrument, s.measuredAt && new Date(s.measuredAt).toLocaleDateString()].filter(Boolean).join(' · ')
      : s.kind === 'page' ? 'Page in this vault' : 'Stated assumption';
  return (
    <button ref={ref} role="option" aria-selected={active} className={`lib-item tone-${sourceTone({ ...s, superseded: false })}` + (active ? ' active' : '') + (s.superseded ? ' is-superseded' : '')} onClick={onClick}>
      <span className="lib-ic"><Icon size={17} strokeWidth={1.7} /></span>
      <span className="lib-item-main">
        <span className="lib-item-title">{(s.kind === 'page' ? pageTitle : null) ?? s.title ?? <i className="muted">Untitled</i>}{!s.title && s.kind !== 'page' && <i className="muted">Untitled source</i>}</span>
        <span className="lib-item-sub">{typeLabel(s)}{sub ? ` · ${sub}` : ''}</span>
        <span className="lib-item-badges">
          {fresh && <span className="chip accent"><CircleHelp size={10} /> Confirm details</span>}
          {s.superseded && <span className="chip amber"><TriangleAlert size={10} /> Superseded</span>}
          {s.fileId && <span className="chip"><Paperclip size={10} /> PDF</span>}
          {(s.highlights?.length ?? 0) > 0 && <span className="chip tnum"><Quote size={10} /> {s.highlights!.length}</span>}
          {cites > 0 ? <span className="chip tnum lib-citedchip">Cited {cites}×</span> : <span className="xs muted">Not cited</span>}
        </span>
      </span>
      {s.year && s.kind === 'document' && <span className="lib-year tnum">{s.year}</span>}
    </button>
  );
}

// ------------------------------------------------------------------ detail

function AutoTextarea({ tref, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { tref?: React.RefObject<HTMLTextAreaElement | null> }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = el.scrollHeight + 'px';
  }, [props.value]);
  return <textarea rows={1} {...props} ref={(el) => { ref.current = el; if (tref) tref.current = el; }} />;
}

function Field({ label, value, onChange, placeholder, mono, wide, hl, children, type = 'text' }: {
  label: string; value?: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; wide?: boolean; hl?: boolean; children?: React.ReactNode; type?: string;
}) {
  return (
    <label className={'field lib-field' + (wide ? ' wide' : '') + (hl ? ' hl' : '')}>
      <span className="label">{label}</span>
      <span className="lib-field-row">
        <input className={'input' + (mono ? ' mono' : '')} type={type} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
        {children}
      </span>
    </label>
  );
}

function SourceDetail({ src, confirming, onConfirmed, onBack, onSelect }: {
  src: Source; confirming: boolean; onConfirmed: () => void; onBack: () => void; onSelect: (id?: ID) => void;
}) {
  const repl = useStore((s) => (src.supersededBy ? s.sources[src.supersededBy] : undefined));
  const allSources = useStore((s) => s.sources);
  const replacedFor = useMemo(() => Object.values(allSources).filter((x) => x.supersededBy === src.id && x.vaultId === src.vaultId), [allSources, src.id]);
  const cites = useCitingBlocks(src.id);
  const groups = useMemo(() => groupByPage(cites), [cites]);
  const pages = useStore((s) => s.pages);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [fetching, setFetching] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const attachInput = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Source>) => updateSource(src.id, patch);
  const Icon = sourceIcon(src);
  const tone = sourceTone({ ...src, superseded: false });
  const pageTitle = src.kind === 'page' && src.pageId ? pages[src.pageId]?.title : undefined;
  const notes = groups.length;

  useEffect(() => { if (confirming && !src.title) titleRef.current?.focus(); }, []);

  const fillFromDoi = async () => {
    if (!src.doi) return;
    setFetching(true);
    try {
      const f = await fetchDoi(src.doi);
      const patch: Partial<Source> = {};
      for (const [k, v] of Object.entries(f)) if (v && (k !== 'kind' && (k !== 'title' || !src.title || confirming))) (patch as any)[k] = v;
      set(patch);
      toast('Filled from doi.org');
    } catch (e: any) {
      toast(e instanceof OfflineError ? e.message : e?.message ?? String(e), { tone: 'warn' });
    } finally { setFetching(false); }
  };

  const attach = async (f: File) => {
    const fileId = await putFile(f, f.name);
    set({ fileId });
    toast(`Attached ${f.name}`);
  };

  const supersede = async () => {
    const others = Object.values(useStore.getState().sources).filter((x) => x.vaultId === src.vaultId && x.id !== src.id && x.kind === src.kind)
      .sort((a, b) => (a.identifier || a.title).localeCompare(b.identifier || b.title));
    const v = await ask({
      title: 'Mark as superseded',
      message: `Every note that cites “${shortLabel(src)}” will show a quiet warning. Pick the entry that replaces it.`,
      label: 'Replaced by',
      options: [{ value: '__new', label: '＋ A new entry (copy this one, then edit)' }, ...others.map((o) => ({ value: o.id, label: `${o.identifier || o.title}${o.year ? ` (${o.year})` : ''}` }))],
      confirm: 'Mark superseded'
    });
    if (!v) return;
    let byId = v;
    if (v === '__new') {
      const { id: _i, createdAt: _c, updatedAt: _u, highlights: _h, fileId: _f, superseded: _s, supersededBy: _sb, bibKey: _k, ...rest } = src;
      byId = addSource({ ...rest, title: src.title, year: undefined, identifier: src.identifier?.replace(/:(\d{4})$/, ':') });
    }
    markSuperseded(src.id, byId);
    toast(notes ? `Marked superseded — ${notes} citing note${notes === 1 ? ' now shows' : 's now show'} a warning` : 'Marked superseded');
    if (v === '__new') onSelect(byId);
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete “${shortLabel(src)}”?`,
      message: cites.length
        ? `It is cited ${cites.length} time${cites.length === 1 ? '' : 's'} in ${notes} note${notes === 1 ? '' : 's'}. Those chips will show “missing source”. The attached file stays on the device.`
        : 'The entry is removed from the Library. Nothing cites it.',
      confirm: 'Delete', danger: true
    });
    if (!ok) return;
    for (const x of replacedFor) updateSource(x.id, { supersededBy: undefined });
    await deleteSource(src.id);
    onSelect(undefined);
    toast('Source deleted');
  };

  const menuItems: MenuEntry[] = [
    { label: 'Copy citation', icon: Quote, onSelect: () => { navigator.clipboard?.writeText(fullCitation(src, pageTitle)); toast('Citation copied'); } },
    { label: 'Copy BibTeX', icon: FileDown, onSelect: () => { navigator.clipboard?.writeText(sourceToBibtex(src)); toast('BibTeX copied'); } },
    { label: 'Export as .bib', icon: Download, onSelect: () => download(`${shortLabel(src).replace(/[^\w.-]+/g, '_')}.bib`, sourceToBibtex(src) + '\n', 'application/x-bibtex') },
    '-',
    src.superseded
      ? { label: 'Not superseded', icon: Undo2, onSelect: () => markSuperseded(src.id, null) }
      : { label: 'Mark superseded…', icon: Replace, onSelect: supersede },
    { label: 'Delete source', icon: Trash2, danger: true, onSelect: remove }
  ];

  return (
    <article className={`lib-detail tone-${tone}`}>
      <div className="lib-detail-top">
        <button className="btn sm lib-back" onClick={onBack}><ArrowLeft size={15} /> All sources</button>
        <span className="spacer" />
        <button className="btn icon sm" onClick={(e) => setMenu(e.currentTarget)} aria-label="More"><MoreHorizontal size={17} /></button>
        {menu && <Menu anchor={menu} items={menuItems} onClose={() => setMenu(null)} />}
      </div>

      {src.superseded && (
        <div className="lib-superseded">
          <div className="row">
            <TriangleAlert size={18} />
            <div className="grow">
              <b>Superseded</b>{repl ? <> by <button className="lib-link" onClick={() => onSelect(repl.id)}>{repl.identifier || repl.title}{repl.year ? ` (${repl.year})` : ''}</button></> : ''}.
              <div className="small">{cites.length ? `Replacing it starts here: ${notes} note${notes === 1 ? ' cites' : 's cite'} this edition.` : 'No note cites this edition any more.'}</div>
            </div>
            {repl && <button className="btn sm outline" onClick={() => onSelect(repl.id)}>Replacement <ArrowRight size={13} /></button>}
          </div>
          {cites.length > 0 && <CitedBy groups={groups} compact />}
        </div>
      )}

      {confirming && (
        <div className="lib-confirm">
          <CircleHelp size={16} />
          <span className="grow">{src.fileId ? 'New entry from a PDF — check the title, authors and year.' : 'New entry — fill in the citation.'}{src.doi && !src.authors ? ' A DOI was found: fill the rest from doi.org?' : ''}</span>
          {src.doi && <button className="btn sm outline" onClick={fillFromDoi} disabled={fetching}>{fetching ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Fill from DOI</button>}
          <button className="btn sm primary" onClick={onConfirmed} disabled={!src.title.trim()}><Check size={14} /> Looks right</button>
        </div>
      )}

      <header className="lib-dhead">
        <span className="lib-dicon"><Icon size={24} strokeWidth={1.6} /></span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="lib-kinds">
            <select className="select lib-kind-select" value={src.kind === 'document' ? src.docType ?? 'other' : src.kind} aria-label="Type"
              onChange={(e) => {
                const v = e.target.value;
                if ((DOC_TYPES as string[]).includes(v)) set({ kind: 'document', docType: v as DocType });
                else set({ kind: v as SourceKind });
              }}>
              <optgroup label="Document">{DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_META[t].label}</option>)}</optgroup>
              <optgroup label="Other kinds">{SOURCE_KINDS.filter((k) => k !== 'document').map((k) => <option key={k} value={k}>{KIND_META[k].label}</option>)}</optgroup>
            </select>
            <span className="xs muted">Added {relTime(src.createdAt)}{src.updatedAt - src.createdAt > 60000 ? ` · edited ${relTime(src.updatedAt)}` : ''}</span>
          </div>
          <AutoTextarea
            tref={titleRef}
            className={'lib-title serif' + (confirming ? ' hl' : '')}
            value={src.kind === 'page' ? pageTitle ?? src.title : src.title}
            readOnly={src.kind === 'page'}
            placeholder={src.kind === 'assumption' ? 'State the assumption…' : src.kind === 'measurement' ? 'What was measured…' : 'Title'}
            onChange={(e) => set({ title: e.target.value.replace(/\n/g, ' ') })}
            aria-label="Title"
          />
          <div className="lib-fullcite">{fullCitation(src, pageTitle)}</div>
        </div>
      </header>

      {src.kind === 'document' && (
        <section className="lib-fields">
          <Field label="Authors" value={src.authors} onChange={(v) => set({ authors: v })} placeholder="Family, Given; Family, Given" wide hl={confirming} />
          <Field label="Year" value={src.year} onChange={(v) => set({ year: v })} placeholder="2003" hl={confirming} />
          <Field label="Identifier" value={src.identifier} onChange={(v) => set({ identifier: v })} placeholder="e.g. ISO 5167-2:2003" mono />
          <Field label="Publisher / body" value={src.publisher} onChange={(v) => set({ publisher: v })} placeholder="ISO, CEN, Oxford University Press…" />
          <Field label="Journal / book / series" value={src.container} onChange={(v) => set({ container: v })} placeholder="J. Fluid Mech." />
          <div className="lib-vip">
            <Field label="Volume" value={src.volume} onChange={(v) => set({ volume: v })} />
            <Field label="Issue" value={src.issue} onChange={(v) => set({ issue: v })} />
            <Field label="Pages" value={src.pageRange} onChange={(v) => set({ pageRange: v })} placeholder="112–130" />
          </div>
          <Field label="DOI" value={src.doi} onChange={(v) => set({ doi: v.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').trim() || undefined })} placeholder="10.…" mono>
            {src.doi && (
              <button className="btn icon sm" onClick={fillFromDoi} disabled={fetching} title="Fill the citation from doi.org (needs a connection)" aria-label="Fill from DOI">
                {fetching ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              </button>
            )}
          </Field>
          <Field label="URL" value={src.url} onChange={(v) => set({ url: v || undefined })} placeholder="https://…">
            {src.url && <a className="btn icon sm" href={src.url} target="_blank" rel="noopener noreferrer" aria-label="Open URL"><ExternalLink size={14} /></a>}
          </Field>
        </section>
      )}

      {src.kind === 'measurement' && (
        <section className="lib-fields">
          <Field label="Instrument" value={src.instrument} onChange={(v) => set({ instrument: v })} placeholder="Fluke 724, TC type K" wide />
          <Field label="Measured by" value={src.measuredBy} onChange={(v) => set({ measuredBy: v })} placeholder={settings().author} />
          <Field label="When" type="datetime-local"
            value={src.measuredAt ? new Date(src.measuredAt - new Date(src.measuredAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}
            onChange={(v) => set({ measuredAt: v ? new Date(v).getTime() : undefined })} />
        </section>
      )}

      {src.kind === 'page' && (
        <section className="lib-fields">
          <label className="field lib-field wide">
            <span className="label">Page in this vault</span>
            <span className="lib-field-row">
              <select className="select" value={src.pageId ?? ''} onChange={(e) => { const p = pages[e.target.value]; set({ pageId: e.target.value, title: p?.title ?? src.title }); }}>
                <option value="">— choose a page —</option>
                {vaultPages().sort((a, b) => (a.title || '').localeCompare(b.title || '')).map((p) => <option key={p.id} value={p.id}>{p.title || 'Untitled'}</option>)}
              </select>
              {src.pageId && <button className="btn sm outline" onClick={() => openPage(src.pageId!)}><FileSymlink size={14} /> Open page</button>}
            </span>
          </label>
        </section>
      )}

      {src.kind === 'document' && (
        <section className="lib-section">
          <h3 className="lib-h"><Paperclip size={14} /> File</h3>
          <input ref={attachInput} type="file" hidden accept="application/pdf,.pdf,*/*" onChange={(e) => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = ''; }} />
          {src.fileId ? <AttachedFile src={src} onReplace={() => attachInput.current?.click()} /> : (
            <button className="lib-attach" onClick={() => attachInput.current?.click()}>
              <span className="lib-attach-ic"><Upload size={16} /></span>
              <span className="col" style={{ gap: 2 }}><b>Attach the PDF</b><span className="xs muted">Read it beside a note — excerpts keep the page number.</span></span>
            </button>
          )}
        </section>
      )}

      <section className="lib-section">
        <h3 className="lib-h"><NotebookPen size={14} /> Your summary</h3>
        <AutoTextarea
          className="textarea lib-summary"
          value={src.summary ?? ''}
          placeholder="What it says, what it is good for, what to watch out for…"
          onChange={(e) => set({ summary: e.target.value || undefined })}
          aria-label="Summary"
        />
      </section>

      {(src.highlights?.length ?? 0) > 0 && src.fileId && (
        <section className="lib-section">
          <h3 className="lib-h"><Quote size={14} /> Highlights <span className="badge muted tnum">{src.highlights!.length}</span></h3>
          <div className="lib-hls">
            {src.highlights!.slice().sort((a, b) => a.page - b.page).map((h) => (
              <button key={h.id} className="lib-hl" onClick={() => openSourcePdf(src, `p. ${h.page}`)}>
                <span className="lib-hl-p tnum">p. {h.page}</span>
                <span className={'lib-hl-t' + (h.text ? '' : ' muted')}>{h.text || 'Figure clip'}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!src.superseded && (
        <section className="lib-section">
          <h3 className="lib-h"><Link2 size={14} /> Cited by <span className="badge muted tnum">{notes}</span></h3>
          {cites.length ? <CitedBy groups={groups} /> : <div className="small muted">No note cites this yet. Type <span className="kbd">@</span> in a page and pick it, or excerpt from the PDF.</div>}
        </section>
      )}
      {replacedFor.length > 0 && (
        <section className="lib-section">
          <h3 className="lib-h"><Replace size={14} /> Replaces</h3>
          {replacedFor.map((x) => (
            <button key={x.id} className="lib-hl" onClick={() => onSelect(x.id)}>
              <TriangleAlert size={13} className="amber-ic" />
              <span className="lib-hl-t">{x.identifier || x.title}{x.year ? ` (${x.year})` : ''}</span>
            </button>
          ))}
        </section>
      )}
    </article>
  );
}

function AttachedFile({ src, onReplace }: { src: Source; onReplace: () => void }) {
  const [rec, setRec] = useState<{ name: string; size: number; mime: string; blob: Blob } | null>(null);
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    if (!src.fileId) return;
    getFile(src.fileId).then((r) => { if (!dead) setRec(r ? { name: r.name, size: r.size, mime: r.mime, blob: r.blob } : null); });
    pdfThumb(src.fileId, 96).then((u) => !dead && setThumb(u));
    return () => { dead = true; };
  }, [src.fileId]);
  const isPdf = !rec || rec.mime === 'application/pdf' || /\.pdf$/i.test(rec.name);
  const route = useStore((s) => s.ui.route);
  const recentPage = useStore((s) => s.recents.map((id) => s.pages[id]).find((p) => p && !p.trashed));
  return (
    <div className="lib-file">
      <div className="lib-thumb">{thumb ? <img src={thumb} alt="" /> : <Paperclip size={22} />}</div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="lib-file-name ellipsis">{rec?.name ?? 'File'}</div>
        <div className="xs muted tnum">{rec ? fmtBytes(rec.size) : 'Not on this device'}{src.lastPage ? ` · last read p. ${src.lastPage}` : ''}</div>
        <div className="lib-file-actions">
          {isPdf && (
            <>
              <button className="btn sm primary" onClick={() => startLiteratureNote(src)}><BookOpenText size={14} /> Read with a new note</button>
              {recentPage && route.name === 'library' && (
                <button className="btn sm outline" onClick={() => openSourcePdf(src)} title={`Open the reader beside “${recentPage.title || 'Untitled'}”`}><Columns2 size={14} /> Beside “{(recentPage.title || 'Untitled').slice(0, 22)}”</button>
              )}
            </>
          )}
          {rec && <button className="btn sm" onClick={() => download(rec.name, rec.blob)}><Download size={14} /> Download</button>}
          <button className="btn sm" onClick={onReplace}><Replace size={14} /> Replace</button>
          <button className="btn icon sm" onClick={() => updateSource(src.id, { fileId: undefined })} title="Detach file" aria-label="Detach file"><X size={14} /></button>
        </div>
      </div>
    </div>
  );
}

const WHERE: Record<Citation['where'], string> = { inline: 'Text', block: 'Block', quote: 'Excerpt', calc: 'Input', file: 'File', header: 'Header', cell: 'Table cell' };

function CitedBy({ groups, compact }: { groups: { page: any; refs: Citation[] }[]; compact?: boolean }) {
  return (
    <div className={'lib-cited' + (compact ? ' compact' : '')}>
      {groups.map(({ page, refs }) => {
        const KI = kindIcon(page.kind);
        return (
          <div key={page.id} className="lib-cg">
            <button className="lib-cg-page" onClick={() => openPage(page.id)}>
              <KI size={14} /> <span className="ellipsis">{page.title || 'Untitled'}</span>
              <span className="xs muted tnum">{refs.length}×</span>
            </button>
            {!compact && refs.map((r, i) => (
              <button key={i} className="st-ref" onClick={() => openPage(page.id, r.blockId)}>
                <span className="st-where">{WHERE[r.where]}</span>
                <span className="st-text">{r.where === 'calc' ? <span className="mono">{r.snippet}</span> : r.snippet}</span>
                {r.locator && <span className="st-locator">{r.locator}</span>}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}
