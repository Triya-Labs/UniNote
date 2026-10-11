import { useMemo, useState } from 'react';
import { create } from 'zustand';
import { BookMarked, FlaskConical, FileText, HelpCircle, Plus, Search } from 'lucide-react';
import { Popover, type Anchor } from '../../ui/Popover';
import { useStore, addSource, vaultPages, settings } from '../../store';
import type { SourceKind, SourceRef } from '../../types';

interface Req { anchor: Anchor; resolve: (r: SourceRef | null) => void }
const usePicker = create<{ req: Req | null }>(() => ({ req: null }));

/** Open the source picker; resolves with a SourceRef or null. */
export function pickSource(anchor: Anchor): Promise<SourceRef | null> {
  return new Promise((resolve) => usePicker.setState({ req: { anchor, resolve } }));
}

const KIND_ICON: Record<SourceKind, any> = { document: BookMarked, measurement: FlaskConical, page: FileText, assumption: HelpCircle };

export function SourcePickerHost() {
  const req = usePicker((s) => s.req);
  const sources = useStore((s) => s.sources);
  const vaultId = useStore((s) => s.vaultId);
  const [q, setQ] = useState('');
  const [locator, setLocator] = useState('');
  const [idx, setIdx] = useState(0);
  const [mode, setMode] = useState<'list' | 'new'>('list');
  const [kind, setKind] = useState<SourceKind>('document');

  const list = useMemo(() => {
    const ql = q.toLowerCase();
    const srcs = Object.values(sources).filter((s) => s.vaultId === vaultId)
      .filter((s) => !ql || `${s.title} ${s.identifier ?? ''} ${s.authors ?? ''}`.toLowerCase().includes(ql))
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
    return srcs;
  }, [q, sources, vaultId]);

  if (!req) return null;
  const done = (r: SourceRef | null) => {
    usePicker.setState({ req: null });
    setQ(''); setLocator(''); setIdx(0); setMode('list');
    req.resolve(r);
  };
  const createNew = (k: SourceKind) => {
    const title = q.trim() || (k === 'assumption' ? 'Assumed' : 'Untitled source');
    let extra: any = {};
    if (k === 'measurement') extra = { measuredBy: settings().author, measuredAt: Date.now() };
    if (k === 'page') {
      const p = vaultPages().find((x) => x.title.toLowerCase().includes(q.toLowerCase()));
      if (p) extra = { pageId: p.id, title: p.title };
    }
    const id = addSource({ title, kind: k, ...extra });
    done({ sourceId: id, locator: locator || undefined });
  };

  return (
    <Popover anchor={req.anchor} onClose={() => done(null)} width={360}>
      <div className="sp-search row" style={{ padding: 4 }}>
        <Search size={15} className="muted" />
        <input
          autoFocus
          className="input bare"
          placeholder="Find a source, or type a new one…"
          value={q}
          onChange={(e) => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(list.length + 1, i + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (list[idx]) done({ sourceId: list[idx].id, locator: locator || undefined });
              else createNew(kind);
            }
          }}
        />
      </div>
      <div className="row" style={{ padding: '0 4px 6px' }}>
        <input className="input" style={{ height: 28 }} placeholder="Clause / page / table (optional)" value={locator} onChange={(e) => setLocator(e.target.value)} />
      </div>
      <div className="menu-sep" />
      {list.map((s, i) => {
        const Icon = KIND_ICON[s.kind];
        return (
          <button key={s.id} className="menu-item" data-active={i === idx} onMouseEnter={() => setIdx(i)} onClick={() => done({ sourceId: s.id, locator: locator || undefined })}>
            <Icon size={15} strokeWidth={1.75} />
            <span className="mi-text">
              <span className="ellipsis">{s.identifier || s.title}</span>
              <span className="mi-sub ellipsis">{s.identifier ? s.title : s.kind}{s.superseded ? ' · superseded' : ''}</span>
            </span>
          </button>
        );
      })}
      {!list.length && <div className="empty" style={{ padding: 12 }}>No matching sources</div>}
      <div className="menu-sep" />
      <div className="menu-label">Create new</div>
      <div className="row" style={{ padding: '2px 6px 6px', flexWrap: 'wrap', gap: 6 }}>
        {(['document', 'measurement', 'page', 'assumption'] as SourceKind[]).map((k) => {
          const Icon = KIND_ICON[k];
          return (
            <button key={k} className="btn outline sm" onClick={() => { setKind(k); createNew(k); }}>
              <Plus size={12} /> <Icon size={12} /> {k}
            </button>
          );
        })}
      </div>
      {void mode}
    </Popover>
  );
}
