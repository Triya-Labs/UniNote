import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { Search, Plus, ArrowLeft, Paperclip, TriangleAlert, CornerDownLeft, Quote, FileText } from 'lucide-react';
import { Popover, type Anchor } from '../../ui/Popover';
import { useStore, addSource, vaultPages, settings } from '../../store';
import type { DocType, Source, SourceKind, SourceRef } from '../../types';
import { DOC_META, DOC_TYPES, KIND_META, SOURCE_KINDS, shortLabel, sourceHaystack, sourceIcon, sourceTone, typeLabel } from './model';
import { useCitationCounts } from './citations';
import './sources.css';

export interface PickOpts {
  /** Prefill the search box. */
  query?: string;
  /** Prefill the clause / page field. */
  locator?: string;
  /** Start filtered to one kind. */
  kind?: SourceKind;
}

interface Req { id: number; anchor: Anchor; opts: PickOpts; resolve: (r: SourceRef | null) => void }
const usePicker = create<{ req: Req | null }>(() => ({ req: null }));
let seq = 0;

/** Open the source picker; resolves with a SourceRef (source + optional locator) or null. */
export function pickSource(anchor: Anchor, opts: PickOpts = {}): Promise<SourceRef | null> {
  usePicker.getState().req?.resolve(null);
  return new Promise((resolve) => usePicker.setState({ req: { id: ++seq, anchor, opts, resolve } }));
}

export function SourcePickerHost() {
  const req = usePicker((s) => s.req);
  if (!req) return null;
  return <PickerBody key={req.id} req={req} />;
}

type Filter = 'all' | SourceKind;

function PickerBody({ req }: { req: Req }) {
  const sources = useStore((s) => s.sources);
  const vaultId = useStore((s) => s.vaultId);
  const counts = useCitationCounts();
  const [q, setQ] = useState(req.opts.query ?? '');
  const [locator, setLocator] = useState(req.opts.locator ?? '');
  const [filter, setFilter] = useState<Filter>(req.opts.kind ?? 'all');
  const [idx, setIdx] = useState(0);
  const [form, setForm] = useState<SourceKind | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return Object.values(sources)
      .filter((s) => s.vaultId === vaultId && (filter === 'all' || s.kind === filter))
      .filter((s) => { const h = sourceHaystack(s); return words.every((w) => h.includes(w)); })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 40);
  }, [q, sources, vaultId, filter]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [idx]);

  const done = (r: SourceRef | null) => {
    usePicker.setState({ req: null });
    req.resolve(r);
  };
  const choose = (s: Source) => done({ sourceId: s.id, locator: locator.trim() || undefined });

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(list.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (list[idx]) choose(list[idx]);
      else if (q.trim()) setForm(filter === 'all' ? 'document' : filter);
    }
  };

  return (
    <Popover anchor={req.anchor} onClose={() => done(null)} width={380} className="sp-pop">
      <div className="sp" onKeyDown={(e) => { if (e.key === 'Escape' && form) { e.stopPropagation(); setForm(null); } }}>
        {form ? (
          <NewSourceForm kind={form} initial={q} onBack={() => setForm(null)} onCreate={(id) => done({ sourceId: id, locator: locator.trim() || undefined })} />
        ) : (
          <>
            <div className="sp-top">
              <div className="sp-search">
                <Search size={15} className="muted" />
                <input
                  autoFocus
                  className="input bare"
                  placeholder="Find a source, or name a new one…"
                  aria-label="Find a source"
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setIdx(0); }}
                  onKeyDown={onKey}
                />
              </div>
              <div className="sp-loc">
                <Quote size={13} className="muted" />
                <input
                  className="input"
                  placeholder="Clause, page or table — e.g. cl. 3.2.6, p. 21"
                  aria-label="Locator (clause, page or table)"
                  value={locator}
                  onChange={(e) => setLocator(e.target.value)}
                  onKeyDown={onKey}
                />
              </div>
              <div className="sp-kinds" role="group" aria-label="Filter by kind">
                {(['all', ...SOURCE_KINDS] as Filter[]).map((k) => (
                  <button key={k} className="chip" aria-pressed={filter === k} onClick={() => { setFilter(k); setIdx(0); }}>
                    {k === 'all' ? 'All' : KIND_META[k].plural}
                  </button>
                ))}
              </div>
            </div>
            <div className="sp-list" ref={listRef} role="listbox" aria-label="Sources">
              {list.map((s, i) => {
                const Icon = sourceIcon(s);
                const n = counts.get(s.id) ?? 0;
                return (
                  <button
                    key={s.id}
                    role="option"
                    aria-selected={i === idx}
                    className={`menu-item sp-item tone-${sourceTone(s)}`}
                    data-active={i === idx}
                    onMouseEnter={() => setIdx(i)}
                    onClick={() => choose(s)}
                  >
                    <span className="sp-ic">{s.superseded ? <TriangleAlert size={14} /> : <Icon size={14} strokeWidth={1.75} />}</span>
                    <span className="mi-text">
                      <span className="ellipsis">{s.identifier || s.title}</span>
                      <span className="mi-sub ellipsis">
                        {typeLabel(s)}
                        {s.identifier ? ` · ${s.title}` : s.authors ? ` · ${shortLabel(s)}` : s.kind === 'measurement' && s.instrument ? ` · ${s.instrument}` : ''}
                      </span>
                    </span>
                    {s.fileId && <Paperclip size={12} className="muted" aria-label="PDF attached" />}
                    {s.superseded && <span className="chip amber">superseded</span>}
                    {n > 0 && <span className="mi-kbd tnum" title={`Cited ${n}×`}>{n}×</span>}
                  </button>
                );
              })}
              {!list.length && (
                <div className="empty" style={{ padding: '14px 12px' }}>
                  {q.trim() ? <>No source matches “{q.trim()}”. Create it below.</> : 'No sources yet — create one below.'}
                </div>
              )}
            </div>
            <div className="sp-new">
              <div className="menu-label">Create a new source{q.trim() ? ` “${q.trim().slice(0, 24)}”` : ''}</div>
              <div className="sp-new-kinds">
                {SOURCE_KINDS.map((k) => {
                  const Icon = KIND_META[k].icon;
                  const tone = k === 'measurement' ? 'green' : k === 'assumption' ? 'amber' : 'accent';
                  return (
                    <button key={k} className={`tone-${tone}`} title={KIND_META[k].hint} onClick={() => setForm(k)}>
                      <Icon size={16} strokeWidth={1.75} />
                      {KIND_META[k].label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="sp-hint hide-phone">
              <span><span className="kbd">↑</span><span className="kbd">↓</span> choose</span>
              <span><span className="kbd">Enter</span> cite</span>
              <span><span className="kbd">Tab</span> locator</span>
              <span><span className="kbd">Esc</span> close</span>
            </div>
          </>
        )}
      </div>
    </Popover>
  );
}

function toLocalInput(t: number) {
  const d = new Date(t - new Date(t).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}

function NewSourceForm({ kind, initial, onBack, onCreate }: { kind: SourceKind; initial: string; onBack: () => void; onCreate: (id: string) => void }) {
  const [title, setTitle] = useState(initial.trim());
  const [docType, setDocType] = useState<DocType>(/^(iso|en|din|bs|astm|asme|api|iec|ieee|ansi)\b/i.test(initial.trim()) ? 'standard' : 'paper');
  const [identifier, setIdentifier] = useState(/^(iso|en|din|bs|astm|asme|api|iec|ieee|ansi)\b/i.test(initial.trim()) ? initial.trim() : '');
  const [year, setYear] = useState('');
  const [authors, setAuthors] = useState('');
  const [instrument, setInstrument] = useState('');
  const [by, setBy] = useState(settings().author);
  const [at, setAt] = useState(toLocalInput(Date.now()));
  const [pq, setPq] = useState(initial.trim());
  const [pidx, setPidx] = useState(0);
  const allPages = useStore((s) => s.pages);
  const pages = useMemo(() => {
    const ql = pq.toLowerCase();
    return vaultPages().filter((p) => !ql || (p.title || 'untitled').toLowerCase().includes(ql)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
  }, [pq, allPages]);
  const Icon = KIND_META[kind].icon;

  const create = () => {
    if (kind === 'document') {
      if (!title.trim() && !identifier.trim()) return;
      onCreate(addSource({ kind, docType, title: title.trim() || identifier.trim(), identifier: identifier.trim() || undefined, year: year.trim() || undefined, authors: authors.trim() || undefined }));
    } else if (kind === 'measurement') {
      if (!instrument.trim()) return;
      onCreate(addSource({ kind, title: title.trim() || `Measured with ${instrument.trim()}`, instrument: instrument.trim(), measuredBy: by.trim() || undefined, measuredAt: at ? new Date(at).getTime() : Date.now() }));
    } else if (kind === 'assumption') {
      if (!title.trim()) return;
      onCreate(addSource({ kind, title: title.trim() }));
    }
  };
  const pickPage = (pageId: string) => {
    const p = useStore.getState().pages[pageId];
    const existing = Object.values(useStore.getState().sources).find((s) => s.kind === 'page' && s.pageId === pageId && s.vaultId === p.vaultId);
    onCreate(existing?.id ?? addSource({ kind: 'page', pageId, title: p.title || 'Untitled' }));
  };
  const submit = (e: React.FormEvent) => { e.preventDefault(); create(); };

  return (
    <form className="sp-form" onSubmit={submit}>
      <div className="sp-form-head">
        <button type="button" className="btn icon sm" onClick={onBack} aria-label="Back to the list"><ArrowLeft size={15} /></button>
        <Icon size={16} />
        New {KIND_META[kind].label.toLowerCase()}
        <span className="spacer" />
        <span className="xs muted">{KIND_META[kind].hint}</span>
      </div>
      {kind === 'document' && (
        <>
          <div className="field"><label>Title</label><input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Eurocode 3 — Design of steel structures" /></div>
          <div className="sp-form-row">
            <div className="field"><label>Type</label>
              <select className="select" value={docType} onChange={(e) => setDocType(e.target.value as DocType)}>
                {DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_META[t].label}</option>)}
              </select>
            </div>
            <div className="field"><label>Year</label><input className="input tnum" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2005" inputMode="numeric" /></div>
          </div>
          <div className="field"><label>Identifier</label><input className="input mono" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="ISO 5167-2:2003, drawing no., part no." /></div>
          <div className="field"><label>Authors</label><input className="input" value={authors} onChange={(e) => setAuthors(e.target.value)} placeholder="Family, Given; Family, Given" /></div>
        </>
      )}
      {kind === 'measurement' && (
        <>
          <div className="field"><label>Instrument</label><input className="input" autoFocus required value={instrument} onChange={(e) => setInstrument(e.target.value)} placeholder="Fluke 724, TC type K" /></div>
          <div className="field"><label>What was measured</label><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Outlet temperature at TC-04" /></div>
          <div className="sp-form-row">
            <div className="field"><label>Measured by</label><input className="input" value={by} onChange={(e) => setBy(e.target.value)} /></div>
            <div className="field"><label>When</label><input className="input tnum" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></div>
          </div>
        </>
      )}
      {kind === 'assumption' && (
        <div className="field"><label>The assumption, stated plainly</label>
          <textarea className="textarea" autoFocus rows={3} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ambient temperature is 20 °C"
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); create(); } }} />
        </div>
      )}
      {kind === 'page' && (
        <>
          <input className="input" autoFocus value={pq} placeholder="Find a page in this vault…" onChange={(e) => { setPq(e.target.value); setPidx(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setPidx((i) => Math.min(pages.length - 1, i + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setPidx((i) => Math.max(0, i - 1)); }
              if (e.key === 'Enter') { e.preventDefault(); if (pages[pidx]) pickPage(pages[pidx].id); }
            }} />
          <div className="sp-pages" role="listbox">
            {pages.map((p, i) => (
              <button type="button" key={p.id} className="menu-item" data-active={i === pidx} onMouseEnter={() => setPidx(i)} onClick={() => pickPage(p.id)}>
                <FileText size={14} />
                <span className="mi-text"><span className="ellipsis">{p.title || 'Untitled'}</span><span className="mi-sub">{useStore.getState().notebooks[p.notebookId]?.title}</span></span>
              </button>
            ))}
            {!pages.length && <div className="empty" style={{ padding: 10 }}>No page matches.</div>}
          </div>
        </>
      )}
      {kind !== 'page' && (
        <div className="row">
          <span className="xs muted">Saved to the Library</span>
          <span className="spacer" />
          <button type="submit" className="btn primary sm"><Plus size={14} /> Create & cite <CornerDownLeft size={12} /></button>
        </div>
      )}
    </form>
  );
}
