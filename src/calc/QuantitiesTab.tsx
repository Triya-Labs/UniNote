import { useMemo, useState } from 'react';
import { AlertTriangle, BookMarked, ChevronRight, Link2Off, Search, Calculator, CheckCircle2, XCircle, CircleDashed, ExternalLink, Snowflake } from 'lucide-react';
import type { ID, Page } from '../types';
import { useStore, openPage, type AppState } from '../store';
import { renderMath } from '../editor/inline';
import { usePageEval, evaluatePage, nameText, nameTex, type CalcLine } from './engine';
import { flashCalcLine } from './events';
import '../blocks/math/math.css';
import './quantities.css';

interface UsedBy { here: { name: string; blockId: ID; line: number }[]; pages: { page: Page; names: string[] }[] }

/** Quantities a page borrows from other pages (@Page.name): target page id → name → borrowing lines. Memoised per
 *  page object, so a keystroke elsewhere in the vault re-evaluates only the page that changed; null when the page
 *  has no cross-page reference at all. */
type Borrows = Map<ID, Map<string, string[]>> | null;
const borrowMemo = new WeakMap<Page, Borrows>();
function borrows(p: Page, st: AppState): Borrows {
  const hit = borrowMemo.get(p);
  if (hit !== undefined) return hit;
  let out: Borrows = null;
  if (p.blocks.some((b) => b.type === 'calc' && (b.data.source ?? '').includes('@'))) {
    const other = evaluatePage(p, st);
    for (const ls of other.blocks.values()) for (const l of ls) for (const r of l.refs) {
      if (!r.pageId || r.prop) continue;
      out ??= new Map();
      let names = out.get(r.pageId);
      if (!names) out.set(r.pageId, (names = new Map()));
      const arr = names.get(r.name) ?? [];
      arr.push(l.name ?? 'check');
      names.set(r.name, arr);
    }
  }
  borrowMemo.set(p, out);
  return out;
}

/** Context-panel tab listing every named quantity on the page, grouped by calc block. */
export function QuantitiesTab({ page }: { page: Page }) {
  const pc = usePageEval(page);
  const pages = useStore((s) => s.pages);
  const [q, setQ] = useState('');
  const [onlyUnsourced, setOnlyUnsourced] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const groups = useMemo(() => {
    if (!pc) return [];
    const out: { blockId: ID; index: number; lines: CalcLine[] }[] = [];
    let n = 0;
    for (const b of page.blocks) {
      if (b.type !== 'calc') continue;
      n++;
      const ls = (pc.blocks.get(b.id) ?? []).filter((l) => l.name || l.kind === 'check');
      out.push({ blockId: b.id, index: n, lines: ls });
    }
    return out;
  }, [pc, page.blocks]);

  // Who uses each name: lines on this page + other pages borrowing it via @Page.name
  const usedBy = useMemo(() => {
    const m = new Map<string, UsedBy>();
    if (!pc) return m;
    const get = (nm: string) => { let u = m.get(nm); if (!u) { u = { here: [], pages: [] }; m.set(nm, u); } return u; };
    for (const [blockId, ls] of pc.blocks) for (const l of ls) for (const dep of l.deps) get(dep).here.push({ name: l.name ?? (l.kind === 'check' ? 'check' : 'line'), blockId, line: l.i });
    const st = useStore.getState();
    for (const p of Object.values(pages)) {
      if (p.id === page.id || p.trashed || p.vaultId !== page.vaultId) continue;
      const hits = borrows(p, st)?.get(page.id);
      if (!hits) continue;
      for (const [nm, users] of hits) get(nm).pages.push({ page: p, names: users });
    }
    return m;
  }, [pc, pages, page.id, page.vaultId]);

  if (!pc || !groups.length) {
    return (
      <div className="empty">
        <Calculator size={22} />
        <div>No calculations on this page yet.</div>
        <div className="xs muted">Type <span className="kbd">=</span> on an empty line to start one.</div>
      </div>
    );
  }

  const unsourced = pc.quantities.filter((x) => x.isInput && !x.sourced).length;
  const errors = pc.quantities.filter((x) => x.error).length;
  const ql = q.trim().toLowerCase();
  const match = (l: CalcLine) => {
    if (onlyUnsourced && !(l.isInput && !l.sourced)) return false;
    if (!ql) return true;
    return `${l.name ?? ''} ${l.name ? nameText(l.name) : ''} ${l.body ?? ''} ${l.display ?? ''}`.toLowerCase().includes(ql);
  };
  const jump = (blockId: ID, l: CalcLine) => {
    openPage(page.id, blockId);
    flashCalcLine({ blockId, name: l.name, line: l.i });
  };

  return (
    <div className="qt">
      <div className="qt-search">
        <Search size={14} />
        <input className="input bare" placeholder="Filter quantities…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter quantities" />
      </div>
      <div className="qt-summary">
        <span className="chip">{pc.quantities.length} named</span>
        {errors > 0 && <span className="chip red"><AlertTriangle size={11} /> {errors} with errors</span>}
        {page.kind === 'calc' && unsourced > 0 && (
          <button className={'chip ' + (onlyUnsourced ? 'amber' : 'hollow')} onClick={() => setOnlyUnsourced((v) => !v)} aria-pressed={onlyUnsourced} title="Show only inputs without a source">
            <CircleDashed size={11} /> {unsourced} input{unsourced > 1 ? 's' : ''} unsourced
          </button>
        )}
      </div>
      {groups.map((g) => {
        const ls = g.lines.filter(match);
        if (!ls.length) return null;
        return (
          <section key={g.blockId} className="qt-group">
            <button className="qt-group-head" onClick={() => openPage(page.id, g.blockId)}>
              <Calculator size={12} /> Calculation {g.index}
            </button>
            {ls.map((l) => {
              const key = g.blockId + ':' + l.i;
              const ub = l.name ? usedBy.get(l.name) : undefined;
              const nUse = (ub?.here.length ?? 0) + (ub?.pages.length ?? 0);
              const unsrc = l.isInput && !l.sourced && page.kind === 'calc';
              return (
                <div key={key} className={'qt-item' + (unsrc ? ' unsourced' : '') + (l.error ? ' err' : '') + (l.blockedBy ? ' blocked' : '') + (open === key ? ' open' : '')}>
                  <div className="qt-row">
                    <button className="qt-exp" onClick={() => setOpen(open === key ? null : key)} aria-label="Show where it is used" aria-expanded={open === key} disabled={!l.name}>
                      <ChevronRight size={13} />
                    </button>
                    <button className="qt-main" onClick={() => jump(g.blockId, l)} title={l.body}>
                      <span className="qt-name" dangerouslySetInnerHTML={{ __html: renderMath(l.kind === 'check' && !l.name ? l.tex ?? '' : l.lhsTex ?? '') }} />
                      <span className="qt-val tnum">
                        {l.error ? <span className="qt-e"><AlertTriangle size={11} /> error</span>
                          : l.blockedBy ? <span className="qt-b"><Link2Off size={11} /> depends on {l.blockedBy}</span>
                            : l.kind === 'check' ? <span className={l.check?.ok ? 'qt-ok' : 'qt-nok'}>{l.check?.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {l.check?.ok ? 'OK' : 'NOT OK'}</span>
                              : <>{l.frozen != null && <Snowflake size={10} />} {l.display}</>}
                      </span>
                    </button>
                  </div>
                  <div className="qt-meta">
                    <span className={'qt-kind ' + (l.isInput ? 'in' : 'out')}>{l.isInput ? 'input' : l.kind === 'check' ? 'check' : 'result'}</span>
                    {unsrc && <span className="qt-unsrc"><CircleDashed size={10} /> unsourced</span>}
                    {l.isInput && l.sourced && <span className="qt-src"><BookMarked size={10} /> sourced</span>}
                    {l.refs.filter((r) => r.pageId).map((r) => <span key={r.key} className="qt-src"><ExternalLink size={10} /> from {r.title}</span>)}
                    {l.name && nUse > 0 && <span className="qt-uses">used {nUse}×</span>}
                    {l.error && <span className="qt-e-msg">{l.error}</span>}
                  </div>
                  {open === key && l.name && (
                    <div className="qt-used">
                      {!nUse && <div className="xs muted">Not used anywhere yet.</div>}
                      {ub?.here.map((u, k) => (
                        <button key={'h' + k} className="qt-use" onClick={() => { openPage(page.id, u.blockId); flashCalcLine({ blockId: u.blockId, line: u.line }); }}>
                          <span dangerouslySetInnerHTML={{ __html: renderMath(u.name === 'check' || u.name === 'line' ? '\\text{' + u.name + '}' : nameTex(u.name)) }} />
                          <span className="xs muted">line {u.line + 1}</span>
                        </button>
                      ))}
                      {ub?.pages.map((u) => (
                        <button key={u.page.id} className="qt-use" onClick={() => openPage(u.page.id)}>
                          <ExternalLink size={11} /> <span className="ellipsis">{u.page.title || 'Untitled'}</span>
                          <span className="xs muted">{u.names.join(', ')}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
