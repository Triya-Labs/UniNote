import { Component, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Search, X, Bookmark, CornerDownLeft, ArrowUp, ArrowDown, Command as CommandIcon, BookOpen, Columns2, Sparkles,
  Filter, Clock
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore, setUI, openPage, navigate, saveView, toast, type Route } from '../../store';
import { db } from '../../db';
import { search, warmIndex, typeLabel, type SearchHit, type SourceHit, type HitRange, type SearchResult } from './engine';
import { matchCommands, type Command } from './commands';
import { kindIcon, kindName } from '../../kinds';
import { BlockList } from '../../editor/BlockList';
import { ask } from '../../ui/Dialogs';
import { isoDate, shortDate } from '../../util/dates';
import { useFocusTrap } from '../../ui/focusTrap';
import type { ID, Page } from '../../types';
import './search.css';

// ------------------------------------------------------------------ memory (Back returns to the same result list)

const memory = { query: '', sel: 0 };
let backWatch: { route: string; backLen: number; at: number } | null = null;

function useBackReturn() {
  useEffect(() => useStore.subscribe((s, prev) => {
    if (!backWatch || s.ui === prev.ui) return;
    if (Date.now() - backWatch.at > 60 * 60_000) { backWatch = null; return; }
    if (s.ui.back.length < backWatch.backLen && JSON.stringify(s.ui.route) === backWatch.route) {
      backWatch = null;
      setUI({ searchOpen: true, searchQuery: '' });
    }
  }), []);
}

/** Mounted once in App. Renders the palette while ui.searchOpen. */
export function SearchPalette() {
  const open = useStore((s) => s.ui.searchOpen);
  useBackReturn();
  if (!open) return null;
  return <Palette />;
}

type Item =
  | { kind: 'cmd'; key: string; cmd: Command }
  | { kind: 'hit'; key: string; hit: SearchHit }
  | { kind: 'src'; key: string; src: SourceHit };

const HELP: { q: string; d: string }[] = [
  { q: 'cavitation pump', d: 'Words anywhere: text, tables, captions, code, PDF text, file names' },
  { q: 'σ', d: 'A symbol in equations and calculations (σ, \\sigma, sigma)' },
  { q: '> 10 bar', d: 'Quantities above 10 bar in any unit' },
  { q: '@ISO 5167', d: 'Notes citing a source' },
  { q: 'is:assumption open', d: 'Unresolved assumptions' },
  { q: 'is:action open', d: 'Open checklist actions' },
  { q: 'is:unsourced', d: 'Inputs and claims without a source' },
  { q: 'has:sketch', d: 'Pages with a sketch (plot, table, image, pdf, calc, audio…)' },
  { q: 'in:', d: 'Within one notebook' },
  { q: 'kind:calc status:issued', d: 'Issued calculation sheets' },
  { q: String(new Date().getFullYear()), d: 'Created or edited in a year' },
  { q: '#', d: 'Tagged pages and blocks' },
  { q: '>', d: 'Commands only' }
];

function Palette() {
  const prefill = useStore((s) => s.ui.searchQuery);
  const [query, setQuery] = useState(() => prefill || memory.query);
  const [sel, setSel] = useState(() => (prefill ? 0 : memory.sel));
  const [files, setFiles] = useState<Map<ID, { name: string; text?: string }> | undefined>();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const mouse = useRef({ x: -1, y: -1 });
  const data = useStore(useShallow((s) => ({ vaultId: s.vaultId, pages: s.pages, notebooks: s.notebooks, sources: s.sources, customKinds: s.customKinds, vaults: s.vaults })));
  const decimal = data.vaults.find((v) => v.id === data.vaultId)?.settings.decimal ?? '.';
  const views = useStore((s) => s.views);
  const recents = useStore((s) => s.recents);
  const wide = useWide();

  // Consume the prefill so the store field acts as a one-shot signal.
  useEffect(() => { if (prefill) setUI({ searchQuery: '' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const el = inputRef.current; if (el) { el.focus(); el.select(); } }, []);
  // Tab stays inside the palette; focus returns to where it was when the palette closes.
  useFocusTrap(rootRef, true, { initial: '.sp-input' });

  // Index the vault in idle time while the user starts typing.
  useEffect(() => warmIndex(data, decimal), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Extracted PDF text + file names, loaded once per open.
  useEffect(() => {
    let alive = true;
    db.files.where('vaultId').equals(data.vaultId).toArray().then((fs) => {
      if (!alive) return;
      setFiles(new Map(fs.map((f) => [f.id, { name: f.name, text: f.text, lower: f.text?.toLowerCase() }])));
    }).catch(() => {});
    return () => { alive = false; };
  }, [data.vaultId]);

  const dq = useDeferredValue(query);
  const result: SearchResult = useMemo(() => search(dq, data, { files, decimal }), [dq, data, files, decimal]);
  const q = result.query;
  const commands = useMemo(() => {
    if (q.commandsOnly) return matchCommands(dq);
    if (q.empty || q.filtered || !q.terms.length) return [];
    return matchCommands(dq).slice(0, 4);
  }, [dq, q]);

  const cmdFirst = q.commandsOnly || (commands.length > 0 && (commands[0].title.toLowerCase().startsWith(dq.trim().toLowerCase()) || !result.hits.length));
  const items: Item[] = useMemo(() => {
    const cmdItems: Item[] = commands.map((c) => ({ kind: 'cmd', key: 'cmd:' + c.id, cmd: c }));
    const hitItems: Item[] = result.hits.map((h) => ({ kind: 'hit', key: h.key, hit: h }));
    const srcItems: Item[] = result.sources.map((s) => ({ kind: 'src', key: s.key, src: s }));
    return cmdFirst ? [...cmdItems, ...hitItems, ...srcItems] : [...hitItems, ...srcItems, ...cmdItems];
  }, [commands, result, cmdFirst]);

  const cur = items[Math.min(sel, items.length - 1)];

  useEffect(() => { memory.query = query; }, [query]);
  useEffect(() => { memory.sel = sel; }, [sel]);
  useEffect(() => {
    const el = listRef.current?.querySelector('[data-sel="true"]') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [sel, items]);

  const close = () => setUI({ searchOpen: false });
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.modal')) return;
      if ((e.target as HTMLElement)?.classList?.contains('sp-input')) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const activate = (it: Item | undefined, split = false) => {
    if (!it) return;
    if (it.kind === 'cmd') { close(); setTimeout(() => it.cmd.run(), 0); return; }
    if (it.kind === 'src') { close(); navigate({ name: 'library', sourceId: it.src.sourceId }); return; }
    const h = it.hit;
    close();
    if (split) { setUI({ split: { kind: 'page', pageId: h.pageId }, flashBlockId: h.blockId ?? null }); return; }
    const before = useStore.getState().ui;
    openPage(h.pageId, h.blockId);
    const after = useStore.getState().ui;
    if (after.back.length > before.back.length || JSON.stringify(after.route) !== JSON.stringify(before.route)) {
      backWatch = { route: JSON.stringify(before.route as Route), backLen: after.back.length, at: Date.now() };
    }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'PageDown') { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 8)); }
    else if (e.key === 'PageUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 8)); }
    else if (e.key === 'Enter') { e.preventDefault(); activate(cur, e.ctrlKey || e.metaKey); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  };

  const insert = (s: string) => {
    const base = query.trim();
    const next = (base ? base + ' ' : '') + s + (s.endsWith(':') || s === '#' || s === '>' ? '' : ' ');
    setQuery(next);
    setSel(0);
    requestAnimationFrame(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange(next.length, next.length); } });
  };

  const saveAsView = async () => {
    const name = await ask({ title: 'Save search as a view', label: 'Name', initial: query.trim(), placeholder: 'e.g. My open actions', confirm: 'Save view' });
    if (name) { saveView(name.trim(), query.trim()); toast(`Saved view “${name.trim()}” — it is in the sidebar`); }
  };

  const total = result.hits.length + result.sources.length;
  let idx = -1;
  const row = (it: Item, node: ReactNode) => {
    idx++;
    const i = idx;
    return (
      <div
        key={it.key}
        id={'sp-opt-' + i}
        role="option"
        aria-selected={i === sel}
        data-sel={i === sel}
        className={'sp-item sp-' + it.kind + (i === sel ? ' sel' : '')}
        onMouseMove={(e) => {
          // Only a real mouse move changes the selection; the list scrolling under a still pointer must not.
          if (e.clientX === mouse.current.x && e.clientY === mouse.current.y) return;
          mouse.current = { x: e.clientX, y: e.clientY };
          if (sel !== i) setSel(i);
        }}
        onClick={(e) => activate(it, e.ctrlKey || e.metaKey)}
      >
        {node}
      </div>
    );
  };

  const cmdSection = commands.length > 0 && (
    <div className="sp-group" key="cmds">
      <div className="sp-ghead"><CommandIcon size={12} /> Commands</div>
      {commands.map((c) => row({ kind: 'cmd', key: 'cmd:' + c.id, cmd: c }, <CommandRow cmd={c} />))}
    </div>
  );

  const hitSections = result.groups.map((g) => {
    const nb = data.notebooks[g.notebookId];
    return (
      <div className="sp-group" key={g.notebookId}>
        <div className="sp-ghead"><span className="sp-nb-ico">{nb?.icon}</span> {nb?.title ?? 'Notebook'} <span className="sp-gcount tnum">{g.pages} {g.pages === 1 ? 'page' : 'pages'}</span></div>
        {g.hits.map((h) => row({ kind: 'hit', key: h.key, hit: h }, <HitRow hit={h} page={data.pages[h.pageId]} />))}
      </div>
    );
  });

  const srcSection = result.sources.length > 0 && (
    <div className="sp-group" key="lib">
      <div className="sp-ghead"><BookOpen size={12} /> Library</div>
      {result.sources.map((s) => row({ kind: 'src', key: s.key, src: s }, <SourceRow hit={s} />))}
    </div>
  );

  return createPortal(
    <div className="sp-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={rootRef} className={'sp' + (wide ? ' sp-wide' : '')} role="dialog" aria-modal="true" aria-label="Search and commands">
        <div className="sp-bar">
          <Search size={18} className="sp-bar-ico" />
          <input
            ref={inputRef}
            className="sp-input"
            value={query}
            placeholder="Search everything, or type > for commands"
            onChange={(e) => { setQuery(e.target.value); setSel(0); }}
            onKeyDown={onKey}
            spellCheck={false}
            autoComplete="off"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="sp-list"
            aria-activedescendant={items.length ? 'sp-opt-' + Math.min(sel, items.length - 1) : undefined}
          />
          {query && <button className="btn icon sm" onClick={() => { setQuery(''); setSel(0); inputRef.current?.focus(); }} aria-label="Clear"><X size={15} /></button>}
          {query.trim() && !q.commandsOnly && (
            <button className="btn sm outline sp-save" onClick={saveAsView} title="Save this search as a view in the sidebar">
              <Bookmark size={13} /> <span className="hide-phone">Save as view</span>
            </button>
          )}
          <button className="btn sm sp-esc" onClick={close} aria-label="Close"><kbd>Esc</kbd></button>
        </div>
        {q.chips.length > 0 && (
          <div className="sp-chips" aria-label="Filters understood">
            <Filter size={12} className="muted" />
            {q.chips.map((c, i) => (
              <span key={i} className={'chip ' + (c.ok ? 'accent' : 'red')} title={c.ok ? 'Filter' : 'Nothing matches this filter'}>{c.label}{!c.ok && ' — no match'}</span>
            ))}
            {q.terms.map((t, i) => <span key={'t' + i} className="chip hollow">“{t}”</span>)}
          </div>
        )}
        <div className={'sp-body' + (wide && !q.empty && items.length > 0 ? ' has-pv' : '')}>
          <div className="sp-list" id="sp-list" role="listbox" ref={listRef}>
            {q.empty ? (
              <EmptyHelp onInsert={insert} views={views.map((v) => ({ id: v.id, name: v.name, query: v.query }))} recents={recents.map((id) => data.pages[id]).filter((p): p is Page => !!p && !p.trashed).slice(0, 5)} onQuery={(s) => { setQuery(s); setSel(0); inputRef.current?.focus(); }} />
            ) : items.length === 0 ? (
              <div className="sp-none">
                <Search size={26} />
                <div><b>Nothing matches.</b></div>
                <div className="small muted">Search is exact: it matches what was written (plus unit conversion for quantities). Try fewer words or remove a filter.</div>
              </div>
            ) : cmdFirst ? (
              <>{cmdSection}{hitSections}{srcSection}</>
            ) : (
              <>{hitSections}{srcSection}{cmdSection}</>
            )}
          </div>
          {wide && !q.empty && items.length > 0 && (
            <div className="sp-preview" aria-label="Preview">
              <Preview item={cur} pages={data.pages} />
            </div>
          )}
        </div>
        <div className="sp-foot">
          <span className="tnum">
            {q.empty ? 'Type to search the whole vault' : q.commandsOnly ? `${commands.length} commands` : `${total} ${total === 1 ? 'result' : 'results'}${result.pageCount ? ` in ${result.pageCount} ${result.pageCount === 1 ? 'page' : 'pages'}` : ''}${result.truncated ? ' (first 400 shown)' : ''}`}
          </span>
          <span className="spacer" />
          <span className="sp-keys hide-phone"><kbd><ArrowUp size={10} /></kbd><kbd><ArrowDown size={10} /></kbd> move</span>
          <span className="sp-keys hide-phone"><kbd><CornerDownLeft size={10} /></kbd> open</span>
          <span className="sp-keys hide-phone"><kbd>Ctrl</kbd><kbd><CornerDownLeft size={10} /></kbd> side by side</span>
          <span className="sp-keys hide-phone"><kbd>&gt;</kbd> commands</span>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ------------------------------------------------------------------ rows

export function Highlight({ text, ranges }: { text: string; ranges: HitRange[] }) {
  if (!ranges.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach((r, i) => {
    if (r.start > at) out.push(text.slice(at, r.start));
    out.push(<mark key={i}>{text.slice(r.start, r.end)}</mark>);
    at = r.end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

function CommandRow({ cmd }: { cmd: Command }) {
  const Icon = cmd.icon;
  return (
    <>
      <span className="sp-ico"><Icon size={16} /></span>
      <span className="sp-main">
        <span className="sp-title">{cmd.title}</span>
        {cmd.sub && <span className="sp-sub">{cmd.sub}</span>}
      </span>
      {cmd.kbd && <span className="sp-kbd hide-phone">{cmd.kbd.split(' ').map((k, i) => <kbd key={i}>{k}</kbd>)}</span>}
    </>
  );
}

function HitRow({ hit, page }: { hit: SearchHit; page?: Page }) {
  if (!page) return null;
  const Icon = kindIcon(page.kind);
  const date = page.journalDate ?? isoDate(page.updatedAt);
  return (
    <>
      {hit.first ? <span className="sp-ico"><Icon size={16} /></span> : <span className="sp-ico sp-ico-cont" aria-hidden />}
      <span className="sp-main">
        {hit.first && (
          <span className="sp-title-row">
            <span className="sp-title ellipsis">{page.title || 'Untitled'}</span>
            <span className="sp-date tnum">{date}</span>
          </span>
        )}
        <span className={'sp-snippet' + (hit.mono ? ' mono' : '')}>
          {hit.blockType && <span className="sp-btype">{typeLabel(hit.blockType)}</span>}
          <Highlight text={hit.snippet} ranges={hit.ranges} />
        </span>
        {hit.detail && <span className="sp-detail chip violet tnum">{hit.detail}</span>}
        {hit.more > 0 && <span className="sp-more xs muted">+{hit.more} more in this page</span>}
      </span>
    </>
  );
}

function SourceRow({ hit }: { hit: SourceHit }) {
  const src = useStore((s) => s.sources[hit.sourceId]);
  if (!src) return null;
  return (
    <>
      <span className="sp-ico"><BookOpen size={16} /></span>
      <span className="sp-main">
        <span className="sp-title-row"><span className="sp-title ellipsis">{src.identifier || src.title}</span>{src.year && <span className="sp-date tnum">{src.year}</span>}</span>
        <span className="sp-snippet"><Highlight text={hit.snippet} ranges={hit.ranges} /></span>
      </span>
    </>
  );
}

// ------------------------------------------------------------------ empty state

function EmptyHelp({ onInsert, views, recents, onQuery }: {
  onInsert: (s: string) => void; views: { id: ID; name: string; query: string }[]; recents: Page[]; onQuery: (s: string) => void;
}) {
  return (
    <div className="sp-help">
      <div className="sp-ghead"><Sparkles size={12} /> Search language</div>
      <div className="sp-help-grid">
        {HELP.map((h) => (
          <button key={h.q} className="sp-help-item" onClick={() => onInsert(h.q)}>
            <code className="sp-help-q">{h.q}</code>
            <span className="sp-help-d">{h.d}</span>
          </button>
        ))}
      </div>
      {views.length > 0 && (
        <>
          <div className="sp-ghead"><Bookmark size={12} /> Saved views</div>
          <div className="sp-help-chips">
            {views.map((v) => <button key={v.id} className="chip" onClick={() => onQuery(v.query)} title={v.query}><Bookmark size={11} /> {v.name}</button>)}
          </div>
        </>
      )}
      {recents.length > 0 && (
        <>
          <div className="sp-ghead"><Clock size={12} /> Recent</div>
          {recents.map((p) => {
            const Icon = kindIcon(p.kind);
            return (
              <button key={p.id} className="sp-recent" onClick={() => { setUI({ searchOpen: false }); openPage(p.id); }}>
                <Icon size={15} /> <span className="ellipsis">{p.title || 'Untitled'}</span> <span className="spacer" /> <span className="xs muted tnum">{shortDate(p.updatedAt)}</span>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ preview

class Boundary extends Component<{ children: ReactNode; fallback: ReactNode; k: string }, { err: boolean; k: string }> {
  state = { err: false, k: this.props.k };
  static getDerivedStateFromError() { return { err: true }; }
  static getDerivedStateFromProps(p: { k: string }, s: { err: boolean; k: string }) { return p.k !== s.k ? { err: false, k: p.k } : null; }
  render() { return this.state.err ? this.props.fallback : this.props.children; }
}

function Preview({ item, pages }: { item: Item | undefined; pages: Record<ID, Page> }) {
  const ref = useRef<HTMLDivElement>(null);
  const hit = item?.kind === 'hit' ? item.hit : null;
  const page = hit ? pages[hit.pageId] : undefined;
  const nb = useStore((s) => (page ? s.notebooks[page.notebookId] : undefined));
  const src = useStore((s) => (item?.kind === 'src' ? s.sources[item.src.sourceId] : undefined));

  const trimmed = useMemo(() => {
    if (!page) return null;
    const i = hit?.blockId ? page.blocks.findIndex((b) => b.id === hit.blockId) : 0;
    const from = Math.max(0, i - 2);
    const blocks = page.blocks.slice(from, Math.max(i, 0) + 3).map((b) => (b.type === 'section' && b.data?.collapsed ? { ...b, data: { ...b.data, collapsed: false } } : b));
    return { page: { ...page, blocks }, before: from, after: Math.max(0, page.blocks.length - (Math.max(i, 0) + 3)) };
  }, [page, hit?.blockId]);

  useEffect(() => {
    const root = ref.current;
    if (!root || !hit?.blockId) return;
    const t = requestAnimationFrame(() => {
      root.querySelectorAll('.sp-target').forEach((e) => e.classList.remove('sp-target'));
      const el = root.querySelector(`[data-block="${hit.blockId}"]`) as HTMLElement | null;
      if (el) {
        el.classList.add('sp-target');
        root.scrollTop = Math.max(0, el.offsetTop - 80);
      }
    });
    return () => cancelAnimationFrame(t);
  }, [hit?.key, trimmed]);

  if (item?.kind === 'cmd') {
    const Icon = item.cmd.icon;
    return (
      <div className="sp-pv-cmd">
        <span className="sp-pv-cmd-ico"><Icon size={26} /></span>
        <div className="sp-pv-title">{item.cmd.title}</div>
        {item.cmd.sub && <div className="small muted">{item.cmd.sub}</div>}
        {item.cmd.kbd && <div className="sp-kbd" style={{ marginTop: 10 }}>{item.cmd.kbd.split(' ').map((k, i) => <kbd key={i}>{k}</kbd>)}</div>}
        <div className="xs muted" style={{ marginTop: 16 }}>Press Enter to run</div>
      </div>
    );
  }
  if (item?.kind === 'src' && src) {
    return (
      <div className="sp-pv-src">
        <div className="label">Library · {src.docType ?? src.kind}</div>
        <div className="sp-pv-title">{src.title}</div>
        <div className="small muted">{[src.identifier, src.authors, src.publisher, src.year].filter(Boolean).join(' · ')}</div>
        {src.summary && <p className="small serif">{src.summary}</p>}
        <div className="xs muted">Press Enter to open in the Library</div>
      </div>
    );
  }
  if (!page || !trimmed) return null;
  const Icon = kindIcon(page.kind);
  return (
    <div className="sp-pv" ref={ref}>
      <div className="sp-pv-head">
        <div className="sp-pv-meta xs muted"><span>{nb?.icon} {nb?.title}</span><span>·</span><Icon size={12} /><span>{kindName(page.kind)}</span><span>·</span><span className="tnum">{isoDate(page.updatedAt)}</span></div>
        <div className="sp-pv-title">{page.title || 'Untitled'}</div>
        {Object.entries(page.header).some(([, v]) => v) && (
          <div className="sp-pv-header xs">
            {Object.entries(page.header).filter(([, v]) => v).slice(0, 6).map(([k, v]) => <span key={k}><span className="muted">{k}</span> {v}</span>)}
          </div>
        )}
      </div>
      {trimmed.before > 0 && <div className="sp-pv-gap xs muted">⋯ {trimmed.before} {trimmed.before === 1 ? 'block' : 'blocks'} above</div>}
      <div className="sp-pv-blocks">
        <Boundary k={page.id + (hit?.blockId ?? '')} fallback={<div className="small" style={{ whiteSpace: 'pre-wrap' }}><Highlight text={hit?.snippet ?? ''} ranges={hit?.ranges ?? []} /></div>}>
          <BlockList page={trimmed.page} editable={false} embedded />
        </Boundary>
      </div>
      {trimmed.after > 0 && <div className="sp-pv-gap xs muted">⋯ {trimmed.after} more {trimmed.after === 1 ? 'block' : 'blocks'}</div>}
      <div className="sp-pv-foot xs muted"><CornerDownLeft size={11} /> open at this block · <Columns2 size={11} /> Ctrl+Enter side by side</div>
    </div>
  );
}

function useWide() {
  const [w, setW] = useState(() => window.innerWidth >= 960);
  useEffect(() => {
    const on = () => setW(window.innerWidth >= 960);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

